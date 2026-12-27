"""Altitudes du terrain (elevation.py) et route /api/parcours/elevation."""

import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

import elevation
from tests.test_parcours_api import _Base

FIXTURE_TILE = Path(__file__).parent / "fixtures" / "elevation" / "ramp.png"


def terrarium_png(height):
    """Tuile Terrarium 256 × 256 dont le pixel (px, py) vaut height(px, py) m."""
    img = Image.new("RGB", (256, 256))
    pixels = img.load()
    for py in range(256):
        for px in range(256):
            v = height(px, py) + 32768
            r = int(v // 256)
            g = int(v - r * 256)
            b = int(round((v - r * 256 - g) * 256))
            pixels[px, py] = (r, g, min(b, 255))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def tile_origin(zoom, tx, ty):
    """(lon, lat) du coin nord-ouest de la tuile."""
    import math
    n = 1 << zoom
    lon = tx / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * ty / n))))
    return lon, lat


class ElevationTest(unittest.TestCase):
    def setUp(self):
        elevation.clear_memory()
        self.addCleanup(elevation.clear_memory)
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        # Forme longue du chemin, comme paths.py la rend : sur les runners
        # GitHub, %TEMP% est en nom court 8.3 (cf. tests/tmp_paths.py).
        self.tmp.name = str(Path(self.tmp.name).resolve())
        self.addCleanup(self.tmp.cleanup)
        self.tile = Path(self.tmp.name) / "tile.png"
        self.tile.write_bytes(terrarium_png(lambda px, py: 100 + px + 2 * py))
        patcher = mock.patch.dict(os.environ, {"MYGCFLOW_ELEVATION_TILE_URL": str(self.tile)})
        patcher.start()
        self.addCleanup(patcher.stop)

    def pixel_point(self, px, py, zoom=12, tile=(2100, 1400)):
        """Point au CENTRE du pixel (px, py) de la tuile `tile`."""
        lon0, lat0 = tile_origin(zoom, *tile)
        lon1, lat1 = tile_origin(zoom, tile[0] + 1, tile[1] + 1)
        # Mercator : interpolation exacte en x, approchée (fine) en y.
        import math
        y_merc = lambda lat: math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))
        f = (py + 0.5) / 256
        y = y_merc(lat0) + (y_merc(lat1) - y_merc(lat0)) * f
        lat = math.degrees(2 * math.atan(math.exp(y)) - math.pi / 2)
        return [lon0 + (lon1 - lon0) * (px + 0.5) / 256, lat]

    def test_pixel_centres_and_bilinear_interpolation(self):
        points = [self.pixel_point(10, 20), self.pixel_point(200, 5)]
        a = self.pixel_point(10, 20)
        b = self.pixel_point(11, 20)
        points.append([(a[0] + b[0]) / 2, a[1]])
        result = elevation.elevations(points)
        self.assertEqual(result["unavailable"], 0)
        self.assertAlmostEqual(result["elevations"][0], 150, delta=0.2)
        self.assertAlmostEqual(result["elevations"][1], 310, delta=0.2)
        self.assertAlmostEqual(result["elevations"][2], 150.5, delta=0.2)

    def test_negative_and_fractional_heights_decode(self):
        self.tile.write_bytes(terrarium_png(lambda px, py: -12.5))
        self.assertEqual(elevation.elevations([self.pixel_point(3, 3)])["elevations"], [-12.5])

    def test_missing_tile_leaves_points_without_altitude(self):
        os.environ["MYGCFLOW_ELEVATION_TILE_URL"] = str(Path(self.tmp.name) / "absent.png")
        result = elevation.elevations([[5.0, 45.0], [5.001, 45.0]])
        self.assertEqual(result, {"elevations": [None, None], "unavailable": 2})

    def test_invalid_requests(self):
        for points in (None, [[5]], [["a", 45]], [[200, 45]], [[5, float("nan")]], [[True, 45]]):
            with self.assertRaises(elevation.ElevationError, msg=points):
                elevation.elevations(points)
        with mock.patch.object(elevation, "MAX_POINTS", 2):
            with self.assertRaises(elevation.ElevationError) as ctx:
                elevation.elevations([[5, 45]] * 3)
            self.assertEqual(ctx.exception.args[0], "too-many-points")
        with mock.patch.object(elevation, "MAX_TILES", 1):
            with self.assertRaises(elevation.ElevationError) as ctx:
                elevation.elevations([[5, 45], [6, 46]])
            self.assertEqual(ctx.exception.args[0], "too-many-tiles")

    def test_empty_request(self):
        self.assertEqual(elevation.elevations([]), {"elevations": [], "unavailable": 0})

    def test_remote_tiles_are_cached_on_disk(self):
        data = terrarium_png(lambda px, py: 321)
        response = mock.Mock(status_code=200, content=data)
        os.environ["MYGCFLOW_ELEVATION_TILE_URL"] = "https://tiles.example/{z}/{x}/{y}.png"
        with mock.patch.dict(os.environ, {"MYGCFLOW_DATA_DIR": self.tmp.name}), \
                mock.patch.object(elevation.http, "get", return_value=response) as get:
            first = elevation.elevations([[5.0, 45.0]])
            self.assertEqual(first["elevations"], [321.0])
            url = get.call_args.args[0]
            self.assertRegex(url, r"^https://tiles\.example/12/\d+/\d+\.png$")
            self.assertEqual(len(list(Path(self.tmp.name, "elevation_tiles").rglob("*.png"))), 1)
            # Mémoire vidée : la tuile revient du disque, sans réseau.
            elevation.clear_memory()
            get.reset_mock()
            self.assertEqual(elevation.elevations([[5.0, 45.0]])["elevations"], [321.0])
            get.assert_not_called()

    def test_eviction_is_notified_on_write(self):
        data = terrarium_png(lambda px, py: 321)
        response = mock.Mock(status_code=200, content=data)
        with mock.patch.dict(os.environ, {"MYGCFLOW_DATA_DIR": self.tmp.name,
                                          "MYGCFLOW_ELEVATION_TILE_URL": "https://tiles.example/{z}/{x}/{y}.png"}),                 mock.patch.object(elevation.http, "get", return_value=response),                 mock.patch.object(elevation.tilecache, "note_write") as note:
            elevation.elevations([[5.0, 45.0]])
        note.assert_called_once()
        directory, cap = note.call_args.args
        self.assertEqual(directory, Path(self.tmp.name) / "elevation_tiles")
        self.assertGreater(cap, 50 * 1024 * 1024)

    def test_failed_remote_tile_is_not_retried_at_once(self):
        os.environ["MYGCFLOW_ELEVATION_TILE_URL"] = "https://tiles.example/{z}/{x}/{y}.png"
        with mock.patch.dict(os.environ, {"MYGCFLOW_DATA_DIR": self.tmp.name}), \
                mock.patch.object(elevation.http, "get",
                                  side_effect=elevation.requests.ConnectionError()) as get:
            self.assertEqual(elevation.elevations([[5.0, 45.0]])["unavailable"], 1)
            self.assertEqual(elevation.elevations([[5.0, 45.0]])["unavailable"], 1)
            self.assertEqual(get.call_count, 1)

    def test_invalid_remote_image_is_rejected(self):
        os.environ["MYGCFLOW_ELEVATION_TILE_URL"] = "https://tiles.example/{z}/{x}/{y}.png"
        response = mock.Mock(status_code=200, content=b"<html>quota</html>")
        with mock.patch.dict(os.environ, {"MYGCFLOW_DATA_DIR": self.tmp.name}), \
                mock.patch.object(elevation.http, "get", return_value=response):
            self.assertEqual(elevation.elevations([[5.0, 45.0]])["unavailable"], 1)
        self.assertFalse(Path(self.tmp.name, "elevation_tiles").exists())

    def test_e2e_fixture_tile_is_a_valid_ramp(self):
        os.environ["MYGCFLOW_ELEVATION_TILE_URL"] = str(FIXTURE_TILE)
        values = elevation.elevations([self.pixel_point(0, 0), self.pixel_point(255, 255)])["elevations"]
        self.assertAlmostEqual(values[0], 100, delta=0.2)
        self.assertAlmostEqual(values[1], 100 + 255 + 2 * 255, delta=0.2)

    def test_terrain_tile_png_serves_the_tile_within_the_grid(self):
        self.assertEqual(elevation.terrain_tile_png(12, 2100, 1400), self.tile.read_bytes())
        self.assertEqual(elevation.terrain_tile_png(0, 0, 0), self.tile.read_bytes())
        for z, x, y in [(16, 0, 0), (-1, 0, 0), (2, 4, 0), (2, 0, 4), (2, -1, 0)]:
            self.assertIsNone(elevation.terrain_tile_png(z, x, y), (z, x, y))


class ElevationRouteTest(_Base):
    def setUp(self):
        super().setUp()
        elevation.clear_memory()
        self.addCleanup(elevation.clear_memory)
        patcher = mock.patch.dict(os.environ, {"MYGCFLOW_ELEVATION_TILE_URL": str(FIXTURE_TILE)})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_route_returns_elevations(self):
        response = self.post("/api/parcours/elevation", {"points": [[2.35, 48.85], [2.36, 48.86]]})
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertTrue(body["success"])
        self.assertEqual(len(body["elevations"]), 2)
        self.assertEqual(body["unavailable"], 0)

    def test_prototype_terrain_tile_route(self):
        response = self.client.get("/survol3d/terrain/12/2133/1460.png")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "image/png")
        self.assertEqual(response.data, FIXTURE_TILE.read_bytes())
        self.assertIn("immutable", response.headers["Cache-Control"])
        self.assertEqual(self.client.get("/survol3d/terrain/16/0/0.png").status_code, 404)

    def test_route_rejects_invalid_points(self):
        response = self.post("/api/parcours/elevation", {"points": [[2.35]]})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"], "points-invalid")


if __name__ == "__main__":
    unittest.main()
