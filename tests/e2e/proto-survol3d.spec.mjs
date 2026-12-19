// Prototype du survol 3D (/proto/survol-3d, docs/notes/survol-3d.md) :
// la page se charge, rejoue un parcours sur le relief et réussit les deux
// essais de capture. Les mesures (images/s, temps par image capturée) sont
// jointes au rapport : sous Chromium Playwright, le rendu WebGL est logiciel
// (SwiftShader) — elles ne disent rien d'une vraie carte graphique.
//
// Tuiles des fonds : PNG 1×1 de base-test.mjs. Relief : un plateau à 500 m
// (fixture flat-500.png) pour la carte ET pour l'API d'altitude — la rampe
// de run_server.py est la même tuile à tous les zooms, l'altitude d'un lieu
// y dépend donc du zoom : la caméra (altitudes au zoom 12) et le sol rendu
// (zoom 14-15) ne pourraient pas coïncider.
import { test, expect } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUp, collectErrors, createWeekend, importFixture } from './parcours-helpers.mjs';

const FLAT_TILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'elevation', 'flat-500.png');

async function flatTerrain(page) {
  await page.route('**/proto/terrain/**', (route) => route.fulfill({ path: FLAT_TILE, contentType: 'image/png' }));
  await page.route('**/api/parcours/elevation', async (route) => {
    const { points } = route.request().postDataJSON();
    await route.fulfill({ json: { success: true, elevations: points.map(() => 500), unavailable: 0 } });
  });
}

const snapshot = (page) => page.evaluate(() => window.proto3d.snapshot());

// PROTO3D_GPU=1 : la carte graphique du poste au lieu de SwiftShader, pour
// des mesures parlantes (hors suite normale : dépend de la machine).
if (process.env.PROTO3D_GPU === '1') {
  test.use({ launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] } });
}

test.describe('prototype survol 3D', () => {
  test.beforeEach(async ({ request }) => { await cleanUp(request); });
  test.afterEach(async ({ request }) => { await cleanUp(request); });

  test('lecture complète, relief, éclairage et deux essais de capture', async ({ page, request }, testInfo) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    const parcours = await createWeekend(request);
    const errors = collectErrors(page);
    await flatTerrain(page);
    await page.goto(`/proto/survol-3d?parcours=${parcours.id}`);
    await page.waitForFunction(() => window.proto3dReady === true, null, { timeout: 60_000 });

    const start = await snapshot(page);
    expect(start.parcoursId).toBe(parcours.id);
    expect(start.counted).toBe(5);
    expect(start.routeKm).toBeGreaterThan(0.5);
    expect(start.terrain).toBe(true);
    await expect(page.locator('#protoRouteInfo')).toContainText('5 étapes');

    // Lecture courte (15 s), jusqu'au bout — précédée de la préparation de
    // la carte (caméra rejouée à vide, pose par pose).
    await page.locator('#protoDuration').fill('15');
    await page.evaluate(() => { window.proto3d.resetMetrics(); window.proto3d.play(); });
    await expect.poll(async () => (await snapshot(page)).preparation?.poses ?? 0, { timeout: 120_000 }).toBeGreaterThan(2);
    await expect.poll(async () => (await snapshot(page)).current?.reached ?? -1, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
    const during = await snapshot(page);
    expect(during.camera.pitch).toBeGreaterThan(50);
    await expect.poll(async () => (await snapshot(page)).current?.done ?? false, { timeout: 60_000 }).toBe(true);
    const played = await snapshot(page);
    expect(played.playing).toBe(false);
    expect(played.reachedShown).toBe(played.stops - 1);
    expect(played.frames.count).toBeGreaterThan(10);
    expect(played.preparation.timeouts).toBe(0);
    expect(played.playedFrames).toBeGreaterThan(10);
    // Lecture suivante, mêmes réglages : la préparation n'est pas refaite.
    const again = await page.evaluate(() => window.proto3d.prepare());
    expect(again).toEqual(played.preparation);
    expect(played.tilesBySource.dem || 0).toBeGreaterThan(0);
    expect(played.progress).toBe(1);

    // Saut au milieu : la caméra retrouve la pose de la lecture.
    await page.evaluate(() => window.proto3d.seek(7));
    const seeked = await snapshot(page);
    expect(seeked.current.t).toBeCloseTo(7, 5);
    expect(seeked.reachedShown).toBe(seeked.current.reached);
    expect(seeked.progress).toBeGreaterThan(0);
    expect(seeked.progress).toBeLessThan(1);
    // La caméra vise le sol : le point visé est au centre de l'écran, pas
    // repoussé vers le haut (altitude visée figée à 0 par MapLibre).
    const [width, height] = seeked.mapSize;
    expect(Math.abs(seeked.centerPx.x - width / 2)).toBeLessThan(40);
    expect(Math.abs(seeked.centerPx.y - height / 2)).toBeLessThan(40);
    // La caméra, lissée, ne colle pas à la tête mais la garde près du centre.
    expect(Math.abs(seeked.headPx.x - width / 2)).toBeLessThan(width * 0.2);
    expect(Math.abs(seeked.headPx.y - height / 2)).toBeLessThan(height * 0.2);

    // Éclairage : la fixture est logée en journée, aucun voile de nuit.
    expect(seeked.tint).toBeLessThan(0.3);

    // Essai image par image (2 s à 30 i/s), en 1280 × 720.
    await page.locator('#protoResolution').selectOption('1280x720');
    const frames = await page.evaluate(() => window.proto3d.recordFrames({ seconds: 2, fps: 30, save: false }));
    expect(frames.phase).toBe('done');
    expect(frames.total).toBe(60);
    expect(frames.timeouts).toBe(0);
    expect(frames.canvas).toEqual({ width: 1280, height: 720 });

    // Essai temps réel (3 s) : des images copiées, une vidéo non vide.
    const realtime = await page.evaluate(() => window.proto3d.recordRealtime({ maxSeconds: 3, save: false }));
    expect(realtime.phase).toBe('done');
    expect(realtime.drawn).toBeGreaterThan(10);
    expect(realtime.bytes).toBeGreaterThan(1000);
    expect(realtime.canvas.width).toBe(1280);

    const report = { gpu: played.gpu, preparation: played.preparation, blank: [played.blankFrames, played.playedFrames], incomplete: played.incompleteFrames, held: played.heldSeconds, played: played.frames, tiles: played.tilesBySource, geojson: played.geojsonTiles, frames, realtime, errors: played.errors };
    await testInfo.attach('mesures-survol3d.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
    console.log('[survol3d]', JSON.stringify(report));
    expect(errors).toEqual([]);
  });
});
