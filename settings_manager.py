from __future__ import annotations
from dataclasses import dataclass, field, asdict, is_dataclass
from pathlib import Path
import copy
import functools
import json
import logging
import os
import re
import shutil
import threading
import time
import uuid
from typing import Callable, Dict, Tuple, Optional, List

from werkzeug.utils import secure_filename

from event_flash import (
    coerce_event_flashes, coerce_owner_flashes, event_flash_defaults, owner_flash_defaults,
    scale_event_flash_sizes, scale_owner_flash_sizes,
)
from poses_effects import coerce_poses_effects, poses_effects_defaults
from poses_names import coerce_names_privacy, coerce_poses_names, poses_names_defaults, privacy_defaults
from parcours_style import coerce_parcours_style, parcours_style_defaults
from parcours_cards import coerce_parcours_cards, parcours_cards_defaults
from parcours_info import coerce_parcours_info, parcours_info_defaults
from image_settings import ImagesSettings, coerce_images_settings
from stats_settings import StatsSettings, coerce_stats_settings


APP_NAME = "MyGCFlow"
# Nom historique (GCMap) : sert à reprendre la configuration d'une installation
# antérieure au changement de nom. À retirer quand plus aucune installation
# n'est concernée.
LEGACY_APP_NAME = "GCMap"
COORDINATE_ORDER_VERSION = 2
# Lots de profils d'exemple. Une installation ne reçoit que les lots plus récents
# que celui qu'elle a déjà vu : supprimer volontairement un ancien exemple ne le
# fait donc pas revenir lors de l'ajout d'une nouvelle collection.
EXAMPLE_PROFILE_BATCHES = {
    2: {"Cinématique"},
    # « Sakura Pastel », retiré le 2026-12-05 (doublon de « Carnet
    # Aquarelle » : même fond aquarelle, même fiche manuscrite), reste chez
    # ceux qui l'ont déjà reçu.
    3: {
        "Encre & Papier",
        "Randonnée Topo",
    },
    # Thèmes du mode Évolution : points minuscules et flashs courts, pour des
    # dizaines de milliers de caches (voir PROFILE_MODES).
    4: {"Évolution Classique", "Évolution Black", "Évolution Encre", "Évolution Nuit"},
    # Thème pensé pour la page Parcours : couleurs par journée et fiche fixe.
    # Les autres thèmes de la collection ont leur propre habillage Parcours
    # dans leur définition d'origine.
    5: {"Road Trip"},
    # Thèmes tirés du geocaching lui-même (smiley des logs, boîte militaire,
    # écran de GPS, points favoris donnés), chacun montrant un mécanisme du
    # rendu Parcours que les autres n'utilisent pas.
    6: {"Found it!", "Ammo Box", "GPSr", "Coups de cœur"},
}
EXAMPLES_VERSION = max(EXAMPLE_PROFILE_BATCHES)
# Thème chargé à la toute première ouverture. Sans lui, l'application démarrait
# sans thème actif : l'écran affichait les valeurs de defaultValues.json, qui ne
# correspondent à aucun thème de la liste, et les réglages faits alors n'étaient
# rattachés à rien (ni indicateur « • », ni avertissement avant fermeture).
FIRST_LAUNCH_PROFILE = "Default"
# Son équivalent pour la page /evolution, dont la liste de thèmes est séparée.
FIRST_LAUNCH_EVOLUTION_PROFILE = "Évolution Classique"
# Mode auquel un thème appartient. Chaque page ne liste que les siens : un
# thème réglé pour quelques milliers de trouvailles (points de 5 à 10 px)
# noie la carte en mode Évolution, et l'inverse y est illisible. Un fichier
# sans ce champ est un thème du mode principal (tous ceux d'avant la séparation).
PROFILE_MODE_MAIN = "main"
PROFILE_MODE_EVOLUTION = "evolution"
PROFILE_MODES = (PROFILE_MODE_MAIN, PROFILE_MODE_EVOLUTION)
# Préférences qui désignent un thème, avec le mode de thème attendu. Une page
# peut ne pas avoir sa propre liste (Mes poses liste les thèmes du mode
# principal) mais retenir son propre dernier thème.
PROFILE_REF_SETTINGS = (
    ("default_profile_uid", PROFILE_MODE_MAIN),
    ("last_profile_uid", PROFILE_MODE_MAIN),
    ("evolution_default_profile_uid", PROFILE_MODE_EVOLUTION),
    ("evolution_last_profile_uid", PROFILE_MODE_EVOLUTION),
    # Mes poses liste les thèmes du mode principal, avec son propre dernier
    # thème (le thème par défaut est celui du mode principal).
    ("poses_last_profile_uid", PROFILE_MODE_MAIN),
    # Même règle pour la page Parcours.
    ("parcours_last_profile_uid", PROFILE_MODE_MAIN),
)
# Compatibilité avec les tests et extensions qui importent encore ce nom.
EXAMPLES_ADDED_AFTER_V1 = set().union(*EXAMPLE_PROFILE_BATCHES.values())
MAX_OVERLAY_TITLE_LENGTH = 500
MAX_OVERLAY_CSS_LENGTH = 20_000


def _tr(msgid: str, **kwargs) -> str:
    """Traduit via Flask-Babel si un contexte d'application existe, msgid brut sinon.

    Ce module est aussi utilisé hors contexte Flask (tests unitaires, scripts) :
    un appel direct à gettext lèverait RuntimeError, et les apps de test sans
    extension Babel provoqueraient un KeyError. Le repli renvoie le msgid
    français, qui reste la chaîne de référence du catalogue.
    """
    try:
        from flask_babel import gettext
        return gettext(msgid, **kwargs)
    except Exception:
        return msgid % kwargs if kwargs else msgid


def sanitize_overlay_css(value) -> str:
    """Conserve des déclarations locales sûres pour un profil importable."""
    if not isinstance(value, str):
        return ""
    safe = []
    for declaration in value[:MAX_OVERLAY_CSS_LENGTH].split(";"):
        if ":" not in declaration:
            continue
        prop, raw_value = declaration.split(":", 1)
        prop = prop.strip()
        raw_value = raw_value.strip()
        if not prop or not raw_value:
            continue
        if prop.lower() == "display" or "url(" in raw_value.lower():
            continue
        safe.append(f"{prop}: {raw_value}")
    return ";\n".join(safe) + (";" if safe else "")


def coerce_overlay_title(value, default: str = "My Geocaching Map") -> str:
    if not isinstance(value, str):
        return default
    return value[:MAX_OVERLAY_TITLE_LENGTH]


def adopt_legacy_dir(current: Path, legacy: Path) -> None:
    """Reprend le dossier de l'ancien nom (GCMap) s'il est le seul présent.

    Renommage atomique : les deux dossiers sont sur le même volume. Sans effet
    si le dossier actuel existe déjà (l'utilisateur a déjà démarré la nouvelle
    version) ou si l'ancien n'existe pas. Un échec n'est jamais bloquant :
    l'application repart alors d'une configuration vierge.
    """
    if current == legacy or current.exists() or not legacy.is_dir():
        return
    try:
        current.parent.mkdir(parents=True, exist_ok=True)
        os.rename(legacy, current)
        logging.getLogger(__name__).info(
            "Configuration reprise depuis %s vers %s", legacy, current
        )
    except OSError as exc:
        logging.getLogger(__name__).warning(
            "Reprise de %s impossible : %s", legacy, exc
        )


def app_config_dir() -> Path:
    # MYGCFLOW_CONFIG_DIR redirige la configuration entière (préférences + profils)
    # vers un dossier choisi par l'appelant. Utilisé par le harnais Playwright :
    # sans lui, un test qui change le thème ou un réglage vidéo écrirait dans la
    # configuration réelle de l'utilisateur.
    # GCMAP_CONFIG_DIR est l'ancien nom de cette variable, encore accepté.
    override = os.getenv("MYGCFLOW_CONFIG_DIR") or os.getenv("GCMAP_CONFIG_DIR")
    if override:
        return Path(override)
    # Import tardif : paths importe déjà settings_manager paresseusement
    # (configured_video_dir), un import en tête de module créerait un cycle.
    import paths

    # Base de configuration propre à la plateforme : %APPDATA% sous Windows,
    # ~/Library/Application Support sous macOS, $XDG_CONFIG_HOME (~/.config)
    # sous Linux/BSD.
    base = paths.user_dir("config")
    current = base / APP_NAME
    adopt_legacy_dir(current, base / LEGACY_APP_NAME)
    if os.name != "nt":
        # Installations antérieures à la prise en charge XDG/macOS : leur
        # configuration tombait directement dans le dossier personnel.
        adopt_legacy_dir(current, Path.home() / APP_NAME)
        adopt_legacy_dir(current, Path.home() / LEGACY_APP_NAME)
    return current


CONFIG_DIR = app_config_dir()
PROFILES_DIR = CONFIG_DIR / "profiles"
SETTINGS_PATH = CONFIG_DIR / "settings.json"


def backup_path(path: Path) -> Path:
    """Copie de sécurité laissée par atomic_write() à côté de `path`."""
    return path.with_suffix(path.suffix + ".bak")


# Sous Windows, os.replace() échoue (PermissionError) tant qu'un autre handle
# tient le fichier cible ouvert : une lecture concurrente, un antivirus ou
# l'indexeur de recherche. Ces ouvertures ne durent que quelques millisecondes,
# quelques nouvelles tentatives suffisent.
_REPLACE_ATTEMPTS = 5
_REPLACE_RETRY_DELAY_S = 0.05

# Les tentatives ci-dessus ne traitent que les ouvertures venues de l'extérieur.
# La concurrence interne, elle, est évitée à la source : deux écritures
# simultanées du même fichier se gênaient mutuellement, la copie de sauvegarde
# de l'une (shutil.copy2 ouvre la cible en lecture) faisant échouer le
# os.replace() de l'autre — « Access is denied » sous Windows, observé en
# intégration continue. Un verrou par chemin les met en file d'attente.
_path_locks_guard = threading.Lock()
_path_locks: Dict[str, threading.Lock] = {}


def _path_lock(path: Path) -> threading.Lock:
    # normcase : sous Windows, « Default.json » et « default.json » désignent
    # le même fichier et doivent partager le verrou.
    key = os.path.normcase(os.path.abspath(path))
    with _path_locks_guard:
        lock = _path_locks.get(key)
        if lock is None:
            lock = _path_locks[key] = threading.Lock()
        return lock


def atomic_write(path: Path, data: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # Temporaire propre à chaque écriture : un nom fixe (« x.json.tmp ») était
    # partagé par deux écritures simultanées du même fichier, qui pouvaient
    # alors s'écraser mutuellement ou déplacer le temporaire de l'autre.
    tmp = path.with_name(f"{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        with _path_lock(path):
            tmp.write_text(data, encoding="utf-8")
            if path.exists():
                try:
                    shutil.copy2(path, backup_path(path))
                except Exception:
                    pass
            for attempt in range(_REPLACE_ATTEMPTS):
                try:
                    os.replace(tmp, path)
                    break
                except PermissionError:
                    if attempt == _REPLACE_ATTEMPTS - 1:
                        raise
                    time.sleep(_REPLACE_RETRY_DELAY_S)
    finally:
        # Échec d'écriture ou de remplacement : ne pas laisser de temporaire.
        tmp.unlink(missing_ok=True)


def corrupt_side_path(path: Path) -> Path:
    """Emplacement où un fichier illisible est conservé (`<nom>.corrupt`)."""
    return path.with_name(path.name + ".corrupt")


def _set_aside_corrupt_file(path: Path) -> bool:
    """Met de côté un fichier corrompu ; False si le renommage a échoué.

    Écrase un `.corrupt` plus ancien : seule la corruption la plus récente est
    utile — c'est elle qui contient les dernières modifications de l'utilisateur.
    """
    try:
        path.replace(corrupt_side_path(path))
        return True
    except OSError:
        return False


def _is_corrupt_json_file(path: Path) -> bool:
    """True si le fichier a été lu mais n'est pas un objet JSON valide.

    Une erreur de lecture ne dit rien du contenu (verrouillage transitoire) :
    elle n'est pas une preuve de corruption, et ne doit surtout pas envoyer
    un fichier valide dans le `.corrupt`.
    """
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return False
    try:
        return not isinstance(json.loads(text), dict)
    except (ValueError, RecursionError):
        return True


def _restore_json_backup(path: Path) -> dict:
    """Rétablit un fichier JSON corrompu depuis la copie `.bak`, si elle est valide.

    La copie est relue en mémoire AVANT tout déplacement, puis le corrompu est
    mis de côté (`<nom>.corrupt` — preuve pour une récupération manuelle) et
    seulement ensuite la copie est réécrite. Dans cet ordre, atomic_write ne
    recopie pas le corrompu dans le `.bak` (il n'y a plus de fichier à cet
    emplacement), qui reste la dernière copie valide — le défaut historique :
    le corrompu partait dans le `.bak` et il ne restait plus rien de sain.
    Sans copie valide, retourne {} (valeurs par défaut) comme avant.
    """
    logging.getLogger(__name__).warning(
        "Fichier JSON illisible : %s — tentative de restauration depuis la copie de sauvegarde", path)
    backup_text = None
    backup_data = None
    try:
        candidate = backup_path(path).read_text(encoding="utf-8")
        parsed = json.loads(candidate)
        if isinstance(parsed, dict):
            backup_text, backup_data = candidate, parsed
    except (OSError, ValueError, RecursionError):
        pass
    if not _set_aside_corrupt_file(path):
        # Renommage impossible (fichier verrouillé) : ne pas écrire non plus —
        # atomic_write recopierait le corrompu par-dessus la copie valide.
        return {}
    if backup_text is None:
        return {}
    try:
        atomic_write(path, backup_text)
    except OSError:
        return {}
    logging.getLogger(__name__).info(
        "Fichier %s restauré depuis sa copie de sauvegarde", path)
    return backup_data


def read_json(path: Path) -> dict:
    if not path.exists():
        # Un fichier absent ne tente JAMAIS une restauration : sa suppression
        # peut être voulue (purge d'un thème, reset) et ne doit pas revenir.
        return {}
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        # Lecture impossible (verrouillage transitoire, droits) : sans contenu
        # lu, rien ne permet de conclure à une corruption.
        return {}
    try:
        data = json.loads(text)
    except (ValueError, RecursionError):
        data = None
    if isinstance(data, dict):
        return data
    # Le fichier a été lu mais n'est pas un objet JSON : il est corrompu —
    # faute de frappe (settings.json est éditable à la main) ou écriture
    # interrompue. Un JSON valide qui n'est pas un objet ([1, 2], null…) est
    # tout aussi inutilisable ici.
    return _restore_json_backup(path)


def write_json(path: Path, obj: dict) -> None:
    # Un fichier devenu corrompu depuis la dernière lecture (édition manuelle
    # en cours de session) ne doit pas être recopié dans le `.bak` par
    # atomic_write : il est mis de côté d'abord, comme à la lecture. Si le
    # renommage échoue, l'écriture est tout de même tentée — le `.bak` y perd
    # la dernière copie valide, mais refuser l'écriture perdrait la
    # préférence que l'utilisateur vient de régler.
    if path.exists() and _is_corrupt_json_file(path):
        _set_aside_corrupt_file(path)
    atomic_write(path, json.dumps(obj, ensure_ascii=False, indent=2))


# Même borne que le champ de saisie (maxlength) de l'onglet Export.
RECORDING_FILE_NAME_MAX_LENGTH = 80
AUDIO_FILE_NAME_MAX_LENGTH = 255
# Volume maximal de la musique : 4 fois celui du fichier (+12 dB).
AUDIO_VOLUME_MAX = 4.0
# Morceaux d'un enchaînement, au plus.
PLAYLIST_MAX = 20
AUDIO_FADE_MIN_SECONDS = 0.5
AUDIO_FADE_MAX_SECONDS = 30.0


@dataclass
class RecordingSettings:
    """Réglages d'enregistrement vidéo.

    Préférence globale (comme la langue), pas un réglage de profil : ils
    décrivent la machine et le navigateur de l'utilisateur, pas le style de la
    carte. Stockés côté serveur pour survivre à un changement de navigateur ou
    à un vidage du cache (l'ancien stockage était localStorage seul).

    Ces valeurs par défaut doivent rester identiques à celles de
    static/json/defaultValues.json : tant que `recording_configured` est faux,
    c'est le fichier JSON que le client applique, sans lire celles-ci. Une
    divergence est donc invisible côté serveur mais visible à l'écran — c'est ce
    qui laissait un nouvel utilisateur sur le mode « images » avec tous les
    réglages MediaRecorder masqués. Un test verrouille l'égalité
    (RecordingDefaultsMatchTheClientTests).
    """
    mode: str = "mediarecorder"  # "mediarecorder" | "images"
    # Résolution de sortie du mode images : "window" (taille de la fenêtre,
    # comportement historique) ou une hauteur cible. La carte est alors rendue
    # plus finement pendant la capture (cf. static/js/capture_resolution.mjs).
    capture_resolution: str = "window"
    # "compatible" (yuv420p, lisible partout) ou "fidele" (yuv444p, couleurs
    # exactes mais refusé par certains lecteurs et téléviseurs).
    color_fidelity: str = "compatible"
    fps: int = 30
    mime_type: str = "video/webm;codecs=vp9"
    bitrate_mbps: int = 6
    slowdown_factor: int = 1
    scale_factor: float = 1.0
    # Nom de base des vidéos produites ; vide = nom du thème actif (le client
    # le résout, cf. recordingFileBaseName dans ui.js). L'horodatage et
    # l'extension sont ajoutés par capture.video_output_path.
    file_name: str = ""
    # Dossier des vidéos choisi par l'utilisateur (chemin absolu) ; vide = le
    # dossier par défaut (paths.default_video_dir). Écrit par les routes
    # /api/video_folder, qui vérifient que le dossier est utilisable ; lu par
    # paths.video_dir, qui se replie sur le défaut s'il ne l'est plus.
    output_dir: str = ""
    offline_normalization: bool = True
    audio_enabled: bool = False
    audio_volume: float = 1.0
    # Niveau sonore standard : gain fixe par morceau, calculé par le client
    # (static/js/music_analysis.mjs) et appliqué à l'aperçu comme aux exports.
    # Actif par défaut : les vidéos sonnent aussi fort, quel que soit le morceau.
    audio_normalize: bool = True
    # Compter la durée de la musique sans son blanc de fin (détecté côté
    # client, cf. static/js/audio_silence.mjs).
    audio_trim_silence: bool = False
    # Terminer la musique en fondu quand elle est plus longue que la vidéo,
    # au lieu de la couper net.
    audio_fade_out: bool = False
    audio_fade_out_seconds: float = 3.0
    # Quand la musique est plus longue que la vidéo, la faire commencer plus
    # loin pour que sa fin tombe avec celle de la vidéo (au lieu de la couper) :
    # point de départ calculé par le client, audio_start_seconds conservé.
    audio_keep_ending: bool = False
    # Faire monter la musique en fondu au début de la vidéo.
    audio_fade_in: bool = False
    audio_fade_in_seconds: float = 2.0
    # Répéter la musique en boucle quand elle est plus courte que la vidéo.
    audio_loop: bool = False
    # Enchaîner les reprises de la boucle en fondu plutôt que d'un raccord net.
    audio_loop_crossfade: bool = False
    audio_loop_crossfade_seconds: float = 1.0
    # Dernière musique choisie, rechargée au démarrage : son nom dans le
    # dossier audio/ (tiré de son contenu, cf. capture._save_uploaded_audio)
    # et son nom d'origine, affiché dans l'interface. Vides = aucune.
    audio_file: str = ""
    audio_file_name: str = ""
    # Point de départ dans cette musique (secondes) : saute une intro. Propre
    # à la musique choisie, remis à 0 quand l'utilisateur en change.
    audio_start_seconds: float = 0.0
    # Point de fin dans cette musique (secondes, position dans le fichier) :
    # elle s'arrête là. 0 = jusqu'à la fin du fichier. Remis à 0 comme le
    # point de départ.
    audio_end_seconds: float = 0.0
    # Musiques récentes, la plus récente d'abord : [{file, name, start}] —
    # nom dans audio/, nom d'origine, point de départ. Tenue par le client.
    # Un enchaînement y garde aussi ses morceaux (`playlist`, cf. ci-dessous).
    audio_recent: list = field(default_factory=list)
    # Morceaux enchaînés dont audio_file est l'assemblage (cf.
    # audio_library.build_playlist_mix) : [{file, name, duration}], dans l'ordre. Vide
    # pour une musique seule. Gardés pour pouvoir modifier l'enchaînement.
    audio_playlist: list = field(default_factory=list)
    # Fondu entre deux morceaux de l'enchaînement, plutôt qu'un raccord direct.
    audio_playlist_crossfade: bool = True
    audio_playlist_crossfade_seconds: float = 3.0


# Page Parcours : mêmes valeurs que parcours_timeline.mjs (PLAYBACK_DEFAULTS,
# NATURAL_QUANTA_PER_SECOND).
PARCOURS_INFOS_TEMPLATE = '{date} · {heure} · {etapes} / {total} · {km}'
PARCOURS_PACES = ("regular", "proportional")
PARCOURS_HOURS_DISPLAYS = ("approx", "exact", "slots", "none")
PARCOURS_CAMERA_MODES = ("follow", "fixed")
PARCOURS_FRAMINGS = ("tight", "balanced", "wide")
PARCOURS_HEAD_STYLES = ("mode", "dot")
# Titre de la carte et de la vidéo : nom du parcours, titre du thème ou titre
# personnalisé (`title_text`, vide = nom du parcours).
PARCOURS_TITLE_SOURCES = ("name", "theme", "custom")
PARCOURS_TITLE_TEXT_MAX = 200
PARCOURS_PLAYBACK_DEFAULTS = {
    "pace": "regular",
    "hours": "approx",
    "camera": "follow",
    "framing": "balanced",
    "day_cards": True,
    "head": "mode",
    "estimated_dashed": False,
    "title": "name",
    "title_text": "",
}
# Affichage des photos dans la lecture (lot 9, parcours_photo_layout.mjs :
# mêmes clés, mêmes bornes).
PARCOURS_PHOTO_LAYOUTS = ("stop", "fixed", "strip", "none")
PARCOURS_PHOTO_SIDES = ("auto", "top-right", "top-left", "bottom-right", "bottom-left")
PARCOURS_PHOTO_ANCHORS = ("top-left", "top-center", "top-right", "middle-left", "middle-right",
                          "bottom-left", "bottom-center", "bottom-right")
PARCOURS_PHOTO_STRIP_EDGES = ("bottom", "top", "left", "right")
PARCOURS_PHOTO_FRAMES = ("postcard", "polaroid", "rounded", "plain", "stamp", "tape", "film")
PARCOURS_PHOTO_EFFECTS = ("fade", "slide", "zoom", "pop")
PARCOURS_PHOTO_OVERFLOWS = ("share", "first")
PARCOURS_PHOTO_PIN_SHAPES = ("card", "round")
PARCOURS_PHOTO_DISPLAY_DEFAULTS = {
    "layout": "stop",
    "side": "auto",
    "anchor": "top-right",
    "leader": False,
    "strip_edge": "bottom",
    "strip_reset": False,
    "strip_all": False,
    "stack": False,
    "pin": False,
    "pin_size": 72,
    "pin_shape": "card",
    "pin_group": True,
    "size": 220,
    "frame": "postcard",
    "tilt": True,
    "effect": "fade",
    "ken_burns": False,
    "flash": False,
    "duration": 1.5,
    "max_per_stop": 4,
    "overflow": "share",
    "en_route": False,
    "pano_pan": True,
    "day_recap": False,
    "caption": "{legende}",
}
PARCOURS_PHOTO_SIZE_RANGE = (120, 600)
PARCOURS_PHOTO_PIN_SIZE_RANGE = (40, 160)
PARCOURS_PHOTO_DURATION_RANGE = (0.5, 6.0)
PARCOURS_PHOTO_MAX_PER_STOP_RANGE = (1, 12)
PARCOURS_PHOTO_CAPTION_MAX = 120
# Itinéraires réels (lot 6, parcours_routing.py) : désactivés par défaut,
# FOSSGIS sans clé par défaut, openrouteservice en option (clé gratuite).
PARCOURS_ROUTING_PROVIDERS = ("fossgis", "ors")
PARCOURS_ROUTING_DEFAULTS = {
    "enabled": False,
    "provider": "fossgis",
    "fossgis_url": "https://routing.openstreetmap.de",
    "ors_url": "https://api.heigit.org/openrouteservice",
    "ors_key": "",
    # Profil des trajets à pied chez openrouteservice : `walking`
    # (foot-walking, généraliste) ou `hiking` (foot-hiking, préfère les
    # sentiers). FOSSGIS n'a qu'un profil piéton : sans effet.
    "foot_profile": "walking",
}
PARCOURS_ROUTING_FOOT_PROFILES = ("walking", "hiking")
# Adresses d'openrouteservice retirées par leur fournisseur : réécrites vers
# le défaut au chargement. api.openrouteservice.org répond 410 depuis le
# 2026-11-24 (remplacée par api.heigit.org/openrouteservice, mêmes clés).
PARCOURS_ROUTING_RETIRED_URLS = {
    "ors_url": ("https://api.openrouteservice.org", "http://api.openrouteservice.org"),
}


@dataclass
class AppSettings:
    version: int = COORDINATE_ORDER_VERSION
    language: str = "fr"
    check_updates: bool = True
    # Horodatage ISO-8601 (UTC) de la dernière vérification AUTOMATIQUE de mise
    # à jour aboutie (les vérifications manuelles ne l'écrivent pas : un clic
    # sur « Vérifier » ne doit pas repousser le prochain contrôle du
    # démarrage). Sert à espacer les vérifications automatiques : sans lui,
    # chaque lancement interrogeait GitHub et rouvrait la modale déjà vue.
    last_update_check: Optional[str] = None
    # Version pour laquelle l'utilisateur a cliqué sur « Ignorer cette version ».
    # Seule la vérification automatique en tient compte, et seulement tant que
    # c'est encore la plus récente : une version ultérieure sera bien annoncée.
    skipped_update_version: Optional[str] = None
    # Dernière version plus récente vue par une vérification aboutie. Elle
    # alimente le rappel discret du bandeau pendant la période où la
    # vérification automatique est reportée ; « skipped_update_version »
    # continue de décider si l'utilisateur veut être averti.
    latest_known_update_version: Optional[str] = None
    # Dernière version dont les notes ont été présentées après installation.
    # Champ d'état interne plutôt que préférence : absent chez les utilisateurs
    # des versions antérieures, la version courante est alors présentée une
    # fois, puis ce repère permet de montrer les notes des versions traversées.
    release_notes_seen_version: Optional[str] = None
    theme: str = "system"  # "system" | "light" | "dark"
    # Format d'affichage des dates : "auto" suit la langue (fr → jj/mm/aaaa,
    # en → mm/jj/aaaa) ; "eu" et "us" forcent le format quelle que soit la langue.
    date_format: str = "auto"  # "auto" | "eu" | "us"
    default_profile_uid: Optional[str] = None  # UUID du profil par défaut (None = aucun)
    # UUID du dernier profil rendu actif par l'utilisateur (None = aucun). C'est
    # lui que le démarrage restaure ; `default_profile_uid` ne sert plus que de
    # repli, pour qu'un profil enregistré puis retrouvé au lancement suivant ne
    # dépende pas d'un passage par « Définir comme par défaut ».
    last_profile_uid: Optional[str] = None
    # Interrupteur « Toujours démarrer sur ce thème » (onglet Paramètres).
    # False (défaut) : le démarrage restaure `last_profile_uid`, le profil par
    # défaut ne servant que de repli. True : `default_profile_uid` passe en
    # premier, le dernier profil utilisé n'étant alors que le repli.
    startup_default_profile: bool = False
    # Mêmes rôles pour la page /evolution, qui a sa propre liste de thèmes
    # (MapProfile.mode) : sans ces deux clés, changer de page rappellerait un
    # thème de l'autre mode.
    evolution_default_profile_uid: Optional[str] = None
    evolution_last_profile_uid: Optional[str] = None
    # Page /poses : thèmes du mode principal, dernier thème retenu à part (un
    # thème choisi pour la vidéo de ses poses ne change pas celui des
    # trouvailles).
    poses_last_profile_uid: Optional[str] = None
    # Page /parcours : même règle que Mes poses.
    parcours_last_profile_uid: Optional[str] = None
    # Convention persistée/API : (longitude, latitude).
    map_default_center: Optional[Tuple[float, float]] = None
    map_default_zoom: Optional[int] = None
    # Cadrage de la carte quand des données sont chargées : "fit" ajuste la vue
    # sur l'emprise des caches (défaut), "custom" applique le centre et le zoom
    # ci-dessus — choisis dans l'onglet Paramètres.
    map_framing: str = "fit"
    # Sort des caches sans localisation (type "Locationless (Reverse) Cache",
    # ex. GC9FAVE) : leur position dans le GPX est fictive — affichée, elle
    # planterait un point là où l'utilisateur n'est jamais allé.
    # "hidden" (défaut) : pas de point sur la carte, ni dans le trajet ni le
    #   suivi de caméra, mais elles restent comptées (compteurs, « n / total »).
    # "shown" : affichées comme les autres caches.
    locationless_display: str = "hidden"  # "hidden" | "shown"
    # Sources affichées en mode Normal : « geocaches » (défaut, compatibilité
    # des installations existantes), « labs » ou « both ». Transmis dans les
    # filtres sous `sources: ["geocache", ...]` ; jamais dans un MapProfile :
    # changer de thème ne doit pas changer les données affichées.
    main_discovery_sources: str = "geocaches"  # "geocaches" | "labs" | "both"
    # Récupération automatique des coordonnées Lab après import historique
    # (API publique lab2gpx — envoie les UUID d'Adventures à un tiers).
    # Activée par défaut : sans elle, un historique importé n'affiche rien
    # sur la carte. L'interface l'annonce et permet de la couper.
    labs_auto_fetch_coords: bool = True
    # Points DNF sur la carte (docs/logs-geocaching.md) : masqués par défaut,
    # affichés à la demande. Choix d'affichage global, comme les sources
    # affichées : changer de thème ne change pas les données montrées.
    dnf_display: bool = False
    # Un DNF est un déplacement : le trait de déplacement y passe, sauf choix
    # contraire (sans effet tant que dnf_display est coupé).
    dnf_in_trail: bool = True
    # Un DNF trouvé le jour même n'apparaît jamais (il disparaît le jour où
    # il apparaît). Opt-in : pendant l'animation, le point s'affiche un
    # instant puis s'efface, avec la célébration « DNF trouvé » si elle est
    # réglée (sans effet tant que dnf_display est coupé).
    dnf_same_day_display: bool = False
    # Caches posées par le joueur sur la carte principale (« Mes caches
    # posées », docs/logs-geocaching.md) : masquées par défaut, proposées
    # seulement quand les logs en décrivent. Mêmes règles que les DNF.
    owner_display: bool = False
    # Pose, maintenance, désactivation, archivage sont des déplacements du
    # poseur : étapes du trait de déplacement, sauf choix contraire.
    owner_in_trail: bool = True
    # Couche de zones colorées de la carte principale (onglet Zones,
    # docs/carte-zones.md) : choix d'affichage global, comme les DNF ; son
    # apparence (niveau, mesure, couleurs) est dans le thème (ZoneLayerOptions).
    zones_display: bool = False
    # Même couche sur la page Évolution (caches actives du jeu ouvert).
    evolution_zones_display: bool = False
    # Jeton embarqué dans le bookmarklet « MyGCFlow — Lab Caches » : protège
    # /api/labs/receive contre un POST forgé par un site tiers (CSRF local).
    # Généré à la première demande du bookmarklet ; conservé au reset — c'est
    # un identifiant d'installation, pas une préférence.
    labs_receive_token: str = ""
    # Même rôle pour le favori « MyGCFlow — Mes logs » (/api/logs/receive), distinct du
    # jeton Labs : révoquer l'un ne casse pas l'autre favori.
    logs_receive_token: str = ""
    # Clé API Stadia Maps (fonds Toner, Aquarelle, Terrain, Randonnée), saisie
    # dans l'onglet Style › Cartes. Préférence GLOBALE, jamais un réglage de
    # thème : les thèmes sont exportables et une clé personnelle y serait
    # diffusée. Vide = requêtes sans clé, sous la tolérance localhost de
    # Stadia (docs/fonds-de-carte.md). Conservée au reset : c'est un
    # identifiant de l'installation plutôt qu'une préférence d'affichage.
    stadia_api_key: str = ""
    # Le favori collecte incrémentalement depuis le dernier export ; ce
    # drapeau (posé depuis la carte « Mes logs ») force la prochaine à tout
    # relire, puis retombe à False dès que le favori l'a lu.
    logs_collect_full_once: bool = False
    # Périmètre de la collecte du favori (« all » = DNF + caches posées,
    # « dnf » ou « owned » pour une seule famille), choisi dans la carte
    # « Mes logs » et lu par le favori via /api/logs/receive/state.
    logs_collect_scope: str = "all"
    recording: RecordingSettings = field(default_factory=RecordingSettings)
    # True dès que l'utilisateur a enregistré des réglages vidéo côté serveur.
    # Sert uniquement à la reprise des anciens réglages : tant qu'il est False,
    # le client sait qu'il peut pousser ceux restés dans son localStorage (voir
    # migrateLegacyRecordSettings dans static/js/ui.js). Sans ce drapeau,
    # `recording` renvoyant toujours des valeurs par défaut, « jamais configuré »
    # serait indiscernable de « configuré avec les valeurs par défaut ».
    recording_configured: bool = False
    # Rythme et déroulement temporel de l'animation : préférences GLOBALES,
    # persistées dans settings.json comme `recording`. Elles ne vivent jamais
    # dans un thème (MapProfile) : changer de thème ne doit pas modifier le
    # timing, le rythme ni le suivi de caméra.
    animation: "AnimationPrefs" = field(default_factory=lambda: AnimationPrefs())
    # Mode Évolution (page /evolution) : son propre rythme, pour qu'un réglage
    # adapté à des décennies de données (150 jours/s) ne déborde pas sur le
    # mode principal, et la dernière base ouverte, restaurée au retour.
    evolution_animation: "AnimationPrefs" = field(default_factory=lambda: evolution_animation_defaults())
    evolution_dataset_id: Optional[int] = None
    # Ligne d'informations du mode Évolution : texte libre avec balises
    # ({date}, {actives}, {placees}, {archivees}, {total}) remplacées par les
    # valeurs courantes. Une chaîne vide masque la ligne.
    evolution_infos_template: str = '{date} · {actives}'
    # Ligne d'informations du mode principal : mêmes mécaniques avec les
    # balises {date}, {trouvees}, {total}, {pct}. Vide (défaut) : les cases
    # « nombre de caches » / « date » pilotent la ligne comme avant ; rempli :
    # le modèle prend la main sur elles.
    infos_template: str = ''
    # Panneaux de statistiques posés sur la carte (matrice D/T, histogrammes…) :
    # préférence globale, comme infos_template — changer de thème ne doit pas
    # les faire disparaître. Schéma et coercition dans stats_settings.py.
    stats: StatsSettings = field(default_factory=StatsSettings)
    # Images de l'utilisateur posées sur la carte (avatar, logo…) : préférence
    # globale elle aussi, une seule liste pour les deux modes. Schéma dans
    # image_settings.py, fichiers dans images/ (image_library.py).
    images: ImagesSettings = field(default_factory=ImagesSettings)
    # Mode Évolution : sort des caches archivées sans date d'archivage.
    # "hide" (défaut) : elles ne figurent ni sur la carte ni dans les
    #   compteurs (on ne sait pas quand elles ont disparu, rien à animer).
    # "keep" : elles restent affichées jusqu'à la fin, comme les actives.
    # "expire" : elles apparaissent puis disparaissent à la date du dernier
    #   export, seul instant où l'on sait qu'elles n'existaient plus.
    evolution_undated_archives: str = "hide"  # "hide" | "keep" | "expire"
    # Page Mes poses (/poses) : rythme propre (une dizaine d'années de vie
    # des caches), ligne d'infos à balises ({date}, {actives}, {posees},
    # {archivees}, {desactivees}, {trouvailles}, {favoris}, {dnf}, {logs},
    # {trouveurs}, {total}) et sort des caches archivées : "grey" (défaut,
    # elles restent visibles, grisées) ou "hide" (elles disparaissent, comme
    # en mode Évolution).
    poses_animation: "AnimationPrefs" = field(default_factory=lambda: poses_animation_defaults())
    poses_infos_template: str = '{date} · {actives} · {trouvailles}'
    poses_archived_display: str = "grey"  # "grey" | "hide"
    # Pseudos des visiteurs (Mes poses) : affichés tels quels, réduits aux
    # initiales ou remplacés par « un visiteur », et pseudos jamais affichés.
    # Global (pas dans le thème) : changer de thème ne doit jamais remettre
    # au jour un pseudo écarté. poses_names.py.
    poses_names_privacy: dict = field(default_factory=privacy_defaults)
    # Page Parcours (/parcours) : rythme propre (un quantum de temps écran par
    # « jour » du moteur, parcours_timeline.mjs), ligne d'infos à balises
    # ({date}, {heure}, {jour}, {jours}, {etapes}, {caches}, {labs}, {km},
    # {total}) et lecture : rythme des étapes (« regular » / « proportional »)
    # et affichage des heures (« approx », « exact », « slots », « none »).
    parcours_animation: "AnimationPrefs" = field(default_factory=lambda: parcours_animation_defaults())
    parcours_infos_template: str = PARCOURS_INFOS_TEMPLATE
    parcours_playback: dict = field(default_factory=lambda: dict(PARCOURS_PLAYBACK_DEFAULTS))
    # Itinéraires réels : jamais renvoyée telle quelle à la page (ors_key).
    parcours_routing: dict = field(default_factory=lambda: dict(PARCOURS_ROUTING_DEFAULTS))
    parcours_photo_display: dict = field(default_factory=lambda: dict(PARCOURS_PHOTO_DISPLAY_DEFAULTS))
    examples_seeded: bool = False  # True une fois les profils d'exemple créés (premier lancement)
    # Lot de profils d'exemple déjà installé. Permet d'ajouter des exemples dans
    # une version ultérieure sans les réinstaller à chaque démarrage, ni faire
    # revenir ceux que l'utilisateur a supprimés (voir EXAMPLES_VERSION).
    examples_version: int = 0


@dataclass
class VectorMapOptions:
    stroke_color: str = "#000000"
    fill_color: str = "#ff5722"
    background_color: str = "#ffffff"
    stroke_width: float = 2.5

@dataclass
class TonerMapOptions:
    variant: str = "light"  # "light" or "dark"

@dataclass
class IgnOverlayOptions:
    """Calques de relief IGN superposés au fond (France seulement, cf.
    static/js/basemaps.js) : estompage et courbes de niveau, avec opacité."""
    hillshade: bool = False
    hillshade_opacity: float = 0.6
    contours: bool = False
    contours_opacity: float = 0.8

@dataclass
class MapOptions:
    tile_provider: str = "OSM"
    vector_options: VectorMapOptions = field(default_factory=VectorMapOptions)
    toner_options: TonerMapOptions = field(default_factory=TonerMapOptions)
    ign_overlays: IgnOverlayOptions = field(default_factory=IgnOverlayOptions)
    # Réservé à l'avenir: support d'options spécifiques providers (souples)
    # extra: dict = field(default_factory=dict)
    # Le centre et le zoom par défaut ne font PAS partie du thème : ce sont un
    # état de vue (session) / des préférences globales (AppSettings
    # map_default_center / map_default_zoom). Les anciens fichiers de profil
    # peuvent encore contenir ces clés : elles sont ignorées à la lecture.


@dataclass
class AnimationPrefs:
    """Préférences globales de rythme/timing (hors thème et hors enregistrement).

    Persistées sous la clé `animation` de settings.json. Les bornes reflètent
    TIMING_LIMITS de static/js/video_timing.mjs : un settings.json édité à la
    main ne doit pas pouvoir produire une animation impossible.
    """
    rhythm_mode: str = "rate"  # "rate" | "duration" | "music"
    days_per_second: float = 20.0
    total_duration_seconds: float = 60.0
    extra_end_seconds: float = 0.0
    # La vue suit les caches du jour selon une zone de confort réglable.
    camera_follow: bool = False
    camera_dynamism: int = 2
    # Cible du suivi : "days" (les caches du jour qui s'affiche) ou "trail"
    # (la tête du trait de déplacement, glissement continu derrière le stylo).
    camera_follow_mode: str = "days"
    # En fin d'animation, la caméra revient au cadrage de départ (centre et
    # zoom) : la dernière image ne dépend plus de la position des dernières
    # caches. Sans effet quand le suivi est désactivé.
    camera_return_home: bool = True
    # Un jour dont les caches tiennent dans le cadrage de départ y ramène la
    # caméra, au lieu de la centrer sur elles (suivi par jour uniquement).
    camera_prefer_home: bool = False
    # Miroir persisté de la durée du flash : le réglage appartient au thème
    # (FlashOptions.duration), cette clé reste la valeur de repli au démarrage
    # quand aucun thème ne s'applique, et pour les anciens thèmes sans durée.
    flash_duration_ms: int = 1000
    # Durée maximale du tracé d'une étape du trajet (même logique que la durée
    # du flash) ; raccourcie à l'exécution quand les jours défilent plus vite.
    trail_duration_ms: int = 800
    # Plage par défaut étendue aux événements des couches annexes affichées
    # (points DNF, étapes des caches posées) : sans elle, un événement hors
    # des dates de trouvailles n'est jamais joué. Page principale uniquement.
    extend_side_events: bool = False


def evolution_animation_defaults() -> AnimationPrefs:
    """Rythme par défaut du mode Évolution : une minute pour tout le jeu.

    Un export couvre souvent plus de vingt ans : au rythme du mode principal
    (20 jours/s), l'animation durerait plusieurs minutes. Le suivi de caméra
    n'y a pas de sens (des milliers de caches à la fois) et reste désactivé.
    """
    return AnimationPrefs(
        rhythm_mode="duration",
        days_per_second=150.0,
        total_duration_seconds=60.0,
        camera_follow=False,
        flash_duration_ms=500,
    )


def parcours_animation_defaults() -> AnimationPrefs:
    """Rythme par défaut de la page Parcours : la vitesse naturelle, 10
    quanta de temps écran par seconde (parcours_timeline.mjs). Pas de suivi
    de caméra du mode principal (la page aura le sien)."""
    return AnimationPrefs(
        rhythm_mode="rate",
        days_per_second=10.0,
        total_duration_seconds=60.0,
        camera_follow=False,
        flash_duration_ms=600,
    )


def clean_parcours_title_text(item):
    """Titre personnalisé d'un parcours : chaîne tronquée à
    PARCOURS_TITLE_TEXT_MAX, sans retour à la ligne ; None si ce n'est pas
    une chaîne."""
    if not isinstance(item, str):
        return None
    return " ".join(item.splitlines())[:PARCOURS_TITLE_TEXT_MAX]


def coerce_parcours_playback(value, current: dict | None = None) -> dict:
    """Lecture d'un parcours : patch partiel, valeur inconnue → valeur courante."""
    base = dict(current) if isinstance(current, dict) else dict(PARCOURS_PLAYBACK_DEFAULTS)
    choices = {
        "pace": PARCOURS_PACES,
        "hours": PARCOURS_HOURS_DISPLAYS,
        "camera": PARCOURS_CAMERA_MODES,
        "framing": PARCOURS_FRAMINGS,
        "head": PARCOURS_HEAD_STYLES,
        "title": PARCOURS_TITLE_SOURCES,
    }
    flags = ("day_cards", "estimated_dashed")
    texts = {"title_text": clean_parcours_title_text}

    def clean(key, item):
        if key in texts:
            return texts[key](item)
        if key in choices:
            return item if item in choices[key] else None
        return item if isinstance(item, bool) else None

    out = {}
    for key, default in PARCOURS_PLAYBACK_DEFAULTS.items():
        kept = clean(key, base.get(key))
        out[key] = default if kept is None else kept
    if isinstance(value, dict):
        for key in (*choices, *flags, *texts):
            if key in value:
                kept = clean(key, value[key])
                if kept is not None:
                    out[key] = kept
    return out


_PHOTO_DISPLAY_CHOICES = {
    "layout": PARCOURS_PHOTO_LAYOUTS,
    "side": PARCOURS_PHOTO_SIDES,
    "anchor": PARCOURS_PHOTO_ANCHORS,
    "strip_edge": PARCOURS_PHOTO_STRIP_EDGES,
    "frame": PARCOURS_PHOTO_FRAMES,
    "effect": PARCOURS_PHOTO_EFFECTS,
    "overflow": PARCOURS_PHOTO_OVERFLOWS,
    "pin_shape": PARCOURS_PHOTO_PIN_SHAPES,
}
_PHOTO_DISPLAY_FLAGS = ("leader", "strip_reset", "strip_all", "stack", "pin", "tilt", "ken_burns", "en_route", "pano_pan",
                        "day_recap", "pin_group", "flash")
_PHOTO_DISPLAY_NUMBERS = {
    "size": (PARCOURS_PHOTO_SIZE_RANGE, int),
    "pin_size": (PARCOURS_PHOTO_PIN_SIZE_RANGE, int),
    "duration": (PARCOURS_PHOTO_DURATION_RANGE, lambda v: round(float(v), 1)),
    "max_per_stop": (PARCOURS_PHOTO_MAX_PER_STOP_RANGE, int),
}


def clean_parcours_photo_display_value(key, item):
    """Valeur validée d'une clé de l'affichage des photos, ou None si elle ne
    convient pas (clé inconnue comprise). Nombres bornés, durée arrondie au
    dixième."""
    if key in _PHOTO_DISPLAY_CHOICES:
        return item if item in _PHOTO_DISPLAY_CHOICES[key] else None
    if key in _PHOTO_DISPLAY_FLAGS:
        return item if isinstance(item, bool) else None
    if key in _PHOTO_DISPLAY_NUMBERS:
        (low, high), cast = _PHOTO_DISPLAY_NUMBERS[key]
        if isinstance(item, bool) or not isinstance(item, (int, float)) or item != item:
            return None
        return cast(min(high, max(low, item)))
    if key == "caption":
        if not isinstance(item, str):
            return None
        text = " ".join(item.split())
        return text if len(text) <= PARCOURS_PHOTO_CAPTION_MAX else None
    return None


def coerce_parcours_photo_display(value, current: dict | None = None) -> dict:
    """Affichage des photos d'un parcours : patch partiel, valeur invalide →
    valeur courante (sinon défaut). Nombres bornés, durée arrondie au
    dixième."""
    clean = clean_parcours_photo_display_value
    base = current if isinstance(current, dict) else {}
    out = {}
    for key, default in PARCOURS_PHOTO_DISPLAY_DEFAULTS.items():
        kept = clean(key, base.get(key)) if key in base else None
        out[key] = default if kept is None else kept
    if isinstance(value, dict):
        for key in PARCOURS_PHOTO_DISPLAY_DEFAULTS:
            if key in value:
                item = clean(key, value[key])
                if item is not None:
                    out[key] = item
    return out


def coerce_parcours_routing(value, current: dict | None = None) -> dict:
    """Itinéraires d'un parcours : patch partiel, valeur invalide → valeur
    courante. Adresses : http(s) seulement ; clé : texte court."""
    base = dict(PARCOURS_ROUTING_DEFAULTS)
    if isinstance(current, dict):
        base.update({k: v for k, v in current.items() if k in base})
    out = dict(base)
    if not isinstance(out.get("enabled"), bool):
        out["enabled"] = False
    if out.get("provider") not in PARCOURS_ROUTING_PROVIDERS:
        out["provider"] = PARCOURS_ROUTING_DEFAULTS["provider"]
    if out.get("foot_profile") not in PARCOURS_ROUTING_FOOT_PROFILES:
        out["foot_profile"] = PARCOURS_ROUTING_DEFAULTS["foot_profile"]
    if isinstance(value, dict):
        if isinstance(value.get("enabled"), bool):
            out["enabled"] = value["enabled"]
        if value.get("provider") in PARCOURS_ROUTING_PROVIDERS:
            out["provider"] = value["provider"]
        if value.get("foot_profile") in PARCOURS_ROUTING_FOOT_PROFILES:
            out["foot_profile"] = value["foot_profile"]
        for key in ("fossgis_url", "ors_url"):
            if key in value:
                url = value[key].strip() if isinstance(value[key], str) else ""
                out[key] = url if url.startswith(("http://", "https://")) and len(url) <= 300 \
                    else PARCOURS_ROUTING_DEFAULTS[key]
        if isinstance(value.get("ors_key"), str) and len(value["ors_key"]) <= 200:
            out["ors_key"] = value["ors_key"].strip()
    # Une adresse retirée par le fournisseur (venue du fichier ou du patch)
    # repasse au défaut : settings.json garde l'adresse du premier
    # enregistrement, l'utilisateur ne la voit pas dans l'interface.
    for key, retired in PARCOURS_ROUTING_RETIRED_URLS.items():
        if str(out.get(key) or "").rstrip("/").lower() in retired:
            out[key] = PARCOURS_ROUTING_DEFAULTS[key]
    return out


def poses_animation_defaults() -> AnimationPrefs:
    """Rythme par défaut de Mes poses : une minute pour toute la vie des
    caches (souvent une dizaine d'années), sans suivi de caméra."""
    return AnimationPrefs(
        rhythm_mode="duration",
        days_per_second=40.0,
        total_duration_seconds=60.0,
        camera_follow=False,
        flash_duration_ms=800,
    )


@dataclass
class DisappearFlashOptions:
    """Flash de disparition d'une cache (mode Évolution, à son archivage)."""
    mode: str = "implode"  # "none", "implode", "target", "circle", "star", "sparkle", "square", "triangle", "diamond"
    size: int = 30  # en px
    # Gris plutôt que rouge : le rouge est déjà la couleur des events.
    color: str = "#9E9E9E"
    color_type: str = "fix"  # "gc", "none", "fix"
    # Contour des formes qui en ont un (étoile, scintillement, carré, ...) :
    # "auto" garde la couleur historique du mode (noir, blanc pour le
    # scintillement).
    border_color: str = "#000000"
    border_color_type: str = "auto"  # "auto", "gc", "none", "fix"


@dataclass
class DnfFlashOptions:
    """Flash d'apparition d'un point DNF (docs/logs-geocaching.md). « same »
    (défaut) rejoue le flash des trouvailles ; sinon, un flash propre."""
    mode: str = "same"  # "same", "none", ou une forme de DNF_FLASH_MODES
    size: int = 30  # en px
    # Bleu de l'icône DNF de geocaching.com.
    color: str = "#2992D2"
    color_type: str = "fix"  # "gc", "none", "fix"
    border_color: str = "#000000"
    border_color_type: str = "auto"  # "auto", "gc", "none", "fix"


@dataclass
class DnfFoundFlashOptions:
    """Célébration d'un DNF enfin trouvé : flash joué quand la trouvaille
    remplace le point DNF. Facultatif : désactivé par défaut."""
    mode: str = "none"  # "none", "fireworks" ou une forme de DNF_FOUND_FLASH_MODES
    size: int = 40  # en px
    color: str = "#FFC107"
    color_type: str = "fix"  # "gc", "none", "fix"
    border_color: str = "#000000"
    border_color_type: str = "auto"  # "auto", "gc", "none", "fix"


@dataclass
class FlashOptions:
    mode: str = "circle"  # "none", "circle", "impulse", "implode", "echo", "target", "star", "sparkle", "square", "triangle", "diamond"
    # Durée (ms) : caractère du flash autant que sa forme — un flash sec de
    # 300 ms et un halo lent de 2 s sont deux styles différents.
    duration: int = 1000
    size: int = 50  # en px
    color: str = "#FF00FF"
    color_type: str = "fix"  # "gc", "none", "fix"
    # Contour des formes qui en ont un : "auto" garde la couleur historique du
    # mode ; en petit taille de scintillement, seul le contour reste visible.
    border_color: str = "#000000"
    border_color_type: str = "auto"  # "auto", "gc", "none", "fix"
    disappear: DisappearFlashOptions = field(default_factory=DisappearFlashOptions)
    dnf: DnfFlashOptions = field(default_factory=DnfFlashOptions)
    dnf_found: DnfFoundFlashOptions = field(default_factory=DnfFoundFlashOptions)
    # Page Mes poses : un flash par type d'événement (publication, trouvaille,
    # favori, désactivation, archivage…). Table, défauts et validation dans
    # event_flash.py ; sans effet sur les autres pages.
    events: dict = field(default_factory=event_flash_defaults)
    # Carte principale : un flash par étape du poseur sur ses caches (pose,
    # maintenance, désactivation, réactivation, archivage) ; event_flash.py.
    owner: dict = field(default_factory=owner_flash_defaults)


@dataclass
class ZoneLayerOptions:
    """Couche de zones colorées (onglet Zones, docs/carte-zones.md) : son
    apparence. L'affichage on/off est une préférence globale (zones_display).

    Mêmes valeurs par défaut que ZONE_LAYER_DEFAULTS
    (static/js/zone_layer_model.mjs) et le bloc `zones` de
    static/json/defaultValues.json.
    """
    level: str = "subregion"   # "country", "region", "subregion", "grid"
    measure: str = "count"     # "count", "distinct_types", "dt_coverage", "dt_missing", "first_day", "found_share"
    scale: str = "quantile"    # "quantile", "linear", "log"
    classes: int = 5
    color: str = "#1E6FD9"     # teinte la plus forte ; les classes vont du clair à elle
    opacity: int = 60          # en %
    outline: bool = True       # frontières des zones
    glow: bool = True          # éclat d'une zone qui change de classe
    legend: bool = True
    legend_position: str = "bottom-left"
    grid_size: int = 25        # km entre deux centres de cases (niveau « grid »)
    # Mesure « found_share » (part des caches d'un jeu Évolution trouvées) :
    # jeu croisé sur la carte « Mes Géocaches » (0 = aucun ; la page
    # Évolution croise toujours le jeu ouvert) et base du pourcentage.
    share_dataset: int = 0
    share_base: str = "active"  # "active" (actives à la date) ou "all"
    # Densité (valeur par km², affichée pour 1 000 km²) : seulement pour
    # les mesures qui se comptent ("count", "distinct_types").
    per_km2: bool = False
    # Comparaison à une date ("AAAA-MM-JJ", "" = état du jour) : la couleur
    # montre alors le gain ou la perte depuis cette date.
    compare_date: str = ""
    # « Zones seules » : masque points, trajet et flashs pour lire la carte
    # colorée seule.
    solo: bool = False
    # Valeur de chaque zone écrite sur la carte (et dans la vidéo).
    labels: bool = False


@dataclass
class TrailOptions:
    """Traits de déplacement : le trajet du géocacheur d'une étape à l'autre.

    Mêmes valeurs par défaut que TRAIL_DEFAULTS (static/js/travel_trail.mjs) et
    le bloc `trail` de static/json/defaultValues.json. La durée du tracé n'en
    fait pas partie : c'est un réglage temporel (AnimationPrefs).
    """
    enabled: bool = False
    routing: str = "clusters"  # "day", "clusters", "all"
    cluster_km: float = 2.0  # rayon de regroupement des caches d'un jour
    jump_km: int = 150  # au-delà, le segment est un « grand saut »
    jump_style: str = "arc"  # "arc", "dashed", "straight", "hidden"
    curve: str = "straight"  # "straight", "smooth"
    color: str = "#00B8D4"
    width: int = 3  # en px
    opacity: int = 85  # en %
    line_style: str = "solid"  # "solid", "dashed", "dotted"
    effect: str = "none"  # "none", "glow"
    head: str = "dot"  # "none", "dot", "pulse"
    persist_days: int = 30  # 0 = tout le parcours reste affiché


@dataclass
class PointStyle:
    size: int = 8
    color: str = "#ff5722"
    shape: str = "circle"
    halo: bool = False
    border_color: str = "#000000"
    border_size: int = 0
    fill_color_type: str = "fix"  # "gc", "none", "fix"
    border_color_type: str = "fix"  # "gc", "none", "fix"
    mode: str = "vectoriel"  # "icone", "vectoriel"
    icon_set: str = "geocaching"
    icon_size: int = 24
    appear_animation: bool = False  # apparition animée (agrandissement + rebond)
    # Fenêtre de persistance des points récents, en jours (0 = désactivée) :
    # les caches des derniers jours restent plus claires et un peu plus grosses.
    recent_glow_days: int = 0
    # Caches posées par le joueur (carte principale) : forme propre en
    # vectoriel (« same » = celle des trouvailles) et contour — bordure de la
    # forme en vectoriel, anneau autour de l'icône en mode icônes. Une
    # épaisseur nulle retire le contour.
    owner_shape: str = "star"  # OWNER_POINT_SHAPES
    owner_border_color: str = "#ffc107"
    owner_border_width: int = 2  # px, OWNER_BORDER_WIDTH_RANGE
    # Points DNF (carte principale) : forme, couleur de point et contour
    # propres en vectoriel (« same » = forme des trouvailles ; une épaisseur
    # nulle retire le contour — bordure de la forme en vectoriel, anneau
    # autour de l'icône en mode icônes). « dnf_icon » choisit l'icône du
    # mode icônes : « dnf » = celle des échecs, « type » = celle du type de
    # cache (marquée de l'anneau).
    dnf_shape: str = "circle"  # DNF_POINT_SHAPES
    dnf_color: str = "#000000"
    dnf_border_color: str = "#ffffff"
    dnf_border_width: int = 2  # px, DNF_BORDER_WIDTH_RANGE
    dnf_icon: str = "dnf"  # DNF_ICON_MODES
    # Page Mes poses : animation des points (taille selon la popularité,
    # lueur d'activité, fraîcheur, flash de palier, pulsation des désactivées,
    # style des archivées). Défauts, préréglages et validation dans
    # poses_effects.py ; sans effet sur les autres pages.
    poses_effects: dict = field(default_factory=poses_effects_defaults)
    # Page Mes poses : pseudos des visiteurs qui flottent près des caches à
    # chaque log reçu (quels logs, densité, mouvement, texte). Défauts,
    # styles prêts à l'emploi et validation dans poses_names.py ; désactivé
    # par défaut.
    poses_names: dict = field(default_factory=poses_names_defaults)
    # Page Parcours : pastilles du plan (taille, numéros, couleurs par
    # nature), ligne du plan et trait de la lecture. Défauts et validation
    # dans parcours_style.py ; sans effet sur les autres pages.
    parcours_style: dict = field(default_factory=parcours_style_defaults)
    # Page Parcours : fiche des caches (nom, D/T, propriétaire, PF) à côté
    # de l'étape ou dans un cartouche, et son design. Défauts et validation
    # dans parcours_info.py ; coupée par défaut.
    parcours_info: dict = field(default_factory=parcours_info_defaults)
    # Page Parcours : contenu et apparence des cartons de la lecture
    # (ouverture, journées, fin). Défauts et validation dans
    # parcours_cards.py ; par défaut, couleurs de la fiche des caches.
    parcours_cards: dict = field(default_factory=parcours_cards_defaults)


@dataclass
class InfosTitle:
    display: bool = True
    text: str = "My Geocaching Map"


@dataclass
class InfosOptions:
    title: InfosTitle = field(default_factory=InfosTitle)
    number_of_caches: bool = True
    current_date: bool = True
    # Légende des points hors trouvailles (DNF, caches posées) — masquée
    # par défaut.
    legend: bool = False
    title_css: str = ""
    infos_css: str = ""


@dataclass
class MapProfile:
    """Un thème : réglages VISUELS uniquement.

    Ni le rythme/timing (animation), ni le centre et le zoom de la carte n'y
    figurent : les anciens fichiers contenant ces blocs restent lisibles (les
    clés inconnues sont ignorées par coerce_profile) mais elles ne sont plus
    écrites ni appliquées. La durée du flash y figure en revanche : elle fait
    partie du caractère du flash autant que sa forme (FlashOptions.duration).
    """
    version: int = COORDINATE_ORDER_VERSION
    name: str = "Default"
    uid: str = field(default_factory=lambda: uuid.uuid4().hex)
    # Page à laquelle le thème appartient (PROFILE_MODES). Jamais modifié par
    # une sauvegarde : on change un thème de mode en le copiant
    # (SettingsManager.copy_profile_to_mode).
    mode: str = PROFILE_MODE_MAIN
    map: MapOptions = field(default_factory=MapOptions)
    points: PointStyle = field(default_factory=PointStyle)
    flash: FlashOptions = field(default_factory=FlashOptions)
    infos: InfosOptions = field(default_factory=InfosOptions)
    trail: TrailOptions = field(default_factory=TrailOptions)
    zones: ZoneLayerOptions = field(default_factory=ZoneLayerOptions)


class InvalidProfileNameError(ValueError):
    """Nom de profil inutilisable (vide une fois réduit au nom de fichier).

    Sous-classe de ValueError pour rester attrapée par le code existant, mais
    distincte pour que l'API réponde 400 (saisie invalide) plutôt que 404/409.
    """


def _to_int(value, default: int) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _to_float(value, default: float) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _clamp_int(value, default: int, minimum: int, maximum: int) -> int:
    return max(minimum, min(maximum, _to_int(value, default)))


def _clamp_float(value, default: float, minimum: float, maximum: float) -> float:
    return max(minimum, min(maximum, _to_float(value, default)))


def _coerce_optional_str(value) -> Optional[str]:
    """Chaîne non vide, ou None. Tout autre type (nombre, objet) vaut None."""
    return value if isinstance(value, str) and value.strip() else None


def _coerce_choice(value, choices: tuple, default: str) -> str:
    return value if value in choices else default


def _coerce_bool(value, default: bool) -> bool:
    """Booléen strict : seuls true/false JSON comptent, tout le reste → `default`.

    `bool("false")` vaut True en Python : une chaîne, un nombre ou une liste ne
    doit jamais basculer une option. Une valeur corrompue retombe au défaut,
    comme une valeur absente.
    """
    return value if isinstance(value, bool) else default


_HEX_COLOR_RE = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")


def _coerce_hex_color(value, default: str) -> str:
    # Les sélecteurs de couleur produisent du « #rrggbb », et hexToRgb()
    # (static/js/utils.js) ne sait lire que cette forme : une autre valeur
    # donnerait une couleur NaN, voire une exception sur un non-texte.
    return value if isinstance(value, str) and _HEX_COLOR_RE.match(value) else default


def _expand_hex_color(value):
    """« #abc » -> « #aabbcc » ; le sélecteur couleur HTML n'accepte que la forme longue."""
    if isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{3}", value):
        return "#" + "".join(c * 2 for c in value[1:])
    return value


# Valeurs admises dans un thème. Miroir des contrôles de l'onglet Style
# (templates/menu_points.html, menu_flash.html, menu_style.html) et des fonds
# enregistrés par static/js/basemaps.js : un thème importé ou édité à la main
# ne doit pas pouvoir porter une valeur que l'interface ne sait ni afficher ni
# rendre. Hors de ces listes ou bornes, la valeur précédente est conservée.
TILE_PROVIDERS = (
    "OSM", "watercolor", "stamenToner", "stamenTerrain", "stadiaOutdoors", "vectorMap", "planIGN",
)
TONER_VARIANTS = ("light", "dark")
POINT_MODES = ("vectoriel", "icone")
POINT_SHAPES = ("circle", "triangle")
# Forme des caches posées (vectoriel) : « same » reprend celle des trouvailles.
OWNER_POINT_SHAPES = ("star", "square", "diamond", "triangle", "circle", "same")
OWNER_BORDER_WIDTH_RANGE = (0, 6)
# Points DNF : mêmes formes que les caches posées ; l'icône est celle des
# échecs (« dnf », défaut) ou du type de cache (« type »).
DNF_POINT_SHAPES = OWNER_POINT_SHAPES
DNF_BORDER_WIDTH_RANGE = (0, 6)
DNF_ICON_MODES = ("dnf", "type")
ICON_SETS = ("geocaching", "smiley")  # ICON_SETS de static/js/ui.js
COLOR_TYPES = ("gc", "none", "fix")
# Couleur du contour des formes de flash : « auto » garde le contour historique
# du mode (noir, blanc pour le scintillement), les autres valeurs sont celles
# de COLOR_TYPES.
FLASH_BORDER_TYPES = ("auto", "gc", "none", "fix")
FLASH_MODES = ("none", "circle", "impulse", "implode", "echo", "target", "star", "sparkle", "square", "triangle", "diamond")
# Flash de disparition (mode Évolution) : seuls les mouvements convergents ont
# du sens pour une cache qui s'éteint — ni la vague « impulse » ni l'écho,
# qui s'étendent depuis le point.
DISAPPEAR_FLASH_MODES = ("none", "implode", "target", "circle", "star", "sparkle", "square", "triangle", "diamond")
# Flash propre des points DNF : les formes du flash d'apparition, sauf la vague
# « impulse » (décalage par position, sans objet pour un point isolé) ;
# « same » reprend le flash des trouvailles.
DNF_FLASH_MODES = ("same", "none", "circle", "implode", "echo", "target", "star", "sparkle", "square", "triangle", "diamond")
# Célébration d'un DNF trouvé : le feu d'artifice, propre à ce flash, puis les
# formes du flash d'apparition (hors vague « impulse »).
DNF_FOUND_FLASH_MODES = ("none", "fireworks", "sparkle", "star", "echo", "circle", "target", "implode", "square", "triangle", "diamond")
POINT_SIZE_RANGE = (1, 10)
BORDER_SIZE_RANGE = (0, 10)
ICON_SIZE_RANGE = (12, 40)
FLASH_SIZE_RANGE = (5, 200)
# Durée du flash (ms) : même plage que le champ inputTimeFlash.
FLASH_DURATION_RANGE = (100, 10000)
STROKE_WIDTH_RANGE = (0.0, 5.0)
# Opacité des calques de relief IGN (curseurs de l'onglet Style › Cartes).
IGN_OVERLAY_OPACITY_RANGE = (0.1, 1.0)
RECENT_GLOW_DAYS_RANGE = (0, 365)
# Traits de déplacement : miroir de static/js/travel_trail.mjs (TRAIL_*).
TRAIL_ROUTINGS = ("day", "clusters", "all")
TRAIL_JUMP_STYLES = ("arc", "dashed", "straight", "hidden")
TRAIL_CURVES = ("straight", "smooth")
TRAIL_LINE_STYLES = ("solid", "dashed", "dotted")
TRAIL_EFFECTS = ("none", "glow")
TRAIL_HEADS = ("none", "dot", "pulse")
TRAIL_PERSIST_DAYS = (7, 30, 90, 365, 0)
TRAIL_CLUSTER_KM_RANGE = (0.1, 100.0)
TRAIL_JUMP_KM_RANGE = (10, 5000)
TRAIL_WIDTH_RANGE = (1, 20)
TRAIL_OPACITY_RANGE = (10, 100)
# Couche de zones : miroir de static/js/zone_layer_model.mjs (ZONE_LAYER_*).
ZONE_LAYER_LEVELS = ("country", "region", "subregion", "grid")
ZONE_LAYER_GRID_SIZES = (5, 10, 25, 50, 100)
ZONE_LAYER_MEASURES = ("count", "distinct_types", "dt_coverage", "dt_missing", "first_day", "found_share")
ZONE_LAYER_SHARE_BASES = ("active", "all")
ZONE_LAYER_SCALES = ("quantile", "linear", "log")
ZONE_LAYER_CLASSES_RANGE = (3, 7)
ZONE_LAYER_OPACITY_RANGE = (20, 85)
ZONE_LAYER_LEGEND_POSITIONS = ("bottom-left", "bottom-right", "top-left", "top-right")


THEMES = ("system", "light", "dark")

# Langues de l'application : la source de vérité, reprise par config.py
# (BABEL_SUPPORTED_LOCALES) — ajouter une langue la déclare donc ici, dans
# le sélecteur de l'onglet Préférences et dans translations/.
SUPPORTED_LANGUAGES = ("de", "en", "fr")
DEFAULT_LANGUAGE = "fr"


def coerce_language(value, default: str = DEFAULT_LANGUAGE) -> str:
    """Langue ramenée à celles de l'application ; toute autre valeur → `default`.

    Non négociable à la relecture : `language` part tel quel dans un cookie à
    chaque réponse de /api/settings, et une valeur non textuelle (settings.json
    édité à la main) y faisait échouer `set_cookie` — donc chaque lecture —
    de façon persistante.
    """
    return value if value in SUPPORTED_LANGUAGES else default
RECORDING_MODES = ("mediarecorder", "images")
# Fidélité de couleur de l'encodage final. Miroir de COLOR_FIDELITIES dans
# capture.py (qui fait la conversion en pix_fmt) et static/js/color_fidelity.mjs.
COLOR_FIDELITIES = ("compatible", "fidele")
# Résolutions de sortie du mode images. Miroir de CAPTURE_RESOLUTIONS dans
# static/js/capture_resolution.mjs, qui fait le calcul côté client.
CAPTURE_RESOLUTIONS = ("window", "1080p", "1440p", "2160p")

# Plage de zoom acceptée par la carte, en miroir des attributs min/max de
# #inputMapDefaultZoom et de MAP_ZOOM_LIMITS (static/js/ui.js). Comme pour les
# réglages vidéo, la borne posée dans l'interface ne garantit rien : settings.json
# s'édite à la main et PUT /api/settings accepte le JSON qu'on lui envoie.
MAP_ZOOM_MIN = 0
MAP_ZOOM_MAX = 22

# Plages du centre par défaut, en miroir de la validation faite dans l'interface
# (saveMapCenterSettings, static/js/ui.js).
MAP_LONGITUDE_MAX = 180.0
MAP_LATITUDE_MAX = 90.0

# Modes de cadrage de la carte au chargement des données, en miroir du
# sélecteur #selectMapFraming (templates/menu_options.html) : « fit » ajuste
# la vue sur l'emprise des caches, « custom » applique map_default_center/zoom.
MAP_FRAMINGS = ("fit", "custom")


def coerce_map_framing(value, default: str = "fit") -> str:
    return value if value in MAP_FRAMINGS else default


def coerce_map_zoom(value, default: Optional[int] = None) -> Optional[int]:
    """Zoom ramené dans la plage de la carte ; `default` si la valeur est illisible.

    None reste None : « aucun zoom par défaut » est un choix, pas une absence de
    réglage à combler.
    """
    if value is None:
        return None
    try:
        return max(MAP_ZOOM_MIN, min(MAP_ZOOM_MAX, int(value)))
    except (TypeError, ValueError):
        return default


def coerce_map_center(value, default: Optional[Tuple[float, float]] = None) -> Optional[Tuple[float, float]]:
    """Couple (longitude, latitude) lisible et situé sur le globe, sinon `default`.

    Contrairement au zoom, une valeur hors plage n'est pas ramenée dans les
    bornes : une latitude de 200 ne « voulait » pas dire 90, et ramener une
    longitude de 400 à 180 désignerait un endroit que personne n'a choisi. Le
    client refuse déjà d'enregistrer un tel couple ; ici on conserve ce qui était
    en place plutôt que d'inventer un centre.

    Un couple absent ou de forme inattendue vaut « pas de centre » (None) : c'est
    ainsi que l'interface efface le réglage.
    """
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        return None
    try:
        lon, lat = float(value[0]), float(value[1])
    except (TypeError, ValueError):
        return default
    # Toute comparaison est fausse pour NaN, donc les valeurs non finies sortent
    # ici — et n'atteignent jamais settings.json, où `NaN` produirait un JSON
    # que les analyseurs stricts refusent.
    if not (-MAP_LONGITUDE_MAX <= lon <= MAP_LONGITUDE_MAX):
        return default
    if not (-MAP_LATITUDE_MAX <= lat <= MAP_LATITUDE_MAX):
        return default
    return (lon, lat)


def coerce_theme(value, default: str = "system") -> str:
    return value if value in THEMES else default


DATE_FORMATS = ("auto", "eu", "us")


def coerce_date_format(value, default: str = "auto") -> str:
    return value if value in DATE_FORMATS else default


def coerce_recording_settings(d: dict) -> RecordingSettings:
    """Borne les réglages d'enregistrement aux plages acceptées par l'UI.

    Les mêmes bornes sont appliquées côté client (static/js/recording_settings.mjs) :
    on les répète ici parce qu'un settings.json édité à la main, ou écrit par une
    version antérieure, ne doit pas pouvoir produire un enregistrement impossible.
    """
    r = RecordingSettings()
    if not isinstance(d, dict):
        return r
    mode = d.get("mode", r.mode)
    r.mode = mode if mode in RECORDING_MODES else r.mode
    capture_resolution = d.get("capture_resolution", r.capture_resolution)
    r.capture_resolution = (
        capture_resolution if capture_resolution in CAPTURE_RESOLUTIONS else r.capture_resolution
    )
    color_fidelity = d.get("color_fidelity", r.color_fidelity)
    r.color_fidelity = color_fidelity if color_fidelity in COLOR_FIDELITIES else r.color_fidelity
    r.fps = _clamp_int(d.get("fps"), r.fps, 1, 60)
    if isinstance(d.get("mime_type"), str) and d.get("mime_type"):
        r.mime_type = d["mime_type"]
    r.bitrate_mbps = _clamp_int(d.get("bitrate_mbps"), r.bitrate_mbps, 1, 30)
    r.slowdown_factor = _clamp_int(d.get("slowdown_factor"), r.slowdown_factor, 1, 20)
    r.scale_factor = _clamp_float(d.get("scale_factor"), r.scale_factor, 1.0, 3.0)
    if isinstance(d.get("file_name"), str):
        r.file_name = d["file_name"].strip()[:RECORDING_FILE_NAME_MAX_LENGTH]
    if isinstance(d.get("output_dir"), str):
        r.output_dir = d["output_dir"].strip()
    r.offline_normalization = _coerce_bool(d.get("offline_normalization"), r.offline_normalization)
    r.audio_enabled = _coerce_bool(d.get("audio_enabled"), r.audio_enabled)
    # Part du volume du fichier : au-delà de 1, un morceau calme est relevé
    # (cf. static/js/recording_settings.mjs, AUDIO_VOLUME_MAX).
    r.audio_volume = _clamp_float(d.get("audio_volume"), r.audio_volume, 0.0, AUDIO_VOLUME_MAX)
    r.audio_normalize = _coerce_bool(d.get("audio_normalize"), r.audio_normalize)
    r.audio_trim_silence = _coerce_bool(d.get("audio_trim_silence"), r.audio_trim_silence)
    r.audio_fade_out = _coerce_bool(d.get("audio_fade_out"), r.audio_fade_out)
    # Durées de fondu : mêmes bornes que l'interface (static/js/music_waveform.mjs,
    # FADE_LIMITS) et que capture._safe_fade_out pour le plafond.
    r.audio_fade_out_seconds = _clamp_float(
        d.get("audio_fade_out_seconds"), r.audio_fade_out_seconds, AUDIO_FADE_MIN_SECONDS, AUDIO_FADE_MAX_SECONDS)
    r.audio_keep_ending = _coerce_bool(d.get("audio_keep_ending"), r.audio_keep_ending)
    r.audio_fade_in = _coerce_bool(d.get("audio_fade_in"), r.audio_fade_in)
    r.audio_fade_in_seconds = _clamp_float(
        d.get("audio_fade_in_seconds"), r.audio_fade_in_seconds, AUDIO_FADE_MIN_SECONDS, AUDIO_FADE_MAX_SECONDS)
    r.audio_loop = _coerce_bool(d.get("audio_loop"), r.audio_loop)
    r.audio_loop_crossfade = _coerce_bool(d.get("audio_loop_crossfade"), r.audio_loop_crossfade)
    r.audio_loop_crossfade_seconds = _clamp_float(
        d.get("audio_loop_crossfade_seconds"), r.audio_loop_crossfade_seconds,
        AUDIO_FADE_MIN_SECONDS, AUDIO_FADE_MAX_SECONDS)
    audio_file = d.get("audio_file")
    if isinstance(audio_file, str):
        # Un nom de fichier du dossier audio/, jamais un chemin.
        r.audio_file = secure_filename(os.path.basename(audio_file))[:AUDIO_FILE_NAME_MAX_LENGTH]
    audio_file_name = d.get("audio_file_name")
    if isinstance(audio_file_name, str) and r.audio_file:
        r.audio_file_name = audio_file_name.strip()[:AUDIO_FILE_NAME_MAX_LENGTH]
    # Borne haute large (une journée) : le client le ramène sous la durée
    # réelle de la musique, inconnue ici.
    r.audio_start_seconds = _clamp_float(d.get("audio_start_seconds"), r.audio_start_seconds, 0.0, 86400.0)
    r.audio_end_seconds = _clamp_float(d.get("audio_end_seconds"), r.audio_end_seconds, 0.0, 86400.0)
    r.audio_recent = _coerce_recent_music(d.get("audio_recent"))
    r.audio_playlist = _coerce_playlist(d.get("audio_playlist"))
    r.audio_playlist_crossfade = _coerce_bool(d.get("audio_playlist_crossfade"), r.audio_playlist_crossfade)
    r.audio_playlist_crossfade_seconds = _clamp_float(
        d.get("audio_playlist_crossfade_seconds"), r.audio_playlist_crossfade_seconds,
        AUDIO_FADE_MIN_SECONDS, AUDIO_FADE_MAX_SECONDS)
    return r


AUDIO_RECENT_MAX = 8


def _coerce_playlist(value) -> list:
    """Morceaux d'un enchaînement : [{file, name, duration}] valides (durée
    en secondes, affichée dans la liste), PLAYLIST_MAX au plus. Moins de deux
    morceaux ne font pas un enchaînement : liste vide."""
    tracks = []
    for item in value if isinstance(value, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get("file"), str):
            continue
        file_name = secure_filename(os.path.basename(item["file"]))[:AUDIO_FILE_NAME_MAX_LENGTH]
        if not file_name:
            continue
        name = item.get("name")
        tracks.append({
            "file": file_name,
            "name": name.strip()[:AUDIO_FILE_NAME_MAX_LENGTH] if isinstance(name, str) and name.strip() else file_name,
            "duration": _clamp_float(item.get("duration"), 0.0, 0.0, 86400.0),
        })
        if len(tracks) >= PLAYLIST_MAX:
            break
    return tracks if len(tracks) >= 2 else []


def _coerce_recent_music(value) -> list:
    """Musiques récentes : entrées valides, sans doublon, AUDIO_RECENT_MAX au plus."""
    recent, seen = [], set()
    for item in value if isinstance(value, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get("file"), str):
            continue
        # Un nom de fichier du dossier audio/, jamais un chemin.
        file_name = secure_filename(os.path.basename(item["file"]))[:AUDIO_FILE_NAME_MAX_LENGTH]
        if not file_name or file_name in seen:
            continue
        seen.add(file_name)
        name = item.get("name")
        entry = {
            "file": file_name,
            "name": name.strip()[:AUDIO_FILE_NAME_MAX_LENGTH] if isinstance(name, str) and name.strip() else file_name,
            "start": _clamp_float(item.get("start"), 0.0, 0.0, 86400.0),
            "end": _clamp_float(item.get("end"), 0.0, 0.0, 86400.0),
        }
        playlist = _coerce_playlist(item.get("playlist"))
        if playlist:
            entry["playlist"] = playlist
        recent.append(entry)
        if len(recent) >= AUDIO_RECENT_MAX:
            break
    return recent


ANIMATION_RHYTHM_MODES = ("rate", "duration", "music")


def coerce_animation_settings(d: dict, defaults: Optional[AnimationPrefs] = None) -> AnimationPrefs:
    """Borne les préférences d'animation aux plages acceptées par l'UI.

    Même motif que coerce_recording_settings : settings.json peut être édité à
    la main, les bornes de TIMING_LIMITS (static/js/video_timing.mjs) sont donc
    répétées ici plutôt que faisant confiance au fichier. `defaults` fournit
    les valeurs de repli (celles du mode Évolution pour son propre bloc).
    """
    a = copy.deepcopy(defaults) if defaults is not None else AnimationPrefs()
    if not isinstance(d, dict):
        return a
    mode = d.get("rhythm_mode", a.rhythm_mode)
    a.rhythm_mode = mode if mode in ANIMATION_RHYTHM_MODES else a.rhythm_mode
    a.days_per_second = _clamp_float(d.get("days_per_second"), a.days_per_second, 0.01, 1000.0)
    a.total_duration_seconds = _clamp_float(d.get("total_duration_seconds"), a.total_duration_seconds, 1.0, 21600.0)
    a.extra_end_seconds = _clamp_float(d.get("extra_end_seconds"), a.extra_end_seconds, 0.0, 3600.0)
    a.camera_follow = _coerce_bool(d.get("camera_follow"), a.camera_follow)
    a.camera_dynamism = _clamp_int(d.get("camera_dynamism"), a.camera_dynamism, 1, 4)
    follow_mode = d.get("camera_follow_mode", a.camera_follow_mode)
    a.camera_follow_mode = follow_mode if follow_mode in ("days", "trail") else a.camera_follow_mode
    a.camera_return_home = _coerce_bool(d.get("camera_return_home"), a.camera_return_home)
    a.camera_prefer_home = _coerce_bool(d.get("camera_prefer_home"), a.camera_prefer_home)
    a.flash_duration_ms = _clamp_int(d.get("flash_duration_ms"), a.flash_duration_ms, *FLASH_DURATION_RANGE)
    a.trail_duration_ms = _clamp_int(d.get("trail_duration_ms"), a.trail_duration_ms, 100, 10000)
    a.extend_side_events = _coerce_bool(d.get("extend_side_events"), a.extend_side_events)
    return a


def coerce_evolution_animation(d: dict) -> AnimationPrefs:
    """Rythme du mode Évolution : jamais de suivi de caméra."""
    a = coerce_animation_settings(d, evolution_animation_defaults())
    a.camera_follow = False
    return a


def coerce_poses_animation(d: dict) -> AnimationPrefs:
    """Rythme de Mes poses : jamais de suivi de caméra."""
    a = coerce_animation_settings(d, poses_animation_defaults())
    a.camera_follow = False
    return a


def coerce_parcours_animation(d: dict) -> AnimationPrefs:
    """Rythme de la page Parcours : jamais le suivi de caméra du mode principal."""
    a = coerce_animation_settings(d, parcours_animation_defaults())
    a.camera_follow = False
    return a


POSES_ARCHIVED_DISPLAYS = ("grey", "hide")


def coerce_poses_archived_display(value, fallback: str = "grey") -> str:
    """Sort des caches archivées sur la page Mes poses ; inconnu → repli."""
    return value if value in POSES_ARCHIVED_DISPLAYS else fallback


def coerce_dataset_id(value) -> Optional[int]:
    """Identifiant de base du mode Évolution (entier positif), None sinon."""
    if isinstance(value, bool):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def coerce_undated_archives(value, fallback: str = "hide") -> str:
    """Sort des archivées sans date (mode Évolution) ; inconnu → repli."""
    return value if value in ("hide", "keep", "expire") else fallback


LOCATIONLESS_DISPLAYS = ("hidden", "shown")

# Valeurs du sélecteur de sources du mode Normal (menu_data.html).
DISCOVERY_SOURCES = ("geocaches", "labs", "both")


def coerce_locationless_display(value, fallback: str = "hidden") -> str:
    """Sort des caches sans localisation ; inconnu → repli."""
    return value if value in LOCATIONLESS_DISPLAYS else fallback


def coerce_discovery_sources(value, fallback: str = "geocaches") -> str:
    """Sources affichées en mode Normal ; inconnu → repli."""
    return value if value in DISCOVERY_SOURCES else fallback


def coerce_infos_template(value, fallback: str = '{date} · {actives}') -> str:
    """Modèle de la ligne d'infos (Évolution ou principal) ; non-texte → repli.

    Texte libre : pas de strip (les espaces peuvent être voulus) et la chaîne
    vide est admise (elle masque la ligne). Une seule ligne d'infos : les sauts
    de ligne sont aplanis en espaces. Plafonné à 200 caractères comme le champ
    de saisie (inputInfosTemplate)."""
    if not isinstance(value, str):
        return fallback
    return value.replace('\r\n', ' ').replace('\r', ' ').replace('\n', ' ')[:200]


def coerce_stadia_api_key(value) -> str:
    """Clé API Stadia Maps ; non-texte ou vide → chaîne vide (pas de clé).

    Une clé n'a jamais d'espace significatif : elle est trimée. La chaîne vide
    est admise : elle retire la clé. Plafonnée à 200 caractères, comme les
    autres textes libres (modèles de lignes d'infos)."""
    if not isinstance(value, str):
        return ""
    return value.strip()[:200]


# ---------------------------------------------------------------------------
# Table déclarative des préférences globales
# ---------------------------------------------------------------------------
#
# Chaque champ de AppSettings y est déclaré UNE fois, avec tout ce que les
# quatre consommateurs (relecture du fichier, PUT, GET, réinitialisation) en
# font. Avant son introduction, chaque préférence était recopiée à ces quatre
# endroits (~270 lignes de PUT) et l'oubli de l'un d'eux ne se voyait pas —
# `logs_receive_token` était ainsi effacé par chaque écriture de préférence,
# et la clé openrouteservice détruite à la première réinitialisation. Le test
# test_every_appsettings_field_is_classified impose de déclarer tout champ
# ajouté à AppSettings.
#
# Kinds d'écriture au PUT (`write`) :
#   "coerced" — la clé présente est passée à `coerce(raw, valeur actuelle)` ;
#     c'est le coerceur qui décide du sort d'une valeur invalide (repli sur
#     l'actuelle pour la plupart, effacement pour les types nullable).
#   "bool"    — seul un vrai booléen JSON est pris ; tout autre type laisse
#     l'option en place (bool("false") vaut True en Python).
#   "uid"     — référence de thème : une chaîne remplace, null efface, tout
#     autre type est ignoré (l'enregistrée fait foi).
#   "merge"   — bloc objet : le patch dict est fusionné (niveau 1) dans le bloc
#     actuel puis le tout est re-coercé par `coerce`.
#   None      — interne au serveur, jamais écrit par PUT /api/settings.

WRITE_COERCED = "coerced"
WRITE_BOOL = "bool"
WRITE_UID = "uid"
WRITE_MERGE = "merge"

# Marqueur des champs dont la relecture n'est pas une simple coercition par
# champ : migration de version (ordre des coordonnées), inférence héritée ou
# valeur dérivée d'autres clés. Ils sont traités dans coerce_settings même.
RELOAD_SPECIAL = "special"


@dataclass(frozen=True)
class PrefSpec:
    name: str
    write: Optional[str] = None
    # "coerced" : (brute, repli) -> valeur ; "merge" : (dict fusionné) -> bloc.
    coerce: Optional[Callable] = None
    # (brute, défaut) -> valeur relue ; RELOAD_SPECIAL = dans coerce_settings.
    reload: object = None
    # Clés du bloc exclues de la fusion au PUT (ex. output_dir, écrit par les
    # routes /api/video_folder après vérification — pas un champ de formulaire).
    merge_exclude: frozenset = frozenset()
    exposed: bool = True
    # "reset" | "preserve" | "partial" (préservation fine dans reset_app_settings).
    reset: str = "reset"
    # Sérialisation particulière au GET ; None = conversion standard.
    serialize: Optional[Callable] = None


def _reload_bool_lenient(value, default):
    """Booléen relu : une valeur corrompue retombe au défaut, comme une absente."""
    return value if isinstance(value, bool) else default


def _reload_bool_strict(value, default):
    """Booléen relu : une valeur corrompue COUPE l'option plutôt que le défaut.

    Prudence voulue pour les options dont l'activation envoie des données à un
    tiers ou affiche un contenu masqué par défaut : une corruption de
    settings.json ne doit pas les activer.
    """
    return default if value is None else value is True


def _spec(name, write=None, coerce=None, reload=None, merge_exclude=(),
          exposed=True, reset="reset", serialize=None) -> PrefSpec:
    """Une entrée de la table, avec la relecture déduite du kind quand elle
    n'a rien de particulier (surchargeable via `reload`)."""
    if reload is None:
        if write == WRITE_COERCED or coerce is not None and write is None:
            reload = coerce
        elif write == WRITE_MERGE:
            reload = lambda raw, default: coerce(raw)
        elif write == WRITE_UID:
            reload = lambda raw, default: _coerce_optional_str(raw)
    return PrefSpec(
        name=name, write=write, coerce=coerce, reload=reload,
        merge_exclude=frozenset(merge_exclude), exposed=exposed,
        reset=reset, serialize=serialize)


def _serialize_parcours_routing(value: dict) -> dict:
    # La clé openrouteservice ne quitte jamais le serveur : l'API n'expose que
    # sa présence.
    return {**{k: v for k, v in value.items() if k != "ors_key"},
            "ors_key_set": bool(value.get("ors_key"))}


PREF_SPECS = tuple(_spec(**entry) for entry in (
    # --- Général ---
    dict(name="version", reload=RELOAD_SPECIAL),  # migration, dans coerce_settings
    dict(name="language", write=WRITE_COERCED, coerce=coerce_language),
    dict(name="check_updates", write=WRITE_BOOL, reload=_reload_bool_lenient),
    dict(name="last_update_check", reload=lambda raw, d: _coerce_optional_str(raw), exposed=False),
    dict(name="skipped_update_version", write=WRITE_COERCED,
         coerce=lambda raw, cur: _coerce_optional_str(raw)),
    dict(name="latest_known_update_version", reload=lambda raw, d: _coerce_optional_str(raw), exposed=False),
    dict(name="release_notes_seen_version", reload=lambda raw, d: _coerce_optional_str(raw),
         exposed=False, reset="preserve"),
    dict(name="theme", write=WRITE_COERCED, coerce=coerce_theme),
    dict(name="date_format", write=WRITE_COERCED, coerce=coerce_date_format),
    # --- Références de thèmes ---
    dict(name="default_profile_uid", write=WRITE_UID),
    dict(name="last_profile_uid", write=WRITE_UID),
    dict(name="startup_default_profile", write=WRITE_BOOL, reload=_reload_bool_lenient),
    dict(name="evolution_default_profile_uid", write=WRITE_UID),
    dict(name="evolution_last_profile_uid", write=WRITE_UID),
    dict(name="poses_last_profile_uid", write=WRITE_UID),
    dict(name="parcours_last_profile_uid", write=WRITE_UID),
    # --- Carte ---
    dict(name="map_default_center", write=WRITE_COERCED, coerce=coerce_map_center, reload=RELOAD_SPECIAL),
    dict(name="map_default_zoom", write=WRITE_COERCED, coerce=coerce_map_zoom),
    dict(name="map_framing", write=WRITE_COERCED, coerce=coerce_map_framing),
    dict(name="locationless_display", write=WRITE_COERCED, coerce=coerce_locationless_display),
    dict(name="main_discovery_sources", write=WRITE_COERCED, coerce=coerce_discovery_sources),
    # --- Données et affichage ---
    dict(name="labs_auto_fetch_coords", write=WRITE_BOOL, reload=_reload_bool_strict),
    dict(name="dnf_display", write=WRITE_BOOL, reload=_reload_bool_strict),
    dict(name="dnf_in_trail", write=WRITE_BOOL, reload=_reload_bool_strict),
    dict(name="dnf_same_day_display", write=WRITE_BOOL, reload=_reload_bool_strict),
    dict(name="owner_display", write=WRITE_BOOL, reload=_reload_bool_strict),
    dict(name="owner_in_trail", write=WRITE_BOOL, reload=_reload_bool_strict),
    dict(name="zones_display", write=WRITE_BOOL, reload=_reload_bool_strict),
    dict(name="evolution_zones_display", write=WRITE_BOOL, reload=_reload_bool_strict),
    # --- Identifiants de l'installation (jamais écrits par PUT) ---
    dict(name="labs_receive_token", reload=lambda raw, d: str(raw) if raw else "", reset="preserve"),
    dict(name="logs_receive_token", reload=lambda raw, d: str(raw) if raw else "",
         exposed=False, reset="preserve"),
    dict(name="stadia_api_key", write=WRITE_COERCED,
         coerce=lambda raw, cur: coerce_stadia_api_key(raw), reset="preserve"),
    dict(name="logs_collect_full_once", reload=lambda raw, d: raw is True, exposed=False),
    dict(name="logs_collect_scope", reload=lambda raw, d: raw if raw in ("all", "dnf", "owned") else "all",
         exposed=False),
    # --- Enregistrement vidéo ---
    dict(name="recording", write=WRITE_MERGE, coerce=coerce_recording_settings,
         merge_exclude=("output_dir",), reset="partial"),
    # Drapeau dérivé (« des réglages ont été écrits ») : relecture spéciale,
    # écriture déclenchée par le patch de `recording`, pas par le client.
    dict(name="recording_configured", reload=RELOAD_SPECIAL),
    # --- Animation et lignes d'infos ---
    dict(name="animation", write=WRITE_MERGE, coerce=coerce_animation_settings),
    dict(name="evolution_animation", write=WRITE_MERGE, coerce=coerce_evolution_animation),
    dict(name="evolution_dataset_id", write=WRITE_COERCED,
         coerce=lambda raw, cur: coerce_dataset_id(raw)),
    dict(name="evolution_infos_template", write=WRITE_COERCED, coerce=coerce_infos_template),
    dict(name="infos_template", write=WRITE_COERCED, coerce=coerce_infos_template),
    dict(name="stats", write=WRITE_COERCED, coerce=coerce_stats_settings, reset="preserve"),
    dict(name="images", write=WRITE_COERCED, coerce=coerce_images_settings, reset="preserve"),
    dict(name="evolution_undated_archives", write=WRITE_COERCED, coerce=coerce_undated_archives),
    dict(name="poses_animation", write=WRITE_MERGE, coerce=coerce_poses_animation),
    dict(name="poses_infos_template", write=WRITE_COERCED, coerce=coerce_infos_template),
    dict(name="poses_archived_display", write=WRITE_COERCED, coerce=coerce_poses_archived_display),
    dict(name="poses_names_privacy", write=WRITE_COERCED, coerce=coerce_names_privacy, reset="preserve"),
    dict(name="parcours_animation", write=WRITE_MERGE, coerce=coerce_parcours_animation),
    dict(name="parcours_infos_template", write=WRITE_COERCED, coerce=coerce_infos_template),
    dict(name="parcours_playback", write=WRITE_COERCED, coerce=coerce_parcours_playback),
    dict(name="parcours_routing", write=WRITE_COERCED, coerce=coerce_parcours_routing,
         reset="partial", serialize=_serialize_parcours_routing),
    dict(name="parcours_photo_display", write=WRITE_COERCED, coerce=coerce_parcours_photo_display),
    # --- Flags internes de migration ---
    dict(name="examples_seeded", reload=lambda raw, d: bool(raw), exposed=False, reset="preserve"),
    dict(name="examples_version", reload=lambda raw, d: _to_int(raw, 0), exposed=False, reset="preserve"),
))

PREF_SPECS_BY_NAME = {spec.name: spec for spec in PREF_SPECS}


def exposed_pref_value(value):
    """Sérialisation standard d'une préférence vers le JSON du GET."""
    if is_dataclass(value) and not isinstance(value, type):
        return asdict(value)
    if isinstance(value, dict):
        return dict(value)
    if isinstance(value, (list, tuple)):
        return list(value)
    return value


def coerce_settings(d: dict) -> AppSettings:
    s = AppSettings()
    if isinstance(d, dict):
        try:
            source_version = int(float(d.get("version", 1)))
        except (TypeError, ValueError):
            source_version = 1

        # Relecture déclarative : chaque champ passe par le coerceur de sa
        # entrée de table (le repli est le défaut du champ — il n'y a rien
        # d'autre à préserver à la relecture). Les entrées RELOAD_SPECIAL sont
        # traitées plus bas : leur valeur dépend d'autres clés ou de la
        # version du fichier.
        defaults = AppSettings()
        for spec in PREF_SPECS:
            if spec.reload is RELOAD_SPECIAL:
                continue
            setattr(s, spec.name, spec.reload(d.get(spec.name), getattr(defaults, spec.name)))

        # Un settings.json antérieur à la migration n'a pas de bloc `recording` :
        # il compte comme « jamais configuré ».
        s.recording_configured = bool(d.get("recording_configured", "recording" in d))

        raw_center = d.get("map_default_center")
        if isinstance(raw_center, (list, tuple)) and len(raw_center) == 2:
            # Les versions 1 stockaient [latitude, longitude]. La conversion en
            # mémoire rend les anciennes préférences compatibles sans ambiguïté
            # pour tout le reste de l'application. Elle précède le contrôle des
            # plages, sinon une longitude légitime de 150 serait jugée comme une
            # latitude hors bornes.
            ordered = tuple(raw_center)[::-1] if source_version < 2 else tuple(raw_center)
            s.map_default_center = coerce_map_center(ordered)

        if "map_framing" not in d and (s.map_default_center is not None or s.map_default_zoom is not None):
            # Réglage écrit avant l'apparition du mode : un centre ou un zoom
            # déjà choisi vaut « custom », sinon le nouveau défaut « fit »
            # écraserait le cadrage réglé à la main.
            s.map_framing = "custom"

        s.version = max(source_version, COORDINATE_ORDER_VERSION)
    return s


def coerce_profile(d: dict, base: Optional[MapProfile] = None) -> MapProfile:
    """Construit un thème valide à partir d'un dict (fichier, import, PUT).

    Les valeurs absentes, illisibles ou hors des listes/bornes admises sont
    reprises de `base` (le thème existant lors d'une sauvegarde), à défaut des
    valeurs par défaut de MapProfile.
    """
    p = copy.deepcopy(base) if base is not None else MapProfile()
    if isinstance(d, dict):
        p.name = d.get("name", p.name)
        try:
            source_version = int(float(d.get("version", 1)))
        except (TypeError, ValueError):
            source_version = 1
        p.version = max(source_version, COORDINATE_ORDER_VERSION)
        p.uid = d.get("uid", p.uid)
        p.mode = _coerce_choice(d.get("mode"), PROFILE_MODES, p.mode)

        # Options de carte. `default_center` et `default_zoom`, présents dans
        # les anciens fichiers, ne sont plus lus : le centre et le zoom sont un
        # état de vue / une préférence globale, pas un réglage de thème.
        m = d.get("map", {}) if isinstance(d.get("map", {}), dict) else {}

        # Options vectorielles
        raw_vm = m.get("vector_options") or {}
        vm = raw_vm if isinstance(raw_vm, dict) else {}
        pvm = p.map.vector_options
        vector_options = VectorMapOptions(
            stroke_color=_coerce_hex_color(vm.get("stroke_color"), pvm.stroke_color),
            fill_color=_coerce_hex_color(vm.get("fill_color"), pvm.fill_color),
            background_color=_coerce_hex_color(vm.get("background_color"), pvm.background_color),
            stroke_width=_clamp_float(vm.get("stroke_width"), pvm.stroke_width, *STROKE_WIDTH_RANGE),
        )

        # Options Toner
        raw_tm = m.get("toner_options") or {}
        tm = raw_tm if isinstance(raw_tm, dict) else {}
        toner_options = TonerMapOptions(
            variant=_coerce_choice(tm.get("variant"), TONER_VARIANTS, p.map.toner_options.variant),
        )

        # Relief IGN : absent des thèmes antérieurs → coupé (défauts).
        raw_ign = m.get("ign_overlays") or {}
        ign = raw_ign if isinstance(raw_ign, dict) else {}
        pign = IgnOverlayOptions()
        ign_overlays = IgnOverlayOptions(
            hillshade=ign.get("hillshade") if isinstance(ign.get("hillshade"), bool) else pign.hillshade,
            hillshade_opacity=_clamp_float(ign.get("hillshade_opacity"), pign.hillshade_opacity, *IGN_OVERLAY_OPACITY_RANGE),
            contours=ign.get("contours") if isinstance(ign.get("contours"), bool) else pign.contours,
            contours_opacity=_clamp_float(ign.get("contours_opacity"), pign.contours_opacity, *IGN_OVERLAY_OPACITY_RANGE),
        )

        p.map = MapOptions(
            tile_provider=_coerce_choice(m.get("tile_provider"), TILE_PROVIDERS, p.map.tile_provider),
            vector_options=vector_options,
            toner_options=toner_options,
            ign_overlays=ign_overlays,
        )

        # Le bloc `animation` des anciens fichiers (speed, camera_follow…) est
        # volontairement ignoré : le timing est une préférence globale
        # (AppSettings.animation), jamais un attribut de thème. Aucune migration
        # automatique vers les préférences : deux anciens thèmes pouvaient
        # contenir des vitesses différentes, choisir au hasard serait faux.

        # Options des points
        pt = d.get("points", {}) if isinstance(d.get("points", {}), dict) else {}
        pp = p.points
        p.points = PointStyle(
            size=_clamp_int(pt.get("size"), pp.size, *POINT_SIZE_RANGE),
            color=_coerce_hex_color(pt.get("color"), pp.color),
            shape=_coerce_choice(pt.get("shape"), POINT_SHAPES, pp.shape),
            halo=bool(pt.get("halo", pp.halo)),
            border_color=_coerce_hex_color(pt.get("border_color"), pp.border_color),
            border_size=_clamp_int(pt.get("border_size"), pp.border_size, *BORDER_SIZE_RANGE),
            fill_color_type=_coerce_choice(pt.get("fill_color_type"), COLOR_TYPES, pp.fill_color_type),
            border_color_type=_coerce_choice(pt.get("border_color_type"), COLOR_TYPES, pp.border_color_type),
            mode=_coerce_choice(pt.get("mode"), POINT_MODES, pp.mode),
            icon_set=_coerce_choice(pt.get("icon_set"), ICON_SETS, pp.icon_set),
            icon_size=_clamp_int(pt.get("icon_size"), pp.icon_size, *ICON_SIZE_RANGE),
            appear_animation=bool(pt.get("appear_animation", pp.appear_animation)),
            recent_glow_days=_clamp_int(pt.get("recent_glow_days"), pp.recent_glow_days, *RECENT_GLOW_DAYS_RANGE),
            owner_shape=_coerce_choice(pt.get("owner_shape"), OWNER_POINT_SHAPES, pp.owner_shape),
            owner_border_color=_coerce_hex_color(pt.get("owner_border_color"), pp.owner_border_color),
            owner_border_width=_clamp_int(pt.get("owner_border_width"), pp.owner_border_width,
                                          *OWNER_BORDER_WIDTH_RANGE),
            dnf_shape=_coerce_choice(pt.get("dnf_shape"), DNF_POINT_SHAPES, pp.dnf_shape),
            dnf_color=_coerce_hex_color(pt.get("dnf_color"), pp.dnf_color),
            dnf_border_color=_coerce_hex_color(pt.get("dnf_border_color"), pp.dnf_border_color),
            dnf_border_width=_clamp_int(pt.get("dnf_border_width"), pp.dnf_border_width,
                                        *DNF_BORDER_WIDTH_RANGE),
            dnf_icon=_coerce_choice(pt.get("dnf_icon"), DNF_ICON_MODES, pp.dnf_icon),
            poses_effects=coerce_poses_effects(pt.get("poses_effects"), pp.poses_effects),
            poses_names=coerce_poses_names(pt.get("poses_names"), pp.poses_names),
            parcours_style=coerce_parcours_style(pt.get("parcours_style"), pp.parcours_style),
            parcours_info=coerce_parcours_info(pt.get("parcours_info"), pp.parcours_info),
            parcours_cards=coerce_parcours_cards(pt.get("parcours_cards"), pp.parcours_cards),
        )

        # Options flash
        f = d.get("flash", {}) if isinstance(d.get("flash", {}), dict) else {}
        # Flash de disparition (mode Évolution) : absent des thèmes antérieurs,
        # qui reçoivent alors les valeurs par défaut.
        raw_fd = f.get("disappear") or {}
        fd = raw_fd if isinstance(raw_fd, dict) else {}
        pfd = p.flash.disappear
        # Flash des points DNF : même règle (thèmes antérieurs → défauts).
        raw_fn = f.get("dnf") or {}
        fn = raw_fn if isinstance(raw_fn, dict) else {}
        pfn = p.flash.dnf
        raw_ff = f.get("dnf_found") or {}
        ff = raw_ff if isinstance(raw_ff, dict) else {}
        pff = p.flash.dnf_found
        p.flash = FlashOptions(
            mode=_coerce_choice(f.get("mode"), FLASH_MODES, p.flash.mode),
            # Thèmes antérieurs au déplacement de la durée : repli sur la
            # valeur existante (défaut 1000), bornée comme le champ.
            duration=_clamp_int(f.get("duration"), p.flash.duration, *FLASH_DURATION_RANGE),
            size=_clamp_int(f.get("size"), p.flash.size, *FLASH_SIZE_RANGE),
            color=_coerce_hex_color(f.get("color"), p.flash.color),
            color_type=_coerce_choice(f.get("color_type"), COLOR_TYPES, p.flash.color_type),
            border_color=_coerce_hex_color(f.get("border_color"), p.flash.border_color),
            border_color_type=_coerce_choice(f.get("border_color_type"), FLASH_BORDER_TYPES, p.flash.border_color_type),
            disappear=DisappearFlashOptions(
                mode=_coerce_choice(fd.get("mode"), DISAPPEAR_FLASH_MODES, pfd.mode),
                size=_clamp_int(fd.get("size"), pfd.size, *FLASH_SIZE_RANGE),
                color=_coerce_hex_color(fd.get("color"), pfd.color),
                color_type=_coerce_choice(fd.get("color_type"), COLOR_TYPES, pfd.color_type),
                border_color=_coerce_hex_color(fd.get("border_color"), pfd.border_color),
                border_color_type=_coerce_choice(fd.get("border_color_type"), FLASH_BORDER_TYPES, pfd.border_color_type),
            ),
            dnf=DnfFlashOptions(
                mode=_coerce_choice(fn.get("mode"), DNF_FLASH_MODES, pfn.mode),
                size=_clamp_int(fn.get("size"), pfn.size, *FLASH_SIZE_RANGE),
                color=_coerce_hex_color(fn.get("color"), pfn.color),
                color_type=_coerce_choice(fn.get("color_type"), COLOR_TYPES, pfn.color_type),
                border_color=_coerce_hex_color(fn.get("border_color"), pfn.border_color),
                border_color_type=_coerce_choice(fn.get("border_color_type"), FLASH_BORDER_TYPES, pfn.border_color_type),
            ),
            dnf_found=DnfFoundFlashOptions(
                mode=_coerce_choice(ff.get("mode"), DNF_FOUND_FLASH_MODES, pff.mode),
                size=_clamp_int(ff.get("size"), pff.size, *FLASH_SIZE_RANGE),
                color=_coerce_hex_color(ff.get("color"), pff.color),
                color_type=_coerce_choice(ff.get("color_type"), COLOR_TYPES, pff.color_type),
                border_color=_coerce_hex_color(ff.get("border_color"), pff.border_color),
                border_color_type=_coerce_choice(ff.get("border_color_type"), FLASH_BORDER_TYPES, pff.border_color_type),
            ),
            events=coerce_event_flashes(f.get("events"), p.flash.events),
            owner=coerce_owner_flashes(f.get("owner"), p.flash.owner),
        )

        # Options infos (titre, cases à cocher, CSS)
        i = d.get("infos", {}) if isinstance(d.get("infos", {}), dict) else {}
        t = i.get("title", {}) if isinstance(i.get("title", {}), dict) else {}
        p.infos = InfosOptions(
            title=InfosTitle(
                display=bool(t.get("display", p.infos.title.display)),
                text=coerce_overlay_title(t.get("text", p.infos.title.text), p.infos.title.text),
            ),
            number_of_caches=bool(i.get("number_of_caches", p.infos.number_of_caches)),
            current_date=bool(i.get("current_date", p.infos.current_date)),
            legend=bool(i.get("legend", p.infos.legend)),
            title_css=sanitize_overlay_css(i.get("title_css", p.infos.title_css)),
            infos_css=sanitize_overlay_css(i.get("infos_css", p.infos.infos_css)),
        )

        # Traits de déplacement : absents des thèmes antérieurs, qui reçoivent
        # alors les valeurs par défaut (trait désactivé).
        tr = d.get("trail", {}) if isinstance(d.get("trail", {}), dict) else {}
        pt = p.trail
        # Liste fermée (comme le <select>) ; un booléen n'est pas un nombre de
        # jours, alors que False vaudrait 0, « tout le parcours ».
        raw_persist = tr.get("persist_days", pt.persist_days)
        persist = None if isinstance(raw_persist, bool) else _to_int(raw_persist, None)
        # Un booléen n'est pas une valeur numérique (int(True) vaudrait 1) :
        # rejeté comme côté client (clampNumber), la valeur précédente reste.
        def _tget(key, fallback):
            v = tr.get(key, fallback)
            return fallback if isinstance(v, bool) else v
        p.trail = TrailOptions(
            enabled=tr.get("enabled") if isinstance(tr.get("enabled"), bool) else pt.enabled,
            routing=_coerce_choice(tr.get("routing"), TRAIL_ROUTINGS, pt.routing),
            cluster_km=_clamp_float(_tget("cluster_km", pt.cluster_km), pt.cluster_km, *TRAIL_CLUSTER_KM_RANGE),
            jump_km=_clamp_int(_tget("jump_km", pt.jump_km), pt.jump_km, *TRAIL_JUMP_KM_RANGE),
            jump_style=_coerce_choice(tr.get("jump_style"), TRAIL_JUMP_STYLES, pt.jump_style),
            curve=_coerce_choice(tr.get("curve"), TRAIL_CURVES, pt.curve),
            color=_expand_hex_color(_coerce_hex_color(tr.get("color"), pt.color)),
            width=_clamp_int(_tget("width", pt.width), pt.width, *TRAIL_WIDTH_RANGE),
            opacity=_clamp_int(_tget("opacity", pt.opacity), pt.opacity, *TRAIL_OPACITY_RANGE),
            line_style=_coerce_choice(tr.get("line_style"), TRAIL_LINE_STYLES, pt.line_style),
            effect=_coerce_choice(tr.get("effect"), TRAIL_EFFECTS, pt.effect),
            head=_coerce_choice(tr.get("head"), TRAIL_HEADS, pt.head),
            persist_days=persist if persist in TRAIL_PERSIST_DAYS else pt.persist_days,
        )

        # Couche de zones : absente des thèmes antérieurs (valeurs par défaut).
        zn = d.get("zones", {}) if isinstance(d.get("zones", {}), dict) else {}
        pz = p.zones

        def _zbool(key, fallback):
            v = zn.get(key)
            return v if isinstance(v, bool) else fallback

        def _zint(key, fallback, bounds):
            v = zn.get(key, fallback)
            return fallback if isinstance(v, bool) else _clamp_int(v, fallback, *bounds)
        p.zones = ZoneLayerOptions(
            level=_coerce_choice(zn.get("level"), ZONE_LAYER_LEVELS, pz.level),
            measure=_coerce_choice(zn.get("measure"), ZONE_LAYER_MEASURES, pz.measure),
            scale=_coerce_choice(zn.get("scale"), ZONE_LAYER_SCALES, pz.scale),
            classes=_zint("classes", pz.classes, ZONE_LAYER_CLASSES_RANGE),
            color=_expand_hex_color(_coerce_hex_color(zn.get("color"), pz.color)),
            opacity=_zint("opacity", pz.opacity, ZONE_LAYER_OPACITY_RANGE),
            outline=_zbool("outline", pz.outline),
            glow=_zbool("glow", pz.glow),
            legend=_zbool("legend", pz.legend),
            legend_position=_coerce_choice(zn.get("legend_position"), ZONE_LAYER_LEGEND_POSITIONS, pz.legend_position),
            grid_size=(zn["grid_size"] if not isinstance(zn.get("grid_size"), bool)
                       and zn.get("grid_size") in ZONE_LAYER_GRID_SIZES else pz.grid_size),
            share_dataset=(zn["share_dataset"] if isinstance(zn.get("share_dataset"), int)
                           and not isinstance(zn.get("share_dataset"), bool)
                           and 0 <= zn["share_dataset"] < 10 ** 10 else pz.share_dataset),
            share_base=_coerce_choice(zn.get("share_base"), ZONE_LAYER_SHARE_BASES, pz.share_base),
            per_km2=_zbool("per_km2", pz.per_km2),
            compare_date=(zn["compare_date"] if isinstance(zn.get("compare_date"), str)
                          and (zn["compare_date"] == ""
                               or re.fullmatch(r"\d{4}-\d{2}-\d{2}", zn["compare_date"])) else pz.compare_date),
            solo=_zbool("solo", pz.solo),
            labels=_zbool("labels", pz.labels),
        )

    return p


# Échelle des tailles entre les deux modes. Le mode principal affiche quelques
# milliers de points (rayon 5 à 10 px dans les exemples), le mode Évolution des
# dizaines de milliers : au-delà de 2 ou 3 px les points se recouvrent et la
# carte devient un aplat.
EVOLUTION_POINT_SCALE = 0.25
EVOLUTION_FLASH_SCALE = 0.4
# Des dizaines de flashs par image : au-delà, ils se fondent en un voile.
EVOLUTION_FLASH_MAX_DURATION = 500


def _scaled(value: int, factor: float, minimum: int, maximum: int) -> int:
    # Arrondi au plus proche, la moitié vers le haut (round() de Python arrondit
    # 2,5 à 2) : une taille de 6 doit donner 2 et non 1.
    return max(minimum, min(maximum, int(value * factor + 0.5)))


def convert_profile_for_mode(prof: MapProfile, target_mode: str) -> MapProfile:
    """Adapte un thème (modifié en place) à la densité de `target_mode`.

    Fond de carte, couleurs, formes, titre et CSS sont conservés tels quels :
    seul ce qui dépend du nombre de points à l'écran est ramené à l'échelle du
    mode visé. Le trajet et le flash de disparition, sans effet dans l'un des
    deux modes, traversent sans changement.
    """
    if target_mode == prof.mode:
        return prof
    points, flash = prof.points, prof.flash
    if target_mode == PROFILE_MODE_EVOLUTION:
        points.size = _scaled(points.size, EVOLUTION_POINT_SCALE, *POINT_SIZE_RANGE)
        # Une icône par cache est illisible à cette densité : pastille aux
        # couleurs du type, ce que l'icône exprimait.
        if points.mode == "icone":
            points.mode = "vectoriel"
            points.fill_color_type = "gc"
        # Un contour autour d'un point de 1 ou 2 px le recouvre entièrement.
        # Un point dessiné par son seul contour (centre « aucun ») en reprend
        # donc la couleur, sinon il disparaîtrait.
        if points.fill_color_type == "none" and points.halo and points.border_size > 0:
            points.fill_color_type = points.border_color_type
            points.color = points.border_color
        if points.fill_color_type == "none":
            points.fill_color_type = "fix"
        points.halo = False
        points.border_size = 0
        flash.size = _scaled(flash.size, EVOLUTION_FLASH_SCALE, *FLASH_SIZE_RANGE)
        flash.duration = min(flash.duration, EVOLUTION_FLASH_MAX_DURATION)
        flash.events = scale_event_flash_sizes(flash.events, EVOLUTION_FLASH_SCALE)
        flash.owner = scale_owner_flash_sizes(flash.owner, EVOLUTION_FLASH_SCALE)
    else:
        points.size = _scaled(points.size, 1 / EVOLUTION_POINT_SCALE, *POINT_SIZE_RANGE)
        flash.size = _scaled(flash.size, 1 / EVOLUTION_FLASH_SCALE, *FLASH_SIZE_RANGE)
        flash.events = scale_event_flash_sizes(flash.events, 1 / EVOLUTION_FLASH_SCALE)
        flash.owner = scale_owner_flash_sizes(flash.owner, 1 / EVOLUTION_FLASH_SCALE)
    prof.mode = target_mode
    return prof


def _profiles_locked(method):
    """Exécute une opération sur les fichiers de thèmes verrou tenu.

    Les opérations en plusieurs étapes (vérifier qu'un nom est libre puis
    écrire, écrire le nouveau fichier puis supprimer l'ancien) ne doivent pas
    s'entrelacer : le serveur Flask est multithread, et un double clic ou deux
    onglets suffisent à envoyer deux requêtes simultanées.
    """
    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        with self._profiles_lock:
            return method(self, *args, **kwargs)
    return wrapper


class SettingsManager:
    def __init__(self) -> None:
        # Sérialise les cycles lire-modifier-écrire de settings.json. Le serveur
        # de développement Flask est multithread : deux requêtes rapprochées
        # (changer la langue pendant qu'un blur enregistre le centre de carte)
        # lisent sinon le même état de départ, et la seconde écriture efface la
        # première (« lost update »). Réentrant car get_app_settings() peut
        # réécrire le fichier (nettoyage d'un profil par défaut disparu) alors
        # que le verrou est déjà tenu par update_app_settings().
        # Posé avant tout accès au fichier : la suite du constructeur écrit déjà.
        self._app_settings_lock = threading.RLock()
        # Même rôle pour les fichiers de thèmes (cf. _profiles_locked).
        # Réentrant : create_profile() appelle save_profile(), par exemple.
        self._profiles_lock = threading.RLock()

        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        PROFILES_DIR.mkdir(parents=True, exist_ok=True)
        if not SETTINGS_PATH.exists():
            self.save_app_settings(AppSettings())

        # Caches construits en un seul scan pour éviter de reparser tous les
        # profils à chaque appel (list_profiles est re-demandé après chaque action).
        self._uid_to_path_cache: dict[str, Path] = {}
        self._uid_to_name_cache: dict[str, str] = {}
        self._name_to_path_cache: dict[str, Path] = {}
        # Mode de chaque thème (PROFILE_MODES), par nom et par uid : la liste
        # filtrée d'une page est demandée après chaque action.
        self._name_to_mode_cache: dict[str, str] = {}
        self._uid_to_mode_cache: dict[str, str] = {}
        self._cache_signature: tuple = ()
        self._build_profile_cache()

        # Créer les profils d'exemple une seule fois, au tout premier lancement.
        # Une fois ce flag posé, un utilisateur qui supprime un exemple ne le voit
        # pas revenir au redémarrage suivant. Les exemples ajoutés par une version
        # ultérieure (EXAMPLES_VERSION) sont installés une fois eux aussi, sans
        # toucher aux profils existants.
        settings = self.get_app_settings()
        if not settings.examples_seeded:
            self._create_example_profiles()
            self._mark_examples_seeded(
                default_profile_name=FIRST_LAUNCH_PROFILE,
                evolution_default_profile_name=FIRST_LAUNCH_EVOLUTION_PROFILE,
            )
        elif settings.examples_version < EXAMPLES_VERSION:
            missing_examples = set().union(*(
                names
                for version, names in EXAMPLE_PROFILE_BATCHES.items()
                if version > settings.examples_version
            ))
            self._create_example_profiles(only=missing_examples)
            # Installation antérieure aux thèmes du mode Évolution : la page
            # /evolution n'a encore aucun thème à elle, elle reçoit le sien.
            # Contrairement au mode principal, aucun choix existant n'est
            # écrasé — la clé n'existait pas.
            evolution_default = (
                FIRST_LAUNCH_EVOLUTION_PROFILE
                if FIRST_LAUNCH_EVOLUTION_PROFILE in missing_examples else None
            )
            self._mark_examples_seeded(evolution_default_profile_name=evolution_default)

    def _mark_examples_seeded(
        self,
        default_profile_name: Optional[str] = None,
        evolution_default_profile_name: Optional[str] = None,
    ) -> None:
        # Le thème par défaut n'est posé qu'au premier lancement, et seulement
        # si aucun n'est déjà choisi : c'est lui que restoreStartupProfile()
        # (static/js/profiles.js) charge faute de dernier thème actif.
        def uid_of(name: Optional[str], mode: str) -> Optional[str]:
            if not name:
                return None
            try:
                prof = self.load_profile(name)
            except FileNotFoundError:
                logging.warning("Thème de premier lancement '%s' introuvable", name)
                return None
            # Un thème de l'utilisateur peut porter ce nom dans l'autre mode.
            return prof.uid if prof.mode == mode else None

        default_uid = uid_of(default_profile_name, PROFILE_MODE_MAIN)
        evolution_default_uid = uid_of(evolution_default_profile_name, PROFILE_MODE_EVOLUTION)

        def mark(current: AppSettings) -> AppSettings:
            current.examples_seeded = True
            current.examples_version = EXAMPLES_VERSION
            if default_uid and not current.default_profile_uid:
                current.default_profile_uid = default_uid
            if evolution_default_uid and not current.evolution_default_profile_uid:
                current.evolution_default_profile_uid = evolution_default_uid
            return current

        self.update_app_settings(mark)

    def _profiles_dir_signature(self) -> tuple:
        """Empreinte du dossier profils : une énumération, aucun parse JSON.

        Permet de détecter une modification faite hors de l'application (fichier
        ajouté, supprimé ou édité à la main) sans relire tous les profils.
        """
        entries = []
        try:
            with os.scandir(PROFILES_DIR) as it:
                for entry in it:
                    if not entry.name.endswith(".json") or not entry.is_file():
                        continue
                    st = entry.stat()
                    entries.append((entry.name, st.st_mtime_ns, st.st_size))
        except OSError:
            return ()
        entries.sort()
        return tuple(entries)

    def _build_profile_cache(self) -> None:
        """Construit les caches uid→path, uid→nom et nom→path en un seul scan.

        Les dictionnaires sont remplis à part puis substitués d'un coup : vidés
        puis remplis en place, ils paraissaient vides à une lecture faite au
        même moment depuis une autre requête.
        """
        uid_to_path: dict[str, Path] = {}
        uid_to_name: dict[str, str] = {}
        name_to_path: dict[str, Path] = {}
        name_to_mode: dict[str, str] = {}
        uid_to_mode: dict[str, str] = {}
        signature = self._profiles_dir_signature()
        for profile_file in PROFILES_DIR.glob("*.json"):
            try:
                data = read_json(profile_file)
                name = data.get("name") or profile_file.stem
                uid = data.get("uid")
                mode = _coerce_choice(data.get("mode"), PROFILE_MODES, PROFILE_MODE_MAIN)
                if uid:
                    uid_to_path[uid] = profile_file
                    uid_to_name[uid] = name
                    uid_to_mode[uid] = mode
                name_to_path[name] = profile_file
                name_to_mode[name] = mode
            except Exception:
                # Fichier illisible : on garde au moins le nom de fichier comme nom
                name_to_path[profile_file.stem] = profile_file
                name_to_mode[profile_file.stem] = PROFILE_MODE_MAIN
        self._uid_to_path_cache = uid_to_path
        self._uid_to_name_cache = uid_to_name
        self._name_to_path_cache = name_to_path
        self._name_to_mode_cache = name_to_mode
        self._uid_to_mode_cache = uid_to_mode
        # Empreinte prise AVANT le scan : un fichier modifié pendant celui-ci
        # rendra l'empreinte périmée, et le prochain accès reconstruira.
        self._cache_signature = signature

    def _invalidate_profile_cache(self) -> None:
        """Invalide et reconstruit les caches profils (après écriture/suppression)."""
        self._build_profile_cache()

    def _ensure_profile_cache(self) -> None:
        """Reconstruit les caches uniquement si le dossier a changé hors application."""
        if self._profiles_dir_signature() != self._cache_signature:
            self._build_profile_cache()

    @staticmethod
    def _example_profile_definitions() -> dict:
        """Définitions des thèmes d'exemple, par nom.

        Chaque appel construit des objets neufs (uid compris) : l'appelant peut
        les modifier sans toucher aux suivants. Servent à l'installation
        (_create_example_profiles) et à la réinitialisation d'un exemple
        (reset_profile), qui retrouve ainsi son design d'origine.
        """
        def build_infos(title_text: str, title_css: str, infos_css: str) -> InfosOptions:
            return InfosOptions(
                title=InfosTitle(display=True, text=title_text),
                number_of_caches=True,
                current_date=True,
                title_css=title_css.strip(),
                infos_css=infos_css.strip(),
            )

        def parcours(
            style: dict | None = None,
            info: dict | None = None,
            cards: dict | None = None,
        ) -> dict:
            """Blocs Parcours d'un thème d'exemple, complétés et bornés."""
            return {
                "parcours_style": coerce_parcours_style(style),
                "parcours_info": coerce_parcours_info(info),
                "parcours_cards": coerce_parcours_cards(cards),
            }

        # Chaque exemple doit montrer quelque chose que les autres ne montrent
        # pas (fond, forme, couleurs GC ou non, flash, trajet…) : la liste sert
        # d'inspiration, pas de nuancier. Un exemple retiré d'ici reste chez
        # ceux qui l'ont déjà reçu — il n'est simplement plus installé.
        example_profiles = {
            "Default": MapProfile(
                name="Default",
                map=MapOptions(
                    tile_provider="OSM",
                    vector_options=VectorMapOptions(
                        stroke_color="#1f2937",
                        fill_color="#f97316",
                        background_color="#f8fafc",
                        stroke_width=2.2
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=6,
                    color="#f97316",
                    shape="circle",
                    halo=True,
                    border_color="#ffffff",
                    border_size=1,
                    fill_color_type="gc",
                    border_color_type="fix",
                    mode="vectoriel"
                ),
                flash=FlashOptions(
                    mode="circle",
                    size=42,
                    color="#f59e0b",
                    color_type="gc"
                ),
                infos=build_infos(
                    "My Geocaching Map",
                    """
                    color: #ffffff;
                    background: rgba(15, 23, 42, 0.78);
                    padding: 10px 16px;
                    border-radius: 999px;
                    font-weight: 700;
                    letter-spacing: 0.4px;
                    box-shadow: 0 10px 25px rgba(15, 23, 42, 0.24);
                    """,
                    """
                    color: #0f172a;
                    background: rgba(255, 255, 255, 0.88);
                    padding: 8px 12px;
                    border-radius: 10px;
                    border: 1px solid rgba(148, 163, 184, 0.5);
                    box-shadow: 0 8px 18px rgba(15, 23, 42, 0.12);
                    """
                )
            ),

            "Nocturne Neon": MapProfile(
                name="Nocturne Neon",
                map=MapOptions(
                    tile_provider="stamenToner",
                    vector_options=VectorMapOptions(
                        stroke_color="#6ef2ff",
                        fill_color="#111827",
                        background_color="#020617",
                        stroke_width=1.6
                    ),
                    toner_options=TonerMapOptions(variant="dark")
                ),
                points=PointStyle(
                    size=7,
                    color="#6ef2ff",
                    shape="triangle",
                    halo=True,
                    border_color="#0b1020",
                    border_size=2,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="vectoriel",
                    **parcours(
                        {
                            "colors": {
                                "find": "#22d3ee", "lab": "#facc15",
                                "dnf": "#64748b", "place": "#a21caf",
                                "base": "#475569",
                            },
                            "trail_color": "#ff4fd8",
                            "trail_width": 4,
                            "play_past": "dim",
                        },
                        {
                            "fixed": "bottom",
                            "design": "banner",
                            "font": "mono",
                            "size": 14,
                            "text_color": "#f8fafc",
                            "background_color": "#0b1020",
                            "background_opacity": 85,
                            "accent": "fixed",
                            "accent_color": "#ff4fd8",
                        },
                        # Cartons : bandeau mono de la fiche, en capitales,
                        # titre rose fluo.
                        {"uppercase": True, "title_accent": True},
                    )
                ),
                flash=FlashOptions(
                    mode="diamond",
                    size=65,
                    color="#ff4fd8",
                    color_type="fix"
                ),
                trail=TrailOptions(
                    enabled=True,
                    curve="smooth",
                    color="#ff4fd8",
                    width=3,
                    opacity=90,
                    line_style="solid",
                    effect="glow",
                    head="pulse",
                    persist_days=30
                ),
                infos=build_infos(
                    "Night Cache Trail",
                    """
                    color: #6ef2ff;
                    background: rgba(11, 16, 32, 0.82);
                    padding: 10px 16px;
                    border-radius: 8px;
                    border: 1px solid #ff4fd8;
                    font-weight: 700;
                    text-transform: uppercase;
                    letter-spacing: 2px;
                    box-shadow: 0 0 24px rgba(110, 242, 255, 0.16);
                    """,
                    """
                    color: #f8fafc;
                    background: rgba(11, 16, 32, 0.76);
                    padding: 8px 12px;
                    border-radius: 8px;
                    border-left: 3px solid #6ef2ff;
                    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
                    """
                )
            ),

            "Carnet Aquarelle": MapProfile(
                name="Carnet Aquarelle",
                map=MapOptions(
                    tile_provider="watercolor",
                    vector_options=VectorMapOptions(
                        stroke_color="#b08968",
                        fill_color="#e6ccb2",
                        background_color="#fff8eb",
                        stroke_width=1.4
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=7,
                    color="#7c5a43",
                    shape="circle",
                    halo=False,
                    border_color="#d7c1a2",
                    border_size=0,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="icone",
                    icon_set="geocaching",
                    icon_size=22,
                    appear_animation=True,
                    **parcours(
                        {
                            "color_by": "day",
                            "day_palette": [
                                "#9c5221", "#2b6f77", "#8a3d62",
                                "#5a6b2a", "#4b4f8a", "#a0522d",
                            ],
                            "trail_color": "#7c4a21",
                            "trail_opacity": 85,
                        },
                        {
                            "near": "current",
                            "design": "text",
                            "font": "handwritten",
                            "size": 17,
                            "dt": False,
                            "favorites": True,
                            "duration": 4,
                            "text_color": "#3b2a1a",
                            "background_color": "#fff8eb",
                            "background_opacity": 80,
                        },
                        # Cartons manuscrits, un peu plus grands, comme une
                        # date notée en tête de page du carnet.
                        {"size": 115},
                    )
                ),
                # Pas de flash : seule l'apparition animée des icônes donne le
                # mouvement.
                flash=FlashOptions(
                    mode="none",
                    size=35,
                    color="#d7c1a2",
                    color_type="none"
                ),
                # Le trait fin en pointillés sépia, comme un tracé d'encre sur
                # le carnet.
                trail=TrailOptions(
                    enabled=True,
                    curve="smooth",
                    color="#7c4a21",
                    width=3,
                    opacity=80,
                    line_style="dotted",
                    head="dot",
                    persist_days=0
                ),
                infos=build_infos(
                    "Carnet de Geocaching",
                    """
                    color: #5c4633;
                    background: rgba(255, 248, 235, 0.88);
                    padding: 10px 14px;
                    border-radius: 6px;
                    border: 1px solid #d7c1a2;
                    font-family: Georgia;
                    font-weight: 700;
                    box-shadow: 0 8px 24px rgba(87, 69, 48, 0.18);
                    """,
                    """
                    color: #5c4633;
                    background: rgba(255, 252, 244, 0.9);
                    padding: 8px 12px;
                    border-radius: 6px;
                    border: 1px dashed #d7c1a2;
                    box-shadow: 0 6px 18px rgba(87, 69, 48, 0.12);
                    """
                )
            ),

            "Atlas Vintage": MapProfile(
                name="Atlas Vintage",
                map=MapOptions(
                    tile_provider="vectorMap",
                    vector_options=VectorMapOptions(
                        stroke_color="#6b5b4d",
                        fill_color="#d8ccb4",
                        background_color="#efe6d2",
                        stroke_width=1.6
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=8,
                    color="#8b3a2e",
                    shape="triangle",
                    halo=True,
                    border_color="#f6f0e3",
                    border_size=2,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="vectoriel",
                    appear_animation=True,
                    recent_glow_days=30,
                    **parcours(
                        {
                            "colors": {
                                "find": "#8b3a2e", "lab": "#b7791f",
                                "dnf": "#8d8377", "place": "#5f4339",
                                "base": "#4e342e",
                            },
                            "trail_color": "#8b3a2e",
                            "plan_line": "solid",
                        },
                        # La fiche en cartouche de carte ancienne, dans le
                        # coin : la carte vectorielle n'ayant que les contours
                        # des pays, c'est elle qui situe l'étape à l'échelle
                        # d'un parcours.
                        {
                            "fixed": "bottom_right",
                            "design": "card",
                            "font": "serif",
                            "size": 14,
                            "placed": True,
                            "text_color": "#4e342e",
                            "background_color": "#efe6d2",
                            "background_opacity": 94,
                            "accent": "fixed",
                            "accent_color": "#8b3a2e",
                        },
                        {"title_accent": True},
                    )
                ),
                flash=FlashOptions(
                    mode="implode",
                    duration=800,
                    size=38,
                    color="#8b3a2e",
                    color_type="fix"
                ),
                infos=build_infos(
                    "Atlas Geocaching",
                    """
                    color: #4e342e;
                    background: rgba(246, 240, 227, 0.92);
                    padding: 10px 16px;
                    border-radius: 4px;
                    border: 1px solid #6b5b4d;
                    font-family: Georgia;
                    font-weight: 700;
                    letter-spacing: 0.6px;
                    """,
                    """
                    color: #5f4339;
                    background: rgba(239, 230, 210, 0.9);
                    padding: 8px 12px;
                    border-radius: 4px;
                    border-top: 2px solid #8b3a2e;
                    """
                )
            ),

            "Présentation Impact": MapProfile(
                name="Présentation Impact",
                map=MapOptions(
                    tile_provider="OSM",
                    vector_options=VectorMapOptions(
                        stroke_color="#111827",
                        fill_color="#ff6b35",
                        background_color="#ffffff",
                        stroke_width=2.8
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=7,
                    color="#ff6b35",
                    shape="circle",
                    halo=True,
                    border_color="#111827",
                    border_size=2,
                    fill_color_type="gc",
                    border_color_type="fix",
                    mode="vectoriel",
                    **parcours(
                        {
                            "color_by": "type",
                            "size": 13,
                            "trail_color": "#ff6b35",
                            "trail_width": 5,
                            "plan_line": "solid",
                        },
                        {
                            "near": "current",
                            "design": "card",
                            "size": 14,
                            "type": True,
                            "container": True,
                            "owner": True,
                            "two_lines": True,
                            "text_color": "#111827",
                            "background_opacity": 95,
                            "accent": "fixed",
                            "accent_color": "#ff6b35",
                        },
                    )
                ),
                flash=FlashOptions(
                    mode="square",
                    size=50,
                    color="#ffd166",
                    color_type="fix"
                ),
                infos=build_infos(
                    "MyGCFlow Highlights",
                    """
                    color: #ffffff;
                    background: rgba(17, 24, 39, 0.85);
                    padding: 10px 16px;
                    border-radius: 10px;
                    font-size: 22px;
                    font-weight: 800;
                    letter-spacing: 1px;
                    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.25);
                    """,
                    """
                    color: #111827;
                    background: rgba(255, 255, 255, 0.92);
                    padding: 8px 12px;
                    border-radius: 8px;
                    border-left: 4px solid #ff6b35;
                    box-shadow: 0 10px 24px rgba(17, 24, 39, 0.12);
                    """
                )
            ),

            # Un style d'animation (EXAMPLES_VERSION 2) : il met en scène le
            # flash « impulsion » et l'apparition animée des points, éteints
            # par défaut ailleurs.
            "Cinématique": MapProfile(
                name="Cinématique",
                map=MapOptions(
                    # Carte vectorielle : c'est le seul fond réellement sombre
                    # (la variante « dark » de Toner reste noir sur blanc). Les
                    # halos des flashs et les couleurs GC y ressortent bien mieux.
                    tile_provider="vectorMap",
                    vector_options=VectorMapOptions(
                        stroke_color="#475569",
                        fill_color="#0f172a",
                        background_color="#020617",
                        stroke_width=1.4
                    ),
                    toner_options=TonerMapOptions(variant="dark")
                ),
                points=PointStyle(
                    size=8,
                    color="#f8fafc",
                    shape="circle",
                    halo=True,
                    border_color="#0b1020",
                    border_size=1,
                    fill_color_type="gc",
                    border_color_type="fix",
                    mode="vectoriel",
                    appear_animation=True,
                    recent_glow_days=30,
                    **parcours(
                        {
                            "colors": {
                                "find": "#38bdf8", "lab": "#fbbf24",
                                "dnf": "#64748b", "place": "#818cf8",
                                "base": "#334155",
                            },
                            "trail_color": "#f8fafc",
                            "trail_opacity": 90,
                            "play_past": "dim",
                        },
                        {
                            "font": "condensed",
                            "text_color": "#f8fafc",
                            "background_color": "#0f172a",
                            "background_opacity": 85,
                            "accent": "fixed",
                            "accent_color": "#38bdf8",
                        },
                        # Cartons de générique : texte seul, en capitales,
                        # au tiers bas de l'image (le centre est la place de
                        # la tête du géocacheur, que la caméra y garde).
                        {
                            "follow_info": False,
                            "design": "text",
                            "font": "condensed",
                            "size": 125,
                            "position": "bottom",
                            "uppercase": True,
                            "title_accent": True,
                            "text_color": "#f8fafc",
                            "background_color": "#020617",
                            "background_opacity": 0,
                            "accent_color": "#38bdf8",
                        },
                    )
                ),
                flash=FlashOptions(
                    mode="impulse",
                    size=60,
                    color="#f8fafc",
                    color_type="gc"
                ),
                infos=build_infos(
                    "My Geocaching Map",
                    """
                    color: #f8fafc;
                    background: rgba(2, 6, 23, 0.72);
                    padding: 12px 20px;
                    border-radius: 4px;
                    border-left: 3px solid #38bdf8;
                    font-weight: 700;
                    letter-spacing: 1.5px;
                    text-transform: uppercase;
                    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.35);
                    """,
                    """
                    color: #e2e8f0;
                    background: rgba(2, 6, 23, 0.66);
                    padding: 8px 14px;
                    border-radius: 4px;
                    font-variant-numeric: tabular-nums;
                    letter-spacing: 0.5px;
                    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.32);
                    """
                )
            ),

            # Collection esthétique EXAMPLES_VERSION 3. Elle explore des
            # combinaisons très différentes sans dépasser 7 px pour les points
            # vectoriels (18 px pour l'unique profil à icônes).
            "Encre & Papier": MapProfile(
                name="Encre & Papier",
                map=MapOptions(
                    tile_provider="stamenToner",
                    vector_options=VectorMapOptions(
                        stroke_color="#292524",
                        fill_color="#e7e5e4",
                        background_color="#fafaf9",
                        stroke_width=1.0
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=3,
                    color="#1c1917",
                    shape="circle",
                    halo=False,
                    border_color="#ffffff",
                    border_size=1,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="vectoriel",
                    **parcours(
                        {
                            "colors": {
                                "find": "#1c1917", "lab": "#57534e",
                                "dnf": "#a8a29e", "place": "#44403c",
                                "base": "#292524",
                            },
                            "trail_color": "#1c1917",
                            "trail_width": 2,
                            "emphasis": {"favorite": {"effect": "none"}},
                        },
                        # Légendes permanentes : le nom de chaque étape
                        # atteinte reste écrit, comme sur une carte imprimée.
                        {
                            "near": "all",
                            "design": "text",
                            "font": "serif",
                            "size": 12,
                            "dt": False,
                            "favorites": False,
                            "text_color": "#1c1917",
                            "background_color": "#fafaf9",
                            "background_opacity": 95,
                            "accent": "fixed",
                            "accent_color": "#292524",
                        },
                    )
                ),
                flash=FlashOptions(
                    mode="none",
                    size=30,
                    color="#1c1917",
                    color_type="none"
                ),
                infos=build_infos(
                    "CARNET DE TROUVAILLES",
                    """
                    color: #1c1917;
                    background: rgba(250, 250, 249, 0.94);
                    padding: 9px 14px;
                    border-radius: 2px;
                    border: 1px solid #292524;
                    font-family: Georgia;
                    font-weight: 700;
                    letter-spacing: 1.4px;
                    """,
                    """
                    color: #292524;
                    background: rgba(250, 250, 249, 0.92);
                    padding: 7px 11px;
                    border-radius: 2px;
                    border-bottom: 2px solid #292524;
                    font-variant-numeric: tabular-nums;
                    """
                )
            ),

            "Randonnée Topo": MapProfile(
                name="Randonnée Topo",
                map=MapOptions(
                    tile_provider="stadiaOutdoors",
                    vector_options=VectorMapOptions(
                        stroke_color="#3f6212",
                        fill_color="#d9f99d",
                        background_color="#f7fee7",
                        stroke_width=1.4
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=6,
                    color="#3f6212",
                    shape="circle",
                    halo=False,
                    border_color="#ffffff",
                    border_size=1,
                    fill_color_type="gc",
                    border_color_type="fix",
                    mode="icone",
                    icon_set="geocaching",
                    icon_size=18,
                    appear_animation=True,
                    recent_glow_days=90,
                    **parcours(
                        {
                            "size": 12,
                            "colors": {
                                "find": "#2f7d32", "lab": "#e67700",
                                "dnf": "#868e96", "place": "#7048e8",
                                "base": "#5c3d1e",
                            },
                            "trail_color_by": "mode",
                            "mode_colors": {
                                "walk": "#2f7d32", "bike": "#e67700",
                                "car": "#495057", "plane": "#7048e8",
                            },
                            "trail_color": "#c2410c",
                            "trail_width": 4,
                            "play_past": "dim",
                            "play_preview": True,
                        },
                        {
                            "near": "current",
                            "design": "tag",
                            "font": "condensed",
                            "size": 14,
                            "container": True,
                            "text_color": "#1c1917",
                            "background_opacity": 94,
                        },
                    )
                ),
                # Flash « cible » : le point de passage atteint, aux couleurs
                # du type de cache.
                flash=FlashOptions(
                    mode="target",
                    duration=900,
                    size=46,
                    color="#c2410c",
                    color_type="gc"
                ),
                # Le sentier : tirets rouille (le balisage), courbes douces,
                # arcs pour les grands sauts, et tout le parcours reste tracé.
                trail=TrailOptions(
                    enabled=True,
                    routing="clusters",
                    jump_style="arc",
                    curve="smooth",
                    color="#c2410c",
                    width=4,
                    opacity=90,
                    line_style="dashed",
                    effect="none",
                    head="pulse",
                    persist_days=0
                ),
                infos=build_infos(
                    "Carnet des sentiers",
                    """
                    color: #1c1917;
                    background: rgba(255, 255, 255, 0.94);
                    padding: 10px 16px 10px 14px;
                    border-radius: 6px;
                    border-left: 6px solid #c2410c;
                    font-family: Georgia;
                    font-weight: 700;
                    letter-spacing: 0.3px;
                    box-shadow: 0 8px 20px rgba(28, 25, 23, 0.2);
                    """,
                    """
                    color: #1c1917;
                    background: rgba(255, 255, 255, 0.92);
                    padding: 8px 12px;
                    border-radius: 6px;
                    border-bottom: 3px solid #c2410c;
                    font-variant-numeric: tabular-nums;
                    box-shadow: 0 6px 16px rgba(28, 25, 23, 0.14);
                    """
                )
            ),

            # Thème pensé pour la page Parcours (EXAMPLES_VERSION 5) : couleurs
            # par journée, fiche fixe en cartouche. Les autres thèmes de la
            # collection ont leur habillage Parcours dans leur définition
            # d'origine (`parcours_style` / `parcours_info`).
            "Road Trip": MapProfile(
                name="Road Trip",
                map=MapOptions(
                    tile_provider="OSM",
                    vector_options=VectorMapOptions(
                        stroke_color="#1f2937",
                        fill_color="#ffd43b",
                        background_color="#fffdf5",
                        stroke_width=2
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=7,
                    color="#e8590c",
                    shape="circle",
                    halo=True,
                    border_color="#ffffff",
                    border_size=2,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="vectoriel",
                    appear_animation=True,
                    **parcours(
                        {
                            "size": 12,
                            "numbers": "day",
                            "color_by": "day",
                            "trail_color_by": "day",
                            "day_palette": [
                                "#e8590c", "#1971c2", "#2f9e44", "#c2255c",
                                "#6741d9", "#0c8599", "#f08c00", "#5c940d",
                            ],
                            "plan_line": "solid",
                            "trail_width": 5,
                            "play_past": "dim_days",
                        },
                        {
                            "fixed": "bottom_left",
                            "design": "card",
                            "font": "rounded",
                            "size": 14,
                            "type": True,
                            "text_color": "#212529",
                        },
                        # Cartons en bande orange pleine largeur, comme le
                        # titre du thème, au tiers haut (la fiche occupe le
                        # coin inférieur gauche).
                        {
                            "follow_info": False,
                            "design": "band",
                            "font": "rounded",
                            "position": "top",
                            "uppercase": True,
                            "title_accent": True,
                            "text_color": "#ffffff",
                            "background_color": "#e8590c",
                            "background_opacity": 92,
                            "accent_color": "#ffd43b",
                        },
                    )
                ),
                flash=FlashOptions(
                    mode="impulse",
                    size=50,
                    color="#e8590c",
                    color_type="fix"
                ),
                trail=TrailOptions(
                    enabled=True,
                    curve="smooth",
                    color="#e8590c",
                    width=5,
                    opacity=90,
                    line_style="solid",
                    head="dot",
                    persist_days=0
                ),
                infos=build_infos(
                    "Road Trip",
                    """
                    color: #ffffff;
                    background: rgba(232, 89, 12, 0.92);
                    padding: 10px 18px;
                    border-radius: 10px;
                    font-weight: 800;
                    text-transform: uppercase;
                    letter-spacing: 2px;
                    box-shadow: 0 10px 26px rgba(232, 89, 12, 0.3);
                    """,
                    """
                    color: #212529;
                    background: rgba(255, 253, 245, 0.94);
                    padding: 8px 14px;
                    border-radius: 10px;
                    border-left: 4px solid #e8590c;
                    font-variant-numeric: tabular-nums;
                    """
                )
            ),

            # Collection geocaching (EXAMPLES_VERSION 6) : chaque thème part
            # d'un objet du jeu et montre un mécanisme du rendu Parcours que
            # les autres exemples n'utilisent pas.
            #
            # « Found it! » : le smiley des logs. Seul exemple qui garde les
            # points du thème sur le Parcours (`render: theme`) — chaque étape
            # apparaît en smiley, numéro à côté — et qui affiche le code GC.
            "Found it!": MapProfile(
                name="Found it!",
                map=MapOptions(
                    tile_provider="OSM",
                    vector_options=VectorMapOptions(
                        stroke_color="#5c3d00",
                        fill_color="#ffe066",
                        background_color="#fffbea",
                        stroke_width=1.6
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=7,
                    color="#fcc419",
                    shape="circle",
                    halo=False,
                    border_color="#5c3d00",
                    border_size=1,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="icone",
                    icon_set="smiley",
                    icon_size=22,
                    appear_animation=True,
                    **parcours(
                        {
                            "render": "theme",
                            "colors": {
                                "find": "#f08c00", "lab": "#1971c2",
                                "dnf": "#495057", "place": "#ae3ec9",
                                "base": "#5c3d00",
                            },
                            "trail_color": "#f59f00",
                            "trail_width": 4,
                        },
                        {
                            "near": "current",
                            "design": "tag",
                            "font": "rounded",
                            "size": 14,
                            "code": True,
                            "favorites": False,
                            "text_color": "#3d2c00",
                            "background_color": "#fff3bf",
                            "background_opacity": 95,
                            "accent": "fixed",
                            "accent_color": "#f59f00",
                        },
                        # Le carton final signe comme un log.
                        {"title_accent": True, "end_text": "TFTC !"},
                    )
                ),
                flash=FlashOptions(
                    mode="star",
                    duration=700,
                    size=48,
                    color="#fcc419",
                    color_type="fix"
                ),
                infos=build_infos(
                    "Found it!",
                    """
                    color: #3d2c00;
                    background: rgba(255, 212, 59, 0.94);
                    padding: 10px 18px;
                    border-radius: 999px;
                    border: 2px solid #3d2c00;
                    font-weight: 800;
                    letter-spacing: 0.5px;
                    box-shadow: 0 8px 20px rgba(61, 44, 0, 0.22);
                    """,
                    """
                    color: #3d2c00;
                    background: rgba(255, 249, 219, 0.94);
                    padding: 8px 14px;
                    border-radius: 999px;
                    border: 1px solid #f59f00;
                    font-variant-numeric: tabular-nums;
                    """
                )
            ),

            # « Ammo Box » : la boîte militaire, contenant emblématique.
            # Kaki et laiton sur le relief ; fiche en bandeau fixe en haut
            # (code, taille du contenant, D/T), cartons en bande pleine
            # largeur, en capitales.
            "Ammo Box": MapProfile(
                name="Ammo Box",
                map=MapOptions(
                    tile_provider="stamenTerrain",
                    vector_options=VectorMapOptions(
                        stroke_color="#3a4120",
                        fill_color="#c9c29a",
                        background_color="#ece8d4",
                        stroke_width=1.6
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=7,
                    color="#4b5320",
                    shape="triangle",
                    halo=False,
                    border_color="#f1ecd3",
                    border_size=1,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="vectoriel",
                    appear_animation=True,
                    **parcours(
                        {
                            "size": 12,
                            "numbers": "day",
                            "colors": {
                                "find": "#4b5320", "lab": "#b08d57",
                                "dnf": "#8a8a7a", "place": "#7a3b1d",
                                "base": "#2f3324",
                            },
                            "plan_line": "solid",
                            "trail_color": "#c99a2e",
                            "trail_width": 4,
                            "play_past": "dim",
                        },
                        {
                            "fixed": "top",
                            "design": "banner",
                            "font": "condensed",
                            "size": 15,
                            "code": True,
                            "container": True,
                            "favorites": False,
                            "text_color": "#f1ecd3",
                            "background_color": "#3a4120",
                            "background_opacity": 92,
                            "accent": "fixed",
                            "accent_color": "#d4a72c",
                        },
                        # Au tiers bas : la fiche est en haut, et le centre
                        # est la place de la tête du géocacheur.
                        {
                            "follow_info": False,
                            "design": "band",
                            "font": "condensed",
                            "position": "bottom",
                            "uppercase": True,
                            "title_accent": True,
                            "text_color": "#f1ecd3",
                            "background_color": "#3a4120",
                            "background_opacity": 90,
                            "accent_color": "#d4a72c",
                        },
                    )
                ),
                flash=FlashOptions(
                    mode="triangle",
                    duration=700,
                    size=40,
                    color="#d4a72c",
                    color_type="fix"
                ),
                infos=build_infos(
                    "AMMO BOX",
                    """
                    color: #f1ecd3;
                    background: rgba(58, 65, 32, 0.94);
                    padding: 9px 16px;
                    border-radius: 3px;
                    border: 2px solid #d4a72c;
                    font-weight: 800;
                    text-transform: uppercase;
                    letter-spacing: 3px;
                    box-shadow: 0 8px 20px rgba(30, 33, 16, 0.3);
                    """,
                    """
                    color: #f1ecd3;
                    background: rgba(58, 65, 32, 0.88);
                    padding: 7px 12px;
                    border-radius: 3px;
                    border-left: 4px solid #d4a72c;
                    text-transform: uppercase;
                    letter-spacing: 1px;
                    font-variant-numeric: tabular-nums;
                    """
                )
            ),

            # « GPSr » : l'écran d'un GPS de randonnée. Gris du Toner clair,
            # vert d'écran LCD, police mono ; ni numéros ni ligne du plan —
            # la trace seule, avec un cadran de données fixe dans le coin.
            "GPSr": MapProfile(
                name="GPSr",
                map=MapOptions(
                    tile_provider="stamenToner",
                    vector_options=VectorMapOptions(
                        stroke_color="#1d2b12",
                        fill_color="#b5c48f",
                        background_color="#c7d3a3",
                        stroke_width=1.2
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=5,
                    color="#1d2b12",
                    shape="circle",
                    halo=False,
                    border_color="#c7d3a3",
                    border_size=1,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="vectoriel",
                    **parcours(
                        {
                            "size": 8,
                            "numbers": "none",
                            "colors": {
                                "find": "#1d2b12", "lab": "#4f6b2a",
                                "dnf": "#7d8a6a", "place": "#30441a",
                                "base": "#111a0a",
                            },
                            "plan_line": "none",
                            "trail_color": "#2f5d1e",
                            "trail_width": 3,
                            "play_preview": True,
                            "emphasis": {"favorite": {"mark": False, "effect": "none"}},
                        },
                        {
                            "fixed": "top_right",
                            "design": "card",
                            "font": "mono",
                            "size": 13,
                            "code": True,
                            "favorites": False,
                            "two_lines": True,
                            "text_color": "#1d2b12",
                            "background_color": "#c7d3a3",
                            "background_opacity": 96,
                            "accent": "fixed",
                            "accent_color": "#1d2b12",
                        },
                        {
                            "follow_info": False,
                            "design": "box",
                            "font": "mono",
                            "size": 90,
                            "uppercase": True,
                            "text_color": "#1d2b12",
                            "background_color": "#c7d3a3",
                            "background_opacity": 94,
                            "accent_color": "#1d2b12",
                        },
                    )
                ),
                # « Écho » : le signal qui se propage depuis la position.
                flash=FlashOptions(
                    mode="echo",
                    duration=900,
                    size=40,
                    color="#2f5d1e",
                    color_type="fix"
                ),
                infos=build_infos(
                    "GPSr",
                    """
                    color: #1d2b12;
                    background: rgba(199, 211, 163, 0.96);
                    padding: 8px 14px;
                    border-radius: 6px;
                    border: 2px solid #1d2b12;
                    font-family: Consolas, monospace;
                    font-weight: 700;
                    letter-spacing: 1px;
                    box-shadow: inset 0 0 12px rgba(29, 43, 18, 0.25);
                    """,
                    """
                    color: #1d2b12;
                    background: rgba(199, 211, 163, 0.94);
                    padding: 7px 12px;
                    border-radius: 6px;
                    border: 1px solid #1d2b12;
                    font-family: Consolas, monospace;
                    font-variant-numeric: tabular-nums;
                    """
                )
            ),

            # « Coups de cœur » : les points favoris DONNÉS. Les étapes
            # restent grises et discrètes ; seules celles qui ont reçu un PF
            # portent le cœur, lancent l'envol de cœurs et ouvrent la fiche
            # (filtre `favorites`).
            "Coups de cœur": MapProfile(
                name="Coups de cœur",
                map=MapOptions(
                    tile_provider="OSM",
                    vector_options=VectorMapOptions(
                        stroke_color="#495057",
                        fill_color="#f1f3f5",
                        background_color="#ffffff",
                        stroke_width=1.4
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=6,
                    color="#e64980",
                    shape="circle",
                    halo=True,
                    border_color="#ffffff",
                    border_size=1,
                    fill_color_type="gc",
                    border_color_type="fix",
                    mode="vectoriel",
                    recent_glow_days=30,
                    **parcours(
                        {
                            "size": 10,
                            "colors": {
                                "find": "#868e96", "lab": "#adb5bd",
                                "dnf": "#ced4da", "place": "#495057",
                                "base": "#343a40",
                            },
                            "trail_color": "#e64980",
                            "trail_opacity": 85,
                            "play_past": "dim",
                        },
                        {
                            "near": "current",
                            "filter": "favorites",
                            "design": "card",
                            "font": "sans",
                            "size": 15,
                            "dt": False,
                            "finds": True,
                            "duration": 5,
                            "text_color": "#212529",
                            "background_opacity": 96,
                            "accent": "fixed",
                            "accent_color": "#e64980",
                        },
                        {"title_accent": True},
                    )
                ),
                flash=FlashOptions(
                    mode="sparkle",
                    duration=800,
                    size=44,
                    color="#e64980",
                    color_type="fix"
                ),
                infos=build_infos(
                    "Coups de cœur",
                    """
                    color: #ffffff;
                    background: rgba(230, 73, 128, 0.92);
                    padding: 10px 18px;
                    border-radius: 14px;
                    font-weight: 800;
                    letter-spacing: 0.4px;
                    box-shadow: 0 10px 24px rgba(230, 73, 128, 0.28);
                    """,
                    """
                    color: #212529;
                    background: rgba(255, 255, 255, 0.94);
                    padding: 8px 14px;
                    border-radius: 12px;
                    border-left: 4px solid #e64980;
                    font-variant-numeric: tabular-nums;
                    """
                )
            ),

            # Thèmes du mode Évolution (EXAMPLES_VERSION 4) : des dizaines de
            # milliers de caches à l'écran. Points de 1 ou 2 px sans contour,
            # flashs petits et brefs — plusieurs dizaines peuvent partir sur la
            # même image. Les trois premiers déclinent des thèmes du mode
            # principal : « Default », « Black » et « Encre & Papier ».
            "Évolution Classique": MapProfile(
                name="Évolution Classique",
                mode=PROFILE_MODE_EVOLUTION,
                map=MapOptions(
                    tile_provider="OSM",
                    vector_options=VectorMapOptions(
                        stroke_color="#64748b",
                        fill_color="#e2e8f0",
                        background_color="#f8fafc",
                        stroke_width=1.0
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=2,
                    color="#d32f2f",
                    shape="circle",
                    halo=False,
                    border_color="#ffffff",
                    border_size=0,
                    fill_color_type="gc",
                    border_color_type="fix",
                    mode="vectoriel"
                ),
                flash=FlashOptions(
                    mode="circle",
                    duration=400,
                    size=16,
                    color="#f59e0b",
                    color_type="gc",
                    disappear=DisappearFlashOptions(mode="implode", size=12, color="#616161")
                ),
                infos=build_infos(
                    "Évolution des géocaches",
                    """
                    color: #ffffff;
                    background: rgba(15, 23, 42, 0.78);
                    padding: 10px 16px;
                    border-radius: 999px;
                    font-weight: 700;
                    letter-spacing: 0.4px;
                    box-shadow: 0 10px 25px rgba(15, 23, 42, 0.24);
                    """,
                    """
                    color: #0f172a;
                    background: rgba(255, 255, 255, 0.88);
                    padding: 8px 12px;
                    border-radius: 10px;
                    border: 1px solid rgba(148, 163, 184, 0.5);
                    box-shadow: 0 8px 18px rgba(15, 23, 42, 0.12);
                    """
                )
            ),

            "Évolution Black": MapProfile(
                name="Évolution Black",
                mode=PROFILE_MODE_EVOLUTION,
                map=MapOptions(
                    tile_provider="vectorMap",
                    vector_options=VectorMapOptions(
                        stroke_color="#fafafa",
                        fill_color="#000000",
                        background_color="#4d4c4c",
                        stroke_width=1.6
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=1,
                    color="#8b3a2e",
                    shape="circle",
                    halo=False,
                    border_color="#f6f0e3",
                    border_size=0,
                    fill_color_type="gc",
                    border_color_type="gc",
                    mode="vectoriel"
                ),
                flash=FlashOptions(
                    mode="sparkle",
                    duration=400,
                    size=6,
                    color="#fbff00",
                    color_type="fix",
                    disappear=DisappearFlashOptions(mode="implode", size=10, color="#9E9E9E")
                ),
                infos=build_infos(
                    "Black Geocaching",
                    """
                    color: #f8fafc;
                    background: rgba(11, 16, 32, 0.76);
                    padding: 8px 12px;
                    border-radius: 8px;
                    border-left: 3px solid #6ef2ff;
                    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
                    """,
                    """
                    color: #f8fafc;
                    background: rgba(11, 16, 32, 0.76);
                    padding: 8px 12px;
                    border-radius: 8px;
                    border-left: 3px solid #6ef2ff;
                    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
                    """
                )
            ),

            "Évolution Nuit": MapProfile(
                name="Évolution Nuit",
                mode=PROFILE_MODE_EVOLUTION,
                map=MapOptions(
                    tile_provider="vectorMap",
                    vector_options=VectorMapOptions(
                        stroke_color="#334155",
                        fill_color="#111827",
                        background_color="#030712",
                        stroke_width=1.0
                    ),
                    toner_options=TonerMapOptions(variant="dark")
                ),
                points=PointStyle(
                    size=1,
                    color="#fde047",
                    shape="circle",
                    halo=False,
                    border_color="#000000",
                    border_size=0,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="vectoriel",
                    recent_glow_days=30
                ),
                flash=FlashOptions(
                    mode="impulse",
                    duration=400,
                    size=12,
                    color="#fef9c3",
                    color_type="fix",
                    disappear=DisappearFlashOptions(mode="implode", size=10, color="#ef4444")
                ),
                infos=build_infos(
                    "ÉVOLUTION DES GÉOCACHES",
                    """
                    color: #fef9c3;
                    background: rgba(3, 7, 18, 0.78);
                    padding: 10px 18px;
                    border-radius: 999px;
                    border: 1px solid rgba(253, 224, 71, 0.5);
                    font-weight: 700;
                    letter-spacing: 1.6px;
                    """,
                    """
                    color: #e2e8f0;
                    background: rgba(3, 7, 18, 0.72);
                    padding: 8px 13px;
                    border-radius: 999px;
                    font-variant-numeric: tabular-nums;
                    """
                )
            ),

            "Évolution Encre": MapProfile(
                name="Évolution Encre",
                mode=PROFILE_MODE_EVOLUTION,
                map=MapOptions(
                    tile_provider="stamenToner",
                    vector_options=VectorMapOptions(
                        stroke_color="#292524",
                        fill_color="#e7e5e4",
                        background_color="#fafaf9",
                        stroke_width=1.0
                    ),
                    toner_options=TonerMapOptions(variant="light")
                ),
                points=PointStyle(
                    size=2,
                    color="#1c1917",
                    shape="circle",
                    halo=False,
                    border_color="#ffffff",
                    border_size=0,
                    fill_color_type="fix",
                    border_color_type="fix",
                    mode="vectoriel"
                ),
                flash=FlashOptions(
                    mode="none",
                    duration=400,
                    size=12,
                    color="#1c1917",
                    color_type="none",
                    disappear=DisappearFlashOptions(mode="none", size=10, color="#9E9E9E")
                ),
                infos=build_infos(
                    "ÉVOLUTION DES GÉOCACHES",
                    """
                    color: #1c1917;
                    background: rgba(250, 250, 249, 0.94);
                    padding: 9px 14px;
                    border-radius: 2px;
                    border: 1px solid #292524;
                    font-family: Georgia;
                    font-weight: 700;
                    letter-spacing: 1.4px;
                    """,
                    """
                    color: #292524;
                    background: rgba(250, 250, 249, 0.92);
                    padding: 7px 11px;
                    border-radius: 2px;
                    border-bottom: 2px solid #292524;
                    font-variant-numeric: tabular-nums;
                    """
                )
            ),
        }
        return example_profiles

    def _blank_profile(self, mode: str) -> MapProfile:
        """Thème aux valeurs par défaut de `mode` (création, réinitialisation).

        Les défauts de MapProfile sont ceux du mode principal (points de 8 px) ;
        un thème Évolution part du thème d'exemple de premier lancement.
        """
        if mode == PROFILE_MODE_EVOLUTION:
            return self._example_profile_definitions()[FIRST_LAUNCH_EVOLUTION_PROFILE]
        return MapProfile()

    def _create_example_profiles(self, only: Optional[set] = None) -> None:
        """Crée des profils d'exemple (tous, ou seulement ceux nommés dans `only`)"""
        # Créer chaque profil s'il n'existe pas déjà
        for profile_name, profile_data in self._example_profile_definitions().items():
            if only is not None and profile_name not in only:
                continue
            profile_path = self._profile_path(profile_name)
            if not profile_path.exists():
                self.save_profile(profile_data)

    # App settings
    def get_app_settings(self) -> AppSettings:
        with self._app_settings_lock:
            data = read_json(SETTINGS_PATH)
            settings = coerce_settings(data)

            # Si un profil pointé n'existe plus (ex: après suppression des fichiers de profils),
            # on nettoie la référence pour éviter des erreurs 404 récurrentes au démarrage.
            # Les deux références sont examinées avant l'écriture : une seule
            # sauvegarde, même si les deux pointent sur le profil supprimé.
            # Une référence vers un thème de l'autre mode est effacée de la
            # même façon : la page le chargerait sans pouvoir le montrer dans
            # sa liste.
            stale = False
            for attr, mode in PROFILE_REF_SETTINGS:
                uid = getattr(settings, attr)
                if uid and self.get_profile_mode_by_uid(uid) != mode:
                    logging.warning("Thème référencé par %s introuvable (uid=%s), réinitialisation.", attr, uid)
                    setattr(settings, attr, None)
                    stale = True
            if stale:
                self.save_app_settings(settings)

            return settings

    def save_app_settings(self, settings: AppSettings) -> None:
        with self._app_settings_lock:
            write_json(SETTINGS_PATH, asdict(settings))

    def update_app_settings(self, mutate: Callable[[AppSettings], AppSettings]) -> AppSettings:
        """Lit, transforme et réécrit les préférences globales sans interruption.

        À utiliser dès qu'une écriture dépend de l'état déjà enregistré — soit
        toute écriture partielle, puisque les champs absents de la requête sont
        repris de l'existant. `mutate` reçoit les préférences courantes et
        renvoie celles à écrire ; elle est appelée verrou tenu, donc courte et
        sans entrée/sortie autre que celles du gestionnaire.
        """
        with self._app_settings_lock:
            updated = mutate(self.get_app_settings())
            self.save_app_settings(updated)
            return updated

    def reset_app_settings(self) -> None:
        """Remet les préférences au défaut, sans détruire ce qui n'en est pas.

        Hors périmètre de la réinitialisation, parce que ce ne sont pas des
        préférences d'affichage que l'on « règle » mais des identifiants, des
        choix de vie privée ou du contenu construit — les perdre serait soit
        impossible à ressaisir, soit un tort silencieux :

        - les flags internes de migration et repères de version ;
        - les jetons des favoris et les clés saisies à la main (Stadia,
          openrouteservice) : des identifiants de l'installation ;
        - les pseudos écartés de l'affichage : un choix de vie privée, la
          réinitialisation ne doit jamais les remettre au jour (la purge se
          fait dans la page Mes poses) ;
        - les panneaux de statistiques et les images posées sur la carte : du
          contenu construit par l'utilisateur (comme les tableaux de bord de
          la page Statistiques, qui vivent dans leur propre fichier) ;
        - le dossier vidéo : une configuration de l'installation, choisie par
          la boîte de dialogue système et vérifiée côté serveur — pas un
          champ de formulaire (le reste des réglages d'enregistrement repart
          au défaut).

        Le test `test_every_appsettings_field_is_classified` impose de classer
        tout champ ajouté à AppSettings — l'oubli de ce tri est ce qui a
        longtemps détruit la clé ORS à la première réinitialisation.
        """
        def build(current: AppSettings) -> AppSettings:
            fresh = AppSettings()
            # Champs déclarés « preserve » dans la table : identifiants de
            # l'installation (jetons des favoris, clé Stadia — les régénérer
            # casserait les favoris déjà installés ou obligerait à ressaisir),
            # flags internes de migration (un reset ne doit ni faire revenir
            # les profils d'exemple supprimés, ni rejouer les notes de
            # version), choix de vie privée (ne jamais remettre au jour un
            # pseudo écarté) et contenu construit (panneaux, images). Copie
            # profonde : le réglage réinitialisé ne doit pas partager ses
            # listes avec l'ancien état.
            for spec in PREF_SPECS:
                if spec.reset == "preserve":
                    setattr(fresh, spec.name, copy.deepcopy(getattr(current, spec.name)))
            # Préservations partielles (champs déclarés « partial ») : la clé
            # openrouteservice, même règle que la clé Stadia — seule valeur
            # conservée du bloc, activation et fournisseur repartent au défaut.
            ors_key = current.parcours_routing.get("ors_key")
            if isinstance(ors_key, str) and ors_key:
                fresh.parcours_routing = {**fresh.parcours_routing, "ors_key": ors_key}
            # Le dossier vidéo est une configuration de l'installation, choisie
            # par la boîte de dialogue système et vérifiée côté serveur — pas
            # un champ de formulaire. Le reste des réglages repart au défaut.
            fresh.recording.output_dir = current.recording.output_dir
            return fresh

        self.update_app_settings(build)

    # Profiles
    @staticmethod
    def _profile_file_key(name: str) -> str:
        """Nom de fichier (sans extension) correspondant à un nom de profil.

        Ne conserve que les caractères alphanumériques, '-' et '_' : deux noms qui
        se réduisent à la même clé partagent le même fichier ("Mon Profil" et
        "MonProfil"). La modale de nom reproduit cette règle pour montrer la
        collision à la saisie (cf. profileNameKey() dans static/js/profiles.js).

        La correspondance avec les fichiers est aussi insensible à la casse —
        par construction, pas par la clé elle-même : _profile_path retombe sur
        le fichier existant qui ne diffère que par la casse, ce qui reproduit
        le comportement des systèmes de fichiers Windows/macOS sous Linux.
        Un renommage qui ne change que la casse garde donc le même fichier.

        Peut être vide : c'est à l'appelant de refuser un tel nom (voir
        _require_valid_profile_name) plutôt que de le laisser retomber sur un
        fichier générique qui écraserait un profil existant.
        """
        return "".join(c for c in name if c.isalnum() or c in ("-", "_"))

    def _require_valid_profile_name(self, name: str) -> str:
        """Valide un nom fourni par l'utilisateur et retourne sa forme nettoyée."""
        name = (name or "").strip()
        if not self._profile_file_key(name):
            raise InvalidProfileNameError(
                _tr("Le nom '%(name)s' ne contient aucun caractère utilisable "
                    "(au moins une lettre ou un chiffre est nécessaire)", name=name)
            )
        return name

    def _profile_path(self, name: str) -> Path:
        path = PROFILES_DIR / f"{self._profile_file_key(name) or 'Default'}.json"
        if not path.exists() and PROFILES_DIR.is_dir():
            # Sous un système de fichiers sensible à la casse, "default" et
            # "Default" désigneraient deux fichiers alors que Windows/macOS les
            # confondent : retomber sur le fichier existant qui ne diffère que
            # par la casse évite de créer un doublon.
            try:
                with os.scandir(PROFILES_DIR) as it:
                    for entry in it:
                        if entry.name.casefold() == path.name.casefold():
                            return PROFILES_DIR / entry.name
            except OSError:
                pass
        return path

    def list_profiles(self, mode: Optional[str] = None) -> List[str]:
        """Noms des thèmes (pas des fichiers) ; ceux de `mode` seulement s'il est donné."""
        self._ensure_profile_cache()
        if mode is None:
            return sorted(self._name_to_path_cache)
        return sorted(name for name, m in self._name_to_mode_cache.items() if m == mode)

    def list_profiles_with_modes(self) -> List[dict]:
        """Tous les thèmes avec leur mode : `[{"name": ..., "mode": ...}]`.

        Les noms sont uniques tous modes confondus (un fichier par nom) : une
        page a besoin de ceux de l'autre mode pour signaler une collision.
        """
        self._ensure_profile_cache()
        return [{"name": name, "mode": self._name_to_mode_cache[name]} for name in sorted(self._name_to_mode_cache)]

    def load_profile(self, name: str) -> MapProfile:
        path = self._profile_path(name)
        if not path.exists():
            raise FileNotFoundError(_tr("Thème '%(name)s' introuvable", name=name))
        return coerce_profile(read_json(path))

    def load_profile_by_uid(self, uid: str) -> MapProfile:
        """Charge un profil par son UUID"""
        # Utiliser le cache uid→path
        self._ensure_profile_cache()
        profile_path = self._uid_to_path_cache.get(uid)
        if profile_path and profile_path.exists():
            try:
                profile_data = json.loads(profile_path.read_text(encoding="utf-8"))
                return coerce_profile(profile_data)
            except Exception as e:
                logging.warning("Erreur lors de la lecture du profil %s: %s", profile_path, e)
                # Fallback: reconstruire le cache et réessayer une fois
                self._build_profile_cache()
                profile_path = self._uid_to_path_cache.get(uid)
                if profile_path and profile_path.exists():
                    profile_data = json.loads(profile_path.read_text(encoding="utf-8"))
                    return coerce_profile(profile_data)
        
        raise FileNotFoundError(_tr("Aucun thème trouvé avec l'UUID: %(uid)s", uid=uid))

    def get_profile_name_by_uid(self, uid: str) -> Optional[str]:
        """Retourne le nom d'un profil par son UUID (sans relire le fichier)"""
        self._ensure_profile_cache()
        return self._uid_to_name_cache.get(uid)

    def get_profile_mode_by_uid(self, uid: str) -> Optional[str]:
        """Mode d'un thème par son UUID, None s'il n'existe pas."""
        self._ensure_profile_cache()
        return self._uid_to_mode_cache.get(uid)

    @_profiles_locked
    def save_profile(self, profile: MapProfile) -> None:
        write_json(self._profile_path(profile.name), asdict(profile))
        self._invalidate_profile_cache()

    def is_name_available(self, name: str, exclude_uid: Optional[str] = None) -> bool:
        """Vérifie si un nom de profil est libre.

        Un nom est considéré pris si le fichier sanitizé correspondant existe déjà,
        sauf si ce fichier appartient au profil `exclude_uid` (renommage cosmétique
        d'un profil vers un nom qui sanitize vers le même fichier que l'actuel).
        """
        path = self._profile_path(name)
        if not path.exists():
            return True
        if exclude_uid is None:
            return False
        return read_json(path).get("uid") == exclude_uid

    @_profiles_locked
    def create_profile(self, name: str, base: Optional[str] = None, mode: str = PROFILE_MODE_MAIN) -> MapProfile:
        name = self._require_valid_profile_name(name)
        mode = _coerce_choice(mode, PROFILE_MODES, PROFILE_MODE_MAIN)
        if not self.is_name_available(name):
            raise ValueError(_tr("Un thème nommé '%(name)s' existe déjà", name=name))
        if base and self._profile_path(base).exists():
            prof = self.load_profile(base)
        else:
            prof = self._blank_profile(mode)
        prof.name = name
        prof.uid = uuid.uuid4().hex
        prof.mode = mode
        self.save_profile(prof)
        return prof

    @_profiles_locked
    def rename_profile(self, old_name: str, new_name: str) -> MapProfile:
        """Renomme un profil de façon atomique (conserve son UUID).

        Écrit d'abord le nouveau fichier puis supprime l'ancien, sauf si les deux
        noms sanitizent vers le même fichier (auquel cas il n'y a rien à supprimer).
        """
        old_path = self._profile_path(old_name)
        if not old_path.exists():
            raise FileNotFoundError(_tr("Thème '%(name)s' introuvable", name=old_name))

        new_name = self._require_valid_profile_name(new_name)
        prof = coerce_profile(read_json(old_path))
        if new_name != prof.name and not self.is_name_available(new_name, exclude_uid=prof.uid):
            raise ValueError(_tr("Un thème nommé '%(name)s' existe déjà", name=new_name))

        prof.name = new_name
        new_path = self._profile_path(new_name)
        self.save_profile(prof)
        if new_path != old_path and old_path.exists():
            self._remove_profile_file(old_path)
        return prof

    @_profiles_locked
    def duplicate_profile(self, name: str, new_name: str) -> MapProfile:
        if not self._profile_path(name).exists():
            raise ValueError(_tr("Thème source '%(name)s' introuvable", name=name))
        new_name = self._require_valid_profile_name(new_name)
        prof = self.load_profile(name)
        prof.name = self._generate_unique_name(new_name)
        prof.uid = uuid.uuid4().hex
        self.save_profile(prof)
        return prof

    @_profiles_locked
    def copy_profile_to_mode(self, name: str, target_mode: str, new_name: str) -> MapProfile:
        """Copie un thème dans l'autre mode, tailles ramenées à son échelle.

        Une copie et non un déplacement : l'original reste disponible dans son
        mode, inchangé (voir convert_profile_for_mode pour ce qui est adapté).
        """
        if target_mode not in PROFILE_MODES:
            raise ValueError(_tr("Mode de thème inconnu"))
        prof = self.load_profile(name)  # FileNotFoundError si absent
        if prof.mode == target_mode:
            raise ValueError(_tr("Le thème '%(name)s' appartient déjà à ce mode", name=name))
        new_name = self._require_valid_profile_name(new_name)
        convert_profile_for_mode(prof, target_mode)
        prof.name = self._generate_unique_name(new_name)
        prof.uid = uuid.uuid4().hex
        self.save_profile(prof)
        return prof

    @_profiles_locked
    def delete_profile(self, name: str) -> None:
        # Une suppression sur un profil absent est signalée (comme load_profile
        # et rename_profile) : sans cela l'appelant croit avoir supprimé un
        # profil qui n'a jamais existé, ce qui masque une désynchronisation
        # entre la liste affichée et le disque.
        path = self._profile_path(name)
        if not path.exists():
            raise FileNotFoundError(_tr("Thème '%(name)s' introuvable", name=name))
        self._remove_profile_file(path)

    def _remove_profile_file(self, path: Path) -> None:
        # Le .bak laissé par atomic_write() part avec son thème : sinon il
        # reste indéfiniment dans le dossier, invisible (list_profiles ne lit
        # que les *.json) et jamais réutilisé.
        path.unlink()
        backup_path(path).unlink(missing_ok=True)
        self._invalidate_profile_cache()

    @_profiles_locked
    def reset_profile(self, name: str) -> MapProfile:
        """Remet un thème à son état d'origine, sous le même nom et le même uid.

        Un thème d'exemple retrouve sa définition d'origine, les autres les
        valeurs par défaut. L'uid est conservé : un uid neuf rendait orphelines
        les références de settings.json (thème par défaut, dernier thème
        actif), que get_app_settings() effaçait alors sans rien dire.
        """
        current = self.load_profile(name)  # FileNotFoundError si absent
        prof = self._example_profile_definitions().get(current.name)
        # Un thème de l'utilisateur peut porter le nom d'un exemple de l'autre
        # mode (après suppression de celui-ci) : il n'en reprend pas le design.
        if prof is None or prof.mode != current.mode:
            prof = self._blank_profile(current.mode)
        prof.name = current.name
        prof.uid = current.uid
        prof.mode = current.mode
        self.save_profile(prof)
        return prof

    # ---------- Import/Export utilitaires ----------
    def _name_exists(self, name: str) -> bool:
        return self._profile_path(name).exists()

    def _uid_exists(self, uid: str) -> bool:
        self._ensure_profile_cache()
        return uid in self._uid_to_path_cache

    def _generate_unique_name(self, base_name: str) -> str:
        if not self._name_exists(base_name):
            return base_name
        idx = 1
        while True:
            candidate = f"{base_name} ({idx})"
            if not self._name_exists(candidate):
                return candidate
            idx += 1

    def _profile_to_dict(self, prof: MapProfile) -> dict:
        """Convertit un MapProfile en dictionnaire pour l'API/export."""
        return {
            'version': prof.version,
            'name': prof.name,
            'uid': prof.uid,
            'mode': prof.mode,
            'map': {
                'tile_provider': prof.map.tile_provider,
                'vector_options': {
                    'stroke_color': prof.map.vector_options.stroke_color,
                    'fill_color': prof.map.vector_options.fill_color,
                    'background_color': prof.map.vector_options.background_color,
                    'stroke_width': prof.map.vector_options.stroke_width,
                },
                'toner_options': {
                    'variant': prof.map.toner_options.variant,
                },
            },
            'points': {
                'size': prof.points.size,
                'color': prof.points.color,
                'shape': prof.points.shape,
                'halo': prof.points.halo,
                'border_color': prof.points.border_color,
                'border_size': prof.points.border_size,
                'fill_color_type': prof.points.fill_color_type,
                'border_color_type': prof.points.border_color_type,
                'mode': prof.points.mode,
                'icon_set': prof.points.icon_set,
                'icon_size': prof.points.icon_size,
                'appear_animation': prof.points.appear_animation,
                'recent_glow_days': prof.points.recent_glow_days,
                'owner_shape': prof.points.owner_shape,
                'owner_border_color': prof.points.owner_border_color,
                'owner_border_width': prof.points.owner_border_width,
                'dnf_shape': prof.points.dnf_shape,
                'dnf_color': prof.points.dnf_color,
                'dnf_border_color': prof.points.dnf_border_color,
                'dnf_border_width': prof.points.dnf_border_width,
                'dnf_icon': prof.points.dnf_icon,
                'poses_effects': copy.deepcopy(prof.points.poses_effects),
                'poses_names': copy.deepcopy(prof.points.poses_names),
                'parcours_style': copy.deepcopy(prof.points.parcours_style),
                'parcours_info': copy.deepcopy(prof.points.parcours_info),
                'parcours_cards': copy.deepcopy(prof.points.parcours_cards),
            },
            'flash': {
                'mode': prof.flash.mode,
                'duration': prof.flash.duration,
                'size': prof.flash.size,
                'color': prof.flash.color,
                'color_type': prof.flash.color_type,
                'border_color': prof.flash.border_color,
                'border_color_type': prof.flash.border_color_type,
                'disappear': {
                    'mode': prof.flash.disappear.mode,
                    'size': prof.flash.disappear.size,
                    'color': prof.flash.disappear.color,
                    'color_type': prof.flash.disappear.color_type,
                    'border_color': prof.flash.disappear.border_color,
                    'border_color_type': prof.flash.disappear.border_color_type,
                },
                'dnf': {
                    'mode': prof.flash.dnf.mode,
                    'size': prof.flash.dnf.size,
                    'color': prof.flash.dnf.color,
                    'color_type': prof.flash.dnf.color_type,
                    'border_color': prof.flash.dnf.border_color,
                    'border_color_type': prof.flash.dnf.border_color_type,
                },
                'dnf_found': {
                    'mode': prof.flash.dnf_found.mode,
                    'size': prof.flash.dnf_found.size,
                    'color': prof.flash.dnf_found.color,
                    'color_type': prof.flash.dnf_found.color_type,
                    'border_color': prof.flash.dnf_found.border_color,
                    'border_color_type': prof.flash.dnf_found.border_color_type,
                },
                'events': {kind: dict(value) for kind, value in prof.flash.events.items()},
                'owner': {kind: dict(value) for kind, value in prof.flash.owner.items()},
            },
            'infos': {
                'title': {
                    'display': prof.infos.title.display,
                    'text': prof.infos.title.text,
                },
                'number_of_caches': prof.infos.number_of_caches,
                'current_date': prof.infos.current_date,
                'legend': prof.infos.legend,
                'title_css': prof.infos.title_css,
                'infos_css': prof.infos.infos_css,
            },
            'trail': {
                'enabled': prof.trail.enabled,
                'routing': prof.trail.routing,
                'cluster_km': prof.trail.cluster_km,
                'jump_km': prof.trail.jump_km,
                'jump_style': prof.trail.jump_style,
                'curve': prof.trail.curve,
                'color': prof.trail.color,
                'width': prof.trail.width,
                'opacity': prof.trail.opacity,
                'line_style': prof.trail.line_style,
                'effect': prof.trail.effect,
                'head': prof.trail.head,
                'persist_days': prof.trail.persist_days,
            },
            'zones': asdict(prof.zones),
        }

    def export_profile_payload(self, name: str, app_version: str) -> dict:
        prof = self.load_profile(name)
        profile_dict = self._profile_to_dict(prof)
        
        payload = {
            "$schema": "mygcflow.profile.v1",
            "kind": "profile",
            "app": APP_NAME,
            "app_version": app_version,
            "profile": profile_dict,
        }
        return payload

    @_profiles_locked
    def import_profile_payload(self, payload: dict) -> MapProfile:
        """Importe un profil depuis un payload JSON validé. Retourne le profil sauvegardé."""
        if not isinstance(payload, dict):
            raise ValueError(_tr("Payload invalide"))
        # "gcmap.profile.v1" : profils exportés avant le changement de nom.
        if payload.get("$schema") not in ("mygcflow.profile.v1", "gcmap.profile.v1")                 or payload.get("kind") != "profile":
            raise ValueError(_tr("Fichier de thème invalide (détrompeur manquant)"))

        prof_dict = payload.get("profile")
        if not isinstance(prof_dict, dict):
            raise ValueError(_tr("Section 'profile' manquante"))

        prof = coerce_profile(prof_dict)

        # Gérer conflits de nom. Un nom sans caractère utilisable (« !!! », ou
        # autre chose qu'un texte) retomberait sur le fichier générique
        # Default.json : on lui substitue un nom neutre.
        raw_name = prof.name.strip() if isinstance(prof.name, str) else ""
        if not self._profile_file_key(raw_name):
            raw_name = "Imported"
        prof.name = self._generate_unique_name(raw_name)

        # Gérer collisions d'UUID
        if not prof.uid or self._uid_exists(prof.uid):
            prof.uid = uuid.uuid4().hex

        self.save_profile(prof)
        return prof


_settings_manager_singleton: Optional["SettingsManager"] = None


def get_settings_manager() -> "SettingsManager":
    """Retourne l'instance partagée de SettingsManager.

    Instancier plusieurs SettingsManager fait vivre plusieurs caches
    uid->path indépendants : une modification via l'un ne se répercute pas
    sur les autres, ce qui peut faire échouer un load_profile_by_uid juste
    après une écriture faite ailleurs. Un singleton évite cette désynchro.
    """
    global _settings_manager_singleton
    if _settings_manager_singleton is None:
        _settings_manager_singleton = SettingsManager()
    return _settings_manager_singleton

