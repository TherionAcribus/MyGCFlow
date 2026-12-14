"""Démarrage refusé quand la base vient d'une version plus récente."""
import unittest
from unittest import mock

import launcher
import migrations


class NewerSchemaStartupTests(unittest.TestCase):
    def test_le_message_explique_le_refus_et_la_version_attendue(self):
        error = migrations.NewerSchemaError(
            migrations.LATEST_VERSION + 1,
            migrations.LATEST_VERSION,
        )

        with mock.patch.object(launcher, "setup_logging"), \
                mock.patch.object(launcher, "_apply_install_language"), \
                mock.patch.object(launcher, "_language", return_value="fr"), \
                mock.patch.object(
                    launcher, "find_port",
                    return_value=(launcher.PREFERRED_PORT, False)), \
                mock.patch.object(launcher, "create_server", side_effect=error), \
                mock.patch.object(launcher, "_message_box", return_value=True) as message_box:
            result = launcher.main(["--no-browser", "--no-tray"])

        self.assertEqual(result, 1)
        message_box.assert_called_once()
        text = message_box.call_args.args[0]
        self.assertIn(f"schéma v{migrations.LATEST_VERSION + 1}", text)
        self.assertIn(f"v{migrations.LATEST_VERSION} ou antérieur", text)
        self.assertIn("La base n'a pas été modifiée", text)
        self.assertIn("Réinstallez la version la plus récente", text)

    def test_les_trois_langues_ont_un_message_complet(self):
        for labels in launcher._LABELS.values():
            text = labels["newer_schema"].format(
                current=42, supported=41, log="journal.log", data="donnees")
            self.assertIn("42", text)
            self.assertIn("41", text)
            self.assertIn("journal.log", text)
            self.assertIn("donnees", text)


if __name__ == "__main__":
    unittest.main()
