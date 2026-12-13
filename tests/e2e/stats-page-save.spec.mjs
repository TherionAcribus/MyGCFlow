// Page « Statistiques » (/stats, docs/page-statistiques.md) — sauvegarde et fiabilité.
// Spec issue du découpage de stats-page.spec.mjs ; fixture et hooks communs
// dans stats-page-helpers.mjs.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {
  setupStatsPage, openStats, snapshot, savedDoc, card, cardAction, openWithChart, dashboardAction,
} from './stats-page-helpers.mjs';

test.describe.configure({ mode: 'serial' });
setupStatsPage();

// ---------------------------------------------------------------------------
// Sauvegarde, fiabilité et questions à état persisté
// ---------------------------------------------------------------------------

async function renameDashboard(page, name) {
  await page.locator('#btnStatsRename').click();
  await page.locator('#statsRenameInput').fill(name);
  await page.locator('#statsRenameForm button[type="submit"]').click();
  await expect(page.locator('#statsRenameModal')).toBeHidden();
}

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
