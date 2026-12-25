"""Survol 3D : relais des tuiles IGN, ancienne vue dédiée redirigée (blueprints/survol3d.py)."""
import io
import os
import tempfile
from pathlib import Path
from unittest import mock

from PIL import Image

from blueprints import survol3d
from tests.test_parcours_api import _Base

JPEG = b"\xff\xd8\xff\xe0fake-jpeg"


def _response(status=200, content=JPEG, content_type="image/jpeg"):
    return mock.Mock(status_code=status, content=content, headers={"Content-Type": content_type})


class IgnTileRelayTest(_Base):
    def test_transparent_png_is_actually_transparent(self):
        # La tuile d'absence ne doit rien peindre : le PNG servi était bleu
        # à moitié opaque, visible hors de la couverture IGN.
        image = Image.open(io.BytesIO(survol3d.TRANSPARENT_PNG)).convert("RGBA")
        self.assertEqual(image.size, (1, 1))
        self.assertEqual(image.getpixel((0, 0))[3], 0)

    def setUp(self):
        super().setUp()
        self.data = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.data.cleanup)
        patcher = mock.patch.dict(os.environ, {"MYGCFLOW_DATA_DIR": self.data.name})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_tile_is_fetched_once_then_served_from_disk(self):
        with mock.patch.object(survol3d.http, "get", return_value=_response()) as get:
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

    def test_eviction_is_notified_on_write_not_on_cache_hit(self):
        with mock.patch.object(survol3d.http, "get", return_value=_response()),                 mock.patch.object(survol3d.tilecache, "note_write") as note:
            self.client.get("/survol3d/tiles/ign/ortho/14/8460/5700")
            self.assertEqual(note.call_count, 1)
            directory, cap = note.call_args.args
            self.assertEqual(directory, survol3d.tiles_dir())
            self.assertGreater(cap, 100 * 1024 * 1024)
            self.client.get("/survol3d/tiles/ign/ortho/14/8460/5700")   # depuis le disque
            self.assertEqual(note.call_count, 1, "pas de nouvelle écriture, pas de balayage")

    def test_unknown_layer_and_out_of_grid_are_refused_without_request(self):
        with mock.patch.object(survol3d.http, "get") as get:
            for url in ("/survol3d/tiles/ign/scan25/10/1/1", "/survol3d/tiles/ign/plan/20/0/0",
                        "/survol3d/tiles/ign/plan/2/4/0", "/survol3d/tiles/ign/plan/2/0/4"):
                self.assertEqual(self.client.get(url).status_code, 404, url)
        get.assert_not_called()

    def test_absence_is_a_transparent_tile_failure_a_503_never_cached(self):
        # Absence légitime (404 du service, fréquent hors de France) : tuile
        # transparente au client — une réponse définitive, pas une panne à
        # retenter — gardée en mémoire, jamais écrite au disque.
        absent = _response(status=404, content=b"", content_type="text/xml")
        with mock.patch.object(survol3d.http, "get", return_value=absent) as get:
            first = self.client.get("/survol3d/tiles/ign/plan/10/500/300")
            second = self.client.get("/survol3d/tiles/ign/plan/10/500/300")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.data, survol3d.TRANSPARENT_PNG)
        self.assertEqual(first.mimetype, "image/png")
        # Pas immutable : revalidée comme le cache négatif mémoire (6 h),
        # l'imagerie peut arriver.
        self.assertIn("max-age=21600", first.headers["Cache-Control"])
        self.assertEqual(second.data, survol3d.TRANSPARENT_PNG)
        self.assertEqual(get.call_count, 1)
        self.assertFalse(Path(self.data.name, "survol3d_tiles").exists())

        # Échecs passagers : 503 au client, jamais gardés — la demande
        # suivante retente le service (et peut réussir).
        failures = [
            _response(status=502, content=b"", content_type="text/html"),
            _response(content=b"<ExceptionReport/>", content_type="application/xml"),
            survol3d.requests.ConnectionError("hors ligne"),
        ]
        for failure in failures:
            kwargs = {"side_effect": failure} if isinstance(failure, Exception) else {"return_value": failure}
            with mock.patch.object(survol3d.http, "get", **kwargs):
                self.assertEqual(self.client.get("/survol3d/tiles/ign/plan/10/501/300").status_code, 503)
        with mock.patch.object(survol3d.http, "get", return_value=_response()) as get:
            self.assertEqual(self.client.get("/survol3d/tiles/ign/plan/10/501/300").status_code, 200)
        self.assertEqual(get.call_count, 1)
        self.assertTrue(Path(self.data.name, "survol3d_tiles", "ign", "plan", "10", "501", "300.png").is_file())

class Survol3dPageTest(_Base):
    def test_old_dedicated_view_redirects_to_the_parcours_page(self):
        # La vue dédiée a fusionné dans la page Parcours (bouton « Vue 3D »).
        response = self.client.get("/parcours/survol?id=1")
        self.assertEqual(response.status_code, 302)
        self.assertTrue(response.headers["Location"].endswith("/parcours"))

    def test_parcours_page_offers_the_3d_view(self):
        html = self.client.get("/parcours").get_data(as_text=True)
        self.assertIn('id="parcoursViewSwitchToolbar"', html)
        # Réglages 3D contextuels (réorganisation ergonomique, lot 1) :
        # caméra dans Animation › Caméra, cartes dans Style › Cartes,
        # préparation de l'aperçu dans Animation › Rythme — et les blocs 2D
        # que la bascule masque.
        self.assertIn('id="parcours3dSettings"', html)
        self.assertIn('id="parcours3dMapSettings"', html)
        self.assertIn('id="parcours3dPreviewSettings"', html)
        self.assertIn('id="parcoursCamera2dSettings"', html)
        self.assertIn('id="parcours2dMapSettings"', html)
        # Accès rapide de la vue et signalement des réglages encore propres
        # à la 2D (guidage, lot 2).
        self.assertIn('id="parcours3dQuick"', html)
        self.assertIn('data-p3d-quick="map"', html)
        self.assertIn('data-p3d-quick="camera"', html)
        self.assertIn('data-p3d-quick="preview"', html)
        self.assertIn('data-p3d-quick="export"', html)
        self.assertIn('id="parcours3dPointsNote"', html)
        self.assertIn('id="parcours3dTrailNote"', html)
        # Préréglages de la caméra, réinitialisation et réalignement visible
        # du regard (caméra et expérience de prévisualisation, lot 3).
        self.assertIn('data-p3d-preset="balade"', html)
        self.assertIn('data-p3d-preset="cinema"', html)
        self.assertIn('data-p3d-preset="panorama"', html)
        self.assertIn('id="p3dPresetCustom"', html)
        self.assertIn('id="btnP3dCameraReset"', html)
        self.assertIn('id="btnParcours3dRealign"', html)
        # Chaque entrée reste unique dans la page (déplacées, pas dupliquées).
        for control in ('p3dBasemap', 'p3dPitch', 'p3dPrepare', 'p3dHoldTiles', 'p3dGlobe',
                        'parcoursHead', 'parcoursEstimatedDashed', 'parcours3dQuick',
                        'btnP3dCameraReset', 'btnParcours3dRealign'):
            self.assertEqual(html.count(f'id="{control}"'), 1, control)
