// Survol 3D (MyGCFlow_Plan_Survol_3D.md) : carte MapLibre GL — fonds, relief,
// trait du parcours, étapes, tête — et les outils qui en dépendent :
// détection des zones vides, attente du repos, préparation pose par pose,
// hauteur de la caméra au-dessus du sol. Les pièges rencontrés sont dans
// docs/notes/survol-3d.md.

// MapLibre est un script classique (`window.maplibregl`), chargé à la demande
// sur la page Parcours (loadMapLibre) : lu au moment de créer la carte.
import { loadSpriteImage } from './point_sprite.mjs';
const libre = () => window.maplibregl;

const MAPLIBRE_JS = '/static/vendor/maplibre/maplibre-gl.js';
const MAPLIBRE_CSS = '/static/vendor/maplibre/maplibre-gl.css';
// Script local d'environ 1 Mo : dix secondes sans `load` ni `error`
// signifient une requête figée, pas une machine lente. Sans échéance, la
// promesse partagée resterait pendante et toute ouverture ou retentative de
// la vue 3D attendrait indéfiniment derrière elle.
const MAPLIBRE_LOAD_TIMEOUT_MS = 10_000;
let loading = null;

// Charge MapLibre (script et feuille de style) une seule fois.
export function loadMapLibre(timeoutMs = MAPLIBRE_LOAD_TIMEOUT_MS) {
    if (window.maplibregl) return Promise.resolve(window.maplibregl);
    if (loading) return loading;
    const promise = new Promise((resolve, reject) => {
        if (!document.querySelector(`link[href="${MAPLIBRE_CSS}"]`)) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = MAPLIBRE_CSS;
            document.head.append(link);
        }
        let script = null;
        let timer = null;
        const fail = () => {
            clearTimeout(timer);
            // Ne vider la promesse partagée que si elle est encore celle de
            // CETTE tentative : une réponse tardive de la précédente ne doit
            // pas décrocher le chargement relancé depuis.
            if (loading === promise) loading = null;
            script?.remove();
            reject(new Error('MapLibre GL'));
        };
        script = document.createElement('script');
        script.src = MAPLIBRE_JS;
        script.onload = () => { clearTimeout(timer); resolve(window.maplibregl); };
        script.onerror = fail;
        if (timeoutMs > 0) timer = setTimeout(fail, timeoutMs);
        document.head.append(script);
    });
    loading = promise;
    return promise;
}

const STADIA_ATTR = '© <a href="https://stadiamaps.com/" target="_blank" rel="noopener">Stadia Maps</a> © <a href="https://openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const IGN_ATTR = '© <a href="https://www.ign.fr/" target="_blank" rel="noopener">IGN</a> – Géoplateforme';
const EOX_2016_ATTR = '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 &amp; 2017)';
const TERRAIN_ATTR = 'Terrain Tiles (AWS Open Data, Mapzen)';

// Tuiles IGN relayées par le serveur (blueprints/survol3d.py) : la
// Géoplateforme n'envoie aucun en-tête de cache, la préparation ne servirait
// à rien sans ce relais.
const ign = (layer) => `/survol3d/tiles/ign/${layer}/{z}/{x}/{y}`;

// Clé Stadia facultative (préférence `stadia_api_key`, comme la carte 2D) :
// sans clé, la tolérance localhost de Stadia, au débit bridé.
function stadia(style, key) {
    const suffix = key ? `?api_key=${encodeURIComponent(key)}` : '';
    return `https://tiles.stadiamaps.com/tiles/${style}/{z}/{x}/{y}@2x.png${suffix}`;
}

export function basemapDef(id, { stadiaKey = '' } = {}) {
    switch (id) {
        case 'ignOrtho': return { url: ign('ortho'), maxzoom: 19, attribution: IGN_ATTR };
        case 'ignPlan': return { url: ign('plan'), maxzoom: 19, attribution: IGN_ATTR };
        case 'stamenTerrain': return { url: stadia('stamen_terrain', stadiaKey), maxzoom: 18, attribution: STADIA_ATTR };
        // Millésime 2016 : CC BY 4.0 (les suivants sont non commerciaux).
        case 'eoxSatellite2016': return { url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg', maxzoom: 15, attribution: EOX_2016_ATTR };
        default: return { url: stadia('outdoors', stadiaKey), maxzoom: 20, attribution: STADIA_ATTR };
    }
}

const TERRAIN_TILES = '/survol3d/terrain/{z}/{x}/{y}.png';
export const RASTER_SOURCES = Object.freeze(['basemap', 'dem', 'demShade']);

// Couverture pyramidale XYZ : `parent` recouvre entièrement `child` si ce
// dernier est dans sa descendance (la tuile elle-même comprise).
function tileContains(parent, child) {
    if (!parent || !child || child.z < parent.z) return false;
    const scale = 2 ** (child.z - parent.z);
    return Math.floor(child.x / scale) === parent.x && Math.floor(child.y / scale) === parent.y;
}

// La surface de `target` est-elle entièrement couverte par les tuiles
// `coverers` ? Un parent ou la tuile elle-même suffit ; des enfants ne
// suffisent qu'en couvrant toute la surface (une seule tuile enfant ne
// couvre qu'un quart de son parent). Le calcul projette les rectangles de
// tuiles sur la grille du zoom le plus fin et balaye leurs bornes — exact,
// sans récursion explosive quand les niveaux sont très éloignés. Les tuiles
// sont des objets simples { z, x, y } — décision pure, testée sans MapLibre.
export function tileAreaCovered(target, coverers) {
    const tiles = (coverers || []).filter((tile) => tile && (tileContains(tile, target) || tileContains(target, tile)));
    if (!tiles.length) return false;
    if (tiles.some((tile) => tileContains(tile, target))) return true;
    const descendants = tiles.filter((tile) => tileContains(target, tile));
    if (!descendants.length) return false;
    const maxZ = Math.max(...descendants.map((tile) => tile.z));
    const scale = 2 ** (maxZ - target.z);
    const left = target.x * scale;
    const right = (target.x + 1) * scale;
    const top = target.y * scale;
    const bottom = (target.y + 1) * scale;
    const rects = descendants.map((tile) => {
        const side = 2 ** (maxZ - tile.z);
        return {
            x0: Math.max(left, tile.x * side),
            x1: Math.min(right, (tile.x + 1) * side),
            y0: Math.max(top, tile.y * side),
            y1: Math.min(bottom, (tile.y + 1) * side),
        };
    });
    const xs = [...new Set([left, right, ...rects.flatMap((rect) => [rect.x0, rect.x1])])].sort((a, b) => a - b);
    for (let i = 0; i < xs.length - 1; i += 1) {
        const x0 = xs[i];
        const x1 = xs[i + 1];
        if (x1 <= left || x0 >= right) continue;
        // Les bornes de toutes les tuiles sont dans `xs` : l'ensemble des
        // rectangles actifs est constant sur cet intervalle vertical.
        const vertical = rects
            .filter((rect) => rect.x0 <= x0 && rect.x1 >= x1)
            .map((rect) => [rect.y0, rect.y1])
            .sort((a, b) => a[0] - b[0]);
        let coveredUntil = top;
        for (const [y0, y1] of vertical) {
            if (y1 <= coveredUntil) continue;
            if (y0 > coveredUntil) return false;
            coveredUntil = Math.max(coveredUntil, y1);
        }
        if (coveredUntil < bottom) return false;
    }
    return true;
}

const EMPTY_LINE = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } };
const EMPTY = { type: 'FeatureCollection', features: [] };
const WORLD = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]] } };

export function progressGradient(color, progress) {
    return ['step', ['line-progress'], color, Math.max(progress, 1e-9), 'rgba(0, 0, 0, 0)'];
}

// Trait parcouru en plusieurs couleurs (par journée, par mode de
// déplacement) : `stops` = [{ at (part du trait, 0..1), color }] triés, la
// couleur valant à partir de `at`. Coupé à `progress` comme progressGradient.
export function coloredProgressGradient(stops, progress) {
    const p = Math.max(progress, 1e-9);
    const expr = ['step', ['line-progress'], stops[0]?.color || '#00b8d4'];
    let last = 0;
    for (const stop of stops.slice(1)) {
        // MapLibre exige des seuils strictement croissants : un trajet de
        // longueur nulle cède sa place au suivant.
        if (stop.at >= p) break;
        if (stop.at <= last) {
            expr[expr.length - 1] = stop.color;
            continue;
        }
        expr.push(stop.at, stop.color);
        last = stop.at;
    }
    if (p > last) expr.push(p, 'rgba(0, 0, 0, 0)');
    else expr[expr.length - 1] = 'rgba(0, 0, 0, 0)';
    return expr;
}

// Trait parcouru ÉVIDÉ aux segments estimés (lot 5) : la couleur — unique
// ou par trajet — vaut hors des segments `spans` ([début, fin] en part du
// trait) et jusqu'à `progress` ; transparente dedans comme après. Les
// segments estimés sont repeints en pointillés par la géométrie propre du
// calque `done-est` — MapLibre ignore les dégradés sur les pointillés.
export function maskedProgressGradient(stops, spans, progress) {
    const T = 'rgba(0, 0, 0, 0)';
    const p = Math.max(progress, 1e-9);
    // Toutes les positions où la couleur peut changer : débuts de couleur,
    // bornes des segments estimés, progression.
    const cuts = new Set([0, p]);
    for (const stop of stops) if (stop.at > 0 && stop.at < p) cuts.add(stop.at);
    for (const [a, b] of spans) {
        if (a > 0 && a < p) cuts.add(a);
        if (b > 0 && b < p) cuts.add(b);
    }
    const sorted = [...cuts].sort((x, y) => x - y);
    const orderedSpans = [...spans].sort((x, y) => x[0] - y[0]);
    let stopIndex = 0;
    let spanIndex = 0;
    // Couleur de chaque tranche lue en son milieu ; les tranches consécutives
    // de même couleur fusionnent — seuils strictement croissants exigés. Les
    // milieux croissent avec les tranches : couleur et segment avancent avec
    // elles, au lieu d'être recherchés depuis le début à chaque fois (coût
    // quadratique sur les parcours à milliers de trajets).
    const expr = ['step', ['line-progress'], T];
    for (let i = 0; i < sorted.length; i++) {
        const start = sorted[i];
        if (start >= p) break;
        const end = Math.min(sorted[i + 1] ?? 1, p);
        const mid = (start + end) / 2;
        while (stopIndex + 1 < stops.length && stops[stopIndex + 1].at <= mid) stopIndex++;
        while (spanIndex < orderedSpans.length && orderedSpans[spanIndex][1] <= mid) spanIndex++;
        const estimated = spanIndex < orderedSpans.length && orderedSpans[spanIndex][0] <= mid;
        const color = estimated ? T : (stops[stopIndex]?.color || '#00b8d4');
        if (i === 0) expr[2] = color;
        else if (color !== expr[expr.length - 1]) expr.push(start, color);
    }
    if (expr.length === 3) {
        // MapLibre exige au moins une paire entrée/sortie : une seule couleur
        // est doublée pour rester une expression valide.
        if (expr[2] === T) expr.push(1e-9, T);
        else if (p < 1) expr.push(p, T);
        else expr.push(1e-9, expr[2]);
    } else if (p < 1 && expr[expr.length - 1] !== T) expr.push(p, T);
    return expr;
}

// Trait à venir en plusieurs couleurs : transparent avant `progress`, puis
// la couleur courante à la progression et celles des trajets suivants —
// miroir de coloredProgressGradient pour la ligne du plan (lot 5).
export function futureGradient(stops, progress, fallback) {
    const p = Math.max(progress, 1e-9);
    const expr = ['step', ['line-progress'], 'rgba(0, 0, 0, 0)'];
    if (!stops?.length) {
        expr.push(p, fallback);
        return expr;
    }
    // Couleur en cours à la progression : celle du dernier seuil passé.
    let current = stops[0].color;
    for (const stop of stops) {
        if (stop.at <= p) current = stop.color;
        else break;
    }
    expr.push(p, current);
    let last = p;
    for (const stop of stops) {
        if (stop.at <= p) continue;
        if (stop.at <= last) {
            expr[expr.length - 1] = stop.color;
            continue;
        }
        expr.push(stop.at, stop.color);
        last = stop.at;
    }
    return expr;
}

export function skySpec(light) {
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

const NO_SKY = { 'atmosphere-blend': 0, 'sky-color': '#000000', 'horizon-color': '#000000', 'fog-color': '#000000', 'fog-ground-blend': 1, 'horizon-fog-blend': 0, 'sky-horizon-blend': 0 };

function rasterSource(def) {
    return { type: 'raster', tiles: [def.url], tileSize: 256, maxzoom: def.maxzoom, attribution: def.attribution };
}

function style(def, { trailColor }) {
    return {
        version: 8,
        sources: {
            basemap: rasterSource(def),
            // Deux sources sur les mêmes tuiles : MapLibre déconseille de
            // partager la source du relief et celle de l'ombrage.
            dem: { type: 'raster-dem', tiles: [TERRAIN_TILES], tileSize: 256, maxzoom: 15, encoding: 'terrarium', attribution: TERRAIN_ATTR },
            demShade: { type: 'raster-dem', tiles: [TERRAIN_TILES], tileSize: 256, maxzoom: 15, encoding: 'terrarium' },
            tint: { type: 'geojson', data: WORLD },
            route: { type: 'geojson', data: EMPTY_LINE, lineMetrics: true },
            'route-est': { type: 'geojson', data: EMPTY },
            stops: { type: 'geojson', data: EMPTY },
            head: { type: 'geojson', data: EMPTY },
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
            // progression de la tête — rien n'est renvoyé au worker de
            // MapLibre à chaque image.
            { id: 'done-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 8, 'line-gradient': progressGradient('#ffffff', 0) } },
            { id: 'done', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 4.5, 'line-gradient': progressGradient(trailColor, 0) } },
            // Segments estimés du trait parcouru, en pointillés différenciés
            // (réglage de lecture, comme la 2D) : géométrie propre découpée
            // à la progression — les dégradés sont ignorés sur les pointillés.
            // Sans liseré dédié : celui du trait plein court dessous.
            { id: 'done-est', type: 'line', source: 'route-est', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 4.5, 'line-color': ['coalesce', ['get', 'color'], trailColor], 'line-dasharray': [2.5, 2] } },
            // Étapes : pastilles numérotées en images (aucun serveur de
            // glyphes), couleurs du thème ; lieux et bases en petit disque.
            // Anneau de l'étape en cours de lecture (`play_current` du style,
            // lot 5) : cercle creux à la couleur de la pastille, visible par
            // état de feature — rendu sous les pastilles.
            {
                id: 'stop-ring', type: 'circle', source: 'stops',
                paint: {
                    'circle-radius': 9,
                    'circle-color': 'rgba(0, 0, 0, 0)',
                    'circle-stroke-color': ['get', 'fill'],
                    'circle-stroke-width': 2.5,
                    'circle-stroke-opacity': ['case', ['boolean', ['feature-state', 'current'], false], 0.95, 0],
                    'circle-pitch-alignment': 'viewport',
                },
            },
            {
                id: 'stops', type: 'circle', source: 'stops', filter: ['!', ['has', 'icon']],
                paint: {
                    'circle-radius': 5,
                    'circle-color': ['get', 'fill'],
                    'circle-stroke-color': '#ffffff',
                    'circle-stroke-width': 1.5,
                    'circle-pitch-alignment': 'viewport',
                    'circle-opacity-transition': { duration: 400 },
                    'circle-opacity': ['case', ['boolean', ['feature-state', 'reached'], false], 1, 0.75],
                },
            },
            {
                id: 'stop-numbers', type: 'symbol', source: 'stops', filter: ['has', 'icon'],
                layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport' },
                paint: {
                    'icon-opacity-transition': { duration: 400 },
                    'icon-opacity': ['case', ['boolean', ['feature-state', 'reached'], false], 1, 0.7],
                },
            },
            { id: 'head', type: 'circle', source: 'head', paint: { 'circle-radius': 9, 'circle-color': '#e03131', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3, 'circle-pitch-alignment': 'viewport' } },
        ],
        terrain: { source: 'dem', exaggeration: 1 },
        sky: skySpec(null),
    };
}

// Lecture des tuiles d'une carte MapLibre, partagée par le survol d'un
// parcours et le globe de « Mes Géocaches » (globe3d.js). `sources` : ids des
// sources raster suivies.
export function tileTools(map, sources = RASTER_SOURCES) {
    return {
        // Tuiles du fond VRAIMENT vides à l'écran : sans données et sans tuile
        // dessinée qui les couvre (un parent plus flou, ou un enfant retenu,
        // que MapLibre affiche en attendant). `includeErrored` : les tuiles en
        // erreur comptent aussi comme vides — elles ne dessinent rien. La
        // capture d'export l'exige (une panne ne doit pas passer pour une
        // carte prête) ; l'aperçu non : ralentir n'y ferait pas recharger une
        // tuile en erreur, que MapLibre ne retente jamais de lui-même.
        uncoveredTiles(sourceId = 'basemap', { includeErrored = false } = {}) {
            const manager = map.style?.tileManagers?.[sourceId];
            if (!manager) return 0;
            const drawn = manager.getRenderableIds().map((id) => manager.getTileByID(id))
                .filter((tile) => tile?.hasData())
                .map((tile) => tile.tileID.canonical);
            let uncovered = 0;
            for (const id of manager.getIds()) {
                const tile = manager.getTileByID(id);
                if (!tile || tile.hasData()) continue;
                if (!includeErrored && tile.state === 'errored') continue;
                if (!tileAreaCovered(tile.tileID.canonical, drawn)) uncovered += 1;
            }
            return uncovered;
        },

        // Tuiles en erreur encore requises à l'écran, par source raster :
        // { sourceId: [{ z, x, y }] } (ids canoniques, dédupliqués). MapLibre
        // ne retente jamais une tuile en erreur de lui-même — une panne
        // passagère figerait la zone blanche, dans la vidéo comme à l'écran.
        erroredTiles() {
            const out = {};
            for (const sourceId of sources) {
                const manager = map.style?.tileManagers?.[sourceId];
                if (!manager) continue;
                const seen = new Set();
                for (const id of manager.getIds()) {
                    const tile = manager.getTileByID(id);
                    if (tile?.state !== 'errored') continue;
                    const c = tile.tileID.canonical;
                    const key = `${c.z}/${c.x}/${c.y}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    (out[sourceId] ||= []).push({ z: c.z, x: c.x, y: c.y });
                }
            }
            return out;
        },

        // Nouvel essai de tuiles d'une source (ids canoniques { z, x, y },
        // API refreshTiles de MapLibre 5). Internes lus comme uncoveredTiles :
        // un changement d'API MapLibre ne doit pas casser la capture.
        refreshTiles(sourceId, ids) {
            try {
                // Rustine contre un bogue de MapLibre 5 : la retentative
                // fait passer la tuile en erreur à « expired », état que
                // hasData() compte comme « avec données » — le renderer
                // dessine alors sa texture, qui n'existe pas (crash à
                // chaque image le temps du rechargement). hasData de ces
                // tuiles est corrigé pour ne valoir « données » qu'avec la
                // donnée présente — définitif et exact dans tous les états.
                const manager = map.style?.tileManagers?.[sourceId];
                if (manager) {
                    for (const id of manager.getIds()) {
                        const tile = manager.getTileByID(id);
                        if (tile?.state !== 'errored' || tile.retryPatch) continue;
                        tile.retryPatch = true;
                        tile.hasData = function hasDataPatched() {
                            if (this.state === 'loaded') return true;
                            if (this.state === 'reloading' || this.state === 'expired') return Boolean(this.texture || this.dem);
                            return false;
                        };
                    }
                }
                map.refreshTiles(sourceId, ids);
            } catch (err) { console.warn('refreshTiles', err); }
        },

        // Attend que la carte soit au repos (tuiles chargées, transitions
        // finies) ; false au délai dépassé. `draw` est appelé DANS l'événement
        // (ou à l'expiration) : le tampon WebGL est encore celui de l'image
        // rendue — hors de lui, il peut avoir été vidé.
        whenIdle(timeoutMs = 10_000, draw = null) {
            return new Promise((resolve) => {
                let done = false;
                const finish = (value) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    map.off('idle', onIdle);
                    if (draw) {
                        // À l'expiration, on redessine d'abord pour lire une image complète.
                        if (!value) map.redraw?.();
                        draw();
                    }
                    resolve(value);
                };
                const onIdle = () => finish(true);
                const timer = setTimeout(() => finish(false), timeoutMs);
                map.once('idle', onIdle);
                map.triggerRepaint();
                // Déjà au repos : idle est une TRANSITION — une carte figée
                // sans rien en chargement ne le redéclenche pas, et
                // l'attente irait au timeout plein à chaque appel (mesuré
                // 2026-12-20 : 15 s par image au lieu de l'instantané).
                // loaded() ne se lit qu'après un rendu : la pose vient
                // souvent d'être faite, et les tuiles qu'elle demande
                // n'entrent dans la pyramide (donc dans loaded()) qu'au
                // rendu suivant — le lire tout de suite jugerait la
                // pyramide d'avant.
                requestAnimationFrame(() => requestAnimationFrame(() => {
                    if (map.loaded()) finish(true);
                }));
            });
        },
    };
}

// Carte du survol. `container` : id de l'élément ; `basemap` : définition
// (basemapDef) ; `trailColor` : couleur du trait parcouru.
// `preserveDrawingBuffer` : le canevas reste lisible hors de son rendu — la
// page Parcours le compose dans ses captures (pipelines de mapgl.js).
export function createSurvolMap(container, {
    basemap, trailColor = '#00b8d4', onError = null, preserveDrawingBuffer = false, navigation = 'top-right',
} = {}) {
    const maplibregl = libre();
    const map = new maplibregl.Map({
        container,
        style: style(basemap, { trailColor }),
        center: [2.35, 46.6],
        zoom: 5,
        pitch: 45,
        maxPitch: 85,
        // Fondu des symboles : `idle` attend sa fin (300 ms par défaut) —
        // chaque pose de la préparation le payait. Les pastilles ignorent le
        // placement : le fondu ne sert à rien.
        fadeDuration: 0,
        // L'altitude du point visé est fournie à chaque pose : MapLibre la
        // fige sinon à 0 après une animation interrompue (`_elevationFreeze`).
        centerClampedToGround: false,
        // Tuiles gardées en mémoire graphique, en « écrans de tuiles » (5 par
        // défaut) : à 40, la lecture retrouve les tuiles préparées sans les
        // relire du disque (zones vides de 27 % à 11 % sur Stadia).
        maxTileCacheZoomLevels: 40,
        attributionControl: { compact: true },
        canvasContextAttributes: { antialias: true, preserveDrawingBuffer },
    });
    // `navigation` : coin des boutons de navigation, ou false.
    if (navigation) map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), navigation);
    if (onError) map.on('error', onError);
    let trailColorNow = trailColor;
    let trailStops = null;
    // Pictogrammes des caches (lot 6) : feuilles chargées PAR URL — un
    // changement de jeu d'icônes ne doit ni réutiliser l'ancienne feuille,
    // ni être écrasé par une requête partie avant lui. Dernier jeu d'étapes
    // posé pour la re-cuisson à l'arrivée de sa feuille.
    const spriteSheets = new Map();
    const spriteLoading = new Set();
    let stopsShown = null;
    let stopImageIds = [];
    // Segments estimés ([début, fin] en part du trait) évidés du trait plein
    // — null hors lecture ou réglage coupé.
    let estSpans = null;

    const api = {
        map,
        ready: new Promise((resolve) => {
            // `style.load` et non `load` : `load` n'arrive qu'à un rendu où
            // tout est chargé — si les dernières tuiles échouent, jamais.
            if (map.isStyleLoaded()) resolve();
            else map.once('style.load', resolve);
            map.once('load', resolve);
        }),

        setBasemap(def) {
            map.removeLayer('basemap');
            map.removeSource('basemap');
            map.addSource('basemap', rasterSource(def));
            map.addLayer({ id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-fade-duration': 150 } }, 'hillshade');
        },

        setTerrain(exaggeration) {
            map.setTerrain(exaggeration > 0 ? { source: 'dem', exaggeration } : null);
        },

        setHillshade(on) {
            map.setLayoutProperty('hillshade', 'visibility', on ? 'visible' : 'none');
        },

        setSky(light, on) {
            map.setSky(on ? skySpec(light) : NO_SKY);
        },

        setTint(light, on) {
            map.setPaintProperty('tint', 'fill-color', (on && light?.tint) || '#0c143a');
            map.setPaintProperty('tint', 'fill-opacity', (on && light?.tintOpacity) || 0);
            // Éclairage coupé : luminosité normale (jamais `false`, refusé par MapLibre).
            map.setPaintProperty('basemap', 'raster-brightness-max', on && Number.isFinite(light?.brightness) ? light.brightness : 1);
        },

        setTrail(points, color) {
            trailColorNow = color;
            // `line-color` du route : visible en pointillés, où MapLibre
            // ignore `line-gradient` — la partie à venir est alors à la
            // couleur unique du trait (la première en couleurs par journée).
            map.setPaintProperty('route', 'line-color', color);
            map.getSource('route').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points.length >= 2 ? points : [] } });
        },

        setProgress(progress) {
            map.setPaintProperty('done-casing', 'line-gradient', progressGradient('#ffffff', progress));
            const multi = trailStops && trailStops.length > 1;
            map.setPaintProperty('done', 'line-gradient', estSpans?.length
                ? maskedProgressGradient(multi ? trailStops : [{ at: 0, color: trailColorNow }], estSpans, progress)
                : multi
                    ? coloredProgressGradient(trailStops, progress)
                    : progressGradient(trailColorNow, progress));
            // Ligne du plan : la partie à venir prend la couleur du trait —
            // par journée ou mode quand le style en tient compte (lot 5).
            map.setPaintProperty('route', 'line-gradient', futureGradient(trailStops, progress, trailColorNow));
        },

        // Couleurs du trait ([{ at, color }]), même réduites à une seule
        // couleur calculée ; null : la couleur unique du style.
        setTrailStops(stops) {
            trailStops = Array.isArray(stops) && stops.length ? stops : null;
        },

        // Trajets estimés (lot 5) : `spans` évide le trait plein aux segments
        // estimés (dégradé, ligne pleine) ; `features` porte leur géométrie
        // découpée à la progression pour le calque en pointillés.
        setEstimatedSpans(spans) {
            estSpans = spans;
        },

        setEstimatedDone(features) {
            map.getSource('route-est').setData({ type: 'FeatureCollection', features: features || [] });
        },

        // Épaisseur, opacité du trait parcouru et taille des pastilles,
        // repris du style du parcours (ergonomie 3D, lot 5) : les ratios
        // reproduisent le rendu historique aux défauts (largeur 3 → trait de
        // 4,5 px sous un liseré de 8, opacité 100 %, taille 11 → disque de 5
        // et pastille numérotée à l'échelle 1).
        setAppearance({ width, opacity, stopSize, plan }) {
            const done = Math.max(1.5, width * 1.5);
            map.setPaintProperty('done', 'line-width', done);
            map.setPaintProperty('done-casing', 'line-width', done + 3.5);
            map.setPaintProperty('done', 'line-opacity', opacity / 100);
            map.setPaintProperty('done-casing', 'line-opacity', opacity / 100);
            map.setPaintProperty('done-est', 'line-width', done);
            map.setPaintProperty('done-est', 'line-opacity', opacity / 100);
            map.setPaintProperty('stops', 'circle-radius', Math.max(2, stopSize * 5 / 11));
            map.setPaintProperty('stop-ring', 'circle-radius', Math.max(2, stopSize * 5 / 11) + 4);
            map.setLayoutProperty('stop-numbers', 'icon-size', Math.max(0.4, stopSize / 11));
            // Ligne du plan (lot 5) : aucune, pleine ou en pointillés comme
            // en 2D ; épaisseur au ratio du rendu historique (2,5 px au
            // défaut 3) et transparence de la 2D (0,55 × opacité). Les
            // tirets, en unités de largeur chez MapLibre, reprennent le
            // motif de la 2D (2 × largeur).
            const visible = plan !== 'none';
            for (const id of ['route', 'route-casing']) {
                map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
            }
            if (visible) {
                map.setPaintProperty('route', 'line-width', Math.max(1, width * 2.5 / 3));
                map.setPaintProperty('route', 'line-opacity', 0.55 * opacity / 100);
                map.setPaintProperty('route', 'line-dasharray', plan === 'dashed' ? [2, 2] : [1, 1e-9]);
            }
        },

        setGlobe(on) {
            map.setProjection({ type: on ? 'globe' : 'mercator' });
        },

        // Étapes : [{ lon, lat, fill, label, text, hollow, spriteKey? }] —
        // une pastille numérotée par étiquette, un disque sinon ; en mode
        // icônes du thème, le pictogramme du type avec le numéro en badge.
        // La feuille de chaque URL se charge une fois : les étapes cuites
        // avant son arrivée sont re-posées quand elle est là (repli
        // pastilles). Relevé de test : vrai quand TOUTES les feuilles
        // requises par le jeu d'étapes courant sont arrivées.
        spriteReady() {
            const urls = new Set((stopsShown || []).filter((stop) => stop.spriteKey && stop.spriteUrl).map((stop) => stop.spriteUrl));
            return urls.size > 0 && [...urls].every((url) => Boolean(spriteSheets.get(url)));
        },
        stopImageIds() {
            return [...stopImageIds];
        },
        setStops(stops) {
            stopsShown = stops;
            const features = stops.map((stop, index) => {
                const properties = { fill: stop.fill, key: stop.key };
                if (stop.spriteKey) {
                    const sheet = spriteSheets.get(stop.spriteUrl);
                    const baked = sheet ? typeImage(map, stop, sheet) : null;
                    if (baked) properties.icon = baked;
                    else if (stop.label) properties.icon = numberImage(map, stop);
                    if (!sheet && stop.spriteUrl && !spriteLoading.has(stop.spriteUrl)) {
                        const url = stop.spriteUrl;
                        spriteLoading.add(url);
                        loadSpriteImage(url).then((img) => {
                            spriteLoading.delete(url);
                            if (img) spriteSheets.set(url, img);
                            // Ne re-cuire que si le jeu courant attend encore
                            // cette feuille : un chargement parti avant un
                            // changement de thème ne doit pas revenir écraser
                            // les pictogrammes du thème choisi entre-temps.
                            if (img && stopsShown?.some((item) => item.spriteKey && item.spriteUrl === url)) api.setStops(stopsShown);
                        });
                    }
                } else if (stop.vector) properties.icon = vectorImage(map, stop);
                else if (stop.label) properties.icon = numberImage(map, stop);
                else if (stop.emphasis?.length) properties.icon = dotImage(map, stop);
                return { type: 'Feature', id: index, properties, geometry: { type: 'Point', coordinates: [stop.lon, stop.lat] } };
            });
            stopImageIds = features.map((feature) => feature.properties.icon || null);
            map.removeFeatureState({ source: 'stops' });
            map.getSource('stops').setData({ type: 'FeatureCollection', features });
        },

        setReached(index, reached) {
            map.setFeatureState({ source: 'stops', id: index }, { reached });
        },

        // Anneau de l'étape en cours : un index à la fois (lot 5).
        setCurrent(index, on) {
            map.setFeatureState({ source: 'stops', id: index }, { current: on });
        },

        // Atténuation d'une étape passée (`play_past` du style, lot 5).
        setDimmed(index, on) {
            map.setFeatureState({ source: 'stops', id: index }, { dim: on });
        },

        // En lecture, la 3D suit la 2D : les étapes futures sont invisibles
        // et réapparaissent en fondu à l'atteinte — visibles en fondu si
        // l'aperçu est activé —, les passées s'atténuent selon `dim` (lot 5).
        // Au repos, le rendu historique : toutes visibles, futures atténuées.
        setStopsPlayback(playing, preview) {
            const circle = playing
                ? ['case',
                    ['boolean', ['feature-state', 'dim'], false], 0.35,
                    ['boolean', ['feature-state', 'reached'], false], 1,
                    preview ? 0.75 : 0]
                : ['case', ['boolean', ['feature-state', 'reached'], false], 1, 0.75];
            const icon = playing
                ? ['case',
                    ['boolean', ['feature-state', 'dim'], false], 0.35,
                    ['boolean', ['feature-state', 'reached'], false], 1,
                    preview ? 0.7 : 0]
                : ['case', ['boolean', ['feature-state', 'reached'], false], 1, 0.7];
            map.setPaintProperty('stops', 'circle-opacity', circle);
            map.setPaintProperty('stop-numbers', 'icon-opacity', icon);
        },

        clearReached() {
            map.removeFeatureState({ source: 'stops' });
        },

        setHead(point) {
            map.getSource('head').setData({ type: 'FeatureCollection', features: point ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: point } }] : [] });
        },

        ...tileTools(map),

        // Hauteur de la caméra au-dessus du sol rendu sous elle (m) ; négative
        // = caméra dans le relief. MapLibre 5 : position par le transform.
        cameraClearance() {
            if (!map.getTerrain()) return null;
            const transform = map.transform;
            const ground = map.queryTerrainElevation(transform.getCameraLngLat());
            return ground === null || ground === undefined ? null : transform.getCameraAltitude() - ground;
        },
    };
    return api;
}

// Pastille numérotée (image générée, mise en cache par la carte).
// Mise en avant des PF et DNF (lot 6) — la partie statique de la 2D :
// halo (auréole diffuse ou anneau net) autour de la pastille agrandie de
// `grow` %, symbole sur rond blanc en haut à gauche (en bas à gauche pour
// la seconde catégorie d'une étape à la fois PF et DNF), comme
// emphasisHalo/emphasisBadge de parcours_style.mjs. Les effets animés de la
// lecture (jaillissement, onde…) restent propres à la 2D pour l'instant.
const EMPHASIS_GLYPHS = { heart: '♥', star: '★', cross: '✕', question: '?', exclamation: '!' };

// Signature de cache des entrées de mise en avant d'une étape.
function emphasisSignature(stop) {
    return (stop.emphasis || []).map((e) => `${e.kind}${e.mark ? 'm' : ''}${e.symbol}${e.color}${e.halo}${e.grow}`).join('|');
}

// Compose halo, base agrandie et badges dans une toile plus large.
// `baseCanvas`/`ratio` : l'image de base déjà cuite ; `baseRadius` : rayon
// logique de la pastille de base (pour halo et badges, avant `grow`).
// Renvoie null sans mise en avant — l'image de base est alors utilisée.
function composeEmphasis(stop, baseCanvas, ratio, baseRadius) {
    const entries = stop.emphasis || [];
    if (!entries.length) return null;
    const grow = 1 + Math.max(...entries.map((e) => e.grow)) / 100;
    const r = baseRadius * grow;
    const pad = Math.ceil(8 + r * 0.8);
    const half = Math.ceil(r + pad);
    const size = half * 2;
    const canvas = document.createElement('canvas');
    canvas.width = size * ratio;
    canvas.height = size * ratio;
    const ctx = canvas.getContext('2d');
    const cx = size * ratio / 2;
    const cy = cx;
    // Halos d'abord — la pastille les recouvre en partie, comme en 2D.
    for (const entry of entries) {
        if (entry.halo === 'glow') {
            ctx.beginPath();
            ctx.arc(cx, cy, (r + 7) * ratio, 0, Math.PI * 2);
            ctx.globalAlpha = 0.3;
            ctx.fillStyle = entry.color;
            ctx.fill();
            ctx.globalAlpha = 0.55;
            ctx.lineWidth = ratio;
            ctx.strokeStyle = entry.color;
            ctx.stroke();
            ctx.globalAlpha = 1;
        } else if (entry.halo === 'ring') {
            ctx.beginPath();
            ctx.arc(cx, cy, (r + 4) * ratio, 0, Math.PI * 2);
            ctx.globalAlpha = 1;
            ctx.lineWidth = 2.5 * ratio;
            ctx.strokeStyle = entry.color;
            ctx.stroke();
        }
    }
    // Base agrandie de `grow`, centrée.
    const w = baseCanvas.width * grow;
    ctx.drawImage(baseCanvas, cx - w / 2, cy - w / 2, w, w);
    // Badges : rond blanc cerclé de la couleur, symbole au centre — en haut
    // à gauche, en bas à gauche pour la seconde catégorie.
    entries.filter((e) => e.mark).forEach((entry, slot) => {
        const badge = Math.max(5, Math.round(r * 0.55)) * ratio;
        const offset = (r + (badge / ratio) * 0.2) * Math.SQRT1_2 * ratio;
        const bx = cx - offset;
        const by = slot === 1 ? cy + offset : cy - offset;
        ctx.beginPath();
        ctx.arc(bx, by, badge, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 1.2 * ratio;
        ctx.strokeStyle = entry.color;
        ctx.stroke();
        ctx.fillStyle = entry.color;
        ctx.font = `700 ${badge * 1.2}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(EMPHASIS_GLYPHS[entry.symbol] || EMPHASIS_GLYPHS.heart, bx, by + badge * 0.05);
    });
    return { canvas, size };
}

// Pictogramme du type de cache (lot 6) : la case du sprite du thème,
// avec le numéro en petite pastille en haut à droite comme la 2D — un
// arrondi blanc cerclé de la couleur de l'étape. Images cuites à 2× pour la
// densité, dimensionnées à l'écran par `icon-size` comme les pastilles.
// `spriteImg` : la feuille chargée — null tant qu'elle n'est pas arrivée
// (les étapes restent alors des pastilles, re-cuites à son arrivée).
function typeImage(map, stop, spriteImg) {
    // La taille d'icône du thème (`iconPx`, 24 au défaut) est cuite dans
    // l'image : `icon-size` reste celui des pastilles et tout se met à
    // l'échelle ensemble avec la taille des étapes du style.
    const s = Math.max(0.5, (stop.iconPx || 24) / 24);
    const sig = emphasisSignature(stop);
    // L'image cuite dépend de la feuille ET de la case qui y est découpée :
    // sans cette identité dans l'id, `hasImage` renvoyait l'icône cuite du
    // thème précédent après un changement de jeu ou de gabarit de sprite.
    const rect = stop.spriteRect || {};
    const sheet = `${stop.spriteUrl || ''}|${rect.x},${rect.y},${rect.w},${rect.h}`;
    const bare = `t-${sheet}|${stop.spriteKey}-${stop.label || ''}-${stop.fill}-${Math.round(s * 100)}`;
    const id = sig ? `${bare}-${sig}` : bare;
    if (map.hasImage(id)) return id;
    if (!spriteImg) return null;
    const ratio = 2 * (stop.spriteScale || 1);
    // Case de 50 px logiques recadrée ; le numéro en petite pastille en haut
    // à droite comme la 2D — arrondi de la couleur de l'étape, cerclé blanc.
    const W = Math.round(34 * s);
    const H = Math.round(34 * s);
    const canvas = document.createElement('canvas');
    canvas.width = W * ratio;
    canvas.height = H * ratio;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(spriteImg,
        rect.x * (stop.spriteScale || 1), rect.y * (stop.spriteScale || 1), rect.w * (stop.spriteScale || 1), rect.h * (stop.spriteScale || 1),
        0, 2 * s * ratio, 28 * s * ratio, 28 * s * ratio);
    if (stop.label) {
        const r = 7 * s * ratio;
        const cx = 27 * s * ratio;
        const cy = 8 * s * ratio;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = stop.fill;
        ctx.fill();
        ctx.lineWidth = 1.5 * s * ratio;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = stop.text || '#ffffff';
        const digits = String(stop.label).length;
        ctx.font = `700 ${(digits > 2 ? 6 : 8) * s * ratio}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(stop.label), cx, cy + 0.5 * s * ratio);
    }
    const composed = composeEmphasis(stop, canvas, ratio, 14 * s);
    const finalCanvas = composed ? composed.canvas : canvas;
    const finalW = composed ? composed.size * ratio : W * ratio;
    const finalH = composed ? composed.size * ratio : H * ratio;
    map.addImage(id, finalCanvas.getContext('2d').getImageData(0, 0, finalW, finalH), { pixelRatio: ratio });
    return id;
}

// Point vectoriel du thème (`stop.vector`, themeVectorLook de
// survol3d_route.mjs) : cercle ou triangle (pointe en haut, rayon
// circonscrit comme `shape-radius` d'OpenLayers) aux couleurs et contour du
// thème, le numéro en petite pastille en haut à droite comme la 2D
// (themeNumberBadge). Point au centre de l'image : l'ancrage du calque.
function vectorImage(map, stop) {
    const v = stop.vector;
    const sig = emphasisSignature(stop);
    const bare = `v-${v.shape}-${v.radius}-${v.fill || 'none'}-${v.stroke || 'none'}-${v.strokeWidth}`
        + `-${stop.label || ''}-${stop.fill}-${stop.text}-${stop.hollow ? 1 : 0}`;
    const id = sig ? `${bare}-${sig}` : bare;
    if (map.hasImage(id)) return id;
    const ratio = 2;
    const reach = v.radius + v.strokeWidth / 2;
    const badge = stop.label ? 7 : 0;
    const offset = stop.label ? Math.round((reach + badge * 0.45) * Math.SQRT1_2) : 0;
    const half = Math.ceil(Math.max(reach, offset + badge + 1) + 1);
    const size = half * 2 * ratio;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const c = size / 2;
    const r = v.radius * ratio;
    ctx.beginPath();
    if (v.shape === 'triangle') {
        for (let k = 0; k < 3; k++) {
            const angle = -Math.PI / 2 + k * (2 * Math.PI / 3);
            const x = c + r * Math.cos(angle);
            const y = c + r * Math.sin(angle);
            if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
    } else {
        ctx.arc(c, c, r, 0, Math.PI * 2);
    }
    if (v.fill) {
        ctx.fillStyle = v.fill;
        ctx.fill();
    }
    if (v.stroke && v.strokeWidth > 0) {
        ctx.lineJoin = 'round';
        ctx.lineWidth = v.strokeWidth * ratio;
        ctx.strokeStyle = v.stroke;
        ctx.stroke();
    }
    if (stop.label) {
        const bx = c + offset * ratio;
        const by = c - offset * ratio;
        ctx.beginPath();
        ctx.arc(bx, by, badge * ratio, 0, Math.PI * 2);
        ctx.fillStyle = stop.hollow ? '#ffffff' : stop.fill;
        ctx.fill();
        ctx.lineWidth = 1.5 * ratio;
        ctx.strokeStyle = stop.hollow ? stop.fill : '#ffffff';
        ctx.stroke();
        ctx.fillStyle = stop.text || '#ffffff';
        const digits = String(stop.label).length;
        ctx.font = `700 ${(digits > 2 ? 6 : 8) * ratio}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(stop.label), bx, by + 0.5 * ratio);
    }
    const composed = composeEmphasis(stop, canvas, ratio, reach);
    const finalCanvas = composed ? composed.canvas : canvas;
    const finalSize = composed ? composed.size * ratio : size;
    map.addImage(id, finalCanvas.getContext('2d').getImageData(0, 0, finalSize, finalSize), { pixelRatio: ratio });
    return id;
}

function numberImage(map, stop) {
    const sig = emphasisSignature(stop);
    const id = `n-${stop.label}-${stop.fill}-${stop.text}-${stop.hollow ? 1 : 0}${sig ? '-' + sig : ''}`;
    if (map.hasImage(id)) return id;
    const ratio = 2;
    const size = 22 * ratio;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 2 * ratio, 0, Math.PI * 2);
    ctx.fillStyle = stop.hollow ? '#ffffff' : stop.fill;
    ctx.fill();
    ctx.lineWidth = 2 * ratio;
    ctx.strokeStyle = stop.hollow ? stop.fill : '#ffffff';
    ctx.stroke();
    ctx.fillStyle = stop.text;
    const digits = String(stop.label).length;
    ctx.font = `700 ${(digits > 2 ? 8 : 10) * ratio}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(stop.label), size / 2, size / 2 + 0.5 * ratio);
    // Mise en avant : halo, agrandissement et badges composés autour de la
    // pastille — l'ensemble grandit mais la pastille garde sa taille
    // relative, `grow` mis à part.
    const composed = composeEmphasis(stop, canvas, ratio, 9);
    const finalCanvas = composed ? composed.canvas : canvas;
    const finalSize = composed ? composed.size * ratio : size;
    map.addImage(id, finalCanvas.getContext('2d').getImageData(0, 0, finalSize, finalSize), { pixelRatio: ratio });
    return id;
}

// Disque simple d'une étape sans numéro ni pictogramme mais mise en avant —
// sinon elle resterait un cercle du calque, sans halo ni badge.
function dotImage(map, stop) {
    const sig = emphasisSignature(stop);
    const id = `d-${stop.fill}-${sig}`;
    if (map.hasImage(id)) return id;
    const ratio = 2;
    const size = 22 * ratio;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 5 * ratio, 0, Math.PI * 2);
    ctx.fillStyle = stop.fill;
    ctx.fill();
    ctx.lineWidth = 1.5 * ratio;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    const composed = composeEmphasis(stop, canvas, ratio, 5);
    const finalCanvas = composed ? composed.canvas : canvas;
    const finalSize = composed ? composed.size * ratio : size;
    map.addImage(id, finalCanvas.getContext('2d').getImageData(0, 0, finalSize, finalSize), { pixelRatio: ratio });
    return id;
}
