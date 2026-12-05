// Page Parcours : réglages des cartons de la lecture — Style › Cartons
// (bloc du thème points.parcours_cards, parcours_cards.mjs,
// docs/parcours.md « Cartons »).
//
// Le thème est réglé par l'onglet, en mémoire : rien à remettre en sortie
// hors des parcours (cleanUp). « Voir sur la carte » ouvre l'aperçu en pause
// sur le carton choisi : les textes se lisent dans `scene` du relevé.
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

const FAST = { intervals: [100], timeout: 20_000 };

async function openCardsTab(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await page.locator('#mainTabs a[href="#style"]').click();
  await page.locator('a[href="#tabParcoursCards"]').click();
  await expect(page.locator('#parcoursCards')).toBeVisible();
}

async function showOnMap(page, kind) {
  await page.locator(`#parcoursCards [data-cards-preview="${kind}"]`).click();
  await page.locator('#btnParcoursCardsShow').click();
  await expect.poll(() => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState()), FAST)
    .toBe('paused');
}

test('contenu : lignes décochées, ligne libre, sur les trois cartons', async ({ page }) => {
  const errors = collectErrors(page);
  await openCardsTab(page);
  // Par défaut : le contenu d'avant, couleurs de la fiche des caches.
  const rest = await snapshot(page);
  expect(rest.cards.settings).toMatchObject({ follow_info: true, open_title: true, end_dates: false, open_text: '' });
  await expect(page.locator('#parcoursCardsOffAlert')).toBeHidden();

  // Ouverture sans le nom, avec une ligne libre : la date devient le titre.
  await page.locator('#parcoursCardsOpenTitle').uncheck();
  await page.locator('#parcoursCardsOpenText').fill('Une semaine au lac');
  await showOnMap(page, 'open');
  await expect.poll(async () => (await snapshot(page)).scene.openCardText?.lines ?? null, FAST)
    .toEqual([expect.stringMatching(/juil\. 2025/), expect.stringMatching(/étapes/), 'Une semaine au lac']);
  expect((await snapshot(page)).scene.openCardText.title).toMatch(/juil\. 2025/);

  // Journée sans « Jour n » : la date en titre ; le bilan ne compte plus
  // la distance.
  await page.locator('#parcoursCardsDayTitle').uncheck();
  await page.locator('#parcoursCardsStatsKm').uncheck();
  await showOnMap(page, 'day');
  await expect.poll(async () => (await snapshot(page)).scene.cardText?.title ?? null, FAST).toMatch(/dimanche 13 juillet 2025/);
  expect((await snapshot(page)).scene.cardText.lines.join(' ')).not.toMatch(/km/);

  // Fin : dates cochées et ligne libre.
  await page.locator('#parcoursCardsEndDates').check();
  await page.locator('#parcoursCardsEndText').fill('À bientôt');
  await showOnMap(page, 'end');
  await expect.poll(async () => (await snapshot(page)).scene.endCardText?.lines ?? null, FAST)
    .toEqual(['Week-end', expect.stringMatching(/juil\. 2025/), expect.stringMatching(/étapes/), 'À bientôt']);

  await page.locator('#btnQuickStop').click();
  expect(errors).toEqual([]);
});

test('apparence : reprise de la fiche, puis design, position et taille propres', async ({ page }) => {
  const errors = collectErrors(page);
  await openCardsTab(page);
  // toBeDisabled ne voit pas un <fieldset disabled> : un champ qu'il contient.
  const own = page.locator('#parcoursCardsFont');
  await expect(page.locator('#parcoursCardsFollowInfo')).toBeChecked();
  await expect(own).toBeDisabled();
  const followed = (await snapshot(page)).cards.look;

  // Couper la reprise : on part de ce qu'on voyait.
  await page.locator('#parcoursCardsFollowInfo').uncheck();
  await expect(own).toBeEnabled();
  await expect.poll(async () => (await snapshot(page)).cards.settings.follow_info).toBe(false);
  expect((await snapshot(page)).cards.look).toEqual(followed);

  await page.locator('#parcoursCards [data-cards-design="band"]').click();
  await page.locator('#parcoursCardsPosition').selectOption('bottom');
  await page.locator('#parcoursCardsSize').fill('140');
  await page.locator('#parcoursCardsSize').blur();
  await page.locator('#parcoursCardsUppercase').check();
  await expect.poll(async () => (await snapshot(page)).cards.look).toMatchObject({
    design: 'band', position: 'bottom', size: 140, uppercase: true,
  });
  await expect(page.locator('#parcoursCards [data-cards-design="band"]')).toHaveAttribute('aria-pressed', 'true');

  // Jeu « Clair » : couleurs propres.
  await page.locator('#parcoursCards [data-cards-colors="light"]').click();
  await expect.poll(async () => (await snapshot(page)).cards.settings.background_color).toBe('#ffffff');

  // Le carton se dessine sur la carte avec ces réglages.
  await showOnMap(page, 'open');
  await expect.poll(async () => (await snapshot(page)).scene.openCard?.alpha ?? 0, FAST).toBeGreaterThan(0.9);
  await page.locator('#btnQuickStop').click();

  // Tout réinitialiser : les défauts, reprise de la fiche comprise.
  await page.locator('#parcoursCardsReset').click();
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).cards.settings.follow_info).toBe(true);
  expect((await snapshot(page)).cards.settings.design).toBe('box');
  expect(errors).toEqual([]);
});

test('cartons coupés : l’onglet le signale et mène au réglage de lecture', async ({ page }) => {
  const errors = collectErrors(page);
  await openCardsTab(page);
  await page.locator('#mainTabs a[href="#animation"]').click();
  const box = page.locator('#parcoursDayCards');
  const pane = await box.evaluate((node) => node.closest('.tab-pane')?.id);
  if (pane) await page.locator(`[data-bs-target="#${pane}"], a[href="#${pane}"]`).first().click();
  await box.uncheck();
  await expect.poll(async () => (await snapshot(page)).playback.day_cards).toBe(false);

  await page.locator('#mainTabs a[href="#style"]').click();
  await page.locator('a[href="#tabParcoursCards"]').click();
  await expect(page.locator('#parcoursCardsOffAlert')).toBeVisible();
  await page.locator('#btnParcoursCardsPlayback').click();
  await expect(box).toBeVisible();
  await box.check();
  await expect.poll(async () => (await snapshot(page)).playback.day_cards).toBe(true);
  expect(errors).toEqual([]);
});
