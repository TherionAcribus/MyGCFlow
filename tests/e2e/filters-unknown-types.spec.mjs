// Types de cache inconnus de la liste statique (Project APE, Geocaching
// HQ…) — page principale : ajoutés en options décochées marquées
// data-evolution-extra par le peuplement piloté par les données (ui.js), sélection
// persistée dans filtersSelection.type (liste des valeurs cochées,
// filterVersion 2 — vide = neutre, tous les types passent). Non-régression
// du bug d'origine : ces caches étaient comptées au total du compteur mais
// jamais affichables, le filtrage exigeant le type coché.
// GPX généré en mémoire, même gabarit que filters-inclusive.spec.mjs.
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
import { importGpx as importGpxFile } from './gpx-import.mjs';

const GPX_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.0" creator="Groundspeak Pocket Query"
     xmlns="http://www.topografix.com/GPX/1/0"
     xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">
  <name>My Finds Pocket Query - MyGCFlow E2E</name>
  <desc>Groundspeak deterministic browser test fixture</desc>
  <author>Groundspeak</author>`;

const gpxWpt = (code, name, day, type) => `<wpt lat="48.86${day}" lon="2.36${day}"><time>2026-01-0${day}T00:00:00Z</time><name>${code}</name><urlname>${name}</urlname><groundspeak:cache><groundspeak:name>${name}</groundspeak:name><groundspeak:owner>Alice Poseuse</groundspeak:owner><groundspeak:placed_by>Alice Poseuse</groundspeak:placed_by><groundspeak:type>${type}</groundspeak:type><groundspeak:container>Micro</groundspeak:container><groundspeak:difficulty>1.5</groundspeak:difficulty><groundspeak:terrain>1.5</groundspeak:terrain><groundspeak:country>France</groundspeak:country><groundspeak:state>Île-de-France</groundspeak:state><groundspeak:logs><groundspeak:log><groundspeak:date>2026-01-0${day}T10:00:00Z</groundspeak:date><groundspeak:type>Found it</groundspeak:type></groundspeak:log></groundspeak:logs></groundspeak:cache></wpt>`;

// 3 types statiques + 2 types absents de la liste figée des 17 options.
const FIXTURE_GPX = GPX_HEAD + [
  gpxWpt('GCAA01', 'Traditionnelle un', 1, 'Traditional Cache'),
  gpxWpt('GCBB02', 'Traditionnelle deux', 2, 'Traditional Cache'),
  gpxWpt('GCCC03', 'Traditionnelle trois', 3, 'Traditional Cache'),
  gpxWpt('GCDD04', 'La APE', 4, 'Project APE Cache'),
  gpxWpt('GCEE05', 'Le QG', 5, 'Geocaching HQ'),
].join('') + '</gpx>';

const FIXTURE_TRADITIONAL_ONLY_GPX = GPX_HEAD + [
  gpxWpt('GCAA01', 'Traditionnelle un', 1, 'Traditional Cache'),
  gpxWpt('GCBB02', 'Traditionnelle deux', 2, 'Traditional Cache'),
  gpxWpt('GCCC03', 'Traditionnelle trois', 3, 'Traditional Cache'),
].join('') + '</gpx>';

async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function clearDb(request) {
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();
}

// Ouvre le menu Tom Select d'un select puis clique une option par sa valeur
// (même méthode que filters-inclusive.spec.mjs).
async function pickOption(page, selectId, value) {
  await page.locator(`#${selectId}`).evaluate(el => el.tomselect.open());
  await page.locator(`.filter-field:has(#${selectId}) .ts-dropdown .option[data-value="${value}"]`).click();
}

// État DOM des options extra du select Type : { valeur: cochée }.
const extraTypeOptions = (page) => page.locator('#selectType')
  .evaluate(el => Object.fromEntries(
    Array.from(el.querySelectorAll('option[data-evolution-extra]'))
      .map(o => [o.value, o.selected])));

test('types inconnus de la liste statique : ajoutés décochés, sélection persistée au rechargement', async ({ page, request }) => {
  test.setTimeout(180_000);
  await clearDb(request);
  await openReadyApp(page);
  await importGpxFile(page, {
    name: 'my-finds-unknown-types.gpx', mimeType: 'application/gpx+xml',
    buffer: Buffer.from(FIXTURE_GPX, 'utf-8'),
  });

  // LE test de non-régression : avant le correctif, les deux caches de
  // types inconnus restaient invisibles (« 3 / 5 ») sans filtre à décocher.
  // Sélection vide = neutre : tout passe, y compris les types inconnus.
  await expect(page.locator('#filtersCounter')).toContainText('5 / 5', { timeout: 45_000 });
  await openDataSubTab(page, 'filters');

  // Les deux types inconnus sont des options extra, décochées.
  const extras = await extraTypeOptions(page);
  expect(extras).toEqual({ 'Project APE Cache': false, 'Geocaching HQ': false });
  // Le type canonique présent garde la première place ; les inconnus suivent
  // dans leur ordre de première rencontre dans les données (pas alphabétique).
  expect(await page.locator('#selectType').evaluate(el =>
    Array.from(el.options).filter(o => !o.disabled && o.value).map(o => o.value)))
    .toEqual(['Traditional Cache', 'Project APE Cache', 'Geocaching HQ']);

  // Le menu Tom Select affiche le compteur « (1) » sur l'option Project APE.
  await page.locator('#selectType').evaluate(el => el.tomselect.open());
  const dropdown = page.locator('.filter-field:has(#selectType) .ts-dropdown');
  await expect(dropdown.locator('.option[data-value="Project APE Cache"]')).toContainText('Project APE Cache (1)');

  // Cocher « Project APE Cache » seul : seule sa cache reste.
  await pickOption(page, 'selectType', 'Project APE Cache');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 5', { timeout: 15_000 });

  // La persistance est debouncée : attendre la clé avant de recharger.
  await expect.poll(async () => {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection') || '{}'));
    return saved.type;
  }, { timeout: 15_000 }).toEqual(['Project APE Cache']);

  // Rechargement (la base du runtime est persistante, pas de réimport) :
  // la sélection survit — le compteur reste à 1 et l'option extra existe,
  // cochée : le type dynamique est restauré malgré son ajout tardif.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await expect(page.locator('#filtersCounter')).toContainText('1 / 5', { timeout: 45_000 });
  expect(await extraTypeOptions(page)).toEqual({ 'Project APE Cache': true, 'Geocaching HQ': false });

  // Un second rechargement garde la sélection (option recréée à chaque
  // peuplement des types dynamiques).
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await expect(page.locator('#filtersCounter')).toContainText('1 / 5', { timeout: 45_000 });
  expect(await extraTypeOptions(page)).toEqual({ 'Project APE Cache': true, 'Geocaching HQ': false });

  // Réimport sans les types exotiques : l'inventaire est reconstruit — les
  // options absentes disparaissent et la sélection exotique est assainie à
  // neutre au lieu de rester un filtre invisible.
  await importGpxFile(page, {
    name: 'my-finds-traditional-only.gpx', mimeType: 'application/gpx+xml',
    buffer: Buffer.from(FIXTURE_TRADITIONAL_ONLY_GPX, 'utf-8'),
  });
  await expect(page.locator('#filtersCounter')).toContainText('3 / 3', { timeout: 45_000 });
  expect(await page.locator('#selectType').evaluate(el =>
    Array.from(el.options).filter(o => !o.disabled && o.value).map(o => o.value)))
    .toEqual(['Traditional Cache']);
  await expect.poll(async () => {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection') || '{}'));
    return saved.type || [];
  }, { timeout: 15_000 }).toEqual([]);
});
