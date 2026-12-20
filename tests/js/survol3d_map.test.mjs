// Survol 3D : expressions du trait parcouru (static/js/survol3d_map.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coloredProgressGradient, progressGradient } from '../../static/js/survol3d_map.js';

const T = 'rgba(0, 0, 0, 0)';

test('trait d\'une couleur, coupé à la progression', () => {
    assert.deepEqual(progressGradient('#123456', 0.4), ['step', ['line-progress'], '#123456', 0.4, T]);
    // Progression nulle : seuil minimal (MapLibre refuse un seuil à 0 répété).
    assert.equal(progressGradient('#123456', 0)[3], 1e-9);
});

test('trait par trajet : couleurs aux débuts des trajets, coupé à la progression', () => {
    const stops = [{ at: 0, color: '#a' }, { at: 0.3, color: '#b' }, { at: 0.6, color: '#c' }];
    assert.deepEqual(coloredProgressGradient(stops, 0.5), ['step', ['line-progress'], '#a', 0.3, '#b', 0.5, T]);
    assert.deepEqual(coloredProgressGradient(stops, 1), ['step', ['line-progress'], '#a', 0.3, '#b', 0.6, '#c', 1, T]);
    assert.deepEqual(coloredProgressGradient(stops, 0.1), ['step', ['line-progress'], '#a', 0.1, T]);
});

test('trajets de longueur nulle : seuils toujours strictement croissants', () => {
    const stops = [{ at: 0, color: '#a' }, { at: 0, color: '#b' }, { at: 0.5, color: '#c' }, { at: 0.5, color: '#d' }];
    const expr = coloredProgressGradient(stops, 0.8);
    assert.deepEqual(expr, ['step', ['line-progress'], '#b', 0.5, '#d', 0.8, T]);
    const seuils = expr.slice(3).filter((v) => typeof v === 'number');
    for (let i = 1; i < seuils.length; i++) assert.ok(seuils[i] > seuils[i - 1]);
});
