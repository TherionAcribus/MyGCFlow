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

// « Parking » de la bulle d'une cache (clic droit sur son point) : le lieu
// parking est créé en boucle avec elle seule (aller juste avant, retour
// juste après), puis armé — il n'y a plus qu'à le glisser.
async function stopPoint(page, key) {
  const pixel = (await snapshot(page)).stopPixels[key];
  const box = await page.locator('.ol-viewport').boundingBox();
  return { x: box.x + pixel[0], y: box.y + pixel[1] };
}

async function stopBubble(page, key, options = {}) {
  const { x, y } = await stopPoint(page, key);
  await page.mouse.click(x, y, options);
  const bubble = page.locator(`#gcPopup.is-visible .parcours-bubble[data-stop-key="${key}"]`);
  await expect(bubble).toBeVisible();
  return bubble;
}

const groundM = (a, b) => {
  const rad = Math.PI / 180;
  const dx = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const dy = (b.lat - a.lat) * rad;
  return Math.hypot(dx, dy) * 6371000;
};

test('bulle d’une cache : « Parking » pose un parking à côté, en boucle, prêt à glisser', async ({ page }) => {
  const errors = collectErrors(page);
  let state = await openReady(page);
  const cache = { lat: 45.899, lon: 6.115 }; // GCPAR03, aucun parking dans sa fiche

  const bubble = await stopBubble(page, 'GCPAR03', { button: 'right' });
  const add = bubble.locator('.parcours-bubble-cache-parking');
  await expect(add).toBeVisible();
  await add.click();
  await expect(page.locator('#gcPopup')).toBeHidden();
  state = await adjusted(page, state.adjustmentRevision);

  const place = state.places.find((p) => p.category === 'parking');
  expect(place).toEqual(expect.objectContaining({ kind: 'place', name: 'Parking', date: '2025-07-12' }));
  expect(place.loop).toEqual({ keys: ['GCPAR03'], back: true, mode: 'walk' });
  // À côté de la cache, assez loin pour que le retour existe.
  const apart = groundM(cache, place);
  expect(apart).toBeGreaterThan(60);
  expect(apart).toBeLessThanOrEqual(151);
  // Aller avant la cache, retour juste après.
  const placeKey = `place:${place.id}`;
  const keys = state.days[0].keys;
  expect(keys.slice(keys.indexOf(placeKey), keys.indexOf(placeKey) + 3))
    .toEqual([placeKey, 'GCPAR03', `${placeKey}:back`]);
  // Armé comme par « Déplacer » : un glisser le pose à sa vraie place,
  // la boucle reste.
  await expect.poll(async () => (await snapshot(page)).armedMove?.key).toBe(placeKey);
  // Vue trop éloignée : la carte zoome (300 ms) — repère immobile d'abord.
  let last = null;
  await expect.poll(async () => {
    const now = JSON.stringify((await snapshot(page)).stopPixels[placeKey]);
    const still = now === last;
    last = now;
    return still;
  }, { intervals: [150] }).toBe(true);
  const start = await stopPoint(page, placeKey);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 30, start.y - 20, { steps: 4 });
  await page.mouse.move(start.x + 60, start.y - 40, { steps: 4 });
  await page.mouse.up();
  state = await adjusted(page, state.adjustmentRevision);
  const moved = state.places.find((p) => p.id === place.id);
  expect(moved.lon).toBeGreaterThan(place.lon);
  expect(moved.lat).toBeGreaterThan(place.lat);
  expect(moved.loop).toEqual(place.loop);

  // La cache a son parking : plus de bouton dans sa bulle.
  const again = await stopBubble(page, 'GCPAR03');
  await expect(again.locator('.parcours-bubble-cache-parking')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Deux Annuler : le glisser, puis la création.
  await page.keyboard.press('Control+z');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === place.id)).toMatchObject({ lat: place.lat, lon: place.lon });
  await page.keyboard.press('Control+z');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.filter((p) => p.category === 'parking')).toEqual([]);
  expect(errors).toEqual([]);
});

test('bulle d’une cache : « Parking » prend le parking indiqué par sa fiche', async ({ page }) => {
  const errors = collectErrors(page);
  let state = await openWithParkings(page);

  const bubble = await stopBubble(page, 'GCPAR01', { button: 'right' });
  await bubble.locator('.parcours-bubble-cache-parking').click();
  state = await adjusted(page, state.adjustmentRevision);

  const place = state.places.find((p) => p.category === 'parking');
  expect(place).toEqual(expect.objectContaining({ name: 'Parking du lac', lat: 45.899, lon: 6.118 }));
  expect(place.loop).toEqual({ keys: ['GCPAR01'], back: true, mode: 'walk' });
  await expect.poll(async () => (await snapshot(page)).armedMove?.key).toBe(`place:${place.id}`);
  expect(errors).toEqual([]);
});
