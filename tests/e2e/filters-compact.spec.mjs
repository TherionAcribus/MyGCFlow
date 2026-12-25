// Filtres compacts : toutes les listes multi-sélection démarrent décochées —
// vide = neutre (aucune restriction), on coche les valeurs à GARDER. Le
// contrôle fermé n'affiche qu'un résumé compact (pastille du premier
// libellé + « +n », placeholder sinon) ; un bouton « Retirer le filtre »
// apparaît à droite du champ actif. La liste des noms reste accessible en
// tooltip sur le contrôle fermé.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { openDataSubTab } from './data-subtabs.mjs';
import { importGpx } from './gpx-import.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds.gpx');

// Les prédicats de waitForFunction doivent rester SYNCHRONES : une fonction
// async retourne une Promise, que Playwright interprète comme une valeur
// truthy — le wait résoudrait immédiatement, sans attendre la condition.
async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
}

async function importFixture(page) {
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });
}

const typeControl = page => page.locator('#selectType').evaluate(el => {
  const c = el.tomselect.control;
  return { summary: c.dataset.summary, more: c.dataset.more, title: c.title };
});

// Ouvre le menu Tom Select d'un select puis clique une option par sa valeur.
async function pickOption(page, selectId, value) {
  await page.locator(`#${selectId}`).evaluate(el => el.tomselect.open());
  await page.locator(`.filter-field:has(#${selectId}) .ts-dropdown .option[data-value="${value}"]`).click();
}

test('filtres compacts : neutre au départ, pastille nommée, effacement au clavier', async ({ page, request }) => {
  // Runtime partagé : repartir d'une base vide puis importer le fixture rend
  // le test indépendant de l'ordre d'exécution des specs.
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();

  await openReadyApp(page);
  await dismissFirstUseModal(page);
  await importFixture(page);
  // Les filtres vivent dans le sous-onglet « Filtres & affichage ».
  await openDataSubTab(page, 'filters');

  // Neutre au départ : rien de coché, le placeholder s'affiche, aucune
  // ligne d'actions ni bouton d'effacement visible.
  for (const sel of ['Type', 'Container', 'Difficulty', 'Terrain']) {
    const field = page.locator(`.filter-field:has(#select${sel})`);
    await expect(field.locator('.filter-actions')).toHaveCount(0);
    await expect(field.locator('.filter-clear')).toBeHidden();
    await expect(field.locator('.ts-wrapper')).not.toHaveClass(/filter-active/);
  }
  expect((await typeControl(page)).summary).toBe('Filtrer par type de cache');
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6');

  // Cocher « Traditional Cache » : filtre actif, pastille nommée, bouton
  // d'effacement visible.
  await pickOption(page, 'selectType', 'Traditional Cache');
  await expect(page.locator('#filtersCounter')).toContainText('3 / 6', { timeout: 15_000 });
  expect((await typeControl(page)).summary).toBe('Traditional Cache');
  expect((await typeControl(page)).more).toBe('');
  const clear = page.locator('.filter-field:has(#selectType) .filter-clear');
  await expect(clear).toBeVisible();

  // Un deuxième type : pastille + compteur « +1 », tooltip des deux noms.
  await pickOption(page, 'selectType', 'Multi-cache');
  await expect(page.locator('#filtersCounter')).toContainText('5 / 6', { timeout: 15_000 });
  const two = await typeControl(page);
  expect(two.summary).toBe('Traditional Cache');
  expect(two.more).toBe('+1');
  expect(two.title).toContain('Traditional Cache');
  expect(two.title).toContain('Multi-cache');

  // Effacement au clavier : le bouton natif est atteint par Tab depuis le
  // contrôle fermé et se déclenche sur Entrée — retour au neutre.
  const control = page.locator('.filter-field:has(#selectType) .ts-control');
  await control.focus();
  for (let i = 0; i < 3 && !(await clear.evaluate(el => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(clear).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
  expect((await typeControl(page)).summary).toBe('Filtrer par type de cache');
  await expect(clear).toBeHidden();

  // L'effacement est propre au champ : un autre filtre actif survit —
  // « Micro » seul (GCE2E001) garde le compteur à 1.
  await pickOption(page, 'selectType', 'Traditional Cache');
  await pickOption(page, 'selectContainer', 'Micro');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 6', { timeout: 15_000 });
  await control.focus();
  for (let i = 0; i < 3 && !(await clear.evaluate(el => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(clear).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 6', { timeout: 15_000 });
  // « Micro » n'est pas décoché : le critère taille reste actif.
  const containerSummary = await page.locator('#selectContainer')
    .evaluate(el => el.tomselect.control.dataset.summary);
  expect(containerSummary).toBe('Micro');
});

test('filtres compacts : champ et bouton d\'effacement restent dans le cadre à toute largeur', async ({ page, request }) => {
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();

  await openReadyApp(page);
  await dismissFirstUseModal(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  // Deux types cochés — la pastille + « +1 » et le bouton doivent rester
  // dans le champ, sans débordement ni erreur console.
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await pickOption(page, 'selectType', 'Event Cache');
  await pickOption(page, 'selectType', 'Traditional Cache');

  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const control = page.locator('.filter-field:has(#selectType) .ts-control');
    const clear = page.locator('.filter-field:has(#selectType) .filter-clear');
    await expect(clear).toBeVisible();
    const box = await control.boundingBox();
    const clearBox = await clear.boundingBox();
    const fieldBox = await page.locator('.filter-field:has(#selectType)').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(fieldBox.x - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(fieldBox.x + fieldBox.width + 1);
    // Pastille + « +1 » sur UNE ligne : le contrôle ne s'étire pas en
    // hauteur même avec un libellé long (flex-wrap: nowrap).
    expect(box.height).toBeLessThanOrEqual(48);
    // Le bouton vit à droite du contrôle, dans le champ.
    expect(clearBox.x).toBeGreaterThanOrEqual(box.x + box.width - 2);
    expect(clearBox.x + clearBox.width).toBeLessThanOrEqual(fieldBox.x + fieldBox.width + 1);
    expect(clearBox.width).toBeGreaterThanOrEqual(24);
    // Effaçable au clavier : le bouton natif est dans l'ordre de tabulation
    // (tabIndex 0) et déclenchable sur Entrée — couvert par le test dédié.
    expect(await clear.evaluate(el => el.tabIndex)).toBe(0);
  }
  expect(errors).toEqual([]);
});

test('les options des filtres affichent leur nombre de découvertes', async ({ page, request }) => {
  // Runtime partagé : repartir d'une base vide puis importer le fixture rend
  // le test indépendant de l'ordre d'exécution des specs.
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();

  await openReadyApp(page);
  await dismissFirstUseModal(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  // Répartition réelle de my-finds.gpx : Traditional Cache ×3, Multi-cache ×2,
  // Event Cache ×1 ; côté tailles Other ×2 et une de chaque autre.
  await page.locator('#selectType').evaluate(el => el.tomselect.open());
  const typeDropdown = page.locator('.filter-field:has(#selectType) .ts-dropdown');
  const typeOption = value => typeDropdown.locator(`.option[data-value="${value}"]`);
  await expect(typeOption('Traditional Cache')).toContainText('Traditional Cache (3)');
  await expect(typeOption('Multi-cache')).toContainText('Multi-cache (2)');
  await expect(typeOption('Event Cache')).toContainText('Event Cache (1)');

  // Les types absents des données ne sont plus proposés du tout : la liste
  // est l'inventaire réel du jeu, pas le catalogue canonique complet.
  await expect(typeOption('Letterbox Hybrid')).toHaveCount(0);
  await expect(page.locator('#selectType option[value="Letterbox Hybrid"]')).toHaveCount(0);
  expect(await page.locator('#selectType').evaluate(el =>
    Array.from(el.options).filter(o => !o.disabled && o.value).map(o => o.value)))
    .toEqual(['Traditional Cache', 'Multi-cache', 'Event Cache']);
  // Les valeurs reconnues restent rangées dans les groupes canoniques du
  // panneau (la reconstruction dynamique n'aplatit pas la liste).
  expect(await page.locator('#selectType').evaluate(el =>
    Array.from(el.querySelectorAll('optgroup')).map(g => g.label)))
    .toEqual(['Caches classiques', 'Events']);

  // Sélection partielle : la dimension est retirée de son propre comptage
  // à facettes (cocher ajoute) — « Traditional Cache (3) » survit donc au
  // cochage d'Event Cache (le menu reste ouvert, closeAfterSelect).
  const event = typeOption('Event Cache');
  await event.click();
  await expect.poll(async () => (await typeControl(page)).summary).toBe('Event Cache');
  await expect(typeOption('Traditional Cache')).toContainText('Traditional Cache (3)');
  await expect(event).toContainText('Event Cache (1)');
  await event.click();
  await expect.poll(async () => (await typeControl(page)).summary).toBe('Filtrer par type de cache');

  // Même rendu sur un autre select à options fixes (#selectContainer).
  await page.locator('#selectContainer').evaluate(el => el.tomselect.open());
  const containerDropdown = page.locator('.filter-field:has(#selectContainer) .ts-dropdown');
  await expect(containerDropdown.locator('.option[data-value="Other"]')).toContainText('Other (2)');
  await expect(containerDropdown.locator('.option[data-value="Regular"]')).toContainText('Regular (1)');
  await expect(containerDropdown.locator('.option[data-value="Not chosen"]')).toHaveCount(0);
});

test('compteurs à facettes : cocher une dimension restreint les compteurs des autres', async ({ page, request }) => {
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();

  await openReadyApp(page);
  await dismissFirstUseModal(page);
  await importFixture(page);
  await openDataSubTab(page, 'filters');

  // Somme des compteurs « (n) » du menu difficulté : toute cache du jeu
  // porte une difficulté — sans filtre, les 6 trouvailles sont couvertes.
  const diffCounts = page.locator('.filter-field:has(#selectDifficulty) .ts-dropdown .option .filter-option-count');
  const sumDiff = async () => (await diffCounts.allTextContents())
    .map(s => parseInt(s.replace(/[^0-9]/g, ''), 10) || 0)
    .reduce((a, b) => a + b, 0);
  await page.locator('#selectDifficulty').evaluate(el => el.tomselect.open());
  await expect.poll(sumDiff).toBe(6);

  // Type « Traditional Cache » coché : la difficulté ne compte plus que les
  // 3 traditionnelles — le critère type croise les autres facettes.
  await pickOption(page, 'selectType', 'Traditional Cache');
  await expect.poll(async () => (await typeControl(page)).summary).toBe('Traditional Cache');
  await expect.poll(sumDiff).toBe(3);

  // Les compteurs du type lui-même sont inchangés : la dimension est retirée
  // de son propre comptage — « Multi-cache (2) » annonce ce que son cochage
  // ajouterait, pas ce qui reste affiché.
  await page.locator('#selectType').evaluate(el => el.tomselect.open());
  const typeDropdown = page.locator('.filter-field:has(#selectType) .ts-dropdown');
  await expect(typeDropdown.locator('.option[data-value="Multi-cache"]')).toContainText('Multi-cache (2)');
  await expect(typeDropdown.locator('.option[data-value="Event Cache"]')).toContainText('Event Cache (1)');

  // Décochage : retour aux compteurs de l'univers complet.
  await typeDropdown.locator('.option[data-value="Traditional Cache"]').click();
  await expect.poll(async () => (await typeControl(page)).summary).toBe('Filtrer par type de cache');
  await expect.poll(sumDiff).toBe(6);
});

test('export de la sélection : GPX filtré téléchargé, bouton suivant le compteur', async ({ page, request }) => {
  // Runtime partagé : repartir d'une base vide puis importer le fixture rend
  // le test indépendant de l'ordre d'exécution des specs.
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();

  await openReadyApp(page);
  await dismissFirstUseModal(page);

  // Base vide : le bouton est désactivé (rien à exporter).
  const btnExport = page.locator('#btnExportSelection');
  await expect(btnExport).toBeDisabled();

  await importFixture(page);
  await openDataSubTab(page, 'filters');
  await expect(btnExport).toBeEnabled();

  // Sélection réduite à une seule cache via la recherche : l'export ne doit
  // contenir que ce qui est affiché (même ensemble que le compteur).
  await page.locator('#inputFilterSearch').fill('GCE2E001');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 6', { timeout: 15_000 });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    btnExport.click(),
    page.locator('#exportSelectionGpx').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^mygcflow-selection-\d{4}-\d{2}-\d{2}\.gpx$/);
  const gpx = fs.readFileSync(await download.path(), 'utf8');
  expect(gpx).toContain('creator="MyGCFlow"');
  expect((gpx.match(/<wpt /g) || [])).toHaveLength(1);
  expect(gpx).toContain('<name>GCE2E001</name>');
  expect(gpx).toContain('<urlname>Traditionnelle 1</urlname>');
  expect(gpx).not.toContain('GCE2E002');

  // Filtre restrictif : sélection retombée à 0 → re-désactivé.
  await page.locator('#inputFilterSearch').fill('aucune-correspondance');
  await expect(page.locator('#filtersCounter')).toContainText('0 / 6', { timeout: 15_000 });
  await expect(btnExport).toBeDisabled();
});


// Pastille du sous-onglet « Filtres & affichage » (#dataFiltersTabDot) :
// même condition que data-filters-active sur #filterPanel — un filtre qui
// sort de l'état neutre l'allume, « Réinitialiser tous les filtres »
// l'éteint.
test('la pastille « Filtres » suit l\'activation puis la réinitialisation d\'un filtre', async ({ page, request }) => {
  const res = await request.post('/clear_database');
  expect(res.ok()).toBeTruthy();

  await openReadyApp(page);
  await dismissFirstUseModal(page);
  await importFixture(page);

  // Aucun filtre actif : la pastille du bouton de sous-onglet est masquée.
  const dot = page.locator('#dataFiltersTabDot');
  await expect(dot).toBeHidden();
  await expect(page.locator('#filterPanel')).not.toHaveAttribute('data-filters-active', '');

  // La recherche est un filtre : la pastille s'allume dès le premier
  // caractère — elle vit sur le bouton, visible pane ouvert ou fermé.
  await openDataSubTab(page, 'filters');
  await page.locator('#inputFilterSearch').fill('GCE2E001');
  await expect(page.locator('#filtersCounter')).toContainText('1 / 6', { timeout: 15_000 });
  await expect(page.locator('#filterPanel')).toHaveAttribute('data-filters-active', '');
  await expect(dot).toBeVisible();
  await openDataSubTab(page, 'sources');
  await expect(dot).toBeVisible();

  // Retour au sous-onglet puis reset global : la pastille s'éteint avec le
  // marqueur.
  await openDataSubTab(page, 'filters');
  await page.locator('#btnResetAllFilters').click();
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 15_000 });
  await expect(page.locator('#filterPanel')).not.toHaveAttribute('data-filters-active', '');
  await expect(dot).toBeHidden();
});
