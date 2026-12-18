// Bornes de dates du panneau Filtres persistées null quand elles sont au
// défaut (l'étendue des données) — « suivre les données » — et non en dates
// absolues (collectSelectedValues, ui.js) : une date figée masquerait les
// trouvailles postérieures à un réimport, et un préréglage gèlerait la plage
// du jour de son enregistrement. Le filtrage est à bornes indépendantes
// (filterFeaturesClientSide, bdd.js) : chaque borne non-null contraint,
// null = pas de contrainte. À la restauration, null = retour au défaut.
// GPX générés en mémoire, même gabarit que filters-inclusive.spec.mjs.
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
import { importGpx } from './gpx-import.mjs';

const GPX_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.0" creator="Groundspeak Pocket Query"
     xmlns="http://www.topografix.com/GPX/1/0"
     xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">
  <name>My Finds Pocket Query - MyGCFlow E2E</name>
  <desc>Groundspeak deterministic browser test fixture</desc>
  <author>Groundspeak</author>`;

// pubDay : jour de pose (<time> du wpt) ; findDay : jour de la trouvaille
// (log « Found it » — date_find). Dates non ambiguës quel que soit le
// format d'affichage (jour > 12 quand possible, sinon parse iso).
const gpxWpt = (code, name, published, found, idx) => `<wpt lat="48.8${idx}" lon="2.3${idx}"><time>${published}T00:00:00Z</time><name>${code}</name><urlname>${name}</urlname><groundspeak:cache><groundspeak:name>${name}</groundspeak:name><groundspeak:owner>Alice Poseuse</groundspeak:owner><groundspeak:placed_by>Alice Poseuse</groundspeak:placed_by><groundspeak:type>Traditional Cache</groundspeak:type><groundspeak:container>Micro</groundspeak:container><groundspeak:difficulty>1.5</groundspeak:difficulty><groundspeak:terrain>1.5</groundspeak:terrain><groundspeak:country>France</groundspeak:country><groundspeak:state>Île-de-France</groundspeak:state><groundspeak:logs><groundspeak:log><groundspeak:date>${found}T10:00:00Z</groundspeak:date><groundspeak:type>Found it</groundspeak:type></groundspeak:log></groundspeak:logs></groundspeak:cache></wpt>`;

// Trois caches Traditional, trouvailles les 5, 6 et 7 janvier 2026.
const WPTS_A = [
  gpxWpt('GCDA01', 'Cache Janvier A', '2020-03-14', '2026-01-05', 1),
  gpxWpt('GCDA02', 'Cache Janvier B', '2020-06-22', '2026-01-06', 2),
  gpxWpt('GCDA03', 'Cache Janvier C', '2021-01-30', '2026-01-07', 3),
];
// Deux trouvailles supplémentaires les 15 et 16 juin 2026.
const WPTS_JUNE = [
  gpxWpt('GCDB04', 'Cache Juin A', '2021-05-18', '2026-06-15', 4),
  gpxWpt('GCDB05', 'Cache Juin B', '2022-02-14', '2026-06-16', 5),
];
const FIXTURE_A = GPX_HEAD + WPTS_A.join('') + '</gpx>';
const FIXTURE_B = GPX_HEAD + [...WPTS_A, ...WPTS_JUNE].join('') + '</gpx>';

async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function importFixture(page, gpx, name, counter) {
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

// Règle un champ de date Tempus Dominus — le champ est en lecture seule :
// même motif que dnf-display.spec.mjs (value + change dispatché).
async function setBound(page, selector, value) {
  await page.locator(selector).evaluate((el, v) => {
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

// Enregistre un préréglage : le nom passe par window.prompt, géré via
// l'événement « dialog » (motif de filter-presets.spec.mjs).
async function savePreset(page, name) {
  page.once('dialog', dialog => dialog.accept(name));
  await page.locator('#btnFilterPresets').click();
  await page.locator('#filterPresetMenu [data-preset-save]').click();
  await expect(page.locator(`#filterPresetMenu [data-preset-apply="${name}"]`)).toHaveCount(1);
}

const readFiltersSelection = page =>
  page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection') || '{}'));


test('un préréglage neutre suit les bornes des données', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page, FIXTURE_A, 'my-finds-dates-a.gpx', '3 / 3');
  await openDataSubTab(page, 'filters');

  // Tout au défaut : les bornes du préréglage doivent être null.
  await savePreset(page, 'Neutre');
  const presets = await page.evaluate(() => JSON.parse(localStorage.getItem('filterPresets') || '{}'));
  expect(presets['Neutre'].dates).toEqual({ startDate: null, endDate: null });
  expect(presets['Neutre'].published_dates).toEqual({ startDate: null, endDate: null });

  // Réimport avec deux trouvailles de juin : l'étendue des données s'allonge.
  await importFixture(page, FIXTURE_B, 'my-finds-dates-b.gpx', '5 / 5');

  // Restreindre manuellement la fin de découverte à fin janvier 2026.
  await setBound(page, '#datePickerEnd', '31/01/2026');
  await expect(page.locator('#filtersCounter')).toContainText('3 / 5', { timeout: 15_000 });

  // Appliquer le préréglage : la borne null revient au défaut des données
  // (mi-juin) — avant le correctif, la fin gelée à fin janvier dans le
  // préréglage gardait le compteur à « 3 / 5 ».
  await page.locator('#btnFilterPresets').click();
  await page.locator('#filterPresetMenu [data-preset-apply="Neutre"]').click();
  await expect(page.locator('#filtersCounter')).toContainText('5 / 5', { timeout: 15_000 });

  // La sélection re-persistée doit être à bornes null avant le rechargement
  // (persistance debouncée).
  await expect.poll(async () => (await readFiltersSelection(page)).dates, { timeout: 15_000 })
    .toEqual({ startDate: null, endDate: null });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await expect(page.locator('#filtersCounter')).toContainText('5 / 5', { timeout: 45_000 });
});


test('persistance : bornes au défaut null ; une borne partielle filtre', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page, FIXTURE_B, 'my-finds-dates-b.gpx', '5 / 5');
  await openDataSubTab(page, 'filters');

  // Le champ de début affiche l'étendue des données — capturée pour la
  // comparaison après rechargement (format d'affichage non supposé).
  const displayedStartDefault = await page.locator('#datePickerStart').inputValue();
  expect(displayedStartDefault).not.toBe('');

  // Persistance debouncée : au défaut, les quatre bornes sont null.
  await expect.poll(async () => {
    const saved = await readFiltersSelection(page);
    return {
      dates: saved.dates,
      published: saved.published_dates,
    };
  }, { timeout: 15_000 }).toEqual({
    dates: { startDate: null, endDate: null },
    published: { startDate: null, endDate: null },
  });

  // Ne déplacer QUE la date de fin de découverte (mi-février 2026) : la
  // borne partielle doit réellement filtrer — avant le correctif du
  // filtrage, une borne seule ne s'appliquait pas.
  await setBound(page, '#datePickerEnd', '14/02/2026');
  await expect(page.locator('#filtersCounter')).toContainText('3 / 5', { timeout: 15_000 });

  // La borne déplacée est persistée en ISO absolue, l'autre reste null.
  await expect.poll(async () => (await readFiltersSelection(page)).dates, { timeout: 15_000 })
    .toEqual({ startDate: null, endDate: '2026-02-14' });

  // Rechargement : le filtre partiel survit, le champ de début affiche
  // toujours le défaut des données.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await expect(page.locator('#filtersCounter')).toContainText('3 / 5', { timeout: 45_000 });
  await expect(page.locator('#datePickerStart')).toHaveValue(displayedStartDefault);
  await expect(page.locator('#datePickerEnd')).toHaveValue('14/02/2026');
});
