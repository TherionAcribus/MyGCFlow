// Plafond et composition des points de passage d'un trajet
// (static/js/parcours_via.mjs). Lancer : npm run test:unit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_VIA_POINTS, appendDrawnVia } from '../../static/js/parcours_via.mjs';

test('plafond client partagé : 100 points de passage par trajet', () => {
    assert.equal(MAX_VIA_POINTS, 100);
});

test('le tracé à la main prolonge les points existants sans les muter', () => {
    const existing = [[5.1, 45.1, 'route'], [5.2, 45.2]];
    const drawn = [[5.3, 45.3, 'line'], [5.4, 45.4]];
    const before = existing.map((point) => [...point]);
    const merged = appendDrawnVia(existing, drawn);
    assert.deepEqual(merged.via, [...before, ...drawn]);
    assert.equal(merged.added, 2);
    assert.equal(merged.dropped, 0);
    assert.equal(merged.roomBefore, MAX_VIA_POINTS - 2);
    assert.deepEqual(existing, before);
    // Les points composés sont des copies : retoucher le résultat ne modifie
    // ni l'existant ni le tracé reçus.
    merged.via[0][0] = 9;
    assert.equal(existing[0][0], 5.1);
});

test('composition bornée : seuls les points qui entrent sous le plafond sont gardés', () => {
    const existing = Array.from({ length: MAX_VIA_POINTS - 1 }, (_, i) => [5 + i / 1000, 45]);
    const merged = appendDrawnVia(existing, [[6, 45], [6.001, 45], [6.002, 45]]);
    assert.equal(merged.roomBefore, 1);
    assert.equal(merged.added, 1);
    assert.equal(merged.dropped, 2);
    assert.equal(merged.via.length, MAX_VIA_POINTS);
    assert.deepEqual(merged.via.at(-1), [6, 45]);

    const full = appendDrawnVia(existing.concat([[7, 45]]), [[8, 45]]);
    assert.equal(full.roomBefore, 0);
    assert.equal(full.added, 0);
    assert.equal(full.dropped, 1);
    assert.equal(full.via.length, MAX_VIA_POINTS);
});
