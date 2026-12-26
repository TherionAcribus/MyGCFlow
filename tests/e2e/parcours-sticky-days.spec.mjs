// Page Parcours, onglet Données : l'en-tête de chaque journée reste collé
// en haut de la zone de défilement pendant qu'on fait défiler sa journée,
// et l'en-tête de la journée suivante le pousse en arrivant (liste groupée,
// `.parcours-day > .d-flex:first-child` en position sticky —
// ui_improvements.css). En mode large, tout défile dans #tabsPanel dont la
// barre d'onglets #panelToolbar (sticky) occupe le haut : en-têtes et barre
// d'actions groupées collent sous elle, décalés des hauteurs mesurées
// (--parcours-toolbar-h et --parcours-bulk-h, parcours_stops_panel.mjs).
//
// Parcours généré : 8 journées × 12 trouvailles, assez long pour défiler
// (même générateur que parcours-stops-scroll.spec.mjs). Les défilements
// passent par scrollTop direct : un clic Playwright ferait d'abord défiler
// jusqu'à sa cible et fausserait la mesure.
import { expect, test } from './base-test.mjs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importGpx } from './gpx-import.mjs';
import { dismissFirstUseModal } from './first-use.mjs';
import { cleanUp, clearLogs, deleteAllParcours, openParcoursPage, showStopsView, snapshot } from './parcours-helpers.mjs';

const DAYS = 8;
const PER_DAY = 12;
const LAST = `2025-07-${12 + DAYS - 1}`;
// Journée d'index 3 et sa suivante : le cœur du scénario.
const DAY3 = '2025-07-15';
const DAY4 = '2025-07-16';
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

// Import du long parcours et ouverture de la page, statut « ready ».
async function openLongParcours(page, request) {
  const gpx = path.join(os.tmpdir(), 'mygcflow-parcours-sticky-days.gpx');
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
  await showStopsView(page);
}

const twoFrames = (page) => page.evaluate(
  () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

// Défile pour amener la ligne `rowIndex` de la journée `date` à `offsetPx`
// sous le haut du scrollport, dans le conteneur défilant de la liste. Les
// journées hors écran n'ont d'abord que leur taille provisoire
// (content-visibility) : la mesure est reprise en boucle jusqu'à convergence,
// le temps que le rendu des journées approchées stabilise les hauteurs.
async function scrollRowToOffset(page, date, rowIndex, offsetPx) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const delta = await page.evaluate(({ date, rowIndex, offsetPx }) => {
      const section = document.querySelector(`.parcours-day[data-date="${date}"]`);
      const row = [...section.querySelectorAll('.parcours-stop')][rowIndex];
      if (!row) return null;
      // Ancêtre défilant de la ligne (étroit : #parcoursStops ; large : le
      // panneau d'onglets) — même logique que scrollerOf du panneau.
      let scroller = null;
      for (let node = row.parentElement; node && node !== document.body; node = node.parentElement) {
        if (node.scrollHeight > node.clientHeight
          && /(auto|scroll)/.test(getComputedStyle(node).overflowY)) { scroller = node; break; }
      }
      if (!scroller) return null;
      const d = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offsetPx;
      scroller.scrollTop += Math.round(d);
      return d;
    }, { date, rowIndex, offsetPx });
    if (delta === null) throw new Error(`ligne ${rowIndex} de ${date} introuvable`);
    await twoFrames(page);
    if (Math.abs(delta) < 2) return;
  }
}

// Relevé de position dans la page : haut de l'en-tête de la journée `date`
// et bas de l'en-tête, relativement au haut du scrollport qui la défile.
function headerMeasure(page, date) {
  return page.evaluate((d) => {
    const header = document.querySelector(`.parcours-day[data-date="${d}"] > .d-flex:first-child`);
    if (!header) return null;
    let scroller = null;
    for (let node = header.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight
        && /(auto|scroll)/.test(getComputedStyle(node).overflowY)) { scroller = node; break; }
    }
    if (!scroller) return null;
    const top = scroller.getBoundingClientRect().top;
    const rect = header.getBoundingClientRect();
    return { offset: rect.top - top, bottomOffset: rect.bottom - top, scrollerId: scroller.id || scroller.className };
  }, date);
}

test('en-têtes de journée collés en défilant (panneau étroit)', async ({ page, request }) => {
  test.setTimeout(180_000);
  await openLongParcours(page, request);

  // Ligne du milieu de la journée d'index 3 (2025-07-15) amenée un peu sous
  // le haut du scrollport : plusieurs lignes de sa journée ont déjà défilé
  // au-dessus — sans le correctif, l'en-tête serait largement remonté hors
  // de la zone visible.
  await scrollRowToOffset(page, DAY3, 6, 70);
  const stuck = await headerMeasure(page, DAY3);
  expect(stuck).not.toBeNull();
  expect(stuck.scrollerId).toBe('parcoursStops');
  expect(Math.abs(stuck.offset)).toBeLessThanOrEqual(3);

  // Encore 150 px (quelques lignes, même journée : 12 lignes + trajets) :
  // l'en-tête reste exactement à la même position.
  await page.evaluate(() => { document.getElementById('parcoursStops').scrollTop += 150; });
  await twoFrames(page);
  const still = await headerMeasure(page, DAY3);
  expect(Math.abs(still.offset - stuck.offset)).toBeLessThan(1);

  // Bien dans la journée suivante : c'est son en-tête qui prend la place en
  // haut ; celui du 15 a été poussé hors de la zone visible.
  await scrollRowToOffset(page, DAY4, 5, 70);
  const next = await headerMeasure(page, DAY4);
  expect(Math.abs(next.offset)).toBeLessThanOrEqual(3);
  const pushed = await headerMeasure(page, DAY3);
  expect(pushed.bottomOffset).toBeLessThan(0);
});

test('barre de sélection : --parcours-bulk-h câblée, en-tête toujours collé en étroit', async ({ page, request }) => {
  test.setTimeout(180_000);
  await openLongParcours(page, request);

  // Ctrl+clic sur deux lignes de la première journée : la barre d'actions
  // groupées apparaît.
  const text = (key) => page.locator(`.parcours-stop[data-stop-key="${key}"] .parcours-stop-text`);
  await text(code(0)).click({ modifiers: ['Control'] });
  await text(code(1)).click({ modifiers: ['Control'] });
  await expect(page.locator('#parcoursStopsBulk')).toBeVisible();

  // Le câblage : --parcours-bulk-h sur la liste est une longueur en px non
  // nulle (hauteur de la barre + sa marge).
  await expect.poll(async () => page.evaluate(
    () => getComputedStyle(document.getElementById('parcoursStops')).getPropertyValue('--parcours-bulk-h').trim()))
    .toMatch(/^([1-9]\d*)(\.\d+)?px$/);

  // En panneau étroit la barre est hors de la zone qui défile : l'en-tête
  // colle toujours au haut du scrollport, sans décalage.
  await scrollRowToOffset(page, DAY3, 6, 70);
  const stuck = await headerMeasure(page, DAY3);
  expect(stuck.scrollerId).toBe('parcoursStops');
  expect(Math.abs(stuck.offset)).toBeLessThanOrEqual(3);

  // Sélection vidée : la barre est masquée (taille nulle à l'observateur),
  // la variable retombe à 0px.
  await page.locator('#parcoursStopsBulk .parcours-bulk-clear').click();
  await expect(page.locator('#parcoursStopsBulk')).toBeHidden();
  await expect.poll(async () => page.evaluate(
    () => getComputedStyle(document.getElementById('parcoursStops')).getPropertyValue('--parcours-bulk-h').trim()))
    .toBe('0px');
});

// Relevé groupé des pièces sticky du mode large, en coordonnées viewport :
// barre d'onglets (#panelToolbar), barre de sélection et en-tête de la
// journée `date`. C'est leur empilement exact — et non la seule géométrie
// du scrollport — qui prouve que rien ne colle derrière la toolbar.
function chainMeasure(page, date) {
  return page.evaluate((d) => {
    const header = document.querySelector(`.parcours-day[data-date="${d}"] > .d-flex:first-child`);
    const toolbar = document.getElementById('panelToolbar');
    const bar = document.getElementById('parcoursStopsBulk');
    if (!header || !toolbar || !bar) return null;
    const hr = header.getBoundingClientRect();
    const tr = toolbar.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    return {
      headerTop: hr.top, headerBottom: hr.bottom, headerHeight: hr.height,
      toolbarBottom: tr.bottom, toolbarHeight: tr.height,
      barTop: br.top, barBottom: br.bottom, barHeight: br.height,
      barMarginBottom: parseFloat(getComputedStyle(bar).marginBottom) || 0,
      barVisible: bar.offsetHeight > 0,
    };
  }, date);
}

test('mode large : en-tête et barre de sélection collés sous la toolbar', async ({ page, request }) => {
  test.setTimeout(180_000);
  // Sort du mode panneau latéral (le défaut à cette largeur) : disposition
  // en bandeau persistée avant le chargement — la liste ne défile alors plus
  // en interne, tout défile dans le flux du panneau d'onglets.
  await page.addInitScript(() => {
    localStorage.setItem('mapTabsLayoutMode', 'rows');
    localStorage.setItem('mapTabsMapHeightPx', '340');
  });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openLongParcours(page, request);

  // Constat de structure : quel ancêtre défile ?
  const layout = await page.evaluate(() => {
    const stops = document.getElementById('parcoursStops');
    const panel = document.getElementById('tabsPanel');
    return {
      sidebar: document.getElementById('mapTabsContainer').classList.contains('layout-sidebar'),
      stopsInternal: /(auto|scroll)/.test(getComputedStyle(stops).overflowY)
        && stops.scrollHeight > stops.clientHeight + 10,
      panelCanScroll: panel.scrollHeight > panel.clientHeight + 10,
    };
  });
  expect(layout.sidebar).toBe(false);
  expect(layout.stopsInternal).toBe(false);
  expect(layout.panelCanScroll).toBe(true);

  // La hauteur de la toolbar est mesurée et publiée (non nulle : elle est
  // visible en mode large) — le correctif repose sur cette variable.
  await expect.poll(async () => page.evaluate(
    () => getComputedStyle(document.getElementById('parcoursAreaStops')).getPropertyValue('--parcours-toolbar-h').trim()))
    .toMatch(/^([1-9]\d*)(\.\d+)?px$/);

  // SANS sélection : en défilant, l'en-tête colle avec son haut exactement
  // au bas de la toolbar — visible sous elle. Sans le correctif il collerait
  // au haut du scrollport, masqué derrière la toolbar (z-index 1020).
  await scrollRowToOffset(page, DAY3, 6, 160);
  const stuck = await headerMeasure(page, DAY3);
  expect(stuck).not.toBeNull();
  expect(stuck.scrollerId).toBe('tabsPanel');
  const sans = await chainMeasure(page, DAY3);
  expect(sans).not.toBeNull();
  expect(sans.barVisible).toBe(false);
  expect(Math.abs(sans.headerTop - sans.toolbarBottom)).toBeLessThanOrEqual(2);

  // AVEC sélection (Ctrl+clic sur deux lignes) : la barre d'actions groupées
  // apparaît — sa hauteur rejoint le décalage via --parcours-bulk-h.
  const text = (key) => page.locator(`.parcours-stop[data-stop-key="${key}"] .parcours-stop-text`);
  await text(code(0)).click({ modifiers: ['Control'] });
  await text(code(1)).click({ modifiers: ['Control'] });
  await expect(page.locator('#parcoursStopsBulk')).toBeVisible();
  await expect.poll(async () => page.evaluate(
    () => getComputedStyle(document.getElementById('parcoursAreaStops')).getPropertyValue('--parcours-bulk-h').trim()))
    .toMatch(/^([1-9]\d*)(\.\d+)?px$/);

  // En défilant dans la journée d'index 3 : la barre colle avec son haut au
  // bas de la toolbar, et l'en-tête colle sous la barre — chaîne ordonnée
  // toolbar < barre < en-tête, la marge de la barre comptant dans
  // --parcours-bulk-h (l'en-tête est au bas de la barre + cette marge).
  await scrollRowToOffset(page, DAY3, 6, 200);
  const avec = await chainMeasure(page, DAY3);
  expect(avec).not.toBeNull();
  expect(avec.barVisible).toBe(true);
  expect(Math.abs(avec.barTop - avec.toolbarBottom)).toBeLessThanOrEqual(2);
  expect(avec.barBottom).toBeLessThanOrEqual(avec.headerTop + 2);
  expect(Math.abs(avec.headerTop - avec.barBottom - avec.barMarginBottom)).toBeLessThanOrEqual(3);
});
