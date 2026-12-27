// Inversion des positions d'un sous-ensemble de clés
// (static/js/parcours_reverse.mjs) : positions contiguës ou clairsemées,
// petits effectifs et involution. Lancer : npm run test:unit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reverseKeysSubset } from '../../static/js/parcours_reverse.mjs';

test('aucune ou une seule clé choisie : la liste est copiée sans inversion', () => {
    const keys = ['a', 'b', 'c'];
    assert.deepEqual(reverseKeysSubset(keys, []), ['a', 'b', 'c']);
    assert.deepEqual(reverseKeysSubset(keys, ['b']), ['a', 'b', 'c']);
    const out = reverseKeysSubset(keys, []);
    assert.notEqual(out, keys);
});

test('deux clés contiguës échangent leur place', () => {
    assert.deepEqual(reverseKeysSubset(['a', 'b', 'c'], ['a', 'b']), ['b', 'a', 'c']);
});

test('positions clairsemées : les clés non choisies restent en place', () => {
    // Les positions 0, 2 et 4 reçoivent e, c et a dans cet ordre.
    assert.deepEqual(
        reverseKeysSubset(['a', 'x', 'c', 'y', 'e', 'z'], ['a', 'c', 'e']),
        ['e', 'x', 'c', 'y', 'a', 'z'],
    );
});

test('membres non contigus et clés absentes ignorées', () => {
    assert.deepEqual(
        reverseKeysSubset(['a', 'x', 'b', 'y', 'c'], ['c', 'absente', 'a']),
        ['c', 'x', 'b', 'y', 'a'],
    );
});

test('double inversion : retour à l’ordre initial, sans mutation de l’entrée', () => {
    const keys = ['a', 'x', 'c', 'y', 'e'];
    const subset = ['a', 'c', 'e'];
    const once = reverseKeysSubset(keys, subset);
    assert.deepEqual(reverseKeysSubset(once, subset), keys);
    assert.deepEqual(keys, ['a', 'x', 'c', 'y', 'e']);
});
