// Tracés prévus d'un parcours (GPX sans heures : Visorando, IGN Rando…,
// parcours_planned.py) : quels trajets les suivent, et par où.
//
// Sans heures, le rattachement est GÉOGRAPHIQUE. Pour chaque journée et
// chaque segment de tracé :
// 1. chaque étape est projetée sur le tracé ; chaque passage du tracé à
//    moins de PLANNED_RADIUS_KM d'elle donne une position candidate (une
//    boucle ou un aller-retour en donnent plusieurs) ;
// 2. une programmation dynamique choisit, étape par étape, un candidat ou
//    aucun, de sorte que les positions de deux étapes consécutives
//    rattachées AVANCENT le long du tracé (ou reculent toutes, tracé dessiné
//    à l'envers : les deux sens sont essayés) — le plus de trajets possible,
//    au plus près du tracé ;
// 3. un trajet entre deux étapes consécutives rattachées prend la portion
//    du tracé entre leurs deux positions : longueur réelle et dénivelé
//    positif (altitude du GPX) ; durée au pas, +1 h par 600 m de montée.
// Plusieurs tracés : chaque trajet garde la portion la plus proche de ses
// étapes. Un trajet dont la portion est absurde (bien plus longue que la
// distance entre ses étapes) n'est pas rattaché.
//
// Priorités (parcours_data.js › rebuild) : trace GPS > retouche du trajet
// (points de passage, tracé à la main) > tracé prévu > itinéraire calculé.
// Un trajet détaché (`plannedOff` de l'ajustement `leg:`) ou en voiture / en
// ligne droite imposée ne le suit pas.
//
// Aucune dépendance au DOM ni à OpenLayers : testé sous Node
// (tests/js/parcours_planned.test.mjs).

import { RECONSTRUCT_DEFAULTS, SOFT_MODES, forcedLegMode, legOverrideKey, softModeOf } from './parcours_reconstruct.mjs';
import { anchorPath, legVia } from './parcours_routing.mjs';

// Distance au-delà de laquelle une étape n'est pas rattachée au tracé.
export const PLANNED_RADIUS_KM = 0.3;
// Portion refusée au-delà de ce détour : longueur sur le tracé >
// FACTOR × distance entre les étapes + EXTRA_KM (aller-retour vers un
// cul-de-sac permis, tour complet d'une boucle refusé).
const DETOUR_FACTOR = 5;
const DETOUR_EXTRA_KM = 2;
// Montée : +1 h par 600 m (règle des randonneurs) ; hystérésis contre le
// bruit d'altitude du modèle de terrain.
export const ASCENT_M_PER_HOUR = 600;
const ASCENT_HYSTERESIS_M = 3;
const EARTH_KM = 6371.0088;
const DEG = Math.PI / 180;

function groundKm(a, b) {
    const dLat = (b[1] - a[1]) * DEG;
    const dLon = (b[0] - a[0]) * DEG;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Polyligne préparée : points, projection locale en km, longueurs cumulées.
function prepare(points) {
    const lat0 = points[0][1] * DEG;
    const k = Math.cos(lat0);
    const xy = points.map((p) => [(p[0] - points[0][0]) * DEG * EARTH_KM * k, (p[1] - points[0][1]) * DEG * EARTH_KM]);
    const cum = [0];
    for (let i = 1; i < points.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    }
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const p of points) {
        minLon = Math.min(minLon, p[0]);
        maxLon = Math.max(maxLon, p[0]);
        minLat = Math.min(minLat, p[1]);
        maxLat = Math.max(maxLat, p[1]);
    }
    return {
        points, xy, cum, bbox: [minLon, minLat, maxLon, maxLat],
        toXY: (p) => [(p[0] - points[0][0]) * DEG * EARTH_KM * k, (p[1] - points[0][1]) * DEG * EARTH_KM],
    };
}

// Index spatial des segments d'une polyligne préparée : grille de cellules
// de CELL_KM dans la projection locale xy (la même que les mesures de
// distance — l'index et la recherche sont cohérents au centimètre près).
// Chaque segment est rangé dans les cellules de sa boîte élargie de
// GRID_MARGIN_KM : tout segment passant à moins de GRID_MARGIN_KM du point
// cherché est inscrit dans la cellule du point, et une recherche n'a à
// mesurer que les segments de cette seule cellule au lieu de balayer toute
// la polyligne — résultat identique, sans l'O(étapes × points du tracé).
// Le modèle est l'index des traces GPS (parcours_tracks.mjs). La marge doit
// couvrir le rayon de recherche : au-delà, repli sur le balayage complet.
// Cellule de 256 m : plus fine, la marge l'inscrirait dans ~50 cellules
// (construction coûteuse) ; plus large, chaque recherche mesurerait les
// branches voisines d'un sentier en lacets. Clés numériques (les indices
// de cellule restent très en-deçà de 32768 pour tout tracé réel) : la
// construction y est deux fois plus rapide qu'avec des chaînes.
const CELL_KM = 0.256;
const GRID_MARGIN_KM = PLANNED_RADIUS_KM + 0.064;
const cellKey = (cx, cy) => (cx + 32768) * 65536 + (cy + 32768);

function buildGrid(line) {
    const grid = new Map();
    // Segments inscrits dans l'ordre de la polyligne : la liste de chaque
    // cellule est triée par indice croissant, comme le balayage complet.
    for (let i = 0; i < line.xy.length - 1; i++) {
        const [ax, ay] = line.xy[i];
        const [bx, by] = line.xy[i + 1];
        const cx1 = Math.floor((Math.min(ax, bx) - GRID_MARGIN_KM) / CELL_KM);
        const cx2 = Math.floor((Math.max(ax, bx) + GRID_MARGIN_KM) / CELL_KM);
        const cy1 = Math.floor((Math.min(ay, by) - GRID_MARGIN_KM) / CELL_KM);
        const cy2 = Math.floor((Math.max(ay, by) + GRID_MARGIN_KM) / CELL_KM);
        for (let cx = cx1; cx <= cx2; cx++) {
            for (let cy = cy1; cy <= cy2; cy++) {
                const key = cellKey(cx, cy);
                let cell = grid.get(key);
                if (!cell) grid.set(key, (cell = []));
                cell.push(i);
            }
        }
    }
    return grid;
}

// Distance du point p (xy) au segment i : { f, d } — la mesure du balayage.
function measureSegment(line, p, i) {
    const [ax, ay] = line.xy[i];
    const [bx, by] = line.xy[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const f = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2)) : 0;
    return { f, d: Math.hypot(ax + f * dx - p[0], ay + f * dy - p[1]) };
}

// Positions candidates d'un point sur une polyligne : un candidat par
// passage à moins de `radiusKm` (suite de segments proches), au plus près.
// [{ pos (km le long du tracé), i (segment), f, d (km) }].
export function candidatesOn(line, point, radiusKm = PLANNED_RADIUS_KM) {
    const p = line.toXY(point);
    const out = [];
    // Chemin indexé : seuls les segments de la cellule du point sont
    // mesurés. Un passage est une suite de segments CONSÉCUTIFS à moins du
    // rayon ; un segment à moins du rayon est forcément inscrit dans la
    // cellule (marge ≥ rayon), et la contiguïté des indices suffit donc à
    // regrouper les passages exactement comme le balayage complet — les
    // segments hors rayon, où qu'ils soient, n'y changent rien.
    if (line.grid && radiusKm <= GRID_MARGIN_KM) {
        const cell = line.grid.get(cellKey(Math.floor(p[0] / CELL_KM), Math.floor(p[1] / CELL_KM)));
        if (!cell) return out;
        let run = null;
        let lastInRun = -1;
        const close = () => {
            if (run) out.push(run);
            run = null;
        };
        for (const i of cell) {
            const { f, d } = measureSegment(line, p, i);
            if (d > radiusKm) continue;
            if (run && i !== lastInRun + 1) close();
            const pos = line.cum[i] + f * (line.cum[i + 1] - line.cum[i]);
            if (!run || d < run.d) run = { pos, i, f, d };
            lastInRun = i;
        }
        close();
        return out;
    }
    let run = null;
    for (let i = 0; i < line.points.length - 1; i++) {
        const { f, d } = measureSegment(line, p, i);
        if (d <= radiusKm) {
            const pos = line.cum[i] + f * (line.cum[i + 1] - line.cum[i]);
            if (!run || d < run.d) run = { pos, i, f, d };
        } else if (run) {
            out.push(run);
            run = null;
        }
    }
    if (run) out.push(run);
    return out;
}

// Point de la polyligne à la position (segment i, fraction f) : [lon, lat,
// ele|null].
function pointAt(line, i, f) {
    const a = line.points[i];
    const b = line.points[Math.min(i + 1, line.points.length - 1)];
    const ele = Number.isFinite(a[2]) && Number.isFinite(b[2]) ? a[2] + (b[2] - a[2]) * f : null;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, ele];
}

// Portion du tracé entre deux candidats (dans le sens de parcours) :
// { path: [[lon, lat]], km, ascentM (null sans altitudes) }.
export function portion(line, from, to) {
    const forward = to.pos >= from.pos;
    const pts = [pointAt(line, from.i, from.f)];
    if (forward) {
        for (let k = from.i + 1; k <= to.i; k++) pts.push(line.points[k]);
    } else {
        for (let k = from.i; k > to.i; k--) pts.push(line.points[k]);
    }
    pts.push(pointAt(line, to.i, to.f));
    let ascent = 0;
    let hasEle = false;
    let base = null;
    for (const p of pts) {
        if (!Number.isFinite(p[2])) continue;
        hasEle = true;
        if (base === null || p[2] < base) base = p[2];
        else if (p[2] - base >= ASCENT_HYSTERESIS_M) {
            ascent += p[2] - base;
            base = p[2];
        }
    }
    const path = [];
    for (const p of pts) {
        const q = [p[0], p[1]];
        const last = path[path.length - 1];
        if (!last || last[0] !== q[0] || last[1] !== q[1]) path.push(q);
    }
    if (path.length === 1) path.push([...path[0]]);
    return { path, km: Math.abs(to.pos - from.pos), ascentM: hasEle ? ascent : null };
}

// Choix des candidats d'une journée sur une polyligne, dans un sens
// (`dir` = 1 : positions croissantes, -1 : décroissantes). Retourne la
// liste des trajets rattachés [{ index (trajet stops[index-1] → stops[index]),
// from, to, score }] et le score total.
function bestSequence(line, stops, cands, dir, radiusKm) {
    const n = stops.length;
    // best[i][c] : meilleur score jusqu'à l'étape i, candidat c (dernier = aucun).
    const best = [];
    const back = [];
    for (let i = 0; i < n; i++) {
        const options = cands[i].length + 1;
        best.push(new Array(options).fill(-Infinity));
        back.push(new Array(options).fill(-1));
        for (let c = 0; c < options; c++) {
            if (i === 0) {
                best[i][c] = 0;
                continue;
            }
            const prevOptions = cands[i - 1].length + 1;
            for (let p = 0; p < prevOptions; p++) {
                if (best[i - 1][p] === -Infinity) continue;
                let gain = 0;
                if (c < cands[i].length && p < cands[i - 1].length) {
                    const a = cands[i - 1][p];
                    const b = cands[i][c];
                    if (dir * (b.pos - a.pos) < 0) continue;      // recule : interdit
                    const along = Math.abs(b.pos - a.pos);
                    const straight = groundKm([stops[i - 1].lon, stops[i - 1].lat], [stops[i].lon, stops[i].lat]);
                    // Portion absurde : pas de trajet entre ces deux-là.
                    gain = along > DETOUR_FACTOR * straight + DETOUR_EXTRA_KM
                        ? -Infinity
                        : 1 + 0.25 * (1 - (a.d + b.d) / (2 * radiusKm));
                }
                const score = best[i - 1][p] + gain;
                if (score > best[i][c]) {
                    best[i][c] = score;
                    back[i][c] = p;
                }
            }
        }
    }
    // Remontée depuis la meilleure fin.
    let c = 0;
    for (let k = 1; k < best[n - 1].length; k++) if (best[n - 1][k] > best[n - 1][c]) c = k;
    const total = best[n - 1][c];
    const legs = [];
    for (let i = n - 1; i > 0; i--) {
        const p = back[i][c];
        if (c < cands[i].length && p >= 0 && p < cands[i - 1].length) {
            const a = cands[i - 1][p];
            const b = cands[i][c];
            legs.push({ index: i, from: a, to: b, score: 1 + 0.25 * (1 - (a.d + b.d) / (2 * radiusKm)) });
        }
        c = p < 0 ? cands[i - 1].length : p;
    }
    return { legs: legs.reverse(), total };
}

// Polylignes préparées, mémoïsées sur l'identité du tableau de points :
// les tracés prévus viennent d'une réponse du serveur et ne sont jamais
// mutés en place — une relecture (envoi ou retrait d'un fichier, changement
// de parcours) remplace `inputs.planned` entièrement (parcours_adjust.mjs ›
// receive). L'identité de l'objet est donc une clé de cache sûre, en
// WeakMap pour être libérée avec lui — aucune invalidation explicite à
// maintenir (le même motif que parcours_plan_features.mjs). Sans ce cache,
// chaque reconstruction — donc chaque geste — paierait la projection, les
// longueurs cumulées et la grille de tous les segments alors que la donnée
// n'a pas bougé.
const preparedCache = new WeakMap();

function preparedLine(points) {
    let line = preparedCache.get(points);
    if (!line) {
        line = prepare(points);
        line.grid = buildGrid(line);
        preparedCache.set(points, line);
    }
    return line;
}

// Trajets qui suivent un tracé prévu : Map « from>to » → { plannedId,
// name, path ([[lon, lat]], du point du tracé le plus proche de l'étape de
// départ à celui de l'arrivée), km, ascentM, snapKm: [départ, arrivée] }.
// `skip` : trajets à ne pas rattacher (portés par une trace GPS).
export function matchPlanned(reconstructed, planned, { skip = new Set(), radiusKm = PLANNED_RADIUS_KM } = {}) {
    const out = new Map();
    const scores = new Map();
    const lines = [];
    for (const route of planned || []) {
        for (const segment of route.segments || []) {
            if (Array.isArray(segment) && segment.length >= 2) lines.push({ route, line: preparedLine(segment) });
        }
    }
    if (!lines.length) return out;
    for (const day of reconstructed?.days || []) {
        const stops = day.stops || [];
        if (stops.length < 2) continue;
        for (const { route, line } of lines) {
            // Étapes hors de l'emprise du tracé (élargie du rayon) : aucun
            // candidat, sans parcourir ses segments — une reconstruction
            // par geste, sur des tracés de milliers de points.
            const [minLon, minLat, maxLon, maxLat] = line.bbox;
            const padLat = radiusKm / 111.195;
            const padLon = padLat / Math.max(0.01, Math.cos(((minLat + maxLat) / 2) * DEG));
            const cands = stops.map((stop) => (Number.isFinite(stop.lon) && Number.isFinite(stop.lat)
                && stop.lon >= minLon - padLon && stop.lon <= maxLon + padLon
                && stop.lat >= minLat - padLat && stop.lat <= maxLat + padLat
                ? candidatesOn(line, [stop.lon, stop.lat], radiusKm) : []));
            if (cands.filter((c) => c.length).length < 2) continue;
            const forward = bestSequence(line, stops, cands, 1, radiusKm);
            const backward = bestSequence(line, stops, cands, -1, radiusKm);
            const chosen = backward.total > forward.total ? backward : forward;
            for (const leg of chosen.legs) {
                const a = stops[leg.index - 1];
                const b = stops[leg.index];
                const key = `${a.key}>${b.key}`;
                if (skip.has(key) || (scores.get(key) ?? -Infinity) >= leg.score) continue;
                scores.set(key, leg.score);
                out.set(key, {
                    plannedId: route.id,
                    name: route.name || '',
                    ...portion(line, leg.from, leg.to),
                    snapKm: [leg.from.d, leg.to.d],
                });
            }
        }
    }
    return out;
}

// Ce que les tracés prévus apportent : { hints: Map « from>to » → {
// minutes, km, mode }, paths: Map « from>to » → [[lon, lat]] (raccordé
// aux étapes), legs: Map « from>to » → { plannedId, name, detached } }.
// `legs` liste aussi les trajets détachés (`plannedOff`) : le panneau du
// trajet propose de le suivre à nouveau. Un trajet à points de passage
// (retouche explicite), ou imposé autrement qu'à pied ou à vélo, n'est pas
// rattaché.
export function plannedEffects(reconstructed, planned, overrides = new Map(), { skip = new Set(), opts = RECONSTRUCT_DEFAULTS } = {}) {
    const hints = new Map();
    const paths = new Map();
    const legs = new Map();
    if (!(planned || []).length) return { hints, paths, legs };
    const softMode = softModeOf(reconstructed?.softMode ?? opts.softMode);
    const stopsByKey = new Map();
    for (const day of reconstructed?.days || []) for (const stop of day.stops || []) stopsByKey.set(stop.key, stop);
    for (const [key, match] of matchPlanned(reconstructed, planned, { skip })) {
        const [fromKey, toKey] = key.split('>');
        const forced = forcedLegMode(overrides, fromKey, toKey);
        // Imposé autrement qu'à pied ou à vélo : le tracé de randonnée ne le
        // concerne pas.
        if (forced && !SOFT_MODES.includes(forced)) continue;
        if (legVia(overrides, fromKey, toKey)) continue;
        const detached = overrides?.get?.(legOverrideKey(fromKey, toKey))?.plannedOff === true;
        legs.set(key, { plannedId: match.plannedId, name: match.name, detached });
        if (detached) continue;
        const a = stopsByKey.get(fromKey);
        const b = stopsByKey.get(toKey);
        if (!a || !b) continue;
        const mode = forced || softMode;
        const kmh = mode === 'bike' ? opts.bikeKmh : opts.walkKmh;
        const { path, offKm } = anchorPath(match.path, [a.lon, a.lat], [b.lon, b.lat]);
        const climb = Number.isFinite(match.ascentM) ? (match.ascentM / ASCENT_M_PER_HOUR) * 60 : 0;
        hints.set(key, {
            minutes: (match.km / kmh) * 60 + climb + (offKm / opts.walkKmh) * 60,
            km: match.km + offKm,
            mode,
        });
        paths.set(key, path);
    }
    return { hints, paths, legs };
}
