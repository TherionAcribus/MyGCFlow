// Panneaux Stats de la page Parcours (/parcours) : ils comptent les
// trouvailles et Labs du parcours ouvert, ou ses DNF — registre propre (sans
// les mesures sur des années de jeu, avec les journées, les heures et la
// distance par mode), liste propre `stats.parcours_panels`
// (parcours_stats.mjs).
//
// Fixture my-finds-parcours.gpx (parcours-helpers.mjs) : 5 trouvailles sur
// deux journées, 3 le 12/07/2025 (GCPAR01, 02, 03) et 2 le 13 (GCPAR04, 05) ;
// 3 traditionnelles, 1 multi, 1 earthcache, toutes en France.
// Le moteur compte en quanta (dates fictives depuis le 2000-01-01) : la
// courbe avance en jours du moteur (au rythme de la vidéo) mais ses textes,
// comme les barres par journée, lisent les vraies dates.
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
  options: { items: ['total', 'km', 'pace', 'favorites'] },
};
const LINE = { id: 'b0c0de03', kind: 'line', metric: 'cumulative', enabled: true };
const TRIP_DAYS = { id: 'b0c0de04', kind: 'bar', metric: 'trip_day', enabled: true };
const TRAVEL = { id: 'b0c0de05', kind: 'bar', metric: 'travel_mode', enabled: true };
const PROFILE = { id: 'b0c0de06', kind: 'line', metric: 'elevation', enabled: true };
const ELEVATION_TILES = {
  id: 'b0c0de07', kind: 'counter', metric: 'summary', enabled: true,
  options: { items: ['ascent', 'descent', 'max_alt', 'altitude'] },
};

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

// Texte alternatif d'un panneau (ce que lirait un lecteur d'écran).
const altOf = (page, id) => page.locator(`canvas.stats-panel[data-panel-id="${id}"] + .stats-panel-alt`);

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
  await setPanels(request, [TYPES, SUMMARY, LINE, TRIP_DAYS, TRAVEL]);
  // Chaque page a sa liste : celle de Mes géocaches n'est pas touchée.
  expect((await (await request.get('/api/settings')).json()).stats.panels).toEqual([]);

  const errors = collectErrors(page);
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  // L'onglet Stats existe sur la page.
  await expect(page.locator('a[href="#stats"]')).toBeVisible();

  await expect.poll(async () => (await stats(page)).visible.sort())
    .toEqual([TYPES.id, SUMMARY.id, LINE.id, TRIP_DAYS.id, TRAVEL.id]);
  await expect(page.locator('canvas.stats-panel')).toHaveCount(5);
  const rest = await stats(page);
  expect(rest.mode).toBe('rest');
  expect(rest.total).toBe(5);
  expect(rest.counts.cache_type).toEqual({ 'Traditional Cache': 3, 'Multi-cache': 1, Earthcache: 1 });
  // Une barre par journée du voyage (vraies dates), pas une par quantum.
  expect(Object.keys(rest.counts.trip_day).map(Number).sort())
    .toEqual([dayNumber('2025-07-12'), dayNumber('2025-07-13')]);
  expect(rest.counts.trip_day[dayNumber('2025-07-12')]).toBe(3);
  // Distance : celle du carton final, répartie par mode de déplacement.
  expect(rest.travel.km).toBeGreaterThan(0);
  const byMode = Object.values(rest.travel.byMode).reduce((sum, km) => sum + km, 0);
  expect(Math.abs(byMode - rest.travel.km)).toBeLessThan(1e-6);
  await expect(altOf(page, SUMMARY.id)).toContainText('Distance parcourue');
  await expect(altOf(page, SUMMARY.id)).toContainText('km');
  await expect(altOf(page, SUMMARY.id)).toContainText('Favoris donnés');
  // Courbe : moment du voyage (date et heure), jamais l'an 2000 du moteur.
  await expect(altOf(page, LINE.id)).toContainText(/5 trouvailles au .*juil\..*\d\d:\d\d/);
  await expect(altOf(page, LINE.id)).not.toContainText('2000');
  const restHead = rest.drawnHeads[LINE.id];

  // Lecture : les comptes repartent de zéro et suivent les étapes atteintes ;
  // la distance et la tête de la courbe avancent avec la vidéo.
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await stats(page)).mode, { timeout: 15_000 }).toBe('animating');
  await expect.poll(async () => {
    const s = await stats(page);
    return s.total > 0 && s.total < 5;
  }, { timeout: 20_000 }).toBe(true);
  const during = await stats(page);
  expect(during.travel.km).toBeLessThan(rest.travel.km);
  expect(during.drawnHeads[LINE.id]).toBeLessThan(restHead);
  await expect.poll(async () => (await stats(page)).drawnHeads[LINE.id], { timeout: 20_000 })
    .toBeGreaterThan(during.drawnHeads[LINE.id]);

  await expect.poll(() => playbackState(page), { timeout: 60_000 }).toBe('idle');
  const end = await stats(page);
  expect(end.total).toBe(5);
  expect(end.counts.cache_type).toEqual(rest.counts.cache_type);
  expect(Math.abs(end.travel.km - rest.travel.km)).toBeLessThan(1e-6);
  expect(errors).toEqual([]);
});

test('la galerie propose les statistiques du voyage, sans celles des années de jeu', async ({ page, request }) => {
  await importFixture(page, request);
  await createWeekend(request);
  await setPanels(request, []);
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');

  await page.locator('a[href="#stats"]').click();
  await page.locator('#btnStatsAdd').click();
  const modal = page.locator('#statsGalleryModal');
  await expect(modal).toBeVisible();
  // Pas de DNF dans ce parcours : une seule source, pas de choix « Données ».
  await expect(page.locator('#selectStatsGallerySource')).toBeHidden();
  for (const card of ['[data-stats-preset="trip-overview"]', '[data-stats-add="bar:trip_day"]',
    '[data-stats-add="bar:hour"]', '[data-stats-add="bar:travel_mode"]', '[data-stats-preset="trip-success"]',
    '[data-stats-add="bar:cache_type"]', '[data-stats-add="bar:attribute"]', '[data-stats-add="line:cumulative"]']) {
    await expect(modal.locator(card)).toBeVisible();
  }
  for (const card of ['[data-stats-preset="jasmer"]', '[data-stats-preset="finds_ym"]',
    '[data-stats-preset="calendar"]', '[data-stats-preset="activity"]', '[data-stats-add="bar:year"]',
    '[data-stats-add="bar:month"]', '[data-stats-add="bar:weekday"]',
    '[data-stats-preset="dnf-overview"]', '[data-stats-preset="owned-overview"]', '[data-stats-add="bar:cache"]']) {
    await expect(modal.locator(card)).toBeHidden();
  }

  await modal.locator('[data-stats-add="bar:trip_day"]').click();
  await expect.poll(async () => {
    const list = (await (await request.get('/api/settings')).json()).stats;
    return [list.parcours_panels.map((p) => p.metric), list.panels.length];
  }).toEqual([['trip_day'], 0]);
  await expect.poll(async () => (await stats(page)).visible.length).toBe(1);

  // Tuiles du compteur : celles du voyage, sans série de jours ni tuiles
  // d'état des DNF et des caches posées ; favoris DONNÉS.
  await page.locator('#btnStatsAdd').click();
  await expect(modal).toBeVisible();
  await modal.locator('[data-stats-add="counter:summary"]').click();
  const tile = (item) => page.locator(`#statsCounterItems [data-counter-item="${item}"]`);
  for (const item of ['km', 'pace', 'photos', 'labs', 'dnf_count', 'success_ratio', 'attributes']) {
    await expect(tile(item)).toBeVisible();
  }
  for (const item of ['streak', 'dnf_open', 'owned_active', 'finders']) await expect(tile(item)).toBeHidden();
  await expect(page.locator('label[for="statsCounter-favorites"]')).toHaveText('Favoris donnés');
  await expect.poll(async () => (await (await request.get('/api/settings')).json()).stats.parcours_panels
    .find((p) => p.kind === 'counter')?.options.items).toEqual(['total', 'km', 'pace', 'favorites']);
});

test('DNF du parcours : source à part, taux de réussite et d’échec', async ({ page, request }) => {
  await importFixture(page, request);
  await createWeekend(request);
  const DNF_SUMMARY = {
    id: 'b0c0de21', kind: 'counter', metric: 'summary', enabled: true,
    options: { source: 'dnf', items: ['total', 'caches', 'dnf_ratio'] },
  };
  const SUCCESS = {
    id: 'b0c0de22', kind: 'counter', metric: 'summary', enabled: true,
    options: { items: ['total', 'dnf_count', 'success_ratio'] },
  };
  const DNF_TYPES = { id: 'b0c0de23', kind: 'bar', metric: 'cache_type', enabled: true, options: { source: 'dnf' } };
  await setPanels(request, [DNF_SUMMARY, SUCCESS, DNF_TYPES]);
  // GCPAR02 servi comme un DNF (la fixture n'en a pas), comme
  // parcours-style.spec.mjs.
  await page.route('**/api/parcours/*/inputs', async (route) => {
    const body = await (await route.fetch()).json();
    for (const stop of body.days.flatMap((day) => day.stops)) {
      if (stop.key === 'GCPAR02') Object.assign(stop, { kind: 'dnf', key: 'dnf:9003' });
    }
    await route.fulfill({ json: body });
  });
  const errors = collectErrors(page);
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await expect.poll(async () => (await stats(page)).sources.dnf?.total).toBe(1);
  const rest = await stats(page);
  expect(rest.total).toBe(4);
  expect(rest.sources.dnf.counts.cache_type).toEqual({ 'Multi-cache': 1 });
  // Quatre trouvailles, un DNF : 80 % de réussite, 20 % d'échec.
  await expect(altOf(page, SUCCESS.id)).toContainText(/Taux de réussite : 80/);
  await expect(altOf(page, SUCCESS.id)).toContainText(/DNF : 1/);
  await expect(altOf(page, DNF_SUMMARY.id)).toContainText(/Taux d.échec : 20/);

  // La galerie propose alors la source « Mes DNF » et ses modèles.
  await page.locator('a[href="#stats"]').click();
  await page.locator('#btnStatsAdd').click();
  const modal = page.locator('#statsGalleryModal');
  await expect(modal).toBeVisible();
  await expect(page.locator('#selectStatsGallerySource')).toBeVisible();
  await expect(page.locator('#selectStatsGallerySource option[value="owned"]')).toHaveCount(0);
  await expect(modal.locator('[data-stats-preset="dnf-cache"]')).toBeVisible();
  await expect(modal.locator('[data-stats-preset="dnf-year"]')).toBeHidden();
  expect(errors).toEqual([]);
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

// Profil d'altitude (parcours_elevation.mjs) : les altitudes viennent de la
// tuile Terrarium synthétique du harnais (run_server.py — 100 + px + 2 × py
// mètres dans chaque tuile du zoom 12), jamais du réseau.
test("profil d'altitude : trajets à pied, dénivelés, tête qui suit la lecture", async ({ page, request }) => {
  await importFixture(page, request);
  expect((await request.put('/api/settings', { data: { parcours_animation: { rhythm_mode: 'rate', days_per_second: 20 } } })).ok())
    .toBeTruthy();
  await createWeekend(request);
  await setPanels(request, [PROFILE, ELEVATION_TILES]);
  const elevationCalls = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/parcours/elevation')) elevationCalls.push(r.postDataJSON()?.points?.length ?? 0);
  });

  const errors = collectErrors(page);
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await expect.poll(async () => (await stats(page)).elevation?.status, { timeout: 20_000 }).toBe('ready');
  const rest = await stats(page);
  const { elevation } = rest;
  expect(elevation.legs.length).toBeGreaterThan(0);
  expect(elevation.points).toBeGreaterThan(elevation.legs.length);
  expect(elevation.km).toBeGreaterThan(0);
  expect(elevation.missing).toBe(0);
  // Tuile synthétique : altitudes entre 100 et 865 m, le profil n'est pas plat.
  expect(elevation.min).toBeGreaterThanOrEqual(99);
  expect(elevation.max).toBeLessThanOrEqual(866);
  expect(elevation.max).toBeGreaterThan(elevation.min);
  expect(elevation.ascent + elevation.descent).toBeGreaterThan(0);
  // Repos : tête au bout du profil, cumuls du parcours entier.
  expect(Math.abs(elevation.at.d - elevation.km)).toBeLessThan(1e-6);
  expect(Math.abs(elevation.at.ascent - elevation.ascent)).toBeLessThan(1e-6);
  expect(Math.abs(rest.drawnHeads[PROFILE.id] - elevation.km)).toBeLessThan(0.001);
  await expect(altOf(page, PROFILE.id)).toContainText(/Profil de .*km/);
  await expect(altOf(page, PROFILE.id)).toContainText('D+');
  await expect(altOf(page, ELEVATION_TILES.id)).toContainText('Dénivelé positif');
  await expect(altOf(page, ELEVATION_TILES.id)).toContainText('Point culminant');
  await expect(altOf(page, ELEVATION_TILES.id)).toContainText(/\d m/);
  const requested = elevationCalls.length;
  expect(requested).toBeGreaterThan(0);
  if (process.env.VISUAL_OUT) {
    await page.locator(`canvas.stats-panel[data-panel-id="${PROFILE.id}"]`).screenshot({ path: `${process.env.VISUAL_OUT}/stats-parcours-profile-rest.png` });
    await page.locator(`canvas.stats-panel[data-panel-id="${ELEVATION_TILES.id}"]`).screenshot({ path: `${process.env.VISUAL_OUT}/stats-parcours-elevation-tiles.png` });
  }

  // Lecture : la tête part du début du profil et avance ; les dénivelés
  // cumulés ne dépassent jamais ceux du parcours entier. Les altitudes,
  // déjà là, ne sont pas redemandées.
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await stats(page)).mode, { timeout: 15_000 }).toBe('animating');
  await expect.poll(async () => {
    const s = await stats(page);
    return s.drawnHeads[PROFILE.id] > 0 && s.drawnHeads[PROFILE.id] < elevation.km - 0.01;
  }, { timeout: 20_000 }).toBe(true);
  const during = await stats(page);
  if (process.env.VISUAL_OUT) {
    await page.locator(`canvas.stats-panel[data-panel-id="${PROFILE.id}"]`).screenshot({ path: `${process.env.VISUAL_OUT}/stats-parcours-profile-playing.png` });
  }
  expect(during.elevation.at.ascent).toBeLessThanOrEqual(elevation.ascent + 1e-6);
  await expect.poll(async () => (await stats(page)).drawnHeads[PROFILE.id], { timeout: 20_000 })
    .toBeGreaterThan(during.drawnHeads[PROFILE.id]);
  await expect.poll(() => playbackState(page), { timeout: 60_000 }).toBe('idle');
  await expect.poll(async () => (await stats(page)).drawnHeads[PROFILE.id])
    .toBeCloseTo(elevation.km, 3);
  expect(elevationCalls.length).toBe(requested);
  expect(errors).toEqual([]);
});

test("profil d'altitude hors ligne : le panneau le dit, sans erreur", async ({ page, request }) => {
  await importFixture(page, request);
  await createWeekend(request);
  await setPanels(request, [PROFILE, ELEVATION_TILES]);
  await page.route('**/api/parcours/elevation', (route) => route.fulfill({
    status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'hors ligne' }),
  }));
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await expect.poll(async () => (await stats(page)).elevation?.status, { timeout: 20_000 }).toBe('error');
  await expect(altOf(page, PROFILE.id)).toContainText('Altitudes indisponibles');
  await expect(altOf(page, ELEVATION_TILES.id)).toContainText('Dénivelé positif : —');
});
