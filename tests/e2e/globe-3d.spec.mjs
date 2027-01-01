// Vue 3D de « Mes Géocaches » (docs/globe-3d.md) : le globe dans la page, avec
// les mêmes filtres, dates, lecture, clics et export qu'à plat.
//
// Préférences globales remises en sortie : `main_view_3d`, `zones_display`,
// le rythme et la fin de vidéo posés par l'export.
import { expect, test } from './base-test.mjs';
import { readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { importGpx } from './gpx-import.mjs';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'my-finds.gpx');
const PARIS = [2.3525, 48.853];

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

// Attend l'enregistrement : il est différé, et suivrait sinon le test suivant.
const saved = (request, key) => expect.poll(async () => (await (await request.get('/api/settings')).json())[key]);

let settings;
test.beforeEach(async ({ page, request }) => {
  const all = await (await request.get('/api/settings')).json();
  settings = { main_view_3d: false, zones_display: false, animation: all.animation, recording: all.recording };
  await request.put('/api/settings', { data: { main_view_3d: false } });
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
  const target = (await globe(page)).points.find((p) => p.code === 'GCE2E004');
  const [x, y] = [box.x + target.pixel[0], box.y + target.pixel[1]];
  // La détection (WebGL) prend un instant après le cadrage : sondée au survol.
  await expect.poll(async () => {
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

test('MapLibre absent : la page reste à plat et le dit', async ({ page }) => {
  await page.route('**/static/vendor/maplibre/maplibre-gl.js*', (route) => route.abort());
  const errors = await open(page);
  await toggle(page, true).click();
  await expect(page.locator('.gcm-toast.show')).toContainText('Vue 3D');
  await expect(toggle(page, false)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => app(page, 'return vectorSource.getFeatures().length;')).toBe(6);
  expect(errors).toEqual([]);
});

test('la vidéo part du globe, fond de carte compris', async ({ page }) => {
  const dir = path.join(process.env.MYGCFLOW_E2E_RUNTIME, 'video');
  const videos = () => { try { return readdirSync(dir).filter((f) => f.endsWith('.mp4')); } catch { return []; } };
  const known = new Set(videos());
  await open(page);
  await open3d(page);
  // Terre entière, sans ciel au centre : couleur relevée dans l'image envoyée.
  await page.evaluate(() => document.getElementById('vectorMap').click());
  await look(page, PARIS, 3);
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
