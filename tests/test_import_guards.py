"""Gardes de concurrence de l'import GPX et du vidage de la base.

/upload remplace intégralement la table geocache : une seconde soumission
pendant qu'un import tourne empilerait deux remplacements concurrents sur
deux workers du pool — elle doit être refusée (409), comme /commit le fait
déjà. /clear_database pendant un import est pire encore : le DELETE se heurte
au verrou d'écriture SQLite (500 « database is locked ») ou, pendant la
longue phase de lecture du GPX, vide la base que l'import va remplir
aussitôt — il doit être refusé (409) tant qu'un import est actif.

Un import actif est simulé par une tâche factice du même type, bloquée sur
un événement : déterministe, sans dépendre de la vitesse réelle d'un import.
"""

import io
import os
import tempfile
import threading
import time
import unittest
from datetime import datetime

from app import create_app
from bdd import TASK_TYPE_IMPORT
from extensions import db
from models import Geocache
from task_manager import task_manager

# GPX « My Finds » minimal mais valide (même gabarit que test_gpx_preview).
GPX = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    '<gpx version="1.0" creator="Groundspeak Pocket Query" '
    'xmlns="http://www.topografix.com/GPX/1/0" '
    'xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">'
    '<name>My Finds Pocket Query - test</name><desc>Groundspeak test fixture</desc>'
    '<author>Groundspeak</author>'
    '<wpt lat="48.1" lon="-1.6"><time>2025-01-01T00:00:00Z</time><name>GCGARD1</name>'
    '<groundspeak:cache><groundspeak:name>GCGARD1</groundspeak:name>'
    '<groundspeak:type>Traditional Cache</groundspeak:type>'
    '<groundspeak:country>France</groundspeak:country>'
    '<groundspeak:state>Bretagne</groundspeak:state>'
    '<groundspeak:logs>'
    '<groundspeak:log><groundspeak:date>2025-01-01T10:00:00Z</groundspeak:date>'
    '<groundspeak:type>Found it</groundspeak:type></groundspeak:log>'
    '</groundspeak:logs></groundspeak:cache></wpt></gpx>')


def _blocking_import(status, release):
    """Tâche factice du type import : ne touche rien, attend sa libération."""
    release.wait(timeout=30)


class ImportGuardsTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        db_path = os.path.join(self.tmpdir.name, 'geocaching.db')
        self.app = create_app({'SQLALCHEMY_DATABASE_URI': f"sqlite:///{db_path}"})
        self.ctx = self.app.app_context()
        self.ctx.push()
        self.addCleanup(self._dispose)
        self.client = self.app.test_client()
        # La libération de la tâche factice est enregistrée dans chaque test
        # APRÈS cette attente : les cleanups défilent en LIFO, la tâche est
        # donc relâchée avant d'être attendue.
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

    def _start_blocking_import(self):
        """Enregistre une tâche active du type import ; rendue à la fin du test."""
        release = threading.Event()
        self.addCleanup(release.set)  # défilera avant l'attente d'inactivité
        task_manager.submit(TASK_TYPE_IMPORT, _blocking_import, release)
        # La tâche est « active » dès son enregistrement (pending suffit) —
        # pas besoin d'attendre son démarrage effectif sur un worker.
        return release

    def _upload(self):
        data = {'file': (io.BytesIO(GPX.encode('utf-8')), 'my-finds.gpx')}
        return self.client.post('/upload', data=data,
                                content_type='multipart/form-data')

    def _seed_cache(self):
        db.session.add(Geocache(
            gc_code='GCDEJA1', cache_name='GCDEJA1', latitude=48.0, longitude=-1.0,
            found=True, date_find=datetime(2025, 1, 1), time_find='10:00:00',
            cache_type='Traditional Cache', country='France', state=''))
        db.session.commit()

    # ------------------------------------------------------------------
    # /upload
    # ------------------------------------------------------------------
    def test_upload_refused_while_import_active(self):
        self._start_blocking_import()
        rv = self._upload()
        self.assertEqual(rv.status_code, 409, rv.get_json())
        self.assertFalse(rv.get_json()['success'])

    def test_upload_accepted_when_no_import_active(self):
        rv = self._upload()
        self.assertEqual(rv.status_code, 202, rv.get_json())
        self.assertTrue(rv.get_json()['task_id'])

    # ------------------------------------------------------------------
    # /clear_database
    # ------------------------------------------------------------------
    def test_clear_database_refused_while_import_active(self):
        self._seed_cache()
        self._start_blocking_import()
        rv = self.client.post('/clear_database')
        self.assertEqual(rv.status_code, 409, rv.get_json())
        self.assertFalse(rv.get_json()['success'])
        # Le vidage n'a pas eu lieu.
        self.assertEqual(db.session.query(Geocache).count(), 1)

    def test_clear_database_allowed_when_no_import_active(self):
        self._seed_cache()
        rv = self.client.post('/clear_database')
        self.assertEqual(rv.status_code, 200, rv.get_json())
        self.assertTrue(rv.get_json()['success'])
        self.assertEqual(db.session.query(Geocache).count(), 0)


if __name__ == '__main__':
    unittest.main()
