"""Notes de Release multilingues : assemblage par la CI, lecture par l'application."""

import io
import re
import shutil
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path

import options
import release_notes
from release_notes import assemble, build, select_section, split_sections

SECTIONS = {
    "fr": "Une version.\n\n## Nouveautés\n\n- Première nouveauté\n- Seconde nouveauté\n",
    "en": "A release.\n\n## What's new\n\n- First feature\n- Second feature\n",
    "de": "Eine Version.\n\n## Neuigkeiten\n\n- Erste Neuerung\n- Zweite Neuerung\n",
}


class AssembleTests(unittest.TestCase):

    def test_one_language_is_kept_as_is(self):
        """Seul le français : corps identique aux Releases ≤ 0.0.9."""
        self.assertEqual(assemble({"fr": SECTIONS["fr"]}), SECTIONS["fr"])

    def test_sections_are_folded_in_a_fixed_order(self):
        body = assemble({"de": SECTIONS["de"], "en": SECTIONS["en"], "fr": SECTIONS["fr"]})

        self.assertLess(body.index("lang:fr"), body.index("lang:en"))
        self.assertLess(body.index("lang:en"), body.index("lang:de"))
        self.assertEqual(body.count("<details>"), 3)
        self.assertEqual(body.count("</details>"), 3)
        self.assertNotIn("<details open", body)
        # Le Markdown d'une section n'est rendu par GitHub qu'après une ligne
        # vide suivant <summary>.
        self.assertIn("<summary><b>English</b></summary>\n\nA release.", body)

    def test_marker_and_summary_share_one_line(self):
        """Une seule ligne parasite par langue dans les applications ≤ 0.0.10."""
        body = assemble(SECTIONS)
        line = next(l for l in body.splitlines() if "lang:de" in l)
        self.assertEqual(line, "<!-- lang:de --><details><summary><b>Deutsch</b></summary>")

    def test_empty_sections_are_skipped(self):
        self.assertEqual(assemble({"fr": SECTIONS["fr"], "en": "  \n"}), SECTIONS["fr"])

    def test_nothing_to_assemble_is_an_error(self):
        with self.assertRaises(ValueError):
            assemble({})


class SelectSectionTests(unittest.TestCase):

    def setUp(self):
        self.body = assemble(SECTIONS)

    def test_round_trip(self):
        self.assertEqual(
            split_sections(self.body),
            {code: text.strip() for code, text in SECTIONS.items()},
        )

    def test_language_of_the_interface(self):
        self.assertEqual(select_section(self.body, "de"), SECTIONS["de"].strip())
        self.assertEqual(select_section(self.body, "en_GB"), SECTIONS["en"].strip())
        self.assertEqual(select_section(self.body, "fr-FR"), SECTIONS["fr"].strip())

    def test_missing_language_falls_back_to_english_then_french(self):
        self.assertEqual(select_section(self.body, "it"), SECTIONS["en"].strip())
        body = assemble({"fr": SECTIONS["fr"], "de": SECTIONS["de"]})
        self.assertEqual(select_section(body, "it"), SECTIONS["fr"].strip())
        self.assertEqual(select_section(body, None), SECTIONS["fr"].strip())

    def test_body_without_marker_is_returned_whole(self):
        body = "## What's Changed\n* Une entrée\n"
        self.assertEqual(select_section(body, "de"), body)
        self.assertEqual(select_section(None, "de"), "")

    def test_body_edited_on_github_keeps_working(self):
        """Corps retouché à la main : CRLF, `<details open>`, repère espacé."""
        body = (
            "<!--  lang:en  -->\r\n<details open>\r\n<summary>English</summary>\r\n\r\n"
            "- Feature\r\n\r\n</details>\r\n\r\n"
            "<!-- lang:fr --><details><summary><b>Français</b></summary>\r\n\r\n"
            "- Nouveauté\r\n\r\n</details>\r\n"
        )
        self.assertEqual(select_section(body, "en").split(), ["-", "Feature"])
        self.assertEqual(select_section(body, "fr").split(), ["-", "Nouveauté"])


class ChangelogTests(unittest.TestCase):
    """La modale de mise à jour ne montre que la langue de l'interface."""

    def test_changelog_lines_of_a_multilingual_body(self):
        body = assemble(SECTIONS)
        self.assertEqual(options._changelog_lines(body, "de"),
                         ["Eine Version.", "Erste Neuerung", "Zweite Neuerung"])
        self.assertEqual(options._changelog_lines(body, "fr"),
                         ["Une version.", "Première nouveauté", "Seconde nouveauté"])

    def test_no_wrapper_markup_leaks_into_the_modal(self):
        lines = options._changelog_lines(assemble(SECTIONS), "en")
        self.assertFalse([l for l in lines if "details" in l or "summary" in l or "lang:" in l])

    def test_cap_applies_to_the_chosen_section_only(self):
        """Avant : trois langues bout à bout, l'anglais coupé par la borne."""
        many = "\n".join(f"- Entrée {n}" for n in range(30))
        body = assemble({"fr": many, "en": many.replace("Entrée", "Item")})
        lines = options._changelog_lines(body, "en")
        self.assertEqual(len(lines), 30)
        self.assertTrue(all(l.startswith("Item") for l in lines))


class BuildTests(unittest.TestCase):

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="mygcflow-release-notes-"))
        self.addCleanup(shutil.rmtree, self.dir, True)

    def _write(self, name, text):
        (self.dir / name).write_text(text, encoding="utf-8")

    def test_reads_the_three_files(self):
        self._write("1.2.0.md", SECTIONS["fr"])
        self._write("1.2.0.en.md", SECTIONS["en"])
        self._write("1.2.0.de.md", SECTIONS["de"])

        body, missing = build("1.2.0", self.dir)

        self.assertEqual(missing, [])
        self.assertEqual(body, assemble(SECTIONS))

    def test_missing_translation_is_reported(self):
        self._write("1.2.0.md", SECTIONS["fr"])
        self._write("1.2.0.en.md", SECTIONS["en"])

        body, missing = build("1.2.0", self.dir)

        self.assertEqual(missing, ["de"])
        self.assertNotIn("lang:de", body)

    def test_french_notes_are_required(self):
        self._write("1.2.0.en.md", SECTIONS["en"])
        with self.assertRaises(FileNotFoundError):
            build("1.2.0", self.dir)

    def test_command_line_writes_the_body_and_warns(self):
        self._write("1.2.0.md", SECTIONS["fr"])
        self._write("1.2.0.en.md", SECTIONS["en"])
        out = self.dir / "body.md"
        stderr = io.StringIO()

        with redirect_stderr(stderr):
            code = release_notes.main(["1.2.0", "--notes-dir", str(self.dir), "--out", str(out)])

        self.assertEqual(code, 0)
        self.assertEqual(out.read_text(encoding="utf-8"), build("1.2.0", self.dir)[0])
        self.assertIn("::warning::", stderr.getvalue())
        self.assertIn("« de »", stderr.getvalue())


    def test_command_line_require_all_fails_without_a_translation(self):
        self._write("1.2.0.md", SECTIONS["fr"])
        self._write("1.2.0.en.md", SECTIONS["en"])
        out = self.dir / "body.md"
        stderr = io.StringIO()

        with redirect_stderr(stderr):
            code = release_notes.main([
                "1.2.0", "--notes-dir", str(self.dir), "--out", str(out), "--require-all",
            ])

        self.assertEqual(code, 1)
        self.assertFalse(out.exists())
        self.assertIn("::error::", stderr.getvalue())
        self.assertIn("« de »", stderr.getvalue())


class ReleaseWorkflowTests(unittest.TestCase):
    """Le workflow exige des notes rédigées dans les trois langues."""

    def test_publish_requires_release_notes_in_all_languages(self):
        workflow = (
            Path(__file__).resolve().parents[1] / ".github" / "workflows" / "release.yml"
        ).read_text(encoding="utf-8")

        self.assertIn('if [ ! -f "$notes" ]', workflow)
        self.assertIn('::error::Notes de Release absentes', workflow)
        self.assertIn('--require-all', workflow)
        self.assertNotIn('--generate-notes', workflow)


class PublishedNotesTests(unittest.TestCase):
    """Les notes du dépôt : chaque traduction a son original français."""

    TRANSLATION_RE = re.compile(r"^(.+)\.(en|de)\.md$")

    def _translated(self):
        for path in release_notes.NOTES_DIR.iterdir():
            match = self.TRANSLATION_RE.match(path.name)
            if match:
                yield match.group(1)

    def test_every_translation_has_french_notes(self):
        for version in self._translated():
            with self.subTest(version=version):
                self.assertTrue(release_notes.notes_path(version, "fr").is_file())

    def test_translated_versions_assemble(self):
        for version in set(self._translated()):
            with self.subTest(version=version):
                body, _missing = build(version)
                self.assertIn("lang:fr", body)


if __name__ == "__main__":
    unittest.main()
