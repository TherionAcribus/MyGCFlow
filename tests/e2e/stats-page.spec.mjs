// Page « Statistiques » (/stats, docs/page-statistiques.md) : page sans
// carte, en-tête partagé, tableaux de bord de graphiques (lot 1 :
// trouvailles, période globale, galerie de questions, éditeur en phrase).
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
import { openDataSubTab } from './data-subtabs.mjs';
import { arrowDelta, openEdSection, pickChart, tabUntilFocused } from './stats-editor.mjs';
import { wavFile } from './wav.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds.gpx');
// Logs fictifs de Mes poses (compte 1234567) : 7 caches posées, 12
// trouvailles reçues dont 3 avec un favori.
const LOGS_FIXTURE = path.join(HERE, '..', 'fixtures', 'gc_logs', 'logs-poses.json');
// Jeu Évolution : 6 caches publiées, archivées le 6/1/2020 (GC1A02) et le
// 8/1/2020 (GC1A05), une archivée sans date (GC1A03) → 3 actives.
const EVOLUTION_FIXTURE = path.join(HERE, 'fixtures', 'evolution-a.csv');
// Même jeu, avec les relevés de l'export (favoris, trouvailles, altitude,
// Premium, défi) renseignés.
const READINGS_FIXTURE = path.join(HERE, 'fixtures', 'evolution-readings.csv');

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  await blankTileRoutes(context);
  const page = await context.newPage();
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
  await context.close();
});

test.beforeEach(async ({ request }) => {
  expect((await request.delete('/api/dashboards')).ok()).toBeTruthy();
});

test.afterAll(async ({ request }) => {
  await request.delete('/api/dashboards');
});

async function openStats(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/stats', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowStatsReady === true);
  return errors;
}

const snapshot = (page) => page.evaluate(() => window.getStatsPageSnapshot());
const savedDoc = async (request) => (await (await request.get('/api/dashboards')).json()).document;
const card = (page, id) => page.locator(`.stats-card[data-chart-id="${id}"]`);

// Les quatre sorties vivent dans un sous-menu « Exporter » : leurs entrées
// sont invisibles tant qu'il n'est pas ouvert.
const EXPORT_SUBMENU_ACTIONS = ['export', 'export-svg', 'to-panel', 'video'];

async function cardAction(page, id, action) {
  const menu = card(page, id).locator('.stats-card-menu');
  await menu.locator('[data-bs-toggle="dropdown"]').click();
  if (EXPORT_SUBMENU_ACTIONS.includes(action)) {
    await menu.locator('.dropdown-submenu > .dropdown-item').click();
  }
  await menu.locator(`[data-action="${action}"]`).click();
}

// Ferme l'éditeur en confirmant la perte des modifications si elle est
// demandée (la fenêtre n'apparaît que s'il y en a, après un délai).
async function closeEditorDiscarding(page) {
  await page.locator('#statsEditorModal .btn-close').click();
  const confirm = page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]');
  try {
    await confirm.waitFor({ state: 'visible', timeout: 2_000 });
    await confirm.click();
  } catch { /* rien à confirmer : fermeture directe */ }
  await expect(page.locator('#statsEditorModal')).toBeHidden();
}

// ---------------------------------------------------------------------------
// Page et en-tête
// ---------------------------------------------------------------------------

test('le lien de l\'en-tête mène à la page Statistiques, sans carte', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);

  await page.locator('#linkStatsMode').click();
  await expect(page).toHaveURL(/\/stats$/);
  await page.waitForFunction(() => window.mygcflowStatsReady === true);

  await expect(page.locator('#linkStatsMode')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#linkMainMode')).not.toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#statsDashboard')).toBeVisible();
  await expect(page.locator('#map')).toHaveCount(0);
  expect(await page.evaluate(() => typeof window.ol)).toBe('undefined');

  await page.locator('#linkPosesMode').click();
  await expect(page).toHaveURL(/\/poses$/);
});

test('ECharts est servi en local et dessine avec la locale de l\'interface', async ({ page }) => {
  const errors = await openStats(page);
  const snap = await snapshot(page);
  expect(snap.echartsVersion).toBe('6.1.0');
  const lang = await page.evaluate(() => document.documentElement.lang);
  expect(snap.locale).toBe(lang.startsWith('fr') ? 'FR' : lang.startsWith('de') ? 'DE' : 'EN');
  expect(errors).toEqual([]);
});

test('le sélecteur d\'apparence de l\'en-tête fonctionne sur la page', async ({ page, request }) => {
  const errors = await openStats(page);
  const select = page.locator('#appHeaderTheme');
  const original = await select.inputValue();
  try {
    await select.selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
    await expect(page.locator('#appHeaderThemeIcon')).toHaveClass(/ti-moon/);
    await expect.poll(async () => (await (await request.get('/api/settings')).json()).theme).toBe('dark');
    await select.selectOption('light');
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
  } finally {
    await select.selectOption(original);
    await expect.poll(async () => (await (await request.get('/api/settings')).json()).theme).toBe(original);
  }
  // Les graphiques ont été redessinés aux couleurs de chaque thème sans erreur.
  expect(errors).toEqual([]);
});

test('« Quitter » demande confirmation puis remplace la page (app_quit.js)', async ({ page }) => {
  // Le bouton n'est rendu que sous launcher.py : on appelle le module
  // directement, et /api/quit est intercepté pour ne pas arrêter le serveur.
  let quitBody = null;
  await page.route('**/api/quit', async (route) => {
    quitBody = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
  });
  await openStats(page);
  await page.evaluate(async () => (await import('/static/js/app_quit.js')).quitApp());
  const modal = page.locator('.gcm-confirm-modal');
  await expect(modal).toBeVisible();
  await modal.locator('[data-gcm-role="confirm"]').click();
  await expect(page.locator('body h2')).toHaveText(/^(MyGCFlow est fermé|MyGCFlow is closed)$/);
  expect(quitBody).toEqual({ force: false });
});

test('le lien Statistiques garde un nom accessible en fenêtre étroite', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 800 });
  await openStats(page);
  const link = page.locator('#linkStatsMode');
  await expect(link.locator('.app-mode-label')).toBeHidden();
  await expect(link).toHaveAttribute('aria-label', /^(Statistiques|Statistics)$/);
});

// ---------------------------------------------------------------------------
// Tableau de bord
// ---------------------------------------------------------------------------

test('première visite : un tableau de bord prêt à lire, enregistré', async ({ page, request }) => {
  const errors = await openStats(page);
  await expect(page.locator('#statsDashboard')).toBeVisible();
  const snap = await snapshot(page);
  expect(snap.rows).toBe(6);
  expect(snap.cards.map((c) => c.chart)).toEqual(['number', 'number', 'number', 'bar', 'area', 'line', 'donut', 'bar']);
  expect(snap.cards.every((c) => c.rendered)).toBe(true);
  await expect(page.locator('.stats-card')).toHaveCount(8);
  await expect(page.locator('.stats-number-value').first()).toHaveText('6');

  const byYear = snap.cards[3];
  expect(byYear.keys).toEqual([2026]);
  expect(byYear.series).toEqual([[6]]);
  const types = snap.cards[6];
  expect(types.keys).toEqual(['Traditional Cache', 'Multi-cache', 'Event Cache']);
  expect(types.series).toEqual([[3, 2, 1]]);
  await expect(page.locator('#statsDataNote')).toContainText('6');

  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(8);
  expect(errors).toEqual([]);
});

test('période globale : les graphiques suivent, sauf ceux qui ont la leur', async ({ page, request }) => {
  await openStats(page);
  // Le menu propose tout, les 12 derniers mois, l'année en cours et les
  // années des données.
  const labels = await page.locator('#statsGlobalPeriod option').allTextContents();
  expect(labels).toEqual(expect.arrayContaining(['Cette année', 'Ce mois-ci', 'Les 12 derniers mois']));
  await page.locator('#statsGlobalPeriod').selectOption({ label: 'Cette année' });
  await expect(page.locator('.stats-card').first().locator('.stats-number-caption')).toHaveText('Cette année');
  await expect(page.locator('.stats-number-value').first()).toHaveText('6');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.period).toEqual({ kind: 'current', unit: 'year' });

  // Une année sans trouvaille (posée dans le document : le menu ne propose
  // que les années des données) : zéro et une note, sauf pour « Ma
  // meilleure année », qui porte sa propre période (tout l'historique).
  const doc = await savedDoc(request);
  doc.dashboards[0].period = { kind: 'year', year: 2025 };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  await page.reload();
  await page.waitForFunction(() => window.mygcflowStatsReady === true);
  await expect(page.locator('#statsGlobalPeriod')).toHaveValue('{"kind":"year","year":2025}');
  await expect(page.locator('.stats-number-value').first()).toHaveText('0');
  await expect(page.locator('.stats-card').first().locator('.stats-card-note')).toBeVisible();
  const snap = await snapshot(page);
  expect(snap.cards[3].series).toEqual([[6]]);
  await expect(card(page, snap.cards[3].id).locator('.stats-card-period')).toBeVisible();
});

test('période globale « Depuis le début » : tout jusqu\'à la fin de la période choisie', async ({ page, request }) => {
  // Février 2026 : aucune trouvaille dans le mois, les 6 de janvier avant.
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{
    id: 'aaaaaa', name: 'Test', period: { kind: 'month', year: 2026, month: 2 },
    items: [{ size: 'S', spec: { id: 'c0ffee', groupBy: 'none', view: { chart: 'number' } } }],
  }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  const value = card(page, 'c0ffee').locator('.stats-number-value');
  const caption = card(page, 'c0ffee').locator('.stats-number-caption');
  const row = page.locator('#statsGlobalUpToRow');
  const upTo = page.locator('#statsGlobalUpTo');
  await expect(value).toHaveText('0');
  await expect(row).toBeVisible();
  await expect(upTo).not.toBeChecked();

  await upTo.check();
  await expect(value).toHaveText('6');
  await expect(caption).toHaveText('Jusqu\'à fin février 2026');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.period)
    .toEqual({ kind: 'month', year: 2026, month: 2, upTo: true });

  // « Toute la période » : la case disparaît, décochée.
  await page.locator('#statsGlobalPeriod').selectOption({ label: 'Toute la période' });
  await expect(row).toBeHidden();
  await expect(upTo).not.toBeChecked();
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.period).toEqual({ kind: 'all' });
  // Sous le chiffre, la période est nommée par ses années, pas « Toute la
  // période ».
  await expect(caption).toHaveText(/^\d{4}( – \d{4})?$/);

  // Cette année, depuis le début : tout jusqu'à aujourd'hui.
  await page.locator('#statsGlobalPeriod').selectOption({ label: 'Cette année' });
  await expect(row).toBeVisible();
  await upTo.check();
  await expect(caption).toHaveText('Jusqu\'à aujourd\'hui');
  await expect(value).toHaveText('6');

  // Rechargement : menu et case relus du document.
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.period)
    .toEqual({ kind: 'current', unit: 'year', upTo: true });
  await page.reload();
  await page.waitForFunction(() => window.mygcflowStatsReady === true);
  await expect(page.locator('#statsGlobalPeriod')).toHaveValue('{"kind":"current","unit":"year"}');
  await expect(upTo).toBeChecked();
  expect(errors).toEqual([]);
});

test('éditeur : « Depuis le début » pour la période propre d\'un graphique', async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'none', view: { chart: 'number' } }, 'S');
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // Période du tableau de bord : c'est sa case qui décide.
  await expect(page.locator('#statsEdUpToRow')).toBeHidden();

  // Ce mois-ci (novembre 2026 ou après) : aucune trouvaille ; depuis le
  // début : les 6 de janvier 2026.
  await page.locator('#statsEdPeriod').selectOption({ label: 'Ce mois-ci' });
  await expect(page.locator('#statsEdUpToRow')).toBeVisible();
  await page.locator('#statsEdUpTo').check();
  await expect.poll(async () => (await snapshot(page)).editor.spec.periods)
    .toEqual([{ kind: 'current', unit: 'month', upTo: true }]);
  await page.locator('#btnStatsEdSave').click();

  await expect(card(page, 'c0ffee').locator('.stats-number-value')).toHaveText('6');
  await expect(card(page, 'c0ffee').locator('.stats-card-period')).toHaveText('Jusqu\'à aujourd\'hui');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[0]?.spec?.periods)
    .toEqual([{ kind: 'current', unit: 'month', upTo: true }]);
  expect(errors).toEqual([]);
});

test('galerie : une question ajoute son graphique, qui survit au rechargement', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  const gallery = page.locator('#statsGalleryModal');
  await expect(gallery).toBeVisible();
  // Questions de la famille « Mes données » seulement (pas celles d'Évolution),
  // plus « Graphique personnalisé » et « Image ».
  await expect(gallery.locator('[data-question]')).toHaveCount(82);
  await expect(gallery.locator('#statsGallerySection-custom [data-question]')).toHaveCount(2);
  await expect(gallery.locator('.stats-gallery-heading')).toHaveCount(14);
  await expect(gallery.locator('[data-question^="evo_"]')).toHaveCount(0);
  await gallery.locator('[data-question="weekdays"]').click();
  await expect(gallery).toBeHidden();

  await expect(page.locator('.stats-card')).toHaveCount(9);
  let snap = await snapshot(page);
  const added = snap.cards.at(-1);
  expect(added.groupBy).toBe('weekday');
  expect(added.keys).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(added.series[0].reduce((a, b) => a + b, 0)).toBe(6);

  await page.reload();
  await page.waitForFunction(() => window.mygcflowStatsReady === true);
  snap = await snapshot(page);
  expect(snap.cards.length).toBe(9);
  expect(snap.cards.at(-1).id).toBe(added.id);
  expect(errors).toEqual([]);
});

test('éditeur : la phrase se recale, l\'aperçu suit, l\'enregistrement remplace le graphique', async ({ page, request }) => {
  const errors = await openStats(page);
  const first = (await snapshot(page)).cards[0];
  await cardAction(page, first.id, 'edit');
  const editor = page.locator('#statsEditorModal');
  await expect(editor).toBeVisible();

  // Jours de cache, au total : chiffre clé — la section « Objectif » est
  // là (un chiffre clé qui compte en a un), sa propre section. Le titre
  // vit dans le cadre d'aperçu : c'est le champ #statsEdTitle lui-même.
  await expect(page.locator('#statsEdTitle')).toHaveValue('Nombre de trouvailles');
  await expect(page.locator('#statsEdGoalSection')).toBeVisible();
  await page.locator('#statsEdMeasure').selectOption('distinct:days');
  await expect(page.locator('#statsEdPreviewNumber .stats-number-value')).toHaveText('6');
  // Le titre de la question ne décrit plus le graphique : il redevient
  // automatique (vide, le titre par défaut en indication).
  await expect(page.locator('#statsEdTitle')).toHaveValue('');
  await expect(page.locator('#statsEdTitle')).toHaveAttribute('placeholder', 'Jours de cache');

  // Un cumul n'accepte que des regroupements dans le temps.
  await page.locator('#statsEdMeasure').selectOption('cumulative:all');
  await expect(page.locator('#statsEdGroupBy option[value="cache_type"]')).toBeDisabled();
  await expect(page.locator('#statsEdGroupBy')).toHaveValue('month');

  // Par jour de la semaine, en barres — pas d'objectif possible pour des
  // barres par catégories : la section disparaît entièrement.
  await page.locator('#statsEdMeasure').selectOption('count');
  await page.locator('#statsEdGroupBy').selectOption('weekday');
  await expect(page.locator('#statsEdGoalSection')).toBeHidden();
  await expect(page.locator('#statsEdChart [data-chart="number"]')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'bar');
  await expect(page.locator('#statsEdPreview canvas')).toHaveCount(1);
  // Le chiffre clé devenu graphique quitte la petite taille — la taille se
  // règle dans la section « Dans le tableau de bord » (fermée en modification).
  await openEdSection(page, 'statsEdCardSection');
  await expect(page.locator('#statsEdSize')).toHaveValue('M');
  await page.locator('#statsEdTitle').fill('Mes jours');
  await page.locator('#statsEdSize').selectOption('L');
  await page.locator('#btnStatsEdSave').click();
  await expect(editor).toBeHidden();

  const edited = (await snapshot(page)).cards[0];
  expect(edited.id).toBe(first.id);
  expect(edited).toMatchObject({ chart: 'bar', groupBy: 'weekday', measure: 'count', title: 'Mes jours', size: 'L' });
  await expect(card(page, first.id).locator('.stats-card-title')).toHaveText('Mes jours');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[0]?.spec?.groupBy).toBe('weekday');
  expect(errors).toEqual([]);
});

test("éditeur : une réparation de la normalisation est dite et marquée, puis la note s'efface", async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'cache_type', view: { chart: 'bar' } });
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // À l'ouverture : aucune note — rien n'a encore été réparé, le premier
  // recalage du formulaire ne passe pas par onEditorChange.
  await expect(page.locator('#statsEdRepairNote')).toBeHidden();

  // Un cumul ne suit pas « par type de cache » : le regroupement est recalé
  // sur le temps — dit dans la note, marqué d'un bref flash sur le menu.
  await page.locator('#statsEdMeasure').selectOption('cumulative:all');
  const note = page.locator('#statsEdRepairNote');
  await expect(page.locator('#statsEdGroupBy')).toHaveClass(/stats-ed-flash/);
  await expect(note).toBeVisible();
  await expect(note).toContainText('par mois');
  await expect(note).toContainText('un cumul suit le temps');
  await expect(page.locator('#statsEdGroupBy')).toHaveValue('month');
  // Le flash ne dure que 1,2 s.
  await expect(page.locator('#statsEdGroupBy')).not.toHaveClass(/stats-ed-flash/, { timeout: 5000 });

  // Un changement sans réparation efface la note (cumul « depuis toujours »
  // → « de la période » : le regroupement par mois reste valable).
  await page.locator('#statsEdMeasure').selectOption('cumulative');
  await expect(note).toBeHidden();
  expect(errors).toEqual([]);
});

test('éditeur : « au total » passe en chiffre clé, dit dans la note', async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'month', view: { chart: 'line' } });
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdRepairNote')).toBeHidden();

  // Le type suit le regroupement sans geste sur lui : chiffre clé, dit —
  // le sélecteur visuel reflète le repli.
  await page.locator('#statsEdGroupBy').selectOption('none');
  const note = page.locator('#statsEdRepairNote');
  await expect(note).toBeVisible();
  await expect(note).toContainText('chiffre clé');
  await expect(note).toContainText('au total');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'number');

  // Retour à un regroupement dans le temps : repli en barres, dit aussi.
  await page.locator('#statsEdGroupBy').selectOption('month');
  await expect(note).toContainText('barres');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'bar');
  expect(errors).toEqual([]);
});

test("éditeur : l'aide des regroupements grisés paraît avec une mesure qui en exclut", async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'cache_type', view: { chart: 'bar' } });
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // « le nombre » : tous les regroupements des trouvailles sont permis — pas d'aide.
  await expect(page.locator('#statsEdGroupByHint')).toBeHidden();
  // Un cumul exclut les caractéristiques : des entrées grisées, expliquées.
  await page.locator('#statsEdMeasure').selectOption('cumulative:all');
  await expect(page.locator('#statsEdGroupByHint')).toBeVisible();
  await expect(page.locator('#statsEdGroupByHint')).toHaveText(/grisés/);
  await page.locator('#statsEdMeasure').selectOption('count');
  await expect(page.locator('#statsEdGroupByHint')).toBeHidden();
  expect(errors).toEqual([]);
});

test('éditeur : annuler ne change rien', async ({ page }) => {
  await openStats(page);
  const before = (await snapshot(page)).cards[3];
  await cardAction(page, before.id, 'edit');
  await page.locator('#statsEdGroupBy').selectOption('weekday');
  // Modifications non enregistrées : fermer demande confirmation.
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toContainText('Fermer sans enregistrer les modifications ?');
  // Refuser la fermeture garde l'éditeur et le formulaire.
  await confirm.locator('[data-gcm-role="cancel"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdGroupBy')).toHaveValue('weekday');
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  // Confirmer ferme, sans toucher au graphique.
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  await expect(page.locator('.gcm-confirm-modal')).toBeVisible();
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  const after = (await snapshot(page)).cards[3];
  expect(after.groupBy).toBe(before.groupBy);

  // Sans modification, « Annuler » ferme directement — pas de confirmation.
  await cardAction(page, before.id, 'edit');
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
});

test('éditeur : un titre écrit est conservé à la réédition', async ({ page }) => {
  const errors = await openStats(page);
  const before = (await snapshot(page)).cards[3];
  await cardAction(page, before.id, 'edit');
  await page.locator('#statsEdTitle').fill('Mon titre à moi');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();

  // Réouvert puis mesure changée : le titre posé par l'utilisateur reste —
  // seul celui d'une question de la galerie redevient automatique. Le champ
  // est en tête de l'aperçu : il est lui-même le titre affiché.
  await cardAction(page, before.id, 'edit');
  await expect(page.locator('#statsEdTitle')).toHaveValue('Mon titre à moi');
  await page.locator('#statsEdMeasure').selectOption('distinct:days');
  await expect(page.locator('#statsEdTitle')).toHaveValue('Mon titre à moi');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  await expect(card(page, before.id).locator('.stats-card-title')).toHaveText('Mon titre à moi');
  expect(errors).toEqual([]);
});

test('graphique personnalisé depuis la galerie', async ({ page }) => {
  await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await page.locator('#statsGalleryModal [data-question="custom"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEditorTitle')).toHaveText(/Nouveau graphique|New chart/);
  await page.locator('#statsEdGroupBy').selectOption('cache_type');
  await pickChart(page, 'donut');
  // Un anneau colore chaque part : au-delà de 7 valeurs, « Autres » —
  // le champ « Nombre de valeurs affichées » est borné et le dit (section
  // « Valeurs et tri »).
  await openEdSection(page, 'statsEdValuesSection');
  await expect(page.locator('#statsEdTop')).toHaveAttribute('max', '7');
  await expect(page.locator('#statsEdTopHint')).toContainText('7');
  await page.locator('#btnStatsEdSave').click();
  const added = (await snapshot(page)).cards.at(-1);
  expect(added).toMatchObject({ chart: 'donut', groupBy: 'cache_type' });
  expect(added.series).toEqual([[3, 2, 1]]);
});

test('éditeur : tous les types visibles, les incompatibles atténués avec leur raison', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await page.locator('#statsGalleryModal [data-question="custom"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();

  // Regroupement « par année » : les douze types sont là, mais seuls
  // barres, courbe et aire sont disponibles — les autres, atténués,
  // portent la raison en bulle.
  await page.locator('#statsEdGroupBy').selectOption('year');
  await expect(page.locator('#statsEdChart [data-chart]')).toHaveCount(12);
  await expect(page.locator('#statsEdChart [data-chart]:not([aria-disabled])')).toHaveCount(3);
  for (const chart of ['donut', 'number', 'calendar', 'radar', 'map', 'challenge', 'heatmap', 'bump', 'lifeline']) {
    const button = page.locator(`#statsEdChart [data-chart="${chart}"]`);
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).not.toHaveAttribute('title', '');
  }
  // Un clic sur un type indisponible ne change rien (force : Playwright
  // refuse de cliquer un élément aria-disabled, justement parce qu'il le
  // lit comme indisponible).
  await page.locator('#statsEdChart [data-chart="donut"]').click({ force: true });
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'bar');

  // « Par type de cache » débloque l'anneau : cliqué, l'aperçu devient un
  // anneau et la valeur du sélecteur suit.
  await page.locator('#statsEdGroupBy').selectOption('cache_type');
  const donut = page.locator('#statsEdChart [data-chart="donut"]');
  await expect(donut).not.toHaveAttribute('aria-disabled', 'true');
  await donut.click();
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'donut');
  await expect(donut).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => page.evaluate(() => {
    const chart = window.echarts.getInstanceByDom(document.getElementById('statsEdPreview'));
    return chart?.getOption()?.series?.[0]?.type ?? null;
  })).toBe('pie');
  expect(errors).toEqual([]);
});

test('éditeur : les flèches choisissent le type disponible suivant, en sautant les grisés', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await page.locator('#statsGalleryModal [data-question="custom"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // À la fin de la transition d'ouverture, la prison à focus de Bootstrap
  // focalise la modale elle-même — une seule fois. Sans attendre ce vol de
  // focus, la flèche part tantôt sur un bouton, tantôt sur la modale (qui
  // l'ignore), ou le focus rendu à l'anneau est repris juste après.
  await expect(page.locator('#statsEditorModal')).toBeFocused();

  // « Par type de cache » : seuls barres, anneau et radar sont disponibles.
  // Une flèche depuis les barres choisit l'anneau — courbe et aire,
  // indisponibles, sont sautées.
  await page.locator('#statsEdGroupBy').selectOption('cache_type');
  const bar = page.locator('#statsEdChart [data-chart="bar"]');
  await expect(bar).toHaveAttribute('aria-checked', 'true');
  await bar.focus();
  await page.keyboard.press('ArrowRight');
  const donut = page.locator('#statsEdChart [data-chart="donut"]');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'donut');
  await expect(donut).toBeFocused();
  await expect.poll(() => page.evaluate(() => {
    const chart = window.echarts.getInstanceByDom(document.getElementById('statsEdPreview'));
    return chart?.getOption()?.series?.[0]?.type ?? null;
  })).toBe('pie');
  // Encore une flèche : le radar ; en sens inverse, retour à l'anneau.
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'radar');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'donut');
  // En boucle : depuis les barres, la flèche gauche passe au radar.
  await pickChart(page, 'bar');
  await page.locator('#statsEdChart [data-chart="bar"]').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'radar');
  expect(errors).toEqual([]);
});

test('éditeur : chaque type du sélecteur a son icône (sous-ensemble Tabler)', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await page.locator('#statsGalleryModal [data-question="custom"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // Une icône absente du sous-ensemble n'a pas de glyphe : le <i> reste
  // vide, de largeur nulle, sans erreur (AGENTS.md, « Icônes »).
  const widths = await page.locator('#statsEdChart [data-chart] i.ti').evaluateAll((icons) => icons.map((icon) => ({
    cls: icon.className,
    width: icon.getBoundingClientRect().width,
  })));
  expect(widths.length).toBe(12);
  for (const { cls, width } of widths) {
    expect(width, `icône rendue pour ${cls}`).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});

test('galerie : la recherche filtre les questions et leurs sections', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  const cards = page.locator('#statsGalleryList .stats-gallery-card');
  const total = await cards.count();
  expect(total).toBeGreaterThan(10);
  const visibleCards = page.locator('#statsGalleryList .stats-gallery-card:visible');

  // « dnf » : seules les questions qui en parlent restent, sans leur section
  // vide ; la casse ne compte pas.
  await page.locator('#statsGallerySearch').fill('dnf');
  const count = await visibleCards.count();
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(total);
  await expect(visibleCards.filter({ hasText: /dnf/i })).toHaveCount(count);
  const sections = page.locator('#statsGalleryList .stats-gallery-section');
  expect(await page.locator('#statsGalleryList .stats-gallery-section:visible').count()).toBeLessThan(await sections.count());

  // Mots-clés hors du texte affiché : « matrice » trouve la grille D/T ;
  // ponctuation ignorée et chaque mot requis (« grille dt »).
  await page.locator('#statsGallerySearch').fill('Matrice');
  await expect(visibleCards.filter({ hasText: 'Ma grille D/T' })).toHaveCount(1);
  await expect(visibleCards.filter({ hasText: 'Mon calendrier 366' })).toHaveCount(0);
  await page.locator('#statsGallerySearch').fill('grille dt');
  await expect(visibleCards.filter({ hasText: 'Ma grille D/T' })).toHaveCount(1);
  await expect(visibleCards.filter({ hasText: 'Ma grille Jasmer' })).toHaveCount(0);

  // Aucune correspondance : tout masqué ; vider le champ rend tout.
  await page.locator('#statsGallerySearch').fill('zorglub');
  await expect(visibleCards).toHaveCount(0);
  await page.locator('#statsGallerySearch').fill('');
  expect(await visibleCards.count()).toBe(total);
  await page.locator('#statsGalleryModal .btn-close').click();
  expect(errors).toEqual([]);
});

test('galerie : rubriques en pastilles, saut direct, questions déjà dans le tableau repérées', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await expect(page.locator('#statsGalleryModal')).toBeVisible();
  const sections = page.locator('#statsGalleryList .stats-gallery-section');
  const chips = page.locator('#statsGalleryNav .stats-gallery-chip');
  // Une pastille par rubrique, avec son nombre de questions.
  await expect(chips).toHaveCount(await sections.count());
  // (« Partir de zéro » : graphique personnalisé et image.)
  await expect(chips.first()).toHaveText(/^Partir de zéro\s*2$/);

  // Tableau par défaut : ses questions de départ sont repérées, les autres non.
  await expect.poll(async () => (await snapshot(page)).gallery.filter((g) => g.added).map((g) => g.id).sort())
    .toEqual(['ahead', 'by_year', 'countries_count', 'days', 'months', 'progress', 'total', 'types']);
  const total = page.locator('#statsGalleryList [data-question="total"]');
  await expect(total.locator('.stats-gallery-added')).toHaveText('Déjà dans le tableau');
  await expect(page.locator('#statsGalleryList [data-question="best_day"] .stats-gallery-added')).toHaveCount(0);

  // Saut vers « Séries et records » : la rubrique arrive sous la barre
  // collante (recherche + pastilles toujours visibles), focus sur sa
  // première question.
  const records = page.locator('#statsGallerySection-records');
  await chips.filter({ hasText: 'Séries et records' }).click();
  await expect.poll(async () => {
    const [top, section] = await Promise.all([
      page.locator('.stats-gallery-top').boundingBox(), records.boundingBox()]);
    return Math.abs(section.y - (top.y + top.height));
  }).toBeLessThan(24);
  await expect(page.locator('#statsGallerySearch')).toBeInViewport();
  expect(await page.evaluate(() => document.activeElement?.closest('.stats-gallery-section')?.id))
    .toBe('statsGallerySection-records');

  // La recherche masque les pastilles des rubriques vides, recompte les autres.
  await page.locator('#statsGallerySearch').fill('dnf');
  const shown = page.locator('#statsGalleryNav .stats-gallery-chip:visible');
  expect(await shown.count()).toBe(await page.locator('#statsGalleryList .stats-gallery-section:visible').count());
  expect(await shown.count()).toBeLessThan(await chips.count());
  await page.locator('#statsGalleryModal .btn-close').click();
  expect(errors).toEqual([]);
});

test('supprimer, déplacer, dupliquer un graphique', async ({ page, request }) => {
  await openStats(page);
  let cards = (await snapshot(page)).cards;

  await cardAction(page, cards[1].id, 'before');
  let now = (await snapshot(page)).cards;
  expect(now.slice(0, 2).map((c) => c.id)).toEqual([cards[1].id, cards[0].id]);

  await cardAction(page, now[0].id, 'duplicate');
  now = (await snapshot(page)).cards;
  expect(now.length).toBe(9);
  expect(now[1].groupBy).toBe(now[0].groupBy);
  expect(now[1].id).not.toBe(now[0].id);

  const victim = now[2].id;
  await cardAction(page, victim, 'delete');
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(card(page, victim)).toHaveCount(0);
  cards = (await snapshot(page)).cards;
  expect(cards.length).toBe(8);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(8);
});

test('exporter un graphique en image', async ({ page }) => {
  await openStats(page);
  const target = (await snapshot(page)).cards[3];
  const menu = card(page, target.id).locator('.stats-card-menu');
  await menu.locator('[data-bs-toggle="dropdown"]').click();
  // Les sorties sont groupées dans un sous-menu « Exporter » : invisibles
  // tant qu'il n'est pas ouvert, cliquables ensuite.
  await expect(menu.locator('[data-action="export"]')).toBeHidden();
  await menu.locator('.dropdown-submenu > .dropdown-item').click();
  const png = menu.locator('[data-action="export"]');
  await expect(png).toBeVisible();
  const download = page.waitForEvent('download');
  await png.click();
  expect((await download).suggestedFilename()).toBe(`${target.title}.png`);
});

test('renommer le tableau de bord', async ({ page, request }) => {
  await openStats(page);
  await page.locator('#btnStatsRename').click();
  await page.locator('#statsRenameInput').fill('  Mes années\nde cache ');
  await page.locator('#statsRenameForm button[type="submit"]').click();
  await expect(page.locator('#statsDashboardName')).toHaveText('Mes années de cache');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.name).toBe('Mes années de cache');
});

// ---------------------------------------------------------------------------
// Comparer (lot 2)
// ---------------------------------------------------------------------------

// Pose un tableau de bord d'un seul graphique et ouvre la page.
async function openWithChart(page, request, spec, size = 'L') {
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Test', period: { kind: 'all' }, items: [{ size, spec: { id: 'c0ffee', ...spec } }] }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  return { errors, card: (await snapshot(page)).cards[0] };
}

test('« Suis-je en avance sur l\'an dernier ? » : deux cumuls superposés jour après jour', async ({ page }) => {
  const errors = await openStats(page);
  const ahead = (await snapshot(page)).cards[5];
  expect(ahead).toMatchObject({ chart: 'line', groupBy: 'day_of_year', measure: 'cumulative', align: 'calendar', toDate: false });
  expect(ahead.keys.length).toBe(366);
  expect(ahead.periods).toEqual(['2026 (en cours)', '2025']);
  // 2026 : 1 trouvaille le 1er janvier… 6 le 6 ; rien en 2025.
  expect(ahead.series[0].slice(0, 7)).toEqual([1, 2, 3, 4, 5, 6, 6]);
  expect(ahead.series[1][0]).toBe(0);
  // Après aujourd'hui : pas de valeur pour l'année en cours.
  expect(ahead.series[0][365]).toBeNull();
  // Pastille : les périodes nommées par ce qu'elles couvrent, pas par leur règle.
  await expect(card(page, ahead.id).locator('.stats-card-period')).toHaveText('2026 vs 2025');
  // Période propre : épinglée (ne suit pas le menu « Période »), dit à
  // l'oreille par l'icône, expliqué en bulle.
  const pin = card(page, ahead.id).locator('.stats-card-period.is-own .ti-pin');
  await expect(pin).toBeVisible();
  await expect(pin).toHaveAttribute('aria-label', 'Période propre à ce graphique');
  await expect(card(page, ahead.id).locator('.stats-card-period')).toHaveAttribute('title', /ne suit pas le menu « Période »/);
  // Bilan en clair : le cumul d'aujourd'hui, comparé au même jour de 2025 (vide).
  const today = ahead.series[0].filter((v) => v !== null).at(-1);
  const verdict = card(page, ahead.id).locator('.stats-card-verdict');
  await expect(verdict).toBeVisible();
  await expect(verdict.locator('strong')).toHaveText(`2026 à ce jour : ${today}`);
  await expect(verdict).toContainText(`+${today} par rapport au `);
  await expect(verdict.locator('.ti-trending-up')).toBeVisible();
  expect(errors).toEqual([]);
});

test('infobulle : l\'aide de clic sur une carte du tableau, pas en présentation', async ({ page }) => {
  const errors = await openStats(page);
  // « Ma meilleure année » : barres par année, cliquables (filtrer ou carte).
  const best = (await snapshot(page)).cards[3];
  expect(best).toMatchObject({ chart: 'bar', groupBy: 'year' });
  const tooltipOf = (selector) => page.evaluate((sel) => {
    const chart = window.echarts.getInstanceByDom(document.querySelector(sel));
    const params = [{ dataIndex: 0, seriesIndex: 0, value: 1, color: '#000', axisValueLabel: 'x' }];
    return chart.getOption().tooltip[0].formatter(params);
  }, selector);
  expect(await tooltipOf(`.stats-card[data-chart-id="${best.id}"] .stats-chart`))
    .toContain('Cliquer : filtrer le tableau ou voir sur la carte');
  // Présentation : le clic n'y agit pas, l'aide n'y est pas.
  await cardAction(page, best.id, 'present');
  await expect(page.locator('#statsPresent')).toBeVisible();
  await expect(page.locator('#statsPresentVerdict')).toBeHidden();
  expect(await tooltipOf('#statsPresentBody .stats-chart')).not.toContain('Cliquer');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('barre : boutons à la hauteur du menu Période, icône séparée du texte, Actualiser carré', async ({ page }) => {
  const errors = await openStats(page);
  const metrics = await page.evaluate(() => {
    const select = document.getElementById('statsGlobalPeriod').getBoundingClientRect().height;
    const buttons = ['btnStatsFilters', 'btnStatsRefresh', 'btnStatsPresent', 'btnStatsShare', 'btnStatsAddChart']
      .map((id) => {
        const button = document.getElementById(id);
        const icon = button.querySelector('.ti').getBoundingClientRect();
        // Début du texte : premier nœud texte non vide après l'icône.
        const text = [...button.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
        let gap = null;
        if (text) {
          const range = document.createRange();
          range.selectNodeContents(text);
          const first = [...range.getClientRects()].find((r) => r.width > 0);
          gap = first.left - icon.right;
        }
        const r = button.getBoundingClientRect();
        return { id, height: r.height, width: r.width, gap };
      });
    return { select, buttons };
  });
  for (const b of metrics.buttons) {
    expect(Math.round(b.height), b.id).toBe(Math.round(metrics.select));
    if (b.gap !== null) expect(b.gap, b.id).toBeGreaterThanOrEqual(3);
  }
  const refresh = metrics.buttons.find((b) => b.id === 'btnStatsRefresh');
  expect(Math.round(refresh.width)).toBe(Math.round(refresh.height));
  expect(errors).toEqual([]);
});

test('éditeur : l\'aperçu reste en vue quand le formulaire défile', async ({ page }) => {
  const errors = await openStats(page);
  const best = (await snapshot(page)).cards[3];
  await cardAction(page, best.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // Toutes les sections dépliées : la colonne est à sa plus grande hauteur.
  for (const section of ['statsEdFiltersSection', 'statsEdValuesSection', 'statsEdOptions', 'statsEdGoalSection', 'statsEdCardSection']) {
    await openEdSection(page, section);
  }
  const body = page.locator('#statsEditorModal .modal-body');
  // Le formulaire déplié dépasse la fenêtre : il défile jusqu'en bas.
  const scrolled = await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(100);
  await expect(page.locator('#statsEdPreview')).toBeInViewport({ ratio: 0.9 });
  const [box, frame] = await Promise.all([body.boundingBox(), page.locator('.stats-ed-preview-frame').boundingBox()]);
  expect(frame.y).toBeGreaterThanOrEqual(box.y);
  expect(frame.y).toBeLessThan(box.y + 40);
  await page.locator('#statsEditorModal .btn-close').click();
  expect(errors).toEqual([]);
});

test('éditeur : fenêtre étroite, l\'aperçu précède le formulaire et reste en vue au défilement', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  const errors = await openStats(page);
  const best = (await snapshot(page)).cards[3];
  await cardAction(page, best.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // Sous 992 px, l'aperçu passe avant le formulaire : visible dès l'ouverture
  // (avant le lot 6, il était tout en bas, hors de la fenêtre — on réglait
  // à l'aveugle).
  await expect(page.locator('#statsEdPreview')).toBeInViewport({ ratio: 0.9 });
  const [previewBox, phraseBox] = await Promise.all([
    page.locator('#statsEdPreview').boundingBox(),
    page.locator('.stats-phrase').boundingBox(),
  ]);
  expect(previewBox.y).toBeLessThan(phraseBox.y);
  // Toutes les sections dépliées : la colonne est à sa plus grande hauteur.
  for (const section of ['statsEdFiltersSection', 'statsEdValuesSection', 'statsEdOptions', 'statsEdGoalSection', 'statsEdCardSection']) {
    await openEdSection(page, section);
  }
  // Le formulaire déplié dépasse la fenêtre : il défile jusqu'en bas…
  const body = page.locator('#statsEditorModal .modal-body');
  const scrolled = await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(100);
  // …et l'aperçu, collé en haut du corps, est toujours dans la fenêtre.
  await expect(page.locator('#statsEdPreview')).toBeInViewport({ ratio: 0.9 });
  await expect(page.locator('.stats-ed-preview-frame')).toBeInViewport({ ratio: 0.9 });
  // Le graphique est plafonné à 220 px pour ne pas remplir la fenêtre.
  const height = await page.locator('#statsEdPreview').evaluate((el) => el.getBoundingClientRect().height);
  expect(height).toBeLessThanOrEqual(220);
  await closeEditorDiscarding(page);
  expect(errors).toEqual([]);
});

test('éditeur : les menus de la phrase ne tronquent pas leur texte et le bouton ne déborde pas', async ({ page }) => {
  // Mesure canvas du texte de l'option affichée, police calculée du select :
  // scrollWidth ne détecte PAS le clipping d'un <select> Chromium (il reste
  // égal à clientWidth même quand le texte est coupé — constaté à la
  // recette du lot 6, où « Période du tableau de bord (Toute la période) »
  // passait le test alors que la parenthèse était invisible). La zone de
  // texte utile est la boîte de contenu : le padding droit de .form-select
  // couvre le chevron.
  // L'option héritée du menu de période (« Toute la période (tableau de
  // bord) ») nomme la provenance en suffixe : à fenêtre étroite, la
  // parenthèse peut être coupée tant que le nom de la période reste
  // entièrement visible — la mesure porte alors sur ce préfixe.
  const truncated = (strict) => page.evaluate((strictMode) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const out = [];
    for (const select of document.querySelectorAll('.stats-phrase select')) {
      if (select.offsetParent === null) continue;
      const cs = getComputedStyle(select);
      ctx.font = `${cs.fontStyle} ${cs.fontVariant} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const usable = select.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      const option = select.options[select.selectedIndex];
      if (!option) continue;
      const inherited = !strictMode && select.id === 'statsEdPeriod' && option.value === '';
      const text = inherited ? option.text.replace(/\s*\([^()]*\)$/, '') : option.text;
      const width = ctx.measureText(text).width;
      if (width > usable) {
        out.push({ id: select.id, text, width: Math.round(width), usable: Math.round(usable) });
      }
    }
    return out;
  }, strict);

  // 1440×900 : tout tient en entier, y compris le libellé hérité complet
  // (carte « total », qui hérite de la période du tableau : c'est elle qui
  // l'affiche dans le select fermé).
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await openStats(page);
  const first = (await snapshot(page)).cards[0];
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdPeriod')).toHaveValue('');
  expect(await truncated(true)).toEqual([]);
  await closeEditorDiscarding(page);

  // 1024×700 : la colonne du formulaire tombe à ~290 px entre 992 et
  // 1 199 px — la phrase passe à une colonne plutôt que de tronquer ses
  // menus. Le nom de la période de l'option héritée reste entièrement
  // visible même si la parenthèse est coupée.
  await page.setViewportSize({ width: 1024, height: 700 });
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  expect(await truncated(false)).toEqual([]);
  await closeEditorDiscarding(page);

  const best = (await snapshot(page)).cards[3];
  await cardAction(page, best.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  expect(await truncated(false)).toEqual([]);
  // « + Comparer à une autre période » contenu dans l'encadré de la phrase.
  const [phrase, button] = await Promise.all([
    page.locator('.stats-phrase').boundingBox(),
    page.locator('#btnStatsEdAddCompare').boundingBox(),
  ]);
  expect(button.x).toBeGreaterThanOrEqual(phrase.x);
  expect(button.x + button.width).toBeLessThanOrEqual(phrase.x + phrase.width);
  expect(button.y + button.height).toBeLessThanOrEqual(phrase.y + phrase.height);
  // Même chose une comparaison ajoutée (ses menus « la période précédente »
  // étaient parmi les tronqués de la capture d'audit).
  await page.locator('#btnStatsEdAddCompare').click();
  await expect(page.locator('#statsEdCompare0')).toBeVisible();
  expect(await truncated(false)).toEqual([]);
  await closeEditorDiscarding(page);
  expect(errors).toEqual([]);
});

test('éditeur : les cases des « Mois choisis » font au moins 24 px de haut, sous les initiales des mois', async ({ page }) => {
  const errors = await openStats(page);
  const best = (await snapshot(page)).cards[3];
  await cardAction(page, best.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await page.locator('#statsEdPeriod').selectOption({ label: 'Mois choisis…' });
  await expect(page.locator('#statsEdPick')).toHaveClass(/is-months/);
  // Rangée d'en-tête : une initiale par mois au-dessus de la grille ; les
  // cases sont vides (pleines ou vides), le nom complet en aria-label.
  await expect(page.locator('#statsEdPick .stats-pick-month')).toHaveCount(12);
  const cells = await page.locator('#statsEdPick .stats-pick-chip').evaluateAll((chips) => chips.map((chip) => ({
    height: chip.getBoundingClientRect().height,
    text: chip.textContent,
    label: chip.getAttribute('aria-label'),
  })));
  expect(cells.length).toBeGreaterThanOrEqual(12);
  for (const cell of cells) {
    expect(cell.height).toBeGreaterThanOrEqual(24);
    expect(cell.text).toBe('');
    expect(cell.label).toBeTruthy();
  }
  // Une seule année de données : pas de défilement imbriqué.
  await expect(page.locator('#statsEdPick')).not.toHaveClass(/is-scrollable/);
  await closeEditorDiscarding(page);
  expect(errors).toEqual([]);
});

test('trou de fin de grille : une tuile « Ajouter un graphique » le comble, selon la largeur', async ({ page }) => {
  const errors = await openStats(page);
  // Tableau par défaut en 1280 px : S S S / M M / M M / M → 6 colonnes libres.
  const tile = page.locator('#statsGrid .stats-add-tile');
  await expect(tile).toBeVisible();
  expect(await tile.evaluate((el) => getComputedStyle(el).gridColumnStart)).toBe('span 6');
  // Même hauteur que la carte voisine (même rangée).
  const last = page.locator('#statsGrid .stats-card').last();
  const [a, b] = [await last.boundingBox(), await tile.boundingBox()];
  expect(Math.round(b.y)).toBe(Math.round(a.y));
  expect(Math.round(b.height)).toBe(Math.round(a.height));
  // Fenêtre moyenne : les M prennent toute la largeur, plus de trou en fin —
  // la tuile ouvre une rangée à elle, pleine largeur et basse.
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(tile).toHaveClass(/stats-add-tile-row/);
  await expect(tile).toBeVisible();
  expect(await tile.evaluate((el) => getComputedStyle(el).gridColumnStart)).toBe('span 12');
  const [lastRow, tileRow] = [await last.boundingBox(), await tile.boundingBox()];
  expect(tileRow.y).toBeGreaterThan(lastRow.y + lastRow.height);
  expect(tileRow.height).toBeLessThan(lastRow.height / 2);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(tile).not.toHaveClass(/stats-add-tile-row/);
  await expect(tile).toBeVisible();
  // Le clic ouvre la galerie.
  await tile.click();
  await expect(page.locator('#statsGalleryModal')).toBeVisible();
  expect(errors).toEqual([]);
});

test('« chaque année » côte à côte : toutes les années, bornes « de … à … » dans l’éditeur', async ({ page, request }) => {
  // Cinq trouvailles servies de 2015 à 2023, la sixième en 2026 : douze
  // années, au-delà des huit séries d'un graphique.
  await page.route('**/api/stats/finds', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    const response = await route.fetch({ headers });
    const json = await response.json();
    const years = [2015, 2017, 2019, 2021, 2023];
    json.date = json.date.map((d, i) => (i < years.length && d ? `${years[i]}${d.slice(4)}` : d));
    await route.fulfill({ response, json });
  });
  const { errors, card: donut } = await openWithChart(page, request, {
    groupBy: 'cache_type', periods: [{ kind: 'each', unit: 'year' }], view: { chart: 'donut' }, compare: { toDate: false },
  });
  // Un anneau par année, de 2015 à 2026, aucun coupé.
  expect(donut.periods.length).toBe(12);
  expect(donut.periods[0]).toBe('2015');
  const box = card(page, donut.id);
  await expect(box.locator('.stats-card-note')).not.toContainText('périodes les plus récentes');
  // La grille s'allonge : plus haute que la carte du tableau (300 px).
  expect(await box.locator('.stats-chart').evaluate((el) => el.clientHeight)).toBeGreaterThan(330);
  // Légende : les types seulement, pas le nom d'une année sans trouvaille.
  const legend = await page.evaluate((id) => {
    const host = document.querySelector(`.stats-card[data-chart-id="${id}"] .stats-chart`);
    return window.echarts.getInstanceByDom(host).getOption().legend[0].data;
  }, donut.id);
  expect(legend.some((name) => /^20\d\d/.test(name))).toBe(false);
  // Le total au centre de chaque anneau : 1 les années avec une trouvaille,
  // 0 les autres (anneau en pointillés, pas un disque gris plein).
  const drawn = await page.evaluate((id) => {
    const host = document.querySelector(`.stats-card[data-chart-id="${id}"] .stats-chart`);
    const option = window.echarts.getInstanceByDom(host).getOption();
    return {
      centers: option.title.filter((x) => x.textVerticalAlign === 'middle').map((x) => x.text),
      empty: option.series.filter((x) => !x.data.length).map((x) => x.emptyCircleStyle.borderType),
    };
  }, donut.id);
  expect(drawn.centers).toEqual(['{v|1}', '{v|0}', '{v|1}', '{v|0}', '{v|1}', '{v|0}',
    '{v|1}', '{v|0}', '{v|1}', '{v|0}', '{v|0}', '{v|1}']);
  expect(drawn.empty).toEqual(Array(6).fill('dashed'));

  // Éditeur : « Chaque année de [2019] à [2023] ».
  await cardAction(page, donut.id, 'edit');
  await expect(page.locator('#statsEdEachRow')).toBeVisible();
  await expect(page.locator('#statsEdEachFrom')).toHaveValue('');
  await expect(page.locator('#statsEdEachFrom option:checked')).toHaveText('Début');
  await page.locator('#statsEdEachFrom').selectOption('2019');
  await page.locator('#statsEdEachTo').selectOption('2023');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  const bounded = (await snapshot(page)).cards[0];
  expect(bounded.periods).toEqual(['2019', '2020', '2021', '2022', '2023']);
  expect((await savedDoc(request)).dashboards[0].items[0].spec.periods)
    .toEqual([{ kind: 'each', unit: 'year', from: '2019-01-01', to: '2023-12-31' }]);
  // Hors de toute grille allongée (cinq anneaux) : hauteur de la carte.
  await expect.poll(() => box.locator('.stats-chart').evaluate((el) => el.clientHeight)).toBeLessThan(330);

  // Rouvert : « Chaque année » dans le menu, les bornes dans les leurs ;
  // passé en mois, les bornes suivent (janvier 2019 → décembre 2023).
  await cardAction(page, donut.id, 'edit');
  await expect(page.locator('#statsEdPeriod option:checked')).toHaveText('Chaque année');
  await expect(page.locator('#statsEdEachFrom')).toHaveValue('2019');
  await expect(page.locator('#statsEdEachTo')).toHaveValue('2023');
  await page.locator('#statsEdPeriod').selectOption({ label: 'Chaque mois' });
  await expect(page.locator('#statsEdEachFrom')).toHaveValue('2019-01');
  await expect(page.locator('#statsEdEachTo')).toHaveValue('2023-12');
  await expect(page.locator('#statsEdEachFrom option:checked')).toHaveText('janv. 2019');
  // Retour à une seule période : plus de bornes.
  await page.locator('#statsEdPeriod').selectOption({ label: 'Toute la période' });
  await expect(page.locator('#statsEdEachRow')).toBeHidden();
  expect(errors).toEqual([]);
});

test('années / mois choisis : pastilles à cocher, valeurs gardées, grille des mois', async ({ page, request }) => {
  // Trouvailles servies de 2015 à 2023, la dernière en 2026 (cf. test
  // précédent).
  await page.route('**/api/stats/finds', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    const response = await route.fetch({ headers });
    const json = await response.json();
    const years = [2015, 2017, 2019, 2021, 2023];
    json.date = json.date.map((d, i) => (i < years.length && d ? `${years[i]}${d.slice(4)}` : d));
    await route.fulfill({ response, json });
  });
  const { errors, card: donut } = await openWithChart(page, request, {
    groupBy: 'cache_type', view: { chart: 'donut' }, compare: { toDate: false },
  });
  await cardAction(page, donut.id, 'edit');
  await expect(page.locator('#statsEdPickRow')).toBeHidden();
  await page.locator('#statsEdPeriod').selectOption({ label: 'Années choisies…' });
  // Une pastille par année des données ; les trois dernières cochées d'office.
  const chip = (value) => page.locator(`#statsEdPick [data-value="${value}"]`);
  await expect(page.locator('#statsEdPick [data-value]')).toHaveCount(12);
  await expect(page.locator('#statsEdPick [aria-pressed="true"]')).toHaveCount(3);
  await expect(chip('2024')).toHaveAttribute('aria-pressed', 'true');
  await chip('2015').click();
  await chip('2019').click();
  await chip('2025').click();
  // Le clic garde le focus sur sa pastille (pas de reconstruction).
  await expect(chip('2025')).toBeFocused();
  await expect(chip('2025')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  const saved = (await snapshot(page)).cards[0];
  expect(saved.periods).toEqual(['2015', '2019', '2024', '2026 (en cours)']);
  expect((await savedDoc(request)).dashboards[0].items[0].spec.periods)
    .toEqual([{ kind: 'picked', unit: 'year', values: ['2015', '2019', '2024', '2026'] }]);
  await expect(card(page, donut.id).locator('.stats-card-period')).toHaveText('4 années choisies');

  // Rouvert : l'entrée du menu et les mêmes pastilles. La dernière cochée
  // le reste.
  await cardAction(page, donut.id, 'edit');
  await expect(page.locator('#statsEdPeriod')).toHaveValue('picked:year');
  await expect(page.locator('#statsEdPick [aria-pressed="true"]')).toHaveCount(4);
  for (const year of ['2015', '2019', '2024']) await chip(year).click();
  await chip('2026').click();
  await expect(chip('2026')).toHaveAttribute('aria-pressed', 'true');
  // En mois : une rangée de douze cases par année, la plus récente en haut ;
  // les trois derniers mois des données cochés d'office.
  await page.locator('#statsEdPeriod').selectOption({ label: 'Mois choisis…' });
  await expect(page.locator('#statsEdPick')).toHaveClass(/is-months/);
  await expect(page.locator('#statsEdPick [data-value]')).toHaveCount(12 * 12);
  // Douze années (au-delà de huit) : le défilement imbriqué s'impose.
  await expect(page.locator('#statsEdPick')).toHaveClass(/is-scrollable/);
  await expect(page.locator('#statsEdPick .stats-pick-year').first()).toHaveText('2026');
  await expect(page.locator('#statsEdPick [aria-pressed="true"]')).toHaveCount(3);
  await page.getByRole('button', { name: 'mars 2019' }).click();
  await expect(chip('2019-03')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('plus de huit périodes superposées : la note et l’éditeur proposent le côte à côte', async ({ page, request }) => {
  await page.route('**/api/stats/finds', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    const response = await route.fetch({ headers });
    const json = await response.json();
    const years = [2015, 2017, 2019, 2021, 2023];
    json.date = json.date.map((d, i) => (i < years.length && d ? `${years[i]}${d.slice(4)}` : d));
    await route.fulfill({ response, json });
  });
  const { errors, card: lines } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'line' }, periods: [{ kind: 'each', unit: 'year' }],
    compare: { layout: 'overlay', toDate: false },
  });
  // Superposées : les huit plus récentes (2019 → 2026), la note le dit.
  expect(lines.periods).toHaveLength(8);
  expect(lines.periods[0]).toBe('2019');
  const box = card(page, lines.id);
  await expect(box.locator('.stats-card-note')).toContainText('« côte à côte » les montre toutes');

  // Éditeur : l'aide sous « Périodes », un clic passe en côte à côte.
  await cardAction(page, lines.id, 'edit');
  await expect(page.locator('#statsEdOverlayHint')).toBeVisible();
  await expect(page.locator('#statsEdOverlayHintText')).toHaveText('Superposées, seules les 8 périodes les plus récentes sont affichées.');
  // « Graphiques par ligne » : seulement pour des petits graphiques.
  await expect(page.locator('#statsEdColumnsRow')).toBeHidden();
  await page.locator('#btnStatsEdSideBySide').click();
  await expect(page.locator('#statsEdLayout')).toHaveValue('side');
  await expect(page.locator('#statsEdLayout')).toBeFocused();
  await expect(page.locator('#statsEdOverlayHint')).toBeHidden();
  await expect(page.locator('#statsEdColumnsRow')).toBeVisible();
  await expect(page.locator('#statsEdColumns')).toHaveValue('0');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  const side = (await snapshot(page)).cards[0];
  expect(side.periods).toHaveLength(12);
  const saved = (await savedDoc(request)).dashboards[0].items[0].spec;
  expect(saved.compare.layout).toBe('side');
  // Automatique : rien d'enregistré.
  expect(saved.view.columns).toBeUndefined();
  await expect(box.locator('.stats-card-note')).not.toContainText('côte à côte');

  // Deux par ligne : deux colonnes de petits graphiques, une carte plus haute.
  const layout = () => box.locator('.stats-chart').evaluate((host) => {
    const grids = window.echarts.getInstanceByDom(host).getOption().grid;
    return { cols: new Set(grids.map((g) => g.left)).size, rows: new Set(grids.map((g) => g.top)).size, height: host.clientHeight };
  });
  const auto = await layout();
  expect(auto.cols).toBeGreaterThan(2);
  await cardAction(page, lines.id, 'edit');
  await page.locator('#statsEdColumns').selectOption('2');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  expect((await savedDoc(request)).dashboards[0].items[0].spec.view.columns).toBe(2);
  await expect.poll(async () => (await layout()).cols).toBe(2);
  const two = await layout();
  expect(two.rows).toBe(6);
  expect(two.height).toBeGreaterThan(auto.height);
  expect(errors).toEqual([]);
});

test('« la période précédente » de « Toute la période » : ni comptée, ni proposée, retirée à l’édition', async ({ page, request }) => {
  // Le cas relevé : un chiffre clé sur la période du tableau (« Toute la
  // période »), sept « comparé à la période précédente » qui ne donnent rien.
  const previous = { kind: 'previous' };
  const { errors, card: number } = await openWithChart(page, request, {
    groupBy: 'none', view: { chart: 'number' }, periods: [{ kind: 'dashboard' }, ...Array(7).fill(previous)],
  }, 'S');
  const box = card(page, number.id);
  // Pastille : la seule période obtenue, pas « 8 périodes ».
  await expect(box.locator('.stats-card-period')).not.toContainText('périodes');
  // (Données de la fixture : 2026 seulement — « 2026 », sinon « 2001 – 2026 ».)
  await expect(box.locator('.stats-card-period')).toHaveText(/^\d{4}( – \d{4})?$/);

  // Éditeur : les sept lignes vides sont retirées d'office…
  await cardAction(page, number.id, 'edit');
  await expect(page.locator('#statsEdCompareList select')).toHaveCount(0);
  // … et « Comparer à une autre période » propose une période qui existe.
  await page.locator('#btnStatsEdAddCompare').click();
  await expect(page.locator('#statsEdCompareList select')).toHaveCount(1);
  expect(JSON.parse(await page.locator('#statsEdCompare0').inputValue())).toEqual({ kind: 'rolling', unit: 'month', count: 12 });
  // Puis la précédente de celle-ci (les 12 mois d'avant), qui existe.
  await page.locator('#btnStatsEdAddCompare').click();
  expect(JSON.parse(await page.locator('#statsEdCompare1').inputValue())).toEqual(previous);
  await page.locator('#statsEdCompareList [data-remove-compare="1"]').click();
  await page.locator('#statsEdCompareList [data-remove-compare="0"]').click();
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  // Enregistré sans les lignes vides : la période du tableau, héritée.
  await expect.poll(async () => (await savedDoc(request)).dashboards[0].items[0].spec.periods).toBeNull();
  await expect(box.locator('.stats-card-period')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('plus de huit périodes superposées : la plus récente en avant, toutes les autres en gris', async ({ page, request }) => {
  // Mêmes données que le test précédent : 2015 → 2026, douze années.
  await page.route('**/api/stats/finds', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    const response = await route.fetch({ headers });
    const json = await response.json();
    const years = [2015, 2017, 2019, 2021, 2023];
    json.date = json.date.map((d, i) => (i < years.length && d ? `${years[i]}${d.slice(4)}` : d));
    await route.fulfill({ response, json });
  });
  const { errors, card: lines } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'line' }, periods: [{ kind: 'each', unit: 'year' }],
    compare: { layout: 'overlay', toDate: false },
  });
  expect(lines.periods).toHaveLength(8);
  const box = card(page, lines.id);

  // Éditeur : la case sous « Périodes », et le raccourci dans l'aide.
  await cardAction(page, lines.id, 'edit');
  await expect(page.locator('#statsEdHighlightRow')).toBeVisible();
  await expect(page.locator('#statsEdHighlight')).not.toBeChecked();
  await expect(page.locator('#btnStatsEdHighlight')).toBeVisible();
  await page.locator('#btnStatsEdHighlight').click();
  await expect(page.locator('#statsEdHighlight')).toBeChecked();
  await expect(page.locator('#statsEdHighlight')).toBeFocused();
  // Plus rien de coupé : l'aide disparaît.
  await expect(page.locator('#statsEdOverlayHint')).toBeHidden();
  // Des barres n'ont pas la mise en avant.
  await pickChart(page, 'bar');
  await expect(page.locator('#statsEdHighlightRow')).toBeHidden();
  await pickChart(page, 'line');
  await expect(page.locator('#statsEdHighlightRow')).toBeVisible();
  await page.locator('#statsEdHighlight').check();
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();

  const saved = (await snapshot(page)).cards[0];
  expect(saved.periods).toHaveLength(12);
  expect(saved.periods[0]).toBe('2015');
  expect((await savedDoc(request)).dashboards[0].items[0].spec.compare.highlight).toBe(true);
  await expect(box.locator('.stats-card-note')).not.toContainText('côte à côte');
  expect(errors).toEqual([]);
});

test('caps franchis : case « Marquer les caps franchis », datés au jour près sur la courbe', async ({ page, request }) => {
  // Fixture : une trouvaille par jour du 1er au 6 janvier 2026 → caps 2, 4, 6.
  const { errors, card: cumul } = await openWithChart(page, request, {
    measure: { op: 'cumulative' }, groupBy: 'day', view: { chart: 'line' },
  });
  expect(cumul.milestones).toEqual([null]);
  await cardAction(page, cumul.id, 'edit');
  // Section « Objectif » : la case, décochée.
  await page.locator('#statsEdGoalSection > summary').click();
  await expect(page.locator('#statsEdMilestonesRow')).toBeVisible();
  await expect(page.locator('#statsEdMilestones')).not.toBeChecked();
  // Sans objet avec une 2ᵉ dimension.
  await page.locator('#statsEdSplitBy').selectOption('cache_type');
  await expect(page.locator('#statsEdMilestonesRow')).toBeHidden();
  await page.locator('#statsEdSplitBy').selectOption('');
  await page.locator('#statsEdMilestones').check();
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  expect((await savedDoc(request)).dashboards[0].items[0].spec.view.milestones).toBe(true);
  await expect.poll(async () => (await snapshot(page)).cards[0].milestoneMarks).toBe(3);
  expect((await snapshot(page)).cards[0].milestones)
    .toEqual([[[2, '2026-01-02'], [4, '2026-01-04'], [6, '2026-01-06']]]);
  // Rouverte : la section « Objectif » est dépliée d'office.
  await cardAction(page, cumul.id, 'edit');
  await expect(page.locator('#statsEdMilestones')).toBeChecked();
  await expect(page.locator('#statsEdMilestones')).toBeVisible();
  expect(errors).toEqual([]);
});

// Hauteurs de la plus haute barre, relevées à chaque image pendant le
// changement de période du tableau de bord.
async function barHeightsDuring(page, change) {
  await page.evaluate(() => {
    const chart = window.echarts.getInstanceByDom(document.querySelector('.stats-card .stats-chart'));
    window.__barHeights = [];
    const t0 = performance.now();
    const tick = () => {
      const bars = chart.getZr().storage.getDisplayList(true)
        .filter((e) => e.type === 'rect' && e.shape && e.shape.width > 1 && e.shape.width < 80);
      window.__barHeights.push(Math.max(0, ...bars.map((e) => Math.abs(Math.round(e.shape.height)))));
      if (performance.now() - t0 < 1200) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await change();
  await page.waitForTimeout(1300);
  return page.evaluate(() => window.__barHeights);
}

test('changement de période : les barres glissent vers leurs nouvelles valeurs, sauf mouvement réduit', async ({ page, request }) => {
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Test', period: { kind: 'year', year: 2025 },
    items: [{ size: 'L', spec: { id: 'c0ffee', groupBy: 'month_of_year', view: { chart: 'bar' } } }] }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  await page.waitForTimeout(600);
  // 2025 : rien ; toute la période : six trouvailles en janvier.
  const heights = await barHeightsDuring(page, () => page.locator('#statsGlobalPeriod').selectOption({ label: 'Toute la période' }));
  const top = heights.at(-1);
  expect(top).toBeGreaterThan(50);
  // Des hauteurs intermédiaires : la barre monte au lieu d'apparaître
  // (avant, le resize() qui suivait setOption coupait la transition).
  expect(new Set(heights.filter((h) => h > 0 && h < top)).size).toBeGreaterThanOrEqual(3);

  // Mouvement réduit : la nouvelle valeur d'un coup.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await barHeightsDuring(page, () => page.locator('#statsGlobalPeriod').selectOption({ label: '2025' }));
  expect(reduced.at(-1)).toBe(0);
  expect(reduced.filter((h) => h > 0 && h < top)).toEqual([]);
  expect(errors).toEqual([]);
});

test('nouvelles formes : en crêtes, grilles côte à côte, classement (galerie comprise)', async ({ page, request }) => {
  // Trouvailles servies de 2015 à 2023, la dernière en 2026 (cf. tests
  // précédents) : une par année, de types variés.
  await page.route('**/api/stats/finds', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    const response = await route.fetch({ headers });
    const json = await response.json();
    const years = [2015, 2017, 2019, 2021, 2023];
    json.date = json.date.map((d, i) => (i < years.length && d ? `${years[i]}${d.slice(4)}` : d));
    await route.fulfill({ response, json });
  });
  const each = [{ kind: 'each', unit: 'year' }];
  const items = [
    { size: 'L', spec: { id: 'aaaa0001', groupBy: 'month_of_year', periods: each, view: { chart: 'area' }, compare: { layout: 'ridge', toDate: false } } },
    { size: 'L', spec: { id: 'aaaa0002', groupBy: 'dt', periods: each, view: { chart: 'heatmap' }, compare: { layout: 'side', toDate: false } } },
    { size: 'L', spec: { id: 'aaaa0003', groupBy: 'year', splitBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bump' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Test', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  const [ridge, grids, bump] = (await snapshot(page)).cards;
  // Crêtes : toutes les années (plus de coupe à huit), la carte s'allonge.
  expect(ridge).toMatchObject({ chart: 'area', layout: 'ridge', rendered: true });
  expect(ridge.periods).toHaveLength(12);
  expect(ridge.height).toBeGreaterThan(400);
  await expect(card(page, ridge.id).locator('.stats-card-note')).toBeHidden();
  // Grilles D/T : une par année, sans la note « première période seule ».
  expect(grids).toMatchObject({ chart: 'heatmap', layout: 'side', grids: 12 });
  await expect(card(page, grids.id).locator('.stats-card-note')).toBeHidden();
  // Classement : une ligne par type, rangs inversés (1 en haut).
  expect(bump).toMatchObject({ chart: 'bump', splitBy: 'cache_type', rendered: true });
  const rank = await page.evaluate(() => {
    const host = document.querySelector('.stats-card[data-chart-id="aaaa0003"] .stats-chart');
    const option = window.echarts.getInstanceByDom(host).getOption();
    return { inverse: option.yAxis[0].inverse, id: option.yAxis[0].id, lines: option.series.filter((s) => s.data.some((v) => v !== null)).length };
  });
  expect(rank).toEqual({ inverse: true, id: 'rank', lines: 3 });

  // Éditeur : « en crêtes » au menu des périodes d'une courbe, « classement »
  // parmi les graphiques d'une année découpée par type.
  await cardAction(page, ridge.id, 'edit');
  await expect(page.locator('#statsEdLayout option[value="ridge"]')).toHaveText('en crêtes');
  await pickChart(page, 'bar');
  await expect(page.locator('#statsEdLayout option[value="ridge"]')).toHaveCount(0);
  // Modifié : fermer sans enregistrer passe par la confirmation.
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();

  // Galerie : la question « classement » pose le graphique.
  await page.locator('#btnStatsAddChart').click();
  await page.locator('#statsGalleryModal [data-question="types_rank"]').click();
  await expect(page.locator('#statsGalleryModal')).toBeHidden();
  await expect(page.locator('.stats-card')).toHaveCount(4);
  expect((await snapshot(page)).cards.at(-1)).toMatchObject({ chart: 'bump', groupBy: 'year', splitBy: 'cache_type' });
  expect(errors).toEqual([]);
});

test('chiffre clé situé : mini-barres sur tout, écart sur une période, option décochable', async ({ page, request }) => {
  // Deux trouvailles servies en 2024 : l'historique couvre plusieurs années.
  await page.route('**/api/stats/finds', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    const response = await route.fetch({ headers });
    const json = await response.json();
    json.date = json.date.map((d, i) => (i < 2 && d ? `2024${d.slice(4)}` : d));
    await route.fulfill({ response, json });
  });
  const { errors, card: number } = await openWithChart(page, request, { groupBy: 'none', view: { chart: 'number' } }, 'S');
  // Toute la période : une mini-barre par année, la même mesure.
  expect(number.context.kind).toBe('trend');
  expect(number.context.series[0][0]).toBe(2);
  expect(number.context.series[0].reduce((a, b) => a + (b || 0), 0)).toBe(6);
  const box = card(page, number.id);
  await expect(box.locator('.stats-number-trend-bar')).toHaveCount(number.context.keys.length);
  await expect(box.locator('.stats-number-trend')).toHaveAttribute('aria-label', /^Par année : 2024 : 2/);
  await expect(box.locator('.stats-number-delta')).toHaveCount(0);

  // Une période précise : l'écart avec la précédente, compté à date.
  await page.locator('#statsGlobalPeriod').selectOption({ label: 'Cette année' });
  await expect(box.locator('.stats-number-trend')).toHaveCount(0);
  await expect(box.locator('.stats-number-delta')).toContainText('par rapport au ');
  expect((await snapshot(page)).cards[0].context.kind).toBe('delta');

  // Décochée dans l'éditeur : le chiffre seul.
  await cardAction(page, number.id, 'edit');
  await openEdSection(page, 'statsEdOptions');
  await expect(page.locator('#statsEdContextRow')).toBeVisible();
  await page.locator('#statsEdContext').uncheck();
  await page.locator('#btnStatsEdSave').click();
  await expect(box.locator('.stats-number-delta')).toHaveCount(0);
  expect((await snapshot(page)).cards[0].context).toBeNull();
  expect(errors).toEqual([]);
});

test('éditeur : « Situer le chiffre » redessine l\'aperçu et compte comme modification', async ({ page }) => {
  // Deux trouvailles servies en 2024 : la situation année par année a
  // plusieurs barres (une seule année ne dessine rien).
  await page.route('**/api/stats/finds', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    const response = await route.fetch({ headers });
    const json = await response.json();
    json.date = json.date.map((d, i) => (i < 2 && d ? `2024${d.slice(4)}` : d));
    await route.fulfill({ response, json });
  });
  const errors = await openStats(page);
  const first = (await snapshot(page)).cards[0];
  expect(first.chart).toBe('number');
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await openEdSection(page, 'statsEdOptions');
  await expect(page.locator('#statsEdContextRow')).toBeVisible();
  await expect(page.locator('#statsEdContext')).toBeChecked();
  // « Toute la période » : la situation est la mini-barre de chaque année.
  await expect(page.locator('#statsEdPreviewNumber .stats-number-trend')).toBeVisible();

  // Décochée : le bloc disparaît de l'aperçu sans autre action.
  await page.locator('#statsEdContext').uncheck();
  await expect(page.locator('#statsEdPreviewNumber .stats-number-trend')).toHaveCount(0);

  // La modification est détectée : fermer par la croix demande confirmation.
  await page.locator('#statsEditorModal .btn-close').click();
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toContainText('Fermer sans enregistrer les modifications ?');
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  // Rien d'enregistré : la carte garde sa situation.
  await expect(card(page, first.id).locator('.stats-number-trend')).toBeVisible();
  expect(errors).toEqual([]);
});

test('éditeur : comparer à la période précédente, puis présenter en écart', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'month_of_year', view: { chart: 'bar' } });
  await cardAction(page, target.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdCompareBlock')).toBeHidden();

  await page.locator('#statsEdPeriod').selectOption({ label: 'Cette année' });
  await page.locator('#btnStatsEdAddCompare').click();
  await expect(page.locator('#statsEdCompare0')).toHaveValue('{"kind":"previous"}');
  await expect(page.locator('#statsEdCompareBlock')).toBeVisible();
  // Plusieurs périodes : le bloc parle de « périodes », « à date » proposé.
  await expect(page.locator('#statsEdLayoutLabel')).toHaveText('Présentation des périodes');
  await expect(page.locator('#statsEdToDateRow')).toBeVisible();
  await expect(page.locator('#statsEdLayout option')).toHaveCount(3);

  await page.locator('#statsEdToDate').uncheck();
  await page.locator('#statsEdLayout').selectOption('delta');
  await expect(page.locator('#statsEdPreview canvas')).toHaveCount(1);
  await page.locator('#btnStatsEdSave').click();

  const saved = (await snapshot(page)).cards[0];
  expect(saved.layout).toBe('delta');
  expect(saved.periods).toEqual(['2026 (en cours)', '2025']);
  // Janvier : 6 en 2026, 0 en 2025 → +6.
  expect(saved.delta[0]).toBe(6);
  expect(saved.delta[1]).toBe(0);
  // Mois à venir : pas d'écart (aucun en décembre — le test suivait la date).
  for (let month = new Date().getMonth() + 1; month < 12; month++) expect(saved.delta[month]).toBeNull();
  expect(errors).toEqual([]);
});

test('éditeur : retirer une comparaison revient à une seule période', async ({ page, request }) => {
  const { card: target } = await openWithChart(page, request, {
    groupBy: 'cache_type', periods: [{ kind: 'dashboard' }, { kind: 'previous' }], view: { chart: 'bar' },
  });
  expect(target.periods.length).toBe(1);   // « tout » n'a pas de période précédente
  // Comparaison qui suit la période du tableau : pastille, mais pas épinglée.
  await expect(card(page, target.id).locator('.stats-card-period')).toBeVisible();
  await expect(card(page, target.id).locator('.stats-card-period .ti-pin')).toHaveCount(0);
  // Cette « précédente » ne donne rien : l'éditeur la retire d'office.
  await cardAction(page, target.id, 'edit');
  await expect(page.locator('#statsEdPeriod')).toHaveValue('');
  await expect(page.locator('#statsEdCompare0')).toHaveCount(0);
  expect((await snapshot(page)).editor.spec.periods).toBeNull();
  // Bootstrap ignore une fermeture demandée pendant le fondu d'ouverture :
  // un clic trop rapide restait sans effet (1 fois sur 5 environ) — repris
  // jusqu'à la fermeture.
  await expect(async () => {
    await page.locator('#statsEditorModal .btn-close, #statsEditorModal [data-bs-dismiss="modal"]').first().click();
    await expect(page.locator('#statsEditorModal')).toBeHidden({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });

  // Une vraie comparaison (2025) : la retirer revient à une seule période.
  const { card: real } = await openWithChart(page, request, {
    groupBy: 'cache_type', periods: [{ kind: 'dashboard' }, { kind: 'year', year: 2025 }], view: { chart: 'bar' },
  });
  expect(real.periods.length).toBe(2);
  await cardAction(page, real.id, 'edit');
  await expect(page.locator('#statsEdCompare0')).toBeVisible();
  await page.locator('[data-remove-compare="0"]').click();
  await expect(page.locator('#statsEdCompare0')).toHaveCount(0);
  await expect(page.locator('#statsEdCompareBlock')).toBeHidden();
  expect((await snapshot(page)).editor.spec.periods).toBeNull();
});

test('éditeur : le focus survit à la reconstruction des lignes « comparé à » et « et dans »', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'cache_type', view: { chart: 'bar' } });
  await cardAction(page, target.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();

  // Changer la valeur du menu « comparé à » reconstruit sa ligne : le menu
  // reprend le focus sous le même id (la navigation clavier continue).
  await page.locator('#btnStatsEdAddCompare').click();
  const compare = page.locator('#statsEdCompare0');
  await expect(compare).toBeVisible();
  const period = await compare.inputValue();
  const other = await compare.locator('option').evaluateAll(
    (options, current) => options.find((o) => o.value !== current && o.value.startsWith('{'))?.value, period);
  expect(other).toBeTruthy();
  await compare.selectOption(other);
  await expect(compare).toBeFocused();

  // Même reconstruction pour une ligne « et dans » (source ajoutée). Ni la
  // source en place ni la principale (un doublon serait retiré par la
  // normalisation, ligne comprise).
  await page.locator('#btnStatsEdAddSource').click();
  const extra = page.locator('#statsEdExtraSource0');
  await expect(extra).toBeVisible();
  const taken = [await extra.inputValue(), await page.locator('#statsEdSource').inputValue()];
  const otherSource = await extra.locator('option').evaluateAll(
    (options, busy) => options.find((o) => !busy.includes(o.value))?.value, taken);
  expect(otherSource).toBeTruthy();
  await extra.selectOption(otherSource);
  await expect(extra).toBeFocused();

  // Le focus rendu ne boucle pas : une seule reconstruction par changement.
  await expect(page.locator('#statsEdCompare0')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('côte à côte : un repère par période, et chaque année en courbes', async ({ page, request }) => {
  const { errors, card: side } = await openWithChart(page, request, {
    groupBy: 'cache_type',
    periods: [{ kind: 'current', unit: 'year' }, { kind: 'previous' }],
    compare: { layout: 'side' },
    view: { chart: 'bar' },
  });
  expect(side.grids).toBe(2);
  expect(side.series).toEqual([[3, 2, 1], [0, 0, 0]]);
  expect(side.toDate).toBe(true);
  await expect(card(page, side.id).locator('.stats-card-note')).toContainText('Comparaison à date');
  expect(errors).toEqual([]);
});

test('chiffre clé comparé : valeur, période précédente et écart', async ({ page, request }) => {
  const { card: number } = await openWithChart(page, request, {
    groupBy: 'none',
    periods: [{ kind: 'current', unit: 'year' }, { kind: 'previous' }],
    compare: { toDate: false },
    view: { chart: 'number' },
  }, 'M');
  expect(number.series).toEqual([[6], [0]]);
  const blocks = card(page, number.id).locator('.stats-number-block');
  await expect(blocks).toHaveCount(2);
  await expect(blocks.first().locator('.stats-number-value')).toHaveText('6');
  await expect(blocks.first().locator('.stats-number-caption')).toHaveText('2026 (en cours)');
  await expect(blocks.first().locator('.stats-number-delta')).toHaveText(/\+6 par rapport à 2025/);
  await expect(blocks.first().locator('.stats-number-delta')).toHaveClass(/is-up/);
});

// ---------------------------------------------------------------------------
// Graphisme et filtres (lot 3)
// ---------------------------------------------------------------------------

// Menu Tom Select ouvert hors de la modale (rattaché à <body>) : on l'ouvre
// par son API, on clique l'option par sa valeur, on le referme.
// Liste courte : boutons à bascule (le <select> masqué suit) ; sinon menu
// Tom Select.
async function pickFilter(page, selectId, value) {
  const toggle = page.locator(`[data-filter-row]:has(#${selectId}) [data-filter-value="${value}"]`);
  if (await toggle.count()) {
    await toggle.click();
    return;
  }
  await page.locator(`#${selectId}`).evaluate((el) => el.tomselect.open());
  await page.locator(`.ts-dropdown:visible .option[data-value="${value}"]`).click();
  await page.locator(`#${selectId}`).evaluate((el) => el.tomselect.close());
}

test('filtres du tableau de bord : appliqués partout, résumés en pastilles, retirables', async ({ page, request }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsFilters').click();
  await expect(page.locator('#statsFiltersModal')).toBeVisible();
  // Champs à une seule valeur (pays, source…) masqués ; types proposés avec leur nombre.
  await expect(page.locator('#statsFilter-country')).toHaveCount(0);
  await expect(page.locator('#statsFilter-cache_type option[value="Traditional Cache"]')).toHaveText('Traditional Cache (3)');
  await pickFilter(page, 'statsFilter-cache_type', 'Traditional Cache');
  await page.locator('#btnStatsFiltersApply').click();
  await expect(page.locator('#statsFiltersModal')).toBeHidden();

  await expect(page.locator('.stats-number-value').first()).toHaveText('3');
  await expect(page.locator('#statsFiltersCount')).toHaveText('1');
  await expect(page.locator('.stats-filter-chip')).toHaveText(/Type de cache : Traditional Cache/);
  await expect(page.locator('#statsDataNote')).toContainText('3 avec les filtres');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.filters)
    .toEqual({ cache_type: ['Traditional Cache'] });

  await page.locator('.stats-filter-chip [data-remove-filter="cache_type"]').click();
  await expect(page.locator('.stats-number-value').first()).toHaveText('6');
  await expect(page.locator('#statsFiltersSummary')).toBeHidden();
  expect(errors).toEqual([]);
});

test('fenêtre Filtres : boutons, comptes qui suivent la sélection, résultat en direct', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsFilters').click();
  const form = page.locator('#statsFiltersForm');
  const toggle = (field, value) => form.locator(`[data-filter-row="${field}"] [data-filter-value="${value}"]`);
  const count = (field, value) => toggle(field, value).locator('.stats-filter-toggle-count');
  const result = page.locator('#statsFiltersResult');

  // Listes courtes en boutons, rangées par rubrique ; le <select> reste, masqué.
  await expect(form.locator('.stats-filter-group-title').first()).toHaveText('Caches');
  await expect(form.locator('[data-filter-row="cache_type"] .stats-filter-toggle')).toHaveCount(3);
  await expect(page.locator('#statsFilter-cache_type')).toBeHidden();
  await expect(result).toHaveText('6 trouvailles sur 6');
  await expect(form.locator('[data-filter-row="cache_type"] .stats-filter-reset')).toBeHidden();

  await toggle('cache_type', 'Traditional Cache').click();
  await expect(toggle('cache_type', 'Traditional Cache')).toHaveAttribute('aria-pressed', 'true');
  await expect(result).toHaveText('3 trouvailles sur 6');
  // Comptes à facettes : contenants des seules traditionnelles ; les autres
  // types gardent le leur (ils s'ajouteraient).
  await expect(count('container', 'Small')).toHaveText('0');
  await expect(toggle('container', 'Small')).toHaveClass(/is-zero/);
  await expect(count('container', 'Other')).toHaveText('1');
  await expect(count('cache_type', 'Multi-cache')).toHaveText('2');
  await expect(page.locator('#statsFilter-container option[value="Micro"]')).toHaveText('Micro (1)');

  // Plus rien : dit.
  await toggle('container', 'Small').click();
  await expect(result).toHaveText('Aucune trouvaille ne correspond.');
  await expect(result).toHaveClass(/is-empty/);
  // Un champ se vide seul…
  await form.locator('[data-filter-row="container"] .stats-filter-reset').click();
  await expect(toggle('container', 'Small')).toHaveAttribute('aria-pressed', 'false');
  await expect(result).toHaveText('3 trouvailles sur 6');
  // … ou tous ensemble.
  await page.locator('#btnStatsFiltersClear').click();
  await expect(toggle('cache_type', 'Traditional Cache')).toHaveAttribute('aria-pressed', 'false');
  await expect(result).toHaveText('6 trouvailles sur 6');
  await expect(count('container', 'Small')).toHaveText('1');
  expect(errors).toEqual([]);
});

test('filtres propres à un graphique : partent de ceux du tableau, ignorent les suivants', async ({ page, request }) => {
  const errors = await openStats(page);
  const target = (await snapshot(page)).cards[0];
  await cardAction(page, target.id, 'edit');
  await page.locator('#statsEdFiltersSection summary').click();
  // En héritage, pas d'avertissement ; en filtres propres, il dit que le
  // tableau de bord n'y touchera plus.
  await expect(page.locator('#statsEdFilterOwnHint')).toBeHidden();
  await page.locator('#statsEdFilterMode').selectOption('own');
  await expect(page.locator('#statsEdFilterOwnHint')).toBeVisible();
  await expect(page.locator('#statsEdFilter-cache_type')).toBeAttached();
  await pickFilter(page, 'statsEdFilter-cache_type', 'Multi-cache');
  await expect(page.locator('#statsEdPreviewNumber .stats-number-value')).toHaveText('2');
  // Le récapitulatif de la section (qui a remplacé le badge « propres »)
  // nomme le filtre, visible même section fermée.
  await expect(page.locator('#statsEdRecapFilters')).toHaveText('Type de cache : Multi-cache');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();

  const saved = (await snapshot(page)).cards[0];
  expect(saved.filters).toEqual({ cache_type: ['Multi-cache'] });
  expect(saved.series).toEqual([[2]]);
  await expect(card(page, target.id).locator('.stats-card-filter')).toBeVisible();

  // Un filtre du tableau de bord ne le touche pas.
  const doc = await savedDoc(request);
  doc.dashboards[0].filters = { cache_type: ['Event Cache'] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  await page.reload();
  await page.waitForFunction(() => window.mygcflowStatsReady === true);
  const cards = (await snapshot(page)).cards;
  expect(cards[0].series).toEqual([[2]]);
  expect(cards[1].series).toEqual([[1]]);
  expect(errors).toEqual([]);
});

test('éditeur : les filtres propres saisis survivent à un aller-retour sur ceux du tableau de bord', async ({ page }) => {
  const errors = await openStats(page);
  const target = (await snapshot(page)).cards[0];
  await cardAction(page, target.id, 'edit');
  await page.locator('#statsEdFiltersSection summary').click();
  await page.locator('#statsEdFilterMode').selectOption('own');
  const toggle = page.locator('#statsEdFiltersForm [data-filter-row="cache_type"] [data-filter-value="Multi-cache"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#statsEdPreviewNumber .stats-number-value')).toHaveText('2');

  // Retour sur « Selon les filtres du tableau de bord » : le formulaire
  // propre est démonté, mais les filtres saisis ne sont pas perdus.
  await page.locator('#statsEdFilterMode').selectOption('inherit');
  await expect(page.locator('#statsEdFiltersForm select[data-filter-field]')).toHaveCount(0);
  await page.locator('#statsEdFilterMode').selectOption('own');
  const again = page.locator('#statsEdFiltersForm [data-filter-row="cache_type"] [data-filter-value="Multi-cache"]');
  await expect(again).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#statsEdPreviewNumber .stats-number-value')).toHaveText('2');

  // Fermeture propre : la modification est détectée, confirmation acceptée.
  await page.locator('#statsEditorModal .btn-close').click();
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('2ᵉ dimension : par année découpé par type, empilé', async ({ page }) => {
  const errors = await openStats(page);
  const target = (await snapshot(page)).cards[3];
  await cardAction(page, target.id, 'edit');
  await expect(page.locator('#statsEdSplitRow')).toBeVisible();
  await page.locator('#statsEdSplitBy').selectOption('cache_type');
  await openEdSection(page, 'statsEdValuesSection');
  await expect(page.locator('#statsEdStackRow')).toBeVisible();
  await page.locator('#statsEdStack').check();
  await page.locator('#btnStatsEdSave').click();
  const saved = (await snapshot(page)).cards[3];
  expect(saved.splitBy).toBe('cache_type');
  expect(saved.series).toEqual([[3], [2], [1]]);
  expect(errors).toEqual([]);
});

test('éditeur : les sections se résument dans leur titre, visible section fermée', async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'cache_type', view: { chart: 'bar' } });
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();

  // Au défaut : rien à dire pour « Valeurs et tri » ni « Apparence » ;
  // « Filtres » dit l'héritage, « Dans le tableau de bord » la taille.
  await expect(page.locator('#statsEdRecapValues')).toBeHidden();
  await expect(page.locator('#statsEdRecapAppearance')).toBeHidden();
  await expect(page.locator('#statsEdRecapFilters')).toHaveText('ceux du tableau de bord');
  await expect(page.locator('#statsEdRecapCard')).toHaveText('Grand');

  // « Afficher les valeurs » coché : dit dans le titre d'« Apparence »,
  // section refermée.
  await openEdSection(page, 'statsEdOptions');
  await page.locator('#statsEdLabels').check();
  await expect(page.locator('#statsEdRecapAppearance')).toHaveText('valeurs affichées');
  await page.locator('#statsEdOptions summary').click();
  expect(await page.locator('#statsEdOptions').evaluate((el) => el.open)).toBe(false);
  await expect(page.locator('#statsEdRecapAppearance')).toBeVisible();
  await expect(page.locator('#statsEdRecapAppearance')).toHaveText('valeurs affichées');

  // Plusieurs réglages se joignent par « · » ; revenir au défaut vide le récapitulatif.
  await openEdSection(page, 'statsEdOptions');
  await page.locator('#statsEdOrientation').selectOption('horizontal');
  await expect(page.locator('#statsEdRecapAppearance')).toHaveText('valeurs affichées · horizontales');
  await openEdSection(page, 'statsEdValuesSection');
  await page.locator('#statsEdSort').selectOption('value');
  await expect(page.locator('#statsEdRecapValues')).toHaveText('du plus grand au plus petit');
  await page.locator('#statsEdSort').selectOption('natural');
  await expect(page.locator('#statsEdRecapValues')).toBeHidden();

  // « Dans le tableau de bord » : taille et grande hauteur.
  await openEdSection(page, 'statsEdCardSection');
  await page.locator('#statsEdHeight').selectOption('L');
  await expect(page.locator('#statsEdRecapCard')).toHaveText('Grand · grande hauteur');
  expect(errors).toEqual([]);
});

test('éditeur : « Période du tableau de bord » nomme la période du tableau', async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'none', view: { chart: 'number' } }, 'S');
  // Période du tableau : « Cette année ».
  await page.locator('#statsGlobalPeriod').selectOption({ label: 'Cette année' });
  await expect(page.locator('#statsGlobalPeriod')).toHaveValue('{"kind":"current","unit":"year"}');

  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdPeriod option[value=""]')).toHaveText('Cette année (tableau de bord)');
  // Les lignes « comparé à », elles, ne la nomment pas (pas d'héritage).
  await page.locator('#btnStatsEdAddCompare').click();
  await expect(page.locator('#statsEdCompare0 option[value=""]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('éditeur : les filtres du tableau de bord se lisent en mode hérité', async ({ page, request }) => {
  const errors = await openStats(page);
  // Un filtre sur le tableau de bord.
  await page.locator('#btnStatsFilters').click();
  await expect(page.locator('#statsFiltersModal')).toBeVisible();
  await pickFilter(page, 'statsFilter-cache_type', 'Traditional Cache');
  await page.locator('#btnStatsFiltersApply').click();
  await expect(page.locator('#statsFiltersModal')).toBeHidden();
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.filters)
    .toEqual({ cache_type: ['Traditional Cache'] });

  const target = (await snapshot(page)).cards[0];
  await cardAction(page, target.id, 'edit');
  await page.locator('#statsEdFiltersSection summary').click();
  // En héritage : le résumé en lecture seule ; il disparaît en filtres
  // propres (le formulaire prend le relais), revient en héritage.
  const recap = page.locator('#statsEdFilterInheritRecap');
  await expect(recap).toBeVisible();
  await expect(recap).toHaveText('Type de cache : Traditional Cache');
  await page.locator('#statsEdFilterMode').selectOption('own');
  await expect(recap).toBeHidden();
  await page.locator('#statsEdFilterMode').selectOption('inherit');
  await expect(recap).toBeVisible();
  await expect(recap).toHaveText('Type de cache : Traditional Cache');

  // Sans filtre sur le tableau de bord : dit. (L'aller-retour de mode n'a
  // rien changé : la fermeture ne demande pas confirmation.)
  await page.locator('#statsEditorModal .btn-close').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  const doc = await savedDoc(request);
  doc.dashboards[0].filters = {};
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  await page.reload();
  await page.waitForFunction(() => window.mygcflowStatsReady === true);
  await cardAction(page, target.id, 'edit');
  await page.locator('#statsEdFiltersSection summary').click();
  await expect(page.locator('#statsEdFilterInheritRecap')).toHaveText('Aucun filtre sur ce tableau de bord.');
  expect(errors).toEqual([]);
});

test('grille D/T, calendrier et radar se dessinent', async ({ page, request }) => {
  let { errors, card: grid } = await openWithChart(page, request, { groupBy: 'dt', view: { chart: 'heatmap' } });
  expect(grid.chart).toBe('heatmap');
  expect(grid.rendered).toBe(true);
  expect(grid.keys.length).toBe(6);
  expect(errors).toEqual([]);

  ({ errors, card: grid } = await openWithChart(page, request, {
    groupBy: 'day', periods: [{ kind: 'current', unit: 'year' }], view: { chart: 'calendar' },
  }));
  expect(grid.chart).toBe('calendar');
  // Une année : un bandeau de 7 cases carrées, la hauteur suit
  // (40 + 7 × case + 38, case entre 8 et 18 px selon la largeur).
  const cell = (Math.round(grid.height) - 78) / 7;
  expect(Number.isInteger(cell) && cell >= 8 && cell <= 18).toBe(true);
  expect(errors).toEqual([]);

  ({ errors, card: grid } = await openWithChart(page, request, { groupBy: 'weekday', view: { chart: 'radar' } }));
  expect(grid.chart).toBe('radar');
  expect(grid.keys.length).toBe(7);
  expect(errors).toEqual([]);
});

test('éditeur : une grille D/T passée en barres garde toutes ses cases, dans l\'ordre D puis T', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'dt', view: { chart: 'heatmap' } });
  await cardAction(page, target.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await page.locator('#statsEdChart [data-chart="bar"]').click();
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'bar');
  await expect(page.locator('#statsEdTop')).toHaveValue('81');
  await expect(page.locator('#statsEdTop')).toHaveAttribute('max', '81');
  await expect(page.locator('#statsEdSort')).toHaveValue('label');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();

  await expect.poll(async () => (await savedDoc(request)).dashboards[0].items[0].spec.view)
    .toMatchObject({ chart: 'bar', top: 81, sort: 'label' });
  const bars = (await snapshot(page)).cards[0];
  expect(bars.chart).toBe('bar');
  // Les 6 combinaisons de la fixture, sans « Autres », D puis T croissants.
  expect(bars.keys.length).toBe(6);
  const pairs = bars.keys.map((key) => String(key).split('|').map(Number));
  const ordered = [...pairs].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  expect(pairs).toEqual(ordered);
  expect(errors).toEqual([]);
});

test('éditeur : la palette se choisit pour des barres d\'une série', async ({ page, request }) => {
  const { card: target } = await openWithChart(page, request, { groupBy: 'container', view: { chart: 'bar' } }, 'M');
  await cardAction(page, target.id, 'edit');
  await openEdSection(page, 'statsEdOptions');
  await expect(page.locator('#statsEdPaletteRow')).toBeVisible();
  await expect(page.locator('#statsEdPalette option')).toHaveCount(4);
  await page.locator('#statsEdPalette').selectOption('heat');
  await page.locator('#btnStatsEdSave').click();
  const doc = await savedDoc(request);
  expect(doc.dashboards[0].items[0].spec.view.palette).toBe('heat');
});

// ---------------------------------------------------------------------------
// Toutes les sources (lot 4)
// ---------------------------------------------------------------------------

async function waitTask(request, taskId) {
  await expect.poll(async () => (await (await request.get(`/tasks/${taskId}`)).json()).state,
    { timeout: 30_000 }).toBe('finished');
}

// Les logs vivent hors de /clear_database : vidés en entrée et en sortie.
async function clearLogs(request) {
  expect((await request.post('/api/logs/clear')).ok()).toBeTruthy();
}

async function importPosesLogs(request) {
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

async function deleteAllDatasets(request) {
  const res = await request.get('/api/evolution/datasets');
  for (const dataset of (await res.json()).datasets) {
    expect((await request.delete(`/api/evolution/datasets/${dataset.id}`)).ok()).toBeTruthy();
  }
}

// Sort des archivées sans date : préférence globale de la carte Évolution,
// partagée par le run — remise à « hide » (défaut) en sortie.
async function setUndatedArchives(request, mode) {
  expect((await request.put('/api/settings', { data: { evolution_undated_archives: mode } })).ok()).toBeTruthy();
}

async function createDataset(request, name, fixture = EVOLUTION_FIXTURE) {
  const created = await request.post('/api/evolution/datasets', { data: { name } });
  expect(created.status()).toBe(201);
  const { dataset } = await created.json();
  const imported = await request.post(`/api/evolution/datasets/${dataset.id}/import`, {
    multipart: { files: { name: path.basename(fixture), mimeType: 'text/csv', buffer: fs.readFileSync(fixture) } },
  });
  expect(imported.status()).toBe(202);
  await waitTask(request, (await imported.json()).task_id);
  return dataset.id;
}

test('Mes poses : trouvailles et favoris reçus, comparés à mes trouvailles', async ({ page, request }) => {
  await importPosesLogs(request);
  try {
    let { errors, card: received } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'none', view: { chart: 'number' },
    }, 'M');
    const snap = await snapshot(page);
    expect(snap.sources['poses.received']).toBe(12);
    expect(snap.sources['poses.favorites']).toBe(3);
    expect(received.series).toEqual([[12]]);
    await expect(card(page, received.id).locator('.stats-card-title')).toHaveText('Trouvailles reçues');
    await expect(page.locator('#statsDataNote')).toContainText('12 trouvailles reçues');

    // Éditeur : sept sources personnelles, aucune source Évolution ; une 2ᵉ
    // source s'ajoute (mes trouvailles).
    await cardAction(page, received.id, 'edit');
    await expect(page.locator('#statsEdSource option')).toHaveCount(7);
    await expect(page.locator('#statsEdSource option[value^="evolution"]')).toHaveCount(0);
    await page.locator('#statsEdSource').selectOption('poses.favorites');
    await expect(page.locator('#statsEdPreviewNumber .stats-number-value')).toHaveText('3');
    await page.locator('#statsEdSource').selectOption('finds');
    await page.locator('#btnStatsEdAddSource').click();
    // Une seule période, deux sources : le bloc de comparaison parle de
    // « séries », et « à date » (qui coupe des périodes) est masqué.
    await expect(page.locator('#statsEdCompareBlock')).toBeVisible();
    await expect(page.locator('#statsEdLayoutLabel')).toHaveText('Présentation des séries');
    await expect(page.locator('#statsEdToDateRow')).toBeHidden();
    await page.locator('#statsEdExtraSource0').selectOption('poses.received');
    await expect(page.locator('#statsEdPreviewNumber .stats-number-block')).toHaveCount(2);
    await expect(page.locator('#statsEdPreviewNumber .stats-number-delta')).toHaveText(/−6 \(−50\s?%\) par rapport aux trouvailles reçues/);
    await page.locator('#btnStatsEdSave').click();
    const saved = (await snapshot(page)).cards[0];
    expect(saved.extraSources).toEqual(['poses.received']);
    expect(saved.seriesSources).toEqual(['finds', 'poses.received']);
    expect(saved.series).toEqual([[6], [12]]);

    // Mes visiteurs : une dimension propre à Mes poses.
    ({ card: received } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'finder', view: { chart: 'bar', orientation: 'horizontal' },
    }));
    expect(received.keys.length).toBeGreaterThan(1);
    expect(received.series[0].reduce((a, b) => a + b, 0)).toBe(12);
    expect(errors).toEqual([]);
  } finally {
    await clearLogs(request);
  }
});

// Mes poses enrichi (2026-12-13) : tous les logs et leur type, taux de
// favoris, visiteurs nouveaux ou habitués, statut des caches posées — et la
// galerie qui les propose.
test('Mes poses : tous les logs, taux de favoris, nouveaux visiteurs, caches posées', async ({ page, request }) => {
  await importPosesLogs(request);
  try {
    // Taux de favoris : 3 favoris sur 12 trouvailles reçues.
    let { errors, card: chart } = await openWithChart(page, request, {
      source: 'poses.received', measure: { op: 'mean', field: 'fav_rate' }, groupBy: 'none', view: { chart: 'number' },
    }, 'M');
    expect(chart.series).toEqual([[25]]);
    await expect(card(page, chart.id).locator('.stats-number-value')).toHaveText(/^25,0\s?%$/);
    await expect(card(page, chart.id).locator('.stats-card-title')).toHaveText('Taux de favoris — Trouvailles reçues');

    // Tous les logs, par type : les 12 trouvailles et l'alerte de Bob en
    // font partie, avec les logs du poseur (entretien, désactivations…).
    ({ card: chart } = await openWithChart(page, request, {
      source: 'poses.logs', groupBy: 'log_kind', periods: [{ kind: 'all' }], view: { chart: 'bar' },
    }));
    const byKind = Object.fromEntries(chart.keys.map((key, i) => [key, chart.series[0][i]]));
    expect(byKind).toMatchObject({ find: 12, alert: 1, maintenance: 1, disable: 2, enable: 2 });

    // Filtre propre au graphique sur le type de log (« Alertes et entretiens »).
    ({ card: chart } = await openWithChart(page, request, {
      source: 'poses.logs', groupBy: 'none', filters: { log_kind: ['alert', 'maintenance'] }, view: { chart: 'number' },
    }, 'M'));
    expect(chart.series).toEqual([[2]]);

    // Visiteurs : le premier log de chacun est « nouveau », les autres
    // « déjà venu » — quatre trouveurs pour 12 trouvailles.
    ({ card: chart } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'newcomer', periods: [{ kind: 'all' }], view: { chart: 'bar' },
    }));
    expect(chart.keys).toEqual(['new', 'returning']);
    expect(chart.series[0]).toEqual([4, 8]);

    // Caches posées : statut actuel (huit caches, dont des archivées).
    ({ card: chart } = await openWithChart(page, request, {
      source: 'owned', groupBy: 'status', periods: [{ kind: 'all' }], view: { chart: 'bar' },
    }));
    expect(chart.keys).toEqual(['active', 'archived']);
    expect(chart.series[0].reduce((a, b) => a + b, 0)).toBe(8);
    expect(chart.series[0][1]).toBeGreaterThan(0);

    // Galerie : les rubriques des poses et leurs questions.
    await page.locator('#btnStatsAddChart').click();
    const gallery = page.locator('#statsGalleryModal');
    await expect(gallery).toBeVisible();
    await expect(gallery.locator('#statsGallerySection-poses_visitors [data-question]')).toHaveCount(9);
    await expect(gallery.locator('#statsGallerySection-poses_caches [data-question]')).toHaveCount(14);
    await gallery.locator('[data-question="dnf_rate_caches"]').click();
    await expect(gallery).toBeHidden();
    const added = (await snapshot(page)).cards.at(-1);
    await expect(card(page, added.id).locator('.stats-card-title')).toHaveText('Mes caches les plus coriaces');
    // Des pourcentages, classés du plus coriace au moins coriace.
    const rates = added.series[0];
    expect(rates.length).toBeGreaterThan(1);
    expect(rates.every((v) => v === null || (v >= 0 && v <= 100))).toBe(true);
    expect([...rates].sort((a, b) => b - a)).toEqual(rates);
    expect(errors).toEqual([]);
  } finally {
    await clearLogs(request);
  }
});

// Lot 2 (2026-12-13) : frise de vie des caches et courbes de lancement.
test('Mes poses : frise de vie des caches et courbes de lancement', async ({ page, request }) => {
  await importPosesLogs(request);
  try {
    let { errors, card: chart } = await openWithChart(page, request, {
      source: 'poses.logs', groupBy: 'cache', splitBy: 'log_kind', periods: [{ kind: 'all' }],
      filters: { log_kind: ['find', 'dnf', 'alert', 'maintenance'] }, view: { chart: 'lifeline', top: 50 },
    }, 'XL');
    expect(chart.chart).toBe('lifeline');
    expect(chart.keys.length).toBeGreaterThan(3);
    await expect(card(page, chart.id).locator('canvas').first()).toBeVisible();
    await expect(card(page, chart.id).locator('.stats-card-title')).toHaveText('Logs par cache');
    if (process.env.VISUAL_OUT) await card(page, chart.id).screenshot({ path: `${process.env.VISUAL_OUT}/stats-lifeline.png` });

    // Courbes de lancement : une par cache, cumul croissant, nulles au-delà
    // de l'âge de la cache.
    ({ card: chart } = await openWithChart(page, request, {
      source: 'poses.received', measure: { op: 'launch' }, groupBy: 'months_since_pub', splitBy: 'cache',
      periods: [{ kind: 'all' }], view: { chart: 'line' },
    }));
    expect(chart.series.length).toBeGreaterThan(1);
    for (const values of chart.series) {
      const known = values.filter((v) => v !== null);
      expect(known.length).toBeGreaterThan(0);
      expect(known).toEqual([...known].sort((a, b) => a - b));
    }
    if (process.env.VISUAL_OUT) await card(page, chart.id).screenshot({ path: `${process.env.VISUAL_OUT}/stats-launch.png` });

    // Galerie : la frise y est, et s'ajoute en grande hauteur.
    await page.locator('#btnStatsAddChart').click();
    const gallery = page.locator('#statsGalleryModal');
    await expect(gallery.locator('[data-question="lifeline_caches"]')).toBeVisible();
    await gallery.locator('[data-question="launch_generations"]').click();
    await expect(gallery).toBeHidden();
    const added = (await snapshot(page)).cards.at(-1);
    await expect(card(page, added.id).locator('.stats-card-title')).toHaveText('Mes caches démarrent-elles moins vite ?');
    expect(errors).toEqual([]);
  } finally {
    await clearLogs(request);
  }
});

// Lot 3 (2026-12-13) : premier trouveur, caches endormies, fidélité,
// matrice caches × mois, tableau « Mes poses » tout prêt.
test('Mes poses : premier trouveur, caches endormies, matrice et tableau tout prêt', async ({ page, request }) => {
  await importPosesLogs(request);
  try {
    // Chasseurs de FTF : une première trouvaille par cache trouvée.
    let { errors, card: chart } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'finder', filters: { first_find: ['ftf'] }, periods: [{ kind: 'all' }],
      view: { chart: 'bar', orientation: 'horizontal' },
    });
    const ftf = chart.series[0].reduce((a, b) => a + b, 0);
    expect(ftf).toBeGreaterThan(1);
    expect(ftf).toBeLessThanOrEqual(7);

    // Délai médian avant le premier trouveur : un nombre de jours.
    ({ card: chart } = await openWithChart(page, request, {
      source: 'poses.received', measure: { op: 'median', field: 'ftf_delay' }, groupBy: 'none', periods: [{ kind: 'all' }],
      view: { chart: 'number' },
    }, 'M'));
    expect(chart.series[0][0]).toBeGreaterThanOrEqual(0);
    await expect(card(page, chart.id).locator('.stats-number-value')).toHaveText(/^\d[\d\s ]* j$/);

    // Caches endormies : seulement celles encore en place, jours depuis la
    // dernière trouvaille, du plus long au plus court.
    ({ card: chart } = await openWithChart(page, request, {
      source: 'poses.received', measure: { op: 'since_last' }, groupBy: 'cache', filters: { status: ['active'] },
      periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value' },
    }));
    const days = chart.series[0];
    expect(days.length).toBeGreaterThan(1);
    expect([...days].sort((a, b) => b - a)).toEqual(days);

    // Matrice caches × mois : une ligne par cache trouvée.
    ({ card: chart } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'month', splitBy: 'cache', periods: [{ kind: 'all' }],
      view: { chart: 'heatmap', top: 50 },
    }, 'XL'));
    expect(chart.series.length).toBe(ftf);
    if (process.env.VISUAL_OUT) await card(page, chart.id).screenshot({ path: `${process.env.VISUAL_OUT}/stats-matrix.png` });

    // Nouveau tableau « Mes caches posées » : ses graphiques de départ.
    await page.locator('#btnStatsDashboards').click();
    await page.locator('#statsDashboardMenu [data-action="new-dashboard"]').click();
    await expect(page.locator('#statsNewDashboardModal')).toBeVisible();
    await page.locator('#statsNewKindPoses').check();
    await expect(page.locator('#statsNewName')).toHaveValue('Mes poses');
    await page.locator('#btnStatsNewDashboardCreate').click();
    await expect(page.locator('#statsNewDashboardModal')).toBeHidden();
    await expect(page.locator('.stats-card')).toHaveCount(9);
    await expect(page.locator('.stats-card .stats-card-title').first()).toHaveText('Mes visiteurs');
    if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/stats-poses-dashboard.png`, fullPage: true });
    expect(errors).toEqual([]);
  } finally {
    await clearLogs(request);
  }
});

// « Autres » (2026-12-13) : souvent plus grand que tout le reste, il
// écrasait les barres — masqué par défaut, sa valeur écrite en note, la case
// « Dessiner « Autres » » de l'éditeur le remet.
test('barres : « Autres » non dessiné par défaut, remis par l’éditeur', async ({ page, request }) => {
  await importPosesLogs(request);
  try {
    const { errors, card: chart } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'finder', periods: [{ kind: 'all' }],
      view: { chart: 'bar', orientation: 'horizontal', top: 3 },
    });
    // Quatre trouveurs, top 3 : le quatrième n'est pas dessiné.
    expect(chart.keys).toHaveLength(3);
    expect(chart.keys).not.toContain('__others__');
    await expect(card(page, chart.id).locator('.stats-card-note')).toContainText('« Autres » (1) non dessiné');

    await cardAction(page, chart.id, 'edit');
    await openEdSection(page, 'statsEdValuesSection');
    await expect(page.locator('#statsEdOthersRow')).toBeVisible();
    await expect(page.locator('#statsEdOthers')).not.toBeChecked();
    await page.locator('#statsEdOthers').check();
    await page.locator('#btnStatsEdSave').click();
    await expect(page.locator('#statsEditorModal')).toBeHidden();
    const saved = (await snapshot(page)).cards[0];
    expect(saved.keys).toHaveLength(4);
    expect(saved.keys.at(-1)).toBe('__others__');
    await expect(card(page, chart.id).locator('.stats-card-note')).not.toContainText('non dessiné');
    expect(errors).toEqual([]);
  } finally {
    await clearLogs(request);
  }
});

// La confidentialité des pseudos (poses_names_privacy) s'applique aussi aux
// graphiques « par trouveur » de la page : initiales, exclusions et libellé
// masqué, avec le discriminant « #n » qui garde des comptes exacts.
test('Mes poses : la confidentialité des pseudos s\'applique aux trouveurs', async ({ page, request }) => {
  await importPosesLogs(request);
  expect((await request.put('/api/settings', {
    data: { poses_names_privacy: { mode: 'initials', exclude: ['bob'] } },
  })).ok()).toBeTruthy();
  try {
    const { errors, card: received } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'finder', view: { chart: 'bar', orientation: 'horizontal' },
    });
    // Quatre trouveurs, aucun pseudo en clair : Alice, Chloé et Testeur en
    // initiales discriminées, Bob exclu sous le libellé masqué.
    expect(received.keys.length).toBe(4);
    expect(received.keys.filter((k) => /^[A-Z]\. #\d+$/.test(k)).length).toBe(3);
    expect(received.keys.filter((k) => k.startsWith('Un visiteur #')).length).toBe(1);
    expect(received.keys.some((k) => ['Alice', 'Bob', 'Chloé', 'Testeur'].includes(k))).toBe(false);
    // Les comptes restent exacts malgré les formes masquées.
    expect(received.series[0].reduce((a, b) => a + b, 0)).toBe(12);
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { poses_names_privacy: { mode: 'show', exclude: [] } } });
    await clearLogs(request);
  }
});

// « Actualiser » relit les préférences (loadUserSettings({ force: true })) :
// un mode de confidentialité changé entre-temps s'applique sans recharger.
test('Mes poses : Actualiser relit la confidentialité des pseudos', async ({ page, request }) => {
  await importPosesLogs(request);
  expect((await request.put('/api/settings', {
    data: { poses_names_privacy: { mode: 'show', exclude: [] } },
  })).ok()).toBeTruthy();
  const NAMES = ['Alice', 'Bob', 'Chloé', 'Testeur'];
  try {
    const { errors, card: received } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'finder', view: { chart: 'bar', orientation: 'horizontal' },
    });
    expect(received.keys).toEqual(expect.arrayContaining(NAMES));

    expect((await request.put('/api/settings', {
      data: { poses_names_privacy: { mode: 'initials', exclude: [] } },
    })).ok()).toBeTruthy();
    await page.locator('#btnStatsRefresh').click();
    await expect.poll(async () => (await snapshot(page)).cards[0].keys
      ?.some((k) => NAMES.includes(k))).toBe(false);
    const keys = (await snapshot(page)).cards[0].keys;
    expect(keys.length).toBe(4);
    expect(keys.filter((k) => /^[A-Z]\. #\d+$/.test(k)).length).toBe(4);
    expect((await snapshot(page)).cards[0].series[0].reduce((a, b) => a + b, 0)).toBe(12);
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { poses_names_privacy: { mode: 'show', exclude: [] } } });
    await clearLogs(request);
  }
});

// Préférences illisibles : un réglage de confidentialité ne se devine pas —
// les sources Mes poses sont indisponibles (jamais les pseudos en clair),
// et « Réessayer » repart d'une lecture réussie.
test('Mes poses : préférences illisibles → indisponible, pas en clair', async ({ page, request }) => {
  await importPosesLogs(request);
  try {
    await page.route('**/api/settings', (route) => (
      route.request().method() === 'GET' ? route.abort() : route.continue()));
    const { errors, card: received } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'finder', view: { chart: 'bar', orientation: 'horizontal' },
    });
    const me = card(page, received.id);
    await expect(me.locator('.stats-card-unavailable')).toBeVisible();
    let snap = await snapshot(page);
    expect(snap.sourceErrors).toEqual(expect.arrayContaining(['poses.received']));
    expect(snap.cards[0].keys).toBeNull();

    await page.unroute('**/api/settings');
    await me.locator('.stats-card-retry').click();
    await expect(me.locator('.stats-chart')).toBeVisible();
    snap = await snapshot(page);
    expect(snap.sourceErrors).toEqual([]);
    expect(snap.cards[0].keys).toEqual(expect.arrayContaining(['Alice', 'Bob', 'Chloé', 'Testeur']));
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { poses_names_privacy: { mode: 'show', exclude: [] } } });
    await clearLogs(request);
  }
});

test('Évolution : un tableau à part, lié à son jeu, sans sources personnelles', async ({ page, request }) => {
  await deleteAllDatasets(request);
  await setUndatedArchives(request, 'hide');
  const datasetId = await createDataset(request, 'Zone de test');
  try {
    const errors = await openStats(page);
    await page.locator('#btnStatsDashboards').click();
    await page.locator('#statsDashboardMenu [data-action="new-dashboard"]').click();
    const modal = page.locator('#statsNewDashboardModal');
    await expect(modal).toBeVisible();
    await page.locator('#statsNewKindEvolution').check();
    await expect(page.locator('#statsNewDataset')).toHaveValue(String(datasetId));
    await expect(page.locator('#statsNewName')).toHaveValue('Zone de test');
    await page.locator('#btnStatsNewDashboardCreate').click();
    await expect(modal).toBeHidden();

    let snap = await snapshot(page);
    expect(snap.dashboard).toMatchObject({ kind: 'evolution', dataset: datasetId, name: 'Zone de test' });
    expect(snap.cards.length).toBe(5);
    expect(snap.cards.every((c) => c.source.startsWith(`evolution:${datasetId}`))).toBe(true);
    // Caches actives : 3 ; publications et archivages datés par année (2020).
    // GC1A03, archivée sans date, suit le réglage de la carte (« hide » :
    // écartée) — avant le 2026-11-29, la page la comptait parmi les publiées.
    expect(snap.cards[0].series).toEqual([[3]]);
    expect(snap.cards[2].seriesSources).toEqual([`evolution:${datasetId}`, `evolution:${datasetId}:archived`]);
    expect(snap.cards[2].series).toEqual([[5], [2]]);
    await expect(page.locator('#statsDashboardKind')).toHaveText('Évolution · Zone de test');
    await expect(page.locator('#statsDataNote')).toContainText('5 caches publiées');
    await expect(page.locator('#statsDataNote')).toContainText('1 archivée sans date, non comptée');

    // Réglage changé sur la carte (« keep ») : « Actualiser » le relit —
    // GC1A03 publiée et active jusqu'au bout.
    await setUndatedArchives(request, 'keep');
    await page.locator('#btnStatsRefresh').click();
    await expect.poll(async () => (await snapshot(page)).cards[0].series).toEqual([[4]]);
    expect((await snapshot(page)).cards[2].series).toEqual([[6], [2]]);
    await expect(page.locator('#statsDataNote')).toContainText('1 archivée sans date, comptée active');
    await setUndatedArchives(request, 'hide');
    await page.locator('#btnStatsRefresh').click();
    await expect.poll(async () => (await snapshot(page)).cards[0].series).toEqual([[3]]);

    // Galerie et éditeur : seulement ce qui concerne la zone.
    await page.locator('#btnStatsAddChart').click();
    await expect(page.locator('#statsGalleryModal [data-question^="evo_"]')).toHaveCount(50);
    await expect(page.locator('#statsGalleryModal [data-question="total"]')).toHaveCount(0);
    await page.locator('#statsGalleryModal [data-question="custom"]').click();
    await expect(page.locator('#statsEdSource option')).toHaveCount(2);
    await expect(page.locator('#statsEdSource option[value="finds"]')).toHaveCount(0);
    // Bootstrap ignore une fermeture pendant le fondu d'ouverture : attendre
    // qu'il soit fini avant « Annuler » (sinon l'éditeur reste ouvert et
    // couvre la barre — échec intermittent du 2026-11-15).
    await page.waitForFunction(() => {
      const el = document.getElementById('statsEditorModal');
      const { Modal } = window.bootstrap || window.tabler || {};
      return el.classList.contains('show') && !Modal?.getInstance(el)?._isTransitioning;
    });
    await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
    await expect(page.locator('#statsEditorModal')).toBeHidden();

    // Retour au tableau personnel par le menu.
    await page.locator('#btnStatsDashboards').click();
    await page.locator(`#statsDashboardMenu [data-dashboard-id="${snap.dashboards[0].id}"]`).click();
    await expect.poll(async () => (await snapshot(page)).dashboard.kind).toBe('personal');

    // Barrière à la lecture : un graphique Évolution posé dans un tableau
    // personnel est écarté.
    const doc = await savedDoc(request);
    doc.dashboards[0].items.push({ size: 'M', spec: { source: `evolution:${datasetId}`, groupBy: 'year' } });
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    await page.reload();
    await page.waitForFunction(() => window.mygcflowStatsReady === true);
    snap = await snapshot(page);
    expect(snap.cards.every((c) => !c.source.startsWith('evolution'))).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await setUndatedArchives(request, 'hide');
    await deleteAllDatasets(request);
  }
});

// ---------------------------------------------------------------------------
// Sources indisponibles : expliquer, relancer (jamais un faux zéro)
// ---------------------------------------------------------------------------

test('une source en échec : la carte explique et « Réessayer » recharge', async ({ page, request }) => {
  let fail = true;
  await page.route('**/api/stats/dnf', async (route) => {
    if (fail) return route.abort();
    return route.fulfill({ json: { features: [{ type: 'Feature', geometry: null, properties: {
      source_kind: 'dnf', record_uid: 'dnf:GC1ABCD', gc_code: 'GC1ABCD', name: 'Sans issue',
      cache_type: 'Traditional Cache', date_find: '2024-03-05', dnf_dates: ['2024-03-05'],
      found: false } }], logs: 1 } });
  });
  const { errors, card: target } = await openWithChart(page, request, { source: 'dnf', groupBy: 'year' });
  const me = card(page, target.id);
  await expect(me.locator('.stats-card-unavailable')).toBeVisible();
  await expect(me.locator('.stats-card-unavailable')).toContainText('Mes DNF');
  await expect(page.locator('#statsDataNote')).toContainText('données indisponibles');
  let snap = await snapshot(page);
  expect(snap.sourceErrors).toEqual(['dnf']);
  expect(snap.cards[0].unavailable).toEqual(['dnf']);
  expect(snap.cards[0].series).toBeNull();

  fail = false;
  await me.locator('.stats-card-retry').click();
  await expect(me.locator('.stats-chart')).toBeVisible();
  snap = await snapshot(page);
  expect(snap.sourceErrors).toEqual([]);
  expect(snap.cards[0].unavailable).toBeNull();
  expect(snap.cards[0].series).toEqual([[1]]);
  await expect(page.locator('#statsDataNote')).toContainText('1 DNF');
  expect(errors).toEqual([]);
});

test('une source en échec : l\'aperçu de l\'éditeur le dit aussi, et relance', async ({ page, request }) => {
  let fail = true;
  await page.route('**/api/stats/dnf', async (route) => {
    if (fail) return route.abort();
    return route.fulfill({ json: { features: [{ type: 'Feature', geometry: null, properties: {
      source_kind: 'dnf', record_uid: 'dnf:GC1ABCD', gc_code: 'GC1ABCD', name: 'Sans issue',
      cache_type: 'Traditional Cache', date_find: '2024-03-05', dnf_dates: ['2024-03-05'],
      found: false } }], logs: 1 } });
  });
  const { errors, card: target } = await openWithChart(page, request,
    { source: 'dnf', groupBy: 'none', view: { chart: 'number' } }, 'S');
  // Même explication que la carte : pas de « 0 » qui ressemble à un vrai zéro.
  await cardAction(page, target.id, 'edit');
  const preview = page.locator('#statsEdPreviewNumber');
  await expect(preview.locator('.stats-card-unavailable')).toBeVisible();
  await expect(preview.locator('.stats-card-unavailable')).toContainText('Mes DNF');
  await expect(preview.locator('.stats-number-value')).toHaveCount(0);

  fail = false;
  await preview.locator('.stats-card-retry').click();
  await expect(preview.locator('.stats-number-value')).toHaveText('1');
  await expect.poll(async () => (await snapshot(page)).sourceErrors).toEqual([]);
  // La carte derrière s'est redessinée avec la vraie valeur.
  await expect(card(page, target.id).locator('.stats-number-value')).toHaveText('1');
  expect(errors).toEqual([]);
});

test('Évolution : durée de vie, survie par année, âge du parc, poseurs', async ({ page, request }) => {
  await deleteAllDatasets(request);
  await setUndatedArchives(request, 'hide');
  const datasetId = await createDataset(request, 'Zone de test');
  try {
    // Fixture : 5 publiées en janvier 2020 (GC1A03, archivée sans date,
    // écartée), dont GC1A02 (3 jours) et GC1A05 (4 jours) archivées ; un
    // seul propriétaire, « Testeur ».
    const evo = `evolution:${datasetId}`;
    const all = [{ kind: 'all' }];
    const doc = { v: 1, active: 'e1', dashboards: [{ id: 'e1', name: 'Zone', kind: 'evolution',
      dataset: datasetId, period: { kind: 'all' }, items: [
        { size: 'L', spec: { id: 'c0ff01', source: evo, groupBy: 'year', splitBy: 'status', periods: all,
          view: { chart: 'bar', stack: true } } },
        { size: 'M', spec: { id: 'c0ff02', source: `${evo}:archived`, groupBy: 'lifetime', periods: all } },
        { size: 'S', spec: { id: 'c0ff03', source: evo, groupBy: 'none', measure: { op: 'active_mean', field: 'age' },
          periods: all, view: { chart: 'number' } } },
        { size: 'M', spec: { id: 'c0ff04', source: evo, groupBy: 'owner', measure: { op: 'active' }, periods: all } },
        { size: 'S', spec: { id: 'c0ff05', source: `${evo}:archived`, groupBy: 'none',
          measure: { op: 'mean', field: 'lifetime' }, periods: all, view: { chart: 'number' } } }] }] };
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    const errors = await openStats(page);
    const [survival, lifetime, parkAge, owners, meanLifetime] = (await snapshot(page)).cards;
    // Ce qui reste de 2020 : 3 encore actives, 2 archivées (dans cet ordre).
    expect(survival).toMatchObject({ splitBy: 'status', keys: [2020], series: [[3], [2]] });
    // Archivées après 1 à 7 jours (tranche 1), aucune « encore active ».
    expect(lifetime).toMatchObject({ groupBy: 'lifetime', keys: [1], series: [[2]] });
    // Âge moyen des actives au 8 janvier 2020 (dernier événement) :
    // GC1A01 7 j, GC1A04 6 j, GC1A06 1 j — en années.
    expect(parkAge.measure).toBe('active_mean:age');
    expect(parkAge.series[0][0]).toBeCloseTo(14 / 3 / 365.25, 9);
    expect(parkAge.title).toBe('Âge moyen des actives');
    expect(owners).toMatchObject({ keys: ['Testeur'], series: [[3]] });
    expect(meanLifetime.series[0][0]).toBeCloseTo(3.5 / 365.25, 9);
    expect(meanLifetime.title).toBe('Durée de vie moyenne — Caches archivées');
    // Valeur affichée en années.
    await expect(card(page, 'c0ff03').locator('.stats-number-value')).toHaveText('0,0 an');

    // L'éditeur propose les nouvelles dimensions et mesures pour Évolution.
    await cardAction(page, 'c0ff01', 'edit');
    await expect(page.locator('#statsEditorModal')).toBeVisible();
    const offered = (select, value) => page.locator(`${select} option[value="${value}"]`)
      .evaluate((o) => !o.hidden && !o.disabled);
    for (const dim of ['lifetime', 'status', 'owner', 'published_year']) {
      expect(await offered('#statsEdGroupBy', dim), dim).toBe(true);
    }
    for (const key of ['active_mean:age', 'active_mean:difficulty', 'distinct:owner']) {
      expect(await offered('#statsEdMeasure', key), key).toBe(true);
    }
    expect(errors).toEqual([]);
  } finally {
    await deleteAllDatasets(request);
  }
});

test('Évolution : courbes de survie, mélange à 100 %, reste à trouver, médiane', async ({ page, request }) => {
  await deleteAllDatasets(request);
  await setUndatedArchives(request, 'hide');
  const datasetId = await createDataset(request, 'Zone de test');
  try {
    // Fixture : génération 2020 de 5 caches (GC1A03, archivée sans date,
    // écartée) ; GC1A02 et GC1A05 archivées après 3 et 4 jours ; export du
    // 10 janvier 2026 (le « présent » du jeu). Aucune trouvée.
    const evo = `evolution:${datasetId}`;
    const all = [{ kind: 'all' }];
    const doc = { v: 1, active: 'e1', dashboards: [{ id: 'e1', name: 'Zone', kind: 'evolution',
      dataset: datasetId, period: { kind: 'all' }, items: [
        { size: 'L', spec: { id: 'c0ff01', source: evo, measure: { op: 'survival' }, groupBy: 'years_since', periods: all } },
        { size: 'L', spec: { id: 'c0ff02', source: evo, groupBy: 'year', splitBy: 'container', periods: all,
          view: { chart: 'bar', stack: true }, compare: { normalize: 'share' } } },
        { size: 'S', spec: { id: 'c0ff03', source: evo, measure: { op: 'unfound' }, groupBy: 'none', periods: all, view: { chart: 'number' } } },
        { size: 'S', spec: { id: 'c0ff04', source: `${evo}:archived`, measure: { op: 'median', field: 'lifetime' },
          groupBy: 'none', periods: all, view: { chart: 'number' } } }] }] };
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    const errors = await openStats(page);
    const [survival, mix, unfound, median] = (await snapshot(page)).cards;
    // Une génération (2020), 100 % à la pose, 60 % un an après ; fin 2020 +
    // 5 ans ≤ 10 janvier 2026 : 6 points.
    expect(survival).toMatchObject({ chart: 'line', groupBy: 'years_since', periods: ['2020'] });
    expect(survival.keys).toEqual([0, 1, 2, 3, 4, 5]);
    expect(survival.series).toEqual([[100, 60, 60, 60, 60, 60]]);
    // Chaque pile fait 100 %.
    const sums = mix.keys.map((_, i) => mix.series.reduce((sum, s) => sum + (s[i] || 0), 0));
    expect(sums.map(Math.round)).toEqual(mix.keys.map(() => 100));
    expect(unfound.series).toEqual([[3]]);
    await expect(card(page, 'c0ff03').locator('.stats-number-value')).toHaveText('3');
    expect(median.measure).toBe('median:lifetime');
    expect(median.series[0][0]).toBeCloseTo(3.5 / 365.25, 9);
    expect(errors).toEqual([]);
  } finally {
    await deleteAllDatasets(request);
  }
});

test("Évolution : relevés de l'export — favoris, altitude, Premium", async ({ page, request }) => {
  await deleteAllDatasets(request);
  await setUndatedArchives(request, 'hide');
  const datasetId = await createDataset(request, 'Zone relevés', READINGS_FIXTURE);
  try {
    // En place : GC1A01 (30 favoris, 1 800 m, Premium), GC1A04 (3, 300 m),
    // GC1A06 (1, 2 600 m, Premium) ; publiées : + GC1A02, GC1A05 (0, 50 et
    // 60 m) — GC1A03, archivée sans date, écartée.
    const evo = `evolution:${datasetId}`;
    const all = [{ kind: 'all' }];
    const doc = { v: 1, active: 'e1', dashboards: [{ id: 'e1', name: 'Zone', kind: 'evolution',
      dataset: datasetId, period: { kind: 'all' }, items: [
        { size: 'M', spec: { id: 'c0ff01', source: evo, measure: { op: 'active' }, groupBy: 'favorites', periods: all } },
        { size: 'M', spec: { id: 'c0ff02', source: evo, measure: { op: 'active' }, groupBy: 'elevation', periods: all } },
        { size: 'S', spec: { id: 'c0ff03', source: evo, measure: { op: 'max', field: 'elevation' }, groupBy: 'none', periods: all, view: { chart: 'number' } } },
        { size: 'L', spec: { id: 'c0ff04', source: evo, groupBy: 'year', splitBy: 'premium', periods: all,
          view: { chart: 'bar', stack: true }, compare: { normalize: 'share' } } },
        { size: 'S', spec: { id: 'c0ff05', source: evo, measure: { op: 'sum', field: 'favorites' }, groupBy: 'none', periods: all, view: { chart: 'number' } } }] }] };
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    const errors = await openStats(page);
    const [favorites, elevation, highest, premium, total] = (await snapshot(page)).cards;
    // Tranches : 1 à 4 favoris (GC1A04, GC1A06), 25 à 49 (GC1A01) ; « aucun
    // favori » existe (archivées GC1A02, GC1A05) mais sans cache en place.
    expect(favorites).toMatchObject({ keys: [0, 1, 4], series: [[0, 2, 1]] });
    // Moins de 100 m (archivées), 250 à 500 m, 1 500 à 2 000 m, 2 500 m et plus.
    expect(elevation).toMatchObject({ keys: [0, 2, 5, 7], series: [[0, 1, 1, 1]] });
    expect(highest.series).toEqual([[2600]]);
    await expect(card(page, 'c0ff03').locator('.stats-number-value')).toHaveText(/^2\s?600 m$/);
    // 2 Premium sur 5 publiées en 2020.
    const bySplit = Object.fromEntries(premium.series.map((values, i) => [i, values[0]]));
    expect(Object.values(bySplit).map(Math.round).sort((a, b) => a - b)).toEqual([40, 60]);
    expect(total.series).toEqual([[34]]);
    // Relevés présents : pas d'invitation à réimporter.
    await expect(page.locator('#statsDataNote')).not.toContainText('réimportez');

    // Jeu importé avant leur prise en compte (meta.extras = 0) : la note le dit.
    await page.route(`**/api/evolution/datasets/${datasetId}/data`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.meta = { ...body.meta, extras: 0 };
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    await page.waitForFunction(() => window.mygcflowStatsReady === true);
    await expect(page.locator('#statsDataNote')).toContainText('réimportez vos exports');
    expect(errors).toEqual([]);
  } finally {
    await deleteAllDatasets(request);
  }
});

test("Évolution : la date du dernier export est le « présent » du jeu", async ({ page, request }) => {
  await deleteAllDatasets(request);
  await setUndatedArchives(request, 'hide');
  const datasetId = await createDataset(request, 'Zone de test');
  try {
    // Export simulé au 10 janvier 2020, juste après les poses de la fixture
    // (1er → 7 janvier 2020) : « cette année » est 2020, pas l'année réelle
    // — sans cela, ses publications comptaient pour zéro.
    await page.route(`**/api/evolution/datasets/${datasetId}/data`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.meta = { ...body.meta, snapshotDate: '2020-01-10' };
      await route.fulfill({ response, json: body });
    });
    const doc = { v: 1, active: 'e1', dashboards: [{ id: 'e1', name: 'Zone', kind: 'evolution',
      dataset: datasetId, period: { kind: 'all' }, items: [
        { size: 'S', spec: { id: 'c0ff01', source: `evolution:${datasetId}`, groupBy: 'none',
          periods: [{ kind: 'current', unit: 'year' }], view: { chart: 'number' } } },
        { size: 'M', spec: { id: 'c0ff02', source: `evolution:${datasetId}`, groupBy: 'month',
          periods: [{ kind: 'current', unit: 'year' }], view: { chart: 'bar' } } }] }] };
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    const errors = await openStats(page);
    const snap = await snapshot(page);
    const jan10 = Date.UTC(2020, 0, 10) / 86400000;
    expect(snap.dataToday).toBe(jan10);
    expect(snap.today).toBeGreaterThan(jan10);
    // 5 publications (GC1A03, archivée sans date, écartée par « hide »).
    expect(snap.cards[0].series).toEqual([[5]]);
    expect(snap.cards[0].periods).toEqual(['2020 (en cours)']);
    // Les mois d'après l'export n'ont pas de valeur (ni zéro trompeur).
    expect(snap.cards[1].series[0][0]).toBe(5);
    expect(snap.cards[1].series[0].slice(1).every((v) => v === null)).toBe(true);
    await expect(page.locator('#statsDataNote'))
      .toContainText("Données au 10 janvier 2020 (dernier export) : les périodes en cours s'arrêtent là");
    expect(errors).toEqual([]);
  } finally {
    await deleteAllDatasets(request);
  }
});

test('un jeu Évolution en erreur (≠ 404) est relançable', async ({ page, request }) => {
  await deleteAllDatasets(request);
  const datasetId = await createDataset(request, 'Zone de test');
  try {
    let fail = true;
    await page.route(`**/api/evolution/datasets/${datasetId}/data`, async (route) => {
      if (fail) return route.fulfill({ status: 500, json: { error: 'x' } });
      return route.continue();
    });
    const doc = { v: 1, active: 'e1', dashboards: [{ id: 'e1', name: 'Zone', kind: 'evolution',
      dataset: datasetId, period: { kind: 'all' }, items: [
        { size: 'M', spec: { id: 'c0ff01', source: `evolution:${datasetId}`, groupBy: 'year' } }] }] };
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    const errors = await openStats(page);
    const snap = await snapshot(page);
    expect(snap.sourceErrors).toContain(`evolution:${datasetId}`);
    expect(snap.cards[0].unavailable).toContain(`evolution:${datasetId}`);
    // Erreur temporaire : pas « n'existe plus », pas de comptes nuls.
    await expect(page.locator('#statsDataNote')).toContainText('indisponibles');
    await expect(page.locator('#statsDataNote')).not.toContainText("n'existe plus");

    fail = false;
    await card(page, snap.cards[0].id).locator('.stats-card-retry').click();
    await expect.poll(async () => (await snapshot(page)).sourceErrors).toEqual([]);
    expect((await snapshot(page)).cards[0].series).not.toBeNull();
    expect(errors).toEqual([]);
  } finally {
    await deleteAllDatasets(request);
  }
});

test('un jeu supprimé (404) dit « n\'existe plus », sans bloc de relance', async ({ page, request }) => {
  await deleteAllDatasets(request);
  const datasetId = await createDataset(request, 'Zone de test');
  try {
    await page.route(`**/api/evolution/datasets/${datasetId}/data`,
      (route) => route.fulfill({ status: 404, json: { error: 'x' } }));
    const doc = { v: 1, active: 'e1', dashboards: [{ id: 'e1', name: 'Zone', kind: 'evolution',
      dataset: datasetId, period: { kind: 'all' }, items: [
        { size: 'M', spec: { id: 'c0ff01', source: `evolution:${datasetId}`, groupBy: 'year' } }] }] };
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    await openStats(page);
    const snap = await snapshot(page);
    expect(snap.sourceErrors).toEqual([]);
    expect(snap.cards[0].unavailable).toBeNull();
    await expect(page.locator('#statsDataNote')).toContainText("n'existe plus");
    await expect(card(page, snap.cards[0].id).locator('.stats-card-retry')).toHaveCount(0);
  } finally {
    await deleteAllDatasets(request);
  }
});

test('carte par zones Évolution : « Voir sur la carte » ouvre le jeu du graphique', async ({ page, request }) => {
  await deleteAllDatasets(request);
  const datasetId = await createDataset(request, 'Jeu zones');
  const otherId = await createDataset(request, 'Autre jeu');
  try {
    // Le dernier jeu mémorisé est l'AUTRE : sans le paramètre « dataset »,
    // la page Évolution ouvrirait celui-là.
    expect((await request.put('/api/settings', { data: { evolution_dataset_id: otherId } })).ok()).toBeTruthy();
    const doc = { v: 1, active: 'e1', dashboards: [{ id: 'e1', name: 'Zone', kind: 'evolution',
      dataset: datasetId, period: { kind: 'all' }, items: [
        { size: 'XL', spec: { id: 'c0ff02', source: `evolution:${datasetId}`,
            measure: { op: 'active' }, groupBy: 'zone_subregion',
            periods: [{ kind: 'all' }], view: { chart: 'map' } } }] }] };
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    const errors = await openStats(page);
    // Les contours arrivent après le premier rendu : attendre le dessin.
    await expect.poll(async () => (await snapshot(page)).cards[0]?.zones?.drawn ?? 0,
      { timeout: 15_000 }).toBeGreaterThan(0);
    const snap = await snapshot(page);

    await page.evaluate((id) => {
      const host = document.querySelector(`.stats-card[data-chart-id="${id}"] .stats-chart`);
      window.echarts.getInstanceByDom(host).trigger('click', { componentType: 'series', seriesType: 'map', name: 'FR-29', seriesIndex: 0 });
    }, snap.cards[0].id);
    const modal = page.locator('.gcm-confirm-modal');
    await expect(modal).toContainText('Finistère');
    await modal.locator('[data-gcm-role="confirm"]').click();
    await page.waitForURL(new RegExp(`/evolution\\?dataset=${datasetId}&`));
    await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);
    // Le bon jeu est ouvert (et devient le mémorisé), l'aperçu est en pause.
    await expect(page.locator('#selectEvolutionDataset')).toHaveValue(String(datasetId));
    await expect.poll(() => page.evaluate(() => window.mygcflowEntryLink?.applied ?? null), { timeout: 30_000 }).toBe(true);
    expect(await page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState())).toBe('paused');
    expect(new URL(page.url()).search).toBe('');
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { evolution_dataset_id: null } });
    await deleteAllDatasets(request);
  }
});

test('Évolution : un clic sur une date ouvre la carte du jeu en pause à ce jour', async ({ page, request }) => {
  await deleteAllDatasets(request);
  await setUndatedArchives(request, 'hide');
  const datasetId = await createDataset(request, 'Jeu dates');
  const otherId = await createDataset(request, 'Autre jeu');
  try {
    expect((await request.put('/api/settings', { data: { evolution_dataset_id: otherId } })).ok()).toBeTruthy();
    const evo = `evolution:${datasetId}`;
    const doc = { v: 1, active: 'e1', dashboards: [{ id: 'e1', name: 'Zone', kind: 'evolution',
      dataset: datasetId, period: { kind: 'all' }, items: [
        { size: 'M', spec: { id: 'c0ff01', source: evo, groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
        { size: 'M', spec: { id: 'c0ff02', source: evo, groupBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bar' } } }] }] };
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    const errors = await openStats(page);
    const click = (id) => page.evaluate((chartId) => {
      const host = document.querySelector(`.stats-card[data-chart-id="${chartId}"] .stats-chart`);
      window.echarts.getInstanceByDom(host).trigger('click', { componentType: 'series', seriesType: 'bar', seriesIndex: 0, dataIndex: 0 });
    }, id);
    const modal = page.locator('.gcm-confirm-modal');

    // Catégorie : filtrer le tableau seulement (pas de carte à montrer).
    await click('c0ff02');
    await expect(modal).toBeVisible();
    await expect(modal.locator('[data-gcm-role="filter"]')).toBeVisible();
    await expect(modal.locator('[data-gcm-role="confirm"]')).toHaveCount(0);
    await modal.locator('[data-gcm-role="cancel"]').click();
    await expect(modal).toHaveCount(0);

    // Année 2020 : filtrer, ou la carte en pause à la fin de la case — le
    // dernier événement du jeu (archivage de GC1A05, 8 janvier 2020).
    await click('c0ff01');
    await expect(modal).toContainText('ouvrir la carte Évolution en pause au 8 janvier 2020');
    await expect(modal.locator('[data-gcm-role="filter"]')).toBeVisible();
    await modal.locator('[data-gcm-role="confirm"]').click();
    await page.waitForURL(new RegExp(`/evolution\\?dataset=${datasetId}&at=2020-01-08`));
    await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);
    await expect(page.locator('#selectEvolutionDataset')).toHaveValue(String(datasetId));
    await expect.poll(() => page.evaluate(() => window.mygcflowEntryLink?.applied ?? null), { timeout: 30_000 }).toBe(true);
    const at = await page.evaluate(async () => {
      const pkg = await import('/static/js/index.js');
      const position = pkg.getTimelineState()?.position;
      return { state: pkg.previewPlaybackState(), day: position ? position.toDateString() : null };
    });
    expect(at).toEqual({ state: 'paused', day: new Date(2020, 0, 8).toDateString() });
    expect(await page.evaluate(() => window.mygcflowEntryLink.outside)).toBe(false);
    await page.locator('#btnQuickStop').click();

    // Date hors de la plage d'animation (avant la première pose) : la carte
    // s'arrête au bord, et le dit.
    await page.goto(`/evolution?dataset=${datasetId}&at=2019-06-01`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => window.mygcflowEntryLink?.applied ?? null), { timeout: 30_000 }).toBe(true);
    expect(await page.evaluate(() => window.mygcflowEntryLink.outside)).toBe(true);
    await expect(page.locator('.gcm-toast.show', { hasText: "Cette date sort de la plage de l'animation" })).toBeVisible();
    await page.locator('#btnQuickStop').click();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { evolution_dataset_id: null } });
    await deleteAllDatasets(request);
  }
});

test('trouvailles en échec au démarrage : erreur avec relance, pas une base vide', async ({ page }) => {
  // Avant : l'échec des trouvailles était fatal à la page, et tout vide
  // affichait « importer ses trouvailles ». Maintenant : écran d'erreur.
  await serveFinds(page, { fail: true });
  const errors = await openStats(page);
  await expect(page.locator('#statsLoadError')).toBeVisible();
  await expect(page.locator('#statsLoadErrorText')).toHaveText("Vos trouvailles n'ont pas pu être chargées.");
  await expect(page.locator('#statsEmptyState')).toBeHidden();

  // La relance recharge la page : le tableau s'ouvre avec les données.
  await serveFinds(page);
  await page.locator('#btnStatsRetry').click();
  await expect(page.locator('#statsDashboard')).toBeVisible();
  expect((await snapshot(page)).rows).toBe(6);
  expect(errors).toEqual([]);
});

test('liste des jeux Évolution en échec : erreur, pas une base vide', async ({ page, request }) => {
  await deleteAllDatasets(request);
  await page.route('**/api/stats/finds', (route) => route.fulfill({ json: { count: 0 } }));
  await page.route('**/api/evolution/datasets', (route) => route.abort());
  const errors = await openStats(page);
  await expect(page.locator('#statsLoadError')).toBeVisible();
  await expect(page.locator('#statsLoadErrorText')).toHaveText("Vos jeux Évolution n'ont pas pu être chargés.");
  await expect(page.locator('#statsEmptyState')).toBeHidden();

  // Relance avec les routes réparées : les trouvailles ouvrent le tableau.
  await page.unroute('**/api/evolution/datasets');
  await page.unroute('**/api/stats/finds');
  await page.locator('#btnStatsRetry').click();
  await expect(page.locator('#statsDashboard')).toBeVisible();
  expect(errors).toEqual([]);
});

test('trouvailles en échec : un tableau Évolution reste ouvrable', async ({ page, request }) => {
  // Le chargement des trouvailles n'est plus obligatoire : le tableau dont
  // la source fonctionne s'ouvre, l'échec reste relevé dans sourceErrors.
  await deleteAllDatasets(request);
  const datasetId = await createDataset(request, 'Zone de test');
  try {
    await page.route('**/api/stats/finds', (route) => route.abort());
    const doc = { v: 1, active: 'e1', dashboards: [{ id: 'e1', name: 'Zone', kind: 'evolution',
      dataset: datasetId, period: { kind: 'all' }, items: [
        { size: 'M', spec: { id: 'c0ff01', source: `evolution:${datasetId}`, groupBy: 'year' } }] }] };
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
    const errors = await openStats(page);
    await expect(page.locator('#statsDashboard')).toBeVisible();
    const snap = await snapshot(page);
    expect(snap.dashboard.kind).toBe('evolution');
    expect(snap.sourceErrors).toContain('finds');
    expect(snap.cards[0].unavailable).toBeNull();
    expect(snap.cards[0].keys.length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  } finally {
    await page.unroute('**/api/stats/finds');
    await deleteAllDatasets(request);
  }
});

// ---------------------------------------------------------------------------
// Performance : cache de résultats, cartes réutilisées, dessin différé
// ---------------------------------------------------------------------------

test('grand tableau : les cartes lointaines se dessinent au défilement', async ({ page, request }) => {
  const items = Array.from({ length: 15 }, (_, i) => ({ size: 'S',
    spec: { id: 'df00' + String(i).padStart(2, '0'), source: 'finds', groupBy: 'year' } }));
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Grand', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  const snap = await snapshot(page);
  // Tous les résultats sont calculés, seul le dessin est différé.
  expect(snap.cards.every((c) => c.series)).toBeTruthy();
  expect(snap.cards[0].rendered).toBe(true);
  expect(snap.cards.some((c) => c.deferred)).toBe(true);
  expect(snap.cards.filter((c) => c.deferred).every((c) => !c.rendered)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(async () => (await snapshot(page)).cards.every((c) => c.rendered)).toBe(true);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Confort : périmètre visible, valeurs + CSV, Annuler, animations réduites
// ---------------------------------------------------------------------------

test('les filtres propres sont lisibles sur la carte, sans infobulle', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request,
    { groupBy: 'cache_type', filters: { cache_type: ['Multi-cache'] } });
  const scope = card(page, target.id).locator('.stats-card-scope');
  await expect(scope).toBeVisible();
  await expect(scope).toContainText('Filtres propres');
  await expect(scope).toContainText('Multi-cache');
  expect(errors).toEqual([]);
});

test('« Voir les valeurs » : tableau fidèle au graphique, export CSV', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'cache_type' });
  const shown = (await snapshot(page)).cards[0];
  await cardAction(page, target.id, 'values');
  await expect(page.locator('#statsValuesModal')).toBeVisible();
  const rows = page.locator('#statsValuesTable tbody tr');
  await expect(rows).toHaveCount(shown.keys.length);
  await expect(page.locator('#statsValuesTable')).toContainText('Multi-cache');
  const download = page.waitForEvent('download');
  await page.locator('#btnStatsValuesCsv').click();
  expect((await download).suggestedFilename()).toBe(`${shown.title}.csv`);
  expect(errors).toEqual([]);
});

test('« Comprendre ce chiffre » : source, période et périmètre du calcul', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'cache_type' });
  await cardAction(page, target.id, 'explain');
  await expect(page.locator('#statsExplainModal')).toBeVisible();
  const dl = page.locator('#statsExplainList');
  await expect(dl).toContainText('Mes trouvailles');
  await expect(dl).toContainText('Toute la période');
  await expect(dl).toContainText('enregistrements comptés');
  await expect(dl).toContainText('par type de cache');
  expect(errors).toEqual([]);
});

test('« Comprendre ce chiffre » distingue période du tableau et période propre', async ({ page, request }) => {
  // Le graphique a sa propre période (« Toute la période ») : elle prime sur
  // celle du tableau (« Cette année »).
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'cache_type', periods: [{ kind: 'all' }],
  });
  await page.locator('#statsGlobalPeriod').selectOption({ label: 'Cette année' });
  await cardAction(page, target.id, 'explain');
  const dl = page.locator('#statsExplainList');
  await expect(dl).toContainText('Toute la période');
  await expect(dl).not.toContainText('Cette année');
  expect(errors).toEqual([]);
});

test('« Annuler » restaure la carte supprimée', async ({ page, request }) => {
  const errors = await openStats(page);
  const before = (await snapshot(page)).cards;
  const victim = before[0];
  await cardAction(page, victim.id, 'delete');
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(card(page, victim.id)).toHaveCount(0);
  const undo = page.locator('.gcm-toast.show .gcm-toast-action');
  await expect(undo).toHaveText('Annuler');
  await undo.click();
  const restored = (await snapshot(page)).cards;
  expect(restored.length).toBe(before.length);
  expect(restored[0].id).toBe(victim.id);
  await expect(card(page, victim.id)).toHaveCount(1);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(before.length);
  expect(errors).toEqual([]);
});

test('« Annuler » restaure le tableau de bord supprimé, à sa place et actif', async ({ page, request }) => {
  const errors = await openStats(page);
  const first = (await snapshot(page)).dashboard;

  // Un second tableau, actif (la duplication le rend actif).
  await dashboardAction(page, 'duplicate-dashboard');
  await expect.poll(async () => (await snapshot(page)).dashboards.length).toBe(2);
  const copy = (await snapshot(page)).dashboard;
  expect(copy.id).not.toBe(first.id);
  await expect.poll(async () => (await savedDoc(request))?.active).toBe(copy.id);

  // Suppression confirmée : le premier tableau redevient actif.
  await dashboardAction(page, 'delete-dashboard');
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).dashboards.length).toBe(1);
  expect((await snapshot(page)).dashboard.id).toBe(first.id);

  // « Annuler » dans le toast : le tableau revient à sa place (2ᵉ) et actif.
  const undo = page.locator('.gcm-toast.show .gcm-toast-action');
  await expect(undo).toHaveText('Annuler');
  await undo.click();
  await expect.poll(async () => (await snapshot(page)).dashboards.length).toBe(2);
  const snap = await snapshot(page);
  expect(snap.dashboards.map((d) => d.id)).toEqual([first.id, copy.id]);
  expect(snap.dashboard.id).toBe(copy.id);
  expect(snap.dashboard.name).toBe(copy.name);

  // Le fichier serveur finit avec les deux tableaux, actif sur le restauré.
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.map((d) => d.id)).toEqual([first.id, copy.id]);
  await expect.poll(async () => (await savedDoc(request))?.active).toBe(copy.id);
  expect(errors).toEqual([]);
});

test('« Restaurer une copie… » ramène les tableaux de la copie choisie', async ({ page, request }) => {
  const errors = await openStats(page);

  // État A : le tableau renommé, enregistré.
  await page.locator('#btnStatsRename').click();
  await page.locator('#statsRenameInput').fill('État A');
  await page.locator('#statsRenameForm button[type="submit"]').click();
  await expect(page.locator('#statsDashboardName')).toHaveText('État A');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.name).toBe('État A');

  // Copie datée déterministe, écrite directement dans le runtime E2E : la
  // copie du jour posée par le serveur contiendrait « État A » ou « État B »
  // selon le timing (et le premier écrit de la journée pour les specs
  // précédents) — une copie au passé lointain ne bouge pas.
  const docA = await savedDoc(request);
  const historyDir = path.join(process.env.MYGCFLOW_E2E_RUNTIME, 'config', 'dashboards-history');
  fs.mkdirSync(historyDir, { recursive: true });
  fs.writeFileSync(path.join(historyDir, 'dashboards-2024-12-25.json'), JSON.stringify(docA));

  // État B : le tableau renommé à nouveau, enregistré.
  await page.locator('#btnStatsRename').click();
  await page.locator('#statsRenameInput').fill('État B');
  await page.locator('#statsRenameForm button[type="submit"]').click();
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.name).toBe('État B');

  // La copie posée est listée avec sa date en lisible et son résumé.
  await page.locator('#btnStatsDashboards').click();
  await page.locator('#statsDashboardMenu [data-action="restore-copies"]').click();
  const modal = page.locator('#statsCopiesModal');
  await expect(modal).toBeVisible();
  const row = modal.locator('[data-copy-id="dashboards-2024-12-25.json"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('25 décembre 2024');
  await expect(row).toContainText('1 tableau');
  await expect(row).toContainText('État A');

  // Confirmation (destructeur pour l'état courant, copié au préalable),
  // puis le document de la copie est adopté : rien à enregistrer.
  await row.locator('[data-restore-copy]').click();
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#statsDashboardName')).toHaveText('État A');
  expect((await snapshot(page)).save.dirty).toBe(false);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.name).toBe('État A');

  // L'état B survit dans la copie de prudence horodatée, listée avec l'heure.
  await expect.poll(async () => {
    const copies = (await (await request.get('/api/dashboards/copies')).json()).copies;
    return copies.some((copy) => copy.time && copy.dashboards?.[0]?.name === 'État B');
  }).toBe(true);
  expect(errors).toEqual([]);
});

test('« réduire les animations » est respecté par les graphiques', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = await openStats(page);
  expect((await snapshot(page)).reduceMotion).toBe(true);
  const durations = await page.evaluate(() => {
    const chart = window.echarts.getInstanceByDom(document.querySelector('.stats-chart'));
    const option = chart.getOption();
    return [option.animationDuration, option.animationDurationUpdate];
  });
  expect(durations).toEqual([0, 0]);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Organisation (lot 5)
// ---------------------------------------------------------------------------

// Actions des menus du titre : les sorties (imprimer, image, vidéo, fichier)
// vivent dans « Exporter », la gestion des tableaux dans le chevron.
async function dashboardAction(page, action) {
  const share = ['export-dashboard', 'print-dashboard', 'image-dashboard',
    'copy-image-dashboard', 'video-dashboard'].includes(action);
  await page.locator(share ? '#btnStatsShare' : '#btnStatsDashboards').click();
  await page.locator(`${share ? '#statsShareMenu' : '#statsDashboardMenu'} [data-action="${action}"]`).click();
}

test('glisser une carte par sa poignée la déplace', async ({ page, request }) => {
  const errors = await openStats(page);
  const before = (await snapshot(page)).cards.map((c) => c.id);
  // La 3ᵉ carte déposée sur la moitié gauche de la 1ʳᵉ : elle passe devant.
  await card(page, before[2]).locator('.stats-card-grip')
    .dragTo(card(page, before[0]), { targetPosition: { x: 12, y: 60 } });
  await expect.poll(async () => (await snapshot(page)).cards.map((c) => c.id).slice(0, 3))
    .toEqual([before[2], before[0], before[1]]);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[0]?.spec?.id).toBe(before[2]);
  // Plus rien de « glissable » ni de repère d'insertion après le dépôt.
  await expect(page.locator('.stats-card[draggable="true"], .drop-before, .drop-after')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('le coin de la carte change sa largeur et sa hauteur', async ({ page, request }) => {
  await page.setViewportSize({ width: 1400, height: 1000 });
  const errors = await openStats(page);
  const target = (await snapshot(page)).cards[3];
  expect(target).toMatchObject({ size: 'M', heightKey: 'M' });
  const corner = card(page, target.id).locator('.stats-card-resize');
  await corner.scrollIntoViewIfNeeded();
  const box = await corner.boundingBox();
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  // Environ deux colonnes et demie de plus, et vers le bas.
  await page.mouse.move(box.x + 8 + 270, box.y + 8 + 120, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await snapshot(page)).cards[3]).toMatchObject({ size: 'L', heightKey: 'L' });
  expect(Math.round((await snapshot(page)).cards[3].height)).toBe(460);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[3]?.height).toBe('L');
  expect(errors).toEqual([]);
});

test('éditeur : la hauteur se choisit, sauf pour un chiffre clé', async ({ page }) => {
  await openStats(page);
  const cards = (await snapshot(page)).cards;
  // Taille et hauteur vivent dans la section « Dans le tableau de bord »,
  // fermée en modification : l'ouvrir pour éprouver le masquage réel.
  await cardAction(page, cards[0].id, 'edit');
  await openEdSection(page, 'statsEdCardSection');
  await expect(page.locator('#statsEdHeightCol')).toBeHidden();
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  await cardAction(page, cards[3].id, 'edit');
  await openEdSection(page, 'statsEdCardSection');
  await expect(page.locator('#statsEdHeightCol')).toBeVisible();
  await page.locator('#statsEdHeight').selectOption('L');
  await page.locator('#btnStatsEdSave').click();
  expect((await snapshot(page)).cards[3].height).toBe(460);
});

test('exporter un graphique en image vectorielle', async ({ page }) => {
  await openStats(page);
  const target = (await snapshot(page)).cards[3];
  const download = page.waitForEvent('download');
  await cardAction(page, target.id, 'export-svg');
  const file = await download;
  expect(file.suggestedFilename()).toBe(`${target.title}.svg`);
  const svg = fs.readFileSync(await file.path(), 'utf-8');
  expect(svg.startsWith('<svg')).toBe(true);
  expect(svg).toContain('2026');
});

test('partager un tableau de bord : export, import, duplication', async ({ page, request }) => {
  const errors = await openStats(page);
  const original = await snapshot(page);

  const download = page.waitForEvent('download');
  await dashboardAction(page, 'export-dashboard');
  const file = await download;
  expect(file.suggestedFilename()).toBe('Mon tableau de bord.json');
  const content = JSON.parse(fs.readFileSync(await file.path(), 'utf-8'));
  expect(content.format).toBe('mygcflow-dashboard');
  expect(content.dashboard.items.length).toBe(original.cards.length);

  // Réimport : un 2ᵉ tableau, identique, devenu actif.
  await page.locator('#statsImportInput').setInputFiles({
    name: 'partage.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content)),
  });
  await expect.poll(async () => (await snapshot(page)).dashboards.length).toBe(2);
  let snap = await snapshot(page);
  expect(snap.dashboard.id).not.toBe(original.dashboard.id);
  expect(snap.cards.map((c) => c.groupBy)).toEqual(original.cards.map((c) => c.groupBy));
  expect(snap.cards[0].id).not.toBe(original.cards[0].id);

  // Un fichier qui n'est pas un tableau de bord : refusé, rien n'est ajouté.
  await page.locator('#statsImportInput').setInputFiles({
    name: 'autre.json', mimeType: 'application/json', buffer: Buffer.from('{"bonjour": 1}'),
  });
  await expect(page.locator('.modal.show, .gcm-toast.show').filter({ hasText: "n'est pas un tableau de bord" }).first()).toBeVisible();
  expect((await snapshot(page)).dashboards.length).toBe(2);

  // Duplication : une copie nommée « (copie) ».
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal.show')).toHaveCount(0);
  await dashboardAction(page, 'duplicate-dashboard');
  await expect.poll(async () => (await snapshot(page)).dashboards.length).toBe(3);
  snap = await snapshot(page);
  expect(snap.dashboard.name).toBe('Mon tableau de bord (copie)');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.length).toBe(3);
  expect(errors).toEqual([]);
});

test('« Exporter » réunit les sorties ; le chevron gère les tableaux', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsShare').click();
  const share = page.locator('#statsShareMenu');
  await expect(share).toBeVisible();
  for (const action of ['print-dashboard', 'image-dashboard', 'copy-image-dashboard',
    'video-dashboard', 'export-dashboard']) {
    await expect(share.locator(`[data-action="${action}"]`)).toBeVisible();
  }
  await page.keyboard.press('Escape');

  // Le titre lui-même ouvre le menu des tableaux : changer, créer, importer
  // et exporter le fichier (côte à côte), supprimer.
  const toggle = page.locator('#btnStatsDashboards');
  await expect(toggle.locator('#statsDashboardName')).toHaveText('Mon tableau de bord');
  await expect(page.locator('#statsDashboardCount')).toBeHidden();
  await toggle.click();
  const manage = page.locator('#statsDashboardMenu');
  await expect(manage).toBeVisible();
  for (const action of ['new-dashboard', 'duplicate-dashboard', 'import-dashboard', 'export-dashboard', 'delete-dashboard']) {
    await expect(manage.locator(`[data-action="${action}"]`)).toBeVisible();
  }
  // Importer et exporter se suivent.
  const actions = await manage.locator('[data-action]').evaluateAll((els) => els.map((el) => el.dataset.action));
  expect(actions.indexOf('export-dashboard')).toBe(actions.indexOf('import-dashboard') + 1);
  expect(await manage.locator('[data-action="print-dashboard"]').count()).toBe(0);

  // Deux tableaux : le titre le dit.
  await manage.locator('[data-action="duplicate-dashboard"]').click();
  await expect(page.locator('#statsDashboardCount')).toHaveText('2 tableaux');
  expect(errors).toEqual([]);
});

test('« Exporter » : les sorties du tableau sont grisées quand il est vide', async ({ page, request }) => {
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Vide', period: { kind: 'all' }, items: [] }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  await page.locator('#btnStatsShare').click();
  const share = page.locator('#statsShareMenu');
  await expect(share).toBeVisible();
  // Les trois sorties : bouton disabled, raison en bulle sur le <li>
  // (un bouton disabled ne montre pas sa propre bulle).
  for (const action of ['image-dashboard', 'copy-image-dashboard', 'video-dashboard']) {
    const button = share.locator(`[data-action="${action}"]`);
    await expect(button).toBeDisabled();
    await expect(button.locator('..')).toHaveAttribute('title', /.+/);
  }
  // Impression et fichier restent utilisables sur un tableau vide.
  await expect(share.locator('[data-action="print-dashboard"]')).toBeEnabled();
  await expect(share.locator('[data-action="export-dashboard"]')).toBeEnabled();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('impression : sans les commandes, et toujours sur fond clair', async ({ page, request }) => {
  await openStats(page);
  const select = page.locator('#appHeaderTheme');
  const original = await select.inputValue();
  try {
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#btnStatsAddChart')).toBeHidden();
    await expect(page.locator('.stats-card-menu').first()).toBeHidden();
    await expect(page.locator('.stats-card').first()).toBeVisible();
    await page.emulateMedia({ media: 'screen' });

    await select.selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  } finally {
    await select.selectOption(original);
    await expect.poll(async () => (await (await request.get('/api/settings')).json()).theme).toBe(original);
  }
});

test('impression : les graphiques différés hors écran sont dessinés', async ({ page, request }) => {
  // Seize cartes XL : seules celles proches de l'écran sont dessinées au
  // chargement ; l'impression doit toutes les produire — sans quoi les
  // cartes jamais défilées sortaient vides sur le papier.
  const items = Array.from({ length: 16 }, (_, i) => ({ size: 'XL', spec: {
    id: (0xaaaa00 + i).toString(16), groupBy: 'year', view: { chart: 'bar' } } }));
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Grand tableau',
    period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  let snap = await snapshot(page);
  expect(snap.cards.filter((c) => c.deferred).length).toBeGreaterThan(0);

  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  snap = await snapshot(page);
  expect(snap.cards.every((c) => !c.deferred)).toBe(true);
  expect(snap.cards.every((c) => c.rendered)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Retour à la carte (lot 6)
// ---------------------------------------------------------------------------

// Position à l'écran d'une valeur (barre ou point) d'un graphique ECharts.
async function markPosition(page, chartId, seriesIndex, key) {
  return page.evaluate(({ chartId, seriesIndex, key }) => {
    const host = document.querySelector(`.stats-card[data-chart-id="${chartId}"] .stats-chart`);
    const chart = window.echarts.getInstanceByDom(host);
    const card = window.getStatsPageSnapshot().cards.find((c) => c.id === chartId);
    const k = card.keys.indexOf(key);
    const value = card.series[seriesIndex][k];
    const [x, y] = chart.convertToPixel({ seriesIndex }, [k, value / 2]);
    const rect = host.getBoundingClientRect();
    return { x: rect.left + x, y: rect.top + y };
  }, { chartId, seriesIndex, key });
}

test('un clic sur une barre ouvre la carte filtrée sur ces trouvailles', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'cache_type', view: { chart: 'bar', orientation: 'vertical' },
  });
  expect(target.linksToMap).toBe(true);
  const { x, y } = await markPosition(page, target.id, 0, 'Multi-cache');
  await page.mouse.click(x, y);
  const modal = page.locator('.gcm-confirm-modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('Multi-cache');
  await modal.locator('[data-gcm-role="confirm"]').click();

  await expect(page).toHaveURL(/\/$/);
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await expect(page.locator('#filtersCounter')).toContainText('2 / 6', { timeout: 30_000 });
  const selection = await page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection')));
  expect(selection.type).toEqual(['Multi-cache']);
  expect(errors).toEqual([]);
});

test('un clic sur une barre peut filtrer le tableau de bord', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'cache_type', view: { chart: 'bar', orientation: 'vertical' },
  });
  const { x, y } = await markPosition(page, target.id, 0, 'Multi-cache');
  await page.mouse.click(x, y);
  const modal = page.locator('.gcm-confirm-modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('Multi-cache');
  await modal.locator('[data-gcm-role="filter"]').click();
  // La valeur s'ajoute aux filtres du tableau, la pastille le montre.
  await expect(page.locator('#statsFiltersSummary')).toContainText('Multi-cache');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.filters)
    .toEqual({ cache_type: ['Multi-cache'] });
  await expect(page).toHaveURL(/\/stats$/);
  // « Annuler » dans le toast restaure les filtres.
  await page.locator('.gcm-toast.show .gcm-toast-action').click();
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.filters)
    .toEqual({});
  expect(errors).toEqual([]);
});

test('un clic sur une année règle la période du tableau', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'year', view: { chart: 'bar' },
  });
  const year = target.keys.at(-1);
  const { x, y } = await markPosition(page, target.id, 0, year);
  await page.mouse.click(x, y);
  const modal = page.locator('.gcm-confirm-modal');
  await expect(modal).toContainText(String(year));
  await modal.locator('[data-gcm-role="filter"]').click();
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.period)
    .toEqual({ kind: 'year', year });
  await expect(page.locator('#statsGlobalPeriod')).toHaveValue(JSON.stringify({ kind: 'year', year }));
  expect(errors).toEqual([]);
});

test('un clic sur une case D/T propose la carte, pas le filtre du tableau', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'dt', view: { chart: 'challenge' },
  }, 'L');
  const filled = target.keys.findIndex((k, i) => target.series[0][i] > 0);
  expect(filled).toBeGreaterThanOrEqual(0);
  const cell = card(page, target.id).locator('.stats-chart');
  const pos = await cell.evaluate((host, { keyIndex }) => {
    const chart = window.echarts.getInstanceByDom(host);
    const option = chart.getOption();
    const d = option.series[0].data.find((item) => item.keyIndex === keyIndex);
    const [cx, cy] = d.value;
    // Centre de la case : grille + demi-case (y inversé : l'index 0 est en haut).
    const grid = option.grid[0];
    const rect = host.getBoundingClientRect();
    return {
        x: rect.left + grid.left + (cx + 0.5) * (grid.width / option.xAxis[0].data.length),
        y: rect.top + grid.top + (cy + 0.5) * (grid.height / option.yAxis[0].data.length),
    };
  }, { keyIndex: filled });
  await page.mouse.click(pos.x, pos.y);
  // Filtrer le tableau sur la case réduirait la grille à cette case : seul
  // le lien vers la carte (difficulté et terrain ensemble) est proposé.
  const modal = page.locator('.gcm-confirm-modal');
  await expect(modal).toBeVisible();
  await expect(modal.locator('[data-gcm-role="filter"]')).toHaveCount(0);
  await expect(modal).toContainText('Ses filtres actuels seront remplacés');
  await modal.locator('[data-gcm-role="cancel"]').click();
  await expect(modal).toHaveCount(0);
  expect((await savedDoc(request))?.dashboards?.[0]?.filters || {}).toEqual({});
  expect(errors).toEqual([]);
});

test("une valeur sans équivalent sur la carte : pas de lien", async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'weekday', view: { chart: 'bar' } });
  expect(target.linksToMap).toBe(false);
  const k = target.series[0].findIndex((v) => v > 0);
  const { x, y } = await markPosition(page, target.id, 0, target.keys[k]);
  await page.mouse.click(x, y);
  await page.waitForTimeout(300);
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  await expect(page).toHaveURL(/\/stats$/);
  expect(errors).toEqual([]);
});

test('envoyer un graphique en panneau vidéo de la carte', async ({ page, request }) => {
  const reset = () => request.put('/api/settings', { data: { stats: { enabled: true, panels: [] } } });
  await reset();
  try {
    const { errors, card: target } = await openWithChart(page, request, {
      groupBy: 'cache_type', view: { chart: 'donut' }, periods: [{ kind: 'year', year: 2026 }],
    });
    // Un anneau s'anime aussi (parts qui balaient) : la vidéo est proposée.
    await card(page, target.id).locator('.stats-card-menu [data-bs-toggle="dropdown"]').click();
    await expect(card(page, target.id).locator('[data-action="video"]')).toBeEnabled();
    await card(page, target.id).locator('.stats-card-menu [data-bs-toggle="dropdown"]').click();

    await cardAction(page, target.id, 'to-panel');
    const modal = page.locator('.gcm-confirm-modal');
    // La période du graphique ne suit pas : c'est dit.
    await expect(modal).toContainText(/période/);
    await modal.locator('[data-gcm-role="confirm"]').click();
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'Mes Géocaches' })).toBeVisible();
    const panels = (await (await request.get('/api/settings')).json()).stats.panels;
    expect(panels).toHaveLength(1);
    expect(panels[0]).toMatchObject({ kind: 'donut', metric: 'cache_type', title: target.title });
    expect(errors).toEqual([]);
  } finally {
    await reset();
  }
});

test('un graphique sans panneau équivalent ne peut pas être envoyé', async ({ page, request }) => {
  const { card: target } = await openWithChart(page, request, { groupBy: 'published_year', view: { chart: 'bar' } });
  await card(page, target.id).locator('.stats-card-menu [data-bs-toggle="dropdown"]').click();
  await expect(card(page, target.id).locator('[data-action="to-panel"]')).toBeDisabled();
});

test('créer une vidéo animée d\'une comparaison', async ({ page, request }) => {
  test.setTimeout(120_000);
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', measure: { op: 'cumulative' }, view: { chart: 'line' },
    periods: [{ kind: 'year', year: 2026 }, { kind: 'year', year: 2025 }],
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 90_000 }).toBe('done');
  const video = (await snapshot(page)).video;
  try {
    // Converti par le serveur : un MP4 dans le dossier des vidéos.
    expect(video.file).toMatch(/\.mp4$/);
    await expect(page.locator('#btnStatsVideoDownload')).toHaveAttribute('href', `/download_video/${encodeURIComponent(video.file)}`);
    await expect(page.locator('#btnStatsVideoReveal')).toBeVisible();
    const head = await request.get(`/download_video/${encodeURIComponent(video.file)}`);
    expect(head.ok()).toBeTruthy();
    expect((await head.body()).length).toBeGreaterThan(1000);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect((await snapshot(page)).video).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    if (video?.file && video.folder) fs.rmSync(path.join(video.folder, video.file), { force: true });
  }
});

// Durée d'un MP4 sans le décoder (le Chromium de Playwright n'a pas H.264,
// un élément <video> n'y lit donc pas la sortie du serveur) : la boîte
// `mvhd` porte l'échelle de temps et la durée de la timeline du film.
function mp4DurationSeconds(buf) {
  const boxes = function* (start, end) {
    let p = start;
    while (p + 8 <= end) {
      const size = buf.readUInt32BE(p);
      const type = buf.toString('ascii', p + 4, p + 8);
      if (size < 8) return;
      yield { type, head: p + 8, end: p + size };
      p += size;
    }
  };
  for (const box of boxes(0, buf.length)) {
    if (box.type !== 'moov') continue;
    for (const sub of boxes(box.head, box.end)) {
      if (sub.type !== 'mvhd') continue;
      // version 1 : dates et durée sur 64 bits (version 0 : 32 bits).
      const v1 = buf.readUInt8(sub.head) === 1;
      const off = v1 ? sub.head + 20 : sub.head + 12;
      const duration = v1 ? Number(buf.readBigUInt64BE(off + 4)) : buf.readUInt32BE(off + 4);
      return duration / buf.readUInt32BE(off);
    }
  }
  return null;
}

test("l'onglet masqué gèle la prise : la vidéo reste fluide", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStatus')).toContainText('Enregistrement', { timeout: 30_000 });

  // ~2 s d'enregistrement visible, puis l'onglet est « masqué » 2 s (shadowing
  // de document.hidden + visibilitychange — ce que lit l'app). Sans le gel,
  // les images de cette fenêtre manqueraient : minuteurs bridés à ~1 i/s.
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    // `delete` retire le shadow et rend le vrai getter.
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });

  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 90_000 }).toBe('done');
  const video = (await snapshot(page)).video;
  try {
    expect(video.hiddenDuringRecording).toBe(true);
    expect(video.pauseFailed).toBeFalsy();
    expect(video.file).toMatch(/\.mp4$/);
    // Le temps masqué est exclu de la prise (pause du MediaRecorder) : la
    // durée du MP4 doit être ~6 s, pas ~8 s (2 s visibles + 2 s masquées
    // + 4 s visibles).
    const body = await (await request.get(`/download_video/${encodeURIComponent(video.file)}`)).body();
    const duration = mp4DurationSeconds(body);
    expect(duration).toBeGreaterThan(6 - 0.7);
    expect(duration).toBeLessThan(6 + 0.7);
    expect(errors).toEqual([]);
  } finally {
    if (video?.file && video.folder) fs.rmSync(path.join(video.folder, video.file), { force: true });
    // Un échec en plein masquage ne doit pas laisser le shadow en place.
    await page.evaluate(() => { delete document.hidden; });
  }
});

test('annuler pendant la conversion arrête la tâche serveur', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée : la tâche répond « running » tant qu'on ne l'annule
  // pas. Deux motifs : « * » ne franchit pas « / », le /cancel en a un dédié.
  let cancelRequested = false;
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-fake-task' }),
    });
  });
  await page.route('**/tasks/stats-fake-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'running', progress: 40 }),
    });
  });
  await page.route('**/tasks/stats-fake-task/cancel', async (route) => {
    cancelRequested = true;
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStatus')).toContainText('Conversion en MP4', { timeout: 30_000 });

  const cancelSent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/cancel'));
  await page.locator('#btnStatsVideoCancel').click();
  // Abandonner en pleine création demande confirmation (« Arrêter »).
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await cancelSent;
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(cancelRequested).toBe(true);
  expect((await snapshot(page)).video).toBeNull();
  expect(errors).toEqual([]);
});

test('la barre couvre l\'enregistrement puis la conversion sans repartir à zéro', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée figée à 40 % : la tâche répond « running » tant
  // qu'on ne l'annule pas (deux motifs : « * » ne franchit pas « / »).
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-bar-task' }),
    });
  });
  await page.route('**/tasks/stats-bar-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'running', progress: 40 }),
    });
  });
  await page.route('**/tasks/stats-bar-task/cancel', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();

  // Enregistrement : première étape de la barre (0 → 70 %), le statut
  // porte un compte à rebours.
  await expect.poll(async () => {
    const status = await page.locator('#statsVideoStatus').textContent();
    const width = await page.locator('#statsVideoProgress').evaluate((el) => el.style.width);
    const percent = Number.parseFloat(width || '');
    return status.includes('reste') && percent > 0 && percent <= 70;
  }, { timeout: 30_000 }).toBe(true);

  // Conversion : deuxième étape (70 → 100 %) — 40 % serveur = 82 % de
  // barre, sans être repassée par zéro.
  await expect(page.locator('#statsVideoStatus')).toContainText('Conversion en MP4', { timeout: 30_000 });
  await expect.poll(async () => page.locator('#statsVideoProgress').evaluate((el) => el.style.width)).toBe('82%');

  // Sortie : annulation confirmée (la tâche stubée tourne toujours).
  await page.locator('#btnStatsVideoCancel').click();
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect((await snapshot(page)).video).toBeNull();
  expect(errors).toEqual([]);
});

test('échec de conversion : le motif et la perte de musique sont dits', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée en échec : la tâche finit en « failed » avec le
  // motif remonté par le serveur (pas de /cancel : la fenêtre reste ouverte).
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-fail-task' }),
    });
  });
  await page.route('**/tasks/stats-fail-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'failed', error: 'Encodage impossible' }),
    });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  // Une musique choisie : mixée pendant la conversion, absente du repli —
  // la note doit le dire en plus du motif.
  await page.locator('#statsVideoMusicFile').setInputFiles(wavFile('fond.wav', 2, 0));
  await expect(page.locator('#statsVideoMusic')).toHaveValue('upload');
  await page.locator('#btnStatsVideoStart').click();
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');

  const note = page.locator('#statsVideoDoneNote');
  await expect(note).toContainText('Encodage impossible');
  await expect(note).toContainText('musique choisie');
  const download = page.locator('#btnStatsVideoDownload');
  // Repli WebM : la prise est délestée — le brut remuxé est servi par
  // /recorded_video/<f> (pas d'objectURL blob: à révoquer).
  await expect(download).toHaveAttribute('href', /^\/recorded_video\/.+\.webm$/);
  await expect(download).toHaveAttribute('download', /\.webm$/);
  // Repli WebM : rien n'est écrit sur disque, « Afficher dans le dossier »
  // est masqué et la copie redevient l'action principale.
  await expect(page.locator('#btnStatsVideoReveal')).toBeHidden();
  await expect(download).toHaveClass(/btn-primary/);
  // Le console.warn est attendu ; `errors` ne collecte que les pageerror.
  expect(errors).toEqual([]);

  // La musique choisie a rejoint les musiques récentes en tâche de fond
  // (préférence globale partagée, cf. AGENTS.md) : attendre que l'écriture
  // ait atterri avant de la vider — sinon elle pourrait ressortir après la
  // remise à zéro.
  await expect.poll(async () => {
    const recent = (await (await request.get('/api/settings')).json()).recording?.audio_recent || [];
    return recent.some((entry) => /^fond-.*\.wav$/.test(entry.file || ''));
  }, { timeout: 15_000 }).toBe(true);
  await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
});

test('vidéo : une musique illisible est refusée dès le choix', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  // Un texte renommé .mp3 : la copie est posée puis sondée au choix —
  // ffmpeg n'y trouve aucune piste, le refus est immédiat (toast +
  // retour à « Sans musique »), pas après l'enregistrement.
  await page.locator('#statsVideoMusicFile').setInputFiles({
    name: 'faux.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('pas de la musique'),
  });
  await expect(page.locator('.gcm-toast.show').filter({ hasText: 'illisible' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#statsVideoMusic')).toHaveValue('');
  expect((await snapshot(page)).video.music).toBeNull();
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('vidéo : une musique récente introuvable est défaite dès le choix', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Une récente dont la copie n'est plus dans audio/ : la sonde répond
    // 404 et le choix est défait dès la sélection.
    expect((await request.put('/api/settings', {
      data: { recording: { audio_recent: [{ file: 'absente.mp3', name: 'Absente' }] } },
    })).ok()).toBeTruthy();
    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await page.locator('#statsVideoMusic').selectOption('lib:absente.mp3');
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'introuvable' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#statsVideoMusic')).toHaveValue('');
    expect((await snapshot(page)).video.music).toBeNull();
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo : un fichier de l\'ordinateur rejoint les musiques récentes', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    // Envoyée puis sondée lisible, la copie entre en tête des musiques
    // récentes (fond-b-<empreinte>.wav, cf. capture._save_uploaded_audio) :
    // référencée, elle n'est plus balayée.
    await page.locator('#statsVideoMusicFile').setInputFiles(wavFile('fond-b.wav', 1, 0));
    await expect(page.locator('#statsVideoMusic')).toHaveValue('upload');
    const recentEntry = async () => {
      const recent = (await (await request.get('/api/settings')).json()).recording?.audio_recent || [];
      return recent.find((entry) => /^fond-b-.*\.wav$/.test(entry.file || '')) || null;
    };
    await expect.poll(recentEntry, { timeout: 15_000 }).not.toBeNull();
    const entry = await recentEntry();
    expect(entry).toMatchObject({ name: 'fond-b.wav', start: 0, end: 0 });
    // Le choix est mémorisé comme une entrée de bibliothèque : la prochaine
    // ouverture la retrouve dans « Musiques récentes » et la repose.
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('statsVideoPrefs') || '{}'));
    expect(prefs.music).toBe('lib:' + entry.file);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo : les réglages de la carte sont repris (bornes, volume)', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Une musique de la bibliothèque, posée directement dans audio/ puis
    // déclarée récente avec ses bornes [3 s, 9 s] ; volume de carte non
    // standard (0,4 — un cran du curseur, pas 5). La conversion doit
    // reprendre ces trois réglages.
    const upload = await request.post('/upload_audio', {
      multipart: { audio: wavFile('fond-carte.wav', 2, 0) },
    });
    expect(upload.ok()).toBeTruthy();
    const audioFile = (await upload.json()).file;
    expect(audioFile).toMatch(/^fond-carte-.*\.wav$/);
    expect((await request.put('/api/settings', {
      data: {
        recording: {
          audio_recent: [{ file: audioFile, name: 'Fond', start: 3, end: 9 }],
          audio_volume: 0.4,
        },
      },
    })).ok()).toBeTruthy();

    // Conversion simulée : le formulaire reçu est relevé, la tâche finit
    // tout de suite (« * » ne franchit pas « / » : ?include_result couvert).
    let received = null;
    await page.route('**/process_recorded_video', async (route) => {
      received = {};
      for (const match of (route.request().postData() || '').matchAll(/name="([^"]+)"\r\n\r\n([^\r\n]*)/g)) {
        received[match[1]] = match[2];
      }
      await route.fulfill({
        status: 202, contentType: 'application/json',
        body: JSON.stringify({ success: true, task_id: 'stats-music-task' }),
      });
    });
    await page.route('**/tasks/stats-music-task*', async (route) => {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ state: 'finished', progress: 100, result: { file: 'music-fake.mp4', folder: null } }),
      });
    });

    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await page.locator('#statsVideoMusic').selectOption('lib:' + audioFile);
    await expect(page.locator('#statsVideoMusic')).toHaveValue('lib:' + audioFile);
    expect((await snapshot(page)).video.music).toMatchObject({ kind: 'library', file: audioFile, start: 3, end: 9 });
    // Le bloc des réglages s'affiche avec la musique : le curseur reprend
    // le volume de la carte (0,4 → 40 %), puis volume et fondus sont
    // réglés dans la fenêtre — c'est eux qui partent à la conversion.
    await expect(page.locator('#statsVideoMusicOptions')).toBeVisible();
    await expect(page.locator('#statsVideoMusicVolume')).toHaveValue('40');
    await page.locator('#statsVideoMusicVolume').fill('55');
    await page.locator('#statsVideoMusicFadeIn').fill('1.5');
    await page.locator('#statsVideoMusicFadeOut').fill('4');
    await page.locator('#statsVideoSize').selectOption('hd');
    await page.locator('#statsVideoDuration').selectOption('6');
    await page.locator('#btnStatsVideoStart').click();
    await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');

    expect(received).toMatchObject({
      audio: audioFile, audio_start: '3', audio_end: '9', audio_volume: '0.55',
      audio_loop: '1', audio_fade_in: '1.5', audio_fade_out: '4',
    });
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [], audio_volume: 1 } } });
  }
});

test('vidéo : un enchaînement de la carte est libellé et utilisable', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Deux morceaux de la bibliothèque, enchaînés par le serveur comme le
    // fait la carte (POST /api/audio/mix → enchainement-<empreinte>.flac).
    const uploadA = await request.post('/upload_audio', {
      multipart: { audio: wavFile('alpha.wav', 5, 0) },
    });
    const uploadB = await request.post('/upload_audio', {
      multipart: { audio: wavFile('beta.wav', 5, 0) },
    });
    expect(uploadA.ok() && uploadB.ok()).toBeTruthy();
    const fileA = (await uploadA.json()).file;
    const fileB = (await uploadB.json()).file;
    const mix = await request.post('/api/audio/mix', {
      data: { tracks: [fileA, fileB], crossfade_seconds: 1 },
    });
    expect(mix.ok()).toBeTruthy();
    const mixFile = (await mix.json()).file;
    expect(mixFile).toMatch(/^enchainement-.*\.flac$/);
    // Entrée récente SANS nom : le serveur y met alors le nom de fichier —
    // le libellé doit retomber sur les morceaux, pas « enchainement-… ».
    expect((await request.put('/api/settings', {
      data: {
        recording: {
          audio_recent: [{
            file: mixFile,
            playlist: [{ file: fileA, name: 'Alpha' }, { file: fileB, name: 'Beta' }],
          }],
        },
      },
    })).ok()).toBeTruthy();

    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    const option = page.locator(`#statsVideoMusic option[value="lib:${mixFile}"]`);
    await expect(option).toHaveCount(1);
    expect(await option.evaluate((o) => o.textContent)).toBe('Enchaînement : Alpha + Beta');
    // La bulle liste les morceaux de l'enchaînement, un par ligne.
    const title = await option.getAttribute('title');
    expect(title).toContain('Alpha');
    expect(title).toContain('Beta');

    // Le mix se choisit comme une autre musique ; la sonde de son fichier
    // donne la durée de l'enchaînement entier, et le hint nomme le sujet.
    await page.locator('#statsVideoMusic').selectOption('lib:' + mixFile);
    await expect(page.locator('#statsVideoMusic')).toHaveValue('lib:' + mixFile);
    await expect(page.locator('#statsVideoMusicHint')).toHaveText(/^Enchaînement de 2 morceaux/, { timeout: 15_000 });
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo : « Écouter » joue la musique choisie puis l\'arrête', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Une musique de la bibliothèque, jouable nativement (wav — pas de
    // repli « playable »), début de passage à 3 s.
    const upload = await request.post('/upload_audio', {
      multipart: { audio: wavFile('ecoute.wav', 30, 0) },
    });
    expect(upload.ok()).toBeTruthy();
    const audioFile = (await upload.json()).file;
    expect((await request.put('/api/settings', {
      data: { recording: { audio_recent: [{ file: audioFile, name: 'Écoute', start: 3, end: 0 }] } },
    })).ok()).toBeTruthy();

    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    const listen = page.locator('#btnStatsMusicListen');
    // Grisé tant qu'aucune musique n'est choisie.
    await expect(listen).toBeDisabled();
    await page.locator('#statsVideoMusic').selectOption('lib:' + audioFile);
    await expect(listen).toBeEnabled();

    await listen.click();
    await expect.poll(async () => (await snapshot(page)).video?.listening?.paused, { timeout: 15_000 }).toBe(false);
    // Le passage choisi commence à sa borne (3 s), pas à 0. `play()` lève
    // `paused` tout de suite, AVANT les métadonnées qui placent la lecture à
    // 3 s : attendre la position (un relevé immédiat lisait 0, ~1 fois sur 4).
    await expect.poll(async () => (await snapshot(page)).video?.listening?.currentTime, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(2.5);
    const listening = (await snapshot(page)).video.listening;
    expect(listening.currentTime).toBeLessThan(8);
    await expect(listen).toHaveAttribute('aria-pressed', 'true');

    // Re-clic : arrêt (aria-pressed retombé, plus d'Audio en cours).
    await listen.click();
    await expect.poll(async () => (await snapshot(page)).video?.listening).toBeNull();
    await expect(listen).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo : « Parcourir… » ouvre le sélecteur de fichier', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    // Le choix d'un fichier vit hors du select : l'ancienne option
    // « Un fichier de mon ordinateur… » s'ouvrait aussi aux flèches.
    const values = await page.locator('#statsVideoMusic option').evaluateAll((options) => options.map((o) => o.value));
    expect(values).not.toContain('pick');
    // Le bouton déclenche le sélecteur natif ; le fichier choisi devient
    // l'option 'upload' en fin de liste (upload + sonde en tâche de fond).
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('#btnStatsMusicBrowse').click(),
    ]);
    await chooser.setFiles(wavFile('parcours.wav', 1, 0));
    await expect(page.locator('#statsVideoMusic')).toHaveValue('upload');
    await expect(page.locator('#statsVideoMusic option[value="upload"]')).toHaveCount(1);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('le focus suit les étapes de la vidéo', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée : la tâche finit tout de suite en « finished »
  // (« * » ne franchit pas « / » : le motif couvre ?include_result=true).
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-focus-task' }),
    });
  });
  await page.route('**/tasks/stats-focus-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'finished', progress: 100, result: { file: 'focus-fake.mp4', folder: null } }),
    });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();
  // « Créer la vidéo » disparaît avec son étape : le focus est passé à
  // « Annuler », seul bouton du pied encore visible (sinon <body>).
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('btnStatsVideoCancel');
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');
  // Phase « done » : le MP4 est déjà dans le dossier des vidéos —
  // « Afficher dans le dossier » est l'action principale et prend le focus.
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('btnStatsVideoReveal');
  await expect(page.locator('#btnStatsVideoReveal')).toHaveClass(/btn-primary/);
  await expect(page.locator('#btnStatsVideoDownload')).toHaveClass(/btn-secondary/);
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('modifier les réglages ramène à l\'étape de préparation', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée : la tâche finit tout de suite en « finished »
  // (« * » ne franchit pas « / » : le motif couvre ?include_result=true).
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-edit-task' }),
    });
  });
  await page.route('**/tasks/stats-edit-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'finished', progress: 100, result: { file: 'edit-fake.mp4', folder: null } }),
    });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  // « Modifier les réglages » n'existe qu'à l'étape finale.
  await expect(page.locator('#btnStatsVideoEdit')).toBeHidden();
  await page.locator('#btnStatsVideoStart').click();
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');

  await expect(page.locator('#btnStatsVideoEdit')).toBeVisible();
  await page.locator('#btnStatsVideoEdit').click();
  await expect(page.locator('#statsVideoSetup')).toBeVisible();
  await expect(page.locator('#btnStatsVideoStart')).toBeVisible();
  // Le focus suit l'étape (même mécanisme qu'à l'ouverture).
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('btnStatsVideoStart');
  const video = (await snapshot(page)).video;
  expect(video.phase).toBe('setup');
  expect(video.file).toBeNull();

  // La fenêtre est redevenue fonctionnelle : durée changée, enregistrement
  // reparti — puis annulé (confirmation, la prise serait perdue).
  await page.locator('#statsVideoDuration').selectOption('15');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStatus')).toContainText('Enregistrement', { timeout: 30_000 });
  expect((await snapshot(page)).video?.phase).toBe('recording');
  await page.locator('#btnStatsVideoCancel').click();
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('abandonner la vidéo en cours demande confirmation', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  // 30 s : la phase « recording » dure, la conversion (tâche serveur)
  // n'est jamais atteinte — le test reste rapide.
  await page.locator('#statsVideoDuration').selectOption('30');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStatus')).toContainText('Enregistrement', { timeout: 30_000 });

  // Échap : la confirmation s'ouvre, « Annuler » laisse l'enregistrement
  // tourner.
  await page.locator('#statsVideoModal').press('Escape');
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="cancel"]').click();
  // Le nœud survit au fondu de fermeture : attendre son retrait du DOM
  // avant la sortie suivante, sinon deux confirmations cohabiteraient.
  await expect(confirm).toHaveCount(0);
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await expect(page.locator('#statsVideoStatus')).toContainText('Enregistrement');

  // « Annuler » de la fenêtre : même confirmation ; « Arrêter » abandonne.
  await page.locator('#btnStatsVideoCancel').click();
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect((await snapshot(page)).video).toBeNull();
  expect(errors).toEqual([]);
});

test("l'aperçu joue la vidéo sans l'enregistrer", async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoPreview').click();
  // Phase « preview » : le bloc de la prise est affiché, l'animation joue
  // en direct — « Arrêter l'aperçu » remplace « Annuler ».
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await expect(page.locator('#statsVideoStatus')).toContainText('Aperçu');
  await expect(page.locator('#btnStatsVideoStopPreview')).toBeVisible();
  await expect(page.locator('#btnStatsVideoCancel')).toBeHidden();
  expect((await snapshot(page)).video?.phase).toBe('preview');

  // « Arrêter l'aperçu » : retour aux réglages, rien d'enregistré.
  await page.locator('#btnStatsVideoStopPreview').click();
  await expect(page.locator('#statsVideoSetup')).toBeVisible();
  expect((await snapshot(page)).video?.phase).toBe('setup');

  // Fin naturelle (~6 s) : retour automatique aux réglages, et le toast
  // dit que rien n'a été enregistré.
  await page.locator('#btnStatsVideoPreview').click();
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 15_000 }).toBe('setup');
  await expect(page.locator('.gcm-toast.show').filter({ hasText: "rien n'a été enregistré" })).toBeVisible();

  // La croix ferme librement pendant l'aperçu : pas de confirmation (elle
  // n'intercepte que la phase « recording »), la vidéo est relâchée —
  // releaseVideo ne s'exécute qu'à hidden.bs.modal, à la fin du fondu.
  await page.locator('#btnStatsVideoPreview').click();
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await page.locator('#btnStatsVideoClose').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page)).video).toBeNull();
  expect(errors).toEqual([]);
});

test("le format portrait produit un canevas 9:16", async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('portrait');
  await page.locator('#btnStatsVideoPreview').click();
  // L'aperçu peint dans un canevas 1080 × 1920 (Stories, Reels, Shorts) —
  // c'est la même machinerie que l'enregistrement.
  const canvas = page.locator('#statsVideoStage canvas');
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((c) => [c.width, c.height])).toEqual([1080, 1920]);
  await page.locator('#btnStatsVideoStopPreview').click();
  await expect(page.locator('#statsVideoSetup')).toBeVisible();
  expect(errors).toEqual([]);
});

// Image du tableau entier : la disposition affichée, redessinée dans un PNG
// (en-tête, cartes, graphiques ECharts à la netteté ×2).
const IMAGE_ITEMS = [
  { size: 'S', spec: { id: 'eeee01', groupBy: 'none', view: { chart: 'number' }, goal: { value: 10 } } },
  { size: 'S', spec: { id: 'eeee02', groupBy: 'none', measure: { op: 'max_per_day' }, view: { chart: 'number', record: true } } },
  { size: 'M', spec: { id: 'eeee03', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  { size: 'M', spec: { id: 'eeee04', groupBy: 'cache_type', view: { chart: 'donut' }, filters: { cache_type: ['Multi-cache'] } } },
  { size: 'L', spec: { id: 'eeee05', groupBy: 'dt', view: { chart: 'challenge' } } },
];

test('image du tableau entier : un PNG avec toutes les cartes', async ({ page, request }, testInfo) => {
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items: IMAGE_ITEMS }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  const downloading = page.waitForEvent('download');
  await dashboardAction(page, 'image-dashboard');
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Mon bilan.png');
  const file = testInfo.outputPath('tableau.png');
  await download.saveAs(file);
  const png = fs.readFileSync(file);
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  // Cinq cartes, dont trois graphiques ECharts (les chiffres clés sont du texte).
  expect((await snapshot(page)).image).toMatchObject({ width, height, ratio: 2, cards: 5, charts: 3 });
  // Largeur : celle de la grille affichée, plus les marges, ×2.
  const gridWidth = await page.locator('#statsGrid').evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBe(Math.ceil(gridWidth + 48) * 2);
  // La tuile « Ajouter un graphique », écartée le temps du dessin, revient.
  await expect(page.locator('#statsGrid')).not.toHaveClass(/stats-grid-exporting/);
  await expect(page.locator('#statsGrid .stats-add-tile')).toBeVisible();
  expect(errors).toEqual([]);
});

test("copier l'image du tableau la met dans le presse-papiers", async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items: IMAGE_ITEMS.slice(0, 3) }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  await dashboardAction(page, 'copy-image-dashboard');
  await expect(page.locator('.gcm-toast').filter({ hasText: 'Image du tableau copiée' })).toBeVisible();
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const blob = await item.getType('image/png');
    return { types: item.types, size: blob.size };
  });
  expect(copied.types).toContain('image/png');
  expect(copied.size).toBeGreaterThan(1000);
  expect(errors).toEqual([]);
});

test('vidéo du tableau entier : ouverture, chaque graphique, musique choisie', async ({ page, request }) => {
  test.setTimeout(150_000);
  // Trois graphiques : un chiffre clé (compte), des barres (révélées), un
  // anneau (entier) — 3 s d'ouverture + 3 × 4 s + 3 s de fermeture.
  const items = [
    { size: 'S', spec: { id: 'dddd01', groupBy: 'none', view: { chart: 'number' } } },
    { size: 'M', spec: { id: 'dddd02', groupBy: 'month_of_year', view: { chart: 'bar' } } },
    { size: 'M', spec: { id: 'dddd03', groupBy: 'cache_type', view: { chart: 'donut' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await expect(page.locator('#statsVideoTitle')).toHaveText('Vidéo du tableau de bord');
  await expect(page.locator('#statsVideoDurationLabel')).toHaveText('Durée de chaque graphique');
  await page.locator('#statsVideoDuration').selectOption('4');
  // 3 s d'ouverture + 3 × 4 s + 3 s de fermeture (bookend).
  await expect(page.locator('#statsVideoTotal')).toContainText('3 graphiques, 18 secondes en tout');
  // Musique : un fichier de l'ordinateur (2 s, bouclé par le serveur).
  await page.locator('#statsVideoMusicFile').setInputFiles(wavFile('fond.wav', 2, 0));
  await expect(page.locator('#statsVideoMusic')).toHaveValue('upload');
  expect((await snapshot(page)).video).toMatchObject({ mode: 'dashboard', slides: 3, music: { kind: 'upload', file: 'fond.wav' } });

  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await expect(page.locator('#statsVideoStatus')).toContainText('graphique', { timeout: 10_000 });
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 120_000 }).toBe('done');
  const video = (await snapshot(page)).video;
  try {
    expect(video.file).toMatch(/^Mon_bilan.*\.mp4$/);
    const body = await (await request.get(`/download_video/${encodeURIComponent(video.file)}`)).body();
    // Piste audio AAC présente : la musique a bien été posée.
    expect(body.includes(Buffer.from('mp4a'))).toBe(true);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    if (video?.file && video.folder) fs.rmSync(path.join(video.folder, video.file), { force: true });
    // Le fichier choisi a rejoint les musiques récentes en tâche de fond
    // (préférence globale partagée, cf. AGENTS.md) : attendre que
    // l'écriture ait atterri avant de vider — sinon elle pourrait
    // ressortir après la remise à zéro.
    await expect.poll(async () => {
      const recent = (await (await request.get('/api/settings')).json()).recording?.audio_recent || [];
      return recent.some((entry) => /^fond-.*\.wav$/.test(entry.file || ''));
    }, { timeout: 15_000 }).toBe(true);
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo du tableau : un seul graphique reste au singulier', async ({ page, request }) => {
  // Un tableau à 1 graphique : « 1 graphique », pas « 1 graphiques ».
  const items = [
    { size: 'M', spec: { id: 'dddd01', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  const total = page.locator('#statsVideoTotal');
  // Pas d'enregistrement : 3 s d'ouverture + 1 × 6 s (défaut) + 3 s de
  // fermeture, puis 4 s par graphique.
  await expect(total).toHaveText("1 graphique, 12 secondes en tout : la vidéo s'enregistre en temps réel.");
  await page.locator('#statsVideoDuration').selectOption('4');
  await expect(total).toHaveText("1 graphique, 10 secondes en tout : la vidéo s'enregistre en temps réel.");

  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('vidéo du tableau : choisir les écrans et leur ordre', async ({ page, request }) => {
  // Trois graphiques aux titres distincts : la liste « Écrans » les montre
  // dans l'ordre du tableau, chacun excluable et déplaçable.
  const items = [
    { size: 'S', spec: { id: 'dddd01', groupBy: 'none', view: { chart: 'number' }, title: 'Le total' } },
    { size: 'M', spec: { id: 'dddd02', groupBy: 'month_of_year', view: { chart: 'bar' }, title: 'Par mois' } },
    { size: 'M', spec: { id: 'dddd03', groupBy: 'cache_type', view: { chart: 'donut' }, title: 'Par type' } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  const rows = page.locator('#statsVideoSlidesList .stats-video-slide');
  await expect(rows).toHaveCount(3);
  await expect(rows.locator('.form-check-label')).toHaveText(['Le total', 'Par mois', 'Par type']);
  const labels = () => rows.locator('.form-check-label').allTextContents();

  // Décocher le 2ᵉ : le total annoncé le retire (3 + 2 × 6 + 3 = 18 s).
  await rows.nth(1).locator('input[type="checkbox"]').uncheck();
  await expect(page.locator('#statsVideoTotal')).toContainText('2 graphiques, 18 secondes en tout');
  expect((await snapshot(page)).video.excluded).toEqual(['dddd02']);

  // « Descendre » sur la 1ʳᵉ ligne : l'ordre du DOM (et du relevé) change,
  // la case décochée suit son graphique.
  await rows.nth(0).locator('button[data-move="down"]').click();
  expect(await labels()).toEqual(['Par mois', 'Le total', 'Par type']);
  await expect(rows.nth(0).locator('button[data-move="up"]')).toBeDisabled();
  await expect(rows.nth(0).locator('input[type="checkbox"]')).not.toBeChecked();
  await expect(rows.nth(1).locator('input[type="checkbox"]')).toBeChecked();

  // Tout décoché : pas de total, « Créer » et « Aperçu » grisés.
  await rows.nth(1).locator('input[type="checkbox"]').uncheck();
  await rows.nth(2).locator('input[type="checkbox"]').uncheck();
  await expect(page.locator('#statsVideoTotal')).toHaveText('Cochez au moins un graphique.');
  await expect(page.locator('#btnStatsVideoStart')).toBeDisabled();
  await expect(page.locator('#btnStatsVideoPreview')).toBeDisabled();

  // Une case recochée : les boutons et le total reviennent (3 + 6 + 3).
  await rows.nth(0).locator('input[type="checkbox"]').check();
  await expect(page.locator('#statsVideoTotal')).toContainText('1 graphique, 12 secondes en tout');
  await expect(page.locator('#btnStatsVideoStart')).toBeEnabled();
  await expect(page.locator('#btnStatsVideoPreview')).toBeEnabled();
  expect((await snapshot(page)).video.excluded).toEqual(['dddd01', 'dddd03']);

  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('vidéo du tableau : image d\'ouverture et écran de fin au choix', async ({ page, request }) => {
  test.setTimeout(90_000);
  // L'image envoyée rejoint la bibliothèque de l'onglet Images (préférence
  // partagée du runtime) : elle n'est retirée en sortie que si elle n'y
  // était pas déjà.
  const logo = path.join(HERE, 'fixtures', 'logo-opaque.png');
  const listed = async () => ((await (await request.get('/api/images')).json()).files || []).map((f) => f.file);
  const before = await listed();
  const items = [
    { size: 'M', spec: { id: 'dddd01', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  let file = null;
  try {
    await dashboardAction(page, 'video-dashboard');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await expect(page.locator('#statsVideoOpening')).toBeVisible();
    await page.locator('#statsVideoDuration').selectOption('4');
    // Écran de fin par défaut : 3 + 4 + 3 s ; décoché, 3 s de moins.
    await expect(page.locator('#statsVideoOutro')).toBeChecked();
    await expect(page.locator('#statsVideoTotal')).toContainText('1 graphique, 10 secondes en tout');
    await page.locator('#statsVideoOutro').uncheck();
    await expect(page.locator('#statsVideoTotal')).toContainText('1 graphique, 7 secondes en tout');

    await page.locator('#statsVideoImageFile').setInputFiles(logo);
    await expect.poll(async () => (await snapshot(page)).video?.image).toMatch(/^[0-9a-f]{16}\.\w+$/);
    file = (await snapshot(page)).video.image;
    await expect(page.locator('#statsVideoImage')).toHaveValue(file);
    expect((await snapshot(page)).video.outro).toBe(false);

    // Aperçu : pendant l'ouverture, le haut de l'écran porte l'image (des
    // pixels autres que le fond au-dessus du nom).
    await page.locator('#statsVideoSize').selectOption('hd');
    await page.locator('#btnStatsVideoPreview').click();
    const stage = page.locator('#statsVideoStage canvas');
    await expect(stage).toBeVisible();
    await expect.poll(() => stage.evaluate((c) => {
      const g = c.getContext('2d');
      const [r, gr, b] = g.getImageData(4, 4, 1, 1).data;
      const data = g.getImageData(0, 0, c.width, Math.round(c.height * 0.45)).data;
      let other = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - gr) + Math.abs(data[i + 2] - b) > 30) other++;
      }
      return other;
    }), { timeout: 5_000 }).toBeGreaterThan(20_000);
    // Sans écran de fin, l'aperçu finit sur le graphique : jamais « fin ».
    const wheres = [];
    await page.exposeFunction('noteWhere', (text) => wheres.push(text));
    await page.locator('#statsVideoStatus').evaluate((el) => {
      new MutationObserver(() => window.noteWhere(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
    });
    await expect(page.locator('#btnStatsVideoPreview')).toBeVisible({ timeout: 15_000 });
    expect(wheres.some((text) => text.includes('graphique 1 / 1'))).toBe(true);
    expect(wheres.some((text) => text.includes('(fin)'))).toBe(false);

    // Réouverture : image et choix de fin retrouvés (préférences locales).
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    await dashboardAction(page, 'video-dashboard');
    await expect(page.locator('#statsVideoImage')).toHaveValue(file);
    await expect(page.locator('#statsVideoOutro')).not.toBeChecked();
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    if (file && !before.includes(file)) await request.post('/api/images/delete', { data: { file } });
  }
});

test('tuile image : ajout, modification, présentation, image et vidéo du tableau', async ({ page, request }, testInfo) => {
  test.setTimeout(120_000);
  // L'image envoyée rejoint la bibliothèque de l'onglet Images : retirée en
  // sortie si elle n'y était pas (après le vidage des tableaux, qui la
  // protègent tant qu'une tuile l'utilise).
  const logo = path.join(HERE, 'fixtures', 'logo-opaque.png');
  const library = async () => (await (await request.get('/api/images')).json()).files || [];
  const before = (await library()).map((f) => f.file);
  const items = [{ size: 'M', spec: { id: 'dddd01', groupBy: 'month_of_year', view: { chart: 'bar' }, title: 'Par mois' } }];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  let file = null;
  try {
    // Galerie → « Image » : la fenêtre attend une image avant d'ajouter.
    await page.locator('#btnStatsAddChart').click();
    await page.locator('#statsGalleryList [data-question="image"]').click();
    await expect(page.locator('#statsImageModal')).toBeVisible();
    await expect(page.locator('#statsImageTitle')).toHaveText('Ajouter une image');
    await expect(page.locator('#btnStatsImageSave')).toBeDisabled();
    await page.locator('#statsImageUpload').setInputFiles(logo);
    await expect(page.locator('#statsImageFile')).toHaveValue(/^[0-9a-f]{16}\.\w+$/);
    file = await page.locator('#statsImageFile').inputValue();
    await expect(page.locator('#statsImagePreview img')).toBeVisible();
    await page.locator('#statsImageCaption').fill('Mon club');
    await page.locator('label[for="statsImageFitCover"]').click();
    await expect(page.locator('#statsImagePreview')).toHaveAttribute('data-fit', 'cover');
    await page.locator('#btnStatsImageSave').click();
    await expect(page.locator('#statsImageModal')).toBeHidden();

    // La tuile : dernière du tableau, légende en titre, image chargée.
    await expect.poll(async () => (await snapshot(page)).cards.length).toBe(2);
    const tile = (await snapshot(page)).cards[1];
    expect(tile).toMatchObject({ chart: 'image', title: 'Mon club', unavailable: null });
    await expect.poll(async () => (await snapshot(page)).cards[1].image).toEqual({ file, fit: 'cover', state: 'ready' });
    await expect(card(page, tile.id).locator('.stats-card-title')).toHaveText('Mon club');
    await expect(card(page, tile.id).locator('img')).toHaveCSS('object-fit', 'cover');
    // Enregistrée, et protégée dans la bibliothèque tant qu'elle sert.
    await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[1]?.spec?.view)
      .toEqual({ chart: 'image', image: { file, fit: 'cover' } });
    expect((await library()).find((f) => f.file === file)?.referenced).toBe(true);
    expect((await request.post('/api/images/delete', { data: { file } })).status()).toBe(409);

    // Menu réduit : ni valeurs, ni explication, ni exports.
    await card(page, tile.id).locator('.stats-card-menu [data-bs-toggle="dropdown"]').click();
    const actions = await card(page, tile.id).locator('.stats-card-menu [data-action]')
      .evaluateAll((els) => els.map((el) => el.dataset.action));
    expect(actions).toEqual(['edit', 'duplicate', 'present', 'before', 'after', 'delete']);
    await page.keyboard.press('Escape');

    // Modifier : la fenêtre reprend la tuile ; « Image entière ».
    await cardAction(page, tile.id, 'edit');
    await expect(page.locator('#statsImageTitle')).toHaveText("Modifier l'image");
    await expect(page.locator('#statsImageFile')).toHaveValue(file);
    await expect(page.locator('#statsImageCaption')).toHaveValue('Mon club');
    await page.locator('label[for="statsImageFitContain"]').click();
    await page.locator('#btnStatsImageSave').click();
    await expect.poll(async () => (await snapshot(page)).cards[1].image?.fit).toBe('contain');
    expect((await snapshot(page)).cards[1].id).toBe(tile.id);

    // Présentation depuis la tuile : l'image entière, sa légende en titre.
    await cardAction(page, tile.id, 'present');
    await expect(page.locator('#statsPresent')).toBeVisible();
    await expect(page.locator('#statsPresentTitle')).toHaveText('Mon club');
    await expect(page.locator('#statsPresentBody .stats-present-image img')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#statsPresent')).toBeHidden();

    // Image du tableau : la tuile y est dessinée.
    const downloading = page.waitForEvent('download');
    await dashboardAction(page, 'image-dashboard');
    await (await downloading).saveAs(testInfo.outputPath('tableau-image.png'));
    expect((await snapshot(page)).image).toMatchObject({ cards: 2, charts: 1, images: 1 });

    // Vidéo du tableau : la tuile est un écran comme les autres ; pendant
    // son écran, l'image occupe le cadre (pixels autres que le fond).
    await dashboardAction(page, 'video-dashboard');
    await expect(page.locator('#statsVideoSlidesList .form-check-label')).toHaveText(['Par mois', 'Mon club']);
    await page.locator('#statsVideoDuration').selectOption('4');
    await page.locator('#statsVideoSize').selectOption('hd');
    await page.locator('#btnStatsVideoPreview').click();
    await expect(page.locator('#statsVideoStatus')).toContainText('graphique 2 / 2', { timeout: 15_000 });
    const stage = page.locator('#statsVideoStage canvas');
    await expect.poll(() => stage.evaluate((c) => {
      const g = c.getContext('2d');
      const [r, gr, b] = g.getImageData(4, 4, 1, 1).data;
      const data = g.getImageData(0, Math.round(c.height * 0.3), c.width, Math.round(c.height * 0.4)).data;
      let other = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - gr) + Math.abs(data[i + 2] - b) > 30) other++;
      }
      return other;
    }), { timeout: 4_000 }).toBeGreaterThan(50_000);
    await page.locator('#btnStatsVideoStopPreview').click();
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();

    // Dupliquer puis supprimer (une image sans légende : « cette image »).
    await cardAction(page, tile.id, 'duplicate');
    await expect.poll(async () => (await snapshot(page)).cards.length).toBe(3);
    const copy = (await snapshot(page)).cards[2];
    expect(copy).toMatchObject({ chart: 'image', title: 'Mon club' });
    expect(copy.id).not.toBe(tile.id);
    await cardAction(page, copy.id, 'delete');
    await expect(page.locator('.gcm-confirm-modal')).toContainText("Supprimer l'image « Mon club » ?");
    await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
    await expect(card(page, copy.id)).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await request.delete('/api/dashboards');
    if (file && !before.includes(file)) await request.post('/api/images/delete', { data: { file } });
  }
});

test('tuile image : une image retirée de la bibliothèque est signalée', async ({ page, request }) => {
  // Fichier au bon format mais absent : la tuile le dit (pas d'image cassée),
  // et la présentation comme la vidéo la gardent.
  const items = [
    { size: 'S', spec: { id: 'dddd01', view: { chart: 'image', image: { file: 'ffffffffffffffff.png' } }, title: 'Partie' } },
    { size: 'M', spec: { id: 'dddd02', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  await expect.poll(async () => (await snapshot(page)).cards[0].image?.state).toBe('missing');
  await expect(card(page, 'dddd01').locator('.stats-card-unavailable')).toContainText('Image introuvable');
  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoSlidesList .form-check-label')).toHaveCount(2);
  await expect(page.locator('#statsVideoSlidesList .form-check-label').first()).toHaveText('Partie');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('vidéo du tableau : l\'anneau et la grille s\'animent', async ({ page, request }) => {
  // Les formes « statiques » se révèlent clé après clé, comme les barres au
  // fil de l'axe : parts de l'anneau qui balaient, cases de la grille qui
  // se remplissent. Avant, elles restaient figées tout l'écran.
  const items = [
    { size: 'M', spec: { id: 'dddd01', groupBy: 'cache_type', view: { chart: 'donut' } } },
    { size: 'L', spec: { id: 'dddd02', groupBy: 'dt', view: { chart: 'challenge' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  // 10 s par écran : la révélation occupe les 7 premières secondes, assez
  // pour deux relevés éloignés sans risquer la pause de fin.
  await page.locator('#statsVideoDuration').selectOption('10');
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#btnStatsVideoPreview').click();
  const stage = page.locator('#statsVideoStage canvas');
  await expect(stage).toBeVisible();
  // Empreinte réduite de l'image peinte (1 octet sur 4001) : deux empreintes
  // différentes = l'écran progresse ; figée, l'image serait identique.
  const imprint = () => stage.evaluate((c) => {
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let hash = 0;
    for (let i = 0; i < data.length; i += 4001) hash = (hash * 31 + data[i]) >>> 0;
    return hash;
  });
  const status = page.locator('#statsVideoStatus');
  for (const where of ['graphique 1 / 2', 'graphique 2 / 2']) {
    await expect(status).toContainText(where, { timeout: 30_000 });
    // Après le fondu d'entrée (0,5 s) : deux relevés à ~2 s d'écart, bien
    // avant la fin de l'animation (7 s).
    await page.waitForTimeout(800);
    const before = await imprint();
    await page.waitForTimeout(2000);
    expect(await imprint()).not.toBe(before);
  }
  await page.locator('#btnStatsVideoStopPreview').click();
  await expect(page.locator('#statsVideoSetup')).toBeVisible();
  expect(errors).toEqual([]);
});

test('vidéo du tableau : « calée sur la musique » suit la fenêtre du passage', async ({ page, request }) => {
  // Deux graphiques : la fenêtre musicale est répartie entre eux.
  const items = [
    { size: 'S', spec: { id: 'cccc01', groupBy: 'none', view: { chart: 'number' } } },
    { size: 'M', spec: { id: 'cccc02', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  try {
    // Une musique de 20 s en bibliothèque : sa durée est sondée à la
    // sélection — la case n'est proposée qu'alors.
    const upload = await request.post('/upload_audio', {
      multipart: { audio: wavFile('calee.wav', 20, 0) },
    });
    expect(upload.ok()).toBeTruthy();
    const audioFile = (await upload.json()).file;
    expect((await request.put('/api/settings', {
      data: { recording: { audio_recent: [{ file: audioFile, name: 'Calée' }] } },
    })).ok()).toBeTruthy();

    await dashboardAction(page, 'video-dashboard');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await page.locator('#statsVideoMusic').selectOption('lib:' + audioFile);
    const fit = page.locator('#statsVideoFitMusic');
    // Grisée tant que la sonde n'a pas répondu (durée inconnue).
    await expect(fit).toBeEnabled({ timeout: 15_000 });
    await fit.check();

    // La durée choisie est figée (sa valeur survit au décochage) ; le
    // total annonce la répartition : (20 − 6) / 2 par écran → 3 + 2 × 7
    // + 3 = 20 s. Le hint ne promet plus de boucle ni de coupure.
    await expect(page.locator('#statsVideoDuration')).toBeDisabled();
    await expect(page.locator('#statsVideoTotal'))
      .toHaveText("2 graphiques, calée sur la musique : 0:20 en tout : la vidéo s'enregistre en temps réel.");
    await expect(page.locator('#statsVideoMusicHint')).toContainText('la vidéo suit la musique');
    expect((await snapshot(page)).video.fitToMusic).toBe(true);
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('statsVideoPrefs') || '{}'));
    expect(prefs.fitToMusic).toBe(true);

    // Décochée : la durée redevient éditable et le total reparle en
    // secondes choisies.
    await fit.uncheck();
    await expect(page.locator('#statsVideoDuration')).toBeEnabled();
    await expect(page.locator('#statsVideoTotal')).toContainText('secondes en tout');
    expect((await snapshot(page)).video.fitToMusic).toBe(false);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [], audio_volume: 1 } } });
  }
});

test('vidéo : « Reprendre les réglages de la carte » applique volume et fondus', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Réglages de la carte posés : volume non standard, les deux fondus
    // activés — et une musique en bibliothèque pour afficher le bloc.
    const upload = await request.post('/upload_audio', {
      multipart: { audio: wavFile('repris.wav', 5, 0) },
    });
    expect(upload.ok()).toBeTruthy();
    const audioFile = (await upload.json()).file;
    expect((await request.put('/api/settings', {
      data: {
        recording: {
          audio_recent: [{ file: audioFile, name: 'Reprise' }],
          audio_volume: 0.42,
          audio_fade_in: true, audio_fade_in_seconds: 1.5,
          audio_fade_out: true, audio_fade_out_seconds: 4,
        },
      },
    })).ok()).toBeTruthy();

    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await page.locator('#statsVideoMusic').selectOption('lib:' + audioFile);
    await expect(page.locator('#statsVideoMusicOptions')).toBeVisible();
    // Des réglages différents saisis : le bouton les remplace par ceux
    // de la carte.
    await page.locator('#statsVideoMusicVolume').fill('70');
    await page.locator('#statsVideoMusicFadeIn').fill('0');
    await page.locator('#statsVideoMusicFadeOut').fill('2');

    await page.locator('#btnStatsMusicFromMap').click();
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'Réglages de la carte repris' })).toBeVisible();
    await expect(page.locator('#statsVideoMusicVolume')).toHaveValue('42');
    await expect(page.locator('#statsVideoMusicVolumeOut')).toHaveText('42 %');
    await expect(page.locator('#statsVideoMusicFadeIn')).toHaveValue('1.5');
    await expect(page.locator('#statsVideoMusicFadeOut')).toHaveValue('4');
    // Les réglages repris sont persistés comme ceux saisis à la main.
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('statsVideoPrefs') || '{}'));
    expect(prefs).toMatchObject({ musicVolume: 0.42, musicFadeIn: 1.5, musicFadeOut: 4 });
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', {
      data: { recording: { audio_recent: [], audio_volume: 1, audio_fade_in: false, audio_fade_out: false } },
    });
  }
});

test('vidéo : la prise est délestée au serveur (flux, recorded_file)', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée : le formulaire reçu est relevé — en chemin flux,
  // il désigne le brut posé (recorded_file) au lieu du champ video.
  let received = null;
  await page.route('**/process_recorded_video', async (route) => {
    received = {};
    for (const match of (route.request().postData() || '').matchAll(/name="([^"]+)"\r\n\r\n([^\r\n]*)/g)) {
      received[match[1]] = match[2];
    }
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-stream-task' }),
    });
  });
  await page.route('**/tasks/stats-stream-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'finished', progress: 100, result: { file: 'stream-fake.mp4', folder: null } }),
    });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  // Le flux s'ouvre dès le départ de la prise (video_stream_begin).
  const streamBegin = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/video_stream_begin'));
  await page.locator('#btnStatsVideoStart').click();
  await streamBegin;
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');

  expect(received.video).toBeUndefined();
  expect(received.recorded_file).toMatch(/^raw_.*\.webm$/);
  // Le brut remuxé reste servi par le serveur (repli WebM, Range).
  const raw = await request.get('/recorded_video/' + encodeURIComponent(received.recorded_file));
  expect(raw.ok()).toBeTruthy();
  expect((await raw.body()).length).toBeGreaterThan(100);
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('les réglages de la fenêtre vidéo sont mémorisés', async ({ page, request }) => {
  // localStorage statsVideoPrefs : format, une durée par mode (graphique /
  // tableau, axes indépendants), musique de bibliothèque — pas testée ici,
  // les entrées « lib: » exigent des fichiers dans audio/.
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });

  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('square');
  await page.locator('#statsVideoDuration').selectOption('15');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();

  // Rouverte : format et durée du mode graphique retrouvés.
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoSize')).toHaveValue('square');
  await expect(page.locator('#statsVideoDuration')).toHaveValue('15');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();

  // Le mode tableau a sa propre durée (par graphique).
  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await expect(page.locator('#statsVideoSize')).toHaveValue('square');
  await page.locator('#statsVideoDuration').selectOption('10');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoSize')).toHaveValue('square');
  await expect(page.locator('#statsVideoDuration')).toHaveValue('10');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();

  // Pas de fuite entre modes : le graphique garde ses propres réglages.
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoSize')).toHaveValue('square');
  await expect(page.locator('#statsVideoDuration')).toHaveValue('15');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Sauvegarde : conflit entre onglets, échec et relance
// ---------------------------------------------------------------------------

async function renameDashboard(page, name) {
  await page.locator('#btnStatsRename').click();
  await page.locator('#statsRenameInput').fill(name);
  await page.locator('#statsRenameForm button[type="submit"]').click();
  await expect(page.locator('#statsRenameModal')).toBeHidden();
}

test('un enregistrement concurrent ouvre le dialogue de conflit', async ({ page, request }) => {
  await openStats(page);
  const doc = await savedDoc(request);
  // « Autre onglet » : écrit directement, la révision du fichier bouge.
  doc.dashboards[0].name = 'Version de l’autre onglet';
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  // Notre écriture part sur l'ancienne révision : refusée (409), dialogue.
  await renameDashboard(page, 'Ma version');
  await expect(page.locator('.gcm-confirm-modal')).toBeVisible();
  // « Reprendre l'autre version » : le tableau affiche son contenu.
  await page.locator('.gcm-confirm-modal [data-gcm-role="cancel"]').click();
  await expect(page.locator('#statsDashboardName')).toHaveText('Version de l’autre onglet');
  const snap = await snapshot(page);
  expect(snap.save.dirty).toBe(false);
  expect(snap.dashboard.name).toBe('Version de l’autre onglet');
});

test('conflit : « Écraser » impose notre version au fichier', async ({ page, request }) => {
  await openStats(page);
  const doc = await savedDoc(request);
  doc.dashboards[0].name = 'Version de l’autre onglet';
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  await renameDashboard(page, 'Ma version');
  await expect(page.locator('.gcm-confirm-modal')).toBeVisible();
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.name).toBe('Ma version');
});

test('fermeture pendant un enregistrement en vol : la dernière édition est conservée', async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'none', view: { chart: 'number' } }, 'S');
  await expect.poll(async () => {
    const save = (await snapshot(page)).save;
    return `${save.dirty}:${save.pending}`;
  }).toBe('false:false');

  // Le premier PUT est servi par le serveur (le fichier est écrit) mais sa
  // réponse n'est pas rendue à la page : il reste « en vol » côté client.
  const puts = [];
  let firstRoute = null;
  let firstResponse = null;
  let markFirstWritten;
  let markSecondDone;
  let secondStatus = null;
  const firstWritten = new Promise((resolve) => { markFirstWritten = resolve; });
  const secondDone = new Promise((resolve) => { markSecondDone = resolve; });
  await page.route('**/api/dashboards*', async (route) => {
    const req = route.request();
    if (req.method() !== 'PUT') return route.continue();
    const headers = req.headers();
    puts.push({ url: req.url(), body: req.postData(),
      writer: headers['x-dashboard-writer'], seq: Number(headers['x-dashboard-seq']) });
    if (puts.length === 1) {
      firstRoute = route;
      firstResponse = await route.fetch();
      markFirstWritten();
      return;
    }
    if (puts.length === 2) {
      const response = await route.fetch();
      secondStatus = response.status();
      await route.fulfill({ response });
      markSecondDone();
      return;
    }
    return route.continue();
  });

  await renameDashboard(page, 'Première version');
  await firstWritten;
  expect(puts).toHaveLength(1);
  expect(puts[0].body).toContain('Première version');

  // Le document est muté en place : la sauvegarde de fermeture emporte les
  // deux éditions (ici, le nom final). La file normale, elle, attend toujours
  // la réponse du premier PUT.
  await renameDashboard(page, 'Seconde version');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(() => puts.length).toBe(2);
  await secondDone;
  expect(puts[1].body).toContain('Seconde version');
  expect(puts[1].writer).toBe(puts[0].writer);
  expect(puts[1].seq).toBeGreaterThan(puts[0].seq);

  // Dans le scénario réel la page meurt là : elle ne peut pas reprendre sa
  // file après la première réponse. Fermer avant de rendre cette réponse
  // évite une troisième requête qui n'existerait pas hors du test.
  await page.close();
  if (firstRoute && firstResponse) {
    await firstRoute.fulfill({ response: firstResponse }).catch(() => {});
  }

  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.name).toBe('Seconde version');
  // L'écriture keepalive mesurée est elle-même acceptée.
  expect(secondStatus).toBe(200);
  expect(errors).toEqual([]);
});

test('un échec d\'enregistrement reste affiché et le clic relance', async ({ page, request }) => {
  await openStats(page);
  let fail = true;
  await page.route('**/api/dashboards', async (route) => {
    if (fail && route.request().method() === 'PUT') return route.abort();
    return route.continue();
  });
  await renameDashboard(page, 'Perdu ?');
  await expect(page.locator('#statsSaveStatus')).toContainText('Non enregistré');
  expect((await snapshot(page)).save.dirty).toBe(true);
  fail = false;
  await page.locator('#statsSaveStatus').click();
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.name).toBe('Perdu ?');
  await page.unroute('**/api/dashboards');
});

// ---------------------------------------------------------------------------
// Fiabilité : date du jour, calendrier redimensionné, sauvegarde de secours
// ---------------------------------------------------------------------------

test('passage à une nouvelle année : la page suit la date du jour sans rechargement', async ({ page, request }) => {
  // Horloge figée (les minuteurs tournent normalement) : la veille du nouvel an.
  await page.clock.setFixedTime(new Date(2026, 11, 31, 23, 59));
  const { errors, card: before } = await openWithChart(page, request, {
    groupBy: 'none', periods: [{ kind: 'current', unit: 'year' }], view: { chart: 'number' },
  }, 'S');
  expect(before.series).toEqual([[6]]);
  // Le 31 décembre, l'année n'a plus de case à venir : pas « en cours ».
  expect(before.periods).toEqual(['2026']);
  const day = (await snapshot(page)).today;

  // Minuit passe pendant que la page est ouverte ; retour sur l'onglet.
  await page.clock.setFixedTime(new Date(2027, 0, 1, 0, 1));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(async () => (await snapshot(page)).today).toBe(day + 1);
  const after = (await snapshot(page)).cards[0];
  expect(after.series).toEqual([[0]]);
  expect(after.periods).toEqual(['2027 (en cours)']);
  // Le menu global propose la nouvelle année en cours.
  await expect(page.locator('#statsGlobalPeriod option', { hasText: '2026' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('calendrier : la taille des cases suit la largeur de la fenêtre', async ({ page, request }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  const { errors, card: wide } = await openWithChart(page, request, {
    groupBy: 'day', periods: [{ kind: 'current', unit: 'year' }], view: { chart: 'calendar' },
  }, 'XL');
  expect(wide.calendarCell).toBeGreaterThan(12);
  expect(Math.round(wide.height)).toBe(78 + 7 * wide.calendarCell);

  await page.setViewportSize({ width: 700, height: 900 });
  await expect.poll(async () => (await snapshot(page)).cards[0].calendarCell).toBeLessThan(wide.calendarCell);
  const narrow = (await snapshot(page)).cards[0];
  // Redessiné (pas seulement étiré) : la hauteur suit la nouvelle case et le
  // calendrier tient dans la carte.
  expect(Math.round(narrow.height)).toBe(78 + 7 * narrow.calendarCell);
  const fits = await page.evaluate(() => {
    const host = document.querySelector('.stats-card .stats-chart');
    return host.scrollWidth <= host.clientWidth + 1;
  });
  expect(fits).toBe(true);
  expect(errors).toEqual([]);
});

test('fermeture : un document de plus de 64 Ko enregistre quand même le tableau affiché', async ({ page, request }) => {
  // Un tableau affiché d'un graphique + 7 tableaux de 24 graphiques : le
  // document normalisé par la page (~550 octets par graphique, titres de
  // 80 caractères) dépasse la limite d'un envoi keepalive.
  const hex = (n) => n.toString(16).padStart(6, '0');
  const dashboards = [{ id: 'aaaaaa', name: 'Affiché', period: { kind: 'all' },
    items: [{ size: 'S', spec: { id: 'c0ffee', groupBy: 'none', view: { chart: 'number' } } }] }];
  for (let d = 1; d <= 7; d++) {
    dashboards.push({ id: hex(0xb00000 + d), name: 'Autre ' + d, period: { kind: 'all' },
      items: Array.from({ length: 24 }, (_, i) => ({ size: 'M', spec: {
        id: hex(0xd00000 + d * 100 + i), groupBy: 'year', title: ('Graphique ' + i + ' ').padEnd(80, '·') } })) });
  }
  expect((await request.put('/api/dashboards', { data: { v: 1, active: 'aaaaaa', dashboards } })).ok()).toBeTruthy();
  const errors = await openStats(page);

  // La période globale s'enregistre après 500 ms : on quitte avant. L'envoi
  // de secours prend la route du tableau seul (le document est trop gros).
  const closingPut = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/api/dashboards/aaaaaa'));
  await page.locator('#statsGlobalPeriod').selectOption({ label: 'Cette année' });
  await page.goto('about:blank');
  await closingPut;
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.period).toEqual({ kind: 'current', unit: 'year' });
  const saved = await savedDoc(request);
  // Les autres tableaux sont intacts.
  expect(saved.dashboards).toHaveLength(8);
  expect(saved.dashboards[7].items).toHaveLength(24);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Ergonomie : aperçus de la galerie, « Annuler », « Actualiser », attente
// ---------------------------------------------------------------------------

test('galerie : chaque question montre un aperçu sur mes données, l\'ajout s\'annule', async ({ page, request }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  const gallery = page.locator('#statsGalleryModal');
  await expect(gallery).toBeVisible();
  // « Partir de zéro » n'a pas d'aperçu ; les 80 questions en ont un.
  await expect(gallery.locator('[data-preview]')).toHaveCount(80);
  await expect(gallery.locator('[data-question="custom"] [data-preview]')).toHaveCount(0);
  const preview = async (id) => (await snapshot(page)).gallery.find((g) => g.id === id);
  // Haut de la galerie : dessiné dès l'ouverture.
  await expect.poll(async () => (await preview('total'))?.state).toBe('number');
  expect((await preview('total')).text).toBe('6');
  await expect.poll(async () => (await preview('by_year'))?.drawn).toBe(true);
  expect((await preview('by_year')).state).toBe('chart');
  // Bas de la galerie : dessiné à l'approche. Sans logs Mes poses, la
  // question le dit au lieu d'un graphique vide.
  await gallery.locator('[data-question="received_by_month"]').scrollIntoViewIfNeeded();
  await expect.poll(async () => (await preview('received_by_month'))?.state).toBe('empty');
  expect((await preview('received_by_month')).text).toBe('Aucune donnée pour l’instant');
  await expect(gallery.locator('[data-question="received_by_month"]')).toHaveClass(/is-empty/);
  // Les questions sautées par le défilement ne sont pas dessinées (pas de
  // calcul inutile) ; la dernière l'est en y arrivant.
  expect((await snapshot(page)).gallery.some((g) => g.state === 'pending')).toBe(true);
  await gallery.locator('[data-question="finds_vs_dnf"]').scrollIntoViewIfNeeded();
  await expect.poll(async () => (await preview('finds_vs_dnf'))?.drawn).toBe(true);

  // L'ajout reprend le résultat de l'aperçu, et s'annule par le toast.
  const before = (await snapshot(page)).cards.length;
  await gallery.locator('[data-question="weekdays"]').click();
  await expect(gallery).toBeHidden();
  await expect(page.locator('.stats-card')).toHaveCount(before + 1);
  const added = (await snapshot(page)).cards.at(-1);
  // Modale fermée : les instances ECharts des aperçus sont libérées.
  // (à l'événement hidden.bs.modal, après le fondu du fond).
  await expect.poll(async () => (await snapshot(page)).gallery.some((g) => g.drawn)).toBe(false);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(before + 1);
  const undo = page.locator('.gcm-toast.show', { hasText: 'Graphique ajouté' })
    .locator('.gcm-toast-action');
  await expect(undo).toHaveText('Annuler');
  await undo.click();
  await expect(page.locator('.stats-card')).toHaveCount(before);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(before);

  // Rouverte, la galerie garde ses éléments (aperçus repris du cache), sauf
  // celui déjà ajouté : le même choix donne une nouvelle carte.
  const firstId = added.id;
  await page.locator('#btnStatsAddChart').click();
  await expect.poll(async () => (await preview('total'))?.state).toBe('number');
  await gallery.locator('[data-question="weekdays"]').click();
  await expect(page.locator('.stats-card')).toHaveCount(before + 1);
  const again = (await snapshot(page)).cards.at(-1);
  expect(again.groupBy).toBe('weekday');
  expect(again.id).not.toBe(firstId);
  expect(errors).toEqual([]);
});

// Trouvailles servies sans les `keep` dernières : simule un import fait
// ailleurs pendant que la page est ouverte.
async function serveFinds(page, { keep = null, delay = 0, fail = false } = {}) {
  await page.unroute('**/api/stats/finds');
  await page.route('**/api/stats/finds', async (route) => {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (fail) return route.abort();
    const response = await route.fetch({ headers: { ...route.request().headers(), 'if-none-match': '' } });
    const payload = await response.json();
    if (keep !== null) {
      for (const [key, value] of Object.entries(payload)) {
        if (Array.isArray(value) && value.length === payload.count) payload[key] = value.slice(0, keep);
      }
      payload.count = keep;
    }
    return route.fulfill({ json: payload });
  });
}

test('« Actualiser » relit les données sans recharger la page', async ({ page }) => {
  const errors = await openStats(page);
  const total = (await snapshot(page)).cards.find((c) => c.chart === 'number' && c.measure === 'count');
  expect(total.series).toEqual([[6]]);

  // Les données ont changé côté serveur : la page les relit, en montrant
  // qu'elle travaille tant que la réponse n'est pas là.
  await serveFinds(page, { keep: 4, delay: 800 });
  await page.locator('#btnStatsRefresh').click();
  await expect(page.locator('#statsBusy')).toBeVisible();
  await expect(page.locator('#statsBusyText')).toHaveText('Actualisation des données…');
  await expect(page.locator('#statsGrid')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#btnStatsRefresh')).toBeDisabled();
  await expect(page.locator('.gcm-toast.show', { hasText: 'Données actualisées.' })).toBeVisible();
  await expect(page.locator('#statsBusy')).toBeHidden();
  await expect(page.locator('#statsGrid')).not.toHaveAttribute('aria-busy', /.*/);
  let snap = await snapshot(page);
  expect(snap.rows).toBe(4);
  expect(snap.cards.find((c) => c.id === total.id).series).toEqual([[4]]);
  await expect(page.locator('#statsDataNote')).toContainText('4 trouvailles');

  // Échec : les données affichées restent, l'erreur est dite.
  await serveFinds(page, { fail: true });
  await page.locator('#btnStatsRefresh').click();
  await expect(page.locator('.gcm-toast.show', { hasText: 'les précédentes restent affichées' })).toBeVisible();
  snap = await snapshot(page);
  expect(snap.rows).toBe(4);
  expect(snap.sourceErrors).toEqual([]);
  await expect(page.locator('#btnStatsRefresh')).toBeEnabled();

  // Retour aux vraies données.
  await page.unroute('**/api/stats/finds');
  await page.locator('#btnStatsRefresh').click();
  await expect.poll(async () => (await snapshot(page)).rows).toBe(6);
  expect(errors).toEqual([]);
});

// Révision des données (/api/stats/data_revision) : relevée au retour sur
// l'onglet ou au focus (debouncée ~2 s, jamais de minuteur) — une différence
// pose la pastille sur « Actualiser », sans rien recharger d'office.
test('données périmées : la pastille invite à actualiser au retour sur l\'onglet', async ({ page, request }) => {
  await clearLogs(request);
  const errors = await openStats(page);
  try {
    // L'empreinte du chargement est posée avant toute vérification.
    await expect.poll(async () => (await snapshot(page)).dataStamp).toBeTruthy();
    await expect(page.locator('#statsStaleDot')).toBeHidden();

    // Sans changement côté serveur : la vérification part bien (un GET par
    // déclencheur), mais aucune pastille ne vient.
    let revisionCheck = page.waitForResponse('**/api/stats/data_revision');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await revisionCheck;
    await expect(page.locator('#statsStaleDot')).toBeHidden();
    expect((await snapshot(page)).staleData).toBe(false);

    // Des logs importés dans un autre onglet : la révision a bougé — la
    // pastille apparaît, la bulle et le nom accessible le disent.
    await importPosesLogs(request);
    revisionCheck = page.waitForResponse('**/api/stats/data_revision');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await revisionCheck;
    await expect(page.locator('#statsStaleDot')).toBeVisible({ timeout: 10_000 });
    const label = 'Actualiser les données (nouvelles données disponibles)';
    await expect(page.locator('#btnStatsRefresh')).toHaveAttribute('title', label);
    await expect(page.locator('#btnStatsRefresh')).toHaveAttribute('aria-label', label);
    expect((await snapshot(page)).staleData).toBe(true);
    // Rien n'a été rechargé d'office : les comptes affichés n'ont pas bougé.
    expect((await snapshot(page)).rows).toBe(6);

    // « Actualiser » fait le travail : la pastille disparaît au succès.
    await page.locator('#btnStatsRefresh').click();
    await expect(page.locator('.gcm-toast.show', { hasText: 'Données actualisées.' })).toBeVisible();
    await expect(page.locator('#statsStaleDot')).toBeHidden();
    expect((await snapshot(page)).staleData).toBe(false);
    await expect(page.locator('#btnStatsRefresh')).toHaveAttribute('title', 'Actualiser les données');
    expect(errors).toEqual([]);
  } finally {
    await clearLogs(request);
  }
});

test('jeu Évolution long à charger : l\'attente est dite, au démarrage comme au changement de tableau', async ({ page, request }) => {
  await deleteAllDatasets(request);
  const datasetId = await createDataset(request, 'Zone lente');
  try {
    // Un tableau personnel (actif) et un tableau Évolution.
    await openStats(page);
    const doc = await savedDoc(request);
    doc.dashboards.push({ id: 'e1e1e1', name: 'Zone lente', kind: 'evolution', dataset: datasetId, items: [] });
    expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();

    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route('**/api/evolution/datasets/*/data', async (route) => {
      await held;
      return route.continue();
    });
    await page.reload();
    await page.waitForFunction(() => window.mygcflowStatsReady === true);
    await page.locator('#btnStatsDashboards').click();
    await page.locator('#statsDashboardMenu [data-dashboard-id="e1e1e1"]').click();
    await expect(page.locator('#statsBusy')).toBeVisible();
    await expect(page.locator('#statsBusyText')).toHaveText('Chargement du jeu Évolution « Zone lente »…');
    await expect(page.locator('#statsGrid')).toHaveClass(/is-busy/);
    release();
    await expect.poll(async () => (await snapshot(page)).dashboard.kind).toBe('evolution');
    await expect(page.locator('#statsBusy')).toBeHidden();
    await expect(page.locator('#statsGrid')).not.toHaveClass(/is-busy/);

    // Démarrage sur ce tableau : l'écran de chargement nomme le jeu.
    let releaseAgain;
    const heldAgain = new Promise((resolve) => { releaseAgain = resolve; });
    await page.unroute('**/api/evolution/datasets/*/data');
    await page.route('**/api/evolution/datasets/*/data', async (route) => {
      await heldAgain;
      return route.continue();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#statsLoadingText')).toHaveText('Chargement du jeu Évolution « Zone lente »…');
    releaseAgain();
    await page.waitForFunction(() => window.mygcflowStatsReady === true);
    await expect(page.locator('#statsDashboard')).toBeVisible();
    expect((await snapshot(page)).dashboard.kind).toBe('evolution');
  } finally {
    await page.unroute('**/api/evolution/datasets/*/data');
    await deleteAllDatasets(request);
  }
});

// « Reprendre les filtres de la carte » : la sélection réellement écrite par
// la carte (localStorage filtersSelection, propre au contexte du test — rien
// à remettre) remplit la fenêtre Filtres ; ses dates deviennent la période.
test('« Reprendre les filtres de la carte » : aller-retour carte → Statistiques', async ({ page }) => {
  // Contexte neuf : la carte n'a encore rien enregistré.
  let errors = await openStats(page);
  await page.locator('#btnStatsFilters').click();
  const report = page.locator('#statsMapFiltersReport');
  await expect(report).toBeHidden();
  await page.locator('#btnStatsFiltersFromMap').click();
  await expect(report).toHaveAttribute('data-state', 'none');
  await expect(report).toContainText('aucun filtre à reprendre');
  await page.locator('#statsFiltersModal [data-bs-dismiss="modal"]').last().click();
  await expect(page.locator('#statsFiltersModal')).toBeHidden();
  expect(errors).toEqual([]);

  // Sur la carte : l'événement décoché, par l'interface.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
  await openDataSubTab(page, 'filters');
  await page.locator('#selectType').evaluate((el) => el.tomselect.open());
  await page.locator('.filter-field:has(#selectType) .ts-dropdown .option[data-value="Event Cache"]').click();
  await expect(page.locator('#filtersCounter')).toContainText('5 / 6', { timeout: 15_000 });
  await expect.poll(async () => {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection') || '{}'));
    return Array.isArray(saved.type) && !saved.type.includes('Event Cache');
  }, { timeout: 15_000 }).toBe(true);

  // Retour aux Statistiques : seul le type est repris — les dates et les
  // dates de pose, au défaut sur la carte, ne retirent rien.
  errors = await openStats(page);
  await page.locator('#btnStatsFilters').click();
  await page.locator('#btnStatsFiltersFromMap').click();
  await expect(report).toHaveAttribute('data-state', 'taken');
  await expect(report).toContainText('5 trouvailles');
  await expect(page.locator('#statsMapPeriod')).toHaveCount(0);
  await expect(report).not.toContainText('Sans équivalent');
  const selected = () => page.locator('#statsFilter-cache_type').evaluate((el) => [...el.selectedOptions].map((o) => o.value));
  expect((await selected()).sort()).toEqual(['Multi-cache', 'Traditional Cache']);

  // Dates de trouvaille et recherche posées sur la carte : période proposée,
  // recherche signalée.
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('filtersSelection'));
    saved.dates = { startDate: '2026-01-02', endDate: '2026-01-04' };
    saved.search = 'multi';
    localStorage.setItem('filtersSelection', JSON.stringify(saved));
  });
  await page.locator('#btnStatsFiltersFromMap').click();
  await expect(report).toContainText('3 trouvailles');
  await expect(page.locator('#statsMapPeriod')).toBeChecked();
  await expect(report).toContainText('dates de trouvaille de la carte');
  await expect(report.locator('li')).toHaveText(['la recherche « multi »']);
  // « Tout effacer » retire aussi la période proposée.
  await page.locator('#btnStatsFiltersClear').click();
  await expect(report).toBeHidden();
  await page.locator('#btnStatsFiltersFromMap').click();
  await page.locator('#btnStatsFiltersApply').click();
  await expect(page.locator('#statsFiltersModal')).toBeHidden();

  await expect(page.locator('.stats-number-value').first()).toHaveText('3');
  let dashboard = (await snapshot(page)).dashboard;
  expect(dashboard.filters).toEqual({ cache_type: ['Traditional Cache', 'Multi-cache'] });
  expect(dashboard.period).toEqual({ kind: 'range', from: '2026-01-02', to: '2026-01-04' });

  // « Annuler » rend les filtres et la période d'avant.
  const toast = page.locator('.gcm-toast.show', { hasText: 'Filtres de la carte appliqués.' });
  await toast.getByRole('button', { name: 'Annuler' }).click();
  await expect(page.locator('.stats-number-value').first()).toHaveText('6');
  dashboard = (await snapshot(page)).dashboard;
  expect(dashboard.filters).toEqual({});
  expect(dashboard.period.kind).not.toBe('range');
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Grilles de défis : D/T 81, Calendrier 366, Jasmer, mois de trouvaille
// ---------------------------------------------------------------------------

// Fixture : D/T 1/1 et 1,5/1,5 → 3,5/3,5 (6 combinaisons), trouvées du 1ᵉʳ au
// 6 janvier 2026, publiées en janvier 2025.
test('grilles de défis : ajoutées depuis la galerie, bilan et cases qui manquent', async ({ page }) => {
  const errors = await openStats(page);
  const add = async (id) => {
    await page.locator('#btnStatsAddChart').click();
    await expect(page.locator('#statsGalleryModal')).toBeVisible();
    await page.locator(`#statsGalleryModal [data-question="${id}"]`).click();
    await expect(page.locator('#statsGalleryModal')).toBeHidden();
  };
  // Le groupe « Mes défis » existe, avec ses aperçus.
  await page.locator('#btnStatsAddChart').click();
  const gallery = page.locator('#statsGalleryModal');
  await expect(gallery).toContainText('Mes défis');
  await gallery.locator('[data-question="challenge_jasmer"]').scrollIntoViewIfNeeded();
  await expect.poll(async () => (await snapshot(page)).gallery.find((g) => g.id === 'challenge_jasmer')?.drawn).toBe(true);
  await gallery.locator('[data-bs-dismiss="modal"]').first().click();
  await expect(gallery).toBeHidden();

  for (const id of ['challenge_dt', 'challenge_calendar', 'challenge_jasmer', 'challenge_months']) await add(id);
  const cards = async () => (await snapshot(page)).cards.filter((c) => c.chart === 'challenge');
  await expect.poll(async () => (await cards()).length).toBe(4);
  await expect.poll(async () => (await cards()).every((c) => c.rendered)).toBe(true);
  const byMetric = Object.fromEntries((await cards()).map((c) => [c.challenge.metric, c.challenge]));

  expect(byMetric.dt).toMatchObject({ filled: 6, available: 81, loops: 0, next: 75 });
  expect(byMetric.dt.missing).toBe('Il manque 75 cases');
  expect(byMetric.calendar).toMatchObject({ filled: 6, available: 366, loops: 0 });
  // Jasmer : mai 2000 → janvier 2026 (dernière trouvaille), un mois rempli.
  expect(byMetric.jasmer).toMatchObject({ filled: 1, available: 8 + 25 * 12 + 1, loops: 0 });
  // Un seul mois de trouvaille, six trouvailles : grille pleine, six tours.
  expect(byMetric.finds_ym).toMatchObject({ filled: 1, available: 1, loops: 6 });
  expect(byMetric.finds_ym.tours).toBe('Tours année × mois : 6');

  // La grille D/T s'allonge en cases carrées ; son bilan est dessiné.
  const dtCard = (await cards()).find((c) => c.challenge.metric === 'dt');
  expect(dtCard.height).toBeGreaterThan(300);
  const title = await page.evaluate((id) => {
    const host = document.querySelector(`.stats-card[data-chart-id="${id}"] .stats-chart`);
    return window.echarts.getInstanceByDom(host).getOption().title[0].text;
  }, dtCard.id);
  expect(title).toContain('Combinaisons : 6/81');
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Séries et records
// ---------------------------------------------------------------------------

// Fixture : une trouvaille par jour du 1ᵉʳ au 6 janvier 2026. Le 7 janvier,
// la série court encore (la journée n'est pas finie).
test('séries et records : jours datés, série en cours, record épinglé, carte de la série', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-01-07T10:00:00'));
  const errors = await openStats(page);
  const add = async (id) => {
    await page.locator('#btnStatsAddChart').click();
    await expect(page.locator('#statsGalleryModal')).toBeVisible();
    await page.locator(`#statsGalleryModal [data-question="${id}"]`).click();
    await expect(page.locator('#statsGalleryModal')).toBeHidden();
  };
  for (const id of ['best_day', 'streak_longest', 'streak_current', 'gap_longest', 'best_month']) await add(id);
  const cards = async () => (await snapshot(page)).cards.slice(-5);
  await expect.poll(async () => (await cards()).every((c) => c.rendered)).toBe(true);
  const [best, longest, current, gap, month] = await cards();

  expect(best.measure).toBe('max_per_day');
  expect(best.recordText).toBe('le 1 janv. 2026');
  expect(longest.series[0]).toEqual([6]);
  expect(longest.recordText).toBe('du 1 janv. 2026 au 6 janv. 2026');
  expect(current.series[0]).toEqual([6]);
  // Aucune pause entre deux trouvailles : zéro, sans date.
  expect(gap.series[0]).toEqual([0]);
  expect(gap.recordText).toBeNull();
  await expect(card(page, longest.id).locator('.stats-number-value')).toHaveText('6 j');

  // Meilleur mois : l'épingle sur janvier 2026.
  const pin = await page.evaluate((id) => {
    const host = document.querySelector(`.stats-card[data-chart-id="${id}"] .stats-chart`);
    return window.echarts.getInstanceByDom(host).getOption().series[0].markPoint?.data;
  }, month.id);
  expect(pin).toHaveLength(1);
  expect(pin[0].value).toBe(6);

  // La série sur la carte : ses jours, et seulement eux.
  await expect(card(page, gap.id).locator('.stats-number-map')).toHaveCount(0);
  await card(page, longest.id).locator('.stats-number-map').click();
  const modal = page.locator('.gcm-confirm-modal');
  await expect(modal).toContainText('du 1 janvier 2026 au 6 janvier 2026');
  // (Erreurs relevées avant la carte : son sélecteur de dates n'aime pas
  // l'horloge figée du test.)
  expect(errors).toEqual([]);
  await modal.locator('[data-gcm-role="confirm"]').click();
  await expect(page).toHaveURL(/\/$/);
  const selection = await page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection')));
  expect(selection.dates).toEqual({ startDate: '2026-01-01', endDate: '2026-01-06' });
});

// ---------------------------------------------------------------------------
// Objectifs et projections
// ---------------------------------------------------------------------------

// Fixture : 6 trouvailles du 1ᵉʳ au 6 janvier 2026 ; on est le 11 janvier
// (11 jours écoulés, 6/11 trouvaille par jour).
test('objectifs et projections : prochain cap, année à ce rythme, courbe prolongée', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-01-11T10:00:00'));
  const errors = await openStats(page);
  const add = async (id) => {
    await page.locator('#btnStatsAddChart').click();
    await expect(page.locator('#statsGalleryModal')).toBeVisible();
    await page.locator(`#statsGalleryModal [data-question="${id}"]`).click();
    await expect(page.locator('#statsGalleryModal')).toBeHidden();
  };
  for (const id of ['next_milestone', 'year_pace', 'year_curve']) await add(id);
  const cards = async () => (await snapshot(page)).cards.slice(-3);
  await expect.poll(async () => (await cards()).every((c) => c.rendered)).toBe(true);
  const [milestone, pace, curve] = await cards();

  // Prochain cap : 10, atteint à ce rythme le 19 janvier.
  const cap = card(page, milestone.id);
  await expect(cap.locator('.stats-goal')).toHaveAttribute('aria-valuenow', '6');
  await expect(cap.locator('.stats-goal')).toHaveAttribute('aria-valuemax', '10');
  await expect(cap.locator('.stats-goal-text')).toHaveText(/^6 \/ 10 · 60\s%$/);
  await expect(cap.locator('.stats-goal-line')).toHaveText('À ce rythme : 10 le 19 janv. 2026');
  // Année : 6 + 6/11 × 354 jours restants.
  await expect(card(page, pace.id).locator('.stats-goal-line')).toHaveText('À ce rythme : 199 en fin de période');

  // Courbe de l'année : prolongée en tirets jusqu'au 31 décembre.
  const option = async () => page.evaluate((id) => {
    const host = document.querySelector(`.stats-card[data-chart-id="${id}"] .stats-chart`);
    const o = window.echarts.getInstanceByDom(host).getOption();
    return { count: o.series.length, dashed: o.series[1]?.lineStyle?.type, last: o.series[1]?.data.at(-1), goal: o.series[0].markLine?.data?.[0]?.yAxis };
  }, curve.id);
  let drawn = await option();
  expect(drawn.count).toBe(2);
  expect(drawn.dashed).toBe('dashed');
  expect(Math.round(drawn.last)).toBe(199);

  // Un objectif posé dans l'éditeur : la ligne apparaît. « Objectif » est
  // sa propre section (visible pour une courbe de cumul), pas enfouie dans
  // « Options d'affichage » — et ouverte d'office, la projection est posée.
  await cardAction(page, curve.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdGoalSection')).toBeVisible();
  await expect(page.locator('#statsEdGoalSection')).toHaveJSProperty('open', true);
  await expect(page.locator('#statsEdGoalRow')).toBeVisible();
  await expect(page.locator('#statsEdProjection')).toBeChecked();
  await page.locator('#statsEdGoal').fill('300');
  await page.locator('#statsEdGoal').dispatchEvent('change');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  await expect.poll(async () => (await option()).goal).toBe(300);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Mode présentation
// ---------------------------------------------------------------------------

test('présentation : un graphique par écran, clavier, défilement automatique, sortie', async ({ page }) => {
  const errors = await openStats(page);
  const cards = (await snapshot(page)).cards;
  const present = async () => (await snapshot(page)).presentation;

  await page.locator('#btnStatsPresent').click();
  const screen = page.locator('#statsPresent');
  await expect(screen).toBeVisible();
  await expect.poll(async () => (await present())?.drawn).toBe(true);
  let state = await present();
  expect(state).toMatchObject({ index: 0, count: cards.length, chartId: cards[0].id, auto: false });
  await expect(page.locator('#statsPresentTitle')).toHaveText(cards[0].title);
  await expect(page.locator('#statsPresentCount')).toHaveText(`1 / ${cards.length}`);
  await expect(page.locator('#btnStatsPresentPrev')).toBeDisabled();
  // Chiffre clé en grand.
  await expect(page.locator('#statsPresentBody .stats-number-value')).toHaveText('6');

  // Clavier : suivant, dernier, précédent.
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await present()).index).toBe(1);
  await page.keyboard.press('End');
  await expect.poll(async () => (await present()).index).toBe(cards.length - 1);
  await expect(page.locator('#btnStatsPresentNext')).toBeDisabled();
  await expect(page.locator('#statsPresentBody .stats-chart')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await present()).index).toBe(cards.length - 2);

  // Défilement automatique (5 s), en boucle ; commandes masquées sans
  // mouvement de souris.
  await page.locator('#statsPresentDelay').selectOption('5');
  await page.locator('#btnStatsPresentPlay').click();
  await expect(page.locator('#btnStatsPresentPlay')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await present()).index, { timeout: 8_000 }).toBe(cards.length - 1);
  await expect.poll(async () => (await present()).idle).toBe(true);
  await expect.poll(async () => (await present()).index, { timeout: 8_000 }).toBe(0);
  await page.mouse.move(200, 200);
  await expect.poll(async () => (await present()).idle).toBe(false);

  // Échap : la page revient telle quelle.
  await page.keyboard.press('Escape');
  await expect(screen).toBeHidden();
  expect(await present()).toBeNull();
  await expect(page.locator('.stats-card')).toHaveCount(cards.length);

  // Depuis le menu d'une carte : la présentation commence par elle.
  await cardAction(page, cards[3].id, 'present');
  await expect(screen).toBeVisible();
  await expect.poll(async () => (await present())?.chartId).toBe(cards[3].id);
  await page.locator('#btnStatsPresentExit').click();
  await expect(screen).toBeHidden();
  expect(errors).toEqual([]);
});

test('période personnalisée « du … au … » : tableau de bord et éditeur', async ({ page }) => {
  const errors = await openStats(page);

  // Période du tableau : « Personnalisée… » ouvre le sélecteur de bornes.
  await page.locator('#statsGlobalPeriod').selectOption('custom');
  await expect(page.locator('#statsRangeModal')).toBeVisible();
  await page.locator('#statsRangeFrom').fill('2024-01-01');
  await page.locator('#statsRangeTo').fill('2024-06-30');
  await page.locator('#statsRangeForm button[type="submit"]').click();
  await expect(page.locator('#statsRangeModal')).toBeHidden();
  let snap = await snapshot(page);
  expect(snap.dashboard.period).toMatchObject({ kind: 'range', from: '2024-01-01', to: '2024-06-30' });
  await expect(page.locator('#statsGlobalPeriod')).not.toHaveValue('custom');
  await expect(page.locator('#statsGlobalPeriod')).not.toHaveValue('');

  // Annuler la fenêtre : le menu revient à la période appliquée.
  await page.locator('#statsGlobalPeriod').selectOption('custom');
  await expect(page.locator('#statsRangeModal')).toBeVisible();
  // Les bornes de la plage en cours sont reprises.
  await expect(page.locator('#statsRangeFrom')).toHaveValue('2024-01-01');
  await expect(page.locator('#statsRangeTo')).toHaveValue('2024-06-30');
  await page.locator('#statsRangeModal .btn-secondary').click();
  await expect(page.locator('#statsRangeModal')).toBeHidden();
  await expect(page.locator('#statsGlobalPeriod')).not.toHaveValue('custom');

  // Dans l'éditeur : le graphique adopte sa propre plage.
  await cardAction(page, snap.cards[0].id, 'edit');
  await page.locator('#statsEdPeriod').selectOption('custom');
  await expect(page.locator('#statsRangeModal')).toBeVisible();
  await page.locator('#statsRangeFrom').fill('2023-03-01');
  await page.locator('#statsRangeTo').fill('2023-03-31');
  await page.locator('#statsRangeForm button[type="submit"]').click();
  await expect(page.locator('#statsRangeModal')).toBeHidden();
  await expect.poll(async () => (await snapshot(page)).editor?.spec?.periods?.[0]?.kind).toBe('range');
  snap = await snapshot(page);
  expect(snap.editor.spec.periods[0]).toMatchObject({ from: '2023-03-01', to: '2023-03-31' });
  expect(errors).toEqual([]);
});

test('éditeur : parcours au clavier seul, le focus ne retombe jamais sur <body>', async ({ page, request }) => {
  // Recette finale du chantier UX (docs/notes/README_TODO_ux_editeur_graphique.md,
  // section 6) : ouverture à la souris (acceptée), puis tout au clavier —
  // mesure, regroupement, type aux flèches du radiogroup, comparaison ajoutée
  // puis retirée, enregistrement. La reconstruction des lignes « comparé à »
  // et « et dans » à chaque changement rendait le focus à <body> (constat C2
  // de l'audit) : vérifié après chaque étape.
  const { errors } = await openWithChart(page, request, { groupBy: 'month', view: { chart: 'bar' } });
  await cardAction(page, 'c0ffee', 'edit');
  const editor = page.locator('#statsEditorModal');
  await expect(editor).toBeVisible();
  // Fin de la transition : la prison à focus de Bootstrap focalise la modale.
  await expect(editor).toBeFocused();

  const notBody = async (step) => expect(
    await page.evaluate(() => document.activeElement?.tagName),
    `focus tombé sur <body> après « ${step} »`,
  ).not.toBe('BODY');

  // Mesure : « le nombre » → les jours distincts, aux flèches du menu fermé.
  expect(await tabUntilFocused(page, '#statsEdMeasure'), 'menu mesure atteint au clavier').toBe(true);
  let delta = await arrowDelta(page, 'statsEdMeasure', 'distinct:days');
  for (let i = 0; i < Math.abs(delta); i += 1) await page.keyboard.press(delta > 0 ? 'ArrowDown' : 'ArrowUp');
  await expect(page.locator('#statsEdMeasure')).toHaveValue('distinct:days');
  await notBody('changement de mesure');

  // Regroupement : « par type de cache ».
  expect(await tabUntilFocused(page, '#statsEdGroupBy'), 'menu regroupement atteint au clavier').toBe(true);
  delta = await arrowDelta(page, 'statsEdGroupBy', 'cache_type');
  for (let i = 0; i < Math.abs(delta); i += 1) await page.keyboard.press(delta > 0 ? 'ArrowDown' : 'ArrowUp');
  await expect(page.locator('#statsEdGroupBy')).toHaveValue('cache_type');
  await notBody('changement de regroupement');

  // Type : les flèches du radiogroup — des barres à l'anneau (courbe et aire,
  // indisponibles par type de cache, sont sautées). Le motif à tabindex
  // itinérant fait entrer Tab sur le type choisi.
  expect(await tabUntilFocused(page, '#statsEdChart [data-chart]'), 'radiogroup atteint au clavier').toBe(true);
  await expect(page.locator('#statsEdChart [data-chart="bar"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'donut');
  await notBody('choix du type aux flèches');

  // Comparaison : le bouton de la phrase, atteint au clavier, validé à Entrée.
  expect(await tabUntilFocused(page, '#btnStatsEdAddCompare'), 'bouton « Comparer » atteint au clavier').toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#statsEdCompare0')).toBeVisible();
  await notBody('ajout d’une comparaison');

  // …puis retirée par son bouton ×, lui aussi atteint et validé au clavier —
  // le focus est rendu au bouton « Comparer » (stats_page_editor.js).
  expect(await tabUntilFocused(page, '[data-remove-compare="0"]'), 'bouton × atteint au clavier').toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#statsEdCompare0')).toHaveCount(0);
  await expect(page.locator('#btnStatsEdAddCompare')).toBeFocused();
  await notBody('retrait de la comparaison');

  // Enregistrer, toujours au clavier.
  expect(await tabUntilFocused(page, '#btnStatsEdSave'), 'bouton « Enregistrer » atteint au clavier').toBe(true);
  await page.keyboard.press('Enter');
  await expect(editor).toBeHidden();

  const edited = (await snapshot(page)).cards[0];
  expect(edited).toMatchObject({ chart: 'donut', groupBy: 'cache_type', measure: 'distinct:days' });
  expect(edited.periods).toHaveLength(1);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[0]?.spec?.measure)
    .toEqual({ op: 'distinct', field: 'days' });
  expect(errors).toEqual([]);
});

test('éditeur : enregistrer ou annuler sans rien changer laisse dashboards.json identique', async ({ page, request }) => {
  // Recette finale, section 6 : à réglages égaux, l'écriture de l'éditeur est
  // identique au document d'avant — comparaison récursive (toEqual), aucune
  // clé nouvelle ni perdue.
  await openStats(page);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(8);
  const before = await savedDoc(request);
  const first = (await snapshot(page)).cards[0];

  // « Enregistrer » sans rien toucher : le document réécrit est identique.
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  const put = page.waitForResponse((r) => r.url().includes('/api/dashboards') && r.request().method() === 'PUT');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  await put;
  expect(await savedDoc(request)).toEqual(before);

  // « Annuler » sans rien toucher : fermeture directe, sans confirmation —
  // et rien n'est réécrit (le délai couvre une hypothétique sauvegarde
  // différée partie au mauvais moment).
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  await page.waitForTimeout(1200);
  expect(await savedDoc(request)).toEqual(before);
});

test('base vide : la page invite à importer ses trouvailles', async ({ page, request }) => {
  // Dernier test du fichier : vide la base (les specs suivants importent la
  // leur avec importGpx, qui gère la base vide).
  expect((await request.post('/clear_database')).ok()).toBeTruthy();
  const errors = await openStats(page);
  await expect(page.locator('#statsEmptyState')).toBeVisible();
  await expect(page.locator('#statsDashboard')).toBeHidden();
  await expect(page.locator('#statsEmptyState a[href="/"]')).toBeVisible();
  expect(errors).toEqual([]);
});
