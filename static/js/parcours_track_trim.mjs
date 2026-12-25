// Raccourcir une trace GPS (page Parcours, docs/parcours.md « Raccourcir
// une trace ») : géométrie côté page de l'éditeur de coupe.
//
// Une trace est une liste de segments [[lon, lat, t], ...] (t : secondes
// UTC). La coupe porte sur un intervalle de temps — le serveur l'applique
// (parcours_tracks.cut_segments) ; ici, l'aperçu de la partie choisie sur
// la carte (`clipSegments`, mêmes bornes interpolées que le serveur) et
// l'instant visé par un clic sur la trace (`nearestTime`).
//
// Module pur (ni DOM ni OpenLayers) : testé par node --test.

// [début, fin] des instants de la trace, ou null sans point.
export function trackTimeSpan(segments) {
    let low = Infinity;
    let high = -Infinity;
    for (const segment of segments || []) {
        for (const point of segment) {
            if (point[2] < low) low = point[2];
            if (point[2] > high) high = point[2];
        }
    }
    return Number.isFinite(low) ? [low, high] : null;
}

// Trou d'enregistrement : plus de CUT_GAP_S ET plus de CUT_GAP_M entre deux
// points — une borne qui y tombe n'invente pas de point (même règle que
// parcours_tracks.py ; une pause, deux points confondus, reste interpolée).
export const CUT_GAP_S = 30 * 60;
export const CUT_GAP_M = 50;
const EARTH_M = 6_371_008.8;

function bridged(a, b) {
    if (Math.abs(b[2] - a[2]) <= CUT_GAP_S) return true;
    const rad = Math.PI / 180;
    const dx = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad) * EARTH_M;
    const dy = (b[1] - a[1]) * rad * EARTH_M;
    return Math.hypot(dx, dy) <= CUT_GAP_M;
}

function interpolate(a, b, t) {
    if (b[2] === a[2]) return [a[0], a[1], t];
    const f = (t - a[2]) / (b[2] - a[2]);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, t];
}

// Morceaux d'un segment dans [low, high], bornes interpolées sauf dans un
// trou d'enregistrement (un segment
// aux heures non croissantes peut en donner plusieurs) ; un morceau de
// moins de deux points est écarté.
function clipSegment(segment, low, high) {
    const pieces = [];
    let current = [];
    let prev = null;
    for (const point of segment) {
        const t = point[2];
        const bridges = !!prev && bridged(prev, point);
        if (t >= low && t <= high) {
            if (current.length === 0 && bridges) current.push(interpolate(prev, point, prev[2] < low ? low : high));
            current.push(point);
        } else {
            if (current.length) {
                if (bridges) current.push(interpolate(prev, point, t > high ? high : low));
                pieces.push(current);
                current = [];
            } else if (bridges && Math.min(prev[2], t) < low && Math.max(prev[2], t) > high) {
                const [first, second] = prev[2] < t ? [low, high] : [high, low];
                pieces.push([interpolate(prev, point, first), interpolate(prev, point, second)]);
            }
        }
        prev = point;
    }
    if (current.length) pieces.push(current);
    // Borne tombée sur un point existant : pas de doublon.
    const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    return pieces
        .map((piece) => piece.filter((point, i) => i === 0 || !same(point, piece[i - 1])))
        .filter((piece) => piece.length >= 2);
}

// Partie de la trace entre `start` et `end` (secondes UTC).
export function clipSegments(segments, start, end) {
    return (segments || []).flatMap((segment) => clipSegment(segment, start, end));
}

// Instant de la trace le plus proche de `at` : projection sur chaque
// tronçon (coordonnées planes données par `toXY(point)`, par exemple les
// pixels de la carte), heure interpolée le long du tronçon. Renvoie
// { t, dist } (distance dans l'unité de `toXY`), ou null sans tronçon.
export function nearestTime(segments, at, toXY) {
    let best = null;
    for (const segment of segments || []) {
        const xy = segment.map(toXY);
        if (segment.length === 1) {
            const dist = Math.hypot(xy[0][0] - at[0], xy[0][1] - at[1]);
            if (!best || dist < best.dist) best = { t: segment[0][2], dist };
            continue;
        }
        for (let i = 0; i + 1 < segment.length; i++) {
            const [ax, ay] = xy[i];
            const [bx, by] = xy[i + 1];
            const dx = bx - ax;
            const dy = by - ay;
            const len2 = dx * dx + dy * dy;
            const f = len2 > 0 ? Math.max(0, Math.min(1, ((at[0] - ax) * dx + (at[1] - ay) * dy) / len2)) : 0;
            const dist = Math.hypot(ax + f * dx - at[0], ay + f * dy - at[1]);
            if (!best || dist < best.dist) {
                best = { t: segment[i][2] + f * (segment[i + 1][2] - segment[i][2]), dist };
            }
        }
    }
    return best;
}

// Poignée déplacée par un clic à l'instant `t` : la plus proche dans le
// temps (à égalité, le début). Renvoie le nouvel intervalle.
export function moveNearestHandle({ start, end }, t) {
    return Math.abs(t - start) <= Math.abs(t - end) ? { start: Math.min(t, end), end } : { start, end: Math.max(t, start) };
}

// --- Journées du parcours ------------------------------------------------------
//
// Une trace peut couvrir plusieurs jours (archive hebdomadaire du GPS, montre
// jamais arrêtée…) alors que le parcours n'en couvre qu'un : l'éditeur ne
// travaille que sur une journée du parcours à la fois, à l'heure locale du
// parcours (`offsetMin`, minutes à ajouter à l'UTC).

// Journées « AAAA-MM-JJ » de `dateStart` à `dateEnd` (incluses).
export function parcoursDates(dateStart, dateEnd) {
    const out = [];
    const first = Date.parse(`${dateStart}T00:00:00Z`);
    const last = Date.parse(`${dateEnd || dateStart}T00:00:00Z`);
    if (!Number.isFinite(first) || !Number.isFinite(last)) return out;
    for (let ms = first; ms <= last && out.length < 400; ms += 86_400_000) {
        out.push(new Date(ms).toISOString().slice(0, 10));
    }
    return out;
}

// [début, fin[ d'une journée locale, en secondes UTC.
export function dayBounds(day, offsetMin = 0) {
    const start = Date.parse(`${day}T00:00:00Z`) / 1000 - offsetMin * 60;
    return [start, start + 86_400];
}

// `offsetMin` : décalage uniforme en minutes, ou fonction date → minutes
// (résolution par journée, parcours_tracks.mjs) — chaque journée est
// bornée avec SON décalage, le changement d'heure en cours de parcours
// ne décale plus les minuits des jours suivants.
function offsetFn(offsetMin) {
    if (typeof offsetMin === 'function') return offsetMin;
    if (typeof offsetMin?.forDay === 'function') return offsetMin.forDay;
    const minutes = Number.isFinite(offsetMin) ? offsetMin : 0;
    return () => minutes;
}

// Journées du parcours que la trace touche : [{ day, bounds, range }] —
// `range` : premier et dernier point ENREGISTRÉS dans la journée (pas de
// bord interpolé : une trace d'un seul tenant sur plusieurs jours ne
// proposerait sinon que minuit à minuit).
export function trimDays(segments, dateStart, dateEnd, offsetMin = 0) {
    const forDay = offsetFn(offsetMin);
    const out = [];
    for (const day of parcoursDates(dateStart, dateEnd)) {
        const bounds = dayBounds(day, forDay(day));
        let low = Infinity;
        let high = -Infinity;
        for (const segment of segments || []) {
            for (const point of segment) {
                if (point[2] < bounds[0] || point[2] >= bounds[1]) continue;
                if (point[2] < low) low = point[2];
                if (point[2] > high) high = point[2];
            }
        }
        if (high > low) out.push({ day, bounds, range: [low, high] });
    }
    return out;
}

// Dates du parcours en secondes UTC [début de la première journée, fin de
// la dernière], et si la trace en déborde.
export function parcoursWindow(segments, dateStart, dateEnd, offsetMin = 0) {
    const forDay = offsetFn(offsetMin);
    const dates = parcoursDates(dateStart, dateEnd);
    if (!dates.length) return null;
    const window = [dayBounds(dates[0], forDay(dates[0]))[0], dayBounds(dates[dates.length - 1], forDay(dates[dates.length - 1]))[1]];
    const span = trackTimeSpan(segments);
    return { window, overflows: !!span && (span[0] < window[0] || span[1] > window[1]) };
}

// Coupes envoyées au serveur pour « Garder cette partie » [start, end] de
// la journée `bounds` (dont la trace couvre `range`) : ce qui déborde des
// dates du parcours s'en va (`window`, si la trace en déborde), puis le
// début et la fin de la journée, jusqu'à ses bornes — les autres journées
// du parcours ne bougent pas.
export function keepOps({ start, end }, { range, bounds, window = null, overflows = false }) {
    const ops = [];
    if (overflows && window) ops.push({ start: window[0], end: window[1], mode: 'keep' });
    if (start > range[0]) ops.push({ start: bounds[0], end: start, mode: 'remove' });
    if (end < range[1]) ops.push({ start: end, end: bounds[1], mode: 'remove' });
    return ops;
}

// --- Repères des caches ------------------------------------------------------
//
// Arrivée à la première cache et départ de la dernière cache de la journée,
// sur l'échelle des curseurs : où couper l'approche depuis le parking ou
// le retour. `stops` : étapes reconstruites de la journée, dans l'ordre
// (arrivalMin, visitMin : minutes locales depuis minuit) ; `isCache` écarte
// lieux, bases et retours au parking ; `dayStart` : minuit local en
// secondes UTC (dayBounds). Une cache calée sur la trace éditée
// (`trackTimes(stop)` → { t, leaveT } du rattachement, parcours_tracks.mjs)
// prend ses heures sur la trace : la durée de visite reconstruite n'est
// qu'une estimation selon le type (40 min pour une multi). Renvoie [] sans
// cache à l'heure connue, sinon [{ kind: 'first' | 'last', t, stop, onTrack }].
export function cacheMarks(stops, dayStart, isCache, trackTimes = () => null) {
    const caches = (stops || []).filter((stop) => isCache(stop) && Number.isFinite(stop.arrivalMin));
    if (!caches.length || !Number.isFinite(dayStart)) return [];
    const first = caches[0];
    const last = caches[caches.length - 1];
    const firstOnTrack = trackTimes(first);
    const lastOnTrack = trackTimes(last);
    return [
        firstOnTrack && Number.isFinite(firstOnTrack.t)
            ? { kind: 'first', t: Math.round(firstOnTrack.t), stop: first, onTrack: true }
            : { kind: 'first', t: Math.round(dayStart + first.arrivalMin * 60), stop: first, onTrack: false },
        lastOnTrack && Number.isFinite(lastOnTrack.leaveT)
            ? { kind: 'last', t: Math.round(lastOnTrack.leaveT), stop: last, onTrack: true }
            : { kind: 'last', t: Math.round(dayStart + (last.arrivalMin + (last.visitMin || 0)) * 60), stop: last, onTrack: false },
    ];
}
