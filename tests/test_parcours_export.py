"""Relevés météo embarqués dans les exports de parcours.

Le filtrage côté export est volontairement large (dates du parcours, boîte
élargie des positions connues) ; l'import est best-effort et n'écrase jamais
le cache local.
"""

import io
import json
import os
import tempfile
import unittest
import zipfile
from datetime import date, datetime

import parcours_store as store
from app import create_app
from extensions import db
from models import Geocache, ParcoursTrack, WeatherCache

HOST = "http://127.0.0.1:51730"
DAY1 = "2025-07-12"
DAY2 = "2025-07-13"
OUTSIDE_DAY = "2025-07-14"


def payload(temp=20.0):
    """Relevé minimal mais conforme à la forme gardée par parcours_weather."""
    start = int(datetime.fromisoformat(f"{DAY1}T00:00:00+00:00").timestamp())
    hours = 2
    return {
        "timezone": "Europe/Paris", "offset": 7200, "elevation": 450.0,
        "time": [start + h * 3600 for h in range(hours)],
        "temp": [temp] * hours, "code": [0] * hours,
        "precip": [0] * hours, "snow": [0] * hours, "cloud": [5] * hours,
        "wind": [10] * hours, "windDir": [270] * hours, "isDay": [1] * hours,
        "sunrise": start + 6 * 3600, "sunset": start + 20 * 3600,
    }


class WeatherExportImportTests(unittest.TestCase):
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

    def post(self, url, json_body):
        return self.client.post(url, json=json_body, headers={"Origin": HOST}, base_url=HOST)

    def get(self, url):
        return self.client.get(url, base_url=HOST)

    def create(self, **data):
        body = {"name": "Vacances", "date_start": DAY1, "date_end": DAY2, **data}
        response = self.post("/api/parcours", body)
        self.assertEqual(response.status_code, 201, response.get_json())
        return response.get_json()["parcours"]

    @staticmethod
    def find(code, day=DAY1, lat=45.91, lon=6.12):
        db.session.add(Geocache(gc_code=code, cache_name=f"Cache {code}", latitude=lat, longitude=lon,
                                found=True, cache_type="Traditional Cache",
                                date_find=datetime.fromisoformat(f"{day}T19:00:00"), time_find="19:00:00"))

    @staticmethod
    def seed(cell, day, temp=20.0, final=True):
        db.session.add(WeatherCache(cell_key=cell, day=date.fromisoformat(day),
                                    payload=json.dumps(payload(temp)), final=final,
                                    fetched_at=datetime(2025, 7, 15, 8, 0)))

    @staticmethod
    def cache_keys():
        return {(row.cell_key, row.day.isoformat()) for row in db.session.query(WeatherCache)}

    def export_document(self, pid):
        response = self.get(f"/api/parcours/{pid}/export")
        self.assertEqual(response.status_code, 200)
        return response.get_json()

    def import_zip(self, data):
        return self.client.post("/api/parcours/import",
                                data={"archive": (io.BytesIO(data), "export.zip")},
                                content_type="multipart/form-data",
                                headers={"Origin": HOST}, base_url=HOST)

    def test_export_filters_rows_by_date_range_and_expanded_positions_bbox(self):
        # Une trouvaille de la plage donne la position principale : les cases
        # proches partent, celles hors plage ou nettement hors boîte restent.
        self.find("GCW1")
        db.session.commit()
        created = self.create()
        self.seed("45.9,6.1", DAY1)          # case de la trouvaille
        self.seed("46.1,6.3", DAY2, temp=21) # boîte élargie de 0,2°
        self.seed("45.9,6.1", OUTSIDE_DAY)   # hors plage du parcours
        self.seed("46.3,6.1", DAY1)          # hors boîte élargie
        db.session.commit()

        exported = self.export_document(created["id"])
        self.assertIn("weather", exported)
        rows = {(row["cell"], row["day"]): row for row in exported["weather"]}
        self.assertEqual(set(rows), {("45.9,6.1", DAY1), ("46.1,6.3", DAY2)})
        self.assertIsInstance(rows[("45.9,6.1", DAY1)]["payload"], dict)
        self.assertEqual(rows[("46.1,6.3", DAY2)]["payload"]["temp"], [21.0, 21.0])
        self.assertTrue(rows[("45.9,6.1", DAY1)]["final"])

    def test_export_uses_known_places_and_falls_back_to_the_date_range_without_position(self):
        created = self.create()
        response = self.post(f"/api/parcours/{created['id']}/places",
                             {"kind": "place", "name": "Vue", "lat": 45.91, "lon": 6.12, "date": DAY1})
        self.assertEqual(response.status_code, 201, response.get_json())
        self.seed("45.9,6.1", DAY1)
        self.seed("50.0,6.1", DAY1)
        db.session.commit()
        rows = {(row["cell"], row["day"]) for row in self.export_document(created["id"])["weather"]}
        self.assertEqual(rows, {("45.9,6.1", DAY1)})

        # Sans aucune position connue, le serveur ne peut pas deviner la zone :
        # repli documenté, sur-inclusif, sur les dates du parcours seules.
        empty = self.create(name="Sans positions", date_start="2025-08-01", date_end="2025-08-02")
        self.seed("-33.9,151.2", "2025-08-01")
        db.session.commit()
        rows = {(row["cell"], row["day"]) for row in self.export_document(empty["id"])["weather"]}
        self.assertEqual(rows, {("-33.9,151.2", "2025-08-01")})

    def test_export_uses_track_positions(self):
        # Une trace suffit à borner la zone même sans trouvaille ni lieu :
        # ses points simplifiés sont des positions connues du parcours.
        created = self.create()
        db.session.add(ParcoursTrack(parcours_id=created["id"], name="Trace",
                                     segments=json.dumps([[[6.12, 45.91, 1752271200]]]),
                                     point_count=1, source_point_count=1))
        self.seed("45.9,6.1", DAY1)
        self.seed("50.0,6.1", DAY1)
        db.session.commit()
        rows = {(row["cell"], row["day"]) for row in self.export_document(created["id"])["weather"]}
        self.assertEqual(rows, {("45.9,6.1", DAY1)})

    def test_export_omits_the_weather_key_when_nothing_matches(self):
        self.find("GCW1")
        db.session.commit()
        created = self.create()
        self.seed("45.9,6.1", OUTSIDE_DAY)   # date hors du parcours
        self.seed("50.0,6.1", DAY1)          # hors boîte de la trouvaille
        db.session.commit()
        self.assertNotIn("weather", self.export_document(created["id"]))

    def test_json_import_recreates_missing_cache_rows(self):
        self.find("GCW1")
        db.session.commit()
        created = self.create()
        self.seed("45.9,6.1", DAY1)
        self.seed("45.9,6.1", DAY2, temp=18, final=False)
        db.session.commit()
        exported = self.export_document(created["id"])
        self.assertEqual(len(exported["weather"]), 2)
        db.session.query(WeatherCache).delete()
        db.session.commit()

        response = self.post("/api/parcours/import", exported)
        self.assertEqual(response.status_code, 201, response.get_json())
        rows = {row.day.isoformat(): row for row in db.session.query(WeatherCache)}
        self.assertEqual(set(rows), {DAY1, DAY2})
        self.assertEqual(json.loads(rows[DAY1].payload)["temp"], [20.0, 20.0])
        self.assertTrue(rows[DAY1].final)
        self.assertFalse(rows[DAY2].final)
        # Les lignes importées ne sont pas réputées fraîches : une finale
        # sert quand même, une provisoire sera naturellement redemandée.
        self.assertIsNone(rows[DAY1].fetched_at)
        self.assertIsNone(rows[DAY2].fetched_at)

    def test_import_never_overwrites_an_existing_cache_row(self):
        self.find("GCW1")
        db.session.commit()
        created = self.create()
        self.seed("45.9,6.1", DAY1, temp=20)
        db.session.commit()
        exported = self.export_document(created["id"])
        db.session.query(WeatherCache).delete()
        db.session.commit()

        local_time = datetime(2026, 1, 1, 12, 0)
        db.session.add(WeatherCache(cell_key="45.9,6.1", day=date.fromisoformat(DAY1),
                                    payload=json.dumps(payload(99)), final=True,
                                    fetched_at=local_time))
        db.session.commit()
        response = self.post("/api/parcours/import", exported)
        self.assertEqual(response.status_code, 201, response.get_json())
        row = db.session.query(WeatherCache).one()
        self.assertEqual(json.loads(row.payload)["temp"], [99.0, 99.0])
        self.assertEqual(row.fetched_at, local_time)

    def test_malformed_weather_entries_are_ignored_without_failing_the_import(self):
        created = self.create()
        exported = self.export_document(created["id"])
        good = payload(12)
        unsorted = payload(12)
        unsorted["time"] = list(reversed(unsorted["time"]))
        no_timezone = {**payload(12), "timezone": ""}
        exported["weather"] = [
            {"cell": "45.9,6.1", "day": DAY1, "payload": good, "final": True},
            "pourri",
            {"cell": "45.91,6.1", "day": DAY1, "payload": good, "final": True},  # pas une case de cache
            {"cell": "45.9,6.1", "day": "hier", "payload": good, "final": True},
            {"cell": "45.9,6.1", "day": DAY1, "payload": json.dumps(good), "final": True},
            {"cell": "45.9,6.1", "day": DAY1, "payload": {}, "final": True},
            {"cell": "45.9,6.1", "day": DAY1, "payload": unsorted, "final": True},
            {"cell": "45.9,6.1", "day": DAY1, "payload": no_timezone, "final": True},
            {"cell": "45.9,6.1", "day": DAY1, "payload": good, "final": "oui"},
        ]
        response = self.post("/api/parcours/import", exported)
        self.assertEqual(response.status_code, 201, response.get_json())
        rows = db.session.query(WeatherCache).all()
        self.assertEqual(len(rows), 1)
        self.assertEqual(json.loads(rows[0].payload)["temp"], [12.0, 12.0])

        # Même rejet silencieux quand la clé entière n'est pas une liste.
        exported["parcours"]["name"] = "Clé pourrie"
        exported["weather"] = {"pas": "une liste"}
        response = self.post("/api/parcours/import", exported)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.session.query(WeatherCache).count(), 1)

    def test_old_documents_import_and_unknown_root_keys_stay_ignored(self):
        created = self.create()
        exported = self.export_document(created["id"])
        exported.pop("weather", None)       # export d'avant cette clé
        response = self.post("/api/parcours/import", exported)
        self.assertEqual(response.status_code, 201, response.get_json())

        # Les clés racine inconnues étaient et restent ignorées : c'est ce qui
        # permet à une version ancienne de lire un export récent sans bump de
        # version. Le document lui-même reste strictement à la version 1.
        exported["parcours"]["name"] = "Avec clés futures"
        exported["futureRootKey"] = {"anything": True}
        response = self.post("/api/parcours/import", exported)
        self.assertEqual(response.status_code, 201, response.get_json())

    def test_zip_import_reports_inserted_weather_rows(self):
        self.find("GCW1")
        db.session.commit()
        created = self.create()
        self.seed("45.9,6.1", DAY1)
        self.seed("45.9,6.1", DAY2)
        db.session.commit()
        zip_response = self.get(f"/api/parcours/{created['id']}/export.zip")
        archive = zip_response.data
        zip_response.close()
        with zipfile.ZipFile(io.BytesIO(archive)) as archive_file:
            document = json.loads(archive_file.read("parcours.json"))
        self.assertEqual(len(document["weather"]), 2)
        db.session.query(WeatherCache).delete()
        db.session.commit()

        response = self.import_zip(archive)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["weather"], 2)
        self.assertEqual(self.cache_keys(), {("45.9,6.1", DAY1), ("45.9,6.1", DAY2)})


if __name__ == "__main__":
    unittest.main()
