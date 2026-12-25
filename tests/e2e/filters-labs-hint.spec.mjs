// Hint contextuel « filtres sans équivalent Lab » sous « Découvertes
// affichées » (#discoverySourcesHint, syncDiscoverySourcesHint dans ui.js).
// En mode mixte (« both »), difficulté/terrain/taille/attributs/propriétaire
// restent actifs pour les géocaches et les Lab Caches passent toujours :
// le hint ne l'explique que quand c'est pertinent — des Labs dans les
// données ET un de ces filtres actif. En « labs » seuls, les filtres sont
// désactivés et le message permanent est différent (déjà couvert par
// labs-sources.spec.mjs, reverrouillé ici sur le texte exact).
import { expect, test } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
import { importGpx } from './gpx-import.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds.gpx');
const LABS_FIXTURES = path.join(HERE, '..', 'fixtures', 'labs');
const HISTORY = path.join(LABS_FIXTURES, 'lab-finds-valid.json');
const COORDS = path.join(LABS_FIXTURES, 'lab2gpx-stages.gpx');

const MIXED_TEXT = 'ne filtrent pas les Lab Caches affichés';
const LABS_ONLY_TEXT = 'ne s\'appliquent pas aux Lab Caches.';

async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function importLabs(page) {
  await page.locator('#labs-file-input').setInputFiles([HISTORY, COORDS]);
  await expect(page.locator('#labsPreviewModal')).toBeVisible({ timeout: 20_000 });
  await page.locator('#labsPreviewConfirmBtn').click();
  await expect(page.locator('#labsStatus')).toContainText('8', { timeout: 60_000 });
}

// Ouvre le menu Tom Select d'un select puis clique une option par sa valeur.
// Le couple ouvrir+cliquer est retenté en bloc : le rechargement qui suit un
// import reconstruit les Tom Select et repeint les options (compteurs « (n) »)
// en plein clic — le nœud visé est détaché et le menu ouvert sur l'ancienne
// instance ne redevient jamais visible. Le clic n'est retenté que s'il n'a
// pas eu lieu : jamais de double bascule.
async function pickOption(page, selectId, value) {
  await expect(async () => {
    await page.locator(`#${selectId}`).evaluate(el => el.tomselect.open());
    await page.locator(`.filter-field:has(#${selectId}) .ts-dropdown .option[data-value="${value}"]`)
      .click({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

const hint = page => page.locator('#discoverySourcesHint');

// Le sélecteur de sources est une préférence serveur partagée par le
// runtime de test : toujours revenir à « geocaches » et vider les données.
test.beforeEach(async ({ request }) => {
  await request.put('/api/settings', { data: { labs_auto_fetch_coords: false } });
});

test.afterEach(async ({ page, request }) => {
  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ main_discovery_sources: 'geocaches',
                           labs_auto_fetch_coords: false }),
  })).catch(() => {});
  await request.post('/api/labs/clear').catch(() => {});
  await request.post('/clear_database').catch(() => {});
});


test('mode mixte : le hint n\'apparaît qu\'avec Labs présents et filtre non applicable actif', async ({ page, request }) => {
  test.setTimeout(180_000);
  await request.post('/clear_database');
  await openReadyApp(page);
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
  await importLabs(page);
  await openDataSubTab(page, 'filters');
  // Laisser le pipeline de l'import se poser : le toast de bilan recouvre le
  // menu ouvert tant qu'il est visible, et la bascule automatique en mode
  // « labs » désactive la difficulté jusqu'au prochain réglage.
  await expect(page.locator('.gcm-toast.show')).toHaveCount(0, { timeout: 20_000 });

  // La bascule automatique en mode mixte a eu lieu : le réglage
  // « geocaches » est alors une vraie transition (sinon rien ne se
  // réapplique et le hint testé n'a pas de sens).
  await expect(page.locator('#selectDiscoverySources')).toHaveValue('both');
  // En « géocaches » seuls : pas de hint, même une fois la difficulté active.
  await page.locator('#selectDiscoverySources').selectOption('geocaches');
  await pickOption(page, 'selectDifficulty', '1.5');
  await expect(hint(page)).toHaveText('', { timeout: 15_000 });

  // En mode mixte sans filtre concerné : toujours rien.
  await page.locator('#selectDiscoverySources').selectOption('both');
  await expect(page.locator('#filtersCounter')).toContainText('/ 14', { timeout: 30_000 });
  // Retirer la difficulté le temps de vérifier l'état neutre du mode mixte.
  await pickOption(page, 'selectDifficulty', '1.5');
  await expect(hint(page)).toHaveText('', { timeout: 15_000 });

  // Difficulté active + Labs affichés : le hint apparaît.
  await pickOption(page, 'selectDifficulty', '1.5');
  await expect(hint(page)).toContainText(MIXED_TEXT, { timeout: 15_000 });

  // Il disparaît avec le filtre…
  await pickOption(page, 'selectDifficulty', '1.5');
  await expect(hint(page)).toHaveText('', { timeout: 15_000 });

  // … suit un autre filtre concerné (le terrain)…
  await pickOption(page, 'selectTerrain', '1.5');
  await expect(hint(page)).toContainText(MIXED_TEXT, { timeout: 15_000 });

  // … et cède la place au message permanent en « Labs seuls ».
  await page.locator('#selectDiscoverySources').selectOption('labs');
  await expect(hint(page)).toContainText(LABS_ONLY_TEXT, { timeout: 15_000 });
  await expect(hint(page)).not.toContainText(MIXED_TEXT);
});


test('mode mixte sans Labs dans les données : pas de hint même avec un filtre actif', async ({ page, request }) => {
  await request.post('/clear_database');
  await openReadyApp(page);
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
  await openDataSubTab(page, 'filters');

  await page.locator('#selectDiscoverySources').selectOption('both');
  await pickOption(page, 'selectDifficulty', '1.5');
  await expect(page.locator('#filtersCounter')).not.toContainText('6 / 6', { timeout: 15_000 });
  // Le filtre est bien actif (le compteur a bougé) mais aucun Lab n'existe :
  // le hint reste vide.
  await expect(hint(page)).toHaveText('');
});
