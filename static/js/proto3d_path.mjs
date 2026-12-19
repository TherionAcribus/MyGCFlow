// Prototype du survol 3D (docs/notes/survol-3d.md) : géométrie, minutage et
// caméra, sans DOM ni moteur de carte — testé sous Node
// (tests/js/proto3d_path.test.mjs).
//
// Entrée : le parcours reconstruit par reconstructWithEvidence
// (parcours_tracks.mjs) et les chemins des trajets (traces GPS, sinon ligne
// droite). Sortie : une polyligne unique, les étapes repérées par leur
// distance cumulée, un minutage de lecture et une caméra qui suit la tête.

import { groundDistanceKm } from './travel_trail.mjs';

const DEG = Math.PI / 180;

// Caméra, mesures et éclairage : survol3d_camera.mjs (module définitif),
// réexportés pour la page du prototype.
import { angleDelta, clamp, smoothstep } from './survol3d_camera.mjs';

export * from './survol3d_camera.mjs';

// Cap (degrés, 0 = nord, sens horaire) de a vers b, [lon, lat].
export function bearingDeg(a, b) {
    const φ1 = a[1] * DEG;
    const φ2 = b[1] * DEG;
    const Δλ = (b[0] - a[0]) * DEG;
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return (Math.atan2(y, x) / DEG + 360) % 360;
}


const samePoint = (a, b) => a && b && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

// Polyligne du parcours. `dayIndex` null = toutes les journées, reliées par
// le trajet de nuit (ligne droite). Les étapes gardent leur numéro d'affichage
// (`n`, étapes comptées seulement) et leur distance cumulée (`km`).
export function buildRoute(ordered, legPaths = new Map(), { dayIndex = null } = {}) {
    const days = (ordered?.days || [])
        .map((day, index) => ({ day, index }))
        .filter(({ day, index }) => day.stops?.length > 0 && (dayIndex === null || index === dayIndex));
    const points = [];
    const cum = [];
    const stops = [];
    const dayRanges = [];
    let counted = 0;
    const push = (p) => {
        if (samePoint(points[points.length - 1], p)) return;
        const prev = points[points.length - 1];
        cum.push(prev ? cum[cum.length - 1] + groundDistanceKm(prev, p) : 0);
        points.push([p[0], p[1]]);
    };
    // Le numéro suit la position dans TOUT le parcours, même pour une journée seule.
    for (const [index, day] of (ordered?.days || []).entries()) {
        if (dayIndex !== null && index < dayIndex) counted += day.stops.filter(isCounted).length;
    }
    for (const { day, index } of days) {
        const startKm = points.length ? cum[cum.length - 1] : 0;
        day.stops.forEach((stop, i) => {
            if (i === 0) {
                push([stop.lon, stop.lat]);
            } else {
                const prev = day.stops[i - 1];
                const path = legPaths.get(`${prev.key}>${stop.key}`);
                for (const p of (path && path.length >= 2 ? path : [[prev.lon, prev.lat], [stop.lon, stop.lat]])) push(p);
                push([stop.lon, stop.lat]);
            }
            const isStopCounted = isCounted(stop);
            if (isStopCounted) counted += 1;
            stops.push({
                key: stop.key,
                n: isStopCounted ? counted : null,
                name: stop.name || '',
                code: stop.code || null,
                kind: stop.kind,
                type: stop.type || null,
                lon: stop.lon,
                lat: stop.lat,
                km: cum[cum.length - 1],
                day: index,
                date: day.date,
                arrivalMin: Number.isFinite(stop.arrivalMin) ? stop.arrivalMin : null,
                visitMin: Number.isFinite(stop.visitMin) ? stop.visitMin : 0,
            });
        });
        dayRanges.push({ index, date: day.date, startKm, endKm: cum[cum.length - 1] });
    }
    return { points, cum, stops, days: dayRanges, totalKm: cum.length ? cum[cum.length - 1] : 0 };
}

function isCounted(stop) {
    return stop?.kind !== 'place' && stop?.kind !== 'base' && typeof stop?.returnOf !== 'string';
}

// Indice du segment [i, i+1] qui contient `km` (recherche dichotomique).
function segmentIndex(cum, km) {
    let lo = 0;
    let hi = cum.length - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= km) lo = mid; else hi = mid;
    }
    return lo;
}

export function pointAtKm(route, km) {
    const { points, cum } = route;
    if (points.length === 0) return null;
    if (points.length === 1 || km <= 0) return points[0].slice();
    if (km >= route.totalKm) return points[points.length - 1].slice();
    const i = segmentIndex(cum, km);
    const span = cum[i + 1] - cum[i];
    const u = span > 0 ? (km - cum[i]) / span : 0;
    return [points[i][0] + (points[i + 1][0] - points[i][0]) * u, points[i][1] + (points[i + 1][1] - points[i][1]) * u];
}

// Part de la polyligne parcourue à `km`, mesurée comme `line-progress` des
// couches de MapLibre (longueur en coordonnées Web Mercator) : le trait
// parcouru se dessine par un dégradé coupé à cette valeur, sans renvoyer la
// géométrie à chaque image.
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -85.05, 85.05) * DEG) / 2));
export function lineProgressAtKm(route, km) {
    const { points, cum } = route;
    if (points.length < 2) return 0;
    if (!route.merc) {
        const merc = [0];
        for (let i = 1; i < points.length; i++) {
            const dx = (points[i][0] - points[i - 1][0]) * DEG;
            const dy = mercY(points[i][1]) - mercY(points[i - 1][1]);
            merc.push(merc[i - 1] + Math.hypot(dx, dy));
        }
        route.merc = merc;
    }
    const merc = route.merc;
    const total = merc[merc.length - 1];
    if (!(total > 0)) return 0;
    if (km <= 0) return 0;
    if (km >= route.totalKm) return 1;
    const i = segmentIndex(cum, km);
    const span = cum[i + 1] - cum[i];
    const u = span > 0 ? (km - cum[i]) / span : 0;
    return clamp((merc[i] + (merc[i + 1] - merc[i]) * u) / total, 0, 1);
}

// Altitudes des points de la route (m, null = inconnue) : les trous sont
// comblés par la valeur connue la plus proche le long de la route.
export function setRouteElevations(route, values) {
    const n = route.points.length;
    const elev = new Array(n).fill(null);
    for (let i = 0; i < n; i++) elev[i] = Number.isFinite(values?.[i]) ? values[i] : null;
    let last = null;
    for (let i = 0; i < n; i++) { if (elev[i] === null) elev[i] = last; else last = elev[i]; }
    last = null;
    for (let i = n - 1; i >= 0; i--) { if (elev[i] === null) elev[i] = last; else last = elev[i]; }
    route.elev = elev.map((v) => v ?? 0);
    return route;
}

// Altitude du sol sous la tête (m, sans exagération) : la caméra vise ce
// point. MapLibre la recalcule lui-même (centerClampedToGround), mais
// s'arrête après une animation interrompue — et dépend des tuiles chargées,
// ce qui ferait varier une capture image par image.
export function elevationAtKm(route, km) {
    const { elev, cum } = route;
    if (!elev?.length) return 0;
    if (elev.length === 1 || km <= 0) return elev[0];
    if (km >= route.totalKm) return elev[elev.length - 1];
    const i = segmentIndex(cum, km);
    const span = cum[i + 1] - cum[i];
    const u = span > 0 ? (km - cum[i]) / span : 0;
    return elev[i] + (elev[i + 1] - elev[i]) * u;
}

// Polyligne parcourue jusqu'à `km` (tête comprise).
export function pathUntilKm(route, km) {
    const { points, cum } = route;
    if (points.length === 0) return [];
    if (km >= route.totalKm) return points.slice();
    const i = segmentIndex(cum, Math.max(0, km));
    const out = points.slice(0, i + 1);
    const head = pointAtKm(route, km);
    if (head && !samePoint(out[out.length - 1], head)) out.push(head);
    return out.length >= 2 ? out : [points[0], points[0]];
}

// Cap de la route autour de `km` : vers un point `aheadKm` plus loin (le
// regard), à défaut depuis un point en arrière (fin du parcours).
export function headingAtKm(route, km, aheadKm = 0.15) {
    const here = pointAtKm(route, km);
    const ahead = pointAtKm(route, Math.min(route.totalKm, km + aheadKm));
    if (here && ahead && groundDistanceKm(here, ahead) > aheadKm * 0.2) return bearingDeg(here, ahead);
    const back = pointAtKm(route, Math.max(0, km - aheadKm));
    if (back && here && groundDistanceKm(back, here) > 1e-4) return bearingDeg(back, here);
    return null;
}

export const SCHEDULE_DEFAULTS = Object.freeze({
    durationS: 40,
    introS: 3,
    dwellS: 0.6,
    outroS: 2,
    // Durée d'un trajet ∝ km^exponent : un long trajet en voiture ne mange
    // pas toute la lecture, un petit pas entre deux caches reste visible.
    exponent: 0.5,
    minLegKm: 0.05,
});

// Minutage : intro (vue d'ensemble → première étape), puis pour chaque étape
// comptée un arrêt, et entre deux étapes un trajet ; enfin une fin posée.
export function buildSchedule(route, options = {}) {
    const opts = { ...SCHEDULE_DEFAULTS, ...options };
    const marks = route.stops;
    const phases = [];
    let t = 0;
    phases.push({ type: 'intro', t0: 0, t1: opts.introS, km0: 0, km1: 0, stop: 0 });
    t = opts.introS;
    const legs = [];
    for (let i = 1; i < marks.length; i++) {
        const km = Math.max(0, marks[i].km - marks[i - 1].km);
        legs.push({ i, km, weight: km > 0 ? Math.max(km, opts.minLegKm) ** opts.exponent : 0 });
    }
    const dwellCount = marks.filter((m) => m.n !== null).length;
    const playable = Math.max(1, opts.durationS - opts.introS - opts.outroS);
    const dwell = Math.min(opts.dwellS, (playable * 0.4) / Math.max(1, dwellCount));
    const totalWeight = legs.reduce((s, leg) => s + leg.weight, 0);
    const moving = playable - dwell * dwellCount;
    const pushDwell = (k) => {
        if (marks[k].n === null || dwell <= 0) return;
        phases.push({ type: 'dwell', t0: t, t1: t + dwell, km0: marks[k].km, km1: marks[k].km, stop: k });
        t += dwell;
    };
    if (marks.length) pushDwell(0);
    for (const leg of legs) {
        const span = totalWeight > 0 ? (leg.weight / totalWeight) * moving : 0;
        if (span > 0) {
            phases.push({ type: 'move', t0: t, t1: t + span, km0: marks[leg.i - 1].km, km1: marks[leg.i].km, stop: leg.i - 1, to: leg.i });
            t += span;
        }
        pushDwell(leg.i);
    }
    phases.push({ type: 'outro', t0: t, t1: t + opts.outroS, km0: route.totalKm, km1: route.totalKm, stop: Math.max(0, marks.length - 1) });
    t += opts.outroS;
    return { phases, duration: t };
}

// État de la lecture à l'instant t (secondes) : phase, distance de la tête,
// dernière étape atteinte, heure locale approchée (minutes) si connue.
export function stateAt(route, schedule, t) {
    const phases = schedule.phases;
    let lo = 0;
    let hi = phases.length - 1;
    const time = clamp(t, 0, schedule.duration);
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (phases[mid].t1 <= time) lo = mid + 1; else hi = mid;
    }
    const phase = phases[lo];
    const span = phase.t1 - phase.t0;
    const u = span > 0 ? clamp((time - phase.t0) / span, 0, 1) : 1;
    let km = phase.km0;
    let reached = phase.stop;
    let clockMin = route.stops[phase.stop]?.arrivalMin ?? null;
    if (phase.type === 'move') {
        const e = smoothstep(u);
        km = phase.km0 + (phase.km1 - phase.km0) * e;
        const from = route.stops[phase.stop];
        const to = route.stops[phase.to];
        if (from?.arrivalMin != null && to?.arrivalMin != null) {
            const depart = from.arrivalMin + (from.visitMin || 0);
            clockMin = depart + (to.arrivalMin - depart) * e;
        }
        if (u >= 1) reached = phase.to;
    }
    if (phase.type === 'intro') reached = -1;
    if (phase.type === 'outro') reached = route.stops.length - 1;
    // Une étape au même endroit que la précédente (km identique) est
    // atteinte en même temps qu'elle.
    while (reached + 1 < route.stops.length && route.stops[reached + 1].km <= km + 1e-9 && phase.type !== 'intro') reached += 1;
    return { t: time, phase: phase.type, u, km, reached, clockMin, done: time >= schedule.duration };
}

export function formatClock(minutes) {
    if (!Number.isFinite(minutes)) return '';
    const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// Source de la caméra (survol3d_camera.mjs) pour le minutage du prototype :
// position de la tête et altitude du sol à l'instant t.
export function routeSource(route, schedule) {
    const intro = schedule.phases[0]?.type === 'intro' ? schedule.phases[0].t1 : 0;
    return {
        duration: schedule.duration,
        introEnd: intro,
        sample(t) {
            const km = stateAt(route, schedule, t).km;
            const p = pointAtKm(route, km) || [0, 0];
            return { lon: p[0], lat: p[1], elev: elevationAtKm(route, km) };
        },
    };
}
