// Page Statistiques : chargement des sources (trouvailles, DNF, caches posées,
// Mes poses, jeux Évolution) et des tableaux de bord.

import { syncThemeFromSettings } from './theme.js';
import { t } from './notifications.js';
import { chartSources } from './chart_spec.mjs';
import { dnfTable, evolutionTables, findsTable, ownedTable, posesTables } from './chart_sources.mjs';
import { normalizeNamesPrivacy } from './poses_names.mjs';
import { dashboardSources, defaultDocument, normalizeDocument } from './dashboard_model.mjs';
import { renderDashboard } from './stats_page_cards.js';
import { activeDashboard, datasetName, focusCacheSheet } from './stats_page_dashboard.js';
import { entryCacheCode } from './cache_sheet.mjs';
import { recoverCorruptDocument, scheduleSave } from './stats_page_save.js';
import { $, EMPTY_TABLE, PERSONAL_SOURCES, state } from './stats_page_state.js';

// ---------------------------------------------------------------------------
// Chargement
// ---------------------------------------------------------------------------

// Mémoïsée : les chargeurs qui en dépendent (le trouveur de Mes poses suit
// la confidentialité des pseudos) attendent la même promesse — une seule
// lecture, et les tables ne sont jamais construites avant les préférences.
// `force` jette la promesse mémoïsée et relance un GET (« Actualiser »).
// Une lecture en échec résout false et n'est pas gardée : l'appel suivant
// retente au lieu de garder l'échec pour toute la session.
// Résout true si CETTE lecture a réussi, false sinon.
let settingsPromise = null;
export function loadUserSettings({ force = false } = {}) {
    if (force) settingsPromise = null;
    if (!settingsPromise) {
        const promise = (async () => {
            try {
                const response = await fetch('/api/settings');
                if (!response.ok) return false;
                const settings = await response.json();
                window.userSettings = settings;
                syncThemeFromSettings(settings);
                return true;
            } catch (e) {
                console.warn('[stats] Préférences non chargées :', e?.message || e);
                return false;
            }
        })();
        settingsPromise = promise;
        promise.then((ok) => { if (!ok && settingsPromise === promise) settingsPromise = null; });
    }
    return settingsPromise;
}

async function loadTypeColors() {
    try {
        const response = await fetch('/static/json/defaultGcColors.json');
        if (response.ok) state.typeColors = await response.json();
    } catch (_) {
        state.typeColors = {};
    }
}

export async function fetchJson(url) {
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`);
    return response.json();
}

// Révision des données lues par la page : chaîne opaque (comparée, jamais
// parsée), trivial à produire côté serveur. Capturée après chaque chargement
// ou actualisation réussis ; le retour sur l'onglet la relit et la compare
// (stats_page.js › watchDataFreshness) — une différence marque les données
// périmées, sans jamais les recharger d'office. Un échec résout null : rien
// n'est changé (ni stamp, ni pastille).
export async function fetchDataRevision() {
    try {
        const body = await fetchJson('/api/stats/data_revision');
        return typeof body?.rev === 'string' && body.rev ? body.rev : null;
    } catch (_) {
        return null;
    }
}

export async function captureDataStamp() {
    const rev = await fetchDataRevision();
    if (rev) state.dataStamp = rev;
    return rev;
}

// Sources personnelles : pas de logs importés = tables vides, mais un ÉCHEC
// n'est pas un zéro — la source est marquée indisponible (sourceErrors) et le
// graphique propose une relance. Les trouvailles ont leur propre chargeur :
// une erreur de lecture n'interdit pas l'ouverture des tableaux dont les
// sources fonctionnent (Évolution notamment).
const FINDS_LOADER = { url: '/api/stats/finds', sources: ['finds'], apply: (p) => [['finds', findsTable(p)]] };
export const PERSONAL_LOADERS = [
    { url: '/api/stats/dnf', sources: ['dnf'], apply: (p) => [['dnf', dnfTable(p)]] },
    { url: '/api/stats/owned', sources: ['owned'], apply: (p) => [['owned', ownedTable(p)]] },
    { url: '/api/poses/data', sources: ['poses.received', 'poses.dnf', 'poses.favorites', 'poses.logs'],
      apply: async (p) => {
          // Le trouveur suit la confidentialité des pseudos : attendre les
          // préférences si elles chargent encore (sinon il serait en clair).
          // Lecture en échec : les sources Mes poses sont indisponibles —
          // un réglage de confidentialité ne se devine pas (« afficher »).
          if (!(await loadUserSettings())) throw new Error('préférences non chargées');
          const tables = posesTables(p, {
              privacy: normalizeNamesPrivacy(window.userSettings?.poses_names_privacy),
              hiddenLabel: t('Un visiteur'),
          });
          return [['poses.received', tables.received], ['poses.dnf', tables.dnf],
                  ['poses.favorites', tables.favorites], ['poses.logs', tables.logs]];
      } },
];
const SOURCE_LOADER = new Map([FINDS_LOADER, ...PERSONAL_LOADERS].flatMap((l) => l.sources.map((s) => [s, l])));

// Toute écriture d'une table change les données : le cache de résultats
// est invalidé via dataRev (les cartes concernées seront recalculées).
export function setTable(source, table) {
    state.tables.set(source, table);
    state.dataRev += 1;
    // Noms des caches : les tables d'une même source partagent le même
    // objet — fusionné (pas remplacé) à chaque (re)chargement réussi, car
    // Mes poses ET chaque jeu Évolution apportent les leurs. Les clés sont
    // des codes GC : une cache renommée est écrasée par sa nouvelle valeur,
    // une cache disparue ne laisse qu'une entrée jamais affichée.
    if (table.cacheNames instanceof Map && table.cacheNames !== state.cacheNamesFrom) {
        state.cacheNamesFrom = table.cacheNames;
        for (const [code, name] of table.cacheNames) state.cacheNames.set(code, name);
    }
}

export function loadPersonalLoader(loader) {
    return fetchJson(loader.url).then(async (payload) => {
        // `apply` peut être asynchrone (Mes poses attend les préférences).
        for (const [source, table] of await loader.apply(payload)) {
            setTable(source, table);
            state.sourceErrors.delete(source);
        }
    }).catch((e) => {
        console.warn('[stats] Source indisponible :', e?.message || e);
        for (const source of loader.sources) {
            setTable(source, EMPTY_TABLE);
            state.sourceErrors.add(source);
        }
    });
}

async function loadPersonalSources() {
    await Promise.all([loadPersonalLoader(FINDS_LOADER), ...PERSONAL_LOADERS.map(loadPersonalLoader)]);
}

// Recharge les sources en échec d'un graphique (bouton « Réessayer »), puis
// redessine tout : la note des données et le résumé des filtres en dépendent.
export function retrySources(spec) {
    const failed = chartSources(spec).filter((s) => state.sourceErrors.has(s));
    const loaders = [...new Set(failed.map((s) => SOURCE_LOADER.get(s)).filter(Boolean))];
    const datasets = failed.filter((s) => s.startsWith('evolution:'))
        .map((s) => s.split(':')[1]);
    // L'échec n'est pas gardé en cache : ensureEvolution relancera le GET.
    for (const id of datasets) state.evolutionLoads.delete(id);
    return Promise.all([...loaders.map(loadPersonalLoader), ...datasets.map(ensureEvolution)])
        .then(renderDashboard);
}

export async function loadDatasets() {
    try {
        state.datasets = (await fetchJson('/api/evolution/datasets')).datasets || [];
        state.datasetsFailed = false;
    } catch (_) {
        state.datasets = [];
        state.datasetsFailed = true;
    }
}

// Jeu Évolution chargé à la demande (premier affichage d'un tableau qui
// l'utilise). Un jeu supprimé (404) donne des tables vides et la mention
// « n'existe plus » ; toute autre erreur est temporaire : la source est
// marquée indisponible et la promesse n'est pas gardée — une relance repart.
export function ensureEvolution(id) {
    if (!id) return Promise.resolve();
    if (!state.evolutionLoads.has(id)) {
        state.evolutionLoads.set(id, fetchJson('/api/evolution/datasets/' + id + '/data')
            .then((payload) => {
                // Archivées sans date : même sort que sur la carte Évolution.
                const undatedMode = window.userSettings?.evolution_undated_archives;
                const { placed, archived } = evolutionTables(payload, { undatedMode });
                setTable('evolution:' + id, placed);
                setTable('evolution:' + id + ':archived', archived);
                state.sourceErrors.delete('evolution:' + id);
                state.sourceErrors.delete('evolution:' + id + ':archived');
            })
            .catch((e) => {
                const sources = ['evolution:' + id, 'evolution:' + id + ':archived'];
                if (/^HTTP 404\b/.test(e?.message || '')) {
                    state.missingDatasets.add(id);
                } else {
                    for (const source of sources) state.sourceErrors.add(source);
                    // Pas de promesse en cache : la prochaine tentative repart.
                    state.evolutionLoads.delete(id);
                }
                for (const source of sources) setTable(source, EMPTY_TABLE);
            }));
    }
    return state.evolutionLoads.get(id);
}

export const tableOf = (source) => state.tables.get(source) || EMPTY_TABLE;

// « Aujourd'hui » des calculs d'un tableau : le jour réel, sauf pour un
// tableau Évolution, dont les données s'arrêtent à l'export le plus récent
// du jeu. Ses périodes relatives (« cette année », « ce mois-ci »), la coupe
// « à date » des comparaisons et la case en cours s'y arrêtent : sans cela,
// les semaines d'après l'export comptaient pour zéro (une comparaison « à
// date » jugeait l'année en retard). Jamais après le jour réel.
export function dataToday(dashboard = activeDashboard()) {
    if (dashboard?.kind !== 'evolution' || !dashboard.dataset) return state.today;
    const snapshot = tableOf('evolution:' + dashboard.dataset).snapshotDay;
    return Number.isFinite(snapshot) ? Math.min(state.today, snapshot) : state.today;
}

// Étendue des données d'un tableau (menus de périodes) : réunion de ses
// sources.
export function dashboardExtent(dashboard = activeDashboard()) {
    const extents = dashboardSources(dashboard).map((source) => tableOf(source).extent).filter(Boolean);
    if (!extents.length) return null;
    return { first: Math.min(...extents.map((e) => e.first)), last: Math.max(...extents.map((e) => e.last)) };
}

export const dashboardTables = (dashboard = activeDashboard()) => dashboardSources(dashboard).map(tableOf);

async function loadDashboards() {
    const response = await fetch('/api/dashboards');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json();
    state.docRev = typeof body.rev === 'string' ? body.rev : null;
    state.corruptDocument = body.corrupt === true;
    state.backupAvailable = body.backup_available === true;
    return normalizeDocument(body.document);
}

function newDefaultDocument() {
    return defaultDocument({
        name: t('Mon tableau de bord'),
        titleOf: (id) => state.labels.question(id).title,
    });
}

function showSection(id) {
    for (const section of ['statsLoading', 'statsLoadError', 'statsEmptyState', 'statsDashboard']) {
        $(section).hidden = section !== id;
    }
}

export async function loadPage() {
    $('statsLoadingText').textContent = t('Chargement de vos statistiques…');
    showSection('statsLoading');
    try {
        const [, doc] = await Promise.all([loadPersonalSources(), loadDashboards(), loadTypeColors(), loadDatasets()]);
        // Empreinte des données telles que lues — relevée APRÈS les sources :
        // elle ne peut qu'être égale ou plus récente qu'elles, jamais en
        // retard (qui ferait croire à un changement inexistant).
        captureDataStamp();
        // Rien à compter nulle part : la page invite à importer — sauf si ce
        // vide vient d'un chargement en échec, qui relance plutôt qu'importer.
        const personal = PERSONAL_SOURCES.some((source) => tableOf(source).n > 0);
        if (!personal && !state.datasets.length) {
            if (state.sourceErrors.size || state.datasetsFailed) {
                $('statsLoadErrorText').textContent = state.sourceErrors.has('finds')
                    ? t("Vos trouvailles n'ont pas pu être chargées.")
                    : t("Vos jeux Évolution n'ont pas pu être chargés.");
                showSection('statsLoadError');
            } else {
                showSection('statsEmptyState');
            }
            return;
        }
        state.doc = doc;
        if (!state.doc && state.corruptDocument) {
            state.doc = await recoverCorruptDocument();
        }
        if (!state.doc) {
            // Première visite (ou fichier corrompu abandonné) : un tableau
            // de bord prêt à lire, enregistré tout de suite pour qu'il
            // survive au rechargement.
            state.doc = newDefaultDocument();
            scheduleSave({ immediate: true });
        }
        // Lien d'entrée « ?cache=GCXXXX » (bulle d'une cache de la carte Mes
        // poses) : la fiche de cette cache. Le paramètre est retiré de
        // l'adresse — un rechargement ne refait pas le changement.
        const entryCode = entryCacheCode(window.location.search);
        if (entryCode) {
            if (focusCacheSheet(entryCode)) scheduleSave({ immediate: true });
            const url = new URL(window.location.href);
            url.searchParams.delete('cache');
            window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
        }
        const { dataset } = activeDashboard();
        if (dataset) {
            // Premier appel après le démarrage : le serveur prépare le jeu
            // (~3 s pour un jeu national) — dire ce qui se passe.
            $('statsLoadingText').textContent = t('Chargement du jeu Évolution « ${name} »…', { name: datasetName(dataset) });
            await ensureEvolution(dataset);
        }
        state.ready = true;
        showSection('statsDashboard');
        renderDashboard();
    } catch (e) {
        console.error('[stats] Chargement impossible :', e);
        $('statsLoadErrorText').textContent = t("Les statistiques n'ont pas pu être chargées.");
        showSection('statsLoadError');
    }
}

