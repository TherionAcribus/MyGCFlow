// Inversion des positions d'un sous-ensemble de clés dans une liste
// ordonnée. Module pur (tests unitaires sans DOM) : le panneau des étapes
// l'utilise pour la boucle, la journée entière et la sélection multiple.

// Réattribue les positions occupées par `subset` dans `keys` aux mêmes
// clés prises en ordre inverse. Les positions elles-mêmes ne bougent pas :
// les clés non choisies, y compris celles intercalées, restent donc en
// place. Les clés de `subset` absentes de `keys` sont ignorées ; la liste
// retournée est toujours une copie.
export function reverseKeysSubset(keys, subset) {
    const source = Array.isArray(keys) ? keys : [];
    const wanted = subset instanceof Set ? subset : new Set(subset || []);
    const positions = [];
    source.forEach((key, index) => {
        if (wanted.has(key)) positions.push(index);
    });
    const next = [...source];
    if (positions.length < 2) return next;
    const reversed = positions.map((index) => source[index]).reverse();
    positions.forEach((index, i) => {
        next[index] = reversed[i];
    });
    return next;
}
