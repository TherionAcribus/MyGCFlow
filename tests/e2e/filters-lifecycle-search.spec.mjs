// Recherche par code ou nom sur les pages Évolution et Mes poses
// (templates/_filter_search.html, critère « search » de filterRows dans
// evolution_timeline.mjs). Sous-chaîne, accents et casse ignorés — même
// sémantique que le mode principal. En Évolution, les noms viennent du
// payload v7+ (colonne « name » d'evolution_store.py) : une recherche par
// nom qui ne trouve rien signe une régression de la chaîne serveur.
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

async function clearLogs(request) {
  const response = await request.post('/api/logs/clear');
  expect(response.ok()).toBeTruthy();
}

async function importPoses(request) {
  const preview = await request.post('/api/logs/import/preview', {
    multipart: {
      file: {
        name: 'logs-poses.json', mimeType: 'application/json',
        buffer: fs.readFileSync(POSES_FIXTURE),
      },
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

test('évolution : recherche par nom et par code, accents ignorés', async ({ page, request }) => {
  await deleteAllDatasets(request);
  await request.put('/api/settings', { data: { evolution_undated_archives: 'hide' } });
  await openEvolution(page);
  const loaded = nextDatasetLoad(page);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_A, FIXTURE_B]);
  const detail = await loaded;
  expect(detail.selected).toBe(8);

  const counter = page.locator('#filtersCounter');
  const total = await counter.textContent();
  expect(total).toContain('8 /');

  const search = page.locator('#inputFilterSearch');
  await expect(search).toBeVisible();

  // Nom sans accents ni casse : « Cathédrale » (GC1A04) seule.
  await search.fill('cathedrale');
  await expect(counter).toContainText('1 /', { timeout: 15_000 });

  // Code : GC1A02 « Circuit des moulins » seule — le code suffit.
  await search.fill('gc1a02');
  await expect(counter).toContainText('1 /', { timeout: 15_000 });

  // Préfixe de code commun : les neuf codes commencent par GC1… sauf que
  // GC1A03 est masquée par défaut — 8 visibles au total, toutes en « GC1 ».
  await search.fill('gc1');
  await expect(counter).toContainText('8 /', { timeout: 15_000 });

  // Champ vidé : retour à l'étendue complète.
  await search.fill('');
  await expect(counter).toContainText('8 /', { timeout: 15_000 });
});

test('poses : recherche par nom', async ({ page, request }) => {
  await clearLogs(request);
  await importPoses(request);
  await openPoses(page);

  const counter = page.locator('#filtersCounter');
  const search = page.locator('#inputFilterSearch');
  await expect(search).toBeVisible();

  // « publication » : GCP0001 « Publication et premier trouveur », GCP0002
  // « Pose sans publication connue » et GCP0003 « Testée avant publication ».
  await search.fill('publication');
  await expect(counter).toContainText('3 /', { timeout: 15_000 });

  await search.fill('');
  await expect(counter).not.toContainText('3 /', { timeout: 15_000 });

  await clearLogs(request);
});
