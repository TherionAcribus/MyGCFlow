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

export function clamp(value, lo, hi) {
    return Math.min(hi, Math.max(lo, value));
}

export function smoothstep(u) {
    const x = clamp(u, 0, 1);
    return x * x * (3 - 2 * x);
}

// Cap (degrés, 0 = nord, sens horaire) de a vers b, [lon, lat].
export function bearingDeg(a, b) {
    const φ1 = a[1] * DEG;
    const φ2 = b[1] * DEG;
    const Δλ = (b[0] - a[0]) * DEG;
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return (Math.atan2(y, x) / DEG + 360) % 360;
}

// Écart signé le plus court de `from` à `to`, en degrés (]-180, 180]).
export function angleDelta(from, to) {
    let d = ((to - from) % 360 + 540) % 360 - 180;
    if (d === -180) d = 180;
    return d;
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

export const CAMERA_DEFAULTS = Object.freeze({
    pitch: 62,
    zoom: 15.5,
    autoZoom: true,
    // Constantes de temps (s) du lissage du cap et du zoom.
    bearingTau: 1.4,
    zoomTau: 1.2,
    // Rotation lente pendant un arrêt (degrés par seconde).
    orbitDegPerS: 4,
    lookAheadKm: 0.2,
    // Exagération du relief affiché (0 = relief coupé) : l'altitude visée
    // est celle du sol RENDU.
    exaggeration: 1,
});

// Zoom visé selon la longueur du trajet en cours : on s'éloigne pour un
// trajet en voiture, on reste près du sol à pied.
export function targetZoom(baseZoom, legKm) {
    const km = Math.max(0.3, legKm || 0);
    return clamp(baseZoom - Math.log2(km / 0.3) * 0.75, baseZoom - 5, baseZoom);
}

export function lerpPose(a, b, u) {
    const e = smoothstep(u);
    return {
        center: [a.center[0] + (b.center[0] - a.center[0]) * e, a.center[1] + (b.center[1] - a.center[1]) * e],
        zoom: a.zoom + (b.zoom - a.zoom) * e,
        pitch: a.pitch + (b.pitch - a.pitch) * e,
        bearing: (a.bearing + angleDelta(a.bearing, b.bearing) * e + 360) % 360,
        elevation: (a.elevation ?? 0) + ((b.elevation ?? 0) - (a.elevation ?? 0)) * e,
    };
}

// Caméra qui suit la tête : à appeler à chaque image avec le pas de temps
// (secondes) — fixe en capture image par image, pour un rendu déterministe.
export function createFollowCamera(route, schedule, options = {}) {
    const opts = { ...CAMERA_DEFAULTS, ...options };
    let bearing = null;
    let zoom = null;
    const legKmOf = (state) => {
        const phase = schedule.phases.find((p) => p.type === 'move' && state.t >= p.t0 && state.t <= p.t1);
        return phase ? phase.km1 - phase.km0 : 0;
    };
    const followPose = (state, dt) => {
        const center = pointAtKm(route, state.km) || [0, 0];
        const heading = headingAtKm(route, state.km, opts.lookAheadKm);
        const wantedZoom = opts.autoZoom ? targetZoom(opts.zoom, legKmOf(state)) : opts.zoom;
        if (bearing === null) bearing = heading ?? 0;
        if (zoom === null) zoom = wantedZoom;
        const kb = dt > 0 ? 1 - Math.exp(-dt / opts.bearingTau) : 1;
        const kz = dt > 0 ? 1 - Math.exp(-dt / opts.zoomTau) : 1;
        if (state.phase === 'move' && heading !== null) {
            bearing = (bearing + angleDelta(bearing, heading) * kb + 360) % 360;
        } else if (state.phase === 'dwell' || state.phase === 'outro') {
            bearing = (bearing + opts.orbitDegPerS * dt + 360) % 360;
        }
        zoom += (wantedZoom - zoom) * kz;
        return { center, zoom, pitch: opts.pitch, bearing, elevation: elevationAtKm(route, state.km) * opts.exaggeration };
    };
    return {
        reset() { bearing = null; zoom = null; },
        // `overview` : pose de la vue d'ensemble (calculée par le moteur de
        // carte, qui connaît la taille de l'écran).
        pose(state, dt, overview = null) {
            if (state.phase === 'intro' && overview) {
                const first = { center: pointAtKm(route, 0) || overview.center, zoom: opts.autoZoom ? targetZoom(opts.zoom, route.stops[1] ? route.stops[1].km : 0) : opts.zoom, pitch: opts.pitch, bearing: headingAtKm(route, 0, opts.lookAheadKm) ?? 0, elevation: elevationAtKm(route, 0) * opts.exaggeration };
                bearing = first.bearing;
                zoom = first.zoom;
                return lerpPose(overview, first, state.u);
            }
            return followPose(state, dt);
        },
    };
}

// Largeur au sol (km) de `viewPx` pixels au zoom donné (tuiles de 512 px de
// MapLibre, équateur réduit par cos(lat)).
export function viewWidthKm(zoom, lat, viewPx = 1200) {
    return (40075.016686 * Math.cos(lat * DEG) * viewPx) / (512 * 2 ** zoom);
}

// Poses à visiter pour précharger la carte d'une lecture : on rejoue la
// caméra à pas fixe (comme la lecture) et on garde une pose dès que la vue a
// glissé d'une fraction de sa largeur, changé de zoom ou tourné — chaque
// pose visitée charge exactement les tuiles (fond ET relief, niveaux de
// détail de la vue inclinée compris) que la lecture demandera à cet endroit.
export function keyPoses(route, schedule, cameraOptions = {}, overview = null, {
    fps = 30, viewPx = 1200, fraction = 0.3, zoomStep = 0.6, bearingStep = 35,
} = {}) {
    const camera = createFollowCamera(route, schedule, cameraOptions);
    const poses = [];
    let kept = null;
    const keep = (pose, t) => {
        poses.push({ ...pose, center: pose.center.slice(), t });
        kept = pose;
    };
    const dt = 1 / fps;
    const steps = Math.ceil(schedule.duration * fps);
    for (let k = 0; k <= steps; k++) {
        const t = Math.min(schedule.duration, k * dt);
        const pose = camera.pose(stateAt(route, schedule, t), k === 0 ? 0 : dt, overview);
        if (!kept) { keep(pose, t); continue; }
        const moved = groundDistanceKm(kept.center, pose.center);
        const width = viewWidthKm(Math.max(pose.zoom, kept.zoom), pose.center[1], viewPx);
        if (moved > width * fraction || Math.abs(pose.zoom - kept.zoom) > zoomStep
                || Math.abs(angleDelta(kept.bearing, pose.bearing)) > bearingStep || k === steps) {
            keep(pose, t);
        }
    }
    return poses;
}

// Éclairage selon l'heure locale (minutes depuis minuit) : voile coloré posé
// sur le fond et couleurs du ciel. Points clés interpolés linéairement.
const LIGHT_KEYS = [
    { min: 0, tint: [12, 20, 58], alpha: 0.42, sky: [10, 16, 40], horizon: [40, 50, 90], bright: 0.75 },
    { min: 5 * 60, tint: [12, 20, 58], alpha: 0.38, sky: [20, 26, 60], horizon: [80, 70, 110], bright: 0.78 },
    { min: 6.5 * 60, tint: [255, 140, 90], alpha: 0.18, sky: [120, 140, 200], horizon: [255, 175, 130], bright: 0.92 },
    { min: 8.5 * 60, tint: [255, 255, 255], alpha: 0, sky: [100, 160, 230], horizon: [210, 228, 245], bright: 1 },
    { min: 17.5 * 60, tint: [255, 255, 255], alpha: 0, sky: [100, 160, 230], horizon: [210, 228, 245], bright: 1 },
    { min: 19.5 * 60, tint: [255, 120, 60], alpha: 0.2, sky: [90, 110, 180], horizon: [255, 150, 90], bright: 0.9 },
    { min: 21 * 60, tint: [20, 26, 70], alpha: 0.36, sky: [20, 26, 60], horizon: [70, 60, 100], bright: 0.78 },
    { min: 24 * 60, tint: [12, 20, 58], alpha: 0.42, sky: [10, 16, 40], horizon: [40, 50, 90], bright: 0.75 },
];

const mix = (a, b, u) => a.map((v, i) => Math.round(v + (b[i] - v) * u));
const rgb = (c) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;

export function lightingAt(minutes) {
    if (!Number.isFinite(minutes)) return null;
    const m = ((minutes % 1440) + 1440) % 1440;
    let k = 0;
    while (k < LIGHT_KEYS.length - 2 && LIGHT_KEYS[k + 1].min <= m) k += 1;
    const a = LIGHT_KEYS[k];
    const b = LIGHT_KEYS[k + 1];
    const u = (m - a.min) / (b.min - a.min);
    return {
        tint: rgb(mix(a.tint, b.tint, u)),
        tintOpacity: a.alpha + (b.alpha - a.alpha) * u,
        sky: rgb(mix(a.sky, b.sky, u)),
        horizon: rgb(mix(a.horizon, b.horizon, u)),
        brightness: a.bright + (b.bright - a.bright) * u,
    };
}

export function formatClock(minutes) {
    if (!Number.isFinite(minutes)) return '';
    const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// Statistiques d'une série de durées (ms) : médiane, 95e centile, max,
// nombre d'images au-delà de `jankMs`.
export function frameStats(deltas, jankMs = 50) {
    if (!deltas.length) return { count: 0, p50: null, p95: null, max: null, fps: null, janks: 0 };
    const sorted = [...deltas].sort((a, b) => a - b);
    const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
    const mean = deltas.reduce((s, d) => s + d, 0) / deltas.length;
    return {
        count: deltas.length,
        p50: at(0.5),
        p95: at(0.95),
        max: sorted[sorted.length - 1],
        fps: mean > 0 ? 1000 / mean : null,
        janks: deltas.filter((d) => d >= jankMs).length,
    };
}
