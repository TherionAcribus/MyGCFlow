// Ambiance météo de la lecture d'un parcours (docs/parcours.md, « Météo ») :
// quel temps peindre à une position, et quelle lumière d'après la hauteur du
// soleil. Le dessin est dans parcours_ambience_draw.mjs.
//
// Module pur (aucun DOM) : testé par node --test.

export const AMBIENCES = Object.freeze(['none', 'light', 'normal', 'strong']);
export const AMBIENCE_STRENGTH = Object.freeze({ none: 0, light: 0.55, normal: 1, strong: 1.5 });

// Part du soleil qui perce : la lumière dorée ne traverse pas un ciel couvert.
const CLEARNESS = Object.freeze({ clear: 1, partly: 0.8, fog: 0.35 });
const CLOUDED = 0.2;

const RAD = Math.PI / 180;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (v) => { const x = clamp01(v); return x * x * (3 - 2 * x); };

// Hauteur et azimut du soleil (degrés ; azimut depuis le nord, vers l'est) à
// un instant Unix. Formules basse précision de l'Astronomical Almanac :
// mieux que le dixième de degré, sans réfraction.
export function sunPosition(seconds, lat, lon) {
    const days = seconds / 86400 - 10957.5;                 // depuis J2000
    const g = (357.529 + 0.98560028 * days) * RAD;
    const l = (280.459 + 0.98564736 * days + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
    const e = (23.439 - 0.00000036 * days) * RAD;
    const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
    const dec = Math.asin(Math.sin(e) * Math.sin(l));
    const hour = (280.46061837 + 360.98564736629 * days + lon) * RAD - ra;
    const phi = lat * RAD;
    const altitude = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(hour));
    const azimuth = Math.atan2(-Math.sin(hour), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(hour));
    return { altitude: altitude / RAD, azimuth: ((azimuth / RAD) % 360 + 360) % 360 };
}

function runIndexAt(track, qf) {
    let i = 0;
    while (i + 1 < track.runs.length && track.runs[i + 1].fromQ <= qf) i++;
    return i;
}

// Temps à peindre à `qf` : [{ sky, weight, wind, seed }], le précédent
// s'effaçant pendant `fadeQ` quanta. Un ciel clair ou inconnu ne peint rien.
export function ambienceAt(track, qf, fadeQ = 8) {
    if (!track?.runs?.length) return [];
    const i = runIndexAt(track, qf);
    const mix = i === 0 || fadeQ <= 0 ? 1 : clamp01((qf - track.runs[i].fromQ) / fadeQ);
    const layers = [];
    const push = (index, weight) => {
        const run = track.runs[index];
        if (weight > 0 && run.sky && run.sky !== 'clear') layers.push({ sky: run.sky, weight, wind: run.wind || 0, seed: index });
    };
    if (mix < 1) push(i - 1, 1 - mix);
    push(i, mix);
    return layers;
}

// Hauteur du soleil à `qf`, interpolée entre deux quanta ; null sans relevé.
function sunAt(track, qf) {
    const sun = track?.sun;
    if (!sun?.length) return null;
    const q = Math.min(sun.length - 1, Math.max(0, Math.floor(qf)));
    const a = sun[q];
    const b = sun[Math.min(sun.length - 1, q + 1)];
    if (!a || !b) return a || b || null;
    return { altitude: a.altitude + (b.altitude - a.altitude) * clamp01(qf - q), east: a.east };
}

// Lumière à `qf` : { dark (0 jour à 1 nuit), warm (0 à 1, soleil bas), east
// (soleil à l'est : le matin) } ; null en plein jour ou sans relevé.
export function lightAt(track, qf, fadeQ = 8) {
    const sun = sunAt(track, qf);
    if (!sun) return null;
    const { altitude, east } = sun;
    const dark = smooth((0.5 - altitude) / 10);
    const low = smooth((10 - altitude) / 8) * smooth((altitude + 6) / 6);
    const i = runIndexAt(track, qf);
    const clearness = (sky) => (sky === null || sky === undefined ? 1 : (CLEARNESS[sky] ?? CLOUDED));
    const mix = i === 0 || fadeQ <= 0 ? 1 : clamp01((qf - track.runs[i].fromQ) / fadeQ);
    const now = clearness(track.runs[i]?.sky);
    const warm = low * (mix < 1 ? clearness(track.runs[i - 1].sky) * (1 - mix) + now * mix : now);
    return dark > 0.001 || warm > 0.001 ? { dark, warm, east } : null;
}

// Heure « équivalente » (minutes) de la vue 3D, dont l'éclairage est réglé
// sur une journée type (lightingAt de survol3d_camera.mjs) : même teinte pour
// la même hauteur de soleil, été comme hiver. null sans relevé.
const CLOCK_KEYS = [[-12, 0], [-6, 300], [2, 390], [10, 510]];
export function lightClockAt(track, qf) {
    const sun = sunAt(track, qf);
    if (!sun) return null;
    const { altitude, east } = sun;
    const evening = [0, 180, 270, 390];                     // minutes avant minuit
    let minutes = altitude <= -12 ? 0 : 510;
    let before = altitude <= -12 ? 0 : 390;
    for (let i = 1; i < CLOCK_KEYS.length; i++) {
        const [a0, m0] = CLOCK_KEYS[i - 1];
        const [a1, m1] = CLOCK_KEYS[i];
        if (altitude > a0 && altitude <= a1) {
            const f = (altitude - a0) / (a1 - a0);
            minutes = m0 + (m1 - m0) * f;
            before = evening[i - 1] + (evening[i] - evening[i - 1]) * f;
        }
    }
    return east ? minutes : 1440 - before;
}

// Passage le plus parlant de la lecture, pour l'essai depuis les réglages :
// quantum de départ, null quand rien ne se verrait. `fromQ` : fin du carton
// d'ouverture, qui efface l'ambiance.
const SHOWCASE = ['thunder', 'snow', 'heavy_rain', 'rain', 'fog', 'drizzle', 'partly', 'overcast'];
export function showcaseQ(track, { ambience = true, light = true, fromQ = 0 } = {}) {
    if (!track?.runs?.length) return null;
    let best = null;
    if (ambience) {
        track.runs.forEach((run, i) => {
            const rank = SHOWCASE.indexOf(run.sky);
            const toQ = track.runs[i + 1]?.fromQ ?? track.temps.length;
            if (rank < 0 || toQ <= fromQ) return;
            if (!best || rank < best.rank) best = { rank, q: Math.max(fromQ, run.fromQ) };
        });
    }
    // Un simple passage de nuages s'efface devant un coucher de soleil.
    if (light && (!best || best.rank >= SHOWCASE.indexOf('partly'))) {
        for (let q = Math.ceil(fromQ); q < track.temps.length; q++) {
            const l = lightAt(track, q, 0);
            if (l && (l.warm > 0.3 || l.dark > 0.3)) return Math.max(fromQ, q - 5);
        }
    }
    return best ? best.q : null;
}
