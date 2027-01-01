"""Météo passée des parcours (parcours_weather.py,
POST /api/parcours/<id>/weather). Aucun appel réseau : la session HTTP et le
relief sont simulés."""

import os
import tempfile
import unittest
from datetime import date, datetime, timedelta
from unittest import mock

import requests

import parcours_weather as pw
from app import create_app
from extensions import db
from models import WeatherCache

HOST = "http://127.0.0.1:51730"
HOURS = 24


def item(day, temp=20.0, **extra):
    start = int(datetime.fromisoformat(f"{day}T00:00:00+00:00").timestamp())
    body = {
        "timezone": "Europe/Paris", "utc_offset_seconds": 3600, "elevation": 500.0,
        "hourly": {"time": [start + 3600 * h for h in range(HOURS)],
                   **{name: [0] * HOURS for name in pw.HOURLY}},
        "daily": {"sunrise": [start + 6 * 3600], "sunset": [start + 20 * 3600]},
    }
    body["hourly"]["temperature_2m"] = [temp] * HOURS
    return {**body, **extra}


class FakeResponse:
    def __init__(self, status, body):
        self.status_code = status
        self._body = body

    def json(self):
        return self._body


class WeatherTest(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmpdir.cleanup)
        self.app = create_app({"SQLALCHEMY_DATABASE_URI":
                               f"sqlite:///{os.path.join(self.tmpdir.name, 'g.db')}"})
        self.addCleanup(self._dispose)
        self.ctx = self.app.app_context()
        self.ctx.push()
        self.client = self.app.test_client()
        self.calls = []
        self.fail = None
        patches = (
            mock.patch.object(pw._session, "get", side_effect=self._get),
            mock.patch.object(pw.elevation, "elevations",
                              side_effect=lambda points: {"elevations": [800.0] * len(points)}),
        )
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def _dispose(self):
        db.session.remove()
        db.engine.dispose()
        self.ctx.pop()

    def _get(self, url, params, timeout, headers):
        self.calls.append(params)
        if isinstance(self.fail, Exception):
            raise self.fail
        if self.fail:
            return FakeResponse(self.fail, {"error": True})
        items = [item(day) for day in params["start_date"].split(",")]
        return FakeResponse(200, items[0] if len(items) == 1 else items)

    def request(self, method, url, json):
        return getattr(self.client, method)(url, json=json, headers={"Origin": HOST}, base_url=HOST)

    def parcours(self, enabled=True):
        pid = self.request("post", "/api/parcours", {
            "name": "Sortie", "date_start": "2025-07-12", "date_end": "2025-07-13"}).get_json()["parcours"]["id"]
        if enabled:
            self.request("patch", f"/api/parcours/{pid}", {"weather": {"enabled": True}})
        return pid

    def test_nothing_is_sent_without_consent(self):
        pid = self.parcours(enabled=False)
        response = self.request("post", f"/api/parcours/{pid}/weather",
                                {"points": [{"lat": 45.9, "lon": 6.1, "date": "2025-07-12"}]})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()["error"], "weather-disabled")
        self.assertEqual(self.calls, [])

    def test_points_share_rounded_cells_and_the_cache(self):
        pid = self.parcours()
        points = [{"lat": 45.9123, "lon": 6.1234, "date": "2025-07-12"},
                  {"lat": 45.9321, "lon": 6.1111, "date": "2025-07-12"},
                  {"lat": 45.9123, "lon": 6.1234, "date": "2025-07-13"}]
        body = self.request("post", f"/api/parcours/{pid}/weather", {"points": points}).get_json()
        self.assertEqual(body["keys"], ["45.9,6.1|2025-07-12", "45.9,6.1|2025-07-12", "45.9,6.1|2025-07-13"])
        self.assertEqual(body["altitudes"], [800.0] * 3)
        self.assertIsNone(body["error"])
        self.assertEqual(body["cells"]["45.9,6.1|2025-07-12"]["temp"], [20.0] * HOURS)
        # Un seul appel, deux couples, positions arrondies : rien de plus
        # précis que le dixième de degré ne sort.
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.calls[0]["latitude"], "45.9,45.9")
        self.assertEqual(self.calls[0]["longitude"], "6.1,6.1")
        self.assertEqual(self.calls[0]["start_date"], "2025-07-12,2025-07-13")
        self.assertNotIn("45.91", str(self.calls))
        # Relecture : tout vient du cache.
        self.request("post", f"/api/parcours/{pid}/weather", {"points": points})
        self.assertEqual(len(self.calls), 1)

    def test_large_requests_are_split(self):
        days = [(date(2024, 1, 1) + timedelta(days=i)).isoformat() for i in range(pw.FETCH_BATCH + 3)]
        out = pw.weather(db.session, [{"lat": 1, "lon": 2, "date": d} for d in days])
        self.assertEqual(len(self.calls), 2)
        self.assertNotIn(None, out["keys"])

    def test_impossible_dates_never_reach_the_service(self):
        future = (date.today() + timedelta(days=30)).isoformat()
        out = pw.weather(db.session, [{"lat": 1, "lon": 2, "date": d} for d in (future, "1939-12-31")])
        self.assertEqual(out["keys"], [None, None])
        self.assertIsNone(out["error"])
        self.assertEqual(self.calls, [])

    def test_failure_returns_what_is_known(self):
        known = {"lat": 1, "lon": 2, "date": "2024-01-01"}
        pw.weather(db.session, [known])
        failures = (
            (429, "quota"),
            (400, "refused"), (403, "refused"), (422, "refused"),
            (500, "unavailable"), (requests.ConnectionError("x"), "unavailable"),
        )
        for fail, code in failures:
            with self.subTest(fail=fail):
                self.fail = fail
                out = pw.weather(db.session, [known, {**known, "date": "2024-01-02"}])
                self.assertEqual(out["error"], code)
                self.assertEqual(out["keys"], ["1.0,2.0|2024-01-01", None])

    def test_refused_is_reported(self):
        pid = self.parcours()
        self.fail = 422
        body = self.request("post", f"/api/parcours/{pid}/weather",
                            {"points": [{"lat": 1, "lon": 2, "date": "2024-01-01"}]}).get_json()
        self.assertEqual(body["error"], "refused")
        self.assertEqual(body["message"], "Le service météo refuse cette demande : réessayer ne changera rien.")

    def test_recent_days_are_refreshed(self):
        today = datetime.now()
        point = {"lat": 1, "lon": 2, "date": (today.date() - timedelta(days=1)).isoformat()}
        pw.weather(db.session, [point], now=today)
        self.assertFalse(db.session.query(WeatherCache).one().final)
        pw.weather(db.session, [point], now=today + timedelta(hours=1))
        self.assertEqual(len(self.calls), 1)
        # Service en échec — définitif (4xx) comme transitoire (quota, 5xx) :
        # la version provisoire sert encore, sans erreur.
        for status in (400, 429, 500):
            with self.subTest(status=status):
                self.fail = status
                self.assertIsNone(pw.weather(db.session, [point], now=today + timedelta(hours=5))["error"])
        self.fail = None
        pw.weather(db.session, [point], now=today + timedelta(days=5))
        self.assertTrue(db.session.query(WeatherCache).one().final)
        pw.weather(db.session, [point], now=today + timedelta(days=50))
        # Appel initial, trois rafraîchissements en échec, une consolidation.
        self.assertEqual(len(self.calls), 5)

    def test_unusable_answer_is_not_stored(self):
        with mock.patch.object(pw._session, "get", return_value=FakeResponse(200, {"hourly": {}})):
            out = pw.weather(db.session, [{"lat": 1, "lon": 2, "date": "2024-01-01"}])
        self.assertEqual(out["keys"], [None])
        self.assertEqual(db.session.query(WeatherCache).count(), 0)

    def test_missing_relief_is_not_an_error(self):
        with mock.patch.object(pw.elevation, "elevations", side_effect=pw.elevation.ElevationError("too-many-tiles")):
            out = pw.weather(db.session, [{"lat": 1, "lon": 2, "date": "2024-01-01"}])
        self.assertEqual(out["altitudes"], [None])
        self.assertIsNone(out["error"])

    def test_cache_stats_and_clear(self):
        cache = "/api/parcours/weather/cache"
        self.assertEqual(self.client.get(cache, base_url=HOST).get_json()["count"], 0)
        pw.weather(db.session, [{"lat": 1, "lon": 2, "date": "2024-01-01"}])
        today = datetime.now()
        recent = {"lat": 1, "lon": 2, "date": (today.date() - timedelta(days=1)).isoformat()}
        pw.weather(db.session, [recent], now=today)

        rows = db.session.query(WeatherCache).order_by(WeatherCache.day).all()
        expected_bytes = sum(len(row.payload.encode("utf-8")) for row in rows)
        stats = pw.cache_stats(db.session)
        self.assertEqual(stats, {"count": 2, "final": 1, "provisional": 1, "bytes": expected_bytes})
        body = self.client.get(cache, base_url=HOST).get_json()
        self.assertTrue(body["success"])
        self.assertEqual(body, {"success": True, **stats})

        removed = self.client.delete(cache, headers={"Origin": HOST}, base_url=HOST).get_json()
        self.assertEqual(removed, {"success": True, "removed": 2})
        self.assertEqual(db.session.query(WeatherCache).count(), 0)
        self.assertEqual(self.client.get(cache, base_url=HOST).get_json(),
                         {"success": True, "count": 0, "final": 0, "provisional": 0, "bytes": 0})

    def test_invalid_requests(self):
        pid = self.parcours()
        for points in (None, [], "x", [{"lat": 91, "lon": 0, "date": "2025-07-12"}],
                       [{"lat": 1, "lon": 0, "date": "hier"}], [{"lat": 1}],
                       [{"lat": float("nan"), "lon": 0, "date": "2025-07-12"}]):
            response = self.request("post", f"/api/parcours/{pid}/weather", {"points": points})
            self.assertEqual(response.status_code, 400, points)
        self.assertEqual(self.request("post", "/api/parcours/999/weather", {"points": []}).status_code, 404)

    def test_settings_follow_the_parcours_but_not_the_consent(self):
        pid = self.parcours()
        fixes = {"2025-07-12": {"morning": {"sky": "rain", "temp": 12.4}, "night": {"sky": "rain"},
                                "evening": {"sky": "grenouilles", "temp": 99}},
                 "bientôt": {"morning": {"sky": "rain"}}}
        got = self.request("patch", f"/api/parcours/{pid}", {
            "weather": {"enabled": True, "badge": "bottom_left", "fixes": fixes}}).get_json()["parcours"]["weather"]
        clean = {"2025-07-12": {"morning": {"sky": "rain", "temp": 12}}}
        self.assertEqual(got, {"enabled": True, "badge": "bottom_left", "ambience": "normal", "light": True,
                               "umbrella": True, "fixes": clean, "stop_fixes": {}})
        copy = self.request("post", f"/api/parcours/{pid}/duplicate", {}).get_json()["parcours"]
        self.assertEqual(copy["weather"], got)
        exported = self.client.get(f"/api/parcours/{pid}/export", base_url=HOST).get_json()
        imported = self.request("post", "/api/parcours/import", exported).get_json()["parcours"]
        # Un fichier importé ne fait partir aucune position tout seul.
        self.assertEqual(imported["weather"], {"enabled": False, "badge": "bottom_left", "ambience": "normal",
                                               "light": True, "umbrella": True, "fixes": clean, "stop_fixes": {}})
        # Ambiance et lumière : choix gardés, valeur inconnue remise au défaut.
        for sent, kept in (({"ambience": "strong", "light": False, "umbrella": False}, ("strong", False, False)),
                           ({"ambience": "déluge", "light": "non"}, ("normal", True, True))):
            weather = self.request("patch", f"/api/parcours/{pid}", {
                "weather": {"enabled": True, **sent}}).get_json()["parcours"]["weather"]
            self.assertEqual((weather["ambience"], weather["light"], weather["umbrella"]), kept)
        # Un export d'avant la météo reste lisible.
        del exported["parcours"]["weather"]
        old = self.request("post", "/api/parcours/import", exported).get_json()["parcours"]
        self.assertEqual(old["weather"], {"enabled": False, "badge": "top_left", "ambience": "normal", "light": True,
                                          "umbrella": True, "fixes": {}, "stop_fixes": {}})

    def test_stop_fixes_are_validated_and_capped(self):
        pid = self.parcours()
        sent = {
            "GCVALID": {"sky": "rain", "temp": 12.4},     # tout bon, arrondi
            "GCSKY": {"sky": "grenouilles"},              # ciel inconnu écarté
            "GCTEMP": {"temp": 99},                       # hors bornes écarté
            "GCBOTH": {"sky": "snow", "temp": -3},
            "GCEMPTY": {"sky": "grenouilles", "temp": "chaud"},  # rien de valide
            "": {"sky": "rain"},                          # clé vide écartée
            "x" * (pw.STOP_KEY_MAX_LEN + 1): {"sky": "rain"},    # trop longue
        }
        got = self.request("patch", f"/api/parcours/{pid}", {
            "weather": {"enabled": True, "stop_fixes": sent}}).get_json()["parcours"]["weather"]
        self.assertEqual(got["stop_fixes"], {"GCVALID": {"sky": "rain", "temp": 12}, "GCBOTH": {"sky": "snow", "temp": -3}})
        # Relecture : les corrections d'étapes suivent le parcours (le piège
        # était un clean_settings qui les effaçait à l'enregistrement).
        reread = self.client.get(f"/api/parcours/{pid}", base_url=HOST).get_json()["parcours"]["weather"]
        self.assertEqual(reread["stop_fixes"], got["stop_fixes"])
        # Plafond : au-delà, les entrées en trop sont écartées.
        full = {f"GC{i:04d}": {"sky": "rain"} for i in range(pw.MAX_STOP_FIXES + 20)}
        capped = self.request("patch", f"/api/parcours/{pid}", {
            "weather": {"enabled": True, "stop_fixes": full}}).get_json()["parcours"]["weather"]
        self.assertEqual(len(capped["stop_fixes"]), pw.MAX_STOP_FIXES)
        # Round-trip de settings_in/out sur la forme nettoyée.
        out = pw.settings_out(pw.settings_in({"enabled": True, "stop_fixes": {"GC1": {"sky": "rain", "temp": 4.6}}}))
        self.assertEqual(out["stop_fixes"], {"GC1": {"sky": "rain", "temp": 5}})
        # Rien que les défauts : pas de JSON enregistré.
        self.assertIsNone(pw.settings_in({"stop_fixes": {"GC1": {"sky": "pas-un-ciel"}}}))
        self.assertIsNone(pw.settings_in(None))
        # Clés non chaînes et valeurs non objets, directement sur clean_settings.
        cleaned = pw.clean_settings({"stop_fixes": {42: {"sky": "rain"}, "GC1": "pluie", "GC2": {"sky": "rain"}}})
        self.assertEqual(cleaned["stop_fixes"], {"GC2": {"sky": "rain"}})


if __name__ == "__main__":
    unittest.main()
