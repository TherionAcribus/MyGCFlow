// Panneaux Stats de la page Parcours (/parcours) : ils comptent les
// trouvailles et Labs du parcours ouvert — registre et tuiles du mode
// principal, liste propre `stats.parcours_panels` (parcours_stats.mjs).
//
// Fixture my-finds-parcours.gpx (parcours-helpers.mjs) : 5 trouvailles sur
// deux journées, 3 le 12/07/2025 (GCPAR01, 02, 03) et 2 le 13 (GCPAR04, 05) ;
// 3 traditionnelles, 1 multi, 1 earthcache, toutes en France.
// Le moteur compte en quanta (dates fictives depuis le 2000-01-01) : la tête
// de la courbe et l'année d'activité doivent lire les vraies dates.
// Préférences globales, parcours et logs remis à zéro en sortie (AGENTS.md).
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

const TYPES = { id: 'b0c0de01', kind: 'bar', metric: 'cache_type', enabled: true };
const SUMMARY = {
  id: 'b0c0de02', kind: 'counter', metric: 'summary', enabled: true,
  options: { items: ['total', 'days', 'best_day', 'countries'] },
};
const LINE = { id: 'b0c0de03', kind: 'line', metric: 'cumulative', enabled: true };
const ACTIVITY = { id: 'b0c0de04', kind: 'grid', metric: 'activity', enabled: true };

// Numéro de jour (stats_model.mjs › dayNumber) d'une date AAAA-MM-JJ.
const dayNumber = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

function stats(page) {
  return page.evaluate(async () => (await import('/static/js/index.js')).getStatsSnapshot());
}

function playbackState(page) {
  return page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());
}

async function setPanels(request, panels) {
  expect((await request.put('/api/settings', { data: { stats: { enabled: true, parcours_panels: panels } } })).ok())
    .toBeTruthy();
}

test.beforeEach(async ({ request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
  await setPanels(request, []);
  await expect.poll(async () => (await (await request.get('/api/settings')).json()).stats.parcours_panels.length)
    .toBe(0);
});

test('les panneaux comptent les trouvailles du parcours, au repos et en lecture', async ({ page, request }) => {
  await importFixture(page, request);
  expect((await request.put('/api/settings', { data: { parcours_animation: { rhythm_mode: 'rate', days_per_second: 20 } } })).ok())
    .toBeTruthy();
  await createWeekend(request);
  await setPanels(request, [TYPES, SUMMARY, LINE, ACTIVITY]);
  // Chaque page a sa liste : celle de Mes géocaches n'est pas touchée.
  expect((await (await request.get('/api/settings')).json()).stats.panels).toEqual([]);

  const errors = collectErrors(page);
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  // L'onglet Stats existe sur la page.
  await expect(page.locator('a[href="#stats"]')).toBeVisible();

  await expect.poll(async () => (await stats(page)).visible.sort())
    .toEqual([TYPES.id, SUMMARY.id, LINE.id, ACTIVITY.id]);
  await expect(page.locator('canvas.stats-panel')).toHaveCount(4);
  const rest = await stats(page);
  expect(rest.mode).toBe('rest');
  expect(rest.total).toBe(5);
  expect(rest.counts.cache_type).toEqual({ 'Traditional Cache': 3, 'Multi-cache': 1, Earthcache: 1 });
  // Deux journées de trouvaille, pas une par quantum du moteur.
  expect(Object.keys(rest.counts.day).map(Number).sort())
    .toEqual([dayNumber('2025-07-12'), dayNumber('2025-07-13')]);
  expect(rest.drawnHeads[LINE.id]).toBe(dayNumber('2025-07-13'));
  const alt = (id) => page.locator(`canvas.stats-panel[data-panel-id="${id}"] + .stats-panel-alt`);
  await expect(alt(ACTIVITY.id)).toContainText('2025');

  // Lecture : les comptes repartent de zéro et suivent les étapes atteintes.
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await stats(page)).mode, { timeout: 15_000 }).toBe('animating');
  await expect.poll(async () => {
    const s = await stats(page);
    return s.total > 0 && s.total < 5;
  }, { timeout: 20_000 }).toBe(true);
  const during = await stats(page);
  // Vraies dates, pas les dates fictives du moteur (an 2000).
  expect(during.drawnHeads[LINE.id]).toBeGreaterThanOrEqual(dayNumber('2025-07-12'));
  await expect(alt(ACTIVITY.id)).toContainText('2025');
  await expect(alt(ACTIVITY.id)).not.toContainText('2000');

  await expect.poll(() => playbackState(page), { timeout: 60_000 }).toBe('idle');
  const end = await stats(page);
  expect(end.total).toBe(5);
  expect(end.counts.cache_type).toEqual(rest.counts.cache_type);
  expect(errors).toEqual([]);
});

test('la galerie propose les statistiques de Mes géocaches, sans DNF ni caches posées', async ({ page, request }) => {
  await importFixture(page, request);
  await createWeekend(request);
  await setPanels(request, []);
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');

  await page.locator('a[href="#stats"]').click();
  await page.locator('#btnStatsAdd').click();
  const modal = page.locator('#statsGalleryModal');
  await expect(modal).toBeVisible();
  // Une seule source ici : pas de choix « Données ».
  await expect(page.locator('#selectStatsGallerySource')).toBeHidden();
  for (const card of ['[data-stats-add="bar:cache_type"]', '[data-stats-add="bar:attribute"]',
    '[data-stats-preset="jasmer"]', '[data-stats-add="line:cumulative"]']) {
    await expect(modal.locator(card)).toBeVisible();
  }
  for (const card of ['[data-stats-preset="dnf-overview"]', '[data-stats-preset="owned-overview"]',
    '[data-stats-add="bar:cache"]']) {
    await expect(modal.locator(card)).toBeHidden();
  }

  await modal.locator('[data-stats-add="bar:cache_type"]').click();
  await expect.poll(async () => {
    const list = (await (await request.get('/api/settings')).json()).stats;
    return [list.parcours_panels.map((p) => p.metric), list.panels.length];
  }).toEqual([['cache_type'], 0]);
  await expect.poll(async () => (await stats(page)).visible.length).toBe(1);

  // Tuiles du compteur : celles des trouvailles de Mes géocaches, sans les
  // tuiles d'état des DNF ni des caches posées.
  await page.locator('#btnStatsAdd').click();
  await expect(modal).toBeVisible();
  await modal.locator('[data-stats-add="counter:summary"]').click();
  const tile = (item) => page.locator(`#statsCounterItems [data-counter-item="${item}"]`);
  await expect(tile('attributes')).toBeVisible();
  await expect(tile('dnf_open')).toBeHidden();
  await expect(tile('owned_active')).toBeHidden();
  await expect(tile('finders')).toBeHidden();
});

// Adventure Labs : étapes déjà positionnées postées comme le favori Lab
// Caches (parcours-labs.spec.mjs), sans demande — Labs vidés et option
// globale `labs_auto_fetch_coords` remise en sortie.
test('Adventure Labs : barre à part, case « Compter » par panneau', async ({ page, request }) => {
  const autoFetch = (await (await request.get('/api/settings')).json()).labs_auto_fetch_coords;
  await request.put('/api/settings', { data: { labs_auto_fetch_coords: false } });
  await request.post('/api/labs/clear');
  try {
    await importFixture(page, request);
    await createWeekend(request);
    const js = (await (await request.get('/api/labs/bookmarklet')).json()).bookmarklet;
    const token = /TOKEN\s*=\s*"([^"]+)"/.exec(js)[1];
    const response = await request.post('/api/labs/receive', {
      headers: { 'X-MyGCFlow-Token': token, 'Content-Type': 'application/json' },
      data: {
        format: 'mygcflow-lab-finds', schema_version: 1, exported_at: new Date().toISOString(),
        account: { username: null }, source: 'labs.geocaching.com/logs', coverage: 'partial',
        discoveries: [1, 2].map((n) => ({
          adventure_id: `e2e57a00-0000-4000-8000-00000000000${n}`,
          stage_id: `e2e57a00-0000-4000-8000-0000000001${n}0`,
          adventure_title: `Aventure ${n}`, stage_title: `Étape ${n}`,
          found_date: '2025-07-12', found_at: `2025-07-12T1${n}:00:00+02:00`,
          date_precision: 'instant', date_basis: 'source_offset',
          latitude: 45.9 + n * 0.002, longitude: 6.12 + n * 0.002, coordinate_scope: 'stage',
          log_id: 7100 + n, is_archived: false, adventure_is_archived: false,
        })),
      },
    });
    expect(response.status()).toBe(202);
    await expect.poll(async () => (await (await request.get('/api/labs/status')).json()).active_task ?? null,
      { timeout: 20_000 }).toBeNull();

    const SIZES = { id: 'b0c0de11', kind: 'bar', metric: 'container', enabled: true };
    const DT = { id: 'b0c0de12', kind: 'grid', metric: 'dt', enabled: true };
    const ATTRS = { id: 'b0c0de13', kind: 'bar', metric: 'attribute', enabled: true, options: { labs: false } };
    await setPanels(request, [SIZES, DT, ATTRS]);
    const errors = collectErrors(page);
    await openParcoursPage(page);
    await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
    await expect.poll(async () => (await stats(page)).total).toBe(7);

    // Labs comptés : leur barre en taille, leur ligne en pied de la grille D/T.
    const rest = await stats(page);
    expect(rest.counts.container.adventure_lab).toBe(2);
    expect(rest.counts.dt.adventure_lab).toBe(2);
    expect(rest.excluded.dt).toBe(0);
    const alt = (id) => page.locator(`canvas.stats-panel[data-panel-id="${id}"] + .stats-panel-alt`);
    await expect(alt(DT.id)).toContainText('Adventure Labs : 2');
    // Attributs, Labs non comptés : état à part, sans les deux Labs.
    const noLabs = rest.sources['finds:nolabs'];
    expect(noLabs.total).toBe(5);
    expect(noLabs.counts.attribute.adventure_lab).toBeUndefined();

    // La case du formulaire suit le panneau choisi et se recoche.
    await page.locator('a[href="#stats"]').click();
    await page.locator(`li[data-panel-id="${ATTRS.id}"] .stats-panel-name`).click();
    const box = page.locator('#switchStatsLabs');
    await expect(box).toBeVisible();
    await expect(box).not.toBeChecked();
    await page.locator(`li[data-panel-id="${DT.id}"] .stats-panel-name`).click();
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(alt(DT.id)).not.toContainText('Adventure Labs');
    await expect.poll(async () => (await (await request.get('/api/settings')).json()).stats.parcours_panels
      .find((p) => p.id === DT.id)?.options.labs).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await request.post('/api/labs/clear');
    await request.put('/api/settings', { data: { labs_auto_fetch_coords: autoFetch !== false } });
  }
});
