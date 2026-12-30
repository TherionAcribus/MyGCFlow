// Page Parcours : météo passée (docs/parcours.md, « Météo »).
//
// Le service n'est jamais interrogé : `**/api/parcours/*/weather` est simulé
// au format du serveur (parcours_weather.py) — et run_server.py lui donne une
// adresse injoignable. La météo vit dans le parcours : supprimée avec lui par
// `cleanUp`, rien d'autre à remettre.
import { expect, test } from './base-test.mjs';
import {
  cleanUp, clearLogs, collectErrors, createWeekend, deleteAllParcours, importFixture,
  openEnrichSection, openParcoursPage, showStopsView, snapshot,
} from './parcours-helpers.mjs';

const FAST = { intervals: [100], timeout: 20_000 };

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

// Samedi 12 : soleil, 24° ; dimanche 13 : pluie, 15°. Relevés à l'heure, en
// temps Unix (Europe/Paris l'été : UTC + 2).
function cellOf(date) {
  const start = Date.parse(`${date}T00:00:00+02:00`) / 1000;
  const fill = (value) => new Array(24).fill(value);
  const wet = date === '2025-07-13';
  return {
    timezone: 'Europe/Paris', offset: 7200, elevation: 450,
    time: Array.from({ length: 24 }, (_, h) => start + h * 3600),
    temp: fill(wet ? 15 : 24), code: fill(wet ? 61 : 0), precip: fill(wet ? 2 : 0), snow: fill(0),
    cloud: fill(wet ? 100 : 5), wind: fill(5), windDir: fill(0), isDay: fill(1),
    sunrise: start + 6 * 3600, sunset: start + 21.4 * 3600,
  };
}

async function mockWeather(page) {
  const requests = [];
  const control = { requests, fail: false };
  await page.route('**/api/parcours/*/weather', async (route) => {
    const { points } = route.request().postDataJSON();
    requests.push(points);
    if (control.fail) {
      await route.fulfill({ json: {
        success: true, keys: points.map(() => null), cells: {}, altitudes: points.map(() => null),
        error: 'unavailable', message: 'Service météo injoignable : réessayez plus tard.',
      } });
      return;
    }
    const keys = points.map((point) => `45.9,6.1|${point.date}`);
    await route.fulfill({ json: {
      success: true, keys, error: null, message: null, altitudes: points.map(() => 450),
      cells: Object.fromEntries(points.map((point, i) => [keys[i], cellOf(point.date)])),
    } });
  });
  return control;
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
    .toEqual(['Ensoleillé · 24°', 'Pluie · 15°']);
  expect(control.requests).toHaveLength(1);
  const days = page.locator('#parcoursWeatherDays > li');
  await expect(days).toHaveCount(2);
  await expect(days.nth(1)).toContainText('Pluie · 15°');
  expect((await (await request.get(`/api/parcours/${id}`)).json()).parcours.weather.enabled).toBe(true);
  // Source citée sur la carte, avec son lien.
  await expect(page.locator('.ol-attribution a[href="https://open-meteo.com/"]')).toHaveCount(1);

  // Liste des étapes.
  await showStopsView(page);
  await expect(page.locator('.parcours-day-weather').nth(0)).toHaveText('Ensoleillé · 24°');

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
  await expect.poll(async () => (await snapshot(page)).scene.cardText?.lines ?? [], FAST).toContain('Pluie · 15°');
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
  await expect(days.nth(1)).toContainText('Neige · 15° (corrigé)');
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
  await expect(page.locator('#parcoursWeatherDays > li').first()).toContainText('Ensoleillé · 24°');
  await expect(page.locator('#btnParcoursWeatherRetry')).toBeHidden();
  expect(control.requests).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('parcours d’un jour : la météo passe sur le carton d’ouverture', async ({ page, request }) => {
  await mockWeather(page);
  const { parcours } = await (await request.post('/api/parcours',
    { data: { name: 'Samedi', date_start: '2025-07-12', date_end: '2025-07-12' } })).json();
  await request.patch(`/api/parcours/${parcours.id}`, { data: { weather: { enabled: true } } });
  await openReady(page);
  await expect.poll(async () => (await snapshot(page)).weather.days[0]?.text).toBe('Ensoleillé · 24°');
  await seekTo(page, 12);
  await expect.poll(async () => (await snapshot(page)).scene.openCardText?.lines ?? [], FAST).toContain('Ensoleillé · 24°');
  // Vue d'ensemble : la pastille s'efface sous le carton.
  expect((await snapshot(page)).weather.badge).toBeNull();
  await page.locator('#btnQuickStop').click();
});
