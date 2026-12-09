// Panneaux Stats de la page Parcours (static/js/parcours_stats.mjs) : les
// étapes de la chronologie écran, comptées comme des trouvailles.
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconstructParcours } from '../../static/js/parcours_reconstruct.mjs';
import { buildParcoursTimeline, stateAt } from '../../static/js/parcours_timeline.mjs';
import {
    STATS_LAB_TYPE,
    isStatsDnfStop,
    isStatsFindStop,
    parcoursCounterStats,
    parcoursDayOfQ,
    parcoursLineAxis,
    parcoursStatsByDate,
    parcoursStatsRecord,
    parcoursTravelAt,
    statsQuantumOf,
} from '../../static/js/parcours_stats.mjs';
import {
    LAB_KEY,
    barModel,
    countFeatures,
    lineMetricOf,
    lineModel,
    metricsForPanels,
    statsCounterItemsFor,
    statsKeyOf,
    statsPanelRegistry,
    statsPanelSource,
} from '../../static/js/stats_model.mjs';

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

test('source DNF : les tentatives du parcours, avec heure et jour du moteur', () => {
    const tl = timeline();
    const byDate = parcoursStatsByDate(tl, (q) => `q${q}`, { source: 'dnf', tripDayOfQ: (q) => 10000 + q });
    const records = [...byDate.values()].flat();
    assert.deepEqual(records.map((r) => r.properties.gc_code), ['D']);
    const d = tl.stops.find((s) => s.kind === 'dnf');
    assert.equal(isStatsDnfStop(d), true);
    assert.equal(records[0].properties.trip_q, 10000 + statsQuantumOf(d));
    assert.equal(records[0].properties.arrival_min, d.arrivalMin);
    assert.equal(statsKeyOf('hour', records[0].properties), Math.floor(d.arrivalMin / 60));
    assert.equal(statsKeyOf('trip_q', records[0].properties), 10000 + statsQuantumOf(d));
    // Journée du voyage : même clé que le jour de trouvaille.
    assert.equal(statsKeyOf('trip_day', records[0].properties), statsKeyOf('day', records[0].properties));
    // Sans heure : exclue de l'histogramme des heures.
    assert.equal(statsKeyOf('hour', { arrival_min: null }), null);
    // Source inconnue : rien.
    assert.equal(parcoursStatsByDate(tl, (q) => q, { source: 'owned' }).size, 0);
});

// Une journée : A, B à 400 m (à pied), puis E à 30 km (en voiture).
function roadTimeline() {
    return buildParcoursTimeline(reconstructParcours({
        days: [{ date: '2025-07-12', stops: [
            stop('A', 0, { localTime: '09:00', logId: 1 }),
            stop('B', 4, { logId: 2, favorite: true }),
            stop('E', 300, { localTime: '14:00', logId: 3 }),
        ] }],
    }));
}

test('distance par mode : à pied puis en voiture, au prorata de la tête', () => {
    const tl = roadTimeline();
    const total = parcoursTravelAt(tl);
    assert.ok(Math.abs(total.km - tl.totalKm) < 1e-9);
    assert.deepEqual([...total.byMode.keys()], ['walk', 'car']);
    const sum = [...total.byMode.values()].reduce((s, v) => s + v, 0);
    assert.ok(Math.abs(sum - total.km) < 1e-9);
    assert.ok(total.byMode.get('walk') < 1 && total.byMode.get('car') > 20);
    // Avant le départ : rien ; arrivée à B : la marche seule.
    assert.equal(parcoursTravelAt(tl, 0).km, 0);
    const [, b, e] = tl.stops;
    const atB = parcoursTravelAt(tl, b.q);
    assert.ok(Math.abs(atB.km - b.km) < 1e-9);
    assert.deepEqual([...atB.byMode.keys()], ['walk']);
    // En route vers E : la voiture compte en partie, sans dépasser la fin.
    const car = tl.legs.find((leg) => leg.to === tl.stops.indexOf(e));
    const mid = parcoursTravelAt(tl, (car.startQ + car.endQ) / 2);
    assert.ok(mid.byMode.get('car') > 0 && mid.byMode.get('car') < total.byMode.get('car'));
    assert.ok(Math.abs(mid.km - stateAt(tl, (car.startQ + car.endQ) / 2).km) < 1e-9);
    // Ordre croissant au fil de la lecture.
    let last = -1;
    for (let q = 0; q <= tl.quanta; q += 1) {
        const km = parcoursTravelAt(tl, q).km;
        assert.ok(km >= last - 1e-9);
        last = km;
    }
});

test('tuiles du compteur : distance, temps de terrain, DNF, trouvailles', () => {
    const tl = timeline();
    const all = parcoursCounterStats(tl);
    assert.deepEqual([all.finds, all.labs, all.dnf, all.photos], [2, 1, 1, 0]);
    assert.ok(all.minutes > 0);
    assert.ok(Math.abs(all.km - tl.totalKm) < 1e-9);
    const [a] = tl.stops;
    const atA = parcoursCounterStats(tl, a.q);
    assert.deepEqual([atA.finds, atA.labs, atA.dnf], [1, 0, 0]);
    assert.equal(atA.minutes, 0);
    // Au début de la lecture : rien n'est atteint.
    const start = parcoursCounterStats(tl, 0);
    assert.deepEqual([start.finds, start.dnf, start.minutes, start.km], [0, 0, 0, 0]);
    // Une journée : de 9 h au départ de E.
    const road = roadTimeline();
    const e = road.stops.at(-1);
    assert.equal(parcoursCounterStats(road).minutes, e.arrivalMin + (e.visitMin ?? 0) - road.stops[0].arrivalMin);
});

test('axe de la courbe : repère par journée, heures pour une seule journée', () => {
    const tl = timeline();
    const axis = parcoursLineAxis(tl);
    assert.equal(axis.firstQ, 0);
    assert.equal(axis.lastQ, Math.ceil(tl.quanta));
    assert.deepEqual(axis.dates, ['2025-07-12', '2025-07-14']);
    assert.deepEqual(axis.ticks, [{ q: tl.days[1].startQ, date: '2025-07-14' }]);
    assert.equal(axis.times, null);
    const road = roadTimeline();
    const one = parcoursLineAxis(road);
    assert.deepEqual(one.ticks, []);
    assert.equal(one.times[0], 9 * 60);
    assert.equal(one.times[1], road.stops.at(-1).arrivalMin + (road.stops.at(-1).visitMin ?? 0));
    assert.equal(parcoursLineAxis({ stops: [], days: [] }), null);
});

test('registre Parcours : sans mesures sur des années, avec le voyage', () => {
    const finds = statsPanelRegistry({ kind: 'bar' }, 'parcours');
    for (const metric of ['year', 'month', 'weekday']) assert.ok(!finds.bar.includes(metric));
    for (const metric of ['trip_day', 'hour', 'travel_mode']) assert.ok(finds.bar.includes(metric));
    assert.deepEqual(finds.grid, ['dt']);
    const dnf = statsPanelRegistry({ kind: 'bar', options: { source: 'dnf' } }, 'parcours');
    assert.ok(dnf.bar.includes('cache') && !dnf.bar.includes('travel_mode'));
    assert.equal(statsPanelSource({ options: { source: 'dnf' } }, 'parcours'), 'dnf');
    assert.equal(statsPanelSource({ options: { source: 'owned' } }, 'parcours'), 'finds');
    assert.ok(!statsCounterItemsFor('parcours').includes('streak'));
    assert.ok(statsCounterItemsFor('parcours').includes('km'));
    assert.ok(!statsCounterItemsFor('parcours', 'dnf').includes('dnf_open'));
    // Courbe : jours du moteur ; distance par mode : hors accumulateur.
    assert.equal(lineMetricOf('parcours'), 'trip_q');
    assert.equal(lineMetricOf('main'), 'day');
    const settings = { enabled: true, parcours_panels: [
        { kind: 'line', metric: 'cumulative', enabled: true, options: {} },
        { kind: 'bar', metric: 'travel_mode', enabled: true, options: {} },
        { kind: 'counter', metric: 'summary', enabled: true, options: { items: ['labs', 'km'] } },
    ] };
    assert.deepEqual([...metricsForPanels(settings, { mode: 'parcours' })].sort(), ['lab', 'total', 'trip_q']);
});

test('histogrammes : heures et journées en plage continue, modes dans leur ordre', () => {
    const acc = countFeatures([
        { properties: { arrival_min: 9 * 60 + 5, date_find: '2025-07-12' } },
        { properties: { arrival_min: 12 * 60, date_find: '2025-07-14' } },
    ], new Set(['hour', 'trip_day']));
    assert.deepEqual(barModel('hour', acc, acc).rows.map((r) => [r.key, r.count]),
        [[9, 1], [10, 0], [11, 0], [12, 1]]);
    assert.equal(barModel('trip_day', acc, acc).rows.length, 3);
    const travel = {
        counts: new Map([['travel_mode', new Map([['car', 300], ['walk', 12], ['plane', 9000]])]]),
        excluded: new Map([['travel_mode', 0]]), total: 9312,
    };
    assert.deepEqual(barModel('travel_mode', travel, travel, { sort: 'natural' }).rows.map((r) => r.key),
        ['walk', 'car', 'plane']);
});

test('courbe sur l’axe du moteur : début imposé, tête au bout', () => {
    const acc = countFeatures([
        { properties: { trip_q: 1010 } }, { properties: { trip_q: 1010 } }, { properties: { trip_q: 1040 } },
    ], new Set(['trip_q']));
    const model = lineModel(acc, acc, { metric: 'trip_q', firstDay: 1000, endDay: 1060, headDay: 1060 });
    assert.equal(model.first, 1000);
    assert.equal(model.last, 1060);
    assert.equal(model.headDay, 1060);
    assert.deepEqual(model.points, [{ day: 1010, total: 2 }, { day: 1040, total: 3 }]);
});
