// Couverture des fonds IGN : calculs purs (static/js/basemap_coverage.mjs).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
    buildCoverage,
    coverageVerdict,
    distanceToCoverageKm,
    ignCoverageFrom,
    isCovered,
    pointInCoverage,
} from '../../static/js/basemap_coverage.mjs';

// Carré 0..1 × 0..1 percé d'un trou 0.4..0.6.
const square = {
    type: 'Polygon',
    coordinates: [
        [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]],
        [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6], [0.4, 0.4]],
    ],
};

test('buildCoverage accepte géométrie, Feature et FeatureCollection', () => {
    assert.equal(buildCoverage(square).parts.length, 1);
    assert.equal(buildCoverage({ type: 'Feature', geometry: square }).parts.length, 1);
    const multi = { type: 'MultiPolygon', coordinates: [square.coordinates, square.coordinates] };
    assert.equal(buildCoverage({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: multi }] }).parts.length, 2);
    assert.equal(buildCoverage({ type: 'FeatureCollection', features: [] }), null);
    assert.equal(buildCoverage(null), null);
});

test('pointInCoverage : intérieur, trou et extérieur', () => {
    const cov = buildCoverage(square);
    assert.equal(pointInCoverage(cov, 0.2, 0.2), true);
    assert.equal(pointInCoverage(cov, 0.5, 0.5), false, 'le trou est dehors');
    assert.equal(pointInCoverage(cov, 1.5, 0.5), false);
});

test('distanceToCoverageKm mesure au contour et ignore les polygones hors de portée', () => {
    const cov = buildCoverage(square);
    // 0.01° à l'est du bord x = 1, à l'équateur ≈ 1,11 km.
    const d = distanceToCoverageKm(cov, 1.01, 0.5, 3);
    assert.ok(Math.abs(d - 1.113) < 0.01, `distance ${d}`);
    assert.equal(distanceToCoverageKm(cov, 5, 5, 3), Infinity);
});

test('isCovered applique la tolérance et laisse passer les coordonnées invalides', () => {
    const cov = buildCoverage(square);
    assert.equal(isCovered(cov, 1.01, 0.5), true);
    assert.equal(isCovered(cov, 1.01, 0.5, { toleranceKm: 0 }), false);
    assert.equal(isCovered(cov, 1.1, 0.5), false);
    assert.equal(isCovered(cov, NaN, 0.5), true);
});

test('isCovered : bande de mer accordée seulement hors des autres pays', () => {
    const cov = buildCoverage(square);
    // Voisin : carré 1.2..2 (le point 1.25 y est, à ~28 km du contour).
    const others = buildCoverage({ type: 'Polygon', coordinates: [[[1.2, 0], [2, 0], [2, 1], [1.2, 1], [1.2, 0]]] });
    assert.equal(isCovered(cov, 1.1, 0.5), false, 'sans les pays voisins, pas de bande de mer');
    assert.equal(isCovered(cov, 1.1, 0.5, { others }), true, 'îlot en mer à ~11 km');
    assert.equal(isCovered(cov, 1.25, 0.5, { others }), false, 'dans un autre pays');
    assert.equal(isCovered(cov, 1.5, 3, { others }), false, 'au-delà de la bande de mer');
});

test('coverageVerdict compte les points dehors, ensemble vide couvert', () => {
    const cov = buildCoverage(square);
    assert.deepEqual(coverageVerdict(cov, []), { covered: true, total: 0, outside: 0 });
    assert.deepEqual(
        coverageVerdict(cov, [[0.2, 0.2], [0.3, 0.3], [3, 3], ['x', 1]]),
        { covered: false, total: 3, outside: 1 },
    );
    assert.equal(coverageVerdict(null, [[0.2, 0.2]]).covered, false);
});

test('coverageVerdict réutilise la mémo fournie', () => {
    const cov = buildCoverage(square);
    const memo = new Map();
    coverageVerdict(cov, [[0.2, 0.2]], { memo });
    assert.equal(memo.size, 1);
    coverageVerdict(cov, [[0.20001, 0.20001]], { memo });
    assert.equal(memo.size, 1, 'même case de ~50 m');
});

// Contours réels de la couverture IGN (static/geo/regions/FR.json et
// static/geo/countries.json).
const geo = (rel) => JSON.parse(readFileSync(new URL(`../../static/geo/${rel}`, import.meta.url), 'utf8'));

const INSIDE = {
    Paris: [2.3522, 48.8566],
    Brest: [-4.4861, 48.3904],
    Chamonix: [6.8694, 45.9237],
    Ajaccio: [8.7369, 41.9192],
    Strasbourg: [7.7521, 48.5734],
    'Pointe-à-Pitre': [-61.5331, 16.2411],
    'Fort-de-France': [-61.0588, 14.6161],
    Cayenne: [-52.3135, 4.9224],
    'Saint-Denis (Réunion)': [55.4504, -20.8823],
    Mamoudzou: [45.2279, -12.7806],
};
// Îles effacées par la simplification des contours, ou collectivités hors
// de FR.json : couvertes seulement avec les pays du monde.
const ISLANDS = {
    Ouessant: [-5.0962, 48.4565],
    Sein: [-4.851, 48.038],
    Porquerolles: [6.2, 43.0],
    Chausey: [-1.82, 48.87],
    'La Désirade': [-61.07, 16.31],
    'Saint-Martin (partie française)': [-63.07, 18.07],
    'Saint-Barthélemy': [-62.85, 17.9],
    'Saint-Pierre': [-56.18, 46.78],
};
const OUTSIDE = {
    Bruxelles: [4.3517, 50.8503],
    Genève: [6.1432, 46.2044],
    Lausanne: [6.63, 46.52],
    Barcelone: [2.1734, 41.3851],
    Turin: [7.6869, 45.0703],
    Andorre: [1.52, 42.51],
    Jersey: [-2.11, 49.21],
    Londres: [-0.1276, 51.5072],
    Dominique: [-61.37, 15.41],
    Nouméa: [166.45, -22.27],
    'New York': [-74.006, 40.7128],
};

test('France (FR.json seul) : métropole, Corse et DROM couverts, voisins exclus', () => {
    const { coverage, others } = ignCoverageFrom(geo('regions/FR.json'));
    assert.equal(others, null);
    for (const [name, [lon, lat]] of Object.entries(INSIDE)) {
        assert.equal(isCovered(coverage, lon, lat), true, `${name} devrait être couvert`);
    }
    for (const [name, [lon, lat]] of Object.entries(OUTSIDE)) {
        assert.equal(isCovered(coverage, lon, lat), false, `${name} ne devrait pas être couvert`);
    }
    assert.equal(isCovered(coverage, ...ISLANDS.Ouessant), false, 'sans les pays du monde, Ouessant reste dehors');
});

test('France + pays du monde : îles et collectivités couvertes, voisins toujours exclus', () => {
    const { coverage, others } = ignCoverageFrom(geo('regions/FR.json'), geo('countries.json'));
    for (const [name, [lon, lat]] of Object.entries({ ...INSIDE, ...ISLANDS })) {
        assert.equal(isCovered(coverage, lon, lat, { others }), true, `${name} devrait être couvert`);
    }
    for (const [name, [lon, lat]] of Object.entries(OUTSIDE)) {
        assert.equal(isCovered(coverage, lon, lat, { others }), false, `${name} ne devrait pas être couvert`);
    }
    const verdict = coverageVerdict(coverage, [INSIDE.Paris, ISLANDS.Ouessant, OUTSIDE.Bruxelles], { others });
    assert.deepEqual(verdict, { covered: false, total: 3, outside: 1 });
});
