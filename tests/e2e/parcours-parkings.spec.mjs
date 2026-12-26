// Page Parcours, ergonomie des parkings : badge des étapes qui en citent un,
// formulaire en mode parking, entrée du clic droit et propositions sur la
// carte. Les waypoints parking sont injectés dans les entrées du parcours —
// à ~250 m de GCPAR01, cités par deux caches : la fusion à 40 m n'en fait
// qu'un.
import { expect, test } from './base-test.mjs';
import {
  cleanUp,
  clearLogs,
  clickAdd,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  showStopsView,
  snapshot,
} from './parcours-helpers.mjs';

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  await createWeekend(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

async function routeParkingInputs(page) {
  await page.route('**/api/parcours/*/inputs', async (route) => {
    const body = await (await route.fetch()).json();
    body.parkings = [
      { code: 'GCPAR01', name: 'Parking du lac', lat: 45.8990, lon: 6.1180 },
      { code: 'GCPAR02', name: 'Parking du lac', lat: 45.8991, lon: 6.1181 },
    ];
    await route.fulfill({ json: body });
  });
}

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  return snapshot(page);
}

// Attend la reconstruction qui suit un ajustement enregistré.
async function adjusted(page, revision) {
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  return snapshot(page);
}

async function openWithParkings(page) {
  await routeParkingInputs(page);
  return openReady(page);
}

test('badge sur les étapes et accès au bloc des parkings de la journée', async ({ page }) => {
  const errors = collectErrors(page);
  await openWithParkings(page);
  await showStopsView(page);

  const parkings = page.locator('.parcours-day-parkings');
  await expect(parkings).toHaveCount(1);
  await expect(parkings).toBeVisible();
  await expect(parkings).toContainText('Parking du lac');
  await expect(parkings).not.toHaveAttribute('open', '');

  const row = page.locator('.parcours-stop[data-stop-key="GCPAR01"]');
  await expect(row.locator('.parcours-stop-parking-cite')).toContainText('parking indiqué');
  await row.hover();
  await row.locator('.parcours-stop-parkings').click();
  await expect(parkings).toHaveAttribute('open', '');
  expect(errors).toEqual([]);
});

test('bouton « Parking » : catégorie choisie, puce de proposition puis création du lieu', async ({ page }) => {
  const errors = collectErrors(page);
  await openWithParkings(page);
  await showStopsView(page);

  await clickAdd(page, '#btnParcoursAddParking');
  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  await expect(form.locator('#parcoursPlaceCategory')).toHaveValue('parking');
  await expect(form.locator('#parcoursPlaceParkingRow')).toBeVisible();
  const chip = form.locator('.parcours-place-parking', { hasText: 'Parking du lac' });
  await expect(chip).toHaveCount(1);
  await chip.click();
  await expect(form.locator('#parcoursPlaceCoords')).not.toHaveValue('');
  await expect(form.locator('#parcoursPlaceName')).toHaveValue('Parking du lac');

  const revision = (await snapshot(page)).adjustmentRevision;
  await form.locator('#btnParcoursPlaceSave').click();
  const state = await adjusted(page, revision);
  expect(state.places).toEqual([expect.objectContaining({
    kind: 'place', name: 'Parking du lac', category: 'parking', date: '2025-07-12',
  })]);
  expect(state.parkings).toEqual({});
  await expect(page.locator('.parcours-day-parkings')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('clic droit : « Poser un parking ici » ouvre le formulaire en mode parking', async ({ page }) => {
  const errors = collectErrors(page);
  await openWithParkings(page);
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });

  const menu = page.locator('#gcPopup.is-visible .parcours-bubble-menu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('button[class*="parcours-bubble-add-"]').first()).toHaveClass(/parcours-bubble-add-parking/);
  await menu.locator('.parcours-bubble-add-parking').click();

  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  await expect(form.locator('#parcoursPlaceKind')).toHaveValue('place');
  await expect(form.locator('#parcoursPlaceCategory')).toHaveValue('parking');
  await expect(form.locator('#parcoursPlaceCoords')).not.toHaveValue('');
  expect(errors).toEqual([]);
});

test('carte : une proposition fusionnée, sa bulle crée le parking et le marqueur disparaît', async ({ page }) => {
  const errors = collectErrors(page);
  let state = await openWithParkings(page);
  expect(state.layer.parkingSuggestions).toBe(1);
  expect(state.parkingPixels).toHaveLength(1);
  expect(state.parkingPixels[0].name).toBe('Parking du lac');

  const box = await page.locator('.ol-viewport').boundingBox();
  const [px, py] = state.parkingPixels[0].px;
  await page.mouse.click(box.x + px, box.y + py);
  const bubble = page.locator('#gcPopup.is-visible .parcours-bubble-parking');
  await expect(bubble).toBeVisible();
  await expect(bubble).toContainText('Indiqué par');
  const use = bubble.locator('.parcours-parking-use');
  await expect(use).toHaveCount(1);
  await expect(use).toContainText('Utiliser ce parking');

  await use.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places).toEqual([expect.objectContaining({
    kind: 'place', name: 'Parking du lac', category: 'parking', date: '2025-07-12',
  })]);
  expect(state.layer.parkingSuggestions).toBe(0);
  expect(state.parkings).toEqual({});
  expect(errors).toEqual([]);
});
