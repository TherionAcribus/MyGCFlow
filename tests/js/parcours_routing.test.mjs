// Itinéraires d'un parcours (static/js/parcours_routing.mjs).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forcedLegMode, legOverrideKey, reconstructParcours } from '../../static/js/parcours_reconstruct.mjs';
import {
    cacheKey,
    legModeFor,
    MAX_RUN_WAYPOINTS,
    anchorPath,
    legVia,
    partKey,
    pendingRuns,
    VIA_SNAP_KM,
    straightViaPaths,
    routeEffects,
    routeRuns,
    runsForLeg,
} from '../../static/js/parcours_routing.mjs';
import { MAX_VIA_POINTS } from '../../static/js/parcours_via.mjs';

const LON_PER_KM = 1 / (111.195 * Math.cos(45 * Math.PI / 180));
const applyMap = (rows) => new Map(rows.map((o) => [o.key, o]));
const bareKeys = (keys) => keys.map((k) => k.split('@')[0]);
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
    assert.deepEqual(runs.map((r) => [r.profile, bareKeys(r.keys)]), [
        ['foot', ['A>B', 'B>C']],
        ['car', ['C>D']],
        ['foot', ['D>E']],
    ]);
    assert.equal(runs[0].waypoints.length, 3);
    // Mode imposé et trajet déjà sur une trace.
    const forced = routeRuns(recon, new Map([['C', { legMode: 'straight' }], ['D', { legMode: 'bike' }]]),
        { skip: new Set(['A>B']) });
    assert.deepEqual(forced.map((r) => [r.profile, bareKeys(r.keys)]), [['foot', ['B>C']], ['bike', ['D>E']]]);
});

const at = (key) => {
    const s = DAYS[0].stops.find((x) => x.key === key);
    return [s.lon, s.lat];
};

test('cache de page : déplacer une étape redemande le trajet', () => {
    const a = stop('A', 0, { logId: 1 });
    const b = stop('B', 0.5, { logId: 2 });
    const dayOf = (last) => [{ date: '2025-07-12', stops: [a, last] }];
    const runs = routeRuns(reconstructParcours({ days: dayOf(b) }));
    assert.equal(runs.length, 1);
    assert.equal(runs[0].keys.length, 1);
    const cache = new Map([
        [cacheKey('foot', runs[0].keys[0]), { path: [[a.lon, 45], [b.lon, 45]], distanceM: 500, durationS: 400 }],
    ]);
    // Sans déplacement : le cache est servi, rien n'est redemandé.
    assert.deepEqual(pendingRuns(runs, cache), []);
    assert.deepEqual(routeEffects(runs, cache).paths.get('A>B'), [[a.lon, 45], [b.lon, 45]]);

    // B glissée ~500 m plus loin : l'ancien chemin ne vaut plus.
    const movedB = stop('B', 1, { logId: 2 });
    const movedRuns = routeRuns(reconstructParcours({ days: dayOf(movedB) }));
    assert.notEqual(movedRuns[0].keys[0], runs[0].keys[0]);
    assert.equal(pendingRuns(movedRuns, cache).length, 1);
    const effects = routeEffects(movedRuns, cache);
    assert.equal(effects.paths.has('A>B'), false);
    assert.equal(effects.hints.has('A>B'), false);
    assert.equal(effects.missing, 1);
});

test('effets : durées (stationnement compris en voiture), chemins, trajets manquants', () => {
    const recon = reconstructParcours({ days: DAYS });
    const runs = routeRuns(recon);
    const cache = new Map([
        [cacheKey('foot', runs[0].keys[0]), { path: [at('A'), [5.003, 45.001], at('B')], distanceM: 650, durationS: 480 }],
        [cacheKey('foot', runs[0].keys[1]), { path: null }],                     // pas de route
        [cacheKey('car', runs[1].keys[0]), { path: [at('C'), [5.2, 45.05], at('D')], distanceM: 26000, durationS: 1500 }],
    ]);
    const { hints, paths, states, missing } = routeEffects(runs, cache);
    // Les chemins simulés partent pile des étapes : rien hors chemin.
    assert.deepEqual(hints.get('A>B'), { minutes: 8, km: 0.65, mode: 'walk', offKm: 0 });
    assert.deepEqual(hints.get('C>D'), { minutes: 25 + 5, km: 26, mode: 'car', offKm: 0 });
    assert.equal(hints.has('B>C'), false);
    assert.deepEqual([...paths.keys()], ['A>B', 'C>D']);
    assert.equal(missing, 1);                                                   // D>E
    assert.equal(states.get('A>B'), 'ready');
    assert.equal(states.get('B>C'), 'no-route');
    assert.equal(states.get('C>D'), 'ready');
    assert.equal(states.get('D>E'), 'pending');
    assert.deepEqual(pendingRuns(runs, cache).map((r) => bareKeys(r.keys)), [['D>E']]);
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

    // Chemin dégénéré d'un seul point (étapes rattachées au même endroit du
    // chemin) : le raccord reconstruit étape → point de rattachement → étape.
    const snap = [5.001, 45.001];
    const degenerate = anchorPath([snap], at('A'), at('B'));
    assert.deepEqual(degenerate.path, [at('A'), snap, at('B')]);

    const runs = routeRuns(reconstructParcours({ days: DAYS }));
    const cache = new Map([
        [cacheKey('foot', runs[0].keys[0]), { path: raw, distanceM: 500, durationS: 400 }],
        // Deuxième trajet rattaché à un AUTRE sentier, au sud : sans raccord,
        // le trait sautait du sentier nord au sentier sud en B.
        [cacheKey('foot', runs[0].keys[1]), { path: [[at('B')[0], 45 - north], [at('C')[0], 45 - north]], distanceM: 500, durationS: 400 }],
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
        .some((r) => bareKeys(r.keys).includes('C>D')));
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
    assert.deepEqual(routeRuns(recon).map((r) => [r.profile, bareKeys(r.keys)]), [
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

test('points de passage : un trajet découpé en tronçons, routés dans la même suite', () => {
    const v1 = [5.003, 45.002];
    const v2 = [5.005, 45.002];
    const overrides = applyMap([{ key: legOverrideKey('A', 'B'), via: [v1, v2] }]);
    assert.deepEqual(legVia(overrides, 'A', 'B'), [v1, v2]);
    assert.equal(legVia(overrides, 'B', 'C'), null);
    const runs = routeRuns(reconstructParcours({ days: DAYS }), overrides);
    const walk = runs[0];
    assert.deepEqual(walk.keys, [partKey('A>B', at('A'), v1), partKey('A>B', v1, v2), partKey('A>B', v2, at('B')),
        partKey('B>C', at('B'), at('C'))]);
    assert.deepEqual(walk.waypoints, [at('A'), v1, v2, at('B'), at('C')]);
    assert.deepEqual(walk.legs.map((l) => [l.key, l.part, l.parts]),
        [['A>B', 0, 3], ['A>B', 1, 3], ['A>B', 2, 3], ['B>C', 0, 1]]);
    // Déplacer un point ne change que les deux tronçons qui le touchent.
    const moved = routeRuns(reconstructParcours({ days: DAYS }),
        applyMap([{ key: legOverrideKey('A', 'B'), via: [v1, [5.0051, 45.002]] }]))[0];
    assert.equal(moved.keys[0], walk.keys[0]);
    assert.notEqual(moved.keys[1], walk.keys[1]);
    assert.notEqual(moved.keys[2], walk.keys[2]);
});

test('100 points de passage : tronçons découpés en requêtes de 50 points au plus', () => {
    // Le plafond utilisateur ne change pas la limite fournisseur : 101
    // tronçons pour un trajet complet, répartis en trois suites (49 + 49 + 3
    // tronçons, donc 50 points au plus par requête).
    assert.equal(MAX_VIA_POINTS, 100);
    assert.equal(MAX_RUN_WAYPOINTS, 50);
    const a = DAYS[0].stops[0];
    const b = DAYS[0].stops[1];
    const via = Array.from({ length: MAX_VIA_POINTS }, (_, i) => [
        a.lon + (b.lon - a.lon) * (i + 1) / (MAX_VIA_POINTS + 1),
        a.lat + (b.lat - a.lat) * (i + 1) / (MAX_VIA_POINTS + 1) + 0.00001,
    ]);
    const days = [{ date: '2025-07-12', stops: [a, b] }];
    const runs = routeRuns(reconstructParcours({ days }),
        applyMap([{ key: legOverrideKey('A', 'B'), via }]));
    assert.deepEqual(runs.map((run) => run.keys.length), [49, 49, 3]);
    assert.deepEqual(runs.map((run) => run.waypoints.length), [50, 50, 4]);
    assert.equal(runs.every((run) => run.waypoints.length <= MAX_RUN_WAYPOINTS), true);
    assert.equal(runs.flatMap((run) => run.legs).every((leg) => leg.key === 'A>B'), true);
});

test('points de passage : tronçons recollés, bouts raccordés aux étapes seulement', () => {
    const v1 = [5.003, 45.002];
    const overrides = applyMap([{ key: legOverrideKey('A', 'B'), via: [v1] }]);
    const runs = routeRuns(reconstructParcours({ days: DAYS }), overrides);
    const [k0, k1] = runs[0].keys;
    // Pas encore calculé : ligne brisée par les points (brouillon), sans durée.
    let effects = routeEffects(runs, new Map());
    assert.deepEqual(effects.drafts.get('A>B'), [at('A'), v1, at('B')]);
    assert.equal(effects.paths.has('A>B'), false);
    assert.equal(effects.missing, 4);                                           // A>B (une fois), B>C, C>D, D>E
    // Calculé : le service rattache v1 à un sentier voisin (v1s) — le trajet
    // passe par v1s sans aller-retour jusqu'à v1 ; seuls ses bouts rejoignent
    // les étapes.
    const v1s = [5.003, 45.0021];
    const a0 = [at('A')[0], 45.0001];
    const cache = new Map([
        [cacheKey('foot', k0), { path: [a0, v1s], distanceM: 300, durationS: 240 }],
        [cacheKey('foot', k1), { path: [v1s, at('B')], distanceM: 400, durationS: 300 }],
    ]);
    effects = routeEffects(runs, cache);
    assert.deepEqual(effects.paths.get('A>B'), [at('A'), a0, v1s, at('B')]);
    const hint = effects.hints.get('A>B');
    const off = anchorPath([a0, v1s, at('B')], at('A'), at('B')).offKm;
    assert.ok(Math.abs(hint.km - (0.7 + off)) < 1e-9);
    assert.ok(Math.abs(hint.minutes - (540 / 60 + off / 4.5 * 60)) < 1e-9);
    // Le hors chemin est exposé pour la ligne du trajet (seuil d'affichage
    // côté panneau).
    assert.ok(Math.abs(hint.offKm - off) < 1e-9);
    assert.equal(effects.drafts.has('A>B'), false);
    // Un tronçon sans route : ligne droite au pas du mode, le reste routé.
    cache.set(cacheKey('foot', k1), { path: null });
    effects = routeEffects(runs, cache);
    assert.deepEqual(effects.paths.get('A>B').slice(-2), [v1, at('B')]);
    const straight = effects.hints.get('A>B');
    assert.ok(straight.km > 0.3);
});

test('points de passage sans itinéraire : ligne brisée par les points', () => {
    const v1 = [5.2, 45.1];
    const recon = reconstructParcours({ days: DAYS });
    // C → D en ligne droite imposée : jamais routé, ligne brisée.
    const straight = applyMap([{ key: legOverrideKey('C', 'D'), legMode: 'straight', via: [v1] }]);
    assert.deepEqual(straightViaPaths(recon, straight), new Map([['C>D', [at('C'), v1, at('D')]]]));
    assert.equal(routeRuns(recon, straight).some((r) => r.legs.some((l) => l.key === 'C>D')), false);
    // Trajet routable : laissé au calcul… sauf itinéraires désactivés.
    const routable = applyMap([{ key: legOverrideKey('A', 'B'), via: [v1] }]);
    assert.equal(straightViaPaths(recon, routable).size, 0);
    assert.deepEqual(straightViaPaths(recon, routable, { routing: false }).get('A>B'), [at('A'), v1, at('B')]);
    // Trajet sur une trace : la trace prime.
    assert.equal(straightViaPaths(recon, routable, { routing: false, skip: new Set(['A>B']) }).size, 0);
});

test('point hors des chemins du service : ses tronçons passent en ligne droite', () => {
    // Sentier inconnu du service : il rattache le point à une route à
    // ~220 m (au nord) et y fait passer le trajet.
    const v1 = [5.003, 45.0];
    const road = [5.003, 45.002];
    const recon = reconstructParcours({ days: DAYS });
    const runsOf = (via) => routeRuns(recon, applyMap([{ key: legOverrideKey('A', 'B'), via: [via] }]));
    const routed = (runs) => new Map([
        [cacheKey('foot', runs[0].keys[0]), { path: [at('A'), road], distanceM: 900, durationS: 700 }],
        [cacheKey('foot', runs[0].keys[1]), { path: [road, at('B')], distanceM: 900, durationS: 700 }],
    ]);
    assert.ok(VIA_SNAP_KM < 0.2);

    // Automatique : rattaché loin → ligne droite A → v1 → B, au pas.
    let runs = runsOf(v1);
    let effects = routeEffects(runs, routed(runs));
    assert.deepEqual(effects.paths.get('A>B'), [at('A'), v1, at('B')]);
    assert.deepEqual(effects.autoLines.get('A>B'), [0]);
    const km = effects.hints.get('A>B').km;
    assert.ok(Math.abs(effects.hints.get('A>B').minutes - km / 4.5 * 60) < 1e-9);

    // « Par les chemins » imposé : le trajet du service, même loin.
    runs = runsOf([...v1, 'route']);
    effects = routeEffects(runs, routed(runs));
    assert.deepEqual(effects.paths.get('A>B'), [at('A'), road, at('B')]);
    assert.equal(effects.autoLines.has('A>B'), false);

    // « Ligne droite » imposée : ses tronçons ne sont même pas demandés.
    runs = runsOf([...v1, 'line']);
    assert.equal(runs[0].keys.some((k) => k.startsWith('A>B')), false);
    assert.deepEqual(runs[0].lines.map((l) => [l.key, l.part]), [['A>B', 0], ['A>B', 1]]);
    assert.deepEqual(pendingRuns(runs, new Map()).flatMap((r) => bareKeys(r.keys)), ['B>C', 'C>D', 'D>E']);
    effects = routeEffects(runs, new Map());
    assert.deepEqual(effects.paths.get('A>B'), [at('A'), v1, at('B')]);
    assert.equal(effects.drafts.has('A>B'), false);
    // Ligne droite imposée sur tous ses tronçons : un choix, pas un état
    // d'erreur ni un calcul en attente.
    assert.equal(effects.states.has('A>B'), false);
    // Les trajets voisins reprennent leur suite après la ligne droite.
    assert.deepEqual(runs[1].waypoints[0], at('B'));
});

test('recalcul ciblé : les suites ne gardent que les tronçons du trajet demandé', () => {
    const v1 = [5.003, 45.002];
    const v2 = [5.005, 45.002];
    const overrides = applyMap([{ key: legOverrideKey('A', 'B'), via: [v1, v2] }]);
    const runs = routeRuns(reconstructParcours({ days: DAYS }), overrides);
    const targeted = runsForLeg(runs, 'A>B');
    assert.equal(targeted.length, 1);
    assert.deepEqual(targeted[0].keys, runs[0].keys.slice(0, 3));
    assert.deepEqual(targeted[0].waypoints, [at('A'), v1, v2, at('B')]);
    assert.deepEqual(targeted[0].legs.map((leg) => [leg.key, leg.part, leg.parts]),
        [['A>B', 0, 3], ['A>B', 1, 3], ['A>B', 2, 3]]);
    // La suite d'origine n'est pas mutée : B → C y reste à la suite.
    assert.equal(runs[0].keys.length, 4);
    const next = runsForLeg(runs, 'B>C');
    assert.deepEqual(next[0].keys, runs[0].keys.slice(3));
    assert.deepEqual(next[0].waypoints, [at('B'), at('C')]);
    assert.deepEqual(runsForLeg(runs, 'C>Z'), []);
});
