// Page « Statistiques » (/stats, docs/page-statistiques.md) — filtres et retour à la carte.
// Spec issue du découpage de stats-page.spec.mjs ; fixture et hooks communs
// dans stats-page-helpers.mjs.
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
import { openEdSection } from './stats-editor.mjs';
import {
  setupStatsPage, openStats, snapshot, savedDoc, card, cardAction, openWithChart, pickFilter,
} from './stats-page-helpers.mjs';

test.describe.configure({ mode: 'serial' });
setupStatsPage();

// ---------------------------------------------------------------------------
// Graphisme, filtres (lot 3) et retour à la carte (lot 6)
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

  // Sur la carte : types Traditionnel et Multi cochés, par l'interface.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
  await openDataSubTab(page, 'filters');
  await page.locator('#selectType').evaluate((el) => el.tomselect.open());
  await page.locator('.filter-field:has(#selectType) .ts-dropdown .option[data-value="Traditional Cache"]').click();
  await page.locator('.filter-field:has(#selectType) .ts-dropdown .option[data-value="Multi-cache"]').click();
  await expect(page.locator('#filtersCounter')).toContainText('5 / 6', { timeout: 15_000 });
  await expect.poll(async () => {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection') || '{}'));
    return Array.isArray(saved.type) && saved.type.sort().join() === 'Multi-cache,Traditional Cache';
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
