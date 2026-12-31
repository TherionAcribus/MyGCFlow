"""Apparence des étapes et du trait de la page Parcours (parcours_style.py).

Écrit aussi tests/fixtures/parcours/parcours_style.json, que le test JS
(tests/js/parcours_style.test.mjs) compare à sa copie des défauts, choix et
bornes.
"""

import json
import unittest
from pathlib import Path

import parcours_style as ps
from settings_manager import MapProfile, coerce_profile

FIXTURE = Path(__file__).parent / "fixtures" / "parcours" / "parcours_style.json"


class ParcoursStyleTests(unittest.TestCase):
    def test_table_fixture_is_up_to_date(self):
        table = ps.parcours_style_table()
        expected = json.dumps(table, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
        FIXTURE.parent.mkdir(parents=True, exist_ok=True)
        current = FIXTURE.read_text(encoding="utf-8") if FIXTURE.exists() else None
        if current != expected:
            FIXTURE.write_text(expected, encoding="utf-8")
        self.assertEqual(json.loads(FIXTURE.read_text(encoding="utf-8")), table)

    def test_defaults_keep_the_previous_look(self):
        defaults = ps.parcours_style_defaults()
        self.assertEqual(defaults["size"], 11)
        self.assertEqual(defaults["numbers"], "trip")
        self.assertEqual(defaults["plan_line"], "dashed")
        self.assertEqual(defaults["colors"]["find"], "#0072c6")
        self.assertEqual(ps.coerce_parcours_style(None), defaults)

    def test_coercion_bounds_and_choices(self):
        out = ps.coerce_parcours_style({
            "size": 40, "numbers": "everywhere", "plan_line": "solid",
            "trail_color": "#ABCDEF", "trail_width": 0, "trail_opacity": "55",
            "colors": {"lab": "#FFFFFF", "dnf": "red", "unknown": "#000000"},
        })
        self.assertEqual(out["size"], 18)
        self.assertEqual(out["numbers"], "trip")
        self.assertEqual(out["plan_line"], "solid")
        self.assertEqual(out["trail_color"], "#abcdef")
        self.assertEqual(out["trail_width"], 1)
        self.assertEqual(out["trail_opacity"], 55)
        self.assertEqual(out["colors"]["lab"], "#ffffff")
        self.assertEqual(out["colors"]["dnf"], "#868e96")
        self.assertNotIn("unknown", out["colors"])
        self.assertEqual(ps.coerce_parcours_style({"size": True})["size"], 11)
        self.assertEqual(ps.coerce_parcours_style({"size": float("nan")})["size"], 11)
        # Couleur par journée / type, trait aux couleurs des journées.
        self.assertEqual(ps.coerce_parcours_style({"color_by": "day"})["color_by"], "day")
        self.assertEqual(ps.coerce_parcours_style({"color_by": "rainbow"})["color_by"], "kind")
        # Couleur du trait : unique, par journée, par mode de transport ;
        # l'ancien booléen `trail_by_day` est encore lu.
        coerce = ps.coerce_parcours_style
        self.assertEqual(coerce({"trail_color_by": "mode"})["trail_color_by"], "mode")
        self.assertEqual(coerce({"trail_color_by": "rainbow"})["trail_color_by"], "single")
        self.assertEqual(coerce({"trail_by_day": True})["trail_color_by"], "day")
        self.assertEqual(coerce({"trail_by_day": "yes"})["trail_color_by"], "single")
        self.assertEqual(coerce({}, {"trail_by_day": True})["trail_color_by"], "day")
        self.assertEqual(coerce({}, {"trail_color_by": "mode"})["trail_color_by"], "mode")
        self.assertEqual(coerce({"trail_by_day": False}, {"trail_color_by": "mode"})["trail_color_by"], "single")
        self.assertEqual(coerce({"trail_color_by": "mode", "trail_by_day": True})["trail_color_by"], "mode")
        self.assertNotIn("trail_by_day", coerce({"trail_by_day": True}))
        # Légende des températures : booléen strict, valeur courante reprise,
        # surcharge éparse acceptée comme toute clé connue.
        self.assertEqual(coerce({"temperature_legend": False})["temperature_legend"], False)
        self.assertEqual(coerce({"temperature_legend": 0})["temperature_legend"], True)
        self.assertEqual(coerce({}, {"temperature_legend": False})["temperature_legend"], False)
        self.assertEqual(ps.clean_parcours_style_sparse({"temperature_legend": False}), {"temperature_legend": False})
        modes = coerce({"mode_colors": {"bike": "#ABCDEF", "car": "blue", "boat": "#000000"}})["mode_colors"]
        self.assertEqual(modes, {**ps.mode_colors_defaults(), "bike": "#abcdef"})
        self.assertEqual(coerce({}, {"mode_colors": {"walk": "#111111"}})["mode_colors"]["walk"], "#111111")
        # Lecture : étape en cours, étapes passées, aperçu de la suite.
        out = ps.coerce_parcours_style({"play_current": False, "play_past": "dim_days", "play_preview": True})
        self.assertEqual((out["play_current"], out["play_past"], out["play_preview"]), (False, "dim_days", True))
        out = ps.coerce_parcours_style({"play_current": 0, "play_past": "fade", "play_preview": "yes"})
        self.assertEqual((out["play_current"], out["play_past"], out["play_preview"]), (True, "normal", False))
        # PF donné : anciens booléens, lus comme la mise en avant des PF.
        out = ps.coerce_parcours_style({"favorite_mark": False, "favorite_burst": "no"})
        self.assertEqual((out["emphasis"]["favorite"]["mark"], out["emphasis"]["favorite"]["effect"]), (False, "burst"))
        self.assertNotIn("favorite_mark", out)
        self.assertNotIn("favorite_burst", out)
        # Palette des journées : 2 à 12 couleurs valides, en minuscules.
        self.assertEqual(ps.coerce_parcours_style({"day_palette": ["#ABCDEF", "red", "#000000"]})["day_palette"],
                         ["#abcdef", "#000000"])
        self.assertEqual(ps.coerce_parcours_style({"day_palette": ["#abcdef"]})["day_palette"], list(ps.DAY_PALETTE))
        self.assertEqual(len(ps.coerce_parcours_style({"day_palette": ["#111111"] * 20})["day_palette"]), 12)
        self.assertEqual(ps.coerce_parcours_style({}, {"day_palette": ["#111111", "#222222"]})["day_palette"],
                         ["#111111", "#222222"])

    def test_emphasis(self):
        defaults = ps.parcours_style_defaults()["emphasis"]
        # PF : le comportement d'avant (cœur et envol) ; DNF : rien d'actif.
        self.assertEqual((defaults["favorite"]["mark"], defaults["favorite"]["effect"]), (True, "burst"))
        self.assertEqual((defaults["dnf"]["mark"], defaults["dnf"]["effect"], defaults["dnf"]["halo"],
                          defaults["dnf"]["grow"]), (False, "none", "none", 0))
        coerce = ps.coerce_parcours_style
        # Anciens booléens d'un thème d'avant la mise en avant.
        old = coerce({"favorite_mark": False, "favorite_burst": False})["emphasis"]["favorite"]
        self.assertEqual((old["mark"], old["effect"]), (False, "none"))
        # Le bloc reçu prime sur ses anciens booléens et sur le bloc courant.
        out = coerce({"favorite_burst": False, "emphasis": {"favorite": {"effect": "sparkle"}}})
        self.assertEqual(out["emphasis"]["favorite"]["effect"], "sparkle")
        out = coerce({"emphasis": {"dnf": {"halo": "ring"}}}, {"emphasis": {"dnf": {"halo": "glow", "mark": True}}})
        self.assertEqual((out["emphasis"]["dnf"]["halo"], out["emphasis"]["dnf"]["mark"]), ("ring", True))
        # Bornes, choix, couleur.
        dnf = coerce({"emphasis": {"dnf": {"grow": 200, "duration": 2, "color": "#ABCDEF", "symbol": "skull"}}})["emphasis"]["dnf"]
        self.assertEqual((dnf["grow"], dnf["duration"], dnf["color"], dnf["symbol"]), (60, 6, "#abcdef", "cross"))
        # Cas partagés avec le test JS (emphasis_cases de la table).
        for src, cur, expected in ps.parcours_style_table()["emphasis_cases"]:
            with self.subTest(src=src, cur=cur):
                self.assertEqual(coerce(src, cur)["emphasis"], expected)

    def test_rounding_matches_javascript(self):
        for key, cases in ps.parcours_style_table()["rounding"].items():
            for value, expected in cases:
                with self.subTest(key=key, value=value):
                    self.assertEqual(ps.coerce_parcours_style({key: value})[key], expected)
                    self.assertEqual(ps.coerce_parcours_style({}, {key: value})[key], expected)

    def test_absent_fields_keep_the_current_value(self):
        current = ps.coerce_parcours_style({"numbers": "day", "colors": {"find": "#112233"}})
        out = ps.coerce_parcours_style({"size": 9}, current)
        self.assertEqual(out["numbers"], "day")
        self.assertEqual(out["colors"]["find"], "#112233")
        self.assertEqual(out["size"], 9)
        # Bloc courant incomplet (version antérieure) : complété.
        self.assertEqual(ps.coerce_parcours_style({}, {"size": 8})["trail_width"], 3)

    def test_profile_round_trip(self):
        self.assertEqual(MapProfile().points.parcours_style, ps.parcours_style_defaults())
        legacy = coerce_profile({"name": "Ancien", "points": {"size": 5}})
        self.assertEqual(legacy.points.parcours_style, ps.parcours_style_defaults())
        profile = coerce_profile({"name": "Étapes", "points": {"parcours_style": {
            "numbers": "none", "trail_color": "#ff0000",
        }}})
        self.assertEqual(profile.points.parcours_style["numbers"], "none")
        self.assertEqual(profile.points.parcours_style["trail_color"], "#ff0000")
        # Un thème modifié sans le bloc garde ses réglages.
        again = coerce_profile({"points": {"size": 6}}, base=profile)
        self.assertEqual(again.points.parcours_style["numbers"], "none")


if __name__ == "__main__":
    unittest.main()
