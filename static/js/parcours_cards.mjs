// Cartons de la lecture de la page Parcours : bloc du thème
// `points.parcours_cards` (docs/parcours.md, « Cartons »).
//
// Copie de parcours_cards.py (source de vérité des défauts, choix et
// bornes) ; tests/js/parcours_cards.test.mjs compare les deux via
// tests/fixtures/parcours/parcours_cards.json.
//
// Ce que dit chaque carton (`cardLines`) et l'apparence retenue
// (`cardAppearance` : la sienne, ou couleurs et police de la fiche des
// caches). Le dessin est dans parcours_cards_draw.mjs.
//
// Module pur (aucun DOM) : testé par node --test.

export const PARCOURS_CARDS_CONTENT = Object.freeze([
    'open_title', 'open_dates', 'open_stats', 'open_photo',
    'day_title', 'day_date', 'day_gap', 'day_weather', 'day_sun', 'day_stats', 'day_photo',
    'end_title', 'end_dates', 'end_weather', 'end_stats', 'end_photos',
    'stats_steps', 'stats_km', 'stats_days',
]);
export const PARCOURS_CARDS_CHOICES = Object.freeze({
    design: Object.freeze(['box', 'banner', 'band', 'text']),
    font: Object.freeze(['sans', 'serif', 'mono', 'rounded', 'condensed', 'handwritten']),
    position: Object.freeze(['top', 'center', 'bottom']),
});
export const PARCOURS_CARDS_RANGES = Object.freeze({
    size: Object.freeze([60, 160]),
    background_opacity: Object.freeze([0, 100]),
});
export const PARCOURS_CARDS_TEXT_MAX = 80;

const BOOLS = ['follow_info', 'title_accent', 'uppercase'];
const TEXTS = ['open_text', 'end_text'];
const COLOR_KEYS = ['text_color', 'background_color', 'accent_color'];
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function parcoursCardsDefaults() {
    return {
        open_title: true,
        open_dates: true,
        open_stats: true,
        open_photo: true,
        open_text: '',
        day_title: true,
        day_date: true,
        day_gap: true,
        day_weather: true,
        day_sun: true,
        day_stats: true,
        day_photo: true,
        end_title: true,
        end_dates: false,
        end_weather: true,
        end_stats: true,
        end_photos: true,
        end_text: '',
        stats_steps: true,
        stats_km: true,
        stats_days: true,
        follow_info: true,
        design: 'box',
        font: 'sans',
        size: 100,
        position: 'top',
        text_color: '#ffffff',
        background_color: '#0f172a',
        background_opacity: 82,
        accent_color: '#0072c6',
        title_accent: false,
        uppercase: false,
    };
}

// Couleurs propres des premiers cartons : le design « bleu nuit » du jeu
// « Sombre » de l'onglet, et le jeu « Clair ».
export const PARCOURS_CARDS_COLOR_SETS = Object.freeze({
    dark: Object.freeze({ text_color: '#ffffff', background_color: '#0f172a', background_opacity: 82 }),
    light: Object.freeze({ text_color: '#212529', background_color: '#ffffff', background_opacity: 92 }),
});

function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function integer(value, fallback, [low, high]) {
    if (typeof value === 'boolean' || value === null || value === '' || value === undefined) return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.round(Math.min(high, Math.max(low, number)));
}

// Une ligne : blancs (retours compris) réduits à une espace, bornée — comme
// `_text` de parcours_cards.py (découpe en unités UTF-16 comme Python en
// points de code : identiques hors caractères astraux, rares ici).
export function cardTextLine(value, fallback = '') {
    if (typeof value !== 'string') return fallback;
    return value.replace(/\s+/g, ' ').trim().slice(0, PARCOURS_CARDS_TEXT_MAX).trimEnd();
}

// Bloc normalisé : valeurs bornées, champs absents = valeur courante (défaut
// sinon) — comme coerce_parcours_cards.
export function normalizeParcoursCards(raw, current = null) {
    const defaults = parcoursCardsDefaults();
    const cur = isObject(current) ? current : {};
    const base = { ...defaults };
    for (const key of Object.keys(defaults)) if (key in cur) base[key] = cur[key];
    const src = isObject(raw) ? raw : {};
    const out = {};
    for (const [key, allowed] of Object.entries(PARCOURS_CARDS_CHOICES)) {
        out[key] = allowed.includes(src[key]) ? src[key] : (allowed.includes(base[key]) ? base[key] : defaults[key]);
    }
    for (const key of [...PARCOURS_CARDS_CONTENT, ...BOOLS]) {
        out[key] = typeof src[key] === 'boolean' ? src[key]
            : (typeof base[key] === 'boolean' ? base[key] : defaults[key]);
    }
    for (const key of TEXTS) out[key] = cardTextLine(src[key], cardTextLine(base[key], defaults[key]));
    const color = (value, fallback) => (typeof value === 'string' && HEX_RE.test(value) ? value.toLowerCase() : fallback);
    for (const key of COLOR_KEYS) out[key] = color(src[key], color(base[key], defaults[key]));
    for (const [key, range] of Object.entries(PARCOURS_CARDS_RANGES)) {
        out[key] = integer(src[key], integer(base[key], defaults[key], range), range);
    }
    return Object.fromEntries(Object.keys(defaults).map((key) => [key, out[key]]));
}

// Design de la fiche des caches → design de carton, quand les cartons
// reprennent ses couleurs : l'étiquette et la fiche sont toutes deux un
// encadré à l'échelle d'un carton.
const INFO_DESIGN_TO_CARD = Object.freeze({ tag: 'box', card: 'box', banner: 'banner', text: 'text' });

// Apparence effective des cartons : la leur, ou — `follow_info` — design,
// police et couleurs de la fiche des caches (`info` normalisé). L'accent
// « couleur de l'étape » de la fiche ne se résout pas sans étape en cours :
// c'est sa couleur d'accent fixe. Taille, position, titre à l'accent et
// majuscules restent ceux des cartons.
export function cardAppearance(cards, info = null) {
    const c = cards || parcoursCardsDefaults();
    const base = {
        size: c.size, position: c.position, titleAccent: c.title_accent, uppercase: c.uppercase,
    };
    if (c.follow_info && info) {
        return {
            ...base,
            design: INFO_DESIGN_TO_CARD[info.design] || 'box',
            font: info.font,
            textColor: info.text_color,
            backgroundColor: info.background_color,
            backgroundOpacity: info.background_opacity,
            accent: info.accent_color,
        };
    }
    return {
        ...base,
        design: c.design,
        font: c.font,
        textColor: c.text_color,
        backgroundColor: c.background_color,
        backgroundOpacity: c.background_opacity,
        accent: c.accent_color,
    };
}

// Réglages propres pris sur l'apparence actuelle de la fiche : décocher
// « reprendre la fiche » ne change rien à l'image, l'utilisateur part de ce
// qu'il voit.
export function cardsFromInfo(cards, info) {
    const look = cardAppearance({ ...cards, follow_info: true }, info);
    return normalizeParcoursCards({
        follow_info: false,
        design: look.design,
        font: look.font,
        text_color: look.textColor,
        background_color: look.backgroundColor,
        background_opacity: look.backgroundOpacity,
        accent_color: look.accent,
    }, cards);
}

function present(value) {
    return typeof value === 'string' && value.trim() !== '';
}

// Bilan d'un carton selon les éléments cochés (étapes, distance, journées).
// `parts` : textes déjà traduits, null quand l'élément n'a pas lieu d'être
// (journées d'un parcours d'un jour, distance nulle…).
export function cardStats(cards, parts = {}) {
    const out = [];
    if (cards.stats_steps && present(parts.steps)) out.push(parts.steps);
    if (cards.stats_km && present(parts.km)) out.push(parts.km);
    if (cards.stats_days && present(parts.days)) out.push(parts.days);
    return out.join(' · ');
}

// Lignes d'un carton (`kind` : 'open', 'day', 'end') selon les éléments
// cochés. `parts` : { title, date, gap, weather, sun, steps, km, days } — textes
// traduits par l'appelant (null : sans objet). Les lignes décochées ou vides
// disparaissent et les suivantes remontent : la première prend le style du
// titre, la deuxième celui du sous-titre, les autres celui du détail.
// → { lines, title, subtitle, detail } — `title`/`subtitle`/`detail` :
// première, deuxième et suivantes (jointes), null en leur absence.
export function cardLines(kind, cards, parts = {}) {
    const c = cards || parcoursCardsDefaults();
    const raw = [];
    if (kind === 'day') {
        if (c.day_title) raw.push(parts.title);
        const sub = [];
        if (c.day_gap && present(parts.gap)) sub.push(parts.gap);
        if (c.day_date && present(parts.date)) sub.push(parts.date);
        raw.push(sub.join(' · '));
        if (c.day_weather) raw.push(parts.weather);
        if (c.day_sun) raw.push(parts.sun);
        // Le bilan d'une journée n'a pas de nombre de journées.
        if (c.day_stats) raw.push(cardStats(c, { ...parts, days: null }));
    } else if (kind === 'open' || kind === 'end') {
        const p = kind === 'open' ? 'open' : 'end';
        if (c[`${p}_title`]) raw.push(parts.title);
        if (c[`${p}_dates`]) raw.push(parts.date);
        // Parcours d'un jour : sans carton de journée, l'ouverture porte sa
        // météo (l'appelant ne la donne que dans ce cas). Le carton de fin
        // porte le bilan météo du voyage (`end_weather`, multi-jours).
        if (kind === 'open' && c.day_weather) raw.push(parts.weather);
        if (kind === 'end' && c.end_weather) raw.push(parts.weather);
        if (c[`${p}_stats`]) raw.push(cardStats(c, parts));
        raw.push(c[`${p}_text`]);
    }
    const lines = raw.filter(present).map((line) => line.trim());
    return {
        lines,
        title: lines[0] ?? null,
        subtitle: lines[1] ?? null,
        detail: lines.length > 2 ? lines.slice(2).join(' · ') : null,
    };
}

// Photos d'un carton montrées ? (favorites de l'ouverture, des journées,
// mosaïque de fin).
export function cardShowsPhotos(kind, cards) {
    const c = cards || parcoursCardsDefaults();
    if (kind === 'open') return c.open_photo;
    if (kind === 'day') return c.day_photo;
    if (kind === 'end') return c.end_photos;
    return false;
}

// Hauteur relative du centre du bloc texte : au tiers haut (place des
// premiers cartons), au centre, ou au tiers bas.
export function cardAnchorY(position) {
    if (position === 'center') return 0.5;
    if (position === 'bottom') return 0.7;
    return 0.36;
}
