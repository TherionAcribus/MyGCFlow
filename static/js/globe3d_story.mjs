// Prototype « globe de toutes les trouvailles » : scénario de la lecture.
//
// Sur seize ans et 90 s de vidéo, un jour dure ~15 ms : au calendrier, une
// semaine à l'autre bout du monde passerait en un dixième de seconde. Le temps
// d'écran est donc réparti par SCÈNES — un séjour dans une même partie du
// monde — reliées par des voyages, et non proportionnel aux dates.
//
// Module pur (ni DOM ni MapLibre) : tests/js/globe3d_story.test.mjs.

const RAD = Math.PI / 180;
export const EARTH_KM = 6371.0088;
// Rayons de regroupement essayés du plus fin au plus large : le premier dont
// les voyages tiennent dans la durée demandée est retenu.
export const SCENE_RADII_KM = Object.freeze([300, 450, 700, 1000, 1500, 2200, 3500, 6000, 21000]);
const TRAVEL_SHARE = 0.6;    // part maximale des voyages et séjours minimaux
const MIN_HOLD_S = 1.6;
const IDLE_DAY_WEIGHT = 0.03;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, k) => a + (b - a) * k;
export const smoother = (u) => { const x = clamp(u, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };

export function toVec(lat, lon) {
    const c = Math.cos(lat * RAD);
    return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}
export function toLatLon([x, y, z]) {
    return { lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lon: Math.atan2(y, x) / RAD };
}
const norm = (v) => { const n = Math.hypot(...v) || 1; return v.map((c) => c / n); };
export const angle = (a, b) => Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));

// Grand cercle ; deux points antipodaux passent par un point intermédiaire
// quelconque plutôt que de diviser par zéro.
export function slerp(a, b, k) {
    const w = angle(a, b);
    if (w < 1e-6) return a;
    if (Math.PI - w < 1e-4) {
        const mid = norm(Math.abs(a[2]) < 0.9 ? [-a[1], a[0], 0] : [1, 0, 0]);
        return k < 0.5 ? slerp(a, mid, k * 2) : slerp(mid, b, k * 2 - 1);
    }
    const s = Math.sin(w);
    const ka = Math.sin((1 - k) * w) / s;
    const kb = Math.sin(k * w) / s;
    return norm([a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb]);
}

export function travelSeconds(km) {
    return clamp(0.8 + 0.5 * Math.log2(1 + km / 400), 1.2, 3.4);
}

function groupDays({ day, lat, lon }) {
    const order = Array.from(day, (_, i) => i).sort((a, b) => day[a] - day[b] || a - b);
    const days = [];
    for (const i of order) {
        let d = days[days.length - 1];
        if (!d || d.day !== day[i]) days.push(d = { day: day[i], items: [], sum: [0, 0, 0] });
        const v = toVec(lat[i], lon[i]);
        d.items.push({ i, v });
        for (let c = 0; c < 3; c += 1) d.sum[c] += v[c];
    }
    for (const d of days) d.center = norm(d.sum);
    return days;
}

export function splitScenes(days, radiusKm) {
    const limit = radiusKm / EARTH_KM;
    const scenes = [];
    for (const d of days) {
        let s = scenes[scenes.length - 1];
        if (!s || angle(norm(s.sum), d.center) > limit) scenes.push(s = { days: [], sum: [0, 0, 0] });
        s.days.push(d);
        // Un jour compte une fois, quel que soit son nombre de caches : un
        // power trail ne tire pas le cadrage à lui.
        for (let c = 0; c < 3; c += 1) s.sum[c] += d.center[c];
    }
    for (const s of scenes) {
        s.center = norm(s.sum);
        const spread = s.days.flatMap((d) => d.items.map((p) => angle(s.center, p.v))).sort((a, b) => a - b);
        s.radius = spread[Math.floor((spread.length - 1) * 0.92)];
        s.count = spread.length;
    }
    return scenes;
}

const travelsOf = (scenes) => scenes.slice(1).map((s, i) => travelSeconds(angle(scenes[i].center, s.center) * EARTH_KM));
const total = (list) => list.reduce((a, b) => a + b, 0);

// points : { day, lat, lon } — tableaux parallèles, `day` en jours entiers.
// Rend l'instant d'apparition de chaque point (`at`, secondes), la pose de la
// caméra et la date affichée à tout instant.
export function buildStory(points, { duration = 90, intro = 3, outro = 4 } = {}) {
    const days = groupDays(points);
    const at = new Float32Array(points.day.length);
    if (!days.length) return null;
    const body = Math.max(duration - intro - outro, 5);

    let scenes; let travels; let radiusKm;
    for (radiusKm of SCENE_RADII_KM) {
        scenes = splitScenes(days, radiusKm);
        travels = travelsOf(scenes);
        if (total(travels) + scenes.length * MIN_HOLD_S <= body * TRAVEL_SHARE) break;
    }
    const minHold = Math.min(MIN_HOLD_S, (body * TRAVEL_SHARE) / scenes.length);
    const spare = Math.max(body - total(travels) - scenes.length * minHold, 0);
    const weights = scenes.map((s) => Math.sqrt(s.days.length));
    const weightSum = total(weights);

    const marks = [];        // [instant, jour] croissants, pour la date affichée
    let t = intro;
    scenes.forEach((s, k) => {
        s.start = t;
        s.end = t + minHold + (spare * weights[k]) / weightSum;
        s.travel = travels[k] || 0;      // voyage qui suit la scène
        // Temps de la scène : surtout les jours de trouvailles, un peu les autres.
        const active = s.days.map((d) => 1 + 0.5 * Math.log2(d.items.length));
        const idle = s.days.map((d, j) => (j ? (d.day - s.days[j - 1].day - 1) * IDLE_DAY_WEIGHT : 0));
        const unit = (s.end - s.start) / (total(active) + total(idle));
        let x = s.start;
        s.days.forEach((d, j) => {
            x += idle[j] * unit;
            marks.push([x, d.day]);
            const span = active[j] * unit;
            d.items.forEach((p, n) => { at[p.i] = x + (span * n) / d.items.length; });
            x += span;
            marks.push([x, d.day]);
        });
        t = s.end + s.travel;
    });

    return { duration: t + outro, intro, outro, radiusKm, scenes, at, marks, lastFind: t };
}

export function dayAt(story, t) {
    const m = story.marks;
    if (t <= m[0][0]) return m[0][1];
    let lo = 0; let hi = m.length - 1;
    if (t >= m[hi][0]) return m[hi][1];
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (m[mid][0] <= t) lo = mid; else hi = mid; }
    const span = m[hi][0] - m[lo][0];
    return Math.floor(lerp(m[lo][1], m[hi][1], span > 0 ? (t - m[lo][0]) / span : 1));
}

// Zoom « planète » (celui de l'équateur) où un cercle de rayon angulaire
// `theta` tient dans la vue. MapLibre grossit le globe avec la latitude à
// zoom égal : toMapZoom retire cet effet.
export function zoomForRadius(theta, minDim) {
    const r = (minDim * 0.42) / Math.sin(clamp(theta, 0.005, Math.PI / 2));
    return Math.log2((r * 2 * Math.PI) / 512);
}
export const toMapZoom = (planetZoom, lat) => planetZoom + Math.log2(Math.max(Math.cos(lat * RAD), 0.05));

// Pose à l'instant t : { lat, lon, zoom (MapLibre), pitch }.
export function poseAt(story, t, { minDim = 900, maxZoom = 4.6, tilt = 35 } = {}) {
    const full = zoomForRadius(Math.PI / 2, minDim);
    const near = Math.max(maxZoom, full);
    const zoomOf = (s) => clamp(zoomForRadius(s.radius * 1.15, minDim), full, near);
    const pose = (v, z) => {
        const { lat, lon } = toLatLon(v);
        return { lat, lon, zoom: toMapZoom(z, lat), planetZoom: z, pitch: tilt * smoother((z - full) / 1.8) };
    };
    const { scenes } = story;
    const first = scenes[0];
    const last = scenes[scenes.length - 1];
    if (t < first.start) {
        // Ouverture : la planète tourne jusqu'à la première scène.
        const k = smoother(t / first.start);
        const c = toLatLon(first.center);
        return pose(toVec(c.lat * lerp(0.4, 1, k), c.lon - 110 * (1 - k)), lerp(full, zoomOf(first), smoother((k - 0.35) / 0.65)));
    }
    if (t >= last.end) {
        const k = smoother((t - last.end) / (story.duration - last.end));
        return pose(last.center, lerp(zoomOf(last), full, k));
    }
    let i = scenes.length - 1;
    while (scenes[i].start > t) i -= 1;
    const s = scenes[i];
    if (t <= s.end) return pose(s.center, zoomOf(s));
    const n = scenes[i + 1];
    const u = (t - s.end) / s.travel;
    const k = smoother(u);
    const z = lerp(zoomOf(s), zoomOf(n), k);
    const wide = clamp(zoomForRadius(Math.min(angle(s.center, n.center) * 0.62, Math.PI / 2), minDim), full, near);
    const dip = Math.max((zoomOf(s) + zoomOf(n)) / 2 - wide, 0) * Math.sin(Math.PI * u) ** 2;
    return pose(slerp(s.center, n.center, k), Math.max(z - dip, full));
}
