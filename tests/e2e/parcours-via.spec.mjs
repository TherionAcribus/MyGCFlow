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
const stopRow = (page, key) => page.locator(`.parcours-stop[data-stop-key="${key}"]`);

async function clickStopAction(page, key, selector) {
  await stopRow(page, key).hover();
  await stopRow(page, key).locator(selector).click();
}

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

// Portions repeintes du plan (style réellement appliqué, LEG_FOCUS_COLOR de
// parcours_plan.mjs) : { trajet dont la portion est repeinte → couleurs }.
// En trait d'une seule couleur, une journée est UNE ligne portant tous ses
// trajets : la portion se reconnaît à ses extrémités.
async function focusedPortions(page) {
  return page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    const map = app.getMap();
    const layer = map.getLayers().getArray().find((l) => l.get('name') === 'parcours');
    const resolution = map.getView().getResolution();
    const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
    const out = {};
    for (const feature of layer.getSource().getFeatures()) {
      if (feature.get('role') !== 'line') continue;
      const coords = feature.getGeometry().getCoordinates();
      const styles = [layer.getStyleFunction()(feature, resolution)].flat().filter(Boolean);
      for (const style of styles) {
        const part = style.getGeometry()?.getCoordinates?.();
        if (!part) continue;
        const leg = (feature.get('legs') || []).find((l) => same(part[0], coords[l.start])
          && same(part[part.length - 1], coords[l.end]) && part.length === l.end - l.start + 1);
        const key = leg?.key || '?';
        out[key] = [...new Set([...(out[key] || []), style.getStroke()?.getColor()])].sort();
      }
    }
    return out;
  });
}

test('le trajet ouvert, survolé ou redessiné est mis en évidence sur le plan', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const state = await snapshot(page);
  expect(state.legFocus).toEqual([]);
  expect(await focusedPortions(page)).toEqual({});
  const leg = page.locator(`.parcours-leg[data-leg-key="${LEG}"]`);

  // Ouvert dans la liste : repeint en jaune (sous liseré), lui seul.
  await leg.locator('.parcours-leg-toggle').click();
  await expect(leg).toHaveClass(/is-open/);
  await expect.poll(async () => (await snapshot(page)).legFocus).toEqual([LEG]);
  expect(await focusedPortions(page)).toEqual({ [LEG]: ['#fab005', 'rgba(33, 37, 41, 0.85)'] });
  // Refermé : plus rien.
  await leg.locator('.parcours-leg-toggle').click();
  await expect.poll(async () => (await snapshot(page)).legFocus).toEqual([]);
  expect(await focusedPortions(page)).toEqual({});

  // Survolé sur la carte : le trajet et sa ligne dans la liste.
  const mid = await toPage(page, state.planVia.legMid[LEG]);
  await page.mouse.move(mid.x, mid.y);
  await expect.poll(async () => (await snapshot(page)).legFocus).toEqual([LEG]);
  await expect(leg).toHaveClass(/is-map-hover/);
  // Pointeur sorti de la carte : plus de mise en évidence.
  await leg.hover();
  await expect.poll(async () => (await snapshot(page)).legFocus).toEqual([]);
  await expect(leg).not.toHaveClass(/is-map-hover/);

  // Redessiné à la main : en évidence le temps du dessin.
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-draw').click();
  await expect.poll(async () => (await snapshot(page)).legDraw?.to).toBe('GCPAR02');
  expect((await snapshot(page)).legFocus).toEqual([LEG]);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await snapshot(page)).legDraw).toBe(null);
  await expect.poll(async () => (await snapshot(page)).legFocus).toEqual([]);
  expect(errors).toEqual([]);
});

test('tracé à la main : le plafond compte les points existants et les points ajoutés', async ({ page, request }) => {
  const errors = collectErrors(page);
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const seeded = Array.from({ length: 99 }, () => [6.08, 45.86, 'line']);
  expect((await request.patch(`/api/parcours/${id}/overrides`, {
    data: { overrides: [{ key: `leg:${LEG}`, via: seeded }] },
  })).ok()).toBeTruthy();

  await openReady(page);
  const state = await snapshot(page);
  const leg = page.locator(`.parcours-leg[data-leg-key="${LEG}"]`);
  await expect(leg).toHaveAttribute('data-via', '99');
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-draw').click();
  const bar = page.locator('.parcours-draw-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('cliquez la suite du chemin');
  await expect.poll(async () => (await snapshot(page)).legDraw?.base.length).toBe(99);

  const box = await page.locator('.ol-viewport').boundingBox();
  const clickAt = async (fx, fy) => page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
  await clickAt(0.72, 0.72);
  await expect.poll(async () => (await snapshot(page)).legDraw?.points.length).toBe(1);
  // Le centième point est accepté ; le suivant est refusé et expliqué.
  await clickAt(0.78, 0.78);
  await expect.poll(async () => (await snapshot(page)).legDraw?.points.length).toBe(1);
  await expect(page.locator('.gcm-toast.show').last()).toContainText('100 points de passage au plus par trajet.');

  await bar.locator('.parcours-draw-finish').click();
  const after = await adjusted(page, state.adjustmentRevision);
  expect(after.overrides.find((o) => o.key === `leg:${LEG}`)?.via).toHaveLength(100);
  await expect(leg).toHaveAttribute('data-via', '100');

  // Trajet déjà plein : le mode dessin ne s'ouvre plus, le toast l'explique
  // plutôt que de laisser cliquer sans effet.
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-draw').click();
  await expect(page.locator('.parcours-draw-bar')).toHaveCount(0);
  await expect(page.locator('.gcm-toast.show').last()).toContainText('100 points de passage au plus par trajet.');
  expect(errors).toEqual([]);
});

test('tracé à la main : clics sur la carte, retirer le dernier, terminer ou annuler', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const mid = state.planVia.legMid[LEG];
  const at = async (dx, dy) => toPage(page, [mid[0] + dx, mid[1] + dy]);
  const click = async (dx, dy) => {
    const p = await at(dx, dy);
    await page.mouse.click(p.x, p.y);
  };
  const drawn = async () => (await snapshot(page)).legDraw;
  const leg = page.locator(`.parcours-leg[data-leg-key="${LEG}"]`);

  // Depuis le panneau du trajet.
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-draw').click();
  await expect.poll(async () => (await drawn())?.to).toBe('GCPAR02');
  const bar = page.locator('.parcours-draw-bar');
  await expect(bar).toBeVisible();
  await expect(bar.locator('.parcours-draw-undo')).toBeDisabled();
  await click(0, -50);
  await click(40, -70);
  await expect.poll(async () => (await drawn())?.points.length).toBe(2);
  await expect(bar).toContainText('2 points posés');
  // Retour arrière : le dernier point s'en va ; un autre le remplace.
  await page.keyboard.press('Backspace');
  await expect.poll(async () => (await drawn())?.points.length).toBe(1);
  await click(60, -40);
  await expect.poll(async () => (await drawn())?.points.length).toBe(2);
  const revision = state.adjustmentRevision;
  await bar.locator('.parcours-draw-finish').click();
  await expect(bar).toHaveCount(0);
  expect(await drawn()).toBe(null);
  state = await adjusted(page, revision);
  await expect.poll(async () => (await viaOf(page)).map((p) => p.link)).toEqual(['line', 'line']);
  await expect(leg).toHaveAttribute('data-via', '2');
  const firstDrawn = state.overrides.find((o) => o.key === `leg:${LEG}`)?.via;
  expect(firstDrawn).toHaveLength(2);
  const day1 = state.days[0].date;
  await expect.poll(async () => (await snapshot(page)).planLineVertices[day1]).toBe(state.days[0].times.length + 2);

  // Clic droit sur le tracé : « Dessiner ce trajet à la main » ; Échap
  // renonce sans rien changer.
  state = await snapshot(page);
  const lineAt = await toPage(page, state.planVia.legMid[LEG]);
  await page.mouse.click(lineAt.x, lineAt.y, { button: 'right' });
  await page.locator('#gcPopup.is-visible .parcours-bubble-draw').click();
  await expect.poll(async () => (await drawn())?.from).toBe('GCPAR01');
  await click(-30, 60);
  await expect.poll(async () => (await drawn())?.points.length).toBe(1);
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await page.waitForTimeout(300);
  expect((await snapshot(page)).adjustmentRevision).toBe(state.adjustmentRevision);
  expect(await viaOf(page)).toHaveLength(2);

  // Double-clic : termine (le second clic ne pose pas de point en double).
  // Le tracé prolonge les deux points déjà posés au lieu de les remplacer.
  const beforeSecondDraw = state.adjustmentRevision;
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-draw').click();
  await expect(bar).toContainText('cliquez la suite du chemin');
  await expect.poll(async () => (await drawn())?.base.length).toBe(2);
  await click(-30, 60);
  const end = await at(-60, 40);
  await page.mouse.dblclick(end.x, end.y);
  await expect(bar).toHaveCount(0);
  state = await adjusted(page, beforeSecondDraw);
  let savedVia = state.overrides.find((o) => o.key === `leg:${LEG}`)?.via;
  expect(savedVia).toHaveLength(4);
  // Les deux premiers points sont inchangés ; les deux nouveaux leur succèdent.
  expect(savedVia.slice(0, 2)).toEqual(firstDrawn);
  const fourDrawn = savedVia.map((point) => [...point]);
  await expect.poll(async () => (await viaOf(page)).length).toBe(4);
  const prolonged = await viaOf(page);
  expect(Math.abs(prolonged[3].pixel[0] - (mid[0] - 60))).toBeLessThan(3);

  // « Suivre les chemins » coché, fin par un clic sur l'étape d'arrivée :
  // le nouveau point est en liaison automatique, les anciens gardent la leur.
  const beforeSnapDraw = state.adjustmentRevision;
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-draw').click();
  await bar.locator('.parcours-draw-snap').check();
  await click(20, 50);
  const arrival = await toPage(page, (await snapshot(page)).stopPixels.GCPAR02);
  await page.mouse.click(arrival.x, arrival.y);
  await expect(bar).toHaveCount(0);
  state = await adjusted(page, beforeSnapDraw);
  savedVia = state.overrides.find((o) => o.key === `leg:${LEG}`)?.via;
  expect(savedVia).toHaveLength(5);
  expect(savedVia.slice(0, 4)).toEqual(fourDrawn);
  await expect.poll(async () => (await viaOf(page)).map((p) => p.link)).toEqual(['line', 'line', 'line', 'line', 'auto']);
  expect(errors).toEqual([]);
});

test('réordonnancement : les retouches du trajet brisé sont réparties, annulées avec lui', async ({ page, request }) => {
  const errors = collectErrors(page);
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  // Pause est géographiquement entre GCPAR01 et GCPAR02, mais rangée après
  // GCPAR02 pour la suite : le trajet retouché GCPAR01>GCPAR02 existe.
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Pause', lat: 45.903, lon: 6.125, date: '2025-07-12' },
  });
  expect(created.status()).toBe(201);
  const placeKey = `place:${(await created.json()).place.id}`;
  const ranks = ['GCPAR03', 'GCPAR01', 'GCPAR02', placeKey]
    .map((key, rank) => ({ key, rank }));
  expect((await request.patch(`/api/parcours/${id}/overrides`, {
    data: { overrides: ranks },
  })).ok()).toBeTruthy();
  expect((await request.patch(`/api/parcours/${id}/overrides`, {
    data: {
      overrides: [{
        key: `leg:${LEG}`,
        via: [[6.123, 45.902], [6.128, 45.904]],
        legMode: 'walk',
      }],
    },
  })).ok()).toBeTruthy();

  await openReady(page);
  let state = await snapshot(page);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02', placeKey]);
  expect(state.overrides.find((o) => o.key === `leg:${LEG}`)?.via).toHaveLength(2);

  // « Pause » monte entre les deux étapes : les points de passage et le mode
  // imposé suivent les deux nouveaux trajets, dans un seul geste annulable.
  await clickStopAction(page, placeKey, '.parcours-stop-up');
  state = await adjusted(page, state.adjustmentRevision);
  const firstLeg = `GCPAR01>${placeKey}`;
  const secondLeg = `${placeKey}>GCPAR02`;
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', placeKey, 'GCPAR02']);
  expect(state.overrides.some((o) => o.key === `leg:${LEG}`)).toBe(false);
  expect(state.overrides.find((o) => o.key === `leg:${firstLeg}`)).toMatchObject({
    via: [[6.123, 45.902]], legMode: 'walk',
  });
  expect(state.overrides.find((o) => o.key === `leg:${secondLeg}`)).toMatchObject({
    via: [[6.128, 45.904]], legMode: 'walk',
  });
  await expect(page.locator(`.parcours-leg[data-leg-key="${firstLeg}"]`)).toHaveAttribute('data-via', '1');
  await expect(page.locator(`.parcours-leg[data-leg-key="${firstLeg}"]`)).toHaveAttribute('data-forced', 'walk');
  await expect(page.locator(`.parcours-leg[data-leg-key="${secondLeg}"]`)).toHaveAttribute('data-via', '1');
  await expect(page.locator(`.parcours-leg[data-leg-key="${secondLeg}"]`)).toHaveAttribute('data-forced', 'walk');
  await expect(page.locator('.gcm-toast.show').last()).toContainText('réparties sur les nouveaux trajets');
  await expect(page.locator('.gcm-toast.show').last()).toContainText('Le vieux pont');

  // Le Ctrl+Z du réordonnancement défait aussi la répartition : la retouche
  // revient entièrement sur le trajet d'origine, sans ligne orpheline.
  await page.keyboard.press('Control+z');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02', placeKey]);
  expect(state.overrides.find((o) => o.key === `leg:${LEG}`)).toMatchObject({
    via: [[6.123, 45.902], [6.128, 45.904]], legMode: 'walk',
  });
  expect(state.overrides.some((o) => o.key === `leg:${firstLeg}`)).toBe(false);
  expect(state.overrides.some((o) => o.key === `leg:${secondLeg}`)).toBe(false);
  expect(errors).toEqual([]);
});
