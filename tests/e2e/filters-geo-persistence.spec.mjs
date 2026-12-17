// Persistance du filtre Pays / Région (#selectCountry / #selectState,
// panneau Filtres de l'onglet Données) : la sélection est enregistrée dans
// localStorage « filtersSelection » (clés countries / states) et doit
// survivre au rechargement — populateCountryStateSelects, qui recrée les
// options toutes cochées, restaure la sélection persistée en fin de
// peuplement (snapshot de la sélection en cours pour un repeuplement après
// import, repli sur filtersSelection sinon).
// Le GPX est généré en mémoire : la fixture my-finds.gpx ne porte qu'un
// pays (France) et qu'une région (Île-de-France) — il en faut deux de
// chaque pour tester une dé-selection.
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
// Alias : ce fichier a déjà sa propre fonction importGpx (GPX généré).
import { importGpx as importGpxFile } from './gpx-import.mjs';

const GPX_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.0" creator="Groundspeak Pocket Query"
     xmlns="http://www.topografix.com/GPX/1/0"
     xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">
  <name>My Finds Pocket Query - MyGCFlow E2E</name>
  <desc>Groundspeak deterministic browser test fixture</desc>
  <author>Groundspeak</author>`;

const gpxWpt = (code, name, day, country, state) => `<wpt lat="48.86${day}" lon="2.36${day}"><time>2025-01-0${day}T00:00:00Z</time><name>${code}</name><urlname>${name}</urlname><groundspeak:cache><groundspeak:name>${name}</groundspeak:name><groundspeak:type>Traditional Cache</groundspeak:type><groundspeak:container>Micro</groundspeak:container><groundspeak:difficulty>1.5</groundspeak:difficulty><groundspeak:terrain>1.5</groundspeak:terrain><groundspeak:country>${country}</groundspeak:country><groundspeak:state>${state}</groundspeak:state><groundspeak:logs><groundspeak:log><groundspeak:date>2026-01-0${day}T10:00:00Z</groundspeak:date><groundspeak:type>Found it</groundspeak:type></groundspeak:log></groundspeak:logs></groundspeak:cache></wpt>`;

// Deux pays × deux régions : décocher un pays retire ses deux caches,
// décocher une région n'en retire qu'une.
const FIXTURE_GPX = GPX_HEAD + [
  gpxWpt('GCFR01', 'Paris centre', 1, 'France', 'Île-de-France'),
  gpxWpt('GCFR02', 'Phare breton', 2, 'France', 'Bretagne'),
  gpxWpt('GCBE03', 'Beffroi wallon', 3, 'Belgique', 'Wallonie'),
  gpxWpt('GCBE04', 'Canal flamand', 4, 'Belgique', 'Flandre'),
].join('') + '</gpx>';

// Fixture du test de mémoire des régions : Bretagne compte DEUX caches pour
// des compteurs lisibles — total 4 : Île-de-France 1, Bretagne 2, Wallonie 1.
// Compteurs attendus : tout coché « 4 / 4 » ; Bretagne décochée « 2 / 4 » ;
// un seul pays retenu (Bretagne décochée) « 1 / 4 ».
const FIXTURE_STATES_GPX = GPX_HEAD + [
  gpxWpt('GCSF01', 'Cache francilienne', 1, 'France', 'Île-de-France'),
  gpxWpt('GCSF02', 'Phare du Finistère', 2, 'France', 'Bretagne'),
  gpxWpt('GCSF03', 'Chapelle bretonne', 3, 'France', 'Bretagne'),
  gpxWpt('GCSB04', 'Beffroi wallon', 4, 'Belgique', 'Wallonie'),
].join('') + '</gpx>';

async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function importGpx(page, gpx = FIXTURE_GPX, expectedCounter = '4 / 4') {
  await importGpxFile(page, {
    name: 'my-finds-geo.gpx', mimeType: 'application/gpx+xml',
    buffer: Buffer.from(gpx, 'utf-8'),
  });
  await expect(page.locator('#filtersCounter')).toContainText(expectedCounter, { timeout: 45_000 });
}

async function clearDb(request) {
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();
}

// Ouvre le menu Tom Select d'un select puis clique une option par sa valeur
// (case à cocher du plugin checkbox_options — bascule la sélection).
async function toggleOption(page, selectId, value) {
  await page.locator(`#${selectId}`).evaluate(el => el.tomselect.open());
  await page.locator(`.filter-field:has(#${selectId}) .ts-dropdown .option[data-value="${value}"]`).click();
}

// Options réelles (hors placeholder) d'un select — valeurs dans l'ordre du DOM.
const realOptionValues = (page, selectId) => page
  .locator(`#${selectId} option:not([disabled]):not([value=""])`)
  .evaluateAll(opts => opts.map(o => o.value));

const optionSelected = (page, selectId, value) => page
  .locator(`#${selectId} option[value="${value}"]`).evaluate(o => o.selected);

const savedFilters = page => page.evaluate(
  () => JSON.parse(localStorage.getItem('filtersSelection') || '{}'));

// Attend que les selects Pays/Région soient peuplés (le peuplement est
// asynchrone : /api/country_state après le chargement des données).
async function waitGeoFiltersPopulated(page, minOptions = 2) {
  await page.waitForFunction(
    n => document.querySelectorAll('#selectCountry option:not([disabled])').length >= n,
    minOptions);
}


test('filtre Pays : la dé-selection survit au rechargement et refiltre', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importGpx(page);
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page);

  // Décocher « Belgique » : il ne reste que les deux caches françaises.
  await toggleOption(page, 'selectCountry', 'Belgique');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  // La liste des régions est reconstruite sur les pays retenus.
  expect((await realOptionValues(page, 'selectState')).sort())
    .toEqual(['Bretagne', 'Île-de-France']);

  // La persistance est debouncée (~200 ms) : attendre l'écriture.
  await expect.poll(async () => (await savedFilters(page)).countries, { timeout: 15_000 })
    .toEqual(['France']);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await waitGeoFiltersPopulated(page);

  // Le pays reste décoché et le compteur refiltré (pas « 4 / 4 »).
  expect(await optionSelected(page, 'selectCountry', 'Belgique')).toBe(false);
  expect(await optionSelected(page, 'selectCountry', 'France')).toBe(true);
  expect((await realOptionValues(page, 'selectState')).sort())
    .toEqual(['Bretagne', 'Île-de-France']);
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });

  // Un changement de pays APRÈS le rechargement fonctionne toujours : le
  // listener reconstruit les régions (Wallonie et Flandre reviennent).
  await openDataSubTab(page, 'filters');
  await toggleOption(page, 'selectCountry', 'Belgique');
  expect((await realOptionValues(page, 'selectState')).sort())
    .toEqual(['Bretagne', 'Flandre', 'Wallonie', 'Île-de-France']);
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });
});


test('filtre Région : la dé-selection survit au rechargement et refiltre', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importGpx(page);
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page);

  // Décocher « Bretagne » : trois caches restent dans la sélection.
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('3 / 4', { timeout: 15_000 });
  await expect.poll(async () => ((await savedFilters(page)).states || []).slice().sort(), { timeout: 15_000 })
    .toEqual(['Flandre', 'Wallonie', 'Île-de-France']);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await waitGeoFiltersPopulated(page);

  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(false);
  expect(await optionSelected(page, 'selectState', 'Île-de-France')).toBe(true);
  await expect(page.locator('#filtersCounter')).toContainText('3 / 4', { timeout: 15_000 });

  // Re-cocher la région après rechargement : filtrage et résumé suivent.
  await openDataSubTab(page, 'filters');
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });
});


test('pays persisté absent des données : pas d’option fantôme cochée', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importGpx(page);
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page);

  // La réapplication différée des filtres après import déclenche une
  // écriture debouncée de filtersSelection quelques centaines de ms après
  // le compteur : sans cette attente, elle peut écraser la sélection
  // simulée ci-dessous entre l'evaluate et le rechargement (la fenêtre est
  // étroite mais réelle — échec intermittent observé). Une fois la première
  // écriture passée et la file du debounce vide, plus aucun événement
  // spontané ne réécrit localStorage.
  await expect.poll(async () => page.evaluate(() => localStorage.getItem('filtersSelection') !== null), { timeout: 15_000 })
    .toBe(true);
  await page.waitForTimeout(500);

  // Simule un réimport sans ce pays : la sélection persistée mentionne un
  // pays qui n'existe plus dans l'arbre — l'option doit disparaître avec
  // lui (assainissement de setSelectValues), les vraies valeurs restent.
  await page.evaluate(() => {
    localStorage.setItem('filtersSelection', JSON.stringify({
      countries: ['France', 'Narnia'],
      states: ['Île-de-France', 'Bretagne', 'Comté de Narnia'],
    }));
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await waitGeoFiltersPopulated(page);

  // « France » restaurée, « Belgique » décochée, « Narnia » nulle part.
  expect(await optionSelected(page, 'selectCountry', 'France')).toBe(true);
  expect(await optionSelected(page, 'selectCountry', 'Belgique')).toBe(false);
  await expect(page.locator('#selectCountry option[value="Narnia"]')).toHaveCount(0);
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });

  // La prochaine écriture debouncée assainit la persistance : le fantôme
  // ne survit pas non plus dans filtersSelection.
  await expect.poll(async () => (await savedFilters(page)).countries, { timeout: 15_000 })
    .toEqual(['France']);
  await expect.poll(async () => ((await savedFilters(page)).states || []).slice().sort(), { timeout: 15_000 })
    .toEqual(['Bretagne', 'Île-de-France']);
});


// Mémoire de session des régions décochées (excludedStatesMemory, ui.js) :
// le listener 'change' de #selectCountry reconstruit les options de
// #selectState — sans la mémoire, une sous-sélection de régions était
// perdue (tout revenait coché) à chaque ajout/retrait de pays. La mémoire
// est synchronisée depuis les options réelles avant chaque reconstruction,
// vidée par « Réinitialiser tous les filtres », et non persistée : au
// rechargement, seules les exclusions visibles (states_excluded) survivent.
test('la sous-sélection de régions survit aux changements de pays', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importGpx(page, FIXTURE_STATES_GPX);
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page);

  // Décocher « Bretagne » : les deux caches bretonnes sortent du compteur.
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });

  // Décocher puis re-cocher la Belgique : la reconstruction des régions ne
  // doit pas recocher « Bretagne » (avant le correctif, elle revenait
  // cochée) ; « Wallonie », jamais exclue individuellement, revient cochée.
  await toggleOption(page, 'selectCountry', 'Belgique');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 4', { timeout: 15_000 });
  await toggleOption(page, 'selectCountry', 'Belgique');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(false);
  expect(await optionSelected(page, 'selectState', 'Wallonie')).toBe(true);

  // Décocher la France entière : les régions françaises disparaissent du
  // select. La re-cocher : « Bretagne » revient DÉCOCHÉE (mémoire de
  // session), « Île-de-France » cochée — compteur conforme.
  await toggleOption(page, 'selectCountry', 'France');
  expect(await realOptionValues(page, 'selectState')).toEqual(['Wallonie']);
  await expect(page.locator('#filtersCounter')).toContainText('1 / 4', { timeout: 15_000 });
  await toggleOption(page, 'selectCountry', 'France');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(false);
  expect(await optionSelected(page, 'selectState', 'Île-de-France')).toBe(true);

  // « Réinitialiser tous les filtres » : tout est recoché, Bretagne
  // comprise, et la mémoire est vidée — un changement de pays ensuite ne
  // doit ressortir aucune exclusion fantôme.
  await page.locator('#btnResetAllFilters').click();
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(true);
  await toggleOption(page, 'selectCountry', 'Belgique');
  await toggleOption(page, 'selectCountry', 'Belgique');
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(true);
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });

  // Garde-fou du piège d'ordonnancement : une région décochée juste avant
  // le reset ne doit pas être réinjectée dans la mémoire fraîchement vidée
  // (la synchro du rebuild relit les options du DOM — le reset recoche
  // donc les régions AVANT de déclencher le 'change' pays).
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  await page.locator('#btnResetAllFilters').click();
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(true);
  await toggleOption(page, 'selectCountry', 'Belgique');
  await toggleOption(page, 'selectCountry', 'Belgique');
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(true);

  // Exclusion visible au rechargement (Bretagne décochée, pays tous cochés) :
  // persistée dans states_excluded, elle survit — cohérent avec la mémoire
  // de session, qui repart vide sans contredire la restauration.
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  await expect.poll(async () => (await savedFilters(page)).states_excluded, { timeout: 15_000 })
    .toEqual(['Bretagne']);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await waitGeoFiltersPopulated(page);
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(false);
  expect(await optionSelected(page, 'selectState', 'Île-de-France')).toBe(true);
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
});
