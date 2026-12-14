import gettext
import unittest
from pathlib import Path

from babel.messages.extract import extract_from_file


ROOT = Path(__file__).resolve().parents[1]


class UiLocalizationTests(unittest.TestCase):
    def test_preferences_use_french_canonical_msgids(self):
        template = (ROOT / "templates" / "menu_options.html").read_text(encoding="utf-8")

        for legacy_msgid in (
            "Language Choice",
            "English",
            "Check for a new version at startup",
            "Default profile at startup",
            "Check for a new version",
            "Home",
        ):
            self.assertNotIn(f'_("{legacy_msgid}")', template)

        for canonical_msgid in (
            "Choix de la langue",
            "Vérifier les nouvelles versions au démarrage",
            "Thème visuel par défaut au démarrage",
            "Vérifier les mises à jour",
            "Accueil",
        ):
            self.assertIn(f'_("{canonical_msgid}")', template)

        # Les noms de langues sont affichés dans leur propre langue, en dur et
        # volontairement non traduits : quelqu'un de coincé dans une langue
        # qu'il ne lit pas doit retrouver la sienne.
        for native in ("Deutsch", "English", "Français"):
            self.assertIn(f">{native}<", template)
            self.assertNotIn(f'_("{native}")', template)

    def test_ui_toast_literals_are_marked_for_babel_extraction(self):
        extracted = extract_from_file(
            "javascript",
            ROOT / "static" / "js" / "ui.js",
            keywords={"t": None},
            comment_tags=(),
            options={},
        )
        msgids = {
            message if isinstance(message, str) else message[0]
            for _, message, _, _ in extracted
        }

        for msgid in (
            "Durée de l'animation calée sur la musique",
            "Erreur lors de la lecture du fichier audio",
            "Coordonnées invalides. Ex: 48.85, 2.35 ou N 49° 16.029 E 006° 07.512",
            "Coordonnées invalides. Ex: N 49° 16.029 / E 006° 07.512",
            "Enregistrement du centre par défaut impossible",
            "Vide : nom du thème actif.",
            "Impossible d’ouvrir le dossier vidéo",
            "Erreur lors de l’ouverture du dossier vidéo",
            "Images de capture supprimées",
            "Nettoyage",
            "Assemblage en cours",
        ):
            self.assertIn(msgid, msgids)

    def test_update_version_heading_is_marked_for_babel_extraction(self):
        extracted = extract_from_file(
            "javascript",
            ROOT / "static" / "js" / "update_checker.mjs",
            keywords={"t": None},
            comment_tags=(),
            options={},
        )
        msgids = {
            message if isinstance(message, str) else message[0]
            for _, message, _, _ in extracted
        }

        for msgid in (
            "Version ${version}",
            "Mise à jour Linux : fermez MyGCFlow, décompressez l’archive téléchargée, ouvrez un terminal dans le dossier MyGCFlow obtenu, puis lancez ./install.sh. Le script remplace l’installation dans ~/.local/opt/MyGCFlow ; vos données et réglages sont conservés.",
        ):
            self.assertIn(msgid, msgids)

    def test_english_catalog_translates_preferences_and_toasts(self):
        catalog = gettext.translation(
            "messages",
            localedir=ROOT / "translations",
            languages=["en"],
        )

        expected = {
            "Choix de la langue": "Language choice",
            "Vérifier les nouvelles versions au démarrage": "Check for new versions at startup",
            "Thème visuel par défaut au démarrage": "Default visual theme at startup",
            "Accueil": "Home",
            "Format non supporté": "Unsupported format",
            "Erreur lors de la lecture du fichier audio": "Error reading the audio file",
            "Enregistrement du centre par défaut impossible": "Could not save the default map center",
            "Vide : nom du thème actif.": "Empty: name of the active theme.",
            "Impossible d’ouvrir le dossier vidéo": "Unable to open the video folder",
            "Images de capture supprimées": "Capture images deleted",
            "Supprimer les images de capture inutilisées": "Delete unused capture images",
        }
        for msgid, translated in expected.items():
            self.assertEqual(catalog.gettext(msgid), translated)


if __name__ == "__main__":
    unittest.main()
