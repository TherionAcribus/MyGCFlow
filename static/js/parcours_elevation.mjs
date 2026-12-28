// Profil d'altitude de la page Parcours (docs/parcours.md § Altitudes) : les
// trajets à pied et à vélo de la chronologie, échantillonnés tous les
// ~30 m, reçoivent l'altitude du terrain (elevation.py, tuiles Terrarium) ;
// ce module en tire le profil (altitude en fonction de la distance), les
// dénivelés cumulés et la position de la tête de lecture.
//
// Seuls les trajets « doux » entrent dans le profil : un trajet en voiture
// ou en avion écraserait l'axe, et ni la nuit ni la route ne disent ce qui
// a été gravi. Entre deux trajets doux séparés par l'un d'eux, le profil
// fait une COUPURE (`breaks`) : la distance reprend où elle s'était
// arrêtée, l'écart d'altitude n'est compté ni en montée ni en descente.
//
// Module pur (testé par tests/js/parcours_elevation.test.mjs) : ni DOM ni
// index.js dans sa chaîne d'imports.

import { isPlainNight, legIndexAt, reachedIndex, stateAt } from './parcours_timeline.mjs';
import { parcoursLegModes } from './parcours_stats.mjs';

// Pas d'échantillonnage (km) : la résolution du modèle de terrain (~30 m).
export const ELEVATION_STEP_KM = 0.03;
// Plafond par trajet : un très long trajet est échantillonné plus large.
export const ELEVATION_MAX_SAMPLES_PER_LEG = 2000;
// Modes des trajets du profil.
export const ELEVATION_MODES = Object.freeze(['walk', 'bike']);
// Ce qui nomme une coupure du profil, du plus faible au plus fort.
const BREAK_RANK = Object.freeze(['night', 'car', 'train', 'ferry', 'plane']);
// Lissage (moyenne glissante, en échantillons) puis seuil d'hystérésis des
// dénivelés (m) : le bruit du modèle de terrain ne s'additionne pas en
// montée fictive — même seuil que les tracés prévus (parcours_planned.py).
export const ELEVATION_SMOOTH_WINDOW = 5;
export const ELEVATION_HYSTERESIS_M = 3;

const DEG = Math.PI / 180;

function distanceKm(a, b) {
    const dLat = (b[1] - a[1]) * DEG;
    const dLon = (b[0] - a[0]) * DEG;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Trajets du profil (index dans `timeline.legs`), dans l'ordre : ni nuit, ni
// mode motorisé.
export function elevationLegIndexes(timeline) {
    const legs = timeline?.legs || [];
    const modes = parcoursLegModes(timeline);
    const out = [];
    for (let i = 0; i < legs.length; i++) {
        if (!legs[i].night && ELEVATION_MODES.includes(modes[i])) out.push(i);
    }
    return out;
}

function legPath(timeline, i) {
    const leg = timeline.legs[i];
    if (Array.isArray(leg.path) && leg.path.length >= 2) return leg.path;
    const a = timeline.stops[leg.from];
    const b = timeline.stops[leg.to];
    return [[Number(a.lon), Number(a.lat)], [Number(b.lon), Number(b.lat)]];
}

// Signature d'un trajet pour le cache des altitudes : ses deux étapes et la
// forme de son chemin — TOUS ses points, condensés en une empreinte. Bouts,
// compte et longueur ne suffisent pas : deux chemins différents entre les
// mêmes étapes (détour, point de passage déplacé, miroir de même longueur)
// partageaient le profil — les altitudes de l'un étaient servies à l'autre
// (constat 2026-12-20). Deux canaux de mélangeurs distincts : les collisions
// fortuites sont négligeables à l'échelle du cache. Une chronologie
// reconstruite (rythme, photos, ajustement ailleurs) garde les altitudes
// des trajets inchangés.
export function elevationLegSignature(timeline, i) {
    const leg = timeline.legs[i];
    const path = legPath(timeline, i);
    const key = (k) => timeline.stops[k]?.key ?? k;
    const r = (v) => Math.round(Number(v) * 1e5);
    let h1 = 0;
    let h2 = 0;
    for (const p of path) {
        h1 = (h1 * 31 + r(p[0])) | 0;
        h1 = (h1 * 31 + r(p[1])) | 0;
        h2 = (h2 * 1299709 + r(p[0]) * 3 + r(p[1])) | 0;
    }
    return `${key(leg.from)}>${key(leg.to)}|${path.length}|${h1.toString(36)},${h2.toString(36)}`;
}

// Échantillons d'un trajet : `points` ([lon, lat], départ et arrivée compris)
// et `d` (km depuis le départ, le long du chemin).
export function sampleElevationLeg(timeline, i) {
    const path = legPath(timeline, i);
    const cum = [0];
    for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + distanceKm(path[k - 1], path[k]));
    const total = cum[cum.length - 1];
    const step = Math.max(ELEVATION_STEP_KM, total / (ELEVATION_MAX_SAMPLES_PER_LEG - 1));
    const n = total > 0 ? Math.max(1, Math.ceil(total / step)) : 0;
    const points = [];
    const d = [];
    let seg = 0;
    for (let s = 0; s <= n; s++) {
        const target = n ? Math.min(total, (s * total) / n) : 0;
        while (seg < path.length - 2 && cum[seg + 1] < target) seg++;
        const span = cum[seg + 1] - cum[seg];
        const f = span > 0 ? Math.min(1, Math.max(0, (target - cum[seg]) / span)) : 0;
        const a = path[seg];
        const b = path[Math.min(seg + 1, path.length - 1)];
        points.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
        d.push(target);
    }
    return { points, d, km: total };
}

// Moyenne glissante centrée, valeurs manquantes (null) ignorées et gardées.
// La fenêtre se resserre aux bords (toujours symétrique) : les extrémités
// d'un trajet gardent leur altitude, une pente régulière reste exacte.
function smooth(values, window) {
    const half = Math.floor(window / 2);
    return values.map((v, i) => {
        if (!Number.isFinite(v)) return null;
        const h = Math.min(half, i, values.length - 1 - i);
        let sum = 0;
        let n = 0;
        for (let k = i - h; k <= i + h; k++) {
            if (Number.isFinite(values[k])) {
                sum += values[k];
                n++;
            }
        }
        return sum / n;
    });
}

// Profil d'altitude de la chronologie. `elevationsOf(legIndex)` : altitudes
// (m ou null) alignées sur sampleElevationLeg, ou null si elles manquent
// encore. Renvoie :
//   points : [{ d (km du profil), e (m, lissée, ou null) }],
//   legs : [{ index, d0, d1, start, end (indices dans points), missing }],
//   breaks : [{ d, mode }] — coupures (trajet motorisé ou nuit entre deux
//   trajets doux), days : [{ d, day }] — début de chaque journée sur l'axe,
//   ascentAt / descentAt / maxAt / minAt : cumuls par point (Float64Array),
//   km, ascent, descent, min, max (null sans altitude), pending (trajets
//   sans altitudes), missing (points sans altitude).
export function buildElevationProfile(timeline, elevationsOf) {
    const indexes = elevationLegIndexes(timeline);
    const modes = parcoursLegModes(timeline);
    const points = [];
    const legs = [];
    const breaks = [];
    const days = [];
    let d0 = 0;
    let pending = 0;
    let missing = 0;
    let previous = -1;
    let lastDay = -1;
    for (const index of indexes) {
        const leg = timeline.legs[index];
        const sample = sampleElevationLeg(timeline, index);
        const raw = elevationsOf(index);
        if (!Array.isArray(raw) || raw.length !== sample.d.length) pending++;
        const breakBefore = previous >= 0 && index !== previous + 1;
        if (breakBefore) {
            // Trajets intermédiaires hors profil : le plus « fort » nomme la
            // coupure (avion > ferry > train > voiture > nuit).
            let mode = 'night';
            for (let k = previous + 1; k < index; k++) {
                const m = isPlainNight(timeline.legs[k]) ? 'night' : modes[k];
                if (BREAK_RANK.indexOf(m) > BREAK_RANK.indexOf(mode)) mode = m;
            }
            breaks.push({ d: d0, mode });
        }
        const day = timeline.stops[leg.from]?.day ?? 0;
        if (day !== lastDay) {
            days.push({ d: d0, day });
            lastDay = day;
        }
        const values = Array.isArray(raw) && raw.length === sample.d.length
            ? raw.map((v) => (Number.isFinite(v) ? v : null))
            : sample.d.map(() => null);
        const smoothed = smooth(values, ELEVATION_SMOOTH_WINDOW);
        const start = points.length;
        let legMissing = 0;
        for (let s = 0; s < sample.d.length; s++) {
            if (smoothed[s] === null) legMissing++;
            points.push({ d: d0 + sample.d[s], e: smoothed[s] });
        }
        missing += legMissing;
        legs.push({ index, d0, d1: d0 + sample.km, start, end: points.length - 1, missing: legMissing, breakBefore });
        d0 += sample.km;
        previous = index;
    }
    // Cumuls : hystérésis remise à zéro à chaque coupure (l'écart entre deux
    // trajets doux n'est pas gravi).
    const n = points.length;
    const ascentAt = new Float64Array(n);
    const descentAt = new Float64Array(n);
    const maxAt = new Float64Array(n).fill(Number.NaN);
    const minAt = new Float64Array(n).fill(Number.NaN);
    let ascent = 0;
    let descent = 0;
    let max = -Infinity;
    let min = Infinity;
    let low = null;
    let high = null;
    for (const leg of legs) {
        if (leg.breakBefore) {
            low = null;
            high = null;
        }
        for (let i = leg.start; i <= leg.end; i++) {
            const e = points[i].e;
            if (e !== null) {
                if (low === null || e < low) low = e;
                else if (e - low >= ELEVATION_HYSTERESIS_M) {
                    ascent += e - low;
                    low = e;
                }
                if (high === null || e > high) high = e;
                else if (high - e >= ELEVATION_HYSTERESIS_M) {
                    descent += high - e;
                    high = e;
                }
                if (e > max) max = e;
                if (e < min) min = e;
            }
            ascentAt[i] = ascent;
            descentAt[i] = descent;
            maxAt[i] = Number.isFinite(max) ? max : Number.NaN;
            minAt[i] = Number.isFinite(min) ? min : Number.NaN;
        }
    }
    return {
        points, legs, breaks, days, ascentAt, descentAt, maxAt, minAt,
        km: d0,
        ascent,
        descent,
        min: Number.isFinite(min) ? min : null,
        max: Number.isFinite(max) ? max : null,
        pending,
        missing,
    };
}

// Dernier point du trajet `leg` du profil à la distance `d` ou avant.
function pointIndexAt(profile, leg, d) {
    const pts = profile.points;
    let lo = leg.start;
    let hi = leg.end;
    let found = leg.start;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (pts[mid].d <= d) {
            found = mid;
            lo = mid + 1;
        } else hi = mid - 1;
    }
    return found;
}

// Profil vide (aucun trajet doux) ?
export function elevationProfileEmpty(profile) {
    return !profile || profile.points.length === 0;
}

// Position de la tête sur le profil à `qf` (quanta ; Infinity : fin du
// parcours) : { d, e (altitude, null si inconnue ou hors d'un trajet doux et
// de ses étapes), curve (altitude du profil à `d`, où se pose la tête du
// dessin), moving (sur un trajet du profil), ascent, descent, max,
// min (cumuls jusque-là) }. Avant le premier trajet doux : d = 0, cumuls
// nuls ; sur un trajet motorisé ou de nuit, la tête attend au bout du
// dernier trajet doux.
export function elevationPositionAt(profile, timeline, qf = Infinity) {
    if (elevationProfileEmpty(profile)) return null;
    const legs = profile.legs;
    let k = -1;
    let d = 0;
    let moving = false;
    let here = false;
    if (!Number.isFinite(qf)) {
        k = legs.length - 1;
        d = profile.km;
        here = true;
    } else {
        const li = legIndexAt(timeline, qf);
        const current = li >= 0 ? legs.findIndex((leg) => leg.index === li) : -1;
        if (current >= 0) {
            const leg = timeline.legs[li];
            const from = timeline.stops[leg.from]?.km ?? 0;
            const at = stateAt(timeline, qf)?.km ?? from;
            const f = leg.km > 0 ? Math.min(1, Math.max(0, (at - from) / leg.km)) : 1;
            k = current;
            d = legs[k].d0 + f * (legs[k].d1 - legs[k].d0);
            moving = true;
            here = true;
        } else {
            // Dernier trajet doux achevé : celui qui mène à une étape atteinte.
            const reached = li >= 0 ? timeline.legs[li].from : reachedIndex(timeline, qf);
            for (let j = legs.length - 1; j >= 0; j--) {
                if (timeline.legs[legs[j].index].to <= reached) {
                    k = j;
                    break;
                }
            }
            if (k >= 0) {
                d = legs[k].d1;
                // Toujours à l'étape d'arrivée de ce trajet (pas repartie en
                // voiture ni dans la nuit) : son altitude est connue.
                here = li < 0 && timeline.legs[legs[k].index].to === reached;
            } else if (li < 0 && legs.length && timeline.legs[legs[0].index].from === reached) {
                // Au départ du premier trajet doux.
                k = 0;
                here = true;
            }
        }
    }
    if (k < 0) {
        const first = profile.points.find((pt) => pt.e !== null);
        return { d, e: null, curve: first ? first.e : null, moving, ascent: 0, descent: 0, max: null, min: null };
    }
    const leg = legs[k];
    const i = pointIndexAt(profile, leg, d);
    const pts = profile.points;
    let e = pts[i].e;
    if (i < leg.end && e !== null && pts[i + 1].e !== null && pts[i + 1].d > pts[i].d) {
        e += (pts[i + 1].e - e) * Math.min(1, Math.max(0, (d - pts[i].d) / (pts[i + 1].d - pts[i].d)));
    }
    const known = (v) => (Number.isFinite(v) ? v : null);
    return {
        d,
        e: here ? e : null,
        curve: e,
        moving,
        ascent: profile.ascentAt[i],
        descent: profile.descentAt[i],
        max: known(profile.maxAt[i]),
        min: known(profile.minAt[i]),
    };
}

// Points à demander au serveur pour les trajets sans altitudes, regroupés
// en lots de `maxPoints` au plus (un trajet n'est jamais coupé, sauf s'il
// dépasse seul le plafond — il part alors seul) : [{ legs: [{ index,
// signature, count }], points }].
export function elevationRequests(timeline, hasLeg, maxPoints = 20000) {
    const batches = [];
    let current = null;
    for (const index of elevationLegIndexes(timeline)) {
        const signature = elevationLegSignature(timeline, index);
        if (hasLeg(signature)) continue;
        const { points } = sampleElevationLeg(timeline, index);
        if (!current || (current.points.length + points.length > maxPoints && current.points.length)) {
            current = { legs: [], points: [] };
            batches.push(current);
        }
        current.legs.push({ index, signature, count: points.length });
        current.points.push(...points);
    }
    return batches;
}
