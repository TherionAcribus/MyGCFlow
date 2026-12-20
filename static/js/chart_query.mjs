// Moteur de la page Statistiques : description d'un graphique + table
// d'événements → jeu de séries. Module pur (ni DOM ni ECharts), testé par
// tests/js/chart_query.test.mjs.
//
//   runChartQuery(spec, table, { periods, filters, today, labelOf })
//     spec     description normalisée (chart_spec.mjs)
//     table    table d'événements (chart_sources.mjs)
//     periods  périodes effectives (héritage du tableau de bord résolu) ;
//              non passées → celles du graphique ; null → toutes les données
//     filters  filtres effectifs (même règle ; null → aucun)
//     today    numéro du jour courant (chart_periods.mjs › todayDay)
//     labelOf  (dim, key) → libellé, pour le tri « par libellé »
//
// Résultat :
//   { dim, kind, align, elapsedUnit, keys,
//     series: [{ id, periodIndex, split, values, partial, dates }],
//     periods, truncated, toDate, highlight, delta, verdict, normalize,
//     meta: { rows, undated, noAttribute } }
// `verdict` : bilan de deux périodes comparées (comparisonVerdict), null
// sinon.
// `values[i]` correspond à `keys[i]` ; null = pas de valeur (moyenne sans
// donnée, jour futur, hors de la période ou de sa coupe « à date »).
// `partial` : case encore incomplète (période en cours ou coupée), -1 sinon.
//
// Comparer plusieurs périodes (spec.compare) :
//   align     calendar  même axe (catégories, mois de l'année…) ;
//             absolute  vraies dates sur un axe de temps ;
//             elapsed   rang depuis le début de chaque période (jour 1, 2…) ;
//   toDate    les autres périodes coupées au même point que celle en cours ;
//   normalize pourcentage du total de chaque série, ou par jour ;
//   layout    delta : `delta.values` = première − seconde, `delta.ratios`
//             en proportion de la seconde. Côte à côte : affaire du rendu.

import { CONTAINER_ORDER, OTHERS_KEY, UNKNOWN_KEY, dayNumber, ymdOfDay } from './stats_model.mjs';
import {
    FIRST_FIND_KEYS, FIXED_CATEGORIES, othersHidden, MAX_SERIES, NEWCOMER_KEYS, SIDE_MAX_FRAMES, STATUS_KEYS, STILL_ACTIVE_KEY, chartSources, dimensionKind, milestonesApply, periodsHighlighted, periodsSideBySide, periodsUncapped,
} from './chart_spec.mjs';
import { daysInMonth, expandPeriods, toDateCut } from './chart_periods.mjs';
import { DICT_FIELDS, LOYALTY_LIMITS, SOURCE_KIND_VALUES, weekStart } from './chart_sources.mjs';
import { challengeGrid } from './chart_challenge.mjs';

export { OTHERS_KEY, UNKNOWN_KEY };

// Catégories plafonnées par `view.top` (les autres ont un domaine fixe).
const TOP_DIMENSIONS = new Set(['cache_type', 'container', 'country', 'state', 'owner', 'attribute', 'dt', 'cache', 'finder', 'county', 'log_kind']);
const DT_VALUES = Array.from({ length: 9 }, (_, i) => String(1 + i / 2));
// Jeux Évolution : durée de vie (tranches de `age`, 0 → 9, puis « encore
// active ») et statut au dernier export.
const LIFETIME_KEYS = [...Array.from({ length: 10 }, (_, i) => i), STILL_ACTIVE_KEY];
// Relevés de l'export Évolution : tranches d'altitude (m) et de points
// favoris — l'indice est le nombre de bornes atteintes.
export const ELEVATION_LIMITS = Object.freeze([100, 250, 500, 1000, 1500, 2000, 2500]);
export const FAVORITES_LIMITS = Object.freeze([1, 5, 10, 25, 50, 100]);
// Pourcentage de favoris (PF%) : tranches de qualité d'une cache.
export const FAV_PERCENT_LIMITS = Object.freeze([10, 25, 50, 75, 90]);
const bandOf = (limits, value) => {
    let i = 0;
    while (i < limits.length && value >= limits[i]) i++;
    return i;
};
const YES_NO = ['yes', 'no'];
// Domaine fixe d'une catégorie (FIXED_CATEGORIES), dans son ordre.
const FIXED_KEYS = {
    premium: YES_NO,
    challenge: YES_NO,
    elevation: Array.from({ length: ELEVATION_LIMITS.length + 1 }, (_, i) => i),
    favorites: Array.from({ length: FAVORITES_LIMITS.length + 1 }, (_, i) => i),
    fav_percent: Array.from({ length: FAV_PERCENT_LIMITS.length + 1 }, (_, i) => i),
    difficulty: DT_VALUES,
    terrain: DT_VALUES,
    age: Array.from({ length: 10 }, (_, i) => i),
    lifetime: LIFETIME_KEYS,
    status: STATUS_KEYS,
    newcomer: NEWCOMER_KEYS,
    first_find: FIRST_FIND_KEYS,
    loyalty: Array.from({ length: LOYALTY_LIMITS.length + 1 }, (_, i) => i),
};
// Durées exprimées en années (durée de vie, âge du parc) : lisibles sur un
// axe comme dans une infobulle.
const DAYS_PER_YEAR = 365.25;
// Garde-fou : un axe « jour » sur 25 ans compte ~9 000 cases.
export const MAX_AXIS_KEYS = 20000;

// ---------------------------------------------------------------------------
// Clés
// ---------------------------------------------------------------------------

const quarterOf = (m) => Math.floor((m - 1) / 3) + 1;

// Clé(s) d'une ligne pour une dimension : nombre (temps, cycliques, âge,
// année de publication), chaîne (catégories), tableau (attributs, multi-
// valués), UNKNOWN_KEY si la valeur manque.
export function keyAccessor(dim, table) {
    const dict = (field) => {
        const values = table.dicts[field] || [];
        const column = table[field];
        return (r) => (column[r] >= 0 ? values[column[r]] : UNKNOWN_KEY);
    };
    const halfStep = (column) => (r) => (Number.isNaN(column[r]) ? UNKNOWN_KEY : String(column[r]));
    switch (dim) {
        case 'none': return () => 'total';
        case 'year': return (r) => table.y[r];
        case 'quarter': return (r) => table.y[r] * 10 + quarterOf(table.m[r]);
        case 'month': return (r) => table.y[r] * 100 + table.m[r];
        case 'week': return (r) => weekStart(table.day[r]);
        case 'day': return (r) => table.day[r];
        case 'month_of_year': return (r) => table.m[r];
        case 'week_of_year': return (r) => table.week[r];
        case 'day_of_year': return (r) => table.doy[r];
        case 'weekday': return (r) => table.weekday[r];
        case 'difficulty': return halfStep(table.difficulty);
        case 'terrain': return halfStep(table.terrain);
        case 'dt': return (r) => (Number.isNaN(table.difficulty[r]) || Number.isNaN(table.terrain[r])
            ? UNKNOWN_KEY : `${table.difficulty[r]}|${table.terrain[r]}`);
        case 'age': return (r) => (table.age[r] < 0 ? UNKNOWN_KEY : table.age[r]);
        // Durée de vie (chart_sources.mjs › evolutionTable : `age` = tranche
        // de la pose à l'archivage) ; sans fin connue = encore active.
        case 'lifetime': return (r) => {
            if (table.age[r] >= 0) return table.age[r];
            return Number.isNaN(table.endDay[r]) ? STILL_ACTIVE_KEY : UNKNOWN_KEY;
        };
        case 'status': return (r) => (Number.isNaN(table.endDay[r]) ? 'active' : 'archived');
        // Fidélité du visiteur (chart_sources.mjs › loyaltyBand).
        case 'loyalty': return (r) => (table.loyalty && table.loyalty[r] >= 0 ? table.loyalty[r] : UNKNOWN_KEY);
        case 'premium':
        case 'challenge': {
            const column = table[dim];
            return (r) => (column?.[r] === 1 ? 'yes' : column?.[r] === 0 ? 'no' : UNKNOWN_KEY);
        }
        case 'elevation':
        case 'favorites':
        case 'fav_percent': {
            const column = table[dim];
            const limits = dim === 'elevation' ? ELEVATION_LIMITS : dim === 'favorites' ? FAVORITES_LIMITS : FAV_PERCENT_LIMITS;
            return (r) => (column && column[r] === column[r] ? bandOf(limits, column[r]) : UNKNOWN_KEY);
        }
        case 'published_year': return (r) => (table.publishedYear[r] ? table.publishedYear[r] : UNKNOWN_KEY);
        // Année × 100 + mois ; avant mai 2000 : date corrompue (JASMER_START).
        case 'published_month': return (r) => {
            const day = table.published[r];
            if (Number.isNaN(day)) return UNKNOWN_KEY;
            const { y, m } = ymdOfDay(day);
            const key = y * 100 + m;
            return key < 200005 ? UNKNOWN_KEY : key;
        };
        case 'attribute': {
            const attrs = table.dicts.attribute || [];
            return (r) => table.attributes[r].map((i) => attrs[i]?.key).filter((k) => k !== undefined);
        }
        default:
            if (DICT_FIELDS.includes(dim)) return dict(dim);
            return () => UNKNOWN_KEY;
    }
}

// Valeur d'une ligne pour une mesure « distinct » (null = ne compte pas).
function distinctAccessor(field, table) {
    switch (field) {
        case 'caches': return (r) => table.code[r] ?? `#${r}`;
        case 'days': return (r) => table.day[r];
        default: {
            const column = table[field];
            return column ? (r) => (column[r] >= 0 ? column[r] : null) : () => null;
        }
    }
}

// Valeur d'une ligne pour une moyenne (NaN = ignorée). Taux : indicateur
// 0 / 100 par ligne, dont la moyenne est un pourcentage — part des
// trouvailles avec un favori (`fav_rate`), part des DNF parmi trouvailles et
// DNF (`dnf_rate` ; les autres types de logs sont ignorés).
function meanAccessor(field, table) {
    if (field === 'age') return (r) => table.ageDays[r];
    if (field === 'lifetime') return (r) => table.ageDays[r] / DAYS_PER_YEAR;
    if (field === 'fav_rate') {
        const fav = table.fav;
        return fav ? (r) => (fav[r] === 1 ? 100 : fav[r] === 0 ? 0 : NaN) : () => NaN;
    }
    // Délai avant le premier trouveur : l'âge de la cache à sa première
    // trouvaille (une ligne par cache).
    if (field === 'ftf_delay') {
        const dict = table.dicts.first_find || [];
        const column = table.first_find;
        const ftf = dict.indexOf('ftf');
        if (!column || ftf < 0) return () => NaN;
        return (r) => (column[r] === ftf ? table.ageDays[r] : NaN);
    }
    if (field === 'dnf_rate') {
        const dict = table.dicts.log_kind || [];
        const column = table.log_kind;
        const find = dict.indexOf('find');
        const dnf = dict.indexOf('dnf');
        if (!column) return () => NaN;
        return (r) => (column[r] === dnf && dnf >= 0 ? 100 : column[r] === find && find >= 0 ? 0 : NaN);
    }
    const column = table[field];
    return column ? (r) => column[r] : () => NaN;
}

// ---------------------------------------------------------------------------
// Filtres
// ---------------------------------------------------------------------------

// Masque des lignes retenues. Sélection vide = neutre ; plusieurs valeurs
// d'un même champ = « l'une ou l'autre », sauf les attributs : tous requis
// (même règle que la carte, filter_model.mjs › matchesAttributes).
export function filterMask(table, filters) {
    const mask = new Uint8Array(table.n).fill(1);
    if (!filters) return mask;
    const tests = [];
    for (const [field, values] of Object.entries(filters)) {
        if (!Array.isArray(values) || !values.length) continue;
        if (field === 'source_kind') {
            const kinds = new Set(values.map((v) => SOURCE_KIND_VALUES.indexOf(v)).filter((i) => i >= 0));
            tests.push((r) => kinds.has(table.kind[r]));
        } else if (field === 'cache') {
            // Une cache = son code GC, porté par TOUTES les tables (trouvailles,
            // DNF, caches posées, Mes poses, Évolution) : le filtre vaut pour
            // chaque source. La clé de la dimension (`table.cache`) le rattrape
            // pour une cache sans code (clé = son libellé).
            const wanted = new Set(values);
            const dict = table.dicts.cache || [];
            const byKey = new Set(values.map((v) => dict.indexOf(v)).filter((i) => i >= 0));
            tests.push((r) => wanted.has(table.code[r]) || byKey.has(table.cache[r]));
        } else if (DICT_FIELDS.includes(field)) {
            const dict = table.dicts[field] || [];
            const wanted = new Set(values.map((v) => dict.indexOf(v)).filter((i) => i >= 0));
            tests.push((r) => wanted.has(table[field][r]));
        } else if (field === 'difficulty' || field === 'terrain') {
            const wanted = new Set(values.map(Number));
            tests.push((r) => wanted.has(table[field][r]));
        } else if (field === 'published_year') {
            const wanted = new Set(values.map(Number));
            tests.push((r) => wanted.has(table.publishedYear[r]));
        } else if (field === 'status') {
            // Statut actuel : encore en place (pas de fin) ou archivée.
            const wanted = new Set(values);
            tests.push((r) => wanted.has(Number.isNaN(table.endDay[r]) ? 'active' : 'archived'));
        } else if (field === 'attribute') {
            const attrs = table.dicts.attribute || [];
            const wanted = values.map((v) => attrs.findIndex((a) => a.key === v));
            tests.push((r) => wanted.every((i) => i >= 0 && table.attributes[r].includes(i)));
        }
    }
    if (!tests.length) return mask;
    for (let r = 0; r < table.n; r++) {
        if (!tests.every((test) => test(r))) mask[r] = 0;
    }
    return mask;
}

// ---------------------------------------------------------------------------
// Axe
// ---------------------------------------------------------------------------

function timeKeys(dim, from, to) {
    const keys = [];
    const start = new Date(from * 86400000);
    const end = new Date(to * 86400000);
    const [y0, m0] = [start.getUTCFullYear(), start.getUTCMonth() + 1];
    const [y1, m1] = [end.getUTCFullYear(), end.getUTCMonth() + 1];
    if (dim === 'year') {
        for (let y = y0; y <= y1; y++) keys.push(y);
    } else if (dim === 'quarter') {
        for (let i = y0 * 4 + quarterOf(m0) - 1; i <= y1 * 4 + quarterOf(m1) - 1; i++) {
            keys.push(Math.floor(i / 4) * 10 + (i % 4) + 1);
        }
    } else if (dim === 'month') {
        for (let i = y0 * 12 + m0 - 1; i <= y1 * 12 + m1 - 1; i++) keys.push(Math.floor(i / 12) * 100 + (i % 12) + 1);
    } else if (dim === 'week') {
        for (let day = weekStart(from); day <= to && keys.length < MAX_AXIS_KEYS; day += 7) keys.push(day);
    } else {
        for (let day = from; day <= to && keys.length < MAX_AXIS_KEYS; day++) keys.push(day);
    }
    return keys;
}

// Premier et dernier jour couverts par une clé de temps.
export function timeKeyBounds(dim, key) {
    const utc = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;
    switch (dim) {
        case 'year': return [utc(key, 1, 1), utc(key, 12, 31)];
        case 'quarter': {
            const y = Math.floor(key / 10);
            const q = key % 10;
            return [utc(y, q * 3 - 2, 1), utc(y, q * 3 + 1, 1) - 1];
        }
        case 'month': {
            const y = Math.floor(key / 100);
            const m = key % 100;
            return [utc(y, m, 1), utc(y, m + 1, 1) - 1];
        }
        case 'week': return [key, key + 6];
        default: return [key, key];
    }
}

const CYCLIC_DOMAINS = {
    month_of_year: 12,
    week_of_year: 53,
    day_of_year: 366,
    weekday: 7,
};

function rangeKeys(count) {
    return Array.from({ length: count }, (_, i) => i + 1);
}

function containerRank(key) {
    const i = CONTAINER_ORDER.findIndex((v) => v.toLowerCase() === String(key).toLowerCase());
    return i < 0 ? CONTAINER_ORDER.length : i;
}

// Rejette « Autres » puis « Inconnu » en fin d'axe.
function tailRank(key) {
    if (key === UNKNOWN_KEY) return 2;
    if (key === OTHERS_KEY) return 1;
    return 0;
}

// ---------------------------------------------------------------------------
// Alignement des périodes
// ---------------------------------------------------------------------------

// Unité de l'alignement « depuis le début de chaque période » : l'axe compte
// des jours, semaines, mois… écoulés depuis le début de chaque période.
export const ELAPSED_UNITS = Object.freeze({
    year: 'year', quarter: 'quarter', month: 'month', week: 'week', day: 'day',
    month_of_year: 'month', week_of_year: 'week', day_of_year: 'day',
});

// Lundi de référence : le 05/01/1970 (jour 4) — la semaine n vaut
// (lundi − 4) / 7.
const MONDAY_ZERO = 4;

// Rang d'un jour dans une unité (jours, semaines, mois… depuis une origine
// commune) : deux jours d'une même unité ont le même rang.
export function unitIndexOfDay(unit, day) {
    if (unit === 'day') return day;
    if (unit === 'week') return (weekStart(day) - MONDAY_ZERO) / 7;
    const { y, m } = ymdOfDay(day);
    if (unit === 'month') return y * 12 + m - 1;
    if (unit === 'quarter') return y * 4 + quarterOf(m) - 1;
    return y;
}

// Premier jour d'un rang (inverse de unitIndexOfDay).
export function unitStartDay(unit, index) {
    if (unit === 'day') return index;
    if (unit === 'week') return index * 7 + MONDAY_ZERO;
    if (unit === 'month') return dayNumber({ y: Math.floor(index / 12), m: (index % 12) + 1, d: 1 });
    if (unit === 'quarter') return dayNumber({ y: Math.floor(index / 4), m: (index % 4) * 3 + 1, d: 1 });
    return dayNumber({ y: index, m: 1, d: 1 });
}

function rowUnitIndex(unit, table, r) {
    if (unit === 'day') return table.day[r];
    if (unit === 'week') return (weekStart(table.day[r]) - MONDAY_ZERO) / 7;
    if (unit === 'month') return table.y[r] * 12 + table.m[r] - 1;
    if (unit === 'quarter') return table.y[r] * 4 + quarterOf(table.m[r]) - 1;
    return table.y[r];
}

// Case inexistante cette année-là (29 février d'une année ordinaire).
export const ABSENT = 'absent';

// Jours couverts par une clé cyclique dans l'année `y`.
export function cyclicBounds(dim, key, y) {
    const jan1 = dayNumber({ y, m: 1, d: 1 });
    if (dim === 'month_of_year') {
        return [dayNumber({ y, m: key, d: 1 }), dayNumber({ y, m: key, d: daysInMonth(y, key) })];
    }
    if (dim === 'day_of_year') {
        const leap = daysInMonth(y, 2) === 29;
        if (leap || key < 60) return [jan1 + key - 1, jan1 + key - 1];
        if (key === 60) return ABSENT;
        return [jan1 + key - 2, jan1 + key - 2];
    }
    if (dim === 'week_of_year') {
        // Semaine ISO 1 : celle du 4 janvier.
        const start = weekStart(dayNumber({ y, m: 1, d: 4 })) + (key - 1) * 7;
        return [start, start + 6];
    }
    return null;
}

// ---------------------------------------------------------------------------
// Calcul
// ---------------------------------------------------------------------------

function newCell(op) {
    if (op === 'distinct') return new Set();
    if (op === 'mean') return { sum: 0, n: 0 };
    if (op === 'median') return [];
    if (op === 'max' || op === 'since_last') return -Infinity;
    if (BY_DAY_OPS.includes(op)) return new Map();
    return 0;
}

// Caps d'un cumul qui va de `start` (exclu) à `end` : multiples d'un pas
// rond (1, 2 ou 5 × 10ⁿ) d'au moins un cinquième de la montée — cinq caps
// au plus, toujours des nombres ronds (3 100, 3 200… sur une année qui
// part de 3 000).
export function milestoneThresholds(start, end) {
    const span = end - start;
    if (!(span > 0)) return [];
    let step = null;
    for (let p = 1; step === null; p *= 10) step = [1, 2, 5].map((m) => m * p).find((v) => v >= span / 5) ?? null;
    const out = [];
    for (let v = (Math.floor(start / step) + 1) * step; v <= end; v += step) out.push(v);
    return out;
}

// Jour et case où le cumul (parti de `base`) franchit chaque cap.
function milestonesOf(tally, base, values) {
    let end = null;
    for (const v of values) if (v !== null && v !== undefined) end = v;
    if (end === null) return [];
    const thresholds = milestoneThresholds(base, end);
    const out = [];
    let running = base;
    let t = 0;
    for (const day of [...tally.keys()].sort((a, b) => a - b)) {
        if (t >= thresholds.length) break;
        running += tally.get(day);
        for (; t < thresholds.length && running >= thresholds[t]; t++) {
            const index = values.findIndex((v) => v !== null && v !== undefined && v >= thresholds[t]);
            if (index >= 0) out.push({ value: thresholds[t], day, index });
        }
    }
    return out;
}

// Jour où un compte atteint `goal` (null : pas atteint).
function goalDayOf(tally, goal) {
    let running = 0;
    for (const day of [...tally.keys()].sort((a, b) => a - b)) {
        running += tally.get(day);
        if (running >= goal) return day;
    }
    return null;
}

// Mesures calculées sur les jours d'une case (jour → nombre de lignes).
const BY_DAY_OPS = ['max_per_day', 'streak', 'gap'];

// Record d'une case : { value, from, to } (numéros de jour), from / to null
// sans record.
//   max_per_day      la meilleure journée (la plus ancienne à égalité) ;
//   streak           la plus longue suite de jours consécutifs (la plus
//                    ancienne à égalité) ; `current` : celle qui court
//                    jusqu'à `end` ou la veille, sinon 0 ;
//   gap              la plus longue pause entre deux jours (jours sans).
export function dayRecord(op, counts, { current = false, end = null } = {}) {
    const none = { value: 0, from: null, to: null };
    if (!counts?.size) return none;
    if (op === 'max_per_day') {
        let best = none;
        for (const [day, n] of counts) {
            if (n > best.value || (n === best.value && day < best.from)) best = { value: n, from: day, to: day };
        }
        return best;
    }
    const days = [...counts.keys()].sort((a, b) => a - b);
    if (op === 'gap') {
        let best = none;
        for (let i = 1; i < days.length; i++) {
            const length = days[i] - days[i - 1] - 1;
            if (length > best.value) best = { value: length, from: days[i - 1] + 1, to: days[i] - 1 };
        }
        return best;
    }
    if (current) {
        const last = days.at(-1);
        if (end === null || last < end - 1 || last > end) return none;
        let start = last;
        for (let i = days.length - 2; i >= 0 && days[i] === start - 1; i--) start = days[i];
        return { value: last - start + 1, from: start, to: last };
    }
    let best = none;
    let start = days[0];
    for (let i = 0; i < days.length; i++) {
        if (i > 0 && days[i] !== days[i - 1] + 1) start = days[i];
        const length = days[i] - start + 1;
        if (length > best.value) best = { value: length, from: start, to: days[i] };
    }
    return best;
}

// Liste des clés d'une ligne (une dimension multi-valuée en donne plusieurs).
const asList = (key) => (Array.isArray(key) ? key : [key]);

// Comparaison « à date » : avec plusieurs périodes dont une en cours, les
// autres sont coupées au même point (au 8 novembre pour des années) — sans
// cela l'année en cours perd toujours. Renvoie le jour de référence, ou null.
function applyToDate(entries, spec, today) {
    if (entries.length < 2 || !spec.compare.toDate) return null;
    const current = entries.find((e) => e.ongoing);
    if (!current) return null;
    for (const entry of entries) {
        if (entry === current) continue;
        const cut = toDateCut(entry, current, today);
        if (cut < entry.to) {
            entry.to = Math.max(entry.from, cut);
            entry.cut = true;
        }
    }
    return { day: today };
}

// Bilan d'une comparaison de deux périodes (compte ou cumul) : la valeur de
// chacune, comptée au jour près sur les lignes filtrées — « à date » quand
// l'une est en cours (l'autre arrêtée au même point, même si le graphique la
// montre entière), sinon sur toute leur durée. Indépendant de l'axe : la case
// du mois en cours ne se compare pas au même mois complet, et une dimension
// multi-valuée (attributs) compterait deux fois une même ligne.
//   { values: [a, b], ends: [jour, jour], toDate, current: index | null }
function comparisonVerdict(spec, table, mask, entries, today) {
    if (entries.length !== 2 || spec.splitBy) return null;
    const op = spec.measure.op;
    if (op !== 'count' && op !== 'cumulative') return null;
    const current = entries.find((e) => e.ongoing) || null;
    const spans = entries.map((entry) => {
        let to = entry.fullTo;
        if (current) to = entry === current ? today : Math.min(to, toDateCut(entry, current, today));
        // Cumul depuis toujours : tout ce qui précède la fin compte.
        const from = op === 'cumulative' && spec.measure.from === 'all' ? -Infinity : entry.from;
        return { from, to };
    });
    const values = [0, 0];
    for (let r = 0; r < table.n; r++) {
        if (!mask[r]) continue;
        const day = table.day[r];
        if (day >= spans[0].from && day <= spans[0].to) values[0]++;
        if (day >= spans[1].from && day <= spans[1].to) values[1]++;
    }
    return {
        values,
        ends: spans.map((s) => s.to),
        toDate: Boolean(current),
        current: current ? entries.indexOf(current) : null,
    };
}

// Phase commune : périodes résolues (coupe « à date » comprise), masque de
// filtres et lignes de chaque période. Sert aussi à compter les catégories
// avant de choisir un top N commun à plusieurs sources (sharedAxisCaps).
function prepareQuery(spec, table, options = {}) {
    const { today } = options;
    // Périodes et filtres : ceux passés par l'appelant (héritage du tableau
    // de bord résolu, dashboard_model.mjs), sinon ceux du graphique.
    const periods = options.periods !== undefined ? options.periods : spec.periods;
    const filters = options.filters !== undefined ? options.filters : spec.filters;
    const dim = spec.groupBy;
    const kind = dimensionKind(dim);
    const op = spec.measure.op;
    // `extent` : étendue commune quand plusieurs sources partagent l'axe
    // (« toutes les données » = de la première à la dernière, toutes sources).
    // Côte à côte : une période = un petit graphique, la palette ne les
    // borne plus (SIDE_MAX_FRAMES) ; superposées, une teinte chacune — sauf
    // quand seule la plus récente est en couleur, les autres en gris.
    const { periods: entries, truncated } = expandPeriods(periods || [{ kind: 'all' }], {
        extent: options.extent !== undefined ? options.extent : table.extent, today,
        max: periodsUncapped(spec) ? SIDE_MAX_FRAMES : MAX_SERIES,
    });
    const toDate = applyToDate(entries, spec, today);

    // Alignement « depuis le début de chaque période » : la clé d'une ligne
    // devient son rang depuis le début de SA période.
    const elapsedUnit = entries.length > 1 && spec.compare.align === 'elapsed' ? ELAPSED_UNITS[dim] : null;
    if (elapsedUnit) {
        for (const entry of entries) {
            entry.startIndex = unitIndexOfDay(elapsedUnit, entry.from);
            entry.units = unitIndexOfDay(elapsedUnit, entry.fullTo) - entry.startIndex + 1;
        }
    }
    const align = elapsedUnit ? 'elapsed' : (kind === 'time' ? 'absolute' : 'calendar');

    const mask = filterMask(table, filters);
    const groupKey = keyAccessor(dim, table);
    const splitKey = spec.splitBy ? keyAccessor(spec.splitBy, table) : null;

    // Lignes de chaque période (une ligne peut appartenir à plusieurs).
    const inPeriod = entries.map(() => []);
    let rows = 0;
    let noAttribute = 0;
    // « Caches actives » (leur moyenne, la part trouvée) : un stock — toutes
    // les lignes comptent, la période ne fixe que les dates où on le lit.
    const stock = op === 'active' || op === 'active_mean' || op === 'found_share' || op === 'unfound';
    for (let r = 0; r < table.n; r++) {
        if (!mask[r]) continue;
        let hit = false;
        for (const entry of entries) {
            if (stock || (table.day[r] >= entry.from && table.day[r] <= entry.to)) {
                inPeriod[entry.index].push(r);
                hit = true;
            }
        }
        if (!hit) continue;
        rows++;
        if (dim === 'attribute' && groupKey(r).length === 0) noAttribute++;
    }
    return { today, dim, kind, op, entries, truncated, toDate, elapsedUnit, align,
        mask, groupKey, splitKey, inPeriod, rows, noAttribute, stock, table };
}

// Plafonds de cardinalité : top N de l'axe, et des valeurs de la 2ᵉ
// dimension pour tenir dans MAX_SERIES séries. Rang = nombre de lignes,
// toutes périodes confondues.
function rankCounts(accessor, inPeriod) {
    const counts = new Map();
    for (const list of inPeriod) {
        for (const r of list) {
            for (const key of asList(accessor(r))) counts.set(key, (counts.get(key) || 0) + 1);
        }
    }
    return counts;
}

// Comptes qui classent les valeurs d'une catégorie (top N, ordre des
// séries). Un stock (caches actives, leur moyenne) compte toutes les lignes
// de la table : il se classe par ses caches ACTIVES à la fin de chaque
// période — sinon un poseur aux nombreuses caches archivées passait devant
// ceux qui en ont le plus en place. Toutes les valeurs restent (à zéro si
// aucune n'est active) : seul l'ordre change.
function rankCountsOf(prep, accessor) {
    if (!prep.stock) return rankCounts(accessor, prep.inPeriod);
    const { table, entries, today } = prep;
    const counts = new Map();
    const rows = entries.length ? prep.inPeriod[entries[0].index] : [];
    for (const r of rows) {
        for (const key of asList(accessor(r))) if (!counts.has(key)) counts.set(key, 0);
    }
    for (const entry of entries) {
        const end = Math.min(entry.to, today);
        for (const r of prep.inPeriod[entry.index]) {
            if (table.day[r] > end || table.endDay[r] <= end) continue;
            for (const key of asList(accessor(r))) counts.set(key, counts.get(key) + 1);
        }
    }
    return counts;
}

function capCounts(counts, limit) {
    const ordered = [...counts.keys()].sort((a, b) => tailRank(a) - tailRank(b)
        || counts.get(b) - counts.get(a) || String(a).localeCompare(String(b)));
    const named = ordered.filter((k) => k !== UNKNOWN_KEY);
    if (named.length <= limit) return { keys: ordered, remap: null };
    const kept = new Set(named.slice(0, limit));
    const keys = [...kept, OTHERS_KEY];
    if (counts.has(UNKNOWN_KEY)) keys.push(UNKNOWN_KEY);
    return { keys, remap: (key) => (key === UNKNOWN_KEY || kept.has(key) ? key : OTHERS_KEY) };
}

// Domaine d'années de publication des comptages (min / max), null sans
// aucune année connue.
function yearDomainOf(counts) {
    const years = [...counts.keys()].filter((k) => k !== UNKNOWN_KEY);
    return years.length ? { min: Math.min(...years), max: Math.max(...years) } : null;
}

// Plafond « top N » de l'axe pour cette dimension et cette vue.
function axisTopLimit(spec, dim) {
    // Un anneau ou un radar colore chaque part : pas plus de parts que de
    // teintes (MAX_SERIES), « Autres » compris.
    const parts = spec.view.chart === 'donut' || spec.view.chart === 'radar';
    // La grille D/T montre toutes ses combinaisons : pas d'« Autres ».
    const fullGrid = dim === 'dt' && spec.view.chart === 'heatmap';
    return !TOP_DIMENSIONS.has(dim) || fullGrid ? Infinity
        : parts ? Math.min(spec.view.top, MAX_SERIES - 1) : spec.view.top;
}

export function runChartQuery(spec, table, options = {}) {
    const { labelOf = null } = options;
    const prep = prepareQuery(spec, table, options);
    if (prep.op === 'survival') return survivalQuery(spec, table, prep);
    if (prep.op === 'launch') return launchQuery(spec, table, prep);
    const { today, dim, kind, op, entries, truncated, toDate, elapsedUnit, align,
        mask, groupKey, splitKey, inPeriod, rows, noAttribute, stock } = prep;

    let axisKeys;
    let remapGroup = null;
    // Lignes de la période sans valeur pour une catégorie (sans D/T, sans
    // date de publication…) : signalées sous une grille de défi.
    let unknownRows = 0;
    if (kind === 'none') {
        axisKeys = ['total'];
    } else if (elapsedUnit) {
        const longest = Math.max(0, ...entries.map((e) => e.units));
        axisKeys = rangeKeys(Math.min(longest, MAX_AXIS_KEYS)).map((i) => i - 1);
    } else if (kind === 'time') {
        const from = Math.min(...entries.map((e) => e.from));
        const to = Math.max(...entries.map((e) => e.fullTo));
        axisKeys = entries.length ? timeKeys(dim, from, to) : [];
    } else if (kind === 'cyclic') {
        axisKeys = rangeKeys(CYCLIC_DOMAINS[dim]);
    } else {
        const counts = rankCountsOf(prep, groupKey);
        if (dim === 'difficulty' || dim === 'terrain' || dim === 'age') {
            axisKeys = [...FIXED_KEYS[dim]];
        } else if (['lifetime', 'status', 'premium', 'challenge', 'elevation', 'favorites', 'newcomer', 'first_find', 'loyalty'].includes(dim)) {
            // Valeurs présentes seulement (« encore active » n'existe pas
            // parmi les archivages), dans l'ordre du domaine.
            axisKeys = FIXED_KEYS[dim].filter((key) => counts.has(key));
        } else if (dim === 'published_year') {
            // Plusieurs sources : domaine commun passé par `yearDomain`. Un
            // stock garde toutes ses valeurs à zéro (rankCountsOf) : son
            // domaine ne court que sur les années qui ont des caches en place
            // (pas d'année d'événements annoncés à l'avance, encore vide).
            const present = stock ? new Map([...counts].filter(([, n]) => n > 0)) : counts;
            const domain = options.yearDomain || yearDomainOf(present);
            axisKeys = domain ? rangeKeys(domain.max - domain.min + 1)
                .map((i) => domain.min + i - 1) : [];
        } else {
            // Plusieurs sources : top N commun passé par `axisCap`.
            const result = options.axisCap || capCounts(counts, axisTopLimit(spec, dim));
            axisKeys = result.keys.filter((k) => k !== UNKNOWN_KEY);
            remapGroup = result.remap;
            if (dim === 'container') {
                axisKeys.sort((a, b) => tailRank(a) - tailRank(b) || containerRank(a) - containerRank(b)
                    || String(a).localeCompare(String(b)));
            }
        }
        if (counts.has(UNKNOWN_KEY)) axisKeys.push(UNKNOWN_KEY);
        unknownRows = counts.get(UNKNOWN_KEY) || 0;
    }
    // Frise de vie : caches dans l'ordre de leur apparition (« naturel ») ;
    // « Autres » et « Inconnu » n'ont pas de vie à dessiner, en fin d'axe.
    if (spec.view.chart === 'lifeline' && spec.view.sort === 'natural' && table.lifelines) {
        const startOf = (key) => table.lifelines.get(key)?.start ?? Infinity;
        axisKeys = [...axisKeys].sort((a, b) => tailRank(a) - tailRank(b) || startOf(a) - startOf(b)
            || String(a).localeCompare(String(b)));
    }
    // Grille de défi : toutes les cases disponibles, trouvées ou non, dans
    // l'ordre de la grille (première période).
    let grid = null;
    if (spec.view.chart === 'challenge') {
        grid = challengeGrid(dim, entries[0], today);
        axisKeys = grid ? grid.cells.map((cell) => cell.key) : [];
        remapGroup = null;
    }

    // Séries : période × valeur de la 2ᵉ dimension.
    let splitValues = [null];
    let remapSplit = null;
    if (splitKey) {
        // Superposées, les séries de toutes les périodes se partagent la
        // palette ; côte à côte, chaque petit graphique a la sienne.
        // Grille croisée par cache ou par visiteur : une ligne chacun — la
        // teinte dit la valeur, pas la série, la palette ne la borne pas
        // (jusqu'au « top » de la vue).
        const oneRowEach = spec.view.chart === 'heatmap' && !(spec.compare.layout === 'side' && entries.length > 1)
            && ['cache', 'finder'].includes(spec.splitBy);
        const perPeriod = oneRowEach ? Math.max(MAX_SERIES, spec.view.top) : splitsPerPeriod(spec, entries.length, 1);
        const result = options.splitCap || capCounts(rankCountsOf(prep, splitKey), perPeriod - 1);
        splitValues = result.keys;
        remapSplit = result.remap;
        // Domaine fixe (statut, tranches) : séries dans l'ordre du domaine —
        // « encore active » sous « archivée » d'une pile à l'autre.
        const order = FIXED_KEYS[spec.splitBy];
        if (order) {
            const rank = (key) => {
                const i = order.indexOf(key);
                return i < 0 ? order.length : i;
            };
            splitValues = [...splitValues].sort((a, b) => rank(a) - rank(b));
        }
    }

    const index = new Map(axisKeys.map((key, i) => [key, i]));
    const series = [];
    const distinctOf = op === 'distinct' ? distinctAccessor(spec.measure.field, table) : null;
    const meanOf = ['mean', 'median', 'sum', 'max'].includes(op) ? meanAccessor(spec.measure.field, table) : null;

    // Jours couverts par la case i pour une période (null : pas de dates —
    // catégories, cycliques sur plusieurs années, jour de la semaine).
    const boundsOf = (i, entry) => {
        const key = axisKeys[i];
        if (elapsedUnit) {
            const unitIndex = entry.startIndex + key;
            return [unitStartDay(elapsedUnit, unitIndex), unitStartDay(elapsedUnit, unitIndex + 1) - 1];
        }
        if (kind === 'time') return timeKeyBounds(dim, key);
        if (kind === 'cyclic') {
            const y = ymdOfDay(entry.from).y;
            if (ymdOfDay(entry.fullTo).y !== y) return null;
            return cyclicBounds(dim, key, y);
        }
        return null;
    };

    // Caps franchis d'un cumul : sur la seule période, ou celle mise en avant.
    const milestoneEntry = op === 'cumulative' && !splitKey && spec.view?.milestones && milestonesApply(spec)
        ? (entries.length === 1 ? 0 : highlightedPeriod(spec, entries)) : null;
    for (const entry of entries) {
        const keyOf = elapsedUnit ? (r) => rowUnitIndex(elapsedUnit, table, r) - entry.startIndex : groupKey;
        const cells = new Map(splitValues.map((s) => [s, axisKeys.map(() => newCell(op))]));
        // Objectif d'un comptage au total : jour par jour, pour dater le
        // moment où il a été atteint. Même relevé pour les caps d'un cumul.
        const goalTally = spec.goal && kind === 'none' && op === 'count' && !splitKey ? new Map() : null;
        const capTally = entry.index === milestoneEntry ? new Map() : null;
        // Un stock ne compte pas les événements de la période.
        for (const r of stock ? [] : inPeriod[entry.index]) {
            const split = splitKey ? asList(splitKey(r)).map((k) => (remapSplit ? remapSplit(k) : k)) : [null];
            for (let key of asList(keyOf(r))) {
                if (remapGroup) key = remapGroup(key);
                const i = index.get(key);
                if (i === undefined) continue;
                for (const s of split) {
                    const row = cells.get(s);
                    if (!row) continue;
                    if (op === 'distinct') {
                        const value = distinctOf(r);
                        if (value !== null) row[i].add(value);
                    } else if (op === 'mean') {
                        const value = meanOf(r);
                        if (!Number.isNaN(value)) { row[i].sum += value; row[i].n++; }
                    } else if (op === 'median') {
                        const value = meanOf(r);
                        if (!Number.isNaN(value)) row[i].push(value);
                    } else if (op === 'sum') {
                        const value = meanOf(r);
                        if (!Number.isNaN(value)) row[i] += value;
                    } else if (op === 'max') {
                        const value = meanOf(r);
                        if (value > row[i]) row[i] = value;
                    } else if (op === 'since_last') {
                        // Évolution : dernier signe de vie de la cache — sa
                        // dernière trouvaille, sa publication si jamais
                        // trouvée. Ailleurs : le jour de la ligne (log).
                        const lf = table.lastFound?.[r];
                        const sinceDay = lf != null ? (Number.isNaN(lf) ? table.published[r] : lf) : table.day[r];
                        if (sinceDay > row[i]) row[i] = sinceDay;
                    } else if (BY_DAY_OPS.includes(op)) {
                        row[i].set(table.day[r], (row[i].get(table.day[r]) || 0) + 1);
                    } else {
                        row[i] += 1;
                        if (goalTally) goalTally.set(table.day[r], (goalTally.get(table.day[r]) || 0) + 1);
                        if (capTally) capTally.set(table.day[r], (capTally.get(table.day[r]) || 0) + 1);
                    }
                }
            }
        }

        const bounds = axisKeys.map((_, i) => boundsOf(i, entry));
        // Fin effective : la coupe « à date », ou aujourd'hui.
        const end = Math.min(entry.to, today);
        let partial = -1;
        if (entry.ongoing || entry.cut) {
            partial = bounds.findIndex((b) => Array.isArray(b) && b[0] <= end && end < b[1]);
        }

        const groupContext = { table, kind, groupKey, splitKey, remapGroup, remapSplit };
        const share = op === 'found_share' || op === 'unfound'
            ? foundShareGroups(inPeriod[entry.index], groupContext, { found: options.found, base: op === 'unfound' ? 'active' : spec.measure.base })
            : null;
        const actives = stock && !share ? activeGroups(inPeriod[entry.index], {
            ...groupContext,
            mean: op === 'active_mean' ? spec.measure.field : null,
        }) : null;

        for (const s of splitValues) {
            const row = cells.get(s);
            if (stock) {
                // Caches actives à la fin de chaque case (temps) ou de la
                // période (total, catégories), sans dépasser aujourd'hui.
                const values = axisKeys.map((key, i) => {
                    const b = bounds[i];
                    if (b === ABSENT) return null;
                    let end = Math.min(entry.to, today);
                    if (Array.isArray(b)) {
                        if (b[1] < entry.from || b[0] > entry.to || b[0] > today) return null;
                        end = Math.min(b[1], end);
                    }
                    const groupKeyOf = kind === 'category' ? key : null;
                    if (share && op === 'unfound') return unfoundAt(share, s, groupKeyOf, end);
                    if (share) return foundShareAt(share, s, groupKeyOf, end);
                    const group = actives.get(s)?.get(groupKeyOf);
                    if (op === 'active_mean') return group ? activeMeanAt(group, end) : null;
                    return group ? activeAt(group, end) : 0;
                });
                series.push({
                    id: s === null ? `p${entry.index}` : `p${entry.index}:${s}`,
                    periodIndex: entry.index,
                    split: s,
                    values,
                    partial,
                    dates: elapsedUnit ? bounds.map((b) => (Array.isArray(b) ? b[0] : null)) : null,
                });
                continue;
            }
            // Records datés : la valeur et ses jours.
            // « Toute la période » finit à la dernière trouvaille : une série
            // en cours se juge à aujourd'hui.
            const runEnd = entry.as?.kind === 'all' ? today : end;
            const records = BY_DAY_OPS.includes(op)
                ? row.map((cell) => dayRecord(op, cell, { current: spec.measure.current, end: runEnd }))
                : null;
            let base = 0;
            let values = row.map((cell, i) => {
                if (op === 'distinct') return cell.size;
                if (op === 'mean') return cell.n ? cell.sum / cell.n : null;
                if (op === 'median') return medianOf(cell);
                if (op === 'max') return cell === -Infinity ? null : cell;
                // Jours depuis la dernière ligne, jusqu'à la fin de la période
                // (aujourd'hui pour « toute la période »).
                if (op === 'since_last') return cell === -Infinity ? null : Math.max(0, runEnd - cell);
                if (records) return records[i].value;
                return cell;
            });

            if (op === 'cumulative') {
                // Cumul depuis le début de la période, ou depuis toujours
                // (lignes filtrées antérieures à la période ajoutées au départ).
                let running = 0;
                if (spec.measure.from === 'all') {
                    for (let r = 0; r < table.n; r++) {
                        if (!mask[r] || table.day[r] >= entry.from) continue;
                        if (splitKey && !asList(splitKey(r)).map((k) => (remapSplit ? remapSplit(k) : k)).includes(s)) continue;
                        running++;
                    }
                }
                // Point de départ : le rythme d'une projection se compte
                // sur ce que la période ajoute.
                base = running;
                values = values.map((v) => (running += v));
            }

            // Hors de la période (ou de sa coupe), ou à venir : pas de valeur.
            // Le 29 février d'une année ordinaire n'existe pas — sauf pour un
            // cumul, qui garde la valeur de la veille.
            values = values.map((v, i) => {
                const b = bounds[i];
                if (b === ABSENT) return op === 'cumulative' ? v : null;
                if (!b) return v;
                if (b[1] < entry.from || b[0] > entry.to || b[0] > today) return null;
                return v;
            });

            values = scaleValues(values, spec, op, entry, today);

            series.push({
                id: s === null ? `p${entry.index}` : `p${entry.index}:${s}`,
                periodIndex: entry.index,
                split: s,
                values,
                partial,
                // Premier jour de chaque case (alignement « depuis le début » :
                // l'infobulle rappelle la vraie date de chaque série).
                dates: elapsedUnit ? bounds.map((b) => (Array.isArray(b) ? b[0] : null)) : null,
                // Jours du record de chaque case ({ from, to }, null : pas de
                // record ou case hors période).
                records: records ? records.map((rec, i) => (values[i] === null || rec.from === null
                    ? null : { from: rec.from, to: rec.to })) : null,
                base,
                goalDay: goalTally ? goalDayOf(goalTally, spec.goal.value) : null,
                // Caps franchis : [{ value, day, index }] (index : case de l'axe).
                milestones: capTally ? milestonesOf(capTally, base, values) : null,
            });
        }
    }

    // Part de chaque case (`share`) : chaque valeur rapportée au total de sa
    // case entre les séries d'une même période — une pile fait 100 %.
    if (spec.compare.normalize === 'share') {
        for (const entry of entries) {
            const group = series.filter((s) => s.periodIndex === entry.index);
            axisKeys.forEach((_, i) => {
                const total = group.reduce((sum, s) => sum + (s.values[i] || 0), 0);
                for (const s of group) {
                    if (s.values[i] !== null) s.values[i] = total ? (100 * s.values[i]) / total : 0;
                }
            });
        }
    }

    // Tri de l'axe (catégories seulement : un axe de temps ou cyclique garde
    // son ordre).
    if (kind === 'category' && spec.view.sort !== 'natural' && axisKeys.length > 1) {
        const total = (i) => series.reduce((sum, s) => sum + (s.values[i] || 0), 0);
        const label = (key) => String(labelOf ? labelOf(dim, key) : key);
        const order = axisKeys.map((key, i) => i).sort((a, b) => tailRank(axisKeys[a]) - tailRank(axisKeys[b])
            || (spec.view.sort === 'value'
                ? total(b) - total(a)
                : label(axisKeys[a]).localeCompare(label(axisKeys[b]))));
        axisKeys = order.map((i) => axisKeys[i]);
        for (const s of series) {
            s.values = order.map((i) => s.values[i]);
            if (s.records) s.records = order.map((i) => s.records[i]);
        }
    }

    // Écart entre deux périodes : première − seconde, et en proportion de la
    // seconde (« +18 % par rapport à 2025 »).
    let delta = null;
    if (spec.compare.layout === 'delta' && entries.length === 2 && !splitKey) {
        const [a, b] = [series[0].values, series[1].values];
        delta = {
            values: a.map((v, i) => (v === null || b[i] === null ? null : v - b[i])),
            ratios: a.map((v, i) => (v === null || b[i] === null || b[i] === 0 ? null : (v - b[i]) / b[i])),
        };
        axisKeys = sortByDelta({ kind, keys: axisKeys, series, delta }, spec);
    }

    // Frise de vie : la vie de chaque cache de l'axe et ses logs datés.
    const lifeline = spec.view.chart === 'lifeline'
        ? lifelineOf({ table, entry: entries[0], today, keys: axisKeys, rows: entries.length ? inPeriod[entries[0].index] : [],
            groupKey, splitKey, remapGroup, remapSplit, splitValues })
        : null;

    return {
        dim,
        kind,
        align,
        elapsedUnit,
        keys: axisKeys,
        series,
        lifeline,
        periods: entries,
        truncated,
        toDate,
        highlight: highlightedPeriod(spec, entries),
        delta,
        verdict: stock ? null : comparisonVerdict(spec, table, mask, entries, today),
        normalize: spec.compare.normalize,
        grid,
        meta: { rows, undated: table.undated, noAttribute, unknown: unknownRows },
    };
}

// Période mise en avant (`compare.highlight`) : la plus récente — celle qui
// finit le plus tard (la première à égalité), quel que soit son rang dans
// la liste (« 2025, l'année d'avant » la donne en tête). null sinon.
export function highlightedPeriod(spec, entries) {
    if (!periodsHighlighted(spec) || entries.length < 2) return null;
    let best = 0;
    entries.forEach((entry, i) => {
        if (entry.fullTo > entries[best].fullTo) best = i;
    });
    return best;
}

// Groupes des lignes pour la mesure « actives » : par valeur de la 2ᵉ
// dimension puis par clé (catégories ; null sinon), chacun avec les jours de
// début et de fin triés (Float64Array : tri numérique natif).
//
// Chemin chaud sur un jeu Évolution national (460 000 caches) : aucune
// allocation par ligne dans le cas courant (une clé, pas de 2ᵉ dimension),
// et le dernier groupe servi est gardé sous la main — les lignes d'une même
// clé se suivent souvent.
// Valeur moyennée d'une ligne pour `active_mean`, en entier ≥ 0 (pour la
// trier avec son jour, packDay) : le jour de pose pour l'âge, le double de
// la difficulté / du terrain (demi-points). null = ligne ignorée.
const MEAN_PACK = {
    age: { scale: 131072, of: (table, r) => table.day[r], read: (day, mean) => (day - mean) / DAYS_PER_YEAR },
    difficulty: { scale: 16, of: (table, r) => table.difficulty[r] * 2, read: (_day, mean) => mean / 2 },
    terrain: { scale: 16, of: (table, r) => table.terrain[r] * 2, read: (_day, mean) => mean / 2 },
};

// Jours triés ET sommes cumulées de la valeur dans cet ordre : `packed` =
// jour × scale + valeur, trié en un seul Float64Array (exact : < 2⁵³).
function sortedWithSums(packed, scale) {
    const sorted = Float64Array.from(packed).sort();
    const days = new Float64Array(sorted.length);
    const sums = new Float64Array(sorted.length + 1);
    for (let i = 0; i < sorted.length; i++) {
        const day = Math.floor(sorted[i] / scale);
        days[i] = day;
        sums[i + 1] = sums[i] + (sorted[i] - day * scale);
    }
    return { days, sums };
}

// `startOf` / `endOf` (r → jour, NaN = ligne ignorée / sans fin) : bornes
// d'une ligne autres que sa pose et son archivage (part trouvée).
function activeGroups(rows, { table, kind, groupKey, splitKey, remapGroup, remapSplit, mean = null,
    startOf = null, endOf = null }) {
    // `mean` (champ d'active_mean) : chaque groupe garde aussi les sommes
    // cumulées de la valeur, dans l'ordre des débuts et des fins.
    const pack = mean ? MEAN_PACK[mean] : null;
    const groups = new Map();
    let lastSplit;
    let lastKey;
    let lastGroup = null;
    const groupOf = (s, k) => {
        if (lastGroup && s === lastSplit && k === lastKey) return lastGroup;
        let bySplit = groups.get(s);
        if (!bySplit) groups.set(s, bySplit = new Map());
        let group = bySplit.get(k);
        if (!group) bySplit.set(k, group = { starts: [], ends: [], pack });
        lastSplit = s;
        lastKey = k;
        lastGroup = group;
        return group;
    };
    let value = 0;
    const add = (s, k, day, end) => {
        const group = groupOf(s, k);
        if (pack) {
            group.starts.push(day * pack.scale + value);
            if (end === end) group.ends.push(end * pack.scale + value);
            return;
        }
        group.starts.push(day);
        if (end === end) group.ends.push(end); // NaN : pas de fin
    };
    const byCategory = kind === 'category';
    for (const r of rows) {
        const day = startOf ? startOf(r) : table.day[r];
        if (day !== day) continue;
        const end = endOf ? endOf(r) : table.endDay[r];
        if (pack) {
            value = pack.of(table, r);
            // Valeur inconnue (D/T absente) ou hors du codage : ignorée.
            if (!(value >= 0 && value < pack.scale && value === Math.floor(value))) continue;
        }
        const splitRaw = splitKey ? splitKey(r) : null;
        const keyRaw = byCategory ? groupKey(r) : null;
        const splitMany = Array.isArray(splitRaw);
        const keyMany = Array.isArray(keyRaw);
        if (!splitMany && !keyMany) {
            const s = splitKey && remapSplit ? remapSplit(splitRaw) : splitRaw;
            const k = byCategory && remapGroup ? remapGroup(keyRaw) : keyRaw;
            add(s, k, day, end);
            continue;
        }
        // Valeurs multiples (attributs) : chaque paire compte.
        for (const s0 of asList(splitRaw)) {
            const s = splitKey && remapSplit ? remapSplit(s0) : s0;
            for (const k0 of asList(keyRaw)) {
                add(s, byCategory && remapGroup ? remapGroup(k0) : k0, day, end);
            }
        }
    }
    for (const bySplit of groups.values()) {
        for (const group of bySplit.values()) {
            if (pack) {
                const starts = sortedWithSums(group.starts, pack.scale);
                const ends = sortedWithSums(group.ends, pack.scale);
                group.starts = starts.days;
                group.startSums = starts.sums;
                group.ends = ends.days;
                group.endSums = ends.sums;
                continue;
            }
            group.starts = Float64Array.from(group.starts).sort();
            group.ends = Float64Array.from(group.ends).sort();
        }
    }
    return groups;
}

// Nombre de valeurs ≤ x dans un tableau trié.
function countUpTo(sorted, x) {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid] <= x) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

// Actives au jour `day` : commencées ce jour ou avant, pas encore finies
// (une fin le jour même retire l'élément).
export function activeAt(group, day) {
    return countUpTo(group.starts, day) - countUpTo(group.ends, day);
}

// Part trouvée (`found_share`) : deux stocks par groupe, lus au même jour.
//   base « active » (défaut) : caches actives à la date / celles d'entre
//     elles que j'ai trouvées — comptée trouvée dès ma première trouvaille,
//     ou dès sa pose si je l'ai trouvée avant ; sortie des deux comptes à
//     son archivage ; trouvée APRÈS son archivage, jamais au numérateur ;
//   base « all » : toutes les caches posées jusqu'à la date, archivées
//     comprises / celles que j'ai trouvées (même après leur archivage).
// Mêmes règles que les cartes (zone_model.mjs › shareEventsOfTable,
// zone_share.py). `found` : Map code GC → jour de ma première trouvaille.
function foundShareGroups(rows, context, { found, base }) {
    const { table } = context;
    const all = base === 'all';
    const foundMap = found instanceof Map ? found : new Map();
    const foundStart = (r) => {
        const f = foundMap.get(table.code[r]);
        if (f === undefined) return NaN;
        const start = Math.max(f, table.day[r]);
        // Base active : trouvée après l'archivage = jamais comptée.
        return !all && table.endDay[r] <= start ? NaN : start;
    };
    const noEnd = () => NaN;
    return {
        base: activeGroups(rows, { ...context, endOf: all ? noEnd : null }),
        found: activeGroups(rows, { ...context, startOf: foundStart, endOf: all ? noEnd : null }),
    };
}

// Valeur du milieu (moyenne des deux du milieu pour un nombre pair).
function medianOf(values) {
    if (!values.length) return null;
    const sorted = Float64Array.from(values).sort();
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Caches en place au jour `day` que je n'ai pas trouvées (base « active »).
export function unfoundAt(share, split, key, day) {
    const baseGroup = share.base.get(split)?.get(key);
    const total = baseGroup ? activeAt(baseGroup, day) : 0;
    const foundGroup = share.found.get(split)?.get(key);
    return Math.max(0, total - (foundGroup ? activeAt(foundGroup, day) : 0));
}

// Part trouvée en % au jour `day` ; null quand aucune cache n'est comptée.
export function foundShareAt(share, split, key, day) {
    const baseGroup = share.base.get(split)?.get(key);
    const total = baseGroup ? activeAt(baseGroup, day) : 0;
    if (total <= 0) return null;
    const foundGroup = share.found.get(split)?.get(key);
    return (100 * (foundGroup ? activeAt(foundGroup, day) : 0)) / total;
}

// Moyenne sur les actives au jour `day` (groupe construit avec `mean`) :
// sommes des débuts jusqu'au jour moins celles des fins — deux recherches
// dichotomiques. null quand aucune n'est active.
export function activeMeanAt(group, day) {
    const started = countUpTo(group.starts, day);
    const ended = countUpTo(group.ends, day);
    const n = started - ended;
    if (n <= 0) return null;
    return group.pack.read(day, (group.startSums[started] - group.endSums[ended]) / n);
}

// ---------------------------------------------------------------------------
// Plusieurs sources
// ---------------------------------------------------------------------------

function unionExtent(tables) {
    const extents = tables.map((t) => t?.extent).filter(Boolean);
    if (!extents.length) return null;
    return { first: Math.min(...extents.map((e) => e.first)), last: Math.max(...extents.map((e) => e.last)) };
}

// Somme des comptages de catégories sur toutes les sources.
function sumCounts(preps, accessorName) {
    const combined = new Map();
    for (const prep of preps) {
        for (const [key, n] of rankCountsOf(prep, prep[accessorName])) {
            combined.set(key, (combined.get(key) || 0) + n);
        }
    }
    return combined;
}

// ---------------------------------------------------------------------------
// Courbes de survie (`survival`)
// ---------------------------------------------------------------------------
//
// Une génération = les caches posées une même année (dans la période et les
// filtres). Valeur à N ans (axe `years_since`) : la part de la génération
// encore en place N ans après sa pose (fin inconnue = encore là). Une valeur
// n'est donnée que si TOUTE la génération a N ans de recul (fin de son année
// + N ans ≤ aujourd'hui) : pas de courbe qui remonte faute d'observation.
// Les événements sont écartés : ils ne vivent que quelques semaines et
// tireraient chaque courbe vers le bas dès la première année. Générations
// trop petites (débuts d'un jeu) écartées ; au plus MAX_SERIES, régulièrement
// espacées, la plus récente comprise. Chaque génération est une « période »
// (nom et couleur des séries, légende).
const EVENT_TYPE_RE = /event|événement|evenement/i;
const SURVIVAL_MIN_SHARE = 0.005;
const SURVIVAL_MIN_SIZE = 3;

function spacedPick(list, max) {
    if (list.length <= max) return list;
    const picked = new Set();
    for (let i = 0; i < max; i++) picked.add(list[Math.round((i * (list.length - 1)) / (max - 1))]);
    return [...picked];
}

function survivalQuery(spec, table, prep) {
    const { entries, today, inPeriod } = prep;
    const entry = entries[0];
    const types = table.dicts?.cache_type || [];
    const isEvent = types.map((label) => EVENT_TYPE_RE.test(String(label || '')));
    const cohorts = new Map();
    let events = 0;
    for (const r of entry ? inPeriod[entry.index] : []) {
        const type = table.cache_type?.[r];
        if (type >= 0 && isEvent[type]) {
            events++;
            continue;
        }
        let list = cohorts.get(table.y[r]);
        if (!list) cohorts.set(table.y[r], list = []);
        list.push(r);
    }
    const yearStart = (y) => dayNumber({ y, m: 1, d: 1 });
    const yearEnd = (y) => dayNumber({ y, m: 12, d: 31 });
    let total = 0;
    for (const list of cohorts.values()) total += list.length;
    const minSize = Math.max(SURVIVAL_MIN_SIZE, Math.ceil(total * SURVIVAL_MIN_SHARE));
    // Au moins un an de recul sur toute la génération.
    const usable = [...cohorts.keys()].sort((a, b) => a - b)
        .filter((y) => cohorts.get(y).length >= minSize && yearEnd(y) + DAYS_PER_YEAR <= today);
    const picked = spacedPick(usable, MAX_SERIES);
    const span = picked.length ? Math.floor((today - yearEnd(picked[0])) / DAYS_PER_YEAR) : 0;
    const keys = Array.from({ length: span + 1 }, (_, n) => n);
    const periods = picked.map((y, index) => ({
        index, from: yearStart(y), to: yearEnd(y), fullTo: yearEnd(y),
        period: { kind: 'year', year: y }, as: { kind: 'year', year: y }, step: null, ongoing: false,
    }));
    let rows = 0;
    const series = picked.map((y, index) => {
        const list = cohorts.get(y);
        rows += list.length;
        // Durées de vie triées (Infinity : encore en place).
        const lifetimes = Float64Array.from(list, (r) => {
            const end = table.endDay[r];
            return end === end ? Math.max(0, end - table.day[r]) : Infinity;
        }).sort();
        const values = keys.map((n) => {
            if (yearEnd(y) + n * DAYS_PER_YEAR > today) return null;
            // Disparue avant ses N ans : durée de vie < N ans.
            const gone = countBelow(lifetimes, n * DAYS_PER_YEAR);
            return (100 * (lifetimes.length - gone)) / lifetimes.length;
        });
        return { id: `p${index}`, periodIndex: index, split: null, values, partial: -1, dates: null, records: null };
    });
    return {
        dim: 'years_since', kind: 'category', align: 'calendar', elapsedUnit: null,
        keys, series, periods,
        truncated: prep.truncated || usable.length > picked.length,
        toDate: null, delta: null, verdict: null, normalize: 'none', grid: null,
        meta: { rows, undated: table.undated, noAttribute: 0, unknown: 0, events },
    };
}

// Frise de vie (`view.chart: 'lifeline'`) : pour chaque clé de l'axe (une
// cache), sa vie (`table.lifelines`, chart_sources.mjs › posesLifelines),
// et les logs de la période, rangés par série (valeur de la 2ᵉ dimension).
//   { from, to, rows: [{ start, end, segments } | null], splits,
//     events: [[[indice de clé, jour], …] par valeur de `splits`] }
// `from` / `to` : la fenêtre dessinée (la période, sans dépasser
// aujourd'hui) ; une vie encore en cours s'arrête à `to`.
function lifelineOf({ table, entry, today, keys, rows, groupKey, splitKey, remapGroup, remapSplit, splitValues }) {
    const index = new Map(keys.map((key, i) => [key, i]));
    const bySplit = new Map(splitValues.map((s) => [s, []]));
    for (const r of rows) {
        let key = groupKey(r);
        if (remapGroup) key = remapGroup(key);
        const i = index.get(key);
        if (i === undefined) continue;
        let split = splitKey ? splitKey(r) : null;
        if (splitKey && remapSplit) split = remapSplit(split);
        bySplit.get(split)?.push([i, table.day[r]]);
    }
    const lives = keys.map((key) => table.lifelines?.get(key) || null);
    const starts = lives.filter(Boolean).map((life) => life.start);
    const first = starts.length ? Math.min(...starts) : NaN;
    // Toute la période : depuis la première apparition (le premier log peut
    // venir après) ; sinon la fenêtre de la période.
    const whole = entry?.as?.kind === 'all';
    const from = !entry ? NaN : whole && first === first ? first : Math.max(entry.from, first === first ? first : entry.from);
    // « Toute la période » finit au dernier log : une cache encore en place
    // court jusqu'à aujourd'hui.
    const to = entry ? (entry.as?.kind === 'all' ? today : Math.min(entry.fullTo ?? entry.to, today)) : NaN;
    return { from, to, rows: lives, splits: splitValues, events: splitValues.map((s) => bySplit.get(s)) };
}

// Courbes de lancement (`launch`) : les logs de chaque cache cumulés depuis
// sa publication, case par case (semaines ou mois écoulés : axe
// `weeks_since_pub` / `months_since_pub`). Une série par valeur de la 2ᵉ
// dimension — une cache, ou un groupe de caches (type, année de pose…) dont
// la valeur est la MOYENNE par cache. Une cache ne compte à la case N que si
// elle avait déjà N semaines / mois à aujourd'hui (pas de plat inventé au-delà
// de son âge) ; une cache archivée garde son total. La période choisit les
// caches : celles publiées dans la période (toutes, par défaut), avec tous
// leurs logs jusqu'à aujourd'hui. Une cache sans aucun log retenu (filtres)
// n'est pas connue de la table : elle n'entre dans aucune moyenne.
const LAUNCH_UNITS = Object.freeze({ weeks_since_pub: 7, months_since_pub: DAYS_PER_YEAR / 12 });

function launchQuery(spec, table, prep) {
    const { entries, today, mask, splitKey } = prep;
    const entry = entries[0];
    const unit = LAUNCH_UNITS[spec.groupBy] || LAUNCH_UNITS.months_since_pub;
    // « Toute la période » commence au premier LOG : une cache publiée avant
    // (sa première trouvaille vient après) ne doit pas en être écartée.
    const pubFilter = entry && entry.as?.kind !== 'all' ? entry : null;
    const caches = new Map();
    const splitRows = new Map();
    let rows = 0;
    for (let r = 0; r < table.n; r++) {
        if (!mask[r]) continue;
        const pub = table.published[r];
        const day = table.day[r];
        if (!(pub === pub) || day > today || day < pub) continue;
        if (pubFilter && (pub < pubFilter.from || pub > pubFilter.to)) continue;
        const code = table.code[r] ?? `#${table.cache?.[r] ?? r}`;
        let cache = caches.get(code);
        if (!cache) {
            const split = splitKey ? splitKey(r) : null;
            caches.set(code, cache = { pub, split: Array.isArray(split) ? split[0] : split, counts: new Map() });
        }
        const k = Math.floor((day - pub) / unit);
        cache.counts.set(k, (cache.counts.get(k) || 0) + 1);
        splitRows.set(cache.split, (splitRows.get(cache.split) || 0) + 1);
        rows++;
    }
    // Séries : les valeurs de la 2ᵉ dimension les plus fournies, le reste
    // dans « Autres » (la moyenne des autres caches).
    let splitValues = [null];
    let remap = null;
    if (splitKey) {
        const capped = capCounts(splitRows, MAX_SERIES - 1);
        splitValues = capped.keys;
        remap = capped.remap;
        const order = FIXED_KEYS[spec.splitBy];
        if (order) splitValues = [...splitValues].sort((a, b) => order.indexOf(a) - order.indexOf(b));
        if (spec.splitBy === 'published_year') {
            splitValues = [...splitValues].sort((a, b) => tailRank(a) - tailRank(b) || a - b);
        }
    }
    let span = 0;
    for (const cache of caches.values()) span = Math.max(span, Math.floor((today - cache.pub) / unit));
    span = Math.min(span, MAX_AXIS_KEYS - 1);
    const keys = caches.size ? Array.from({ length: span + 1 }, (_, k) => k) : [];
    const sums = new Map(splitValues.map((s) => [s, new Float64Array(keys.length)]));
    const counts = new Map(splitValues.map((s) => [s, new Uint32Array(keys.length)]));
    for (const cache of caches.values()) {
        const s = remap ? remap(cache.split) : cache.split;
        const sum = sums.get(s);
        if (!sum) continue;
        const n = counts.get(s);
        const age = Math.min(span, Math.floor((today - cache.pub) / unit));
        let running = 0;
        for (let k = 0; k <= age; k++) {
            running += cache.counts.get(k) || 0;
            sum[k] += running;
            n[k]++;
        }
    }
    const series = splitValues.map((s) => ({
        id: s === null ? 'p0' : `p0:${s}`,
        periodIndex: 0,
        split: s,
        values: keys.map((k) => (counts.get(s)[k] ? sums.get(s)[k] / counts.get(s)[k] : null)),
        // Nombre de caches de la série (infobulle, note).
        caches: counts.get(s)[0] || 0,
        partial: -1,
        dates: null,
        records: null,
    }));
    return {
        dim: spec.groupBy, kind: 'category', align: 'calendar', elapsedUnit: null,
        keys, series, periods: entry ? [entry] : [],
        truncated: prep.truncated, toDate: null, delta: null, verdict: null, normalize: 'none', grid: null,
        meta: { rows, undated: table.undated, noAttribute: 0, unknown: 0, caches: caches.size },
    };
}

// Nombre de valeurs < x dans un tableau trié.
function countBelow(sorted, x) {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid] < x) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

// Écart par catégorie trié « par valeur » : par l'ÉCART (ce que montrent les
// barres), du plus grand gain à la plus forte perte — « les départements qui
// gagnent ou perdent des caches ». « Autres » et « Inconnu » restent en fin.
// Réordonne séries et écart en place ; rend l'axe trié.
function sortByDelta({ kind, keys, series, delta }, spec) {
    if (kind !== 'category' || spec.view.sort !== 'value' || keys.length < 2) return keys;
    const at = (i) => (delta.values[i] === null ? -Infinity : delta.values[i]);
    const order = keys.map((_, i) => i).sort((a, b) => tailRank(keys[a]) - tailRank(keys[b]) || at(b) - at(a));
    for (const s of series) {
        s.values = order.map((i) => s.values[i]);
        if (s.dates) s.dates = order.map((i) => s.dates[i]);
        if (s.records) s.records = order.map((i) => s.records[i]);
    }
    delta.values = order.map((i) => delta.values[i]);
    delta.ratios = order.map((i) => delta.ratios[i]);
    return order.map((i) => keys[i]);
}

// Plafonds communs à plusieurs sources : top N de l'axe, top N de la 2ᵉ
// dimension, étendue des années de publication. Un plafond choisi source
// par source laisserait une valeur « Autres » ici et principale là — elle
// s'afficherait à zéro pour la première source alors qu'elle compte.
function sharedAxisCaps(spec, tables, options) {
    const dim = spec.groupBy;
    const fixed = FIXED_CATEGORIES.includes(dim);
    const cappedGroup = dimensionKind(dim) === 'category' && !fixed;
    if (!cappedGroup && !spec.splitBy) return {};
    const preps = tables.map((table) => prepareQuery(spec, table, options));
    const shared = {};
    if (dim === 'published_year') {
        const domain = yearDomainOf(sumCounts(preps, 'groupKey'));
        if (domain) shared.yearDomain = domain;
    } else if (cappedGroup) {
        shared.axisCap = capCounts(sumCounts(preps, 'groupKey'), axisTopLimit(spec, dim));
    }
    if (spec.splitBy) {
        const perPeriod = splitsPerPeriod(spec, preps[0].entries.length, tables.length);
        shared.splitCap = capCounts(sumCounts(preps, 'splitKey'), perPeriod - 1);
    }
    return shared;
}

// Valeurs de la 2ᵉ dimension gardées (« Autres » compris) pour tenir dans la
// palette : superposées, toutes les périodes la partagent ; côte à côte,
// chaque petit graphique a la sienne, partagée entre les sources.
function splitsPerPeriod(spec, periods, sources) {
    const share = periodsSideBySide(spec) ? Math.max(1, sources) : Math.max(1, periods);
    return Math.max(1, Math.floor(MAX_SERIES / share));
}

// Graphique sur une ou plusieurs sources (spec.source + spec.extraSources).
// `tableOf(source)` rend la table d'une source. Chaque source est calculée
// à part sur les mêmes périodes et la même étendue, puis les séries sont
// réunies sur un axe commun ; chaque série porte `source` et
// `sourceIndex`. Au plus MAX_SERIES séries.
export function runChartQueries(spec, tableOf, options = {}) {
    return hideOthers(computeChartQueries(spec, tableOf, options), spec);
}

// « Autres » retiré du dessin (chart_spec.mjs › othersHidden) : la case est
// ôtée de l'axe et de chaque série APRÈS le calcul — pourcentages, tri et
// écarts restent ceux du total. Sa valeur par série est gardée dans
// `othersHidden` (note du graphique) ; absent sinon.
export function hideOthers(result, spec) {
    if (!othersHidden(spec) || result.kind !== 'category') return result;
    const at = result.keys.indexOf(OTHERS_KEY);
    if (at < 0) return result;
    const pick = (list) => (Array.isArray(list) ? list.filter((_, i) => i !== at) : list);
    return {
        ...result,
        keys: pick(result.keys),
        series: result.series.map((s) => ({ ...s, values: pick(s.values), dates: pick(s.dates), records: pick(s.records) })),
        delta: result.delta ? { values: pick(result.delta.values), ratios: pick(result.delta.ratios) } : result.delta,
        othersHidden: { values: result.series.map((s) => s.values[at] ?? null) },
    };
}

function computeChartQueries(spec, tableOf, options = {}) {
    const sources = chartSources(spec);
    if (sources.length === 1) {
        const result = runChartQuery(spec, tableOf(spec.source), options);
        for (const s of result.series) {
            s.source = spec.source;
            s.sourceIndex = 0;
        }
        return { ...result, sources };
    }
    const tables = sources.map((source) => tableOf(source));
    const extent = unionExtent(tables);
    const single = { ...spec, extraSources: [], compare: { ...spec.compare, layout: spec.compare.layout === 'delta' ? 'overlay' : spec.compare.layout } };
    const shared = sharedAxisCaps(single, tables, { ...options, extent });
    const results = sources.map((source, i) => runChartQuery({ ...single, source }, tables[i], { ...options, extent, ...shared }));
    const base = results[0];

    // Axe commun : celui de la première source, complété des clés des
    // autres (catégories), « Autres » puis « Inconnu » en fin.
    let keys = base.keys;
    if (base.kind === 'category') {
        const seen = new Set(keys);
        const extra = [];
        for (const result of results.slice(1)) {
            for (const key of result.keys) {
                if (!seen.has(key)) {
                    seen.add(key);
                    extra.push(key);
                }
            }
        }
        keys = [...keys, ...extra].sort((a, b) => tailRank(a) - tailRank(b));
    }
    const series = [];
    results.forEach((result, sourceIndex) => {
        const index = new Map(result.keys.map((key, i) => [key, i]));
        for (const s of result.series) {
            const values = keys.map((key) => {
                const i = index.get(key);
                return i === undefined ? (base.kind === 'category' ? 0 : null) : s.values[i];
            });
            const dates = s.dates ? keys.map((key) => {
                const i = index.get(key);
                return i === undefined ? null : s.dates[i];
            }) : null;
            const records = s.records ? keys.map((key) => {
                const i = index.get(key);
                return i === undefined ? null : s.records[i];
            }) : null;
            series.push({ ...s, id: `s${sourceIndex}:${s.id}`, source: sources[sourceIndex], sourceIndex, values, dates, records });
        }
    });
    // Côte à côte, chaque petit graphique tient déjà dans la palette
    // (splitsPerPeriod) : rien à couper.
    const cut = !periodsSideBySide(spec) && series.length > MAX_SERIES;
    let kept = series;
    if (cut) {
        // Le budget est partagé entre les sources : à tour de rôle, chacune
        // garde une série de plus en partant des périodes les plus récentes —
        // sinon la première remplissait les MAX_SERIES places et les autres
        // disparaissaient du graphique.
        const bySource = new Map();
        for (const s of series) {
            const group = bySource.get(s.sourceIndex) || [];
            group.push(s);
            bySource.set(s.sourceIndex, group);
        }
        const keep = new Set();
        for (let budget = MAX_SERIES; budget > 0;) {
            let took = false;
            for (const group of bySource.values()) {
                if (budget <= 0) break;
                if (!group.length) continue;
                keep.add(group.pop());
                budget--;
                took = true;
            }
            if (!took) break;
        }
        kept = series.filter((s) => keep.has(s));
    }
    let delta = null;
    if (spec.compare.layout === 'delta' && kept.length === 2 && !spec.splitBy) {
        const [a, b] = [kept[0].values, kept[1].values];
        delta = {
            values: a.map((v, i) => (v === null || b[i] === null ? null : v - b[i])),
            ratios: a.map((v, i) => (v === null || b[i] === null || b[i] === 0 ? null : (v - b[i]) / b[i])),
        };
        keys = sortByDelta({ kind: base.kind, keys, series: kept, delta }, spec);
    }
    return {
        ...base,
        keys,
        series: kept,
        sources,
        truncated: base.truncated || cut,
        delta,
        // Bilan de deux périodes : celui d'une source seule n'est pas celui
        // du graphique.
        verdict: null,
        meta: {
            rows: results.reduce((sum, r) => sum + r.meta.rows, 0),
            undated: results.reduce((sum, r) => sum + r.meta.undated, 0),
            noAttribute: results.reduce((sum, r) => sum + r.meta.noAttribute, 0),
        },
    };
}

// Mise à l'échelle d'une série : en pourcentage de son total (d'un cumul :
// de sa valeur finale), ou par jour de période écoulé.
function scaleValues(values, spec, op, entry, today) {
    const mode = spec.compare.normalize;
    if (mode === 'percent') {
        const present = values.filter((v) => v !== null);
        const total = op === 'cumulative' ? (present.at(-1) ?? 0) : present.reduce((a, b) => a + b, 0);
        return values.map((v) => (v === null ? null : (total ? (v * 100) / total : 0)));
    }
    if (mode === 'per_day') {
        const days = Math.max(1, Math.min(entry.to, today) - entry.from + 1);
        return values.map((v) => (v === null ? null : v / days));
    }
    return values;
}
