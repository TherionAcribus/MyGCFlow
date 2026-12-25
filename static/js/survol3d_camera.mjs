// Survol 3D d'un parcours (MyGCFlow_Plan_Survol_3D.md) : caméra qui suit la
// tête, calculée d'avance sur toute la lecture et lissée, plafonnée par le
// relief ; préchargement, mesures du mouvement, éclairage selon l'heure.
// Module pur, sans DOM ni moteur de carte (tests/js/survol3d_camera.test.mjs).
//
// La caméra suit une SOURCE : { duration (s), introEnd (s, facultatif),
// sample(t) → { lon, lat, elev } } — position de la tête à l'instant t, et
// altitude du sol sous elle (m, sans exagération). La pose ne dépend que de
// l'instant : lecture, saut et capture image par image donnent la même image.

import { groundDistanceKm } from './travel_trail.mjs';

const DEG = Math.PI / 180;

export function clamp(value, lo, hi) {
    return Math.min(hi, Math.max(lo, value));
}

// Minimum borné, en boucle : `Math.min(cap, ...values)` dépasse la pile
// d'appel sur les vidéos longues (six heures à 30 Hz ≈ 648 000 poses).
export function cappedMinimum(cap, values) {
    let minimum = cap;
    if (!values) return minimum;
    for (const value of values) minimum = Math.min(minimum, value);
    return minimum;
}

export function smoothstep(u) {
    const x = clamp(u, 0, 1);
    return x * x * (3 - 2 * x);
}

// Écart signé le plus court de `from` à `to`, en degrés (]-180, 180]).
export function angleDelta(from, to) {
    let d = ((to - from) % 360 + 540) % 360 - 180;
    if (d === -180) d = 180;
    return d;
}

// Niveaux de douceur de la caméra (réglage avancé `survol3d.smoothness`).
// « Équilibré » porte exactement les constantes historiques ci-dessous :
// les vidéos existantes ne changent pas tant que l'utilisateur ne choisit
// pas un autre niveau. « Réactif » resserre les lissages et autorise des
// rotations plus vives (sentiers en lacets) ; « très doux » allonge les
// transitions et pivote moins (longues distances).
const BALANCED_CAMERA_SMOOTHNESS = Object.freeze({
    centerSigmaS: 0.7,
    zoomSigmaS: 2.4,
    // Le zoom prend le plus large sur ±zoomLeadS : il recule avant un trajet
    // rapide au lieu de courir après.
    zoomLeadS: 2,
    headingSigmaS: 3,
    // Vitesse de glissement visée en zoom automatique (largeurs de vue par
    // seconde) : on prend de la hauteur plutôt que de défiler trop vite.
    panTarget: 0.18,
    // Rotation la plus rapide admise (°/s).
    maxTurnDegPerS: 6,
    // Tolérance (°) : tant que le déplacement à l'écran reste à moins de cet
    // angle du « haut » de la vue, la carte ne tourne pas — un trajet en
    // diagonale se lit très bien, une carte qui pivote sans cesse non.
    headingSlackDeg: 40,
});

const CAMERA_SMOOTHNESS = Object.freeze({
    reactive: Object.freeze({
        centerSigmaS: 0.35,
        zoomSigmaS: 1.3,
        zoomLeadS: 1.2,
        headingSigmaS: 1.4,
        panTarget: 0.22,
        maxTurnDegPerS: 10,
        headingSlackDeg: 25,
    }),
    balanced: BALANCED_CAMERA_SMOOTHNESS,
    gentle: Object.freeze({
        centerSigmaS: 1.1,
        zoomSigmaS: 3.4,
        zoomLeadS: 3,
        headingSigmaS: 4.2,
        panTarget: 0.14,
        maxTurnDegPerS: 3.5,
        headingSlackDeg: 55,
    }),
});

export const CAMERA_SMOOTHNESS_LEVELS = Object.freeze(['reactive', 'balanced', 'gentle']);

// Paramètres de lissage du niveau demandé, complétés par les défauts à la
// construction de la trajectoire. Toute valeur inconnue retombe sur
// l'équilibre — comme une préférence ancienne où la clé n'existe pas.
export function cameraSmoothingOptions(level) {
    return { ...(CAMERA_SMOOTHNESS[level] || CAMERA_SMOOTHNESS.balanced) };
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
    // « Équilibré » — exactement les constantes historiques du survol.
    ...BALANCED_CAMERA_SMOOTHNESS,
    maxZoomOut: 8,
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

// Écart du regard libre appliqué par-dessus une pose guidée. Lecture et
// préparation passent par la même transformation : répéter la pose guidée
// seule chargerait les tuiles d'un autre cadrage que celui qui sera joué.
export function applyLookToPose(pose, look = null) {
    if (!pose || !look || (!look.bearing && !look.pitch)) return pose;
    return {
        ...pose,
        bearing: pose.bearing + (look.bearing || 0),
        pitch: clamp(pose.pitch + (look.pitch || 0), 0, 85),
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

// Géométries de trajectoire déjà calculées, par source. La construction
// coûte des dizaines de millisecondes sur une vidéo de quelques minutes
// (échantillonnage à 30 Hz, puis plusieurs lissages gaussiens dont le rayon
// croît avec la durée) — et elle était refaite trois à quatre fois par
// reconstruction : caméra de lecture, sonde du relief, caméra reposée à
// l'arrivée du plafond, préparation (keyPoses recrée une caméra). Toutes
// travaillent sur la MÊME géométrie : elle est mémoïsée ici, indexée sur la
// source — remplacée en entier au moindre changement (traité comme
// immutable partout), la clé faiblit donc d'elle-même — et la signature des
// réglages qui la déterminent. Le plafond d'inclinaison, l'inclinaison et
// l'exagération n'en font pas partie : ils ne touchent pas la géométrie et
// sont appliqués en surcouche à chaque appel, pour rien.
const trackGeometryMemo = new WeakMap();

function buildTrackGeometry(source, opts) {
    const hz = opts.trackHz;
    const n = Math.max(2, Math.ceil(source.duration * hz) + 1);
    const dt = source.duration / (n - 1);
    const lon = [];
    const lat = [];
    const elev = [];
    for (let i = 0; i < n; i++) {
        const head = source.sample(i * dt);
        lon.push(head.lon);
        lat.push(head.lat);
        elev.push(Number.isFinite(head.elev) ? head.elev : 0);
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
    return { n, dt, lon: cLon, lat: cLat, elev: cElev, zoom, bearing };
}

// Trajectoire de la caméra échantillonnée sur toute la lecture. La géométrie
// est mémoïsée (cf. ci-dessus) ; l'inclinaison, son plafond et l'exagération
// sont appliqués à la demande sur cette base partagée.
export function buildCameraTrack(source, options = {}) {
    const opts = { ...CAMERA_DEFAULTS, ...options };
    const { pitchCeiling: _ceilingOpt, pitch: _pitchOpt, exaggeration: _exagOpt, ...geoOpts } = opts;
    const sig = JSON.stringify(geoOpts, Object.keys(geoOpts).sort());
    let memo = trackGeometryMemo.get(source);
    if (!memo || memo.sig !== sig) {
        memo = { sig, base: buildTrackGeometry(source, opts) };
        trackGeometryMemo.set(source, memo);
    }
    const base = memo.base;
    // Inclinaison plafonnée là où le relief gênerait la caméra (pitchCeiling,
    // calculé pour ces mêmes réglages : même nombre de poses).
    const ceiling = opts.pitchCeiling;
    const pitchSeries = Array.isArray(ceiling) && ceiling.length === base.n ? ceiling.map((c) => Math.min(opts.pitch, c)) : null;
    return { ...base, pitch: opts.pitch, pitchSeries, exaggeration: opts.exaggeration };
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

// Plafond d'inclinaison pour UNE pose libre (regard libre pendant la lecture) :
// même géométrie que pitchCeiling, mais calculée à l'instant pour le cap et le
// zoom réels — le plafond de la trajectoire ne vaut que pour la pose guidée,
// pivoter le regard y déplace la caméra vers un relief jamais sondé (constat
// 2026-12-20 : la caméra pouvait rentrer dans une montagne). `queryElev` lit
// l'altitude du sol à un point [lon, lat] — en pratique
// map.queryTerrainElevation, relief RENDU exagération comprise, cohérent avec
// lui-même au point visé comme aux échantillons — et peut renvoyer null (tuile
// non chargée : échantillon ignoré ; aucune donnée : pas de contrainte).
export function posePitchCeiling({ center, zoom, bearing, viewH }, queryElev, { samples = 16, marginM = 80, maxPitch = 85 } = {}) {
    const reach = cameraDistanceM(zoom, center[1], viewH);
    const back = ((bearing + 180) % 360 + 360) % 360;
    const xs = [];
    const grounds = [];
    let any = false;
    for (let k = 1; k <= samples; k++) {
        const x = (reach * k) / samples;
        const ground = queryElev(offsetPoint(center, back, x));
        xs.push(x);
        grounds.push(Number.isFinite(ground) ? ground : null);
        if (Number.isFinite(ground)) any = true;
    }
    const target = queryElev(center);
    if (!any || !Number.isFinite(target)) return maxPitch;
    // Comme pitchCeiling : la portée D·sin p dépend de p, quelques passes
    // suffisent (p ne fait que décroître).
    let p = maxPitch;
    for (let pass = 0; pass < 4; pass++) {
        const span = reach * Math.sin(p * DEG);
        let limit = maxPitch;
        for (let k = 0; k < samples; k++) {
            if (xs[k] > span) break;
            const ground = grounds[k];
            if (!Number.isFinite(ground)) continue;
            const rise = ground + marginM * (xs[k] / reach) - target;
            if (rise > 0) limit = Math.min(limit, Math.atan(xs[k] / rise) / DEG);
        }
        if (limit >= p - 0.01) break;
        p = limit;
    }
    // Plancher comme le plafond de la trajectoire : la contrainte ne prive
    // jamais de la vue zénithale.
    return Math.max(5, p);
}

// Caméra de la lecture : pose fonction du seul instant (pas d'état), donc
// identique en lecture, après un saut et en capture image par image.
// L'intro glisse de la vue d'ensemble vers la première pose de la trajectoire.
export function createFollowCamera(source, options = {}) {
    const track = buildCameraTrack(source, options);
    const introEnd = source.introEnd > 0 ? source.introEnd : 0;
    return {
        track,
        introEnd,
        reset() {},
        // `time` : secondes de lecture (ou un état portant `t`). `overview` :
        // pose de la vue d'ensemble (calculée par le moteur de carte, qui
        // connaît la taille de l'écran), d'où part l'intro. `_dt` ignoré.
        pose(time, _dt = 0, overview = null) {
            const t = typeof time === 'number' ? time : time.t;
            if (t < introEnd && overview) return lerpPose(overview, trackPoseAt(track, introEnd), t / introEnd);
            return trackPoseAt(track, t);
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
export function keyPoses(source, cameraOptions = {}, overview = null, {
    fps = 30, viewPx = 1200, fraction = 0.3, zoomStep = 0.6, bearingStep = 35, seconds = null,
} = {}) {
    const camera = createFollowCamera(source, cameraOptions);
    const poses = [];
    let kept = null;
    const keep = (pose, t) => {
        poses.push({ ...pose, center: pose.center.slice(), t });
        kept = pose;
    };
    const dt = 1 / fps;
    const end = seconds == null ? source.duration : Math.min(source.duration, Math.max(0, seconds));
    const steps = Math.ceil(end * fps);
    for (let k = 0; k <= steps; k++) {
        const t = Math.min(end, k * dt);
        const pose = camera.pose(t, 0, overview);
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
export function cameraMotion(source, cameraOptions = {}, overview = null, { fps = 60, viewPx = 1200, camera = null } = {}) {
    const cam = camera || createFollowCamera(source, { viewPx, ...cameraOptions });
    const dt = 1 / fps;
    const steps = Math.ceil(source.duration * fps);
    const samples = [];
    for (let k = 0; k <= steps; k++) {
        const t = Math.min(source.duration, k * dt);
        if (t < cam.introEnd) continue;
        const pose = cam.pose(t, dt, overview);
        const head = source.sample(t);
        samples.push({ dt, center: pose.center, zoom: pose.zoom, bearing: pose.bearing, pitch: pose.pitch, head: [head.lon, head.lat] });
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
