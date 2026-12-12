// Mesure (pas un test) : coût d'un changement de filtre en mode Évolution
// (applySelection : reconstruction des features et remplacement dans la
// source) sur une grosse base générée. Ignoré par défaut ; lancer avec :
//   MYGCFLOW_BENCH=1 [BENCH_N=100000] npm run test:e2e -- bench-evolution-filter
// Référence et interprétation : AGENTS.md, « Benchmark filtre Évolution ».
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const N = Number(process.env.BENCH_N || 100000);

// CSV déterministe au format des exports : N caches réparties sur la France,
// placées sur ~6 ans, quelques archivées. En-tête minimal reconnu.
function makeCsv(file) {
  const types = ['Traditionnelle', 'Multi-cache', 'Cache Mystère', 'Letterbox', 'Earthcache'];
  const parts = ['"GC code",Type,Taille,Latitude,Longitude,"Date de placement","Dernière date d\'archivage",Archivée,Ajouté'];
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const t0 = Date.UTC(2018, 0, 1);
  for (let i = 0; i < N; i++) {
    const date = new Date(t0 + Math.floor(rnd() * 2200) * 86400000).toISOString().slice(0, 10);
    const lat = (43 + rnd() * 7).toFixed(5);
    const lon = (-1 + rnd() * 8).toFixed(5);
    const code = `GCB${i.toString(36).toUpperCase().padStart(5, '0')}`;
    const archived = i % 20 === 0;
    const archivedOn = archived ? '2024-06-01' : '';
    parts.push(`${code},${types[i % types.length]},Petite,${lat},${lon},${date},${archivedOn},${archived},2026-01-10 10:00:00`);
  }
  fs.writeFileSync(file, parts.join('\n'));
}

test.skip(!process.env.MYGCFLOW_BENCH, 'mesure à la demande (MYGCFLOW_BENCH=1)');

test('changement de filtre sur une grosse base Évolution', async ({ page }) => {
  test.setTimeout(600_000);
  const file = path.join(os.tmpdir(), `mygcflow-bench-evolution-${N}.csv`);
  if (!fs.existsSync(file)) makeCsv(file);

  // Runtime partagé : repartir d'aucune base.
  const res = await page.request.get('/api/evolution/datasets');
  for (const dataset of (await res.json()).datasets) {
    await page.request.delete(`/api/evolution/datasets/${dataset.id}`);
  }

  await page.goto('/evolution', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);
  const loaded = page.evaluate(() => new Promise((resolve) => {
    window.addEventListener('mygcflow:evolution-loaded', (e) => resolve(e.detail), { once: true });
  }));
  await page.locator('#evolutionCsvInput').setInputFiles([file]);
  const detail = await loaded;
  expect(detail.selected).toBeGreaterThan(N / 2);
  await page.waitForTimeout(3000); // fin des recalculs consécutifs au chargement

  const result = await page.evaluate(async () => {
    const { lifecycleEngine } = await import('/static/js/lifecycle_engine.mjs');
    const apply = () => {
      const t = performance.now();
      lifecycleEngine().applySelection();
      return performance.now() - t;
    };
    apply(); // chauffe les caches du navigateur
    const runs = [];
    for (let i = 0; i < 10; i++) runs.push(apply());
    // Coût différé du rendu : délai avant deux frames après une application.
    const t = performance.now();
    lifecycleEngine().applySelection();
    const syncMs = performance.now() - t;
    const framesMs = await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t)));
    });
    const sorted = [...runs].sort((a, b) => a - b);
    return {
      mean: +(runs.reduce((a, b) => a + b, 0) / runs.length).toFixed(1),
      p50: +sorted[Math.floor(sorted.length / 2)].toFixed(1),
      max: +sorted.at(-1).toFixed(1),
      syncPlus2Frames: +framesMs.toFixed(1),
      syncOfLastRun: +syncMs.toFixed(1),
    };
  });
  console.log(`BENCH ${N} caches évolution`, JSON.stringify(result));
  expect(result.mean).toBeGreaterThan(0);
});
