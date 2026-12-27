// Page Parcours : inversion de l'ordre — journée entière, boucle déclarée
// traversée par ce geste, sélection multiple contiguë ou non, et involution
// visible de la double inversion (docs/parcours.md). Fixture et nettoyage :
// parcours-helpers.mjs.
import { expect, test } from './base-test.mjs';
import {
  cleanUp,
  clearLogs,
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

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  return snapshot(page);
}

async function adjusted(page, revision) {
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  return snapshot(page);
}

const row = (page, key) => page.locator(`.parcours-stop[data-stop-key="${key}"]`);
const text = (page, key) => row(page, key).locator('.parcours-stop-text');
const bulk = (page) => page.locator('#parcoursStopsBulk');
const dayReverse = (page, date) => page.locator(`.parcours-day[data-date="${date}"] .parcours-day-reverse`);

async function clickAndAdjust(page, locator, state) {
  const revision = state.adjustmentRevision;
  await locator.click();
  return adjusted(page, revision);
}

test('inversion d’une journée : ordre retourné, ordre manuel posé, un Annuler restaure', async ({ page }) => {
  const errors = collectErrors(page);
  let state = await openReady(page);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect(state.days[0].manual).toBe(false);
  const reverse = dayReverse(page, '2025-07-12');
  await expect(reverse).toBeVisible();
  await expect(reverse).toBeEnabled();
  await expect(reverse).toHaveAttribute('aria-label', 'Inverser l’ordre de la journée');

  const undoBefore = state.undoDepth;
  state = await clickAndAdjust(page, reverse, state);
  expect(state.days[0].keys).toEqual(['GCPAR02', 'GCPAR01', 'GCPAR03']);
  expect(state.days[0].manual).toBe(true);
  expect(state.undoDepth).toBe(undoBefore + 1);
  await expect(page.locator('.parcours-day[data-date="2025-07-12"] .parcours-day-manual')).toHaveText('ordre manuel');

  // Un seul Annuler restaure l'état automatique d'avant le geste.
  await page.locator('#btnParcoursUndo').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect(state.days[0].manual).toBe(false);
  expect(state.undoDepth).toBe(undoBefore);
  expect(errors).toEqual([]);
});

test('inversions grisées pendant la lecture', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await text(page, 'GCPAR03').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR01').click({ modifiers: ['Control'] });
  const bulkReverse = bulk(page).locator('.parcours-bulk-reverse');
  const reverse = dayReverse(page, '2025-07-12');
  await expect(bulkReverse).toBeEnabled();
  await expect(reverse).toBeEnabled();

  await page.locator('.parcours-day[data-date="2025-07-12"] .parcours-day-play').click();
  await expect.poll(async () => (await snapshot(page)).playbackState).toBe('playing');
  await expect(reverse).toBeDisabled();
  await expect(bulkReverse).toBeDisabled();
  expect(errors).toEqual([]);
});

test('double inversion d’une journée : retour visible à l’identique', async ({ page }) => {
  const errors = collectErrors(page);
  let state = await openReady(page);
  const initial = state.days[0].keys;
  state = await clickAndAdjust(page, dayReverse(page, '2025-07-12'), state);
  expect(state.days[0].keys).toEqual(['GCPAR02', 'GCPAR01', 'GCPAR03']);
  state = await clickAndAdjust(page, dayReverse(page, '2025-07-12'), state);
  expect(state.days[0].keys).toEqual(initial);
  // Effet de bord documenté : même revenue à l'ordre initial, la journée
  // reste figée en ordre manuel tant que « Ordre automatique » n'est pas utilisé.
  expect(state.days[0].manual).toBe(true);
  expect(errors).toEqual([]);
});

// Boucle explicite GCPAR01 + GCPAR02 sur la proposition fusionnée, même
// patron que parcours-loops-ui.spec.mjs.
async function routeParkingInputs(page) {
  await page.route('**/api/parcours/*/inputs', async (route) => {
    const body = await (await route.fetch()).json();
    body.parkings = [
      { code: 'GCPAR01', name: 'Parking du grand bois', lat: 45.8990, lon: 6.1180 },
      { code: 'GCPAR02', name: 'Parking du grand bois', lat: 45.8991, lon: 6.1181 },
    ];
    await route.fulfill({ json: body });
  });
}

async function createExplicitLoop(page) {
  await routeParkingInputs(page);
  let state = await openReady(page);
  await showStopsView(page);
  await text(page, 'GCPAR01').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await text(page, 'GCPAR02').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await bulk(page).locator('.parcours-bulk-loop').click();
  await expect(page.locator('#parcoursLoopModal')).toBeVisible();
  const revision = state.adjustmentRevision;
  await page.locator('#btnParcoursLoopSave').click();
  state = await adjusted(page, revision);
  const place = state.places.find((p) => p.category === 'parking');
  return { state, place, placeKey: `place:${place.id}` };
}

test('inversion d’une journée avec boucle : membres inversés, bloc et rôle du parking intacts', async ({ page }) => {
  const errors = collectErrors(page);
  const { state, place, placeKey } = await createExplicitLoop(page);
  const back = `${placeKey}:back`;
  expect(state.days[0].keys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02', back]);
  expect(place.loop.keys).toEqual(['GCPAR01', 'GCPAR02']);
  // La sélection qui a créé la boucle n'a rien à voir avec le geste de journée.
  await bulk(page).locator('.parcours-bulk-clear').click();
  await expect(bulk(page)).toBeHidden();

  const next = await clickAndAdjust(page, dayReverse(page, '2025-07-12'), state);
  expect(next.days[0].keys).toEqual([placeKey, 'GCPAR02', 'GCPAR01', back, 'GCPAR03']);
  // L'association n'est pas réécrite : la reconstruction ordonne ses membres
  // selon leurs rangs, puis reforme le bloc sous le parking.
  expect(next.places.find((p) => p.id === place.id).loop.keys).toEqual(['GCPAR01', 'GCPAR02']);
  await expect(row(page, placeKey)).toHaveClass(/is-loop-head/);
  await expect.poll(async () => page.locator('.is-loop-member').evaluateAll(
    (nodes) => nodes.map((node) => node.dataset.stopKey),
  )).toEqual(['GCPAR02', 'GCPAR01']);
  expect(errors).toEqual([]);
});

test('inversion de sélection contiguë sur deux journées : fragments inversés en un seul Annuler', async ({ page }) => {
  const errors = collectErrors(page);
  let state = await openReady(page);
  await text(page, 'GCPAR03').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR01').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR04').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR05').click({ modifiers: ['Control'] });
  const reverse = bulk(page).locator('.parcours-bulk-reverse');
  await expect(reverse).toBeEnabled();

  const undoBefore = state.undoDepth;
  state = await clickAndAdjust(page, reverse, state);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR03', 'GCPAR02']);
  expect(state.days[1].keys).toEqual(['GCPAR05', 'GCPAR04']);
  expect(state.undoDepth).toBe(undoBefore + 1);

  // Toutes les journées touchées forment une seule entrée d'historique.
  await page.locator('#btnParcoursUndo').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect(state.days[1].keys).toEqual(['GCPAR04', 'GCPAR05']);
  expect(state.undoDepth).toBe(undoBefore);
  expect(errors).toEqual([]);
});

test('inversion de sélection non contiguë : les étapes intercalées et les fragments isolés ne bougent pas', async ({ page }) => {
  const errors = collectErrors(page);
  let state = await openReady(page);
  const reverse = bulk(page).locator('.parcours-bulk-reverse');

  // Une étape par journée : le bouton reste inactif, il faut au moins deux
  // étapes dans une même journée.
  await text(page, 'GCPAR03').click({ modifiers: ['Control'] });
  await expect(reverse).toBeDisabled();
  await text(page, 'GCPAR04').click({ modifiers: ['Control'] });
  await expect(reverse).toBeDisabled();

  // GCPAR03 et GCPAR02 encadrent GCPAR01 sans être contiguës ; GCPAR04,
  // seule de sa journée, est ignorée silencieusement.
  await text(page, 'GCPAR02').click({ modifiers: ['Control'] });
  await expect(reverse).toBeEnabled();
  state = await clickAndAdjust(page, reverse, state);
  expect(state.days[0].keys).toEqual(['GCPAR02', 'GCPAR01', 'GCPAR03']);
  expect(state.days[1].keys).toEqual(['GCPAR04', 'GCPAR05']);
  expect(errors).toEqual([]);
});
