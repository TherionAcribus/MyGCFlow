// Pastilles des filtres actifs posées sur la carte (#activeFiltersBar) :
// rappel visible sans ouvrir le panneau, retrait dimension par dimension,
// « Tout effacer » et retrait de la vidéo/du plein écran. Les pastilles
// reprennent l'ordre du panneau ; vide = neutre, donc aucune pastille au
// départ.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
import { importGpx } from './gpx-import.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds.gpx');
const EVOLUTION_FIXTURE_A = path.join(HERE, 'fixtures', 'evolution-a.csv');
const EVOLUTION_FIXTURE_B = path.join(HERE, 'fixtures', 'evolution-b.csv');
const POSES_FIXTURE = path.join(HERE, '..', 'fixtures', 'gc_logs', 'logs-poses.json');

async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function importFixture(page) {
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
}

async function clearDb(request) {
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();
}

// Ouvre le menu Tom Select d'un select puis clique une option par sa valeur.
async function pickOption(page, selectId, value) {
  await page.locator(`#${selectId}`).evaluate(el => el.tomselect.open());
  await page.locator(`.filter-field:has(#${selectId}) .ts-dropdown .option[data-value="${value}"]`).click();
}


// Mode Évolution : mêmes pastilles sur les filtres partagés, alors que la
// sélection y est pilotée par le moteur de cycle de vie (pas par la
// persistance du mode principal). Les bases importées sont propres au runtime
// et supprimées après coup pour ne pas influencer les specs evolution.*.
async function deleteEvolutionDatasets(request) {
  const res = await request.get('/api/evolution/datasets');
  expect(res.ok()).toBeTruthy();
  for (const dataset of (await res.json()).datasets) {
    const del = await request.delete(`/api/evolution/datasets/${dataset.id}`);
    expect(del.ok()).toBeTruthy();
  }
}

async function openEvolution(page) {
  await page.goto('/evolution', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);
}

function nextDatasetLoad(page) {
  return page.evaluate(() => new Promise((resolve) => {
    window.addEventListener('mygcflow:evolution-loaded', (e) => resolve(e.detail), { once: true });
  }));
}

async function importEvolutionFixtures(page) {
  const loaded = nextDatasetLoad(page);
  await page.locator('#evolutionCsvInput').setInputFiles([EVOLUTION_FIXTURE_A, EVOLUTION_FIXTURE_B]);
  await loaded;
  await expect(page.locator('#filtersCounter')).toContainText('8 / 8', { timeout: 45_000 });
}


// Page Mes poses : import de logs côté API, même motif que poses.spec.mjs.
async function clearLogs(request) {
  const response = await request.post('/api/logs/clear');
  expect(response.ok()).toBeTruthy();
}

async function importPoses(request) {
  const preview = await request.post('/api/logs/import/preview', {
    multipart: {
      file: { name: 'logs-poses.json', mimeType: 'application/json', buffer: fs.readFileSync(POSES_FIXTURE) },
    },
  });
  expect(preview.ok()).toBeTruthy();
  const { import_token: token } = await preview.json();
  const commit = await request.post('/api/logs/import/commit', { data: { import_token: token } });
  expect(commit.status()).toBe(202);
  const { task_id: taskId } = await commit.json();
  await expect.poll(async () => (await (await request.get(`/tasks/${taskId}`)).json()).state,
    { timeout: 30_000 }).toBe('finished');
}

async function openPoses(page) {
  await page.goto('/poses', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await page.waitForFunction(() => window.mygcflowPosesLoaded === true, null, { timeout: 30_000 });
}

// Sélectionne des valeurs sans passer par Tom Select : le comportement testé
// est la pastille, pas le contrôle de saisie (déjà couvert en mode principal).
async function selectOptions(page, selectId, values) {
  await page.evaluate(([id, wanted]) => {
    const select = document.getElementById(id);
    for (const option of select.options) {
      if (option.value) option.selected = wanted.includes(option.value);
    }
    select.dispatchEvent(new Event('change'));
  }, [selectId, values]);
}

// Règle un champ de date Tempus Dominus — le champ est en lecture seule :
// même motif que filters-date-defaults.spec.mjs (value + change dispatché).
async function setBound(page, selector, value) {
  await page.locator(selector).evaluate((el, v) => {
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

test('pastilles : apparition, retrait au clavier, recherche et tout effacer', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  const bar = page.locator('#activeFiltersBar');
  const chips = bar.locator('.active-filter-chip');
  const clearAll = page.locator('#btnClearActiveFilters');

  // Vide = neutre : aucun rappel au départ.
  await expect(bar).toBeHidden();

  // Un type coché : une pastille nommée apparaît, sans changer le compteur
  // attendu du filtre lui-même.
  await pickOption(page, 'selectType', 'Traditional Cache');
  await expect(page.locator('#filtersCounter')).toContainText('3 / 6', { timeout: 15_000 });
  await expect(bar).toBeVisible();
  await expect(chips).toHaveCount(1);
  await expect(chips.first()).toContainText('Type de cache : Traditional Cache');
  await expect(clearAll).toBeHidden();

  // Deux valeurs du même critère : première valeur + « +1 », détail complet
  // en tooltip — la pastille reste sur une ligne.
  await pickOption(page, 'selectType', 'Multi-cache');
  await expect(page.locator('#filtersCounter')).toContainText('5 / 6', { timeout: 15_000 });
  await expect(chips.first()).toContainText('Type de cache : Traditional Cache +1');
  expect(await chips.first().locator('.active-filter-chip-text').getAttribute('title'))
    .toBe('Type de cache : Traditional Cache, Multi-cache');

  // La sélection persistée est restaurée au rechargement : le rappel apparaît
  // sans attendre une nouvelle interaction avec le panneau.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await expect(page.locator('#filtersCounter')).toContainText('5 / 6', { timeout: 45_000 });
  await expect(bar).toBeVisible();
  await expect(chips.first()).toContainText('Type de cache : Traditional Cache +1');
  await openDataSubTab(page, 'filters');

  // Retrait au clavier : le bouton est nommé, focusable et déclenché par
  // Entrée. Le filtre est vide (= neutre), la barre disparaît et le focus
  // retombe sur l'onglet Données plutôt que dans le vide.
  const removeType = bar.getByRole('button', { name: 'Retirer le filtre Type de cache' });
  await removeType.focus();
  await expect(removeType).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
  await expect(bar).toBeHidden();
  await expect(page.locator('#mainTabs a[href="#data"]')).toBeFocused();

  // Recherche + type : deux pastilles dans l'ordre du panneau (type avant
  // recherche), bouton global visible seulement à partir de deux critères.
  await pickOption(page, 'selectType', 'Traditional Cache');
  await page.locator('#inputFilterSearch').fill('GCE2E001');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 6', { timeout: 15_000 });
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(0)).toContainText('Type de cache : Traditional Cache');
  await expect(chips.nth(1)).toContainText('Recherche : «GCE2E001»');
  await expect(clearAll).toBeVisible();

  // Retirer la première de deux pastilles : la suivante prend le focus à la
  // même position — la navigation clavier ne repart pas au début de la barre.
  await bar.getByRole('button', { name: 'Retirer le filtre Type de cache' }).click();
  await expect(chips).toHaveCount(1);
  await expect(chips.first()).toContainText('Recherche : «GCE2E001»');
  await expect(bar.getByRole('button', { name: 'Retirer le filtre Recherche' })).toBeFocused();

  // Réactiver le type pour vérifier le reset global avec deux critères.
  await pickOption(page, 'selectType', 'Traditional Cache');
  await expect(chips).toHaveCount(2);
  await expect(clearAll).toBeVisible();

  // « Tout effacer » emprunte le reset global : tous les critères repassent
  // neutres, la recherche est vidée et la barre disparaît.
  await clearAll.click();
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
  await expect(page.locator('#inputFilterSearch')).toHaveValue('');
  await expect(bar).toBeHidden();
});

test('pastilles de période : borne personnalisée lisible puis retirée', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  const bar = page.locator('#activeFiltersBar');
  await expect(bar).toBeHidden();

  // Une seule borne déplacée suffit : la formulation doit le dire
  // (« jusqu'au … »), sans fabriquer une fausse borne de début restrictive.
  await setBound(page, '#datePickerEnd', '03/01/2026');
  await expect(page.locator('#filtersCounter')).toContainText('3 / 6', { timeout: 15_000 });
  const chip = bar.locator('.active-filter-chip').first();
  await expect(bar).toBeVisible();
  await expect(chip).toContainText("Période de découverte : jusqu'au 03/01/2026");

  // Le retrait réinitialise les deux bornes de la période au défaut des
  // données — pas seulement celle qui avait été déplacée.
  await bar.getByRole('button', { name: 'Retirer le filtre Période de découverte' }).click();
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
  await expect(bar).toBeHidden();
});

test('pastilles : emprise dans la carte, masquage en lecture et en plein écran', async ({ page, request }) => {
  await clearDb(request);
  await openReadyApp(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');
  await pickOption(page, 'selectType', 'Traditional Cache');

  const bar = page.locator('#activeFiltersBar');
  await expect(bar).toBeVisible();

  // La barre reste dans le cadre de la carte à toute largeur ; son contenu
  // défile horizontalement plutôt que de couvrir toute la hauteur utile.
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const frameBox = await page.locator('#mapWithFrames').boundingBox();
    const barBox = await bar.boundingBox();
    expect(barBox.x).toBeGreaterThanOrEqual(frameBox.x - 1);
    expect(barBox.x + barBox.width).toBeLessThanOrEqual(frameBox.x + frameBox.width + 1);
    expect(barBox.height).toBeLessThanOrEqual(44);
  }

  // Lecture : même état que #controlBar, masquage intégral.
  await page.locator('#mapWithFrames').evaluate(el => el.setAttribute('data-playback-state', 'running'));
  await expect(bar).toBeHidden();
  await page.locator('#mapWithFrames').evaluate(el => el.setAttribute('data-playback-state', 'idle'));
  await expect(bar).toBeVisible();

  // Plein écran : la vidéo et l'aperçu doivent montrer exactement la carte.
  await page.locator('main').evaluate(el => el.classList.add('fullscreen-mode'));
  await expect(bar).toBeHidden();
  await page.locator('main').evaluate(el => el.classList.remove('fullscreen-mode'));
  await expect(bar).toBeVisible();
});

test('pastilles en mode Évolution : type partagé visible puis retiré', async ({ page, request }) => {
  await deleteEvolutionDatasets(request);
  try {
    await openEvolution(page);
    await importEvolutionFixtures(page);

    const bar = page.locator('#activeFiltersBar');
    await expect(bar).toBeHidden();

    // Le filtre Type partagé fonctionne dans le mode cycle de vie : les
    // valeurs restent canoniques même si les CSV affichent des libellés
    // français. Event Cache est présent une fois dans la base fusionnée.
    await selectOptions(page, 'selectType', ['Event Cache']);
    await expect(page.locator('#filtersCounter')).toContainText('1 / 8', { timeout: 15_000 });
    await expect(bar).toBeVisible();
    await expect(bar.locator('.active-filter-chip')).toHaveCount(1);
    await expect(bar.locator('.active-filter-chip').first()).toContainText('Type de cache : Event Cache');

    await bar.getByRole('button', { name: 'Retirer le filtre Type de cache' }).click();
    await expect(page.locator('#filtersCounter')).toContainText('8 / 8', { timeout: 15_000 });
    await expect(bar).toBeHidden();
  } finally {
    await deleteEvolutionDatasets(request);
  }
});

test('pastilles en mode Mes poses : état actuel visible puis retiré', async ({ page, request }) => {
  await clearLogs(request);
  try {
    await importPoses(request);
    await openPoses(page);
    await expect(page.locator('#filtersCounter')).toContainText('7 / 7', { timeout: 45_000 });

    const bar = page.locator('#activeFiltersBar');
    await expect(bar).toBeHidden();

    // Filtre propre à la page : à l'export le plus récent, cinq caches sont
    // actives et deux archivées. La valeur 0 est cochable malgré son aspect
    // falsy — elle doit produire une pastille comme les autres.
    await selectOptions(page, 'selectPosesStatus', ['0']);
    await expect(page.locator('#filtersCounter')).toContainText('5 / 7', { timeout: 15_000 });
    await expect(bar).toBeVisible();
    await expect(bar.locator('.active-filter-chip')).toHaveCount(1);
    await expect(bar.locator('.active-filter-chip').first()).toContainText('État actuel : Active');

    await bar.getByRole('button', { name: 'Retirer le filtre État actuel' }).click();
    await expect(page.locator('#filtersCounter')).toContainText('7 / 7', { timeout: 15_000 });
    await expect(bar).toBeHidden();
  } finally {
    await clearLogs(request);
  }
});
