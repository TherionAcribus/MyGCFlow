"""Apparence des étapes et du trait de la page Parcours (docs/parcours.md).

Bloc du thème `points.parcours_style` :

- rendu des étapes, le même au repos et pendant la lecture : pastilles du
  parcours (couleur par nature d'étape, points du thème masqués) ou points
  du thème (numéro en petite pastille à côté) ;
- étapes : rayon des pastilles, numérotation (sur tout le parcours, par
  journée, aucune) et couleur — par nature d'étape, par journée (palette
  `day_palette`, modifiable, DAY_PALETTE par défaut) ou par type de cache
  (couleurs Geocaching) ; les lieux et les bases gardent la leur dans tous
  les cas ;
- ligne du plan entre les étapes d'une journée : pointillés, pleine, aucune ;
- trait de la lecture (et de la vidéo) : couleur unique, celle de chaque
  journée, celle de chaque mode de transport (`mode_colors` : à pied,
  vélo, voiture, avion) ou celle de la température relevée — avec légende
  de l'échelle pendant la lecture (`temperature_legend`) — épaisseur,
  opacité. Le géocacheur en prend la couleur ;
- pendant la lecture (rendu « pastilles » pour les deux derniers) : étape
  en cours entourée d'un anneau qui pulse, étapes passées atténuées
  (toutes, ou celles des journées précédentes), aperçu pâle des étapes à
  venir de la journée ;
- mise en avant (`emphasis`) des étapes où un PF a été donné (`favorite`)
  et des DNF (`dnf`), chacune optionnelle : pastille marquée d'un symbole,
  halo ou anneau, pastille agrandie, et effet à l'arrivée pendant la
  lecture (envol, étincelles, onde, pulsation, tremblement) de durée et
  d'intensité réglables. Remplace les booléens `favorite_mark` /
  `favorite_burst` (avant le 2026-12-07), encore lus dans un thème qui n'a
  pas la mise en avant des PF.

Le trait du mode principal (`trail`) ne sert plus sur cette page :
le thème étant partagé, le régler ici ne change pas la page principale.

Copie JS : static/js/parcours_style.mjs ; tests/test_parcours_style.py écrit
la table dans tests/fixtures/parcours/parcours_style.json, que le test JS
compare à la sienne.
"""

from __future__ import annotations

import math
import re

KINDS = ("find", "lab", "dnf", "place", "base")
RENDERS = ("stops", "theme")
COLOR_BY = ("kind", "day", "type")

# Couleurs des journées par défaut (couleur par journée, trait aux couleurs
# des journées) : distinctes entre elles et des lieux / bases, assez foncées
# pour un numéro blanc et pour un numéro coloré sur fond blanc (DNF).
# Reprises au début au-delà de la dernière. La palette du thème
# (`day_palette`) en compte de PALETTE_SIZE[0] à PALETTE_SIZE[1].
PALETTE_SIZE = (2, 12)
DAY_PALETTE = (
    "#1971c2", "#e8590c", "#2f9e44", "#c2255c",
    "#0c8599", "#6741d9", "#5c940d", "#9c5221",
)
NUMBERS = ("trip", "day", "none")
PLAN_LINES = ("dashed", "solid", "none")
PLAY_PAST = ("normal", "dim", "dim_days")
# Couleur du trait : unique (`trail_color`), par journée (`day_palette`), par
# mode de transport (`mode_colors`). Remplace le booléen `trail_by_day`
# (avant le 2026-12-04), encore lu dans un thème qui n'a pas la clé.
TRAIL_COLOR_BY = ("single", "day", "mode", "temperature")
TRAVEL_MODES = ("walk", "bike", "car", "train", "ferry", "plane")

# Mise en avant des PF donnés et des DNF (`emphasis`).
EMPHASIS_KINDS = ("favorite", "dnf")
EMPHASIS_CHOICES = {
    "symbol": ("heart", "star", "cross", "question", "exclamation"),
    "halo": ("none", "glow", "ring"),
    "effect": ("none", "burst", "sparkle", "wave", "pulse", "shake"),
    "intensity": ("low", "normal", "high"),
}
# `grow` : agrandissement de la pastille (%) ; `duration` : durée de l'effet
# en quanta (dixièmes de seconde d'écran au rythme naturel).
EMPHASIS_RANGES = {"grow": (0, 60), "duration": (6, 40)}

RANGES = {
    "size": (7, 18),
    "trail_width": (1, 12),
    "trail_opacity": (10, 100),
}

_HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


def colors_defaults() -> dict:
    """Accent de l'app (trouvailles), ambre (Labs), gris (DNF), violet
    (lieux), anthracite (bases)."""
    return {
        "find": "#0072c6", "lab": "#f59f00", "dnf": "#868e96",
        "place": "#ae3ec9", "base": "#343a40",
    }


def mode_colors_defaults() -> dict:
    """Vert (à pied), orange (vélo), bleu (voiture), framboise (train),
    sarcelle (ferry), violet (avion)."""
    return {"walk": "#2f9e44", "bike": "#e8590c", "car": "#1971c2",
            "train": "#c2255c", "ferry": "#0c8599", "plane": "#6741d9"}


def emphasis_defaults() -> dict:
    """PF donnés : cœur rouge et envol de cœurs (le comportement d'avant la
    mise en avant réglable). DNF : rien — tout est à activer."""
    return {
        "favorite": {
            "mark": True, "symbol": "heart", "color": "#e03131", "halo": "none", "grow": 0,
            "effect": "burst", "duration": 12, "intensity": "normal",
        },
        "dnf": {
            "mark": False, "symbol": "cross", "color": "#f08c00", "halo": "none", "grow": 0,
            "effect": "none", "duration": 12, "intensity": "normal",
        },
    }


def parcours_style_defaults() -> dict:
    """Bloc du thème par défaut : pastilles du parcours au repos comme en
    lecture, numérotées sur tout le parcours."""
    return {
        "render": "stops",
        "size": 11,
        "numbers": "trip",
        "color_by": "kind",
        "colors": colors_defaults(),
        "plan_line": "dashed",
        "trail_color": "#00b8d4",
        "trail_color_by": "single",
        "temperature_legend": True,
        "mode_colors": mode_colors_defaults(),
        "day_palette": list(DAY_PALETTE),
        "trail_width": 3,
        "trail_opacity": 100,
        "play_current": True,
        "play_past": "normal",
        "play_preview": False,
        "emphasis": emphasis_defaults(),
    }


def _choice(value, allowed, default):
    return value if value in allowed else default


def _color(value, default):
    return value.lower() if isinstance(value, str) and _HEX_RE.match(value) else default


def _palette(value, default):
    """Couleurs valides, en minuscules, PALETTE_SIZE[1] au plus ; moins de
    PALETTE_SIZE[0] couleurs valides : `default`."""
    if not isinstance(value, (list, tuple)):
        return list(default)
    colors = [c.lower() for c in value if isinstance(c, str) and _HEX_RE.match(c)][:PALETTE_SIZE[1]]
    return colors if len(colors) >= PALETTE_SIZE[0] else list(default)


def _bool(value, default):
    return value if isinstance(value, bool) else default


def _int(value, default, low, high):
    if isinstance(value, bool):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if number != number:  # NaN
        return default
    return math.floor(max(low, min(high, number)) + 0.5)


def _trail_color_by(block: dict):
    """`trail_color_by` valide du bloc, sinon son ancien booléen
    `trail_by_day` (vrai : par journée, faux : unique), sinon None."""
    if block.get("trail_color_by") in TRAIL_COLOR_BY:
        return block["trail_color_by"]
    if isinstance(block.get("trail_by_day"), bool):
        return "day" if block["trail_by_day"] else "single"
    return None


def _int_or_none(value, low, high):
    if isinstance(value, bool) or value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number in (math.inf, -math.inf):
        return None
    return math.floor(max(low, min(high, number)) + 0.5)


def _emphasis_value(field: str, value):
    """Valeur normalisée d'un champ de mise en avant, None si invalide."""
    if field == "mark":
        return value if isinstance(value, bool) else None
    if field == "color":
        return _color(value, None)
    if field in EMPHASIS_CHOICES:
        return value if value in EMPHASIS_CHOICES[field] else None
    low, high = EMPHASIS_RANGES[field]
    return _int_or_none(value, low, high)


def _emphasis_legacy(block: dict, kind: str) -> dict:
    """Mise en avant des PF déduite des anciens booléens `favorite_mark` /
    `favorite_burst` (avant le 2026-12-07)."""
    if kind != "favorite":
        return {}
    out = {}
    if isinstance(block.get("favorite_mark"), bool):
        out["mark"] = block["favorite_mark"]
    if isinstance(block.get("favorite_burst"), bool):
        out["effect"] = "burst" if block["favorite_burst"] else "none"
    return out


def _emphasis_entry(block: dict, kind: str) -> dict:
    emphasis = block.get("emphasis")
    entry = emphasis.get(kind) if isinstance(emphasis, dict) else None
    return entry if isinstance(entry, dict) else {}


def _emphasis(src: dict, cur: dict) -> dict:
    """Champ par champ, la dernière valeur valide de : défaut, anciens
    booléens du bloc courant, sa mise en avant, anciens booléens du bloc
    reçu, sa mise en avant."""
    out = {}
    for kind, defaults in emphasis_defaults().items():
        layers = (_emphasis_legacy(cur, kind), _emphasis_entry(cur, kind),
                  _emphasis_legacy(src, kind), _emphasis_entry(src, kind))
        entry = {}
        for field, value in defaults.items():
            for layer in layers:
                candidate = _emphasis_value(field, layer.get(field))
                if candidate is not None:
                    value = candidate
            entry[field] = value
        out[kind] = entry
    return out


def coerce_parcours_style(raw, current: dict | None = None) -> dict:
    """Bloc normalisé : valeurs bornées, champs absents = valeur courante
    (défaut sinon)."""
    defaults = parcours_style_defaults()
    cur = current if isinstance(current, dict) else {}
    base = {**defaults, **{k: v for k, v in cur.items() if k in defaults}}
    src = raw if isinstance(raw, dict) else {}
    out = {
        "render": _choice(src.get("render"), RENDERS, base["render"]),
        "numbers": _choice(src.get("numbers"), NUMBERS, base["numbers"]),
        "color_by": _choice(src.get("color_by"), COLOR_BY, base["color_by"]),
        "trail_color_by": _trail_color_by(src) or _trail_color_by(cur) or defaults["trail_color_by"],
        "temperature_legend": _bool(
            src.get("temperature_legend"),
            _bool(base["temperature_legend"], defaults["temperature_legend"]),
        ),
        "plan_line": _choice(src.get("plan_line"), PLAN_LINES, base["plan_line"]),
        "trail_color": _color(src.get("trail_color"), base["trail_color"]),
        "day_palette": _palette(src.get("day_palette"), _palette(base["day_palette"], defaults["day_palette"])),
        "play_current": _bool(src.get("play_current"), _bool(base["play_current"], defaults["play_current"])),
        "play_past": _choice(src.get("play_past"), PLAY_PAST, base["play_past"]),
        "play_preview": _bool(src.get("play_preview"), _bool(base["play_preview"], defaults["play_preview"])),
        "emphasis": _emphasis(src, cur),
    }
    for key, (low, high) in RANGES.items():
        out[key] = _int(src.get(key), _int(base[key], defaults[key], low, high), low, high)
    colors_src = src.get("colors") if isinstance(src.get("colors"), dict) else {}
    colors_cur = base.get("colors") if isinstance(base.get("colors"), dict) else {}
    out["colors"] = {
        k: _color(colors_src.get(k), _color(colors_cur.get(k), defaults["colors"][k])) for k in KINDS
    }
    modes_src = src.get("mode_colors") if isinstance(src.get("mode_colors"), dict) else {}
    modes_cur = base.get("mode_colors") if isinstance(base.get("mode_colors"), dict) else {}
    out["mode_colors"] = {
        m: _color(modes_src.get(m), _color(modes_cur.get(m), defaults["mode_colors"][m])) for m in TRAVEL_MODES
    }
    return {key: out[key] for key in defaults}




def clean_parcours_style_sparse(value) -> dict | None:
    """Surcharges éparses d'un parcours (colonne `style`, défaut = bloc du
    thème) : chaque clé connue est gardée en forme normalisée — la coercion
    du patch seul borne les valeurs ; rien de valable → None (le parcours
    suit alors le thème)."""
    if not isinstance(value, dict):
        return None
    defaults = parcours_style_defaults()
    kept = {}
    for key, item in value.items():
        if key not in defaults:
            continue
        kept[key] = coerce_parcours_style({key: item}, {})[key]
    return kept or None
def parcours_style_table() -> dict:
    """Défauts, choix et bornes, comparés par le test JS."""
    return {
        "defaults": parcours_style_defaults(),
        "kinds": list(KINDS),
        "day_palette": list(DAY_PALETTE),
        "palette_size": list(PALETTE_SIZE),
        "choices": {"render": list(RENDERS), "color_by": list(COLOR_BY), "numbers": list(NUMBERS), "plan_line": list(PLAN_LINES),
                    "play_past": list(PLAY_PAST), "trail_color_by": list(TRAIL_COLOR_BY)},
        "travel_modes": list(TRAVEL_MODES),
        "ranges": {key: list(r) for key, r in RANGES.items()},
        "emphasis_kinds": list(EMPHASIS_KINDS),
        "emphasis_choices": {key: list(v) for key, v in EMPHASIS_CHOICES.items()},
        "emphasis_ranges": {key: list(r) for key, r in EMPHASIS_RANGES.items()},
        "rounding": {
            "size": [[10.5, 11], [12.5, 13], [12.49, 12]],
            "trail_width": [[2.5, 3], [4.5, 5], [4.49, 4]],
            "trail_opacity": [[54.5, 55], [92.5, 93], [92.49, 92]],
        },
        # Mise en avant : (bloc reçu, bloc courant, attendu), le test JS
        # vérifie le même résultat.
        "emphasis_cases": [
            [src, cur, _emphasis(src, cur)] for src, cur in _EMPHASIS_CASES
        ],
    }


# Cas de normalisation de la mise en avant partagés avec le test JS :
# anciens booléens, priorité du bloc reçu, valeurs invalides, bornes.
_EMPHASIS_CASES = (
    ({}, {}),
    ({"favorite_mark": False, "favorite_burst": False}, {}),
    ({"favorite_burst": True}, {"emphasis": {"favorite": {"effect": "wave"}}}),
    ({"favorite_burst": False, "emphasis": {"favorite": {"effect": "sparkle"}}}, {}),
    ({}, {"favorite_mark": False}),
    ({"emphasis": {"favorite": {"mark": True}}}, {"favorite_mark": False}),
    ({"emphasis": {"dnf": {"mark": True, "symbol": "question", "color": "#ABCDEF", "halo": "ring",
                           "grow": 33.5, "effect": "shake", "duration": 25, "intensity": "high"}}}, {}),
    ({"emphasis": {"dnf": {"mark": "yes", "symbol": "skull", "color": "red", "halo": 1,
                           "grow": 200, "effect": "explode", "duration": 2, "intensity": "max"}}},
     {"emphasis": {"dnf": {"halo": "glow", "duration": 30}}}),
    ({"emphasis": {"dnf": {"grow": -5, "duration": "18.5"}}}, {}),
    ({"emphasis": {"favorite": "heart", "dnf": None}}, {"emphasis": []}),
)
