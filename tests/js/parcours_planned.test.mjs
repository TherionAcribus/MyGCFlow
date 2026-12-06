import { test } from 'node:test';
import assert from 'node:assert/strict';

import { reconstructParcours, legOverrideKey } from '../../static/js/parcours_reconstruct.mjs';
import { matchPlanned, plannedEffects, PLANNED_RADIUS_KM } from '../../static/js/parcours_planned.mjs';

// ~1 km de longitude à 45° de latitude.
const KM = 1 / (111.195 * Math.cos(45 * Math.PI / 180));
const NORTH_KM = 1 / 111.195;
const stop = (key, kmEast, kmNorth = 0, extra = {}) => ({
    key, kind: 'find', type: 'Traditional Cache', lon: 5 + kmEast * KM, lat: 45 + kmNorth * NORTH_KM,
    logId: null, localTime: null, ...extra,
});
const at = (kmEast, kmNorth = 0, ele = undefined) => {
    const p = [5 + kmEast * KM, 45 + kmNorth * NORTH_KM];
    return ele === undefined ? p : [...p, ele];
};
// Sentier d'ouest en est, montant de 400 à 700 m, qui fait un crochet
// vers le nord entre 1 et 2 km.
const TRAIL = [at(0, 0, 400), at(1, 0, 500), at(1, 0.5, 600), at(2, 0.5, 650), at(2, 0, 680), at(3, 0, 700)];
const route = (segments, id = 1, name = 'Tour') => ({ id, name, segments });
const day = (stops) => reconstructParcours({ days: [{ date: '2025-07-12', stops: stops.map((s, i) => ({ ...s, logId: i + 1 })) }] });

test('rattachement : étapes dans l’ordre du tracé, portions et dénivelé', () => {
    // Étapes à 50 m du sentier, au départ, au milieu du crochet, à la fin.
    const recon = day([stop('A', 0, 0.05), stop('B', 1.5, 0.55), stop('C', 3, 0.05)]);
    const legs = matchPlanned(recon, [route([TRAIL])]);
    assert.deepEqual([...legs.keys()], ['A>B', 'B>C']);
    const ab = legs.get('A>B');
    // A → B le long du sentier : 1 km + 0,5 km de crochet + 0,5 km.
    assert.ok(Math.abs(ab.km - 2) < 0.02, ab.km);
    assert.equal(ab.plannedId, 1);
    // Montée de 400 à 625 m environ (milieu du segment 600 → 650).
    assert.ok(Math.abs(ab.ascentM - 225) < 3, ab.ascentM);
    assert.ok(ab.snapKm[0] < 0.06 && ab.snapKm[1] < 0.06);
    // La portion suit le crochet : elle passe par (1 km, 0,5 km).
    assert.ok(ab.path.some((p) => Math.abs(p[0] - at(1, 0.5)[0]) < 1e-9 && Math.abs(p[1] - at(1, 0.5)[1]) < 1e-9));
});

test('tracé dessiné à l’envers : rattaché quand même', () => {
    const recon = day([stop('A', 0, 0.05), stop('B', 1.5, 0.55), stop('C', 3, 0.05)]);
    const legs = matchPlanned(recon, [route([[...TRAIL].reverse()])]);
    assert.deepEqual([...legs.keys()], ['A>B', 'B>C']);
    assert.ok(Math.abs(legs.get('A>B').km - 2) < 0.02);
    // Le chemin part bien de A.
    assert.ok(Math.abs(legs.get('A>B').path[0][0] - at(0)[0]) < 1e-3);
});

test('boucle : départ et arrivée au même endroit, le bon passage pour chacun', () => {
    // Boucle carrée de 4 km, sens inverse des aiguilles : est, nord, ouest,
    // retour au départ.
    const loop = [at(0, 0), at(1, 0), at(1, 1), at(0, 1), at(0, 0)];
    // Ordre imposé (la reconstruction, sans heures, réordonnerait) : le
    // rattachement suit l'ordre des journées qu'on lui donne. M (côté est)
    // puis N (côté nord) fixent le sens ; S et E, tous deux au départ,
    // prennent l'un le début, l'autre la fin de la boucle.
    const recon = { days: [{ stops: [stop('S', 0.02, 0.02), stop('M', 1.02, 0.5), stop('N', 0.5, 1.02),
        stop('E', 0.02, -0.02)] }] };
    const legs = matchPlanned(recon, [route([loop])]);
    assert.ok(Math.abs(legs.get('S>M').km - 1.5) < 0.05, legs.get('S>M').km);
    assert.ok(Math.abs(legs.get('M>N').km - 1.0) < 0.05, legs.get('M>N').km);
    assert.ok(Math.abs(legs.get('N>E').km - 1.5) < 0.05, legs.get('N>E').km);
});

test('étape loin du tracé : ses trajets ne le suivent pas', () => {
    const far = PLANNED_RADIUS_KM + 0.2;
    const recon = day([stop('A', 0, 0.05), stop('B', 1.5, 0.5 + far), stop('C', 3, 0.05)]);
    const legs = matchPlanned(recon, [route([TRAIL])]);
    assert.equal(legs.size, 0);
    // Une trace GPS l'emporte : trajet ignoré.
    const near = day([stop('A', 0, 0.05), stop('B', 1.5, 0.55), stop('C', 3, 0.05)]);
    assert.deepEqual([...matchPlanned(near, [route([TRAIL])], { skip: new Set(['A>B']) }).keys()], ['B>C']);
});

test('plusieurs tracés : chaque trajet garde le plus proche', () => {
    const recon = day([stop('A', 0, 0.05), stop('B', 1.5, 0.55), stop('C', 3, 0.05)]);
    const shifted = TRAIL.map((p) => [p[0], p[1] + 0.2 * NORTH_KM, p[2]]);
    const legs = matchPlanned(recon, [route([shifted], 2, 'Décalé'), route([TRAIL], 1, 'Tour')]);
    assert.equal(legs.get('A>B').plannedId, 1);
});

test('effets : durée au pas + montée, raccord aux étapes, détaché, retouches et modes imposés', () => {
    const recon = day([stop('A', 0, 0.05), stop('B', 1.5, 0.55), stop('C', 3, 0.05)]);
    const planned = [route([TRAIL])];
    let effects = plannedEffects(recon, planned);
    const hint = effects.hints.get('A>B');
    assert.equal(hint.mode, 'walk');
    // ~2 km à 4,5 km/h + 225 m de montée (≈ 22,5 min) + bouts hors sentier.
    assert.ok(hint.minutes > 2 / 4.5 * 60 + 20 && hint.minutes < 2 / 4.5 * 60 + 26, hint.minutes);
    const path = effects.paths.get('A>B');
    assert.deepEqual(path[0], [recon.days[0].stops[0].lon, recon.days[0].stops[0].lat]);
    assert.deepEqual(effects.legs.get('A>B'), { plannedId: 1, name: 'Tour', detached: false });

    // Détaché : listé (le panneau propose de le suivre), sans effet.
    const map = (rows) => new Map(rows.map((o) => [o.key, o]));
    effects = plannedEffects(recon, planned, map([{ key: legOverrideKey('A', 'B'), plannedOff: true }]));
    assert.equal(effects.legs.get('A>B').detached, true);
    assert.equal(effects.paths.has('A>B'), false);
    // Points de passage (retouche explicite) ou voiture imposée : ignoré.
    effects = plannedEffects(recon, planned, map([
        { key: legOverrideKey('A', 'B'), via: [[5.01, 45.01]] },
        { key: legOverrideKey('B', 'C'), legMode: 'car' },
    ]));
    assert.equal(effects.legs.size, 0);
    // Vélo imposé : au pas du vélo.
    effects = plannedEffects(recon, planned, map([{ key: legOverrideKey('A', 'B'), legMode: 'bike' }]));
    assert.equal(effects.hints.get('A>B').mode, 'bike');
});

test('grille spatiale : lacets denses, passages voisins dans la même cellule', () => {
    // Sentier en lacets serrés (~120 m de portée, l'ordre de la cellule de
    // l'index) sur 4 km, un point tous les ~10 m : plusieurs branches se
    // côtoient dans chaque cellule et les passages à moins du rayon en
    // comptent plusieurs — le regroupement par indices consécutifs est mis
    // à l'épreuve. Les étapes suivent la branche centrale, du bas vers le
    // haut du sentier.
    const trail = [];
    const points = 400;
    for (let i = 0; i < points; i++) {
        const f = i / (points - 1);
        trail.push(at(f * 4, Math.abs((f * 20) % 2 - 1) * 0.12 + f * 0.6, 500 + f * 300));
    }
    // Étapes le long de la branche « nord en montant » du premier lacet,
    // puis de la suivante : positions croissantes sur le sentier.
    const posAt = (f) => {
        const i = Math.round(f * (points - 1));
        return [trail[i][0], trail[i][1]];
    };
    const stops = ['A', 'B', 'C', 'D'].map((key, k) => {
        const [lon, lat] = posAt(0.1 + k * 0.2);
        return stop(key, (lon - 5) / KM, (lat - 45) / NORTH_KM);
    });
    const recon = day(stops);
    const legs = matchPlanned(recon, [route([trail])]);
    assert.deepEqual([...legs.keys()], ['A>B', 'B>C', 'C>D']);
    // Chaque trajet parcourt ~0,8 km de sentier (0,2 × 4 km), à la précision
    // du raccrochage près — jamais le détour par la branche d'en face.
    for (const key of ['A>B', 'B>C', 'C>D']) {
        assert.ok(Math.abs(legs.get(key).km - 0.8) < 0.15, `${key} : ${legs.get(key).km}`);
    }
});

test('mémoïsation des tracés : résultats identiques d’un appel à l’autre', () => {
    // Mêmes objets segments d'un appel à l'autre (polylignes préparées et
    // grille reprises du cache) : la sortie est strictement la même.
    const recon = day([stop('A', 0, 0.05), stop('B', 1.5, 0.55), stop('C', 3, 0.05)]);
    const planned = [route([TRAIL])];
    const first = matchPlanned(recon, planned);
    const second = matchPlanned(recon, planned);
    assert.deepEqual([...second.entries()], [...first.entries()]);
    // Données re-lues (copie à l'identique, identité nouvelle — cache
    // manqué, tout est recalculé) : la sortie ne change pas non plus.
    const copy = [route([TRAIL.map((p) => [...p])])];
    const fresh = matchPlanned(recon, copy);
    assert.deepEqual([...fresh.entries()], [...first.entries()]);
    // plannedEffects, qui enrobe matchPlanned, est stable de la même façon.
    const a = plannedEffects(recon, planned);
    const b = plannedEffects(recon, planned);
    assert.deepEqual([...b.hints.entries()], [...a.hints.entries()]);
    assert.deepEqual([...b.paths.entries()], [...a.paths.entries()]);
});

test('rayon au-delà de la marge de l’index : le rattachement reste juste', () => {
    // Un rayon large (au-delà de la marge de la grille) rabat sur le
    // balayage complet : une étape loin du sentier mais dans ce rayon est
    // rattachée, au bon endroit.
    const recon = day([stop('A', 0, 0.05), stop('B', 1.5, 0.9), stop('C', 3, 0.05)]);
    const legs = matchPlanned(recon, [route([TRAIL])], { radiusKm: 0.5 });
    assert.deepEqual([...legs.keys()], ['A>B', 'B>C']);
    assert.ok(legs.get('A>B').snapKm[1] < 0.5);
    assert.ok(Math.abs(legs.get('A>B').km - 2) < 0.02, legs.get('A>B').km);
});
