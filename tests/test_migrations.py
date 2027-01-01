import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

import migrations
from app import create_app
from extensions import db


class SchemaMigrationTests(unittest.TestCase):
    """Une base créée par une ancienne version doit rester utilisable."""

    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        self.db_path = os.path.join(self.tmpdir.name, 'geocaching.db')

    def _create_app(self):
        app = create_app({'SQLALCHEMY_DATABASE_URI': f"sqlite:///{self.db_path}"})
        # Libère le fichier SQLite tout de suite : Windows refuse sinon de le
        # lire, le copier ou supprimer le dossier temporaire.
        with app.app_context():
            db.engine.dispose()
        return app

    def _connect(self):
        # sqlite3 en `with` valide la transaction mais ne ferme pas la connexion.
        return closing(sqlite3.connect(self.db_path, isolation_level=None))

    def _columns(self, table='geocache'):
        with self._connect() as conn:
            return {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}

    def _tables(self):
        with self._connect() as conn:
            return {row[0] for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'")}

    def _user_version(self):
        with self._connect() as conn:
            return conn.execute("PRAGMA user_version").fetchone()[0]

    def test_old_schema_gains_missing_columns(self):
        # Schéma des premières versions : ni gc_code, ni pays, ni attributs.
        with self._connect() as conn:
            conn.execute(
                "CREATE TABLE geocache (id INTEGER PRIMARY KEY, latitude FLOAT, "
                "longitude FLOAT, date_find DATETIME, cache_type VARCHAR(50), "
                "terrain FLOAT, difficulty FLOAT, container VARCHAR(50))"
            )
            conn.execute("INSERT INTO geocache (latitude, longitude) VALUES (48.8, 2.3)")

        self._create_app()

        self.assertTrue({'gc_code', 'country', 'state', 'attributes', 'found'} <= self._columns())
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)
        self.assertTrue(os.path.exists(self.db_path + '.v0.bak'))

    def test_new_database_is_versioned_without_backup(self):
        self._create_app()

        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)
        self.assertFalse(os.path.exists(self.db_path + '.v0.bak'))

    def test_migrations_run_once(self):
        self._create_app()
        with self._connect() as conn:
            conn.execute("INSERT INTO geocache (latitude, longitude) VALUES (1, 2)")

        self._create_app()

        # Déjà à jour : aucune sauvegarde, aucune migration rejouée.
        self.assertFalse(os.path.exists(self.db_path + f'.v{migrations.LATEST_VERSION}.bak'))

    def test_newer_schema_is_rejected_before_create_all(self):
        # Retour à une version antérieure : la base annonce un schéma que cet
        # exécutable ne connaît pas. Le refus doit précéder create_all, sinon
        # celui-ci recréerait des tables que le schéma futur a pu abandonner.
        newer = migrations.LATEST_VERSION + 1
        with self._connect() as conn:
            conn.execute(
                "CREATE TABLE geocache (id INTEGER PRIMARY KEY, latitude FLOAT, "
                "longitude FLOAT)"
            )
            conn.execute(f"PRAGMA user_version = {newer}")
        before = Path(self.db_path).read_bytes()

        with self.assertRaises(migrations.NewerSchemaError) as raised:
            self._create_app()

        self.assertEqual(raised.exception.database_version, newer)
        self.assertEqual(raised.exception.supported_version, migrations.LATEST_VERSION)
        self.assertEqual(self._user_version(), newer)
        self.assertNotIn('lab_collection', self._tables())
        self.assertEqual(Path(self.db_path).read_bytes(), before)

    def test_old_database_gains_lab_tables(self):
        # Base d'avant la fonctionnalité Labs (user_version=1, schéma complet
        # des géocaches mais aucune table lab_*).
        self._create_app()
        with self._connect() as conn:
            conn.execute("DROP TABLE lab_collection")
            conn.execute("DROP TABLE lab_discovery")
            conn.execute("PRAGMA user_version = 1")

        self._create_app()

        self.assertIn('lab_collection', self._tables())
        self.assertIn('lab_discovery', self._tables())
        self.assertIn('local_uid', self._columns('lab_discovery'))
        self.assertIn('coordinate_status', self._columns('lab_discovery'))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_lab_table_gains_fetch_failure_column(self):
        # Base v2 : tables Labs présentes, sans la mémoire des échecs lab2gpx.
        self._create_app()
        with self._connect() as conn:
            conn.execute("ALTER TABLE lab_discovery DROP COLUMN coord_fetch_failed_at")
            conn.execute("PRAGMA user_version = 2")
        self.assertNotIn('coord_fetch_failed_at', self._columns('lab_discovery'))

        self._create_app()

        self.assertIn('coord_fetch_failed_at', self._columns('lab_discovery'))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_lab_table_gains_suggestion_columns(self):
        self._create_app()
        with self._connect() as conn:
            conn.execute("ALTER TABLE lab_discovery DROP COLUMN suggested_latitude")
            conn.execute("ALTER TABLE lab_discovery DROP COLUMN suggested_longitude")
            conn.execute("PRAGMA user_version = 3")

        self._create_app()

        self.assertTrue({'suggested_latitude', 'suggested_longitude'}
                        <= self._columns('lab_discovery'))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_lab_table_gains_owner_and_publication_columns(self):
        self._create_app()
        with self._connect() as conn:
            conn.execute("ALTER TABLE lab_discovery DROP COLUMN owner")
            conn.execute("ALTER TABLE lab_discovery DROP COLUMN published_date")
            conn.execute("PRAGMA user_version = 4")

        self._create_app()

        self.assertTrue({'owner', 'published_date'} <= self._columns('lab_discovery'))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_placeholder_region_none_is_cleared(self):
        """Région « None » des GPX geocaching.com (pays sans régions) : remise
        à vide, arbre pays/régions en cache jeté ; les vraies valeurs restent."""
        from unittest import mock
        self._create_app()
        with self._connect() as conn:
            conn.executemany(
                "INSERT INTO geocache (gc_code, country, state) VALUES (?, ?, ?)",
                [("GC1", "Luxembourg", "None"), ("GC2", "Malta", " none "),
                 ("GC3", "France", "Bretagne"), ("GC4", "France", None)])
            conn.execute("PRAGMA user_version = 6")
        tree = os.path.join(self.tmpdir.name, 'country_state.json')
        with open(tree, 'w', encoding='utf-8') as fh:
            fh.write('{"Luxembourg": ["None"]}')

        with mock.patch('paths.country_state_path',
                        return_value=__import__('pathlib').Path(tree)):
            self._create_app()

        with self._connect() as conn:
            rows = dict(conn.execute("SELECT gc_code, state FROM geocache"))
            countries = dict(conn.execute("SELECT gc_code, country FROM geocache"))
        self.assertEqual(rows, {"GC1": None, "GC2": None, "GC3": "Bretagne", "GC4": None})
        self.assertEqual(countries["GC1"], "Luxembourg")
        self.assertFalse(os.path.exists(tree))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_lab_table_gains_stage_rank_and_image_columns(self):
        self._create_app()
        added = ('stage_number', 'stages_total', 'stage_image_url', 'adventure_image_url')
        with self._connect() as conn:
            for name in added:
                conn.execute(f"ALTER TABLE lab_discovery DROP COLUMN {name}")
            conn.execute("PRAGMA user_version = 5")

        self._create_app()

        self.assertTrue(set(added) <= self._columns('lab_discovery'))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_new_database_has_lab_tables(self):
        self._create_app()

        self.assertIn('lab_collection', self._tables())
        self.assertIn('lab_discovery', self._tables())
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_old_database_gains_log_tables(self):
        # Base d'avant les logs Geocaching (v7) : tables et index créés, les
        # données existantes intactes.
        self._create_app()
        with self._connect() as conn:
            for table in ('log_event', 'cache_ref', 'log_collection'):
                conn.execute(f"DROP TABLE {table}")
            conn.execute("INSERT INTO geocache (gc_code, latitude, longitude) VALUES ('GC1', 1, 2)")
            conn.execute("PRAGMA user_version = 7")

        self._create_app()

        self.assertTrue({'log_collection', 'log_event', 'cache_ref'} <= self._tables())
        self.assertTrue({'log_id', 'gc_code', 'type_id', 'log_date', 'favorite',
                         'source_exported_at'} <= self._columns('log_event'))
        self.assertTrue({'corrected_latitude', 'owner_id', 'status_at'} <= self._columns('cache_ref'))
        with self._connect() as conn:
            indexes = {row[1] for row in conn.execute("PRAGMA index_list(log_event)")}
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM geocache").fetchone()[0], 1)
        self.assertTrue({'ix_log_event_cache', 'ix_log_event_author', 'ix_log_event_date'} <= indexes)
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_log_collection_gains_dnf_horizon_column(self):
        # Base v8 : la colonne horizon DNF n'existe pas ; la migration la
        # crée et la remplit du dernier exported_at des exports
        # mygcflow-logs (les GPX ne comptent pas, comme avant).
        self._create_app()
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO log_collection (uid, account_user_id, revision) "
                "VALUES ('default', 42, 1)")
            cid = cur.lastrowid
            conn.executemany(
                "INSERT INTO log_event (collection_id, log_id, gc_code, "
                "type_id, log_date, source_format, source_exported_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                [(cid, 1, 'GC1AAA', 3, '2024-01-01',
                  'mygcflow-logs', '2026-10-20 09:12:00'),
                 (cid, 2, 'GC1AAA', 3, '2024-01-02',
                  'mygcflow-logs', '2026-10-24 09:12:00'),
                 # Un export plus récent d'une autre source : ignoré.
                 (cid, 3, 'GC1AAA', 2, '2024-01-03',
                  'gpx-myfinds', '2026-11-01 00:00:00')])
            conn.execute("ALTER TABLE log_collection DROP COLUMN dnf_covered_at")
            conn.execute("PRAGMA user_version = 8")
        self.assertNotIn('dnf_covered_at', self._columns('log_collection'))

        self._create_app()

        self.assertIn('dnf_covered_at', self._columns('log_collection'))
        with self._connect() as conn:
            covered = conn.execute(
                "SELECT dnf_covered_at FROM log_collection WHERE uid = 'default'"
            ).fetchone()[0]
        self.assertTrue(str(covered).startswith('2026-10-24'), covered)
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_parcours_override_gains_visit_min_column(self):
        # Base v15 : la durée de visite imposée n'existe pas ; la migration
        # crée la colonne sans perdre les ajustements posés.
        self._create_app()
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO parcours (name, date_start, date_end, include_labs, include_dnf) "
                "VALUES ('Sortie', '2025-07-12', '2025-07-12', 1, 1)")
            conn.execute(
                "INSERT INTO parcours_override "
                "(parcours_id, stop_key, rank, pinned_time, excluded) "
                "VALUES (?, 'GC1AAA', 2, '10:15', 0)", (cur.lastrowid,))
            conn.execute("ALTER TABLE parcours_override DROP COLUMN visit_min")
            conn.execute("PRAGMA user_version = 15")
        self.assertNotIn('visit_min', self._columns('parcours_override'))

        self._create_app()

        self.assertIn('visit_min', self._columns('parcours_override'))
        with self._connect() as conn:
            row = conn.execute(
                "SELECT rank, pinned_time, visit_min FROM parcours_override "
                "WHERE stop_key = 'GC1AAA'").fetchone()
        self.assertEqual(row, (2, '10:15', None))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_parcours_place_gains_role_column(self):
        # Base v16 : le rôle des bases n'existe pas ; la migration le crée
        # (départ et retour) sans perdre les lieux posés.
        self._create_app()
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO parcours (name, date_start, date_end, include_labs, include_dnf) "
                "VALUES ('Sortie', '2025-07-12', '2025-07-12', 1, 1)")
            conn.execute(
                "INSERT INTO parcours_place (parcours_id, kind, name, latitude, longitude, role, category) "
                "VALUES (?, 'base', 'Hôtel', 45.9, 6.12, 'both', 'other')", (cur.lastrowid,))
            conn.execute("ALTER TABLE parcours_place DROP COLUMN role")
            conn.execute("PRAGMA user_version = 16")
        self.assertNotIn('role', self._columns('parcours_place'))

        self._create_app()

        self.assertIn('role', self._columns('parcours_place'))
        with self._connect() as conn:
            row = conn.execute(
                "SELECT name, role FROM parcours_place WHERE kind = 'base'").fetchone()
        self.assertEqual(row, ('Hôtel', 'both'))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_parcours_place_gains_category_and_icon(self):
        # Base v17 : la catégorie d'affichage n'existe pas ; la migration la
        # crée (« other », icône libre nulle) sans perdre les lieux posés.
        self._create_app()
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO parcours (name, date_start, date_end, include_labs, include_dnf) "
                "VALUES ('Sortie', '2025-07-12', '2025-07-12', 1, 1)")
            conn.execute(
                "INSERT INTO parcours_place (parcours_id, kind, name, latitude, longitude, role, category) "
                "VALUES (?, 'place', 'Belvédère', 45.9, 6.12, 'both', 'viewpoint')", (cur.lastrowid,))
            conn.execute("ALTER TABLE parcours_place DROP COLUMN category")
            conn.execute("ALTER TABLE parcours_place DROP COLUMN icon")
            conn.execute("PRAGMA user_version = 17")
        self.assertNotIn('category', self._columns('parcours_place'))

        self._create_app()

        columns = self._columns('parcours_place')
        self.assertIn('category', columns)
        self.assertIn('icon', columns)
        with self._connect() as conn:
            row = conn.execute(
                "SELECT name, category, icon FROM parcours_place WHERE kind = 'place'").fetchone()
        self.assertEqual(row, ('Belvédère', 'other', None))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_parcours_place_gains_loop_column(self):
        # Base v42 : la boucle explicite d'un parking n'existe pas ; la
        # migration crée la colonne sans perdre les lieux posés.
        self._create_app()
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO parcours (name, date_start, date_end, include_labs, include_dnf) "
                "VALUES ('Sortie', '2025-07-12', '2025-07-12', 1, 1)")
            conn.execute(
                "INSERT INTO parcours_place (parcours_id, kind, name, latitude, longitude, role, category) "
                "VALUES (?, 'place', 'Parking du lac', 45.9, 6.12, 'both', 'parking')", (cur.lastrowid,))
            conn.execute("ALTER TABLE parcours_place DROP COLUMN loop")
            conn.execute("PRAGMA user_version = 42")
        self.assertNotIn('loop', self._columns('parcours_place'))

        self._create_app()

        self.assertIn('loop', self._columns('parcours_place'))
        with self._connect() as conn:
            row = conn.execute(
                "SELECT name, loop FROM parcours_place WHERE kind = 'place'").fetchone()
        self.assertEqual(row, ('Parking du lac', None))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_parcours_gains_playback_column(self):
        # Base v21 : les réglages de lecture propres au parcours n'existent
        # pas ; la migration crée la colonne sans toucher au parcours.
        self._create_app()
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO parcours (name, date_start, date_end, include_labs, include_dnf) "
                "VALUES ('Sortie', '2025-07-12', '2025-07-12', 1, 1)")
            conn.execute("ALTER TABLE parcours DROP COLUMN playback")
            conn.execute("PRAGMA user_version = 21")
        self.assertNotIn('playback', self._columns('parcours'))

        self._create_app()

        self.assertIn('playback', self._columns('parcours'))
        with self._connect() as conn:
            row = conn.execute("SELECT name, playback FROM parcours").fetchone()
        self.assertEqual(row, ('Sortie', None))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_parcours_gains_weather_column_and_cache(self):
        # Base v47 : ni météo par parcours, ni relevés gardés.
        self._create_app()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO parcours (name, date_start, date_end, include_labs, include_dnf) "
                "VALUES ('Sortie', '2025-07-12', '2025-07-12', 1, 1)")
            fresh = {row[1:4] for row in conn.execute("PRAGMA table_info(weather_cache)")}
            conn.execute("ALTER TABLE parcours DROP COLUMN weather")
            conn.execute("DROP TABLE weather_cache")
            conn.execute("PRAGMA user_version = 47")

        self._create_app()

        self.assertIn('weather', self._columns('parcours'))
        with self._connect() as conn:
            migrated = {row[1:4] for row in conn.execute("PRAGMA table_info(weather_cache)")}
            row = conn.execute("SELECT name, weather FROM parcours").fetchone()
        self.assertEqual({r[0] for r in migrated}, {r[0] for r in fresh})
        self.assertEqual(row, ('Sortie', None))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_post_2017_weather_rows_are_redemanded_to_the_hfa(self):
        # Base v48 : les relevés gardés viennent tous de l'archive, qui ne
        # connaît ni orage ni brouillard. La migration v49 requalifie en
        # provisoires ceux d'après 2017 — redemandés une fois aux prévisions
        # historiques — sans toucher aux plus anciens, que l'archive sert
        # toujours.
        self._create_app()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO weather_cache (cell_key, day, payload, final, fetched_at) "
                "VALUES ('45.9,6.1', '2020-05-01', '{}', 1, '2025-01-10 08:00:00')")
            conn.execute(
                "INSERT INTO weather_cache (cell_key, day, payload, final, fetched_at) "
                "VALUES ('45.9,6.1', '2010-05-01', '{}', 1, '2025-01-10 08:00:00')")
            conn.execute("PRAGMA user_version = 48")

        self._create_app()

        with self._connect() as conn:
            rows = {row[0]: row[1:] for row in conn.execute(
                "SELECT day, final, fetched_at FROM weather_cache")}
        self.assertEqual(rows['2020-05-01'], (0, None))
        self.assertEqual(rows['2010-05-01'], (1, '2025-01-10 08:00:00'))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

    def test_route_leg_cache_is_emptied_for_server_scoped_keys(self):
        # Base v35 : les itinéraires gardés ont une empreinte sans l'adresse
        # du serveur. La migration v36 les vide — ils ne correspondraient plus
        # aux nouvelles clés — et le vidage peut être rejoué sans erreur.
        self._create_app()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO route_leg_cache (provider, profile, leg_key, geometry) "
                "VALUES ('fossgis', 'car', 'ancienne-empreinte', '[[6.1,45.9],[6.12,45.91]]')")
            conn.execute("PRAGMA user_version = 35")

        app = self._create_app()

        with self._connect() as conn:
            count = conn.execute("SELECT COUNT(*) FROM route_leg_cache").fetchone()[0]
        self.assertEqual(count, 0)
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

        # Idempotent : rejouer le vidage ne casse rien, table vide ou non.
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO route_leg_cache (provider, profile, leg_key) "
                "VALUES ('fossgis', 'car', 'empreinte-quelconque')")
        with app.app_context():
            migrations._v36_serveur_cache_itineraires(db)
            migrations._v36_serveur_cache_itineraires(db)
        with self._connect() as conn:
            count = conn.execute("SELECT COUNT(*) FROM route_leg_cache").fetchone()[0]
        self.assertEqual(count, 0)

    def test_route_leg_cache_gains_last_hit_at(self):
        # Base v36 : le suivi de dernière lecture n'existe pas ; la migration
        # crée la colonne et la remplit à l'instant de la migration — période
        # de grâce : rien n'est purgé avant d'avoir eu le temps d'être relu.
        self._create_app()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO route_leg_cache (provider, profile, leg_key, geometry, fetched_at) "
                "VALUES ('fossgis', 'car', 'empreinte', '[[6.1,45.9],[6.12,45.91]]', "
                "'2026-01-01 00:00:00')")
            conn.execute("ALTER TABLE route_leg_cache DROP COLUMN last_hit_at")
            conn.execute("PRAGMA user_version = 36")
        self.assertNotIn('last_hit_at', self._columns('route_leg_cache'))

        app = self._create_app()

        self.assertIn('last_hit_at', self._columns('route_leg_cache'))
        with self._connect() as conn:
            row = conn.execute(
                "SELECT last_hit_at, fetched_at FROM route_leg_cache").fetchone()
        self.assertIsNotNone(row[0])
        # Remplie à l'instant de la migration, pas au fetched_at d'origine.
        self.assertFalse(str(row[0]).startswith('2026-01-01'), row)
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

        # Idempotent : rejouer la migration ne casse rien — la valeur déjà
        # remplie n'est pas réécrite (les lectures suivies entre-temps ne
        # seraient pas perdues).
        with self._connect() as conn:
            before = conn.execute(
                "SELECT last_hit_at FROM route_leg_cache").fetchone()[0]
        with app.app_context():
            migrations._v37_derniere_lecture_cache_itineraires(db)
            migrations._v37_derniere_lecture_cache_itineraires(db)
        with self._connect() as conn:
            after = conn.execute(
                "SELECT last_hit_at FROM route_leg_cache").fetchone()[0]
        self.assertEqual(before, after)

    def test_parcours_photo_gains_source_hash(self):
        # Base v44 : l'empreinte des octets source n'existe pas ; la
        # migration crée la colonne sans perdre les photos déjà rangées, qui
        # gardent NULL jusqu'au renvoi de leur fichier source.
        self._create_app()
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO parcours (name, date_start, date_end, include_labs, include_dnf) "
                "VALUES ('Sortie', '2025-07-12', '2025-07-12', 1, 1)")
            conn.execute(
                "INSERT INTO parcours_photo (parcours_id, file, original_name, hidden, favorite) "
                "VALUES (?, '0123456789abcdef.jpg', 'IMG_0001.jpg', 0, 0)", (cur.lastrowid,))
            conn.execute("ALTER TABLE parcours_photo DROP COLUMN source_hash")
            conn.execute("PRAGMA user_version = 44")
        self.assertNotIn('source_hash', self._columns('parcours_photo'))

        app = self._create_app()

        self.assertIn('source_hash', self._columns('parcours_photo'))
        with self._connect() as conn:
            row = conn.execute(
                "SELECT file, original_name, source_hash FROM parcours_photo").fetchone()
        self.assertEqual(row, ('0123456789abcdef.jpg', 'IMG_0001.jpg', None))
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

        # Idempotent : rejouer la migration ne casse rien.
        with app.app_context():
            migrations._v45_empreinte_source_photos(db)
            migrations._v45_empreinte_source_photos(db)
        self.assertIn('source_hash', self._columns('parcours_photo'))

    def test_database_gains_meta_table(self):
        # Base v45 : la table clé/valeur des métadonnées internes (révision
        # du jeu « carte », date du dernier import) n'existe pas. Une base
        # neuve l'a par create_all : le test la retire pour rejouer la
        # migration.
        self._create_app()
        self.assertIn('db_meta', self._tables())
        with self._connect() as conn:
            conn.execute("DROP TABLE db_meta")
            conn.execute("PRAGMA user_version = 45")
        self.assertNotIn('db_meta', self._tables())

        app = self._create_app()

        self.assertIn('db_meta', self._tables())
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

        # Idempotent : rejouer la migration ne casse rien.
        with app.app_context():
            migrations._v46_table_meta(db)
            migrations._v46_table_meta(db)
        self.assertIn('db_meta', self._tables())

    def _force_pending_migration(self, version):
        """Rejoue la dernière migration au prochain démarrage."""
        with self._connect() as conn:
            conn.execute(f"PRAGMA user_version = {version}")

    def test_backup_is_made_without_geocaches_but_with_user_data(self):
        # « Vider la base » ne vide que les géocaches : un parcours — non
        # réimportable — y survit. Le garde-fou ne regardait que la table
        # geocache et la migration se faisait alors sans sauvegarde.
        self._create_app()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO parcours (name, date_start, date_end, include_labs, include_dnf) "
                "VALUES ('Sortie', '2025-07-12', '2025-07-12', 1, 1)")
        version = migrations.LATEST_VERSION - 1
        self._force_pending_migration(version)

        self._create_app()

        self.assertTrue(os.path.exists(self.db_path + f'.v{version}.bak'))

    def test_backup_skipped_when_only_cache_or_meta_rows(self):
        # Seuls des contenus rédérivables ou internes (cache d'itinéraires,
        # métadonnées) ne justifient pas une copie de la base.
        self._create_app()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO route_leg_cache (provider, profile, leg_key, geometry) "
                "VALUES ('fossgis', 'car', 'empreinte', '[[6.1,45.9],[6.12,45.91]]')")
            conn.execute("INSERT INTO db_meta (key, value) VALUES ('data_revision', '3')")
            conn.execute(
                "INSERT INTO weather_cache (cell_key, day, payload, final) "
                "VALUES ('45.9,6.1', '2025-07-12', '{}', 1)")
        version = migrations.LATEST_VERSION - 1
        self._force_pending_migration(version)

        self._create_app()

        self.assertFalse(os.path.exists(self.db_path + f'.v{version}.bak'))

    def test_old_backups_are_purged_down_to_keep_count(self):
        # L'accumulation d'avant la purge part au démarrage même sans
        # migration en attente : seules les BACKUP_KEEP_COUNT plus récentes
        # (versions les plus hautes) restent.
        self._create_app()
        for version in range(6):
            Path(self.db_path + f'.v{version}.bak').write_bytes(b'copie')

        self._create_app()

        for version in range(6 - migrations.BACKUP_KEEP_COUNT):
            self.assertFalse(os.path.exists(self.db_path + f'.v{version}.bak'))
        for version in range(6 - migrations.BACKUP_KEEP_COUNT, 6):
            self.assertTrue(os.path.exists(self.db_path + f'.v{version}.bak'))

    def test_purge_leaves_unrecognized_files_alone(self):
        # Tout fichier dont le nom n'est pas exactement `<base>.v<N>.bak`
        # est étranger au mécanisme : jamais supprimé.
        self._create_app()
        unrelated = ['.bak', '.vx.bak', '.v1.bak.keep', '.v1.bak.txt']
        for version in range(6):
            Path(self.db_path + f'.v{version}.bak').write_bytes(b'copie')
        for suffix in unrelated:
            Path(self.db_path + suffix).write_bytes(b'a ne pas toucher')
        Path(os.path.join(self.tmpdir.name, 'autre.db.v1.bak')).write_bytes(b'autre base')

        self._create_app()

        for suffix in unrelated:
            self.assertTrue(os.path.exists(self.db_path + suffix), suffix)
        self.assertTrue(os.path.exists(os.path.join(self.tmpdir.name, 'autre.db.v1.bak')))

    def test_fresh_backup_counts_in_the_kept_ones(self):
        # La sauvegarde créée par la migration compte dans les conservées :
        # il n'en reste jamais plus de BACKUP_KEEP_COUNT après un démarrage.
        self._create_app()
        with self._connect() as conn:
            conn.execute("INSERT INTO geocache (latitude, longitude) VALUES (1, 2)")
        for version in range(migrations.BACKUP_KEEP_COUNT):
            Path(self.db_path + f'.v{version}.bak').write_bytes(b'copie')
        version = migrations.LATEST_VERSION - 1
        self._force_pending_migration(version)

        self._create_app()

        backups = [p for p in Path(self.tmpdir.name).iterdir()
                   if p.name.startswith('geocaching.db.v') and p.suffix == '.bak']
        self.assertLessEqual(len(backups), migrations.BACKUP_KEEP_COUNT)
        self.assertTrue(os.path.exists(self.db_path + f'.v{version}.bak'))

    def _indexes(self, table='geocache'):
        with self._connect() as conn:
            return {row[1] for row in conn.execute(f"PRAGMA index_list({table})")}

    def test_geocache_gains_gc_code_index_and_loses_dead_ones(self):
        # Base v46 : pas d'index sur gc_code — les recherches par code
        # balayaient la table — et les deux index du filtrage serveur,
        # morts depuis que celui-ci est intégralement client, y traînent.
        self._create_app()
        with self._connect() as conn:
            conn.execute("DROP INDEX IF EXISTS ix_geocache_gc_code")
            conn.execute("CREATE INDEX IF NOT EXISTS ix_geocache_type_date "
                         "ON geocache (cache_type, date_find)")
            conn.execute("CREATE INDEX IF NOT EXISTS ix_geocache_published_date "
                         "ON geocache (published_date)")
            conn.execute("PRAGMA user_version = 46")
        self.assertNotIn('ix_geocache_gc_code', self._indexes())

        app = self._create_app()

        indexes = self._indexes()
        self.assertIn('ix_geocache_gc_code', indexes)
        self.assertNotIn('ix_geocache_type_date', indexes)
        self.assertNotIn('ix_geocache_published_date', indexes)
        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)

        # Idempotent : rejouer la migration ne casse rien.
        with app.app_context():
            migrations._v47_index_gc_code_et_retrait_index_morts(db)
            migrations._v47_index_gc_code_et_retrait_index_morts(db)
        self.assertIn('ix_geocache_gc_code', self._indexes())

    def test_fresh_schema_defaults_match_migration_era(self):
        # Chaque DEFAULT SQL posé par une migration se retrouve en
        # server_default du modèle : une base neuve (create_all) offre le
        # même schéma qu'une base migrée de l'époque. L'inventaire est exact
        # dans les deux sens — ajouter un DEFAULT à une migration sans
        # aligner le modèle (ou retirer l'un de ceux-ci) fait échouer le
        # test. Dérives connues et acceptées, sans effet sous SQLite :
        # parcours_camera.camera en VARCHAR(120) chez les migrées contre
        # VARCHAR(200) en neuf, et notnull des clés INTEGER PRIMARY KEY
        # (artefact de pragma, l'alias rowid est de toute façon non nul).
        self._create_app()
        with self._connect() as conn:
            defaults = {}
            for (table,) in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"):
                for row in conn.execute(f"PRAGMA table_info({table})"):
                    if row[4] is not None:
                        defaults[f"{table}.{row[1]}"] = row[4]

        self.assertEqual(defaults, {
            'geocache.found': '0',
            'lab_collection.revision': '0',
            'lab_discovery.is_archived': '0',
            'log_collection.revision': '0',
            'parcours.include_labs': '1',
            'parcours.include_dnf': '1',
            'parcours.soft_mode': "'walk'",
            'parcours_camera.offset_minutes': '0',
            'parcours_override.excluded': '0',
            'parcours_photo.hidden': '0',
            'parcours_photo.favorite': '0',
            'parcours_place.role': "'both'",
            'parcours_place.category': "'other'",
            'parcours_planned.point_count': '0',
            'parcours_planned.source_point_count': '0',
            'parcours_track.point_count': '0',
            'parcours_track.source_point_count': '0',
        })

    def test_interrupted_migration_replays_cleanly(self):
        # Fenêtre de crash : chaque migration est mono-transaction, mais le
        # numéro de version est écrit dans une transaction séparée (les
        # migrations publiées ne peuvent pas être modifiées pour l'y joindre).
        # Un arrêt entre les deux laisse le corps appliqué et la version
        # en retard : au redémarrage, les migrations sont rejouées. Leur
        # idempotence est donc l'invariant qui rend cette architecture
        # correcte — vérifié ici de bout en bout en repliant toutes les
        # migrations sur une base déjà à jour (équivalent à N crashes).
        self._create_app()

        def schema_dump():
            with self._connect() as conn:
                return sorted((r[0], r[1], r[2]) for r in conn.execute(
                    "SELECT type, name, sql FROM sqlite_master "
                    "WHERE name NOT LIKE 'sqlite_%'"))

        avant = schema_dump()
        with self._connect() as conn:
            conn.execute("PRAGMA user_version = 0")

        self._create_app()

        self.assertEqual(self._user_version(), migrations.LATEST_VERSION)
        self.assertEqual(schema_dump(), avant)


if __name__ == '__main__':
    unittest.main()
