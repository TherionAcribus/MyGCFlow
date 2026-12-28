"""Itinéraires des parcours (parcours_routing.py, POST /api/parcours/routes).

Aucun appel réseau : `requests.get` / `requests.post` sont remplacés par des
réponses simulées au format OSRM (FOSSGIS) et openrouteservice."""

import hashlib
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest import mock

import requests

import parcours_routing as pr
from app import create_app
from extensions import db
from models import RouteLegCache

HOST = "http://127.0.0.1:51730"
A, B, C = [6.10, 45.90], [6.12, 45.91], [6.14, 45.90]


class FakeResponse:
    def __init__(self, status, body):
        self.status_code = status
        self._body = body

    def json(self):
        if isinstance(self._body, Exception):
            raise self._body
        return self._body


def osrm_ok(points):
    legs = []
    for a, b in zip(points, points[1:]):
        mid = [(a[0] + b[0]) / 2, a[1] + 0.01]
        legs.append({'distance': 1500.0, 'duration': 600.0, 'steps': [
            {'geometry': {'coordinates': [a, mid]}}, {'geometry': {'coordinates': [mid, b]}}]})
    return {'code': 'Ok', 'routes': [{'legs': legs}]}


def ors_ok(points):
    coords, way_points = [], []
    for i, p in enumerate(points):
        if i:
            coords.append([(points[i - 1][0] + p[0]) / 2, p[1] + 0.01])
        way_points.append(len(coords))
        coords.append(p)
    return {'features': [{'geometry': {'coordinates': coords}, 'properties': {
        'way_points': way_points,
        'segments': [{'distance': 2000.0, 'duration': 300.0} for _ in points[1:]]}}]}


def points_of_osrm_url(url):
    raw = url.split('/driving/')[1]
    return [[float(v) for v in pair.split(',')] for pair in raw.split(';')]


class _Db(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        self.app = create_app({"SQLALCHEMY_DATABASE_URI":
                               f"sqlite:///{os.path.join(self.tmpdir.name, 'g.db')}"})
        self.ctx = self.app.app_context()
        self.ctx.push()
        self.addCleanup(self._dispose)
        patcher = mock.patch.dict(pr.MIN_INTERVAL_S, {'fossgis': 0, 'ors': 0})
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = mock.patch.dict(pr.RETRY_DELAY_S, {'fossgis': 0, 'ors': 0})
        patcher.start()
        self.addCleanup(patcher.stop)

    def _dispose(self):
        db.session.remove()
        db.engine.dispose()
        self.ctx.pop()


class ProviderTests(unittest.TestCase):
    def test_leg_key_accepts_an_accented_server_and_keeps_ascii_stable(self):
        """Adresse personnalisée accentuée : plus d'UnicodeEncodeError ;
        les adresses ascii donnent la même clé qu'avant (cache intact)."""
        import parcours_routing as routing
        a, b = (6.1, 45.9), (6.2, 46.0)
        plain = routing.leg_key(a, b, server='https://osrm.example.com')
        import hashlib
        expected = hashlib.sha1('https://osrm.example.com|6.10000,45.90000|6.20000,46.00000'.encode('utf-8')).hexdigest()
        self.assertEqual(plain, expected)
        # L'accentué ne plante plus, et diffère de l'ascii (serveur distinct).
        accented = routing.leg_key(a, b, server='https://itinéraire.example.com')
        self.assertNotEqual(accented, plain)
        self.assertEqual(len(accented), 40)

    def test_osrm_splits_steps_by_leg(self):
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, osrm_ok([A, B, C]))) as get:
            legs = pr.route_osrm('https://routing.example', 'foot', [tuple(A), tuple(B), tuple(C)])
        url = get.call_args.args[0]
        self.assertTrue(url.startswith('https://routing.example/routed-foot/route/v1/driving/6.100000,45.900000;'))
        self.assertIn('MyGCFlow/', get.call_args.kwargs['headers']['User-Agent'])
        self.assertEqual(len(legs), 2)
        path, meters, seconds = legs[0]
        self.assertEqual((path[0], path[-1], len(path)), (A, B, 3))   # jonction des étapes dédoublonnée
        self.assertEqual((meters, seconds), (1500.0, 600.0))

    def test_osrm_failures(self):
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, {'code': 'NoRoute'})):
            self.assertEqual(pr.route_osrm('u', 'car', [A, B, C]), [None, None])
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(429, {})):
            with self.assertRaises(pr.RoutingError) as ctx:
                pr.route_osrm('u', 'car', [A, B])
            self.assertEqual(ctx.exception.code, 'quota')
        with mock.patch.object(pr._session, 'get', side_effect=requests.ConnectionError('hors ligne')):
            with self.assertRaises(pr.RoutingError) as ctx:
                pr.route_osrm('u', 'car', [A, B])
            self.assertEqual(ctx.exception.code, 'unavailable')

    def test_ors_splits_by_way_points(self):
        with mock.patch.object(pr._session, 'post', return_value=FakeResponse(200, ors_ok([A, B, C]))) as post:
            legs = pr.route_ors('https://ors.example', 'clé', 'bike', [A, B, C])
        self.assertEqual(post.call_args.args[0], 'https://ors.example/v2/directions/cycling-regular/geojson')
        self.assertEqual(post.call_args.kwargs['headers']['Authorization'], 'clé')
        self.assertEqual([leg[0][0] for leg in legs], [A, B])
        self.assertEqual([leg[0][-1] for leg in legs], [B, C])
        self.assertEqual(legs[1][1:], (2000.0, 300.0))

    def test_ors_failures(self):
        with self.assertRaises(pr.RoutingError) as ctx:
            pr.route_ors('u', '', 'car', [A, B])
        self.assertEqual(ctx.exception.code, 'key')
        with mock.patch.object(pr._session, 'post', return_value=FakeResponse(403, {})):
            with self.assertRaises(pr.RoutingError) as ctx:
                pr.route_ors('u', 'k', 'car', [A, B])
            self.assertEqual(ctx.exception.code, 'key')
        with mock.patch.object(pr._session, 'post', return_value=FakeResponse(404, {'error': {'code': 2010}})):
            self.assertEqual(pr.route_ors('u', 'k', 'car', [A, B]), [None])

    def test_ors_unroutable_point_is_named(self):
        """Erreur 2010 dont le message nomme le point fautif : levée de
        `_UnroutablePoint` avec le rang du point dans la requête — un
        verdict exploitable sans dichotomie, pas une RoutingError."""
        message = ('Could not find routable point within a radius of 3000.0 meters '
                   'of specified coordinate 1: 6.12 45.91.')
        body = {'error': {'code': 2010, 'message': message}}
        with mock.patch.object(pr._session, 'post', return_value=FakeResponse(404, body)):
            with self.assertRaises(pr._UnroutablePoint) as ctx:
                pr.route_ors('u', 'k', 'car', [A, B, C])
        self.assertEqual(ctx.exception.index, 1)
        self.assertNotIsInstance(ctx.exception, pr.RoutingError)
        # Indice hors bornes ou message étranger : repli sur le verdict
        # « pas de route » sans indice (la dichotomie reprendra).
        for bad in ({'error': {'code': 2010, 'message': 'coordinate 9: x'}},
                    {'error': {'code': 2010, 'message': 'no coordinate named'}},
                    {'error': {'code': 2010}}):
            with mock.patch.object(pr._session, 'post', return_value=FakeResponse(404, bad)):
                self.assertEqual(pr.route_ors('u', 'k', 'car', [A, B, C]), [None, None])

    def test_osrm_allows_u_turns_at_waypoints(self):
        # Le profil voiture d'OSRM interdit le demi-tour aux étapes par
        # défaut : le trajet suivant repartait droit devant puis bouclait.
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, osrm_ok([A, B]))) as get:
            pr.route_osrm('u', 'car', [A, B])
        self.assertEqual(get.call_args.kwargs['params']['continue_straight'], 'false')

    def test_osrm_limits_the_snap_radius(self):
        # Sans limite (défaut du service : illimité), une cache sur une île
        # était rattachée à une route du continent — « calculée » là où
        # openrouteservice dit « pas de route » au-delà du même rayon.
        with mock.patch.object(pr._session, 'get', side_effect=lambda url, **kw:
                        FakeResponse(200, osrm_ok(points_of_osrm_url(url)))) as get:
            pr.route_osrm('u', 'foot', [A, B, C])
            pr.route_osrm('u', 'car', [A, B])
        self.assertEqual(get.call_args_list[0].kwargs['params']['radiuses'], '1000;1000;1000')
        self.assertEqual(get.call_args_list[1].kwargs['params']['radiuses'], '3000;3000')

    def test_osrm_nosegment_names_the_unroutable_point(self):
        """NoSegment dont le message nomme le point hors de tout chemin
        (« ... for coordinate 1 ») : levée de `_UnroutablePoint` avec son
        rang dans la requête — verdict exploitable sans dichotomie, pas
        une RoutingError."""
        body = {'code': 'NoSegment', 'message': 'Could not find a matching segment for coordinate 1'}
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, body)):
            with self.assertRaises(pr._UnroutablePoint) as ctx:
                pr.route_osrm('u', 'car', [A, B, C])
        self.assertEqual(ctx.exception.index, 1)
        self.assertNotIsInstance(ctx.exception, pr.RoutingError)
        # Indice hors bornes ou absent : repli sur le verdict « pas de
        # route » sans indice — la dichotomie reprend.
        for bad in ({'code': 'NoSegment', 'message': 'Could not find a matching segment for coordinate 9'},
                    {'code': 'NoSegment'},
                    {'code': 'NoSegment', 'message': 'Could not find a matching segment for any coordinate.'}):
            with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, bad)):
                self.assertEqual(pr.route_osrm('u', 'car', [A, B, C]), [None, None])

    def test_ors_widens_the_snap_radius(self):
        # Défaut du service : 350 m — une cache à 400 m du premier sentier
        # faisait passer le trajet en ligne droite.
        with mock.patch.object(pr, '_ors_radius_refused', set()), \
                mock.patch.object(pr._session, 'post', side_effect=lambda url, json=None, **kw:
                           FakeResponse(200, ors_ok(json['coordinates']))) as post:
            pr.route_ors('https://ors.example', 'k', 'foot', [A, B, C])
            pr.route_ors('https://ors.example', 'k', 'car', [A, B])
        self.assertEqual(post.call_args_list[0].kwargs['json']['radiuses'], [1000, 1000, 1000])
        self.assertEqual(post.call_args_list[1].kwargs['json']['radiuses'], [3000, 3000])

    def test_ors_radius_refused_falls_back_and_is_remembered(self):
        replies = [FakeResponse(400, {'error': {'code': 2004, 'message': 'radius'}}),
                   FakeResponse(200, ors_ok([A, B])), FakeResponse(200, ors_ok([A, B]))]
        with mock.patch.object(pr, '_ors_radius_refused', set()), \
                mock.patch.object(pr._session, 'post', side_effect=replies) as post:
            legs = pr.route_ors('https://ors.example', 'k', 'foot', [A, B])
            pr.route_ors('https://ors.example', 'k', 'foot', [A, B])
        self.assertEqual(legs[0][0][0], A)
        sent = [call.kwargs['json'] for call in post.call_args_list]
        self.assertIn('radiuses', sent[0])
        self.assertNotIn('radiuses', sent[1])
        self.assertNotIn('radiuses', sent[2])   # retenu : plus de tentative perdue

    def test_ors_hiking_profile(self):
        with mock.patch.object(pr._session, 'post', return_value=FakeResponse(200, ors_ok([A, B]))) as post:
            pr.route_ors('https://ors.example', 'k', 'hike', [A, B])
        self.assertEqual(post.call_args.args[0], 'https://ors.example/v2/directions/foot-hiking/geojson')


class CacheTests(_Db):
    CONFIG = {'provider': 'fossgis', 'fossgis_url': 'https://routing.example'}

    def fake_get(self, url, **kwargs):
        return FakeResponse(200, osrm_ok(points_of_osrm_url(url)))

    def test_cache_hit_force_and_chunks(self):
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get) as get:
            first = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B, C])
            self.assertEqual((first['requested'], get.call_count), (1, 1))
            self.assertEqual([leg['cached'] for leg in first['legs']], [False, False])
            again = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B, C])
            self.assertEqual((again['requested'], get.call_count), (0, 1))
            self.assertEqual([leg['cached'] for leg in again['legs']], [True, True])
            self.assertEqual(again['legs'][0]['durationS'], 600.0)
            # Autre profil : autre itinéraire.
            pr.route_legs(db.session, self.CONFIG, 'car', [A, B])
            self.assertEqual(get.call_count, 2)
            forced = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B], force=True)
            self.assertEqual(forced['requested'], 1)
            # 60 points : deux requêtes (50 points au plus chacune).
            many = [[6.0 + i * 0.001, 45.0] for i in range(60)]
            result = pr.route_legs(db.session, self.CONFIG, 'foot', many)
            self.assertEqual(result['requested'], 2)
            self.assertTrue(all(leg and leg['path'] for leg in result['legs']))
        self.assertEqual(RouteLegCache.query.filter_by(profile='foot').count(), 2 + 59)

    def test_cache_only_never_calls_the_provider(self):
        # Survol 3D : relit les trajets déjà calculés, laisse les autres à None.
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get) as get:
            pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
            self.assertEqual(get.call_count, 1)
            result = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B, C], cache_only=True)
            self.assertEqual(get.call_count, 1)
            self.assertEqual(result['requested'], 0)
            self.assertTrue(result['legs'][0]['cached'] and result['legs'][0]['path'])
            self.assertIsNone(result['legs'][1])
            # Même avec force : le cache seul fait foi.
            forced = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B], force=True, cache_only=True)
            self.assertEqual((forced['requested'], get.call_count), (0, 1))
            self.assertTrue(forced['legs'][0]['cached'])

    def test_unroutable_legs_are_cached_without_geometry(self):
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, {'code': 'NoRoute'})) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'car', [A, B])
            self.assertEqual(result['legs'], [{'path': None, 'cached': False}])
            pr.route_legs(db.session, self.CONFIG, 'car', [A, B])
            self.assertEqual(get.call_count, 1)

    def test_noroute_is_isolated_to_the_failing_leg(self):
        """« Pas de route » sur une suite de plusieurs trajets : la requête
        est re-découpée et seul le trajet coupable est gardé sans géométrie
        (les voisins gardent leur itinéraire)."""
        d = [6.16, 45.92]

        def fake_get(url, **kwargs):
            pts = points_of_osrm_url(url)
            # Le détroit B → C n'a pas de route ; le reste est routable.
            if any(a == B and b == C for a, b in zip(pts, pts[1:])):
                return FakeResponse(200, {'code': 'NoRoute'})
            return FakeResponse(200, osrm_ok(pts))

        with mock.patch.object(pr._session, 'get', side_effect=fake_get) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'car', [A, B, C, d])
            self.assertEqual([leg['path'] is not None for leg in result['legs']],
                             [True, False, True])
            self.assertEqual(result['requested'], get.call_count)
            # Requête entière, moitié fautive, puis les deux trajets isolés.
            self.assertEqual(get.call_count, 5)
            pr.route_legs(db.session, self.CONFIG, 'car', [A, B, C, d])
            self.assertEqual(get.call_count, 5)
        self.assertEqual(RouteLegCache.query.filter(
            RouteLegCache.profile == 'car', RouteLegCache.geometry.is_(None)).count(), 1)

    def test_degenerate_single_point_leg_is_a_valid_zero_length_route(self):
        """Deux étapes qui se rattachent au même point du chemin (caches
        proches d'un même côté de rue) : le service répond Ok avec un
        chemin qui se réduit à ce point — un trajet valide de longueur
        nulle sur le réseau, entièrement marché hors chemin, pas un
        verdict « pas de route » (vérifié contre FOSSGIS, 2026-12 :
        distance 0, géométrie confondue)."""
        d = [6.16, 45.92]
        snap = [6.11, 45.905]

        def fake_get(url, **kwargs):
            pts = points_of_osrm_url(url)
            legs = []
            for a, b in zip(pts, pts[1:]):
                if a == A and b == B:
                    # Trajet dégénéré : deux fois le même point de
                    # rattachement, dédoublonné en un seul par _join_steps.
                    legs.append({'distance': 0.0, 'duration': 0.1, 'steps': [
                        {'geometry': {'coordinates': [snap, snap]}}]})
                else:
                    mid = [(a[0] + b[0]) / 2, a[1] + 0.01]
                    legs.append({'distance': 1500.0, 'duration': 600.0, 'steps': [
                        {'geometry': {'coordinates': [a, mid]}}, {'geometry': {'coordinates': [mid, b]}}]})
            return FakeResponse(200, {'code': 'Ok', 'routes': [{'legs': legs}]})

        with mock.patch.object(pr._session, 'get', side_effect=fake_get):
            result = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B, C])
        legs = result['legs']
        # Pas de « pas de route » : le trajet dégénéré est un chemin valide
        # d'un point, de distance nulle — les autres sont ordinaires.
        self.assertTrue(all(leg and leg['path'] for leg in legs))
        self.assertEqual((legs[0]['path'], legs[0]['distanceM']), ([snap], 0.0))
        # Et il est gardé comme itinéraire trouvé, pas comme verdict nul.
        row = RouteLegCache.query.filter_by(
            provider='fossgis', profile='foot',
            leg_key=pr.leg_key(A, B, self.CONFIG['fossgis_url'])).one()
        self.assertIsNotNone(row.geometry)
        self.assertEqual(json.loads(row.geometry), [snap])

        # Chez openrouteservice aussi : way_points confondus (A et B se
        # rattachent au même point, indice 0 de la géométrie) → la tranche
        # du tronçon n'a qu'un point, sans être un « pas de route ».
        config = {'provider': 'ors', 'ors_url': 'https://ors.example', 'ors_key': 'k'}
        body = {'features': [{'geometry': {'coordinates': [snap, [6.13, 45.91], C]}, 'properties': {
            'way_points': [0, 0, 2],
            'segments': [{'distance': 0.0, 'duration': 0.1},
                         {'distance': 2000.0, 'duration': 300.0}]}}]}
        with mock.patch.object(pr._session, 'post', return_value=FakeResponse(200, body)):
            result = pr.route_legs(db.session, config, 'car', [A, B, C])
        self.assertTrue(all(leg and leg['path'] for leg in result['legs']))
        self.assertEqual((result['legs'][0]['path'], result['legs'][0]['distanceM']), ([snap], 0.0))

    def test_nosegment_is_isolated_to_legs_touching_the_point(self):
        """Un point hors du réseau (NoSegment) condamne les deux trajets
        qui le touchent, pas les autres."""
        d = [6.16, 45.92]

        def fake_get(url, **kwargs):
            pts = points_of_osrm_url(url)
            if B in pts:
                return FakeResponse(200, {'code': 'NoSegment'})
            return FakeResponse(200, osrm_ok(pts))

        with mock.patch.object(pr._session, 'get', side_effect=fake_get) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'car', [A, B, C, d])
            self.assertEqual([leg['path'] is not None for leg in result['legs']],
                             [False, False, True])

    def test_osrm_named_unroutable_point_skips_the_bisection(self):
        """Le message NoSegment nomme le point hors réseau : les deux
        trajets qui le touchent sont directement sans route et seules les
        sous-suites de part et d'autre sont redemandées — pas de
        dichotomie, comme l'erreur 2010 d'openrouteservice. Ici B dans
        [A, B, C, d] : la requête initiale nomme B, la chaîne gauche [A]
        n'a qu'un point (jamais redemandée) et la droite [C, d] est
        routée — 2 appels."""
        d = [6.16, 45.92]

        def fake_get(url, **kwargs):
            pts = points_of_osrm_url(url)
            for i, point in enumerate(pts):
                if point == list(B):
                    return FakeResponse(200, {'code': 'NoSegment',
                        'message': f'Could not find a matching segment for coordinate {i}'})
            return FakeResponse(200, osrm_ok(pts))

        with mock.patch.object(pr._session, 'get', side_effect=fake_get) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'car', [A, B, C, d])
            self.assertEqual([leg['path'] is not None for leg in result['legs']],
                             [False, False, True])
            self.assertEqual(get.call_count, 2)
            # Le verdict est gardé : tout est relu sans nouvel appel.
            pr.route_legs(db.session, self.CONFIG, 'car', [A, B, C, d])
            self.assertEqual(get.call_count, 2)

    def test_ors_noroute_is_isolated(self):
        """Même isolation chez openrouteservice (erreur 2009/2010)."""
        config = {'provider': 'ors', 'ors_url': 'https://ors.example', 'ors_key': 'k'}
        d = [6.16, 45.92]

        def fake_post(url, json=None, **kwargs):
            if B in json['coordinates']:
                return FakeResponse(404, {'error': {'code': 2010}})
            return FakeResponse(200, ors_ok(json['coordinates']))

        with mock.patch.object(pr._session, 'post', side_effect=fake_post):
            result = pr.route_legs(db.session, config, 'car', [A, B, C, d])
            self.assertEqual([leg['path'] is not None for leg in result['legs']],
                             [False, False, True])

    def ors_naming_fake(self, *bad_points):
        """Réponses openrouteservice simulées : erreur 2010 nommant le
        premier point de la requête parmi `bad_points`. L'indice du message
        est recalculé dans les coordonnées DE LA REQUÊTE — les sous-suites
        redemandées par le découpage le décalent."""
        bad = [list(p) for p in bad_points]

        def fake_post(url, json=None, **kwargs):
            coords = [list(p) for p in json['coordinates']]
            for i, point in enumerate(coords):
                if point in bad:
                    return FakeResponse(404, {'error': {'code': 2010, 'message':
                        'Could not find routable point within a radius of 3000.0 meters '
                        f'of specified coordinate {i}: {point[0]} {point[1]}.'}})
            return FakeResponse(200, ors_ok(json['coordinates']))
        return fake_post

    def test_ors_named_unroutable_point_skips_the_bisection(self):
        """Le message de l'erreur 2010 nomme le point fautif : les deux
        trajets qui le touchent sont directement sans route et seules les
        sous-suites de part et d'autre sont redemandées — pas de
        dichotomie. Ici B est inroutable dans [A, B, C, d] : la requête
        initiale nomme B, la chaîne gauche [A] n'a qu'un point (jamais
        redemandée) et la chaîne droite [C, d] est routée — 2 appels au
        lieu des 5 de la dichotomie."""
        config = {'provider': 'ors', 'ors_url': 'https://ors.example', 'ors_key': 'k'}
        d = [6.16, 45.92]
        with mock.patch.object(pr._session, 'post', side_effect=self.ors_naming_fake(B)) as post:
            result = pr.route_legs(db.session, config, 'car', [A, B, C, d])
            self.assertEqual([leg['path'] is not None for leg in result['legs']],
                             [False, False, True])
            self.assertEqual(post.call_count, 2)
            self.assertEqual(result['requested'], post.call_count)
            # Le verdict est gardé : un second calcul ne rappelle pas le
            # fournisseur.
            pr.route_legs(db.session, config, 'car', [A, B, C, d])
            self.assertEqual(post.call_count, 2)
        self.assertEqual(RouteLegCache.query.filter(
            RouteLegCache.profile == 'car', RouteLegCache.geometry.is_(None)).count(), 2)

    def test_ors_named_middle_point_resolves_both_sides(self):
        """Point inroutable au milieu d'une chaîne de 5 points : la requête
        initiale le nomme, puis la chaîne gauche et la chaîne droite sont
        redemandées une fois chacune — 3 appels exactement."""
        config = {'provider': 'ors', 'ors_url': 'https://ors.example', 'ors_key': 'k'}
        d, e = [6.16, 45.92], [6.18, 45.91]
        with mock.patch.object(pr._session, 'post', side_effect=self.ors_naming_fake(C)) as post:
            result = pr.route_legs(db.session, config, 'car', [A, B, C, d, e])
            self.assertEqual([leg['path'] is not None for leg in result['legs']],
                             [True, False, False, True])
            self.assertEqual(post.call_count, 3)
            self.assertEqual(result['requested'], 3)

    def test_ors_two_named_unroutable_points_recurse(self):
        """Deux points inroutables (indices 1 et 3) : le premier nommé
        déclenche le découpage, et la sous-suite redemandée nomme le second
        — la récursion aboutit sans dichotomie. 3 appels : la requête
        initiale nomme B, la chaîne droite [C, d, e, f] nomme d, et la
        sous-suite [e, f] — seul trajet ne touchant aucun des deux points —
        est routée. Les chaînes d'un seul point ne sont jamais redemandées."""
        config = {'provider': 'ors', 'ors_url': 'https://ors.example', 'ors_key': 'k'}
        d, e, f = [6.16, 45.92], [6.18, 45.91], [6.20, 45.92]
        with mock.patch.object(pr._session, 'post', side_effect=self.ors_naming_fake(B, d)) as post:
            result = pr.route_legs(db.session, config, 'car', [A, B, C, d, e, f])
            self.assertEqual([leg['path'] is not None for leg in result['legs']],
                             [False, False, False, False, True])
            self.assertEqual(post.call_count, 3)
            self.assertEqual(result['requested'], 3)

    def test_ors_named_unroutable_point_on_a_single_leg(self):
        """Trajet unique : le point nommé suffit au verdict « pas de
        route », sans aucun appel de plus — la chaîne n'a pas de
        sous-suite redemandable."""
        config = {'provider': 'ors', 'ors_url': 'https://ors.example', 'ors_key': 'k'}
        with mock.patch.object(pr._session, 'post', side_effect=self.ors_naming_fake(A)) as post:
            result = pr.route_legs(db.session, config, 'car', [A, B])
            self.assertEqual(result['legs'], [{'path': None, 'cached': False}])
            self.assertEqual((post.call_count, result['requested']), (1, 1))

    def test_ors_unexploitable_2010_message_falls_back_to_bisection(self):
        """2010 sans indice exploitable (ici hors bornes : « coordinate 9 »
        sur des requêtes de 4 points au plus) : repli sur la dichotomie —
        l'isolement du point fautif coûte les mêmes 5 appels qu'un « pas
        de route » sans message."""
        config = {'provider': 'ors', 'ors_url': 'https://ors.example', 'ors_key': 'k'}
        d = [6.16, 45.92]

        def fake_post(url, json=None, **kwargs):
            coords = [list(p) for p in json['coordinates']]
            if list(B) in coords:
                return FakeResponse(404, {'error': {'code': 2010, 'message':
                    'Could not find routable point within a radius of 3000.0 meters '
                    'of specified coordinate 9: 6.12 45.91.'}})
            return FakeResponse(200, ors_ok(json['coordinates']))

        with mock.patch.object(pr._session, 'post', side_effect=fake_post) as post:
            result = pr.route_legs(db.session, config, 'car', [A, B, C, d])
            self.assertEqual([leg['path'] is not None for leg in result['legs']],
                             [False, False, True])
            self.assertEqual(post.call_count, 5)
            self.assertEqual(result['requested'], 5)

    def test_hiking_preference_routes_foot_legs_on_trails(self):
        """`foot_profile: hiking` : trajets à pied en foot-hiking chez
        openrouteservice, gardés à part des trajets foot-walking ; sans
        effet sur FOSSGIS (un seul profil piéton)."""
        ors = {'provider': 'ors', 'ors_url': 'https://ors.example', 'ors_key': 'k'}
        with mock.patch.object(pr._session, 'post', side_effect=lambda url, json=None, **kw:
                        FakeResponse(200, ors_ok(json['coordinates']))) as post:
            pr.route_legs(db.session, ors, 'foot', [A, B])
            pr.route_legs(db.session, {**ors, 'foot_profile': 'hiking'}, 'foot', [A, B])
            pr.route_legs(db.session, {**ors, 'foot_profile': 'hiking'}, 'car', [A, B])
        self.assertEqual([call.args[0].split('/')[-2] for call in post.call_args_list],
                         ['foot-walking', 'foot-hiking', 'driving-car'])
        self.assertEqual(sorted(row.profile for row in RouteLegCache.query.all()), ['car', 'foot', 'hike'])
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get) as get:
            pr.route_legs(db.session, {**self.CONFIG, 'foot_profile': 'hiking'}, 'foot', [A, C])
        self.assertIn('/routed-foot/', get.call_args.args[0])

    def test_provider_failure_leaves_legs_uncomputed(self):
        with mock.patch.object(pr._session, 'get', side_effect=requests.Timeout('lent')) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
        self.assertEqual((result['legs'], result['error']), ([None], 'unavailable'))
        self.assertEqual(get.call_count, 2)   # retentative unique sur « unavailable »
        self.assertEqual(RouteLegCache.query.count(), 0)

    def test_unavailable_is_retried_once(self):
        """Erreur réseau passagère : la retentative espacée suffit."""
        responses = [requests.ConnectionError('coupure'), FakeResponse(200, osrm_ok([A, B]))]
        with mock.patch.object(pr._session, 'get', side_effect=responses) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
        self.assertIsNone(result['error'])
        self.assertEqual(get.call_count, 2)
        self.assertEqual(len(result['legs'][0]['path']), 3)

    def test_persistent_unavailable_fails_after_one_retry(self):
        """Panne durable : échec « unavailable » après deux tentatives,
        sans boucle."""
        with mock.patch.object(pr._session, 'get', side_effect=requests.ConnectionError('hors ligne')) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
        self.assertEqual((result['legs'], result['error']), ([None], 'unavailable'))
        self.assertEqual(get.call_count, 2)
        self.assertEqual(RouteLegCache.query.count(), 0)

    def test_retry_is_counted_in_the_throttle(self):
        """La retentative après une erreur « indisponible » est comptée au
        débit : l'appel suivant respecte l'intervalle minimal DEPUIS ELLE,
        pas depuis le premier essai — sans quoi il partait moins d'une
        seconde après elle, contre la règle du fournisseur. Horloge
        virtuelle (monotonic et sleep simulés) : déroulé déterministe et
        instantané. Scénario : premier essai en panne instantanée,
        retentative à +2 s qui réussit en 100 ms, puis un autre trajet —
        il doit partir 1,05 s après la retentative, pas 0,1 s."""

        class Clock:
            def __init__(self):
                self.now = 1000.0

            def monotonic(self):
                return self.now

            def sleep(self, seconds):
                self.now += seconds

        clock = Clock()
        fires = []

        def fake_get(url, **kwargs):
            fires.append(clock.now)
            if len(fires) == 1:
                raise requests.ConnectionError('coupure')   # premier essai : panne instantanée
            clock.now += 0.1                              # les réponses prennent 100 ms
            return FakeResponse(200, osrm_ok(points_of_osrm_url(url)))

        with mock.patch.dict(pr.MIN_INTERVAL_S, {'fossgis': 1.05}),                 mock.patch.dict(pr.RETRY_DELAY_S, {'fossgis': 2.0}),                 mock.patch.dict(pr._last_call, {}, clear=True),                 mock.patch.object(pr.time, 'monotonic', clock.monotonic),                 mock.patch.object(pr.time, 'sleep', clock.sleep),                 mock.patch.object(pr._session, 'get', side_effect=fake_get):
            pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
            pr.route_legs(db.session, self.CONFIG, 'foot', [B, C])   # autre trajet : nouvel appel
        # fires : premier essai, retentative, premier appel du second trajet.
        self.assertEqual(len(fires), 3)
        self.assertAlmostEqual(fires[2] - fires[1], 1.05, places=6)

    def test_quota_is_never_retried(self):
        """Quota : insister ne changerait rien — un seul appel."""
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(429, {})) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
        self.assertEqual((result['legs'], result['error']), ([None], 'quota'))
        self.assertEqual(get.call_count, 1)

    def test_recent_noroute_verdict_is_kept(self):
        """Un verdict « pas de route » récent n'est pas redemandé."""
        db.session.add(RouteLegCache(
            provider='fossgis', profile='car', leg_key=pr.leg_key(A, B, self.CONFIG['fossgis_url']),
            geometry=None, fetched_at=datetime.now() - timedelta(days=5)))
        db.session.commit()
        with mock.patch.object(pr._session, 'get') as get:
            result = pr.route_legs(db.session, self.CONFIG, 'car', [A, B])
        get.assert_not_called()
        self.assertEqual(result['legs'], [{'path': None, 'cached': True}])

    def test_stale_noroute_verdict_is_rechecked(self):
        """Un verdict « pas de route » plus vieux que NO_ROUTE_TTL_DAYS (ou
        sans fetched_at) est redemandé : la ligne est alors réécrite —
        itinéraire trouvé, ou fetched_at simplement rafraîchi."""
        stale_date = datetime.now() - timedelta(days=pr.NO_ROUTE_TTL_DAYS + 1)
        db.session.add(RouteLegCache(
            provider='fossgis', profile='car', leg_key=pr.leg_key(A, B, self.CONFIG['fossgis_url']),
            geometry=None, fetched_at=stale_date))
        db.session.commit()
        # Le fournisseur a maintenant une route : la ligne est mise à jour.
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'car', [A, B])
        self.assertEqual(get.call_count, 1)
        self.assertEqual(result['legs'][0]['cached'], False)
        row = RouteLegCache.query.filter_by(leg_key=pr.leg_key(A, B, self.CONFIG['fossgis_url'])).one()
        self.assertIsNotNone(row.geometry)
        self.assertGreater(row.fetched_at, stale_date)
        # Encore « pas de route » : géométrie toujours nulle, mais le
        # verdict est repoussé d'autant.
        db.session.add(RouteLegCache(
            provider='fossgis', profile='car', leg_key=pr.leg_key(B, C, self.CONFIG['fossgis_url']),
            geometry=None, fetched_at=stale_date))
        db.session.commit()
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, {'code': 'NoRoute'})) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'car', [B, C])
        self.assertEqual(get.call_count, 1)
        self.assertEqual(result['legs'], [{'path': None, 'cached': False}])
        row = RouteLegCache.query.filter_by(leg_key=pr.leg_key(B, C, self.CONFIG['fossgis_url'])).one()
        self.assertIsNone(row.geometry)
        self.assertGreater(row.fetched_at, stale_date)
        # fetched_at NULL (vieille ligne) : vaut périmé, donc redemandé.
        d = [6.16, 45.92]
        db.session.add(RouteLegCache(
            provider='fossgis', profile='car', leg_key=pr.leg_key(C, d, self.CONFIG['fossgis_url']),
            geometry=None, fetched_at=None))
        db.session.commit()
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'car', [C, d])
        self.assertEqual(get.call_count, 1)

    def test_fully_unroutable_suite_is_bounded_by_the_call_budget(self):
        """Toute une suite sans route (île sans voirie) : la bissection
        complète coûterait ~2 appels par trajet, temporisés, dans une seule
        requête HTTP. Le budget la borne ; les trajets non tranchés restent
        non calculés et non gardés — chaque calcul en résout de nouveaux."""
        points = [[6.0 + i * 0.01, 45.0] for i in range(30)]   # 29 trajets
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, {'code': 'NoRoute'})) as get,                 mock.patch.object(pr, 'MAX_CALLS_PER_REQUEST', 9):
            result = pr.route_legs(db.session, self.CONFIG, 'car', points)
            self.assertEqual((result['requested'], get.call_count), (9, 9))
            self.assertTrue(result['truncated'])
            unresolved = sum(1 for leg in result['legs'] if leg is None)
            self.assertGreater(unresolved, 0)
            # Les tranchés, eux, sont des verdicts gardés — pas les autres.
            cached = RouteLegCache.query.filter_by(profile='car').count()
            self.assertEqual(cached, 29 - unresolved)
            # Les calculs suivants reprennent où ils en étaient : tout est
            # tranché et gardé en quelques passages, jamais au prix d'une
            # longue requête.
            for _ in range(30):
                again = pr.route_legs(db.session, self.CONFIG, 'car', points)
                self.assertLessEqual(again['requested'], 9)
                if not again['truncated']:
                    break
            self.assertFalse(again['truncated'])
            self.assertEqual([leg['path'] for leg in again['legs']], [None] * 29)
            self.assertEqual(RouteLegCache.query.filter_by(profile='car').count(), 29)

    def test_zero_deadline_makes_no_provider_call(self):
        """Deadline déjà passée : aucun appel, rien n'est gardé, et la
        réponse est tronquée pour que le prochain calcul reprenne la suite."""
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get) as get, \
                mock.patch.object(pr, 'MAX_REQUEST_DURATION_S', 0):
            result = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B, C])
        self.assertEqual((result['requested'], get.call_count), (0, 0))
        self.assertEqual(result['legs'], [None, None])
        self.assertTrue(result['truncated'])
        self.assertEqual(RouteLegCache.query.count(), 0)

    def test_deadline_stops_later_runs_and_keeps_partial_cache(self):
        """Deadline atteinte entre deux requêtes de la même suite : les
        trajets déjà résolus restent gardés et ne sont pas redemandés."""
        points = [[6.0 + i * 0.001, 45.0] for i in range(60)]   # deux requêtes
        now = [0.0]

        def slow_get(url, **kwargs):
            now[0] += 2.0   # chaque réponse fait franchir la deadline
            return FakeResponse(200, osrm_ok(points_of_osrm_url(url)))

        with mock.patch.object(pr._session, 'get', side_effect=slow_get) as get, \
                mock.patch('time.monotonic', side_effect=lambda: now[0]), \
                mock.patch.object(pr, '_last_call', {}), \
                mock.patch.object(pr, 'MAX_REQUEST_DURATION_S', 1.0):
            first = pr.route_legs(db.session, self.CONFIG, 'car', points)
            self.assertEqual((first['requested'], get.call_count), (1, 1))
            self.assertTrue(first['truncated'])
            self.assertTrue(all(leg and leg['path'] for leg in first['legs'][:49]))
            self.assertEqual(first['legs'][49:], [None] * 10)
            self.assertEqual(RouteLegCache.query.filter_by(profile='car').count(), 49)
            # Le calcul suivant ne redemande que la seconde requête : les
            # trajets déjà résolus avant la deadline viennent du cache.
            now[0] = 0.0
            second = pr.route_legs(db.session, self.CONFIG, 'car', points)
            self.assertEqual((second['requested'], get.call_count), (1, 2))
            self.assertTrue(all(leg and leg['path'] for leg in second['legs']))
        self.assertEqual(RouteLegCache.query.filter_by(profile='car').count(), 59)

    def test_bisection_error_keeps_partial_verdicts_and_stops_at_once(self):
        """Erreur du fournisseur au milieu d'une dichotomie : les verdicts
        déjà tranchés sont gardés, les trajets non tranchés ne le sont pas,
        et plus aucun appel n'est tenté dans la requête."""
        d = [6.16, 45.92]
        calls = []

        def fake_get(url, **kwargs):
            pts = points_of_osrm_url(url)
            calls.append(pts)
            # Requête entière, moitié gauche, premier trajet isolé : pas de
            # route. Le second trajet isolé tombe en panne de quota ; sans
            # fail-fast, la moitié droite serait demandée en cinquième appel.
            if len(calls) == 4:
                return FakeResponse(429, {})
            return FakeResponse(200, {'code': 'NoRoute'})

        with mock.patch.object(pr._session, 'get', side_effect=fake_get) as get:
            result = pr.route_legs(db.session, self.CONFIG, 'car', [A, B, C, d])
        self.assertEqual(get.call_count, 4)
        self.assertEqual(result['error'], 'quota')
        self.assertEqual(result['legs'][0], {'path': None, 'cached': False})
        self.assertEqual(result['legs'][1:], [None, None])
        self.assertEqual(RouteLegCache.query.filter_by(profile='car').count(), 1)

        # En relançant, le verdict A → B vient du cache : il n'est dans
        # aucune des suites redemandées au fournisseur.
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(429, {})) as retried_get:
            again = pr.route_legs(db.session, self.CONFIG, 'car', [A, B, C, d])
        self.assertEqual(again['error'], 'quota')
        self.assertGreater(retried_get.call_count, 0)
        for call in retried_get.call_args_list:
            pts = points_of_osrm_url(call.args[0])
            self.assertFalse(any(a == A and b == B for a, b in zip(pts, pts[1:])))

    def test_server_url_is_part_of_cache_key(self):
        """Changer l'adresse du serveur FOSSGIS change l'empreinte du cache :
        les itinéraires de l'ancien serveur ne sont pas resservis, mais restent
        retrouvés si l'adresse revient. La barre finale n'y change rien."""
        one = {'provider': 'fossgis', 'fossgis_url': 'https://routing-one.example/'}
        two = {'provider': 'fossgis', 'fossgis_url': 'https://routing-two.example'}
        raw = 'https://routing-one.example|6.10000,45.90000|6.12000,45.91000'
        self.assertEqual(pr.leg_key(A, B, 'https://routing-one.example'),
                         hashlib.sha1(raw.encode('ascii')).hexdigest())
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get) as get:
            first = pr.route_legs(db.session, one, 'foot', [A, B])
            self.assertEqual((first['requested'], get.call_count), (1, 1))
            second = pr.route_legs(db.session, two, 'foot', [A, B])
            self.assertEqual((second['requested'], get.call_count), (1, 2))
            rows = RouteLegCache.query.filter_by(profile='foot').all()
            self.assertEqual(len(rows), 2)
            self.assertEqual({row.leg_key for row in rows}, {
                pr.leg_key(A, B, 'https://routing-one.example'),
                pr.leg_key(A, B, 'https://routing-two.example')})
            self.assertTrue(all(len(row.leg_key) == 40 for row in rows))
            again = pr.route_legs(db.session, {**one, 'fossgis_url': one['fossgis_url'].rstrip('/')},
                                  'foot', [A, B])
            self.assertEqual((again['requested'], get.call_count), (0, 2))
            self.assertTrue(again['legs'][0]['cached'])

    def test_concurrent_computation_of_the_same_leg_uses_one_row(self):
        """Deux calculs simultanés du même trajet (deux onglets) : les deux
        passent la lecture du cache avant que le premier n'écrive (barrière
        dans la réponse du fournisseur). Sans le verrou de la section
        d'écriture, les deux inséreraient la même ligne — violation
        d'unicité. Avec lui, le second met à jour la ligne du premier."""
        import threading
        barrier = threading.Barrier(2, timeout=30)

        def fake_get(url, **kwargs):
            barrier.wait()
            return FakeResponse(200, osrm_ok(points_of_osrm_url(url)))

        errors, results = [], []

        def work():
            try:
                with self.app.app_context():
                    results.append(pr.route_legs(db.session, self.CONFIG, 'car', [A, B]))
                    db.session.remove()
            except Exception as exc:  # noqa: BLE001 — relevé pour l'assertion
                errors.append(exc)

        with mock.patch.object(pr._session, 'get', side_effect=fake_get):
            threads = [threading.Thread(target=work) for _ in range(2)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(30)
        self.assertEqual(errors, [])
        self.assertEqual(len(results), 2)
        self.assertTrue(all(result['legs'][0] and result['legs'][0]['path'] for result in results))
        self.assertEqual(RouteLegCache.query.filter_by(profile='car').count(), 1)

    def test_invalid_requests(self):
        for profile, waypoints in [('plane', [A, B]), ('foot', [A]), ('foot', [[200, 0], B]), ('foot', 'x')]:
            with self.assertRaises(pr.RoutingError):
                pr.route_legs(db.session, self.CONFIG, profile, waypoints)


class PurgeTests(_Db):
    """Purge du cache d'itinéraires : une ligne non relue depuis
    CACHE_PURGE_AFTER_DAYS jours est du bruit (positions intermédiaires
    d'un point de passage glissé, jamais redemandées) ; une ligne encore
    relue voit son last_hit_at rafraîchi et n'est jamais purgée."""

    CONFIG = CacheTests.CONFIG

    def fake_get(self, url, **kwargs):
        return FakeResponse(200, osrm_ok(points_of_osrm_url(url)))

    def _row(self, a=A, b=B):
        return RouteLegCache.query.filter_by(
            provider='fossgis', profile='foot',
            leg_key=pr.leg_key(a, b, self.CONFIG['fossgis_url'])).one()

    def test_write_and_hit_refresh_last_hit_at(self):
        """Une écriture pose last_hit_at ; une lecture servie du cache le
        rafraîchit quand il a plus d'un jour — sans nouvel appel réseau."""
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get):
            pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
        first_hit = self._row().last_hit_at
        self.assertIsNotNone(first_hit)
        self.assertGreater(first_hit, datetime.now() - timedelta(minutes=1))
        # Lecture dans la foulée : pas de réécriture inutile, la valeur ne
        # bouge pas (le suivi ne doit pas ajouter une écriture par calcul).
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get) as get:
            again = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
        self.assertEqual((again['requested'], get.call_count), (0, 0))
        db.session.expire_all()
        self.assertEqual(self._row().last_hit_at, first_hit)
        # Lecture plus d'un jour après : last_hit_at est rafraîchi, toujours
        # sans réseau.
        row = self._row()
        row.last_hit_at = datetime.now() - timedelta(days=2)
        db.session.commit()
        with mock.patch.object(pr._session, 'get', side_effect=self.fake_get) as get:
            again = pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
        self.assertEqual((again['requested'], get.call_count), (0, 0))
        self.assertEqual(again['legs'][0]['cached'], True)
        db.session.expire_all()
        self.assertGreater(self._row().last_hit_at, datetime.now() - timedelta(minutes=1))

    def test_noroute_hit_also_refreshes_last_hit_at(self):
        """Un verdict « pas de route » servi du cache compte comme une
        lecture : il n'est pas purgé tant que le trajet est redemandé."""
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, {'code': 'NoRoute'})):
            pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
        row = self._row()
        row.last_hit_at = datetime.now() - timedelta(days=2)
        db.session.commit()
        with mock.patch.object(pr._session, 'get') as get:
            pr.route_legs(db.session, self.CONFIG, 'foot', [A, B])
        get.assert_not_called()
        db.session.expire_all()
        self.assertGreater(self._row().last_hit_at, datetime.now() - timedelta(minutes=1))

    def test_purge_cache_removes_only_unread_rows(self):
        """purge_cache oublie les lignes non relues depuis
        CACHE_PURGE_AFTER_DAYS jours — trouvées ou verdicts « pas de
        route » — et garde les lignes relues récemment ou jamais suivies
        (last_hit_at NULL, conservatisme)."""
        now = datetime.now()
        old = now - timedelta(days=pr.CACHE_PURGE_AFTER_DAYS + 1)
        rows = [
            # relue récemment : gardée
            RouteLegCache(provider='fossgis', profile='car', leg_key='recent',
                          geometry='[[6.1,45.9],[6.12,45.91]]',
                          fetched_at=old, last_hit_at=now - timedelta(days=5)),
            # trouvée mais non relue depuis longtemps : purgée
            RouteLegCache(provider='fossgis', profile='car', leg_key='vieille',
                          geometry='[[6.1,45.9],[6.12,45.91]]',
                          fetched_at=now - timedelta(days=200),
                          last_hit_at=old),
            # verdict « pas de route » non relu : purgé aussi (le TTL de
            # re-vérification ne joue que sur les lignes encore demandées)
            RouteLegCache(provider='fossgis', profile='car', leg_key='noroute',
                          geometry=None, fetched_at=old, last_hit_at=old),
            # jamais suivie (NULL) : gardée par prudence
            RouteLegCache(provider='fossgis', profile='car', leg_key='orpbeline',
                          geometry='[[6.1,45.9],[6.12,45.91]]',
                          fetched_at=old, last_hit_at=None),
            # limite exacte : relue dans les CACHE_PURGE_AFTER_DAYS jours
            RouteLegCache(provider='ors', profile='hike', leg_key='limite',
                          geometry='[[6.1,45.9]]', fetched_at=old,
                          last_hit_at=now - timedelta(days=pr.CACHE_PURGE_AFTER_DAYS - 1)),
        ]
        db.session.add_all(rows)
        db.session.commit()
        removed = pr.purge_cache(db.session)
        self.assertEqual(removed, 2)
        self.assertEqual(sorted(row.leg_key for row in RouteLegCache.query.all()),
                         ['limite', 'orpbeline', 'recent'])
        # Rien à purger une seconde fois.
        self.assertEqual(pr.purge_cache(db.session), 0)

    def test_purge_runs_at_startup(self):
        """La purge est lancée à l'ouverture de l'application (create_app),
        après les migrations — une fois par lancement, jamais par requête."""
        old = datetime.now() - timedelta(days=pr.CACHE_PURGE_AFTER_DAYS + 1)
        db.session.add(RouteLegCache(
            provider='fossgis', profile='car', leg_key='bruit-de-glisser',
            geometry='[[6.1,45.9],[6.12,45.91]]', fetched_at=old, last_hit_at=old))
        db.session.commit()
        self.assertEqual(RouteLegCache.query.count(), 1)
        # Une seconde application sur la même base (même fichier SQLite) :
        # son ouverture purge la ligne non relue.
        from app import create_app
        uri = self.app.config['SQLALCHEMY_DATABASE_URI']
        other = create_app({'SQLALCHEMY_DATABASE_URI': uri})
        with other.app_context():
            db.engine.dispose()
        db.session.expire_all()
        self.assertEqual(RouteLegCache.query.count(), 0)


class ApiTests(_Db):
    def setUp(self):
        super().setUp()
        self.client = self.app.test_client()
        self.config = {'enabled': False, 'provider': 'fossgis', 'fossgis_url': 'https://routing.example',
                       'ors_url': 'https://ors.example', 'ors_key': ''}
        manager = SimpleNamespace(get_app_settings=lambda: SimpleNamespace(parcours_routing=self.config))
        patcher = mock.patch('blueprints.parcours.get_settings_manager', return_value=manager)
        patcher.start()
        self.addCleanup(patcher.stop)

    def post(self, body):
        return self.client.post('/api/parcours/routes', json=body, headers={'Origin': HOST}, base_url=HOST)

    def test_disabled_then_enabled(self):
        self.assertEqual(self.post({'profile': 'foot', 'waypoints': [A, B]}).status_code, 409)
        self.config['enabled'] = True
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, osrm_ok([A, B]))):
            body = self.post({'profile': 'foot', 'waypoints': [A, B]}).get_json()
        self.assertEqual((body['provider'], body['requested'], body['error']), ('fossgis', 1, None))
        self.assertEqual(len(body['legs'][0]['path']), 3)
        self.assertEqual(self.post({'profile': 'plane', 'waypoints': [A, B]}).status_code, 400)

    def test_provider_failure_is_reported_with_a_message(self):
        self.config.update(enabled=True, provider='ors', ors_key='')
        body = self.post({'profile': 'car', 'waypoints': [A, B]}).get_json()
        self.assertEqual((body['error'], body['legs']), ('key', [None]))
        self.assertTrue(body['message'])

    def test_batch_reads_cache_without_calling_the_provider(self):
        """Relecture groupée : itinéraires et verdicts « pas de route »
        fraîchement gardés reviennent, les inconnus restent à None — sans
        aucun appel fournisseur, même pour ces inconnus."""
        self.config['enabled'] = True
        d = [6.16, 45.92]
        with mock.patch.object(pr._session, 'get', side_effect=lambda url, **kw:
                        FakeResponse(200, osrm_ok(points_of_osrm_url(url)))):
            response = self.post({'profile': 'foot', 'waypoints': [A, B, C]})
            self.assertEqual(response.status_code, 200)
        with mock.patch.object(pr._session, 'get', return_value=FakeResponse(200, {'code': 'NoRoute'})):
            response = self.post({'profile': 'car', 'waypoints': [C, d]})
            self.assertEqual(response.status_code, 200)
        batch = [
            {'profile': 'foot', 'waypoints': [A, B, C]},   # entièrement en cache
            {'profile': 'car', 'waypoints': [C, d]},       # verdict « pas de route » frais
            {'profile': 'foot', 'waypoints': [B, C, d]},   # B → C connu, C → d inconnu
        ]
        fail = AssertionError('le fournisseur ne doit pas être appelé')
        with mock.patch.object(pr._session, 'get', side_effect=fail) as get, \
                mock.patch.object(pr._session, 'post', side_effect=fail) as post:
            response = self.post({'batch': batch})
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual((body['success'], body['provider']), (True, 'fossgis'))
        self.assertEqual(len(body['results']), len(batch))
        self.assertEqual([len(entry['legs']) for entry in body['results']], [2, 1, 2])
        self.assertTrue(all(leg['cached'] and leg['path'] for leg in body['results'][0]['legs']))
        self.assertEqual(body['results'][1]['legs'], [{'path': None, 'cached': True}])
        self.assertTrue(body['results'][2]['legs'][0]['cached'])
        self.assertIsNone(body['results'][2]['legs'][1])
        get.assert_not_called()
        post.assert_not_called()

    def test_batch_validation_refuses_the_whole_request(self):
        self.config['enabled'] = True
        too_many = [{'profile': 'foot', 'waypoints': [A, B]}] * (pr.MAX_BATCH_RUNS + 1)
        for batch in (
            {'not': 'a-list'},
            [{'profile': 'plane', 'waypoints': [A, B]}],          # profil inconnu
            [{'profile': 'foot', 'waypoints': [A]}],              # un seul point
            [{'profile': 'foot', 'waypoints': [A, [6.1, 999]]}],  # latitude invalide
            [{'profile': 'foot', 'waypoints': [A, 'x']}],         # point non parsable
            ['pas-un-objet'],
            too_many,
        ):
            response = self.post({'batch': batch})
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.get_json()['error'], 'routing-invalid')

    def test_batch_validation_reads_nothing(self):
        """Une suite invalide dans le lot refuse tout le batch AVANT la
        première lecture : une suite valide du même corps, pourtant en cache,
        n'est pas relue — son last_hit_at ne bouge pas."""
        self.config['enabled'] = True
        with mock.patch.object(pr._session, 'get', side_effect=lambda url, **kw:
                        FakeResponse(200, osrm_ok(points_of_osrm_url(url)))):
            self.post({'profile': 'foot', 'waypoints': [A, B]})
        row = RouteLegCache.query.filter_by(
            provider='fossgis', profile='foot',
            leg_key=pr.leg_key(A, B, self.config['fossgis_url'])).one()
        # Assez vieille pour qu'une lecture la rafraîchisse : si le batch la
        # relisait malgré la suite invalide, l'écriture se verrait ici.
        row.last_hit_at = datetime.now() - timedelta(days=2)
        db.session.commit()
        response = self.post({'batch': [
            {'profile': 'foot', 'waypoints': [A, B]},   # valide, en cache
            {'profile': 'plane', 'waypoints': [A, B]},  # invalide
        ]})
        self.assertEqual(response.status_code, 400)
        db.session.expire_all()
        row = RouteLegCache.query.filter_by(
            provider='fossgis', profile='foot',
            leg_key=pr.leg_key(A, B, self.config['fossgis_url'])).one()
        self.assertLess(row.last_hit_at, datetime.now() - timedelta(days=1))

    def test_batch_disabled_empty_and_hit_refresh(self):
        # Comme la forme simple : itinéraires désactivés → 409.
        response = self.post({'batch': [{'profile': 'foot', 'waypoints': [A, B]}]})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()['error'], 'routing-disabled')
        self.config['enabled'] = True
        # Une liste vide est une relecture valide.
        body = self.post({'batch': []}).get_json()
        self.assertEqual((body['success'], body['provider'], body['results']), (True, 'fossgis', []))

        # Une ligne servie par le batch rafraîchit last_hit_at comme une
        # lecture simple : elle ne devient pas du bruit purgable alors que le
        # parcours la redemande.
        with mock.patch.object(pr._session, 'get', side_effect=lambda url, **kw:
                        FakeResponse(200, osrm_ok(points_of_osrm_url(url)))):
            self.post({'profile': 'foot', 'waypoints': [A, B]})
        row = RouteLegCache.query.filter_by(
            provider='fossgis', profile='foot',
            leg_key=pr.leg_key(A, B, self.config['fossgis_url'])).one()
        row.last_hit_at = datetime.now() - timedelta(days=2)
        db.session.commit()
        fail = AssertionError('le fournisseur ne doit pas être appelé')
        with mock.patch.object(pr._session, 'get', side_effect=fail), mock.patch.object(pr._session, 'post', side_effect=fail):
            response = self.post({'batch': [{'profile': 'foot', 'waypoints': [A, B]}]})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.get_json()['results'][0]['legs'][0]['cached'])
        db.session.expire_all()
        row = RouteLegCache.query.filter_by(
            provider='fossgis', profile='foot',
            leg_key=pr.leg_key(A, B, self.config['fossgis_url'])).one()
        self.assertGreater(row.last_hit_at, datetime.now() - timedelta(minutes=1))

    def test_cache_stats_and_clear(self):
        cache = '/api/parcours/routes/cache'
        self.assertEqual(self.client.get(cache).get_json()['count'], 0)
        self.config['enabled'] = True
        with mock.patch.object(pr._session, 'get', side_effect=lambda url, **kw:
                        FakeResponse(200, osrm_ok(points_of_osrm_url(url)))):
            self.post({'profile': 'foot', 'waypoints': [A, B, C]})
        stats = self.client.get(cache).get_json()
        self.assertEqual((stats['count'], stats['providers']), (2, {'fossgis': 2}))
        removed = self.client.delete(cache, headers={'Origin': HOST},
                                     base_url=HOST).get_json()
        self.assertEqual(removed['removed'], 2)
        self.assertEqual(RouteLegCache.query.count(), 0)
        self.assertEqual(self.client.get(cache).get_json()['count'], 0)


class SettingsTests(unittest.TestCase):
    def test_coercion(self):
        from settings_manager import PARCOURS_ROUTING_DEFAULTS, coerce_parcours_routing
        self.assertEqual(coerce_parcours_routing(None), PARCOURS_ROUTING_DEFAULTS)
        out = coerce_parcours_routing({'enabled': True, 'provider': 'ors', 'ors_key': ' abc ',
                                       'fossgis_url': 'ftp://x'}, PARCOURS_ROUTING_DEFAULTS)
        self.assertEqual((out['enabled'], out['provider'], out['ors_key']), (True, 'ors', 'abc'))
        self.assertEqual(out['fossgis_url'], PARCOURS_ROUTING_DEFAULTS['fossgis_url'])
        # Patch partiel : la clé reste si elle n'est pas renvoyée.
        self.assertEqual(coerce_parcours_routing({'enabled': False}, out)['ors_key'], 'abc')

    def test_retired_ors_url_is_migrated(self):
        # api.openrouteservice.org répond 410 depuis le 2026-11-24 : une
        # adresse enregistrée avant le changement repasse au défaut, une
        # adresse personnalisée (serveur ORS local) reste telle quelle.
        from settings_manager import PARCOURS_ROUTING_DEFAULTS, coerce_parcours_routing
        new = 'https://api.heigit.org/openrouteservice'
        self.assertEqual(PARCOURS_ROUTING_DEFAULTS['ors_url'], new)
        for old in ('https://api.openrouteservice.org', 'https://api.openrouteservice.org/'):
            self.assertEqual(coerce_parcours_routing({'ors_url': old})['ors_url'], new)
            self.assertEqual(coerce_parcours_routing(None, {'ors_url': old})['ors_url'], new)
        self.assertEqual(coerce_parcours_routing({'ors_url': 'http://localhost:8082/ors'})['ors_url'],
                         'http://localhost:8082/ors')

    def test_foot_profile(self):
        from settings_manager import coerce_parcours_routing
        self.assertEqual(coerce_parcours_routing(None)['foot_profile'], 'walking')
        out = coerce_parcours_routing({'foot_profile': 'hiking'})
        self.assertEqual(out['foot_profile'], 'hiking')
        self.assertEqual(coerce_parcours_routing({'foot_profile': 'escalade'}, out)['foot_profile'], 'hiking')
        self.assertEqual(coerce_parcours_routing(None, {'foot_profile': 42})['foot_profile'], 'walking')


if __name__ == '__main__':
    unittest.main()
