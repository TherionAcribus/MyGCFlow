// Captures de dev, hors suite : comparer le rendu Parcours des thèmes
// d'exemple. Ignorée sans PARCOURS_CAPTURES (dossier de sortie) :
//
//   set PARCOURS_CAPTURES=%TEMP%\parcours-captures
//   C:\Users\fabie\AppData\Local\nvm\v22.22.2\node.exe node_modules/@playwright/test/cli.js test parcours-theme-capture
//
// Deux captures #map par thème : le plan au repos, puis la lecture au milieu
// de la deuxième journée (trait des deux journées, atténuation, fiche). Les
// tuiles raster sont blanches (fixture de base-test.mjs) : les fonds OSM /
// Toner / watercolor n'apparaissent pas — la comparaison porte sur les
// pastilles, la ligne du plan, le trait et la fiche. La carte vectorielle,
// elle, est complète.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {
  cleanUp,
  clearLogs,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  snapshot,
} from './parcours-helpers.mjs';

const OUT = process.env.PARCOURS_CAPTURES;

// Thèmes du mode principal, dans l'ordre de la liste.
const THEMES = [
  'Ammo Box',
  'Atlas Vintage',
  'Carnet Aquarelle',
  'Cinématique',
  'Coups de cœur',
  'Default',
  'Encre & Papier',
  'Found it!',
  'GPSr',
  'Nocturne Neon',
  'Présentation Impact',
  'Randonnée Topo',
  'Road Trip',
];

test.skip(!OUT, 'captures de dev : poser PARCOURS_CAPTURES');

test.describe.configure({ mode: 'serial', timeout: 600_000 });

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  await createWeekend(request);
  // Lecture deux fois plus rapide pour des captures moins longues ; le
  // rythme est remis par cleanUp.
  expect((await request.put('/api/settings', {
    data: { parcours_animation: { rhythm_mode: 'rate', days_per_second: 20 } },
  })).ok()).toBeTruthy();
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

function slug(name) {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
}

test('captures repos et lecture de chaque thème', async ({ page }) => {
  fs.mkdirSync(OUT, { recursive: true });
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');

  for (const [index, name] of THEMES.entries()) {
    const label = `${String(index + 1).padStart(2, '0')}-${slug(name)}`;
    await page.evaluate((themeName) => window.profileManager.loadProfile(themeName), name);
    // Thème appliqué : les pastilles reflètent le nouveau bloc.
    await expect.poll(async () => (await snapshot(page)).style?.render, { timeout: 10_000 }).toBeTruthy();
    await page.waitForTimeout(1500);

    await page.locator('#map').screenshot({ path: path.join(OUT, `${label}-repos.png`) });

    // Lecture : la capture vise le milieu de la deuxième journée — trait des
    // deux couleurs de journées, étapes passées, fiche éventuelle.
    await page.locator('#btnQuickPreview').click();
    // Carton d'ouverture « Jour 1 » : couleurs et police du bloc fiche du thème.
    await expect.poll(
      async () => (await snapshot(page)).scene?.cardText?.title ?? null,
      { timeout: 20_000, intervals: [50] },
    ).toBe('Jour 1');
    await page.locator('#map').screenshot({ path: path.join(OUT, `${label}-carton.png`) });
    await expect.poll(
      async () => {
        const p = (await snapshot(page)).playStops;
        return !!(p && (p.current === 'GCPAR05' || p.current === 'GCPAR04'));
      },
      { timeout: 60_000, intervals: [100] },
    ).toBe(true);
    await page.locator('#map').screenshot({ path: path.join(OUT, `${label}-lecture.png`) });
    await page.locator('#btnQuickStop').click();
    await expect.poll(async () => (await snapshot(page)).running).toBe(false);
  }
});
