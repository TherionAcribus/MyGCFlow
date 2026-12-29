// Moyens de transport d'un parcours (static/js/parcours_modes.mjs) : train,
// ferry, avion, et mode du trajet entre deux journées.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    LEG_MODES,
    MODE_COLORS,
    MODE_ICONS,
    TRANSIT_MODES,
    TRAVEL_MODES,
    arrivalModeFor,
    forcedNightMode,
    hubLegMode,
    nightOverrideKey,
} from '../../static/js/parcours_modes.mjs';
import {
    RECONSTRUCT_DEFAULTS,
    isParkingReturn,
    legForKm,
    legModeFor,
    reconstructParcours,
} from '../../static/js/parcours_reconstruct.mjs';
import { plannedEffects } from '../../static/js/parcours_planned.mjs';
import { routeRuns } from '../../static/js/parcours_routing.mjs';
import { parcoursLegModes, parcoursTravelAt } from '../../static/js/parcours_stats.mjs';
import {
    HEAD_MODES,
    buildParcoursTimeline,
    dayCardAt,
    headModeAt,
    isPlainNight,
    legTravelMode,
    nightLevelAt,
    travelModeOf,
} from '../../static/js/parcours_timeline.mjs';

const stop = (key, lon, logId, extra = {}) => ({
    key, kind: 'find', type: 'Traditional Cache', lon, lat: 45, logId, localTime: null, ...extra,
});
const TWO_DAYS = [
    { date: '2025-07-12', stops: [stop('A', 5, 1), stop('B', 5.01, 2)] },
    { date: '2025-07-13', stops: [stop('C', 9, 3), stop('D', 9.01, 4)] },
];
const night = (legMode, date = '2025-07-13') => ({ key: nightOverrideKey(date), legMode });

test('chaque mode a son pictogramme et sa couleur, tous distincts', () => {
    assert.deepEqual(Object.keys(MODE_ICONS), [...TRAVEL_MODES]);
    assert.deepEqual(Object.keys(MODE_COLORS), [...TRAVEL_MODES]);
    assert.equal(new Set(Object.values(MODE_ICONS)).size, TRAVEL_MODES.length);
    assert.equal(new Set(Object.values(MODE_COLORS)).size, TRAVEL_MODES.length);
    assert.deepEqual([...LEG_MODES], [...TRAVEL_MODES, 'straight']);
    assert.deepEqual([...HEAD_MODES], [...TRAVEL_MODES, 'night']);
});

test('durées estimées : plausibles, croissantes, attente comprise', () => {
    const minutes = (km, mode) => legForKm(km, RECONSTRUCT_DEFAULTS, mode).minutes;
    for (const mode of TRANSIT_MODES) {
        assert.equal(legForKm(100, RECONSTRUCT_DEFAULTS, mode).mode, mode);
        let last = 0;
        for (const km of [0.1, 5, 41, 42, 100, 400, 3000]) {
            assert.ok(minutes(km, mode) > last, `${mode} ${km} km`);
            last = minutes(km, mode);
        }
    }
    assert.ok(minutes(390, 'train') > 150 && minutes(390, 'train') < 210);   // Paris – Lyon
    assert.ok(minutes(40, 'ferry') > 80 && minutes(40, 'ferry') < 110);      // Calais – Douvres
    assert.ok(minutes(5800, 'plane') > 450 && minutes(5800, 'plane') < 540); // Paris – New York
});

test('jamais devinés à la distance, jamais routés', () => {
    for (const km of [0.1, 5, 200, 299, 301, 5000]) assert.ok(!['train', 'ferry'].includes(legModeFor(km)));
    for (const mode of TRANSIT_MODES) {
        const overrides = [{ key: 'leg:A>B', legMode: mode }];
        const recon = reconstructParcours({ days: [TWO_DAYS[0]], overrides });
        assert.deepEqual([recon.days[0].legs[0].mode, recon.days[0].legs[0].forced], [mode, mode]);
        assert.deepEqual(routeRuns(recon, new Map(overrides.map((o) => [o.key, o]))), []);
    }
});

test('mode imposé : prime sur la distance, une trace et la vitesse', () => {
    // Un ferry de 40 km n'est plus une voiture.
    assert.equal(travelModeOf({ mode: 'ferry', km: 40, forced: 'ferry' }, 90), 'ferry');
    assert.equal(travelModeOf({ mode: 'track', km: 40, forced: 'train' }, 30), 'train');
    assert.equal(travelModeOf({ mode: 'plane', km: 100 }, 60), 'plane');
});

test('parking : embarquer ne ramène pas à la voiture, un trajet en voiture si', () => {
    const days = [{ date: '2025-07-12', stops: [stop('B', 5.003, 2), stop('C', 5.006, 3), stop('E', 5.5, 4)] }];
    const places = [{ id: 7, kind: 'place', category: 'parking', name: 'P', date: '2025-07-12', lat: 45, lon: 5 }];
    const ranks = ['place:7', 'B', 'C', 'E'].map((key, rank) => ({ key, rank }));
    const keysWith = (legMode) => reconstructParcours({ days, places, overrides: [...ranks, { key: 'leg:C>E', legMode }] })
        .days[0].stops;
    assert.equal(keysWith('car').filter(isParkingReturn).length, 1);
    for (const mode of TRANSIT_MODES) {
        assert.deepEqual(keysWith(mode).map((s) => s.key), ['place:7', 'B', 'C', 'E'], mode);
    }
});

test('tracé de randonnée prévu : ignoré par un train', () => {
    const recon = reconstructParcours({ days: [TWO_DAYS[0]] });
    const points = Array.from({ length: 21 }, (_, i) => [5 + i * 0.0005, 45]);
    const planned = [{ id: 1, name: 'Rando', segments: [points], points }];
    const legsWith = (legMode) => plannedEffects(recon, planned,
        new Map(legMode ? [['leg:A>B', { key: 'leg:A>B', legMode }]] : [])).legs;
    assert.ok(legsWith(null).has('A>B')); // sans mode imposé, le tracé est suivi
    for (const mode of TRANSIT_MODES) assert.equal(legsWith(mode).size, 0, mode);
});

test('entre deux journées : clé par date, « ligne droite » et modes inconnus ignorés', () => {
    const map = (row) => new Map([[row.key, row]]);
    assert.equal(nightOverrideKey('2025-07-13'), 'night:2025-07-13');
    assert.equal(forcedNightMode(map(night('plane')), '2025-07-13'), 'plane');
    assert.equal(forcedNightMode(map(night('plane')), '2025-07-14'), null);
    assert.equal(forcedNightMode(map(night('straight')), '2025-07-13'), null);
    assert.equal(forcedNightMode(null, '2025-07-13'), null);
});

test('entre deux journées : la nuit par défaut, le voyage choisi sinon', () => {
    const plain = buildParcoursTimeline(reconstructParcours({ days: TWO_DAYS }));
    const flight = buildParcoursTimeline(reconstructParcours({ days: TWO_DAYS, overrides: [night('plane')] }));
    const index = plain.legs.findIndex((leg) => leg.night);
    const a = plain.legs[index];
    const b = flight.legs[index];
    assert.deepEqual([a.forced, isPlainNight(a), legTravelMode(plain, index)], [null, true, 'night']);
    // Toujours la transition entre les journées (`night`), mais un voyage.
    assert.deepEqual([b.night, b.forced, isPlainNight(b), legTravelMode(flight, index)], [true, 'plane', false, 'plane']);
    assert.ok(b.endQ - b.startQ > a.endQ - a.startQ);
    const mid = (leg) => (leg.startQ + leg.endQ) / 2;
    assert.equal(headModeAt(plain, mid(a)), 'night');
    assert.equal(headModeAt(flight, mid(b)), 'plane');
    // À l'arrivée : l'avion ; après une nuit, le trajet suivant.
    assert.equal(headModeAt(flight, b.endQ + 1), 'plane');
    assert.equal(headModeAt(plain, a.endQ + 1), 'walk');
    // Ni obscurité, ni carton du jour pendant la première moitié du voyage.
    assert.ok(nightLevelAt(plain, mid(a)) > 0.9);
    assert.equal(nightLevelAt(flight, mid(b)), 0);
    assert.equal(dayCardAt(plain, mid(a)).day, 1);
    assert.equal(dayCardAt(flight, mid(b)), null);
    // Le carton garde le même temps à l'écran.
    const cardQ = (tl, leg) => {
        let n = 0;
        for (let q = leg.startQ; q <= leg.endQ; q++) if (dayCardAt(tl, q)?.day === 1) n++;
        return n;
    };
    assert.ok(Math.abs(cardQ(plain, a) - cardQ(flight, b)) <= 1);
});

test('entre deux journées : réordonner la veille garde le mode', () => {
    const swapped = [{ key: 'B', rank: 0 }, { key: 'A', rank: 1 }, night('train')];
    const recon = reconstructParcours({ days: TWO_DAYS, overrides: swapped });
    assert.deepEqual(recon.days[0].stops.map((s) => s.key), ['B', 'A']);
    assert.equal(recon.days[1].arrivalMode, 'train');
    assert.equal('arrivalMode' in recon.days[0], false);
});

test('durée imposée : le total reste exact avec un voyage entre deux journées', () => {
    const recon = reconstructParcours({ days: TWO_DAYS, overrides: [night('plane')] });
    const natural = buildParcoursTimeline(recon);
    const tl = buildParcoursTimeline(recon, { timing: { msPerDay: 40, fixedTotal: true } });
    assert.equal(tl.quanta, natural.quanta);
});

test('Stats : distance par mode, le voyage entre deux journées sous son mode', () => {
    const modesOf = (overrides) => parcoursLegModes(buildParcoursTimeline(reconstructParcours({ days: TWO_DAYS, overrides })));
    assert.deepEqual(modesOf([]), ['walk', 'car', 'walk']);
    for (const mode of TRAVEL_MODES) assert.equal(modesOf([night(mode)])[1], mode);
    const tl = buildParcoursTimeline(reconstructParcours({
        days: TWO_DAYS, overrides: [night('ferry'), { key: 'leg:C>D', legMode: 'train' }],
    }));
    assert.deepEqual([...parcoursTravelAt(tl).byMode.keys()], ['walk', 'train', 'ferry']);
});

// --- De gare à gare, de port à port, d'aéroport à aéroport ---

// À 45° N, un degré de longitude fait 78,8 km.
const KM = 1 / 78.8;
const hubPlace = (id, category, km, extra = {}) => ({
    id, kind: 'place', category, name: `${category} ${id}`, date: '2025-07-12', lat: 45, lon: 5 + km * KM, ...extra,
});
// Journée réduite à des lieux, dans l'ordre donné.
const hubDay = (places, { overrides = [], ...inputs } = {}) => ({
    days: [{ date: '2025-07-12', stops: [] }], places,
    overrides: [...places.map((p, rank) => ({ key: `place:${p.id}`, rank })), ...overrides], ...inputs,
});
const firstLeg = (places, inputs) => reconstructParcours(hubDay(places, inputs)).days[0].legs[0];

test('deux lieux de même catégorie disent le transport, au-delà de leur distance minimale', () => {
    const at = (category) => ({ category });
    assert.deepEqual(['station', 'port', 'airport'].map((c) => hubLegMode(at(c), at(c), 400)), ['train', 'ferry', 'plane']);
    // Correspondance à pied, quais d'un même port, Roissy – Orly.
    assert.equal(hubLegMode(at('station'), at('station'), 0.5), null);
    assert.equal(hubLegMode(at('port'), at('port'), 0.1), null);
    assert.equal(hubLegMode(at('port'), at('port'), 0.5), 'ferry');
    assert.equal(hubLegMode(at('airport'), at('airport'), 35), null);
    // Catégories différentes, autres catégories, étapes sans catégorie.
    assert.equal(hubLegMode(at('station'), at('airport'), 400), null);
    for (const c of ['parking', 'lodging', 'other', 'constructor', undefined]) assert.equal(hubLegMode(at(c), at(c), 400), null, c);
    assert.equal(hubLegMode(null, undefined, NaN), null);
});

test('de gare à gare : durée, pictogramme et routage suivent, sans être un mode imposé', () => {
    for (const [category, mode] of [['station', 'train'], ['port', 'ferry'], ['airport', 'plane']]) {
        const recon = reconstructParcours(hubDay([hubPlace(1, category, 0), hubPlace(2, category, 100)]));
        const [leg] = recon.days[0].legs;
        assert.deepEqual([leg.mode, leg.hub, leg.forced], [mode, mode, null]);
        assert.equal(leg.minutes, legForKm(leg.km, RECONSTRUCT_DEFAULTS, mode).minutes);
        assert.deepEqual(routeRuns(recon), [], mode);
        const tl = buildParcoursTimeline(recon);
        assert.equal(legTravelMode(tl, 0), mode);
        assert.equal(!!tl.legs[0].arc, mode === 'plane');
        assert.deepEqual(parcoursLegModes(tl), [mode]);
    }
    // Entre gare et aéroport, ou d'un aéroport au voisin : la route.
    for (const places of [[hubPlace(1, 'station', 0), hubPlace(2, 'airport', 20)], [hubPlace(1, 'airport', 0), hubPlace(2, 'airport', 35)]]) {
        const recon = reconstructParcours(hubDay(places));
        assert.deepEqual([recon.days[0].legs[0].mode, 'hub' in recon.days[0].legs[0]], ['car', false]);
        assert.equal(routeRuns(recon).length, 1);
    }
    // Un long trajet en train n'est pas pris pour un vol.
    assert.equal(firstLeg([hubPlace(1, 'station', 0), hubPlace(2, 'station', 400)]).mode, 'train');
});

test('de gare à gare : le choix de l’utilisateur prime', () => {
    const places = [hubPlace(1, 'station', 0), hubPlace(2, 'station', 100)];
    for (const legMode of LEG_MODES) {
        const leg = firstLeg(places, { overrides: [{ key: 'leg:place:1>place:2', legMode }] });
        assert.deepEqual([leg.mode, leg.forced, 'hub' in leg], [legMode, legMode, false]);
    }
    // Boucle de parking déclarée à pied : ses trajets intérieurs aussi.
    const loop = { keys: ['place:1', 'place:2'], back: true, mode: 'walk' };
    const recon = reconstructParcours(hubDay([hubPlace(9, 'parking', -1, { loop }), hubPlace(1, 'station', 0), hubPlace(2, 'station', 3)]));
    assert.deepEqual(recon.days[0].legs.map((leg) => leg.mode), ['walk', 'walk', 'walk']);
});

test('de gare à gare sur une trace : le train, sauf à l’allure de la marche', () => {
    const track = (extra) => ({ mode: 'track', km: 40, ...extra });
    assert.equal(travelModeOf(track({}), 40), 'car');
    assert.equal(travelModeOf(track({ hub: 'train' }), 40), 'train');
    assert.equal(travelModeOf(track({ hub: 'train', km: 8 }), 120), 'walk');
    assert.equal(travelModeOf(track({ hub: 'train', forced: 'bike' }), 40), 'bike');
});

test('de gare à gare : un tracé de randonnée qui les relie prime', () => {
    const recon = reconstructParcours(hubDay([hubPlace(1, 'station', 0), hubPlace(2, 'station', 3)]));
    assert.equal(recon.days[0].legs[0].mode, 'train');
    const points = Array.from({ length: 61 }, (_, i) => [5 + i * 0.05 * KM, 45]);
    const { hints } = plannedEffects(recon, [{ id: 1, name: 'Rando', segments: [points], points }]);
    const [leg] = reconstructParcours(hubDay([hubPlace(1, 'station', 0), hubPlace(2, 'station', 3)]), { legHints: hints }).days[0].legs;
    assert.deepEqual([leg.mode, 'hub' in leg], ['walk', false]);
});

test('parking puis gare : le train ferme la boucle sans retour à la voiture', () => {
    const stops = (category) => reconstructParcours(hubDay([hubPlace(9, 'parking', 0), hubPlace(1, category, 0.4), hubPlace(2, category, 40)])).days[0].stops;
    assert.equal(stops('station').filter(isParkingReturn).length, 0);
    assert.equal(stops('meal').filter(isParkingReturn).length, 1);
});

test('entre deux journées : le vol de nuit d’aéroport à aéroport, ou la nuit imposée', () => {
    const inputs = (second, overrides = []) => ({
        days: TWO_DAYS, overrides: [{ key: 'A', rank: 0 }, { key: 'B', rank: 1 }, { key: 'place:1', rank: 2 },
            { key: 'place:2', rank: 0 }, { key: 'C', rank: 1 }, { key: 'D', rank: 2 }, ...overrides],
        places: [hubPlace(1, 'airport', 1), hubPlace(2, second, 300, { date: '2025-07-13' })],
    });
    const arrival = (...args) => reconstructParcours(inputs(...args)).days[1].arrivalMode;
    assert.equal(arrival('airport'), 'plane');
    assert.equal(arrival('lodging'), undefined);
    assert.equal(arrival('airport', [night('night')]), undefined);
    assert.equal(arrival('airport', [night('car')]), 'car');
    const tl = buildParcoursTimeline(reconstructParcours(inputs('airport')));
    const leg = tl.legs.find((l) => l.night);
    assert.deepEqual([isPlainNight(leg), leg.forced, leg.arc], [false, 'plane', true]);
    // La nuit imposée reste une nuit là où rien ne serait déduit.
    assert.equal(forcedNightMode(new Map([['night:2025-07-13', night('night')]]), '2025-07-13'), 'night');
    assert.equal(arrivalModeFor(new Map([['night:2025-07-13', night('night')]]), '2025-07-13', null, null, NaN), null);
});
