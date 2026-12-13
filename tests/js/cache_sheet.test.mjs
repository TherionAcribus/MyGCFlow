// Fiche d'une cache (static/js/cache_sheet.mjs) : caches proposées par le
// sélecteur, cache choisie à la création.
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { posesTables } from '../../static/js/chart_sources.mjs';
import {
    cacheOfTarget, cacheSheetChoices, chartOpensCache, entryCacheCode, latestCache, sheetDashboardFor,
} from '../../static/js/cache_sheet.mjs';
import { normalizeChartSpec } from '../../static/js/chart_spec.mjs';
import { runChartQuery } from '../../static/js/chart_query.mjs';
import { OTHERS_KEY } from '../../static/js/stats_model.mjs';

// Trois caches : Zèbre (GCZ, 2 logs), alpha (GCA, archivée, 1 log),
// Muette (GCM, aucun log).
function payload() {
    return {
        origin: '2020-01-01',
        count: 3,
        code: ['GCZ', 'GCA', 'GCM'],
        name: ['Zèbre', 'alpha', 'Muette'],
        placed: [0, 10, 20],
        archived: [-1, 300, -1],
        type: [0, 0, 0], types: ['Traditional Cache'],
        size: [0, 0, 0], sizes: ['Small'],
        difficulty: [0, 0, 0], difficulties: ['2'],
        terrain: [0, 0, 0], terrains: ['2'],
        country: [0, 0, 0], countries: ['France'],
        region: [0, 0, 0], regions: ['Bretagne'],
        logKinds: ['publish', 'find'],
        authors: ['Alice'],
        ev: {
            cache: [0, 1, 0],
            day: [5, 40, 30],
            kind: [1, 1, 1],
            fav: [0, 0, 0],
            folded: [0, 0, 0],
            author: [0, 0, 0],
        },
        st: { cache: [1], day: [300], state: [2], synthetic: [0] },
    };
}

test('caches proposées : toutes mes caches, triées par nom, avec leurs logs', () => {
    const { logs } = posesTables(payload());
    const choices = cacheSheetChoices(logs);
    // Tri sans casse ni accent ; une cache sans log est proposée aussi.
    assert.deepEqual(choices.map((c) => c.value), ['GCA', 'GCM', 'GCZ']);
    assert.deepEqual(choices.map((c) => c.name), ['alpha', 'Muette', 'Zèbre']);
    assert.deepEqual(choices.map((c) => c.logs), [1, 0, 2]);
    assert.deepEqual(choices.map((c) => c.archived), [true, false, false]);
    assert.equal(choices[0].code, 'GCA');
    // Pas de logs importés : rien à proposer.
    assert.deepEqual(cacheSheetChoices(posesTables({ count: 0 }).logs), []);
    assert.deepEqual(cacheSheetChoices(null), []);
});

test('cache choisie à la création : celle du log le plus récent', () => {
    const { logs } = posesTables(payload());
    // Logs : GCZ j5, GCA j40, GCZ j30 → GCA.
    assert.equal(latestCache(logs), 'GCA');
    assert.equal(latestCache(posesTables({ count: 0 }).logs), null);
});

test('lien d’entrée « ?cache= » : un code GC, sinon rien', () => {
    assert.equal(entryCacheCode('?cache=GCP0003'), 'GCP0003');
    assert.equal(entryCacheCode('?x=1&cache=%20gcp0003%20'), 'GCP0003');
    assert.equal(entryCacheCode('?cache=Ma%20cache'), null);
    assert.equal(entryCacheCode('?cache='), null);
    assert.equal(entryCacheCode(''), null);
    assert.equal(entryCacheCode(null), null);
});

test('fiche qui reçoit une cache : l’active, sinon la première, sinon aucune', () => {
    const plain = { id: 'a', items: [] };
    const sheet1 = { id: 'b', focus: { caches: [] }, items: [] };
    const sheet2 = { id: 'c', focus: { caches: ['GC1'] }, items: [] };
    assert.equal(sheetDashboardFor({ active: 'c', dashboards: [plain, sheet1, sheet2] }), sheet2);
    assert.equal(sheetDashboardFor({ active: 'a', dashboards: [plain, sheet1, sheet2] }), sheet1);
    assert.equal(sheetDashboardFor({ active: 'a', dashboards: [plain] }), null);
    assert.equal(sheetDashboardFor(null), null);
});

test('clic sur une cache : regroupé ou découpé par cache, jamais « Autres »', () => {
    const { received } = posesTables(payload());
    const bySpec = (raw) => {
        const spec = normalizeChartSpec(raw, () => 'abcdef');
        return { spec, result: runChartQuery(spec, received, { today: 20000 }) };
    };
    // Barres par cache : la clé cliquée.
    let { spec, result } = bySpec({ source: 'poses.received', groupBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar' } });
    assert.ok(chartOpensCache(spec));
    const k = result.keys.indexOf('GCZ');
    assert.equal(cacheOfTarget(spec, result, { seriesIndex: 0, keyIndex: k }), 'GCZ');
    assert.equal(cacheOfTarget(spec, { ...result, keys: [OTHERS_KEY] }, { seriesIndex: 0, keyIndex: 0 }), null);
    assert.equal(cacheOfTarget(spec, result, null), null);
    // Découpé par cache : la série cliquée.
    ({ spec, result } = bySpec({ source: 'poses.received', groupBy: 'year', splitBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar' } }));
    assert.ok(chartOpensCache(spec));
    const s = result.series.findIndex((serie) => serie.split === 'GCA');
    assert.equal(cacheOfTarget(spec, result, { seriesIndex: s, keyIndex: 0 }), 'GCA');
    // Ni chiffre clé, ni grille, ni autre dimension.
    assert.ok(!chartOpensCache(normalizeChartSpec({ source: 'poses.received', groupBy: 'month', splitBy: 'cache', view: { chart: 'heatmap' } })));
    assert.ok(!chartOpensCache(normalizeChartSpec({ source: 'poses.received', groupBy: 'finder', view: { chart: 'bar' } })));
    assert.ok(!chartOpensCache(null));
});
