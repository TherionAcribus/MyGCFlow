// Raccourcis de période du panneau Filtres (menu_filtre.html / ui.js) :
// « Tout » revient aux bornes des données (donc à la persistance null),
// « Cette année » et « 12 derniers mois » remplissent des bornes concrètes.
// Les dates de la fixture sont calculées relativement au jour du test : le
// scénario reste valable au fil des années et des fuseaux horaires.
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
import { importGpx } from './gpx-import.mjs';

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const display = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const daysInMonth = (y, m) => new Date(y, m, 0).getDate();

function addMonths(date, count) {
  const index = date.getFullYear() * 12 + date.getMonth() + count;
  const y = Math.floor(index / 12);
  const m = ((index % 12) + 12) % 12;
  return new Date(y, m, Math.min(date.getDate(), daysInMonth(y, m + 1)));
}

function addDays(date, count) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + count);
  return d;
}

const today = (() => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
})();
const rollingStart = addDays(addMonths(today, -12), 1);
// La trouvaille la plus récente est hier : la fin des « 12 derniers mois »
// (aujourd'hui) ne coïncide alors pas avec la borne naturelle des données,
// ce qui permet de vérifier qu'elle est bien persistée comme date explicite.
const latestFind = addDays(today, -1);
const twoYearsAgo = addMonths(today, -24);
const fourYearsAgo = addMonths(today, -48);
const currentYearCounter = latestFind.getFullYear() === today.getFullYear() ? '1 / 3' : '0 / 3';

const GPX_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.0" creator="Groundspeak Pocket Query"
     xmlns="http://www.topografix.com/GPX/1/0"
     xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">
  <name>My Finds Pocket Query - MyGCFlow E2E</name>
  <desc>Groundspeak deterministic browser test fixture</desc>
  <author>Groundspeak</author>`;

const wpt = (code, name, day, idx) => `<wpt lat="48.8${idx}" lon="2.3${idx}"><time>${iso(day)}T00:00:00Z</time><name>${code}</name><urlname>${name}</urlname><groundspeak:cache><groundspeak:name>${name}</groundspeak:name><groundspeak:owner>Alice Poseuse</groundspeak:owner><groundspeak:placed_by>Alice Poseuse</groundspeak:placed_by><groundspeak:type>Traditional Cache</groundspeak:type><groundspeak:container>Micro</groundspeak:container><groundspeak:difficulty>1.5</groundspeak:difficulty><groundspeak:terrain>1.5</groundspeak:terrain><groundspeak:country>France</groundspeak:country><groundspeak:state>Île-de-France</groundspeak:state><groundspeak:logs><groundspeak:log><groundspeak:date>${iso(day)}T10:00:00Z</groundspeak:date><groundspeak:type>Found it</groundspeak:type></groundspeak:log></groundspeak:logs></groundspeak:cache></wpt>`;

const FIXTURE = GPX_HEAD + [
  wpt('GCPS01', 'Cache récente', latestFind, 1),
  wpt('GCPS02', 'Cache il y a deux ans', twoYearsAgo, 2),
  wpt('GCPS03', 'Cache il y a quatre ans', fourYearsAgo, 3),
].join('') + '</gpx>';

async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function importFixture(page) {
  await importGpx(page, {
    name: 'my-finds-period-shortcuts.gpx', mimeType: 'application/gpx+xml',
    buffer: Buffer.from(FIXTURE, 'utf-8'),
  });
  await expect(page.locator('#filtersCounter')).toContainText('3 / 3', { timeout: 45_000 });
}

async function clearDb(request) {
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();
}

async function chooseShortcut(page, target, shortcut) {
  const periodName = target === 'dates' ? 'Raccourcis de la période de découverte' : 'Raccourcis de la période de pose';
  const toggle = page.getByRole('button', { name: periodName, exact: true });
  await toggle.click();
  const item = page.locator(`.filter-period-shortcuts .dropdown-menu.show [data-period-target="${target}"][data-period-shortcut="${shortcut}"]`);
  await expect(item).toBeVisible();
  await item.click();
}

const readFiltersSelection = page =>
  page.evaluate(() => JSON.parse(localStorage.getItem('filtersSelection') || '{}'));

test('raccourcis de découverte : 12 mois, tout, année courante et persistance', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  // Le menu est un vrai bouton : ouvrable au clavier, Escape le referme.
  const toggle = page.getByRole('button', { name: 'Raccourcis de la période de découverte', exact: true });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.filter-period-shortcuts .dropdown-menu.show')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.filter-period-shortcuts .dropdown-menu.show')).toHaveCount(0);

  // Douze derniers mois glissants : seule la cache du jour reste.
  await chooseShortcut(page, 'dates', 'rolling_12_months');
  await expect(page.locator('#datePickerStart')).toHaveValue(display(rollingStart));
  await expect(page.locator('#datePickerEnd')).toHaveValue(display(today));
  await expect(page.locator('#filtersCounter')).toContainText('1 / 3', { timeout: 15_000 });
  await expect.poll(async () => (await readFiltersSelection(page)).dates, { timeout: 15_000 })
    .toEqual({ startDate: iso(rollingStart), endDate: iso(today) });

  // « Tout » n'est pas une plage figée : retour aux bornes des données,
  // persistées null (« suivre les données »).
  await chooseShortcut(page, 'dates', 'all');
  await expect(page.locator('#datePickerStart')).toHaveValue(display(fourYearsAgo));
  await expect(page.locator('#datePickerEnd')).toHaveValue(display(latestFind));
  await expect(page.locator('#filtersCounter')).toContainText('3 / 3', { timeout: 15_000 });
  await expect.poll(async () => (await readFiltersSelection(page)).dates, { timeout: 15_000 })
    .toEqual({ startDate: null, endDate: null });

  // Année calendaire courante : bornes concrètes, conservées au rechargement.
  const yearStart = new Date(today.getFullYear(), 0, 1);
  const yearEnd = new Date(today.getFullYear(), 11, 31);
  await chooseShortcut(page, 'dates', 'current_year');
  await expect(page.locator('#datePickerStart')).toHaveValue(display(yearStart));
  await expect(page.locator('#datePickerEnd')).toHaveValue(display(yearEnd));
  await expect(page.locator('#filtersCounter')).toContainText(currentYearCounter, { timeout: 15_000 });
  await expect.poll(async () => (await readFiltersSelection(page)).dates, { timeout: 15_000 })
    .toEqual({ startDate: iso(yearStart), endDate: iso(yearEnd) });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await expect(page.locator('#filtersCounter')).toContainText(currentYearCounter, { timeout: 45_000 });
  await expect(page.locator('#datePickerStart')).toHaveValue(display(yearStart));
  await expect(page.locator('#datePickerEnd')).toHaveValue(display(yearEnd));
});

test('raccourcis de pose : période indépendante, pastille et retour à tout', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  await chooseShortcut(page, 'published_dates', 'rolling_12_months');
  await expect(page.locator('#publishedDatePickerStart')).toHaveValue(display(rollingStart));
  await expect(page.locator('#publishedDatePickerEnd')).toHaveValue(display(today));
  await expect(page.locator('#filtersCounter')).toContainText('1 / 3', { timeout: 15_000 });

  // La barre de filtres actifs rend la restriction visible sans ouvrir le panneau.
  await expect(page.locator('#activeFiltersBar .active-filter-chip').first())
    .toContainText('Période de pose');

  await chooseShortcut(page, 'published_dates', 'all');
  await expect(page.locator('#publishedDatePickerStart')).toHaveValue(display(fourYearsAgo));
  await expect(page.locator('#publishedDatePickerEnd')).toHaveValue(display(latestFind));
  await expect(page.locator('#filtersCounter')).toContainText('3 / 3', { timeout: 15_000 });
  await expect.poll(async () => (await readFiltersSelection(page)).published_dates, { timeout: 15_000 })
    .toEqual({ startDate: null, endDate: null });
  await expect(page.locator('#activeFiltersBar')).toBeHidden();
});
