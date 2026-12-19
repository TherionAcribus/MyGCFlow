// Prototype du survol 3D d'un parcours (docs/notes/survol-3d.md).
//
// Page autonome : MapLibre GL (static/vendor/maplibre), aucun module de
// l'application chargé hormis les modules purs de la reconstruction du
// Parcours. Trois questions à trancher :
//   1. le rendu justifie-t-il un second moteur de carte ?
//   2. s'enregistre-t-il en vidéo (temps réel et image par image) ?
//   3. performances et volume de tuiles sont-ils acceptables ?
// Relevé pour les tests : window.proto3d.snapshot() ; signal
// window.proto3dReady.

import { reconstructWithEvidence } from './parcours_tracks.mjs';
import { straightViaPaths } from './parcours_routing.mjs';
import { plannedEffects } from './parcours_planned.mjs';
import {
    buildCameraTrack, buildRoute, buildSchedule, createFollowCamera, formatClock, frameStats,
    keyPoses, lightingAt, lineProgressAtKm, motionStats, pitchCeiling, pointAtKm, routeSource, setRouteElevations, stateAt,
    terrainProbe,
} from './proto3d_path.mjs';

const maplibregl = window.maplibregl;
const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);

const EOX_ATTR_2016 = '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> by EOX IT Services GmbH (données Copernicus Sentinel modifiées 2016 et 2017)';
const EOX_ATTR = '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> by EOX IT Services GmbH (données Copernicus Sentinel modifiées 2020)';
const STADIA_ATTR = '© <a href="https://stadiamaps.com/" target="_blank" rel="noopener">Stadia Maps</a> © <a href="https://openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const IGN_ATTR = '© <a href="https://www.ign.fr/" target="_blank" rel="noopener">IGN</a> – Géoplateforme';
// Tuiles IGN relayées par le serveur (blueprints/proto3d.py) : la
// Géoplateforme n'envoie aucun en-tête de cache, le navigateur les
// retéléchargeait à chaque passage — le préchargement ne servait à rien.
const ign = (layer) => `/proto/tiles/ign/${layer}/{z}/{x}/{y}`;

const BASEMAPS = {
    stadiaOutdoors: { label: 'Stadia Outdoors (monde)', url: 'https://tiles.stadiamaps.com/tiles/outdoors/{z}/{x}/{y}@2x.png', tileSize: 256, maxzoom: 20, attribution: STADIA_ATTR },
    stamenTerrain: { label: 'Stamen Terrain (monde)', url: 'https://tiles.stadiamaps.com/tiles/stamen_terrain/{z}/{x}/{y}@2x.png', tileSize: 256, maxzoom: 18, attribution: STADIA_ATTR },
    eoxSatellite: { label: 'Satellite Sentinel-2 2020 (monde, 10 m, non commercial)', url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg', tileSize: 256, maxzoom: 15, attribution: EOX_ATTR },
    // Millésime 2016 : CC BY 4.0, usage commercial permis (les suivants sont
    // CC BY-NC-SA 4.0).
    eoxSatellite2016: { label: 'Satellite Sentinel-2 2016 (monde, 10 m, CC BY)', url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg', tileSize: 256, maxzoom: 15, attribution: EOX_ATTR_2016 },
    ignOrtho: { label: 'IGN photos aériennes (France)', url: ign('ortho'), tileSize: 256, maxzoom: 19, attribution: IGN_ATTR },
    ignPlan: { label: 'Plan IGN (France)', url: ign('plan'), tileSize: 256, maxzoom: 19, attribution: IGN_ATTR },
    osm: { label: 'OpenStreetMap (usage modéré !)', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', tileSize: 256, maxzoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' },
};

const TERRAIN_TILES = '/proto/terrain/{z}/{x}/{y}.png';
const RASTER_SOURCES = new Set(['basemap', 'dem', 'demShade']);
const ACCENT = '#0072c6';
const EMPTY_LINE = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } };
const WORLD = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]] } };

const state = {
    parcoursList: [],
    parcoursId: null,
    inputs: null,
    ordered: null,
    legPaths: new Map(),
    trackLegs: 0,
    dayIndex: null,
    route: null,
    schedule: null,
    camera: null,
    overview: null,
    t: 0,
    playing: false,
    lastNow: null,
    holdFor: 0,
    rate: 1,
    preparing: false,
    preparedKey: null,
    preparation: null,
    reachedShown: -1,
    progressShown: -1,
    lastLightAt: -Infinity,
    current: null,
    capture: { phase: 'idle' },
};

const metrics = {
    deltas: [],
    playedFrames: 0,
    incompleteFrames: 0,
    blankFrames: 0,
    blankMovingFrames: 0,
    heldSeconds: 0,
    // Poses réellement affichées pendant la lecture (motionStats).
    poses: [],
    // Hauteur de la caméra au-dessus du sol rendu (m), image par image.
    clearance: [],
    renders: 0,
    renderStartedAt: performance.now(),
    tilesBySource: {},
    geojsonTiles: {},
    requestsByHost: {},
    errorsBySource: {},
    errors: [],
};

// --- Carte --------------------------------------------------------------

function baseStyle(basemapId) {
    const def = BASEMAPS[basemapId] || BASEMAPS.stadiaOutdoors;
    return {
        version: 8,
        sources: {
            basemap: { type: 'raster', tiles: [def.url], tileSize: def.tileSize, maxzoom: def.maxzoom, attribution: def.attribution },
            // Deux sources sur les mêmes tuiles : MapLibre recommande de ne pas
            // partager la source du relief et celle de l'ombrage.
            dem: { type: 'raster-dem', tiles: [TERRAIN_TILES], tileSize: 256, maxzoom: 15, encoding: 'terrarium', attribution: 'Relief : Terrain Tiles (AWS Open Data, Mapzen)' },
            demShade: { type: 'raster-dem', tiles: [TERRAIN_TILES], tileSize: 256, maxzoom: 15, encoding: 'terrarium' },
            tint: { type: 'geojson', data: WORLD },
            route: { type: 'geojson', data: EMPTY_LINE, lineMetrics: true },
            stops: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
            head: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        },
        layers: [
            // Fond neutre : une tuile pas encore arrivée laisse voir un gris
            // clair plutôt que le noir du canevas.
            { id: 'background', type: 'background', paint: { 'background-color': '#e4e2dc' } },
            { id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-fade-duration': 150 } },
            { id: 'hillshade', type: 'hillshade', source: 'demShade', layout: { visibility: 'none' }, paint: { 'hillshade-exaggeration': 0.4, 'hillshade-shadow-color': '#2b3440' } },
            { id: 'tint', type: 'fill', source: 'tint', paint: { 'fill-color': '#0c143a', 'fill-opacity': 0 } },
            { id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-opacity': 0.55, 'line-width': 5 } },
            { id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#5b6573', 'line-opacity': 0.65, 'line-width': 2.5, 'line-dasharray': [1.5, 1.5] } },
            // Trait parcouru : la ligne entière, coupée par un dégradé à la
            // progression de la tête (lineProgressAtKm) — rien n'est renvoyé
            // au worker de MapLibre à chaque image.
            { id: 'done-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 8, 'line-gradient': progressGradient('#ffffff', 0) } },
            { id: 'done', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 4.5, 'line-gradient': progressGradient(ACCENT, 0) } },
            {
                id: 'stops', type: 'circle', source: 'stops',
                paint: {
                    'circle-radius': ['case', ['==', ['get', 'n'], null], 4, 9],
                    'circle-color': ['case', ['boolean', ['feature-state', 'reached'], false], '#f59f00', '#ffffff'],
                    'circle-stroke-color': '#1f2937',
                    'circle-stroke-width': 1.5,
                    'circle-pitch-alignment': 'viewport',
                },
            },
            { id: 'stop-numbers', type: 'symbol', source: 'stops', filter: ['!=', ['get', 'n'], null], layout: { 'icon-image': ['concat', 'n-', ['to-string', ['get', 'n']]], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport' } },
            { id: 'head', type: 'circle', source: 'head', paint: { 'circle-radius': 9, 'circle-color': '#e03131', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3, 'circle-pitch-alignment': 'viewport' } },
        ],
        terrain: { source: 'dem', exaggeration: Number($('protoExag').value) },
        sky: skySpec(null),
    };
}

function progressGradient(color, progress) {
    return ['step', ['line-progress'], color, Math.max(progress, 1e-9), 'rgba(0, 0, 0, 0)'];
}

function skySpec(light) {
    return {
        'sky-color': light?.sky || '#64a0e6',
        'horizon-color': light?.horizon || '#d2e4f5',
        'fog-color': light?.horizon || '#d2e4f5',
        'sky-horizon-blend': 0.6,
        'horizon-fog-blend': 0.6,
        'fog-ground-blend': 0.25,
        'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0],
    };
}

const basemapId = BASEMAPS[params.get('basemap')] ? params.get('basemap') : 'stadiaOutdoors';
const map = new maplibregl.Map({
    container: 'protoMap',
    style: baseStyle(basemapId),
    center: [6.13, 45.9],
    zoom: 9,
    pitch: 45,
    maxPitch: 85,
    // Fondu des symboles (300 ms par défaut) : `idle` attend sa fin, chaque
    // image de la capture image par image le payait. Les pastilles ignorent
    // le placement, le fondu ne sert à rien ici.
    fadeDuration: 0,
    // L'altitude du point visé est fournie à chaque pose (altitudes de la
    // route, elevationAtKm) : sans cela, MapLibre la recalcule depuis les
    // tuiles chargées — et la fige à 0 après une animation de caméra
    // interrompue (`_elevationFreeze` jamais levé) : la tête filait en haut
    // de l'écran.
    centerClampedToGround: false,
    // Tuiles gardées en mémoire graphique hors écran, en « écrans de tuiles »
    // (MapLibre : 5 par défaut, ~150 tuiles pour 1270 × 900). À 40, la
    // lecture retrouve les tuiles préparées sans les relire du disque :
    // zones vides de 27 % à 11 % (Stadia), de 7 % à 4 % (Sentinel-2) ; 120
    // n'apporte rien de plus. Coût : jusqu'à ~1 200 textures (≈ 1 Go pour
    // les tuiles Stadia @2x). ?cache=N pour essayer une autre valeur.
    maxTileCacheZoomLevels: Number(params.get('cache')) > 0 ? Number(params.get('cache')) : 40,
    attributionControl: { compact: true },
    // ?pdb=1 : tampon conservé (lecture du canevas hors de l'image en cours),
    // pour comparer le coût — la capture se fait sinon dans l'événement
    // `render`, encore dans l'image dessinée.
    canvasContextAttributes: { antialias: true, preserveDrawingBuffer: params.get('pdb') === '1' },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
window.proto3dMap = map;

map.on('render', () => { metrics.renders += 1; });
map.on('data', (event) => {
    if (event.dataType === 'source' && event.tile && event.sourceId) {
        // Sources GeoJSON : chaque setData retaille les tuiles dans le worker —
        // compté à part, ce n'est pas du réseau.
        const bucket = RASTER_SOURCES.has(event.sourceId) ? metrics.tilesBySource : metrics.geojsonTiles;
        bucket[event.sourceId] = (bucket[event.sourceId] || 0) + 1;
    }
});
map.on('error', (event) => {
    const source = event.sourceId || 'autre';
    metrics.errorsBySource[source] = (metrics.errorsBySource[source] || 0) + 1;
    if (metrics.errors.length < 20) metrics.errors.push(`${source}: ${event.error?.message || event.error || '?'}`);
});

// Requêtes réseau par hôte (tuiles des fonds et du relief).
try {
    performance.setResourceTimingBufferSize(100000);
    new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
            let host;
            try { host = new URL(entry.name).host; } catch { continue; }
            if (entry.name.includes('/proto/terrain/')) host = 'relief (app)';
            else if (host === location.host) continue;
            metrics.requestsByHost[host] = (metrics.requestsByHost[host] || 0) + 1;
        }
    }).observe({ type: 'resource', buffered: true });
} catch { /* relevé facultatif */ }

function setBasemap(id) {
    const def = BASEMAPS[id];
    if (!def) return;
    map.removeLayer('basemap');
    map.removeSource('basemap');
    map.addSource('basemap', { type: 'raster', tiles: [def.url], tileSize: def.tileSize, maxzoom: def.maxzoom, attribution: def.attribution });
    map.addLayer({ id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-fade-duration': 150 } }, 'hillshade');
    state.lastLightAt = -Infinity;
    applyState(0);
}

function applyTerrain() {
    if ($('protoTerrain').checked) map.setTerrain({ source: 'dem', exaggeration: Number($('protoExag').value) });
    else map.setTerrain(null);
    // L'altitude visée suit le relief rendu.
    if (state.route) {
        computeOverview();
        rebuildCamera();
    }
}

function exaggeration() {
    return $('protoTerrain').checked ? Number($('protoExag').value) : 0;
}

// Altitudes des points de la route, par l'API du profil d'altitude (mêmes
// tuiles Terrarium, zoom 12) : déterministes, indépendantes des tuiles
// chargées par la carte.
// Altitudes du sol (m) de points [lon, lat], par lots (même API et même
// cache disque que les profils d'altitude).
async function fetchElevations(points) {
    const values = [];
    const CHUNK = 20000;
    for (let i = 0; i < points.length; i += CHUNK) {
        const response = await fetch('/api/parcours/elevation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ points: points.slice(i, i + CHUNK) }),
        });
        const body = await response.json();
        if (!response.ok || !Array.isArray(body.elevations)) throw new Error(body.message || response.status);
        values.push(...body.elevations);
    }
    return values;
}

async function loadRouteElevations(route) {
    try {
        const values = await fetchElevations(route.points);
        setRouteElevations(route, values);
        return values.filter((v) => Number.isFinite(v)).length;
    } catch (error) {
        metrics.errors.push(`altitudes : ${error.message}`);
        setRouteElevations(route, []);
        return 0;
    }
}

// Pastilles numérotées : images générées (aucune police à charger — une
// couche texte demanderait un serveur de glyphes).
function ensureNumberImages(route) {
    const ratio = 2;
    for (const stop of route.stops) {
        if (stop.n === null || map.hasImage(`n-${stop.n}`)) continue;
        const size = 22 * ratio;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const label = String(stop.n);
        ctx.font = `700 ${(label.length > 2 ? 8 : 10) * ratio}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#1f2937';
        ctx.fillText(label, size / 2, size / 2 + ratio * 0.5);
        map.addImage(`n-${stop.n}`, ctx.getImageData(0, 0, size, size), { pixelRatio: ratio });
    }
}

// --- Parcours -------------------------------------------------------------

async function fetchJson(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} → ${response.status}`);
    return response.json();
}

async function loadParcoursList() {
    const body = await fetchJson('/api/parcours');
    state.parcoursList = body.parcours || [];
    const select = $('protoParcours');
    select.replaceChildren(...state.parcoursList.map((p) => new Option(`${p.name} (${p.date_start}${p.date_end && p.date_end !== p.date_start ? ` → ${p.date_end}` : ''})`, p.id)));
    const wanted = Number(params.get('parcours'));
    const initial = state.parcoursList.find((p) => p.id === wanted) || state.parcoursList[0];
    if (initial) {
        select.value = initial.id;
        await openParcours(initial.id);
    } else {
        $('protoRouteInfo').textContent = 'Aucun parcours : en créer un sur la page Parcours.';
    }
}

async function openParcours(id) {
    pause();
    state.parcoursId = id;
    state.inputs = await fetchJson(`/api/parcours/${id}/inputs`);
    const result = reconstructWithEvidence(state.inputs, null, {});
    const overrides = new Map((state.inputs.overrides || []).map((o) => [o.key, o]));
    const trackPaths = result.legPaths;
    const planned = plannedEffects(result.ordered, state.inputs.planned, overrides, { skip: new Set(trackPaths.keys()) });
    // Itinéraires calculés non repris (la requête peut partir chez le
    // fournisseur) : lignes droites et points de passage à la place.
    const via = straightViaPaths(result.ordered, overrides, { skip: new Set([...trackPaths.keys(), ...planned.paths.keys()]), routing: false });
    state.ordered = result.ordered;
    state.legPaths = new Map([...via, ...planned.paths, ...trackPaths]);
    state.trackLegs = trackPaths.size;
    const daySelect = $('protoDay');
    const days = state.ordered.days || [];
    daySelect.replaceChildren(new Option('Toutes', ''), ...days.map((d, i) => new Option(`Jour ${i + 1} (${d.date}) — ${d.stops.length} étapes`, i)));
    const wantedDay = params.get('day');
    state.dayIndex = wantedDay !== null && days[Number(wantedDay)] ? Number(wantedDay) : null;
    daySelect.value = state.dayIndex === null ? '' : String(state.dayIndex);
    await rebuildRoute();
}

async function rebuildRoute() {
    pause();
    const route = buildRoute(state.ordered, state.legPaths, { dayIndex: state.dayIndex });
    $('protoRouteInfo').textContent = 'Altitudes de la route…';
    const known = await loadRouteElevations(route);
    state.route = route;
    rebuildSchedule();
    await state.terrainPending;
    ensureNumberImages(route);
    map.getSource('route').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route.points.length >= 2 ? route.points : [] } });
    map.getSource('stops').setData({
        type: 'FeatureCollection',
        features: route.stops.map((stop, index) => ({ type: 'Feature', id: index, properties: { n: stop.n, name: stop.name }, geometry: { type: 'Point', coordinates: [stop.lon, stop.lat] } })),
    });
    $('protoRouteInfo').textContent = `${route.stops.filter((s) => s.n !== null).length} étapes, ${route.totalKm.toFixed(1)} km, `
        + `${route.points.length} points, ${state.trackLegs} trajets sur trace GPS, `
        + `${known} altitudes connues.`;
    computeOverview();
    state.t = 0;
    state.reachedShown = Infinity;
    state.progressShown = -1;
    applyState(0);
    if (!params.has('noFit')) showOverview();
}

function rebuildSchedule() {
    state.schedule = buildSchedule(state.route, { durationS: Number($('protoDuration').value) });
    rebuildCamera();
}

// Trajectoire de la caméra recalculée (réglage, relief, taille de la vue) ;
// la pose ne dépend que de l'instant, la lecture continue sans à-coup de
// lissage. Le plafond d'inclinaison imposé par le relief suit, en tâche de
// fond (`state.terrainPending`, attendu avant lecture, préparation et
// capture).
function rebuildCamera() {
    if (!state.route || !state.schedule) return;
    state.camera = createFollowCamera(routeSource(state.route, state.schedule), fullCameraOptions());
    if (!state.playing) seek(state.t);
    state.terrainPending = refreshTerrainCeiling();
}

// Réglages dont dépend le plafond d'inclinaison (tout sauf l'inclinaison).
function terrainKey() {
    const { pitch, ...rest } = cameraOptions();
    return JSON.stringify({ ...rest, p: state.parcoursId, d: state.dayIndex, dur: state.schedule?.duration, n: state.route?.points.length });
}

function fullCameraOptions() {
    const opts = cameraOptions();
    if (state.terrainCeiling?.key === terrainKey() && state.terrainCeiling.values) opts.pitchCeiling = state.terrainCeiling.values;
    return opts;
}

// La caméra se tient derrière le point visé : en montagne, ce point peut
// tomber dans le relief. On lit l'altitude du sol derrière chaque pose et on
// redresse la caméra là où il le faut (pitchCeiling).
async function refreshTerrainCeiling() {
    const key = terrainKey();
    if (state.terrainCeiling?.key === key) return;
    const token = (state.terrainToken || 0) + 1;
    state.terrainToken = token;
    let values = null;
    if (exaggeration() > 0 && params.get('terrainCam') !== '0') {
        try {
            const track = buildCameraTrack(routeSource(state.route, state.schedule), cameraOptions());
            const probe = terrainProbe(track, { viewH: cameraOptions().viewH });
            const elevations = await fetchElevations(probe.points);
            values = pitchCeiling(track, probe, elevations);
        } catch (error) {
            metrics.errors.push(`relief derrière la caméra : ${error.message}`);
        }
    }
    if (token !== state.terrainToken) return;
    const pitch = cameraOptions().pitch;
    state.terrainCeiling = {
        key, values,
        // Part de la lecture où la caméra est redressée, et de combien au plus.
        lowered: values ? values.filter((v) => v < pitch - 0.5).length / values.length : 0,
        minPitch: values ? Math.min(pitch, ...values) : pitch,
    };
    state.camera = createFollowCamera(routeSource(state.route, state.schedule), fullCameraOptions());
    if (!state.playing) seek(state.t);
}

function cameraOptions() {
    return {
        pitch: Number($('protoPitch').value), zoom: Number($('protoZoom').value), autoZoom: $('protoAutoZoom').checked,
        orientation: $('protoOrientation').value, exaggeration: exaggeration(),
        // Le zoom automatique vise un glissement en largeurs de vue ; la
        // hauteur fixe la distance de la caméra (plafond imposé par le relief).
        viewPx: Math.round(map.getCanvas().clientWidth || 1200),
        viewH: Math.round(map.getCanvas().clientHeight || 800),
    };
}

function computeOverview() {
    const pts = state.route.points;
    if (!pts.length) { state.overview = null; return; }
    const bounds = new maplibregl.LngLatBounds(pts[0], pts[0]);
    for (const p of pts) bounds.extend(p);
    const cam = map.cameraForBounds(bounds, { padding: 70, bearing: 0 });
    const center = cam?.center ? maplibregl.LngLat.convert(cam.center) : bounds.getCenter();
    const sorted = [...(state.route.elev || [0])].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] || 0;
    state.overview = { center: [center.lng, center.lat], zoom: Math.min(16, (cam?.zoom ?? 12) - 0.4), pitch: 40, bearing: 0, elevation: median * exaggeration() };
}

function showOverview() {
    if (!state.overview) return;
    map.easeTo({ ...state.overview, duration: 800 });
}

// --- Lecture --------------------------------------------------------------

// Pose de la caméra et état de la carte à l'instant t. `dt` : pas de temps
// du lissage (0 = saut, la caméra se recale d'un coup).
function applyState(dt, { moveCamera = true } = {}) {
    const route = state.route;
    if (!route || !state.schedule) return null;
    const s = stateAt(route, state.schedule, state.t);
    state.current = s;
    if (moveCamera) map.jumpTo(state.camera.pose(s, dt, state.overview));
    const showTrail = s.phase !== 'intro';
    const progress = showTrail ? lineProgressAtKm(route, s.km) : 0;
    if (progress !== state.progressShown) {
        state.progressShown = progress;
        map.setPaintProperty('done-casing', 'line-gradient', progressGradient('#ffffff', progress));
        map.setPaintProperty('done', 'line-gradient', progressGradient(ACCENT, progress));
    }
    const head = showTrail ? pointAtKm(route, s.km) : null;
    state.head = head;
    map.getSource('head').setData({ type: 'FeatureCollection', features: head ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: head } }] : [] });
    syncReached(s.reached);
    syncLighting(s);
    syncHud(s);
    $('protoTimeline').value = String(Math.round((state.t / state.schedule.duration) * 1000));
    return s;
}

function syncReached(reached) {
    if (reached < state.reachedShown) {
        map.removeFeatureState({ source: 'stops' });
        state.reachedShown = -1;
    }
    for (let i = state.reachedShown + 1; i <= reached; i++) map.setFeatureState({ source: 'stops', id: i }, { reached: true });
    state.reachedShown = Math.max(state.reachedShown, reached);
}

function syncLighting(s) {
    // Au plus quatre fois par seconde de lecture : la teinte change lentement.
    if (Math.abs(state.t - state.lastLightAt) < 0.25 && state.t !== 0) return;
    state.lastLightAt = state.t;
    const light = $('protoLighting').checked ? lightingAt(s.clockMin) : null;
    map.setPaintProperty('tint', 'fill-color', light?.tint || '#0c143a');
    map.setPaintProperty('tint', 'fill-opacity', light?.tintOpacity || 0);
    map.setPaintProperty('basemap', 'raster-brightness-max', light?.brightness ?? 1);
    if ($('protoSky').checked) map.setSky(skySpec(light));
}

function hudText(s) {
    const route = state.route;
    const stop = s && s.reached >= 0 ? route.stops[s.reached] : null;
    return {
        clock: formatClock(s?.clockMin),
        stop: stop ? `${stop.n !== null ? `${stop.n}. ` : ''}${stop.name}${stop.code ? ` · ${stop.code}` : ''}` : (state.parcoursList.find((p) => p.id === state.parcoursId)?.name || ''),
        day: stop ? stop.date : '',
    };
}

function syncHud(s) {
    const text = hudText(s);
    const hud = $('protoHud');
    hud.querySelector('.clock').textContent = text.clock;
    hud.querySelector('.stop').textContent = text.stop;
    hud.querySelector('.day').textContent = text.day;
}

// Tuiles du fond et du relief toutes arrivées pour la vue dessinée ? Les
// sources GeoJSON sont exclues : la tête, renvoyée à chaque image, est
// presque toujours « en cours » dans le worker. Critère strict : en
// mouvement, une tuile du bord est presque toujours en route.
function rasterTilesLoaded() {
    const managers = map.style?.tileManagers || {};
    return [...RASTER_SOURCES].every((id) => !managers[id] || managers[id].areTilesLoaded());
}

// Tuiles du fond VRAIMENT vides à l'écran : sans données et sans tuile
// dessinée qui les couvre (un parent plus flou, ou un enfant retenu, que
// MapLibre affiche en attendant). C'est la « carte vide » sous la tête.
function uncoveredTiles(sourceId = 'basemap') {
    const manager = map.style?.tileManagers?.[sourceId];
    if (!manager) return 0;
    const drawn = manager.getRenderableIds().map((id) => manager.getTileByID(id)).filter((tile) => tile?.hasData());
    let uncovered = 0;
    for (const id of manager.getIds()) {
        const tile = manager.getTileByID(id);
        if (!tile || tile.hasData() || tile.state === 'errored') continue;
        const covered = drawn.some((other) => tile.tileID.isChildOf(other.tileID) || other.tileID.isChildOf(tile.tileID));
        if (!covered) uncovered += 1;
    }
    return uncovered;
}

// Hauteur de la caméra au-dessus du sol rendu sous elle (m) : négative =
// caméra dans le relief (texture étirée à l'écran).
function cameraClearance() {
    if (!map.getTerrain()) return null;
    // MapLibre 5 : position de la caméra par le transform (pas de
    // getFreeCameraOptions).
    const transform = map.transform;
    const ground = map.queryTerrainElevation(transform.getCameraLngLat());
    return ground === null || ground === undefined ? null : transform.getCameraAltitude() - ground;
}

// Retenue maximale de l'horloge pour une même attente : au-delà, la lecture
// repart quoi qu'il arrive (tuile qui n'arrive jamais).
const MAX_HOLD_S = 3;
// Constante de temps du freinage et de la reprise (s).
const RATE_TAU_S = 0.18;

function tick(now) {
    if (!state.playing) return;
    let dt = state.lastNow === null ? 0 : (now - state.lastNow) / 1000;
    if (state.lastNow !== null) metrics.deltas.push(now - state.lastNow);
    state.lastNow = now;
    // État de l'image qui vient d'être affichée.
    const blank = uncoveredTiles() > 0;
    metrics.playedFrames += 1;
    if (!rasterTilesLoaded()) metrics.incompleteFrames += 1;
    if (blank) metrics.blankFrames += 1;
    // Une zone de la vue est vide : l'horloge ralentit jusqu'à l'arrêt, puis
    // repart en douceur quand la carte est complète — plutôt qu'une tête qui
    // avance sur du vide, et sans le coup de frein d'un gel net.
    const wait = blank && $('protoHoldTiles').checked && state.holdFor < MAX_HOLD_S;
    state.holdFor = blank ? state.holdFor + dt : 0;
    const k = dt > 0 ? 1 - Math.exp(-dt / RATE_TAU_S) : 0;
    state.rate += ((wait ? 0 : 1) - state.rate) * k;
    if (state.rate > 0.995) state.rate = 1;
    metrics.heldSeconds += dt * (1 - state.rate);
    // Ce que voit le spectateur : une zone vide alors que la tête avance
    // encore nettement.
    if (blank && dt > 0 && state.rate > 0.25) metrics.blankMovingFrames += 1;
    dt *= state.rate;
    state.t = Math.min(state.schedule.duration, state.t + dt);
    const s = applyState(dt);
    const frameDt = state.lastFrameNow === undefined || state.lastFrameNow === null ? 0 : (now - state.lastFrameNow) / 1000;
    state.lastFrameNow = now;
    if (s && s.phase !== 'intro') metrics.clearance.push(cameraClearance());
    if (s && s.phase !== 'intro') metrics.poses.push({ dt: frameDt, center: map.getCenter().toArray(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), head: state.head });
    if (s?.done) {
        pause();
        state.onEnd?.();
        return;
    }
    requestAnimationFrame(tick);
}

async function play({ prepareFirst = true } = {}) {
    if (!state.route || state.playing || state.preparing) return;
    if (state.t >= state.schedule.duration) seek(0);
    await state.terrainPending;
    if (prepareFirst && $('protoPrepareAuto').checked) {
        const resumeAt = state.t;
        await prepare();
        seek(resumeAt);
    }
    state.playing = true;
    state.holdFor = 0;
    state.rate = 1;
    state.lastNow = null;
    state.lastFrameNow = null;
    $('protoPlay').textContent = 'Pause';
    requestAnimationFrame(tick);
}

function pause() {
    state.playing = false;
    $('protoPlay').textContent = 'Lire';
}

// Saut : la trajectoire de la caméra est calculée d'avance, la pose à
// l'instant voulu est directe.
function seek(t) {
    state.t = Math.max(0, Math.min(state.schedule.duration, t));
    applyState(0);
}

// --- Capture --------------------------------------------------------------

function captureSize() {
    const [w, h] = $('protoResolution').value.split('x').map(Number);
    return { w, h };
}

// Taille de capture : la carte prend le rapport de la sortie, et son
// rapport de pixels est poussé pour que le canevas ait la taille exacte de
// la vidéo (même principe que beginHighResCapture de l'application).
function beginCaptureLayout({ w, h }) {
    const wrap = $('protoMapWrap');
    // Largeur d'affichage qui tombe juste : hauteur entière au même rapport,
    // et rapport de pixels qui redonne exactement la taille de sortie.
    let cssW = Math.min(wrap.clientWidth, w);
    while (cssW > 64 && ((cssW * h) % w !== 0 || Math.floor(cssW * (w / cssW)) !== w)) cssW -= 1;
    const cssH = (cssW * h) / w;
    const el = $('protoMap');
    wrap.classList.add('capturing');
    el.style.width = `${cssW}px`;
    el.style.height = `${cssH}px`;
    const previousRatio = map.getPixelRatio();
    map.setPixelRatio(w / cssW);
    map.resize();
    computeOverview();
    return () => {
        wrap.classList.remove('capturing');
        el.style.width = '';
        el.style.height = '';
        map.setPixelRatio(previousRatio);
        map.resize();
        computeOverview();
    };
}

function drawComposite(ctx, w, h) {
    ctx.drawImage(map.getCanvas(), 0, 0, w, h);
    // Habillage minimal, à la place des cartouches de l'application.
    const text = hudText(state.current);
    const scale = h / 720;
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,.7)';
    ctx.shadowBlur = 4 * scale;
    ctx.font = `700 ${30 * scale}px system-ui, sans-serif`;
    ctx.fillText(text.clock, 24 * scale, 48 * scale);
    ctx.font = `600 ${20 * scale}px system-ui, sans-serif`;
    ctx.fillText(text.stop, 24 * scale, 78 * scale);
    ctx.restore();
}

function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function setCaptureStatus(text) {
    $('protoCaptureStatus').textContent = text;
}

function pickMime() {
    for (const type of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
        if (window.MediaRecorder?.isTypeSupported(type)) return type;
    }
    return '';
}

// Essai 1 : temps réel. Le canevas de la carte est recopié dans un canevas
// de sortie à chaque image dessinée (événement `render`), enregistré par
// MediaRecorder — le principe du pipeline « mediarecorder » de l'application.
async function recordRealtime({ maxSeconds = null, save = true } = {}) {
    if (state.capture.phase === 'running' || !state.route) return null;
    const size = captureSize();
    const restore = beginCaptureLayout(size);
    // Nouvelle taille de vue : la caméra et son plafond sont recalculés.
    await state.terrainPending;
    const out = document.createElement('canvas');
    out.width = size.w;
    out.height = size.h;
    const ctx = out.getContext('2d');
    let drawn = 0;
    const onRender = () => { drawComposite(ctx, size.w, size.h); drawn += 1; };
    const mimeType = pickMime();
    const stream = out.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 16_000_000 });
    const chunks = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
    state.capture = { phase: 'running', kind: 'realtime', size, mimeType };
    // Préparation à la taille de capture (autres tuiles qu'à l'écran),
    // avant le départ de l'enregistreur.
    if ($('protoPrepareAuto').checked) {
        setCaptureStatus('Préparation de la carte…');
        await prepare();
    }
    resetPlayCounters();
    const startedAt = performance.now();
    seek(0);
    map.on('render', onRender);
    recorder.start(1000);
    setCaptureStatus('Enregistrement en temps réel…');
    await new Promise((resolve) => {
        state.onEnd = resolve;
        play({ prepareFirst: false });
        if (maxSeconds) setTimeout(() => { pause(); resolve(); }, maxSeconds * 1000);
    });
    state.onEnd = null;
    recorder.stop();
    await stopped;
    map.off('render', onRender);
    const seconds = (performance.now() - startedAt) / 1000;
    const canvas = { width: map.getCanvas().width, height: map.getCanvas().height };
    restore();
    const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
    const stats = frameStats(metrics.deltas);
    state.capture = {
        phase: 'done', kind: 'realtime', size, mimeType, seconds, drawn,
        drawnPerSecond: drawn / seconds, bytes: blob.size, frames: stats, canvas,
        incompleteFrames: metrics.incompleteFrames, blankFrames: metrics.blankFrames, playedFrames: metrics.playedFrames, heldSeconds: metrics.heldSeconds,
    };
    setCaptureStatus(`Temps réel : ${seconds.toFixed(1)} s, ${(drawn / seconds).toFixed(1)} images/s copiées, `
        + `${(blob.size / 1e6).toFixed(1)} Mo (${mimeType || 'webm'}).`);
    if (save) download(blob, `survol3d-temps-reel-${size.w}x${size.h}.webm`);
    return state.capture;
}

// --- Préparation de la carte ---------------------------------------------------

function resetPlayCounters() {
    metrics.deltas = [];
    metrics.playedFrames = 0;
    metrics.incompleteFrames = 0;
    metrics.blankFrames = 0;
    metrics.blankMovingFrames = 0;
    metrics.heldSeconds = 0;
    metrics.poses = [];
    metrics.clearance = [];
}

// Tout ce qui change les tuiles demandées par la lecture : une préparation
// faite pour un autre réglage ne vaut plus.
function prepareKey() {
    const canvas = map.getCanvas();
    return JSON.stringify({
        p: state.parcoursId, d: state.dayIndex, dur: state.schedule?.duration, cam: cameraOptions(),
        relief: state.terrainCeiling?.key === terrainKey(),
        base: $('protoBasemap').value, terrain: exaggeration(), w: canvas.width, h: canvas.height,
        shade: $('protoHillshade').checked,
    });
}

function tileLoads() {
    return [...RASTER_SOURCES].reduce((n, id) => n + (metrics.tilesBySource[id] || 0), 0);
}

// Rejoue la caméra à vide, pose par pose (keyPoses), en attendant à chaque
// fois que la carte soit au repos : la lecture retrouve ensuite ses tuiles
// dans le cache du navigateur (Stadia 6 h, EOX 7 jours, relief et IGN
// relayés par l'app : immuables). OSM (no-cache) reste revalidé à chaque fois.
async function prepare({ force = false } = {}) {
    if (!state.route) return null;
    const key = prepareKey();
    if (!force && state.preparedKey === key) return state.preparation;
    pause();
    state.preparing = true;
    const overlay = $('protoPrepareOverlay');
    await state.terrainPending;
    const poses = keyPoses(routeSource(state.route, state.schedule), fullCameraOptions(), state.overview,
        { viewPx: map.getCanvas().clientWidth });
    overlay.hidden = false;
    const startedAt = performance.now();
    const tilesBefore = tileLoads();
    let timeouts = 0;
    try {
        for (let i = 0; i < poses.length; i++) {
            const { t, ...pose } = poses[i];
            map.jumpTo(pose);
            if (!(await drawWhenIdle(() => {}, 10_000))) timeouts += 1;
            overlay.textContent = `Préparation de la carte… ${Math.round(((i + 1) / poses.length) * 100)} %`;
        }
    } finally {
        state.preparing = false;
        overlay.hidden = true;
    }
    state.preparation = {
        poses: poses.length, seconds: (performance.now() - startedAt) / 1000, timeouts,
        tiles: tileLoads() - tilesBefore,
    };
    state.preparedKey = key;
    seek(state.t);
    return state.preparation;
}

// Attend que la carte soit au repos (tuiles chargées, plus de transition) et
// dessine la sortie DANS l'événement `idle`, encore dans l'image rendue.
function drawWhenIdle(draw, timeoutMs = 20_000) {
    return new Promise((resolve) => {
        let done = false;
        const timer = setTimeout(() => {
            if (done) return;
            done = true;
            map.off('idle', onIdle);
            draw();
            resolve(false);
        }, timeoutMs);
        function onIdle() {
            if (done) return;
            done = true;
            clearTimeout(timer);
            draw();
            resolve(true);
        }
        map.once('idle', onIdle);
        map.triggerRepaint();
    });
}

// Essai 2 : image par image, déterministe (pipeline « images » de
// l'application) : chaque image attend ses tuiles. On mesure le temps par
// image et on garde une planche de six images pour juger le rendu.
async function recordFrames({ seconds = 8, fps = 30, save = true } = {}) {
    if (state.capture.phase === 'running' || !state.route) return null;
    pause();
    const size = captureSize();
    const restore = beginCaptureLayout(size);
    // Nouvelle taille de vue : la caméra et son plafond sont recalculés.
    await state.terrainPending;
    map.setPaintProperty('basemap', 'raster-fade-duration', 0);
    const out = document.createElement('canvas');
    out.width = size.w;
    out.height = size.h;
    const ctx = out.getContext('2d');
    const total = Math.min(Math.round(seconds * fps), Math.round(state.schedule.duration * fps));
    const sheetCols = 3;
    const sheetRows = 2;
    const thumbW = 640;
    const thumbH = Math.round((thumbW * size.h) / size.w);
    const sheet = document.createElement('canvas');
    sheet.width = thumbW * sheetCols;
    sheet.height = thumbH * sheetRows;
    const sheetCtx = sheet.getContext('2d');
    const picks = new Map(Array.from({ length: sheetCols * sheetRows }, (_, k) => [Math.round((k * (total - 1)) / (sheetCols * sheetRows - 1)), k]));
    const times = [];
    let timeouts = 0;
    const tilesBefore = { ...metrics.tilesBySource };
    state.capture = { phase: 'running', kind: 'frames', size, total, frame: 0 };
    state.camera.reset();
    const startedAt = performance.now();
    for (let f = 0; f < total; f++) {
        state.t = f / fps;
        applyState(f === 0 ? 0 : 1 / fps);
        const t0 = performance.now();
        const ok = await drawWhenIdle(() => drawComposite(ctx, size.w, size.h));
        if (!ok) timeouts += 1;
        times.push(performance.now() - t0);
        if (picks.has(f)) {
            const k = picks.get(f);
            sheetCtx.drawImage(out, (k % sheetCols) * thumbW, Math.floor(k / sheetCols) * thumbH, thumbW, thumbH);
        }
        state.capture.frame = f + 1;
        if (f % 10 === 0) setCaptureStatus(`Image par image : ${f + 1} / ${total}…`);
    }
    const elapsed = (performance.now() - startedAt) / 1000;
    const canvas = { width: map.getCanvas().width, height: map.getCanvas().height };
    map.setPaintProperty('basemap', 'raster-fade-duration', 150);
    restore();
    const tiles = {};
    for (const [k, v] of Object.entries(metrics.tilesBySource)) tiles[k] = v - (tilesBefore[k] || 0);
    const stats = frameStats(times, 1000);
    state.capture = {
        phase: 'done', kind: 'frames', size, total, elapsed, msPerFrame: stats, timeouts, tiles, canvas,
        realtimeFactor: elapsed / (total / fps),
    };
    setCaptureStatus(`Image par image : ${total} images en ${elapsed.toFixed(1)} s `
        + `(médiane ${stats.p50.toFixed(0)} ms, max ${stats.max.toFixed(0)} ms, ${timeouts} attentes expirées) — `
        + `${state.capture.realtimeFactor.toFixed(1)}× le temps réel.`);
    if (save) sheet.toBlob((blob) => blob && download(blob, `survol3d-planche-${size.w}x${size.h}.png`), 'image/png');
    return state.capture;
}

// --- Mesures --------------------------------------------------------------

function renderMetrics() {
    const stats = frameStats(metrics.deltas);
    const seconds = (performance.now() - metrics.renderStartedAt) / 1000;
    const canvas = map.getCanvas();
    const lines = [
        `lecture : ${stats.count} images`,
        `  images avec zone vide : ${metrics.blankFrames} / ${metrics.playedFrames}`
            + (metrics.playedFrames ? ` (${((metrics.blankFrames / metrics.playedFrames) * 100).toFixed(1)} %)` : ''),
        `  dont tête en mouvement : ${metrics.blankMovingFrames}`,
        `  images avec tuile en route (couverte) : ${metrics.incompleteFrames}`,
        `  horloge retenue : ${metrics.heldSeconds.toFixed(1)} s`,
        state.preparation ? `préparation : ${state.preparation.poses} poses, ${state.preparation.tiles} tuiles, `
            + `${state.preparation.seconds.toFixed(1)} s${state.preparation.timeouts ? `, ${state.preparation.timeouts} attentes expirées` : ''}` : 'préparation : —',
        stats.count ? `  ${stats.fps.toFixed(1)} i/s · méd. ${stats.p50.toFixed(1)} ms · p95 ${stats.p95.toFixed(1)} ms · max ${stats.max.toFixed(0)} ms` : '  —',
        stats.count ? `  saccades ≥ 50 ms : ${stats.janks}` : '',
        `rendus carte : ${(metrics.renders / Math.max(1, seconds)).toFixed(1)}/s (moy. depuis la remise à zéro)`,
        `GPU : ${GPU}`,
        `canevas : ${canvas.width} × ${canvas.height} (rapport ${map.getPixelRatio().toFixed(2)})`,
        `zoom ${map.getZoom().toFixed(2)} · incl. ${map.getPitch().toFixed(0)}° · cap ${map.getBearing().toFixed(0)}°`,
        'tuiles chargées par source :',
        ...Object.entries(metrics.tilesBySource).map(([k, v]) => `  ${k} : ${v}`),
        `tuiles GeoJSON retaillées : ${Object.entries(metrics.geojsonTiles).map(([k, v]) => `${k} ${v}`).join(', ') || 'aucune'}`,
        'requêtes par hôte :',
        ...Object.entries(metrics.requestsByHost).map(([k, v]) => `  ${k} : ${v}`),
        `erreurs : ${Object.entries(metrics.errorsBySource).map(([k, v]) => `${k} ${v}`).join(', ') || 'aucune'}`,
    ];
    $('protoMetrics').textContent = lines.filter((l) => l !== '').join('\n');
}

function resetMetrics() {
    resetPlayCounters();
    metrics.renders = 0;
    metrics.renderStartedAt = performance.now();
    metrics.tilesBySource = {};
    metrics.geojsonTiles = {};
    metrics.requestsByHost = {};
    metrics.errorsBySource = {};
    metrics.errors = [];
    renderMetrics();
}

// --- Contrôles ------------------------------------------------------------

function bindRange(id, format, onInput) {
    const input = $(id);
    const output = $(`${id}Out`);
    const sync = () => { if (output) output.textContent = format(Number(input.value)); };
    input.addEventListener('input', () => { sync(); onInput?.(Number(input.value)); });
    sync();
}

function bindControls() {
    $('protoBasemap').replaceChildren(...Object.entries(BASEMAPS).map(([id, def]) => new Option(def.label, id)));
    $('protoBasemap').value = basemapId;
    $('protoBasemap').addEventListener('change', (e) => setBasemap(e.target.value));
    $('protoParcours').addEventListener('change', (e) => openParcours(Number(e.target.value)));
    $('protoDay').addEventListener('change', (e) => {
        state.dayIndex = e.target.value === '' ? null : Number(e.target.value);
        rebuildRoute();
    });
    $('protoTerrain').addEventListener('change', applyTerrain);
    bindRange('protoExag', (v) => `×${v.toFixed(1)}`, () => applyTerrain());
    $('protoHillshade').addEventListener('change', (e) => map.setLayoutProperty('hillshade', 'visibility', e.target.checked ? 'visible' : 'none'));
    $('protoSky').addEventListener('change', (e) => {
        if (e.target.checked) { state.lastLightAt = -Infinity; applyState(0, { moveCamera: false }); } else map.setSky({ 'atmosphere-blend': 0, 'sky-color': '#000000', 'horizon-color': '#000000', 'fog-color': '#000000', 'fog-ground-blend': 1, 'horizon-fog-blend': 0, 'sky-horizon-blend': 0 });
    });
    $('protoLighting').addEventListener('change', () => { state.lastLightAt = -Infinity; applyState(0, { moveCamera: false }); });
    $('protoGlobe').addEventListener('change', (e) => map.setProjection({ type: e.target.checked ? 'globe' : 'mercator' }));
    const cameraChanged = () => rebuildCamera();
    $('protoOrientation').addEventListener('change', cameraChanged);
    let lastViewPx = null;
    map.on('resize', () => {
        const px = Math.round(map.getCanvas().clientWidth);
        if (px !== lastViewPx) { lastViewPx = px; rebuildCamera(); }
    });
    bindRange('protoPitch', (v) => `${v}°`, cameraChanged);
    bindRange('protoZoom', (v) => v.toFixed(1), cameraChanged);
    $('protoAutoZoom').addEventListener('change', cameraChanged);
    bindRange('protoDuration', (v) => `${v} s`, () => {
        if (!state.route) return;
        const u = state.t / state.schedule.duration;
        rebuildSchedule();
        seek(u * state.schedule.duration);
    });
    $('protoPlay').addEventListener('click', () => (state.playing ? pause() : play()));
    $('protoPrepare').addEventListener('click', async () => {
        const at = state.t;
        await prepare({ force: true });
        seek(at);
    });
    $('protoStop').addEventListener('click', () => { pause(); seek(0); });
    $('protoOverview').addEventListener('click', () => { pause(); showOverview(); });
    $('protoTimeline').addEventListener('input', (e) => {
        if (!state.route) return;
        pause();
        seek((Number(e.target.value) / 1000) * state.schedule.duration);
    });
    $('protoRecordRealtime').addEventListener('click', () => recordRealtime());
    $('protoRecordFrames').addEventListener('click', () => recordFrames());
    $('protoResetMetrics').addEventListener('click', resetMetrics);
}

// Moteur de rendu WebGL (carte graphique réelle, ou SwiftShader en test).
function gpuRenderer() {
    try {
        const gl = document.createElement('canvas').getContext('webgl2');
        const info = gl?.getExtension('WEBGL_debug_renderer_info');
        return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : (gl ? gl.getParameter(gl.RENDERER) : 'WebGL2 indisponible');
    } catch {
        return 'inconnu';
    }
}
const GPU = gpuRenderer();

window.proto3d = {
    play, pause, seek, prepare, recordRealtime, recordFrames, resetMetrics, setBasemap,
    // Données de la lecture en cours, pour les mesures hors rendu
    // (cameraMotion de proto3d_path.mjs).
    debugInputs() {
        return { route: state.route, schedule: state.schedule, cameraOptions: fullCameraOptions(), overview: state.overview, viewPx: map.getCanvas().clientWidth };
    },
    snapshot() {
        const route = state.route;
        return {
            gpu: GPU,
            parcoursId: state.parcoursId,
            dayIndex: state.dayIndex,
            stops: route ? route.stops.length : 0,
            counted: route ? route.stops.filter((s) => s.n !== null).length : 0,
            routeKm: route?.totalKm ?? 0,
            points: route?.points.length ?? 0,
            trackLegs: state.trackLegs,
            duration: state.schedule?.duration ?? 0,
            playing: state.playing,
            t: state.t,
            current: state.current,
            reachedShown: state.reachedShown,
            head: state.head,
            // Position de la tête à l'écran (px CSS) : au centre si la caméra
            // vise bien le sol sous elle.
            headPx: state.head ? map.project(state.head) : null,
            // Point visé par la caméra, projeté sur le relief : au centre de
            // l'écran si l'altitude visée est celle du sol.
            centerPx: map.project(map.getCenter()),
            mapSize: [map.getCanvas().clientWidth, map.getCanvas().clientHeight],
            terrain: Boolean(map.getTerrain()),
            projection: map.getProjection()?.type ?? 'mercator',
            camera: { center: map.getCenter().toArray(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() },
            canvas: { width: map.getCanvas().width, height: map.getCanvas().height, pixelRatio: map.getPixelRatio() },
            frames: frameStats(metrics.deltas),
            playedFrames: metrics.playedFrames,
            incompleteFrames: metrics.incompleteFrames,
            blankFrames: metrics.blankFrames,
            blankMovingFrames: metrics.blankMovingFrames,
            uncovered: uncoveredTiles(),
            heldSeconds: metrics.heldSeconds,
            clearance: metrics.clearance.length ? {
                frames: metrics.clearance.length,
                underground: metrics.clearance.filter((c) => c !== null && c < 0).length,
                min: Math.min(...metrics.clearance.filter((c) => c !== null)),
            } : null,
            terrainCamera: state.terrainCeiling ? { lowered: state.terrainCeiling.lowered, minPitch: state.terrainCeiling.minPitch, current: state.terrainCeiling.key === terrainKey() } : null,
            motion: metrics.poses.length > 2 ? motionStats(metrics.poses, map.getCanvas().clientWidth) : null,
            preparation: state.preparation,
            preparing: state.preparing,
            tilesBySource: { ...metrics.tilesBySource },
            geojsonTiles: { ...metrics.geojsonTiles },
            progress: state.progressShown,
            requestsByHost: { ...metrics.requestsByHost },
            errorsBySource: { ...metrics.errorsBySource },
            errors: [...metrics.errors],
            tint: map.getPaintProperty('tint', 'fill-opacity'),
            capture: { ...state.capture },
        };
    },
};

bindControls();
setInterval(renderMetrics, 500);
// Démarrage dès que le style est prêt, pas sur « load » : MapLibre ne
// l'émet qu'à un rendu où tout est chargé — si les dernières tuiles ÉCHOUENT
// (fournisseur qui refuse, hors ligne), aucun rendu ne suit et la page
// restait inerte.
let started = false;
const start = async () => {
    if (started) return;
    started = true;
    try {
        await loadParcoursList();
    } catch (error) {
        $('protoRouteInfo').textContent = `Erreur : ${error.message}`;
        metrics.errors.push(String(error.message));
    }
    window.proto3dReady = true;
};
if (map.isStyleLoaded()) start();
else map.once('style.load', start);
map.once('load', start);
