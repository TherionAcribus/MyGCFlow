"""Détection d'une base corrompue au démarrage.

Le démarrage échouait jusqu'ici sur une erreur technique brute (« file is
not a database », « database disk image is malformed ») noyée dans une
traceback : l'utilisateur ne savait ni que ses données étaient intactes
pour la plupart récentes, ni qu'une sauvegarde automatique existait.
Désormais l'échec d'initialisation est arbitré par quick_check — trop
coûteux pour chaque démarrage, gratuit sur un démarrage déjà échoué — et
remonte en DatabaseCorruptedError avec la sauvegarde à restaurer. Le
fichier vidé à zéro octet est détecté avant même l'ouverture quand des
sauvegardes prouvent qu'une base existait.
"""

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path

import migrations
from app import create_app
from extensions import db


def _write_garbage(path, size=2048):
    with open(path, 'wb') as f:
        f.write(os.urandom(size))


class DiagnoseTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        self.db_path = Path(self.tmpdir.name) / 'geocaching.db'

    def test_base_absente_ou_vide_n_est_pas_corrompue(self):
        self.assertIsNone(migrations.diagnose_database(self.db_path))
        self.db_path.write_bytes(b'')
        self.assertIsNone(migrations.diagnose_database(self.db_path))

    def test_base_saine_n_est_pas_corrompue(self):
        conn = sqlite3.connect(str(self.db_path))
        conn.execute("CREATE TABLE t (a)")
        conn.commit()
        conn.close()
        self.assertIsNone(migrations.diagnose_database(self.db_path))

    def test_fichier_poubelle_diagnostique(self):
        _write_garbage(self.db_path)
        detail = migrations.diagnose_database(self.db_path)
        self.assertIsNotNone(detail)
        self.assertIn('database', detail.lower())

    def test_base_tronquee_diagnostiquee(self):
        conn = sqlite3.connect(str(self.db_path))
        conn.execute("CREATE TABLE t (a)")
        conn.executemany("INSERT INTO t VALUES (?)", [(i,) for i in range(5000)])
        conn.commit()
        conn.close()
        with open(self.db_path, 'r+b') as f:
            f.truncate(4096)
        self.assertIsNotNone(migrations.diagnose_database(self.db_path))


class StartupCorruptionTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        self.db_path = Path(self.tmpdir.name) / 'geocaching.db'

    def _create_app(self):
        app = create_app({'SQLALCHEMY_DATABASE_URI': f"sqlite:///{self.db_path}"})
        with app.app_context():
            db.engine.dispose()
        return app

    def test_base_poubelle_refuse_le_demarrage(self):
        _write_garbage(self.db_path)
        with self.assertRaises(migrations.DatabaseCorruptedError) as raised:
            self._create_app()
        self.assertIsNone(raised.exception.backup)
        self.assertEqual(raised.exception.path, self.db_path)

    def test_derniere_sauvegarde_proposee(self):
        _write_garbage(self.db_path)
        # Deux sauvegardes : la plus récente (plus grand N) est proposée.
        (Path(str(self.db_path) + '.v43.bak')).write_bytes(b'x')
        (Path(str(self.db_path) + '.v45.bak')).write_bytes(b'x')
        with self.assertRaises(migrations.DatabaseCorruptedError) as raised:
            self._create_app()
        self.assertEqual(raised.exception.backup,
                         Path(str(self.db_path) + '.v45.bak'))

    def test_base_videe_avec_sauvegardes_est_corrompue(self):
        # Vidée à zéro octet alors que des sauvegardes prouvent une base
        # passée : jamais légitime — sans détection, SQLite l'ouvrirait
        # comme une base neuve et repartirait à zéro en silence.
        self.db_path.write_bytes(b'')
        (Path(str(self.db_path) + '.v45.bak')).write_bytes(b'x')
        with self.assertRaises(migrations.DatabaseCorruptedError):
            self._create_app()

    def test_base_videe_sans_sauvegarde_est_une_installation(self):
        self.db_path.write_bytes(b'')
        self._create_app()  # pas d'exception : première installation
        self.assertTrue(self.db_path.stat().st_size > 0)

    def test_base_saine_demarre(self):
        self._create_app()
        # Un second démarrage sur la base saine ne déclenche rien.
        self._create_app()


class LauncherLabelsTests(unittest.TestCase):
    """Les gabarits affichés par le lanceur se formatent sans clé manquante
    dans les trois langues — une coquille y serait invisible tant qu'aucune
    base ne se corrompt."""

    def test_gabarits_corruption_se_formatent(self):
        import launcher
        for lang in ('fr', 'en', 'de'):
            for key in ('corrupted_backup', 'corrupted_no_backup'):
                texte = launcher._LABELS[lang][key].format(
                    backup='geocaching.db.v45.bak', data='/donnees',
                    detail='database disk image is malformed', log='/journal.log')
                self.assertNotIn('{', texte)
                self.assertNotIn('}', texte)


if __name__ == '__main__':
    unittest.main()
