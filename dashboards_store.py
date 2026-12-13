"""Tableaux de bord de la page Statistiques : fichier `dashboards.json`.

Préférence globale, rangée à part de `settings.json` (les tableaux de bord
grossissent : un graphique décrit sa source, ses périodes, ses filtres, sa
vue). Le client normalise le contenu (`static/js/dashboard_model.mjs`,
`chart_spec.mjs`) ; le serveur ne calcule rien avec, il ne vérifie que la
forme générale, la version et la taille avant d'écrire.
"""

import hashlib
import json
import logging
import re
import threading
from collections import OrderedDict
from datetime import date as _date
from datetime import datetime as _datetime
from pathlib import Path

from settings_manager import app_config_dir, atomic_write, backup_path

logger = logging.getLogger(__name__)

DASHBOARDS_VERSION = 1
MAX_BYTES = 1024 * 1024
MAX_DASHBOARDS = 20
MAX_ITEMS = 24
# Thèmes de couleurs personnels (static/js/stats_theme_model.mjs › MAX_THEMES).
MAX_THEMES = 30
FILE_NAME = "dashboards.json"

# Copies datées (docs/page-statistiques.md) : une par jour d'activité, posée
# à la première écriture du jour, plus les copies de prudence horodatées
# écrites avant une restauration. Rétention : les 7 plus récentes. Le nom
# est chronologique : le tri par nom suffit.
HISTORY_DIR_NAME = "dashboards-history"
HISTORY_KEEP = 7
COPY_RE = re.compile(r"^dashboards-[0-9]{4}-[0-9]{2}-[0-9]{2}(-[0-9]{2}h[0-9]{2}m[0-9]{2}s)?\.json$")


# Le serveur traite plusieurs requêtes à la fois (waitress, 8 fils) : la
# comparaison de révision et l'écriture doivent former un seul bloc, sinon
# deux onglets qui enregistrent au même instant passent tous deux le
# contrôle et le second écrase le premier.
_lock = threading.RLock()

# Dernière écriture connue de chaque « writer » (un chargement de page) :
# writer → (numéro de séquence, révision écrite). La mémoire de processus
# suffit : la course à corriger n'existe qu'entre requêtes simultanées d'une
# même vie du serveur, et un redémarrage tue ces requêtes en vol. La table est
# bornée ; l'éviction se fait en FIFO sur l'ordre d'arrivée des writers.
_WRITER_MEMORY_SIZE = 64
_writer_writes = OrderedDict()


class InvalidDocument(ValueError):
    """Document refusé : `code` dit pourquoi (repris dans la réponse HTTP)."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


class RevisionConflict(Exception):
    """Le fichier a changé depuis la révision annoncée par le client.

    `rev` : la révision actuelle (None = fichier absent).
    """

    def __init__(self, rev):
        super().__init__("conflict")
        self.rev = rev


def dashboards_path() -> Path:
    # Relu à chaque appel : MYGCFLOW_CONFIG_DIR peut changer entre deux tests.
    return app_config_dir() / FILE_NAME


def history_dir() -> Path:
    """Dossier des copies datées, relu à chaque appel (même raison)."""
    return app_config_dir() / HISTORY_DIR_NAME


def _copy_sort_key(path: Path) -> str:
    """Clef chronologique d'une copie : le nom SANS l'extension. Avec le
    nom entier, « dashboards-AAAA-MM-JJ-hhmmss.json » précéderait
    « dashboards-AAAA-MM-JJ.json » (« - » < « . ») et la copie du jour
    passerait pour plus récente que les copies horodatées de la même
    journée ; sans l'extension, le nom court est simple préfixe du long et
    l'ordre est exact."""
    return path.stem


def _prune_history(folder: Path) -> None:
    """Ne garde que les HISTORY_KEEP fichiers les plus récents du dossier
    (tri par nom, chronologique)."""
    files = sorted((p for p in folder.iterdir() if p.is_file()), key=_copy_sort_key)
    for path in files[:-HISTORY_KEEP] if len(files) > HISTORY_KEEP else []:
        path.unlink(missing_ok=True)


def _write_history_copy(name: str, data: str, prune=True) -> None:
    folder = history_dir()
    atomic_write(folder / name, data)
    if prune:
        _prune_history(folder)


def keep_dated_copy(data: str, today=None) -> None:
    """Copie le contenu qui vient d'être écrit dans la copie du jour.

    Une seule copie par jour d'activité : la première écriture du jour la
    pose, les suivantes ne l'écrasent pas (elle garde l'état du matin, le
    plus ancien retour possible du jour). Best-effort : la copie est un
    filet supplémentaire, une erreur ne doit JAMAIS faire échouer la
    sauvegarde elle-même. `today` (datetime.date) : injecté par les tests,
    la date du jour sinon.
    """
    try:
        day = today or _date.today()
        name = f"dashboards-{day.isoformat()}.json"
        if not (history_dir() / name).exists():
            _write_history_copy(name, data)
        else:
            _prune_history(history_dir())
    except Exception:  # noqa: BLE001 — jamais d'échec de sauvegarde pour une copie
        logger.exception("Copie datée des tableaux de bord impossible")


def _load_file(path: Path):
    """Document d'un fichier, ou None (absent, illisible, version inconnue)."""
    if not path.exists():
        return None
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        validate_document(doc)
    except (OSError, ValueError):
        return None
    return doc


def read_status() -> dict:
    """{document, rev, corrupt, backup_available} — état complet du fichier.

    `rev` est le sha1 du contenu enregistré : il change à chaque écriture et
    sert de base de comparaison au PUT (en-tête X-Dashboard-Rev). `corrupt`
    distingue un fichier illisible d'un fichier simplement absent, pour
    proposer la restauration de la copie `.bak` laissée par atomic_write.
    """
    path = dashboards_path()
    if not path.exists():
        return {"document": None, "rev": None, "corrupt": False,
                "backup_available": _load_file(backup_path(path)) is not None}
    try:
        data = path.read_bytes()
    except OSError:
        return {"document": None, "rev": None, "corrupt": True,
                "backup_available": _load_file(backup_path(path)) is not None}
    rev = hashlib.sha1(data).hexdigest()
    try:
        doc = json.loads(data.decode("utf-8"))
        validate_document(doc)
        corrupt = False
    except (UnicodeDecodeError, ValueError):
        doc, corrupt = None, True
    return {"document": doc, "rev": rev, "corrupt": corrupt,
            "backup_available": _load_file(backup_path(path)) is not None}


def current_rev():
    """Révision du fichier (sha1 du contenu), None s'il est absent ou illisible.

    Ne relit ni le JSON ni la copie `.bak` : c'est la seule chose que le
    contrôle d'un PUT a besoin de connaître.
    """
    try:
        return hashlib.sha1(dashboards_path().read_bytes()).hexdigest()
    except OSError:
        return None


_CURRENT_UNKNOWN = object()


def _check_rev(expected_rev, current=_CURRENT_UNKNOWN):
    """`expected_rev` None = écriture inconditionnelle ; 'none' = « le fichier
    était absent quand je l'ai lu »."""
    if expected_rev is None:
        return
    if current is _CURRENT_UNKNOWN:
        current = current_rev()
    if expected_rev != (current or "none"):
        raise RevisionConflict(current)


def _valid_write_order(writer, seq):
    """Writer/seq exploitables (les valeurs invalides sont simplement ignorées)."""
    return (isinstance(writer, str) and bool(writer)
            and isinstance(seq, int) and not isinstance(seq, bool) and seq >= 0)


def _write_decision(expected_rev, writer, seq):
    """Décide sous `_lock` si l'écriture entrante doit avoir lieu.

    Renvoie `(révision actuelle, écrire?)`. Les écritures d'un même writer
    sont numérotées dans leur ordre causal : une séquence déjà vue (ou plus
    ancienne) est une reprise ou une requête arrivée en retard — succès sans
    réécrire. Une séquence plus récente peut descendre de la dernière écriture
    de ce writer même si sa révision de base est périmée, tant que le fichier
    porte encore cette écriture ; si un autre writer est passé entre-temps,
    le contrôle de révision ordinaire s'applique et tranche le conflit.
    """
    current = current_rev()
    known = _writer_writes.get(writer) if _valid_write_order(writer, seq) else None
    if known is not None and seq <= known[0]:
        return current, False
    causal_descendant = known is not None and seq > known[0] and current == known[1]
    if not causal_descendant:
        _check_rev(expected_rev, current)
    return current, True


def _remember_write(writer, seq, rev):
    """Mémorise la dernière écriture du writer, table bornée (FIFO)."""
    if not _valid_write_order(writer, seq):
        return
    _writer_writes[writer] = (seq, rev)
    while len(_writer_writes) > _WRITER_MEMORY_SIZE:
        _writer_writes.popitem(last=False)


def _serialize_document(doc):
    validate_document(doc)
    data = json.dumps(doc, ensure_ascii=False, separators=(",", ":"))
    if len(data.encode("utf-8")) > MAX_BYTES:
        raise InvalidDocument("too-large")
    return data


def _write_data_locked(data, today=None):
    """Écrit `data` et renvoie sa révision ; appelant sous `_lock`.

    Chaque écriture réussie alimente la copie datée du jour (best-effort) —
    c'est elle, pas le `.bak` écrasé à chaque fois, qui permet de revenir
    en arrière après une erreur de manipulation.
    """
    path = dashboards_path()
    if path.exists() and _load_file(path) is None:
        path.replace(path.with_name(path.name + ".corrupt"))
    atomic_write(path, data)
    rev = hashlib.sha1(data.encode("utf-8")).hexdigest()
    keep_dated_copy(data, today=today)
    return rev


def load_document():
    """Document enregistré, ou None (absent, illisible, version inconnue)."""
    return read_status()["document"]


def image_files(doc):
    """Noms des images posées en tuiles dans les tableaux de bord
    (`spec.view.chart == 'image'`, static/js/image_tile.mjs) — bruts, à
    valider par l'appelant. Un document absent ou mal formé n'en a aucune."""
    files = set()
    if not isinstance(doc, dict) or not isinstance(doc.get("dashboards"), list):
        return files
    for dashboard in doc["dashboards"]:
        items = dashboard.get("items") if isinstance(dashboard, dict) else None
        for item in items if isinstance(items, list) else []:
            spec = item.get("spec") if isinstance(item, dict) else None
            view = spec.get("view") if isinstance(spec, dict) else None
            image = view.get("image") if isinstance(view, dict) and view.get("chart") == "image" else None
            name = image.get("file") if isinstance(image, dict) else None
            if isinstance(name, str):
                files.add(name)
    return files


def _validate_themes(themes, theme):
    """Couleurs : `themes` (thèmes personnels) et `theme` (thème de la
    page), tous deux facultatifs."""
    if themes is not None and (not isinstance(themes, list) or len(themes) > MAX_THEMES
                               or any(not isinstance(t, dict) for t in themes)):
        raise InvalidDocument("bad-themes")
    if theme is not None and not isinstance(theme, str):
        raise InvalidDocument("bad-theme")


def validate_document(doc):
    """Forme générale : {v, dashboards: [{id, items: [...]}, ...], active,
    themes, theme}."""
    if not isinstance(doc, dict):
        raise InvalidDocument("not-an-object")
    version = doc.get("v")
    if not isinstance(version, int) or isinstance(version, bool) or not 1 <= version <= DASHBOARDS_VERSION:
        raise InvalidDocument("unknown-version")
    dashboards = doc.get("dashboards")
    if not isinstance(dashboards, list) or len(dashboards) > MAX_DASHBOARDS:
        raise InvalidDocument("bad-dashboards")
    for dashboard in dashboards:
        if not isinstance(dashboard, dict) or not isinstance(dashboard.get("id"), str):
            raise InvalidDocument("bad-dashboard")
        items = dashboard.get("items")
        if not isinstance(items, list) or len(items) > MAX_ITEMS:
            raise InvalidDocument("bad-items")
        if any(not isinstance(item, dict) for item in items):
            raise InvalidDocument("bad-item")
    active = doc.get("active")
    if active is not None and not isinstance(active, str):
        raise InvalidDocument("bad-active")
    _validate_themes(doc.get("themes"), doc.get("theme"))


def save_document(doc, expected_rev=None, writer=None, seq=None, today=None):
    """Écrit le document, renvoie sa révision (sha1 du contenu écrit).

    `expected_rev` : révision lue par le client (en-tête X-Dashboard-Rev) —
    RevisionConflict si le fichier a bougé depuis. `writer` / `seq` :
    identité et ordre causal du client (en-têtes X-Dashboard-Writer/Seq) ;
    une écriture reconnue comme obsolète renvoie la révision actuelle sans
    réécrire. `today` : interne, date injectée par les tests pour la copie
    datée (la date du jour sinon).

    Un fichier principal illisible est d'abord renommé `.corrupt` : sinon
    atomic_write le recopierait dans `.bak` par-dessus la dernière copie
    valide, et la preuve de la corruption disparaîtrait.
    """
    data = _serialize_document(doc)
    with _lock:
        current, should_write = _write_decision(expected_rev, writer, seq)
        if not should_write:
            return current
        rev = _write_data_locked(data, today=today)
        _remember_write(writer, seq, rev)
        return rev


_UNSET = object()


def save_dashboard(dashboard, active=None, expected_rev=None, themes=_UNSET, theme=_UNSET,
                   writer=None, seq=None, today=None):
    """Remplace UN tableau de bord du document enregistré ; renvoie la révision.

    Sert à la sauvegarde de secours à la fermeture de la page : le
    navigateur limite un envoi `keepalive` à 64 Ko, que le document entier
    peut dépasser (jusqu'à 20 tableaux de 24 graphiques) — le tableau
    affiché, lui, tient. `active` (facultatif) : tableau à rouvrir.
    `themes` / `theme` (facultatifs) : couleurs du document, petites,
    envoyées avec le tableau — sans quoi un thème modifié juste avant la
    fermeture serait perdu. `writer` / `seq` : même ordre causal que
    `save_document`.
    """
    if not isinstance(dashboard, dict) or not isinstance(dashboard.get("id"), str):
        raise InvalidDocument("bad-dashboard")
    if active is not None and not isinstance(active, str):
        raise InvalidDocument("bad-active")
    _validate_themes(None if themes is _UNSET else themes, None if theme is _UNSET else theme)
    with _lock:
        current, should_write = _write_decision(expected_rev, writer, seq)
        if not should_write:
            return current
        doc = _load_file(dashboards_path())
        if doc is None:
            raise InvalidDocument("no-document")
        dashboards = doc["dashboards"]
        index = next((i for i, d in enumerate(dashboards) if d.get("id") == dashboard["id"]), -1)
        if index < 0:
            raise InvalidDocument("unknown-dashboard")
        dashboards[index] = dashboard
        if active is not None and any(d.get("id") == active for d in dashboards):
            doc["active"] = active
        if themes is not _UNSET:
            doc["themes"] = themes
        if theme is not _UNSET:
            doc["theme"] = theme
        data = _serialize_document(doc)
        rev = _write_data_locked(data, today=today)
        _remember_write(writer, seq, rev)
        return rev


def restore_backup():
    """Réécrit le document depuis `dashboards.json.bak` ; le renvoie.

    Le fichier principal corrompu est conservé sous `.corrupt` (preuve et
    protection du `.bak`, qui reste la dernière copie valide).
    """
    with _lock:
        doc = _load_file(backup_path(dashboards_path()))
        if doc is None:
            raise InvalidDocument("no-backup")
        path = dashboards_path()
        if path.exists():
            path.replace(path.with_name(path.name + ".corrupt"))
        atomic_write(path, json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
    return doc


def delete_document():
    """Efface le fichier : la page recrée le tableau de bord par défaut.

    Les copies datées de `dashboards-history/` ne sont volontairement PAS
    touchées : elles sont précisément le filet qui permet de revenir d'un
    effacement accidentel (ou de cette purge, demandée par la page quand le
    document gêne)."""
    with _lock:
        dashboards_path().unlink(missing_ok=True)


# ---------------------------------------------------------------------------
# Copies datées : listage et restauration
# ---------------------------------------------------------------------------

def _copy_entry(path: Path) -> dict:
    """Résumé d'une copie pour `GET /api/dashboards/copies` : date lue dans
    le nom (chronologique), taille, et le contenu en raccourci — une copie
    illisible est listée avec `corrupt`, sans résumé (elle ne peut pas être
    restaurée, mais la voir aide à comprendre ce qui reste)."""
    entry = {"id": path.name, "date": path.name[len("dashboards-"):len("dashboards-") + 10]}
    # Copie de prudence horodatée : l'heure en plus du jour, pour la
    # distinguer dans la liste (plusieurs copies du même jour possibles).
    timed = re.match(r"^dashboards-[0-9]{4}-[0-9]{2}-[0-9]{2}-([0-9]{2})h([0-9]{2})m([0-9]{2})s\.json$", path.name)
    if timed:
        entry["time"] = f"{timed.group(1)}:{timed.group(2)}:{timed.group(3)}"
    try:
        entry["bytes"] = path.stat().st_size
    except OSError:
        entry["bytes"] = 0
    doc = _load_file(path)
    if doc is None:
        entry["corrupt"] = True
        return entry
    entry["dashboards"] = [
        {"name": d.get("name") or "", "items": len(d.get("items") or [])}
        for d in doc["dashboards"]
    ]
    return entry


def list_copies() -> list:
    """Copies datées, la plus récente d'abord (le nom est chronologique).

    Sept au plus par la rétention, chacune ≤ 1 Mo à l'écriture : relire et
    parser chacune à chaque appel coûte moins qu'un état mémoïsé à
    maintenir."""
    folder = history_dir()
    if not folder.is_dir():
        return []
    files = sorted((p for p in folder.iterdir() if p.is_file() and COPY_RE.match(p.name)),
                   key=_copy_sort_key, reverse=True)
    return [_copy_entry(path) for path in files]


def restore_copy(name, now=None):
    """Rétablit le document depuis une copie datée ; renvoie (document, rev).

    Avant d'écraser, le document actuel — s'il existe et est lisible — est
    copié sous un nom horodaté (`dashboards-YYYY-MM-DD-HHhMMmSSs.json`) :
    la restauration elle-même est réversible. L'horodatage évite la
    collision avec la copie du jour ; la copie de prudence compte dans la
    rétention des HISTORY_KEEP fichiers. `now` (datetime) : injecté par les
    tests. Le nom demandé est validé contre COPY_RE : jamais de chemin
    construit depuis une entrée quelconque.
    """
    if not COPY_RE.match(name or ""):
        raise InvalidDocument("no-copy")
    with _lock:
        source = history_dir() / name
        doc = _load_file(source)
        if doc is None:
            raise InvalidDocument("no-copy")
        # Copie de prudence de l'état courant, avant écrasement.
        current = dashboards_path()
        if current.exists() and _load_file(current) is not None:
            try:
                stamp = (now or _datetime.now()).strftime("%Y-%m-%d-%Hh%Mm%Ss")
                _write_history_copy(f"dashboards-{stamp}.json",
                                    current.read_text(encoding="utf-8"))
            except Exception:  # noqa: BLE001 — la prudence ne doit pas empêcher la restauration
                logger.exception("Copie de prudence des tableaux de bord impossible")
        data = _serialize_document(doc)
        rev = _write_data_locked(data)
    return doc, rev
