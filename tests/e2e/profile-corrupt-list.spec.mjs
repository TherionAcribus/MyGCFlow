// Marquage des thèmes illisibles dans la liste.
//
// Un fichier de thème corrompu qu'aucune copie .bak n'a pu restaurer reste
// visible dans la liste (lot : thèmes corrompus) — mais l'utilisateur ne le
// découvrait qu'en cliquant, par un toast d'erreur. Désormais le scan le
// signale (`corrupt` dans /api/profiles?details=1) : la ligne porte une
// icône d'avertissement, le menu « … » ne propose plus que la suppression
// (toute autre action échouerait en 422) et le sélecteur compact montre le
// thème en option désactivée — visible, mais impossible à choisir.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';

async function openMainPage(page) {
  await page.goto('/#style', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

function corruptThemeFile(name) {
  const file = path.join(
    process.env.MYGCFLOW_E2E_RUNTIME, 'config', 'profiles', `${name}.json`,
  );
  // Une seule écriture précède : pas de .bak valide, la corruption est
  // irrécupérable — le cas marqué.
  fs.writeFileSync(file, '{corrompu', 'utf-8');
}

test.afterEach(async ({ page }) => {
  await page.evaluate(async () => {
    await fetch('/api/profiles/Corrompu', { method: 'DELETE' });
    await fetch('/api/profiles/Sain', { method: 'DELETE' });
  });
});

test('un thème illisible est marqué dans la liste, avec seule la suppression possible', async ({ page }) => {
  await openMainPage(page);

  await page.evaluate(async () => {
    const post = (method, url, body) => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    await post('POST', '/api/profiles', { name: 'Sain' });
    await post('POST', '/api/profiles', { name: 'Corrompu' });
  });
  corruptThemeFile('Corrompu');
  await page.evaluate(() => window.profileManager.loadProfilesList());

  // --- La ligne est marquée : icône d'avertissement, le thème sain non ---
  await page.locator('#btn-manage-profiles').click();
  const row = page.locator('#profiles-list [data-profile-name="Corrompu"]');
  await expect(row.locator('.profile-corrupt-icon')).toBeVisible();
  const healthyRow = page.locator('#profiles-list [data-profile-name="Sain"]');
  await expect(healthyRow.locator('.profile-corrupt-icon')).toHaveCount(0);

  // --- Le menu « … » ne propose que la suppression, qui reste la porte de
  // sortie — exercée ici par l'interface, tant que la ligne est en haut de
  // liste (la longue liste défile : rouvrir un menu plus tard le placerait
  // hors du viewport, cf. le positionnement fixed des menus de lignes) ---
  await row.locator('.dropdown-toggle').click();
  const items = row.locator('.dropdown-item');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('Supprimer');
  await items.first().click();
  await page.locator('#btn-confirm-delete').click();
  await expect(page.locator('#profiles-list [data-profile-name="Corrompu"]')).toHaveCount(0);
  const gone = await page.evaluate(async () => {
    const response = await fetch('/api/profiles/Corrompu');
    return response.status;
  });
  expect(gone).toBe(404);
});

test('le sélecteur compact montre le thème illisible en option désactivée', async ({ page }) => {
  await openMainPage(page);

  await page.evaluate(async () => {
    const post = (method, url, body) => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    await post('POST', '/api/profiles', { name: 'Sain' });
    await post('POST', '/api/profiles', { name: 'Corrompu' });
  });
  corruptThemeFile('Corrompu');
  await page.evaluate(() => window.profileManager.loadProfilesList());

  // Visible (le cacher laisserait croire que le thème a disparu) mais pas
  // choisissable, avec l'avertissement en préfixe.
  const compact = page.locator('#profile-select option[value="Corrompu"]');
  await expect(compact).toHaveCount(1);
  await expect(compact).toBeDisabled();
  await expect(compact).toContainText('⚠');
  await expect(page.locator('#profile-select option[value="Sain"]')).toBeEnabled();
});
