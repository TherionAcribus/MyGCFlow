// Page Parcours : sélection multiple des étapes (Ctrl/Maj + clic) et barre
// d'actions groupées — journée, mode du trajet d'arrivée, exclusion
// (docs/parcours.md). Fixture et nettoyage : parcours-helpers.mjs —
// journée 1 (2025-07-12) : GCPAR03, GCPAR01, GCPAR02 ; journée 2
// (2025-07-13) : GCPAR04, GCPAR05.
import { expect, test } from './base-test.mjs';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  openStopsMenu,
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
}

const row = (page, key) => page.locator(`.parcours-stop[data-stop-key="${key}"]`);
const text = (page, key) => row(page, key).locator('.parcours-stop-text');
const bulk = (page) => page.locator('#parcoursStopsBulk');
const selection = async (page) => (await snapshot(page)).selection;

async function adjusted(page, revision) {
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  return snapshot(page);
}

test('sélection : Ctrl+clic, Maj+clic, halo sur la carte, clic simple et Échap', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  // L'astuce de sélection ne prend plus de ligne : elle est dans le title
  // de l'icône d'information du résumé.
  await expect(page.locator('#parcoursStopsSelectHint')).toHaveCount(0);
  const orderInfo = page.locator('#parcoursOrderInfo');
  await expect(orderInfo).toBeVisible();
  await expect(orderInfo).toHaveAttribute('title', /Ordre et heures reconstruits/);
  await expect(orderInfo).toHaveAttribute('title', /Ctrl\+clic, Maj\+clic ou appui long/);
  await expect(bulk(page)).toBeHidden();

  // Ctrl+clic : une étape, sans ouvrir son panneau.
  await text(page, 'GCPAR03').click({ modifiers: ['Control'] });
  await expect(row(page, 'GCPAR03')).toHaveClass(/is-selected/);
  expect(await selection(page)).toEqual(['GCPAR03']);
  expect((await snapshot(page)).editKey).toBeNull();
  await expect(bulk(page)).toBeVisible();
  await expect(bulk(page).locator('.parcours-bulk-count')).toHaveText('1 étape sélectionnée');

  // Maj+clic : la plage, d'une journée à l'autre.
  await text(page, 'GCPAR04').click({ modifiers: ['Shift'] });
  expect(await selection(page)).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02', 'GCPAR04']);
  await expect(bulk(page).locator('.parcours-bulk-count')).toHaveText('4 étapes sélectionnées');
  // Ctrl+clic sur une étape sélectionnée : elle sort de la sélection.
  await text(page, 'GCPAR01').click({ modifiers: ['Control'] });
  expect(await selection(page)).toEqual(['GCPAR03', 'GCPAR02', 'GCPAR04']);
  await expect(row(page, 'GCPAR01')).not.toHaveClass(/is-selected/);
  // Le plan entoure les étapes sélectionnées (une pile : dès qu'un membre l'est).
  const onMap = (await snapshot(page)).selectedOnMap;
  expect(onMap).toEqual(expect.arrayContaining(['GCPAR03', 'GCPAR02', 'GCPAR04']));
  expect(onMap).not.toContain('GCPAR05');

  // Clic simple : la sélection se vide, le panneau de l'étape s'ouvre.
  await text(page, 'GCPAR05').click();
  expect(await selection(page)).toEqual([]);
  expect((await snapshot(page)).editKey).toBe('GCPAR05');
  await expect(bulk(page)).toBeHidden();
  expect((await snapshot(page)).selectedOnMap).toEqual([]);

  // Ctrl+clic depuis un panneau ouvert : l'étape ouverte entre dans la
  // sélection avec la nouvelle (comme les photos).
  await text(page, 'GCPAR01').click({ modifiers: ['Control'] });
  expect(await selection(page)).toEqual(['GCPAR01', 'GCPAR05']);
  expect((await snapshot(page)).editKey).toBeNull();

  // Échap dans la liste : tout est désélectionné.
  await text(page, 'GCPAR01').focus();
  await page.keyboard.press('Escape');
  expect(await selection(page)).toEqual([]);
  await expect(bulk(page)).toBeHidden();
  expect(errors).toEqual([]);
});

test('déplacer plusieurs étapes vers une journée, lieu compris ; un seul Annuler', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Belvédère', lat: 45.903, lon: 6.125, date: '2025-07-13', time: '16:30' },
  });
  expect(created.status()).toBe(201);
  const placeId = (await created.json()).place.id;
  const placeKey = `place:${placeId}`;
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  expect(state.days[1].keys).toEqual(expect.arrayContaining(['GCPAR04', 'GCPAR05', placeKey]));

  await text(page, 'GCPAR04').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR05').click({ modifiers: ['Control'] });
  // Toutes dans la journée 2 : elle n'est pas proposée comme destination.
  await expect(bulk(page).locator('.parcours-bulk-day option[value="2025-07-13"]')).toBeDisabled();
  const undoBefore = state.undoDepth;
  await bulk(page).locator('.parcours-bulk-day').selectOption('2025-07-12');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(expect.arrayContaining(['GCPAR03', 'GCPAR01', 'GCPAR02', 'GCPAR04', 'GCPAR05']));
  expect(state.days[1].keys).toEqual([placeKey]);
  // Un seul geste dans l'historique, et la sélection survit au déplacement.
  expect(state.undoDepth).toBe(undoBefore + 1);
  expect(state.selection).toEqual(['GCPAR04', 'GCPAR05']);
  await expect(bulk(page).locator('.parcours-bulk-day')).toHaveValue('__');
  await expect(row(page, 'GCPAR04')).toContainText('déplacée du');

  // Un Annuler : les deux reviennent ensemble.
  await page.locator('#btnParcoursUndo').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[1].keys).toEqual(expect.arrayContaining(['GCPAR04', 'GCPAR05', placeKey]));
  expect(state.overrides.filter((o) => o.day)).toEqual([]);

  // Un lieu change de journée par son lieu ; une étape revenue à sa
  // journée d'origine perd son ajustement « journée ».
  expect((await snapshot(page)).selection).toEqual(['GCPAR04', 'GCPAR05']);
  await bulk(page).locator('.parcours-bulk-clear').click();
  await text(page, 'GCPAR04').click({ modifiers: ['Control'] });
  await text(page, placeKey).click({ modifiers: ['Control'] });
  expect([...(await snapshot(page)).selection].sort()).toEqual(['GCPAR04', placeKey].sort());
  await bulk(page).locator('.parcours-bulk-day').selectOption('2025-07-12');
  await expect.poll(async () => (await snapshot(page)).places.find((p) => p.id === placeId)?.date).toBe('2025-07-12');
  await expect.poll(async () => (await snapshot(page)).days[0].keys).toEqual(expect.arrayContaining(['GCPAR04', placeKey]));
  state = await snapshot(page);
  expect(state.overrides.find((o) => o.key === 'GCPAR04')?.day).toBe('2025-07-12');
  await bulk(page).locator('.parcours-bulk-day').selectOption('2025-07-13');
  await expect.poll(async () => (await snapshot(page)).places.find((p) => p.id === placeId)?.date).toBe('2025-07-13');
  await expect.poll(async () => (await snapshot(page)).overrides.find((o) => o.key === 'GCPAR04')?.day ?? null).toBeNull();
  expect(errors).toEqual([]);
});

test('sélection avec un lieu déplacée : un seul Annuler ramène la date du lieu et les caches', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Belvédère', lat: 45.903, lon: 6.125, date: '2025-07-13', time: '16:30' },
  });
  expect(created.status()).toBe(201);
  const placeId = (await created.json()).place.id;
  const placeKey = `place:${placeId}`;
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  expect(state.days[1].keys).toContain(placeKey);
  const placeDate = async () => (await snapshot(page)).places.find((p) => p.id === placeId)?.date;

  // Une cache et le lieu, déplacés ensemble au samedi : rangs et date du
  // lieu forment une entrée composite — un seul geste dans l'historique.
  await text(page, 'GCPAR04').click({ modifiers: ['Control'] });
  await text(page, placeKey).click({ modifiers: ['Control'] });
  const undoBefore = state.undoDepth;
  await bulk(page).locator('.parcours-bulk-day').selectOption('2025-07-12');
  await expect.poll(placeDate).toBe('2025-07-12');
  state = await snapshot(page);
  expect(state.days[0].keys).toEqual(expect.arrayContaining(['GCPAR04', placeKey]));
  expect(state.overrides.find((o) => o.key === 'GCPAR04')?.day).toBe('2025-07-12');
  expect(state.undoDepth).toBe(undoBefore + 1);

  // Un seul Annuler : la date du lieu ET la journée de la cache reviennent.
  // (Deux écritures indépendantes — overrides et lieu : la présence des
  // deux clés dans la journée de dimanche atteste que les deux ont abouti.)
  await page.locator('#btnParcoursUndo').click();
  await expect.poll(placeDate).toBe('2025-07-13');
  await expect.poll(async () => (await snapshot(page)).days[1].keys)
    .toEqual(expect.arrayContaining(['GCPAR04', placeKey]));
  state = await snapshot(page);
  expect(state.overrides.filter((o) => o.day)).toEqual([]);
  expect(state.undoDepth).toBe(undoBefore);

  // Rétablir : les deux repartent au samedi, toujours en un pas.
  await page.locator('#btnParcoursRedo').click();
  await expect.poll(placeDate).toBe('2025-07-12');
  await expect.poll(async () => (await snapshot(page)).days[0].keys)
    .toEqual(expect.arrayContaining(['GCPAR04', placeKey]));
  state = await snapshot(page);
  expect(state.overrides.find((o) => o.key === 'GCPAR04')?.day).toBe('2025-07-12');
  expect(errors).toEqual([]);
});

test('mode du trajet d’arrivée des étapes sélectionnées, puis retour à l’automatique', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const leg = (from, to) => page.locator(`.parcours-leg[data-leg-key="${from}>${to}"]`);

  // Première étape de sa journée : aucun trajet n'y mène, rien à régler.
  await text(page, 'GCPAR03').click({ modifiers: ['Control'] });
  await expect(bulk(page).locator('.parcours-bulk-mode')).toBeDisabled();

  // GCPAR01 et GCPAR02 : les deux trajets qui y mènent passent à vélo,
  // le reste du parcours ne bouge pas.
  await text(page, 'GCPAR03').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR01').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR02').click({ modifiers: ['Control'] });
  await bulk(page).locator('.parcours-bulk-mode').selectOption('bike');
  state = await adjusted(page, state.adjustmentRevision);
  await expect(leg('GCPAR03', 'GCPAR01')).toHaveAttribute('data-forced', 'bike');
  await expect(leg('GCPAR01', 'GCPAR02')).toHaveAttribute('data-forced', 'bike');
  await expect(page.locator('.parcours-leg[data-forced]')).toHaveCount(2);
  expect(state.overrides.map((o) => o.key).sort()).toEqual(['leg:GCPAR01>GCPAR02', 'leg:GCPAR03>GCPAR01']);
  await expect(bulk(page).locator('.parcours-bulk-mode')).toHaveValue('__');

  // Le même choix une seconde fois : rien à écrire.
  const undoDepth = state.undoDepth;
  await bulk(page).locator('.parcours-bulk-mode').selectOption('bike');
  await expect(bulk(page).locator('.parcours-bulk-mode')).toHaveValue('__');
  expect((await snapshot(page)).undoDepth).toBe(undoDepth);

  // « Automatique » : les ajustements de trajet disparaissent.
  await bulk(page).locator('.parcours-bulk-mode').selectOption('auto');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.overrides).toEqual([]);
  await expect(page.locator('.parcours-leg[data-forced]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('tout sélectionner (vue filtrée comprise) puis exclure', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  // Vue filtrée : « Tout sélectionner » ne prend que les étapes trouvées.
  await page.locator('#parcoursStopsSearch').fill('GCPAR04');
  await expect(page.locator('.parcours-stop[data-selectable]')).toHaveCount(1);
  await openStopsMenu(page);
  await page.locator('#btnParcoursSelectAll').click();
  expect(await selection(page)).toEqual(['GCPAR04']);
  await expect(bulk(page).locator('.parcours-bulk-all')).toHaveCount(0);

  // Filtre retiré : la sélection reste, la barre propose le reste.
  await page.locator('#parcoursStopsSearch').fill('');
  await expect(page.locator('.parcours-stop[data-selectable]')).toHaveCount(5);
  await expect(bulk(page).locator('.parcours-bulk-all')).toContainText('Tout sélectionner (5)');
  await bulk(page).locator('.parcours-bulk-all').click();
  expect(await selection(page)).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02', 'GCPAR04', 'GCPAR05']);
  await expect(bulk(page).locator('.parcours-bulk-all')).toHaveCount(0);

  // Exclure deux étapes : elles quittent le parcours et la sélection.
  await bulk(page).locator('.parcours-bulk-clear').click();
  await expect(bulk(page)).toBeHidden();
  await text(page, 'GCPAR02').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR05').click({ modifiers: ['Control'] });
  await bulk(page).locator('.parcours-bulk-exclude').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].excluded).toEqual(['GCPAR02']);
  expect(state.days[1].excluded).toEqual(['GCPAR05']);
  expect(state.selection).toEqual([]);
  await expect(bulk(page)).toBeHidden();
  await expect(page.locator('#parcoursSummary')).toContainText('3 étapes');
  expect(errors).toEqual([]);
});

// Les actions d'une ligne sont superposées, sans pointer-events au repos :
// survoler la ligne avant de les cliquer (comme parcours-adjust.spec.mjs).
async function clickAction(page, key, selector) {
  await row(page, key).hover();
  await row(page, key).locator(selector).click();
}

test('flèches sur une étape sélectionnée : toute la sélection bouge, journée par journée', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  // GCPAR01 + GCPAR02 montent d'un cran ensemble : GCPAR03 passe dessous.
  await text(page, 'GCPAR01').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR02').click({ modifiers: ['Control'] });
  const undoBefore = state.undoDepth;
  await clickAction(page, 'GCPAR02', '.parcours-stop-up');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  expect(state.undoDepth).toBe(undoBefore + 1);
  expect(state.selection).toEqual(['GCPAR01', 'GCPAR02']);
  // En tête de journée : la sélection ne peut plus monter.
  await row(page, 'GCPAR02').hover();
  await expect(row(page, 'GCPAR02').locator('.parcours-stop-up')).toBeDisabled();
  await expect(row(page, 'GCPAR01').locator('.parcours-stop-up')).toBeDisabled();
  await clickAction(page, 'GCPAR01', '.parcours-stop-down');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);

  // Sélection sur deux journées : chacune bouge dans la sienne ; en queue
  // des deux journées, « descendre » est grisé.
  await bulk(page).locator('.parcours-bulk-clear').click();
  await text(page, 'GCPAR02').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR05').click({ modifiers: ['Control'] });
  await row(page, 'GCPAR05').hover();
  await expect(row(page, 'GCPAR05').locator('.parcours-stop-down')).toBeDisabled();
  await clickAction(page, 'GCPAR05', '.parcours-stop-up');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR02', 'GCPAR01']);
  expect(state.days[1].keys).toEqual(['GCPAR05', 'GCPAR04']);

  // Une étape hors sélection garde ses flèches à elle seule.
  await clickAction(page, 'GCPAR03', '.parcours-stop-down');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR02', 'GCPAR03', 'GCPAR01']);
  expect(errors).toEqual([]);
});

test('glisser une étape sélectionnée emmène tout le groupe, d’une journée à l’autre', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  await text(page, 'GCPAR04').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR05').click({ modifiers: ['Control'] });
  const undoBefore = state.undoDepth;
  // Pendant le geste : tout le groupe est estompé, le repère dit « 2 étapes ».
  await row(page, 'GCPAR05').hover();
  const grip = await row(page, 'GCPAR05').locator('.parcours-stop-grip').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  const target = await row(page, 'GCPAR01').boundingBox();
  await page.mouse.move(target.x + 20, target.y + 3, { steps: 8 });
  await expect(row(page, 'GCPAR01')).toHaveClass(/is-drop-above/);
  await expect(row(page, 'GCPAR01')).toHaveAttribute('data-drop-label', '2 étapes');
  await expect(row(page, 'GCPAR04')).toHaveClass(/is-dragging/);
  await expect(row(page, 'GCPAR05')).toHaveClass(/is-dragging/);
  await page.mouse.up();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR04', 'GCPAR05', 'GCPAR01', 'GCPAR02']);
  expect(state.days.find((d) => d.date === '2025-07-13')?.keys ?? []).toEqual([]);
  expect(state.overrides.filter((o) => o.day).map((o) => o.key).sort()).toEqual(['GCPAR04', 'GCPAR05']);
  expect(state.undoDepth).toBe(undoBefore + 1);
  await expect(page.locator('[data-drop-label]')).toHaveCount(0);

  // Dans la même journée : le bloc GCPAR03 + GCPAR01 lâché sous GCPAR02.
  await bulk(page).locator('.parcours-bulk-clear').click();
  await text(page, 'GCPAR03').click({ modifiers: ['Control'] });
  await text(page, 'GCPAR01').click({ modifiers: ['Control'] });
  await row(page, 'GCPAR01').hover();
  await row(page, 'GCPAR01').locator('.parcours-stop-grip')
    .dragTo(row(page, 'GCPAR02'), { targetPosition: { x: 20, y: 30 } });
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR04', 'GCPAR05', 'GCPAR02', 'GCPAR03', 'GCPAR01']);

  // Un seul Annuler défait le glisser du groupe.
  await page.locator('#btnParcoursUndo').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR04', 'GCPAR05', 'GCPAR01', 'GCPAR02']);
  expect(errors).toEqual([]);
});
