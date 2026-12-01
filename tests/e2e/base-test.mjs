// Point d'entrée unique des specs e2e, à importer À LA PLACE de
// '@playwright/test' : `import { test, expect } from './base-test.mjs'`.
// Il réexporte tout @playwright/test et étend `test` d'une fixture
// automatique qui neutralise les tuiles des fonds de carte externes.
//
// Pourquoi : chaque page de l'app charge la carte OpenLayers, dont les fonds
// raster (OSM, Stamen Watercolor/Toner) tapent les serveurs publics de tuiles.
// Sur une suite complète (~770 tests), le volume cumulé finit par faire
// throttler l'IP (429 — usage automatisé contraire aux règles OSM) et les
// specs relevant les erreurs de console échouent par intermittence, sans
// rapport avec ce qu'elles testent. Les tuiles ne servent jamais d'objet de
// test : elles sont remplacées ici par un PNG 1×1 transparent, servi localement
// sans jamais sortir du réseau.
//
// Hôtes couverts (vendored static/vendor/ol/ol.js) :
// - tile.openstreetmap.org  : ol.source.OSM, fond « OSM » (et le défaut) ;
// - tiles.stadiamaps.com    : ol.source.StadiaMaps, fonds « watercolor »,
//                             « stamenToner », « stamenTerrain » et
//                             « stadiaOutdoors » (stamen_watercolor,
//                             stamen_toner, stamen_toner_lite, stamen_terrain,
//                             outdoors) ;
// - data.geopf.fr           : Géoplateforme IGN, fond « planIGN » et calques
//                             de relief (estompage, courbes de niveau) —
//                             chargés par fetch (basemaps.js), interceptés
//                             pareil.
// La carte vectorielle (« vectorMap ») lit un topojson LOCAL
// (static/json/world-countries-50m.topo.json) : rien à intercepter.
//
// Le header Access-Control-Allow-Origin est indispensable : les sources OL
// chargent leurs images en crossOrigin « anonymous » (mode CORS) ; sans ACAO
// sur la réponse, le navigateur rejette l'image, tileloaderror se déclenche
// et les compteurs d'erreurs de tuiles (enregistrement vidéo, vignettes de
// thèmes) se mettent à mentir.
//
// Priorité des routes : Playwright évalue les routes en ordre inverse de leur
// enregistrement — une route posée par un test APRÈS la création du contexte
// prime donc sur celle-ci (ex. theme-thumbnails.spec.mjs, qui aborte les tuiles
// pour tester le repli hors ligne). Les contextes créés à la main
// (browser.newContext) ne passent pas par cette fixture : leur poser
// l'interception avec blankTileRoutes() quand ils chargent la carte.
//
// Note captures VISUAL_OUT (specs poses*) : les tuiles y sont blanches, c'est
// attendu — ces captures de dev montrent les couches de l'app, pas le fond.
import { test as base } from '@playwright/test';

export * from '@playwright/test';

// Tuile vide (PNG 1×1 transparent) servie à la place des tuiles des fonds
// raster. Exportée pour les helpers qui posent leur propre route (ex.
// parcours-helpers.mjs).
export const BLANK_TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// Globs des serveurs de tuiles publics utilisés par l'app (cf. en-tête).
export const TILE_HOST_PATTERNS = Object.freeze([
  '**://tile.openstreetmap.org/**',
  '**://tiles.stadiamaps.com/**',
  '**://data.geopf.fr/**',
]);

// Pose l'interception des tuiles sur un contexte (fixture automatique pour le
// contexte standard, appel explicite pour les contextes créés à la main).
export async function blankTileRoutes(context) {
  for (const pattern of TILE_HOST_PATTERNS) {
    await context.route(pattern, (route) => route.fulfill({
      contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: BLANK_TILE,
    }));
  }
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await blankTileRoutes(context);
    await use(context);
  },
});
