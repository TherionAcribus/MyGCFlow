// Préréglages nommés de filtres (panneau Filtres de l'onglet Données) :
// localStorage « filterPresets » = { nom: sélection }, même forme que
// « filtersSelection » sans la clé « sources » (les sources affichées sont
// une préférence d'affichage globale, pas un filtre). Le nom est demandé par
// window.prompt ; l'application rejoue le chemin de la restauration au
// démarrage (restoreSelectedValues + refreshAttributeOwnerFilters).
import { expect, test } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
import { importGpx } from './gpx-import.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds.gpx');

const GPX_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.0" creator="Groundspeak Pocket Query"
     xmlns="http://www.topografix.com/GPX/1/0"
     xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">
  <name>My Finds Pocket Query - MyGCFlow E2E</name>
  <desc>Groundspeak deterministic browser test fixture</desc>
  <author>Groundspeak</author>`;

// GPX en mémoire pour le scénario « option apparue après le préréglage » :
// pays/région/type paramétrés. Le type Project APE est hors de la liste
// statique du filtre Type (option data-evolution-extra).
const gpxGeoWpt = (code, name, idx, country, state, type = 'Traditional Cache') => `<wpt lat="48.86${idx}" lon="2.36${idx}"><time>2025-01-0${idx}T00:00:00Z</time><name>${code}</name><urlname>${name}</urlname><groundspeak:cache><groundspeak:name>${name}</groundspeak:name><groundspeak:type>${type}</groundspeak:type><groundspeak:container>Micro</groundspeak:container><groundspeak:difficulty>1.5</groundspeak:difficulty><groundspeak:terrain>1.5</groundspeak:terrain><groundspeak:country>${country}</groundspeak:country><groundspeak:state>${state}</groundspeak:state><groundspeak:logs><groundspeak:log><groundspeak:date>2026-01-0${idx}T10:00:00Z</groundspeak:date><groundspeak:type>Found it</groundspeak:type></groundspeak:log></groundspeak:logs></groundspeak:cache></wpt>`;

const GEO_WPTS_A = [
  gpxGeoWpt('GCPA01', 'Paris centre', 1, 'France', 'Île-de-France'),
  gpxGeoWpt('GCPA02', 'Bois de Vincennes', 2, 'France', 'Île-de-France'),
  gpxGeoWpt('GCPA03', 'Beffroi wallon', 3, 'Belgique', 'Wallonie'),
];
const GEO_WPT_B = gpxGeoWpt('GCPA04', 'APE de Bavière', 4, 'Allemagne', 'Bavière', 'Project APE Cache');
const GEO_FIXTURE_A = GPX_HEAD + GEO_WPTS_A.join('') + '</gpx>';
const GEO_FIXTURE_B = GPX_HEAD + [...GEO_WPTS_A, GEO_WPT_B].join('') + '</gpx>';

// Les prédicats de waitForFunction doivent rester SYNCHRONES : une fonction
// async retourne une Promise, que Playwright interprète comme une valeur
// truthy — le wait résoudrait immédiatement, sans attendre la condition.
async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function importFixture(page) {
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
}

async function importGpxMemory(page, gpx, name, counter) {
  await importGpx(page, {
    name, mimeType: 'application/gpx+xml',
    buffer: Buffer.from(gpx, 'utf-8'),
  });
  await expect(page.locator('#filtersCounter')).toContainText(counter, { timeout: 45_000 });
}

async function clearDb(request) {
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();
}

// Ouvre le menu Tom Select d'un select puis clique une option par sa valeur
// (case à cocher du plugin checkbox_options — bascule la sélection).
async function pickOption(page, selectId, value) {
  await page.locator(`#${selectId}`).evaluate(el => el.tomselect.open());
  await page.locator(`.filter-field:has(#${selectId}) .ts-dropdown .option[data-value="${value}"]`).click();
}

// Attend que les selects Pays/Région soient peuplés (peuplement asynchrone).
async function waitGeoFiltersPopulated(page, minOptions = 2) {
  await page.waitForFunction(
    n => document.querySelectorAll('#selectCountry option:not([disabled])').length >= n,
    minOptions);
}

const optionSelected = (page, selectId, value) => page
  .locator(`#${selectId} option[value="${value}"]`).evaluate(o => o.selected);

// Coche « Traditional Cache » et « Multi-cache » dans le filtre Type →
// 5 découvertes sur 6 (les listes démarrent décochées : on choisit les
// valeurs à GARDER).
async function pickTraditionalAndMulti(page) {
  await pickOption(page, 'selectType', 'Traditional Cache');
  await pickOption(page, 'selectType', 'Multi-cache');
  await expect(page.locator('#filtersCounter')).toContainText('5 / 6', { timeout: 15_000 });
}

// Enregistre un préréglage : le nom passe par window.prompt, géré via
// l'événement « dialog » (accept = saisie du nom).
async function savePreset(page, name) {
  page.once('dialog', dialog => dialog.accept(name));
  await page.locator('#btnSaveFilterPreset').click();
  await expect(page.locator('#filterPresetSelect')).toHaveValue(name);
}

const readPresets = page => page.evaluate(() => JSON.parse(localStorage.getItem('filterPresets') || '{}'));


test('préréglages : enregistrer, appliquer après reset ; le select n\'est pas un filtre', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  // Repos : rien à appliquer ni à supprimer, seul « Enregistrer… » est actif.
  const presetSelect = page.locator('#filterPresetSelect');
  await expect(presetSelect).toContainText('Aucun préréglage enregistré');
  await expect(page.locator('#btnApplyFilterPreset')).toBeDisabled();
  await expect(page.locator('#btnDeleteFilterPreset')).toBeDisabled();
  await expect(page.locator('#btnSaveFilterPreset')).toBeEnabled();

  await pickTraditionalAndMulti(page);
  await savePreset(page, 'Hors events');

  // Le préréglage est stocké sans la clé « sources » (préférence globale).
  const presets = await readPresets(page);
  expect(Object.keys(presets)).toEqual(['Hors events']);
  expect(presets['Hors events'].type).not.toContain('Event Cache');
  expect('sources' in presets['Hors events']).toBe(false);

  // Le select de préréglage n'est pas un filtre : pas de classe
  // filter-select, et le reset ne le touche pas.
  await expect(presetSelect).not.toHaveClass(/filter-select/);

  await page.locator('#btnResetAllFilters').click();
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
  await expect(presetSelect).toHaveValue('Hors events');

  // Choisir un nom ne fait rien seul : l'application est explicite.
  await presetSelect.selectOption('');
  await expect(page.locator('#btnApplyFilterPreset')).toBeDisabled();
  await presetSelect.selectOption('Hors events');

  await page.locator('#btnApplyFilterPreset').click();
  await expect(page.locator('#filtersCounter')).toContainText('5 / 6', { timeout: 15_000 });
});


test('préréglages : la recherche texte fait partie de la sélection enregistrée', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  const search = page.locator('#inputFilterSearch');
  await search.fill('multi');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 6', { timeout: 15_000 });

  await savePreset(page, 'Recherche multi');

  await page.locator('#btnResetAllFilters').click();
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
  await expect(search).toHaveValue('');

  await page.locator('#btnApplyFilterPreset').click();
  await expect(page.locator('#filtersCounter')).toContainText('2 / 6', { timeout: 15_000 });
  await expect(search).toHaveValue('multi');
});


test('préréglages : suppression avec confirmation', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  await pickTraditionalAndMulti(page);
  await savePreset(page, 'À supprimer');

  await page.locator('#btnDeleteFilterPreset').click();
  const modal = page.locator('.gcm-confirm-modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('À supprimer');
  await modal.locator('[data-gcm-role="confirm"]').click();
  await expect(modal).toBeHidden();

  // Le select retombe sur le placeholder, les actions se désactivent.
  await expect(page.locator('#filterPresetSelect')).toHaveValue('');
  await expect(page.locator('#filterPresetSelect')).toContainText('Aucun préréglage enregistré');
  await expect(page.locator('#btnApplyFilterPreset')).toBeDisabled();
  await expect(page.locator('#btnDeleteFilterPreset')).toBeDisabled();
  expect(await readPresets(page)).toEqual({});
});


test('préréglages : le préréglage survit au rechargement sans s\'appliquer seul', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  await pickTraditionalAndMulti(page);
  await savePreset(page, 'Hors events');

  // Revenir au neutre (sélection vide = aucune restriction) puis attendre
  // sa persistance (debounce ~200 ms) : le rechargement ne doit pas
  // rejouer le préréglage.
  await page.locator('#btnResetAllFilters').click();
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
  await expect.poll(async () => {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection') || '{}'));
    return saved.type || [];
  }, { timeout: 15_000 }).toEqual([]);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });

  // Le préréglage est toujours proposé mais non appliqué (placeholder).
  await expect(page.locator('#filterPresetSelect')).toHaveValue('');
  await expect(page.locator('#filterPresetSelect option[value="Hors events"]')).toHaveCount(1);

  await page.locator('#filterPresetSelect').selectOption('Hors events');
  await page.locator('#btnApplyFilterPreset').click();
  await expect(page.locator('#filtersCounter')).toContainText('5 / 6', { timeout: 15_000 });
});




test('préréglage legacy : une sélection partielle couvrant l’inventaire reste explicite', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);

  // La fixture ne contient que ces trois types, mais ce n'est PAS l'ancien
  // état neutre : l'utilisateur avait décoché les autres types canoniques.
  // La conversion ne doit donc pas devenir « vide = neutre » simplement
  // parce que la sélection couvre tout l'inventaire courant.
  await page.evaluate(() => {
    localStorage.setItem('filterPresets', JSON.stringify({
      TroisTypes: { type: ['Traditional Cache', 'Multi-cache', 'Event Cache'] },
    }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await openDataSubTab(page, 'filters');

  await page.locator('#filterPresetSelect').selectOption('TroisTypes');
  await page.locator('#btnApplyFilterPreset').click();
  for (const value of ['Traditional Cache', 'Multi-cache', 'Event Cache']) {
    expect(await optionSelected(page, 'selectType', value)).toBe(true);
  }
  expect(await page.evaluate(() => document.getElementById('selectType').selectedOptions.length)).toBe(3);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
});


test('préréglages : un pays ou type apparu depuis leur création reste visible', async ({ page, request }) => {
  test.setTimeout(180_000);
  await clearDb(request);
  await openReadyApp(page);
  await importGpxMemory(page, GEO_FIXTURE_A, 'my-finds-preset-geo-a.gpx', '3 / 3');
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page, 2);

  // Préréglage v2 EXPLICITE enregistré par l'interface — « France » seule —
  // avant l'extension des données : il doit rester France-only même quand
  // l'offre s'est agrandie (appliqué plus bas, après l'import B).
  await pickOption(page, 'selectCountry', 'France');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 3', { timeout: 15_000 });
  await savePreset(page, 'France seule');
  await page.locator('#btnResetAllFilters').click();
  await expect(page.locator('#filtersCounter')).toContainText('3 / 3', { timeout: 15_000 });

  // Préréglage au format LEGACY (avant filterVersion 2) : les exclusions
  // explicites — Belgique (pays) et events (type) — doivent rester
  // honorées à l'application, et les options apparues depuis cochées.
  await page.evaluate(() => {
    const presets = JSON.parse(localStorage.getItem('filterPresets') || '{}');
    presets['Geo'] = {
      countries_excluded: ['Belgique'],
      states_excluded: [],
      type_excluded: ['Event Cache'],
    };
    localStorage.setItem('filterPresets', JSON.stringify(presets));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await openDataSubTab(page, 'filters');
  await expect(page.locator('#filterPresetSelect option[value="Geo"]')).toHaveCount(1);

  // Réimport enrichi : l'Allemagne et son type Project APE (inconnu de la
  // liste statique) sont proposés décochés — la sélection vide reste
  // neutre et les inclut dans le résultat.
  await importGpxMemory(page, GEO_FIXTURE_B, 'my-finds-preset-geo-b.gpx', '4 / 4');
  await waitGeoFiltersPopulated(page, 3);
  expect(await optionSelected(page, 'selectCountry', 'Allemagne')).toBe(false);
  expect(await optionSelected(page, 'selectType', 'Project APE Cache')).toBe(false);

  // Restauration par exclusions : la Belgique et les events sont décochés,
  // mais l'option apparue depuis (Allemagne, porteuse du type Project APE)
  // est cochée — les exclusions legacy s'appliquent sur l'offre courante.
  await page.locator('#filterPresetSelect').selectOption('Geo');
  await page.locator('#btnApplyFilterPreset').click();
  await expect(page.locator('#filtersCounter')).toContainText('3 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectCountry', 'France')).toBe(true);
  expect(await optionSelected(page, 'selectCountry', 'Belgique')).toBe(false);
  expect(await optionSelected(page, 'selectCountry', 'Allemagne')).toBe(true);
  // Régions : `states_excluded: []` legacy = aucune restriction → sélection
  // vide (neutre), la Bavière n'est donc pas cochée.
  expect(await optionSelected(page, 'selectState', 'Bavière')).toBe(false);
  // Event Cache, écarté par le préréglage legacy, n'est pas dans
  // l'inventaire de la fixture : son exclusion n'a pas d'option visible.
  await expect(page.locator('#selectType option[value="Event Cache"]')).toHaveCount(0);
  expect(await optionSelected(page, 'selectType', 'Project APE Cache')).toBe(true);

  // Le résultat est stable au rechargement (même sélection persistée,
  // réenregistrée en liste de cochés v2).
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await waitGeoFiltersPopulated(page, 3);
  await expect(page.locator('#filtersCounter')).toContainText('3 / 4', { timeout: 45_000 });
  expect(await optionSelected(page, 'selectCountry', 'Belgique')).toBe(false);
  expect(await optionSelected(page, 'selectCountry', 'Allemagne')).toBe(true);
  expect(await optionSelected(page, 'selectType', 'Project APE Cache')).toBe(true);

  // Le préréglage v2 « France seule », enregistré avant l'extension :
  // appliqué maintenant, il reste France-only — l'Allemagne, apparue
  // depuis, n'est JAMAIS cochée par une sélection explicite.
  await openDataSubTab(page, 'filters');
  await page.locator('#filterPresetSelect').selectOption('France seule');
  await page.locator('#btnApplyFilterPreset').click();
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectCountry', 'France')).toBe(true);
  expect(await optionSelected(page, 'selectCountry', 'Belgique')).toBe(false);
  expect(await optionSelected(page, 'selectCountry', 'Allemagne')).toBe(false);
  await expect.poll(async () => {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection') || '{}'));
    return { version: saved.filterVersion, countries: saved.countries };
  }, { timeout: 15_000 }).toEqual({ version: 2, countries: ['France'] });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await waitGeoFiltersPopulated(page, 3);
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 45_000 });
  expect(await optionSelected(page, 'selectCountry', 'France')).toBe(true);
  expect(await optionSelected(page, 'selectCountry', 'Allemagne')).toBe(false);
});
