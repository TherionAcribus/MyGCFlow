// Page Parcours, bascules locales de la liste des étapes sans reconstruction :
// panneau d'ajustement, panneau de trajet et repli de boucle. Les sentinelles
// posées sur les nœuds prouvent qu'ils ne sont pas recréés ; le focus reste
// dans la liste. La boucle vérifie aussi la combinaison avec « Masquer les
// trajets courts » : le dépliage ne révèle pas un trajet masqué par l'option.
import { expect, test } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  openStopsMenu,
  snapshot,
} from './parcours-helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds-powertrail.gpx');

let parcours = null;

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request, {
    file: FIXTURE,
    finds: { first: '2025-07-12', last: '2025-07-12' },
  });
  const response = await request.post('/api/parcours',
    { data: { name: 'Power trail', date_start: '2025-07-12', date_end: '2025-07-12' } });
  expect(response.status()).toBe(201);
  parcours = (await response.json()).parcours;
});

test.afterEach(async ({ page, request }) => {
  await page.evaluate(() => localStorage.removeItem('parcoursHideShortLegs')).catch(() => {});
  await cleanUp(request);
});

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
}

const row = (page, key) => page.locator(`.parcours-stop[data-stop-key="${key}"]`);
const leg = (page, from, to) => page.locator(`.parcours-leg[data-leg-key="${from}>${to}"]`);

async function markSentinel(locator) {
  await locator.evaluate((node) => { node.__sentinelInPlace = 1; });
}

async function expectSentinel(locator) {
  expect(await locator.evaluate((node) => node.__sentinelInPlace || 0)).toBe(1);
}

async function expectFocusInStops(page) {
  expect(await page.evaluate(() => document.activeElement instanceof Element
    && !!document.activeElement.closest('#parcoursStops'))).toBe(true);
}

test('panneau d’étape : ouverture et fermeture en place, lignes et focus conservés', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const key = 'GCPT02';
  const other = row(page, 'GCPT03');
  const line = row(page, key);
  const text = line.locator('.parcours-stop-text');
  await markSentinel(line);
  await markSentinel(other);

  await text.focus();
  await text.click();
  const panel = page.locator(`.parcours-stop-edit[data-edit-key="${key}"]`);
  await expect(panel).toBeVisible();
  await expect(line).toHaveClass(/is-editing/);
  await expect(text).toHaveAttribute('aria-expanded', 'true');
  await expect(text).toBeFocused();
  await expectSentinel(line);
  await expectSentinel(other);

  // Recliquer la même ligne referme en place.
  await text.click();
  await expect(panel).toHaveCount(0);
  await expect(line).not.toHaveClass(/is-editing/);
  await expect(text).toHaveAttribute('aria-expanded', 'false');
  await expect(text).toBeFocused();
  await expectSentinel(line);
  await expectSentinel(other);

  // Ouvrir une autre étape ferme le panneau précédent sans recréer les
  // lignes non concernées.
  const otherText = other.locator('.parcours-stop-text');
  const otherPanel = page.locator('.parcours-stop-edit[data-edit-key="GCPT03"]');
  await text.click();
  await expect(panel).toBeVisible();
  await otherText.click();
  await expect(panel).toHaveCount(0);
  await expect(otherPanel).toBeVisible();
  await expect(otherText).toBeFocused();
  await expectSentinel(line);
  await expectSentinel(other);
  await otherText.click();
  await expect(otherPanel).toHaveCount(0);
  await expectSentinel(line);
  await expectSentinel(other);
  expect(errors).toEqual([]);
});

test('panneau de trajet : ouverture et fermeture en place, ligne et focus conservés', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const line = leg(page, 'GCPT02', 'GCPT03');
  const next = leg(page, 'GCPT03', 'GCPT04');
  const other = row(page, 'GCPT04');
  const toggle = line.locator('.parcours-leg-toggle');
  const nextToggle = next.locator('.parcours-leg-toggle');
  await markSentinel(line);
  await markSentinel(next);
  await markSentinel(other);

  await toggle.focus();
  await toggle.click();
  await expect(line).toHaveClass(/is-open/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(line.locator('.parcours-leg-modes')).toBeVisible();
  await expect(toggle).toBeFocused();
  await expectSentinel(line);
  await expectSentinel(next);
  await expectSentinel(other);

  await toggle.click();
  await expect(line).not.toHaveClass(/is-open/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(line.locator('.parcours-leg-modes')).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await expectSentinel(line);
  await expectSentinel(next);
  await expectSentinel(other);

  // Ouvrir un autre trajet ferme le panneau précédent, toujours sans
  // reconstruire les lignes.
  await toggle.click();
  await expect(line.locator('.parcours-leg-modes')).toBeVisible();
  await nextToggle.click();
  await expect(line.locator('.parcours-leg-modes')).toHaveCount(0);
  await expect(line).not.toHaveClass(/is-open/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(next.locator('.parcours-leg-modes')).toBeVisible();
  await expect(next).toHaveClass(/is-open/);
  await expect(nextToggle).toBeFocused();
  await expectSentinel(line);
  await expectSentinel(next);
  await expectSentinel(other);
  await nextToggle.click();
  await expect(next.locator('.parcours-leg-modes')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Ctrl+clic simple : sélection basculée en place, marque accessible et barre groupée', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const line = row(page, 'GCPT02');
  const other = row(page, 'GCPT03');
  const text = line.locator('.parcours-stop-text');
  await markSentinel(line);
  await markSentinel(other);

  await text.focus();
  await text.click({ modifiers: ['Control'] });
  await expect(line).toHaveClass(/is-selected/);
  await expect(line.locator('.parcours-stop-selected-mark')).toHaveCount(1);
  await expect(page.locator('#parcoursStopsBulk')).toBeVisible();
  await expect(text).toBeFocused();
  await expectSentinel(line);
  await expectSentinel(other);

  await text.click({ modifiers: ['Control'] });
  await expect(line).not.toHaveClass(/is-selected/);
  await expect(line.locator('.parcours-stop-selected-mark')).toHaveCount(0);
  await expect(page.locator('#parcoursStopsBulk')).toBeHidden();
  await expect(text).toBeFocused();
  await expectSentinel(line);
  await expectSentinel(other);
  expect(errors).toEqual([]);
});

test('repli de boucle en place : trajets courts masqués non révélés au dépliage', async ({ page, request }) => {
  const errors = collectErrors(page);
  // Parking volontairement à l'écart : les trajets d'approche et de retour
  // restent visibles avec l'option, celui entre GCPT02 et GCPT03 (~250 m,
  // routine) est masqué. L'association est explicite : la distance ne remet
  // pas la boucle en cause.
  const created = await request.post(`/api/parcours/${parcours.id}/places`, {
    data: {
      kind: 'place', name: 'Parking de la boucle', lat: 45.895, lon: 6.1032,
      date: '2025-07-12', time: null, category: 'parking',
      loop: { keys: ['GCPT02', 'GCPT03'], back: true, mode: 'walk' },
    },
  });
  expect(created.status()).toBe(201);
  const place = (await created.json()).place;
  const placeKey = `place:${place.id}`;
  const backKey = `${placeKey}:back`;

  await openReady(page);
  const state = await snapshot(page);
  expect(state.days[0].keys).toEqual([
    'GCPT01', placeKey, 'GCPT02', 'GCPT03', backKey, 'GCPT04', 'GCPT05', 'GCPT06',
  ]);

  await openStopsMenu(page);
  await page.locator('#btnParcoursHideShortLegs').click();
  await expect(leg(page, 'GCPT02', 'GCPT03')).toBeHidden();
  await expect(leg(page, 'GCPT02', 'GCPT03')).toHaveAttribute('data-short-leg-hidden', 'true');
  await expect(leg(page, placeKey, 'GCPT02')).toBeVisible();

  const head = row(page, placeKey);
  const member = row(page, 'GCPT02');
  const back = row(page, backKey);
  const shortLeg = leg(page, 'GCPT02', 'GCPT03');
  const approachLeg = leg(page, placeKey, 'GCPT02');
  const toggle = head.locator('.parcours-loop-toggle');
  for (const locator of [head, member, back, shortLeg, approachLeg]) await markSentinel(locator);

  // Panneau ouvert sur une membre : il suit sa ligne masquée puis révélée,
  // sans être reconstruit (son nœud ne porte pas data-loop-key).
  await member.locator('.parcours-stop-text').click();
  const memberPanel = page.locator('.parcours-stop-edit[data-edit-key="GCPT02"]');
  await expect(memberPanel).toBeVisible();
  await markSentinel(memberPanel);

  await toggle.focus();
  await toggle.click();
  await expect(member).toBeHidden();
  await expect(back).toBeHidden();
  await expect(memberPanel).toBeHidden();
  await expect(memberPanel).toHaveAttribute('hidden', '');
  await expect(shortLeg).toBeHidden();
  await expect(approachLeg).toBeHidden();
  await expectSentinel(memberPanel);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await expectFocusInStops(page);
  for (const locator of [head, member, back, shortLeg, approachLeg]) await expectSentinel(locator);

  await toggle.click();
  await expect(member).toBeVisible();
  await expect(back).toBeVisible();
  await expect(memberPanel).toBeVisible();
  await expectSentinel(memberPanel);
  await expect(approachLeg).toBeVisible();
  // Le piège de la combinaison : ce trajet était masqué par l'option avant
  // le repli ; le dépliage de la boucle ne le révèle pas.
  await expect(shortLeg).toBeHidden();
  await expect(shortLeg).toHaveAttribute('data-short-leg-hidden', 'true');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toBeFocused();
  for (const locator of [head, member, back, shortLeg, approachLeg]) await expectSentinel(locator);
  expect(errors).toEqual([]);
});
