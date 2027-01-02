// Vue 3D de « Mes Géocaches » (docs/globe-3d.md) : le globe dans la page, avec
// les mêmes filtres, dates, lecture, clics et export qu'à plat.
//
// Préférences globales remises en sortie : `main_view_3d`, `globe3d`, `zones_display`,
// le rythme et la fin de vidéo posés par l'export.
import { expect, test } from './base-test.mjs';
import { readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { importGpx } from './gpx-import.mjs';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'my-finds.gpx');
const PARIS = [2.3525, 48.853];
const GLOBE3D = { pitch: 45, orientation: 'north', smoothness: 'balanced', terrain: true, exaggeration: 1, hillshade: false, sky: true, prepare: 'quick', hold_tiles: true };

const app = (page, body, arg) => page.evaluate(async ({ body, arg }) => {
  const pkg = await import('/static/js/index.js');
  return new Function('pkg', 'arg', body)(pkg, arg);
}, { body, arg });
const globe = (page) => app(page, 'return pkg.getGlobeSnapshot();');
const codes = async (page) => (await globe(page)).points.map((p) => p.code).sort();
const toggle = (page, on) => page.locator(`#parcoursViewSwitchToolbar [data-view3d="${on}"]`);
const setType = (page, types) => page.evaluate((list) => document.querySelector('#selectType').tomselect.setValue(list), types);
const look = (page, center, zoom) => app(page, `
  pkg.getMap().getView().setCenter(ol.proj.fromLonLat(arg[0]));
  pkg.getMap().getView().setZoom(arg[1]);`, [center, zoom]);

async function open(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  return errors;
}

async function open3d(page) {
  await toggle(page, true).click();
  await expect.poll(async () => (await globe(page)).active, { timeout: 20_000 }).toBe(true);
}

// Page neuve : l'application refuse un import tant que le précédent se termine.
async function importZones(page) {
  await open(page);
  await importGpx(page, path.join(path.dirname(FIXTURE), 'my-finds-zones.gpx'));
}

// Attend l'enregistrement : il est différé, et suivrait sinon le test suivant.
const saved = (request, key) => expect.poll(async () => (await (await request.get('/api/settings')).json())[key]);

let settings;
test.beforeEach(async ({ page, request }) => {
  const all = await (await request.get('/api/settings')).json();
  settings = { main_view_3d: false, globe3d: GLOBE3D, zones_display: false, animation: all.animation, recording: all.recording };
  await request.put('/api/settings', { data: { main_view_3d: false, globe3d: GLOBE3D } });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
});
test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank');
  await request.put('/api/settings', { data: settings });
});

test('filtres et dates : le globe montre les mêmes trouvailles que la carte', async ({ page, request }) => {
  const errors = await open(page);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6');
  const url = page.url();
  await open3d(page);

  // Même page, mêmes onglets, mêmes commandes ; la vue est retenue.
  expect(page.url()).toBe(url);
  await expect(page.locator('#filterPanel')).toBeAttached();
  await expect(toggle(page, true)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#parcoursViewSwitch [data-view3d="true"]')).toHaveAttribute('aria-pressed', 'true');
  await saved(request, 'main_view_3d').toBe(true);
  expect(await codes(page)).toHaveLength(6);

  await setType(page, ['Traditional Cache']);
  await expect(page.locator('#filtersCounter')).toContainText('3 / 6');
  await expect.poll(() => codes(page)).toEqual(['GCE2E001', 'GCE2E003', 'GCE2E005']);
  await setType(page, []);
  await expect.poll(() => codes(page)).toHaveLength(6);

  const end = page.locator('#datePickerEnd');
  await end.evaluate((input) => {
    input.value = '03/01/2026';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('#filtersCounter')).toContainText('3 / 6');
  await expect.poll(() => codes(page)).toEqual(['GCE2E001', 'GCE2E002', 'GCE2E003']);

  // À plat, le même filtre reste posé.
  await toggle(page, false).click();
  await expect.poll(async () => (await globe(page)).active).toBe(false);
  await expect(page.locator('#filtersCounter')).toContainText('3 / 6');
  await expect(page.locator('.maplibregl-canvas')).toHaveCount(0);
  await saved(request, 'main_view_3d').toBe(false);
  expect(errors).toEqual([]);
});

test('une seule vue : cadrage, geste et face cachée', async ({ page }) => {
  await open(page);
  await open3d(page);
  await look(page, PARIS, 3);
  await expect.poll(async () => {
    const s = await globe(page);
    return Math.hypot(s.center[0] - PARIS[0], s.center[1] - PARIS[1]) < 1e-6 && Math.abs(s.zoom + 1 - s.viewZoom) < 1e-6;
  }).toBe(true);
  // Paris est au centre : ses trouvailles sont au milieu de la carte.
  const box = await page.locator('#map').boundingBox();
  for (const { pixel } of (await globe(page)).points) {
    expect(Math.hypot(pixel[0] - box.width / 2, pixel[1] - box.height / 2)).toBeLessThan(3);
  }
  // De l'autre côté de la Terre, plus aucune n'a de pixel.
  await look(page, [-177, -40], 3);
  await expect.poll(async () => (await globe(page)).points.every((p) => p.pixel === null)).toBe(true);

  // Un geste sur le globe s'écrit dans la vue de la page.
  await look(page, PARIS, 3);
  const at = [box.x + box.width * 0.35, box.y + box.height / 2];
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] + 120, at[1], { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await globe(page)).viewCenter[0]).toBeLessThan(0);
  await expect.poll(async () => {
    const s = await globe(page);
    return Math.hypot(s.center[0] - s.viewCenter[0], s.center[1] - s.viewCenter[1]) < 1e-6;
  }).toBe(true);
});

test('clic sur une trouvaille : même fiche, accrochée au point', async ({ page }) => {
  await open(page);
  await open3d(page);
  await look(page, [2.3523, 48.853], 15);
  await expect.poll(async () => (await globe(page)).viewZoom).toBeCloseTo(15, 5);
  const box = await page.locator('#map').boundingBox();
  let x; let y;
  // La détection (WebGL) prend un instant après le cadrage, et le point monte à
  // l'arrivée des altitudes : sondée au survol.
  await expect.poll(async () => {
    const { pixel } = (await globe(page)).points.find((p) => p.code === 'GCE2E004');
    [x, y] = [box.x + pixel[0], box.y + pixel[1]];
    await page.mouse.move(x + 3, y);
    await page.mouse.move(x, y);
    return page.evaluate((p) => getComputedStyle(document.elementFromPoint(...p)).cursor, [x, y]);
  }).toBe('pointer');
  await page.mouse.click(x, y);
  const popup = page.locator('#gcPopup.is-visible');
  await expect(popup).toContainText('GCE2E004');
  const before = await popup.boundingBox();
  await look(page, [2.3513, 48.853], 15);
  await expect.poll(async () => (await popup.boundingBox()).x - before.x).toBeGreaterThan(20);
});

test('lecture, pause et saut dans la chronologie', async ({ page }) => {
  const errors = await open(page);
  await open3d(page);
  expect(await app(page, 'return pkg.startPausedPreview();')).toBe(true);
  // Pendant une lecture, on ne change pas de vue.
  await expect(toggle(page, false)).toHaveAttribute('aria-disabled', 'true');
  await toggle(page, false).dispatchEvent('click');
  expect((await globe(page)).active).toBe(true);

  for (const [day, count] of [[4, 4], [2, 2], [6, 6]]) {
    await app(page, 'pkg.seekAnimationToDate(new Date(2026, 0, arg));', day);
    await expect.poll(() => codes(page)).toHaveLength(count);
  }
  await app(page, 'pkg.seekAnimationToDate(new Date(2026, 0, 1)); pkg.setPreviewPaused(false);');
  await expect.poll(() => app(page, 'return pkg.previewPlaybackState();'), { timeout: 30_000 }).toBe('idle');
  await expect.poll(() => codes(page)).toHaveLength(6);
  await expect(toggle(page, false)).toHaveAttribute('aria-disabled', 'false');
  expect(errors).toEqual([]);
});

test('rechargée, la page rouvre le globe ; fond de carte et zones suivent', async ({ page, request }) => {
  await request.put('/api/settings', { data: { main_view_3d: true, zones_display: true } });
  const errors = await open(page);
  await expect.poll(async () => (await globe(page)).active, { timeout: 20_000 }).toBe(true);
  await expect.poll(async () => (await globe(page)).basemap).toBe(await app(page, 'return pkg.getBasemapSnapshot().active;'));
  for (const id of ['vectorMap', 'stamenToner', 'OSM']) {
    await page.evaluate((button) => document.getElementById(button).click(), id);
    await expect.poll(async () => (await globe(page)).basemap).toBe(await app(page, 'return pkg.getBasemapSnapshot().active;'));
  }
  // Zone cliquée hors des points : sa fiche, comme à plat.
  await expect.poll(() => app(page, 'return pkg.getZoneLayerDebugState().status;'), { timeout: 20_000 }).toBe('ready');
  await look(page, PARIS, 11);
  await expect.poll(async () => (await globe(page)).viewZoom).toBeCloseTo(11, 5);
  const box = await page.locator('#map').boundingBox();
  await expect.poll(async () => {
    await page.mouse.click(box.x + box.width / 2 - 40, box.y + box.height / 2);
    return page.locator('#gcPopup').textContent();
  }, { intervals: [600] }).toContain('6 trouvailles');
  expect(errors).toEqual([]);
});

test('valeurs des zones : écrites sur le globe comme à plat, jamais derrière la Terre', async ({ page, request }, testInfo) => {
  await importZones(page);
  await request.put('/api/settings', { data: { zones_display: true } });
  const errors = await open(page);
  const zones = () => app(page, 'return pkg.getZoneLayerDebugState();');
  await expect.poll(async () => (await zones()).status, { timeout: 20_000 }).toBe('ready');
  await page.locator('a[href="#zones"]').click();
  await page.locator('#zonesLabels').check();
  const france = { 'FR-29': '3', 'FR-44': '1', 'FR-69': '1' };
  await look(page, [2.5, 46.6], 6);
  await expect.poll(async () => (await zones()).labels).toEqual(france);
  expect((await zones()).globeLabels).toEqual([]);

  await open3d(page);
  await look(page, [2.5, 46.6], 6.4);
  const drawn = async () => Object.fromEntries((await zones()).globeLabels.map(({ id, text }) => [id, text]));
  await expect.poll(drawn).toEqual(france);
  // Le Finistère est à l'ouest du Rhône, et sa valeur est bien peinte là.
  const inked = () => app(page, `
    const at = Object.fromEntries(pkg.getZoneLayerDebugState().globeLabels.map((l) => [l.id, l.pixel]));
    const canvases = [...document.querySelectorAll('#map .ol-layer canvas')].filter((c) => !c.closest('.maplibregl-map'));
    const box = document.querySelector('#map').getBoundingClientRect();
    const paint = document.createElement('canvas');
    paint.width = paint.height = 16;
    const ctx = paint.getContext('2d');
    const shades = Object.values(at).map(([x, y]) => {
      ctx.clearRect(0, 0, 16, 16);
      for (const c of canvases) {
        const k = c.width / box.width;
        ctx.drawImage(c, (x - 8) * k, (y - 8) * k, 16 * k, 16 * k, 0, 0, 16, 16);
      }
      const d = ctx.getImageData(0, 0, 16, 16).data;
      const light = [];
      for (let i = 0; i < d.length; i += 4) light.push(d[i] + d[i + 1] + d[i + 2]);
      return Math.max(...light) - Math.min(...light);
    });
    return { west: at['FR-29'][0] < at['FR-69'][0], shades };`);
  const ink = await inked();
  expect(ink.west).toBe(true);
  expect(Math.min(...ink.shades)).toBeGreaterThan(100);
  await page.locator('#map').screenshot({ path: testInfo.outputPath('valeurs-globe.png') });

  // Derrière la Terre, plus rien ; la chronologie change les valeurs.
  await look(page, [-170, -40], 3);
  await expect.poll(drawn).toEqual({});
  await look(page, [2.5, 46.6], 6.4);
  await expect.poll(drawn).toEqual(france);
  await app(page, 'pkg.seekZonesToDate(new Date(1990, 0, 1));');
  await expect.poll(drawn).toEqual({});
  await app(page, 'pkg.showZonesRest();');
  await expect.poll(drawn).toEqual(france);

  // Décochées, puis de retour à plat : rien ne reste du globe.
  await page.locator('#zonesLabels').uncheck();
  await expect.poll(drawn).toEqual({});
  await page.locator('#zonesLabels').check();
  await expect.poll(drawn).toEqual(france);
  await toggle(page, false).click();
  await expect.poll(async () => (await globe(page)).active).toBe(false);
  await look(page, [2.5, 46.6], 6);
  await expect.poll(async () => (await zones()).labels).toEqual(france);
  expect((await zones()).globeLabels).toEqual([]);
  expect(errors).toEqual([]);
});

test('caméra 3D : styles, ajustement, valeurs d’usine et enregistrement', async ({ page, request }) => {
  const errors = await open(page);
  const openCamera = async () => {
    await page.locator('#mainTabs a[href="#animation"]').click();
    await page.locator('#cameraConfigTab').click();
  };
  await openCamera();
  await expect(page.locator('#parcours3dSettings')).toBeHidden();
  await open3d(page);
  await expect(page.locator('#parcours3dSettings')).toBeVisible();
  const preset = (name) => page.locator(`[data-p3d-preset="${name}"]`);
  await expect(preset('cinema')).toHaveAttribute('aria-pressed', 'true');

  // De près, l'inclinaison réglée ; de loin, la Terre reste droite.
  await look(page, PARIS, 8);
  await expect.poll(async () => (await globe(page)).pitch).toBeCloseTo(45, 3);
  await look(page, PARIS, 1);
  await expect.poll(async () => (await globe(page)).pitch).toBeCloseTo(0, 3);
  await look(page, PARIS, 8);

  await preset('panorama').click();
  await expect.poll(async () => { const s = await globe(page); return [Math.round(s.pitch), s.shade]; }).toEqual([65, true]);
  await page.locator('#p3dPitch').fill('30');
  await expect.poll(async () => Math.round((await globe(page)).pitch)).toBe(30);
  await expect(page.locator('#p3dPresetCustom')).toBeVisible();
  await expect(preset('panorama')).toHaveAttribute('aria-pressed', 'false');
  await saved(request, 'globe3d').toEqual({ ...GLOBE3D, pitch: 30, hillshade: true });

  // Rechargée, la page garde ces réglages ; la caméra seule est réinitialisée.
  await open(page);
  await expect.poll(async () => (await globe(page)).active, { timeout: 20_000 }).toBe(true);
  await openCamera();
  await expect(page.locator('#p3dPitch')).toHaveValue('30');
  await page.locator('#btnP3dCameraReset').click();
  await saved(request, 'globe3d').toEqual({ ...GLOBE3D, hillshade: true });
  expect(errors).toEqual([]);
});

test('relief : points posés dessus, cachés derrière une montagne, réglable, absent de loin', async ({ page, request }) => {
  const errors = await open(page);
  await open3d(page);
  // Points semés autour de Paris : les tuiles d'altitude du serveur de test sont des
  // rampes de 100 à 865 m, avec une falaise à chaque bord.
  await app(page, `
    const [model] = window.vectorSource.getFeatures();
    window.vectorSource.addFeatures(Array.from({ length: 200 }, (_, i) => {
      const f = model.clone();
      f.getGeometry().setCoordinates(ol.proj.fromLonLat([arg[0] + 0.006 * (i % 20 - 10), arg[1] - 0.006 * Math.floor(i / 20)]));
      f.set('gc_code', 'S' + i);
      return f;
    }));`, PARIS);
  await look(page, PARIS, 13.5);
  await page.evaluate(() => {
    const input = document.getElementById('p3dPitch');
    input.value = 75;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const relief = async () => (await globe(page)).relief;
  // Regard vers le sud : de ce côté, chaque falaise cache ce qui la suit.
  const box = await page.locator('#map').boundingBox();
  await page.mouse.move(box.x + 300, box.y + 400);
  await page.mouse.down({ button: 'right' });
  for (let i = 1; i <= 25; i += 1) await page.mouse.move(box.x + 300 + 9 * i, box.y + 400);
  await page.mouse.up({ button: 'right' });
  await expect.poll(async () => (await relief())?.layers.some((l) => l?.hidden > 0), { timeout: 20_000 }).toBe(true);
  expect((await relief()).strength).toBe(1);

  // Le dessin d'OpenLayers (donc les clics) suit ce relevé : un point visible répond à
  // son pixel soulevé, un point caché nulle part.
  const hits = await app(page, `
    const map = pkg.getMap();
    map.renderSync();
    const size = map.getSize();
    const { points } = pkg.getGlobeSnapshot();
    const found = new Set();
    for (let x = 0; x < size[0]; x += 6) for (let y = 0; y < size[1]; y += 6) {
      map.forEachFeatureAtPixel([x, y], (f) => { found.add(f.get('gc_code')); });
    }
    const visible = points.filter(({ pixel: p }) => p && p[0] > 20 && p[1] > 20 && p[0] < size[0] - 20 && p[1] < size[1] - 20);
    const masked = points.filter(({ code, pixel }) => !pixel && code.startsWith('S'));
    const answers = visible.filter(({ code, pixel }) => {
      let hit = false;
      map.forEachFeatureAtPixel(pixel, (f) => { hit = hit || f.get('gc_code') === code; });
      return hit;
    });
    return { visible: visible.length, answers: answers.length, masked: masked.length, leaked: masked.filter(({ code }) => found.has(code)).length };`);
  expect(hits.masked).toBeGreaterThan(3);
  expect(hits.leaked).toBe(0);
  expect(hits.visible).toBeGreaterThan(10);
  expect(hits.answers).toBeGreaterThan(hits.visible * 0.9);

  // Réglages : mêmes commandes qu'au Parcours.
  await page.locator('#mainTabs a[href="#style"]').click();
  await page.locator('a[href="#tabMap"]').click();
  await page.locator('#p3dExaggeration').fill('2');
  await expect.poll(async () => (await relief()).strength).toBe(2);
  await expect(page.locator('#p3dExaggerationOut')).toHaveText('× 2.0');
  await page.locator('#btnP3dExaggerationReset').click();
  await expect.poll(async () => (await relief()).strength).toBe(1);
  await expect(page.locator('#btnP3dExaggerationReset')).toBeDisabled();
  await expect(page.locator('#p3dExaggerationOffHint')).toBeHidden();
  await page.locator('#p3dTerrain').uncheck();
  await expect.poll(relief).toBe(null);
  await expect(page.locator('#p3dExaggeration')).toBeDisabled();
  await expect(page.locator('#p3dExaggerationOffHint')).toBeVisible();
  await expect.poll(async () => (await globe(page)).points.filter(({ pixel }) => !pixel).length).toBe(0);
  await saved(request, 'globe3d').toEqual({ ...GLOBE3D, pitch: 75, terrain: false });

  // De loin, MapLibre redessine une sphère lisse.
  await page.locator('#p3dTerrain').check();
  await expect.poll(async () => (await relief())?.strength).toBe(1);
  await look(page, PARIS, 5);
  await expect.poll(relief).toBe(null);
  expect(errors).toEqual([]);
});

test('gestes : zoomer ne détourne pas la caméra, pivoter se réaligne, la lecture reste juste', async ({ page }) => {
  await open(page);
  await open3d(page);
  await look(page, PARIS, 4);
  const box = await page.locator('#map').boundingBox();
  const at = [box.x + box.width / 2, box.y + box.height / 2];
  const notice = page.locator('#parcours3dLookNotice');
  const interacting = () => app(page, 'return pkg.getMap().getView().getInteracting();');
  await page.mouse.move(...at);
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(80);
  }
  await expect.poll(async () => (await globe(page)).viewZoom).toBeGreaterThan(4.5);
  await expect.poll(interacting).toBe(false);
  expect((await globe(page)).look).toEqual({ bearing: 0, pitch: 0 });
  await expect(notice).toBeHidden();

  await page.mouse.down({ button: 'right' });
  await page.mouse.move(at[0] + 80, at[1], { steps: 6 });
  await page.mouse.up({ button: 'right' });
  await expect(notice).toBeVisible();
  expect(Math.abs((await globe(page)).bearing)).toBeGreaterThan(5);
  await expect.poll(interacting).toBe(false);

  // OpenLayers ne reconstruit pas ses points pendant un geste : un geste jamais
  // terminé laissait toutes les trouvailles à l'écran pendant la lecture.
  const painted = () => app(page, `
    const layer = pkg.getMap().getAllLayers().find((l) => l.getSource() === window.vectorSource);
    return layer.getRenderer().sourceRevision_;`);
  const revision = () => app(page, 'return window.vectorSource.getRevision();');
  expect(await app(page, 'return pkg.startPausedPreview();')).toBe(true);
  await app(page, 'pkg.seekAnimationToDate(new Date(2026, 0, 2));');
  await expect.poll(() => codes(page)).toHaveLength(2);
  await expect.poll(async () => (await painted()) === (await revision())).toBe(true);

  await page.locator('#btnParcours3dRealign').click();
  await expect(notice).toBeHidden();
  await expect.poll(async () => (await globe(page)).bearing).toBeCloseTo(0, 5);
});

test('« Suit le trajet » : la carte tourne avec le suivi de caméra, puis revient au nord', async ({ page, request }) => {
  // Quatre départements : de vrais trajets, contrairement à la fixture de Paris.
  await open(page);
  await importZones(page);
  await expect(page.locator('#filtersCounter')).toContainText('8 / 8', { timeout: 45_000 });
  await page.goto('about:blank');
  await request.put('/api/settings', {
    data: {
      main_view_3d: true, globe3d: { ...GLOBE3D, orientation: 'follow', smoothness: 'reactive' },
      animation: { camera_follow: true, camera_dynamism: 4, rhythm_mode: 'duration', total_duration_seconds: 10 },
    },
  });
  await open(page);
  await expect.poll(async () => (await globe(page)).active, { timeout: 20_000 }).toBe(true);
  expect(await app(page, 'return pkg.options.animation.cameraFollow;')).toBe(true);
  await page.evaluate(() => {
    window.headings = [];
    window.headingTimer = setInterval(async () => {
      window.headings.push(Math.abs((await import('/static/js/index.js')).getGlobeSnapshot().heading));
    }, 100);
  });
  await page.locator('#btnQuickPreview').click();
  await expect.poll(() => page.evaluate(() => Math.max(...window.headings)), { timeout: 30_000 }).toBeGreaterThan(3);
  await app(page, 'pkg.stopAnimation();');
  await expect.poll(async () => Math.abs((await globe(page)).heading), { timeout: 15_000 }).toBeLessThan(0.1);
});

test('préparation avant l’aperçu : annuler, démarrer maintenant, puis rien à refaire', async ({ page, request }) => {
  await open(page);
  await importZones(page);
  await expect(page.locator('#filtersCounter')).toContainText('8 / 8', { timeout: 45_000 });
  await page.goto('about:blank');
  await request.put('/api/settings', {
    data: { main_view_3d: true, animation: { camera_follow: true, camera_dynamism: 4, rhythm_mode: 'duration', total_duration_seconds: 15 } },
  });
  // Tuiles lentes : la fenêtre reste ouverte le temps de cliquer.
  let delay = 1500;
  await page.route(/tile\.openstreetmap\.org/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, delay));
    await route.fallback();
  });
  const errors = await open(page);
  await expect.poll(async () => (await globe(page)).active, { timeout: 20_000 }).toBe(true);
  await page.locator('#mainTabs a[href="#animation"]').click();
  await expect(page.locator('#parcours3dPreviewSettings')).toBeVisible();
  await expect(page.locator('#p3dPrepare')).toHaveValue('quick');
  await look(page, PARIS, 8);
  await expect.poll(async () => { const s = await globe(page); return s.viewZoom === 8 && s.missing === 0; }, { timeout: 30_000 }).toBe(true);
  const state = () => app(page, 'return pkg.previewPlaybackState();');
  const window3d = page.locator('.parcours-3d-prepare');

  // Annuler : rien ne démarre, la vue n'a pas bougé et le globe y revient.
  await page.locator('#btnQuickPreview').click();
  await expect(window3d).toBeVisible();
  await expect.poll(async () => { const s = await globe(page); return Math.hypot(s.center[0] - s.viewCenter[0], s.center[1] - s.viewCenter[1]); }, { timeout: 20_000 }).toBeGreaterThan(0.1);
  await page.locator('.parcours-3d-prepare-abort').click();
  await expect(window3d).toHaveCount(0);
  await expect.poll(async () => { const s = await globe(page); return Math.hypot(s.center[0] - PARIS[0], s.center[1] - PARIS[1]); }).toBeLessThan(1e-4);
  expect(await state()).toBe('idle');
  expect((await globe(page)).preparation).toMatchObject({ aborted: true });

  // Démarrer maintenant.
  await page.locator('#btnQuickPreview').click();
  await page.locator('.parcours-3d-prepare-skip').click();
  await expect.poll(state).toBe('playing');
  await expect(window3d).toHaveCount(0);
  expect((await globe(page)).preparation).toMatchObject({ skipped: true });
  await app(page, 'pkg.stopAnimation();');
  await expect.poll(state).toBe('idle');

  // Menée à terme, elle lance l'aperçu et n'est pas refaite.
  delay = 0;
  await look(page, PARIS, 8);
  await page.locator('#btnQuickPreview').click();
  await expect.poll(state, { timeout: 60_000 }).toBe('playing');
  const made = (await globe(page)).preparation;
  expect(made).toMatchObject({ skipped: false, aborted: false, timeouts: 0 });
  expect(made.done).toBe(made.poses);
  await app(page, 'pkg.stopAnimation();');
  await expect.poll(state).toBe('idle');
  await look(page, PARIS, 8);
  await page.locator('#btnQuickPreview').click();
  await expect.poll(state).toBe('playing');
  expect((await globe(page)).preparation).toEqual(made);
  await app(page, 'pkg.stopAnimation();');
  expect(errors).toEqual([]);
});

test('sans suivi de caméra, l’aperçu part aussitôt', async ({ page, request }) => {
  // Au rythme par défaut, six jours défilent en 0,1 s : fini avant le relevé.
  await page.goto('about:blank');
  await request.put('/api/settings', { data: { animation: { camera_follow: false, rhythm_mode: 'duration', total_duration_seconds: 15 } } });
  await open(page);
  await open3d(page);
  await page.locator('#btnQuickPreview').click();
  expect((await globe(page)).preparation).toBeNull();
  expect(await app(page, 'return pkg.previewPlaybackState();')).toBe('playing');
  await app(page, 'pkg.stopAnimation();');
});

test('MapLibre absent : la page reste à plat et le dit', async ({ page }) => {
  await page.route('**/static/vendor/maplibre/maplibre-gl.js*', (route) => route.abort());
  const errors = await open(page);
  await toggle(page, true).click();
  await expect(page.locator('.gcm-toast.show')).toContainText('Vue 3D');
  await expect(toggle(page, false)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => app(page, 'return vectorSource.getFeatures().length;')).toBe(6);
  expect(errors).toEqual([]);
});

test('la vidéo part du globe, caméra inclinée, fond de carte et relief compris', async ({ page }) => {
  const dir = path.join(process.env.MYGCFLOW_E2E_RUNTIME, 'video');
  const videos = () => { try { return readdirSync(dir).filter((f) => f.endsWith('.mp4')); } catch { return []; } };
  const known = new Set(videos());
  await open(page);
  await open3d(page);
  // Terre entière, sans ciel au centre : couleur relevée dans l'image envoyée.
  await page.evaluate(() => {
    document.getElementById('vectorMap').click();
    document.querySelector('[data-p3d-preset="panorama"]').click();
  });
  await look(page, PARIS, 6);
  await expect.poll(async () => { const s = await globe(page); return [Math.round(s.pitch), s.shade]; }).toEqual([65, true]);
  await page.locator('a[href="#animation"]').click();
  await page.locator('#animationConfigTab').click();
  await page.locator('#inputDaysPerSecond').fill('12.5');
  await page.locator('#inputExtraEndTime').fill('0');
  await app(page, 'pkg.options.record.fps = 12;');
  await page.locator('#btnQuickExport').click({ force: true });
  await expect(page.locator('#modal_video_ready')).toBeVisible({ timeout: 120_000 });
  const made = videos().filter((f) => !known.has(f));
  expect(made).toHaveLength(1);
  expect(statSync(path.join(dir, made[0])).size).toBeGreaterThan(5_000);
  rmSync(path.join(dir, made[0]));
  expect((await globe(page)).active).toBe(true);
});

test('le sélecteur n\'est pas proposé sur les pages sans globe', async ({ page }) => {
  await page.goto('/evolution', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#btnQuickPreview')).toBeAttached();
  await expect(page.locator('#parcoursViewSwitchToolbar')).toHaveCount(0);
});
