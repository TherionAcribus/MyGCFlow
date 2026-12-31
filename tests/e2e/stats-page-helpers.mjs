// Helpers partagés des specs « Page Statistiques » (stats-page-*.spec.mjs).
//
// Fixture tests/e2e/fixtures/my-finds.gpx : 6 trouvailles du 1ᵉʳ au
// 6 janvier 2026 (3 traditionnelles, 2 multis, 1 événement), toutes en
// France.
//
// Préférences globales partagées par tous les specs du run (AGENTS.md) :
// les tableaux de bord (`dashboards.json`) sont effacés avant chaque test et
// en sortie ; le thème est remis à sa valeur et sa persistance attendue.
import { expect, test, blankTileRoutes } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { importGpx } from './gpx-import.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE = path.join(HERE, 'fixtures', 'my-finds.gpx');
// Logs fictifs de Mes poses (compte 1234567) : 7 caches posées, 12
// trouvailles reçues dont 3 avec un favori.
export const LOGS_FIXTURE = path.join(HERE, '..', 'fixtures', 'gc_logs', 'logs-poses.json');
// Jeu Évolution : 6 caches publiées, archivées le 6/1/2020 (GC1A02) et le
// 8/1/2020 (GC1A05), une archivée sans date (GC1A03) → 3 actives.
export const EVOLUTION_FIXTURE = path.join(HERE, 'fixtures', 'evolution-a.csv');
// Même jeu, avec les relevés de l'export (favoris, trouvailles, altitude,
// Premium, défi) renseignés.
export const READINGS_FIXTURE = path.join(HERE, 'fixtures', 'evolution-readings.csv');

// Ouvre la carte principale et y importe la fixture My Finds. La page
// Statistiques n'a ni carte ni index.js : la remise en place d'une base
// vidée passe donc toujours par la page principale.
export async function importMyFindsFixture(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
}

// Hooks communs des specs /stats : la fixture est importée une fois par
// fichier (contexte manuel → tuiles blanches, cf. AGENTS.md), et les
// tableaux de bord partagés sont effacés avant chaque test puis en sortie.
export function setupStatsPage() {
  test.beforeAll(async ({ browser }, testInfo) => {
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    await blankTileRoutes(context);
    const page = await context.newPage();
    await importMyFindsFixture(page);
    await context.close();
  });

  test.beforeEach(async ({ request }) => {
    expect((await request.delete('/api/dashboards')).ok()).toBeTruthy();
  });

  test.afterAll(async ({ request }) => {
    await request.delete('/api/dashboards');
  });
}

// Date du jour des tests qui nomment l'année en cours : la fixture est datée
// de janvier 2026, et « 2026 (en cours) » n'est vrai ni le 31 décembre (plus
// un jour à venir) ni les années suivantes. À poser AVANT d'ouvrir la page ;
// l'horloge continue d'avancer (les animations d'ECharts la lisent).
export const TODAY = new Date(2026, 10, 15, 12);
export const setToday = (page) => page.clock.setSystemTime(TODAY);

export async function openStats(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/stats', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowStatsReady === true);
  return errors;
}

export const snapshot = (page) => page.evaluate(() => window.getStatsPageSnapshot());
export const savedDoc = async (request) => (await (await request.get('/api/dashboards')).json()).document;
export const card = (page, id) => page.locator(`.stats-card[data-chart-id="${id}"]`);

// Les quatre sorties vivent dans un sous-menu « Exporter » : leurs entrées
// sont invisibles tant qu'il n'est pas ouvert.
export const EXPORT_SUBMENU_ACTIONS = ['export', 'export-svg', 'to-panel', 'video'];

export async function cardAction(page, id, action) {
  const menu = card(page, id).locator('.stats-card-menu');
  await menu.locator('[data-bs-toggle="dropdown"]').click();
  if (EXPORT_SUBMENU_ACTIONS.includes(action)) {
    await menu.locator('.dropdown-submenu > .dropdown-item').click();
  }
  await menu.locator(`[data-action="${action}"]`).click();
}

// Ferme l'éditeur en confirmant la perte des modifications si elle est
// demandée (la fenêtre n'apparaît que s'il y en a, après un délai).
export async function closeEditorDiscarding(page) {
  await page.locator('#statsEditorModal .btn-close').click();
  const confirm = page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]');
  try {
    await confirm.waitFor({ state: 'visible', timeout: 2_000 });
    await confirm.click();
  } catch { /* rien à confirmer : fermeture directe */ }
  await expect(page.locator('#statsEditorModal')).toBeHidden();
}

// Pose un tableau de bord d'un seul graphique et ouvre la page.
export async function openWithChart(page, request, spec, size = 'L') {
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Test', period: { kind: 'all' }, items: [{ size, spec: { id: 'c0ffee', ...spec } }] }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  return { errors, card: (await snapshot(page)).cards[0] };
}

// Menu Tom Select ouvert hors de la modale (rattaché à <body>) : on l'ouvre
// par son API, on clique l'option par sa valeur, on le referme.
// Liste courte : boutons à bascule (le <select> masqué suit) ; sinon menu
// Tom Select.
export async function pickFilter(page, selectId, value) {
  const toggle = page.locator(`[data-filter-row]:has(#${selectId}) [data-filter-value="${value}"]`);
  if (await toggle.count()) {
    await toggle.click();
    return;
  }
  await page.locator(`#${selectId}`).evaluate((el) => el.tomselect.open());
  await page.locator(`.ts-dropdown:visible .option[data-value="${value}"]`).click();
  await page.locator(`#${selectId}`).evaluate((el) => el.tomselect.close());
}

export async function waitTask(request, taskId) {
  await expect.poll(async () => (await (await request.get(`/tasks/${taskId}`)).json()).state,
    { timeout: 30_000 }).toBe('finished');
}

// Les logs vivent hors de /clear_database : vidés en entrée et en sortie.
export async function clearLogs(request) {
  expect((await request.post('/api/logs/clear')).ok()).toBeTruthy();
}

export async function importPosesLogs(request) {
  await clearLogs(request);
  const preview = await request.post('/api/logs/import/preview', {
    multipart: { file: { name: 'logs-poses.json', mimeType: 'application/json', buffer: fs.readFileSync(LOGS_FIXTURE) } },
  });
  expect(preview.ok()).toBeTruthy();
  const { import_token: token } = await preview.json();
  const commit = await request.post('/api/logs/import/commit', { data: { import_token: token } });
  expect(commit.status()).toBe(202);
  await waitTask(request, (await commit.json()).task_id);
}

// Actions des menus du titre : les sorties (imprimer, image, vidéo, fichier)
// vivent dans « Exporter », la gestion des tableaux dans le chevron.
export async function dashboardAction(page, action) {
  const share = ['export-dashboard', 'print-dashboard', 'image-dashboard',
    'copy-image-dashboard', 'video-dashboard'].includes(action);
  await page.locator(share ? '#btnStatsShare' : '#btnStatsDashboards').click();
  await page.locator(`${share ? '#statsShareMenu' : '#statsDashboardMenu'} [data-action="${action}"]`).click();
}
