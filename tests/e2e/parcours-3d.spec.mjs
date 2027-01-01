// Page Parcours, vue 3D (parcours_3d.js, MyGCFlow_Plan_Survol_3D.md, lot 3) :
// bascule 2D ⇄ 3D sans recharger, carte MapLibre montée dans le viewport
// OpenLayers (lisible par les pipelines de capture), couches et interactions
// OpenLayers mises de côté puis restituées, vue retenue d'une session à
// l'autre, réglages enregistrés.
//
// Tuiles : PNG 1×1 (base-test.mjs pour Stadia ; relais IGN de l'app
// intercepté ici, sinon le SERVEUR irait à la Géoplateforme). Relief :
// plateau à 500 m pour la carte ET l'API d'altitude.
import { test, expect, BLANK_TILE } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { cleanUp, collectErrors, createWeekend, importFixture, openFromList, openParcoursPage, snapshot } from './parcours-helpers.mjs';

const FLAT_TILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'elevation', 'flat-500.png');

// Tuiles et altitudes servies hors ligne ; `elevationDelayMs` retarde chaque
// réponse d'altitude (sonde du relief interruptible en test — une fonction
// est relue à chaque requête, pour retarder en cours de test),
// `elevationReply` remplace la réponse (rejet simulé — reçoit route et
// points, à charge de répondre), `tilesReply` remplace celle des tuiles du
// fond (reçoit route, à charge de répondre).
async function offline3d(page, { elevationDelayMs = 0, elevationReply = null, tilesReply = null } = {}) {
  await page.route('**/survol3d/terrain/**', (route) => route.fulfill({ path: FLAT_TILE, contentType: 'image/png' }));
  await page.route('**/survol3d/tiles/**', (route) => tilesReply
    ? tilesReply(route)
    : route.fulfill({ body: BLANK_TILE, contentType: 'image/png' }));
  await page.route('**/api/parcours/elevation', async (route) => {
    const { points } = route.request().postDataJSON();
    if (elevationReply) return elevationReply(route, points);
    const delayMs = typeof elevationDelayMs === 'function' ? elevationDelayMs() : elevationDelayMs;
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    await route.fulfill({ json: { success: true, elevations: points.map(() => 500), unavailable: 0 } });
  });
}

const view3d = (page) => page.evaluate(() => window.getParcoursSnapshot().view3d);
// Sélecteur segmenté 2D / 3D de la barre d'outils (#parcoursViewSwitchToolbar,
// lot 9) : commande principale de la vue — il a remplacé le bouton montagne
// #btnParcours3d des préréglages de disposition, supprimé. La pilule posée
// sur la carte (#parcoursViewSwitch) reste sa commande de proximité.
const seg2d = (page) => page.locator('#parcoursViewSwitchToolbar [data-view3d="false"]');
const seg3d = (page) => page.locator('#parcoursViewSwitchToolbar [data-view3d="true"]');
// Arrêt de la lecture en échafaudage (pas une assertion d'interface) : par
// l'API, déterministe — le clic sur #btnQuickStop exige une lecture encore en
// cours (le bouton est caché au repos) et la lecture, en temps réel, peut
// finir avant le clic quand la machine est chargée (échecs de lot du
// 2026-12-21 : réalignement du regard, export 3D). Sans effet si la lecture
// a déjà fini — exactement ce que le test veut.
const stopPlayback = (page) => page.evaluate(async () => (await import('/static/js/index.js')).stopAnimation());
// Réglages visuels de la vue 3D (fond, relief, ambiance, globe) : Style ›
// Cartes, bloc #parcours3dMapSettings — réorganisation ergonomique du lot 1.
async function openStyleMapTab(page) {
  await page.locator('#mainTabs a[href="#style"]').click();
  await page.locator('a[href="#tabMap"]').click();
}
// Propriété `hidden` du bloc, indépendante de l'onglet ouvert (un bloc juste
// peut être masqué par son panneau parent — ce n'est pas ce qui est mesuré).
const hiddenProp = (page, id) => page.evaluate((elId) => document.getElementById(elId)?.hidden ?? null, id);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const RUNTIME = process.env.MYGCFLOW_E2E_RUNTIME;
const mp4Names = () => { try { return readdirSync(path.join(RUNTIME, 'video')).filter((n) => n.endsWith('.mp4')); } catch (_) { return []; } };
const savedSurvol = async (request) => (await (await request.get('/api/settings')).json()).survol3d;
// Surcharges artistiques 3D propres au parcours ouvert (ergonomie 3D, lot 4) :
// un réglage artistique posé par l'interface avec un parcours ouvert s'y
// enregistre — la préférence globale ne sert alors que de défaut.
const savedParcoursSurvol = async (request) => {
  const body = await (await request.get('/api/parcours')).json();
  return body?.parcours?.[0]?.survol3d || {};
};

test.describe('page Parcours, vue 3D', () => {
  test.beforeEach(async ({ request }) => { await cleanUp(request); });
  test.afterEach(async ({ request }) => {
    // Fusion partielle côté serveur : pitch et zoom doivent être réinitialisés
    // explicitement, sinon une valeur posée par un test fuite dans les suivants.
    await request.put('/api/settings', { data: { survol3d: { enabled: false, orientation: 'follow', globe: false, pitch: 62, zoom: 15.5, prepare: true, terrain: true, hillshade: false } } });
    await cleanUp(request);
  });

  test('bascule 2D ⇄ 3D, OpenLayers restitué, vue retenue au rechargement', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    const before = await view3d(page);
    expect(before.active).toBe(false);
    expect(before.loaded).toBe(false);   // MapLibre chargé à la demande seulement
    await expect(page.locator('#parcours3dSettings')).toBeHidden();

    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expect(seg3d(page)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 30_000 }).toBe(true);
    const on = await view3d(page);
    expect(on.stops).toBe(5);
    expect(on.labels).toEqual(['1', '2', '3', '4', '5']);
    expect(on.basemap).toBe('ignOrtho');
    expect(on.terrain).toBe(true);
    expect(on.hostFirst).toBe(true);
    // Aucune couche visible sans la marque de garde : la lecture et le plan
    // (aperçu des fiches au repos, lot 5) sont seuls légitimement gardés.
    expect(on.olVisibleUnkeptLayers).toBe(0);
    expect(on.olActiveInteractions).toBe(0);
    expect(on.canvas.width).toBeGreaterThan(100);
    expect(on.canvas.height).toBeGreaterThan(100);
    expect(on.error).toBeNull();
    await expect.poll(async () => (await savedSurvol(request)).enabled).toBe(true);
    // Les pipelines composent les canevas du viewport : la carte 3D y est
    // lisible hors de son rendu (preserveDrawingBuffer).
    const opaque = await page.evaluate(() => {
      const canvases = [...document.querySelector('.ol-viewport').querySelectorAll('canvas')];
      const c = document.createElement('canvas');
      c.width = 32; c.height = 32;
      const ctx = c.getContext('2d');
      canvases.forEach((cv) => { if (cv.width && cv.height) ctx.drawImage(cv, 0, 0, 32, 32); });
      const d = ctx.getImageData(0, 0, 32, 32).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return n;
    });
    expect(opaque).toBeGreaterThan(900);

    // Accès rapide posé sur la carte (guidage, lot 2) : il ouvre la famille
    // demandée et signale le bloc — ici Animation › Caméra.
    expect(await hiddenProp(page, 'parcours3dQuick')).toBe(false);
    await page.locator('#btnParcours3dQuick').click();
    // Posé tout en bas de la carte, le menu s'ouvre vers le haut et reste
    // dans l'écran — sinon ses entrées seraient hors de portée.
    const quickMenu = page.locator('.parcours-3d-quick-menu');
    await expect(quickMenu).toBeVisible();
    const [menuBox, quickBox] = await Promise.all([
      quickMenu.boundingBox(),
      page.locator('#btnParcours3dQuick').boundingBox(),
    ]);
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(quickBox.y + 2);
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    await page.locator('[data-p3d-quick="camera"]').click();
    await expect(page.locator('#cameraConfigTab')).toHaveClass(/active/);
    await expect(page.locator('#parcours3dSettings')).toBeVisible();
    expect(await hiddenProp(page, 'parcoursCamera2dSettings')).toBe(true);
    expect(await hiddenProp(page, 'parcours3dMapSettings')).toBe(false);
    expect(await hiddenProp(page, 'parcours2dMapSettings')).toBe(true);
    expect(await hiddenProp(page, 'parcours3dPreviewSettings')).toBe(false);
    await page.locator('#p3dOrientation').selectOption('north');
    await expect.poll(async () => (await savedParcoursSurvol(request)).orientation).toBe('north');

    // Entrée « préparation » : retour au sous-onglet Rythme, sur le bloc 3D.
    await page.locator('#btnParcours3dQuick').click();
    await page.locator('[data-p3d-quick="preview"]').click();
    await expect(page.locator('#animationConfigTab')).toHaveClass(/active/);
    await expect(page.locator('#p3dPrepare')).toBeVisible();

    // Style › Cartes par l'accès rapide : les réglages de fond/relief de la
    // vue 3D sont au bon endroit. Dans Points et Trajet, les limites actuelles
    // de la 3D sont signalées, sans masquer ni désactiver les réglages 2D.
    await page.locator('#btnParcours3dQuick').click();
    await page.locator('[data-p3d-quick="map"]').click();
    await expect(page.locator('a[href="#tabMap"]')).toHaveClass(/active/);
    await expect(page.locator('#p3dBasemapGallery')).toBeVisible();
    await expect(page.locator('#p3dBasemap')).toBeHidden();
    expect(await hiddenProp(page, 'parcours3dPointsNote')).toBe(false);
    expect(await hiddenProp(page, 'parcours3dTrailNote')).toBe(false);
    await page.locator('a[href="#tabPoints"]').click();
    await expect(page.locator('#parcours3dPointsNote')).toBeVisible();
    await expect(page.locator('#parcours3dPointsNote')).toContainText("propres à la 2D");
    await expect(page.locator('#parcoursStyleSize')).toBeEnabled();
    await page.locator('a[href="#tabParcoursTrail"]').click();
    // Tout l'onglet Trajet est repris en 3D depuis le lot 5 : la note ne
    // signale plus rien de propre à la 2D, elle documente ce qui est repris.
    await expect(page.locator('#parcours3dTrailNote')).toBeVisible();
    await expect(page.locator('#parcours3dTrailNote')).toContainText("trajets estimés");
    await expect(page.locator('#parcours3dTrailNote')).not.toContainText("propres à la 2D");
    await expect(page.locator('#parcoursStyleTrailWidth')).toBeEnabled();

    // Export vidéo en vue 3D, rejoint par l'accès rapide : le rendu image
    // par image est imposé — le select du mode est désactivé et la notice
    // l'explique, mais le choix de l'utilisateur n'est pas réécrit.
    await page.locator('#btnParcours3dQuick').click();
    await page.locator('[data-p3d-quick="export"]').click();
    await expect(page.locator('#recordingConfigTab')).toHaveClass(/active/);
    const recordModeChosen = await page.locator('#selectRecordMode').inputValue();
    await expect(page.locator('#selectRecordMode')).toBeDisabled();
    await expect(page.locator('#recordForcedImagesNotice')).toBeVisible();
    expect(await page.locator('#selectRecordMode').inputValue()).toBe(recordModeChosen);
    await expect(page.locator('#exportSummary')).toContainText('(Vue 3D)');

    // Rechargement : la vue 3D est rétablie.
    await offline3d(page);
    await page.reload();
    await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowParcoursLoaded === true, null, { timeout: 60_000 });
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    // Retour en 2D par la bascule posée sur la carte (doublon du bouton de
    // la barre d'outils) : couches et interactions OpenLayers restituées.
    const viewSwitch = page.locator('#parcoursViewSwitch');
    await expect(viewSwitch.locator('[data-view3d="true"]')).toHaveAttribute('aria-pressed', 'true');
    await viewSwitch.locator('[data-view3d="true"]').click();   // déjà en 3D : sans effet
    expect((await view3d(page)).active).toBe(true);
    await viewSwitch.locator('[data-view3d="false"]').click();
    await expect.poll(async () => (await view3d(page)).active).toBe(false);
    // Retour en 2D : blocs 2D rendus, blocs 3D masqués, select du mode
    // d'export réactivé — le choix « Capture rapide » n'a jamais été réécrit.
    expect(await hiddenProp(page, 'parcoursCamera2dSettings')).toBe(false);
    expect(await hiddenProp(page, 'parcours3dMapSettings')).toBe(true);
    expect(await hiddenProp(page, 'parcours2dMapSettings')).toBe(false);
    expect(await hiddenProp(page, 'parcours3dPreviewSettings')).toBe(true);
    expect(await hiddenProp(page, 'parcours3dQuick')).toBe(true);
    expect(await hiddenProp(page, 'parcours3dPointsNote')).toBe(true);
    expect(await hiddenProp(page, 'parcours3dTrailNote')).toBe(true);
    await expect(page.locator('#selectRecordMode')).toBeEnabled();
    expect(await hiddenProp(page, 'recordForcedImagesNotice')).toBe(true);
    expect(await page.locator('#selectRecordMode').inputValue()).toBe(recordModeChosen);
    await expect(page.locator('#exportSummary')).not.toContainText('(Vue 3D)');
    await expect(viewSwitch.locator('[data-view3d="false"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(seg3d(page)).toHaveAttribute('aria-pressed', 'false');
    const off = await view3d(page);
    expect(off.olVisibleLayers).toBe(before.olVisibleLayers);
    expect(off.olActiveInteractions).toBe(before.olActiveInteractions);
    expect(await page.locator('.parcours-3d-host').count()).toBe(0);
    await expect.poll(async () => (await savedSurvol(request)).enabled).toBe(false);
    expect(errors).toEqual([]);
  });

  // Découvrabilité de la vue 3D (lot 9) : le sélecteur segmenté 2D/3D de la
  // barre d'outils est la commande principale de la vue — la pilule posée
  // sur la carte est sa commande de proximité. Les deux sont synchronisées :
  // actionner l'une met à jour l'autre (un seul état, un seul chemin).
  test('sélecteur 2D/3D de la barre d\'outils : présent en page parcours, bascule synchronisée avec la pilule', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);

    // Posé dans la barre d'outils, rattaché aux actions rapides juste avant
    // « Prévisualiser », sur la même rangée. Les libellés 2D/3D — ceux qui
    // portent la découvrabilité — sont visibles.
    const toolbar = page.locator('#parcoursViewSwitchToolbar');
    await expect(toolbar).toBeVisible();
    await expect(seg2d(page)).toBeVisible();
    await expect(seg3d(page)).toBeVisible();
    const [switchBox, previewBox] = await Promise.all([
      toolbar.boundingBox(),
      page.locator('#btnQuickPreview').boundingBox(),
    ]);
    expect(switchBox.x + switchBox.width).toBeLessThanOrEqual(previewBox.x + 2);
    expect(Math.abs(switchBox.y - previewBox.y)).toBeLessThan(8);
    // Le bouton montagne des préréglages de disposition n'existe plus.
    expect(await page.locator('#btnParcours3d').count()).toBe(0);

    // Au repos en 2D : le segment 2D enfoncé des deux côtés, la pilule
    // posée sur la carte d'accord.
    const pill2d = page.locator('#parcoursViewSwitch [data-view3d="false"]');
    const pill3d = page.locator('#parcoursViewSwitch [data-view3d="true"]');
    await expect(seg2d(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(seg3d(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(pill2d).toHaveAttribute('aria-pressed', 'true');
    await expect(pill3d).toHaveAttribute('aria-pressed', 'false');

    // Entrée en 3D par le sélecteur de la barre : la pilule suit.
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expect(seg2d(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(seg3d(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(pill2d).toHaveAttribute('aria-pressed', 'false');
    await expect(pill3d).toHaveAttribute('aria-pressed', 'true');

    // Sortie par la pilule posée sur la carte : le sélecteur de la barre suit.
    await pill2d.click();
    await expect.poll(async () => (await view3d(page)).active).toBe(false);
    await expect(seg2d(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(seg3d(page)).toHaveAttribute('aria-pressed', 'false');

    // Sur une page sans vue 3D, le sélecteur n'est pas généré du tout (pas
    // masqué : absent du HTML servi).
    const otherHtml = await (await request.get('/evolution')).text();
    expect(otherHtml).not.toContain('parcoursViewSwitchToolbar');
    expect(errors).toEqual([]);
  });

  // Changer de vue en cours de lecture n'est pas un geste prévu : le
  // sélecteur de la barre d'outils est désactivé pendant la lecture —
  // pause comprise — et l'enregistrement, mais jamais masqué (le masquer
  // ferait sauter la mise en page de la barre). Contrairement à la pilule,
  // qui sort de la carte parce qu'elle y serait filmée, la barre d'outils
  // n'entre jamais dans la vidéo.
  test('sélecteur 2D/3D de la barre d\'outils : désactivé pendant la lecture, jamais masqué', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    // Vidéo longue (taux ralenti : 178 s) : la lecture ne finit pas pendant
    // les mesures.
    await request.put('/api/settings', { data: { parcours_animation: { rhythm_mode: 'rate', days_per_second: 1 } } });
    await openParcoursPage(page);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    // Au repos : aucune désactivation.
    await expect(page.locator('#parcoursViewSwitchToolbar')).not.toHaveClass(/is-playback-disabled/);
    expect(await seg2d(page).getAttribute('aria-disabled')).toBeNull();
    expect(await seg3d(page).getAttribute('aria-disabled')).toBeNull();

    // Lecture en 2D : les deux segments sont désactivés, le sélecteur reste
    // visible à sa place.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 30_000 }).toBe('playing');
    await expect(page.locator('#parcoursViewSwitchToolbar')).toBeVisible();
    await expect(page.locator('#parcoursViewSwitchToolbar')).toHaveClass(/is-playback-disabled/);
    await expect(seg2d(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(seg3d(page)).toHaveAttribute('aria-disabled', 'true');
    // Un clic forcé (aria-disabled ne bloque pas l'activation) est ignoré :
    // la vue ne bascule pas, aucun toast ne paraît.
    await seg3d(page).click({ force: true });
    await page.waitForTimeout(800);
    expect((await view3d(page)).active).toBe(false);
    expect(await page.locator('.gcm-toast.show').filter({ hasText: 'changer de vue' }).count()).toBe(0);

    // En pause, la désactivation reste — la lecture n'est pas terminée.
    await page.locator('#btnQuickPause').click();
    await expect.poll(playback).toBe('paused');
    await expect(seg2d(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(seg3d(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#parcoursViewSwitchToolbar')).toBeVisible();

    // Arrêt : le sélecteur est réactivé — et la bascule redevient possible.
    await stopPlayback(page);
    await expect.poll(playback).toBe('idle');
    await expect.poll(async () => seg2d(page).getAttribute('aria-disabled')).toBeNull();
    expect(await seg3d(page).getAttribute('aria-disabled')).toBeNull();
    await expect(page.locator('#parcoursViewSwitchToolbar')).not.toHaveClass(/is-playback-disabled/);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    expect(errors).toEqual([]);
  });

  test('bascule 2D ⇄ 3D : le plan est repeint dans les deux sens, sans doublon ni perte', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);

    // Composite des canevas du viewport à taille réelle, mesuré dans la page
    // (trop gros pour remonter ses pixels en JSON) : pixels opaques comptés,
    // et couleur au pixel demandé. Les tuiles neutralisées de l'e2e sont
    // transparentes — l'opacité du composite 2D vient du plan lui-même.
    const measure = (sample = null) => page.evaluate((samplePx) => {
      const viewport = document.querySelector('.ol-viewport');
      const w = viewport.clientWidth;
      const h = viewport.clientHeight;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      for (const cv of viewport.querySelectorAll('canvas')) {
        if (cv.width && cv.height) ctx.drawImage(cv, 0, 0, w, h);
      }
      const data = ctx.getImageData(0, 0, w, h).data;
      let opaque = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 128) opaque++;
      let pixel = null;
      if (samplePx) {
        const idx = (Math.round(samplePx[1]) * w + Math.round(samplePx[0])) * 4;
        pixel = [data[idx], data[idx + 1], data[idx + 2], data[idx + 3]];
      }
      return { opaque, pixel };
    }, sample);
    const colorDistance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

    // Au repos en 2D : la pastille de la première étape est peinte — son
    // centre est opaque (remplissage ou chiffre), position lue sur la vue.
    const stopPx = await page.evaluate(async () => {
      const pkg = await import('/static/js/index.js');
      const map = pkg.getMap();
      const layer = map.getLayers().getArray().find((l) => l.get('name') === 'parcours');
      const feature = layer.getSource().getFeatures().find((f) => f.get('role') === 'stop');
      return map.getPixelFromCoordinate(feature.getGeometry().getCoordinates());
    });
    const rest2d = await measure(stopPx);
    expect(rest2d.pixel[3]).toBeGreaterThan(128);
    expect(rest2d.opaque).toBeGreaterThan(500);

    // Entrée en 3D : la projection de la caméra déplace les étapes — le pixel
    // de l'ancienne pastille 2D ne doit plus en porter la couleur. Sans
    // invalidation de la couche du plan, OpenLayers y sert son rendu en cache
    // (doublon exact, constat 2026-12-21) : la couleur y resterait identique.
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expect.poll(async () => {
      const { pixel } = await measure(stopPx);
      // Alpha exigé : tant que la carte 3D n'a pas peint, le composite est
      // transparent — ce ne serait pas une preuve. Une fois peint, le pixel
      // est celui du fond 3D, pas la pastille figée.
      return pixel[3] > 128 && colorDistance(pixel, rest2d.pixel) > 60;
    }, { timeout: 60_000 }).toBe(true);

    // Retour en 2D : le plan est repeint — la pastille revient à sa place
    // avec sa couleur. Sans invalidation, la couche neutralisée en 3D gardait
    // son cache vide : plus aucune étape peinte (même constat).
    await seg2d(page).click();
    await expect.poll(async () => (await view3d(page)).active).toBe(false);
    await expect.poll(async () => {
      const { pixel } = await measure(stopPx);
      return pixel[3] > 128 && colorDistance(pixel, rest2d.pixel) <= 60;
    }, { timeout: 30_000 }).toBe(true);
    expect(errors).toEqual([]);
  });

  // Fixture mixte : les 5 caches françaises d'Annecy (12-13/07) plus 2
  // belges (19/07) — un parcours par pays.
  const MIXED = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'my-finds-parcours-mixte.gpx');

  test('fond « automatique » réévalué au changement de parcours, sans quitter la vue 3D', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request, { file: MIXED, finds: { first: '2025-07-12', last: '2025-07-19' } });
    await createWeekend(request, 'France');
    const belgium = await request.post('/api/parcours', { data: { name: 'Belgique', date_start: '2025-07-19', date_end: '2025-07-19' } });
    expect(belgium.status()).toBe(201);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await openFromList(page, 'France');
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expect.poll(async () => (await view3d(page)).stops, { timeout: 30_000 }).toBe(5);
    // Parcours français : photos IGN — le fond RÉSOLU (basemap) et celui
    // posé sur la carte (basemapTiles, lu dans la source) ne divergent pas.
    expect((await view3d(page)).basemap).toBe('ignOrtho');
    expect((await view3d(page)).basemapTiles).toContain('/survol3d/tiles/ign/ortho/');

    // Changement de parcours SANS quitter la vue 3D : le fond « auto » est
    // réévalué sur les nouvelles étapes — la Belgique passe sur Stadia.
    await openFromList(page, 'Belgique');
    await expect.poll(async () => (await view3d(page)).stops, { timeout: 30_000 }).toBe(2);
    await expect.poll(async () => (await view3d(page)).basemap, { timeout: 30_000 }).toBe('stadiaOutdoors');
    await expect.poll(async () => (await view3d(page)).basemapTiles, { timeout: 30_000 }).toContain('stadiamaps.com');
    // L'indication du fond utilisé (lot 8C.3) suit le même verdict — relevée
    // dans le DOM, indépendamment de l'onglet ouvert.
    const autoInfo = () => page.evaluate(() => ({
      hidden: document.getElementById('p3dBasemapAutoInfo')?.hidden ?? null,
      text: document.getElementById('p3dBasemapAutoInfoText')?.textContent || '',
    }));
    expect((await autoInfo()).hidden).toBe(false);
    expect((await autoInfo()).text).toContain('Randonnée');

    // Retour au parcours français : les photos IGN reviennent.
    await openFromList(page, 'France');
    await expect.poll(async () => (await view3d(page)).stops, { timeout: 30_000 }).toBe(5);
    await expect.poll(async () => (await view3d(page)).basemapTiles, { timeout: 30_000 }).toContain('/survol3d/tiles/ign/ortho/');
    expect((await autoInfo()).text).toContain('Photos aériennes IGN');

    // Le sélecteur garde la main : plan IGN explicite, puis retour à
    // « auto » — le fond résolu sur le parcours français revient. Le réglage
    // du fond 3D vit dans Style › Cartes (réorganisation ergonomique, lot 1).
    await openStyleMapTab(page);
    await page.locator('.p3d-basemap-card[data-p3d-basemap="ignPlan"]').click();
    await expect.poll(async () => (await view3d(page)).basemapTiles, { timeout: 30_000 }).toContain('/survol3d/tiles/ign/plan/');
    // Fond explicite : l'indication du fond « automatique » se tait.
    expect((await autoInfo()).hidden).toBe(true);
    await page.locator('.p3d-basemap-card[data-p3d-basemap="auto"]').click();
    await expect.poll(async () => (await view3d(page)).basemapTiles, { timeout: 30_000 }).toContain('/survol3d/tiles/ign/ortho/');
    expect((await autoInfo()).hidden).toBe(false);
    expect(errors).toEqual([]);
  });

  test('galerie des fonds 3D : vignettes composées sur le même carreau, choix au clic', async ({ page, request }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await importFixture(page, request);
    await createWeekend(request);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await openStyleMapTab(page);

    // Six cartes, le select masqué conservé comme état. « auto » enfoncée
    // au défaut, vignettes composées : deux tuiles côte à côte pour
    // « auto » (photos IGN + Outdoors), une pour les autres — toutes sur le
    // même carreau, directement comparables.
    await expect(page.locator('#p3dBasemapGallery')).toBeVisible();
    await expect(page.locator('#p3dBasemap')).toBeHidden();
    const cards = page.locator('.p3d-basemap-card');
    await expect(cards).toHaveCount(6);
    await expect(page.locator('.p3d-basemap-card[data-p3d-basemap="auto"]')).toHaveClass(/is-selected/);
    const thumbs = await page.evaluate(() => {
      const out = {};
      for (const holder of document.querySelectorAll('[data-p3d-thumb]')) {
        out[holder.dataset.p3dThumb] = [...holder.querySelectorAll('img')].map((img) => img.getAttribute('src'));
      }
      return out;
    });
    expect(Object.keys(thumbs).sort()).toEqual(['auto', 'eoxSatellite2016', 'ignOrtho', 'ignPlan', 'stadiaOutdoors', 'stamenTerrain']);
    expect(thumbs.auto.length).toBe(2);
    expect(thumbs.auto[0]).toContain('/survol3d/tiles/ign/ortho/11/1063/729');
    expect(thumbs.auto[1]).toContain('stadiamaps.com/tiles/outdoors/11/1063/729');
    for (const id of ['ignOrtho', 'ignPlan', 'stadiaOutdoors', 'stamenTerrain', 'eoxSatellite2016']) {
      expect(thumbs[id].length).toBe(1);
      expect(thumbs[id][0]).toMatch(/11\/(1063\/729|729\/1063)/);
    }

    // Choix au clic : le select masqué suit, la carte s'enfonce, le réglage
    // est enregistré — toute la chaîne du réglage à la main.
    await page.locator('.p3d-basemap-card[data-p3d-basemap="stadiaOutdoors"]').click();
    expect(await page.locator('#p3dBasemap').inputValue()).toBe('stadiaOutdoors');
    await expect.poll(async () => (await savedParcoursSurvol(request))?.basemap ?? (await savedSurvol(request))?.basemap, { timeout: 10_000 }).toBe('stadiaOutdoors');
    await expect(page.locator('.p3d-basemap-card[data-p3d-basemap="stadiaOutdoors"]')).toHaveClass(/is-selected/);
    await expect(page.locator('.p3d-basemap-card[data-p3d-basemap="stadiaOutdoors"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.p3d-basemap-card[data-p3d-basemap="auto"]')).not.toHaveClass(/is-selected/);
    await expect.poll(async () => (await view3d(page)).basemapTiles, { timeout: 30_000 }).toContain('stadiamaps.com');

    // Recliquer la carte déjà choisie ne réécrit rien — pas de patch vide.
    expect(errors).toEqual([]);
  });

  test('galerie des fonds 3D : vignettes en erreur repliées sur l icône du fond, cartes toujours cliquables', async ({ page, request }) => {
    test.setTimeout(150_000);
    const errors = collectErrors(page);
    await importFixture(page, request);
    await createWeekend(request);
    await offline3d(page);
    // Tuiles d'échantillon des vignettes avortées, comme hors ligne : IGN
    // par le relais de l'application (le carreau exact de la vignette, la
    // carte 3D garde ses tuiles servies par offline3d), Stadia — les deux
    // styles — et EOX en direct. Routes posées APRÈS celles d'offline3d et
    // la fixture de base-test : elles priment (ordre inverse
    // d'enregistrement).
    await page.route('**/survol3d/tiles/ign/*/11/1063/729', (route) => route.abort());
    await page.route('**/tiles.stadiamaps.com/tiles/*/11/1063/729*', (route) => route.abort());
    await page.route('**/tiles.maps.eox.at/**', (route) => route.abort());
    await openParcoursPage(page);
    await openFromList(page, 'Week-end');
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await openStyleMapTab(page);

    // Chaque fond simple replie sur UNE icône — la sienne —, « auto » sur
    // deux (chaque moitié sur l'icône de son fond) ; plus aucune image
    // brisée ne reste dans les vignettes. Les tuiles sont en chargement
    // paresseux : l'erreur ne part qu'une fois la galerie affichée — le
    // relevé attend que les sept replis (5 fonds + 2 moitiés) soient posés.
    await page.locator('#p3dBasemapGallery').scrollIntoViewIfNeeded();
    let icons = null;
    await expect.poll(async () => {
      icons = await page.evaluate(() => {
        const out = {};
        for (const holder of document.querySelectorAll('[data-p3d-thumb]')) {
          out[holder.dataset.p3dThumb] = {
            fallbacks: [...holder.querySelectorAll('.p3d-thumb-fallback .ti')].map((i) => i.className),
            images: holder.querySelectorAll('img').length,
          };
        }
        return out;
      });
      return Object.values(icons).reduce((n, thumb) => n + thumb.fallbacks.length, 0);
    }, { timeout: 15_000 }).toBe(7);
    for (const id of ['ignOrtho', 'ignPlan', 'stadiaOutdoors', 'stamenTerrain', 'eoxSatellite2016']) {
      expect(icons[id].fallbacks.length, id).toBe(1);
      expect(icons[id].images, id).toBe(0);
    }
    expect(icons.ignOrtho.fallbacks[0]).toContain('ti-photo');
    expect(icons.ignPlan.fallbacks[0]).toContain('ti-map-2');
    expect(icons.stadiaOutdoors.fallbacks[0]).toContain('ti-trekking');
    expect(icons.stamenTerrain.fallbacks[0]).toContain('ti-mountain');
    expect(icons.eoxSatellite2016.fallbacks[0]).toContain('ti-satellite');
    expect(icons.auto.fallbacks.length).toBe(2);
    expect(icons.auto.images).toBe(0);
    expect(icons.auto.fallbacks[0]).toContain('ti-photo');
    expect(icons.auto.fallbacks[1]).toContain('ti-trekking');

    // La carte reste sélectionnable même repliée : une tuile d'échantillon
    // indisponible ne dit rien de la disponibilité du fond — le clic change
    // le réglage comme à la normale.
    await page.locator('.p3d-basemap-card[data-p3d-basemap="stadiaOutdoors"]').click();
    expect(await page.locator('#p3dBasemap').inputValue()).toBe('stadiaOutdoors');
    await expect.poll(async () => (await savedParcoursSurvol(request))?.basemap ?? (await savedSurvol(request))?.basemap, { timeout: 10_000 }).toBe('stadiaOutdoors');
    await expect(page.locator('.p3d-basemap-card[data-p3d-basemap="stadiaOutdoors"]')).toHaveClass(/is-selected/);
    expect(errors).toEqual([]);
  });

  test('galerie des fonds 3D : indication du fond utilisé en réglage « automatique »', async ({ page, request }) => {
    test.setTimeout(150_000);
    const errors = collectErrors(page);
    await importFixture(page, request);
    await createWeekend(request);
    await offline3d(page);
    await openParcoursPage(page);
    await openFromList(page, 'Week-end');
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await openStyleMapTab(page);

    // Réglage « auto » au défaut, parcours français : la ligne discrète
    // nomme les photos IGN — le fond RÉSOLU, pas une deuxième pastille.
    const info = page.locator('#p3dBasemapAutoInfo');
    await expect(info).toBeVisible({ timeout: 15_000 });
    await expect(info).toContainText('Fond utilisé pour ce parcours');
    await expect(info).toContainText('Photos aériennes IGN');
    // La carte « auto » reste la seule enfoncée : l'indication n'est pas
    // une sélection.
    await expect(page.locator('.p3d-basemap-card[data-p3d-basemap="auto"]')).toHaveClass(/is-selected/);
    expect(await page.locator('.p3d-basemap-card.is-selected').count()).toBe(1);

    // Choix explicite d'un fond : l'indication disparaît aussitôt.
    await page.locator('.p3d-basemap-card[data-p3d-basemap="ignPlan"]').click();
    await expect(info).toBeHidden();

    // Retour à « Automatique » : elle réapparaît, toujours sur les photos
    // IGN du parcours français.
    await page.locator('.p3d-basemap-card[data-p3d-basemap="auto"]').click();
    await expect(info).toBeVisible();
    await expect(info).toContainText('Photos aériennes IGN');
    expect(errors).toEqual([]);
  });

  // Attentes communes aux deux échecs de la bascule : l'utilisateur est
  // averti, la page reste en 2D utilisable (aucun hôte posé, couches
  // OpenLayers intactes), le bouton n'est pas enfoncé, l'erreur est relevée
  // et la préférence retombe — sinon chaque chargement retenterait.
  async function expectEnterFailed(page, request, { before, reason }) {
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'vue 3D' })).toBeVisible({ timeout: 15_000 });
    await expect(seg3d(page)).toHaveAttribute('aria-pressed', 'false');
    expect(await page.locator('.parcours-3d-host').count()).toBe(0);
    const off = await view3d(page);
    expect(off.active).toBe(false);
    expect(off.error).toContain(reason);
    expect(off.olVisibleLayers).toBe(before.olVisibleLayers);
    expect(off.olActiveInteractions).toBe(before.olActiveInteractions);
    await expect.poll(async () => (await savedSurvol(request))?.enabled ?? null).toBe(false);
    // Retour visuel de l'ouverture (lot 8C.2) : aucun résidu — ni spinner ou
    // aria-busy sur les commandes, ni indication flottante de chargement.
    await expectOpeningFeedbackClosed(page);
  }

  // L'ouverture est refermée proprement, au repos comme après un échec :
  // plus de spinner ni d'aria-busy sur les deux commandes (barre d'outils
  // et bascule), indication flottante masquée, état « entering » retombé.
  async function expectOpeningFeedbackClosed(page) {
    await expect.poll(async () => (await view3d(page)).entering).toBe(false);
    await expect.poll(async () => seg3d(page).getAttribute('aria-busy')).toBeNull();
    await expect.poll(async () => page.locator('#parcoursViewSwitch [data-view3d="true"]').getAttribute('aria-busy')).toBeNull();
    expect(await page.locator('.parcours-3d-opening-wheel').count()).toBe(0);
    // Au succès, l'indication vit jusqu'au premier rendu stable des tuiles —
    // l'attente couvre ce délai ; à l'échec elle n'est jamais apparue.
    await expect(page.locator('#parcours3dLoading')).toBeHidden({ timeout: 20_000 });
  }

  test('échec du chargement de MapLibre : utilisateur averti, page restituée en 2D', async ({ page, request }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await page.route('**/static/vendor/maplibre/maplibre-gl.js', (route) => route.abort());
    await openParcoursPage(page);
    const before = await view3d(page);
    await seg3d(page).click();
    await expectEnterFailed(page, request, { before, reason: 'MapLibre' });
    expect(errors).toEqual([]);
  });

  // Requête du script acceptée mais jamais répondue (serveur local ou proxy
  // figé) : ni `load` ni `error` ne viendront. L'ouverture doit renoncer au
  // lieu de garder son spinner indéfiniment ; une fois la réponse revenue,
  // la vue doit pouvoir être retentée — la promesse en vol de la première
  // tentative ne doit pas rester collée au module.
  test('ouverture 3D : chargement de MapLibre sans réponse, échec puis nouvel essai possible', async ({ page, request }) => {
    test.setTimeout(180_000);
    const errors = collectErrors(page);
    await offline3d(page);
    let hanging = true;
    let releaseHang = null;
    await page.route('**/static/vendor/maplibre/maplibre-gl.js', async (route) => {
      if (hanging) await new Promise((resolve) => { releaseHang = resolve; });
      await route.continue();
    });
    await openParcoursPage(page);
    const before = await view3d(page);
    await seg3d(page).click();
    await expectEnterFailed(page, request, { before, reason: 'MapLibre' });

    hanging = false;
    releaseHang?.();
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    expect(errors).toEqual([]);
  });

  // Carte construite, mais son événement de style jamais reçu : la promesse
  // `ready` ne se résout jamais. Sans garde, l'ouverture resterait occupée
  // avec un hôte et une carte à moitié posés ; elle doit être refermée et la
  // 2D restituée comme pour les autres échecs.
  test('ouverture 3D : style jamais chargé, échec au lieu d’attendre indéfiniment', async ({ page, request }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    const before = await view3d(page);
    await page.evaluate(async () => {
      const mod = await import('/static/js/survol3d_map.js');
      await mod.loadMapLibre();
      const OriginalMap = window.maplibregl.Map;
      window.maplibregl.Map = class extends OriginalMap {
        once(type, ...args) {
          if (type === 'style.load' || type === 'load') return this;
          return super.once(type, ...args);
        }
      };
    });
    await seg3d(page).click();
    await expectEnterFailed(page, request, { before, reason: 'ne répond pas' });
    expect(errors).toEqual([]);
  });

  test('échec WebGL à la création de la carte 3D : utilisateur averti, page restituée en 2D', async ({ page, request }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await openParcoursPage(page);
    const before = await view3d(page);
    // MapLibre est chargé à la demande : le charger puis faire échouer le
    // constructeur, comme le fait un navigateur sans WebGL (carte graphique
    // intégrée ancienne, bureau à distance — « Failed to initialize WebGL »).
    await page.evaluate(async () => {
      const mod = await import('/static/js/survol3d_map.js');
      await mod.loadMapLibre();
      window.maplibregl.Map = class {
        constructor() { throw new Error('Failed to initialize WebGL'); }
      };
    });
    await seg3d(page).click();
    await expectEnterFailed(page, request, { before, reason: 'WebGL' });
    expect(errors).toEqual([]);
  });

  // Retour visuel de l'ouverture (lot 8C.2), cas normal : la machine de test
  // est rapide, l'indication flottante peut ne jamais apparaître (fenêtre de
  // 500 ms) — on ne mesure donc que l'état final : tout est refermé.
  test('ouverture de la vue 3D : le retour visuel est refermé une fois la vue active', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expectOpeningFeedbackClosed(page);
    // La bascule reste utilisable : retour en 2D sans résidu non plus.
    await page.locator('#parcoursViewSwitch [data-view3d="false"]').click();
    await expect.poll(async () => (await view3d(page)).active).toBe(false);
    expect(await page.locator('#parcoursViewSwitch [data-view3d="true"]').getAttribute('aria-busy')).toBeNull();
    expect(errors).toEqual([]);
  });

  // Script MapLibre retardé de 2 s : l'ouverture dure assez longtemps pour
  // observer le retour visuel — spinner et aria-busy sur les deux commandes,
  // indication flottante apparue (le chargement dépasse la fenêtre de
  // 500 ms). Les bascules pendant l'ouverture sont ignorées : elle se
  // termine, la vue devient active.
  test('ouverture 3D ralentie : spinner et indication pendant le chargement, bascules ignorées', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await page.route('**/static/vendor/maplibre/maplibre-gl.js', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.continue();
    });
    await openParcoursPage(page);
    const switch3d = page.locator('#parcoursViewSwitch [data-view3d="true"]');
    await seg3d(page).click();
    // Dès le clic, les deux commandes signalent la prise en compte :
    // aria-busy, et un spinner à la place de l'icône montagne.
    await expect(seg3d(page)).toHaveAttribute('aria-busy', 'true');
    await expect(switch3d).toHaveAttribute('aria-busy', 'true');
    expect(await seg3d(page).locator('.parcours-3d-opening-wheel').count()).toBe(1);
    expect(await switch3d.locator('.parcours-3d-opening-wheel').count()).toBe(1);
    await expect(seg3d(page).locator('.ti-mountain')).toBeHidden();
    await expect(switch3d.locator('.ti-mountain')).toBeHidden();
    await expect.poll(async () => (await view3d(page)).entering).toBe(true);
    // L'indication flottante paraît sur la carte, sans bloquer la page.
    await expect(page.locator('#parcours3dLoading')).toBeVisible({ timeout: 10_000 });
    // Bascule vers la 2D en pleine ouverture : ignorée — l'ouverture se
    // termine. Un second clic sur la 3D ne relance rien non plus.
    await page.locator('#parcoursViewSwitch [data-view3d="false"]').click();
    await switch3d.click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expectOpeningFeedbackClosed(page);
    expect(errors).toEqual([]);
  });

  // Vue 3D retenue en préférence : au chargement elle se rouvre d'elle-même
  // (restore) — même chemin setEnabled, donc même retour visuel, sans aucun
  // clic. Script retardé comme au test précédent.
  test('ouverture automatique en 3D au chargement : même retour visuel, sans clic', async ({ page, request }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await offline3d(page);
    await page.route('**/static/vendor/maplibre/maplibre-gl.js', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.continue();
    });
    await request.put('/api/settings', { data: { survol3d: { enabled: true } } });
    await openParcoursPage(page);
    await expect(seg3d(page)).toHaveAttribute('aria-busy', 'true', { timeout: 15_000 });
    await expect(page.locator('#parcours3dLoading')).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expectOpeningFeedbackClosed(page);
    expect(errors).toEqual([]);
  });

  test('une couche rallumée pendant la vue 3D reste masquée, et retrouve sa visibilité en sortie', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    // Un module rallume une couche (fond de carte, plan…) en vue 3D.
    const index = await page.evaluate(async () => {
      const pkg = await import('/static/js/index.js');
      const layers = pkg.getMap().getLayers().getArray();
      const i = layers.findIndex((l) => l.getVisible() === false);
      layers[i].setVisible(true);
      return i;
    });
    expect((await view3d(page)).olVisibleUnkeptLayers).toBe(0);
    await seg2d(page).click();
    await expect.poll(async () => (await view3d(page)).active).toBe(false);
    expect(await page.evaluate(async (i) => {
      const pkg = await import('/static/js/index.js');
      return pkg.getMap().getLayers().getArray()[i].getVisible();
    }, index)).toBe(true);
  });

  // Tuiles du fond retardées (relief et altitudes rapides) : la préparation
  // pose par pose dure assez longtemps pour être interrompue — bouton
  // « Passer » ou sortie de la vue.
  async function slowTiles3d(page, ms = 1200) {
    await page.route('**/survol3d/terrain/**', (route) => route.fulfill({ path: FLAT_TILE, contentType: 'image/png' }));
    await page.route('**/survol3d/tiles/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      await route.fulfill({ body: BLANK_TILE, contentType: 'image/png' });
    });
    await page.route('**/api/parcours/elevation', async (route) => {
      const { points } = route.request().postDataJSON();
      await route.fulfill({ json: { success: true, elevations: points.map(() => 500), unavailable: 0 } });
    });
  }

  test('préparation passée par bouton : la lecture démarre sans en attendre la fin', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await slowTiles3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    await page.locator('#btnQuickPreview').click();
    const skip = page.locator('.parcours-3d-prepare-skip');
    await expect(skip).toBeVisible({ timeout: 30_000 });
    await skip.click();
    // La lecture démarre aussitôt, toujours en 3D, la préparation inachevée :
    // les zones vides seront gérées par le ralentissement de la lecture.
    await expect.poll(playback, { timeout: 15_000 }).toBe('playing');
    await expect.poll(async () => (await view3d(page)).preparation?.skipped ?? null).toBe(true);
    const prep = (await view3d(page)).preparation;
    expect(prep.done).toBeLessThan(prep.poses);
    expect((await view3d(page)).active).toBe(true);
    await page.locator('#btnQuickStop').click();
    await expect.poll(playback).toBe('idle');
    expect(errors).toEqual([]);
  });

  test('quitter la vue 3D pendant la préparation annule le lancement', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await slowTiles3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    await page.locator('#btnQuickPreview').click();
    await expect(page.locator('.parcours-3d-prepare-skip')).toBeVisible({ timeout: 30_000 });
    await seg2d(page).click();
    await expect.poll(async () => (await view3d(page)).active).toBe(false);
    // Ni tout de suite, ni à la fin de la pose en cours : la lecture ne
    // démarre pas — la sortie de la vue est l'annulation de la préparation.
    await page.waitForTimeout(5000);
    expect(await playback()).toBe('idle');
    expect(errors).toEqual([]);
  });

  test('préparation : le mode rapide ne couvre que l\'ouverture, la complète tout le parcours', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    // Vidéo longue (taux ralenti : 178 s) : la fenêtre des 20 premières
    // secondes du mode rapide ne couvre que l'ouverture du parcours — sans
    // elle, la fixture tient en 17,8 s et les deux modes se confondent.
    await request.put('/api/settings', { data: { survol3d: { prepare: 'quick' }, parcours_animation: { rhythm_mode: 'rate', days_per_second: 1 } } });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    // Rapide : les premières secondes seulement — la couverture temporelle
    // de la préparation reste dans la fenêtre du mode, la lecture est vite
    // lancée.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 60_000 }).toBe('playing');
    const quick = (await view3d(page)).preparation;
    expect(quick.poses).toBeGreaterThan(0);
    expect(quick.coverT).toBeLessThanOrEqual(20.5);
    let stop = page.locator('#btnQuickStop');
    if (await stop.isVisible()) await stop.click();
    await expect.poll(playback).toBe('idle');

    // Complète : tout le parcours — au-delà de la fenêtre rapide et plus de
    // positions (le changement de mode invalide la mémorisation, la
    // préparation est refaite). Les réglages posés par l'API ne sont pas
    // relus par la page ouverte : rechargée, la vue 3D se restaure d'elle-même
    // (préférence enabled).
    await request.put('/api/settings', { data: { survol3d: { prepare: 'full' } } });
    await page.reload();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    // Le mouvement de la fixture est concentré dans le balayage d'intro —
    // le compte de positions n'y est pas discriminant, la couverture si :
    // la pose finale est toujours gardée, la complète couvre la vidéo entière.
    const duration = await page.evaluate(() => {
      const snap = window.getParcoursSnapshot();
      return (snap.timeline?.quanta || 0) * (snap.view3d?.msPerQuantum || 100) / 1000;
    });
    await page.locator('#btnQuickPreview').click();
    await expect.poll(async () => (await view3d(page)).preparation?.coverT ?? 0, { timeout: 60_000 }).toBeGreaterThan(duration - 1);
    await expect.poll(playback, { timeout: 60_000 }).toBe('playing');
    const full = (await view3d(page)).preparation;
    expect(full.coverT).toBeGreaterThan(quick.coverT);
    stop = page.locator('#btnQuickStop');
    if (await stop.isVisible()) await stop.click();
    expect(errors).toEqual([]);
  });

  test('préparation : achevée sans délai, elle n\'est pas refaite à la lecture suivante', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    // Sonde du relief aboutie AVANT la première lecture : sa clé entre dans
    // la signature de la préparation — une sonde qui aboutit entre les deux
    // lectures re-prépare légitimement (la caméra plafonnée n'a pas les
    // mêmes tuiles), et le test ne mesurerait plus la mémorisation.
    await expect.poll(async () => {
      const v = await view3d(page);
      return Boolean(v.elevations && v.terrainCamera?.probed && v.terrainCamera?.current);
    }, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 90_000 }).toBe('playing');
    const first = await view3d(page);
    expect(first.prepareRuns).toBe(1);
    // Le test n'a de sens que si la préparation s'est faite proprement.
    expect(first.preparation.timeouts).toBe(0);
    let stop = page.locator('#btnQuickStop');
    if (await stop.isVisible()) await stop.click();
    await expect.poll(playback).toBe('idle');

    // Mémorisée : la lecture suivante repart sans nouvelle préparation.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 30_000 }).toBe('playing');
    expect((await view3d(page)).prepareRuns).toBe(1);
    stop = page.locator('#btnQuickStop');
    if (await stop.isVisible()) await stop.click();
    expect(errors).toEqual([]);
  });

  test('préparation : regard libre ou projection changés, elle n\'est pas réutilisée', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await request.put('/api/settings', { data: { survol3d: { prepare: 'smooth' } } });
    await openParcoursPage(page);
    await seg3d(page).click();
    // Comme le test de mémorisation : la sonde doit être aboutie avant la
    // première lecture, sinon sa fin légitime une re-préparation sans
    // rapport avec ce qui est mesuré ici.
    await expect.poll(async () => {
      const v = await view3d(page);
      return Boolean(v.elevations && v.terrainCamera?.probed && v.terrainCamera?.current);
    }, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 90_000 }).toBe('playing');
    const first = await view3d(page);
    expect(first.prepareRuns).toBe(1);
    expect(first.preparation.timeouts).toBe(0);

    // Pivoter le regard pendant la lecture : l'écart est volontairement
    // conservé pour la lecture suivante. Les tuiles visibles ne sont alors
    // plus celles de la préparation guidée initiale.
    const box = await page.locator('#map').boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(cx + i * 25, cy, { steps: 2 });
    await page.mouse.up();
    await expect.poll(async () => (await view3d(page)).look.bearing, { timeout: 10_000 }).toBeGreaterThan(10);
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');

    // Regard changé : la préparation guidée précédente ne doit pas être
    // réutilisée ; la nouvelle répète les poses avec ce regard.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 90_000 }).toBe('playing');
    const second = await view3d(page);
    expect(second.prepareRuns).toBe(2);
    expect(second.preparation.look.bearing).toBeCloseTo(second.look.bearing, 5);
    const circularDelta = (from, to) => ((to - from) % 360 + 540) % 360 - 180;
    expect(Math.abs(circularDelta(first.preparation.firstBearing, second.preparation.firstBearing) - second.look.bearing)).toBeLessThan(1);
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');

    // La projection change aussi les tuiles demandées, sans toucher à la
    // trajectoire : mercator → globe invalide pareillement la mémorisation.
    await openStyleMapTab(page);
    await page.locator('#p3dGlobe').setChecked(true);
    await expect.poll(async () => (await view3d(page)).projection, { timeout: 10_000 }).toBe('globe');
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 90_000 }).toBe('playing');
    expect((await view3d(page)).prepareRuns).toBe(3);
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');
    expect(errors).toEqual([]);
  });

  test('préparation : modifiée en cours, elle n\'est pas mémorisée même au retour du réglage', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await slowTiles3d(page);
    // Ombrage actif au départ. Le masquer puis le réafficher PENDANT la
    // répétition ramène la clé finale à la clé initiale ; pourtant les poses
    // passées pendant la fenêtre sans ombrage n'ont pas chargé ses tuiles.
    await request.put('/api/settings', { data: { survol3d: { prepare: 'full', hillshade: true } } });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => {
      const v = await view3d(page);
      return Boolean(v.elevations && v.terrainCamera?.probed && v.terrainCamera?.current);
    }, { timeout: 60_000 }).toBe(true);
    await openStyleMapTab(page);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    await page.locator('#btnQuickPreview').click();
    // Attendre la répétition des poses (le bouton est désactivé pendant la
    // mesure du relief), puis faire l'aller-retour dans cette fenêtre.
    await expect(page.locator('.parcours-3d-prepare-skip')).toBeEnabled({ timeout: 30_000 });
    await page.locator('#p3dHillshade').setChecked(false);
    await page.locator('#p3dHillshade').setChecked(true);
    await expect.poll(playback, { timeout: 180_000 }).toBe('playing');
    const first = await view3d(page);
    expect(first.prepareRuns).toBe(1);
    expect(first.preparation.timeouts).toBe(0);
    expect(first.preparation.stale).toBe(true);
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');

    // La clé finale est identique à la clé initiale, mais la répétition ne
    // peut pas être tenue pour complète : elle est refaite.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 180_000 }).toBe('playing');
    expect((await view3d(page)).prepareRuns).toBe(2);
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');
    expect(errors).toEqual([]);
  });

  test('préparation : les délais dépassés ne sont pas mémorisés, la lecture suivante re-prépare', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Tuiles plus lentes que le délai par pose du mode fluide (4 s) : chaque
    // pose part au bout du délai — des tuiles manquent, la préparation n'est
    // pas faite. Elles finissent tout de même par arriver : la reprise est
    // rapide et, elle, propre.
    await request.put('/api/settings', { data: { survol3d: { prepare: 'smooth' } } });
    await slowTiles3d(page, 5000);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    await page.locator('#btnQuickPreview').click();
    // Deux poses de suite au bout de leur délai : le réseau est signalé
    // comme lent au lieu de laisser croire à une application figée.
    await expect(page.locator('.parcours-3d-prepare-note')).toContainText('réseau', { timeout: 30_000 });
    await expect.poll(playback, { timeout: 180_000 }).toBe('playing');
    const first = await view3d(page);
    expect(first.preparation.timeouts).toBeGreaterThan(0);
    let stop = page.locator('#btnQuickStop');
    if (await stop.isVisible()) await stop.click();
    await expect.poll(playback).toBe('idle');

    // Non mémorisée : la lecture suivante re-prépare — proprement cette
    // fois, les tuiles étant arrivées entre-temps.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 120_000 }).toBe('playing');
    const second = await view3d(page);
    expect(second.prepareRuns).toBe(2);
    stop = page.locator('#btnQuickStop');
    if (await stop.isVisible()) await stop.click();
    expect(errors).toEqual([]);
  });

  // Ergonomie (audit 4.2) : le freinage automatique sur zones vides est
  // pertinent, mais sans indication il ressemble à une machine qui rame.
  // La pilule n'apparaît qu'après quelques centaines de millisecondes de
  // ralentissement — pas de flash sur un simple hoquet — puis disparaît
  // d'elle-même quand les tuiles ont rattrapé la lecture.
  test('lecture ralentie par les tuiles : indication différée puis disparition automatique', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Tuiles d'abord normales pendant l'ouverture, puis tenues en suspens à
    // partir du lancement : le ralentissement mesuré commence donc avec la
    // lecture, pas avec la préparation. `releaseTiles` les libère au moment
    // choisi — la disparition est alors bien causée par l'arrivée des tuiles,
    // pas par le plafond de retenue de la lecture.
    let holdTiles = false;
    const releaseTiles = [];
    await offline3d(page, {
      tilesReply: async (route) => {
        if (holdTiles) await new Promise((resolve) => releaseTiles.push(resolve));
        await route.fulfill({ body: BLANK_TILE, contentType: 'image/png' });
      },
    });
    // Lecture assez longue pour mesurer le freinage sans courir après la fin.
    // Les tuiles sont tenues dès l'ouverture : sans elles, même les parents
    // de secours manquent — la retenue ne dépend pas du hasard d'une tuile
    // fille non couverte par une tuile parente déjà dessinée.
    await request.put('/api/settings', { data: { parcours_animation: { rhythm_mode: 'rate', days_per_second: 2 } } });
    holdTiles = true;
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    const stall = page.locator('#parcours3dStall');
    // Sonde installée AVANT le lancement : elle horodate l'affichage dans la
    // page et relit l'instant exact où le ralentissement a commencé. Dès que
    // la pilule paraît, elle demande la libération des tuiles — la machine de
    // test n'a alors pas besoin de réagir plus vite que le plafond de 3 s.
    await page.exposeFunction('__releaseHeldTiles', () => {
      holdTiles = false;
      for (const release of releaseTiles.splice(0)) release();
    });
    await page.evaluate(() => {
      const node = document.getElementById('parcours3dStall');
      const probe = window.__stallProbe = { events: [], releaseAsked: false };
      new MutationObserver(() => {
        probe.events.push({
          at: performance.now(),
          hidden: node.hidden,
          since: !node.hidden ? window.getParcoursSnapshot?.().view3d?.stallSince ?? 0 : 0,
        });
        if (!node.hidden && !probe.releaseAsked) {
          probe.releaseAsked = true;
          void window.__releaseHeldTiles();
        }
      }).observe(node, { attributes: true, attributeFilter: ['hidden'] });
    });

    // Préparation écourtée dès que possible : la lecture part avant que les
    // poses aient préchargé leur terrain, avec les tuiles tenues en suspens.
    await page.locator('#btnQuickPreview').click();
    const skip = page.locator('.parcours-3d-prepare-skip');
    await expect(skip).toBeEnabled({ timeout: 30_000 });
    await skip.click();
    await expect.poll(playback, { timeout: 15_000 }).toBe('playing');

    // La pilule paraît, mais seulement après quelques centaines de
    // millisecondes de ralentissement — pas en clignotant dès la première
    // image. `since` est l'instant interne exact du début du freinage.
    await expect.poll(async () => page.evaluate(() => window.__stallProbe.events.some((event) => !event.hidden)), { timeout: 5_000 }).toBe(true);
    await expect(stall).toContainText('Chargement de la carte');
    let probe = await page.evaluate(() => window.__stallProbe);
    const shown = probe.events.find((event) => !event.hidden);
    expect(shown.since).toBeGreaterThan(0);
    expect(shown.at - shown.since).toBeGreaterThanOrEqual(450);
    expect(shown.at - shown.since).toBeLessThan(1_500);

    // Les tuiles libérées arrivent, la carte rattrape la lecture et
    // l'indication s'efface sans action de l'utilisateur.
    await expect.poll(async () => page.evaluate(() => {
      const events = window.__stallProbe.events;
      const shownIndex = events.findIndex((event) => !event.hidden);
      return shownIndex >= 0 && events.some((event, index) => index > shownIndex && event.hidden);
    }), { timeout: 6_000 }).toBe(true);
    await expect(stall).toBeHidden();
    probe = await page.evaluate(() => window.__stallProbe);
    expect(probe.releaseAsked).toBe(true);
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');
    expect(errors).toEqual([]);
  });

  test('préparation : le bouton Annuler renonce à la lecture', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await slowTiles3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    await page.locator('#btnQuickPreview').click();
    const abort = page.locator('.parcours-3d-prepare-abort');
    await expect(abort).toBeVisible({ timeout: 30_000 });
    await abort.click();
    // Ni tout de suite, ni après la pose en cours : pas de lecture — mais la
    // vue 3D reste ouverte, prête pour un autre essai.
    await expect(page.locator('.parcours-3d-prepare')).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(3000);
    expect(await playback()).toBe('idle');
    expect((await view3d(page)).active).toBe(true);
    expect(errors).toEqual([]);
  });

  test('préparation annulée en cours de poses : la caméra retrouve son cadrage d’avant lancement', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await slowTiles3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    // Vue stabilisée : la sonde réelle est faite (probed et current — la
    // sonde « vide » d'avant les altitudes est transitoire, cf. AGENTS.md).
    await expect.poll(async () => {
      const v = await view3d(page);
      return v.terrainCamera?.probed && v.terrainCamera?.current;
    }, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());
    const camera = async () => (await view3d(page)).camera;
    const close = (a, b) => a && b
      && Math.abs(a.zoom - b.zoom) < 0.05
      && Math.abs(a.pitch - b.pitch) < 1
      && Math.abs(a.bearing - b.bearing) < 1
      && Math.abs(a.center[0] - b.center[0]) < 1e-3
      && Math.abs(a.center[1] - b.center[1]) < 1e-3;
    const before = await camera();

    await page.locator('#btnQuickPreview').click();
    const abort = page.locator('.parcours-3d-prepare-abort');
    await expect(abort).toBeVisible({ timeout: 30_000 });
    // La répétition des poses déplace la caméra — attendre qu'elle ait
    // réellement quitté le cadrage initial avant d'annuler.
    await expect.poll(async () => {
      const cam = await camera();
      return cam && !close(cam, before);
    }, { timeout: 60_000 }).toBe(true);
    await abort.click();

    // Annulée : pas de lecture, vue toujours ouverte — et la caméra retrouve
    // le cadrage d'avant le lancement au lieu de rester sur une pose
    // intermédiaire de la répétition.
    await expect(page.locator('.parcours-3d-prepare')).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(playback, { timeout: 10_000 }).toBe('idle');
    expect((await view3d(page)).active).toBe(true);
    await expect.poll(async () => close(await camera(), before), { timeout: 15_000 }).toBe(true);
    expect(errors).toEqual([]);
  });

  // Ergonomie de la préparation (audit 4.1) : phases nommées plutôt qu'une
  // attente opaque, progression en pourcentage plutôt qu'en « positions »,
  // et estimation calculée depuis le début du chargement des cartes — pas
  // depuis la mesure du relief, qui l'aurait fortement surestimée.
  test('préparation : phases lisibles, pourcentage et estimation sans la mesure initiale', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    let altitudeDelay = 6_000;
    await offline3d(page, {
      elevationDelayMs: () => altitudeDelay,
      tilesReply: async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 250));
        await route.fulfill({ body: BLANK_TILE, contentType: 'image/png' });
      },
    });
    // Vidéo longue : assez de poses pour observer la phase de chargement,
    // sans dépendre du hasard de la machine de test.
    await request.put('/api/settings', { data: { survol3d: { prepare: 'smooth' }, parcours_animation: { rhythm_mode: 'rate', days_per_second: 1 } } });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    await page.locator('#btnQuickPreview').click();
    const overlay = page.locator('.parcours-3d-prepare');
    await expect(overlay).toBeVisible({ timeout: 15_000 });
    const step = (phase) => overlay.locator(`.parcours-3d-prepare-step[data-phase="${phase}"]`);
    await expect(step('analysis')).toContainText('Analyse du parcours');
    await expect(step('trajectory')).toContainText('Calcul de la trajectoire');
    await expect(step('maps')).toContainText('Chargement des cartes');
    await expect(step('analysis')).toHaveClass(/is-current/);
    await expect(overlay.locator('.parcours-3d-prepare-line')).toContainText('relief');
    const skip = overlay.locator('.parcours-3d-prepare-skip');
    await expect(skip).toBeDisabled();

    // Les deux phases de calcul sont closes quand la répétition des poses
    // commence ; la progression devient un pourcentage du chargement.
    await expect(skip).toBeEnabled({ timeout: 30_000 });
    await expect(step('analysis')).toHaveClass(/is-done/);
    await expect(step('trajectory')).toHaveClass(/is-done/);
    await expect(step('maps')).toHaveClass(/is-current/);
    await expect(overlay.locator('.parcours-3d-prepare-line')).toContainText('%');
    await expect(overlay.locator('.parcours-3d-prepare-line')).not.toContainText('positions');

    // Première estimation après deux poses : la mesure du relief a duré
    // plusieurs secondes, pourtant le reste annoncé doit rester de l'ordre
    // du chargement seul. Avec l'ancien calcul, ces six secondes entraient
    // dans la moyenne et l'estimation dépassait largement cette borne.
    const time = overlay.locator('.parcours-3d-prepare-time');
    await expect(time).toContainText('seconde', { timeout: 20_000 });
    const estimateText = await time.textContent();
    const estimate = /une seconde/.test(estimateText) ? 1 : Number(estimateText.match(/(\d+)\s+secondes?/)?.[1]);
    expect(estimate, `estimation lue : ${estimateText}`).toBeGreaterThan(0);
    expect(estimate, `estimation lue : ${estimateText}`).toBeLessThan(15);

    altitudeDelay = 0;
    await skip.click();
    await expect.poll(playback, { timeout: 15_000 }).toBe('playing');
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');
    expect(errors).toEqual([]);
  });

  test('préparation : la mesure du relief est annoncée et annulable avant la première pose', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Altitudes très lentes : la phase préalable de la préparation (attente
    // des altitudes et de la sonde) dure assez pour être observée — elle
    // commence dès l'entrée dans la vue, la préparation la rejoint.
    let altitudeDelay = 15_000;
    await offline3d(page, { elevationDelayMs: () => altitudeDelay });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());
    const camera = async () => (await view3d(page)).camera;
    const before = await camera();

    // L'aperçu est lancé AVANT l'arrivée des altitudes : la fenêtre de
    // préparation doit paraître tout de suite — pas après de longues
    // secondes sans retour — avec la phase de mesure du relief annoncée.
    await page.locator('#btnQuickPreview').click();
    const overlay = page.locator('.parcours-3d-prepare');
    await expect(overlay).toBeVisible({ timeout: 15_000 });
    await expect(overlay.locator('.parcours-3d-prepare-line')).toContainText('relief', { timeout: 10_000 });
    // « Démarrer maintenant » est désactivé tant que la trajectoire n'est
    // pas calculable — démarrer filmerait la caméra au niveau de la mer.
    await expect(overlay.locator('.parcours-3d-prepare-skip')).toBeDisabled();
    await expect(overlay.locator('.parcours-3d-prepare-abort')).toBeEnabled();

    // Annuler dès cette phase : pas de lecture, vue toujours ouverte,
    // caméra restée à son cadrage (elle n'a pas bougé pendant l'attente).
    await overlay.locator('.parcours-3d-prepare-abort').click();
    altitudeDelay = 0;
    await expect(overlay).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(playback, { timeout: 10_000 }).toBe('idle');
    expect((await view3d(page)).active).toBe(true);
    const after = await camera();
    expect(Math.abs(after.zoom - before.zoom)).toBeLessThan(0.05);
    expect(errors).toEqual([]);
  });

  test('curseurs temporisés : une rafale de réglages ne relance qu’une sonde du relief', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    // Comptage sans interception : sondes du relief (altitudes) et
    // enregistrements des préférences.
    let elevationPosts = 0;
    let settingsPuts = 0;
    page.on('request', (req) => {
      if (req.url().includes('/api/parcours/elevation')) elevationPosts += 1;
      // Parcours ouvert : les réglages artistiques s'y enregistrent (PATCH),
      // non dans la préférence globale (lot 4).
      if (req.method() === 'PATCH' && /\/api\/parcours\/\d+(\?|$)/.test(req.url())) settingsPuts += 1;
    });
    await openParcoursPage(page);
    await seg3d(page).click();
    // Sonde initiale du relief aboutie : les compteurs partent ensuite de zéro.
    await expect.poll(async () => (await view3d(page)).terrainCamera?.current ?? false, { timeout: 60_000 }).toBe(true);
    await page.locator('a[href="#animation"]').click();
    await page.locator('#cameraConfigTab').click();
    elevationPosts = 0;
    settingsPuts = 0;

    // Glissement du curseur de zoom : une vingtaine d'événements input en
    // rafale, comme une vraie manipulation — chacun reconstruisait la caméra
    // et relançait la sonde du relief (des milliers de points), en plus d'un
    // enregistrement des préférences.
    await page.evaluate(() => {
      const input = document.getElementById('p3dZoom');
      for (let v = 15.5; v <= 17.5; v += 0.2) {
        input.value = v.toFixed(1);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    // Temporisation (200 ms la reconstruction, 500 ms l'enregistrement) +
    // sonde et écriture.
    await page.waitForTimeout(2500);
    expect(settingsPuts).toBeGreaterThanOrEqual(1);
    expect(settingsPuts).toBeLessThanOrEqual(2);
    expect(elevationPosts).toBeLessThanOrEqual(3);
    // La valeur finale est bien celle enregistrée et appliquée.
    await expect.poll(async () => (await savedParcoursSurvol(request))?.zoom ?? null, { timeout: 10_000 }).toBe(17.5);
    expect(errors).toEqual([]);
  });

  test('réglage d’inclinaison : la caméra épouse la valeur choisie, 0° compris', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    // Sonde aboutie : en terrain plat elle ne plafonne rien, l'inclinaison
    // appliquée est exactement celle du réglage.
    await expect.poll(async () => (await view3d(page)).terrainCamera?.current ?? false, { timeout: 60_000 }).toBe(true);
    await page.locator('a[href="#animation"]').click();
    await page.locator('#cameraConfigTab').click();
    // Lecture en pause, saut au-delà de l'intro (elle interpole depuis la
    // vue d'ensemble) : la caméra est posée par la trajectoire.
    await page.evaluate(async () => {
      const pkg = await import('/static/js/index.js');
      pkg.startPausedPreview();
      pkg.seekAnimationToDate(new Date(2000, 0, 1 + Math.ceil(window.getParcoursSnapshot().timeline.stopQ[2])));
    });
    await expect.poll(async () => (await view3d(page)).q ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
    const setPitch = (v) => page.evaluate((value) => {
      const input = document.getElementById('p3dPitch');
      input.value = String(value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, v);
    // 30° : valeur ordinaire, la caméra suit (reconstruction à 200 ms).
    await setPitch(30);
    await expect.poll(async () => (await view3d(page)).camera?.pitch ?? -1, { timeout: 15_000 }).toBeCloseTo(30, 0);
    // 0° : vue zénithale — 0 est falsy, la retombée `|| 62` du réglage
    // l'ignorait et la caméra restait à 62°.
    await setPitch(0);
    await expect.poll(async () => (await view3d(page)).camera?.pitch ?? -1, { timeout: 15_000 }).toBeCloseTo(0, 0);
    await expect.poll(async () => (await savedParcoursSurvol(request))?.pitch ?? null, { timeout: 10_000 }).toBe(0);
    await page.locator('#btnQuickStop').click();
    expect(errors).toEqual([]);
  });

  test('préréglages visuels : cinéma par défaut, posés d’un clic, personnalisé à la main, réinitialisation', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await page.locator('a[href="#animation"]').click();
    await page.locator('#cameraConfigTab').click();
    await expect(page.locator('#parcours3dSettings')).toBeVisible();

    // Défauts non écrits : Cinéma les porte exactement — enfoncé, sans
    // mention personnalisée (l'état est dérivé des valeurs, pas enregistré).
    const preset = (name) => page.locator(`[data-p3d-preset="${name}"]`);
    await expect(preset('cinema')).toHaveClass(/active/);
    await expect(preset('cinema')).toHaveAttribute('aria-pressed', 'true');
    await expect(preset('balade')).not.toHaveClass(/active/);
    await expect(preset('panorama')).not.toHaveClass(/active/);
    await expect(page.locator('#p3dPresetCustom')).toBeHidden();
    // Vignettes animées (lot 8b) : une capture réelle du survol en webp par
    // préréglage, dans la fente de la carte — plus l'icône seule. Les trois
    // recettes historiques partagent le même cadrage (seule l'ambiance
    // diffère) ; randonnée et grands voyages sont capturés chacun avec SA
    // recette complète, la caméra étant précisément ce qui les définit.
    await expect(page.locator('[data-p3d-preset]')).toHaveCount(5);
    for (const name of ['randonnee', 'balade', 'cinema', 'panorama', 'voyage']) {
      const img = preset(name).locator('.p3d-preset-thumb img');
      await expect(img).toHaveAttribute('src', new RegExp(`p3d-preset-${name}\.webp$`));
    }
    await expect(preset('randonnee')).toContainText('Randonnée');
    await expect(preset('voyage')).toContainText('Grands voyages');

    // Randonnée : caméra proche, relief naturel ombré, mouvements réactifs
    // pour suivre les lacets. La douceur est le réglage avancé de la caméra.
    await preset('randonnee').click();
    await expect(preset('randonnee')).toHaveClass(/active/);
    expect(await page.locator('#p3dPitch').inputValue()).toBe('56');
    expect(await page.locator('#p3dZoom').inputValue()).toBe('16.2');
    expect(await page.locator('#p3dOrientation').inputValue()).toBe('follow');
    expect(await page.locator('#p3dSmoothness').inputValue()).toBe('reactive');
    expect(await page.locator('#p3dExaggeration').inputValue()).toBe('1');
    expect(await page.locator('#p3dHillshade').isChecked()).toBe(true);
    await expect.poll(async () => (await savedParcoursSurvol(request))?.smoothness, { timeout: 10_000 }).toBe('reactive');
    expect((await savedParcoursSurvol(request))?.pitch).toBe(56);
    expect((await savedParcoursSurvol(request))?.exaggeration).toBe(undefined);

    // Grands voyages : cadre plus large, caméra encore orientée avec le
    // trajet mais transitions très douces — moins de rotations à l'écran.
    await preset('voyage').click();
    await expect(preset('voyage')).toHaveClass(/active/);
    expect(await page.locator('#p3dPitch').inputValue()).toBe('68');
    expect(await page.locator('#p3dZoom').inputValue()).toBe('14.2');
    expect(await page.locator('#p3dOrientation').inputValue()).toBe('follow');
    expect(await page.locator('#p3dSmoothness').inputValue()).toBe('gentle');
    await expect.poll(async () => (await savedParcoursSurvol(request))?.smoothness, { timeout: 10_000 }).toBe('gentle');
    expect((await savedParcoursSurvol(request))?.lighting).toBe(false);

    // Pause/reprise des vignettes (lot 8c) : le bouton discret du libellé
    // « Style de survol » permute les src vers l'image fixe `-still` et
    // revient — sans toucher aux préréglages ni à leurs valeurs. Hors
    // réduction de mouvement (non émulée ici), l'animation est le défaut.
    const thumbsToggle = page.locator('#p3dPresetThumbsToggle');
    await expect(thumbsToggle).toBeVisible();
    await expect(thumbsToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(thumbsToggle).toHaveAttribute('aria-label', /Suspendre/);
    await thumbsToggle.click();
    await expect(thumbsToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(thumbsToggle).toHaveAttribute('aria-label', /Reprendre/);
    for (const name of ['randonnee', 'balade', 'cinema', 'panorama', 'voyage']) {
      const img = preset(name).locator('.p3d-preset-thumb img');
      await expect(img).toHaveAttribute('src', new RegExp(`p3d-preset-${name}-still\.webp$`));
    }
    await thumbsToggle.click();
    await expect(thumbsToggle).toHaveAttribute('aria-pressed', 'false');
    for (const name of ['randonnee', 'balade', 'cinema', 'panorama', 'voyage']) {
      const img = preset(name).locator('.p3d-preset-thumb img');
      await expect(img).toHaveAttribute('src', new RegExp(`p3d-preset-${name}\.webp$`));
    }

    // Panorama d'un clic : les cinq réglages sont posés dans les contrôles
    // et enregistrés (inclinaison 70°, zoom 14,6, nord en haut).
    await preset('panorama').click();
    await expect(preset('panorama')).toHaveClass(/active/);
    await expect(preset('cinema')).not.toHaveClass(/active/);
    expect(await page.locator('#p3dPitch').inputValue()).toBe('70');
    expect(await page.locator('#p3dZoom').inputValue()).toBe('14.6');
    expect(await page.locator('#p3dOrientation').inputValue()).toBe('north');
    expect(await page.locator('#p3dAutoZoom').isChecked()).toBe(true);
    expect(await page.locator('#p3dPitchOut').textContent()).toContain('70');
    await expect.poll(async () => (await savedParcoursSurvol(request))?.pitch, { timeout: 10_000 }).toBe(70);
    expect((await savedParcoursSurvol(request))?.orientation).toBe('north');
    // Recette complète (lot 6) : l'ambiance est posée avec la caméra —
    // relief ombré et exagéré, lumière stable. Les clés revenues au défaut
    // (relief, ciel) ne figurent pas des surcharges.
    const panoramaPatch = await savedParcoursSurvol(request);
    expect(panoramaPatch?.exaggeration).toBe(1.2);
    expect(panoramaPatch?.hillshade).toBe(true);
    expect(panoramaPatch?.lighting).toBe(false);
    expect(panoramaPatch?.terrain).toBe(undefined);
    expect(panoramaPatch?.sky).toBe(undefined);

    // Ajustement à la main qui s'en écarte : plus aucun préréglage enfoncé,
    // la mention « Personnalisé » paraît.
    await page.evaluate(() => {
      const input = document.getElementById('p3dPitch');
      input.value = '63';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(preset('panorama')).not.toHaveClass(/active/);
    await expect(page.locator('#p3dPresetCustom')).toBeVisible();
    await expect.poll(async () => (await savedParcoursSurvol(request))?.pitch, { timeout: 10_000 }).toBe(63);

    // Revenir exactement sur les valeurs d'un préréglage le retrouve.
    await page.evaluate(() => {
      const input = document.getElementById('p3dPitch');
      input.value = '70';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(preset('panorama')).toHaveClass(/active/);
    await expect(page.locator('#p3dPresetCustom')).toBeHidden();

    // La douceur fait partie de la recette : un écart dans les réglages
    // avancés donne « Personnalisé », comme un curseur de caméra.
    await page.locator('#p3dCameraAdvanced summary').click();
    expect(await page.locator('#p3dSmoothness').inputValue()).toBe('balanced');
    await page.locator('#p3dSmoothness').selectOption('reactive');
    await expect(preset('panorama')).not.toHaveClass(/active/);
    await expect(page.locator('#p3dPresetCustom')).toBeVisible();
    await expect.poll(async () => (await savedParcoursSurvol(request))?.smoothness, { timeout: 10_000 }).toBe('reactive');

    // « Valeurs d'usine » de la caméra : les cinq réglages de la caméra
    // seulement — que Cinéma porte. Revenues exactement au défaut global,
    // les cinq clés sont retirées des surcharges — mais l'ambiance posée
    // par Panorama (exagération, ombrage, lumière stable) n'est PAS touchée :
    // les valeurs ne portent plus aucun préréglage, la mention
    // « Personnalisé » paraît. Le fond n'est pas réécrit non plus.
    const basemapBefore = (await savedSurvol(request))?.basemap;
    expect((await savedParcoursSurvol(request))?.basemap).toBe(undefined);
    await page.locator('#btnP3dCameraReset').click();
    expect(await page.locator('#p3dPitch').inputValue()).toBe('62');
    expect(await page.locator('#p3dZoom').inputValue()).toBe('15.5');
    expect(await page.locator('#p3dOrientation').inputValue()).toBe('follow');
    expect(await page.locator('#p3dSmoothness').inputValue()).toBe('balanced');
    await expect(preset('cinema')).not.toHaveClass(/active/);
    await expect(page.locator('#p3dPresetCustom')).toBeVisible();
    await expect.poll(async () => (await savedParcoursSurvol(request)), { timeout: 10_000 })
      .toEqual({ exaggeration: 1.2, hillshade: true, lighting: false });
    expect((await savedSurvol(request))?.basemap).toBe(basemapBefore ?? undefined);

    // « Valeurs d'usine » de l'ambiance (Style › Cartes) : les clés d'ambiance
    // rejoignent à leur tour le défaut global et sont élaguées — les valeurs
    // portent alors exactement Cinéma, retrouvé enfoncé, et le parcours suit
    // de nouveau la préférence partout (surcharges vides).
    await openStyleMapTab(page);
    await page.locator('#btnP3dAmbianceReset').click();
    await expect(preset('cinema')).toHaveClass(/active/);
    await expect(page.locator('#p3dPresetCustom')).toBeHidden();
    await expect.poll(async () => (await savedParcoursSurvol(request)), { timeout: 10_000 }).toEqual({});
    expect((await savedParcoursSurvol(request))?.basemap).toBe(undefined);
    expect(errors).toEqual([]);
  });

  test('réinitialisation caméra : les réglages d’ambiance ne sont pas touchés', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    // Ambiance personnalisée dans Style › Cartes : intensité ×2, ombrage
    // coché, éclairage désactivé — enregistrée en surcharges du parcours.
    await openStyleMapTab(page);
    await page.evaluate(() => {
      const input = document.getElementById('p3dExaggeration');
      input.value = '2';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('#p3dHillshade').click();
    await page.locator('#p3dLighting').click();
    await expect.poll(async () => (await savedParcoursSurvol(request))?.exaggeration, { timeout: 10_000 }).toBe(2);
    await expect.poll(async () => {
      const patch = await savedParcoursSurvol(request);
      return patch?.hillshade === true && patch?.lighting === false;
    }, { timeout: 10_000 }).toBe(true);

    // Caméra personnalisée elle aussi (inclinaison 70).
    await page.locator('a[href="#animation"]').click();
    await page.locator('#cameraConfigTab').click();
    await page.evaluate(() => {
      const input = document.getElementById('p3dPitch');
      input.value = '70';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect.poll(async () => (await savedParcoursSurvol(request))?.pitch, { timeout: 10_000 }).toBe(70);

    // « Valeurs d'usine » de la caméra : les quatre réglages de la caméra
    // reviennent aux défauts — l'ambiance, réglée dans un autre onglet,
    // ne bouge pas (régression : elle était réinitialisée avec eux).
    await page.locator('#btnP3dCameraReset').click();
    expect(await page.locator('#p3dPitch').inputValue()).toBe('62');
    expect(await page.locator('#p3dZoom').inputValue()).toBe('15.5');
    expect(await page.locator('#p3dOrientation').inputValue()).toBe('follow');
    expect(await page.locator('#p3dAutoZoom').isChecked()).toBe(true);
    expect(await page.locator('#p3dExaggeration').inputValue()).toBe('2');
    expect(await page.locator('#p3dHillshade').isChecked()).toBe(true);
    expect(await page.locator('#p3dLighting').isChecked()).toBe(false);
    // Clés caméra revenues au défaut global : élaguées des surcharges —
    // les trois clés d'ambiance, elles, y restent.
    await expect.poll(async () => (await savedParcoursSurvol(request)), { timeout: 10_000 })
      .toEqual({ exaggeration: 2, hillshade: true, lighting: false });
    // Mélange caméra d'usine / ambiance personnalisée : aucun préréglage
    // ne porte ces valeurs — la mention « Personnalisé » en est la preuve.
    await expect(page.locator('#p3dPresetCustom')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('réinitialisation de l’ambiance : la caméra n’est pas touchée', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    // Caméra personnalisée : inclinaison 70, nord en haut.
    await page.locator('a[href="#animation"]').click();
    await page.locator('#cameraConfigTab').click();
    await page.evaluate(() => {
      const input = document.getElementById('p3dPitch');
      input.value = '70';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('#p3dOrientation').selectOption('north');
    await expect.poll(async () => (await savedParcoursSurvol(request))?.orientation, { timeout: 10_000 }).toBe('north');
    expect((await savedParcoursSurvol(request))?.pitch).toBe(70);

    // Ambiance personnalisée : intensité ×2, ombrage coché.
    await openStyleMapTab(page);
    await page.evaluate(() => {
      const input = document.getElementById('p3dExaggeration');
      input.value = '2';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('#p3dHillshade').click();
    await expect.poll(async () => (await savedParcoursSurvol(request))?.hillshade, { timeout: 10_000 }).toBe(true);

    // « Valeurs d'usine » de l'ambiance : relief, intensité, ombrage, ciel
    // et éclairage reviennent aux défauts — la caméra ne bouge pas.
    await page.locator('#btnP3dAmbianceReset').click();
    expect(await page.locator('#p3dTerrain').isChecked()).toBe(true);
    expect(await page.locator('#p3dExaggeration').inputValue()).toBe('1');
    expect(await page.locator('#p3dHillshade').isChecked()).toBe(false);
    expect(await page.locator('#p3dSky').isChecked()).toBe(true);
    expect(await page.locator('#p3dLighting').isChecked()).toBe(true);
    expect(await page.locator('#p3dPitch').inputValue()).toBe('70');
    expect(await page.locator('#p3dOrientation').inputValue()).toBe('north');
    // Clés d'ambiance élaguées (revenues au défaut global) ; la caméra
    // personnalisée reste en surcharges.
    await expect.poll(async () => (await savedParcoursSurvol(request)), { timeout: 10_000 })
      .toEqual({ pitch: 70, orientation: 'north' });
    expect(errors).toEqual([]);
  });

  test('suivre les réglages globaux : surcharges effacées, préférence globale intacte', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);

    // Sans aucun parcours ouvert, le bouton n'existe pas à l'écran — ni
    // l'indication « Certains réglages 3D sont propres à ce parcours »,
    // qui explique sa présence quand elle paraît (clarté, lot 8C.4) :
    // même visibilité, synchronisée, une ligne par instance du bouton.
    const followCamera = page.locator('#parcours3dSettings .p3d-follow-global');
    const followMap = page.locator('#parcours3dMapSettings .p3d-follow-global');
    const noteCamera = page.locator('#parcours3dSettings .p3d-follow-note');
    const noteMap = page.locator('#parcours3dMapSettings .p3d-follow-note');
    expect(await page.locator('.p3d-follow-global').count()).toBe(2);
    expect(await page.locator('.p3d-follow-note').count()).toBe(2);
    expect(await followCamera.evaluate((node) => node.hidden)).toBe(true);
    expect(await followMap.evaluate((node) => node.hidden)).toBe(true);
    expect(await noteCamera.evaluate((node) => node.hidden)).toBe(true);
    expect(await noteMap.evaluate((node) => node.hidden)).toBe(true);

    // Inclinaison réglée à 70 sans parcours ouvert : c'est la préférence
    // GLOBALE qui est écrite — les valeurs d'usine (62) ne sont plus le
    // défaut suivi par les parcours.
    await page.evaluate(() => {
      const input = document.getElementById('p3dPitch');
      input.value = '70';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect.poll(async () => (await savedSurvol(request))?.pitch, { timeout: 10_000 }).toBe(70);

    // Le parcours créé est ouvert au rechargement (le premier de la liste) :
    // sans surcharge, il hérite du 70 global — et le bouton reste caché.
    await createWeekend(request);
    await openParcoursPage(page);
    expect(await page.locator('#p3dPitch').inputValue()).toBe('70');
    expect(await followCamera.evaluate((node) => node.hidden)).toBe(true);

    // Vue 3D entrée, puis trois personnalisations de familles différentes :
    // caméra (inclinaison 63), fond de carte explicite, globe coché.
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    // La bascule de vue est une préférence technique globale : son
    // enregistrement abouti avant la capture de référence, sinon la
    // comparaison de fin de test flirte avec la temporisation.
    await expect.poll(async () => (await savedSurvol(request))?.enabled, { timeout: 10_000 }).toBe(true);
    await page.locator('a[href="#animation"]').click();
    await page.locator('#cameraConfigTab').click();
    await page.evaluate(() => {
      const input = document.getElementById('p3dPitch');
      input.value = '63';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.evaluate(() => {
      const select = document.getElementById('p3dBasemap');
      select.value = 'stadiaOutdoors';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.evaluate(() => document.getElementById('p3dGlobe').click());
    await expect.poll(async () => {
      const patch = await savedParcoursSurvol(request);
      return patch?.pitch === 63 && patch?.basemap === 'stadiaOutdoors' && patch?.globe === true;
    }, { timeout: 10_000 }).toBe(true);
    // Les deux instances — bloc caméra et Style › Cartes — paraissent ensemble,
    // avec leur ligne d'indication : la situation n'est plus à deviner.
    expect(await followCamera.evaluate((node) => node.hidden)).toBe(false);
    expect(await followMap.evaluate((node) => node.hidden)).toBe(false);
    expect(await noteCamera.evaluate((node) => node.hidden)).toBe(false);
    expect(await noteMap.evaluate((node) => node.hidden)).toBe(false);

    // « Suivre les réglages globaux » (instance du bloc caméra) : toutes les
    // clés artistiques reviennent au défaut global courant — inclinaison 70,
    // PAS le 62 d'usine : c'est toute la différence avec « Valeurs d'usine ».
    const globalBefore = await savedSurvol(request);
    await followCamera.click();
    // Toast de confirmation, vérifié tout de suite — il ne vit que 5 s.
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'réglages globaux' })).toBeVisible({ timeout: 10_000 });
    expect(await page.locator('#p3dPitch').inputValue()).toBe('70');
    await openStyleMapTab(page);
    expect(await page.locator('#p3dBasemap').inputValue()).toBe('auto');
    expect(await page.locator('#p3dGlobe').isChecked()).toBe(false);
    // Surcharges entièrement vidées ; la préférence globale, elle, n'a pas
    // bougé d'un iota — l'action ne touche que le parcours.
    await expect.poll(async () => (await savedParcoursSurvol(request)), { timeout: 10_000 }).toEqual({});
    expect(await savedSurvol(request)).toEqual(globalBefore);
    expect(await followCamera.evaluate((node) => node.hidden)).toBe(true);
    expect(await followMap.evaluate((node) => node.hidden)).toBe(true);
    expect(await noteCamera.evaluate((node) => node.hidden)).toBe(true);
    expect(await noteMap.evaluate((node) => node.hidden)).toBe(true);

    // Les deux actions ont des sémantiques distinctes : re-personnalisée à
    // 63 puis remise aux valeurs d'usine, l'inclinaison devient 62 — qui
    // RESTE en surcharge, car 62 n'est plus le défaut global (70).
    await page.locator('a[href="#animation"]').click();
    await page.locator('#cameraConfigTab').click();
    await page.evaluate(() => {
      const input = document.getElementById('p3dPitch');
      input.value = '63';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect.poll(async () => (await savedParcoursSurvol(request))?.pitch, { timeout: 10_000 }).toBe(63);
    await page.locator('#btnP3dCameraReset').click();
    expect(await page.locator('#p3dPitch').inputValue()).toBe('62');
    await expect.poll(async () => (await savedParcoursSurvol(request))?.pitch, { timeout: 10_000 }).toBe(62);
    expect(errors).toEqual([]);
  });

  test('épaisseur, opacité et taille du style reprises par le rendu 3D', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    // Défauts du style (largeur 3, opacité 100, taille 11) : le rendu
    // historique exact — trait de 4,5 px opaque, disque de 5, échelle 1.
    await expect.poll(async () => (await view3d(page)).appearance)
      .toEqual({
        width: 4.5, opacity: 1, stopRadius: 5, iconSize: 1,
        plan: 'visible', planDash: [2, 2], planOpacity: 0.55,
      });

    // Réglés dans Style › Trajet et Points, ils sont reprises à l'identique
    // en 3D — largeur × 1,5, opacité en fraction, taille proportionnelle.
    await page.locator('a[href="#style"]').click();
    await page.locator('a[href="#tabParcoursTrail"]').click();
    await page.locator('#parcoursStyleTrailWidth').fill('8');
    await page.locator('#parcoursStyleTrailWidth').blur();
    await page.locator('#parcoursStyleTrailOpacity').fill('50');
    await page.locator('#parcoursStyleTrailOpacity').blur();
    await page.locator('a[href="#tabPoints"]').click();
    await page.locator('#parcoursStyleSize').fill('16');
    await page.locator('#parcoursStyleSize').blur();
    await expect.poll(async () => (await view3d(page)).appearance?.width).toBe(12);
    expect((await view3d(page)).appearance.opacity).toBe(0.5);
    expect((await view3d(page)).appearance.stopRadius).toBeCloseTo(16 * 5 / 11, 5);
    expect((await view3d(page)).appearance.iconSize).toBeCloseTo(16 / 11, 5);
    // Largeur 8 : la ligne du plan suit au ratio du rendu historique, et
    // l'opacité à la transparence de la 2D.
    expect((await view3d(page)).appearance.planOpacity).toBeCloseTo(0.55 * 0.5, 5);

    // Ligne du plan : pleine puis aucune — comme en 2D.
    await page.locator('a[href="#tabParcoursTrail"]').click();
    await page.locator('#parcoursStylePlanLine').selectOption('solid');
    await expect.poll(async () => (await view3d(page)).appearance?.planDash).toEqual([1, 1e-9]);
    await page.locator('#parcoursStylePlanLine').selectOption('none');
    await expect.poll(async () => (await view3d(page)).appearance?.plan).toBe('none');
    await page.locator('#parcoursStylePlanLine').selectOption('dashed');
    await expect.poll(async () => (await view3d(page)).appearance?.plan).toBe('visible');
    expect(errors).toEqual([]);
  });

  test('mise en avant des PF et DNF en 3D : symbole, halo et agrandissement', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    // Une étape favorite, une autre en DNF — avant le chargement de la page.
    await page.route('**/api/parcours/*/inputs', async (route) => {
      const body = await (await route.fetch()).json();
      const stops = body.days.flatMap((day) => day.stops);
      if (stops[0]) stops[0].favorite = true;
      if (stops[1]) stops[1].kind = 'dnf';
      await route.fulfill({ json: body });
    });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    // Défaut du style : le PF est marqué (symbole cœur), le DNF sans rendu.
    await expect.poll(async () => (await view3d(page)).emphasized, { timeout: 15_000 }).toBe(1);
    expect((await view3d(page)).emphasisKinds.filter(Boolean)).toEqual(['favorite']);

    // « Symbole sur la pastille » des DNF : la seconde étape est mise en avant.
    await page.locator('a[href="#style"]').click();
    await page.locator('a[href="#tabPoints"]').click();
    await page.locator('#parcoursEmphDnfMark').check();
    await expect.poll(async () => (await view3d(page)).emphasized, { timeout: 15_000 }).toBe(2);
    expect((await view3d(page)).emphasisKinds.filter(Boolean).sort()).toEqual(['dnf', 'favorite']);

    // Décoché, elle redevient une simple pastille creuse.
    await page.locator('#parcoursEmphDnfMark').uncheck();
    await expect.poll(async () => (await view3d(page)).emphasized, { timeout: 15_000 }).toBe(1);
    expect(errors).toEqual([]);
  });

  test('pictogrammes des caches en 3D en mode icônes du thème', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    // Pastilles numérotées (défaut) : aucune clé de sprite.
    expect((await view3d(page)).icons).toBe(0);

    // « Icônes des caches » : chaque étape porte la clé de son type, la
    // feuille du thème est chargée et les images cuites.
    await page.locator('a[href="#style"]').click();
    await page.locator('a[href="#tabPoints"]').click();
    await page.locator('label:has(#parcoursLookIcons)').click();
    await expect.poll(async () => (await view3d(page)).icons, { timeout: 15_000 })
      .toBe((await view3d(page)).stops);
    const keys = (await view3d(page)).iconKeys;
    expect(keys.every((k) => typeof k === 'string' && k.length > 0)).toBe(true);
    // Le jeu de test mélange Traditional, Multi et Earthcache — chacun sa
    // clé, cohérente d'une étape à l'autre pour un même type.
    expect([...new Set(keys)].sort()).toEqual(['earth', 'multi', 'trad']);
    await expect.poll(async () => (await view3d(page)).spriteReady, { timeout: 15_000 }).toBe(true);

    // Retour aux pastilles : plus aucune clé.
    await page.locator('label:has(#parcoursLookStops)').click();
    await expect.poll(async () => (await view3d(page)).icons, { timeout: 15_000 }).toBe(0);
    expect(errors).toEqual([]);
  });

  test('points vectoriels du thème en 3D, plus de pastilles numérotées', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    expect((await view3d(page)).vectors).toBe(0);
    const vectorIds = async () => (await view3d(page)).iconImageIds.filter((id) => id?.startsWith('v-'));

    // « Points vectoriels » : chaque cache est la forme du thème (images
    // `v-…`), aucune pastille numérotée (`n-…`) ne reste pour elles.
    await page.locator('a[href="#style"]').click();
    await page.locator('a[href="#tabPoints"]').click();
    await page.locator('label:has(#parcoursLookVector)').click();
    await expect.poll(async () => (await view3d(page)).vectors, { timeout: 15_000 }).toBeGreaterThan(0);
    const snap = await view3d(page);
    expect(snap.icons).toBe(0);
    expect((await vectorIds()).length).toBe(snap.vectors);
    // Lieux et bases n'ont pas de numéro : plus aucune pastille numérotée.
    expect(snap.iconImageIds.filter((id) => id?.startsWith('n-'))).toEqual([]);
    // Le badge « 2D » a disparu de l'option.
    expect(await page.locator('label:has(#parcoursLookVector) .p3d-2d-badge').count()).toBe(0);

    // La forme du thème suit : triangle.
    await page.locator('#selectShape').selectOption('triangle');
    await expect.poll(async () => (await vectorIds()).every((id) => id.startsWith('v-triangle-')), { timeout: 15_000 }).toBe(true);
    await page.locator('#selectShape').selectOption('circle');
    await expect.poll(async () => (await vectorIds()).every((id) => id.startsWith('v-circle-')), { timeout: 15_000 }).toBe(true);

    // Retour aux pastilles : plus aucune forme.
    await page.locator('label:has(#parcoursLookStops)').click();
    await expect.poll(async () => (await view3d(page)).vectors, { timeout: 15_000 }).toBe(0);
    expect(errors).toEqual([]);
  });

  test("pictogrammes 3D : un changement de sprite du thème recuit les images", async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    // Passage en icônes et feuille initiale complètement chargée.
    await page.locator('a[href="#style"]').click();
    await page.locator('a[href="#tabPoints"]').click();
    await page.locator('label:has(#parcoursLookIcons)').click();
    await expect.poll(async () => (await view3d(page)).spriteReady, { timeout: 15_000 }).toBe(true);
    const initialIds = (await view3d(page)).iconImageIds.filter(Boolean);
    expect(initialIds.length).toBeGreaterThan(0);

    // Même clé logique (« trad »), même feuille, mais case déplacée : un
    // thème qui réorganise son sprite ne doit pas récupérer l'ancienne image
    // par hasImage() — son identifiant dépend de la case découpée.
    await page.evaluate(async () => {
      const mod = await import('/static/js/index.js');
      const trad = mod.options.point.sprite.map.trad;
      mod.options.point.sprite.map.trad = { ...trad, x: 100 };
      mod.refreshPoints();
    });
    await expect.poll(async () => (await view3d(page)).iconImageIds.filter(Boolean).some((id) => id.includes('|100,0,50,50|trad-')), { timeout: 15_000 }).toBe(true);

    // Changement d'URL de la feuille : les images passent par le repli le
    // temps du chargement, puis sont recuites depuis CETTE feuille — une
    // feuille déjà chargée pour le thème précédent ne suffit plus.
    await page.evaluate(async () => {
      const mod = await import('/static/js/index.js');
      const point = mod.options.point;
      point.sprite.url = '/static/img/geocaching-sprite.png?theme-3d=2';
      point.sprite.url2x = '/static/img/geocaching-sprite@2x.png?theme-3d=2';
      mod.refreshPoints();
    });
    await expect.poll(async () => (await view3d(page)).spriteReady, { timeout: 15_000 }).toBe(true);
    await expect.poll(async () => (await view3d(page)).iconImageIds.filter(Boolean).some((id) => id.includes('theme-3d=2|100,0,50,50|trad-')), { timeout: 15_000 }).toBe(true);

    // Course de chargements : la feuille A part puis le thème bascule sur B
    // avant son arrivée. La réponse tardive de A ne doit ni servir au découpage
    // de B ni déclencher une re-cuisson parasite par-dessus lui.
    const sprite1x = path.join(ROOT, 'static', 'img', 'geocaching-sprite.png');
    const sprite2x = path.join(ROOT, 'static', 'img', 'geocaching-sprite@2x.png');
    await page.route('**/static/img/geocaching-sprite*', async (route) => {
      const url = route.request().url();
      if (!url.includes('race-')) return route.fallback();
      if (url.includes('race-a')) await new Promise((resolve) => setTimeout(resolve, 700));
      await route.fulfill({ path: url.includes('@2x') ? sprite2x : sprite1x, contentType: 'image/png' });
    });
    await page.evaluate(async () => {
      const mod = await import('/static/js/index.js');
      mod.options.point.sprite.url = '/static/img/geocaching-sprite.png?race-a=1';
      mod.options.point.sprite.url2x = '/static/img/geocaching-sprite@2x.png?race-a=1';
      mod.refreshPoints();
    });
    await page.evaluate(async () => {
      const mod = await import('/static/js/index.js');
      mod.options.point.sprite.url = '/static/img/geocaching-sprite.png?race-b=1';
      mod.options.point.sprite.url2x = '/static/img/geocaching-sprite@2x.png?race-b=1';
      mod.refreshPoints();
    });
    await expect.poll(async () => (await view3d(page)).iconImageIds.filter(Boolean).some((id) => id.includes('race-b=1|100,0,50,50|trad-')), { timeout: 15_000 }).toBe(true);
    // Même après l'arrivée tardive de A, c'est toujours B qui est peint.
    await page.waitForTimeout(850);
    expect((await view3d(page)).iconImageIds.filter(Boolean).some((id) => id.includes('race-b=1|100,0,50,50|trad-'))).toBe(true);
    expect(errors).toEqual([]);
  });

  test('anneau de l’étape en cours en lecture, coupé avec le réglage', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    // Avant la lecture : pas d'anneau. En lecture, la dernière étape
    // atteinte le porte.
    expect((await view3d(page)).currentShown).toBe(-1);
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.startPausedPreview();
      app.seekAnimationToDate(new Date(2000, 0, Math.max(2, Math.round(window.getParcoursSnapshot().timeline.quanta / 2))));
    });
    await expect.poll(async () => (await view3d(page)).currentShown, { timeout: 20_000 }).toBeGreaterThanOrEqual(0);
    await page.locator('#btnQuickStop').click();

    // Réglage « l'étape en cours entourée » coupé : plus d'anneau.
    await page.locator('a[href="#style"]').click();
    await page.locator('a[href="#tabPoints"]').click();
    await page.locator('#parcoursStylePlayCurrent').uncheck();
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.startPausedPreview();
      app.seekAnimationToDate(new Date(2000, 0, Math.max(2, Math.round(window.getParcoursSnapshot().timeline.quanta / 2))));
    });
    await expect.poll(async () => (await view3d(page)).q, { timeout: 20_000 }).not.toBeNull();
    await expect.poll(async () => (await view3d(page)).currentShown).toBe(-1);
    await page.locator('#btnQuickStop').click();
    expect(errors).toEqual([]);
  });

  test('états passées et futures : fidélité 2D en lecture, atténuation des passées', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    // Au repos : pas de mode lecture, rendu historique. En lecture à
    // mi-parcours : mode lecture actif, aucune étape atténuée par défaut
    // (play_past « normal »).
    expect((await view3d(page)).stopsPlaying).toBeFalsy();
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.startPausedPreview();
      app.seekAnimationToDate(new Date(2000, 0, Math.max(2, Math.round(window.getParcoursSnapshot().timeline.quanta / 2))));
    });
    await expect.poll(async () => (await view3d(page)).stopsPlaying, { timeout: 20_000 }).toBe(true);
    expect((await view3d(page)).dimmed).toBe(0);
    await page.locator('#btnQuickStop').click();
    await expect.poll(async () => (await view3d(page)).stopsPlaying).toBeFalsy();

    // « Atténuer les étapes passées » : les étapes avant la courante
    // s'atténuent — sauf la courante.
    await page.locator('a[href="#style"]').click();
    await page.locator('a[href="#tabPoints"]').click();
    await page.locator('#parcoursStylePlayPast').selectOption('dim');
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.startPausedPreview();
      app.seekAnimationToDate(new Date(2000, 0, Math.max(2, Math.round(window.getParcoursSnapshot().timeline.quanta / 2))));
    });
    await expect.poll(async () => (await view3d(page)).dimmed, { timeout: 20_000 }).toBeGreaterThan(0);
    const snap = await view3d(page);
    expect(snap.dimmed).toBe(snap.reachedShown);
    await page.locator('#btnQuickStop').click();
    expect(errors).toEqual([]);
  });

  test('trajets estimés : pointillés différenciés sur le trait parcouru quand le réglage est actif', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);

    const seekMiddle = () => page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.startPausedPreview();
      app.seekAnimationToDate(new Date(2000, 0, Math.max(2, Math.round(window.getParcoursSnapshot().timeline.quanta * 0.9))));
    });

    // Réglage coupé (défaut) : aucun segment différencié, même en fin de
    // lecture où le trait est bien dessiné.
    await seekMiddle();
    await expect.poll(async () => (await view3d(page)).progress, { timeout: 20_000 }).toBeGreaterThan(0.5);
    expect((await view3d(page)).estimated).toBe(0);
    await page.locator('#btnQuickStop').click();

    // « Trajets estimés en pointillés » actif : les segments en ligne droite
    // du trait parcouru sont peints par leur géométrie propre — le week-end
    // du jeu d'essai n'a que des trajets estimés, tous y passent.
    await page.locator('#mainTabs a[href="#style"]').click();
    await page.locator('a[href="#tabParcoursTrail"]').click();
    await page.locator('#parcoursEstimatedDashed').check();
    await seekMiddle();
    await expect.poll(async () => (await view3d(page)).estimated, { timeout: 20_000 }).toBeGreaterThan(0);
    // Le jeu d'essai n'a que des trajets estimés : à cet instant, le trait
    // plein est entièrement évidé. Son dégradé doit rester une expression
    // valide — sinon MapLibre le refuse et ne peint plus rien correctement.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect((await view3d(page)).error).toBeNull();

    // Début de lecture : avant le premier trajet, aucun segment — la découpe
    // suit la progression, les segments ne sont pas tous montrés d'emblée.
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.seekAnimationToDate(new Date(2000, 0, 1));
    });
    await expect.poll(async () => (await view3d(page)).estimated, { timeout: 20_000 }).toBe(0);
    await page.locator('#btnQuickStop').click();
    expect(errors).toEqual([]);
  });

  test('aperçu des fiches : le studio les projette sur la carte 3D au repos', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);

    // En 2D, le studio Fiches montre l'aperçu au repos : fiches voisines et
    // cartouche épinglé. Référence avant la bascule.
    await page.locator('#mainTabs a[href="#style"]').click();
    await page.locator('a[href="#tabParcoursInfo"]').click();
    await expect(page.locator('#parcoursInfo')).toBeVisible();
    await expect.poll(async () => (await snapshot(page)).info?.rest?.preview, { timeout: 20_000 }).not.toBeNull();

    // En 3D : le même aperçu, projeté — la couche du plan reste visible pour
    // lui alors que ses géographies sont celles de la carte 3D.
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expect.poll(async () => (await snapshot(page)).info?.rest?.preview, { timeout: 20_000 }).not.toBeNull();
    expect(errors).toEqual([]);
  });

  test('réalignement du regard : indication persistante au repos et rappel dans l’export', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());
    const realign = page.locator('#btnParcours3dRealign');
    const lookNotice = page.locator('#parcours3dLookNotice');
    const look = async () => (await view3d(page)).look;

    // Lecture : le regard part aligné, le bouton est masqué.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 120_000 }).toBe('playing');
    await expect.poll(async () => (await view3d(page)).reachedShown, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    await expect(realign).toBeHidden();

    // Pivot par glisser : le bouton paraît — le double-clic ne se devine pas.
    const box = await page.locator('#map').boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(cx + i * 25, cy, { steps: 2 });
    await page.mouse.up();
    await expect.poll(async () => (await look())?.bearing ?? 0, { timeout: 10_000 }).toBeGreaterThan(10);
    await expect(lookNotice).toBeVisible();
    await expect(lookNotice).toContainText('Caméra personnalisée');
    await expect(realign).toBeVisible();
    await expect(realign).toContainText('Réaligner');
    // Le glisser du regard n'est pas une reprise de main sur la caméra 2D :
    // aucun bouton « Reprendre le suivi » ne paraît en vue 3D.
    await page.waitForTimeout(400);
    await expect(page.locator('.parcours-camera-resume')).toHaveCount(0);

    // Clic : regard réaligné comme au double-clic, indication disparue.
    await realign.click();
    await expect.poll(async () => (await look())?.bearing ?? 99, { timeout: 10_000 }).toBe(0);
    expect((await look()).pitch).toBe(0);
    await expect(lookNotice).toBeHidden();
    await expect(realign).toBeHidden();

    // En pause, même service : le bouton accompagne le pivot interactif de
    // l'aperçu en pause, et disparaît avec lui.
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');
    const q = await page.evaluate(() => Math.ceil(window.getParcoursSnapshot().timeline.stopQ[2]));
    await page.evaluate(async (q) => {
      const pkg = await import('/static/js/index.js');
      pkg.startPausedPreview();
      pkg.seekAnimationToDate(new Date(2000, 0, 1 + q));
    }, q);
    await expect.poll(async () => (await view3d(page)).q, { timeout: 30_000 }).toBeGreaterThanOrEqual(q - 1);
    await expect(realign).toBeHidden();
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) await page.mouse.move(cx + i * 30, cy, { steps: 2 });
    await page.mouse.up();
    await expect.poll(async () => (await look())?.bearing ?? 0, { timeout: 10_000 }).toBeGreaterThan(10);
    await expect(realign).toBeVisible();
    // Arrêt de la lecture : l'aperçu interactif est clos, mais le regard est
    // conservé pour la lecture suivante et pour l'export — l'indication doit
    // donc rester, avec son action de réalignement.
    await page.locator('#btnQuickStop').click();
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');
    await expect(lookNotice).toBeVisible();
    await expect(realign).toBeVisible();

    // L'onglet Export le rappelle aussi explicitement : sans cet avertissement,
    // la vidéo partirait avec une caméra pivotée sans que l'utilisateur s'en
    // souvienne. Son action réaligne le même état et referme les deux signaux.
    await page.locator('#mainTabs a[href="#animation"]').click();
    await page.locator('#recordingConfigTab').click();
    const exportNotice = page.locator('#parcours3dLookExportNotice');
    await expect(exportNotice).toBeVisible();
    await expect(exportNotice).toContainText('Caméra personnalisée');
    await expect(exportNotice).toContainText('La vidéo utilisera le regard pivoté');
    await page.locator('#btnParcours3dLookExportRealign').click();
    await expect.poll(async () => (await look())?.bearing ?? 99, { timeout: 10_000 }).toBe(0);
    expect((await look()).pitch).toBe(0);
    await expect(exportNotice).toBeHidden();
    await expect(lookNotice).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('pause de la lecture : l’accès rapide aux réglages revient, sans la bascule 2D/3D', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());
    const pausedAttr = () => page.locator('#mapWithFrames').getAttribute('data-playback-paused');
    const quick = page.locator('#btnParcours3dQuick');
    const switch2d = page.locator('#parcoursViewSwitch [data-view3d="false"]');
    const switch3d = page.locator('#parcoursViewSwitch [data-view3d="true"]');

    // Au repos : la pilule complète — bascule 2D/3D et accès rapide.
    await expect(quick).toBeVisible();
    await expect(switch2d).toBeVisible();

    // Lecture : la pilule entière sort de la carte, qui montre exactement
    // ce que la vidéo contiendra.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 120_000 }).toBe('playing');
    await expect(quick).toBeHidden();
    expect(await pausedAttr()).toBeNull();

    // Pause : l'accès rapide revient — c'est là que la caméra se règle en
    // situation — mais la bascule 2D/3D reste cachée : changer de vue en
    // cours de lecture n'est pas un geste prévu.
    await page.evaluate(async () => (await import('/static/js/index.js')).setPreviewPaused(true));
    await expect.poll(playback, { timeout: 15_000 }).toBe('paused');
    await expect.poll(pausedAttr, { timeout: 10_000 }).toBe('true');
    await expect(quick).toBeVisible();
    await expect(switch2d).toBeHidden();
    await expect(switch3d).toBeHidden();

    // Le menu sert bien en pause : l'entrée « Caméra 3D » ouvre l'onglet
    // où vivent les réglages — la navigation guidée fonctionne.
    await quick.click();
    await page.locator('[data-p3d-quick="camera"]').click();
    await expect(page.locator('#mainTabs a[href="#animation"]')).toHaveClass(/active/);
    await expect(page.locator('#parcours3dSettings')).toBeVisible();

    // Reprise : la pilule ressort de la carte ; arrêt : elle revient au
    // complet, comme avant la lecture.
    await page.evaluate(async () => (await import('/static/js/index.js')).setPreviewPaused(false));
    await expect.poll(playback, { timeout: 15_000 }).toBe('playing');
    expect(await pausedAttr()).toBeNull();
    await expect(quick).toBeHidden();
    await page.locator('#btnQuickStop').click();
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');
    await expect(quick).toBeVisible();
    await expect(switch2d).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('réglage d’ombrage : la case s’applique aussitôt au calque, dans les deux sens', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    // Calque monté, ombrage décoché par défaut. La case vit dans Style ›
    // Cartes (réorganisation ergonomique, lot 1).
    await expect.poll(async () => (await view3d(page)).hillshade ?? 'absent', { timeout: 60_000 }).toBe('none');
    await openStyleMapTab(page);
    // Cocher puis décocher : la visibilité du calque suit aussitôt. La case
    // n'avait pas de branche dans le gestionnaire de réglages — enregistrée
    // mais jamais appliquée avant un autre changement ou la réouverture.
    await page.locator('#p3dHillshade').check();
    await expect.poll(async () => (await view3d(page)).hillshade, { timeout: 5_000 }).toBe('visible');
    await page.locator('#p3dHillshade').uncheck();
    await expect.poll(async () => (await view3d(page)).hillshade, { timeout: 5_000 }).toBe('none');
    expect(errors).toEqual([]);
  });

  test('relief coupé : le curseur d’intensité est désactivé, l’ombrage reste actif', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await openStyleMapTab(page);
    // Relief affiché au départ : le curseur est réglable, l'explication
    // du curseur désactivé rentrée. La remise à ×1 est d'abord inopérante
    // — la valeur est déjà le neutre.
    await expect(page.locator('#p3dTerrain')).toBeChecked();
    await expect(page.locator('#p3dExaggeration')).toBeEnabled();
    await expect(page.locator('#p3dExaggerationOffHint')).toBeHidden();
    await expect(page.locator('#btnP3dExaggerationReset')).toBeDisabled();
    // Intensité écartée du neutre : la remise devient active.
    await page.evaluate(() => {
      const input = document.getElementById('p3dExaggeration');
      input.value = '2';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator('#btnP3dExaggerationReset')).toBeEnabled();
    // Relief coupé : intensité sans aucun effet visible — le curseur se
    // désactive plutôt que de rester réglable en vain (constat d'audit 2.5),
    // la remise à ×1 le suit (remettre le neutre d'un réglage sans effet
    // n'a pas de sens immédiat) et la ligne d'explication paraît — une
    // commande désactivée ne recevant pas le survol, aucune infobulle ne
    // pourrait le dire (clarté des réglages, lot 8C.4).
    await page.locator('#p3dTerrain').uncheck();
    await expect(page.locator('#p3dExaggeration')).toBeDisabled();
    await expect(page.locator('#btnP3dExaggerationReset')).toBeDisabled();
    await expect(page.locator('#p3dExaggerationOffHint')).toBeVisible();
    // L'ombrage, calque indépendant lisible même à plat, lui, reste actif.
    await expect(page.locator('#p3dHillshade')).toBeEnabled();
    // Relief rallumé : le curseur revient, l'explication rentre et la
    // remise à ×1 redevient active (la valeur est restée ×2).
    await page.locator('#p3dTerrain').check();
    await expect(page.locator('#p3dExaggeration')).toBeEnabled();
    await expect(page.locator('#p3dExaggerationOffHint')).toBeHidden();
    await expect(page.locator('#btnP3dExaggerationReset')).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test('remise au relief naturel : le bouton ramène la seule intensité à ×1', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await openStyleMapTab(page);

    // Personnalisations : intensité ×2 ET globe coché — la remise ne doit
    // ramener que l'intensité, jamais les autres clés (c'est toute la
    // différence avec « Valeurs d'usine »). Le globe, hors recettes, ne
    // trouble pas l'état dérivé des préréglages, dont la mention
    // « Personnalisé » est le témoin (propriété hidden : l'onglet Animation
    // qui la porte n'est pas ouvert dans ce test).
    await page.evaluate(() => {
      const input = document.getElementById('p3dExaggeration');
      input.value = '2';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('#p3dGlobe').click();
    await expect.poll(async () => {
      const patch = await savedParcoursSurvol(request);
      return patch?.exaggeration === 2 && patch?.globe === true;
    }, { timeout: 10_000 }).toBe(true);
    expect(await hiddenProp(page, 'p3dPresetCustom')).toBe(false);
    // Le repère de ×1 sur la piste est visible hors du neutre.
    const tickHidden = () => page.evaluate(() =>
      document.querySelector('.p3d-range-tick')?.hidden ?? null);
    expect(await tickHidden()).toBe(false);

    // Clic de la remise : le curseur revient à ×1 par la voie normale —
    // valeur du contrôle, valeur affichée, enregistrement temporisé. ×1
    // revenue exactement au défaut global, la clé est élaguée des
    // surcharges du parcours ; le globe, lui, n'a pas bougé.
    await page.locator('#btnP3dExaggerationReset').click();
    expect(await page.locator('#p3dExaggeration').inputValue()).toBe('1');
    await expect(page.locator('#p3dExaggerationOut')).toHaveText(/1[,.]0/);
    await expect.poll(async () => (await savedParcoursSurvol(request)), { timeout: 10_000 })
      .toEqual({ globe: true });
    expect(await page.locator('#p3dGlobe').isChecked()).toBe(true);
    expect(await page.locator('#p3dTerrain').isChecked()).toBe(true);
    expect(await page.locator('#p3dHillshade').isChecked()).toBe(false);
    expect(await page.locator('#p3dSky').isChecked()).toBe(true);
    // Clés des recettes de retour aux valeurs de Cinéma : la mention
    // « Personnalisé » rentre, la carte Cinéma est enfoncée (état dérivé,
    // rien de spécial à coder).
    expect(await hiddenProp(page, 'p3dPresetCustom')).toBe(true);
    await expect(page.locator('[data-p3d-preset="cinema"]')).toHaveAttribute('aria-pressed', 'true');
    // Inopérante tant que la valeur reste ×1 — désactivée, pas cachée :
    // sa présence annonce la possibilité, son état dit qu'elle est sans objet.
    await expect(page.locator('#btnP3dExaggerationReset')).toBeDisabled();
    // Au neutre, le repère est masqué — peint après l'input, il passerait
    // sinon SUR le pouce ; sa disparition confirme la position.
    expect(await tickHidden()).toBe(true);
    expect(errors).toEqual([]);
  });

  test('réglages propres à la 2D : marqueurs visibles en vue 3D seulement, option « par type » suffixée', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    // En 2D : pas de classe de vue sur <body>, marqueurs non rendus (leur
    // display propre — un parent masqué ne change pas cette mesure).
    const badgeDisplay = () => page.evaluate(() => {
      const badge = document.querySelector('.p3d-2d-badge');
      return badge ? getComputedStyle(badge).display : 'absent';
    });
    const typeOptionText = () => page.evaluate(() =>
      document.querySelector('#parcoursStyleColorBy option[value="type"]')?.textContent ?? null);
    expect(await page.evaluate(() => document.body.classList.contains('parcours-view-3d'))).toBe(false);
    expect(await badgeDisplay()).toBe('none');
    const baseText = await typeOptionText();
    expect(baseText).not.toContain('non repris en 3D');

    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    expect(await page.evaluate(() => document.body.classList.contains('parcours-view-3d'))).toBe(true);
    // Plusieurs marqueurs posés (effets à l'arrivée des mises en avant PF
    // et DNF — les points vectoriels sont repris en 3D) : tous rendus avec
    // la vue.
    expect(await page.locator('.p3d-2d-badge').count()).toBeGreaterThanOrEqual(2);
    // inline-flex dans la feuille, bloquifié en flex dans un conteneur flex :
    // la mécanique mesurée est none → rendu, pas la valeur exacte.
    expect(await badgeDisplay()).not.toBe('none');
    // L'option « Par type de cache » ne peut pas être badgée (élément
    // d'une liste déroulante) : sa mention est dans le libellé.
    expect(await typeOptionText()).toBe(`${baseText} (non repris en 3D)`);

    // Retour en 2D : marqueurs rentrés, libellé exactement restitué.
    await seg2d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 30_000 }).toBe(false);
    expect(await page.evaluate(() => document.body.classList.contains('parcours-view-3d'))).toBe(false);
    expect(await badgeDisplay()).toBe('none');
    expect(await typeOptionText()).toBe(baseText);
    expect(errors).toEqual([]);
  });

  test('capture : une image n’est composée qu’une fois la sonde du relief à jour', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Retard des altitudes réglable en cours de test : nul au montage de la
    // vue, long ensuite — la re-sonde déclenchée par le curseur est encore
    // en vol quand la capture compose, le cas des premières images d'un
    // export lancé tôt ou dont le rythme diffère du repos. Composer sans
    // elle filmerait l'inclinaison sans plafond, puis son saut à son arrivée.
    const delay = { ms: 0 };
    await offline3d(page, { elevationDelayMs: () => delay.ms });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).terrainCamera?.current ?? false, { timeout: 60_000 }).toBe(true);
    await page.locator('a[href="#animation"]').click();
    await page.locator('#cameraConfigTab').click();
    delay.ms = 3000;
    const outcome = await page.evaluate(async () => {
      // Re-sonde déclenchée par le curseur de zoom (reconstruction à 200 ms).
      const input = document.getElementById('p3dZoom');
      input.value = '17';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 500));
      const engine = (await import('/static/js/lifecycle_engine.mjs')).lifecycleEngine();
      const before = window.getParcoursSnapshot().view3d.terrainCamera?.current ?? false;
      await engine.captureReady(1);
      const after = window.getParcoursSnapshot().view3d.terrainCamera?.current ?? false;
      return { before, after };
    });
    expect(outcome.before).toBe(false);   // sonde encore en vol, sinon le test ne prouve rien
    expect(outcome.after).toBe(true);
    expect(errors).toEqual([]);
  });

  test('capture : une image n’est composée qu’une fois les altitudes du trait arrivées', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Première requête d'altitudes retardée de 4 s, les suivantes libres —
    // la table du trait n'arrive qu'alors (la sonde, qui la suit, est
    // rapide), le cas d'un export lancé sitôt la vue ouverte. La
    // trajectoire filmée dépend de la table : composer sans elle filmerait
    // la caméra au niveau de la mer et sans plafond, puis tout sauterait
    // à son arrivée en cours de vidéo.
    let delayed = false;
    await offline3d(page, {
      elevationDelayMs: () => {
        if (delayed) return 0;
        delayed = true;
        return 4000;
      },
    });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    const outcome = await page.evaluate(async () => {
      const engine = (await import('/static/js/lifecycle_engine.mjs')).lifecycleEngine();
      let resolved = false;
      const capture = engine.captureReady(1).then(() => { resolved = true; });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const early = { resolved, elevations: window.getParcoursSnapshot().view3d.elevations };
      await capture;
      return { early, late: { resolved, elevations: window.getParcoursSnapshot().view3d.elevations } };
    });
    // Altitudes encore en route au moment de la mesure — sinon le test ne
    // prouve rien — et l'image n'autorisée qu'après leur arrivée.
    expect(outcome.early).toEqual({ resolved: false, elevations: false });
    expect(outcome.late).toEqual({ resolved: true, elevations: true });
    expect(errors).toEqual([]);
  });

  test('altitudes : un lot trop étendu est recoupé plutôt que perdu', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Le serveur refuse une requête couvrant plus de 400 tuiles de relief
    // (long voyage). Simulé ici par un seuil en points — le contrat testé
    // est la réponse `too-many-tiles`, pas le compte de tuiles : au-delà de
    // 50 points d'un coup, le lot doit être recoupé en morceaux acceptés.
    await offline3d(page, {
      elevationReply: async (route, points) => {
        if (points.length > 50) {
          await route.fulfill({ status: 400, json: { success: false, error: 'too-many-tiles', message: 'Zone trop étendue' } });
        } else {
          await route.fulfill({ json: { success: true, elevations: points.map(() => 500), unavailable: 0 } });
        }
      },
    });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    // Altitudes du trait ET sonde du relief (des milliers de points) :
    // toutes aboutissent malgré les rejets.
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    await expect.poll(async () => (await view3d(page)).terrainCamera?.current ?? false, { timeout: 60_000 }).toBe(true);
    expect((await view3d(page)).error).toBeNull();
    expect(errors).toEqual([]);
  });

  test('capture : une tuile du fond en erreur est retentée au lieu de figer blanc', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Panne passagère : la première demande de chaque tuile échoue (503 du
    // relais), les suivantes servent — MapLibre ne retente jamais de
    // lui-même, la zone figerait blanche dans toute la vidéo.
    const failed = new Set();
    await offline3d(page, {
      tilesReply: async (route) => {
        const url = route.request().url();
        if (!failed.has(url)) {
          failed.add(url);
          await route.fulfill({ status: 503, body: 'panne' });
        } else {
          await route.fulfill({ body: BLANK_TILE, contentType: 'image/png' });
        }
      },
    });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    // Tuiles en erreur au montage de la carte — sinon le test ne prouve rien.
    await expect.poll(async () => (await view3d(page)).tilesErrored ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
    const after = await page.evaluate(async () => {
      const engine = (await import('/static/js/lifecycle_engine.mjs')).lifecycleEngine();
      await engine.captureReady(1);
      return window.getParcoursSnapshot().view3d.tilesErrored;
    });
    expect(after).toBe(0);
    expect(errors).toEqual([]);
  });

  test('capture : un fond de carte indisponible est refusé au lieu de filmer des zones vides', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Panne durable : TOUTES les tuiles du fond échouent (503 du relais) —
    // la retentative n'y peut rien. La barrière de la capture doit rejeter
    // (l'enregistrement est alors abandonné avec la cause) plutôt que de
    // composer chaque image sur un fond vide.
    await offline3d(page, { tilesReply: (route) => route.fulfill({ status: 503, body: 'panne' }) });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    // Tuiles en erreur au montage de la carte — sinon le test ne prouve rien.
    await expect.poll(async () => (await view3d(page)).tilesErrored ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
    const outcome = await page.evaluate(async () => {
      // Budget réduit : 45 s par défaut, inacceptable en test.
      window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS = 4000;
      const engine = (await import('/static/js/lifecycle_engine.mjs')).lifecycleEngine();
      let message = null;
      try {
        await engine.captureReady(1);
      } catch (err) {
        message = err?.message || String(err);
      }
      return { message, errored: window.getParcoursSnapshot().view3d.tilesErrored };
    });
    expect(outcome.errored).toBeGreaterThan(0);   // la panne est toujours là
    expect(outcome.message).toContain('fond de carte');
    expect(errors).toEqual([]);
  });

  test('capture : un relief indisponible est refusé au lieu de filmer un terrain incomplet', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    // Le relief est structurel quand il est activé : contrairement à une
    // absence de cache IGN (tuile transparente légitime), des tuiles DEM en
    // erreur ne dessinent rien. La capture doit refuser l'image.
    await page.route('**/survol3d/terrain/**', (route) => route.fulfill({ status: 503, body: 'panne' }));
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    const outcome = await page.evaluate(async () => {
      window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS = 4000;
      const engine = (await import('/static/js/lifecycle_engine.mjs')).lifecycleEngine();
      let message = null;
      try {
        await engine.captureReady(1);
      } catch (err) {
        message = err?.message || String(err);
      }
      return { message, errored: window.getParcoursSnapshot().view3d.tilesErrored };
    });
    expect(outcome.errored).toBeGreaterThan(0);
    expect(outcome.message).toContain('relief');
    expect(errors).toEqual([]);
  });

  test("capture : un ombrage indisponible n'est que signalé, sans bloquer l'export", async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Relief coupé mais ombrage actif : l'ombrage reste un calque visible
    // indépendant (commentaire de l'interface). Il doit être attendu un peu,
    // puis accepté avec avertissement — pas faire échouer toute la vidéo.
    await request.put('/api/settings', { data: { survol3d: { terrain: false, hillshade: true } } });
    await offline3d(page);
    await page.route('**/survol3d/terrain/**', (route) => route.fulfill({ status: 503, body: 'panne' }));
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    const outcome = await page.evaluate(async () => {
      window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS = 4000;
      const engine = (await import('/static/js/lifecycle_engine.mjs')).lifecycleEngine();
      const started = performance.now();
      let message = null;
      try {
        await engine.captureReady(1);
      } catch (err) {
        message = err?.message || String(err);
      }
      return { message, elapsed: performance.now() - started };
    });
    expect(outcome.message).toBeNull();
    expect(outcome.elapsed).toBeGreaterThan(2500);
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'ombrage du relief' })).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test("capture : une panne durable de l'ombrage n'est attendue qu'à la première image", async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Même panne que le test précédent, mais deux images consécutives à vue
    // identique : la seconde ne doit pas repayer l'attente de grâce — sinon
    // une vidéo exportée pendant une panne d'ombrage ajouterait ~5 s par
    // image (mesuré 2026-12 : 5065 ms puis 5243 ms avant la correction).
    await request.put('/api/settings', { data: { survol3d: { terrain: false, hillshade: true } } });
    await offline3d(page);
    await page.route('**/survol3d/terrain/**', (route) => route.fulfill({ status: 503, body: 'panne' }));
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    const waits = await page.evaluate(async () => {
      window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS = 4000;
      const engine = (await import('/static/js/lifecycle_engine.mjs')).lifecycleEngine();
      const times = [];
      for (let i = 0; i < 2; i++) {
        const started = performance.now();
        await engine.captureReady(1);
        times.push(Math.round(performance.now() - started));
      }
      return times;
    });
    // Première image : l'attente de grâce (plafonnée au budget réduit de
    // 4 s en test) est payée une fois. Seconde : la panne est connue,
    // l'image part aussitôt — large marge sous les 4 s pour les machines
    // lentes, très au-dessus du simple repos de la carte.
    expect(waits[0]).toBeGreaterThan(2500);
    expect(waits[1]).toBeLessThan(2000);
    expect(errors).toEqual([]);
  });

  test('diagnostic avant export : contrôles favorables et avertissements informatifs', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Une altitude ponctuellement inconnue : le parcours reste calculable
    // (comblement le long du trait), mais le manque doit être annoncé avant
    // export comme le sont les trajets estimés.
    await offline3d(page, {
      elevationReply: (route, points) => route.fulfill({
        json: { success: true, elevations: points.map((_, i) => (i === 0 ? null : 500)), unavailable: 1 },
      }),
    });
    await openParcoursPage(page);
    await page.locator('a[href="#animation"]').click();
    await page.locator('#recordingConfigTab').click();
    const box = page.locator('#parcours3dExportDiagnostic');
    // Hors vue 3D, aucun bilan de survol ne parasite l'export ordinaire.
    await expect(box).toBeHidden();
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);

    await expect(box).toBeVisible();
    await expect(box).toContainText('Vérification du survol 3D');
    await expect(box).toContainText('Fond de carte disponible', { timeout: 15_000 });
    await expect(box).toContainText('Relief disponible');
    await expect(box).toContainText('Trajectoire calculée');
    await expect(box).toContainText('Résolution compatible');
    // Le week-end du jeu d'essai n'a pas de géométrie routée : les trajets
    // estimés sont annoncés AVANT de lancer un export potentiellement long.
    await expect(box).toContainText(/\d+ trajets sont estimés/);
    await expect(box).toContainText('1 altitude est inconnue');
    await expect(box).toContainText('L’export est possible avec certaines limitations.');
    await expect(box).not.toContainText('Des erreurs peuvent faire échouer l’export');
    await expect(box).toHaveClass(/alert-warning/);
    expect(errors).toEqual([]);
  });

  test('diagnostic avant export : une tuile en erreur est distinguée d’un simple avertissement', async ({ page, request }) => {
    test.setTimeout(120_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Panne durable du fond seulement : le diagnostic doit la classer en
    // erreur — cause connue d'un export refusé — sans la confondre avec les
    // avertissements informatifs (trajets estimés, par exemple).
    await offline3d(page, { tilesReply: (route) => route.fulfill({ status: 503, body: 'panne' }) });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);

    await page.locator('a[href="#animation"]').click();
    await page.locator('#recordingConfigTab').click();
    const box = page.locator('#parcours3dExportDiagnostic');
    await expect(box).toBeVisible();
    await expect(box).toContainText('Fond de carte indisponible — l’export risque d’échouer', { timeout: 15_000 });
    await expect(box).toContainText('Relief disponible');
    await expect(box).toContainText(/\d+ trajets sont estimés/);
    await expect(box).toContainText('Des erreurs peuvent faire échouer l’export');
    await expect(box).toHaveClass(/alert-danger/);
    expect(errors).toEqual([]);
  });

  test("regard libre pendant l'enregistrement : ni double-clic ni bouton ne réalignent", async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    await page.locator('a[href="#animation"]').click();
    await page.locator('#recordingConfigTab').click();
    // Pivot en pause (scénario réel : cadrage choisi en situation), arrêt de
    // l'aperçu — l'écart survit et part en export.
    const q = await page.evaluate(() => Math.ceil(window.getParcoursSnapshot().timeline.stopQ[2]));
    await page.evaluate(async (qu) => {
      const app = await import('/static/js/index.js');
      app.options.record.fps = 12;
      app.startPausedPreview();
      app.seekAnimationToDate(new Date(2000, 0, 1 + qu));
    }, q);
    await expect.poll(async () => (await view3d(page)).q, { timeout: 30_000 }).toBeGreaterThanOrEqual(q - 1);
    const box = await page.locator('#map').boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 110, cy, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await view3d(page)).look.bearing, { timeout: 10_000 }).toBeGreaterThan(10);
    const lookBearing = (await view3d(page)).look.bearing;
    await stopPlayback(page);
    await expect.poll(async () => (await view3d(page)).playing, { timeout: 30_000 }).toBe(false);

    // Export lancé : l'écart est filmé, le rappel de l'onglet Export se
    // retire (son bouton serait inopérant — le regard ne peut plus changer
    // jusqu'à la fin de la capture).
    await page.locator('#btnQuickExport').click({ force: true });
    await expect.poll(async () => (await view3d(page)).lookFrame?.bearing ?? 0, { timeout: 30_000 }).toBeGreaterThan(10);
    await expect(page.locator('#parcours3dLookExportNotice')).toBeHidden({ timeout: 10_000 });

    // Double-clic sur la carte pendant la capture : avant la correction, il
    // réalignait le regard en pleine vidéo — la caméra revenait brutalement
    // dans l'axe du parcours au milieu du film (constat de revue 2026-12).
    await page.mouse.dblclick(cx, cy);
    await page.waitForTimeout(400);
    expect((await view3d(page)).look.bearing).toBeCloseTo(lookBearing, 3);

    await page.locator('#btnQuickStop').click({ force: true });
    await expect.poll(async () => (await view3d(page)).playing, { timeout: 30_000 }).toBe(false);
    // Capture terminée : le verrou tombe, le rappel et son bouton reviennent
    // — l'utilisateur peut réaligner pour la lecture suivante.
    await expect(page.locator('#parcours3dLookExportNotice')).toBeVisible({ timeout: 10_000 });
    expect(errors).toEqual([]);
  });

  test('la bascule 3D est bloquée pendant un enregistrement', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    expect((await request.put('/api/settings', { data: { parcours_animation: { rhythm_mode: 'rate', days_per_second: 5, extra_end_seconds: 0 } } })).ok())
      .toBeTruthy();
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    // Enregistrement image par image en vue 3D : la composition dépend de
    // la carte 3D — la quitter (ou y entrer) en cours filmerait une vidéo
    // incohérente.
    await page.locator('a[href="#animation"]').click();
    await page.locator('#recordingConfigTab').click();
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.options.record.fps = 12;
    });
    await page.locator('#btnQuickExport').click({ force: true });
    await expect.poll(async () => (await view3d(page)).playing, { timeout: 60_000 }).toBe(true);
    // Le sélecteur de la barre d'outils est désactivé visuellement (la
    // pause n'existe pas en enregistrement) — le clic forcé ci-dessous
    // éprouve la garde côté logique, pas l'aspect.
    await expect(seg2d(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(seg3d(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#parcoursViewSwitchToolbar')).toHaveClass(/is-playback-disabled/);
    await seg2d(page).click({ force: true });
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'changer de vue pendant un enregistrement' })).toBeVisible({ timeout: 10_000 });
    expect((await view3d(page)).active).toBe(true);
    await page.waitForTimeout(1000);
    expect((await view3d(page)).active).toBe(true);
    // Regard libre bloqué pareil : la vidéo suit toujours la pose guidée.
    const box = await page.locator('#map').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect((await view3d(page)).look).toEqual({ bearing: 0, pitch: 0 });
    await page.locator('#btnQuickStop').click({ force: true });
    await expect.poll(async () => (await view3d(page)).playing, { timeout: 30_000 }).toBe(false);
    expect(errors).toEqual([]);
  });

  test('lecture et saut en vue 3D : la position de lecture pilote la caméra 3D', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());

    // Aperçu : préparation de la carte d'abord, puis lecture jusqu'au bout.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(async () => (await view3d(page)).preparation?.poses ?? 0, { timeout: 120_000 }).toBeGreaterThan(2);
    await expect.poll(playback, { timeout: 30_000 }).toBe('playing');
    await expect.poll(async () => (await view3d(page)).reachedShown, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    const during = await view3d(page);
    expect(during.playing).toBe(true);
    expect(during.camera.pitch).toBeGreaterThan(50);
    expect(during.head).not.toBeNull();
    // Pas de bulle OpenLayers sur la carte 3D.
    expect(await page.evaluate(async () => (await import('/static/js/lifecycle_engine.mjs')).lifecycleEngine().popupAt([10, 10]))).toBeNull();
    await expect.poll(playback, { timeout: 180_000 }).toBe('idle');
    // Fin : retour au repos (vue d'ensemble, rien de parcouru).
    const rest = await view3d(page);
    expect(rest.playing).toBe(false);
    expect(rest.progress).toBe(0);
    expect(rest.reachedShown).toBe(-1);

    // Saut en pause, comme la barre de chronologie : quantum q visé par sa
    // date fictive (2000-01-01 + q).
    const q = await page.evaluate(() => Math.ceil(window.getParcoursSnapshot().timeline.stopQ[2]));
    await page.evaluate(async (q) => {
      const pkg = await import('/static/js/index.js');
      pkg.startPausedPreview();
      pkg.seekAnimationToDate(new Date(2000, 0, 1 + q));
    }, q);
    await expect.poll(async () => (await view3d(page)).q, { timeout: 30_000 }).toBeGreaterThanOrEqual(q - 1);
    const sought = await view3d(page);
    expect(sought.reachedShown).toBeGreaterThanOrEqual(2);
    expect(sought.progress).toBeGreaterThan(0);
    expect(sought.progress).toBeLessThan(1);
    // Le point visé est au centre de la carte 3D (altitude fournie), la tête
    // près de lui.
    // Taille CSS du canvas, pas le bitmap : la qualité adaptative réduit la
    // densité de rendu quand la lecture peine — width/dpr ne vaut alors plus
    // la taille affichée.
    const [w, h] = [sought.canvas.cssWidth, sought.canvas.cssHeight];
    expect(Math.abs(sought.centerPx.x - w / 2)).toBeLessThan(40);
    expect(Math.abs(sought.centerPx.y - h / 2)).toBeLessThan(40);
    expect(Math.abs(sought.headPx.x - w / 2)).toBeLessThan(w * 0.25);
    expect(Math.abs(sought.headPx.y - h / 2)).toBeLessThan(h * 0.25);
    await page.locator('#btnQuickStop').click();
    await expect.poll(playback).toBe('idle');
    expect(errors).toEqual([]);
  });

  test('regard libre pendant la lecture : glisser pivote la vue, double-clic réaligne, pause reposée', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());
    const look = async () => (await view3d(page)).look;

    // Lecture : le regard part aligné sur le trajet.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 120_000 }).toBe('playing');
    await expect.poll(async () => (await view3d(page)).reachedShown, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    expect(await look()).toEqual({ bearing: 0, pitch: 0 });

    const box = await page.locator('#map').boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    // Glisser vers la droite : la vue tourne à droite (écart positif),
    // persistant tant que la caméra guidée continue d'être pilotée.
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(cx + i * 25, cy, { steps: 2 });
    await page.mouse.up();
    await expect.poll(async () => (await look())?.bearing ?? 0, { timeout: 10_000 }).toBeGreaterThan(10);
    // Glisser vers le haut : le regard monte vers l'horizon.
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) await page.mouse.move(cx + 150, cy - i * 15, { steps: 2 });
    await page.mouse.up();
    await expect.poll(async () => (await look())?.pitch ?? 0, { timeout: 10_000 }).toBeGreaterThan(5);
    // L'écart persiste dans le temps (la caméra guidée est recalculée à
    // chaque image : sans mémorisation, il serait effacé à l'image suivante).
    const kept = (await look()).bearing;
    await page.waitForTimeout(600);
    expect(Math.abs((await look()).bearing - kept)).toBeLessThan(1);
    // Double-clic : réaligné sur le trajet.
    await page.mouse.dblclick(cx, cy);
    await expect.poll(async () => (await look())?.bearing ?? 99, { timeout: 10_000 }).toBe(0);
    expect((await look()).pitch).toBe(0);
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');

    // En pause (lecture figée, plus aucune image pilotée) : le glisser
    // pivote la caméra tout de suite, sans attendre la reprise.
    const q = await page.evaluate(() => Math.ceil(window.getParcoursSnapshot().timeline.stopQ[2]));
    await page.evaluate(async (q) => {
      const pkg = await import('/static/js/index.js');
      pkg.startPausedPreview();
      pkg.seekAnimationToDate(new Date(2000, 0, 1 + q));
    }, q);
    await expect.poll(async () => (await view3d(page)).q, { timeout: 30_000 }).toBeGreaterThanOrEqual(q - 1);
    const before = (await view3d(page)).camera.bearing;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) await page.mouse.move(cx + i * 30, cy, { steps: 2 });
    await page.mouse.up();
    await expect.poll(async () => (await view3d(page)).camera.bearing - before, { timeout: 10_000 }).toBeGreaterThan(10);
    expect((await look()).bearing).toBeGreaterThan(10);

    // En pause, hors course contre la fin du parcours : relâchement au-dessus
    // de l'en-tête, donc hors du canevas. La capture du pointeur doit quand
    // même recevoir pointerup — sinon le geste reste ouvert et le simple
    // retour de la souris, bouton levé, pivote encore.
    const headerBox = await page.locator('#appHeader').boundingBox();
    expect(headerBox).not.toBeNull();
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 3; i++) await page.mouse.move(cx + i * 25, cy, { steps: 2 });
    await page.mouse.move(headerBox.x + headerBox.width / 2, headerBox.y + headerBox.height / 2, { steps: 3 });
    await page.mouse.up();
    const released = (await look()).bearing;
    await page.mouse.move(cx + 240, cy, { steps: 8 });
    await page.waitForTimeout(250);
    expect(Math.abs((await look()).bearing - released)).toBeLessThan(0.5);
    await page.locator('#btnQuickStop').click();
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');
    expect(errors).toEqual([]);
  });

  test('regard libre et relief : la caméra est retenue devant les montagnes', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    // Massifs entourant la plaine du parcours, posés sur queryTerrainElevation
    // — la méthode est résolue à chaque appel sur le prototype, le patch vaut
    // pour la carte déjà créée. Un monde en tuiles serait non déterministe :
    // derrière la caméra, l'altitude est lue dans les tuiles mères grossières
    // chargées ou non selon le timing (mesuré en sonde, 2026-12-20). Le
    // contrat vérifié ici est l'intégration : la pose est retenue d'après le
    // relief lu ; la géométrie elle-même est aux tests unitaires.
    await page.evaluate(() => {
      const M = 0.004;
      const [w, e, s, n] = [6.115 - M, 6.17 + M, 45.855 - M, 45.905 + M];
      const proto = window.maplibregl.Map.prototype;
      if (!proto.__testTerrainPatched) {
        const original = proto.queryTerrainElevation;
        proto.queryTerrainElevation = function (ll) {
          if (window.__testTerrainElev) return window.__testTerrainElev(ll);
          return original.call(this, ll);
        };
        proto.__testTerrainPatched = true;
      }
      window.__testTerrainElev = (ll) => (ll[0] >= w && ll[0] <= e && ll[1] >= s && ll[1] <= n ? 500 : 8000);
    });
    // Lecture en pause au-delà de l'intro : caméra posée par la trajectoire,
    // inclinaison du réglage (62°, plaine côté sonde du serveur).
    const q = await page.evaluate(() => Math.ceil(window.getParcoursSnapshot().timeline.stopQ[2]));
    await page.evaluate(async (q) => {
      const pkg = await import('/static/js/index.js');
      pkg.startPausedPreview();
      pkg.seekAnimationToDate(new Date(2000, 0, 1 + q));
    }, q);
    await expect.poll(async () => (await view3d(page)).q, { timeout: 30_000 }).toBeGreaterThanOrEqual(q - 1);
    const box = await page.locator('#map').boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    // Glisser vers le haut : le regard monte vers l'horizon — l'écart est
    // bien pris (regard libre), mais la pose réelle est retenue par les
    // massifs : sans le plafond temps réel, la caméra à 62° + l'écart
    // reculerait DANS le relief qui entoure la plaine.
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(cx, cy - i * 30, { steps: 2 });
    await page.mouse.up();
    const lookPitch = async () => (await view3d(page)).look.pitch;
    await expect.poll(lookPitch, { timeout: 10_000 }).toBeGreaterThan(10);
    await expect.poll(async () => (await view3d(page)).camera?.pitch ?? 99, { timeout: 10_000 }).toBeLessThan(50);
    // Sans la retenue, la pose suivrait le regard : bien au-delà du réglage.
    expect((await view3d(page)).camera.pitch).toBeLessThan(62 + (await lookPitch()) - 15);
    await page.locator('#btnQuickStop').click();
    expect(errors).toEqual([]);
  });

  test('antiméridien : la traversée du méridien 180 ne fait pas le tour du monde', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request, { file: path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'my-finds-antimeridian.gpx') });
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    // Positions de la caméra le long du premier trajet (la traversée) :
    // elle doit rester au voisinage du méridien — sans le déroulé, la tête
    // interpolée passait par la longitude 0, de l'autre côté du monde.
    const span = await page.evaluate(() => {
      const q = window.getParcoursSnapshot().timeline.stopQ;
      return { q0: q[0], q1: q[1] };
    });
    const samples = [];
    for (const f of [0.25, 0.5, 0.75]) {
      const q = Math.ceil(span.q0 + (span.q1 - span.q0) * f);
      await page.evaluate(async (q) => {
        const pkg = await import('/static/js/index.js');
        pkg.startPausedPreview();
        pkg.seekAnimationToDate(new Date(2000, 0, 1 + q));
      }, q);
      await expect.poll(async () => (await view3d(page)).q ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(q - 1);
      const center = (await view3d(page)).camera?.center;
      samples.push(center?.[0]);
      // La longitude rendue reste près du méridien (MapLibre la normalise
      // à ±180 : 179,9 comme −179,9 — jamais vers 0).
      expect(Math.abs(center[0]) > 170, `lon ${center[0]} à f=${f}`).toBe(true);
    }
    await page.locator('#btnQuickStop').click();
    expect(errors).toEqual([]);
  });

  test('qualité adaptative : la densité descend d\'elle-même quand la lecture peine', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    // La préparation et le démarrage restent à pleine vitesse : sans tuiles
    // prêtes, le freinage de la lecture fige la production de frames sous le
    // ralenti — et il n'y a plus rien à mesurer. La machine n'est étranglée
    // (ralentissement processeur réel, ×20) qu'une fois la lecture lancée.
    // Le chromium headless rend en logiciel, y est naturellement lent, mais
    // le test ne dépend pas de la vitesse de l'environnement : la chaîne
    // complète mesure → décision → application est vérifiée.
    const cdp = await page.context().newCDPSession(page);
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 90_000 }).toBe('playing');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 });
    const quality = async () => (await view3d(page)).quality;
    const screen = (await quality())?.screen ?? 1;
    // La lecture produit ses images trop lentement : la densité descend
    // d'elle-même, la mesure de cadence est exposée, le plancher tient.
    await expect.poll(async () => (await quality())?.ratio ?? 1, { timeout: 40_000, intervals: [500, 1000, 1000] }).toBeLessThan(screen);
    const adapted = await quality();
    expect(adapted.fps).toBeLessThan(24);
    expect(adapted.ratio).toBeGreaterThanOrEqual(0.4);
    expect(adapted.ratio).toBeLessThan(screen);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    // La lecture est pilotée au temps réel : elle a pu se terminer
    // d'elle-même pendant la phase ralentie — le bouton est alors caché.
    const stop = page.locator('#btnQuickStop');
    if (await stop.isVisible()) await stop.click();
    expect(errors).toEqual([]);
  });

  test('demandes d\'altitude : la réouverture ne repose aucune demande, tout est déjà connu', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    // Chaque point demandé au serveur est compté — la sonde du relief en
    // demande des milliers à la première visite.
    let posted = 0;
    await offline3d(page, {
      elevationReply: async (route, points) => {
        posted += points.length;
        await route.fulfill({ json: { success: true, elevations: points.map(() => 500), unavailable: 0 } });
      },
    });
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => {
      const t = (await view3d(page)).terrainCamera;
      return Boolean(t?.probed && t?.current);
    }, { timeout: 60_000 }).toBe(true);
    const firstRun = posted;
    expect(firstRun).toBeGreaterThan(1000);
    // Sortie puis retour : même chronologie, mêmes réglages — la sonde est
    // refaite aux mêmes points, dont l'altitude ne change jamais. Sans le
    // cache au point près, tout repartait au serveur.
    posted = 0;
    await seg2d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 30_000 }).toBe(false);
    await seg3d(page).click();
    await expect.poll(async () => {
      const t = (await view3d(page)).terrainCamera;
      return Boolean(t?.probed && t?.current);
    }, { timeout: 60_000 }).toBe(true);
    expect(posted, `points repartis au serveur à la réouverture (première visite : ${firstRun})`).toBe(0);
    await seg2d(page).click();
    expect(errors).toEqual([]);
  });

  test('photos, fiches et géocacheur projetés sur la carte 3D', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    const parcours = await createWeekend(request);
    const photo = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'parcours-photos', 'telephone.jpg');
    const sent = await request.post(`/api/parcours/${parcours.id}/photos`, {
      multipart: { photo: { name: 'telephone.jpg', mimeType: 'image/jpeg', buffer: readFileSync(photo) } },
    });
    expect(sent.ok()).toBeTruthy();
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    // Fiche de l'étape en cours (thème, en mémoire : rien à remettre).
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.options.point.parcoursInfo = { ...(app.options.point.parcoursInfo || {}), near: 'current', fixed: 'none' };
    });
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const slot = await page.evaluate(() => window.getParcoursSnapshot().photoSlots[0]);
    expect(slot).toBeTruthy();

    // « Voir sur la carte » : aperçu en pause sur le créneau de la photo.
    await page.locator('a[href="#photos"]').click();
    await page.locator(`.parcours-photo-thumb[data-photo-id="${slot.photoId}"]`).click();
    await page.locator('.parcours-photo-preview').click();
    await expect.poll(async () => (await page.evaluate(() => window.getParcoursSnapshot().photoCards.length)), { timeout: 30_000 }).toBeGreaterThan(0);
    const state = await page.evaluate(() => {
      const s = window.getParcoursSnapshot();
      return { cards: s.photoCards, view: s.photoView, info: s.info.play, v: s.view3d };
    });
    expect(state.v.playing).toBe(true);
    // Carte photo à l'écran, près de son étape PROJETÉE sur la carte 3D.
    const stopIndex = slot.stop;
    expect(stopIndex).toBeGreaterThanOrEqual(0);
    const [sx, sy] = state.v.stopPx[stopIndex].map((v) => v * state.view.ratio);
    const card = state.cards[0];
    expect(card.x).toBeGreaterThan(0);
    expect(card.x).toBeLessThan(state.view.width);
    expect(Math.hypot(card.x - sx, card.y - sy)).toBeLessThan(state.view.width * 0.4);
    // Fiche de l'étape en cours dessinée.
    expect(state.info.near).toContain(state.info.current);
    // Géocacheur : au bout du trait, à l'écran.
    expect(state.v.headPx.x).toBeGreaterThan(0);
    expect(state.v.headPx.y).toBeGreaterThan(0);
    await page.locator('#btnQuickStop').click();
    expect(errors).toEqual([]);
  });

  test('météo : pluie sur la carte 3D, éclairage mené par le vrai soleil', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    const { id } = await createWeekend(request);
    await request.patch(`/api/parcours/${id}`, { data: { weather: { enabled: true } } });
    const errors = collectErrors(page);
    await offline3d(page);
    // Pluie toute la journée ; heures d'un fuseau à UTC + 14 : à 14 h, il est
    // minuit UTC et le soleil est couché sur la carte.
    await page.route('**/api/parcours/*/weather', async (route) => {
      const { points } = route.request().postDataJSON();
      const fill = (value) => new Array(24).fill(value);
      const cell = (date) => {
        const start = Date.parse(`${date}T00:00:00+14:00`) / 1000;
        return {
          timezone: 'Pacific/Kiritimati', offset: 50400, elevation: 450, time: fill(0).map((_, h) => start + h * 3600),
          temp: fill(12), code: fill(61), precip: fill(2), snow: fill(0), cloud: fill(100),
          wind: fill(10), windDir: fill(90), isDay: fill(0), sunrise: null, sunset: null,
        };
      };
      await route.fulfill({ json: {
        success: true, error: null, message: null, keys: points.map((p) => p.date), altitudes: points.map(() => 450),
        cells: Object.fromEntries(points.map((p) => [p.date, cell(p.date)])),
      } });
    });
    await openParcoursPage(page);
    await expect.poll(async () => (await snapshot(page)).weather.days[1]?.text ?? '').toMatch(/^Pluie/);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 30_000 }).toBe(true);
    const q = (await snapshot(page)).timeline.stopQ[1] + 2;
    await page.evaluate(async (quantum) => {
      const app = await import('/static/js/index.js');
      await app.startPausedPreview();
      app.seekAnimationToDate(new Date(2000, 0, 1 + quantum));
    }, q);
    await expect.poll(async () => (await snapshot(page)).weather.scene?.layers ?? [], { timeout: 30_000 })
      .toMatchObject([{ sky: 'rain', wind: -10 }]);
    // En plein après-midi au cadran : l'éclairage est pourtant celui de la nuit.
    await expect.poll(async () => { const c = (await view3d(page)).lightClock; return c === null ? 0 : Math.abs(c - 720) / 60; }).toBeGreaterThan(7);
    if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/ambiance-3d.png` });
    await stopPlayback(page);
    expect(errors).toEqual([]);
  });

  test('flashs de découverte dessinés sur la carte 3D en lecture', async ({ page, request }) => {
    test.setTimeout(240_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    const flashes = () => page.evaluate(() => window.getParcoursSnapshot().playStops?.flashes ?? -1);

    // Lecture : le flash de chaque étape atteinte est dessiné dans sa
    // fenêtre — le sondage répété finit par en croiser un.
    await page.locator('#btnQuickPreview').click();
    await expect.poll(async () => (await view3d(page)).playing, { timeout: 120_000 }).toBe(true);
    await expect.poll(flashes, { timeout: 60_000, intervals: [100, 150, 200, 250] }).toBeGreaterThan(0);
    await page.locator('#btnQuickStop').click();

    // Réglé sur « Aucun », plus aucun flash.
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.options.flash.mode = 'none';
    });
    await page.locator('#btnQuickPreview').click();
    await expect.poll(async () => (await view3d(page)).playing, { timeout: 120_000 }).toBe(true);
    await expect.poll(async () => (await view3d(page)).reachedShown, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
    expect(await flashes()).toBe(0);
    await page.locator('#btnQuickStop').click();
    expect(errors).toEqual([]);
  });

  test('clic sur une étape en 3D : bulle ouverte, suivie à la caméra, « Déplacer » sort de la vue', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expect.poll(async () => (await view3d(page)).stopPx?.length || 0, { timeout: 60_000 }).toBeGreaterThan(0);
    // Projection stabilisée : tant que les tuiles de relief montent, la
    // consultation d'altitude de map.project retourne 0 et les positions
    // sont encore à plat — cliquer là où le marqueur sera, pas où il n'est
    // pas encore. Positions lues deux fois à 400 ms d'intervalle, égales.
    await expect.poll(async () => {
      const a = JSON.stringify((await view3d(page)).stopPx);
      await page.waitForTimeout(400);
      return a === JSON.stringify((await view3d(page)).stopPx);
    }, { timeout: 30_000, intervals: [500, 800, 1200] }).toBe(true);

    // Clic de la souris à la projection de l'étape `index` (pixels du
    // viewport → pixels de page par la boîte de la carte).
    const clickStop = async (index) => {
      const [px, py] = (await view3d(page)).stopPx[index];
      const box = await page.locator('#map').boundingBox();
      await page.mouse.click(box.x + px, box.y + py);
    };
    // Un point de la carte éloigné de toute projection d'étape et réellement
    // sur le canevas (pas sur la bulle, le titre ou un panneau, qui avalent
    // le clic) : le clic vide, qui doit fermer la bulle.
    const emptyPoint = async () => {
      const stops = (await view3d(page)).stopPx;
      const box = await page.locator('#map').boundingBox();
      for (let x = 40; x < box.width - 40; x += 60) {
        for (let y = 40; y < box.height - 40; y += 60) {
          if (!stops.every(([sx, sy]) => Math.hypot(sx - x, sy - y) > 70)) continue;
          const onCanvas = await page.evaluate(([cx, cy]) => {
            const hit = document.elementFromPoint(cx, cy);
            return hit?.classList?.contains('maplibregl-canvas') === true;
          }, [box.x + x, box.y + y]);
          if (onCanvas) return [box.x + x, box.y + y];
        }
      }
      return [box.x + box.width - 20, box.y + box.height - 20];
    };

    await clickStop(0);
    const bubble = page.locator('#gcPopup.is-visible .parcours-bubble');
    await expect(bubble).toBeVisible({ timeout: 10_000 });
    expect(await bubble.getAttribute('data-stop-key')).toBeTruthy();
    await expect(page.locator('#gcPopup .parcours-bubble-move')).toBeVisible();

    // Clic vide : la bulle se ferme.
    const [ex, ey] = await emptyPoint();
    await page.mouse.click(ex, ey);
    await expect(page.locator('#gcPopup.is-visible')).toHaveCount(0);

    // Rouverte puis rotation de la caméra : la bulle reste ouverte et suit
    // la projection de l'étape — sans suivi, elle resterait à l'ancienne
    // place, loin de la nouvelle projection.
    await clickStop(0);
    await expect(bubble).toBeVisible({ timeout: 10_000 });
    const before = await page.locator('#gcPopup').boundingBox();
    const [pxBefore] = (await view3d(page)).stopPx[0];
    const box = await page.locator('#map').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 260, box.y + box.height / 2, { steps: 12 });
    await page.mouse.up();
    // La caméra a bougé : la projection de l'étape a changé.
    await expect.poll(async () => (await view3d(page)).stopPx[0][0], { timeout: 10_000 }).not.toBe(pxBefore);
    await expect(page.locator('#gcPopup.is-visible')).toHaveCount(1);
    const [nx, ny] = (await view3d(page)).stopPx[0];
    const after = await page.locator('#gcPopup').boundingBox();
    const boxAfter = await page.locator('#map').boundingBox();
    const popupCx = after.x - boxAfter.x + after.width / 2;
    const popupCy = after.y - boxAfter.y + after.height / 2;
    expect(Math.hypot(popupCx - nx, popupCy - ny)).toBeLessThan(160);
    expect(Math.hypot(before.x - after.x, before.y - after.y)).toBeGreaterThan(40);

    // « Déplacer » : sortir de la vue 3D, qui ne permet pas le geste.
    await page.locator('#gcPopup .parcours-bubble-move').click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 30_000 }).toBe(false);
    expect(errors).toEqual([]);
  });

  // Poser un lieu en 3D (clic droit « Poser un lieu ici », ou « Pointer sur
  // la carte » du formulaire) : la position se lit sur la carte 3D. Avant,
  // elle venait de la vue OpenLayers, masquée et désalignée de la caméra 3D
  // — un parking posé sur une route atterrissait au sommet d'une montagne.
  // La carte est d'abord glissée : la vue OpenLayers, elle, ne bouge pas, la
  // coordonnée qu'elle donnerait sous le pointeur est alors loin de l'étape.
  test('poser un lieu en 3D : la position est celle du point cliqué sur la carte 3D', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    await expect.poll(async () => (await view3d(page)).stopPx?.length || 0, { timeout: 60_000 }).toBeGreaterThan(0);
    const box = await page.locator('#map').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 10 });
    await page.mouse.up();
    // Projection stabilisée (inertie du glisser, relief monté) : deux relevés
    // identiques à 400 ms d'intervalle — cf. « clic sur une étape en 3D ».
    await expect.poll(async () => {
      const a = JSON.stringify((await view3d(page)).stopPx);
      await page.waitForTimeout(400);
      return a === JSON.stringify((await view3d(page)).stopPx);
    }, { timeout: 30_000, intervals: [500, 800, 1200] }).toBe(true);

    // Distance en mètres entre deux [lon, lat] (équirectangulaire, assez
    // juste à cette échelle).
    const meters = ([lon1, lat1], [lon2, lat2]) => {
      const k = Math.PI / 180;
      const x = (lon2 - lon1) * k * Math.cos(((lat1 + lat2) / 2) * k);
      return Math.hypot(x, (lat2 - lat1) * k) * 6371000;
    };
    const draftLonLat = () => page.evaluate(async () => {
      const { parseLatLon } = await import('/static/js/coords_parse.mjs');
      const p = parseLatLon(document.getElementById('parcoursPlaceCoords').value);
      return p ? [p.lon, p.lat] : null;
    });
    // Étape la plus proche du centre : loin des bords et des panneaux.
    const target = async () => {
      const v = await view3d(page);
      let best = 0;
      v.stopPx.forEach(([x, y], i) => {
        const [bx, by] = v.stopPx[best];
        if (Math.hypot(x - box.width / 2, y - box.height / 2) < Math.hypot(bx - box.width / 2, by - box.height / 2)) best = i;
      });
      return { px: v.stopPx[best], lonLat: v.stopLonLat[best] };
    };

    // Clic droit sur l'étape → « Poser un lieu ici ».
    const first = await target();
    await page.mouse.click(box.x + first.px[0], box.y + first.px[1], { button: 'right' });
    await page.locator('#gcPopup .parcours-bubble-add-place').click();
    await expect(page.locator('#parcoursPlaceForm')).toBeVisible();
    await expect.poll(draftLonLat).not.toBeNull();
    expect(meters(await draftLonLat(), first.lonLat)).toBeLessThan(60);

    // « Pointer sur la carte » : le clic de pose suit la même règle.
    await page.locator('#parcoursPlaceCoords').fill('');
    await page.locator('#parcoursPlaceCoords').dispatchEvent('change');
    await page.locator('#btnParcoursPlacePick').click();
    const again = await target();
    await page.mouse.click(box.x + again.px[0], box.y + again.px[1]);
    await expect.poll(draftLonLat).not.toBeNull();
    expect(meters(await draftLonLat(), again.lonLat)).toBeLessThan(60);
    expect(errors).toEqual([]);
  });

  test('export depuis l’onglet Export : image par image imposé, carte 3D filmée, chapitres', async ({ page, request }) => {
    test.setTimeout(300_000);
    await importFixture(page, request);
    expect((await request.put('/api/settings', { data: { parcours_animation: { rhythm_mode: 'rate', days_per_second: 20, extra_end_seconds: 0 } } })).ok())
      .toBeTruthy();
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    // Capture rapide choisie en 2D : la vue 3D impose l'image par image sans
    // écraser ce choix — le sélecteur y est désactivé, sa valeur inchangée.
    await page.locator('a[href="#animation"]').click();
    await page.locator('#recordingConfigTab').click();
    await page.locator('#selectRecordMode').selectOption('mediarecorder');
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).elevations, { timeout: 60_000 }).toBe(true);
    await expect(page.locator('#selectRecordMode')).toBeDisabled();
    await expect(page.locator('#selectRecordMode')).toHaveValue('mediarecorder');
    await expect(page.locator('#recordForcedImagesNotice')).toBeVisible();
    const { quanta } = await page.evaluate(() => window.getParcoursSnapshot().timeline);
    // Attribution de la vidéo : fonds et relief de la carte 3D.
    const attribution = await page.evaluate(async () => (await import('/static/js/lifecycle_engine.mjs')).lifecycleEngine().attributionText());
    expect(attribution).toContain('IGN');
    expect(attribution).toContain('Relief');

    // Regard libre pivoté en aperçu, puis lecture arrêtée : l'écart survit
    // à l'arrêt dans la même vue, et la vidéo l'honore (constat d'audit 2.5 —
    // la capture l'ignorait délibérément, en incohérence avec l'aperçu).
    const playback = () => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState());
    await page.locator('#btnQuickPreview').click();
    await expect.poll(playback, { timeout: 120_000 }).toBe('playing');
    await expect.poll(async () => (await view3d(page)).reachedShown, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    const mapBox = await page.locator('#map').boundingBox();
    const cx = mapBox.x + mapBox.width / 2;
    const cy = mapBox.y + mapBox.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(cx + i * 25, cy, { steps: 2 });
    await page.mouse.up();
    await expect.poll(async () => (await view3d(page)).look.bearing, { timeout: 10_000 }).toBeGreaterThan(10);
    const lookBearing = (await view3d(page)).look.bearing;
    await stopPlayback(page);
    await expect.poll(playback, { timeout: 30_000 }).toBe('idle');
    expect((await view3d(page)).look.bearing).toBeGreaterThan(10);

    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.options.record.fps = 12;
    });
    const existing = new Set(mp4Names());
    await page.locator('#btnQuickExport').click({ force: true });
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'Vue 3D : export image par image' })).toBeVisible({ timeout: 15_000 });
    // Pendant la capture : la caméra 3D suit la lecture.
    await expect.poll(async () => (await view3d(page)).playing, { timeout: 60_000 }).toBe(true);
    // … et l'écart du regard est appliqué aux poses filmées (lookFrame est
    // posé dans la branche qui ajuste réellement la pose — pas de leurre).
    await expect.poll(async () => (await view3d(page)).lookFrame?.bearing ?? 0, { timeout: 30_000 })
      .toBeGreaterThan(lookBearing - 1);
    await expect(page.locator('#modal_video_ready')).toBeVisible({ timeout: 240_000 });
    await expect(page.locator('#videoReadyChaptersTitle')).toHaveText('2 chapitres intégrés à la vidéo');
    let created = [];
    await expect.poll(() => (created = mp4Names().filter((name) => !existing.has(name))).length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    const videoPath = path.join(RUNTIME, 'video', created[0]);
    try {
      const python = process.env.MYGCFLOW_E2E_PYTHON || process.env.PYTHON
        || (process.platform === 'win32' ? 'python' : 'python3');
      const expectation = path.join(RUNTIME, 'parcours-3d-video-expectation.json');
      writeFileSync(expectation, JSON.stringify({ video_codec: 'h264', min_size_bytes: 1_000 }));
      const probe = spawnSync(python, [path.join(ROOT, 'video_validator.py'), videoPath, '--expect', expectation, '--json'],
        { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
      expect(probe.status, `${probe.stdout}\n${probe.stderr}`).toBe(0);
      const { duration_seconds: duration } = JSON.parse(probe.stdout);
      expect(duration).toBeGreaterThan(quanta / 20 - 0.5);
      expect(duration).toBeLessThan(quanta / 20 + 4);
    } finally {
      rmSync(videoPath, { force: true });
    }
    // Fin : retour au repos, densité de l'écran retrouvée.
    const rest = await view3d(page);
    expect(rest.playing).toBe(false);
    expect(errors).toEqual([]);
  });

  test('trait coloré par journée, globe, ancienne vue dédiée redirigée', async ({ page, request }) => {
    test.setTimeout(180_000);
    await importFixture(page, request);
    await createWeekend(request);
    const errors = collectErrors(page);
    await offline3d(page);
    await openParcoursPage(page);
    await seg3d(page).click();
    await expect.poll(async () => (await view3d(page)).active, { timeout: 60_000 }).toBe(true);
    expect((await view3d(page)).trailColors).toBeNull();
    // Style du thème remplacé en mémoire (comme l'onglet Style) : la 3D le
    // suit à la prochaine image de lecture.
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.options.point.parcoursStyle = { ...(app.options.point.parcoursStyle || {}), trail_color_by: 'day' };
      app.startPausedPreview();
      app.seekAnimationToDate(new Date(2000, 0, 1 + window.getParcoursSnapshot().timeline.quanta - 2));
    });
    // Deux journées : deux couleurs de trait.
    await expect.poll(async () => (await view3d(page)).trailColors?.length ?? 0, { timeout: 30_000 }).toBe(2);
    await page.locator('#btnQuickStop').click();

    // Globe : réglage enregistré, projection de la carte 3D. La case vit
    // dans Style › Cartes (réorganisation ergonomique, lot 1).
    await openStyleMapTab(page);
    await page.locator('#p3dGlobe').check();
    await expect.poll(async () => (await savedParcoursSurvol(request))?.globe).toBe(true);
    await expect.poll(async () => (await view3d(page)).projection).toBe('globe');
    await page.locator('#p3dGlobe').uncheck();
    await expect.poll(async () => (await view3d(page)).projection).toBe('mercator');

    // L'ancienne vue dédiée mène à la page Parcours.
    const old = await request.get('/parcours/survol?id=1', { maxRedirects: 0 });
    expect(old.status()).toBe(302);
    expect(errors).toEqual([]);
  });
});

