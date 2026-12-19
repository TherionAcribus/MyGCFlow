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
    // La trajectoire de la caméra est calculée d'avance sur toute la lecture
    // (le minutage est connu) puis lissée dans le temps, des deux côtés : la
    // caméra ne s'arrête pas à chaque étape, n'épouse pas chaque crochet de
    // la trace, et voit venir un virage ou un long trajet. Constantes en
    // secondes de lecture (écart type des lissages gaussiens).
    centerSigmaS: 0.7,
    zoomSigmaS: 2.4,
    // Le zoom prend le plus large sur ±zoomLeadS : il recule avant un trajet
    // rapide au lieu de courir après.
    zoomLeadS: 2,
    headingSigmaS: 3,
    // Vitesse de glissement visée en zoom automatique (largeurs de vue par
    // seconde) : on prend de la hauteur plutôt que de défiler trop vite.
    panTarget: 0.18,
    maxZoomOut: 8,
    // Rotation la plus rapide admise (°/s) ; 'north' = carte orientée nord.
    maxTurnDegPerS: 6,
    // Tolérance (°) : tant que le déplacement à l'écran reste à moins de cet
    // angle du « haut » de la vue, la carte ne tourne pas — un trajet en
    // diagonale se lit très bien, une carte qui pivote sans cesse non.
    headingSlackDeg: 40,
    orientation: 'follow',
    // Largeur de la vue (px CSS) : relie zoom et largeur au sol.
    viewPx: 1200,
    trackHz: 30,
    // Exagération du relief affiché (0 = relief coupé) : l'altitude visée
    // est celle du sol RENDU.
    exaggeration: 1,
});

// Zoom visé selon la longueur du trajet en cours (repère pour la vue
// d'ensemble de départ).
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

// Lissage gaussien d'une série échantillonnée (bords prolongés).
export function gaussianSmooth(values, sigma) {
    const n = values.length;
    if (!(sigma > 0) || n < 2) return values.slice();
    const radius = Math.ceil(sigma * 3);
    const weights = [];
    for (let k = -radius; k <= radius; k++) weights.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
        let sum = 0;
        let wsum = 0;
        for (let k = -radius; k <= radius; k++) {
            const w = weights[k + radius];
            sum += values[clamp(i + k, 0, n - 1)] * w;
            wsum += w;
        }
        out[i] = sum / wsum;
    }
    return out;
}

const zoomForWidthKm = (widthKm, lat, viewPx) => Math.log2((40075.016686 * Math.cos(lat * DEG) * viewPx) / (512 * Math.max(1e-6, widthKm)));

// Trajectoire de la caméra échantillonnée sur toute la lecture.
export function buildCameraTrack(route, schedule, options = {}) {
    const opts = { ...CAMERA_DEFAULTS, ...options };
    const hz = opts.trackHz;
    const n = Math.max(2, Math.ceil(schedule.duration * hz) + 1);
    const dt = schedule.duration / (n - 1);
    const lon = [];
    const lat = [];
    const elev = [];
    for (let i = 0; i < n; i++) {
        const km = stateAt(route, schedule, i * dt).km;
        const p = pointAtKm(route, km) || [0, 0];
        lon.push(p[0]);
        lat.push(p[1]);
        elev.push(elevationAtKm(route, km));
    }
    // Centre : moyenne pondérée des positions de la tête autour de l'instant.
    const sc = (opts.centerSigmaS / dt) || 0;
    const cLon = gaussianSmooth(lon, sc);
    const cLat = gaussianSmooth(lat, sc);
    const cElev = gaussianSmooth(elev, sc);
    // Vitesse au sol du centre (km/s, différences centrées).
    const speed = cLon.map((_, i) => {
        const a = Math.max(0, i - 1);
        const b = Math.min(n - 1, i + 1);
        return groundDistanceKm([cLon[a], cLat[a]], [cLon[b], cLat[b]]) / ((b - a) * dt || 1);
    });
    // Zoom : largeur de vue qui garde le glissement sous `panTarget`, prise
    // au plus large sur ±1 s (le zoom recule AVANT un trajet rapide), puis
    // lissée. Jamais plus près que le zoom de base.
    let zoom;
    if (opts.autoZoom) {
        const win = Math.round(opts.zoomLeadS / dt);
        const wanted = speed.map((v, i) => Math.min(opts.zoom, zoomForWidthKm(v / opts.panTarget, cLat[i], opts.viewPx)));
        const widest = wanted.map((_, i) => {
            let z = Infinity;
            for (let k = Math.max(0, i - win); k <= Math.min(n - 1, i + win); k++) z = Math.min(z, wanted[k]);
            return z;
        });
        zoom = gaussianSmooth(widest, opts.zoomSigmaS / dt).map((z) => clamp(z, opts.zoom - opts.maxZoomOut, opts.zoom));
    } else {
        zoom = new Array(n).fill(opts.zoom);
    }
    // Cap : direction moyenne du déplacement À L'ÉCRAN (vitesse en largeurs de
    // vue), lissée longuement ; un piétinement ou un arrêt pèse peu, et le cap
    // reste celui d'avant quand la caméra ne va nulle part.
    let bearing;
    if (opts.orientation === 'north') {
        bearing = new Array(n).fill(0);
    } else {
        const vx = [];
        const vy = [];
        for (let i = 0; i < n; i++) {
            const a = Math.max(0, i - 1);
            const b = Math.min(n - 1, i + 1);
            const width = viewWidthKm(zoom[i], cLat[i], opts.viewPx);
            const k = 1 / (width * (b - a) * dt || 1);
            vx.push((cLon[b] - cLon[a]) * Math.cos(cLat[i] * DEG) * 111.32 * k);
            vy.push((cLat[b] - cLat[a]) * 110.57 * k);
        }
        const sb = opts.headingSigmaS / dt;
        const sx = gaussianSmooth(vx, sb);
        const sy = gaussianSmooth(vy, sb);
        const raw = sx.map((x, i) => (Math.hypot(x, sy[i]) > 0.01 ? (Math.atan2(x, sy[i]) / DEG + 360) % 360 : null));
        const first = raw.find((b) => b !== null) ?? 0;
        // Déroulé (pas de saut 359° → 0°) et vitesse de rotation bornée.
        bearing = [];
        let prev = first;
        const maxStep = opts.maxTurnDegPerS * dt;
        for (const b of raw) {
            const err = b === null ? 0 : angleDelta(prev, b);
            const excess = Math.sign(err) * Math.max(0, Math.abs(err) - opts.headingSlackDeg);
            prev += clamp(excess, -maxStep, maxStep);
            bearing.push(prev);
        }
        bearing = gaussianSmooth(bearing, 0.4 / dt);
    }
    // Inclinaison plafonnée là où le relief gênerait la caméra (pitchCeiling,
    // calculé pour ces mêmes réglages : même nombre de poses).
    const ceiling = opts.pitchCeiling;
    const pitchSeries = Array.isArray(ceiling) && ceiling.length === n ? ceiling.map((c) => Math.min(opts.pitch, c)) : null;
    return { n, dt, lon: cLon, lat: cLat, elev: cElev, zoom, bearing, pitch: opts.pitch, pitchSeries, exaggeration: opts.exaggeration };
}

export function trackPoseAt(track, t) {
    const x = clamp(t / track.dt, 0, track.n - 1);
    const i = Math.min(track.n - 2, Math.floor(x));
    const u = x - i;
    const at = (arr) => arr[i] + (arr[i + 1] - arr[i]) * u;
    return {
        center: [at(track.lon), at(track.lat)],
        zoom: at(track.zoom),
        pitch: track.pitchSeries ? at(track.pitchSeries) : track.pitch,
        bearing: ((at(track.bearing) % 360) + 360) % 360,
        elevation: at(track.elev) * track.exaggeration,
    };
}

// --- Caméra et relief ---------------------------------------------------
// La caméra se tient « derrière » le point visé, à une distance fixe pour un
// zoom donné. En montagne, ce point peut tomber DANS le relief (la vallée
// longe un massif) : l'image n'est plus qu'une texture étirée. On mesure le
// relief derrière chaque pose, et on redresse la caméra (inclinaison plus
// faible = plus haut, moins loin) là où il la gênerait.

// Champ vertical de MapLibre (degrés) : distance caméra-centre =
// 0,5 / tan(fov / 2) × hauteur de la vue.
export const CAMERA_FOV_DEG = 36.8699;

const EARTH_M = 40075016.686;

// Distance caméra → point visé (m) au zoom donné, pour une vue de `viewH` px.
export function cameraDistanceM(zoom, lat, viewH) {
    const px = (0.5 / Math.tan((CAMERA_FOV_DEG * DEG) / 2)) * viewH;
    return px * (EARTH_M * Math.cos(lat * DEG)) / (512 * 2 ** zoom);
}

// Point à `dist` m de `from`, au cap `bearing` (approximation locale).
function offsetPoint(from, bearing, dist) {
    const b = bearing * DEG;
    const dLat = (dist * Math.cos(b)) / 110570;
    const dLon = (dist * Math.sin(b)) / (111320 * Math.cos(from[1] * DEG));
    return [from[0] + dLon, from[1] + dLat];
}

// Points où lire l'altitude du sol : derrière le point visé, dans l'axe de
// la caméra, jusqu'à la distance caméra-centre (inclinaison maximale), pour
// une pose sur `every` de la trajectoire.
export function terrainProbe(track, { viewH = 800, every = 8, samples = 24 } = {}) {
    const indices = [];
    const points = [];
    for (let i = 0; i < track.n; i += every) indices.push(i);
    if (indices[indices.length - 1] !== track.n - 1) indices.push(track.n - 1);
    for (const i of indices) {
        const center = [track.lon[i], track.lat[i]];
        const back = (track.bearing[i] + 180) % 360;
        const reach = cameraDistanceM(track.zoom[i], track.lat[i], viewH);
        for (let k = 1; k <= samples; k++) points.push(offsetPoint(center, back, (reach * k) / samples));
    }
    return { indices, samples, points, viewH };
}

// Inclinaison la plus forte (degrés) qui garde la caméra au-dessus du sol et
// la ligne de visée dégagée, pour chaque pose de la trajectoire.
// `elevations` : altitudes (m, sans exagération) des points de `probe`.
// Pour une inclinaison p, la caméra est à D·sin p derrière le point visé et
// D·cos p au-dessus ; la visée passe à x/tan p au-dessus du point visé à la
// distance x. Il faut donc, pour tout x ≤ D·sin p :
// sol(x) + marge(x) ≤ visée(x), soit p ≤ atan(x / (sol(x) + marge(x) − visé)),
// la marge croissant de 0 au point visé à `marginM` à la distance D.
export function pitchCeiling(track, probe, elevations, { marginM = 80, maxPitch = 85, leadS = 3, sigmaS = 1.8 } = {}) {
    const exag = track.exaggeration ?? 1;
    const ceil = [];
    probe.indices.forEach((i, j) => {
        const target = track.elev[i] * exag;
        const reach = cameraDistanceM(track.zoom[i], track.lat[i], probe.viewH);
        let p = maxPitch;
        // Le plafond dépend de la portée D·sin p, qui dépend de p : quelques
        // passes suffisent (p ne fait que décroître).
        for (let pass = 0; pass < 4; pass++) {
            const span = reach * Math.sin(p * DEG);
            let limit = maxPitch;
            for (let k = 1; k <= probe.samples; k++) {
                const x = (reach * k) / probe.samples;
                if (x > span) break;
                const ground = elevations[j * probe.samples + k - 1];
                if (!Number.isFinite(ground)) continue;
                // Marge croissante : nulle au point visé (la visée y touche le
                // sol), entière au niveau de la caméra.
                const rise = ground * exag + marginM * (x / reach) - target;
                if (rise > 0) limit = Math.min(limit, Math.atan(x / rise) / DEG);
            }
            if (limit >= p - 0.01) break;
            p = limit;
        }
        ceil.push(Math.max(5, p));
    });
    // Valeur par pose : interpolée entre les poses sondées.
    const values = new Array(track.n);
    for (let j = 0; j < probe.indices.length - 1; j++) {
        const a = probe.indices[j];
        const b = probe.indices[j + 1];
        for (let i = a; i <= b; i++) values[i] = ceil[j] + ((ceil[j + 1] - ceil[j]) * (i - a)) / Math.max(1, b - a);
    }
    if (probe.indices.length === 1) values.fill(ceil[0]);
    // On se redresse AVANT l'obstacle (plus bas sur ±leadS), puis on lisse.
    const win = Math.round(leadS / track.dt);
    const low = values.map((_, i) => {
        let v = Infinity;
        for (let k = Math.max(0, i - win); k <= Math.min(track.n - 1, i + win); k++) v = Math.min(v, values[k]);
        return v;
    });
    return gaussianSmooth(low, sigmaS / track.dt);
}

// Caméra de la lecture : pose fonction du seul instant (pas d'état), donc
// identique en lecture, après un saut et en capture image par image.
// L'intro glisse de la vue d'ensemble vers la première pose de la trajectoire.
export function createFollowCamera(route, schedule, options = {}) {
    const track = buildCameraTrack(route, schedule, options);
    const introEnd = schedule.phases[0]?.type === 'intro' ? schedule.phases[0].t1 : 0;
    return {
        track,
        reset() {},
        // `overview` : pose de la vue d'ensemble (calculée par le moteur de
        // carte, qui connaît la taille de l'écran). `dt` est ignoré.
        pose(state, _dt = 0, overview = null) {
            if (state.phase === 'intro' && overview) return lerpPose(overview, trackPoseAt(track, introEnd), state.u);
            return trackPoseAt(track, state.t);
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

// Mouvement perçu de la caméra, image par image, en unités d'écran :
// glissement de la vue (largeurs de vue par seconde), rotation (°/s), zoom
// (niveaux/s), et leurs variations (à-coups). Sert à juger le confort d'une
// caméra sans la regarder — mêmes poses que la lecture.
export function cameraMotion(route, schedule, cameraOptions = {}, overview = null, { fps = 60, viewPx = 1200, camera = null } = {}) {
    const cam = camera || createFollowCamera(route, schedule, { viewPx, ...cameraOptions });
    const dt = 1 / fps;
    const steps = Math.ceil(schedule.duration * fps);
    const samples = [];
    for (let k = 0; k <= steps; k++) {
        const state = stateAt(route, schedule, Math.min(schedule.duration, k * dt));
        if (state.phase === 'intro') continue;
        const pose = cam.pose(state, dt, overview);
        samples.push({ dt, center: pose.center, zoom: pose.zoom, bearing: pose.bearing, pitch: pose.pitch, head: pointAtKm(route, state.km) });
    }
    return motionStats(samples, viewPx);
}

// Mêmes mesures sur des poses relevées (lecture réelle) : `dt` = temps écoulé
// depuis la pose précédente (s), `head` facultatif.
export function motionStats(samples, viewPx = 1200) {
    const pan = [];
    const turn = [];
    const zoomRate = [];
    const tilt = [];
    const offset = [];
    const dts = [];
    for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1];
        const b = samples[i];
        if (!(b.dt > 0)) continue;
        const width = viewWidthKm(b.zoom, b.center[1], viewPx);
        pan.push(groundDistanceKm(a.center, b.center) / width / b.dt);
        turn.push(Math.abs(angleDelta(a.bearing, b.bearing)) / b.dt);
        zoomRate.push(Math.abs(b.zoom - a.zoom) / b.dt);
        if (Number.isFinite(a.pitch) && Number.isFinite(b.pitch)) tilt.push(Math.abs(b.pitch - a.pitch) / b.dt);
        dts.push(b.dt);
        // Écart de la tête au centre de la vue (largeurs de vue).
        if (b.head) offset.push(groundDistanceKm(b.head, b.center) / width);
    }
    const accel = (series) => series.slice(1).map((v, i) => Math.abs(v - series[i]) / dts[i + 1]);
    const summary = (series) => {
        if (!series.length) return { p50: 0, p95: 0, max: 0 };
        const sorted = [...series].sort((x, y) => x - y);
        const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
        return { p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] };
    };
    // Arrêts-redémarrages : la vue passe de « en mouvement » à « immobile ».
    let stops = 0;
    let moving = false;
    for (const v of pan) {
        if (!moving && v > 0.05) moving = true;
        else if (moving && v < 0.01) { moving = false; stops += 1; }
    }
    // Rotation cumulée (tours) : une caméra qui « bouge beaucoup » tourne.
    const turns = turn.reduce((s, v, i) => s + v * dts[i], 0) / 360;
    return {
        pan: summary(pan), panAccel: summary(accel(pan)),
        turn: summary(turn), turnAccel: summary(accel(turn)),
        zoom: summary(zoomRate), tilt: summary(tilt), headOffset: summary(offset), stops, turns,
        seconds: dts.reduce((s, v) => s + v, 0),
    };
}
