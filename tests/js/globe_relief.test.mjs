import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHorizon, createRelief, EARTH_R, groundAround, reliefStrength } from '../../static/js/globe_relief.mjs';

// Tuile d'altitude au format de MapLibre ; `height(x, y)` en pixels de la tuile.
const dem = (height, max) => ({ dim: 256, max, get: height });
const tile = (z, x, y, data, source = { sz: z, sx: x, sy: y }) => ({ z, x, y, ...source, dem: data });

test('altitude : interpolée, exagérée, prise dans la tuile dessinée', () => {
  const ramp = dem((x) => 10 * x, 2560);
  const relief = createRelief([tile(1, 0, 0, ramp)], 2);
  assert.equal(relief.max, 5120);
  assert.equal(relief.at(10.5 / 512, 0.1), 210);
  assert.equal(relief.rough(10.5 / 512, 0.1), 200);
  // Sans tuile, ni 0 ni une altitude inventée ; une autre copie du monde, si.
  assert.ok(Number.isNaN(relief.at(0.75, 0.1)));
  assert.equal(relief.at(10.5 / 512 - 3, 0.1), 210);
  // Tuile fine portée par une tuile d'altitude plus grossière.
  const child = createRelief([tile(2, 1, 0, ramp, { sz: 1, sx: 0, sy: 0 })], 1);
  assert.equal(child.at(0.25 + 1 / 512, 0.1), 1290);
});

test('relief absent de loin, plein de près, sans saut', () => {
  assert.equal(reliefStrength(6), 0);
  assert.equal(reliefStrength(8), 1);
  for (let z = 5; z < 9; z += 0.1) assert.ok(reliefStrength(z + 0.1) - reliefStrength(z) < 0.1);
});

test('altitude du centre : moyenne du terrain connu, 0 sans relief', () => {
  const flat = createRelief([tile(0, 0, 0, dem(() => 800, 800))], 1);
  assert.equal(groundAround(flat, 0.5, 0.5, 0.01), 800);
  assert.equal(groundAround(createRelief([], 1), 0.5, 0.5, 0.01), 0);
});

// Muraille de 1 000 m, d'est en ouest, à `WALL` mètres au nord de l'équateur ;
// caméra au sud, tournée vers le nord.
const M = 1 / (2 * Math.PI * EARTH_R);
const wall = (at, width = 200) => ({
  max: 1000,
  rough: (u, v) => (Math.abs((0.5 - v) / M - at) < width / 2 ? 1000 : 0),
});
const view = { u: 0.5, v: 0.5, elevation: 0, distance: 5000, pitch: 60, bearing: 0, focal: 1200, aspect: 1.5 };
const north = (metres) => 0.5 - metres * M;

test('un point derrière une montagne est caché, devant ou au sommet non', () => {
  // Caméra à 2 500 m de haut, 4 330 m au sud : le rayon rasant la muraille à 2 000 m
  // touche le sol 4 220 m plus loin.
  const hidden = createHorizon(wall(2000), view);
  assert.equal(hidden(0.5, north(1000), 0), false);
  assert.equal(hidden(0.5, north(2000), 1000), false);
  assert.equal(hidden(0.5, north(3000), 0), true);
  assert.equal(hidden(0.5, north(5500), 0), true);
  assert.equal(hidden(0.5, north(7000), 0), false);
  // Assez haut, il dépasse de la crête.
  assert.equal(hidden(0.5, north(3000), 950), false);
});

test('la ligne de vue tourne avec la caméra', () => {
  const hidden = createHorizon(wall(2000), { ...view, bearing: 180, v: north(4000) });
  assert.equal(hidden(0.5, north(1000), 0), true);
  assert.equal(hidden(0.5, north(3000), 0), false);
});

test('un point hors du champ, ou sans relief, n’est jamais caché', () => {
  assert.equal(createHorizon(wall(2000), view)(0.5 + 50_000 * M, north(3000), 0), false);
  const empty = createHorizon({ max: 0, rough: () => NaN }, view);
  for (const at of [-3000, 0, 3000, 30_000]) assert.equal(empty(0.5, north(at), 0), false);
  // De très loin, c'est la Terre qui cache, pas le relief : pas de NaN.
  assert.equal(createHorizon(wall(2000), { ...view, pitch: 0 })(0.5, 0.5, 0), false);
});
