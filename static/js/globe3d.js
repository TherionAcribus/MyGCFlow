// Vue 3D de « Mes Géocaches » : toutes les trouvailles sur un globe
// (docs/globe-3d.md).
//
// Même principe que la vue 3D du Parcours : MapLibre est monté dans le viewport
// d'OpenLayers, la page ne change pas. Ici OpenLayers garde en plus le dessin
// des points, des flashs, du trait et des zones, sur ses propres canevas ; seule
// leur projection devient celle du globe (globe_projection.mjs). Filtres, dates,
// thème, aperçu, barre de chronologie et vidéo sont donc ceux de la 2D, sans
// second chemin à tenir à jour.
//
// Une seule vue fait foi, celle d'OpenLayers : suivi de caméra, cadrage et
// réglages la posent, et le globe s'y aligne avant chaque rendu (`onPrecompose`).
// En sens inverse, un geste sur le globe s'écrit dans cette vue (`onGlobeMove`).
//
// S'initialise lui-même au jalon mygcflow:ready (AGENTS.md, ordre d'évaluation).

import * as pkg from './index.js';
import { isMainPage } from './app_mode.mjs';
import { createProjector, globeProjector, globeShader, GLOBE_UNIFORMS, setGlobeProjector, unwrapRings, WORLD_M } from './globe_projection.mjs';
import { registerMapView } from './lifecycle_engine.mjs';
import { setOlAside } from './ol_aside.mjs';
import { saveSettingsPatch } from './settings_api.mjs';
import { loadMapLibre, tileTools } from './survol3d_map.js';

const el = (id) => document.getElementById(id);

const LOADING_HINT_MS = 500;
const STYLE_TIMEOUT_MS = 15_000;
// Freinage de l'aperçu sur une zone vide, comme le Parcours.
const MAX_HOLD_S = 3;
const RATE_TAU_S = 0.18;
const STALL_HINT_MS = 400;
// Capture : attente des tuiles d'une image, et délai avant d'en retenter une.
const CAPTURE_IDLE_MS = 15_000;
const CAPTURE_BUDGET_MS = 45_000;
const TILE_RETRY_MS = 20_000;
const RASTERS = ['basemap', 'hillshade', 'contours'];

const SPACE = ['#101a33', '#05080f'];

let active = false;
let opening = null;
let host = null;
let space = null;
let globe = null;          // carte MapLibre
let tiles = null;          // tileTools
let restoreOl = null;
let flatView = null;       // vue OpenLayers de la 2D, rendue à la sortie
let synced = null;         // pose commune : [x, y, résolution]
let aligning = false;      // le globe est en train de s'aligner sur OpenLayers
let moved = false;         // geste en cours à répercuter sur les couches
let basemapKey = '';
let popupAnchor = null;
let mapKeys = [];
const patched = new Map(); // couche de points → restitution
const retries = new Map();

// --- Fond de carte --------------------------------------------------------------

let countries = null;
function loadCountries() {
    countries ||= pkg.vectorMapCountries().then((data) => {
        for (const { geometry } of data.features) {
            geometry.coordinates = geometry.type === 'Polygon'
                ? unwrapRings(geometry.coordinates) : geometry.coordinates.map(unwrapRings);
        }
        return data;
    }).catch((e) => { countries = null; throw e; });
    return countries;
}

async function globeStyle(def) {
    const sources = {};
    const layers = [];
    const raster = (id, r, opacity = 1) => {
        sources[id] = { type: 'raster', tiles: r.tiles, tileSize: 256, minzoom: r.minzoom, maxzoom: r.maxzoom, attribution: r.html };
        layers.push({ id, type: 'raster', source: id, paint: { 'raster-opacity': opacity, 'raster-fade-duration': 150 } });
    };
    if (def.vector) {
        const { background, fillColor, strokeColor, strokeWidth } = def.vector;
        const width = Number.parseFloat(strokeWidth) || 0;
        sources.countries = { type: 'geojson', data: await loadCountries() };
        layers.push(
            { id: 'background', type: 'background', paint: { 'background-color': background } },
            { id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': fillColor } },
            // Sans contour choisi, un trait de la couleur des pays cache leurs
            // coutures, comme sur la carte à plat.
            { id: 'borders', type: 'line', source: 'countries', paint: { 'line-color': width > 0 ? strokeColor : fillColor, 'line-width': width > 0 ? width : 1 } },
        );
    } else {
        layers.push({ id: 'background', type: 'background', paint: { 'background-color': '#dde3e6' } });
        raster('basemap', def.raster);
    }
    for (const overlay of def.overlays) raster(overlay.id, overlay, overlay.opacity);
    return {
        version: 8, projection: { type: 'globe' }, sources, layers,
        sky: { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.8, 5, 0.8, 8, 0] },
    };
}

// Fond changé dans le thème (appelée par basemaps.js). Sans effet en 2D.
export function refreshGlobeBasemap() {
    if (!active) return;
    const def = pkg.basemapFor3d();
    const key = JSON.stringify(def);
    if (!def || key === basemapKey) return;
    basemapKey = key;
    void globeStyle(def).then((style) => {
        if (active && key === basemapKey) globe.setStyle(style, { diff: false });
    }).catch((e) => console.warn('refreshGlobeBasemap', e));
}

// Ciel derrière le globe : un canevas, pour qu'il entre dans la vidéo comme les
// autres. Étoiles tirées d'une suite fixe : les mêmes à chaque ouverture.
function paintSpace() {
    const { clientWidth: w, clientHeight: h } = host;
    const ratio = Math.max(1, globe.getPixelRatio());
    space.width = Math.max(1, Math.round(w * ratio));
    space.height = Math.max(1, Math.round(h * ratio));
    const ctx = space.getContext('2d');
    ctx.scale(ratio, ratio);
    const gradient = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
    SPACE.forEach((color, i) => gradient.addColorStop(i, color));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    let seed = 7;
    const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = Math.round(w * h / 5000); i > 0; i -= 1) {
        ctx.fillStyle = `rgba(255, 255, 255, ${0.15 + 0.55 * next() ** 3})`;
        ctx.beginPath();
        ctx.arc(next() * w, next() * h, 0.4 + 0.7 * next(), 0, 7);
        ctx.fill();
    }
}

// --- Points d'OpenLayers sur le globe ----------------------------------------------

const isPoints = (layer) => layer instanceof window.ol.layer.WebGLPoints;

// Fait dessiner une couche de points par le même shader, projection remplacée.
// La couche, sa source et son style ne changent pas : seul son moteur de rendu
// est refait, à l'entrée comme à la sortie.
function patchPoints(layer) {
    if (patched.has(layer)) return;
    const builder = layer.parseResult_.builder;
    const shader = globeShader(builder.getSymbolVertexShader());
    if (!shader) throw new Error('OpenLayers : shader des points non reconnu');
    layer.createRenderer = function createGlobeRenderer() {
        let renderer = null;
        let frame = null;
        const parsed = this.parseResult_;
        const uniforms = { ...parsed.uniforms };
        for (const name of GLOBE_UNIFORMS) {
            uniforms[name] = () => {
                // Une seule lecture par passe : la première variable la renouvelle.
                if (name === GLOBE_UNIFORMS[0]) frame = globeProjector().uniforms(renderer.invertRenderTransform_);
                return frame[name];
            };
        }
        this.parseResult_ = { ...parsed, uniforms, builder: {
            getSymbolVertexShader: () => shader,
            getSymbolFragmentShader: () => builder.getSymbolFragmentShader(),
        } };
        try {
            renderer = Object.getPrototypeOf(this).createRenderer.call(this);
        } finally {
            this.parseResult_ = parsed;
        }
        // Un seul monde : le globe n'a pas de copies à gauche et à droite.
        const { renderWorlds, prepareFrameInternal } = renderer;
        renderer.renderWorlds = function oneWorld(state, hit) {
            return renderWorlds.call(this, state, hit, 0, 1, 0);
        };
        // OpenLayers refait le tampon de points dès que l'étendue affichée
        // change, soit à chaque image d'une caméra qui bouge. Inutile ici : il
        // ne dépend que des points, la pose étant dans les uniformes.
        const source = this.getSource();
        let revision = -1;
        let stale = true;
        renderer.prepareFrameInternal = function onlyWhenPointsChange(state) {
            if (source.getRevision() !== revision) { revision = source.getRevision(); stale = true; }
            const busy = state.viewHints[0] || state.viewHints[1];
            this.previousExtent_ = stale ? [] : state.extent;
            if (!busy) stale = false;
            return prepareFrameInternal.call(this, state);
        };
        return renderer;
    };
    patched.set(layer, () => { delete layer.createRenderer; layer.clearRenderer(); });
    layer.clearRenderer();
}

function keepLayer(layer) {
    if (isPoints(layer)) { patchPoints(layer); return true; }
    return layer.get('globeKeep') === true;
}

// --- Une vue pour deux cartes --------------------------------------------------------

const zoomOf = (resolution) => Math.log2(WORLD_M / 256 / resolution);

function updateProjector() {
    const canvas = globe.getCanvas();
    const projector = createProjector({
        data: globe.transform.getProjectionDataForCustomLayer(true),
        center: globe.getCenter(),
        width: canvas.clientWidth,
        height: canvas.clientHeight,
    });
    projector.unproject = (pixel) => {
        const at = globe.unproject(pixel);
        return window.ol.proj.fromLonLat([at.lng, at.lat]);
    };
    setGlobeProjector(projector);
}

// Avant chaque rendu d'OpenLayers : le globe prend sa vue si elle a changé, et se
// dessine dans la foulée — les deux cartes montrent toujours le même instant.
function onPrecompose({ frameState }) {
    const { center, resolution } = frameState.viewState;
    if (!synced || center[0] !== synced[0] || center[1] !== synced[1] || resolution !== synced[2]) {
        synced = [center[0], center[1], resolution];
        aligning = true;
        try {
            const [lng, lat] = window.ol.proj.toLonLat(center);
            globe.jumpTo({ center: [lng, lat], zoom: zoomOf(resolution) - 1 });
            updateProjector();
            globe.redraw();
        } finally {
            aligning = false;
        }
        placePopup();
    }
    const recording = pkg.isRecordingActive?.() === true;
    if (globe.dragPan.isEnabled() === recording) {
        for (const handler of ['dragPan', 'dragRotate', 'scrollZoom', 'doubleClickZoom', 'keyboard', 'boxZoom', 'touchZoomRotate']) {
            globe[handler][recording ? 'disable' : 'enable']();
        }
    }
}

// Geste sur le globe : la vue d'OpenLayers suit.
function onGlobeMove() {
    if (aligning) return;
    const { lng, lat } = globe.getCenter();
    const view = pkg.getMap().getView();
    view.setCenter(window.ol.proj.fromLonLat([lng, lat]));
    view.setResolution(WORLD_M / 256 / 2 ** (globe.getZoom() + 1));
    synced = [...view.getCenter(), view.getResolution()];
    updateProjector();
    moved = true;
}

function onGlobeRender() {
    if (!moved || aligning) return;
    moved = false;
    pkg.getMap().renderSync();
    placePopup();
}

// Bulle ouverte par un clic : elle reste sur son point quand le globe tourne.
function placePopup() {
    if (!popupAnchor) return;
    const pixel = globeProjector().project(...popupAnchor);
    if (pixel) pkg.moveMapPopup(pkg.getMap().getCoordinateFromPixel(pixel));
    else pkg.hideMapPopup();
}

// --- Crochets de la lecture et de l'export (mapHooks) ------------------------------------

let rate = 1;
let held = 0;
let stallSince = 0;

function playbackRate(rawMs) {
    const dt = Math.max(0, Number(rawMs) || 0) / 1000;
    const blank = tiles.uncoveredTiles() > 0;
    const wait = blank && held < MAX_HOLD_S;
    held = blank ? held + dt : 0;
    rate += ((wait ? 0 : 1) - rate) * (1 - Math.exp(-dt / RATE_TAU_S));
    if (rate > 0.995) rate = 1;
    const now = performance.now();
    stallSince = wait ? stallSince || now : 0;
    const hint = el('parcours3dStall');
    if (hint) hint.hidden = !(stallSince && now - stallSince > STALL_HINT_MS);
    return rate;
}

// Chaque image attend son fond de carte : une vidéo ne montre aucune zone vide.
async function captureReady(ratio) {
    if (ratio > 0 && Math.abs(globe.getPixelRatio() - ratio) > 1e-3) {
        globe.setPixelRatio(ratio);
        paintSpace();
    }
    const started = performance.now();
    for (;;) {
        await tiles.whenIdle(CAPTURE_IDLE_MS);
        if (!active) return;
        const missing = RASTERS.reduce((n, id) => n + tiles.uncoveredTiles(id, { includeErrored: true }), 0);
        if (!missing) return;
        if (performance.now() - started > (Number(window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS) || CAPTURE_BUDGET_MS)) {
            throw new Error(pkg.t('Le fond de carte n’a pas pu être chargé complètement : la vidéo aurait contenu des zones vides. Vérifiez la connexion ou choisissez un autre fond de carte, puis relancez l’export.'));
        }
        // MapLibre ne retente jamais une tuile en erreur de lui-même.
        for (const [id, list] of Object.entries(tiles.erroredTiles())) {
            const due = list.filter(({ z, x, y }) => Date.now() - (retries.get(`${id}/${z}/${x}/${y}`) || 0) > TILE_RETRY_MS);
            due.forEach(({ z, x, y }) => retries.set(`${id}/${z}/${x}/${y}`, Date.now()));
            if (due.length) tiles.refreshTiles(id, due);
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
}

function attributionText() {
    const def = pkg.basemapFor3d();
    return [def?.raster, ...(def?.overlays || [])].filter(Boolean).map((r) => r.attribution)
        .filter((text, i, all) => text && all.indexOf(text) === i).join(' · ');
}

const hooks = { playbackRate, captureReady, attributionText, forcesImageCapture: () => true };

// --- Entrer, sortir --------------------------------------------------------------------

async function enter() {
    const olMap = pkg.getMap();
    const libre = await loadMapLibre();
    const def = pkg.basemapFor3d();
    const style = await globeStyle(def);
    libre.addProtocol(pkg.IGN_3D_PROTOCOL, async ({ url }, controller) => {
        const [kind, z, x, y] = url.split('://')[1].split('/');
        return { data: await pkg.loadIgnTile(kind, z, x, y, controller.signal) };
    });
    host = document.createElement('div');
    host.className = 'parcours-3d-host';
    // Dans un bloc à part : les canevas de la carte sont en `position: static`.
    const sky = document.createElement('div');
    sky.className = 'globe-3d-space';
    space = document.createElement('canvas');
    sky.append(space);
    const inner = document.createElement('div');
    inner.className = 'parcours-3d-map';
    host.append(sky, inner);
    olMap.getViewport().prepend(host);

    const { center, resolution } = olMap.getView().getState();
    const [lng, lat] = window.ol.proj.toLonLat(center);
    globe = new libre.Map({
        container: inner, style, center: [lng, lat], zoom: zoomOf(resolution) - 1, maxPitch: 75,
        fadeDuration: 0, attributionControl: { compact: false },
        canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true },
    });
    globe.addControl(new libre.NavigationControl({ visualizePitch: true }), 'bottom-left');
    globe.on('error', (event) => console.debug('globe', event.error?.message || event));
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(pkg.t('la carte ne répond pas'))), STYLE_TIMEOUT_MS);
        globe.once('style.load', () => { clearTimeout(timer); resolve(); });
    });
    tiles = tileTools(globe, RASTERS);
    basemapKey = JSON.stringify(def);
    paintSpace();

    // Vue sans les limites de la carte à plat (qui garde le monde plein cadre) :
    // le globe se voit en entier et se centre où l'on veut.
    flatView = olMap.getView();
    olMap.setView(new window.ol.View({ center, resolution, maxZoom: flatView.getMaxZoom(), multiWorld: true }));
    synced = null;
    updateProjector();
    // Rendu immédiat : la pose du globe doit exister avant toute couche.
    mapKeys = [
        olMap.on('precompose', onPrecompose),
        olMap.on('click', ({ pixel }) => { popupAnchor = globeProjector()?.unproject(pixel) || null; }),
        olMap.on('change:size', () => { globe.resize(); paintSpace(); synced = null; }),
    ];
    restoreOl = setOlAside(olMap, keepLayer);
    olMap.getLayers().forEach((layer) => layer.changed());
    globe.on('movestart', () => { if (!aligning) olMap.getView().beginInteraction(); });
    globe.on('moveend', () => { if (!aligning && olMap.getView().getInteracting()) olMap.getView().endInteraction(0); });
    globe.on('move', onGlobeMove);
    globe.on('render', onGlobeRender);
    registerMapView(hooks);
    active = true;
    olMap.render();
}

// Rend la carte à plat, que l'entrée ait abouti ou non.
function leave() {
    const olMap = pkg.getMap();
    active = false;
    registerMapView(null);
    window.ol.Observable.unByKey(mapKeys);
    mapKeys = [];
    for (const restore of patched.values()) restore();
    patched.clear();
    setGlobeProjector(null);
    if (flatView) {
        const { center, resolution } = olMap.getView().getState();
        olMap.setView(flatView);
        flatView.setCenter(center);
        flatView.setResolution(resolution);
        flatView = null;
    }
    restoreOl?.();
    restoreOl = null;
    globe?.remove();
    globe = null;
    tiles = null;
    host?.remove();
    host = null;
    popupAnchor = null;
    retries.clear();
    pkg.hideMapPopup?.();
    const hint = el('parcours3dStall');
    if (hint) hint.hidden = true;
    window.maplibregl?.removeProtocol(pkg.IGN_3D_PROTOCOL);
    olMap.getLayers().forEach((layer) => layer.changed());
}

async function setView3d(on, { save = true } = {}) {
    if (opening || on === active) return;
    if (!on) {
        leave();
    } else {
        const hint = setTimeout(() => { el('parcours3dLoading').hidden = false; }, LOADING_HINT_MS);
        opening = enter().catch((e) => {
            console.warn('globe3d', e);
            leave();
            pkg.showToast(pkg.t('La vue 3D n’a pas pu démarrer : ${message}', { message: e?.message || '?' }), 'warning', pkg.t('Vue 3D'));
        });
        syncSwitches();
        await opening;
        opening = null;
        clearTimeout(hint);
        el('parcours3dLoading').hidden = true;
    }
    syncSwitches();
    document.dispatchEvent(new CustomEvent('mygcflow:parcours-view', { detail: { view3d: active } }));
    if (save) void saveSettingsPatch({ main_view_3d: active });
}

// --- Sélecteurs 2D / 3D ---------------------------------------------------------------------

const switches = () => [el('parcoursViewSwitchToolbar'), el('parcoursViewSwitch')].filter(Boolean);
const playing = () => el('controlBar')?.getAttribute('data-playback-state') === 'running';

function syncSwitches() {
    for (const group of switches()) {
        group.classList.toggle('is-3d', active);
        group.classList.toggle('is-playback-disabled', playing());
        for (const button of group.querySelectorAll('[data-view3d]')) {
            const is3d = button.dataset.view3d === 'true';
            button.setAttribute('aria-pressed', String(is3d === active));
            button.setAttribute('aria-disabled', String(playing()));
            button.setAttribute('aria-busy', String(is3d && Boolean(opening)));
        }
    }
    document.body.classList.toggle('main-view-3d', active);
}

// Relevé pour les tests et le débogage. `points` : pixels des trouvailles
// affichées (null derrière la Terre), dans l'ordre de leur source.
export function getGlobeSnapshot() {
    if (!active) return { active, opening: Boolean(opening) };
    const view = pkg.getMap().getView();
    return {
        active,
        opening: false,
        basemap: JSON.parse(basemapKey).id,
        center: globe.getCenter().toArray(),
        zoom: globe.getZoom(),
        viewCenter: window.ol.proj.toLonLat(view.getCenter()),
        viewZoom: zoomOf(view.getResolution()),
        patched: patched.size,
        points: (window.vectorSource?.getFeatures() || []).map((f) => ({
            code: f.get('gc_code'), pixel: globeProjector().project(...f.getGeometry().getCoordinates()),
        })),
        missing: tiles.uncoveredTiles('basemap', { includeErrored: true }),
    };
}

function initGlobe3d() {
    if (!isMainPage() || !switches().length) return;
    for (const group of switches()) {
        group.addEventListener('click', (event) => {
            const button = event.target.closest('[data-view3d]');
            if (!button || playing()) return;
            if (event.detail > 0) button.blur();
            void setView3d(button.dataset.view3d === 'true');
        });
    }
    const bar = el('controlBar');
    if (bar) new MutationObserver(syncSwitches).observe(bar, { attributes: true, attributeFilter: ['data-playback-state'] });
    syncSwitches();
    if (window.userSettings?.main_view_3d === true) void setView3d(true, { save: false });
}

if (window.mygcflowReady === true) initGlobe3d();
else window.addEventListener('mygcflow:ready', initGlobe3d, { once: true });
