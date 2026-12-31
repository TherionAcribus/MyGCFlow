// Page « Statistiques » (/stats, docs/page-statistiques.md) — page, en-tête et tableau de bord de base.
// Spec issue du découpage de stats-page.spec.mjs ; fixture et hooks communs
// dans stats-page-helpers.mjs.
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';
import {
  setupStatsPage, openStats, snapshot, savedDoc, card, cardAction, importMyFindsFixture, setToday,
} from './stats-page-helpers.mjs';

test.describe.configure({ mode: 'serial' });
setupStatsPage();

// ---------------------------------------------------------------------------
// Page, en-tête, tableau de bord et performance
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
  await setToday(page);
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

test('renommer le tableau de bord', async ({ page, request }) => {
  await openStats(page);
  await page.locator('#btnStatsRename').click();
  await page.locator('#statsRenameInput').fill('  Mes années\nde cache ');
  await page.locator('#statsRenameForm button[type="submit"]').click();
  await expect(page.locator('#statsDashboardName')).toHaveText('Mes années de cache');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.name).toBe('Mes années de cache');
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

test('base vide : la page invite à importer ses trouvailles', async ({ page, request }) => {
  // Dernier test du fichier : vide la base (les specs suivants importent la
  // leur avec importGpx, qui gère la base vide). Le finally la réimporte
  // quand même : chaque fichier du découpage laisse le runtime propre.
  try {
    expect((await request.post('/clear_database')).ok()).toBeTruthy();
    const errors = await openStats(page);
    await expect(page.locator('#statsEmptyState')).toBeVisible();
    await expect(page.locator('#statsDashboard')).toBeHidden();
    await expect(page.locator('#statsEmptyState a[href="/"]')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await importMyFindsFixture(page);
  }
});
