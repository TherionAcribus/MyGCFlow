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
import { showGlobeBlocks, bindGlobeSettings, globeSettings } from './globe3d_settings.js';
import { HEADING_REST, pitchAt, previewPoses, stepHeading } from './globe_camera.mjs';
import { createProjector, globeProjector, globeShader, GLOBE_UNIFORMS, HIDDEN_HEIGHT, setGlobeProjector, unwrapRings, WORLD_M } from './globe_projection.mjs';
import { createHorizon, createRelief, EARTH_R, groundAround, RELIEF_FROM, reliefStrength } from './globe_relief.mjs';
import { registerMapView } from './lifecycle_engine.mjs';
import { bindLookDrag } from './look_drag.mjs';
import { setOlAside } from './ol_aside.mjs';
import { openPrepareWindow } from './prepare_window.mjs';
import { saveSettingsPatch } from './settings_api.mjs';
import { angleDelta, applyLookToPose, posePitchCeiling } from './survol3d_camera.mjs';
import { loadMapLibre, tileTools } from './survol3d_map.js';
import { PREPARE_MODES, preparationMemorable } from './survol3d_prepare.mjs';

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
const RELIEF = 'relief';
const RASTERS = ['basemap', 'hillshade', 'contours'];
// Ombrage du relief : un habillage. Attendu un temps, il ne bloque pas l'export.
const SHADE = 'demShade';
const SHADE_BUDGET_MS = 5_000;

const SPACE = ['#101a33', '#05080f'];

let active = false;
let opening = null;
let host = null;
let space = null;
let globe = null;          // carte MapLibre
let tiles = null;          // tileTools
let restoreOl = null;
let flatView = null;       // vue OpenLayers de la 2D, rendue à la sortie
let synced = null;         // pose commune : [x, y, résolution, cap, inclinaison]
let heading = HEADING_REST; // orientation « suit le trajet »
let headingFrom = null;    // { x, y, clockMs } du pas précédent
let look = { bearing: 0, pitch: 0 }; // écart pris à la main, gardé jusqu'à « Réaligner »
let unbindLook = null;
let gestures = '';         // gestes ouverts : 'map', 'look' ou 'none'
let requestedPitch = null;  // dernière inclinaison demandée par le geste en cours
let preparing = null;      // fenêtre de préparation de la carte, ouverte
let preparedKey = null;    // dernière préparation achevée
let preparation = null;    // son bilan, pour les tests
let gesturing = false;     // un geste sur le globe est en cours
let aligning = false;      // le globe est en train de s'aligner sur OpenLayers
let moved = false;         // geste en cours à répercuter sur les couches
let basemapKey = '';
let relief = null;         // altitudes dessinées (createRelief), null sans relief
let reliefOn = false;      // MapLibre dessine-t-il le relief ?
let reliefStale = false;   // tuiles d'altitude arrivées depuis le dernier relevé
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

// De près, l'atmosphère blanchirait la carte vers l'horizon.
function skyStyle() {
    return { 'atmosphere-blend': globeSettings().sky ? ['interpolate', ['linear'], ['zoom'], 1.5, 0.8, 3.5, 0.25, 8, 0] : 0 };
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
    const dem = { type: 'raster-dem', tiles: [`${location.origin}/survol3d/terrain/{z}/{x}/{y}.png`], encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: pkg.t('Relief : Terrain Tiles (Mapzen, AWS)') };
    // MapLibre déconseille de partager la source du relief et celle de l'ombrage.
    sources[SHADE] = dem;
    sources[RELIEF] = { ...dem };
    layers.push({
        id: 'shade', type: 'hillshade', source: SHADE,
        layout: { visibility: globeSettings().hillshade ? 'visible' : 'none' },
        paint: { 'hillshade-exaggeration': 0.4, 'hillshade-shadow-color': '#2b3440' },
    });
    for (const overlay of def.overlays) raster(overlay.id, overlay, overlay.opacity);
    return {
        version: 8, projection: { type: 'globe' }, sources, layers,
        sky: skyStyle(),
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
    if (!globeSettings().sky) return;
    let seed = 7;
    const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = Math.round(w * h / 5000); i > 0; i -= 1) {
        ctx.fillStyle = `rgba(255, 255, 255, ${0.15 + 0.55 * next() ** 3})`;
        ctx.beginPath();
        ctx.arc(next() * w, next() * h, 0.4 + 0.7 * next(), 0, 7);
        ctx.fill();
    }
}

// --- Relief en volume ------------------------------------------------------------

// Allume, règle ou éteint le relief de MapLibre selon le zoom du globe.
function syncRelief(zoom) {
    const { terrain, exaggeration } = globeSettings();
    const strength = terrain ? exaggeration * reliefStrength(zoom) : 0;
    if (!globe.terrain) { reliefOn = false; relief = null; } // jamais posé, ou fond de carte changé
    if (!globe.style?._loaded) return;
    if (strength > 0) {
        if (!reliefOn) {
            globe.setTerrain({ source: RELIEF, exaggeration: strength });
            reliefOn = true;
            synced = null;
        } else if (globe.terrain.exaggeration !== strength) {
            // `setTerrain` referait tout le rendu du relief à chaque image.
            globe.terrain.exaggeration = strength;
            globe.painter.terrainFacilitator.depthDirty = true;
        }
    } else if (reliefOn && (!terrain || zoom < RELIEF_FROM - 0.5)) {
        globe.setTerrain(null);
        reliefOn = false;
        relief = null;
        synced = null;
    }
}

// Altitudes des tuiles que MapLibre vient de dessiner.
function readRelief() {
    reliefStale = false;
    if (!reliefOn || !globe.terrain) { relief = null; return; }
    const manager = globe.terrain.tileManager;
    const drawn = [];
    for (const tile of manager.getRenderableTiles()) {
        const source = manager.getSourceTile(tile.tileID, true);
        if (!source?.dem) continue;
        const { z, x, y } = tile.tileID.canonical;
        const { z: sz, x: sx, y: sy } = source.tileID.canonical;
        drawn.push({ z, x, y, sz, sx, sy, dem: source.dem });
    }
    relief = drawn.length ? createRelief(drawn, globe.terrain.exaggeration) : null;
}

const worldPart = ([x, y]) => [x / WORLD_M + 0.5, 0.5 - y / WORLD_M];

// Altitude du centre de la vue.
function groundAt(center, resolution) {
    return relief ? groundAround(relief, ...worldPart(center), host.clientHeight * 0.25 * resolution / WORLD_M) : 0;
}

// (u, v, altitude) : ce lieu est-il caché par le relief ?
function lineOfSight() {
    const { transform } = globe;
    const [u, v] = worldPart(window.ol.proj.fromLonLat([transform.center.lng, transform.center.lat]));
    const focal = transform.cameraToCenterDistance;
    return createHorizon(relief, {
        // La projection sphérique de MapLibre vise toujours le niveau de la mer.
        u, v, elevation: transform.elevation * (1 - globeProjector().transition),
        distance: focal * 2 * Math.PI * EARTH_R * Math.cos(transform.center.lat * Math.PI / 180) / 512 / 2 ** transform.zoom,
        pitch: transform.pitch, bearing: transform.bearing, focal, aspect: transform.width / transform.height,
    });
}

// Hauteurs des points d'une couche, pour son shader : un nombre par sommet du
// tampon d'OpenLayers (quatre par point). Hors des tuiles dessinées, rien à faire.
function pointHeights(renderer, state) {
    const vertices = renderer.verticesBuffer_.getArray();
    if (!vertices?.length || !relief) return null;
    const projector = globeProjector();
    if (state.vertices !== vertices) {
        const stride = renderer.attributes.reduce((n, { size }) => n + size, 0);
        const [a, b, c, d, e, f] = renderer.invertRenderTransform_;
        const count = vertices.length / stride / 4;
        state.at = new Float64Array(2 * count);
        for (let i = 0; i < count; i += 1) {
            const x = vertices[4 * i * stride]; const y = vertices[4 * i * stride + 1];
            [state.at[2 * i], state.at[2 * i + 1]] = worldPart([a * x + c * y + e, b * x + d * y + f]);
        }
        state.heights = new Float32Array(4 * count);
        state.vertices = vertices;
    } else if (state.projector === projector) {
        return state.heights;
    }
    state.projector = projector;
    const started = performance.now();
    const isBehind = lineOfSight();
    const { at, heights } = state;
    heights.fill(0);
    let seen = 0; let hidden = 0;
    for (let i = 0; i < at.length / 2; i += 1) {
        const u = at[2 * i]; const v = at[2 * i + 1];
        const height = relief.at(u, v);
        if (!Number.isFinite(height)) continue;
        seen += 1;
        const behind = isBehind(u, v, height);
        if (behind) hidden += 1;
        heights.fill(behind ? HIDDEN_HEIGHT : height, 4 * i, 4 * i + 4);
    }
    state.stats = { seen, hidden, ms: performance.now() - started };
    state.fresh = true;
    return heights;
}

// --- Points d'OpenLayers sur le globe ----------------------------------------------

const liftedPoints = new Map(); // couche → { heights, stats } de son dernier dessin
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
        const lifted = { buffer: null };
        liftedPoints.set(layer, lifted);
        renderer.renderWorlds = function oneWorld(state, hit) {
            const heights = pointHeights(this, lifted);
            if (!heights) return renderWorlds.call(this, state, hit, 0, 1, 0);
            // Attribut ajouté à ceux d'OpenLayers, à l'instant où il pose les siens : il
            // les coupe tous avant le dessin qui sert aux clics.
            const { helper } = this;
            const gl = helper.getGL();
            const slot = gl.getAttribLocation(this.program_, 'a_globeHeight');
            if (lifted.gl !== gl) { lifted.gl = gl; lifted.buffer = gl.createBuffer(); lifted.fresh = true; }
            gl.bindBuffer(gl.ARRAY_BUFFER, lifted.buffer);
            if (lifted.fresh) gl.bufferData(gl.ARRAY_BUFFER, heights, gl.DYNAMIC_DRAW);
            lifted.fresh = false;
            const { enableAttributes } = helper;
            helper.enableAttributes = (attributes) => {
                enableAttributes.call(helper, attributes);
                gl.bindBuffer(gl.ARRAY_BUFFER, lifted.buffer);
                gl.enableVertexAttribArray(slot);
                gl.vertexAttribPointer(slot, 1, gl.FLOAT, false, 0, 0);
            };
            try {
                return renderWorlds.call(this, state, hit, 0, 1, 0);
            } finally {
                delete helper.enableAttributes;
                gl.disableVertexAttribArray(slot);
            }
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
    patched.set(layer, () => { delete layer.createRenderer; liftedPoints.delete(layer); layer.clearRenderer(); });
    layer.clearRenderer();
}

function keepLayer(layer) {
    if (isPoints(layer)) { patchPoints(layer); return true; }
    return layer.get('globeKeep') === true;
}

// --- Caméra : orientation du trajet, inclinaison, regard ------------------------------

const playing = () => el('controlBar')?.getAttribute('data-playback-state') === 'running';
const following = () => playing() && pkg.cameraMotionState().following;

// Un pas de l'orientation, mené par le déplacement de la vue à l'heure de la
// vidéo : image retentée ou pause, l'horloge n'avance pas et rien ne tourne.
function updateHeading({ center: [x, y], resolution }, width) {
    const { following: moving, clockMs } = pkg.cameraMotionState();
    const from = headingFrom;
    headingFrom = { x, y, clockMs };
    const dt = from ? (clockMs - from.clockMs) / 1000 : 0;
    if (!(dt > 0) || dt > 0.5) return;
    const { orientation, smoothness } = globeSettings();
    const dx = x - from.x;
    const span = width * resolution;
    const move = moving && orientation === 'follow'
        ? [(dx - Math.round(dx / WORLD_M) * WORLD_M) / span, (y - from.y) / span] : null;
    heading = stepHeading(heading, move, dt, smoothness);
    // Au repos, rien d'autre n'entretient le rendu pendant le retour au nord.
    if (!move && heading !== HEADING_REST && !pkg.isRecordingActive()) pkg.getMap().render();
}

// Pose réglée, sans le regard : elle dépend de la distance (`pitchAt`).
function basePose(center, resolution) {
    const lat = window.ol.proj.toLonLat(center)[1];
    const earth = WORLD_M / Math.PI / (resolution * Math.cos(lat * Math.PI / 180));
    const pose = { bearing: heading.bearing, pitch: pitchAt(globeSettings().pitch, earth, host.clientHeight) };
    if (!relief) return pose;
    // La caméra se redresse plutôt que d'entrer dans une montagne.
    const [u, v] = worldPart(center);
    const [lng] = window.ol.proj.toLonLat(center);
    const ground = (at) => relief.at(...worldPart(window.ol.proj.fromLonLat(at)));
    if (!Number.isFinite(relief.at(u, v))) return pose;
    pose.pitch = Math.min(pose.pitch, posePitchCeiling({ center: [lng, lat], zoom: zoomOf(resolution) - 1, bearing: pose.bearing, viewH: host.clientHeight }, ground));
    return pose;
}

// Geste sur le globe : zoomer suit l'inclinaison réglée à cette distance ;
// seul un pivot voulu à la main devient un regard.
// MapLibre garde à part la pose demandée, sans nos retouches, tout le geste.
function onCameraUpdate(next) {
    if (aligning || !active) return {};
    const at = window.ol.proj.fromLonLat([next.center.lng, next.center.lat]);
    const scale = WORLD_M / 256 / 2 ** (next.zoom + 1);
    const elevation = groundAt(at, scale);
    const pivot = next.pitch - (requestedPitch ?? globe.getPitch());
    requestedPitch = next.pitch;
    if (Math.abs(pivot) > 1e-6) return { elevation, pitch: Math.min(85, Math.max(0, globe.getPitch() + pivot)) };
    return { elevation, pitch: applyLookToPose(basePose(at, scale), look).pitch };
}

function setLook(next) {
    look = next;
    const shown = active && Boolean(look.bearing || look.pitch) && !pkg.isRecordingActive();
    for (const id of ['parcours3dLookNotice', 'parcours3dLookExportNotice']) el(id).hidden = !shown;
}

function realign() {
    if (pkg.isRecordingActive() || !(look.bearing || look.pitch)) return false;
    setLook({ bearing: 0, pitch: 0 });
    pkg.getMap().render();
    return true;
}

// Gestes, comme au Parcours : quand la lecture mène la caméra, glisser pivote le
// regard ; sinon la carte se déplace à la main. Rien pendant un enregistrement.
function syncGestures() {
    const wanted = preparing || pkg.isRecordingActive() ? 'none' : following() ? 'look' : 'map';
    if (wanted === gestures) return;
    gestures = wanted;
    for (const handler of ['dragPan', 'dragRotate', 'scrollZoom', 'doubleClickZoom', 'keyboard', 'boxZoom', 'touchZoomRotate']) {
        globe[handler][wanted === 'map' ? 'enable' : 'disable']();
    }
    setLook(look);
}

// Réglage changé : la pose au prochain rendu, l'ambiance tout de suite.
function applySettings() {
    if (!active) return;
    if (globe.getLayer('shade')) globe.setLayoutProperty('shade', 'visibility', globeSettings().hillshade ? 'visible' : 'none');
    globe.setSky(skyStyle());
    synced = null;
    paintSpace();
    pkg.getMap().render();
}

// --- Une vue pour deux cartes --------------------------------------------------------

const zoomOf = (resolution) => Math.log2(WORLD_M / 256 / resolution);

function updateProjector() {
    const canvas = globe.getCanvas();
    const projector = createProjector({
        data: globe.transform.getProjectionDataForCustomLayer(true),
        exact: globe.transform._verticalPerspectiveTransform?._globeViewProjMatrixNoCorrection,
        center: globe.getCenter(),
        width: canvas.clientWidth,
        height: canvas.clientHeight,
        relief,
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
    if (preparing) {
        // Lancé par un autre chemin (enregistrement, Espace) : la carte lui revient.
        if (!playing()) return;
        preparing.stop();
        endPreparation();
    }
    const { center, resolution } = frameState.viewState;
    updateHeading(frameState.viewState, frameState.size[0]);
    syncRelief(zoomOf(resolution) - 1);
    if (reliefStale) { readRelief(); updateProjector(); }
    const { bearing, pitch } = applyLookToPose(basePose(center, resolution), look);
    // Pendant un geste, l'altitude suit déjà (onCameraUpdate), et se réaligner
    // l'interromprait.
    const elevation = gesturing && synced ? synced[5] : groundAt(center, resolution);
    const pose = [center[0], center[1], resolution, bearing, pitch, elevation];
    if (!synced || pose.some((value, i) => Math.abs(value - synced[i]) > 1e-9 * Math.max(1, Math.abs(value)))) {
        synced = pose;
        aligning = true;
        try {
            const [lng, lat] = window.ol.proj.toLonLat(center);
            globe.jumpTo({ center: [lng, lat], zoom: zoomOf(resolution) - 1, bearing, pitch, elevation });
            globe.redraw();
            readRelief();
            updateProjector();
        } finally {
            aligning = false;
        }
        placePopup();
    }
    syncGestures();
}

// Geste sur le globe : la vue d'OpenLayers suit.
function onGlobeMove() {
    if (aligning) return;
    const { lng, lat } = globe.getCenter();
    const view = pkg.getMap().getView();
    view.setCenter(window.ol.proj.fromLonLat([lng, lat]));
    view.setResolution(WORLD_M / 256 / 2 ** (globe.getZoom() + 1));
    const base = basePose(view.getCenter(), view.getResolution());
    const expected = applyLookToPose(base, look);
    const turned = Math.abs(angleDelta(expected.bearing, globe.getBearing())) > 0.01
        || Math.abs(expected.pitch - globe.getPitch()) > 0.01;
    if (turned) setLook({ bearing: angleDelta(base.bearing, globe.getBearing()), pitch: globe.getPitch() - base.pitch });
    const pose = turned ? applyLookToPose(base, look) : expected;
    synced = [...view.getCenter(), view.getResolution(), pose.bearing, pose.pitch, globe.transform.elevation];
    updateProjector();
    moved = true;
}

function onGlobeRender() {
    if (aligning) return;
    if (!moved) {
        // Altitudes arrivées : tout s'y pose à la prochaine image.
        if (reliefStale) pkg.getMap().render();
        return;
    }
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
let shadeMissing = false;

function playbackRate(rawMs) {
    if (!globeSettings().hold_tiles) return 1;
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
        const shade = (globeSettings().hillshade ? tiles.uncoveredTiles(SHADE, { includeErrored: true }) : 0)
            + (reliefOn ? tiles.uncoveredTiles(RELIEF, { includeErrored: true }) : 0);
        const waited = performance.now() - started;
        if (!shade) shadeMissing = false;
        if (!missing && (!shade || shadeMissing || waited > SHADE_BUDGET_MS)) {
            // Panne constatée : les images suivantes ne l'attendent plus.
            shadeMissing = shade > 0;
            // Altitudes arrivées pendant l'attente : points et caméra s'y posent.
            if (reliefOn) { synced = null; pkg.getMap().renderSync(); pkg.getMap().renderSync(); }
            return;
        }
        if (missing && waited > (Number(window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS) || CAPTURE_BUDGET_MS)) {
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
    const shade = globeSettings().hillshade || reliefOn ? pkg.t('Relief : Terrain Tiles (Mapzen, AWS)') : '';
    return [...[def?.raster, ...(def?.overlays || [])].filter(Boolean).map((r) => r.attribution), shade]
        .filter((text, i, all) => text && all.indexOf(text) === i).join(' · ');
}

// Préparation de la carte avant un aperçu, comme au Parcours. Le globe seul
// rejoue le mouvement de caméra : la vue de la page ne bouge pas, et il s'y
// réaligne à la fin. Rien à faire sans suivi de caméra (la carte affichée suffit)
// ni sans tuiles ; faite une fois pour les mêmes poses, le même fond et la même
// taille. Résolue à false : ne pas lancer.
function beforePlay() {
    if (preparing) return null;
    const def = pkg.basemapFor3d();
    const { hillshade, terrain, orientation, smoothness, prepare } = globeSettings();
    if (def.vector && !def.overlays.length && !hillshade && !terrain) return null;
    const plan = pkg.planPreviewCamera();
    if (!plan) return null;
    const mode = PREPARE_MODES[prepare];
    const poses = previewPoses(plan, {
        widthPx: host.clientWidth, follow: orientation === 'follow', smoothness,
        fraction: mode.fraction, seconds: mode.seconds,
    }).map(({ t, center, resolution, bearing }) => ({
        t, center: window.ol.proj.toLonLat(center), zoom: zoomOf(resolution) - 1,
        ...applyLookToPose({ ...basePose(center, resolution), bearing }, look),
    }));
    const key = JSON.stringify([poses, basemapKey, hillshade, terrain, host.clientWidth, host.clientHeight]);
    return key === preparedKey ? null : prepareMap(poses, mode.idleMs, key);
}

async function prepareMap(poses, idleMs, key) {
    const startedAt = performance.now();
    pkg.hideMapPopup?.();
    const overlay = openPrepareWindow(host, pkg.t);
    preparing = overlay;
    pkg.getMap().getViewport().classList.add('is-globe-preparing');
    syncGestures();
    const { done, timeouts } = await overlay.visit(poses, {
        show: ({ center, zoom, bearing, pitch }) => {
            aligning = true;
            try { syncRelief(zoom); globe.jumpTo({ center, zoom, bearing, pitch }); } finally { aligning = false; }
        },
        whenIdle: (ms) => tiles.whenIdle(ms),
        idleMs,
        alive: () => active && preparing === overlay,
    });
    if (preparing === overlay) endPreparation();
    const skipped = overlay.stopped === 'skip';
    const aborted = overlay.stopped === 'abort';
    if (preparationMemorable({ timeouts, skipped, aborted })) preparedKey = key;
    preparation = {
        poses: poses.length, done, timeouts, skipped, aborted,
        coverT: poses[poses.length - 1].t, seconds: (performance.now() - startedAt) / 1000,
    };
    return active && !aborted;
}

// Rend la carte à la vue de la page, points compris.
function endPreparation() {
    preparing.close();
    preparing = null;
    synced = null;
    pkg.getMap().getViewport().classList.remove('is-globe-preparing');
    syncGestures();
    pkg.getMap().render();
}

const hooks = { beforePlay, playbackRate, captureReady, attributionText, forcesImageCapture: () => true, keepsCameraFollow: () => gestures === 'look' };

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
        container: inner, style, center: [lng, lat], zoom: zoomOf(resolution) - 1,
        maxPitch: 85, transformCameraUpdate: onCameraUpdate,
        // Altitude du point visé : la nôtre, lissée (groundAt).
        centerClampedToGround: false,
        // La lecture retrouve les tuiles préparées en mémoire (survol3d_map.js).
        maxTileCacheZoomLevels: 40,
        fadeDuration: 0, attributionControl: { compact: false },
        canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true },
    });
    globe.addControl(new libre.NavigationControl({ visualizePitch: true }), 'bottom-left');
    globe.on('error', (event) => console.debug('globe', event.error?.message || event));
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(pkg.t('la carte ne répond pas'))), STYLE_TIMEOUT_MS);
        globe.once('style.load', () => { clearTimeout(timer); resolve(); });
    });
    tiles = tileTools(globe, [...RASTERS, SHADE, RELIEF]);
    // La boussole rend la vue réglée, pas une vue à plat nord en haut.
    inner.querySelector('.maplibregl-ctrl-compass')?.addEventListener('click', (event) => {
        event.stopImmediatePropagation();
        realign();
    }, true);
    unbindLook = bindLookDrag(globe.getCanvas(), {
        enabled: () => gestures === 'look',
        onTurn: (bearing, pitch) => {
            setLook({ bearing: look.bearing + bearing, pitch: Math.max(-85, Math.min(85, look.pitch + pitch)) });
            pkg.getMap().render();
        },
        onRealign: realign,
    });
    basemapKey = JSON.stringify(def);
    paintSpace();

    // Vue sans les limites de la carte à plat (qui garde le monde plein cadre) :
    // le globe se voit en entier et se centre où l'on veut.
    flatView = olMap.getView();
    olMap.setView(new window.ol.View({ center, resolution, maxZoom: flatView.getMaxZoom(), multiWorld: true }));
    synced = null;
    heading = HEADING_REST;
    headingFrom = null;
    updateProjector();
    // Rendu immédiat : la pose du globe doit exister avant toute couche.
    mapKeys = [
        olMap.on('precompose', onPrecompose),
        olMap.on('click', ({ pixel }) => { popupAnchor = globeProjector()?.unproject(pixel) || null; }),
        olMap.on('change:size', () => { globe.resize(); paintSpace(); synced = null; }),
    ];
    restoreOl = setOlAside(olMap, keepLayer);
    olMap.getLayers().forEach((layer) => layer.changed());
    // Un geste interrompu par un alignement se termine aussi : OpenLayers ne
    // reconstruit plus ses points tant qu'il se croit manipulé.
    gesturing = false;
    globe.on('movestart', () => {
        if (aligning || gesturing) return;
        gesturing = true;
        olMap.getView().beginInteraction();
    });
    globe.on('moveend', () => {
        requestedPitch = null;
        if (!gesturing) return;
        gesturing = false;
        olMap.getView().endInteraction(0);
    });
    globe.on('move', onGlobeMove);
    globe.on('data', (event) => { if (event.sourceId === RELIEF && event.tile) { reliefStale = true; globe.triggerRepaint(); } });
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
    preparing?.stop();
    if (preparing) endPreparation();
    preparedKey = null;
    unbindLook?.();
    unbindLook = null;
    gestures = '';
    setLook({ bearing: 0, pitch: 0 });
    window.ol.Observable.unByKey(mapKeys);
    mapKeys = [];
    for (const restore of patched.values()) restore();
    patched.clear();
    setGlobeProjector(null);
    relief = null;
    reliefOn = false;
    reliefStale = false;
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
    showGlobeBlocks(active);
}

// Relevé pour les tests et le débogage. `points` : pixels des trouvailles
// affichées (null derrière la Terre), dans l'ordre de leur source.
export function getGlobeSnapshot() {
    if (!active) return { active, opening: Boolean(opening) };
    const view = pkg.getMap().getView();
    const behind = relief && lineOfSight();
    return {
        active,
        opening: false,
        basemap: JSON.parse(basemapKey).id,
        center: globe.getCenter().toArray(),
        zoom: globe.getZoom(),
        viewCenter: window.ol.proj.toLonLat(view.getCenter()),
        viewZoom: zoomOf(view.getResolution()),
        bearing: globe.getBearing(),
        pitch: globe.getPitch(),
        heading: heading.bearing,
        look: { ...look },
        gestures,
        preparing: Boolean(preparing),
        preparation,
        shade: globe.getLayoutProperty('shade', 'visibility') === 'visible',
        patched: patched.size,
        relief: relief && {
            strength: relief.strength, max: relief.max, elevation: globe.transform.elevation,
            layers: [...liftedPoints.values()].map(({ stats }) => stats || null),
        },
        points: (window.vectorSource?.getFeatures() || []).map((f) => {
            const at = f.getGeometry().getCoordinates();
            const masked = behind?.(...worldPart(at), globeProjector().heightAt(...at));
            return { code: f.get('gc_code'), pixel: masked ? null : globeProjector().project(...at) };
        }),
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
    bindGlobeSettings({ onChange: applySettings, isActive: () => active });
    for (const id of ['btnParcours3dRealign', 'btnParcours3dLookExportRealign']) {
        el(id).addEventListener('click', (event) => {
            if (event.detail > 0) event.currentTarget.blur();
            realign();
        });
    }
    const bar = el('controlBar');
    if (bar) new MutationObserver(syncSwitches).observe(bar, { attributes: true, attributeFilter: ['data-playback-state'] });
    syncSwitches();
    if (window.userSettings?.main_view_3d === true) void setView3d(true, { save: false });
}

if (window.mygcflowReady === true) initGlobe3d();
else window.addEventListener('mygcflow:ready', initGlobe3d, { once: true });
