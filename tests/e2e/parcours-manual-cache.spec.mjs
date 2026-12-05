// Page Parcours : géocache trouvée mais absente de la liste, ajoutée à la
// main (docs/parcours.md, « Géocache ajoutée à la main ») — par le clic
// droit sur la carte ou par « Ajouter une géocache » de la liste (position
// saisie, pointée ou reprise de la base locale par le code GC). Fixture et
// nettoyage : parcours-helpers.mjs — journée 1 : GCPAR03, GCPAR01, GCPAR02 ;
// journée 2 : GCPAR04, GCPAR05.
import { expect, test } from './base-test.mjs';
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

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  await createWeekend(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

// Deux clics rapprochés au même pixel feraient un double-clic (zoom) :
// coupé, comme dans parcours-map-actions.spec.mjs. Un cran de zoom arrière
// éloigne les étapes des cartouches posés en bord de carte.
async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    const map = app.getMap();
    map.getInteractions().forEach((i) => {
      if (i instanceof ol.interaction.DoubleClickZoom) i.setActive(false);
    });
    const view = map.getView();
    await new Promise((resolve) => {
      map.once('moveend', resolve);
      view.setZoom(view.getZoom() - 1);
    });
    map.renderSync();
  });
}

async function adjusted(page, revision) {
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  return snapshot(page);
}

async function stopPoint(page, key) {
  const pixel = (await snapshot(page)).stopPixels[key];
  const box = await page.locator('.ol-viewport').boundingBox();
  return { x: box.x + pixel[0], y: box.y + pixel[1] };
}

test('clic droit : ajouter une géocache ici, comptée comme une trouvaille, supprimer puis annuler', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  expect(state.stopCount).toBe(5);

  // Un coin de carte vide (les étapes de la fixture sont groupées au centre).
  const box = await page.locator('.ol-viewport').boundingBox();
  const spot = { x: box.x + box.width * 0.2, y: box.y + box.height * 0.75 };
  await page.mouse.click(spot.x, spot.y, { button: 'right' });
  const menu = page.locator('#gcPopup.is-visible .parcours-bubble-menu');
  await expect(menu).toBeVisible();
  await menu.locator('.parcours-bubble-add-cache').click();
  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  await expect(form.locator('#parcoursPlaceKind')).toHaveValue('cache');
  await expect(form.locator('#parcoursPlaceCodeRow')).toBeVisible();
  await expect(form.locator('#parcoursPlaceCacheTypeRow')).toBeVisible();
  await expect(form.locator('#parcoursPlaceCategoryRow')).toBeHidden();
  await expect(form.locator('#parcoursPlaceRoleRow')).toBeHidden();
  await expect(form.locator('#parcoursPlaceCoords')).not.toHaveValue('');
  expect((await snapshot(page)).layer.draft).toBe(1);

  // Code inconnu de la base locale : à compléter à la main.
  await form.locator('#parcoursPlaceCode').fill('gcman01');
  await form.locator('#parcoursPlaceCode').press('Enter');
  await expect(form.locator('#parcoursPlaceCode')).toHaveValue('GCMAN01');
  await expect(form.locator('#parcoursPlaceLookup')).toContainText('Inconnue');
  await form.locator('#parcoursPlaceName').fill('La cache oubliée');
  await form.locator('#parcoursPlaceCacheType').selectOption('Multi-cache');
  await form.locator('#parcoursPlaceDay').selectOption('2025-07-13');
  await form.locator('#parcoursPlaceTime').fill('15:00');
  await page.locator('#btnParcoursPlaceSave').click();
  state = await adjusted(page, state.adjustmentRevision);
  await expect(form).toBeHidden();

  const place = state.places.find((p) => p.kind === 'cache');
  expect(place).toMatchObject({ code: 'GCMAN01', cacheType: 'Multi-cache', name: 'La cache oubliée',
    date: '2025-07-13', time: '15:00' });
  const key = `place:${place.id}`;
  expect(state.stopCount).toBe(6);
  expect(state.manualCaches).toEqual([expect.objectContaining({
    key, date: '2025-07-13', code: 'GCMAN01', type: 'Multi-cache' })]);
  expect(state.manualCaches[0].index).toBeGreaterThan(0);
  const day2 = state.days.find((d) => d.date === '2025-07-13');
  expect(day2.keys).toContain(key);
  expect(day2.times[day2.keys.indexOf(key)]).toBe('15:00');
  // Dans la liste : numérotée comme une trouvaille, signalée « ajoutée à la main ».
  const row = page.locator(`#parcoursStops .parcours-stop[data-stop-key="${key}"]`);
  await expect(row).toContainText('La cache oubliée');
  await expect(row).toContainText('ajoutée à la main');
  await expect(row.locator('.parcours-stop-index')).toHaveText(/^\d+$/);

  // Sa bulle : « Supprimer » (avec confirmation) plutôt qu'« Exclure ».
  const at = await stopPoint(page, key);
  await page.mouse.click(at.x, at.y);
  const bubble = page.locator(`#gcPopup.is-visible .parcours-bubble[data-stop-key="${key}"]`);
  await expect(bubble).toBeVisible();
  await expect(bubble.locator('.parcours-bubble-exclude')).toHaveCount(0);
  await bubble.locator('.parcours-bubble-delete').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).stopCount).toBe(5);
  state = await snapshot(page);
  expect(state.places.filter((p) => p.kind === 'cache')).toEqual([]);

  // Annuler la recrée, code et type compris.
  await page.locator('#btnParcoursUndo').click();
  await expect.poll(async () => (await snapshot(page)).stopCount).toBe(6);
  state = await snapshot(page);
  expect(state.places.find((p) => p.kind === 'cache')).toMatchObject({ code: 'GCMAN01', cacheType: 'Multi-cache' });
  expect(errors).toEqual([]);
});

test('depuis la liste : position exigée, reprise de la base locale par le code, ou saisie', async ({ page }) => {
  const errors = collectErrors(page);
  // Une cache connue de la base locale, trouvée hors de la plage.
  await page.route('**/api/parcours/cache-lookup*', async (route) => {
    if (!route.request().url().includes('GCLOOK1')) return route.fallback();
    return route.fulfill({ json: { success: true, cache: {
      code: 'GCLOOK1', known: true, name: 'Trouvée ailleurs', type: 'Wherigo Cache',
      lat: 45.8800, lon: 6.1400, foundOn: '2025-06-30' } } });
  });
  await openReady(page);
  let state = await snapshot(page);

  await page.locator('#btnParcoursAddCache').click();
  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  await expect(form.locator('#parcoursPlaceKind')).toHaveValue('cache');
  await expect(form.locator('#parcoursPlaceCoords')).toHaveValue('');
  expect((await snapshot(page)).placeDraft).toBeNull();

  // Sans position : rien n'est créé, le champ est signalé.
  await form.locator('#parcoursPlaceName').fill('Sans position');
  await page.locator('#btnParcoursPlaceSave').click();
  await expect(form.locator('#parcoursPlaceCoords')).toHaveClass(/is-invalid/);
  await expect(form).toBeVisible();

  // Une cache déjà dans le parcours est signalée (base locale réelle).
  await form.locator('#parcoursPlaceName').fill('');
  await form.locator('#parcoursPlaceCode').fill('GCPAR01');
  await form.locator('#parcoursPlaceCode').press('Enter');
  await expect(form.locator('#parcoursPlaceLookup')).toContainText('Déjà dans le parcours');

  // Code connu : nom, type et position remplis.
  await form.locator('#parcoursPlaceName').fill('');
  await form.locator('#parcoursPlaceCoords').fill('');
  await form.locator('#parcoursPlaceCoords').press('Enter');
  await form.locator('#parcoursPlaceCode').fill('GCLOOK1');
  await form.locator('#parcoursPlaceCode').press('Enter');
  await expect(form.locator('#parcoursPlaceName')).toHaveValue('Trouvée ailleurs');
  await expect(form.locator('#parcoursPlaceCacheType')).toHaveValue('Wherigo Cache');
  await expect(form.locator('#parcoursPlaceCoords')).toHaveValue('45.88000, 6.14000');
  await expect(form.locator('#parcoursPlaceLookup')).toContainText('Connue de vos données');
  await page.locator('#btnParcoursPlaceSave').click();
  state = await adjusted(page, state.adjustmentRevision);
  const looked = state.places.find((p) => p.code === 'GCLOOK1');
  expect(looked).toMatchObject({ kind: 'cache', cacheType: 'Wherigo Cache', lat: 45.88, lon: 6.14 });
  expect(state.stopCount).toBe(6);

  // Coordonnées saisies au format geocaching.com.
  await page.locator('#btnParcoursAddCache').click();
  await expect(form).toBeVisible();
  await form.locator('#parcoursPlaceName').fill('Saisie à la main');
  await form.locator('#parcoursPlaceCoords').fill('N 45° 53.400 E 006° 07.800');
  await form.locator('#parcoursPlaceCoords').press('Enter');
  await expect.poll(async () => (await snapshot(page)).placeDraft).not.toBeNull();
  await page.locator('#btnParcoursPlaceSave').click();
  state = await adjusted(page, state.adjustmentRevision);
  const typed = state.places.find((p) => p.name === 'Saisie à la main');
  expect(typed.kind).toBe('cache');
  expect(typed.lat).toBeCloseTo(45.89, 5);
  expect(typed.lon).toBeCloseTo(6.13, 5);
  expect(typed.cacheType).toBe('Traditional Cache');
  expect(state.stopCount).toBe(7);

  // Panneau de l'étape : code et type modifiables.
  const key = `place:${typed.id}`;
  await page.locator(`#parcoursStops .parcours-stop[data-stop-key="${key}"] .parcours-stop-text`).click();
  const panel = page.locator(`#parcoursStops [data-edit-key="${key}"]`);
  await expect(panel.locator('.parcours-edit-exclude')).toHaveCount(0);
  await panel.locator('.parcours-edit-cache-type').selectOption('Unknown Cache');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === typed.id).cacheType).toBe('Unknown Cache');
  expect(state.manualCaches.find((m) => m.key === key).type).toBe('Unknown Cache');
  expect(errors).toEqual([]);
});
