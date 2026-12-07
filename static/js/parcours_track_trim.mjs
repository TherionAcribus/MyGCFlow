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

function interpolate(a, b, t) {
    if (b[2] === a[2]) return [a[0], a[1], t];
    const f = (t - a[2]) / (b[2] - a[2]);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, t];
}

// Morceaux d'un segment dans [low, high], bornes interpolées (un segment
// aux heures non croissantes peut en donner plusieurs) ; un morceau de
// moins de deux points est écarté.
function clipSegment(segment, low, high) {
    const pieces = [];
    let current = [];
    let prev = null;
    for (const point of segment) {
        const t = point[2];
        if (t >= low && t <= high) {
            if (current.length === 0 && prev) current.push(interpolate(prev, point, prev[2] < low ? low : high));
            current.push(point);
        } else {
            if (current.length) {
                current.push(interpolate(prev, point, t > high ? high : low));
                pieces.push(current);
                current = [];
            } else if (prev && Math.min(prev[2], t) < low && Math.max(prev[2], t) > high) {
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
