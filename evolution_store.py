"""Stockage des bases du mode Évolution (SQLite, fichier evolution.db).

Une base (« dataset ») regroupe les caches d'une zone, fusionnées depuis un ou
plusieurs exports CSV. Une cache est identifiée par son code GC ; quand elle
figure dans plusieurs exports, c'est l'export le plus récent (colonne
« Ajouté ») qui fait foi, et à égalité le fichier importé en dernier. Une base
peut donc être complétée au fil du temps par de nouveaux exports : les caches
archivées entre-temps y prennent leur date d'archivage.

Le fichier est distinct de geocaching.db (voir paths.evolution_database_path)
et géré avec le module sqlite3 standard, avec son propre numéro de schéma
(PRAGMA user_version). Chaque appel ouvre sa propre connexion : les fonctions
sont utilisables depuis les requêtes comme depuis la tâche d'import.

`export_csv` produit en flux le CSV fusionné d'une base, dans le même format
que les exports importés : le fichier sert de sauvegarde ou de portage et se
ré-importe tel quel.
"""

from __future__ import annotations

import csv
import csv_formula
import gzip
import hashlib
import io
import json
import logging
import os
import re
import sqlite3
import tempfile
import threading
from collections import OrderedDict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Callable, Dict, Iterator, List, Optional

import zones
from evolution_csv import FileReport, ROW_FIELDS, iter_batches

# v2 : zones de chaque cache (zone_country, zone_region, zone_subregion :
# ids de zones.py, '' = hors carte, NULL = à calculer) et empreinte des
# données de zones ayant servi (datasets.zones_signature).
# v3 : relevés de l'export (favorites, finds, elevation, premium, challenge).
# v4 : date de dernière trouvaille et pourcentage de favoris (PF%).
SCHEMA_VERSION = 4
NAME_MAX_LENGTH = 100
# À incrémenter quand le format de load_payload change : entre dans l'ETag,
# sinon le navigateur garderait un corps 304 périmé, et dans le nom des
# fichiers du cache disque. v3 : colonnes de zones. v4 : plus de nom du jeu
# dans `dataset` (jamais lu ; un renommage ne change pas la révision, le nom
# gardé sur disque aurait survécu aux redémarrages). v5 : propriétaire
# (`owner`, index dans `owners`), pour la page Statistiques. v6 : relevés de
# l'export — `favorites`, `finds`, `elevation` (entiers, null = inconnu),
# `premium`, `challenge` (1 / 0 / null), et `meta.extras` (caches qui en ont).
# v7 : `name` (noms des caches), pour la recherche par code ou nom du panneau
# de filtres — la popup continue de charger le détail à la demande.
PAYLOAD_VERSION = 8

# Propriétaire inconnu dans les exports (compte supprimé…) : compté comme
# une valeur inconnue (« » dans `owners`), pas comme un poseur — il arrivait
# en tête des poseurs d'un jeu national (20 000 caches).
UNKNOWN_OWNERS = frozenset({"[unknown name]"})

# Nombre maximal de paramètres par requête IN (...) : SQLite en accepte 999
# dans les versions anciennes.
_IN_CHUNK = 900

_SCHEMA = """
CREATE TABLE IF NOT EXISTS datasets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    stats TEXT NOT NULL DEFAULT '{}',
    zones_signature TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    report TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS imports_dataset ON imports(dataset_id);
CREATE TABLE IF NOT EXISTS caches (
    dataset_id INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    gc_code TEXT NOT NULL,
    name TEXT,
    type TEXT,
    size TEXT,
    difficulty REAL,
    terrain REAL,
    owner TEXT,
    placed_by TEXT,
    country TEXT,
    region TEXT,
    county TEXT,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    placed TEXT NOT NULL,
    archived_on TEXT,
    is_archived INTEGER NOT NULL,
    exported_at TEXT NOT NULL,
    import_seq INTEGER NOT NULL,
    zone_country TEXT,
    zone_region TEXT,
    zone_subregion TEXT,
    favorites INTEGER,
    finds INTEGER,
    elevation INTEGER,
    premium INTEGER,
    challenge INTEGER,
    last_found TEXT,
    fav_percent REAL,
    PRIMARY KEY (dataset_id, gc_code)
) WITHOUT ROWID;
"""

_COLUMNS = ROW_FIELDS + ("import_seq",)
# Champs comparés pour distinguer une mise à jour réelle d'un simple
# ré-import à l'identique (l'horodatage d'export n'en fait pas partie).
# Les relevés de l'export (après `exported_at` : favoris, trouvailles…)
# n'en font pas partie non plus : ils bougent à chaque export, et leur
# arrivée (colonnes ajoutées en v3) aurait compté chaque cache « mise à
# jour ». Ils sont écrits quand même (toute ligne retenue l'est).
_CONTENT_FIELDS = ROW_FIELDS[1:ROW_FIELDS.index("exported_at")]
_EXPORTED_AT = ROW_FIELDS.index("exported_at")
_IS_ARCHIVED = ROW_FIELDS.index("is_archived")
_ARCHIVED_ON = ROW_FIELDS.index("archived_on")

_UPSERT = (
    f"INSERT INTO caches (dataset_id, {', '.join(_COLUMNS)}) "
    f"VALUES ({', '.join('?' * (len(_COLUMNS) + 1))}) "
    "ON CONFLICT (dataset_id, gc_code) DO UPDATE SET "
    + ", ".join(f"{c} = excluded.{c}" for c in _COLUMNS[1:])
    # Position ou noms peut-être changés : zones recalculées au prochain
    # affichage (_ensure_zones).
    + ", zone_country = NULL, zone_region = NULL, zone_subregion = NULL"
    # Filet de sécurité : jamais d'écrasement par un export plus ancien.
    + " WHERE excluded.exported_at >= caches.exported_at"
)


class EvolutionStoreError(Exception):
    """Erreur métier (nom invalide, base introuvable...), avec un code stable."""

    def __init__(self, code: str, message: str = ""):
        super().__init__(message or code)
        self.code = code


def _now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def connect(db_path) -> sqlite3.Connection:
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30)
    conn.row_factory = sqlite3.Row
    # À répéter pour chaque connexion : sans lui, ON DELETE CASCADE est ignoré.
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA synchronous = NORMAL")
    ensure_schema(conn)
    return conn


def ensure_schema(conn: sqlite3.Connection) -> None:
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version >= SCHEMA_VERSION:
        return
    # WAL : les lectures (liste des bases, données d'une autre base) restent
    # possibles pendant la longue transaction d'un import.
    conn.execute("PRAGMA journal_mode = WAL")
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    if "caches" in tables and version < 2:
        # v1 → v2 : colonnes de zones (vides : calculées au premier affichage).
        for column in ("zone_country", "zone_region", "zone_subregion"):
            conn.execute(f"ALTER TABLE caches ADD COLUMN {column} TEXT")
        conn.execute("ALTER TABLE datasets ADD COLUMN zones_signature TEXT NOT NULL DEFAULT ''")
    if "caches" in tables and version < 3:
        # v2 → v3 : relevés de l'export (vides jusqu'à la prochaine
        # réimportation des exports). Seulement les colonnes absentes.
        present = {r[1] for r in conn.execute("PRAGMA table_info(caches)")}
        for column in ("favorites", "finds", "elevation", "premium", "challenge"):
            if column not in present:
                conn.execute(f"ALTER TABLE caches ADD COLUMN {column} INTEGER")
    if "caches" in tables and version < 4:
        # v3 → v4 : dernière trouvaille et PF% (vides jusqu'à la prochaine
        # réimportation des exports). Seulement les colonnes absentes.
        present = {r[1] for r in conn.execute("PRAGMA table_info(caches)")}
        if "last_found" not in present:
            conn.execute("ALTER TABLE caches ADD COLUMN last_found TEXT")
        if "fav_percent" not in present:
            conn.execute("ALTER TABLE caches ADD COLUMN fav_percent REAL")
    conn.executescript(_SCHEMA)
    conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
    conn.commit()


# ---------------------------------------------------------------------------
# Bases
# ---------------------------------------------------------------------------

def validate_name(name) -> str:
    text = " ".join(str(name or "").split())
    if not text:
        raise EvolutionStoreError("name-empty")
    if len(text) > NAME_MAX_LENGTH:
        raise EvolutionStoreError("name-too-long")
    return text


def _dataset_dict(row: sqlite3.Row, import_count: int = 0) -> dict:
    try:
        stats = json.loads(row["stats"] or "{}")
    except ValueError:
        stats = {}
    return {
        "id": row["id"],
        "name": row["name"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "revision": row["revision"],
        "stats": stats,
        "import_count": import_count,
    }


def list_datasets(db_path) -> List[dict]:
    with _closing(connect(db_path)) as conn:
        counts = dict(conn.execute(
            "SELECT dataset_id, COUNT(*) FROM imports GROUP BY dataset_id").fetchall())
        rows = conn.execute("SELECT * FROM datasets ORDER BY name COLLATE NOCASE").fetchall()
        return [_dataset_dict(r, counts.get(r["id"], 0)) for r in rows]


def get_dataset(db_path, dataset_id: int) -> dict:
    with _closing(connect(db_path)) as conn:
        return _get_dataset(conn, dataset_id)


def _get_dataset(conn: sqlite3.Connection, dataset_id: int) -> dict:
    row = conn.execute("SELECT * FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
    if row is None:
        raise EvolutionStoreError("not-found")
    count = conn.execute(
        "SELECT COUNT(*) FROM imports WHERE dataset_id = ?", (dataset_id,)).fetchone()[0]
    return _dataset_dict(row, count)


def create_dataset(db_path, name) -> dict:
    clean = validate_name(name)
    now = _now()
    with _closing(connect(db_path)) as conn:
        try:
            with conn:
                cur = conn.execute(
                    "INSERT INTO datasets (name, created_at, updated_at, stats) VALUES (?, ?, ?, ?)",
                    (clean, now, now, json.dumps(_empty_stats())),
                )
        except sqlite3.IntegrityError:
            raise EvolutionStoreError("name-taken")
        return _get_dataset(conn, cur.lastrowid)


def rename_dataset(db_path, dataset_id: int, name) -> dict:
    clean = validate_name(name)
    with _closing(connect(db_path)) as conn:
        _get_dataset(conn, dataset_id)
        try:
            with conn:
                conn.execute(
                    "UPDATE datasets SET name = ?, updated_at = ? WHERE id = ?",
                    (clean, _now(), dataset_id),
                )
        except sqlite3.IntegrityError:
            raise EvolutionStoreError("name-taken")
        return _get_dataset(conn, dataset_id)


def delete_dataset(db_path, dataset_id: int) -> None:
    with _closing(connect(db_path)) as conn:
        _get_dataset(conn, dataset_id)
        with conn:
            conn.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))
        _vacuum_if_much_free(conn)
    _forget_payloads(db_path, dataset_id)


# SQLite ne rend jamais les pages libérées au système : la base d'une zone
# nationale garderait ses centaines de Mo après suppression. VACUUM réécrit
# tout le fichier — réservé à ce cas (rare) et à un freelist conséquent.
_VACUUM_MIN_FREE_BYTES = 10 * 1024 * 1024


def _vacuum_if_much_free(conn: sqlite3.Connection) -> None:
    page_size = conn.execute("PRAGMA page_size").fetchone()[0]
    freelist = conn.execute("PRAGMA freelist_count").fetchone()[0]
    if freelist * page_size < _VACUUM_MIN_FREE_BYTES:
        return
    try:
        conn.execute("VACUUM")
    except sqlite3.Error:
        pass  # au pire la base reste volumineuse, elle n'est pas perdue


def list_imports(db_path, dataset_id: int) -> List[dict]:
    with _closing(connect(db_path)) as conn:
        _get_dataset(conn, dataset_id)
        rows = conn.execute(
            "SELECT id, filename, imported_at, report FROM imports WHERE dataset_id = ? ORDER BY id DESC",
            (dataset_id,),
        ).fetchall()
    result = []
    for r in rows:
        try:
            report = json.loads(r["report"] or "{}")
        except ValueError:
            report = {}
        result.append({"id": r["id"], "filename": r["filename"], "imported_at": r["imported_at"],
                       "report": report})
    return result


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------

def import_file(
    db_path,
    dataset_id: int,
    path: str,
    report: FileReport,
    on_progress: Optional[Callable[[float], None]] = None,
) -> FileReport:
    """Fusionne un fichier CSV dans une base, en une transaction.

    Le rapport reçoit, en plus des compteurs de lecture, le classement de
    chaque ligne valide : nouvelle, mise à jour (contenu modifié), inchangée,
    plus ancienne que la version déjà connue (ignorée) ou doublon interne au
    fichier.
    """
    with _closing(connect(db_path)) as conn:
        _get_dataset(conn, dataset_id)
        with conn:
            seq = conn.execute(
                "INSERT INTO imports (dataset_id, filename, imported_at) VALUES (?, ?, ?)",
                (dataset_id, report.filename or "", _now()),
            ).lastrowid
            seen: Dict[str, str] = {}  # code -> horodatage retenu dans ce fichier
            for batch in iter_batches(path, report, on_progress):
                _merge_batch(conn, dataset_id, seq, batch, seen, report)
            stats = _compute_stats(conn, dataset_id)
            conn.execute("UPDATE imports SET report = ? WHERE id = ?",
                         (json.dumps(report.to_dict(), ensure_ascii=False), seq))
            conn.execute(
                "UPDATE datasets SET revision = revision + 1, updated_at = ?, stats = ? WHERE id = ?",
                (_now(), json.dumps(stats), dataset_id),
            )
    _forget_payloads(db_path, dataset_id)
    return report


def _merge_batch(conn, dataset_id: int, seq: int, batch: List[tuple],
                 seen: Dict[str, str], report: FileReport) -> None:
    # Doublons à l'intérieur du fichier : la ligne la plus récente gagne, la
    # dernière à égalité. Ils ne comptent ni comme nouveaux ni comme mis à jour.
    fresh: "OrderedDict[str, tuple]" = OrderedDict()
    rewrites: List[tuple] = []
    for row in batch:
        code = row[0]
        exported_at = row[_EXPORTED_AT]
        if code in fresh:
            report.rows_duplicate += 1
            if exported_at >= fresh[code][_EXPORTED_AT]:
                fresh[code] = row
        elif code in seen:
            report.rows_duplicate += 1
            if exported_at >= seen[code]:
                seen[code] = exported_at
                rewrites.append(row)
        else:
            fresh[code] = row

    existing: Dict[str, sqlite3.Row] = {}
    codes = list(fresh)
    columns = ", ".join(("gc_code",) + _CONTENT_FIELDS + ("exported_at",))
    for start in range(0, len(codes), _IN_CHUNK):
        chunk = codes[start:start + _IN_CHUNK]
        placeholders = ", ".join("?" * len(chunk))
        for r in conn.execute(
            f"SELECT {columns} FROM caches WHERE dataset_id = ? AND gc_code IN ({placeholders})",
            (dataset_id, *chunk),
        ):
            existing[r["gc_code"]] = r

    to_write: List[tuple] = []
    for code, row in fresh.items():
        seen[code] = row[_EXPORTED_AT]
        old = existing.get(code)
        if old is None:
            report.rows_new += 1
            to_write.append(row)
            continue
        if row[_EXPORTED_AT] < old["exported_at"]:
            report.rows_older += 1
            continue
        changed = any(_differs(row[ROW_FIELDS.index(f)], old[f]) for f in _CONTENT_FIELDS)
        if changed:
            report.rows_updated += 1
        else:
            report.rows_unchanged += 1
        if row[_IS_ARCHIVED] and not old["is_archived"]:
            report.rows_newly_archived += 1
        to_write.append(row)

    params = [(dataset_id, *row, seq) for row in to_write + rewrites]
    if params:
        conn.executemany(_UPSERT, params)


def _differs(new, old) -> bool:
    if isinstance(new, float) or isinstance(old, float):
        if new is None or old is None:
            return new is not old
        return abs(float(new) - float(old)) > 1e-9
    return (new if new is not None else None) != (old if old is not None else None)


def _empty_stats() -> dict:
    return {
        "total": 0, "active": 0, "archived": 0, "archived_no_date": 0,
        "min_placed": None, "max_placed": None, "max_archived": None, "snapshot_date": None,
    }


def _compute_stats(conn, dataset_id: int) -> dict:
    row = conn.execute(
        """
        SELECT COUNT(*) AS total,
               SUM(CASE WHEN is_archived = 0 THEN 1 ELSE 0 END) AS active,
               SUM(CASE WHEN is_archived = 1 AND archived_on IS NOT NULL THEN 1 ELSE 0 END) AS archived,
               SUM(CASE WHEN is_archived = 1 AND archived_on IS NULL THEN 1 ELSE 0 END) AS archived_no_date,
               MIN(placed) AS min_placed,
               MAX(placed) AS max_placed,
               MAX(archived_on) AS max_archived,
               MAX(exported_at) AS max_exported
        FROM caches WHERE dataset_id = ?
        """,
        (dataset_id,),
    ).fetchone()
    stats = _empty_stats()
    stats.update({
        "total": row["total"] or 0,
        "active": row["active"] or 0,
        "archived": row["archived"] or 0,
        "archived_no_date": row["archived_no_date"] or 0,
        "min_placed": row["min_placed"],
        "max_placed": row["max_placed"],
        "max_archived": row["max_archived"],
        "snapshot_date": (row["max_exported"] or "")[:10] or None,
    })
    return stats


# ---------------------------------------------------------------------------
# Lecture
# ---------------------------------------------------------------------------

# Charges utiles construites, gardées COMPRESSÉES (gzip) : en mémoire pour
# les dernières, et sur disque à côté de la base (dossier « <base>_payloads »,
# payload_dir) pour qu'un redémarrage ne reconstruise pas. Un jeu national
# (670 000 caches) coûte 4 à 9 s à construire et pèse 41 Mo de JSON, contre
# ~12 Mo compressés relus en quelques dizaines de ms. Le corps compressé est
# servi tel quel (blueprints/evolution.py) : compressé une fois par révision,
# plus à chaque réponse. Clé : (fichier, base, révision, version du format,
# empreinte des zones) — une mise à jour du code ou des données de zones ne
# sert jamais une charge d'avant.
_PAYLOAD_CACHE: "OrderedDict[tuple, bytes]" = OrderedDict()
_PAYLOAD_CACHE_SIZE = 3
_payload_lock = threading.Lock()
# Une construction à la fois : la carte et la page Statistiques ouvertes au
# démarrage n'en paient qu'une (la seconde trouve la première en cache).
_build_lock = threading.Lock()
# Niveau 1 : 0,4 s pour 41 Mo (11,7 Mo) ; le niveau 6 gagne 15 % pour 6× plus.
PAYLOAD_GZIP_LEVEL = 1
_log = logging.getLogger(__name__)


def payload_dir(db_path) -> Path:
    path = Path(db_path)
    return path.with_name(path.stem + "_payloads")


def _payload_key(db_path, dataset: dict) -> tuple:
    signature = zones.data_signature()
    tag = hashlib.sha1(signature.encode("utf-8")).hexdigest()[:12] if signature else "none"
    return (str(Path(db_path)), dataset["id"], dataset["revision"], PAYLOAD_VERSION, tag)


def _payload_file(db_path, key: tuple) -> Path:
    _, dataset_id, revision, version, tag = key
    return payload_dir(db_path) / f"{dataset_id}-r{revision}-p{version}-z{tag}.json.gz"


def _payload_files(db_path, dataset_id: int) -> List[Path]:
    folder = payload_dir(db_path)
    return list(folder.glob(f"{dataset_id}-r*.json.gz")) if folder.is_dir() else []


def _forget_payloads(db_path, dataset_id: int) -> None:
    key_prefix = (str(Path(db_path)), dataset_id)
    with _payload_lock:
        for key in [k for k in _PAYLOAD_CACHE if k[:2] == key_prefix]:
            del _PAYLOAD_CACHE[key]
    for path in _payload_files(db_path, dataset_id):
        try:
            path.unlink()
        except OSError:  # lu au même moment (Windows) : écrasé ou retiré plus tard
            pass


def _remember_payload(key: tuple, body: bytes) -> None:
    with _payload_lock:
        _PAYLOAD_CACHE[key] = body
        _PAYLOAD_CACHE.move_to_end(key)
        while len(_PAYLOAD_CACHE) > _PAYLOAD_CACHE_SIZE:
            _PAYLOAD_CACHE.popitem(last=False)


def _read_payload_file(path: Path) -> Optional[bytes]:
    try:
        body = path.read_bytes()
    except OSError:
        return None
    # Écrit par remplacement atomique : un fichier présent est complet ; on
    # vérifie seulement l'en-tête gzip (fichier étranger ou abîmé).
    return body if len(body) > 18 and body[:2] == b"\x1f\x8b" else None


def _write_payload_file(db_path, key: tuple, body: bytes) -> None:
    path = _payload_file(db_path, key)
    tmp = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
        with os.fdopen(fd, "wb") as fh:
            fh.write(body)
        os.replace(tmp, path)
        tmp = None
    except OSError:
        # Cache seulement : la charge reste servie depuis la mémoire.
        _log.warning("évolution : cache disque de la base %s non écrit", key[1], exc_info=True)
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass
    # Révisions précédentes de la même base : périmées.
    for old in _payload_files(db_path, key[1]):
        if old != path:
            try:
                old.unlink()
            except OSError:
                pass


def _ensure_zones(conn: sqlite3.Connection, dataset_id: int) -> int:
    """Rattache aux zones les caches qui ne le sont pas encore (nouvelles,
    modifiées par un import), ou toutes si les données de zones ont changé
    depuis le dernier calcul. Nombre de caches traitées ; 0 sans données de
    zones (colonnes laissées vides)."""
    index = zones.get_index()
    signature = zones.data_signature()
    if not signature or not index.available():
        return 0
    stored = conn.execute("SELECT zones_signature FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
    full = stored is None or stored[0] != signature
    where = "" if full else " AND zone_country IS NULL"
    rows = conn.execute(
        "SELECT gc_code, type, country, region, county, lat, lon FROM caches WHERE dataset_id = ?" + where,
        (dataset_id,),
    ).fetchall()
    updates = []
    for r in rows:
        # Locationless : position et pays fictifs, hors carte.
        a = zones.NO_ZONE if zones.is_locationless(r["type"]) else index.assign(
            country=r["country"], state=r["region"], county=r["county"], lat=r["lat"], lon=r["lon"])
        updates.append((a.country or "", a.region or "", a.subregion or "", dataset_id, r["gc_code"]))
    with conn:
        if updates:
            conn.executemany(
                "UPDATE caches SET zone_country = ?, zone_region = ?, zone_subregion = ? "
                "WHERE dataset_id = ? AND gc_code = ?", updates)
        if full:
            conn.execute("UPDATE datasets SET zones_signature = ? WHERE id = ?", (signature, dataset_id))
    return len(updates)


def load_payload_gzip(db_path, dataset_id: int) -> tuple:
    """(base, charge de load_payload compressée en gzip) : mémoire, puis cache
    disque, puis construction (gardée dans les deux)."""
    dataset = get_dataset(db_path, dataset_id)
    key = _payload_key(db_path, dataset)
    with _payload_lock:
        cached = _PAYLOAD_CACHE.get(key)
        if cached is not None:
            _PAYLOAD_CACHE.move_to_end(key)
            return dataset, cached
    with _build_lock:
        with _payload_lock:
            cached = _PAYLOAD_CACHE.get(key)
        cacheable = True
        if cached is None:
            cached = _read_payload_file(_payload_file(db_path, key))
            if cached is None:
                built, cacheable = _build_payload(db_path, dataset)
                cached = gzip.compress(built, PAYLOAD_GZIP_LEVEL, mtime=0)
                if cacheable:
                    _write_payload_file(db_path, key, cached)
        # Zones non rattachées à cause du verrou d'écriture (import en cours) :
        # servie mais pas gardée — la prochaine requête retente le
        # rattachement au lieu de rester sans zones jusqu'à la révision suivante.
        if cacheable:
            _remember_payload(key, cached)
    return dataset, cached


def load_payload(db_path, dataset_id: int) -> tuple:
    """(base, JSON en colonnes encodé en UTF-8) pour l'affichage d'une base.

    Format pensé pour 100 000+ caches : des tableaux parallèles plutôt qu'une
    FeatureCollection, et seulement ce dont le rendu a besoin (le propriétaire,
    `owner` index dans `owners`, sert à la page Statistiques ; le nom, `name`,
    sert à la recherche du panneau de filtres — la popup, elle, charge taille,
    D/T et propriétaire à la demande). Les dates sont des
    jours depuis `origin` (le placement le plus ancien) ; archived vaut -1
    quand la cache ne disparaît pas (active, ou archivée sans date connue).
    status : 0 active, 1 archivée datée, 2 archivée sans date.

    Les champs filtrables (type, taille, difficulté, terrain, pays, région,
    département) sont des index dans des tables de libellés dédupliqués
    (`types`, `sizes`, `difficulties`, `terrains`, `countries`, `regions`,
    `counties`). Le libellé vide « » désigne une valeur inconnue : côté
    filtre, une telle ligne passe toujours le critère. Difficulté et terrain
    sont formatés comme les options HTML du filtre (« 1 », « 1.5 », …, « 5 »).

    Gardée compressée (load_payload_gzip) : ce corps décompressé sert aux
    clients qui n'acceptent pas gzip et aux tests.
    """
    dataset, body = load_payload_gzip(db_path, dataset_id)
    return dataset, gzip.decompress(body)


def _build_payload(db_path, dataset: dict) -> tuple:
    """(JSON en octets, cacheable). cacheable vaut False quand le rattachement
    des zones a échoué sur le verrou d'écriture (import en cours sur une autre
    base) : la charge est servie sans zones mais ne doit pas être gardée,
    sinon elle le resterait jusqu'à la prochaine révision."""
    dataset_id = dataset["id"]
    cacheable = True
    with _closing(connect(db_path)) as conn:
        # Zones (cartes par zones, docs/carte-zones.md) : calculées une fois,
        # puis gardées dans la base.
        try:
            _ensure_zones(conn, dataset_id)
        except sqlite3.OperationalError as exc:
            # « database is locked » : transitoire, un import monopolise
            # l'écriture. Les autres erreurs sont servies sans zones comme avant.
            cacheable = "locked" not in str(exc).lower()
            _log.exception("zones : rattachement du jeu %s impossible", dataset_id)
        except Exception:  # noqa: BLE001 — la carte s'affiche sans zones
            _log.exception("zones : rattachement du jeu %s impossible", dataset_id)
        rows = conn.execute(
            "SELECT gc_code, name, lon, lat, placed, archived_on, is_archived, "
            "type, size, difficulty, terrain, country, region, county, "
            "zone_country, zone_region, zone_subregion, owner, "
            "favorites, finds, elevation, premium, challenge, "
            "last_found, fav_percent "
            "FROM caches WHERE dataset_id = ? ORDER BY placed, gc_code",
            (dataset_id,),
        ).fetchall()

    stats = dataset["stats"]
    origin = rows[0]["placed"] if rows else (stats.get("snapshot_date") or date.today().isoformat())
    origin_ord = date.fromisoformat(origin).toordinal()
    ordinals: Dict[str, int] = {}

    def day(iso: str) -> int:
        value = ordinals.get(iso)
        if value is None:
            value = date.fromisoformat(iso).toordinal() - origin_ord
            ordinals[iso] = value
        return value

    tables = {"type": {}, "size": {}, "difficulty": {}, "terrain": {},
              "country": {}, "region": {}, "county": {},
              "zone_country": {}, "zone_region": {}, "zone_subregion": {}, "owner": {}}

    def index_of(kind: str, value) -> int:
        table = tables[kind]
        label = value or ""
        idx = table.get(label)
        if idx is None:
            idx = table[label] = len(table)
        return idx

    def index_of_rating(kind: str, value) -> int:
        # Colonne REAL nullable : le libellé suit le format des options du
        # filtre (« 1 », « 1.5 », …, « 5 ») ; NULL devient « » (inconnu).
        return index_of(kind, "" if value is None else f"{value:g}")

    payload = {
        "dataset": {"id": dataset["id"], "revision": dataset["revision"]},
        "origin": origin,
        "count": len(rows),
        "code": [], "name": [], "lon": [], "lat": [], "placed": [], "archived": [], "status": [],
        "type": [], "size": [], "difficulty": [], "terrain": [],
        "country": [], "region": [], "county": [],
        "zone_country": [], "zone_region": [], "zone_subregion": [], "owner": [],
        "favorites": [], "finds": [], "elevation": [], "premium": [], "challenge": [],
        "last_found": [], "fav_percent": [],
    }
    extras = 0
    for r in rows:
        payload["code"].append(r["gc_code"])
        payload["name"].append(r["name"] or "")
        payload["lon"].append(round(r["lon"], 6))
        payload["lat"].append(round(r["lat"], 6))
        payload["placed"].append(day(r["placed"]))
        if r["is_archived"] and r["archived_on"]:
            payload["archived"].append(day(r["archived_on"]))
            payload["status"].append(1)
        else:
            payload["archived"].append(-1)
            payload["status"].append(2 if r["is_archived"] else 0)
        payload["type"].append(index_of("type", r["type"]))
        payload["size"].append(index_of("size", r["size"]))
        payload["difficulty"].append(index_of_rating("difficulty", r["difficulty"]))
        payload["terrain"].append(index_of_rating("terrain", r["terrain"]))
        payload["country"].append(index_of("country", r["country"]))
        payload["region"].append(index_of("region", r["region"]))
        payload["county"].append(index_of("county", r["county"]))
        for name in ("zone_country", "zone_region", "zone_subregion"):
            payload[name].append(index_of(name, r[name]))
        owner = r["owner"]
        payload["owner"].append(index_of("owner", "" if owner in UNKNOWN_OWNERS else owner))
        payload["last_found"].append(day(r["last_found"]) if r["last_found"] else -1)
        payload["fav_percent"].append(r["fav_percent"])
        known = False
        for name in ("favorites", "finds", "elevation", "premium", "challenge"):
            value = r[name]
            payload[name].append(value)
            known = known or value is not None
        # PF% et dernière trouvaille comptent aussi comme relevés (v8) : une
        # base réimportée avant la v4 ne doit pas passer pour complète.
        known = known or r["fav_percent"] is not None or bool(r["last_found"])
        extras += known
    payload["types"] = list(tables["type"])
    payload["sizes"] = list(tables["size"])
    payload["difficulties"] = list(tables["difficulty"])
    payload["terrains"] = list(tables["terrain"])
    payload["countries"] = list(tables["country"])
    payload["regions"] = list(tables["region"])
    payload["counties"] = list(tables["county"])
    # Ids de zones ('' = hors carte ou pas calculé) : « zone_countries »… .
    payload["zone_countries"] = list(tables["zone_country"])
    payload["zone_regions"] = list(tables["zone_region"])
    payload["zone_subregions"] = list(tables["zone_subregion"])
    payload["owners"] = list(tables["owner"])
    payload["meta"] = {
        "total": stats.get("total", len(rows)),
        "active": stats.get("active", 0),
        "archived": stats.get("archived", 0),
        "archivedNoDate": stats.get("archived_no_date", 0),
        "minPlaced": stats.get("min_placed"),
        "maxPlaced": stats.get("max_placed"),
        "maxArchived": stats.get("max_archived"),
        "snapshotDate": stats.get("snapshot_date"),
        # Caches qui ont au moins un relevé de l'export (0 : exports à
        # réimporter depuis la v3 du schéma).
        "extras": extras,
    }
    # Relevé absent de toute la base (exports importés avant la v3, ou outil
    # qui ne le fournit pas) : colonne omise — 670 000 « null » pesaient
    # 4 Mo chacune ; la page lit une colonne absente comme inconnue.
    for name in ("favorites", "finds", "elevation", "premium", "challenge"):
        if all(value is None for value in payload[name]):
            del payload[name]
    if all(value is None for value in payload["fav_percent"]):
        del payload["fav_percent"]
    if all(value == -1 for value in payload["last_found"]):
        del payload["last_found"]
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), cacheable


def load_share_rows(db_path, dataset_id: int) -> tuple:
    """(base, lignes) pour la part des caches trouvées par zone
    (zone_share.py) : code, position, dates, zones. Rattache d'abord aux zones
    les caches qui ne le sont pas encore, comme load_payload."""
    dataset = get_dataset(db_path, dataset_id)
    with _closing(connect(db_path)) as conn:
        try:
            _ensure_zones(conn, dataset_id)
        except Exception:  # noqa: BLE001 — part calculée sans zones (hors carte)
            import logging
            logging.getLogger(__name__).exception("zones : rattachement du jeu %s impossible", dataset_id)
        rows = conn.execute(
            "SELECT gc_code, lat, lon, placed, archived_on, is_archived, "
            "zone_country, zone_region, zone_subregion "
            "FROM caches WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchall()
    return dataset, rows


def zone_name_groups(db_path, dataset_id: int) -> tuple:
    """(base, groupes) pour le rapport de rattachement (zone_report.py) :
    caches comptées par noms bruts (pays, région, département) et zones
    retenues, sans les locationless (pays fictif, rien à signaler). Rattache
    d'abord les caches qui ne le sont pas encore."""
    dataset = get_dataset(db_path, dataset_id)
    with _closing(connect(db_path)) as conn:
        try:
            _ensure_zones(conn, dataset_id)
        except Exception:  # noqa: BLE001 — rapport sans zones (hors carte)
            import logging
            logging.getLogger(__name__).exception("zones : rattachement du jeu %s impossible", dataset_id)
        rows = conn.execute(
            "SELECT country, region, county, zone_country, zone_region, zone_subregion, COUNT(*) "
            "FROM caches WHERE dataset_id = ? AND COALESCE(type, '') != ? "
            "GROUP BY country, region, county, zone_country, zone_region, zone_subregion",
            (dataset_id, zones.LOCATIONLESS_CACHE_TYPE),
        ).fetchall()
    return dataset, [tuple(r) for r in rows]


def get_cache(db_path, dataset_id: int, gc_code: str) -> dict:
    with _closing(connect(db_path)) as conn:
        _get_dataset(conn, dataset_id)
        row = conn.execute(
            "SELECT gc_code, name, type, size, difficulty, terrain, owner, placed_by, country, "
            "region, county, placed, archived_on, is_archived, exported_at "
            "FROM caches WHERE dataset_id = ? AND gc_code = ?",
            (dataset_id, str(gc_code or "").strip().upper()),
        ).fetchone()
    if row is None:
        raise EvolutionStoreError("cache-not-found")
    return dict(row)


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------

# En-tête produit : celui des exports réels, que evolution_csv.HEADER_ALIASES
# reconnaît tel quel — le fichier est ré-importable (sauvegarde d'une base,
# portage d'une zone vers une autre installation). Écrit en dur plutôt que
# via csv.writer pour garder les guillemets exacts des exports réels.
_EXPORT_HEADER = (
    '"GC code","Nom de la géocache",Type,Taille,Difficulté,Terrain,'
    'Propriétaire,"Placée par",Pays,Région,Département,Latitude,Longitude,'
    '"Date de placement","Dernière date d\'archivage",Archivée,Ajouté,'
    'PF,Trouvées,"Elévation (m)",Premium,Challenge,'
    '"Date de dernière trouvaille","PF%"'
)
# Lignes par morceau produit : les bases peuvent dépasser 100 000 caches, le
# corps complet ne doit jamais être matérialisé en mémoire.
_EXPORT_CHUNK = 5000


def export_csv(db_path, dataset_id: int) -> Iterator[str]:
    """CSV fusionné d'une base, produit en flux (morceaux de texte UTF-8).

    Mêmes en-têtes et mêmes valeurs que les exports réels, dans l'ordre
    (placement, code) de load_payload : le fichier se ré-importe tel quel par
    le même parseur, dans cette base ou une autre. L'existence de la base est
    vérifiée par l'appelant (la route renvoie 404 avant de streamer).
    """
    def text(value) -> str:
        # Neutralisé contre les cellules-formules (csv_formula, même règle
        # que csv_cell.mjs) : noms et pseudos viennent de tiers. Le parseur
        # d'import retire l'apostrophe de garde — l'aller-retour est exact.
        return csv_formula.neutralize(value)

    def rating(value) -> str:
        # « 1 », « 1.5 »…, « » pour NULL (format des options du filtre).
        return "" if value is None else f"{value:g}"

    def number(value) -> str:
        return "" if value is None else str(value)

    def flag(value) -> str:
        return "" if value is None else ("true" if value else "false")

    with _closing(connect(db_path)) as conn:
        # BOM UTF-8 en premier : Excel lit alors les accents ; read_header
        # l'ignore sans peine via l'encodage utf-8-sig.
        yield "\ufeff"
        yield _EXPORT_HEADER + "\r\n"
        buf = io.StringIO()
        writer = csv.writer(buf)
        pending = 0
        # Le curseur est itéré ligne à ligne (pas de fetchall) : la lecture
        # reste un simple scan même sur une très grosse base.
        for r in conn.execute(
            "SELECT gc_code, name, type, size, difficulty, terrain, owner, "
            "placed_by, country, region, county, lat, lon, placed, "
            "archived_on, is_archived, exported_at, "
            "favorites, finds, elevation, premium, challenge, "
            "last_found, fav_percent "
            "FROM caches WHERE dataset_id = ? ORDER BY placed, gc_code",
            (dataset_id,),
        ):
            writer.writerow((
                r["gc_code"],
                text(r["name"]), text(r["type"]), text(r["size"]),
                rating(r["difficulty"]), rating(r["terrain"]),
                text(r["owner"]), text(r["placed_by"]),
                text(r["country"]), text(r["region"]), text(r["county"]),
                # repr() : précision complète du float stocké.
                repr(float(r["lat"])), repr(float(r["lon"])),
                r["placed"], text(r["archived_on"]),
                "true" if r["is_archived"] else "false",
                text(r["exported_at"]),
                number(r["favorites"]), number(r["finds"]), number(r["elevation"]),
                flag(r["premium"]), flag(r["challenge"]),
                text(r["last_found"]),
                "" if r["fav_percent"] is None else f"{r['fav_percent']:g}",
            ))
            pending += 1
            if pending >= _EXPORT_CHUNK:
                yield buf.getvalue()
                buf.seek(0)
                buf.truncate()
                pending = 0
        if pending:
            yield buf.getvalue()


# ---------------------------------------------------------------------------
# Export GPX
# ---------------------------------------------------------------------------

# Format des Pocket Queries de geocaching.com (GPX 1.0 + extension Groundspeak
# 1.0.1) : le plus largement lu (GSAK, c:geo, Locus, GPS Garmin…). Une
# cache par <wpt>, sans description, indice ni logs : les exports CSV ne les
# contiennent pas.
_GPX_HEADER = (
    '<?xml version="1.0" encoding="utf-8"?>\r\n'
    '<gpx xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
    'xmlns:xsd="http://www.w3.org/2001/XMLSchema" version="1.0" creator="MyGCFlow" '
    'xsi:schemaLocation="http://www.topografix.com/GPX/1/0 '
    'http://www.topografix.com/GPX/1/0/gpx.xsd '
    'http://www.groundspeak.com/cache/1/0/1 '
    'http://www.groundspeak.com/cache/1/0/1/cache.xsd" '
    'xmlns="http://www.topografix.com/GPX/1/0" '
    'xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">\r\n'
)
_GPX_CHUNK = 2000
# Caractères interdits en XML 1.0 (contrôles hors tabulation / sauts de
# ligne) : un nom de cache qui en porte rendrait tout le fichier illisible.
_XML_INVALID_RE = re.compile("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\ufffe\\uffff]")
# Alphabet des codes GC au-delà de GCFFFF (base 31, sans I, L, O, S, U).
_GC_ALPHABET = "0123456789ABCDEFGHJKMNPQRTVWXYZ"


def gc_code_to_id(gc_code: str) -> Optional[int]:
    """Identifiant numérique geocaching.com d'un code GC (attribut `id`).

    Jusqu'à GCFFFF le code est l'id en hexadécimal ; au-delà, base 31
    décalée de 411 120 (GCG000 = 65 536). None si le code est illisible.
    """
    body = str(gc_code or "").upper()[2:]
    if not body:
        return None
    if len(body) <= 4:
        try:
            value = int(body, 16)
        except ValueError:
            value = None
        if value is not None and value < 0x10000:
            return value
    total = 0
    for char in body:
        digit = _GC_ALPHABET.find(char)
        if digit < 0:
            return None
        total = total * 31 + digit
    return total - 411120


def _xml_text(value) -> str:
    text = _XML_INVALID_RE.sub("", "" if value is None else str(value))
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _xml_attr(value) -> str:
    return _xml_text(value).replace('"', "&quot;")


def _gpx_waypoint(r: sqlite3.Row) -> str:
    code = r["gc_code"]
    name = r["name"] or code
    cache_type = r["type"] or ""
    size = r["size"] or "Not chosen"
    owner = r["owner"] or ""
    placed_by = r["placed_by"] or owner
    difficulty = "" if r["difficulty"] is None else f"{r['difficulty']:g}"
    terrain = "" if r["terrain"] is None else f"{r['terrain']:g}"
    archived = bool(r["is_archived"])
    cache_id = gc_code_to_id(code)

    desc = name
    if placed_by:
        desc += f" by {placed_by}"
    if cache_type:
        desc += f", {cache_type}"
    if difficulty or terrain:
        desc += f" ({difficulty or '?'}/{terrain or '?'})"

    parts = [f'  <wpt lat="{float(r["lat"])!r}" lon="{float(r["lon"])!r}">\r\n']
    if r["elevation"] is not None:
        parts.append(f"    <ele>{int(r['elevation'])}</ele>\r\n")
    parts.append(f"    <time>{_xml_text(r['placed'])}T00:00:00Z</time>\r\n")
    parts.append(f"    <name>{_xml_text(code)}</name>\r\n")
    parts.append(f"    <desc>{_xml_text(desc)}</desc>\r\n")
    parts.append(f"    <url>https://coord.info/{_xml_text(code)}</url>\r\n")
    parts.append(f"    <urlname>{_xml_text(name)}</urlname>\r\n")
    parts.append("    <sym>Geocache</sym>\r\n")
    parts.append(f"    <type>Geocache{'|' + _xml_text(cache_type) if cache_type else ''}</type>\r\n")
    id_attr = f'id="{cache_id}" ' if cache_id is not None else ""
    parts.append(
        f'    <groundspeak:cache {id_attr}available="{"False" if archived else "True"}" '
        f'archived="{"True" if archived else "False"}">\r\n'
    )
    parts.append(f"      <groundspeak:name>{_xml_text(name)}</groundspeak:name>\r\n")
    parts.append(f"      <groundspeak:placed_by>{_xml_text(placed_by)}</groundspeak:placed_by>\r\n")
    parts.append(f"      <groundspeak:owner>{_xml_text(owner)}</groundspeak:owner>\r\n")
    parts.append(f"      <groundspeak:type>{_xml_text(cache_type)}</groundspeak:type>\r\n")
    parts.append(f"      <groundspeak:container>{_xml_text(size)}</groundspeak:container>\r\n")
    parts.append("      <groundspeak:attributes />\r\n")
    parts.append(f"      <groundspeak:difficulty>{difficulty}</groundspeak:difficulty>\r\n")
    parts.append(f"      <groundspeak:terrain>{terrain}</groundspeak:terrain>\r\n")
    parts.append(f"      <groundspeak:country>{_xml_text(r['country'])}</groundspeak:country>\r\n")
    parts.append(f"      <groundspeak:state>{_xml_text(r['region'])}</groundspeak:state>\r\n")
    parts.append('      <groundspeak:short_description html="False" />\r\n')
    parts.append('      <groundspeak:long_description html="False" />\r\n')
    parts.append("      <groundspeak:encoded_hints />\r\n")
    parts.append("      <groundspeak:logs />\r\n")
    parts.append("      <groundspeak:travelbugs />\r\n")
    parts.append("    </groundspeak:cache>\r\n")
    parts.append("  </wpt>\r\n")
    return "".join(parts)


_GPX_COLUMNS = (
    "c.gc_code, c.name, c.type, c.size, c.difficulty, c.terrain, c.owner, "
    "c.placed_by, c.country, c.region, c.lat, c.lon, c.placed, c.is_archived, "
    "c.elevation"
)


def export_gpx(db_path, dataset_id: int, codes: Optional[List[str]] = None,
               title: str = "", now: Optional[datetime] = None) -> Iterator[str]:
    """GPX des caches d'une base, produit en flux (morceaux de texte UTF-8).

    `codes` restreint l'export à ces codes GC (sélection filtrée de la
    carte) ; None exporte toute la base. Les caches archivées gardent
    `archived="True"` : l'appelant choisit de les inclure ou non. Ordre
    (placement, code), comme l'export CSV. L'existence de la base est
    vérifiée par l'appelant.
    """
    stamp = (now or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")
    with _closing(connect(db_path)) as conn:
        if codes is None:
            cursor = conn.execute(
                f"SELECT {_GPX_COLUMNS} FROM caches c WHERE c.dataset_id = ? "
                "ORDER BY c.placed, c.gc_code",
                (dataset_id,),
            )
        else:
            # Table temporaire plutôt que IN (...) : une sélection peut
            # compter des centaines de milliers de codes.
            conn.execute("CREATE TEMP TABLE IF NOT EXISTS gpx_selection (code TEXT PRIMARY KEY)")
            conn.execute("DELETE FROM gpx_selection")
            conn.executemany(
                "INSERT OR IGNORE INTO gpx_selection (code) VALUES (?)",
                ((str(c).strip().upper(),) for c in codes if c),
            )
            cursor = conn.execute(
                f"SELECT {_GPX_COLUMNS} FROM caches c "
                "JOIN gpx_selection s ON s.code = c.gc_code "
                "WHERE c.dataset_id = ? ORDER BY c.placed, c.gc_code",
                (dataset_id,),
            )
        yield _GPX_HEADER
        yield f"  <name>{_xml_text(title or 'MyGCFlow')}</name>\r\n"
        yield "  <desc>Geocache file generated by MyGCFlow</desc>\r\n"
        yield "  <author>MyGCFlow</author>\r\n"
        yield f"  <time>{stamp}</time>\r\n"
        yield "  <keywords>cache, geocache</keywords>\r\n"
        chunk = []
        for r in cursor:
            chunk.append(_gpx_waypoint(r))
            if len(chunk) >= _GPX_CHUNK:
                yield "".join(chunk)
                chunk = []
        if chunk:
            yield "".join(chunk)
        yield "</gpx>\r\n"


class _closing:
    """Ferme la connexion en sortie de bloc (sqlite3.Connection ne le fait pas)."""

    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn

    def __enter__(self) -> sqlite3.Connection:
        return self.conn

    def __exit__(self, *exc) -> None:
        self.conn.close()
