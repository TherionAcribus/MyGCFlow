"""Neutralisation des cellules-formules des exports CSV — équivalent Python
de `static/js/csv_cell.mjs` — et son inverse au ré-import.

Un texte tiers (nom de cache, pseudo) commençant par =, +, -, @, une
tabulation ou un retour chariot serait interprété comme une formule par
Excel : l'export le préfixe d'une apostrophe (`neutralize`). Un import qui
relit un tel export retire cette apostrophe (`strip`) — mais seulement
devant un caractère de formule, seul cas où l'export en écrit une. Limite
acceptée : un texte qui commencerait vraiment par une apostrophe suivie
d'un caractère de formule (« '=x ») est indiscernable d'un texte
neutralisé et perdrait son apostrophe — rarissime, et le dégât se limite
à un caractère dans un libellé.
"""

import re

# Nombre simple écrit en texte (« -5 », « +3,2 », « -12 % ») : pas une
# formule, il reste tel quel. `\s` couvre les espaces insécables Unicode.
SIMPLE_NUMBER_RE = re.compile(r"^[+-]?\d+(?:[.,]\d+)?(?:\s*%)?$")
# Caractères qui font d'une cellule une formule (ou une erreur d'import)
# dans un tableur.
FORMULA_HEAD_RE = re.compile(r"^[=+\-@\t\r]")


def neutralize(value) -> str:
    """Texte de cellule neutralisé : préfixé d'une apostrophe s'il commence
    par un caractère de formule (sauf un nombre simple, qui n'en est pas
    une). L'échappement des guillemets et séparateurs reste celui du
    module csv."""
    s = value or ""
    if FORMULA_HEAD_RE.match(s) and not SIMPLE_NUMBER_RE.match(s):
        return "'" + s
    return s


def strip(value: str) -> str:
    """Inverse de `neutralize` au ré-import : retire l'apostrophe de garde,
    seulement devant un caractère de formule — une apostrophe suivie de
    tout autre chose n'a jamais été écrite par l'export et reste."""
    if len(value) > 1 and value[0] == "'" and FORMULA_HEAD_RE.match(value[1]):
        return value[1:]
    return value
