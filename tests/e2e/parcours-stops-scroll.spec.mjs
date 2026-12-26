// Page Parcours, onglet Données : la liste des étapes garde sa position de
// lecture quand une modification la reconstruit (ancrage de
// `render`, parcours_stops_panel.mjs). Avant, les journées neuves hors
// écran repartaient à leur taille provisoire de `content-visibility` et la
// liste sautait — après une exclusion, presque tout en haut.
//
// Parcours généré : 8 journées × 12 trouvailles, assez long pour défiler.
// Les clics passent par `element.click()` : le clic Playwright fait
// d'abord défiler jusqu'à sa cible, ce qui fausserait la mesure.
import { expect, test } from './base-test.mjs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importGpx } from './gpx-import.mjs';
import { dismissFirstUseModal } from './first-use.mjs';
import { cleanUp, clearLogs, deleteAllParcours, openParcoursPage, snapshot } from './parcours-helpers.mjs';

const DAYS = 8;
const PER_DAY = 12;
const LAST = `2025-07-${12 + DAYS - 1}`;
// Quelques pixels : une ligne voisine peut changer de texte (heures
// recalculées) ; le défaut corrigé faisait des sauts de centaines de pixels.
const TOLERANCE = 8;
const code = (n) => `GCSC${String(n).padStart(4, '0')}`;

function longTripGpx() {
  const wpts = [];
  for (let n = 0; n < DAYS * PER_DAY; n++) {
    const day = Math.floor(n / PER_DAY);
    const date = `2025-07-${String(12 + day).padStart(2, '0')}`;
    const minutes = 8 * 60 + (n % PER_DAY) * 20;
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    const lat = (45.9 + (n % PER_DAY) * 0.002).toFixed(6);
    const lon = (6.10 + day * 0.05).toFixed(6);
    wpts.push(`  <wpt lat="${lat}" lon="${lon}"><time>2024-01-01T00:00:00Z</time><name>${code(n)}</name><urlname>SC ${n}</urlname><groundspeak:cache><groundspeak:name>SC ${n}</groundspeak:name><groundspeak:type>Traditional Cache</groundspeak:type><groundspeak:container>Small</groundspeak:container><groundspeak:difficulty>1.5</groundspeak:difficulty><groundspeak:terrain>1.5</groundspeak:terrain><groundspeak:country>France</groundspeak:country><groundspeak:state>Banc</groundspeak:state><groundspeak:logs><groundspeak:log id="${8000 + n}"><groundspeak:date>${date}T${hh}:${mm}:00Z</groundspeak:date><groundspeak:type>Found it</groundspeak:type><groundspeak:finder id="4242">e2e-parcours</groundspeak:finder><groundspeak:text encoded="False">TFTC</groundspeak:text></groundspeak:log></groundspeak:logs></groundspeak:cache></wpt>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.0" creator="Groundspeak Pocket Query"
     xmlns="http://www.topografix.com/GPX/1/0"
     xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">
  <name>My Finds Pocket Query - liste longue</name>
  <author>Groundspeak</author>
${wpts.join('\n')}
</gpx>`;
}

test.beforeEach(async ({ request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

const rowSel = (key) => `.parcours-stop[data-stop-key="${key}"]`;
const panelSel = (key) => `.parcours-stop-edit[data-edit-key="${key}"]`;

// Position à l'écran d'une ligne, et première ligne visible de la liste.
function rowTop(page, key) {
  return page.evaluate((sel) => document.querySelector(sel)?.getBoundingClientRect().top ?? null, rowSel(key));
}

function firstVisibleKey(page) {
  return page.evaluate(() => {
    const box = document.getElementById('parcoursStops');
    const top = box.getBoundingClientRect().top;
    return [...box.querySelectorAll('.parcours-stop')]
      .find((row) => row.getBoundingClientRect().height > 0 && row.getBoundingClientRect().top >= top)
      ?.dataset.stopKey ?? null;
  });
}

const domClick = (page, selector) => page.locator(selector).evaluate((node) => node.click());

// Attend la reconstruction, puis deux images : un saut différé (journées
// proches de l'écran rendues à l'image suivante) aurait eu lieu.
async function adjusted(page, revision) {
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  return (await snapshot(page)).adjustmentRevision;
}

test('la liste des étapes garde sa position quand on modifie une étape', async ({ page, request }) => {
  test.setTimeout(180_000);
  const gpx = path.join(os.tmpdir(), 'mygcflow-parcours-long-list.gpx');
  await fs.writeFile(gpx, longTripGpx());
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await importGpx(page, gpx);
  await expect.poll(async () => (await (await request.get('/api/parcours')).json()).finds, { timeout: 60_000 })
    .toEqual({ first: '2025-07-12', last: LAST });
  const create = await request.post('/api/parcours', { data: { name: 'Long séjour', date_start: '2025-07-12', date_end: LAST } });
  expect(create.status()).toBe(201);
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status, { timeout: 60_000 }).toBe('ready');

  // Liste défilée jusqu'à la sixième journée.
  const key = code(65);
  await page.locator(rowSel(key)).scrollIntoViewIfNeeded();
  expect(await page.locator('#parcoursStops').evaluate((box) => box.scrollTop)).toBeGreaterThan(1000);
  const reference = await firstVisibleKey(page);
  expect(reference).not.toBeNull();
  let refTop = await rowTop(page, reference);
  let revision = (await snapshot(page)).adjustmentRevision;

  // Ouvrir le panneau d'ajustement (reconstruction sans ajustement).
  await domClick(page, `${rowSel(key)} .parcours-stop-text`);
  await expect(page.locator(panelSel(key))).toHaveCount(1);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(Math.abs((await rowTop(page, reference)) - refTop)).toBeLessThan(TOLERANCE);

  // Épingler une heure.
  await page.locator(`${panelSel(key)} .parcours-edit-time`).evaluate((input) => {
    input.value = '14:05';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await domClick(page, `${panelSel(key)} .parcours-edit-pin`);
  revision = await adjusted(page, revision);
  expect(Math.abs((await rowTop(page, reference)) - refTop)).toBeLessThan(TOLERANCE);

  // Exclure : l'étape part en fin de journée, la vue reste sur ses voisines.
  await domClick(page, `${panelSel(key)} .parcours-edit-exclude`);
  revision = await adjusted(page, revision);
  await expect(page.locator(`${rowSel(key)}.is-excluded`)).toHaveCount(1);
  expect(Math.abs((await rowTop(page, reference)) - refTop)).toBeLessThan(TOLERANCE);

  // « Descendre » : la vue suit l'étape déplacée.
  const mover = code(63);
  const moverTop = await rowTop(page, mover);
  // Un vrai clic donne le focus au bouton : `element.click()` non.
  await page.locator(`${rowSel(mover)} .parcours-stop-down`).evaluate((node) => {
    node.focus({ preventScroll: true });
    node.click();
  });
  revision = await adjusted(page, revision);
  expect(Math.abs((await rowTop(page, mover)) - moverTop)).toBeLessThan(TOLERANCE);
  expect(await page.locator('#parcoursStops').evaluate((box) => box.scrollTop)).toBeGreaterThan(1000);
});
