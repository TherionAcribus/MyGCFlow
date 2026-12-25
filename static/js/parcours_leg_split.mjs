// Répartition des retouches d'un trajet brisé par un réordonnancement.
//
// Un ajustement « leg:<départ>><arrivée> » ne vit que tant que ses deux
// étapes sont consécutives. Quand une étape s'insère entre elles (ou que
// leur ordre s'inverse), ce module calcule les ajustements des trajets qui
// la remplacent : le mode imposé et le détachement du tracé prévu sont
// reportés sur toute la chaîne, et chaque point de passage rejoint le
// nouveau trajet qui couvre sa portion de l'ancien parcours.
//
// Deux chaînes peuvent se recouvrir (transposition de deux étapes aux
// modes distincts : la longue chaîne de l'une couvre le segment de
// l'autre) : le mode de la chaîne la plus courte prime — la répartition
// la plus directe, la moins spéculative. Sans cela, le mode du premier
// ajustement lu s'imposait partout et l'autre disparaissait (un échange
// voiture/vélo rendait tout à la voiture).
//
// Méthode retenue : projection sur le chemin parcouru avant le geste quand
// il est connu (trace, itinéraire ou ligne brisée), sinon sur la polyligne
// de contrôle départ → points de passage → arrivée. La position projetée de
// chaque étape insérée découpe l'ancien chemin ; un point est affecté au
// nouveau trajet dont l'intervalle le contient (ou en est le plus proche).
// Cette méthode ne dépend ni du DOM ni d'OpenLayers et reste déterministe
// quand l'étape insérée est avant le départ, après l'arrivée, ou dans le
// désordre géographique. Aucune dépendance au DOM : testé sous Node.
import { LEG_KEY_PREFIX, legOverrideKey } from './parcours_reconstruct.mjs';
import { MAX_VIA_POINTS } from './parcours_via.mjs';

const EPS = 1e-9;
// Plafond partagé côté client (parcours_via.mjs), aligné sur le serveur :
// une collision de répartitions ne doit jamais produire un patch refusé.

export function parseLegOverrideKey(key) {
    if (typeof key !== 'string' || !key.startsWith(LEG_KEY_PREFIX)) return null;
    const parts = key.slice(LEG_KEY_PREFIX.length).split('>');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    return { from: parts[0], to: parts[1] };
}

function validPoint(point) {
    return Array.isArray(point) && point.length >= 2
        && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

function copyVia(point) {
    return validPoint(point) ? point.slice(0, 3) : null;
}

function stopName(stop) {
    return stop?.name || stop?.code || stop?.key || '';
}

// Index des étapes reconstruites : première occurrence de chaque clé, jour
// par jour. Les clés sont uniques en pratique ; la première occurrence évite
// qu'un doublon accidentel ne fasse disparaître la chaîne.
function indexOrdered(ordered) {
    const days = [];
    const positions = new Map();
    for (const day of Array.isArray(ordered?.days) ? ordered.days : []) {
        const stops = (Array.isArray(day?.stops) ? day.stops : [])
            .filter((stop) => typeof stop?.key === 'string' && Number.isFinite(stop.lon) && Number.isFinite(stop.lat));
        const entry = { date: day?.date || '', stops };
        days.push(entry);
        stops.forEach((stop, index) => {
            if (!positions.has(stop.key)) positions.set(stop.key, { day: entry, index, stop });
        });
    }
    return { days, positions };
}

// Position exacte « from immédiatement suivi de to », ou null.
function adjacentIn(indexed, from, to) {
    for (const day of indexed.days) {
        const a = day.stops.findIndex((stop) => stop.key === from);
        if (a < 0) continue;
        const b = day.stops.findIndex((stop) => stop.key === to);
        if (b === a + 1) return { day, fromIndex: a, toIndex: b };
    }
    return null;
}

// Coordonnées planes locales (degrés, longitude compressée par la latitude) :
// suffisant pour comparer des positions le long d'un trajet, sans projection
// OpenLayers. L'antiméridien n'est pas traité : les parcours qui le franchissent
// retombent sur une répartition au plus proche, sans erreur.
function preparePath(points) {
    const path = (Array.isArray(points) ? points : []).filter(validPoint).map((p) => [p[0], p[1]]);
    if (path.length < 2) return null;
    const lat0 = path.reduce((sum, p) => sum + p[1], 0) / path.length;
    const scale = Math.max(0.2, Math.cos(lat0 * Math.PI / 180));
    const xy = path.map((p) => [p[0] * scale, p[1]]);
    const cumulative = [0];
    let total = 0;
    for (let i = 1; i < xy.length; i++) {
        total += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
        cumulative.push(total);
    }
    if (total <= EPS) return null;
    return { xy, cumulative, total, scale };
}

// Distance parcourue sur le chemin jusqu'au point de celui-ci le plus proche
// de `point` ([lon, lat], dans le même référentiel local que preparePath).
function projectOnPath(prepared, point) {
    if (!validPoint(point)) return 0;
    const p = [point[0] * prepared.scale, point[1]];
    let bestDist2 = Infinity;
    let bestAlong = 0;
    for (let i = 0; i < prepared.xy.length - 1; i++) {
        const a = prepared.xy[i];
        const b = prepared.xy[i + 1];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        const f = len2 > EPS ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
        const x = a[0] + f * dx - p[0];
        const y = a[1] + f * dy - p[1];
        const dist2 = x * x + y * y;
        if (dist2 < bestDist2 - EPS) {
            bestDist2 = dist2;
            bestAlong = prepared.cumulative[i] + Math.sqrt(len2) * f;
        }
    }
    return bestAlong;
}

// Rang de l'intervalle [borne i, borne i + 1] qui contient `position`, ou le
// plus proche quand les bornes ne sont pas monotones (étapes insérées dans un
// ordre différent de leur position sur l'ancien trajet). Les intervalles
// peuvent se recouvrir quand la nouvelle chaîne revient en arrière : le premier
// gagne, car le marcheur y passe avant et le trajet de retour ne duplique pas
// le point. À égalité, le premier gagne aussi : un point projeté exactement
// sur l'étape insérée reste sur le trajet qui y arrive.
function intervalIndex(boundaries, position) {
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < boundaries.length - 1; i++) {
        const low = Math.min(boundaries[i], boundaries[i + 1]);
        const high = Math.max(boundaries[i], boundaries[i + 1]);
        const distance = position < low ? low - position
            : position > high ? position - high : 0;
        if (distance < bestDistance - EPS) {
            bestDistance = distance;
            best = i;
        }
    }
    return best;
}

// Répartit les points orientés de `via` sur les trajets consécutifs de
// `chain` (étapes reconstruites, dans le sens de marche). `reference` est le
// chemin orienté de l'ancien trajet ; à défaut, la polyligne de contrôle.
function distributeVia(chain, via, reference) {
    const legCount = chain.length - 1;
    const buckets = Array.from({ length: legCount }, () => []);
    if (!via.length || legCount <= 0) return buckets;
    const control = [[chain[0].lon, chain[0].lat], ...via.map((p) => [p[0], p[1]]), [chain[chain.length - 1].lon, chain[chain.length - 1].lat]];
    const prepared = preparePath(reference) || preparePath(control);
    if (!prepared) {
        // Extrémités confondues : aucune géométrie ne permet de trancher. Le
        // premier trajet garde les points plutôt que de les perdre.
        buckets[0].push(...via.map((p) => copyVia(p)));
        return buckets;
    }
    const boundaries = chain.map((stop, index) => {
        if (index === 0) return 0;
        if (index === chain.length - 1) return prepared.total;
        return projectOnPath(prepared, [stop.lon, stop.lat]);
    });
    via.forEach((point) => {
        const position = projectOnPath(prepared, [point[0], point[1]]);
        buckets[intervalIndex(boundaries, position)].push(copyVia(point));
    });
    // Un intervalle dont la borne d'arrivée est en amont de sa borne de départ
    // est parcouru à rebours de l'ancien chemin : ses points suivent ce sens.
    for (let i = 0; i < legCount; i++) {
        if (boundaries[i + 1] < boundaries[i] - EPS) buckets[i].reverse();
    }
    return buckets;
}

function hasLegRetouch(row) {
    return (Array.isArray(row?.via) && row.via.length > 0)
        || typeof row?.legMode === 'string'
        || row?.plannedOff === true;
}

// Calcule la répartition des ajustements de trajets brisés entre deux
// reconstructions. Entrées :
// - beforeOrdered / afterOrdered : `ordered` avant/après le geste ;
// - overrides : lignes d'ajustements avant le geste ;
// - paths : Map « from>to » → chemin avant le geste (facultative) ;
// - ignoreKeys : clés « leg: » explicitement modifiées par le même patch
//   (réinitialisation, effacement) — elles ne sont jamais ressuscitées.
// Retourne { removals, patches, reports } : `removals` liste les clés
// d'origine à vider, `patches` les seuls champs de trajet des nouvelles clés.
export function redistributeBrokenLegs(beforeOrdered, afterOrdered, overrides, {
    paths = new Map(), ignoreKeys = new Set(),
} = {}) {
    const before = indexOrdered(beforeOrdered);
    const after = indexOrdered(afterOrdered);
    const removals = [];
    const reports = [];
    const targets = new Map();

    for (const row of Array.isArray(overrides) ? overrides : []) {
        const parsed = parseLegOverrideKey(row?.key);
        if (!parsed || ignoreKeys.has(row.key) || !hasLegRetouch(row)) continue;
        const beforeLeg = adjacentIn(before, parsed.from, parsed.to);
        if (!beforeLeg) continue;                 // déjà orphelin : ne pas y toucher ici
        if (adjacentIn(after, parsed.from, parsed.to)) continue; // toujours le même trajet

        const report = {
            key: row.key,
            from: parsed.from,
            to: parsed.to,
            fromName: stopName(beforeLeg.day.stops[beforeLeg.fromIndex]),
            toName: stopName(beforeLeg.day.stops[beforeLeg.toIndex]),
            viaCount: Array.isArray(row.via) ? row.via.filter(validPoint).length : 0,
            mode: typeof row.legMode === 'string' ? row.legMode : null,
            plannedOff: row.plannedOff === true,
            dropped: false,
            targets: [],
        };
        reports.push(report);
        removals.push(row.key);

        const a = after.positions.get(parsed.from);
        const b = after.positions.get(parsed.to);
        if (!a || !b || a.day !== b.day || a.index === b.index) {
            report.dropped = true;
            continue;
        }

        // La chaîne de remplacement suit le sens de marche après le geste. Si
        // l'ordre des extrémités s'est inversé, on raisonne sur le trajet
        // retourné : les points sont lus de l'ancienne arrivée vers l'ancien
        // départ, puis affectés comme dans le sens direct.
        const reversed = b.index < a.index;
        const first = reversed ? b : a;
        const last = reversed ? a : b;
        const chain = first.day.stops.slice(first.index, last.index + 1);
        if (chain.length < 2) {
            report.dropped = true;
            continue;
        }
        const rawVia = (Array.isArray(row.via) ? row.via : []).map(copyVia).filter(Boolean);
        const orientedVia = reversed ? [...rawVia].reverse() : rawVia;
        const startStop = reversed ? beforeLeg.day.stops[beforeLeg.toIndex] : beforeLeg.day.stops[beforeLeg.fromIndex];
        const endStop = reversed ? beforeLeg.day.stops[beforeLeg.fromIndex] : beforeLeg.day.stops[beforeLeg.toIndex];
        const control = [[startStop.lon, startStop.lat], ...orientedVia.map((p) => [p[0], p[1]]), [endStop.lon, endStop.lat]];
        const rawPath = paths instanceof Map ? paths.get(`${parsed.from}>${parsed.to}`) : null;
        const orientedPath = Array.isArray(rawPath) && reversed ? [...rawPath].reverse() : rawPath;
        const reference = preparePath(orientedPath) ? orientedPath : control;
        const buckets = distributeVia(chain, orientedVia, reference);

        const legCount = chain.length - 1;
        for (let i = 0; i < legCount; i++) {
            const key = legOverrideKey(chain[i].key, chain[i + 1].key);
            report.targets.push(key);
            let target = targets.get(key);
            if (!target) {
                target = { key, via: [], legMode: null, plannedOff: false, modeChain: Infinity };
                targets.set(key, target);
            }
            target.via.push(...buckets[i]);
            // Conflit de modes sur un même segment : la chaîne la plus
            // courte prime — sa répartition est la plus directe. À
            // longueur égale, le premier lu garde la main (déterministe).
            if (report.mode !== null && (target.legMode === null || legCount < target.modeChain)) {
                target.legMode = report.mode;
                target.modeChain = legCount;
            }
            target.plannedOff ||= report.plannedOff;
        }
    }

    const patches = [...targets.values()].map((target) => ({
        key: target.key,
        legMode: target.legMode,
        via: target.via.length ? target.via.slice(0, MAX_VIA_POINTS).map((p) => copyVia(p)) : null,
        plannedOff: target.plannedOff ? true : null,
    }));
    return { removals, patches, reports };
}
