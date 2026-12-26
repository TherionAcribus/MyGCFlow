// Page Parcours, boucles explicites de parkings (lot « boucles parking ») :
// association d'étapes à un parking depuis la barre de sélection ou le
// panneau d'une étape — la boucle { keys, back, mode } est écrite sur le
// lieu, la reconstruction ordonne le bloc [parking, …membres], ferme la
// boucle après la dernière cache et mode les trajets intérieurs.
//
// Fixture parcours-helpers.mjs — journée 1 (2025-07-12) : GCPAR03 (45.899,
// 6.115), GCPAR01 (45.901, 6.121), GCPAR02 (45.905, 6.130), ordre des logs
// retenu. Le parking injecté « Parking du lac » (45.899, 6.118) est cité
// par GCPAR01 et GCPAR02 — fusionné en une proposition.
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

const row = (page, key) => page.locator(`.parcours-stop[data-stop-key="${key}"]`);
const text = (page, key) => row(page, key).locator('.parcours-stop-text');
const bulk = (page) => page.locator('#parcoursStopsBulk');
const modal = (page) => page.locator('#parcoursLoopModal');

test('création multi-caches : la boucle ordonne le bloc et ferme après la dernière membre', async ({ page }) => {
  const errors = collectErrors(page);
  await routeParkingInputs(page);
  let state = await openReady(page);
  await showStopsView(page);

  // GCPAR01 + GCPAR02 sélectionnées, « Parking » de la barre d'actions.
  await text(page, 'GCPAR01').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await text(page, 'GCPAR02').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  const loopButton = bulk(page).locator('.parcours-bulk-loop');
  await expect(loopButton).toBeEnabled();
  await loopButton.click();

  // Le panneau : titre, la proposition fusionnée présélectionnée.
  await expect(modal(page)).toBeVisible();
  await expect(modal(page).locator('#parcoursLoopTitleText')).toHaveText('Parking pour 2 caches');
  const suggestion = modal(page).locator('input[name="parcoursLoopChoice"][value="suggest:0"]');
  await expect(suggestion).toBeChecked();
  await expect(modal(page).locator('#parcoursLoopChoices')).toContainText('Parking du lac');
  await expect(modal(page).locator('#parcoursLoopChoices')).toContainText('indiqué par 2 caches');
  await expect(modal(page).locator('#parcoursLoopBack')).toBeChecked();
  await expect(modal(page).locator('#btnParcoursLoopRemove')).toBeHidden();

  const revision = state.adjustmentRevision;
  await modal(page).locator('#btnParcoursLoopSave').click();
  state = await adjusted(page, revision);
  await expect(modal(page)).toBeHidden();

  // Le lieu est créé avec la boucle, clés dans l'ordre du parcours.
  const place = state.places.find((p) => p.category === 'parking');
  expect(place).toEqual(expect.objectContaining({ kind: 'place', name: 'Parking du lac', date: '2025-07-12' }));
  expect(place.loop).toEqual({ keys: ['GCPAR01', 'GCPAR02'], back: true, mode: 'walk' });

  // Le bloc [parking, GCPAR01, GCPAR02, retour] est contigu, parking en
  // tête — à la place du premier membre, après GCPAR03 qui le précédait
  // déjà dans l'ordre des logs.
  const keys = state.days[0].keys;
  const placeKey = `place:${place.id}`;
  expect(keys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02', `${placeKey}:back`]);
  // Trajets intérieurs à pied (mode de la boucle), malgré la distance.
  const modes = state.days[0].legModes;
  expect(modes[keys.indexOf(placeKey) - 1 + 1]).toBe('walk'); // parking → GCPAR01
  expect(modes[keys.indexOf('GCPAR01')]).toBe('walk');         // GCPAR01 → GCPAR02
  expect(errors).toEqual([]);
});

test('cache seule : nouveau parking saisi à la main, retour malgré la cache suivante proche, sortie en voiture', async ({ page }) => {
  const errors = collectErrors(page);
  let state = await openReady(page);
  await showStopsView(page);

  // Panneau d'ajustement de GCPAR01, « Associer à un parking… ».
  await text(page, 'GCPAR01').click();
  const edit = page.locator('[data-edit-key="GCPAR01"]');
  await expect(edit).toBeVisible();
  await edit.locator('.parcours-edit-loop').click();
  await expect(modal(page)).toBeVisible();
  await expect(modal(page).locator('#parcoursLoopTitleText')).toHaveText('Parking pour 1 cache');

  // « Nouveau parking » : nom et coordonnées saisis — à ~135 m de GCPAR02,
  // qui suit la boucle : sans la règle de la voiture stationnée, le trajet
  // de sortie serait à pied.
  await modal(page).locator('input[name="parcoursLoopChoice"][value="new"]').check();
  await expect(modal(page).locator('#parcoursLoopNewFields')).toBeVisible();
  await modal(page).locator('#parcoursLoopName').fill('Parking du belvédère');
  await modal(page).locator('#parcoursLoopCoords').fill('45.9060, 6.1310');

  const revision = state.adjustmentRevision;
  await modal(page).locator('#btnParcoursLoopSave').click();
  state = await adjusted(page, revision);

  const place = state.places.find((p) => p.category === 'parking');
  expect(place.name).toBe('Parking du belvédère');
  expect(place.loop).toEqual({ keys: ['GCPAR01'], back: true, mode: 'walk' });
  const placeKey = `place:${place.id}`;
  const keys = state.days[0].keys;
  // Le retour est inséré après GCPAR01, alors que GCPAR02 (la cache
  // suivante) est proche du parking — la fermeture explicite ne dépend pas
  // des modes des trajets.
  expect(keys).toEqual(['GCPAR03', placeKey, 'GCPAR01', `${placeKey}:back`, 'GCPAR02']);
  // Le trajet quittant le retour est en voiture alors que GCPAR02 est à
  // ~135 m : la voiture est stationnée au parking.
  const modes = state.days[0].legModes;
  expect(modes[keys.indexOf(`${placeKey}:back`)]).toBe('car');
  // Les trajets intérieurs, eux, sont à pied (mode de la boucle).
  expect(modes[keys.indexOf(placeKey)]).toBe('walk');
  expect(errors).toEqual([]);
});

test('« retour à la voiture » décoché : aucun retour inséré, le bloc tient', async ({ page }) => {
  const errors = collectErrors(page);
  await routeParkingInputs(page);
  let state = await openReady(page);
  await showStopsView(page);

  await text(page, 'GCPAR01').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await text(page, 'GCPAR02').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await bulk(page).locator('.parcours-bulk-loop').click();
  await expect(modal(page)).toBeVisible();
  await modal(page).locator('#parcoursLoopBack').uncheck();

  const revision = state.adjustmentRevision;
  await modal(page).locator('#btnParcoursLoopSave').click();
  state = await adjusted(page, revision);

  const place = state.places.find((p) => p.category === 'parking');
  expect(place.loop.back).toBe(false);
  const placeKey = `place:${place.id}`;
  expect(state.days[0].keys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02']);
  expect(errors).toEqual([]);
});

test('édition : sélection modifiée met à jour les clés, « Retirer l’association » dissout la boucle', async ({ page }) => {
  const errors = collectErrors(page);
  await routeParkingInputs(page);
  let state = await openReady(page);
  await showStopsView(page);

  // Boucle initiale sur GCPAR01 + GCPAR02.
  await text(page, 'GCPAR01').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await text(page, 'GCPAR02').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await bulk(page).locator('.parcours-bulk-loop').click();
  await expect(modal(page)).toBeVisible();
  let revision = state.adjustmentRevision;
  await modal(page).locator('#btnParcoursLoopSave').click();
  state = await adjusted(page, revision);
  const place = state.places.find((p) => p.category === 'parking');
  const placeKey = `place:${place.id}`;

  // Sélection réduite à GCPAR01 : le panneau rouvre en édition (pré-rempli
  // du parking posé, bouton « Retirer l'association »), la mise à jour
  // remplace les clés par la sélection courante.
  await bulk(page).locator('.parcours-bulk-clear').click();
  await text(page, 'GCPAR01').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await bulk(page).locator('.parcours-bulk-loop').click();
  await expect(modal(page)).toBeVisible();
  await expect(modal(page).locator(`input[name="parcoursLoopChoice"][value="${placeKey}"]`)).toBeChecked();
  await expect(modal(page).locator('#btnParcoursLoopRemove')).toBeVisible();
  await expect(modal(page).locator('#btnParcoursLoopSaveLabel')).toHaveText('Mettre à jour');
  revision = state.adjustmentRevision;
  await modal(page).locator('#btnParcoursLoopSave').click();
  state = await adjusted(page, revision);
  expect(state.places.find((p) => p.id === place.id).loop.keys).toEqual(['GCPAR01']);
  expect(state.days[0].keys).toEqual(['GCPAR03', placeKey, 'GCPAR01', `${placeKey}:back`, 'GCPAR02']);

  // « Retirer l'association » : loop null, le parking redevient un lieu
  // simple — la fermeture explicite disparaît (le retour, s'il survit par
  // l'heuristique automatique, n'est plus après la première membre).
  await bulk(page).locator('.parcours-bulk-loop').click();
  await expect(modal(page)).toBeVisible();
  revision = state.adjustmentRevision;
  await modal(page).locator('#btnParcoursLoopRemove').click();
  state = await adjusted(page, revision);
  expect(state.places.find((p) => p.id === place.id).loop).toBeNull();
  expect(state.days[0].keys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02', `${placeKey}:back`]);
  expect(errors).toEqual([]);
});

test('édition : « Nouveau parking » transfère la boucle sans laisser un second bloc', async ({ page }) => {
  const errors = collectErrors(page);
  await routeParkingInputs(page);
  let state = await openReady(page);
  await showStopsView(page);

  // Boucle initiale sur le parking proposé.
  await text(page, 'GCPAR01').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await text(page, 'GCPAR02').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await bulk(page).locator('.parcours-bulk-loop').click();
  await expect(modal(page)).toBeVisible();
  let revision = state.adjustmentRevision;
  await modal(page).locator('#btnParcoursLoopSave').click();
  state = await adjusted(page, revision);
  const original = state.places.find((p) => p.category === 'parking');
  const originalKey = `place:${original.id}`;

  // Réouverture en édition : choisir « Nouveau parking » crée le nouveau
  // lieu et retire l'association de l'ancien — autrement les deux parkings
  // reconstruisaient le même bloc.
  await bulk(page).locator('.parcours-bulk-loop').click();
  await expect(modal(page)).toBeVisible();
  await expect(modal(page).locator(`input[name="parcoursLoopChoice"][value="${originalKey}"]`)).toBeChecked();
  await modal(page).locator('input[name="parcoursLoopChoice"][value="new"]').check();
  await modal(page).locator('#parcoursLoopName').fill('Parking du belvédère');
  await modal(page).locator('#parcoursLoopCoords').fill('45.9060, 6.1310');
  revision = state.adjustmentRevision;
  await modal(page).locator('#btnParcoursLoopSave').click();
  // Création du nouveau parking puis retrait de la boucle sur l'ancien :
  // deux écritures chaînées. La fermeture de la modale marque la fin de la
  // chaîne ; attendre seulement la première reconstruction relèverait un
  // état transitoire où les deux parkings portent encore la boucle.
  await expect(modal(page)).toBeHidden();
  await adjusted(page, revision);
  await expect.poll(async () => (await snapshot(page)).places
    .find((p) => p.id === original.id)?.loop).toBeNull();
  state = await snapshot(page);

  const oldPlace = state.places.find((p) => p.id === original.id);
  const created = state.places.find((p) => p.category === 'parking' && p.id !== original.id);
  expect(oldPlace.loop).toBeNull();
  expect(created).toBeTruthy();
  expect(created.loop).toEqual({ keys: ['GCPAR01', 'GCPAR02'], back: true, mode: 'walk' });
  expect(state.places.filter((p) => p.loop)).toHaveLength(1);

  const createdKey = `place:${created.id}`;
  const keys = state.days[0].keys;
  const at = keys.indexOf(createdKey);
  expect(at).toBeGreaterThanOrEqual(0);
  expect(keys.slice(at, at + 4)).toEqual([createdKey, 'GCPAR01', 'GCPAR02', `${createdKey}:back`]);
  // L'ancien parking ne porte plus de retour explicite dupliqué.
  expect(keys).not.toContain(`${originalKey}:back`);
  expect(errors).toEqual([]);
});

test('sélection sur deux journées : le bouton d’association est grisé', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await showStopsView(page);

  await text(page, 'GCPAR01').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await text(page, 'GCPAR04').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  const loopButton = bulk(page).locator('.parcours-bulk-loop');
  await expect(loopButton).toBeDisabled();
  // Une seule journée : dégrisé.
  await text(page, 'GCPAR04').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await expect(loopButton).toBeEnabled();
  expect(errors).toEqual([]);
});
