// Écrasement croisé entre pages : deux onglets ouverts sur le même thème —
// ici /parcours et la page principale — ne doivent pas se réécrire l'un
// l'autre les blocs qu'ils ne règlent pas.
//
// Le scénario reproduit le bug d'origine : les deux pages chargent le thème,
// l'utilisateur règle les étapes sur la page Parcours et enregistre, puis
// règle la couleur des points sur la page principale — ouverte AVANT, son
// exemplaire des réglages de parcours est resté celui du chargement — et
// enregistre. Renvoyer le thème entier y réécrivait les réglages de parcours
// tels que chargés : ceux de la première page étaient perdus. La sauvegarde
// n'envoie plus que les feuilles modifiées (profile_diff.mjs), le PUT ne
// fusionne que ce qu'il reçoit : les deux réglages survivent.
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';

async function openMainPage(page) {
  await page.goto('/#style', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function openParcoursPage(page) {
  // Pas de parcours en base : inutile d'attendre mygcflowParcoursLoaded, les
  // contrôles de style existent sans données. Le hash évite le retour forcé
  // sur l'onglet Données.
  await page.goto('/parcours#style', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

// Sortie : thème retiré et références de dernier thème actif remises à
// null — le runtime est partagé, les specs suivantes rechargeraient
// « Partage » au démarrage.
async function cleanUp(page) {
  await page.evaluate(async () => {
    await fetch('/api/profiles/Partage', { method: 'DELETE' });
    await fetch('/api/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ last_profile_uid: null, parcours_last_profile_uid: null }),
    });
  });
}

test('deux onglets sur le même thème : chaque page garde les réglages de l\'autre', async ({ page, context }) => {
  // Thème distinctif posé côté serveur : pastilles de parcours 14, couleur
  // de points #0a0b0c, trait du mode principal #123456.
  await openMainPage(page);
  await page.evaluate(async () => {
    const post = (method, url, body) => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    await post('POST', '/api/profiles', { name: 'Partage' });
    await post('PUT', '/api/profiles/Partage', {
      points: { parcours_style: { size: 14 }, color: '#0a0b0c' },
      trail: { color: '#123456' },
    });
  });

  // Les deux onglets chargent le thème AVANT toute sauvegarde : c'est cet
  // exemplaire figé au chargement que la page principale renvoyait en entier.
  const parcoursPage = page;
  await openParcoursPage(parcoursPage);
  const mainPage = await context.newPage();
  await openMainPage(mainPage);
  for (const tab of [parcoursPage, mainPage]) {
    await tab.evaluate(async () => {
      await window.profileManager.loadProfilesList();
      await window.profileManager.loadProfile('Partage');
    });
  }

  // 1. Page Parcours : taille des étapes 14 → 15 par l'interface, sauvegarde.
  await parcoursPage.locator('a[href="#style"]').click();
  await parcoursPage.locator('a[href="#tabPoints"]').click();
  await parcoursPage.locator('#parcoursStyleSize').fill('15');
  await parcoursPage.locator('#parcoursStyleSize').blur();
  await expect.poll(() => parcoursPage.evaluate(() => window.profileManager?.hasUnsavedChanges)).toBe(true);
  await parcoursPage.locator('#btn-save-profile').click();
  await expect.poll(() => parcoursPage.evaluate(() => window.profileManager?.hasUnsavedChanges)).toBe(false);

  // 2. Page principale, ouverte avant cette sauvegarde : couleur des points,
  // sauvegarde. Son exemplaire de parcours_style.size est resté 14 — le
  // renvoyer réécrirait le réglage fait à l'instant sur l'autre page.
  await mainPage.evaluate(async () => {
    const app = await import('/static/js/index.js');
    app.options.point.center.color = '#a1b2c3';
    window.profileManager.hasUnsavedChanges = true;
    window.profileManager.updateCurrentProfileIndicator();
  });
  await mainPage.locator('#btn-save-profile').click();
  await expect.poll(() => mainPage.evaluate(() => window.profileManager?.hasUnsavedChanges)).toBe(false);

  // Les deux réglages survivent côté serveur — et le trait, que ni l'une ni
  // l'autre n'a touché, est intact.
  const saved = await mainPage.evaluate(async () => (await fetch('/api/profiles/Partage')).json());
  expect(saved.points.parcours_style.size).toBe(15);
  expect(saved.points.color).toBe('#a1b2c3');
  expect(saved.trail.color).toBe('#123456');

  await mainPage.close();
  await cleanUp(parcoursPage);
});

test('une sauvegarde sans modification n\'écrit rien mais éteint la marque', async ({ page }) => {
  // Garde du chemin « diff vide » : charger puis enregistrer sans rien toucher
  // ne doit ni échouer ni laisser la marque « modifications en attente ».
  await openMainPage(page);
  await page.evaluate(async () => {
    await fetch('/api/profiles', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Partage' }),
    });
    await window.profileManager.loadProfilesList();
    await window.profileManager.loadProfile('Partage');
  });

  // Le contenu du fichier avant la sauvegarde vide : il ne doit pas bouger.
  const before = await page.evaluate(async () => (await fetch('/api/profiles/Partage')).json());
  await page.locator('#btn-save-profile').click();
  await expect.poll(() => page.evaluate(() => window.profileManager?.hasUnsavedChanges)).toBe(false);
  const after = await page.evaluate(async () => (await fetch('/api/profiles/Partage')).json());
  expect(after).toEqual(before);

  await cleanUp(page);
});
