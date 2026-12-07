// Page Parcours : tracés prévus (docs/parcours.md, « Tracés prévus ») — un
// GPX sans heures (Visorando, IGN Rando…) envoyé par le bouton des traces
// devient un tracé prévu ; les trajets entre étapes proches de lui le
// suivent (longueur, dénivelé), un trajet peut s'en détacher. Fixture :
// parcours-helpers.mjs — samedi : GCPAR03 → GCPAR01 → GCPAR02 ; dimanche :
// GCPAR04, GCPAR05 (loin du tracé).
import { expect, test } from './base-test.mjs';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openEnrichSection,
  openParcoursPage,
  snapshot,
  showStopsView,
} from './parcours-helpers.mjs';

// Sentier du samedi : GCPAR03 (6.1150, 45.8990) → GCPAR01 (6.1210, 45.9010)
// → GCPAR02 (6.1300, 45.9050), avec un crochet au nord entre les deux
// dernières ; il monte de 450 à 610 m. Points à ~30 m des caches.
const TRAIL = [
  [6.1150, 45.8993, 450], [6.1180, 45.9000, 470], [6.1210, 45.9013, 500],
  [6.1240, 45.9040, 540], [6.1270, 45.9060, 590], [6.1300, 45.9053, 610],
];
const VISORANDO_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Visorando" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Le tour du vieux pont</name></metadata>
  <wpt lat="45.8993" lon="6.1150"><name>D/A</name></wpt>
  <trk><name>Le tour du vieux pont</name><trkseg>
${TRAIL.map(([lon, lat, ele]) => `    <trkpt lat="${lat}" lon="${lon}"><ele>${ele}</ele></trkpt>`).join('\n')}
  </trkseg></trk>
</gpx>`;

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

test('GPX sans heures : tracé prévu, trajets qui le suivent, détacher, supprimer', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const day1 = state.days[0].date;
  const stops1 = state.days[0].times.length;
  const timesBefore = state.days[0].times;
  expect(state.planLineVertices[day1]).toBe(stops1);

  // Même bouton que les traces : le fichier sans heures devient un tracé.
  await openEnrichSection(page, 'tracks');
  await page.locator('#parcoursTrackInput').setInputFiles({
    name: 'tour-du-vieux-pont.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(VISORANDO_GPX),
  });
  await expect(page.locator('.gcm-toast.show')).toContainText('1 tracé prévu ajouté');
  await expect.poll(async () => (await snapshot(page)).planned.routes.length).toBe(1);
  state = await snapshot(page);
  expect(state.planned.routes[0].name).toBe('Le tour du vieux pont');
  expect(state.planned.routes[0].ascentM).toBeCloseTo(160, 0);
  expect(state.tracks).toEqual([]);
  // Les deux trajets du samedi le suivent ; le dimanche, loin, non.
  expect(Object.keys(state.planned.legs).sort()).toEqual(['GCPAR01>GCPAR02', 'GCPAR03>GCPAR01']);
  expect(Object.values(state.planned.legs).every((leg) => !leg.detached)).toBe(true);
  expect(state.planned.drawn).toBe(1);
  // Plan : les trajets suivent le tracé (plus de sommets) ; à pied ; la
  // durée vient du tracé (longueur et montée), plus de l'estimation.
  expect(state.planLineVertices[day1]).toBeGreaterThan(stops1);
  expect(state.routing.modes.slice(0, 2)).toEqual(['walk', 'walk']);
  expect(state.days[0].times).not.toEqual(timesBefore);
  const row = page.locator('.parcours-planned');
  await expect(row).toContainText('Le tour du vieux pont');
  await expect(row).toContainText('2 trajets le suivent');
  await expect(row).toContainText('D+ 160 m');

  // Ligne de trajet de la liste : « tracé prévu », puis le détacher.
  const leg = page.locator('.parcours-leg[data-leg-key="GCPAR01>GCPAR02"]');
  await expect(leg).toHaveAttribute('data-planned', 'on');
  await expect(leg.locator('.parcours-leg-text')).toContainText('tracé prévu');
  await showStopsView(page);
  await leg.locator('.parcours-leg-toggle').click();
  await expect(leg.locator('.parcours-leg-planned')).toContainText('Le tour du vieux pont');
  await leg.locator('.parcours-leg-planned-detach').click();
  await expect(leg).toHaveAttribute('data-planned', 'off');
  await expect.poll(async () => (await snapshot(page)).planned.legs['GCPAR01>GCPAR02']?.detached).toBe(true);
  await expect(row).toContainText('1 trajet le suit');
  // … et le suivre à nouveau.
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-planned-follow').click();
  await expect(leg).toHaveAttribute('data-planned', 'on');

  // Même fichier renvoyé : reconnu, pas de doublon.
  await page.locator('#parcoursTrackInput').setInputFiles({
    name: 'copie.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(VISORANDO_GPX),
  });
  await expect(page.locator('.gcm-toast.show').last()).toContainText('déjà présente');
  expect((await snapshot(page)).planned.routes).toHaveLength(1);

  // Gardé : un rechargement le retrouve.
  await page.reload();
  await openReady(page);
  await expect.poll(async () => Object.keys((await snapshot(page)).planned.legs).length).toBe(2);

  // Suppression (confirmée) : retour aux lignes droites.
  await openEnrichSection(page, 'tracks');
  await page.locator('.parcours-planned-delete').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).planned.routes.length).toBe(0);
  await expect.poll(async () => (await snapshot(page)).planLineVertices[day1]).toBe(stops1);
  expect((await snapshot(page)).planned.legs).toEqual({});
  expect(errors).toEqual([]);
});

test('suppression d’un tracé prévu : confirmation nommée avec les trajets guidés, annuler le conserve', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openEnrichSection(page, 'tracks');
  await page.locator('#parcoursTrackInput').setInputFiles({
    name: 'tour-du-vieux-pont.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(VISORANDO_GPX),
  });
  await expect.poll(async () => (await snapshot(page)).planned.routes.length).toBe(1);

  // Clic sur supprimer : la modale nomme le tracé, dit les trajets qui le
  // suivent et la suppression définitive ; rien n'est supprimé avant.
  await page.locator('.parcours-planned-delete').click();
  const modal = page.locator('.gcm-confirm-modal.show');
  await expect(modal).toBeVisible();
  await expect(modal.locator('.gcm-confirm-title')).toHaveText('Supprimer le tracé prévu');
  await expect(modal.locator('.gcm-confirm-message')).toContainText('Le tour du vieux pont');
  await expect(modal.locator('.gcm-confirm-message')).toContainText('2 trajets');
  await expect(modal.locator('.gcm-confirm-message')).toContainText('définitive');
  await expect(modal.locator('[data-gcm-role="confirm"]')).toHaveClass(/btn-danger/);
  expect((await snapshot(page)).planned.routes).toHaveLength(1);

  // Annuler : le tracé est conservé, ses trajets aussi.
  await modal.locator('[data-gcm-role="cancel"]').click();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  expect((await snapshot(page)).planned.routes).toHaveLength(1);
  expect(Object.keys((await snapshot(page)).planned.legs)).toHaveLength(2);

  // Confirmer : le tracé est supprimé.
  await page.locator('.parcours-planned-delete').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).planned.routes.length).toBe(0);
  expect(errors).toEqual([]);
});
