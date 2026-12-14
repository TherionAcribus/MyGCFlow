// Point d'entrée de la page « Statistiques » (/stats).
//
// Page sans carte : elle ne charge ni OpenLayers ni index.js (graphe complet
// de la page carte). Elle tire des modules autonomes — thème, « Quitter »,
// modales — et les modules purs chart_*.mjs / dashboard_model.mjs. Le calcul
// et la fabrication des options ECharts sont purs et testés sous Node ; les
// modules stats_page_*.js ne font que le câblage DOM, un par fonction de la
// page (état partagé, données, sauvegarde, tableau de bord, cartes, actions,
// liens carte, vidéo, exports, galerie, éditeur, présentation). Ce fichier
// garde le suivi du thème et de la date, le relevé E2E et le démarrage.
// Plan : MyGCFlow_Plan_Statistiques.md ; doc : docs/page-statistiques.md.

import { bindQuitButtons } from './app_quit.js';
import { todayDay } from './chart_periods.mjs';
import { clearFilterForm, destroyFilterForm } from './stats_filters_ui.js';
import { measureKey } from './chart_labels.mjs';
import { showConfirmation, t } from './notifications.js';
import { presentDelay } from './present_model.mjs';
import { checkVersionInit } from './update_checker.mjs';
import {
    endDrag, onCardAction, onDragOver, onDragStart, onDrop, onGridPointerDown,
} from './stats_page_card_actions.js';
import {
    cardSelector, challengeSnapshot, chartClickable, onHostsResized, renderAllCharts, syncAddTile,
} from './stats_page_cards.js';
import { onCopiesListClick } from './stats_page_copies.js';
import {
    activeDashboard, applyFilters, chartTitle, importDashboardFile, markDataStale, onDashboardMenuClick,
    onFiltersSummaryClick, onGlobalPeriodChange, openFilters, openRename, refreshData, releaseRangePick,
    renderToolbar, resetMapFiltersReport, submitNewDashboard, submitRangePick, submitRename,
    syncNewDashboardForm, takeMapFilters,
} from './stats_page_dashboard.js';
import { dataToday, fetchDataRevision, loadPage, loadUserSettings, retrySources, tableOf } from './stats_page_data.js';
import {
    addComparePeriod, addSource, onChartPickerClick, onChartPickerKeydown, onCompareListClick, onEditorChange, onPickClick, useHighlight, useSideBySide, onFilterModeChange, onSourceListClick,
    readEditorForm, renderPreview, saveEditor, syncEditorForm,
} from './stats_page_editor.js';
import { downloadValuesCsv, onAfterPrint, onBeforePrint } from './stats_page_exports.js';
import {
    filterGallery, onGalleryNav, onGalleryPick, openGallery, releaseGalleryPreviews, startGalleryPreviews,
} from './stats_page_gallery.js';
import {
    closePresentation, openPresentation, presentEl, presentGo, scheduleAutoAdvance,
    togglePresentAuto,
} from './stats_page_present.js';
import { onImageUpload, saveImageEditor, syncImagePreview } from './stats_page_image.js';
import { flushSave, saveQueue } from './stats_page_save.js';
import { $, echartsLocale, readTokens, state } from './stats_page_state.js';
import { bindColorsPanel, refreshChartTheme, renderColorsPanel, themeSnapshot } from './stats_page_themes.js';
import { getBsModal } from './ui_bootstrap.js';
import {
    closeVideo, confirmVideoClose, editVideo, onMusicChange, onVideoBackgroundChange, onMusicFadeInput, onMusicFile, onMusicFitChange,
    onImageChange, onImageFile, onMusicVolumeInput, onOutroChange, persistVideoPrefs, previewVideo, recordVideo,
    releaseVideo, revealVideo, stopVideoPreview, syncVideoTotal, takeMapMusicSettings, toggleMusicListen,
} from './stats_page_video.js';

// ---------------------------------------------------------------------------
// Thème
// ---------------------------------------------------------------------------

// Clair / sombre : les couleurs du thème de la page changent de variante
// (stats_page_themes.js), les graphiques sont redessinés.
function watchTheme() {
    const observer = new MutationObserver(() => {
        // Bascule le temps d'un export (stats_page_themes.js › inExportMode) :
        // l'écran ne change pas, rien à redessiner.
        if (state.exportMode) return;
        refreshChartTheme();
        renderColorsPanel();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });
}

// La date du jour fixe les périodes relatives (« Cette année »), la coupe
// « à date » et la case en cours. Relue au retour sur l'onglet et chaque
// minute : une page restée ouverte passé minuit — ou le 31 décembre —
// suivait sinon l'ancienne date jusqu'au rechargement. La clé du cache de
// résultats contient la date : un changement recalcule les graphiques.
const TODAY_CHECK_MS = 60 * 1000;

function refreshToday() {
    const today = todayDay();
    if (today === state.today) return;
    state.today = today;
    if (state.ready) {
        renderToolbar();
        renderAllCharts();
    }
    if (state.editor) {
        syncEditorForm();
        renderPreview();
    }
}

function watchToday() {
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refreshToday();
    });
    setInterval(refreshToday, TODAY_CHECK_MS);
}

// Données périmées : au retour sur l'onglet et au focus de la fenêtre — les
// deux seuls déclencheurs, pas de minuteur — un relevé cheap compare la
// révision des données à celle capturée au chargement. Une différence (un
// import fait sur la carte entre-temps) pose la pastille sur « Actualiser » ;
// JAMAIS de rechargement automatique : l'utilisateur peut être en train
// d'éditer un graphique. Debouncé (~2 s : alt-tab rapide aller-retour = une
// vérification), une seule vérification en vol, rien avant state.ready ni
// quand la pastille est déjà posée. Un échec réseau ne change rien.
const STALE_CHECK_DELAY_MS = 2000;
let staleCheckTimer = null;
let staleCheckInFlight = false;

function scheduleStaleCheck() {
    if (!state.ready || state.staleData || document.hidden) return;
    clearTimeout(staleCheckTimer);
    staleCheckTimer = setTimeout(checkDataFreshness, STALE_CHECK_DELAY_MS);
}

async function checkDataFreshness() {
    if (!state.ready || state.staleData || staleCheckInFlight || state.dataStamp == null) return;
    staleCheckInFlight = true;
    try {
        const rev = await fetchDataRevision();
        if (rev && rev !== state.dataStamp) markDataStale();
    } finally {
        staleCheckInFlight = false;
    }
}

function watchDataFreshness() {
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) scheduleStaleCheck();
    });
    window.addEventListener('focus', scheduleStaleCheck);
}

// « Réduire les animations » (réglage système) : suivi comme le thème —
// un changement redessine sans animation, les résultats restent en cache.
function watchReducedMotion() {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
        state.reduceMotion = query.matches;
        if (state.ready) renderAllCharts();
    };
    apply();
    query.addEventListener('change', apply);
}


// ---------------------------------------------------------------------------
// Relevé E2E
// ---------------------------------------------------------------------------

window.getStatsPageSnapshot = () => {
    const dashboard = state.doc ? activeDashboard() : null;
    return {
        echartsVersion: window.echarts?.version || null,
        locale: echartsLocale(),
        ready: state.ready,
        today: state.today,
        // Jour des calculs du tableau ouvert (date de l'export pour Évolution).
        dataToday: dashboard ? dataToday(dashboard) : null,
        reduceMotion: state.reduceMotion,
        sourceErrors: [...state.sourceErrors],
        // Pastille « données périmées » sur « Actualiser » (relevé E2E).
        staleData: state.staleData,
        dataStamp: state.dataStamp,
        busy: state.busy > 0,
        // Dernière image du tableau : taille en pixels, netteté, cartes et
        // graphiques dessinés.
        image: state.lastImage,
        presentation: state.present ? {
            index: state.present.index,
            count: state.present.slides.length,
            chartId: state.present.slides[state.present.index],
            auto: state.present.auto,
            delay: state.present.delay,
            fullscreen: document.fullscreenElement === presentEl(),
            idle: presentEl().classList.contains('is-idle'),
            drawn: Boolean(state.present.chart) || Boolean($('statsPresentBody').querySelector('.stats-number-value')),
        } : null,
        // Aperçus de la galerie ouverte : état de chacun (pending, chart,
        // number, empty, error) et texte affiché.
        gallery: [...document.querySelectorAll('#statsGalleryList [data-preview]')].map((box) => ({
            id: box.dataset.preview,
            state: box.dataset.state || 'pending',
            text: box.textContent,
            drawn: Boolean(window.echarts?.getInstanceByDom(box)),
            // Question déjà dans le tableau (repère « Déjà dans le tableau »).
            added: state.gallery.added.has(box.dataset.preview),
        })),
        rows: state.tables.has('finds') ? tableOf('finds').n : null,
        undated: state.tables.has('finds') ? tableOf('finds').undated : null,
        sources: Object.fromEntries([...state.tables].map(([source, table]) => [source, table.n])),
        datasets: state.datasets.map((d) => ({ id: d.id, name: d.name })),
        dashboards: state.doc ? state.doc.dashboards.map((d) => ({ id: d.id, name: d.name, kind: d.kind, dataset: d.dataset, items: d.items.length })) : [],
        dashboard: dashboard ? {
            id: dashboard.id,
            name: dashboard.name,
            period: dashboard.period,
            filters: dashboard.filters,
            // Fiche d'une cache : codes choisis (null : tableau ordinaire).
            focus: dashboard.focus || null,
            kind: dashboard.kind,
            dataset: dashboard.dataset,
            items: dashboard.items.length,
        } : null,
        cards: dashboard ? dashboard.items.map((item) => {
            const entry = state.results.get(item.spec.id);
            return {
                id: item.spec.id,
                size: item.size,
                // Hauteur choisie (M / L) ; `height` = hauteur affichée en px.
                heightKey: item.height || 'M',
                chart: item.spec.view.chart,
                // Tuile image : fichier, cadrage, état de chargement
                // (loading / ready / missing).
                image: item.spec.view.image ? {
                    ...item.spec.view.image,
                    state: $('statsGrid').querySelector(cardSelector(item.spec.id) + ' .stats-image')?.dataset.state ?? null,
                } : null,
                groupBy: item.spec.groupBy,
                measure: measureKey(item.spec.measure),
                title: chartTitle(item.spec),
                unavailable: entry?.error ?? null,
                deferred: state.deferred.has(item.spec.id),
                keys: entry?.result?.keys ?? null,
                series: entry?.result?.series.map((s) => s.values) ?? null,
                periods: entry?.result?.periods.map((p) => state.labels.seriesPeriodLabel(p)) ?? null,
                align: entry?.result?.align ?? null,
                toDate: Boolean(entry?.result?.toDate),
                delta: entry?.result?.delta?.values ?? null,
                // Contexte d'un chiffre clé (numberContext) : sorte, clés et
                // valeurs de sa requête (écart : la période et la précédente).
                context: entry?.result?.context ? {
                    kind: entry.result.context.kind,
                    keys: entry.result.context.result.keys,
                    series: entry.result.context.result.series.map((s) => s.values),
                } : null,
                partial: entry?.result?.series.map((s) => s.partial) ?? null,
                // Caps franchis d'une courbe de cumul : [[valeur, 'AAAA-MM-JJ'], …]
                // par série (null : pas de caps), et marques dessinées.
                milestones: entry?.result?.series.map((s) => (s.milestones
                    ? s.milestones.map((m) => [m.value, new Date(m.day * 86400000).toISOString().slice(0, 10)]) : null)) ?? null,
                milestoneMarks: (() => {
                    const series = state.charts.get(item.spec.id)?.getOption().series;
                    return Array.isArray(series) ? series.reduce((n, s) => n + (s.markPoint?.data?.length && s.markPoint.symbol === 'circle' ? s.markPoint.data.length : 0), 0) : null;
                })(),
                layout: item.spec.compare.layout,
                splitBy: item.spec.splitBy,
                source: item.spec.source,
                extraSources: item.spec.extraSources,
                seriesSources: entry?.result?.series.map((s) => s.source) ?? null,
                filters: item.spec.filters,
                height: (() => {
                    const host = $('statsGrid').querySelector(cardSelector(item.spec.id) + ' .stats-chart');
                    return host ? host.getBoundingClientRect().height : null;
                })(),
                grids: (() => {
                    const grid = state.charts.get(item.spec.id)?.getOption().grid;
                    return Array.isArray(grid) ? grid.length : null;
                })(),
                rendered: item.spec.view.chart === 'number' || state.charts.has(item.spec.id),
                // Calendrier : taille de case du dernier dessin (px).
                calendarCell: (() => {
                    const host = $('statsGrid').querySelector(cardSelector(item.spec.id) + ' .stats-chart');
                    return host?.dataset.calendarCell ? Number(host.dataset.calendarCell) : null;
                })(),
                linksToMap: entry?.result ? chartClickable(item.spec, entry.result) : false,
                challenge: challengeSnapshot(entry?.result),
                // Records datés de la première série ({ from, to } en jours).
                records: entry?.result?.series[0]?.records ?? null,
                recordText: document.querySelector(`.stats-card[data-chart-id="${item.spec.id}"] .stats-number-record`)?.textContent ?? null,
                // Carte par zones : niveau, pays chargés, classes, zones
                // contournées par vignette ; `drawn` = vignettes dessinées
                // (0 tant que les contours se chargent).
                zones: entry?.result?.zones ? (() => {
                    const option = state.charts.get(item.spec.id)?.getOption();
                    return {
                        level: entry.result.zones.level,
                        countries: entry.result.zones.countries,
                        classes: entry.result.zones.scale.classes,
                        changed: entry.result.series.map((s) => s.changed),
                        days: entry.result.series.map((s) => s.day),
                        unknown: entry.result.meta.unknown,
                        outOfFrame: entry.result.meta.outOfFrame || 0,
                        frame: item.spec.view.map?.frame ?? null,
                        drawn: Array.isArray(option?.geo) ? option.geo.length : 0,
                        map: Array.isArray(option?.geo) ? option.geo[0]?.map ?? null : null,
                        legend: option?.visualMap?.[0]?.pieces?.map((p) => p.label) ?? null,
                        // Valeurs écrites sur les zones (« Afficher les
                        // valeurs »), par vignette : { geo, values: [{ name,
                        // text }] } — avant le masquage des chevauchements.
                        values: (option?.series || []).filter((s) => s.type === 'scatter')
                            .map((s) => ({ geo: s.geoIndex, values: s.data.map((d) => ({ name: d.name, text: d.text })) })),
                    };
                })() : null,
            };
        }) : [],
        save: { dirty: state.docDirty, failed: state.saveFailed, pending: saveQueue.pending },
        // Couleurs : thèmes de la page et du tableau, thème montré, jetons.
        colors: themeSnapshot(),
        editor: state.editor ? { mode: state.editor.mode, spec: state.editor.item.spec, size: state.editor.item.size } : null,
        video: state.video ? {
            mode: state.video.mode, chartId: state.video.spec?.id ?? null, slides: state.video.slides?.length ?? null,
            // « Caler la durée sur la musique » : la case de la fenêtre.
            fitToMusic: Boolean(state.video.fitToMusic),
            // Graphiques décochés dans la liste « Écrans » (vidéo tableau).
            excluded: state.video.excluded ? [...state.video.excluded] : null,
            // Écran d'ouverture : image choisie (nom de fichier) et retour
            // sur cet écran à la fin.
            image: state.video.image?.file ?? null,
            outro: Boolean(state.video.outro),
            // Fond des images (« Fond » : comme l'écran, clair, sombre),
            // figé au lancement de l'aperçu ou de l'enregistrement.
            surface: state.video.colors?.tokens?.surface ?? null,
            music: state.video.music ? {
                kind: state.video.music.kind,
                file: state.video.music.file || state.video.music.name,
                // Bornes du passage, pour une musique de la bibliothèque.
                start: state.video.music.start ?? null,
                end: state.video.music.end ?? null,
            } : null,
            phase: state.video.phase, file: state.video.file, folder: state.video.folder || null,
            // Masquage d'onglet pendant la prise : la vidéo a été gelée ;
            // pauseFailed = pause() refusée → vidéo possiblement saccadée.
            hiddenDuringRecording: Boolean(state.video.hiddenDuringRecording),
            pauseFailed: Boolean(state.video.pauseFailed),
            // Écoute de la musique choisie (« Écouter ») : l'Audio en cours
            // ou null — relevé pauses et position, pas l'élément.
            listening: state.video.listen
                ? { paused: state.video.listen.paused, currentTime: state.video.listen.currentTime }
                : null,
        } : null,
    };
};

// ---------------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------------

function bindEvents() {
    $('btnStatsRetry').addEventListener('click', loadPage);
    $('btnStatsRefresh').addEventListener('click', refreshData);
    $('btnStatsVideoStart').addEventListener('click', () => { recordVideo(); });
    $('btnStatsVideoPreview').addEventListener('click', () => { previewVideo(); });
    $('btnStatsVideoStopPreview').addEventListener('click', stopVideoPreview);
    $('btnStatsVideoEdit').addEventListener('click', editVideo);
    $('btnStatsVideoCancel').addEventListener('click', closeVideo);
    $('btnStatsVideoClose').addEventListener('click', closeVideo);
    $('btnStatsVideoReveal').addEventListener('click', revealVideo);
    $('statsVideoModal').addEventListener('hide.bs.modal', confirmVideoClose);
    $('statsVideoModal').addEventListener('hidden.bs.modal', releaseVideo);
    $('statsVideoSize').addEventListener('change', persistVideoPrefs);
    $('statsVideoBackground').addEventListener('change', onVideoBackgroundChange);
    $('statsVideoDuration').addEventListener('change', syncVideoTotal);
    $('statsVideoDuration').addEventListener('change', persistVideoPrefs);
    $('statsVideoMusic').addEventListener('change', onMusicChange);
    $('statsVideoMusicFile').addEventListener('change', onMusicFile);
    // « Parcourir… » ouvre le sélecteur de fichier (hors du select : une
    // option « fichier de l'ordinateur » s'ouvrirait aussi aux flèches).
    // value vidé d'abord pour que re-choisir le même fichier déclenche change.
    $('btnStatsMusicBrowse').addEventListener('click', () => {
        $('statsVideoMusicFile').value = '';
        $('statsVideoMusicFile').click();
    });
    $('btnStatsMusicListen').addEventListener('click', toggleMusicListen);
    $('statsVideoMusicVolume').addEventListener('input', onMusicVolumeInput);
    $('statsVideoMusicFadeIn').addEventListener('input', onMusicFadeInput);
    $('statsVideoMusicFadeOut').addEventListener('input', onMusicFadeInput);
    $('statsVideoFitMusic').addEventListener('change', onMusicFitChange);
    $('btnStatsMusicFromMap').addEventListener('click', takeMapMusicSettings);
    $('statsVideoImage').addEventListener('change', onImageChange);
    $('statsVideoImageFile').addEventListener('change', onImageFile);
    $('btnStatsVideoImageBrowse').addEventListener('click', () => {
        $('statsVideoImageFile').value = '';
        $('statsVideoImageFile').click();
    });
    $('statsVideoOutro').addEventListener('change', onOutroChange);
    $('btnStatsAddChart').addEventListener('click', openGallery);
    $('btnStatsAddChartEmpty').addEventListener('click', openGallery);
    $('btnStatsRename').addEventListener('click', openRename);
    $('statsRenameForm').addEventListener('submit', submitRename);
    // Fenêtre d'une tuile image.
    $('statsImageForm').addEventListener('submit', saveImageEditor);
    $('statsImageFile').addEventListener('change', syncImagePreview);
    $('statsImageCaption').addEventListener('input', syncImagePreview);
    for (const radio of document.querySelectorAll('input[name="statsImageFit"]')) radio.addEventListener('change', syncImagePreview);
    $('statsImageUpload').addEventListener('change', onImageUpload);
    $('btnStatsImageBrowse').addEventListener('click', () => {
        $('statsImageUpload').value = '';
        $('statsImageUpload').click();
    });
    $('statsGlobalPeriod').addEventListener('change', onGlobalPeriodChange);
    $('statsGlobalUpTo').addEventListener('change', onGlobalPeriodChange);
    $('statsRangeForm').addEventListener('submit', submitRangePick);
    $('statsRangeModal').addEventListener('hidden.bs.modal', releaseRangePick);
    $('statsGrid').addEventListener('click', onCardAction);
    $('statsGrid').addEventListener('pointerdown', onGridPointerDown);
    $('statsGrid').addEventListener('dragstart', onDragStart);
    $('statsGrid').addEventListener('dragover', onDragOver);
    $('statsGrid').addEventListener('drop', onDrop);
    $('statsGrid').addEventListener('dragend', endDrag);
    $('statsImportInput').addEventListener('change', () => {
        const file = $('statsImportInput').files?.[0];
        $('statsImportInput').value = '';
        if (file) importDashboardFile(file);
    });
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    // Largeur des cartes selon la fenêtre (S = 4, 6 ou 12 colonnes) : le
    // trou de fin de grille change avec elle.
    let tileFrame = 0;
    window.addEventListener('resize', () => {
        cancelAnimationFrame(tileFrame);
        tileFrame = requestAnimationFrame(syncAddTile);
    });
    $('statsGalleryList').addEventListener('click', onGalleryPick);
    $('statsGallerySearch').addEventListener('input', filterGallery);
    $('statsGalleryNav').addEventListener('click', onGalleryNav);
    $('statsGalleryModal').addEventListener('shown.bs.modal', startGalleryPreviews);
    $('statsGalleryModal').addEventListener('hidden.bs.modal', releaseGalleryPreviews);
    $('statsDashboardMenu').addEventListener('click', onDashboardMenuClick);
    $('statsShareMenu').addEventListener('click', onDashboardMenuClick);
    $('statsCopiesList').addEventListener('click', onCopiesListClick);
    $('statsNewDashboardForm').addEventListener('submit', submitNewDashboard);
    for (const id of ['statsNewKindPersonal', 'statsNewKindPoses', 'statsNewKindCache', 'statsNewKindEvolution', 'statsNewDataset']) {
        $(id).addEventListener('change', syncNewDashboardForm);
    }
    $('statsNewName').addEventListener('input', () => { $('statsNewName').dataset.touched = '1'; });
    $('statsNewDashboardModal').addEventListener('shown.bs.modal', () => $('statsNewName').select());
    // « Réessayer » de l'aperçu quand une source du graphique est en échec :
    // mêmes sources que la carte, puis l'aperçu se redessine.
    $('statsEdPreviewNumber').addEventListener('click', (event) => {
        if (!event.target.closest('.stats-card-retry') || !state.editor) return;
        retrySources(state.editor.item.spec).then(renderPreview);
    });
    $('btnStatsEdAddSource').addEventListener('click', addSource);
    $('statsEdSourceList').addEventListener('click', onSourceListClick);
    $('btnStatsFilters').addEventListener('click', openFilters);
    $('btnStatsValuesCsv').addEventListener('click', downloadValuesCsv);
    $('btnStatsFiltersApply').addEventListener('click', applyFilters);
    $('btnStatsFiltersClear').addEventListener('click', () => {
        clearFilterForm($('statsFiltersForm'));
        resetMapFiltersReport();
    });
    $('btnStatsFiltersFromMap').addEventListener('click', takeMapFilters);
    $('btnStatsPresent').addEventListener('click', () => openPresentation());
    $('btnStatsPresentPrev').addEventListener('click', () => presentGo('prev'));
    $('btnStatsPresentNext').addEventListener('click', () => presentGo('next'));
    $('btnStatsPresentPlay').addEventListener('click', togglePresentAuto);
    $('btnStatsPresentExit').addEventListener('click', closePresentation);
    $('statsPresentDelay').addEventListener('change', () => {
        if (!state.present) return;
        state.present.delay = presentDelay($('statsPresentDelay').value);
        scheduleAutoAdvance();
    });
    $('statsFiltersModal').addEventListener('hidden.bs.modal', () => destroyFilterForm($('statsFiltersForm')));
    $('statsFiltersSummary').addEventListener('click', onFiltersSummaryClick);
    $('statsEdFilterMode').addEventListener('change', onFilterModeChange);
    // Type de graphique : un conteneur de boutons n'émet pas « change » —
    // choix au clic (délégation) et aux flèches (motif radiogroup).
    $('statsEdChart').addEventListener('click', onChartPickerClick);
    $('statsEdChart').addEventListener('keydown', onChartPickerKeydown);
    for (const id of ['statsEdSource', 'statsEdSourceList', 'statsEdMeasure', 'statsEdGroupBy', 'statsEdSplitBy', 'statsEdPeriod', 'statsEdEachFrom', 'statsEdEachTo', 'statsEdUpTo', 'statsEdSize',
        'statsEdOrientation', 'statsEdSort', 'statsEdLabels', 'statsEdHeight', 'statsEdSmooth', 'statsEdRecord', 'statsEdContext', 'statsEdGoal', 'statsEdProjection', 'statsEdMilestones', 'statsEdOthers', 'statsEdLog', 'statsEdStack', 'statsEdPalette',
        'statsEdLayout', 'statsEdColumns', 'statsEdAlign', 'statsEdToDate', 'statsEdHighlight', 'statsEdNormalize', 'statsEdCompareList',
        'statsEdMapFrame', 'statsEdMapScale', 'statsEdMapClasses', 'statsEdGridSize']) {
        $(id).addEventListener('change', onEditorChange);
    }
    $('statsEdCompareList').addEventListener('click', onCompareListClick);
    $('statsEdPick').addEventListener('click', onPickClick);
    $('btnStatsEdSideBySide').addEventListener('click', useSideBySide);
    $('btnStatsEdHighlight').addEventListener('click', useHighlight);
    $('btnStatsEdAddCompare').addEventListener('click', addComparePeriod);
    $('statsEdTop').addEventListener('change', onEditorChange);
    $('statsEdSize').addEventListener('change', () => {
        if (state.editor) state.editor.sizeTouched = true;
    });
    // Le champ est lui-même le titre affiché en tête de l'aperçu : rien à
    // reporter, juste la saisie lue (titleTouched, confirmation à la
    // fermeture).
    $('statsEdTitle').addEventListener('input', () => {
        state.editor.titleTouched = true;
        readEditorForm();
    });
    $('btnStatsEdSave').addEventListener('click', saveEditor);
    const editor = $('statsEditorModal');
    // L'aperçu se dessine une fois la modale visible : ECharts mesure son
    // conteneur, nul tant que la modale est masquée.
    editor.addEventListener('shown.bs.modal', renderPreview);
    // Fermer avec des modifications non enregistrées les perdrait : on
    // confirme d'abord (« Enregistrer » pose `discard`, une sortie sans
    // changement reste immédiate — la comparaison porte sur le contenu
    // posé à l'ouverture).
    editor.addEventListener('hide.bs.modal', (event) => {
        if (!state.editor || state.editor.discard) return;
        if (JSON.stringify(state.editor.item) === state.editor.snapshot) return;
        event.preventDefault();
        showConfirmation(
            t('Fermer sans enregistrer les modifications ?'),
            t('Modifications non enregistrées'),
            () => {
                if (state.editor) state.editor.discard = true;
                getBsModal('statsEditorModal')?.hide();
            },
            null,
            { confirmText: t('Fermer sans enregistrer'), danger: true },
        );
    });
    editor.addEventListener('hidden.bs.modal', () => {
        destroyFilterForm($('statsEdFiltersForm'));
        state.previewChart?.dispose();
        state.previewChart = null;
        state.editor = null;
    });
    $('statsRenameModal').addEventListener('shown.bs.modal', () => $('statsRenameInput').select());
    // « Non enregistré » cliquable : relance l'écriture en attente.
    $('statsSaveStatus').addEventListener('click', () => {
        if (state.docDirty) flushSave();
    });

    state.resizeObserver = new ResizeObserver(onHostsResized);
}

bindQuitButtons();
bindEvents();
bindColorsPanel();
watchTheme();
watchToday();
watchDataFreshness();
watchReducedMotion();
state.tokens = readTokens();
const userSettingsPromise = loadUserSettings();
userSettingsPromise.then((ok) => {
    if (ok) checkVersionInit(window.userSettings?.check_updates);
});
Promise.all([userSettingsPromise, loadPage()]).finally(() => {
    window.mygcflowStatsReady = true;
});
