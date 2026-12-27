"""Révision du jeu « carte » (db_meta.py) : elle pilote le cache GeoJSON et
les empreintes de la page Statistiques à la place de la date de modification
du fichier SQLite — que toute écriture sans rapport à la carte (parcours,
logs, cache d'itinéraires) changeait, régénérant tout le jeu au retour sur
la carte. Elle n'avance que dans la transaction d'une mutation des géocaches
ou des Labs, et la date du dernier import « My Finds » est notée pour de bon.
"""

import io
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import blueprints.gpx as gpx_mod
import db_meta
import lab_formats as lf
import lab_store
from app import create_app
from bdd import TASK_TYPE_IMPORT
from extensions import db
from geojson_cache import GeojsonIndexCache
from task_manager import task_manager

LABS_HISTORY = Path(__file__).parent / "fixtures" / "labs" / "lab-finds-valid.json"

GPX = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    '<gpx version="1.0" creator="Groundspeak Pocket Query" '
    'xmlns="http://www.topografix.com/GPX/1/0" '
    'xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">'
    '<name>My Finds Pocket Query - test</name><desc>Groundspeak test fixture</desc>'
    '<author>Groundspeak</author>'
    '<wpt lat="48.10" lon="-1.60"><time>2025-01-01T00:00:00Z</time><name>GCREV01</name>'
    '<groundspeak:cache><groundspeak:name>GCREV01</groundspeak:name>'
    '<groundspeak:type>Traditional Cache</groundspeak:type>'
    '<groundspeak:logs><groundspeak:log id="1001">'
    '<groundspeak:date>2025-01-02T10:00:00Z</groundspeak:date>'
    '<groundspeak:type>Found it</groundspeak:type>'
    '<groundspeak:finder id="42">Testeur</groundspeak:finder>'
    '</groundspeak:log></groundspeak:logs></groundspeak:cache></wpt></gpx>')


class DataRevisionTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        self.db_path = os.path.join(self.tmpdir.name, 'geocaching.db')
        self.app = create_app({'SQLALCHEMY_DATABASE_URI': f"sqlite:///{self.db_path}"})
        self.ctx = self.app.app_context()
        self.ctx.push()
        self.addCleanup(self._dispose)
        self.client = self.app.test_client()
        # Jetons d'aperçu et arbre pays/régions isolés dans le tmpdir.
        patcher = mock.patch.object(
            gpx_mod, 'PENDING_ROOT', Path(self.tmpdir.name) / 'pending_gpx')
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = mock.patch('paths.country_state_path',
                             return_value=Path(self.tmpdir.name) / 'country_state.json')
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self._wait_for_idle_imports)

    @staticmethod
    def _wait_for_idle_imports(timeout=15):
        deadline = time.time() + timeout
        while time.time() < deadline:
            if task_manager.get_active(TASK_TYPE_IMPORT) is None:
                return
            time.sleep(0.02)

    def _dispose(self):
        db.session.remove()
        db.engine.dispose()
        self.ctx.pop()

    def _revision(self):
        return db_meta.data_revision(db.session)

    def _import_gpx(self):
        """Preview puis commit : même tâche de fond que /upload."""
        rv = self.client.post('/api/geocaches/import/preview',
                              data={'file': (io.BytesIO(GPX.encode('utf-8')), 'my-finds.gpx')},
                              content_type='multipart/form-data')
        self.assertEqual(rv.status_code, 200, rv.get_json())
        token = rv.get_json()['import_token']
        rv2 = self.client.post('/api/geocaches/import/commit',
                               json={'import_token': token})
        self.assertEqual(rv2.status_code, 202, rv2.get_json())
        task_id = rv2.get_json()['task_id']
        deadline = time.time() + 15
        while time.time() < deadline:
            st = task_manager.get(task_id)
            if st is not None and st.state in ('finished', 'failed'):
                self.assertEqual(st.state, 'finished', getattr(st, 'error', ''))
                return
            time.sleep(0.05)
        self.fail(f"tâche {task_id} toujours en cours après 15s")

    # ----- compteur ---------------------------------------------------------

    def test_revision_starts_at_zero_and_counts(self):
        self.assertEqual(self._revision(), 0)
        db_meta.bump_data_revision(db.session)
        db.session.commit()
        self.assertEqual(self._revision(), 1)
        db_meta.bump_data_revision(db.session)
        db.session.commit()
        self.assertEqual(self._revision(), 2)

    def test_unrelated_write_leaves_revision_untouched(self):
        # Une création de parcours écrit en base — et changeait la date de
        # modification du fichier, donc invalidait tout. Plus maintenant.
        with db.engine.begin() as conn:
            conn.exec_driver_sql(
                "INSERT INTO parcours (name, date_start, date_end, include_labs, include_dnf) "
                "VALUES ('Sortie', '2025-07-12', '2025-07-12', 1, 1)")
        self.assertEqual(self._revision(), 0)

    # ----- mutations du jeu « carte » ---------------------------------------

    def test_gpx_import_bumps_revision_and_notes_import_date(self):
        self._import_gpx()
        self.assertEqual(self._revision(), 1)
        imported_at = db_meta.geocaches_imported_at(db.session)
        self.assertIsNotNone(imported_at)
        # La carte « Mes Géocaches » affiche la date notée à l'import — pas
        # la date de modification du fichier, qu'une écriture sans rapport
        # avancerait.
        infos = self.client.get('/db_status').get_json()
        self.assertEqual(infos['loadDate'], imported_at)

    def test_clear_database_bumps_and_forgets_import_date(self):
        self._import_gpx()
        rv = self.client.post('/clear_database')
        self.assertEqual(rv.status_code, 200, rv.get_json())
        self.assertEqual(self._revision(), 2)
        self.assertIsNone(db_meta.geocaches_imported_at(db.session))

    def test_lab_import_and_clear_bump_revision(self):
        summary = lab_store.commit_history(
            db.session, lf.parse_lab_finds(LABS_HISTORY.read_bytes()))
        self.assertTrue(summary["success"])
        self.assertEqual(self._revision(), 1)
        # Le vidage supprime la collection — sa révision propre disparaît
        # avec elle : sans le compteur global, un import ultérieur repartant
        # de petites révisions collisionnerait avec l'ancien contenu.
        lab_store.clear_labs(db.session)
        self.assertEqual(self._revision(), 2)

    # ----- cache GeoJSON clé sur la révision --------------------------------

    def _geojson(self):
        return {"type": "FeatureCollection", "features": [{
            "type": "Feature", "geometry": {"type": "Point", "coordinates": [2.3, 48.8]},
            "properties": {"gc_code": "GCREV01", "date_find": "2025-01-02"}}]}

    def _cache(self, root):
        return GeojsonIndexCache(str(root / 'envelope.json'), str(root / 'data.json'))

    def _persisted_cache(self, root, revision):
        # Même séquence que le flux réel : create_geojson écrit le jeu
        # complet (geojson_data.json), puis set_base_dataset pose l'enveloppe
        # de validation qui le revalidera au prochain démarrage.
        geojson = self._geojson()
        (root / 'data.json').write_text(json.dumps(geojson), encoding='utf-8')
        cache = self._cache(root)
        cache.set_base_dataset(geojson, revision=revision)
        return cache

    def test_cache_hit_only_at_the_same_revision(self):
        root = Path(self.tmpdir.name)
        cache = self._persisted_cache(root, 3)
        self.assertIsNotNone(cache.get_base_dataset_if_current(3))
        self.assertIsNone(cache.get_base_dataset_if_current(4))
        self.assertIsNone(cache.get_base_dataset_if_current(2))

    def test_cache_survives_restart_only_at_the_same_revision(self):
        # Le jeu persisté est rechargé par une instance neuve (redémarrage)
        # si la révision relue en base est celle de l'enveloppe — plus rien
        # ne dépend de la date de modification du fichier SQLite.
        root = Path(self.tmpdir.name)
        self._persisted_cache(root, 5)
        reloaded = self._cache(root)
        self.assertIsNotNone(reloaded.get_base_dataset_if_current(5))
        outdated = self._cache(root)
        self.assertIsNone(outdated.get_base_dataset_if_current(6))
        # Enveloppe écrite par une version d'avant la révision : ignorée.
        envelope = json.loads((root / 'envelope.json').read_text(encoding='utf-8'))
        self.assertEqual(envelope['data_revision'], 5)


if __name__ == '__main__':
    unittest.main()
