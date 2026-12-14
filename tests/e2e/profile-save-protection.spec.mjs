// Protection de la sauvegarde contre une lecture des réglages en échec.
//
// loadCurrentSettings() peut échouer (une donnée inattendue dans la chaîne
// de sérialisation). Le catch y posait autrefois des valeurs par défaut
// codées en dur — sans rapport ni avec le thème ni avec l'état affiché — et
// la sauvegarde suivante les écrivait dans le thème. Désormais la lecture
// en échec vaut null et la sauvegarde refuse d'écrire : rien ne part au
// serveur, l'utilisateur est averti et la marque « modifications en attente »
// reste allumée (son travail n'est pas enregistré, c'est la vérité).
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';

async function openMainPage(page) {
  await page.goto('/#style', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function cleanUp(page) {
  await page.evaluate(async () => {
    await fetch('/api/profiles/Protege', { method: 'DELETE' });
    await fetch('/api/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ last_profile_uid: null }),
    });
  });
}

test('une lecture des réglages en échec annule la sauvegarde sans rien écrire', async ({ page }) => {
  await openMainPage(page);

  // Thème posé et chargé, couleur #0a0b0c enregistrée côté serveur.
  await page.evaluate(async () => {
    const post = (method, url, body) => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    await post('POST', '/api/profiles', { name: 'Protege' });
    await post('PUT', '/api/profiles/Protege', { points: { color: '#0a0b0c' } });
    await window.profileManager.loadProfilesList();
    await window.profileManager.loadProfile('Protege');
  });

  // L'utilisateur modifie la couleur — non enregistrée à ce stade.
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    app.options.point.center.color = '#a1b2c3';
    window.profileManager.hasUnsavedChanges = true;
    window.profileManager.updateCurrentProfileIndicator();
  });

  // Sabotage de la chaîne de sérialisation : lire pkg.options.point lève —
  // ce que n'importe quelle donnée inattendue peut provoquer dans un
  // normaliseur. loadCurrentSettings() doit échouer, pas inventer des défauts.
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    Object.defineProperty(app.options, 'point', {
      get() { throw new Error('donnée inattendue'); },
      configurable: true,
    });
  });

  // Sauvegarde demandée : aucun PUT ne part, le toast l'annonce, la marque
  // « modifications en attente » reste allumée — le travail n'est pas écrit.
  await page.locator('#btn-save-profile').click();
  await expect(page.locator('.gcm-toast.show', { hasText: 'Lecture des réglages impossible' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.profileManager?.hasUnsavedChanges)).toBe(true);

  // Le thème côté serveur n'a pas bougé : ni la couleur modifiée (normale —
  // la sauvegarde a été annulée), ni surtout des valeurs par défaut.
  const saved = await page.evaluate(async () => (await fetch('/api/profiles/Protege')).json());
  expect(saved.points.color).toBe('#0a0b0c');

  await cleanUp(page);
});

test('la sauvegarde redevient possible quand la lecture reprend', async ({ page }) => {
  await openMainPage(page);
  await page.evaluate(async () => {
    await fetch('/api/profiles', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Protege' }),
    });
    await window.profileManager.loadProfilesList();
    await window.profileManager.loadProfile('Protege');
  });

  // Sabotage réversible, puis réparation : l'échec n'est pas collant, la
  // sauvegarde suivante écrit l'état réel.
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    const original = Object.getOwnPropertyDescriptor(app.options, 'point');
    window.__restorePoint = () => Object.defineProperty(app.options, 'point', original);
    Object.defineProperty(app.options, 'point', {
      get() { throw new Error('donnée inattendue'); },
      configurable: true,
    });
  });
  await page.locator('#btn-save-profile').click();
  await expect(page.locator('.gcm-toast.show', { hasText: 'Lecture des réglages impossible' })).toBeVisible();

  await page.evaluate(async () => {
    window.__restorePoint();
    const app = await import('/static/js/index.js');
    app.options.point.center.color = '#a1b2c3';
    window.profileManager.hasUnsavedChanges = true;
  });
  await page.locator('#btn-save-profile').click();
  await expect.poll(() => page.evaluate(() => window.profileManager?.hasUnsavedChanges)).toBe(false);

  const saved = await page.evaluate(async () => (await fetch('/api/profiles/Protege')).json());
  expect(saved.points.color).toBe('#a1b2c3');

  await cleanUp(page);
});
