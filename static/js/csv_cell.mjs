// Cellule CSV, partagée par les trois exports CSV de l'application
// (stats_page_exports.js, stats_panels.js, export_selection.mjs).
// Fonction pure — testée par tests/js/csv_cell.test.mjs.
//
// Deux traitements, dans l'ordre :
//   1. neutralisation des cellules-formules : un texte tiers (propriétaire,
//      visiteur, nom de cache) commençant par =, +, -, @, une tabulation ou
//      un retour chariot serait interprété comme une formule par Excel —
//      la cellule est préfixée d'une apostrophe. Un nombre simple écrit en
//      texte (« -5 », « +3,2 », « -12 % ») reste tel quel : il n'est pas
//      une formule.
//   2. échappement : entre guillemets si la cellule contient « ; », un
//      guillemet ou un saut de ligne, guillemets internes doublés.
// Le guillemet s'écrit \x22 dans les expressions régulières : un guillemet
// double littéral dans une regex fait perdre le fil au lexer JS de pybabel,
// qui n'extrait alors plus les chaînes t() qui suivent dans le fichier.

// Nombre simple : signe optionnel, chiffres, séparateur « . » ou « , »,
// pourcentage optionnel séparé d'espaces (insécables comprises).
const SIMPLE_NUMBER = /^[+-]?\d+(?:[.,]\d+)?(?:[\s\u00a0\u202f]*%)?$/;

// Caractères qui font d'une cellule une formule (ou une erreur d'import)
// dans un tableur.
const FORMULA_HEAD = /^[=+\-@\t\r]/;

export function csvCell(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return String(value);
    let s = String(value);
    if (FORMULA_HEAD.test(s) && !SIMPLE_NUMBER.test(s)) s = "'" + s;
    return /[;\x22\r\n]/.test(s) ? '"' + s.replace(/\x22/g, '""') + '"' : s;
}
