import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createProjector, curveSteps, globeShader, GLOBE_UNIFORMS, roomAt, unwrapRings, WORLD_M } from '../../static/js/globe_projection.mjs';

const RAD = Math.PI / 180;
const toMeters = (lon, lat) => [lon / 360 * WORLD_M, Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2)) / (2 * Math.PI) * WORLD_M];

// Caméra de contrôle au-dessus de (0° N, 0° E) : axe de vue vers le centre de la
// Terre, à 3 rayons ; `plane` : plan Mercator à l'échelle 2 par largeur de monde.
const GLOBE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 3];
const PLANE = [2, 0, 0, 0, 0, -2, 0, 0, 0, 0, 1, 0, -1, 1, 0, 1];
const projector = (k, center = { lng: 0, lat: 0 }) => createProjector({
  data: { mainMatrix: GLOBE, fallbackMatrix: PLANE, clippingPlane: [0, 0, 1, -1 / 3], projectionTransition: k },
  center, width: 1000, height: 500,
});

test('le centre de la vue tombe au milieu, sur le globe comme à plat', () => {
  for (const k of [1, 0.5, 0]) {
    const [x, y] = projector(k).project(0, 0);
    assert.ok(Math.abs(x - 500) < 1e-6 && Math.abs(y - 250) < 1e-6, `${k} : ${x}, ${y}`);
  }
});

test('est à droite, nord en haut ; la face cachée n’a pas de pixel', () => {
  const globe = projector(1);
  assert.ok(globe.project(...toMeters(30, 0))[0] > 500);
  assert.ok(globe.project(...toMeters(0, 30))[1] < 250);
  assert.equal(globe.project(...toMeters(180, 0)), null);
  assert.equal(globe.project(...toMeters(-120, 10)), null);
  // À plat, rien n'est caché.
  assert.ok(projector(0).project(...toMeters(-120, 10)));
});

test('un point d’une autre copie du monde tombe au même endroit', () => {
  for (const k of [1, 0]) {
    const [x, y] = toMeters(20, 15);
    const a = projector(k).project(x, y);
    const b = projector(k).project(x + 2 * WORLD_M, y);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6);
  }
});

test('les uniformes du shader donnent le même pixel que le calcul JavaScript', () => {
  const p = projector(0.6, { lng: 12, lat: 40 });
  // Tampon d'OpenLayers : positions dans le repère d'écran d'un rendu passé.
  const inverse = [5e6, 0, 0, 4e6, 1e6, 3e6];
  const u = p.uniforms(inverse);
  assert.deepEqual(Object.keys(u).sort(), [...GLOBE_UNIFORMS].sort());
  const a = [0.3, -0.2];
  const at = [inverse[0] * a[0] + inverse[4], inverse[3] * a[1] + inverse[5]];
  const rel = [0, 1].map((i) => u.u_gScale[i] * a[0] + u.u_gScale[2 + i] * a[1] + u.u_gShift[i]);
  rel[0] -= Math.floor(rel[0] + 0.5);
  const m = [u.u_gCenter[0] + rel[0], u.u_gCenter[1] + rel[1]];
  const lon = m[0] * 2 * Math.PI + Math.PI;
  const lat = 2 * Math.atan(Math.exp(Math.PI - m[1] * 2 * Math.PI)) - Math.PI / 2;
  const s = [Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat), 1];
  const clip = [0, 1, 2, 3].map((r) => (1 - u.u_gMix) * (u.u_gPlane0[r] * rel[0] + u.u_gPlane1[r] * rel[1] + u.u_gPlane3[r])
    + u.u_gMix * [0, 1, 2, 3].reduce((sum, c) => sum + u[`u_gGlobe${c}`][r] * s[c], 0));
  const shader = [(clip[0] / clip[3] + 1) * 500, (1 - clip[1] / clip[3]) * 250];
  const js = p.project(...at);
  assert.ok(Math.hypot(shader[0] - js[0], shader[1] - js[1]) < 1e-6, `${shader} / ${js}`);
});

test('relief : un lieu monte avec son altitude, sur le globe comme à plat ; le shader aussi', () => {
  const relief = { at: () => 500_000 };
  for (const k of [1, 0.5, 0]) {
    const make = (extra) => createProjector({
      data: { mainMatrix: GLOBE, fallbackMatrix: [2, 0, 0, 0, 0, -2, 0, 0, 0, 0.5, 1, 0, -1, 1, 0, 1], clippingPlane: [0, 0, 1, -1 / 3], projectionTransition: k },
      center: { lng: 0, lat: 0 }, width: 1000, height: 500, ...extra,
    });
    const at = toMeters(0, 20);
    const flat = make({}).project(...at);
    const raised = make({ relief }).project(...at);
    assert.ok(raised[1] < flat[1] - 1, `${k} : ${raised} / ${flat}`);
    assert.deepEqual(make({}).project(...at, 500_000), raised);
    assert.deepEqual(make({ relief }).project(...at, 0), flat);
  }
  // Un mètre de haut à plat : la colonne z de la matrice, à l'échelle du centre.
  const { u_gRise } = projector(0, { lng: 0, lat: 60 }).uniforms([1, 0, 0, 1, 0, 0]);
  assert.ok(Math.abs(u_gRise[2] * Math.PI * 6371008.8 - 1) < 1e-9);
});

test('matrice exacte : pour JavaScript seulement, le shader garde celle de MapLibre', () => {
  const exact = GLOBE.map((value, i) => (i === 13 ? value + 0.01 : value));
  const p = createProjector({
    data: { mainMatrix: GLOBE, fallbackMatrix: PLANE, clippingPlane: [0, 0, 1, -1 / 3], projectionTransition: 1 },
    exact, center: { lng: 0, lat: 0 }, width: 1000, height: 500,
  });
  assert.ok(p.project(0, 0)[1] < 249);
  assert.deepEqual(p.uniforms([1, 0, 0, 1, 0, 0]).u_gGlobe3, GLOBE.slice(12));
});

test('place à l’écran : celle de la 2D vue de face, réduite de biais et au bord du globe', () => {
  const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v / want[i] - 1) < 1e-6, `${got} / ${want}`));
  // À plat, nord en haut : taille / résolution.
  near(roomAt((x, y) => [x / 50, -y / 50], 1e5, 2e5, 4000, 1500), [80, 30]);
  // Carte tournée d'un quart de tour : largeur et hauteur s'échangent.
  near(roomAt((x, y) => [y / 50, x / 50], 0, 0, 4000, 1500), [30, 80]);
  // À 45°, une bande longue et fine n'offre que sa largeur en travers.
  near(roomAt((x, y) => [(x + y) / 50, (x - y) / 50], 0, 0, 1e6, 1000), [40, 40]);
  // Sur le globe : pleine au centre, rétrécie vers le bord, nulle derrière.
  const { project } = projector(1);
  const [face, edge] = [0, 60].map((lon) => roomAt(project, ...toMeters(lon, 0), 1e6, 1e6));
  assert.ok(edge[0] < face[0] * 0.5, `${edge} / ${face}`);
  assert.equal(roomAt(project, ...toMeters(150, 0), 1e6, 1e6), null);
});

test('un grand saut est découpé, un trajet ordinaire non', () => {
  assert.equal(curveSteps(0, 0, 50_000, 20_000), 1);
  assert.ok(curveSteps(0, 0, WORLD_M / 3, 0) > 30);
});

// Verrou : si OpenLayers est mis à jour et que ces lignes changent, la vue 3D ne
// s'ouvrirait plus (elle refuse un shader qu'elle ne reconnaît pas).
test('le shader des points d’OpenLayers est toujours celui que le globe attend', async () => {
  const bundle = await readFile(new URL('../../static/vendor/ol/ol.js', import.meta.url), 'utf8');
  const from = bundle.indexOf('getSymbolVertexShader(){return');
  const source = bundle.slice(from, bundle.indexOf('getSymbolFragmentShader(){', from));
  const patched = globeShader(source);
  assert.ok(patched?.includes('vec4 center = globeCenter(a_position);'));
  assert.ok(!patched.includes('u_projectionMatrix * vec4(a_position'));
  assert.equal(globeShader('void main() {}'), null);
  for (const member of ['invertRenderTransform_', 'previousExtent_', 'renderWorlds(', 'prepareFrameInternal(', 'parseResult_']) {
    assert.ok(bundle.includes(member), member);
  }
});

test('les contours à cheval sur le méridien 180 ne font pas le tour de la Terre', () => {
  // Russie : aller-retour, le contour reste fermé.
  assert.deepEqual(unwrapRings([[[170, 65], [180, 69], [-175, 68], [-180, 65], [170, 65]]]),
    [[[170, 65], [180, 69], [185, 68], [180, 65], [170, 65]]]);
  // Antarctique : tour complet, refermé par le pôle.
  const pole = [[-180, -89.999], [0, -89.999], [-180, -89.999]];
  const rings = unwrapRings([pole, [[0, -70], [120, -70], [-120, -70], [0, -70]]]);
  assert.deepEqual(rings, [[[0, -70], [120, -70], [240, -70], [360, -70], [360, -90], [0, -90], [0, -70]]]);
  const plain = [[[1, 2], [3, 4], [1, 2]]];
  assert.deepEqual(unwrapRings(plain), plain);
});
