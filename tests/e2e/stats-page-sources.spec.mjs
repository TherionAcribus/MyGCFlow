// Page « Statistiques » (/stats, docs/page-statistiques.md) — sources de données (trouvailles, Mes poses, Évolution).
// Spec issue du découpage de stats-page.spec.mjs ; fixture et hooks communs
// dans stats-page-helpers.mjs.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {
  setupStatsPage, openStats, snapshot, savedDoc, card, cardAction, openWithChart, waitTask, clearLogs, importPosesLogs, EVOLUTION_FIXTURE, READINGS_FIXTURE,
} from './stats-page-helpers.mjs';
import { QUESTIONS } from '../../static/js/dashboard_model.mjs';

test.describe.configure({ mode: 'serial' });
setupStatsPage();

// ---------------------------------------------------------------------------
// Toutes les sources (lot 4) et leur actualisation
// ---------------------------------------------------------------------------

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
    await expect(gallery.locator('#statsGallerySection-poses_caches [data-question]')).toHaveCount(15);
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

// Fiche d'une cache (2026-12-13) : tableau « Une de mes caches », cache
// identifiée par son code GC, choisie dans le sélecteur de la barre et
// appliquée à tous les graphiques — même à ceux qui ont leurs filtres
// propres (la frise filtre les types de logs).
test('Mes poses : fiche d’une cache — sélecteur par code GC, plusieurs caches réunies', async ({ page, request }) => {
  await importPosesLogs(request);
  try {
    const errors = await openStats(page);
    await page.locator('#btnStatsDashboards').click();
    await page.locator('#statsDashboardMenu [data-action="new-dashboard"]').click();
    await expect(page.locator('#statsNewDashboardModal')).toBeVisible();
    await expect(page.locator('#statsNewKindCache')).toBeEnabled();
    await page.locator('#statsNewKindCache').check();
    await expect(page.locator('#statsNewName')).toHaveValue('Fiche d’une cache');
    await page.locator('#btnStatsNewDashboardCreate').click();
    await expect(page.locator('#statsNewDashboardModal')).toBeHidden();
    await expect(page.locator('#statsCacheSheet')).toBeVisible();
    await expect(page.locator('.stats-card')).toHaveCount(15);
    // Ouverte sur la cache du log le plus récent : un code GC.
    let snap = await snapshot(page);
    expect(snap.dashboard.focus.caches).toHaveLength(1);
    expect(snap.dashboard.focus.caches[0]).toMatch(/^GC[PQ]\d{4}$/);

    const cardOf = (s, test) => s.cards.find(test);
    const receivedOf = (s) => cardOf(s, (c) => c.title === 'Trouvailles reçues').series[0][0];
    const pick = async (code) => {
      await page.locator('#statsCacheSheetPicker').evaluate((el) => el.tomselect.open());
      // Recherche par le code : l'option porte « Nom · GCXXXXX ».
      await page.locator('#statsCacheSheetPicker-ts-control').fill(code);
      await page.locator(`.ts-dropdown:visible .option[data-value="${code}"]`).click();
    };
    const focusIs = (codes) => expect.poll(async () => (await snapshot(page)).dashboard.focus.caches).toEqual(codes);

    // Une cache : la frise ne montre qu'elle, sous son nom.
    await pick('GCP0003');
    await focusIs(['GCP0003']);
    snap = await snapshot(page);
    expect(cardOf(snap, (c) => c.chart === 'lifeline').keys).toEqual(['GCP0003']);
    const a = receivedOf(snap);
    await expect(page.locator('#statsCacheSheet .ts-control .item')).toHaveText(/· GCP0003$/);
    await expect(page.locator('#statsCacheSheetHint')).toHaveText('Tous les graphiques de ce tableau suivent cette cache.');
    await expect(page.locator('#statsDataNote')).toContainText('trouvailles reçues');

    // Une seule cache à la fois : en choisir une autre la remplace.
    await pick('GCP0004');
    await focusIs(['GCP0004']);
    const b = receivedOf(await snapshot(page));

    // Plusieurs caches réunies : leurs trouvailles s'additionnent.
    await page.locator('#statsCacheSheetSeveral').check();
    await pick('GCP0003');
    await focusIs(['GCP0004', 'GCP0003']);
    snap = await snapshot(page);
    expect(receivedOf(snap)).toBe(a + b);
    expect(cardOf(snap, (c) => c.chart === 'lifeline').keys.sort()).toEqual(['GCP0003', 'GCP0004']);
    await expect(page.locator('#statsCacheSheetHint')).toHaveText('2 caches réunies : leurs statistiques s’additionnent.');
    await expect.poll(async () => {
      const doc = await savedDoc(request);
      return doc.dashboards.find((d) => d.id === doc.active).focus;
    }).toEqual({ caches: ['GCP0004', 'GCP0003'] });

    // Rechargée : la sélection et le mode sont rendus.
    await page.reload();
    await page.waitForFunction(() => window.mygcflowStatsReady === true);
    await expect(page.locator('#statsCacheSheet .ts-control .item')).toHaveCount(2);
    await expect(page.locator('#statsCacheSheetSeveral')).toBeChecked();
    if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/stats-cache-sheet.png`, fullPage: true });

    // Retour à une seule cache : la première reste.
    await page.locator('#statsCacheSheetSeveral').uncheck();
    await focusIs(['GCP0004']);
    expect(receivedOf(await snapshot(page))).toBe(b);
    expect(errors).toEqual([]);
  } finally {
    await clearLogs(request);
  }
});

// Fiche d'une cache, étape 3 (2026-12-13) : l'ouvrir d'un clic sur un
// graphique « par cache » (avec « Annuler »), ou par le lien d'entrée
// « ?cache= » de la bulle d'une cache de la carte Mes poses.
test('Mes poses : ouvrir la fiche d’une cache — clic sur un graphique, lien d’entrée', async ({ page, request }) => {
  await importPosesLogs(request);
  try {
    const { errors, card: chart } = await openWithChart(page, request, {
      source: 'poses.received', groupBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal' },
    });
    const code = chart.keys[0];
    expect(code).toMatch(/^GCP\d{4}$/);
    const focus = async () => (await snapshot(page)).dashboard.focus;
    await page.evaluate((chartId) => {
      const host = document.querySelector(`.stats-card[data-chart-id="${chartId}"] .stats-chart`);
      window.echarts.getInstanceByDom(host).trigger('click', { componentType: 'series', seriesType: 'bar', seriesIndex: 0, dataIndex: 0 });
    }, chart.id);
    const modal = page.locator('.gcm-confirm-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText(code);
    await modal.getByRole('button', { name: 'Ouvrir la fiche' }).click();
    // Pas de fiche : elle est créée, sur cette seule cache.
    await expect.poll(focus).toEqual({ caches: [code] });
    await expect(page.locator('#statsCacheSheet')).toBeVisible();
    await expect(page.locator('.stats-card')).toHaveCount(15);
    expect((await snapshot(page)).dashboards).toHaveLength(2);

    // « Annuler » : retour au tableau d'avant, la fiche créée disparaît.
    await page.locator('.gcm-toast.show .gcm-toast-action').click();
    await expect.poll(async () => (await snapshot(page)).dashboard.id).toBe('aaaaaa');
    expect((await snapshot(page)).dashboards).toHaveLength(1);
    await expect(page.locator('#statsCacheSheet')).toBeHidden();
    await expect.poll(async () => (await savedDoc(request)).dashboards.length).toBe(1);

    // Lien d'entrée : fiche créée sur la cache demandée, adresse nettoyée.
    await page.goto('/stats?cache=gcp0005');
    await page.waitForFunction(() => window.mygcflowStatsReady === true);
    await expect.poll(focus).toEqual({ caches: ['GCP0005'] });
    await expect(page).toHaveURL(/\/stats$/);
    // Un second lien réutilise la fiche : elle change de cache.
    await page.goto('/stats?cache=GCP0004');
    await page.waitForFunction(() => window.mygcflowStatsReady === true);
    await expect.poll(focus).toEqual({ caches: ['GCP0004'] });
    expect((await snapshot(page)).dashboards).toHaveLength(2);
    await expect.poll(async () => {
      const doc = await savedDoc(request);
      return [doc.dashboards.length, doc.dashboards.find((d) => d.id === doc.active).focus];
    }).toEqual([2, { caches: ['GCP0004'] }]);

    // La frise de la fiche suit la nouvelle cache.
    const lifeline = (await snapshot(page)).cards.find((c) => c.chart === 'lifeline');
    expect(lifeline.keys).toEqual(['GCP0004']);
    // Une cache inconnue : la fiche le dit.
    await page.goto('/stats?cache=GCX9999');
    await page.waitForFunction(() => window.mygcflowStatsReady === true);
    await expect(page.locator('.gcm-toast.show')).toContainText('GCX9999');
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
    await expect(page.locator('#statsGalleryModal [data-question^="evo_"]'))
      .toHaveCount(QUESTIONS.filter((q) => q.id.startsWith('evo_')).length);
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
