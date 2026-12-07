"""Visites lues sur un GPS Garmin (gps_visits.py) et leur place dans les
entrées d'un parcours (parcours_dataset.py, routes /api/parcours/gps*)."""

import io
import os
import time
import tempfile
import unittest
import zipfile
from datetime import date, datetime
from pathlib import Path
from unittest import mock

import gps_visits
import parcours_dataset
from extensions import db
from models import CacheRef, Geocache, GpsVisit, LogCollection
from tests.test_parcours_api import HOST, _Base

VISITS = (
    'GC1AAAA,2025-07-12T07:14Z,Found it,"TFTC, merci"\r\n'
    'GC1BBBB,2025-07-12T08:02:30Z,Found it,""\r\n'
    'GC1CCCC,2025-07-12T09:40Z,Didn\'t find it,"Pas vu,\r\nrevenir"\r\n'
    'GC1DDDD,2025-07-12T10:05Z,Write note,""\r\n'
    'GC1AAAA,2025-07-12T07:14Z,Found it,"TFTC, merci"\r\n'
)


def utf16(text):
    return b'\xff\xfe' + text.encode('utf-16-le')


def pq_gpx(caches):
    """GPX de PQ minimal : [(code, nom, type, lat, lon)]."""
    out = ['<?xml version="1.0" encoding="utf-8"?>'
           '<gpx xmlns="http://www.topografix.com/GPX/1/0" version="1.0" '
           'xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">']
    for code, name, kind, lat, lon in caches:
        out.append(f'<wpt lat="{lat}" lon="{lon}"><time>2020-01-01T00:00:00Z</time><name>{code}</name>'
                   f'<desc>{name} by Quelqu\'un, {kind} (1.5/2)</desc><type>Geocache|{kind}</type>'
                   f'<groundspeak:cache id="1" available="True" archived="False">'
                   f'<groundspeak:name>{name}</groundspeak:name><groundspeak:type>{kind}</groundspeak:type>'
                   f'<groundspeak:difficulty>1.5</groundspeak:difficulty><groundspeak:terrain>2</groundspeak:terrain>'
                   f'</groundspeak:cache></wpt>')
    out.append('</gpx>')
    return ''.join(out).encode('utf-8')


class ParseTests(unittest.TestCase):
    def test_utf16_field_notes(self):
        visits = gps_visits.parse_visits(utf16(VISITS))
        self.assertEqual([v['code'] for v in visits], ['GC1AAAA', 'GC1BBBB', 'GC1CCCC', 'GC1DDDD'])
        self.assertEqual(visits[0]['at'], datetime(2025, 7, 12, 7, 14))
        self.assertEqual(visits[1]['at'], datetime(2025, 7, 12, 8, 2, 30))
        self.assertEqual([v['category'] for v in visits], ['find', 'find', 'dnf', 'other'])
        self.assertEqual(visits[0]['comment'], 'TFTC, merci')
        self.assertEqual(visits[2]['comment'], 'Pas vu,\r\nrevenir')
        self.assertIsNone(visits[1]['comment'])

    def test_other_encodings(self):
        for data in (VISITS.encode('utf-8'), b'\xef\xbb\xbf' + VISITS.encode('utf-8'),
                     VISITS.encode('utf-16-le'), b'\xfe\xff' + VISITS.encode('utf-16-be')):
            self.assertEqual(len(gps_visits.parse_visits(data)), 4)

    def test_refused_and_empty(self):
        self.assertEqual(gps_visits.parse_visits(b''), [])
        with self.assertRaises(gps_visits.InvalidVisits) as ctx:
            gps_visits.parse_visits(b'<gpx></gpx>\nbonjour,le,monde')
        self.assertEqual(ctx.exception.reason, 'not_visits')
        with self.assertRaises(gps_visits.InvalidVisits) as ctx:
            gps_visits.parse_visits(b'x' * (gps_visits.MAX_VISITS_BYTES + 1))
        self.assertEqual(ctx.exception.reason, 'too_large')
        # Lignes illisibles mêlées à de bonnes : ignorées.
        mixed = utf16('n\'importe quoi\r\nGC1AAAA,2025-07-12T07:14Z,Found it,""\r\nGC1,pas une date,Found it,""\r\n')
        self.assertEqual([v['code'] for v in gps_visits.parse_visits(mixed)], ['GC1AAAA'])

    def test_categories(self):
        self.assertEqual(gps_visits.category_of('Attended'), 'find')
        self.assertEqual(gps_visits.category_of('Webcam Photo Taken'), 'find')
        self.assertEqual(gps_visits.category_of('Didn’t find it'), 'dnf')
        self.assertEqual(gps_visits.category_of('Unattempted'), 'other')


class DeviceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / 'E'
        garmin = self.root / 'Garmin'
        (garmin / 'GPX').mkdir(parents=True)
        (garmin / 'GGZ').mkdir()
        (garmin / 'geocache_visits.txt').write_bytes(utf16(VISITS))
        (garmin / 'GarminDevice.xml').write_text(
            '<?xml version="1.0"?><Device xmlns="http://www.garmin.com/xmlschemas/GarminDevice/v2">'
            '<Model><PartNumber>006-B1</PartNumber><Description>eTrex 30</Description></Model></Device>',
            encoding='utf-8')
        (garmin / 'GPX' / 'pq.gpx').write_bytes(pq_gpx([('GC1BBBB', 'La source', 'Multi-cache', 45.1, 5.1)]))
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w') as archive:
            archive.writestr('data/gc_0.gpx', pq_gpx([('GC1CCCC', 'Le vieux pont', 'Unknown Cache', 45.2, 5.2)]))
        (garmin / 'GGZ' / 'caches.ggz').write_bytes(buffer.getvalue())
        # Volume sans dossier Garmin : ignoré.
        (Path(self.tmp.name) / 'USB').mkdir()
        env = mock.patch.dict(os.environ, {gps_visits.ROOTS_ENV: os.pathsep.join(
            [str(self.root), str(Path(self.tmp.name) / 'USB'), str(Path(self.tmp.name) / 'absent')])})
        env.start()
        self.addCleanup(env.stop)

    def test_find_and_read_device(self):
        devices = gps_visits.find_devices()
        self.assertEqual([(d['id'], d['name']) for d in devices], [(str(self.root), 'eTrex 30')])
        data, device = gps_visits.read_device(str(self.root))
        self.assertEqual(len(gps_visits.parse_visits(data)), 4)
        with self.assertRaises(gps_visits.DeviceNotFound):
            gps_visits.read_device(str(Path(self.tmp.name) / 'USB'))
        with self.assertRaises(gps_visits.DeviceNotFound):
            gps_visits.read_device(os.path.join(str(self.root), 'Garmin'))

    def test_lookup_gpx_and_ggz(self):
        found = gps_visits.lookup_on_devices({'GC1BBBB', 'GC1CCCC', 'GC9ZZZZ'})
        self.assertEqual(set(found), {'GC1BBBB', 'GC1CCCC'})
        self.assertEqual((found['GC1BBBB']['name'], found['GC1BBBB']['type']), ('La source', 'Multi-cache'))
        self.assertEqual((found['GC1BBBB']['difficulty'], found['GC1BBBB']['terrain']), (1.5, 2.0))
        self.assertEqual((found['GC1CCCC']['lat'], found['GC1CCCC']['lon']), (45.2, 5.2))

    def test_lookup_progress_and_stop(self):
        calls = []
        gps_visits.lookup_on_devices({'GC1BBBB', 'GC1CCCC'}, progress=lambda *args: calls.append(args))
        # Un appel avant chaque fichier (le GPX, puis le GGZ et son entrée),
        # puis la fin ; la fraction ne recule jamais.
        files = [(name, index, total) for _f, name, index, total, _found, _needed in calls if name]
        self.assertEqual(files[0], ('pq.gpx', 1, 2))
        self.assertIn(('caches.ggz', 2, 2), files)
        self.assertEqual(calls[-1][0], 1.0)
        self.assertEqual(calls[-1][4:], (2, 2))
        fractions = [call[0] for call in calls]
        self.assertEqual(fractions, sorted(fractions))
        # Arrêt demandé : rien de plus n'est lu, la recherche rend ce qu'elle a.
        self.assertEqual(gps_visits.lookup_on_devices({'GC1BBBB'}, should_stop=lambda: True), {})


class _GpsBase(_Base):
    def visit(self, code, at, log_type='Found it', lat=None, lon=None, name=None):
        db.session.add(GpsVisit(gc_code=code, visited_at=datetime.fromisoformat(at), log_type=log_type,
                                category=gps_visits.category_of(log_type), latitude=lat, longitude=lon,
                                cache_name=name, cache_type='Traditional Cache' if lat is not None else None))

    def stops(self, pid, offset=None):
        if offset is not None:
            self.patch(f"/api/parcours/{pid}", {"utc_offset_minutes": offset})
        body = self.get(f"/api/parcours/{pid}/inputs").get_json()
        return {stop['key']: (day['date'], stop) for day in body['days'] for stop in day['stops']}, body


class DatasetTests(_GpsBase):
    def test_gps_time_on_my_finds_and_gps_only_stops(self):
        pid = self.create()['id']  # 12 → 13 juillet 2025
        self.find('GC1AAAA', '2025-07-12')
        self.find('GC1EEEE', '2025-07-12')
        self.find('GC1OLD', '2024-05-01')  # trouvée ailleurs : jamais d'étape GPS
        self.visit('GC1AAAA', '2025-07-12T07:14:00')
        self.visit('GC1AAAA', '2025-07-20T07:14:00')  # hors plage
        self.visit('GC1BBBB', '2025-07-12T08:02:00', lat=45.1, lon=5.1, name='La source')
        self.visit('GC1BBBB', '2025-07-13T08:00:00', lat=45.1, lon=5.1, name='La source')  # seconde visite
        self.visit('GC1OLD', '2025-07-12T09:00:00', lat=45.3, lon=5.3)
        self.visit('GC1NOPOS', '2025-07-13T10:00:00')  # trouvée, ni My Finds ni position
        self.visit('GC1CCCC', '2025-07-12T09:40:00', "Didn't find it", lat=45.2, lon=5.2)
        self.visit('GC1EEEE', '2025-07-12T11:00:00', "Didn't find it")  # trouvée le même jour : écarté
        self.visit('GC1DDDD', '2025-07-12T10:05:00', 'Write note', lat=45.4, lon=5.4)
        db.session.commit()

        stops, body = self.stops(pid, offset=120)
        self.assertEqual(stops['GC1AAAA'][1]['gpsTime'], '2025-07-12T07:14:00Z')
        self.assertNotIn('gps', stops['GC1AAAA'][1])
        self.assertNotIn('gpsTime', stops['GC1EEEE'][1])
        day, only = stops['GC1BBBB']
        self.assertEqual(day, '2025-07-12')
        self.assertTrue(only['gps'])
        self.assertEqual((only['kind'], only['name'], only['type']), ('find', 'La source', 'Traditional Cache'))
        self.assertEqual((only['lat'], only['lon'], only['gpsTime']), (45.1, 5.1, '2025-07-12T08:02:00Z'))
        self.assertEqual(stops['dnf:gps:GC1CCCC:2025-07-12'][1]['kind'], 'dnf')
        self.assertFalse(any('GC1EEEE' in key and key.startswith('dnf:') for key in stops))
        self.assertNotIn('GC1OLD', stops)
        self.assertNotIn('GC1DDDD', stops)
        self.assertEqual(body['counts']['gps'], 2)
        self.assertEqual(body['counts']['missing_position'], 1)
        self.assertEqual(body['gpsUnplaced'], [{'code': 'GC1NOPOS', 'name': None, 'date': '2025-07-13', 'kind': 'find'}])
        self.assertEqual(body['gpsVisits']['count'], 9)

        # Sans DNF dans le parcours : pas d'étape DNF du GPS.
        self.patch(f"/api/parcours/{pid}", {"include_dnf": False})
        stops, _ = self.stops(pid)
        self.assertFalse(any(key.startswith('dnf:') for key in stops))

    def test_local_day_follows_utc_offset(self):
        pid = self.create()['id']
        # 22 h 30 UTC le 12 = le 13 à l'heure de Paris l'été.
        self.visit('GC1LATE', '2025-07-12T22:30:00', lat=45.0, lon=5.0)
        db.session.commit()
        self.assertEqual(self.stops(pid, offset=120)[0]['GC1LATE'][0], '2025-07-13')
        self.assertEqual(self.stops(pid, offset=-300)[0]['GC1LATE'][0], '2025-07-12')

    def test_position_from_cache_ref_and_manual_place(self):
        pid = self.create()['id']
        collection = LogCollection(uid='default', account_user_id=1, revision=1)
        db.session.add(collection)
        db.session.flush()
        db.session.add(CacheRef(collection_id=collection.id, gc_code='GC1REF', name='Fiche lue',
                                cache_type='Mystery Cache', latitude=44.0, longitude=4.0,
                                corrected_latitude=44.5, corrected_longitude=4.5))
        self.visit('GC1REF', '2025-07-12T08:00:00', lat=46.0, lon=6.0, name='Sur le GPS')
        self.visit('GC1HAND', '2025-07-12T09:00:00', lat=46.0, lon=6.0)
        db.session.commit()
        response = self.post(f"/api/parcours/{pid}/places", {"kind": "cache", "code": "GC1HAND", "name": "À la main",
                                                             "lat": 46.1, "lon": 6.1, "date": "2025-07-12"})
        self.assertEqual(response.status_code, 201, response.get_json())
        stops, _ = self.stops(pid, offset=120)
        ref = stops['GC1REF'][1]
        # Coordonnées corrigées de la fiche > GPS > publiées.
        self.assertEqual((ref['lat'], ref['lon'], ref['posSource'], ref['name']), (44.5, 4.5, 'corrected', 'Fiche lue'))
        self.assertNotIn('GC1HAND', stops)

    def test_finds_extent_includes_gps_finds(self):
        # Retour de vacances : le GPS a des trouvailles après le dernier My
        # Finds importé — le formulaire de création doit les proposer.
        self.find('GC1', '2025-07-01')
        self.visit('GC1BBBB', '2025-08-10T12:00:00')
        self.visit('GC1CCCC', '2025-08-11T12:00:00', "Didn't find it")  # un DNF ne compte pas
        db.session.commit()
        self.assertEqual(self.get('/api/parcours').get_json()['finds'],
                         {'first': '2025-07-01', 'last': '2025-08-10'})

    def test_collect_codes_include_gps_caches(self):
        pid = self.create()['id']
        self.visit('GC1BBBB', '2025-07-12T08:02:00', lat=45.1, lon=5.1)
        self.visit('GC1CCCC', '2025-07-12T09:40:00', "Didn't find it")
        db.session.commit()
        codes = parcours_dataset.collect_codes(db.session, pid)['codes']
        self.assertEqual(codes, ['GC1BBBB', 'GC1CCCC'])


class ApiTests(_GpsBase):
    def wait(self, task_id):
        for _ in range(200):
            body = self.get(f"/tasks/{task_id}?include_result=true").get_json()
            if body["state"] in ("finished", "failed"):
                return body
            time.sleep(0.05)
        self.fail("tâche d'import du GPS jamais terminée")

    def run_import(self, **kwargs):
        """POST d'import (JSON `json` ou multipart `data`) puis attente de la
        tâche : (réponse immédiate, résultat final)."""
        if 'data' in kwargs:
            response = self.client.post('/api/parcours/gps/import', headers={'Origin': HOST}, base_url=HOST,
                                        data=kwargs['data'], content_type='multipart/form-data')
        else:
            response = self.post('/api/parcours/gps/import', kwargs['json'])
        self.assertEqual(response.status_code, 202, response.get_json())
        done = self.wait(response.get_json()['task_id'])
        self.assertEqual(done['state'], 'finished', done)
        return response.get_json(), done['result']

    def setUp(self):
        super().setUp()
        self.gps = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.gps.cleanup)
        garmin = Path(self.gps.name) / 'Garmin'
        (garmin / 'GPX').mkdir(parents=True)
        (garmin / 'geocache_visits.txt').write_bytes(utf16(VISITS))
        (garmin / 'GPX' / 'pq.gpx').write_bytes(pq_gpx([('GC1BBBB', 'La source', 'Multi-cache', 45.1, 5.1)]))
        env = mock.patch.dict(os.environ, {gps_visits.ROOTS_ENV: self.gps.name})
        env.start()
        self.addCleanup(env.stop)

    def test_import_from_device_then_file_then_clear(self):
        status = self.get('/api/parcours/gps').get_json()
        self.assertEqual([d['id'] for d in status['devices']], [self.gps.name])
        self.assertEqual(status['count'], 0)

        started, body = self.run_import(json={'device': self.gps.name})
        self.assertEqual((started['visits'], started['finds'], started['dnf'], started['device']), (4, 2, 1, 'Garmin'))
        report = body['report']
        self.assertEqual((report['visits'], report['added'], report['finds'], report['dnf']), (4, 4, 2, 1))
        # GC1AAAA, GC1CCCC : ni My Finds ni GPX ; GC1BBBB : situé par le GPX.
        self.assertEqual((report['located'], report['unlocated']), (1, 2))
        self.assertEqual(body['count'], 4)
        row = GpsVisit.query.filter_by(gc_code='GC1BBBB').one()
        self.assertEqual((row.cache_name, row.latitude, row.device), ('La source', 45.1, 'Garmin'))

        # Le même fichier envoyé à la main : rien de nouveau.
        _, again = self.run_import(data={'visits': (io.BytesIO(utf16(VISITS)), 'geocache_visits.txt')})
        self.assertEqual(again['report']['added'], 0)
        self.assertFalse(again['report']['stopped'])
        self.assertEqual(again['count'], 4)

        refused = self.client.post('/api/parcours/gps/import', headers={'Origin': HOST}, base_url=HOST,
                                   data={'visits': (io.BytesIO(b'<gpx/>\nabc,def'), 'x.txt')},
                                   content_type='multipart/form-data')
        self.assertEqual(refused.status_code, 400)
        self.assertEqual(refused.get_json()['reason'], 'not_visits')

        missing = self.post('/api/parcours/gps/import', {'device': 'C:\\Windows'})
        self.assertEqual(missing.status_code, 404)

        cleared = self.delete('/api/parcours/gps/visits').get_json()
        self.assertEqual((cleared['removed'], cleared['count']), (4, 0))

    def test_parcours_sees_imported_visits(self):
        pid = self.create()['id']
        self.find('GC1AAAA', '2025-07-12')
        db.session.commit()
        self.run_import(json={'device': self.gps.name})
        stops, body = self.stops(pid, offset=120)
        self.assertEqual(stops['GC1AAAA'][1]['gpsTime'], '2025-07-12T07:14:00Z')
        self.assertTrue(stops['GC1BBBB'][1]['gps'])
        self.assertEqual([u['code'] for u in body['gpsUnplaced']], ['GC1CCCC'])


if __name__ == '__main__':
    unittest.main()
