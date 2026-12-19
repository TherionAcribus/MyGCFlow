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
import { wavFile } from './wav.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const FLAT_TILE = path.join(FIXTURES, 'elevation', 'flat-500.png');
const BLANK = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const SURVOL_DEFAULTS = {
  enabled: false, basemap: 'auto', terrain: true, exaggeration: 1.0, hillshade: false, sky: true, lighting: true,
  pitch: 62, zoom: 15.5, auto_zoom: true, orientation: 'follow', prepare: true, hold_tiles: true,
  resolution: '1080',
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

  test('export vidéo image par image : MP4 assemblé à la taille demandée', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    const parcours = await createWeekend(request);
    const errors = collectErrors(page);
    await openSurvol(page, parcours.id);
    await page.locator('#survolResolution').selectOption('720');
    await expect.poll(async () => (await (await request.get('/api/settings')).json()).survol3d.resolution).toBe('720');
    // Pendant la capture : canevas de la carte à la taille exacte de la vidéo.
    const sizes = page.evaluate(() => new Promise((resolve) => {
      const seen = new Set();
      const timer = setInterval(() => {
        const s = window.survol3d.snapshot();
        if (s.exporting && s.canvas) seen.add(`${s.canvas.width}x${s.canvas.height}`);
        if (!s.exporting && seen.size) { clearInterval(timer); resolve([...seen]); }
      }, 50);
    }));
    const result = await page.evaluate(() => window.survol3d.exportVideo({ maxSeconds: 2 }));
    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(result.frames).toBe(60);
    expect(result.timeouts).toBe(0);
    expect(result.file).toMatch(/\.mp4$/);
    expect(result.duration_seconds).toBeGreaterThan(1.5);
    expect(result.duration_seconds).toBeLessThan(2.5);
    expect(await sizes).toEqual(['1280x720']);
    await expect(page.locator('#survolExportResult')).toBeVisible();
    await expect(page.locator('#survolExportFile')).toHaveText(result.file);
    // Carte rendue à sa taille d'écran après l'export, lecture possible.
    const after = await snapshot(page);
    expect(after.exporting).toBe(false);
    await expect(page.locator('#survolPlay')).toBeEnabled();
    const removed = await request.post('/api/videos/delete', { data: { file: result.file } });
    expect(removed.ok()).toBe(true);
    expect(errors).toEqual([]);
  });

  test('musique et rythme de la page Parcours : vidéo calée sur la musique, musique dans l’assemblage', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    const parcours = await createWeekend(request);
    const errors = collectErrors(page);
    const wav = wavFile('survol.wav', 12, 0);
    const uploaded = await (await request.post('/upload_audio', { multipart: { audio: wav } })).json();
    expect(uploaded.success).toBe(true);
    try {
      await request.put('/api/settings', { data: {
        recording: { audio_enabled: true, audio_file: uploaded.file, audio_file_name: 'survol.wav', audio_fade_out: true, audio_fade_out_seconds: 1 },
        parcours_animation: { rhythm_mode: 'music' },
      } });
      await openSurvol(page, parcours.id);
      const state = await snapshot(page);
      expect(state.error).toBeNull();
      // Durée de la vidéo = durée de la musique (12 s), comme sur la carte.
      expect(state.timing.valid).toBe(true);
      expect(Math.abs(state.timing.totalDurationMs - 12_000)).toBeLessThan(150);
      expect(Math.abs(state.duration - 12)).toBeLessThan(0.15);
      expect(state.music.hasFile).toBe(true);
      expect(state.music.fields).toMatchObject({ audio: uploaded.file, audio_fade_out: 1, audio_start: 0 });
      // Export court, musique comprise.
      const result = await page.evaluate(() => window.survol3d.exportVideo({ maxSeconds: 1 }));
      expect(result.error).toBeUndefined();
      expect(result.success).toBe(true);
      await request.post('/api/videos/delete', { data: { file: result.file } });
      expect(errors).toEqual([]);
    } finally {
      await request.put('/api/settings', { data: { recording: {
        audio_enabled: false, audio_file: '', audio_file_name: '', audio_fade_out: false, audio_recent: [],
      } } });
    }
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
