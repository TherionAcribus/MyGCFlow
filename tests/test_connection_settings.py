"""Réglages de connexion de la base principale : foreign_keys et WAL.

`PRAGMA foreign_keys` n'est pas persistant : il est posé sur chaque
connexion du pool (extensions.install_sqlite_pragmas) — sans lui, les
ForeignKey des modèles restent décoratives et une cascade manuelle
incomplète passerait sans bruit. Le journal WAL est posé une fois au
démarrage (persistant dans le fichier) : les lectures restent possibles
pendant la transaction d'écriture d'un import. En WAL, la sauvegarde
d'avant migration passe par l'API backup de SQLite — une copie du fichier
principal laisserait les pages du -wal de côté.
"""

import os
import sqlite3
import tempfile
import unittest
from datetime import date

from sqlalchemy.exc import IntegrityError

import lab_store
import log_store
import migrations
import parcours_store
from app import create_app
from extensions import db
from models import (
    CacheRef, Geocache, LabCollection, LabDiscovery, LogCollection, LogEvent,
    Parcours, ParcoursCamera, ParcoursOverride, ParcoursPhoto, ParcoursPlace,
    ParcoursPlanned, ParcoursTrack,
)


class ConnectionSettingsTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        db_path = os.path.join(self.tmpdir.name, 'geocaching.db')
        self.db_path = db_path
        self.app = create_app({'SQLALCHEMY_DATABASE_URI': f"sqlite:///{db_path}"})
        self.ctx = self.app.app_context()
        self.ctx.push()
        self.addCleanup(self._dispose)

    def _dispose(self):
        db.session.remove()
        db.engine.dispose()
        self.ctx.pop()

    def test_journal_wal_et_foreign_keys_actifs(self):
        journal = db.session.execute(db.text("PRAGMA journal_mode")).scalar()
        self.assertEqual(journal, 'wal')
        foreign_keys = db.session.execute(db.text("PRAGMA foreign_keys")).scalar()
        self.assertEqual(foreign_keys, 1)

    def test_insert_orphelin_refuse(self):
        # Une photo rattachée à un parcours inexistant ne passe plus
        # silencieusement : l'incohérence est refusée à l'écriture.
        db.session.add(ParcoursPhoto(
            parcours_id=999, file='abcdef.jpg', hidden=False, favorite=False))
        with self.assertRaises(IntegrityError):
            db.session.commit()
        db.session.rollback()

    def _parcours_avec_enfants(self):
        parcours = Parcours(name='Été', date_start=date(2025, 7, 1),
                            date_end=date(2025, 7, 10))
        db.session.add(parcours)
        db.session.flush()
        pid = parcours.id
        db.session.add(ParcoursOverride(parcours_id=pid, stop_key='GC1', rank=0, excluded=True))
        db.session.add(ParcoursPlace(parcours_id=pid, kind='etape', latitude=48.0, longitude=-1.0))
        db.session.add(ParcoursPhoto(parcours_id=pid, file='abcdef.jpg', hidden=False, favorite=False))
        db.session.add(ParcoursCamera(parcours_id=pid, camera='Canon EOS', offset_minutes=0))
        db.session.add(ParcoursPlanned(parcours_id=pid, segments='[]',
                                       point_count=0, source_point_count=0))
        db.session.add(ParcoursTrack(parcours_id=pid, segments='[]',
                                     point_count=0, source_point_count=0))
        db.session.commit()
        return pid

    def test_suppression_parcours_complete_sous_contraintes(self):
        # La cascade manuelle doit rester complète et ordonnée : les sept
        # tables filles partent avant le parcours, sinon la contrainte
        # refuse la suppression — c'est exactement le filet que foreign_keys
        # apporte aux oublis futurs.
        pid = self._parcours_avec_enfants()

        parcours_store.delete(db.session, pid)

        for modele in (Parcours, ParcoursOverride, ParcoursPlace, ParcoursPhoto,
                       ParcoursCamera, ParcoursPlanned, ParcoursTrack):
            self.assertEqual(db.session.query(modele).count(), 0, modele.__name__)

    def test_vidage_labs_et_logs_sous_contraintes(self):
        labs = LabCollection(uid='default')
        db.session.add(labs)
        db.session.flush()
        db.session.add(LabDiscovery(collection_id=labs.id, local_uid='a1:s1', adventure_uuid='a1',
                                    stage_uuid='s1'))
        logs = LogCollection(uid='default', account_user_id='me', revision=1)
        db.session.add(logs)
        db.session.flush()
        db.session.add(LogEvent(collection_id=logs.id, log_id='L1', gc_code='GC1',
                                type_id=1, log_date=date(2025, 1, 1), author_id='me'))
        db.session.add(CacheRef(collection_id=logs.id, gc_code='GC1'))
        db.session.commit()

        self.assertEqual(lab_store.clear_labs(db.session)['deleted'], 1)
        self.assertEqual(log_store.clear_logs(db.session)['removed_logs'], 1)
        self.assertEqual(db.session.query(LabCollection).count(), 0)
        self.assertEqual(db.session.query(LogCollection).count(), 0)

    def test_sauvegarde_capture_le_contenu_du_wal(self):
        # Écriture validée mais non checkpointée (la connexion reste dans le
        # pool, rien ne déclenche de rejeu du wal dans le fichier principal) :
        # l'API backup doit quand même la copier — shutil.copy2 du fichier
        # principal la manquerait.
        db.session.add(Geocache(gc_code='GCWAL1', cache_name='GCWAL1',
                                latitude=48.0, longitude=-1.0))
        db.session.commit()

        migrations._backup(db, 7)

        backup = sqlite3.connect(self.db_path + '.v7.bak')
        try:
            row = backup.execute(
                "SELECT gc_code FROM geocache WHERE gc_code = 'GCWAL1'").fetchone()
        finally:
            backup.close()
        self.assertIsNotNone(row, 'la sauvegarde ne contient pas la ligne du wal')


if __name__ == '__main__':
    unittest.main()
