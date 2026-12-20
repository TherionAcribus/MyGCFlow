// Libellés de la page Statistiques : mesures, dimensions, clés d'axe,
// périodes, valeurs. Module pur : la traduction `t` et la locale sont
// passées par l'appelant (window.t dans la page, l'identité dans les tests).
//
// Les chaînes passent par `t('…')` écrit tel quel (jamais dans un template
// literal, jamais `t?.(…)`) : c'est ce que pybabel extrait (AGENTS.md).

import { OTHERS_KEY, UNKNOWN_KEY } from './stats_model.mjs';
import { cellLabel } from './zone_grid.mjs';
import { STILL_ACTIVE_KEY, isRateField, mapFrameContinent, mapFrameCountry } from './chart_spec.mjs';

const identity = (s, vars) => (vars
    ? String(s).replace(/\$\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m))
    : s);

// Mesures proposées à l'utilisateur, dans l'ordre du menu. `key` est la
// valeur du <select> (op ou op:champ).
export const MEASURE_CHOICES = Object.freeze([
    { key: 'count', measure: { op: 'count' } },
    { key: 'distinct:caches', measure: { op: 'distinct', field: 'caches' } },
    { key: 'distinct:days', measure: { op: 'distinct', field: 'days' } },
    { key: 'distinct:cache_type', measure: { op: 'distinct', field: 'cache_type' } },
    { key: 'distinct:country', measure: { op: 'distinct', field: 'country' } },
    { key: 'distinct:state', measure: { op: 'distinct', field: 'state' } },
    { key: 'distinct:owner', measure: { op: 'distinct', field: 'owner' } },
    { key: 'distinct:finder', measure: { op: 'distinct', field: 'finder' } },
    { key: 'distinct:county', measure: { op: 'distinct', field: 'county' } },
    { key: 'mean:difficulty', measure: { op: 'mean', field: 'difficulty' } },
    { key: 'mean:terrain', measure: { op: 'mean', field: 'terrain' } },
    { key: 'mean:age', measure: { op: 'mean', field: 'age' } },
    { key: 'mean:lifetime', measure: { op: 'mean', field: 'lifetime' } },
    { key: 'median:difficulty', measure: { op: 'median', field: 'difficulty' } },
    { key: 'median:terrain', measure: { op: 'median', field: 'terrain' } },
    { key: 'median:age', measure: { op: 'median', field: 'age' } },
    { key: 'median:lifetime', measure: { op: 'median', field: 'lifetime' } },
    // Relevés de l'export Évolution.
    { key: 'mean:favorites', measure: { op: 'mean', field: 'favorites' } },
    { key: 'median:favorites', measure: { op: 'median', field: 'favorites' } },
    { key: 'sum:favorites', measure: { op: 'sum', field: 'favorites' } },
    { key: 'max:favorites', measure: { op: 'max', field: 'favorites' } },
    { key: 'mean:finds', measure: { op: 'mean', field: 'finds' } },
    { key: 'median:finds', measure: { op: 'median', field: 'finds' } },
    { key: 'sum:finds', measure: { op: 'sum', field: 'finds' } },
    { key: 'max:finds', measure: { op: 'max', field: 'finds' } },
    { key: 'mean:elevation', measure: { op: 'mean', field: 'elevation' } },
    { key: 'median:elevation', measure: { op: 'median', field: 'elevation' } },
    { key: 'max:elevation', measure: { op: 'max', field: 'elevation' } },
    { key: 'mean:fav_percent', measure: { op: 'mean', field: 'fav_percent' } },
    { key: 'median:fav_percent', measure: { op: 'median', field: 'fav_percent' } },
    { key: 'max:fav_percent', measure: { op: 'max', field: 'fav_percent' } },
    // Mes poses : taux de favoris, taux de DNF (en %).
    { key: 'mean:fav_rate', measure: { op: 'mean', field: 'fav_rate' } },
    { key: 'mean:dnf_rate', measure: { op: 'mean', field: 'dnf_rate' } },
    // Mes poses : délai avant le premier trouveur (jours).
    { key: 'mean:ftf_delay', measure: { op: 'mean', field: 'ftf_delay' } },
    { key: 'median:ftf_delay', measure: { op: 'median', field: 'ftf_delay' } },
    // Jours depuis la dernière ligne (caches endormies).
    { key: 'since_last', measure: { op: 'since_last' } },
    { key: 'max_per_day', measure: { op: 'max_per_day' } },
    { key: 'streak', measure: { op: 'streak' } },
    { key: 'streak:current', measure: { op: 'streak', current: true } },
    { key: 'gap', measure: { op: 'gap' } },
    { key: 'cumulative:all', measure: { op: 'cumulative', from: 'all' } },
    { key: 'cumulative', measure: { op: 'cumulative' } },
    { key: 'active', measure: { op: 'active' } },
    { key: 'active_mean:age', measure: { op: 'active_mean', field: 'age' } },
    { key: 'active_mean:difficulty', measure: { op: 'active_mean', field: 'difficulty' } },
    { key: 'active_mean:terrain', measure: { op: 'active_mean', field: 'terrain' } },
    // Cartes par zones seulement (chart_spec.mjs › ZONE_ONLY_OPS) ; la part
    // trouvée vaut aussi hors carte.
    { key: 'dt_coverage', measure: { op: 'dt_coverage' } },
    { key: 'first_day', measure: { op: 'first_day' } },
    // Jeux Évolution croisés avec mes trouvailles.
    { key: 'found_share', measure: { op: 'found_share' } },
    { key: 'found_share:all', measure: { op: 'found_share', base: 'all' } },
    { key: 'unfound', measure: { op: 'unfound' } },
    { key: 'survival', measure: { op: 'survival' } },
    // Mes poses : courbes de lancement.
    { key: 'launch', measure: { op: 'launch' } },
]);

export function measureKey(measure) {
    if (['distinct', 'mean', 'median', 'sum', 'max', 'active_mean'].includes(measure.op)) return `${measure.op}:${measure.field}`;
    if (measure.op === 'cumulative' && measure.from === 'all') return 'cumulative:all';
    if (measure.op === 'streak' && measure.current) return 'streak:current';
    if (measure.op === 'found_share' && measure.base === 'all') return 'found_share:all';
    return measure.op;
}

export function measureOfKey(key) {
    return MEASURE_CHOICES.find((c) => c.key === key)?.measure || { op: 'count' };
}

// Regroupements proposés, dans l'ordre du menu, par famille.
export const GROUP_CHOICES = Object.freeze([
    { family: 'none', dims: ['none'] },
    { family: 'time', dims: ['year', 'quarter', 'month', 'week', 'day'] },
    { family: 'cyclic', dims: ['month_of_year', 'week_of_year', 'day_of_year', 'weekday'] },
    { family: 'category', dims: ['cache_type', 'container', 'difficulty', 'terrain', 'dt', 'country', 'state', 'county', 'owner', 'cache', 'finder', 'newcomer', 'loyalty', 'log_kind', 'first_find', 'attribute', 'age', 'lifetime', 'status', 'years_since', 'weeks_since_pub', 'months_since_pub', 'premium', 'challenge', 'elevation', 'favorites', 'fav_percent', 'published_year', 'published_month'] },
    { family: 'zone', dims: ['zone_country', 'zone_region', 'zone_subregion', 'zone_grid'] },
]);

// Graphiques proposés par l'éditeur (tous ceux que l'adaptateur dessine).
export const EDITOR_CHARTS = Object.freeze(['bar', 'line', 'area', 'donut', 'number', 'calendar', 'heatmap', 'radar', 'challenge', 'map', 'bump', 'lifeline']);

const UTC_DAY = 86400000;

// `zoneName(id)` : nom d'une zone (pays, région…) dans la langue de la page,
// lu dans les contours chargés (stats_page_geo.js) ; null tant qu'ils ne le
// sont pas — l'id est alors affiché. `zoneLevelName(cc, level)` : nom du
// niveau d'un pays (« départements », « comtés »), lu dans le catalogue
// géo (index.json) ; null tant qu'il n'est pas là. `cacheName(code)` : nom
// d'une cache de la dimension `cache` (clé = code GC, chart_sources.mjs ›
// posesCacheNames) ; null si inconnu — le code est alors affiché.
export function makeLabels({ t = identity, locale = 'fr', zoneName = null, zoneLevelName = null, cacheName = null } = {}) {
    const dateFmt = (options) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options });
    const dayFmt = dateFmt({ day: 'numeric', month: 'short', year: 'numeric' });
    const dayMonthFmt = dateFmt({ day: 'numeric', month: 'short' });
    const monthYearFmt = dateFmt({ month: 'short', year: 'numeric' });
    const monthYearLongFmt = dateFmt({ month: 'long', year: 'numeric' });
    const monthFmt = dateFmt({ month: 'short' });
    const monthLongFmt = dateFmt({ month: 'long' });
    const weekdayFmt = dateFmt({ weekday: 'short' });
    const weekdayLongFmt = dateFmt({ weekday: 'long' });
    const intFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
    const decFmt = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const halfFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    const compactFmt = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
    const perDayFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const perKm2Fmt = new Intl.NumberFormat(locale, { maximumSignificantDigits: 2 });
    const signedPctFmt = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' });
    const fromDay = (day) => new Date(day * UTC_DAY);

    const AGE = [
        t('Le jour même'), t('1 à 7 jours'), t('8 jours à 1 mois'), t('1 à 6 mois'),
        t('6 à 12 mois'), t('1 à 2 ans'), t('2 à 5 ans'), t('5 à 10 ans'),
        t('10 à 15 ans'), t('15 ans et plus'),
    ];

    // Tranches (chart_query.mjs › ELEVATION_LIMITS, FAVORITES_LIMITS).
    const ELEVATION_BANDS = [
        t('Moins de 100 m'), t('100 à 250 m'), t('250 à 500 m'), t('500 à 1 000 m'),
        t('1 000 à 1 500 m'), t('1 500 à 2 000 m'), t('2 000 à 2 500 m'), t('2 500 m et plus'),
    ];
    const FAVORITES_BANDS = [
        t('Aucun favori'), t('1 à 4 favoris'), t('5 à 9 favoris'), t('10 à 24 favoris'),
        t('25 à 49 favoris'), t('50 à 99 favoris'), t('100 favoris et plus'),
    ];
    // Pourcentage de favoris (chart_query.mjs › FAV_PERCENT_LIMITS).
    // Jamais de lettre après le « % » : « % d », « % e »… sont des
    // marqueurs de format Python pour babel (compile refusait la chaîne).
    const FAV_PERCENT_BANDS = [
        t('Moins de 10 %'), t('De 10 à 25 %'), t('De 25 à 50 %'),
        t('De 50 à 75 %'), t('De 75 à 90 %'), t('Au moins 90 %'),
    ];

    const DIMENSIONS = {
        none: t('Au total'),
        year: t('Année'),
        quarter: t('Trimestre'),
        month: t('Mois'),
        week: t('Semaine'),
        day: t('Jour'),
        month_of_year: t("Mois de l'année"),
        week_of_year: t("Semaine de l'année"),
        day_of_year: t("Jour de l'année"),
        weekday: t('Jour de la semaine'),
        cache_type: t('Type de cache'),
        container: t('Contenant'),
        difficulty: t('Difficulté'),
        terrain: t('Terrain'),
        dt: t('Difficulté / terrain'),
        country: t('Pays'),
        state: t('Région'),
        owner: t('Propriétaire'),
        attribute: t('Attribut'),
        age: t('Âge de la cache'),
        lifetime: t('Durée de vie'),
        status: t('Statut actuel'),
        years_since: t('Années depuis la pose'),
        weeks_since_pub: t('Semaines depuis la publication'),
        months_since_pub: t('Mois depuis la publication'),
        premium: t('Premium'),
        challenge: t('Cache défi'),
        elevation: t('Altitude'),
        favorites: t('Points favoris'),
        fav_percent: t('Pourcentage de favoris'),
        published_year: t('Année de publication'),
        published_month: t('Mois de publication'),
        cache: t('Cache'),
        finder: t('Visiteur'),
        newcomer: t('Visiteur nouveau ou habitué'),
        log_kind: t('Type de log'),
        first_find: t('Premier trouveur'),
        loyalty: t('Fidélité du visiteur'),
        county: t('Département'),
        zone_country: t('Pays (carte)'),
        zone_region: t('Région (carte)'),
        zone_subregion: t('Département, comté… (carte)'),
        zone_grid: t('Case de la grille (carte)'),
    };

    // Option du menu « regroupement » dans la phrase (« par année »).
    const GROUP_PHRASES = {
        none: t('au total'),
        year: t('par année'),
        quarter: t('par trimestre'),
        month: t('par mois'),
        week: t('par semaine'),
        day: t('par jour'),
        month_of_year: t("par mois de l'année"),
        week_of_year: t("par semaine de l'année"),
        day_of_year: t("par jour de l'année"),
        weekday: t('par jour de la semaine'),
        cache_type: t('par type de cache'),
        container: t('par contenant'),
        difficulty: t('par difficulté'),
        terrain: t('par terrain'),
        dt: t('par difficulté / terrain'),
        country: t('par pays'),
        state: t('par région'),
        owner: t('par propriétaire'),
        attribute: t('par attribut'),
        age: t('par âge de la cache'),
        lifetime: t('par durée de vie'),
        status: t('par statut actuel'),
        years_since: t('selon les années depuis la pose'),
        weeks_since_pub: t('semaine après semaine depuis la publication'),
        months_since_pub: t('mois après mois depuis la publication'),
        premium: t('selon Premium ou non'),
        challenge: t('selon défi ou non'),
        elevation: t("par tranche d'altitude"),
        favorites: t('par nombre de points favoris'),
        fav_percent: t('par pourcentage de favoris'),
        published_year: t('par année de publication'),
        published_month: t('par mois de publication'),
        cache: t('par cache'),
        finder: t('par visiteur'),
        newcomer: t('selon visiteur nouveau ou habitué'),
        log_kind: t('par type de log'),
        first_find: t('selon premier trouveur ou non'),
        loyalty: t('selon le nombre de mes caches trouvées'),
        county: t('par département'),
        zone_country: t('sur une carte des pays'),
        zone_region: t('sur une carte des régions'),
        zone_subregion: t('sur une carte des départements, comtés…'),
        zone_grid: t('sur une grille de cases'),
    };

    const GROUP_FAMILIES = {
        none: t('Un seul chiffre'),
        time: t('Au fil du temps'),
        cyclic: t('Pour comparer les périodes'),
        category: t('Par caractéristique'),
        zone: t('Sur une carte'),
    };

    // Option du menu « mesure » de la phrase. La source se choisit à part
    // (« Dans [mes trouvailles], afficher [le nombre] [par année] ») : les
    // mesures ne la nomment pas.
    const MEASURE_PHRASES = {
        count: t('le nombre'),
        'distinct:caches': t('le nombre de caches différentes'),
        'distinct:days': t('le nombre de jours différents'),
        'distinct:cache_type': t('le nombre de types de caches'),
        'distinct:country': t('le nombre de pays'),
        'distinct:state': t('le nombre de régions'),
        'distinct:owner': t('le nombre de propriétaires'),
        'distinct:finder': t('le nombre de visiteurs différents'),
        'distinct:county': t('le nombre de départements'),
        'mean:difficulty': t('la difficulté moyenne'),
        'mean:terrain': t('le terrain moyen'),
        'mean:age': t("l'âge moyen des caches"),
        'mean:lifetime': t('la durée de vie moyenne des caches archivées'),
        'median:difficulty': t('la difficulté médiane'),
        'median:terrain': t('le terrain médian'),
        'median:age': t("l'âge médian des caches"),
        'median:lifetime': t('la durée de vie médiane des caches archivées'),
        'mean:favorites': t('les points favoris moyens par cache'),
        'median:favorites': t('les points favoris médians par cache'),
        'sum:favorites': t('le total des points favoris'),
        'max:favorites': t('le plus de points favoris sur une cache'),
        'mean:finds': t('les trouvailles moyennes par cache'),
        'median:finds': t('les trouvailles médianes par cache'),
        'sum:finds': t('le total des trouvailles'),
        'max:finds': t('le plus de trouvailles sur une cache'),
        'mean:elevation': t("l'altitude moyenne"),
        'median:elevation': t("l'altitude médiane"),
        'max:elevation': t("l'altitude la plus haute"),
        'mean:fav_percent': t('le pourcentage de favoris moyen par cache'),
        'median:fav_percent': t('le pourcentage de favoris médian par cache'),
        'max:fav_percent': t('le plus fort pourcentage de favoris sur une cache'),
        'mean:fav_rate': t('le taux de favoris'),
        'mean:dnf_rate': t('le taux de DNF'),
        'mean:ftf_delay': t('le délai moyen avant le premier trouveur'),
        'median:ftf_delay': t('le délai médian avant le premier trouveur'),
        since_last: t("les jours depuis la dernière activité"),
        max_per_day: t('le record sur une journée'),
        streak: t('la plus longue série de jours de cache'),
        'streak:current': t('la série de jours de cache en cours'),
        gap: t('la plus longue pause sans trouvaille'),
        'cumulative:all': t('le cumul depuis le début'),
        cumulative: t('le cumul sur la période'),
        active: t('les caches actives'),
        'active_mean:age': t("l'âge moyen des caches actives"),
        'active_mean:difficulty': t('la difficulté moyenne des caches actives'),
        'active_mean:terrain': t('le terrain moyen des caches actives'),
        dt_coverage: t('le nombre de combinaisons D/T'),
        first_day: t('la date de la première trouvaille'),
        found_share: t("la part des caches actives que j'ai trouvées"),
        'found_share:all': t("la part des caches publiées que j'ai trouvées"),
        unfound: t("les caches en place que je n'ai pas trouvées"),
        survival: t('la part de chaque génération encore en place'),
        launch: t('le cumul par cache depuis la publication'),
    };

    // Nom court d'une mesure (titre par défaut, infobulles, chiffre clé). Le
    // compte prend le nom de la source (sourceNoun).
    const MEASURE_NAMES = {
        'distinct:caches': t('Caches différentes'),
        'distinct:days': t('Jours de cache'),
        'distinct:cache_type': t('Types de caches'),
        'distinct:country': t('Pays'),
        'distinct:state': t('Régions'),
        'distinct:owner': t('Propriétaires'),
        'distinct:finder': t('Visiteurs différents'),
        'distinct:county': t('Départements'),
        'mean:difficulty': t('Difficulté moyenne'),
        'mean:terrain': t('Terrain moyen'),
        'mean:age': t('Âge moyen des caches'),
        'mean:lifetime': t('Durée de vie moyenne'),
        'median:difficulty': t('Difficulté médiane'),
        'median:terrain': t('Terrain médian'),
        'median:age': t('Âge médian des caches'),
        'median:lifetime': t('Durée de vie médiane'),
        'mean:favorites': t('Points favoris moyens'),
        'median:favorites': t('Points favoris médians'),
        'sum:favorites': t('Total des points favoris'),
        'max:favorites': t('Le plus de points favoris'),
        'mean:finds': t('Trouvailles moyennes par cache'),
        'median:finds': t('Trouvailles médianes par cache'),
        'sum:finds': t('Total des trouvailles'),
        'max:finds': t('Le plus de trouvailles'),
        'mean:elevation': t('Altitude moyenne'),
        'median:elevation': t('Altitude médiane'),
        'max:elevation': t('Altitude la plus haute'),
        'mean:fav_percent': t('Pourcentage de favoris moyen'),
        'median:fav_percent': t('Pourcentage de favoris médian'),
        'max:fav_percent': t('Pourcentage de favoris le plus fort'),
        'mean:fav_rate': t('Taux de favoris'),
        'mean:dnf_rate': t('Taux de DNF'),
        'mean:ftf_delay': t('Délai avant le premier trouveur'),
        'median:ftf_delay': t('Délai médian avant le premier trouveur'),
        since_last: t("Jours depuis la dernière activité"),
        max_per_day: t('Record sur une journée'),
        streak: t('Plus longue série'),
        'streak:current': t('Série en cours'),
        gap: t('Plus longue pause'),
        'cumulative:all': t('Cumul depuis le début'),
        cumulative: t('Cumul sur la période'),
        active: t('Caches actives'),
        'active_mean:age': t('Âge moyen des actives'),
        'active_mean:difficulty': t('Difficulté moyenne des actives'),
        'active_mean:terrain': t('Terrain moyen des actives'),
        dt_coverage: t('Combinaisons D/T'),
        first_day: t('Première trouvaille'),
        found_share: t('Part des actives trouvées'),
        'found_share:all': t('Part des publiées trouvées'),
        unfound: t('Pas encore trouvées'),
        survival: t('Encore en place'),
        launch: t('Cumul par cache'),
    };

    // Sources : nom dans les menus, nom de ce qu'on compte (légendes,
    // titres), fin de phrase d'un écart.
    const SOURCE_LABELS = {
        finds: t('Mes trouvailles'),
        dnf: t('Mes DNF'),
        owned: t('Mes caches posées'),
        'poses.received': t('Trouvailles reçues sur mes caches'),
        'poses.dnf': t('DNF reçus sur mes caches'),
        'poses.favorites': t('Favoris reçus sur mes caches'),
        'poses.logs': t('Tous les logs de mes caches'),
        evolution: t('Caches publiées'),
        'evolution:archived': t('Caches archivées'),
    };
    const SOURCE_NOUNS = {
        finds: t('Trouvailles'),
        dnf: t('DNF'),
        owned: t('Caches posées'),
        'poses.received': t('Trouvailles reçues'),
        'poses.dnf': t('DNF reçus'),
        'poses.favorites': t('Favoris reçus'),
        'poses.logs': t('Logs'),
        evolution: t('Caches publiées'),
        'evolution:archived': t('Caches archivées'),
    };
    const SOURCE_COMPARED = {
        finds: t('par rapport à mes trouvailles'),
        dnf: t('par rapport à mes DNF'),
        owned: t('par rapport à mes caches posées'),
        'poses.received': t('par rapport aux trouvailles reçues'),
        'poses.dnf': t('par rapport aux DNF reçus'),
        'poses.favorites': t('par rapport aux favoris reçus'),
        'poses.logs': t('par rapport aux logs de mes caches'),
        evolution: t('par rapport aux caches publiées'),
        'evolution:archived': t('par rapport aux caches archivées'),
    };
    // Clé de libellé d'une source : « evolution:12:archived » →
    // « evolution:archived ».
    const sourceKey = (source) => {
        const text = String(source || 'finds');
        if (!text.startsWith('evolution:')) return text;
        return text.endsWith(':archived') ? 'evolution:archived' : 'evolution';
    };
    const sourceLabel = (source) => SOURCE_LABELS[sourceKey(source)] || String(source);
    const sourceNoun = (source) => SOURCE_NOUNS[sourceKey(source)] || String(source);
    const comparedToSource = (source) => SOURCE_COMPARED[sourceKey(source)] || '';

    const CHARTS = {
        bar: t('barres'),
        line: t('courbe'),
        area: t('aire'),
        donut: t('anneau'),
        number: t('chiffre clé'),
        calendar: t('calendrier'),
        heatmap: t('grille'),
        radar: t('radar'),
        challenge: t('grille de défi'),
        map: t('carte'),
        bump: t('classement'),
        lifeline: t('frise'),
    };

    // Raison d'indisponibilité d'un type de graphique (chartRequirement de
    // chart_spec.mjs) : aide actionnable de la bulle des types grisés du
    // sélecteur de l'éditeur — le réglage qui débloque le type.
    const CHART_REQUIREMENTS = {
        need_total: t('Choisir « au total ».'),
        need_time: t('Choisir un regroupement dans le temps ou une échelle ordonnée (difficulté, terrain, âge…).'),
        need_parts_additive: t("Choisir un regroupement par caractéristique, avec une mesure qui s'additionne (nombre, total)."),
        need_parts: t('Choisir un regroupement par caractéristique.'),
        need_few_parts: t('Choisir un regroupement à peu de valeurs (type, contenant, difficulté…) : ici, la plupart tomberaient dans « Autres ».'),
        need_day: t('Choisir « par jour ».'),
        need_dt_or_split: t('Choisir « par difficulté / terrain », ou ajouter un découpage.'),
        need_time_split_single: t('Choisir un regroupement dans le temps et un découpage, sur une seule source.'),
        need_challenge: t("Choisir « par difficulté / terrain », « par jour de l'année », « par mois » ou « par mois de publication », en comptant, sans découpage et sur une seule source."),
        need_zone: t('Choisir un regroupement « sur une carte ».'),
        need_cache_poses: t('Choisir « par cache », en comptant, sur une seule source de Mes poses.'),
        unavailable: t('Non disponible pour ce regroupement.'),
    };

    const LAYOUTS = {
        overlay: t('superposées'),
        side: t('côte à côte'),
        delta: t('en écart'),
        ridge: t('en crêtes'),
    };

    const ALIGNS = {
        calendar: t('Sur le calendrier (janvier avec janvier)'),
        absolute: t('À leurs vraies dates'),
    };
    const ELAPSED_ALIGN = {
        day: t('Jour par jour depuis le début'),
        week: t('Semaine par semaine depuis le début'),
        month: t('Mois par mois depuis le début'),
        quarter: t('Trimestre par trimestre depuis le début'),
        year: t('Année par année depuis le début'),
    };

    // Options du menu « Unité » de l'éditeur (« Valeurs et tri »). Le libellé
    // de none ne sert qu'à ce menu : stats_page_exports.js saute none.
    const NORMALIZE = {
        none: t('Nombre'),
        percent: t('En pourcentage du total'),
        per_day: t('Par jour de la période'),
        per_km2: t('Par km² (densité)'),
        share: t('En part de chaque case (100 %)'),
    };

    const PALETTES = {
        auto: t('Automatique'),
        accent: t('Une seule couleur'),
        multi: t('Une couleur par valeur'),
        gc: t('Couleurs des types (carte)'),
        heat: t('Dégradé selon la valeur'),
    };

    const SIZES = {
        S: t('Petit'),
        M: t('Moyen'),
        L: t('Grand'),
        XL: t('Toute la largeur'),
    };

    // Questions toutes faites (dashboard_model.mjs › QUESTIONS).
    // Mots cherchés par la galerie en plus du titre et de la description
    // (3ᵉ élément d'une question) : les noms usuels qu'elle ne porte pas — la
    // grille D/T est la « matrice » des panneaux de la carte.
    const DT_GRID_WORDS = t('matrice');
    const QUESTIONS = {
        total: [t('Nombre de trouvailles'), t('Le total de la période.')],
        days: [t('Jours de cache'), t('Les jours où vous avez trouvé au moins une cache.')],
        countries_count: [t('Pays visités'), t('Le nombre de pays de vos trouvailles.')],
        by_year: [t('Ma meilleure année'), t('Vos trouvailles année par année, sur tout votre historique.')],
        progress: [t('Ma progression'), t('Le total de vos trouvailles, mois après mois.')],
        months: [t('Mes mois les plus actifs'), t("Janvier, février… : quels mois de l'année vous cachez le plus.")],
        weekdays: [t('Mes jours de la semaine'), t('Du lundi au dimanche : quand vous trouvez vos caches.')],
        types: [t('Mes types de caches'), t('La part de chaque type, avec les couleurs de la carte.')],
        types_rank: [t('Le classement de mes types'), t('Quel type de cache domine chaque année, et lesquels montent ou descendent.'), t('rang évolution podium')],
        seasons_ridge: [t('Mes saisons, année après année'), t('Une crête par année, mois par mois : les saisons fortes sautent aux yeux.'), t('crêtes mois été hiver')],
        dt_by_year: [t('Difficulté et terrain, année par année'), t('Une grille difficulté / terrain par année, côte à côte, à la même échelle.'), t('matrice difficulté terrain')],
        countries: [t('Mes pays'), t('Les pays où vous avez le plus trouvé.')],
        owners: [t('Mes propriétaires favoris'), t('Les poseurs dont vous avez trouvé le plus de caches.')],
        difficulty: [t('Difficulté des caches'), t('Vos trouvailles par niveau de difficulté.')],
        terrain: [t('Terrain des caches'), t('Vos trouvailles par niveau de terrain.')],
        containers: [t('Tailles des caches'), t('Nano, micro, petite… : les contenants trouvés.')],
        age: [t('Âge des caches à la trouvaille'), t('Trouvées le jour de leur publication, ou des années après.')],
        record: [t('Mon record par année'), t('Le plus grand nombre de trouvailles en une journée, chaque année.')],
        ahead: [t("Suis-je en avance sur l'an dernier ?"), t("Le cumul de cette année et celui de l'an dernier, jour après jour.")],
        year_vs_last: [t("Cette année contre l'an dernier"), t("Vos trouvailles mois par mois, cette année et l'an dernier.")],
        year_delta: [t("Écart avec l'an dernier"), t("Combien de trouvailles en plus ou en moins que l'an dernier, chaque mois.")],
        vs_previous_12: [t('12 derniers mois'), t('Comparés aux 12 mois précédents.')],
        all_years: [t('Toutes mes années'), t('Le cumul de chaque année, superposé jour après jour.')],
        months_by_year: [t('Mes années mois par mois'), t('Une courbe par année, de janvier à décembre.')],
        types_vs_last: [t("Mes types cette année et l'an dernier"), t('Les parts de chaque type, côte à côte.')],
        received_by_month: [t('Trouvailles reçues par mois'), t('Les visites sur vos caches posées, mois après mois.')],
        favorites_total: [t('Favoris reçus'), t('Les points favoris laissés sur vos caches.')],
        received_total: [t('Trouvailles reçues'), t('Le nombre de trouvailles laissées sur vos caches.'), t('visites logs found it total')],
        dnf_received_total: [t('DNF reçus'), t('Les recherches infructueuses sur vos caches.'), t('échecs didn’t find it total')],
        received_progress: [t('Trouvailles reçues au fil du temps'), t('Le cumul des trouvailles reçues sur vos caches, mois après mois.'), t('cumul progression courbe')],
        logs_kinds: [t('Les logs par type'), t('La part de chaque sorte de log : trouvailles, DNF, notes, alertes, entretiens…'), t('types de logs répartition anneau')],
        last_find_since: [t('Depuis la dernière trouvaille'), t('Les jours écoulés depuis la dernière trouvaille reçue.'), t('sommeil dernière visite attente')],
        top_caches: [t('Mes caches les plus visitées'), t('Vos caches posées qui reçoivent le plus de trouvailles.')],
        top_finders: [t('Mes visiteurs les plus fidèles'), t('Les joueurs qui ont trouvé le plus de vos caches.')],
        owned_active: [t('Mes caches actives'), t('Combien de vos caches étaient en place, mois après mois.')],
        finds_vs_received: [t('Trouvées et reçues'), t('Vos trouvailles et celles reçues sur vos caches, année par année.')],
        owned_by_year: [t('Que reste-t-il de mes poses ?'), t('Vos caches posées chaque année, encore actives ou archivées depuis.'), t('survie statut archivées génération')],
        owned_lifetime: [t('Combien de temps vivent mes caches ?'), t('La durée de vie de vos caches, de la pose à leur archivage.'), t('longévité durée archivage')],
        owned_map: [t('Où sont mes caches ?'), t('Vos caches posées, zone par zone.'), t('carte départements régions')],
        logs_by_kind: [t('La vie de mes caches, log par log'), t('Tous les logs de vos caches chaque année : trouvailles, DNF, notes, entretiens…'), t('types de logs activité historique')],
        maintenance_by_year: [t('Alertes et entretiens'), t("Les alertes « besoin d'entretien » reçues et vos entretiens, année par année."), t('maintenance NM needs maintenance')],
        visitors_total: [t('Mes visiteurs'), t('Le nombre de joueurs différents qui ont trouvé vos caches.'), t('trouveurs joueurs uniques')],
        visitors_by_year: [t('Mes visiteurs par année'), t('Les joueurs différents venus sur vos caches, année par année.'), t('trouveurs joueurs uniques')],
        visitors_new: [t('Nouveaux visiteurs et habitués'), t("Les trouvailles reçues chaque année : la première d'un nouveau visiteur, ou celle d'un joueur déjà venu sur l'une de vos caches."), t('fidélité nouveaux trouveurs')],
        received_weekdays: [t('Quand viennent mes visiteurs ?'), t('Les trouvailles reçues selon le jour de la semaine.'), t('semaine week-end')],
        received_seasons: [t('La saison des visites'), t("Les trouvailles reçues selon le mois de l'année."), t('saison mois été hiver')],
        fav_rate_total: [t('Mon taux de favoris'), t('La part des trouvailles reçues qui portent un point favori.'), t('favoris PF pourcentage')],
        fav_rate_caches: [t('Mes caches les plus aimées'), t('Le taux de favoris de chaque cache : la part de ses trouvailles qui portent un point favori.'), t('favoris PF pourcentage classement')],
        fav_rate_types: [t('Les types qui plaisent le plus'), t('Le taux de favoris de vos caches, type par type.'), t('favoris PF pourcentage')],
        dnf_rate_caches: [t('Mes caches les plus coriaces'), t('Le taux de DNF de chaque cache : la part des DNF parmi ses trouvailles et DNF.'), t('difficulté échecs pourcentage')],
        dnf_rate_difficulty: [t('La difficulté ressentie'), t('Le taux de DNF de vos caches selon leur difficulté annoncée.'), t('difficulté échecs pourcentage')],
        received_by_age: [t("Les visites selon l'âge de la cache"), t('Les trouvailles reçues le jour de la publication, le premier mois… ou des années après.'), t('âge lancement publication')],
        lifeline_caches: [t('La frise de vie de mes caches'), t('Chaque cache de sa publication à son archivage, périodes désactivées en tirets, avec ses trouvailles, DNF, alertes et entretiens.'), t('chronologie histoire timeline désactivée')],
        launch_caches: [t('Le démarrage de mes caches'), t('Les trouvailles cumulées de chaque cache, mois après mois depuis sa publication : laquelle a le mieux démarré ?'), t('lancement publication courbe départ')],
        launch_generations: [t('Mes caches démarrent-elles moins vite ?'), t("Les trouvailles cumulées par cache depuis la publication, en moyenne pour chaque année de pose."), t('lancement génération cohorte comparaison')],
        launch_types: [t('Le démarrage selon le type'), t('Les trouvailles cumulées par cache depuis la publication, en moyenne pour chaque type de cache.'), t('lancement type courbe')],
        caches_matrix: [t('Mes caches mois par mois'), t("Une ligne par cache, une case par mois : l'intensité des visites dans le temps."), t('matrice grille carte de chaleur activité')],
        collectors: [t('Mes plus grands collectionneurs'), t('Les joueurs qui ont trouvé le plus de vos caches différentes.'), t('fidélité visiteurs classement')],
        loyalty: [t('La fidélité de mes visiteurs'), t('Combien de joueurs ont trouvé une seule de vos caches, deux, trois à cinq… ou plus de cinquante.'), t('fidélité répartition visiteurs')],
        ftf_hunters: [t('Mes chasseurs de FTF'), t('Les joueurs qui ont été le plus souvent premiers à trouver vos caches.'), t('FTF premier trouveur first to find')],
        ftf_delay_total: [t('Délai du premier trouveur'), t('Le délai médian entre la publication de vos caches et leur première trouvaille.'), t('FTF premier trouveur délai')],
        ftf_delay_caches: [t('Les caches qui ont attendu leur premier trouveur'), t('Pour chaque cache, les jours entre sa publication et sa première trouvaille.'), t('FTF premier trouveur délai')],
        sleeping_caches: [t('Mes caches endormies'), t('Vos caches encore en place qui attendent une trouvaille depuis le plus longtemps.'), t('sommeil inactives dernière trouvaille')],
        received_by_generation: [t('Les visites de chaque génération'), t("Les trouvailles reçues selon l'année de pose de la cache."), t('année de pose cohorte')],
        dnf_by_year: [t('Mes DNF par année'), t('Vos recherches infructueuses, année par année.')],
        finds_vs_dnf: [t('Trouvailles et DNF'), t('Vos réussites et vos échecs, année par année.')],
        evo_active_now: [t('Caches actives'), t('Les caches en place dans la zone, à la fin de la période.')],
        evo_active: [t('Caches actives au fil du temps'), t('Le nombre de caches en place, mois après mois.')],
        evo_flows: [t('Publications et archivages'), t('Les caches qui apparaissent et celles qui disparaissent, chaque année.')],
        evo_published: [t('Publications par année'), t('Les nouvelles caches de la zone, année par année.')],
        evo_types: [t('Types des caches actives'), t('La part de chaque type parmi les caches en place.')],
        evo_counties: [t('Caches actives par département'), t('Où se trouvent les caches en place.')],
        evo_dt: [t('Grille D/T de la zone'), t('Difficulté et terrain des caches en place.'), DT_GRID_WORDS],
        evo_survival: [t('Que reste-t-il de chaque année ?'), t('Les caches publiées chaque année, encore actives ou archivées depuis.'), t('survie cohorte statut')],
        evo_park_age: [t('Âge moyen des caches actives'), t("Le parc vieillit-il ? L'âge moyen des caches en place, mois après mois."), t('vieillissement parc ancienneté')],
        evo_lifetime: [t('Durée de vie des caches archivées'), t('Combien de temps les caches sont restées en place avant leur archivage.'), t('longévité survie')],
        evo_lifetime_by_year: [t("Durée de vie moyenne, par année d'archivage"), t("L'âge moyen des caches archivées, l'année de leur archivage."), t('longévité')],
        evo_owners: [t('Les poseurs les plus présents'), t('Les propriétaires qui ont le plus de caches en place.'), t('propriétaires poseurs top classement')],
        evo_net: [t('Solde net chaque année'), t('Publications moins archivages : la zone gagne ou perd des caches.'), t('bilan écart différence')],
        evo_net_months: [t('Solde net, mois par mois'), t('Publications moins archivages sur les 12 derniers mois.'), t('bilan écart différence')],
        evo_published_ahead: [t("Plus de publications que l'an dernier ?"), t("Les publications cumulées de l'année, face à celles de l'an dernier."), t('comparer avance retard')],
        evo_published_vs_last: [t("Publications : cette année et l'an dernier"), t('Les nouvelles caches mois par mois, deux années côte à côte.'), t('comparer')],
        evo_best_month: [t('Le meilleur mois de publications'), t('Les nouvelles caches mois par mois, le record épinglé.'), t('record pic')],
        evo_archive_wave: [t("La plus forte vague d'archivages"), t('Les archivages mois par mois, le record épinglé.'), t('record pic')],
        evo_peak: [t('Le pic de caches actives'), t("Les caches en place à la fin de chaque année, l'année record épinglée."), t('record maximum')],
        evo_weekday: [t('Le jour préféré des poseurs'), t('Les caches publiées selon le jour de la semaine de leur pose.'), t('semaine dimanche week-end')],
        evo_archive_season: [t('La saison des archivages'), t("Les archivages selon le mois de l'année."), t('saison mois')],
        evo_pyramid: [t('Les caches en place, par année de publication'), t('La pyramide des âges du parc : combien de caches de chaque année sont encore là.'), t('pyramide âge ancienneté génération')],
        evo_lifetime_types: [t('Durée de vie selon le type'), t('Combien de temps chaque type de cache est resté en place avant son archivage (durée médiane).'), t('longévité type médiane')],
        evo_survival_curves: [t('Combien de temps tiennent les caches ?'), t("La part de chaque génération encore en place, année après année depuis sa pose (événements écartés)."), t('survie génération cohorte longévité')],
        evo_types_mix: [t('Le mélange des types au fil des ans'), t("La part de chaque type parmi les publications de l'année."), t('types proportion évolution')],
        evo_unfound_now: [t("Ce qu'il me reste à trouver"), t("Les caches en place que vous n'avez pas encore trouvées."), t('reste restantes non trouvées')],
        evo_unfound_types: [t('Il me reste à trouver, par type'), t("Les caches en place pas encore trouvées, type par type."), t('reste restantes non trouvées')],
        evo_unfound_counties: [t('Il me reste à trouver, par département'), t("Les caches en place pas encore trouvées, département par département."), t('reste restantes non trouvées')],
        evo_unfound_dt: [t('Il me reste à trouver, par D/T'), t("Les caches en place pas encore trouvées, pour chaque combinaison de difficulté et de terrain."), t('reste grille matrice')],
        evo_net_counties: [t('Les départements qui gagnent ou perdent'), t('Publications moins archivages sur 12 mois, département par département.'), t('solde bilan écart')],
        evo_zones_new: [t('Où apparaissent les caches cette année'), t("Les publications de l'année, zone par zone."), t('nouvelles carte')],
        evo_zones_gone: [t('Où disparaissent les caches cette année'), t("Les archivages de l'année, zone par zone."), t('archivages carte')],
        evo_favorites_types: [t('Les types les plus aimés'), t('Les points favoris moyens par cache, type par type.'), t('favoris PF popularité')],
        evo_favorites_bands: [t('Combien de favoris ont les caches ?'), t('Les caches en place selon leur nombre de points favoris.'), t('favoris PF popularité')],
        evo_favorites_map: [t('Où sont les caches les plus aimées'), t('Les points favoris moyens par cache, zone par zone.'), t('favoris PF carte')],
        evo_popular_types: [t('Les types les plus visités'), t('Les trouvailles moyennes par cache, type par type.'), t('trouvailles popularité visites')],
        evo_premium_share: [t('La part des caches Premium'), t("Les publications de l'année, Premium ou non."), t('premium abonnés')],
        evo_challenge_share: [t('La part des caches défis'), t("Les publications de l'année, défis ou non."), t('challenge défi')],
        evo_elevation: [t('À quelle altitude sont les caches ?'), t("Les caches en place par tranche d'altitude."), t('altitude montagne relief')],
        evo_elevation_map: [t("L'altitude des caches, zone par zone"), t("L'altitude moyenne des caches publiées dans chaque zone."), t('altitude montagne relief carte')],
        evo_highest: [t('La plus haute cache de la zone'), t("L'altitude de la cache publiée la plus haute."), t('altitude sommet record')],
        evo_coverage_now: [t('Ma part trouvée de la zone'), t('La part des caches en place que vous avez trouvées.'), t('couverture pourcentage')],
        evo_coverage_curve: [t('Ma couverture au fil du temps'), t('Votre part des caches en place, mois après mois.'), t('couverture pourcentage progression')],
        evo_coverage_types: [t('Ma couverture par type'), t('Votre part des caches en place, type par type.'), t('couverture pourcentage')],
        evo_coverage_dt: [t('Ma couverture D/T'), t('Votre part des caches en place, pour chaque combinaison de difficulté et de terrain.'), t('couverture grille matrice')],
        evo_owners_by_year: [t('Poseurs ayant publié chaque année'), t("Le nombre de propriétaires différents qui ont publié dans l'année."), t('propriétaires poseurs')],
        evo_top_favorite_caches: [t('Les caches les plus favorisées'), t('Les points favoris des caches de la zone, de la plus aimée à la moins aimée.'), t('favoris PF classement top')],
        evo_top_found_caches: [t('Les caches les plus trouvées'), t('Les trouvailles des caches de la zone, de la plus visitée à la moins visitée.'), t('trouvailles classement top visites')],
        evo_highest_caches: [t('Les caches les plus hautes'), t("L'altitude des caches de la zone, de la plus haute à la plus basse."), t('altitude montagne classement top sommet')],
        evo_jasmer: [t('La grille Jasmer de la zone'), t('Les mois de publication couverts par au moins une cache de la zone, depuis mai 2000.'), t('jasmer mois publication grille')],
        evo_sleeping_caches: [t('Les caches endormies'), t("Les caches en place sans trouvaille depuis le plus longtemps — jamais trouvée : depuis sa publication."), t('endormies dormantes sans trouvaille oubliées')],
        evo_favpercent_types: [t('Les types les plus appréciés'), t('Le pourcentage de favoris moyen par cache, type par type.'), t('pourcentage favoris PF% qualité')],
        evo_favpercent_bands: [t('Quelle qualité ont les caches ?'), t('Les caches en place selon leur pourcentage de favoris.'), t('pourcentage favoris PF% qualité')],
        evo_favpercent_map: [t('Où sont les caches de qualité'), t('Le pourcentage de favoris moyen par cache, zone par zone.'), t('pourcentage favoris PF% qualité carte')],
        best_day: [t('Ma meilleure journée'), t('Le plus de trouvailles en un jour, et quel jour.')],
        streak_longest: [t('Ma plus longue série'), t("Le plus de jours d'affilée avec au moins une trouvaille.")],
        streak_current: [t('Ma série en cours'), t("Les jours d'affilée jusqu'à aujourd'hui (ou hier : la journée n'est pas finie).")],
        gap_longest: [t('Ma plus longue pause'), t('Le plus de jours sans trouvaille entre deux caches.')],
        streak_by_year: [t('Mes séries année par année'), t("La plus longue série de chaque année.")],
        best_month: [t('Mon meilleur mois'), t('Vos trouvailles mois par mois, le record mis en avant.')],
        next_milestone: [t('Mon prochain cap'), t('Le prochain nombre rond, et quand vous y serez à ce rythme.')],
        year_pace: [t('Mon année à ce rythme'), t("Vos trouvailles de l'année, et où vous finirez au 31 décembre.")],
        year_curve: [t("Ma courbe de l'année, prolongée"), t("Le cumul de l'année, prolongé jusqu'au 31 décembre au rythme actuel.")],
        challenge_dt: [t('Ma grille D/T'), t('Les 81 combinaisons de difficulté et de terrain : celles qui manquent.'), DT_GRID_WORDS],
        challenge_calendar: [t('Mon calendrier 366'), t("Un jour de l'année sans trouvaille ? Les 366 jours, toutes années confondues.")],
        challenge_jasmer: [t('Ma grille Jasmer'), t('Une cache publiée chaque mois depuis mai 2000 : les mois qui manquent.')],
        challenge_months: [t('Mes mois de cache'), t('Chaque mois depuis votre première trouvaille : en avez-vous sauté un ?')],
        zones_conquest: [t('Ma conquête'), t('Quand vous avez trouvé votre première cache dans chaque département, comté…')],
        zones_by_year: [t('Mes zones année par année'), t("La carte de vos trouvailles à la fin de chaque année.")],
        zones_milestones: [t('Mes zones à chaque palier'), t('La carte à votre 100ᵉ, 500ᵉ, 1 000ᵉ trouvaille…')],
        zones_countries: [t('Ma carte du monde'), t('Vos trouvailles pays par pays.')],
        zones_types: [t('Types de caches par région'), t('Le nombre de types différents trouvés dans chaque région.')],
        evo_zones_active: [t('Caches actives, année par année'), t('La carte des caches en place à la fin de chaque année.')],
        evo_zones_density: [t('Densité des caches actives'), t('Les caches en place pour 1 000 km², zone par zone.')],
        evo_zones_coverage: [t('Ma couverture'), t('La part des caches actives que vous avez trouvées, zone par zone.')],
        evo_zones_coverage_years: [t('Ma couverture, année par année'), t('Votre part des caches actives à la fin de chaque année.')],
        zones_dt: [t('Grille D/T par région'), t('Combien des 81 combinaisons de difficulté et de terrain dans chaque région.'), DT_GRID_WORDS],
    };

    const QUESTION_GROUPS = {
        overview: t("Vue d'ensemble"),
        compare: t('Comparer les périodes'),
        when: t('Quand je cache'),
        caches: t('Les caches trouvées'),
        places: t('Lieux et poseurs'),
        poses: t('Mes caches posées'),
        poses_visitors: t('Mes visiteurs'),
        poses_caches: t('Ce que valent mes caches'),
        dnf: t('Mes DNF'),
        zone: t('La zone au fil du temps'),
        zone_compare: t('Comparer et records'),
        zone_coverage: t('Ma couverture'),
        zone_popularity: t('Popularité et terrain'),
        zone_caches: t('Les caches de la zone'),
        zone_maps: t('Cartes de la zone'),
        challenges: t('Mes défis'),
        maps: t('Mes cartes'),
        records: t('Séries et records'),
        goals: t('Objectifs et projections'),
    };

    // Fidélité d'un visiteur : caches différentes trouvées (LOYALTY_LIMITS de
    // chart_sources.mjs).
    const LOYALTY_BANDS = [
        t('1 cache'), t('2 caches'), t('3 à 5 caches'), t('6 à 10 caches'),
        t('11 à 20 caches'), t('21 à 50 caches'), t('51 caches et plus'),
    ];

    // Types de logs (POSES_LOG_KINDS de poses_dataset.py).
    const LOG_KINDS = {
        publish: t('Publication'),
        find: t('Trouvaille'),
        dnf: t('DNF'),
        note: t('Note'),
        owner_note: t('Note du propriétaire'),
        alert: t("Alerte (besoin d'entretien)"),
        maintenance: t('Entretien du propriétaire'),
        disable: t('Désactivation'),
        enable: t('Réactivation'),
        unarchive: t('Désarchivage'),
        archive: t('Archivage'),
        reviewer: t('Log du relecteur'),
        other: t('Autre log'),
    };

    // Une cache : son nom (la clé est son code GC), sinon la clé elle-même.
    // `withCode` : « Nom · GCXXXXX » — filtres (recherche par nom ou par
    // code), infobulles — sauf si le nom contient déjà le code (homonymes).
    function cacheLabel(key, { withCode = false } = {}) {
        const code = String(key);
        const name = (cacheName && cacheName(code)) || '';
        if (!name || name === code) return code;
        return withCode && !name.includes(code) ? `${name} · ${code}` : name;
    }

    function categoryLabel(dim, key, attributeName) {
        if (key === OTHERS_KEY) return t('Autres');
        if (key === UNKNOWN_KEY) return t('Inconnu');
        if (dim === 'attribute') return t(String(attributeName ? attributeName(key) : key));
        if (dim === 'owner') return String(key);
        // Pseudos et noms de caches : tels quels, jamais passés au catalogue.
        if (dim === 'finder') return String(key);
        if (dim === 'cache') return cacheLabel(key);
        if (dim === 'log_kind') return LOG_KINDS[key] ?? String(key);
        if (dim === 'newcomer') return key === 'new' ? t('Nouveau visiteur') : t('Visiteur déjà venu');
        if (dim === 'first_find') return key === 'ftf' ? t('Premier trouveur') : t('Trouvaille suivante');
        if (dim === 'status') return key === 'active' ? t('Encore active') : t('Archivée');
        if (dim === 'loyalty') return LOYALTY_BANDS[key] ?? String(key);
        // Case de grille : ses coordonnées (« 47,2° N · 1,5° O »).
        if (dim === 'zone_grid') {
            return cellLabel(key, { locale, north: t('N'), south: t('S'), east: t('E'), west: t('O') });
        }
        if (dim.startsWith('zone_')) return (zoneName && zoneName(key)) || String(key);
        // Types, contenants, pays, régions : noms du GPX, traduits par le
        // catalogue comme dans les panneaux de la carte.
        return t(String(key));
    }

    // Libellé d'une clé d'axe. `long` : forme développée des infobulles.
    function axisLabel(dim, key, { long = false, attributeName = null } = {}) {
        if (key === OTHERS_KEY) return t('Autres');
        if (key === UNKNOWN_KEY) return t('Inconnu');
        switch (dim) {
            case 'none': return t('Total');
            case 'year': case 'published_year': return String(key);
            case 'quarter': return t('T${q} ${y}', { q: key % 10, y: Math.floor(key / 10) });
            case 'month': case 'published_month': {
                const date = Date.UTC(Math.floor(key / 100), (key % 100) - 1, 1);
                return (long ? monthYearLongFmt : monthYearFmt).format(date);
            }
            case 'week':
                return long ? t('Semaine du ${date}', { date: dayFmt.format(fromDay(key)) }) : dayFmt.format(fromDay(key));
            case 'day': return dayFmt.format(fromDay(key));
            case 'month_of_year': return (long ? monthLongFmt : monthFmt).format(Date.UTC(2024, key - 1, 1));
            case 'week_of_year': return t('S${n}', { n: key });
            // Année bissextile de référence : la case 60 est le 29 février.
            case 'day_of_year': return dayMonthFmt.format(Date.UTC(2024, 0, key));
            // Le 1ᵉʳ janvier 2024 était un lundi (jour ISO 1).
            case 'weekday': return (long ? weekdayLongFmt : weekdayFmt).format(Date.UTC(2024, 0, key));
            case 'difficulty': case 'terrain': return halfFmt.format(Number(key));
            case 'dt': {
                const [d, tr] = String(key).split('|').map(Number);
                return t('D${d} / T${t}', { d: halfFmt.format(d), t: halfFmt.format(tr) });
            }
            case 'age': return AGE[key] ?? String(key);
            // Durée de vie : tranches de l'âge, puis « encore active ».
            case 'lifetime': return key === STILL_ACTIVE_KEY ? t('Encore active') : (AGE[key] ?? String(key));
            case 'status': return key === 'active' ? t('Encore active') : t('Archivée');
            case 'loyalty': return LOYALTY_BANDS[key] ?? String(key);
            case 'years_since': return key === 0 ? t('À la pose') : (key < 2 ? t('${n} an', { n: key }) : t('${n} ans', { n: key }));
            // Courbes de lancement : la 1ʳᵉ semaine (ou le 1ᵉʳ mois) après la publication.
            case 'weeks_since_pub': return t('Semaine ${n}', { n: key + 1 });
            case 'months_since_pub': return t('Mois ${n}', { n: key + 1 });
            case 'premium': return key === 'yes' ? t('Premium') : t('Non Premium');
            case 'challenge': return key === 'yes' ? t('Défi') : t('Pas un défi');
            case 'elevation': return ELEVATION_BANDS[key] ?? String(key);
            case 'favorites': return FAVORITES_BANDS[key] ?? String(key);
            case 'fav_percent': return FAV_PERCENT_BANDS[key] ?? String(key);
            case 'cache': return cacheLabel(key, { withCode: long });
            default: return categoryLabel(dim, key, attributeName);
        }
    }

    // Nom d'une période déployée (chart_periods.mjs) : son libellé
    // personnalisé, sinon ce qu'elle est concrètement (`as`) — « 2025 » pour
    // « la période précédente » de 2026.
    function periodLabel(entry) {
        const period = entry.period || {};
        if (period.label) return period.label;
        const as = entry.as || period;
        if (as.upTo) return upToLabel(as, entry.fullTo ?? entry.to);
        switch (as.kind) {
            case 'all': return t('Toute la période');
            case 'year': return String(as.year);
            case 'month': return monthYearLongFmt.format(Date.UTC(as.year, as.month - 1, 1));
            case 'rolling': return rollingLabel(as);
            case 'previous_rolling': return previousRollingLabel(as);
            case 'moment': return momentLabel(as.moment);
            default:
                return t('${from} – ${to}', { from: dayFmt.format(fromDay(entry.from)), to: dayFmt.format(fromDay(entry.fullTo ?? entry.to)) });
        }
    }

    // Période « depuis le début » : nommée par sa fin — « Jusqu'à fin 2011 »,
    // « Jusqu'à fin mars 2025 », « Jusqu'au 8 nov. 2025 ».
    function upToLabel(as, endDay) {
        if (as.kind === 'year') return t("Jusqu'à fin ${period}", { period: String(as.year) });
        if (as.kind === 'month') {
            return t("Jusqu'à fin ${period}", { period: monthYearLongFmt.format(Date.UTC(as.year, as.month - 1, 1)) });
        }
        return t("Jusqu'au ${date}", { date: dayFmt.format(fromDay(endDay)) });
    }

    // Vignette d'une carte aux moments clés (zone_model.mjs › keyMoments).
    function momentLabel(moment) {
        const date = dayFmt.format(fromDay(moment.day));
        switch (moment.kind) {
            case 'year_end': return String(moment.year);
            case 'quarter_end': return t('T${q} ${y}', { q: moment.quarter, y: moment.year });
            case 'milestone': return t('${n}ᵉ trouvaille', { n: intFmt.format(moment.value) });
            case 'new_zone': return t('Nouvelle zone · ${date}', { date });
            default: {
                // Dernier jour : nommé par ce qu'il a fusionné (« 2026 »).
                const year = (moment.also || []).find((m) => m.kind === 'year_end');
                return year ? String(year.year) : t('Au ${date}', { date });
            }
        }
    }

    function previousRollingLabel({ unit, count }) {
        if (count === 1) {
            if (unit === 'day') return t('La veille');
            if (unit === 'month') return t('Le mois précédent');
            return t("L'année précédente");
        }
        if (unit === 'day') return t('Les ${n} jours précédents', { n: count });
        if (unit === 'month') return t('Les ${n} mois précédents', { n: count });
        return t('Les ${n} années précédentes', { n: count });
    }

    // « par rapport à 2025 », « par rapport aux 12 mois précédents » : la
    // fin de phrase de l'écart d'un chiffre clé.
    function comparedTo(entry) {
        const as = entry.as || entry.period || {};
        if (!entry.period?.label && as.kind === 'previous_rolling') {
            if (as.count === 1) {
                if (as.unit === 'day') return t('par rapport à la veille');
                if (as.unit === 'month') return t('par rapport au mois précédent');
                return t("par rapport à l'année précédente");
            }
            if (as.unit === 'day') return t('par rapport aux ${n} jours précédents', { n: as.count });
            if (as.unit === 'month') return t('par rapport aux ${n} mois précédents', { n: as.count });
            return t('par rapport aux ${n} années précédentes', { n: as.count });
        }
        if (!entry.period?.label && as.upTo) {
            // « par rapport à fin 2024 », « par rapport au 11 nov. 2025 ».
            if (!entry.cut && as.kind === 'year') return t('par rapport à fin ${period}', { period: String(as.year) });
            if (!entry.cut && as.kind === 'month') {
                return t('par rapport à fin ${period}', { period: monthYearLongFmt.format(Date.UTC(as.year, as.month - 1, 1)) });
            }
            return t('par rapport au ${date}', { date: dayFmt.format(fromDay(entry.to)) });
        }
        // Coupée « à date » : comparée jusqu'à ce jour-là seulement.
        if (!entry.period?.label && entry.cut) return t('par rapport au ${date}', { date: dayFmt.format(fromDay(entry.to)) });
        return t('par rapport à ${period}', { period: periodLabel(entry) });
    }

    // Nom d'une série de comparaison : la période, marquée « en cours » ou
    // « au 8 nov. » quand la comparaison à date l'a coupée.
    function seriesPeriodLabel(entry) {
        if (entry.as?.upTo && !entry.period?.label) {
            if (entry.ongoing) return t("Jusqu'à aujourd'hui");
            if (entry.cut) return t("Jusqu'au ${date}", { date: dayFmt.format(fromDay(entry.to)) });
        }
        const label = periodLabel(entry);
        if (entry.ongoing) return t('${period} (en cours)', { period: label });
        if (entry.cut) return t('${period} (au ${date})', { period: label, date: dayMonthFmt.format(fromDay(entry.to)) });
        return label;
    }

    // Axe « depuis le début de chaque période » : rang 0 → « Mois 1 ».
    function elapsedLabel(unit, key) {
        const n = key + 1;
        switch (unit) {
            case 'day': return t('Jour ${n}', { n });
            case 'week': return t('Semaine ${n}', { n });
            case 'month': return t('Mois ${n}', { n });
            case 'quarter': return t('Trimestre ${n}', { n });
            default: return t('Année ${n}', { n });
        }
    }

    // Vraie date d'une case (infobulle d'un axe « depuis le début »).
    function dateInUnit(unit, day) {
        const date = fromDay(day);
        if (unit === 'month') return monthYearFmt.format(date);
        if (unit === 'quarter') {
            return t('T${q} ${y}', { q: Math.floor(date.getUTCMonth() / 3) + 1, y: date.getUTCFullYear() });
        }
        if (unit === 'year') return String(date.getUTCFullYear());
        return dayFmt.format(date);
    }

    function rollingLabel({ unit, count }) {
        if (count === 1) {
            if (unit === 'day') return t("Aujourd'hui");
            if (unit === 'month') return t('Le dernier mois');
            return t('La dernière année');
        }
        if (unit === 'day') return t('Les ${n} derniers jours', { n: count });
        if (unit === 'month') return t('Les ${n} derniers mois', { n: count });
        return t('Les ${n} dernières années', { n: count });
    }

    // « Chaque année », bornée ou non : « Chaque année de 2015 à 2020 »,
    // « Chaque mois depuis mars 2024 »…
    function eachLabel({ unit, from, to }) {
        const month = unit === 'month';
        const bound = (ymd) => (month
            ? monthYearLongFmt.format(Date.parse(ymd.slice(0, 7) + '-01T00:00:00Z'))
            : ymd.slice(0, 4));
        if (from && to) {
            const values = { from: bound(from), to: bound(to) };
            return month ? t('Chaque mois de ${from} à ${to}', values) : t('Chaque année de ${from} à ${to}', values);
        }
        if (from) return month ? t('Chaque mois depuis ${from}', { from: bound(from) }) : t('Chaque année depuis ${from}', { from: bound(from) });
        if (to) return month ? t("Chaque mois jusqu'à ${to}", { to: bound(to) }) : t("Chaque année jusqu'à ${to}", { to: bound(to) });
        return month ? t('Chaque mois') : t('Chaque année');
    }

    // Années ou mois choisis : nommés jusqu'à trois (« 2012, 2018, 2024 »,
    // « mars 2024, juin 2024 »), comptés au-delà.
    function pickedLabel({ unit, values }) {
        const month = unit === 'month';
        if (values.length > 3) {
            return month ? t('${n} mois choisis', { n: values.length }) : t('${n} années choisies', { n: values.length });
        }
        const name = (value) => (month ? monthYearLongFmt.format(Date.parse(value + '-01T00:00:00Z')) : value);
        return values.map(name).join(', ');
    }

    // Libellé d'une période telle que décrite (avant déploiement), pour les
    // menus.
    function periodChoiceLabel(period) {
        if (!period) return t('Période du tableau de bord');
        if (period.label) return period.label;
        if (period.upTo) {
            if (period.kind === 'current') return t("Jusqu'à aujourd'hui");
            if (period.kind === 'range') {
                return t("Jusqu'au ${date}", { date: dayFmt.format(Date.parse(period.to + 'T00:00:00Z')) });
            }
            return upToLabel(period, null);
        }
        switch (period.kind) {
            case 'all': return t('Toute la période');
            case 'year': return String(period.year);
            case 'month': return monthYearLongFmt.format(Date.UTC(period.year, period.month - 1, 1));
            case 'rolling': return rollingLabel(period);
            case 'each': return eachLabel(period);
            case 'picked': return pickedLabel(period);
            case 'current': return period.unit === 'month' ? t('Ce mois-ci') : t('Cette année');
            case 'previous': return t('La période précédente');
            case 'dashboard': return t('Période du tableau de bord');
            case 'moments':
                if (period.rule === 'quarter_end') return t('Moments clés : fins de trimestre');
                if (period.rule === 'milestones') return t('Moments clés : paliers (100ᵉ, 1 000ᵉ…)');
                if (period.rule === 'new_zone') return t('Moments clés : nouvelles zones');
                return t("Moments clés : fins d'année");
            case 'range':
                return t('${from} – ${to}', {
                    from: dayFmt.format(Date.parse(period.from + 'T00:00:00Z')),
                    to: dayFmt.format(Date.parse(period.to + 'T00:00:00Z')),
                });
            default: return '';
        }
    }

    // Libellé affiché d'une période (pastille, chiffre clé, vidéo, image) :
    // « Toute la période » ne dit rien de la durée — elle est nommée par
    // les années qu'elle couvre (« 2012 – 2026 », « 2026 »). `span` :
    // { from, to } en numéros de jour (entrée déployée ou étendue des
    // données) ; sans, ou pour une autre période (déjà précise), le
    // libellé du menu. Un libellé personnalisé prime.
    function periodShownLabel(period, span) {
        if (period?.kind !== 'all' || period.label || !span
            || !Number.isFinite(span.from) || !Number.isFinite(span.to)) return periodChoiceLabel(period);
        const first = fromDay(span.from).getUTCFullYear();
        const last = fromDay(span.to).getUTCFullYear();
        return first === last ? String(first) : t('${from} – ${to}', { from: String(first), to: String(last) });
    }

    // Frise de vie : état d'un couloir, intervalle, « aujourd'hui ».
    function lifelineState(state) {
        if (state === 1) return t('Désactivée');
        if (state === 2) return t('Archivée, puis désarchivée');
        return t('En place');
    }
    const formatSpan = (from, to) => t('${from} – ${to}', { from, to });
    const todayWord = () => t("aujourd'hui");

    // Champ d'un filtre et valeur proposée.
    function filterField(field) {
        if (field === 'source_kind') return t('Source');
        return DIMENSIONS[field] || field;
    }

    function filterValue(field, value, { attributeName = null } = {}) {
        if (field === 'source_kind') return value === 'lab' ? t('Lab Caches') : t('Géocaches');
        if (field === 'difficulty' || field === 'terrain') return halfFmt.format(Number(value));
        if (field === 'published_year') return String(value);
        if (field === 'cache') return cacheLabel(value, { withCode: true });
        return categoryLabel(field, value, attributeName);
    }

    // Noms courts des mois (janvier en tête) et des jours (lundi en tête),
    // pour le calendrier.
    const monthNames = () => Array.from({ length: 12 }, (_, i) => monthFmt.format(Date.UTC(2024, i, 1)));
    const weekdayNames = () => Array.from({ length: 7 }, (_, i) => weekdayFmt.format(Date.UTC(2024, 0, 1 + i)));

    // Valeur affichée : moyennes de D/T à une décimale, âge en jours entiers,
    // le reste en entiers. `compact` pour les graduations (12,3 k).
    // `bare` : sans unité (légende d'une carte, qui la donne une fois).
    function formatValue(value, measure, { compact = false, normalize = 'none', bare = false } = {}) {
        if (value === null || value === undefined || Number.isNaN(value)) return '—';
        if (normalize === 'percent' || normalize === 'share') return t('${n} %', { n: decFmt.format(value) });
        if (normalize === 'per_day') return t('${n} / jour', { n: perDayFmt.format(value) });
        // Densité : par 1 000 km² (des trouvailles par km² ne s'écrivent
        // qu'avec cinq zéros).
        if (normalize === 'per_km2') {
            const n = perKm2Fmt.format(value * 1000);
            return bare ? n : t('${n} / 1 000 km²', { n });
        }
        if (measure?.op === 'first_day') return dayFmt.format(fromDay(value));
        // Lancement : une moyenne par cache (12,5 trouvailles).
        if (measure?.op === 'launch') return halfFmt.format(value);
        // Part trouvée : pourcentage à une décimale (0,4 % se distingue de 0).
        // Taux de favoris, de DNF : de même.
        if (measure?.op === 'found_share' || measure?.op === 'survival'
            || (measure?.op === 'mean' && isRateField(measure.field))) {
            return bare ? decFmt.format(value) : t('${n} %', { n: decFmt.format(value) });
        }
        // Durée de vie, âge du parc : en années (« 0,8 an », « 4,2 ans »).
        if (((measure?.op === 'mean' || measure?.op === 'median') && measure.field === 'lifetime')
            || (measure?.op === 'active_mean' && measure.field === 'age')) {
            const n = decFmt.format(value);
            return bare ? n : (Math.abs(value) < 2 ? t('${n} an', { n }) : t('${n} ans', { n }));
        }
        // Altitude : mètres entiers.
        if (measure?.field === 'elevation' && ['mean', 'median', 'max'].includes(measure.op)) {
            const n = intFmt.format(Math.round(value));
            return bare ? n : t('${n} m', { n });
        }
        if (['mean', 'median', 'active_mean'].includes(measure?.op) && !['age', 'ftf_delay'].includes(measure.field)) return decFmt.format(value);
        if (((measure?.op === 'mean' || measure?.op === 'median') && ['age', 'ftf_delay'].includes(measure.field))
            || ['streak', 'gap', 'since_last'].includes(measure?.op)) {
            return t('${n} j', { n: intFmt.format(Math.round(value)) });
        }
        if (compact && Math.abs(value) >= 10000) return compactFmt.format(value);
        return intFmt.format(value);
    }

    // Unité d'une valeur affichée sans elle (`bare`), ou ''.
    function valueUnit(measure, normalize = 'none') {
        if (measure?.op === 'found_share' || measure?.op === 'survival'
            || (measure?.op === 'mean' && isRateField(measure.field))) return '%';
        return normalize === 'per_km2' ? t('/ 1 000 km²') : '';
    }

    // Écart signé : « +12 », « −3 » ; proportion : « +18 % ».
    function formatDelta(value, measure, normalize = 'none') {
        if (value === null || value === undefined || Number.isNaN(value)) return '—';
        const text = formatValue(Math.abs(value), measure, { normalize });
        if (value > 0) return '+' + text;
        if (value < 0) return '−' + text;
        return text;
    }

    function formatRatio(ratio) {
        if (ratio === null || ratio === undefined || Number.isNaN(ratio)) return '';
        // Arrondi à 0 % : rien (« +1 (0 %) » se lit comme « aucun écart »).
        if (Math.round(Math.abs(ratio) * 100) === 0) return '';
        // Même signe moins que formatDelta (« −10 (−3 %) », pas « (-3 %) »).
        return signedPctFmt.format(ratio).replace('-', '−');
    }

    function measureName(measure, source = 'finds') {
        if (measure?.op === 'count') return sourceNoun(source);
        return MEASURE_NAMES[measureKey(measure)] || sourceNoun(source);
    }

    // Grille de défi (chart_challenge.mjs) : couverture, tours complets et
    // cases qui manquent au tour suivant. Mêmes textes que les panneaux de
    // la carte (stats_panels.js) pour les deux premiers.
    const pctFmt = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
    const CHALLENGE_LIST_MAX = 8;
    function challengeCellLabel(metric, key) {
        if (metric === 'dt') return axisLabel('dt', key);
        if (metric === 'calendar') return axisLabel('day_of_year', key);
        return axisLabel('month', key, { long: true });
    }
    function challengeLines(metric, { filled, available, loops, next }, keys) {
        const values = { filled: intFmt.format(filled), available: intFmt.format(available),
            pct: pctFmt.format(available ? filled / available : 0) };
        let coverage;
        if (metric === 'dt') coverage = t('Combinaisons : ${filled}/${available} (${pct})', values);
        else if (metric === 'calendar') coverage = t('Jours : ${filled}/${available} (${pct})', values);
        else coverage = t('Mois : ${filled}/${available} (${pct})', values);
        const n = intFmt.format(loops);
        let tours;
        if (metric === 'jasmer') tours = t('Tours de Jasmer : ${n}', { n });
        else if (metric === 'finds_ym') tours = t('Tours année × mois : ${n}', { n });
        else if (metric === 'calendar') tours = t('Tours de calendrier : ${n}', { n });
        else tours = t('Tours de matrice : ${n}', { n });
        let missing = '';
        if (available && next.length) {
            const count = intFmt.format(next.length);
            const round = intFmt.format(loops + 1);
            if (next.length <= CHALLENGE_LIST_MAX) {
                const list = next.map((i) => challengeCellLabel(metric, keys[i])).join(' · ');
                missing = loops === 0 ? t('Il manque : ${list}', { list })
                    : t('Pour le tour ${round} : ${list}', { round, list });
            } else {
                missing = loops === 0 ? t('Il manque ${count} cases', { count })
                    : t('Pour le tour ${round}, encore ${count} cases', { round, count });
            }
        }
        return { coverage, tours, missing };
    }

    // Jours d'un record (meilleure journée, série, pause) : « le 12 juil.
    // 2024 », « du 3 au 25 juil. 2024 ».
    function recordText(record) {
        if (!record || record.from === null || record.from === undefined) return '';
        if (record.from === record.to) return t('le ${date}', { date: dayFmt.format(fromDay(record.from)) });
        return t('du ${from} au ${to}', { from: dayFmt.format(fromDay(record.from)), to: dayFmt.format(fromDay(record.to)) });
    }

    // Bilan de deux périodes comparées (chart_query.mjs › comparisonVerdict) :
    // { lead, text, ratio, versus } — « 2026 à ce jour : 343 », « −9 »,
    // « −2,6 % », « par rapport au 15 nov. 2025 » (à date) ou « par rapport
    // à 2025 » (périodes entières).
    function verdictLines(verdict, entries, measure) {
        const [a, b] = verdict.values;
        const [first, second] = entries;
        const period = verdict.current === 0
            ? t('${period} à ce jour', { period: periodLabel(first) })
            : periodLabel(first);
        const diff = a - b;
        return {
            lead: t('${label} : ${value}', { label: period, value: formatValue(a, measure) }),
            text: formatDelta(diff, measure),
            ratio: b ? formatRatio(diff / b) : '',
            versus: verdict.toDate && verdict.current === 0
                ? t('par rapport au ${date}', { date: dayFmt.format(fromDay(verdict.ends[1])) })
                : comparedTo(second),
        };
    }

    // Objectif et projection d'un chiffre clé (chart_goal.mjs › numberOutlook) :
    // { progress, lines } — « 812 / 1 000 · 81 % », puis la date atteinte, la
    // date estimée ou la fin de période à ce rythme.
    function outlookLines(outlook, measure, { projection = false } = {}) {
        const value = (v) => formatValue(v, measure);
        const day = (d) => dayFmt.format(fromDay(d));
        const lines = [];
        let progress = '';
        if (outlook.goal) {
            progress = t('${value} / ${goal} · ${pct}', {
                value: value(outlook.value), goal: value(outlook.goal), pct: pctFmt.format(outlook.ratio),
            });
            if (outlook.reached) {
                lines.push(outlook.reachedDay !== null && outlook.reachedDay !== undefined
                    ? t('Objectif atteint le ${date}', { date: day(outlook.reachedDay) })
                    : t('Objectif atteint'));
            } else if (outlook.eta !== null) {
                lines.push(t('À ce rythme : ${goal} le ${date}', { goal: value(outlook.goal), date: day(outlook.eta) }));
            } else if (outlook.short !== null) {
                lines.push(t("À ce rythme : ${n} en fin de période, ${short} de moins que l'objectif", {
                    n: value(outlook.projected), short: value(outlook.short),
                }));
            }
        }
        if (projection && outlook.projected !== null && !(outlook.goal && outlook.short !== null)) {
            lines.push(t('À ce rythme : ${n} en fin de période', { n: value(outlook.projected) }));
        }
        return { progress, lines };
    }

    // Titre par défaut d'un graphique sans titre : « Trouvailles par
    // année », « Caches actives par mois ». Une autre mesure qu'un compte,
    // hors des trouvailles, nomme sa source : « Visiteurs différents par
    // mois — Trouvailles reçues ».
    function defaultTitle(spec) {
        const source = spec.source || 'finds';
        let name = measureName(spec.measure, source);
        const others = spec.extraSources || [];
        if (others.length) {
            name = [source, ...others].map(sourceNoun).join(' / ');
            if (spec.measure.op !== 'count') name = measureName(spec.measure, source) + ' — ' + name;
        } else if (!['count', 'active', 'active_mean', 'found_share', 'unfound', 'survival'].includes(spec.measure.op) && source !== 'finds') {
            name = name + ' — ' + sourceNoun(source);
        }
        if (spec.groupBy === 'none') return name;
        if (spec.view?.chart === 'map') return mapTitle(spec, name);
        return t('${measure} ${group}', { measure: name, group: GROUP_PHRASES[spec.groupBy] || '' });
    }

    function continentName(id) {
        switch (id) {
            case 'europe': return t('Europe');
            case 'northamerica': return t('Amérique du Nord');
            case 'southamerica': return t('Amérique du Sud');
            case 'africa': return t('Afrique');
            case 'asia': return t('Asie');
            case 'oceania': return t('Océanie');
            default: return id;
        }
    }

    // Pays d'un cadrage : nom des contours, sinon celui du navigateur
    // (codes ISO à deux lettres), sinon le code.
    let regionNames;
    function countryName(cc) {
        const name = zoneName && zoneName(cc);
        if (name) return name;
        if (/^[A-Z]{2}$/.test(cc)) {
            try {
                regionNames ??= new Intl.DisplayNames(locale, { type: 'region' });
                return regionNames.of(cc) || cc;
            } catch { /* navigateur sans DisplayNames */ }
        }
        return cc;
    }

    // Titre d'une carte par zones : le niveau des zones et le cadrage —
    // « Trouvailles par départements · France », « … par régions ·
    // Europe », « … par pays · Monde ». Sur un pays, le niveau prend son nom
    // local (catalogue géo) ; un pays sans niveau 2 montre son niveau 1 sur
    // une carte des sous-régions. Cadrage automatique : pas de lieu.
    function mapTitle(spec, measure) {
        const frame = spec.view.map?.frame || 'auto';
        const cc = mapFrameCountry(frame);
        const local = (level) => (cc && zoneLevelName ? zoneLevelName(cc, level) : null);
        let group;
        switch (spec.groupBy) {
            case 'zone_country': group = t('par pays'); break;
            case 'zone_region': {
                const zones = local('region');
                group = zones ? t('par ${zones}', { zones }) : t('par régions');
                break;
            }
            case 'zone_subregion': {
                const zones = local('subregion') || local('region');
                group = zones ? t('par ${zones}', { zones }) : t('par départements, comtés…');
                break;
            }
            default: group = GROUP_PHRASES[spec.groupBy] || '';
        }
        const title = t('${measure} ${group}', { measure, group });
        const place = cc ? countryName(cc)
            : mapFrameContinent(frame) ? continentName(frame)
            : frame === 'world' ? t('Monde')
            : null;
        return place ? t('${title} · ${place}', { title, place }) : title;
    }

    return {
        t,
        locale,
        dimension: (dim) => DIMENSIONS[dim] || dim,
        groupPhrase: (dim) => GROUP_PHRASES[dim] || dim,
        groupFamily: (family) => GROUP_FAMILIES[family] || family,
        measurePhrase: (key) => MEASURE_PHRASES[key] || key,
        measureName,
        chart: (chart) => CHARTS[chart] || chart,
        chartRequirement: (key) => CHART_REQUIREMENTS[key] || key,
        size: (size) => SIZES[size] || size,
        question: (id) => ({ title: QUESTIONS[id]?.[0] || id, description: QUESTIONS[id]?.[1] || '', keywords: QUESTIONS[id]?.[2] || '' }),
        questionGroup: (group) => QUESTION_GROUPS[group] || group,
        layout: (layout) => LAYOUTS[layout] || layout,
        align: (align, unit) => (align === 'elapsed' ? ELAPSED_ALIGN[unit] || ELAPSED_ALIGN.day : ALIGNS[align]) || align,
        normalize: (mode) => NORMALIZE[mode] || mode,
        palette: (palette) => PALETTES[palette] || palette,
        filterField,
        filterValue,
        cacheLabel,
        lifelineState,
        formatSpan,
        todayWord,
        monthNames,
        weekdayNames,
        axisLabel,
        periodLabel,
        seriesPeriodLabel,
        comparedTo,
        comparedToSource,
        sourceLabel,
        sourceNoun,
        elapsedLabel,
        dateInUnit,
        periodChoiceLabel,
        periodShownLabel,
        continentName,
        formatValue,
        valueUnit,
        formatDelta,
        formatRatio,
        defaultTitle,
        challengeLines,
        challengeCellLabel,
        recordText,
        verdictLines,
        outlookLines,
    };
}
