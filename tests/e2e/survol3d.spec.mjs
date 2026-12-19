// Survol 3D d'un parcours (/parcours/survol, MyGCFlow_Plan_Survol_3D.md) :
// bouton de la page Parcours, reconstruction identique à la page, lecture
// complète sur le relief, réglages enregistrés.
//
// Tuiles des fonds : PNG 1×1 (base-test.mjs pour Stadia ; le relais IGN de
// l'app est intercepté ici, sinon le SERVEUR irait chercher les tuiles à la
// Géoplateforme). Relief : plateau à 500 m (fixture flat-500.png) pour la
// carte ET pour l'API d'altitude — la rampe de run_server.py donne une
// altitude dépendante du zoom.
import { test, expect } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUp, collectErrors, createWeekend, importFixture, openParcoursPage } from './parcours-helpers.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const FLAT_TILE = path.join(FIXTURES, 'elevation', 'flat-500.png');
const BLANK = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const SURVOL_DEFAULTS = {
  basemap: 'auto', terrain: true, exaggeration: 1.0, hillshade: false, sky: true, lighting: true,
  pitch: 62, zoom: 15.5, auto_zoom: true, orientation: 'follow', prepare: true, hold_tiles: true,
};

async function offlineMap(page) {
  await page.route('**/survol3d/terrain/**', (route) => route.fulfill({ path: FLAT_TILE, contentType: 'image/png' }));
  await page.route('**/survol3d/tiles/**', (route) => route.fulfill({ body: BLANK, contentType: 'image/png' }));
  await page.route('**/api/parcours/elevation', async (route) => {
    const { points } = route.request().postDataJSON();
    await route.fulfill({ json: { success: true, elevations: points.map(() => 500), unavailable: 0 } });
  });
}

const snapshot = (page) => page.evaluate(() => window.survol3d.snapshot());

async function openSurvol(page, id) {
  await offlineMap(page);
  await page.goto(`/parcours/survol?id=${id}`);
  await page.waitForFunction(() => window.mygcflowSurvolReady === true, null, { timeout: 90_000 });
}

test.describe('survol 3D', () => {
  test.beforeEach(async ({ request }) => { await cleanUp(request); });
  test.afterEach(async ({ request }) => {
    await request.put('/api/settings', { data: { survol3d: SURVOL_DEFAULTS } });
    await cleanUp(request);
  });

  test('le bouton de la page Parcours ouvre le survol du parcours ouvert', async ({ page, request }) => {
    await importFixture(page, request);
    const parcours = await createWeekend(request);
    await openParcoursPage(page);
    const link = page.locator('#btnParcoursSurvol');
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', `/parcours/survol?id=${parcours.id}`);
  });

  test('lecture complète sur la chronologie du parcours, relief et réglages enregistrés', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    const parcours = await createWeekend(request);
    const errors = collectErrors(page);
    await openSurvol(page, parcours.id);

    const start = await snapshot(page);
    expect(start.error).toBeNull();
    expect(start.parcoursId).toBe(parcours.id);
    expect(start.counted).toBe(5);
    expect(start.legs).toBe(start.stops - 1);
    // Rythme de la page Parcours (10 quanta par seconde par défaut).
    expect(start.msPerQuantum).toBe(100);
    expect(start.duration).toBeGreaterThan(5);
    // Toutes les étapes de la fixture sont en France : photos aériennes IGN.
    expect(start.basemap).toBe('ignOrtho');
    expect(start.terrain).toBe(true);
    // Numéros et couleurs du thème (défaut : par nature, trouvailles en bleu).
    expect(start.stopStyles.map((s) => s.label)).toEqual(['1', '2', '3', '4', '5']);
    expect(start.stopStyles[0].fill).toMatch(/^#[0-9a-f]{6}$/);
    expect(start.terrainCamera?.current).toBe(true);
    await expect(page.locator('#survolTitle')).toHaveText('Week-end');
    await expect(page.locator('#survolInfo')).toContainText('5 étapes');

    // Lecture jusqu'au bout, précédée de la préparation de la carte.
    await page.evaluate(() => { window.survol3d.resetMetrics(); window.survol3d.play(); });
    await expect.poll(async () => (await snapshot(page)).preparation?.poses ?? 0, { timeout: 120_000 }).toBeGreaterThan(2);
    await expect.poll(async () => (await snapshot(page)).reachedShown, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    const during = await snapshot(page);
    expect(during.camera.pitch).toBeGreaterThan(50);
    await expect.poll(async () => {
      const s = await snapshot(page);
      return !s.playing && s.t >= s.duration - 1e-6;
    }, { timeout: 120_000 }).toBe(true);
    const played = await snapshot(page);
    expect(played.reachedShown).toBe(played.stops - 1);
    expect(played.progress).toBe(1);
    expect(played.preparation.timeouts).toBe(0);
    expect(played.playedFrames).toBeGreaterThan(10);
    // Plateau : la caméra n'est jamais redressée, ni sous le sol.
    expect(played.clearance.underground).toBe(0);

    // Saut au milieu : la caméra vise le sol, la tête près du centre.
    await page.evaluate(() => window.survol3d.seek(window.survol3d.snapshot().duration * 0.5));
    const mid = await snapshot(page);
    const [width, height] = mid.mapSize;
    expect(Math.abs(mid.centerPx.x - width / 2)).toBeLessThan(40);
    expect(Math.abs(mid.centerPx.y - height / 2)).toBeLessThan(40);
    expect(Math.abs(mid.headPx.x - width / 2)).toBeLessThan(width * 0.25);
    expect(Math.abs(mid.headPx.y - height / 2)).toBeLessThan(height * 0.25);
    expect(mid.hud).toContain('2025-07-1');

    // Réglage : enregistré dans la préférence globale `survol3d`.
    await page.locator('#survolOrientation').selectOption('north');
    await expect.poll(async () => (await (await request.get('/api/settings')).json()).survol3d.orientation).toBe('north');
    await page.evaluate(() => window.survol3d.seek(window.survol3d.snapshot().duration * 0.6));
    expect(Math.abs((await snapshot(page)).camera.bearing)).toBeLessThan(0.5);

    expect(errors).toEqual([]);
  });

  test('parcours inconnu : message, aucune erreur de page', async ({ page }) => {
    const errors = collectErrors(page);
    await openSurvol(page, 987654);
    const state = await snapshot(page);
    expect(state.error).toContain('introuvable');
    await expect(page.locator('#survolInfo')).toContainText('introuvable');
    await expect(page.locator('#survolPlay')).toBeDisabled();
    expect(errors).toEqual([]);
  });
});
