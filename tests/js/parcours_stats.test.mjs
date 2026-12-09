// Panneaux Stats de la page Parcours (static/js/parcours_stats.mjs) : les
// étapes de la chronologie écran, comptées comme des trouvailles.
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconstructParcours } from '../../static/js/parcours_reconstruct.mjs';
import { buildParcoursTimeline } from '../../static/js/parcours_timeline.mjs';
import {
    STATS_LAB_TYPE,
    isStatsFindStop,
    parcoursDayOfQ,
    parcoursStatsByDate,
    parcoursStatsRecord,
    statsQuantumOf,
} from '../../static/js/parcours_stats.mjs';
import { LAB_KEY, countFeatures, statsKeyOf } from '../../static/js/stats_model.mjs';

const DEG_PER_100M = 0.1 / (111.195 * Math.cos(45 * Math.PI / 180));
const stop = (key, x, extra = {}) => ({
    key, code: key, kind: 'find', type: 'Traditional Cache', lon: 5 + x * DEG_PER_100M, lat: 45,
    logId: null, localTime: null, difficulty: 2, terrain: 1.5, container: 'Small', owner: 'Bob',
    country: 'France', state: 'Isère', placedDate: '2010-03-04', ...extra,
});

// Deux journées : A, B (400 m) le 12 ; un DNF sur D le 12 ; C (Lab) le 14.
function timeline() {
    return buildParcoursTimeline(reconstructParcours({
        days: [
            { date: '2025-07-12', stops: [
                stop('A', 0, { logId: 1, favorite: true, attributes: [{ name: 'Dogs', inc: 1 }] }),
                stop('B', 4, { logId: 2 }),
                stop('D', 6, { kind: 'dnf' }),
            ] },
            { date: '2025-07-13', stops: [] },
            { date: '2025-07-14', stops: [stop('C', 8, {
                kind: 'lab', type: 'Lab Cache', code: null, localTime: '10:30',
                difficulty: null, terrain: null, container: null, owner: null, placedDate: null, country: null, state: null,
            })] },
        ],
    }));
}

test('étapes comptées : trouvailles et Labs, jamais les DNF ni les lieux', () => {
    assert.equal(isStatsFindStop({ kind: 'find' }), true);
    assert.equal(isStatsFindStop({ kind: 'lab' }), true);
    for (const kind of ['dnf', 'place', 'base', undefined]) assert.equal(isStatsFindStop({ kind }), false);
    assert.equal(statsQuantumOf({ q: 12 }), 12);
    // Quantum fractionnaire (durée imposée) : livré au pas entier suivant,
    // comme stopsInRange.
    assert.equal(statsQuantumOf({ q: 12.25 }), 13);
});

test('index par quantum, vraie date de la journée en date_find', () => {
    const tl = timeline();
    const byDate = parcoursStatsByDate(tl, (q) => `q${q}`);
    const found = tl.stops.filter(isStatsFindStop);
    assert.equal(found.length, 3);
    assert.deepEqual([...byDate.keys()], found.map((s) => `q${statsQuantumOf(s)}`));
    const records = [...byDate.values()].flat();
    assert.deepEqual(records.map((r) => [r.properties.gc_code, r.properties.date_find]),
        [['A', '2025-07-12'], ['B', '2025-07-12'], ['', '2025-07-14']]);
    // Le DNF n'est pas compté.
    assert.ok(!records.some((r) => r.properties.gc_code === 'D'));
});

test('propriétés d’une trouvaille de la carte principale', () => {
    const tl = timeline();
    const [a] = tl.stops;
    const { properties: p, geometry } = parcoursStatsRecord(a, '2025-07-12');
    assert.deepEqual(geometry, { type: 'Point', coordinates: [a.lon, a.lat] });
    assert.equal(p.source_kind, 'geocache');
    assert.equal(p.cache_type, 'Traditional Cache');
    assert.equal(p.published_date, '2010-03-04');
    assert.equal(p.favorite, true);
    // Les clés du registre se calculent telles quelles.
    assert.equal(statsKeyOf('dt', p), 2 * 9 + 1);
    assert.equal(statsKeyOf('country', p), 'France');
    assert.deepEqual(statsKeyOf('attribute', p), ['Dogs']);
    assert.equal(statsKeyOf('year', p), 2025);
    assert.equal(statsKeyOf('weekday', p), 5);   // samedi (lundi = 0)
    // Lab : type de la carte principale, D/T et attributs sous sa clé.
    const lab = parcoursStatsRecord(tl.stops.find((s) => s.kind === 'lab'), '2025-07-14').properties;
    assert.equal(lab.source_kind, 'lab');
    assert.equal(lab.cache_type, STATS_LAB_TYPE);
    assert.equal(statsKeyOf('dt', lab), LAB_KEY);
    assert.deepEqual(statsKeyOf('attribute', lab), [LAB_KEY]);
    assert.equal(lab.published_date, null);
});

test('comptage : jours, record et pays du parcours', () => {
    const tl = timeline();
    const features = [...parcoursStatsByDate(tl, (q) => q).values()].flat();
    const acc = countFeatures(features, new Set(['day', 'country', 'dt']));
    assert.equal(acc.total, 3);
    // Deux journées de trouvaille, pas une par quantum.
    assert.equal(acc.counts.get('day').size, 2);
    assert.equal(acc.counts.get('day').get(Math.max(...acc.counts.get('day').keys())), 1);
    assert.equal(acc.counts.get('country').get('France'), 2);
});

test('journée jouée à un quantum', () => {
    const tl = timeline();
    const [a, , , c] = tl.stops;
    // Carton/intro avant la première étape : première journée.
    assert.equal(parcoursDayOfQ(tl, 0), '2025-07-12');
    assert.equal(parcoursDayOfQ(tl, a.q), '2025-07-12');
    assert.equal(parcoursDayOfQ(tl, c.q), '2025-07-14');
    assert.equal(parcoursDayOfQ(tl, tl.quanta - 1), '2025-07-14');
    assert.equal(parcoursDayOfQ({ stops: [], days: [] }, 3), null);
});
