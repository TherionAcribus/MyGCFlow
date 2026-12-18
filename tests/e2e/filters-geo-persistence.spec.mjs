// Persistance du filtre Pays / Région (#selectCountry / #selectState,
// panneau Filtres de l'onglet Données) : la sélection est enregistrée dans
// localStorage « filtersSelection » (clés countries / states, listes des
// valeurs COCHÉES — filterVersion 2) et doit survivre au rechargement —
// populateCountryStateSelects, qui recrée les options toutes décochées,
// restaure la sélection persistée en fin de peuplement (snapshot de la
// sélection en cours pour un repeuplement après import, repli sur
// filtersSelection sinon). Sélection vide = neutre (aucune restriction).
// Le GPX est généré en mémoire : la fixture my-finds.gpx ne porte qu'un
// pays (France) et qu'une région (Île-de-France) — il en faut deux de
// chaque pour tester une sélection partielle.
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

// Deux pays × deux régions : cocher un pays ne garde que ses deux caches,
// cocher une région n'en garde qu'une.
const FIXTURE_GPX = GPX_HEAD + [
  gpxWpt('GCFR01', 'Paris centre', 1, 'France', 'Île-de-France'),
  gpxWpt('GCFR02', 'Phare breton', 2, 'France', 'Bretagne'),
  gpxWpt('GCBE03', 'Beffroi wallon', 3, 'Belgique', 'Wallonie'),
  gpxWpt('GCBE04', 'Canal flamand', 4, 'Belgique', 'Flandre'),
].join('') + '</gpx>';

// Fixture du test de mémoire des régions : Bretagne compte DEUX caches pour
// des compteurs lisibles — total 4 : Île-de-France 1, Bretagne 2, Wallonie 1.
// Compteurs attendus : neutre « 4 / 4 » ; Bretagne seule « 2 / 4 » ;
// Belgique seule « 1 / 4 » ; France + Bretagne « 2 / 4 ».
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

// Vide un filtre via son bouton « Retirer le filtre ».
async function clearField(page, selectId) {
  await page.locator(`.filter-field:has(#${selectId}) .filter-clear`).click();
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


test('filtre Pays : la sélection survit au rechargement et refiltre', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importGpx(page);
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page);

  // Cocher « France » : il ne reste que les deux caches françaises.
  await toggleOption(page, 'selectCountry', 'France');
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

  // Seul « France » reste coché et le compteur refiltré (pas « 4 / 4 »).
  expect(await optionSelected(page, 'selectCountry', 'France')).toBe(true);
  expect(await optionSelected(page, 'selectCountry', 'Belgique')).toBe(false);
  expect((await realOptionValues(page, 'selectState')).sort())
    .toEqual(['Bretagne', 'Île-de-France']);
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });

  // Sélection vide = neutre : décocher « France » rend les quatre caches
  // et repropose toutes les régions de l'arbre.
  await openDataSubTab(page, 'filters');
  await toggleOption(page, 'selectCountry', 'France');
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });
  expect((await realOptionValues(page, 'selectState')).sort())
    .toEqual(['Bretagne', 'Flandre', 'Wallonie', 'Île-de-France']);
});


test('filtre Région : la sélection survit au rechargement et refiltre', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importGpx(page);
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page);

  // Cocher « Bretagne » : une seule cache reste dans la sélection.
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 4', { timeout: 15_000 });
  await expect.poll(async () => (await savedFilters(page)).states, { timeout: 15_000 })
    .toEqual(['Bretagne']);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await waitGeoFiltersPopulated(page);

  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(true);
  expect(await optionSelected(page, 'selectState', 'Île-de-France')).toBe(false);
  await expect(page.locator('#filtersCounter')).toContainText('1 / 4', { timeout: 15_000 });

  // Tout décocher = neutre : filtrage et résumé suivent.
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
      filterVersion: 2,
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


// Mémoire de session des régions cochées (selectedStatesMemory, ui.js) :
// le listener 'change' de #selectCountry reconstruit les options de
// #selectState — sans la mémoire, une sous-sélection de régions était
// perdue à chaque ajout/retrait de pays. La mémoire est synchronisée depuis
// les options réelles avant chaque reconstruction, vidée par
// « Réinitialiser tous les filtres », et non persistée : au rechargement,
// seules les valeurs cochées (states) survivent.
test('la sous-sélection de régions survit aux changements de pays', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importGpx(page, FIXTURE_STATES_GPX);
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page);

  // Cocher « Bretagne » : les deux caches bretonnes restent au compteur.
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });

  // Cocher « Belgique » seule : la reconstruction des régions ne propose
  // plus que « Wallonie », sans région active — « Bretagne » reste en
  // mémoire mais hors de la liste.
  await toggleOption(page, 'selectCountry', 'Belgique');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 4', { timeout: 15_000 });
  expect(await realOptionValues(page, 'selectState')).toEqual(['Wallonie']);
  expect(await optionSelected(page, 'selectState', 'Wallonie')).toBe(false);

  // Effacer le pays (sélection vide = neutre) : toutes les régions
  // reviennent et « Bretagne » est restituée depuis la mémoire — les
  // régions décochées ne réapparaissent pas cochées.
  await clearField(page, 'selectCountry');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(true);
  expect(await optionSelected(page, 'selectState', 'Île-de-France')).toBe(false);
  expect(await optionSelected(page, 'selectState', 'Wallonie')).toBe(false);

  // Cocher « France » seule : « Bretagne » (mémoire) est recochée sur la
  // liste française, « Île-de-France » reste décochée.
  await toggleOption(page, 'selectCountry', 'France');
  expect((await realOptionValues(page, 'selectState')).sort())
    .toEqual(['Bretagne', 'Île-de-France']);
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(true);
  expect(await optionSelected(page, 'selectState', 'Île-de-France')).toBe(false);

  // Phase complémentaire — le bouton « Retirer le filtre » de la RÉGION
  // oublie aussi les choix masqués : « Belgique » seule (Bretagne de
  // nouveau hors liste), « Wallonie » cochée, puis région effacée. Vider
  // le pays ensuite rend tout — « Bretagne » ne revient pas.
  await toggleOption(page, 'selectCountry', 'Belgique');
  await toggleOption(page, 'selectCountry', 'France');
  expect(await realOptionValues(page, 'selectState')).toEqual(['Wallonie']);
  await toggleOption(page, 'selectState', 'Wallonie');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 4', { timeout: 15_000 });
  await clearField(page, 'selectState');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 4', { timeout: 15_000 });
  await clearField(page, 'selectCountry');
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(false);

  // « Réinitialiser tous les filtres » : tout est décoché et la mémoire
  // est vidée — un changement de pays ensuite ne doit ressortir aucune
  // sélection fantôme.
  await page.locator('#btnResetAllFilters').click();
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });
  await toggleOption(page, 'selectCountry', 'France');
  await toggleOption(page, 'selectCountry', 'France');
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(false);
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });

  // Garde-fou du piège d'ordonnancement : une région cochée juste avant le
  // reset ne doit pas survivre dans la mémoire fraîchement vidée (le reset
  // décoche les régions AVANT de déclencher le 'change' pays).
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  await page.locator('#btnResetAllFilters').click();
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(false);
  await toggleOption(page, 'selectCountry', 'France');
  await toggleOption(page, 'selectCountry', 'France');
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(false);

  // Sélection visible au rechargement : persistée dans states (liste des
  // cochés, filterVersion 2), elle survit — cohérent avec la mémoire de
  // session, qui repart vide sans contredire la restauration.
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
  await expect.poll(async () => (await savedFilters(page)).states, { timeout: 15_000 })
    .toEqual(['Bretagne']);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await waitGeoFiltersPopulated(page);
  expect(await optionSelected(page, 'selectState', 'Bretagne')).toBe(true);
  expect(await optionSelected(page, 'selectState', 'Île-de-France')).toBe(false);
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });
});


test('pays sélectionné disparu au reimport : l\'arbre assaini repart à neutre', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importGpx(page);
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page);

  // Belgique seule : les deux caches belges.
  await toggleOption(page, 'selectCountry', 'Belgique');
  await expect(page.locator('#filtersCounter')).toContainText('2 / 4', { timeout: 15_000 });

  // Réimport sans la Belgique : le seul pays coché disparaît de l'arbre —
  // la sélection est assainie à neutre, pas à un filtre invisible, et les
  // régions de l'arbre réel sont reproposées.
  await importGpx(page,
    GPX_HEAD + gpxWpt('GCFR01', 'Paris centre', 1, 'France', 'Île-de-France') + '</gpx>',
    '1 / 1');
  await waitGeoFiltersPopulated(page, 1);
  expect(await realOptionValues(page, 'selectState')).toEqual(['Île-de-France']);
  await expect.poll(async () => (await savedFilters(page)).countries, { timeout: 15_000 })
    .toEqual([]);
});


test('arbre pays/régions en échec : sélection sauvegardée libérée, pas de filtre fantôme', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importGpx(page);
  await openDataSubTab(page, 'filters');
  await waitGeoFiltersPopulated(page);

  // Sélection géographique persistée (v2, listes de cochés).
  await toggleOption(page, 'selectCountry', 'France');
  await toggleOption(page, 'selectState', 'Bretagne');
  await expect.poll(async () => {
    const saved = await savedFilters(page);
    return { countries: saved.countries, states: saved.states };
  }, { timeout: 15_000 }).toEqual({ countries: ['France'], states: ['Bretagne'] });

  // Rechargement avec l'API en échec : la sélection en attente est libérée
  // (arbre résolu en échec) — le compteur reste neutre, aucun filtre
  // géographique « invisible » ne s'applique.
  await page.route('**/api/country_state', r => r.fulfill({ status: 503, body: '{}' }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await expect(page.locator('#selectCountry option[value="France"]')).toHaveCount(0);
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 45_000 });

  // La persistance redevient possible : un filtre choisi est écrit — et la
  // géographie, sans options, reste à [] (rien de fantôme à reconduire).
  // La fixture ne porte que des traditionnelles : le compteur ne change pas,
  // mais la sélection explicite prouve l'écriture.
  await openDataSubTab(page, 'filters');
  await toggleOption(page, 'selectType', 'Traditional Cache');
  await expect(page.locator('#filtersCounter')).toContainText('4 / 4', { timeout: 15_000 });
  await expect.poll(async () => {
    const saved = await savedFilters(page);
    return { type: saved.type, countries: saved.countries };
  }, { timeout: 15_000 }).toEqual({ type: ['Traditional Cache'], countries: [] });
});
