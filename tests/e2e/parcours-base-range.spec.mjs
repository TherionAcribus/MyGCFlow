// Page Parcours : base posée sur une plage de journées (« du 12 au 14 »).
// Le formulaire crée une base datée simple, le panneau de l'étape choisit la
// fin de plage, la reconstruction pose départ et retour sur chaque journée
// couverte — et Annuler retire la fin.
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

// Attend la reconstruction qui suit un ajustement enregistré.
async function adjusted(page, revision) {
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  return snapshot(page);
}

test('base de plage : fin choisie au panneau, lignes sur chaque journée, annulation', async ({ page, request }) => {
  const errors = collectErrors(page);
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  // Quatre journées : les deux de la fixture, puis une étape simple posée
  // sur les 14 et 15 pour que les extrémités de base y aient une journée à servir.
  const extended = await request.patch(`/api/parcours/${id}`, { data: { date_end: '2025-07-15' } });
  expect(extended.ok()).toBeTruthy();
  for (const [date, name] of [['2025-07-14', 'Étape du 14'], ['2025-07-15', 'Étape du 15']]) {
    const created = await request.post(`/api/parcours/${id}/places`, {
      data: { kind: 'place', name, lat: 45.9, lon: 6.12, date },
    });
    expect(created.status()).toBe(201);
  }

  await openReady(page);
  let state = await snapshot(page);
  expect(state.days.map((day) => day.date)).toEqual(['2025-07-12', '2025-07-13', '2025-07-14', '2025-07-15']);

  // Création par le formulaire : une base de la première journée, sans fin
  // de plage à ce stade (le formulaire ne demande que la journée de début).
  await clickAdd(page, '#btnParcoursAddPlace');
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  await form.locator('#parcoursPlaceName').fill('Hôtel trois nuits');
  await form.locator('#parcoursPlaceKind').selectOption('base');
  await form.locator('#parcoursPlaceDay').selectOption('2025-07-12');
  await form.locator('#btnParcoursPlaceSave').click();
  state = await adjusted(page, state.adjustmentRevision);
  const base = state.places.find((place) => place.name === 'Hôtel trois nuits');
  expect(base).toBeTruthy();
  expect(base.date).toBe('2025-07-12');
  expect(base.endDate).toBe(null);
  const baseKey = (date, edge) => `place:${base.id}:${date}:${edge}`;

  // Le panneau de la base datée propose « Jusqu’au » : neutre d'abord
  // (« cette journée seulement »), puis fin au 14.
  await row(page, baseKey('2025-07-12', 'start')).locator('.parcours-stop-text').click();
  const panel = page.locator(`.parcours-stop-edit[data-edit-key="${baseKey('2025-07-12', 'start')}"]`);
  const endSelect = panel.locator('.parcours-edit-place-end-day');
  await expect(panel).toContainText('Jusqu’au');
  await expect(endSelect).toBeVisible();
  await expect(endSelect).toHaveValue('');
  await endSelect.selectOption('2025-07-14');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((place) => place.id === base.id).endDate).toBe('2025-07-14');

  // Du 12 au 14, la base ouvre et ferme chaque journée ; le 15, hors plage,
  // elle n'apparaît ni dans la reconstruction ni dans la liste.
  for (const [index, date] of ['2025-07-12', '2025-07-13', '2025-07-14'].entries()) {
    expect(state.days[index].keys[0]).toBe(baseKey(date, 'start'));
    expect(state.days[index].keys.at(-1)).toBe(baseKey(date, 'end'));
    await expect(row(page, baseKey(date, 'start'))).toBeVisible();
    await expect(row(page, baseKey(date, 'end'))).toBeVisible();
  }
  expect(state.days[3].keys.some((key) => key.startsWith(`place:${base.id}:`))).toBe(false);
  await expect(row(page, baseKey('2025-07-15', 'start'))).toHaveCount(0);
  await expect(row(page, baseKey('2025-07-15', 'end'))).toHaveCount(0);

  // Annuler retire la fin de plage : la base redevient celle de sa seule
  // journée de début.
  await page.locator('#btnParcoursUndo').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((place) => place.id === base.id).endDate).toBe(null);
  expect(state.days[0].keys[0]).toBe(baseKey('2025-07-12', 'start'));
  expect(state.days[0].keys.at(-1)).toBe(baseKey('2025-07-12', 'end'));
  for (const date of ['2025-07-13', '2025-07-14']) {
    expect(state.days.find((day) => day.date === date).keys.some((key) => key.startsWith(`place:${base.id}:`))).toBe(false);
  }
  expect(errors).toEqual([]);
});
