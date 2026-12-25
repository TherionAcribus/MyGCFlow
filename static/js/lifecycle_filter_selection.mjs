// Lecture de la sélection des filtres des pages « cycle de vie » (Évolution,
// Mes poses) — partagée entre evolution_data.js et poses_data.js, qui la
// dupliquaient chacun de leur côté. Module feuille : DOM seul, aucune
// dépendance (ordre d'évaluation, cf. AGENTS.md).
//
// La forme produite est le vocabulaire interne des moteurs, celui que
// filterRows (evolution_timeline.mjs) et filterPosesRows (poses_timeline.mjs)
// consomment : types, sizes, regions, difficulties, terrains, counties,
// poseStates, poseFinds — pluriel, à ne pas confondre avec le vocabulaire du
// mode principal (type, container, states pour les régions…). La persistance
// (filtersSelection:evolution / :poses) reprend ces mêmes clés.

// Couples [id du select, clé de sélection] communs aux deux pages et critères
// propres à chacune : un select absent de la page (département hors
// Évolution, critères de poses hors Mes poses) produit null, critère
// inactif — la liste unique sert donc aux deux pages.
export const LIFECYCLE_FILTER_SELECTS = [
    ['selectCountry', 'countries'],
    ['selectState', 'regions'],
    ['selectType', 'types'],
    ['selectContainer', 'sizes'],
    ['selectDifficulty', 'difficulties'],
    ['selectTerrain', 'terrains'],
    ['selectCounty', 'counties'],
    ['selectPosesStatus', 'poseStates'],
    ['selectPosesFinds', 'poseFinds'],
];

// Valeurs cochées d'un select de filtre : null quand le critère n'a aucune
// option (champ absent ou liste vide — ex. base sans département), pour ne
// rien filtrer ; la liste des valeurs sinon (vide = neutre).
export function readFilterSelectValues(select) {
    if (!select) return null;
    const options = Array.from(select.options).filter((o) => !o.disabled && o.value !== '');
    if (options.length === 0) return null;
    return options.filter((o) => o.selected).map((o) => o.value);
}

// Sélection courante lue sur les champs de la page : toutes les clés de
// LIFECYCLE_FILTER_SELECTS (null quand le select est absent) plus `search`,
// le champ texte partagé (code ou nom). Le sort des « archivées sans date »
// (undatedMode) reste propre à chaque page et est ajouté par l'appelant.
export function readLifecycleFilterSelection() {
    const out = {};
    for (const [id, key] of LIFECYCLE_FILTER_SELECTS) {
        out[key] = readFilterSelectValues(document.getElementById(id));
    }
    out.search = (document.getElementById('inputFilterSearch')?.value || '').trim();
    return out;
}
