// Prototype « globe de toutes les trouvailles » : points et arcs de voyage en
// calque WebGL personnalisé de MapLibre.
//
// Les calques « circle » de MapLibre refont leurs tampons à chaque changement
// de filtre ou de style par point. Ici chaque point porte son instant
// d'apparition dans un tampon écrit UNE fois et trié : une image ne change
// qu'une variable (l'horloge) et la longueur dessinée, quel que soit le nombre
// de points. Un saut dans la lecture ne coûte donc pas plus qu'une image.

import { EARTH_KM, angle, slerp, toLatLon } from './globe3d_story.mjs';

const STRIDE = 8;      // x, y (mercator 0..1), altitude (m), instant (s), r, g, b, type
const FLASH_S = 0.9;
const ARC_FADE_S = 2.6;
const ARC_POINTS = 1600;
const RAD = Math.PI / 180;

const mercX = (lon) => (((lon + 180) / 360) % 1 + 1) % 1;
const mercY = (lat) => 0.5 - Math.log(Math.tan(Math.PI / 4 + Math.min(Math.max(lat, -85), 85) * RAD / 2)) / (2 * Math.PI);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
// Couleurs de la carte claire éclaircies : le vert et le bleu foncés se
// perdaient sur le globe sombre.
const bright = (color) => color.map((c) => 0.28 + 0.72 * c);

// Nombre de points apparus à t : les instants sont triés.
function shownAt(times, t) {
    let lo = 0; let hi = times.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid + 1; else hi = mid; }
    return lo;
}

function findsBuffer(points, story, colorOf) {
    const order = Array.from(story.at, (_, i) => i).sort((a, b) => story.at[a] - story.at[b]);
    const data = new Float32Array(order.length * STRIDE);
    const times = new Float32Array(order.length);
    order.forEach((i, k) => {
        times[k] = story.at[i];
        data.set([mercX(points.lon[i]), mercY(points.lat[i]), 0, story.at[i], ...colorOf(i), 0], k * STRIDE);
    });
    return { data, times };
}

// Chaque voyage : une traînée de points serrés au-dessus du grand cercle, nés
// au passage du voyageur et qui s'effacent derrière lui.
function arcsBuffer(story, color) {
    const rows = []; const times = [];
    story.scenes.slice(0, -1).forEach((s, i) => {
        const n = story.scenes[i + 1];
        const km = angle(s.center, n.center) * EARTH_KM;
        for (let k = 0; k <= ARC_POINTS; k += 1) {
            const u = k / ARC_POINTS;
            const { lat, lon } = toLatLon(slerp(s.center, n.center, u));
            const at = s.end + s.travel * (0.08 + 0.84 * u);
            rows.push(mercX(lon), mercY(lat), Math.sin(Math.PI * u) * km * 1000 * 0.14, at, ...color, 1);
            times.push(at);
        }
    });
    return { data: new Float32Array(rows), times: Float32Array.from(times) };
}

const vertex = (prelude) => `#version 300 es
precision highp float;
${prelude.vertexShaderPrelude}
${prelude.define}
layout(location=0) in vec3 a_pos;
layout(location=1) in float a_at;
layout(location=2) in vec4 a_color;
uniform float u_now, u_size, u_pass;
out vec4 v_color;
out float v_soft;
void main() {
    gl_Position = projectTileWithElevation(a_pos.xy, a_pos.z);
    float age = u_now - a_at;
    if (a_color.a > 0.5) {
        float fade = 1.0 - clamp(age / ${ARC_FADE_S.toFixed(1)}, 0.0, 1.0);
        gl_PointSize = u_size * (0.45 + 0.9 * fade * fade);
        v_color = vec4(a_color.rgb, fade);
        v_soft = 0.6;
    } else if (u_pass > 0.5) {
        float k = clamp(age / ${FLASH_S.toFixed(1)}, 0.0, 1.0);
        gl_PointSize = u_size * (2.0 + 5.0 * k);
        v_color = vec4(mix(a_color.rgb, vec3(1.0), 0.45), 0.5 * (1.0 - k) * (1.0 - k));
        v_soft = 1.0;
    } else {
        gl_PointSize = u_size * (1.0 + 0.9 * exp(-6.0 * age));
        v_color = vec4(a_color.rgb, 0.9);
        v_soft = 0.25;
    }
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec4 v_color;
in float v_soft;
out vec4 color;
void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = v_color.a * (1.0 - smoothstep(1.0 - v_soft, 1.0, d));
    if (a < 0.004) discard;
    color = vec4(v_color.rgb * a, a);
}`;

const UNIFORMS = ['u_projection_matrix', 'u_projection_fallback_matrix', 'u_projection_tile_mercator_coords',
    'u_projection_clipping_plane', 'u_projection_transition', 'u_now', 'u_size', 'u_pass'];

export function createPointsLayer({ points, story, colorOf, arcColor = '#ffd166' }) {
    const programs = new Map();
    let gl = null;
    const sets = {};

    function program(shader) {
        const known = programs.get(shader.variantName);
        if (known) return known;
        const p = gl.createProgram();
        for (const [type, source] of [[gl.VERTEX_SHADER, vertex(shader)], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, source);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        const entry = { p, u: Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(p, n)])) };
        programs.set(shader.variantName, entry);
        return entry;
    }

    function upload({ data, times }) {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        [[3, 0], [1, 3], [4, 4]].forEach(([size, offset], index) => {
            gl.enableVertexAttribArray(index);
            gl.vertexAttribPointer(index, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
        });
        gl.bindVertexArray(null);
        return { vao, buffer, times };
    }

    const layer = {
        id: 'finds', type: 'custom', renderingMode: '2d',
        now: 0, size: 4, drawn: 0,
        onAdd(map, context) {
            gl = context;
            sets.finds = upload(findsBuffer(points, story, (i) => bright(rgb(colorOf(i)))));
            sets.arcs = upload(arcsBuffer(story, rgb(arcColor)));
        },
        onRemove() {
            for (const s of Object.values(sets)) { gl.deleteBuffer(s.buffer); gl.deleteVertexArray(s.vao); }
            for (const { p } of programs.values()) gl.deleteProgram(p);
            programs.clear();
        },
        render(_gl, { shaderData, defaultProjectionData: d }) {
            const { p, u } = program(shaderData);
            gl.useProgram(p);
            gl.uniformMatrix4fv(u.u_projection_matrix, false, d.mainMatrix);
            gl.uniformMatrix4fv(u.u_projection_fallback_matrix, false, d.fallbackMatrix);
            gl.uniform4f(u.u_projection_tile_mercator_coords, ...d.tileMercatorCoords);
            gl.uniform4f(u.u_projection_clipping_plane, ...d.clippingPlane);
            gl.uniform1f(u.u_projection_transition, d.projectionTransition);
            gl.uniform1f(u.u_now, layer.now);
            gl.uniform1f(u.u_size, layer.size);
            gl.disable(gl.DEPTH_TEST);
            gl.enable(gl.BLEND);
            // Lueurs comprises, tout se superpose sans s'additionner : en
            // mélange additif, des centaines de flashs au même endroit
            // brûlaient la région habituelle en une tache blanche.
            gl.blendEquation(gl.FUNC_ADD);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            const draw = (set, from, to, pass) => {
                if (to <= from) return;
                gl.uniform1f(u.u_pass, pass);
                gl.bindVertexArray(set.vao);
                gl.drawArrays(gl.POINTS, from, to - from);
            };
            const shown = shownAt(sets.finds.times, layer.now);
            draw(sets.finds, 0, shown, 0);
            draw(sets.finds, shownAt(sets.finds.times, layer.now - FLASH_S), shown, 1);
            draw(sets.arcs, shownAt(sets.arcs.times, layer.now - ARC_FADE_S), shownAt(sets.arcs.times, layer.now), 0);
            gl.bindVertexArray(null);
            layer.drawn = shown;
        },
    };
    return layer;
}
