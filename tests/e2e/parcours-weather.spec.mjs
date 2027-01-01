// Page Parcours : météo passée (docs/parcours.md, « Météo »).
//
// Le service n'est jamais interrogé : `**/api/parcours/*/weather` est simulé
// au format du serveur (parcours_weather.py) — et run_server.py lui donne une
// adresse injoignable. La météo vit dans le parcours : supprimée avec lui par
// `cleanUp` ; seuls les panneaux Stats sont à remettre.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BLANK_TILE, blankTileRoutes, expect, test } from './base-test.mjs';
import {
  cleanUp, clearLogs, collectErrors, createWeekend, deleteAllParcours, importFixture,
  openEnrichSection, openFromList, openParcoursPage, showStopsView, snapshot,
} from './parcours-helpers.mjs';

const FLAT_TERRAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'elevation', 'flat-500.png');
const FAST = { intervals: [100], timeout: 20_000 };
// Résumés attendus avec la fixture ci-dessous : vent constant de 30 km/h,
// dimanche pluvieux à 2 mm/h sur les deux heures touchées par la journée.
const SATURDAY_SUMMARY = 'Ensoleillé · 24° · vent 30 km/h';
const SUNDAY_SUMMARY = 'Pluie · 15° · 4 mm · vent 30 km/h';
const SATURDAY_SUMMARY_F = 'Ensoleillé · 75° · vent 30 km/h';
const SUNDAY_SUMMARY_F = 'Pluie · 59° · 4 mm · vent 30 km/h';

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
  // Runtime partagé : reset immédiat (requête directe, pas de debounce) des
  // panneaux et de l'unité de température que le scénario Fahrenheit bascule.
  await request.put('/api/settings', { data: { stats: { enabled: true, parcours_panels: [] }, temperature_unit: 'c' } });
});

// Samedi 12 : soleil, 24° ; dimanche 13 : pluie, 15°. Relevés à l'heure, en
// temps Unix (Europe/Paris l'été : UTC + 2).
// `night` : même heure locale, mais au fuseau UTC + 10 — à 9 h du matin il est
// 23 h UTC, et le soleil est couché sur Annecy.
function cellOf(date, night = false) {
  const start = Date.parse(`${date}T00:00:00+${night ? '10' : '02'}:00`) / 1000;
  const fill = (value) => new Array(24).fill(value);
  const wet = date === '2025-07-13';
  return {
    timezone: night ? 'Australia/Brisbane' : 'Europe/Paris', offset: night ? 36000 : 7200, elevation: 450,
    time: Array.from({ length: 24 }, (_, h) => start + h * 3600),
    temp: fill(wet ? 15 : 24), code: fill(wet ? 61 : 0), precip: fill(wet ? 2 : 0), snow: fill(0),
    cloud: fill(wet ? 100 : 5), wind: fill(30), windDir: fill(270), isDay: fill(1),
    sunrise: start + 6 * 3600, sunset: start + 21.4 * 3600,
  };
}

async function mockWeather(page) {
  const requests = [];
  const control = {
    requests,
    fail: false,
    failCode: 'unavailable',
    failMessage: 'Service météo injoignable : réessayez plus tard.',
    night: false,
  };
  await page.route('**/api/parcours/*/weather', async (route) => {
    const { points } = route.request().postDataJSON();
    requests.push(points);
    if (control.fail) {
      await route.fulfill({ json: {
        success: true, keys: points.map(() => null), cells: {}, altitudes: points.map(() => null),
        error: control.failCode, message: control.failMessage,
      } });
      return;
    }
    const keys = points.map((point) => `45.9,6.1|${point.date}`);
    await route.fulfill({ json: {
      success: true, keys, error: null, message: null, altitudes: points.map(() => 450),
      cells: Object.fromEntries(points.map((point, i) => [keys[i], cellOf(point.date, control.night)])),
    } });
  });
  return control;
}

// Écrit directement deux lignes de `weather_cache` dans la base du runtime.
// Le point testé est la présentation/vidage du cache : passer par le vrai
// service est impossible en e2e (son adresse est volontairement injoignable),
// et les réponses du navigateur sont interceptées avant le serveur — elles ne
// remplissent donc jamais cette table. Le payload est petit mais conforme à
// la forme gardée par parcours_weather.py.
function writeWeatherRows(rows) {
  const script = [
    'import json, sqlite3, sys',
    'rows = json.loads(sys.argv[2])',
    'con = sqlite3.connect(sys.argv[1])',
    'con.executemany("INSERT OR REPLACE INTO weather_cache(cell_key, day, payload, final, fetched_at) VALUES (?, ?, ?, ?, ?)", rows)',
    'con.commit()',
    'con.close()',
  ].join('\n');
  const dbPath = path.join(process.env.MYGCFLOW_E2E_RUNTIME, 'instance', 'geocaching.db');
  const result = spawnSync(process.env.MYGCFLOW_E2E_PYTHON, ['-c', script, dbPath, JSON.stringify(rows)], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`seed weather_cache: ${result.stderr || result.error}`);
}

function seedWeatherCache() {
  const payload = JSON.stringify({
    timezone: 'Europe/Paris', offset: 7200, elevation: 450,
    time: [1752271200], temp: [20], code: [0], precip: [0], snow: [0], cloud: [5],
    wind: [10], windDir: [270], isDay: [1], sunrise: 1752292800, sunset: 1752348240,
  });
  writeWeatherRows(['2025-07-12', '2025-07-13'].map((day, i) => [`45.9,6.${i + 1}`, day, payload, 1, null]));
}

// Relevés complets des deux cases touchées par la fixture sur les deux jours,
// au format exact du cache serveur — assez pour que la page résume les
// journées sans aucun appel au service une fois réimportés.
function seedDetailedWeatherCache() {
  const rows = [];
  for (const day of ['2025-07-12', '2025-07-13']) {
    for (const lon of [1, 2]) rows.push([`45.9,6.${lon}`, day, JSON.stringify(cellOf(day)), 1, null]);
  }
  writeWeatherRows(rows);
}

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
}

async function seekTo(page, q) {
  await page.evaluate(async (quantum) => {
    const app = await import('/static/js/index.js');
    if (app.previewPlaybackState() === 'idle') await app.startPausedPreview();
    app.seekAnimationToDate(new Date(2000, 0, 1 + quantum));
  }, q);
}

test('activation, résumé des journées, pastille, carton, correction', async ({ page, request }) => {
  const errors = collectErrors(page);
  const control = await mockWeather(page);
  const { id } = await createWeekend(request);
  await openReady(page);

  // Désactivée par défaut : rien ne part, rien ne s'affiche.
  await openEnrichSection(page, 'weather');
  await expect(page.locator('#parcoursWeatherEnabled')).not.toBeChecked();
  await expect(page.locator('#parcoursWeatherDetails')).toBeHidden();
  expect(control.requests).toHaveLength(0);
  expect((await snapshot(page)).weather.days.every((day) => day.text === '')).toBe(true);

  await page.locator('#parcoursWeatherEnabled').check();
  await expect.poll(async () => (await snapshot(page)).weather.days.map((day) => day.text))
    .toEqual([SATURDAY_SUMMARY, SUNDAY_SUMMARY]);
  expect(control.requests).toHaveLength(1);
  const days = page.locator('#parcoursWeatherDays > li');
  await expect(days).toHaveCount(2);
  await expect(days.nth(1)).toContainText(SUNDAY_SUMMARY);
  expect((await (await request.get(`/api/parcours/${id}`)).json()).parcours.weather.enabled).toBe(true);
  // Source citée sur la carte, avec son lien.
  await expect(page.locator('.ol-attribution a[href="https://open-meteo.com/"]')).toHaveCount(1);

  // Liste des étapes.
  await showStopsView(page);
  await expect(page.locator('.parcours-day-weather').nth(0)).toHaveText(SATURDAY_SUMMARY);

  // Lecture : pastille de chaque journée, et carton de la deuxième.
  const timeline = (await snapshot(page)).timeline;
  await seekTo(page, timeline.stopQ[1] + 2);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST)
    .toMatchObject({ sky: 'clear', night: false, temp: 24, alpha: 1 });
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/meteo-soleil.png` });
  await seekTo(page, timeline.stopQ.at(-1) + 1);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST).toMatchObject({ sky: 'rain', temp: 15 });
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/meteo-pluie.png` });
  const secondDay = await page.evaluate(() => window.getParcoursSnapshot().timeline.stopQ[3]);
  await seekTo(page, secondDay);
  await expect.poll(async () => (await snapshot(page)).scene.cardText?.lines ?? [], FAST).toContain(SUNDAY_SUMMARY);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/meteo-carton.png` });

  // Pastille déplacée puis retirée, aperçu toujours en pause.
  const left = (await snapshot(page)).weather.badge.rect[0];
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherBadge').selectOption('bottom_right');
  await expect.poll(async () => (await snapshot(page)).weather.badge?.rect[0] ?? 0, FAST).toBeGreaterThan(left + 100);
  await page.locator('#parcoursWeatherBadge').selectOption('none');
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST).toBeNull();
  await page.locator('#btnQuickStop').click();

  // Correction : tous les moments de la deuxième journée passent à la neige.
  await days.nth(1).locator('.parcours-weather-edit').click();
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/meteo-section.png` });
  const skies = days.nth(1).locator('.parcours-weather-sky');
  for (let i = 0; i < await skies.count(); i++) await skies.nth(i).selectOption('snow');
  await expect(days.nth(1)).toContainText('Neige · 15° · 4 mm · vent 30 km/h (corrigé)');
  await days.nth(1).locator('.parcours-weather-temp').first().fill('-3');
  await days.nth(1).locator('.parcours-weather-temp').first().blur();
  await expect(days.nth(1)).toContainText('−3');
  await expect.poll(async () => Object.values((await (await request.get(`/api/parcours/${id}`)).json())
    .parcours.weather.fixes['2025-07-13'] || {})[0]).toEqual({ sky: 'snow', temp: -3 });

  // Rechargement : réglages et corrections relus.
  await page.reload();
  await page.waitForFunction(() => window.mygcflowParcoursLoaded === true, null, { timeout: 30_000 });
  await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text ?? '').toMatch(/^Neige/);
  await expect(page.locator('.parcours-day-weather').nth(1)).toContainText('Neige');

  // Coupée : tout disparaît, l'attribution comprise.
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherEnabled').uncheck();
  await expect.poll(async () => (await snapshot(page)).weather.days.map((day) => day.text)).toEqual(['', '']);
  await expect(page.locator('.ol-attribution a[href="https://open-meteo.com/"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('apparence météo : héritage au premier accord, jamais enabled ni écrasement', async ({ page, request }) => {
  const errors = collectErrors(page);
  await mockWeather(page);
  const first = await createWeekend(request, '1 premier');
  const second = await createWeekend(request, '2 second');
  const corrected = await createWeekend(request, '3 corrigé');
  const correctionResponse = await request.patch(`/api/parcours/${corrected.id}`, { data: { weather: {
    fixes: { '2025-07-12': { morning: { sky: 'rain' } } },
  } } });
  expect(correctionResponse.status()).toBe(200);
  await openReady(page);
  if ((await snapshot(page)).selectedId !== first.id) await openFromList(page, first.id);
  await expect.poll(async () => {
    const state = await snapshot(page);
    return state.status === 'ready' && state.selectedId === first.id;
  }).toBe(true);

  // Le premier parcours personnalisé devient la préférence globale : les
  // quatre clés d'apparence partent ensemble, sans enabled ni corrections.
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherEnabled').check();
  await expect.poll(async () => (await (await request.get(`/api/parcours/${first.id}`)).json())
    .parcours.weather.enabled).toBe(true);
  const custom = { badge: 'bottom_right', ambience: 'strong', light: false, umbrella: false };
  await page.locator('#parcoursWeatherBadge').selectOption(custom.badge);
  await page.locator('#parcoursWeatherAmbience').selectOption(custom.ambience);
  await page.locator('#parcoursWeatherLight').uncheck();
  await page.locator('#parcoursWeatherUmbrella').uncheck();
  await expect.poll(async () => (await (await request.get('/api/settings')).json()).weather_appearance)
    .toEqual(custom);
  const preference = (await (await request.get('/api/settings')).json()).weather_appearance;
  expect(preference).not.toHaveProperty('enabled');
  expect(preference).not.toHaveProperty('fixes');
  expect(preference).not.toHaveProperty('stop_fixes');
  await expect.poll(async () => (await (await request.get(`/api/parcours/${first.id}`)).json()).parcours.weather)
    .toMatchObject({ ...custom, enabled: true });

  // Le second n'a encore donné aucun accord : malgré la préférence, il reste
  // coupé. À l'activation, lui qui n'a aucun réglage stocké hérite des quatre.
  await openFromList(page, second.id);
  await expect.poll(async () => {
    const state = await snapshot(page);
    return state.status === 'ready' && state.selectedId === second.id;
  }).toBe(true);
  expect((await snapshot(page)).weather.enabled).toBe(false);
  await openEnrichSection(page, 'weather');
  await expect(page.locator('#parcoursWeatherEnabled')).not.toBeChecked();
  await page.locator('#parcoursWeatherEnabled').check();
  await expect.poll(async () => (await (await request.get(`/api/parcours/${second.id}`)).json()).parcours.weather)
    .toMatchObject({ ...custom, enabled: true, fixes: {}, stop_fixes: {} });

  // Un parcours déjà personnalisé n'est pas réensemencé : ici son coin vaut
  // top_right alors que la préférence repart volontairement à bottom_right.
  await page.locator('#parcoursWeatherBadge').selectOption('top_right');
  await page.evaluate(async (appearance) => {
    const { saveSettingsPatch } = await import('/static/js/settings_api.mjs');
    await saveSettingsPatch({ weather_appearance: appearance });
  }, custom);
  await expect.poll(async () => (await (await request.get('/api/settings')).json()).weather_appearance)
    .toEqual(custom);
  await page.locator('#parcoursWeatherEnabled').uncheck();
  await page.locator('#parcoursWeatherEnabled').check();
  await expect.poll(async () => (await (await request.get(`/api/parcours/${second.id}`)).json()).parcours.weather)
    .toMatchObject({ ...custom, badge: 'top_right', enabled: true });

  // Une correction stockée suffit à sortir le parcours de l'état vierge : à
  // son activation, l'apparence reste celle par défaut malgré la préférence.
  await openFromList(page, corrected.id);
  await expect.poll(async () => {
    const state = await snapshot(page);
    return state.status === 'ready' && state.selectedId === corrected.id;
  }).toBe(true);
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherEnabled').check();
  await expect.poll(async () => (await (await request.get(`/api/parcours/${corrected.id}`)).json()).parcours.weather)
    .toMatchObject({
      enabled: true, badge: 'top_left', ambience: 'normal', light: true, umbrella: true,
      fixes: { '2025-07-12': { morning: { sky: 'rain' } } },
    });

  // Le premier, ouvert en revenant dessus, garde son apparence initiale.
  await openFromList(page, first.id);
  await expect.poll(async () => {
    const state = await snapshot(page);
    return state.status === 'ready' && state.selectedId === first.id;
  }).toBe(true);
  const weather = (await snapshot(page)).weather;
  expect(weather).toMatchObject({ ambience: custom.ambience, light: custom.light, umbrella: custom.umbrella, enabled: true });
  expect(weather.corner).toBe(custom.badge);
  expect(errors).toEqual([]);
});

test('unité Fahrenheit : affichage sans rechargement, saisie stockée en Celsius', async ({ page, request }) => {
  const errors = collectErrors(page);
  await mockWeather(page);
  const { id } = await createWeekend(request);
  await request.patch(`/api/parcours/${id}`, { data: { weather: { enabled: true } } });
  await request.put('/api/settings', { data: { stats: { enabled: true, parcours_panels: [
    { id: 'b0c0de0a', kind: 'line', metric: 'temperature', enabled: true },
  ] } } });
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).weather.days.map((day) => day.text))
    .toEqual([SATURDAY_SUMMARY, SUNDAY_SUMMARY]);
  const alt = page.locator('canvas.stats-panel[data-panel-id="b0c0de0a"] + .stats-panel-alt');
  await expect(alt).toContainText('Température de 15° à 24°');

  // Lecture en pause sur le samedi : la pastille affiche d'abord 24 °C.
  const timeline = (await snapshot(page)).timeline;
  await seekTo(page, timeline.stopQ[1] + 2);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST).toMatchObject({ temp: 24 });

  // La préférence est globale et son changement ne recharge pas la page.
  await page.locator('a[href="#settings"]').click();
  const unitSelect = page.locator('#selectTemperatureUnit');
  await expect(unitSelect).toHaveValue('c');
  await unitSelect.selectOption('f');
  await expect.poll(async () => (await (await request.get('/api/settings')).json()).temperature_unit).toBe('f');
  await expect.poll(async () => (await snapshot(page)).weather.days.map((day) => day.text))
    .toEqual([SATURDAY_SUMMARY_F, SUNDAY_SUMMARY_F]);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST).toMatchObject({ temp: 75 });
  // Le panneau Stats est rafraîchi par le même événement ; son relevé interne
  // reste en Celsius, son texte accessible est converti.
  await expect(alt).toContainText('Température de 59° à 75°');
  expect((await page.evaluate(async () => (await import('/static/js/index.js')).getStatsSnapshot())).temperature)
    .toMatchObject({ min: 15, max: 24 });
  const csv = await page.evaluate(async () => (await import('/static/js/index.js')).statsPanelCsv('b0c0de0a'));
  expect(csv).toContain('Température (°F)');
  expect(csv).not.toContain('Température (°C)');

  // Les pastilles de la liste des étapes sont reformatées elles aussi.
  await page.locator('#mainTabs a[href="#data"]').click();
  await showStopsView(page);
  await expect(page.locator('.parcours-stop[data-stop-key="GCPAR01"] .parcours-stop-weather canvas'))
    .toHaveAttribute('aria-label', 'Ensoleillé · 75°');

  // Saisie en Fahrenheit : le champ annonce son unité et ses bornes, mais le
  // parcours garde la correction en Celsius (68 °F = 20 °C).
  await openEnrichSection(page, 'weather');
  const saturday = page.locator('#parcoursWeatherDays > li[data-date="2025-07-12"]');
  await saturday.locator('.parcours-weather-edit').click();
  const input = saturday.locator('.parcours-weather-temp').first();
  await expect(input).toHaveAttribute('placeholder', '°F');
  await expect(input).toHaveAttribute('min', '-76');
  await expect(input).toHaveAttribute('max', '140');
  await input.fill('68');
  await input.blur();
  await expect.poll(async () => Object.values((await (await request.get(`/api/parcours/${id}`)).json())
    .parcours.weather.fixes['2025-07-12'] || {})[0]?.temp ?? null).toBe(20);

  // Hors plage dans l'unité affichée : la valeur enregistrée est rétablie,
  // reconvertie pour l'affichage.
  await input.fill('141');
  await input.blur();
  await expect(input).toHaveValue('68');
  await expect.poll(async () => Object.values((await (await request.get(`/api/parcours/${id}`)).json())
    .parcours.weather.fixes['2025-07-12'] || {})[0]?.temp ?? null).toBe(20);
  expect(errors).toEqual([]);
});

test('correction par étape : pluie à une cache, pas ailleurs, persistance', async ({ page, request }) => {
  const errors = collectErrors(page);
  await mockWeather(page);
  const { id } = await createWeekend(request);
  await request.patch(`/api/parcours/${id}`, { data: { weather: { enabled: true } } });
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).weather.days[0]?.text).toBe(SATURDAY_SUMMARY);

  // Panneau du samedi : l'en-tête « Par étape » puis une ligne par étape de
  // la journée, dans l'ordre de visite (les heures sont celles de la liste).
  await openEnrichSection(page, 'weather');
  const saturday = page.locator('#parcoursWeatherDays > li[data-date="2025-07-12"]');
  await saturday.locator('.parcours-weather-edit').click();
  await expect(saturday.locator('.parcours-weather-stops-head')).toHaveText('Par étape');
  const stopRows = saturday.locator('.parcours-weather-stop-fix');
  await expect(stopRows).toHaveCount(3);
  expect(await stopRows.evaluateAll((rows) => rows.map((row) => row.dataset.stopKey)))
    .toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/meteo-correction-etapes.png` });

  // Il pleuvait à GCPAR01 : le ciel de l'étape est corrigé en pluie.
  const row = saturday.locator('.parcours-weather-stop-fix[data-stop-key="GCPAR01"]');
  await row.locator('.parcours-weather-sky').selectOption('rain');
  await expect.poll(async () => (await (await request.get(`/api/parcours/${id}`)).json())
    .parcours.weather.stop_fixes).toEqual({ GCPAR01: { sky: 'rain' } });

  // (c) Le résumé du samedi porte la mention « (corrigé) ».
  await expect(saturday).toContainText('(corrigé)');

  // (a) Pastille : pluie pendant l'arrêt à GCPAR01 (deuxième étape du
  // samedi), beau temps à l'étape d'avant comme à celle d'après — et en
  // toute fin du trajet qui y mène, la correction n'a pas fuité.
  const { stopQ } = (await snapshot(page)).timeline;
  await seekTo(page, stopQ[1] + 2);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST).toMatchObject({ sky: 'rain', temp: 24 });
  await seekTo(page, stopQ[0] + 2);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST).toMatchObject({ sky: 'clear' });
  await seekTo(page, stopQ[2] - 1);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST).toMatchObject({ sky: 'clear' });
  await seekTo(page, stopQ[2] + 2);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST).toMatchObject({ sky: 'clear' });
  await page.locator('#btnQuickStop').click();

  // (b) L'icône de l'étape dans la liste reflète la correction ; celle de
  // sa voisine garde le relevé.
  await showStopsView(page);
  const iconOf = (key) => page.locator(`.parcours-stop[data-stop-key="${key}"] .parcours-stop-weather canvas`);
  await expect(iconOf('GCPAR01')).toHaveAttribute('aria-label', 'Pluie · 24°');
  await expect(iconOf('GCPAR02')).toHaveAttribute('aria-label', 'Ensoleillé · 24°');

  // Persistance : la correction survit au rechargement (relue du serveur,
  // où clean_settings pourrait l'effacer).
  await page.reload();
  await page.waitForFunction(() => window.mygcflowParcoursLoaded === true, null, { timeout: 30_000 });
  await expect.poll(async () => (await snapshot(page)).weather.days[0]?.text ?? '').toMatch(/^Ensoleillé/);
  await openEnrichSection(page, 'weather');
  await expect(page.locator('#parcoursWeatherDays > li[data-date="2025-07-12"]')).toContainText('(corrigé)');
  const reread = page.locator('#parcoursWeatherDays > li[data-date="2025-07-12"] .parcours-weather-stop-fix[data-stop-key="GCPAR01"]');
  await expect(reread.locator('.parcours-weather-sky')).toHaveValue('rain');
  await showStopsView(page);
  await expect(iconOf('GCPAR01')).toHaveAttribute('aria-label', 'Pluie · 24°');
  expect(errors).toEqual([]);
});

test('pastilles des étapes et mention « heures estimées »', async ({ page, request }) => {
  const errors = collectErrors(page);
  await mockWeather(page);
  const { id } = await createWeekend(request);
  await request.patch(`/api/parcours/${id}`, { data: { weather: { enabled: true } } });
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text).toBe(SUNDAY_SUMMARY);

  // Chaque étape de la fixture a sa pastille, remplie en place à l'arrivée
  // de la météo ; la première est au samedi, à 24°.
  await showStopsView(page);
  const rows = page.locator('.parcours-stop[data-stop-key]');
  const rowCount = await rows.count();
  expect(rowCount).toBeGreaterThan(0);
  await expect(page.locator('.parcours-stop-weather:visible')).toHaveCount(rowCount);
  const firstWeather = rows.first().locator('.parcours-stop-weather');
  await expect(firstWeather).toBeVisible();
  await expect(firstWeather.locator('canvas')).toHaveAttribute('aria-label', 'Ensoleillé · 24°');
  await expect(firstWeather.locator('.parcours-stop-weather-temp')).toHaveText('24°');

  // La fixture n'a ni trace, ni photo, ni heure épinglée : les deux journées
  // annoncent leurs heures estimées, et le dimanche porte pluie et vent.
  await openEnrichSection(page, 'weather');
  const saturdayEstimated = page.locator('#parcoursWeatherDays > li[data-date="2025-07-12"] .parcours-weather-estimated');
  const sundayEstimated = page.locator('#parcoursWeatherDays > li[data-date="2025-07-13"] .parcours-weather-estimated');
  await expect(saturdayEstimated).toBeVisible();
  await expect(saturdayEstimated).toContainText('heures estimées');
  await expect(sundayEstimated).toBeVisible();
  const sundayRow = page.locator('#parcoursWeatherDays > li[data-date="2025-07-13"]');
  await expect(sundayRow).toContainText('mm');
  await expect(sundayRow).toContainText('vent');

  // Une heure épinglée ancre sa journée : la mention disparaît sans que les
  // lignes de la section Météo soient rebâties (leur signature n'a pas changé).
  await showStopsView(page);
  await page.locator('.parcours-stop[data-stop-key="GCPAR01"] .parcours-stop-text').click();
  const revision = (await snapshot(page)).adjustmentRevision;
  const panel = page.locator('.parcours-stop-edit[data-edit-key="GCPAR01"]');
  await panel.locator('.parcours-edit-time').fill('14:05');
  await panel.locator('.parcours-edit-pin').click();
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  await openEnrichSection(page, 'weather');
  await expect(saturdayEstimated).toBeHidden();
  await expect(sundayEstimated).toBeVisible();
  expect(errors).toEqual([]);
});

test('service en panne : message, « Réessayer », pas de relance automatique', async ({ page, request }) => {
  const errors = collectErrors(page);
  const control = await mockWeather(page);
  control.fail = true;
  await createWeekend(request);
  await openReady(page);
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherEnabled').check();
  await expect(page.locator('#parcoursWeatherStatus')).toContainText('injoignable');
  await expect(page.locator('#btnParcoursWeatherRetry')).toBeVisible();
  await expect(page.locator('#parcoursWeatherDays > li').first()).toContainText('pas de relevé');
  expect(control.requests).toHaveLength(1);

  control.fail = false;
  await page.locator('#btnParcoursWeatherRetry').click();
  await expect(page.locator('#parcoursWeatherDays > li').first()).toContainText(SATURDAY_SUMMARY);
  await expect(page.locator('#btnParcoursWeatherRetry')).toBeHidden();
  expect(control.requests).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('refus définitif du service : message explicite, pas de bouton « Réessayer »', async ({ page, request }) => {
  const errors = collectErrors(page);
  const control = await mockWeather(page);
  control.fail = true;
  control.failCode = 'refused';
  control.failMessage = 'Le service météo refuse cette demande : réessayer ne changera rien.';
  await createWeekend(request);
  await openReady(page);
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherEnabled').check();

  await expect(page.locator('#parcoursWeatherStatus')).toContainText('refuse cette demande');
  await expect(page.locator('#parcoursWeatherStatus')).toContainText('réessayer ne changera rien');
  await expect(page.locator('#btnParcoursWeatherRetry')).toBeHidden();
  await expect.poll(async () => (await snapshot(page)).weather.request).toMatchObject({ state: 'error', code: 'refused' });
  expect(control.requests).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('cache météo : statistiques dans la section, vidage confirmé', async ({ page, request }) => {
  const errors = collectErrors(page);
  const control = await mockWeather(page);
  // Les deux parcours sont créés AVANT le chargement de la page : la liste
  // est lue une fois à l'ouverture et un POST direct ensuite n'y apparaîtrait
  // pas. Mêmes dates et positions — le second parcours ne redemande les
  // relevés que si la mémoire du premier a bien été invalidée au vidage.
  const first = await createWeekend(request);
  await request.patch(`/api/parcours/${first.id}`, { data: { weather: { enabled: true } } });
  const other = await createWeekend(request, 'Autre week-end');
  await request.patch(`/api/parcours/${other.id}`, { data: { weather: { enabled: true } } });
  await request.delete('/api/parcours/weather/cache');
  try {
    seedWeatherCache();
    await openReady(page);
    if ((await snapshot(page)).selectedId !== first.id) await openFromList(page, first.id);
    await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text).toBe(SUNDAY_SUMMARY);
    await openEnrichSection(page, 'weather');

    // Deux petites journées seedées : la ligne compte les couples case/date
    // et arrondit leur JSON gardé en Ko francisés.
    await expect(page.locator('#parcoursWeatherCache')).toHaveText('Cache : 2 journées (1 Ko)');
    await expect(page.locator('#btnParcoursWeatherCacheClear')).toBeVisible();

    await page.locator('#btnParcoursWeatherCacheClear').click();
    const confirm = page.locator('.gcm-confirm-modal.show');
    await expect(confirm).toContainText('Vider le cache de la météo (2 journées)');
    await confirm.locator('[data-gcm-role="confirm"]').click();

    await expect(page.locator('#parcoursWeatherCache')).toHaveText('Cache météo vide.');
    await expect(page.locator('#btnParcoursWeatherCacheClear')).toBeHidden();
    await expect.poll(async () => (await (await request.get('/api/parcours/weather/cache')).json()).count).toBe(0);
    // Les relevés déjà résolus dans la page restent affichés (choix documenté :
    // vider cette mémoire relancerait aussitôt leur téléchargement).
    await expect(page.locator('#parcoursWeatherDays > li').first()).toContainText(SATURDAY_SUMMARY);
    const requestsBeforeSwitch = control.requests.length;

    // En revanche ils ne court-circuitent pas le cache vide au changement de
    // parcours : même aux mêmes dates et positions, le second parcours les
    // redemande (la réponse est interceptée ici, donc la table reste vide).
    await openFromList(page, other.id);
    await expect.poll(async () => control.requests.length).toBeGreaterThan(requestsBeforeSwitch);
    await expect.poll(async () => (await snapshot(page)).weather.days[0]?.text).toBe(SATURDAY_SUMMARY);
    expect(errors).toEqual([]);
  } finally {
    await request.delete('/api/parcours/weather/cache');
  }
});

test('export/import : les relevés météo embarqués servent sans appel au service', async ({ page, request, browser }, testInfo) => {
  const errors = collectErrors(page);
  const created = await createWeekend(request);
  await request.patch(`/api/parcours/${created.id}`, { data: { weather: { enabled: true } } });
  await request.delete('/api/parcours/weather/cache');
  seedDetailedWeatherCache();

  // L'export JSON (le même document que parcours.json dans l'archive) porte
  // les quatre couples case/date utiles à la fixture, payload en objet.
  const exported = await (await request.get(`/api/parcours/${created.id}/export`)).json();
  expect(exported.weather).toHaveLength(4);
  expect(exported.weather.every((row) => row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload))).toBe(true);
  expect(new Set(exported.weather.map((row) => `${row.cell}|${row.day}`))).toEqual(new Set([
    '45.9,6.1|2025-07-12', '45.9,6.1|2025-07-13',
    '45.9,6.2|2025-07-12', '45.9,6.2|2025-07-13',
  ]));

  // Destinataire simulé : plus de parcours source ni de cache météo. L'import
  // recrée les lignes avant même que sa météo soit activée (elle arrive
  // coupée, choix de confidentialité inchangé).
  await request.delete('/api/parcours/weather/cache');
  await deleteAllParcours(request);
  const importedResponse = await request.post('/api/parcours/import', { data: exported });
  expect(importedResponse.status()).toBe(201);
  const imported = (await importedResponse.json()).parcours;
  expect(imported.weather.enabled).toBe(false);
  await expect.poll(async () => (await (await request.get('/api/parcours/weather/cache')).json()).count).toBe(4);

  // Contexte navigateur neuf : aucune mémoire `known` côté client. À
  // l'activation, le serveur doit répondre depuis sa table ; l'espion posé sur
  // le service Open-Meteo ne doit compter aucun appel.
  await request.post('/e2e/weather-spy/enable');
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  await blankTileRoutes(context);
  const recipient = await context.newPage();
  const recipientErrors = collectErrors(recipient);
  try {
    await openParcoursPage(recipient);
    await expect.poll(async () => (await snapshot(recipient)).status).toBe('ready');
    await openEnrichSection(recipient, 'weather');
    await recipient.locator('#parcoursWeatherEnabled').check();
    await expect.poll(async () => (await snapshot(recipient)).weather.days.map((day) => day.text))
      .toEqual([
        expect.stringMatching(/^Ensoleillé · .*vent 30 km\/h$/),
        expect.stringMatching(/^Pluie · .*4 mm · vent 30 km\/h$/),
      ]);

    // Contrôle direct de la réponse serveur : les quatre couples exportés
    // sont servis et aucune erreur transitoire n'est rapportée.
    const direct = await request.post(`/api/parcours/${imported.id}/weather`, { data: { points: [
      { lat: 45.901, lon: 6.121, date: '2025-07-12' },
      { lat: 45.901, lon: 6.121, date: '2025-07-13' },
      { lat: 45.855, lon: 6.165, date: '2025-07-12' },
      { lat: 45.855, lon: 6.165, date: '2025-07-13' },
    ] } });
    const body = await direct.json();
    expect(body.error).toBeNull();
    expect(body.keys.every(Boolean)).toBe(true);
    expect(Object.keys(body.cells)).toHaveLength(4);

    const calls = await (await request.get('/e2e/weather-spy/calls')).json();
    expect(calls.count).toBe(0);
    expect(recipientErrors).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await request.post('/e2e/weather-spy/disable');
    await request.delete('/api/parcours/weather/cache');
  }
});

test('fuseau du lieu différent de celui du parcours : avertissement, conseil et non erreur', async ({ page, request }) => {
  const errors = collectErrors(page);
  const control = await mockWeather(page);
  // Relevés en Australia/Brisbane (UTC+10 toute l'année) ; le décalage du
  // parcours est réglé à la main, ce qui rend la comparaison déterministe
  // quelle que soit la timezone de la machine (le repli « ordinateur »,
  // sans traces ni photos, dépendrait d'elle).
  control.night = true;
  const { id } = await createWeekend(request);
  await request.patch(`/api/parcours/${id}`, { data: { weather: { enabled: true }, utc_offset_minutes: 120 } });
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text).toBe(SUNDAY_SUMMARY);

  // Lieu à UTC+10, parcours réglé à UTC+2 : les deux journées sont décalées.
  const mismatch = async () => (await snapshot(page)).weather.offsetMismatch;
  await expect.poll(async () => (await mismatch())?.days?.length ?? 0).toBe(2);
  expect((await mismatch()).days[0]).toEqual({
    date: '2025-07-12', parcoursMinutes: 120, placeMinutes: 600, timeZone: 'Australia/Brisbane',
  });
  await openEnrichSection(page, 'weather');
  const alert = page.locator('#parcoursWeatherOffset');
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Heures à vérifier');
  await expect(alert).toContainText('UTC+10');
  await expect(alert).toContainText('UTC+2');
  await expect(alert).toContainText('et 1 autre journée');

  // Le bouton ouvre la carte « Traces GPS », où vit le réglage — déjà à UTC+2.
  await alert.locator('#btnParcoursWeatherOffsetTracks').click();
  await expect(page.locator('#parcoursTracksCard')).toHaveAttribute('open', '');
  await expect(page.locator('#parcoursUtcOffset')).toHaveValue('120');

  // Parcours réglé sur le fuseau du lieu : l'avertissement disparaît. La
  // chronologie est reconstruite (les heures changent) mais les clés des
  // relevés — position et date — non : aucune nouvelle demande au service.
  const requestsBefore = control.requests.length;
  await page.locator('#parcoursUtcOffset').selectOption('600');
  await expect.poll(async () => (await snapshot(page)).weather.offsetMismatch).toBeNull();
  await expect(alert).toBeHidden();
  // La météo, elle, reste lue et résumée comme avant.
  await expect.poll(async () => (await snapshot(page)).weather.days.map((day) => day.text))
    .toEqual([SATURDAY_SUMMARY, SUNDAY_SUMMARY]);
  expect(control.requests).toHaveLength(requestsBefore);
  expect(errors).toEqual([]);
});

test('parcours d’un jour : la météo passe sur le carton d’ouverture', async ({ page, request }) => {
  await mockWeather(page);
  const { parcours } = await (await request.post('/api/parcours',
    { data: { name: 'Samedi', date_start: '2025-07-12', date_end: '2025-07-12' } })).json();
  await request.patch(`/api/parcours/${parcours.id}`, { data: { weather: { enabled: true } } });
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).weather.days[0]?.text).toBe(SATURDAY_SUMMARY);
  await seekTo(page, 12);
  await expect.poll(async () => (await snapshot(page)).scene.openCardText?.lines ?? [], FAST).toContain(SATURDAY_SUMMARY);
  // Vue d'ensemble : la pastille s'efface sous le carton.
  expect((await snapshot(page)).weather.badge).toBeNull();
  await page.locator('#btnQuickStop').click();
});

test('cartons : bilan météo du voyage à la fin, lever et coucher du soleil le jour, lignes décochables', async ({ page, request }) => {
  const errors = collectErrors(page);
  await mockWeather(page);
  const { id } = await createWeekend(request);
  await request.patch(`/api/parcours/${id}`, { data: { weather: { enabled: true } } });
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text).toBe(SUNDAY_SUMMARY);

  // Attendus de la fixture : samedi ensoleillé à 24°, dimanche pluvieux à
  // 15° — samedi compte dans la famille « beau temps » ; à égalité d'un jour
  // chacun, la famille de la première journée passe devant. Lever à 6 h,
  // coucher à 21 h 24 (heures murales d'Europe/Paris).
  const TRIP = '1 jour de beau temps · 1 jour de pluie · 15 → 24°';
  const SUN = '↑ 06:00 · ↓ 21:24';

  // « Voir sur la carte » ouvre l'aperçu en pause au cœur du carton choisi.
  await page.locator('#mainTabs a[href="#style"]').click();
  await page.locator('a[href="#tabParcoursCards"]').click();
  await expect(page.locator('#parcoursCardsEndWeather')).toBeChecked();
  await expect(page.locator('#parcoursCardsDaySun')).toBeChecked();
  const showOnMap = async (kind) => {
    await page.locator(`#parcoursCards [data-cards-preview="${kind}"]`).click();
    await page.locator('#btnParcoursCardsShow').click();
    await expect.poll(() => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState()), FAST)
      .toBe('paused');
  };

  // (a) Carton de fin : le bilan météo du voyage est là pendant sa visibilité.
  await showOnMap('end');
  await expect.poll(async () => (await snapshot(page)).scene.endCard?.alpha ?? 0, FAST).toBeGreaterThan(0.5);
  await expect.poll(async () => (await snapshot(page)).scene.endCardText?.lines ?? [], FAST).toContain(TRIP);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/meteo-bilan-fin.png` });

  // (b) Carton de la deuxième journée : lever et coucher du soleil.
  await showOnMap('day');
  await expect.poll(async () => (await snapshot(page)).scene.cardText?.lines ?? [], FAST).toContain(SUN);
  await expect.poll(async () => (await snapshot(page)).scene.cardText?.lines ?? [], FAST).toContain(SUNDAY_SUMMARY);

  // (c) Les deux lignes se décochent en Style › Cartons.
  await page.locator('#parcoursCardsEndWeather').uncheck();
  await page.locator('#parcoursCardsDaySun').uncheck();
  await showOnMap('end');
  await expect.poll(async () => ((await snapshot(page)).scene.endCardText?.lines ?? []).includes(TRIP), FAST).toBe(false);
  await showOnMap('day');
  await expect.poll(async () => ((await snapshot(page)).scene.cardText?.lines ?? []).includes(SUN), FAST).toBe(false);
  // … mais la météo de la journée, elle, reste cochée.
  await expect.poll(async () => (await snapshot(page)).scene.cardText?.lines ?? [], FAST).toContain(SUNDAY_SUMMARY);
  await page.locator('#btnQuickStop').click();

  // Aucune nouvelle demande au service : les cartons ne lisent que les
  // relevés déjà là.
  expect((await snapshot(page)).weather.request.state).toBe('ready');
  expect(errors).toEqual([]);
});

test('ambiance : pluie du dimanche, nuit à la lampe, réglages, passage à voir', async ({ page, request }) => {
  const errors = collectErrors(page);
  const control = await mockWeather(page);
  const { id } = await createWeekend(request);
  await request.patch(`/api/parcours/${id}`, { data: { weather: { enabled: true } } });
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text).toBe(SUNDAY_SUMMARY);
  const { stopQ } = (await snapshot(page)).timeline;
  const scene = async () => (await snapshot(page)).weather.scene;

  // Samedi au soleil : rien. Dimanche : pluie, penchée par le vent d'ouest.
  await seekTo(page, stopQ[1] + 2);
  await expect.poll(async () => (await snapshot(page)).weather.badge?.sky, FAST).toBe('clear');
  expect(await scene()).toBeNull();
  await seekTo(page, stopQ.at(-1) + 1);
  await expect.poll(scene, FAST).toMatchObject({ layers: [{ sky: 'rain', weight: 1, wind: 30 }], still: false });
  const items = (await scene()).items;
  expect(items).toBeGreaterThan(50);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/ambiance-pluie.png` });

  // Réglages, l'aperçu en pause : effet immédiat, enregistrés avec le parcours.
  await openEnrichSection(page, 'weather');
  await expect(page.locator('#parcoursWeatherAmbience')).toHaveValue('normal');
  await page.locator('#parcoursWeatherAmbience').selectOption('light');
  await expect.poll(async () => (await scene())?.items ?? 0, FAST).toBeLessThan(items);
  await page.locator('#parcoursWeatherAmbience').selectOption('none');
  await expect.poll(scene, FAST).toBeNull();
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/ambiance-section.png` });
  await expect(page.locator('#btnParcoursWeatherShow')).toBeHidden();
  await page.locator('#btnQuickStop').click();

  // Carton d'ouverture : la vue d'ensemble reste nette ; puis « Voir un
  // passage » lit depuis la pluie.
  await page.locator('#parcoursWeatherAmbience').selectOption('strong');
  await expect.poll(async () => (await (await request.get(`/api/parcours/${id}`)).json()).parcours.weather)
    .toMatchObject({ ambience: 'strong', light: true });
  await seekTo(page, 12);
  await expect.poll(async () => (await snapshot(page)).scene.openCard?.alpha, FAST).toBe(1);
  expect(await scene()).toBeNull();
  await page.locator('#btnQuickStop').click();
  await page.locator('#btnParcoursWeatherShow').click();
  await expect.poll(async () => (await scene())?.layers[0]?.sky, FAST).toBe('rain');
  await page.evaluate(async () => (await import('/static/js/index.js')).stopAnimation());

  // Même parcours de nuit : la lumière suit le soleil, pas l'heure affichée.
  control.night = true;
  await page.reload();
  await page.waitForFunction(() => window.mygcflowParcoursLoaded === true, null, { timeout: 30_000 });
  await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text ?? '').toMatch(/^Pluie/);
  await seekTo(page, stopQ[1] + 2);
  await expect.poll(async () => (await scene())?.light?.dark ?? 0, FAST).toBeGreaterThan(0.8);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/ambiance-nuit.png` });
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherLight').uncheck();
  await expect.poll(scene, FAST).toBeNull();
  await page.locator('#btnQuickStop').click();
  expect(errors).toEqual([]);
});

test('ambiance : mouvement réduit, pluie figée en aperçu', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockWeather(page);
  const { id } = await createWeekend(request);
  await request.patch(`/api/parcours/${id}`, { data: { weather: { enabled: true } } });
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text).toBe(SUNDAY_SUMMARY);
  await seekTo(page, (await snapshot(page)).timeline.stopQ.at(-1) + 1);
  await expect.poll(async () => (await snapshot(page)).weather.scene, FAST).toMatchObject({ still: true, layers: [{ sky: 'rain' }] });
  await page.locator('#btnQuickStop').click();
});

test('température : fiche des étapes, trait, courbe Stats et parapluie', async ({ page, request }) => {
  const errors = collectErrors(page);
  await mockWeather(page);
  await createWeekend(request);
  await request.put('/api/settings', { data: { stats: { enabled: true, parcours_panels: [
    { id: 'b0c0de0a', kind: 'line', metric: 'temperature', enabled: true },
  ] } } });
  await openReady(page);
  const stats = () => page.evaluate(async () => (await import('/static/js/index.js')).getStatsSnapshot());

  // Réglages de Style sans météo : ils disent où l'activer.
  await page.locator('a[href="#style"]').click();
  await page.locator('a[href="#tabParcoursInfo"]').click();
  await page.locator('#parcoursInfoWeather').check();
  await expect(page.locator('#parcoursInfoWeatherNote [data-weather-off-hint]')).toBeVisible();
  await page.locator('#parcoursInfoNear').selectOption('current');
  await page.locator('a[href="#tabParcoursTrail"]').click();
  await expect(page.locator('#parcoursStyleTemperature')).toBeHidden();
  await page.locator('#parcoursStyleTrailColorBy').selectOption('temperature');
  await expect(page.locator('#parcoursStyleTemperature [data-weather-off-hint]')).toBeVisible();
  // Trait sans relevé : la couleur unique partout.
  const legs = async () => (await snapshot(page)).planLegs;
  await expect.poll(legs).toEqual([]);

  const alt = page.locator('canvas.stats-panel[data-panel-id="b0c0de0a"] + .stats-panel-alt');
  await expect(alt).toContainText('Météo désactivée');

  await page.locator('a[href="#data"]').click();
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherEnabled').check();
  await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text ?? '').toBe(SUNDAY_SUMMARY);

  // Plan : un trajet par ligne, 24° le samedi, 15° le dimanche.
  await expect.poll(async () => (await legs()).map((leg) => `${leg.date} ${leg.temp}`))
    .toEqual(['2025-07-12 24', '2025-07-12 24', '2025-07-13 15']);
  const colors = (await legs()).map((leg) => leg.color);
  expect(colors[0]).toBe(colors[1]);
  expect(colors[2]).not.toBe(colors[0]);

  // Stats : courbe entière au repos, puis à la tête.
  await expect.poll(async () => (await stats()).temperature?.status).toBe('ready');
  expect((await stats()).temperature).toMatchObject({ min: 15, max: 24 });
  await expect(alt).toContainText('Température de 15° à 24°');

  // La courbe et la pastille ont le même coin par défaut : la pastille passe
  // sous le panneau, et reprend sa place quand il disparaît, même en pause.
  const badgeRect = async () => (await snapshot(page)).weather.badge?.rect ?? null;
  const panelBox = () => page.evaluate(async () => {
    const { rects, container } = (await import('/static/js/index.js')).getMapPanelRects();
    const scale = document.querySelector('#map canvas').width / container.width;
    return rects.map((r) => [r.x, r.y, r.width, r.height].map((v) => v * scale));
  });
  await seekTo(page, (await snapshot(page)).timeline.stopQ[1] + 2);
  await expect.poll(async () => (await badgeRect()) !== null, FAST).toBe(true);
  const [[, panelY, , panelH]] = await panelBox();
  expect((await badgeRect())[1]).toBeGreaterThanOrEqual(Math.floor(panelY + panelH));
  const setStats = (enabled) => page.evaluate(async (on) => {
    const app = await import('/static/js/index.js');
    app.applyStatsSettings({ ...app.getStatsSettings(), enabled: on });
  }, enabled);
  await setStats(false);
  await expect.poll(async () => (await badgeRect())?.[1], FAST).toBeLessThan(panelY + panelH);
  await setStats(true);
  await expect.poll(async () => (await badgeRect())?.[1], FAST).toBeGreaterThanOrEqual(Math.floor(panelY + panelH));

  // Samedi au sec ; dimanche, parapluie ouvert, trait et fiche à 15°.
  const { stopQ } = (await snapshot(page)).timeline;
  await seekTo(page, stopQ[1] + 2);
  await expect.poll(async () => (await stats()).temperature.at?.e, FAST).toBe(24);
  await expect.poll(async () => (await snapshot(page)).playStops.headColor, FAST).toMatch(/^#/);
  const warm = (await snapshot(page)).playStops.headColor;
  expect((await snapshot(page)).weather.umbrellaOpen).toBe(0);
  await seekTo(page, stopQ.at(-1) + 5);
  await expect.poll(async () => (await snapshot(page)).weather.umbrellaOpen, FAST).toBe(1);
  await expect.poll(async () => (await snapshot(page)).playStops.headColor, FAST).toBe('#2f9e44');
  expect(warm).not.toBe('#2f9e44');
  await expect.poll(async () => (await snapshot(page)).info.play.current, FAST).not.toBeNull();
  await expect(alt).toContainText('En ce moment : 15°');
  await expect(alt).toContainText(SUNDAY_SUMMARY);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/temperature-pluie.png` });

  // Parapluie rangé.
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherUmbrella').uncheck();
  await expect.poll(async () => (await snapshot(page)).weather.umbrellaOpen, FAST).toBe(0);

  // Météo coupée : trait d'une seule couleur, le panneau dit pourquoi.
  await page.locator('#btnQuickStop').click();
  await page.locator('#parcoursWeatherEnabled').uncheck();
  await expect.poll(legs).toEqual([]);
  await expect(alt).toContainText('Météo désactivée');
  expect(errors).toEqual([]);
});

test('température : légende en lecture, réglage du parcours et priorité de la pastille', async ({ page, request }) => {
    const errors = collectErrors(page);
    await mockWeather(page);
    const { id } = await createWeekend(request);
    await openReady(page);

    // Trait aux températures avant tout relevé : pas de légende.
    await page.locator('a[href="#style"]').click();
    await page.locator('a[href="#tabParcoursTrail"]').click();
    await page.locator('#parcoursStyleTrailColorBy').selectOption('temperature');
    await expect(page.locator('#parcoursStyleTemperatureLegend')).toBeVisible();
    await expect(page.locator('#parcoursStyleTemperatureLegend')).toBeChecked();
    const { stopQ } = (await snapshot(page)).timeline;
    await seekTo(page, stopQ[1] + 2);
    await expect.poll(async () => (await snapshot(page)).weather.badge, FAST).toBeNull();
    expect((await snapshot(page)).weather.temperatureLegend).toBeNull();

    // Les relevés arrivés, la légende paraît en pause : échelle en bas à
    // gauche, curseur à la température du moment.
    await page.locator('a[href="#data"]').click();
    await openEnrichSection(page, 'weather');
    await page.locator('#parcoursWeatherEnabled').check();
    await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text ?? '').toBe(SUNDAY_SUMMARY);
    const legend = async () => (await snapshot(page)).weather.temperatureLegend;
    await expect.poll(async () => (await legend())?.temp, FAST).toBe(24);
    await expect.poll(async () => (await legend())?.text, FAST).toBe('24°');
    await expect.poll(async () => (await legend())?.alpha, FAST).toBe(1);
    if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/temperature-legende.png` });
    const canvas = await page.evaluate(() => {
        const first = document.querySelector('#map canvas');
        const box = document.querySelector('#map').getBoundingClientRect();
        return { width: first.width, height: first.height, scale: first.width / box.width };
    });
    const margin = 24 * canvas.scale;
    let rect = (await legend()).rect;
    expect(Math.abs(rect[0] - margin)).toBeLessThanOrEqual(2);
    expect(Math.abs(rect[1] + rect[3] - (canvas.height - margin))).toBeLessThanOrEqual(2);

    // Dimanche : le curseur suit la température courante.
    await seekTo(page, stopQ.at(-1) + 5);
    await expect.poll(async () => (await legend())?.temp, FAST).toBe(15);
    await expect.poll(async () => (await legend())?.text, FAST).toBe('15°');

    // Sous le carton d'ouverture, elle s'efface comme la pastille : alpha
    // inverse de celui du carton, absente quand il est opaque.
    // `seekAnimationToDate` vise la fin du jour du moteur : la fin du quantum
    // 0 place la lecture au quantum 1, pendant le fondu du carton. L'alpha de
    // la légende est exactement le complément de celui du carton.
    await seekTo(page, 0);
    await expect.poll(async () => {
        const s = await snapshot(page);
        const card = s.scene.openCard?.alpha;
        const alpha = s.weather.temperatureLegend?.alpha;
        return card > 0 && card < 1 && alpha !== null && alpha !== undefined && Math.abs(alpha + card - 1) < 0.03;
    }, FAST).toBe(true);
    await seekTo(page, 12);
    await expect.poll(legend, FAST).toBeNull();

    // Même coin que la pastille : celle-ci a la priorité, la légende la contourne.
    await openEnrichSection(page, 'weather');
    await page.locator('#parcoursWeatherBadge').selectOption('bottom_left');
    await seekTo(page, stopQ[1] + 2);
    await expect.poll(async () => (await snapshot(page)).weather.badge?.temp, FAST).toBe(24);
    await expect.poll(async () => (await legend())?.temp, FAST).toBe(24);
    const overlap = (a, b) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];
    expect(overlap((await legend()).rect, (await snapshot(page)).weather.badge.rect)).toBe(false);

    // Réglage propre au parcours : false est enregistré en surcharge éparse ;
    // revenir au défaut true la retire. Le trait repassé à une couleur unique
    // masque la légende même avec la case cochée.
    await page.locator('a[href="#style"]').click();
    await page.locator('a[href="#tabParcoursTrail"]').click();
    await page.locator('#parcoursStyleTemperatureLegend').uncheck();
    await expect.poll(legend, FAST).toBeNull();
    await expect.poll(async () => (await (await request.get(`/api/parcours/${id}`)).json()).parcours.style.temperature_legend)
      .toBe(false);
    await page.locator('#parcoursStyleTemperatureLegend').check();
    await expect.poll(async () => (await legend())?.temp, FAST).toBe(24);
    await expect.poll(async () => Object.hasOwn((await (await request.get(`/api/parcours/${id}`)).json()).parcours.style, 'temperature_legend'))
      .toBe(false);
    await page.locator('#parcoursStyleTrailColorBy').selectOption('single');
    await expect.poll(legend, FAST).toBeNull();
    expect(errors).toEqual([]);
});

// Cellule simulée au ciel choisi : même forme que cellOf, toute la journée
// au même temps (clair ou pluie), Europe/Paris l'été.
function cellOfSky(date, sky) {
  const start = Date.parse(`${date}T00:00:00+02:00`) / 1000;
  const fill = (value) => new Array(24).fill(value);
  const wet = sky === 'rain';
  return {
    timezone: 'Europe/Paris', offset: 7200, elevation: 450,
    time: Array.from({ length: 24 }, (_, h) => start + h * 3600),
    temp: fill(wet ? 12 : 24), code: fill(wet ? 61 : 0), precip: fill(wet ? 2 : 0), snow: fill(0),
    cloud: fill(wet ? 100 : 5), wind: fill(0), windDir: fill(0), isDay: fill(1),
    sunrise: start + 6 * 3600, sunset: start + 21.4 * 3600,
  };
}

// Météo simulée cellule par cellule, comme le serveur les arrondit : pluie
// sur les cellules de longitude 5.0 à 5.8 (le milieu du long trajet de la
// spec ci-dessous), beau temps partout ailleurs — étapes comprises.
async function mockWeatherByCell(page) {
  const control = { requests: [] };
  await page.route('**/api/parcours/*/weather', async (route) => {
    const { points } = route.request().postDataJSON();
    control.requests.push(points);
    const keys = points.map((point) => `${point.lat.toFixed(1)},${point.lon.toFixed(1)}|${point.date}`);
    const cells = {};
    for (const key of keys) {
      const cellLon = Number(key.split('|')[0].split(',')[1]);
      cells[key] = cellOfSky(key.split('|')[1], cellLon >= 5.0 && cellLon <= 5.8 ? 'rain' : 'clear');
    }
    await route.fulfill({ json: {
      success: true, keys, error: null, message: null, altitudes: points.map(() => 450), cells,
    } });
  });
  return control;
}

test('long trajet : points intermédiaires demandés, pastille et trait segmenté aux températures en chemin', async ({ page, request }) => {
  const errors = collectErrors(page);
  const control = await mockWeatherByCell(page);
  await page.route('**/survol3d/terrain/**', (route) => route.fulfill({ path: FLAT_TERRAIN, contentType: 'image/png' }));
  await page.route('**/survol3d/tiles/**', (route) => route.fulfill({ body: BLANK_TILE, contentType: 'image/png' }));
  // Une seule journée sans trouvaille de la fixture : deux étapes posées à
  // la main, distantes de ~116 km à longitude constante — mode voiture.
  const DAY = '2025-07-14';
  const { parcours } = await (await request.post('/api/parcours',
    { data: { name: 'Traversée', date_start: DAY, date_end: DAY } })).json();
  // Géocaches ajoutées à la main : comptées comme des trouvailles — un
  // parcours sans trouvaille ne se joue pas.
  for (const [code, name, lon, time] of [
    ['GCEST01', 'Départ est', 6.1, '09:00'],
    ['GCOUEST', 'Arrivée ouest', 4.6, '15:00'],
  ]) {
    const created = await request.post(`/api/parcours/${parcours.id}/places`, {
      data: { kind: 'cache', code, cacheType: 'Traditional Cache', name, lat: 45.9, lon, date: DAY, time },
    });
    expect(created.status()).toBe(201);
  }
  await request.patch(`/api/parcours/${parcours.id}`, { data: { weather: { enabled: true } } });
  await openReady(page);
  const state = await snapshot(page);
  expect(state.stopCount).toBe(2);
  expect(state.days).toHaveLength(1);

  // Le trait est coloré par la température : sur ce trajet long, chaque
  // tronçon de cinq kilomètres peut donc avoir sa propre couleur.
  await page.locator('a[href="#style"]').click();
  await page.locator('a[href="#tabParcoursTrail"]').click();
  await page.locator('#parcoursStyleTrailColorBy').selectOption('temperature');
  await expect.poll(async () => (await snapshot(page)).style.trail_color_by).toBe('temperature');

  // (a) La demande porte plus de points que d'étapes : les échantillons du
  // long trajet, à des positions intermédiaires entre les deux étapes.
  await expect.poll(async () => control.requests.length, { timeout: 20_000 }).toBeGreaterThan(0);
  const points = control.requests.flat();
  expect(points.length).toBeGreaterThan(2);
  const lons = points.map((point) => point.lon);
  expect(Math.min(...lons)).toBeCloseTo(4.6, 3);
  expect(Math.max(...lons)).toBeCloseTo(6.1, 3);
  const intermediate = lons.filter((lon) => lon > 4.7 && lon < 6.0);
  expect(intermediate.length).toBeGreaterThanOrEqual(3);
  // Tous les points sont à la latitude du trajet, sur la même date.
  expect(points.every((point) => Math.abs(point.lat - 45.9) < 0.01 && point.date === DAY)).toBe(true);

  // (b) En cours de trajet, la pastille reflète la cellule d'un échantillon
  // (pluie au milieu) alors que les deux étapes sont au sec.
  const { stopQ } = state.timeline;
  await seekTo(page, stopQ[0] + 2);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST)
    .toMatchObject({ sky: 'clear', temp: 24 });
  // Visée du milieu du trajet par dichotomie, guidée par la progression de
  // la tête (l'étape de départ est à l'est, lon 6.1 ; l'arrivée à 4.6).
  const head = await page.evaluate(async ([first, last]) => {
    const app = await import('/static/js/index.js');
    if (app.previewPlaybackState() === 'idle') await app.startPausedPreview();
    let lo = first;
    let hi = last;
    let current = null;
    for (let i = 0; i < 24; i++) {
      const q = (lo + hi) / 2;
      app.seekAnimationToDate(new Date(2000, 0, 1 + q));
      current = window.getParcoursSnapshot().head;
      if (current?.leg === 0 && Math.abs(current.progress - 0.5) < 0.02) break;
      const effective = current?.leg === 0 ? current.progress : (current?.lon > 5.3 ? 0 : 1);
      if (effective < 0.5) lo = q;
      else hi = q;
      if (hi - lo < 0.5) break;
    }
    return current;
  }, [stopQ[0], stopQ[1]]);
  expect(head?.leg).toBe(0);
  expect(head.progress).toBeGreaterThan(0.35);
  expect(head.progress).toBeLessThan(0.65);
  await expect.poll(async () => (await snapshot(page)).weather.badge, FAST)
    .toMatchObject({ sky: 'rain', temp: 12 });

  // (c) À mi-trajet, le trait déjà dessiné n'est pas d'une seule couleur :
  // les premiers tronçons sont restés chauds, ceux de la pluie sont froids.
  await expect.poll(async () => (await snapshot(page)).playTrail?.current?.pieces?.length ?? 0, FAST)
    .toBeGreaterThan(3);
  const pieces = (await snapshot(page)).playTrail.current.pieces;
  // La première cellule intermédiaire arrondie (5,8°) est déjà pluvieuse :
  // le départ glisse donc de ~24° vers la pluie plutôt que de rester à 24°.
  expect(pieces[0].tone).toBeGreaterThan(20);
  expect(pieces.at(-1).tone).toBeLessThan(15);
  expect(new Set(pieces.map((piece) => piece.tone)).size).toBeGreaterThan(2);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/meteo-trajet-pluie.png` });

  // Une fois le trajet terminé, ses tronçons rejoignent les groupes
  // persistants : plusieurs tonalités y restent dessinées, pas une moyenne.
  await seekTo(page, stopQ[1] + 1);
  await expect.poll(async () => (await snapshot(page)).playTrail?.done?.length ?? 0, FAST)
    .toBeGreaterThan(1);
  const done = (await snapshot(page)).playTrail.done;
  expect(new Set(done.map((piece) => piece.tone)).size).toBeGreaterThan(2);
  expect(done.reduce((n, piece) => n + piece.parts, 0)).toBeGreaterThan(3);
  await page.locator('#btnQuickStop').click();
  await expect.poll(async () => (await snapshot(page)).running, FAST).toBe(false);

  // (d) En 3D, la même ligne unique porte ces couleurs par tronçons : bien
  // plus de seuils que la couleur unique qu'une moyenne du trajet donnerait.
  const view3d = async () => (await snapshot(page)).view3d;
  await page.locator('#parcoursViewSwitchToolbar [data-view3d="true"]').click();
  await expect.poll(async () => (await view3d()).active, { timeout: 60_000 }).toBe(true);
  await expect(page.locator('#parcoursViewSwitchToolbar [data-view3d="true"]')).not.toHaveAttribute('aria-busy', 'true', { timeout: 60_000 });
  await expect.poll(async () => (await view3d()).trailColors?.length ?? 0, { timeout: 20_000 }).toBeGreaterThan(2);
  expect((await view3d()).trailStopCount).toBeGreaterThan(3);
  expect(errors).toEqual([]);
});

test('température : le trait de la vue 3D prend ses couleurs quand la météo arrive', async ({ page, request }) => {
  const errors = collectErrors(page);
  await mockWeather(page);
  await page.route('**/survol3d/terrain/**', (route) => route.fulfill({ path: FLAT_TERRAIN, contentType: 'image/png' }));
  await page.route('**/survol3d/tiles/**', (route) => route.fulfill({ body: BLANK_TILE, contentType: 'image/png' }));
  await createWeekend(request);
  await openReady(page);
  const view3d = async () => (await snapshot(page)).view3d;
  await page.locator('#parcoursViewSwitchToolbar [data-view3d="true"]').click();
  await expect.poll(async () => (await view3d()).active, { timeout: 60_000 }).toBe(true);
  await expect(page.locator('#parcoursViewSwitchToolbar [data-view3d="true"]')).not.toHaveAttribute('aria-busy', 'true', { timeout: 60_000 });
  await page.locator('a[href="#style"]').click();
  await page.locator('a[href="#tabParcoursTrail"]').click();
  await page.locator('#parcoursStyleTrailColorBy').selectOption('temperature');
  // Sans relevé : la couleur unique sur tous les trajets.
  await expect.poll(async () => (await view3d()).trailColors?.length).toBe(1);
  const [single] = (await view3d()).trailColors;

  await page.locator('a[href="#data"]').click();
  await openEnrichSection(page, 'weather');
  await page.locator('#parcoursWeatherEnabled').check();
  // 24° le samedi, la nuit entre les deux, 15° le dimanche.
  await expect.poll(async () => (await view3d()).trailColors?.length).toBe(3);
  const colors = (await view3d()).trailColors;
  expect(colors).toContain(single);
  expect(colors).toContain('#2f9e44');
  expect(errors).toEqual([]);
});
