// Survol 3D (MyGCFlow_Plan_Survol_3D.md) : la chronologie de la page
// Parcours (buildParcoursTimeline, quanta de temps écran) vue comme une
// source pour la caméra (survol3d_camera.mjs) et comme un trait unique pour
// la carte. Module pur, sans DOM ni moteur de carte.

import { headAt, legCut, reachedIndex } from './parcours_timeline.mjs';
import { paintTextColor, stopEmphasisKinds, stopNumberLabels, stopPaint } from './parcours_style.mjs';
import { spriteKeyFor } from './point_sprite.mjs';

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function legPath(timeline, leg) {
    const a = timeline.stops[leg.from];
    const b = timeline.stops[leg.to];
    return leg.path && leg.path.length >= 2 ? leg.path : [[a.lon, a.lat], [b.lon, b.lat]];
}

// Chronologie aux longitudes DÉROULÉES pour le survol : chaque point est
// choisi au plus près du précédent (±360°) dans l'ordre de lecture —
// référence la première étape. Sans cela, un parcours franchissant le
// méridien 180 (+179 → −179) était lu comme un saut de 358° : le trait
// mesuré et dessiné, l'interpolation de la tête, le cap et la trajectoire
// de la caméra faisaient le tour du monde (constat 2026-12-20). Continuer
// au-delà de ±180 est sans danger : l'interpolation, les longueurs et les
// caps deviennent justes, et MapLibre rend la copie du monde voulue —
// seules les requêtes d'altitude au serveur exigent la forme normalisée
// (refaite dans fetchElevations de parcours_3d.js). Renvoie la chronologie
// d'origine INCHANGÉE (même objet) si rien ne franchit le méridien.
export function unwrapAntimeridian(timeline) {
    const stops = timeline?.stops || [];
    if (!stops.length) return timeline;
    const nearest = (lon, ref) => lon + 360 * Math.round((ref - lon) / 360);
    let touched = false;
    // Étapes d'abord, en ordre d'indice (ordre de lecture du voyage) : la
    // référence court de l'une à la suivante.
    let ref = stops[0].lon;
    const outStops = stops.map((stop, i) => {
        const lon = i ? nearest(stop.lon, ref) : stop.lon;
        ref = lon;
        if (lon !== stop.lon) touched = true;
        return { ...stop, lon };
    });
    // Chemins : continuité le long de chacun, amarrée à son étape de départ
    // — les bouts des chemins coïncident avec les étapes, les chaînes se
    // rejoignent d'elles-mêmes.
    const outLegs = (timeline?.legs || []).map((leg) => {
        if (!Array.isArray(leg.path) || leg.path.length < 2) return leg;
        let anchor = outStops[leg.from]?.lon ?? leg.path[0][0];
        const path = leg.path.map((p) => {
            const lon = nearest(p[0], anchor);
            anchor = lon;
            if (lon !== p[0]) touched = true;
            return [lon, p[1]];
        });
        return { ...leg, path };
    });
    if (!touched) return timeline;
    return { ...timeline, stops: outStops, legs: outLegs };
}

// Trait du parcours : les chemins des trajets mis bout à bout, dans l'ordre
// de lecture (nuits comprises). `legStart[i]` : indice, dans `points`, du
// premier point du trajet i ; `merc` : longueur cumulée en Web Mercator,
// celle que mesure `line-progress` de MapLibre — le trait parcouru se dessine
// par un dégradé coupé à `trailProgressAt`, sans renvoyer la géométrie.
export function timelineTrail(timeline) {
    const points = [];
    const legStart = [];
    const stops = timeline?.stops || [];
    if (stops.length) points.push([stops[0].lon, stops[0].lat]);
    for (const leg of timeline?.legs || []) {
        legStart.push(points.length - 1);
        const path = legPath(timeline, leg);
        for (let k = 1; k < path.length; k++) points.push([path[k][0], path[k][1]]);
    }
    const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -85.05, 85.05) * DEG) / 2));
    const merc = [0];
    for (let i = 1; i < points.length; i++) {
        const dx = (points[i][0] - points[i - 1][0]) * DEG;
        const dy = mercY(points[i][1]) - mercY(points[i - 1][1]);
        merc.push(merc[i - 1] + Math.hypot(dx, dy));
    }
    return { points, legStart, merc, total: merc[merc.length - 1] || 0 };
}

// Part du trait parcourue au quantum fractionnaire `qf` (0..1).
export function trailProgressAt(trail, timeline, qf) {
    if (!(trail.total > 0)) return 0;
    const head = headAt(timeline, qf);
    if (!head) return 0;
    let index;
    let f = 0;
    if (head.leg >= 0) {
        const cut = legCut(timeline.legs[head.leg], head.progress);
        index = trail.legStart[head.leg] + cut.index;
        f = head.progress >= 1 ? 0 : cut.f;
        if (head.progress >= 1) index = (trail.legStart[head.leg + 1] ?? trail.points.length - 1);
    } else {
        const reached = reachedIndex(timeline, qf);
        if (reached <= 0) return 0;
        // Arrivé à l'étape `reached` : au bout du trajet qui y mène.
        index = trail.legStart[reached] ?? trail.points.length - 1;
    }
    index = clamp(index, 0, trail.points.length - 1);
    const a = trail.merc[index];
    const b = trail.merc[Math.min(index + 1, trail.merc.length - 1)];
    return clamp((a + (b - a) * f) / trail.total, 0, 1);
}

// Points dont il faut l'altitude du sol : étapes, puis chemins des trajets
// (sans leur premier point, qui est l'étape de départ).
export function elevationQuery(timeline) {
    const points = [];
    for (const stop of timeline?.stops || []) points.push([stop.lon, stop.lat]);
    for (const leg of timeline?.legs || []) {
        const path = legPath(timeline, leg);
        for (let k = 1; k < path.length; k++) points.push(path[k]);
    }
    return points;
}

// Altitudes réponse de `elevationQuery` → { stops: [m], legs: [[m par point
// du chemin]] } ; une valeur inconnue reprend la plus proche le long du
// parcours (0 si tout manque).
export function elevationTable(timeline, values) {
    const stops = timeline?.stops || [];
    const legs = timeline?.legs || [];
    let k = 0;
    const take = () => {
        const v = values?.[k++];
        return Number.isFinite(v) ? v : null;
    };
    const stopElev = stops.map(() => take());
    const legElev = legs.map((leg) => {
        const path = legPath(timeline, leg);
        const out = [stopElev[leg.from]];
        for (let i = 1; i < path.length; i++) out.push(take());
        return out;
    });
    // Première altitude connue, dans l'ordre de lecture, sans concaténer les
    // chemins : `push(...leg)` dépasse la pile d'appel sur une trace dense.
    let firstKnown = stopElev.find((v) => v !== null);
    if (firstKnown === undefined) {
        for (const leg of legElev) {
            firstKnown = leg.find((v) => v !== null);
            if (firstKnown !== undefined) break;
        }
    }
    firstKnown ??= 0;
    // Comblement des trous dans l'ordre de lecture.
    let last = null;
    const fill = (arr) => arr.map((v) => { if (v !== null) last = v; return v ?? last; });
    for (let i = 0; i < legElev.length; i++) legElev[i] = fill(legElev[i]);
    return {
        stops: stopElev.map((v) => v ?? firstKnown),
        legs: legElev.map((arr) => arr.map((v) => v ?? firstKnown)),
    };
}

// Source de la caméra : position de la tête et altitude du sol sous elle à
// l'instant t (s). `msPerQuantum` : durée d'un quantum à l'écran (le rythme
// de la page). L'intro (vue d'ensemble → première étape) couvre le carton
// d'ouverture, sa descente et l'approche de la première étape. `tailS` :
// pause de fin de la vidéo (secondes, plan de minutage), image figée.
export function timelineSource(timeline, { msPerQuantum = 100, elevations = null, tailS = 0 } = {}) {
    const k = msPerQuantum / 1000;
    const stops = timeline?.stops || [];
    const table = elevations || { stops: stops.map(() => 0), legs: (timeline?.legs || []).map(() => []) };
    return {
        duration: (timeline?.quanta || 0) * k + Math.max(0, tailS || 0),
        tailS: Math.max(0, tailS || 0),
        introEnd: stops.length ? stops[0].q * k : 0,
        msPerQuantum,
        quantumAt: (t) => Math.min(timeline?.quanta || 0, t / k),
        sample(t) {
            const qf = Math.min(timeline?.quanta || 0, t / k);
            const head = headAt(timeline, qf);
            if (!head) return { lon: 0, lat: 0, elev: 0 };
            let elev;
            if (head.leg >= 0) {
                const leg = timeline.legs[head.leg];
                const arr = table.legs[head.leg] || [];
                const { index, f } = legCut(leg, head.progress);
                const a = arr[Math.min(index, arr.length - 1)];
                const b = arr[Math.min(index + 1, arr.length - 1)];
                elev = Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * (head.progress >= 1 ? 1 : f) : (a ?? 0);
            } else {
                elev = table.stops[Math.max(0, reachedIndex(timeline, qf))] ?? 0;
            }
            return { lon: head.lon, lat: head.lat, elev };
        },
    };
}

// Étapes comptées par le verdict « tout en France » : hors lieux et bases,
// qui n'ont pas de pays propre. Sert aussi à savoir si le verdict a du sens
// — sans étape comptée (pas de parcours, parcours de lieux seuls), le repli
// Stadia n'est qu'un défaut, pas un choix géographique (indication du fond
// automatique de la galerie, parcours_3d.js).
export function countedVerdictStops(stops) {
    return (stops || []).filter((s) => s.kind !== 'place' && s.kind !== 'base');
}

// Verdict « tout en France » du fond de carte automatique (vue 3D) : vrai
// si toutes les étapes comptées (hors lieux et bases) DONT LE PAYS EST
// CONNU sont en France, au moins une l'étant. Une étape sans pays — un Lab
// trop éloigné de toute cache pour lui emprunter le sien — ne fait pas
// tomber le verdict : une cache étrangère porte presque toujours son pays,
// elle, et le repli sur Stadia quand aucun pays n'est connu reste
// conservateur.
export function allStopsInFrance(stops) {
    const counted = countedVerdictStops(stops);
    const known = counted.filter((s) => typeof s.country === 'string' && s.country.length > 0);
    return known.length > 0 && known.every((s) => s.country === 'France');
}

// Pastilles des étapes aux couleurs et numéros du thème
// (`points.parcours_style`, normalisé) : [{ lon, lat, fill, hollow, text,
// label }] — sans numéro pour les lieux et les bases.
// `point` : options de points du thème — en rendu « icônes des caches »
// (style.render thème + point.mode 'icone'), les étapes de caches portent la
// clé de leur pictogramme dans le sprite du thème (`spriteKey`, lot 6) au
// lieu de la pastille ; lieux et bases gardent la pastille. Le type lu est
// celui des données (`stop.type`), « Lab Cache » pour les étapes lab —
// même convention que les features WebGL de la lecture 2D.
// En rendu « points vectoriels » (style.render thème + point.mode autre
// qu'icône), elles portent `vector` : la forme, le rayon, les couleurs et
// le contour du thème (themeVectorLook) — le numéro passe en petite pastille
// à côté, comme la 2D. `gcColors` : table type → couleur des couleurs GC
// (modes « gc » du remplissage et du contour).
const CACHE_KINDS = new Set(['find', 'dnf', 'lab']);
export function stopMarkers(timeline, ordered, style, point = null, gcColors = null) {
    const labels = stopNumberLabels(ordered, style.numbers);
    const icons = style?.render === 'theme' && point?.mode === 'icone' && point?.sprite?.map ? point : null;
    const vectors = style?.render === 'theme' && point && point.mode !== 'icone' ? point : null;
    return (timeline?.stops || []).map((stop) => {
        const paint = stopPaint(stop, style, { dayIndex: stop.day });
        const marker = {
            key: stop.key, lon: stop.lon, lat: stop.lat, fill: paint.fill, hollow: paint.hollow,
            text: paintTextColor(paint), label: labels.get(stop.key) || null,
        };
        // Mise en avant des PF et DNF (lot 6) : entrées effectives de
        // `style.emphasis` pour les catégories de l'étape — symbole, halo et
        // agrandissement cuits dans son image par survol3d_map.js. Une
        // catégorie sans aucun rendu visible (ni marque, ni halo, ni
        // agrandissement) n'y figure pas.
        const emphasis = [];
        for (const kind of stopEmphasisKinds(stop)) {
            const entry = style?.emphasis?.[kind];
            if (!entry) continue;
            const grow = Math.max(0, Number(entry.grow) || 0);
            if (entry.mark !== true && entry.halo !== 'glow' && entry.halo !== 'ring' && grow === 0) continue;
            emphasis.push({
                kind, mark: entry.mark === true, symbol: entry.symbol || 'heart',
                color: entry.color || '#e03131', halo: entry.halo || 'none', grow,
            });
        }
        if (emphasis.length) marker.emphasis = emphasis;
        if (icons && CACHE_KINDS.has(stop.kind)) {
            const type = stop.kind === 'lab' ? 'Lab Cache' : (stop.type || '');
            const spriteKey = spriteKeyFor(type, icons.iconSet);
            if (spriteKey && icons.sprite.map[spriteKey]) {
                const dense = typeof window !== 'undefined' && window.devicePixelRatio >= 2 && icons.sprite.url2x;
                marker.spriteKey = spriteKey;
                marker.spriteRect = icons.sprite.map[spriteKey];
                marker.spriteUrl = dense ? icons.sprite.url2x : icons.sprite.url;
                marker.spriteScale = dense ? 2 : 1;
                marker.iconPx = Math.max(1, parseInt(icons.iconSize, 10) || 24);
            }
        } else if (vectors && CACHE_KINDS.has(stop.kind)) {
            const type = stop.kind === 'lab' ? 'Lab Cache' : (stop.type || '');
            marker.vector = themeVectorLook(vectors, type, gcColors);
        }
        return marker;
    });
}

// Point vectoriel du thème pour une cache de type `type`, mêmes règles que
// buildPointStyle (point_webgl_style.js) : rayon `center.size` (3 à défaut),
// contour de `border.size / 5` px (aucun en mode « none » ou à 0),
// couleurs « gc » (par type, noir à défaut), « fix » (rouge / noir à défaut)
// ou « none » (null : transparent). Forme : cercle ou triangle.
export function themeVectorLook(point, type, gcColors = null) {
    const center = point?.center || {};
    const border = point?.border || {};
    const byType = (fallback) => (gcColors && typeof gcColors[type] === 'string' ? gcColors[type] : fallback);
    const paint = (mode, fixed, fallback) => {
        if (mode === 'none') return null;
        if (mode === 'gc') return byType('#000000');
        return typeof fixed === 'string' && fixed ? fixed : fallback;
    };
    const borderSize = Math.max(0, parseInt(border.size, 10) || 0);
    const strokeWidth = border.mode === 'none' || borderSize === 0 ? 0 : borderSize / 5;
    return {
        shape: point?.shape === 'triangle' ? 'triangle' : 'circle',
        radius: Math.max(1, parseInt(center.size, 10) || 3),
        fill: paint(center.mode, center.color, '#FF0000'),
        stroke: strokeWidth > 0 ? paint(border.mode, border.color, '#000000') : null,
        strokeWidth,
    };
}
