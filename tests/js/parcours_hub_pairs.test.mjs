// Paires de gares, ports et aéroports dans l'ordre automatique
// (static/js/parcours_hub_pairs.mjs, reconstructDay).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hubPairs, joinHubPairs } from '../../static/js/parcours_hub_pairs.mjs';
import { reconstructDay, reconstructParcours } from '../../static/js/parcours_reconstruct.mjs';

// Sur une ligne est-ouest à 45° N, `km` depuis l'origine.
const lonAt = (km) => 5 + km / 78.6;
const cache = (key, km, extra = {}) => ({
    key, kind: 'find', type: 'Traditional Cache', lon: lonAt(km), lat: 45, logId: null, localTime: null, ...extra,
});
const hub = (key, km, localTime = null, category = 'station', extra = {}) => ({
    key, kind: 'place', type: 'Place', name: key, category, lon: lonAt(km), lat: 45, logId: null, localTime, ...extra,
});
const day = (stops, options = {}) => reconstructDay({ date: '2025-07-12', stops }, options);
const keys = (result) => result.stops.map((s) => s.key);
const ranks = (...order) => new Map(order.map((key, rank) => [key, { key, rank }]));
const pairKeys = (stops, minutes = stops.map(() => null), options) => hubPairs(stops, minutes, options)
    .map((pair) => pair.map((i) => stops[i].key));
function adjacent(result, a, b) {
    const order = keys(result);
    assert.equal(Math.abs(order.indexOf(a) - order.indexOf(b)), 1, order.join(' '));
}

test('paires : deux lieux reliés, chacun dans sa catégorie', () => {
    assert.deepEqual(pairKeys([hub('A', 0), cache('G', 1), hub('B', 40)]), [['A', 'B']]);
    assert.deepEqual(pairKeys([hub('A', 0), hub('P', 1, null, 'port'), hub('B', 40), hub('Q', 60, null, 'port')]),
        [['A', 'B'], ['P', 'Q']]);
    // Une seule gare, deux gares voisines, catégories différentes, parkings.
    assert.deepEqual(pairKeys([hub('A', 0), cache('G', 1)]), []);
    assert.deepEqual(pairKeys([hub('A', 0), hub('B', 0.5)]), []);
    assert.deepEqual(pairKeys([hub('A', 0), hub('B', 40, null, 'airport')]), []);
    assert.deepEqual(pairKeys([hub('A', 0, null, 'parking'), hub('B', 40, null, 'parking')]), []);
    // Tenue par une boucle de parking déclarée.
    assert.deepEqual(pairKeys([hub('A', 0), hub('B', 40)], [null, null], { skip: new Set(['A']) }), []);
});

test('paires : aller et retour associés par leurs heures ; à trois sans heure, aucune', () => {
    const there = [hub('A1', 0), hub('B1', 40), hub('B2', 40), hub('A2', 0)];
    assert.deepEqual(pairKeys(there, [480, 540, 1020, 1080]), [['A1', 'B1'], ['B2', 'A2']]);
    assert.deepEqual(pairKeys(there), []);
    assert.deepEqual(pairKeys([hub('A', 0), hub('B', 40), hub('C', 90)]), []);
    // Une heure sûre entre les deux : ce n'est pas un même voyage.
    assert.deepEqual(pairKeys([hub('A', 0), cache('G', 20), hub('B', 40)], [480, 600, 720]), []);
    // Une seule heure connue suffit.
    assert.deepEqual(pairKeys([hub('A', 0), hub('B', 40)], [480, null]), [['A', 'B']]);
});

test('gare au milieu des caches : les deux gares se suivent, le train est déduit', () => {
    const stops = [cache('G1', 0), cache('G2', 1), cache('G3', 2), hub('A', 0.9), hub('B', 40)];
    const result = day(stops);
    adjacent(result, 'A', 'B');
    assert.ok(result.legs.some((leg) => leg.hub === 'train'));
    // Les caches gardent leur ordre géographique.
    const caches = keys(result).filter((key) => key.startsWith('G'));
    assert.ok([['G1', 'G2', 'G3'], ['G3', 'G2', 'G1']].some((o) => o.join() === caches.join()), caches.join());
    assert.equal(result.manual, false);
});

test('gares à heure fixe : une cache sans heure ne s’intercale plus, ordre des logs compris', () => {
    const at = (logs) => [cache('G1', 0), cache('G2', 0.6), cache('G3', 1.6)].map((s, i) => ({ ...s, logId: logs?.[i] ?? null }));
    for (const logs of [null, [1, 2, 3]]) {
        const result = day([...at(logs), hub('B', 40, '19:00'), hub('A', 0.7, '18:00')]);
        assert.deepEqual(keys(result).slice(-2), ['A', 'B'], String(logs));
        if (logs) assert.deepEqual(keys(result), ['G1', 'G2', 'G3', 'A', 'B']);
        assert.equal(result.stops[3].arrivalMin, 1080);
        assert.equal(result.diagnostics.clockBacktrack, false);
    }
});

test('caches des deux côtés : le train relie les deux groupes, dans le bon sens', () => {
    const result = day([cache('G1', 0), cache('G2', 1), cache('G3', 2), cache('H1', 40), cache('H2', 41), cache('H3', 42),
        hub('A', 0.5), hub('B', 41.5)]);
    const order = keys(result);
    if (order[0].startsWith('H')) order.reverse();
    assert.deepEqual(order.slice(3, 5), ['A', 'B'], order.join(' '));
});

test('aller le matin, retour le soir : les caches entre les deux voyages', () => {
    const result = day([hub('A1', 0, '08:00'), hub('B1', 40, '09:00'), hub('B2', 40, '17:00'), hub('A2', 0, '18:00'),
        cache('G1', 39.5), cache('G2', 40.5), cache('G3', 41)]);
    const order = keys(result);
    assert.deepEqual([order.slice(0, 2), order.slice(-2)], [['A1', 'B1'], ['B2', 'A2']]);
});

test('heures sûres des autres étapes : la paire reste entre celles qui l’encadrent', () => {
    const result = day([cache('G1', 0, { localTime: '10:00' }), cache('G2', 0.5, { localTime: '16:00' }), cache('G3', 0.3),
        hub('A', 0.4, '12:00'), hub('B', 40)]);
    const order = keys(result);
    adjacent(result, 'A', 'B');
    assert.ok(order.indexOf('G1') < order.indexOf('A') && order.indexOf('B') < order.indexOf('G2'), order.join(' '));
    assert.equal(result.diagnostics.clockBacktrack, false);
});

test('ordre manuel : une séparation voulue est gardée, une gare ajoutée après rejoint l’autre', () => {
    const stops = [cache('G1', 0), cache('G2', 1), cache('G3', 2), hub('A', 0.9), hub('B', 40)];
    const apart = ranks('B', 'G1', 'A', 'G2', 'G3');
    assert.deepEqual(keys(day(stops, { overrides: apart })), ['B', 'G1', 'A', 'G2', 'G3']);
    // `B` pas encore classée : à côté de `A`, que l'utilisateur a placée.
    const later = day(stops, { overrides: ranks('G1', 'G2', 'A', 'G3') });
    adjacent(later, 'A', 'B');
    assert.deepEqual(keys(later).filter((key) => key !== 'B'), ['G1', 'G2', 'A', 'G3']);
    assert.equal(later.manual, true);
    // Les deux ajoutées à une journée déjà classée : en bloc, ordre gardé.
    const both = day(stops, { overrides: ranks('G2', 'G1', 'G3') });
    adjacent(both, 'A', 'B');
    assert.deepEqual(keys(both).filter((key) => key.startsWith('G')), ['G2', 'G1', 'G3']);
    // Une cache ajoutée ensuite ne coupe pas la paire classée.
    adjacent(day([...stops, cache('G4', 20)], { overrides: ranks('G1', 'G2', 'G3', 'A', 'B') }), 'A', 'B');
});

test('la veille oriente le voyage : on part de là où l’on a dormi', () => {
    // Nuit près de B, caches autour de A : B puis A, avant les caches.
    const stops = [cache('G1', 0), cache('G2', 1), cache('G3', 2), hub('A', 1.1), hub('B', 40)];
    const order = keys(day(stops, { prevEnd: [lonAt(41), 45] }));
    assert.deepEqual(order.slice(0, 2), ['B', 'A']);
    // Nuit près de A : les caches d'abord.
    assert.deepEqual(keys(day(stops, { prevEnd: [lonAt(-0.5), 45] })).slice(-2), ['A', 'B']);
});

test('le lendemain oriente le voyage : le train du soir y mène', () => {
    const place = (id, km) => ({ id, kind: 'place', category: 'station', name: `P${id}`, date: '2025-07-12', lat: 45, lon: lonAt(km) });
    const order = (tomorrow, extra = []) => keys(reconstructParcours({
        days: [{ date: '2025-07-12', stops: [cache('G1', 0), cache('G2', 1), cache('G3', 2)] }, { date: '2025-07-13', stops: [] },
            { date: '2025-07-14', stops: [cache('H1', tomorrow), cache('H2', tomorrow + 1)] }],
        places: [place(1, 1.9), place(2, 40), ...extra],
    }).days[0]);
    assert.deepEqual(order(41).slice(-2), ['place:1', 'place:2']);
    assert.deepEqual(order(-1).slice(0, 2), ['place:2', 'place:1']);
    // Déjà côte à côte, mais du mauvais côté de la journée.
    const edge = (tomorrow) => keys(reconstructParcours({
        days: [{ date: '2025-07-12', stops: [cache('G1', 0, { logId: 1 }), cache('G2', 1, { logId: 2 }), cache('G3', 2, { logId: 3 })] },
            { date: '2025-07-13', stops: [cache('H1', tomorrow)] }],
        places: [place(1, -0.3), place(2, -40)],
    }).days[0]);
    assert.deepEqual(edge(-41), ['G1', 'G2', 'G3', 'place:1', 'place:2']);
    assert.deepEqual(edge(3), ['place:2', 'place:1', 'G1', 'G2', 'G3']);
    // Base de départ du lendemain : elle prime sur ses étapes.
    const base = { id: 9, kind: 'base', role: 'start', category: 'lodging', name: 'Hôtel', date: '2025-07-14', lat: 45, lon: lonAt(41) };
    assert.deepEqual(order(-1, [base]).slice(-2), ['place:1', 'place:2']);
});

test('mémoire de l’ordonnancement, bases et boucle déclarée : la paire tient partout', () => {
    const place = (id, category, km, extra = {}) => ({
        id, kind: 'place', category, name: `P${id}`, date: '2025-07-12', lat: 45, lon: lonAt(km), ...extra,
    });
    const inputs = {
        days: [{ date: '2025-07-12', stops: [cache('G1', 0), cache('G2', 1), cache('G3', 2)] }],
        places: [place(1, 'station', 0.9), place(2, 'station', 40), { ...place(3, 'lodging', -1), kind: 'base', date: null },
            place(4, 'parking', -0.2, { loop: { keys: ['G1', 'G2'], back: true, mode: 'walk' } })],
    };
    const orderMemo = new Map();
    const first = reconstructParcours(inputs, { orderMemo });
    adjacent(first.days[0], 'place:1', 'place:2');
    const order = keys(first.days[0]);
    assert.deepEqual(order.slice(order.indexOf('place:4'), order.indexOf('place:4') + 3), ['place:4', 'G1', 'G2']);
    assert.deepEqual(reconstructParcours(inputs, { orderMemo }), first);
    assert.deepEqual(reconstructParcours(inputs), first);
});

test('sans paire séparée, l’ordre est rendu tel quel', () => {
    const stops = [hub('A', 0), hub('B', 40), cache('G', 41)];
    const path = [0, 1, 2];
    assert.equal(joinHubPairs(path, [[0, 1]], { stops, anchorMin: [null, null, null], cost: (km) => km }), path);
    assert.equal(joinHubPairs(path, [], { stops, anchorMin: [null, null, null], cost: (km) => km }), path);
});

// --- D'une journée à l'autre ---

const D = ['2025-07-12', '2025-07-13', '2025-07-14'];
const station = (id, d, km, extra = {}) => ({
    id, kind: 'place', category: 'station', name: `P${id}`, date: D[d], lat: 45, lon: lonAt(km), ...extra,
});
// Caches à Annecy (0 à 2 km), à Chambéry (40 à 42 km), à Lyon (100 à 102 km).
const TOWNS = [0, 40, 100];
const trip = (places, { overrides = [], towns = TOWNS, n = 2 } = {}) => reconstructParcours({
    days: towns.slice(0, n).map((km, d) => ({ date: D[d], stops: [0, 1, 2].map((k) => cache(`${'GHI'[d]}${k}`, km + k)) })),
    places, overrides,
});
const ends = (result, d) => { const order = keys(result.days[d]); return [order[0], order.at(-1)]; };

test('une gare par journée : la première finit la sienne, la seconde ouvre la suivante, en train', () => {
    const result = trip([station(1, 0, 0.9), station(2, 1, 40.9)]);
    assert.equal(ends(result, 0)[1], 'place:1');
    assert.equal(ends(result, 1)[0], 'place:2');
    assert.equal(result.days[1].arrivalMode, 'train');
    // Trois gares, trois jours : le deuxième sert à arriver, le troisième
    // reste une étape ordinaire.
    const three = trip([station(1, 0, 0.9), station(2, 1, 40.9), station(3, 2, 100.9)], { n: 3 });
    assert.deepEqual(three.days.map((d) => d.arrivalMode), [undefined, 'train', undefined]);
    assert.notEqual(ends(three, 2)[0], 'place:3');
});

test('arriver le matin et repartir le soir de la même gare', () => {
    const places = [station(1, 0, 0.9), station(2, 1, 40.9), station(3, 1, 40.9), station(4, 2, 100.9)];
    const result = trip(places, { n: 3 });
    assert.deepEqual(ends(result, 1), ['place:2', 'place:3']);
    assert.deepEqual(result.days.map((d) => d.arrivalMode), [undefined, 'train', 'train']);
    // Les heures disent laquelle sert à quoi.
    places[1].time = '19:00';
    assert.deepEqual(ends(trip(places, { n: 3 }), 1), ['place:3', 'place:2']);
});

test('après une paire du soir, la gare seule du lendemain ouvre la journée', () => {
    const result = trip([station(1, 0, 0.9, { time: '18:00' }), station(2, 0, 40, { time: '19:00' }), station(3, 1, 101)], { towns: [0, 100] });
    assert.deepEqual(keys(result.days[0]).slice(-2), ['place:1', 'place:2']);
    assert.equal(ends(result, 1)[0], 'place:3');
    assert.equal(result.days[1].arrivalMode, 'train');
});

test('rien ne bouge sans voyage possible : base, heures sûres, autre catégorie, même gare', () => {
    const alone = trip([station(1, 0, 0.9)]);
    const same = (places, options) => {
        const result = trip(places, options);
        assert.equal(result.days[1].arrivalMode, undefined);
        assert.notEqual(ends(result, 0)[1], 'place:1');
        return result;
    };
    // L'ordre de la première journée est celui qu'elle aurait seule.
    assert.deepEqual(keys(same([station(1, 0, 0.9), station(2, 1, 40.9, { category: 'airport' })]).days[0]), keys(alone.days[0]));
    same([station(1, 0, 0.9), station(2, 1, 1.5)]);
    same([station(1, 0, 0.9), station(2, 1, 40.9), { id: 9, kind: 'base', role: 'end', date: D[0], name: 'Hôtel', lat: 45, lon: lonAt(1) }]);
    same([station(1, 0, 0.9), station(2, 1, 40.9), { id: 9, kind: 'base', role: 'start', date: D[1], name: 'Hôtel', lat: 45, lon: lonAt(41) }]);
    // Partie le matin, arrivée tard, ou une heure sûre après elle.
    same([station(1, 0, 0.9, { time: '09:00' }), station(2, 1, 40.9)]);
    same([station(1, 0, 0.9), station(2, 1, 40.9, { time: '20:00' })]);
    same([station(1, 0, 0.9, { time: '14:00' }), station(2, 1, 40.9)], { overrides: [{ key: 'G2', pinnedTime: '17:00' }] });
});

test('ordre manuel : une gare classée au milieu y reste, au bout elle compte', () => {
    const places = [station(1, 0, 0.9), station(2, 1, 40.9)];
    const rank = (...order) => order.map((key, r) => ({ key, rank: r }));
    const middle = trip(places, { overrides: rank('G0', 'place:1', 'G1', 'G2') });
    assert.deepEqual(keys(middle.days[0]), ['G0', 'place:1', 'G1', 'G2']);
    assert.notEqual(ends(middle, 1)[0], 'place:2');
    const last = trip(places, { overrides: rank('G2', 'G0', 'G1', 'place:1') });
    assert.deepEqual(keys(last.days[0]), ['G2', 'G0', 'G1', 'place:1']);
    assert.equal(ends(last, 1)[0], 'place:2');
    // Journée classée avant d'y poser la gare : l'ordre des caches est gardé.
    assert.deepEqual(keys(trip(places, { overrides: rank('G2', 'G0', 'G1') }).days[0]), ['G2', 'G0', 'G1', 'place:1']);
});

test('voiture laissée près de la gare : pas de retour au parking avant le train de nuit', () => {
    const parking = station(5, 0, 2.2, { category: 'parking' });
    const near = [station(1, 0, 2.5), station(2, 1, 40.9)];
    const overrides = ['G0', 'G1', 'place:5', 'G2', 'place:1'].map((key, rank) => ({ key, rank }));
    const result = trip([parking, ...near], { overrides });
    assert.deepEqual(keys(result.days[0]), ['G0', 'G1', 'place:5', 'G2', 'place:1']);
    assert.equal(result.days[1].arrivalMode, 'train');
    assert.equal(keys(trip([parking, near[0]], { overrides }).days[0]).at(-1), 'place:5:back');
});

test('voyage de nuit : mêmes résultats avec la mémoire de l’ordonnancement, ancres changées entre deux passes', () => {
    const inputs = {
        days: TOWNS.slice(0, 2).map((km, d) => ({ date: D[d], stops: [0, 1, 2].map((k) => cache(`${'GH'[d]}${k}`, km + k)) })),
        places: [station(1, 0, 0.9), station(2, 1, 40.9)],
    };
    const orderMemo = new Map();
    // Une photo prise après l'arrivée supposée : la gare n'ouvre plus la journée.
    for (const photoAnchors of [null, new Map([['place:2', 1000], ['H0', 600]]), null]) {
        const memo = reconstructParcours(inputs, { orderMemo, photoAnchors });
        assert.deepEqual(memo, reconstructParcours(inputs, { photoAnchors }));
        assert.equal(memo.days[1].arrivalMode, photoAnchors ? undefined : 'train');
    }
});
