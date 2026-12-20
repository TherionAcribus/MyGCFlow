// Panneaux de statistiques : modèle pur (réglages, comptage, grilles, mise en page).
//
// Les panneaux (matrice D/T, Jasmer, calendrier 366, histogrammes) se
// remplissent au fil de l'animation. Le comptage est INCRÉMENTAL et partagé :
// un seul accumulateur pour tous les panneaux, alimenté jour après jour par
// les caches qui apparaissent — le coût par jour est proportionnel aux
// nouvelles caches, pas au nombre de panneaux ni à la taille de la sélection.
//
// Tout ce qui structure un graphe (échelle, ordre des lignes, top-N, bornes)
// vient d'une RÉFÉRENCE (les comptes en fin d'animation), jamais de l'état
// courant : sinon les barres se redimensionneraient et changeraient de rang à
// chaque jour.
//
// Aucune dépendance au DOM : logique testable par `node --test`
// (test_stats_model.mjs). Le dessin vit dans stats_render.mjs, le cycle de vie
// dans stats_panels.js.

import { counterAt, counterMaxFor, eventsInRange } from './evolution_timeline.mjs';
import { EVO_NEVER_DAY } from './evolution_style.mjs';
import { modeOf } from './app_mode.mjs';

// ---------------------------------------------------------------------------
// Réglages — miroir exact de stats_settings.py. Les deux côtés passent les
// mêmes vecteurs (tests/fixtures/stats/settings_cases.json).
// ---------------------------------------------------------------------------

export const STATS_MAX_PANELS = 6;

export const STATS_METRICS_BY_KIND = Object.freeze({
    grid: Object.freeze(['dt', 'jasmer', 'finds_ym', 'calendar', 'activity']),
    bar: Object.freeze(['cache_type', 'container', 'difficulty', 'terrain', 'year', 'month', 'weekday', 'age', 'country', 'state', 'attribute', 'owner']),
    // Anneau (camembert si le trou vaut 0) : catégories seulement.
    donut: Object.freeze(['cache_type', 'container', 'country', 'state', 'attribute', 'owner']),
    // Courbe des trouvailles cumulées.
    line: Object.freeze(['cumulative']),
    // Tuiles de chiffres clés (STATS_COUNTER_ITEMS).
    counter: Object.freeze(['summary']),
});

// Mode Évolution (page /evolution) : le jeu compte des CACHES (poses et
// archivages), pas des trouvailles. Registre distinct des métriques et liste
// de panneaux propre (`stats.evolution_panels`) ; la normalisation accepte
// l'union des deux registres, le rendu filtre par mode (visiblePanels).
export const EVOLUTION_METRICS_BY_KIND = Object.freeze({
    grid: Object.freeze([]),
    bar: Object.freeze(['cache_type', 'container', 'difficulty', 'terrain', 'country', 'state', 'county', 'status', 'lifetime', 'pose_year', 'archive_year', 'owner']),
    donut: Object.freeze(['cache_type', 'container', 'country', 'state', 'county', 'status', 'owner']),
    line: Object.freeze(['actives', 'placees', 'archivees']),
    counter: Object.freeze(['summary']),
});

// Page Mes poses (/poses) : le jeu compte les TROUVAILLES REÇUES (logs « Found
// it » des autres joueurs sur les caches posées), avec les mêmes propriétés
// que les trouvailles du mode principal (date_find = date du log, attributs
// de la cache) : les métriques du mode principal s'y appliquent telles
// quelles, plus la cache trouvée et le trouveur. Liste `stats.poses_panels`.
export const POSES_METRICS_BY_KIND = Object.freeze({
    grid: Object.freeze(['dt', 'finds_ym', 'calendar', 'activity']),
    bar: Object.freeze(['cache', 'finder', 'year', 'month', 'weekday', 'age', 'cache_type', 'container', 'difficulty', 'terrain', 'country', 'state']),
    donut: Object.freeze(['cache', 'finder', 'cache_type', 'container', 'country', 'state']),
    line: Object.freeze(['cumulative']),
    counter: Object.freeze(['summary']),
});

// Page principale : chaque panneau compte une SOURCE (`options.source`) —
// les trouvailles (défaut, clé absente), les DNF du joueur (un événement par
// log « Didn't find it », date_find = date du DNF) ou ses caches posées (un
// événement par cache, date_find = apparition). Mêmes propriétés que les
// trouvailles : les métriques s'appliquent telles quelles, chacune dans son
// registre (sans les métriques sans objet : attributs, âge, Jasmer…).
export const STATS_SOURCES = Object.freeze(['finds', 'dnf', 'owned']);
// Page Mes poses : trouvailles reçues (défaut), DNF reçus (un événement par
// log « Didn't find it » sur une cache posée) ou favoris reçus (trouvaille
// reçue portant un point favori) — même valeur « dnf », autre sens que sur
// la page principale, mais les listes de panneaux sont séparées.
export const POSES_STATS_SOURCES = Object.freeze(['finds', 'dnf', 'favorites']);
// Page Parcours : les trouvailles et Labs du parcours ouvert (défaut), ou ses
// DNF (parcours_stats.mjs) — mêmes propriétés que les trouvailles.
export const PARCOURS_STATS_SOURCES = Object.freeze(['finds', 'dnf']);
// Registre de la page Parcours : celui des trouvailles, sans les mesures
// pensées pour des années de jeu (Jasmer, mois × année, calendrier, année
// d'activité, années, mois, jours de la semaine) — un parcours dure de
// quelques heures à quelques semaines. À la place : les journées du voyage
// (`trip_day`), l'heure des trouvailles (`hour`) et la distance par mode de
// déplacement (`travel_mode`, lue dans la chronologie, hors accumulateur),
// et le profil d'altitude des trajets à pied et à vélo (courbe `elevation`,
// parcours_elevation.mjs — altitude en fonction de la distance, hors
// accumulateur).
export const PARCOURS_METRICS_BY_KIND = Object.freeze({
    grid: Object.freeze(['dt']),
    bar: Object.freeze(['trip_day', 'hour', 'travel_mode', 'cache_type', 'container', 'difficulty', 'terrain', 'age', 'country', 'state', 'attribute', 'owner']),
    donut: Object.freeze(['travel_mode', 'cache_type', 'container', 'country', 'state', 'attribute', 'owner']),
    line: Object.freeze(['cumulative', 'elevation']),
    counter: Object.freeze(['summary']),
});
// Source « DNF » du Parcours : les caches qui ont résisté pendant le voyage.
export const PARCOURS_DNF_METRICS_BY_KIND = Object.freeze({
    grid: Object.freeze(['dt']),
    bar: Object.freeze(['cache', 'trip_day', 'hour', 'cache_type', 'container', 'difficulty', 'terrain', 'country', 'state', 'owner']),
    donut: Object.freeze(['cache', 'cache_type', 'container', 'country', 'state', 'owner']),
    line: Object.freeze(['cumulative']),
    counter: Object.freeze(['summary']),
});
// Union de toutes les pages : la normalisation accepte la valeur quelle que
// soit la liste (`stats.panels` / `stats.poses_panels`), l'interprétation par
// page est celle de statsPanelSource — « owned » sur Mes poses et
// « favorites » sur la page principale retombent sur « finds ».
export const ALL_STATS_SOURCES = Object.freeze([...STATS_SOURCES, 'favorites']);
export const DNF_METRICS_BY_KIND = Object.freeze({
    grid: Object.freeze(['dt', 'finds_ym', 'calendar', 'activity']),
    // « cache » : les caches qui résistent (un DNF chacune, course possible).
    bar: Object.freeze(['cache', 'cache_type', 'container', 'difficulty', 'terrain', 'year', 'month', 'weekday', 'country', 'state', 'owner']),
    donut: Object.freeze(['cache', 'cache_type', 'container', 'country', 'state', 'owner']),
    line: Object.freeze(['cumulative']),
    counter: Object.freeze(['summary']),
});
export const OWNED_METRICS_BY_KIND = Object.freeze({
    grid: Object.freeze(['dt', 'finds_ym', 'calendar', 'activity']),
    // « status » : état des caches posées au jour affiché (actives,
    // désactivées, archivées), lu hors accumulateur — pas un comptage
    // d'événements (stats_panels › ownedStatusAcc).
    bar: Object.freeze(['cache_type', 'container', 'difficulty', 'terrain', 'year', 'month', 'weekday', 'country', 'state', 'status']),
    donut: Object.freeze(['cache_type', 'container', 'country', 'state', 'status']),
    line: Object.freeze(['cumulative']),
    counter: Object.freeze(['summary']),
});

// Univers comptés par un panneau catégoriel Évolution (« Compter ») :
// 'active' = caches présentes à la date affichée (ensemble vivant),
// 'placed'/'archived' = cumuls monotone des événements.
export const STATS_COUNTED = Object.freeze(['active', 'placed', 'archived']);
export const STATS_KINDS = Object.freeze(Object.keys(STATS_METRICS_BY_KIND));

export const STATS_ANCHORS = Object.freeze([
    'top-left', 'top-center', 'top-right',
    'middle-left', 'middle-center', 'middle-right',
    'bottom-left', 'bottom-center', 'bottom-right',
]);

// « anchor » : coin + marges, empilé avec les panneaux du même coin ; « free » :
// glissé à la souris, position normalisée (x, y) dans l'espace libre du cadre.
export const STATS_POSITION_MODES = Object.freeze(['anchor', 'free']);

export const STATS_HIGHLIGHTS = Object.freeze(['new', 'every', 'none']);
export const STATS_CELL_MODES = Object.freeze(['count', 'filled', 'heat']);
// « race » : course de barres, l'ordre suit l'état courant.
export const STATS_SORTS = Object.freeze(['natural', 'count', 'label', 'race']);
export const STATS_ORIENTATIONS = Object.freeze(['horizontal', 'vertical']);
// « multi » : une couleur distincte par catégorie.
export const STATS_PALETTES = Object.freeze(['gc', 'accent', 'heat', 'multi']);
export const STATS_COUNTER_ITEMS = Object.freeze(['total', 'days', 'best_day', 'streak', 'types', 'countries', 'states', 'attributes', 'owners', 'oldest', 'same_day', 'north', 'south', 'east', 'west']);
// Tuiles du mode Évolution : compteurs de la chronologie (actives, cumuls
// placées/archivées, pic d'actives) et catégories distinctes de l'ensemble
// actif (types, pays, régions — mêmes clés qu'en mode principal).
export const EVOLUTION_COUNTER_ITEMS = Object.freeze(['actives', 'placees', 'archivees', 'peak', 'types', 'countries', 'states', 'counties', 'owners', 'oldest', 'best_day', 'age_moyen']);
// Tuiles de Mes poses : trouvailles reçues (total, jours, record, série),
// trouveurs distincts et fidèles, favoris reçus et leur part, caches
// trouvées au moins une fois, trouvées le jour de leur publication,
// catégories, points extrêmes, puis les tuiles « poseur » lues dans la
// chronologie de la page par stats_panels (pas dans l'accumulateur) :
// délai avant la première trouvaille, cache la plus délaissée, moyenne de
// trouvailles par cache, caches jamais trouvées, délai signalement →
// maintenance, caches en attente de maintenance, caches sauvées et cache
// la plus favorisée.
export const POSES_COUNTER_ITEMS = Object.freeze(['total', 'finders', 'loyal', 'favorites', 'fav_ratio', 'caches', 'days', 'best_day', 'streak', 'same_day', 'types', 'countries', 'states', 'north', 'south', 'east', 'west', 'ftf_delay', 'neglected', 'finds_per_cache', 'unfound', 'maint_delay', 'maint_open', 'rescued', 'top_fav']);
// Tuiles des sources DNF et caches posées (page principale). Les tuiles
// d'état (DNF en cours / résolus, taux d'échec, actives, désactivées,
// archivées, maintenances) sont lues dans les données de la source au jour
// affiché par stats_panels, pas dans l'accumulateur.
export const DNF_COUNTER_ITEMS = Object.freeze(['total', 'caches', 'dnf_open', 'dnf_resolved', 'dnf_ratio',
    'dnf_resolve_delay', 'dnf_visits', 'days', 'best_day', 'streak', 'types', 'countries', 'states']);
export const OWNED_COUNTER_ITEMS = Object.freeze(['total', 'owned_active', 'owned_disabled', 'owned_archived', 'maintenances', 'days', 'best_day', 'types', 'countries', 'states']);
// Tuiles des sources « DNF reçus » et « favoris reçus » (Mes poses) :
// accumulateur seul, pas de tuiles « poseur » ni d'état.
export const POSES_ALT_COUNTER_ITEMS = Object.freeze(['total', 'finders', 'caches', 'days', 'best_day', 'streak', 'types', 'countries', 'states', 'north', 'south', 'east', 'west']);
// Tuiles de la page Parcours : celles des trouvailles qui ont un sens sur
// quelques jours (pas de série de jours), les favoris DONNÉS (`favorites`,
// `fav_ratio` : même clé que les favoris reçus de Mes poses, autre libellé),
// les Adventure Labs, puis les tuiles lues dans la chronologie à la
// position jouée (parcours_stats.mjs › parcoursCounterStats) : distance,
// caches par heure de terrain, photos, DNF et taux de réussite ; et celles
// du profil d'altitude (parcours_elevation.mjs) : dénivelés positif et
// négatif, point culminant, altitude de la tête.
export const PARCOURS_COUNTER_ITEMS = Object.freeze(['total', 'km', 'pace', 'favorites', 'fav_ratio', 'labs', 'photos',
    'dnf_count', 'success_ratio', 'ascent', 'descent', 'max_alt', 'altitude', 'days', 'best_day', 'types', 'countries', 'states', 'attributes', 'owners',
    'oldest', 'same_day', 'north', 'south', 'east', 'west']);
// Source « DNF » du Parcours : sans les tuiles d'état de la page principale
// (en cours, résolus : ce qui se passe après le voyage) ; le taux d'échec
// est lu dans la chronologie.
export const PARCOURS_DNF_COUNTER_ITEMS = Object.freeze(['total', 'caches', 'dnf_ratio', 'days', 'best_day', 'types', 'countries', 'states']);
// Tuiles Parcours lues dans la chronologie (hors accumulateur).
export const PARCOURS_DAY_TILES = Object.freeze(['km', 'pace', 'photos', 'dnf_count', 'success_ratio']);
// Tuiles Parcours du profil d'altitude (hors accumulateur, en mètres).
export const PARCOURS_ELEVATION_TILES = Object.freeze(['ascent', 'descent', 'max_alt', 'altitude']);
// Tuiles lues au jour affiché (hors accumulateur) : leur panneau se
// redessine aussi les jours sans événement compté.
export const STATS_DAY_TILES = Object.freeze(['ftf_delay', 'neglected', 'finds_per_cache', 'unfound',
    'maint_delay', 'maint_open', 'rescued', 'top_fav',
    'dnf_open', 'dnf_resolved', 'dnf_ratio', 'dnf_resolve_delay', 'dnf_visits',
    'owned_active', 'owned_disabled', 'owned_archived', 'maintenances', ...PARCOURS_DAY_TILES,
    ...PARCOURS_ELEVATION_TILES]);
const ALL_COUNTER_ITEMS = [...new Set([...STATS_COUNTER_ITEMS, ...EVOLUTION_COUNTER_ITEMS, ...POSES_COUNTER_ITEMS,
    ...DNF_COUNTER_ITEMS, ...OWNED_COUNTER_ITEMS, ...POSES_ALT_COUNTER_ITEMS,
    ...PARCOURS_COUNTER_ITEMS, ...PARCOURS_DNF_COUNTER_ITEMS])];

// Registre de métriques et tuiles de la page (`mode` : nom de mode ou ancien
// booléen « page Évolution »).
export function statsMetricsRegistry(mode) {
    const m = modeOf(mode);
    return m === 'evolution' ? EVOLUTION_METRICS_BY_KIND : m === 'poses' ? POSES_METRICS_BY_KIND
        : m === 'parcours' ? PARCOURS_METRICS_BY_KIND : STATS_METRICS_BY_KIND;
}
// Tuiles de la page : `source` ne joue que sur les pages qui en comptent
// plusieurs (principale : trouvailles/DNF/posées ; Mes poses : trouvailles
// reçues/DNF reçus/favoris reçus — accumulateur seul pour les deux autres).
export function statsCounterItemsFor(mode, source = 'finds') {
    const m = modeOf(mode);
    if (m === 'evolution') return EVOLUTION_COUNTER_ITEMS;
    if (m === 'poses') return source === 'finds' ? POSES_COUNTER_ITEMS : POSES_ALT_COUNTER_ITEMS;
    if (m === 'parcours') return source === 'dnf' ? PARCOURS_DNF_COUNTER_ITEMS : PARCOURS_COUNTER_ITEMS;
    return statsSourceCounterItems(source);
}

// Source comptée par un panneau : 'finds' sans réglage, ou quand la valeur
// n'existe pas sur la page ('owned' sur Mes poses, 'favorites' ailleurs).
export function statsPanelSource(panel, mode = 'main') {
    const source = panel?.options?.source;
    const m = modeOf(mode);
    const allowed = m === 'poses' ? POSES_STATS_SOURCES : m === 'parcours' ? PARCOURS_STATS_SOURCES : STATS_SOURCES;
    return allowed.includes(source) ? source : 'finds';
}
// Adventure Labs comptés par le panneau (case « Compter les Adventure
// Labs », `options.labs`, cochée par défaut) : seules les trouvailles de la
// page principale et du Parcours en contiennent — partout ailleurs, true.
export function statsPanelCountsLabs(panel, mode = 'main') {
    const m = modeOf(mode);
    if (m !== 'main' && m !== 'parcours') return true;
    if (statsPanelSource(panel, m) !== 'finds') return true;
    return panel?.options?.labs !== false;
}
// Panneau qui peut proposer la case : trouvailles de la page principale ou
// du Parcours.
export function statsPanelOffersLabs(panel, mode = 'main') {
    const m = modeOf(mode);
    return (m === 'main' || m === 'parcours') && statsPanelSource(panel, m) === 'finds';
}
export function statsSourceRegistry(source) {
    return source === 'dnf' ? DNF_METRICS_BY_KIND : source === 'owned' ? OWNED_METRICS_BY_KIND : STATS_METRICS_BY_KIND;
}
export function statsSourceCounterItems(source) {
    return source === 'dnf' ? DNF_COUNTER_ITEMS : source === 'owned' ? OWNED_COUNTER_ITEMS : STATS_COUNTER_ITEMS;
}
// Registre d'un panneau sur une page : la source joue sur la page
// principale et le Parcours (registre par source). Sur Mes poses, les trois
// sources partagent POSES_METRICS_BY_KIND — les événements portent les mêmes
// propriétés (attributs de la cache, date_find = date du log, trouveur) ;
// seule la valeur de la source est validée par page (statsPanelSource).
export function statsPanelRegistry(panel, mode) {
    const m = modeOf(mode);
    const source = statsPanelSource(panel, m);
    if (m === 'parcours') return source === 'dnf' ? PARCOURS_DNF_METRICS_BY_KIND : PARCOURS_METRICS_BY_KIND;
    return m === 'main' ? statsSourceRegistry(source) : statsMetricsRegistry(m);
}

// Pages qui comptent plusieurs sources (une par panneau, `options.source`).
export function statsPageHasSources(mode) {
    const m = modeOf(mode);
    return m === 'main' || m === 'poses' || m === 'parcours';
}

export const STATS_OFFSET_RANGE = Object.freeze([0, 2000]);
export const STATS_WIDTH_RANGE = Object.freeze([120, 1200]);
// Hauteur optionnelle d'un panneau (px CSS) : null = hauteur automatique,
// déduite de la largeur et du contenu (measureStatsPanel).
export const STATS_HEIGHT_RANGE = Object.freeze([60, 1200]);
export const STATS_MAX_ITEMS_RANGE = Object.freeze([3, 30]);
export const STATS_OPACITY_RANGE = Object.freeze([0, 100]);
export const STATS_FONT_SIZE_RANGE = Object.freeze([8, 32]);
export const STATS_RADIUS_RANGE = Object.freeze([0, 40]);
export const STATS_HOLE_RANGE = Object.freeze([0, 85]);
export const STATS_COLUMNS_RANGE = Object.freeze([1, 3]);
export const STATS_TITLE_MAX = 80;
// Configurations nommées : instantanés de la liste de panneaux.
export const STATS_MAX_CONFIGS = 12;
export const STATS_CONFIG_NAME_MAX = 40;
// Mode de la page où la configuration a été enregistrée (mêmes valeurs que
// le `mode` du JSON exporté par exportPanels) ; 'finds' par défaut — les
// configurations antérieures viennent de la page principale.
export const STATS_CONFIG_MODES = Object.freeze(['finds', 'evolution', 'poses']);
// Mode de configuration d'une page (app_mode → STATS_CONFIG_MODES). Un
// parcours est une sélection de trouvailles : ses configurations sont celles
// du mode principal.
export function statsConfigModeFor(mode) {
    const m = modeOf(mode);
    return m === 'main' || m === 'parcours' ? 'finds' : m;
}

export const STATS_DEFAULTS = Object.freeze({
    enabled: true, panels: Object.freeze([]),
    evolution_panels: Object.freeze([]), poses_panels: Object.freeze([]),
    parcours_panels: Object.freeze([]), configs: Object.freeze([]),
});

// Champs de style qu'un préréglage fixe (boutons « Apparence » du formulaire,
// stats_ui.js) : couleurs, opacité du fond et arrondi. Taille et famille du
// texte restent un choix de lisibilité ; la palette, liée à la métrique
// (« couleurs des types »), n'entre pas non plus dans un habillage.
export const STATS_PRESET_STYLE_KEYS = Object.freeze([
    'background', 'background_opacity', 'text_color', 'accent_color', 'radius',
]);

// Préréglages d'apparence : chacun fixe complètement les champs ci-dessus, le
// résultat ne dépend donc pas des réglages précédents. « sombre » reprend le
// style par défaut des panneaux (createStatsPanel).
export const STATS_STYLE_PRESETS = Object.freeze({
    sombre: Object.freeze({ background: '#0b1a2b', background_opacity: 85, text_color: '#ffffff', accent_color: '#29d34e', radius: 10 }),
    clair: Object.freeze({ background: '#f8f9fa', background_opacity: 92, text_color: '#1a2b3c', accent_color: '#1e9e44', radius: 10 }),
    verre: Object.freeze({ background: '#0b1a2b', background_opacity: 40, text_color: '#ffffff', accent_color: '#29d34e', radius: 14 }),
    sans_fond: Object.freeze({ background: '#0b1a2b', background_opacity: 0, text_color: '#ffffff', accent_color: '#29d34e', radius: 0 }),
});

// Le style partiel d'un préréglage (seuls les champs STATS_PRESET_STYLE_KEYS),
// ou null si le nom est inconnu.
export function statsStylePreset(name) {
    const preset = Object.hasOwn(STATS_STYLE_PRESETS, name) ? STATS_STYLE_PRESETS[name] : null;
    return preset ? { ...preset } : null;
}

// Préréglage dont le panneau porte exactement le style (bouton enfoncé), ou
// null dès qu'un champ s'en écarte. Couleurs comparées sans la casse :
// « #FFFFFF » vaut « #ffffff ».
export function matchingStatsStylePreset(style) {
    if (!style) return null;
    const same = (a, b) => (typeof a === 'string' && typeof b === 'string'
        ? a.toLowerCase() === b.toLowerCase() : a === b);
    for (const [name, preset] of Object.entries(STATS_STYLE_PRESETS)) {
        if (STATS_PRESET_STYLE_KEYS.every((key) => same(style[key], preset[key]))) return name;
    }
    return null;
}

const ID_RE = /^[0-9a-f]{6,32}$/;
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
// Même règle que _NUMERIC_RE côté serveur : « 12 », « -3 », « 12.5 », rien d'autre.
const NUMERIC_RE = /^[ \t]*-?[0-9]+(?:\.[0-9]+)?[ \t]*$/;

// Nombre fini lu d'un nombre JSON ou d'une chaîne numérique simple, sinon null.
function numberOf(value) {
    let number = null;
    if (typeof value === 'number') number = value;
    else if (typeof value === 'string' && NUMERIC_RE.test(value)) number = Number(value);
    return number !== null && Number.isFinite(number) ? number : null;
}

function intIn(value, fallback, [min, max]) {
    const number = numberOf(value);
    if (number === null) return fallback;
    // Math.round = arrondi au demi supérieur, que le serveur reproduit
    // (floor(x + 0.5)) plutôt que l'arrondi au pair de round().
    return Math.max(min, Math.min(max, Math.round(number)));
}

// Fraction [0, 1] arrondie à 1e-4 — même opération que _unit côté serveur.
function unit(value, fallback) {
    const number = numberOf(value);
    if (number === null) return fallback;
    return Math.floor(Math.max(0, Math.min(1, number)) * 10000 + 0.5) / 10000;
}

// Liste de choix connus, sans doublon ; vide ou invalide → défaut.
function choices(value, allowed, fallback) {
    if (!Array.isArray(value)) return [...fallback];
    const out = [];
    for (const item of value) {
        if (typeof item === 'string' && allowed.includes(item) && !out.includes(item)) out.push(item);
    }
    return out.length ? out : [...fallback];
}

const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const choice = (value, choices, fallback) => (
    typeof value === 'string' && choices.includes(value) ? value : fallback
);

function color(value, fallback) {
    if (typeof value !== 'string' || !HEX_RE.test(value)) return fallback;
    // Forme longue : le sélecteur couleur HTML n'accepte pas « #abc ».
    return value.length === 4
        ? `#${value.slice(1).split('').map((c) => c + c).join('')}`
        : value;
}

function title(value) {
    if (typeof value !== 'string') return '';
    // Aplati puis blancs de bord enlevés, comme configName : un titre
    // réduit à des espaces est vide et retombe sur le titre par défaut.
    const flat = value.replace(/\r\n/g, ' ').replace(/\r/g, ' ').replace(/\n/g, ' ').trim();
    // Tronqué en points de code, comme le slicing Python (un emoji = 1).
    return Array.from(flat).slice(0, STATS_TITLE_MAX).join('');
}

// Nom d'une configuration : aplati comme un titre, blancs de bord enlevés —
// un nom vide écarte la configuration.
function configName(value) {
    if (typeof value !== 'string') return '';
    const flat = value.replace(/\r\n/g, ' ').replace(/\r/g, ' ').replace(/\n/g, ' ').trim();
    return Array.from(flat).slice(0, STATS_CONFIG_NAME_MAX).join('');
}

export const CATEGORICAL_METRICS = Object.freeze(['cache_type', 'container', 'country', 'state', 'county', 'status', 'attribute', 'owner', 'cache', 'finder']);
const DEFAULT_WIDTH = { grid: 280, bar: 280, donut: 300, line: 320, counter: 280 };
// Année d'activité : 53 semaines en colonnes, illisible à 280 px.
const ACTIVITY_WIDTH = 520;

// Valeurs par défaut d'un panneau, fonction de son type et de sa métrique :
// les grandeurs ordonnées (tailles, D/T, années) gardent leur ordre naturel,
// les catégories sans ordre propre (types, pays, régions) sont triées par
// nombre de trouvailles.
export function statsPanelDefaults(kind, metric) {
    let options;
    let palette;
    if (kind === 'grid') {
        options = {
            show_percent: false,
            highlight: 'new',
            // Année d'activité : intensité selon le nombre du jour (façon
            // contributions GitHub). Même traitement pour la grille des
            // trouvailles mois × année : un défi à cases (D/T, Jasmer,
            // calendrier) reste « remplie ou vide », un comptage dense
            // préfère l'intensité.
            cell_mode: metric === 'dt' ? 'count' : metric === 'activity' || metric === 'finds_ym' ? 'heat' : 'filled',
            show_coverage: true,
            show_loops: false,
        };
        palette = 'heat';
    } else if (kind === 'bar') {
        options = {
            show_values: true,
            show_percent: false,
            highlight: 'new',
            sort: ['cache_type', 'country', 'state', 'county', 'status', 'attribute', 'owner', 'cache', 'finder'].includes(metric) ? 'count' : 'natural',
            // Âge et durée de vie : grandeurs ordonnées, mais libellés
            // longs (« 6 à 12 mois », « 5 à 10 ans »).
            // Modes de déplacement (Parcours) : quatre libellés en mots.
            orientation: CATEGORICAL_METRICS.includes(metric) || metric === 'age' || metric === 'lifetime'
                || metric === 'travel_mode' ? 'horizontal' : 'vertical',
            max_items: 8,
            hide_empty: false,
        };
        palette = metric === 'cache_type' ? 'gc' : 'accent';
    } else if (kind === 'donut') {
        options = {
            show_values: true,
            show_percent: true,
            highlight: 'new',
            max_items: 6,
            hole: 55,
            show_legend: true,
        };
        palette = metric === 'cache_type' ? 'gc' : 'multi';
    } else if (kind === 'line') {
        options = { show_values: true, highlight: 'every', show_area: true, show_milestones: true };
        palette = 'accent';
    } else {
        options = { highlight: 'every', items: ['total', 'days', 'best_day', 'streak', 'types'], columns: 2 };
        palette = 'accent';
    }
    return {
        enabled: true,
        show_title: true,
        title: '',
        position: {
            mode: 'anchor', anchor: 'top-left', dx: 16, dy: 16,
            width: metric === 'activity' ? ACTIVITY_WIDTH : (DEFAULT_WIDTH[kind] || 280),
            height: null, x: 0, y: 0,
        },
        options,
        style: {
            background: '#0b1a2b',
            background_opacity: 85,
            text_color: '#ffffff',
            accent_color: '#29d34e',
            palette,
            font_size: 12,
            radius: 10,
            inherit_font: true,
        },
    };
}

const OPTION_COERCERS = {
    show_values: bool,
    show_percent: bool,
    highlight: (v, d) => choice(v, STATS_HIGHLIGHTS, d),
    cell_mode: (v, d) => choice(v, STATS_CELL_MODES, d),
    show_coverage: bool,
    show_loops: bool,
    sort: (v, d) => choice(v, STATS_SORTS, d),
    orientation: (v, d) => choice(v, STATS_ORIENTATIONS, d),
    max_items: (v, d) => intIn(v, d, STATS_MAX_ITEMS_RANGE),
    hide_empty: bool,
    hole: (v, d) => intIn(v, d, STATS_HOLE_RANGE),
    show_legend: bool,
    show_area: bool,
    show_milestones: bool,
    items: (v, d) => choices(v, ALL_COUNTER_ITEMS, d),
    counted: (v, d) => choice(v, STATS_COUNTED, d),
    columns: (v, d) => intIn(v, d, STATS_COLUMNS_RANGE),
    source: (v, d) => choice(v, ALL_STATS_SOURCES, d),
    labs: bool,
};

const POSITION_COERCERS = {
    mode: (v, d) => choice(v, STATS_POSITION_MODES, d),
    anchor: (v, d) => choice(v, STATS_ANCHORS, d),
    dx: (v, d) => intIn(v, d, STATS_OFFSET_RANGE),
    dy: (v, d) => intIn(v, d, STATS_OFFSET_RANGE),
    width: (v, d) => intIn(v, d, STATS_WIDTH_RANGE),
    // Hauteur imposée, nullable : null (ou non numérique) = automatique ;
    // un nombre est borné comme la largeur (0 → 60, pas annulé).
    height: (v) => (v == null ? null : intIn(v, null, STATS_HEIGHT_RANGE)),
    x: unit,
    y: unit,
};

const STYLE_COERCERS = {
    background: color,
    background_opacity: (v, d) => intIn(v, d, STATS_OPACITY_RANGE),
    text_color: color,
    accent_color: color,
    palette: (v, d) => choice(v, STATS_PALETTES, d),
    font_size: (v, d) => intIn(v, d, STATS_FONT_SIZE_RANGE),
    radius: (v, d) => intIn(v, d, STATS_RADIUS_RANGE),
    inherit_font: bool,
};

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

function coerceBlock(raw, defaults, coercers) {
    const source = isObject(raw) ? raw : {};
    const out = {};
    for (const [key, fallback] of Object.entries(defaults)) {
        out[key] = coercers[key](source[key], fallback);
    }
    return out;
}

// Coercitions élémentaires et marges de coin communes, réutilisées par
// images_model.mjs : mêmes règles que les panneaux, avec les mêmes miroirs
// côté serveur (stats_settings.py, importé par image_settings.py).
export const statsCoercers = Object.freeze({
    intIn, unit, bool, choice, color, title, coerceBlock, configName,
    isId: (value) => typeof value === 'string' && ID_RE.test(value),
});

// Liste de panneaux propre à chaque page : `stats.panels` pour le mode
// principal (trouvailles), `stats.evolution_panels` pour /evolution,
// `stats.poses_panels` pour /poses, `stats.parcours_panels` pour /parcours.
// `mode` = nom de mode (app_mode.mjs) ou l'ancien booléen « page Évolution ? ».
const STATS_PANELS_KEYS = Object.freeze({
    main: 'panels', evolution: 'evolution_panels', poses: 'poses_panels', parcours: 'parcours_panels',
});
export function statsPanelsKey(mode) {
    return STATS_PANELS_KEYS[modeOf(mode)];
}

// La normalisation accepte l'union des registres (principal, Évolution, Mes
// poses) : un panneau à métrique étrangère peut figurer dans une liste, c'est
// le rendu qui le masque (stats_panels › visiblePanels — badge dans la liste).
export function metricValidForKind(kind, metric) {
    return (STATS_METRICS_BY_KIND[kind] || []).includes(metric)
        || (EVOLUTION_METRICS_BY_KIND[kind] || []).includes(metric)
        || (POSES_METRICS_BY_KIND[kind] || []).includes(metric)
        || (PARCOURS_METRICS_BY_KIND[kind] || []).includes(metric)
        || (PARCOURS_DNF_METRICS_BY_KIND[kind] || []).includes(metric);
}

// Panneau normalisé, ou null s'il n'est pas représentable (type ou métrique
// inconnus, combinaison invalide). L'unicité de l'identifiant est vérifiée
// par normalizeStatsSettings.
export function normalizeStatsPanel(raw) {
    if (!isObject(raw)) return null;
    const { kind, metric } = raw;
    if (typeof kind !== 'string' || !Object.hasOwn(STATS_METRICS_BY_KIND, kind)) return null;
    if (!metricValidForKind(kind, metric)) return null;
    const defaults = statsPanelDefaults(kind, metric);
    const options = coerceBlock(raw.options, defaults.options, OPTION_COERCERS);
    // « Compter » (univers actives/placées/archivées) : option des barres et
    // anneaux en mode Évolution, conservée seulement si fournie — les
    // panneaux du mode principal ne la portent pas (absent = 'active').
    if ((kind === 'bar' || kind === 'donut') && isObject(raw.options) && Object.hasOwn(raw.options, 'counted')) {
        options.counted = OPTION_COERCERS.counted(raw.options.counted, 'active');
    }
    // Source comptée (page principale) : même règle, conservée seulement si
    // fournie et différente des trouvailles — la clé absente vaut 'finds'.
    if (isObject(raw.options) && Object.hasOwn(raw.options, 'source')) {
        const source = OPTION_COERCERS.source(raw.options.source, 'finds');
        if (source !== 'finds') options.source = source;
    }
    // « Compter les Adventure Labs » : même règle, conservée seulement si
    // décochée — la clé absente vaut true.
    if (isObject(raw.options) && Object.hasOwn(raw.options, 'labs')
        && OPTION_COERCERS.labs(raw.options.labs, true) === false) {
        options.labs = false;
    }
    return {
        id: typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : '',
        kind,
        metric,
        enabled: bool(raw.enabled, defaults.enabled),
        show_title: bool(raw.show_title, defaults.show_title),
        title: title(raw.title),
        position: coerceBlock(raw.position, defaults.position, POSITION_COERCERS),
        options,
        style: coerceBlock(raw.style, defaults.style, STYLE_COERCERS),
    };
}

export function newStatsPanelId(random = Math.random) {
    let id = '';
    for (let i = 0; i < 12; i++) id += Math.floor(random() * 16).toString(16);
    return id;
}

// Liste de panneaux normalisée : invalides écartés, identifiants manquants
// ou en double régénérés, tronquée à STATS_MAX_PANELS.
function normalizePanelList(source, newId) {
    const panels = [];
    const seen = new Set();
    for (const item of Array.isArray(source) ? source : []) {
        const panel = normalizeStatsPanel(item);
        if (!panel) continue;
        while (!panel.id || seen.has(panel.id)) panel.id = newId();
        seen.add(panel.id);
        panels.push(panel);
        if (panels.length >= STATS_MAX_PANELS) break;
    }
    return shareCornerMargins(panels);
}

// Marges de coin : les panneaux ancrés à un même coin forment une pile qui
// partage ses marges (dx, dy) — celles du premier de la liste, désactivé ou
// non. Les panneaux d'une pile sont ensuite séparés d'un écart fixe
// (STACK_GAP) : réordonner une pile ne la déplace plus. Les panneaux libres
// gardent les leurs, reprises s'ils reviennent à un coin vide.
export function shareCornerMargins(panels) {
    const margins = new Map();
    for (const { position } of panels) {
        if (position.mode !== 'anchor') continue;
        const first = margins.get(position.anchor);
        if (first) {
            position.dx = first.dx;
            position.dy = first.dy;
        } else {
            margins.set(position.anchor, { dx: position.dx, dy: position.dy });
        }
    }
    return panels;
}

// Configuration nommée : { name, mode, panels }. Un nom vide après
// aplatissement écarte l'entrée ; les panneaux suivent les mêmes règles que
// la liste courante (identifiants uniques dans la configuration). `mode`
// retient la page d'enregistrement : une configuration de l'autre mode est
// marquée dans le menu et non applicable (stats_ui › renderConfigMenu).
export function normalizeStatsConfig(raw, newId = newStatsPanelId) {
    if (!isObject(raw)) return null;
    const name = configName(raw.name);
    if (!name) return null;
    return {
        name,
        mode: choice(raw.mode, STATS_CONFIG_MODES, 'finds'),
        panels: normalizePanelList(raw.panels, newId),
    };
}

// Bloc `stats` normalisé. Patch de premier niveau, comme le serveur : une
// clé absente garde la valeur de `current`.
export function normalizeStatsSettings(raw, current = STATS_DEFAULTS, newId = newStatsPanelId) {
    const base = isObject(current) ? current : STATS_DEFAULTS;
    if (!isObject(raw)) {
        return {
            enabled: bool(base.enabled, true),
            panels: Array.isArray(base.panels) ? [...base.panels] : [],
            evolution_panels: Array.isArray(base.evolution_panels) ? [...base.evolution_panels] : [],
            poses_panels: Array.isArray(base.poses_panels) ? [...base.poses_panels] : [],
            parcours_panels: Array.isArray(base.parcours_panels) ? [...base.parcours_panels] : [],
            configs: Array.isArray(base.configs) ? [...base.configs] : [],
        };
    }
    const enabled = bool(raw.enabled, bool(base.enabled, true));
    const panels = normalizePanelList(Object.hasOwn(raw, 'panels') ? raw.panels : base.panels, newId);
    const evolutionPanels = normalizePanelList(
        Object.hasOwn(raw, 'evolution_panels') ? raw.evolution_panels : base.evolution_panels, newId);
    const posesPanels = normalizePanelList(
        Object.hasOwn(raw, 'poses_panels') ? raw.poses_panels : base.poses_panels, newId);
    const parcoursPanels = normalizePanelList(
        Object.hasOwn(raw, 'parcours_panels') ? raw.parcours_panels : base.parcours_panels, newId);
    // Premier nom gagnant : un doublon serait impossible à distinguer.
    const configSource = Object.hasOwn(raw, 'configs') ? raw.configs : base.configs;
    const configs = [];
    const names = new Set();
    for (const item of Array.isArray(configSource) ? configSource : []) {
        const config = normalizeStatsConfig(item, newId);
        if (!config || names.has(config.name)) continue;
        names.add(config.name);
        configs.push(config);
        if (configs.length >= STATS_MAX_CONFIGS) break;
    }
    return {
        enabled, panels, evolution_panels: evolutionPanels, poses_panels: posesPanels,
        parcours_panels: parcoursPanels, configs,
    };
}

// Nouveau panneau prêt à l'emploi (bouton « Ajouter », modèles) : défauts de
// la métrique, surchargés par `overrides` (position, options…).
export function createStatsPanel(kind, metric, overrides = {}, newId = newStatsPanelId) {
    const defaults = statsPanelDefaults(kind, metric);
    return normalizeStatsPanel({
        ...defaults,
        ...overrides,
        id: newId(),
        kind,
        metric,
        position: { ...defaults.position, ...(overrides.position || {}) },
        options: { ...defaults.options, ...(overrides.options || {}) },
        style: { ...defaults.style, ...(overrides.style || {}) },
    });
}

// Points extrêmes (tuiles nord/sud/est/ouest) : pas une métrique à clés,
// l'accumulateur retient la trouvaille la plus au nord, au sud… (`extremes`).
export const EXTREMES_METRIC = 'extremes';

// Compteurs → métriques de l'accumulateur dont ils dépendent. « total »
// s'appuie sur une pseudo-métrique constante (KEY_OF) : sans elle, un
// panneau réduit à la tuile « Trouvailles » n'aurait aucune métrique à
// compter et accumulateStatsForDates ne tournerait jamais pour lui
// (court-circuit sur metrics.size === 0).
const COUNTER_DEPENDENCIES = {
    total: 'total',
    days: 'day',
    best_day: 'day',
    streak: 'day',
    types: 'cache_type',
    countries: 'country',
    states: 'state',
    counties: 'county',
    attributes: 'attribute',
    owners: 'owner',
    finders: 'finder',
    favorites: 'favorite',
    fav_ratio: 'favorite',
    loyal: 'finder',
    caches: 'cache',
    oldest: 'published',
    same_day: 'age',
    north: EXTREMES_METRIC,
    south: EXTREMES_METRIC,
    east: EXTREMES_METRIC,
    west: EXTREMES_METRIC,
    // Tuiles « poseur » lues dans la chronologie : la pseudo-métrique
    // constante garantit que l'accumulation tourne même pour un panneau
    // limité à ces tuiles (elles ne comptent rien par elles-mêmes).
    ftf_delay: 'total',
    neglected: 'total',
    finds_per_cache: 'total',
    unfound: 'total',
    maint_delay: 'total',
    maint_open: 'total',
    rescued: 'total',
    top_fav: 'total',
    // Tuiles d'état des DNF et des caches posées : même principe.
    dnf_open: 'total',
    dnf_resolved: 'total',
    dnf_ratio: 'total',
    dnf_resolve_delay: 'total',
    dnf_visits: 'total',
    owned_active: 'total',
    owned_disabled: 'total',
    owned_archived: 'total',
    maintenances: 'total',
    // Page Parcours : Labs comptés dans l'accumulateur ; distance, rythme,
    // photos, DNF et taux de réussite lus dans la chronologie.
    labs: 'lab',
    km: 'total',
    pace: 'total',
    photos: 'total',
    dnf_count: 'total',
    success_ratio: 'total',
    ascent: 'total',
    descent: 'total',
    max_alt: 'total',
    altitude: 'total',
};

// Métrique de l'accumulateur qui porte les comptes d'une métrique de
// panneau : l'année d'activité compte des jours de trouvaille (`day`, clés =
// numéros de jour) — comptes, surbrillance et exclus se lisent là.
export function countMetricOf(metric) {
    return metric === 'activity' ? 'day' : metric;
}

// Métrique comptée par la courbe cumulée : le jour de trouvaille, ou sur la
// page Parcours le jour du MOTEUR (`trip_q`, un quantum de la vidéo) — la
// courbe y avance au rythme de la lecture, étape après étape, même sur un
// parcours d'une seule journée.
export function lineMetricOf(mode) {
    return modeOf(mode) === 'parcours' ? 'trip_q' : 'day';
}

// Métriques de l'accumulateur nécessaires à un panneau. La courbe et les
// compteurs se calculent à partir des comptes par jour, types, pays…
// En mode Évolution, la courbe, le statut et les compteurs de la chronologie
// lisent la timeline, pas l'accumulateur : seules les catégories comptent.
export function accumulatorMetricsFor(panel, { evolution = false, parcours = false } = {}) {
    if (evolution) {
        if (panel.kind === 'line' || panel.metric === 'status') return [];
        if (panel.kind === 'counter') {
            return [...new Set((panel.options?.items || []).map((item) => COUNTER_DEPENDENCIES[item]).filter(Boolean))];
        }
        return [panel.metric];
    }
    // Profil d'altitude (Parcours) : lu dans la chronologie, rien à compter.
    if (panel.kind === 'line' && panel.metric === 'elevation') return [];
    if (panel.kind === 'line') return [parcours ? 'trip_q' : 'day'];
    // « status » (source caches posées) : lu au jour affiché dans
    // ownerStatsAtDay, pas dans l'accumulateur — rien à compter ; même
    // chose pour la distance par mode (Parcours, lue dans la chronologie).
    if (panel.metric === 'status' || panel.metric === 'travel_mode') return [];
    if (panel.kind === 'counter') {
        return [...new Set((panel.options?.items || []).map((item) => COUNTER_DEPENDENCIES[item]).filter(Boolean))];
    }
    return [countMetricOf(panel.metric)];
}

// Métriques à compter pour une liste de panneaux : seuls les panneaux actifs
// coûtent quelque chose. `mode` : page (nom de mode) ; à défaut, l'ancien
// drapeau `evolution`. Mes poses compte comme le mode principal (des
// trouvailles), avec son propre registre.
// `source` (pages principale et Mes poses) : seuls les panneaux de cette
// source ('finds' par défaut) — chaque source a son accumulateur.
export function metricsForPanels(settings, { evolution = false, mode = null, source = 'finds', labs = null } = {}) {
    const page = modeOf(mode ?? evolution);
    const isEvolution = page === 'evolution';
    const metrics = new Set();
    if (!settings?.enabled) return metrics;
    for (const panel of settings?.[statsPanelsKey(page)] || []) {
        if (!panel.enabled) continue;
        if (statsPageHasSources(page) && statsPanelSource(panel, page) !== source) continue;
        // `labs` (true/false) : seulement les panneaux qui comptent (ou non)
        // les Adventure Labs — un état de comptage par choix ; null = tous.
        if (labs !== null && statsPanelCountsLabs(panel, page) !== labs) continue;
        const registry = statsPanelRegistry(panel, page);
        if (!(registry[panel.kind] || []).includes(panel.metric)) continue;
        for (const metric of accumulatorMetricsFor(panel, { evolution: isEvolution, parcours: page === 'parcours' })) {
            metrics.add(metric);
        }
    }
    return metrics;
}

// ---------------------------------------------------------------------------
// Bucketisation : clé d'une cache pour une métrique, ou null (exclue).
// ---------------------------------------------------------------------------

// Difficulté/terrain : demi-points entre 1 et 5 → index 0 → 8. Tout le reste
// (hors bornes, pas un demi-point, non numérique — Labs, donnée corrompue) →
// -1, exclu et compté dans `excluded` plutôt que rabattu sur la case la plus
// proche : 7 n'est pas un D/T, et 1.2 ne doit pas s'afficher comme 1.
export function dtIndex(value) {
    if (typeof value === 'string' && value.trim() !== '') value = Number(value);
    if (typeof value !== 'number' || !Number.isFinite(value)) return -1;
    if (value < 1 || value > 5 || value !== Math.round(value * 2) / 2) return -1;
    return Math.round((value - 1) * 2);
}

// Jours par mois (février à part, selon l'année bissextile).
const MONTH_DAYS = [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const isLeapYear = (y) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);

// « YYYY-MM-DD » → { y, m, d } si la date existe vraiment (calendrier
// grégorien, pas de Date allouée par feature). « 2021-02-31 » est rejeté :
// sans ce contrôle Date.UTC le rabattrait sur le 3 mars et la cache serait
// comptée au mauvais jour.
export function parseYmd(value) {
    if (typeof value !== 'string' || value.length < 10) return null;
    const y = Number(value.slice(0, 4));
    const m = Number(value.slice(5, 7));
    const d = Number(value.slice(8, 10));
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (m < 1 || m > 12) return null;
    const maxDay = m === 2 ? (isLeapYear(y) ? 29 : 28) : MONTH_DAYS[m - 1];
    if (d < 1 || d > maxDay) return null;
    return { y, m, d };
}

// Première publication de géocache : mai 2000. Une date antérieure est une
// donnée corrompue — exclue de la grille Jasmer plutôt que d'en élargir l'axe.
export const JASMER_START = Object.freeze({ y: 2000, m: 5 });

export const UNKNOWN_KEY = 'unknown';
// Clé d'un Adventure Lab pour les mesures qu'il n'a pas (taille,
// difficulté, terrain, D/T, attributs) : une barre « Adventure Lab » au
// lieu de « Inconnu » / « Sans … ». Les grilles n'ont pas de case pour
// elle : le pied la compte à part (stats_panels › labsLine).
export const LAB_KEY = 'adventure_lab';
export const STATS_LAB_METRICS = Object.freeze(['container', 'difficulty', 'terrain', 'dt', 'attribute']);
const isLab = (p) => p?.source_kind === 'lab';

// Date de publication valide pour les statistiques : antérieure à mai 2000 =
// donnée corrompue (même règle que la grille Jasmer).
function publishedYmd(p) {
    const date = parseYmd(p.published_date);
    if (!date) return null;
    if (date.y < JASMER_START.y || (date.y === JASMER_START.y && date.m < JASMER_START.m)) return null;
    return date;
}

// Âge de la cache le jour de la trouvaille, en tranches 0 → 9 (libellés dans
// stats_panels › AGE_LABELS) : le jour même, ≤ 7 jours, < 1 mois, 1-6 mois,
// 6-12 mois, 1-2 ans, 2-5 ans, 5-10 ans, 10-15 ans, 15 ans et plus.
// Mois calendaires révolus (pas des tranches de 30 jours) : publiée le 15 mars,
// trouvée le 14 avril = moins d'un mois.
export const AGE_BUCKETS = 10;
const AGE_MONTH_LIMITS = [1, 6, 12, 24, 60, 120, 180];

export function ageBucket(published, found) {
    if (!published || !found) return null;
    const days = dayNumber(found) - dayNumber(published);
    // Trouvée avant d'être publiée : donnée incohérente, exclue.
    if (days < 0) return null;
    if (days === 0) return 0;
    if (days <= 7) return 1;
    const months = (found.y - published.y) * 12 + (found.m - published.m) - (found.d < published.d ? 1 : 0);
    const i = AGE_MONTH_LIMITS.findIndex((limit) => months < limit);
    return i < 0 ? AGE_BUCKETS - 1 : i + 2;
}

const DAY_MS = 86400000;

// Jour civil → numéro de jour (jours depuis le 01/01/1970) : entier, donc
// consécutif d'un jour au suivant, sans fuseau ni heure d'été.
export function dayNumber({ y, m, d }) {
    return Date.UTC(y, m - 1, d) / DAY_MS;
}

// Date locale (minuit, convention de pointsByDate) → numéro de jour.
export function dayNumberOfDate(date) {
    return dayNumber({ y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() });
}

export function ymdOfDay(day) {
    const date = new Date(day * DAY_MS);
    return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

// Jalons d'années de la courbe : les 1ᵉʳ janvier strictement entre `first`
// et `last` (numéros de jours) — les extrémités portent déjà leurs libellés.
export function yearTicks(first, last) {
    const ticks = [];
    for (let y = ymdOfDay(first).y; y <= ymdOfDay(last).y; y++) {
        const day = dayNumber({ y, m: 1, d: 1 });
        if (day > first && day < last) ticks.push({ day, label: String(y) });
    }
    return ticks;
}

function textKey(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    return text && text.toLowerCase() !== 'unknown' ? text : UNKNOWN_KEY;
}

const KEY_OF = {
    // Pseudo-métrique constante : chaque feature compte sous la clé 1, ce
    // qui fait traverser « total » par le pipeline de comptage comme les
    // autres métriques (acc.total est incrémenté sans condition dans add ;
    // la métrique évite le cas metrics.size === 0 où accumulateStatsForDates
    // ne tournerait jamais pour un panneau à tuile « total » seule).
    total(p) {
        return 1;
    },
    dt(p) {
        if (isLab(p)) return LAB_KEY;
        const d = dtIndex(p.difficulty);
        const t = dtIndex(p.terrain);
        return d < 0 || t < 0 ? null : d * 9 + t;
    },
    jasmer(p) {
        const date = publishedYmd(p);
        return date ? date.y * 100 + date.m : null;
    },
    // Mois de la trouvaille (année × 100 + mois), mêmes clés que Jasmer
    // mais sur date_find : la « grille Jasmer des trouvailles ».
    finds_ym(p) {
        const date = parseYmd(p.date_find);
        return date ? date.y * 100 + date.m : null;
    },
    // Jour de publication (numéro de jour) : tuile « plus ancienne cache
    // trouvée » (plus petite clé).
    published(p) {
        const date = publishedYmd(p);
        return date ? dayNumber(date) : null;
    },
    age(p) {
        return ageBucket(publishedYmd(p), parseYmd(p.date_find));
    },
    calendar(p) {
        const date = parseYmd(p.date_find);
        return date ? date.m * 100 + date.d : null;
    },
    cache_type(p) {
        return typeof p.cache_type === 'string' && p.cache_type.trim() ? p.cache_type : UNKNOWN_KEY;
    },
    container(p) {
        return isLab(p) ? LAB_KEY : textKey(p.container);
    },
    difficulty(p) {
        if (isLab(p)) return LAB_KEY;
        const i = dtIndex(p.difficulty);
        return i < 0 ? null : i;
    },
    terrain(p) {
        if (isLab(p)) return LAB_KEY;
        const i = dtIndex(p.terrain);
        return i < 0 ? null : i;
    },
    year(p) {
        const date = parseYmd(p.date_find);
        return date ? date.y : null;
    },
    month(p) {
        const date = parseYmd(p.date_find);
        return date ? date.m : null;
    },
    // Jour de la semaine ISO (lundi = 0) du jour de trouvaille, sans allouer
    // de Date par feature : le jour 0 (01/01/1970) était un jeudi.
    weekday(p) {
        const date = parseYmd(p.date_find);
        return date ? (((dayNumber(date) + 3) % 7) + 7) % 7 : null;
    },
    // Attributs Groundspeak ({name, inc}) : une cache porte plusieurs clés —
    // la valeur de retour est alors une LISTE (tableau de clés). inc 0 / « 0 »
    // / false est la forme négative de l'attribut (« pas de… ») : ignorée.
    attribute(p) {
        if (isLab(p)) return [LAB_KEY];
        const list = Array.isArray(p.attributes) ? p.attributes : [];
        const keys = [];
        for (const attr of list) {
            const name = typeof attr?.name === 'string' ? attr.name.trim() : '';
            if (!name || attr.inc === 0 || attr.inc === '0' || attr.inc === false) continue;
            keys.push(name);
        }
        return keys;
    },
    owner(p) {
        return textKey(p.owner);
    },
    // Années de pose et d'archivage (page Évolution) : entiers évalués une
    // fois à la création de la feature (evolution_data.js), null sans date —
    // jamais archivée, ou archivage sans date en mode « masquer ».
    pose_year(p) {
        return Number.isFinite(p.placed_year) ? p.placed_year : null;
    },
    archive_year(p) {
        return Number.isFinite(p.archived_year) ? p.archived_year : null;
    },
    // Mes poses : cache trouvée (« GCxxxx · nom ») et trouveur d'une
    // trouvaille reçue ; favori = 1 quand le log porte un point favori.
    cache(p) {
        const code = typeof p.gc_code === 'string' ? p.gc_code.trim() : '';
        const name = typeof p.name === 'string' ? p.name.trim() : '';
        if (!code && !name) return UNKNOWN_KEY;
        return name ? `${code} · ${name}` : code;
    },
    finder(p) {
        return textKey(p.finder);
    },
    favorite(p) {
        return p.favorite ? 1 : null;
    },
    // Jour de trouvaille : courbe cumulée et compteurs (jours, record, série).
    day(p) {
        const date = parseYmd(p.date_find);
        return date ? dayNumber(date) : null;
    },
    // Page Parcours : journée du voyage (même clé que `day` — numéro du jour
    // réel —, histogramme « par journée »), heure d'arrivée (0-23, heure
    // reconstruite de l'étape), jour du moteur (axe de la courbe) et Labs
    // (tuile « Adventure Labs »).
    trip_day(p) {
        const date = parseYmd(p.date_find);
        return date ? dayNumber(date) : null;
    },
    hour(p) {
        const minutes = Number(p.arrival_min);
        if (p.arrival_min === null || p.arrival_min === undefined || !Number.isFinite(minutes)) return null;
        return Math.max(0, Math.min(23, Math.floor(minutes / 60)));
    },
    trip_q(p) {
        return Number.isFinite(p.trip_q) ? p.trip_q : null;
    },
    lab(p) {
        return isLab(p) ? 1 : null;
    },
    country(p) {
        return textKey(p.country);
    },
    state(p) {
        return textKey(p.state);
    },
    county(p) {
        return textKey(p.county);
    },
    // Durée de vie d'une cache archivée (Évolution) : tranche 0-5 de
    // `archivedDay − placedDay` — « <1 an », « 1-2 », « 2-3 », « 3-5 »,
    // « 5-10 », « 10 ans et + » (LIFETIME_LABELS, stats_panels). Jamais
    // archivée (EVO_NEVER_DAY) ou sans dates : exclue.
    lifetime(p) {
        const placed = Number(p.placedDay);
        const archived = Number(p.archivedDay);
        if (!Number.isFinite(placed) || !Number.isFinite(archived) || archived >= EVO_NEVER_DAY) return null;
        const days = Math.max(0, archived - placed);
        if (days < 365) return 0;
        if (days < 730) return 1;
        if (days < 1095) return 2;
        if (days < 1825) return 3;
        if (days < 3650) return 4;
        return 5;
    },
};

export function statsKeyOf(metric, properties) {
    const fn = KEY_OF[metric];
    return fn ? fn(properties || {}) : null;
}

// Univers compté par un panneau catégoriel Évolution (actives / poses /
// archivages) : 'active' par défaut ; la durée de vie et les archivages par
// année visent 'archived' — le seul ensemble dont les tranches se remplissent
// en animant —, les poses par année le cumul 'placed' (dans 'active', c'est
// la pyramide des âges du parc — à choisir avec « Compter »).
export function countedUniverse(panel) {
    if (panel?.options?.counted) return panel.options.counted;
    if (panel?.metric === 'lifetime' || panel?.metric === 'archive_year') return 'archived';
    if (panel?.metric === 'pose_year') return 'placed';
    return 'active';
}

// ---------------------------------------------------------------------------
// Accumulateur
// ---------------------------------------------------------------------------

// `metrics` : itérable des métriques à compter (metricsForPanels). Les autres
// ne coûtent rien.
//
// lastHit[metric] : clé → { at, newAt } — horloge du dernier incrément et du
// déblocage (passage de 0 à 1). Sert au surlignage ; ajouter sans horloge
// (`at` null : état initial, totaux) ne surligne rien.
// latestHit[metric] : { at, newAt } — les mêmes horloges réduites à leur
// maximum par métrique. Sert au test O(1) « encore des surbrillances ? »
// (hasActiveHighlights) : pour `at` et `newAt`, le plus récent décide pour
// toutes les clés — si lui est hors fenêtre, aucune ne surligne.
export function createStatsAccumulator(metrics = []) {
    const list = [...new Set(metrics)].filter((m) => Object.hasOwn(KEY_OF, m));
    const trackExtremes = [...metrics].includes(EXTREMES_METRIC);
    const acc = {
        metrics: list,
        total: 0,
        counts: new Map(),
        excluded: new Map(),
        lastHit: new Map(),
        latestHit: new Map(),
        // { north, south, east, west } → { lat, lon, day, gc_code, name } ;
        // null sans la métrique `extremes`.
        extremes: null,
        revision: 0,
        reset() {
            acc.total = 0;
            acc.extremes = trackExtremes ? { north: null, south: null, east: null, west: null } : null;
            for (const metric of list) {
                acc.counts.set(metric, new Map());
                acc.excluded.set(metric, 0);
                acc.lastHit.set(metric, new Map());
                acc.latestHit.set(metric, { at: null, newAt: null });
            }
            acc.revision += 1;
            return acc;
        },
        add(features, at = null) {
            if (!features || features.length === 0) return acc;
            const hasClock = Number.isFinite(at);
            for (const feature of features) {
                const properties = feature?.properties || feature?.getProperties?.() || {};
                acc.total += 1;
                if (acc.extremes) updateExtremes(acc.extremes, feature, properties);
                for (const metric of list) {
                    const key = KEY_OF[metric](properties);
                    // Une métrique multi-valuée (attributs) renvoie une liste
                    // de clés ; null ou liste vide = feature exclue.
                    const keys = Array.isArray(key) ? key : [key];
                    if (key === null || keys.length === 0) {
                        acc.excluded.set(metric, acc.excluded.get(metric) + 1);
                        continue;
                    }
                    const counts = acc.counts.get(metric);
                    const hits = acc.lastHit.get(metric);
                    for (const k of keys) {
                        const before = counts.get(k) || 0;
                        counts.set(k, before + 1);
                        if (hasClock) {
                            const hit = hits.get(k) || { at: null, newAt: null };
                            hit.at = at;
                            if (before === 0) hit.newAt = at;
                            hits.set(k, hit);
                            // Max par métrique pour le test O(1) de
                            // hasActiveHighlights (invariant ci-dessous).
                            const latest = acc.latestHit.get(metric);
                            if (!Number.isFinite(latest.at) || at > latest.at) latest.at = at;
                            if (before === 0 && (!Number.isFinite(latest.newAt) || at > latest.newAt)) {
                                latest.newAt = at;
                            }
                        }
                    }
                }
            }
            acc.revision += 1;
            return acc;
        },
        // Saut en arrière dans la chronologie (stats_panels › removeDays) :
        // miroir exact de `add` en décrément. Une clé retombée à 0 est GARDÉE
        // (barModel lit counts.keys() — une ligne à 0 glisse au lieu de
        // disparaître). Aucune horloge : retirer n'est jamais une trouvaille.
        // `extremes` n'est PAS touché : un record né dans un jour retiré
        // exige un rescan des jours restants (foldExtreme), que seul
        // l'appelant — qui connaît les seaux — peut faire.
        remove(features) {
            if (!features || features.length === 0) return acc;
            for (const feature of features) {
                const properties = feature?.properties || feature?.getProperties?.() || {};
                acc.total = Math.max(0, acc.total - 1);
                for (const metric of list) {
                    const key = KEY_OF[metric](properties);
                    // Même protocole que `add` : liste pour les métriques
                    // multi-valuées, null ou liste vide = exclue.
                    const keys = Array.isArray(key) ? key : [key];
                    if (key === null || keys.length === 0) {
                        acc.excluded.set(metric, Math.max(0, acc.excluded.get(metric) - 1));
                        continue;
                    }
                    const counts = acc.counts.get(metric);
                    for (const k of keys) counts.set(k, Math.max(0, (counts.get(k) || 0) - 1));
                }
            }
            acc.revision += 1;
            return acc;
        },
        count(metric, key) {
            return acc.counts.get(metric)?.get(key) || 0;
        },
    };
    return acc.reset();
}

// Position réelle d'une trouvaille (GeoJSON lon/lat), ou null : feature
// OpenLayers (coordonnées projetées), coordonnées hors bornes ou nulles
// (0, 0 = position absente), locationless (position fictive du GPX —
// affichée ou non, ce n'est pas un lieu visité).
const LOCATIONLESS_TYPE = 'Locationless (Reverse) Cache';
export function findPosition(feature, properties = feature?.properties || {}) {
    if (properties.cache_type === LOCATIONLESS_TYPE) return null;
    const coords = feature?.geometry?.coordinates;
    if (!Array.isArray(coords)) return null;
    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return null;
    return { lat, lon };
}

// Coordonnée au format des géocacheurs (degrés, minutes décimales) :
// « N 48° 51.396 », « W 002° 21.132 » — point décimal et lettres N/S/E/W
// dans toutes les langues, comme sur geocaching.com.
export function formatDdm(value, axis) {
    const hemisphere = axis === 'lat' ? (value < 0 ? 'S' : 'N') : (value < 0 ? 'W' : 'E');
    const abs = Math.abs(value);
    let degrees = Math.floor(abs);
    let minutes = Math.round((abs - degrees) * 60000) / 1000;
    if (minutes >= 60) {
        degrees += 1;
        minutes = 0;
    }
    const d = String(degrees).padStart(axis === 'lat' ? 2 : 3, '0');
    return `${hemisphere} ${d}° ${minutes.toFixed(3).padStart(6, '0')}`;
}

// À égalité, la première trouvaille rencontrée reste (ordre chronologique
// pendant l'animation) : une égalité ne fait pas clignoter la tuile.
function updateExtremes(extremes, feature, properties) {
    const pos = findPosition(feature, properties);
    if (!pos) return;
    let entry = null;
    const make = () => {
        if (!entry) {
            const date = parseYmd(properties.date_find);
            entry = {
                ...pos,
                day: date ? dayNumber(date) : null,
                gc_code: typeof properties.gc_code === 'string' ? properties.gc_code : '',
                name: typeof properties.name === 'string' ? properties.name : '',
            };
        }
        return entry;
    };
    if (!extremes.north || pos.lat > extremes.north.lat) extremes.north = make();
    if (!extremes.south || pos.lat < extremes.south.lat) extremes.south = make();
    if (!extremes.east || pos.lon > extremes.east.lon) extremes.east = make();
    if (!extremes.west || pos.lon < extremes.west.lon) extremes.west = make();
}

// Extrêmes d'un lot de features, calculés à la demande (saut en arrière :
// un record né dans un jour retiré est replié sur les jours restants, cf.
// foldExtreme). Même extraction des propriétés et même premier gagnant à
// égalité qu'à l'accumulation (`add`).
export function extremesOfFeatures(features) {
    const extremes = { north: null, south: null, east: null, west: null };
    for (const feature of features || []) {
        updateExtremes(extremes, feature,
            feature?.properties || feature?.getProperties?.() || {});
    }
    return extremes;
}

// Record parmi des entrées déjà calculées ({lat, lon, day, gc_code, name}),
// fournies dans l'ordre chronologique : premier gagnant à égalité, comme
// updateExtremes (comparaisons strictes). Entrées null ignorées.
export function foldExtreme(direction, entries) {
    const axis = direction === 'north' || direction === 'south' ? 'lat' : 'lon';
    const higher = direction === 'north' || direction === 'east';
    let best = null;
    for (const entry of entries || []) {
        if (!entry) continue;
        if (!best || (higher ? entry[axis] > best[axis] : entry[axis] < best[axis])) best = entry;
    }
    return best;
}

// Comptes statiques d'une liste de caches (totaux, référence).
export function countFeatures(features, metrics) {
    return createStatsAccumulator(metrics).add(features);
}

// Caches d'un index par jour (clés `Date.toDateString()`, comme
// bdd.js › pointsByDate) dont la date est <= `until` (toutes si absent).
export function featuresUpTo(index, until = null) {
    const out = [];
    if (!index) return out;
    const limit = until instanceof Date ? until.getTime() : null;
    for (const [key, features] of index.entries()) {
        if (!features?.length) continue;
        if (limit !== null && new Date(key).getTime() > limit) continue;
        for (const feature of features) out.push(feature);
    }
    return out;
}

// Intensité du surlignage d'une clé à l'instant `now` : 1 au moment de
// l'incrément, 0 après `durationMs`. `mode` : 'new' (déblocages seulement),
// 'every' (chaque incrément), 'none'.
export function highlightLevel(hit, now, durationMs, mode) {
    if (!hit || mode === 'none' || !(durationMs > 0) || !Number.isFinite(now)) return 0;
    const at = mode === 'new' ? hit.newAt : hit.at;
    if (!Number.isFinite(at)) return 0;
    const elapsed = now - at;
    if (elapsed < 0 || elapsed >= durationMs) return 0;
    return 1 - elapsed / durationMs;
}

// Une surbrillance est-elle encore visible pour l'un des panneaux ? Tant que
// oui, ils se redessinent à chaque frame ; ensuite ils se rendorment.
//
// Lecture O(1) par panneau : on teste seulement le MAX des horloges de la
// métrique (latestHit), pas chaque clé. Correct parce que `at` est l'horloge
// du lot au moment de l'accumulation (accumulateStatsForDates → add(f, now)) :
// monotone et `at ≤ now` pendant une animation. Le `at`/`newAt` le plus
// récent est donc le plus à même d'être encore dans la fenêtre
// (now - durationMs, now] : s'il l'a dépassée, tous les autres l'ont aussi ;
// s'il est dedans, il y a une surbrillance. Sans latestHit (accumulateur
// externe), on ne surligne pas — seuls nos accumulateurs passent ici.
export function hasActiveHighlights(acc, panels, now, durationMs) {
    for (const panel of panels) {
        const mode = panel.options?.highlight;
        if (!mode || mode === 'none') continue;
        const latest = acc.latestHit?.get(countMetricOf(panel.metric));
        if (latest && highlightLevel(latest, now, durationMs, mode) > 0) return true;
    }
    return false;
}

// ---------------------------------------------------------------------------
// Mode Évolution : accumulateur à trois univers
// ---------------------------------------------------------------------------
//
// La chronologie (evolution_timeline.mjs › buildTimeline) liste, par jour,
// les poses et les archivages de la sélection. Chaque univers est compté en
// parallèle dans une structure identique à l'accumulateur principal
// (counts/excluded/lastHit par métrique + total) : barModel, counterValues
// et le surlignage le lisent sans adaptation.
//   add(features)    : événements « posée »   → active++, placed++
//   remove(features) : événements « archivée » → active--, archived++

const propertiesOf = (feature) => feature?.properties || feature?.getProperties?.() || {};

export function createEvolutionStatsAccumulator(metrics = []) {
    const list = [...new Set(metrics)].filter((m) => Object.hasOwn(KEY_OF, m));
    const newSet = () => ({ counts: new Map(), excluded: new Map(), lastHit: new Map(), latestHit: new Map(), total: 0 });
    const sets = { active: newSet(), placed: newSet(), archived: newSet() };
    const acc = {
        metrics: list,
        sets,
        revision: 0,
        reset() {
            for (const set of Object.values(sets)) {
                set.counts.clear(); set.excluded.clear(); set.lastHit.clear();
                set.latestHit.clear(); set.total = 0;
                for (const metric of list) {
                    set.counts.set(metric, new Map());
                    set.excluded.set(metric, 0);
                    set.lastHit.set(metric, new Map());
                    set.latestHit.set(metric, { at: null, newAt: null });
                }
            }
            acc.revision += 1;
            return acc;
        },
        add(features, at = null) {
            applyEvents(features, at, [sets.active, sets.placed], +1);
            return acc;
        },
        remove(features, at = null) {
            // L'ensemble actif décrémente (sans surlignage) ; le cumul des
            // archivées incrémente et reçoit l'horloge de surlignage — une
            // barre « archivées » monte quand une cache archivée disparaît.
            applyEvents(features, at, [sets.active], -1);
            applyEvents(features, at, [sets.archived], +1);
            return acc;
        },

        // Défait les événements d'une plage de jours ({placed, archived},
        // evolutionEventsBetween) : les archivages AVANT les poses, ordre
        // chronologique inverse. Défaire une pose alors que l'archivage qui
        // la suivait est encore appliqué ferait passer l'ensemble actif sous
        // son plancher à 0 — la cache est posée ET archivée dans la plage,
        // donc absente des deux au jour cible.
        rewind(events = {}) {
            applyEvents(events.archived, null, [sets.active], +1);
            applyEvents(events.archived, null, [sets.archived], -1);
            applyEvents(events.placed, null, [sets.active, sets.placed], -1);
            return acc;
        },
        // Vue d'un univers au format accumulateur principal (lecture seule).
        setView(name) {
            const set = sets[name] || sets.active;
            return { ...set, total: set.total, revision: acc.revision };
        },
    };
    function applyEvents(features, at, targets, delta) {
        if (!features || features.length === 0) return;
        const hasClock = Number.isFinite(at);
        for (const feature of features) {
            const properties = propertiesOf(feature);
            for (const metric of list) {
                const key = KEY_OF[metric](properties);
                const keys = Array.isArray(key) ? key : [key];
                for (const set of targets) {
                    if (key === null || keys.length === 0) {
                        set.excluded.set(metric, Math.max(0, set.excluded.get(metric) + delta));
                        continue;
                    }
                    const counts = set.counts.get(metric);
                    for (const k of keys) {
                        const before = counts.get(k) || 0;
                        counts.set(k, Math.max(0, before + delta));
                    }
                }
                // Surlignage sur l'univers qui monte (placed/active à la pose,
                // archived à l'archivage) — jamais sur l'ensemble qui fond.
                const hitSet = delta > 0 ? targets[0] : null;
                if (hasClock && hitSet && key !== null && keys.length > 0) {
                    const hits = hitSet.lastHit.get(metric);
                    const latest = hitSet.latestHit.get(metric);
                    for (const k of keys) {
                        // Déblocage : la clé vient de passer de 0 à 1 (hitSet
                        // n'existe que pour delta > 0, donc seuil = 1).
                        const isNew = (hitSet.counts.get(metric).get(k) || 0) === (delta > 0 ? 1 : 0);
                        const hit = hits.get(k) || { at: null, newAt: null };
                        hit.at = at;
                        if (isNew) hit.newAt = at;
                        hits.set(k, hit);
                        // Max par métrique pour le test O(1) de
                        // hasActiveHighlights (invariant : cf. plus haut).
                        if (!Number.isFinite(latest.at) || at > latest.at) latest.at = at;
                        if (isNew && (!Number.isFinite(latest.newAt) || at > latest.newAt)) latest.newAt = at;
                    }
                }
            }
            for (const set of targets) set.total = Math.max(0, set.total + delta);
        }
        acc.revision += 1;
    }
    return acc.reset();
}

// État des trois univers au jour `day` (index depuis l'origin) : rejoue les
// événements en deux lots (poses puis archivages) sans horloge de surlignage.
// `index` = { timeline, features } (stats_panels › evolutionStatsIndex).
export function evolutionStateAt(index, metrics, day) {
    const acc = createEvolutionStatsAccumulator(metrics);
    const timeline = index?.timeline;
    if (!timeline || timeline.count === 0) return acc;
    const span = timeline.lastDay - timeline.firstDay + 1;
    // `upto` = nombre de JOURS rejoués ; les ordres se tranchent par nombre
    // d'événements (placedStart/archivedStart sont cumulatifs).
    const upto = Math.max(0, Math.min(day - timeline.firstDay + 1, span));
    const features = index.features || [];
    // Array.from (pas .map) : les ordres sont des Int32Array, et .map() sur
    // un tableau typé renverrait un Int32Array — les features y deviendraient
    // des 0.
    acc.add(Array.from(timeline.placedOrder.subarray(0, timeline.placedStart[upto]),
        (k) => features[k]), null);
    acc.remove(Array.from(timeline.archivedOrder.subarray(0, timeline.archivedStart[upto]),
        (k) => features[k]), null);
    return acc;
}

// Événements des jours (fromDay, toDay] — le delta d'un saut entre deux
// positions de la chronologie : poses et archivages à appliquer en avant,
// à défaire en arrière (rewind). Indices convertis en features
// comme evolutionStateAt : Array.from, jamais .map sur un Int32Array (les
// features y deviendraient des 0).
export function evolutionEventsBetween(index, fromDay, toDay) {
    const features = index?.features || [];
    const range = eventsInRange(index?.timeline, fromDay + 1, toDay);
    return {
        placed: Array.from(range.placed, (k) => features[k]),
        archived: Array.from(range.archived, (k) => features[k]),
    };
}

// Référence « échelle fixe » de l'univers actif : maximum atteint par chaque
// clé en rejouant la chronologie jusqu'à `day` (les barres ne changent pas
// d'échelle quand des caches disparaissent). total = pic d'actives global.
export function evolutionActivePeaks(index, metrics, day) {
    const ref = { counts: new Map(), excluded: new Map(), total: 0 };
    const timeline = index?.timeline;
    const list = [...new Set(metrics)].filter((m) => Object.hasOwn(KEY_OF, m));
    for (const metric of list) ref.counts.set(metric, new Map());
    if (!timeline || timeline.count === 0) return ref;
    const span = timeline.lastDay - timeline.firstDay + 1;
    const upto = Math.max(0, Math.min(day - timeline.firstDay + 1, span));
    const features = index.features || [];
    const live = new Map();  // metric → Map(clé → compte courant)
    for (const metric of list) live.set(metric, new Map());
    let activeTotal = 0;
    const dayEvents = (order, starts, d) => order.subarray(starts[d], starts[d + 1]);
    for (let d = 0; d < upto; d++) {
        for (const k of dayEvents(timeline.placedOrder, timeline.placedStart, d)) {
            const p = propertiesOf(features[k]);
            activeTotal += 1;
            for (const metric of list) {
                const key = KEY_OF[metric](p);
                const keys = Array.isArray(key) ? key : [key];
                if (key === null || keys.length === 0) continue;
                const counts = live.get(metric);
                for (const kk of keys) {
                    const next = (counts.get(kk) || 0) + 1;
                    counts.set(kk, next);
                    if (next > (ref.counts.get(metric).get(kk) || 0)) ref.counts.get(metric).set(kk, next);
                }
            }
        }
        for (const k of dayEvents(timeline.archivedOrder, timeline.archivedStart, d)) {
            const p = propertiesOf(features[k]);
            activeTotal = Math.max(0, activeTotal - 1);
            for (const metric of list) {
                const key = KEY_OF[metric](p);
                const keys = Array.isArray(key) ? key : [key];
                if (key === null || keys.length === 0) continue;
                const counts = live.get(metric);
                for (const kk of keys) counts.set(kk, Math.max(0, (counts.get(kk) || 0) - 1));
            }
        }
        if (activeTotal > ref.total) ref.total = activeTotal;
    }
    return ref;
}

// Série d'une courbe Évolution : valeur du compteur jour par jour jusqu'à
// `uptoDay` (index origin). Même forme que lineModel ; les dates des points
// sont des jours epoch (originDay + index) pour les libellés existants.
// `metric` : 'actives' | 'placees' | 'archivees'.
export function evolutionLineModel(index, metric, uptoDay, context = {}) {
    const timeline = index?.timeline;
    const originDay = index?.originDay || 0;
    const mode = metric === 'placees' ? 'placed' : metric === 'archivees' ? 'archived' : 'active';
    if (!timeline || timeline.count === 0) {
        return { empty: true, points: [], first: 0, last: 0, max: 0, total: 0, headDay: 0, excluded: 0 };
    }
    const upto = Math.max(timeline.firstDay, Math.min(uptoDay, timeline.lastDay));
    const points = [];
    for (let d = timeline.firstDay; d <= upto; d++) {
        points.push({ day: originDay + d, total: counterAt(timeline, d, mode) });
    }
    const total = points.length ? points.at(-1).total : 0;
    return {
        empty: false,
        points,
        first: originDay + timeline.firstDay,
        last: Math.max(originDay + timeline.lastDay, originDay + timeline.firstDay + 1),
        max: Math.max(counterMaxFor(timeline, mode), total),
        total,
        headDay: originDay + upto,
        excluded: 0,
    };
}

// Vue « statut » (actives vs archivées à la date affichée) sous forme
// d'accumulateur factice : barModel et l'anneau s'y branchent directement.
export function evolutionStatusAcc(index, day, { reference = false } = {}) {
    const timeline = index?.timeline;
    const statusCounts = new Map();
    let total = 0;
    if (timeline && timeline.count > 0) {
        if (reference) {
            // Échelle fixe : pic d'actives et total des archivages sur toute
            // la sélection.
            const span = timeline.lastDay - timeline.firstDay + 1;
            statusCounts.set('active', timeline.peakActive);
            statusCounts.set('archived', timeline.archivedStart[span]);
        } else {
            statusCounts.set('active', counterAt(timeline, day, 'active'));
            statusCounts.set('archived', counterAt(timeline, day, 'archived'));
        }
        total = (statusCounts.get('active') || 0) + (statusCounts.get('archived') || 0);
    }
    return {
        counts: new Map([['status', statusCounts]]),
        excluded: new Map([['status', 0]]),
        lastHit: new Map(),
        total,
    };
}

// Valeurs des tuiles Évolution : compteurs de la chronologie au jour `day`,
// catégories distinctes de l'ensemble actif (`activeView`). Même forme que
// counterValues.
const EMPTY_VIEW = { counts: new Map() };

// Âge moyen des actives : Σ(jour affiché − jour de pose) sur l'ensemble
// vivant. Les sommes préfixes des jours de pose (posées cumulées, et
// posées des archivées) ne dépendent que de la chronologie — calculées une
// fois, mémoïsées dessus ; l'âge au jour `day` en coûte deux lectures.
const ageSumsCache = new WeakMap();  // timeline → { placed, archivedPlaced }
function evolutionAgeSums(index) {
    const timeline = index?.timeline;
    if (!timeline || timeline.count === 0) return null;
    let sums = ageSumsCache.get(timeline);
    if (sums) return sums;
    const features = index.features || [];
    const span = timeline.lastDay - timeline.firstDay + 1;
    const placed = new Float64Array(span + 1);
    const archivedPlaced = new Float64Array(span + 1);
    const placedDayOf = (k) => Number(propertiesOf(features[k]).placedDay) || 0;
    let acc = 0;
    for (let d = 0; d < span; d++) {
        for (let k = timeline.placedStart[d]; k < timeline.placedStart[d + 1]; k++) {
            acc += placedDayOf(timeline.placedOrder[k]);
        }
        placed[d + 1] = acc;
    }
    acc = 0;
    for (let d = 0; d < span; d++) {
        for (let k = timeline.archivedStart[d]; k < timeline.archivedStart[d + 1]; k++) {
            acc += placedDayOf(timeline.archivedOrder[k]);
        }
        archivedPlaced[d + 1] = acc;
    }
    sums = { placed, archivedPlaced };
    ageSumsCache.set(timeline, sums);
    return sums;
}

// Âge moyen (en jours) des caches actives à `day`, null quand il n'y en a
// pas — la tuile affiche « — » plutôt qu'un 0 trompeur.
export function evolutionMeanActiveAge(index, day) {
    const timeline = index?.timeline;
    const sums = evolutionAgeSums(index);
    if (!timeline || !sums) return null;
    const actives = counterAt(timeline, day, 'active');
    if (!actives) return null;
    const span = timeline.lastDay - timeline.firstDay + 1;
    const upto = Math.max(0, Math.min(day - timeline.firstDay + 1, span));
    const placedSum = sums.placed[upto] - sums.archivedPlaced[upto];
    return (actives * day - placedSum) / actives;
}

// Plus ancienne cache encore active : jour de pose de la doyenne vivante à
// chaque jour de la chronologie. Balayage mémoïsé sur la chronologie — les
// poses du jour `d` ont toutes le jour de pose `d` (événements groupés par
// jour), donc le pointeur de la plus ancienne non vide n'avance que vers
// l'avant : coût amorti O(span) pour toute la table.
//   oldest[upto] : décalage (jour - firstDay) du jour de pose de la doyenne
//   active en fin de jour `firstDay + upto - 1`, -1 sans active. Même
//   indexation « préfixe » que les sommes d'âges (upto 0 = la veille).
const evoOldestCache = new WeakMap();  // timeline → Int32Array
function evolutionOldestSweeps(index) {
    const timeline = index?.timeline;
    if (!timeline || timeline.count === 0) return null;
    let sweep = evoOldestCache.get(timeline);
    if (sweep) return sweep;
    const features = index.features || [];
    const span = timeline.lastDay - timeline.firstDay + 1;
    const counts = new Int32Array(span + 1);   // actives par jour de pose (décalage)
    const oldest = new Int32Array(span + 1).fill(-1);
    let actives = 0;
    let minOff = -1;
    for (let d = 0; d < span; d++) {
        // Posées d'abord : une cache posée et archivée le même jour (archivage
        // borné à la pose) est neutre en fin de jour, sans passer sous zéro.
        for (let k = timeline.placedStart[d]; k < timeline.placedStart[d + 1]; k++) {
            counts[d] += 1;
            actives += 1;
        }
        if (actives > 0 && minOff < 0) minOff = d;
        for (let k = timeline.archivedStart[d]; k < timeline.archivedStart[d + 1]; k++) {
            const placedDay = Number(propertiesOf(features[timeline.archivedOrder[k]]).placedDay);
            const off = placedDay - timeline.firstDay;
            if (off >= 0 && off <= span && counts[off] > 0) {
                counts[off] -= 1;
                actives -= 1;
            }
        }
        if (actives <= 0) {
            actives = 0;
            minOff = -1;
        } else if (minOff >= 0 && counts[minOff] === 0) {
            while (minOff <= d && counts[minOff] === 0) minOff += 1;
            if (minOff > d) { actives = 0; minOff = -1; }
        }
        oldest[d + 1] = actives > 0 ? minOff : -1;
    }
    evoOldestCache.set(timeline, oldest);
    return oldest;
}

// Doyenne des actives au jour `day` : comme la tuile « Plus ancienne » du
// mode principal, { value: année, day: numéro de jour absolu } pour la date
// en détail ; jour null quand il n'y a pas d'active.
export function evolutionOldestActive(index, day) {
    const timeline = index?.timeline;
    const oldest = evolutionOldestSweeps(index);
    if (!timeline || !oldest) return { value: 0, day: null };
    const span = timeline.lastDay - timeline.firstDay + 1;
    const upto = Math.max(0, Math.min(day - timeline.firstDay + 1, span));
    const off = oldest[upto];
    if (off < 0) return { value: 0, day: null };
    const absDay = (index.originDay || 0) + timeline.firstDay + off;
    return { value: ymdOfDay(absDay).y, day: absDay };
}

// Record de poses sur une journée : maximum du nombre de caches posées un
// même jour, sur toute la chronologie (comme le pic d'actives, indifférent
// au jour affiché) ; `day` = premier jour au record, en numéro absolu.
const evoBestDayCache = new WeakMap();  // timeline → { value, day }
export function evolutionBestDay(index) {
    const timeline = index?.timeline;
    if (!timeline || timeline.count === 0) return { value: 0, day: null };
    let best = evoBestDayCache.get(timeline);
    if (best) return { ...best };
    const span = timeline.lastDay - timeline.firstDay + 1;
    let value = 0;
    let at = -1;
    for (let d = 0; d < span; d++) {
        const n = timeline.placedStart[d + 1] - timeline.placedStart[d];
        if (n > value) { value = n; at = d; }
    }
    best = {
        value,
        day: at >= 0 ? (index.originDay || 0) + timeline.firstDay + at : null,
    };
    evoBestDayCache.set(timeline, best);
    return { ...best };
}

export function evolutionCounterValues(index, day, activeView, items) {
    const timeline = index?.timeline;
    const values = {};
    for (const item of items || []) {
        if (item === 'actives') values.actives = { value: counterAt(timeline, day, 'active') };
        else if (item === 'placees') values.placees = { value: counterAt(timeline, day, 'placed') };
        else if (item === 'archivees') values.archivees = { value: counterAt(timeline, day, 'archived') };
        else if (item === 'peak') values.peak = { value: timeline?.peakActive || 0 };
        else if (item === 'age_moyen') values.age_moyen = { value: evolutionMeanActiveAge(index, day) };
        else if (item === 'types') values.types = { value: knownKeys(activeView || EMPTY_VIEW, 'cache_type') };
        else if (item === 'countries') values.countries = { value: knownKeys(activeView || EMPTY_VIEW, 'country') };
        else if (item === 'states') values.states = { value: knownKeys(activeView || EMPTY_VIEW, 'state') };
        else if (item === 'counties') values.counties = { value: knownKeys(activeView || EMPTY_VIEW, 'county') };
        else if (item === 'owners') values.owners = { value: knownKeys(activeView || EMPTY_VIEW, 'owner') };
        else if (item === 'oldest') values.oldest = evolutionOldestActive(index, day);
        else if (item === 'best_day') values.best_day = evolutionBestDay(index);
    }
    return values;
}

// ---------------------------------------------------------------------------
// Grilles
// ---------------------------------------------------------------------------

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export const DT_LABELS = Object.freeze(
    Array.from({ length: 9 }, (_, i) => 1 + i / 2),
);

// Géométrie logique d'une grille. `context.end` ({ y, m }) borne Jasmer : les
// mois postérieurs à la fin de l'animation sont désactivés. `context.years`
// ([première, dernière année]) borne finds_ym : toutes les années comprises
// ont leur ligne.
//   rows/cols  : nombre de lignes/colonnes
//   rowKeys    : valeur portée par chaque ligne (D, année, mois)
//   colKeys    : idem pour les colonnes (T, mois, jour)
//   keyAt(r,c) : clé de comptage de la case (KEY_OF)
//   disabled(r,c) : case impossible (avant mai 2000, 30 février…)
export function gridSpec(metric, context = {}) {
    if (metric === 'dt') {
        return {
            metric,
            rows: 9,
            cols: 9,
            rowKeys: DT_LABELS,
            colKeys: DT_LABELS,
            keyAt: (r, c) => r * 9 + c,
            disabled: () => false,
        };
    }
    if (metric === 'jasmer') {
        const end = context.end && Number.isInteger(context.end.y)
            ? context.end
            : { y: JASMER_START.y, m: 12 };
        const lastYear = Math.max(JASMER_START.y, end.y);
        const rowKeys = [];
        for (let y = JASMER_START.y; y <= lastYear; y++) rowKeys.push(y);
        return {
            metric,
            rows: rowKeys.length,
            cols: 12,
            rowKeys,
            colKeys: Array.from({ length: 12 }, (_, i) => i + 1),
            keyAt: (r, c) => rowKeys[r] * 100 + (c + 1),
            disabled: (r, c) => {
                const y = rowKeys[r];
                const m = c + 1;
                if (y === JASMER_START.y && m < JASMER_START.m) return true;
                return y > end.y || (y === end.y && m > end.m);
            },
        };
    }
    if (metric === 'finds_ym') {
        // « Jasmer des trouvailles » : une ligne par année, de la première à
        // la dernière trouvaille (context.years, borné sur la référence par
        // gridModel — géométrie stable pendant l'animation, comme les
        // échelles ; repli : l'année courante). 12 colonnes de mois, aucune
        // case désactivée : un mois sans trouvaille est une information,
        // pas un trou.
        const fallback = new Date().getFullYear();
        const years = Array.isArray(context.years)
            && Number.isInteger(context.years[0]) && Number.isInteger(context.years[1])
            ? context.years : [fallback, fallback];
        const rowKeys = [];
        for (let y = years[0]; y <= years[1]; y++) rowKeys.push(y);
        return {
            metric,
            rows: rowKeys.length,
            cols: 12,
            rowKeys,
            colKeys: Array.from({ length: 12 }, (_, i) => i + 1),
            keyAt: (r, c) => rowKeys[r] * 100 + (c + 1),
            disabled: () => false,
        };
    }
    if (metric === 'activity') {
        // Une année, une colonne par semaine (lundi en tête), comme les
        // contributions GitHub. `context.year` : l'année affichée (sinon
        // l'année courante). Clés = numéros de jour (métrique `day`) ; les
        // cases hors de l'année (début de la première semaine, fin de la
        // dernière) sont désactivées.
        const year = Number.isInteger(context.year) ? context.year : new Date().getFullYear();
        const first = dayNumber({ y: year, m: 1, d: 1 });
        const last = dayNumber({ y: year, m: 12, d: 31 });
        const offset = (((first + 3) % 7) + 7) % 7;   // jour ISO du 1ᵉʳ janvier
        const cols = Math.ceil((offset + last - first + 1) / 7);
        const dayAt = (r, c) => first - offset + c * 7 + r;
        return {
            metric,
            year,
            rows: 7,
            cols,
            rowKeys: Array.from({ length: 7 }, (_, i) => i),
            // Numéro de jour du lundi de chaque semaine (libellés de mois).
            colKeys: Array.from({ length: cols }, (_, c) => dayAt(0, c)),
            keyAt: dayAt,
            disabled: (r, c) => dayAt(r, c) < first || dayAt(r, c) > last,
        };
    }
    if (metric === 'calendar') {
        return {
            metric,
            rows: 12,
            cols: 31,
            rowKeys: Array.from({ length: 12 }, (_, i) => i + 1),
            colKeys: Array.from({ length: 31 }, (_, i) => i + 1),
            keyAt: (r, c) => (r + 1) * 100 + (c + 1),
            disabled: (r, c) => c + 1 > DAYS_IN_MONTH[r],
        };
    }
    return null;
}

// Bornes [première, dernière année] des clés année × 100 + mois d'un
// comptage (finds_ym, jasmer), null si vide.
function ymYearBounds(counts) {
    let first = Infinity;
    let last = -Infinity;
    for (const key of counts.keys()) {
        const y = Math.floor(key / 100);
        if (y < first) first = y;
        if (y > last) last = y;
    }
    return first <= last ? [first, last] : null;
}

// Modèle d'affichage d'une grille : cases, max de référence, couverture,
// tours (nombre minimal de trouvailles sur les cases disponibles — un
// « tour de matrice » est complet quand chaque case a été trouvée).
//   current   : accumulateur courant (ce qui est déjà apparu)
//   reference : accumulateur de référence (fin d'animation) — échelle
export function gridModel(metric, current, reference, context = {}) {
    const countMetric = countMetricOf(metric);
    const counts = current.counts.get(countMetric) || new Map();
    const refCounts = (reference || current).counts.get(countMetric) || new Map();
    // finds_ym : la géométrie (première → dernière année) se lit sur la
    // référence, comme les échelles — la grille ne grandit pas en cours
    // d'animation, les cases des mois futurs attendent leur trouvaille.
    if (metric === 'finds_ym') {
        context = { ...context, years: ymYearBounds(refCounts) || undefined };
    }
    const spec = gridSpec(metric, context);
    if (!spec) return null;
    let max = 0;
    let available = 0;
    let filled = 0;
    let loops = Infinity;
    const cells = new Array(spec.rows * spec.cols);
    for (let r = 0; r < spec.rows; r++) {
        for (let c = 0; c < spec.cols; c++) {
            const disabled = spec.disabled(r, c);
            const key = spec.keyAt(r, c);
            const count = disabled ? 0 : (counts.get(key) || 0);
            if (!disabled) {
                available += 1;
                if (count > 0) filled += 1;
                if (count < loops) loops = count;
                max = Math.max(max, refCounts.get(key) || 0, count);
            }
            cells[r * spec.cols + c] = { key, count, disabled };
        }
    }
    return {
        ...spec,
        cells,
        max,
        filled,
        available,
        loops: available > 0 ? loops : 0,
        excluded: current.excluded.get(countMetric) || 0,
    };
}

// ---------------------------------------------------------------------------
// Histogrammes : lignes dans un ordre FIGÉ sur la référence
// ---------------------------------------------------------------------------

export const OTHERS_KEY = '__others__';

// Ordre naturel des tailles (valeurs groundspeak:container) ; une valeur
// inconnue de la liste suit, par ordre alphabétique, avant « Inconnu ».
export const CONTAINER_ORDER = Object.freeze([
    'Nano', 'Micro', 'Small', 'Regular', 'Large', 'Other', 'Virtual', 'Not chosen',
]);

const CATEGORICAL = new Set(CATEGORICAL_METRICS);

// Adventure Lab toujours en dernier (après « Inconnu »).
// Ordre des modes de déplacement (Parcours › parcours_stats.mjs ›
// TRAVEL_MODES) : du plus lent au plus rapide.
const TRAVEL_MODE_ORDER = Object.freeze(['walk', 'bike', 'car', 'plane']);

function naturalCompare(metric, labelOf) {
    const lab = (a, b) => (a === LAB_KEY) - (b === LAB_KEY);
    if (metric === 'travel_mode') {
        const rank = (key) => {
            const i = TRAVEL_MODE_ORDER.indexOf(key);
            return i < 0 ? TRAVEL_MODE_ORDER.length : i;
        };
        return (a, b) => rank(a) - rank(b) || String(a).localeCompare(String(b));
    }
    if (metric === 'container') {
        const rank = (key) => {
            if (key === LAB_KEY) return CONTAINER_ORDER.length + 2;
            if (key === UNKNOWN_KEY) return CONTAINER_ORDER.length + 1;
            const i = CONTAINER_ORDER.findIndex((v) => v.toLowerCase() === String(key).toLowerCase());
            return i < 0 ? CONTAINER_ORDER.length : i;
        };
        return (a, b) => rank(a) - rank(b) || String(labelOf(a)).localeCompare(String(labelOf(b)));
    }
    if (CATEGORICAL.has(metric)) {
        return (a, b) => lab(a, b) || (a === UNKNOWN_KEY) - (b === UNKNOWN_KEY)
            || String(labelOf(a)).localeCompare(String(labelOf(b)));
    }
    return (a, b) => lab(a, b) || a - b;
}

// Modèle mémoïsé par (révision courante, référence, signature d'options) :
// la vue est reconstruite à chaque frame d'un tween alors que le tri des
// clés ne change qu'à l'ajout d'un lot. Le modèle stocké n'est JAMAIS rendu
// tel quel — animateRows mute les lignes (shown/slot), chaque appel renvoie
// donc des copies. `labelOf` n'entre dans la clé que quand il peut changer
// l'ordre (sort 'label' ou métrique catégorique) ; les appelants passent
// alors toujours la même fonction.
const barModelCache = new WeakMap();  // current → WeakMap<ref → {curRev, refRev, bySig}>

// Lignes d'un histogramme.
//   options   : options normalisées du panneau (sort, max_items, hide_empty)
//   labelOf   : clé → libellé affiché (tri « label », ordre des catégories)
// Renvoie { rows: [{ key, keys, count, refCount }], max, excluded }.
// `keys` liste les clés agrégées (ligne « Autres ») pour le surlignage.
export function barModel(metric, current, reference, options = {}, labelOf = String) {
    const counts = current.counts.get(metric) || new Map();
    const ref = reference || current;
    const refCounts = ref.counts.get(metric) || new Map();
    const countOf = (key) => counts.get(key) || 0;
    const refOf = (key) => Math.max(refCounts.get(key) || 0, countOf(key));

    const sort = options.sort || 'natural';
    const maxItems = Number.isInteger(options.max_items) ? options.max_items : 8;
    const sig = `${metric}|${sort}|${maxItems}|${options.hide_empty ? 1 : 0}`;
    const labelMatters = sort === 'label' || CATEGORICAL.has(metric);

    let byRef = barModelCache.get(current);
    let entry = byRef?.get(ref);
    if (!entry || entry.curRev !== current.revision || entry.refRev !== ref.revision) {
        entry = { curRev: current.revision, refRev: ref.revision, bySig: new Map() };
        if (!byRef) { byRef = new WeakMap(); barModelCache.set(current, byRef); }
        byRef.set(ref, entry);
    }
    const cached = entry.bySig.get(sig);
    if (cached && (!labelMatters || cached.labelOf === labelOf)) {
        return { ...cached.model, rows: cached.model.rows.map((row) => ({ ...row })) };
    }

    let keys;
    if (metric === 'difficulty' || metric === 'terrain') {
        keys = Array.from({ length: 9 }, (_, i) => i);
        // Adventure Labs : une dixième ligne, seulement s'il y en a.
        if (refOf(LAB_KEY) > 0 || countOf(LAB_KEY) > 0) keys.push(LAB_KEY);
    } else if (metric === 'month') {
        keys = Array.from({ length: 12 }, (_, i) => i + 1);
    } else if (metric === 'weekday') {
        keys = Array.from({ length: 7 }, (_, i) => i);
    } else if (metric === 'age') {
        keys = Array.from({ length: AGE_BUCKETS }, (_, i) => i);
    } else if (metric === 'year' || metric === 'hour' || metric === 'trip_day') {
        // Plage continue : une année, une heure ou une journée du voyage sans
        // trouvaille garde sa barre (vide).
        const years = [...refCounts.keys(), ...counts.keys()];
        if (years.length) {
            const min = Math.min(...years);
            const max = Math.max(...years);
            keys = [];
            for (let y = min; y <= max; y++) keys.push(y);
        } else {
            keys = [];
        }
    } else {
        keys = [...new Set([...refCounts.keys(), ...counts.keys()])];
    }

    if (options.hide_empty) keys = keys.filter((key) => refOf(key) > 0);

    const natural = naturalCompare(metric, labelOf);
    let model;
    if (sort === 'race') {
        // Course de barres : ordre et top-N suivent l'ÉTAT COURANT (les lignes
        // se doublent), l'échelle le meneur du moment. Pas de ligne « Autres » :
        // une catégorie qui sort du top disparaît, celle qui y entre apparaît.
        keys.sort((a, b) => countOf(b) - countOf(a) || natural(a, b));
        const rows = keys.slice(0, maxItems)
            .map((key) => ({ key, keys: [key], count: countOf(key), refCount: refOf(key) }));
        const max = rows.reduce((m, row) => Math.max(m, row.count), 0);
        // allLabels : libellés de TOUTES les clés classées (avant le top-N) —
        // le dessin y mesure la colonne d'étiquettes, fixe pendant la course.
        model = { rows, max, race: true,
            allLabels: keys.map((key) => String(labelOf(key))),
            excluded: current.excluded.get(metric) || 0, total: ref.total };
    } else {
        if (sort === 'count') {
            keys.sort((a, b) => refOf(b) - refOf(a) || natural(a, b));
        } else if (sort === 'label') {
            keys.sort((a, b) => String(labelOf(a)).localeCompare(String(labelOf(b))) || natural(a, b));
        } else {
            keys.sort(natural);
        }

        let rows = keys.map((key) => ({ key, keys: [key], count: countOf(key), refCount: refOf(key) }));

        // Top-N + « Autres » : seulement pour les catégories (types, tailles).
        // Les grandeurs ordonnées (D/T, années) s'affichent en entier, sans trou.
        if (CATEGORICAL.has(metric) && rows.length > maxItems) {
            // Les gardées : les plus fréquentes de la RÉFÉRENCE, affichées dans
            // l'ordre choisi — un type qui dépasse un autre en cours
            // d'animation ne change ni de rang ni d'appartenance au top.
            const kept = new Set(
                [...rows].sort((a, b) => b.refCount - a.refCount || natural(a.key, b.key))
                    .slice(0, maxItems - 1)
                    .map((row) => row.key),
            );
            const others = { key: OTHERS_KEY, keys: [], count: 0, refCount: 0 };
            rows = rows.filter((row) => {
                if (kept.has(row.key)) return true;
                others.keys.push(row.key);
                others.count += row.count;
                others.refCount += row.refCount;
                return false;
            });
            rows.push(others);
        }

        const max = rows.reduce((m, row) => Math.max(m, row.refCount), 0);
        model = { rows, max, excluded: current.excluded.get(metric) || 0, total: ref.total };
    }
    entry.bySig.set(sig, { labelOf, model });
    return { ...model, rows: model.rows.map((row) => ({ ...row })) };
}

// ---------------------------------------------------------------------------
// Mise en page : ancres et empilement
// ---------------------------------------------------------------------------

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
// Écart entre deux panneaux d'une pile, et entre une pile et la boîte
// (titre, infos) qu'elle contourne.
const STACK_GAP = 8;

// Positionne les panneaux visibles dans un conteneur `{ width, height }`.
// items : [{ id, anchor, dx, dy, width, height }] dans l'ordre de la liste.
//
// Les panneaux d'une même ancre forment une pile, du coin vers l'intérieur,
// séparés de STACK_GAP. Les marges de la pile (distance aux bords) sont les
// dx/dy de son premier panneau — la normalisation les rend communes à toute
// la pile (shareCornerMargins). Ancres centrées : la colonne centrale est
// centrée horizontalement (dx ignoré), la ligne médiane centre la pile
// entière (dy ignoré).
//
// Renvoie Map id → { x, y, width, height, css, overflow } ; `css` exprime la
// position par rapport à l'ancre (left/right, top/bottom), convention relue
// par overlay_canvas.js pour la vidéo.
export function layoutPanels(items, container, obstacles = []) {
    const W = Math.max(0, container?.width || 0);
    const H = Math.max(0, container?.height || 0);
    const result = new Map();
    const groups = new Map();
    for (const item of items) {
        if (item.mode === 'free') {
            // Position libre : fraction de l'espace restant, donc toujours dans
            // le cadre quelle que soit sa taille (aperçu redimensionné, vidéo).
            const width = Math.min(Math.max(0, item.width || 0), W);
            const height = Math.max(0, item.height || 0);
            const x = Math.max(0, W - width) * clamp(item.x || 0, 0, 1);
            const y = Math.max(0, H - height) * clamp(item.y || 0, 0, 1);
            result.set(item.id, {
                x, y, width, height,
                css: { left: Math.round(x), top: Math.round(y) },
                overflow: height > H || width < (item.width || 0),
            });
            continue;
        }
        const anchor = STATS_ANCHORS.includes(item.anchor) ? item.anchor : 'top-left';
        if (!groups.has(anchor)) groups.set(anchor, []);
        groups.get(anchor).push(item);
    }

    for (const [anchor, group] of groups) {
        const [vertical, horizontal] = anchor.split('-');
        const marginX = group[0].dx || 0;
        const marginY = group[0].dy || 0;
        const heights = group.map((item) => Math.max(0, item.height || 0));
        const total = heights.reduce((s, h) => s + h, 0) + STACK_GAP * (group.length - 1);

        let cursor;
        if (vertical === 'top') cursor = marginY;
        else if (vertical === 'bottom') cursor = H - marginY;
        else cursor = (H - total) / 2;

        // Évitement du titre et des infos : une pile de coin qui recouvrirait
        // l'une de ces boîtes — sur toute sa hauteur, pas seulement par son
        // premier panneau — commence juste après elle. Une pile ne passe pas
        // « par-dessus » une boîte : elle repart entière de l'autre côté.
        if (vertical !== 'middle' && obstacles.length) {
            const xs = group.map((item) => {
                const width = Math.min(Math.max(0, item.width || 0), W);
                if (horizontal === 'left') return [marginX, marginX + width];
                if (horizontal === 'right') return [W - marginX - width, W - marginX];
                return [(W - width) / 2, (W + width) / 2];
            });
            const left = Math.min(...xs.map(([a]) => a));
            const right = Math.max(...xs.map(([, b]) => b));
            const sorted = [...obstacles].sort((a, b) => (vertical === 'top' ? a.y - b.y : b.y - a.y));
            for (const box of sorted) {
                if (box.x >= right || box.x + box.width <= left) continue;
                const top = vertical === 'top' ? cursor : cursor - total;
                if (box.y >= top + total || box.y + box.height <= top) continue;
                cursor = vertical === 'top'
                    ? box.y + box.height + STACK_GAP
                    : box.y - STACK_GAP;
            }
        }
        const stackOverflow = (vertical === 'middle' ? total : total + marginY) > H;

        group.forEach((item, i) => {
            const width = Math.min(Math.max(0, item.width || 0), W);
            const height = heights[i];
            let x;
            if (horizontal === 'left') x = marginX;
            else if (horizontal === 'right') x = W - marginX - width;
            else x = (W - width) / 2;

            let y;
            if (vertical === 'bottom') {
                if (i > 0) cursor -= STACK_GAP;
                y = cursor - height;
                cursor = y;
            } else {
                if (i > 0) cursor += STACK_GAP;
                y = cursor;
                cursor = y + height;
            }

            const clampedX = clamp(x, 0, Math.max(0, W - width));
            const clampedY = clamp(y, 0, Math.max(0, H - height));
            const overflow = stackOverflow || clampedX !== x || clampedY !== y || width < (item.width || 0);
            const css = {};
            if (horizontal === 'right') css.right = Math.round(W - clampedX - width);
            else css.left = Math.round(clampedX);
            if (vertical === 'bottom') css.bottom = Math.round(H - clampedY - height);
            else css.top = Math.round(clampedY);
            result.set(item.id, { x: clampedX, y: clampedY, width, height, css, overflow });
        });
    }
    return result;
}

// Position de la copie d'un panneau (ou d'une image) en position libre :
// décalée de `step` px vers le bas et la droite pour ne pas recouvrir
// l'original — vers le haut ou la gauche sur un axe où la place manque. Une
// copie ancrée n'a rien à faire : elle s'empile dans son coin.
//   position : position normalisée de l'original (x/y = fractions de
//              l'espace restant, (W − w) · x)
//   rect     : son rect affiché { x, y, width, height, container }, ou null
//              (masqué, pas encore dessiné) — décalage de `fallback` en
//              fraction, faute de pixels.
export function offsetFreeCopy(position, rect, { step = 24, fallback = 0.04 } = {}) {
    if (position?.mode !== 'free') return position;
    const shift = (fraction, offset, room) => {
        if (rect && !(room > 0)) return fraction;   // pas d'espace sur cet axe
        const [at, delta, span] = rect ? [offset, step, room] : [fraction, fallback, 1];
        const next = at + delta <= span ? at + delta : at - delta;
        return Math.max(0, Math.min(1, next / span));
    };
    return {
        ...position,
        x: shift(position.x, rect?.x, (rect?.container?.width ?? 0) - (rect?.width ?? 0)),
        y: shift(position.y, rect?.y, (rect?.container?.height ?? 0) - (rect?.height ?? 0)),
    };
}

export function rectsOverlap(a, b) {
    if (!a || !b) return false;
    return a.x < b.x + b.width && b.x < a.x + a.width
        && a.y < b.y + b.height && b.y < a.y + a.height;
}

function overlapArea(a, b) {
    if (!a || !b) return 0;
    const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
}

// Emplacements proposés par « Réorganiser », par ordre de préférence : les
// quatre coins, les bords latéraux, puis les centres haut et bas. Jamais le
// centre de la carte.
const ARRANGE_ANCHORS = ['bottom-left', 'bottom-right', 'top-left', 'top-right',
    'middle-left', 'middle-right', 'top-center', 'bottom-center'];
const DEFAULT_CORNER_MARGIN = 16;

// Gêne d'une mise en page : surface des chevauchements entre panneaux et
// avec les obstacles (titre, infos), plus une pénalité par panneau ramené
// dans le cadre — toujours pire qu'un chevauchement.
function layoutConflict(items, container, obstacles) {
    const layout = layoutPanels(items, container, obstacles);
    const rects = items.map((item) => layout.get(item.id));
    const overflowPenalty = Math.max(1, (container?.width || 0) * (container?.height || 0)) + 1;
    let score = 0;
    rects.forEach((rect, i) => {
        if (rect.overflow) score += overflowPenalty;
        for (const box of obstacles) score += overlapArea(rect, box);
        for (let j = i + 1; j < rects.length; j++) score += overlapArea(rect, rects[j]);
    });
    return score;
}

// « Réorganiser » : place chaque panneau, dans l'ordre de la liste, là où il
// gêne le moins les panneaux déjà placés. Un panneau qui ne gêne personne
// reste où il est (ancré ou libre) : seuls les panneaux en conflit bougent.
// Les autres essaient les ARRANGE_ANCHORS selon leur taille réelle — une
// pile qui n'a plus la place de grandir n'est plus choisie. L'ordre de la
// liste rend l'essai exact : un panneau ajouté en bout de pile ne déplace pas
// ceux d'avant (seules les piles médianes se recentrent, et le score les
// recalcule).
//
// items : comme layoutPanels, dans l'ordre de la liste. cornerMargins :
// Map ancre → { dx, dy }, marges actuelles des piles (communes à chaque coin,
// shareCornerMargins) — un panneau qui rejoint un coin les prend, un coin vide
// reçoit 16/16.
// Renvoie { placements: Map id → { mode, anchor, dx, dy }, conflict } ;
// `conflict` > 0 : chevauchements ou débordements qu'aucun emplacement n'a pu
// éviter.
export function arrangePanels(items, container, obstacles = [], cornerMargins = new Map()) {
    const marginsOf = (anchor) => cornerMargins.get(anchor)
        || { dx: DEFAULT_CORNER_MARGIN, dy: DEFAULT_CORNER_MARGIN };
    const placed = [];
    for (const item of items) {
        const stay = item.mode === 'free' ? item : { ...item, ...marginsOf(item.anchor) };
        const candidates = [stay];
        for (const anchor of ARRANGE_ANCHORS) {
            if (item.mode !== 'free' && anchor === item.anchor) continue;
            candidates.push({ ...item, mode: 'anchor', anchor, ...marginsOf(anchor) });
        }
        let best = null;
        let bestScore = Infinity;
        for (const candidate of candidates) {
            // À score égal, le premier candidat gagne : rester, puis l'ordre
            // de préférence.
            const score = layoutConflict([...placed, candidate], container, obstacles);
            if (score < bestScore) {
                best = candidate;
                bestScore = score;
            }
        }
        placed.push(best);
    }
    const placements = new Map(placed.map((p) => [p.id, p.mode === 'free'
        ? { mode: 'free' }
        : { mode: 'anchor', anchor: p.anchor, dx: p.dx, dy: p.dy }]));
    return { placements, conflict: placed.length ? layoutConflict(placed, container, obstacles) : 0 };
}

// ---------------------------------------------------------------------------
// Index de jours
// ---------------------------------------------------------------------------

// Index des jours d'un accumulateur : clés triées, puis champs paresseux
// (`points` cumulés, `total`, `bestDay`, `streak`) calculés à la première
// demande. Mémoïsé par révision (WeakMap) : les vues sont reconstruites à
// chaque frame d'un tween, les comptes ne changent qu'à l'ajout d'un lot
// (acc.revision). NE JAMAIS muter `days`, `points` ni les objets paresseux
// retournés : ils sont partagés entre les appels.
// `metric` : 'day' (jours de trouvaille), ou 'trip_q' pour la courbe du
// Parcours (jours du moteur) — un cache par métrique.
const dayIndexCache = new WeakMap();  // acc → Map(metric → { revision, counts, days, ... })

function dayIndex(acc, metric = 'day') {
    const counts = acc?.counts?.get(metric);
    if (!counts) return { counts: new Map(), days: [] };
    if (Number.isFinite(acc?.revision)) {
        let perMetric = dayIndexCache.get(acc);
        if (!perMetric) dayIndexCache.set(acc, (perMetric = new Map()));
        let index = perMetric.get(metric);
        if (!index || index.revision !== acc.revision) {
            index = { revision: acc.revision, counts, days: [...counts.keys()].sort((a, b) => a - b) };
            perMetric.set(metric, index);
        }
        return index;
    }
    // Accumulateur factice sans révision (evolutionStatusAcc, référence de
    // pics…), ou objet frais à chaque appel : calcul direct, sans cache.
    return { counts, days: [...counts.keys()].sort((a, b) => a - b) };
}

function dayPoints(index) {
    if (!index.points) {
        let total = 0;
        index.points = index.days.map((day) => ({ day, total: (total += index.counts.get(day)) }));
        index.total = total;
    }
    return index.points;
}

function dayBestDay(index) {
    if (!index.bestDay) {
        let best = { value: 0, day: null };
        for (const [day, n] of index.counts) {
            if (n > best.value || (n === best.value && best.day !== null && day < best.day)) {
                best = { value: n, day };
            }
        }
        index.bestDay = best;
    }
    return index.bestDay;
}

function dayStreak(index) {
    if (!index.streak) {
        let best = { value: 0, start: null, end: null };
        let start = null;
        const days = index.days;
        for (let i = 0; i < days.length; i++) {
            if (i === 0 || days[i] !== days[i - 1] + 1) start = days[i];
            const length = days[i] - start + 1;
            if (length > best.value) best = { value: length, start, end: days[i] };
        }
        index.streak = best;
    }
    return index.streak;
}

// ---------------------------------------------------------------------------
// Courbe de progression (trouvailles cumulées)
// ---------------------------------------------------------------------------

// `context.headDay` : jour affiché par l'animation (la courbe s'y prolonge à
// plat s'il n'y a pas eu de trouvaille) ; `context.endDay` : fin de l'axe des
// x si l'animation s'arrête après la dernière trouvaille ; `context.firstDay`
// : début de l'axe avant la première trouvaille (Parcours : début de la
// lecture). `context.metric` : métrique des jours (lineMetricOf).
// Axe des y : total de la référence, pour que la courbe finisse en haut.
export function lineModel(current, reference, context = {}) {
    const ref = reference || current;
    const metric = context.metric || 'day';
    const refIndex = dayIndex(ref, metric);
    const index = dayIndex(current, metric);
    const refDays = refIndex.days;
    const days = index.days;
    if (!refDays.length && !days.length) {
        return { empty: true, points: [], first: 0, last: 0, max: 0, total: 0,
            excluded: current.excluded.get(metric) || 0 };
    }
    let first = Math.min(refDays[0] ?? Infinity, days[0] ?? Infinity);
    if (Number.isFinite(context.firstDay)) first = Math.min(first, context.firstDay);
    let last = Math.max(refDays.at(-1) ?? -Infinity, days.at(-1) ?? -Infinity);
    if (Number.isFinite(context.endDay)) last = Math.max(last, context.endDay);
    dayPoints(index);
    if (refDays.length) dayPoints(refIndex);
    const refTotal = refIndex.total || 0;
    const total = index.total || 0;
    let headDay = days.at(-1) ?? first;
    if (Number.isFinite(context.headDay)) headDay = Math.max(headDay, Math.min(last, context.headDay));
    return {
        empty: false,
        points: index.points,
        first,
        last: Math.max(last, first + 1),
        max: Math.max(refTotal, total),
        total,
        headDay,
        excluded: current.excluded.get(metric) || 0,
    };
}

// Paliers de la courbe (100ᵉ, 500ᵉ, 1000ᵉ trouvaille…) : multiples d'un pas
// choisi sur le total de RÉFÉRENCE (même pas pendant toute l'animation), le
// plus fin qui donne au plus `maxMarks` paliers. Sous 100 trouvailles : aucun.
export const MILESTONE_STEPS = Object.freeze([100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]);

export function milestoneStep(total, maxMarks = 5) {
    if (!(total >= MILESTONE_STEPS[0])) return null;
    return MILESTONE_STEPS.find((step) => Math.floor(total / step) <= maxMarks) ?? MILESTONE_STEPS.at(-1);
}

// Paliers d'un modèle de courbe : [{ value, day }], `day` = jour où le cumul
// l'a atteint, null s'il ne l'est pas encore (état courant de l'animation).
// Recherche dichotomique : les points sont cumulés, donc croissants.
export function lineMilestones(model, maxMarks = 5) {
    const step = milestoneStep(model?.max, maxMarks);
    if (!step || model.empty) return [];
    const points = model.points || [];
    const out = [];
    for (let value = step; value <= model.max; value += step) {
        let lo = 0;
        let hi = points.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (points[mid].total >= value) hi = mid; else lo = mid + 1;
        }
        out.push({ value, day: lo < points.length ? points[lo].day : null });
    }
    return out;
}

// ---------------------------------------------------------------------------
// Compteurs
// ---------------------------------------------------------------------------

function knownKeys(acc, metric) {
    let n = 0;
    // Seules les clés présentes comptent : en Évolution une clé peut rester
    // à 0 après un archivage (la barre glisse vers 0 avant de disparaître).
    for (const [key, count] of (acc.counts.get(metric) || new Map())) {
        if (key !== UNKNOWN_KEY && key !== LAB_KEY && count > 0) n += 1;
    }
    return n;
}

// « Trouveurs fidèles » (tuile Mes poses) : joueurs à l'origine d'au moins
// LOYAL_MIN trouvailles reçues ; le détail nomme le plus assidu
// (« Nom · N »), vide s'il n'y a aucun trouveur.
export const LOYAL_MIN = 3;

function loyalFinders(acc) {
    let value = 0, topName = '', topCount = 0;
    for (const [name, count] of (acc.counts.get('finder') || new Map())) {
        if (name === UNKNOWN_KEY || count <= 0) continue;
        if (count >= LOYAL_MIN) value += 1;
        if (count > topCount) { topCount = count; topName = name; }
    }
    return { value, detail: topCount > 0 ? `${topName} · ${topCount}` : '' };
}

// Valeurs des tuiles demandées. Égalités : la journée record la plus ancienne,
// la série la plus ancienne (celle qui a été atteinte en premier).
export function counterValues(acc, items) {
    const values = {};
    const dayCounts = acc.counts.get('day') || new Map();
    for (const item of items) {
        if (item === 'total') {
            values.total = { value: acc.total };
        } else if (item === 'days') {
            values.days = { value: dayCounts.size };
        } else if (item === 'best_day') {
            // Copie : l'objet de l'index est partagé entre les appels.
            values.best_day = { ...dayBestDay(dayIndex(acc)) };
        } else if (item === 'streak') {
            values.streak = { ...dayStreak(dayIndex(acc)) };
        } else if (item === 'types') {
            values.types = { value: knownKeys(acc, 'cache_type') };
        } else if (item === 'countries') {
            values.countries = { value: knownKeys(acc, 'country') };
        } else if (item === 'states') {
            values.states = { value: knownKeys(acc, 'state') };
        } else if (item === 'attributes') {
            values.attributes = { value: knownKeys(acc, 'attribute') };
        } else if (item === 'owners') {
            values.owners = { value: knownKeys(acc, 'owner') };
        } else if (item === 'finders') {
            values.finders = { value: knownKeys(acc, 'finder') };
        } else if (item === 'caches') {
            values.caches = { value: knownKeys(acc, 'cache') };
        } else if (item === 'favorites') {
            values.favorites = { value: acc.counts.get('favorite')?.get(1) || 0 };
        } else if (item === 'fav_ratio') {
            // Part de favoris : fraction, rendue en pourcent (`pct`).
            const fav = acc.counts.get('favorite')?.get(1) || 0;
            values.fav_ratio = { value: acc.total > 0 ? fav / acc.total : 0, pct: true };
        } else if (item === 'loyal') {
            values.loyal = loyalFinders(acc);
        } else if (item === 'ftf_delay' || item === 'neglected' || item === 'maint_delay') {
            // Tuiles « poseur » : remplies depuis la chronologie de Mes poses
            // (stats_panels › buildView) ; « — » partout ailleurs.
            values[item] = { value: null, duration: true };
        } else if (item === 'finds_per_cache' || item === 'unfound'
            || item === 'maint_open' || item === 'rescued' || item === 'top_fav') {
            // Mêmes tuiles « poseur » : la moyenne est un flottant (une
            // décimale), les autres un entier ; « — » hors Mes poses.
            values[item] = { value: null, float: item === 'finds_per_cache' };
        } else if (STATS_DAY_TILES.includes(item)) {
            // Tuiles d'état DNF / caches posées : remplies au jour affiché
            // par stats_panels (dnfStatsAtDay, ownerStatsAtDay) ; tuiles du
            // Parcours : lues dans la chronologie (parcoursCounterStats).
            values[item] = item === 'dnf_ratio' || item === 'success_ratio' ? { value: 0, pct: true }
                : item === 'dnf_resolve_delay' ? { value: null, duration: true }
                    : item === 'km' ? { value: 0, km: true }
                        : PARCOURS_ELEVATION_TILES.includes(item) ? { value: null, meters: true }
                        : item === 'pace' ? { value: null, float: true }
                            : { value: 0 };
        } else if (item === 'oldest') {
            // `day` = jour de publication de la plus ancienne, null sans date ;
            // `value` = son année (affichée telle quelle, pas animée).
            const day = oldestPublished(acc);
            values.oldest = { value: day === null ? 0 : ymdOfDay(day).y, day };
        } else if (item === 'same_day') {
            values.same_day = { value: acc.counts.get('age')?.get(0) || 0 };
        } else if (item === 'labs') {
            values.labs = { value: acc.counts.get('lab')?.get(1) || 0 };
        } else if (item === 'north' || item === 'south' || item === 'east' || item === 'west') {
            // `value` = la coordonnée qui fait le record (latitude au nord et
            // au sud, longitude à l'est et à l'ouest) ; `find` = la trouvaille.
            const find = acc.extremes?.[item] || null;
            const axis = item === 'north' || item === 'south' ? 'lat' : 'lon';
            values[item] = { value: find ? find[axis] : 0, axis, find };
        }
    }
    return values;
}

// Plus petit jour de publication compté, mémoïsé par révision : les tuiles
// sont reconstruites à chaque frame d'un tween.
const oldestCache = new WeakMap();  // acc → { revision, day }
function oldestPublished(acc) {
    const counts = acc.counts.get('published');
    if (!counts) return null;
    const cached = oldestCache.get(acc);
    if (cached && Number.isFinite(acc.revision) && cached.revision === acc.revision) return cached.day;
    let day = null;
    for (const [key, n] of counts) {
        if (n > 0 && (day === null || key < day)) day = key;
    }
    if (Number.isFinite(acc.revision)) oldestCache.set(acc, { revision: acc.revision, day });
    return day;
}

// ---------------------------------------------------------------------------
// Valeurs animées
// ---------------------------------------------------------------------------

// Une valeur qui change (longueur de barre, part d'anneau, compteur) glisse
// vers sa nouvelle cible au lieu de sauter, en `durationMs` à l'horloge des
// points — reproductible en capture image par image. Sans horloge (repos),
// tout est immédiat.
//
// Une clé vue pour la première fois part de 0 (une catégorie qui apparaît
// pousse), sauf pendant la première passe après clear(instant) : l'état
// initial d'une animation s'affiche d'emblée.
export function createTweenStore(durationMs = 600) {
    const entries = new Map();
    let duration = durationMs;
    let lastAt = -Infinity;
    let instant = true;
    const ease = (p) => 1 - (1 - p) ** 3;
    const store = {
        get(key, now) {
            const entry = entries.get(key);
            if (!entry) return undefined;
            if (!Number.isFinite(now) || !(duration > 0)) return entry.to;
            const p = Math.max(0, Math.min(1, (now - entry.at) / duration));
            return entry.from + (entry.to - entry.from) * ease(p);
        },
        // Pose la cible et renvoie la valeur à afficher à `now`.
        set(key, target, now) {
            const entry = entries.get(key);
            if (entry && entry.to === target) return store.get(key, now);
            if (!Number.isFinite(now) || instant || !(duration > 0)) {
                entries.set(key, { from: target, to: target, at: -Infinity });
                return target;
            }
            const from = entry ? store.get(key, now) : 0;
            entries.set(key, { from, to: target, at: now });
            lastAt = Math.max(lastAt, now);
            return store.get(key, now);
        },
        isActive(now) {
            return Number.isFinite(now) && now - lastAt < duration;
        },
        // Éclat d'une valeur qui vient de changer : 1 au changement, 0 une fois
        // arrivée (surbrillance des tuiles de compteurs).
        level(key, now) {
            const entry = entries.get(key);
            if (!entry || !Number.isFinite(now) || !Number.isFinite(entry.at) || !(duration > 0)) return 0;
            const p = (now - entry.at) / duration;
            return p >= 0 && p < 1 ? 1 - p : 0;
        },
        // Fin de la première passe : les clés nouvelles pousseront désormais.
        settle() {
            instant = false;
        },
        clear(nextDuration = duration) {
            entries.clear();
            duration = nextDuration;
            lastAt = -Infinity;
            instant = true;
        },
    };
    return store;
}
