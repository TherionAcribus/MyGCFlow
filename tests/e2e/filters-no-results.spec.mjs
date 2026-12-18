// État « aucun résultat » de l'onglet Données : quand les filtres excluent
// toutes les caches, la carte Mes Géocaches remplace « Vos trouvailles
// sont prêtes » par un avertissement persistant proposant de réinitialiser
// les filtres — distinct de l'état « aucune donnée importée ».
import { expect, test } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
import { importGpx } from './gpx-import.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds.gpx');

async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function importFixture(page) {
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
}

test('filtre sans correspondance : avertissement inline, reset fonctionnel, retour à « prêtes »', async ({ page, request }) => {
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();

  await openReadyApp(page);
  await importFixture(page);

  // Sélection complète : « prêtes » visible (sous-onglet Sources), aucun
  // avertissement (sous-onglet « Filtres & affichage », masqué).
  await expect(page.locator('#dataNextStep')).toBeVisible();
  await expect(page.locator('#dataNoResults')).toBeHidden();

  // Croiser deux valeurs présentes mais incompatibles (Event Cache × taille
  // Micro — l'event du fixture est « Other ») : la sélection ne garde rien,
  // l'avertissement prend le relais du bloc « prêtes » — il vit dans le pane
  // des filtres.
  await openDataSubTab(page, 'filters');
  await page.locator('#selectType').evaluate(el => el.tomselect.setValue(['Event Cache']));
  await page.locator('#selectContainer').evaluate(el => el.tomselect.setValue(['Micro']));
  await expect(page.locator('#filtersCounter')).toContainText('0 /', { timeout: 15_000 });
  await expect(page.locator('#dataNoResults')).toBeVisible();
  await expect(page.locator('#dataNoResults')).toContainText(/aucune cache/i);

  // Le bouton de l'avertissement délègue au vrai « Réinitialiser tous les
  // filtres » : la sélection revient, et le bloc « prêtes » avec elle —
  // de retour sur le sous-onglet Sources.
  await page.locator('#btnResetFiltersFromData').click();
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
  await expect(page.locator('#dataNoResults')).toBeHidden();
  await openDataSubTab(page, 'sources');
  await expect(page.locator('#dataNextStep')).toBeVisible();
});
