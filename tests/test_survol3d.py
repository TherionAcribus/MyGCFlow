"""Survol 3D : page et relais des tuiles IGN (blueprints/survol3d.py)."""
import os
import tempfile
from pathlib import Path
from unittest import mock

from blueprints import survol3d
from tests.test_parcours_api import _Base

JPEG = b"\xff\xd8\xff\xe0fake-jpeg"


def _response(status=200, content=JPEG, content_type="image/jpeg"):
    return mock.Mock(status_code=status, content=content, headers={"Content-Type": content_type})


class IgnTileRelayTest(_Base):
    def setUp(self):
        super().setUp()
        self.data = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.data.cleanup)
        patcher = mock.patch.dict(os.environ, {"MYGCFLOW_DATA_DIR": self.data.name})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_tile_is_fetched_once_then_served_from_disk(self):
        with mock.patch.object(survol3d.requests, "get", return_value=_response()) as get:
            first = self.client.get("/survol3d/tiles/ign/ortho/14/8460/5700")
            second = self.client.get("/survol3d/tiles/ign/ortho/14/8460/5700")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.data, JPEG)
        self.assertEqual(first.mimetype, "image/jpeg")
        self.assertIn("immutable", first.headers["Cache-Control"])
        self.assertEqual(second.data, JPEG)
        self.assertEqual(get.call_count, 1)
        params = get.call_args.kwargs["params"]
        self.assertEqual(params["LAYER"], "ORTHOIMAGERY.ORTHOPHOTOS")
        self.assertEqual((params["TILEMATRIX"], params["TILECOL"], params["TILEROW"]), (14, 8460, 5700))
        self.assertTrue(Path(self.data.name, "survol3d_tiles", "ign", "ortho", "14", "8460", "5700.jpg").is_file())

    def test_unknown_layer_and_out_of_grid_are_refused_without_request(self):
        with mock.patch.object(survol3d.requests, "get") as get:
            for url in ("/survol3d/tiles/ign/scan25/10/1/1", "/survol3d/tiles/ign/plan/20/0/0",
                        "/survol3d/tiles/ign/plan/2/4/0", "/survol3d/tiles/ign/plan/2/0/4"):
                self.assertEqual(self.client.get(url).status_code, 404, url)
        get.assert_not_called()

    def test_service_failure_is_a_404_and_is_not_cached(self):
        failures = [
            _response(status=404, content=b"", content_type="text/xml"),
            _response(content=b"<ExceptionReport/>", content_type="application/xml"),
            survol3d.requests.ConnectionError("hors ligne"),
        ]
        for failure in failures:
            kwargs = {"side_effect": failure} if isinstance(failure, Exception) else {"return_value": failure}
            with mock.patch.object(survol3d.requests, "get", **kwargs):
                self.assertEqual(self.client.get("/survol3d/tiles/ign/plan/10/500/300").status_code, 404)
        self.assertFalse(Path(self.data.name, "survol3d_tiles").exists())

    def test_prototype_relays_through_the_same_cache(self):
        with mock.patch.object(survol3d.requests, "get", return_value=_response()) as get:
            self.assertEqual(self.client.get("/proto/tiles/ign/ortho/14/8460/5700").status_code, 200)
            self.assertEqual(self.client.get("/survol3d/tiles/ign/ortho/14/8460/5700").status_code, 200)
        self.assertEqual(get.call_count, 1)


class Survol3dPageTest(_Base):
    def test_page_is_served_under_the_parcours_mode(self):
        response = self.client.get("/parcours/survol?id=1")
        self.assertEqual(response.status_code, 200)
        html = response.get_data(as_text=True)
        self.assertIn("survol3d_page.js", html)
        self.assertIn('id="linkParcoursMode"', html)
