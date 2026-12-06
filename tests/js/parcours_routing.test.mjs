// Itinéraires d'un parcours (static/js/parcours_routing.mjs).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forcedLegMode, legOverrideKey, reconstructParcours } from '../../static/js/parcours_reconstruct.mjs';
import {
    cacheKey,
    legModeFor,
    anchorPath,
    pendingRuns,
    routeEffects,
    routeRuns,
} from '../../static/js/parcours_routing.mjs';

const LON_PER_KM = 1 / (111.195 * Math.cos(45 * Math.PI / 180));
const applyMap = (rows) => new Map(rows.map((o) => [o.key, o]));
const stop = (key, km, extra = {}) => ({
    key, kind: 'find', type: 'Traditional Cache', lon: 5 + km * LON_PER_KM, lat: 45, logId: null, localTime: null, ...extra,
});
// A —0,5 km— B —0,5 km— C —20 km— D —1 km— E (logs dans l'ordre).
const DAYS = [{
    date: '2025-07-12',
    stops: [stop('A', 0, { logId: 1 }), stop('B', 0.5, { logId: 2 }), stop('C', 1, { logId: 3 }),
        stop('D', 21, { logId: 4 }), stop('E', 22, { logId: 5 })],
}];

test('mode d’un trajet : imposé, sinon selon la distance', () => {
    assert.equal(legModeFor(0.8), 'walk');
    assert.equal(legModeFor(12), 'car');
    assert.equal(legModeFor(450), 'straight');
    assert.equal(legModeFor(12, 'bike'), 'bike');
    assert.equal(legModeFor(0.3, 'straight'), 'straight');
    assert.equal(legModeFor(0.3, 'avion'), 'walk');
});

test('requêtes : une par suite de même profil, ni ligne droite ni trace', () => {
    const recon = reconstructParcours({ days: DAYS });
    const runs = routeRuns(recon);
    assert.deepEqual(runs.map((r) => [r.profile, r.keys]), [
        ['foot', ['A>B', 'B>C']],
        ['car', ['C>D']],
        ['foot', ['D>E']],
    ]);
    assert.equal(runs[0].waypoints.length, 3);
    // Mode imposé et trajet déjà sur une trace.
    const forced = routeRuns(recon, new Map([['C', { legMode: 'straight' }], ['D', { legMode: 'bike' }]]),
        { skip: new Set(['A>B']) });
    assert.deepEqual(forced.map((r) => [r.profile, r.keys]), [['foot', ['B>C']], ['bike', ['D>E']]]);
});

const at = (key) => {
    const s = DAYS[0].stops.find((x) => x.key === key);
    return [s.lon, s.lat];
};

test('effets : durées (stationnement compris en voiture), chemins, trajets manquants', () => {
    const recon = reconstructParcours({ days: DAYS });
    const runs = routeRuns(recon);
    const cache = new Map([
        [cacheKey('foot', 'A>B'), { path: [at('A'), [5.003, 45.001], at('B')], distanceM: 650, durationS: 480 }],
        [cacheKey('foot', 'B>C'), { path: null }],                               // pas de route
        [cacheKey('car', 'C>D'), { path: [at('C'), [5.2, 45.05], at('D')], distanceM: 26000, durationS: 1500 }],
    ]);
    const { hints, paths, missing } = routeEffects(runs, cache);
    assert.deepEqual(hints.get('A>B'), { minutes: 8, km: 0.65, mode: 'walk' });
    assert.deepEqual(hints.get('C>D'), { minutes: 25 + 5, km: 26, mode: 'car' });
    assert.equal(hints.has('B>C'), false);
    assert.deepEqual([...paths.keys()], ['A>B', 'C>D']);
    assert.equal(missing, 1);                                                   // D>E
    assert.deepEqual(pendingRuns(runs, cache).map((r) => r.keys), [['D>E']]);
});

test('raccord : le chemin rejoint ses deux étapes, bouts hors sentier comptés à pied', () => {
    // Itinéraire rattaché à un sentier à ~110 m au nord de A et de B.
    const north = 0.001;
    const raw = [[at('A')[0], 45 + north], [at('B')[0], 45 + north]];
    const anchored = anchorPath(raw, at('A'), at('B'));
    assert.deepEqual(anchored.path, [at('A'), ...raw, at('B')]);
    assert.ok(Math.abs(anchored.offKm - 2 * 0.1112) < 0.002);
    // Sur l'étape (arrondi du fournisseur) : rien n'est ajouté.
    const exact = anchorPath([[at('A')[0] + 1e-6, 45], at('B')], at('A'), at('B'));
    assert.equal(exact.path.length, 2);
    assert.equal(exact.offKm, 0);

    const runs = routeRuns(reconstructParcours({ days: DAYS }));
    const cache = new Map([
        [cacheKey('foot', 'A>B'), { path: raw, distanceM: 500, durationS: 400 }],
        // Deuxième trajet rattaché à un AUTRE sentier, au sud : sans raccord,
        // le trait sautait du sentier nord au sentier sud en B.
        [cacheKey('foot', 'B>C'), { path: [[at('B')[0], 45 - north], [at('C')[0], 45 - north]], distanceM: 500, durationS: 400 }],
    ]);
    const { hints, paths } = routeEffects(runs, cache);
    assert.deepEqual(paths.get('A>B').at(-1), at('B'));
    assert.deepEqual(paths.get('B>C')[0], at('B'));
    const ab = hints.get('A>B');
    assert.ok(Math.abs(ab.km - (0.5 + anchored.offKm)) < 1e-9);
    assert.ok(Math.abs(ab.minutes - (400 / 60 + anchored.offKm / 4.5 * 60)) < 1e-9);
});

test('reconstruction : la durée d’un itinéraire remplace l’estimation', () => {
    const before = reconstructParcours({ days: DAYS }).days[0].stops;
    const legHints = new Map([['C>D', { minutes: 90, km: 30, mode: 'car' }]]);
    const after = reconstructParcours({ days: DAYS }, { legHints }).days[0];
    const gap = (stops, a, b) => stops.find((s) => s.key === b).arrivalMin - stops.find((s) => s.key === a).arrivalMin;
    const visitC = after.stops.find((s) => s.key === 'C').visitMin;
    assert.equal(Math.round(gap(after.stops, 'C', 'D') - visitC), 90);
    assert.notEqual(Math.round(gap(before, 'C', 'D')), Math.round(gap(after.stops, 'C', 'D')));
    const leg = after.legs.find((l) => l.from === 'C');
    assert.deepEqual([leg.mode, leg.km, leg.routed], ['car', 30, true]);
    // Mode imposé, sans itinéraire : estimation au vélo.
    const bike = reconstructParcours({ days: DAYS, overrides: [{ key: 'C', legMode: 'bike' }] }).days[0];
    assert.equal(bike.legs.find((l) => l.from === 'C').mode, 'bike');
});

test('mode imposé attaché au segment : clé « leg:départ>arrivée », perdu si l’ordre change', () => {
    const forced = { days: DAYS, overrides: [{ key: legOverrideKey('C', 'D'), legMode: 'bike' }] };
    const day = reconstructParcours(forced).days[0];
    const cd = day.legs.find((l) => l.from === 'C');
    assert.deepEqual([cd.mode, cd.forced], ['bike', 'bike']);
    assert.equal(day.legs.find((l) => l.from === 'A').forced, null);
    assert.deepEqual(routeRuns(reconstructParcours(forced), applyMap(forced.overrides)).map((r) => r.profile),
        ['foot', 'bike', 'foot']);
    // D placée avant C : le segment C → D n'existe plus, rien d'imposé.
    const moved = reconstructParcours({ ...forced, overrides: [...forced.overrides,
        { key: 'A', rank: 0 }, { key: 'B', rank: 1 }, { key: 'D', rank: 2 }, { key: 'C', rank: 3 }, { key: 'E', rank: 4 }] }).days[0];
    assert.deepEqual(moved.stops.map((s) => s.key), ['A', 'B', 'D', 'C', 'E']);
    assert.ok(moved.legs.every((l) => l.forced === null));
});

test('mode imposé : ancien format sur l’étape de départ lu à défaut du segment', () => {
    const overrides = applyMap([{ key: 'C', legMode: 'car' }, { key: legOverrideKey('A', 'B'), legMode: 'bike' }]);
    assert.equal(forcedLegMode(overrides, 'C', 'D'), 'car');
    assert.equal(forcedLegMode(overrides, 'A', 'B'), 'bike');
    assert.equal(forcedLegMode(overrides, 'B', 'C'), null);
    // Le segment prime sur l'ancien format.
    overrides.set(legOverrideKey('C', 'D'), { legMode: 'walk' });
    assert.equal(forcedLegMode(overrides, 'C', 'D'), 'walk');
    assert.equal(forcedLegMode(applyMap([{ key: legOverrideKey('C', 'D'), legMode: 'avion' }]), 'C', 'D'), null);
});

test('ligne droite : mode « straight », imposée ou au-delà de 300 km, jamais routée', () => {
    const far = [{ date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 400, { logId: 2 }), stop('C', 401, { logId: 3 })] }];
    const day = reconstructParcours({ days: far }).days[0];
    assert.deepEqual(day.legs.map((l) => l.mode), ['straight', 'walk']);
    const forced = reconstructParcours({ days: DAYS, overrides: [{ key: legOverrideKey('C', 'D'), legMode: 'straight' }] });
    const leg = forced.days[0].legs.find((l) => l.from === 'C');
    assert.deepEqual([leg.mode, leg.forced], ['straight', 'straight']);
    // Durée estimée comme en voiture.
    assert.ok(leg.minutes > 0);
    assert.ok(!routeRuns(forced, applyMap([{ key: legOverrideKey('C', 'D'), legMode: 'straight' }]))
        .some((r) => r.keys.includes('C>D')));
});

test('parcours à vélo : les trajets courts au vélo, la voiture au-delà de bikeMaxKm', () => {
    const opts = { softMode: 'bike', bikeMaxKm: 20, walkMaxKm: 1.5 };
    assert.equal(legModeFor(0.8, null, opts), 'bike');
    assert.equal(legModeFor(12, null, opts), 'bike');
    assert.equal(legModeFor(25, null, opts), 'car');
    assert.equal(legModeFor(0.8, 'walk', opts), 'walk');                       // imposé : prime
    // Le mode doux vient du parcours (`soft_mode`), passe par la
    // reconstruction jusqu'aux requêtes : profil vélo, plus de voiture pour
    // les 12 km de C à D ; voiture pour les 40 km de D à E.
    const days = [{
        date: '2025-07-12',
        stops: [stop('A', 0, { logId: 1 }), stop('B', 0.5, { logId: 2 }), stop('C', 1, { logId: 3 }),
            stop('D', 13, { logId: 4 }), stop('E', 53, { logId: 5 })],
    }];
    const recon = reconstructParcours({ days, parcours: { soft_mode: 'bike' } });
    assert.equal(recon.softMode, 'bike');
    assert.deepEqual(routeRuns(recon).map((r) => [r.profile, r.keys]), [
        ['bike', ['A>B', 'B>C', 'C>D']],
        ['car', ['D>E']],
    ]);
    assert.deepEqual(recon.days[0].legs.map((l) => l.mode), ['bike', 'bike', 'bike', 'car']);
    // Parcours à pied (défaut, ou valeur inconnue) : jamais de vélo deviné.
    const onFoot = reconstructParcours({ days, parcours: { soft_mode: 'trottinette' } });
    assert.equal(onFoot.softMode, 'walk');
    assert.deepEqual(onFoot.days[0].legs.map((l) => l.mode), ['walk', 'walk', 'car', 'car']);
    // Mêmes trajets : le vélo va plus vite que la marche.
    const minutes = (r) => r.days[0].legs[0].minutes;
    assert.ok(minutes(recon) < minutes(onFoot));
});
