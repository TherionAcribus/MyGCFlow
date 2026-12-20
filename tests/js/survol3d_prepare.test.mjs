// Modes de préparation du survol 3D (static/js/survol3d_prepare.mjs) :
// résolution du réglage (booléens historiques compris), poses retenues,
// mémorisation.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PREPARE_MODES, preparationMemorable, prepareModeOf, preparePoses } from '../../static/js/survol3d_prepare.mjs';

test('prepareModeOf : les trois modes sont reconnus, l\'inconnu tombe au défaut', () => {
    assert.equal(prepareModeOf('quick'), 'quick');
    assert.equal(prepareModeOf('smooth'), 'smooth');
    assert.equal(prepareModeOf('full'), 'full');
    assert.equal(prepareModeOf('bogus'), 'smooth');
    assert.equal(prepareModeOf(undefined), 'smooth');
});

test('prepareModeOf : les booléens historiques sont honorés', () => {
    // Cochée, la case d'alors préparait tout le parcours ; décochée,
    // l'utilisateur voulait démarrer vite.
    assert.equal(prepareModeOf(true), 'full');
    assert.equal(prepareModeOf(false), 'quick');
});

test('preparePoses : quick ne garde que les premières secondes, la première au moins', () => {
    const poses = [0, 5, 12, 21, 34, 60].map((t) => ({ t }));
    const kept = preparePoses(poses, 'quick');
    assert.deepEqual(kept.map((p) => p.t), [0, 5, 12]);
    // Même un voyage lent dont la première pose dépasse la fenêtre en garde une.
    assert.deepEqual(preparePoses([{ t: 40 }, { t: 80 }], 'quick').map((p) => p.t), [40]);
});

test('preparePoses : smooth et full gardent tout', () => {
    const poses = [0, 5, 30, 90].map((t) => ({ t }));
    assert.equal(preparePoses(poses, 'smooth').length, 4);
    assert.equal(preparePoses(poses, 'full').length, 4);
});

test('preparationMemorable : achevée sans délai dépassé seulement', () => {
    assert.equal(preparationMemorable({ timeouts: 0 }), true);
    // Des poses parties au bout du délai sans leurs tuiles doivent être
    // retentées — la préparation n'est pas faite (constat 3.6).
    assert.equal(preparationMemorable({ timeouts: 2 }), false);
    assert.equal(preparationMemorable({ timeouts: 0, skipped: true }), false);
    assert.equal(preparationMemorable({ timeouts: 0, aborted: true }), false);
});

test('modes : quick est borné en durée, smooth espacé au délai resserré, full dense', () => {
    assert.equal(PREPARE_MODES.quick.seconds, 20);
    assert.equal(PREPARE_MODES.smooth.seconds, null);
    assert.ok(PREPARE_MODES.smooth.fraction > PREPARE_MODES.full.fraction);
    assert.ok(PREPARE_MODES.smooth.idleMs < PREPARE_MODES.full.idleMs);
});
