"""Tracés prévus des parcours (parcours_planned.py) : GPX sans heures
(Visorando, IGN Rando), envoyés par la route des traces."""

import io
import json
import unittest
from pathlib import Path
from unittest import mock

import parcours_planned as pp
from parcours_tracks import InvalidTrack
from tests.test_parcours_api import HOST, _Base

# Export de type Visorando : waypoints des étapes, puis la trace, sans
# heures, avec altitude.
VISORANDO = b"""<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Visorando" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Le tour du lac</name><time>2025-06-01T10:00:00Z</time></metadata>
  <wpt lat="45.9000" lon="6.1000"><name>D/A</name></wpt>
  <wpt lat="45.9050" lon="6.1100"><name>1</name></wpt>
  <trk><name>Le tour du lac</name><trkseg>
    <trkpt lat="45.9000" lon="6.1000"><ele>450</ele></trkpt>
    <trkpt lat="45.9010" lon="6.1020"><ele>480</ele></trkpt>
    <trkpt lat="45.9020" lon="6.1040"><ele>520</ele></trkpt>
    <trkpt lat="45.9030" lon="6.1060"><ele>510</ele></trkpt>
    <trkpt lat="45.9050" lon="6.1100"><ele>560</ele></trkpt>
  </trkseg></trk>
</gpx>"""

# Export de type IGN Rando : une route (rte/rtept), sans heures.
IGN_ROUTE = b"""<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="IGNrando" xmlns="http://www.topografix.com/GPX/1/1">
  <rte><name>Boucle IGN</name>
    <rtept lat="45.8600" lon="6.1700"><ele>600</ele></rtept>
    <rtept lat="45.8580" lon="6.1680"><ele>640</ele></rtept>
    <rtept lat="45.8550" lon="6.1650"><ele>620</ele></rtept>
  </rte>
</gpx>"""

TIMED = (b'<?xml version="1.0" encoding="UTF-8"?>'
         b'<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">'
         b'<trk><trkseg>'
         b'<trkpt lat="45.9" lon="6.1"><time>2025-07-12T08:00:00Z</time></trkpt>'
         b'<trkpt lat="45.91" lon="6.11"><time>2025-07-12T08:10:00Z</time></trkpt>'
         b'</trkseg></trk></gpx>')

MY_FINDS = (b'<?xml version="1.0"?><gpx version="1.0" xmlns="http://www.topografix.com/GPX/1/0">'
            b'<wpt lat="45.9" lon="6.1"><name>GC1</name></wpt></gpx>')


class ParseTests(unittest.TestCase):
    def test_visorando_track_without_time(self):
        name, segments, total = pp.parse_gpx(VISORANDO)
        self.assertEqual(name, 'Le tour du lac')
        self.assertEqual(total, 5)
        self.assertEqual(segments[0][0], [6.1, 45.9, 450.0])

    def test_ign_route(self):
        name, segments, total = pp.parse_gpx(IGN_ROUTE)
        self.assertEqual((name, total, len(segments)), ('Boucle IGN', 3, 1))

    def test_refusals(self):
        for data, reason in ((MY_FINDS, 'waypoints'), (b'pas du xml', 'not_gpx'),
                             (b'<gpx xmlns="http://www.topografix.com/GPX/1/1"></gpx>', 'empty')):
            with self.assertRaises(InvalidTrack) as ctx:
                pp.parse_gpx(data)
            self.assertEqual(ctx.exception.reason, reason)

    def test_simplify_keeps_shape_and_summits(self):
        # Ligne droite de 100 points, avec un sommet au milieu.
        line = [[6.0 + i * 1e-4, 45.0, 500.0] for i in range(100)]
        line[50][2] = 560.0
        kept = pp.simplify(line)
        self.assertLess(len(kept), 10)
        self.assertIn(line[50], kept)

    def test_metrics(self):
        _name, segments, _total = pp.parse_gpx(VISORANDO)
        length, ascent = pp._metrics(segments)
        self.assertAlmostEqual(length, 953, delta=5)
        # 450 → 520 (+70), descente de 10, puis 510 → 560 (+50).
        self.assertAlmostEqual(ascent, 120.0)
        _name, flat, _total = pp.parse_gpx(TIMED.replace(b'<time>', b'<x>').replace(b'</time>', b'</x>'))
        self.assertIsNone(pp._metrics(flat)[1])


class PlannedApiTests(_Base):
    def upload(self, pid, data, name='rando.gpx'):
        return self.client.post(f"/api/parcours/{pid}/tracks",
                                data={"track": (io.BytesIO(data), name)},
                                content_type="multipart/form-data", headers={"Origin": HOST}, base_url=HOST)

    def adjustments(self, pid):
        return self.get(f"/api/parcours/{pid}/adjustments?tracks=1").get_json()

    def test_untimed_gpx_becomes_a_planned_route(self):
        pid = self.create()["id"]
        response = self.upload(pid, VISORANDO)
        self.assertEqual(response.status_code, 201, response.get_json())
        body = response.get_json()
        self.assertEqual(body["kind"], "planned")
        self.assertEqual(body["planned"]["name"], "Le tour du lac")
        self.assertAlmostEqual(body["planned"]["ascentM"], 120.0)
        # Même fichier : reconnu, pas de doublon.
        again = self.upload(pid, VISORANDO, 'autre-nom.gpx').get_json()
        self.assertTrue(again["duplicate"])
        self.assertEqual(self.upload(pid, IGN_ROUTE).get_json()["kind"], "planned")
        # Une trace horodatée reste une trace GPS.
        self.assertEqual(self.upload(pid, TIMED).get_json()["kind"], "track")
        adjustments = self.adjustments(pid)
        self.assertEqual([p["name"] for p in adjustments["planned"]], ["Le tour du lac", "Boucle IGN"])
        self.assertEqual(len(adjustments["tracks"]), 1)
        self.assertEqual(adjustments["planned"][0]["segments"][0][0], [6.1, 45.9, 450.0])
        # Les entrées de la reconstruction les portent aussi.
        self.assertEqual(len(self.get(f"/api/parcours/{pid}/inputs").get_json()["planned"]), 2)
        # Sans traces demandées (relecture d'un geste) : ni traces ni tracés.
        self.assertNotIn("planned", self.get(f"/api/parcours/{pid}/adjustments").get_json())

    def test_refusals_and_delete(self):
        pid = self.create()["id"]
        refused = self.upload(pid, MY_FINDS)
        self.assertEqual(refused.status_code, 400)
        self.assertEqual(refused.get_json()["reason"], "waypoints")
        empty = self.upload(pid, b'<gpx xmlns="http://www.topografix.com/GPX/1/1"></gpx>')
        # Ni trace ni route : le refus le dit (plutôt qu'« aucun point horodaté »).
        self.assertEqual(empty.get_json()["reason"], "empty")
        planned = self.upload(pid, VISORANDO).get_json()["planned"]
        self.assertEqual(self.delete(f"/api/parcours/{pid}/planned/{planned['id']}").status_code, 200)
        self.assertEqual(self.adjustments(pid)["planned"], [])
        self.assertEqual(self.delete(f"/api/parcours/{pid}/planned/{planned['id']}").status_code, 404)
        # Parcours supprimé : ses tracés aussi.
        self.upload(pid, VISORANDO)
        self.assertEqual(self.delete(f"/api/parcours/{pid}").status_code, 200)
        from models import ParcoursPlanned
        self.assertEqual(ParcoursPlanned.query.count(), 0)

    def test_planned_off_override(self):
        pid = self.create()["id"]
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "plannedOff": True}]}).get_json()
        self.assertEqual(payload["overrides"][0]["plannedOff"], True)
        self.assertEqual(self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "GC1", "plannedOff": True}]}).status_code, 400)
        self.assertEqual(self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "plannedOff": "oui"}]}).status_code, 400)
        # null : la ligne qui n'avait que lui disparaît.
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "plannedOff": None}]}).get_json()
        self.assertEqual(payload["overrides"], [])

    def test_duplicate_copies_planned(self):
        pid = self.create()["id"]
        first = self.upload(pid, VISORANDO).get_json()["planned"]
        second = self.upload(pid, IGN_ROUTE).get_json()["planned"]
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "plannedOff": True}]})

        copy = self.post(f"/api/parcours/{pid}/duplicate", {})
        self.assertEqual(copy.status_code, 201, copy.get_json())
        copy_id = copy.get_json()["parcours"]["id"]

        source_planned = self.adjustments(pid)["planned"]
        copy_planned = self.adjustments(copy_id)["planned"]
        self.assertEqual(len(copy_planned), 2)
        # Mêmes noms, segments et métriques, dans le même ordre — ids nouveaux.
        self.assertEqual([p["name"] for p in copy_planned],
                         [p["name"] for p in source_planned])
        for copied, source in zip(copy_planned, source_planned):
            self.assertNotEqual(copied["id"], source["id"])
            self.assertNotIn(copied["id"], (first["id"], second["id"]))
            self.assertEqual(copied["segments"], source["segments"])
            self.assertEqual(copied["pointCount"], source["pointCount"])
            self.assertEqual(copied["sourcePointCount"], source["sourcePointCount"])
            self.assertAlmostEqual(copied["lengthM"], source["lengthM"])
            self.assertEqual(copied["ascentM"], source["ascentM"])
        # L'ajustement « détaché du tracé » copié garde son sens : la copie
        # a bien les tracés qui guideraient ces trajets.
        overrides = self.get(f"/api/parcours/{copy_id}/inputs").get_json()["overrides"]
        self.assertEqual([o["plannedOff"] for o in overrides], [True])
        # La source garde les siens.
        self.assertEqual(len(self.adjustments(pid)["planned"]), 2)
        self.assertEqual([p["id"] for p in self.adjustments(pid)["planned"]],
                         [first["id"], second["id"]])

    def test_delete_last_planned_cleans_planned_off(self):
        pid = self.create()["id"]
        first = self.upload(pid, VISORANDO).get_json()["planned"]
        second = self.upload(pid, IGN_ROUTE).get_json()["planned"]
        # Un trajet détaché du tracé, et un ajustement sans rapport ailleurs.
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "plannedOff": True},
            {"key": "leg:GC3>GC4", "plannedOff": True, "legMode": "car"},
            {"key": "GC5", "rank": 3}]})

        # Tant qu'un tracé prévu reste, il peut guider ces trajets : le
        # détachement survit à la suppression du premier.
        self.assertEqual(self.delete(f"/api/parcours/{pid}/planned/{first['id']}").status_code, 200)
        overrides = self.adjustments(pid)["overrides"]
        detached = {o["key"]: o for o in overrides if o["plannedOff"]}
        self.assertEqual(sorted(detached), ["leg:GC1>GC2", "leg:GC3>GC4"])

        # Plus aucun tracé prévu : le détachement n'a plus de sens. La ligne
        # qui ne portait que lui disparaît ; les autres champs survivent.
        self.assertEqual(self.delete(f"/api/parcours/{pid}/planned/{second['id']}").status_code, 200)
        overrides = self.adjustments(pid)["overrides"]
        by_key = {o["key"]: o for o in overrides}
        self.assertNotIn("leg:GC1>GC2", by_key)
        self.assertEqual(by_key["leg:GC3>GC4"]["plannedOff"], None)
        self.assertEqual(by_key["leg:GC3>GC4"]["legMode"], "car")
        self.assertEqual(by_key["GC5"]["rank"], 3)

    def test_delete_last_planned_direct_call(self):
        # Même nettoyage en appelant delete_planned directement (session).
        from extensions import db
        pid = self.create()["id"]
        planned = self.upload(pid, VISORANDO).get_json()["planned"]
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "plannedOff": True}]})
        pp.delete_planned(db.session, pid, planned["id"])
        self.assertEqual(self.adjustments(pid)["overrides"], [])

    def test_zip_roundtrip(self):
        photos_dir = Path(self.tmpdir.name) / "parcours_photos"
        with mock.patch("paths.parcours_photos_dir", return_value=photos_dir):
            pid = self.create()["id"]
            self.upload(pid, VISORANDO)
            self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
                {"key": "leg:GC1>GC2", "plannedOff": True}]})
            archive = self.get(f"/api/parcours/{pid}/export.zip").data
            response = self.client.post("/api/parcours/import",
                                        data={"archive": (io.BytesIO(archive), "export.zip")},
                                        content_type="multipart/form-data", headers={"Origin": HOST},
                                        base_url=HOST)
            self.assertEqual(response.status_code, 201, response.get_json())
            body = response.get_json()
            self.assertEqual((body["planned"], body["skipped"]), (1, []))
            new_id = body["parcours"]["id"]
            source = self.adjustments(pid)["planned"][0]
            copy = self.adjustments(new_id)["planned"][0]
            self.assertEqual(copy["name"], source["name"])
            self.assertEqual(copy["segments"], source["segments"])
            self.assertAlmostEqual(copy["ascentM"], source["ascentM"])
            overrides = self.get(f"/api/parcours/{new_id}/inputs").get_json()["overrides"]
            self.assertEqual([o["plannedOff"] for o in overrides], [True])
            self.assertIn('planned/', json.dumps(json.loads(
                __import__('zipfile').ZipFile(io.BytesIO(archive)).read('parcours.json'))['planned']))


if __name__ == '__main__':
    unittest.main()
