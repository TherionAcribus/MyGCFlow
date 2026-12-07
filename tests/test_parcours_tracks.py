"""Traces GPS des parcours (parcours_tracks.py, routes /api/parcours/<id>/tracks)."""

import io
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

import parcours_tracks
from app import create_app
from extensions import db
from models import ParcoursTrack

HOST = "http://127.0.0.1:51730"


def gpx(segments, name='Balade', ns='http://www.topografix.com/GPX/1/1'):
    """GPX à partir de segments [[(lon, lat, datetime | None), ...], ...]."""
    out = [f'<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="test" xmlns="{ns}">',
           f'<trk><name>{name}</name>']
    for segment in segments:
        out.append('<trkseg>')
        for lon, lat, when in segment:
            time = f'<time>{when.strftime("%Y-%m-%dT%H:%M:%SZ")}</time>' if when else ''
            out.append(f'<trkpt lat="{lat}" lon="{lon}"><ele>450</ele>{time}</trkpt>')
        out.append('</trkseg>')
    out.append('</trk></gpx>')
    return ''.join(out).encode('utf-8')


START = datetime(2025, 7, 12, 8, 0, tzinfo=timezone.utc)


def straight_walk(n=600, step_s=1):
    """Marche en ligne droite, un point par seconde : ~1,4 m/s vers l'est."""
    return [(6.1 + i * 1.8e-5, 45.9, START + timedelta(seconds=i * step_s)) for i in range(n)]


class ParseTests(unittest.TestCase):
    def test_points_with_time_by_segment(self):
        data = gpx([[(6.1, 45.9, START), (6.2, 45.9, None), (6.3, 45.9, START + timedelta(minutes=1))],
                    [(6.4, 45.9, START + timedelta(minutes=5))]])
        name, segments, total = parcours_tracks.parse_gpx(data)
        self.assertEqual(name, 'Balade')
        self.assertEqual(total, 3)
        self.assertEqual([[p[0] for p in s] for s in segments], [[6.1, 6.3], [6.4]])
        self.assertEqual(segments[0][0][2], START.timestamp())

    def test_gpx_1_0_namespace(self):
        _, segments, _ = parcours_tracks.parse_gpx(gpx([[(6.1, 45.9, START)]], ns='http://www.topografix.com/GPX/1/0'))
        self.assertEqual(len(segments), 1)

    def test_refused_files(self):
        for data, reason in [
            (b'pas du xml', 'not_gpx'),
            (b'<?xml version="1.0"?><kml></kml>', 'not_gpx'),
            (gpx([[(6.1, 45.9, None)]]), 'no_time'),
        ]:
            with self.assertRaises(parcours_tracks.InvalidTrack) as ctx:
                parcours_tracks.parse_gpx(data)
            self.assertEqual(ctx.exception.reason, reason)

    def test_waypoints_only_file_is_refused_as_waypoints(self):
        # Un « My Finds » n'a que des waypoints : refus explicite, là où un
        # GPX vide de tout reste un « aucun point horodaté ».
        finds = (b'<?xml version="1.0"?><gpx version="1.0" creator="test">'
                 b'<wpt lat="45.9" lon="6.1"><name>GC12345</name></wpt></gpx>')
        with self.assertRaises(parcours_tracks.InvalidTrack) as ctx:
            parcours_tracks.parse_gpx(finds)
        self.assertEqual(ctx.exception.reason, 'waypoints')
        with self.assertRaises(parcours_tracks.InvalidTrack) as ctx:
            parcours_tracks.parse_gpx(b'<?xml version="1.0"?><gpx version="1.1" creator="test"></gpx>')
        self.assertEqual(ctx.exception.reason, 'no_time')

    def test_track_name_is_not_taken_from_a_waypoint(self):
        # Export Garmin typique : les waypoints précèdent la trace — le nom
        # du premier ne doit pas devenir celui de la trace.
        data = (b'<?xml version="1.0"?><gpx version="1.1" creator="test">'
                b'<wpt lat="45.9" lon="6.1"><time>2025-07-12T07:00:00Z</time><name>GC12345</name></wpt>'
                b'<trk><name>Balade</name><trkseg>'
                b'<trkpt lat="45.9" lon="6.1"><time>2025-07-12T08:00:00Z</time></trkpt>'
                b'</trkseg></trk></gpx>')
        name, _, total = parcours_tracks.parse_gpx(data)
        self.assertEqual(name, 'Balade')
        self.assertEqual(total, 1)

    def test_metadata_name_is_the_fallback(self):
        data = (b'<?xml version="1.0"?><gpx version="1.1" creator="test">'
                b'<metadata><name>Export du 12 juillet</name></metadata>'
                b'<trk><trkseg><trkpt lat="45.9" lon="6.1"><time>2025-07-12T08:00:00Z</time></trkpt></trkseg></trk>'
                b'</gpx>')
        name, _, _ = parcours_tracks.parse_gpx(data)
        self.assertEqual(name, 'Export du 12 juillet')
        # Le nom de la trace prime sur celui des métadonnées.
        named = data.replace(b'<trk>', b'<trk><name>Balade</name>', 1)
        name, _, _ = parcours_tracks.parse_gpx(named)
        self.assertEqual(name, 'Balade')

    def test_a_name_outside_trk_and_metadata_is_not_retained(self):
        # <name> de waypoint, de point de trace ou d'extension : jamais repris.
        data = (b'<?xml version="1.0"?><gpx version="1.1" creator="test">'
                b'<wpt lat="45.9" lon="6.1"><name>GC12345</name></wpt>'
                b'<trk><extensions><name>Dans une extension</name></extensions>'
                b'<trkseg><trkpt lat="45.9" lon="6.1"><time>2025-07-12T08:00:00Z</time>'
                b'<name>Point</name></trkpt></trkseg></trk>'
                b'</gpx>')
        name, segments, total = parcours_tracks.parse_gpx(data)
        self.assertEqual(name, '')
        self.assertEqual(total, 1)

    def test_simplification_keeps_ends_and_corners(self):
        line = [[6.1 + i * 1e-5, 45.9, i] for i in range(1000)]
        self.assertEqual(parcours_tracks.simplify(line), [line[0], line[-1]])
        corner = line[:500] + [[6.105, 45.9 + i * 1e-5, 500 + i] for i in range(1, 500)]
        kept = parcours_tracks.simplify(corner)
        self.assertEqual(len(kept), 3)
        self.assertEqual(kept[1], corner[499])

    def test_simplification_keeps_a_pause_on_a_straight_line(self):
        # Marche vers l'est, arrêt de 10 min au milieu, puis reprise : les
        # points sont alignés, mais l'heure de l'arrêt doit survivre.
        walk = [[6.1 + i * 1e-5, 45.9, i] for i in range(500)]
        pause = [[walk[-1][0], 45.9, 500 + i] for i in range(1, 600)]
        rest = [[walk[-1][0] + i * 1e-5, 45.9, 1099 + i] for i in range(1, 500)]
        kept = parcours_tracks.simplify(walk + pause + rest)
        times = [p[2] for p in kept]
        self.assertIn(499, times)        # début de l'arrêt
        self.assertIn(1099, times)       # reprise
        self.assertLessEqual(len(kept), 6)


class CutTests(unittest.TestCase):
    """Coupes d'une trace (cut_segments) : bornes interpolées, coupe au
    milieu en deux segments, morceaux trop courts écartés."""
    SEG = [[0.0, 0.0, 0], [1.0, 0.0, 100], [2.0, 0.0, 200], [3.0, 0.0, 300]]

    def test_keep_interpolates_both_edges(self):
        self.assertEqual(parcours_tracks.cut_segments([self.SEG], 50, 250, 'keep'),
                         [[[0.5, 0.0, 50], [1.0, 0.0, 100], [2.0, 0.0, 200], [2.5, 0.0, 250]]])

    def test_keep_on_existing_points_adds_nothing(self):
        self.assertEqual(parcours_tracks.cut_segments([self.SEG], 100, 200, 'keep'),
                         [[[1.0, 0.0, 100], [2.0, 0.0, 200]]])

    def test_keep_between_two_points(self):
        # Simplifiée, une ligne droite n'a que ses deux bouts : la coupe
        # tombe entre eux et reste à sa place.
        self.assertEqual(parcours_tracks.cut_segments([[[0.0, 0.0, 0], [4.0, 0.0, 400]]], 100, 300, 'keep'),
                         [[[1.0, 0.0, 100], [3.0, 0.0, 300]]])

    def test_remove_in_the_middle_splits_the_segment(self):
        self.assertEqual(parcours_tracks.cut_segments([self.SEG], 150, 250, 'remove'),
                         [[[0.0, 0.0, 0], [1.0, 0.0, 100], [1.5, 0.0, 150]],
                          [[2.5, 0.0, 250], [3.0, 0.0, 300]]])

    def test_remove_the_start_or_the_end(self):
        self.assertEqual(parcours_tracks.cut_segments([self.SEG], -10, 150, 'remove'),
                         [[[1.5, 0.0, 150], [2.0, 0.0, 200], [3.0, 0.0, 300]]])
        self.assertEqual(parcours_tracks.cut_segments([self.SEG], 250, 999, 'remove'),
                         [[[0.0, 0.0, 0], [1.0, 0.0, 100], [2.0, 0.0, 200], [2.5, 0.0, 250]]])

    def test_a_cut_in_a_recording_gap_invents_no_point(self):
        # GPS éteint la nuit : deux journées d'un seul segment. Couper la
        # première journée ne laisse ni point inventé dans la nuit ni bout
        # de trait vers le lendemain.
        night = [[0.0, 0.0, 0], [1.0, 0.0, 100], [5.0, 0.0, 80_000], [6.0, 0.0, 80_100]]
        self.assertEqual(parcours_tracks.cut_segments([night], 50, 40_000, 'remove'),
                         [[[0.0, 0.0, 0], [0.5, 0.0, 50]], [[5.0, 0.0, 80_000], [6.0, 0.0, 80_100]]])
        self.assertEqual(parcours_tracks.cut_segments([night], 40_000, 90_000, 'keep'),
                         [[[5.0, 0.0, 80_000], [6.0, 0.0, 80_100]]])

    def test_segments_out_of_the_interval_and_empty_result(self):
        other = [[10.0, 0.0, 1000], [11.0, 0.0, 1100]]
        self.assertEqual(parcours_tracks.cut_segments([self.SEG, other], 0, 300, 'keep'), [self.SEG])
        self.assertEqual(parcours_tracks.cut_segments([self.SEG, other], 0, 300, 'remove'), [other])
        self.assertEqual(parcours_tracks.cut_segments([self.SEG], 0, 300, 'remove'), [])
        # Un seul instant gardé : pas un segment.
        self.assertEqual(parcours_tracks.cut_segments([self.SEG], 300, 400, 'keep'), [])


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        self.app = create_app({"SQLALCHEMY_DATABASE_URI":
                               f"sqlite:///{os.path.join(self.tmpdir.name, 'g.db')}"})
        self.ctx = self.app.app_context()
        self.ctx.push()
        self.addCleanup(self._dispose)
        self.client = self.app.test_client()
        self.pid = self.call('POST', '/api/parcours', json={
            'name': 'Vacances', 'date_start': '2025-07-12', 'date_end': '2025-07-13'}).get_json()['parcours']['id']

    def _dispose(self):
        db.session.remove()
        db.engine.dispose()
        self.ctx.pop()

    def call(self, method, url, **kwargs):
        return self.client.open(url, method=method, headers={'Origin': HOST}, base_url=HOST, **kwargs)

    def upload(self, data, name='balade.gpx'):
        return self.call('POST', f'/api/parcours/{self.pid}/tracks',
                         data={'track': (io.BytesIO(data), name)}, content_type='multipart/form-data')

    def test_upload_simplifies_and_serves_the_track_with_the_inputs(self):
        response = self.upload(gpx([straight_walk()]))
        self.assertEqual(response.status_code, 201, response.get_json())
        track = response.get_json()['track']
        self.assertEqual((track['name'], track['sourcePointCount']), ('Balade', 600))
        self.assertLess(track['pointCount'], 10)          # ligne droite : deux points suffisent
        self.assertEqual(track['start'], '2025-07-12T08:00:00+00:00')
        self.assertEqual(track['end'], '2025-07-12T08:09:59+00:00')
        inputs = self.call('GET', f'/api/parcours/{self.pid}/inputs').get_json()
        [served] = inputs['tracks']
        self.assertEqual(served['segments'][0][0], [6.1, 45.9, int(START.timestamp())])

    def test_adjustments_reread_serves_track_points_on_demand(self):
        self.upload(gpx([straight_walk()]))
        light = self.call('GET', f'/api/parcours/{self.pid}/adjustments').get_json()
        self.assertNotIn('tracks', light)
        full = self.call('GET', f'/api/parcours/{self.pid}/adjustments?tracks=1').get_json()
        [track] = full['tracks']
        self.assertTrue(track['segments'])
        self.assertEqual(track['pointCount'], sum(len(s) for s in track['segments']))

    def test_refused_and_deleted(self):
        # Sans heures, un GPX devient un tracé prévu (parcours_planned.py) ;
        # un seul point n'en fait pas un : refusé, « ni trace ni route ».
        response = self.upload(gpx([[(6.1, 45.9, None)]]))
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()['reason'], 'empty')
        self.assertEqual(self.upload(b'nope').get_json()['reason'], 'not_gpx')
        track = self.upload(gpx([straight_walk(10)])).get_json()['track']
        url = f'/api/parcours/{self.pid}/tracks/{track["id"]}'
        self.assertEqual(self.call('DELETE', url).status_code, 200)
        self.assertEqual(self.call('DELETE', url).status_code, 404)

    def test_same_file_twice_is_a_single_track(self):
        # Dédoublonné sur le contenu simplifié, pas sur le nom du fichier :
        # même trace sous un autre nom de fichier → la trace déjà là, sans
        # consommer le plafond une seconde fois.
        first = self.upload(gpx([straight_walk(10)]))
        second = self.upload(gpx([straight_walk(10)]), name='copie.gpx')
        self.assertEqual(first.status_code, 201, first.get_json())
        self.assertEqual(second.status_code, 201, second.get_json())
        self.assertNotIn('duplicate', first.get_json())
        self.assertTrue(second.get_json()['duplicate'])
        self.assertEqual(first.get_json()['track']['id'], second.get_json()['track']['id'])
        self.assertEqual(ParcoursTrack.query.count(), 1)
        # Fichier légèrement différent (une seconde de marche en plus) :
        # une seconde trace, comme avant.
        third = self.upload(gpx([straight_walk(11)]))
        self.assertEqual(third.status_code, 201, third.get_json())
        self.assertNotEqual(third.get_json()['track']['id'], first.get_json()['track']['id'])
        self.assertEqual(ParcoursTrack.query.count(), 2)

    def test_utc_offset_of_the_parcours(self):
        url = f'/api/parcours/{self.pid}'
        self.assertIsNone(self.call('GET', url).get_json()['parcours']['utc_offset_minutes'])
        self.assertEqual(self.call('PATCH', url, json={'utc_offset_minutes': 120}).get_json()['parcours']['utc_offset_minutes'], 120)
        self.assertEqual(self.call('PATCH', url, json={'utc_offset_minutes': 15 * 60}).get_json()['error'], 'utc-offset-invalid')
        self.assertIsNone(self.call('PATCH', url, json={'utc_offset_minutes': None}).get_json()['parcours']['utc_offset_minutes'])

    def test_cut_several_times_then_restore(self):
        track = self.upload(gpx([straight_walk()])).get_json()['track']
        url = f'/api/parcours/{self.pid}/tracks/{track["id"]}'
        t0 = int(START.timestamp())
        # Garder de la 1re à la 9e minute, puis retirer un morceau au milieu.
        kept = self.call('POST', f'{url}/cut', json={'start': t0 + 60, 'end': t0 + 540, 'mode': 'keep'})
        self.assertEqual(kept.status_code, 200, kept.get_json())
        self.assertTrue(kept.get_json()['track']['trimmed'])
        self.assertEqual(kept.get_json()['track']['start'], '2025-07-12T08:01:00+00:00')
        self.assertEqual(kept.get_json()['track']['fullStart'], '2025-07-12T08:00:00+00:00')
        removed = self.call('POST', f'{url}/cut', json={'start': t0 + 200, 'end': t0 + 300, 'mode': 'remove'})
        self.assertEqual(removed.status_code, 200, removed.get_json())
        [served] = self.call('GET', f'/api/parcours/{self.pid}/inputs').get_json()['tracks']
        self.assertEqual(len(served['segments']), 2)
        self.assertEqual([s[0][2] - t0 for s in served['segments']], [60, 300])
        self.assertEqual([s[-1][2] - t0 for s in served['segments']], [200, 540])
        self.assertEqual(served['end'], '2025-07-12T08:09:00+00:00')
        # Suite de coupes en une écriture : garder 08:01 → 08:08, puis
        # retirer 08:01 → 08:02 — le premier segment commence à 08:02.
        ops = self.call('POST', f'{url}/cut', json={'ops': [
            {'start': t0 + 60, 'end': t0 + 480, 'mode': 'keep'},
            {'start': t0 + 60, 'end': t0 + 120, 'mode': 'remove'},
        ]})
        self.assertEqual(ops.status_code, 200, ops.get_json())
        [served] = self.call('GET', f'/api/parcours/{self.pid}/inputs').get_json()['tracks']
        self.assertEqual([(s[0][2] - t0, s[-1][2] - t0) for s in served['segments']], [(120, 200), (300, 480)])
        self.assertEqual(self.call('POST', f'{url}/cut', json={'ops': []}).get_json()['error'], 'track-cut-invalid')
        self.assertEqual(self.call('POST', f'{url}/cut', json={'ops': [
            {'start': t0 + 130, 'end': t0 + 190, 'mode': 'keep'}, {'start': t0, 'end': t0 + 10, 'mode': 'nope'},
        ]}).get_json()['error'], 'track-cut-invalid')
        # Rien n'a bougé après un refus.
        [still] = self.call('GET', f'/api/parcours/{self.pid}/inputs').get_json()['tracks']
        self.assertEqual(still['segments'], served['segments'])
        # Refus : intervalle à l'envers, mode inconnu, plus rien après la coupe.
        self.assertEqual(self.call('POST', f'{url}/cut', json={'start': t0 + 300, 'end': t0 + 100, 'mode': 'keep'}).get_json()['error'], 'track-cut-invalid')
        self.assertEqual(self.call('POST', f'{url}/cut', json={'start': t0, 'end': t0 + 100, 'mode': 'crop'}).get_json()['error'], 'track-cut-invalid')
        self.assertEqual(self.call('POST', f'{url}/cut', json={'start': t0, 'end': t0 + 600, 'mode': 'remove'}).get_json()['error'], 'track-cut-empty')
        # Le même fichier renvoyé : toujours le double de la trace raccourcie.
        again = self.upload(gpx([straight_walk()]))
        self.assertTrue(again.get_json()['duplicate'])
        self.assertEqual(ParcoursTrack.query.count(), 1)
        # Rétablir : la trace complète, plus de trace d'origine gardée.
        restored = self.call('POST', f'{url}/restore')
        self.assertEqual(restored.status_code, 200)
        self.assertFalse(restored.get_json()['track']['trimmed'])
        self.assertEqual(restored.get_json()['track']['start'], track['start'])
        self.assertEqual(restored.get_json()['track']['end'], track['end'])
        self.assertIsNone(db.session.get(ParcoursTrack, track['id']).original_segments)
        self.assertEqual(self.call('POST', f'/api/parcours/{self.pid}/tracks/9999/restore').status_code, 404)

    def test_deleting_the_parcours_deletes_its_tracks(self):
        self.upload(gpx([straight_walk(10)]))
        self.call('DELETE', f'/api/parcours/{self.pid}')
        self.assertEqual(ParcoursTrack.query.count(), 0)


if __name__ == '__main__':
    unittest.main()
