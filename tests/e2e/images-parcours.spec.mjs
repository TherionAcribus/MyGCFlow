// Onglet Images de la page Parcours (/parcours) : liste propre
// `images.parcours_items`, planing traduit en quanta de la chronologie
// (parcours_images.mjs) — vraies dates du voyage, jalons de trouvailles au
// quantum près.
//
// Fixture my-finds-parcours.gpx (parcours-helpers.mjs) : 5 trouvailles sur
// deux journées, 3 le 12/07/2025 (GCPAR01, 02, 03) et 2 le 13 (GCPAR04, 05).
// Le moteur compte en quanta (dates fictives depuis le 2000-01-01) : un
// saut vise le quantum `q` par `new Date(2000, 0, 1 + q)`.
// Préférences globales, parcours et logs remis à zéro en sortie (AGENTS.md).
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  snapshot,
} from './parcours-helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOGO = path.join(HERE, 'fixtures', 'logo-opaque.png');

async function upload(request) {
  const response = await request.post('/api/images', {
    multipart: { image: { name: 'logo-opaque.png', mimeType: 'image/png', buffer: fs.readFileSync(LOGO) } },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).file;
}

async function setItems(request, items) {
  expect((await request.put('/api/settings', { data: { images: { enabled: true, parcours_items: items } } })).ok())
    .toBeTruthy();
}

async function savedImages(request) {
  return (await (await request.get('/api/settings')).json()).images;
}

const playbackState = (page) => page.evaluate(async () =>
  (await import('/static/js/index.js')).previewPlaybackState());

// Saut au quantum `q` de l'aperçu en pause.
const seekQ = (page, q) => page.evaluate(async (value) =>
  (await import('/static/js/index.js')).seekAnimationToDate(new Date(2000, 0, 1 + value)), q);

const imageAlpha = async (page, id) => (await page.evaluate(async () =>
  (await import('/static/js/index.js')).getImagesSnapshot())).items.find((i) => i.id === id)?.alpha;

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  return (await snapshot(page)).timeline.stopQ.map((q) => Math.ceil(q));
}

test.beforeEach(async ({ request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
  await setItems(request, []);
  await expect.poll(async () => (await savedImages(request)).parcours_items.length).toBe(0);
});

test('jalons de trouvailles : au quantum de la trouvaille, repères sur la barre', async ({ page, request }) => {
  await importFixture(page, request);
  await createWeekend(request);
  const file = await upload(request);
  // De la 2e trouvaille (GCPAR02) à la 4e exclue (GCPAR04, 1re du 13) :
  // deux jalons de la même journée ne font pas une fenêtre vide.
  await setItems(request, [{ id: 'babe0301', file, name: 'Logo', position: { anchor: 'bottom-right', width: 160 },
    schedule: { by: 'find', start_find: 2, end_find: 4, fade: 0 } }]);
  // Chaque page a sa liste : celle de Mes géocaches n'est pas touchée.
  expect((await savedImages(request)).items).toEqual([]);

  const errors = collectErrors(page);
  const stopQ = await openReady(page);
  await expect(page.locator('#mainTabs a[href="#images"]')).toBeVisible();
  const canvas = page.locator('canvas.image-panel');
  // Au repos, le planing est ignoré.
  await expect(canvas).toBeVisible();
  await expect(canvas).not.toHaveCSS('opacity', '0');

  expect(await page.evaluate(async () => (await import('/static/js/index.js')).startPausedPreview())).toBe(true);
  await expect(canvas).toHaveCSS('opacity', '0');
  expect(await seekQ(page, stopQ[1] - 1)).toBe(true);
  await expect(canvas).toHaveCSS('opacity', '0');
  expect(await seekQ(page, stopQ[1])).toBe(true);
  await expect(canvas).toHaveCSS('opacity', '1');
  expect(await imageAlpha(page, 'babe0301')).toBe(1);
  expect(await seekQ(page, stopQ[3] - 1)).toBe(true);
  await expect(canvas).toHaveCSS('opacity', '1');
  expect(await seekQ(page, stopQ[3])).toBe(true);
  await expect(canvas).toHaveCSS('opacity', '0');

  // Repères de la barre de chronologie : sur l'axe en quanta (sans marge
  // sur /parcours, un décalage est un quantum).
  const bar = await page.evaluate(async () => (await import('/static/js/index.js')).getTimelineBarSnapshot());
  expect(bar.rangeOffset).toBe(0);
  expect(bar.marks.filter((m) => m.kind.startsWith('image-')).map((m) => [m.kind, m.offset]))
    .toEqual([['image-in', stopQ[1]], ['image-out', stopQ[3]]]);

  // Onglet : dates des jalons = vraies dates du voyage, pas d'avertissement.
  await page.locator('a[href="#images"]').click();
  await page.locator('#imagesList li [data-action="select"]').click();
  await expect(page.locator('#imageAppearFindDate')).toHaveText('Le 12/07/2025');
  await expect(page.locator('#imageDisappearFindDate')).toHaveText('Le 13/07/2025');
  await expect(page.locator('#imageScheduleWarning')).toBeHidden();

  await page.locator('#btnQuickStop').click();
  await expect.poll(() => playbackState(page)).toBe('idle');
  await expect(canvas).toHaveCSS('opacity', '1');
  expect(errors).toEqual([]);
});

test('dates : vraies journées du voyage, « Jour affiché » et avertissement', async ({ page, request }) => {
  await importFixture(page, request);
  await createWeekend(request);
  const file = await upload(request);
  await setItems(request, [{ id: 'babe0302', file, name: 'Logo', position: { anchor: 'bottom-right', width: 160 },
    schedule: { by: 'date', start: '2025-07-13', fade: 0 } }]);

  const errors = collectErrors(page);
  const stopQ = await openReady(page);
  const canvas = page.locator('canvas.image-panel');
  expect(await page.evaluate(async () => (await import('/static/js/index.js')).startPausedPreview())).toBe(true);
  await expect(canvas).toHaveCSS('opacity', '0');
  // Dernière étape du 12 : toujours masquée ; première du 13 : visible.
  expect(await seekQ(page, stopQ[2])).toBe(true);
  await expect(canvas).toHaveCSS('opacity', '0');
  expect(await seekQ(page, stopQ[3])).toBe(true);
  await expect(canvas).toHaveCSS('opacity', '1');

  await page.locator('a[href="#images"]').click();
  await page.locator('#imagesList li [data-action="select"]').click();
  await expect(page.locator('#imageScheduleWarning')).toBeHidden();

  // « Jour affiché » en pause au 12 : la vraie date, pas l'an 2000.
  expect(await seekQ(page, stopQ[1])).toBe(true);
  await page.locator('#btnImageAppearFromPreview').click();
  await expect.poll(async () => (await savedImages(request)).parcours_items[0].schedule.start).toBe('2025-07-12');
  await expect(page.locator('#inputImageAppearDate')).toHaveValue('2025-07-12');
  // Planing vu dès la saisie (pause) : la 2e étape du 12 est dedans.
  await expect(canvas).toHaveCSS('opacity', '1');

  // Après le voyage : avertissement daté de la dernière journée.
  await page.locator('#inputImageAppearDate').fill('2025-08-01');
  await page.locator('#inputImageAppearDate').dispatchEvent('change');
  await expect(page.locator('#imageScheduleWarning')).toBeVisible();
  await expect(page.locator('#imageScheduleWarning')).toContainText('13/07/2025');
  // Écriture différée : partie après le nettoyage, elle remettrait l'image
  // dans les réglages du spec suivant (place réservée, même invisible).
  await expect.poll(async () => (await savedImages(request)).parcours_items[0].schedule.start).toBe('2025-08-01');

  await page.locator('#btnQuickStop').click();
  await expect.poll(() => playbackState(page)).toBe('idle');
  expect(errors).toEqual([]);
});
