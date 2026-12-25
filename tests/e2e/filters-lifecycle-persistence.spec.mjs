// Persistance des filtres des pages Évolution et Mes poses (clés dédiées
// localStorage « filtersSelection:evolution » / « filtersSelection:poses »,
// restoreLifecycleFilterSelection dans ui.js) : la sélection survit au
// rechargement, élaguée des valeurs absentes, sans toucher à celle du mode
// principal (« filtersSelection »).
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_A = path.join(HERE, 'fixtures', 'evolution-a.csv');
const FIXTURE_B = path.join(HERE, 'fixtures', 'evolution-b.csv');
const POSES_FIXTURE = path.join(HERE, '..', 'fixtures', 'gc_logs', 'logs-poses.json');

async function deleteAllDatasets(request) {
  const res = await request.get('/api/evolution/datasets');
  expect(res.ok()).toBeTruthy();
  for (const dataset of (await res.json()).datasets) {
    await request.delete(`/api/evolution/datasets/${dataset.id}`);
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

async function importFixtures(page) {
  const loaded = nextDatasetLoad(page);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_A, FIXTURE_B]);
  await loaded;
}

async function openPoses(page) {
  await page.goto('/poses', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await page.waitForFunction(() => window.mygcflowPosesLoaded === true, null, { timeout: 30_000 });
}

async function importPosesLogs(request) {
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

// Coche une option d'un select Tom Select par sa valeur.
async function pickOption(page, selectId, value) {
  await page.locator(`#${selectId}`).evaluate(el => el.tomselect.open());
  await page.locator(`.filter-field:has(#${selectId}) .ts-dropdown .option[data-value="${value}"]`).click();
}

const selectedOf = (page, selectId) => page.evaluate(
  id => Array.from(document.getElementById(id).selectedOptions).map(o => o.value), selectId);

test.beforeEach(async ({ request }) => {
  await deleteAllDatasets(request);
  await request.post('/api/logs/clear');
  await request.put('/api/settings', { data: { evolution_undated_archives: 'hide' } });
});

test.afterEach(async ({ request }) => {
  await deleteAllDatasets(request);
  await request.post('/api/logs/clear');
});

test('évolution : la sélection survit au rechargement, sans toucher au mode principal', async ({ page }) => {
  test.setTimeout(120_000);
  await openEvolution(page);
  await importFixtures(page);

  // Multi-cache + région Bretagne : la sélection filtre le jeu (9 - 1 archivée
  // sans date = 8 au départ ; Multi-cache Bretagne : GC1A02 seule).
  await pickOption(page, 'selectType', 'Multi-cache');
  await pickOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('1 /', { timeout: 15_000 });

  // La clé du mode principal ne doit pas être écrite.
  const mainKey = await page.evaluate(() => localStorage.getItem('filtersSelection'));
  expect(mainKey).toBeNull();
  const pageKey = await page.evaluate(() => localStorage.getItem('filtersSelection:evolution'));
  expect(JSON.parse(pageKey).types).toEqual(['Multi-cache']);
  expect(JSON.parse(pageKey).regions).toEqual(['Bretagne']);

  // Rechargement : la sélection est restaurée dans les champs ET appliquée.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);
  await expect(page.locator('#filtersCounter')).toContainText('1 /', { timeout: 20_000 });
  expect(await selectedOf(page, 'selectType')).toEqual(['Multi-cache']);
  expect(await selectedOf(page, 'selectState')).toEqual(['Bretagne']);

  // Retrait d'un critère : la nouvelle sélection est persistée à sa place.
  // Bretagne seule = GC1A01, GC1A02, GC1B01, GC1B02 (GC1A03 masquée) : 4 / 8.
  await pickOption(page, 'selectType', 'Multi-cache'); // décocher
  await expect(page.locator('#filtersCounter')).toContainText('4 /', { timeout: 15_000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);
  await expect(page.locator('#filtersCounter')).toContainText('4 /', { timeout: 20_000 });
  expect(await selectedOf(page, 'selectType')).toEqual([]);
  expect(await selectedOf(page, 'selectState')).toEqual(['Bretagne']);
});

test('évolution : une valeur absente du jeu courant est élaguée à la restauration', async ({ page }) => {
  test.setTimeout(120_000);
  await openEvolution(page);
  await importFixtures(page);

  // Sélection sauvegardée contenant des valeurs sans réalité dans le jeu
  // courant : elles doivent être élaguées à la restauration — les valeurs
  // présentes, elles, sont restaurées et appliquées.
  await page.evaluate(() => {
    localStorage.setItem('filtersSelection:evolution', JSON.stringify({
      filterVersion: 2,
      types: ['Multi-cache', 'Type Inexistant'],
      regions: ['Bretagne', 'Région Inexistante'],
    }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);

  // Multi-cache + Bretagne = GC1A02 seule — les valeurs inexistantes ne
  // filtrent pas invisiblement.
  await expect(page.locator('#filtersCounter')).toContainText('1 /', { timeout: 20_000 });
  expect(await selectedOf(page, 'selectType')).toEqual(['Multi-cache']);
  expect(await selectedOf(page, 'selectState')).toEqual(['Bretagne']);
});

test('poses : la sélection État actuel survit au rechargement', async ({ page, request }) => {
  test.setTimeout(120_000);
  await importPosesLogs(request);
  await openPoses(page);

  // « Archivée » seule : GCP0005 et GCP0006 à l'export — 2 caches.
  await pickOption(page, 'selectPosesStatus', '1');
  await expect(page.locator('#filtersCounter')).toContainText('2 /', { timeout: 15_000 });
  const pageKey = await page.evaluate(() => localStorage.getItem('filtersSelection:poses'));
  expect(JSON.parse(pageKey).poseStates).toEqual(['1']);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await page.waitForFunction(() => window.mygcflowPosesLoaded === true, null, { timeout: 30_000 });
  await expect(page.locator('#filtersCounter')).toContainText('2 /', { timeout: 20_000 });
  expect(await selectedOf(page, 'selectPosesStatus')).toEqual(['1']);
});

test('évolution : préréglage enregistré puis appliqué après reset, isolé du mode principal', async ({ page }) => {
  test.setTimeout(120_000);
  await openEvolution(page);
  await importFixtures(page);

  // Multi-cache + région Bretagne : GC1A02 seule (cf. test de persistance).
  await pickOption(page, 'selectType', 'Multi-cache');
  await pickOption(page, 'selectState', 'Bretagne');
  await expect(page.locator('#filtersCounter')).toContainText('1 /', { timeout: 15_000 });

  // Enregistrement : le nom passe par window.prompt. Le stockage est propre
  // à la page (filterPresets:evolution) — jamais la clé du mode principal,
  // les vocabulaires de sélection différant.
  page.once('dialog', dialog => dialog.accept('Multi bretons'));
  await page.locator('#btnFilterPresets').click();
  await page.locator('#filterPresetMenu [data-preset-save]').click();
  await expect(page.locator('#filterPresetMenu [data-preset-apply="Multi bretons"]')).toHaveCount(1);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('filterPresets:evolution') || '{}'));
  expect(stored['Multi bretons'].types).toEqual(['Multi-cache']);
  expect(stored['Multi bretons'].regions).toEqual(['Bretagne']);
  expect(await page.evaluate(() => localStorage.getItem('filterPresets'))).toBeNull();

  // Reset : les champs se vident, le préréglage survit.
  await page.locator('#btnResetAllFilters').click();
  await expect.poll(() => selectedOf(page, 'selectType')).toEqual([]);
  await expect.poll(() => selectedOf(page, 'selectState')).toEqual([]);

  // Application au clic sur le nom : la sélection est reposée dans les
  // champs ET re-filtrée — sans rechargement, contrairement à la
  // restauration au démarrage.
  await page.locator('#btnFilterPresets').click();
  await page.locator('#filterPresetMenu [data-preset-apply="Multi bretons"]').click();
  await expect(page.locator('#filtersCounter')).toContainText('1 /', { timeout: 15_000 });
  expect(await selectedOf(page, 'selectType')).toEqual(['Multi-cache']);
  expect(await selectedOf(page, 'selectState')).toEqual(['Bretagne']);

  // La sélection appliquée est persistée sous la clé de la page, comme un
  // cochage manuel.
  const pageKey = await page.evaluate(() => localStorage.getItem('filtersSelection:evolution'));
  expect(JSON.parse(pageKey).types).toEqual(['Multi-cache']);
});
