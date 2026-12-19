// Reconstruction partagée par la page Parcours et le survol 3D
// (static/js/parcours_scene.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCachedRouting, reconstructParcours } from '../../static/js/parcours_scene.mjs';
import { reconstructWithEvidence } from '../../static/js/parcours_tracks.mjs';

const LON_PER_KM = 1 / (111.195 * Math.cos(45 * Math.PI / 180));
const stop = (key, km, extra = {}) => ({
    key, kind: 'find', type: 'Traditional Cache', lon: 5 + km * LON_PER_KM, lat: 45, logId: null, localTime: null, ...extra,
});
// A —0,5 km— B —0,5 km— C —20 km— D —1 km— E (logs dans l'ordre).
const INPUTS = {
    days: [{
        date: '2025-07-12',
        stops: [stop('A', 0, { logId: 1 }), stop('B', 0.5, { logId: 2 }), stop('C', 1, { logId: 3 }),
            stop('D', 21, { logId: 4 }), stop('E', 22, { logId: 5 })],
    }],
};

test('sans itinéraires : même ordre que reconstructWithEvidence, trajets en ligne droite', () => {
    const scene = reconstructParcours(INPUTS);
    const direct = reconstructWithEvidence(INPUTS);
    assert.deepEqual(scene.result.ordered.days[0].stops.map((s) => s.key), direct.ordered.days[0].stops.map((s) => s.key));
    assert.equal(scene.trackLegPaths.size, 0);
    for (const key of ['A>B', 'B>C', 'C>D', 'D>E']) {
        const path = scene.legPaths.get(key);
        assert.ok(!path || path.length === 2, `${key} : ${path?.length}`);
    }
});

test('itinéraires en cache : requêtes listées, réponses rangées, chemin retenu au tour suivant', () => {
    const routing = createCachedRouting({ enabled: true });
    reconstructParcours(INPUTS, { routing });
    const runs = routing.runs();
    assert.deepEqual(runs.map((r) => r.profile), ['foot', 'car', 'foot']);
    // Le serveur (cache_only) connaît le seul trajet C>D, en voiture, par un détour.
    const car = runs.find((r) => r.profile === 'car');
    const c = INPUTS.days[0].stops[2];
    const d = INPUTS.days[0].stops[3];
    const detour = [[c.lon, c.lat], [c.lon + 0.05, c.lat + 0.05], [d.lon, d.lat]];
    routing.receive(car, [{ path: detour, distanceM: 26000, durationS: 1500, cached: true }]);
    routing.receive(runs[0], [null, null]);
    assert.equal(routing.size(), 1);
    const scene = reconstructParcours(INPUTS, { routing });
    const path = scene.legPaths.get('C>D');
    assert.ok(path && path.length >= 3, `C>D : ${path?.length}`);
    assert.ok(path.some((p) => Math.abs(p[1] - (c.lat + 0.05)) < 1e-6), 'le détour est repris');
    // Désactivé : aucune requête, lignes droites.
    const off = createCachedRouting({ enabled: false });
    reconstructParcours(INPUTS, { routing: off });
    assert.equal(off.runs().length, 0);
});
