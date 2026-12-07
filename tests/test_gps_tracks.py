"""Traces d'un GPS Garmin branché proposées à un parcours (gps_tracks.py,
routes /api/parcours/<id>/gps-tracks)."""

import os
import tempfile
import time as time_module
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import gps_tracks
import gps_visits
from extensions import db
from models import ParcoursTrack
from tests.test_parcours_api import _Base
from tests.test_parcours_tracks import gpx


def walk(start, minutes, lon0=6.12, step_min=1):
    """Points (lon, lat, heure) toutes les `step_min` minutes vers l'est."""
    return [(lon0 + i * 0.0004, 45.9, start + timedelta(minutes=i * step_min))
            for i in range(0, minutes + 1, step_min)]


def utc(*args):
    return datetime(*args, tzinfo=timezone.utc)


class GpsTracksTests(_Base):
    def setUp(self):
        super().setUp()
        self.gps = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.gps.cleanup)
        self.gpx_dir = Path(self.gps.name) / 'Garmin' / 'GPX'
        (self.gpx_dir / 'Current').mkdir(parents=True)
        (self.gpx_dir / 'Archive').mkdir()
        env = mock.patch.dict(os.environ, {gps_visits.ROOTS_ENV: self.gps.name})
        env.start()
        self.addCleanup(env.stop)
        # Parcours du 12 au 13/07/2025, heure locale UTC+2.
        self.pid = self.create()['id']
        self.patch(f"/api/parcours/{self.pid}", {"utc_offset_minutes": 120})

    def write(self, relative, segments, name='Trace'):
        path = self.gpx_dir / relative
        path.write_bytes(gpx(segments, name=name))
        return path

    def listing(self):
        body = self.get(f"/api/parcours/{self.pid}/gps-tracks").get_json()
        self.assertTrue(body['success'], body)
        return {item['file']: item for item in body['tracks']}

    def wait(self, task_id):
        for _ in range(200):
            body = self.get(f"/tasks/{task_id}?include_result=true").get_json()
            if body['state'] in ('finished', 'failed'):
                return body
            time_module.sleep(0.05)
        self.fail('tâche jamais terminée')

    def add(self, ids):
        response = self.post(f"/api/parcours/{self.pid}/gps-tracks", {'ids': ids})
        self.assertEqual(response.status_code, 202, response.get_json())
        done = self.wait(response.get_json()['task_id'])
        self.assertEqual(done['state'], 'finished', done)
        return done['result']

    def test_candidates_by_point_times_not_names(self):
        self.write('Current/Current.gpx', [walk(utc(2025, 7, 12, 7, 30), 180)], name='ACTIVE LOG')
        # Archive hebdomadaire : du 10 au 13/07, recadrée sur le parcours.
        self.write('Archive/2025-07-10 09.00.00 Weekly.gpx',
                   [walk(utc(2025, 7, 10, 9, 0), 60), walk(utc(2025, 7, 13, 8, 0), 60)])
        # Hors du parcours (et écartée sur la seule date de son nom).
        self.write('Archive/2025-07-05 08.00.00 Day.gpx', [walk(utc(2025, 7, 5, 8, 0), 60)])
        # Nom sans date : datée par ses points.
        self.write('Archive/Ma balade.gpx', [walk(utc(2025, 7, 13, 14, 0), 30)])
        # Trace sauvegardée à la main, à la racine ; une PQ à côté, écartée.
        self.write('Track_001.gpx', [walk(utc(2025, 7, 12, 15, 0), 20)])
        (self.gpx_dir / 'pq.gpx').write_bytes(
            b'<?xml version="1.0"?><gpx xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">'
            b'<wpt lat="45.9" lon="6.1"><time>2025-07-12T08:00:00Z</time><name>GC1</name></wpt></gpx>')
        # Le soir du 13 en heure locale : 22:30 UTC = 00:30 le 14, hors parcours.
        self.write('Archive/2025-07-13 22.30.00 Day.gpx', [walk(utc(2025, 7, 13, 22, 30), 30)])

        tracks = self.listing()
        self.assertEqual(set(tracks), {'Current.gpx', '2025-07-10 09.00.00 Weekly.gpx', 'Ma balade.gpx', 'Track_001.gpx'})
        self.assertEqual(tracks['Current.gpx']['folder'], 'current')
        self.assertEqual(tracks['Track_001.gpx']['folder'], 'saved')
        weekly = tracks['2025-07-10 09.00.00 Weekly.gpx']
        self.assertEqual((weekly['fileStart'], weekly['start'], weekly['end']),
                         ('2025-07-10T09:00:00Z', '2025-07-13T08:00:00Z', '2025-07-13T09:00:00Z'))
        self.assertTrue(all(item['status'] == 'new' for item in tracks.values()))
        # Trace du 12 au soir en heure locale = déjà le 12 en UTC : entière.
        self.assertEqual(tracks['Current.gpx']['start'], '2025-07-12T07:30:00Z')

        report = self.add([weekly['id'], tracks['Current.gpx']['id']])
        self.assertEqual((report['added'], report['duplicates'], report['skipped']), (2, 0, []))
        rows = {row.name: row for row in ParcoursTrack.query.filter_by(parcours_id=self.pid)}
        self.assertEqual(set(rows), {'Trace', 'ACTIVE LOG'})
        # Recadrée : la journée du 10 n'entre pas dans le parcours.
        self.assertEqual(rows['Trace'].start_utc, datetime(2025, 7, 13, 8, 0))

        tracks = self.listing()
        self.assertEqual(tracks['Current.gpx']['status'], 'imported')
        self.assertEqual(tracks['2025-07-10 09.00.00 Weekly.gpx']['status'], 'imported')
        self.assertEqual(tracks['Ma balade.gpx']['status'], 'new')
        # Le même import une seconde fois : doublons, rien de plus.
        again = self.add([tracks['Current.gpx']['id']])
        self.assertEqual((again['added'], again['duplicates']), (0, 1))

    def test_trimmed_track_stays_imported(self):
        # Raccourcie (début et fin coupés), la trace reste reconnue par sa
        # version complète : ni « nouvelle », ni « plus longue ».
        # Marche en zigzag (une ligne droite simplifiée n'aurait que ses
        # deux bouts, à trois heures l'un de l'autre).
        zigzag = [(lon, lat + (i % 2) * 0.0003, when)
                  for i, (lon, lat, when) in enumerate(walk(utc(2025, 7, 12, 7, 30), 180))]
        self.write('Current/Current.gpx', [zigzag], name='ACTIVE LOG')
        self.add([self.listing()['Current.gpx']['id']])
        row = ParcoursTrack.query.filter_by(parcours_id=self.pid).one()
        start = utc(2025, 7, 12, 8, 0).timestamp()
        response = self.post(f"/api/parcours/{self.pid}/tracks/{row.id}/cut",
                             {'start': start, 'end': start + 3600, 'mode': 'keep'})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.listing()['Current.gpx']['status'], 'imported')
        again = self.add([self.listing()['Current.gpx']['id']])
        self.assertEqual((again['added'], again['replaced'], again['duplicates']), (0, 0, 1))
        self.assertEqual(ParcoursTrack.query.filter_by(parcours_id=self.pid).count(), 1)

    def test_current_track_grown_replaces_the_earlier_import(self):
        self.write('Current/Current.gpx', [walk(utc(2025, 7, 12, 7, 30), 120)], name='ACTIVE LOG')
        self.add([self.listing()['Current.gpx']['id']])
        # Le soir : la même trace en cours, plus longue.
        self.write('Current/Current.gpx', [walk(utc(2025, 7, 12, 7, 30), 400)], name='ACTIVE LOG')
        current = self.listing()['Current.gpx']
        self.assertEqual(current['status'], 'grown')
        report = self.add([current['id']])
        self.assertEqual((report['added'], report['replaced']), (0, 1))
        rows = ParcoursTrack.query.filter_by(parcours_id=self.pid).all()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0].end_utc, datetime(2025, 7, 12, 14, 10))

    def test_large_file_dated_by_its_edges(self):
        # Assez de points pour que début et fin soient lus séparément.
        t0 = utc(2025, 7, 12, 6, 0)
        long_walk = [(6.12 + i * 1e-5, 45.9, t0 + timedelta(seconds=10 * i)) for i in range(5401)]
        path = self.write('Archive/2025-07-12 06.00.00 Day.gpx', [long_walk])
        self.assertGreater(path.stat().st_size, 2 * gps_tracks.PEEK_BYTES)
        span = gps_tracks.time_span(str(path), path.stat().st_size)
        self.assertEqual(span, (t0.timestamp(), utc(2025, 7, 12, 21, 0).timestamp()))

    def test_unknown_ids_and_no_gps(self):
        self.assertEqual(self.post(f"/api/parcours/{self.pid}/gps-tracks", {'ids': []}).status_code, 400)
        report = self.add(['0123456789abcdef'])
        self.assertEqual(report['skipped'], [{'file': '0123456789abcdef', 'reason': 'gone'}])
        with mock.patch.dict(os.environ, {gps_visits.ROOTS_ENV: ''}):
            body = self.get(f"/api/parcours/{self.pid}/gps-tracks").get_json()
        self.assertEqual((body['devices'], body['tracks']), (0, []))
        self.assertEqual(self.get("/api/parcours/999/gps-tracks").status_code, 404)

    def test_window_without_offset_uses_computer_timezone(self):
        parcours = mock.Mock(date_start=datetime(2025, 7, 12).date(), date_end=datetime(2025, 7, 12).date(),
                             utc_offset_minutes=None)
        low, high = gps_tracks.utc_window(parcours)
        self.assertEqual(high - low, 86_400)
        self.assertEqual(low, datetime(2025, 7, 12).timestamp())
