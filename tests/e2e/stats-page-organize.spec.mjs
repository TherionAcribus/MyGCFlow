// Page « Statistiques » (/stats, docs/page-statistiques.md) — organisation, exports hors vidéo et présentation.
// Spec issue du découpage de stats-page.spec.mjs ; fixture et hooks communs
// dans stats-page-helpers.mjs.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {
  setupStatsPage, openStats, snapshot, savedDoc, card, cardAction, openWithChart, dashboardAction, HERE,
} from './stats-page-helpers.mjs';

test.describe.configure({ mode: 'serial' });
setupStatsPage();

// ---------------------------------------------------------------------------
// Confort, organisation (lot 5), sorties hors vidéo et présentation
// ---------------------------------------------------------------------------

// Image du tableau entier : la disposition affichée, redessinée dans un PNG
// (en-tête, cartes, graphiques ECharts à la netteté ×2).
const IMAGE_ITEMS = [
  { size: 'S', spec: { id: 'eeee01', groupBy: 'none', view: { chart: 'number' }, goal: { value: 10 } } },
  { size: 'S', spec: { id: 'eeee02', groupBy: 'none', measure: { op: 'max_per_day' }, view: { chart: 'number', record: true } } },
  { size: 'M', spec: { id: 'eeee03', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  { size: 'M', spec: { id: 'eeee04', groupBy: 'cache_type', view: { chart: 'donut' }, filters: { cache_type: ['Multi-cache'] } } },
  { size: 'L', spec: { id: 'eeee05', groupBy: 'dt', view: { chart: 'challenge' } } },
];

test('supprimer, déplacer, dupliquer un graphique', async ({ page, request }) => {
  await openStats(page);
  let cards = (await snapshot(page)).cards;

  await cardAction(page, cards[1].id, 'before');
  let now = (await snapshot(page)).cards;
  expect(now.slice(0, 2).map((c) => c.id)).toEqual([cards[1].id, cards[0].id]);

  await cardAction(page, now[0].id, 'duplicate');
  now = (await snapshot(page)).cards;
  expect(now.length).toBe(9);
  expect(now[1].groupBy).toBe(now[0].groupBy);
  expect(now[1].id).not.toBe(now[0].id);

  const victim = now[2].id;
  await cardAction(page, victim, 'delete');
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(card(page, victim)).toHaveCount(0);
  cards = (await snapshot(page)).cards;
  expect(cards.length).toBe(8);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(8);
});

test('exporter un graphique en image', async ({ page }) => {
  await openStats(page);
  const target = (await snapshot(page)).cards[3];
  const menu = card(page, target.id).locator('.stats-card-menu');
  await menu.locator('[data-bs-toggle="dropdown"]').click();
  // Les sorties sont groupées dans un sous-menu « Exporter » : invisibles
  // tant qu'il n'est pas ouvert, cliquables ensuite.
  await expect(menu.locator('[data-action="export"]')).toBeHidden();
  await menu.locator('.dropdown-submenu > .dropdown-item').click();
  const png = menu.locator('[data-action="export"]');
  await expect(png).toBeVisible();
  const download = page.waitForEvent('download');
  await png.click();
  expect((await download).suggestedFilename()).toBe(`${target.title}.png`);
});

test('les filtres propres sont lisibles sur la carte, sans infobulle', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request,
    { groupBy: 'cache_type', filters: { cache_type: ['Multi-cache'] } });
  const scope = card(page, target.id).locator('.stats-card-scope');
  await expect(scope).toBeVisible();
  await expect(scope).toContainText('Filtres propres');
  await expect(scope).toContainText('Multi-cache');
  expect(errors).toEqual([]);
});

test('« Voir les valeurs » : tableau fidèle au graphique, export CSV', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'cache_type' });
  const shown = (await snapshot(page)).cards[0];
  await cardAction(page, target.id, 'values');
  await expect(page.locator('#statsValuesModal')).toBeVisible();
  const rows = page.locator('#statsValuesTable tbody tr');
  await expect(rows).toHaveCount(shown.keys.length);
  await expect(page.locator('#statsValuesTable')).toContainText('Multi-cache');
  const download = page.waitForEvent('download');
  await page.locator('#btnStatsValuesCsv').click();
  expect((await download).suggestedFilename()).toBe(`${shown.title}.csv`);
  expect(errors).toEqual([]);
});

test('« Comprendre ce chiffre » : source, période et périmètre du calcul', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'cache_type' });
  await cardAction(page, target.id, 'explain');
  await expect(page.locator('#statsExplainModal')).toBeVisible();
  const dl = page.locator('#statsExplainList');
  await expect(dl).toContainText('Mes trouvailles');
  await expect(dl).toContainText('Toute la période');
  await expect(dl).toContainText('enregistrements comptés');
  await expect(dl).toContainText('par type de cache');
  expect(errors).toEqual([]);
});

test('« Comprendre ce chiffre » distingue période du tableau et période propre', async ({ page, request }) => {
  // Le graphique a sa propre période (« Toute la période ») : elle prime sur
  // celle du tableau (« Cette année »).
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'cache_type', periods: [{ kind: 'all' }],
  });
  await page.locator('#statsGlobalPeriod').selectOption({ label: 'Cette année' });
  await cardAction(page, target.id, 'explain');
  const dl = page.locator('#statsExplainList');
  await expect(dl).toContainText('Toute la période');
  await expect(dl).not.toContainText('Cette année');
  expect(errors).toEqual([]);
});

test('« Annuler » restaure la carte supprimée', async ({ page, request }) => {
  const errors = await openStats(page);
  const before = (await snapshot(page)).cards;
  const victim = before[0];
  await cardAction(page, victim.id, 'delete');
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(card(page, victim.id)).toHaveCount(0);
  const undo = page.locator('.gcm-toast.show .gcm-toast-action');
  await expect(undo).toHaveText('Annuler');
  await undo.click();
  const restored = (await snapshot(page)).cards;
  expect(restored.length).toBe(before.length);
  expect(restored[0].id).toBe(victim.id);
  await expect(card(page, victim.id)).toHaveCount(1);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(before.length);
  expect(errors).toEqual([]);
});

test('« réduire les animations » est respecté par les graphiques', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = await openStats(page);
  expect((await snapshot(page)).reduceMotion).toBe(true);
  const durations = await page.evaluate(() => {
    const chart = window.echarts.getInstanceByDom(document.querySelector('.stats-chart'));
    const option = chart.getOption();
    return [option.animationDuration, option.animationDurationUpdate];
  });
  expect(durations).toEqual([0, 0]);
  expect(errors).toEqual([]);
});

test('glisser une carte par sa poignée la déplace', async ({ page, request }) => {
  const errors = await openStats(page);
  const before = (await snapshot(page)).cards.map((c) => c.id);
  // La 3ᵉ carte déposée sur la moitié gauche de la 1ʳᵉ : elle passe devant.
  await card(page, before[2]).locator('.stats-card-grip')
    .dragTo(card(page, before[0]), { targetPosition: { x: 12, y: 60 } });
  await expect.poll(async () => (await snapshot(page)).cards.map((c) => c.id).slice(0, 3))
    .toEqual([before[2], before[0], before[1]]);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[0]?.spec?.id).toBe(before[2]);
  // Plus rien de « glissable » ni de repère d'insertion après le dépôt.
  await expect(page.locator('.stats-card[draggable="true"], .drop-before, .drop-after')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('le coin de la carte change sa largeur et sa hauteur', async ({ page, request }) => {
  await page.setViewportSize({ width: 1400, height: 1000 });
  const errors = await openStats(page);
  const target = (await snapshot(page)).cards[3];
  expect(target).toMatchObject({ size: 'M', heightKey: 'M' });
  const corner = card(page, target.id).locator('.stats-card-resize');
  await corner.scrollIntoViewIfNeeded();
  const box = await corner.boundingBox();
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  // Environ deux colonnes et demie de plus, et vers le bas.
  await page.mouse.move(box.x + 8 + 270, box.y + 8 + 120, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await snapshot(page)).cards[3]).toMatchObject({ size: 'L', heightKey: 'L' });
  expect(Math.round((await snapshot(page)).cards[3].height)).toBe(460);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[3]?.height).toBe('L');
  expect(errors).toEqual([]);
});

test('exporter un graphique en image vectorielle', async ({ page }) => {
  await openStats(page);
  const target = (await snapshot(page)).cards[3];
  const download = page.waitForEvent('download');
  await cardAction(page, target.id, 'export-svg');
  const file = await download;
  expect(file.suggestedFilename()).toBe(`${target.title}.svg`);
  const svg = fs.readFileSync(await file.path(), 'utf-8');
  expect(svg.startsWith('<svg')).toBe(true);
  expect(svg).toContain('2026');
});

test('partager un tableau de bord : export, import, duplication', async ({ page, request }) => {
  const errors = await openStats(page);
  const original = await snapshot(page);

  const download = page.waitForEvent('download');
  await dashboardAction(page, 'export-dashboard');
  const file = await download;
  expect(file.suggestedFilename()).toBe('Mon tableau de bord.json');
  const content = JSON.parse(fs.readFileSync(await file.path(), 'utf-8'));
  expect(content.format).toBe('mygcflow-dashboard');
  expect(content.dashboard.items.length).toBe(original.cards.length);

  // Réimport : un 2ᵉ tableau, identique, devenu actif.
  await page.locator('#statsImportInput').setInputFiles({
    name: 'partage.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content)),
  });
  await expect.poll(async () => (await snapshot(page)).dashboards.length).toBe(2);
  let snap = await snapshot(page);
  expect(snap.dashboard.id).not.toBe(original.dashboard.id);
  expect(snap.cards.map((c) => c.groupBy)).toEqual(original.cards.map((c) => c.groupBy));
  expect(snap.cards[0].id).not.toBe(original.cards[0].id);

  // Un fichier qui n'est pas un tableau de bord : refusé, rien n'est ajouté.
  await page.locator('#statsImportInput').setInputFiles({
    name: 'autre.json', mimeType: 'application/json', buffer: Buffer.from('{"bonjour": 1}'),
  });
  await expect(page.locator('.modal.show, .gcm-toast.show').filter({ hasText: "n'est pas un tableau de bord" }).first()).toBeVisible();
  expect((await snapshot(page)).dashboards.length).toBe(2);

  // Duplication : une copie nommée « (copie) ».
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal.show')).toHaveCount(0);
  await dashboardAction(page, 'duplicate-dashboard');
  await expect.poll(async () => (await snapshot(page)).dashboards.length).toBe(3);
  snap = await snapshot(page);
  expect(snap.dashboard.name).toBe('Mon tableau de bord (copie)');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.length).toBe(3);
  expect(errors).toEqual([]);
});

test('« Exporter » réunit les sorties ; le chevron gère les tableaux', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsShare').click();
  const share = page.locator('#statsShareMenu');
  await expect(share).toBeVisible();
  for (const action of ['print-dashboard', 'image-dashboard', 'copy-image-dashboard',
    'video-dashboard', 'export-dashboard']) {
    await expect(share.locator(`[data-action="${action}"]`)).toBeVisible();
  }
  await page.keyboard.press('Escape');

  // Le titre lui-même ouvre le menu des tableaux : changer, créer, importer
  // et exporter le fichier (côte à côte), supprimer.
  const toggle = page.locator('#btnStatsDashboards');
  await expect(toggle.locator('#statsDashboardName')).toHaveText('Mon tableau de bord');
  await expect(page.locator('#statsDashboardCount')).toBeHidden();
  await toggle.click();
  const manage = page.locator('#statsDashboardMenu');
  await expect(manage).toBeVisible();
  for (const action of ['new-dashboard', 'duplicate-dashboard', 'import-dashboard', 'export-dashboard', 'delete-dashboard']) {
    await expect(manage.locator(`[data-action="${action}"]`)).toBeVisible();
  }
  // Importer et exporter se suivent.
  const actions = await manage.locator('[data-action]').evaluateAll((els) => els.map((el) => el.dataset.action));
  expect(actions.indexOf('export-dashboard')).toBe(actions.indexOf('import-dashboard') + 1);
  expect(await manage.locator('[data-action="print-dashboard"]').count()).toBe(0);

  // Deux tableaux : le titre le dit.
  await manage.locator('[data-action="duplicate-dashboard"]').click();
  await expect(page.locator('#statsDashboardCount')).toHaveText('2 tableaux');
  expect(errors).toEqual([]);
});

test('« Exporter » : les sorties du tableau sont grisées quand il est vide', async ({ page, request }) => {
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Vide', period: { kind: 'all' }, items: [] }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  await page.locator('#btnStatsShare').click();
  const share = page.locator('#statsShareMenu');
  await expect(share).toBeVisible();
  // Les trois sorties : bouton disabled, raison en bulle sur le <li>
  // (un bouton disabled ne montre pas sa propre bulle).
  for (const action of ['image-dashboard', 'copy-image-dashboard', 'video-dashboard']) {
    const button = share.locator(`[data-action="${action}"]`);
    await expect(button).toBeDisabled();
    await expect(button.locator('..')).toHaveAttribute('title', /.+/);
  }
  // Impression et fichier restent utilisables sur un tableau vide.
  await expect(share.locator('[data-action="print-dashboard"]')).toBeEnabled();
  await expect(share.locator('[data-action="export-dashboard"]')).toBeEnabled();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('impression : sans les commandes, et toujours sur fond clair', async ({ page, request }) => {
  await openStats(page);
  const select = page.locator('#appHeaderTheme');
  const original = await select.inputValue();
  try {
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#btnStatsAddChart')).toBeHidden();
    await expect(page.locator('.stats-card-menu').first()).toBeHidden();
    await expect(page.locator('.stats-card').first()).toBeVisible();
    await page.emulateMedia({ media: 'screen' });

    await select.selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  } finally {
    await select.selectOption(original);
    await expect.poll(async () => (await (await request.get('/api/settings')).json()).theme).toBe(original);
  }
});

test('impression : les graphiques différés hors écran sont dessinés', async ({ page, request }) => {
  // Seize cartes XL : seules celles proches de l'écran sont dessinées au
  // chargement ; l'impression doit toutes les produire — sans quoi les
  // cartes jamais défilées sortaient vides sur le papier.
  const items = Array.from({ length: 16 }, (_, i) => ({ size: 'XL', spec: {
    id: (0xaaaa00 + i).toString(16), groupBy: 'year', view: { chart: 'bar' } } }));
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Grand tableau',
    period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  let snap = await snapshot(page);
  expect(snap.cards.filter((c) => c.deferred).length).toBeGreaterThan(0);

  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  snap = await snapshot(page);
  expect(snap.cards.every((c) => !c.deferred)).toBe(true);
  expect(snap.cards.every((c) => c.rendered)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  expect(errors).toEqual([]);
});

test('image du tableau entier : un PNG avec toutes les cartes', async ({ page, request }, testInfo) => {
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items: IMAGE_ITEMS }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  const downloading = page.waitForEvent('download');
  await dashboardAction(page, 'image-dashboard');
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Mon bilan.png');
  const file = testInfo.outputPath('tableau.png');
  await download.saveAs(file);
  const png = fs.readFileSync(file);
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  // Cinq cartes, dont trois graphiques ECharts (les chiffres clés sont du texte).
  expect((await snapshot(page)).image).toMatchObject({ width, height, ratio: 2, cards: 5, charts: 3 });
  // Largeur : celle de la grille affichée, plus les marges, ×2.
  const gridWidth = await page.locator('#statsGrid').evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBe(Math.ceil(gridWidth + 48) * 2);
  // La tuile « Ajouter un graphique », écartée le temps du dessin, revient.
  await expect(page.locator('#statsGrid')).not.toHaveClass(/stats-grid-exporting/);
  await expect(page.locator('#statsGrid .stats-add-tile')).toBeVisible();
  expect(errors).toEqual([]);
});

test("copier l'image du tableau la met dans le presse-papiers", async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items: IMAGE_ITEMS.slice(0, 3) }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  await dashboardAction(page, 'copy-image-dashboard');
  await expect(page.locator('.gcm-toast').filter({ hasText: 'Image du tableau copiée' })).toBeVisible();
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const blob = await item.getType('image/png');
    return { types: item.types, size: blob.size };
  });
  expect(copied.types).toContain('image/png');
  expect(copied.size).toBeGreaterThan(1000);
  expect(errors).toEqual([]);
});

test('tuile image : ajout, modification, présentation, image et vidéo du tableau', async ({ page, request }, testInfo) => {
  test.setTimeout(120_000);
  // L'image envoyée rejoint la bibliothèque de l'onglet Images : retirée en
  // sortie si elle n'y était pas (après le vidage des tableaux, qui la
  // protègent tant qu'une tuile l'utilise).
  const logo = path.join(HERE, 'fixtures', 'logo-opaque.png');
  const library = async () => (await (await request.get('/api/images')).json()).files || [];
  const before = (await library()).map((f) => f.file);
  const items = [{ size: 'M', spec: { id: 'dddd01', groupBy: 'month_of_year', view: { chart: 'bar' }, title: 'Par mois' } }];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  let file = null;
  try {
    // Galerie → « Image » : la fenêtre attend une image avant d'ajouter.
    await page.locator('#btnStatsAddChart').click();
    await page.locator('#statsGalleryList [data-question="image"]').click();
    await expect(page.locator('#statsImageModal')).toBeVisible();
    await expect(page.locator('#statsImageTitle')).toHaveText('Ajouter une image');
    await expect(page.locator('#btnStatsImageSave')).toBeDisabled();
    await page.locator('#statsImageUpload').setInputFiles(logo);
    await expect(page.locator('#statsImageFile')).toHaveValue(/^[0-9a-f]{16}\.\w+$/);
    file = await page.locator('#statsImageFile').inputValue();
    await expect(page.locator('#statsImagePreview img')).toBeVisible();
    await page.locator('#statsImageCaption').fill('Mon club');
    await page.locator('label[for="statsImageFitCover"]').click();
    await expect(page.locator('#statsImagePreview')).toHaveAttribute('data-fit', 'cover');
    await page.locator('#btnStatsImageSave').click();
    await expect(page.locator('#statsImageModal')).toBeHidden();

    // La tuile : dernière du tableau, légende en titre, image chargée.
    await expect.poll(async () => (await snapshot(page)).cards.length).toBe(2);
    const tile = (await snapshot(page)).cards[1];
    expect(tile).toMatchObject({ chart: 'image', title: 'Mon club', unavailable: null });
    await expect.poll(async () => (await snapshot(page)).cards[1].image).toEqual({ file, fit: 'cover', state: 'ready' });
    await expect(card(page, tile.id).locator('.stats-card-title')).toHaveText('Mon club');
    await expect(card(page, tile.id).locator('img')).toHaveCSS('object-fit', 'cover');
    // Enregistrée, et protégée dans la bibliothèque tant qu'elle sert.
    await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[1]?.spec?.view)
      .toEqual({ chart: 'image', image: { file, fit: 'cover' } });
    expect((await library()).find((f) => f.file === file)?.referenced).toBe(true);
    expect((await request.post('/api/images/delete', { data: { file } })).status()).toBe(409);

    // Menu réduit : ni valeurs, ni explication, ni exports.
    await card(page, tile.id).locator('.stats-card-menu [data-bs-toggle="dropdown"]').click();
    const actions = await card(page, tile.id).locator('.stats-card-menu [data-action]')
      .evaluateAll((els) => els.map((el) => el.dataset.action));
    expect(actions).toEqual(['edit', 'duplicate', 'present', 'before', 'after', 'delete']);
    await page.keyboard.press('Escape');

    // Modifier : la fenêtre reprend la tuile ; « Image entière ».
    await cardAction(page, tile.id, 'edit');
    await expect(page.locator('#statsImageTitle')).toHaveText("Modifier l'image");
    await expect(page.locator('#statsImageFile')).toHaveValue(file);
    await expect(page.locator('#statsImageCaption')).toHaveValue('Mon club');
    await page.locator('label[for="statsImageFitContain"]').click();
    await page.locator('#btnStatsImageSave').click();
    await expect.poll(async () => (await snapshot(page)).cards[1].image?.fit).toBe('contain');
    expect((await snapshot(page)).cards[1].id).toBe(tile.id);

    // Présentation depuis la tuile : l'image entière, sa légende en titre.
    await cardAction(page, tile.id, 'present');
    await expect(page.locator('#statsPresent')).toBeVisible();
    await expect(page.locator('#statsPresentTitle')).toHaveText('Mon club');
    await expect(page.locator('#statsPresentBody .stats-present-image img')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#statsPresent')).toBeHidden();

    // Image du tableau : la tuile y est dessinée.
    const downloading = page.waitForEvent('download');
    await dashboardAction(page, 'image-dashboard');
    await (await downloading).saveAs(testInfo.outputPath('tableau-image.png'));
    expect((await snapshot(page)).image).toMatchObject({ cards: 2, charts: 1, images: 1 });

    // Vidéo du tableau : la tuile est un écran comme les autres ; pendant
    // son écran, l'image occupe le cadre (pixels autres que le fond).
    await dashboardAction(page, 'video-dashboard');
    await expect(page.locator('#statsVideoSlidesList .form-check-label')).toHaveText(['Par mois', 'Mon club']);
    await page.locator('#statsVideoDuration').selectOption('4');
    await page.locator('#statsVideoSize').selectOption('hd');
    await page.locator('#btnStatsVideoPreview').click();
    await expect(page.locator('#statsVideoStatus')).toContainText('graphique 2 / 2', { timeout: 15_000 });
    const stage = page.locator('#statsVideoStage canvas');
    await expect.poll(() => stage.evaluate((c) => {
      const g = c.getContext('2d');
      const [r, gr, b] = g.getImageData(4, 4, 1, 1).data;
      const data = g.getImageData(0, Math.round(c.height * 0.3), c.width, Math.round(c.height * 0.4)).data;
      let other = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - gr) + Math.abs(data[i + 2] - b) > 30) other++;
      }
      return other;
    }), { timeout: 4_000 }).toBeGreaterThan(50_000);
    await page.locator('#btnStatsVideoStopPreview').click();
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();

    // Dupliquer puis supprimer (une image sans légende : « cette image »).
    await cardAction(page, tile.id, 'duplicate');
    await expect.poll(async () => (await snapshot(page)).cards.length).toBe(3);
    const copy = (await snapshot(page)).cards[2];
    expect(copy).toMatchObject({ chart: 'image', title: 'Mon club' });
    expect(copy.id).not.toBe(tile.id);
    await cardAction(page, copy.id, 'delete');
    await expect(page.locator('.gcm-confirm-modal')).toContainText("Supprimer l'image « Mon club » ?");
    await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
    await expect(card(page, copy.id)).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await request.delete('/api/dashboards');
    if (file && !before.includes(file)) await request.post('/api/images/delete', { data: { file } });
  }
});

test('tuile image : une image retirée de la bibliothèque est signalée', async ({ page, request }) => {
  // Fichier au bon format mais absent : la tuile le dit (pas d'image cassée),
  // et la présentation comme la vidéo la gardent.
  const items = [
    { size: 'S', spec: { id: 'dddd01', view: { chart: 'image', image: { file: 'ffffffffffffffff.png' } }, title: 'Partie' } },
    { size: 'M', spec: { id: 'dddd02', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  await expect.poll(async () => (await snapshot(page)).cards[0].image?.state).toBe('missing');
  await expect(card(page, 'dddd01').locator('.stats-card-unavailable')).toContainText('Image introuvable');
  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoSlidesList .form-check-label')).toHaveCount(2);
  await expect(page.locator('#statsVideoSlidesList .form-check-label').first()).toHaveText('Partie');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('présentation : un graphique par écran, clavier, défilement automatique, sortie', async ({ page }) => {
  const errors = await openStats(page);
  const cards = (await snapshot(page)).cards;
  const present = async () => (await snapshot(page)).presentation;

  await page.locator('#btnStatsPresent').click();
  const screen = page.locator('#statsPresent');
  await expect(screen).toBeVisible();
  await expect.poll(async () => (await present())?.drawn).toBe(true);
  let state = await present();
  expect(state).toMatchObject({ index: 0, count: cards.length, chartId: cards[0].id, auto: false });
  await expect(page.locator('#statsPresentTitle')).toHaveText(cards[0].title);
  await expect(page.locator('#statsPresentCount')).toHaveText(`1 / ${cards.length}`);
  await expect(page.locator('#btnStatsPresentPrev')).toBeDisabled();
  // Chiffre clé en grand.
  await expect(page.locator('#statsPresentBody .stats-number-value')).toHaveText('6');

  // Clavier : suivant, dernier, précédent.
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await present()).index).toBe(1);
  await page.keyboard.press('End');
  await expect.poll(async () => (await present()).index).toBe(cards.length - 1);
  await expect(page.locator('#btnStatsPresentNext')).toBeDisabled();
  await expect(page.locator('#statsPresentBody .stats-chart')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await present()).index).toBe(cards.length - 2);

  // Défilement automatique (5 s), en boucle ; commandes masquées sans
  // mouvement de souris.
  await page.locator('#statsPresentDelay').selectOption('5');
  await page.locator('#btnStatsPresentPlay').click();
  await expect(page.locator('#btnStatsPresentPlay')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await present()).index, { timeout: 8_000 }).toBe(cards.length - 1);
  await expect.poll(async () => (await present()).idle).toBe(true);
  await expect.poll(async () => (await present()).index, { timeout: 8_000 }).toBe(0);
  await page.mouse.move(200, 200);
  await expect.poll(async () => (await present()).idle).toBe(false);

  // Échap : la page revient telle quelle.
  await page.keyboard.press('Escape');
  await expect(screen).toBeHidden();
  expect(await present()).toBeNull();
  await expect(page.locator('.stats-card')).toHaveCount(cards.length);

  // Depuis le menu d'une carte : la présentation commence par elle.
  await cardAction(page, cards[3].id, 'present');
  await expect(screen).toBeVisible();
  await expect.poll(async () => (await present())?.chartId).toBe(cards[3].id);
  await page.locator('#btnStatsPresentExit').click();
  await expect(screen).toBeHidden();
  expect(errors).toEqual([]);
});
