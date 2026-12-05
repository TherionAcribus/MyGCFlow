// Coordonnées saisies à la main (static/js/coords_parse.mjs).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatLatLon, parseLatLon } from '../../static/js/coords_parse.mjs';

function near(actual, lat, lon) {
    assert.ok(actual, 'coordonnées attendues');
    assert.ok(Math.abs(actual.lat - lat) < 1e-6, `lat ${actual.lat} ≠ ${lat}`);
    assert.ok(Math.abs(actual.lon - lon) < 1e-6, `lon ${actual.lon} ≠ ${lon}`);
}

test('décimal : virgule, espace, point-virgule, virgule décimale', () => {
    near(parseLatLon('48.85837, 2.29448'), 48.85837, 2.29448);
    near(parseLatLon(' 48.85837   2.29448 '), 48.85837, 2.29448);
    near(parseLatLon('48,85837 2,29448'), 48.85837, 2.29448);
    near(parseLatLon('48,85837; 2,29448'), 48.85837, 2.29448);
    near(parseLatLon('-33.85, -70.65'), -33.85, -70.65);
});

test('format geocaching.com : hémisphères, degrés et minutes décimales', () => {
    near(parseLatLon('N 48° 51.502 E 002° 17.669'), 48 + 51.502 / 60, 2 + 17.669 / 60);
    near(parseLatLon('n48 51.502 w2 17.669'), 48 + 51.502 / 60, -(2 + 17.669 / 60));
    near(parseLatLon('S 33° 51,000 W 070° 39,000'), -33.85, -70.65);
    near(parseLatLon('N 48° 51\' 30" E 2° 17\' 24"'), 48 + 51 / 60 + 30 / 3600, 2 + 17 / 60 + 24 / 3600);
});

test('refus : vide, un seul nombre, hors bornes, minutes ≥ 60', () => {
    for (const value of ['', '   ', '48.8', 'abc, def', '95, 2', '48, 190', 'N 48° 61.0 E 2° 1.0',
        'N -48 1.0 E 2 1.0', '1, 2, 3', null, 42]) {
        assert.equal(parseLatLon(value), null, String(value));
    }
});

test('affichage relisible', () => {
    const text = formatLatLon({ lat: 48.858372, lon: -2.294481 });
    assert.equal(text, '48.85837, -2.29448');
    near(parseLatLon(text), 48.85837, -2.29448);
});
