"""Installation des profils d'exemple, et ajout d'exemples par une version ultérieure.

Le lot initial n'est installé qu'au tout premier lancement : un exemple supprimé
ne doit jamais revenir. Les exemples ajoutés plus tard (EXAMPLES_VERSION) doivent
pourtant atteindre les installations existantes — une fois, et sans toucher aux
profils déjà présents.
"""
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import settings_manager
from parcours_cards import coerce_parcours_cards
from parcours_info import coerce_parcours_info, parcours_info_defaults
from parcours_style import coerce_parcours_style, parcours_style_defaults
from settings_manager import (
    EXAMPLE_PROFILE_BATCHES,
    EXAMPLES_ADDED_AFTER_V1,
    EXAMPLES_VERSION,
    FIRST_LAUNCH_PROFILE,
    PROFILE_MODE_MAIN,
    SettingsManager,
)


class ExampleProfileResourceTests(unittest.TestCase):
    """Hygiène des fichiers example_profiles/*.json, lus au démarrage.

    Un fichier malformé n'est pas signalé à l'utilisateur — il est simplement
    ignoré au chargement : seuls ces tests peuvent le dénoncer.
    """

    def test_every_resource_file_is_a_valid_theme_definition(self):
        import json
        from paths import resource_dir
        from settings_manager import coerce_profile

        folder = resource_dir() / "example_profiles"
        files = sorted(folder.glob("*.json"))
        self.assertGreaterEqual(len(files), 10)
        names = []
        for path in files:
            with self.subTest(file=path.name):
                data = json.loads(path.read_text(encoding="utf-8"))
                self.assertIsInstance(data.get("name"), str)
                self.assertTrue(data["name"].strip())
                names.append(data["name"])
                # L'uid est régénéré à chaque chargement : il n'a rien à
                # faire dans la ressource (tous les thèmes installés depuis
                # elle partageraient le même).
                self.assertNotIn("uid", data)
                batch = data.get("batch")
                if batch is not None:
                    self.assertIsInstance(batch, int)
                    self.assertNotIsInstance(batch, bool)
                    self.assertGreaterEqual(batch, 2)
                # Le fichier est déjà en forme validée : le coercer ne doit
                # rien y changer — une valeur hors bornes serait réécrite
                # (écrêtée) et la comparaison la dénoncerait.
                from dataclasses import asdict
                coerced = asdict(coerce_profile({k: v for k, v in data.items() if k != "batch"}))
                coerced.pop("uid", None)
                expected = {k: v for k, v in data.items() if k != "batch"}
                # infos.title.text omis dans le fichier = « titre par défaut
                # localisé » : la coercition injecte alors le défaut traduit
                # (default_factory de InfosTitle) et c'est voulu — un texte en
                # dur imposerait sa langue à tous les utilisateurs. La clé est
                # donc retirée de la comparaison quand le fichier l'omet ; tout
                # le reste reste strict.
                title = (expected.get("infos") or {}).get("title") or {}
                if isinstance(title, dict) and "text" not in title:
                    coerced_title = (coerced.get("infos") or {}).get("title") or {}
                    if isinstance(coerced_title, dict):
                        coerced_title.pop("text", None)
                self.assertEqual(expected, coerced)
        # Deux thèmes ne peuvent pas porter le même nom (un fichier par nom).
        self.assertEqual(len(names), len(set(names)))

    def test_batches_are_consistent_with_the_resource_files(self):
        # Chaque fichier en batch est répertorié, et réciproquement.
        from paths import resource_dir
        import json

        in_files = {}
        for path in sorted((resource_dir() / "example_profiles").glob("*.json")):
            data = json.loads(path.read_text(encoding="utf-8"))
            batch = data.get("batch")
            if batch is not None:
                in_files.setdefault(batch, set()).add(data["name"])
        self.assertEqual(in_files, {k: set(v) for k, v in EXAMPLE_PROFILE_BATCHES.items()})


class ExampleProfileSeedingTests(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-examples-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        self.settings_path = tmp / "settings.json"
        for name, value in {
            "CONFIG_DIR": tmp,
            "PROFILES_DIR": tmp / "profiles",
            "SETTINGS_PATH": self.settings_path,
        }.items():
            patcher = mock.patch.object(settings_manager, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        (tmp / "profiles").mkdir(parents=True, exist_ok=True)

    def _settings(self) -> dict:
        return settings_manager.read_json(self.settings_path)

    def test_first_launch_installs_every_example_including_the_animation_styles(self):
        profiles = SettingsManager().list_profiles()
        self.assertIn("Default", profiles)
        for name in EXAMPLES_ADDED_AFTER_V1:
            self.assertIn(name, profiles)
        self.assertEqual(self._settings().get("examples_version"), EXAMPLES_VERSION)

    def test_first_launch_makes_the_default_theme_the_startup_theme(self):
        manager = SettingsManager()
        self.assertEqual(
            manager.get_app_settings().default_profile_uid,
            manager.load_profile(FIRST_LAUNCH_PROFILE).uid,
        )

    def test_an_existing_installation_keeps_its_startup_theme(self):
        # Utilisateur existant sans thème par défaut : l'ajout d'exemples d'une
        # nouvelle version ne doit pas lui en imposer un.
        settings_manager.write_json(
            self.settings_path, {"examples_seeded": True, "examples_version": 2}
        )
        self.assertIsNone(SettingsManager().get_app_settings().default_profile_uid)

    def test_an_existing_installation_receives_only_the_new_examples(self):
        # Installation d'avant ces exemples : le lot initial a été posé, puis
        # l'utilisateur a supprimé tous les exemples sauf un.
        settings_manager.write_json(self.settings_path, {"examples_seeded": True})
        kept = SettingsManager().create_profile("Mon Profil")
        self.assertEqual(self._settings().get("examples_version"), EXAMPLES_VERSION)

        profiles = SettingsManager().list_profiles()
        self.assertEqual(
            sorted(profiles), sorted({"Mon Profil"} | EXAMPLES_ADDED_AFTER_V1)
        )
        # Les exemples du lot initial, supprimés, ne reviennent pas.
        self.assertNotIn("Default", profiles)
        # Le profil de l'utilisateur est intact (même uid, pas réécrit).
        self.assertEqual(SettingsManager().load_profile("Mon Profil").uid, kept.uid)

    def test_a_version_two_installation_receives_only_the_version_three_collection(self):
        settings_manager.write_json(
            self.settings_path,
            {"examples_seeded": True, "examples_version": 2},
        )

        profiles = SettingsManager().list_profiles()

        # … et les lots parus depuis (thèmes du mode Évolution, Parcours,
        # collection geocaching).
        self.assertEqual(
            set(profiles),
            set().union(*(
                EXAMPLE_PROFILE_BATCHES[version] for version in (3, 4, 5, 6)
            )),
        )
        self.assertNotIn("Cinématique", profiles)

    def test_a_new_example_deleted_by_the_user_does_not_come_back(self):
        settings_manager.write_json(self.settings_path, {"examples_seeded": True})
        manager = SettingsManager()
        name = sorted(EXAMPLES_ADDED_AFTER_V1)[0]
        manager.delete_profile(name)

        self.assertNotIn(name, SettingsManager().list_profiles())

    def test_resetting_the_settings_does_not_bring_the_examples_back(self):
        manager = SettingsManager()
        for name in list(EXAMPLES_ADDED_AFTER_V1) + ["Default"]:
            manager.delete_profile(name)
        manager.reset_app_settings()

        # Nouveau gestionnaire : c'est là que la migration s'exécuterait.
        profiles = SettingsManager().list_profiles()
        for name in list(EXAMPLES_ADDED_AFTER_V1) + ["Default"]:
            self.assertNotIn(name, profiles)

    def test_the_animation_style_uses_the_new_flash_and_appearance(self):
        manager = SettingsManager()
        cinematic = manager.load_profile("Cinématique")

        self.assertEqual(cinematic.flash.mode, "impulse")
        self.assertTrue(cinematic.points.appear_animation)
        # « Cinématique » met aussi en avant les caches des 30 derniers jours.
        self.assertEqual(cinematic.points.recent_glow_days, 30)
        # La durée du flash est un réglage de thème (Style > Flash) : elle
        # existe sur FlashOptions, bornée comme le champ.
        self.assertGreaterEqual(cinematic.flash.duration, 100)
        self.assertLessEqual(cinematic.flash.duration, 10000)

    def test_the_aesthetic_collection_stays_compact_and_explores_distinct_settings(self):
        manager = SettingsManager()
        collection = [manager.load_profile(name) for name in EXAMPLE_PROFILE_BATCHES[3]]

        # « Sakura Pastel », retiré (doublon de « Carnet Aquarelle »).
        self.assertEqual(len(collection), 2)
        self.assertTrue(all(profile.points.size <= 7 for profile in collection))
        self.assertTrue(all(
            profile.points.mode != "icone" or profile.points.icon_size <= 18
            for profile in collection
        ))
        self.assertEqual(
            {profile.map.tile_provider for profile in collection},
            {"stamenToner", "stadiaOutdoors"},
        )
        self.assertEqual(
            {profile.flash.mode for profile in collection},
            {"none", "target"},
        )
        # Aucun réglage temporel dans un thème : rythme, suivi de caméra et
        # dates vivent dans les préférences globales (AppSettings.animation).
        self.assertTrue(all(not hasattr(profile, "animation") for profile in collection))
        self.assertTrue(all(not hasattr(profile.map, "center") for profile in collection))
        self.assertTrue(all(not hasattr(profile.map, "zoom") for profile in collection))
        self.assertTrue(any(profile.points.mode == "icone" for profile in collection))

    def test_the_main_collection_explores_distinct_parcours_settings(self):
        collection = [
            profile
            for profile in SettingsManager._example_profile_definitions().values()
            if profile.mode == PROFILE_MODE_MAIN and profile.name != "Default"
        ]

        # Les blocs Parcours de chaque thème passent la coercion sans perte.
        for profile in collection:
            self.assertEqual(
                profile.points.parcours_style,
                coerce_parcours_style(profile.points.parcours_style),
            )
            self.assertEqual(
                profile.points.parcours_info,
                coerce_parcours_info(profile.points.parcours_info),
            )
            self.assertEqual(
                profile.points.parcours_cards,
                coerce_parcours_cards(profile.points.parcours_cards),
            )
        # La collection explore les mécanismes du rendu Parcours : couleurs
        # par journée et par type, trait coloré par journée ou par mode de
        # transport, étapes passées atténuées.
        self.assertEqual(
            {profile.points.parcours_style["color_by"] for profile in collection},
            {"kind", "day", "type"},
        )
        self.assertEqual(
            {profile.points.parcours_style["trail_color_by"] for profile in collection},
            {"single", "day", "mode"},
        )
        self.assertTrue(any(
            profile.points.parcours_style["play_past"] != "normal" for profile in collection
        ))
        # La fiche des caches : au moins un thème la place près de l'étape,
        # un autre en cartouche fixe, un autre la laisse coupée.
        self.assertTrue(any(
            profile.points.parcours_info["near"] != "none" for profile in collection
        ))
        self.assertTrue(any(
            profile.points.parcours_info["fixed"] != "none" for profile in collection
        ))
        self.assertTrue(any(
            profile.points.parcours_info["near"] == "none"
            and profile.points.parcours_info["fixed"] == "none"
            for profile in collection
        ))
        # Les fiches affichées ne se ressemblent pas toutes.
        designs = {
            profile.points.parcours_info["design"] for profile in collection
            if profile.points.parcours_info["near"] != "none"
            or profile.points.parcours_info["fixed"] != "none"
        }
        self.assertGreaterEqual(len(designs), 3)

    def test_the_geocaching_collection_shows_what_the_others_do_not(self):
        definitions = SettingsManager._example_profile_definitions()
        collection = [definitions[name] for name in EXAMPLE_PROFILE_BATCHES[6]]
        others = [
            profile for name, profile in definitions.items()
            if profile.mode == PROFILE_MODE_MAIN and name not in EXAMPLE_PROFILE_BATCHES[6]
        ]

        def styles(profiles, key):
            return {profile.points.parcours_style[key] for profile in profiles}

        def infos(profiles, key):
            return {profile.points.parcours_info[key] for profile in profiles}

        # Points du thème sur le Parcours (smileys de « Found it! »).
        self.assertIn("theme", styles(collection, "render"))
        self.assertNotIn("theme", styles(others, "render"))
        self.assertEqual(definitions["Found it!"].points.icon_set, "smiley")
        # Trace seule : ni numéros ni ligne du plan (« GPSr »).
        self.assertIn("none", styles(collection, "numbers"))
        self.assertIn("none", styles(collection, "plan_line"))
        # Code GC dans la fiche, fiche réservée aux PF donnés.
        self.assertIn(True, infos(collection, "code"))
        self.assertNotIn(True, infos(others, "code"))
        self.assertIn("favorites", infos(collection, "filter"))
        # Chaque thème de la collection affiche sa fiche.
        for profile in collection:
            info = profile.points.parcours_info
            self.assertTrue(info["near"] != "none" or info["fixed"] != "none", profile.name)
        # Fonds et flashs : pas deux fois le même dans la collection.
        self.assertEqual(len({p.flash.mode for p in collection}), len(collection))
        # Le carton final de « Found it! » signe comme un log.
        self.assertEqual(definitions["Found it!"].points.parcours_cards["end_text"], "TFTC !")

    def test_existing_examples_get_their_own_parcours_look(self):
        definitions = SettingsManager._example_profile_definitions()
        for name, profile in definitions.items():
            if profile.mode != PROFILE_MODE_MAIN:
                continue
            if name == "Default":
                # Baseline : les deux blocs Parcours restent au défaut.
                self.assertEqual(
                    profile.points.parcours_style, parcours_style_defaults()
                )
                self.assertEqual(
                    profile.points.parcours_info, parcours_info_defaults()
                )
            else:
                self.assertNotEqual(
                    profile.points.parcours_style, parcours_style_defaults()
                )


if __name__ == "__main__":
    unittest.main()
