import json
import os
import threading
from collections import defaultdict
from datetime import date, datetime
from typing import Dict, List, Optional, Tuple

import paths
import zones


# Sentinelle des valeurs pays/région inconnues (NULL/vides en base, Labs sans
# géocache proche) : rend la valeur inconnue sélectionnable explicitement —
# l'option « Non renseigné » des listes pays/région porte cette valeur.
UNKNOWN_GEO = "__unknown__"

# Version du contenu persisté (geojson_data.json + enveloppe de validation).
# Une base écrite par une ancienne version n'a ni features Labs ni ids de
# zones (v3) : le mtime de la base ne changeant pas, seul un numéro de
# version l'invalide. Les ids de zones dépendent aussi des données de
# rattachement livrées avec l'app (geo/match) : leur empreinte est notée, et
# une mise à jour de ces données fait recalculer le GeoJSON. La v4 retire les
# index de filtrage de l'enveloppe (filtrage désormais 100 % client) — les
# fichiers plus anciens sont ignorés et régénérés. La v5 remplace la date de
# modification du fichier SQLite par la révision des données « carte »
# (db_meta.data_revision, cf. db_meta.py) : cette date changeait à chaque
# écriture sans rapport (parcours, logs, cache d'itinéraires), et le jeu
# était régénéré — plusieurs secondes et des dizaines de Mo réécrits — à
# chaque retour sur la carte.
PERSIST_VERSION = 5

# Nom de l'ancien fichier d'enveloppe (avant v4) : il portait les index de
# filtrage, supprimés avec le filtrage serveur. Il est balayé au démarrage —
# son volume pouvait être important sur les grosses bases.
LEGACY_PERSIST_FILENAME = "geojson_indexes.json"


def _parse_date(value) -> Optional[date]:
    """Convertit une valeur en date (YYYY-MM-DD) ou retourne None."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            # On ne garde que la partie date au cas où du temps serait présent
            return datetime.strptime(value[:10], "%Y-%m-%d").date()
        except Exception:
            return None
    return None


def _count_by_source(features: List[Dict]) -> Dict[str, int]:
    """Ventilation par source_kind ; features anciennes sans le champ → geocache."""
    counts: Dict[str, int] = defaultdict(int)
    for f in features:
        kind = (f.get("properties") or {}).get("source_kind") or "geocache"
        counts[kind] += 1
    return dict(counts)


def build_metadata_from_features(features: List[Dict]) -> Dict:
    """Calcule les métadonnées de base (bornes de dates, nombre, publication)."""
    if not features:
        return {
            "startDate": None,
            "endDate": None,
            "deltaDays": None,
            "numberOfCaches": 0,
            "countBySource": {},
            "publishedStartDate": None,
            "publishedEndDate": None,
        }

    def _safe_date(values: List[str], agg_fn):
        if not values:
            return None
        try:
            return agg_fn(values)
        except Exception:
            return None

    valid_find_dates = [
        f.get("properties", {}).get("date_find")
        for f in features
        if f.get("properties", {}).get("date_find")
    ]
    start_date_str = _safe_date(valid_find_dates, min)
    end_date_str = _safe_date(valid_find_dates, max)
    start_date = _parse_date(start_date_str) if start_date_str else None
    end_date = _parse_date(end_date_str) if end_date_str else None
    # Comptage inclusif : le premier et le dernier jour sont tous deux animés.
    # C'est la même convention que static/js/video_timing.mjs::inclusiveDayCount.
    delta_days = (end_date - start_date).days + 1 if start_date and end_date else None

    valid_published_dates = [
        f.get("properties", {}).get("published_date")
        for f in features
        if f.get("properties", {}).get("published_date")
    ]
    published_start_str = _safe_date(valid_published_dates, min)
    published_end_str = _safe_date(valid_published_dates, max)

    return {
        "startDate": start_date.strftime("%Y-%m-%d") if start_date else None,
        "endDate": end_date.strftime("%Y-%m-%d") if end_date else None,
        "deltaDays": delta_days,
        "numberOfCaches": len(features),
        "countBySource": _count_by_source(features),
        "publishedStartDate": published_start_str,
        "publishedEndDate": published_end_str,
    }


class GeojsonIndexCache:
    """Cache en mémoire du jeu GeoJSON de base, rechargé depuis le disque
    quand son enveloppe de validation est cohérente avec la base.

    La cohérence se lit sur la révision des données « carte »
    (`db_meta.data_revision`, incrémentée dans la transaction de chaque
    mutation des géocaches et des Labs — cf. db_meta.py), relue par les
    appelants et passée aux méthodes : une écriture sans rapport (parcours,
    logs, itinéraires) ne change pas la révision et le jeu n'est pas
    régénéré. `revision` à None (tests, base en mémoire) : le contrôle de
    révision est sauté, comme le faisait la mtime None d'une base en
    mémoire avant le suivi.

    Le filtrage est intégralement côté client (bdd.js ›
    filterFeaturesClientSide) : ce cache ne sert que le jeu complet.
    """

    def __init__(
        self,
        persist_path: Optional[str] = None,
        base_geojson_path: Optional[str] = None,
    ):
        # Emplacements centralisés dans paths.py : les tests navigateur les
        # redirigent vers un dossier jetable, l'application installée vers
        # %LOCALAPPDATA%\MyGCFlow.
        self.persist_path = persist_path or str(paths.geojson_envelope_path())
        self.base_geojson_path = base_geojson_path or str(paths.geojson_data_path())
        self._lock = threading.Lock()
        self._drop_legacy_persist_file()
        self._reset()
        # Chargement différé à la première lecture : l'instance est créée à
        # l'import de bdd.py, avant toute application — la révision, relue en
        # base par l'appelant, n'est connue qu'à ce moment.
        self._disk_load_attempted = False

    def _drop_legacy_persist_file(self):
        """Supprime l'enveloppe d'avant v4 si elle traîne encore à côté."""
        try:
            legacy = os.path.join(os.path.dirname(self.persist_path), LEGACY_PERSIST_FILENAME)
            if legacy != self.persist_path and os.path.exists(legacy):
                os.remove(legacy)
        except Exception:
            pass

    # ---------- Gestion d'état ----------
    def _reset(self):
        self._base_geojson: Optional[Dict] = None
        self._base_metadata: Optional[Dict] = None
        self._data_revision = None

    def invalidate(self, reason: str = ""):
        """Vide le cache et son enveloppe. Les mutations du jeu « carte »
        l'appellent encore par prudence, mais la correction ne lui doit plus
        rien : c'est la révision, incrémentée dans la transaction de la
        mutation, qui fait foi — un appel manqué ne sert plus de données
        périmées."""
        with self._lock:
            self._reset()
            try:
                if os.path.exists(self.persist_path):
                    os.remove(self.persist_path)
            except Exception as exc:
                print(f"[CACHE] Impossible de supprimer le cache persistant ({reason}): {exc}")

    # ---------- Chargement / persistance ----------
    def _persist_locked(self):
        """Écrit l'enveloppe de validation du GeoJSON persisté : version,
        empreinte des données de zones et révision des données « carte » —
        relues au prochain démarrage avant de recharger geojson_data.json."""
        try:
            os.makedirs(os.path.dirname(self.persist_path), exist_ok=True)
            payload = {
                "version": PERSIST_VERSION,
                "zones": zones.data_signature(),
                "data_revision": self._data_revision,
            }
            with open(self.persist_path, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
        except Exception as exc:
            print(f"[CACHE] Impossible de persister l'enveloppe: {exc}")

    def _ensure_disk_loaded_locked(self, revision):
        """Recharge le GeoJSON complet depuis le disque si cohérent avec la
        base, une seule fois par instance — l'enveloppe ne s'améliore pas
        toute seule, une relecture après un contrôle échoué ne servirait à
        rien. Appelé avec le verrou pris."""
        if self._disk_load_attempted:
            return
        self._disk_load_attempted = True
        try:
            if not (os.path.exists(self.persist_path) and os.path.exists(self.base_geojson_path)):
                return

            with open(self.persist_path, "r", encoding="utf-8") as f:
                data = json.load(f)

            # Version du contenu persisté : un fichier d'avant la révision
            # est ignoré même si rien d'autre n'a changé.
            if data.get("version") != PERSIST_VERSION:
                return
            if data.get("zones", "") != zones.data_signature():
                return
            # None (tests, base en mémoire) : le contrôle de révision est
            # sauté — la permissivité de la mtime None d'avant le suivi.
            if revision is not None and data.get("data_revision") != revision:
                return

            with open(self.base_geojson_path, "r", encoding="utf-8") as f:
                geojson = json.load(f)

            self._base_geojson = geojson
            self._base_metadata = build_metadata_from_features(geojson.get("features", []))
            self._data_revision = data.get("data_revision")
        except Exception as exc:
            print(f"[CACHE] Impossible de recharger le cache persistant: {exc}")

    # ---------- Gestion du jeu de données complet ----------
    def set_base_dataset(
        self,
        geojson: Dict,
        metadata: Optional[Dict] = None,
        revision=None,
    ):
        with self._lock:
            self._base_geojson = geojson
            self._base_metadata = metadata or build_metadata_from_features(
                geojson.get("features", [])
            )
            self._data_revision = revision
            # La mémoire est plus fraîche que le disque : pas de rechargement.
            self._disk_load_attempted = True
            self._persist_locked()

    def get_base_dataset_if_current(
        self, revision
    ) -> Optional[Tuple[Dict, Dict]]:
        with self._lock:
            self._ensure_disk_loaded_locked(revision)
            if self._base_geojson is None:
                return None
            if revision is not None and self._data_revision != revision:
                return None
            return self._base_geojson, self._base_metadata
