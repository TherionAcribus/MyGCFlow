// Projection du globe pour les couches OpenLayers de « Mes Géocaches ».
//
// En vue 3D, le fond de carte est celui de MapLibre, mais points, flashs et
// trait restent ceux d'OpenLayers : mêmes sources (donc mêmes filtres, mêmes
// dates), mêmes styles, mêmes clics. Seul change l'endroit où chaque point
// tombe à l'écran — calculé ici, une fois pour la carte graphique
// (`globeShader`) et une fois pour le canevas 2D (`project`).
//
// Même formule que MapLibre : sphère vue en perspective, mélangée au plan
// Mercator entre les zooms ~11 et ~12, puis plan seul.
//
// Avec le relief (globe_relief.mjs), chaque point est soulevé de son altitude.
//
// Module pur : tests/js/globe_projection.test.mjs.

import { EARTH_R } from './globe_relief.mjs';

export const WORLD_M = 2 * Math.PI * 6378137;
const { PI } = Math;
const HIDDEN_FROM = 0.2;   // part de sphère à partir de laquelle la face cachée l'est

// Altitude qui retire un point caché par une montagne (`a_globeHeight`).
export const HIDDEN_HEIGHT = -1e6;

const wrapHalf = (v) => v - Math.floor(v + 0.5);

// Matrice 4×4 (colonnes) × translation (x, y) : en double, pour que le shader
// ne reçoive que de petits écarts au centre de la vue — en simple précision,
// des positions absolues trembleraient au zoom d'une rue.
function translated(m, x, y) {
    const out = Array.from(m);
    for (let i = 0; i < 4; i += 1) out[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i];
    return out;
}

// Pose du globe à une image. `data` : projection d'un calque personnalisé de
// MapLibre ; `center` : centre de sa vue ; `width`, `height` en pixels CSS ;
// `relief` : altitudes dessinées (createRelief), ou null. `exact` : matrice de la
// sphère pour un calcul en JavaScript — celle de `data` compense l'imprécision
// des latitudes sur la carte graphique, et décalerait ici de ~270 m.
export function createProjector({ data, exact, center, width, height, relief = null }) {
    const cx = center.lng / 360 + 0.5;
    const cy = 0.5 - Math.log(Math.tan(PI / 4 + center.lat * PI / 360)) / (2 * PI);
    const k = data.projectionTransition;
    const globe = Array.from(data.mainMatrix);
    const sphere = Array.from(exact || data.mainMatrix);
    const plane = translated(data.fallbackMatrix || data.mainMatrix, cx, cy);
    const clip = Array.from(data.clippingPlane);
    // Un mètre de haut, dans le plan Mercator : l'échelle du centre de la vue.
    const metre = 1 / (2 * PI * EARTH_R * Math.cos(center.lat * PI / 180));
    const rise = plane.slice(8, 12).map((value) => value * metre);
    const toRow = (m, r, x, y, z) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];

    // Altitude affichée d'un lieu, en mètres ; 0 sans relief.
    const heightAt = (mx, my) => relief?.at(mx / WORLD_M + 0.5, 0.5 - my / WORLD_M) || 0;

    return {
        center: [cx, cy], transition: k, globe, plane, clip, heightAt,

        // Mètres Web Mercator (unités d'OpenLayers) → pixels CSS, ou null si
        // le point est derrière la Terre.
        project(mx, my, altitude = heightAt(mx, my)) {
            const rx = wrapHalf(mx / WORLD_M + 0.5 - cx);
            const ry = 0.5 - my / WORLD_M - cy;
            let x = 0; let y = 0; let w = 0;
            if (k > 0) {
                const lon = (cx + rx) * 2 * PI + PI;
                const lat = 2 * Math.atan(Math.exp(PI - (cy + ry) * 2 * PI)) - PI / 2;
                const c = Math.cos(lat);
                const sx = Math.sin(lon) * c; const sy = Math.sin(lat); const sz = Math.cos(lon) * c;
                if (k > HIDDEN_FROM && sx * clip[0] + sy * clip[1] + sz * clip[2] + clip[3] < 0) return null;
                const up = 1 + altitude / EARTH_R;
                x = k * toRow(sphere, 0, sx * up, sy * up, sz * up);
                y = k * toRow(sphere, 1, sx * up, sy * up, sz * up);
                w = k * toRow(sphere, 3, sx * up, sy * up, sz * up);
            }
            if (k < 1) {
                x += (1 - k) * (toRow(plane, 0, rx, ry, 0) + rise[0] * altitude);
                y += (1 - k) * (toRow(plane, 1, rx, ry, 0) + rise[1] * altitude);
                w += (1 - k) * (toRow(plane, 3, rx, ry, 0) + rise[3] * altitude);
            }
            if (!(w > 0)) return null;
            return [(x / w + 1) * width / 2, (1 - y / w) * height / 2];
        },

        // Uniformes du shader. `inverse` : transformation [a…f] qui ramène les
        // positions du tampon d'OpenLayers en mètres Mercator. Ses uniformes
        // n'acceptent que 2 à 4 nombres : matrices en quatre colonnes.
        uniforms(inverse) {
            const [a, b, c, d, e, f] = inverse;
            const out = {
                u_gScale: [a / WORLD_M, -b / WORLD_M, c / WORLD_M, -d / WORLD_M],
                u_gShift: [e / WORLD_M + 0.5 - cx, 0.5 - f / WORLD_M - cy],
                u_gCenter: [cx, cy],
                u_gClip: clip,
                u_gMix: k,
                u_gRise: rise,
            };
            for (let i = 0; i < 4; i += 1) {
                out[`u_gGlobe${i}`] = globe.slice(4 * i, 4 * i + 4);
                out[`u_gPlane${i}`] = plane.slice(4 * i, 4 * i + 4);
            }
            return out;
        },
    };
}

export const GLOBE_UNIFORMS = Object.freeze(['u_gScale', 'u_gShift', 'u_gCenter', 'u_gClip', 'u_gMix', 'u_gRise',
    ...[0, 1, 2, 3].flatMap((i) => [`u_gGlobe${i}`, `u_gPlane${i}`])]);

// Ligne du shader d'OpenLayers qui place un point à l'écran.
const CENTER_LINE = 'vec4 center = u_projectionMatrix * vec4(a_position, 0.0, 1.0);';

const GLSL = `
uniform vec4 u_gScale;
uniform vec2 u_gShift;
uniform vec2 u_gCenter;
uniform vec4 u_gClip;
uniform float u_gMix;
uniform vec4 u_gRise;
attribute float a_globeHeight;
${[0, 1, 2, 3].map((i) => `uniform vec4 u_gGlobe${i};\nuniform vec4 u_gPlane${i};`).join('\n')}
vec4 globeCenter(vec2 p) {
  vec2 rel = u_gScale.xy * p.x + u_gScale.zw * p.y + u_gShift;
  rel.x -= floor(rel.x + 0.5);
  vec2 m = u_gCenter + rel;
  float lon = m.x * TWO_PI + PI;
  float lat = 2.0 * atan(exp(PI - m.y * TWO_PI)) - PI * 0.5;
  vec3 s = vec3(sin(lon) * cos(lat), sin(lat), cos(lon) * cos(lat));
  vec3 h = s * (1.0 + a_globeHeight / ${EARTH_R.toFixed(1)});
  vec4 onGlobe = u_gGlobe0 * h.x + u_gGlobe1 * h.y + u_gGlobe2 * h.z + u_gGlobe3;
  vec4 onPlane = u_gPlane0 * rel.x + u_gPlane1 * rel.y + u_gPlane3 + u_gRise * a_globeHeight;
  vec4 r = mix(onPlane, onGlobe, u_gMix);
  bool behind = u_gMix > ${HIDDEN_FROM.toFixed(1)} && dot(s, u_gClip.xyz) + u_gClip.w < 0.0;
  if (behind || r.w <= 0.0 || a_globeHeight < ${(HIDDEN_HEIGHT / 2).toFixed(1)}) return vec4(9.0, 9.0, 0.0, 1.0);
  return vec4(r.xy / r.w, 0.0, 1.0);
}
`;

// Shader de points d'OpenLayers, projection remplacée. null s'il n'est plus
// reconnu (OpenLayers mis à jour) : la vue 3D s'annonce alors indisponible
// plutôt que de poser les points au mauvais endroit.
export function globeShader(source) {
    if (typeof source !== 'string' || !source.includes(CENTER_LINE) || !source.includes('void main(void) {')) return null;
    return source
        .replace('void main(void) {', `${GLSL}\nvoid main(void) {`)
        .replace(CENTER_LINE, 'vec4 center = globeCenter(a_position);');
}

// Trait de (x0, y0) à (x1, y1), droit sur la carte à plat : sur le globe il se
// courbe. Nombre de morceaux, un par ~2,8° ; un grand saut en a plusieurs, les
// trajets ordinaires un seul.
export function curveSteps(x0, y0, x1, y1) {
    return Math.min(128, Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (WORLD_M / 128))));
}

// Place à l'écran, en pixels CSS, d'une boîte de `w` × `h` mètres Mercator vue
// autour de (x, y) : largeur et hauteur disponibles en son centre, droit devant
// le lecteur. Une carte qui tourne ou s'incline, ou le bord du globe, la
// réduisent ; vue de face et nord en haut, c'est `w / résolution`. null derrière
// la Terre.
const ROOM_STEP_M = 10;
export function roomAt(project, x, y, w, h) {
    const o = project(x, y);
    const e = project(x + ROOM_STEP_M, y);
    const n = project(x, y + ROOM_STEP_M);
    if (!o || !e || !n) return null;
    // Pixels par mètre vers l'est et vers le nord, puis l'inverse : mètres
    // parcourus par pixel vers la droite, et par pixel vers le bas.
    const [ex, ey, nx, ny] = [e[0] - o[0], e[1] - o[1], n[0] - o[0], n[1] - o[1]].map((v) => v / ROOM_STEP_M);
    const det = Math.abs(ex * ny - nx * ey);
    if (!(det > 0)) return [0, 0];
    return [
        det * Math.min(w / Math.abs(ny), h / Math.abs(ey)),
        det * Math.min(w / Math.abs(nx), h / Math.abs(ex)),
    ];
}

// --- Vue courante -------------------------------------------------------------
// Posée par globe3d.js à chaque image de la vue 3D, lue par mapgl.js ; null en 2D.

let current = null;
export const setGlobeProjector = (projector) => { current = projector; };
export const globeProjector = () => current;

// Contours d'un pays dont les longitudes sautent de 180 à −180 : sur une sphère,
// le saut ferait le tour de la Terre. Les longitudes deviennent continues (180,5
// est le point −179,5). Un contour qui entoure le pôle se referme par lui — les
// données posent à sa place un contour réduit au pôle (Antarctique), retiré.
export function unwrapRings(rings) {
    return rings.filter((ring) => ring.some(([, lat]) => Math.abs(lat) < 89.9)).map((ring) => {
        let shift = 0;
        const out = ring.map(([lon, lat], i) => {
            const jump = i > 0 ? lon - ring[i - 1][0] : 0;
            if (Math.abs(jump) > 180) shift -= Math.sign(jump) * 360;
            return [lon + shift, lat];
        });
        if (shift) {
            const pole = ring[0][1] < 0 ? -90 : 90;
            out.push([out.at(-1)[0], pole], [out[0][0], pole], out[0]);
        }
        return out;
    });
}
