"""Attributs Groundspeak des géocaches : identifiant → nom anglais.

Les noms sont exactement ceux des GPX Groundspeak (`<groundspeak:attribute
id="24" inc="1">Wheelchair accessible</groundspeak:attribute>`) : les
panneaux Stats comptent les attributs par NOM, un attribut lu sur la fiche
geocaching.com (favori « Mes logs », où l'`alt` des icônes est dans la
langue du compte) doit donc retomber sur la même clé qu'un attribut venu
du My Finds.

Forme stockée (`geocache.attributes`, `cache_ref.attributes`) : texte JSON
`[{"id": "24", "name": "Wheelchair accessible", "inc": "1"}]` — chaînes,
comme les écrit l'import GPX (bdd.py)."""

from __future__ import annotations

import json

ATTRIBUTE_NAMES = {
    1: "Dogs",
    2: "Access/parking fee",
    3: "Climbing gear required",
    4: "Boat required",
    5: "Scuba gear required",
    6: "Recommended for kids",
    7: "Takes less than one hour",
    8: "Scenic view",
    9: "Significant hike",
    10: "Difficult climb",
    11: "May require wading",
    12: "May require swimming",
    13: "Available 24/7",
    14: "Recommended at night",
    15: "Available in winter",
    17: "Poisonous plants",
    18: "Dangerous animals",
    19: "Ticks",
    20: "Abandoned mine",
    21: "Cliff/falling rocks",
    22: "Hunting area",
    23: "Dangerous area",
    24: "Wheelchair accessible",
    25: "Parking nearby",
    26: "Public transportation nearby",
    27: "Drinking water nearby",
    28: "Public restrooms nearby",
    29: "Telephone nearby",
    30: "Picnic tables nearby",
    31: "Camping nearby",
    32: "Bicycles",
    33: "Motorcycles",
    34: "Quads",
    35: "Off-road vehicles",
    36: "Snowmobiles",
    37: "Horses",
    38: "Campfires",
    39: "Thorns",
    40: "Stealth required",
    41: "Stroller accessible",
    42: "Needs maintenance",
    43: "Livestock nearby",
    44: "Flashlight required",
    45: "Lost And Found Tour",
    46: "Trucks/RVs",
    47: "Field puzzle",
    48: "UV light required",
    49: "May require snowshoes",
    50: "May require cross country skis",
    51: "Special tool required",
    52: "Night cache",
    53: "Park and grab",
    54: "Abandoned structure",
    55: "Short hike (<1 km)",
    56: "Medium hike (1 km–10 km)",
    57: "Long hike (>10 km)",
    58: "Fuel nearby",
    59: "Food nearby",
    60: "Wireless beacon",
    61: "Partnership cache",
    62: "Seasonal access",
    63: "Recommended for tourists",
    64: "Tree climbing required",
    65: "Yard (private residence)",
    66: "Teamwork cache",
    67: "GeoTour",
    69: "Bonus cache",
    70: "Power trail",
    71: "Challenge cache",
    72: "Geocaching.com solution checker",
}

# Une fiche en porte une dizaine au plus ; au-delà, fichier suspect.
MAX_ATTRIBUTES = 100


def _inc(value) -> str | None:
    """Forme positive (« 1 ») ou négative (« 0 », « pas de… »)."""
    if value is True or value in (1, "1"):
        return "1"
    if value is False or value in (0, "0"):
        return "0"
    return None


def normalize(raw) -> tuple[list | None, bool]:
    """Liste du contrat (`[{id, inc, name?}]`) → (liste normalisée, rejet ?).

    Le nom vient de la table pour un identifiant connu (celui du fichier
    est ignoré : il peut être traduit) ; un identifiant inconnu garde le
    nom du fichier, sans nom il est écarté. Doublons d'identifiant : le
    premier gagne. `None` en entrée → `(None, False)` (champ absent)."""
    if raw is None:
        return None, False
    if not isinstance(raw, list):
        return None, True
    out, seen, dropped = [], set(), False
    for item in raw[:MAX_ATTRIBUTES]:
        if not isinstance(item, dict):
            dropped = True
            continue
        try:
            attr_id = int(item.get("id"))
        except (TypeError, ValueError):
            dropped = True
            continue
        inc = _inc(item.get("inc"))
        name = ATTRIBUTE_NAMES.get(attr_id)
        if name is None and isinstance(item.get("name"), str):
            name = item["name"].strip()[:100] or None
        if attr_id <= 0 or inc is None or not name:
            dropped = True
            continue
        if attr_id in seen:
            continue
        seen.add(attr_id)
        out.append({"id": str(attr_id), "name": name, "inc": inc})
    return out, dropped


def to_json(attributes: list | None) -> str | None:
    """Texte stocké en base ; une liste vide reste `[]` (fiche lue, sans
    attribut), distincte de `None` (jamais lue)."""
    if attributes is None:
        return None
    return json.dumps(attributes, ensure_ascii=False, separators=(",", ":"))


def from_json(text) -> list | None:
    if not isinstance(text, str) or not text:
        return None
    try:
        parsed = json.loads(text)
    except ValueError:
        return None
    return parsed if isinstance(parsed, list) else None
