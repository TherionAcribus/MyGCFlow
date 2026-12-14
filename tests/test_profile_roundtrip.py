"""Aller-retour complet d'un thème à travers l'API : PUT → GET puis
export → import, pour CHAQUE champ de MapProfile, avec des valeurs non
par défaut.

Garde anti-oubli : un réglage ajouté au thème doit être fusionné par le
PUT, écrit, relu et exporté sans code supplémentaire. Les réglages de
l'onglet Zones n'étaient jamais enregistrés (section absente de la
fusion du PUT) et le relief IGN n'était ni relu ni exporté (absent de
_profile_to_dict) avant leur correction — le client envoyait ces blocs,
le serveur répondait succès, et les valeurs disparaissaient au
rechargement.

Le test envoie un thème dont chaque feuille est mutée à une valeur non
par défaut, puis compare le GET à la coercition attendue. Deux
vérifications par feuille :

- la valeur relue est exactement celle attendue (rien n'est perdu ni
  altéré en chemin) ;
- la valeur attendue n'est pas la valeur par défaut — sinon la mutation
  était invalide et la feuille ne testerait rien. Une feuille qui échoue
  ici doit recevoir une entrée dans MUTATION_OVERRIDES (ou, pour un
  champ tout neuf, faire vérifier sa prise en charge par coerce_profile).
"""
import copy
import re
import shutil
import tempfile
import unittest
from dataclasses import asdict
from pathlib import Path
from unittest import mock

from flask import Flask

import settings_manager
from settings_manager import MapProfile, SettingsManager, coerce_profile

HEX_RE = re.compile(r"^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$")

# Valeurs non par défaut VALIDES pour les feuilles que les règles
# génériques ne savent pas muter : listes fermées (choix, ensembles
# numériques), dates. Tout ce qui est booléen, nombre borné libre,
# couleur hexadécimale ou texte libre est muté sans figurer ici.
MUTATION_OVERRIDES = {
    "map/tile_provider": "vectorMap",
    "map/toner_options/variant": "dark",
    "points/shape": "triangle",
    "points/mode": "icone",
    "points/icon_set": "smiley",
    "points/owner_shape": "square",
    "points/dnf_shape": "diamond",
    "points/dnf_icon": "type",
    "points/poses_effects/popularity/scale": "fixed",
    "points/poses_effects/archived_style": "ghost",
    "points/poses_names/duration_mode": "rhythm",
    "points/poses_names/grouping": "separate",
    "points/poses_names/path": "toward",
    "points/poses_names/direction": "down",
    "points/poses_names/trajectory": "arc",
    "points/poses_names/easing": "linear",
    "points/poses_names/entrance": "pop",
    "points/poses_names/exit": "shrink",
    "points/poses_names/font": "serif",
    "points/poses_names/color_mode": "event",
    "points/poses_names/background": "pill",
    "points/parcours_style/render": "theme",
    "points/parcours_style/numbers": "day",
    "points/parcours_style/color_by": "day",
    "points/parcours_style/plan_line": "solid",
    "points/parcours_style/trail_color_by": "mode",
    "points/parcours_style/play_past": "dim",
    "points/parcours_style/emphasis/favorite/symbol": "star",
    "points/parcours_style/emphasis/favorite/halo": "glow",
    "points/parcours_style/emphasis/favorite/effect": "sparkle",
    "points/parcours_style/emphasis/favorite/intensity": "high",
    "points/parcours_style/emphasis/dnf/symbol": "question",
    "points/parcours_style/emphasis/dnf/halo": "glow",
    "points/parcours_style/emphasis/dnf/effect": "pulse",
    "points/parcours_style/emphasis/dnf/intensity": "high",
    "points/parcours_info/near": "all",
    "points/parcours_info/fixed": "top",
    "points/parcours_info/filter": "favorites",
    "points/parcours_info/design": "banner",
    "points/parcours_info/font": "serif",
    "points/parcours_info/accent": "fixed",
    "points/parcours_cards/design": "banner",
    "points/parcours_cards/font": "serif",
    "points/parcours_cards/position": "bottom",
    "infos/title_css": "color: red",
    "infos/infos_css": "color: blue",
    "zones/level": "country",
    "zones/measure": "first_day",
    "zones/scale": "linear",
    "zones/legend_position": "top-right",
    "zones/share_base": "all",
    "zones/grid_size": 50,
    "zones/compare_date": "2024-01-02",
    "trail/routing": "day",
    "trail/jump_style": "dashed",
    "trail/curve": "smooth",
    "trail/line_style": "dotted",
    "trail/effect": "glow",
    "trail/head": "pulse",
    "trail/persist_days": 90,
}

# Métadonnées du fichier de thème, jamais reprises du client par le PUT.
METADATA_KEYS = ("version", "name", "uid", "mode")


def _mutate_hex(value: str) -> str:
    # Remplace le premier chiffre hexadécimal : toujours valide, toujours
    # différent ('#ff5722' → '#0f5722', '#0f172a' → '#1f172a').
    digit = value[1]
    return "#" + ("0" if digit.lower() != "0" else "1") + value[2:]


def _mutate_leaf(path: str, value):
    """Valeur non par défaut candidate pour une feuille du thème."""
    if path in MUTATION_OVERRIDES:
        return MUTATION_OVERRIDES[path]
    if isinstance(value, bool):
        return not value
    if isinstance(value, int):
        return value + 1 if value < 50 else value - 1
    if isinstance(value, float):
        return round(value + 0.25, 4) if value < 1.0 else round(value - 0.25, 4)
    if isinstance(value, str):
        if HEX_RE.match(value):
            return _mutate_hex(value)
        # Formes de flash : « none » est admise partout, « star » aussi —
        # l'une des deux diffère forcément de la valeur par défaut.
        if (path.startswith("flash/") and path.endswith("/mode")) or path == "flash/mode":
            return "none" if value != "none" else "star"
        # Types de couleur : « gc »/« fix » sont valides dans les deux tables.
        if path.endswith("color_type"):
            return "gc" if value != "gc" else "fix"
        return "x" + value if value else "x"
    if isinstance(value, list):
        return [_mutate_leaf(path, item) for item in value]
    raise AssertionError(f"type de feuille non géré pour {path}: {type(value)}")


def mutate_payload(payload, path=""):
    """Copie de `payload` dont chaque feuille est remplacée par sa mutation."""
    out = {}
    for key, value in payload.items():
        child = f"{path}/{key}" if path else key
        if isinstance(value, dict):
            out[key] = mutate_payload(value, child)
        else:
            out[key] = _mutate_leaf(child, value)
    return out


def iter_leaves(payload, path=""):
    """(chemin, valeur) de chaque feuille non-dictionnaire."""
    for key, value in payload.items():
        child = f"{path}/{key}" if path else key
        if isinstance(value, dict):
            yield from iter_leaves(value, child)
        else:
            yield child, value


def leaf_at(payload, path):
    node = payload
    for part in path.split("/"):
        node = node[part]
    return node


class ThemeRoundTripTests(unittest.TestCase):
    def setUp(self):
        # Constantes redirigées : sans cela le test écrirait dans les profils
        # réels de l'utilisateur (%APPDATA%\MyGCFlow).
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-profile-roundtrip-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        for name, value in {
            "CONFIG_DIR": tmp,
            "PROFILES_DIR": tmp / "profiles",
            "SETTINGS_PATH": tmp / "settings.json",
        }.items():
            patcher = mock.patch.object(settings_manager, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        settings_manager.write_json(settings_manager.SETTINGS_PATH, {
            "examples_seeded": True,
            "examples_version": settings_manager.EXAMPLES_VERSION,
        })
        self.manager = SettingsManager()

        # Import tardif, sous les constantes redirigées : le blueprint construit
        # un SettingsManager au moment de son import.
        from blueprints import profiles as profiles_bp_module

        patcher = mock.patch.object(profiles_bp_module, 'settings_manager', self.manager)
        patcher.start()
        self.addCleanup(patcher.stop)

        app = Flask(__name__)
        app.register_blueprint(profiles_bp_module.profiles_bp)
        self.client = app.test_client()

        self.manager.create_profile("Alpha")

    def _full_mutated_payload(self):
        """Thème complet dont chaque feuille de réglage diffère du défaut."""
        full = asdict(MapProfile())
        return mutate_payload({k: v for k, v in full.items() if k not in METADATA_KEYS})

    def _expected_sections(self, mutated):
        """Ce que le GET doit renvoyer : la coercition de ce qui a été envoyé."""
        coerced = coerce_profile(copy.deepcopy(mutated))
        return self.manager._profile_to_dict(coerced)

    def test_every_value_round_trips_through_put_and_get(self):
        mutated = self._full_mutated_payload()
        resp = self.client.put("/api/profiles/Alpha", json=mutated)
        self.assertEqual(resp.status_code, 200, resp.get_json())

        got = self.client.get("/api/profiles/Alpha").get_json()
        expected = self._expected_sections(mutated)
        defaults = asdict(MapProfile())

        wrong_values = []
        still_default = []
        for section in settings_manager.PROFILE_SECTIONS:
            for path, expected_value in iter_leaves(expected[section], section):
                try:
                    actual_value = leaf_at(got, path)
                except (KeyError, TypeError):
                    wrong_values.append((path, expected_value, "<absent du GET>"))
                    continue
                if actual_value != expected_value:
                    wrong_values.append((path, expected_value, actual_value))
                if expected_value == leaf_at(defaults, path):
                    still_default.append((path, expected_value))

        self.assertEqual(
            wrong_values, [],
            "Feuilles perdues ou altérées entre le PUT et le GET :\n"
            + "\n".join(f"  {p}: attendu {e!r}, relu {a!r}" for p, e, a in wrong_values),
        )
        self.assertEqual(
            still_default, [],
            "Ces feuilles n'ont pas pu être mutées hors de leur valeur par "
            "défaut — le test ne vérifie rien pour elles. Ajouter une entrée "
            "dans MUTATION_OVERRIDES (ou vérifier la prise en charge du champ "
            "par coerce_profile) :\n"
            + "\n".join(f"  {p} = {v!r}" for p, v in still_default),
        )

    def test_a_partial_patch_preserves_the_unsent_sections(self):
        mutated = self._full_mutated_payload()
        self.client.put("/api/profiles/Alpha", json=mutated)

        # Patch partiel qui ne touche qu'un champ : tout le reste — zones et
        # relief IGN compris, historiquement perdus — doit survivre.
        resp = self.client.put("/api/profiles/Alpha", json={"points": {"size": 4}})
        self.assertEqual(resp.status_code, 200, resp.get_json())

        got = self.client.get("/api/profiles/Alpha").get_json()
        expected = self._expected_sections(mutated)
        mismatches = []
        for section in settings_manager.PROFILE_SECTIONS:
            for path, expected_value in iter_leaves(expected[section], section):
                if path == "points/size":
                    expected_value = 4
                actual_value = leaf_at(got, path)
                if actual_value != expected_value:
                    mismatches.append((path, expected_value, actual_value))
        self.assertEqual(
            mismatches, [],
            "Feuilles modifiées par un patch partiel sans rapport :\n"
            + "\n".join(f"  {p}: attendu {e!r}, relu {a!r}" for p, e, a in mismatches),
        )

    def test_export_and_import_preserve_every_value(self):
        mutated = self._full_mutated_payload()
        self.client.put("/api/profiles/Alpha", json=mutated)
        expected = self._expected_sections(mutated)

        payload = self.manager.export_profile_payload("Alpha", "test")
        imported = self.manager.import_profile_payload(payload)
        imported_dict = self.manager._profile_to_dict(self.manager.load_profile(imported.name))

        mismatches = []
        for section in settings_manager.PROFILE_SECTIONS:
            for path, expected_value in iter_leaves(expected[section], section):
                try:
                    actual_value = leaf_at(imported_dict, path)
                except (KeyError, TypeError):
                    actual_value = "<absent de l'import>"
                if actual_value != expected_value:
                    mismatches.append((path, expected_value, actual_value))
        self.assertEqual(
            mismatches, [],
            "Feuilles perdues ou altérées entre l'export et l'import :\n"
            + "\n".join(f"  {p}: attendu {e!r}, relu {a!r}" for p, e, a in mismatches),
        )


if __name__ == "__main__":
    unittest.main()
