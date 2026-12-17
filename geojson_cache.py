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
# fichiers plus anciens sont ignorés et régénérés.
PERSIST_VERSION = 4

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
    """Cache en mémoire du jeu GeoJSON de base, rechargé au démarrage depuis
    le disque quand son enveloppe de validation est cohérente avec la BDD.

    Le filtrage est intégralement côté client (bdd.js ›
    filterFeaturesClientSide) : ce cache ne sert que le jeu complet.
    """

    def __init__(
        self,
        db_path: Optional[str] = None,
        persist_path: Optional[str] = None,
        base_geojson_path: Optional[str] = None,
    ):
        # Emplacements centralisés dans paths.py : les tests navigateur les
        # redirigent vers un dossier jetable, l'application installée vers
        # %LOCALAPPDATA%\MyGCFlow.
        self.db_path = db_path or str(paths.database_path())
        self.persist_path = persist_path or str(paths.geojson_envelope_path())
        self.base_geojson_path = base_geojson_path or str(paths.geojson_data_path())
        self._lock = threading.Lock()
        self._drop_legacy_persist_file()
        self._reset(self._get_db_mtime())
        self._load_from_disk()

    def _drop_legacy_persist_file(self):
        """Supprime l'enveloppe d'avant v4 si elle traîne encore à côté."""
        try:
            legacy = os.path.join(os.path.dirname(self.persist_path), LEGACY_PERSIST_FILENAME)
            if legacy != self.persist_path and os.path.exists(legacy):
                os.remove(legacy)
        except Exception:
            pass

    # ---------- Gestion d'état ----------
    def _reset(self, db_mtime: Optional[float]):
        self._base_geojson: Optional[Dict] = None
        self._base_metadata: Optional[Dict] = None
        self._db_mtime = db_mtime

    def invalidate(self, reason: str = ""):
        with self._lock:
            self._reset(self._get_db_mtime())
            try:
                if os.path.exists(self.persist_path):
                    os.remove(self.persist_path)
            except Exception as exc:
                print(f"[CACHE] Impossible de supprimer le cache persistant ({reason}): {exc}")

    def invalidate_if_db_changed(self, current_mtime: Optional[float]):
        with self._lock:
            if current_mtime is None:
                return
            if self._db_mtime != current_mtime:
                self._reset(current_mtime)

    def get_database_mtime(self) -> Optional[float]:
        return self._get_db_mtime()

    def _get_db_mtime(self) -> Optional[float]:
        try:
            return os.path.getmtime(self.db_path)
        except Exception:
            return None

    # ---------- Chargement / persistance ----------
    def _persist_locked(self):
        """Écrit l'enveloppe de validation du GeoJSON persisté : version,
        empreinte des données de zones et mtime de la base — relus au
        prochain démarrage avant de recharger geojson_data.json."""
        try:
            os.makedirs(os.path.dirname(self.persist_path), exist_ok=True)
            payload = {
                "version": PERSIST_VERSION,
                "zones": zones.data_signature(),
                "db_mtime": self._db_mtime,
            }
            with open(self.persist_path, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
        except Exception as exc:
            print(f"[CACHE] Impossible de persister l'enveloppe: {exc}")

    def _load_from_disk(self) -> bool:
        """Recharge le GeoJSON complet depuis le disque si cohérent avec la BDD."""
        try:
            if not (os.path.exists(self.persist_path) and os.path.exists(self.base_geojson_path)):
                return False

            current_mtime = self._get_db_mtime()
            with open(self.persist_path, "r", encoding="utf-8") as f:
                data = json.load(f)

            # Version du contenu persisté : un fichier d'avant Labs est ignoré
            # même si le mtime de la base correspond.
            if data.get("version") != PERSIST_VERSION:
                return False
            if data.get("zones", "") != zones.data_signature():
                return False

            persisted_mtime = data.get("db_mtime")
            if current_mtime is not None and persisted_mtime != current_mtime:
                return False

            with open(self.base_geojson_path, "r", encoding="utf-8") as f:
                geojson = json.load(f)

            with self._lock:
                self._base_geojson = geojson
                self._base_metadata = build_metadata_from_features(geojson.get("features", []))
                self._db_mtime = persisted_mtime or current_mtime
            return True
        except Exception as exc:
            print(f"[CACHE] Impossible de recharger le cache persistant: {exc}")
            return False

    # ---------- Gestion du jeu de données complet ----------
    def set_base_dataset(
        self,
        geojson: Dict,
        metadata: Optional[Dict] = None,
        db_mtime: Optional[float] = None,
    ):
        if db_mtime is None:
            db_mtime = self._get_db_mtime()
        with self._lock:
            self._base_geojson = geojson
            self._base_metadata = metadata or build_metadata_from_features(
                geojson.get("features", [])
            )
            self._db_mtime = db_mtime
            self._persist_locked()

    def get_base_dataset_if_current(
        self, db_mtime: Optional[float]
    ) -> Optional[Tuple[Dict, Dict]]:
        with self._lock:
            if self._base_geojson is None:
                return None
            if db_mtime is not None and self._db_mtime != db_mtime:
                return None
            return self._base_geojson, self._base_metadata
