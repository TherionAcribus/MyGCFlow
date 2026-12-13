// Adaptateur ECharts de la page Statistiques : jeu de séries (chart_query.mjs)
// + description du graphique → objet d'options ECharts. Module pur (il ne
// charge pas ECharts : il fabrique seulement l'objet passé à setOption),
// testé par tests/js/chart_echarts.test.mjs.
//
//   buildChartOption(result, spec, { labels, tokens, typeColors, attributeName })
//     labels      makeLabels(...) (chart_labels.mjs)
//     tokens      couleurs du thème courant, lues dans stats_page.css :
//                 { text, textMuted, grid, surface, others, unknown, up, down,
//                   empty, heat: [rampe d'une teinte, du plus faible au plus
//                   fort], series: [8 teintes, dans l'ordre fixe de la palette] }
//     typeColors  { 'Traditional Cache': '#008000', … } — mêmes couleurs que
//                 les points de la carte (static/json/defaultGcColors.json)
//
// Le chiffre clé (`number`) n'est pas un graphique ECharts : null, la page
// l'affiche en HTML à partir de numberModel().
//
// Présentations d'une comparaison (spec.compare.layout) :
//   overlay  séries superposées (barres groupées, courbes) dans un repère ;
//   side     un petit graphique par période, même échelle pour tous ;
//   delta    barres de l'écart entre les deux périodes, bleu au-dessus de
//            zéro, rouge en dessous, toujours avec leur signe.
//
// Règles de dessin (marques fines et sobres) : barres de 24 px au plus,
// bout arrondi de 4 px et base carrée ; courbes de 2 px ; aire à 10 %
// d'opacité ; quadrillage d'un pixel, plein ; légende dès deux séries ;
// texte toujours dans les couleurs de texte, jamais dans celle d'une série.
// Case incomplète (mois en cours…) : remplissage atténué, bord en tirets.

import { OTHERS_KEY, UNKNOWN_KEY, ymdOfDay } from './stats_model.mjs';
import { challengeSummary } from './chart_challenge.mjs';
import { niceAxisMax, numberOutlook, projectionValues } from './chart_goal.mjs';
import { isRateField } from './chart_spec.mjs';

// Au-delà, les étiquettes de valeur sur chaque barre deviennent du bruit.
const MAX_LABELLED_BARS = 24;
// Au-delà, un axe de temps devient zoomable à la molette…
const ZOOM_FROM_KEYS = 60;
// … et, au-delà de celui-ci (jours, semaines), gagne une glissière.
const SLIDER_FROM_KEYS = 400;
// Au-delà, plus de points sur la courbe (le trait suffit).
const MAX_SYMBOL_KEYS = 40;

// Allure du thème de couleurs (stats_theme_model.mjs › lookTokens, posée
// dans `tokens.look`) ; sans thème, celle de l'app.
const DEFAULT_LOOK = Object.freeze({
    barRadius: 4, barMaxWidth: 24, lineWidth: 2, symbol: 'circle', symbolSize: 8,
    areaOpacity: 0.1, donutInner: 0.66, sliceRadius: 4,
});
const lookOf = (tokens) => tokens?.look || DEFAULT_LOOK;

// Arrondi du bout d'une barre (base carrée), selon son sens.
function barEnd(radius, { horizontal = false, negative = false } = {}) {
    const r = radius;
    if (horizontal) return negative ? [r, 0, 0, r] : [0, r, r, 0];
    return negative ? [0, 0, r, r] : [r, r, 0, 0];
}

export function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/'/g, '&#39;')
        .replace(/"/g, '&quot;');
}

// Luminance relative WCAG d'une couleur #rgb / #rrggbb.
function luminance(hex) {
    const raw = String(hex || '').replace('#', '');
    const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
    if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
    const channel = (i) => {
        const c = parseInt(full.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

export function contrastRatio(a, b) {
    const la = luminance(a);
    const lb = luminance(b);
    if (la === null || lb === null) return null;
    const [hi, lo] = la > lb ? [la, lb] : [lb, la];
    return (hi + 0.05) / (lo + 0.05);
}

// Texte posé sur une case colorée : blanc ou presque noir, le plus lisible
// (dégradé clair en mode sombre).
const DARK_LABEL = '#111827';
export function labelColorOn(color) {
    const white = contrastRatio(color, '#ffffff');
    const dark = contrastRatio(color, DARK_LABEL);
    return white === null || dark === null || white >= dark ? '#ffffff' : DARK_LABEL;
}

// Une couleur de type quasi invisible sur le fond (le blanc des
// « Locationless » sur fond clair) est remplacée par le gris des notes.
function visibleOn(color, tokens) {
    const ratio = contrastRatio(color, tokens.surface);
    return ratio !== null && ratio < 1.4 ? tokens.textMuted : color;
}

// Texte dans une couleur de série : gardée si elle se lit sur le fond (3:1,
// texte gras), sinon la couleur du texte.
function readableOn(color, tokens) {
    const ratio = contrastRatio(color, tokens.surface);
    return ratio !== null && ratio < 3 ? tokens.text : color;
}

// Couleur dans l'espace OKLab (écarts perçus comparables d'une teinte à
// l'autre, contrairement au RGB).
function oklab(hex) {
    const [r, g, b] = hexToRgb(hex).map((c) => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
}

function colorDistance(a, b) {
    const p = oklab(a);
    const q = oklab(b);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

function hexToHsl(hex) {
    const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
}

function hslToHex(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
        const k = (n + h / 30) % 12;
        return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return '#' + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

// Nuances essayées pour un type qui partage sa couleur : [décalage de
// teinte en degrés, écart de luminosité], de la plus proche à la plus
// éloignée de la couleur de la carte.
const SHADE_STEPS = [[0, -0.16], [0, 0.14], [24, 0], [-24, 0], [0, -0.26], [0, 0.24],
    [24, -0.14], [-24, -0.14], [24, 0.14], [-24, 0.14]];
// Écart OKLab minimal entre deux types (le bleu et le bleu clair de la
// carte sont à ~0,2 ; en deçà de ~0,08, deux parts voisines se confondent).
const MIN_TYPE_DISTANCE = 0.1;
const distinctCache = new WeakMap();

// Couleurs des types pour les graphiques. La carte donne la même couleur à
// plusieurs types (Unknown, Wherigo et Letterbox en bleu, les événements en
// rouge…) : sur la carte les icônes les distinguent, dans un anneau ou une
// pile plus rien. Le premier type de chaque couleur (ordre du fichier) la
// garde ; les suivants prennent la première nuance voisine assez loin de
// toutes les couleurs déjà prises, et pas moins lisible sur le fond que la
// couleur d'origine. Calculé une fois par jeu de couleurs et par fond : un
// type garde sa nuance d'un graphique à l'autre.
export function distinctTypeColors(typeColors, surface = '#ffffff') {
    if (!typeColors) return {};
    let bySurface = distinctCache.get(typeColors);
    if (!bySurface) distinctCache.set(typeColors, (bySurface = new Map()));
    if (bySurface.has(surface)) return bySurface.get(surface);
    const valid = Object.entries(typeColors).filter(([, c]) => luminance(c) !== null);
    const taken = [...new Set(valid.map(([, c]) => c.toUpperCase()))];
    const seen = new Set();
    const out = {};
    for (const [type, color] of valid) {
        const base = color.toUpperCase();
        if (!seen.has(base)) {
            seen.add(base);
            out[type] = color;
            continue;
        }
        const [h, s, l] = hexToHsl(base);
        const minContrast = Math.min(2, contrastRatio(base, surface) ?? 2);
        let best = null;
        let bestDistance = -1;
        for (const [dh, dl] of SHADE_STEPS) {
            const shade = hslToHex((h + dh + 360) % 360, s, Math.min(0.85, Math.max(0.25, l + dl)));
            if ((contrastRatio(shade, surface) ?? 21) < minContrast) continue;
            const distance = Math.min(...taken.map((c) => colorDistance(c, shade)));
            if (distance > bestDistance) [best, bestDistance] = [shade, distance];
            if (distance >= MIN_TYPE_DISTANCE) break;
        }
        best = best || base;
        taken.push(best);
        out[type] = best;
    }
    bySurface.set(surface, out);
    return out;
}

// Couleur d'une catégorie : « Autres » et « Inconnu » en gris, types de
// caches aux couleurs de la carte (nuancées quand elles se répètent), sinon
// la teinte de rang `index`.
function categoryColor(dim, key, index, tokens, typeColors) {
    if (key === OTHERS_KEY) return tokens.others;
    if (key === UNKNOWN_KEY) return tokens.unknown;
    if (dim === 'cache_type' && typeColors?.[key]) {
        return visibleOn(distinctTypeColors(typeColors, tokens.surface)[key] || typeColors[key], tokens);
    }
    return tokens.series[index % tokens.series.length];
}

// Teinte de chaque clé de l'axe, dans l'ordre de l'axe : la même clé garde
// la même couleur d'un graphique côte à côte à l'autre. `palette` :
//   multi  une teinte de la palette par clé (types compris) ;
//   gc / auto  couleurs de la carte pour les types, sinon une teinte par clé.
function keyColors(result, ctx, palette = 'auto') {
    let index = 0;
    const typeColors = palette === 'multi' ? null : ctx.typeColors;
    return result.keys.map((key) => {
        const special = key === OTHERS_KEY || key === UNKNOWN_KEY;
        return categoryColor(result.dim, key, special ? 0 : index++, ctx.tokens, typeColors);
    });
}

// Couleurs par barre d'une série seule (null : une seule teinte pour toutes).
//   auto / gc  types de caches aux couleurs de la carte ; autres catégories
//              d'une seule teinte (l'axe les nomme), « Autres » / « Inconnu »
//              en gris ;
//   multi      une teinte par clé ;
//   heat       dégradé selon la valeur ;
//   accent     une seule teinte, sans exception.
function barColors(result, spec, ctx, values) {
    const palette = spec.view.palette;
    if (palette === 'accent') return null;
    if (palette === 'heat') {
        // Sans le premier pas : une barre proche de zéro resterait visible.
        const ramp = ctx.tokens.heat.length > 2 ? ctx.tokens.heat.slice(1) : ctx.tokens.heat;
        const max = Math.max(0, ...values.map((v) => v ?? 0));
        return values.map((v) => rampColor(ramp, max ? (v ?? 0) / max : 0));
    }
    if (palette === 'multi') return keyColors(result, ctx, 'multi');
    if (result.kind !== 'category') return null;
    if (result.dim === 'cache_type') return keyColors(result, ctx, 'gc');
    const base = ctx.tokens.series[0];
    return result.keys.map((key) => (key === OTHERS_KEY ? ctx.tokens.others : key === UNKNOWN_KEY ? ctx.tokens.unknown : base));
}

// Nom d'une série sans 2ᵉ dimension : sa source quand le graphique en
// compare plusieurs, sa période quand il en compare plusieurs (sauf côte à
// côte, où chaque repère porte déjà la sienne), sinon la mesure.
export function seriesName(result, s, spec, labels, { withPeriod = true } = {}) {
    const parts = [];
    if ((result.sources?.length || 1) > 1) parts.push(labels.sourceNoun(s.source));
    if (withPeriod && result.periods.length > 1) parts.push(labels.seriesPeriodLabel(result.periods[s.periodIndex]));
    return parts.length ? parts.join(' · ') : labels.measureName(spec.measure, spec.source);
}

// Nom et couleur de chaque série. Une série par période, par source et, le
// cas échéant, par valeur de la 2ᵉ dimension — la couleur suit cette valeur
// (ou la période, ou la source), jamais le rang d'affichage. Exporté pour
// le tableau « Voir les valeurs » (mêmes noms que la légende).
export function seriesIdentity(result, spec, ctx, { side = false } = {}) {
    const { labels, tokens, typeColors, attributeName } = ctx;
    const multiSource = (result.sources?.length || 1) > 1;
    const periods = result.periods.length;
    let splitIndex = 0;
    const splitColors = new Map();
    return result.series.map((s) => {
        if (s.split === null) {
            // Côte à côte, le titre de chaque petit graphique dit sa période :
            // la teinte suit la source (une seule sans comparaison de sources)
            // — sinon, au-delà de huit périodes, elle bouclait sur la palette.
            const index = side ? (s.sourceIndex || 0)
                : multiSource ? (s.sourceIndex || 0) * periods + s.periodIndex : s.periodIndex;
            const name = seriesName(result, s, spec, labels, { withPeriod: !side });
            // Période mise en avant : elle prend la 1ʳᵉ teinte, les autres le
            // gris de « Autres » (elles peuvent être des dizaines).
            if (highlighted(result) && !side) {
                const focus = s.periodIndex === result.highlight;
                return { name, color: focus ? tokens.series[0] : tokens.others, muted: !focus };
            }
            return { name, color: tokens.series[index % tokens.series.length] };
        }
        if (!splitColors.has(s.split)) {
            const special = s.split === OTHERS_KEY || s.split === UNKNOWN_KEY || spec.splitBy === 'cache_type';
            splitColors.set(s.split, categoryColor(spec.splitBy, s.split, special ? 0 : splitIndex++, tokens, typeColors));
        }
        const splitName = labels.axisLabel(spec.splitBy, s.split, { attributeName });
        const prefix = [];
        if (multiSource) prefix.push(labels.sourceNoun(s.source));
        if (periods > 1 && !side) prefix.push(labels.seriesPeriodLabel(result.periods[s.periodIndex]));
        return { name: [...prefix, splitName].join(' · '), color: splitColors.get(s.split) };
    });
}

// Le résultat met-il une période en avant (chart_query.mjs › highlightedPeriod) ?
const highlighted = (result) => Number.isInteger(result?.highlight);

// Libellés de l'axe des clés : rang « depuis le début » (Mois 1…) ou clé.
export function axisLabels(result, ctx, { long = false } = {}) {
    return result.keys.map((key) => (result.align === 'elapsed'
        ? ctx.labels.elapsedLabel(result.elapsedUnit, key)
        : ctx.labels.axisLabel(result.dim, key, { long, attributeName: ctx.attributeName })));
}

const valueFormatter = (spec, result, ctx, options = {}) => (v) => ctx.labels.formatValue(v, spec.measure, {
    normalize: result.normalize, ...options,
});

function tooltipBase(tokens) {
    return {
        backgroundColor: tokens.surface,
        borderColor: tokens.grid,
        borderWidth: 1,
        textStyle: { color: tokens.text, fontSize: 12 },
        extraCssText: 'box-shadow: 0 4px 14px rgba(0,0,0,0.18); border-radius: 8px;',
        confine: true,
    };
}

// Aide au bas de l'infobulle d'un graphique cliquable (« Cliquer : voir sur
// la carte ») : le clic ouvre un choix que rien d'autre n'annonce. Habille
// le formateur existant ; une infobulle vide (case sans valeur) le reste.
export function withClickHint(option, hint, tokens) {
    const tip = option?.tooltip;
    if (!hint || !tip || Array.isArray(tip) || typeof tip.formatter !== 'function') return option;
    const format = tip.formatter;
    const line = `<div style="margin-top:6px;padding-top:4px;border-top:1px solid ${tokens.grid};`
        + `color:${tokens.textMuted};font-size:11px">${escapeHtml(hint)}</div>`;
    return {
        ...option,
        tooltip: {
            ...tip,
            formatter: (...args) => {
                const html = format(...args);
                return html ? html + line : html;
            },
        },
    };
}

function marker(color) {
    return `<span style="display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;background:${color}"></span>`;
}

// Infobulle d'axe : clé en toutes lettres puis une ligne par série — avec,
// sur un axe « depuis le début », la vraie date de chaque série, et la
// mention « en cours » pour une case incomplète.
function axisTooltipFormatter(result, spec, ctx, identities) {
    const { labels } = ctx;
    const heads = axisLabels(result, ctx, { long: true });
    const format = valueFormatter(spec, result, ctx);
    const ongoing = labels.t('en cours');
    return (params) => {
        const list = Array.isArray(params) ? params : [params];
        if (!list.length) return '';
        const i = list[0].dataIndex;
        const rows = list.filter((p) => {
            // Projection : seulement là où elle a une valeur.
            if (p.seriesIndex < result.series.length) return true;
            const raw = typeof p.value === 'object' && p.value !== null ? p.value.value : p.value;
            return raw !== null && raw !== undefined && raw !== '-';
        }).map((p) => {
            const identity = identities[p.seriesIndex] || {};
            const s = result.series[p.seriesIndex];
            const raw = typeof p.value === 'object' && p.value !== null ? p.value.value : p.value;
            const color = typeof p.color === 'string' ? p.color : identity.color;
            const notes = [];
            if (s?.dates?.[i] !== null && s?.dates?.[i] !== undefined) notes.push(labels.dateInUnit(result.elapsedUnit, s.dates[i]));
            if (s && s.partial === i) notes.push(ongoing);
            // Record daté : ses jours (« du 3 au 25 juil. 2024 »).
            if (s?.records?.[i]) notes.push(labels.recordText(s.records[i]));
            const note = notes.length ? ` <span style="opacity:.7">(${escapeHtml(notes.join(', '))})</span>` : '';
            const name = identities.length > 1 ? `${escapeHtml(identity.name)} : ` : '';
            return `<div>${marker(color)}${name}<b>${escapeHtml(format(raw))}</b>${note}</div>`;
        });
        return `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(heads[i] ?? '')}</div>${rows.join('')}`
            + milestoneRows(result, spec, ctx, identities, i);
    };
}

// Pastille d'un cap : un anneau, comme sur la courbe.
function ring(color) {
    return `<span style="display:inline-block;width:9px;height:9px;border-radius:50%;box-sizing:border-box;`
        + `border:2px solid ${color};margin-right:6px"></span>`;
}

// Caps franchis dans la case survolée : « Cap des 1 000 franchi le 12 mars
// 2019 ».
function milestoneRows(result, spec, ctx, identities, i) {
    const { labels } = ctx;
    const out = [];
    result.series.forEach((s, k) => {
        for (const m of s.milestones || []) {
            if (m.index !== i) continue;
            const text = labels.t('Cap des ${n} franchi le ${date}', {
                n: labels.formatValue(m.value, spec.measure), date: labels.dateInUnit('day', m.day),
            });
            out.push(`<div style="margin-top:2px">${ring(identities[k]?.color || ctx.tokens.text)}${escapeHtml(text)}</div>`);
        }
    });
    return out.join('');
}

// Infobulle d'une période mise en avant : sa valeur, son rang parmi toutes,
// puis la plus haute et la plus basse des autres — des dizaines de lignes
// grises ne se liraient pas une à une. Les séries ajoutées après celles du
// résultat (projection) sont listées comme d'habitude.
function highlightTooltipFormatter(result, spec, ctx, identities, focusIndex) {
    const { labels, tokens } = ctx;
    const heads = axisLabels(result, ctx, { long: true });
    const format = valueFormatter(spec, result, ctx);
    const ongoing = labels.t('en cours');
    const muted = (html) => `<div style="color:${tokens.textMuted}">${html}</div>`;
    const known = (v) => v !== null && v !== undefined;
    return (params) => {
        const list = Array.isArray(params) ? params : [params];
        if (!list.length) return '';
        const i = list[0].dataIndex;
        const rows = [];
        const focus = result.series[focusIndex];
        const own = focus.values[i];
        if (known(own)) {
            const notes = [];
            if (known(focus.dates?.[i])) notes.push(labels.dateInUnit(result.elapsedUnit, focus.dates[i]));
            if (focus.partial === i) notes.push(ongoing);
            const note = notes.length ? ` <span style="opacity:.7">(${escapeHtml(notes.join(', '))})</span>` : '';
            const identity = identities[focusIndex];
            rows.push(`<div>${marker(identity.color)}${escapeHtml(identity.name)} : <b>${escapeHtml(format(own))}</b>${note}</div>`);
        }
        // Projection : là où elle a une valeur.
        for (const p of list) {
            if (p.seriesIndex < result.series.length) continue;
            const raw = typeof p.value === 'object' && p.value !== null ? p.value.value : p.value;
            if (!known(raw) || raw === '-') continue;
            const identity = identities[p.seriesIndex] || {};
            rows.push(`<div>${marker(identity.color)}${escapeHtml(identity.name)} : <b>${escapeHtml(format(raw))}</b></div>`);
        }
        const others = [];
        result.series.forEach((s, k) => {
            if (k !== focusIndex && known(s.values[i])) others.push({ name: identities[k].name, value: s.values[i] });
        });
        if (known(own) && others.length) {
            const rank = 1 + others.filter((o) => o.value > own).length;
            const n = others.length + 1;
            const tied = others.some((o) => o.value === own);
            rows.push(muted(escapeHtml(tied ? labels.t('Rang ${rank} sur ${n}, ex æquo', { rank, n })
                : labels.t('Rang ${rank} sur ${n}', { rank, n }))));
        }
        if (others.length) {
            let high = others[0];
            let low = others[0];
            for (const o of others) {
                if (o.value > high.value) high = o;
                if (o.value < low.value) low = o;
            }
            const line = (label, o) => muted(`${marker(tokens.others)}${escapeHtml(label)} : ${escapeHtml(o.name)} `
                + `<b>${escapeHtml(format(o.value))}</b>`);
            if (high.value === low.value) {
                // Toutes à la même valeur (souvent 0) : une ligne suffit.
                rows.push(muted(`${marker(tokens.others)}${escapeHtml(labels.t('Autres périodes'))} : <b>${escapeHtml(format(high.value))}</b>`));
            } else {
                rows.push(line(labels.t('Plus haut'), high));
                rows.push(line(labels.t('Plus bas'), low));
            }
        }
        return `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(heads[i] ?? '')}</div>${rows.join('')}`
            + milestoneRows(result, spec, ctx, identities, i);
    };
}

function axisStyle(tokens) {
    return {
        axisLine: { show: true, lineStyle: { color: tokens.grid } },
        axisTick: { show: false },
        axisLabel: { color: tokens.textMuted, hideOverlap: true },
        splitLine: { show: false },
    };
}

// Bas de l'axe d'une courbe de cumul « depuis le début » (undefined : zéro).
// Sur une période qui ne commence pas aux premières trouvailles (2024 :
// 2 950 → 3 326), la courbe dessinée depuis zéro ne serait qu'un trait
// plat en haut du cadre : l'axe part d'une valeur ronde sous la plus petite
// valeur dès que la courbe occuperait moins de la moitié de la hauteur.
// Jamais pour des barres (leur longueur est la valeur), un empilement, une
// échelle logarithmique ou des pourcentages. Commun à toutes les séries :
// les petits graphiques côte à côte gardent la même échelle.
export function cumulativeFloor(result, spec) {
    if (spec.measure.op !== 'cumulative' || spec.measure.from !== 'all') return undefined;
    if (!['line', 'area'].includes(spec.view.chart) || spec.view.log) return undefined;
    if ((spec.view.stack && spec.splitBy) || result.normalize !== 'none') return undefined;
    let min = Infinity;
    let max = -Infinity;
    for (const s of result.series) {
        for (const v of s.values) {
            if (v === null) continue;
            min = Math.min(min, v);
            max = Math.max(max, v);
        }
    }
    // Un objectif déjà dépassé reste dans le cadre.
    if (spec.goal?.value) min = Math.min(min, spec.goal.value);
    if (!(min > 0) || !(max > min) || min <= max - min) return undefined;
    const raw = (max - min) / 4;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw));
    return Math.floor(min / step) * step;
}

function valueAxis(spec, result, ctx, { log = false, min = undefined, max = undefined, gridIndex = undefined, signed = false } = {}) {
    const { tokens, labels } = ctx;
    const compact = signed
        ? (v) => labels.formatDelta(v, spec.measure, result.normalize)
        : valueFormatter(spec, result, ctx, { compact: true });
    // Survie, part de chaque case : une échelle de 0 à 100 %.
    const fullScale = spec.measure.op === 'survival' || result.normalize === 'share';
    return {
        type: log ? 'log' : 'value',
        gridIndex,
        min: min !== undefined ? min : (fullScale ? 0 : undefined),
        max: max !== undefined ? max : (fullScale ? 100 : undefined),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: tokens.textMuted, formatter: compact },
        splitLine: { lineStyle: { color: tokens.grid, width: 1, type: 'solid' } },
        // Une moyenne de D/T ne descend pas sous 1 : pas d'axe forcé à zéro.
        // Un taux (favoris, DNF) part de zéro, comme une durée.
        scale: ['mean', 'median', 'active_mean'].includes(spec.measure.op) && spec.measure.field !== 'age'
            && spec.measure.field !== 'lifetime' && spec.measure.field !== 'ftf_delay' && !isRateField(spec.measure.field)
            && result.normalize === 'none',
        minInterval: ['mean', 'median', 'active_mean', 'survival'].includes(spec.measure.op) || result.normalize !== 'none' ? 0 : 1,
    };
}

function legendOption(tokens, extra = {}) {
    return {
        type: 'scroll',
        top: 0,
        left: 0,
        icon: 'roundRect',
        itemWidth: 12,
        itemHeight: 12,
        textStyle: { color: tokens.textMuted },
        pageTextStyle: { color: tokens.textMuted },
        ...extra,
    };
}

function common(ctx, showLegend) {
    const { tokens } = ctx;
    return {
        // « Réduire les animations » : les graphiques sont posés d'un coup.
        animationDuration: ctx.reduceMotion ? 0 : 400,
        // Changement de période ou de filtres : barres, parts et courbes
        // glissent vers leurs nouvelles valeurs (renderChartInto ne doit pas
        // appeler resize() derrière, qui couperait la transition).
        animationDurationUpdate: ctx.reduceMotion ? 0 : 500,
        animationEasingUpdate: 'cubicOut',
        backgroundColor: 'transparent',
        // Police de la page (stats_page_state.js › readTokens) : un canvas refuse
        // « inherit » et retombait sur 10 px sans-serif, quelle que soit la
        // taille demandée.
        textStyle: { color: tokens.text, fontFamily: tokens.font || 'sans-serif' },
        aria: { enabled: true },
        legend: showLegend ? legendOption(tokens) : { show: false },
    };
}

// Case incomplète : remplissage atténué, bord en tirets de la même teinte.
function partialStyle(color) {
    return { opacity: 0.45, borderColor: color, borderWidth: 1, borderType: 'dashed' };
}

// Record mis en avant (`view.record`) : une épingle sur la plus grande
// valeur (la première à égalité), qui porte cette valeur.
export function recordIndex(values) {
    let best = -1;
    values.forEach((v, i) => {
        if (v !== null && v !== undefined && v > 0 && (best < 0 || v > values[best])) best = i;
    });
    return best;
}

function recordMark(s, ctx, spec, result, horizontal, color) {
    const k = recordIndex(s.values);
    if (k < 0) return undefined;
    const v = s.values[k];
    return {
        symbol: 'pin',
        symbolSize: 46,
        silent: true,
        itemStyle: { color },
        label: {
            color: labelColorOn(color),
            fontSize: 11,
            fontWeight: 600,
            formatter: () => ctx.labels.formatValue(v, spec.measure, { compact: true, normalize: result.normalize }),
        },
        data: [{ coord: horizontal ? [v, k] : [k, v], value: v }],
    };
}

// Série ECharts d'une série de résultat (barre ou courbe).
function seriesOption(s, identity, result, spec, ctx, { chart, horizontal, stacked, single, perItem, axisIndex }) {
    const { tokens, labels } = ctx;
    const look = lookOf(tokens);
    const log = spec.view.log;
    const colors = perItem ? barColors(result, spec, ctx, s.values) : null;
    const data = s.values.map((value, k) => {
        const v = log && value !== null && value <= 0 ? null : value;
        const color = colors ? colors[k] : identity.color;
        if (!colors && k !== s.partial) return v;
        const itemStyle = { color };
        if (k === s.partial && chart === 'bar') Object.assign(itemStyle, partialStyle(color));
        return { value: v, itemStyle };
    });
    const base = { name: identity.name, data, color: identity.color, ...axisIndex };
    if (spec.view.record && single && !stacked) base.markPoint = recordMark(s, ctx, spec, result, horizontal, identity.color);
    const labelFormatter = (p) => labels.formatValue(typeof p.value === 'object' ? p.value?.value : p.value, spec.measure, {
        compact: true, normalize: result.normalize,
    });
    if (chart === 'bar') {
        return {
            ...base,
            type: 'bar',
            barMaxWidth: look.barMaxWidth,
            stack: stacked ? `total${axisIndex?.xAxisIndex ?? ''}` : undefined,
            itemStyle: {
                borderRadius: stacked ? 0 : barEnd(look.barRadius, { horizontal }),
                borderColor: stacked ? tokens.surface : undefined,
                borderWidth: stacked ? 1 : 0,
            },
            label: spec.view.labels && result.keys.length <= MAX_LABELLED_BARS && !stacked ? {
                show: true,
                position: horizontal ? 'right' : 'top',
                color: tokens.textMuted,
                fontSize: 11,
                formatter: labelFormatter,
            } : { show: false },
            emphasis: { focus: single ? 'none' : 'series' },
        };
    }
    // Points : jusqu'à MAX_SYMBOL_KEYS clés, sauf allure « sans points »
    // (le point du survol reste) — gardés pour une seule clé, sans quoi la
    // courbe n'aurait rien à tracer. Les valeurs affichées s'y accrochent.
    const fewKeys = result.keys.length <= MAX_SYMBOL_KEYS;
    const showSymbol = fewKeys && (look.symbol !== 'none' || result.keys.length <= 1);
    return {
        ...base,
        type: 'line',
        smooth: spec.view.smooth,
        stack: stacked ? `total${axisIndex?.xAxisIndex ?? ''}` : undefined,
        connectNulls: false,
        showSymbol,
        symbol: look.symbol === 'none' ? 'circle' : look.symbol,
        symbolSize: look.symbol === 'none' ? 8 : look.symbolSize,
        itemStyle: { borderColor: tokens.surface, borderWidth: 2 },
        lineStyle: { width: look.lineWidth, cap: 'round', join: 'round' },
        areaStyle: chart === 'area' ? { opacity: look.areaOpacity } : undefined,
        label: spec.view.labels && fewKeys ? {
            show: true,
            position: 'top',
            color: tokens.textMuted,
            fontSize: 11,
            formatter: labelFormatter,
        } : { show: false },
        emphasis: { focus: single ? 'none' : 'series' },
    };
}

function categoryAxis(result, ctx, { isBar, horizontal, gridIndex }) {
    return {
        type: 'category',
        gridIndex,
        data: axisLabels(result, ctx),
        boundaryGap: isBar,
        inverse: horizontal,
        ...axisStyle(ctx.tokens),
    };
}

function axisTooltip(result, spec, ctx, identities, isBar) {
    return {
        ...tooltipBase(ctx.tokens),
        trigger: 'axis',
        axisPointer: isBar
            ? { type: 'shadow', shadowStyle: { color: 'rgba(127,127,127,0.10)' } }
            : { type: 'line', lineStyle: { color: ctx.tokens.textMuted, width: 1 } },
        formatter: axisTooltipFormatter(result, spec, ctx, identities),
    };
}

function zoomOption(result, tokens) {
    // Axes « longs » : le temps, en dates réelles ou depuis le début.
    if (result.kind !== 'time' && result.align !== 'elapsed') return null;
    if (result.keys.length <= ZOOM_FROM_KEYS) return null;
    const zoom = [{ type: 'inside' }];
    if (result.keys.length > SLIDER_FROM_KEYS) {
        zoom.push({
            type: 'slider',
            height: 16,
            bottom: 6,
            borderColor: tokens.grid,
            fillerColor: 'rgba(127,127,127,0.15)',
            handleStyle: { color: tokens.surface, borderColor: tokens.textMuted },
            moveHandleSize: 0,
            textStyle: { color: tokens.textMuted },
            dataBackground: { lineStyle: { color: tokens.textMuted }, areaStyle: { color: tokens.grid } },
        });
    }
    return zoom;
}

// Barres ou courbes, séries superposées dans un même repère.
function overlayOption(result, spec, ctx) {
    const { tokens } = ctx;
    const chart = spec.view.chart === 'bar' ? 'bar' : spec.view.chart;
    const isBar = chart === 'bar';
    const horizontal = isBar && spec.view.orientation === 'horizontal';
    const identities = seriesIdentity(result, spec, ctx);
    const single = identities.length === 1;
    const stacked = spec.view.stack && identities.length > 1;
    // Une série seule : couleurs par barre selon la palette (types aux
    // couleurs de la carte, « Autres » / « Inconnu » en gris…).
    const perItem = single && isBar;
    const zoom = zoomOption(result, tokens);
    const slider = zoom && zoom.length > 1;

    const series = result.series.map((s, i) => seriesOption(s, identities[i], result, spec, ctx, {
        chart, horizontal, stacked, single, perItem,
    }));
    // Une période mise en avant, les autres en gris dessous.
    const focusIndex = highlighted(result) && !isBar ? identities.findIndex((identity) => !identity.muted) : -1;
    const othersName = ctx.labels.t('Autres périodes');
    // Caps franchis (chart_query.mjs › milestonesOf) : remplacent l'épingle
    // du record, qui sur un cumul ne marquerait que la fin.
    result.series.forEach((s, i) => {
        if (s.milestones?.length && series[i]?.type === 'line') {
            series[i].markPoint = milestoneMark(s, identities[i].color, spec, result, ctx);
        }
    });
    // Au bout de la courbe, la période sans « (en cours) » : la légende le dit.
    const endName = focusIndex >= 0 ? ctx.labels.periodLabel(result.periods[result.highlight]) : '';
    if (focusIndex >= 0) highlightSeries(series, identities, focusIndex, { othersName, endName }, ctx);
    // Projection et objectif (courbe de cumul) : courbes prolongées en
    // tirets, ligne de l'objectif, axe qui les contient.
    const tooltipIdentities = [...identities];
    const goal = spec.goal?.value ?? null;
    let reach = goal ?? 0;
    if (spec.view.projection && !stacked && ctx.today !== null && ctx.today !== undefined) {
        result.series.forEach((s, i) => {
            // Mise en avant : seule la période en couleur se prolonge.
            if (focusIndex >= 0 && i !== focusIndex) return;
            const values = projectionValues(result, s, ctx.today);
            if (!values) return;
            reach = Math.max(reach, ...values.filter((v) => v !== null));
            const color = identities[i].color;
            const name = identities[i].name + ' — ' + ctx.labels.t('à ce rythme');
            tooltipIdentities.push({ name, color });
            series.push({
                type: 'line', name, data: values, color, silent: true, showSymbol: false, symbol: 'none',
                lineStyle: { width: lookOf(tokens).lineWidth, type: 'dashed', color }, connectNulls: true, z: 1,
                emphasis: { disabled: true },
            });
        });
    }
    if (goal && series[0]) {
        series[0].markLine = {
            silent: true,
            symbol: 'none',
            lineStyle: { type: 'dashed', color: tokens.text, width: 1 },
            label: { position: 'insideEndTop', color: tokens.text, formatter: () => ctx.labels.t('Objectif : ${n}', { n: ctx.labels.formatValue(goal, spec.measure) }) },
            data: [{ yAxis: goal }],
        };
    }
    const keys = categoryAxis(result, ctx, { isBar, horizontal });
    const values = valueAxis(spec, result, ctx, {
        log: spec.view.log,
        min: cumulativeFloor(result, spec),
        // L'objectif et la fin projetée restent dans le cadre.
        max: reach ? (extent) => niceAxisMax(Math.max(extent.max, reach)) : undefined,
    });
    const option = {
        ...common(ctx, identities.length > 1),
        grid: {
            left: 8,
            // Barres horizontales : place de l'étiquette de valeur ; courbe :
            // la dernière date est centrée sur le bord droit — ou le nom de
            // la période mise en avant, au bout de sa courbe.
            right: horizontal ? 32 : (isBar ? 16 : Math.max(36, focusIndex >= 0 ? endLabelWidth(endName) : 0)),
            // Record épinglé au-dessus de la plus haute valeur : place pour
            // l'épingle.
            // Objectif : place pour son étiquette, au-dessus de la ligne.
            top: Math.max(identities.length > 1 ? 36 : (spec.view.record && !horizontal ? 52 : 16), goal ? 34 : 0),
            bottom: slider ? 40 : 8,
            containLabel: true,
        },
        tooltip: axisTooltip(result, spec, ctx, tooltipIdentities, isBar),
        xAxis: horizontal ? values : keys,
        yAxis: horizontal ? keys : values,
        series,
    };
    if (focusIndex >= 0) {
        option.tooltip.formatter = highlightTooltipFormatter(result, spec, ctx, tooltipIdentities, focusIndex);
        // Légende : la période en couleur et « Autres périodes » (les séries
        // grises portent ce nom commun : un clic les masque toutes).
        option.legend.data = [identities[focusIndex].name, othersName];
    }
    if (zoom) option.dataZoom = zoom;
    return option;
}

// Caps d'une courbe de cumul : un anneau sur la courbe, le nombre rond en
// haut à gauche (une courbe qui monte laisse ce coin libre). Deux caps dans
// la même case (axe trop grossier) : le plus haut seul, l'infobulle les
// liste tous.
function milestoneMark(s, color, spec, result, ctx) {
    const { tokens, labels } = ctx;
    const byIndex = new Map();
    for (const m of s.milestones) byIndex.set(m.index, m);
    return {
        silent: true,
        symbol: 'circle',
        symbolSize: 9,
        itemStyle: { color: tokens.surface, borderColor: color, borderWidth: 2 },
        label: {
            show: true,
            position: 'top',
            align: 'right',
            distance: 4,
            color: tokens.text,
            fontSize: 11,
            fontWeight: 600,
            // « 1 000 » comme dans l'infobulle ; abrégé au-delà (« 20 k »).
            formatter: (p) => labels.formatValue(p.data.milestone, spec.measure, { compact: p.data.milestone >= 10000 }),
        },
        data: [...byIndex.values()].map((m) => ({ coord: [m.index, s.values[m.index]], value: s.values[m.index], milestone: m.value })),
    };
}

// Nom au bout d'une courbe : place à réserver à droite du repère (12 px,
// ~0,6 em par caractère).
function endLabelWidth(name) {
    return Math.ceil(String(name).length * 12 * DIGIT_WIDTH) + 14;
}

// Séries d'une période mise en avant (overlayOption) : la période en
// couleur, épaisse, nommée au bout de sa courbe ; les autres fines, en gris
// translucide, sans points ni aire, sous elle — l'infobulle nomme la plus
// haute et la plus basse.
function highlightSeries(series, identities, focusIndex, { othersName, endName }, ctx) {
    const { tokens } = ctx;
    const look = lookOf(tokens);
    series.forEach((s, i) => {
        if (s.type !== 'line') return;
        if (i === focusIndex) {
            Object.assign(s, {
                z: 3,
                lineStyle: { ...s.lineStyle, width: look.lineWidth + 0.5 },
                endLabel: {
                    show: true,
                    formatter: endName,
                    color: identities[i].color,
                    fontWeight: 600,
                    distance: 6,
                },
                emphasis: { focus: 'none' },
            });
            return;
        }
        const width = Math.max(1, Math.round(look.lineWidth * 0.6 * 10) / 10);
        Object.assign(s, {
            name: othersName,
            z: 2,
            showSymbol: false,
            areaStyle: undefined,
            markPoint: undefined,
            label: { show: false },
            lineStyle: { ...s.lineStyle, width, opacity: 0.55 },
            // Pas de surbrillance : l'infobulle d'axe les allume toutes à
            // la fois, le fond gris foncerait d'un bloc.
            emphasis: { disabled: true },
        });
    });
}

// ---------------------------------------------------------------------------
// Classement dans le temps (`view.chart: 'bump'`)
// ---------------------------------------------------------------------------

// Rang de chaque série (valeur de la 2ᵉ dimension) à chaque clé, 1 = la plus
// forte : seulement la première période, sans « Autres » ni « Inconnu »
// (qui ne sont pas des concurrents), et seulement là où la valeur est
// positive — absent, pas de point. À égalité, l'ordre des séries (le total
// décroissant du moteur) départage : les lignes restent stables.
//   → { ranks: [[rang | null par clé] par série], ranked: [bool par série], count }
export function bumpRanks(result) {
    const ranked = result.series.map((s) => s.periodIndex === 0 && s.split !== OTHERS_KEY && s.split !== UNKNOWN_KEY);
    const ranks = result.series.map(() => result.keys.map(() => null));
    result.keys.forEach((_, k) => {
        const present = [];
        result.series.forEach((s, i) => {
            const v = s.values[k];
            if (ranked[i] && v !== null && v !== undefined && v > 0) present.push({ i, v });
        });
        present.sort((a, b) => b.v - a.v || a.i - b.i);
        present.forEach(({ i }, r) => { ranks[i][k] = r + 1; });
    });
    return { ranks, ranked, count: ranked.filter(Boolean).length };
}

function bumpOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const look = lookOf(tokens);
    const identities = seriesIdentity(result, spec, ctx);
    const { ranks, ranked, count } = bumpRanks(result);
    const format = valueFormatter(spec, result, ctx);
    const heads = axisLabels(result, ctx, { long: true });
    const withLabels = Boolean(spec.view.labels);
    // Le nom au bout de chaque ligne (pas de légende) : place à droite.
    const names = identities.map((identity, i) => (ranked[i] ? identity.name : ''));
    const right = Math.min(170, Math.max(24, ...names.map((name) => (name ? endLabelWidth(name) : 0))));
    const series = result.series.map((s, i) => ({
        type: 'line',
        name: identities[i].name,
        color: identities[i].color,
        // Séries alignées sur celles du résultat (clic → clickTarget) ;
        // « Autres », « Inconnu » et les autres périodes restent vides.
        data: ranked[i] ? ranks[i] : ranks[i].map(() => null),
        smooth: spec.view.smooth ? 0.35 : false,
        connectNulls: false,
        symbol: 'circle',
        symbolSize: withLabels ? 18 : Math.max(8, look.symbolSize),
        showSymbol: result.keys.length <= MAX_SYMBOL_KEYS,
        lineStyle: { width: look.lineWidth + 1, cap: 'round', join: 'round' },
        itemStyle: { borderColor: tokens.surface, borderWidth: withLabels ? 0 : 2 },
        // Rang écrit dans le point.
        label: withLabels ? {
            show: true, position: 'inside', fontSize: 10, fontWeight: 600,
            color: labelColorOn(identities[i].color), formatter: (p) => String(p.value),
        } : { show: false },
        // Nom lisible sur le fond (3:1) : le vert des traditionnelles sur
        // fond sombre passe à la couleur du texte, la ligne garde la sienne.
        endLabel: ranked[i] ? {
            show: true, formatter: () => identities[i].name, color: readableOn(identities[i].color, tokens), fontWeight: 600, distance: 8,
            width: right - 14, overflow: 'truncate',
        } : { show: false },
        emphasis: { focus: 'series', lineStyle: { width: look.lineWidth + 2 } },
        triggerLineEvent: true,
    }));
    return {
        ...common(ctx, false),
        grid: { left: 8, right, top: 14, bottom: 8, containLabel: true },
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'axis',
            axisPointer: { type: 'line', lineStyle: { color: tokens.textMuted, width: 1 } },
            // Du premier au dernier : rang, nom, valeur.
            formatter: (params) => {
                const list = Array.isArray(params) ? params : [params];
                if (!list.length) return '';
                const k = list[0].dataIndex;
                const rows = result.series.map((s, i) => ({ i, rank: ranks[i][k] }))
                    .filter((row) => ranked[row.i] && row.rank !== null)
                    .sort((a, b) => a.rank - b.rank)
                    .map(({ i, rank }) => `<div>${marker(identities[i].color)}${rank}. ${escapeHtml(identities[i].name)} `
                        + `<span style="color:${tokens.textMuted}">${escapeHtml(format(result.series[i].values[k]))}</span></div>`);
                return `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(heads[k] ?? '')}</div>${rows.join('')}`;
            },
        },
        // Demi-case de marge aux deux bouts : les points des bords ne
        // mordent ni sur l'axe des rangs ni sur le bord.
        xAxis: { ...categoryAxis(result, ctx, { isBar: false }), boundaryGap: true },
        yAxis: {
            id: 'rank',
            type: 'value',
            inverse: true,
            min: 1,
            max: Math.max(1, count),
            interval: 1,
            ...axisStyle(tokens),
            axisLine: { show: false },
            splitLine: { show: true, lineStyle: { color: tokens.grid } },
            // Rangs écrits dans les points : l'axe n'a plus à les répéter.
            axisLabel: { show: !withLabels, color: tokens.textMuted, formatter: (v) => (Number.isInteger(v) ? String(v) : '') },
        },
        series,
    };
}

// ---------------------------------------------------------------------------
// Frise de vie des caches (`view.chart: 'lifeline'`)
// ---------------------------------------------------------------------------

// Une ligne par cache (de haut en bas, dans l'ordre de l'axe), sur un axe de
// dates : un couloir neutre de sa publication à son archivage — plein en
// place, en tirets désactivée, estompé archivée puis désarchivée — et ses
// logs en points, une teinte par série (2ᵉ dimension). Données :
// result.lifeline (chart_query.mjs › lifelineOf). « Autres » et « Inconnu »
// n'ont pas de vie : ils ne sont pas dessinés.
const DAY_MS = 86400000;

function lifelineOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const life = result.lifeline;
    const shown = life ? result.keys.map((key, i) => ({ key, i, life: life.rows[i] })).filter((row) => row.life) : [];
    if (!shown.length || !(life.to >= life.from)) return { ...common(ctx, false), series: [] };
    const rowOf = new Map(shown.map((row, j) => [row.i, j]));
    const names = shown.map((row) => labels.axisLabel('cache', row.key));
    const { from, to } = life;
    const day = (d) => labels.axisLabel('day', d);
    const bars = [];
    shown.forEach((row, j) => {
        for (const [a, b, state] of row.life.segments) {
            const start = Math.max(a, from);
            const end = Math.min(Number.isFinite(b) ? b : to, to);
            if (end < start) continue;
            // keyIndex : la cache dans result.keys (clic → fiche de la cache).
            bars.push({ value: [j, start * DAY_MS, (end + 1) * DAY_MS, state, a, Number.isFinite(b) ? b : NaN], keyIndex: row.i });
        }
    });
    const identities = seriesIdentity(result, spec, ctx);
    const several = result.series.length > 1;
    const dots = result.series.map((s, k) => {
        const events = life.events[life.splits.indexOf(s.split)] || [];
        return {
            type: 'scatter',
            name: identities[k].name,
            color: identities[k].color,
            symbolSize: 6,
            z: 3,
            itemStyle: { opacity: 0.85, borderColor: tokens.surface, borderWidth: 0.5 },
            emphasis: { scale: 1.6 },
            data: events.filter(([i, d]) => rowOf.has(i) && d >= from && d <= to)
                .map(([i, d]) => ({ value: [(d + 0.5) * DAY_MS, rowOf.get(i)], day: d, keyIndex: i })),
        };
    });
    const lane = tokens.others;
    return {
        ...common(ctx, several),
        ...(several ? { legend: legendOption(tokens, { data: identities.map((identity) => identity.name) }) } : {}),
        grid: { left: 8, right: 16, top: several ? 32 : 8, bottom: 8, containLabel: true },
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'item',
            formatter: (p) => {
                if (p.seriesType === 'custom') {
                    const [j, , , state, a, b] = p.value;
                    const period = labels.formatSpan(day(a), Number.isFinite(b) ? day(b) : labels.todayWord());
                    return `<div style="font-weight:600;margin-bottom:2px">${escapeHtml(names[j])}</div>`
                        + `<div>${escapeHtml(labels.lifelineState(state))} · ${escapeHtml(period)}</div>`;
                }
                const row = p.value[1];
                const head = several ? `${marker(p.color)}${escapeHtml(p.seriesName)} · ` : '';
                return `<div style="font-weight:600;margin-bottom:2px">${escapeHtml(names[row])}</div>`
                    + `<div>${head}${escapeHtml(day(p.data.day))}</div>`;
            },
        },
        xAxis: {
            type: 'time',
            min: from * DAY_MS,
            max: (to + 1) * DAY_MS,
            ...axisStyle(tokens),
            splitLine: { show: true, lineStyle: { color: tokens.grid, width: 1 } },
        },
        yAxis: {
            type: 'category',
            data: names,
            inverse: true,
            ...axisStyle(tokens),
            axisTick: { show: false },
            axisLine: { show: false },
            axisLabel: { color: tokens.textMuted, width: 150, overflow: 'truncate', interval: 0, fontSize: shown.length > 30 ? 10 : 12 },
        },
        series: [
            {
                type: 'custom',
                name: '',
                z: 2,
                encode: { x: [1, 2], y: 0 },
                data: bars,
                renderItem: (params, api) => {
                    const start = api.coord([api.value(1), api.value(0)]);
                    const end = api.coord([api.value(2), api.value(0)]);
                    const band = api.size([0, 1])[1];
                    const height = Math.max(2, Math.min(12, band * 0.4));
                    const state = api.value(3);
                    const shape = { x: start[0], y: start[1] - height / 2, width: Math.max(1, end[0] - start[0]), height, r: height / 2 };
                    // Désactivée : couloir clair bordé de tirets (le gris seul
                    // se perdait sur le fond).
                    if (state === 1) {
                        return { type: 'rect', shape, style: { fill: lane, fillOpacity: 0.12, stroke: tokens.textMuted, lineWidth: 1, lineDash: [3, 2] } };
                    }
                    return { type: 'rect', shape, style: { fill: lane, opacity: state === 2 ? 0.18 : 0.45 } };
                },
            },
            ...dots,
        ],
    };
}

// ---------------------------------------------------------------------------
// En crêtes (`compare.layout: 'ridge'`)
// ---------------------------------------------------------------------------

// Une ligne de base par période, la plus ancienne en haut ; le sommet de
// la plus haute valeur monte de RIDGE_PEAK lignes, sur celles du dessus.
// Échelle commune : une crête plus haute est une période plus forte.
export const RIDGE_ROW = 30;
export const RIDGE_PEAK = 1.8;
const RIDGE_EXTRA = 56;

export function ridgeHeight(rows) {
    const height = Math.round(RIDGE_EXTRA + (rows - 1 + RIDGE_PEAK) * RIDGE_ROW);
    // Peu de périodes : la hauteur de la carte suffit.
    return height > 260 ? height : null;
}

// Couleur à mi-chemin de deux teintes (`t` = part de `b`), en hex.
function mixHex(a, b, t) {
    const [ra, ga, ba] = hexToRgb(a);
    const [rb, gb, bb] = hexToRgb(b);
    const c = (x, y) => Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
    return `#${c(ra, rb)}${c(ga, gb)}${c(ba, bb)}`;
}

// Rang de chaque série du haut (0, la plus ancienne) vers le bas — dans
// l'ordre du calendrier, quel que soit celui de la liste.
function ridgeOrder(result) {
    const order = result.series.map((s, i) => i)
        .sort((a, b) => result.periods[result.series[a].periodIndex].from - result.periods[result.series[b].periodIndex].from);
    const rank = new Array(result.series.length);
    order.forEach((i, k) => { rank[i] = k; });
    return { order, rank };
}

function ridgeOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const look = lookOf(tokens);
    const rows = result.series.length;
    const { order, rank } = ridgeOrder(result);
    // Vidéo : l'échelle de la courbe entière dès la première image.
    let max = ctx.lockedMax ?? 0;
    if (!max) for (const s of result.series) for (const v of s.values) if (v > max) max = v;
    const scale = max > 0 ? RIDGE_PEAK / max : 0;
    const line = tokens.series[0];
    const names = result.series.map((s) => labels.periodLabel(result.periods[s.periodIndex]));
    // Ligne de base de chaque série (la plus récente en bas, à 0).
    const base = (i) => rows - 1 - rank[i];
    const nameAtRow = new Map(result.series.map((s, i) => [base(i), names[i]]));
    const series = result.series.map((s, i) => {
        const newest = rank[i] === rows - 1;
        const b = base(i);
        return {
            type: 'line',
            name: names[i],
            data: s.values.map((v) => (v === null || v === undefined ? null : b + Math.max(0, v) * scale)),
            smooth: spec.view.smooth ? 0.4 : false,
            connectNulls: false,
            showSymbol: false,
            symbol: 'none',
            color: line,
            // Les plus récentes devant : chaque crête cache le bas de celle
            // du dessus.
            z: 2 + rank[i],
            lineStyle: { color: line, width: newest ? look.lineWidth : Math.max(1, look.lineWidth * 0.75) },
            // Fond opaque (teinte mêlée à la carte) jusqu'à la ligne de base.
            areaStyle: { color: mixHex(line, tokens.surface, newest ? 0.55 : 0.8), opacity: 1, origin: b },
            emphasis: { disabled: true },
        };
    });
    const heads = axisLabels(result, ctx, { long: true });
    const format = valueFormatter(spec, result, ctx);
    return {
        ...common(ctx, false),
        grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'axis',
            axisPointer: { type: 'line', lineStyle: { color: tokens.textMuted, width: 1 } },
            // Une ligne par période, de la plus récente à la plus ancienne ;
            // en colonnes au-delà de douze.
            formatter: (params) => {
                const list = Array.isArray(params) ? params : [params];
                if (!list.length) return '';
                const k = list[0].dataIndex;
                const shown = [...order].reverse();
                const cols = Math.ceil(shown.length / 12);
                const lines = Math.ceil(shown.length / cols);
                // Colonne par colonne : on lit de haut en bas.
                const cells = shown.map((i, n) => {
                    const v = result.series[i].values[k];
                    const col = 2 * Math.floor(n / lines) + 1;
                    const row = (n % lines) + 1;
                    return `<span style="grid-column:${col};grid-row:${row}">${escapeHtml(names[i])}</span>`
                        + `<b style="text-align:right;grid-column:${col + 1};grid-row:${row}">`
                        + `${escapeHtml(v === null || v === undefined ? '–' : format(v))}</b>`;
                });
                return `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(heads[k] ?? '')}</div>`
                    + `<div style="display:grid;grid-template-columns:repeat(${cols},auto auto);gap:0 10px">${cells.join('')}</div>`;
            },
        },
        xAxis: { ...categoryAxis(result, ctx, { isBar: false }), boundaryGap: false },
        yAxis: {
            id: 'ridge',
            type: 'value',
            min: 0,
            max: rows - 1 + RIDGE_PEAK,
            interval: 1,
            axisLine: { show: false },
            axisTick: { show: false },
            // Le fond de chaque crête marque sa ligne de base : pas de
            // quadrillage (il en ajoutait au-dessus de la première).
            splitLine: { show: false },
            axisLabel: {
                color: tokens.textMuted,
                showMaxLabel: false,
                formatter: (v) => (Number.isInteger(v) ? nameAtRow.get(v) ?? '' : ''),
            },
        },
        series,
    };
}

// Répartition de n petits graphiques : au plus 4 par ligne.
function sideCells(n) {
    const cols = n <= 4 ? n : Math.ceil(n / 2);
    return cellsOf(n, cols);
}

function cellsOf(n, cols) {
    const rows = Math.ceil(n / cols);
    return Array.from({ length: n }, (_, i) => ({ col: i % cols, row: Math.floor(i / cols), cols, rows }));
}

// Répartition des petits graphiques (périodes côte à côte, vignettes d'une
// carte) : jusqu'à huit, deux rangées au plus dans la hauteur de la carte du
// tableau ; au-delà (« chaque année » sur toute l'histoire), autant de
// colonnes que la largeur en loge à `minCell` px, au moins quatre, et la
// grille s'allonge en rangées (gridHeight). `columns` (view.columns, choisi
// dans l'éditeur) impose le nombre de colonnes, borné au nombre de cases.
export const SIDE_GRID_FROM = 9;
export function gridCells(n, width = 0, minCell = SIDE_CELL_MIN, columns = 0) {
    if (columns > 0) return cellsOf(n, Math.max(1, Math.min(n, columns)));
    if (n < SIDE_GRID_FROM) return sideCells(n);
    return cellsOf(n, Math.min(n, Math.max(4, Math.floor((width || 0) / minCell))));
}

// Petits graphiques en grille : largeur minimale d'une case, hauteur d'une
// rangée (titre compris).
const SIDE_CELL_MIN = 200;
const SIDE_ROW_HEIGHT = 190;
// Colonnes choisies : la rangée suit la largeur de la case (hauteur =
// largeur × `aspect`), entre SIDE_ROW_HEIGHT et SIDE_ROW_MAX — moins de
// colonnes, des graphiques plus grands, sans qu'un seul par ligne ne
// devienne plus haut que l'écran.
const SIDE_ROW_MAX = 420;
const SIDE_ASPECT = 0.6;
const DONUT_ASPECT = 0.85;
export function chosenRowHeight(cellWidth, aspect = SIDE_ASPECT) {
    return Math.round(Math.min(SIDE_ROW_MAX, Math.max(SIDE_ROW_HEIGHT, cellWidth * aspect)));
}

// Hauteur d'une grille de petits graphiques qui s'allonge (au moins
// SIDE_GRID_FROM, ou colonnes choisies) ; null = hauteur de la carte du
// tableau. `extra` : bandes hors grille (légende).
function gridHeight(n, width, extra = 0, columns = 0, aspect = SIDE_ASPECT) {
    if (!width) return null;
    if (columns > 0) {
        const { cols, rows } = gridCells(n, width, SIDE_CELL_MIN, columns)[0];
        return rows * chosenRowHeight(width / cols, aspect) + extra;
    }
    if (n < SIDE_GRID_FROM) return null;
    return gridCells(n, width)[0].rows * SIDE_ROW_HEIGHT + extra;
}

// Cases des petits graphiques en pixels quand la taille du graphique est
// connue (une marge en % se mesure sur toute la hauteur : sur une grille de
// sept rangées, le bandeau de titre mangeait la case), en % sinon. `top` :
// bande réservée au-dessus (légende), en px ou en %.
function sideBoxes(n, ctx, { topPx = 0, topPct = 0, bottomPx = 0, bottomPct = 0, title = 22 } = {}) {
    const cells = gridCells(n, ctx.width, SIDE_CELL_MIN, ctx.columns);
    const { width, height } = ctx;
    if (width > 0 && height > 0) {
        const cellW = width / cells[0].cols;
        const cellH = Math.max(1, (height - topPx - bottomPx) / cells[0].rows);
        return cells.map((cell) => {
            const x = cell.col * cellW;
            const y = topPx + cell.row * cellH;
            return {
                cell,
                grid: { left: x + 6, width: Math.max(1, cellW - 12), top: y + title + 4, height: Math.max(1, cellH - title - 14) },
                title: { left: x + cellW / 2, top: y },
                center: [x + cellW / 2, y + title + (cellH - title) / 2],
                radius: Math.max(8, Math.min(cellW - 16, cellH - title - 12) / 2),
            };
        });
    }
    return cells.map((cell) => {
        const w = 100 / cell.cols;
        const h = (100 - topPct - bottomPct) / cell.rows;
        const top = topPct + cell.row * h;
        return {
            cell,
            grid: { left: `${cell.col * w + 1}%`, width: `${w - 2}%`, top: `${top + 10}%`, height: `${h - 14}%` },
            title: { left: `${cell.col * w + w / 2}%`, top: `${top}%` },
            center: [`${cell.col * w + w / 2}%`, `${top + h / 2 + 3}%`],
            radius: null,
        };
    });
}

// Petits graphiques à axes partagés (barres, courbes, aires côte à côte),
// en pixels : les étiquettes ne sont écrites qu'une fois — l'axe de gauche
// sur la première colonne (`gutter`), l'axe du bas sous les cases qui n'ont
// rien en dessous (`band` : dernière rangée, et bas de colonne quand la
// dernière rangée est incomplète). Tous les tracés ont la même taille : une
// même valeur donne la même hauteur de barre partout (même échelle). null
// quand la taille du graphique n'est pas connue.
const SIDE_TITLE = 22;
// Écart entre deux cases : les étiquettes de bord (dernière valeur d'une
// case, première de la suivante ; mois en bout de courbe) s'y touchaient à
// 14 px (« 1 0 », « nov. janv. »).
const SIDE_GAP_X = 24;
const SIDE_GAP_Y = 8;
export function sharedAxisBoxes(n, ctx, { topPx = 0, bottomPx = 0, gutter = 40, band = 22 } = {}) {
    const { width, height } = ctx;
    if (!(width > 0 && height > 0)) return null;
    const cells = gridCells(n, width, SIDE_CELL_MIN, ctx.columns);
    const { cols, rows } = cells[0];
    const bottomOf = (i) => i + cols >= n;
    const banded = Array.from({ length: rows }, (_, r) => cells.some((c, i) => c.row === r && bottomOf(i)));
    const plotW = Math.max(1, (width - gutter - cols * SIDE_GAP_X) / cols);
    const bands = banded.filter(Boolean).length * band;
    const plotH = Math.max(1, (height - topPx - bottomPx - bands - rows * (SIDE_TITLE + SIDE_GAP_Y)) / rows);
    const rowTop = [];
    let y = topPx;
    for (let r = 0; r < rows; r++) {
        rowTop.push(y);
        y += SIDE_TITLE + plotH + (banded[r] ? band : 0) + SIDE_GAP_Y;
    }
    return cells.map((cell, i) => {
        const left = gutter + cell.col * (plotW + SIDE_GAP_X) + SIDE_GAP_X / 2;
        const top = rowTop[cell.row] + SIDE_TITLE;
        return {
            cell,
            grid: { left, top, width: plotW, height: plotH, containLabel: false },
            title: { left: left + plotW / 2, top: rowTop[cell.row] },
            firstColumn: cell.col === 0,
            bottom: bottomOf(i),
        };
    });
}

// Largeur des étiquettes de l'axe des valeurs (la plus longue des bornes,
// police 12 px) : la marge de gauche des petits graphiques.
function valueGutter(format, min, max) {
    const longest = Math.max(...[min ?? 0, max ?? 0].map((v) => String(format(v)).length));
    return Math.ceil((longest + 1) * 12 * DIGIT_WIDTH) + 10;
}

// Largeur des catégories à gauche (barres horizontales), bornée : les noms
// plus longs sont tronqués (axisLabel width / overflow).
const SIDE_KEY_GUTTER_MAX = 130;
function keyGutter(names) {
    const longest = Math.max(0, ...names.map((s) => String(s).length));
    return Math.min(SIDE_KEY_GUTTER_MAX, Math.ceil(longest * 12 * 0.55) + 12);
}

// Un petit graphique par période, même échelle pour tous.
function sideOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const chart = spec.view.chart;
    const isBar = chart === 'bar';
    const horizontal = isBar && spec.view.orientation === 'horizontal';
    const identities = seriesIdentity(result, spec, ctx, { side: true });
    const stacked = spec.view.stack && Boolean(spec.splitBy);
    const splits = Boolean(spec.splitBy);
    const perItem = !splits && isBar;
    const max = sharedMax(result, stacked);
    const min = cumulativeFloor(result, spec);
    // Légende des valeurs de la 2ᵉ dimension : une bande au-dessus.
    const n = result.periods.length;
    const keyNames = axisLabels(result, ctx);
    const format = valueFormatter(spec, result, ctx, { compact: true });
    // Taille connue : axes partagés (étiquettes écrites une fois, tracés de
    // même taille) ; sinon, chaque case garde ses étiquettes (repli en %).
    const gutter = horizontal ? keyGutter(keyNames) : valueGutter(format, min, max);
    const shared = sharedAxisBoxes(n, ctx, { topPx: splits ? 30 : 0, gutter });
    const boxes = shared || sideBoxes(n, ctx, splits ? { topPx: 30, topPct: 8 } : {});

    const grids = [];
    const titles = [];
    const xAxis = [];
    const yAxis = [];
    for (const [i, box] of boxes.entries()) {
        grids.push(shared ? box.grid : { ...box.grid, containLabel: true });
        titles.push({
            text: labels.seriesPeriodLabel(result.periods[i]),
            ...box.title,
            textAlign: 'center',
            textStyle: { fontSize: 12, fontWeight: 600, color: tokens.textMuted },
        });
        const keys = categoryAxis(result, ctx, { isBar, horizontal, gridIndex: i });
        const values = valueAxis(spec, result, ctx, { log: spec.view.log, min, max: spec.view.log ? undefined : max, gridIndex: i });
        if (shared) {
            // Gauche : la première colonne ; bas : les cases sans voisine
            // en dessous. Les lignes de repère restent dans chaque case.
            const left = box.firstColumn;
            const bottom = box.bottom;
            const [xShown, yShown] = [bottom, left];
            const x = horizontal ? values : keys;
            const y = horizontal ? keys : values;
            x.axisLabel = { ...x.axisLabel, show: xShown };
            y.axisLabel = { ...y.axisLabel, show: yShown };
            if (horizontal) {
                // Catégories tronquées à la marge (noms de types longs).
                y.axisLabel = { ...y.axisLabel, width: gutter - 10, overflow: 'truncate' };
            }
        }
        xAxis.push(horizontal ? values : keys);
        yAxis.push(horizontal ? keys : values);
    }
    const series = result.series.map((s, k) => seriesOption(s, identities[k], result, spec, ctx, {
        chart: isBar ? 'bar' : chart,
        horizontal,
        stacked,
        single: !splits,
        perItem,
        axisIndex: { xAxisIndex: s.periodIndex, yAxisIndex: s.periodIndex },
    }));
    // Petit graphique sans aucune valeur (une année sans trouvaille) : « Aucune
    // donnée » en son milieu — des axes nus se lisaient comme un graphique
    // pas encore dessiné. En pixels seulement (le repli en % n'a pas de
    // centre de case calculable).
    for (const [i, box] of boxes.entries()) {
        if (typeof box.grid.left !== 'number') break;
        const own = result.series.filter((s) => s.periodIndex === i);
        if (own.some((s) => s.values.some((v) => v !== null && v !== 0))) continue;
        titles.push({
            text: labels.t('Aucune donnée'),
            left: box.grid.left + box.grid.width / 2,
            top: box.grid.top + box.grid.height / 2,
            textAlign: 'center',
            textVerticalAlign: 'middle',
            textStyle: { fontSize: 12, fontWeight: 400, color: tokens.textMuted },
        });
    }
    return {
        ...common(ctx, false),
        legend: splits ? legendOption(tokens, { data: [...new Set(identities.map((d) => d.name))] }) : { show: false },
        title: titles,
        grid: grids,
        tooltip: axisTooltip(result, spec, ctx, identities, isBar),
        xAxis,
        yAxis,
        series,
    };
}

// Plus grande valeur affichée (empilée : plus grande somme), pour donner
// la même échelle à tous les petits graphiques.
function sharedMax(result, stacked) {
    let max = 0;
    if (stacked) {
        const sums = new Map();
        for (const s of result.series) {
            s.values.forEach((v, i) => {
                const key = `${s.periodIndex}:${i}`;
                sums.set(key, (sums.get(key) || 0) + (v || 0));
            });
        }
        for (const v of sums.values()) max = Math.max(max, v);
    } else {
        for (const s of result.series) for (const v of s.values) if (v !== null) max = Math.max(max, v);
    }
    return max > 0 ? max : undefined;
}

// Écart entre deux périodes : une barre par clé, bleue au-dessus de zéro,
// rouge en dessous ; l'infobulle donne les deux valeurs.
function deltaOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const horizontal = spec.view.chart === 'bar' && spec.view.orientation === 'horizontal';
    // Deux périodes d'une source, ou une période de deux sources.
    const nameA = seriesName(result, result.series[0], spec, labels);
    const nameB = seriesName(result, result.series[1], spec, labels);
    const heads = axisLabels(result, ctx, { long: true });
    const format = valueFormatter(spec, result, ctx);
    const look = lookOf(tokens);
    const data = result.delta.values.map((v) => ({
        value: v,
        itemStyle: {
            color: v !== null && v < 0 ? tokens.down : tokens.up,
            borderRadius: barEnd(look.barRadius, { horizontal, negative: v !== null && v < 0 }),
        },
    }));
    const keys = categoryAxis(result, ctx, { isBar: true, horizontal });
    const values = valueAxis(spec, result, ctx, { signed: true });
    const caption = labels.t('Écart : ${a} par rapport à ${b}', { a: nameA, b: nameB });
    return {
        ...common(ctx, false),
        title: {
            text: caption,
            left: 0,
            top: 0,
            textStyle: { fontSize: 12, fontWeight: 500, color: tokens.textMuted },
        },
        grid: { left: 8, right: horizontal ? 40 : 16, top: 32, bottom: 8, containLabel: true },
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'axis',
            axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(127,127,127,0.10)' } },
            formatter: (params) => {
                const list = Array.isArray(params) ? params : [params];
                const i = list[0]?.dataIndex;
                if (i === undefined) return '';
                const va = result.series[0].values[i];
                const vb = result.series[1].values[i];
                const d = result.delta.values[i];
                const ratio = labels.formatRatio(result.delta.ratios[i]);
                const lines = [
                    `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(heads[i] ?? '')}</div>`,
                    `<div>${marker(tokens.series[0])}${escapeHtml(nameA)} : <b>${escapeHtml(format(va))}</b></div>`,
                    `<div>${marker(tokens.series[1])}${escapeHtml(nameB)} : <b>${escapeHtml(format(vb))}</b></div>`,
                    `<div style="margin-top:4px">${marker(d !== null && d < 0 ? tokens.down : tokens.up)}${escapeHtml(labels.t('Écart'))} : <b>${escapeHtml(labels.formatDelta(d, spec.measure, result.normalize))}</b>${ratio ? ' (' + escapeHtml(ratio) + ')' : ''}</div>`,
                ];
                return lines.join('');
            },
        },
        xAxis: horizontal ? values : keys,
        yAxis: horizontal ? keys : values,
        series: [{
            type: 'bar',
            name: labels.t('Écart'),
            barMaxWidth: look.barMaxWidth,
            data,
            label: spec.view.labels && result.keys.length <= MAX_LABELLED_BARS ? {
                show: true,
                position: horizontal ? 'right' : 'top',
                color: tokens.textMuted,
                fontSize: 11,
                formatter: (p) => labels.formatDelta(p.value?.value ?? p.value, spec.measure, result.normalize),
            } : { show: false },
            markLine: {
                silent: true,
                symbol: 'none',
                label: { show: false },
                lineStyle: { color: tokens.textMuted, width: 1, type: 'solid' },
                data: [horizontal ? { xAxis: 0 } : { yAxis: 0 }],
            },
        }],
    };
}

// Anneau(x) : un par période, côte à côte ; chaque catégorie garde sa
// teinte d'un anneau à l'autre.
function donutOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const colors = keyColors(result, ctx, spec.view.palette === 'multi' ? 'multi' : 'gc');
    const pct = new Intl.NumberFormat(labels.locale, { style: 'percent', maximumFractionDigits: 1 });
    const n = result.series.length;
    const format = valueFormatter(spec, result, ctx);
    const look = lookOf(tokens);
    const outer = Math.min(72, Math.round((100 / Math.max(1, n)) * 1.5));
    const inner = Math.round(outer * look.donutInner);
    const legendNames = new Set();
    // Parts et légende : celles du résultat complet quand il est donné
    // (`ctx.layoutResult`, vidéo — les parts y arrivent une à une) ; une
    // part pas encore révélée est vide ('-' : ni secteur ni étiquette), mais
    // sa place dans la légende et celle de l'anneau sont prises dès le début.
    const layout = ctx.layoutResult || result;
    const series = result.series.map((s, i) => {
        const shown = layout.series[i]?.values || s.values;
        const data = result.keys
            .map((key, k) => ({ key, k, value: s.values[k] }))
            .filter((d) => shown[d.k] > 0)
            .map((d) => {
                const name = labels.axisLabel(result.dim, d.key, { attributeName: ctx.attributeName });
                legendNames.add(name);
                return { name, value: d.value > 0 ? d.value : '-', keyIndex: d.k, itemStyle: { color: colors[d.k] } };
            });
        const total = data.reduce((sum, d) => sum + (d.value > 0 ? d.value : 0), 0);
        const single = n === 1;
        return {
            type: 'pie',
            name: seriesName(result, s, spec, labels),
            radius: [`${single ? Math.round(72 * look.donutInner) : inner}%`, `${single ? 72 : outer}%`],
            center: single
                ? (data.length > 1 ? ['38%', '50%'] : ['50%', '50%'])
                : [`${((i + 0.5) / n) * 100}%`, '52%'],
            avoidLabelOverlap: true,
            // Anneau sans aucune part (une année sans trouvaille) : un
            // contour en pointillés — le disque gris plein d'ECharts se
            // lisait comme une catégorie « Autres » à 100 %.
            showEmptyCircle: true,
            emptyCircleStyle: { color: 'transparent', borderColor: tokens.others, borderWidth: 1, borderType: 'dashed' },
            itemStyle: { borderColor: tokens.surface, borderWidth: 2, borderRadius: look.sliceRadius },
            label: spec.view.labels ? {
                show: true,
                color: tokens.textMuted,
                formatter: (p) => pct.format(total ? p.value / total : 0),
            } : { show: false },
            labelLine: { show: spec.view.labels },
            data,
            total,
        };
    });
    const totals = series.map((s) => s.total);
    for (const s of series) delete s.total;
    const single = n === 1;
    // Plusieurs anneaux : un par case de la grille des petits graphiques
    // (titre au-dessus, légende en bas) — en pixels quand la taille est
    // connue, sinon en une rangée comme avant.
    const boxes = single ? null : sideBoxes(n, ctx, legendNames.size > 1 ? { bottomPx: 34, bottomPct: 10 } : {});
    if (boxes && boxes[0].radius !== null) {
        series.forEach((s, i) => {
            const outerPx = Math.round(boxes[i].radius * 0.92);
            s.center = boxes[i].center;
            s.radius = [Math.round(outerPx * look.donutInner), outerPx];
        });
    }
    const option = {
        ...common(ctx, false),
        // Légende : les catégories seulement — sans `data`, ECharts y
        // ajoutait le nom d'un anneau vide (une année sans trouvaille).
        legend: legendNames.size > 1 ? legendOption(tokens, {
            data: [...legendNames],
            ...(single ? { orient: 'vertical', right: 0, left: undefined, top: 'middle' } : { bottom: 0, top: undefined }),
        }) : { show: false },
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'item',
            formatter: (p) => {
                const total = totals[p.seriesIndex] || 0;
                const head = single ? '' : `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(p.seriesName)}</div>`;
                return `${head}${marker(p.color)}${escapeHtml(p.name)} : <b>${escapeHtml(format(p.value))}</b> (${escapeHtml(pct.format(total ? p.value / total : 0))})`;
            },
        },
        series,
    };
    const titles = single ? [] : series.map((s, i) => ({
        text: s.name,
        ...(boxes[i].radius !== null ? boxes[i].title : { left: `${((i + 0.5) / n) * 100}%`, top: 0 }),
        textAlign: 'center',
        textStyle: { fontSize: 12, fontWeight: 600, color: tokens.textMuted },
    }));
    // Le total au centre de chaque anneau (« 312 / Trouvailles ») : une part
    // de 50 % sur 10 caches ne pèse pas comme sur 500.
    if (donutTotalShown(result, spec)) {
        series.forEach((s, i) => {
            // Anneau vide : « 0 », discret (le contour pointillé l'entoure).
            const total = totals[i] > 0 ? totals[i] : 0;
            const label = donutCenterLabel(total, donutInnerPx(s, ctx, look), spec, result, ctx, result.series[i].source);
            if (label) titles.push({ ...label, left: s.center[0], top: s.center[1] });
        });
    }
    if (titles.length) option.title = titles;
    return option;
}

// Total au centre : seulement quand la somme des parts est un vrai total —
// un compte, des caches actives, une somme, des caches différentes ; pas une
// valeur en pourcentage, ni des attributs (une cache en porte plusieurs :
// elle serait comptée plusieurs fois).
const DONUT_TOTAL_OPS = ['count', 'active', 'unfound', 'sum'];
export function donutTotalShown(result, spec) {
    const { op, field } = spec.measure || {};
    const additive = DONUT_TOTAL_OPS.includes(op) || (op === 'distinct' && field === 'caches');
    return additive && result.normalize === 'none' && result.dim !== 'attribute';
}

// Rayon intérieur d'un anneau en pixels (null quand la taille du graphique
// n'est pas connue : rayon en %).
function donutInnerPx(series, ctx, look) {
    const inner = series.radius[0];
    if (typeof inner === 'number') return inner;
    if (!(ctx.width > 0 && ctx.height > 0)) return null;
    return (Math.min(ctx.width, ctx.height) / 2) * (parseFloat(inner) / 100);
}

// Texte du centre, à la taille du trou de l'anneau : la valeur (abrégée si
// elle déborde) et, s'il reste la place, ce qu'elle compte. null : trou trop
// petit pour rien y lire.
function donutCenterLabel(total, innerPx, spec, result, ctx, source) {
    const { labels, tokens } = ctx;
    // Taille inconnue (rayon en %) : un trou moyen.
    const room = innerPx ?? 48;
    if (room < 16) return null;
    const full = labels.formatValue(total, spec.measure, { normalize: result.normalize });
    const width = 2 * room * 0.8;
    let text = full;
    let size = Math.max(12, Math.min(30, Math.round(room * 0.42)));
    if (text.length * size * DIGIT_WIDTH > width) {
        text = labels.formatValue(total, spec.measure, { compact: true, normalize: result.normalize });
        size = Math.max(10, Math.min(size, Math.floor(width / (text.length * DIGIT_WIDTH))));
    }
    // Ce qu'elle compte, au pluriel (« Trouvailles ») : pas sous un 1, ni
    // sous le 0 d'un anneau vide (seul, en gris).
    const nounSize = Math.max(10, Math.min(13, Math.round(size * 0.45)));
    const empty = total === 0;
    const name = room >= 30 && total !== 1 && !empty ? labels.measureName(spec.measure, source || spec.source) : '';
    const noun = name.length * nounSize * DIGIT_WIDTH <= width ? name : '';
    // Un seul texte sur deux lignes (styles enrichis) : centré comme un bloc
    // — avec un sous-titre, seul le chiffre l'était et le nom pendait dessous.
    const clean = (s) => String(s).replace(/[{}|]/g, '');
    return {
        text: `{v|${clean(text)}}` + (noun ? `\n{n|${clean(noun)}}` : ''),
        value: text,
        noun,
        textAlign: 'center',
        textVerticalAlign: 'middle',
        textStyle: {
            rich: {
                v: empty
                    ? { fontSize: Math.round(size * 0.8), fontWeight: 400, color: tokens.textMuted, lineHeight: Math.round(size * 1.15) }
                    : { fontSize: size, fontWeight: 700, color: tokens.text, lineHeight: Math.round(size * 1.15) },
                // Les titres ECharts sont en gras par défaut : le nom ne l'est pas.
                n: { fontSize: nounSize, fontWeight: 400, color: tokens.textMuted, lineHeight: Math.round(nounSize * 1.5) },
            },
        },
    };
}

// Clic sur une marque (barre, point, part, case) → { seriesIndex, keyIndex }
// dans le résultat, ou null (écart, chaleur, radar : pas une valeur d'une
// série). `params` : l'événement « click » d'ECharts.
export function clickTarget(result, spec, params) {
    if (!params || params.componentType !== 'series') return null;
    const chart = spec.view.chart;
    if (chart === 'number' || chart === 'heatmap' || chart === 'radar') return null;
    // Frise : un couloir ou un log désigne sa cache (keyIndex posé sur la
    // donnée), pas une série du résultat.
    if (chart === 'lifeline') {
        const keyIndex = params.data?.keyIndex;
        return Number.isInteger(keyIndex) ? { seriesIndex: 0, keyIndex } : null;
    }
    // Écart (deux périodes ou deux sources) : la case cliquée, lue sur la
    // première série (les publiées d'un solde net).
    if (result.delta) return Number.isInteger(params.dataIndex) ? { seriesIndex: 0, keyIndex: params.dataIndex } : null;
    if (chart === 'map') {
        const keyIndex = result.keys.indexOf(params.name);
        return keyIndex < 0 ? null : { seriesIndex: params.seriesIndex, keyIndex };
    }
    if (chart === 'donut' || chart === 'challenge') {
        // Grille de défi : une case vide n'a rien à montrer sur la carte.
        if (chart === 'challenge' && !params.value?.[2]) return null;
        const keyIndex = params.data?.keyIndex;
        return Number.isInteger(keyIndex) ? { seriesIndex: params.seriesIndex, keyIndex } : null;
    }
    if (chart === 'calendar') {
        const iso = Array.isArray(params.value) ? params.value[0] : null;
        if (typeof iso !== 'string') return null;
        const day = Date.parse(iso + 'T00:00:00Z') / 86400000;
        const days = result.align === 'elapsed' ? (result.series[0]?.dates || []) : result.keys;
        const keyIndex = days.indexOf(day);
        return keyIndex < 0 ? null : { seriesIndex: 0, keyIndex };
    }
    if (!result.series[params.seriesIndex] || !Number.isInteger(params.dataIndex)) return null;
    return { seriesIndex: params.seriesIndex, keyIndex: params.dataIndex };
}

// ---------------------------------------------------------------------------
// Carte par zones (chart_zones.mjs)
// ---------------------------------------------------------------------------
//
// `ctx.zoneMap` (stats_page_geo.js) : { name, bounds, anchors, nameOf(id),
// levelNoun(n) } quand les contours sont prêts — `name` est la carte
// enregistrée dans ECharts (registerMap), `bounds` le cadrage
// ([[ouest, nord], [est, sud]], null = toute la carte), `anchors` les points
// d'étiquette (Map id → [x, y, largeur, hauteur], coordonnées de la carte) ;
// sinon { loading: true } ou { error: true }.

// Mesures dont les valeurs s'additionnent (total sous chaque vignette) et
// sont entières (classes « 4–7 » plutôt que « 4 – 8 »).
const ZONE_ADDITIVE = ['count', 'cumulative', 'active'];
const ZONE_INTEGER = ['count', 'cumulative', 'active', 'distinct', 'dt_coverage'];

// Classes de la légende : couleur et libellé, du plus faible au plus fort.
export function zoneLegend(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const { breaks, classes, min, max, mode } = result.zones.scale;
    const ramp = tokens.heat.length > 2 ? tokens.heat.slice(1) : tokens.heat;
    const integer = ZONE_INTEGER.includes(spec.measure.op) && result.normalize === 'none';
    const fmt = (v) => labels.formatValue(v, spec.measure, { compact: true, normalize: result.normalize, bare: true });
    const unit = labels.valueUnit(spec.measure, result.normalize);
    const year = (day) => ymdOfDay(day).y;
    const out = Array.from({ length: classes }, (_, c) => {
        const lower = c === 0 ? null : breaks[c - 1];
        const upper = c === classes - 1 ? null : breaks[c];
        const lo = lower ?? min;
        let label;
        if (min === null) label = '';
        else if (mode === 'year') {
            const a = year(lo);
            const b = upper === null ? year(max) : year(upper) - 1;
            label = a === b ? String(a) : `${a}–${b}`;
        } else if (integer) {
            // Borne non entière (échelle linéaire, log) : [3,33 ; 5,67[ = 4–5.
            const a = c === 0 ? min : Math.ceil(lo);
            const b = upper === null ? max : Math.ceil(upper) - 1;
            label = a >= b ? fmt(a) : `${fmt(a)}–${fmt(b)}`;
        } else if (spec.measure.op === 'found_share') {
            // Pourcentages à seuils fixes : extrêmes ouvertes « < 20 »,
            // « ≥ 80 » — comme la légende de la couche de la carte.
            const a = Math.round(lo);
            const b = Math.round(upper ?? max);
            if (c === 0 && upper !== null) label = `< ${b}`;
            else if (upper === null && c > 0) label = `≥ ${a}`;
            else label = a === b ? String(a) : `${a} – ${b}`;
        } else {
            label = `${fmt(lo)} – ${fmt(upper ?? max)}`;
        }
        return { lower, upper, label, color: rampColor(ramp, classes === 1 ? 1 : c / (classes - 1)) };
    });
    if (unit && out.length && out.at(-1).label) out.at(-1).label += ' ' + unit;
    return out;
}

function zoneTooltip(result, spec, ctx, zm) {
    const { labels } = ctx;
    const nameOf = zm?.nameOf || ((id) => id);
    const fmt = valueFormatter(spec, result, ctx);
    const rank = result.series.map((s) => {
        const order = s.values.map((v, i) => [v, i]).filter(([v]) => v !== null).sort((a, b) => b[0] - a[0]);
        const out = new Map();
        order.forEach(([, i], r) => out.set(i, r + 1));
        return { of: order.length, at: out };
    });
    return {
        ...tooltipBase(ctx.tokens),
        trigger: 'item',
        formatter: (params) => {
            const k = result.keys.indexOf(params.name);
            const s = result.series[params.seriesIndex];
            const head = `<div style="font-weight:600;margin-bottom:2px">${escapeHtml(nameOf(params.name))}</div>`;
            if (k < 0 || !s || s.values[k] === null) return head + escapeHtml(labels.t('Aucune donnée'));
            const lines = [`<b>${escapeHtml(fmt(s.values[k]))}</b>`];
            // Part trouvée : les deux comptes derrière le pourcentage.
            const part = s.parts?.[k];
            if (part) {
                lines.push(escapeHtml(labels.t('${n} sur ${of} caches', {
                    n: labels.formatValue(part[0], { op: 'count' }), of: labels.formatValue(part[1], { op: 'count' }),
                })));
            }
            const r = rank[params.seriesIndex];
            if (r.of > 1 && spec.measure.op !== 'first_day') {
                lines.push(escapeHtml(labels.t('rang ${n} sur ${of}', { n: r.at.get(k), of: r.of })));
            }
            const prev = params.seriesIndex > 0 ? result.series[params.seriesIndex - 1].values[k] : undefined;
            if (prev !== undefined && spec.measure.op !== 'first_day') {
                const since = labels.seriesPeriodLabel(result.periods[params.seriesIndex - 1]);
                lines.push(escapeHtml(prev === null
                    ? labels.t('nouvelle depuis ${period}', { period: since })
                    : labels.t('${delta} depuis ${period}', {
                        delta: labels.formatDelta(s.values[k] - prev, spec.measure, result.normalize), period: since,
                    })));
            }
            return head + lines.join('<br>');
        },
    };
}

// Valeurs écrites sur les zones (« Afficher les valeurs ») : au plus tant
// par vignette — au-delà (comtés des États-Unis), seules les plus grandes
// zones gardent la leur.
const MAX_MAP_LABELS = 300;
// Largeur moyenne d'un chiffre, en part de la taille du texte.
const DIGIT_WIDTH = 0.6;

// Texte d'une valeur sur sa zone : comme la légende (sans unité, qu'elle
// donne une fois), l'année seule pour une première trouvaille.
function zoneValueText(value, spec, result, ctx) {
    if (spec.measure.op === 'first_day') return String(ymdOfDay(value).y);
    return ctx.labels.formatValue(value, spec.measure, { compact: true, normalize: result.normalize, bare: true });
}

// Couleur de la classe d'une valeur (mêmes bornes que visualMap).
function legendColorOf(legend, value) {
    const entry = legend.find((c) => (c.lower === null || value >= c.lower) && (c.upper === null || value < c.upper));
    return (entry || legend.at(-1))?.color;
}

// Série d'étiquettes d'une vignette : un point invisible par zone, au point
// intérieur de ses contours. ECharts masque les étiquettes qui se
// chevauchent (hideOverlap) en gardant celles dont le point est le plus
// grand : le point a donc la taille de sa zone, la grande zone l'emporte.
// Avec la taille du graphique (`place` en pixels), une valeur plus large
// que sa zone n'est pas écrite (elle mangerait les voisines).
function zoneValueSeries(result, spec, ctx, zm, legend, i, place) {
    if (!spec.view.labels || !zm.anchors?.size || !zm.bounds) return null;
    const [[west, north], [east, south]] = zm.bounds;
    if (!(east > west && north > south)) return null;
    const s = result.series[i];
    const fontSize = result.series.length > 1 ? 10 : 11;
    const sized = typeof place.width === 'number' && typeof place.height === 'number';
    // Pixels par unité de la carte ; sans taille connue, une échelle
    // arbitraire suffit à classer les zones.
    const sx = sized ? place.width / (east - west) : 400 / Math.max(east - west, north - south);
    const sy = sized ? place.height / (north - south) : sx;
    const points = [];
    result.keys.forEach((name, k) => {
        const value = s.values[k];
        const anchor = zm.anchors.get(name);
        if (value === null || !anchor) return;
        const text = zoneValueText(value, spec, result, ctx);
        const w = anchor[2] * sx;
        const h = anchor[3] * sy;
        if (sized && (text.length * fontSize * DIGIT_WIDTH > w || fontSize > h)) return;
        const color = labelColorOn(legendColorOf(legend, value));
        points.push({
            name,
            value: [anchor[0], anchor[1], value],
            text,
            symbolSize: [Math.max(1, w), Math.max(1, h)],
            label: {
                color,
                textBorderColor: color === '#ffffff' ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.55)',
            },
        });
    });
    if (!points.length) return null;
    points.sort((a, b) => b.symbolSize[0] * b.symbolSize[1] - a.symbolSize[0] * a.symbolSize[1]);
    return {
        type: 'scatter',
        coordinateSystem: 'geo',
        geoIndex: i,
        // Ni infobulle ni clic : ceux de la zone dessous répondent.
        silent: true,
        symbol: 'rect',
        // Point transparent par sa couleur : une opacité 0 s'appliquerait
        // aussi à l'étiquette.
        itemStyle: { color: 'rgba(0,0,0,0)' },
        z: 5,
        animation: false,
        data: points.slice(0, MAX_MAP_LABELS),
        label: {
            show: true,
            position: 'inside',
            fontSize,
            fontWeight: 600,
            textBorderWidth: 2,
            formatter: (p) => p.data.text,
        },
        labelLayout: { hideOverlap: true },
        emphasis: { disabled: true },
    };
}

function mapPlaceholder(ctx, text) {
    return {
        ...common(ctx, false),
        title: { text, left: 'center', top: 'middle', textStyle: { color: ctx.tokens.textMuted, fontSize: 13, fontWeight: 400 } },
        series: [],
    };
}

// Proportions d'une carte telles qu'ECharts la projette : largeur du cadre
// (longitudes × aspectScale) sur sa hauteur (latitudes). null sans cadre.
export function mapAspect(zm) {
    if (!zm?.bounds) return null;
    const [[west, north], [east, south]] = zm.bounds;
    const height = north - south;
    const width = (east - west) * (zm.aspectScale ?? 0.75);
    return width > 0 && height > 0 ? width / height : null;
}

const MAP_CELL_MIN = 170;
export function mapCells(n, width = 0, columns = 0) {
    return gridCells(n, width, MAP_CELL_MIN, columns);
}

// Place des vignettes en pixels : une case par vignette (bandeau de titre
// au-dessus quand il y en a plusieurs, légende en bas), et dans chaque case
// la plus grande carte AUX BONNES PROPORTIONS, centrée. Une boîte en %
// étirait la carte pour la remplir : pays aplati dans une tuile large,
// allongé dans une tuile haute. null quand la taille du graphique n'est
// pas connue.
export function mapCellBoxes(count, { width, height, aspect, titled, columns = 0 }) {
    if (!(width > 0 && height > 0 && aspect > 0)) return null;
    const cells = mapCells(Math.max(1, count), width, columns);
    const legend = Math.min(40, Math.max(24, height * 0.12));
    const title = titled ? 34 : 0;
    const pad = 4;
    return cells.map((cell) => {
        const cellW = width / cell.cols;
        const cellH = (height - legend) / cell.rows;
        const x = cell.col * cellW + pad;
        const y = cell.row * cellH + title + pad / 2;
        const w = Math.max(1, cellW - 2 * pad);
        const h = Math.max(1, cellH - title - pad * 1.5);
        const fitW = Math.min(w, h * aspect);
        const fitH = fitW / aspect;
        return {
            geo: { left: x + (w - fitW) / 2, top: y + (h - fitH) / 2, width: fitW, height: fitH },
            title: { left: cell.col * cellW + cellW / 2, top: cell.row * cellH },
        };
    });
}

// Une vignette par période (ou moment), même échelle pour toutes ; la
// légende des classes en bas.
function mapOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const zm = ctx.zoneMap || ctx.zoneMapOf?.(result, spec);
    if (zm?.error) return mapPlaceholder(ctx, labels.t('Contours des zones indisponibles.'));
    if (zm?.empty) return mapPlaceholder(ctx, labels.t('Aucune donnée'));
    if (!zm?.name) return mapPlaceholder(ctx, labels.t('Chargement de la carte…'));
    const legend = zoneLegend(result, spec, ctx);
    const cells = mapCells(Math.max(1, result.series.length), ctx.width, ctx.columns);
    const many = result.series.length > 1;
    const legendBand = 12;
    const titleBand = many ? 13 : 0;
    const highlight = spec.view.map?.highlight !== false;
    const additive = ZONE_ADDITIVE.includes(spec.measure.op) && result.normalize === 'none';
    const boxes = mapCellBoxes(result.series.length, {
        width: ctx.width, height: ctx.height, aspect: mapAspect(zm), titled: many, columns: ctx.columns,
    });
    const geo = [];
    const titles = [];
    const valueSeries = [];
    const series = result.series.map((s, i) => {
        const cell = cells[i];
        const width = 100 / cell.cols;
        const height = (100 - legendBand) / cell.rows;
        const top = cell.row * height;
        // Repli sans taille connue : boîte en %, la carte s'y étire.
        const place = boxes ? boxes[i].geo : {
            left: `${cell.col * width + 1}%`,
            top: `${top + titleBand}%`,
            width: `${width - 2}%`,
            height: `${height - titleBand - 2}%`,
        };
        // Contour des zones qui ont changé depuis la vignette précédente :
        // une seule couleur (le texte), comme les frontières — un contour
        // noir ou blanc selon la zone rendait la carte disparate.
        const changedRegions = (highlight ? s.changed : []).map((name) => ({
            name, itemStyle: { borderColor: tokens.text, borderWidth: 1.4 },
        }));
        geo.push({
            map: zm.name,
            roam: false,
            ...(zm.aspectScale ? { aspectScale: zm.aspectScale } : {}),
            ...place,
            ...(zm.bounds ? { boundingCoords: zm.bounds } : {}),
            // Frontières : une seule couleur pour toute la carte, celle du
            // fond (blanc en clair, fond de carte en sombre) — un liseré entre
            // les zones, comme entre les cases d'une grille, juste avec
            // toutes les palettes. Le gris du quadrillage (--chart-grid)
            // disparaissait entre zones claires et cernait durement les autres.
            itemStyle: { areaColor: tokens.empty, borderColor: tokens.surface, borderWidth: 0.8 },
            emphasis: { label: { show: false }, itemStyle: { areaColor: tokens.empty, borderColor: tokens.text, borderWidth: 1.2 } },
            select: { disabled: true },
            regions: [
                // Pays voisins d'un cadrage choisi : fond clair, sans survol
                // ni infobulle — les zones du cadre se détachent.
                ...(zm.backdrop || []).map((name) => ({
                    name, silent: true,
                    itemStyle: { areaColor: tokens.surface, borderColor: tokens.grid, borderWidth: 0.5 },
                })),
                ...changedRegions,
            ],
        });
        const values = zoneValueSeries(result, spec, ctx, zm, legend, i, place);
        if (values) valueSeries.push(values);
        if (many) {
            const count = s.values.filter((v) => v !== null).length;
            const total = s.values.reduce((sum, v) => sum + (v || 0), 0);
            const sub = zm.levelNoun ? zm.levelNoun(count) : String(count);
            // « zones : 5 · Trouvailles : 6 »
            const noun = spec.measure.op === 'active' ? labels.measureName(spec.measure, spec.source) : labels.sourceNoun(spec.source);
            // Part trouvée : la part sur tout le jeu à cette date.
            const overall = s.totals?.[1] > 0 ? labels.formatValue((100 * s.totals[0]) / s.totals[1], spec.measure) : null;
            titles.push({
                text: labels.seriesPeriodLabel(result.periods[i]),
                subtext: additive ? `${sub} · ${noun} : ${labels.formatValue(total, spec.measure, { compact: true })}`
                    : overall ? `${sub} · ${overall}` : sub,
                left: boxes ? boxes[i].title.left : `${cell.col * width + width / 2}%`,
                top: boxes ? boxes[i].title.top : `${top}%`,
                textAlign: 'center',
                itemGap: 2,
                textStyle: { fontSize: 12, fontWeight: 600, color: tokens.text },
                subtextStyle: { fontSize: 11, color: tokens.textMuted },
            });
        }
        return {
            type: 'map',
            geoIndex: i,
            name: labels.seriesPeriodLabel(result.periods[i]),
            data: result.keys.map((name, k) => ({ name, value: s.values[k] })).filter((d) => d.value !== null),
        };
    });
    return {
        ...common(ctx, false),
        title: titles,
        tooltip: zoneTooltip(result, spec, ctx, zm),
        geo,
        visualMap: {
            type: 'piecewise',
            seriesIndex: series.map((_, i) => i),
            pieces: legend.map(({ lower, upper, label, color }) => ({
                ...(lower !== null ? { gte: lower } : {}),
                ...(upper !== null ? { lt: upper } : {}),
                label,
                color,
            })),
            orient: 'horizontal',
            left: 'center',
            bottom: 0,
            itemWidth: 14,
            itemHeight: 10,
            itemGap: 8,
            selectedMode: false,
            textStyle: { color: tokens.textMuted, fontSize: 11 },
        },
        // Les valeurs après les zones : l'index d'une vignette reste celui
        // de sa série de zones (infobulle, clic).
        series: [...series, ...valueSeries],
    };
}

// Hauteur d'une carte à plusieurs vignettes : chacune garde une taille
// lisible, la carte du tableau s'allonge.
function mapHeight(result, width, columns = 0) {
    const n = result.series.length;
    if (n <= 1 || !width) return null;
    const { cols, rows } = mapCells(n, width, columns)[0];
    // Colonnes choisies : une vignette peut grandir jusqu'à SIDE_ROW_MAX.
    const cell = Math.round(Math.min(columns > 0 ? SIDE_ROW_MAX : 320, Math.max(170, (width / cols) * 0.8)));
    return rows * cell + 48;
}

// Petits graphiques par ligne choisis (view.columns), 0 = automatique.
const chosenColumns = (spec) => spec?.view?.columns || 0;

export function buildChartOption(result, spec, rawCtx) {
    const chart = spec.view.chart;
    const ctx = { ...rawCtx, columns: chosenColumns(spec) };
    if (chart === 'number') return null;
    if (chart === 'map') return mapOption(result, spec, ctx);
    if (chart === 'donut') return donutOption(result, spec, ctx);
    if (chart === 'heatmap') return heatmapOption(result, spec, ctx);
    if (chart === 'calendar') return calendarOption(result, spec, ctx);
    if (chart === 'radar') return radarOption(result, spec, ctx);
    if (chart === 'challenge') return challengeOption(result, spec, ctx);
    if (chart === 'bump') return bumpOption(result, spec, ctx);
    if (chart === 'lifeline') return lifelineOption(result, spec, ctx);
    if (result.delta) return deltaOption(result, spec, ctx);
    if (spec.compare.layout === 'side' && result.periods.length > 1) return sideOption(result, spec, ctx);
    if (spec.compare.layout === 'ridge' && result.periods.length > 1) return ridgeOption(result, spec, ctx);
    return overlayOption(result, spec, ctx);
}

// Chiffre clé : une valeur par période (ou par source) ; la première porte
// l'écart avec la deuxième (« +18 % par rapport à 2025 », « par rapport aux
// trouvailles reçues »).
export function numberModel(result, spec, ctx) {
    const { labels } = ctx;
    const multiSource = (result.sources?.length || 1) > 1;
    const many = result.periods.length > 1 || multiSource;
    const blocks = result.series.map((s) => ({
        label: many ? seriesName(result, s, spec, labels) : '',
        value: s.values[0] ?? null,
        text: labels.formatValue(s.values[0] ?? null, spec.measure, { normalize: result.normalize }),
        // Jours du record (meilleure journée, série, pause).
        record: labels.recordText(s.records?.[0]),
        delta: null,
    }));
    // Objectif / projection : sur la première valeur.
    const s0 = result.series[0];
    if (s0 && blocks[0] && (spec.goal || spec.view.projection) && ctx.today !== null && ctx.today !== undefined) {
        const outlook = numberOutlook({
            value: s0.values[0] ?? 0, goal: spec.goal?.value ?? null,
            entry: result.periods[s0.periodIndex], today: ctx.today, goalDay: s0.goalDay ?? null,
        });
        blocks[0].outlook = { ...outlook, ...labels.outlookLines(outlook, spec.measure, { projection: spec.view.projection }) };
    }
    if (many && blocks.length >= 2 && blocks[0].value !== null && blocks[1].value !== null) {
        const diff = blocks[0].value - blocks[1].value;
        const ratio = blocks[1].value ? diff / blocks[1].value : null;
        blocks[0].delta = {
            sign: Math.sign(diff),
            text: labels.formatDelta(diff, spec.measure, result.normalize),
            ratio: labels.formatRatio(ratio),
            versus: multiSource && result.series[1].source !== result.series[0].source
                ? labels.comparedToSource(result.series[1].source)
                : labels.comparedTo(result.periods[result.series[1].periodIndex]),
        };
    }
    return blocks;
}

// Mini-barres d'un chiffre clé sur toute la période (contexte « trend » de
// dashboard_model.mjs › numberContext) : une barre par année, hauteur en
// part de la plus forte, l'année en cours repérée (incomplète). `text` :
// le détail lisible (infobulle, lecteur d'écran). null : moins de deux
// années, rien à situer.
export function trendModel(result, spec, ctx) {
    const series = result.series[0];
    if (!series || result.keys.length < 2) return null;
    const values = series.values.map((v) => v ?? 0);
    const max = Math.max(...values);
    if (!(max > 0)) return null;
    // « Toute la période » finit à la dernière donnée, pas aujourd'hui : le
    // moteur ne marque pas l'année en cours, la date du jour le fait.
    const currentYear = Number.isFinite(ctx.today) ? ymdOfDay(ctx.today).y : null;
    const bars = result.keys.map((key, i) => ({
        label: String(key),
        value: values[i],
        text: ctx.labels.formatValue(values[i], spec.measure),
        level: values[i] / max,
        partial: i === series.partial || Number(key) === currentYear,
    }));
    return {
        bars,
        text: ctx.labels.t('Par année : ${list}', {
            list: bars.map((b) => ctx.labels.t('${label} : ${value}', { label: b.label, value: b.text })).join(' · '),
        }),
    };
}

// Bilan d'une comparaison de deux périodes, affiché sous le titre de la
// carte : la question « Suis-je en avance ? » reçoit sa réponse en clair
// (« 2026 à ce jour : 343 · −9 (−2,6 %) par rapport au 15 nov. 2025 »).
// null : pas de bilan — le chiffre clé a déjà son écart, et calendrier,
// grilles et cartes ne dessinent que la première période.
const VERDICT_CHARTS = new Set(['bar', 'line', 'area', 'donut', 'radar']);

export function verdictModel(result, spec, ctx) {
    const { verdict } = result;
    if (!verdict || !VERDICT_CHARTS.has(spec.view.chart)) return null;
    const [a, b] = verdict.values;
    return { sign: Math.sign(a - b), ...ctx.labels.verdictLines(verdict, result.periods, spec.measure) };
}

// ---------------------------------------------------------------------------
// Dégradé (palette « heat », grille, calendrier)
// ---------------------------------------------------------------------------

function hexToRgb(hex) {
    const raw = String(hex || '').replace('#', '');
    const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

// Couleur d'un niveau 0…1 le long d'une rampe (teinte unique, du clair au
// foncé en mode clair, du sombre au clair en mode sombre).
export function rampColor(ramp, level) {
    if (!ramp?.length) return '#888888';
    const x = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0)) * (ramp.length - 1);
    const i = Math.min(ramp.length - 2, Math.floor(x));
    if (ramp.length === 1) return ramp[0];
    const a = hexToRgb(ramp[i]);
    const b = hexToRgb(ramp[i + 1]);
    const f = x - i;
    const mix = a.map((c, k) => Math.round(c + (b[k] - c) * f));
    return '#' + mix.map((c) => c.toString(16).padStart(2, '0')).join('');
}

function visualMapOption(max, spec, result, ctx, extra = {}) {
    const { tokens } = ctx;
    return {
        type: 'continuous',
        min: 0,
        max: max || 1,
        calculable: false,
        orient: 'horizontal',
        itemWidth: 10,
        itemHeight: 120,
        inRange: { color: tokens.heat },
        textStyle: { color: tokens.textMuted, fontSize: 11 },
        formatter: (v) => ctx.labels.formatValue(v, spec.measure, { compact: true, normalize: result.normalize }),
        ...extra,
    };
}

// Valeurs écrites dans les cases d'une grille : blanc cerné de sombre sur
// une case foncée, presque noir sur une case claire (labelColorOn) — le
// blanc seul ne se lisait pas sur le bas du dégradé. La teinte de la case
// est recalculée comme visualMapOption la pose (rampe tokens.heat, linéaire
// de 0 à max) ; le choix passe par du texte enrichi (`{light|…}` /
// `{dark|…}`), sans toucher aux données de la série.
export function heatCellLabel({ show, fontSize, max, tokens, text }) {
    return {
        show,
        fontSize,
        formatter: (p) => {
            const v = p.value?.[2];
            if (v === '-' || !v) return '';
            const shown = text(v);
            const tone = labelColorOn(rampColor(tokens.heat, max ? v / max : 0)) === '#ffffff' ? 'light' : 'dark';
            return `{${tone}|${shown}}`;
        },
        rich: {
            light: { color: '#ffffff', textBorderColor: 'rgba(0,0,0,0.45)', textBorderWidth: 2, fontSize },
            dark: { color: DARK_LABEL, textBorderWidth: 0, fontSize },
        },
    };
}

// ---------------------------------------------------------------------------
// Grille (carte de chaleur)
// ---------------------------------------------------------------------------

const HALF_STEPS = Array.from({ length: 9 }, (_, i) => String(1 + i / 2));

// Grille : difficulté × terrain (regroupement D/T), ou regroupement × 2ᵉ
// dimension. Une seule période : la première.
// Cases d'une période de la grille : D/T (9 × 9, difficulté en colonnes,
// terrain en rangées) ou clés × valeurs de la 2ᵉ dimension.
function heatmapCells(result, spec, ctx, periodIndex) {
    const { labels, attributeName } = ctx;
    const cells = [];
    if (result.dim === 'dt') {
        const values = result.series.find((s) => s.periodIndex === periodIndex)?.values || [];
        const byKey = new Map(result.keys.map((key, i) => [key, values[i]]));
        HALF_STEPS.forEach((d, i) => HALF_STEPS.forEach((tr, j) => {
            cells.push([i, j, byKey.get(`${Number(d)}|${Number(tr)}`) ?? 0]);
        }));
        return {
            xLabels: HALF_STEPS.map((v) => labels.axisLabel('difficulty', v)),
            yLabels: HALF_STEPS.map((v) => labels.axisLabel('terrain', v)),
            cells,
        };
    }
    const rows = result.series.filter((s) => s.periodIndex === periodIndex);
    rows.forEach((s, j) => s.values.forEach((v, i) => cells.push([i, j, v ?? 0])));
    return {
        xLabels: axisLabels(result, ctx),
        yLabels: rows.map((s) => (s.split === null
            ? labels.measureName(spec.measure, spec.source)
            : labels.axisLabel(spec.splitBy, s.split, { attributeName }))),
        cells,
    };
}

// Grilles côte à côte : une par période, une seule échelle de couleurs
// (une case plus foncée = plus de trouvailles, d'une année à l'autre) ;
// étiquettes écrites une fois (sharedAxisBoxes), comme les petits
// graphiques.
const HEAT_LEGEND = 40;
function heatmapSideOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const format = valueFormatter(spec, result, ctx);
    const n = result.periods.length;
    const per = result.periods.map((_, p) => heatmapCells(result, spec, ctx, p));
    const { xLabels, yLabels } = per[0];
    let max = 0;
    for (const { cells } of per) for (const c of cells) if (c[2] > max) max = c[2];
    const dt = result.dim === 'dt';
    const shared = sharedAxisBoxes(n, ctx, { gutter: keyGutter(yLabels), bottomPx: HEAT_LEGEND });
    const boxes = shared || sideBoxes(n, ctx, { bottomPx: HEAT_LEGEND, bottomPct: 12 });
    const names = result.periods.map((entry) => labels.seriesPeriodLabel(entry));
    const axis = (data, i, extra) => ({
        type: 'category', gridIndex: i, data, ...axisStyle(tokens), splitArea: { show: false }, ...extra,
    });
    const grids = [];
    const titles = [];
    const xAxis = [];
    const yAxis = [];
    const series = [];
    for (const [i, box] of boxes.entries()) {
        grids.push(shared ? box.grid : { ...box.grid, containLabel: true });
        titles.push({ text: names[i], ...box.title, textAlign: 'center', textStyle: { fontSize: 12, fontWeight: 600, color: tokens.textMuted } });
        xAxis.push(axis(xLabels, i, { axisLabel: { ...axisStyle(tokens).axisLabel, show: shared ? box.bottom : true } }));
        yAxis.push(axis(yLabels, i, {
            inverse: dt,
            axisLabel: {
                ...axisStyle(tokens).axisLabel,
                show: shared ? box.firstColumn : true,
                ...(shared ? { width: keyGutter(yLabels) - 10, overflow: 'truncate' } : {}),
            },
        }));
        // Valeurs dans les cases quand elles ont la place.
        const cellPx = shared ? Math.min(box.grid.width / xLabels.length, box.grid.height / yLabels.length) : 0;
        series.push({
            type: 'heatmap',
            name: names[i],
            xAxisIndex: i,
            yAxisIndex: i,
            data: per[i].cells.map(([x, y, v]) => [x, y, v ? v : '-']),
            itemStyle: { borderColor: tokens.surface, borderWidth: 1, borderRadius: 2 },
            label: heatCellLabel({
                show: spec.view.labels && cellPx >= 18,
                fontSize: 9,
                max,
                tokens,
                text: (v) => labels.formatValue(v, spec.measure, { compact: true, normalize: result.normalize }),
            }),
            emphasis: { itemStyle: { borderColor: tokens.text, borderWidth: 1 } },
        });
    }
    // D/T : les noms d'axes ne sont plus écrits sur chaque grille — une
    // ligne les rappelle, à côté de l'échelle.
    if (dt) {
        titles.push({
            text: `${labels.dimension('difficulty')} → · ${labels.dimension('terrain')} ↓`,
            left: 0, bottom: 2,
            textStyle: { fontSize: 11, fontWeight: 400, color: tokens.textMuted },
        });
    }
    return {
        ...common(ctx, false),
        title: titles,
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'item',
            formatter: (p) => {
                const [x, y, v] = p.value;
                const cell = dt ? labels.axisLabel('dt', `${Number(HALF_STEPS[x])}|${Number(HALF_STEPS[y])}`) : `${xLabels[x]} · ${yLabels[y]}`;
                return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(names[p.seriesIndex])} · ${escapeHtml(cell)}</div>`
                    + `<b>${escapeHtml(format(v === '-' ? 0 : v))}</b>`;
            },
        },
        grid: grids,
        xAxis,
        yAxis,
        visualMap: visualMapOption(max, spec, result, ctx, { left: 'center', bottom: 0, seriesIndex: series.map((_, i) => i) }),
        series,
    };
}

function heatmapOption(result, spec, ctx) {
    if (spec.compare?.layout === 'side' && result.periods.length > 1) return heatmapSideOption(result, spec, ctx);
    const { tokens, labels } = ctx;
    const format = valueFormatter(spec, result, ctx);
    const { xLabels, yLabels, cells } = heatmapCells(result, spec, ctx, 0);
    const max = Math.max(0, ...cells.map((c) => c[2]));
    const xName = result.dim === 'dt' ? labels.dimension('difficulty') : '';
    const yName = result.dim === 'dt' ? labels.dimension('terrain') : '';
    return {
        ...common(ctx, false),
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'item',
            formatter: (p) => {
                const [x, y, v] = p.value;
                const head = result.dim === 'dt'
                    ? labels.axisLabel('dt', `${Number(HALF_STEPS[x])}|${Number(HALF_STEPS[y])}`)
                    : `${xLabels[x]} · ${yLabels[y]}`;
                return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(head)}</div><b>${escapeHtml(format(v === '-' ? 0 : v))}</b>`;
            },
        },
        // Les titres d'axe sortent du rectangle « containLabel » : place
        // réservée à gauche et en bas.
        grid: { left: yName ? 30 : 8, right: 16, top: 12, bottom: xName ? 62 : 44, containLabel: true },
        xAxis: {
            type: 'category', data: xLabels, name: xName, nameLocation: 'middle', nameGap: 24,
            nameTextStyle: { color: tokens.textMuted }, ...axisStyle(tokens), splitArea: { show: false },
        },
        // Grille D/T : terrain 1 en haut, 5 en bas, comme les matrices du
        // géocaching (et la grille de défi D/T).
        yAxis: {
            type: 'category', data: yLabels, name: yName, nameLocation: 'middle', nameGap: 28, nameRotate: 90,
            inverse: result.dim === 'dt',
            nameTextStyle: { color: tokens.textMuted }, ...axisStyle(tokens), splitArea: { show: false },
        },
        visualMap: visualMapOption(max, spec, result, ctx, { left: 'center', bottom: 0 }),
        series: [{
            type: 'heatmap',
            // Les cases vides restent au fond : seule une valeur colore.
            data: cells.map(([x, y, v]) => [x, y, v ? v : '-']),
            itemStyle: { borderColor: tokens.surface, borderWidth: 2, borderRadius: 3 },
            label: heatCellLabel({
                show: spec.view.labels && cells.length <= 150,
                fontSize: 10,
                max,
                tokens,
                text: (v) => labels.formatValue(v, spec.measure, { compact: true, normalize: result.normalize }),
            }),
            emphasis: { itemStyle: { borderColor: tokens.text, borderWidth: 1 } },
        }],
    };
}

// ---------------------------------------------------------------------------
// Calendrier (regroupement par jour)
// ---------------------------------------------------------------------------

// Au plus trois années dessinées, les plus récentes de la première période.
export const CALENDAR_MAX_YEARS = 3;
// Cases carrées : 53 semaines dans la largeur disponible, entre 8 et 18 px.
const CALENDAR_CELL = 13;
const CALENDAR_LEFT = 72;
export function calendarCell(width) {
    if (!width) return CALENDAR_CELL;
    return Math.max(8, Math.min(18, Math.floor((width - CALENDAR_LEFT - 8) / 53)));
}
const calendarBlock = (cell) => cell * 7 + 38;

function utcYear(day) {
    return new Date(day * 86400000).getUTCFullYear();
}

function isoDate(day) {
    return new Date(day * 86400000).toISOString().slice(0, 10);
}

// Années du calendrier : { years, truncated }.
export function calendarYears(result) {
    const entry = result.periods[0];
    if (!entry) return { years: [], truncated: false };
    const first = utcYear(entry.from);
    const last = utcYear(entry.fullTo ?? entry.to);
    const all = [];
    for (let y = last; y >= first; y--) all.push(y);
    return { years: all.slice(0, CALENDAR_MAX_YEARS), truncated: all.length > CALENDAR_MAX_YEARS };
}

// Hauteur du graphique en pixels quand elle dépend des données (calendrier :
// un bandeau par année) ; null = hauteur par défaut de la carte.
// Le graphique est-il placé en pixels selon la taille de son hôte (vignettes
// d'une carte, petits graphiques côte à côte, anneaux) ? Alors un
// redimensionnement impose un nouveau dessin, pas un simple resize().
export function laidOutInPixels(result, spec) {
    const chart = spec.view.chart;
    if (chart === 'map') return true;
    if (chart === 'donut') return result.series.length > 1;
    return ['bar', 'line', 'area', 'heatmap'].includes(chart) && spec.compare?.layout === 'side' && result.periods.length > 1
        && !result.delta;
}

export function chartHeight(result, spec, width = 0) {
    if (spec.view.chart === 'challenge') return challengeHeight(result, width);
    const columns = chosenColumns(spec);
    if (spec.view.chart === 'map') return mapHeight(result, width, columns);
    // Petits graphiques nombreux (« chaque année ») ou colonnes choisies :
    // la grille s'allonge.
    if (spec.view.chart === 'donut') {
        return result.series.length > 1 ? gridHeight(result.series.length, width, 34, columns, DONUT_ASPECT) : null;
    }
    if (['bar', 'line', 'area'].includes(spec.view.chart) && spec.compare?.layout === 'side' && result.periods.length > 1) {
        return gridHeight(result.periods.length, width, spec.splitBy ? 30 : 0, columns);
    }
    if (spec.compare?.layout === 'ridge' && result.periods.length > 1) return ridgeHeight(result.series.length);
    // Grilles côte à côte : une rangée de SIDE_ROW_HEIGHT par ligne de
    // grilles, même à moins de neuf (sinon deux rangées de grilles D/T
    // tenaient dans la hauteur d'une carte), plus l'échelle de couleurs.
    if (spec.view.chart === 'heatmap' && spec.compare?.layout === 'side' && result.periods.length > 1) {
        const { cols, rows } = gridCells(result.periods.length, width, SIDE_CELL_MIN, columns)[0];
        const row = columns > 0 && width ? chosenRowHeight(width / cols, DONUT_ASPECT) : SIDE_ROW_HEIGHT;
        return rows * (row + 30) + HEAT_LEGEND;
    }
    if (spec.view.chart !== 'calendar') return null;
    const { years } = calendarYears(result);
    return 40 + Math.max(1, years.length) * calendarBlock(calendarCell(width));
}

function calendarOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const series0 = result.series[0];
    const days = result.align === 'elapsed' ? (series0?.dates || []) : result.keys;
    const { years } = calendarYears(result);
    const points = [];
    days.forEach((day, i) => {
        const v = series0?.values[i];
        if (day === null || day === undefined || !v) return;
        points.push({ year: utcYear(day), value: [isoDate(day), v] });
    });
    const max = Math.max(0, ...points.map((p) => p.value[1]));
    const format = valueFormatter(spec, result, ctx);
    const dateFmt = new Intl.DateTimeFormat(labels.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const cell = calendarCell(ctx.width);
    const block = calendarBlock(cell);
    // ECharts range les noms de jours du dimanche au samedi, quel que soit
    // le premier jour affiché.
    // Petites cases : un jour sur deux nommé (lun., mer., ven.), comme
    // GitHub — sinon les noms débordent des rangées.
    const weekdays = labels.weekdayNames().map((name, i) => (cell < 13 && (i % 2 || i === 6) ? '' : name));
    const dayNames = [weekdays[6], ...weekdays.slice(0, 6)];
    return {
        ...common(ctx, false),
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'item',
            formatter: (p) => `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(dateFmt.format(new Date(p.value[0] + 'T00:00:00Z')))}</div><b>${escapeHtml(format(p.value[1]))}</b>`,
        },
        visualMap: visualMapOption(max, spec, result, ctx, { right: 0, top: 0, itemHeight: 90 }),
        calendar: years.map((year, i) => ({
            range: String(year),
            top: 40 + i * block + 18,
            left: CALENDAR_LEFT,
            cellSize: [cell, cell],
            splitLine: { show: false },
            itemStyle: { color: tokens.empty, borderColor: tokens.surface, borderWidth: 2 },
            yearLabel: { show: true, position: 'left', margin: 44, color: tokens.textMuted, fontSize: 12 },
            dayLabel: { firstDay: 1, nameMap: dayNames, color: tokens.textMuted, fontSize: 10, margin: 6 },
            monthLabel: { nameMap: labels.monthNames(), color: tokens.textMuted, fontSize: 10 },
        })),
        series: years.map((year, i) => ({
            type: 'heatmap',
            coordinateSystem: 'calendar',
            calendarIndex: i,
            data: points.filter((p) => p.year === year).map((p) => p.value),
            itemStyle: { borderColor: tokens.surface, borderWidth: 2 },
        })),
    };
}

// ---------------------------------------------------------------------------
// Grille de défi (D/T 81, Calendrier 366, Jasmer, mois de trouvaille)
// ---------------------------------------------------------------------------

// Taille d'une case selon la grille (au plus).
const CHALLENGE_MAX_CELL = { dt: 36, calendar: 24, jasmer: 26, finds_ym: 36 };
const CHALLENGE_MIN_CELL = 6;

// Années × mois plus hautes que larges (Jasmer : 27 années) : couchées, une
// colonne par année, une ligne par mois — la grille tient dans la largeur
// d'une carte au lieu de s'étirer en hauteur.
function challengeTransposed(grid) {
    return (grid.metric === 'jasmer' || grid.metric === 'finds_ym') && grid.rows > grid.cols;
}

// Mise en page : cases carrées, grille centrée sous les deux lignes du
// bilan.
function challengeLayout(result, width) {
    const grid = result.grid;
    const transposed = challengeTransposed(grid);
    const cols = transposed ? grid.rows : grid.cols;
    const rows = transposed ? grid.cols : grid.rows;
    const dt = grid.metric === 'dt';
    const left = dt ? 52 : 46;
    const right = 8;
    const top = 56;
    const bottom = dt ? 44 : 26;
    const avail = Math.max(0, (width || 480) - left - right);
    const cell = Math.max(CHALLENGE_MIN_CELL, Math.min(CHALLENGE_MAX_CELL[grid.metric] || 24, Math.floor(avail / cols)));
    const offset = Math.max(0, Math.floor((avail - cell * cols) / 2));
    return { transposed, cell, rows, cols, left: left + offset, top, width: cell * cols, height: cell * rows, bottom };
}

function challengeHeight(result, width) {
    if (!result.grid) return null;
    const layout = challengeLayout(result, width);
    return layout.top + layout.height + layout.bottom;
}

// Bilan affiché au-dessus de la grille (première série).
export function challengeText(result, ctx) {
    if (!result.grid) return null;
    const summary = challengeSummary(result.series[0]?.values || []);
    return { summary, ...ctx.labels.challengeLines(result.grid.metric, summary, result.keys) };
}

function challengeOption(result, spec, ctx) {
    const { tokens, labels } = ctx;
    const grid = result.grid;
    if (!grid) return null;
    const metric = grid.metric;
    const values = result.series[0]?.values || [];
    const text = challengeText(result, ctx);
    const layout = challengeLayout(result, ctx.width);
    const format = valueFormatter(spec, result, ctx);
    // `ctx.lockedMax` : échelle figée par la vidéo (résultat partiel) —
    // sinon les cases déjà révélées pâlissent à mesure que le maximum
    // grandit. Les autres grilles passent par visualMap (lockOption).
    const max = ctx.lockedMax ?? Math.max(0, ...values.map((v) => v || 0));

    // Mois en toutes lettres abrégées si la case le permet, sinon l'initiale.
    const monthFmt = new Intl.DateTimeFormat(labels.locale, { month: layout.cell >= 30 ? 'short' : 'narrow', timeZone: 'UTC' });
    const month = (m) => monthFmt.format(Date.UTC(2024, m - 1, 1));
    const half = (v) => labels.axisLabel('difficulty', String(v));
    let rowLabels;
    let colLabels;
    if (metric === 'dt') {
        rowLabels = grid.rowKeys.map(half);
        colLabels = grid.colKeys.map(half);
    } else if (metric === 'calendar') {
        rowLabels = labels.monthNames();
        colLabels = grid.colKeys.map(String);
    } else {
        rowLabels = grid.rowKeys.map(String);
        colLabels = grid.colKeys.map(month);
    }
    const xLabels = layout.transposed ? rowLabels : colLabels;
    const yLabels = layout.transposed ? colLabels : rowLabels;
    // Jours du calendrier : 1, 5, 10… ; années en colonnes : ECharts écarte
    // celles qui se chevauchent.
    let xInterval = 0;
    if (metric === 'calendar') xInterval = (i) => i === 0 || (i + 1) % 5 === 0;
    else if (layout.transposed) xInterval = 'auto';
    const yInterval = !layout.transposed && layout.cell < 14 && metric !== 'calendar' ? 1 : 0;

    const data = grid.cells.map((cell, i) => {
        const n = values[i] || 0;
        const level = max ? 0.25 + 0.75 * (n / max) : 0;
        const style = { color: n ? rampColor(tokens.heat, level) : tokens.empty };
        const [x, y] = layout.transposed ? [cell.r, cell.c] : [cell.c, cell.r];
        const item = { value: [x, y, n], keyIndex: i, itemStyle: style };
        if (n && labelColorOn(style.color) !== '#ffffff') {
            item.label = { color: labelColorOn(style.color), textBorderWidth: 0 };
        }
        return item;
    });
    const xName = metric === 'dt' ? labels.dimension('terrain') : '';
    const yName = metric === 'dt' ? labels.dimension('difficulty') : '';
    const axis = (data, name, interval, extra = {}) => ({
        type: 'category', data, name, nameLocation: 'middle',
        nameTextStyle: { color: tokens.textMuted }, ...axisStyle(tokens), splitArea: { show: false },
        axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: tokens.textMuted, fontSize: 11, interval },
        ...extra,
    });
    return {
        ...common(ctx, false),
        title: {
            text: text.coverage + '   ·   ' + text.tours,
            subtext: text.missing,
            left: 0,
            top: 4,
            itemGap: 6,
            textStyle: { color: tokens.text, fontSize: 13, fontWeight: 600 },
            subtextStyle: { color: tokens.textMuted, fontSize: 12, width: Math.max(120, (ctx.width || 480) - 8), overflow: 'truncate' },
        },
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'item',
            formatter: (p) => {
                const i = p.data?.keyIndex;
                const head = labels.challengeCellLabel(metric, result.keys[i]);
                return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(head)}</div><b>${escapeHtml(format(p.value[2]))}</b>`;
            },
        },
        grid: { left: layout.left, top: layout.top, width: layout.width, height: layout.height, containLabel: false },
        xAxis: axis(xLabels, xName, xInterval, { nameGap: 26 }),
        yAxis: axis(yLabels, yName, yInterval, { inverse: true, nameGap: 34, nameRotate: 90 }),
        series: [{
            type: 'heatmap',
            data,
            itemStyle: { borderColor: tokens.surface, borderWidth: layout.cell >= 12 ? 2 : 1, borderRadius: layout.cell >= 16 ? 3 : 1 },
            label: {
                show: spec.view.labels && layout.cell >= 20,
                color: '#ffffff',
                textBorderColor: 'rgba(0,0,0,0.45)',
                textBorderWidth: 2,
                fontSize: 10,
                formatter: (p) => (p.value[2] ? labels.formatValue(p.value[2], spec.measure, { compact: true }) : ''),
            },
            emphasis: { itemStyle: { borderColor: tokens.text, borderWidth: 1 } },
        }],
    };
}

// ---------------------------------------------------------------------------
// Radar
// ---------------------------------------------------------------------------

function radarOption(result, spec, ctx) {
    const { tokens } = ctx;
    const identities = seriesIdentity(result, spec, ctx);
    const names = axisLabels(result, ctx);
    const top = sharedMax(result, false) || 1;
    const format = valueFormatter(spec, result, ctx);
    return {
        ...common(ctx, identities.length > 1),
        tooltip: {
            ...tooltipBase(tokens),
            trigger: 'item',
            formatter: (p) => {
                const rows = names.map((name, i) => `<div>${escapeHtml(name)} : <b>${escapeHtml(format(p.value[i]))}</b></div>`);
                return `<div style="font-weight:600;margin-bottom:4px">${marker(p.color)}${escapeHtml(p.name)}</div>${rows.join('')}`;
            },
        },
        radar: {
            indicator: names.map((name) => ({ name, max: top })),
            radius: '66%',
            center: ['50%', identities.length > 1 ? '56%' : '52%'],
            axisName: { color: tokens.textMuted, fontSize: 11 },
            splitLine: { lineStyle: { color: tokens.grid } },
            splitArea: { show: false },
            axisLine: { lineStyle: { color: tokens.grid } },
        },
        series: [{
            type: 'radar',
            symbolSize: 6,
            data: result.series.map((s, i) => ({
                name: identities[i].name,
                value: s.values.map((v) => v ?? 0),
                itemStyle: { color: identities[i].color },
                lineStyle: { width: lookOf(tokens).lineWidth, color: identities[i].color },
                areaStyle: { opacity: lookOf(tokens).areaOpacity, color: identities[i].color },
            })),
        }],
    };
}

// ---------------------------------------------------------------------------
// Vignette de la galerie
// ---------------------------------------------------------------------------

const noLabel = (part) => ({ ...(part || {}), show: false });

function thumbnailAxis(axis) {
    if (!axis) return axis;
    if (Array.isArray(axis)) return axis.map(thumbnailAxis);
    return {
        ...axis,
        name: '',
        axisLabel: noLabel(axis.axisLabel),
        axisTick: noLabel(axis.axisTick),
        splitLine: noLabel(axis.splitLine),
    };
}

function thumbnailGrid(grid) {
    if (Array.isArray(grid)) return grid.map((g) => ({ ...g, containLabel: false }));
    return { left: 2, right: 2, top: 4, bottom: 2, containLabel: false };
}

function thumbnailSeries(series, single) {
    const { markLine, markPoint, markArea, endLabel, ...rest } = series;
    const out = {
        ...rest,
        silent: true,
        label: noLabel(series.label),
        labelLine: noLabel(series.labelLine),
        emphasis: { disabled: true },
    };
    if (series.type === 'line') {
        out.symbol = 'none';
        out.lineStyle = { ...(series.lineStyle || {}), width: Math.min(series.lineStyle?.width ?? 2, 1.5) };
    }
    // Anneau seul : sans légende à côté, il occupe la vignette.
    if (series.type === 'pie' && single) {
        out.radius = ['45%', '90%'];
        out.center = ['50%', '50%'];
    }
    return out;
}

// Option d'un graphique réduite à sa forme : ni texte, ni légende, ni
// interaction, ni animation. Sert aux aperçus de la galerie (quelques
// dizaines de pixels de haut, données réelles de l'utilisateur).
export function thumbnailOption(option) {
    if (!option) return null;
    const { dataZoom, title, toolbox, ...rest } = option;
    const out = {
        ...rest,
        animation: false,
        aria: { enabled: false },
        tooltip: { show: false },
        legend: { show: false },
    };
    if (option.grid) out.grid = thumbnailGrid(option.grid);
    if (option.xAxis) out.xAxis = thumbnailAxis(option.xAxis);
    if (option.yAxis) out.yAxis = thumbnailAxis(option.yAxis);
    if (option.visualMap) {
        out.visualMap = Array.isArray(option.visualMap)
            ? option.visualMap.map((v) => ({ ...v, show: false }))
            : { ...option.visualMap, show: false };
    }
    if (option.radar) {
        out.radar = { ...option.radar, radius: '85%', center: ['50%', '50%'], axisName: { show: false } };
    }
    if (option.calendar) {
        out.calendar = (Array.isArray(option.calendar) ? option.calendar : [option.calendar])
            .map((c) => ({ ...c, dayLabel: noLabel(c.dayLabel), monthLabel: noLabel(c.monthLabel), yearLabel: noLabel(c.yearLabel) }));
    }
    const series = Array.isArray(option.series) ? option.series : option.series ? [option.series] : [];
    out.series = series.map((s) => thumbnailSeries(s, series.length === 1));
    return out;
}
