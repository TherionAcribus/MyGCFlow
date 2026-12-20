// Description d'un graphique de la page Statistiques — format versionné,
// normalisation et règles de compatibilité. Module pur (ni DOM ni ECharts),
// testé par tests/js/chart_spec.test.mjs.
//
// Toute l'interface (questions toutes faites, phrase à compléter, réglages
// avancés) édite cet objet ; le moteur (chart_query.mjs, lot 1) le transforme
// en séries, l'adaptateur (chart_echarts.mjs) en options ECharts. Plan :
// MyGCFlow_Plan_Statistiques.md, § 2.
//
// Exemple :
//   {
//     v: 1, id: 'a3f09c12', title: '',
//     source: 'finds',
//     measure: { op: 'count' },
//     groupBy: 'month_of_year', splitBy: null,
//     filters: null,                       // null = ceux du tableau de bord
//     periods: [{ kind: 'year', year: 2025 }, { kind: 'year', year: 2024 }],
//     compare: { layout: 'overlay', align: 'calendar', normalize: 'none', toDate: true, highlight: false },
//     view: { chart: 'bar', orientation: 'vertical', stack: false, palette: 'auto',
//             labels: false, log: false, top: 12, sort: 'natural', smooth: false },
//   }
//
// La normalisation rend TOUJOURS une description utilisable : valeur
// inconnue → défaut, combinaison impossible → réparée (graphique, mesure,
// regroupement, alignement compatibles). Seule exception : une version plus
// récente que celle du module (`v` > CHART_SPEC_VERSION) donne null — on ne
// devine pas un format futur, l'appelant garde l'original intact.
//
// Tuile image (`view.chart: 'image'`, image_tile.mjs) : même format, mais
// seuls `id`, `title` (la légende) et `view.image` comptent — les autres
// champs gardent leurs valeurs par défaut, pour que le code commun
// (cartes, déplacements, signatures) les lise sans cas particulier.

import { parseYmd } from './stats_model.mjs';
import { isImageSpec, normalizeImageView } from './image_tile.mjs';
import { GRID_DEFAULT_SIZE, normalizeGridSize } from './zone_grid.mjs';

export const CHART_SPEC_VERSION = 1;

// ---------------------------------------------------------------------------
// Vocabulaire
// ---------------------------------------------------------------------------

// Sources, en deux familles étanches :
//   personal   les données du joueur — trouvailles, DNF, caches posées
//              (page Mes Géocaches) et logs reçus sur ses caches (Mes
//              poses) ; elles se comparent entre elles ;
//   evolution  un jeu CSV de la page Évolution : « evolution:<id> » (caches
//              publiées) et « evolution:<id>:archived » (caches archivées).
//              Toutes les caches d'une zone, rien à voir avec le joueur :
//              jamais mêlées aux sources personnelles, ni à un autre jeu.
export const CHART_SOURCES = Object.freeze([
    'finds',            // mes trouvailles (page Mes Géocaches)
    'dnf',              // mes DNF
    'owned',            // mes caches posées (étapes du poseur)
    'poses.received',   // trouvailles reçues sur mes caches posées
    'poses.dnf',        // DNF reçus
    'poses.favorites',  // favoris reçus
    'poses.logs',       // tous les logs de mes caches (types : log_kind)
]);
export const SOURCE_FAMILIES = Object.freeze(['personal', 'evolution']);
const EVOLUTION_SOURCE_RE = /^evolution:([1-9][0-9]{0,9})(:archived)?$/;
export const MAX_EXTRA_SOURCES = 3;

export function isChartSource(value) {
    return typeof value === 'string'
        && (CHART_SOURCES.includes(value) || EVOLUTION_SOURCE_RE.test(value));
}

export function isEvolutionSource(value) {
    return typeof value === 'string' && EVOLUTION_SOURCE_RE.test(value);
}

export function sourceFamily(source) {
    return isEvolutionSource(source) ? 'evolution' : 'personal';
}

// Jeu Évolution d'une source (nombre), ou null.
export function evolutionDatasetOf(source) {
    const match = typeof source === 'string' ? EVOLUTION_SOURCE_RE.exec(source) : null;
    return match ? Number(match[1]) : null;
}

export function evolutionSource(datasetId, { archived = false } = {}) {
    return 'evolution:' + datasetId + (archived ? ':archived' : '');
}

// Deux sources peuvent-elles partager un graphique ? Même famille et, pour
// Évolution, même jeu.
export function sameSourceGroup(a, b) {
    if (sourceFamily(a) !== sourceFamily(b)) return false;
    return sourceFamily(a) === 'personal' || evolutionDatasetOf(a) === evolutionDatasetOf(b);
}

// Mesures. « Flux » : comptées dans chaque intervalle. « Stock » : valeur
// lue en fin d'intervalle (cumul, caches vivantes).
export const MEASURE_OPS = Object.freeze(['count', 'distinct', 'mean', 'median', 'sum', 'max', 'max_per_day', 'streak', 'gap', 'cumulative', 'active', 'active_mean', 'dt_coverage', 'first_day', 'found_share', 'unfound', 'survival', 'launch', 'since_last']);
// `sum` : total d'un relevé de l'export (points favoris, trouvailles) ;
// `max` : sa plus grande valeur (altitude la plus haute…) — jeux Évolution.
// `median` : comme `mean` (mêmes champs), la valeur du milieu — une durée de
// vie n'est pas faussée par quelques caches très anciennes.
// `unfound` : caches en place à la date que je n'ai pas trouvées (le
// complément de `found_share`, mêmes règles) — un stock qui s'additionne.
// `survival` : part d'une génération (année de pose) encore en place N ans
// après la pose ; axe `years_since`, une courbe par génération
// (chart_query.mjs › survivalQuery).
// `launch` : courbe de lancement — les logs cumulés de chaque cache depuis sa
// publication (axe `weeks_since_pub` ou `months_since_pub`), en moyenne par
// cache dans chaque série (une série par cache, par type, par année de
// pose…) ; Mes poses seulement (chart_query.mjs › launchQuery).
// `since_last` : jours écoulés depuis la dernière ligne de chaque case (la
// dernière trouvaille d'une cache : les caches « endormies »), jusqu'à la
// fin de la période — aujourd'hui pour « toute la période ».
// Records datés : la valeur d'une case vient de jours précis (la meilleure
// journée, la plus longue série de jours consécutifs avec une trouvaille,
// la plus longue pause entre deux) — le résultat garde ces dates.
export const RECORD_OPS = Object.freeze(['max_per_day', 'streak', 'gap']);
// `found_share` (part des caches d'un jeu Évolution que j'ai trouvées) est
// aussi un stock : lue à la fin de chaque case, sur une carte comme en
// chiffre clé, courbe ou barres par catégorie.
export const STOCK_OPS = Object.freeze(['cumulative', 'active', 'active_mean', 'found_share', 'unfound']);
// Moyenne sur les caches actives à la date (`active_mean`, mêmes sources que
// « caches actives ») : leur âge (jour lu − jour de pose : l'âge du parc),
// leur difficulté, leur terrain. Une moyenne ne s'additionne pas : ni anneau,
// ni empilement, ni pourcentage.
export const ACTIVE_MEAN_FIELDS = Object.freeze(['age', 'difficulty', 'terrain']);
// Mesures propres aux cartes par zones (zone_model.mjs) : combinaisons D/T
// différentes (sur 81) et jour de la première ligne de la zone (la
// « conquête »).
export const ZONE_ONLY_OPS = Object.freeze(['dt_coverage', 'first_day']);
// `found_share` : part des caches d'un jeu Évolution que j'ai trouvées
// (croisement avec mes trouvailles) — sur une carte (zone_model.mjs ›
// createShareState) depuis le lot 6 des zones, partout depuis le
// 2026-11-29 (chart_query.mjs › foundShareAt).
// Base de la part trouvée : caches actives à la date (défaut), ou toutes
// celles apparues jusque-là (`all`).
export const FOUND_SHARE_BASES = Object.freeze(['active', 'all']);
// `days` = jours avec au moins un événement ; `finder` = visiteurs
// différents (Mes poses).
export const DISTINCT_FIELDS = Object.freeze(['caches', 'days', 'cache_type', 'country', 'state', 'owner', 'finder', 'county']);
// `lifetime` : durée de vie des caches archivées, de la pose à l'archivage
// (jeux Évolution, mes caches posées).
// `favorites`, `finds`, `elevation` : relevés d'un export Évolution (format
// v6 ; valeurs du jour de l'export).
// Taux (en %, moyenne d'un indicateur 0 / 100 par ligne — chart_query.mjs ›
// meanAccessor) : `fav_rate`, part des trouvailles reçues qui portent un
// point favori ; `dnf_rate`, part des DNF parmi les trouvailles et DNF
// reçus (les autres logs ne comptent pas).
export const RATE_FIELDS = Object.freeze(['fav_rate', 'dnf_rate']);
// `ftf_delay` : jours entre la publication d'une cache et sa première
// trouvaille (lu sur la ligne de cette trouvaille, `first_find` = « ftf »).
export const MEAN_FIELDS = Object.freeze(['difficulty', 'terrain', 'age', 'lifetime', 'favorites', 'finds', 'elevation', 'fav_percent', ...RATE_FIELDS, 'ftf_delay']);
export const SUM_FIELDS = Object.freeze(['favorites', 'finds']);
export const MAX_FIELDS = Object.freeze(['elevation', 'favorites', 'finds', 'fav_percent']);
// Champ → dimension dont la source doit disposer pour le proposer.
const FIELD_DIMENSION = Object.freeze({ age: 'age', lifetime: 'lifetime', favorites: 'favorites', finds: 'favorites', elevation: 'elevation', fav_percent: 'fav_percent' });
// Courbes de lancement : les logs de Mes poses (chaque ligne porte le jour
// de publication de sa cache).
const launchAllowed = (source) => String(source).startsWith('poses.');
// Axes et découpages d'une courbe de lancement : l'écart à la publication,
// et des propriétés de la CACHE (pas du log : ni visiteur, ni âge au log).
export const LAUNCH_DIMENSIONS = Object.freeze(['weeks_since_pub', 'months_since_pub']);
export const LAUNCH_SPLITS = Object.freeze(['cache', 'cache_type', 'container', 'difficulty', 'terrain',
    'country', 'state', 'published_year', 'status']);
// Taux → sources qui portent l'indicateur (une médiane d'un 0 / 100 ne dit
// rien : moyenne seulement).
// Même règle pour le délai avant le premier trouveur (sur les trouvailles).
const RATE_SOURCES = Object.freeze({
    fav_rate: Object.freeze(['poses.received', 'poses.logs']),
    dnf_rate: Object.freeze(['poses.logs']),
    ftf_delay: Object.freeze(['poses.received', 'poses.logs']),
});
export const isRateField = (field) => RATE_FIELDS.includes(field);
// « Caches actives à la date » n'a de sens que pour un ensemble qui naît et
// meurt : caches posées et caches publiées d'un jeu Évolution.
function activeAllowed(source) {
    return source === 'owned' || (isEvolutionSource(source) && !source.endsWith(':archived'));
}
// Part trouvée : les caches publiées d'un jeu Évolution, croisées avec mes
// trouvailles.
function foundShareAllowed(source) {
    return isEvolutionSource(source) && !source.endsWith(':archived');
}

// Dimensions (axe des graphiques, ou découpage en séries).
export const TIME_DIMENSIONS = Object.freeze(['year', 'quarter', 'month', 'week', 'day']);
// Cycliques : indépendantes de l'année — faites pour comparer des périodes.
// Pas d'heure : l'import GPX pose une heure de trouvaille factice (19 h / 20 h
// UTC, bdd.py), qui ne dit rien de l'heure réelle.
export const CYCLIC_DIMENSIONS = Object.freeze(['month_of_year', 'week_of_year', 'day_of_year', 'weekday']);
// `cache` : la cache posée visitée, `finder` : le visiteur, `log_kind` : le
// type de log, `newcomer` : premier log du visiteur dans la source ou non
// (Mes poses) ;
// `county` : le département (jeux Évolution) ; `lifetime` : durée de vie,
// de la pose à l'archivage (mêmes tranches que `age`, plus « encore
// active ») ; `status` : encore active ou archivée au dernier export —
// croisé avec l'année de publication, ce qui reste de chaque année.
export const CATEGORY_DIMENSIONS = Object.freeze([
    'cache_type', 'container', 'difficulty', 'terrain', 'dt', 'country', 'state',
    'owner', 'attribute', 'age', 'published_year', 'published_month', 'cache', 'finder', 'county',
    'lifetime', 'status', 'years_since', 'log_kind', 'newcomer', 'first_find', 'loyalty', ...LAUNCH_DIMENSIONS,
    // Relevés de l'export Évolution : Premium, défi (oui / non), tranches
    // d'altitude et de points favoris.
    'premium', 'challenge', 'elevation', 'favorites', 'fav_percent',
]);
// Zones géographiques (zones.py, colonnes zone_* des tables) : seulement
// dessinées en carte (`map`), jamais en 2ᵉ dimension. Plan :
// MyGCFlow_Plan_Carte_Zones.md.
// `zone_grid` : cases hexagonales calculées sur les coordonnées
// (zone_grid.mjs), taille dans view.map.gridSize.
export const ZONE_DIMENSIONS = Object.freeze(['zone_country', 'zone_region', 'zone_subregion', 'zone_grid']);
// Catégories ordonnées : une courbe y a un sens.
// `years_since` : années depuis la pose (0, 1, 2…), l'axe des courbes de
// survie — seulement pour la mesure `survival`.
export const ORDINAL_CATEGORIES = Object.freeze(['difficulty', 'terrain', 'age', 'published_year', 'lifetime', 'years_since', 'elevation', 'favorites', 'fav_percent', 'loyalty', ...LAUNCH_DIMENSIONS]);
// Catégories à domaine fixe (tranches, états) : toutes leurs valeurs, dans
// leur ordre, jamais de top N ni d'« Autres » — sur l'axe comme en séries.
export const FIXED_CATEGORIES = Object.freeze(['difficulty', 'terrain', 'age', 'lifetime', 'status', 'years_since',
    'premium', 'challenge', 'elevation', 'favorites', 'fav_percent', 'newcomer', 'first_find', 'loyalty']);
// Clés propres : durée de vie d'une cache encore active, statuts.
export const STILL_ACTIVE_KEY = 'alive';
export const STATUS_KEYS = Object.freeze(['active', 'archived']);
// Visiteur nouveau (premier log dans la source) ou déjà venu.
export const NEWCOMER_KEYS = Object.freeze(['new', 'returning']);
// Première trouvaille de la cache, ou une suivante.
export const FIRST_FIND_KEYS = Object.freeze(['ftf', 'later']);
// Dimensions qui décrivent la fin d'une cache : sans objet pour un stock de
// caches actives (toutes « encore actives »).
const END_DIMENSIONS = ['lifetime', 'status'];
export const GROUP_DIMENSIONS = Object.freeze(['none', ...TIME_DIMENSIONS, ...CYCLIC_DIMENSIONS, ...CATEGORY_DIMENSIONS, ...ZONE_DIMENSIONS]);
// 2ᵉ dimension : une catégorie, ou l'année (« une série par année »).
// (Pas le mois de publication : il n'existe que pour la grille Jasmer.)
export const SPLIT_DIMENSIONS = Object.freeze(['year', ...CATEGORY_DIMENSIONS.filter((dim) => dim !== 'published_month')]);
// Dimensions qui suivent l'écoulement du temps : seules à porter un cumul.
export const SEQUENTIAL_DIMENSIONS = Object.freeze([...TIME_DIMENSIONS, 'month_of_year', 'week_of_year', 'day_of_year']);

// Dimensions disponibles selon la source : chacune n'a que les propriétés
// que ses données portent (pas d'attributs hors des trouvailles, pas de
// propriétaire pour ses propres caches, pas de visiteur hors de Mes poses…).
const COMMON_DIMENSIONS = Object.freeze([
    ...TIME_DIMENSIONS, ...CYCLIC_DIMENSIONS,
    'cache_type', 'container', 'difficulty', 'terrain', 'dt', 'country', 'state',
]);
const EXTRA_DIMENSIONS = Object.freeze({
    finds: ['owner', 'attribute', 'age', 'published_year', 'published_month', ...ZONE_DIMENSIONS],
    dnf: ['owner', 'age', 'published_year', 'published_month'],
    // Caches posées : durée de vie et statut comme un jeu Évolution (l'année
    // de pose est l'année de la ligne).
    owned: ['years_since', 'lifetime', 'status', ...ZONE_DIMENSIONS],
    // Logs reçus : année de pose de la cache, son statut actuel, âge au log.
    poses: ['cache', 'finder', 'age', 'published_year', 'status', 'newcomer', 'first_find', 'loyalty', ...LAUNCH_DIMENSIONS, ...ZONE_DIMENSIONS],
    poses_logs: ['cache', 'finder', 'age', 'published_year', 'status', 'log_kind', 'first_find', 'loyalty', ...LAUNCH_DIMENSIONS, ...ZONE_DIMENSIONS],
    // Publiées : propriétaire, durée de vie, statut, année de publication
    // (= de pose), la cache elle-même (classements) et son mois de
    // publication (grille Jasmer de la zone). Archivages : pas de statut
    // (toutes archivées).
    evolution: ['county', 'owner', 'lifetime', 'status', 'published_year', 'years_since',
        'cache', 'published_month',
        'premium', 'challenge', 'elevation', 'favorites', 'fav_percent', ...ZONE_DIMENSIONS],
    evolution_archived: ['county', 'owner', 'lifetime', 'published_year',
        'cache', 'published_month',
        'premium', 'challenge', 'elevation', 'favorites', 'fav_percent', ...ZONE_DIMENSIONS],
});

function sourceKey(source) {
    if (isEvolutionSource(source)) return String(source).endsWith(':archived') ? 'evolution_archived' : 'evolution';
    if (source === 'poses.logs') return 'poses_logs';
    if (String(source).startsWith('poses.')) return 'poses';
    return source;
}

// Dimensions d'une source, ou communes à plusieurs (`none` compris).
export function sourceDimensions(sources) {
    const list = (Array.isArray(sources) ? sources : [sources]).filter(isChartSource);
    if (!list.length) list.push('finds');
    const sets = list.map((source) => new Set([...COMMON_DIMENSIONS, ...(EXTRA_DIMENSIONS[sourceKey(source)] || [])]));
    return ['none', ...GROUP_DIMENSIONS.filter((dim) => dim !== 'none' && sets.every((set) => set.has(dim)))];
}

// Valeurs distinctes et moyennes possibles pour des sources.
export function sourceDistinctFields(sources) {
    const dims = new Set(sourceDimensions(sources));
    return DISTINCT_FIELDS.filter((field) => field === 'caches' || field === 'days' || dims.has(field));
}

export function sourceMeanFields(sources) {
    const dims = new Set(sourceDimensions(sources));
    const list = (Array.isArray(sources) ? sources : [sources]).filter(isChartSource);
    return MEAN_FIELDS.filter((field) => (RATE_SOURCES[field]
        ? list.length > 0 && list.every((source) => RATE_SOURCES[field].includes(source))
        : !FIELD_DIMENSION[field] || dims.has(FIELD_DIMENSION[field])));
}

function sourceFieldsOf(fields, sources) {
    const dims = new Set(sourceDimensions(sources));
    return fields.filter((field) => dims.has(FIELD_DIMENSION[field]));
}

export function dimensionKind(dim) {
    if (dim === 'none') return 'none';
    if (TIME_DIMENSIONS.includes(dim)) return 'time';
    if (CYCLIC_DIMENSIONS.includes(dim)) return 'cyclic';
    if (CATEGORY_DIMENSIONS.includes(dim)) return 'category';
    if (ZONE_DIMENSIONS.includes(dim)) return 'zone';
    return null;
}

// Filtres : sélection vide = neutre (le critère ne retire rien).
export const FILTER_FIELDS = Object.freeze([
    'source_kind', 'cache_type', 'container', 'difficulty', 'terrain',
    'country', 'state', 'county', 'owner', 'cache', 'finder', 'log_kind', 'first_find', 'status', 'attribute', 'published_year',
]);
export const SOURCE_KINDS = Object.freeze(['geocache', 'lab']);
export const FILTER_VALUES_MAX = 500;
export const FILTER_VALUE_MAX = 200;

// Périodes. Trois sortes relatives, résolues au calcul :
//   current   l'année (ou le mois) en cours — suit le calendrier ;
//   previous  la période juste avant l'entrée qui la précède dans la liste
//             (2024 avant 2025, les 12 mois avant les 12 derniers…) ;
//   dashboard la période du tableau de bord, quand le graphique la compare
//             à d'autres (periods: null = héritage sans comparaison).
// Deux sortes donnent plusieurs séries à elles seules : « chaque année /
// mois » (each, bornable) et les années ou mois choisis (picked : `values`
// 'AAAA' ou 'AAAA-MM', triés, SIDE_MAX_FRAMES au plus).
export const PERIOD_KINDS = Object.freeze(['all', 'year', 'month', 'range', 'rolling', 'each', 'picked', 'current', 'previous', 'dashboard', 'moments']);
export const MULTI_PERIOD_KINDS = Object.freeze(['each', 'picked']);
export const periodIsMultiple = (period) => Boolean(period) && MULTI_PERIOD_KINDS.includes(period.kind);
// « Moments clés » (cartes seulement) : une vignette par moment, déployés
// sur les données par zone_model.mjs › keyMoments.
export const MOMENT_PERIOD_RULES = Object.freeze(['year_end', 'quarter_end', 'milestones', 'new_zone']);
// « Depuis le début » (`upTo: true`) : la période ne fixe plus que la fin —
// tout ce qui précède compte aussi (2011 → du début jusqu'à fin 2011). Pour
// les périodes qui ont une fin propre ; « la période précédente » suit sa
// base (jusqu'à fin 2024 avant jusqu'à fin 2025).
export const UP_TO_KINDS = Object.freeze(['year', 'month', 'current', 'range']);

export const periodAcceptsUpTo = (period) => Boolean(period) && UP_TO_KINDS.includes(period.kind);

// La période avec ou sans « depuis le début » (sans effet là où il ne
// s'applique pas).
export function withUpTo(period, on) {
    if (!period) return period;
    const { upTo, ...rest } = period;
    return on && periodAcceptsUpTo(period) ? { ...rest, upTo: true } : rest;
}
export const CURRENT_UNITS = Object.freeze(['year', 'month']);
export const ROLLING_UNITS = Object.freeze(['day', 'month', 'year']);
export const EACH_UNITS = Object.freeze(['year', 'month']);
export const PERIOD_YEAR_RANGE = Object.freeze([1990, 2100]);
export const ROLLING_COUNT_RANGE = Object.freeze([1, 3650]);
export const MAX_PERIODS = 12;
// Plafond de séries d'un graphique (périodes déployées × valeurs de splitBy),
// appliqué au calcul (chart_query.mjs) : huit, la taille de la palette
// catégorielle validée pour les daltoniens (stats_page.css) — une 9ᵉ série
// rejoint « Autres », on ne génère jamais de teinte de plus.
export const MAX_SERIES = 8;
// Périodes côte à côte (petits graphiques, anneaux, vignettes d'une carte) :
// chacune a son repère et son titre, la teinte ne dit pas la période — seule
// la place les borne. « Chaque année » montre toute l'histoire du géocaching
// (2000 → aujourd'hui), la grille s'allonge (gridCells, chart_echarts.mjs).
// La palette borne alors le contenu D'UN petit graphique (MAX_SERIES).
export const SIDE_MAX_FRAMES = 40;
// Périodes superposées coupées aux huit plus récentes (une teinte chacune)
// alors que le côte à côte les montrerait toutes : `result` est le résultat
// calculé (une coupe des séries de plusieurs sources, sous huit périodes,
// n'est pas de ce ressort).
export function overlayCutsPeriods(spec, result) {
    return Boolean(result?.truncated) && spec?.compare?.layout === 'overlay' && spec.measure?.op !== 'survival'
        && !spec.compare.highlight
        && (result.periods?.length || 0) >= MAX_SERIES && allowedLayouts(spec).includes('side');
}

// « Mettre en avant la plus récente » (`compare.highlight`) : courbes
// superposées de plusieurs périodes, une seule source, sans 2ᵉ dimension —
// une série par période. La plus récente garde sa teinte, les autres
// passent en gris : la palette ne les borne plus (SIDE_MAX_FRAMES).
// Pas pour les barres : des dizaines de barres grises groupées par case ne
// se lisent pas.
export function highlightApplies(spec) {
    return spec?.compare?.layout === 'overlay' && ['line', 'area'].includes(spec.view?.chart)
        && !spec.splitBy && !(spec.extraSources || []).length && !['survival', 'launch'].includes(spec.measure?.op)
        && periodsAreMultiple(spec.periods);
}

// Périodes superposées en gris autour de la plus récente ?
export const periodsHighlighted = (spec) => Boolean(spec?.compare?.highlight) && highlightApplies(spec);

// Les périodes d'un graphique sont-elles dessinées côte à côte ? (Anneau et
// carte le sont toujours, leur présentation normalisée est « side ».)
// Périodes que la palette ne borne pas : côte à côte, en crêtes (une ligne
// chacune, une seule teinte) ou grises autour de la plus récente — jusqu'à
// SIDE_MAX_FRAMES.
export function periodsUncapped(spec) {
    return periodsSideBySide(spec) || spec?.compare?.layout === 'ridge' || periodsHighlighted(spec);
}

export function periodsSideBySide(spec) {
    return spec?.compare?.layout === 'side' || spec?.view?.chart === 'donut' || spec?.view?.chart === 'map';
}

// Petits graphiques par ligne (`view.columns`) : absent = disposition
// automatique (gridCells, chart_echarts.mjs) ; un nombre impose les
// colonnes, et la carte prend la hauteur de ses rangées — moins par ligne,
// des graphiques plus grands. Pour les graphiques dessinés en petits
// graphiques : barres, courbes, aires et grilles côte à côte, anneaux,
// vignettes de carte, quand il y a plusieurs séries.
export const CHART_COLUMNS_RANGE = Object.freeze([1, 8]);
export function columnsApply(spec) {
    return ['bar', 'line', 'area', 'heatmap', 'donut', 'map'].includes(spec?.view?.chart)
        && periodsSideBySide(spec) && hasSeveralSeries(spec);
}
export const PERIOD_LABEL_MAX = 40;

// Comparaison.
export const COMPARE_LAYOUTS = Object.freeze(['overlay', 'side', 'delta', 'ridge']);
export const COMPARE_ALIGNS = Object.freeze(['calendar', 'elapsed', 'absolute']);
// `share` : part de chaque case (barre) entre les valeurs de la 2ᵉ dimension
// — une barre empilée fait 100 % (« le mélange des types au fil des ans »).
export const COMPARE_NORMALIZE = Object.freeze(['none', 'percent', 'per_day', 'per_km2', 'share']);

// Vue.
// `lifeline` : frise de vie des caches de Mes poses — une ligne par cache, de
// sa publication à son archivage (périodes désactivées marquées), les logs
// en points (chart_query.mjs › lifelineOf).
export const CHART_TYPES = Object.freeze(['bar', 'line', 'area', 'donut', 'number', 'calendar', 'heatmap', 'radar', 'challenge', 'map', 'bump', 'lifeline']);
// Carte par zones : échelle de couleurs (zone_model.mjs › zoneScale),
// nombre de classes, cadrage.
export const MAP_SCALES = Object.freeze(['quantile', 'linear', 'log']);
export const MAP_CLASSES_RANGE = Object.freeze([3, 7]);
// Cadrage : « auto » (les zones qui ont des données), le monde entier, un
// continent (index.json › continents), ou un pays (« country:FR »). Un
// continent ou un pays ne garde que ses trouvailles (les autres sont
// « hors du cadre »).
export const MAP_CONTINENTS = Object.freeze(['europe', 'northamerica', 'southamerica', 'africa', 'asia', 'oceania']);
export const MAP_FRAMES = Object.freeze(['auto', 'world', ...MAP_CONTINENTS]);
// Pays sans code ISO : « X » + code à trois lettres (XKOS…).
const COUNTRY_FRAME_RE = /^country:([A-Z]{2}|X[A-Z]{3})$/;

export function mapFrameCountry(frame) {
    return COUNTRY_FRAME_RE.exec(String(frame || ''))?.[1] || null;
}

export function mapFrameContinent(frame) {
    return MAP_CONTINENTS.includes(frame) ? frame : null;
}

function normalizeFrame(value, fallback) {
    return MAP_FRAMES.includes(value) || mapFrameCountry(value) ? value : fallback;
}
export const CHART_ORIENTATIONS = Object.freeze(['vertical', 'horizontal']);
export const CHART_PALETTES = Object.freeze(['auto', 'accent', 'gc', 'multi', 'heat']);
export const CHART_SORTS = Object.freeze(['natural', 'value', 'label']);
export const CHART_TOP_RANGE = Object.freeze([3, 50]);
// La grille D/T a un domaine fixe de 81 cases : on doit pouvoir toutes les
// montrer en barres, sans « Autres ».
const DT_TOP_RANGE = Object.freeze([3, 81]);
export function chartTopRange(groupBy) {
    return groupBy === 'dt' ? DT_TOP_RANGE : CHART_TOP_RANGE;
}
export const CHART_TITLE_MAX = 80;

const ID_RE = /^[0-9a-f]{6,32}$/;
const YMD_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export const CHART_SPEC_DEFAULTS = Object.freeze({
    v: CHART_SPEC_VERSION,
    title: '',
    source: 'finds',
    extraSources: Object.freeze([]),
    measure: Object.freeze({ op: 'count' }),
    groupBy: 'year',
    splitBy: null,
    filters: null,
    periods: null,
    // Objectif ({ value }) : un chiffre clé (compte) ou une courbe de cumul.
    goal: null,
    // Alignement par défaut = celui de l'axe par défaut (l'année, axe de temps).
    compare: Object.freeze({ layout: 'overlay', align: 'elapsed', normalize: 'none', toDate: true, highlight: false }),
    view: Object.freeze({
        chart: 'bar', orientation: 'vertical', stack: false, palette: 'auto',
        labels: false, log: false, top: 12, sort: 'natural', smooth: false, record: false, projection: false,
        milestones: false, others: false,
    }),
});

// ---------------------------------------------------------------------------
// Coercitions élémentaires
// ---------------------------------------------------------------------------

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const choice = (value, allowed, fallback) => (
    typeof value === 'string' && allowed.includes(value) ? value : fallback
);
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

function intIn(value, fallback, [min, max]) {
    let number = null;
    if (typeof value === 'number') number = value;
    else if (typeof value === 'string' && /^[ \t]*-?[0-9]+(?:\.[0-9]+)?[ \t]*$/.test(value)) number = Number(value);
    if (number === null || !Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, Math.round(number)));
}

// Entier strictement dans la plage, sinon null (pas de rabattement : une
// année 1850 est une erreur, pas 1990).
function strictInt(value, [min, max]) {
    const number = typeof value === 'string' && /^[ \t]*[0-9]+[ \t]*$/.test(value) ? Number(value) : value;
    return Number.isInteger(number) && number >= min && number <= max ? number : null;
}

// Texte d'une ligne : aplati, blancs de bord retirés, tronqué en points de
// code (un emoji = 1).
function flatText(value, max) {
    if (typeof value !== 'string') return '';
    const flat = value.replace(/[\r\n\t]+/g, ' ').trim();
    return Array.from(flat).slice(0, max).join('');
}

// « YYYY-MM-DD » d'une date qui existe, sinon null.
function ymd(value) {
    return typeof value === 'string' && YMD_RE.test(value) && parseYmd(value) ? value : null;
}

export function newChartId(random = Math.random) {
    let id = '';
    for (let i = 0; i < 12; i++) id += Math.floor(random() * 16).toString(16);
    return id;
}

// ---------------------------------------------------------------------------
// Blocs
// ---------------------------------------------------------------------------

// `sources` : la source du graphique, ou toutes celles qu'il compare — une
// mesure doit valoir pour chacune.
export function normalizeMeasure(raw, sources = 'finds') {
    const list = Array.isArray(sources) ? sources : [sources];
    const op = choice(isObject(raw) ? raw.op : raw, MEASURE_OPS, 'count');
    if (op === 'active' && !list.every(activeAllowed)) return { op: 'count' };
    if (op === 'active_mean') {
        if (!list.every(activeAllowed)) return { op: 'count' };
        return { op, field: choice(raw?.field, ACTIVE_MEAN_FIELDS, 'age') };
    }
    if (op === 'found_share') {
        if (!list.every(foundShareAllowed)) return { op: 'count' };
        return raw?.base === 'all' ? { op, base: 'all' } : { op };
    }
    if (op === 'distinct') return { op, field: choice(raw?.field, sourceDistinctFields(list), 'caches') };
    if (op === 'mean') return { op, field: choice(raw?.field, sourceMeanFields(list), 'difficulty') };
    if (op === 'median') {
        return { op, field: choice(raw?.field, sourceMeanFields(list).filter((field) => !isRateField(field)), 'difficulty') };
    }
    if (op === 'sum' || op === 'max') {
        const fields = sourceFieldsOf(op === 'sum' ? SUM_FIELDS : MAX_FIELDS, list);
        return fields.length ? { op, field: choice(raw?.field, fields, fields[0]) } : { op: 'count' };
    }
    if (op === 'unfound') return list.every(foundShareAllowed) ? { op } : { op: 'count' };
    if (op === 'survival') return list.length === 1 && list.every(activeAllowed) ? { op } : { op: 'count' };
    if (op === 'launch') return list.length === 1 && list.every(launchAllowed) ? { op } : { op: 'count' };
    // Série « en cours » : celle qui court jusqu'à la fin de la période (ou
    // la veille — la journée n'est pas finie).
    if (op === 'streak') return raw?.current === true ? { op, current: true } : { op };
    if (op === 'cumulative') {
        // Cumul depuis le début de chaque période (défaut) ou depuis toujours.
        return raw?.from === 'all' ? { op, from: 'all' } : { op };
    }
    return { op };
}

// Valeur de filtre canonique selon le champ, ou null si invalide.
function filterValue(field, value) {
    if (field === 'difficulty' || field === 'terrain') {
        const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
        if (typeof number !== 'number' || !Number.isFinite(number)) return null;
        if (number < 1 || number > 5 || number * 2 !== Math.round(number * 2)) return null;
        return String(number);
    }
    if (field === 'published_year') {
        const year = strictInt(value, PERIOD_YEAR_RANGE);
        return year === null ? null : String(year);
    }
    if (field === 'source_kind') return SOURCE_KINDS.includes(value) ? value : null;
    if (field === 'status') return STATUS_KEYS.includes(value) ? value : null;
    if (field === 'first_find') return FIRST_FIND_KEYS.includes(value) ? value : null;
    if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
    const text = flatText(value, FILTER_VALUE_MAX);
    return text || null;
}

// null = filtres du tableau de bord (hérités) ; un objet = filtres propres au
// graphique (`{}` : propres et vides, donc aucun filtre, même si le tableau
// de bord en pose). Une liste vide est retirée : elle ne filtre rien.
export function normalizeFilters(raw) {
    if (raw === null || raw === undefined || !isObject(raw)) return null;
    const out = {};
    for (const field of FILTER_FIELDS) {
        if (!Array.isArray(raw[field])) continue;
        const values = [];
        for (const item of raw[field]) {
            const value = filterValue(field, item);
            if (value !== null && !values.includes(value)) values.push(value);
            if (values.length >= FILTER_VALUES_MAX) break;
        }
        if (values.length) out[field] = values;
    }
    return out;
}

// Années ('AAAA', un nombre est accepté) ou mois ('AAAA-MM') choisis :
// valides, uniques, triés, SIDE_MAX_FRAMES au plus (les plus récents).
function pickedValues(raw, unit) {
    if (!Array.isArray(raw)) return [];
    const pattern = unit === 'month' ? /^(\d{4})-(0[1-9]|1[0-2])$/ : /^(\d{4})$/;
    const [min, max] = PERIOD_YEAR_RANGE;
    const out = new Set();
    for (const item of raw) {
        const text = typeof item === 'number' && unit === 'year' ? String(item) : item;
        const match = typeof text === 'string' ? pattern.exec(text) : null;
        if (match && Number(match[1]) >= min && Number(match[1]) <= max) out.add(text);
    }
    return [...out].sort().slice(-SIDE_MAX_FRAMES);
}

export function normalizePeriod(raw) {
    if (!isObject(raw)) return null;
    const kind = choice(raw.kind, PERIOD_KINDS, null);
    let period = null;
    if (kind === 'all') {
        period = { kind };
    } else if (kind === 'year') {
        const year = strictInt(raw.year, PERIOD_YEAR_RANGE);
        if (year !== null) period = { kind, year };
    } else if (kind === 'month') {
        const year = strictInt(raw.year, PERIOD_YEAR_RANGE);
        const month = strictInt(raw.month, [1, 12]);
        if (year !== null && month !== null) period = { kind, year, month };
    } else if (kind === 'range') {
        let from = ymd(raw.from);
        let to = ymd(raw.to);
        if (from && to) {
            // Bornes inversées : remises dans l'ordre plutôt que rejetées.
            if (from > to) [from, to] = [to, from];
            period = { kind, from, to };
        }
    } else if (kind === 'rolling') {
        period = {
            kind,
            unit: choice(raw.unit, ROLLING_UNITS, 'month'),
            count: intIn(raw.count, 12, ROLLING_COUNT_RANGE),
        };
    } else if (kind === 'each') {
        period = { kind, unit: choice(raw.unit, EACH_UNITS, 'year') };
        let from = ymd(raw.from);
        let to = ymd(raw.to);
        if (from && to && from > to) [from, to] = [to, from];
        if (from) period.from = from;
        if (to) period.to = to;
    } else if (kind === 'picked') {
        const unit = choice(raw.unit, EACH_UNITS, 'year');
        const values = pickedValues(raw.values, unit);
        if (values.length) period = { kind, unit, values };
    } else if (kind === 'current') {
        period = { kind, unit: choice(raw.unit, CURRENT_UNITS, 'year') };
    } else if (kind === 'previous' || kind === 'dashboard') {
        period = { kind };
    } else if (kind === 'moments') {
        period = { kind, rule: choice(raw.rule, MOMENT_PERIOD_RULES, 'year_end') };
    }
    if (!period) return null;
    if (raw.upTo === true && periodAcceptsUpTo(period)) period.upTo = true;
    const label = flatText(raw.label, PERIOD_LABEL_MAX);
    if (label) period.label = label;
    return period;
}

// null = période du tableau de bord (héritée). Une liste dont aucune entrée
// n'est valide retombe aussi sur l'héritage. « La période précédente » en
// tête de liste ne précède rien : écartée. Une période déjà dans la liste
// (même description, libellé mis à part) est écartée aussi — sauf « la
// période précédente », qui se lit d'après la ligne d'avant : enchaînée,
// elle remonte le temps (2026 → 2025 → 2024).
export function normalizePeriods(raw) {
    if (!Array.isArray(raw)) return null;
    const periods = [];
    const seen = new Set();
    for (const item of raw) {
        const period = normalizePeriod(item);
        if (!period || (period.kind === 'previous' && !periods.length)) continue;
        if (period.kind !== 'previous') {
            const { label: _label, ...rest } = period;
            const key = JSON.stringify(rest);
            if (seen.has(key)) continue;
            seen.add(key);
        }
        periods.push(period);
        if (periods.length >= MAX_PERIODS) break;
    }
    if (!periods.length) return null;
    // La période du tableau de bord seule = l'héritage simple.
    if (periods.length === 1 && periods[0].kind === 'dashboard' && !periods[0].label) return null;
    return periods;
}

// La liste donne-t-elle plusieurs séries (plusieurs entrées, « chaque
// année / mois », années ou mois choisis) ? null (héritée) : une seule.
export function periodsAreMultiple(periods) {
    return Array.isArray(periods) && (periods.length > 1 || periods.some(periodIsMultiple));
}

// ---------------------------------------------------------------------------
// Compatibilités
// ---------------------------------------------------------------------------

// Regroupements possibles pour une mesure et des sources : un cumul suit le
// temps ; « caches actives » se lit en fin d'intervalle (temps) ou de
// période (total, catégories) ; seules les dimensions de toutes les sources.
// Séries et pauses se comptent en jours : une case d'un jour ou d'une
// semaine n'en contient pas.
const NO_RUN_DIMS = ['day', 'week', 'day_of_year', 'week_of_year', 'weekday', 'published_month'];

// Mesures qu'une carte par zones sait calculer (zone_model.mjs) : comptes,
// cumul, caches actives, valeurs distinctes (caches, jours, types,
// propriétaires), moyenne de D ou de T, et ses deux mesures propres. Les
// records datés n'ont pas d'équivalent par zone.
const ZONE_DISTINCT = ['caches', 'days', 'cache_type', 'owner'];
export function zoneMeasureAllowed(measure) {
    const op = measure?.op;
    if (op === 'distinct') return ZONE_DISTINCT.includes(measure.field);
    if (op === 'mean') return ['difficulty', 'terrain', 'favorites', 'finds', 'elevation', 'fav_percent'].includes(measure.field);
    return ['count', 'cumulative', 'active', 'found_share', ...ZONE_ONLY_OPS].includes(op);
}

export function allowedGroupBy(measure, sources = 'finds') {
    // Années depuis la pose : l'axe des seules courbes de survie ; semaines
    // et mois depuis la publication, celui des courbes de lancement.
    if (measure?.op === 'survival') return sourceDimensions(sources).filter((dim) => dim === 'years_since');
    if (measure?.op === 'launch') return sourceDimensions(sources).filter((dim) => LAUNCH_DIMENSIONS.includes(dim));
    const all = sourceDimensions(sources).filter((dim) => dim !== 'years_since' && !LAUNCH_DIMENSIONS.includes(dim));
    if (ZONE_ONLY_OPS.includes(measure?.op)) return all.filter((dim) => ZONE_DIMENSIONS.includes(dim));
    const dims = zoneMeasureAllowed(measure) ? all : all.filter((dim) => !ZONE_DIMENSIONS.includes(dim));
    const zones = dims.filter((dim) => ZONE_DIMENSIONS.includes(dim));
    if (measure?.op === 'streak' && measure.current) return ['none'];
    // Jours depuis la dernière ligne : au total ou par caractéristique (sur
    // un axe de temps, chaque case finirait par sa propre fin).
    if (measure?.op === 'since_last') {
        return dims.filter((dim) => dim === 'none' || (CATEGORY_DIMENSIONS.includes(dim) && dim !== 'published_month'));
    }
    if (measure?.op === 'streak' || measure?.op === 'gap') return dims.filter((dim) => !NO_RUN_DIMS.includes(dim));
    if (measure?.op === 'cumulative') return [...dims.filter((dim) => SEQUENTIAL_DIMENSIONS.includes(dim)), ...zones];
    if (measure?.op === 'active') {
        return dims.filter((dim) => dim === 'none' || SEQUENTIAL_DIMENSIONS.includes(dim)
            || (CATEGORY_DIMENSIONS.includes(dim) && dim !== 'published_month' && !END_DIMENSIONS.includes(dim))
            || ZONE_DIMENSIONS.includes(dim));
    }
    // Pas encore trouvées : au total, au fil du temps, par catégorie (pas de
    // carte : zone_model ne la calcule pas).
    if (measure?.op === 'unfound') {
        return dims.filter((dim) => dim === 'none' || SEQUENTIAL_DIMENSIONS.includes(dim)
            || (CATEGORY_DIMENSIONS.includes(dim) && dim !== 'published_month' && !END_DIMENSIONS.includes(dim)));
    }
    // Part trouvée : au total, au fil du temps, par catégorie ou sur une carte.
    if (measure?.op === 'found_share') {
        return dims.filter((dim) => dim === 'none' || SEQUENTIAL_DIMENSIONS.includes(dim)
            || (CATEGORY_DIMENSIONS.includes(dim) && dim !== 'published_month' && !END_DIMENSIONS.includes(dim))
            || ZONE_DIMENSIONS.includes(dim));
    }
    // Moyenne du stock : au total, au fil du temps ou par catégorie — pas sur
    // une carte (zone_model ne la calcule pas).
    if (measure?.op === 'active_mean') {
        return dims.filter((dim) => dim === 'none' || SEQUENTIAL_DIMENSIONS.includes(dim)
            || (CATEGORY_DIMENSIONS.includes(dim) && dim !== 'published_month' && !END_DIMENSIONS.includes(dim)));
    }
    return dims;
}

// 2ᵉ dimension possible : jamais la même que l'axe ; « par année » n'a pas
// de sens sur un axe de temps continu (il le découpe déjà) ; pas de
// découpage d'un chiffre clé ; seulement celles des sources.
// Un stock de caches actives ne se découpe pas par durée de vie ni statut :
// elles sont toutes « encore actives » (`measure` facultatif).
export function allowedSplitBy(groupBy, sources = 'finds', measure = null) {
    if (groupBy === 'none' || groupBy === 'published_month' || ZONE_DIMENSIONS.includes(groupBy)) return [];
    // Survie : les séries sont les générations.
    if (measure?.op === 'survival' || groupBy === 'years_since') return [];
    const dims = new Set(sourceDimensions(sources));
    // Lancement : une série par cache, ou par propriété de cache.
    if (measure?.op === 'launch' || LAUNCH_DIMENSIONS.includes(groupBy)) {
        return LAUNCH_SPLITS.filter((dim) => dims.has(dim));
    }
    const stock = ['active', 'active_mean', 'found_share', 'unfound'].includes(measure?.op);
    return SPLIT_DIMENSIONS.filter((dim) => dim !== groupBy && dims.has(dim) && dim !== 'years_since'
        && !LAUNCH_DIMENSIONS.includes(dim)
        && !(dim === 'year' && dimensionKind(groupBy) === 'time')
        && !(stock && END_DIMENSIONS.includes(dim)));
}

// Sources ajoutées à un graphique (« mes trouvailles et les trouvailles
// reçues ») : même groupe que la source principale (sameSourceGroup), sans
// doublon, MAX_EXTRA_SOURCES au plus.
export function normalizeExtraSources(raw, source) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
        if (!isChartSource(item) || item === source || out.includes(item)) continue;
        if (!sameSourceGroup(source, item)) continue;
        out.push(item);
        if (out.length >= MAX_EXTRA_SOURCES) break;
    }
    return out;
}

// Toutes les sources d'un graphique (aucune pour une tuile image).
export const chartSources = (spec) => (isImageSpec(spec) ? [] : [spec.source, ...(spec.extraSources || [])]);

// Le graphique a-t-il plusieurs séries (périodes ou sources) ?
export function hasSeveralSeries(spec) {
    return periodsAreMultiple(spec.periods) || (spec.extraSources || []).length > 0;
}

// Alignements de périodes pour un axe : temps continu → jours écoulés ou
// vraie date ; cyclique → calendrier ou jours écoulés ; catégorie ou chiffre
// clé → sans objet (« calendar », valeur neutre).
export function allowedAligns(groupBy) {
    const kind = dimensionKind(groupBy);
    if (kind === 'time') return ['elapsed', 'absolute'];
    // Le jour de la semaine n'a pas de « depuis le début » : lundi est lundi.
    if (kind === 'cyclic' && groupBy !== 'weekday') return ['calendar', 'elapsed'];
    return ['calendar'];
}

// Mise à l'échelle des valeurs : en pourcentage du total de chaque série
// (comptes, valeurs distinctes, cumul → part atteinte), ou par jour de
// période (comptes et caches distinctes, sur un chiffre clé ou des
// catégories — un axe de temps a déjà ses intervalles).
export function allowedNormalize({ measure, groupBy, splitBy = null, extraSources = [] } = {}) {
    const out = ['none'];
    if (measure?.op === 'survival' || measure?.op === 'launch') return out;
    // Carte : densité (par km²) pour ce qui se compte.
    if (dimensionKind(groupBy) === 'zone') {
        if (['count', 'cumulative', 'active', 'distinct'].includes(measure?.op)) out.push('per_km2');
        return out;
    }
    if (['count', 'distinct', 'cumulative', 'sum'].includes(measure?.op)) out.push('percent');
    // Part de chaque case : des valeurs qui s'additionnent, découpées par
    // une 2ᵉ dimension (une seule source).
    if (splitBy && !(extraSources || []).length && ['count', 'distinct', 'active', 'unfound', 'sum'].includes(measure?.op)) out.push('share');
    const kind = dimensionKind(groupBy);
    if ((measure?.op === 'count' || (measure?.op === 'distinct' && measure.field === 'caches'))
        && (kind === 'none' || kind === 'category')) out.push('per_day');
    return out;
}

// Présentations d'une comparaison. L'écart oppose exactement deux périodes
// fixes, sans 2ᵉ dimension, sur un graphique qui sait le montrer ; un anneau
// ne se superpose pas (côte à côte seulement). Périodes héritées (null) :
// rien à vérifier, tout reste possible sauf ce que le graphique exclut.
export function allowedLayouts({ periods, splitBy, view, measure, extraSources = [] } = {}) {
    const chart = view?.chart;
    // Carte : une vignette par période.
    if (chart === 'map') return ['side'];
    // Grille (carte de chaleur) : une grille par période, côte à côte
    // (grille D/T de chaque année) — d'abord, pour un nouveau graphique ;
    // « superposées » n'y dessine que la première (anciens graphiques).
    if (chart === 'heatmap') return ['side', 'overlay'];
    // Calendrier et grille de défi ne dessinent qu'une période (la
    // première) ; le radar superpose ses polygones.
    if (chart === 'calendar' || chart === 'radar' || chart === 'challenge' || chart === 'bump' || chart === 'lifeline') return ['overlay'];
    // Lancement : la période choisit les caches (publiées dans la période).
    if (measure?.op === 'launch') return ['overlay'];
    const layouts = chart === 'donut' ? ['side'] : ['overlay', 'side'];
    const deltaCharts = ['bar', 'line', 'area', 'number'];
    const known = Array.isArray(periods);
    const extra = (extraSources || []).length;
    // Deux séries exactement : deux périodes d'une source, ou une période
    // de deux sources.
    let pair = false;
    if (extra === 0) pair = !known || (periods.length === 2 && !periods.some(periodIsMultiple));
    else if (extra === 1) pair = !known || (periods.length === 1 && !periodIsMultiple(periods[0]));
    if (pair && !splitBy && deltaCharts.includes(chart)) layouts.push('delta');
    // En crêtes : une courbe par période, chacune sur sa ligne, qui déborde
    // sur celle du dessus (ridgeOption de chart_echarts.mjs) — courbes et
    // aires de plusieurs périodes d'une source, sans 2ᵉ dimension.
    if (['line', 'area'].includes(chart) && known && periodsAreMultiple(periods) && !splitBy && !extra
        && measure?.op !== 'survival' && measure?.op !== 'launch') layouts.push('ridge');
    return layouts;
}

// « Autres » sur une forme à échelle (barres, courbes, aires, radar,
// grille) : retiré du dessin sauf demande (`view.others`), sa valeur dite
// dans la note du graphique (chart_query.mjs › hideOthers). L'anneau le
// garde : sans lui, les parts ne font plus un tout.
export const OTHERS_HIDABLE_CHARTS = Object.freeze(['bar', 'line', 'area', 'radar', 'heatmap']);
export const othersHidden = (spec) => OTHERS_HIDABLE_CHARTS.includes(spec?.view?.chart) && spec?.view?.others !== true;

// Le cumul et la moyenne ne s'additionnent pas en parts d'un tout ; les
// caches actives d'une date, si.
const ADDITIVE_OPS = ['count', 'distinct', 'max_per_day', 'active', 'unfound', 'sum'];
// Catégories assez peu nombreuses et sans ordre pour un anneau / un radar.
const PART_CYCLIC = ['weekday', 'month_of_year'];
// Catégories à longue traîne : des dizaines de valeurs (81 cases D/T,
// propriétaires, caches, visiteurs, départements, attributs). Un anneau ou
// un radar n'en garde que MAX_SERIES - 1 (axisTopLimit de chart_query.mjs) :
// « Autres » y avalerait la plupart des valeurs — barres et grilles seules.
const LONG_TAIL_CATEGORIES = ['dt', 'owner', 'cache', 'finder', 'county', 'attribute'];
// Grilles de défis (chart_challenge.mjs › CHALLENGE_GRIDS) : D/T 81,
// Calendrier 366, Jasmer, mois de trouvaille — des cases trouvées ou non,
// donc un comptage, d'une seule source et sans 2ᵉ dimension.
const CHALLENGE_GROUPS = ['dt', 'day_of_year', 'published_month', 'month'];
const CHALLENGE_OPS = ['count', 'distinct'];

// Types de graphiques compatibles, dans l'ordre de préférence (le premier
// sert de repli à la normalisation).
export function allowedCharts({ measure, groupBy, splitBy, extraSources = [], source = null } = {}) {
    // Le mois de publication n'existe que pour la grille Jasmer.
    if (groupBy === 'published_month') return ['challenge'];
    const kind = dimensionKind(groupBy);
    if (kind === 'zone') return ['map'];
    if (kind === 'none') return ['number', 'bar'];
    // Courbes de survie : une courbe par génération.
    if (measure?.op === 'survival') return ['line', 'area', 'bar'];
    // Courbes de lancement : une courbe par cache (ou groupe de caches).
    if (measure?.op === 'launch') return ['line', 'area'];
    const charts = ['bar'];
    if (kind === 'time' || kind === 'cyclic' || ORDINAL_CATEGORIES.includes(groupBy)) {
        charts.push('line', 'area');
    }
    const parts = (kind === 'category' || PART_CYCLIC.includes(groupBy)) && !LONG_TAIL_CATEGORIES.includes(groupBy);
    if (parts && ADDITIVE_OPS.includes(measure?.op)) charts.push('donut');
    if (groupBy === 'day') charts.push('calendar');
    if (groupBy === 'dt' || splitBy) charts.push('heatmap');
    // Classement dans le temps : le rang de chaque valeur de la 2ᵉ dimension
    // (types, régions…) à chaque case de l'axe de temps (bumpRanks).
    if (splitBy && kind === 'time' && !(extraSources || []).length && measure?.op !== 'survival') charts.push('bump');
    if (parts) charts.push('radar');
    if (CHALLENGE_GROUPS.includes(groupBy) && !splitBy && !(extraSources || []).length
        && CHALLENGE_OPS.includes(measure?.op)) charts.push('challenge');
    // Frise de vie : par cache, un comptage, une seule source de Mes poses.
    if (groupBy === 'cache' && (measure?.op ?? 'count') === 'count' && !(extraSources || []).length
        && (!source || launchAllowed(source))) charts.push('lifeline');
    return charts;
}

// Pourquoi un type de graphique n'est-il pas dessinable pour cette
// description ? null s'il l'est (présent dans allowedCharts), sinon une
// clé de raison — traduite en aide actionnable par chart_labels.mjs
// (labels.chartRequirement) et affichée en bulle des types grisés du
// sélecteur de l'éditeur. Les clés reprennent les conditions
// d'allowedCharts : la disponibilité n'est pas redécomptée ici, seule la
// raison est dérivée du type demandé (chaque type n'a qu'une façon d'être
// refusé — le repli « unavailable » couvre les barres d'une carte ou du
// mois de publication).
export function chartRequirement(chart, spec = {}) {
    if (!chart || allowedCharts(spec).includes(chart)) return null;
    if ((chart === 'donut' || chart === 'radar') && LONG_TAIL_CATEGORIES.includes(spec.groupBy)) return 'need_few_parts';
    switch (chart) {
        case 'number': return 'need_total';
        case 'line': case 'area': return 'need_time';
        case 'donut': return 'need_parts_additive';
        case 'radar': return 'need_parts';
        case 'calendar': return 'need_day';
        case 'heatmap': return 'need_dt_or_split';
        case 'bump': return 'need_time_split_single';
        case 'challenge': return 'need_challenge';
        case 'map': return 'need_zone';
        case 'lifeline': return 'need_cache_poses';
        default: return 'unavailable';
    }
}

// ---------------------------------------------------------------------------
// Description complète
// ---------------------------------------------------------------------------

function normalizeCompare(raw, spec) {
    const src = isObject(raw) ? raw : {};
    const defaults = CHART_SPEC_DEFAULTS.compare;
    const layouts = allowedLayouts(spec);
    const aligns = allowedAligns(spec.groupBy);
    const normalizes = allowedNormalize(spec);
    const compare = {
        layout: choice(src.layout, layouts, layouts[0]),
        align: choice(src.align, aligns, aligns[0]),
        normalize: choice(src.normalize, normalizes, defaults.normalize),
        toDate: bool(src.toDate, defaults.toDate),
    };
    compare.highlight = bool(src.highlight, defaults.highlight) && highlightApplies({ ...spec, compare });
    return compare;
}

// Objectif et projection : un chiffre clé qui compte (trouvailles, caches,
// jours…) ou une courbe de cumul.
export const GOAL_RANGE = Object.freeze([1, 10000000]);
export function goalApplies({ measure, groupBy, view } = {}) {
    const chart = view?.chart;
    if (groupBy === 'none' && chart === 'number') return ['count', 'distinct'].includes(measure?.op);
    return measure?.op === 'cumulative' && (chart === 'line' || chart === 'area');
}

// Caps franchis (`view.milestones`) : une courbe de cumul d'une seule série
// en valeurs brutes — une période (ou celle mise en avant), une source,
// sans 2ᵉ dimension. chart_query.mjs › milestonesOf les date au jour près.
export function milestonesApply(spec) {
    return goalApplies(spec) && !spec.splitBy && !(spec.extraSources || []).length
        && (spec.compare?.normalize ?? 'none') === 'none'
        && (!periodsAreMultiple(spec.periods) || periodsHighlighted(spec));
}

function normalizeGoal(raw, spec) {
    if (!isObject(raw) || !goalApplies(spec)) return null;
    const value = strictInt(raw.value, GOAL_RANGE);
    return value === null ? null : { value };
}

function normalizeView(raw, spec) {
    const src = isObject(raw) ? raw : {};
    const defaults = CHART_SPEC_DEFAULTS.view;
    const charts = allowedCharts(spec);
    const chart = choice(src.chart, charts, charts[0]);
    const columns = strictInt(src.columns, CHART_COLUMNS_RANGE);
    return {
        chart,
        orientation: choice(src.orientation, CHART_ORIENTATIONS, defaults.orientation),
        stack: bool(src.stack, defaults.stack),
        palette: choice(src.palette, CHART_PALETTES, defaults.palette),
        labels: bool(src.labels, defaults.labels),
        log: bool(src.log, defaults.log),
        top: intIn(src.top, defaults.top, chartTopRange(spec.groupBy)),
        // Dessiner « Autres » (les valeurs au-delà du top) ? Non par défaut
        // sur les formes à échelle (othersHidden) : regroupant souvent plus
        // que toutes les autres, il écrasait le graphique.
        others: bool(src.others, defaults.others),
        sort: choice(src.sort, CHART_SORTS, defaults.sort),
        smooth: bool(src.smooth, defaults.smooth),
        // Mettre le record en avant (barres, courbes, aires d'une série).
        record: bool(src.record, defaults.record),
        // Prolonger à ce rythme (chart_goal.mjs), là où un objectif a un sens.
        projection: bool(src.projection, defaults.projection) && goalApplies({ ...spec, view: { chart } }),
        // Caps franchis (100, 500, 1 000…) sur une courbe de cumul ; montrés
        // seulement quand milestonesApply (la comparaison est normalisée
        // après la vue).
        milestones: bool(src.milestones, defaults.milestones) && goalApplies({ ...spec, view: { chart } }),
        // Réglages de carte, seulement sur une carte (les autres graphiques
        // gardent leur forme).
        ...(chart === 'map' ? { map: normalizeMapView(src.map) } : {}),
        // Situer un chiffre clé (écart avec la période précédente, ou valeur
        // année par année) : dashboard_model.mjs › numberContext. Activé par
        // défaut, seulement sur un chiffre clé.
        ...(chart === 'number' ? { context: bool(src.context, true) } : {}),
        // Petits graphiques par ligne : seulement quand il est choisi (absent
        // = automatique) ; gardé d'une présentation à l'autre, sans effet
        // hors des petits graphiques (columnsApply).
        ...(columns !== null ? { columns } : {}),
    };
}

export const MAP_VIEW_DEFAULTS = Object.freeze({
    scale: 'quantile', classes: 5, frame: 'auto', highlight: true, gridSize: GRID_DEFAULT_SIZE,
});

function normalizeMapView(raw) {
    const src = isObject(raw) ? raw : {};
    const d = MAP_VIEW_DEFAULTS;
    return {
        scale: choice(src.scale, MAP_SCALES, d.scale),
        classes: intIn(src.classes, d.classes, MAP_CLASSES_RANGE),
        frame: normalizeFrame(src.frame, d.frame),
        // Contour des zones qui ont changé depuis la vignette précédente.
        highlight: bool(src.highlight, d.highlight),
        // Grille : km entre deux centres de cases (zone_grid.mjs › GRID_SIZES).
        gridSize: normalizeGridSize(src.gridSize),
    };
}

// Montée de version : v1 est la première, rien à migrer. Une description
// sans `v` est lue comme v1.
function migrate(raw) {
    const version = raw.v === undefined ? CHART_SPEC_VERSION : raw.v;
    if (!Number.isInteger(version) || version < 1) return raw;
    if (version > CHART_SPEC_VERSION) return null;
    return raw;
}

export function normalizeChartSpec(raw, newId = newChartId) {
    const src = isObject(raw) ? migrate(raw) : {};
    if (src === null) return null;
    if (isImageSpec(src)) return normalizeImageSpec(src, newId);

    const source = isChartSource(src.source) ? src.source : CHART_SPEC_DEFAULTS.source;
    const extraSources = normalizeExtraSources(src.extraSources, source);
    const sources = [source, ...extraSources];
    const measure = normalizeMeasure(src.measure, sources);
    // Repli d'un cumul sur le mois, lisible sur toute durée (une courbe par
    // année n'aurait que quelques points).
    const fallbackGroup = STOCK_OPS.includes(measure.op) ? 'month' : CHART_SPEC_DEFAULTS.groupBy;
    const groups = allowedGroupBy(measure, sources);
    // (Série en cours : « au total » seulement.)
    const groupBy = choice(src.groupBy, groups, groups.includes(fallbackGroup) ? fallbackGroup : groups[0]);
    const splitBy = choice(src.splitBy, allowedSplitBy(groupBy, sources, measure), null);
    let periods = normalizePeriods(src.periods);
    // Lancement et survie : la période choisit les caches (publiées dans la
    // période), le calcul n'en lit qu'une (chart_query.mjs › launchQuery,
    // survivalQuery) — des « comparé à » seraient ignorés en silence.
    if (['launch', 'survival'].includes(measure.op) && periods?.length > 1) periods = periods.slice(0, 1);

    const spec = {
        v: CHART_SPEC_VERSION,
        id: typeof src.id === 'string' && ID_RE.test(src.id) ? src.id : newId(),
        title: flatText(src.title, CHART_TITLE_MAX),
        source,
        extraSources,
        measure,
        groupBy,
        splitBy,
        filters: normalizeFilters(src.filters),
        periods,
    };
    // La vue d'abord : la présentation de la comparaison dépend du graphique.
    const view = normalizeView(src.view, spec);
    // Moments clés : carte seulement, et seuls (ils remplacent la liste).
    if (spec.periods) {
        const moments = spec.periods.find((p) => p.kind === 'moments');
        if (view.chart !== 'map') {
            const kept = spec.periods.filter((p) => p.kind !== 'moments');
            spec.periods = kept.length ? kept : null;
        } else if (moments) {
            spec.periods = [moments];
        }
    }
    spec.compare = normalizeCompare(src.compare, { ...spec, view });
    spec.view = view;
    spec.goal = normalizeGoal(src.goal, spec);
    return spec;
}

// Tuile image : légende, image et cadrage ; le reste aux défauts.
function normalizeImageSpec(src, newId) {
    const d = CHART_SPEC_DEFAULTS;
    return {
        v: CHART_SPEC_VERSION,
        id: typeof src.id === 'string' && ID_RE.test(src.id) ? src.id : newId(),
        title: flatText(src.title, CHART_TITLE_MAX),
        source: d.source,
        extraSources: [],
        measure: { ...d.measure },
        groupBy: 'none',
        splitBy: null,
        filters: null,
        periods: null,
        compare: { ...d.compare },
        view: normalizeImageView(src.view),
        goal: null,
    };
}

// Nouvelle description à partir d'un modèle partiel (question toute faite,
// choix de la galerie). L'identifiant est toujours neuf.
export function createChartSpec(overrides = {}, newId = newChartId) {
    return normalizeChartSpec({ ...overrides, id: undefined }, newId);
}
