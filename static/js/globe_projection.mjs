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
// Module pur : tests/js/globe_projection.test.mjs.

export const WORLD_M = 2 * Math.PI * 6378137;
const { PI } = Math;
const HIDDEN_FROM = 0.2;   // part de sphère à partir de laquelle la face cachée l'est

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
// MapLibre ; `center` : centre de sa vue ; `width`, `height` en pixels CSS.
export function createProjector({ data, center, width, height }) {
    const cx = center.lng / 360 + 0.5;
    const cy = 0.5 - Math.log(Math.tan(PI / 4 + center.lat * PI / 360)) / (2 * PI);
    const k = data.projectionTransition;
    const globe = Array.from(data.mainMatrix);
    const plane = translated(data.fallbackMatrix || data.mainMatrix, cx, cy);
    const clip = Array.from(data.clippingPlane);
    const toRow = (m, r, x, y, z) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];

    return {
        center: [cx, cy], transition: k, globe, plane, clip,

        // Mètres Web Mercator (unités d'OpenLayers) → pixels CSS, ou null si
        // le point est derrière la Terre.
        project(mx, my) {
            const rx = wrapHalf(mx / WORLD_M + 0.5 - cx);
            const ry = 0.5 - my / WORLD_M - cy;
            let x = 0; let y = 0; let w = 0;
            if (k > 0) {
                const lon = (cx + rx) * 2 * PI + PI;
                const lat = 2 * Math.atan(Math.exp(PI - (cy + ry) * 2 * PI)) - PI / 2;
                const c = Math.cos(lat);
                const sx = Math.sin(lon) * c; const sy = Math.sin(lat); const sz = Math.cos(lon) * c;
                if (k > HIDDEN_FROM && sx * clip[0] + sy * clip[1] + sz * clip[2] + clip[3] < 0) return null;
                x = k * toRow(globe, 0, sx, sy, sz);
                y = k * toRow(globe, 1, sx, sy, sz);
                w = k * toRow(globe, 3, sx, sy, sz);
            }
            if (k < 1) {
                x += (1 - k) * toRow(plane, 0, rx, ry, 0);
                y += (1 - k) * toRow(plane, 1, rx, ry, 0);
                w += (1 - k) * toRow(plane, 3, rx, ry, 0);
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
            };
            for (let i = 0; i < 4; i += 1) {
                out[`u_gGlobe${i}`] = globe.slice(4 * i, 4 * i + 4);
                out[`u_gPlane${i}`] = plane.slice(4 * i, 4 * i + 4);
            }
            return out;
        },
    };
}

export const GLOBE_UNIFORMS = Object.freeze(['u_gScale', 'u_gShift', 'u_gCenter', 'u_gClip', 'u_gMix',
    ...[0, 1, 2, 3].flatMap((i) => [`u_gGlobe${i}`, `u_gPlane${i}`])]);

// Ligne du shader d'OpenLayers qui place un point à l'écran.
const CENTER_LINE = 'vec4 center = u_projectionMatrix * vec4(a_position, 0.0, 1.0);';

const GLSL = `
uniform vec4 u_gScale;
uniform vec2 u_gShift;
uniform vec2 u_gCenter;
uniform vec4 u_gClip;
uniform float u_gMix;
${[0, 1, 2, 3].map((i) => `uniform vec4 u_gGlobe${i};\nuniform vec4 u_gPlane${i};`).join('\n')}
vec4 globeCenter(vec2 p) {
  vec2 rel = u_gScale.xy * p.x + u_gScale.zw * p.y + u_gShift;
  rel.x -= floor(rel.x + 0.5);
  vec2 m = u_gCenter + rel;
  float lon = m.x * TWO_PI + PI;
  float lat = 2.0 * atan(exp(PI - m.y * TWO_PI)) - PI * 0.5;
  vec3 s = vec3(sin(lon) * cos(lat), sin(lat), cos(lon) * cos(lat));
  vec4 onGlobe = u_gGlobe0 * s.x + u_gGlobe1 * s.y + u_gGlobe2 * s.z + u_gGlobe3;
  vec4 onPlane = u_gPlane0 * rel.x + u_gPlane1 * rel.y + u_gPlane3;
  vec4 r = mix(onPlane, onGlobe, u_gMix);
  bool behind = u_gMix > ${HIDDEN_FROM.toFixed(1)} && dot(s, u_gClip.xyz) + u_gClip.w < 0.0;
  if (behind || r.w <= 0.0) return vec4(9.0, 9.0, 0.0, 1.0);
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
