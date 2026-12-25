// Modèle chronologique des pages Évolution / Mes poses
// (static/js/evolution_timeline.mjs) : arbre pays/régions/départements et
// filterRows, en particulier la sentinelle « Non renseigné » des valeurs
// géographiques inconnues (UNKNOWN_GEO, alignée sur le mode principal).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    buildCountryRegionTree,
    buildEvolutionBase,
    buildRegionCountyTree,
    filterRows,
    UNKNOWN_GEO,
} from '../../static/js/evolution_timeline.mjs';
import { setGeoFilterTree } from '../../static/js/filter_model.mjs';

// Quatre caches :
//   0 — France / Grand-Est / Moselle (tout renseigné)
//   1 — France / sans région / sans département
//   2 — sans pays / sans région / sans département
//   3 — Allemagne / Sarre / sans département
function payload() {
    return {
        origin: '2020-01-01',
        code: ['GCA', 'GCB', 'GCC', 'GCD'],
        lon: [6.1, 6.2, 2.0, 7.0],
        lat: [49.1, 49.2, 48.0, 49.5],
        placed: [0, 1, 2, 3],
        archived: [-1, -1, -1, -1],
        status: [0, 0, 0, 0],
        type: [0, 0, 0, 1], types: ['Traditional Cache', 'Multi-cache'],
        size: [0, 0, 0, 0], sizes: ['Micro'],
        difficulty: [0, 0, 0, 0], difficulties: ['1'],
        terrain: [0, 0, 0, 0], terrains: ['1'],
        // Libellé vide = valeur inconnue, index 0 réservé aux valeurs réelles.
        country: [0, 0, 2, 1], countries: ['France', 'Allemagne', ''],
        region: [0, 2, 2, 1], regions: ['Grand-Est', 'Sarre', ''],
        county: [0, 1, 1, 1], counties: ['Moselle', ''],
        meta: {},
    };
}

test('arbre pays/régions : la sentinelle « Non renseigné » figure aux deux niveaux', () => {
    const tree = buildCountryRegionTree(buildEvolutionBase(payload()));
    // Pays inconnus : la cache 2 crée l'entrée sentinelle…
    assert.ok(UNKNOWN_GEO in tree, 'le pays sentinelle doit exister');
    // … avec sa propre région inconnue dessous.
    assert.deepEqual(tree[UNKNOWN_GEO], [UNKNOWN_GEO]);
    // France : la cache 1 n'a pas de région — « Non renseigné » aux côtés de Grand-Est.
    assert.deepEqual(new Set(tree.France), new Set(['Grand-Est', UNKNOWN_GEO]));
    // Allemagne : la cache 3 a une région connue, mais pas de cache sans
    // région — pas de sentinelle ici… sauf que non : Sarre connue, la cache
    // a bien une région — la sentinelle ne doit PAS apparaître.
    assert.deepEqual(tree.Allemagne, ['Sarre']);
});

test('arbre région/départements : sentinelle en clé et en valeur', () => {
    const tree = buildRegionCountyTree(buildEvolutionBase(payload()));
    // Région Grand-Est : département connu seulement (la cache 0).
    assert.deepEqual(tree['Grand-Est'], ['Moselle']);
    // Région inconnue : les caches 1 et 2 n'ont pas de département — la
    // sentinelle en clé porte la sentinelle en valeur.
    assert.deepEqual(tree[UNKNOWN_GEO], [UNKNOWN_GEO]);
    // Sarre : la cache 3 n'a pas de département — « Non renseigné » proposé.
    assert.deepEqual(tree.Sarre, [UNKNOWN_GEO]);
});

test('filterRows : sans critère géographique, tout passe', () => {
    const base = buildEvolutionBase(payload());
    assert.equal(filterRows(base, { undatedMode: 'keep' }).length, 4);
    assert.equal(filterRows(base, { countries: [], undatedMode: 'keep' }).length, 4);
});

test('filterRows : une sélection réelle exclut les valeurs inconnues', () => {
    const base = buildEvolutionBase(payload());
    // France seule : la cache 1 (France sans région) passe — le critère pays
    // porte sur le pays, pas la région ; les caches 2 (sans pays) et 3 sortent.
    const rows = filterRows(base, { countries: ['France'], undatedMode: 'keep' });
    assert.deepEqual([...rows], [0, 1]);
});

test('filterRows : « Non renseigné » retient exactement les inconnues', () => {
    const base = buildEvolutionBase(payload());
    const rows = filterRows(base, { countries: [UNKNOWN_GEO], undatedMode: 'keep' });
    assert.deepEqual([...rows], [2]);
    // Régions : « Non renseigné » retient les caches 1 et 2 (sans région).
    const rowsRegion = filterRows(base, { regions: [UNKNOWN_GEO], undatedMode: 'keep' });
    assert.deepEqual([...rowsRegion], [1, 2]);
    // Région réelle : Grand-Est seule exclut les sans-région (1 et 2).
    const rowsGE = filterRows(base, { regions: ['Grand-Est'], undatedMode: 'keep' });
    assert.deepEqual([...rowsGE], [0]);
});

test('filterRows : département « Non renseigné » et combinaison de critères', () => {
    const base = buildEvolutionBase(payload());
    // L'arbre est enregistré comme le fait l'interface : la restriction
    // d'un département ou d'une région sur son parent en dépend.
    setGeoFilterTree({
        countryToStates: { France: ['Grand-Est', UNKNOWN_GEO], Allemagne: ['Sarre'], [UNKNOWN_GEO]: [UNKNOWN_GEO] },
        regionToCounties: { 'Grand-Est': ['Moselle', UNKNOWN_GEO] },
    });
    try {
        const rows = filterRows(base, { counties: [UNKNOWN_GEO], undatedMode: 'keep' });
        assert.deepEqual([...rows], [1, 2, 3]);
        // France + Moselle : le département restreint la France — seule la
        // cache 0 (les caches 1/2 n'ont pas de département).
        const combo = filterRows(base, { countries: ['France'], counties: ['Moselle'], undatedMode: 'keep' });
        assert.deepEqual([...combo], [0]);
        // Sémantique d'arbre : la région restreint son pays sans affecter
        // les autres. France + Allemagne cochées, région Grand-Est → les
        // caches françaises de Grand-Est (0), plus TOUTE l'Allemagne (3) —
        // l'ancien ET strict l'aurait masquée. La cache 1, française hors
        // Grand-Est, sort ; la cache 2, sans pays, aussi.
        const arbre = filterRows(base, { countries: ['France', 'Allemagne'], regions: ['Grand-Est'], undatedMode: 'keep' });
        assert.deepEqual([...arbre], [0, 3]);
        // Région seule, sans pays coché : inclusion additive — la cache 0
        // seule, où qu'elle soit.
        assert.deepEqual([...filterRows(base, { regions: ['Grand-Est'], undatedMode: 'keep' })], [0]);
    } finally {
        setGeoFilterTree(null);
    }
});

test('filterRows : les critères non géographiques excluent les valeurs vides', () => {
    // Une cache au type inconnu (libellé vide) : non sélectionnable, elle
    // sort dès que le critère est actif — aligné sur le mode principal
    // (filterFeaturesClientSide) et la page Statistiques (filterMask).
    // Sélection neutre (vide) : elle passe.
    const p = payload();
    p.type = [0, 2, 1, 1]; p.types = ['Traditional Cache', 'Multi-cache', ''];
    const base = buildEvolutionBase(p);
    // La cache 1 au type vide sort avec les caches 2 et 3 (Multi).
    assert.deepEqual([...filterRows(base, { types: ['Traditional Cache'], undatedMode: 'keep' })], [0]);
    assert.deepEqual([...filterRows(base, { types: [], undatedMode: 'keep' })], [0, 1, 2, 3]);
});
