"""Cartons de la lecture de la page Parcours (docs/parcours.md, « Cartons »).

Bloc du thème `points.parcours_cards` : ce que disent le carton d'ouverture,
les cartons de journée et le carton final, et leur apparence.

- Contenu, carton par carton : titre (nom du parcours, « Jour n »), dates,
  écart « n jours plus tard », météo (celle de la journée — portée par
  l'ouverture pour un parcours d'un jour —, lever et coucher du soleil du
  carton de journée, bilan météo du voyage du carton de fin), bilan (étapes,
  distance, journées — au choix), photo favorite, et une ligne libre pour
  l'ouverture et la fin. Les lignes
  décochées disparaissent et les suivantes remontent : la première ligne
  affichée prend le style du titre.
- Apparence : couleurs et police reprises de la fiche des caches
  (`follow_info`, par défaut — rendu d'avant ce bloc) ou propres : design
  (encadré, bandeau d'accent, bande pleine largeur, texte seul), police,
  couleurs, opacité du fond, titre à la couleur d'accent, majuscules. Taille
  et position (haut, centre, bas) valent dans les deux cas.

La présence des cartons (et de la nuit) reste le réglage de lecture
« Nuit et carton » (`parcours_playback.day_cards`) : ce bloc n'ajoute ni ne
retire de temps à la chronologie.

Copie JS : static/js/parcours_cards.mjs ; tests/test_parcours_cards.py écrit
la table dans tests/fixtures/parcours/parcours_cards.json, que le test JS
compare à la sienne.
"""

from __future__ import annotations

import math
import re

DESIGNS = ("box", "banner", "band", "text")
FONTS = ("sans", "serif", "mono", "rounded", "condensed", "handwritten")
POSITIONS = ("top", "center", "bottom")
CONTENT = (
    "open_title", "open_dates", "open_stats", "open_photo",
    "day_title", "day_date", "day_gap", "day_weather", "day_sun", "day_stats", "day_photo",
    "end_title", "end_dates", "end_weather", "end_stats", "end_photos",
    "stats_steps", "stats_km", "stats_days",
)
BOOLS = ("follow_info", "title_accent", "uppercase")
TEXTS = ("open_text", "end_text")
TEXT_MAX = 80

RANGES = {
    "size": (60, 160),
    "background_opacity": (0, 100),
}

_HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_SPACES_RE = re.compile(r"\s+")


def parcours_cards_defaults() -> dict:
    """Tout le contenu d'avant ce bloc (sans les dates du carton final ni
    ligne libre), couleurs de la fiche des caches. Les couleurs propres sont
    celles des premiers cartons : encadré bleu nuit, texte blanc."""
    return {
        "open_title": True,
        "open_dates": True,
        "open_stats": True,
        "open_photo": True,
        "open_text": "",
        "day_title": True,
        "day_date": True,
        "day_gap": True,
        "day_weather": True,
        "day_sun": True,
        "day_stats": True,
        "day_photo": True,
        "end_title": True,
        "end_dates": False,
        "end_weather": True,
        "end_stats": True,
        "end_photos": True,
        "end_text": "",
        "stats_steps": True,
        "stats_km": True,
        "stats_days": True,
        "follow_info": True,
        "design": "box",
        "font": "sans",
        "size": 100,
        "position": "top",
        "text_color": "#ffffff",
        "background_color": "#0f172a",
        "background_opacity": 82,
        "accent_color": "#0072c6",
        "title_accent": False,
        "uppercase": False,
    }


def _choice(value, allowed, default):
    return value if value in allowed else default


def _color(value, default):
    return value.lower() if isinstance(value, str) and _HEX_RE.match(value) else default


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


def _text(value, default):
    """Une ligne : blancs (retours compris) réduits à une espace, bornée à
    TEXT_MAX caractères."""
    if not isinstance(value, str):
        return default
    return _SPACES_RE.sub(" ", value).strip()[:TEXT_MAX].rstrip()


def coerce_parcours_cards(raw, current: dict | None = None) -> dict:
    """Bloc normalisé : valeurs bornées, champs absents = valeur courante
    (défaut sinon)."""
    defaults = parcours_cards_defaults()
    cur = current if isinstance(current, dict) else {}
    base = {**defaults, **{k: v for k, v in cur.items() if k in defaults}}
    src = raw if isinstance(raw, dict) else {}
    choices = {"design": DESIGNS, "font": FONTS, "position": POSITIONS}
    out = {}
    for key, allowed in choices.items():
        out[key] = _choice(src.get(key), allowed, _choice(base[key], allowed, defaults[key]))
    for key in CONTENT + BOOLS:
        out[key] = _bool(src.get(key), _bool(base[key], defaults[key]))
    for key in TEXTS:
        out[key] = _text(src.get(key), _text(base[key], defaults[key]))
    for key in ("text_color", "background_color", "accent_color"):
        out[key] = _color(src.get(key), _color(base[key], defaults[key]))
    for key, (low, high) in RANGES.items():
        out[key] = _int(src.get(key), _int(base[key], defaults[key], low, high), low, high)
    return {key: out[key] for key in defaults}




def clean_parcours_cards_sparse(value) -> dict | None:
    """Surcharges éparses d'un parcours (colonne `cards`, défaut = bloc du
    thème) : chaque clé connue est gardée en forme normalisée — la coercion
    du patch seul borne les valeurs ; rien de valable → None (le parcours
    suit alors le thème)."""
    if not isinstance(value, dict):
        return None
    defaults = parcours_cards_defaults()
    kept = {}
    for key, item in value.items():
        if key not in defaults:
            continue
        kept[key] = coerce_parcours_cards({key: item}, {})[key]
    return kept or None
def parcours_cards_table() -> dict:
    """Défauts, choix et bornes, comparés par le test JS."""
    return {
        "defaults": parcours_cards_defaults(),
        "content": list(CONTENT),
        "choices": {"design": list(DESIGNS), "font": list(FONTS), "position": list(POSITIONS)},
        "ranges": {key: list(r) for key, r in RANGES.items()},
        "text_max": TEXT_MAX,
        "texts": [
            ["  Merci   d'avoir\n regardé  ", "Merci d'avoir regardé"],
            ["x" * 100, "x" * TEXT_MAX],
        ],
        "rounding": {
            "size": [[100.5, 101], [99.5, 100], [99.49, 99]],
            "background_opacity": [[82.5, 83], [84.5, 85], [84.49, 84]],
        },
    }
