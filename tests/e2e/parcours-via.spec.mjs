// Page Parcours : points de passage des trajets (docs/parcours.md,
// « Points de passage ») — glisser le tracé d'un trajet pose un point,
// glisser un point le déplace, sa bulle le retire, le panneau du trajet les
// efface. Itinéraires désactivés : le trajet devient une ligne brisée par
// ses points (aucun appel réseau) ; le routage par tronçons est couvert par
// parcours-routing.spec.mjs. Fixture et nettoyage : parcours-helpers.mjs —
// journée 1 : GCPAR03, GCPAR01, GCPAR02.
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

const LEG = 'GCPAR01>GCPAR02';

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  await createWeekend(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

// Clics rapprochés au même pixel : pas de double-clic (zoom). Un cran de
// zoom arrière éloigne le tracé des bords (cartouches d'autres specs).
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

async function toPage(page, pixel) {
  const box = await page.locator('.ol-viewport').boundingBox();
  return { x: box.x + pixel[0], y: box.y + pixel[1] };
}

async function drag(page, from, dx, dy) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
}

async function viaOf(page) {
  return (await snapshot(page)).planVia.points.filter((p) => p.legKey === LEG);
}

async function adjusted(page, revision) {
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  return snapshot(page);
}

test('glisser le tracé pose un point de passage ; déplacer, ordonner, retirer, effacer', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const day1 = state.days[0].date;
  const stops1 = state.days[0].times.length;
  // Itinéraires désactivés : lignes droites d'étape en étape.
  expect(state.planLineVertices[day1]).toBe(stops1);
  expect(state.planVia.points).toEqual([]);
  const leg = page.locator(`.parcours-leg[data-leg-key="${LEG}"]`);
  await expect(leg).not.toHaveAttribute('data-via');

  // Glisser le milieu du trajet : un point de passage là où on lâche.
  const grabbed = state.planVia.legMid[LEG];
  await drag(page, await toPage(page, grabbed), 0, -60);
  state = await adjusted(page, state.adjustmentRevision);
  await expect.poll(async () => (await viaOf(page)).length).toBe(1);
  let [via] = await viaOf(page);
  // Posé là où le pointeur a été lâché.
  expect(Math.abs(via.pixel[0] - grabbed[0])).toBeLessThan(3);
  expect(Math.abs(via.pixel[1] - (grabbed[1] - 60))).toBeLessThan(3);
  await expect(leg).toHaveAttribute('data-via', '1');
  await expect(leg.locator('.parcours-leg-text')).toContainText('1 point de passage');
  // Ligne brisée par le point (un sommet de plus), même en lecture : le
  // trajet garde son mode (pas « trace GPS »).
  expect(state.planLineVertices[day1]).toBe(stops1 + 1);
  expect(state.routing.modes).not.toContain('track');

  // Glisser le point : il se déplace, toujours seul.
  const before = via.lonLat;
  await drag(page, await toPage(page, via.pixel), 40, 0);
  await expect.poll(async () => (await viaOf(page))[0]?.lonLat[0]).toBeGreaterThan(before[0]);
  expect(await viaOf(page)).toHaveLength(1);

  // Glisser le tronçon entre le point et l'arrivée : le nouveau point se
  // range APRÈS le premier.
  state = await snapshot(page);
  const first = (await viaOf(page))[0].lonLat;
  await drag(page, await toPage(page, state.planVia.legMid[LEG]), 0, 50);
  await expect.poll(async () => (await viaOf(page)).length).toBe(2);
  const points = await viaOf(page);
  expect(points.map((p) => p.index)).toEqual([0, 1]);
  expect(points[0].lonLat[0]).toBeCloseTo(first[0], 5);
  await expect(leg).toHaveAttribute('data-via', '2');

  // Gardés : un rechargement les retrouve.
  await page.reload();
  await openReady(page);
  await expect.poll(async () => (await viaOf(page)).length).toBe(2);

  // Bulle d'un point : « Retirer ».
  const target = (await viaOf(page))[0];
  await page.mouse.click(...Object.values(await toPage(page, target.pixel)));
  const bubble = page.locator('#gcPopup.is-visible .parcours-bubble-via');
  await expect(bubble).toBeVisible();
  await bubble.locator('.parcours-via-remove').click();
  await expect.poll(async () => (await viaOf(page)).length).toBe(1);

  // Panneau du trajet : « Effacer les points de passage ».
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-via-clear').click();
  await expect.poll(async () => (await viaOf(page)).length).toBe(0);
  await expect(leg).not.toHaveAttribute('data-via');
  await expect.poll(async () => (await snapshot(page)).planLineVertices[day1]).toBe(stops1);
  expect(errors).toEqual([]);
});

test('un simple clic sur le tracé ne pose rien', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const state = await snapshot(page);
  const mid = await toPage(page, state.planVia.legMid[LEG]);
  // Clic sans glisser : pas de point.
  await page.mouse.click(mid.x, mid.y);
  await page.waitForTimeout(400);
  expect((await snapshot(page)).adjustmentRevision).toBe(state.adjustmentRevision);
  expect((await snapshot(page)).planVia.points).toEqual([]);
  expect(errors).toEqual([]);
});
