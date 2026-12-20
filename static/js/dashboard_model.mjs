// Tableaux de bord de la page Statistiques : document sauvegardé
// (`dashboards.json`, dashboards_store.py), héritage période / filtres,
// questions toutes faites. Module pur, testé par
// tests/js/dashboard_model.test.mjs.
//
// Document :
//   { v: 1, active: '<id>', dashboards: [
//       { id, name, kind, dataset, period, filters, focus?, items: [{ size, spec }] } ] }
// `kind` : 'personal' (trouvailles, DNF, caches posées, Mes poses) ou
// 'evolution' (un jeu CSV, `dataset`). Barrière : un tableau ne contient que
// des graphiques de sa famille — un graphique d'une autre famille est
// écarté à la lecture, un graphique Évolution d'un autre jeu rattaché au jeu
// du tableau.
// `period` : une période (chart_spec.mjs › normalizePeriod), celle que les
// graphiques sans période propre héritent. `filters` : idem pour les filtres
// (lot 3 pour l'interface ; `{}` = aucun).
// `focus` (tableaux personnels, facultatif) : la « fiche d'une cache » —
// `{ caches: [codes GC] }`, choisis dans le sélecteur de la barre. Ces codes
// s'ajoutent aux filtres de CHAQUE graphique, y compris ceux qui ont leurs
// filtres propres (effectiveQueryOptions) : toute la fiche suit la cache.
// Plusieurs codes = un groupe ; aucun = toutes les caches.
// Couleurs (stats_theme_model.mjs) : `themes` (thèmes personnels) et `theme`
// (thème de la page) au niveau du document, `theme` d'un tableau (null =
// celui de la page). Une référence à un thème disparu est remise à null.

import {
    chartSources,
    createChartSpec,
    evolutionDatasetOf,
    evolutionSource,
    isEvolutionSource,
    newChartId,
    normalizeChartSpec,
    normalizeFilters,
    normalizePeriod,
    periodIsMultiple,
    sourceFamily,
} from './chart_spec.mjs';
import { ymdOfDay } from './stats_model.mjs';
import { periodYields } from './chart_periods.mjs';
import { isImageSpec } from './image_tile.mjs';
import { nextMilestone } from './chart_goal.mjs';
import { adoptTheme, exportTheme, findTheme, isBuiltinTheme, isThemeRef, normalizeThemes } from './stats_theme_model.mjs';

export const DASHBOARDS_VERSION = 1;
export const MAX_DASHBOARDS = 20;
export const MAX_ITEMS = 24;
export const DASHBOARD_NAME_MAX = 60;
export const DASHBOARD_SIZES = Object.freeze(['S', 'M', 'L', 'XL']);
// Colonnes occupées sur 12.
export const SIZE_COLUMNS = Object.freeze({ S: 4, M: 6, L: 8, XL: 12 });
export const GRID_COLUMNS = 12;

// Colonnes libres au bout de la dernière rangée d'une grille remplie dans
// l'ordre (pas de remplissage « dense », qui changerait l'ordre choisi) :
// une carte qui ne tient pas dans la place restante passe à la rangée
// suivante. `spans` : largeur de chaque carte, en colonnes.
export function trailingColumns(spans, columns = GRID_COLUMNS) {
    let used = 0;
    for (const span of spans) {
        if (used + span > columns) used = 0;
        used = (used + span) % columns;
    }
    return used ? columns - used : 0;
}
// Hauteur d'une carte : normale ou grande (calendrier sur plusieurs années,
// longue liste de propriétaires…). Hauteur du graphique en pixels.
export const DASHBOARD_HEIGHTS = Object.freeze(['M', 'L']);
export const HEIGHT_PIXELS = Object.freeze({ M: 300, L: 460 });
const ID_RE = /^[0-9a-f]{6,32}$/;
const DEFAULT_PERIOD = Object.freeze({ kind: 'all' });

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function flatName(value) {
    if (typeof value !== 'string') return '';
    return Array.from(value.replace(/[\r\n\t]+/g, ' ').trim()).slice(0, DASHBOARD_NAME_MAX).join('');
}

// Élément d'un tableau de bord : description de graphique + taille. Une
// description d'une version future (normalizeChartSpec → null) est écartée.
export function normalizeItem(raw, newId = newChartId) {
    if (!isObject(raw)) return null;
    const spec = normalizeChartSpec(raw.spec, newId);
    if (!spec) return null;
    return {
        size: DASHBOARD_SIZES.includes(raw.size) ? raw.size : 'M',
        height: DASHBOARD_HEIGHTS.includes(raw.height) ? raw.height : 'M',
        spec,
    };
}

export const DASHBOARD_KINDS = Object.freeze(['personal', 'evolution']);

// Fiche d'une cache : les codes choisis (normalizeFilters les nettoie comme
// un filtre « Cache »), ou null pour un tableau ordinaire.
export function normalizeFocus(raw) {
    if (!isObject(raw)) return null;
    const caches = normalizeFilters({ cache: Array.isArray(raw.caches) ? raw.caches : [] })?.cache || [];
    return { caches };
}

// Codes de la fiche (vide : tableau ordinaire, ou fiche sans cache choisie).
export const focusCaches = (dashboard) => dashboard?.focus?.caches || [];

// Rattache une description Évolution au jeu `datasetId` (sources
// « evolution:<id> » et « :archived » conservées).
export function rebindEvolution(spec, datasetId) {
    const rebind = (source) => evolutionSource(datasetId, { archived: String(source).endsWith(':archived') });
    return normalizeChartSpec({
        ...spec,
        source: rebind(spec.source),
        extraSources: (spec.extraSources || []).map(rebind),
    });
}

// Un élément dans la famille du tableau : tel quel, rattaché au jeu, ou
// null (écarté).
function fitItem(item, kind, dataset) {
    // Une image n'a pas de source : elle va dans tout tableau.
    if (isImageSpec(item.spec)) return item;
    const family = sourceFamily(item.spec.source);
    if (kind === 'personal') return family === 'personal' ? item : null;
    if (family !== 'evolution') return null;
    if (evolutionDatasetOf(item.spec.source) === dataset) return item;
    return { ...item, spec: rebindEvolution(item.spec, dataset) };
}

export function normalizeDashboard(raw, { newId = newChartId, defaultName = '' } = {}) {
    if (!isObject(raw)) return null;
    const dataset = Number.isInteger(raw.dataset) && raw.dataset >= 1 ? raw.dataset : null;
    const kind = raw.kind === 'evolution' && dataset ? 'evolution' : 'personal';
    const items = [];
    const seen = new Set();
    for (const entry of Array.isArray(raw.items) ? raw.items : []) {
        const normalized = normalizeItem(entry, newId);
        const item = normalized ? fitItem(normalized, kind, dataset) : null;
        if (!item) continue;
        // Identifiants uniques dans le tableau : ils nomment les cartes.
        while (seen.has(item.spec.id)) item.spec.id = newId();
        seen.add(item.spec.id);
        items.push(item);
        if (items.length >= MAX_ITEMS) break;
    }
    return {
        id: typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : newId(),
        name: flatName(raw.name) || defaultName,
        kind,
        dataset: kind === 'evolution' ? dataset : null,
        period: normalizePeriod(raw.period) || { ...DEFAULT_PERIOD },
        filters: normalizeFilters(raw.filters) || {},
        theme: isThemeRef(raw.theme) ? raw.theme : null,
        // Fiche d'une cache : tableaux personnels seulement (Mes poses).
        ...(kind === 'personal' && normalizeFocus(raw.focus) ? { focus: normalizeFocus(raw.focus) } : {}),
        items,
    };
}

// Document complet ; null s'il n'a aucun tableau utilisable (l'appelant en
// crée alors un par défaut).
export function normalizeDocument(raw, options = {}) {
    if (!isObject(raw) || raw.v !== DASHBOARDS_VERSION) return null;
    const dashboards = [];
    const seen = new Set();
    for (const entry of Array.isArray(raw.dashboards) ? raw.dashboards : []) {
        const dashboard = normalizeDashboard(entry, options);
        if (!dashboard) continue;
        while (seen.has(dashboard.id)) dashboard.id = (options.newId || newChartId)();
        seen.add(dashboard.id);
        dashboards.push(dashboard);
        if (dashboards.length >= MAX_DASHBOARDS) break;
    }
    if (!dashboards.length) return null;
    const active = dashboards.some((d) => d.id === raw.active) ? raw.active : dashboards[0].id;
    const themes = normalizeThemes(raw.themes, { newId: options.newId || newChartId });
    const known = (id) => (id && findTheme(themes, id) ? id : null);
    for (const dashboard of dashboards) dashboard.theme = known(dashboard.theme);
    return { v: DASHBOARDS_VERSION, active, dashboards, themes, theme: known(raw.theme) };
}

// Périodes et filtres effectifs d'un graphique : les siens, sinon ceux du
// tableau de bord.
// « Période du tableau de bord » dans une comparaison (`{ kind: 'dashboard' }`)
// est remplacée par celle du tableau.
// Fiche d'une cache : ses codes s'ajoutent aux filtres retenus, quels
// qu'ils soient — un graphique à filtres propres (frise filtrée sur des
// types de logs…) suit la cache comme les autres.
export function effectiveQueryOptions(spec, dashboard) {
    const base = dashboard?.period || DEFAULT_PERIOD;
    const filters = spec.filters || dashboard?.filters || {};
    const caches = focusCaches(dashboard);
    return {
        periods: spec.periods
            ? spec.periods.map((period) => (period.kind === 'dashboard' ? base : period))
            : [base],
        filters: caches.length ? { ...filters, cache: [...caches] } : filters,
    };
}

// Filtres du tableau tels qu'ils s'appliquent (notes, exports) : les siens,
// plus la cache de la fiche.
export function dashboardFilters(dashboard) {
    const filters = dashboard?.filters || {};
    const caches = focusCaches(dashboard);
    return caches.length ? { ...filters, cache: [...caches] } : filters;
}

// Contexte d'un chiffre clé (view.context) — un nombre seul ne dit pas s'il
// est grand. Une requête de plus, sur la même source et les mêmes filtres :
//   delta  la période et la précédente, à date (« +33 (+10 %) par rapport
//          au 15 nov. 2025 ») ;
//   trend  toute la période : la valeur année par année (mini-barres).
// null : rien à situer — une comparaison a déjà son écart, un objectif sa
// barre ; plusieurs sources ; une mesure qui ne se compare pas d'une
// période à l'autre (records, moyennes…). `periods` : effectives.
export function numberContext(spec, periods) {
    if (spec.view.chart !== 'number' || !spec.view.context) return null;
    if (!['count', 'distinct'].includes(spec.measure.op) || spec.extraSources?.length) return null;
    if (spec.goal || spec.view.projection || periods?.length !== 1) return null;
    const [period] = periods;
    if (period.kind === 'all') {
        return { kind: 'trend', spec: { ...spec, groupBy: 'year', view: { ...spec.view, chart: 'bar' } }, periods };
    }
    if (periodIsMultiple(period) || period.kind === 'moments') return null;
    return {
        kind: 'delta',
        spec: { ...spec, compare: { ...spec.compare, toDate: true } },
        periods: [period, { kind: 'previous' }],
    };
}

// Le graphique a-t-il une période propre (badge sur la carte) ? Comparer la
// période du tableau de bord à la précédente n'en est pas une : elle suit.
export const hasOwnPeriod = (spec) => Array.isArray(spec.periods) && spec.periods[0].kind !== 'dashboard';

// ---------------------------------------------------------------------------
// Questions toutes faites
// ---------------------------------------------------------------------------

// `spec` : modèle partiel passé à createChartSpec ; `periods` propres quand la
// question n'a de sens que sur tout l'historique (« ma meilleure année ») ou
// compare des périodes précises (« cette année contre l'an dernier »).
// `group` : section de la galerie (QUESTION_GROUPS).
const THIS_AND_LAST_YEAR = [{ kind: 'current', unit: 'year' }, { kind: 'previous' }];
const EACH_YEAR = [{ kind: 'each', unit: 'year' }];
// Source des questions Évolution : remplacée par le jeu du tableau
// (itemFromQuestion › dataset).
const EVO = 'evolution:1';
const EVO_ARCHIVED = 'evolution:1:archived';

export const QUESTION_GROUPS = Object.freeze(['overview', 'compare', 'when', 'caches', 'maps', 'challenges', 'records', 'goals', 'places', 'poses', 'poses_visitors', 'poses_caches', 'dnf', 'zone', 'zone_compare', 'zone_coverage', 'zone_popularity', 'zone_maps', 'zone_caches']);

export const QUESTIONS = Object.freeze([
    { id: 'total', group: 'overview', icon: 'ti-hash', size: 'S', spec: { groupBy: 'none', view: { chart: 'number' } } },
    { id: 'days', group: 'overview', icon: 'ti-calendar-event', size: 'S', spec: { groupBy: 'none', measure: { op: 'distinct', field: 'days' }, view: { chart: 'number' } } },
    { id: 'countries_count', group: 'overview', icon: 'ti-world', size: 'S', spec: { groupBy: 'none', measure: { op: 'distinct', field: 'country' }, view: { chart: 'number' } } },
    { id: 'by_year', group: 'overview', icon: 'ti-chart-bar', size: 'M', spec: { groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'bar', labels: true } } },
    { id: 'progress', group: 'overview', icon: 'ti-chart-line', size: 'M', spec: { groupBy: 'month', measure: { op: 'cumulative', from: 'all' }, view: { chart: 'area' } } },

    { id: 'ahead', group: 'compare', icon: 'ti-run', size: 'M', spec: { groupBy: 'day_of_year', measure: { op: 'cumulative' }, periods: THIS_AND_LAST_YEAR, view: { chart: 'line', projection: true }, compare: { toDate: false } } },
    { id: 'year_vs_last', group: 'compare', icon: 'ti-arrows-diff', size: 'M', spec: { groupBy: 'month_of_year', periods: THIS_AND_LAST_YEAR, view: { chart: 'bar' }, compare: { toDate: false } } },
    { id: 'year_delta', group: 'compare', icon: 'ti-plus-minus', size: 'M', spec: { groupBy: 'month_of_year', periods: THIS_AND_LAST_YEAR, view: { chart: 'bar' }, compare: { layout: 'delta' } } },
    { id: 'vs_previous_12', group: 'compare', icon: 'ti-scale', size: 'S', spec: { groupBy: 'none', periods: [{ kind: 'rolling', unit: 'month', count: 12 }, { kind: 'previous' }], view: { chart: 'number' } } },
    { id: 'all_years', group: 'compare', icon: 'ti-chart-arrows-vertical', size: 'L', spec: { groupBy: 'day_of_year', measure: { op: 'cumulative' }, periods: EACH_YEAR, view: { chart: 'line' }, compare: { toDate: false } } },
    { id: 'months_by_year', group: 'compare', icon: 'ti-chart-dots', size: 'L', spec: { groupBy: 'month_of_year', periods: EACH_YEAR, view: { chart: 'line' }, compare: { toDate: false } } },
    { id: 'seasons_ridge', group: 'compare', icon: 'ti-chart-area-line', size: 'L', spec: { groupBy: 'month_of_year', periods: EACH_YEAR, view: { chart: 'area', smooth: true }, compare: { layout: 'ridge', toDate: false } } },
    { id: 'types_vs_last', group: 'compare', icon: 'ti-chart-donut-2', size: 'L', spec: { groupBy: 'cache_type', periods: THIS_AND_LAST_YEAR, view: { chart: 'donut' }, compare: { layout: 'side' } } },

    { id: 'months', group: 'when', icon: 'ti-calendar-month', size: 'M', spec: { groupBy: 'month_of_year', view: { chart: 'bar' } } },
    { id: 'weekdays', group: 'when', icon: 'ti-calendar-week', size: 'M', spec: { groupBy: 'weekday', view: { chart: 'bar' } } },

    { id: 'types', group: 'caches', icon: 'ti-chart-donut', size: 'M', spec: { groupBy: 'cache_type', view: { chart: 'donut' } } },
    { id: 'types_rank', group: 'caches', icon: 'ti-trophy', size: 'L', spec: { groupBy: 'year', splitBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bump' } } },
    { id: 'dt_by_year', group: 'caches', icon: 'ti-grid-dots', size: 'L', spec: { groupBy: 'dt', periods: EACH_YEAR, view: { chart: 'heatmap' }, compare: { layout: 'side', toDate: false } } },
    { id: 'difficulty', group: 'caches', icon: 'ti-stairs-up', size: 'M', spec: { groupBy: 'difficulty', view: { chart: 'bar' } } },
    { id: 'terrain', group: 'caches', icon: 'ti-mountain', size: 'M', spec: { groupBy: 'terrain', view: { chart: 'bar' } } },
    { id: 'containers', group: 'caches', icon: 'ti-box', size: 'M', spec: { groupBy: 'container', view: { chart: 'bar' } } },
    { id: 'age', group: 'caches', icon: 'ti-hourglass', size: 'M', spec: { groupBy: 'age', view: { chart: 'bar' } } },

    { id: 'countries', group: 'places', icon: 'ti-flag', size: 'M', spec: { groupBy: 'country', view: { chart: 'bar', orientation: 'horizontal', top: 10 } } },
    { id: 'owners', group: 'places', icon: 'ti-users', size: 'M', spec: { groupBy: 'owner', view: { chart: 'bar', orientation: 'horizontal', top: 10 } } },

    // Mes poses et mes caches posées.
    { id: 'received_by_month', group: 'poses', icon: 'ti-map-pin-check', size: 'M', spec: { source: 'poses.received', groupBy: 'month', view: { chart: 'bar' } } },
    { id: 'favorites_total', group: 'poses', icon: 'ti-heart', size: 'S', spec: { source: 'poses.favorites', groupBy: 'none', view: { chart: 'number' } } },
    // Chiffres et courbes d'une fiche de cache (2026-12-13), utiles aussi
    // sur toutes les caches.
    { id: 'received_total', group: 'poses', icon: 'ti-map-pin-check', size: 'S', spec: { source: 'poses.received', groupBy: 'none', view: { chart: 'number' } } },
    { id: 'dnf_received_total', group: 'poses', icon: 'ti-mood-sad', size: 'S', spec: { source: 'poses.dnf', groupBy: 'none', view: { chart: 'number' } } },
    { id: 'received_progress', group: 'poses', icon: 'ti-chart-line', size: 'M', spec: { source: 'poses.received', groupBy: 'month', measure: { op: 'cumulative', from: 'all' }, view: { chart: 'area' } } },
    { id: 'logs_kinds', group: 'poses', icon: 'ti-chart-donut', size: 'M', spec: { source: 'poses.logs', groupBy: 'log_kind', view: { chart: 'donut' } } },
    { id: 'owned_active', group: 'poses', icon: 'ti-activity', size: 'M', spec: { source: 'owned', measure: { op: 'active' }, groupBy: 'month', periods: [{ kind: 'all' }], view: { chart: 'area' } } },
    { id: 'owned_by_year', group: 'poses', icon: 'ti-stack-2', size: 'M', spec: { source: 'owned', groupBy: 'year', splitBy: 'status', periods: [{ kind: 'all' }], view: { chart: 'bar', stack: true } } },
    { id: 'owned_lifetime', group: 'poses', icon: 'ti-hourglass-low', size: 'M', spec: { source: 'owned', groupBy: 'lifetime', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal' } } },
    { id: 'owned_map', group: 'poses', icon: 'ti-map-2', size: 'L', spec: { source: 'owned', groupBy: 'zone_subregion', periods: [{ kind: 'all' }], view: { chart: 'map' } } },
    { id: 'logs_by_kind', group: 'poses', icon: 'ti-timeline', size: 'L', spec: { source: 'poses.logs', groupBy: 'year', splitBy: 'log_kind', periods: [{ kind: 'all' }], view: { chart: 'bar', stack: true } } },
    { id: 'maintenance_by_year', group: 'poses', icon: 'ti-alert-triangle', size: 'M', spec: { source: 'poses.logs', groupBy: 'year', splitBy: 'log_kind', filters: { log_kind: ['alert', 'maintenance'] }, periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'lifeline_caches', group: 'poses', icon: 'ti-timeline', size: 'XL', height: 'L', spec: { source: 'poses.logs', groupBy: 'cache', splitBy: 'log_kind', filters: { log_kind: ['find', 'dnf', 'alert', 'maintenance'] }, periods: [{ kind: 'all' }], view: { chart: 'lifeline', top: 50 } } },
    { id: 'caches_matrix', group: 'poses', icon: 'ti-grid-dots', size: 'XL', height: 'L', spec: { source: 'poses.received', groupBy: 'month', splitBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'heatmap', top: 50 } } },
    { id: 'finds_vs_received', group: 'poses', icon: 'ti-arrows-exchange', size: 'M', spec: { source: 'finds', extraSources: ['poses.received'], groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },

    // Mes visiteurs (logs reçus sur mes caches).
    { id: 'visitors_total', group: 'poses_visitors', icon: 'ti-users', size: 'S', spec: { source: 'poses.received', measure: { op: 'distinct', field: 'finder' }, groupBy: 'none', view: { chart: 'number' } } },
    { id: 'visitors_by_year', group: 'poses_visitors', icon: 'ti-users-group', size: 'M', spec: { source: 'poses.received', measure: { op: 'distinct', field: 'finder' }, groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'visitors_new', group: 'poses_visitors', icon: 'ti-user-plus', size: 'M', spec: { source: 'poses.received', groupBy: 'year', splitBy: 'newcomer', periods: [{ kind: 'all' }], view: { chart: 'bar', stack: true } } },
    { id: 'top_finders', group: 'poses_visitors', icon: 'ti-user-heart', size: 'M', spec: { source: 'poses.received', groupBy: 'finder', view: { chart: 'bar', orientation: 'horizontal', top: 10 } } },
    { id: 'collectors', group: 'poses_visitors', icon: 'ti-trophy', size: 'M', spec: { source: 'poses.received', measure: { op: 'distinct', field: 'caches' }, groupBy: 'finder', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 10 } } },
    { id: 'loyalty', group: 'poses_visitors', icon: 'ti-users-group', size: 'M', spec: { source: 'poses.received', measure: { op: 'distinct', field: 'finder' }, groupBy: 'loyalty', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'ftf_hunters', group: 'poses_visitors', icon: 'ti-flag-3', size: 'M', spec: { source: 'poses.received', groupBy: 'finder', filters: { first_find: ['ftf'] }, periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', top: 10 } } },
    { id: 'received_weekdays', group: 'poses_visitors', icon: 'ti-calendar-week', size: 'M', spec: { source: 'poses.received', groupBy: 'weekday', view: { chart: 'bar' } } },
    { id: 'received_seasons', group: 'poses_visitors', icon: 'ti-calendar-month', size: 'M', spec: { source: 'poses.received', groupBy: 'month_of_year', view: { chart: 'bar' } } },

    // Ce que valent mes caches : popularité, difficulté ressentie, âge.
    { id: 'top_caches', group: 'poses_caches', icon: 'ti-map-pins', size: 'M', spec: { source: 'poses.received', groupBy: 'cache', view: { chart: 'bar', orientation: 'horizontal', top: 10 } } },
    { id: 'fav_rate_total', group: 'poses_caches', icon: 'ti-heart', size: 'S', spec: { source: 'poses.received', measure: { op: 'mean', field: 'fav_rate' }, groupBy: 'none', periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'fav_rate_caches', group: 'poses_caches', icon: 'ti-trophy', size: 'M', spec: { source: 'poses.received', measure: { op: 'mean', field: 'fav_rate' }, groupBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 10 } } },
    { id: 'fav_rate_types', group: 'poses_caches', icon: 'ti-category', size: 'M', spec: { source: 'poses.received', measure: { op: 'mean', field: 'fav_rate' }, groupBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value' } } },
    { id: 'dnf_rate_caches', group: 'poses_caches', icon: 'ti-mood-sad', size: 'M', spec: { source: 'poses.logs', measure: { op: 'mean', field: 'dnf_rate' }, groupBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 10 } } },
    { id: 'dnf_rate_difficulty', group: 'poses_caches', icon: 'ti-stairs-up', size: 'M', spec: { source: 'poses.logs', measure: { op: 'mean', field: 'dnf_rate' }, groupBy: 'difficulty', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'launch_caches', group: 'poses_caches', icon: 'ti-rocket', size: 'L', spec: { source: 'poses.received', measure: { op: 'launch' }, groupBy: 'months_since_pub', splitBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'line' } } },
    { id: 'launch_generations', group: 'poses_caches', icon: 'ti-trending-up', size: 'L', spec: { source: 'poses.received', measure: { op: 'launch' }, groupBy: 'months_since_pub', splitBy: 'published_year', periods: [{ kind: 'all' }], view: { chart: 'line' } } },
    { id: 'launch_types', group: 'poses_caches', icon: 'ti-chart-line', size: 'L', spec: { source: 'poses.received', measure: { op: 'launch' }, groupBy: 'months_since_pub', splitBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'line' } } },
    { id: 'ftf_delay_total', group: 'poses_caches', icon: 'ti-hourglass', size: 'S', spec: { source: 'poses.received', measure: { op: 'median', field: 'ftf_delay' }, groupBy: 'none', periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'ftf_delay_caches', group: 'poses_caches', icon: 'ti-hourglass-low', size: 'M', spec: { source: 'poses.received', measure: { op: 'mean', field: 'ftf_delay' }, groupBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 10 } } },
    { id: 'last_find_since', group: 'poses_caches', icon: 'ti-zzz', size: 'S', spec: { source: 'poses.received', measure: { op: 'since_last' }, groupBy: 'none', periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'sleeping_caches', group: 'poses_caches', icon: 'ti-calendar-time', size: 'M', spec: { source: 'poses.received', measure: { op: 'since_last' }, groupBy: 'cache', filters: { status: ['active'] }, periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 10 } } },
    { id: 'received_by_age', group: 'poses_caches', icon: 'ti-hourglass', size: 'M', spec: { source: 'poses.received', groupBy: 'age', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'received_by_generation', group: 'poses_caches', icon: 'ti-calendar-stats', size: 'M', spec: { source: 'poses.received', groupBy: 'published_year', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },

    // Mes cartes : zones colorées (chart_zones.mjs), sur tout l'historique.
    // Le niveau le plus fin s'adapte aux données : un pays sans découpage plus
    // fin y montre ses régions.
    { id: 'zones_conquest', group: 'maps', icon: 'ti-flag-3', size: 'L', spec: { groupBy: 'zone_subregion', measure: { op: 'first_day' }, periods: [{ kind: 'all' }], view: { chart: 'map' } } },
    { id: 'zones_by_year', group: 'maps', icon: 'ti-map-2', size: 'XL', spec: { groupBy: 'zone_subregion', measure: { op: 'cumulative', from: 'all' }, periods: [{ kind: 'moments', rule: 'year_end' }], view: { chart: 'map' } } },
    { id: 'zones_milestones', group: 'maps', icon: 'ti-stairs-up', size: 'XL', spec: { groupBy: 'zone_subregion', measure: { op: 'cumulative', from: 'all' }, periods: [{ kind: 'moments', rule: 'milestones' }], view: { chart: 'map' } } },
    { id: 'zones_countries', group: 'maps', icon: 'ti-world', size: 'L', spec: { groupBy: 'zone_country', periods: [{ kind: 'all' }], view: { chart: 'map' } } },
    { id: 'zones_types', group: 'maps', icon: 'ti-category', size: 'L', spec: { groupBy: 'zone_region', measure: { op: 'distinct', field: 'cache_type' }, periods: [{ kind: 'all' }], view: { chart: 'map' } } },
    { id: 'zones_dt', group: 'maps', icon: 'ti-grid-dots', size: 'L', spec: { groupBy: 'zone_region', measure: { op: 'dt_coverage' }, periods: [{ kind: 'all' }], view: { chart: 'map' } } },

    // Mes défis : grilles à remplir (chart_challenge.mjs), sur tout
    // l'historique.
    { id: 'challenge_dt', group: 'challenges', icon: 'ti-grid-dots', size: 'M', spec: { groupBy: 'dt', periods: [{ kind: 'all' }], view: { chart: 'challenge', labels: true } } },
    { id: 'challenge_calendar', group: 'challenges', icon: 'ti-calendar-month', size: 'L', spec: { groupBy: 'day_of_year', periods: [{ kind: 'all' }], view: { chart: 'challenge' } } },
    { id: 'challenge_jasmer', group: 'challenges', icon: 'ti-calendar-stats', size: 'L', spec: { groupBy: 'published_month', periods: [{ kind: 'all' }], view: { chart: 'challenge' } } },
    { id: 'challenge_months', group: 'challenges', icon: 'ti-calendar-check', size: 'M', spec: { groupBy: 'month', periods: [{ kind: 'all' }], view: { chart: 'challenge' } } },

    // Séries et records : jours datés (meilleure journée, séries, pauses).
    { id: 'best_day', group: 'records', icon: 'ti-trophy', size: 'S', spec: { groupBy: 'none', measure: { op: 'max_per_day' }, periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'streak_longest', group: 'records', icon: 'ti-flame', size: 'S', spec: { groupBy: 'none', measure: { op: 'streak' }, periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'streak_current', group: 'records', icon: 'ti-calendar-star', size: 'S', spec: { groupBy: 'none', measure: { op: 'streak', current: true }, periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'gap_longest', group: 'records', icon: 'ti-player-pause', size: 'S', spec: { groupBy: 'none', measure: { op: 'gap' }, periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'record', group: 'records', icon: 'ti-medal', size: 'M', spec: { groupBy: 'year', measure: { op: 'max_per_day' }, periods: [{ kind: 'all' }], view: { chart: 'bar', record: true } } },
    { id: 'streak_by_year', group: 'records', icon: 'ti-flame', size: 'M', spec: { groupBy: 'year', measure: { op: 'streak' }, periods: [{ kind: 'all' }], view: { chart: 'bar', record: true } } },
    { id: 'best_month', group: 'records', icon: 'ti-chart-bar', size: 'L', spec: { groupBy: 'month', periods: [{ kind: 'all' }], view: { chart: 'bar', record: true } } },

    // Objectifs et projections (chart_goal.mjs). `goal: 'next'` : le cap rond
    // au-dessus du total, posé à l'ajout (itemFromQuestion › total).
    { id: 'next_milestone', group: 'goals', icon: 'ti-target-arrow', size: 'S', goal: 'next', spec: { groupBy: 'none', periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'year_pace', group: 'goals', icon: 'ti-gauge', size: 'S', spec: { groupBy: 'none', periods: [{ kind: 'current', unit: 'year' }], view: { chart: 'number', projection: true } } },
    { id: 'year_curve', group: 'goals', icon: 'ti-chart-line', size: 'M', spec: { groupBy: 'day_of_year', measure: { op: 'cumulative' }, periods: [{ kind: 'current', unit: 'year' }], view: { chart: 'area', projection: true } } },

    // Mes DNF.
    { id: 'dnf_by_year', group: 'dnf', icon: 'ti-mood-sad', size: 'M', spec: { source: 'dnf', groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'finds_vs_dnf', group: 'dnf', icon: 'ti-scale', size: 'M', spec: { source: 'finds', extraSources: ['dnf'], groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'line' } } },

    // Évolution d'une zone.
    { id: 'evo_active_now', family: 'evolution', group: 'zone', icon: 'ti-map-pin', size: 'S', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'none', view: { chart: 'number' } } },
    { id: 'evo_active', family: 'evolution', group: 'zone', icon: 'ti-activity', size: 'M', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'month', view: { chart: 'area' } } },
    { id: 'evo_flows', family: 'evolution', group: 'zone', icon: 'ti-arrows-exchange', size: 'M', spec: { source: EVO, extraSources: [EVO_ARCHIVED], groupBy: 'year', view: { chart: 'bar' } } },
    { id: 'evo_published', family: 'evolution', group: 'zone', icon: 'ti-chart-bar', size: 'M', spec: { source: EVO, groupBy: 'year', view: { chart: 'bar' } } },
    { id: 'evo_types', family: 'evolution', group: 'zone_caches', icon: 'ti-chart-donut', size: 'M', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'cache_type', view: { chart: 'donut' } } },
    { id: 'evo_counties', family: 'evolution', group: 'zone_caches', icon: 'ti-map', size: 'M', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'county', view: { chart: 'bar', orientation: 'horizontal', top: 10 } } },
    // Cartes de la zone : caches actives par département (ou région, pays).
    { id: 'evo_zones_active', family: 'evolution', group: 'zone_maps', icon: 'ti-map-2', size: 'XL', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'zone_subregion', periods: [{ kind: 'moments', rule: 'year_end' }], view: { chart: 'map' } } },
    { id: 'evo_zones_density', family: 'evolution', group: 'zone_maps', icon: 'ti-grid-4x4', size: 'L', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'zone_subregion', periods: [{ kind: 'all' }], compare: { normalize: 'per_km2' }, view: { chart: 'map' } } },
    // Croisement avec mes trouvailles (part des caches trouvées).
    { id: 'evo_zones_coverage', family: 'evolution', group: 'zone_maps', icon: 'ti-target-arrow', size: 'L', spec: { source: EVO, measure: { op: 'found_share' }, groupBy: 'zone_subregion', periods: [{ kind: 'all' }], view: { chart: 'map' } } },
    { id: 'evo_zones_coverage_years', family: 'evolution', group: 'zone_maps', icon: 'ti-calendar-stats', size: 'XL', spec: { source: EVO, measure: { op: 'found_share' }, groupBy: 'zone_subregion', periods: [{ kind: 'moments', rule: 'year_end' }], view: { chart: 'map' } } },
    { id: 'evo_dt', family: 'evolution', group: 'zone_caches', icon: 'ti-grid-dots', size: 'M', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'dt', view: { chart: 'heatmap', labels: true } } },
    // Durée de vie, survie, âge du parc, poseurs (2026-11-29).
    { id: 'evo_survival', family: 'evolution', group: 'zone', icon: 'ti-stack-2', size: 'L', spec: { source: EVO, groupBy: 'year', splitBy: 'status', periods: [{ kind: 'all' }], view: { chart: 'bar', stack: true } } },
    { id: 'evo_park_age', family: 'evolution', group: 'zone', icon: 'ti-hourglass', size: 'M', spec: { source: EVO, measure: { op: 'active_mean', field: 'age' }, groupBy: 'month', periods: [{ kind: 'all' }], view: { chart: 'line' } } },
    { id: 'evo_lifetime', family: 'evolution', group: 'zone_caches', icon: 'ti-hourglass-low', size: 'M', spec: { source: EVO_ARCHIVED, groupBy: 'lifetime', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal' } } },
    { id: 'evo_lifetime_by_year', family: 'evolution', group: 'zone_caches', icon: 'ti-clock-hour-4', size: 'M', spec: { source: EVO_ARCHIVED, measure: { op: 'mean', field: 'lifetime' }, groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'evo_owners', family: 'evolution', group: 'zone_caches', icon: 'ti-users', size: 'M', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'owner', view: { chart: 'bar', orientation: 'horizontal', top: 10 } } },
    { id: 'evo_owners_by_year', family: 'evolution', group: 'zone', icon: 'ti-user-plus', size: 'M', spec: { source: EVO, measure: { op: 'distinct', field: 'owner' }, groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    // Comparer et records (2026-11-29). Solde net : l'écart entre
    // publications et archivages (compare.layout 'delta' de deux sources).
    { id: 'evo_net', family: 'evolution', group: 'zone_compare', icon: 'ti-plus-minus', size: 'M', spec: { source: EVO, extraSources: [EVO_ARCHIVED], groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'bar' }, compare: { layout: 'delta' } } },
    { id: 'evo_net_months', family: 'evolution', group: 'zone_compare', icon: 'ti-arrows-diff', size: 'M', spec: { source: EVO, extraSources: [EVO_ARCHIVED], groupBy: 'month', periods: [{ kind: 'rolling', unit: 'month', count: 12 }], view: { chart: 'bar' }, compare: { layout: 'delta' } } },
    { id: 'evo_published_ahead', family: 'evolution', group: 'zone_compare', icon: 'ti-run', size: 'M', spec: { source: EVO, groupBy: 'day_of_year', measure: { op: 'cumulative' }, periods: THIS_AND_LAST_YEAR, view: { chart: 'line', projection: true }, compare: { toDate: false } } },
    { id: 'evo_published_vs_last', family: 'evolution', group: 'zone_compare', icon: 'ti-chart-bar', size: 'M', spec: { source: EVO, groupBy: 'month_of_year', periods: THIS_AND_LAST_YEAR, view: { chart: 'bar' }, compare: { toDate: false } } },
    { id: 'evo_best_month', family: 'evolution', group: 'zone_compare', icon: 'ti-trophy', size: 'L', spec: { source: EVO, groupBy: 'month', periods: [{ kind: 'all' }], view: { chart: 'bar', record: true } } },
    { id: 'evo_archive_wave', family: 'evolution', group: 'zone_compare', icon: 'ti-trending-down', size: 'L', spec: { source: EVO_ARCHIVED, groupBy: 'month', periods: [{ kind: 'all' }], view: { chart: 'bar', record: true } } },
    { id: 'evo_peak', family: 'evolution', group: 'zone_compare', icon: 'ti-mountain', size: 'M', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'year', periods: [{ kind: 'all' }], view: { chart: 'bar', record: true } } },
    // Habitudes et géographie de la zone (2026-11-29, bloc 1).
    { id: 'evo_weekday', family: 'evolution', group: 'zone', icon: 'ti-calendar-week', size: 'M', spec: { source: EVO, groupBy: 'weekday', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'evo_archive_season', family: 'evolution', group: 'zone', icon: 'ti-calendar-month', size: 'M', spec: { source: EVO_ARCHIVED, groupBy: 'month_of_year', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'evo_pyramid', family: 'evolution', group: 'zone_caches', icon: 'ti-stack-3', size: 'L', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'published_year', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    // Grille des mois de publication de la zone (« Jasmer de la zone ») :
    // les mois couverts par au moins une cache du jeu.
    { id: 'evo_jasmer', family: 'evolution', group: 'zone_caches', icon: 'ti-calendar-stats', size: 'L', spec: { source: EVO, groupBy: 'published_month', periods: [{ kind: 'all' }], view: { chart: 'challenge' } } },
    // Médiane : quelques caches très anciennes ne tirent pas la durée.
    { id: 'evo_lifetime_types', family: 'evolution', group: 'zone_caches', icon: 'ti-hourglass-high', size: 'M', spec: { source: EVO_ARCHIVED, measure: { op: 'median', field: 'lifetime' }, groupBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value' } } },
    // Bloc 2 (2026-11-29) : survie, mélange des types, reste à trouver.
    { id: 'evo_survival_curves', family: 'evolution', group: 'zone', icon: 'ti-heartbeat', size: 'L', spec: { source: EVO, measure: { op: 'survival' }, groupBy: 'years_since', periods: [{ kind: 'all' }], view: { chart: 'line' } } },
    { id: 'evo_types_mix', family: 'evolution', group: 'zone', icon: 'ti-chart-histogram', size: 'L', spec: { source: EVO, groupBy: 'year', splitBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bar', stack: true }, compare: { normalize: 'share' } } },
    { id: 'evo_net_counties', family: 'evolution', group: 'zone_compare', icon: 'ti-arrows-sort', size: 'L', height: 'L', spec: { source: EVO, extraSources: [EVO_ARCHIVED], groupBy: 'county', periods: [{ kind: 'rolling', unit: 'month', count: 12 }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 50 }, compare: { layout: 'delta' } } },
    { id: 'evo_zones_new', family: 'evolution', group: 'zone_maps', icon: 'ti-map-pin-plus', size: 'L', spec: { source: EVO, groupBy: 'zone_subregion', periods: [{ kind: 'current', unit: 'year' }], view: { chart: 'map' } } },
    { id: 'evo_zones_gone', family: 'evolution', group: 'zone_maps', icon: 'ti-map-pin-minus', size: 'L', spec: { source: EVO_ARCHIVED, groupBy: 'zone_subregion', periods: [{ kind: 'current', unit: 'year' }], view: { chart: 'map' } } },
    // Popularité et terrain : relevés de l'export (format v6, 2026-11-29).
    { id: 'evo_favorites_types', family: 'evolution', group: 'zone_popularity', icon: 'ti-heart', size: 'M', spec: { source: EVO, measure: { op: 'mean', field: 'favorites' }, groupBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value' } } },
    { id: 'evo_favorites_bands', family: 'evolution', group: 'zone_popularity', icon: 'ti-hearts', size: 'M', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'favorites', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'evo_favorites_map', family: 'evolution', group: 'zone_popularity', icon: 'ti-map-heart', size: 'L', spec: { source: EVO, measure: { op: 'mean', field: 'favorites' }, groupBy: 'zone_subregion', periods: [{ kind: 'all' }], view: { chart: 'map' } } },
    { id: 'evo_popular_types', family: 'evolution', group: 'zone_popularity', icon: 'ti-users-group', size: 'M', spec: { source: EVO, measure: { op: 'mean', field: 'finds' }, groupBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value' } } },
    { id: 'evo_premium_share', family: 'evolution', group: 'zone_popularity', icon: 'ti-crown', size: 'L', spec: { source: EVO, groupBy: 'year', splitBy: 'premium', periods: [{ kind: 'all' }], view: { chart: 'bar', stack: true }, compare: { normalize: 'share' } } },
    { id: 'evo_challenge_share', family: 'evolution', group: 'zone_popularity', icon: 'ti-trophy', size: 'L', spec: { source: EVO, groupBy: 'year', splitBy: 'challenge', periods: [{ kind: 'all' }], view: { chart: 'bar', stack: true }, compare: { normalize: 'share' } } },
    { id: 'evo_elevation', family: 'evolution', group: 'zone_popularity', icon: 'ti-mountain', size: 'M', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'elevation', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'evo_elevation_map', family: 'evolution', group: 'zone_popularity', icon: 'ti-map-2', size: 'L', spec: { source: EVO, measure: { op: 'mean', field: 'elevation' }, groupBy: 'zone_subregion', periods: [{ kind: 'all' }], view: { chart: 'map' } } },
    { id: 'evo_highest', family: 'evolution', group: 'zone_popularity', icon: 'ti-arrow-big-up-lines', size: 'S', spec: { source: EVO, measure: { op: 'max', field: 'elevation' }, groupBy: 'none', periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    // Classements de caches (dimension `cache`, 2026-12) : une ligne par
    // cache dans la table, le maximum est son relevé — le nom affiché vient
    // de cacheNames (colonne `name` du format v7).
    { id: 'evo_top_favorite_caches', family: 'evolution', group: 'zone_popularity', icon: 'ti-heart-filled', size: 'M', spec: { source: EVO, measure: { op: 'max', field: 'favorites' }, groupBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 10 } } },
    { id: 'evo_top_found_caches', family: 'evolution', group: 'zone_popularity', icon: 'ti-users-group', size: 'M', spec: { source: EVO, measure: { op: 'max', field: 'finds' }, groupBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 10 } } },
    { id: 'evo_highest_caches', family: 'evolution', group: 'zone_popularity', icon: 'ti-arrow-big-up-lines', size: 'M', spec: { source: EVO, measure: { op: 'max', field: 'elevation' }, groupBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 10 } } },
    // Fraîcheur et qualité (lot 3, 2026-12 — PF% et dernière trouvaille du
    // format v8) : endormies = actives sans trouvaille depuis le plus
    // longtemps (jamais trouvée : depuis sa publication).
    { id: 'evo_sleeping_caches', family: 'evolution', group: 'zone_caches', icon: 'ti-zzz', size: 'M', spec: { source: EVO, measure: { op: 'since_last' }, groupBy: 'cache', filters: { status: ['active'] }, periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 10 } } },
    { id: 'evo_favpercent_types', family: 'evolution', group: 'zone_popularity', icon: 'ti-percentage', size: 'M', spec: { source: EVO, measure: { op: 'mean', field: 'fav_percent' }, groupBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value' } } },
    { id: 'evo_favpercent_bands', family: 'evolution', group: 'zone_popularity', icon: 'ti-chart-histogram', size: 'M', spec: { source: EVO, measure: { op: 'active' }, groupBy: 'fav_percent', periods: [{ kind: 'all' }], view: { chart: 'bar' } } },
    { id: 'evo_favpercent_map', family: 'evolution', group: 'zone_popularity', icon: 'ti-map-star', size: 'L', spec: { source: EVO, measure: { op: 'mean', field: 'fav_percent' }, groupBy: 'zone_subregion', periods: [{ kind: 'all' }], view: { chart: 'map' } } },
    // Ma couverture : la part trouvée hors carte (chart_query.mjs › foundShareAt).
    { id: 'evo_coverage_now', family: 'evolution', group: 'zone_coverage', icon: 'ti-target-arrow', size: 'S', spec: { source: EVO, measure: { op: 'found_share' }, groupBy: 'none', periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'evo_coverage_curve', family: 'evolution', group: 'zone_coverage', icon: 'ti-chart-line', size: 'M', spec: { source: EVO, measure: { op: 'found_share' }, groupBy: 'month', periods: [{ kind: 'all' }], view: { chart: 'area' } } },
    { id: 'evo_coverage_types', family: 'evolution', group: 'zone_coverage', icon: 'ti-category', size: 'M', spec: { source: EVO, measure: { op: 'found_share' }, groupBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal' } } },
    { id: 'evo_unfound_now', family: 'evolution', group: 'zone_coverage', icon: 'ti-search', size: 'S', spec: { source: EVO, measure: { op: 'unfound' }, groupBy: 'none', periods: [{ kind: 'all' }], view: { chart: 'number' } } },
    { id: 'evo_unfound_types', family: 'evolution', group: 'zone_coverage', icon: 'ti-list-search', size: 'M', spec: { source: EVO, measure: { op: 'unfound' }, groupBy: 'cache_type', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value' } } },
    { id: 'evo_unfound_counties', family: 'evolution', group: 'zone_coverage', icon: 'ti-map-search', size: 'L', height: 'L', spec: { source: EVO, measure: { op: 'unfound' }, groupBy: 'county', periods: [{ kind: 'all' }], view: { chart: 'bar', orientation: 'horizontal', sort: 'value', top: 50 } } },
    { id: 'evo_unfound_dt', family: 'evolution', group: 'zone_coverage', icon: 'ti-grid-dots', size: 'M', spec: { source: EVO, measure: { op: 'unfound' }, groupBy: 'dt', periods: [{ kind: 'all' }], view: { chart: 'heatmap', labels: true } } },
    { id: 'evo_coverage_dt', family: 'evolution', group: 'zone_coverage', icon: 'ti-grid-dots', size: 'M', spec: { source: EVO, measure: { op: 'found_share' }, groupBy: 'dt', periods: [{ kind: 'all' }], view: { chart: 'heatmap', labels: true } } },
]);

// Famille d'une question (personnelle par défaut).
export const questionFamily = (question) => question.family || 'personal';

// Tableau de bord de la première visite, et d'un nouveau tableau Évolution.
export const DEFAULT_QUESTIONS = Object.freeze(['total', 'days', 'countries_count', 'by_year', 'progress', 'ahead', 'types', 'months']);
// Tableau « Mes poses » tout prêt (fenêtre « Nouveau tableau de bord ») :
// chiffres clés, activité, frise, caches endormies, visiteurs, démarrage.
// Ordre choisi pour remplir les rangées de 12 colonnes (SIZE_COLUMNS) :
// S S S · M M · XL · M M · L (la tuile « Ajouter » prend le reste).
export const DEFAULT_POSES_QUESTIONS = Object.freeze([
    'visitors_total', 'fav_rate_total', 'ftf_delay_total',
    'received_by_month', 'visitors_new',
    'lifeline_caches',
    'sleeping_caches', 'top_finders',
    'launch_caches',
]);
// Fiche d'une cache (« Une de mes caches ») : chiffres clés, frise, rythme,
// logs, saisons, visiteurs — tous filtrés par la cache choisie (`focus`).
// Rangées pleines de 12 colonnes : S S S · S S S · XL · M M · M M · M M ·
// M M. Une entrée objet change la taille ou la hauteur de la question (la
// frise d'une seule cache n'a pas besoin de la grande hauteur).
export const CACHE_SHEET_QUESTIONS = Object.freeze([
    'received_total', 'dnf_received_total', 'favorites_total',
    'fav_rate_total', 'ftf_delay_total', 'last_find_since',
    Object.freeze({ id: 'lifeline_caches', height: 'M' }),
    'received_by_month', 'received_progress',
    'logs_kinds', Object.freeze({ id: 'logs_by_kind', size: 'M' }),
    'received_seasons', 'received_weekdays',
    'visitors_new', 'top_finders',
]);
export const DEFAULT_EVOLUTION_QUESTIONS = Object.freeze(['evo_active_now', 'evo_active', 'evo_flows', 'evo_types', 'evo_counties']);

export function questionById(id) {
    return QUESTIONS.find((q) => q.id === id) || null;
}

// Nouvel élément depuis une question (titre laissé vide : le titre par
// défaut suit la mesure et le regroupement ; celui de la question est posé
// par l'appelant, qui a la traduction).
export function itemFromQuestion(id, { newId = newChartId, title = '', dataset = null, total = 0 } = {}) {
    const question = questionById(id);
    if (!question) return null;
    const goal = question.goal === 'next' ? { value: nextMilestone(total) } : question.spec.goal;
    let spec = createChartSpec({ ...question.spec, title, goal }, newId);
    if (questionFamily(question) === 'evolution') {
        if (!dataset) return null;
        spec = { ...rebindEvolution(spec, dataset), id: spec.id };
    }
    return { size: question.size, height: question.height || 'M', spec };
}

// Ce qu'un graphique montre, sans ce qui l'habille (identifiant, titre,
// couleurs, étiquettes, taille…) : une question de la galerie est « déjà
// dans le tableau » quand un graphique a la même. Un graphique retouché
// (autre mesure, autre forme…) n'est plus la question.
function questionSignature(spec) {
    return JSON.stringify([
        spec.source, spec.extraSources || [], spec.measure, spec.groupBy, spec.splitBy,
        spec.periods, spec.filters, spec.view.chart, spec.compare.layout,
        // Un objectif fait une autre question (« Mon prochain cap ») ; sa
        // valeur, elle, suit le total du moment.
        Boolean(spec.goal),
    ]);
}

// Questions dont le tableau contient déjà le graphique (repère de la
// galerie). `itemOf(id)` : l'élément que la galerie ajouterait.
export function questionsInDashboard(dashboard, itemOf) {
    const present = new Set(dashboard.items.map((item) => questionSignature(item.spec)));
    const out = new Set();
    for (const question of QUESTIONS) {
        const item = itemOf(question.id);
        if (item && present.has(questionSignature(item.spec))) out.add(question.id);
    }
    return out;
}

// Nouveau tableau : personnel (questions de départ) ou Évolution d'un jeu.
// `withCharts: false` : vide.
// `template: 'poses'` : un tableau personnel commencé sur Mes poses.
// `template: 'cache'` : la fiche d'une cache (`focus`, codes de `caches`).
export function defaultDashboard({
    newId = newChartId, name = '', titleOf = () => '', kind = 'personal', dataset = null, withCharts = true, template = null,
    caches = [],
} = {}) {
    const evolution = kind === 'evolution' && Number.isInteger(dataset) && dataset >= 1;
    const sheet = !evolution && template === 'cache';
    const personal = sheet ? CACHE_SHEET_QUESTIONS : (template === 'poses' ? DEFAULT_POSES_QUESTIONS : DEFAULT_QUESTIONS);
    const questions = withCharts ? (evolution ? DEFAULT_EVOLUTION_QUESTIONS : personal) : [];
    const items = questions.map((entry) => {
        const { id, size, height } = typeof entry === 'string' ? { id: entry } : entry;
        const item = itemFromQuestion(id, { newId, title: titleOf(id), dataset });
        if (!item) return null;
        return { ...item, size: size || item.size, height: height || item.height };
    }).filter(Boolean);
    return {
        id: newId(),
        name,
        kind: evolution ? 'evolution' : 'personal',
        dataset: evolution ? dataset : null,
        period: { ...DEFAULT_PERIOD },
        filters: {},
        theme: null,
        ...(sheet ? { focus: normalizeFocus({ caches }) } : {}),
        items,
    };
}

// Sources proposées dans un tableau : les siennes, jamais celles de l'autre
// famille.
export function dashboardSources(dashboard) {
    if (dashboard?.kind === 'evolution' && dashboard.dataset) {
        return [evolutionSource(dashboard.dataset), evolutionSource(dashboard.dataset, { archived: true })];
    }
    return ['finds', 'dnf', 'owned', 'poses.received', 'poses.dnf', 'poses.favorites', 'poses.logs'];
}

// La description respecte-t-elle la famille du tableau ?
export function specFitsDashboard(spec, dashboard) {
    const allowed = new Set(dashboardSources(dashboard));
    return chartSources(spec).every((s) => allowed.has(s));
}

export { isEvolutionSource };

export function defaultDocument(options = {}) {
    const dashboard = defaultDashboard(options);
    return { v: DASHBOARDS_VERSION, active: dashboard.id, dashboards: [dashboard], themes: [], theme: null };
}

// ---------------------------------------------------------------------------
// Périodes proposées dans les menus
// ---------------------------------------------------------------------------

// Toutes les données, les 12 derniers mois, l'année et le mois en cours
// (relatifs : ils suivent le calendrier), puis chaque année passée des
// données, de la plus récente à la plus ancienne.
export function periodChoices(extent, today) {
    const current = ymdOfDay(today).y;
    const choices = [
        { kind: 'all' },
        { kind: 'rolling', unit: 'month', count: 12 },
        { kind: 'current', unit: 'year' },
        { kind: 'current', unit: 'month' },
    ];
    if (extent) {
        const first = ymdOfDay(extent.first).y;
        const last = Math.min(ymdOfDay(extent.last).y, current - 1);
        for (let y = last; y >= first; y--) choices.push({ kind: 'year', year: y });
    }
    return choices;
}

// Périodes d'un graphique (éditeur) : celles du tableau de bord, plus
// « chaque année / chaque mois » (une série par année ou mois des données).
export function chartPeriodChoices(extent, today) {
    return [...periodChoices(extent, today), { kind: 'each', unit: 'year' }, { kind: 'each', unit: 'month' }];
}

// Bornes de « chaque année / chaque mois » (menus « de … à … » de
// l'éditeur) : les années, ou les mois, des données, de la plus ancienne à
// la plus récente. Valeur 'AAAA' ou 'AAAA-MM' ; la période garde des dates
// (from / to, chart_spec.mjs).
export function eachBoundValues(unit, extent) {
    if (!extent) return [];
    const a = ymdOfDay(extent.first);
    const b = ymdOfDay(extent.last);
    const out = [];
    if (unit === 'month') {
        for (let i = a.y * 12 + a.m - 1; i <= b.y * 12 + b.m - 1; i++) {
            out.push(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`);
        }
    } else {
        for (let y = a.y; y <= b.y; y++) out.push(String(y));
    }
    return out;
}

// Valeur d'un menu de bornes → date : début (`from`) ou fin (`to`) de
// l'année ou du mois. Une année vaut pour les deux unités (passer de
// « chaque année » à « chaque mois » garde les bornes). '' → null.
export function eachBoundDate(value, edge) {
    const match = /^(\d{4})(?:-(\d{2}))?$/.exec(value || '');
    if (!match) return null;
    const y = Number(match[1]);
    const m = match[2] ? Number(match[2]) : null;
    if (edge === 'from') return `${match[1]}-${m ? match[2] : '01'}-01`;
    const month = m || 12;
    const last = new Date(Date.UTC(y, month, 0)).getUTCDate();
    return `${match[1]}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

// Date d'une borne → valeur du menu selon l'unité ('' sans borne).
export function eachBoundValue(ymd, unit) {
    return typeof ymd === 'string' && ymd.length >= 7 ? ymd.slice(0, unit === 'month' ? 7 : 4) : '';
}

// Période « chaque … » avec les bornes choisies (valeurs des menus).
export function withEachBounds(period, fromValue, toValue) {
    if (period?.kind !== 'each') return period;
    const { from: _from, to: _to, ...rest } = period;
    // Inversées : remises dans l'ordre AVANT d'en faire un début et une fin
    // (« de 2020 à 2015 » = de début 2015 à fin 2020).
    const [lo, hi] = fromValue && toValue && fromValue > toValue ? [toValue, fromValue] : [fromValue, toValue];
    const from = eachBoundDate(lo, 'from');
    const to = eachBoundDate(hi, 'to');
    return normalizePeriod({ ...rest, ...(from ? { from } : {}), ...(to ? { to } : {}) });
}

// Années (ou mois) proposés d'office quand on choisit « Années choisies… » :
// les trois dernières des données.
export const PICKED_DEFAULT_COUNT = 3;
export function pickedDefaults(unit, extent) {
    return eachBoundValues(unit, extent).slice(-PICKED_DEFAULT_COUNT);
}

// Périodes « comparé à » : la période précédente d'abord (la plus courante),
// puis les mêmes que pour le graphique.
export function comparePeriodChoices(extent, today) {
    return [{ kind: 'previous' }, ...chartPeriodChoices(extent, today)];
}

// Une période sans son libellé, comparable (normalisée : même ordre de clés).
function periodKey(period) {
    const { label: _label, ...rest } = normalizePeriod(period) || {};
    return JSON.stringify(rest);
}

// Comparaisons sans effet, retirées à l'ouverture de l'éditeur : « la
// période précédente » qui ne précède rien — après « Toute la période » (sans
// pas), ou à la suite d'une autre restée vide. Chaînées derrière une période
// datée, elles remontent le temps (2026 → 2025 → 2024) et restent. Rend la
// liste d'origine quand rien n'est retiré.
export function withoutVoidCompares(spec, dashboard, { extent = null, today }) {
    if (!Array.isArray(spec.periods) || spec.periods.length < 2) return spec.periods;
    const yields = periodYields(effectiveQueryOptions(spec, dashboard).periods, { extent, today });
    const kept = spec.periods.filter((period, i) => i === 0 || period.kind !== 'previous' || yields[i] > 0);
    return kept.length === spec.periods.length ? spec.periods : kept;
}

// Période ajoutée par « Comparer à une autre période » : la précédente de la
// dernière de la liste quand elle existe (2026 → 2025 → 2024…), sinon la
// première des propositions du menu qui donne quelque chose et n'est pas
// déjà dans la liste — sept clics sur « Toute la période » posaient sept
// « période précédente » vides. null : rien de plus à proposer.
export function nextComparePeriod(spec, dashboard, { extent = null, today }) {
    // Lancement et survie ne comparent pas de périodes (chart_spec.mjs ›
    // normalizeChartSpec n'en garde qu'une) : rien à ajouter.
    if (['launch', 'survival'].includes(spec.measure?.op)) return null;
    const periods = Array.isArray(spec.periods) ? spec.periods : [{ kind: 'dashboard' }];
    const effective = effectiveQueryOptions({ ...spec, periods }, dashboard).periods;
    const yields = (candidate) => periodYields([...effective, candidate], { extent, today }).at(-1) > 0;
    const previous = { kind: 'previous' };
    if (yields(previous)) return previous;
    const used = new Set([...periods, ...effective].map(periodKey));
    return chartPeriodChoices(extent, today).find((choice) => !used.has(periodKey(choice)) && yields(choice)) || null;
}

// Valeur stable d'une période pour un <select> (null = héritée).
export function periodValue(period) {
    return period ? JSON.stringify(period) : '';
}

export function periodOfValue(value) {
    if (!value) return null;
    try {
        return normalizePeriod(JSON.parse(value));
    } catch (_) {
        return null;
    }
}


// ---------------------------------------------------------------------------
// Partager un tableau de bord (fichier JSON)
// ---------------------------------------------------------------------------

export const DASHBOARD_FILE_FORMAT = 'mygcflow-dashboard';
export const DASHBOARD_FILE_VERSION = 1;

// Contenu du fichier d'export : le tableau sans ses identifiants, et pour un
// tableau Évolution le NOM de son jeu (l'identifiant ne veut rien dire sur
// une autre installation). Ses couleurs propres voyagent : un thème fourni
// par son nom, un thème personnel en entier (`themes` : ceux du document).
// Un tableau qui suit le thème de la page prendra celui du destinataire.
export function exportDashboard(dashboard, { datasetName = null, themes = [] } = {}) {
    const body = {
        name: dashboard.name,
        kind: dashboard.kind,
        period: dashboard.period,
        filters: dashboard.filters,
        ...(dashboard.focus ? { focus: dashboard.focus } : {}),
        items: dashboard.items.map((item) => ({ size: item.size, height: item.height, spec: { ...item.spec, id: undefined } })),
    };
    const theme = dashboard.theme ? findTheme(themes, dashboard.theme) : null;
    if (theme) body.theme = theme.builtin ? theme.id : exportTheme(theme);
    if (dashboard.kind === 'evolution') body.datasetName = datasetName || '';
    return { format: DASHBOARD_FILE_FORMAT, v: DASHBOARD_FILE_VERSION, dashboard: JSON.parse(JSON.stringify(body)) };
}

// Fichier lu → { dashboard, themes, warning } ou { error }. Identifiants
// neufs ; un tableau Évolution est rattaché au jeu de même nom, sinon au
// premier jeu (warning: 'dataset-guessed'), et refusé sans aucun jeu
// (error: 'no-dataset'). La barrière s'applique comme à la lecture du
// document (normalizeDashboard). Un thème personnel reçu rejoint `themes`
// (ceux du document ; un thème identique est réutilisé) : la liste
// renvoyée remplace celle du document.
export function importDashboard(raw, { newId = newChartId, datasets = [], defaultName = '', themes = [], themeName = '' } = {}) {
    if (!isObject(raw) || raw.format !== DASHBOARD_FILE_FORMAT || !isObject(raw.dashboard)) {
        return { error: 'not-a-dashboard' };
    }
    if (!Number.isInteger(raw.v) || raw.v < 1 || raw.v > DASHBOARD_FILE_VERSION) return { error: 'unknown-version' };
    const source = raw.dashboard;
    let dataset = null;
    let warning = null;
    if (source.kind === 'evolution') {
        if (!datasets.length) return { error: 'no-dataset' };
        const byName = datasets.find((d) => d.name === source.datasetName);
        dataset = (byName || datasets[0]).id;
        if (!byName) warning = 'dataset-guessed';
    }
    const items = (Array.isArray(source.items) ? source.items : [])
        .filter(isObject)
        .map((item) => ({ ...item, spec: isObject(item.spec) ? { ...item.spec, id: undefined } : item.spec }));
    let themeId = null;
    let nextThemes = themes;
    if (typeof source.theme === 'string' && isBuiltinTheme(source.theme)) {
        themeId = source.theme;
    } else if (isObject(source.theme)) {
        ({ themes: nextThemes, id: themeId } = adoptTheme(themes, source.theme, { newId, defaultName: themeName }));
    }
    const dashboard = normalizeDashboard({ ...source, id: undefined, dataset, items, theme: themeId }, { newId, defaultName });
    return { dashboard, themes: nextThemes, warning };
}

// Copie d'un tableau : identifiants neufs (tableau et graphiques).
export function duplicateDashboard(dashboard, { newId = newChartId, name = '' } = {}) {
    const copy = structuredClone(dashboard);
    copy.id = undefined;
    copy.name = name || dashboard.name;
    copy.items = copy.items.map((item) => ({ ...item, spec: { ...item.spec, id: undefined } }));
    return normalizeDashboard(copy, { newId });
}
