// Page Parcours : agir depuis la carte (docs/parcours.md) — bulle d'actions
// d'une étape (clic), glisser un lieu ou une base, clic droit « Poser un lieu
// / une base ici » et point provisoire déplaçable. Fixture et nettoyage :
// parcours-helpers.mjs — journée 1 : GCPAR03, GCPAR01, GCPAR02 ; journée 2 :
// GCPAR04, GCPAR05.
import { expect, test } from './base-test.mjs';
import { readFileSync } from 'node:fs';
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
  showStopsView,
  snapshot,
} from './parcours-helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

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
// coupé, comme dans zone-layer.spec.mjs.
async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    const map = app.getMap();
    map.getInteractions().forEach((i) => {
      if (i instanceof ol.interaction.DoubleClickZoom) i.setActive(false);
    });
    // Le cadrage serre les étapes jusqu'aux bords : un cartouche (titre
    // affiché par un spec précédent) couvrait l'étape n° 3 et prenait ses
    // clics. Un cran de zoom arrière les ramène vers le centre.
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

// Position écran d'une étape du plan.
async function stopPoint(page, key) {
  const pixel = (await snapshot(page)).stopPixels[key];
  const box = await page.locator('.ol-viewport').boundingBox();
  return { x: box.x + pixel[0], y: box.y + pixel[1] };
}

async function clickStop(page, key, options = {}) {
  const { x, y } = await stopPoint(page, key);
  await page.mouse.click(x, y, options);
  const bubble = page.locator(`#gcPopup.is-visible .parcours-bubble[data-stop-key="${key}"]`);
  await expect(bubble).toBeVisible();
  return bubble;
}

// « Déplacer » de la bulle arme le repère pour un geste.
async function armMove(page, key) {
  const bubble = await clickStop(page, key);
  await bubble.locator('.parcours-bubble-move').click();
  await expect(page.locator('#gcPopup')).toBeHidden();
  await expect.poll(async () => (await snapshot(page)).armedMove?.key).toBe(key);
}

async function mapCenter(page) {
  return page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    return app.getMap().getView().getCenter().join(',');
  });
}

// Fin de l'inertie d'OpenLayers après un glisser de la carte : deux
// relevés identiques.
async function waitViewStill(page) {
  let last = null;
  await expect.poll(async () => {
    const now = await mapCenter(page);
    const still = now === last;
    last = now;
    return still;
  }, { intervals: [150] }).toBe(true);
}

async function drag(page, from, dx, dy) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
}

test('bulle d’une étape : épingler l’heure, la retirer, exclure, ouvrir les détails', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  let bubble = await clickStop(page, 'GCPAR01');
  // Numéro du plan, nom, puis heure et raison de sa place.
  await expect(bubble.locator('.gc-popup-title')).toHaveText(/^2 · /);
  await expect(bubble.locator('.gc-popup-note').first()).toContainText(':');
  // La ligne de la liste est amenée en vue (et surlignée au survol).
  await expect(page.locator('.parcours-stop[data-stop-key="GCPAR01"]')).toBeInViewport();

  await bubble.locator('.parcours-bubble-time').fill('10:30');
  await bubble.locator('.parcours-bubble-pin').click();
  await expect(page.locator('#gcPopup')).toBeHidden();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.overrides.find((o) => o.key === 'GCPAR01')?.pinnedTime).toBe('10:30');

  bubble = await clickStop(page, 'GCPAR01');
  await expect(bubble.locator('.parcours-bubble-time')).toHaveValue('10:30');
  await bubble.locator('.parcours-bubble-unpin').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.overrides.find((o) => o.key === 'GCPAR01')?.pinnedTime ?? null).toBe(null);

  bubble = await clickStop(page, 'GCPAR02');
  await bubble.locator('.parcours-bubble-exclude').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].excluded).toContain('GCPAR02');
  expect(state.days[0].keys).not.toContain('GCPAR02');

  bubble = await clickStop(page, 'GCPAR03');
  await bubble.locator('.parcours-bubble-details').click();
  await expect(page.locator('.parcours-stop-edit[data-edit-key="GCPAR03"]')).toBeVisible();
  await expect(page.locator('#gcPopup')).toBeHidden();

  // Un clic ailleurs sur la carte referme la bulle.
  await clickStop(page, 'GCPAR03');
  // Même étape : son panneau d'ajustement reste ouvert.
  await expect(page.locator('.parcours-stop-edit[data-edit-key="GCPAR03"]')).toBeVisible();
  const box = await page.locator('.ol-viewport').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 30);
  await expect(page.locator('#gcPopup')).toBeHidden();

  // Autre étape cliquée : le panneau de la précédente se referme.
  await clickStop(page, 'GCPAR01');
  await expect(page.locator('.parcours-stop-edit[data-edit-key="GCPAR03"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('étape cliquée sur la carte : sa ligne mise en avant tant que la bulle la montre ; survol d’une ligne teinté', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await showStopsView(page);
  const list = page.locator('#parcoursStops');
  const row = (key) => list.locator(`.parcours-stop[data-stop-key="${key}"]`);
  const picked = list.locator('.is-map-picked');

  await clickStop(page, 'GCPAR01');
  await expect(row('GCPAR01')).toHaveClass(/is-map-picked/);
  await expect(picked).toHaveCount(1);
  await expect(row('GCPAR01')).toBeInViewport();

  // Une autre étape : la mise en avant suit la bulle.
  await clickStop(page, 'GCPAR04');
  await expect(row('GCPAR04')).toHaveClass(/is-map-picked/);
  await expect(picked).toHaveCount(1);

  // Bulle fermée : plus rien.
  await page.keyboard.press('Escape');
  await expect(page.locator('#gcPopup')).toBeHidden();
  await expect(picked).toHaveCount(0);

  // Journée repliée : son en-tête prend le relais de la ligne masquée.
  const day1 = list.locator('.parcours-day').first();
  await day1.locator('.parcours-day-toggle').click();
  await expect(row('GCPAR01')).toBeHidden();
  await clickStop(page, 'GCPAR01');
  await expect(day1.locator('> .is-map-picked')).toHaveCount(1);
  await expect(picked).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(picked).toHaveCount(0);
  await day1.locator('.parcours-day-toggle').click();

  // Survol à la souris : toute la ligne se teinte, la voisine non.
  const tint = (key) => row(key).evaluate((node) => getComputedStyle(node).backgroundColor);
  const idle = await tint('GCPAR02');
  await row('GCPAR01').locator('.parcours-stop-time').hover();
  await expect.poll(() => tint('GCPAR01')).not.toBe(idle);
  expect(await tint('GCPAR02')).toBe(idle);
  expect(errors).toEqual([]);
});

test('lien vers la fiche geocaching.com : bulle, liste des étapes, rien pour un lieu', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Belvédère', lat: 45.903, lon: 6.125, date: '2025-07-12' },
  });
  expect(created.status()).toBe(201);
  const placeKey = `place:${(await created.json()).place.id}`;
  const errors = collectErrors(page);
  await openReady(page);

  // Bulle de la carte : le code GC du détail devient un lien, nouvel onglet.
  let bubble = await clickStop(page, 'GCPAR01');
  const link = bubble.locator('a.parcours-bubble-gc');
  await expect(link).toHaveText('GCPAR01');
  await expect(link).toHaveAttribute('href', 'https://coord.info/GCPAR01');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);

  // Un lieu n'a pas de fiche.
  bubble = await clickStop(page, placeKey);
  await expect(bubble.locator('a.parcours-bubble-gc')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Liste des étapes : le lien est dans le panneau d'ajustement (le texte
  // de la ligne est un bouton, un lien n'y a pas sa place).
  await page.locator('.parcours-stop[data-stop-key="GCPAR02"] .parcours-stop-text').click();
  const panelLink = page.locator('.parcours-stop-edit[data-edit-key="GCPAR02"] a.parcours-edit-gc');
  await expect(panelLink).toBeVisible();
  await expect(panelLink).toHaveAttribute('href', 'https://coord.info/GCPAR02');
  await expect(panelLink).toContainText('GCPAR02');
  // Le clic ouvre un nouvel onglet, le panneau reste ouvert.
  await page.context().route('https://coord.info/**', (route) => route.fulfill({ status: 200, body: 'fiche' }));
  const [popup] = await Promise.all([page.waitForEvent('popup'), panelLink.click()]);
  expect(popup.url()).toBe('https://coord.info/GCPAR02');
  await popup.close();
  await expect(panelLink).toBeVisible();
  // Rien pour un lieu.
  await page.locator(`.parcours-stop[data-stop-key="${placeKey}"] .parcours-stop-text`).click();
  await expect(page.locator(`.parcours-stop-edit[data-edit-key="${placeKey}"]`)).toBeVisible();
  await expect(page.locator('a.parcours-edit-gc')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('photos d’une étape : vignettes dans sa bulle et dans la liste, ouvertes dans l’onglet Photos', async ({ page, request }) => {
  const errors = collectErrors(page);
  // La photo du téléphone se rattache seule à GCPAR01 (position).
  const [parcours] = (await (await request.get('/api/parcours')).json()).parcours;
  const phone = path.join(HERE, 'fixtures', 'parcours-photos', 'telephone.jpg');
  const sent = await request.post(`/api/parcours/${parcours.id}/photos`, {
    multipart: { photo: { name: 'telephone.jpg', mimeType: 'image/jpeg', buffer: readFileSync(phone) } },
  });
  const { photo } = await sent.json();
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).photoStops).toEqual({ GCPAR01: [photo.id] });

  // Liste des étapes (onglet Données) : la vignette sous GCPAR01 seulement.
  const row = page.locator('.parcours-stop[data-stop-key="GCPAR01"]');
  await expect(row.locator('.parcours-stop-photo')).toHaveCount(1);
  await expect(page.locator('.parcours-stop[data-stop-key="GCPAR02"] .parcours-stop-photo')).toHaveCount(0);

  // Bulle de la carte : la vignette, qui ouvre la photo dans l'onglet Photos
  // — même filtrée par « Non rattachées », la grille revient à « Toutes ».
  await page.locator('a[href="#photos"]').click();
  await page.locator('#parcoursPhotoFilters [data-photo-filter="unlinked"]').click();
  await expect(page.locator('.parcours-photo-thumb')).toHaveCount(0);
  // L'en-tête de la section de l'étape porte le lien vers sa fiche.
  await page.locator('#parcoursPhotoFilters [data-photo-filter="all"]').click();
  await expect(page.locator('.parcours-photo-section[data-stop-key="GCPAR01"] a.parcours-photo-section-gc'))
    .toHaveAttribute('href', 'https://coord.info/GCPAR01');
  await page.locator('#parcoursPhotoFilters [data-photo-filter="unlinked"]').click();
  await expect(page.locator('.parcours-photo-thumb')).toHaveCount(0);
  const bubble = await clickStop(page, 'GCPAR01');
  await bubble.locator(`.parcours-stop-photo[data-photo-id="${photo.id}"]`).click();
  await expect(page.locator('#gcPopup.is-visible')).toHaveCount(0);
  await expect(page.locator('#photos')).toHaveClass(/active/);
  await expect(page.locator('#parcoursPhotoDetail')).toBeVisible();
  await expect(page.locator('#parcoursPhotoInfo')).toContainText('telephone.jpg');
  await expect(page.locator('#parcoursPhotoFilters [data-photo-filter="all"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`.parcours-photo-thumb[data-photo-id="${photo.id}"]`)).toHaveClass(/is-active/);

  // Depuis la liste des étapes, de même.
  await page.locator('a[href="#data"]').click();
  await row.locator('.parcours-stop-photo').click();
  await expect(page.locator('#photos')).toHaveClass(/active/);
  await expect(page.locator('#parcoursPhotoInfo')).toContainText('telephone.jpg');
  expect(errors).toEqual([]);
});

test('un lieu ne se glisse qu’armé par « Déplacer » ; sa bulle propose de le supprimer', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Belvédère', lat: 45.903, lon: 6.125, date: '2025-07-12' },
  });
  expect(created.status()).toBe(201);
  const placeId = (await created.json()).place.id;
  const placeKey = `place:${placeId}`;
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const start = await stopPoint(page, placeKey);

  // Sans « Déplacer » : simple main au survol, et un glisser déplace la
  // carte, pas le repère.
  await page.mouse.move(start.x, start.y);
  await expect.poll(() => page.evaluate(() => document.getElementById('map').style.cursor)).toBe('pointer');
  const before = await mapCenter(page);
  await drag(page, start, 40, 30);
  await expect.poll(() => mapCenter(page)).not.toBe(before);
  await waitViewStill(page);
  expect((await snapshot(page)).places.find((p) => p.id === placeId)).toMatchObject({ lat: 45.903, lon: 6.125 });
  expect((await snapshot(page)).adjustmentRevision).toBe(state.adjustmentRevision);

  // Armé : curseur « attraper » sur ce repère, et le glisser le déplace.
  await armMove(page, placeKey);
  const armedAt = await stopPoint(page, placeKey);
  await page.mouse.move(armedAt.x, armedAt.y);
  await expect.poll(() => page.evaluate(() => document.getElementById('map').style.cursor)).toBe('grab');
  const view = await mapCenter(page);

  await drag(page, armedAt, 90, 60);
  state = await adjusted(page, state.adjustmentRevision);
  const moved = state.places.find((p) => p.id === placeId);
  expect(moved.lon).toBeGreaterThan(6.125);
  expect(moved.lat).toBeLessThan(45.903);
  // La carte n'a pas suivi le geste (pas de déplacement de la vue).
  expect(await mapCenter(page)).toBe(view);
  // Un geste par armement.
  expect((await snapshot(page)).armedMove).toBe(null);

  // Le déplacement s'annule et se rétablit comme un ajustement.
  const undo = page.locator('#btnParcoursUndo');
  await expect(undo).toBeEnabled();
  await page.keyboard.press('Control+z');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === placeId)).toMatchObject({ lat: 45.903, lon: 6.125 });
  await expect(undo).toBeDisabled();
  await page.keyboard.press('Control+y');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === placeId)).toMatchObject({ lat: moved.lat, lon: moved.lon });
  await expect(undo).toBeEnabled();

  const bubble = await clickStop(page, placeKey);
  await expect(bubble.locator('.parcours-bubble-exclude')).toHaveCount(0);
  await bubble.locator('.parcours-bubble-delete').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === placeId)).toBeUndefined();
  // La suppression reste annulable ; les déplacements du lieu, eux, sont
  // retirés de l'historique — il ne reste que la suppression.
  await expect(undo).toBeEnabled();
  expect(state.undoDepth).toBe(1);
  await page.keyboard.press('Control+z');
  state = await adjusted(page, state.adjustmentRevision);
  const recreated = state.places.find((p) => p.name === 'Belvédère');
  // SQLite peut réattribuer le même id à la recréation : on ne teste pas
  // l'id, seulement que le lieu revient avec ses données.
  expect(recreated).toBeTruthy();
  expect(recreated).toMatchObject({ lat: moved.lat, lon: moved.lon });
  expect(state.undoDepth).toBe(0);
  await expect(undo).toBeDisabled();
  expect(errors).toEqual([]);
});

// Lot 15 : une mystery jamais corrigée sur le site se replace à la main —
// seulement après « Déplacer » de sa bulle (glisser involontaire évité).
test('glisser une étape armée corrige sa position ; annulable, et la bulle la remet', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  // Armée puis Échap : plus rien à glisser.
  await armMove(page, 'GCPAR02');
  await page.keyboard.press('Escape');
  expect((await snapshot(page)).armedMove).toBe(null);
  let start = await stopPoint(page, 'GCPAR02');
  await page.mouse.move(start.x, start.y);
  await expect.poll(() => page.evaluate(() => document.getElementById('map').style.cursor)).toBe('pointer');

  // Armée : un clic sur la carte y renonce aussi.
  await armMove(page, 'GCPAR02');
  const box0 = await page.locator('.ol-viewport').boundingBox();
  await page.mouse.click(box0.x + box0.width / 2, box0.y + box0.height - 30);
  await expect.poll(async () => (await snapshot(page)).armedMove).toBe(null);

  await armMove(page, 'GCPAR02');
  start = await stopPoint(page, 'GCPAR02');
  await page.mouse.move(start.x, start.y);
  await expect.poll(() => page.evaluate(() => document.getElementById('map').style.cursor)).toBe('grab');

  await drag(page, start, 80, -50);
  state = await adjusted(page, state.adjustmentRevision);
  const position = state.overrides.find((o) => o.key === 'GCPAR02')?.position;
  expect(position).toBeTruthy();
  const row = page.locator('.parcours-stop[data-stop-key="GCPAR02"]');
  await expect(row).toHaveAttribute('data-pos-source', 'manual');
  await expect(row.locator('.parcours-stop-text')).toContainText('position déplacée sur la carte');
  // L'étape est dessinée là où elle a été lâchée.
  const moved = (await snapshot(page)).stopPixels.GCPAR02;
  const box = await page.locator('.ol-viewport').boundingBox();
  expect(Math.abs(box.x + moved[0] - (start.x + 80))).toBeLessThan(3);
  expect(Math.abs(box.y + moved[1] - (start.y - 50))).toBeLessThan(3);

  // Annuler / Rétablir, comme les autres ajustements.
  await page.locator('#btnParcoursUndo').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.overrides.find((o) => o.key === 'GCPAR02')).toBeUndefined();
  await expect(row).not.toHaveAttribute('data-pos-source', /./);
  await page.locator('#btnParcoursRedo').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.overrides.find((o) => o.key === 'GCPAR02')?.position).toEqual(position);

  // Bulle : « Position d'origine » retire l'ajustement.
  const bubble = await clickStop(page, 'GCPAR02');
  await bubble.locator('.parcours-bubble-position').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.overrides.find((o) => o.key === 'GCPAR02')).toBeUndefined();
  expect(errors).toEqual([]);
});

test('clic droit : poser une base ici, point provisoire déplaçable avant validation', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const box = await page.locator('.ol-viewport').boundingBox();
  const spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  // Sur une étape : sa bulle.
  const stop = await stopPoint(page, 'GCPAR04');
  await page.mouse.click(stop.x, stop.y, { button: 'right' });
  await expect(page.locator('#gcPopup.is-visible .parcours-bubble[data-stop-key="GCPAR04"]')).toBeVisible();

  // Ailleurs : le menu de pose.
  await page.mouse.click(spot.x, spot.y, { button: 'right' });
  const menu = page.locator('#gcPopup.is-visible .parcours-bubble-menu');
  await expect(menu).toBeVisible();
  await menu.locator('.parcours-bubble-add-base').click();
  await expect(page.locator('#gcPopup')).toBeHidden();
  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  await expect(form.locator('#parcoursPlaceKind')).toHaveValue('base');
  await expect(form.locator('#parcoursPlaceRoleRow')).toBeVisible();
  const coords = form.locator('#parcoursPlaceCoords');
  const before = await coords.inputValue();
  expect((await snapshot(page)).layer.draft).toBe(1);

  // Le point provisoire se glisse : les coordonnées du formulaire suivent.
  await drag(page, spot, 70, -50);
  await expect(coords).not.toHaveValue(before);
  const [lat, lon] = (await coords.inputValue()).split(',').map(Number);
  const [lat0, lon0] = before.split(',').map(Number);
  expect(lon).toBeGreaterThan(lon0);
  expect(lat).toBeGreaterThan(lat0);

  await form.locator('#parcoursPlaceName').fill('Gîte');
  await page.locator('#btnParcoursPlaceSave').click();
  state = await adjusted(page, state.adjustmentRevision);
  const base = state.places.find((p) => p.name === 'Gîte');
  expect(base.kind).toBe('base');
  expect(base.lat).toBeCloseTo(lat, 4);
  expect(base.lon).toBeCloseTo(lon, 4);
  await expect(form).toBeHidden();
  expect(errors).toEqual([]);
});

test('pendant la lecture : ni bulle d’actions, ni menu de pose', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const box = await page.locator('.ol-viewport').boundingBox();
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(true);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await expect(page.locator('#gcPopup .parcours-bubble')).toHaveCount(0);
  await page.locator('#btnQuickStop').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(false);
  expect(errors).toEqual([]);
});
