// Fonds de carte : instance ol.Map, couches de fond (OSM, Stamen Watercolor,
// Stamen Toner, Stamen Terrain, Stadia Outdoors, carte vectorielle, Plan IGN),
// calques de relief IGN (estompage, courbes de niveau), bascule entre fonds,
// centrage/zoom par défaut et suivi des erreurs de chargement de tuiles.
//
// Extrait de mapgl.js, qui reste responsable des points, popups, animation,
// enregistrement vidéo et audio de fond.
//
// Import croisé avec mapgl.js (celui-ci importe `olMap` et les helpers de tuiles
// d'ici, on lui emprunte initPopupOverlay/isRecordingActive) : sans danger, les
// deux côtés n'échangent que des déclarations de fonctions (hissées) et une
// liaison `let` lue uniquement à l'exécution, jamais pendant l'évaluation des
// modules.
import * as pkg from './index.js';
import { CONFIG } from './init.js';
import { initPopupOverlay, isRecordingActive } from './mapgl.js';
import { isLifecyclePage, isParcoursPage } from './app_mode.mjs';
import { mapHooks } from './lifecycle_engine.mjs';
import { saveSettingsPatch } from './settings_api.mjs';
import { coverageVerdict, ignCoverageFrom } from './basemap_coverage.mjs';
import { collectAttributionItems, drawAttributionLine, joinAttributions } from './basemap_attribution.mjs';
import { tileUrlsForView, createTilePrefetcher } from './basemap_prefetch.mjs';
import { createTileRetryHandler } from './tile_retry.mjs';
import { abortOnDispose } from './tile_dispose_abort.mjs';

// Carte de l'app. Exportée en `let` et non seulement via getMap() : mapgl.js
// l'importe sous le nom `map` (import { olMap as map }) et profite de la liaison
// vivante d'ES modules, donc il voit l'affectation faite ici par createMap()
// sans avoir à appeler un accesseur à chaque usage.
export let olMap;

export function getMap() {
    return olMap;
}

// les couches de cartographie
let OSMLayer;
let stamenWatercolorLayer;
let stamenTonerLayer;
let vectorTileLayer;
// Registre des fonds de carte : { id: { layer, optionsPanelId } }. Peuplé dans
// addMaps(). switchLayer() n'a plus besoin d'un branchement manuel par fond :
// ajouter un fond de carte se fait en ajoutant une entrée ici (+ le bouton
// correspondant dans menu_style.html), sans toucher switchLayer(). La source
// de tuiles d'un nouveau fond se définit dans createRasterBasemapSource()
// (endroit unique, partagé par addMaps(), refreshStamenTonerMap() et les
// vignettes de thèmes) — cf. « Ajouter un fond » dans docs/fonds-de-carte.md.
const basemaps = {};

function registerBasemap(id, layer, optionsPanelId = null) {
    basemaps[id] = { layer, optionsPanelId };
    pkg.registerMapMenu(id, optionsPanelId);
}

// Fonds topo de Stadia Maps, monde entier : id du fond -> couche Stadia. Mêmes
// conditions que Toner et Aquarelle (sans clé, tolérance localhost — cf.
// docs/fonds-de-carte.md). Pas d'option propre : une entrée ici, une carte
// d'id identique dans menu_style.html, l'id dans TILE_PROVIDERS.
const STADIA_TOPO_LAYERS = {
    stamenTerrain: 'stamen_terrain',   // relief ombré et végétation, z0-18
    stadiaOutdoors: 'outdoors',        // randonnée : sentiers, sommets, courbes
};

// Tuiles retina @2x pour les fonds Stadia qui le permettent (Toner, Terrain,
// Outdoors) : nettes sur les écrans HiDPI et surtout en capture vidéo, dont la
// carte est composée jusqu'à 3× sa densité (getCaptureDpr de mapgl.js) — sans
// elles, le fond est agrandi et flou alors que points et traits restent nets.
// OpenLayers pose alors tilePixelRatio: 2 et rend les tuiles 512 px à leur
// taille logique. Coût assumé : le @2x est inconditionnel (pas de sélection
// par ratio), soit ~2-4× plus d'octets par tuile, y compris sur écran 1× —
// acceptable pour une app locale à volume modeste, aux tuiles PNG sparse.
// L'aquarelle (stamen_watercolor) n'a PAS de variante @2x chez Stadia : elle
// reste en 1× partout, passer retina n'y changerait rien.

// Couche OpenLayers d'un fond de carte par son id ('OSM', 'watercolor',
// 'stamenToner', 'vectorMap'), ou null si l'id est inconnu ou que les couches
// ne sont pas encore créées. Le mini-aperçu « Apparence » du trait (ui.js)
// réutilise la source de la couche active pour peindre son fond.
export function getBasemapLayer(id) {
    return basemaps[id]?.layer || null;
}

// --- Tuile d'échantillon des vignettes de thèmes --------------------------
// Le MÊME carreau pour tous les thèmes (bassin d'Arcachon, zoom 9 : mélange
// terre/mer lisible), pour que les vignettes soient directement comparables.
const THUMB_TILE_Z = 9;
const THUMB_TILE_X = 254;   // lon ≈ -1.17°
const THUMB_TILE_Y = 184;   // lat ≈ 44.65°

// Clé API Stadia Maps, préférence GLOBALE saisie dans l'onglet Style › Cartes
// — jamais un réglage de thème : un thème exporté ne doit pas diffuser une clé
// personnelle. Relue à CHAQUE construction de source (et non figée à
// l'évaluation du module) : les sources-sondes des vignettes et les recréations
// d'applyStadiaApiKey() portent la valeur à jour sans intervention. Chaîne vide
// = pas de clé : les requêtes partent sans, sous la tolérance localhost de
// Stadia (docs/fonds-de-carte.md). ol.source.StadiaMaps n'ajoute le paramètre
// `api_key` que si la clé est non vide (vérifié dans le bundle vendored).
function stadiaApiKey() {
    const key = window.userSettings?.stadia_api_key;
    return typeof key === 'string' ? key.trim() : '';
}

// Fabrique de la source de tuiles d'un fond raster, par id de fond — ENDROIT
// UNIQUE où cette source est définie : addMaps() (couches de la carte),
// refreshStamenTonerMap() (remplacement de source) et getBasemapTileUrl()
// (sources-sondes des vignettes de thèmes) passent tous par ici, donc carte
// et vignette demandent toujours la MÊME url (retina @2x compris) et
// partagent le cache navigateur. Ajouter un fond raster : son cas ici, plus
// la recette de docs/fonds-de-carte.md. `tonerVariant` ('light' | 'dark')
// choisit la couche Stadia du Toner. Retourne null pour 'vectorMap' (pas de
// tuiles) et les id inconnus.
//
// retina: true sur les fonds Stadia qui le permettent (Toner, Terrain,
// Outdoors — cf. la note retina plus haut) : reproduire exactement cette
// logique est la raison d'être de la fabrique. L'aquarelle en est exclue
// (pas de variante @2x chez Stadia).
export function createRasterBasemapSource(providerId, tonerVariant = 'light') {
    if (providerId === 'OSM') {
        return new ol.source.OSM();
    }
    if (providerId === 'planIGN') {
        return createIgnSource(IGN_LAYERS.plan);
    }
    if (providerId === 'watercolor') {
        return new ol.source.StadiaMaps({ layer: 'stamen_watercolor', apiKey: stadiaApiKey() });
    }
    if (providerId === 'stamenToner') {
        const layer = tonerVariant === 'dark' ? 'stamen_toner' : 'stamen_toner_lite';
        return new ol.source.StadiaMaps({ layer, retina: true, apiKey: stadiaApiKey() });
    }
    if (STADIA_TOPO_LAYERS[providerId]) {
        return new ol.source.StadiaMaps({ layer: STADIA_TOPO_LAYERS[providerId], retina: true, apiKey: stadiaApiKey() });
    }
    return null;
}

// URL d'UNE tuile du fond de carte `providerId` ('OSM', 'watercolor',
// 'stamenToner'), à l'échantillon fixe ci-dessus. `tonerVariant` ('light' |
// 'dark') choisit la couche Stadia, comme refreshStamenTonerMap(). L'URL vient
// de la source OpenLayers réelle (getTileUrlFunction, posée par la fabrique
// createRasterBasemapSource) — source de vérité unique, aucun gabarit d'URL
// dupliqué ici. Retourne null pour 'vectorMap' (pas de tuile : la vignette
// dessine la scène vectorielle aux couleurs du thème, qui est déjà fidèle)
// et pour les id inconnus.
export function getBasemapTileUrl(providerId, tonerVariant = 'light') {
    try {
        const source = createRasterBasemapSource(providerId, tonerVariant);
        if (!source) return null;
        const tileUrlFunction = source.getTileUrlFunction();
        const projection = source.getProjection?.() || ol.proj.get('EPSG:3857');
        return tileUrlFunction(
            [THUMB_TILE_Z, THUMB_TILE_X, THUMB_TILE_Y],
            window.devicePixelRatio || 1,
            projection
        ) || null;
    } catch (e) {
        console.warn('getBasemapTileUrl:', e);
        return null;
    }
}

// Un seul niveau voisin est préchargé quand le suivi de caméra est actif. Cela
// prépare la transition de zoom sans télécharger plusieurs pyramides de tuiles
// ni conserver un cache disproportionné. Les couches vectorielles sont ignorées.
export function setCameraTilePreload(enabled) {
    const preload = enabled ? 1 : 0;
    for (const layer of tiledLayers()) {
        if (layer && typeof layer.setPreload === 'function') layer.setPreload(preload);
    }
}

// Fonds de carte et calques de relief : tout ce qui charge des tuiles.
function tiledLayers() {
    return [...Object.values(basemaps).map(({ layer }) => layer), ...Object.values(ignOverlayLayers)];
}

// Réchauffe les tuiles du fond de carte actif couvrant une vue donnée. Appelé
// au début d'un trajet de caméra : la destination est connue dès le départ du
// vol, les tuiles ont donc ~la durée du trajet pour arriver — moins d'attente
// du rendu final et moins de zones grises à l'atterrissage. Seules les couches
// visibles à source tuilée sont concernées (la couche vectorielle et les
// sources sans gabarit d'URL/getTileGrid sont ignorées).
//
// Le réchauffage vise le cache HTTP du navigateur (fetch, cf.
// basemap_prefetch.mjs), PAS le cache de tuiles d'OpenLayers : depuis OL 10,
// `source.getTile()` crée une tuile neuve à chaque appel qui n'entre dans
// aucun cache partagé avec le rendu — la charger ne préparait rien, tout en
// dépensant le budget et en comptant des erreurs fantômes. Le cache HTTP est
// en revanche commun au fetch de réchauffage et aux requêtes des tuiles
// réelles (requêtes CORS anonymes dans les deux cas) : la tuile demandée par
// le renderer à l'atterrissage y est servie. `tilePrefetcher` déduplique les
// urls déjà demandées (LRU persistant) et absorbe tout échec en silence.
// `limit` borne le nombre de requêtes déclenchées par appel.
const CAMERA_PREFETCH_TILE_LIMIT = 150;

const tilePrefetcher = createTilePrefetcher();

export function prefetchBasemapTiles(center, zoom, limit = CAMERA_PREFETCH_TILE_LIMIT) {
    try {
        const view = olMap?.getView?.();
        const size = olMap?.getSize?.();
        const targetZoom = Number(zoom);
        if (!view || !Array.isArray(center) || !Number.isFinite(targetZoom)
            || !Array.isArray(size) || !(size[0] > 0) || !(size[1] > 0)) return;
        const resolution = view.getResolutionForZoom(targetZoom);
        if (!(resolution > 0)) return;
        const halfW = (size[0] / 2) * resolution;
        const halfH = (size[1] / 2) * resolution;
        const extent = [
            center[0] - halfW, center[1] - halfH,
            center[0] + halfW, center[1] + halfH,
        ];
        const projection = view.getProjection();
        const pixelRatio = window.devicePixelRatio || 1;
        let budget = Math.max(0, Number(limit) || 0);
        for (const layer of tiledLayers()) {
            if (budget <= 0) break;
            if (!layer || layer.getVisible?.() !== true) continue;
            const source = layer.getSource?.();
            const tileGrid = source?.getTileGrid?.();
            if (!tileGrid) continue;
            // Le rendu pioche les tuiles au niveau entier le plus proche du
            // zoom effectif — l'arrondi interne de tileUrlsForView vise le même.
            const urls = tileUrlsForView({ source, tileGrid, extent, zoom: targetZoom, pixelRatio, projection });
            if (!urls.length) continue;
            budget -= tilePrefetcher.warm(urls.slice(0, budget));
        }
    } catch (e) {
        console.warn('prefetchBasemapTiles:', e);
    }
}


// --- Suivi des erreurs de chargement de tuiles ---
// Signale les échecs réseau/CDN plutôt que de laisser des zones de carte
// silencieusement vides. Particulièrement utile pendant un enregistrement vidéo,
// où une tuile manquante produit un artefact qu'on ne remarque qu'à la relecture :
// on n'interrompt pas la capture avec un toast, mais le compte est intégré au
// message de fin d'enregistrement (cf. recordAnimation / stopMediaRecorderPipeline).
//
// Les échecs transitoires sont d'abord relancés (tile_retry.mjs : 2 tentatives,
// backoff ~1,2 s puis ~5 s avec jitter — load() sur une tuile ERROR la relance
// en place, cf. l'en-tête du module) : seul l'épuisement des relances compte
// une erreur. Une tuile qui finit par charger ne compte rien.
let tileErrorCount = 0;
let lastTileErrorToastAt = 0;
const TILE_ERROR_TOAST_THROTTLE_MS = 15000;

function handleTileLoadError() {
    tileErrorCount++;
    if (isRecordingActive()) return;

    const now = performance.now();
    if (now - lastTileErrorToastAt < TILE_ERROR_TOAST_THROTTLE_MS) return;
    lastTileErrorToastAt = now;
    try {
        const msg = pkg.t
            ? pkg.t('Certaines tuiles de la carte n\'ont pas pu être chargées.')
            : 'Certaines tuiles de la carte n\'ont pas pu être chargées.';
        pkg.showToast && pkg.showToast(msg, 'warning', pkg.t ? pkg.t('Carte') : 'Carte', 6000);
    } catch(_) {}
}

// Instance unique de relances : l'épuisement (et non le premier tileloaderror)
// alimente le compteur et le toast. Les tuiles passent en duck-typing, la
// tuile est dans `event.tile` (TileSourceEvent standard d'OpenLayers).
const tileRetry = createTileRetryHandler({
    onExhausted: () => handleTileLoadError(),
});

// À appeler sur chaque source de tuiles (OSM, Stadia, IGN...). Ne rien faire
// pour les sources qui n'émettent pas ces évènements (ex. ol.source.Vector).
// tileloadend retire la tuile du suivi : chargée, elle n'a plus rien à relancer.
function watchTileErrors(source) {
    if (source && typeof source.on === 'function') {
        source.on('tileloaderror', (event) => tileRetry.handleError(event.tile));
        source.on('tileloadend', (event) => tileRetry.handleSuccess(event.tile));
    }
}

export function getTileErrorCount() {
    return tileErrorCount;
}

// Repart d'un compte propre au début d'une session d'enregistrement.
export function resetTileErrorCount() {
    tileErrorCount = 0;
}

// À appeler en fin d'enregistrement (mode images et mode MediaRecorder) : signale
// après coup les tuiles manquantes accumulées pendant la capture, puisqu'aucun
// toast n'a été affiché à chaud pour ne pas perturber l'enregistrement.
export function warnIfTileErrors() {
    if (tileErrorCount > 0) {
        const count = tileErrorCount;
        try {
            const msg = pkg.t
                ? pkg.t("${count} tuile(s) de carte n'ont pas pu être chargées pendant l'enregistrement : la vidéo peut comporter des zones vides.", { count })
                : `${count} tuile(s) de carte n'ont pas pu être chargées pendant l'enregistrement : la vidéo peut comporter des zones vides.`;
            pkg.showToast && pkg.showToast(msg, 'warning', pkg.t ? pkg.t('Carte') : 'Carte', 8000);
        } catch(_) {}
    }
    tileErrorCount = 0;
}


// Initialisation de la carte
// Convention unique pour tous les centres persistés et échangés par l'app :
// [longitude, latitude], identique à GeoJSON et à ol.proj.fromLonLat().
// Le centre et le zoom par défaut sont déclarés dans defaultValues.json
// (map.default_center / map.default_zoom), comme le reste des valeurs par
// défaut. Les constantes ci-dessous ne sont qu'un dernier repli : fichier
// injoignable ou illisible (cf. le repli de requeteDefaultValues() dans
// init.js), clés absentes, ou module utilisé avant options.init().
const FALLBACK_MAP_CENTER_LON_LAT = Object.freeze([2.2137, 46.2276]);
const FALLBACK_MAP_ZOOM = 6;

// Valide un couple [longitude, latitude] et le normalise en nombres.
// Retourne null si la valeur est inexploitable (mauvaise forme, non numérique
// ou hors des bornes géographiques).
export function parseLonLat(value){
    if (!Array.isArray(value) || value.length !== 2) return null;
    const lon = parseFloat(value[0]);
    const lat = parseFloat(value[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
    return [lon, lat];
}

// Centre/zoom par défaut de l'application. Fonctions et non constantes : les
// options ne sont chargées qu'au démarrage (options.init()), donc bien après
// l'évaluation de ce module.
export function getDefaultMapCenter(){
    return parseLonLat(pkg.options?.map?.default_center) || [...FALLBACK_MAP_CENTER_LON_LAT];
}

export function getDefaultMapZoom(){
    const zoom = parseFloat(pkg.options?.map?.default_zoom);
    return Number.isFinite(zoom) ? zoom : FALLBACK_MAP_ZOOM;
}

export function createMap(){
    olMap = new ol.Map({
        target: 'map',
        layers: [],
        view: new ol.View({
            // Point de repli avant que centerMap() ne recadre selon les préférences
            // utilisateur ; doit être en EPSG:3857 (la vue), pas en lon/lat brut.
            center: ol.proj.fromLonLat(getDefaultMapCenter()),
            zoom: getDefaultMapZoom(),
            // Au-delà de 19, les fonds de carte (Watercolor en particulier) n'ont
            // plus de tuiles et affichent un agrandissement flou du dernier niveau.
            maxZoom: 19
        }),
        // Attribution non-repliable : les CGU d'OpenStreetMap, de Stadia Maps
        // (Toner/Watercolor) et de l'IGN imposent une attribution visible,
        // y compris dans les vidéos exportées. À l'écran, c'est ce contrôle
        // DOM qui l'affiche ; mais la vidéo et l'export PNG ne composent que
        // les canevas de la carte — l'attribution y est donc PEINTE au moment
        // de la composition (cf. drawBasemapAttribution, appelée par mapgl.js).
        controls: [new ol.control.Attribution({ collapsible: false })]
    });

    // Initialiser l'overlay de popup et les écouteurs de clics
    try { initPopupOverlay(); } catch(e) { console.warn('Init popup error:', e); }

    // Suivi de caméra : la durée des trajets dépend de la vue de départ. Le
    // plan de durée affiché est donc recalculé quand l'utilisateur recadre la
    // carte — pas pendant une animation, où c'est la caméra qui la déplace.
    olMap.on('moveend', () => {
        if (pkg.options?.animation?.cameraFollow !== true) return;
        if (isRecordingActive() || pkg.isAnimationInProgress?.()) return;
        try { pkg.refreshTimingPlan?.({ save: false }); } catch(e) { console.warn('Refresh timing plan error:', e); }
    });
}

const VECTOR_MAP_URL = `${CONFIG.BASE_URL}/static/json/world-countries-50m.topo.json`;

// ajoute les différents layers de cartes à la map et affiche la bonne
export function addMaps() {

    let defaultSettings = pkg.options.map;

    // Les sources viennent toutes de la fabrique createRasterBasemapSource()
    // (endroit unique de leur définition, partagé avec les vignettes de
    // thèmes — retina @2x compris).
    OSMLayer = new ol.layer.Tile({
        source: createRasterBasemapSource('OSM')
    });
    olMap.addLayer(OSMLayer);
    watchTileErrors(OSMLayer.getSource());
    registerBasemap('OSM', OSMLayer);

    stamenWatercolorLayer = new ol.layer.Tile({
        // Pas de retina sur ce fond (pas de variante @2x chez Stadia, cf.
        // note retina plus haut) : la fabrique n'en pose pas.
        source: createRasterBasemapSource('watercolor')
    });
    olMap.addLayer(stamenWatercolorLayer);
    stamenWatercolorLayer.setVisible(false);
    watchTileErrors(stamenWatercolorLayer.getSource());
    registerBasemap('watercolor', stamenWatercolorLayer);

    // Layer créé avec une source provisoire ; refreshStamenTonerMap() ci-dessous
    // pose la vraie source selon le type par défaut (light/dark).
    stamenTonerLayer = new ol.layer.Tile({
        source: createRasterBasemapSource('stamenToner')
    });
    olMap.addLayer(stamenTonerLayer);
    stamenTonerLayer.setVisible(false);
    stamenTonerVariant = null; // source provisoire : toujours remplacée ci-dessous
    refreshStamenTonerMap(defaultSettings.stamenToner);
    registerBasemap('stamenToner', stamenTonerLayer, 'tonerMapOptions');

    for (const id of Object.keys(STADIA_TOPO_LAYERS)) {
        const layer = new ol.layer.Tile({
            source: createRasterBasemapSource(id),
            visible: false,
        });
        olMap.addLayer(layer);
        watchTileErrors(layer.getSource());
        registerBasemap(id, layer);
    }

    // Frontières mondiales servies en local (fichier statique, cf. static/json/) au
    // lieu du serveur de démonstration OpenLayers (ahocevar.com) : ce dernier n'offre
    // aucune garantie de disponibilité et faisait dépendre ce fond de carte d'un
    // tiers hors de notre contrôle. Résolution 1:50m (world-atlas / Natural Earth) :
    // largement suffisante pour un aplat de couleur uni par pays, pas une carte
    // politique détaillée.
    vectorTileLayer = new ol.layer.Vector({
        background: defaultSettings.vectorMap.background,
        source: new ol.source.Vector({
            url: VECTOR_MAP_URL,
            format: new ol.format.TopoJSON({ layers: ['countries'] }),
        }),
        style: buildVectorMapStyle(defaultSettings.vectorMap)
    });

    olMap.addLayer(vectorTileLayer);
    vectorTileLayer.setVisible(false);
    registerBasemap('vectorMap', vectorTileLayer, 'vectorMapOptions');

    // Plan IGN (France seulement, cf. section « Fonds IGN » plus bas). Fond
    // blanc : hors couverture, les tuiles absentes (404) restent vides, comme
    // les tuiles blanches que le service renvoie aux petits zooms.
    const planIGNLayer = new ol.layer.Tile({
        background: '#ffffff',
        source: createIgnSource(IGN_LAYERS.plan),
    });
    olMap.addLayer(planIGNLayer);
    planIGNLayer.setVisible(false);
    watchTileErrors(planIGNLayer.getSource());
    registerBasemap('planIGN', planIGNLayer);

    // Calques de relief IGN, au-dessus de tous les fonds (ajoutés après eux)
    // et sous les points, zones et trajets (ajoutés plus tard).
    ignOverlayLayers.hillshade = new ol.layer.Tile({
        source: createIgnSource(IGN_LAYERS.hillshade, hillshadeToAlpha),
        visible: false,
    });
    ignOverlayLayers.contours = new ol.layer.Tile({
        source: createIgnSource(IGN_LAYERS.contours),
        // Exclusif : visible au-dessus de ce zoom (la pyramide commence à 6).
        minZoom: IGN_LAYERS.contours.minZoom - 0.001,
        visible: false,
    });
    for (const layer of Object.values(ignOverlayLayers)) {
        olMap.addLayer(layer);
        watchTileErrors(layer.getSource());
    }

    setCameraTilePreload(pkg.options.animation?.cameraFollow === true);
    applyIgnOverlays();
    renderIgnAvailability();
}

// Construit le style de la carte vectorielle.
// Largeur de contour <= 0 = « pas de contour ». On ne peut pas simplement omettre
// le Stroke : les polygones VectorTile remplis laissent alors apparaître un fin
// liseré (anti-aliasing sur les bords de tuiles et entre pays adjacents). On trace
// donc un contour de la MÊME couleur que le remplissage : invisible en tant que
// bordure, mais il recouvre ces coutures pour un aplat uniforme.
function buildVectorMapStyle(values){
    const w = parseFloat(values.strokeWidth);
    const strokeWidth = Number.isFinite(w) ? w : 0;
    const hasContour = strokeWidth > 0;
    return new ol.style.Style({
        fill: new ol.style.Fill({ color: values.fillColor }),
        stroke: new ol.style.Stroke({
            color: hasContour ? values.strokeColor : values.fillColor,
            width: hasContour ? strokeWidth : 1
        })
    });
}

// rafraîchit la carte VectorMap quand on change ses proprietés
export function refreshVectorMap(newValues){
    // setStyle()/setBackground() redéclenchent seuls le rendu : la géométrie des
    // pays ne change pas, inutile de refaire une requête sur le fichier local.
    vectorTileLayer.setStyle(buildVectorMapStyle(newValues));
    vectorTileLayer.setBackground(newValues.background);
    pkg.refreshGlobeBasemap?.();
    // Le fond du mini-aperçu « Apparence » du trait reflète ces couleurs.
    pkg.drawTrailStylePreview?.();
}


// Variante ('light' | 'dark') actuellement posée sur stamenTonerLayer, pour
// éviter de recréer une source identique. Reste null tant que
// refreshStamenTonerMap() n'a pas remplacé la source provisoire d'addMaps().
let stamenTonerVariant = null;

// rafraichit la carte StamenToner quand on change ses proprietés
export function refreshStamenTonerMap(newValues){
    let variant;
    if (newValues && newValues.type == "dark") {
        variant = 'dark';
    } else if (newValues && newValues.type == "light") {
        variant = 'light';
    } else {
        // Variante inconnue (profil corrompu, valeur obsolète...) : replier sur
        // le clair, comme switchLayer() replie sur OSM. Sans ce repli, la
        // variante restait undefined et la source Stadia produite était
        // invalide (aucune tuile, aucun message). On normalise aussi l'option
        // elle-même : c'est pkg.options.map.stamenToner qui nous est passé,
        // donc la source de vérité cesse de porter la valeur invalide (boutons
        // du menu compris).
        console.warn(`refreshStamenTonerMap: variante Toner inconnue "${newValues && newValues.type}", repli sur light`);
        variant = 'light';
        if (newValues) newValues.type = 'light';
    }

    // Une source Stadia identique n'apporterait rien et jetterait le cache de
    // tuiles déjà chargées (rechargement complet à chaque appel, alors que
    // refreshStamenTonerMap() est aussi appelée à l'application d'un profil).
    if (variant === stamenTonerVariant) return;

    // La fabrique pose le retina @2x comme la source provisoire d'addMaps() :
    // tuiles nettes en capture vidéo haute densité et sur écrans HiDPI (note
    // retina plus haut).
    const newSource = createRasterBasemapSource('stamenToner', variant);
    watchTileErrors(newSource); // setSource() ci-dessous perd les écouteurs de l'ancienne source
    stamenTonerLayer.setSource(newSource);
    stamenTonerVariant = variant;
    pkg.refreshGlobeBasemap?.();
    // Le fond du mini-aperçu « Apparence » du trait suit la variante clair/sombre.
    pkg.drawTrailStylePreview?.();
}


// Recrée les sources de toutes les couches Stadia avec la clé API courante
// (stadiaApiKey(), relue par la fabrique à chaque construction). Appelée après
// l'enregistrement d'une clé nouvelle ou retirée : les sources construites
// avant portent encore l'ancien régime, et seule une source neuve fait partir
// les prochaines tuiles avec la clé à jour. La visibilité est au niveau
// couche, rien d'autre à préserver ; jeter le cache de tuiles de l'ancienne
// source est le but — recharger sous le nouveau régime. OSM, Plan IGN et la
// carte vectorielle ne passent pas par Stadia : pas concernés.
export function applyStadiaApiKey() {
    for (const id of ['watercolor', 'stamenToner', ...Object.keys(STADIA_TOPO_LAYERS)]) {
        const entry = basemaps[id];
        if (!entry?.layer) continue;
        const newSource = createRasterBasemapSource(id, stamenTonerVariant || 'light');
        if (!newSource) continue;
        watchTileErrors(newSource); // setSource() perd les écouteurs de l'ancienne source
        entry.layer.setSource(newSource);
    }
    pkg.refreshGlobeBasemap?.();
    // Le fond du mini-aperçu « Apparence » du trait réutilise la source de la
    // couche active : s'il montre un fond Stadia, ses tuiles changent aussi.
    pkg.drawTrailStylePreview?.();
}


// --- Fonds IGN (Géoplateforme) ---------------------------------------------
// Plan IGN v2 (fond), estompage et courbes de niveau (calques superposables à
// n'importe quel fond). Service public data.geopf.fr : gratuit, sans clé, WMTS
// « non soumis à limite d'usage », Licence Ouverte Etalab 2.0, CORS ouvert
// (indispensable : l'enregistrement vidéo relit le canevas de la carte).
//
// L'IGN ne couvre que la France (outre-mer compris) : ailleurs, tuiles
// blanches aux petits zooms puis 404. Ces couches ne sont donc proposées que
// quand tous les points affichés sont couverts (basemap_coverage.mjs) ; sinon
// la carte du fond est grisée, les calques coupés, et un thème qui demande le
// Plan IGN s'affiche sur OSM — sans réécrire le choix du thème, qui revient
// dès que les données le permettent. Détails : docs/fonds-de-carte.md.
const IGN_WMTS_URL = 'https://data.geopf.fr/wmts';
const IGN_ATTRIBUTION = '© <a href="https://www.ign.fr/" target="_blank" rel="noopener">IGN</a> – Géoplateforme';
// Niveaux de la grille « PM » (Web Mercator) annoncés par le GetCapabilities.
const IGN_LAYERS = Object.freeze({
    plan: Object.freeze({ layer: 'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', style: 'normal', minZoom: 0, maxZoom: 19 }),
    hillshade: Object.freeze({ layer: 'ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW', style: 'estompage_grayscale', minZoom: 0, maxZoom: 15 }),
    contours: Object.freeze({ layer: 'ELEVATION.CONTOUR.LINE', style: 'normal', minZoom: 6, maxZoom: 18 }),
});
const IGN_OVERLAY_DEFAULTS = Object.freeze({
    hillshade: false, hillshadeOpacity: 0.6, contours: false, contoursOpacity: 0.8,
});
const TILE_STATE_ERROR = 3;

const ignOverlayLayers = {};

function ignTileUrlTemplate({ layer, style }) {
    return `${IGN_WMTS_URL}?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0`
        + `&LAYER=${layer}&STYLE=${style}&TILEMATRIXSET=PM&FORMAT=image/png`
        + '&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
}

function createIgnSource(def, transform = null) {
    return new ol.source.XYZ({
        url: ignTileUrlTemplate(def),
        minZoom: def.minZoom,
        maxZoom: def.maxZoom,
        crossOrigin: 'anonymous',
        attributions: IGN_ATTRIBUTION,
        tileLoadFunction: ignTileLoader(transform),
    });
}

// Tuile vide (canevas 1×1 transparent) : une tuile hors couverture est une
// tuile chargée, pas une erreur.
function blankTileCanvas() {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    return canvas;
}

// Chargement par fetch plutôt que par <img> : seul fetch voit le statut HTTP.
// Un 404 (hors de la couverture IGN) donne une tuile vide au lieu de
// déclencher tileloaderror — sinon le moindre bord de carte hors de France
// afficherait « Certaines tuiles n'ont pas pu être chargées » et fausserait le
// compte d'erreurs de fin d'enregistrement. Le cache HTTP du navigateur
// s'applique comme pour une image. `transform(canvas)` retouche les pixels
// (estompage) ; l'image finale est un canevas, que l'ImageTile d'OpenLayers
// accepte (setImage).
//
// Annulation des tuiles abandonnées : quand l'utilisateur navigue vite ou que
// la caméra vole, les tuiles qui sortent de l'écran sont évincées du cache du
// renderer — or leur fetch, leur décodage et leur transformation se
// poursuivraient pour rien. Fait OpenLayers 10.6 (vérifié dans
// static/vendor/ol/ol.js) : l'éviction du cache du renderer détruit la tuile
// par `dispose()` (`deleteOldest()` → `pop()` + `dispose()`). C'est le signal
// auquel est branché l'AbortController du fetch, via abortOnDispose
// (tile_dispose_abort.mjs — posé une fois par tuile, correct face aux
// relances de tile_retry.mjs qui ré-invoquent cette tileLoadFunction).
function ignTileLoader(transform) {
    return (tile, src) => {
        const controller = new AbortController();
        abortOnDispose(tile, controller);
        ignTileCanvas(src, transform, controller.signal)
            .then((canvas) => tile.setImage(canvas))
            .catch((err) => {
                // Tuile annulée (évincée, donc détruite) : ne RIEN faire —
                // surtout pas setState(ERROR), la tuile est morte et ce n'est
                // pas un échec réseau : le compter fausserait le comptage de
                // tile_retry.mjs.
                if (err?.name === 'AbortError') return;
                tile.setState(TILE_STATE_ERROR);
            });
    };
}

async function ignTileCanvas(src, transform, signal) {
    const response = await fetch(src, { mode: 'cors', credentials: 'omit', signal });
    if (response.status === 404) return blankTileCanvas();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // La destruction peut tomber entre la résolution du fetch et le décodage :
    // sauter le travail coûteux (createImageBitmap, transform) d'une tuile
    // morte — l'appelant conclura en abort, sans marquer d'erreur.
    if (signal?.aborted) throw new DOMException('Tuile détruite', 'AbortError');
    const bitmap = await createImageBitmap(await response.blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: Boolean(transform) });
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    if (transform) transform(ctx, canvas.width, canvas.height);
    return canvas;
}

// L'estompage IGN est une image grise opaque (blanc = plat éclairé) : posée
// telle quelle, elle masquerait le fond. Chaque pixel devient du noir dont
// l'opacité suit l'ombre (blanc → transparent), ce qui assombrit n'importe
// quel fond comme un mode « produit » — et reste fidèle dans la vidéo, qui
// compose les canevas de la carte sans mode de fusion.
function hillshadeToAlpha(ctx, width, height) {
    const image = ctx.getImageData(0, 0, width, height);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
        const light = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        data[i + 3] = Math.round(((255 - light) * data[i + 3]) / 255);
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
    }
    ctx.putImageData(image, 0, 0);
}

// Réglages des calques de relief du thème (pkg.options.map.ignOverlays),
// complétés et bornés.
export function ignOverlayOptions() {
    const raw = pkg.options?.map?.ignOverlays;
    const opts = { ...IGN_OVERLAY_DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
    const opacity = (value, fallback) => {
        const n = Number(value);
        return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
    };
    return {
        hillshade: opts.hillshade === true,
        hillshadeOpacity: opacity(opts.hillshadeOpacity, IGN_OVERLAY_DEFAULTS.hillshadeOpacity),
        contours: opts.contours === true,
        contoursOpacity: opacity(opts.contoursOpacity, IGN_OVERLAY_DEFAULTS.contoursOpacity),
    };
}

// --- Couverture des données ---
// 'unknown' (pas encore évaluée, ou contours introuvables : rien n'est
// bloqué), 'covered' ou 'outside'.
let ignVerdict = { state: 'unknown', total: 0, outside: 0 };
let ignCoverageSeq = 0;
let ignCoverageTimer = null;
let ignBlockNotified = false;
const geoFiles = new Map();          // chemin → Promise<GeoJSON|null>
const ignCoverageCache = { frOnly: null, full: null };

function loadGeoFile(rel) {
    if (!geoFiles.has(rel)) {
        geoFiles.set(rel, fetch(`${CONFIG.BASE_URL}/static/geo/${rel}`)
            .then((response) => (response.ok ? response.json() : null))
            .catch(() => null));
    }
    return geoFiles.get(rel);
}

// Points affichés par la page, en [lon, lat] : la sélection de la page
// principale (bdd.js), les caches ou étapes des pages Évolution, Mes poses et
// Parcours (mapgl.js).
function displayedLonLats() {
    try {
        const points = isLifecyclePage() ? pkg.lifecyclePointLonLats?.() : pkg.displayedPointLonLats?.();
        return Array.isArray(points) ? points : [];
    } catch (_) {
        return [];
    }
}

// À appeler quand les points affichés changent. Regroupe les appels d'une même
// passe (un rechargement reconstruit l'index plusieurs fois).
export function refreshBasemapCoverage() {
    if (ignCoverageTimer) return;
    ignCoverageTimer = setTimeout(() => {
        ignCoverageTimer = null;
        evaluateIgnCoverage().catch((e) => console.warn('refreshBasemapCoverage:', e));
    }, 0);
}

// Deux temps : les régions de France seules suffisent quand tout est dedans.
// Sinon, les pays du monde (plus lourds, chargés à la demande) tranchent pour
// les îles effacées par la simplification et les collectivités d'outre-mer.
async function evaluateIgnCoverage() {
    const seq = ++ignCoverageSeq;
    const points = displayedLonLats();
    if (points.length === 0) {
        setIgnVerdict({ state: 'covered', total: 0, outside: 0 });
        return;
    }
    const fr = await loadGeoFile('regions/FR.json');
    if (seq !== ignCoverageSeq) return;
    if (!fr) {
        setIgnVerdict({ state: 'unknown', total: points.length, outside: 0 });
        return;
    }
    ignCoverageCache.frOnly ??= { ...ignCoverageFrom(fr), memo: new Map() };
    let verdict = coverageVerdict(ignCoverageCache.frOnly.coverage, points, { memo: ignCoverageCache.frOnly.memo });
    if (!verdict.covered) {
        const countries = await loadGeoFile('countries.json');
        if (seq !== ignCoverageSeq) return;
        if (countries) {
            ignCoverageCache.full ??= { ...ignCoverageFrom(fr, countries), memo: new Map() };
            const { coverage, others, memo } = ignCoverageCache.full;
            verdict = coverageVerdict(coverage, points, { others, memo });
        }
    }
    setIgnVerdict({ state: verdict.covered ? 'covered' : 'outside', total: verdict.total, outside: verdict.outside });
}

function setIgnVerdict(verdict) {
    ignVerdict = verdict;
    if (verdict.state !== 'outside') ignBlockNotified = false;
    if (Object.keys(basemaps).length > 0) applyEffectiveBasemap();
    applyIgnOverlays();
    renderIgnAvailability();
    notifyIgnBlocked();
}

export function isIgnAvailable() {
    return ignVerdict.state !== 'outside';
}

// Fond réellement affiché pour un fond choisi.
function effectiveBasemapId(chosen) {
    return chosen === 'planIGN' && !isIgnAvailable() ? 'OSM' : chosen;
}

// Un seul message par passage à l'état bloqué, et seulement si le thème
// demandait quelque chose d'IGN : les autres n'ont rien perdu.
function notifyIgnBlocked() {
    if (isIgnAvailable() || ignBlockNotified) return;
    const opts = ignOverlayOptions();
    const wanted = pkg.options?.map?.default === 'planIGN' || opts.hillshade || opts.contours;
    if (!wanted) return;
    ignBlockNotified = true;
    const count = ignVerdict.outside;
    try {
        pkg.showToast?.(
            pkg.t("Les fonds IGN ne couvrent que la France : ${count} cache(s) affichée(s) en sont hors. Plan IGN et relief sont mis de côté tant qu'elles restent affichées.", { count }),
            'warning', pkg.t('Carte'), 8000);
    } catch (_) {}
}

// Calques de relief : visibles si le thème les demande et que l'IGN couvre
// les données.
export function applyIgnOverlays() {
    const opts = ignOverlayOptions();
    const available = isIgnAvailable();
    const { hillshade, contours } = ignOverlayLayers;
    if (hillshade) {
        hillshade.setOpacity(opts.hillshadeOpacity);
        hillshade.setVisible(available && opts.hillshade);
    }
    if (contours) {
        contours.setOpacity(opts.contoursOpacity);
        contours.setVisible(available && opts.contours);
    }
    pkg.refreshGlobeBasemap?.();
}

// Reflète la disponibilité dans l'onglet Style › Cartes : carte du Plan IGN
// grisée (aria-disabled, le clic explique pourquoi), cases du relief
// désactivées, et une phrase visible — la bulle d'un élément désactivé ne
// s'affiche pas partout.
export function renderIgnAvailability() {
    const available = isIgnAvailable();
    const card = document.getElementById('planIGN');
    if (card) {
        card.classList.toggle('is-unavailable', !available);
        card.setAttribute('aria-disabled', available ? 'false' : 'true');
    }
    const fields = document.getElementById('ignReliefFields');
    if (fields) fields.disabled = !available;
    const hint = document.getElementById('ignUnavailableHint');
    if (hint) {
        hint.hidden = available;
        if (!available) {
            const count = ignVerdict.outside;
            hint.textContent = pkg.t("Indisponible : ${count} cache(s) affichée(s) hors de France. Les fonds IGN reviennent quand toutes les caches affichées sont en France (outre-mer compris) — un filtre suffit.", { count });
        }
    }
}

// Reflète pkg.options.map.ignOverlays dans les contrôles (n'écrit que le DOM,
// même contrat que syncMapOptionsUI de ui.js, qui l'appelle).
export function syncIgnOverlaysUI() {
    const opts = ignOverlayOptions();
    const set = (id, prop, value) => {
        const el = document.getElementById(id);
        if (el) el[prop] = value;
    };
    set('cbIgnHillshade', 'checked', opts.hillshade);
    set('cbIgnContours', 'checked', opts.contours);
    set('rangeIgnHillshadeOpacity', 'value', String(opts.hillshadeOpacity));
    set('rangeIgnContoursOpacity', 'value', String(opts.contoursOpacity));
    const label = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = `${Math.round(value * 100)} %`;
    };
    label('ignHillshadeOpacityValue', opts.hillshadeOpacity);
    label('ignContoursOpacityValue', opts.contoursOpacity);
    for (const [range, on] of [['rangeIgnHillshadeOpacity', opts.hillshade], ['rangeIgnContoursOpacity', opts.contours]]) {
        const el = document.getElementById(range);
        if (el) el.closest('.ign-overlay-opacity')?.toggleAttribute('hidden', !on);
    }
    renderIgnAvailability();
}

// Écrit un réglage de relief dans le thème, puis couches et contrôles.
function setIgnOverlayOption(key, value) {
    const map = pkg.options?.map;
    if (!map) return;
    map.ignOverlays = { ...ignOverlayOptions(), [key]: value };
    applyIgnOverlays();
    syncIgnOverlaysUI();
}

// Relevé pour les tests et le débogage.
export function getBasemapSnapshot() {
    const opts = ignOverlayOptions();
    const layerState = (layer) => (layer
        ? { visible: layer.getVisible(), opacity: layer.getOpacity() }
        : null);
    return {
        chosen: pkg.options?.map?.default ?? null,
        active: activeBasemapId,
        ign: { ...ignVerdict, available: isIgnAvailable() },
        overlays: {
            hillshade: { enabled: opts.hillshade, ...layerState(ignOverlayLayers.hillshade) },
            contours: { enabled: opts.contours, ...layerState(ignOverlayLayers.contours) },
        },
        tileErrors: tileErrorCount,
    };
}

// --- Même fond de carte, sur le globe (globe3d.js) ---------------------------
//
// Le globe montre le fond et les calques choisis dans le thème : mêmes
// adresses de tuiles (donc même cache du navigateur), mêmes couleurs. Les
// tuiles IGN passent par `loadIgnTile` : tuile vide hors de France et
// estompage retouché, comme à plat.
export const IGN_3D_PROTOCOL = 'mygcflow-ign';

export function basemapFor3d() {
    const id = getActiveBasemapId();
    const layer = basemaps[id]?.layer;
    if (!layer) return null;
    const rasterOf = (source, kind = null) => ({
        tiles: kind ? [`${IGN_3D_PROTOCOL}://${kind}/{z}/{x}/{y}`] : source.getUrls(),
        minzoom: source.getTileGrid().getMinZoom(),
        maxzoom: Math.min(20, source.getTileGrid().getMaxZoom()),
        attribution: collectAttributionItems(source.getAttributions()).join(' · '),
        html: [].concat(source.getAttributions()(null)).join(' '),
    });
    const opts = ignOverlayOptions();
    const overlays = isIgnAvailable() ? ['hillshade', 'contours'].filter((kind) => opts[kind]).map((kind) => ({
        id: kind, opacity: opts[`${kind}Opacity`], ...rasterOf(ignOverlayLayers[kind].getSource(), kind),
    })) : [];
    if (id === 'vectorMap') return { id, vector: { ...pkg.options.map.vectorMap }, overlays };
    return { id, raster: rasterOf(layer.getSource(), id === 'planIGN' ? 'plan' : null), overlays };
}

export async function loadIgnTile(kind, z, x, y, signal) {
    const src = ignTileUrlTemplate(IGN_LAYERS[kind]).replace('{z}', z).replace('{x}', x).replace('{y}', y);
    const canvas = await ignTileCanvas(src, kind === 'hillshade' ? hillshadeToAlpha : null, signal);
    return (await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))).arrayBuffer();
}

// Pays du monde de la carte vectorielle, en GeoJSON (longitude, latitude).
export async function vectorMapCountries() {
    const response = await fetch(VECTOR_MAP_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const features = new ol.format.TopoJSON({ layers: ['countries'] }).readFeatures(await response.json());
    return new ol.format.GeoJSON().writeFeaturesObject(features);
}

// --- Attribution peinte dans les vidéos et exports -------------------------
// L'attribution OpenLayers est un élément DOM : elle n'entre PAS dans la
// vidéo ni l'export PNG, composés en peignant les seuls canevas de la carte.
// Les licences des fonds (OSM, Stadia, IGN) l'exigent pourtant y compris là :
// mapgl.js appelle drawBasemapAttribution() à chaque composition de frame
// (export PNG, frames MediaRecorder, capture image par image).
//
// Contenu : les attributions du fond de carte ACTIF et des calques de relief
// IGN VISIBLES (estompage, courbes), aplaties en texte et dédupliquées (Plan
// IGN + relief portent la même attribution IGN). Seuls les registres de ce
// module sont parcourus : les autres couches ne sont PAS collectées — en
// particulier les crédits d'itinéraires posés par syncRouteAttribution sur
// les couches parcours, déjà peints dans le canevas de lecture
// (drawRouteCredits de parcours_play.mjs), qu'on ne doit pas doubler. La
// carte vectorielle n'a pas d'attribution (données Natural Earth, domaine
// public) : si rien n'est exigé, la chaîne est vide et rien n'est peint.
export function getBasemapAttributionText() {
    const items = [];
    const collect = (layer) => {
        if (!layer || layer.getVisible?.() !== true) return;
        const attributions = layer.getSource?.()?.getAttributions?.();
        if (!attributions) return;
        items.push(...collectAttributionItems(attributions));
    };
    for (const { layer } of Object.values(basemaps)) collect(layer);
    for (const layer of Object.values(ignOverlayLayers)) collect(layer);
    return joinAttributions(items);
}

// Peint la ligne d'attribution dans la frame composée (ctx du canevas de
// sortie, w×h en pixels de capture, ratio = densité de la capture). Même
// style visuel que les crédits d'itinéraires de la page Parcours : une ligne
// en bas à droite, texte noir adouci sur halo blanc. Exception Parcours : les
// crédits d'itinéraires y occupent déjà le bas-droite du canevas de lecture —
// la ligne est remontée d'une ligne, constante, que les crédits existent ou
// non (simple, jamais de superposition).
export function drawBasemapAttribution(ctx, w, h, ratio) {
    // Page qui montre une autre carte (vues 3D) :
    // l'attribution de SES fonds, pas celle du fond OpenLayers masqué.
    const text = mapHooks()?.attributionText?.() || getBasemapAttributionText();
    if (!text) return;
    let fontFamily = 'sans-serif';
    try {
        fontFamily = getComputedStyle(document.body).fontFamily || 'sans-serif';
    } catch (_) { /* environnement sans DOM : le repli suffit */ }
    const x = w - 8 * ratio;
    let y = h - 6 * ratio;
    if (isParcoursPage()) y -= 15 * ratio;
    drawAttributionLine(ctx, text, { x, y, ratio, fontFamily });
}


// permet de faire le lien avec la fonction qui selectionne la bonne carte au lancement de l'application
export function selectDefaultCarto(){
    let layerName = pkg.options.map.default;
    switchLayer(layerName);
}

// Unique point d'écriture du centre/zoom dans la vue. Tous les centres reçus sont
// au format [longitude, latitude]. Les préférences utilisateur peuvent remplacer
// les valeurs fournies ; un profil passe preferUserSettings=false pour appliquer
// explicitement sa propre vue. Centre et zoom restent indépendants.
// Retourne true si au moins une valeur a été appliquée à la vue.
export function applyMapDefaults(fallbackLonLat, fallbackZoom, preferUserSettings = true){
    let lonLat = null;
    let zoom = null;

    try {
        const s = preferUserSettings ? window.userSettings : null;
        if (s) lonLat = parseLonLat(s.map_default_center);
        if (s && (typeof s.map_default_zoom === 'number' || typeof s.map_default_zoom === 'string')) {
            const z = parseInt(s.map_default_zoom);
            if (Number.isFinite(z)) {
                zoom = z;
            }
        }
    } catch(e) {
        console.warn('applyMapDefaults error:', e);
    }

    if (lonLat == null) lonLat = parseLonLat(fallbackLonLat);
    const parsedFallbackZoom = parseFloat(fallbackZoom);
    if (zoom == null && Number.isFinite(parsedFallbackZoom)) zoom = parsedFallbackZoom;

    const view = olMap.getView();
    let applied = false;
    if (lonLat) {
        view.setCenter(ol.proj.fromLonLat(lonLat));
        applied = true;
    }
    if (Number.isFinite(zoom)) {
        view.setZoom(zoom);
        applied = true;
    }
    return applied;
}

// centrer la carte (repli sur le centre par défaut de defaultValues.json si
// aucune préférence utilisateur)
export function centerMap(){
    applyMapDefaults(getDefaultMapCenter(), getDefaultMapZoom());
}


// permet de switcher sur la bonne cartographie en fonction du choix fait
export function switchLayer(layerName) {
    const basemapsReady = Object.keys(basemaps).length > 0;

    if (basemapsReady && !basemaps[layerName]) {
        // Nom de couche inconnu (profil corrompu, valeur obsolète en
        // localStorage...) : replier sur OSM plutôt que de laisser la carte
        // entièrement vide sans aucun message.
        console.warn(`switchLayer: nom de couche inconnu "${layerName}", repli sur OSM`);
        layerName = 'OSM';
    }

    // pkg.options.map.default est LA source de vérité du fond actif : c'est ici
    // qu'elle est écrite, et nulle part ailleurs. Les lecteurs (profils,
    // selectDefaultCarto()) n'ont donc jamais à déduire l'état de la carte des
    // classes CSS des boutons ou de la visibilité des panneaux d'options — une
    // heuristique qui pouvait se tromper tant qu'une transition CSS n'était pas
    // terminée. L'écriture a lieu avant le rendu pour que l'état reste correct
    // même si les couches ne sont pas encore créées.
    if (pkg.options && pkg.options.map) pkg.options.map.default = layerName;

    if (!basemapsReady) {
        // addMaps() pas encore appelé : l'option écrite ci-dessus suffit, c'est
        // elle que liront addMaps() puis selectDefaultCarto() au démarrage.
        console.warn('switchLayer: fonds de carte pas encore créés, affichage différé au démarrage de la carte');
        return;
    }

    applyEffectiveBasemap();
}

// Fond effectivement affiché : celui du thème, sauf le Plan IGN quand les
// données sortent de sa couverture (OSM le remplace, cf. « Fonds IGN »).
let activeBasemapId = null;

export function getActiveBasemapId() {
    return activeBasemapId || pkg.options?.map?.default || 'OSM';
}

function applyEffectiveBasemap() {
    const effective = effectiveBasemapId(pkg.options?.map?.default);
    if (!basemaps[effective]) return;
    activeBasemapId = effective;
    for (const id in basemaps) {
        basemaps[id].layer.setVisible(id === effective);
    }
    pkg.selectMapMenu(effective);
    pkg.refreshGlobeBasemap?.();
    // Le fond du mini-aperçu « Apparence » du trait suit le fond de carte actif.
    pkg.drawTrailStylePreview?.();
}

// Délègue les clics depuis le conteneur : les boutons peuvent être rendus ou
// remplacés après le chargement du module sans devoir rattacher des écouteurs.
function initMapMenuDelegation() {
    const container = document.getElementById('tabMap');
    if (!container) return;

    container.addEventListener('click', event => {
        const mapChoice = event.target.closest?.('.changeMap');
        if (mapChoice && container.contains(mapChoice)) {
            if (mapChoice.getAttribute('aria-disabled') === 'true') {
                explainIgnUnavailable();
                return;
            }
            switchLayer(mapChoice.id);
        }
    });

    // Calques de relief IGN : cases et curseurs d'opacité.
    container.addEventListener('change', event => {
        const target = event.target;
        if (target.id === 'cbIgnHillshade') setIgnOverlayOption('hillshade', target.checked);
        else if (target.id === 'cbIgnContours') setIgnOverlayOption('contours', target.checked);
    });
    container.addEventListener('input', event => {
        const target = event.target;
        const value = parseFloat(target.value);
        if (!Number.isFinite(value)) return;
        if (target.id === 'rangeIgnHillshadeOpacity') setIgnOverlayOption('hillshadeOpacity', value);
        else if (target.id === 'rangeIgnContoursOpacity') setIgnOverlayOption('contoursOpacity', value);
    });

    // Clé API Stadia Maps : enregistrement debouncé (un événement par frappe,
    // une écriture disque côté serveur chacune sans regroupement), puis
    // recréation des sources Stadia — les prochaines tuiles partent avec la
    // clé à jour, sans rechargement de page.
    container.addEventListener('input', event => {
        const target = event.target;
        if (target.id !== 'inputStadiaApiKey') return;
        clearTimeout(stadiaKeySaveTimer);
        stadiaKeySaveTimer = setTimeout(() => saveStadiaApiKey(target.value), 800);
    });

    // L'input reflète la clé enregistrée. Les préférences arrivent après
    // DOMContentLoaded (fetch du démarrage) : si elles ne sont pas encore là,
    // la synchro attend le jalon de fin d'initialisation — sans écraser une
    // saisie en cours.
    syncStadiaApiKeyInput();
    window.addEventListener('mygcflow:ready', syncStadiaApiKeyInput, { once: true });
}

let stadiaKeySaveTimer = null;

// Copie la clé enregistrée dans l'input. Un champ en cours de saisie n'est
// pas touché : sa valeur est en avance sur celle du serveur, l'écraser
// planterait la frappe.
function syncStadiaApiKeyInput() {
    const input = document.getElementById('inputStadiaApiKey');
    if (!input || document.activeElement === input) return;
    const value = window.userSettings?.stadia_api_key;
    input.value = typeof value === 'string' ? value : '';
}

// Enregistre la clé saisie (trimée ; vide = retrait) puis recrée les sources
// Stadia. Valeur inchangée : rien n'est écrit ni recréé — la fabrique pose
// déjà la clé sur les sources construites depuis.
async function saveStadiaApiKey(rawValue) {
    const value = String(rawValue || '').trim();
    const current = typeof window.userSettings?.stadia_api_key === 'string'
        ? window.userSettings.stadia_api_key.trim()
        : '';
    if (value === current) return;
    // saveSettingsPatch fusionne déjà le patch dans window.userSettings
    // (updateLocalCache) ; l'affectation ci-dessous assure la valeur trimée,
    // seule forme que la fabrique poserait.
    const ok = await saveSettingsPatch({ stadia_api_key: value });
    if (!ok) return;
    window.userSettings = window.userSettings || {};
    window.userSettings.stadia_api_key = value;
    applyStadiaApiKey();
}

// Clic sur la carte grisée du Plan IGN.
function explainIgnUnavailable() {
    const count = ignVerdict.outside;
    try {
        pkg.showToast?.(
            pkg.t("Plan IGN indisponible : ${count} cache(s) affichée(s) hors de France. Filtrez les caches sur la France (outre-mer compris) pour l'utiliser.", { count }),
            'info', pkg.t('Carte'), 6000);
    } catch (_) {}
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMapMenuDelegation, { once: true });
} else {
    initMapMenuDelegation();
}
