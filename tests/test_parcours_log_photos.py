"""Photos des logs Geocaching : contrat `logs[].images` (log_formats),
stockage (log_store, `log_image`), demande de collecte qui les réclame et
téléchargement dans un parcours (parcours_log_photos.py,
blueprints/parcours.py)."""

import json
import shutil
import tempfile
import time
from dataclasses import replace
from datetime import date
from pathlib import Path
from unittest import mock

import log_formats as lf
import log_store
import parcours_log_photos
import settings_manager
from extensions import db
from models import LogCollection, LogImage, ParcoursLogPhotoSkip, ParcoursPhoto
from tests.test_parcours_api import HOST, ME, OTHER, _Base
from tests.test_parcours_photos import photo_bytes


def logs_doc(logs, user_id=ME, exported_at="2026-12-01T10:00:00Z"):
    return json.dumps({
        "format": "mygcflow-logs", "schema_version": 1, "exported_at": exported_at,
        "account": {"user_id": user_id, "username": "Moi"},
        "coverage": [], "caches": [], "logs": logs,
    })


def log(log_id, code, day, images=None, type_id=2, author=ME):
    rec = {"log_id": log_id, "gc_code": code, "type_id": type_id, "date": day,
           "author": {"id": author, "name": "Moi" if author == ME else "Autre"}}
    if images is not None:
        rec["images"] = images
    return rec


class ContractTests(_Base):
    def test_images_parsed_cleaned_and_optional(self):
        parsed = lf.parse_logs_json(logs_doc([
            log(1, "GC1", "2025-07-12", [{"file": "a.jpg", "name": " Vue "}, {"file": "A.JPG"},
                                         {"file": "../x.jpg"}, "rien"]),
            log(2, "GC2", "2025-07-12"),
            log(3, "GC3", "2025-07-12", "pas une liste"),
        ]))
        self.assertTrue(parsed.ok)
        by_id = {d.log_id: d for d in parsed.logs}
        self.assertEqual(by_id[1].images, [{"file": "a.jpg", "name": "Vue"}])
        self.assertEqual(len(by_id[1].warnings), 2)     # chemin et entrée non objet
        self.assertIsNone(by_id[2].images)
        self.assertIsNone(by_id[3].images)


class StoreTests(_Base):
    def commit(self, logs, **kw):
        parsed = lf.parse_logs_json(logs_doc(logs, **kw))
        return log_store.commit_logs(db.session, parsed)

    def images(self):
        return sorted((r.log_id, r.file, r.name) for r in db.session.query(LogImage))

    def test_images_replaced_by_log_kept_when_absent_cleared_with_logs(self):
        summary = self.commit([log(1, "GC1", "2025-07-12", [{"file": "a.jpg", "name": "Vue"}]),
                               log(2, "GC2", "2025-07-12", [{"file": "b.jpg"}, {"file": "c.jpg"}]),
                               log(3, "GC2", "2025-07-12", [{"file": "z.jpg"}], author=OTHER)])
        self.assertEqual(summary["log_photos"], 3)        # les miennes seulement
        self.assertEqual(self.images(), [(1, "a.jpg", "Vue"), (2, "b.jpg", None), (2, "c.jpg", None),
                                         (3, "z.jpg", None)])
        # Export suivant : log 1 sans le champ (rien ne change), log 2 avec
        # une liste vide (ses photos ont été retirées sur le site).
        self.commit([log(1, "GC1", "2025-07-12"), log(2, "GC2", "2025-07-12", [])],
                    exported_at="2026-12-02T10:00:00Z")
        self.assertEqual(self.images(), [(1, "a.jpg", "Vue"), (3, "z.jpg", None)])
        # Export plus ancien que la version enregistrée : ignoré.
        self.commit([log(1, "GC1", "2025-07-12", [{"file": "vieux.jpg"}], type_id=3)],
                    exported_at="2026-01-01T10:00:00Z")
        self.assertEqual(self.images(), [(1, "a.jpg", "Vue"), (3, "z.jpg", None)])
        log_store.clear_logs(db.session)
        self.assertEqual(self.images(), [])

    def test_images_of_removed_logs_go_with_them(self):
        self.commit([log(1, "GC1", "2025-07-12", [{"file": "a.jpg"}]),
                     log(2, "GC2", "2025-07-13", [{"file": "b.jpg"}], type_id=3)])
        doc = json.loads(logs_doc([log(1, "GC1", "2025-07-12")], exported_at="2026-12-02T10:00:00Z"))
        doc["coverage"] = [{"kind": "author", "author_id": ME, "type_ids": [3], "complete": True}]
        log_store.commit_logs(db.session, lf.parse_logs_json(json.dumps(doc)))
        self.assertEqual(self.images(), [(1, "a.jpg", None)])


class _ParcoursPhotos(_Base):
    def setUp(self):
        super().setUp()
        self.photos_dir = Path(self.tmpdir.name) / "photos"
        patcher = mock.patch("paths.parcours_photos_dir", return_value=self.photos_dir)
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = mock.patch.object(parcours_log_photos, "DOWNLOAD_INTERVAL_S", 0)
        patcher.start()
        self.addCleanup(patcher.stop)

    def setup_data(self):
        self.find("GC1", "2025-07-12")
        self.find("GC2", "2025-07-13")
        self.find("GC9", "2025-08-01")                                     # hors plage
        self.logs((10, "GC1", "2025-07-12", 2, ME), (11, "GC2", "2025-07-13", 2, ME),
                  (12, "GC9", "2025-08-01", 2, ME), (13, "GC1", "2025-07-12", 2, OTHER),
                  (14, "GC3", "2025-07-13", 3, ME))                        # DNF
        cid = db.session.query(LogCollection).one().id
        for log_id, code, file in ((10, "GC1", "a.jpg"), (10, "GC1", "b.jpg"), (11, "GC2", "c.jpg"),
                                   (12, "GC9", "hors.jpg"), (13, "GC1", "autre.jpg"),
                                   (14, "GC3", "dnf.jpg")):
            db.session.add(LogImage(collection_id=cid, log_id=log_id, gc_code=code, file=file,
                                    name=f"Titre {file}"))
        db.session.commit()

    def fake_fetch(self, missing=(), transient=()):
        # Une couleur par fichier : deux images identiques ne feraient
        # qu'une photo (dédoublonnage par contenu). `missing` : 404 sur tous
        # les hôtes (durable) ; `transient` : serveur injoignable (réessayable).
        def fetch(file):
            if file in missing:
                raise parcours_log_photos.LogPhotoMissing("404")
            if file in transient:
                raise parcours_log_photos.LogPhotoUnavailable("ConnectTimeout")
            return photo_bytes((sum(file.encode()) * 7 % 255, 50, 90))
        return mock.patch.object(parcours_log_photos, "fetch_log_image", side_effect=fetch)


class ImportTests(_ParcoursPhotos):
    def test_candidates_mine_in_range_on_parcours_caches(self):
        self.setup_data()
        parcours = self.create()
        files = [c["file"] for c in parcours_log_photos.candidates(db.session, parcours["id"])]
        self.assertEqual(files, ["a.jpg", "b.jpg", "c.jpg", "dnf.jpg"])
        without_dnf = self.create(name="Sans DNF", include_dnf=False)
        files = [c["file"] for c in parcours_log_photos.candidates(db.session, without_dnf["id"])]
        self.assertEqual(files, ["a.jpg", "b.jpg", "c.jpg"])

    def test_import_downloads_once_keeps_origin_and_reports_failures(self):
        self.setup_data()
        parcours = self.create()
        with self.fake_fetch(missing={"b.jpg"}):
            result = parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual((result["imported"], result["failed"], result["total"]), (3, 1, 4))
        self.assertEqual(result["status"], {"available": 4, "imported": 3, "skipped": 1, "missing": 0})
        rows = {r.gc_image: r for r in db.session.query(ParcoursPhoto)}
        a = rows["a.jpg"]
        self.assertEqual((a.gc_code, a.gc_log_id, a.log_date, a.original_name, a.taken_at, a.latitude),
                         ("GC1", 10, date(2025, 7, 12), "Titre a.jpg", None, None))
        photos = {p["name"]: p for p in self.get_photos(parcours["id"])}
        self.assertEqual(photos["Titre a.jpg"]["gcLog"], {"code": "GC1", "logId": 10, "date": "2025-07-12", "file": "a.jpg",
                          "duplicates": []})

        # Seconde passe : l'absente durable est écartée — rien n'est
        # retéléchargé et le compteur « à télécharger » retombe à zéro.
        with self.fake_fetch() as fetch:
            result = parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual([c.args[0] for c in fetch.call_args_list], [])
        self.assertEqual(result["status"]["missing"], 0)

    def test_transient_failure_is_retried_and_never_counted_out(self):
        self.setup_data()
        parcours = self.create()
        # Serveur injoignable : réessayable — ni écartée ni retranchée.
        with self.fake_fetch(transient={"b.jpg"}):
            result = parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual(result["status"], {"available": 4, "imported": 3, "skipped": 0, "missing": 1})
        with self.fake_fetch(transient={"b.jpg"}) as fetch:
            parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual([c.args[0] for c in fetch.call_args_list], ["b.jpg"])
        self.assertEqual(db.session.query(ParcoursLogPhotoSkip).count(), 0)
        # Revenue : tout rentre dans l'ordre.
        with self.fake_fetch():
            result = parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual(result["status"]["missing"], 0)

    def test_refused_image_is_skipped_and_never_downloaded_again(self):
        self.setup_data()
        parcours = self.create()

        def fetch(file):
            if file == "b.jpg":
                return b"pas une image"
            return photo_bytes((sum(file.encode()) * 7 % 255, 50, 90))
        with mock.patch.object(parcours_log_photos, "fetch_log_image", side_effect=fetch):
            result = parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual((result["imported"], result["refused"]), (3, 1))
        self.assertEqual(result["status"], {"available": 4, "imported": 3, "skipped": 1, "missing": 0})
        skip = db.session.query(ParcoursLogPhotoSkip).one()
        self.assertEqual((skip.gc_image, skip.reason), ("b.jpg", "refused"))
        with mock.patch.object(parcours_log_photos, "fetch_log_image", side_effect=fetch) as again:
            parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual([c.args[0] for c in again.call_args_list], [])

    def test_skips_go_with_the_parcours(self):
        self.setup_data()
        parcours = self.create()
        with self.fake_fetch(missing={"b.jpg"}):
            parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual(db.session.query(ParcoursLogPhotoSkip).count(), 1)
        self.assertEqual(self.delete(f"/api/parcours/{parcours['id']}").status_code, 200)
        self.assertEqual(db.session.query(ParcoursLogPhotoSkip).count(), 0)

    def get_photos(self, parcours_id):
        return self.get(f"/api/parcours/{parcours_id}/adjustments").get_json()["photos"]

    def test_same_image_twice_is_kept_once_and_never_downloaded_again(self):
        # Cas réel (2026-12-02) : la même photo envoyée deux fois sur un log.
        self.setup_data()
        parcours = self.create()
        same = photo_bytes((10, 200, 10))

        def fetch(file):
            return same if file in ("a.jpg", "b.jpg") else photo_bytes((sum(file.encode()) * 7 % 255, 50, 90))
        with mock.patch.object(parcours_log_photos, "fetch_log_image", side_effect=fetch):
            result = parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual((result["imported"], result["duplicates"]), (3, 1))
        self.assertEqual(result["status"], {"available": 4, "imported": 4, "skipped": 0, "missing": 0})
        kept = db.session.query(ParcoursPhoto).filter_by(gc_image="a.jpg").one()
        self.assertEqual(parcours_log_photos.parcours_photos.gc_duplicates(kept), ["b.jpg"])
        # Supprimée, la photo libère aussi son doublon.
        self.delete(f"/api/parcours/{parcours['id']}/photos/{kept.id}")
        self.assertEqual(parcours_log_photos.status(db.session, parcours["id"])["missing"], 2)

    def test_unexpected_error_on_one_photo_does_not_stop_the_others(self):
        self.setup_data()
        parcours = self.create()
        real_save = parcours_log_photos.parcours_photos.save_photo

        def save(session, pid, data, name, origin=None):
            if origin["gc_image"] == "a.jpg":
                raise RuntimeError("base verrouillée")
            return real_save(session, pid, data, name, origin=origin)
        with self.fake_fetch(), mock.patch.object(parcours_log_photos.parcours_photos, "save_photo", side_effect=save),                 self.assertLogs("parcours_log_photos", level="ERROR"):
            result = parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual((result["imported"], result["failed"]), (3, 1))

    def test_photos_full_stops_the_download(self):
        self.setup_data()
        parcours = self.create()
        with mock.patch("parcours_photos.MAX_PHOTOS", 2), self.fake_fetch():
            result = parcours_log_photos.import_photos(db.session, parcours["id"])
        self.assertEqual((result["imported"], result["full"]), (2, True))

    def test_fetch_tries_both_hosts_and_caps_the_size(self):
        class Response:
            def __init__(self, code, body=b""):
                self.status_code, self.body = code, body

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def iter_content(self, size):
                yield self.body

        calls = []

        def get(url, **kw):
            calls.append(url)
            return Response(404) if "img.geocaching" in url else Response(200, b"image")

        with mock.patch("requests.get", side_effect=get):
            self.assertEqual(parcours_log_photos.fetch_log_image("x.jpg"), b"image")
        self.assertEqual(calls, ["https://img.geocaching.com/cache/log/large/x.jpg",
                                 "https://imgcdn.geocaching.com/cache/log/large/x.jpg"])
        with mock.patch("requests.get", return_value=Response(404)):
            with self.assertRaises(parcours_log_photos.LogPhotoUnavailable):
                parcours_log_photos.fetch_log_image("x.jpg")
        with mock.patch("requests.get", return_value=Response(200, b"x" * 20)), \
                mock.patch("image_library.IMAGE_MAX_UPLOAD_BYTES", 10):
            with self.assertRaises(parcours_log_photos.image_library.InvalidImage):
                parcours_log_photos.fetch_log_image("x.jpg")
        with mock.patch.dict("os.environ", {"MYGCFLOW_GC_LOG_IMAGE_URL": "http://127.0.0.1:1/f/{file}"}):
            self.assertEqual(parcours_log_photos._image_urls("x.jpg"), ["http://127.0.0.1:1/f/x.jpg"])


class ApiTests(_ParcoursPhotos):
    def setUp(self):
        super().setUp()
        import blueprints.gc_logs as gc_logs_mod
        import blueprints.parcours as parcours_mod
        patcher = mock.patch.object(gc_logs_mod, "PENDING_ROOT", Path(self.tmpdir.name) / "pending")
        patcher.start()
        self.addCleanup(patcher.stop)
        self.gc_logs = gc_logs_mod
        # Réglages isolés : le jeton ne doit pas écrire dans la configuration
        # réelle de l'utilisateur (même pattern que test_logs_api).
        cfg = Path(tempfile.mkdtemp(prefix="mygcflow-logphotos-cfg-"))
        self.addCleanup(shutil.rmtree, cfg, True)
        for name, value in {"CONFIG_DIR": cfg, "PROFILES_DIR": cfg / "profiles",
                            "SETTINGS_PATH": cfg / "settings.json"}.items():
            patcher = mock.patch.object(settings_manager, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        settings_manager.write_json(settings_manager.SETTINGS_PATH, {})
        self.manager = settings_manager.SettingsManager()
        for module in (gc_logs_mod, parcours_mod):
            patcher = mock.patch.object(module, "get_settings_manager", lambda: self.manager)
            patcher.start()
            self.addCleanup(patcher.stop)

    def wait(self, task_id):
        for _ in range(200):
            body = self.get(f"/tasks/{task_id}?include_result=true").get_json()
            if body["state"] in ("finished", "failed"):
                return body
            time.sleep(0.02)
        self.fail("tâche jamais terminée")

    def test_request_carries_the_photos_choice_to_the_bookmarklet(self):
        self.find("GC1", "2025-07-12")
        db.session.commit()
        parcours = self.create()
        url = f"/api/parcours/{parcours['id']}/collect"
        self.assertEqual(self.post(url, {"mode": "all", "photos": "oui"}).status_code, 400)
        state = self.post(url, {"mode": "all", "photos": True}).get_json()
        self.assertTrue(state["request"]["photos"])
        self.assertEqual(state["logPhotos"], {"available": 0, "imported": 0, "skipped": 0, "missing": 0, "task": None})
        self.assertTrue(self.gc_logs.current_collect_request()["photos"])
        # Le favori la lit dans /receive/state.
        self.manager.update_app_settings(lambda s: replace(s, logs_receive_token="jeton"))
        served = self.client.get("/api/logs/receive/state", base_url=HOST,
                                 headers={"X-MyGCFlow-Token": "jeton"}).get_json()
        self.assertTrue(served["request"]["photos"])
        state = self.post(url, {"mode": "all"}).get_json()
        self.assertFalse(state["request"]["photos"])

    def test_sealed_export_remembers_the_photos_choice(self):
        self.find("GC1", "2025-07-12")
        db.session.commit()
        parcours = self.create()
        self.post(f"/api/parcours/{parcours['id']}/collect", {"mode": "all", "photos": True})
        asked = self.gc_logs.current_collect_request()
        token = self.gc_logs._store_pending(b"{}", "export", 0, received=True, summary={},
                                            collect_request=asked)
        pending = self.gc_logs._received_pending()
        self.assertEqual((pending["import_token"], pending["photos"]), (token, True))

    def test_download_task(self):
        self.setup_data()
        parcours = self.create()
        url = f"/api/parcours/{parcours['id']}/log-photos"
        with self.fake_fetch():
            response = self.post(url, {})
            self.assertEqual(response.status_code, 202, response.get_json())
            body = self.wait(response.get_json()["task_id"])
        self.assertEqual(body["state"], "finished", body)
        self.assertEqual(body["result"]["imported"], 4)
        state = self.get(f"/api/parcours/{parcours['id']}/collect").get_json()["logPhotos"]
        self.assertEqual(state, {"available": 4, "imported": 4, "skipped": 0, "missing": 0, "task": None})
        # Plus rien à récupérer.
        self.assertEqual(self.post(url, {}).status_code, 400)
        self.assertEqual(self.post("/api/parcours/999/log-photos", {}).status_code, 404)


class ExportTests(_ParcoursPhotos):
    def test_zip_round_trip_keeps_the_log_origin(self):
        self.setup_data()
        parcours = self.create()
        with self.fake_fetch():
            parcours_log_photos.import_photos(db.session, parcours["id"])
        archive = self.get(f"/api/parcours/{parcours['id']}/export.zip").data
        response = self.client.post("/api/parcours/import", headers={"Origin": HOST}, base_url=HOST,
                                    data={"archive": (__import__("io").BytesIO(archive), "p.zip")},
                                    content_type="multipart/form-data")
        self.assertEqual(response.status_code, 201, response.get_json())
        copy = response.get_json()["parcours"]["id"]
        self.assertEqual(parcours_log_photos.status(db.session, copy),
                         {"available": 4, "imported": 4, "skipped": 0, "missing": 0})
