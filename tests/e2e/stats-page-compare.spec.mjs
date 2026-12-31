// Page « Statistiques » (/stats, docs/page-statistiques.md) — comparaisons de périodes.
// Spec issue du découpage de stats-page.spec.mjs ; fixture et hooks communs
// dans stats-page-helpers.mjs.
import { expect, test } from './base-test.mjs';
import { openEdSection, pickChart } from './stats-editor.mjs';
import {
  setupStatsPage, openStats, snapshot, savedDoc, card, cardAction, openWithChart, clearLogs, importPosesLogs, setToday,
} from './stats-page-helpers.mjs';

test.describe.configure({ mode: 'serial' });
setupStatsPage();

// ---------------------------------------------------------------------------
// Comparer (lot 2)
// ---------------------------------------------------------------------------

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

test('« Suis-je en avance sur l\'an dernier ? » : deux cumuls superposés jour après jour', async ({ page }) => {
  await setToday(page);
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
  await setToday(page);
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
  await setToday(page);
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

test('côte à côte : un repère par période, et chaque année en courbes', async ({ page, request }) => {
  await setToday(page);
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
  await setToday(page);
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
