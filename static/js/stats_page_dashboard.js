// Page Statistiques : tableau de bord actif — barre, menus de périodes,
// plusieurs tableaux, actualisation, filtres, renommer.

import { showActionToast, showConfirmation, showError, showToast, t } from './notifications.js';
import { getBsModal, hideBsModal } from './ui_bootstrap.js';
import { findsTable } from './chart_sources.mjs';
import { filterMask } from './chart_query.mjs';
import { activeFilterCount, describeFilters } from './chart_filters.mjs';
import { readFilterForm, renderFilterForm } from './stats_filters_ui.js';
import { filtersFromMapSelection } from './chart_map_link.mjs';
import { normalizePeriod, periodAcceptsUpTo, periodIsMultiple, withUpTo } from './chart_spec.mjs';
import { expandPeriods } from './chart_periods.mjs';
import { isImageSpec } from './image_tile.mjs';
import { UNDATED_VISIBLE_DAYS } from './evolution_timeline.mjs';
import {
    dashboardFilters, dashboardSources, defaultDashboard, duplicateDashboard, effectiveQueryOptions, exportDashboard,
    focusCaches, importDashboard, MAX_DASHBOARDS, periodChoices, periodOfValue, periodValue,
} from './dashboard_model.mjs';
import { download, fileSafe } from './stats_page_card_actions.js';
import { menuButton, renderAllCharts, renderDashboard } from './stats_page_cards.js';
import {
    captureDataStamp, dashboardExtent, dashboardTables, dataToday, ensureEvolution, fetchJson, loadDatasets,
    loadPersonalLoader, loadUserSettings, PERSONAL_LOADERS, setTable, tableOf,
} from './stats_page_data.js';
import { copyDashboardImage, saveDashboardImage } from './stats_page_exports.js';
import { openCopies } from './stats_page_copies.js';
import { scheduleSave } from './stats_page_save.js';
import { $, state } from './stats_page_state.js';
import {
    EXPORT_BACKGROUNDS, exportBackground, renderColorsPanel, setExportBackground,
} from './stats_page_themes.js';
import { openDashboardVideo } from './stats_page_video.js';
import { renderCacheSheet, setCacheSheetSeveral } from './stats_page_cache_sheet.js';
import { cacheSheetChoices, latestCache, sheetDashboardFor } from './cache_sheet.mjs';

// ---------------------------------------------------------------------------
// Tableau de bord
// ---------------------------------------------------------------------------

export function activeDashboard() {
    return state.doc.dashboards.find((d) => d.id === state.doc.active) || state.doc.dashboards[0];
}

export function attributeName(key) {
    const attr = (tableOf('finds').dicts.attribute || []).find((a) => a.key === key);
    return attr ? attr.name : key;
}

export function datasetName(id) {
    return state.datasets.find((d) => d.id === id)?.name || t('Jeu ${id}', { id });
}

// Titre d'un graphique ; une image sans légende s'appelle « Image »
// (listes, confirmations, écrans de la vidéo).
export function chartTitle(spec) {
    return spec.title || (isImageSpec(spec) ? t('Image') : state.labels.defaultTitle(spec));
}

// Menu de périodes. `choices` : la liste proposée ; `inherit` ajoute
// « Période du tableau de bord » (valeur vide). « Depuis le début » n'est
// pas dans le menu (case à part, `syncUpToSwitch`) : la période y est
// choisie sans lui.
export function fillPeriodSelect(select, period, { inherit = false, choices = null } = {}) {
    const current = withUpTo(period, false);
    const list = choices || periodChoices(dashboardExtent(), dataToday());
    select.replaceChildren();
    // La période du tableau nommée dans l'option héritée (« Toute la
    // période (tableau de bord) ») : sans elle, il fallait fermer l'éditeur
    // pour savoir laquelle c'était. La période d'abord, la provenance en
    // suffixe : le select fermé coupe la fin du texte quand il manque de
    // place — la partie constante est la moins informative (et, à fenêtre
    // étroite, le nom de la période reste lisible même si la parenthèse
    // est coupée).
    if (inherit) {
        const named = state.labels.periodChoiceLabel(activeDashboard().period);
        select.append(new Option(t('${period} (tableau de bord)', { period: named }), ''));
    }
    const values = new Set();
    for (const period of list) {
        const value = periodValue(period);
        values.add(value);
        select.append(new Option(state.labels.periodChoiceLabel(period), value));
    }
    // Période posée ailleurs (question, import) absente de la liste.
    const currentValue = periodValue(current);
    if (current && !values.has(currentValue)) {
        select.append(new Option(state.labels.periodChoiceLabel(current), currentValue));
    }
    // En fin de liste : composer une période « du … au … » à la demande.
    select.append(new Option(t('Personnalisée…'), 'custom'));
    select.value = currentValue;
    select.dataset.applied = currentValue;
}

// « Personnalisée… » choisi dans un menu de périodes : ouvre le sélecteur de
// bornes. La cible est mémorisée ; à la fermeture sans choix, le menu revient
// à la valeur appliquée. Renvoie true quand le menu demandait une plage.
export function pickRangeIfCustom(select) {
    if (select?.value !== 'custom') return false;
    state.rangeTarget = select;
    const current = periodOfValue(select.dataset.applied || '');
    $('statsRangeFrom').value = current?.kind === 'range' ? current.from : '';
    $('statsRangeTo').value = current?.kind === 'range' ? current.to : '';
    getBsModal('statsRangeModal').show();
    return true;
}

// Bornes choisies : la plage devient une vraie option du menu d'origine,
// dont le « change » repart avec une valeur réelle.
export function submitRangePick(event) {
    event.preventDefault();
    const select = state.rangeTarget;
    const period = normalizePeriod({ kind: 'range', from: $('statsRangeFrom').value, to: $('statsRangeTo').value });
    if (!select || !period) return;
    const value = periodValue(period);
    if (![...select.options].some((option) => option.value === value)) {
        // Juste avant « Personnalisée… », qui reste en fin de liste.
        select.add(new Option(state.labels.periodChoiceLabel(period), value), select.options.length - 1);
    }
    select.value = value;
    select.dataset.applied = value;
    hideBsModal('statsRangeModal');
    select.dispatchEvent(new Event('change'));
}

// Fenêtre refermée sans choix : le menu ne reste pas sur « Personnalisée… ».
export function releaseRangePick() {
    const select = state.rangeTarget;
    if (select && select.value === 'custom') select.value = select.dataset.applied || '';
    state.rangeTarget = null;
}

// Case « Depuis le début » d'un menu de périodes : visible quand la période
// choisie a une fin propre (une année, un mois, cette année…), décochée
// sinon (« Toute la période » ne la garde pas en réserve).
export function syncUpToSwitch(row, input, period, on) {
    const accepts = periodAcceptsUpTo(period);
    row.hidden = !accepts;
    input.checked = accepts && Boolean(on);
}

// Pastille d'un graphique qui a ses propres périodes ou en compare
// plusieurs, nommées par ce qu'elles couvrent : « 2026 vs 2025 » plutôt que
// « Cette année · La période précédente », « 2013 – 2026 » plutôt que
// « Toute la période ».
// Comptées sur les périodes RÉSOLUES : « la période précédente » de « Toute
// la période » n'existe pas — huit lignes dont sept vides affichaient
// « 8 périodes » au-dessus d'un seul chiffre.
export function periodsBadge(spec, dashboard = activeDashboard()) {
    if (!Array.isArray(spec.periods)) return '';
    const span = allPeriodSpan(state.results.get(spec.id)?.result, dashboard);
    const names = resolvedPeriodNames(spec, dashboard, span)
        || spec.periods.map((p) => state.labels.periodShownLabel(p, span));
    if (names.length > 2) return t('${n} périodes', { n: names.length });
    return names.length === 2 ? t('${a} vs ${b}', { a: names[0], b: names[1] }) : names.join(' · ');
}

// Noms des périodes résolues comme le fait le moteur (expandPeriods) — la
// pastille est posée avant le calcul du graphique ; une période qui ne
// donne rien (précédente de « Toute la période ») n'est pas nommée. null :
// une règle qui donne plusieurs entrées (chaque année, moments clés) garde
// son nom, ou rien de résolu.
function resolvedPeriodNames(spec, dashboard, span) {
    const { periods } = effectiveQueryOptions(spec, dashboard);
    if (periods.some((p) => periodIsMultiple(p) || p.kind === 'moments')) return null;
    const extent = span ? { first: span.from, last: span.to } : null;
    const { periods: entries } = expandPeriods(periods, { extent, today: dataToday(dashboard), max: Infinity });
    if (!entries.length) return null;
    // « Depuis le début » choisi au menu se nomme par sa fin, déjà précise
    // (« Jusqu'à aujourd'hui », « Jusqu'à fin 2024 ») ; celle qu'en hérite
    // « la période précédente », par sa fin résolue.
    return entries.map((entry) => (entry.period.upTo || entry.as.kind === 'all'
        ? state.labels.periodShownLabel(entry.period, span)
        : state.labels.periodLabel(entry)));
}

// Jours couverts par « Toute la période » : ceux de l'entrée déployée du
// résultat (les sources propres du graphique), sinon l'étendue des données
// du tableau — résultat pas encore calculé.
export function allPeriodSpan(result, dashboard = activeDashboard()) {
    const entry = result?.periods?.find((e) => e.as?.kind === 'all');
    if (entry) return { from: entry.from, to: entry.fullTo ?? entry.to };
    const extent = dashboardExtent(dashboard);
    return extent ? { from: extent.first, to: extent.last } : null;
}

// Période du tableau telle qu'affichée (vidéo, présentation, image) :
// « 2012 – 2026 » plutôt que « Toute la période ».
export function dashboardPeriodLabel(dashboard = activeDashboard()) {
    return state.labels.periodShownLabel(dashboard.period, allPeriodSpan(null, dashboard));
}

export function renderToolbar() {
    const dashboard = activeDashboard();
    $('statsDashboardName').textContent = dashboard.name || t('Mon tableau de bord');
    $('statsDashboardHeading').textContent = $('statsDashboardName').textContent;
    // Plusieurs tableaux : le titre dit qu'il y en a d'autres à ouvrir.
    const count = state.doc.dashboards.length;
    $('statsDashboardCount').hidden = count < 2;
    $('statsDashboardCount').textContent = count < 2 ? '' : t('${n} tableaux', { n: count });
    const kind = $('statsDashboardKind');
    kind.hidden = dashboard.kind !== 'evolution';
    kind.textContent = dashboard.kind === 'evolution' ? t('Évolution · ${name}', { name: datasetName(dashboard.dataset) }) : '';
    renderDashboardMenu();
    fillPeriodSelect($('statsGlobalPeriod'), dashboard.period);
    syncUpToSwitch($('statsGlobalUpToRow'), $('statsGlobalUpTo'), dashboard.period, dashboard.period?.upTo);
    $('statsDataNote').textContent = dataNote(dashboard);
    renderFiltersSummary(dashboard);
    renderCacheSheet(dashboard, onCacheSheetChange);
    renderColorsPanel();
}

// Fiche d'une cache : nouvelle sélection (déjà écrite dans le tableau).
function onCacheSheetChange() {
    scheduleSave({ immediate: true });
    renderToolbar();
    renderAllCharts();
}

// Montre une cache dans la fiche : celle du tableau actif s'il en est une,
// sinon la première du document, sinon une fiche créée (comme « Une de mes
// caches »). La fiche passe sur cette seule cache et devient active.
// Document modifié en mémoire, ni enregistré ni dessiné ; false si aucune
// fiche ne peut être créée (nombre de tableaux au maximum).
export function focusCacheSheet(code) {
    let sheet = sheetDashboardFor(state.doc);
    if (!sheet) {
        if (state.doc.dashboards.length >= MAX_DASHBOARDS) {
            showError(t('Vous avez déjà ${n} tableaux de bord : supprimez-en un pour ouvrir la fiche d’une cache.', { n: MAX_DASHBOARDS }));
            return false;
        }
        sheet = defaultDashboard({
            name: t('Fiche d’une cache'),
            template: 'cache',
            caches: [code],
            titleOf: (id) => state.labels.question(id).title,
        });
        state.doc.dashboards.push(sheet);
    } else {
        sheet.focus = { caches: [code] };
    }
    setCacheSheetSeveral(sheet.id, false);
    state.doc.active = sheet.id;
    // Une cache absente des données (pas dans les logs importés) : la fiche
    // est vide, autant le dire.
    if (!state.cacheNames.has(code) && !state.sourceErrors.has('poses.logs')) {
        showToast(t('La cache ${code} ne fait pas partie des caches posées dont les logs sont importés.', { code }), 'warning');
    }
    return true;
}

// Depuis un graphique « par cache » : la fiche de la cache cliquée, avec
// « Annuler » pour revenir au tableau d'avant (tableaux et actif rendus).
export async function openCacheSheet(code) {
    const before = { dashboards: structuredClone(state.doc.dashboards), active: state.doc.active };
    if (!focusCacheSheet(code)) return;
    scheduleSave({ immediate: true });
    renderDashboard();
    showActionToast(t('Fiche de « ${name} » ouverte.', { name: state.labels.cacheLabel(code) }), {
        label: t('Annuler'),
        onClick: async () => {
            state.doc.dashboards = before.dashboards;
            state.doc.active = before.active;
            scheduleSave({ immediate: true });
            await ensureEvolution(activeDashboard().dataset);
            renderDashboard();
        },
    });
}

// Ce que contient le tableau : « 6 trouvailles · 2 DNF · 12 trouvailles
// reçues » ou, pour un jeu Évolution, ses publications et archivages.
export function dataNote(dashboard) {
    const nf = new Intl.NumberFormat(state.labels.locale);
    const parts = [];
    let main;
    if (dashboard.kind === 'evolution') {
        if (state.missingDatasets.has(dashboard.dataset)) return t("Ce jeu Évolution n'existe plus.");
        // Jeu en erreur : pas de comptes nuls trompeurs, l'état suffit.
        if (state.sourceErrors.has('evolution:' + dashboard.dataset)) {
            return t('Jeu « ${name} » : données indisponibles', { name: datasetName(dashboard.dataset) });
        }
        main = tableOf('evolution:' + dashboard.dataset);
        // Date de l'export le plus récent : le « présent » du jeu
        // (dataToday). Antérieure à aujourd'hui, elle borne les périodes en
        // cours — à dire, sinon « cette année » semble s'arrêter sans raison.
        if (Number.isFinite(main.snapshotDay)) {
            const date = new Intl.DateTimeFormat(state.labels.locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
                .format(new Date(main.snapshotDay * 86400000));
            parts.push(main.snapshotDay < state.today
                ? t("Données au ${date} (dernier export) : les périodes en cours s'arrêtent là", { date })
                : t('Données au ${date} (dernier export)', { date }));
        }
        parts.push(t('${n} caches publiées', { n: nf.format(main.n) }));
        // Jeu importé avant la prise en compte des relevés de l'export
        // (favoris, trouvailles, altitude, Premium, défi) : le dire, sinon
        // leurs graphiques semblent vides sans raison.
        if (main.extras === 0 && main.n) {
            parts.push(t("Favoris, trouvailles, altitude, Premium : réimportez vos exports pour les obtenir"));
        }
        parts.push(t('${n} archivages datés', { n: nf.format(tableOf('evolution:' + dashboard.dataset + ':archived').n) }));
        // Archivées sans date : le réglage de la carte Évolution s'applique,
        // la note dit lequel (sinon les totaux semblent faux).
        const undatedArchived = main.undatedArchived || 0;
        if (undatedArchived) {
            const n = nf.format(undatedArchived);
            const days = UNDATED_VISIBLE_DAYS;
            const one = undatedArchived === 1;
            const text = {
                hide: () => (one ? t('1 archivée sans date, non comptée') : t('${n} archivées sans date, non comptées', { n })),
                keep: () => (one ? t('1 archivée sans date, comptée active') : t('${n} archivées sans date, comptées actives', { n })),
                expire: () => (one
                    ? t('1 archivée sans date, retirée ${days} jours après sa publication', { days })
                    : t('${n} archivées sans date, retirées ${days} jours après leur publication', { n, days })),
            }[main.undatedMode];
            if (text) parts.push(text());
        }
    } else if (focusCaches(dashboard).length) {
        // Fiche d'une cache : ce que reçoit la cache choisie (ou le groupe).
        const filters = dashboardFilters(dashboard);
        const kept = (source) => filterMask(tableOf(source), filters).reduce((sum, v) => sum + v, 0);
        parts.push(t('${n} trouvailles reçues', { n: nf.format(kept('poses.received')) }));
        parts.push(t('${n} logs', { n: nf.format(kept('poses.logs')) }));
    } else {
        main = tableOf('finds');
        parts.push(t('${n} trouvailles', { n: nf.format(main.n) }));
        const others = [
            ['dnf', (n) => t('${n} DNF', { n })],
            ['owned', (n) => t('${n} caches posées', { n })],
            ['poses.received', (n) => t('${n} trouvailles reçues', { n })],
        ];
        for (const [source, text] of others) {
            const n = tableOf(source).n;
            if (n) parts.push(text(nf.format(n)));
        }
    }
    if (main && activeFilterCount(dashboard.filters)) {
        const kept = filterMask(main, dashboard.filters).reduce((sum, v) => sum + v, 0);
        parts.push(t('${n} avec les filtres', { n: nf.format(kept) }));
    }
    const undated = tableOf('finds').undated;
    if (main && dashboard.kind !== 'evolution' && undated) {
        parts.push(t('${n} sans date de trouvaille, non comptées', { n: nf.format(undated) }));
    }
    // Sources dont le chargement a échoué : signalées, pas confondues avec 0.
    const failed = dashboardSources(dashboard).filter((s) => state.sourceErrors.has(s));
    if (failed.length) {
        const names = [...new Set(failed.map((s) => s.startsWith('evolution:')
            ? t('Jeu « ${name} »', { name: datasetName(s.split(':')[1]) })
            : state.labels.sourceLabel(s)))];
        parts.push(t('${names} : données indisponibles', { names: names.join(', ') }));
    }
    return parts.join(' · ');
}

// ----- Plusieurs tableaux de bord

function renderDashboardMenu() {
    const menu = $('statsDashboardMenu');
    menu.replaceChildren();
    for (const dashboard of state.doc.dashboards) {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dropdown-item' + (dashboard.id === state.doc.active ? ' active' : '');
        button.dataset.dashboardId = dashboard.id;
        const icon = document.createElement('i');
        icon.className = 'ti ' + (dashboard.kind === 'evolution' ? 'ti-stack' : 'ti-layout-dashboard') + ' me-2';
        icon.setAttribute('aria-hidden', 'true');
        button.append(icon, document.createTextNode(dashboard.name || t('Mon tableau de bord')));
        if (dashboard.id === state.doc.active) button.setAttribute('aria-current', 'true');
        li.append(button);
        menu.append(li);
    }
    const divider = document.createElement('li');
    divider.innerHTML = '<hr class="dropdown-divider">';
    menu.append(divider);
    const full = state.doc.dashboards.length >= MAX_DASHBOARDS;
    menu.append(menuButton('new-dashboard', 'ti-plus', t('Nouveau tableau de bord…'), { disabled: full }));
    menu.append(menuButton('duplicate-dashboard', 'ti-copy', t('Dupliquer ce tableau de bord'), { disabled: full }));
    // Fichiers : importer et exporter côte à côte (l'export reste aussi dans
    // le menu « Exporter », avec les autres sorties).
    const fileDivider = document.createElement('li');
    fileDivider.innerHTML = '<hr class="dropdown-divider">';
    menu.append(fileDivider);
    menu.append(menuButton('import-dashboard', 'ti-file-import', t('Importer un tableau de bord…'), { disabled: full }));
    menu.append(menuButton('export-dashboard', 'ti-file-export', t('Exporter ce tableau de bord (fichier)')));
    // Filet des copies datées (dashboards-history/) : toujours proposé —
    // pas de pré-chargement, la fenêtre dira « Aucune copie » si besoin.
    menu.append(menuButton('restore-copies', 'ti-restore', t('Restaurer une copie…')));
    const dangerDivider = document.createElement('li');
    dangerDivider.innerHTML = '<hr class="dropdown-divider">';
    menu.append(dangerDivider);
    menu.append(menuButton('delete-dashboard', 'ti-trash', t('Supprimer ce tableau de bord'),
        { danger: true, disabled: state.doc.dashboards.length < 2 }));

    // Sorties du tableau actif : menu « Exporter » de la barre d'outils.
    const share = $('statsShareMenu');
    share.replaceChildren();
    share.append(menuButton('print-dashboard', 'ti-printer', t('Imprimer')));
    const noCards = !activeDashboard().items.length;
    // La raison du grisage va en bulle du <li> (un bouton disabled n'en
    // montre pas) — même chaîne que l'état vide du tableau.
    const emptyHint = noCards ? t('Ce tableau de bord est vide.') : '';
    share.append(menuButton('image-dashboard', 'ti-photo', t('Enregistrer le tableau en image (PNG)'), { disabled: noCards, title: emptyHint }));
    share.append(menuButton('copy-image-dashboard', 'ti-copy', t("Copier l'image du tableau"), { disabled: noCards, title: emptyHint }));
    share.append(menuButton('video-dashboard', 'ti-movie', t('Créer la vidéo du tableau…'), { disabled: noCards, title: emptyHint }));
    const shareDivider = document.createElement('li');
    shareDivider.innerHTML = '<hr class="dropdown-divider">';
    share.append(shareDivider);
    share.append(menuButton('export-dashboard', 'ti-file-export', t('Exporter ce tableau de bord (fichier)')));
    renderExportBackgroundChoice(share);
}

// Fond des images et des vidéos (stats_page_themes.js › exportBackground) :
// trois choix exclusifs, le courant coché. L'impression reste sur fond clair.
const EXPORT_BACKGROUND_LABELS = {
    screen: () => t("Comme l'écran"),
    light: () => t('Clair'),
    dark: () => t('Sombre'),
};

function renderExportBackgroundChoice(menu) {
    const divider = document.createElement('li');
    divider.innerHTML = '<hr class="dropdown-divider">';
    const header = document.createElement('li');
    const title = document.createElement('h6');
    title.className = 'dropdown-header';
    title.textContent = t('Fond des images et des vidéos');
    header.append(title);
    menu.append(divider, header);
    const current = exportBackground();
    for (const value of EXPORT_BACKGROUNDS) {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dropdown-item';
        button.dataset.action = 'export-background';
        button.dataset.value = value;
        button.setAttribute('role', 'menuitemradio');
        button.setAttribute('aria-checked', String(value === current));
        const icon = document.createElement('i');
        icon.className = 'ti ti-check me-2';
        icon.setAttribute('aria-hidden', 'true');
        if (value !== current) icon.style.visibility = 'hidden';
        button.append(icon, document.createTextNode(EXPORT_BACKGROUND_LABELS[value]()));
        li.append(button);
        menu.append(li);
    }
}

function duplicateActiveDashboard() {
    if (state.doc.dashboards.length >= MAX_DASHBOARDS) return;
    const source = activeDashboard();
    const copy = duplicateDashboard(source, { name: t('${name} (copie)', { name: source.name }) });
    state.doc.dashboards.push(copy);
    state.doc.active = copy.id;
    scheduleSave({ immediate: true });
    renderDashboard();
}

// Fichier d'un tableau de bord, à partager : sans identifiants ; un tableau
// Évolution emporte le NOM de son jeu.
function exportActiveDashboard() {
    const dashboard = activeDashboard();
    const file = exportDashboard(dashboard, {
        datasetName: dashboard.kind === 'evolution' ? datasetName(dashboard.dataset) : null,
        themes: state.doc.themes,
    });
    download(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }),
        fileSafe(dashboard.name || t('Mon tableau de bord')) + '.json');
}

const IMPORT_ERRORS = {
    'not-a-dashboard': () => t("Ce fichier n'est pas un tableau de bord MyGCFlow."),
    'unknown-version': () => t('Ce tableau de bord vient d\'une version plus récente de MyGCFlow.'),
    'no-dataset': () => t("Ce tableau de bord porte sur une zone Évolution : importez d'abord un jeu sur la page Évolution."),
};

export async function importDashboardFile(file) {
    let raw;
    try {
        raw = JSON.parse(await file.text());
    } catch (_) {
        showError(IMPORT_ERRORS['not-a-dashboard'](), t('Importer un tableau de bord'));
        return;
    }
    if (state.doc.dashboards.length >= MAX_DASHBOARDS) return;
    const { dashboard, themes, warning, error } = importDashboard(raw, {
        datasets: state.datasets,
        defaultName: t('Mon tableau de bord'),
        themes: state.doc.themes,
        themeName: t('Thème importé'),
    });
    if (error) {
        showError(IMPORT_ERRORS[error](), t('Importer un tableau de bord'));
        return;
    }
    // Thème personnel reçu avec le tableau : rejoint « Mes thèmes ».
    state.doc.themes = themes;
    state.doc.dashboards.push(dashboard);
    state.doc.active = dashboard.id;
    scheduleSave({ immediate: true });
    await ensureEvolution(dashboard.dataset);
    renderDashboard();
    if (warning === 'dataset-guessed') {
        showToast(t('Jeu Évolution d\'origine introuvable : le tableau porte sur « ${name} ».', { name: datasetName(dashboard.dataset) }),
            'warning', t('Importer un tableau de bord'));
    } else {
        showToast(t('Tableau de bord « ${name} » importé.', { name: dashboard.name }), 'success');
    }
}

async function switchDashboard(id) {
    if (!state.doc.dashboards.some((d) => d.id === id) || id === state.doc.active) return;
    state.doc.active = id;
    scheduleSave({ immediate: true });
    const { dataset } = activeDashboard();
    if (dataset) {
        await whileBusy(t('Chargement du jeu Évolution « ${name} »…', { name: datasetName(dataset) }),
            () => ensureEvolution(dataset));
        // Un autre tableau a été choisi pendant l'attente : il se dessinera
        // lui-même.
        if (state.doc.active !== id) return;
    }
    renderDashboard();
}

// Attente visible (changement de tableau, actualisation) : rien sous
// BUSY_DELAY_MS — un passage instantané ne clignote pas —, puis un message
// et la grille atténuée (non cliquable : elle montre encore l'ancien état).
const BUSY_DELAY_MS = 200;

async function whileBusy(text, work) {
    state.busy += 1;
    const timer = setTimeout(() => {
        $('statsBusyText').textContent = text;
        $('statsBusy').hidden = false;
        $('statsGrid').classList.add('is-busy');
        $('statsGrid').setAttribute('aria-busy', 'true');
    }, BUSY_DELAY_MS);
    try {
        return await work();
    } finally {
        clearTimeout(timer);
        state.busy -= 1;
        if (!state.busy) {
            $('statsBusy').hidden = true;
            $('statsGrid').classList.remove('is-busy');
            $('statsGrid').removeAttribute('aria-busy');
        }
    }
}

// Pastille « données périmées » sur « Actualiser » : posée quand la révision
// relevée au retour sur l'onglet diffère de celle du chargement (stats_page.js
// › watchDataFreshness), retirée par une actualisation réussie. Bulle et nom
// accessible adaptés — le point orange seul ne dit rien au lecteur d'écran.
export function markDataStale() {
    if (state.staleData) return;
    state.staleData = true;
    const button = $('btnStatsRefresh');
    $('statsStaleDot').hidden = false;
    const label = t('Actualiser les données (nouvelles données disponibles)');
    button.title = label;
    button.setAttribute('aria-label', label);
}

export function clearDataStale() {
    if (!state.staleData) return;
    state.staleData = false;
    const button = $('btnStatsRefresh');
    $('statsStaleDot').hidden = true;
    const label = t('Actualiser les données');
    button.title = label;
    button.setAttribute('aria-label', label);
}

// « Actualiser » : relit toutes les sources sans recharger la page (un
// import fait sur la carte entre-temps). Les trouvailles et les jeux
// Évolution répondent 304 s'ils n'ont pas bougé. Un échec des trouvailles
// garde les données affichées ; les autres sources suivent la règle
// habituelle (échec = indisponible, pas zéro).
export async function refreshData() {
    const button = $('btnStatsRefresh');
    if (button.disabled || !state.ready) return;
    button.disabled = true;
    button.classList.add('is-running');
    try {
        await whileBusy(t('Actualisation des données…'), async () => {
            // Jeux Évolution : tous à relire, l'actif tout de suite, les
            // autres au prochain passage sur leur tableau. Les préférences
            // sont relues avant (forcée : la promesse mémoïsée du démarrage
            // est jetée) : le sort des archivées sans date et la
            // confidentialité des pseudos ont pu changer entre-temps.
            const settings = loadUserSettings({ force: true });
            state.evolutionLoads.clear();
            state.missingDatasets.clear();
            const [finds] = await Promise.all([
                fetchJson('/api/stats/finds').then(findsTable),
                ...PERSONAL_LOADERS.map(loadPersonalLoader),
                loadDatasets(),
                settings,
            ]);
            setTable('finds', finds);
            state.sourceErrors.delete('finds');
            await ensureEvolution(activeDashboard().dataset);
        });
        renderDashboard();
        // Les données affichées sont à jour : nouvelle empreinte, pastille
        // « périmé » retirée (une empreinte illisible garde l'ancienne — la
        // prochaine vérification reposerait la pastille si besoin).
        await captureDataStamp();
        clearDataStale();
        showToast(t('Données actualisées.'), 'success');
    } catch (e) {
        console.warn('[stats] Actualisation impossible :', e?.message || e);
        renderDashboard();
        showError(t("Les données n'ont pas pu être relues : les précédentes restent affichées."), t('Actualiser les données'));
    } finally {
        button.disabled = false;
        button.classList.remove('is-running');
    }
}

export function onDashboardMenuClick(event) {
    const pick = event.target.closest('[data-dashboard-id]');
    if (pick) {
        switchDashboard(pick.dataset.dashboardId);
        return;
    }
    const button = event.target.closest('[data-action]');
    const action = button?.dataset.action;
    if (action === 'export-background') {
        setExportBackground(button.dataset.value);
        renderDashboardMenu();
        return;
    }
    if (action === 'new-dashboard') openNewDashboard();
    if (action === 'duplicate-dashboard') duplicateActiveDashboard();
    if (action === 'export-dashboard') exportActiveDashboard();
    if (action === 'import-dashboard') $('statsImportInput').click();
    if (action === 'print-dashboard') window.print();
    if (action === 'image-dashboard') saveDashboardImage();
    if (action === 'copy-image-dashboard') copyDashboardImage();
    if (action === 'video-dashboard') openDashboardVideo();
    if (action === 'restore-copies') openCopies();
    if (action === 'delete-dashboard') deleteDashboard();
}

export function syncNewDashboardForm() {
    const evolution = $('statsNewKindEvolution').checked;
    const hasDatasets = state.datasets.length > 0;
    $('statsNewDatasetRow').hidden = !evolution || !hasDatasets;
    $('statsNewNoDataset').hidden = !evolution || hasDatasets;
    $('btnStatsNewDashboardCreate').disabled = evolution && !hasDatasets;
    const name = $('statsNewName');
    // Nom proposé tant que l'utilisateur n'a pas écrit le sien.
    if (!name.dataset.touched) {
        if (evolution && hasDatasets) name.value = datasetName(Number($('statsNewDataset').value));
        else if ($('statsNewKindCache').checked) name.value = t('Fiche d’une cache');
        else name.value = $('statsNewKindPoses').checked ? t('Mes poses') : t('Mon tableau de bord');
    }
}

function openNewDashboard() {
    $('statsNewDataset').replaceChildren(...state.datasets.map((d) => new Option(d.name, String(d.id))));
    // Fiche d'une cache : seulement avec des caches posées dont on a les logs.
    const caches = cacheSheetChoices(tableOf('poses.logs')).length > 0;
    $('statsNewKindCache').disabled = !caches;
    $('statsNewKindCacheEmpty').hidden = caches;
    $('statsNewKindPersonal').checked = true;
    $('statsNewWithCharts').checked = true;
    delete $('statsNewName').dataset.touched;
    syncNewDashboardForm();
    getBsModal('statsNewDashboardModal')?.show();
}

export async function submitNewDashboard(event) {
    event.preventDefault();
    const evolution = $('statsNewKindEvolution').checked;
    const dataset = evolution ? Number($('statsNewDataset').value) : null;
    if (evolution && !dataset) return;
    const name = Array.from($('statsNewName').value.replace(/[\r\n\t]+/g, ' ').trim()).slice(0, 60).join('');
    const sheet = $('statsNewKindCache').checked;
    const latest = sheet ? latestCache(tableOf('poses.logs')) : null;
    const dashboard = defaultDashboard({
        name: name || t('Mon tableau de bord'),
        kind: evolution ? 'evolution' : 'personal',
        dataset,
        withCharts: $('statsNewWithCharts').checked,
        // « Mes caches posées » : un tableau personnel, d'autres graphiques
        // de départ. « Une de mes caches » : la fiche, ouverte sur la cache
        // du log le plus récent (le sélecteur de la barre en change).
        template: sheet ? 'cache' : ($('statsNewKindPoses').checked ? 'poses' : null),
        caches: latest ? [latest] : [],
        titleOf: (id) => state.labels.question(id).title,
    });
    state.doc.dashboards.push(dashboard);
    state.doc.active = dashboard.id;
    scheduleSave({ immediate: true });
    hideBsModal('statsNewDashboardModal');
    await ensureEvolution(dataset);
    renderDashboard();
}

function deleteDashboard() {
    if (state.doc.dashboards.length < 2) return;
    const dashboard = activeDashboard();
    showConfirmation(
        t('Supprimer le tableau de bord « ${name} » et ses graphiques ?', { name: dashboard.name }),
        t('Supprimer'),
        async () => {
            const index = state.doc.dashboards.findIndex((d) => d.id === dashboard.id);
            if (index < 0) return;
            // Annulable un seul niveau, comme les cartes (withUndo) : le
            // tableau et sa place sont capturés avant la mutation, « Annuler »
            // du toast les remet exactement — actif compris (la suppression
            // recale sur le premier tableau, l'annulation revient à l'avant).
            const before = { dashboard: structuredClone(dashboard), index, active: state.doc.active };
            state.doc.dashboards.splice(index, 1);
            state.doc.active = state.doc.dashboards[0].id;
            scheduleSave({ immediate: true });
            await ensureEvolution(activeDashboard().dataset);
            renderDashboard();
            showActionToast(t('Tableau de bord « ${name} » supprimé.', { name: dashboard.name }), {
                label: t('Annuler'),
                onClick: () => {
                    // Un tableau du même id recréé entre-temps (peu
                    // probable, les ids sont uniques) : ne pas le doubler.
                    if (state.doc.dashboards.some((d) => d.id === before.dashboard.id)) return;
                    state.doc.dashboards.splice(
                        Math.min(before.index, state.doc.dashboards.length), 0, structuredClone(before.dashboard));
                    state.doc.active = before.active;
                    scheduleSave({ immediate: true });
                    // Pas d'ensureEvolution ici : le tableau restauré était
                    // actif avant sa suppression, ses tables sont mémoïsées.
                    renderDashboard();
                },
            });
        },
        null,
        { danger: true, confirmText: t('Supprimer') },
    );
}

export const filterValueLabel = (field, value) => state.labels.filterValue(field, value, { attributeName });

// Pastilles des filtres du tableau de bord : « Type de cache : … » ×.
function renderFiltersSummary(dashboard) {
    const count = activeFilterCount(dashboard.filters);
    const badge = $('statsFiltersCount');
    badge.hidden = !count;
    badge.textContent = String(count);
    const summary = $('statsFiltersSummary');
    summary.replaceChildren();
    summary.hidden = !count;
    for (const { field, values } of describeFilters(dashboard.filters, filterValueLabel)) {
        const chip = document.createElement('span');
        chip.className = 'stats-filter-chip';
        const text = document.createElement('span');
        text.textContent = state.labels.filterField(field) + ' : ' + values.join(', ');
        text.title = text.textContent;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.dataset.removeFilter = field;
        remove.setAttribute('aria-label', t('Retirer le filtre ${field}', { field: state.labels.filterField(field) }));
        remove.innerHTML = '<i class="ti ti-x" aria-hidden="true"></i>';
        chip.append(text, remove);
        summary.append(chip);
    }
}

export function onFiltersSummaryClick(event) {
    const button = event.target.closest('[data-remove-filter]');
    if (!button) return;
    const dashboard = activeDashboard();
    const filters = { ...dashboard.filters };
    delete filters[button.dataset.removeFilter];
    dashboard.filters = filters;
    scheduleSave({ immediate: true });
    renderToolbar();
    renderAllCharts();
}

function renderDashboardFilterForm(filters) {
    const tables = dashboardTables();
    const evolution = activeDashboard().kind === 'evolution';
    const nf = new Intl.NumberFormat(state.labels.locale);
    renderFilterForm($('statsFiltersForm'), {
        tables,
        filters,
        labels: state.labels,
        attributeName,
        idPrefix: 'statsFilter-',
        // Résultat en direct, sur la source principale (trouvailles, ou
        // caches publiées du jeu Évolution).
        result: {
            el: $('statsFiltersResult'),
            table: tables[0],
            text: (matched, total) => {
                if (!matched) return evolution ? t('Aucune cache ne correspond.') : t('Aucune trouvaille ne correspond.');
                const values = { n: nf.format(matched), total: nf.format(total) };
                return evolution ? t('${n} caches publiées sur ${total}', values) : t('${n} trouvailles sur ${total}', values);
            },
        },
    });
}

export function openFilters() {
    const dashboard = activeDashboard();
    renderDashboardFilterForm(dashboard.filters);
    resetMapFiltersReport();
    // La carte filtre « Mes Géocaches » : rien à reprendre pour un tableau
    // Évolution, ni sans trouvailles.
    $('statsMapFilters').hidden = dashboard.kind === 'evolution' || !tableOf('finds').n;
    getBsModal('statsFiltersModal')?.show();
}

export function applyFilters() {
    const dashboard = activeDashboard();
    const take = state.mapTake;
    const before = { filters: structuredClone(dashboard.filters), period: structuredClone(dashboard.period) };
    dashboard.filters = readFilterForm($('statsFiltersForm'));
    if (take?.period && $('statsMapPeriod')?.checked) dashboard.period = take.period;
    state.mapTake = null;
    scheduleSave({ immediate: true });
    hideBsModal('statsFiltersModal');
    renderToolbar();
    renderAllCharts();
    // Filtres (et période) de la carte : ils remplacent les précédents,
    // « Annuler » les rend.
    if (take) {
        showActionToast(t('Filtres de la carte appliqués.'), { label: t('Annuler'), onClick: () => {
            const current = state.doc?.dashboards.find((d) => d.id === dashboard.id);
            if (!current) return;
            current.filters = before.filters;
            current.period = before.period;
            scheduleSave({ immediate: true });
            renderToolbar();
            renderAllCharts();
        } });
    }
}

export function resetMapFiltersReport() {
    state.mapTake = null;
    const report = $('statsMapFiltersReport');
    report.replaceChildren();
    report.hidden = true;
}

// Phrase de compte rendu d'un critère de la carte sans équivalent ici.
function mapFilterNote(note) {
    switch (note.code) {
        case 'search': return t('la recherche « ${text} »', { text: note.text });
        case 'published_dates':
            return t('les dates de pose ${range} : la page filtre par année entière', {
                range: state.labels.periodChoiceLabel({ kind: 'range', from: note.from, to: note.to }),
            });
        case 'unknown_country': return t('les trouvailles sans pays, que la carte garde');
        case 'unknown_state': return t('les trouvailles sans région, que la carte garde');
        case 'labs': return t('les Lab Caches, que la carte garde malgré les filtres propres aux géocaches');
        default: return '';
    }
}

// « Reprendre les filtres de la carte » : la sélection enregistrée par la
// carte (localStorage filtersSelection) remplit le formulaire ; ses dates de
// trouvaille sont proposées comme période. Rien n'est appliqué avant
// « Appliquer ».
export async function takeMapFilters() {
    let selection = null;
    try { selection = JSON.parse(localStorage.getItem('filtersSelection') || 'null'); } catch (_) { /* illisible : aucun filtre */ }
    // Géocaches / Labs : préférence de la carte, relue (elle a pu changer
    // depuis l'ouverture de la page).
    try {
        window.userSettings = await fetchJson('/api/settings');
    } catch (e) {
        console.warn('[stats] Préférences non relues :', e?.message || e);
    }
    const discovery = window.userSettings?.main_discovery_sources || 'geocaches';
    const out = filtersFromMapSelection(selection, { table: tableOf('finds'), discovery });
    resetMapFiltersReport();
    const report = $('statsMapFiltersReport');
    const line = (text, className = '') => {
        const p = document.createElement('p');
        p.className = 'mb-1 ' + className;
        p.textContent = text;
        report.append(p);
        return p;
    };
    report.hidden = false;
    if (out.empty) {
        report.dataset.state = 'empty';
        line(t("Avec ses filtres actuels, la carte n'affiche aucune trouvaille : rien n'est repris."), 'text-warning-emphasis');
        return;
    }
    renderDashboardFilterForm(out.filters);
    state.mapTake = { period: out.period };
    const nf = new Intl.NumberFormat(state.labels.locale);
    if (!Object.keys(out.filters).length && !out.period) {
        report.dataset.state = 'none';
        line(t('La carte montre toutes vos trouvailles : aucun filtre à reprendre.'));
    } else {
        report.dataset.state = 'taken';
        line(out.count === 1
            ? t('Filtres de la carte repris (1 trouvaille) : vérifiez-les, puis appliquez.')
            : t('Filtres de la carte repris (${n} trouvailles) : vérifiez-les, puis appliquez.', { n: nf.format(out.count) }));
    }
    if (out.period) {
        const row = document.createElement('div');
        row.className = 'form-check mb-1';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'form-check-input';
        input.id = 'statsMapPeriod';
        input.checked = true;
        const label = document.createElement('label');
        label.className = 'form-check-label';
        label.htmlFor = input.id;
        label.textContent = t('Période du tableau de bord : ${range} (dates de trouvaille de la carte)', {
            range: state.labels.periodChoiceLabel(out.period),
        });
        row.append(input, label);
        report.append(row);
    }
    const notes = out.notes.map(mapFilterNote).filter(Boolean);
    if (notes.length) {
        line(t('Sans équivalent ici :'), 'text-muted');
        const list = document.createElement('ul');
        list.className = 'text-muted mb-1';
        for (const text of notes) {
            const li = document.createElement('li');
            li.textContent = text;
            list.append(li);
        }
        report.append(list);
    }
}


// ---------------------------------------------------------------------------
// Renommer, période globale
// ---------------------------------------------------------------------------

export function openRename() {
    $('statsRenameInput').value = activeDashboard().name;
    getBsModal('statsRenameModal')?.show();
}

export function submitRename(event) {
    event.preventDefault();
    const name = $('statsRenameInput').value.replace(/[\r\n\t]+/g, ' ').trim();
    if (!name) return;
    activeDashboard().name = Array.from(name).slice(0, 60).join('');
    scheduleSave({ immediate: true });
    // hideBsModal : un Entrée pendant le fondu d'ouverture laissait la
    // fenêtre ouverte (Bootstrap ignore hide() en transition).
    hideBsModal('statsRenameModal');
    renderToolbar();
}

// Menu « Période » ou case « Depuis le début » du tableau de bord.
export function onGlobalPeriodChange() {
    if (pickRangeIfCustom($('statsGlobalPeriod'))) return;
    const period = periodOfValue($('statsGlobalPeriod').value);
    if (!period) return;
    const upTo = $('statsGlobalUpTo').checked;
    activeDashboard().period = withUpTo(period, upTo);
    syncUpToSwitch($('statsGlobalUpToRow'), $('statsGlobalUpTo'), period, upTo);
    scheduleSave();
    renderAllCharts();
}

