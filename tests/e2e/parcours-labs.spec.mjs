// Page Parcours : section « Adventure Lab » de l'onglet Données › Enrichir
// (docs/parcours.md). La page pose une demande de collecte limitée aux
// dates du parcours ; le favori « Lab Caches » la lit dans
// /api/labs/receive/state et n'envoie que les étapes trouvées à ces dates.
// Son export est simulé ici : posté sur /api/labs/receive avec l'en-tête de
// la demande, comme le ferait le favori. Les étapes y portent déjà leur
// position : aucune requête vers lab2gpx (service public) n'est émise.
//
// Les Lab Caches vivent hors de /clear_database : vidées en entrée et en
// sortie, comme `labs_auto_fetch_coords` (préférence globale) remise à sa
// valeur d'origine.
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
  showEnrichView,
  snapshot,
} from './parcours-helpers.mjs';

let parcours;
let autoFetchBefore;

test.beforeEach(async ({ page, request }) => {
  autoFetchBefore = (await (await request.get('/api/settings')).json()).labs_auto_fetch_coords;
  // Un import sans demande suit l'option globale : coupée, aucune étape sans
  // position ne part vers lab2gpx.
  await request.put('/api/settings', { data: { labs_auto_fetch_coords: false } });
  await request.post('/api/labs/clear');
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  parcours = await createWeekend(request);
});

test.afterEach(async ({ request }) => {
  // Une demande restée en place serait servie au favori des specs suivants.
  await request.delete(`/api/parcours/${parcours.id}/labs/collect`);
  await request.post('/api/labs/clear');
  await cleanUp(request);
  await request.put('/api/settings', { data: { labs_auto_fetch_coords: autoFetchBefore !== false } });
});

async function receiveToken(request) {
  const js = (await (await request.get('/api/labs/bookmarklet')).json()).bookmarklet;
  return /TOKEN\s*=\s*"([^"]+)"/.exec(js)[1];
}

// Export « mygcflow-lab-finds » tel que le favori l'envoie, positions
// comprises quand `placed` (près d'Annecy, comme les trouvailles).
function labFinds(stages, placed = true) {
  return {
    format: 'mygcflow-lab-finds',
    schema_version: 1,
    exported_at: new Date().toISOString(),
    account: { username: null },
    source: 'labs.geocaching.com/logs',
    coverage: 'partial',
    discoveries: stages.map(([n, day, time], i) => ({
      adventure_id: `e2e1ab00-0000-4000-8000-00000000000${n}`,
      stage_id: `e2e1ab00-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
      adventure_title: `Aventure ${n}`,
      stage_title: `Étape ${n}`,
      found_date: day,
      found_at: `${day}T${time}:00+02:00`,
      date_precision: 'instant',
      date_basis: 'source_offset',
      latitude: placed ? 45.9 + i * 0.002 : null,
      longitude: placed ? 6.12 + i * 0.002 : null,
      coordinate_scope: placed ? 'stage' : null,
      log_id: 7000 + n,
      is_archived: false,
      adventure_is_archived: false,
    })),
  };
}

function labsSnapshot(page) {
  return page.evaluate(() => window.getParcoursLabsSnapshot());
}

test('demande limitée aux dates du parcours, étapes reçues puis ajoutées', async ({ page, request }) => {
  const errors = collectErrors(page);
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  const stopsBefore = (await snapshot(page)).stopCount;
  const card = page.locator('#parcoursLabsCard');
  await showEnrichView(page);
  await expect(card).toBeVisible();
  // Section repliée : le compte reste lisible dans son en-tête.
  await expect(page.locator('#parcoursLabsHint')).toHaveText('Aucune étape Lab');
  await openEnrichSection(page, 'labs');
  await expect(page.locator('#parcoursLabsSummary')).toContainText('Aucune étape Lab');
  await expect(page.locator('#parcoursLabsExcluded')).toBeHidden();
  await expect(page.locator('#parcoursLabsReady')).toBeHidden();
  // Rien en cours, rien à placer : ni spinner ni bouton lab2gpx (`hidden`
  // + `d-flex` sur le même élément les laissait affichés en permanence).
  await expect(page.locator('#parcoursLabsActivity')).toBeHidden();
  await expect(page.locator('#parcoursLabsFetchRow')).toBeHidden();

  // Positions déjà dans l'export : la case peut rester cochée sans appel
  // réseau, mais on la décoche pour vérifier que le choix voyage.
  await page.locator('#parcoursLabsFetchCoords').uncheck();
  await page.locator('#btnParcoursLabsPrepare').click();
  await expect(page.locator('#parcoursLabsReady')).toBeVisible();
  await expect(page.locator('#parcoursLabsChoose')).toBeHidden();
  await expect(page.locator('#parcoursLabsBookmarklet')).toHaveAttribute('href', /^javascript:/);
  await expect(page.locator('#parcoursLabsHint')).toHaveText('Collecte prête : cliquez le favori');

  // Ce que lit le favori avant de collecter.
  const token = await receiveToken(request);
  const state = await (await request.get('/api/labs/receive/state',
    { headers: { 'X-MyGCFlow-Token': token } })).json();
  expect(state.request).toMatchObject({ label: 'Week-end', date_start: '2025-07-12', date_end: '2025-07-13' });
  const asked = (await labsSnapshot(page)).labs.request;
  expect(asked).toMatchObject({ id: state.request.id, fetch_coords: false });

  // Le favori n'envoie que les étapes des dates demandées.
  const response = await request.post('/api/labs/receive', {
    headers: { 'X-MyGCFlow-Token': token, 'X-MyGCFlow-Request': state.request.id,
      'Content-Type': 'application/json' },
    data: labFinds([[1, '2025-07-12', '11:15'], [2, '2025-07-13', '15:40']]),
  });
  expect(response.status()).toBe(202);

  // Import fini : demande retirée, bilan, étapes Lab dans le parcours.
  await expect.poll(async () => (await labsSnapshot(page)).labs?.ready, { timeout: 20_000 }).toBe(2);
  await expect(page.locator('#parcoursLabsReady')).toBeHidden();
  await expect(page.locator('#parcoursLabsStatus')).toHaveText('2 étapes Lab ajoutées au parcours.');
  await expect.poll(async () => (await snapshot(page)).stopCount, { timeout: 20_000 }).toBe(stopsBefore + 2);
  const keys = (await snapshot(page)).days.flatMap((day) => day.keys);
  expect(keys.filter((key) => key.startsWith('lab:'))).toHaveLength(2);
  await expect(page.locator('#parcoursLabsSummary')).toContainText('2 étapes Lab placées');
  await expect.poll(async () => (await labsSnapshot(page)).polling).toBe(false);
  await expect(page.locator('#parcoursLabsActivity')).toBeHidden();
  await expect(page.locator('#parcoursLabsFetchRow')).toBeHidden();
  expect(errors).toEqual([]);
});

test('étapes sans position et Labs exclus du parcours', async ({ page, request }) => {
  const token = await receiveToken(request);
  // Une étape placée, une sans position, une hors des dates.
  const placed = labFinds([[3, '2025-07-12', '10:00']]);
  const unplaced = labFinds([[4, '2025-07-13', '09:30'], [5, '2025-08-02', '09:30']], false);
  for (const data of [placed, unplaced]) {
    const response = await request.post('/api/labs/receive', {
      headers: { 'X-MyGCFlow-Token': token, 'Content-Type': 'application/json' }, data,
    });
    expect(response.status()).toBe(202);
    await expect.poll(async () => (await (await request.get('/api/labs/status')).json()).active_task ?? null,
      { timeout: 20_000 }).toBeNull();
  }
  await request.patch(`/api/parcours/${parcours.id}`, { data: { include_labs: false } });

  await openParcoursPage(page);
  await openEnrichSection(page, 'labs');
  await expect(page.locator('#parcoursLabsSummary')).toContainText('1 étape Lab placée');
  await expect(page.locator('#parcoursLabsSummary')).toContainText('1 sans position');
  await expect(page.locator('#parcoursLabsExcluded')).toBeVisible();
  // Positions demandables pour les seules dates du parcours.
  await expect(page.locator('#parcoursLabsFetchRow')).toBeVisible();
  await expect(page.locator('#parcoursLabsFetchText')).toHaveText('1 étape de ces dates attend sa position.');
  const { labs } = await labsSnapshot(page);
  expect([labs.ready, labs.unresolved, labs.fetchable]).toEqual([1, 1, 1]);
});
