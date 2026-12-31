// Apparence des étapes et du trait de la page Parcours : bloc du thème
// `points.parcours_style` (docs/parcours.md).
//
// Copie de parcours_style.py (source de vérité des défauts, choix et bornes) ;
// tests/js/parcours_style.test.mjs compare les deux via
// tests/fixtures/parcours/parcours_style.json.
//
// Module pur (aucun DOM, ni OpenLayers) : testé par node --test.
import { MODE_COLORS, TRAVEL_MODES } from './parcours_modes.mjs';

export const PARCOURS_STYLE_KINDS = Object.freeze(['find', 'lab', 'dnf', 'place', 'base']);
export const PARCOURS_STYLE_CHOICES = Object.freeze({
    render: Object.freeze(['stops', 'theme']),
    color_by: Object.freeze(['kind', 'day', 'type']),
    numbers: Object.freeze(['trip', 'day', 'none']),
    plan_line: Object.freeze(['dashed', 'solid', 'none']),
    play_past: Object.freeze(['normal', 'dim', 'dim_days']),
    trail_color_by: Object.freeze(['single', 'day', 'mode', 'temperature']),
});
// Modes de transport qui ont leur couleur de trait (`mode_colors`) ; la nuit
// garde la couleur unique (`trail_color`).
export { TRAVEL_MODES as PARCOURS_TRAVEL_MODES };
// Mise en avant des PF donnés et des DNF (`emphasis`, EMPHASIS_* de
// parcours_style.py).
export const PARCOURS_EMPHASIS_KINDS = Object.freeze(['favorite', 'dnf']);
export const PARCOURS_EMPHASIS_CHOICES = Object.freeze({
    symbol: Object.freeze(['heart', 'star', 'cross', 'question', 'exclamation']),
    halo: Object.freeze(['none', 'glow', 'ring']),
    effect: Object.freeze(['none', 'burst', 'sparkle', 'wave', 'pulse', 'shake']),
    intensity: Object.freeze(['low', 'normal', 'high']),
});
// `grow` : agrandissement de la pastille (%) ; `duration` : durée de l'effet
// en quanta (dixièmes de seconde d'écran au rythme naturel).
export const PARCOURS_EMPHASIS_RANGES = Object.freeze({
    grow: Object.freeze([0, 60]),
    duration: Object.freeze([6, 40]),
});
export const EMPHASIS_SYMBOLS = Object.freeze({
    heart: '♥', star: '★', cross: '✕', question: '?', exclamation: '!',
});

export function emphasisDefaults() {
    return {
        favorite: {
            mark: true, symbol: 'heart', color: '#e03131', halo: 'none', grow: 0,
            effect: 'burst', duration: 12, intensity: 'normal',
        },
        dnf: {
            mark: false, symbol: 'cross', color: '#f08c00', halo: 'none', grow: 0,
            effect: 'none', duration: 12, intensity: 'normal',
        },
    };
}

export const PARCOURS_STYLE_RANGES = Object.freeze({
    size: Object.freeze([7, 18]),
    trail_width: Object.freeze([1, 12]),
    trail_opacity: Object.freeze([10, 100]),
});

// Couleurs des journées par défaut (DAY_PALETTE de parcours_style.py) ; la
// palette du thème (`day_palette`) en compte de 2 à 12 (PALETTE_SIZE),
// reprises au début au-delà de la dernière.
export const PARCOURS_DAY_PALETTE = Object.freeze([
    '#1971c2', '#e8590c', '#2f9e44', '#c2255c',
    '#0c8599', '#6741d9', '#5c940d', '#9c5221',
]);
export const PARCOURS_PALETTE_SIZE = Object.freeze([2, 12]);

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function parcoursStyleDefaults() {
    return {
        render: 'stops',
        size: 11,
        numbers: 'trip',
        color_by: 'kind',
        colors: { find: '#0072c6', lab: '#f59f00', dnf: '#868e96', place: '#ae3ec9', base: '#343a40' },
        plan_line: 'dashed',
        trail_color: '#00b8d4',
        trail_color_by: 'single',
        temperature_legend: true,
        mode_colors: { ...MODE_COLORS },
        day_palette: [...PARCOURS_DAY_PALETTE],
        trail_width: 3,
        trail_opacity: 100,
        play_current: true,
        play_past: 'normal',
        play_preview: false,
        emphasis: emphasisDefaults(),
    };
}

function color(value, fallback) {
    return typeof value === 'string' && HEX_RE.test(value) ? value.toLowerCase() : fallback;
}

function integer(value, fallback, [low, high]) {
    if (typeof value === 'boolean' || value === null || value === '') return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.round(Math.min(high, Math.max(low, number)));
}

// Comme _palette : couleurs valides en minuscules, 12 au plus ; moins de 2 :
// `fallback`.
function palette(value, fallback) {
    if (!Array.isArray(value)) return [...fallback];
    const colors = value.map((c) => color(c, null)).filter(Boolean).slice(0, PARCOURS_PALETTE_SIZE[1]);
    return colors.length >= PARCOURS_PALETTE_SIZE[0] ? colors : [...fallback];
}

function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Bloc normalisé : valeurs bornées, champs absents = valeur courante (défaut
// sinon) — comme coerce_parcours_style.
export function normalizeParcoursStyle(raw, current = null) {
    const defaults = parcoursStyleDefaults();
    const cur = isObject(current) ? current : {};
    const base = { ...defaults };
    for (const key of Object.keys(defaults)) if (key in cur) base[key] = cur[key];
    const src = isObject(raw) ? raw : {};
    const choice = (key) => (PARCOURS_STYLE_CHOICES[key].includes(src[key]) ? src[key]
        : (PARCOURS_STYLE_CHOICES[key].includes(base[key]) ? base[key] : defaults[key]));
    const bool = (key) => (typeof src[key] === 'boolean' ? src[key]
        : (typeof base[key] === 'boolean' ? base[key] : defaults[key]));
    const out = {
        render: choice('render'),
        numbers: choice('numbers'),
        color_by: choice('color_by'),
        trail_color_by: trailColorBy(src) || trailColorBy(cur) || defaults.trail_color_by,
        temperature_legend: bool('temperature_legend'),
        plan_line: choice('plan_line'),
        trail_color: color(src.trail_color, color(base.trail_color, defaults.trail_color)),
        day_palette: palette(src.day_palette, palette(base.day_palette, defaults.day_palette)),
        play_current: bool('play_current'),
        play_past: choice('play_past'),
        play_preview: bool('play_preview'),
        emphasis: normalizeEmphasis(src, cur),
    };
    for (const [key, range] of Object.entries(PARCOURS_STYLE_RANGES)) {
        out[key] = integer(src[key], integer(base[key], defaults[key], range), range);
    }
    const colorsSrc = isObject(src.colors) ? src.colors : {};
    const colorsCur = isObject(base.colors) ? base.colors : {};
    out.colors = {};
    for (const kind of PARCOURS_STYLE_KINDS) {
        out.colors[kind] = color(colorsSrc[kind], color(colorsCur[kind], defaults.colors[kind]));
    }
    const modesSrc = isObject(src.mode_colors) ? src.mode_colors : {};
    const modesCur = isObject(base.mode_colors) ? base.mode_colors : {};
    out.mode_colors = {};
    for (const mode of TRAVEL_MODES) {
        out.mode_colors[mode] = color(modesSrc[mode], color(modesCur[mode], defaults.mode_colors[mode]));
    }
    return Object.fromEntries(Object.keys(defaults).map((key) => [key, out[key]]));
}

// Comme _int_or_none : entier arrondi et borné, null si invalide.
function integerOrNull(value, [low, high]) {
    if (typeof value === 'boolean' || value === null || value === undefined || value === '') return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return Math.round(Math.min(high, Math.max(low, number)));
}

function emphasisValue(field, value) {
    if (field === 'mark') return typeof value === 'boolean' ? value : null;
    if (field === 'color') return color(value, null);
    if (field in PARCOURS_EMPHASIS_CHOICES) return PARCOURS_EMPHASIS_CHOICES[field].includes(value) ? value : null;
    return integerOrNull(value, PARCOURS_EMPHASIS_RANGES[field]);
}

// Mise en avant des PF déduite des anciens booléens `favorite_mark` /
// `favorite_burst` (avant le 2026-12-07).
function emphasisLegacy(block, kind) {
    if (kind !== 'favorite' || !isObject(block)) return {};
    const out = {};
    if (typeof block.favorite_mark === 'boolean') out.mark = block.favorite_mark;
    if (typeof block.favorite_burst === 'boolean') out.effect = block.favorite_burst ? 'burst' : 'none';
    return out;
}

function emphasisEntry(block, kind) {
    const entry = isObject(block?.emphasis) ? block.emphasis[kind] : null;
    return isObject(entry) ? entry : {};
}

// Comme _emphasis : champ par champ, la dernière valeur valide de : défaut,
// anciens booléens du bloc courant, sa mise en avant, anciens booléens du
// bloc reçu, sa mise en avant.
function normalizeEmphasis(src, cur) {
    const out = {};
    for (const [kind, defaults] of Object.entries(emphasisDefaults())) {
        const layers = [emphasisLegacy(cur, kind), emphasisEntry(cur, kind), emphasisLegacy(src, kind), emphasisEntry(src, kind)];
        const entry = {};
        for (const [field, fallback] of Object.entries(defaults)) {
            let value = fallback;
            for (const layer of layers) {
                const candidate = emphasisValue(field, layer[field]);
                if (candidate !== null) value = candidate;
            }
            entry[field] = value;
        }
        out[kind] = entry;
    }
    return out;
}

// Comme _trail_color_by : `trail_color_by` valide du bloc, sinon son ancien
// booléen `trail_by_day` (thème d'avant le 2026-12-04), sinon null.
function trailColorBy(block) {
    if (PARCOURS_STYLE_CHOICES.trail_color_by.includes(block?.trail_color_by)) return block.trail_color_by;
    if (typeof block?.trail_by_day === 'boolean') return block.trail_by_day ? 'day' : 'single';
    return null;
}

// Numéro affiché de chaque étape comptée (clé → texte) : rang sur tout le
// parcours (`stop.index`), rang dans la journée, ou rien. Lieux et bases n'en
// ont jamais (`index` null).
export function stopNumberLabels(ordered, mode) {
    const labels = new Map();
    if (mode === 'none') return labels;
    for (const day of ordered?.days || []) {
        let rank = 0;
        for (const stop of day.stops || []) {
            if (!Number.isFinite(stop.index)) continue;
            rank++;
            labels.set(stop.key, String(mode === 'day' ? rank : stop.index));
        }
    }
    return labels;
}

// Couleur de la journée d'index `dayIndex` (rang dans la plage du parcours,
// jours vides compris : le même jour garde sa couleur quand un autre se vide).
export function dayColor(dayIndex, colors = PARCOURS_DAY_PALETTE) {
    const list = Array.isArray(colors) && colors.length ? colors : PARCOURS_DAY_PALETTE;
    const n = list.length;
    const i = Number.isInteger(dayIndex) ? ((dayIndex % n) + n) % n : 0;
    return list[i];
}

// Couleur proposée pour une case ajoutée à la palette : la première couleur
// par défaut absente, sinon la teinte la plus éloignée de celles de la
// palette (par pas de 10°), foncée pour un numéro blanc.
export function nextPaletteColor(colors) {
    const used = new Set((colors || []).map((c) => String(c).toLowerCase()));
    const free = PARCOURS_DAY_PALETTE.find((c) => !used.has(c));
    if (free) return free;
    const hues = [...used].map(hexHue).filter((h) => h !== null);
    let best = 0;
    let bestGap = -1;
    for (let hue = 0; hue < 360; hue += 10) {
        const gap = Math.min(360, ...hues.map((h) => Math.min(Math.abs(hue - h), 360 - Math.abs(hue - h))));
        if (gap > bestGap) {
            best = hue;
            bestGap = gap;
        }
    }
    return hslToHex(best, 0.65, 0.38);
}

function hexHue(hex) {
    const value = color(hex, null);
    if (!value) return null;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    if (d === 0) return null;
    let h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return (h * 60 + 360) % 360;
}

function hslToHex(h, s, l) {
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return `#${[0, 8, 4].map((n) => Math.round(f(n) * 255).toString(16).padStart(2, '0')).join('')}`;
}

// Peinture d'une étape : `fill` (couleur d'identité) et `hollow` (pastille
// creuse : fond blanc, contour et numéro de la couleur). Lieux et bases :
// leur couleur, toujours. Étapes comptées : selon `color_by` — par nature,
// par journée, par type de cache (`typeColors` : type → couleur, l'Adventure
// Lab sous « Adventure Lab » ; à défaut la couleur de la nature). Hors du
// mode par nature, un DNF n'a plus sa couleur propre : il passe en creux.
export function stopPaint(stop, style, { dayIndex = 0, typeColors = null } = {}) {
    const colors = style?.colors || parcoursStyleDefaults().colors;
    const kind = stop?.kind;
    const own = colors[kind] || colors.find;
    if (kind === 'place' || kind === 'base') return { fill: own, hollow: false };
    const mode = style?.color_by;
    let fill = own;
    if (mode === 'day') fill = dayColor(dayIndex, style.day_palette);
    else if (mode === 'type') {
        const type = kind === 'lab' ? 'Adventure Lab' : stop?.type;
        fill = color(typeColors?.[type], null) || own;
    }
    return { fill, hollow: mode !== 'kind' && mode != null && kind === 'dnf' };
}

// Couleur du numéro : contraste sur la pastille pleine ; sur une pastille
// creuse, la couleur elle-même si elle est assez foncée pour le fond blanc.
export function paintTextColor(paint) {
    if (!paint?.hollow) return contrastTextColor(paint?.fill);
    return contrastTextColor(paint.fill) === '#ffffff' ? color(paint.fill, '#212529') : '#212529';
}

// Échelle des températures (°C), la même pour tous les parcours : un trait
// orange y veut toujours dire la même chaleur. Teintes assez foncées pour se
// lire sur un fond de carte clair.
export const TEMPERATURE_SCALE = Object.freeze([
    [-10, '#6741d9'], [0, '#1c64d1'], [8, '#0c9bb0'], [15, '#2f9e44'], [21, '#d99a00'], [28, '#e8590c'], [35, '#c2182b'],
].map(Object.freeze));

export function temperatureColor(temp) {
    const scale = TEMPERATURE_SCALE;
    const v = Math.min(scale[scale.length - 1][0], Math.max(scale[0][0], temp));
    const i = Math.max(1, scale.findIndex(([at]) => v <= at));
    const [t0, c0] = scale[i - 1];
    const [t1, c1] = scale[i];
    const f = (v - t0) / (t1 - t0);
    const channel = (hex, k) => parseInt(hex.slice(k, k + 2), 16);
    return `#${[1, 3, 5].map((k) => Math.round(channel(c0, k) + (channel(c1, k) - channel(c0, k)) * f)
        .toString(16).padStart(2, '0')).join('')}`;
}

// Couleur du trait (et de la ligne du plan, du géocacheur) d'un trajet de la
// journée `dayIndex`. `tone` : ce qui le colore hors des journées — son mode
// (travelModeOf : walk, bike, car, plane, night) ou sa température (°C). La
// nuit, un mode inconnu, une température sans relevé gardent la couleur unique.
export function trailColorFor(style, dayIndex, tone = null) {
    const by = style?.trail_color_by;
    if (by === 'day') return dayColor(dayIndex, style.day_palette);
    if (by === 'mode' && TRAVEL_MODES.includes(tone)) {
        return color(style.mode_colors?.[tone], parcoursStyleDefaults().mode_colors[tone]);
    }
    if (by === 'temperature' && Number.isFinite(tone)) return temperatureColor(tone);
    return color(style?.trail_color, parcoursStyleDefaults().trail_color);
}

// Pendant la lecture, ce qu'est une étape comptée à la position `q` du
// moteur (quanta) : `current` (le géocacheur y est, de son arrivée à son
// départ), `past` (quittée — selon `play_past`, toutes ou seulement celles
// des journées d'avant `day`), `upcoming` (à venir) ou `normal`.
export function playPhase(stop, q, { day = null, past = 'normal' } = {}) {
    const arrival = Number(stop?.q);
    const depart = Number.isFinite(Number(stop?.departQ)) ? Number(stop.departQ) : arrival;
    if (!Number.isFinite(arrival) || q < arrival) return 'upcoming';
    if (q < depart) return 'current';
    if (past === 'dim') return 'past';
    if (past === 'dim_days' && day != null && stop.day < day) return 'past';
    return 'normal';
}

// Anneau de l'étape en cours : rayon qui pulse d'une seconde d'écran
// (10 quanta), de `radius` + 6 à `radius` + 12 px — assez large pour
// déborder du géocacheur, posé sur l'étape pendant la visite. Fonction de la
// position du moteur seule : identique en aperçu et en capture image par
// image.
export const CURRENT_RING_PERIOD = 10;

export function currentRingRadius(radius, elapsedQ) {
    const phase = (2 * Math.PI * Math.max(0, Number(elapsedQ) || 0)) / CURRENT_RING_PERIOD;
    return Math.max(1, Number(radius) || 1) + 9 - 3 * Math.cos(phase);
}

// Apparition d'une étape pendant la lecture : la pastille grossit de rien à
// sa taille en STOP_POP_QUANTA quanta (300 ms d'écran), avec un léger
// dépassement (≈ ×1,1) avant de se poser. `elapsedQ` : quanta écoulés depuis
// l'arrivée (négatif : pas encore là).
export const STOP_POP_QUANTA = 3;

export function stopPopScale(elapsedQ) {
    const value = Number(elapsedQ);
    if (!Number.isFinite(value) || value <= 0) return 0;
    if (value >= STOP_POP_QUANTA) return 1;
    const t = value / STOP_POP_QUANTA - 1;
    const c1 = 1.70158;
    return 1 + (c1 + 1) * t ** 3 + c1 * t ** 2;
}

// Catégories de mise en avant d'une étape de la chronologie ou de la
// reconstruction : `favorite` (PF donné sur sa trouvaille, `stop.favorite`)
// et `dnf` (étape DNF). Dans l'ordre de PARCOURS_EMPHASIS_KINDS.
export function stopEmphasisKinds(stop) {
    const kinds = [];
    if (stop?.favorite === true && stop?.kind !== 'dnf') kinds.push('favorite');
    if (stop?.kind === 'dnf') kinds.push('dnf');
    return kinds;
}

// Facteur d'échelle de la pastille d'une étape mise en avant : le plus grand
// agrandissement (`grow`, %) des catégories `kinds`.
export function emphasisScale(emphasis, kinds) {
    let grow = 0;
    for (const kind of kinds || []) grow = Math.max(grow, Number(emphasis?.[kind]?.grow) || 0);
    return 1 + grow / 100;
}

// Symbole posé sur un rond blanc contre la pastille de rayon `radius` : en
// haut à gauche (`slot` 0), en bas à gauche (`slot` 1, second symbole d'une
// pile qui porte un PF et un DNF) — le numéro du rendu « points du thème »
// occupe le haut à droite. Décalage en px, y vers le haut (convention
// `displacement` d'OpenLayers).
export function emphasisBadge(radius, slot = 0) {
    const r = Math.max(1, Number(radius) || 1);
    const badge = Math.max(5, Math.round(r * 0.55));
    const offset = Math.round((r + badge * 0.2) * Math.SQRT1_2);
    return { radius: badge, offset: [-offset, slot === 1 ? -offset : offset] };
}

// Halo d'une étape mise en avant, autour d'une pastille de rayon `radius` :
// `glow` (disque coloré diffus), `ring` (anneau net) ; null sans halo.
export function emphasisHalo(halo, radius) {
    const r = Math.max(1, Number(radius) || 1);
    if (halo === 'glow') return { radius: r + 7, fillAlpha: 0.3, strokeAlpha: 0.55, width: 1 };
    if (halo === 'ring') return { radius: r + 4, fillAlpha: 0, strokeAlpha: 1, width: 2.5 };
    return null;
}

const EMPHASIS_INTENSITY = Object.freeze({ low: 0.6, normal: 1, high: 1.5 });
const PARTICLE_COUNTS = Object.freeze({
    burst: Object.freeze({ low: 3, normal: 5, high: 7 }),
    sparkle: Object.freeze({ low: 6, normal: 8, high: 12 }),
});
const WAVE_COUNTS = Object.freeze({ low: 1, normal: 2, high: 3 });
// Glyphe des étincelles (le symbole de la catégorie pour l'envol).
export const SPARKLE_GLYPH = '✦';

// Effet à l'arrivée sur une étape mise en avant, fonction de la position du
// moteur seule (identique en aperçu et en capture image par image).
// `elapsedQ` : quanta écoulés depuis l'arrivée ; `radius` : rayon de la
// pastille ; `entry` : réglages de la catégorie (`effect`, `duration`,
// `intensity`). Renvoie null hors de l'effet, sinon :
// - `particles` (envol en éventail vers le haut, étincelles tout autour) :
//   décalage `dx`, `dy` (px, y vers le bas), `alpha`, `scale` ;
// - `rings` (onde) : `radius`, `alpha`, `width` ;
// - `scale` (pulsation) : facteur appliqué à la pastille ;
// - `shiftX` (tremblement) : décalage horizontal de la pastille, en px.
export function emphasisEffect(elapsedQ, radius, entry) {
    const effect = entry?.effect;
    if (!effect || effect === 'none') return null;
    const value = Number(elapsedQ);
    const duration = Math.max(1, Number(entry.duration) || 12);
    if (!Number.isFinite(value) || value <= 0 || value >= duration) return null;
    const intensity = PARCOURS_EMPHASIS_CHOICES.intensity.includes(entry.intensity) ? entry.intensity : 'normal';
    const k = EMPHASIS_INTENSITY[intensity];
    const t = value / duration;
    const r = Math.max(1, Number(radius) || 1);
    const out = { particles: [], rings: [], scale: 1, shiftX: 0 };
    const fade = t < 0.5 ? 1 : Math.max(0, 1 - (t - 0.5) / 0.5);
    const travel = 1 - (1 - t) ** 3;
    if (effect === 'burst') {
        // Éventail de -60° à 60° ; les symboles du bord partent un peu moins
        // loin : un éventail arrondi.
        const n = PARTICLE_COUNTS.burst[intensity];
        const distance = r + 4 + 26 * k * travel;
        for (let i = 0; i < n; i++) {
            const u = n === 1 ? 0 : (2 * i) / (n - 1) - 1;
            const angle = (u * 60 * Math.PI) / 180;
            const reach = distance * (1 - 0.25 * u * u);
            out.particles.push({
                dx: +(Math.sin(angle) * reach).toFixed(2),
                dy: +(-Math.cos(angle) * reach).toFixed(2),
                alpha: +fade.toFixed(3),
                scale: +(0.6 + 0.5 * travel).toFixed(3),
            });
        }
    } else if (effect === 'sparkle') {
        // Étincelles tout autour, qui scintillent en s'éloignant.
        const n = PARTICLE_COUNTS.sparkle[intensity];
        const distance = r + 2 + 22 * k * travel;
        for (let i = 0; i < n; i++) {
            const angle = (2 * Math.PI * i) / n + Math.PI / n;
            const reach = distance * (i % 2 ? 0.8 : 1);
            const twinkle = 0.6 + 0.4 * Math.abs(Math.cos(Math.PI * (4 * t + i / 2)));
            out.particles.push({
                dx: +(Math.cos(angle) * reach).toFixed(2),
                dy: +(Math.sin(angle) * reach).toFixed(2),
                alpha: +(fade * twinkle).toFixed(3),
                scale: +(0.45 + 0.35 * (1 - t)).toFixed(3),
            });
        }
    } else if (effect === 'wave') {
        // Ondes concentriques, décalées d'un quart de l'effet.
        const n = WAVE_COUNTS[intensity];
        const span = 1 - 0.25 * (n - 1);
        for (let i = 0; i < n; i++) {
            const p = (t - 0.25 * i) / span;
            if (p <= 0 || p >= 1) continue;
            out.rings.push({
                radius: +(r + 2 + (6 + 26 * k) * p).toFixed(2),
                alpha: +(0.9 * (1 - p)).toFixed(3),
                width: +(1 + 2.5 * (1 - p)).toFixed(2),
            });
        }
    } else if (effect === 'pulse') {
        // Deux battements qui s'amortissent.
        out.scale = +(1 + 0.4 * k * Math.abs(Math.sin(2 * Math.PI * t)) * (1 - t)).toFixed(3);
    } else if (effect === 'shake') {
        // Trois allers-retours amortis : « pas trouvée ».
        out.shiftX = +(5 * k * Math.sin(6 * Math.PI * t) * (1 - t)).toFixed(2);
    }
    return out;
}

// Rendu « points du thème » : numéro dans une petite pastille posée en haut
// à droite du point, sans le recouvrir. `themeRadius` : rayon du point du
// thème (centre + contour, px). Décalage en px, y vers le haut (convention
// `displacement` d'OpenLayers).
export function themeNumberBadge(size, themeRadius) {
    const radius = Math.max(6, Math.round(Number(size) * 0.7) || 6);
    const reach = Math.max(0, Number(themeRadius) || 0) + radius * 0.45;
    const offset = Math.round(reach * Math.SQRT1_2);
    return { radius, offset: [offset, offset] };
}

// Taille de police d'un numéro dans une pastille de rayon `radius` : la
// pleine taille jusqu'à deux chiffres, réduite au-delà pour tenir dedans.
export function numberFontPx(radius, label) {
    const length = String(label ?? '').length;
    const factor = length <= 2 ? 1 : (length === 3 ? 0.8 : 0.66);
    return Math.max(6, Math.round(radius * factor));
}

// Couleur lisible sur un fond `hex` : blanc, sauf sur un fond clair
// (luminance relative WCAG au-dessus de 0,3 — l'ambre des Labs, 0,44, y
// passe ; le gris des DNF, 0,27, garde le blanc). Le meilleur contraste
// basculerait vers 0,21 : le seuil penche vers le blanc des pastilles.
export function contrastTextColor(hex) {
    const value = color(hex, null);
    if (!value) return '#ffffff';
    const channel = (i) => {
        const c = parseInt(value.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const luminance = 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
    return luminance > 0.3 ? '#212529' : '#ffffff';
}

// « #rrggbb » + opacité (0-1) → « rgba(r, g, b, a) ».
export function hexToRgba(hex, alpha = 1) {
    const value = color(hex, '#000000');
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
    const a = Math.min(1, Math.max(0, Number(alpha)));
    return `rgba(${r}, ${g}, ${b}, ${Number.isFinite(a) ? +a.toFixed(3) : 1})`;
}
