"""Versionnement du schéma de la base SQLite.

`db.create_all()` crée les tables absentes mais ne modifie jamais une table
existante : une colonne ajoutée au modèle casserait la base d'un utilisateur
qui met à jour l'application. Le numéro de schéma est stocké dans la base
elle-même (PRAGMA user_version, 0 pour une base jamais migrée) et chaque
migration n'est appliquée qu'une fois, dans l'ordre. À l'inverse, une base
dont le numéro dépasse celui connu de l'exécutable est refusée avant tout
`create_all()` : revenir à une version antérieure sans restaurer de sauvegarde
ne doit pas réécrire un format que cette version ne comprend pas.

Pour faire évoluer le schéma : modifier models.py, puis ajouter à MIGRATIONS
une fonction `(version suivante, fonction)` qui amène une base existante au
nouveau schéma. Ne jamais modifier une migration déjà publiée.
"""

from __future__ import annotations

import logging
import os
import sqlite3
import urllib.parse
from pathlib import Path

logger = logging.getLogger(__name__)


class NewerSchemaError(RuntimeError):
    """Base migrée par une version de MyGCFlow plus récente que l'exécutable."""

    def __init__(self, database_version: int, supported_version: int):
        self.database_version = int(database_version)
        self.supported_version = int(supported_version)
        super().__init__(
            f"schéma de base v{self.database_version} incompatible avec cette "
            f"version de MyGCFlow (v{self.supported_version} au plus)"
        )


class DatabaseCorruptedError(RuntimeError):
    """Base illisible ou incohérente détectée au démarrage. `backup` est la
    sauvegarde d'avant migration la plus récente, None s'il n'en existe pas."""

    def __init__(self, path: Path, detail: str, backup: Path | None):
        self.path = path
        self.detail = detail
        self.backup = backup
        super().__init__(f"base de données corrompue ({detail}) : {path}")


def diagnose_database(path: Path) -> str | None:
    """Diagnostic de corruption par `PRAGMA quick_check`, None si la base est
    saine, absente ou vide (un fichier vide est une base neuve légitime).

    quick_check lit chaque page — trop coûteux pour chaque démarrage (~0,4 s
    pour 30 Mo) : il n'arbitre qu'un démarrage déjà échoué, à coût nul sur
    le chemin sain. Ouverture en lecture seule : une connexion ordinaire
    créerait le fichier absent."""
    try:
        if not path.exists() or path.stat().st_size == 0:
            return None
    except OSError:
        return None
    try:
        # URI encodée : un « ? » ou « # » dans le chemin de l'utilisateur
        # casserait l'interrogation sinon. Séparateurs « / » pour SQLite.
        posix = urllib.parse.quote(str(path).replace(os.sep, "/"))
        conn = sqlite3.connect(f"file:{posix}?mode=ro", uri=True)
    except sqlite3.OperationalError:
        # Verrouillage (processus zombie…) ou droits : pas une corruption —
        # l'échec d'origine doit remonter tel quel plutôt qu'un diagnostic
        # effrayant et faux.
        return None
    except sqlite3.Error as exc:
        return str(exc)
    try:
        rows = conn.execute("PRAGMA quick_check").fetchall()
    except sqlite3.OperationalError:
        return None
    except sqlite3.Error as exc:
        return str(exc)
    finally:
        conn.close()
    problems = [str(row[0]) for row in rows if row[0] != "ok"]
    return "; ".join(problems[:3]) if problems else None


def find_latest_backup(db_path: Path) -> Path | None:
    """Sauvegarde d'avant migration la plus récente de cette base, ou None —
    la version croît avec le temps, le tri de `_backup_files` suffit."""
    backups = _backup_files(db_path)
    return backups[-1][1] if backups else None


def _v1_colonnes_et_index(db):
    # Rattrape toutes les bases antérieures au versionnement : colonnes
    # ajoutées au fil des versions et index de filtrage. Idempotent.
    # Recopie exacte des anciens ensure_geocache_columns/indexes de bdd.py —
    # cette migration leur déléguait, et leur retrait (double emploi avec le
    # versionnement) ne doit pas la casser : une migration publiée reste
    # rejouable à l'identique. Les index ix_geocache_published_date et
    # ix_geocache_type_date, créés ici fidèlement, sont retirés par la
    # migration v47 — inutiles depuis que le filtrage est côté client.
    from sqlalchemy import text
    columns = {
        'gc_code': "ALTER TABLE geocache ADD COLUMN gc_code VARCHAR(255)",
        'cache_name': "ALTER TABLE geocache ADD COLUMN cache_name VARCHAR(255)",
        'time_find': "ALTER TABLE geocache ADD COLUMN time_find VARCHAR(16)",
        'found': "ALTER TABLE geocache ADD COLUMN found BOOLEAN DEFAULT 0",
        'published_date': "ALTER TABLE geocache ADD COLUMN published_date DATETIME",
        'country': "ALTER TABLE geocache ADD COLUMN country VARCHAR(100)",
        'state': "ALTER TABLE geocache ADD COLUMN state VARCHAR(100)",
        'owner': "ALTER TABLE geocache ADD COLUMN owner VARCHAR(255)",
        'placed_by': "ALTER TABLE geocache ADD COLUMN placed_by VARCHAR(255)",
        'attributes': "ALTER TABLE geocache ADD COLUMN attributes TEXT",
    }
    indexes = {
        'ix_geocache_date_find': "CREATE INDEX IF NOT EXISTS ix_geocache_date_find ON geocache (date_find)",
        'ix_geocache_published_date': "CREATE INDEX IF NOT EXISTS ix_geocache_published_date ON geocache (published_date)",
        'ix_geocache_type_date': "CREATE INDEX IF NOT EXISTS ix_geocache_type_date ON geocache (cache_type, date_find)",
        'ix_geocache_country_state': "CREATE INDEX IF NOT EXISTS ix_geocache_country_state ON geocache (country, state)",
    }
    with db.engine.begin() as conn:
        existing = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(geocache)")}
        for col, stmt in columns.items():
            if col not in existing:
                conn.exec_driver_sql(stmt)
        present = {row[0] for row in conn.exec_driver_sql(
            "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='geocache'")}
        for idx_name, stmt in indexes.items():
            if idx_name not in present:
                conn.exec_driver_sql(stmt)


def _v2_tables_lab(db):
    # Tables Adventure Lab (historique + découvertes). Idempotent :
    # db.create_all() les crée déjà sur base neuve ; cette migration couvre
    # les bases où create_all aurait été sauté ou partiellement appliqué.
    from sqlalchemy import text
    with db.engine.begin() as conn:
        conn.execute(text(
            "CREATE TABLE IF NOT EXISTS lab_collection ("
            "id INTEGER PRIMARY KEY, uid VARCHAR(64) UNIQUE NOT NULL, "
            "account_label VARCHAR(255), revision INTEGER NOT NULL DEFAULT 0, "
            "last_import_at DATETIME, last_exported_at DATETIME, "
            "last_coverage VARCHAR(16), last_import_summary TEXT, "
            "created_at DATETIME)"
        ))
        conn.execute(text(
            "CREATE TABLE IF NOT EXISTS lab_discovery ("
            "id INTEGER PRIMARY KEY, "
            "collection_id INTEGER NOT NULL REFERENCES lab_collection (id), "
            "local_uid VARCHAR(64) NOT NULL, "
            "adventure_uuid VARCHAR(64), stage_uuid VARCHAR(64), "
            "adventure_title VARCHAR(255), stage_title VARCHAR(255), "
            "adventure_url VARCHAR(512), "
            "found_date DATE, found_at_utc DATETIME, "
            "found_at_offset_minutes INTEGER, "
            "date_precision VARCHAR(16), date_basis VARCHAR(32), "
            "source_date_text VARCHAR(64), "
            "latitude FLOAT, longitude FLOAT, "
            "coordinate_scope VARCHAR(16), coordinate_source VARCHAR(32), "
            "coordinate_status VARCHAR(16), "
            "source_format VARCHAR(32), source_record_key VARCHAR(128), "
            "is_archived BOOLEAN DEFAULT 0, "
            "imported_at DATETIME, updated_at DATETIME, "
            "CONSTRAINT uq_lab_discovery_stage UNIQUE (collection_id, stage_uuid), "
            "CONSTRAINT uq_lab_discovery_local_uid UNIQUE (collection_id, local_uid))"
        ))
        for idx in (
            "CREATE INDEX IF NOT EXISTS ix_lab_discovery_found_date "
            "ON lab_discovery (collection_id, found_date)",
            "CREATE INDEX IF NOT EXISTS ix_lab_discovery_adventure "
            "ON lab_discovery (collection_id, adventure_uuid)",
            "CREATE INDEX IF NOT EXISTS ix_lab_discovery_coord_status "
            "ON lab_discovery (collection_id, coordinate_status)",
        ):
            conn.execute(text(idx))


def _v3_lab_echec_recuperation(db):
    # Mémoire des Adventures que lab2gpx n'a pas su servir. Idempotent :
    # db.create_all() pose déjà la colonne sur une table créée à l'instant.
    with db.engine.begin() as conn:
        columns = {row[1] for row in
                   conn.exec_driver_sql("PRAGMA table_info(lab_discovery)")}
        if "coord_fetch_failed_at" not in columns:
            conn.exec_driver_sql(
                "ALTER TABLE lab_discovery ADD COLUMN coord_fetch_failed_at DATETIME")


def _v4_lab_coordonnees_proposees(db):
    # Proposition de coordonnées en attente de validation. Idempotent, comme v3.
    with db.engine.begin() as conn:
        columns = {row[1] for row in
                   conn.exec_driver_sql("PRAGMA table_info(lab_discovery)")}
        for name in ("suggested_latitude", "suggested_longitude"):
            if name not in columns:
                conn.exec_driver_sql(
                    f"ALTER TABLE lab_discovery ADD COLUMN {name} FLOAT")


def _v5_lab_proprietaire_publication(db):
    # Propriétaire et date de publication lus dans le GPX. Idempotent, comme v3.
    with db.engine.begin() as conn:
        columns = {row[1] for row in
                   conn.exec_driver_sql("PRAGMA table_info(lab_discovery)")}
        for name, sql_type in (("owner", "VARCHAR(255)"), ("published_date", "DATE")):
            if name not in columns:
                conn.exec_driver_sql(
                    f"ALTER TABLE lab_discovery ADD COLUMN {name} {sql_type}")


def _v6_lab_rang_et_images(db):
    # Rang de l'étape, nombre d'étapes et images (popup). Idempotent, comme v3.
    with db.engine.begin() as conn:
        columns = {row[1] for row in
                   conn.exec_driver_sql("PRAGMA table_info(lab_discovery)")}
        for name, sql_type in (("stage_number", "INTEGER"), ("stages_total", "INTEGER"),
                               ("stage_image_url", "VARCHAR(512)"),
                               ("adventure_image_url", "VARCHAR(512)")):
            if name not in columns:
                conn.exec_driver_sql(
                    f"ALTER TABLE lab_discovery ADD COLUMN {name} {sql_type}")


def _v7_region_factice(db):
    # Région « None » des GPX geocaching.com (pays sans régions) : remise à
    # NULL, comme le fait désormais l'import (bdd.clean_geo_text). Idempotent.
    # L'arbre pays/régions en cache est jeté pour être reconstruit ; le cache
    # GeoJSON persistant suit déjà la date de modification de la base.
    from bdd import GEO_PLACEHOLDERS
    import paths
    placeholders = sorted(GEO_PLACEHOLDERS)
    marks = ", ".join("?" for _ in placeholders)
    changed = 0
    with db.engine.begin() as conn:
        for column in ("country", "state"):
            changed += conn.exec_driver_sql(
                f"UPDATE geocache SET {column} = NULL "
                f"WHERE lower(trim({column})) IN ({marks})", tuple(placeholders)).rowcount
    if changed:
        logger.info("Région/pays factices remis à vide : %s géocache(s)", changed)
        try:
            paths.country_state_path().unlink(missing_ok=True)
        except OSError:
            pass


def _v8_tables_logs(db):
    # Logs Geocaching : collection, événements, fiches de caches
    # (docs/logs-geocaching.md). Idempotent, comme v2.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS log_collection ("
            "id INTEGER PRIMARY KEY, uid VARCHAR(64) UNIQUE NOT NULL, "
            "account_user_id INTEGER, account_username VARCHAR(255), "
            "revision INTEGER NOT NULL DEFAULT 0, "
            "last_import_at DATETIME, last_import_summary TEXT, "
            "created_at DATETIME)"
        )
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS log_event ("
            "id INTEGER PRIMARY KEY, "
            "collection_id INTEGER NOT NULL REFERENCES log_collection (id), "
            "log_id INTEGER NOT NULL, gc_code VARCHAR(16) NOT NULL, "
            "type_id INTEGER NOT NULL, log_date DATE NOT NULL, "
            "author_id INTEGER, author_name VARCHAR(255), favorite BOOLEAN, "
            "source_format VARCHAR(32), source_exported_at DATETIME, "
            "imported_at DATETIME, updated_at DATETIME, "
            "CONSTRAINT uq_log_event_log_id UNIQUE (collection_id, log_id))"
        )
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS cache_ref ("
            "id INTEGER PRIMARY KEY, "
            "collection_id INTEGER NOT NULL REFERENCES log_collection (id), "
            "gc_code VARCHAR(16) NOT NULL, name VARCHAR(255), "
            "cache_type VARCHAR(50), container VARCHAR(50), "
            "difficulty FLOAT, terrain FLOAT, "
            "country VARCHAR(100), state VARCHAR(100), "
            "latitude FLOAT, longitude FLOAT, coordinate_source VARCHAR(32), "
            "corrected_latitude FLOAT, corrected_longitude FLOAT, "
            "owner_id INTEGER, owner_name VARCHAR(255), placed_date DATE, "
            "status VARCHAR(16), status_at DATETIME, favorite_points INTEGER, "
            "source_format VARCHAR(32), source_exported_at DATETIME, "
            "imported_at DATETIME, updated_at DATETIME, "
            "CONSTRAINT uq_cache_ref_gc_code UNIQUE (collection_id, gc_code))"
        )
        for idx in (
            "CREATE INDEX IF NOT EXISTS ix_log_event_cache "
            "ON log_event (collection_id, gc_code, log_date)",
            "CREATE INDEX IF NOT EXISTS ix_log_event_author "
            "ON log_event (collection_id, author_id, type_id, log_date)",
            "CREATE INDEX IF NOT EXISTS ix_log_event_date "
            "ON log_event (collection_id, log_date)",
            "CREATE INDEX IF NOT EXISTS ix_cache_ref_owner "
            "ON cache_ref (collection_id, owner_id)",
        ):
            conn.exec_driver_sql(idx)


def _v9_logs_horizon_dnf(db):
    # Horizon DNF de la collecte du favori (log_collection.dnf_covered_at) :
    # n'avance que sur un export à couverture DNF complète — une collecte
    # « caches posées seulement » ne doit pas faire sauter la fenêtre
    # incrémentale suivante. Idempotent, comme v3. Le rattrapage reprend
    # l'ancien calcul de l'horizon (max des exported_at des exports
    # mygcflow-logs), qui surestime si la dernière collecte était réduite
    # aux posées — borne haute tolérée, la collecte complète la rattrape.
    with db.engine.begin() as conn:
        columns = {row[1] for row in
                   conn.exec_driver_sql("PRAGMA table_info(log_collection)")}
        if "dnf_covered_at" not in columns:
            conn.exec_driver_sql(
                "ALTER TABLE log_collection ADD COLUMN dnf_covered_at DATETIME")
        conn.exec_driver_sql(
            "UPDATE log_collection SET dnf_covered_at = ("
            "SELECT max(source_exported_at) FROM log_event "
            "WHERE log_event.collection_id = log_collection.id "
            "AND source_format = 'mygcflow-logs')")



def _v10_table_parcours(db):
    # Parcours (MyGCFlow_Plan_Parcours.md, lot 0) : la sélection seule. Les
    # tables des ajustements, photos, traces et itinéraires viendront avec
    # leurs lots. Idempotent, comme v2.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS parcours ("
            "id INTEGER PRIMARY KEY, name VARCHAR(80) NOT NULL, "
            "date_start DATE NOT NULL, date_end DATE NOT NULL, "
            "include_labs BOOLEAN NOT NULL DEFAULT 1, "
            "include_dnf BOOLEAN NOT NULL DEFAULT 1, "
            "created_at DATETIME, updated_at DATETIME)"
        )



def _v11_ajustements_parcours(db):
    # Parcours, lot 3 : ajustements manuels des étapes et lieux posés.
    # Idempotent, comme v2.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS parcours_override ("
            "id INTEGER PRIMARY KEY, "
            "parcours_id INTEGER NOT NULL REFERENCES parcours (id), "
            "stop_key VARCHAR(96) NOT NULL, rank INTEGER, pinned_time VARCHAR(5), "
            "day DATE, excluded BOOLEAN NOT NULL DEFAULT 0, "
            "CONSTRAINT uq_parcours_override_key UNIQUE (parcours_id, stop_key))"
        )
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS parcours_place ("
            "id INTEGER PRIMARY KEY, "
            "parcours_id INTEGER NOT NULL REFERENCES parcours (id), "
            "kind VARCHAR(8) NOT NULL, name VARCHAR(80), "
            "latitude FLOAT NOT NULL, longitude FLOAT NOT NULL, "
            "date DATE, time VARCHAR(5), created_at DATETIME)"
        )



def _v12_photos_parcours(db):
    # Parcours, lot 4 : photos et décalage d'horloge par appareil.
    # Idempotent, comme v2.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS parcours_photo ("
            "id INTEGER PRIMARY KEY, "
            "parcours_id INTEGER NOT NULL REFERENCES parcours (id), "
            "file VARCHAR(40) NOT NULL, original_name VARCHAR(255), "
            "taken_at VARCHAR(19), offset_minutes INTEGER, "
            "latitude FLOAT, longitude FLOAT, camera VARCHAR(120), "
            "width INTEGER, height INTEGER, stop_key VARCHAR(96), created_at DATETIME)"
        )
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS parcours_camera ("
            "id INTEGER PRIMARY KEY, "
            "parcours_id INTEGER NOT NULL REFERENCES parcours (id), "
            "camera VARCHAR(120) NOT NULL, offset_minutes INTEGER NOT NULL DEFAULT 0, "
            "CONSTRAINT uq_parcours_camera UNIQUE (parcours_id, camera))"
        )



def _v13_traces_parcours(db):
    # Parcours, lot 5 : traces GPS et décalage UTC du parcours. Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS parcours_track ("
            "id INTEGER PRIMARY KEY, "
            "parcours_id INTEGER NOT NULL REFERENCES parcours (id), "
            "name VARCHAR(255), segments TEXT NOT NULL, "
            "point_count INTEGER NOT NULL DEFAULT 0, "
            "source_point_count INTEGER NOT NULL DEFAULT 0, "
            "start_utc DATETIME, end_utc DATETIME, created_at DATETIME)"
        )
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours)")}
        if "utc_offset_minutes" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours ADD COLUMN utc_offset_minutes INTEGER")



def _v14_itineraires_parcours(db):
    # Parcours, lot 6 : cache des itinéraires et mode de trajet par étape.
    # Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS route_leg_cache ("
            "id INTEGER PRIMARY KEY, provider VARCHAR(16) NOT NULL, "
            "profile VARCHAR(8) NOT NULL, leg_key VARCHAR(40) NOT NULL, "
            "geometry TEXT, distance_m FLOAT, duration_s FLOAT, fetched_at DATETIME, "
            "CONSTRAINT uq_route_leg_cache UNIQUE (provider, profile, leg_key))"
        )
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_override)")}
        if "leg_mode" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_override ADD COLUMN leg_mode VARCHAR(8)")


def _v15_affichage_photos_parcours(db):
    # Parcours, lot 8 : réglages d'affichage par photo (masquée, légende,
    # cadrage). Idempotent.
    columns_sql = {
        "hidden": "BOOLEAN NOT NULL DEFAULT 0",
        "caption": "VARCHAR(200)",
        "aspect": "VARCHAR(8)",
        "focus_x": "INTEGER",
        "focus_y": "INTEGER",
        "zoom": "INTEGER",
    }
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_photo)")}
        for name, sql in columns_sql.items():
            if name not in columns:
                conn.exec_driver_sql(f"ALTER TABLE parcours_photo ADD COLUMN {name} {sql}")


def _v16_duree_visite_parcours(db):
    # Parcours : durée de visite imposée par étape (minutes). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_override)")}
        if "visit_min" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_override ADD COLUMN visit_min INTEGER")


def _v17_role_base_parcours(db):
    # Parcours : rôle d'une base (départ, retour, ou les deux). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_place)")}
        if "role" not in columns:
            conn.exec_driver_sql(
                "ALTER TABLE parcours_place ADD COLUMN role VARCHAR(8) NOT NULL DEFAULT 'both'")


def _v18_categories_lieux_parcours(db):
    # Parcours : catégorie d'affichage d'un lieu ou d'une base (icône), et
    # icône Tabler libre pour la catégorie « custom ». Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_place)")}
        if "category" not in columns:
            conn.exec_driver_sql(
                "ALTER TABLE parcours_place ADD COLUMN category VARCHAR(16) NOT NULL DEFAULT 'other'")
        if "icon" not in columns:
            conn.exec_driver_sql(
                "ALTER TABLE parcours_place ADD COLUMN icon VARCHAR(48)")


def _v19_trouvailles_fiche_cache(db):
    # Logs : nombre de trouvailles d'une cache lu sur sa fiche
    # (contrat mygcflow-logs, `found_count`). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(cache_ref)")}
        if "found_count" not in columns:
            conn.exec_driver_sql("ALTER TABLE cache_ref ADD COLUMN found_count INTEGER")


def _v20_waypoints_fiche_cache(db):
    # Logs : waypoints (parkings) lus sur la fiche d'une cache (contrat
    # mygcflow-logs, `waypoints`). Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS cache_waypoint ("
            "id INTEGER PRIMARY KEY, "
            "collection_id INTEGER NOT NULL REFERENCES log_collection(id), "
            "gc_code VARCHAR(16) NOT NULL, kind VARCHAR(16) NOT NULL, name VARCHAR(255), "
            "latitude FLOAT NOT NULL, longitude FLOAT NOT NULL)"
        )
        conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_cache_waypoint_code ON cache_waypoint (collection_id, gc_code)")


def _v21_position_etape_parcours(db):
    # Parcours : position d'une étape posée à la main (lot 15). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_override)")}
        for name in ("latitude", "longitude"):
            if name not in columns:
                conn.exec_driver_sql(f"ALTER TABLE parcours_override ADD COLUMN {name} FLOAT")


def _v22_lecture_parcours(db):
    # Parcours : réglages de lecture propres (JSON épars de surcharges sur la
    # préférence globale `parcours_playback`). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours)")}
        if "playback" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours ADD COLUMN playback TEXT")


def _v23_numero_serie_appareil_photo(db):
    # Parcours : numéro de série du boîtier (EXIF BodySerialNumber), pour
    # distinguer deux appareils du même modèle. Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_photo)")}
        if "camera_serial" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_photo ADD COLUMN camera_serial VARCHAR(40)")


def _v24_photo_favorite_parcours(db):
    # Parcours : photo favorite (cartons d'ouverture, de journée et de fin ;
    # priorité au-delà du plafond par étape). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_photo)")}
        if "favorite" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_photo ADD COLUMN favorite BOOLEAN NOT NULL DEFAULT 0")


def _v25_affichage_photos_par_parcours(db):
    # Parcours : affichage des photos propre (JSON épars de surcharges sur la
    # préférence globale `parcours_photo_display`). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours)")}
        if "photo_display" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours ADD COLUMN photo_display TEXT")


_PARCOURS_PLACE_COLUMNS = ("id, parcours_id, kind, name, latitude, longitude, "
                           "date, time, created_at, role, category, icon")
_PARCOURS_PLACE_TABLE = (
    "id INTEGER PRIMARY KEY AUTOINCREMENT, "
    "parcours_id INTEGER NOT NULL REFERENCES parcours (id), "
    "kind VARCHAR(8) NOT NULL, name VARCHAR(80), "
    "latitude FLOAT NOT NULL, longitude FLOAT NOT NULL, "
    "date DATE, time VARCHAR(5), created_at DATETIME, "
    "role VARCHAR(8) NOT NULL DEFAULT 'both', "
    "category VARCHAR(16) NOT NULL DEFAULT 'other', icon VARCHAR(48)")


def _v26_ids_lieux_parcours(db):
    # Parcours : id des lieux jamais réattribués (AUTOINCREMENT). Les
    # ajustements et photos d'un lieu supprimé survivent sous sa clé
    # « place:<id> » pour qu'Annuler les restaure ; sans AUTOINCREMENT,
    # SQLite réattribuait l'id au lieu suivant, qui en héritait par accident.
    # Idempotent : la reconstruction est sautée si la table l'a déjà.
    with db.engine.begin() as conn:
        ddl = conn.exec_driver_sql(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='parcours_place'"
        ).scalar()
        if ddl is None:
            conn.exec_driver_sql(f"CREATE TABLE parcours_place ({_PARCOURS_PLACE_TABLE})")
            return
        if 'AUTOINCREMENT' in ddl.upper():
            return
        conn.exec_driver_sql(f"CREATE TABLE parcours_place_v26 ({_PARCOURS_PLACE_TABLE})")
        conn.exec_driver_sql(
            f"INSERT INTO parcours_place_v26 ({_PARCOURS_PLACE_COLUMNS}) "
            f"SELECT {_PARCOURS_PLACE_COLUMNS} FROM parcours_place")
        conn.exec_driver_sql("DROP TABLE parcours_place")
        conn.exec_driver_sql("ALTER TABLE parcours_place_v26 RENAME TO parcours_place")
        # Un INSERT explicite met déjà la séquence au plus grand id ; la
        # poser aussi pour une table vide rend le « jamais réattribué » net.
        conn.exec_driver_sql("DELETE FROM sqlite_sequence WHERE name='parcours_place'")
        conn.exec_driver_sql(
            "INSERT INTO sqlite_sequence (name, seq) "
            "SELECT 'parcours_place', COALESCE(MAX(id), 0) FROM parcours_place")


def _v27_fiche_etape_parcours(db):
    # Parcours : fiche de l'étape forcée ou masquée (« force » / « hide »,
    # null : suit les réglages). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_override)")}
        if "info_card" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_override ADD COLUMN info_card VARCHAR(8)")


def _v28_photos_des_logs(db):
    # Logs : photos jointes aux logs du joueur (noms de fichiers relevés par
    # le favori) ; Parcours : origine d'une photo téléchargée depuis un log.
    # Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS log_image ("
            "id INTEGER PRIMARY KEY, "
            "collection_id INTEGER NOT NULL REFERENCES log_collection(id), "
            "log_id INTEGER NOT NULL, gc_code VARCHAR(16) NOT NULL, "
            "file VARCHAR(128) NOT NULL, name VARCHAR(200))"
        )
        conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_log_image_log ON log_image (collection_id, log_id)")
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_photo)")}
        for name, ddl in (("gc_image", "VARCHAR(128)"), ("gc_log_id", "INTEGER"),
                          ("gc_code", "VARCHAR(16)"), ("log_date", "DATE")):
            if name not in columns:
                conn.exec_driver_sql(f"ALTER TABLE parcours_photo ADD COLUMN {name} {ddl}")


def _v29_photos_des_logs_en_double(db):
    # Parcours : fichiers de logs au contenu identique à une photo déjà
    # gardée (même image envoyée deux fois sur le site). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_photo)")}
        if "gc_duplicates" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_photo ADD COLUMN gc_duplicates TEXT")


def _v30_photos_de_logs_ecartees(db):
    # Parcours : photos de logs durablement indisponibles (refusées à la
    # normalisation ou absentes des hôtes d'images), pour ne plus les
    # compter « à télécharger » ni les retélécharger à chaque clic.
    # Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS parcours_log_photo_skip ("
            "id INTEGER PRIMARY KEY, "
            "parcours_id INTEGER NOT NULL REFERENCES parcours (id), "
            "gc_image VARCHAR(128) NOT NULL, reason VARCHAR(12) NOT NULL, "
            "created_at DATETIME, "
            "CONSTRAINT uq_parcours_log_photo_skip UNIQUE (parcours_id, gc_image))"
        )


def _v31_mode_doux_parcours(db):
    # Parcours : mode des trajets courts, à pied (défaut) ou à vélo — tout le
    # parcours se fait de l'un ou de l'autre, la voiture pour les longs
    # trajets. Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours)")}
        if "soft_mode" not in columns:
            conn.exec_driver_sql(
                "ALTER TABLE parcours ADD COLUMN soft_mode VARCHAR(8) NOT NULL DEFAULT 'walk'")


def _v32_geocaches_manuelles_parcours(db):
    # Parcours : géocache ajoutée à la main (lieu de type « cache ») — code
    # GC facultatif et type de cache. Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_place)")}
        if "code" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_place ADD COLUMN code VARCHAR(16)")
        if "cache_type" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_place ADD COLUMN cache_type VARCHAR(50)")


def _v33_ordre_photos_parcours(db):
    # Parcours : ordre des photos d'une étape choisi à la main (étape visée,
    # rang). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_photo)")}
        if "sort_stop" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_photo ADD COLUMN sort_stop VARCHAR(96)")
        if "sort_index" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_photo ADD COLUMN sort_index INTEGER")


def _v34_points_de_passage_parcours(db):
    # Parcours : points de passage d'un trajet (JSON [[lon, lat], …] sur
    # l'ajustement « leg:<départ>><arrivée> »). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_override)")}
        if "via" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_override ADD COLUMN via TEXT")


def _v35_traces_prevues_parcours(db):
    # Parcours : tracés prévus (GPX sans heures) et trajet détaché du tracé.
    # Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS parcours_planned ("
            "id INTEGER PRIMARY KEY, "
            "parcours_id INTEGER NOT NULL REFERENCES parcours (id), "
            "name VARCHAR(255), segments TEXT NOT NULL, "
            "point_count INTEGER NOT NULL DEFAULT 0, "
            "source_point_count INTEGER NOT NULL DEFAULT 0, "
            "length_m FLOAT, ascent_m FLOAT, created_at DATETIME)"
        )
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_override)")}
        if "planned_off" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_override ADD COLUMN planned_off BOOLEAN")


def _v36_serveur_cache_itineraires(db):
    # Itinéraires : l'adresse effective du serveur entre désormais dans
    # l'empreinte d'un trajet — changer de serveur ne doit pas resservir les
    # géométries de l'ancien. Les lignes existantes, calculées sans elle, ne
    # correspondraient plus jamais à une clé recherchée : autant les vider.
    # Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql("DELETE FROM route_leg_cache")


def _v37_derniere_lecture_cache_itineraires(db):
    # Itinéraires : suivi de la dernière lecture servie du cache
    # (route_leg_cache.last_hit_at), pour purger les lignes non relues —
    # les positions intermédiaires d'un point de passage glissé ne sont
    # jamais redemandées et la table grossissait sans fin. Les lignes
    # existantes démarrent à l'instant de la migration : période de grâce,
    # rien n'est purgé avant d'avoir eu le temps d'être relu. Idempotent.
    from datetime import datetime
    with db.engine.begin() as conn:
        columns = {row[1] for row in
                   conn.exec_driver_sql("PRAGMA table_info(route_leg_cache)")}
        if "last_hit_at" not in columns:
            conn.exec_driver_sql(
                "ALTER TABLE route_leg_cache ADD COLUMN last_hit_at DATETIME")
        conn.exec_driver_sql(
            "UPDATE route_leg_cache SET last_hit_at = ? WHERE last_hit_at IS NULL",
            (datetime.now().strftime('%Y-%m-%d %H:%M:%S.%f'),))


def _v38_visites_gps(db):
    # Visites lues dans le journal d'un GPS Garmin (geocache_visits.txt,
    # gps_visits.py), partagées par tous les parcours. Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS gps_visit ("
            "id INTEGER PRIMARY KEY, "
            "gc_code VARCHAR(16) NOT NULL, visited_at DATETIME NOT NULL, "
            "log_type VARCHAR(40) NOT NULL, category VARCHAR(8) NOT NULL, "
            "comment TEXT, cache_name VARCHAR(255), cache_type VARCHAR(50), "
            "difficulty FLOAT, terrain FLOAT, latitude FLOAT, longitude FLOAT, "
            "device VARCHAR(80), imported_at DATETIME, "
            "CONSTRAINT uq_gps_visit UNIQUE (gc_code, visited_at, log_type))"
        )
        conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_gps_visit_gc_code ON gps_visit (gc_code)")
        conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_gps_visit_visited_at ON gps_visit (visited_at)")



def _v39_traces_raccourcies_parcours(db):
    # Traces GPS raccourcies : la trace complète est gardée à la première
    # coupe (parcours_track.original_segments) pour la rétablir. Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_track)")}
        if "original_segments" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_track ADD COLUMN original_segments TEXT")


def _v40_attributs_fiche_cache(db):
    # Logs : attributs Groundspeak lus sur la fiche d'une cache (contrat
    # mygcflow-logs, `attributes`). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(cache_ref)")}
        if "attributes" not in columns:
            conn.exec_driver_sql("ALTER TABLE cache_ref ADD COLUMN attributes TEXT")


def _v41_logs_horizon_caches(db):
    # Horizon de connaissance des fiches (log_collection.caches_covered_at) :
    # date de fin de la page Mes poses — une recollecte sans changement
    # prolonge la chronologie, ce que le statut de la fiche seul ne peut
    # pas dire (status_at ne bouge qu'au changement de statut). Idempotent,
    # comme v9. Le rattrapage reprend le plus récent exported_at ayant
    # touché une fiche mygcflow-logs — il sous-estime l'horizon quand la
    # dernière collecte n'a rien changé, borne basse tolérée : la collecte
    # suivante le rattrape.
    with db.engine.begin() as conn:
        columns = {row[1] for row in
                   conn.exec_driver_sql("PRAGMA table_info(log_collection)")}
        if "caches_covered_at" not in columns:
            conn.exec_driver_sql(
                "ALTER TABLE log_collection ADD COLUMN caches_covered_at DATETIME")
        conn.exec_driver_sql(
            "UPDATE log_collection SET caches_covered_at = ("
            "SELECT max(source_exported_at) FROM cache_ref "
            "WHERE cache_ref.collection_id = log_collection.id "
            "AND source_format = 'mygcflow-logs')")


def _v42_reglages_artistiques_parcours(db):
    # Parcours, ergonomie 3D lot 4 : réglages artistiques propres à chaque
    # parcours (JSON épars de surcharges) — apparence des étapes et du trait
    # (défaut : thème), cartons (défaut : thème), clés artistiques de la vue
    # 3D (défaut : préférence globale `survol3d`). Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours)")}
        for name in ("style", "cards", "survol3d"):
            if name not in columns:
                conn.exec_driver_sql(f"ALTER TABLE parcours ADD COLUMN {name} TEXT")


def _v43_boucles_parkings_parcours(db):
    # Boucle explicite d'un parking de parcours (parcours_place.loop, JSON
    # {keys, back, mode}) : les étapes de la boucle à pied ou à vélo sont
    # associées au lieu, la reconstruction les ordonne en bloc et ferme la
    # boucle après la dernière. Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_place)")}
        if "loop" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_place ADD COLUMN loop TEXT")


def _v44_plages_de_bases_parcours(db):
    # Base d'un parcours posée sur une plage de journées (« du 12 au 14 ») :
    # parcours_place.end_date borne la fin, NULL gardant le sens actuel —
    # la seule journée `date`, ou toutes les journées sans date. Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_place)")}
        if "end_date" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_place ADD COLUMN end_date DATE")


def _v45_empreinte_source_photos(db):
    # Parcours : empreinte des octets source d'une photo, pour reconnaître un
    # doublon avant de relire l'EXIF et de normaliser. Les photos déjà
    # rangées gardent NULL — leurs octets d'origine sont perdus — et se
    # remplissent d'elles-mêmes au prochain envoi reconnu par l'empreinte du
    # fichier normalisé. Idempotent.
    with db.engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_photo)")}
        if "source_hash" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours_photo ADD COLUMN source_hash VARCHAR(16)")


def _v46_table_meta(db):
    # Métadonnées internes clé/valeur (db_meta.py) : révision du jeu
    # « carte » — le cache GeoJSON ne dépend plus de la date de modification
    # du fichier, que toute écriture sans rapport changeait — et date du
    # dernier import « My Finds ». Idempotent, comme v2.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS db_meta ("
            "key VARCHAR(64) PRIMARY KEY, value TEXT)"
        )


def _v47_index_gc_code_et_retrait_index_morts(db):
    # ix_geocache_gc_code : une quinzaine de requêtes cherchent les caches
    # par code (statistiques du propriétaire, Mes poses, visites GPS, DNF,
    # rattachements Labs) — chacune balayait toute la table (mesuré sur une
    # base de 24 000 caches : 9,7 ms → 1,0 ms par lot de 900 codes). Les
    # deux index retirés ne servaient plus : le filtrage est intégralement
    # côté client, published_date ne connaît qu'un comptage de diagnostic à
    # la fin de l'import et aucune requête ne filtre ni ne trie sur
    # cache_type. Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE INDEX IF NOT EXISTS ix_geocache_gc_code ON geocache (gc_code)")
        conn.exec_driver_sql("DROP INDEX IF EXISTS ix_geocache_type_date")
        conn.exec_driver_sql("DROP INDEX IF EXISTS ix_geocache_published_date")


def _v48_meteo_parcours(db):
    # Météo des parcours (parcours_weather.py) : réglages par parcours
    # (parcours.weather, JSON) et relevés gardés par case de 0,1° et par
    # date, partagés entre parcours. Idempotent.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS weather_cache ("
            "id INTEGER PRIMARY KEY, cell_key VARCHAR(16) NOT NULL, "
            "day DATE NOT NULL, payload TEXT NOT NULL, final BOOLEAN NOT NULL, "
            "fetched_at DATETIME, "
            "CONSTRAINT uq_weather_cache UNIQUE (cell_key, day))"
        )
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours)")}
        if "weather" not in columns:
            conn.exec_driver_sql("ALTER TABLE parcours ADD COLUMN weather TEXT")


def _v49_meteo_hfa(db):
    # Les relevés d'après 2017 déjà gardés viennent de l'archive Open-Meteo,
    # qui ne connaît ni orage ni brouillard ni averses : les prévisions
    # historiques (parcours_weather.py, HFA_FIRST_DAY) les connaissent. Ces
    # lignes redeviennent provisoires sans fetched_at — `_usable` exige un
    # fetched_at non NULL pour une ligne non finale — donc chacune sera
    # redemandée une fois au prochain besoin. Les lignes d'avant 2017 restent
    # servies par l'archive : inutile de les redemander.
    with db.engine.begin() as conn:
        conn.exec_driver_sql(
            "UPDATE weather_cache SET final = 0, fetched_at = NULL WHERE day >= '2017-01-01'")


MIGRATIONS = [
    (1, _v1_colonnes_et_index),
    (2, _v2_tables_lab),
    (3, _v3_lab_echec_recuperation),
    (4, _v4_lab_coordonnees_proposees),
    (5, _v5_lab_proprietaire_publication),
    (6, _v6_lab_rang_et_images),
    (7, _v7_region_factice),
    (8, _v8_tables_logs),
    (9, _v9_logs_horizon_dnf),
    (10, _v10_table_parcours),
    (11, _v11_ajustements_parcours),
    (12, _v12_photos_parcours),
    (13, _v13_traces_parcours),
    (14, _v14_itineraires_parcours),
    (15, _v15_affichage_photos_parcours),
    (16, _v16_duree_visite_parcours),
    (17, _v17_role_base_parcours),
    (18, _v18_categories_lieux_parcours),
    (19, _v19_trouvailles_fiche_cache),
    (20, _v20_waypoints_fiche_cache),
    (21, _v21_position_etape_parcours),
    (22, _v22_lecture_parcours),
    (23, _v23_numero_serie_appareil_photo),
    (24, _v24_photo_favorite_parcours),
    (25, _v25_affichage_photos_par_parcours),
    (26, _v26_ids_lieux_parcours),
    (27, _v27_fiche_etape_parcours),
    (28, _v28_photos_des_logs),
    (29, _v29_photos_des_logs_en_double),
    (30, _v30_photos_de_logs_ecartees),
    (31, _v31_mode_doux_parcours),
    (32, _v32_geocaches_manuelles_parcours),
    (33, _v33_ordre_photos_parcours),
    (34, _v34_points_de_passage_parcours),
    (35, _v35_traces_prevues_parcours),
    (36, _v36_serveur_cache_itineraires),
    (37, _v37_derniere_lecture_cache_itineraires),
    (38, _v38_visites_gps),
    (39, _v39_traces_raccourcies_parcours),
    (40, _v40_attributs_fiche_cache),
    (41, _v41_logs_horizon_caches),
    (42, _v42_reglages_artistiques_parcours),
    (43, _v43_boucles_parkings_parcours),
    (44, _v44_plages_de_bases_parcours),
    (45, _v45_empreinte_source_photos),
    (46, _v46_table_meta),
    (47, _v47_index_gc_code_et_retrait_index_morts),
    (48, _v48_meteo_parcours),
    (49, _v49_meteo_hfa),
]

LATEST_VERSION = MIGRATIONS[-1][0]


def get_schema_version(db) -> int:
    with db.engine.connect() as conn:
        return int(conn.exec_driver_sql("PRAGMA user_version").scalar() or 0)


def _set_schema_version(db, version: int) -> None:
    with db.engine.begin() as conn:
        conn.exec_driver_sql(f"PRAGMA user_version = {int(version)}")


# Tables dont le contenu ne justifie pas une sauvegarde à lui seul :
# métadonnées internes (db_meta — peuplée par les mutations, même un vidage)
# et cache d'itinéraires, intégralement recalculable. Toute autre table —
# présente ou future — compte comme donnée utilisateur : une liste blanche
# oublierait les tables ajoutées plus tard.
_TABLES_SANS_DONNEES = {"db_meta", "route_leg_cache", "weather_cache"}


def _has_data(db) -> bool:
    # Une base toute neuve (créée à l'instant par create_all) ne mérite pas
    # de sauvegarde. Toutes les tables sont inspectées plutôt que la seule
    # `geocache` : « Vider la base » ne vide que les géocaches — parcours,
    # Labs, logs et visites GPS, non réimportables, y survivent — et une
    # migration passait alors sans aucune sauvegarde.
    try:
        with db.engine.connect() as conn:
            tables = [row[0] for row in conn.exec_driver_sql(
                "SELECT name FROM sqlite_master WHERE type = 'table'")]
            for table in tables:
                if table.startswith("sqlite_") or table in _TABLES_SANS_DONNEES:
                    continue
                if conn.exec_driver_sql(f'SELECT 1 FROM "{table}" LIMIT 1').first() is not None:
                    return True
            return False
    except Exception:
        return True


# Sauvegardes d'avant migration conservées : chacune est une copie intégrale
# de la base et, sans purge, une par version de schéma migrée s'accumulait
# indéfiniment (une quarantaine de fichiers, ~1 Go pour une base de 30 Mo,
# chez un utilisateur des premières versions).
BACKUP_KEEP_COUNT = 3


def _backup_files(db_path: Path) -> list:
    """Sauvegardes d'avant migration de cette base, version croissante —
    l'ordre des versions est celui de leur création, le numéro de schéma ne
    faisant que croître. Seuls les fichiers au nom exactement formé
    `<base>.v<N>.bak` sont reconnus : tout autre fichier est laissé en place."""
    prefix = f"{db_path.name}.v"
    backups = []
    try:
        for candidate in db_path.parent.iterdir():
            name = candidate.name
            if not (name.startswith(prefix) and name.endswith(".bak")):
                continue
            digits = name[len(prefix):-len(".bak")]
            if digits.isdigit() and candidate.is_file():
                backups.append((int(digits), candidate))
    except OSError:
        return []
    return sorted(backups)


def _purge_old_backups(db_path: Path, keep: int = BACKUP_KEEP_COUNT) -> None:
    """Ne garde que les `keep` sauvegardes les plus récentes. Appelée au
    démarrage même sans migration en attente : les fichiers accumulés avant
    l'introduction de la purge doivent partir sans attendre la prochaine
    version de schéma."""
    backups = _backup_files(db_path)
    for _version, path in backups[:max(len(backups) - keep, 0)]:
        try:
            path.unlink()
            logger.info("Ancienne sauvegarde d'avant migration purgée : %s", path)
        except OSError as exc:
            logger.warning("Impossible de purger la sauvegarde %s : %s", path, exc)


def _database_path(db) -> Path | None:
    """Chemin du fichier SQLite, None pour une base en mémoire."""
    database = db.engine.url.database
    if not database or database == ":memory:":
        return None
    return Path(database)


def _backup(db, version: int) -> None:
    """Copie la base avant migration : une migration ratée reste récupérable."""
    path = _database_path(db)
    if path is None:
        return
    if not path.exists() or not _has_data(db):
        return
    backup = path.with_name(f"{path.name}.v{version}.bak")
    # API backup de SQLite plutôt qu'une copie de fichier : en journal WAL,
    # les pages validées peuvent n'exister que dans le -wal, qu'un shutil.copy2
    # du fichier principal laisserait de côté. L'API lit l'état validé
    # cohérent quel que soit le journal, même pendant les écritures.
    source = sqlite3.connect(str(path))
    try:
        destination = sqlite3.connect(str(backup))
        try:
            source.backup(destination)
        finally:
            destination.close()
    finally:
        source.close()
    logger.info("Sauvegarde de la base avant migration : %s", backup)
    # Après la copie plutôt qu'avant : la sauvegarde toute fraîche compte
    # dans les BACKUP_KEEP_COUNT conservées.
    _purge_old_backups(path)


def _raise_if_newer_schema(version: int) -> None:
    if version <= LATEST_VERSION:
        return
    # Base ouverte par une version plus récente puis retour en arrière : une
    # migration n'est réversible ni garantie compatible. Continuer laisserait
    # l'ancienne version écrire dans un format qu'elle ne comprend pas.
    logger.error(
        "Démarrage refusé : schéma de base v%s plus récent que cette version "
        "de MyGCFlow (v%s au plus).",
        version, LATEST_VERSION,
    )
    raise NewerSchemaError(version, LATEST_VERSION)


def ensure_schema_compatibility(db) -> None:
    """Refuse un schéma futur avant tout `create_all()` ou toute écriture."""
    if db.engine.url.get_backend_name() == "sqlite":
        _raise_if_newer_schema(get_schema_version(db))


def upgrade(db) -> int:
    """Amène la base au dernier schéma connu et renvoie sa version finale."""
    if db.engine.url.get_backend_name() != "sqlite":
        return LATEST_VERSION

    current = get_schema_version(db)
    _raise_if_newer_schema(current)

    path = _database_path(db)
    if path is not None:
        _purge_old_backups(path)

    pending = [(v, fn) for v, fn in MIGRATIONS if v > current]
    if not pending:
        return current

    _backup(db, current)
    for version, migrate in pending:
        logger.info("Migration du schéma de base : v%s → v%s", current, version)
        migrate(db)
        _set_schema_version(db, version)
        current = version
    return current
