// Suppression d'un thème par l'interface.
//
// La suppression passe par la Corbeille du système quand elle existe
// (recycle_bin), sinon elle est définitive — le serveur renvoie
// `recoverable` pour que le toast annonce honnêtement ce qui s'est passé.
// En e2e la Corbeille est désactivée (MYGCFLOW_TRASH_DISABLED, cf.
// run_server.py) : les fichiers jetables des specs n'encombreraient sinon
// pas la Corbeille réelle de la machine, et le toast attendu est donc la
// variante « supprimé ». Le câblage de la Corbeille elle-même est couvert
// par tests/test_profile_storage.py.
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';

async function openMainPage(page) {
  await page.goto('/#style', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

test.afterEach(async ({ page }) => {
  await page.evaluate(async () => {
    await fetch('/api/profiles/ASupprimer', { method: 'DELETE' });
    await fetch('/api/profiles/Repli', { method: 'DELETE' });
  });
});

test('supprimer un thème par l\'interface le retire partout, avec un toast honnête', async ({ page }) => {
  await openMainPage(page);

  // Deux thèmes : celui qu'on supprime est actif, l'autre sert de repli.
  await page.evaluate(async () => {
    const post = (method, url, body) => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    await post('POST', '/api/profiles', { name: 'Repli' });
    await post('POST', '/api/profiles', { name: 'ASupprimer' });
    await window.profileManager.loadProfilesList();
    await window.profileManager.loadProfile('ASupprimer', { quiet: true });
  });

  // Menu « … » de la ligne → Supprimer → confirmation dans la modale.
  await page.locator('#btn-manage-profiles').click();
  const row = page.locator('#profiles-list [data-profile-name="ASupprimer"]');
  await row.locator('.dropdown-toggle').click();
  await row.locator('.dropdown-item:has(.ti-trash)').click();

  const modal = page.locator('#delete-profile-modal');
  await expect(modal).toBeVisible();
  // La modale ne promet plus une action définitive : la Corbeille permet
  // de récupérer le thème quand elle existe.
  await expect(modal.locator('.modal-subtitle')).toHaveText('Le fichier sera envoyé à la Corbeille si possible');
  await page.locator('#btn-confirm-delete').click();
  await expect(modal).toBeHidden();

  // Corbeille désactivée en e2e → la variante « supprimé » du toast.
  await expect(
    page.locator('.gcm-toast.show').filter({ hasText: 'Thème "ASupprimer" supprimé' }).first()
  ).toBeVisible();

  // Le thème a disparu de la liste et du serveur ; le thème actif bascule
  // sur un repli (lequel dépend des thèmes d'exemple du runtime partagé,
  // peu importe — ce qui compte est que ce ne soit plus celui supprimé).
  await expect(page.locator('#profiles-list [data-profile-name="ASupprimer"]')).toHaveCount(0);
  await page.waitForFunction(() => window.profileManager.currentProfile?.name !== 'ASupprimer');
  const gone = await page.evaluate(async () => {
    const response = await fetch('/api/profiles/ASupprimer');
    return response.status;
  });
  expect(gone).toBe(404);
});
