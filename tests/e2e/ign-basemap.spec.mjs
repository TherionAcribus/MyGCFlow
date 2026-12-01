// Fonds IGN (docs/fonds-de-carte.md) : fond « Plan IGN » et calques de relief
// (estompage, courbes de niveau), proposés seulement quand toutes les caches
// affichées sont en France — sinon carte grisée, thème replié sur OSM.
//
// Les tuiles de data.geopf.fr sont servies vides par base-test.mjs ; les
// tests qui veulent un statut HTTP précis posent leur propre route (elle
// prime). La base est rendue à my-finds.gpx (Paris) en sortie.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { importGpx } from './gpx-import.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds.gpx');

test.describe.configure({ mode: 'serial' });

// my-finds.gpx avec une cache déplacée à Bruxelles.
function writeOutsideFixture(testInfo) {
  const gpx = fs.readFileSync(FIXTURE, 'utf8')
    .replace('lat="48.8501" lon="2.3501"', 'lat="50.8503" lon="4.3517"');
  if (!gpx.includes('lat="50.8503"')) throw new Error('fixture my-finds.gpx inattendue');
  const file = testInfo.outputPath('my-finds-bruxelles.gpx');
  fs.writeFileSync(file, gpx);
  return file;
}

async function openStyleMaps(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function showMapsTab(page) {
  await page.locator('a[href="#style"]').click();
  await page.locator('a[href="#tabMap"]').click();
  await expect(page.locator('#planIGN')).toBeVisible();
}

async function importAndWait(page, file, counter) {
  await importGpx(page, file);
  await expect(page.locator('#filtersCounter')).toContainText(counter, { timeout: 45_000 });
}

const snapshot = (page) => page.evaluate(async () => (await import('/static/js/index.js')).getBasemapSnapshot());

async function waitIgnState(page, state) {
  await expect.poll(async () => (await snapshot(page)).ign.state, { timeout: 45_000 }).toBe(state);
}

test.beforeEach(async ({ page }) => {
  await openStyleMaps(page);
});

test.afterAll(async ({ browser }, testInfo) => {
  // Base rendue à my-finds.gpx (Paris) pour les specs suivants.
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  const { blankTileRoutes } = await import('./base-test.mjs');
  await blankTileRoutes(context);
  const page = await context.newPage();
  await openStyleMaps(page);
  await importAndWait(page, FIXTURE, '6 / 6');
  await context.close();
});

test('caches toutes en France : Plan IGN et relief proposés et appliqués', async ({ page }) => {
  await importAndWait(page, FIXTURE, '6 / 6');
  await waitIgnState(page, 'covered');
  await showMapsTab(page);

  const card = page.locator('#planIGN');
  await expect(card).toHaveAttribute('aria-disabled', 'false');
  await expect(page.locator('#ignUnavailableHint')).toBeHidden();
  await card.click();
  await expect(card).toHaveClass(/is-selected/);
  let snap = await snapshot(page);
  expect(snap.chosen).toBe('planIGN');
  expect(snap.active).toBe('planIGN');
  await expect(page.locator('.ol-attribution')).toContainText('IGN');

  // Estompage : case puis intensité ; le curseur n'apparaît qu'une fois coché.
  const hillshadeRange = page.locator('#rangeIgnHillshadeOpacity');
  await expect(hillshadeRange).toBeHidden();
  await page.locator('#cbIgnHillshade').check();
  await expect(hillshadeRange).toBeVisible();
  await hillshadeRange.fill('0.4');
  await expect(page.locator('#ignHillshadeOpacityValue')).toHaveText('40 %');
  await page.locator('#cbIgnContours').check();

  snap = await snapshot(page);
  expect(snap.overlays.hillshade).toMatchObject({ enabled: true, visible: true, opacity: 0.4 });
  expect(snap.overlays.contours).toMatchObject({ enabled: true, visible: true });

  // Le thème les enregistrerait : options écrites, pas seulement le DOM.
  const map = await page.evaluate(async () => (await import('/static/js/index.js')).options.map);
  expect(map.ignOverlays).toMatchObject({ hillshade: true, hillshadeOpacity: 0.4, contours: true });

  // Les calques de relief se superposent aussi à un autre fond.
  await page.locator('#watercolor').click();
  snap = await snapshot(page);
  expect(snap.active).toBe('watercolor');
  expect(snap.overlays.hillshade.visible).toBe(true);
});

test('tuile IGN hors couverture (404) : tuile vide, pas une erreur ; 500 : erreur', async ({ page }) => {
  await waitIgnState(page, 'covered');
  let status = 404;
  let hits = 0;
  await page.route('**://data.geopf.fr/**', (route) => {
    hits += 1;
    return route.fulfill({ status, contentType: 'text/xml', headers: { 'Access-Control-Allow-Origin': '*' }, body: '<x/>' });
  });
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    app.resetTileErrorCount();
    app.switchLayer('planIGN');
  });
  await expect.poll(() => hits, { timeout: 15_000 }).toBeGreaterThan(0);
  // Laisser les tuiles demandées aboutir.
  await page.waitForTimeout(1000);
  expect((await snapshot(page)).tileErrors).toBe(0);
  await expect(page.locator('.gcm-toast').filter({ hasText: 'tuiles de la carte' })).toHaveCount(0);

  // Contre-épreuve : une vraie erreur serveur reste comptée.
  status = 500;
  const before = hits;
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    const view = app.getMap().getView();
    view.setZoom(view.getZoom() + 1);
  });
  await expect.poll(() => hits, { timeout: 15_000 }).toBeGreaterThan(before);
  await expect.poll(async () => (await snapshot(page)).tileErrors, { timeout: 15_000 }).toBeGreaterThan(0);
});

test('une cache hors de France : carte grisée, thème replié sur OSM, retour automatique', async ({ page }, testInfo) => {
  // Thème qui demande le Plan IGN et l'estompage (en mémoire, rien d'enregistré).
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    app.options.map.ignOverlays = { ...app.ignOverlayOptions(), hillshade: true };
    app.applyIgnOverlays();
    app.switchLayer('planIGN');
  });

  await importAndWait(page, writeOutsideFixture(testInfo), '6 / 6');
  await waitIgnState(page, 'outside');
  let snap = await snapshot(page);
  expect(snap.ign.outside).toBe(1);
  expect(snap.chosen).toBe('planIGN');
  expect(snap.active).toBe('OSM');
  expect(snap.overlays.hillshade).toMatchObject({ enabled: true, visible: false });
  await expect(page.locator('.gcm-toast').filter({ hasText: 'ne couvrent que la France' })).toBeVisible();

  await showMapsTab(page);
  const card = page.locator('#planIGN');
  await expect(card).toHaveAttribute('aria-disabled', 'true');
  await expect(card).toHaveClass(/is-unavailable/);
  await expect(page.locator('#OSM')).toHaveClass(/is-selected/);
  await expect(page.locator('#ignUnavailableHint')).toBeVisible();
  await expect(page.locator('#ignUnavailableHint')).toContainText('1 cache');
  await expect(page.locator('#ignReliefFields')).toHaveJSProperty('disabled', true);

  // Le clic explique au lieu de basculer. aria-disabled ne bloque pas un vrai
  // clic, mais Playwright attend un bouton « enabled », et un clic forcé
  // tomberait sur le toast précédent, posé par-dessus le panneau : événement
  // envoyé à la carte elle-même.
  await card.dispatchEvent('click');
  await expect(page.locator('.gcm-toast').filter({ hasText: 'Plan IGN indisponible' })).toBeVisible();
  expect((await snapshot(page)).active).toBe('OSM');

  // Données de nouveau en France : le choix du thème revient seul.
  await importAndWait(page, FIXTURE, '6 / 6');
  await waitIgnState(page, 'covered');
  snap = await snapshot(page);
  expect(snap.active).toBe('planIGN');
  expect(snap.overlays.hillshade.visible).toBe(true);
  await expect(card).toHaveAttribute('aria-disabled', 'false');
  await expect(page.locator('#ignUnavailableHint')).toBeHidden();
});
