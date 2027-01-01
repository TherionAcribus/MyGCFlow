import json
import shutil
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from flask import Flask

import settings_manager
from settings_manager import (
    AnimationPrefs,
    RecordingSettings,
    SettingsManager,
    coerce_animation_settings,
    coerce_map_center,
    coerce_profile,
    coerce_recording_settings,
    coerce_settings,
    coerce_weather_appearance,
)


class RecordingCoercionTests(unittest.TestCase):
    """Bornes des réglages vidéo lus depuis le disque.

    settings.json est un fichier éditable à la main : une valeur hors plage ne
    doit pas produire un enregistrement impossible (0 image/seconde, bitrate
    négatif, codec vide).
    """

    def test_out_of_range_values_are_clamped_to_the_ui_limits(self):
        r = coerce_recording_settings({
            "fps": 999,
            "bitrate_mbps": 0,
            "scale_factor": 12,
            "slowdown_factor": 0,
            "audio_volume": 4.5,
        })

        self.assertEqual(r.fps, 60)
        self.assertEqual(r.bitrate_mbps, 1)
        self.assertEqual(r.scale_factor, 3.0)
        self.assertEqual(r.slowdown_factor, 1)
        self.assertEqual(r.audio_volume, 4.0)

    def test_unknown_mode_and_empty_mime_fall_back_to_defaults(self):
        r = coerce_recording_settings({"mode": "quantique", "mime_type": ""})

        self.assertEqual(r.mode, "mediarecorder")
        self.assertEqual(r.mime_type, "video/webm;codecs=vp9")

    def test_unknown_color_fidelity_falls_back_to_the_compatible_format(self):
        # Le 4:4:4 n'est pas lu partout : il ne doit jamais s'appliquer par
        # accident (settings.json édité à la main, client plus ancien).
        self.assertEqual(coerce_recording_settings({}).color_fidelity, "compatible")
        self.assertEqual(coerce_recording_settings({"color_fidelity": "yuv444p"}).color_fidelity, "compatible")
        self.assertEqual(coerce_recording_settings({"color_fidelity": "fidele"}).color_fidelity, "fidele")

    def test_unknown_capture_resolution_falls_back_to_the_window_size(self):
        # La résolution pilote le facteur de rendu de la carte : une valeur
        # inventée doit ramener au comportement historique, pas à un rendu 8K.
        self.assertEqual(coerce_recording_settings({"capture_resolution": "8k"}).capture_resolution, "window")
        self.assertEqual(coerce_recording_settings({"capture_resolution": None}).capture_resolution, "window")
        self.assertEqual(coerce_recording_settings({"capture_resolution": "1440p"}).capture_resolution, "1440p")

    def test_trailing_silence_trim_is_opt_in(self):
        self.assertFalse(coerce_recording_settings({}).audio_trim_silence)
        self.assertTrue(coerce_recording_settings({"audio_trim_silence": True}).audio_trim_silence)

    def test_a_playlist_needs_two_valid_tracks(self):
        tracks = [{"file": "../a.mp3", "name": " A ", "duration": 12.5}, {"file": "b.mp3"}, {"name": "sans fichier"}]
        self.assertEqual(coerce_recording_settings({"audio_playlist": tracks}).audio_playlist, [
            {"file": "a.mp3", "name": "A", "duration": 12.5},
            {"file": "b.mp3", "name": "b.mp3", "duration": 0.0},
        ])
        self.assertEqual(coerce_recording_settings({"audio_playlist": [{"file": "a.mp3"}]}).audio_playlist, [])
        self.assertEqual(coerce_recording_settings({}).audio_playlist, [])
        self.assertTrue(coerce_recording_settings({}).audio_playlist_crossfade)

    def test_a_recent_playlist_keeps_its_tracks(self):
        recent = coerce_recording_settings({"audio_recent": [
            {"file": "mix.flac", "name": "A + B", "playlist": [{"file": "a.mp3"}, {"file": "b.mp3"}]},
            {"file": "seule.mp3", "playlist": "pas une liste"},
        ]}).audio_recent
        self.assertEqual([t["file"] for t in recent[0]["playlist"]], ["a.mp3", "b.mp3"])
        self.assertNotIn("playlist", recent[1])

    def test_the_music_end_point_defaults_to_the_end_of_the_file(self):
        self.assertEqual(coerce_recording_settings({}).audio_end_seconds, 0.0)
        self.assertEqual(coerce_recording_settings({"audio_end_seconds": 62.5}).audio_end_seconds, 62.5)
        self.assertEqual(coerce_recording_settings({"audio_end_seconds": -4}).audio_end_seconds, 0.0)
        recent = coerce_recording_settings({"audio_recent": [{"file": "a.mp3", "end": 30}]}).audio_recent
        self.assertEqual(recent[0]["end"], 30.0)

    def test_keeping_the_music_ending_is_opt_in(self):
        self.assertFalse(coerce_recording_settings({}).audio_keep_ending)
        self.assertTrue(coerce_recording_settings({"audio_keep_ending": True}).audio_keep_ending)

    def test_music_fade_out_is_opt_in(self):
        self.assertFalse(coerce_recording_settings({}).audio_fade_out)
        self.assertTrue(coerce_recording_settings({"audio_fade_out": True}).audio_fade_out)

    def test_fade_durations_have_defaults_and_bounds(self):
        r = coerce_recording_settings({})
        self.assertEqual((r.audio_fade_in, r.audio_fade_in_seconds, r.audio_fade_out_seconds), (False, 2.0, 3.0))
        r = coerce_recording_settings({"audio_fade_in": True, "audio_fade_in_seconds": 90, "audio_fade_out_seconds": 0})
        self.assertEqual((r.audio_fade_in, r.audio_fade_in_seconds, r.audio_fade_out_seconds), (True, 30.0, 0.5))

    def test_recent_music_entries_are_cleaned_and_bounded(self):
        r = coerce_recording_settings({"audio_recent": [
            {"file": "a-0123.mp3", "name": " Ma musique.mp3 ", "start": 12.5},
            {"file": "../../secret.txt", "name": "x", "start": -4},
            {"file": "a-0123.mp3", "name": "doublon"},
            {"file": "", "name": "vide"},
            "pas un objet",
            {"name": "sans fichier"},
        ]})
        self.assertEqual(r.audio_recent, [
            {"file": "a-0123.mp3", "name": "Ma musique.mp3", "start": 12.5, "end": 0.0},
            {"file": "secret.txt", "name": "x", "start": 0.0, "end": 0.0},
        ])
        many = [{"file": f"m{i}.mp3", "name": f"m{i}"} for i in range(20)]
        self.assertEqual(len(coerce_recording_settings({"audio_recent": many}).audio_recent), 8)
        self.assertEqual(coerce_recording_settings({"audio_recent": "abc"}).audio_recent, [])

    def test_the_standard_sound_level_is_on_by_default(self):
        self.assertTrue(coerce_recording_settings({}).audio_normalize)
        self.assertFalse(coerce_recording_settings({"audio_normalize": False}).audio_normalize)

    def test_loop_crossfade_is_opt_in_and_bounded(self):
        r = coerce_recording_settings({})
        self.assertEqual((r.audio_loop_crossfade, r.audio_loop_crossfade_seconds), (False, 1.0))
        r = coerce_recording_settings({"audio_loop_crossfade": True, "audio_loop_crossfade_seconds": 0.1})
        self.assertEqual((r.audio_loop_crossfade, r.audio_loop_crossfade_seconds), (True, 0.5))

    def test_music_loop_is_opt_in(self):
        self.assertFalse(coerce_recording_settings({}).audio_loop)
        self.assertTrue(coerce_recording_settings({"audio_loop": True}).audio_loop)

    def test_the_saved_music_is_a_file_name_of_the_audio_folder(self):
        r = coerce_recording_settings({"audio_file": "musique-0123abcd.mp3", "audio_file_name": " Ma musique.mp3 "})
        self.assertEqual((r.audio_file, r.audio_file_name), ("musique-0123abcd.mp3", "Ma musique.mp3"))
        # Jamais un chemin : seul le nom de fichier est gardé.
        self.assertEqual(coerce_recording_settings({"audio_file": "../../secret.txt"}).audio_file, "secret.txt")
        self.assertEqual(coerce_recording_settings({"audio_file": 12}).audio_file, "")

    def test_the_music_start_point_is_a_bounded_number_of_seconds(self):
        self.assertEqual(coerce_recording_settings({}).audio_start_seconds, 0.0)
        self.assertEqual(coerce_recording_settings({"audio_start_seconds": 12.5}).audio_start_seconds, 12.5)
        for value in (-3, "abc", None):
            self.assertEqual(coerce_recording_settings({"audio_start_seconds": value}).audio_start_seconds, 0.0)

    def test_no_display_name_without_a_saved_music(self):
        r = coerce_recording_settings({"audio_file": "", "audio_file_name": "Ma musique.mp3"})
        self.assertEqual((r.audio_file, r.audio_file_name), ("", ""))

    def test_garbage_payload_yields_defaults(self):
        self.assertEqual(coerce_recording_settings(None), coerce_recording_settings({}))


class RecordingDefaultsMatchTheClientTests(unittest.TestCase):
    """Défauts vidéo du serveur et du client, qui doivent coïncider.

    Tant que `recording_configured` est faux, le client n'applique pas les
    réglages du serveur : il garde ceux de static/json/defaultValues.json. Une
    divergence ne se voit donc que dans l'interface. C'est ainsi que le mode
    d'enregistrement s'affichait « Images + ffmpeg » chez tout nouvel
    utilisateur — le JSON disait "images", le serveur "mediarecorder" — et que
    les blocs `.mediarecorder-only` (qualité, réglages avancés, cases à cocher)
    restaient masqués.
    """

    @classmethod
    def setUpClass(cls):
        path = Path(__file__).resolve().parents[1] / "static" / "json" / "defaultValues.json"
        cls.client_record = json.loads(path.read_text(encoding="utf-8"))["record"]

    def test_the_recording_mode_is_the_same_on_both_sides(self):
        self.assertEqual(self.client_record["mode"], RecordingSettings().mode)

    def test_the_shared_recording_defaults_are_the_same_on_both_sides(self):
        # Seuls les champs décrits des deux côtés : scale_factor et les réglages
        # audio n'ont pas d'équivalent dans le JSON client.
        server = RecordingSettings()
        media = self.client_record["mediaRecorder"]

        self.assertEqual(self.client_record["fps"], server.fps)
        self.assertEqual(self.client_record["captureResolution"], server.capture_resolution)
        self.assertEqual(self.client_record["colorFidelity"], server.color_fidelity)
        self.assertEqual(media["mimeType"], server.mime_type)
        self.assertEqual(media["videoBitsPerSecond"] / 1_000_000, server.bitrate_mbps)
        self.assertEqual(media["slowdownFactor"], server.slowdown_factor)
        self.assertEqual(media["offlineNormalization"], server.offline_normalization)


class ThemeCoercionTests(unittest.TestCase):
    def test_valid_themes_are_kept_and_others_fall_back_to_system(self):
        self.assertEqual(coerce_settings({"theme": "dark"}).theme, "dark")
        self.assertEqual(coerce_settings({"theme": "light"}).theme, "light")
        self.assertEqual(coerce_settings({"theme": "neon"}).theme, "system")
        self.assertEqual(coerce_settings({}).theme, "system")


class LanguageCoercionTests(unittest.TestCase):
    """La langue enregistrée doit toujours être une langue de l'application.

    Sans validation, un settings.json édité à la main (ou un client inconnu)
    pouvait y déposer n'importe quoi : une valeur non textuelle faisait
    échouer `set_cookie` à CHAQUE lecture de /api/settings, de façon
    persistante, et une langue inconnue laissait le sélecteur vide.
    """

    def test_supported_languages_are_kept(self):
        for lang in ("de", "en", "fr"):
            self.assertEqual(coerce_settings({"language": lang}).language, lang)

    def test_an_unknown_language_falls_back_to_french(self):
        self.assertEqual(coerce_settings({"language": "klingon"}).language, "fr")
        self.assertEqual(coerce_settings({}).language, "fr")

    def test_a_non_string_language_falls_back_to_french(self):
        for value in (123, ["en"], {"lang": "en"}, None, True):
            self.assertEqual(coerce_settings({"language": value}).language, "fr")


class ProfileUidCoercionTests(unittest.TestCase):
    """Les références de thèmes sont des chaînes ou None, jamais autre chose.

    Une liste ou un objet dans settings.json (édition manuelle) faisait échouer
    le nettoyage des références (« unhashable type ») à chaque démarrage.
    """

    KEYS = ("default_profile_uid", "last_profile_uid", "evolution_default_profile_uid",
            "evolution_last_profile_uid", "poses_last_profile_uid", "parcours_last_profile_uid")

    def test_non_string_uids_are_dropped(self):
        for key in self.KEYS:
            for value in ({"a": 1}, ["x"], 42, True):
                self.assertIsNone(coerce_settings({key: value}).__getattribute__(key), key)

    def test_string_uids_are_kept(self):
        for key in self.KEYS:
            self.assertEqual(coerce_settings({key: "abc123"}).__getattribute__(key), "abc123", key)


class StrictBooleanCoercionTests(unittest.TestCase):
    """Les booléens des préférences n'acceptent que de vrais booléens JSON.

    `bool("false")` vaut True en Python : une chaîne, un nombre ou une liste
    ne doit jamais basculer une option — une valeur corrompue retombe au
    défaut, comme une valeur absente.
    """

    def test_check_updates_accepts_only_real_booleans(self):
        self.assertTrue(coerce_settings({}).check_updates)
        self.assertTrue(coerce_settings({"check_updates": True}).check_updates)
        self.assertFalse(coerce_settings({"check_updates": False}).check_updates)
        for value in ("false", "true", 0, 1, [], None):
            self.assertTrue(coerce_settings({"check_updates": value}).check_updates, value)

    def test_startup_default_profile_accepts_only_real_booleans(self):
        self.assertFalse(coerce_settings({}).startup_default_profile)
        self.assertTrue(coerce_settings({"startup_default_profile": True}).startup_default_profile)
        for value in ("true", 1, ["x"], None):
            self.assertFalse(coerce_settings({"startup_default_profile": value}).startup_default_profile, value)

    def test_recording_booleans_accept_only_real_booleans(self):
        # « true » en texte n'active pas (défaut False)…
        self.assertFalse(coerce_recording_settings({"audio_enabled": "true"}).audio_enabled)
        self.assertFalse(coerce_recording_settings({"audio_enabled": 1}).audio_enabled)
        self.assertTrue(coerce_recording_settings({"audio_enabled": True}).audio_enabled)
        # … et « false » en texte ne coupe pas (défaut True pour offline_normalization).
        self.assertTrue(coerce_recording_settings({"offline_normalization": "false"}).offline_normalization)
        self.assertTrue(coerce_recording_settings({"offline_normalization": 0}).offline_normalization)
        self.assertFalse(coerce_recording_settings({"offline_normalization": False}).offline_normalization)


class WeatherAppearanceCoercionTests(unittest.TestCase):
    """Apparence météo proposée aux parcours vierges : quatre clés validées
    indépendamment, jamais enabled ni les corrections."""

    DEFAULTS = {"badge": "top_left", "ambience": "normal", "light": True, "umbrella": True}

    def test_defaults_and_complete_valid_value(self):
        self.assertEqual(coerce_settings({}).weather_appearance, self.DEFAULTS)
        custom = {"badge": "bottom_right", "ambience": "strong", "light": False, "umbrella": False}
        self.assertEqual(coerce_settings({"weather_appearance": custom}).weather_appearance, custom)

    def test_invalid_values_fall_back_key_by_key(self):
        got = coerce_settings({"weather_appearance": {
            "badge": "en-plein-milieu",
            "ambience": "tempête",
            "light": "oui",
            "umbrella": 0,
        }}).weather_appearance
        self.assertEqual(got, self.DEFAULTS)
        got = coerce_settings({"weather_appearance": {
            "badge": "top_right",
            "ambience": "light",
            "light": False,
            "umbrella": "non",
        }}).weather_appearance
        self.assertEqual(got, {**self.DEFAULTS, "badge": "top_right", "ambience": "light", "light": False})

    def test_non_object_and_partial_object_are_safe(self):
        for value in (None, "strong", 42, []):
            self.assertEqual(coerce_settings({"weather_appearance": value}).weather_appearance, self.DEFAULTS, value)
        self.assertEqual(
            coerce_settings({"weather_appearance": {"badge": "none"}}).weather_appearance,
            {**self.DEFAULTS, "badge": "none"})
        self.assertEqual(
            coerce_settings({"weather_appearance": {
                **self.DEFAULTS, "enabled": True, "fixes": {"2026-01-01": {}}, "surprise": 1,
            }}).weather_appearance,
            self.DEFAULTS)

    def test_a_patch_keeps_the_current_value_of_missing_or_invalid_keys(self):
        current = {"badge": "bottom_right", "ambience": "strong", "light": False, "umbrella": False}
        self.assertEqual(coerce_weather_appearance({"badge": "invalide"}, current), current)
        self.assertEqual(
            coerce_weather_appearance({"badge": "top_right"}, current),
            {**current, "badge": "top_right"})


class EvolutionInfosTemplateTests(unittest.TestCase):
    """Modèle de la ligne d'infos du mode Évolution, lu depuis le disque.

    Texte libre avec balises : settings.json édité à la main ou PUT d'un
    client inconnu ne doivent pas produire autre chose qu'une chaîne, ni
    dépasser la borne du champ de saisie (200 caractères).
    """

    def test_a_string_is_kept_as_is(self):
        self.assertEqual(
            coerce_settings({"evolution_infos_template": "{date} — {placees}/{total}"}).evolution_infos_template,
            "{date} — {placees}/{total}")

    def test_a_template_longer_than_the_field_is_truncated(self):
        self.assertEqual(
            len(coerce_settings({"evolution_infos_template": "x" * 500}).evolution_infos_template),
            200)

    def test_a_non_string_or_missing_value_falls_back_to_default(self):
        self.assertEqual(
            coerce_settings({"evolution_infos_template": 42}).evolution_infos_template,
            "{date} · {actives}")
        self.assertEqual(
            coerce_settings({"evolution_infos_template": None}).evolution_infos_template,
            "{date} · {actives}")
        self.assertEqual(coerce_settings({}).evolution_infos_template, "{date} · {actives}")

    def test_an_empty_string_is_kept(self):
        # Vide = ligne masquée : un choix de l'utilisateur, pas une erreur.
        self.assertEqual(
            coerce_settings({"evolution_infos_template": ""}).evolution_infos_template,
            "")

    def test_line_breaks_are_flattened_to_spaces(self):
        # Une seule ligne d'infos : un saut de ligne ne peut pas casser la
        # cartouche, il devient une espace.
        self.assertEqual(
            coerce_settings({"evolution_infos_template": "x\ny"}).evolution_infos_template,
            "x y")


class AnimationCoercionTests(unittest.TestCase):
    """Bornes des préférences d'animation lues depuis le disque.

    La clé `animation` de settings.json est une préférence GLOBALE (rythme,
    tempo, suivi de caméra, durée du flash) — jamais un réglage de thème.
    Les bornes répètent TIMING_LIMITS de static/js/video_timing.mjs : un
    fichier édité à la main ne doit pas produire une animation impossible.
    """

    def test_out_of_range_values_are_clamped_to_the_ui_limits(self):
        a = coerce_animation_settings({
            "days_per_second": 99999,
            "total_duration_seconds": 0,
            "extra_end_seconds": -5,
            "camera_dynamism": 99,
            "flash_duration_ms": 99999,
        })

        self.assertEqual(a.days_per_second, 1000.0)
        self.assertEqual(a.total_duration_seconds, 1.0)
        self.assertEqual(a.extra_end_seconds, 0.0)
        self.assertEqual(a.camera_dynamism, 4)
        self.assertEqual(a.flash_duration_ms, 10000)

    def test_unknown_rhythm_mode_falls_back_to_rate(self):
        self.assertEqual(coerce_animation_settings({"rhythm_mode": "waltz"}).rhythm_mode, "rate")
        self.assertEqual(coerce_animation_settings({"rhythm_mode": "music"}).rhythm_mode, "music")
        self.assertEqual(coerce_animation_settings({"rhythm_mode": "duration"}).rhythm_mode, "duration")

    def test_camera_follow_mode_accepts_only_known_values(self):
        self.assertEqual(coerce_animation_settings({"camera_follow_mode": "trail"}).camera_follow_mode, "trail")
        self.assertEqual(coerce_animation_settings({"camera_follow_mode": "days"}).camera_follow_mode, "days")
        self.assertEqual(coerce_animation_settings({"camera_follow_mode": "lune"}).camera_follow_mode, "days")
        self.assertEqual(coerce_animation_settings({"camera_follow_mode": 42}).camera_follow_mode, "days")
        self.assertEqual(coerce_animation_settings({}).camera_follow_mode, "days")

    def test_camera_return_home_defaults_to_true(self):
        self.assertTrue(coerce_animation_settings({}).camera_return_home)
        self.assertFalse(coerce_animation_settings({"camera_return_home": False}).camera_return_home)
        self.assertTrue(coerce_animation_settings({"camera_return_home": True}).camera_return_home)

    def test_camera_prefer_home_defaults_to_false(self):
        self.assertFalse(coerce_animation_settings({}).camera_prefer_home)
        self.assertTrue(coerce_animation_settings({"camera_prefer_home": True}).camera_prefer_home)

    def test_extend_side_events_defaults_to_false(self):
        self.assertFalse(coerce_animation_settings({}).extend_side_events)
        self.assertTrue(coerce_animation_settings({"extend_side_events": True}).extend_side_events)
        self.assertFalse(coerce_animation_settings({"extend_side_events": False}).extend_side_events)
        # Valeur non booléenne : ignorée, repli au défaut — « false » en texte
        # vaut True en Python, la vérité d'une chaîne ne doit jamais basculer
        # une option (booléens stricts, cf. StrictBooleanCoercionTests).
        self.assertIs(coerce_animation_settings({"extend_side_events": 1}).extend_side_events, False)
        self.assertIs(coerce_animation_settings({"extend_side_events": "true"}).extend_side_events, False)

    def test_garbage_payload_yields_defaults(self):
        self.assertEqual(coerce_animation_settings(None), AnimationPrefs())

    def test_animation_block_survives_a_settings_round_trip(self):
        s = coerce_settings({"animation": {
            "days_per_second": 5.5,
            "camera_follow": True,
            "camera_dynamism": 3,
        }})

        self.assertEqual(s.animation.days_per_second, 5.5)
        self.assertTrue(s.animation.camera_follow)
        self.assertEqual(s.animation.camera_dynamism, 3)


class ThemeTimingIsolationTests(unittest.TestCase):
    """Un thème ne contient que des réglages visuels.

    Les anciens fichiers peuvent encore embarquer un bloc `animation` ou un
    centre/zoom de carte : ils restent chargeables, mais ces valeurs sont
    ignorées — jamais recopiées dans le profil ni dans les préférences
    globales. `flash.duration`, en revanche, est redevenue un réglage de
    thème : un ancien fichier qui la porte la voit lue et appliquée.
    """

    LEGACY_PROFILE = {
        "version": 2,
        "name": "Ancien",
        "uid": "legacy-uid",
        "map": {
            "tile_provider": "OSM",
            "default_center": [2.35, 48.85],
            "default_zoom": 9,
        },
        "animation": {"enabled": True, "speed": 2, "camera_follow": True},
        "flash": {"mode": "circle", "size": 30, "color": "#00FF00", "duration": 4500},
    }

    def test_a_legacy_profile_loads_without_its_timing_block(self):
        profile = coerce_profile(self.LEGACY_PROFILE)

        self.assertEqual(profile.name, "Ancien")
        self.assertFalse(hasattr(profile, "animation"))
        self.assertFalse(hasattr(profile.map, "center"))
        self.assertFalse(hasattr(profile.map, "zoom"))
        # La durée du flash fait partie du thème : lue comme la forme.
        self.assertEqual(profile.flash.duration, 4500)
        # Le reste du fichier est bien lu.
        self.assertEqual(profile.flash.size, 30)

    def test_a_serialized_theme_carries_no_timing_or_view_state(self):
        manager = SettingsManager.__new__(SettingsManager)
        payload = manager._profile_to_dict(coerce_profile(self.LEGACY_PROFILE))

        serialized = json.dumps(payload)
        # `flash.duration` est un réglage de thème légitime : seules les
        # clés temporelles ou de vue restent proscrites.
        for forbidden in ("animation", "default_center", "default_zoom", "speed"):
            self.assertNotIn(f'"{forbidden}"', serialized)
        self.assertEqual(payload["flash"]["duration"], 4500)

    def test_legacy_animation_does_not_leak_into_global_preferences(self):
        # Charger un ancien thème ne doit pas modifier les préférences
        # globales : deux thèmes pouvaient contenir des vitesses différentes.
        settings = coerce_settings({})
        coerce_profile(self.LEGACY_PROFILE)

        self.assertEqual(settings.animation, AnimationPrefs())


class MapZoomCoercionTests(unittest.TestCase):
    """Bornes du zoom par défaut.

    L'interface pose min=0/max=22 sur le champ, mais ni un settings.json édité à
    la main ni un PUT /api/settings ne passent par elle.
    """

    def test_out_of_range_zoom_is_clamped(self):
        self.assertEqual(coerce_settings({"map_default_zoom": 99}).map_default_zoom, 22)
        self.assertEqual(coerce_settings({"map_default_zoom": -5}).map_default_zoom, 0)

    def test_zoom_inside_the_range_is_kept(self):
        self.assertEqual(coerce_settings({"map_default_zoom": 12}).map_default_zoom, 12)

    def test_absent_or_unreadable_zoom_stays_none(self):
        self.assertIsNone(coerce_settings({}).map_default_zoom)
        self.assertIsNone(coerce_settings({"map_default_zoom": None}).map_default_zoom)
        self.assertIsNone(coerce_settings({"map_default_zoom": "loin"}).map_default_zoom)


class MapCenterCoercionTests(unittest.TestCase):
    """Plages du centre par défaut.

    Le client refuse déjà lat hors [-90, 90] et lon hors [-180, 180], mais ni un
    settings.json édité à la main ni un PUT /api/settings ne passent par lui.
    """

    def test_a_center_on_the_globe_is_kept(self):
        self.assertEqual(coerce_map_center([2.35, 48.85]), (2.35, 48.85))

    def test_out_of_range_values_are_refused_rather_than_clamped(self):
        # Ramener 400 à 180 désignerait un endroit que l'utilisateur n'a pas
        # choisi : on garde ce qui était en place.
        previous = (2.35, 48.85)
        self.assertEqual(coerce_map_center([400.0, 48.85], previous), previous)
        self.assertEqual(coerce_map_center([2.35, 200.0], previous), previous)
        self.assertIsNone(coerce_map_center([400.0, 48.85]))

    def test_non_finite_values_never_reach_the_settings_file(self):
        # json.dumps écrirait `NaN`, que les analyseurs stricts refusent.
        self.assertIsNone(coerce_map_center([float("nan"), 48.85]))
        self.assertIsNone(coerce_map_center([2.35, float("inf")]))

    def test_an_unusable_shape_clears_the_center(self):
        self.assertIsNone(coerce_map_center(None, (2.35, 48.85)))
        self.assertIsNone(coerce_map_center([1.0], (2.35, 48.85)))

    def test_unreadable_numbers_keep_the_previous_center(self):
        previous = (2.35, 48.85)
        self.assertEqual(coerce_map_center(["ici", "là"], previous), previous)

    def test_settings_on_disk_are_checked_after_the_v1_reordering(self):
        # v1 stockait [latitude, longitude] : une longitude de 150 est légitime,
        # elle ne doit pas être lue comme une latitude hors bornes.
        s = coerce_settings({"version": 1, "map_default_center": [45.0, 150.0]})
        self.assertEqual(s.map_default_center, (150.0, 45.0))

        s = coerce_settings({"version": 2, "map_default_center": [150.0, 45.0]})
        self.assertEqual(s.map_default_center, (150.0, 45.0))

    def test_an_out_of_range_center_on_disk_is_dropped(self):
        self.assertIsNone(coerce_settings({"map_default_center": [2.35, 200.0]}).map_default_center)


class MapFramingCoercionTests(unittest.TestCase):
    """Mode de cadrage de la carte au chargement des données.

    « fit » (vue ajustée sur l'emprise des caches) est le défaut des nouvelles
    installations ; un settings.json écrit avant l'apparition du mode et portant
    déjà un centre ou un zoom est relu comme « custom », pour ne pas changer le
    cadrage que l'utilisateur avait choisi à la main.
    """

    def test_the_default_is_fit_for_a_fresh_settings_file(self):
        self.assertEqual(coerce_settings({}).map_framing, "fit")

    def test_known_modes_are_kept(self):
        self.assertEqual(coerce_settings({"map_framing": "fit"}).map_framing, "fit")
        self.assertEqual(coerce_settings({"map_framing": "custom"}).map_framing, "custom")

    def test_an_unknown_mode_falls_back_to_fit(self):
        self.assertEqual(coerce_settings({"map_framing": "boussole"}).map_framing, "fit")

    def test_a_settings_file_with_a_saved_center_reads_as_custom(self):
        s = coerce_settings({"map_default_center": [2.35, 48.85]})
        self.assertEqual(s.map_framing, "custom")

    def test_a_settings_file_with_a_saved_zoom_reads_as_custom(self):
        s = coerce_settings({"map_default_zoom": 9})
        self.assertEqual(s.map_framing, "custom")

    def test_an_explicit_mode_wins_over_the_migration_default(self):
        s = coerce_settings({"map_framing": "fit", "map_default_center": [2.35, 48.85]})
        self.assertEqual(s.map_framing, "fit")


class LocationlessDisplayTests(unittest.TestCase):
    """Sort des caches sans localisation (position fictive dans le GPX).

    « hidden » est le défaut : les locationless restent comptées mais aucun
    point n'est dessiné à leur position factice. Une valeur inconnue —
    settings.json édité à la main, client plus ancien — retombe sur ce repli
    plutôt que d'afficher un point là où l'utilisateur n'est pas allé.
    """

    def test_the_default_hides_locationless_points(self):
        self.assertEqual(coerce_settings({}).locationless_display, "hidden")

    def test_known_values_are_kept(self):
        self.assertEqual(
            coerce_settings({"locationless_display": "shown"}).locationless_display, "shown")
        self.assertEqual(
            coerce_settings({"locationless_display": "hidden"}).locationless_display, "hidden")

    def test_an_unknown_value_falls_back_to_hidden(self):
        self.assertEqual(
            coerce_settings({"locationless_display": "partout"}).locationless_display, "hidden")
        self.assertEqual(
            coerce_settings({"locationless_display": 42}).locationless_display, "hidden")


class DiscoverySourcesTests(unittest.TestCase):
    """Sources affichées en mode Normal (géocaches / Lab Caches / les deux).

    « geocaches » est le défaut : une installation existante sans Labs
    importés ne doit pas voir son affichage changer à la mise à jour. Une
    valeur inconnue retombe sur ce repli plutôt que de masquer les caches.
    """

    def test_the_default_is_geocaches(self):
        self.assertEqual(coerce_settings({}).main_discovery_sources, "geocaches")

    def test_known_values_are_kept(self):
        for value in ("geocaches", "labs", "both"):
            self.assertEqual(
                coerce_settings({"main_discovery_sources": value}).main_discovery_sources,
                value)

    def test_an_unknown_value_falls_back_to_geocaches(self):
        self.assertEqual(
            coerce_settings({"main_discovery_sources": "tout"}).main_discovery_sources,
            "geocaches")
        self.assertEqual(
            coerce_settings({"main_discovery_sources": ["labs"]}).main_discovery_sources,
            "geocaches")


class LabsAutomationSettingsCoercionTests(unittest.TestCase):
    """Réglages de l'automatisation Labs : opt-in coordonnées + jeton local.

    `labs_auto_fetch_coords` envoie les UUID d'Adventures à un service tiers :
    activé par défaut (annoncé dans l'interface), mais jamais par une valeur
    corrompue. `labs_receive_token` est un identifiant
    d'installation lu tel quel — jamais de coercion qui le modifierait.
    """

    def test_auto_fetch_defaults_to_on(self):
        self.assertTrue(coerce_settings({}).labs_auto_fetch_coords)

    def test_auto_fetch_accepts_only_true_booleans(self):
        # Envoi vers un tiers : une valeur corrompue le coupe, sans retomber
        # sur le défaut activé.
        self.assertTrue(coerce_settings({"labs_auto_fetch_coords": True}).labs_auto_fetch_coords)
        for bad in ("oui", 1, "true", ["x"]):
            self.assertFalse(
                coerce_settings({"labs_auto_fetch_coords": bad}).labs_auto_fetch_coords, bad)
        self.assertFalse(coerce_settings({"labs_auto_fetch_coords": False}).labs_auto_fetch_coords)

    def test_receive_token_round_trips_and_empty_is_empty(self):
        self.assertEqual(
            coerce_settings({"labs_receive_token": "abc123"}).labs_receive_token, "abc123")
        self.assertEqual(coerce_settings({}).labs_receive_token, "")
        self.assertEqual(
            coerce_settings({"labs_receive_token": None}).labs_receive_token, "")


class StadiaApiKeyCoercionTests(unittest.TestCase):
    """Clé API Stadia Maps : texte libre trimé, vide = pas de clé.

    Préférence globale — jamais un réglage de thème (un thème exporté ne doit
    pas diffuser une clé personnelle).
    """

    def test_a_key_round_trips_trimmed(self):
        self.assertEqual(
            coerce_settings({"stadia_api_key": "  abc-123  "}).stadia_api_key, "abc-123")

    def test_missing_or_non_string_values_mean_no_key(self):
        self.assertEqual(coerce_settings({}).stadia_api_key, "")
        self.assertEqual(coerce_settings({"stadia_api_key": None}).stadia_api_key, "")
        self.assertEqual(coerce_settings({"stadia_api_key": 42}).stadia_api_key, "")

    def test_whitespace_only_mean_no_key(self):
        self.assertEqual(coerce_settings({"stadia_api_key": "   "}).stadia_api_key, "")

    def test_an_overlong_key_is_capped(self):
        self.assertEqual(len(coerce_settings({"stadia_api_key": "x" * 500}).stadia_api_key), 200)


class RecordingConfiguredFlagTests(unittest.TestCase):
    """Drapeau qui pilote la reprise des anciens réglages du localStorage.

    Le client ne doit pousser ses réglages locaux que tant que le serveur n'en a
    jamais reçu : sans ce drapeau, un bloc `recording` toujours rempli de valeurs
    par défaut rendrait « jamais configuré » indiscernable de « configuré ».
    """

    def test_settings_written_before_the_migration_count_as_unconfigured(self):
        self.assertFalse(coerce_settings({"language": "fr"}).recording_configured)

    def test_a_recording_block_on_disk_counts_as_configured(self):
        self.assertTrue(coerce_settings({"recording": {"fps": 24}}).recording_configured)


class LanguageAndUidApiTests(unittest.TestCase):
    """Validation de la langue et des références de thèmes au PUT.

    Les valeurs invalides sont ignorées (la valeur enregistrée fait foi) :
    elles ne doivent ni être stockées, ni casser la lecture suivante.
    """

    def setUp(self):
        # Même isolation que SettingsApiTests : sans redirection des constantes
        # de module, le test écrirait dans la configuration réelle.
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-lang-uid-"))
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

        from blueprints import profiles as profiles_bp_module

        patcher = mock.patch.object(profiles_bp_module, 'settings_manager', self.manager)
        patcher.start()
        self.addCleanup(patcher.stop)

        self.app = Flask(__name__)
        self.app.register_blueprint(profiles_bp_module.profiles_bp)
        self.client = self.app.test_client()

    def _language(self):
        return self.client.get('/api/settings').get_json()['language']

    def test_an_unsupported_language_is_ignored(self):
        self.client.put('/api/settings', json={'language': 'en'})
        self.assertEqual(self._language(), 'en')
        for body in ({'language': 'klingon'}, {'language': 123}, {'language': ['en']},
                     {'language': {'lang': 'en'}}, {'language': True}):
            self.assertEqual(self.client.put('/api/settings', json=body).status_code, 200, body)
            self.assertEqual(self._language(), 'en', body)
        # La valeur stockée elle-même est propre : pas de reliquat invalide.
        self.assertEqual(settings_manager.read_json(settings_manager.SETTINGS_PATH)['language'], 'en')

    def test_a_non_string_profile_uid_is_ignored(self):
        uid = self.manager.create_profile("Alpha").uid
        self.assertEqual(self.client.put('/api/settings', json={'default_profile_uid': uid}).status_code, 200)
        self.assertEqual(self.client.get('/api/settings').get_json()['default_profile_uid'], uid)
        for body in ({'default_profile_uid': {'a': 1}}, {'default_profile_uid': [uid]},
                     {'default_profile_uid': 42}):
            self.assertEqual(self.client.put('/api/settings', json=body).status_code, 200, body)
            self.assertEqual(self.client.get('/api/settings').get_json()['default_profile_uid'], uid, body)

    def test_null_clears_a_profile_uid(self):
        uid = self.manager.create_profile("Alpha").uid
        self.client.put('/api/settings', json={'last_profile_uid': uid})
        self.assertEqual(self.client.get('/api/settings').get_json()['last_profile_uid'], uid)
        self.client.put('/api/settings', json={'last_profile_uid': None})
        self.assertIsNone(self.client.get('/api/settings').get_json()['last_profile_uid'])

    def test_a_string_profile_uid_is_accepted_on_every_key(self):
        uid = self.manager.create_profile("Alpha").uid
        evolution_uid = self.manager.create_profile("Evol", mode="evolution").uid
        pairs = [('default_profile_uid', uid), ('last_profile_uid', uid),
                 ('evolution_default_profile_uid', evolution_uid),
                 ('evolution_last_profile_uid', evolution_uid),
                 ('poses_last_profile_uid', uid), ('parcours_last_profile_uid', uid)]
        for key, value in pairs:
            self.assertEqual(self.client.put('/api/settings', json={key: value}).status_code, 200, key)
            self.assertEqual(self.client.get('/api/settings').get_json()[key], value, key)
        for key, value in pairs:
            for bad in ({'a': 1}, [1], 42):
                self.client.put('/api/settings', json={key: bad})
                self.assertEqual(self.client.get('/api/settings').get_json()[key], value, key)

    def test_a_corrupt_uid_in_the_file_does_not_break_reads(self):
        # Simule une édition manuelle fautive : la lecture ne doit pas lever,
        # et la valeur invalide est ignorée (pas de crash « unhashable type »).
        settings_manager.write_json(settings_manager.SETTINGS_PATH, {
            'default_profile_uid': {'a': 1},
            'last_profile_uid': ['x'],
            'examples_seeded': True,
            'examples_version': settings_manager.EXAMPLES_VERSION,
        })
        settings = self.manager.get_app_settings()
        self.assertIsNone(settings.default_profile_uid)
        self.assertIsNone(settings.last_profile_uid)
        self.assertEqual(self.client.get('/api/settings').status_code, 200)


class PutReturnedValuesTests(unittest.TestCase):
    """Le PUT renvoie les valeurs RETENUES, pas seulement une acceptation.

    Le client met en cache ce que le serveur a réellement enregistré après
    coercition — un fps borné, une valeur invalide ignorée — et l'état complet
    plutôt que le patch brut, dont la fusion superficielle perdait les
    sous-clés des blocs dans window.userSettings.
    """

    def setUp(self):
        # Même isolation que SettingsApiTests.
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-put-values-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        for name, value in {
            "CONFIG_DIR": tmp,
            "PROFILES_DIR": tmp / "profiles",
            "SETTINGS_PATH": tmp / "settings.json",
        }.items():
            patcher = mock.patch.object(settings_manager, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.manager = SettingsManager()

        from blueprints import profiles as profiles_bp_module

        patcher = mock.patch.object(profiles_bp_module, 'settings_manager', self.manager)
        patcher.start()
        self.addCleanup(patcher.stop)

        self.app = Flask(__name__)
        self.app.register_blueprint(profiles_bp_module.profiles_bp)
        self.client = self.app.test_client()

    def test_put_returns_the_full_settings_payload(self):
        response = self.client.put('/api/settings', json={'theme': 'dark'})
        payload = response.get_json()
        self.assertTrue(payload['success'])
        self.assertIn('settings', payload)
        # Même contenu que le GET — le client remplace son cache par cet état.
        self.assertEqual(payload['settings'], self.client.get('/api/settings').get_json())

    def test_put_returns_the_clamped_value_not_the_raw_patch(self):
        # fps est borné à 60 : le client qui envoyait 120 cachait 120.
        payload = self.client.put('/api/settings', json={'recording': {'fps': 120}}).get_json()
        self.assertEqual(payload['settings']['recording']['fps'], 60)

    def test_put_returns_the_preserved_value_when_the_patch_is_invalid(self):
        self.client.put('/api/settings', json={'theme': 'dark'})
        payload = self.client.put('/api/settings', json={'theme': 'goth'}).get_json()
        # « goth » n'est pas un thème admis : l'enregistrée fait foi.
        self.assertEqual(payload['settings']['theme'], 'dark')

    def test_put_returns_untouched_sibling_keys_of_a_nested_patch(self):
        # Le patch partiel d'un bloc ne perd pas ses autres clés dans l'état
        # renvoyé — c'est la fusion superficielle du cache client qui les
        # perdait, avant que le PUT ne renvoie l'état complet.
        payload = self.client.put('/api/settings', json={'recording': {'fps': 24}}).get_json()
        recording = payload['settings']['recording']
        self.assertEqual(recording['fps'], 24)
        self.assertIn('bitrate_mbps', recording)
        self.assertIn('audio_volume', recording)


class PutRobustnessTests(unittest.TestCase):
    """Robustesse du PUT /api/settings face à un corps mal formé."""

    def setUp(self):
        # Même isolation que SettingsApiTests : sans redirection des constantes
        # de module, le test écrirait dans la configuration réelle.
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-put-robust-"))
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

        from blueprints import profiles as profiles_bp_module

        patcher = mock.patch.object(profiles_bp_module, 'settings_manager', self.manager)
        patcher.start()
        self.addCleanup(patcher.stop)

        self.app = Flask(__name__)
        self.app.register_blueprint(profiles_bp_module.profiles_bp)
        self.client = self.app.test_client()

    def _settings(self):
        return self.client.get('/api/settings').get_json()

    def test_a_non_object_json_body_gets_a_400(self):
        for body in ('[1, 2]', '"texte"', '42', 'true'):
            response = self.client.put('/api/settings', data=body, content_type='application/json')
            self.assertEqual(response.status_code, 400, body)
        # L'API n'a pas été déstabilisée.
        self.assertEqual(self.client.get('/api/settings').status_code, 200)

    def test_an_empty_body_is_a_noop_patch(self):
        # Pas de corps (ou « null ») : rien à fusionner, succès sans effet.
        self.assertEqual(self.client.put('/api/settings').status_code, 200)
        self.assertEqual(self.client.put('/api/settings', data='null', content_type='application/json').status_code, 200)
        self.assertEqual(self._settings()['theme'], 'system')

    def test_check_updates_is_strict_at_the_api(self):
        self.assertEqual(self.client.put('/api/settings', json={'check_updates': False}).status_code, 200)
        self.assertFalse(self._settings()['check_updates'])
        # « true » en texte ou en nombre ne réactive pas la vérification.
        for bad in ('true', 1, ['x']):
            self.client.put('/api/settings', json={'check_updates': bad})
            self.assertFalse(self._settings()['check_updates'], bad)
        self.client.put('/api/settings', json={'check_updates': True})
        self.assertTrue(self._settings()['check_updates'])
        # « false » en texte ou en nombre ne la coupe pas non plus.
        for bad in ('false', 0):
            self.client.put('/api/settings', json={'check_updates': bad})
            self.assertTrue(self._settings()['check_updates'], bad)

    def test_startup_default_profile_is_strict_at_the_api(self):
        for bad in ('true', 1):
            self.client.put('/api/settings', json={'startup_default_profile': bad})
            self.assertFalse(self._settings()['startup_default_profile'], bad)
        self.client.put('/api/settings', json={'startup_default_profile': True})
        self.assertTrue(self._settings()['startup_default_profile'])
        for bad in ('false', 0):
            self.client.put('/api/settings', json={'startup_default_profile': bad})
            self.assertTrue(self._settings()['startup_default_profile'], bad)

    def test_recording_booleans_are_strict_at_the_api(self):
        self.client.put('/api/settings', json={'recording': {'audio_enabled': 'true'}})
        self.assertFalse(self._settings()['recording']['audio_enabled'])
        self.client.put('/api/settings', json={'recording': {'audio_enabled': True}})
        self.assertTrue(self._settings()['recording']['audio_enabled'])
        self.client.put('/api/settings', json={'recording': {'offline_normalization': 'false'}})
        self.assertTrue(self._settings()['recording']['offline_normalization'])


class ResetScopeTests(unittest.TestCase):
    """Périmètre de la réinitialisation des préférences.

    « Réinitialiser » remet les PRÉFÉRENCES au défaut, mais ne doit détruire ni
    les identifiants de l'installation (jetons, clés saisies), ni les choix de
    vie privée, ni le contenu construit par l'utilisateur (panneaux, images,
    dossier vidéo vérifié).
    """

    def setUp(self):
        # Même isolation que SettingsApiTests : sans redirection des constantes
        # de module, le test écrirait dans la configuration réelle.
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-reset-"))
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

        from blueprints import profiles as profiles_bp_module

        patcher = mock.patch.object(profiles_bp_module, 'settings_manager', self.manager)
        patcher.start()
        self.addCleanup(patcher.stop)

        self.app = Flask(__name__)
        self.app.register_blueprint(profiles_bp_module.profiles_bp)
        self.client = self.app.test_client()

    def _settings(self):
        return self.client.get('/api/settings').get_json()

    def _reset(self):
        self.assertEqual(self.client.post('/api/settings/reset').status_code, 200)

    def test_reset_preserves_the_ors_key_but_not_the_routing_preferences(self):
        self.client.put('/api/settings', json={'parcours_routing': {
            'enabled': True, 'provider': 'ors', 'ors_key': 'secret-ors'}})
        self._reset()
        routing = self._settings()['parcours_routing']
        # La clé est un identifiant saisi à la main, comme la clé Stadia.
        self.assertTrue(routing['ors_key_set'])
        self.assertEqual(self.manager.get_app_settings().parcours_routing['ors_key'], 'secret-ors')
        # Les réglages d'itinéraire, eux, repartent au défaut.
        self.assertFalse(routing['enabled'])
        self.assertEqual(routing['provider'], 'fossgis')

    def test_reset_preserves_name_privacy(self):
        # Les pseudos écartés sont un choix de vie privée : la réinitialisation
        # ne doit jamais les remettre au jour.
        self.client.put('/api/settings', json={'poses_names_privacy': {
            'mode': 'initials', 'exclude': ['UnPseudo']}})
        self._reset()
        privacy = self._settings()['poses_names_privacy']
        self.assertEqual(privacy['mode'], 'initials')
        self.assertEqual(privacy['exclude'], ['UnPseudo'])

    def test_reset_preserves_stats_panels_and_images(self):
        # Panneaux et images posés sur la carte : du contenu construit par
        # l'utilisateur, pas des réglages à remettre au défaut (comme les
        # tableaux de bord, qui vivent dans leur propre fichier).
        self.client.put('/api/settings', json={'stats': {'enabled': False}, 'images': {'enabled': False}})
        self._reset()
        self.assertFalse(self._settings()['stats']['enabled'])
        self.assertFalse(self._settings()['images']['enabled'])

    def test_reset_preserves_the_video_output_dir(self):
        # output_dir n'est pas un champ de formulaire : il s'écrit par les
        # routes /api/video_folder après vérification — ici, injection directe.
        data = settings_manager.read_json(settings_manager.SETTINGS_PATH)
        data.setdefault('recording', {})['output_dir'] = 'D:\\Videos'
        data.setdefault('recording', {})['fps'] = 60
        settings_manager.write_json(settings_manager.SETTINGS_PATH, data)
        self._reset()
        recording = self._settings()['recording']
        self.assertEqual(recording['output_dir'], 'D:\\Videos')
        # Le reste des réglages d'enregistrement repart au défaut.
        self.assertEqual(recording['fps'], 30)

    def test_reset_returns_preferences_to_factory_defaults(self):
        uid = self.manager.create_profile("Alpha").uid
        self.client.put('/api/settings', json={
            'language': 'de', 'theme': 'dark', 'check_updates': False,
            'map_framing': 'custom', 'map_default_center': [2.35, 48.85], 'map_default_zoom': 8,
            'animation': {'days_per_second': 5}, 'infos_template': '{date}',
            'default_profile_uid': uid, 'dnf_display': True, 'date_format': 'us',
            'temperature_unit': 'f',
            'weather_appearance': {'badge': 'none', 'ambience': 'strong', 'light': False, 'umbrella': False},
        })
        self._reset()
        payload = self._settings()
        self.assertEqual(payload['language'], 'fr')
        self.assertEqual(payload['theme'], 'system')
        self.assertTrue(payload['check_updates'])
        self.assertEqual(payload['map_framing'], 'fit')
        self.assertIsNone(payload['map_default_center'])
        self.assertIsNone(payload['map_default_zoom'])
        self.assertEqual(payload['animation']['days_per_second'], 20.0)
        self.assertEqual(payload['infos_template'], '')
        self.assertIsNone(payload['default_profile_uid'])
        self.assertFalse(payload['dnf_display'])
        self.assertEqual(payload['date_format'], 'auto')
        self.assertEqual(payload['temperature_unit'], 'c')
        self.assertEqual(payload['weather_appearance'],
                         {'badge': 'top_left', 'ambience': 'normal', 'light': True, 'umbrella': True})

    def test_every_appsettings_field_is_classified(self):
        # Garde-fou : tout champ ajouté à AppSettings doit être classé ici —
        # réinitialisé ou préservé — sous peine de faire échouer ce test. Sans
        # cela, un futur identifiant (comme la clé ORS avant ce correctif)
        # serait détruit silencieusement par la réinitialisation.
        from dataclasses import fields
        preserved = {
            # Flags internes de migration et repères de version.
            'examples_seeded', 'examples_version', 'release_notes_seen_version',
            # Identifiants de l'installation : jetons des favoris, clés saisies.
            'labs_receive_token', 'logs_receive_token', 'stadia_api_key',
            # Vie privée : ne jamais remettre au jour un pseudo écarté.
            'poses_names_privacy',
            # Contenu construit par l'utilisateur (panneaux, images posées).
            'stats', 'images',
            # Préservation partielle : clé ORS du bloc, dossier vidéo du bloc.
            'parcours_routing', 'recording',
        }
        reset = {
            'version', 'language', 'check_updates', 'last_update_check',
            'skipped_update_version', 'latest_known_update_version',
            'theme', 'date_format', 'temperature_unit',
            'default_profile_uid', 'last_profile_uid', 'startup_default_profile',
            'evolution_default_profile_uid', 'evolution_last_profile_uid',
            'poses_last_profile_uid', 'parcours_last_profile_uid',
            'map_default_center', 'map_default_zoom', 'map_framing',
            'locationless_display', 'main_discovery_sources', 'labs_auto_fetch_coords',
            'dnf_display', 'dnf_in_trail', 'dnf_same_day_display',
            'owner_display', 'owner_in_trail', 'zones_display', 'evolution_zones_display', 'main_view_3d', 'globe3d',
            'logs_collect_full_once', 'logs_collect_scope',
            'recording_configured', 'animation', 'evolution_animation',
            'evolution_dataset_id', 'evolution_infos_template', 'infos_template',
            'evolution_undated_archives',
            'poses_animation', 'poses_infos_template', 'poses_archived_display',
            'parcours_animation', 'parcours_infos_template', 'parcours_playback',
            'weather_appearance', 'parcours_photo_display', 'survol3d',
        }
        all_fields = {f.name for f in fields(settings_manager.AppSettings)}
        self.assertFalse(preserved & reset, 'un champ ne peut être des deux côtés')
        self.assertEqual(preserved | reset, all_fields,
                         'chaque champ de AppSettings doit être classé (réinitialisé ou préservé)')

    def test_globe3d_patch_keeps_the_rest_and_ignores_invalid_values(self):
        defaults = settings_manager.GLOBE3D_DEFAULTS
        cases = [
            ({'pitch': 30}, {**defaults, 'pitch': 30}),
            ({'hillshade': True}, {**defaults, 'pitch': 30, 'hillshade': True}),
            ({'pitch': 'x', 'orientation': 'sud', 'sky': 'x', 'inconnu': 1},
             {**defaults, 'pitch': 30, 'hillshade': True}),
        ]
        for patch, expected in cases:
            self.client.put('/api/settings', json={'globe3d': patch})
            self.assertEqual(self.client.get('/api/settings').get_json()['globe3d'], expected)

    def test_get_exposes_exactly_the_expected_keys(self):
        # Verrou de l'exposition : un champ interne (jeton logs, horodatages,
        # flags de migration) ne doit jamais partir au client, et une
        # préférence exposée ne doit pas disparaître — l'interface la lit.
        # Les six clés `*_profile_name` sont dérivées des uid (nom d'affichage
        # du thème référencé).
        expected = {
            'version', 'language', 'check_updates', 'skipped_update_version',
            'theme', 'date_format', 'temperature_unit',
            'default_profile_uid', 'last_profile_uid', 'startup_default_profile',
            'evolution_default_profile_uid', 'evolution_last_profile_uid',
            'poses_last_profile_uid', 'parcours_last_profile_uid',
            'default_profile_name', 'last_profile_name',
            'evolution_default_profile_name', 'evolution_last_profile_name',
            'poses_last_profile_name', 'parcours_last_profile_name',
            'map_default_center', 'map_default_zoom', 'map_framing',
            'locationless_display', 'main_discovery_sources', 'labs_auto_fetch_coords',
            'dnf_display', 'dnf_in_trail', 'dnf_same_day_display',
            'owner_display', 'owner_in_trail', 'zones_display', 'evolution_zones_display', 'main_view_3d', 'globe3d',
            'labs_receive_token', 'stadia_api_key',
            'recording', 'recording_configured',
            'animation', 'evolution_animation', 'evolution_dataset_id',
            'evolution_infos_template', 'infos_template', 'stats', 'images',
            'evolution_undated_archives',
            'poses_animation', 'poses_infos_template', 'poses_archived_display',
            'poses_names_privacy',
            'parcours_animation', 'parcours_infos_template', 'parcours_playback',
            'weather_appearance', 'parcours_photo_display', 'parcours_routing', 'survol3d',
        }
        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(set(payload), expected)

    def test_every_appsettings_field_has_a_table_entry(self):
        # La table déclarative PREF_SPECS pilote relecture, PUT, GET et reset :
        # un champ de AppSettings sans entrée ne serait ni relu, ni patchable,
        # ni classé au reset — exactement la classe d'oublis que la table
        # supprime (logs_receive_token effacé, clé ORS détruite). La
        # classification déclarée doit correspondre au tri documenté du test
        # ci-dessus.
        from dataclasses import fields
        all_fields = {f.name for f in fields(settings_manager.AppSettings)}
        specs = settings_manager.PREF_SPECS_BY_NAME
        self.assertEqual(set(specs), all_fields,
                         'chaque champ de AppSettings doit avoir son entrée dans PREF_SPECS')
        for name, spec in specs.items():
            if name in ('parcours_routing', 'recording'):
                self.assertEqual(spec.reset, 'partial', f'{name} est une préservation partielle')
            elif name in {'examples_seeded', 'examples_version', 'release_notes_seen_version',
                          'labs_receive_token', 'logs_receive_token', 'stadia_api_key',
                          'poses_names_privacy', 'stats', 'images'}:
                self.assertEqual(spec.reset, 'preserve', f'{name} doit être préservé au reset')
            else:
                self.assertEqual(spec.reset, 'reset', f'{name} doit repartir au défaut')


class SettingsApiTests(unittest.TestCase):
    def setUp(self):
        # Les préférences réelles vivent dans %APPDATA%\MyGCFlow : sans redirection
        # des constantes de module, ce test écraserait la configuration de
        # l'utilisateur (thème, langue, profil par défaut).
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-global-prefs-"))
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
            # Lot d'exemples à jour : sinon la migration installerait les
            # exemples ajoutés depuis (cf. EXAMPLES_VERSION).
            "examples_version": settings_manager.EXAMPLES_VERSION,
        })
        self.manager = SettingsManager()

        from blueprints import profiles as profiles_bp_module

        patcher = mock.patch.object(profiles_bp_module, 'settings_manager', self.manager)
        patcher.start()
        self.addCleanup(patcher.stop)

        self.app = Flask(__name__)
        self.app.register_blueprint(profiles_bp_module.profiles_bp)
        self.client = self.app.test_client()

    def test_get_exposes_theme_and_recording(self):
        payload = self.client.get('/api/settings').get_json()

        self.assertEqual(payload['theme'], 'system')
        self.assertFalse(payload['recording_configured'])
        self.assertEqual(payload['recording']['fps'], 30)

    def test_parcours_preferences_have_their_own_keys(self):
        # Page Parcours : rythme, ligne d'infos, lecture et dernier thème
        # propres — jamais ceux de la page principale.
        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['parcours_animation']['rhythm_mode'], 'rate')
        self.assertEqual(payload['parcours_animation']['days_per_second'], 10.0)
        self.assertEqual(payload['parcours_playback'], {
            'pace': 'regular', 'hours': 'approx', 'camera': 'follow', 'framing': 'balanced',
            'day_cards': True, 'head': 'mode', 'estimated_dashed': False, 'title': 'name',
            'title_text': '',
        })
        self.assertIn('{heure}', payload['parcours_infos_template'])

        main_before = payload['animation']
        self.assertEqual(self.client.put('/api/settings', json={
            'parcours_animation': {'days_per_second': 20, 'camera_follow': True},
            'parcours_playback': {'hours': 'slots', 'pace': 'teleport', 'camera': 'drone',
                                  'day_cards': False, 'estimated_dashed': 'oui', 'title': 'theme',
                                  'title_text': 'Été\nalpin'},
            'parcours_infos_template': '{date} · {km}',
        }).status_code, 200)
        after = self.client.get('/api/settings').get_json()
        self.assertEqual(after['parcours_animation']['days_per_second'], 20.0)
        self.assertEqual(after['parcours_animation']['rhythm_mode'], 'rate')  # patch partiel
        self.assertFalse(after['parcours_animation']['camera_follow'])        # jamais la caméra du mode principal
        self.assertEqual(after['parcours_playback'], {
            'pace': 'regular', 'hours': 'slots', 'camera': 'follow', 'framing': 'balanced',
            'day_cards': False, 'head': 'mode', 'estimated_dashed': False, 'title': 'theme',
            'title_text': 'Été alpin',
        })
        self.assertEqual(after['parcours_infos_template'], '{date} · {km}')
        self.assertEqual(after['animation'], main_before)
        self.assertIsNone(after['last_profile_uid'])

        # Itinéraires : la clé openrouteservice est gardée mais jamais renvoyée.
        self.assertEqual(after['parcours_routing']['provider'], 'fossgis')
        self.assertFalse(after['parcours_routing']['enabled'])
        self.client.put('/api/settings', json={'parcours_routing': {'enabled': True, 'provider': 'ors',
                                                                    'ors_key': 'secret-123'}})
        routing = self.client.get('/api/settings').get_json()['parcours_routing']
        self.assertEqual((routing['enabled'], routing['provider'], routing['ors_key_set']), (True, 'ors', True))
        self.assertNotIn('ors_key', routing)
        self.assertNotIn('secret-123', self.client.get('/api/settings').get_data(as_text=True))
        self.assertEqual(self.manager.get_app_settings().parcours_routing['ors_key'], 'secret-123')

        # Affichage des photos (lot 9) : patch partiel, valeurs bornées,
        # valeur invalide ignorée.
        photo = after['parcours_photo_display']
        self.assertEqual((photo['layout'], photo['size'], photo['duration'], photo['caption'], photo['stack']),
                         ('stop', 220, 1.5, '{legende}', False))
        self.client.put('/api/settings', json={'parcours_photo_display': {
            'layout': 'strip', 'size': 5000, 'duration': 2.26, 'frame': 'cadre-doré', 'tilt': 'non',
            'caption': '  {etape}\n· {heure} ', 'max_per_stop': True, 'overflow': 'all'}})
        photo = self.client.get('/api/settings').get_json()['parcours_photo_display']
        self.assertEqual((photo['layout'], photo['size'], photo['duration'], photo['frame'], photo['tilt'],
                          photo['caption'], photo['max_per_stop'], photo['overflow']),
                         ('strip', 600, 2.3, 'postcard', True, '{etape} · {heure}', 4, 'share'))
        self.client.put('/api/settings', json={'parcours_photo_display': {'overflow': 'first'}})
        self.assertEqual(self.client.get('/api/settings').get_json()['parcours_photo_display']['overflow'], 'first')
        # Photos en chemin : booléen, désactivé par défaut.
        self.assertFalse(photo['en_route'])
        self.client.put('/api/settings', json={'parcours_photo_display': {'en_route': 'oui'}})
        self.assertFalse(self.client.get('/api/settings').get_json()['parcours_photo_display']['en_route'])
        self.client.put('/api/settings', json={'parcours_photo_display': {'en_route': True}})
        self.assertTrue(self.client.get('/api/settings').get_json()['parcours_photo_display']['en_route'])

        # Survol 3D : patch partiel, choix fermés, nombres bornés.
        survol = self.client.get('/api/settings').get_json()['survol3d']
        self.assertEqual((survol['basemap'], survol['pitch'], survol['orientation'], survol['terrain'], survol['smoothness']),
                         ('auto', 62, 'follow', True, 'balanced'))
        self.client.put('/api/settings', json={'survol3d': {
            'basemap': 'ignOrtho', 'pitch': 120, 'exaggeration': 1.26, 'orientation': 'spirale', 'terrain': 'oui',
            'smoothness': 'saccadée'}})
        survol = self.client.get('/api/settings').get_json()['survol3d']
        self.assertEqual((survol['basemap'], survol['pitch'], survol['exaggeration'], survol['orientation'],
                          survol['terrain'], survol['zoom'], survol['smoothness']),
                         ('ignOrtho', 80, 1.3, 'follow', True, 15.5, 'balanced'))
        # Panoramas parcourus : actif par défaut.
        self.assertTrue(photo['pano_pan'])
        self.client.put('/api/settings', json={'parcours_photo_display': {'pano_pan': False}})
        self.assertFalse(self.client.get('/api/settings').get_json()['parcours_photo_display']['pano_pan'])
        self.client.put('/api/settings', json={'parcours_photo_display': {
            'effect': 'zoom', 'stack': True, 'pin': True, 'pin_size': 7}})
        photo = self.client.get('/api/settings').get_json()['parcours_photo_display']
        self.assertEqual((photo['layout'], photo['effect'], photo['stack'], photo['pin'], photo['pin_size']),
                         ('strip', 'zoom', True, True, 40))
        # Bande complète (toutes les photos en gris dès le départ) et bande
        # sur un côté de l'écran.
        self.assertFalse(photo['strip_all'])
        self.client.put('/api/settings', json={'parcours_photo_display': {
            'strip_all': True, 'strip_edge': 'left'}})
        photo = self.client.get('/api/settings').get_json()['parcours_photo_display']
        self.assertEqual((photo['strip_all'], photo['strip_edge']), (True, 'left'))
        self.client.put('/api/settings', json={'parcours_photo_display': {
            'strip_all': 'oui', 'strip_edge': 'milieu'}})
        photo = self.client.get('/api/settings').get_json()['parcours_photo_display']
        self.assertEqual((photo['strip_all'], photo['strip_edge']), (True, 'left'))

    def test_theme_survives_a_round_trip(self):
        self.assertEqual(self.client.put('/api/settings', json={'theme': 'dark'}).status_code, 200)

        self.assertEqual(self.client.get('/api/settings').get_json()['theme'], 'dark')

    def test_an_invalid_theme_leaves_the_stored_one_untouched(self):
        self.client.put('/api/settings', json={'theme': 'dark'})
        self.client.put('/api/settings', json={'theme': 'chartreuse'})

        self.assertEqual(self.client.get('/api/settings').get_json()['theme'], 'dark')

    def test_get_exposes_the_date_format(self):
        # « auto » : le format affiché suit la langue de l'interface tant que
        # l'utilisateur n'a pas choisi explicitement « eu » ou « us ».
        self.assertEqual(self.client.get('/api/settings').get_json()['date_format'], 'auto')

    def test_date_format_survives_a_round_trip(self):
        self.assertEqual(self.client.put('/api/settings', json={'date_format': 'us'}).status_code, 200)

        self.assertEqual(self.client.get('/api/settings').get_json()['date_format'], 'us')

    def test_get_exposes_the_temperature_unit(self):
        # Celsius par défaut : les calculs et les corrections stockées restent
        # en °C, cette préférence ne choisit que la frontière d'affichage.
        self.assertEqual(self.client.get('/api/settings').get_json()['temperature_unit'], 'c')

    def test_temperature_unit_survives_a_round_trip(self):
        self.assertEqual(self.client.put('/api/settings', json={'temperature_unit': 'f'}).status_code, 200)

        self.assertEqual(self.client.get('/api/settings').get_json()['temperature_unit'], 'f')

    def test_an_invalid_temperature_unit_leaves_the_stored_one_untouched(self):
        self.client.put('/api/settings', json={'temperature_unit': 'f'})
        self.client.put('/api/settings', json={'temperature_unit': 'kelvin'})

        self.assertEqual(self.client.get('/api/settings').get_json()['temperature_unit'], 'f')

    def test_a_patch_without_temperature_unit_preserves_it(self):
        self.client.put('/api/settings', json={'temperature_unit': 'f'})
        self.client.put('/api/settings', json={'language': 'en'})

        self.assertEqual(self.client.get('/api/settings').get_json()['temperature_unit'], 'f')

    def test_weather_appearance_survives_a_round_trip(self):
        custom = {'badge': 'bottom_right', 'ambience': 'strong', 'light': False, 'umbrella': False}
        response = self.client.put('/api/settings', json={'weather_appearance': custom})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get('/api/settings').get_json()['weather_appearance'], custom)
        self.assertNotIn('enabled', self.client.get('/api/settings').get_json()['weather_appearance'])
        self.assertNotIn('fixes', self.client.get('/api/settings').get_json()['weather_appearance'])

    def test_a_partial_weather_appearance_patch_merges_key_by_key(self):
        custom = {'badge': 'bottom_right', 'ambience': 'strong', 'light': False, 'umbrella': False}
        self.client.put('/api/settings', json={'weather_appearance': custom})
        self.client.put('/api/settings', json={'weather_appearance': {'badge': 'top_right'}})

        self.assertEqual(self.client.get('/api/settings').get_json()['weather_appearance'],
                         {**custom, 'badge': 'top_right'})

        self.client.put('/api/settings', json={'weather_appearance': {'badge': 'invalide', 'light': 'oui'}})
        self.assertEqual(self.client.get('/api/settings').get_json()['weather_appearance'],
                         {**custom, 'badge': 'top_right'})

    def test_a_patch_without_weather_appearance_preserves_it(self):
        custom = {'badge': 'bottom_right', 'ambience': 'strong', 'light': False, 'umbrella': False}
        self.client.put('/api/settings', json={'weather_appearance': custom})
        self.client.put('/api/settings', json={'language': 'en'})

        self.assertEqual(self.client.get('/api/settings').get_json()['weather_appearance'], custom)

    def test_locationless_display_survives_a_round_trip(self):
        self.assertEqual(
            self.client.get('/api/settings').get_json()['locationless_display'], 'hidden')
        self.assertEqual(
            self.client.put('/api/settings', json={'locationless_display': 'shown'}).status_code, 200)
        self.assertEqual(
            self.client.get('/api/settings').get_json()['locationless_display'], 'shown')

    def test_an_invalid_locationless_display_leaves_the_stored_one_untouched(self):
        self.client.put('/api/settings', json={'locationless_display': 'shown'})
        self.client.put('/api/settings', json={'locationless_display': 'lune'})

        self.assertEqual(
            self.client.get('/api/settings').get_json()['locationless_display'], 'shown')

    def test_main_discovery_sources_defaults_to_geocaches(self):
        self.assertEqual(
            self.client.get('/api/settings').get_json()['main_discovery_sources'],
            'geocaches')

    def test_main_discovery_sources_survives_a_round_trip(self):
        self.assertEqual(
            self.client.put('/api/settings', json={'main_discovery_sources': 'labs'}).status_code, 200)
        self.assertEqual(
            self.client.get('/api/settings').get_json()['main_discovery_sources'], 'labs')

    def test_an_invalid_main_discovery_sources_leaves_the_stored_one_untouched(self):
        self.client.put('/api/settings', json={'main_discovery_sources': 'both'})
        self.client.put('/api/settings', json={'main_discovery_sources': 'tout'})

        self.assertEqual(
            self.client.get('/api/settings').get_json()['main_discovery_sources'], 'both')

    def test_a_patch_without_main_discovery_sources_preserves_it(self):
        self.client.put('/api/settings', json={'main_discovery_sources': 'labs'})
        self.client.put('/api/settings', json={'language': 'en'})

        self.assertEqual(
            self.client.get('/api/settings').get_json()['main_discovery_sources'], 'labs')

    def test_labs_auto_fetch_defaults_to_on_and_round_trips(self):
        self.assertTrue(
            self.client.get('/api/settings').get_json()['labs_auto_fetch_coords'])
        self.assertEqual(
            self.client.put('/api/settings', json={'labs_auto_fetch_coords': False}).status_code, 200)
        self.assertFalse(
            self.client.get('/api/settings').get_json()['labs_auto_fetch_coords'])

    def test_receive_token_survives_settings_patch(self):
        # Le jeton est un identifiant d'installation : aucun PATCH de
        # préférences ne doit l'écraser ni le révéler en écriture.
        from dataclasses import replace
        self.manager.update_app_settings(
            lambda s: replace(s, labs_receive_token="tok-test"))
        self.client.put('/api/settings', json={'theme': 'dark'})
        self.assertEqual(
            self.manager.get_app_settings().labs_receive_token, "tok-test")

    def test_stadia_api_key_round_trips_and_empty_removes_it(self):
        # La clé est exposée au client (ce sont les requêtes de tuiles du
        # navigateur qui la portent), trimée à l'écriture, et la chaîne vide
        # la retire.
        self.assertEqual(self.client.get('/api/settings').get_json()['stadia_api_key'], "")
        self.assertEqual(
            self.client.put('/api/settings', json={'stadia_api_key': '  clef-1  '}).status_code, 200)
        self.assertEqual(self.client.get('/api/settings').get_json()['stadia_api_key'], 'clef-1')
        self.client.put('/api/settings', json={'stadia_api_key': ''})
        self.assertEqual(self.client.get('/api/settings').get_json()['stadia_api_key'], "")

    def test_stadia_api_key_survives_unrelated_patches_and_reset(self):
        # Une écriture d'une autre préférence ne doit pas perdre la clé ; la
        # réinitialisation non plus — c'est un identifiant de l'installation
        # plutôt qu'une préférence d'affichage (comme les jetons des favoris).
        self.client.put('/api/settings', json={'stadia_api_key': 'clef-1'})
        self.client.put('/api/settings', json={'theme': 'dark'})
        self.assertEqual(
            self.manager.get_app_settings().stadia_api_key, 'clef-1')
        self.assertEqual(self.client.post('/api/settings/reset').status_code, 200)
        self.assertEqual(
            self.client.get('/api/settings').get_json()['stadia_api_key'], 'clef-1')

    def test_stadia_api_key_is_no_theme_setting(self):
        # Un thème exporté ne doit jamais diffuser une clé personnelle : rien
        # dans le profil sérialisé ne la porte.
        self.client.put('/api/settings', json={'stadia_api_key': 'clef-1'})
        uid = self.client.post('/api/profiles', json={'name': 'Alpha'}).get_json()['uid']
        profile = self.client.get(f'/api/profiles/Alpha').get_json()
        self.assertNotIn('clef-1', json.dumps(profile))

    def test_logs_bookmarklet_state_survives_settings_patch(self):
        # Même règle pour le favori « Mes logs » : avant la reprise par
        # `replace`, tout PUT de préférence remettait son jeton à vide (le
        # favori installé recevait 403) et oubliait la collecte complète
        # demandée pour la prochaine fois.
        from dataclasses import replace
        self.manager.update_app_settings(
            lambda s: replace(s, logs_receive_token="logs-tok",
                              logs_collect_full_once=True,
                              logs_collect_scope="dnf"))
        self.client.put('/api/settings', json={'theme': 'dark'})
        stored = self.manager.get_app_settings()
        self.assertEqual(stored.logs_receive_token, "logs-tok")
        self.assertTrue(stored.logs_collect_full_once)
        # Le périmètre de collecte est une préférence comme les autres :
        # un PUT partiel ne le remet pas à « all ».
        self.assertEqual(stored.logs_collect_scope, "dnf")

    def test_an_invalid_date_format_leaves_the_stored_one_untouched(self):
        self.client.put('/api/settings', json={'date_format': 'eu'})
        self.client.put('/api/settings', json={'date_format': 'yyyy'})

        self.assertEqual(self.client.get('/api/settings').get_json()['date_format'], 'eu')

    def test_a_patch_without_date_format_preserves_it(self):
        # Un patch partiel portant un autre champ ne doit pas effacer le
        # format de date choisi.
        self.client.put('/api/settings', json={'date_format': 'us'})
        self.client.put('/api/settings', json={'language': 'en'})

        self.assertEqual(self.client.get('/api/settings').get_json()['date_format'], 'us')

    def test_a_partial_recording_patch_keeps_the_other_video_settings(self):
        self.client.put('/api/settings', json={'recording': {'fps': 24, 'bitrate_mbps': 12}})
        self.client.put('/api/settings', json={'recording': {'file_name': '  Mes vacances  '}})

        recording = self.client.get('/api/settings').get_json()['recording']
        self.assertEqual(recording['fps'], 24)
        self.assertEqual(recording['bitrate_mbps'], 12)
        self.assertEqual(recording['file_name'], 'Mes vacances')

    def test_writing_recording_marks_the_settings_as_configured(self):
        self.client.put('/api/settings', json={'recording': {'fps': 24}})

        self.assertTrue(self.client.get('/api/settings').get_json()['recording_configured'])

    def test_a_patch_without_theme_or_recording_preserves_them(self):
        # Le cas réel : l'utilisateur change la langue depuis un autre écran, la
        # requête ne porte que `language`.
        self.client.put('/api/settings', json={'theme': 'light', 'recording': {'fps': 24}})
        self.client.put('/api/settings', json={'language': 'en'})

        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['language'], 'en')
        self.assertEqual(payload['theme'], 'light')
        self.assertEqual(payload['recording']['fps'], 24)

    def test_an_animation_patch_survives_a_round_trip_and_merges(self):
        self.client.put('/api/settings', json={'animation': {
            'rhythm_mode': 'music', 'days_per_second': 7.5,
            'camera_follow': True, 'camera_dynamism': 3,
        }})
        # Patch partiel : une écriture ultérieure d'un autre champ ne doit pas
        # effacer le mode ni le rythme enregistrés.
        self.client.put('/api/settings', json={'animation': {'extra_end_seconds': 4}})

        animation = self.client.get('/api/settings').get_json()['animation']
        self.assertEqual(animation['rhythm_mode'], 'music')
        self.assertEqual(animation['days_per_second'], 7.5)
        self.assertTrue(animation['camera_follow'])
        self.assertEqual(animation['camera_dynamism'], 3)
        self.assertEqual(animation['extra_end_seconds'], 4)

    def test_an_animation_value_out_of_range_is_stored_clamped(self):
        self.client.put('/api/settings', json={'animation': {'days_per_second': -3}})

        animation = self.client.get('/api/settings').get_json()['animation']
        self.assertEqual(animation['days_per_second'], 0.01)
        stored = settings_manager.read_json(settings_manager.SETTINGS_PATH)
        self.assertEqual(stored['animation']['days_per_second'], 0.01)

    def test_a_zoom_sent_out_of_range_is_stored_clamped(self):
        self.client.put('/api/settings', json={'map_default_zoom': 99})

        self.assertEqual(self.client.get('/api/settings').get_json()['map_default_zoom'], 22)
        # Borné à l'écriture, pas seulement à la relecture : le fichier lui-même
        # ne doit pas contenir 99.
        stored = settings_manager.read_json(settings_manager.SETTINGS_PATH)
        self.assertEqual(stored['map_default_zoom'], 22)

    def test_a_center_sent_off_the_globe_leaves_the_stored_one_untouched(self):
        self.client.put('/api/settings', json={'map_default_center': [2.35, 48.85]})
        self.client.put('/api/settings', json={'map_default_center': [2.35, 200.0]})

        self.assertEqual(
            self.client.get('/api/settings').get_json()['map_default_center'], [2.35, 48.85]
        )

    def test_a_null_center_clears_the_setting(self):
        self.client.put('/api/settings', json={'map_default_center': [2.35, 48.85]})
        self.client.put('/api/settings', json={'map_default_center': None})

        self.assertIsNone(self.client.get('/api/settings').get_json()['map_default_center'])

    def test_get_exposes_the_map_framing(self):
        self.assertEqual(self.client.get('/api/settings').get_json()['map_framing'], 'fit')

    def test_map_framing_survives_a_round_trip(self):
        self.assertEqual(self.client.put('/api/settings', json={'map_framing': 'custom'}).status_code, 200)

        self.assertEqual(self.client.get('/api/settings').get_json()['map_framing'], 'custom')

    def test_an_invalid_map_framing_leaves_the_stored_one_untouched(self):
        self.client.put('/api/settings', json={'map_framing': 'custom'})
        self.client.put('/api/settings', json={'map_framing': 'boussole'})

        self.assertEqual(self.client.get('/api/settings').get_json()['map_framing'], 'custom')

    def test_a_patch_without_map_framing_preserves_it(self):
        # Le cas réel : un blur enregistre le centre de carte, la requête ne
        # porte que `map_default_center` — le mode choisi ne doit pas bouger.
        self.client.put('/api/settings', json={'map_framing': 'custom'})
        self.client.put('/api/settings', json={'map_default_center': [2.35, 48.85]})

        self.assertEqual(self.client.get('/api/settings').get_json()['map_framing'], 'custom')

    def test_two_simultaneous_patches_do_not_erase_each_other(self):
        """Deux écritures qui se croisent doivent toutes deux survivre.

        Le serveur de développement Flask traite les requêtes en parallèle. Un
        PUT partiel relit les champs absents de son corps : si deux requêtes
        lisent le même état de départ, la seconde réécrit l'ancienne valeur du
        champ modifié par la première (« lost update »). C'était observable en
        changeant la langue pendant qu'un blur enregistrait le centre de carte.

        L'écriture est ralentie pour élargir la fenêtre entre lecture et
        écriture : sans le verrou, ce test échoue de façon reproductible.
        """
        real_write_json = settings_manager.write_json

        def slow_write_json(path, obj):
            time.sleep(0.15)
            real_write_json(path, obj)

        # Un client par thread : ils partagent l'application, donc le même
        # gestionnaire de préférences, comme deux onglets du navigateur.
        def put(payload):
            self.app.test_client().put('/api/settings', json=payload)

        with mock.patch.object(settings_manager, 'write_json', slow_write_json):
            first = threading.Thread(target=put, args=({'theme': 'dark'},))
            second = threading.Thread(target=put, args=({'language': 'en'},))
            first.start()
            time.sleep(0.05)  # la seconde requête arrive pendant l'écriture de la première
            second.start()
            first.join()
            second.join()

        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['theme'], 'dark')
        self.assertEqual(payload['language'], 'en')

    def test_creating_a_profile_returns_its_uid(self):
        # Le client fait immédiatement du profil créé le profil actif puis lui
        # écrit les réglages affichés : sans uid, il ne peut ni le mémoriser
        # comme dernier profil actif ni le retrouver par la suite.
        created = self.client.post('/api/profiles', json={'name': 'Alpha'}).get_json()

        self.assertTrue(created['success'])
        self.assertTrue(created['uid'])
        self.assertEqual(
            self.client.get(f"/api/profiles/uid/{created['uid']}").get_json()['name'], 'Alpha'
        )

    def test_the_last_active_profile_is_exposed_with_its_name(self):
        uid = self.client.post('/api/profiles', json={'name': 'Alpha'}).get_json()['uid']

        self.client.put('/api/settings', json={'last_profile_uid': uid})

        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['last_profile_uid'], uid)
        self.assertEqual(payload['last_profile_name'], 'Alpha')

    def test_a_patch_without_the_last_active_profile_preserves_it(self):
        # Le cas réel : le profil actif est mémorisé, puis l'utilisateur change
        # la langue — une requête qui ne porte que `language` ne doit pas faire
        # oublier quel profil restaurer au prochain démarrage.
        uid = self.client.post('/api/profiles', json={'name': 'Alpha'}).get_json()['uid']
        self.client.put('/api/settings', json={'last_profile_uid': uid})

        self.client.put('/api/settings', json={'language': 'en'})

        self.assertEqual(self.client.get('/api/settings').get_json()['last_profile_uid'], uid)

    def test_a_deleted_last_active_profile_is_forgotten(self):
        uid = self.client.post('/api/profiles', json={'name': 'Alpha'}).get_json()['uid']
        self.client.put('/api/settings', json={'last_profile_uid': uid})

        self.assertEqual(self.client.delete('/api/profiles/Alpha').status_code, 200)

        payload = self.client.get('/api/settings').get_json()
        self.assertIsNone(payload['last_profile_uid'])
        self.assertIsNone(payload['last_profile_name'])

    def test_the_default_profile_is_forgotten_without_touching_the_last_active_one(self):
        # Les deux références sont nettoyées par la même relecture : celle qui
        # pointe encore sur un profil vivant doit y survivre.
        alpha = self.client.post('/api/profiles', json={'name': 'Alpha'}).get_json()['uid']
        beta = self.client.post('/api/profiles', json={'name': 'Beta'}).get_json()['uid']
        self.client.put('/api/settings', json={'default_profile_uid': alpha, 'last_profile_uid': beta})

        self.assertEqual(self.client.delete('/api/profiles/Alpha').status_code, 200)

        payload = self.client.get('/api/settings').get_json()
        self.assertIsNone(payload['default_profile_uid'])
        self.assertEqual(payload['last_profile_uid'], beta)

    def test_reset_returns_the_defaults_of_the_new_preferences(self):
        self.client.put('/api/settings', json={'theme': 'dark', 'recording': {'fps': 60}})
        self.assertEqual(self.client.post('/api/settings/reset').status_code, 200)

        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['theme'], 'system')
        self.assertEqual(payload['recording']['fps'], 30)
        self.assertFalse(payload['recording_configured'])
    def test_evolution_rhythm_is_separate_from_the_main_one(self):
        self.client.put('/api/settings', json={'animation': {'days_per_second': 12}})
        self.client.put('/api/settings', json={'evolution_animation': {'days_per_second': 300}})
        self.client.put('/api/settings', json={'evolution_animation': {'extra_end_seconds': 2}})
        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['animation']['days_per_second'], 12)
        self.assertEqual(payload['evolution_animation']['days_per_second'], 300)
        self.assertEqual(payload['evolution_animation']['extra_end_seconds'], 2)
        self.assertEqual(payload['evolution_animation']['rhythm_mode'], 'duration')

    def test_poses_preferences_round_trip(self):
        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['poses_archived_display'], 'grey')
        self.assertEqual(payload['poses_infos_template'], '{date} · {actives} · {trouvailles}')
        self.assertEqual(payload['poses_animation']['rhythm_mode'], 'duration')
        self.assertFalse(payload['poses_animation']['camera_follow'])
        self.client.put('/api/settings', json={
            'poses_archived_display': 'hide',
            'poses_infos_template': '{trouvailles} trouvailles',
            'poses_animation': {'days_per_second': 80, 'camera_follow': True},
        })
        # Une valeur inconnue garde la valeur enregistrée.
        self.client.put('/api/settings', json={'poses_archived_display': 'bof', 'theme': 'dark'})
        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['poses_archived_display'], 'hide')
        self.assertEqual(payload['poses_infos_template'], '{trouvailles} trouvailles')
        self.assertEqual(payload['poses_animation']['days_per_second'], 80)
        # Pas de suivi de caméra sur Mes poses, comme en Évolution.
        self.assertFalse(payload['poses_animation']['camera_follow'])
        # Le rythme du mode principal n'a pas bougé.
        self.assertNotEqual(payload['animation']['days_per_second'], 80)

    def test_poses_names_privacy_round_trip(self):
        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['poses_names_privacy'], {'mode': 'show', 'exclude': []})
        self.client.put('/api/settings', json={'poses_names_privacy': {'mode': 'initials', 'exclude': ['Toto', 'toto']}})
        # Patch partiel : le mode change, les exclusions restent.
        self.client.put('/api/settings', json={'poses_names_privacy': {'mode': 'hidden'}})
        # Une préférence voisine ne l'efface pas.
        self.client.put('/api/settings', json={'theme': 'dark'})
        payload = self.client.get('/api/settings').get_json()
        self.assertEqual(payload['poses_names_privacy'], {'mode': 'hidden', 'exclude': ['Toto']})

    def test_last_dataset_survives_unrelated_writes(self):
        self.client.put('/api/settings', json={'evolution_dataset_id': 4})
        self.client.put('/api/settings', json={'theme': 'dark'})
        self.assertEqual(self.client.get('/api/settings').get_json()['evolution_dataset_id'], 4)
        self.client.put('/api/settings', json={'evolution_dataset_id': None})
        self.assertIsNone(self.client.get('/api/settings').get_json()['evolution_dataset_id'])

    def test_undated_archives_mode_survives_unrelated_writes(self):
        self.assertEqual(self.client.get('/api/settings').get_json()['evolution_undated_archives'], 'hide')
        self.client.put('/api/settings', json={'evolution_undated_archives': 'expire'})
        self.client.put('/api/settings', json={'theme': 'dark'})
        self.assertEqual(self.client.get('/api/settings').get_json()['evolution_undated_archives'], 'expire')
        self.client.put('/api/settings', json={'evolution_undated_archives': 'keep'})
        self.assertEqual(self.client.get('/api/settings').get_json()['evolution_undated_archives'], 'keep')


class EvolutionPreferencesTests(unittest.TestCase):
    """Préférences du mode Évolution : rythme séparé et dernière base ouverte."""

    def test_defaults_suit_decades_of_data(self):
        s = coerce_settings({})
        self.assertEqual(s.evolution_animation.rhythm_mode, "duration")
        self.assertEqual(s.evolution_animation.total_duration_seconds, 60.0)
        self.assertIsNone(s.evolution_dataset_id)
        # Les archivées sans date sont masquées par défaut.
        self.assertEqual(s.evolution_undated_archives, "hide")

    def test_camera_follow_is_never_enabled(self):
        s = coerce_settings({"evolution_animation": {"camera_follow": True, "days_per_second": 400}})
        self.assertFalse(s.evolution_animation.camera_follow)
        self.assertEqual(s.evolution_animation.days_per_second, 400)

    def test_dataset_id_must_be_a_positive_integer(self):
        for value, expected in ((3, 3), ("7", 7), (0, None), (-2, None), ("x", None), (True, None)):
            with self.subTest(value=value):
                self.assertEqual(coerce_settings({"evolution_dataset_id": value}).evolution_dataset_id, expected)

    def test_undated_archives_mode_is_whitelisted(self):
        for value in ("hide", "keep", "expire"):
            with self.subTest(value=value):
                self.assertEqual(
                    coerce_settings({"evolution_undated_archives": value}).evolution_undated_archives,
                    value)
        for value in ("oui", True, 0, None):
            with self.subTest(value=value):
                self.assertEqual(
                    coerce_settings({"evolution_undated_archives": value}).evolution_undated_archives,
                    "hide")


if __name__ == "__main__":
    unittest.main()
