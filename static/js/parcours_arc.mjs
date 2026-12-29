// Arc d'un vol (page Parcours) : le tracé d'un trajet en avion, qui n'a ni
// trace ni itinéraire. C'est l'orthodromie (le plus court chemin sur le
// globe), courbée sur la carte vers le pôle — bien visible sur Paris –
// New York, presque droite sur Paris – Nice. Sous ARC_MIN_BULGE, la courbure
// est complétée pour qu'un vol se lise toujours comme un vol.
//
// Un choix de dessin : la distance du trajet reste celle du sol (la
// chronologie remet les km cumulés de l'arc à cette échelle).
//
// Module pur, sans import : testé sous Node (tests/js/parcours_arc.test.mjs).

// Segments de l'arc : moins de 2° d'angle entre deux, lisse à l'écran.
export const ARC_SEGMENTS = 48;
// Flèche minimale à l'écran, en part de la distance entre les deux bouts.
export const ARC_MIN_BULGE = 0.12;
// Flèche sous laquelle l'orthodromie n'a pas de côté net (vol plein nord ou
// plein sud, le long de l'équateur) : l'arc part alors à gauche du sens de
// parcours, l'aller et le retour ne se superposent pas.
const FLAT_BULGE = 0.002;

const DEG = Math.PI / 180;
const MAX_LAT = 85;

const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * DEG) / 2));
const latOf = (y) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / DEG;

// Arc de `a` à `b` ({ lon, lat }) : [[lon, lat], …], extrémités exactes. null
// quand il n'y en a pas à dessiner : bouts confondus ou invalides, ou vol qui
// franchit le méridien 180 — la carte 2D garde les longitudes brutes et le
// traverserait d'un bord à l'autre (la ligne droite reste, comme avant).
export function flightArc(a, b) {
    if (![a?.lon, a?.lat, b?.lon, b?.lat].every(Number.isFinite)) return null;
    if (Math.abs(b.lon - a.lon) >= 180) return null;
    const vector = ({ lon, lat }) => [
        Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG),
    ];
    const u = vector(a);
    const v = vector(b);
    const angle = 2 * Math.asin(Math.min(1, Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]) / 2));
    const sin = Math.sin(angle);
    if (!(angle > 1e-7) || !(sin > 1e-9)) return null;

    // Orthodromie, en Web Mercator (rayon 1).
    const points = [];
    for (let i = 0; i <= ARC_SEGMENTS; i++) {
        const f = i / ARC_SEGMENTS;
        const p = Math.sin((1 - f) * angle) / sin;
        const q = Math.sin(f * angle) / sin;
        const [x, y, z] = [0, 1, 2].map((k) => p * u[k] + q * v[k]);
        points.push([Math.atan2(y, x), mercY(Math.atan2(z, Math.hypot(x, y)) / DEG)]);
    }
    points[0] = [a.lon * DEG, mercY(a.lat)];
    points[ARC_SEGMENTS] = [b.lon * DEG, mercY(b.lat)];

    // Écart à la corde, positif à gauche du sens de parcours.
    const [x0, y0] = points[0];
    const dx = points[ARC_SEGMENTS][0] - x0;
    const dy = points[ARC_SEGMENTS][1] - y0;
    const chord = Math.hypot(dx, dy);
    if (!(chord > 0)) return null;
    let bulge = 0;
    for (const [x, y] of points) {
        const d = (dx * (y - y0) - dy * (x - x0)) / (chord * chord);
        if (Math.abs(d) > Math.abs(bulge)) bulge = d;
    }
    const side = Math.abs(bulge) > FLAT_BULGE ? Math.sign(bulge) : 1;
    const missing = side * Math.max(0, ARC_MIN_BULGE - Math.abs(bulge));
    return points.map(([x, y], i) => {
        if (i === 0) return [a.lon, a.lat];
        if (i === ARC_SEGMENTS) return [b.lon, b.lat];
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (chord * chord)));
        const lift = 4 * t * (1 - t) * missing;
        return [(x - dy * lift) / DEG, latOf(y + dx * lift)];
    });
}
