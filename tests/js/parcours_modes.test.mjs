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
    forcedNightMode,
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

test('jamais devinés, jamais routés', () => {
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
