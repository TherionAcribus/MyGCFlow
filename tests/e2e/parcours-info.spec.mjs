// Page Parcours : fiche des caches (nom, D/T, propriétaire, PF) à côté des
// étapes ou dans un cartouche, réglée dans l'onglet Style › Fiches (bloc du
// thème points.parcours_info, parcours_info.mjs, docs/parcours.md).
//
// Réglages posés en mémoire par l'interface, thème jamais enregistré : rien à
// remettre en sortie hormis les données et la caméra (cleanUp).
import { expect, test } from './base-test.mjs';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  snapshot,
  openFromList,
} from './parcours-helpers.mjs';

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  await createWeekend(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  return snapshot(page);
}

async function openInfoTab(page) {
  await page.locator('a[href="#style"]').click();
  await page.locator('a[href="#tabParcoursInfo"]').click();
  await expect(page.locator('#parcoursInfo')).toBeVisible();
}

const info = async (page) => (await snapshot(page)).info;

async function playUntil(page, predicate) {
  await expect.poll(async () => predicate((await info(page)).play), { timeout: 30_000, intervals: [100] })
    .toBe(true);
}

async function stopPlayback(page) {
  await page.locator('#btnQuickStop').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(false);
}

async function stopPoint(page, key) {
  const pixel = (await snapshot(page)).stopPixels[key];
  const box = await page.locator('.ol-viewport').boundingBox();
  return { x: box.x + pixel[0], y: box.y + pixel[1] };
}

async function clickStop(page, key) {
  const { x, y } = await stopPoint(page, key);
  await page.mouse.click(x, y);
  const bubble = page.locator(`#gcPopup.is-visible .parcours-bubble[data-stop-key="${key}"]`);
  await expect(bubble).toBeVisible();
  return bubble;
}

test('défauts : fiche coupée, sous-onglet Fiches avec ses quatre designs', async ({ page }) => {
  const errors = collectErrors(page);
  const snap = await openReady(page);
  expect(snap.info.settings).toMatchObject({ near: 'none', fixed: 'none', name: true, dt: true, owner: false, favorites: true, design: 'card' });
  expect(snap.info.rest.near).toEqual([]);
  await openInfoTab(page);
  await expect(page.locator('#parcoursInfo [data-info-design]')).toHaveCount(4);
  await expect(page.locator('#parcoursInfo [data-info-design="card"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#parcoursInfoOffHint')).toBeVisible();
  await expect(page.locator('#parcoursInfoEmptyHint')).toBeHidden();
  // Les deux notions de points favoris sont distinguées dans les libellés.
  await expect(page.locator('#parcoursInfo')).toContainText('Points favoris reçus par la cache');
  await expect(page.locator('#parcoursInfoFilter option[value="favorites"]')).toHaveText("Celles où j'ai donné un point favori");
  await expect(page.locator('#parcoursInfo')).toContainText('totaux relevés à la collecte');
  // Coupée, mais le sous-onglet ouvert épingle une fiche d'exemple.
  await expect.poll(async () => (await info(page)).rest.preview).not.toBeNull();
  const pinned = (await info(page)).rest;
  expect(pinned.near).toEqual([pinned.preview]);
  // Coupée par défaut : l'interrupteur est levé.
  await expect(page.locator('#parcoursInfoOn')).not.toBeChecked();
  // Les vignettes sont dessinées (canevas non vide).
  await expect.poll(() => page.locator('#parcoursInfo [data-info-design="tag"] canvas').evaluate((canvas) => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) return true;
    return false;
  })).toBe(true);

  await page.locator('#parcoursInfo [data-info-design="banner"]').click();
  await expect.poll(async () => (await info(page)).settings.design).toBe('banner');
  await expect(page.locator('#parcoursInfo [data-info-design="banner"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#parcoursInfo [data-info-design="card"]')).toHaveAttribute('aria-pressed', 'false');
  // Bandeau : le fond prend la couleur d'accent et le texte s'y adapte —
  // les couleurs de texte et de fond sont grisées, pas les autres designs.
  await expect(page.locator('#parcoursInfoTextColor')).toBeDisabled();
  await expect(page.locator('#parcoursInfoBackgroundColor')).toBeDisabled();
  await page.locator('#parcoursInfo [data-info-design="card"]').click();
  await expect(page.locator('#parcoursInfoTextColor')).toBeEnabled();
  await expect(page.locator('#parcoursInfoBackgroundColor')).toBeEnabled();
  // La taille du texte se juge dans la vignette : la fiche y est à sa taille
  // réelle, réduite seulement si elle déborde — grande taille, fiche
  // dessinée plus large (plafonnée par la largeur de la vignette).
  const drawnSpan = () => page.locator('#parcoursInfo [data-info-design="card"] canvas').evaluate((canvas) => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let minX = canvas.width;
    let maxX = 0;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        if (data[(y * canvas.width + x) * 4 + 3] > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    return maxX - minX;
  });
  await page.locator('#parcoursInfoSize').fill('9');
  await expect.poll(async () => (await info(page)).settings.size).toBe(9);
  const small = await drawnSpan();
  await page.locator('#parcoursInfoSize').fill('28');
  await expect.poll(async () => (await info(page)).settings.size).toBe(28);
  const large = await drawnSpan();
  expect(large).toBeGreaterThan(small * 1.2);

  // Nom sur deux lignes : la case écrit le réglage du thème.
  await expect(page.locator('#parcoursInfoTwoLines')).not.toBeChecked();
  await page.locator('#parcoursInfoTwoLines').check();
  await expect.poll(async () => (await info(page)).settings.two_lines).toBe(true);
  await page.locator('#parcoursInfoTwoLines').uncheck();
  await expect.poll(async () => (await info(page)).settings.two_lines).toBe(false);
  expect(errors).toEqual([]);
});

test('préréglages de contenu : minimal, standard, complet et combinaison personnalisée', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);

  const keys = ['name', 'dt', 'owner', 'favorites', 'code', 'type', 'container', 'placed', 'corrected', 'finds', 'step', 'weather'];
  const content = async () => {
    const settings = (await info(page)).settings;
    return Object.fromEntries(keys.map((key) => [key, settings[key]]));
  };
  const minimal = { name: true, dt: false, owner: false, favorites: false, code: false, type: false, container: false, placed: false, corrected: false, finds: false, step: false, weather: false };
  const standard = { name: true, dt: true, owner: false, favorites: true, code: false, type: false, container: false, placed: false, corrected: false, finds: false, step: false, weather: false };
  const complete = { name: true, dt: true, owner: true, favorites: true, code: true, type: true, container: true, placed: true, corrected: true, finds: true, step: true, weather: true };
  const preset = (name) => page.locator(`#parcoursInfo [data-info-preset="${name}"]`);

  await expect.poll(content).toEqual(standard);
  await expect(preset('minimal')).toHaveAttribute('aria-pressed', 'false');
  await expect(preset('standard')).toHaveAttribute('aria-pressed', 'true');
  await expect(preset('complete')).toHaveAttribute('aria-pressed', 'false');

  await page.locator('#parcoursInfoPlaces').check();
  await expect.poll(async () => (await info(page)).settings.places).toBe(true);
  await preset('complete').click();
  await expect.poll(content).toEqual(complete);
  await expect(preset('complete')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await info(page)).settings.places).toBe(true);
  await expect(page.locator('#parcoursInfoOwner')).toBeChecked();
  await expect(page.locator('#parcoursInfoStep')).toBeChecked();

  await preset('minimal').click();
  await expect.poll(content).toEqual(minimal);
  await expect(preset('minimal')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await info(page)).settings.places).toBe(true);
  await expect(page.locator('#parcoursInfoDt')).not.toBeChecked();
  await expect(page.locator('#parcoursInfoName')).toBeChecked();

  await page.locator('#parcoursInfoOwner').check();
  await expect.poll(async () => (await info(page)).settings.owner).toBe(true);
  await expect(preset('minimal')).toHaveAttribute('aria-pressed', 'false');
  await expect(preset('standard')).toHaveAttribute('aria-pressed', 'false');
  await expect(preset('complete')).toHaveAttribute('aria-pressed', 'false');

  await preset('standard').click();
  await expect.poll(content).toEqual(standard);
  await expect(preset('standard')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await info(page)).settings.places).toBe(true);
  expect(errors).toEqual([]);
});

test('contraste : avertissement selon les couleurs, l’opacité et le design', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);

  const hint = page.locator('#parcoursInfoContrastHint');
  await expect(hint).toBeHidden();
  await page.locator('#parcoursInfoTextColor').fill('#ffff00');
  await expect.poll(async () => (await info(page)).settings.text_color).toBe('#ffff00');
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('fonds clairs et sombres');
  await expect(hint).toContainText('4,5:1');

  await page.locator('#parcoursInfoTextColor').fill('#212529');
  await expect.poll(async () => (await info(page)).settings.text_color).toBe('#212529');
  await expect(hint).toBeHidden();

  await page.locator('#parcoursInfoBackgroundOpacity').fill('0');
  await expect.poll(async () => (await info(page)).settings.background_opacity).toBe(0);
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('fond sombre');
  await expect(hint).not.toContainText('fonds clairs et sombres');

  await page.locator('#parcoursInfoTextColor').fill('#ffff00');
  await expect.poll(async () => (await info(page)).settings.text_color).toBe('#ffff00');
  await page.locator('#parcoursInfo [data-info-design="banner"]').click();
  await expect.poll(async () => (await info(page)).settings.design).toBe('banner');
  await expect(hint).toBeHidden();
  await page.locator('#parcoursInfo [data-info-design="tag"]').click();
  await expect.poll(async () => (await info(page)).settings.design).toBe('tag');
  await expect(hint).toBeVisible();
  expect(errors).toEqual([]);
});

test('champs additionnels : taille, date de pose et coordonnées corrigées dans la fiche', async ({ page }) => {
  const errors = collectErrors(page);
  await page.route('**/api/parcours/*/inputs', async (route) => {
    const body = await (await route.fetch()).json();
    for (const stop of body.days.flatMap((day) => day.stops)) {
      if (stop.kind === 'find' || stop.kind === 'dnf') Object.assign(stop, { container: 'Small', placedDate: '2011-06-18', posSource: 'corrected' });
    }
    await route.fulfill({ json: body });
  });
  await openReady(page);
  await openInfoTab(page);

  const contents = async () => Object.values((await info(page)).cache.contents || {}).filter(Boolean);
  for (const id of ['#parcoursInfoContainer', '#parcoursInfoPlaced', '#parcoursInfoCorrected']) await page.locator(id).check();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ container: true, placed: true, corrected: true });
  await expect.poll(async () => (await contents()).some((content) => content.container === 'Small'
    && content.placedDate === '2011-06-18' && content.corrected === true)).toBe(true);

  await page.locator('#parcoursInfoCorrected').uncheck();
  await expect.poll(async () => (await info(page)).settings.corrected).toBe(false);
  await expect.poll(async () => (await contents()).some((content) => content.corrected === true)).toBe(false);
  await expect.poll(async () => (await contents()).some((content) => content.container === 'Small' && content.placedDate === '2011-06-18')).toBe(true);
  expect(errors).toEqual([]);
});

test('chiffres manquants : bandeau, cases concernées et accès à la collecte', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);

  // Fixture sans fiches relues : les cinq caches manquent les deux chiffres.
  expect((await info(page)).facts).toEqual({ caches: 5, missingFavorites: 5, missingFinds: 5, missingAny: 5 });
  const alert = page.locator('#parcoursInfoFactsAlert');
  await expect(alert).toBeVisible();
  await expect(page.locator('#parcoursInfoFactsText')).toHaveText('Les chiffres de la fiche manquent encore pour 5 caches de ce parcours.');

  // Le bandeau suit les cases concernées : PF reçus décochés et trouvailles
  // non demandées, il disparaît ; trouvailles demandées, il revient.
  await page.locator('#parcoursInfoFavorites').uncheck();
  await expect(alert).toBeHidden();
  await page.locator('#parcoursInfoFinds').check();
  await expect(alert).toBeVisible();

  // L'appel à l'action mène à la section de collecte de l'onglet Données,
  // ouverte et prête à l'usage — sans préparer la collecte à la place de
  // l'utilisateur.
  await page.locator('#btnParcoursInfoFactsCollect').click();
  await expect(page.locator('#data')).toHaveClass(/active/);
  await expect(page.locator('#parcoursCollectCard')).toHaveAttribute('open', '');
  await expect(page.locator('#btnParcoursCollectPrepare')).toBeVisible();
  expect(errors).toEqual([]);
});

test('chiffres collectés : pas de bandeau dans le contenu de la fiche', async ({ page }) => {
  const errors = collectErrors(page);
  await page.route('**/api/parcours/*/inputs', async (route) => {
    const body = await (await route.fetch()).json();
    for (const stop of body.days.flatMap((day) => day.stops)) {
      if (stop.kind === 'find' || stop.kind === 'dnf') Object.assign(stop, { favoritePoints: 12, foundCount: 340 });
    }
    await route.fulfill({ json: body });
  });
  await openReady(page);
  await openInfoTab(page);

  expect((await info(page)).facts).toEqual({ caches: 5, missingFavorites: 0, missingFinds: 0, missingAny: 0 });
  await expect(page.locator('#parcoursInfoFactsAlert')).toBeHidden();
  expect(errors).toEqual([]);
});

test('interrupteur : active en temporaire, restaure la dernière configuration', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);

  // Enclencher sans configuration passée : temporaire à côté de la cache.
  await page.locator('#parcoursInfoOn').check();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ near: 'current', fixed: 'none' });
  await expect(page.locator('#parcoursInfoOffHint')).toBeHidden();
  // L'aide suit le mode choisi : temporaire seule, sans le cartouche. La
  // durée minimale vaut pour le temporaire : sa cellule est visible.
  await expect(page.locator('#helpInfoCurrent')).toBeVisible();
  await expect(page.locator('#helpInfoAll')).toBeHidden();
  await expect(page.locator('#helpInfoFixed')).toBeHidden();
  await expect(page.locator('#parcoursInfoDurationCell')).toBeVisible();

  // Permanent sans cartouche : son aide — et la durée minimale, sans effet
  // ici, est masquée plutôt que grisée.
  await page.locator('#parcoursInfoNear').selectOption('all');
  await expect(page.locator('#helpInfoAll')).toBeVisible();
  await expect(page.locator('#helpInfoCurrent')).toBeHidden();
  await expect(page.locator('#parcoursInfoDurationCell')).toBeHidden();
  // Avec un cartouche, la durée vaut pour lui : la cellule réapparaît.
  await page.locator('#parcoursInfoFixed').selectOption('bottom');
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ near: 'all', fixed: 'bottom' });
  await expect(page.locator('#helpInfoFixed')).toBeVisible();
  await expect(page.locator('#parcoursInfoDurationCell')).toBeVisible();
  await page.locator('#parcoursInfoOn').uncheck();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ near: 'none', fixed: 'none' });
  await expect(page.locator('#parcoursInfoOffHint')).toBeVisible();
  await page.locator('#parcoursInfoOn').check();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ near: 'all', fixed: 'bottom' });
  expect(errors).toEqual([]);
});

test('studio : cartouche fixe d’exemple à la place choisie, retiré hors du réglage', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);

  // Tant que « Ailleurs sur l'image » est à « Nulle part », il n'y a pas de
  // cartouche d'exemple — seule la fiche épinglée près de l'étape.
  await expect.poll(async () => (await info(page)).rest.preview).not.toBeNull();
  expect((await info(page)).rest.fixed).toBeNull();

  await page.locator('#parcoursInfoFixed').selectOption('bottom_right');
  await expect.poll(async () => (await info(page)).settings.fixed).toBe('bottom_right');
  await expect.poll(async () => (await info(page)).rest.fixed?.key).not.toBeNull();
  const withCartouche = (await info(page)).rest;
  const bottomRight = withCartouche.fixed;
  expect(bottomRight.key).toBe(withCartouche.preview);
  expect((await info(page)).play.fixed).toBeNull();
  expect(bottomRight.alpha).toBe(1);
  expect(bottomRight.size[0]).toBeGreaterThan(0);
  expect(bottomRight.size[1]).toBeGreaterThan(0);
  expect(bottomRight.scale).toBeGreaterThan(0);

  // La position et la taille suivent les réglages sans lancer la lecture.
  await page.locator('#parcoursInfoFixed').selectOption('top_left');
  await expect.poll(async () => (await info(page)).rest.fixed?.position?.[1]).toBeLessThan(bottomRight.position[1]);
  const topLeft = (await info(page)).rest.fixed;
  expect(topLeft.position[0]).toBeLessThan(bottomRight.position[0]);
  await page.locator('#parcoursInfoSize').fill('28');
  await expect.poll(async () => (await info(page)).settings.size).toBe(28);
  await expect.poll(async () => (await info(page)).rest.fixed?.size?.[1]).toBeGreaterThan(topLeft.size[1]);

  // L'exemple n'existe que dans le studio : l'onglet quitté, la carte
  // retourne au repos réel (le réglage, lui, est conservé pour la lecture).
  await page.locator('a[href="#data"]').click();
  await expect.poll(async () => (await info(page)).rest.fixed).toBeNull();
  expect((await info(page)).settings.fixed).toBe('top_left');
  await openInfoTab(page);
  await expect.poll(async () => (await info(page)).rest.fixed?.key).not.toBeNull();
  expect(errors).toEqual([]);
});

// Panneaux Stats posés en mémoire : rien à remettre.
const setPanels = (page, panels) => page.evaluate(async (list) => {
  const app = await import('/static/js/index.js');
  app.applyStatsSettings({ ...app.getStatsSettings(), enabled: true, parcours_panels: list });
}, panels);

const summaryPanel = (anchor) => ({ id: 'abc123', kind: 'counter', metric: 'summary', enabled: true, position: { anchor } });

// Premier panneau affiché, en px du canevas de la carte ; null sans panneau.
const panelRect = (page) => page.evaluate(async () => {
  const { rects, container } = (await import('/static/js/index.js')).getMapPanelRects();
  const scale = document.querySelector('#map canvas').width / container.width;
  return rects.map((r) => ({ x: r.x * scale, y: r.y * scale, w: r.width * scale, h: r.height * scale }))[0] ?? null;
});

const covers = (panel, [x, y, w, h]) => x < panel.x + panel.w && x + w > panel.x
  && y < panel.y + panel.h && y + h > panel.y;

// Panneaux Stats et images sont peints par-dessus la carte : le cartouche
// passe sous leur pile, et reprend sa place quand ils disparaissent.
test('cartouche fixe : à l’écart d’un panneau Stats de son coin', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);
  await page.locator('#parcoursInfoFixed').selectOption('top_right');
  await expect.poll(async () => (await info(page)).rest.fixed?.position?.[1] ?? null).not.toBeNull();
  const alone = (await info(page)).rest.fixed;

  await setPanels(page, [summaryPanel('top-right')]);
  await expect.poll(() => panelRect(page)).not.toBeNull();
  const panel = await panelRect(page);
  // Même coin : sans évitement, ils se recouvriraient.
  expect(covers(panel, [...alone.position, ...alone.size])).toBe(true);
  await expect.poll(async () => (await info(page)).rest.fixed.position[1]).toBeGreaterThanOrEqual(Math.floor(panel.y + panel.h));
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/cartouche-panneau.png` });

  await setPanels(page, []);
  await expect.poll(async () => (await info(page)).rest.fixed.position).toEqual(alone.position);
  expect(errors).toEqual([]);
});

test('fiches près des étapes : hors d’un panneau Stats posé sur elles', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);
  await page.locator('#parcoursInfoNear').selectOption('all');
  await expect.poll(async () => (await info(page)).rest.near.length).toBeGreaterThan(2);
  const before = (await info(page)).rest.rects;

  // Le cadrage serre les étapes jusqu'aux bords : le panneau en haut à gauche
  // couvre des fiches de la première journée.
  await setPanels(page, [summaryPanel('top-left')]);
  await expect.poll(() => panelRect(page)).not.toBeNull();
  const panel = await panelRect(page);
  const covered = Object.keys(before).filter((key) => covers(panel, before[key]));
  expect(covered.length).toBeGreaterThan(0);
  await expect.poll(async () => Object.values((await info(page)).rest.rects).filter((r) => covers(panel, r))).toEqual([]);
  // Les fiches loin du panneau n'ont pas bougé.
  const after = (await info(page)).rest;
  expect(after.near.length).toBeGreaterThan(0);
  for (const key of ['GCPAR04', 'GCPAR05']) if (before[key]) expect(after.rects[key]).toEqual(before[key]);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/fiches-panneau.png` });

  // Panneau retiré : chacune retrouve une place.
  await setPanels(page, []);
  await expect.poll(async () => (await info(page)).rest.near.length).toBe(Object.keys(before).length);
  expect(errors).toEqual([]);
});

test('au repos : permanent sur les étapes, temporaire sur l’étape survolée, rien sans contenu', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);

  await page.locator('#parcoursInfoNear').selectOption('all');
  await expect.poll(async () => (await info(page)).rest.near.length).toBeGreaterThan(2);
  const all = (await info(page)).rest.near;
  expect(all.every((key) => key.startsWith('GCPAR'))).toBe(true);

  // Temporaire, sous-onglet ouvert : la fiche d'exemple reste épinglée tant
  // que rien n'est survolé.
  await page.locator('#parcoursInfoNear').selectOption('current');
  await expect.poll(async () => (await info(page)).rest.preview).not.toBeNull();
  // L'onglet Style quitté, l'exemple disparaît ; le survol prend le relais.
  await page.locator('a[href="#data"]').click();
  await expect.poll(async () => (await info(page)).rest).toMatchObject({ preview: null, near: [] });
  const row = page.locator('.parcours-stop[data-stop-key="GCPAR04"]');
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  await expect.poll(async () => (await info(page)).rest).toMatchObject({ hover: 'GCPAR04', near: ['GCPAR04'] });

  // Plus rien de coché : aucune fiche, et l'onglet le dit.
  await openInfoTab(page);
  await page.locator('#parcoursInfoNear').selectOption('all');
  for (const id of ['#parcoursInfoName', '#parcoursInfoDt', '#parcoursInfoFavorites']) await page.locator(id).uncheck();
  await expect(page.locator('#parcoursInfoEmptyHint')).toBeVisible();
  await expect.poll(async () => (await info(page)).rest.near).toEqual([]);

  // Le code GC seul suffit à une fiche : les étapes en ont un.
  await page.locator('#parcoursInfoCode').check();
  await expect.poll(async () => (await info(page)).settings.code).toBe(true);
  await expect(page.locator('#parcoursInfoEmptyHint')).toBeHidden();
  await expect.poll(async () => (await info(page)).rest.near.length).toBeGreaterThan(2);

  // Le numéro d'étape aussi : toute étape comptée en porte un.
  await page.locator('#parcoursInfoCode').uncheck();
  await page.locator('#parcoursInfoStep').check();
  await expect.poll(async () => (await info(page)).settings.step).toBe(true);
  await expect.poll(async () => (await info(page)).rest.near.length).toBeGreaterThan(2);
  await page.locator('#parcoursInfoStep').uncheck();
  await page.locator('#parcoursInfoName').check();
  expect(errors).toEqual([]);
});

test('filtre du permanent : seuil D/T, contrôles masqués hors permanent', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);

  // Hors permanent : la ligne du filtre est masquée plutôt que grisée.
  await expect(page.locator('#parcoursInfoFilterRow')).toBeHidden();
  await page.locator('#parcoursInfoNear').selectOption('all');
  await expect(page.locator('#parcoursInfoFilterRow')).toBeVisible();
  // Filtre « toutes » : le seuil, sans effet, est masqué.
  await expect(page.locator('#parcoursInfoFilterDtCell')).toBeHidden();
  await expect.poll(async () => (await info(page)).rest.near.length).toBeGreaterThan(2);
  const all = (await info(page)).rest.near.length;

  // Fixture : D 1,5 / T 2 partout — au seuil 3 (le défaut), plus rien.
  await page.locator('#parcoursInfoFilter').selectOption('dt');
  await expect(page.locator('#parcoursInfoFilterDtCell')).toBeVisible();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ filter: 'dt', filter_dt: 3 });
  await expect.poll(async () => (await info(page)).rest.near).toEqual([]);
  // Au seuil 1, tout repasse.
  await page.locator('#parcoursInfoFilterDt').fill('1');
  await expect.poll(async () => (await info(page)).rest.near.length).toBe(all);

  // Retour en temporaire : le filtre réglé est sans effet — la ligne est
  // masquée, mais sa valeur est conservée dans le thème.
  await page.locator('#parcoursInfoNear').selectOption('current');
  await expect(page.locator('#parcoursInfoFilterRow')).toBeHidden();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ filter: 'dt', filter_dt: 1 });
  expect(errors).toEqual([]);
});

test('permanent : les fiches masquées faute de place sont signalées dans l’onglet', async ({ page, request }) => {
  const errors = collectErrors(page);
  // Étapes resserrées en étoile : assez écartées pour ne pas s'empiler
  // (au moins ~17 px à résolution 10 m/px), assez proches pour que leurs
  // grandes fiches ne tiennent pas toutes autour du groupe.
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const moved = await request.patch(`/api/parcours/${id}/overrides`, {
    data: {
      overrides: [
        { key: 'GCPAR03', position: { lat: 45.9000, lon: 6.1200 } },
        { key: 'GCPAR01', position: { lat: 45.9020, lon: 6.1215 } },
        { key: 'GCPAR02', position: { lat: 45.9002, lon: 6.1230 } },
        { key: 'GCPAR05', position: { lat: 45.8980, lon: 6.1215 } },
        { key: 'GCPAR04', position: { lat: 45.9000, lon: 6.1180 } },
      ],
    },
  });
  expect(moved.ok()).toBeTruthy();
  await openReady(page);
  await openInfoTab(page);
  const hint = page.locator('#parcoursInfoHiddenHint');
  await expect(hint).toBeHidden();

  // Permanent, grosses fiches et vue desserrée : le chevauchement est volontaire.
  await page.locator('#parcoursInfoNear').selectOption('all');
  await page.locator('#parcoursInfoSize').fill('28');
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ near: 'all', size: 28 });
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    const view = app.getMap().getView();
    view.setCenter(ol.proj.fromLonLat([6.1205, 45.9000]));
    view.setResolution(10);
  });
  await expect.poll(async () => (await info(page)).rest.hidden).toBeGreaterThan(0);
  const hidden = (await info(page)).rest.hidden;
  await expect(hint).toBeVisible();
  await expect(hint).toContainText(hidden === 1
    ? '1 fiche actuellement masquée faute de place.'
    : `${hidden} fiches actuellement masquées faute de place.`);
  await expect(hint).toContainText('Réduisez la taille, filtrez davantage ou mettez le nom sur deux lignes.');

  // Resserrer le filtre jusqu'à ne plus avoir de fiche candidate fait
  // disparaître le retour en même temps que les fiches.
  await page.locator('#parcoursInfoFilter').selectOption('dt');
  await expect.poll(async () => (await info(page)).rest.hidden).toBe(0);
  await expect.poll(async () => (await info(page)).rest.near).toEqual([]);
  await expect(hint).toBeHidden();

  // Le retour revient avec les fiches, mais ne concerne que le permanent.
  await page.locator('#parcoursInfoFilter').selectOption('all');
  await expect.poll(async () => (await info(page)).rest.hidden).toBeGreaterThan(0);
  await expect(hint).toBeVisible();
  await page.locator('#parcoursInfoNear').selectOption('current');
  await expect.poll(async () => (await info(page)).settings.near).toBe('current');
  await expect(hint).toBeHidden();
  expect(errors).toEqual([]);
});

test('lecture : fiche temporaire à côté de l’étape en cours et cartouche en bas', async ({ page, request }) => {
  expect((await request.put('/api/settings', { data: { parcours_playback: { camera: 'fixed' } } })).ok()).toBeTruthy();
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);
  await page.locator('#parcoursInfoNear').selectOption('current');
  await page.locator('#parcoursInfoFixed').selectOption('bottom');
  await page.locator('#parcoursInfoDuration').fill('1');
  await page.locator('#parcoursInfoDuration').blur();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ near: 'current', fixed: 'bottom', duration: 1 });

  await page.locator('#btnQuickPreview').click();
  // Une seule fiche temporaire à la fois, la même dans le cartouche.
  await playUntil(page, (p) => p.current === 'GCPAR01' && p.near.length === 1 && p.near[0] === 'GCPAR01'
    && p.fixed === 'GCPAR01' && p.size?.[0] > 0);
  await playUntil(page, (p) => p.current === 'GCPAR02' && p.near[0] === 'GCPAR02' && p.fixed === 'GCPAR02');
  await stopPlayback(page);
  expect(errors).toEqual([]);
});

test('lecture : fiches permanentes sur les étapes atteintes, l’étape en cours en premier', async ({ page, request }) => {
  expect((await request.put('/api/settings', { data: { parcours_playback: { camera: 'fixed' } } })).ok()).toBeTruthy();
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);
  await page.locator('#parcoursInfoNear').selectOption('all');
  await page.locator('#parcoursInfo [data-info-design="tag"]').click();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({ near: 'all', design: 'tag' });

  await page.locator('#btnQuickPreview').click();
  // Les fiches des étapes déjà vues restent ; celles sans place sont comptées
  // à part (`hidden`), l'étape en cours passe toujours.
  await playUntil(page, (p) => p.current === 'GCPAR02' && p.near[0] === 'GCPAR02'
    && p.near.length + p.hidden >= 3 && p.fixed === null);
  await stopPlayback(page);
  expect(errors).toEqual([]);
});

test('lieux et bases : la case ouvre la fiche du lieu, nom seul', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Belvédère', lat: 45.903, lon: 6.125, date: '2025-07-12', time: '09:45' },
  });
  expect(created.status()).toBe(201);
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);

  // Permanent : le lieu n'a pas de fiche tant que la case est décochée.
  await page.locator('#parcoursInfoNear').selectOption('all');
  await expect.poll(async () => (await info(page)).rest.near.length).toBeGreaterThan(2);
  expect((await info(page)).rest.near.some((key) => key.startsWith('place:'))).toBe(false);

  // Cochée : la fiche du lieu apparaît.
  await page.locator('#parcoursInfoPlaces').check();
  await expect.poll(async () => (await info(page)).settings.places).toBe(true);
  await expect.poll(async () => (await info(page)).rest.near.some((key) => key.startsWith('place:'))).toBe(true);

  // Décochée : elle disparaît.
  await page.locator('#parcoursInfoPlaces').uncheck();
  await expect.poll(async () => (await info(page)).rest.near.some((key) => key.startsWith('place:'))).toBe(false);
  expect(errors).toEqual([]);
});

test('tout réinitialiser : l’onglet revient aux défauts après confirmation', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);

  // Des réglages bien éloignés des défauts.
  await page.locator('#parcoursInfoNear').selectOption('all');
  await page.locator('#parcoursInfo [data-info-design="banner"]').click();
  await page.locator('#parcoursInfoSize').fill('20');
  await page.locator('#parcoursInfoPlaces').check();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({
    near: 'all', design: 'banner', size: 20, places: true,
  });

  // Le bouton demande confirmation ; annuler ne change rien.
  await page.locator('#parcoursInfoReset').click();
  await expect(page.locator('.gcm-confirm-modal')).toBeVisible();
  await page.locator('.gcm-confirm-modal [data-gcm-role="cancel"]').click();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  await expect.poll(async () => (await info(page)).settings.near).toBe('all');

  // Confirmé : tout revient aux défauts — fiche coupée comprise.
  await page.locator('#parcoursInfoReset').click();
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await info(page)).settings).toMatchObject({
    near: 'none', fixed: 'none', design: 'card', size: 13, places: false, two_lines: false,
    name: true, dt: true, favorites: true, owner: false,
  });
  await expect(page.locator('#parcoursInfoOn')).not.toBeChecked();
  expect(errors).toEqual([]);
});

test('réglage par étape : masquée jamais, forcée passe outre le filtre', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const errors = collectErrors(page);
  // Les patchs passent par l'API : la page est rechargée pour les relire.
  // Les patchs passent par l'API : la page est rechargée pour les relire,
  // et les réglages de la fiche (en mémoire) sont reposés à chaque fois.
  const openFiltered = async () => {
    await openReady(page);
    await openInfoTab(page);
    await page.locator('#parcoursInfoNear').selectOption('all');
    await page.locator('#parcoursInfoFilter').selectOption('dt');
    await expect.poll(async () => (await info(page)).settings).toMatchObject({ near: 'all', filter: 'dt' });
  };
  const setCard = async (key, infoCard) => {
    const patch = await request.patch(`/api/parcours/${id}/overrides`, { data: { overrides: [{ key, infoCard }] } });
    expect(patch.ok()).toBeTruthy();
    await openFiltered();
  };
  await setCard('GCPAR04', 'hide');

  // Filtre D/T au seuil 3 : la fixture (D 1,5 / T 2 partout) vide tout.
  await expect.poll(async () => (await info(page)).rest.near).toEqual([]);

  // Filtre retiré : toutes les étapes ont leur fiche, sauf GCPAR04 masquée.
  await page.locator('#parcoursInfoFilter').selectOption('all');
  await expect.poll(async () => (await info(page)).rest.near.length).toBeGreaterThan(2);
  expect((await info(page)).rest.near).not.toContain('GCPAR04');

  // GCPAR02 forcée : seule rescapée du filtre.
  await page.locator('#parcoursInfoFilter').selectOption('dt');
  await setCard('GCPAR02', 'force');
  await expect.poll(async () => (await info(page)).rest.near).toEqual(['GCPAR02']);

  // Retiré, le filtre s'applique à nouveau à toutes.
  await setCard('GCPAR02', null);
  await expect.poll(async () => (await info(page)).rest.near).toEqual([]);
  expect(errors).toEqual([]);
});

test('accent de la fiche : la bitmap suit la couleur des étapes sans rechargement', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openInfoTab(page);
  await page.locator('#parcoursInfoNear').selectOption('current');
  await page.locator('a[href="#data"]').click();

  const row = page.locator('.parcours-stop[data-stop-key="GCPAR04"]');
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  await expect.poll(async () => (await info(page)).rest.near).toContain('GCPAR04');
  const initial = (await snapshot(page)).stopStyles.GCPAR04.color;
  await expect.poll(async () => (await info(page)).cache.accents['GCPAR04|1']).toBe(initial);

  // La couleur d'identité change sans rechargement : la bitmap déjà rendue
  // doit être reconstruite, sinon la fiche garde l'ancien accent.
  await page.locator('a[href="#style"]').click();
  await page.locator('a[href="#tabPoints"]').click();
  await page.locator('#parcoursStyleColorFind').fill('#ffeb3b');
  await expect.poll(async () => (await snapshot(page)).stopStyles.GCPAR04?.color).toBe('#ffeb3b');
  await page.locator('a[href="#data"]').click();
  await row.hover();
  await expect.poll(async () => (await info(page)).cache.accents['GCPAR04|1']).toBe('#ffeb3b');
  expect(errors).toEqual([]);
});

test('changement de parcours : mémoire, fondus et bitmaps des fiches sont réinitialisés', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request, 'Autre parcours');
  await openReady(page);
  await openInfoTab(page);
  await page.locator('#parcoursInfoNear').selectOption('current');
  await page.locator('a[href="#data"]').click();

  const row = page.locator('.parcours-stop[data-stop-key="GCPAR04"]');
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  await expect.poll(async () => (await info(page)).rest.near).toContain('GCPAR04');
  await expect.poll(async () => {
    const cache = (await info(page)).cache;
    return cache.layouts > 0 && cache.sprites > 0 && cache.sideMemory > 0 && cache.visibility > 0;
  }).toBe(true);

  // Fin de survol explicite : le parcours ouvert ensuite n'a aucune fiche à
  // afficher ; seule la mémoire du contexte précédent pourrait survivre.
  await page.mouse.move(30, 30);
  await expect.poll(async () => (await info(page)).rest.hover).toBe(null);
  const state = await snapshot(page);
  const otherId = state.ids.find((id) => id !== state.selectedId);
  expect(otherId).toBeTruthy();
  await openFromList(page, otherId);
  await expect.poll(async () => (await snapshot(page)).selectedId).toBe(otherId);
  await expect.poll(async () => (await info(page)).cache).toMatchObject({
    layouts: 0, sprites: 0, sideMemory: 0, lastDrawn: 0, visibility: 0,
  });
  expect(errors).toEqual([]);
});

test('réglage par étape : masquée puis normale est appliqué sans rechargement', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  // Deux clics sur la même étape ne doivent pas devenir un double-clic zoom.
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    app.getMap().getInteractions().forEach((interaction) => {
      if (interaction instanceof ol.interaction.DoubleClickZoom) interaction.setActive(false);
    });
  });
  await openInfoTab(page);
  await page.locator('#parcoursInfoNear').selectOption('current');
  await expect.poll(async () => (await info(page)).settings.near).toBe('current');
  await page.locator('a[href="#data"]').click();

  // La fiche de l'étape survolée est dessinée — et donc mesurée — avant le
  // réglage par étape : ce test vise le cache des fiches, pas seulement le
  // filtrage à froid.
  const row = page.locator('.parcours-stop[data-stop-key="GCPAR04"]');
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  await expect.poll(async () => (await info(page)).rest).toMatchObject({ hover: 'GCPAR04', near: ['GCPAR04'] });

  // « Jamais » sans recharger la page : la fiche déjà connue disparaît.
  let state = await snapshot(page);
  let bubble = await clickStop(page, 'GCPAR04');
  // L'option forcée dit sa portée réelle : priorité en permanent, pas
  // « toujours » quel que soit le mode.
  await expect(bubble.locator('.parcours-bubble-card option[value="force"]')).toHaveText('Prioritaire en permanent');
  await expect(bubble.locator('.parcours-bubble-card')).toHaveAttribute('aria-describedby', 'parcoursBubbleCardHint');
  await expect(bubble.locator('.parcours-bubble-card-hint')).toContainText('passe le filtre et donne la priorité de placement à cette fiche');
  await expect(bubble.locator('.parcours-bubble-card-hint')).toContainText('sans effet hors du mode permanent');
  await bubble.locator('.parcours-bubble-card').selectOption('hide');
  await expect(page.locator('#gcPopup')).toBeHidden();
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(state.adjustmentRevision);
  await row.hover();
  await expect.poll(async () => (await info(page)).rest.hover).toBe('GCPAR04');
  await expect.poll(async () => (await info(page)).rest.near).toEqual([]);

  // « Normale » dans la même session : elle revient (le contenu n'est plus
  // celui — vide — de l'étape masquée).
  state = await snapshot(page);
  bubble = await clickStop(page, 'GCPAR04');
  await expect(bubble.locator('.parcours-bubble-card')).toHaveValue('hide');
  await bubble.locator('.parcours-bubble-card').selectOption({ label: 'Normale' });
  await expect(page.locator('#gcPopup')).toBeHidden();
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(state.adjustmentRevision);
  await row.hover();
  await expect.poll(async () => (await info(page)).rest.hover).toBe('GCPAR04');
  await expect.poll(async () => (await info(page)).rest.near).toContain('GCPAR04');
  expect(errors).toEqual([]);
});
