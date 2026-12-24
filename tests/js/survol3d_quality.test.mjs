// Qualité adaptative de l'aperçu 3D (static/js/survol3d_quality.mjs) :
// la densité descend quand la lecture peine, remonte avec prudence.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createQualityAdapter } from '../../static/js/survol3d_quality.mjs';

// Pilote l'adaptateur avec une cadence régulière pendant `ms`, par pas de `dt`.
function run(adapter, dt, ms, start = 0) {
    let t = start;
    for (let end = start + ms; t < end; t += dt) adapter.observe(dt, t);
    return t;
}

test('machine lente : la densité descend par crans jusqu\'au plancher', () => {
    const adapter = createQualityAdapter({ screen: 1 });
    let t = 0;
    // 10 images/seconde (100 ms par frame), très en dessous du seuil.
    t = run(adapter, 100, 2100, t);
    assert.ok(adapter.ratio() < 1, `ratio après une fenêtre : ${adapter.ratio()}`);
    const first = adapter.ratio();
    // Refroidissement de 4 s : rien ne bouge tout de suite.
    t = run(adapter, 100, 2100, t);
    assert.equal(adapter.ratio(), first);
    // Puis les crans continuent jusqu'au plancher, sans jamais le franchir.
    for (let k = 0; k < 12; k++) t = run(adapter, 100, 2100, t);
    assert.equal(adapter.ratio(), 0.4);
});

test('machine rapide : la densité ne quitte pas celle de l\'écran', () => {
    const adapter = createQualityAdapter({ screen: 1 });
    run(adapter, 16.7, 12000);
    assert.equal(adapter.ratio(), 1);
});

test('la remontée exige deux fenêtres confortables et reste plafonnée à l\'écran', () => {
    const adapter = createQualityAdapter({ screen: 1 });
    let t = 0;
    for (let k = 0; k < 12; k++) t = run(adapter, 100, 2100, t);
    assert.equal(adapter.ratio(), 0.4);
    // 60 i/s : une seule fenêtre confortable ne suffit pas.
    t = run(adapter, 16.7, 2100, t);
    assert.equal(adapter.ratio(), 0.4);
    // La deuxième fait remonter d'un cran.
    t = run(adapter, 16.7, 2100, t);
    const up = adapter.ratio();
    assert.ok(up > 0.4, `remontée : ${up}`);
    // Jamais au-delà de la densité de l'écran, même longtemps très rapide.
    for (let k = 0; k < 16; k++) t = run(adapter, 16.7, 2100, t);
    assert.equal(adapter.ratio(), 1);
});

test('machine extrêmement lente : les frames très espacées restent mesurables', () => {
    const adapter = createQualityAdapter({ screen: 1 });
    // Deux images par seconde (500 ms par frame) : autrefois rejetées comme
    // des pauses, elles sont précisément le signe que la densité doit baisser.
    run(adapter, 500, 10000);
    assert.ok(adapter.ratio() < 1, `ratio après frames de 500 ms : ${adapter.ratio()}`);
    // Même constat à 1,25 image/seconde : deux échantillons par fenêtre
    // suffisent — en exiger quatre rendait cette machine invisible.
    const slower = createQualityAdapter({ screen: 1 });
    run(slower, 800, 12000);
    assert.ok(slower.ratio() < 1, `ratio après frames de 800 ms : ${slower.ratio()}`);
});

test('une machine irrégulière mais rapide en médiane ne descend pas', () => {
    const adapter = createQualityAdapter({ screen: 1 });
    // Alternance 16/40 ms : médiane ~30-40 ms → 25-33 i/s, au-dessus du seuil bas.
    let t = 0;
    for (let k = 0; k < 600; k++) { adapter.observe(k % 2 ? 16 : 40, t); t += k % 2 ? 16 : 40; }
    assert.equal(adapter.ratio(), 1);
});
