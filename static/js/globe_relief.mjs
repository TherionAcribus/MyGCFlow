// Relief en volume du globe de « Mes Géocaches » : altitude d'un lieu et ligne de
// vue jusqu'à la caméra (docs/globe-3d.md).
//
// MapLibre soulève son fond de carte ; OpenLayers dessine les points par-dessus,
// sur un autre canevas. L'altitude est donc relue ici dans les tuiles mêmes que
// MapLibre vient de dessiner, avec son interpolation : un point reste posé sur la
// montagne affichée, même grossière, et non sur la vraie.
//
// Module pur : tests/js/globe_relief.test.mjs.

import { smoothstep } from './survol3d_camera.mjs';

export const EARTH_R = 6371008.8; // rayon de MapLibre
const TAU = 2 * Math.PI;

// Vu de loin, une montagne fait moins d'un pixel, et MapLibre dessine plus
// lentement un fond soulevé : relief absent jusqu'au zoom `RELIEF_FROM` (celui de
// MapLibre), plein deux niveaux plus loin. Sans saut entre les deux.
export const RELIEF_FROM = 6;
export const reliefStrength = (zoom) => smoothstep((zoom - RELIEF_FROM) / 2);

// Relief des tuiles dessinées. `tiles` : { z, x, y } de la tuile à l'écran,
// { sz, sx, sy } de la tuile d'altitude qui la porte (souvent moins fine), et
// `dem` (DEMData de MapLibre : `dim`, `max`, `get(x, y)`). `at(u, v)` : altitude
// exagérée en mètres, (u, v) en part du monde Mercator ; NaN sans tuile.
export function createRelief(tiles, exaggeration) {
    const levels = new Map();
    let max = 0;
    let [west, east, north, south] = [1, 0, 1, 0];
    for (const tile of tiles) {
        const size = 2 ** -tile.z;
        west = Math.min(west, tile.x * size); east = Math.max(east, (tile.x + 1) * size);
        north = Math.min(north, tile.y * size); south = Math.max(south, (tile.y + 1) * size);
        if (!levels.has(tile.z)) levels.set(tile.z, new Map());
        levels.get(tile.z).set(tile.x * 2 ** tile.z + tile.y, tile);
        max = Math.max(max, tile.dem.max ?? 9000);
    }
    const sorted = [...levels].sort((a, b) => b[0] - a[0]).map(([z, map]) => [2 ** z, map]);
    // Tuile d'un lieu : les voisins sont le plus souvent dans celle du précédent.
    let last = null; let ln = 0; let lx = 0; let ly = 0;
    const find = (x, v) => {
        if (last && Math.floor(x * ln) === lx && Math.floor(v * ln) === ly) return last;
        for (const [n, map] of sorted) {
            const i = Math.floor(x * n); const j = Math.floor(v * n);
            const tile = map.get(i * n + j);
            if (tile) { last = tile; ln = n; lx = i; ly = j; return tile; }
        }
        return null;
    };
    return {
        strength: exaggeration,
        max: max * exaggeration,
        at(u, v) {
            const x = u - Math.floor(u);
            if (x < west || x > east || v < north || v > south) return NaN;
            const tile = find(x, v);
            if (!tile) return NaN;
            const { dem } = tile;
            const px = (x * 2 ** tile.sz - tile.sx) * dem.dim;
            const py = (v * 2 ** tile.sz - tile.sy) * dem.dim;
            const i = Math.floor(px); const j = Math.floor(py);
            const fx = px - i; const fy = py - j;
            return exaggeration * ((dem.get(i, j) * (1 - fx) + dem.get(i + 1, j) * fx) * (1 - fy)
                + (dem.get(i, j + 1) * (1 - fx) + dem.get(i + 1, j + 1) * fx) * fy);
        },
        // La même, sans interpolation : assez pour un horizon.
        rough(u, v) {
            const x = u - Math.floor(u);
            const tile = find(x, v);
            if (!tile) return NaN;
            const { dem } = tile;
            return exaggeration * dem.get(Math.floor((x * 2 ** tile.sz - tile.sx) * dem.dim),
                Math.floor((v * 2 ** tile.sz - tile.sy) * dem.dim));
        },
    };
}

// Altitude du centre de la vue : moyenne du terrain alentour (`span`, en part du
// monde), pour que la caméra ne tressaute pas à chaque crête survolée.
export function groundAround(relief, u, v, span) {
    let sum = 0;
    let count = 0;
    for (let i = -2; i <= 2; i += 1) {
        for (let j = -2; j <= 2; j += 1) {
            const h = relief.at(u + i * span / 4, v + j * span / 4);
            if (Number.isFinite(h)) { sum += h; count += 1; }
        }
    }
    return count ? sum / count : 0;
}

const HALF_FOV_TAN = 1 / 3; // demi-hauteur de l'écran ÷ distance de la caméra (MapLibre)
const COLUMNS = 320;
const STEPS = 160;

// Horizon vu de la caméra : dans chaque direction et à chaque distance, la plus
// haute pente rencontrée jusque-là. Un balayage par direction sert à tous les points, là où
// un rayon par point coûtait 100 ms pour 15 000 trouvailles.
//
// `u`, `v`, `elevation` : point visé ; `distance` : mètres jusqu'à la caméra ;
// `focal` : la même, en pixels ; `aspect` : largeur ÷ hauteur de l'écran.
// Renvoie (u, v, altitude) → caché ou non.
export function createHorizon(relief, { u, v, elevation, distance, pitch, bearing, focal, aspect }) {
    const p = pitch * Math.PI / 180;
    const b = bearing * Math.PI / 180;
    const lat = 2 * Math.atan(Math.exp((0.5 - v) * TAU)) - Math.PI / 2;
    const metres = TAU * EARTH_R * Math.cos(lat);
    const back = distance * Math.sin(p);
    const camU = u - back * Math.sin(b) / metres;
    const camV = v + back * Math.cos(b) / metres;
    const altitude = elevation + distance * Math.cos(p);

    // L'échelle Mercator varie avec la latitude : mètres par unité, en moyenne
    // entre la caméra et un lieu à `dv`.
    const camLat = 2 * Math.atan(Math.exp((0.5 - camV) * TAU)) - Math.PI / 2;
    const scale = TAU * EARTH_R * Math.cos(camLat);
    const drift = Math.PI * Math.sin(camLat);
    const slopeTo = (height, r, dv) => {
        const s = r * scale * (1 + drift * dv);
        return (height - altitude) / s - s / (2 * EARTH_R); // la Terre est ronde
    };

    // Part du sol à l'écran : du bas (`low`) au haut (`high`), en angles depuis
    // l'aplomb de la caméra.
    const half = Math.atan(HALF_FOV_TAN);
    const low = p - half;
    const high = Math.min(p + half, 1.5);
    const spread = low > 0.05 ? Math.atan(HALF_FOV_TAN * aspect * Math.cos(half) / Math.sin(low)) * 1.05 : Math.PI;
    const above = Math.max(50, altitude);
    const sky = Math.sqrt(2 * EARTH_R * above) + Math.sqrt(2 * EARTH_R * Math.max(0, relief.max));
    // Un sommet hors de l'écran, sous son bord bas, peut cacher un point : on part
    // de plus près.
    const near = Math.max(above * Math.tan(Math.max(low, 0.05)) / 3, 20);
    const far = Math.max(near * 2, Math.min(sky, above * Math.tan(high) * 1.5));
    const growth = Math.log(far / near) / (STEPS - 1);
    const turn = 2 * spread / (COLUMNS - 1);
    const r0 = near / scale;

    const columns = new Array(COLUMNS); // balayées à la demande : là où il y a des points
    const radii = Float64Array.from({ length: STEPS }, (_, k) => r0 * Math.exp(k * growth));
    const sweep = (c) => {
        const slopes = new Float32Array(STEPS);
        const angle = b - spread + c * turn;
        const [du, dv] = [Math.sin(angle), -Math.cos(angle)];
        let top = -Infinity;
        for (let k = 0; k < STEPS; k += 1) {
            const r = radii[k];
            const height = relief.rough(camU + du * r, camV + dv * r);
            if (height === height) { // pas NaN
                const slope = slopeTo(height, r, dv * r);
                if (slope > top) top = slope;
            }
            slopes[k] = top;
        }
        columns[c] = slopes;
        return slopes;
    };

    const margin = 2 / focal;
    return (pu, pv, height) => {
        let du = pu - camU;
        du -= Math.round(du);
        const dv = pv - camV;
        const r = Math.hypot(du, dv);
        // Le pas du lieu lui-même ne le cache pas.
        const k = Math.floor(Math.log(r / r0) / growth - 0.5);
        if (!(k >= 0)) return false;
        let side = Math.atan2(du, -dv) - b;
        side -= TAU * Math.round(side / TAU);
        const c = (side + spread) / turn;
        if (c < 0 || c > COLUMNS - 1) return false;
        const row = Math.min(k, STEPS - 1);
        // Les deux directions voisines d'accord : pas de point perdu au bord d'une crête.
        const [c0, c1] = [Math.floor(c), Math.ceil(c)];
        const top = Math.min((columns[c0] || sweep(c0))[row], (columns[c1] || sweep(c1))[row]);
        const slope = slopeTo(height, r, dv);
        return slope < top - margin * (1 + slope * slope);
    };
}
