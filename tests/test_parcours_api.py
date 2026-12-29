"""Page Parcours : parcours enregistrés et entrées de la reconstruction
(parcours_store.py, parcours_dataset.py, blueprints/parcours.py)."""

import io
import json
import os
import tempfile
import unittest
import zipfile
from datetime import date, datetime
from pathlib import Path
from unittest import mock

import migrations
import parcours_store as store
from sqlalchemy import text
from app import create_app
from extensions import db
from models import CacheRef, CacheWaypoint, Geocache, LabCollection, LabDiscovery, LogCollection, LogEvent
from tests.test_parcours_photos import photo_bytes

ME = 1234567
OTHER = 7654321
HOST = "http://127.0.0.1:51730"


class _Base(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        self.app = create_app({"SQLALCHEMY_DATABASE_URI":
                               f"sqlite:///{os.path.join(self.tmpdir.name, 'g.db')}"})
        self.addCleanup(self._dispose)
        self.ctx = self.app.app_context()
        self.ctx.push()
        self.client = self.app.test_client()

    def _dispose(self):
        db.session.remove()
        db.engine.dispose()
        self.ctx.pop()

    # Requêtes modifiantes : même origine que l'app (security.py).
    def post(self, url, json):
        return self.client.post(url, json=json, headers={"Origin": HOST}, base_url=HOST)

    def patch(self, url, json):
        return self.client.patch(url, json=json, headers={"Origin": HOST}, base_url=HOST)

    def delete(self, url):
        return self.client.delete(url, headers={"Origin": HOST}, base_url=HOST)

    def get(self, url):
        return self.client.get(url, base_url=HOST)

    def create(self, **data):
        body = {"name": "Vacances", "date_start": "2025-07-12", "date_end": "2025-07-13", **data}
        response = self.post("/api/parcours", body)
        self.assertEqual(response.status_code, 201, response.get_json())
        return response.get_json()["parcours"]

    @staticmethod
    def find(code, day, lat=45.0, lon=5.0, cache_type="Traditional Cache"):
        db.session.add(Geocache(gc_code=code, cache_name=f"Cache {code}", latitude=lat, longitude=lon,
                                found=True, cache_type=cache_type,
                                # Heure factice des GPX : jamais servie.
                                date_find=datetime.fromisoformat(f"{day}T19:00:00"), time_find="19:00:00"))

    @staticmethod
    def logs(*events, account=ME):
        collection = LogCollection(uid="default", account_user_id=account, revision=1)
        db.session.add(collection)
        db.session.flush()
        for log_id, code, day, type_id, author in events:
            db.session.add(LogEvent(collection_id=collection.id, log_id=log_id, gc_code=code,
                                    type_id=type_id, log_date=date.fromisoformat(day), author_id=author))


class CrudTests(_Base):
    def test_create_list_update_delete(self):
        created = self.create()
        self.assertEqual(created["name"], "Vacances")
        self.assertEqual((created["date_start"], created["date_end"]), ("2025-07-12", "2025-07-13"))
        self.assertTrue(created["include_labs"])
        self.assertTrue(created["include_dnf"])

        listing = self.get("/api/parcours").get_json()
        self.assertEqual([p["id"] for p in listing["parcours"]], [created["id"]])
        self.assertEqual(listing["maxDays"], 92)

        updated = self.patch(f"/api/parcours/{created['id']}", {"name": "  Croatie  ", "include_dnf": False})
        self.assertEqual(updated.status_code, 200)
        body = updated.get_json()["parcours"]
        self.assertEqual(body["name"], "Croatie")
        self.assertFalse(body["include_dnf"])
        self.assertEqual(body["date_end"], "2025-07-13")  # clé absente : inchangée

        self.assertEqual(self.delete(f"/api/parcours/{created['id']}").status_code, 200)
        self.assertEqual(self.get(f"/api/parcours/{created['id']}").status_code, 404)
        self.assertEqual(self.get("/api/parcours").get_json()["parcours"], [])

    def test_update_concurrent_delete_is_not_found(self):
        # Course du serveur multithread : la requête PATCH charge le parcours,
        # une suppression concurrente le détruit avant le commit — l'UPDATE
        # ne matche plus rien (StaleDataError). La mise à jour est sans
        # objet : not-found, comme si le parcours était déjà parti à
        # l'arrivée de la requête — au lieu d'un 500 dans les journaux.
        created = self.create()
        pid = created["id"]
        # Chargé dans la session comme le ferait le PATCH en début de
        # requête, puis détruit par la connexion concurrente.
        store.get(db.session, pid)
        with db.engine.connect() as concurrent:
            concurrent.execute(text("DELETE FROM parcours WHERE id = :pid"), {"pid": pid})
            concurrent.commit()
        with self.assertRaises(store.ParcoursError) as ctx:
            store.update(db.session, pid, {"name": "Trop tard"})
        self.assertEqual(ctx.exception.code, "not-found")

    def test_soft_mode(self):
        # Trajets courts du parcours : à pied par défaut, à vélo sur demande ;
        # suivi par la copie, l'export et l'import.
        created = self.create()
        self.assertEqual(created["soft_mode"], "walk")
        pid = created["id"]
        body = self.patch(f"/api/parcours/{pid}", {"soft_mode": "bike"})
        self.assertEqual(body.status_code, 200)
        self.assertEqual(body.get_json()["parcours"]["soft_mode"], "bike")
        # Clé absente : inchangée ; valeur inconnue : refusée.
        self.assertEqual(self.patch(f"/api/parcours/{pid}", {"name": "Vélo"}).get_json()["parcours"]["soft_mode"],
                         "bike")
        refused = self.patch(f"/api/parcours/{pid}", {"soft_mode": "car"})
        self.assertEqual(refused.status_code, 400)
        self.assertEqual(self.get(f"/api/parcours/{pid}").get_json()["parcours"]["soft_mode"], "bike")
        self.assertEqual(self.get(f"/api/parcours/{pid}/inputs").get_json()["parcours"]["soft_mode"], "bike")

        copy = self.post(f"/api/parcours/{pid}/duplicate", {}).get_json()["parcours"]
        self.assertEqual(copy["soft_mode"], "bike")
        exported = self.get(f"/api/parcours/{pid}/export").get_json()
        self.assertEqual(exported["parcours"]["soft_mode"], "bike")
        imported = self.post("/api/parcours/import", exported)
        self.assertEqual(imported.status_code, 201, imported.get_json())
        self.assertEqual(imported.get_json()["parcours"]["soft_mode"], "bike")
        # Ancien export (sans la clé) : à pied.
        del exported["parcours"]["soft_mode"]
        self.assertEqual(self.post("/api/parcours/import", exported).get_json()["parcours"]["soft_mode"], "walk")

        self.assertEqual(self.create(soft_mode="bike")["soft_mode"], "bike")
        self.assertEqual(self.post("/api/parcours", {"name": "X", "date_start": "2025-07-12",
                                                     "soft_mode": "roller"}).status_code, 400)

    def test_playback_overrides(self):
        # Réglages de lecture propres au parcours : JSON épars, les clés
        # inconnues ou invalides tombent, le défaut global sert pour le reste.
        pid = self.create()["id"]
        self.assertEqual(self.get(f"/api/parcours/{pid}").get_json()["parcours"]["playback"], {})

        body = self.patch(f"/api/parcours/{pid}", {"playback": {
            "camera": "fixed", "pace": "proportional", "day_cards": False,
            "head": "casque", "hours": 12, "unknown": "x", "title": "custom",
            "title_text": "Annecy " + "x" * 300}})
        self.assertEqual(body.status_code, 200)
        self.assertEqual(body.get_json()["parcours"]["playback"],
                         {"camera": "fixed", "pace": "proportional", "day_cards": False, "title": "custom",
                          "title_text": ("Annecy " + "x" * 300)[:200]})
        listing = self.get("/api/parcours").get_json()
        self.assertEqual(listing["parcours"][0]["playback"]["camera"], "fixed")

        # La copie et le couple export/import gardent les réglages du voyage.
        copy = self.post(f"/api/parcours/{pid}/duplicate", {}).get_json()["parcours"]
        self.assertEqual(copy["playback"]["pace"], "proportional")
        exported = self.get(f"/api/parcours/{pid}/export").get_json()
        self.assertEqual(exported["parcours"]["playback"]["camera"], "fixed")
        imported = self.post("/api/parcours/import", exported).get_json()["parcours"]
        self.assertFalse(imported["playback"]["day_cards"])
        self.assertEqual(imported["playback"]["title_text"], ("Annecy " + "x" * 300)[:200])
        # Titre personnalisé : seule une chaîne est gardée.
        body = self.patch(f"/api/parcours/{pid}", {"playback": {"title_text": 42}})
        self.assertEqual(body.get_json()["parcours"]["playback"], {})

        # Patch vide ou valeur non dict : toutes les surcharges tombent.
        for payload in ({"playback": {}}, {"playback": "rien"}):
            body = self.patch(f"/api/parcours/{pid}", payload)
            self.assertEqual(body.get_json()["parcours"]["playback"], {})

    def test_artistic_overrides(self):
        # Réglages artistiques propres au parcours (ergonomie 3D, lot 4) :
        # JSON épars comme `playback` — style et cartons (défaut : thème),
        # clés artistiques de la vue 3D seulement (défaut : préférence
        # globale). Copie et couple export/import les gardent.
        pid = self.create()["id"]
        got = self.get(f"/api/parcours/{pid}").get_json()["parcours"]
        self.assertEqual(got["style"], {})
        self.assertEqual(got["cards"], {})
        self.assertEqual(got["survol3d"], {})

        body = self.patch(f"/api/parcours/{pid}", {
            "style": {"trail_color": "#FF0000", "size": 999, "bogus": 1},
            "cards": {"position": "tl", "unknown": 2},
            "survol3d": {"pitch": 55, "zoom": 99, "globe": True, "smoothness": "gentle",
                         "prepare": "full", "hold_tiles": False, "enabled": True},
        })
        self.assertEqual(body.status_code, 200)
        out = body.get_json()["parcours"]
        # Bornés et normalisés ; les clés inconnues tombent.
        self.assertEqual(out["style"], {"trail_color": "#ff0000", "size": 18})
        # Les clés techniques de la vue 3D ne peuvent pas être conservées
        # par parcours : elles restent des préférences globales.
        self.assertEqual(out["survol3d"], {"pitch": 55, "zoom": 18.0, "globe": True, "smoothness": "gentle"})
        self.assertNotIn("unknown", out["cards"])

        listing = self.get("/api/parcours").get_json()
        self.assertEqual(listing["parcours"][0]["survol3d"]["pitch"], 55)

        copy = self.post(f"/api/parcours/{pid}/duplicate", {}).get_json()["parcours"]
        self.assertEqual(copy["style"]["trail_color"], "#ff0000")
        self.assertEqual(copy["survol3d"]["zoom"], 18.0)
        exported = self.get(f"/api/parcours/{pid}/export").get_json()
        self.assertEqual(exported["parcours"]["survol3d"]["pitch"], 55)
        imported = self.post("/api/parcours/import", exported).get_json()["parcours"]
        self.assertEqual(imported["style"], {"trail_color": "#ff0000", "size": 18})
        self.assertEqual(imported["survol3d"], {"pitch": 55, "zoom": 18.0, "globe": True, "smoothness": "gentle"})

        # Patch vide ou valeur non dict : toutes les surcharges tombent.
        for key in ("style", "cards", "survol3d"):
            for payload in ({key: {}}, {key: "rien"}):
                body = self.patch(f"/api/parcours/{pid}", payload)
                self.assertEqual(body.get_json()["parcours"][key], {})

    def test_photo_display_overrides(self):
        # Affichage des photos propre au parcours : comme `playback`, JSON
        # épars validé avec les domaines de la préférence globale.
        pid = self.create()["id"]
        self.assertEqual(self.get(f"/api/parcours/{pid}").get_json()["parcours"]["photo_display"], {})

        body = self.patch(f"/api/parcours/{pid}", {"photo_display": {
            "layout": "strip", "frame": "cadre", "size": 9999, "duration": 2.04,
            "pin": True, "stack": "oui", "caption": "  {etape}   · {heure} ", "unknown": 1,
            "strip_all": True, "strip_edge": "right"}})
        self.assertEqual(body.status_code, 200)
        self.assertEqual(body.get_json()["parcours"]["photo_display"], {
            "layout": "strip", "size": 600, "duration": 2.0, "pin": True, "caption": "{etape} · {heure}",
            "strip_all": True, "strip_edge": "right"})
        # Les réglages de lecture n'en sont pas touchés, et inversement.
        self.assertEqual(body.get_json()["parcours"]["playback"], {})
        body = self.patch(f"/api/parcours/{pid}", {"playback": {"camera": "fixed"}})
        self.assertEqual(body.get_json()["parcours"]["photo_display"]["layout"], "strip")

        copy = self.post(f"/api/parcours/{pid}/duplicate", {}).get_json()["parcours"]
        self.assertEqual(copy["photo_display"]["size"], 600)
        exported = self.get(f"/api/parcours/{pid}/export").get_json()
        self.assertTrue(exported["parcours"]["photo_display"]["pin"])
        imported = self.post("/api/parcours/import", exported).get_json()["parcours"]
        self.assertEqual(imported["photo_display"]["layout"], "strip")

        for payload in ({"photo_display": {}}, {"photo_display": None}):
            body = self.patch(f"/api/parcours/{pid}", payload)
            self.assertEqual(body.get_json()["parcours"]["photo_display"], {})

    def test_listing_counts(self):
        """Pastilles de la liste : étapes (trouvailles + Labs + DNF, sources
        du parcours comprises) et objets rattachés."""
        self.find("GC1", "2025-07-12")
        self.find("GC2", "2025-07-13")
        self.find("GC3", "2025-08-01")          # hors plage des deux parcours
        collection = LabCollection(uid="default", revision=1)
        db.session.add(collection)
        db.session.flush()
        db.session.add(LabDiscovery(
            collection_id=collection.id, local_uid="l1", stage_uuid="u1",
            coordinate_status=LabDiscovery.COORD_RESOLVED, latitude=45.3, longitude=5.3,
            found_date=date(2025, 7, 13)))
        self.logs((10, "GC1", "2025-07-12", 3, ME),    # écarté : trouvée le jour même
                  (11, "GCX", "2025-07-13", 3, ME))
        db.session.commit()
        a = self.create()
        b = self.create(name="Journée", date_start="2025-07-12", date_end="2025-07-12",
                        include_labs=False, include_dnf=False)
        self.patch(f"/api/parcours/{a['id']}/overrides",
                   {"overrides": [{"key": "GC1", "rank": 1}]})
        self.assertEqual(self.post(f"/api/parcours/{a['id']}/places",
                         {"kind": "place", "lat": 45.9, "lon": 6.1,
                          "date": "2025-07-12"}).status_code, 201)

        listing = {p["id"]: p for p in self.get("/api/parcours").get_json()["parcours"]}
        self.assertEqual(listing[a["id"]]["counts"],
                         {"stops": 4, "overrides": 1, "places": 1, "photos": 0, "tracks": 0})
        self.assertEqual(listing[b["id"]]["counts"],
                         {"stops": 1, "overrides": 0, "places": 0, "photos": 0, "tracks": 0})

    def test_single_day_when_end_is_missing(self):
        response = self.post("/api/parcours", {"name": "Journée", "date_start": "2025-07-12"})
        self.assertEqual(response.get_json()["parcours"]["date_end"], "2025-07-12")

    def test_invalid_input_is_refused_with_a_code(self):
        cases = [
            ({"name": " ", "date_start": "2025-07-12"}, "name-empty"),
            ({"name": "x" * 81, "date_start": "2025-07-12"}, "name-too-long"),
            ({"name": "A", "date_start": "12/07/2025"}, "date-invalid"),
            ({"name": "A", "date_start": None}, "date-invalid"),
            ({"name": "A", "date_start": "2025-07-12", "date_end": "2025-07-11"}, "range-reversed"),
            ({"name": "A", "date_start": "2025-01-01", "date_end": "2025-04-03"}, "range-too-long"),
        ]
        for body, code in cases:
            response = self.post("/api/parcours", body)
            self.assertEqual(response.status_code, 400, body)
            self.assertEqual(response.get_json()["error"], code, body)
            self.assertTrue(response.get_json()["message"])
        # 92 jours (du 1er janvier au 2 avril) : la limite elle-même est acceptée.
        ok = self.post("/api/parcours", {"name": "A", "date_start": "2025-01-01", "date_end": "2025-04-02"})
        self.assertEqual(ok.status_code, 201)

    def test_failed_update_leaves_the_parcours_unchanged(self):
        created = self.create()
        response = self.patch(f"/api/parcours/{created['id']}", {"name": "Autre", "date_end": "2025-07-01"})
        self.assertEqual(response.get_json()["error"], "range-reversed")
        self.assertEqual(self.get(f"/api/parcours/{created['id']}").get_json()["parcours"]["name"], "Vacances")

    def test_cross_site_writes_are_refused(self):
        response = self.client.post("/api/parcours", json={"name": "A", "date_start": "2025-07-12"},
                                    headers={"Origin": "https://evil.example"}, base_url=HOST)
        self.assertEqual(response.status_code, 403)

    def test_page_is_served_in_parcours_mode(self):
        response = self.get("/parcours")
        self.assertEqual(response.status_code, 200)
        self.assertIn('data-mode="parcours"', response.get_data(as_text=True))

    def test_export_zip(self):
        """Sauvegarde complète : parcours.json enrichi + photos + GPX."""
        pid = self.create()["id"]
        photos_dir = Path(self.tmpdir.name) / "parcours_photos"
        with mock.patch("paths.parcours_photos_dir", return_value=photos_dir):
            response = self.client.post(
                f"/api/parcours/{pid}/photos",
                data={"photo": (io.BytesIO(photo_bytes()), "IMG_0001.jpg")},
                content_type="multipart/form-data", headers={"Origin": HOST}, base_url=HOST)
            self.assertEqual(response.status_code, 201, response.get_json())
            photo_file = response.get_json()["photo"]["file"]

            gpx = (b'<?xml version="1.0" encoding="UTF-8"?>'
                   b'<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">'
                   b'<trk><name>Balade</name><trkseg>'
                   b'<trkpt lat="45.9" lon="6.1"><time>2025-07-12T08:00:00Z</time></trkpt>'
                   b'</trkseg></trk></gpx>')
            response = self.client.post(
                f"/api/parcours/{pid}/tracks",
                data={"track": (io.BytesIO(gpx), "balade.gpx")},
                content_type="multipart/form-data", headers={"Origin": HOST}, base_url=HOST)
            self.assertEqual(response.status_code, 201, response.get_json())

            response = self.get(f"/api/parcours/{pid}/export.zip")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.mimetype, "application/zip")
            self.assertIn(".zip", response.headers["Content-Disposition"])

            archive = zipfile.ZipFile(io.BytesIO(response.data))
            names = archive.namelist()
            self.assertIn("parcours.json", names)
            self.assertIn(f"photos/{photo_file}", names)
            track_members = [n for n in names if n.startswith("tracks/")]
            self.assertEqual(len(track_members), 1)
            self.assertRegex(track_members[0], r"^tracks/1-.+\.gpx$")

            document = json.loads(archive.read("parcours.json"))
            self.assertEqual(document["format"], store.EXPORT_FORMAT)
            self.assertEqual(document["version"], store.EXPORT_VERSION)
            self.assertEqual(document["photos"][0]["path"], f"photos/{photo_file}")
            self.assertNotIn("id", document["photos"][0])
            self.assertEqual(document["tracks"][0]["file"], track_members[0])
            self.assertIn("cameras", document)

            gpx_out = archive.read(track_members[0]).decode("utf-8")
            self.assertIn("<trkpt", gpx_out)
            self.assertIn("<time>", gpx_out)

        # Sur-ensemble du document v1 : les clés en plus sont ignorées.
        self.assertEqual(self.post("/api/parcours/import", document).status_code, 201)
        self.assertEqual(self.get("/api/parcours/999999/export.zip").status_code, 404)


class InputsTests(_Base):
    def inputs(self, parcours_id):
        response = self.get(f"/api/parcours/{parcours_id}/inputs")
        self.assertEqual(response.status_code, 200)
        return response.get_json()

    def test_finds_of_the_range_by_day_with_their_log_ids(self):
        self.find("GC1", "2025-07-12", lat=45.1)
        self.find("GC2", "2025-07-12", lat=45.2)
        self.find("GC3", "2025-07-13")
        self.find("GC0", "2025-07-11")          # hors plage
        self.find("GC4", "2025-07-14")          # hors plage (lendemain de la fin)
        # Logs saisis dans le désordre : GC2 avant GC1.
        self.logs((501, "GC2", "2025-07-12", 2, ME), (502, "GC1", "2025-07-12", 2, ME),
                  (499, "GC1", "2025-07-12", 4, ME),      # note : pas une trouvaille
                  (400, "GC3", "2025-07-13", 2, OTHER))   # log d'un autre joueur
        db.session.commit()
        parcours = self.create()
        payload = self.inputs(parcours["id"])

        self.assertTrue(payload["logsAvailable"])
        self.assertEqual([d["date"] for d in payload["days"]], ["2025-07-12", "2025-07-13"])
        first, second = payload["days"]
        self.assertEqual([(s["key"], s["logId"]) for s in first["stops"]], [("GC2", 501), ("GC1", 502)])
        self.assertEqual([(s["key"], s["logId"]) for s in second["stops"]], [("GC3", None)])
        stop = first["stops"][1]
        self.assertEqual((stop["kind"], stop["name"], stop["type"], stop["lat"]),
                         ("find", "Cache GC1", "Traditional Cache", 45.1))
        self.assertIsNone(stop["localTime"])     # l'heure des GPX n'est jamais servie
        self.assertEqual(payload["counts"], {"finds": 3, "labs": 0, "dnf": 0, "missing_position": 0,
                                             "gps": 0, "gps_times": 0})

    def test_empty_days_are_kept(self):
        self.find("GC1", "2025-07-12")
        db.session.commit()
        payload = self.inputs(self.create(date_end="2025-07-14")["id"])
        self.assertEqual([len(d["stops"]) for d in payload["days"]], [1, 0, 0])
        self.assertFalse(payload["logsAvailable"])

    def test_dnf_stops_unless_found_the_same_day(self):
        self.find("GC1", "2025-07-12")
        self.find("GC2", "2025-07-20", lat=46.0)   # trouvée plus tard : position du My Finds
        self.logs((10, "GC1", "2025-07-12", 3, ME),   # DNF puis trouvaille le même jour
                  (11, "GC1", "2025-07-12", 2, ME),
                  (12, "GC2", "2025-07-12", 3, ME))
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        stops = self.inputs(parcours["id"])["days"][0]["stops"]
        self.assertEqual([(s["key"], s["kind"]) for s in stops], [("GC1", "find"), ("dnf:12", "dnf")])
        self.assertEqual(stops[1]["code"], "GC2")
        self.assertEqual(stops[1]["lat"], 46.0)

        self.patch(f"/api/parcours/{parcours['id']}", {"include_dnf": False})
        stops = self.inputs(parcours["id"])["days"][0]["stops"]
        self.assertEqual([s["key"] for s in stops], ["GC1"])

    def test_two_dnfs_the_same_day_make_one_stop(self):
        # Deux logs DNF le même jour sur la même cache (artifacte ou seconde
        # tentative) : une seule étape, comme la trouvaille — le premier
        # essai (plus petit log_id) fait foi.
        self.find("GC1", "2025-07-20")
        self.logs((12, "GC1", "2025-07-12", 3, ME),
                  (10, "GC1", "2025-07-12", 3, ME),
                  (11, "GC1", "2025-07-13", 3, ME))   # autre jour : étape propre
        db.session.commit()
        payload = self.inputs(self.create(date_end="2025-07-13")["id"])
        first, second = payload["days"]
        self.assertEqual([(s["key"], s["kind"]) for s in first["stops"]], [("dnf:10", "dnf")])
        self.assertEqual([(s["key"], s["kind"]) for s in second["stops"]], [("dnf:11", "dnf")])
        self.assertEqual(payload["counts"]["dnf"], 2)

    def test_lab_stops_carry_their_local_time(self):
        collection = LabCollection(uid="default", revision=1)
        db.session.add(collection)
        db.session.flush()
        common = dict(collection_id=collection.id, coordinate_status=LabDiscovery.COORD_RESOLVED,
                      latitude=45.3, longitude=5.3, adventure_title="Aventure")
        db.session.add(LabDiscovery(local_uid="l1", stage_uuid="u1", stage_title="Étape 1",
                                    found_date=date(2025, 7, 12), date_basis="source_offset",
                                    date_precision="instant", source_date_text="2025-07-12T10:42:00-07:00",
                                    **common))
        db.session.add(LabDiscovery(local_uid="l2", stage_title="Étape 2", found_date=date(2025, 7, 12),
                                    **common))
        db.session.add(LabDiscovery(local_uid="l3", stage_title="Hors plage", found_date=date(2025, 8, 1),
                                    **common))
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        stops = self.inputs(parcours["id"])["days"][0]["stops"]
        self.assertEqual([(s["key"], s["kind"], s["localTime"]) for s in stops],
                         [("lab:l2", "lab", None), ("lab:u1", "lab", "10:42:00")])
        self.assertEqual(stops[1]["adventure"], "Aventure")

        self.patch(f"/api/parcours/{parcours['id']}", {"include_labs": False})
        self.assertEqual(self.inputs(parcours["id"])["days"][0]["stops"], [])

    def test_lab_stops_borrow_country_and_state_from_a_nearby_find(self):
        # Pays et région d'une étape Lab : ceux de la géocache de la base la
        # plus proche (≤ 10 km), comme en mode Normal — les GPX Lab2Gpx n'en
        # portent pas. Le verdict « tout en France » du fond automatique de
        # la vue 3D et les panneaux Stats en dépendent. Au-delà : inconnu.
        collection = LabCollection(uid="default", revision=1)
        db.session.add(collection)
        db.session.flush()
        common = dict(collection_id=collection.id, coordinate_status=LabDiscovery.COORD_RESOLVED,
                      adventure_title="Aventure", found_date=date(2025, 7, 12))
        db.session.add(LabDiscovery(local_uid="l1", stage_uuid="u1", stage_title="Près",
                                    latitude=45.301, longitude=5.301, **common))
        db.session.add(LabDiscovery(local_uid="l2", stage_uuid="u2", stage_title="Loin",
                                    latitude=46.5, longitude=6.5, **common))
        db.session.add(Geocache(gc_code="GCNEAR", cache_name="Proche", latitude=45.3, longitude=5.3,
                                found=True, country="France", state="Isère",
                                date_find=datetime(2020, 1, 1)))
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        stops = {s["key"]: s for s in self.inputs(parcours["id"])["days"][0]["stops"]}
        self.assertEqual((stops["lab:u1"]["country"], stops["lab:u1"]["state"]), ("France", "Isère"))
        self.assertEqual((stops["lab:u2"]["country"], stops["lab:u2"]["state"]), (None, None))

    def test_stop_positions_follow_cache_position(self):
        # Fiches lues par le favori : publiées + corrigées (mystery résolue),
        # publiées seules, position saisie à la main.
        self.find("GC1", "2025-07-12", lat=45.01, lon=5.01, cache_type="Unknown Cache")
        self.find("GC3", "2025-07-20", lat=45.03, lon=5.03)   # DNF trouvée plus tard
        self.logs((10, "GC2", "2025-07-12", 3, ME),
                  (11, "GC3", "2025-07-12", 3, ME),
                  (12, "GC4", "2025-07-12", 3, ME))
        collection = db.session.query(LogCollection).one()
        common = dict(collection_id=collection.id, cache_type="Unknown Cache")
        db.session.add_all([
            CacheRef(gc_code="GC1", latitude=45.0, longitude=5.0,
                     corrected_latitude=45.01, corrected_longitude=5.01, **common),
            CacheRef(gc_code="GC2", latitude=45.0, longitude=5.0,
                     corrected_latitude=45.02, corrected_longitude=5.02, **common),
            CacheRef(gc_code="GC3", latitude=45.0, longitude=5.0, **common),
            CacheRef(gc_code="GC4", latitude=45.04, longitude=5.04,
                     coordinate_source="user_correction", **common),
        ])
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        stops = {s["key"]: s for s in self.inputs(parcours["id"])["days"][0]["stops"]}
        self.assertEqual({key: (s["lat"], s["posSource"]) for key, s in stops.items()}, {
            "GC1": (45.01, "corrected"),
            "dnf:10": (45.02, "corrected"),
            # Le My Finds passe avant les publiées de la fiche.
            "dnf:11": (45.03, None),
            "dnf:12": (45.04, "manual"),
        })

    def test_favorite_and_cache_facts(self):
        # PF donné : log de trouvaille du jour ; total de PF et trouvailles
        # de la fiche, datés de l'export qui les porte.
        self.find("GC1", "2025-07-12")
        self.find("GC2", "2025-07-12")
        self.logs((10, "GC1", "2025-07-12", 2, ME), (11, "GC2", "2025-07-12", 2, ME),
                  (12, "GC3", "2025-07-12", 3, ME))
        db.session.query(LogEvent).filter_by(log_id=10).one().favorite = True
        collection = db.session.query(LogCollection).one()
        db.session.add_all([
            CacheRef(collection_id=collection.id, gc_code="GC1", favorite_points=87, found_count=1505,
                     source_exported_at=datetime(2026, 11, 21, 8, 30)),
            CacheRef(collection_id=collection.id, gc_code="GC3", latitude=45.0, longitude=5.0,
                     found_count=4, updated_at=datetime(2026, 11, 20)),
        ])
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        stops = {s["key"]: s for s in self.inputs(parcours["id"])["days"][0]["stops"]}
        facts = {key: (s["favorite"], s["favoritePoints"], s["foundCount"], s["factsAt"])
                 for key, s in stops.items()}
        self.assertEqual(facts, {
            "GC1": (True, 87, 1505, "2026-11-21"),
            "GC2": (False, None, None, None),
            "dnf:12": (False, None, 4, "2026-11-20"),
        })

    def test_stop_container_and_placed_date_for_the_cache_card(self):
        # Taille et date de pose : la fiche relue par le favori prime, le
        # My Finds sert de repli ; les DNF n'ont souvent que la fiche relue.
        self.find("GC1", "2025-07-12")
        self.find("GC2", "2025-07-12")
        self.logs((10, "GC3", "2025-07-12", 3, ME))
        rows = {row.gc_code: row for row in db.session.query(Geocache).all()}
        rows["GC1"].container = " Micro "
        rows["GC1"].published_date = datetime(2008, 4, 21)
        rows["GC2"].container = "Small"
        rows["GC2"].published_date = datetime(2012, 9, 3)
        collection = db.session.query(LogCollection).one()
        db.session.add_all([
            CacheRef(collection_id=collection.id, gc_code="GC2", container="Regular", placed_date=date(2011, 6, 18)),
            CacheRef(collection_id=collection.id, gc_code="GC3", latitude=45.0, longitude=5.0,
                     container="Large", placed_date=date(2001, 2, 14)),
        ])
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        stops = {s["key"]: s for s in self.inputs(parcours["id"])["days"][0]["stops"]}
        self.assertEqual({key: (s["container"], s["placedDate"]) for key, s in stops.items()}, {
            "GC1": ("Micro", "2008-04-21"),
            "GC2": ("Regular", "2011-06-18"),
            "dnf:10": ("Large", "2001-02-14"),
        })

    def test_stop_country_state_attributes_for_stats_panels(self):
        # Panneaux Stats de la page : pays, région et attributs comme les
        # trouvailles de la carte principale — My Finds d'abord, la fiche
        # relue par le favori complète, attributs compris (illisibles des
        # deux côtés → None).
        self.find("GC1", "2025-07-12")
        self.find("GC2", "2025-07-12")
        self.logs((10, "GC3", "2025-07-12", 3, ME))
        rows = {row.gc_code: row for row in db.session.query(Geocache).all()}
        rows["GC1"].country, rows["GC1"].state = "France", "Isère"
        rows["GC1"].attributes = '[{"id": "1", "name": "Dogs", "inc": "1"}]'
        rows["GC2"].attributes = "pas du JSON"
        collection = db.session.query(LogCollection).one()
        db.session.add_all([
            CacheRef(collection_id=collection.id, gc_code="GC2", country="Germany", state="Bayern"),
            CacheRef(collection_id=collection.id, gc_code="GC3", latitude=45.0, longitude=5.0,
                     country="Italy", state="Piemonte",
                     attributes='[{"id":"24","name":"Wheelchair accessible","inc":"0"}]'),
            CacheRef(collection_id=collection.id, gc_code="GC1", attributes='[]'),
        ])
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        stops = {s["key"]: s for s in self.inputs(parcours["id"])["days"][0]["stops"]}
        self.assertEqual({key: (s["country"], s["state"], s["attributes"]) for key, s in stops.items()}, {
            "GC1": ("France", "Isère", [{"id": "1", "name": "Dogs", "inc": "1"}]),
            "GC2": ("Germany", "Bayern", None),
            "dnf:10": ("Italy", "Piemonte", [{"id": "24", "name": "Wheelchair accessible", "inc": "0"}]),
        })

    def test_stop_owner_for_the_cache_card(self):
        # Fiche des caches : « placée par » du My Finds, sinon propriétaire
        # lu par le favori, sinon compte propriétaire du GPX.
        self.find("GC1", "2025-07-12")
        self.find("GC2", "2025-07-12")
        self.find("GC3", "2025-07-12")
        rows = {row.gc_code: row for row in db.session.query(Geocache).all()}
        rows["GC1"].placed_by, rows["GC1"].owner = "Famille Dupont", "dupont42"
        rows["GC2"].owner = "solo"
        self.logs((10, "GC1", "2025-07-12", 2, ME), (11, "GC2", "2025-07-12", 2, ME),
                  (12, "GC3", "2025-07-12", 2, ME), (13, "GC4", "2025-07-12", 3, ME))
        collection = db.session.query(LogCollection).one()
        db.session.add_all([
            CacheRef(collection_id=collection.id, gc_code="GC2", owner_name="Solo Team"),
            CacheRef(collection_id=collection.id, gc_code="GC4", latitude=45.0, longitude=5.0,
                     owner_name="Poseur DNF"),
        ])
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        stops = {s["key"]: s for s in self.inputs(parcours["id"])["days"][0]["stops"]}
        self.assertEqual({key: s["owner"] for key, s in stops.items()}, {
            "GC1": "Famille Dupont",
            "GC2": "Solo Team",
            "GC3": None,
            "dnf:13": "Poseur DNF",
        })

    def test_parkings_of_the_parcours_caches(self):
        self.find("GC1", "2025-07-12")
        self.find("GC9", "2025-08-01")      # hors du parcours
        self.logs((10, "GC1", "2025-07-12", 2, ME))
        collection = db.session.query(LogCollection).one()
        db.session.add_all([
            CacheWaypoint(collection_id=collection.id, gc_code="GC1", kind="parking", name="P1",
                          latitude=45.1, longitude=5.1),
            CacheWaypoint(collection_id=collection.id, gc_code="GC9", kind="parking", name="P9",
                          latitude=45.9, longitude=5.9),
        ])
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        self.assertEqual(self.inputs(parcours["id"])["parkings"],
                         [{"code": "GC1", "name": "P1", "lat": 45.1, "lon": 5.1}])

    def test_finds_extent_for_the_creation_form(self):
        self.assertEqual(self.get("/api/parcours").get_json()["finds"], {"first": None, "last": None})
        self.find("GC1", "2024-03-02")
        self.find("GC2", "2025-07-13")
        db.session.commit()
        self.assertEqual(self.get("/api/parcours").get_json()["finds"],
                         {"first": "2024-03-02", "last": "2025-07-13"})

    def test_unknown_parcours(self):
        self.assertEqual(self.get("/api/parcours/999/inputs").status_code, 404)


class CollectRequestTests(_Base):
    """Compléter depuis geocaching.com : demande de collecte limitée aux
    caches du parcours (§ 15.3 du plan)."""

    def setUp(self):
        super().setUp()
        import blueprints.gc_logs as gc_logs_mod
        patcher = mock.patch.object(gc_logs_mod, "PENDING_ROOT", Path(self.tmpdir.name) / "pending")
        patcher.start()
        self.addCleanup(patcher.stop)
        self.gc_logs = gc_logs_mod

    def collect(self, parcours_id):
        response = self.get(f"/api/parcours/{parcours_id}/collect")
        self.assertEqual(response.status_code, 200)
        return response.get_json()

    def test_request_lifecycle(self):
        self.find("GC1", "2025-07-12")
        self.find("GC2", "2025-07-12")
        self.find("GC9", "2025-08-01")                     # hors plage
        self.logs((10, "GC3", "2025-07-12", 3, ME))        # DNF
        collection = db.session.query(LogCollection).one()
        db.session.add(CacheRef(collection_id=collection.id, gc_code="GC1",
                                latitude=45.0, longitude=5.0, source_format="mygcflow-logs"))
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        state = self.collect(parcours["id"])
        self.assertEqual((state["total"], state["unread"], state["request"]), (3, 2, None))

        response = self.post(f"/api/parcours/{parcours['id']}/collect", {"mode": "unread"})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["request"]["count"], 2)
        asked = self.gc_logs.current_collect_request()
        self.assertEqual((asked["codes"], asked["label"], asked["parcours_id"]),
                         (["GC2", "GC3"], "Vacances", parcours["id"]))

        # Un autre parcours voit la demande en attente, sans pouvoir la retirer.
        other = self.create(name="Autre")
        self.assertEqual(self.collect(other["id"])["otherRequest"], "Vacances")
        self.delete(f"/api/parcours/{other['id']}/collect")
        self.assertIsNotNone(self.gc_logs.current_collect_request())

        response = self.post(f"/api/parcours/{parcours['id']}/collect", {"mode": "all"})
        self.assertEqual(response.get_json()["request"]["count"], 3)
        response = self.delete(f"/api/parcours/{parcours['id']}/collect")
        self.assertIsNone(response.get_json()["request"])
        self.assertIsNone(self.gc_logs.current_collect_request())

    def test_deleting_the_parcours_cancels_its_request(self):
        self.find("GC1", "2025-07-12")
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        self.post(f"/api/parcours/{parcours['id']}/collect", {"mode": "all"})
        self.assertIsNotNone(self.gc_logs.current_collect_request())
        # Sans ce retrait, la demande resterait servie au favori jusqu'à
        # expiration alors que son parcours n'existe plus.
        self.delete(f"/api/parcours/{parcours['id']}")
        self.assertIsNone(self.gc_logs.current_collect_request())

        # La demande d'un autre parcours, elle, survit à la suppression.
        asker = self.create(name="Demande")
        other = self.create(name="Étranger")
        self.post(f"/api/parcours/{asker['id']}/collect", {"mode": "all"})
        self.delete(f"/api/parcours/{other['id']}")
        self.assertIsNotNone(self.gc_logs.current_collect_request())

    def test_refusals(self):
        self.find("GC1", "2025-07-12")
        self.find("GC2", "2025-07-12")
        db.session.commit()
        parcours = self.create(date_end="2025-07-12")
        url = f"/api/parcours/{parcours['id']}/collect"
        self.assertEqual(self.post(url, {"mode": "rien"}).status_code, 400)
        with mock.patch.object(self.gc_logs, "MAX_COLLECT_CODES", 1):
            self.assertEqual(self.post(url, {"mode": "all"}).status_code, 400)
        empty = self.create(name="Vide", date_start="2024-01-01", date_end="2024-01-02")
        self.assertEqual(self.post(f"/api/parcours/{empty['id']}/collect", {}).status_code, 400)
        self.assertEqual(self.get("/api/parcours/999/collect").status_code, 404)
        self.assertIsNone(self.gc_logs.current_collect_request())


class LabsRequestTests(_Base):
    """Section « Adventure Lab » d'Enrichir : Labs des dates du parcours et
    demande de collecte limitée à ces dates, lue par le favori Labs."""

    def setUp(self):
        super().setUp()
        import blueprints.labs as labs_mod
        patcher = mock.patch.object(labs_mod, "PENDING_ROOT", Path(self.tmpdir.name) / "pending_labs")
        patcher.start()
        self.addCleanup(patcher.stop)
        self.labs = labs_mod

    def state(self, parcours_id):
        response = self.get(f"/api/parcours/{parcours_id}/labs")
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def test_counts_the_labs_of_its_dates(self):
        collection = LabCollection(uid="default", revision=3)
        db.session.add(collection)
        db.session.flush()
        placed = dict(collection_id=collection.id, coordinate_status=LabDiscovery.COORD_RESOLVED,
                      latitude=45.3, longitude=5.3)
        db.session.add(LabDiscovery(local_uid="l1", adventure_uuid="a1", found_date=date(2025, 7, 12), **placed))
        db.session.add(LabDiscovery(local_uid="l2", adventure_uuid="a1", found_date=date(2025, 7, 13), **placed))
        db.session.add(LabDiscovery(local_uid="l3", adventure_uuid="a2", found_date=date(2025, 7, 13),
                                    collection_id=collection.id))                        # sans position
        db.session.add(LabDiscovery(local_uid="l4", adventure_uuid="a3", found_date=date(2025, 8, 1),
                                    collection_id=collection.id))                        # hors plage
        db.session.commit()
        parcours = self.create()
        state = self.state(parcours["id"])
        self.assertEqual((state["ready"], state["unresolved"], state["fetchable"]), (2, 1, 1))
        self.assertEqual((state["date_start"], state["date_end"]), ("2025-07-12", "2025-07-13"))
        self.assertEqual(state["revision"], 3)
        self.assertTrue(state["include_labs"])
        self.assertIsNone(state["request"])
        self.assertIsNone(state["active_task"])

    def test_without_collection(self):
        state = self.state(self.create()["id"])
        self.assertEqual((state["ready"], state["unresolved"], state["fetchable"], state["revision"]),
                         (0, 0, 0, 0))

    def test_request_lifecycle(self):
        parcours = self.create()
        response = self.post(f"/api/parcours/{parcours['id']}/labs/collect", {"fetch_coords": False})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertFalse(response.get_json()["request"]["fetch_coords"])
        asked = self.labs.current_labs_request()
        self.assertEqual((asked["label"], asked["parcours_id"], asked["date_start"], asked["date_end"]),
                         ("Vacances", parcours["id"], "2025-07-12", "2025-07-13"))

        # Un autre parcours voit la demande en attente, sans pouvoir la retirer.
        other = self.create(name="Autre", date_start="2025-08-01", date_end="2025-08-01")
        self.assertEqual(self.state(other["id"])["otherRequest"], "Vacances")
        self.delete(f"/api/parcours/{other['id']}/labs/collect")
        self.assertIsNotNone(self.labs.current_labs_request())

        # Par défaut, les positions sont demandées à lab2gpx.
        response = self.post(f"/api/parcours/{parcours['id']}/labs/collect", {})
        self.assertTrue(response.get_json()["request"]["fetch_coords"])
        response = self.delete(f"/api/parcours/{parcours['id']}/labs/collect")
        self.assertIsNone(response.get_json()["request"])
        self.assertIsNone(self.labs.current_labs_request())

    def test_deleting_the_parcours_cancels_its_request(self):
        parcours = self.create()
        self.post(f"/api/parcours/{parcours['id']}/labs/collect", {})
        self.delete(f"/api/parcours/{parcours['id']}")
        self.assertIsNone(self.labs.current_labs_request())

    def test_refusals(self):
        parcours = self.create()
        url = f"/api/parcours/{parcours['id']}/labs/collect"
        self.assertEqual(self.post(url, {"fetch_coords": "oui"}).status_code, 400)
        self.assertEqual(self.get("/api/parcours/999/labs").status_code, 404)
        self.assertEqual(self.post("/api/parcours/999/labs/collect", {}).status_code, 404)
        self.assertIsNone(self.labs.current_labs_request())

    def test_expired_request_is_forgotten(self):
        parcours = self.create()
        self.post(f"/api/parcours/{parcours['id']}/labs/collect", {})
        with mock.patch.object(self.labs, "LABS_REQUEST_TTL_SECONDS", -1):
            self.assertIsNone(self.labs.current_labs_request())
        self.assertIsNone(self.state(parcours["id"])["request"])


class AdjustmentTests(_Base):
    def patch(self, url, json):
        return self.client.patch(url, json=json, headers={"Origin": HOST}, base_url=HOST)

    def test_overrides_are_patched_cleared_and_served_with_the_inputs(self):
        pid = self.create()["id"]
        response = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "GC1", "rank": 2, "pinnedTime": "10:15", "visitMin": 45},
            {"key": "GC2", "excluded": True, "day": "2025-07-13", "legMode": "car"},
            {"key": "GC3", "position": {"lat": 45.1234567, "lon": 5.5}},
        ]})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["overrides"], [
            {"key": "GC1", "rank": 2, "pinnedTime": "10:15", "day": None, "excluded": False,
             "legMode": None, "visitMin": 45, "position": None, "infoCard": None, "via": None, "plannedOff": None},
            {"key": "GC2", "rank": None, "pinnedTime": None, "day": "2025-07-13", "excluded": True,
             "legMode": "car", "visitMin": None, "position": None, "infoCard": None, "via": None, "plannedOff": None},
            {"key": "GC3", "rank": None, "pinnedTime": None, "day": None, "excluded": False,
             "legMode": None, "visitMin": None, "position": {"lat": 45.123457, "lon": 5.5}, "infoCard": None, "via": None, "plannedOff": None},
        ])
        # Patch partiel ; une étape sans plus d'ajustement perd sa ligne.
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "GC1", "rank": None},
            {"key": "GC2", "excluded": False, "day": None, "legMode": None},
            {"key": "GC3", "position": None},
        ]}).get_json()
        self.assertEqual(payload["overrides"], [
            {"key": "GC1", "rank": None, "pinnedTime": "10:15", "day": None, "excluded": False,
             "legMode": None, "visitMin": 45, "position": None, "infoCard": None, "via": None, "plannedOff": None}])
        # Points de passage d'un trajet : gardés dans l'ordre, arrondis au
        # 1e-6° ; [] les efface, et la ligne qui n'a plus qu'eux disparaît.
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "via": [[5.12345678, 45.1], [5.2, 45.2, "line"]]},
        ]}).get_json()
        leg = next(o for o in payload["overrides"] if o["key"] == "leg:GC1>GC2")
        # Liaison imposée d'un point (`line` / `route`) : gardée.
        self.assertEqual(leg["via"], [[5.123457, 45.1], [5.2, 45.2, "line"]])
        self.assertIsNone(leg["legMode"])
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "legMode": "walk"}]}).get_json()
        leg = next(o for o in payload["overrides"] if o["key"] == "leg:GC1>GC2")
        self.assertEqual((leg["legMode"], len(leg["via"])), ("walk", 2))
        # Le plafond exact est accepté (un sentier dessiné à la main peut en
        # compter bien plus que les 25 d'origine).
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "via": [[5, 45]] * store.MAX_VIA_POINTS}]}).get_json()
        leg = next(o for o in payload["overrides"] if o["key"] == "leg:GC1>GC2")
        self.assertEqual(len(leg["via"]), store.MAX_VIA_POINTS)
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "leg:GC1>GC2", "via": [], "legMode": None}]}).get_json()
        self.assertFalse(any(o["key"] == "leg:GC1>GC2" for o in payload["overrides"]))
        # Train, ferry, avion : sur un trajet comme entre deux journées ; une
        # ligne vidée champ par champ (annulation) disparaît.
        url = f"/api/parcours/{pid}/overrides"
        orphans = store.count_orphaned_gc_overrides(db.session, pid)
        for mode in ("train", "ferry", "plane"):
            payload = self.patch(url, {"overrides": [
                {"key": "leg:GC1>GC2", "legMode": mode}, {"key": "night:2025-07-13", "legMode": mode}]}).get_json()
            modes = {o["key"]: o["legMode"] for o in payload["overrides"]}
            self.assertEqual((modes["leg:GC1>GC2"], modes["night:2025-07-13"]), (mode, mode))
        # Nuit imposée (deux aéroports à la suite sans vol) : entre deux
        # journées seulement.
        payload = self.patch(url, {"overrides": [{"key": "night:2025-07-13", "legMode": "night"}]}).get_json()
        self.assertIn(("night:2025-07-13", "night"), [(o["key"], o["legMode"]) for o in payload["overrides"]])
        # Ni l'un ni l'autre ne vise une trouvaille absente de la base.
        self.assertEqual(store.count_orphaned_gc_overrides(db.session, pid), orphans)
        empty = {"rank": None, "pinnedTime": None, "day": None, "excluded": False, "legMode": None, "visitMin": None,
                 "position": None, "infoCard": None, "via": None, "plannedOff": None}
        payload = self.patch(url, {"overrides": [
            {"key": "leg:GC1>GC2", **empty}, {"key": "night:2025-07-13", **empty}]}).get_json()
        self.assertFalse(any(o["key"].startswith(("leg:", "night:")) for o in payload["overrides"]))
        # Fiche forcée ou masquée : posée, gardée au patch partiel, effacée
        # par null — une étape qui n'a plus que cela garde sa ligne.
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "GC1", "infoCard": "force"},
        ]}).get_json()
        self.assertEqual(payload["overrides"][0]["infoCard"], "force")
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "GC1", "infoCard": "hide"},
        ]}).get_json()
        self.assertEqual(payload["overrides"][0]["infoCard"], "hide")
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "GC4", "infoCard": "hide"},
        ]}).get_json()
        self.assertEqual([o["key"] for o in payload["overrides"]], ["GC1", "GC4"])
        payload = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "GC4", "infoCard": None, "via": None, "plannedOff": None},
        ]}).get_json()
        self.assertEqual([o["key"] for o in payload["overrides"]], ["GC1"])
        inputs = self.get(f"/api/parcours/{pid}/inputs").get_json()
        self.assertEqual([o["key"] for o in inputs["overrides"]], ["GC1"])
        self.assertEqual(inputs["places"], [])
        cleared = self.client.delete(f"/api/parcours/{pid}/overrides", headers={"Origin": HOST}, base_url=HOST)
        self.assertEqual(cleared.get_json()["overrides"], [])

    def test_adjustments_reread_stays_light_and_patch_answers_overrides_only(self):
        pid = self.create()["id"]
        self.post(f"/api/parcours/{pid}/places",
                  {"kind": "place", "name": "Vue", "lat": 45.9, "lon": 6.1, "date": "2025-07-12"})
        light = self.get(f"/api/parcours/{pid}/adjustments").get_json()
        # Relecture de geste : ni journées reconstruites, ni points de traces.
        self.assertTrue(light["success"])
        for field in ("overrides", "places", "photos", "cameras"):
            self.assertIn(field, light)
        for field in ("tracks", "days", "parcours", "parkings", "counts"):
            self.assertNotIn(field, light)
        self.assertEqual([p["name"] for p in light["places"]], ["Vue"])
        with_tracks = self.get(f"/api/parcours/{pid}/adjustments?tracks=1").get_json()
        self.assertIn("tracks", with_tracks)
        # La réponse d'une écriture ne porte que les ajustements.
        patched = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [{"key": "GC1", "rank": 1}]}).get_json()
        self.assertEqual(sorted(patched.keys()), ["overrides", "success"])
        cleared = self.delete(f"/api/parcours/{pid}/overrides").get_json()
        self.assertEqual(sorted(cleared.keys()), ["overrides", "success"])

    def test_invalid_overrides_change_nothing(self):
        pid = self.create()["id"]
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [{"key": "GC1", "rank": 1}]})
        cases = [
            ([{"key": "GC1", "rank": 5}, {"key": "GC2", "pinnedTime": "25:00"}], "time-invalid"),
            ([{"key": "GC1", "day": "2025-07-20"}], "day-out-of-range"),
            ([{"key": "", "rank": 1}], "override-invalid"),
            ([{"key": "GC1", "rank": -1}], "override-invalid"),
            ([{"key": "GC1", "rank": True}], "override-invalid"),
            ([{"key": "GC1", "excluded": "oui"}], "override-invalid"),
            ([{"key": "GC1", "legMode": "avion"}], "override-invalid"),
            # Entre deux journées : une date, un moyen de transport, rien d'autre.
            ([{"key": "night:2025-07-13", "legMode": "straight"}], "override-invalid"),
            ([{"key": "leg:GC1>GC2", "legMode": "night"}], "override-invalid"),
            ([{"key": "night:demain", "legMode": "plane"}], "override-invalid"),
            ([{"key": "night:2025-07-13", "legMode": "plane", "rank": 2}], "override-invalid"),
            ([{"key": "GC1", "infoCard": "toujours"}], "override-invalid"),
            ([{"key": "GC1", "infoCard": True}], "override-invalid"),
            ([{"key": "GC1", "visitMin": -5}], "override-invalid"),
            ([{"key": "GC1", "visitMin": 721}], "override-invalid"),
            ([{"key": "GC1", "position": {"lat": 91, "lon": 5}}], "override-invalid"),
            ([{"key": "GC1", "position": {"lat": 45}}], "override-invalid"),
            ([{"key": "GC1", "position": [45, 5]}], "override-invalid"),
            ([{"key": "GC1", "position": {"lat": True, "lon": 5}}], "override-invalid"),
            # Points de passage : trajets seulement, coordonnées valides, bornés.
            ([{"key": "GC1", "via": [[5, 45]]}], "override-invalid"),
            ([{"key": "leg:GC1>GC2", "via": [[5, 95]]}], "override-invalid"),
            ([{"key": "leg:GC1>GC2", "via": [[5]]}], "override-invalid"),
            ([{"key": "leg:GC1>GC2", "via": [[True, 45]]}], "override-invalid"),
            ([{"key": "leg:GC1>GC2", "via": "5,45"}], "override-invalid"),
            ([{"key": "leg:GC1>GC2", "via": [[5, 45]] * (store.MAX_VIA_POINTS + 1)}], "override-invalid"),
            ([{"key": "leg:GC1>GC2", "via": [[5, 45, "avion"]]}], "override-invalid"),
            ([{"key": "leg:GC1>GC2", "via": [[5, 45, None, 1]]}], "override-invalid"),
            ("pas une liste", "override-invalid"),
        ]
        for overrides, code in cases:
            response = self.patch(f"/api/parcours/{pid}/overrides", {"overrides": overrides})
            self.assertEqual(response.status_code, 400, overrides)
            self.assertEqual(response.get_json()["error"], code, overrides)
        # Tout ou rien : le rang 5 du premier cas n'a pas été écrit.
        inputs = self.get(f"/api/parcours/{pid}/inputs").get_json()
        self.assertEqual(inputs["overrides"][0]["rank"], 1)

    def test_via_limit_matches_shared_client_constant(self):
        # Pas de mécanisme de synchronisation entre Python et JS : le test est
        # le garde-fou qui empêche les deux plafonds de diverger.
        source = Path("static/js/parcours_via.mjs").read_text(encoding="utf-8")
        self.assertIn(f"export const MAX_VIA_POINTS = {store.MAX_VIA_POINTS};", source)

    def test_places_and_bases(self):
        pid = self.create()["id"]
        base = self.post(f"/api/parcours/{pid}/places",
                         {"kind": "base", "name": "Hôtel", "lat": 45.9, "lon": 6.12})
        self.assertEqual(base.status_code, 201, base.get_json())
        self.assertEqual(base.get_json()["place"]["date"], None)   # toutes les journées
        place = self.post(f"/api/parcours/{pid}/places", {
            "kind": "place", "name": "Belvédère", "lat": 45.85, "lon": 6.2,
            "date": "2025-07-13", "time": "16:30"}).get_json()["place"]
        self.assertEqual((place["kind"], place["time"]), ("place", "16:30"))
        for body, code in [
            ({"kind": "place", "name": "Sans date", "lat": 45, "lon": 6}, "place-invalid"),
            ({"kind": "hotel", "lat": 45, "lon": 6}, "place-invalid"),
            ({"kind": "base", "lat": 95, "lon": 6}, "place-invalid"),
            ({"kind": "base", "lat": 45, "lon": 6, "date": "2025-08-01"}, "day-out-of-range"),
        ]:
            response = self.post(f"/api/parcours/{pid}/places", body)
            self.assertEqual(response.get_json()["error"], code, body)
        updated = self.patch(f"/api/parcours/{pid}/places/{place['id']}", {"time": None, "name": "Vue"}).get_json()
        self.assertEqual((updated["place"]["time"], updated["place"]["name"]), (None, "Vue"))
        # Rôle d'une base : départ seul, retour seul ; « both » par défaut,
        # valeur inconnue refusée, un lieu garde toujours « both ».
        self.assertEqual(base.get_json()["place"]["role"], "both")
        self.assertEqual(place["role"], "both")
        base_id = base.get_json()["place"]["id"]
        updated = self.patch(f"/api/parcours/{pid}/places/{base_id}", {"role": "start"}).get_json()
        self.assertEqual(updated["place"]["role"], "start")
        response = self.patch(f"/api/parcours/{pid}/places/{base_id}", {"role": "milieu"})
        self.assertEqual(response.get_json()["error"], "place-invalid")
        converted = self.patch(f"/api/parcours/{pid}/places/{base_id}",
                               {"kind": "place", "date": "2025-07-12"}).get_json()
        self.assertEqual(converted["place"]["role"], "both")
        # Catégorie d'affichage : jeu fermé, icône libre seulement pour
        # « custom », effacée en quittant cette catégorie.
        parking = self.post(f"/api/parcours/{pid}/places", {
            "kind": "place", "name": "Parking", "lat": 45.9, "lon": 6.1,
            "date": "2025-07-12", "category": "parking", "icon": "ti-flag"}).get_json()["place"]
        self.assertEqual((parking["category"], parking["icon"]), ("parking", None))
        custom = self.post(f"/api/parcours/{pid}/places", {
            "kind": "place", "name": "Arbre remarquable", "lat": 45.9, "lon": 6.11,
            "date": "2025-07-12", "category": "custom", "icon": "ti-tree"}).get_json()["place"]
        self.assertEqual((custom["category"], custom["icon"]), ("custom", "ti-tree"))
        for category in ("station", "port", "airport"):
            hub = self.patch(f"/api/parcours/{pid}/places/{parking['id']}", {"category": category}).get_json()["place"]
            self.assertEqual((hub["category"], hub["icon"]), (category, None))
        for body in [
            {"kind": "place", "lat": 45, "lon": 6, "date": "2025-07-12", "category": "château"},
            {"kind": "place", "lat": 45, "lon": 6, "date": "2025-07-12", "category": "custom", "icon": "arbre"},
        ]:
            response = self.post(f"/api/parcours/{pid}/places", body)
            self.assertEqual(response.get_json()["error"], "place-invalid", body)
        demoted = self.patch(f"/api/parcours/{pid}/places/{custom['id']}", {"category": "viewpoint"}).get_json()
        self.assertEqual((demoted["place"]["category"], demoted["place"]["icon"]), ("viewpoint", None))
        self.assertEqual(len(self.get(f"/api/parcours/{pid}/inputs").get_json()["places"]), 4)
        self.assertEqual(self.delete(f"/api/parcours/{pid}/places/{place['id']}").status_code, 200)
        self.assertEqual(self.delete(f"/api/parcours/{pid}/places/{place['id']}").status_code, 404)
        # Le lieu d'un autre parcours n'est pas atteignable par celui-ci.
        other = self.create(name="Autre")["id"]
        self.assertEqual(self.delete(f"/api/parcours/{other}/places/{base.get_json()['place']['id']}").status_code, 404)

    def test_base_date_range(self):
        """Base « du 12 au 14 » : endDate bornée et cohérente, normalisée
        à NULL quand elle égale le début, forcée à NULL hors base, gardée à
        la duplication comme à l'export/import."""
        pid = self.create(date_end="2025-07-14")["id"]
        created = self.post(f"/api/parcours/{pid}/places", {
            "kind": "base", "name": "Hôtel trois nuits", "lat": 45.9, "lon": 6.12,
            "date": "2025-07-12", "endDate": "2025-07-14"})
        self.assertEqual(created.status_code, 201, created.get_json())
        base = created.get_json()["place"]
        self.assertEqual((base["date"], base["endDate"]), ("2025-07-12", "2025-07-14"))

        # Plage invalide : fin avant le début, fin hors du parcours, ou fin
        # sans début. Une base de toutes les journées ne peut donc pas
        # recevoir une fin sans gagner une date dans le même patch.
        for body, code in [
            ({"kind": "base", "lat": 45, "lon": 6, "date": "2025-07-13", "endDate": "2025-07-12"},
             "place-invalid"),
            ({"kind": "base", "lat": 45, "lon": 6, "date": "2025-07-12", "endDate": "2025-07-15"},
             "day-out-of-range"),
            ({"kind": "base", "lat": 45, "lon": 6, "endDate": "2025-07-13"}, "place-invalid"),
        ]:
            response = self.post(f"/api/parcours/{pid}/places", body)
            self.assertEqual(response.get_json()["error"], code, body)
        response = self.patch(f"/api/parcours/{pid}/places/{base['id']}",
                              {"date": "2025-07-13", "endDate": "2025-07-12"})
        self.assertEqual(response.get_json()["error"], "place-invalid")
        response = self.patch(f"/api/parcours/{pid}/places/{base['id']}", {"endDate": "pas-une-date"})
        self.assertEqual(response.get_json()["error"], "date-invalid")

        # Fin égale au début : acceptée mais normalisée à NULL (la plage
        # n'ajouterait rien). La fin du séjour peut ensuite être reposée.
        same = self.patch(f"/api/parcours/{pid}/places/{base['id']}",
                          {"endDate": "2025-07-12"}).get_json()["place"]
        self.assertIsNone(same["endDate"])
        ranged = self.patch(f"/api/parcours/{pid}/places/{base['id']}",
                            {"endDate": "2025-07-14"}).get_json()["place"]
        self.assertEqual(ranged["endDate"], "2025-07-14")

        # Passer à « toutes les journées » sans effacer la fin serait
        # incohérent : refusé. Les deux clés dans le même patch, accepté.
        response = self.patch(f"/api/parcours/{pid}/places/{base['id']}", {"date": None})
        self.assertEqual(response.get_json()["error"], "place-invalid")
        globalized = self.patch(f"/api/parcours/{pid}/places/{base['id']}",
                                {"date": None, "endDate": None}).get_json()["place"]
        self.assertEqual((globalized["date"], globalized["endDate"]), (None, None))
        ranged = self.patch(f"/api/parcours/{pid}/places/{base['id']}",
                            {"date": "2025-07-12", "endDate": "2025-07-14"}).get_json()["place"]
        self.assertEqual((ranged["date"], ranged["endDate"]), ("2025-07-12", "2025-07-14"))

        # Copie et export/import gardent la plage.
        copy = self.post(f"/api/parcours/{pid}/duplicate", {}).get_json()["parcours"]
        copied = self.get(f"/api/parcours/{copy['id']}/inputs").get_json()["places"][0]
        self.assertEqual((copied["date"], copied["endDate"]), ("2025-07-12", "2025-07-14"))
        exported = self.get(f"/api/parcours/{pid}/export").get_json()
        exported["parcours"]["name"] = "Plage réimportée"
        imported = self.post("/api/parcours/import", exported)
        self.assertEqual(imported.status_code, 201, imported.get_json())
        imported_places = self.get(
            f"/api/parcours/{imported.get_json()['parcours']['id']}/inputs").get_json()["places"]
        self.assertEqual((imported_places[0]["date"], imported_places[0]["endDate"]),
                         ("2025-07-12", "2025-07-14"))

        # Sur un lieu ou une géocache, endDate ne vaut rien : forcé à NULL.
        place = self.post(f"/api/parcours/{pid}/places", {
            "kind": "place", "name": "Vue", "lat": 45.8, "lon": 6.2,
            "date": "2025-07-12", "endDate": "2025-07-13"}).get_json()["place"]
        self.assertIsNone(place["endDate"])
        cache = self.post(f"/api/parcours/{pid}/places", {
            "kind": "cache", "name": "Oubliée", "lat": 45.8, "lon": 6.2,
            "date": "2025-07-12", "endDate": "2025-07-13"}).get_json()["place"]
        self.assertIsNone(cache["endDate"])

        # Base convertie en lieu : la fin de plage est effacée, comme le
        # rôle redevient « both ».
        converted = self.patch(f"/api/parcours/{pid}/places/{base['id']}", {"kind": "place"}).get_json()["place"]
        self.assertEqual((converted["kind"], converted["endDate"], converted["role"]), ("place", None, "both"))

    def test_manual_geocache(self):
        """Géocache ajoutée à la main (lieu de type « cache ») : code GC
        normalisé, type par défaut, nom ou code exigé, journée requise ;
        gardée à la duplication et à l'export."""
        pid = self.create()["id"]
        cache = self.post(f"/api/parcours/{pid}/places", {
            "kind": "cache", "name": "La cache oubliée", "code": " gc12ab ",
            "lat": 45.5, "lon": 6.5, "date": "2025-07-12", "time": "11:00",
            "category": "parking", "icon": "ti-flag"})
        self.assertEqual(cache.status_code, 201, cache.get_json())
        cache = cache.get_json()["place"]
        self.assertEqual((cache["kind"], cache["code"], cache["cacheType"], cache["time"]),
                         ("cache", "GC12AB", store.DEFAULT_CACHE_TYPE, "11:00"))
        # Ni catégorie ni icône : son repère est celui d'une trouvaille.
        self.assertEqual((cache["category"], cache["icon"]), ("other", None))
        coded = self.post(f"/api/parcours/{pid}/places", {
            "kind": "cache", "code": "GC9", "cacheType": "Multi-cache",
            "lat": 45.6, "lon": 6.6, "date": "2025-07-13"}).get_json()["place"]
        self.assertEqual((coded["name"], coded["cacheType"]), ("", "Multi-cache"))
        for body, code in [
            ({"kind": "cache", "lat": 45, "lon": 6, "date": "2025-07-12"}, "cache-name-empty"),
            ({"kind": "cache", "name": "X", "code": "AB12", "lat": 45, "lon": 6, "date": "2025-07-12"},
             "cache-code-invalid"),
            ({"kind": "cache", "name": "X", "lat": 45, "lon": 6}, "place-invalid"),
            ({"kind": "cache", "name": "X", "cacheType": "x" * 60, "lat": 45, "lon": 6,
              "date": "2025-07-12"}, "place-invalid"),
        ]:
            response = self.post(f"/api/parcours/{pid}/places", body)
            self.assertEqual(response.get_json()["error"], code, body)
        updated = self.patch(f"/api/parcours/{pid}/places/{cache['id']}",
                             {"code": "GC34", "cacheType": "Unknown Cache"}).get_json()["place"]
        self.assertEqual((updated["code"], updated["cacheType"]), ("GC34", "Unknown Cache"))
        # Vider le nom d'une géocache sans code : refusé.
        response = self.patch(f"/api/parcours/{pid}/places/{coded['id']}", {"code": None})
        self.assertEqual(response.get_json()["error"], "cache-name-empty")
        # Devenue un lieu, elle perd code et type.
        demoted = self.patch(f"/api/parcours/{pid}/places/{coded['id']}", {"kind": "place"}).get_json()
        self.assertEqual((demoted["place"]["code"], demoted["place"]["cacheType"]), (None, None))
        # Copie et export gardent code et type.
        copy = self.post(f"/api/parcours/{pid}/duplicate", {}).get_json()["parcours"]
        places = self.get(f"/api/parcours/{copy['id']}/inputs").get_json()["places"]
        self.assertIn(("cache", "GC34", "Unknown Cache"),
                      [(p["kind"], p["code"], p["cacheType"]) for p in places])
        document = self.get(f"/api/parcours/{pid}/export").get_json()
        imported = self.post("/api/parcours/import", document).get_json()["parcours"]
        places = self.get(f"/api/parcours/{imported['id']}/inputs").get_json()["places"]
        self.assertIn(("cache", "GC34", "Unknown Cache"),
                      [(p["kind"], p["code"], p["cacheType"]) for p in places])

    def test_cache_lookup(self):
        """Pré-remplissage de l'ajout à la main : ce que la base locale sait
        d'un code (My Finds, puis fiche lue par le favori)."""
        self.find("GCAAA1", "2025-06-01", lat=44.5, lon=4.5, cache_type="Multi-cache")
        db.session.commit()
        data = self.get("/api/parcours/cache-lookup?code=gcaaa1").get_json()["cache"]
        self.assertEqual(data, {"code": "GCAAA1", "known": True, "name": "Cache GCAAA1",
                                "type": "Multi-cache", "lat": 44.5, "lon": 4.5,
                                "foundOn": "2025-06-01"})
        unknown = self.get("/api/parcours/cache-lookup?code=GCZZZ9").get_json()["cache"]
        self.assertEqual((unknown["known"], unknown["lat"], unknown["foundOn"]), (False, None, None))
        response = self.get("/api/parcours/cache-lookup?code=hello")
        self.assertEqual((response.status_code, response.get_json()["error"]), (400, "cache-code-invalid"))

    def test_place_ids_are_not_reused(self):
        """AUTOINCREMENT (migration v26) : l'id d'un lieu supprimé n'est pas
        réattribué — ses ajustements, gardés pour qu'Annuler les restaure,
        ne passent pas au lieu suivant."""
        pid = self.create()["id"]
        gone = self.post(f"/api/parcours/{pid}/places", {"kind": "place", "name": "Vue",
                         "lat": 45, "lon": 6, "date": "2025-07-12"}).get_json()["place"]
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": f"place:{gone['id']}", "excluded": True, "pinnedTime": "09:00"}]})
        self.delete(f"/api/parcours/{pid}/places/{gone['id']}")
        fresh = self.post(f"/api/parcours/{pid}/places", {"kind": "place", "name": "Table",
                          "lat": 46, "lon": 7, "date": "2025-07-13"}).get_json()["place"]
        self.assertNotEqual(fresh["id"], gone["id"])
        # Le lieu nouveau est vierge ; l'orphelin du disparu survit pour
        # l'annulation de sa suppression. Lecture par /adjustments : en
        # session, c'est elle qui reflète les gestes — /inputs (l'ouverture
        # du parcours) purge les orphelins, l'annulation n'y survivant pas.
        overrides = self.get(f"/api/parcours/{pid}/adjustments").get_json()["overrides"]
        self.assertFalse(any(o["key"] == f"place:{fresh['id']}" for o in overrides))
        self.assertTrue(any(o["key"] == f"place:{gone['id']}" for o in overrides))

    def test_shrinking_the_range_reports_orphans_and_cleans_with_confirm(self):
        """Un rétrécissement qui laisserait des lieux ou des ajustements
        « journée » dehors est refusé sans `drop_orphans` ; avec, les lieux
        datés sont supprimés et la journée des ajustements effacée."""
        pid = self.create()["id"]
        self.post(f"/api/parcours/{pid}/places", {
            "kind": "place", "name": "Belvédère", "lat": 45.85, "lon": 6.2, "date": "2025-07-13"})
        # Une base de plage dont la fin sortirait de la nouvelle plage est
        # une orpheline au même titre qu'un lieu dont la date sort.
        self.post(f"/api/parcours/{pid}/places", {
            "kind": "base", "name": "Hôtel", "lat": 45.9, "lon": 6.12,
            "date": "2025-07-12", "endDate": "2025-07-13"})
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "GC1", "day": "2025-07-13"},
            {"key": "GC2", "day": "2025-07-13", "rank": 2}]})

        # Sans confirmation : refus détaillé, rien n'a bougé.
        refused = self.patch(f"/api/parcours/{pid}", {"date_end": "2025-07-12"})
        self.assertEqual(refused.status_code, 409)
        body = refused.get_json()
        self.assertEqual((body["error"], body["places"], body["days"]), ("out-of-range", 2, 2))
        parcours = self.get(f"/api/parcours/{pid}").get_json()["parcours"]
        self.assertEqual(parcours["date_end"], "2025-07-13")
        inputs = self.get(f"/api/parcours/{pid}/inputs").get_json()
        self.assertEqual(len(inputs["places"]), 2)
        self.assertEqual(len(inputs["overrides"]), 2)

        # Confirmé : lieu supprimé, journée effacée — GC2 garde son rang,
        # GC1 (qui n'avait que sa journée) perd sa ligne.
        ok = self.patch(f"/api/parcours/{pid}", {"date_end": "2025-07-12", "drop_orphans": True})
        self.assertEqual(ok.status_code, 200, ok.get_json())
        inputs = self.get(f"/api/parcours/{pid}/inputs").get_json()
        self.assertEqual(inputs["places"], [])
        self.assertEqual(len(inputs["overrides"]), 1)
        kept = inputs["overrides"][0]
        self.assertEqual((kept["key"], kept["day"], kept["rank"]), ("GC2", None, 2))

        # Un rétrécissement sans orphelin n'a pas besoin de la confirmation.
        pid = self.create(name="Sans lieu")["id"]
        ok = self.patch(f"/api/parcours/{pid}", {"date_end": "2025-07-12"})
        self.assertEqual(ok.status_code, 200, ok.get_json())

    def test_duplicate_export_import(self):
        pid = self.create()["id"]
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": "GC1", "rank": 1, "visitMin": 30},
            {"key": "GC2", "position": {"lat": 45.2, "lon": 5.2}}]})
        hotel = self.post(f"/api/parcours/{pid}/places",
                          {"kind": "base", "name": "Hôtel", "lat": 45.9, "lon": 6.12, "role": "end"}
                          ).get_json()["place"]
        resto = self.post(f"/api/parcours/{pid}/places",
                          {"kind": "place", "name": "Resto", "lat": 45.5, "lon": 6.5,
                           "date": "2025-07-12", "category": "custom", "icon": "ti-tree"}
                          ).get_json()["place"]
        # Un ajustement posé sur le lieu : sa clé « place:<id> » suit le
        # nouvel id du lieu copié ou importé, pas celui de la source.
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": f"place:{resto['id']}", "pinnedTime": "12:00", "legMode": "bike"}]})
        # Modes imposés de trajets (clé du segment) : leurs bouts « place:<id> »,
        # passage de base compris, suivent aussi les lieux recréés.
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": f"leg:GC1>place:{resto['id']}", "legMode": "car"},
            {"key": f"leg:place:{resto['id']}>place:{hotel['id']}:2025-07-12:end", "legMode": "walk",
             "via": [[5.3, 45.3]]}]})

        def leg_keys(inputs):
            places = {p["name"]: p["id"] for p in inputs["places"]}
            expected = {f"leg:GC1>place:{places['Resto']}": "car",
                        f"leg:place:{places['Resto']}>place:{places['Hôtel']}:2025-07-12:end": "walk"}
            found = {o["key"]: o["legMode"] for o in inputs["overrides"] if o["key"].startswith("leg:")}
            self.assertEqual(found, expected)
            # Points de passage : copiés avec le trajet.
            via = {o["key"]: o["via"] for o in inputs["overrides"] if o["key"].startswith("leg:")}
            self.assertEqual(via[f"leg:place:{places['Resto']}>place:{places['Hôtel']}:2025-07-12:end"], [[5.3, 45.3]])

        # Duplication : sélection, ajustements et lieux copiés.
        copy = self.post(f"/api/parcours/{pid}/duplicate", {})
        self.assertEqual(copy.status_code, 201, copy.get_json())
        copy = copy.get_json()["parcours"]
        self.assertTrue(copy["name"].endswith("(copie)"), copy["name"])
        inputs = self.get(f"/api/parcours/{copy['id']}/inputs").get_json()
        self.assertEqual(inputs["overrides"][0]["visitMin"], 30)
        self.assertEqual(inputs["overrides"][1]["position"], {"lat": 45.2, "lon": 5.2})
        self.assertEqual(inputs["places"][0]["role"], "end")
        self.assertEqual((inputs["places"][1]["category"], inputs["places"][1]["icon"]),
                         ("custom", "ti-tree"))
        place_override = next(o for o in inputs["overrides"] if o["key"].startswith("place:"))
        self.assertEqual(place_override["key"], f"place:{inputs['places'][1]['id']}")
        self.assertEqual((place_override["pinnedTime"], place_override["legMode"]), ("12:00", "bike"))
        leg_keys(inputs)

        # Export : le document porte tout le nécessaire.
        exported = self.get(f"/api/parcours/{pid}/export").get_json()
        self.assertEqual(exported["format"], "mygcflow-parcours")
        self.assertEqual(exported["version"], 1)
        self.assertEqual(len(exported["overrides"]), 5)
        self.assertEqual(len(exported["places"]), 2)

        # Import : le parcours recréé retrouve ajustements et lieux.
        exported["parcours"]["name"] = "Réimporté"
        imported = self.post("/api/parcours/import", exported)
        self.assertEqual(imported.status_code, 201, imported.get_json())
        nid = imported.get_json()["parcours"]["id"]
        inputs = self.get(f"/api/parcours/{nid}/inputs").get_json()
        self.assertEqual(inputs["overrides"][0]["key"], "GC1")
        self.assertEqual(inputs["overrides"][1]["position"], {"lat": 45.2, "lon": 5.2})
        self.assertEqual(inputs["places"][0]["name"], "Hôtel")
        place_override = next(o for o in inputs["overrides"] if o["key"].startswith("place:"))
        self.assertEqual(place_override["key"], f"place:{inputs['places'][1]['id']}")
        leg_keys(inputs)

        # Document invalide ou ajustement hors plage : rien n'est importé.
        for body in [{"format": "autre"}, {"parcours": {"name": "X"}},
                     {**exported, "overrides": [{"key": "GC1", "day": "2026-01-01"}]}]:
            response = self.post("/api/parcours/import", body)
            self.assertEqual(response.status_code, 400, body)
        names = [p["name"] for p in self.get("/api/parcours").get_json()["parcours"]]
        self.assertEqual(names.count("Réimporté"), 1)

    def test_a_failed_import_leaves_nothing_pending(self):
        """Tout ou rien, même hors contrat : deux ajustements sur la même
        clé violent l'unicité (IntegrityError, pas un ParcoursError) et la
        transaction est relâchée — la session ne garde rien en attente."""
        import parcours_store as store
        from sqlalchemy.exc import IntegrityError
        payload = {
            "format": "mygcflow-parcours", "version": 1,
            "parcours": {"name": "Doublon", "date_start": "2025-07-12",
                         "date_end": "2025-07-13"},
            "overrides": [{"key": "GC1", "rank": 0}, {"key": "GC1", "rank": 1}],
            "places": [{"kind": "place", "lat": 45, "lon": 6, "date": "2025-07-12"}],
        }
        with self.assertRaises(IntegrityError):
            store.import_parcours(db.session, payload)
        self.assertFalse(list(db.session.new))
        self.assertFalse(list(db.session.dirty))

    def test_import_drops_adjustments_of_places_deleted_before_export(self):
        """Les ajustements d'un lieu supprimé avant l'export restent dans le
        document sous leur clé « place:<id> » orpheline. À l'import, les
        lieux sont recréés sous de nouveaux ids : ces clés ne doivent être
        recollées sur rien — l'id réattribué les rattacherait à un lieu
        sans rapport (mauvaise étape ajustée, voire doublon sur l'unicité
        avec l'ajustement de ce lieu)."""
        pid = self.create()["id"]
        gone = self.post(f"/api/parcours/{pid}/places",
                         {"kind": "place", "name": "Disparu", "lat": 45.1, "lon": 6.1,
                          "date": "2025-07-12"}).get_json()["place"]
        resto = self.post(f"/api/parcours/{pid}/places",
                          {"kind": "place", "name": "Resto", "lat": 45.5, "lon": 6.5,
                           "date": "2025-07-12"}).get_json()["place"]
        hotel = self.post(f"/api/parcours/{pid}/places",
                          {"kind": "base", "name": "Hôtel", "lat": 45.9, "lon": 6.12}).get_json()["place"]
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": f"place:{gone['id']}", "pinnedTime": "10:00", "rank": 1},
            {"key": f"place:{resto['id']}", "pinnedTime": "12:00"},
            {"key": f"leg:GC1>place:{gone['id']}", "legMode": "car"},
            {"key": f"leg:place:{resto['id']}>place:{hotel['id']}:2025-07-12:end", "legMode": "walk"},
            {"key": "GC2", "rank": 2}]})
        self.assertEqual(self.delete(f"/api/parcours/{pid}/places/{gone['id']}").status_code, 200)

        exported = self.get(f"/api/parcours/{pid}/export").get_json()
        exported["parcours"]["name"] = "Réimporté"
        response = self.post("/api/parcours/import", exported)
        self.assertEqual(response.status_code, 201, response.get_json())
        inputs = self.get(f"/api/parcours/{response.get_json()['parcours']['id']}/inputs").get_json()

        keys = {o["key"] for o in inputs["overrides"]}
        places = {p["name"]: p["id"] for p in inputs["places"]}
        # Écartés : l'ajustement du lieu disparu et le mode du trajet vers lui.
        self.assertNotIn(f"place:{gone['id']}", keys)
        self.assertNotIn(f"leg:GC1>place:{gone['id']}", keys)
        # Recollés sur les lieux recréés : ajustement du lieu vivant, trajet
        # entre lieux vivants (passage de base compris), trouvaille inchangée.
        self.assertIn(f"place:{places['Resto']}", keys)
        self.assertIn(f"leg:place:{places['Resto']}>place:{places['Hôtel']}:2025-07-12:end", keys)
        self.assertIn("GC2", keys)
        resto_override = next(o for o in inputs["overrides"] if o["key"] == f"place:{places['Resto']}")
        self.assertEqual(resto_override["pinnedTime"], "12:00")
        self.assertIsNone(resto_override["rank"])

    def test_deleting_a_parcours_deletes_its_adjustments(self):
        pid = self.create()["id"]
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [{"key": "GC1", "rank": 1}]})
        self.post(f"/api/parcours/{pid}/places", {"kind": "base", "lat": 45, "lon": 6})
        self.delete(f"/api/parcours/{pid}")
        from models import ParcoursOverride, ParcoursPlace
        self.assertEqual(ParcoursOverride.query.count(), 0)
        self.assertEqual(ParcoursPlace.query.count(), 0)

    def test_parking_loop(self):
        """Boucle explicite d'un parking (lot « boucles parking ») : {keys,
        back, mode} validé et normalisé, servi parsé ; null hors catégorie
        « parking », formes invalides refusées ; clés « place:<id> »
        recollées à la duplication et à l'import."""
        pid = self.create()["id"]
        parking = self.post(f"/api/parcours/{pid}/places", {
            "kind": "place", "name": "Parking du lac", "lat": 45.9, "lon": 6.1,
            "date": "2025-07-12", "category": "parking",
            "loop": {"keys": ["GCPAR01", "GCPAR02", "GCPAR01"], "back": False, "mode": "bike"}})
        self.assertEqual(parking.status_code, 201, parking.get_json())
        parking = parking.get_json()["place"]
        # Normalisé : doublon retiré, servi parsé.
        self.assertEqual(parking["loop"], {"keys": ["GCPAR01", "GCPAR02"], "back": False, "mode": "bike"})

        # Défauts : retour à la voiture, à pied.
        bare = self.post(f"/api/parcours/{pid}/places", {
            "kind": "place", "name": "P2", "lat": 45.9, "lon": 6.11,
            "date": "2025-07-12", "category": "parking", "loop": {"keys": ["GCPAR03"]}}).get_json()["place"]
        self.assertEqual(bare["loop"], {"keys": ["GCPAR03"], "back": True, "mode": "walk"})

        # Mise à jour : la boucle change, puis est retirée (null).
        updated = self.patch(f"/api/parcours/{pid}/places/{parking['id']}",
                             {"loop": {"keys": ["GCPAR01"], "mode": "walk"}}).get_json()["place"]
        self.assertEqual(updated["loop"], {"keys": ["GCPAR01"], "back": True, "mode": "walk"})
        updated = self.patch(f"/api/parcours/{pid}/places/{parking['id']}", {"loop": None}).get_json()["place"]
        self.assertIsNone(updated["loop"])

        # Formes invalides : refusées.
        for loop in [{"keys": "GCPAR01"}, {"keys": [""]}, {"keys": [None]}, {"keys": ["x" * 121]},
                     {"keys": ["GC1"] * 201}, {"keys": [], "back": "oui"}, {"keys": [], "mode": "car"},
                     "à pied", 42]:
            response = self.patch(f"/api/parcours/{pid}/places/{parking['id']}", {"loop": loop})
            self.assertEqual(response.get_json()["error"], "place-invalid", loop)

        # Hors catégorie « parking » ou kind « place » : forcé à null.
        viewpoint = self.post(f"/api/parcours/{pid}/places", {
            "kind": "place", "name": "Vue", "lat": 45.9, "lon": 6.12,
            "date": "2025-07-12", "category": "viewpoint",
            "loop": {"keys": ["GCPAR01"]}}).get_json()["place"]
        self.assertIsNone(viewpoint["loop"])
        base = self.post(f"/api/parcours/{pid}/places", {
            "kind": "base", "name": "P3", "lat": 45.9, "lon": 6.13, "category": "parking",
            "loop": {"keys": ["GCPAR01"]}}).get_json()["place"]
        self.assertIsNone(base["loop"])
        # Quitter la catégorie « parking » efface la boucle du lieu.
        demoted = self.patch(f"/api/parcours/{pid}/places/{bare['id']}", {"category": "meal"}).get_json()["place"]
        self.assertIsNone(demoted["loop"])

        # Géocache ajoutée à la main membre d'une boucle : sa clé
        # « place:<id> » est recollée sur le lieu copié ou importé.
        cache = self.post(f"/api/parcours/{pid}/places", {
            "kind": "cache", "name": "Oubliée", "lat": 45.5, "lon": 6.5,
            "date": "2025-07-12"}).get_json()["place"]
        looped = self.patch(f"/api/parcours/{pid}/places/{parking['id']}",
                            {"loop": {"keys": ["GCPAR01", f"place:{cache['id']}"]}}).get_json()["place"]
        self.assertEqual(looped["loop"]["keys"], ["GCPAR01", f"place:{cache['id']}"])

        copy = self.post(f"/api/parcours/{pid}/duplicate", {}).get_json()["parcours"]
        inputs = self.get(f"/api/parcours/{copy['id']}/inputs").get_json()
        places = {p["name"]: p for p in inputs["places"]}
        copied_loop = places["Parking du lac"]["loop"]
        self.assertEqual(copied_loop["keys"], ["GCPAR01", f"place:{places['Oubliée']['id']}"])
        self.assertNotEqual(places["Oubliée"]["id"], cache["id"])

        exported = self.get(f"/api/parcours/{pid}/export").get_json()
        imported = self.post("/api/parcours/import", exported)
        self.assertEqual(imported.status_code, 201, imported.get_json())
        inputs = self.get(f"/api/parcours/{imported.get_json()['parcours']['id']}/inputs").get_json()
        places = {p["name"]: p for p in inputs["places"]}
        self.assertEqual(places["Parking du lac"]["loop"]["keys"],
                         ["GCPAR01", f"place:{places['Oubliée']['id']}"])


class ImportFeedbackTests(_Base):
    """Réponse enrichie de l'import : version future distinguée, doublon de
    nom et ajustements dont le code GC est absent de la base locale."""

    @staticmethod
    def document(**changes):
        payload = {
            "format": store.EXPORT_FORMAT,
            "version": store.EXPORT_VERSION,
            "parcours": {"name": "Vacances", "date_start": "2025-07-12",
                         "date_end": "2025-07-13"},
            "overrides": [],
            "places": [],
        }
        payload.update(changes)
        return payload

    def test_future_version_is_distinguished_from_an_invalid_document(self):
        future = self.post("/api/parcours/import", self.document(version=store.EXPORT_VERSION + 1))
        self.assertEqual(future.status_code, 400)
        self.assertEqual(future.get_json()["error"], "import-version")
        self.assertIn("version plus récente", future.get_json()["message"])

        for version in ("2", 1.0, True, None, 0):
            response = self.post("/api/parcours/import", self.document(version=version))
            self.assertEqual(response.status_code, 400, version)
            self.assertEqual(response.get_json()["error"], "import-invalid", version)
        self.assertEqual(self.get("/api/parcours").get_json()["parcours"], [])

    def test_importing_the_same_name_twice_is_reported_without_blocking(self):
        first = self.post("/api/parcours/import", self.document())
        self.assertEqual(first.status_code, 201, first.get_json())
        self.assertNotIn("nameExists", first.get_json())

        second = self.post("/api/parcours/import", self.document())
        self.assertEqual(second.status_code, 201, second.get_json())
        self.assertTrue(second.get_json()["nameExists"])
        names = [p["name"] for p in self.get("/api/parcours").get_json()["parcours"]]
        self.assertEqual(names.count("Vacances"), 2)

    def test_orphaned_gc_overrides_are_counted(self):
        # GCOK existe dans le My Finds : son ajustement n'est pas orphelin.
        self.find("GCOK", "2025-07-12")
        db.session.commit()
        payload = self.document(overrides=[
            {"key": "GCABSENT", "rank": 1},
            {"key": "GCMISSING", "rank": 2},
            {"key": "lab:etape-absente", "rank": 3},
            {"key": "dnf:123", "rank": 4},
            {"key": "place:99", "rank": 5},
            {"key": "GCOK", "rank": 6},
            # Mode imposé d'un trajet : pas une trouvaille.
            {"key": "leg:GCABSENT>GCOK", "legMode": "car"},
        ])
        response = self.post("/api/parcours/import", payload)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["orphanedOverrides"], 2)

        # Sans code GC inconnu, la clé est omise.
        clean = self.document(overrides=[{"key": "GCOK", "rank": 1}])
        clean["parcours"]["name"] = "Autre"
        response = self.post("/api/parcours/import", clean)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertNotIn("orphanedOverrides", response.get_json())


def zip_without(zip_bytes, drop):
    """Archive reconstruite en mémoire sans les membres `drop` (noms)."""
    src = zipfile.ZipFile(io.BytesIO(zip_bytes))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for item in src.infolist():
            if item.filename not in drop:
                z.writestr(item, src.read(item.filename))
    return out.getvalue()


class ZipImportTests(_Base):
    """Réimportation d'une archive « Exporter tout » (multipart champ
    `archive`, parcours_export.import_zip)."""

    GPX = (b'<?xml version="1.0" encoding="UTF-8"?>'
           b'<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">'
           b'<trk><name>Balade</name><trkseg>'
           b'<trkpt lat="45.9" lon="6.1"><time>2025-07-12T08:00:00Z</time></trkpt>'
           b'<trkpt lat="46.0" lon="6.11"><time>2025-07-12T08:10:00Z</time></trkpt>'
           b'<trkpt lat="45.92" lon="6.12"><time>2025-07-12T08:20:00Z</time></trkpt>'
           b'</trkseg></trk></gpx>')

    def upload_photo(self, pid, data, name):
        return self.client.post(f"/api/parcours/{pid}/photos",
                                data={"photo": (io.BytesIO(data), name)},
                                content_type="multipart/form-data", headers={"Origin": HOST}, base_url=HOST)

    def upload_track(self, pid, data, name):
        return self.client.post(f"/api/parcours/{pid}/tracks",
                                data={"track": (io.BytesIO(data), name)},
                                content_type="multipart/form-data", headers={"Origin": HOST}, base_url=HOST)

    def import_zip(self, data):
        return self.client.post("/api/parcours/import",
                                data={"archive": (io.BytesIO(data), "export.zip")},
                                content_type="multipart/form-data", headers={"Origin": HOST}, base_url=HOST)

    def put(self, url, json):
        return self.client.put(url, json=json, headers={"Origin": HOST}, base_url=HOST)

    def build_source_parcours(self):
        """Parcours complet : lieu « place » ajusté, deux photos patchées,
        offset d'appareil, trace horodatée → (id, photo1, photo2)."""
        pid = self.create()["id"]
        resto = self.post(f"/api/parcours/{pid}/places",
                          {"kind": "place", "name": "Resto", "lat": 45.5, "lon": 6.5,
                           "date": "2025-07-12"}).get_json()["place"]
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": f"place:{resto['id']}", "pinnedTime": "12:00"}]})
        first = self.upload_photo(pid, photo_bytes(
            taken="2025:07:12 10:42:05", offset="+02:00", gps=(45.9, 6.12),
            make="Canon", model="Canon EOS 80D", serial="0123"), "IMG_0001.jpg").get_json()["photo"]
        second = self.upload_photo(pid, photo_bytes((10, 200, 10), taken="2025:07:12 15:00:00"),
                                   "IMG_0002.jpg").get_json()["photo"]
        self.patch(f"/api/parcours/{pid}/photos/{first['id']}",
                   {"caption": "Vue sur le lac", "favorite": True, "aspect": "4:3",
                    "focusX": 20, "focusY": 80, "zoom": 150, "stopKey": f"place:{resto['id']}"})
        self.patch(f"/api/parcours/{pid}/photos/{second['id']}", {"hidden": True})
        self.put(f"/api/parcours/{pid}/cameras", {"camera": "Canon EOS 80D#0123", "offsetMinutes": -62})
        self.assertEqual(self.upload_track(pid, self.GPX, "balade.gpx").status_code, 201)
        return pid, first, second

    def test_zip_roundtrip(self):
        photos_dir = Path(self.tmpdir.name) / "parcours_photos"
        with mock.patch("paths.parcours_photos_dir", return_value=photos_dir):
            pid, first, _second = self.build_source_parcours()
            archive = self.get(f"/api/parcours/{pid}/export.zip").data

            response = self.import_zip(archive)
            self.assertEqual(response.status_code, 201, response.get_json())
            body = response.get_json()
            self.assertTrue(body["success"])
            self.assertEqual((body["photos"], body["tracks"], body["cameras"]), (2, 1, 1))
            self.assertEqual(body["skipped"], [])

            parcours = body["parcours"]
            self.assertNotEqual(parcours["id"], pid)
            self.assertEqual(parcours["name"], "Vacances")
            self.assertEqual((parcours["date_start"], parcours["date_end"]), ("2025-07-12", "2025-07-13"))

            inputs = self.get(f"/api/parcours/{parcours['id']}/inputs").get_json()
            # Lieu recréé sous un nouvel id ; la clé « place:<id> » de
            # l'ajustement et le stopKey de la photo sont recollés dessus.
            self.assertEqual(len(inputs["places"]), 1)
            place = inputs["places"][0]
            self.assertEqual(place["name"], "Resto")
            override = next(o for o in inputs["overrides"] if o["key"].startswith("place:"))
            self.assertEqual(override["key"], f"place:{place['id']}")
            self.assertEqual(override["pinnedTime"], "12:00")

            photos = {p["name"]: p for p in inputs["photos"]}
            self.assertEqual(sorted(photos), ["IMG_0001.jpg", "IMG_0002.jpg"])
            one = photos["IMG_0001.jpg"]
            self.assertEqual((one["caption"], one["favorite"], one["aspect"]), ("Vue sur le lac", True, "4:3"))
            self.assertEqual((one["focusX"], one["focusY"], one["zoom"]), (20, 80, 150))
            self.assertEqual(one["takenAt"], "2025-07-12T10:42:05")
            self.assertEqual(one["offsetMinutes"], 120)
            self.assertAlmostEqual(one["lat"], 45.9, places=4)
            self.assertAlmostEqual(one["lon"], 6.12, places=4)
            self.assertEqual((one["camera"], one["cameraSerial"]), ("Canon EOS 80D", "0123"))
            self.assertEqual(one["stopKey"], f"place:{place['id']}")
            self.assertFalse(one["hidden"])
            two = photos["IMG_0002.jpg"]
            self.assertTrue(two["hidden"])
            self.assertIsNone(two["stopKey"])
            # Fichier et vignette re-écrits, servis.
            for photo in (one, two):
                base = f"/api/parcours/{parcours['id']}/photos/{photo['id']}"
                self.assertEqual(self.get(f"{base}/file").status_code, 200)
                self.assertEqual(self.get(f"{base}/thumb").status_code, 200)
            # Même contenu qu'à l'envoi : le nom (empreinte) est identique.
            self.assertEqual(one["file"], first["file"])

            self.assertEqual(inputs["cameras"], [{"camera": "Canon EOS 80D#0123", "offsetMinutes": -62}])

            self.assertEqual(len(inputs["tracks"]), 1)
            track = inputs["tracks"][0]
            self.assertEqual(track["name"], "Balade")
            self.assertEqual(track["pointCount"], 3)
            self.assertTrue(track["start"].startswith("2025-07-12T08:00:00"))
            self.assertTrue(track["end"].startswith("2025-07-12T08:20:00"))

    def test_zip_roundtrip_photos_are_byte_exact(self):
        """Sauvegarde sans perte : la photo réimportée est identique à
        l'octet près — le ré-encodage JPEG à chaque aller-retour est fini.
        L'image est bruitée : un aplat se ré-encoderait à l'identique par
        accident et ne prouverait rien."""
        import random
        from PIL import Image
        rng = random.Random(20260712)
        img = Image.new('RGB', (320, 240))
        img.putdata([(rng.randrange(256), rng.randrange(256), rng.randrange(256))
                     for _ in range(320 * 240)])
        buf = io.BytesIO()
        img.save(buf, 'JPEG', quality=92)

        photos_dir = Path(self.tmpdir.name) / "parcours_photos"
        with mock.patch("paths.parcours_photos_dir", return_value=photos_dir):
            pid = self.create()["id"]
            photo = self.upload_photo(pid, buf.getvalue(), "IMG_0001.jpg").get_json()["photo"]
            original = self.get(f"/api/parcours/{pid}/photos/{photo['id']}/file").data

            archive = self.get(f"/api/parcours/{pid}/export.zip").data
            response = self.import_zip(archive)
            self.assertEqual(response.status_code, 201, response.get_json())
            new_id = response.get_json()["parcours"]["id"]
            inputs = self.get(f"/api/parcours/{new_id}/inputs").get_json()
            reimported = inputs["photos"][0]
            # Empreinte stable (même nom) ET contenu à l'octet près.
            self.assertEqual(reimported["file"], photo["file"])
            back = self.get(f"/api/parcours/{new_id}/photos/{reimported['id']}/file").data
            self.assertEqual(back, original)

    def test_zip_roundtrip_trimmed_track_can_be_restored(self):
        """La complète d'une trace raccourcie part dans l'archive
        (.full.gpx) : « Rétablir » reste possible après l'aller-retour."""
        # Zigzag de ±40 m, un point toutes les 2 minutes : la simplification
        # garde les points (amplitude au-delà de la tolérance) et la coupe
        # peut interpoler ses bornes, comme sur une vraie trace dense.
        points = b''.join(
            b'<trkpt lat="%.5f" lon="%.5f"><time>2025-07-12T%02d:%02d:00Z</time></trkpt>'
            % (45.9 + (0.0004 if (i // 2) % 2 else 0), 6.1 + i * 0.00003,
               8 + i // 60, i % 60) for i in range(0, 122, 2))
        gpx = (b'<?xml version="1.0" encoding="UTF-8"?>'
               b'<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">'
               b'<trk><name>Balade</name><trkseg>' + points + b'</trkseg></trk></gpx>')

        photos_dir = Path(self.tmpdir.name) / "parcours_photos"
        with mock.patch("paths.parcours_photos_dir", return_value=photos_dir):
            pid = self.create()["id"]
            track = self.upload_track(pid, gpx, "balade.gpx").get_json()["track"]
            # Garder la seule heure du milieu (08:30 – 09:30 UTC).
            import calendar
            start = calendar.timegm((2025, 7, 12, 8, 30, 0))
            end = calendar.timegm((2025, 7, 12, 9, 30, 0))
            response = self.post(f"/api/parcours/{pid}/tracks/{track['id']}/cut",
                                 {"start": start, "end": end, "mode": "keep"})
            self.assertEqual(response.status_code, 200, response.get_json())
            self.assertTrue(response.get_json()["track"]["trimmed"])

            archive = self.get(f"/api/parcours/{pid}/export.zip").data
            names = zipfile.ZipFile(io.BytesIO(archive)).namelist()
            self.assertIn("tracks/1-balade.full.gpx", names)

            response = self.import_zip(archive)
            self.assertEqual(response.status_code, 201, response.get_json())
            new_id = response.get_json()["parcours"]["id"]
            inputs = self.get(f"/api/parcours/{new_id}/inputs").get_json()
            self.assertEqual(len(inputs["tracks"]), 1)
            track = inputs["tracks"][0]
            self.assertTrue(track["trimmed"])
            self.assertTrue(track["fullStart"].startswith("2025-07-12T08:00:00"))
            self.assertTrue(track["fullEnd"].startswith("2025-07-12T10:00:00"))

            # « Rétablir » rend la trace complète, comme avant l'export.
            response = self.post(f"/api/parcours/{new_id}/tracks/{track['id']}/restore", {})
            self.assertEqual(response.status_code, 200, response.get_json())
            restored = response.get_json()["track"]
            self.assertFalse(restored["trimmed"])
            self.assertTrue(restored["start"].startswith("2025-07-12T08:00:00"))
            self.assertTrue(restored["end"].startswith("2025-07-12T10:00:00"))

    def test_zip_import_io_error_leaves_nothing(self):
        """Erreur disque pendant les photos : l'import est refusé en entier —
        pas de parcours à moitié importé, pas de photo orpheline."""
        photos_dir = Path(self.tmpdir.name) / "parcours_photos"
        with mock.patch("paths.parcours_photos_dir", return_value=photos_dir):
            pid, _first, _second = self.build_source_parcours()
            archive = self.get(f"/api/parcours/{pid}/export.zip").data
            before = len(self.get("/api/parcours").get_json()["parcours"])

            import parcours_photos
            real_write = parcours_photos.write_photo_files
            calls = []

            def flaky(*args, **kwargs):
                # La première photo part au disque, la seconde tombe en
                # panne : le ménage doit couvrir ce qui est déjà écrit.
                if calls:
                    raise OSError(28, "No space left on device")
                calls.append(1)
                return real_write(*args, **kwargs)

            with mock.patch("parcours_photos.write_photo_files", side_effect=flaky):
                response = self.import_zip(archive)
            self.assertEqual(response.status_code, 500)
            self.assertIn("import", response.get_json()["error"])

            # Rien en base : le document validé est reparti avec le reste.
            self.assertEqual(len(self.get("/api/parcours").get_json()["parcours"]), before)
            # Rien au disque : seules les photos du parcours source restent.
            stray = [f for f in photos_dir.rglob("*") if f.is_file()
                     and f.parent != photos_dir / str(pid)]
            self.assertEqual(stray, [])

    def test_non_object_json_bodies_are_a_400_not_a_500(self):
        """Un corps JSON valide mais non-objet (« [1] ») est une erreur
        client : 400 claire, pas le 500 d'un .get() sur liste."""
        pid = self.create()["id"]
        for method, url in (
                ('post', f"/api/parcours/{pid}/collect"),
                ('patch', f"/api/parcours/{pid}/overrides"),
                ('post', f"/api/parcours/{pid}/places"),
                ('post', "/api/parcours/import")):
            response = getattr(self.client, method)(
                url, data='[1]', content_type='application/json',
                headers={"Origin": HOST}, base_url=HOST)
            self.assertEqual(response.status_code, 400, (url, response.status_code))
            self.assertEqual(response.get_json()["error"], "json-invalid")

    def test_orphan_place_overrides_are_purged_at_inputs_load(self):
        """Les ajustements d'un lieu supprimé sont gardés pour « Annuler »,
        mais la pile ne survit pas à l'ouverture : au chargement des
        entrées, les orphelins partent — les vivants et les clés GC restent."""
        pid = self.create()["id"]
        resto = self.post(f"/api/parcours/{pid}/places",
                          {"kind": "place", "name": "Resto", "lat": 45.5, "lon": 6.5,
                           "date": "2025-07-12"}).get_json()["place"]
        autre = self.post(f"/api/parcours/{pid}/places",
                          {"kind": "place", "name": "Parking", "lat": 45.6, "lon": 6.6,
                           "date": "2025-07-12"}).get_json()["place"]
        self.patch(f"/api/parcours/{pid}/overrides", {"overrides": [
            {"key": f"place:{resto['id']}", "pinnedTime": "12:00"},
            {"key": f"place:{autre['id']}", "pinnedTime": "08:00"},
            {"key": "GC12345", "visitMin": 30},
        ]})
        self.assertEqual(self.delete(f"/api/parcours/{pid}/places/{resto['id']}").status_code, 200)
        # Avant le chargement des entrées, l'orphelin est encore là (« Annuler »).
        adjustments = self.get(f"/api/parcours/{pid}/adjustments").get_json()
        self.assertIn(f"place:{resto['id']}", [o["key"] for o in adjustments["overrides"]])
        # Au chargement des entrées (ouverture du parcours) : purgé.
        inputs = self.get(f"/api/parcours/{pid}/inputs").get_json()
        keys = [o["key"] for o in inputs["overrides"]]
        self.assertNotIn(f"place:{resto['id']}", keys)
        self.assertIn(f"place:{autre['id']}", keys)   # lieu vivant : gardé
        self.assertIn("GC12345", keys)                # clé GC : toujours vivante
        # Et la purge est bien en base, pas seulement à l'affichage.
        adjustments = self.get(f"/api/parcours/{pid}/adjustments").get_json()
        self.assertNotIn(f"place:{resto['id']}", [o["key"] for o in adjustments["overrides"]])

    def test_missing_photo_member_is_skipped(self):
        photos_dir = Path(self.tmpdir.name) / "parcours_photos"
        with mock.patch("paths.parcours_photos_dir", return_value=photos_dir):
            pid, first, _second = self.build_source_parcours()
            archive = self.get(f"/api/parcours/{pid}/export.zip").data
            # Le membre de la première photo est retiré de l'archive.
            broken = zip_without(archive, {f"photos/{first['file']}"})

            response = self.import_zip(broken)
            self.assertEqual(response.status_code, 201, response.get_json())
            body = response.get_json()
            self.assertEqual((body["photos"], body["tracks"], body["cameras"]), (1, 1, 1))
            self.assertEqual(len(body["skipped"]), 1)
            skipped = body["skipped"][0]
            self.assertEqual((skipped["type"], skipped["reason"]), ("photo", "missing"))
            self.assertIn(first["file"], skipped["name"])

            inputs = self.get(f"/api/parcours/{body['parcours']['id']}/inputs").get_json()
            # Le reste est importé : seconde photo, lieu, trace, appareil.
            self.assertEqual([p["name"] for p in inputs["photos"]], ["IMG_0002.jpg"])
            self.assertEqual(len(inputs["places"]), 1)
            self.assertEqual(len(inputs["tracks"]), 1)
            self.assertEqual(len(inputs["cameras"]), 1)

    def test_zip_import_drops_photo_stopkey_of_a_deleted_place(self):
        """Le rattachement manuel d'une photo à un lieu supprimé avant
        l'export ne doit pas être repris : la clé « place:<id> » orpheline
        retomberait sur un lieu recréé sans rapport. La photo revient au
        rattachement automatique (stopKey null)."""
        photos_dir = Path(self.tmpdir.name) / "parcours_photos"
        with mock.patch("paths.parcours_photos_dir", return_value=photos_dir):
            pid = self.create()["id"]
            resto = self.post(f"/api/parcours/{pid}/places",
                              {"kind": "place", "name": "Resto", "lat": 45.5, "lon": 6.5,
                               "date": "2025-07-12"}).get_json()["place"]
            photo = self.upload_photo(pid, photo_bytes(), "IMG_0001.jpg").get_json()["photo"]
            self.patch(f"/api/parcours/{pid}/photos/{photo['id']}",
                       {"stopKey": f"place:{resto['id']}"})
            self.assertEqual(self.delete(f"/api/parcours/{pid}/places/{resto['id']}").status_code, 200)

            archive = self.get(f"/api/parcours/{pid}/export.zip").data
            response = self.import_zip(archive)
            self.assertEqual(response.status_code, 201, response.get_json())
            inputs = self.get(f"/api/parcours/{response.get_json()['parcours']['id']}/inputs").get_json()
            self.assertEqual(len(inputs["photos"]), 1)
            self.assertIsNone(inputs["photos"][0]["stopKey"])

    def test_zip_roundtrip_keeps_photo_order(self):
        """L'ordre choisi dans une étape (sortStop, sortIndex) survit à
        « Exporter tout » puis à la réimportation ; celui d'un lieu supprimé
        avant l'export est oublié, comme son rattachement."""
        photos_dir = Path(self.tmpdir.name) / "parcours_photos"
        with mock.patch("paths.parcours_photos_dir", return_value=photos_dir):
            pid = self.create()["id"]
            resto = self.post(f"/api/parcours/{pid}/places",
                              {"kind": "place", "name": "Resto", "lat": 45.5, "lon": 6.5,
                               "date": "2025-07-12"}).get_json()["place"]
            ids = [self.upload_photo(pid, photo_bytes((40 * i, 10, 10)), f"{i}.jpg").get_json()["photo"]["id"]
                   for i in range(3)]
            self.put(f"/api/parcours/{pid}/photos/order", {"stopKey": "GC1", "ids": [ids[1], ids[0]]})
            self.put(f"/api/parcours/{pid}/photos/order", {"stopKey": f"place:{resto['id']}", "ids": [ids[2]]})
            self.assertEqual(self.delete(f"/api/parcours/{pid}/places/{resto['id']}").status_code, 200)
            response = self.import_zip(self.get(f"/api/parcours/{pid}/export.zip").data)
            self.assertEqual(response.status_code, 201, response.get_json())
            photos = self.get(f"/api/parcours/{response.get_json()['parcours']['id']}/inputs").get_json()["photos"]
            self.assertEqual(sorted((p["name"], p["sortStop"], p["sortIndex"]) for p in photos),
                             [("0.jpg", "GC1", 1), ("1.jpg", "GC1", 0), ("2.jpg", None, None)])

    def test_zip_import_carries_name_and_orphan_feedback(self):
        # Un parcours de même nom existe déjà ; le document de l'archive
        # ajuste un code GC absent de la base. Les deux retours du JSON
        # valent aussi pour l'archive.
        self.create()
        document = {
            "format": store.EXPORT_FORMAT,
            "version": store.EXPORT_VERSION,
            "parcours": {"name": "Vacances", "date_start": "2025-07-12",
                         "date_end": "2025-07-13"},
            "overrides": [{"key": "GCABSENT", "rank": 1}],
            "places": [],
        }
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as z:
            z.writestr("parcours.json", json.dumps(document))
        response = self.import_zip(out.getvalue())
        self.assertEqual(response.status_code, 201, response.get_json())
        body = response.get_json()
        self.assertTrue(body["nameExists"])
        self.assertEqual(body["orphanedOverrides"], 1)

    def test_corrupt_zip_and_zip_without_document_are_refused(self):
        for data in (b"pas une archive zip du tout",
                     # Archive valide mais sans parcours.json.
                     zip_without(self._empty_zip(), set())):
            before = len(self.get("/api/parcours").get_json()["parcours"])
            response = self.import_zip(data)
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.get_json()["error"], "import-invalid")
            self.assertEqual(len(self.get("/api/parcours").get_json()["parcours"]), before)

    def _empty_zip(self):
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as z:
            z.writestr("autre.txt", "rien")
        return out.getvalue()

    def test_invalid_document_in_a_valid_zip_imports_nothing(self):
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as z:
            z.writestr("parcours.json", json.dumps({"format": "autre", "version": 1}))
        response = self.import_zip(out.getvalue())
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"], "import-invalid")
        self.assertEqual(self.get("/api/parcours").get_json()["parcours"], [])


class MigrationTests(_Base):
    def test_tables_exist_at_latest_version(self):
        self.assertGreaterEqual(migrations.LATEST_VERSION, 11)
        with db.engine.connect() as conn:
            tables = {row[0] for row in conn.exec_driver_sql("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertTrue({"parcours", "parcours_override", "parcours_place"} <= tables)

    def test_v26_rebuilds_places_with_autoincrement(self):
        """Une table parcours_place d'avant la migration (id réattribuables)
        est reconstruite avec AUTOINCREMENT, données gardées ; la migration
        est idempotente."""
        pid = self.create()["id"]
        with db.engine.begin() as conn:
            conn.exec_driver_sql("DROP TABLE parcours_place")
            conn.exec_driver_sql(
                "CREATE TABLE parcours_place (id INTEGER PRIMARY KEY, "
                "parcours_id INTEGER NOT NULL REFERENCES parcours (id), "
                "kind VARCHAR(8) NOT NULL, name VARCHAR(80), "
                "latitude FLOAT NOT NULL, longitude FLOAT NOT NULL, "
                "date DATE, time VARCHAR(5), created_at DATETIME, "
                "role VARCHAR(8) NOT NULL DEFAULT 'both', "
                "category VARCHAR(16) NOT NULL DEFAULT 'other', icon VARCHAR(48))")
            conn.exec_driver_sql(
                "INSERT INTO parcours_place (parcours_id, kind, name, latitude, longitude) "
                f"VALUES ({pid}, 'base', 'Ancien', 45, 6)")
        migrations._v26_ids_lieux_parcours(db)
        migrations._v26_ids_lieux_parcours(db)
        with db.engine.connect() as conn:
            ddl = conn.exec_driver_sql(
                "SELECT sql FROM sqlite_master WHERE name='parcours_place'").scalar()
            self.assertIn("AUTOINCREMENT", ddl.upper())
            self.assertEqual(conn.exec_driver_sql("SELECT COUNT(*) FROM parcours_place").scalar(), 1)
        # Le dernier lieu supprimé : son id (1) n'est pas repris au suivant.
        with db.engine.begin() as conn:
            conn.exec_driver_sql("DELETE FROM parcours_place")
            conn.exec_driver_sql(
                "INSERT INTO parcours_place (parcours_id, kind, latitude, longitude) "
                f"VALUES ({pid}, 'place', 46, 7)")
            self.assertGreater(
                conn.exec_driver_sql("SELECT MAX(id) FROM parcours_place").scalar(), 1)

    def test_v32_adds_manual_geocache_columns(self):
        """Une table parcours_place d'avant la v32 reçoit `code` et
        `cache_type` ; la migration est idempotente."""
        with db.engine.begin() as conn:
            conn.exec_driver_sql("ALTER TABLE parcours_place DROP COLUMN code")
            conn.exec_driver_sql("ALTER TABLE parcours_place DROP COLUMN cache_type")
        migrations._v32_geocaches_manuelles_parcours(db)
        migrations._v32_geocaches_manuelles_parcours(db)
        with db.engine.connect() as conn:
            columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_place)")}
        self.assertTrue({"code", "cache_type"} <= columns)

    def test_v33_adds_photo_order_columns(self):
        """Une table parcours_photo d'avant la v33 reçoit `sort_stop` et
        `sort_index` ; la migration est idempotente."""
        with db.engine.begin() as conn:
            conn.exec_driver_sql("ALTER TABLE parcours_photo DROP COLUMN sort_stop")
            conn.exec_driver_sql("ALTER TABLE parcours_photo DROP COLUMN sort_index")
        migrations._v33_ordre_photos_parcours(db)
        migrations._v33_ordre_photos_parcours(db)
        with db.engine.connect() as conn:
            columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_photo)")}
        self.assertTrue({"sort_stop", "sort_index"} <= columns)

    def test_v44_adds_base_end_date_column(self):
        """Une table parcours_place d'avant la v44 reçoit `end_date` ; la
        migration est idempotente."""
        with db.engine.begin() as conn:
            conn.exec_driver_sql("ALTER TABLE parcours_place DROP COLUMN end_date")
        migrations._v44_plages_de_bases_parcours(db)
        migrations._v44_plages_de_bases_parcours(db)
        with db.engine.connect() as conn:
            columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(parcours_place)")}
        self.assertIn("end_date", columns)


if __name__ == "__main__":
    unittest.main()
