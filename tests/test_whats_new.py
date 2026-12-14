"""Nouveautés après mise à jour : sélection des notes embarquées et acquittement."""

import shutil
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest import mock

from flask import Flask

import options
import settings_manager
from settings_manager import SettingsManager


def write_notes(directory, version, text, languages=()):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / f"{version}.md").write_text(text, encoding="utf-8")
    for lang in languages:
        translated = {"en": "- A feature", "de": "- Eine Neuerung"}[lang]
        (directory / f"{version}.{lang}.md").write_text(translated, encoding="utf-8")


class WhatsNewPayloadTests(unittest.TestCase):

    def setUp(self):
        self.notes_dir = Path(tempfile.mkdtemp(prefix="mygcflow-notes-"))
        self.addCleanup(shutil.rmtree, self.notes_dir, True)
        write_notes(self.notes_dir, "1.1.0", "- Première amélioration", ("en",))
        write_notes(self.notes_dir, "1.2.0", "- Deuxième amélioration")
        write_notes(self.notes_dir, "1.3.0", "- Troisième amélioration")

    def payload(self, current, seen=None, locale="fr"):
        return options.whats_new_payload(current, seen, locale=locale, notes_dir=self.notes_dir)

    def test_first_run_shows_only_the_current_version(self):
        payload = self.payload("1.3.0")

        self.assertTrue(payload["available"])
        self.assertEqual([v["version"] for v in payload["versions"]], ["1.3.0"])

    def test_update_gathers_the_versions_crossed_newest_first(self):
        payload = self.payload("1.3.0", "1.1.0")

        self.assertTrue(payload["available"])
        self.assertEqual([v["version"] for v in payload["versions"]], ["1.3.0", "1.2.0"])

    def test_already_seen_or_newer_seen_version_shows_nothing(self):
        self.assertFalse(self.payload("1.3.0", "1.3.0")["available"])
        self.assertFalse(self.payload("1.2.0", "1.3.0")["available"])

    def test_interface_language_is_used_when_available(self):
        payload = self.payload("1.1.0", locale="en")

        self.assertEqual(payload["versions"][0]["changelog"], ["A feature"])

    def test_missing_notes_show_nothing(self):
        self.assertFalse(self.payload("9.9.0")["available"])


class WhatsNewRouteTests(unittest.TestCase):

    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-whatsnew-route-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        self.notes_dir = tmp / "notes"
        write_notes(self.notes_dir, "1.0.0", "- Une nouveauté installée")
        for name, value in {
            "CONFIG_DIR": tmp / "config",
            "PROFILES_DIR": tmp / "config" / "profiles",
            "SETTINGS_PATH": tmp / "config" / "settings.json",
        }.items():
            patcher = mock.patch.object(settings_manager, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.manager = SettingsManager()

        from blueprints import core as core_bp_module

        patcher = mock.patch.object(core_bp_module, "settings_manager", self.manager)
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = mock.patch.object(options, "embedded_release_notes_dir", return_value=self.notes_dir)
        patcher.start()
        self.addCleanup(patcher.stop)

        self.app = Flask(__name__)
        self.app.config["APP_VERSION"] = "1.0.0"
        self.app.register_blueprint(core_bp_module.core_bp)
        self.client = self.app.test_client()

    def test_get_reports_notes_without_acknowledging_them(self):
        payload = self.client.get("/api/whats_new").get_json()

        self.assertTrue(payload["available"])
        self.assertEqual(payload["versions"][0]["changelog"], ["Une nouveauté installée"])
        # Tant que la modale n'a pas été fermée, le prochain lancement les
        # repropose : lire la réponse ne vaut pas acquittement.
        self.assertIsNone(self.manager.get_app_settings().release_notes_seen_version)

    def test_acknowledgement_stores_the_current_version(self):
        response = self.client.post("/api/whats_new/ack")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            self.manager.get_app_settings().release_notes_seen_version,
            "1.0.0",
        )
        self.assertFalse(self.client.get("/api/whats_new").get_json()["available"])

    def test_reset_settings_keeps_the_acknowledgement(self):
        self.client.post("/api/whats_new/ack")

        self.manager.reset_app_settings()

        self.assertEqual(
            self.manager.get_app_settings().release_notes_seen_version,
            "1.0.0",
        )


if __name__ == "__main__":
    unittest.main()
