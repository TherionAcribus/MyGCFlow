// Répartition des retouches d'un trajet brisé par un réordonnancement
// (static/js/parcours_leg_split.mjs) : insertion simple ou multiple, inversion,
// étape hors de l'ancien trajet, journées distinctes et lignes ignorées.
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redistributeBrokenLegs } from '../../static/js/parcours_leg_split.mjs';
import { MAX_VIA_POINTS } from '../../static/js/parcours_via.mjs';

const stop = (key, lon, lat = 0, name = key) => ({ key, lon, lat, name });
const ordered = (keys, coords, date = '2025-07-12') => ({
    days: [{ date, stops: keys.map((key) => stop(key, ...(coords[key] || [0, 0]))) }],
});
const orderedDays = (days, coords) => ({
    days: days.map(([date, keys]) => ({ date, stops: keys.map((key) => stop(key, ...(coords[key] || [0, 0]))) })),
});
const patchFor = (result, key) => result.patches.find((patch) => patch.key === key);

const LINE = {
    A: [0, 0], B: [10, 0], X: [4, 0], X1: [3, 0], X2: [7, 0], C: [20, 0],
};

test('insertion d’une étape : points projetés de part et d’autre, mode et détachement reportés', () => {
    const rows = [{
        key: 'leg:A>B',
        via: [[2, 0], [6, 0, 'line'], [8, 0, 'route']],
        legMode: 'walk',
        plannedOff: true,
    }];
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'X'], LINE),
        ordered(['A', 'X', 'B'], LINE),
        rows,
    );
    assert.deepEqual(result.removals, ['leg:A>B']);
    assert.equal(result.reports.length, 1);
    assert.equal(result.reports[0].dropped, false);
    assert.deepEqual(patchFor(result, 'leg:A>X'), {
        key: 'leg:A>X', legMode: 'walk', via: [[2, 0]], plannedOff: true,
    });
    assert.deepEqual(patchFor(result, 'leg:X>B'), {
        key: 'leg:X>B', legMode: 'walk', via: [[6, 0, 'line'], [8, 0, 'route']], plannedOff: true,
    });
});

test('plusieurs étapes insérées : les intervalles suivent leurs positions projetées', () => {
    const rows = [{ key: 'leg:A>B', via: [[2, 0], [6, 0], [8, 0]], legMode: 'bike' }];
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'X1', 'X2'], LINE),
        ordered(['A', 'X1', 'X2', 'B'], LINE),
        rows,
    );
    assert.deepEqual(patchFor(result, 'leg:A>X1').via, [[2, 0]]);
    assert.deepEqual(patchFor(result, 'leg:X1>X2').via, [[6, 0]]);
    assert.deepEqual(patchFor(result, 'leg:X2>B').via, [[8, 0]]);
    for (const key of ['leg:A>X1', 'leg:X1>X2', 'leg:X2>B']) {
        assert.equal(patchFor(result, key).legMode, 'bike');
    }
});

test('une étape avant le départ ou après l’arrivée reçoit une borne de l’ancien chemin', () => {
    const coords = { ...LINE, X: [-5, 0] };
    const before = ordered(['A', 'B', 'X'], coords);
    const rows = [{ key: 'leg:A>B', via: [[2, 0], [8, 0]] }];
    const result = redistributeBrokenLegs(before, ordered(['A', 'X', 'B'], coords), rows);
    assert.equal(patchFor(result, 'leg:A>X').via, null);
    assert.deepEqual(patchFor(result, 'leg:X>B').via, [[2, 0], [8, 0]]);

    coords.X = [15, 0];
    const afterEnd = redistributeBrokenLegs(before, ordered(['A', 'X', 'B'], coords), rows);
    assert.deepEqual(patchFor(afterEnd, 'leg:A>X').via, [[2, 0], [8, 0]]);
    assert.equal(patchFor(afterEnd, 'leg:X>B').via, null);
});

test('inversion : les points sont retournés sur la chaîne parcourue en sens inverse', () => {
    const rows = [{ key: 'leg:A>B', via: [[2, 0], [6, 0], [8, 0]], legMode: 'car' }];
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'X'], LINE),
        ordered(['B', 'X', 'A'], LINE),
        rows,
    );
    assert.deepEqual(patchFor(result, 'leg:B>X').via, [[8, 0], [6, 0]]);
    assert.deepEqual(patchFor(result, 'leg:X>A').via, [[2, 0]]);
    assert.equal(patchFor(result, 'leg:B>X').legMode, 'car');
});

test('étapes insérées dans le désordre géographique : le premier passage garde les points', () => {
    const rows = [{ key: 'leg:A>B', via: [[2, 0], [4, 0], [6, 0], [8, 0]] }];
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'X1', 'X2'], LINE),
        ordered(['A', 'X2', 'X1', 'B'], LINE),
        rows,
    );
    // X2 est au-delà de X1 sur l'ancien chemin : aller de A à X2 fait déjà
    // passer par les abscisses 4 et 6. Le trajet X2>X1, qui revient en
    // arrière, ne les duplique pas.
    assert.deepEqual(patchFor(result, 'leg:A>X2').via, [[2, 0], [4, 0], [6, 0]]);
    assert.equal(patchFor(result, 'leg:X2>X1').via, null);
    assert.deepEqual(patchFor(result, 'leg:X1>B').via, [[8, 0]]);
});

test('le vrai chemin avant le geste sert de référence de projection', () => {
    // La ligne droite de contrôle placerait X au milieu ; le chemin connu fait
    // un long détour par le nord et X est en réalité tout près du départ.
    const coords = { A: [0, 0], B: [10, 0], X: [1, 4] };
    const rows = [{ key: 'leg:A>B', via: [[2, 0], [8, 0]] }];
    const path = [[0, 0], [1, 4.1], [5, 6], [10, 0]];
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'X'], coords),
        ordered(['A', 'X', 'B'], coords),
        rows,
        { paths: new Map([['A>B', path]]) },
    );
    assert.deepEqual(patchFor(result, 'leg:A>X').via, [[2, 0]]);
    assert.deepEqual(patchFor(result, 'leg:X>B').via, [[8, 0]]);
});

test('plusieurs trajets retouchés brisés sont répartis dans la même passe', () => {
    const rows = [
        { key: 'leg:A>B', via: [[1, 0]] },
        { key: 'leg:B>C', via: [[11, 0]] },
    ];
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'C'], LINE),
        ordered(['C', 'B', 'A'], LINE),
        rows,
    );
    assert.deepEqual(result.removals.sort(), ['leg:A>B', 'leg:B>C']);
    assert.equal(result.reports.length, 2);
    assert.deepEqual(patchFor(result, 'leg:B>A').via, [[1, 0]]);
    assert.deepEqual(patchFor(result, 'leg:C>B').via, [[11, 0]]);
});

test('un trajet encore consécutif ou déjà orphelin n’est pas touché', () => {
    const rows = [
        { key: 'leg:A>B', via: [[2, 0]], legMode: 'walk' },
        { key: 'leg:A>C', via: [[5, 0]], legMode: 'car' },
    ];
    const same = ordered(['A', 'B', 'C'], LINE);
    const result = redistributeBrokenLegs(same, same, rows);
    assert.deepEqual(result, { removals: [], patches: [], reports: [] });
});

test('extrémités séparées en deux journées : ajustement retiré et rapporté comme non réparti', () => {
    const coords = { A: [0, 0], B: [10, 0] };
    const result = redistributeBrokenLegs(
        orderedDays([['2025-07-12', ['A', 'B']]], coords),
        orderedDays([['2025-07-12', ['A']], ['2025-07-13', ['B']]], coords),
        [{ key: 'leg:A>B', via: [[2, 0]], legMode: 'walk' }],
    );
    assert.deepEqual(result.removals, ['leg:A>B']);
    assert.deepEqual(result.patches, []);
    assert.equal(result.reports[0].dropped, true);
});

test('une clé explicitement modifiée par le même geste n’est pas ressuscitée', () => {
    const rows = [{ key: 'leg:A>B', via: [[2, 0]], legMode: 'walk' }];
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'X'], LINE),
        ordered(['A', 'X', 'B'], LINE),
        rows,
        { ignoreKeys: new Set(['leg:A>B']) },
    );
    assert.deepEqual(result, { removals: [], patches: [], reports: [] });
});

test('mode seul : reporté sur toute la chaîne sans créer de points', () => {
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'X'], LINE),
        ordered(['A', 'X', 'B'], LINE),
        [{ key: 'leg:A>B', legMode: 'straight' }],
    );
    assert.deepEqual(patchFor(result, 'leg:A>X'), {
        key: 'leg:A>X', legMode: 'straight', via: null, plannedOff: null,
    });
    assert.deepEqual(patchFor(result, 'leg:X>B'), {
        key: 'leg:X>B', legMode: 'straight', via: null, plannedOff: null,
    });
});

test('conflit de modes sur un segment : la chaîne la plus courte prime', () => {
    // Transposition de B et X : la voiture A→B se répartit sur la chaîne
    // A>X, X>B (2 segments), le vélo B→X inversé sur le seul X>B. Le vélo,
    // répartition la plus directe, garde X>B — la voiture ne l'écrase pas.
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'X'], LINE),
        ordered(['A', 'X', 'B'], LINE),
        [{ key: 'leg:A>B', legMode: 'car' }, { key: 'leg:B>X', legMode: 'bike' }],
    );
    assert.equal(patchFor(result, 'leg:A>X').legMode, 'car');
    assert.equal(patchFor(result, 'leg:X>B').legMode, 'bike');
    // L'ordre de lecture ne change pas le verdict : la longueur décide,
    // pas le premier écrivain.
    const reversed = redistributeBrokenLegs(
        ordered(['A', 'B', 'X'], LINE),
        ordered(['A', 'X', 'B'], LINE),
        [{ key: 'leg:B>X', legMode: 'bike' }, { key: 'leg:A>B', legMode: 'car' }],
    );
    assert.equal(patchFor(reversed, 'leg:A>X').legMode, 'car');
    assert.equal(patchFor(reversed, 'leg:X>B').legMode, 'bike');
});

test('répartition bornée au plafond partagé de points de passage', () => {
    // Collision extrême (donnée ancienne ou plusieurs répartitions qui se
    // rejoindraient) : le patch ne doit jamais dépasser le plafond validé par
    // le serveur. X est au-delà de l'ancienne arrivée : tout l'ancien chemin
    // tombe dans le premier trajet de remplacement.
    const coords = { ...LINE, X: [15, 0] };
    const via = Array.from({ length: MAX_VIA_POINTS + 20 }, (_, i) => [1 + i * 0.05, 0]);
    const result = redistributeBrokenLegs(
        ordered(['A', 'B', 'X'], coords),
        ordered(['A', 'X', 'B'], coords),
        [{ key: 'leg:A>B', via }],
    );
    assert.equal(patchFor(result, 'leg:A>X').via.length, MAX_VIA_POINTS);
    assert.equal(patchFor(result, 'leg:X>B').via, null);
});
