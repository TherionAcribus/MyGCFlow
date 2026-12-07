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
