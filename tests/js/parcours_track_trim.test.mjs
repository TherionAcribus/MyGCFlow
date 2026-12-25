import { test } from 'node:test';
import assert from 'node:assert/strict';

import { clipSegments, moveNearestHandle, nearestTime, trackTimeSpan } from '../../static/js/parcours_track_trim.mjs';

const SEG = [[0, 0, 0], [1, 0, 100], [2, 0, 200], [3, 0, 300]];

test('étendue des instants d’une trace', () => {
    assert.deepEqual(trackTimeSpan([SEG, [[9, 9, 1000], [9, 9, 1100]]]), [0, 1100]);
    assert.equal(trackTimeSpan([]), null);
});

test('partie choisie : bornes interpolées, comme le serveur', () => {
    assert.deepEqual(clipSegments([SEG], 50, 250), [[[0.5, 0, 50], [1, 0, 100], [2, 0, 200], [2.5, 0, 250]]]);
    // Entre deux points seulement (ligne droite simplifiée).
    assert.deepEqual(clipSegments([[[0, 0, 0], [4, 0, 400]]], 100, 300), [[[1, 0, 100], [3, 0, 300]]]);
    // Segment hors de l'intervalle : rien ; un seul instant : rien.
    assert.deepEqual(clipSegments([SEG, [[9, 9, 1000], [9, 9, 1100]]], 0, 300), [SEG]);
    assert.deepEqual(clipSegments([SEG], 300, 400), []);
});

test('clic sur la trace : instant interpolé du point le plus proche', () => {
    const toXY = (p) => [p[0] * 10, p[1] * 10];
    const hit = nearestTime([SEG], [15, 2], toXY);
    assert.equal(hit.t, 150);
    assert.equal(hit.dist, 2);
    assert.equal(nearestTime([], [0, 0], toXY), null);
});

test('le clic déplace la poignée la plus proche dans le temps', () => {
    assert.deepEqual(moveNearestHandle({ start: 0, end: 300 }, 100), { start: 100, end: 300 });
    assert.deepEqual(moveNearestHandle({ start: 0, end: 300 }, 250), { start: 0, end: 250 });
    assert.deepEqual(moveNearestHandle({ start: 100, end: 200 }, 400), { start: 100, end: 400 });
});

import { dayBounds, keepOps, parcoursDates, parcoursWindow, trimDays } from '../../static/js/parcours_track_trim.mjs';

const H = 3600;
const D12 = Date.UTC(2025, 6, 12) / 1000;
// Trace du 11 au 13 juillet (UTC), un tronçon par jour.
const MULTI = [
    [[0, 0, D12 - 86_400 + 10 * H], [1, 0, D12 - 86_400 + 12 * H]],
    [[2, 0, D12 + 8 * H], [3, 0, D12 + 11 * H]],
    [[4, 0, D12 + 86_400 + 9 * H], [5, 0, D12 + 86_400 + 10 * H]],
];

test('journées du parcours et leurs bornes à l’heure locale', () => {
    assert.deepEqual(parcoursDates('2025-07-12', '2025-07-13'), ['2025-07-12', '2025-07-13']);
    assert.deepEqual(parcoursDates('2025-07-12', null), ['2025-07-12']);
    // UTC+2 : la journée locale du 12 commence le 11 à 22 h UTC.
    assert.deepEqual(dayBounds('2025-07-12', 120), [D12 - 2 * H, D12 + 22 * H]);
});

test('une trace sur plusieurs jours : seules les journées du parcours, au plus près des points', () => {
    const days = trimDays(MULTI, '2025-07-12', '2025-07-12', 0);
    assert.deepEqual(days.map((d) => [d.day, d.range]), [['2025-07-12', [D12 + 8 * H, D12 + 11 * H]]]);
    assert.deepEqual(trimDays(MULTI, '2025-07-12', '2025-07-13', 0).map((d) => d.day), ['2025-07-12', '2025-07-13']);
    assert.deepEqual(trimDays(MULTI, '2025-08-01', '2025-08-02', 0), []);
    assert.deepEqual(parcoursWindow(MULTI, '2025-07-12', '2025-07-12', 0),
        { window: [D12, D12 + 86_400], overflows: true });
    assert.equal(parcoursWindow([MULTI[1]], '2025-07-12', '2025-07-12', 0).overflows, false);
});

test('« Garder cette partie » d’une journée : déborder retiré, début et fin de la journée seulement', () => {
    const range = [D12 + 8 * H, D12 + 11 * H];
    const bounds = [D12, D12 + 86_400];
    const window = [D12, D12 + 86_400];
    assert.deepEqual(keepOps({ start: D12 + 9 * H, end: D12 + 10 * H }, { range, bounds, window, overflows: true }), [
        { start: D12, end: D12 + 86_400, mode: 'keep' },
        { start: D12, end: D12 + 9 * H, mode: 'remove' },
        { start: D12 + 10 * H, end: D12 + 86_400, mode: 'remove' },
    ]);
    // Début de la journée gardé, pas de débordement : une seule coupe.
    assert.deepEqual(keepOps({ start: range[0], end: D12 + 10 * H }, { range, bounds }),
        [{ start: D12 + 10 * H, end: D12 + 86_400, mode: 'remove' }]);
    assert.deepEqual(keepOps({ start: range[0], end: range[1] }, { range, bounds }), []);
});

test('trou d’enregistrement : pas de point inventé dans la nuit', () => {
    // Deux journées d'un seul segment (GPS éteint la nuit).
    const night = [[0, 0, 0], [1, 0, 100], [5, 0, 80_000], [6, 0, 80_100]];
    assert.deepEqual(clipSegments([night], 40_000, 90_000), [[[5, 0, 80_000], [6, 0, 80_100]]]);
    assert.deepEqual(clipSegments([night], 50, 40_000), [[[0.5, 0, 50], [1, 0, 100]]]);
    // Pause au même endroit (plus de 30 min, positions confondues) : bornes
    // interpolées, la pause garde ses heures.
    const pause = [[0, 0, 0], [0, 0, 7200], [1, 0, 7300]];
    assert.deepEqual(clipSegments([pause], 3600, 9000), [[[0, 0, 3600], [0, 0, 7200], [1, 0, 7300]]]);
    // Trace de plusieurs jours d'un seul tenant : la journée au plus près
    // des points enregistrés, pas de minuit à minuit.
    assert.deepEqual(trimDays([MULTI.flat()], '2025-07-12', '2025-07-12', 0).map((d) => d.range),
        [[D12 + 8 * H, D12 + 11 * H]]);
});

import { cacheMarks } from '../../static/js/parcours_track_trim.mjs';

test('repères : arrivée à la première cache, départ de la dernière', () => {
    const isCache = (stop) => stop.kind !== 'place';
    const stops = [
        { key: 'place:1', kind: 'place', arrivalMin: 540, visitMin: 0 },        // parking 09:00
        { key: 'GC1', kind: 'find', arrivalMin: 555, visitMin: 10 },           // 09:15
        { key: 'GC2', kind: 'find', arrivalMin: 600, visitMin: 12 },           // 10:00 → 10:12
        { key: 'place:1:back', kind: 'place', arrivalMin: 640, visitMin: 0 },
    ];
    const marks = cacheMarks(stops, D12, isCache);
    assert.deepEqual(marks.map((m) => [m.kind, m.stop.key, m.t]),
        [['first', 'GC1', D12 + 555 * 60], ['last', 'GC2', D12 + 612 * 60]]);
    // Une seule cache : son arrivée et son départ.
    assert.deepEqual(cacheMarks([stops[1]], D12, isCache).map((m) => m.t), [D12 + 555 * 60, D12 + 565 * 60]);
    assert.deepEqual(cacheMarks([stops[0]], D12, isCache), []);
    // Calées sur la trace : heures de la trace (arrivée, départ réel).
    const onTrack = { GC1: { t: D12 + 556 * 60, leaveT: D12 + 570 * 60 }, GC2: { t: D12 + 601 * 60, leaveT: D12 + 605 * 60 } };
    assert.deepEqual(cacheMarks(stops, D12, isCache, (stop) => onTrack[stop.key] || null).map((m) => [m.t, m.onTrack]),
        [[D12 + 556 * 60, true], [D12 + 605 * 60, true]]);
});

test('bornes des journées : chaque date avec son propre décalage (changement d’heure)', () => {
    // +120 le 24 octobre, +60 le 26 : minuit local du 24 à 22:00 UTC la
    // veille, celui du 26 à 23:00 UTC — le décalage unique figeait l'heure
    // de la veille pour tout le parcours.
    const forDay = (date) => (date === '2026-10-24' ? 120 : 60);
    const oct = (day) => Date.UTC(2026, 9, day) / 1000;
    const track = [[
        [0, 0, oct(24) + 8 * H], [1, 0, oct(24) + 10 * H],
        [2, 0, oct(26) + 8 * H], [3, 0, oct(26) + 10 * H],
    ]];
    const days = trimDays(track, '2026-10-24', '2026-10-26', forDay);
    assert.deepEqual(days.map((d) => d.day), ['2026-10-24', '2026-10-26']);
    // Bornes du 26 : de 23:00 UTC le 25 à 23:00 UTC le 26.
    assert.deepEqual(days[1].bounds, [oct(25) + 23 * H, oct(26) + 23 * H]);
    // La fenêtre du parcours suit les mêmes bornes.
    const win = parcoursWindow(track, '2026-10-24', '2026-10-26', forDay);
    assert.deepEqual(win.window, [oct(23) + 22 * H, oct(26) + 23 * H]);
    // Un nombre reste accepté (uniforme, compatibilité).
    assert.deepEqual(trimDays(track, '2026-10-24', '2026-10-26', 60).map((d) => d.day), ['2026-10-24', '2026-10-26']);
});
