"""Cartons de la lecture de la page Parcours (parcours_cards.py).

Écrit aussi tests/fixtures/parcours/parcours_cards.json, que le test JS
(tests/js/parcours_cards.test.mjs) compare à sa copie des défauts, choix et
bornes.
"""

import json
import unittest
from pathlib import Path

import parcours_cards as pc
from settings_manager import MapProfile, coerce_profile

FIXTURE = Path(__file__).parent / "fixtures" / "parcours" / "parcours_cards.json"


class ParcoursCardsTests(unittest.TestCase):
    def test_table_fixture_is_up_to_date(self):
        table = pc.parcours_cards_table()
        expected = json.dumps(table, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
        FIXTURE.parent.mkdir(parents=True, exist_ok=True)
        current = FIXTURE.read_text(encoding="utf-8") if FIXTURE.exists() else None
        if current != expected:
            FIXTURE.write_text(expected, encoding="utf-8")
        self.assertEqual(json.loads(FIXTURE.read_text(encoding="utf-8")), table)

    def test_defaults_keep_the_previous_rendering(self):
        defaults = pc.parcours_cards_defaults()
        # Contenu d'avant : tout sauf les dates du carton final ; couleurs
        # de la fiche des caches.
        self.assertTrue(defaults["follow_info"])
        self.assertFalse(defaults["end_dates"])
        self.assertEqual(defaults["open_text"], "")
        self.assertEqual(defaults["position"], "top")
        self.assertEqual(defaults["size"], 100)
        self.assertEqual(pc.coerce_parcours_cards(None), defaults)

    def test_coercion_bounds_and_choices(self):
        out = pc.coerce_parcours_cards({
            "design": "band", "font": "comic", "position": "middle", "size": 400,
            "background_opacity": "-3", "text_color": "#ABCDEF", "accent_color": "blue",
            "day_gap": False, "follow_info": "no", "open_text": 12,
            "end_text": "  À   bientôt\n\tsur les chemins  ",
        })
        self.assertEqual(out["design"], "band")
        self.assertEqual(out["font"], "sans")
        self.assertEqual(out["position"], "top")
        self.assertEqual(out["size"], 160)
        self.assertEqual(out["background_opacity"], 0)
        self.assertEqual(out["text_color"], "#abcdef")
        self.assertEqual(out["accent_color"], "#0072c6")
        self.assertIs(out["day_gap"], False)
        self.assertIs(out["follow_info"], True)
        self.assertEqual(out["open_text"], "")
        self.assertEqual(out["end_text"], "À bientôt sur les chemins")
        self.assertEqual(pc.coerce_parcours_cards({"size": True})["size"], 100)
        self.assertEqual(pc.coerce_parcours_cards({"size": float("nan")})["size"], 100)

    def test_missing_fields_keep_the_current_value(self):
        current = pc.coerce_parcours_cards({"design": "text", "end_text": "Fin"})
        out = pc.coerce_parcours_cards({"size": 120}, current)
        self.assertEqual(out["design"], "text")
        self.assertEqual(out["end_text"], "Fin")
        self.assertEqual(out["size"], 120)

    def test_text_cases_and_rounding_match_javascript(self):
        table = pc.parcours_cards_table()
        for raw, expected in table["texts"]:
            self.assertEqual(pc.coerce_parcours_cards({"open_text": raw})["open_text"], expected)
        for key, cases in table["rounding"].items():
            for value, expected in cases:
                self.assertEqual(pc.coerce_parcours_cards({key: value})[key], expected, (key, value))

    def test_profile_round_trip(self):
        profile = coerce_profile({"points": {"parcours_cards": {"design": "banner", "end_text": "Fin"}}})
        self.assertEqual(profile.points.parcours_cards["design"], "banner")
        self.assertEqual(profile.points.parcours_cards["end_text"], "Fin")
        # Thème antérieur au bloc : défauts.
        self.assertEqual(coerce_profile({"points": {}}).points.parcours_cards, pc.parcours_cards_defaults())
        self.assertEqual(MapProfile(name="x").points.parcours_cards, pc.parcours_cards_defaults())


if __name__ == "__main__":
    unittest.main()
