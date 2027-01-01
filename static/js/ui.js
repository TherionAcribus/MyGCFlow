import * as pkg from './index.js';
import { showBsTab, getBsTab, initTomSelect, getTomSelect, refreshTomSelect, initTempusDominus, getTempusDominus, setTdDate, getTdDate } from './ui_bootstrap.js';
import {
    automaticEndHoldMs,
    inclusiveDayCount,
    buildTimingPlan,
    buildLoadEstimate,
    parseBoundedNumber,
    parseDurationText,
    formatMmSs,
    formatDurationHuman,
    TIMING_LIMITS,
} from './video_timing.mjs';
import { captureRatioFor, normalizeCaptureResolution } from './capture_resolution.mjs';
import { buildExportDiagnostic } from './survol3d_export_diagnostic.mjs';
import { normalizeColorFidelity } from './color_fidelity.mjs';
import {
    bitrateIsCappedFor,
    browserRecorderMimeType,
    RECORDING_LIMITS,
    RECORDING_QUALITY_PROFILES,
    recommendedBitrateMbps,
    isValidRecordingInteger,
    isValidRecordingNumber,
    normalizeAudioVolume,
    sliderFromVolume,
    standardLevelVolume,
    volumeFromSlider,
    normalizeRecordingBitrateMbps,
    normalizeRecordingFps,
    normalizeRecordingScaleFactor,
    normalizeRecordingSlowdownFactor,
    recordingQualityProfileFor,
} from './recording_settings.mjs';
import { saveSettingsPatch, makeDebouncedSettingsSaver, notifyTemperatureUnitChanged } from './settings_api.mjs';
import { reportSave, markSaveError } from './saved_indicator.mjs';
import { t } from './notifications.js';
import { bindQuitButtons } from './app_quit.js';
import { appMode, isEvolutionPage, isLifecyclePage, isMainPage, isPosesPage, perPage } from './app_mode.mjs';
import { lifecycleEngine } from './lifecycle_engine.mjs';
import { LIFECYCLE_FILTER_SELECTS } from './lifecycle_filter_selection.mjs';
import { normalizeEventFlashes, normalizeOwnerFlashes } from './event_flash.mjs';
import { ownerPointOptions } from './owner_model.mjs';
import { dnfPointOptions } from './dnf_model.mjs';
import { normalizePosesEffects, withPosesEffectsPreset } from './poses_effects.mjs';
import { dayNumberToDate } from './evolution_timeline.mjs';
import { resolveCameraFollowMode } from './camera_follow.mjs';
import { buildDaySteps } from './day_steps.mjs';
import {
    AUDIO_FADE_IN_SECONDS, AUDIO_FADE_OUT_SECONDS, AUDIO_LOOP_CROSSFADE_SECONDS, MIN_MUSIC_AFTER_START_MS,
    MUSIC_VIDEO_TOLERANCE_MS,
    keepEndingOffered as musicKeepEndingOffered, maxMusicStartMs as musicMaxStartMs,
    musicEndsBeforeVideo as planMusicEndsBeforeVideo, musicExportEndMs, musicFades as planMusicFades,
    musicLoop as planMusicLoop, musicLoops as planMusicLoops, musicNaturalEnd,
    musicOutlastsVideo as planMusicOutlastsVideo, musicPlayedMs as planMusicPlayedMs, musicStartAndDuration,
    wantedMusicEndMs as planWantedMusicEndMs, wantedMusicStartMs as planWantedMusicStartMs,
} from './music_plan.mjs';
import { analyzeMusicFile, gainDb, normalizationGain } from './music_analysis.mjs';
import { loopPeriodMs } from './music_playback.mjs';
import {
    formatStartTime, listenFromTimelineMs, musicStartForKey, musicTimeline, normalizeFadeSeconds,
    timelineMsAt, timelineX, waveformPath,
} from './music_waveform.mjs';
import { ensurePlayableMusic, musicTrack } from './music_track.js';
import { withoutRecentMusic, withRecentMusic, withRecentStart } from './music_track.mjs';
import {
    PLAYLIST_MAX, playlistDisplayName, playlistMoved, playlistWith, playlistWithout, trackDurationText,
} from './music_playlist.mjs';
import {
    buildTrailPath,
    buildTrailRoute,
    normalizeTrailOptions,
    SEGMENT_HIDDEN,
    SEGMENT_JUMP_DASHED,
    splitTrailRuns,
    TRAIL_DEFAULTS,
    TRAIL_DURATION_RANGE,
} from './travel_trail.mjs';
import {
    UNKNOWN_GEO, activeFilterChips, attributeKey, countFacetedValues, featureAttributes, featureOwner, filterPeriodShortcutRange, restoredFilterValues, setGeoFilterTree,
} from './filter_model.mjs';

// Flag de debug pour les filtres (COUNTRY/FILTER).
// Mettre à true pour réactiver les logs en console.
const DEBUG_FILTERS = false;
const dbgFilters = (...args) => { if (DEBUG_FILTERS) console.log(...args); };

// Flag de debug général pour le reste de ce fichier. Mettre à true pour
// réactiver les logs en console (désactivés par défaut : sérialiser des
// objets/chaînes à chaque appel a un coût, sensible sur les chemins fréquents).
const DEBUG_UI = false;
const dbgUi = (...args) => { if (DEBUG_UI) console.log(...args); };

// Variables globales pour les éléments UI
var btnStamenTonerLight, btnStamenTonerDark;
var cpPointCenterColor, cpPointBorderColor;
var radioFillColorPoint, radioborderColorPoint;
var switchIconeVectoriel, selectShape;
// Filtres BDD - champs. Déclarés ici : les fonctions de filtre hors de
// initUIElements s'appuyaient sinon sur les globales implicites créées par
// les id HTML (window.selectType...), absentes de la page du mode Évolution
// (ReferenceError au démarrage). selectCounty n'existe qu'en mode Évolution.
var selectType, selectTerrain, selectDifficulty, selectContainer;
var selectCounty;
// Filtres du mode principal (Attributs, Propriétaire, Recherche) —
// absents des autres pages (options reconstruites sur les données chargées).
var selectAttributes, selectOwners, inputFilterSearch;
// Filtres propres à la page Mes poses (/poses), absents des autres pages.
var selectPosesStatus, selectPosesFinds;

var debounceTimer = null;
const DEBOUNCE_DELAY = 200; // ms
var isBatchReset = false; // court-circuite le debounce pendant un reset groupé
// Dates par défaut (capture au chargement BDD)
var defaultStartDate = null;
var defaultEndDate = null;
// Dates de publication par défaut
var defaultPublishedStartDate = null;
var defaultPublishedEndDate = null;
// Dernières bornes « Données » calculées pour l'animation : servent à
// reconnaître une borne encore « au défaut » quand l'étendue change (couche
// annexe affichée/masquée, case d'extension, filtre).
var lastAnimDefaultStart = null;
var lastAnimDefaultEnd = null;
// Pays/Etats
let countryToStates = {};
let regionToCountiesRegInit = false;
// Enregistre l'arbre géographique courant dans filter_model : la sémantique
// d'arbre de compileGeoFilter (une région restreint son propre pays) en
// dépend. Appelée à chaque (re)construction de countryToStates (toutes
// pages) et de regionToCounties (Évolution).
function registerGeoFilterTree() {
    setGeoFilterTree({ countryToStates, regionToCounties });
}
// Région -> départements (mode Évolution), alimenté par
// setEvolutionFilterOptions comme countryToStates par setCountryStateTree.
let regionToCounties = {};
// Mémoire de session des régions COCHÉES : le listener 'change' de
// selectCountry reconstruit les options de #selectState — sans elle, une
// sous-sélection de régions serait perdue (tout reviendrait décoché) à
// chaque ajout/retrait de pays. Synchronisée depuis les options réelles
// avant chaque reconstruction : une région disparue avec son pays y reste
// mémorisée et revient cochée si le pays est re-coché. Session seulement,
// volontairement non persistée. Vidée par resetAllFilters et à
// l'application d'un préréglage. Même rôle pour les départements (mode
// Évolution) quand la liste des régions est reconstruite.
const selectedStatesMemory = new Set();
const selectedCountiesMemory = new Set();

// Sélection sauvegardée en attente d'hydratation : restoreSelectedValues
// tourne avant que les options dynamiques existent (types inconnus ajoutés
// par le peuplement piloté par les données, arbre pays/régions
// reçu en async). Tant que l'un est posé, applySelectionChange ne persiste
// pas — une écriture prématurée écraserait la sélection sauvegardée avant
// qu'elle soit lue. Libérés dès que les options arrivent (même vides),
// vidés par un changement manuel ou un reset.
let pendingTypes = null;
let pendingGeo = null;
// Vrai une fois les options Type/Taille/D/T pilotées par les données
// résolues : restoreSelectedValues n'a alors plus besoin de garder pendingTypes.
let cacheFilterOptionsResolved = false;
// Vrai une fois l'arbre pays/régions résolu — peuplé (même vide) ou
// fetch en échec : une sélection sauvegardée n'attend alors plus rien.
let geoResolved = false;
// Pages Évolution / Mes poses : vrai une fois la sélection persistée de la
// page restaurée (ou absente) au premier peuplement des options. Tant que
// faux, applySelectionChange ne persiste pas — une écriture prématurée
// écraserait la sélection sauvegardée avant sa lecture. Une fois vrai, il
// ne redescend plus : la sélection courante suit alors l'utilisateur, y
// compris d'une base Évolution à l'autre.
let lifecycleRestoreDone = false;

// Comptage des découvertes par option des filtres Type/Taille/D/T/Attributs/
// Propriétaire, clé `${selectId}::${value}`. Alimenté par
// refreshFilterOptionCounts() EN FACETTES : chaque compteur croise l'univers
// affichable (features admises par le réglage « Découvertes affichées ») avec
// les autres critères actifs — la dimension comptée exceptée, sinon décocher
// un type afficherait « (0) » sur tous les autres, trompeur. L'inventaire des
// options, lui, vient de TOUTES les données chargées : une valeur présente
// seulement dans une source momentanément masquée peut donc afficher « (0) »,
// sans disparaître ni faire perdre la sélection. Les selects peuplés
// dynamiquement (Pays/Région, Mes poses) n'ont pas d'entrée : leur rendu
// d'option reste sans compteur.
// Déclaré en tête de module : le render.option de Tom Select peut s'exécuter
// dès l'init (initUIElements() tourne pendant l'évaluation du module, bien
// avant l'emplacement des fonctions filtres) — une const plus bas serait
// encore dans sa zone morte (TDZ) et casserait la sélection restaurée.
const filterOptionCounts = new Map();

// Métadonnées canoniques des quatre listes Type/Taille/Difficulté/Terrain,
// capturées depuis le partial statique avant toute reconstruction pilotée
// par les données : ordre métier et libellés traduits servis par le serveur.
// Les valeurs présentes dans les données mais absentes de cette liste (types
// exotiques, tailles ou notations non canoniques) sont ajoutées après, dans
// leur ordre de première rencontre, avec leur libellé brut.
const canonicalFilterOptions = new Map();

// Dimension de comptage par select. L'extraction des valeurs (props des
// features, clés numériques D/T, attributs/propriétaire multi-valeurs,
// exclusion des Labs) vit dans countFacetedValues (filter_model.mjs) :
// `facet` est la clé de ses résultats. `numeric` sert à retrouver le
// compteur d'une option, dont la valeur porte « 1 » quand la feature vaut 1.0.
const FILTER_OPTION_COUNT_DIMS = {
    selectType: { facet: 'type', numeric: false },
    selectContainer: { facet: 'container', numeric: false },
    selectDifficulty: { facet: 'difficulty', numeric: true },
    selectTerrain: { facet: 'terrain', numeric: true },
    selectAttributes: { facet: 'attributes', numeric: false },
    selectOwners: { facet: 'owners', numeric: false },
};

// Correspondance mode de préférence -> valeurs source_kind des features
// GeoJSON. « geocaches » reste le défaut : installations existantes sans
// Labs importés. Déclaré en tête de module : syncDiscoverySourcesHint —
// appelé par updateFilterInfos pendant l'init, donc pendant l'évaluation
// de ce fichier — passe par normalizeDiscoverySourcesMode ; une const plus
// bas serait dans la TDZ (initUIElements s'exécute avant la fin du corps).
const DISCOVERY_SOURCE_KINDS = {
    geocaches: ['geocache'],
    labs: ['lab'],
    both: ['geocache', 'lab'],
};

// Capture une fois les options canoniques d'un select statique de filtre.
// À appeler avant le premier peuplement dynamique ; les reconstructions
// ultérieures réutilisent cet ordre et ces libellés même quand la liste est réduite aux
// valeurs réellement présentes dans les données.
function captureCanonicalFilterOptions(selectEl) {
    if (!selectEl || canonicalFilterOptions.has(selectEl.id)) return;
    canonicalFilterOptions.set(selectEl.id, Array.from(selectEl.options)
        .filter(o => !o.disabled && o.value !== '')
        .map(o => ({
            value: o.value,
            label: o.textContent,
            group: o.parentElement?.tagName === 'OPTGROUP' ? o.parentElement.label : '',
        })));
}

function captureCanonicalFilterOptionSet() {
    [selectType, selectContainer, selectDifficulty, selectTerrain]
        .forEach(captureCanonicalFilterOptions);
}

// Normalise une valeur d'option alimentée par les données. Les notations
// numériques sont ramenées au format canonique (« 1.0 » → « 1 ») pour
// retrouver l'entrée statique équivalente ; les chaînes vides ne sont pas
// filtrables (elles restent incluses par la sélection neutre).
function normalizeFilterOptionValue(value, numeric = false) {
    if (value === null || value === undefined) return '';
    if (numeric) {
        const n = Number(value);
        return Number.isFinite(n) ? String(n) : '';
    }
    return String(value);
}

// Ordonne les valeurs présentes dans les données : valeurs canoniques dans
// l'ordre du partial statique (et avec leurs libellés traduits), puis valeurs
// inconnues dans leur ordre de première rencontre. Retourne aussi les
// ensembles nécessaires à la restauration historique et au marquage des extras.
function orderedDataDrivenFilterEntries(selectEl, rawValues, numeric = false) {
    const canonical = canonicalFilterOptions.get(selectEl?.id) || [];
    const canonicalByValue = new Map(canonical.map(o => [o.value, o]));
    const values = [];
    const seen = new Set();
    for (const raw of rawValues || []) {
        const value = normalizeFilterOptionValue(raw, numeric);
        if (!value || seen.has(value)) continue;
        seen.add(value);
        values.push(value);
    }
    const present = new Set(values);
    const canonicalEntries = canonical
        .filter(o => present.has(o.value))
        .map(o => [o.value, o.label, o.group]);
    const extraValues = values.filter(v => !canonicalByValue.has(v));
    return {
        entries: [...canonicalEntries, ...extraValues.map(v => [v, v])],
        extraValues: new Set(extraValues),
        canonicalValues: canonical.map(o => o.value),
        offeredValues: values,
    };
}

// Reconstruit un select Type/Taille/D/T à partir de ses entrées ordonnées,
// sans tri alphabétique, puis marque les options non canoniques.
function rebuildDataDrivenFilterSelect(selectEl, entries, keep, extraValues) {
    if (!selectEl) return;
    const placeholder = selectEl.querySelector('option[value=""]')?.textContent
        || selectEl.getAttribute('aria-label') || '';
    const offered = new Set(entries.map(([value]) => value));
    const kept = new Set([...(keep || [])].filter(v => offered.has(v)));
    rebuildInclusiveSelect(selectEl, entries, placeholder, kept, null);
    for (const opt of selectEl.options) {
        if (extraValues?.has(opt.value)) opt.dataset.evolutionExtra = '1';
    }
}

// Valeurs cochées (hors placeholder) d'un select multi de filtre.
function selectedFilterValues(el) {
    return Array.from(el?.selectedOptions || []).filter(o => !o.disabled && o.value !== '').map(o => o.value);
}
// Tous les selects multi du panneau de filtres (toutes listes « à cocher
// pour garder » : vide = neutre, critère inactif).
function filterSelects() { return document.querySelectorAll('select.filter-select[multiple]'); }
// Vide un select multi : Tom Select d'abord, repli natif sinon. Un
// effacement explicite (bouton « Retirer le filtre », reset) oublie aussi
// les choix masqués gardés en mémoire sous un parent décoché.
function clearFilterSelect(el) {
    getTomSelect(el)?.clear(true);
    el.selectedIndex = -1;
    if (el.id === 'selectState') selectedStatesMemory.clear();
    if (el.id === 'selectCounty') selectedCountiesMemory.clear();
}
// Pastilles des filtres actifs posées sur la carte : ordre de lecture du
// panneau (caractéristiques, périodes, géographie, filtres personnels). Les
// dimensions absentes de la page sont simplement ignorées. Les réglages
// d'affichage exclus du modèle de filtre (sources, locationless, DNF, sort
// des archivées) n'ont volontairement pas de pastille.
const ACTIVE_FILTER_ENTRY_SPECS = [
    { kind: 'select', id: 'selectType' },
    { kind: 'select', id: 'selectContainer' },
    { kind: 'select', id: 'selectDifficulty' },
    { kind: 'select', id: 'selectTerrain' },
    { kind: 'period', id: 'dates' },
    { kind: 'period', id: 'published_dates' },
    { kind: 'select', id: 'selectCountry' },
    { kind: 'select', id: 'selectState' },
    { kind: 'select', id: 'selectCounty' },
    { kind: 'select', id: 'selectAttributes' },
    { kind: 'select', id: 'selectOwners' },
    { kind: 'search', id: 'search' },
    { kind: 'select', id: 'selectPosesStatus' },
    { kind: 'select', id: 'selectPosesFinds' },
];

// Formulations injectées dans le modèle pur activeFilterChips. Les appels
// t('…') restent littéraux ici : pybabel ne verrait pas un translate(msgid)
// générique passé au module.
const ACTIVE_FILTER_PERIOD_TEXT = {
    both: (start, end) => t('du ${start} au ${end}', { start, end }),
    since: (date) => t('depuis le ${date}', { date }),
    until: (date) => t("jusqu'au ${date}", { date }),
    more: (count) => t('+${count}', { count }),
    quote: (query) => t('«${query}»', { query }),
};

function selectedFilterLabels(el) {
    return Array.from(el?.selectedOptions || [])
        .filter(o => !o.disabled && o.value !== '')
        .map(o => o.textContent.trim())
        .filter(Boolean);
}

// Entrées normalisées du modèle pur. Une période n'est active que si une
// borne sort du défaut — même règle que filtersAreDefault ; les champs
// affichent pourtant toujours des dates concrètes, reprises dans la pastille.
function activeFilterEntries() {
    const entries = [];
    for (const spec of ACTIVE_FILTER_ENTRY_SPECS) {
        if (spec.kind === 'select') {
            const el = document.getElementById(spec.id);
            if (!el) continue;
            entries.push({
                kind: 'select', id: spec.id,
                label: el.getAttribute('aria-label') || spec.id,
                values: selectedFilterLabels(el),
            });
            continue;
        }
        if (spec.kind === 'search') {
            if (!inputFilterSearch) continue;
            entries.push({
                kind: 'search', id: spec.id,
                label: inputFilterSearch.getAttribute('aria-label') || t('Recherche'),
                value: inputFilterSearch.value || '',
            });
            continue;
        }
        const isFindPeriod = spec.id === 'dates';
        const startSelector = isFindPeriod ? '#datePickerStart' : '#publishedDatePickerStart';
        const endSelector = isFindPeriod ? '#datePickerEnd' : '#publishedDatePickerEnd';
        const startEl = document.querySelector(startSelector);
        const endEl = document.querySelector(endSelector);
        if (!startEl && !endEl) continue;
        entries.push({
            kind: 'period', id: spec.id,
            label: isFindPeriod ? t('Période de découverte') : t('Période de pose'),
            startText: startEl?.value || '',
            endText: endEl?.value || '',
            startCustom: !datePickerAtDefault(startSelector, isFindPeriod ? defaultStartDate : defaultPublishedStartDate),
            endCustom: !datePickerAtDefault(endSelector, isFindPeriod ? defaultEndDate : defaultPublishedEndDate),
        });
    }
    return entries;
}

// Repeint la barre. Elle est cachée sans filtre actif ; chaque pastille
// porte tout le détail en tooltip et un bouton de retrait nommé.
function updateActiveFiltersBar() {
    const bar = document.getElementById('activeFiltersBar');
    const list = document.getElementById('activeFiltersChips');
    if (!bar || !list) return;
    const chips = activeFilterChips(activeFilterEntries(), ACTIVE_FILTER_PERIOD_TEXT);
    list.replaceChildren();
    for (const chip of chips) {
        const chipEl = document.createElement('span');
        chipEl.className = 'active-filter-chip';
        const text = document.createElement('span');
        text.className = 'active-filter-chip-text';
        text.textContent = chip.body || chip.text;
        text.title = chip.title;
        chipEl.append(text);
        if (chip.suffix) {
            const suffix = document.createElement('span');
            suffix.className = 'active-filter-chip-more';
            suffix.textContent = ` ${chip.suffix}`;
            suffix.title = chip.title;
            chipEl.append(suffix);
        }
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'active-filter-chip-remove';
        remove.dataset.chipKind = chip.kind;
        remove.dataset.chipTarget = chip.target;
        remove.setAttribute('aria-label', t('Retirer le filtre ${field}', { field: chip.field }));
        remove.title = remove.getAttribute('aria-label');
        remove.innerHTML = '<i class="ti ti-x" aria-hidden="true"></i>';
        chipEl.append(remove);
        list.appendChild(chipEl);
    }
    const clearAll = document.getElementById('btnClearActiveFilters');
    if (clearAll) clearAll.hidden = chips.length < 2;
    bar.hidden = chips.length === 0;
}

// Après retrait, garder le focus dans la barre quand il reste des pastilles :
// preferredIndex est la position retirée, donc la pastille suivante une fois
// la liste repeinte (la précédente quand c'était la dernière). Sinon le focus
// retombe sur l'onglet Données plutôt que dans <body>.
function focusAfterActiveFilterRemoval(preferredIndex = 0) {
    const buttons = Array.from(document.querySelectorAll('#activeFiltersChips [data-chip-kind]'));
    if (buttons.length) {
        buttons[Math.min(Math.max(preferredIndex, 0), buttons.length - 1)].focus({ preventScroll: true });
        return;
    }
    document.querySelector('#mainTabs a[href="#data"]')?.focus({ preventScroll: true });
}

// Retrait d'une dimension depuis sa pastille. L'action emprunte exactement
// les mêmes chemins que les contrôles du panneau : reconstruction Pays →
// Région → Département, mémoires de session et debounce de filtrage compris.
function removeActiveFilter(kind, target, preferredFocusIndex = 0) {
    if (kind === 'select') {
        const selectEl = document.getElementById(target);
        if (!selectEl) return;
        clearFilterSelect(selectEl);
        updateCompactFilterSummary(selectEl);
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (kind === 'search') {
        if (!inputFilterSearch) return;
        inputFilterSearch.value = '';
        inputFilterSearch.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (kind === 'period') {
        isBatchReset = true;
        try {
            if (target === 'dates') {
                resetStartDateToDefault();
                resetEndDateToDefault();
            } else {
                resetPublishedStartDateToDefault();
                resetPublishedEndDateToDefault();
            }
        } finally {
            isBatchReset = false;
        }
        onSelectionChangedDebounced();
    }
    // Les changements de filtre sont debouncés, mais la pastille retirée doit
    // disparaître tout de suite — notamment pour que le focus de repli soit
    // celui d'une pastille encore active.
    updateFilterInfos();
    focusAfterActiveFilterRemoval(preferredFocusIndex);
}

function onActiveFiltersBarClick(event) {
    if (event.target.closest('#btnClearActiveFilters')) {
        document.getElementById('btnResetAllFilters')?.click();
        focusAfterActiveFilterRemoval();
        return;
    }
    const button = event.target.closest('[data-chip-kind]');
    if (!button) return;
    const buttons = Array.from(document.querySelectorAll('#activeFiltersChips [data-chip-kind]'));
    removeActiveFilter(button.dataset.chipKind, button.dataset.chipTarget, buttons.indexOf(button));
}

// Résumé compact de chaque filtre (premier libellé + « +n », état actif),
// puis barre de pastilles sur la carte.
function updateFilterInfos() {
    filterSelects().forEach(updateCompactFilterSummary);
    updateActiveFiltersBar();
    syncDiscoverySourcesHint();
}

// Hint sous « Découvertes affichées » sur le rapport des Lab Caches aux
// filtres sans équivalent Lab (difficulté, terrain, taille, attributs,
// propriétaire — les Labs n'en portent pas de filtrable). Trois cas :
// « labs » seuls : ces filtres sont désactivés, le hint l'explique en
// permanence ; « both » : ils restent actifs pour les géocaches et les Labs
// passent toujours — le hint n'apparaît que quand c'est pertinent, c.-à-d.
// des Labs dans les données ET un de ces filtres actif ; sinon vide.
// Centralisée ici : appelée par updateFilterInfos (chaque changement de
// sélection), le mode « labs » inclus — applyDiscoverySourceMode finit
// toujours par updateFilterInfos.
function syncDiscoverySourcesHint() {
    const hint = document.getElementById('discoverySourcesHint');
    if (!hint) return;
    const mode = getDiscoverySourcesMode();
    if (mode === 'labs') {
        hint.textContent = t("Difficulté, terrain, taille, attributs et propriétaire ne s'appliquent pas aux Lab Caches.");
        return;
    }
    if (mode !== 'both') {
        hint.textContent = '';
        return;
    }
    const labsPresent = (pkg.baseGeojson?.features || [])
        .some(f => f?.properties?.source_kind === 'lab');
    const concerned = labsPresent && [selectDifficulty, selectTerrain, selectContainer, selectAttributes, selectOwners]
        .some(sel => sel && selectedFilterValues(sel).length > 0);
    hint.textContent = concerned
        ? t('Difficulté, terrain, taille, attributs et propriétaire ne filtrent pas les Lab Caches affichés.')
        : '';
}

// Préréglages nommés de filtres : localStorage « filterPresets » =
// { nom: <sélection> }, même forme que « filtersSelection » sans la clé
// « sources » (les sources affichées sont une préférence d'affichage globale,
// pas un filtre de sélection). Constantes et vars déclarées ici, en tête de
// module : refreshFilterPresetMenu() tourne pendant l'init (TDZ).
const FILTER_PRESETS_KEY = 'filterPresets';
const FILTER_PRESET_NAME_MAX = 60;
const FILTER_PRESETS_MAX = 20;

// Clé de stockage propre à chaque page : le vocabulaire de clés des
// sélections diffère (types/sizes/regions côté lifecycle, type/container/
// states en mode principal) — un préréglage n'est pas interchangeable
// d'une page à l'autre.
function filterPresetsStorageKey() {
    if (isEvolutionPage()) return FILTER_PRESETS_KEY + ':evolution';
    if (isPosesPage()) return FILTER_PRESETS_KEY + ':poses';
    return FILTER_PRESETS_KEY;
}
// Éléments du groupe — présents sur toutes les pages depuis que le gabarit
// est le partial partagé _filter_presets.html (stockage propre à chacune,
// filterPresetsStorageKey).
var filterPresetMenu, btnFilterPresets;
var inputDaysPerSecond, inputTotalDuration, selectRhythmPreset;
var inputExtraEndTime;
var selectFlashMode, inputTimeFlash, inputSizeFlash, cpFlashColor, cpFlashBorderColor;
var cpStrokeColor, cpFillColor, cpBackgroundColor, strokeWidth;
var cbDisplayTitle, cbDisplayNumberofCaches, cbDisplayCurrentDate, cbDisplayLegend, inputTitle;
var inputInfosTemplate;
var inputTitleCss, inputInfosCss, btnTitleCss, btnInfosCss;
var spanNbCaches, spanCurrentDate;
let overlayCssDefaultsReady = Promise.resolve();
let overlayCssDefaultsStarted = false;
// Onglet principal choisi par l'utilisateur depuis le chargement (clic sur
// #mainTabs). Le retour automatique sur Données d'une base vide
// (updateDataAvailabilityUI) ne doit pas l'écraser : la résolution de l'état
// des données arrive parfois juste APRÈS que la page s'est déclarée prête,
// et reprenait l'onglet qu'il venait d'ouvrir — « Réglages » restait alors
// inaccessible à un nouvel utilisateur pendant la première seconde. Déclaré
// ici, en tête de module : initUIElements s'exécute pendant l'évaluation de
// ce fichier.
let userPickedMainTab = false;
var selectLanguage, selectDateFormat, selectTemperatureUnit, switchCheckVersionOnline, buttonCheckVersion, buttonHome;
var inputMapCenterLat, inputMapCenterLon, inputMapCenterCombined, inputMapDefaultZoom;
var btnUseCurrentMapCenter;
var selectMapFraming, mapFramingFitBlock, mapFramingCustomBlock, btnFitDataView;
var selectLocationlessDisplay;
var selectDiscoverySources;
var latLonModeCombined, latLonModeSplit, fieldLat, fieldLon, fieldCombined;
let isCombinedLatLonMode = true;
// Enregistrement
// Format de repli affiché dans #selectRecordMime à la place du réglage
// sauvegardé, quand ce navigateur ne sait pas encoder ce dernier ; null sinon.
var recordMimeShownFallback = null;
var selectRecordMode, selectRecordQualityProfile, recordAdvancedSettings, inputRecordFps, inputRecordBitrate, selectRecordMime, inputRecordSlowdown, inputRecordScaleFactor, inputRecordFileName, cbRecordNormalize, selectRecordResolution, selectRecordColorFidelity;
var cbRecordAudioEnable, inputAudioFile, inputAudioVolume, cbAudioTrimSilence, cbAudioFadeOut, cbAudioLoop, inputAudioStart;
var cbAudioKeepEnding, cbAudioPlaylistCrossfade, inputAudioPlaylistCrossfadeSeconds, inputAudioEnd;
var cbAudioFadeIn, inputAudioFadeInSeconds, inputAudioFadeOutSeconds;
var cbAudioLoopCrossfade, inputAudioLoopCrossfadeSeconds, cbAudioNormalize;
// Passe à true à la première synchro déclenchée par une résolution de
// données (chargement, filtrage, vidage). L'état vide de la carte ne se
// révèle qu'à ce moment-là : l'afficher dès l'init le ferait flasher
// « chargez votre GPX » chez les utilisateurs dont la base existe déjà.
// var en tête de module : initUIElements() tourne pendant l'évaluation du
// module, avant toute déclaration placée plus bas (cf. ligne ~125).
var dataStateResolved = false;
// Mode « calé sur la musique » : stocké dans options.animation.rhythmMode
// ('rate' | 'duration' | 'music'), plus dans un flag à part — une seule
// source de vérité pour le mode de rythme.
const isMusicLocked = () => pkg.options?.animation?.rhythmMode === 'music';
// Mode 'music' de la session précédente, en attente du rechargement de la
// musique (cf. applyAnimationSettingsPayload, restoreSavedMusic).
let musicRhythmToRestore = false;
// Dernier plan de timing calculé et validité courante des entrées : les
// boutons Démarrer/Enregistrer restent désactivés tant qu'un champ est
// invalide (cf. updateDataAvailabilityUI).
var timingInputsValid = false;
var lastTimingPlan = null;
// Cache des durées audio lues (clé = identité du fichier) et jeton anti-course :
// une lecture de métadonnées démarrée pour le fichier A ne doit pas écraser
// l'état quand l'utilisateur a depuis choisi le fichier B.
const audioDurationCache = new Map();
const musicAnalysisCache = new Map();
let audioReadToken = 0;
// musicDurationMs est la durée UTILE de la musique, celle sur laquelle le plan
// de timing se cale : de son point de départ (musicStartMs, intro sautée) à sa
// fin utile (musicEndMs) — la fin du fichier (musicFileDurationMs), ou celle
// du son quand l'utilisateur a choisi d'ignorer le blanc de fin
// (musicTrailingSilenceMs). Départ et fin sont des positions dans le fichier.
// Recalculés par applyMusicBounds().
var musicDurationMs = null;
var musicFileDurationMs = null;
var musicTrailingSilenceMs = 0;
var musicStartMs = 0;
var musicEndMs = null;
// Fin naturelle de la musique : celle du fichier, ou de son dernier son quand
// le blanc de fin est ignoré. musicEndMs en diffère quand un point de fin est
// choisi.
var musicNaturalEndMs = null;
// Pics de la forme d'onde (0 à 1), null si la piste n'a pas pu être décodée.
var musicPeaks = null;
// Niveau mesuré de la musique ({ loudnessDb, peak }, cf. loudnessStats), null
// si la piste n'a pas pu être décodée : pas d'harmonisation possible.
var musicLoudness = null;
// Durées par défaut des fondus : music_plan.mjs (AUDIO_*_SECONDS), sauf
// l'enchaînement des morceaux, propre à la carte.
const AUDIO_PLAYLIST_CROSSFADE_SECONDS = 3;

const LANGUAGE_COOKIE_NAME = 'mygcflow_lang';

function persistLanguagePreference(language) {
    if (!language) return;
    localStorage.setItem('selectedLanguage', language);
    // Cookie lisible côté serveur pour Flask-Babel
    document.cookie = `${LANGUAGE_COOKIE_NAME}=${language}; path=/; max-age=31536000; samesite=Lax`;
}

function setRecordingInputValidity(input, limits) {
    if (!input) return false;
    const isValid = isValidRecordingNumber(input.value, limits);
    input.classList.toggle('is-invalid', !isValid);
    input.setAttribute('aria-invalid', isValid ? 'false' : 'true');
    return isValid;
}

function normalizeRecordOptionsInPlace() {
    pkg.options.record = pkg.options.record || {};
    pkg.options.record.mediaRecorder = pkg.options.record.mediaRecorder || {};
    pkg.options.record.fps = normalizeRecordingFps(pkg.options.record.fps);
    const bitrateMbps = normalizeRecordingBitrateMbps(
        Number(pkg.options.record.mediaRecorder.videoBitsPerSecond) / 1_000_000
    );
    pkg.options.record.mediaRecorder.videoBitsPerSecond = bitrateMbps * 1_000_000;
    pkg.options.record.mediaRecorder.slowdownFactor = normalizeRecordingSlowdownFactor(
        pkg.options.record.mediaRecorder.slowdownFactor
    );
    pkg.options.record.mediaRecorder.scaleFactor = normalizeRecordingScaleFactor(
        pkg.options.record.mediaRecorder.scaleFactor
    );
}

function syncRecordingQualityProfile({ revealCustom = false } = {}) {
    if (!selectRecordQualityProfile || !inputRecordFps || !inputRecordBitrate) return;
    const valuesAreValid = isValidRecordingInteger(inputRecordFps.value, RECORDING_LIMITS.fps)
        && isValidRecordingInteger(inputRecordBitrate.value, RECORDING_LIMITS.bitrateMbps);
    const profileName = valuesAreValid
        ? recordingQualityProfileFor(inputRecordFps.value, inputRecordBitrate.value)
        : 'custom';
    selectRecordQualityProfile.value = profileName;
    if (recordAdvancedSettings && profileName === 'custom' && revealCustom) {
        recordAdvancedSettings.open = true;
    }
}

// Tous les champs d'enregistrement passent par changeRecordValues() puis par la
// même requête : on retient celui que l'utilisateur vient de manipuler pour
// n'allumer QUE son indicateur. Sans cela, modifier le FPS ferait clignoter
// « Enregistré » sur les douze champs de l'onglet.
//
// Déclaré ici, en tête de module : initUIElements() — qui appelle
// trackRecordFieldTouches() — s'exécute pendant l'évaluation du module quand le
// DOM est déjà chargé (cf. bas de ce fichier), donc avant toute déclaration
// placée plus bas.
const RECORD_SETTINGS_FIELDS = [
    'selectRecordMode', 'selectRecordQualityProfile', 'inputRecordFps', 'inputRecordBitrate',
    'inputRecordSlowdown', 'inputRecordScaleFactor', 'selectRecordMime',
    'inputRecordFileName', 'cbRecordNormalize',
    'cbRecordAudioEnable', 'inputAudioVolume', 'cbAudioTrimSilence', 'cbAudioFadeOut', 'cbAudioLoop',
    'inputAudioStart', 'inputAudioEnd', 'cbAudioFadeIn', 'inputAudioFadeInSeconds', 'inputAudioFadeOutSeconds',
    'cbAudioLoopCrossfade', 'inputAudioLoopCrossfadeSeconds', 'cbAudioNormalize', 'cbAudioKeepEnding',
    'cbAudioPlaylistCrossfade', 'inputAudioPlaylistCrossfadeSeconds',
    'selectRecordResolution',
    'selectRecordColorFidelity',
];
let lastTouchedRecordField = null;

function trackRecordFieldTouches() {
    RECORD_SETTINGS_FIELDS.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        const remember = () => { lastTouchedRecordField = el; };
        // Capture : s'exécute avant les handlers métier, donc avant l'appel à
        // saveRecordSettings() qu'ils déclenchent.
        el.addEventListener('input', remember, true);
        el.addEventListener('change', remember, true);
    });
}

function finalizeRecordingNumberInput(input, normalizer, limits) {
    if (!input) return;
    input.value = String(normalizer(input.value));
    setRecordingInputValidity(input, limits);
    syncRecordingQualityProfile();
    changeRecordValues();
}

function onRecordingQualityInput() {
    setRecordingInputValidity(inputRecordFps, RECORDING_LIMITS.fps);
    setRecordingInputValidity(inputRecordBitrate, RECORDING_LIMITS.bitrateMbps);
    syncRecordingQualityProfile({ revealCustom: true });
    changeRecordValues();
}

function applyRecordingQualityProfile() {
    if (!selectRecordQualityProfile) return;
    const profile = RECORDING_QUALITY_PROFILES[selectRecordQualityProfile.value];
    if (!profile) {
        if (recordAdvancedSettings) recordAdvancedSettings.open = true;
        return;
    }
    if (inputRecordFps) inputRecordFps.value = String(profile.fps);
    if (inputRecordBitrate) inputRecordBitrate.value = String(profile.bitrateMbps);
    setRecordingInputValidity(inputRecordFps, RECORDING_LIMITS.fps);
    setRecordingInputValidity(inputRecordBitrate, RECORDING_LIMITS.bitrateMbps);
    if (recordAdvancedSettings) recordAdvancedSettings.open = false;
    changeRecordValues();
}

// Vrai quand la musique (durée utile) déborde de la vidéo : elle sera alors
// coupée en fin de vidéo — ou terminée en fondu si l'option est cochée. La
// durée de la vidéo comprend le temps additionnel de fin.
function musicOutlastsVideo(plan = lastTimingPlan) {
    return planMusicOutlastsVideo(musicState(plan));
}

// État de la musique courante pour music_plan.mjs (logique partagée avec le
// survol 3D) : réglages, bornes dans le fichier, durée de la vidéo.
function musicState(plan = lastTimingPlan) {
    return {
        audio: pkg.options?.record?.audio || {},
        hasFile: musicTrack.hasFile(),
        startMs: musicStartMs,
        endMs: musicEndMs,
        durationMs: musicDurationMs,
        fileDurationMs: musicFileDurationMs,
        videoMs: plan?.valid ? plan.totalDurationMs : null,
    };
}

// Vrai quand la musique (durée utile) s'arrête avant la fin de la vidéo : la
// fin de la vidéo est alors muette — ou la musique répétée si l'option de
// boucle est cochée.
function musicEndsBeforeVideo(plan = lastTimingPlan) {
    return planMusicEndsBeforeVideo(musicState(plan));
}

// Vrai quand la musique sera répétée en boucle jusqu'à la fin de la vidéo.
function musicLoops(plan = lastTimingPlan) {
    return planMusicLoops(musicState(plan));
}

// Vrai quand la musique joue encore à la fin de la vidéo — plus longue
// qu'elle, ou répétée en boucle : c'est là qu'un fondu de sortie a un sens.
function musicCutAtVideoEnd(plan = lastTimingPlan) {
    return musicOutlastsVideo(plan) || musicLoops(plan);
}

// Boucle à appliquer à la musique, ou null : le motif répété va de `startMs`
// (point de départ) à `endMs` (fin utile, avant le blanc de fin s'il est
// ignoré) — deux positions dans le fichier. Mêmes lecteurs que
// audioFadeOutPlan.
export function audioLoopPlan() {
    if (!pkg.options?.record?.audio?.enabled) return null;
    return musicLoop();
}

// Boucle de la musique pour le plan courant, ou null : motif (positions dans
// le fichier) et raccord fondu effectif entre les reprises (cf.
// loopCrossfadeMs, borné par la longueur du motif). Source commune des
// exports, de la lecture à l'écran et de la forme d'onde. Sans fondu
// demandé, le raccord minimal (LOOP_JOIN_MS) évite le clic d'une coupe nette.
function musicLoop(plan = lastTimingPlan) {
    return planMusicLoop(musicState(plan));
}

// Point de départ dans la musique (ms, position dans le fichier) : l'intro
// sautée. Lu par l'aperçu et par les deux pipelines d'enregistrement.
export function audioStartMs() {
    return musicTrack.hasFile() ? musicStartMs : 0;
}

// Point de fin dans la musique (ms, position dans le fichier), ou 0 : elle
// va jusqu'au bout du fichier. Lu par l'aperçu et par les deux pipelines.
export function audioEndMs() {
    return musicExportEndMs(musicState());
}

// Durée de musique entendue dans la vidéo (ms) : toute la vidéo quand la
// musique la remplit (plus longue, ou en boucle), sinon jusqu'à sa fin. C'est
// là que s'achève le fondu de sortie.
function musicPlayedMs(plan = lastTimingPlan) {
    return planMusicPlayedMs(musicState(plan));
}

// Fondu de sortie à appliquer à la musique, ou null : `seconds` de fondu se
// terminant à `endMs` de la vidéo, là où la musique s'arrête — sa fin, son
// point de fin, ou la fin de la vidéo. Lu par l'aperçu (background_audio.js)
// et par les deux pipelines d'enregistrement (mapgl.js).
export function audioFadeOutPlan() {
    const audio = pkg.options?.record?.audio;
    if (!audio?.enabled || !audio.fadeOut || !musicTrack.hasFile()) return null;
    const ms = musicFades().fadeOutMs;
    return ms > 0 ? { seconds: ms / 1000, endMs: musicPlayedMs() } : null;
}

// Fondu d'entrée à appliquer à la musique, ou null : `seconds` de montée au
// début de la vidéo. Mêmes lecteurs que audioFadeOutPlan.
export function audioFadeInPlan() {
    const audio = pkg.options?.record?.audio;
    if (!audio?.enabled || !audio.fadeIn || !musicTrack.hasFile()) return null;
    const ms = musicFades().fadeInMs;
    return ms > 0 ? { seconds: ms / 1000 } : null;
}

// Ce que la vidéo fera de la musique, pour la lire à l'écran (aperçu de
// l'animation, bouton « Écouter ») : cf. music_playback.mjs. Indépendant de
// « Inclure la musique », pour que l'écoute reste possible ; les exports
// passent par audioLoopPlan & co, qui en tiennent compte.
export function musicPlaybackPlan(plan = lastTimingPlan) {
    const fades = musicFades(plan);
    return {
        startMs: musicStartMs,
        endMs: audioEndMs(),
        loop: musicLoop(plan),
        fadeInMs: fades.fadeInMs,
        fadeOutMs: fades.fadeOutMs,
        fadeOutEndMs: musicPlayedMs(plan),
        videoMs: plan?.valid ? plan.totalDurationMs : 0,
        volume: audioOutputVolume(),
    };
}

// Gain du niveau sonore standard de la musique courante : 1 si l'option est
// décochée ou si la piste n'a pas pu être mesurée (cf. normalizationGain).
function musicNormalizationGain() {
    if (pkg.options?.record?.audio?.normalize === false || !musicTrack.hasFile()) return 1;
    return normalizationGain(musicLoudness || undefined);
}

// Volume effectif de la musique : celui du curseur, en part du volume du
// fichier — le même pour l'aperçu, l'écoute et les deux exports. Il dépasse 1
// quand un morceau calme est relevé. « Niveau sonore standard » ne s'y ajoute
// pas : il place le curseur (applyStandardLevel).
export function audioOutputVolume() {
    return normalizeAudioVolume(pkg.options?.record?.audio?.volume);
}

// Curseur du volume et son affichage, sur `volume` (part du volume du fichier).
function showAudioVolume(volume) {
    const v = normalizeAudioVolume(volume);
    const text = `${Math.round(v * 100)} %`;
    if (inputAudioVolume) {
        inputAudioVolume.value = String(sliderFromVolume(v));
        inputAudioVolume.setAttribute('aria-valuetext', text);
    }
    const display = document.getElementById('spanAudioVolumeDisplay');
    if (display) display.textContent = text;
}

// « Niveau sonore standard » coché : le curseur est placé sur le volume qui
// amène la musique courante au niveau standard, et le suit quand elle change.
// Déplacer le curseur à la main décoche la case (cf. son écouteur 'input').
function applyStandardLevel() {
    const audio = pkg.options?.record?.audio;
    if (!audio || audio.normalize === false || !musicTrack.hasFile() || !musicLoudness) return;
    const { volume } = standardLevelVolume(musicNormalizationGain());
    showAudioVolume(volume);
    if (audio.volume !== volume) {
        audio.volume = volume;
        saveRecordSettings(null);
        pkg.setPlaybackVolume?.(volume);
    }
}

// Durées effectives des fondus (ms) : celles demandées, réduites ensemble si
// elles dépassent la musique entendue (cf. clampFades). Comme le fondu
// d'entrée, le fondu de sortie a toujours un effet : il finit là où la
// musique s'arrête (musicPlayedMs).
function musicFades(plan = lastTimingPlan) {
    return planMusicFades(musicState(plan));
}

// Badge « Calé sur la musique » + bouton Dissocier + zone d'état aria-live.
// Le mode n'est plus signalé par une couleur de label seule : le badge et le
// statut textuel portent l'information, accessible aux lecteurs d'écran.
// Pastille du sous-onglet Musique : une musique sera jouée et exportée.
function syncMusicTabDot() {
    const dot = document.getElementById('musicTabDot');
    if (dot) dot.hidden = !(cbRecordAudioEnable?.checked && musicTrack.hasFile());
}

function updateMusicSyncUi(plan = lastTimingPlan) {
    const badge = document.getElementById('musicSyncBadge');
    const btnUnlink = document.getElementById('btnUnlinkAudio');
    const status = document.getElementById('musicSyncStatus');
    const indicator = document.getElementById('durationMatchIndicator');
    const locked = isMusicLocked();
    const hasFile = musicTrack.hasFile();

    syncMusicTabDot();
    if (badge) badge.style.display = locked ? '' : 'none';
    if (btnUnlink) btnUnlink.style.display = locked ? '' : 'none';
    if (indicator) indicator.style.display = 'none';
    // Chaque option n'apparaît que là où elle a un effet : la boucle quand la
    // musique est trop courte, le fondu quand elle joue encore en fin de vidéo.
    const loopBox = document.getElementById('audioLoopBox');
    if (loopBox) loopBox.style.display = musicEndsBeforeVideo(plan) ? '' : 'none';
    const fadeBox = document.getElementById('audioFadeOutBox');
    if (fadeBox) fadeBox.style.display = hasFile ? '' : 'none';
    // Le fondu d'entrée a toujours un effet : visible dès qu'il y a une musique.
    const fadeInBox = document.getElementById('audioFadeInBox');
    if (fadeInBox) fadeInBox.style.display = hasFile ? '' : 'none';
    // Garder la fin : seulement quand la musique déborde de la vidéo.
    const keepEndingBox = document.getElementById('audioKeepEndingBox');
    if (keepEndingBox) keepEndingBox.style.display = keepEndingOffered(plan) ? '' : 'none';
    // Une durée ne se règle que pour un fondu demandé.
    if (inputAudioFadeOutSeconds) inputAudioFadeOutSeconds.disabled = !cbAudioFadeOut?.checked;
    if (inputAudioFadeInSeconds) inputAudioFadeInSeconds.disabled = !cbAudioFadeIn?.checked;
    syncNormalizeInfo();
    // Raccord fondu : sans objet hors boucle.
    if (cbAudioLoopCrossfade) cbAudioLoopCrossfade.disabled = !cbAudioLoop?.checked;
    if (inputAudioLoopCrossfadeSeconds) {
        inputAudioLoopCrossfadeSeconds.disabled = !cbAudioLoop?.checked || !cbAudioLoopCrossfade?.checked;
    }
    renderMusicWaveform(plan);
    syncListenButtons(plan);

    if (!status) return;
    const lines = [];
    if (hasFile && Number.isFinite(musicDurationMs) && musicDurationMs > 0) {
        lines.push(t('Musique : ${d}', { d: formatDurationHuman(musicDurationMs) }));
        if (musicStartMs > 0) lines.push(t('(à partir de ${s})', { s: formatDurationHuman(musicStartMs) }));
        if (musicEndMs < musicNaturalEndMs) lines.push(t('(jusqu\'à ${e})', { e: formatDurationHuman(musicEndMs) }));
        else if (musicNaturalEndMs < musicFileDurationMs) lines.push(t('(blanc de fin ignoré)'));
    }
    const fadeOut = !!pkg.options?.record?.audio?.fadeOut;
    if (locked && plan?.valid) {
        if (plan.clampedToMinimum) {
            // Musique plus courte que la durée minimale réalisable : la vidéo
            // sera PLUS LONGUE que la musique — ne pas prétendre au calage.
            const values = {
                min: formatDurationHuman(plan.minimumTotalDurationMs),
                d: formatDurationHuman(plan.totalDurationMs),
            };
            lines.push(musicLoops(plan)
                ? t('Musique plus courte que la durée minimale (${min}) : durée ${d} appliquée, la musique sera répétée en boucle.', values)
                : t('Musique plus courte que la durée minimale (${min}) : durée ${d} appliquée, la musique s\'arrêtera avant la fin.', values));
            if (musicLoops(plan) && fadeOut) lines.push(t('Elle se terminera en fondu.'));
        } else {
            lines.push(t('Durée calée sur la musique (${d}).', { d: formatDurationHuman(plan.totalDurationMs) }));
        }
    } else if (keepEndingApplies(plan)) {
        lines.push(t('Elle commence plus loin pour finir avec la vidéo.'));
    } else if (hasFile && plan?.valid && Number.isFinite(musicDurationMs)) {
        if (musicOutlastsVideo(plan)) {
            const durations = { m: formatDurationHuman(musicDurationMs), v: formatDurationHuman(plan.totalDurationMs) };
            lines.push(fadeOut
                ? t('La musique (${m}) est plus longue que la vidéo (${v}) : elle se terminera en fondu.', durations)
                : t('La musique (${m}) est plus longue que la vidéo (${v}) : elle sera coupée en fin de vidéo.', durations));
        } else if (musicEndsBeforeVideo(plan)) {
            const durations = { m: formatDurationHuman(musicDurationMs), v: formatDurationHuman(plan.totalDurationMs) };
            if (musicLoops(plan)) {
                lines.push(t('La musique (${m}) est plus courte que la vidéo (${v}) : elle sera répétée en boucle.', durations));
                // Le raccord minimal (sans fondu demandé) ne s'annonce pas.
                if (pkg.options?.record?.audio?.loopCrossfade) lines.push(t('Les reprises s\'enchaînent en fondu.'));
                if (fadeOut) lines.push(t('Elle se terminera en fondu.'));
            } else {
                lines.push(t('La musique (${m}) se termine avant la fin de la vidéo (${v}).', durations));
            }
        }
    }
    if (hasFile && pkg.options?.record?.audio?.fadeIn) lines.push(t('Elle commencera en fondu.'));
    status.textContent = lines.join(' ');
}

// Mini forme d'onde de la musique, avec ce qu'en fera la vidéo (cf.
// music_waveform.mjs). SVG dans un repère fixe de 1000 x 100 étiré à la
// largeur : aucun redessin au redimensionnement, et les couleurs viennent des
// variables CSS du thème clair/sombre. Mêmes règles que le texte d'état
// (musicLoops, musicCutAtVideoEnd), qui en est l'équivalent accessible.
function renderMusicWaveform(plan = lastTimingPlan) {
    syncMusicStartField();
    syncMusicEndField();
    const box = document.getElementById('musicWaveform');
    if (!box) return;
    if (!musicTrack.hasFile() || !musicPeaks?.length || !(musicFileDurationMs > 0)) {
        box.hidden = true;
        lastMusicTimeline = null;
        return;
    }
    const fades = musicFades(plan);
    const timeline = musicTimeline({
        fileMs: musicFileDurationMs,
        startMs: musicStartMs,
        endMs: musicEndMs,
        videoMs: plan?.valid ? plan.totalDurationMs : 0,
        // Avec un raccord fondu, les reprises arrivent plus tôt d'autant.
        loopMs: loopPeriodMs(musicLoop(plan)),
        fadeMs: fades.fadeOutMs,
        fadeEndMs: musicPlayedMs(plan),
        fadeInMs: fades.fadeInMs,
        toleranceMs: MUSIC_VIDEO_TOLERANCE_MS,
    });
    lastMusicTimeline = timeline;
    const x = (ms) => timelineX(ms, timeline);
    const span = (el, region) => {
        el.setAttribute('x', region ? x(region.startMs) : 0);
        el.setAttribute('width', region ? Math.max(0, x(region.endMs) - x(region.startMs)) : 0);
    };

    box.querySelector('.mw-wave').setAttribute('d', waveformPath(musicPeaks, timeline, musicFileDurationMs));
    span(box.querySelector('.mw-intro'), timeline.intro);
    syncMusicBoundHandles(timeline);
    span(box.querySelector('.mw-cut'), timeline.cut);
    span(box.querySelector('.mw-fade'), timeline.fade);
    span(box.querySelector('.mw-fade-in'), timeline.fadeIn);
    const silent = box.querySelector('.mw-silent');
    silent.setAttribute('x1', timeline.silent ? x(timeline.silent.startMs) : 0);
    silent.setAttribute('x2', timeline.silent ? x(timeline.silent.endMs) : 0);
    const videoEnd = box.querySelector('.mw-video-end');
    videoEnd.style.display = timeline.videoEndMs !== null ? '' : 'none';
    if (timeline.videoEndMs !== null) {
        videoEnd.setAttribute('x1', x(timeline.videoEndMs));
        videoEnd.setAttribute('x2', x(timeline.videoEndMs));
    }
    const loops = box.querySelector('.mw-loops');
    loops.replaceChildren(...timeline.loopPoints.map((ms) => {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', x(ms));
        line.setAttribute('x2', x(ms));
        line.setAttribute('y1', 0);
        line.setAttribute('y2', 100);
        return line;
    }));

    const spanLabel = document.getElementById('musicWaveformSpan');
    if (spanLabel) spanLabel.textContent = formatDurationHuman(timeline.spanMs);
    const legend = {
        intro: timeline.intro, cut: timeline.cut, fade: timeline.fade, fadeIn: timeline.fadeIn,
        loop: timeline.loopPoints.length, silent: timeline.silent,
    };
    box.querySelectorAll('[data-legend]').forEach((item) => { item.hidden = !legend[item.dataset.legend]; });
    box.hidden = false;
}

// Chronologie affichée, pour traduire un clic en position dans la musique.
let lastMusicTimeline = null;

// Ajustement appliqué par « Harmoniser le volume », affiché à côté de la case
// (« +4,2 dB »), ou la raison pour laquelle il n'y en a pas.
// Ce qu'a fait « Niveau sonore standard », en clair : le morceau était-il
// trop fort ou trop faible, et où il a placé le curseur.
function syncNormalizeInfo() {
    const info = document.getElementById('audioNormalizeInfo');
    if (!info) return;
    const wanted = pkg.options?.record?.audio?.normalize !== false && musicTrack.hasFile();
    info.hidden = !wanted;
    if (!wanted) return;
    if (!musicLoudness) {
        // Pas encore analysée, ou format que le navigateur ne décode pas.
        info.textContent = musicFileDurationMs > 0 ? t('Mesure impossible pour ce format : le curseur règle le volume.') : '';
        return;
    }
    const gain = musicNormalizationGain();
    const { volume, limited } = standardLevelVolume(gain);
    const p = `${Math.round(volume * 100)} %`;
    let text;
    if (limited) {
        text = t('Morceau très faible : niveau standard limité à ${p} (il faudrait ${need}).', {
            p, need: `${Math.round(gain * 100)} %`,
        });
    } else if (Math.abs(gainDb(gain)) < 0.5) {
        text = t('Morceau déjà au niveau standard : ${p} du fichier.', { p });
    } else if (volume < 1) {
        text = t('Morceau enregistré fort : niveau standard à ${p} du fichier.', { p });
    } else {
        text = t('Morceau enregistré faiblement : niveau standard à ${p} du fichier.', { p });
    }
    // Enchaînement : l'équilibre entre ses morceaux est déjà fait à
    // l'assemblage ; l'option règle le niveau de l'ensemble.
    if (pkg.options?.record?.audio?.playlist?.length >= 2) {
        text += ' ' + t('Les morceaux de l\'enchaînement sont déjà équilibrés entre eux.');
    }
    info.textContent = text;
}

// Écoute en cours : `true` pour « la fin », `false` pour l'écoute complète,
// null sans écoute.
let musicListeningFromEnd = null;

function toggleMusicListening(fromEnd) {
    if (pkg.isListeningToMusic?.() && musicListeningFromEnd === fromEnd) {
        pkg.stopBackgroundMusic();
        return;
    }
    if (pkg.isAnimationInProgress?.()) {
        pkg.showToast?.(t('Arrêtez l\'animation pour écouter la musique seule.'), 'info', t('Musique'), 4000);
        return;
    }
    musicListeningFromEnd = pkg.listenToMusic?.({ fromEnd }) ? fromEnd : null;
    syncListenButtons();
}

// Lecture à l'écran (écoute ou aperçu de l'animation, background_audio.js) :
// tête de lecture sur la forme d'onde, et état des boutons d'écoute. Le
// temps écoulé est celui de la vidéo, qui démarre au point de départ sur
// l'axe de la chronologie.
function onMusicPlayback({ state, elapsedMs }) {
    const head = document.querySelector('#musicWaveform .mw-playhead');
    if (head) {
        const visible = state !== 'stopped' && !!lastMusicTimeline;
        head.style.display = visible ? '' : 'none';
        if (visible) {
            const x = timelineX(lastMusicTimeline.startMs + elapsedMs, lastMusicTimeline);
            head.setAttribute('x1', x);
            head.setAttribute('x2', x);
        }
    }
    if (state === 'stopped') musicListeningFromEnd = null;
    if (state !== 'position') syncListenButtons();
}

// Boutons d'écoute : visibles avec une musique ; celui de l'écoute en cours
// devient « Arrêter ». « Écouter la fin » n'a de sens que pour une vidéo plus
// longue que l'extrait joué.
function syncListenButtons(plan = lastTimingPlan) {
    const row = document.getElementById('musicListenRow');
    if (row) row.hidden = !musicTrack.hasFile();
    const listening = !!pkg.isListeningToMusic?.();
    for (const [id, fromEnd, label] of [
        ['btnMusicListen', false, t('Écouter')],
        ['btnMusicListenEnd', true, t('Écouter la fin')],
    ]) {
        const btn = document.getElementById(id);
        if (!btn) continue;
        const active = listening && musicListeningFromEnd === fromEnd;
        btn.setAttribute('aria-pressed', String(active));
        btn.querySelector('i')?.setAttribute('class', `ti ${active ? 'ti-player-stop' : 'ti-player-play'} me-1`);
        const text = btn.querySelector('span');
        if (text) text.textContent = active ? t('Arrêter') : label;
        if (fromEnd) btn.disabled = !active && !(plan?.valid && plan.totalDurationMs > (pkg.LISTEN_END_MS || 0));
    }
}

// Clic sur la forme d'onde : écoute de la musique telle que la vidéo la
// jouera, à partir de l'instant cliqué (un clic pendant l'écoute y saute).
// Il choisissait auparavant le point de départ : un réglage enregistré changé
// d'un simple clic, quand on s'attendait à entendre ce passage. Le départ se
// règle désormais par sa poignée (setupMusicStartHandle).
function listenFromWaveform(event) {
    const graph = event.currentTarget;
    if (!lastMusicTimeline || !graph?.clientWidth) return;
    if (pkg.isAnimationInProgress?.()) {
        pkg.showToast?.(t('Arrêtez l\'animation pour écouter la musique seule.'), 'info', t('Musique'), 4000);
        return;
    }
    const rect = graph.getBoundingClientRect();
    const ms = timelineMsAt(event.clientX - rect.left, lastMusicTimeline, rect.width);
    const fromVideoMs = listenFromTimelineMs(ms, lastMusicTimeline, {
        videoMs: lastTimingPlan?.valid ? lastTimingPlan.totalDurationMs : 0,
        listenEndMs: pkg.LISTEN_END_MS || 0,
    });
    // Le bouton « Écouter » devient « Arrêter » : il arrête cette écoute.
    musicListeningFromEnd = pkg.listenToMusic?.({ fromVideoMs }) ? false : null;
    syncListenButtons();
}

// Poignées des points de départ et de fin, posées sur la forme d'onde : sur
// l'axe de la chronologie, chacun est sa propre position dans le fichier.
// Glissement en cours : poignée (`kind`), chronologie et rectangle du graphe
// figés à son début (l'axe bouge avec les bornes — boucle, musique plus
// courte que la vidéo — et la poignée fuirait sous le pointeur), et instant
// visé (ms dans le fichier), null tant que le pointeur n'a pas bougé. `var` :
// lu par renderMusicWaveform, qui peut servir pendant l'évaluation du module.
var musicBoundDrag = null;

// Ce que règle chaque poignée : sa position, ses bornes, si elle est figée,
// et le champ par lequel passe la nouvelle valeur. Fonction plutôt que
// constante : initUIElements s'en sert pendant l'évaluation du module.
function musicBoundHandle(kind) {
    if (kind === 'start') {
        return {
            id: 'musicStartHandle',
            current: () => musicStartMs,
            min: () => 0,
            max: () => maxMusicStartMs(),
            // « Garder la fin du morceau » calcule le départ.
            frozen: () => keepEndingApplies(),
            commit: (ms, snap) => commitMusicStart(ms, { snapToStart: snap }),
        };
    }
    return {
        id: 'musicEndHandle',
        current: () => musicEndMs,
        min: () => Math.min(musicNaturalEndMs, musicStartMs + MIN_MUSIC_AFTER_START_MS),
        max: () => musicNaturalEndMs,
        frozen: () => false,
        commit: (ms, snap) => commitMusicEnd(ms, { snapToEnd: snap }),
    };
}

// Poignées posées sur les points appliqués, avec leur état de curseur
// accessible. Celle qu'on fait glisser reste sous le pointeur.
function syncMusicBoundHandles(timeline) {
    for (const kind of ['start', 'end']) {
        const bound = musicBoundHandle(kind);
        const handle = document.getElementById(bound.id);
        if (!handle || musicBoundDrag?.kind === kind) continue;
        const ms = bound.current();
        handle.style.left = `${timelineX(ms, timeline) / 10}%`;
        handle.setAttribute('aria-valuemin', String(Math.round(bound.min() / 100) / 10));
        handle.setAttribute('aria-valuemax', String(Math.round(bound.max() / 100) / 10));
        handle.setAttribute('aria-valuenow', String(Math.round(ms / 100) / 10));
        handle.setAttribute('aria-valuetext', formatDurationHuman(ms));
        handle.setAttribute('aria-disabled', String(bound.frozen()));
    }
}

// Nouveau point de départ (ms dans le fichier), arrondi au dixième de seconde
// comme le champ « Commencer à », par lequel il passe. `snapToStart` : un
// glissement lâché tout près du début revient au début du fichier.
function commitMusicStart(ms, { snapToStart = false } = {}) {
    if (!inputAudioStart || inputAudioStart.disabled) return;
    const seconds = snapToStart && ms < 300 ? 0 : Math.round(ms / 100) / 10;
    inputAudioStart.value = String(seconds);
    changeRecordValues(inputAudioStart);
}

// Nouveau point de fin, par le champ « Terminer à ». `snapToEnd` : lâché tout
// près de la fin, il revient à la fin du morceau (champ vide).
function commitMusicEnd(ms, { snapToEnd = false } = {}) {
    if (!inputAudioEnd) return;
    const atEnd = snapToEnd && ms > musicNaturalEndMs - 300;
    inputAudioEnd.value = atEnd ? '' : String(Math.round(ms / 100) / 10);
    changeRecordValues(inputAudioEnd);
}

function setupMusicBoundHandles() {
    const graph = document.querySelector('#musicWaveform .music-waveform-graph');
    if (!graph) return;
    for (const kind of ['start', 'end']) {
        const handle = document.getElementById(musicBoundHandle(kind).id);
        if (!handle) continue;
        const label = handle.querySelector('.mw-handle-time');
        const frozen = () => handle.getAttribute('aria-disabled') === 'true';

        handle.addEventListener('pointerdown', (event) => {
            if (frozen() || !lastMusicTimeline || event.button !== 0) return;
            event.preventDefault();
            handle.focus();
            try { handle.setPointerCapture(event.pointerId); } catch (_) {}
            musicBoundDrag = { kind, rect: graph.getBoundingClientRect(), timeline: lastMusicTimeline, ms: null };
            handle.classList.add('dragging');
            if (label) label.textContent = formatStartTime(musicBoundHandle(kind).current());
        });
        handle.addEventListener('pointermove', (event) => {
            if (musicBoundDrag?.kind !== kind) return;
            const bound = musicBoundHandle(kind);
            const { rect, timeline } = musicBoundDrag;
            const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
            const ms = Math.max(bound.min(), Math.min(timelineMsAt(x, timeline, rect.width), bound.max()));
            musicBoundDrag.ms = ms;
            handle.style.left = `${timelineX(ms, timeline) / 10}%`;
            if (label) label.textContent = formatStartTime(ms);
        });
        const endDrag = (commit) => {
            if (musicBoundDrag?.kind !== kind) return;
            const { ms } = musicBoundDrag;
            musicBoundDrag = null;
            handle.classList.remove('dragging');
            if (commit && ms !== null) musicBoundHandle(kind).commit(ms, true);
            else renderMusicWaveform(); // la poignée revient au point appliqué
        };
        handle.addEventListener('pointerup', () => endDrag(true));
        handle.addEventListener('pointercancel', () => endDrag(false));
        handle.addEventListener('lostpointercapture', () => endDrag(true));

        handle.addEventListener('keydown', (event) => {
            const bound = musicBoundHandle(kind);
            const next = musicStartForKey(event.key, {
                currentMs: bound.current(), minMs: bound.min(), maxMs: bound.max(), shift: event.shiftKey,
            });
            if (next === null) return;
            event.preventDefault();
            if (!frozen()) bound.commit(next, false);
        });
    }
}

// Champ « Commencer à » : visible avec une musique, et ramené à la valeur
// réellement appliquée (bornée par la durée de la musique) — sauf pendant la
// saisie, et tant que la durée n'est pas connue (musique en chargement).
// Désactivé quand « Garder la fin du morceau » calcule le départ : il
// l'affiche alors, sans que ce départ calculé ne remplace celui choisi.
function syncMusicStartField() {
    const row = document.getElementById('audioStartRow');
    if (row) row.hidden = !musicTrack.hasFile();
    if (!inputAudioStart) return;
    inputAudioStart.disabled = keepEndingApplies();
    if (!(musicEndMs > 0)) return;
    if (!inputAudioStart.disabled && document.activeElement === inputAudioStart) return;
    const applied = Math.round(musicStartMs / 100) / 10;
    if (Number(inputAudioStart.value) !== applied) inputAudioStart.value = String(applied);
}

// Champ « Terminer à » : même règle ; il affiche la fin appliquée, celle du
// morceau quand aucun point de fin n'est choisi.
function syncMusicEndField() {
    const row = document.getElementById('audioEndRow');
    if (row) row.hidden = !musicTrack.hasFile();
    if (!inputAudioEnd || !(musicEndMs > 0) || document.activeElement === inputAudioEnd) return;
    const applied = String(Math.round(musicEndMs / 100) / 10);
    if (inputAudioEnd.value !== applied) inputAudioEnd.value = applied;
}

// États de l'application
var isAnimationRunning = false;
var isRecording = false;
var isFullscreen = false;

// État visuel du bouton fullscreen
var fullscreenButtonActive = false;

// État « repos / lecture » des commandes d'animation : les boutons d'origine
// du panneau vivent désormais dans #animationControlsSource (masqué) — leur
// display calculé ne dit donc plus rien. Cette variable, posée par
// showStartRecordButtons/showPauseStopButtons et relayée en
// data-playback-state sur #controlBar, est la source de vérité pour
// updateControlBar() et syncTrailPreviewButton().
// var en tête de module : initUIElements() tourne pendant l'évaluation du
// module, avant toute déclaration placée plus bas.
var playbackUiState = 'idle'; // 'idle' | 'running'

// Initialisation des éléments UI avec vérification d'existence
function initUIElements() {
// MENU BDD

// select BDD
selectType = document.getElementById('selectType');
    if (selectType) selectType.addEventListener('change', onSelectionChangedDebounced);
    // Un changement manuel consomme la sélection sauvegardée en attente
    // (pendingTypes) : la résolution différée ne doit plus l'écraser.
    if (selectType) selectType.addEventListener('change', () => { pendingTypes = null; });

selectTerrain = document.getElementById('selectTerrain');
    if (selectTerrain) selectTerrain.addEventListener('change', onSelectionChangedDebounced);

selectDifficulty = document.getElementById('selectDifficulty');
    if (selectDifficulty) selectDifficulty.addEventListener('change', onSelectionChangedDebounced);

selectContainer = document.getElementById('selectContainer');
    if (selectContainer) selectContainer.addEventListener('change', onSelectionChangedDebounced);

// Département (mode Évolution uniquement) : options dynamiques, le Tom
// Select est créé par setEvolutionFilterOptions à l'ouverture d'une base.
selectCounty = document.getElementById('selectCounty');
    if (selectCounty) selectCounty.addEventListener('change', onSelectionChangedDebounced);

// État actuel / trouvailles reçues : propres à la page Mes poses.
selectPosesStatus = document.getElementById('selectPosesStatus');
    if (selectPosesStatus) selectPosesStatus.addEventListener('change', onSelectionChangedDebounced);
selectPosesFinds = document.getElementById('selectPosesFinds');
    if (selectPosesFinds) selectPosesFinds.addEventListener('change', onSelectionChangedDebounced);

// Country/State selects
const selectCountry = document.getElementById('selectCountry');
const selectState = document.getElementById('selectState');
    if (selectCountry) selectCountry.addEventListener('change', onSelectionChangedDebounced);
    if (selectState) selectState.addEventListener('change', onSelectionChangedDebounced);
    // Idem pour la géographie : un choix manuel consomme pendingGeo.
    if (selectCountry) selectCountry.addEventListener('change', () => { pendingGeo = null; });
    if (selectState) selectState.addEventListener('change', () => { pendingGeo = null; });

// Filtres inclusifs (mode principal) : Attributs / Propriétaire / Recherche.
// Options dynamiques reconstruites à chaque chargement
// (refreshAttributeOwnerFilters) ; le champ texte suit le même debounce.
selectAttributes = document.getElementById('selectAttributes');
selectOwners = document.getElementById('selectOwners');
    if (selectAttributes) selectAttributes.addEventListener('change', onSelectionChangedDebounced);
    if (selectOwners) selectOwners.addEventListener('change', onSelectionChangedDebounced);
inputFilterSearch = document.getElementById('inputFilterSearch');
    if (inputFilterSearch) inputFilterSearch.addEventListener('input', onSelectionChangedDebounced);

// datepicker (trouvaille)
const datePickerStart = document.getElementById('datePickerStart');
const datePickerEnd = document.getElementById('datePickerEnd');
    if (datePickerStart) datePickerStart.addEventListener('change', () => { onSelectionChangedDebounced(); updateResetButtonsHighlight(); updateAnimFilterInfo(); });
    if (datePickerEnd) datePickerEnd.addEventListener('change', () => { onSelectionChangedDebounced(); updateResetButtonsHighlight(); updateAnimFilterInfo(); });

// datepicker (pose)
const publishedDatePickerStart = document.getElementById('publishedDatePickerStart');
const publishedDatePickerEnd = document.getElementById('publishedDatePickerEnd');
    if (publishedDatePickerStart) publishedDatePickerStart.addEventListener('change', () => { onSelectionChangedDebounced(); updatePublishedResetButtonsHighlight(); });
    if (publishedDatePickerEnd) publishedDatePickerEnd.addEventListener('change', () => { onSelectionChangedDebounced(); updatePublishedResetButtonsHighlight(); });

// Boutons reset dates (valeurs par défaut de la BDD)
    const btnResetStartDate = document.getElementById('btnResetStartDate');
    const btnResetEndDate = document.getElementById('btnResetEndDate');
    if (btnResetStartDate) btnResetStartDate.addEventListener('click', resetStartDateToDefault);
    if (btnResetEndDate) btnResetEndDate.addEventListener('click', resetEndDateToDefault);

    // Boutons reset dates de publication
    const btnResetPublishedStartDate = document.getElementById('btnResetPublishedStartDate');
    const btnResetPublishedEndDate = document.getElementById('btnResetPublishedEndDate');
    if (btnResetPublishedStartDate) btnResetPublishedStartDate.addEventListener('click', resetPublishedStartDateToDefault);
    if (btnResetPublishedEndDate) btnResetPublishedEndDate.addEventListener('click', resetPublishedEndDateToDefault);

    // Raccourcis de période (mode principal uniquement : les datepickers de
    // filtre n'existent pas dans Évolution/Mes poses).
    document.querySelectorAll('[data-period-shortcut]').forEach((button) => {
        button.addEventListener('click', onFilterPeriodShortcutClick);
    });

    // Bouton "Réinitialiser tous les filtres"
    const btnResetAllFilters = document.getElementById('btnResetAllFilters');
    if (btnResetAllFilters) btnResetAllFilters.addEventListener('click', resetAllFilters);
    // Même action proposée dans la carte Mes Géocaches quand la sélection
    // est vide (#dataNoResults) : délègue au bouton principal des filtres.
    const btnResetFiltersFromData = document.getElementById('btnResetFiltersFromData');
    if (btnResetFiltersFromData && btnResetAllFilters) {
        btnResetFiltersFromData.addEventListener('click', () => btnResetAllFilters.click());
    }

    // Pastilles de filtres actifs sur la carte : délégation — les pastilles
    // sont repeintes à chaque changement de sélection.
    document.getElementById('activeFiltersBar')
        ?.addEventListener('click', onActiveFiltersBarClick);

    // Préréglages nommés de filtres (mode principal uniquement) : menu
    // unique — cliquer le nom applique, les icônes de la ligne renomment et
    // suppriment, l'entrée de bas de menu enregistre la sélection courante.
    // Reconstruit à chaque ouverture pour rester frais sans état local.
    filterPresetMenu = document.getElementById('filterPresetMenu');
    btnFilterPresets = document.getElementById('btnFilterPresets');
    if (filterPresetMenu) filterPresetMenu.addEventListener('click', onFilterPresetMenuClick);
    if (btnFilterPresets) btnFilterPresets.addEventListener('click', refreshFilterPresetMenu);
    refreshFilterPresetMenu();

    // Capturer l'ordre et les libellés canoniques avant toute reconstruction
    // pilotée par les données (le partial statique est la référence métier).
    captureCanonicalFilterOptionSet();

    // Initialiser Tom Select
    if (selectType) initFilterTomSelect(selectType);
    if (selectDifficulty) initFilterTomSelect(selectDifficulty);
    if (selectTerrain) initFilterTomSelect(selectTerrain);
    if (selectContainer) initFilterTomSelect(selectContainer);
    if (selectPosesStatus) initFilterTomSelect(selectPosesStatus);
    if (selectPosesFinds) initFilterTomSelect(selectPosesFinds);
    // Filtres inclusifs : Tom Select dès l'init (résumé = placeholder tant
    // qu'aucune donnée n'a peuplé les options — cf. refreshAttributeOwnerFilters).
    if (selectAttributes) initFilterTomSelect(selectAttributes);
    if (selectOwners) initFilterTomSelect(selectOwners);

    // Initialiser Tempus Dominus sur les datepickers de filtre. Le format
    // affiché suit la préférence de format de date (utils.js) ; les valeurs
    // envoyées au serveur restent en ISO (cf. collectSelectedValues).
    const tdOptions = {
        display: { components: { clock: false } },
        localization: { format: pkg.tdDatePickerFormat() },
    };
    if (datePickerStart) initTempusDominus(datePickerStart, tdOptions);
    if (datePickerEnd) initTempusDominus(datePickerEnd, tdOptions);
    if (publishedDatePickerStart) initTempusDominus(publishedDatePickerStart, tdOptions);
    if (publishedDatePickerEnd) initTempusDominus(publishedDatePickerEnd, tdOptions);

    // Restaurer la sélection si existante
    restoreSelectedValues();

    // Première mise à jour des infos
    updateFilterInfos();

// MENU CARTES

    btnStamenTonerLight = document.getElementById('stamenTonerLight');
    if (btnStamenTonerLight) {
        btnStamenTonerLight.addEventListener('click', function() {
            dbgUi('Bouton Clair cliqué');
            changeStamenTonerStyle.call(this);
        });
    } else {
        console.warn('Bouton stamenTonerLight non trouvé');
    }

    btnStamenTonerDark = document.getElementById('stamenTonerDark');
    if (btnStamenTonerDark) {
        btnStamenTonerDark.addEventListener('click', function() {
            dbgUi('Bouton Sombre cliqué');
            changeStamenTonerStyle.call(this);
        });
    } else {
        console.warn('Bouton stamenTonerDark non trouvé');
    }

    // Champs pour les options de la carte vectorielle
    cpStrokeColor = document.getElementById('fieldVectorMapStrokeColor');
    if (cpStrokeColor) cpStrokeColor.addEventListener('change', changecpStrokeColor);

    cpFillColor = document.getElementById('fieldVectorMapFillColor');
    if (cpFillColor) cpFillColor.addEventListener('change', changecpfillColor);

    cpBackgroundColor = document.getElementById('fieldVectorMapBackgroundColor');
    if (cpBackgroundColor) cpBackgroundColor.addEventListener('change', changecpBackgroundColor);

    strokeWidth = document.getElementById('fieldVectorMapStrokeWidth');
    if (strokeWidth) {
        strokeWidth.addEventListener('change', changestrokeWidth);
        strokeWidth.addEventListener('input', updateStrokeWidthValue);
    }

    // Initialiser la valeur du slider
    updateStrokeWidthValue();

// Champs pour les options de la carte Toner Stamen
const tonerStyleElements = document.getElementsByClassName("changeTonerStyle");
Array.from(tonerStyleElements).forEach(function(element) {
    element.addEventListener("click", changeStamenTonerStyle);
});


// POINTS
// Colorpickers
// --- in
    cpPointCenterColor = document.getElementById('pointCenterColor');
    if (cpPointCenterColor) cpPointCenterColor.addEventListener('change', changePointStyleUI);

// -- out
    cpPointBorderColor = document.getElementById('pointBorderColor');
    if (cpPointBorderColor) cpPointBorderColor.addEventListener('change', changePointStyleUI);

// Radio buttons
// --- in
    radioFillColorPoint = document.getElementsByName('fillColorPoint');
radioFillColorPoint.forEach(radio => {
    radio.addEventListener('change', () => changePointStyleUI(radio));
});
// -- out
    radioborderColorPoint = document.getElementsByName('borderColorPoint');
radioborderColorPoint.forEach(radio => {
    radio.addEventListener('change', () => changePointStyleUI(radio));
});

// sliders et input associé
// --- in
const sliderSizePoint = document.getElementById('sliderSizePoint');
const inputSizePoint = document.getElementById('inputSizePoint');
    if (sliderSizePoint) sliderSizePoint.addEventListener('change', changePointStyleUI);
    if (inputSizePoint) inputSizePoint.addEventListener('change', changePointStyleUI);

// -- out
const sliderSizeBorder = document.getElementById('sliderSizeBorder');
const inputSizeBorder = document.getElementById('inputSizeBorder');
    if (sliderSizeBorder) sliderSizeBorder.addEventListener('change', changePointStyleUI);
    if (inputSizeBorder) inputSizeBorder.addEventListener('change', changePointStyleUI);

// switch
    switchIconeVectoriel = document.getElementById('switchIconeVectoriel');
    if (switchIconeVectoriel) switchIconeVectoriel.addEventListener('change', changePointStyleUI);
    // Libellés latéraux du switch Icône/Vectoriel : chacun force son état
    // (cliquer « Vectoriel » alors qu'il est actif ne doit pas repasser en
    // icône), d'où un état explicite plutôt qu'une bascule.
    document.getElementById('labelPointModeIcone')?.addEventListener('click', () => {
        if (switchIconeVectoriel?.checked) {
            switchIconeVectoriel.checked = false;
            switchIconeVectoriel.dispatchEvent(new Event('change'));
        }
    });
    document.getElementById('labelPointModeVectoriel')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (switchIconeVectoriel && !switchIconeVectoriel.checked) {
            switchIconeVectoriel.checked = true;
            switchIconeVectoriel.dispatchEvent(new Event('change'));
        }
    });
    document.getElementById('switchPointAppear')?.addEventListener('change', changePointStyleUI);
    document.getElementById('selectPointRecentGlow')?.addEventListener('change', changePointStyleUI);
    initOwnerPointControls();
    initDnfPointControls();
    initPosesEffectsControls();

// select
    selectShape = document.getElementById('selectShape');
    if (selectShape) {
        selectShape.addEventListener('change', changePointStyleUI);
        // Pas de remove_button : ce champ doit toujours avoir une valeur.
        initTomSelect(selectShape, { maxItems: 1, plugins: [] });
    }

// ANIMATION DE LA CARTE
// Boutons
const btnStartAnimation = document.getElementById('btnStartAnimation');
    if (btnStartAnimation) btnStartAnimation.addEventListener('click', clickStartAnimationPrepared);

const btnRecordAnimation = document.getElementById('btnRecordAnimation');
    if (btnRecordAnimation) btnRecordAnimation.addEventListener('click', clickRecordAnimation);

    inputDaysPerSecond = document.getElementById('inputDaysPerSecond');
    if (inputDaysPerSecond) inputDaysPerSecond.addEventListener('input', () => editRhythmField('rate'));
    inputTotalDuration = document.getElementById('inputTotalDuration');
    if (inputTotalDuration) inputTotalDuration.addEventListener('input', () => editRhythmField('duration'));
    inputExtraEndTime = document.getElementById('inputExtraEndTime');
    if (inputExtraEndTime) inputExtraEndTime.addEventListener('input', changeAnimationValues);
    selectRhythmPreset = document.getElementById('selectRhythmPreset');
    if (selectRhythmPreset) {
        selectRhythmPreset.addEventListener('change', () => {
            const preset = RHYTHM_PRESETS[selectRhythmPreset.value];
            if (preset === undefined) return;
            pkg.options.animation.daysPerSecond = preset;
            if (inputDaysPerSecond) inputDaysPerSecond.value = String(preset);
            // Un préréglage définit un rythme : sortir des modes durée/musique.
            setRhythmMode('rate');
            refreshTimingPlan();
        });
    }
    // Modes de rythme exclusifs : rate / duration / music.
    for (const [id, mode] of [['rhythmModeRate', 'rate'], ['rhythmModeDuration', 'duration'], ['rhythmModeMusic', 'music']]) {
        const radio = document.getElementById(id);
        if (!radio) continue;
        radio.addEventListener('change', () => { if (radio.checked) setRhythmMode(mode); });
        // Clic sur le bouton : amener le curseur dans le champ qu'il pilote.
        // Seulement au pointeur (cible ≠ radio) : au clavier, les flèches
        // doivent continuer à parcourir le groupe de boutons. Différé, car
        // l'activation du label rend le focus au radio après ce handler.
        radio.closest('label')?.addEventListener('click', (event) => {
            if (event.target === radio) return;
            // « Sur la musique » grisé faute de fichier : mener là où on le choisit.
            if (radio.disabled) {
                if (mode === 'music') showBsTab(document.getElementById('musicConfigTab'));
                return;
            }
            setTimeout(() => focusRhythmField(mode), 0);
        });
    }
    const btnUnlinkAudio = document.getElementById('btnUnlinkAudio');
    if (btnUnlinkAudio) {
        btnUnlinkAudio.addEventListener('click', () => setRhythmMode('rate'));
    }
    // Suivi de caméra : préférence globale d'animation (pas un réglage de
    // thème), appliquée à la prochaine lecture ou au prochain enregistrement.
    const switchCameraFollow = document.getElementById('switchCameraFollow');
    const selectCameraDynamism = document.getElementById('selectCameraDynamism');
    const selectCameraTarget = document.getElementById('selectCameraTarget');
    if (switchCameraFollow) {
        switchCameraFollow.addEventListener('change', () => {
            pkg.options.animation.cameraFollow = switchCameraFollow.checked;
            // syncCameraFollowControls() arme aussi le préchargement des tuiles.
            syncCameraFollowControls();
            refreshTimingPlan();
        });
    }
    if (selectCameraDynamism) {
        selectCameraDynamism.addEventListener('change', () => {
            pkg.options.animation.cameraDynamism = Math.min(4, Math.max(1, Number(selectCameraDynamism.value) || 2));
            refreshTimingPlan();
        });
    }
    const cbCameraReturnHome = document.getElementById('cbCameraReturnHome');
    if (cbCameraReturnHome) {
        cbCameraReturnHome.addEventListener('change', () => {
            pkg.options.animation.cameraReturnHome = cbCameraReturnHome.checked;
            refreshTimingPlan();
        });
    }
    const cbCameraPreferHome = document.getElementById('cbCameraPreferHome');
    if (cbCameraPreferHome) {
        cbCameraPreferHome.addEventListener('change', () => {
            pkg.options.animation.cameraPreferHome = cbCameraPreferHome.checked;
            refreshTimingPlan();
        });
    }
    // Plage « Données » étendue aux événements des couches annexes affichées :
    // ré-ancre les bornes encore « au défaut » sur la nouvelle étendue.
    const checkAnimExtendSide = document.getElementById('checkAnimExtendSide');
    if (checkAnimExtendSide) {
        checkAnimExtendSide.addEventListener('change', () => {
            pkg.options.animation.extendSideEvents = checkAnimExtendSide.checked;
            refreshAnimDateDefaults();
            refreshTimingPlan();
        });
    }
    if (selectCameraTarget) {
        selectCameraTarget.addEventListener('change', () => {
            pkg.options.animation.cameraFollowMode = selectCameraTarget.value === 'trail' ? 'trail' : 'days';
            syncCameraFollowControls();
            refreshTimingPlan();
        });
    }
    const btnGoTrailTab = document.getElementById('btnGoTrailTab');
    if (btnGoTrailTab) btnGoTrailTab.addEventListener('click', () => {
        showBsTab(document.querySelector('#mainTabs a[href="#style"]'));
        showBsTab(document.querySelector('a[href="#tabTrail"]'));
    });

const btnStopAnimation = document.getElementById('btnStopAnimation');
    if (btnStopAnimation) btnStopAnimation.addEventListener('click', () => {
        pkg.stopAnimation();
        showStartRecordButtons();
        updateControlBar();
    });

    const btnPauseAnimation = document.getElementById('btnPauseAnimation');
    // Pas la fonction nue : l'Event du clic atterrirait dans le paramètre
    // `reinitialisation` (truthy) et basculerait le bouton sans jamais pauser —
    // même raison que le wrapper de btnPauseBar ci-dessous.
    if (btnPauseAnimation) btnPauseAnimation.addEventListener('click', () => toggleButtonAnimationPauseAndRestart());

    // Contrôles plein écran
    const btnFullscreenMode = document.getElementById('btnFullscreenMode');
    if (btnFullscreenMode) btnFullscreenMode.addEventListener('click', toggleFullscreenMode);

    const btnStartBar = document.getElementById('btnStartBar');
    if (btnStartBar) btnStartBar.addEventListener('click', () => {
        clickStartAnimationPrepared();
    });

    const btnRecordBar = document.getElementById('btnRecordBar');
    if (btnRecordBar) btnRecordBar.addEventListener('click', () => {
        clickRecordAnimation();
    });

    const btnPauseBar = document.getElementById('btnPauseBar');
    if (btnPauseBar) btnPauseBar.addEventListener('click', () => {
        toggleButtonAnimationPauseAndRestart();
        updateControlBar();
    });

    const btnStopBar = document.getElementById('btnStopBar');
    if (btnStopBar) btnStopBar.addEventListener('click', () => {
        pkg.stopAnimation();
        showStartRecordButtons();
        updateControlBar();
    });

    const btnToggleFullscreen = document.getElementById('btnToggleFullscreen');
    if (btnToggleFullscreen) btnToggleFullscreen.addEventListener('click', toggleFullscreenFromButton);

    // Actions rapides de la barre d'outils collante : simples relais vers les
    // boutons d'origine du panneau Animation, qui portent toute la logique et
    // leurs gardes (hasAnimationData, timing valide, ...).
    const quickActionsMap = {
        btnQuickPreview: 'btnStartAnimation',
        btnQuickExport: 'btnRecordAnimation',
        btnQuickPause: 'btnPauseAnimation',
        btnQuickStop: 'btnStopAnimation',
    };
    for (const [quickId, sourceId] of Object.entries(quickActionsMap)) {
        const quickBtn = document.getElementById(quickId);
        if (quickBtn) quickBtn.addEventListener('click', () => {
            document.getElementById(sourceId)?.click();
        });
    }

    // Bouton d'import de l'état vide : délègue à l'input fichier de l'onglet
    // Données (son écouteur 'change' lance l'upload automatiquement).
    const btnEmptyStateImport = document.getElementById('btnEmptyStateImport');
    if (btnEmptyStateImport) {
        btnEmptyStateImport.addEventListener('click', () => {
            document.getElementById('file-input')?.click();
        });
    }

    // Datepickers Animation (Tempus Dominus)
    const animDateStart = document.getElementById('animDateStart');
    const animDateEnd = document.getElementById('animDateEnd');
    if (animDateStart) {
        initTempusDominus(animDateStart, { display: { components: { clock: false } }, localization: { format: pkg.tdDatePickerFormat() } });
        // Les dates seront pré-remplies dans setPickerDates() quand la BDD sera chargée
        animDateStart.addEventListener('change', () => {
            const parsedDate = pkg.parseDateInput(animDateStart.value);
            pkg.options.animation.dateStart = parsedDate;
            updateResetAnimButtonsHighlight();
            updateDeltaDaysAndTimes();
        });
    }
    if (animDateEnd) {
        initTempusDominus(animDateEnd, { display: { components: { clock: false } }, localization: { format: pkg.tdDatePickerFormat() } });
        // Les dates seront pré-remplies dans setPickerDates() quand la BDD sera chargée
        animDateEnd.addEventListener('change', () => {
            const parsedDate = pkg.parseDateInput(animDateEnd.value);
            pkg.options.animation.dateEnd = parsedDate;
            updateResetAnimButtonsHighlight();
            updateDeltaDaysAndTimes();
            // Échelle de la couche de zones calculée sur le jour de fin.
            pkg.refreshZoneLayer?.();
        });
    }

    // Boutons reset dates Animation
    const btnResetAnimStartDate = document.getElementById('btnResetAnimStartDate');
    const btnResetAnimEndDate = document.getElementById('btnResetAnimEndDate');
    if (btnResetAnimStartDate) btnResetAnimStartDate.addEventListener('click', resetAnimStartDateToDefault);
    if (btnResetAnimEndDate) btnResetAnimEndDate.addEventListener('click', resetAnimEndDateToDefault);
    // Initialiser les tooltips Bootstrap 5
    pkg.initBsTooltips();

    // Initialiser l'état des contrôles (boutons principaux et barre latérale)
    dbgUi("=== INITIALISATION DES CONTROLES ===");
    showStartRecordButtons();
    dbgUi("Appel updateDataAvailabilityUI depuis initUIElements");
    updateDataAvailabilityUI();

    // Suggestion « prochaine étape » de la carte Mes Géocaches : le bouton
    // Style mène au thème ; Prévisualiser ouvre l'onglet Animation et lance la
    // lecture si les réglages sont déjà valides (sinon la simple navigation
    // laisse l'utilisateur corriger ce qui bloque).
    const btnGoStyleTab = document.getElementById('btnGoStyleTab');
    if (btnGoStyleTab) btnGoStyleTab.addEventListener('click', () => {
        showBsTab(document.querySelector('#mainTabs a[href="#style"]'));
    });
    const btnGoPreview = document.getElementById('btnGoPreview');
    if (btnGoPreview) btnGoPreview.addEventListener('click', () => {
        showBsTab(document.querySelector('#mainTabs a[href="#animation"]'));
        const btnStart = document.getElementById('btnStartAnimation');
        if (btnStart && !btnStart.disabled) btnStart.click();
    });

    // Initialiser l'apparence du bouton fullscreen
    updateFullscreenButtonAppearance();

    // FLASH
    // select pour le mode de flash
    selectFlashMode = document.getElementById('selectFlashMode');
    if (selectFlashMode) {
        selectFlashMode.addEventListener('change', () => changeFlashValues(selectFlashMode));
        // Initialiser Tom Select
        // Pas de remove_button : ce champ doit toujours avoir une valeur
        // (comme un <select> natif), "Pas de flash" étant déjà une option explicite.
        initTomSelect(selectFlashMode, { maxItems: 1, plugins: [] });
    }
    // inputs
    inputTimeFlash = document.getElementById('inputTimeFlash');
    if (inputTimeFlash) {
        inputTimeFlash.addEventListener('input', changeFlashValues);
        inputTimeFlash.addEventListener('blur', validateTimeFlash); // Validation seulement à la perte de focus
    }

    inputSizeFlash = document.getElementById('inputSizeFlash');
    if (inputSizeFlash) {
        inputSizeFlash.addEventListener('input', changeFlashValues);
        inputSizeFlash.addEventListener('blur', validateSizeFlash); // Validation seulement à la perte de focus
    }

    // colorpickers
    cpFlashColor = document.getElementById('flashColor');
    if (cpFlashColor) {
        // 'input' en plus de 'change' : la couleur suit le sélecteur pendant qu'on
        // le déplace, comme la taille et la durée du flash (elles aussi sur
        // 'input'), sans attendre la validation de la boîte de dialogue.
        cpFlashColor.addEventListener('input', changeFlashValues);
        cpFlashColor.addEventListener('change', changeFlashValues);
    }

    // colorpicker du contour des formes qui en ont un
    cpFlashBorderColor = document.getElementById('flashBorderColor');
    if (cpFlashBorderColor) {
        cpFlashBorderColor.addEventListener('input', changeFlashValues);
        cpFlashBorderColor.addEventListener('change', changeFlashValues);
    }

    // radio buttons pour les couleurs du flash
    const radioFlashColor = document.getElementsByName('flashColor');
    radioFlashColor.forEach(radio => {
        radio.addEventListener('change', () => changeFlashColorType(radio));
    });

    // radio buttons pour la couleur du contour
    const radioFlashBorderColor = document.getElementsByName('flashBorderColor');
    radioFlashBorderColor.forEach(radio => {
        radio.addEventListener('change', () => changeFlashBorderColorType(radio));
    });

    // Bouton « Aperçu du flash » : l'état pressé reflète la réalité côté
    // carte (le basculement peut être refusé : pas idle, forme « aucun »,
    // aucune cache à l'écran) — même contrat que l'aperçu du trajet.
    document.getElementById('btnFlashPreview')?.addEventListener('click', () => {
        pkg.toggleFlashPreview?.();
        syncFlashPreviewButton();
    });
    syncFlashPreviewButton();

    // Flash de disparition (page du mode Évolution uniquement)
    initDisappearFlashControls();

    // Traits de déplacement (page principale uniquement)
    initTrailControls();

    // INFOS
    // checkboxes
    cbDisplayTitle = document.getElementById('cbDisplayTitle');
    if (cbDisplayTitle) cbDisplayTitle.addEventListener('change', changeInfosValues);

    cbDisplayNumberofCaches = document.getElementById('cbDisplayNumberofCaches');
    if (cbDisplayNumberofCaches) cbDisplayNumberofCaches.addEventListener('change', changeInfosValues);

    cbDisplayCurrentDate = document.getElementById('cbDisplayCurrentDate');
    if (cbDisplayCurrentDate) cbDisplayCurrentDate.addEventListener('change', changeInfosValues);

    // Légende DNF / caches posées : n'existe que sur la page principale.
    cbDisplayLegend = document.getElementById('cbDisplayLegend');
    if (cbDisplayLegend) cbDisplayLegend.addEventListener('change', changeInfosValues);

    // Modèle de la ligne d'infos : texte libre avec balises — {date}/
    // {actives}/{placees}/{archivees}/{total} en mode Évolution, {date}/
    // {trouvees}/{total}/{pct} en mode principal. Les boutons insèrent la
    // balise à la position du curseur.
    inputInfosTemplate = document.getElementById('inputInfosTemplate');
    if (inputInfosTemplate) inputInfosTemplate.addEventListener('input', changeInfosTemplate);
    document.querySelectorAll('[data-info-tag]').forEach(btn => {
        btn.addEventListener('click', () => insertInfosTemplateTag(btn.dataset.infoTag));
    });
    document.querySelectorAll('[data-infos-tag]').forEach(btn => {
        btn.addEventListener('click', () => insertInfosTemplateTag(btn.dataset.infosTag));
    });

    // inputs
    inputTitle = document.getElementById('inputTitle');
    if (inputTitle) inputTitle.addEventListener('input', changeInfosValues);

    // textareas
    inputTitleCss = document.getElementById('inputTitleCss');
    inputInfosCss = document.getElementById('inputInfosCss');
    beginOverlayCssDefaultsLoad();

    // boutons
    btnTitleCss = document.getElementById('btnTitleCss');
    if (btnTitleCss) {
        btnTitleCss.addEventListener('click', () => {
            try {
                const value = inputTitleCss ? inputTitleCss.value : '';
                pkg.changeTitleCssValues(value);
                dbgUi('[CSS] TitleFrame appliqué:', value.substring(0, 100));
            } catch(e) { console.warn('[CSS] TitleFrame erreur', e); }
        });
    }

    btnInfosCss = document.getElementById('btnInfosCss');
    if (btnInfosCss) {
        btnInfosCss.addEventListener('click', () => {
            try {
                const value = inputInfosCss ? inputInfosCss.value : '';
                pkg.changeInfosCssValues(value);
                dbgUi('[CSS] InfosFrame appliqué:', value.substring(0, 100));
            } catch(e) { console.warn('[CSS] InfosFrame erreur', e); }
        });
    }

    initCssAssistant();

    // Spans dans Frame Infos
    spanNbCaches = document.getElementById('spanNbCaches');
    spanCurrentDate = document.getElementById('spanCurrentDate');

    // OPTIONS
    // Sélecteurs simples natifs (comme #selectTheme) : pas de Tom Select,
    // sinon maxItems:null + plugin remove_button les affichent en multi-sélection.
    selectLanguage = document.getElementById('selectLanguage');
    if (selectLanguage) {
        selectLanguage.addEventListener('change', changeOptionsValues);
    }

    // Sélecteur simple natif (comme #selectLanguage) : pas de Tom Select.
    selectDateFormat = document.getElementById('selectDateFormat');
    if (selectDateFormat) {
        selectDateFormat.addEventListener('change', changeDateFormat);
    }

    // Unité des températures : même sélecteur natif ; son effet est immédiat
    // dans les affichages qui écoutent TEMPERATURE_UNIT_EVENT.
    selectTemperatureUnit = document.getElementById('selectTemperatureUnit');
    if (selectTemperatureUnit) {
        selectTemperatureUnit.addEventListener('change', changeTemperatureUnit);
    }

    switchCheckVersionOnline = document.getElementById('switchCheckVersionOnline');
    if (switchCheckVersionOnline) {
        switchCheckVersionOnline.addEventListener('change', changeOptionsValues);
    }

    // Select profil par défaut (Tom Select) — un seul thème peut être choisi
    const selectDefaultProfile = document.getElementById('selectDefaultProfile');
    if (selectDefaultProfile) initTomSelect(selectDefaultProfile, { maxItems: 1, plugins: [] });

    // boutons
    buttonCheckVersion = document.getElementById('buttonCheckVersion');
    if (buttonCheckVersion) buttonCheckVersion.addEventListener('click', () => pkg.checkVersion("manual"));

    buttonHome = document.getElementById('buttonHome');
    if (buttonHome) buttonHome.addEventListener('click', pkg.openHomePage);

    // Les boutons ne sont rendus que si l'application tourne sous launcher.py
    // (cf. `can_quit` dans app.html pour le bandeau, menu_options.html pour
    // l'onglet Préférences).
    bindQuitButtons();

    inputMapCenterLat = document.getElementById('inputMapCenterLat');
    inputMapCenterLon = document.getElementById('inputMapCenterLon');
    inputMapCenterCombined = document.getElementById('inputMapCenterCombined');
    inputMapDefaultZoom = document.getElementById('inputMapDefaultZoom');
    fieldLat = document.getElementById('fieldLat');
    fieldLon = document.getElementById('fieldLon');
    fieldCombined = document.getElementById('fieldCombined');
    if (inputMapCenterLat) {
        inputMapCenterLat.addEventListener('blur', saveMapCenterSettings);
        inputMapCenterLat.addEventListener('keydown', onMapCenterKeyDown);
    }
    if (inputMapCenterLon) {
        inputMapCenterLon.addEventListener('blur', saveMapCenterSettings);
        inputMapCenterLon.addEventListener('keydown', onMapCenterKeyDown);
    }
    if (inputMapCenterCombined) {
        inputMapCenterCombined.addEventListener('blur', onCombinedCenterBlur);
        inputMapCenterCombined.addEventListener('keydown', onMapCenterKeyDown);
    }
    if (inputMapDefaultZoom) {
        inputMapDefaultZoom.addEventListener('input', setMapZoomValidity);
        inputMapDefaultZoom.addEventListener('blur', saveMapCenterSettings);
        inputMapDefaultZoom.addEventListener('keydown', onMapCenterKeyDown);
    }

    btnUseCurrentMapCenter = document.getElementById('btnUseCurrentMapCenter');
    if (btnUseCurrentMapCenter) btnUseCurrentMapCenter.addEventListener('click', applyCurrentMapViewAsDefault);

    // Cadrage de la carte : « fit » (emprise des données) ou « custom »
    // (centre et zoom ci-dessous). Bascule les deux blocs de la carte.
    selectMapFraming = document.getElementById('selectMapFraming');
    mapFramingFitBlock = document.getElementById('mapFramingFitBlock');
    mapFramingCustomBlock = document.getElementById('mapFramingCustomBlock');
    btnFitDataView = document.getElementById('btnFitDataView');
    if (selectMapFraming) selectMapFraming.addEventListener('change', onMapFramingChange);
    if (btnFitDataView) btnFitDataView.addEventListener('click', () => pkg.fitViewOnData?.({ force: true }));

    // Sort des locationless (comptées sans point, ou affichées) : préférence
    // globale du mode principal — le select n'existe pas sur la page Évolution
    // (menu_data_evolution.html n'inclut pas menu_filtre.html).
    selectLocationlessDisplay = document.getElementById('selectLocationlessDisplay');
    if (selectLocationlessDisplay) {
        selectLocationlessDisplay.addEventListener('change', onLocationlessDisplayChange);
    }

    // Sources affichées (géocaches / Lab Caches / les deux) : préférence
    // globale du mode principal — le select n'existe pas sur la page
    // Évolution (menu_data_evolution.html n'inclut pas menu_filtre.html).
    selectDiscoverySources = document.getElementById('selectDiscoverySources');
    if (selectDiscoverySources) {
        selectDiscoverySources.addEventListener('change', onDiscoverySourcesChange);
    }

    // Segmented control : chaque radio porte le mode qu'il active, plutôt qu'un
    // unique bouton dont l'effet dépendait de l'état courant.
    latLonModeCombined = document.getElementById('latLonModeCombined');
    latLonModeSplit = document.getElementById('latLonModeSplit');
    if (latLonModeCombined) latLonModeCombined.addEventListener('change', () => setLatLonMode(true));
    if (latLonModeSplit) latLonModeSplit.addEventListener('change', () => setLatLonMode(false));
    // Mode combiné par défaut
    setLatLonMode(true);

    // Initialiser les éléments du menu paramètres
    initOptionsElements();
}

// Initialisation des éléments du menu paramètres
function initOptionsElements() {
    // ENREGISTREMENT
    // Sélecteur simple natif (comme #selectTheme) : pas de Tom Select.
    selectRecordMode = document.getElementById('selectRecordMode');
    if (selectRecordMode) {
        selectRecordMode.addEventListener('change', onRecordModeChange);
    }
    selectRecordQualityProfile = document.getElementById('selectRecordQualityProfile');
    if (selectRecordQualityProfile) {
        selectRecordQualityProfile.addEventListener('change', applyRecordingQualityProfile);
    }
    recordAdvancedSettings = document.getElementById('recordAdvancedSettings');
    inputRecordFps = document.getElementById('inputRecordFps');
    if (inputRecordFps) {
        inputRecordFps.addEventListener('input', onRecordingQualityInput);
        inputRecordFps.addEventListener('blur', () => finalizeRecordingNumberInput(
            inputRecordFps, normalizeRecordingFps, RECORDING_LIMITS.fps
        ));
    }
    inputRecordBitrate = document.getElementById('inputRecordBitrate');
    if (inputRecordBitrate) {
        inputRecordBitrate.addEventListener('input', onRecordingQualityInput);
        inputRecordBitrate.addEventListener('blur', () => finalizeRecordingNumberInput(
            inputRecordBitrate, normalizeRecordingBitrateMbps, RECORDING_LIMITS.bitrateMbps
        ));
    }
    selectRecordResolution = document.getElementById('selectRecordResolution');
    selectRecordColorFidelity = document.getElementById('selectRecordColorFidelity');
    if (selectRecordColorFidelity) {
        selectRecordColorFidelity.addEventListener('change', () => {
            changeRecordValues();
            updateColorFidelityWarning();
        });
    }
    if (selectRecordResolution) {
        selectRecordResolution.addEventListener('change', () => {
            changeRecordValues();
            raiseRecordBitrateForResolution();
            updateRecordResolutionWarning();
        });
    }
    selectRecordMime = document.getElementById('selectRecordMime');
    if (selectRecordMime) {
        selectRecordMime.addEventListener('change', () => {
            // Choix explicite : il remplace le repli affiché d'office.
            recordMimeShownFallback = null;
            const mime = selectRecordMime.value;
            if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported && !MediaRecorder.isTypeSupported(mime)) {
                pkg.showToast && pkg.showToast(
                    t('Ce format vidéo n\'est pas supporté par votre navigateur et sera ignoré au démarrage de l\'enregistrement.'),
                    'warning', t('Format non supporté'), 6000
                );
            }
            changeRecordValues();
        });
        // Sélecteur simple natif (comme #selectTheme) : pas de Tom Select.
    }
    // Enveloppes `() => changeRecordValues()` et non la fonction nue : passée
    // directement, elle recevrait l'objet Event dans son paramètre `field`, qui
    // attend un champ de formulaire.
    inputRecordSlowdown = document.getElementById('inputRecordSlowdown');
    if (inputRecordSlowdown) {
        inputRecordSlowdown.addEventListener('input', () => {
            setRecordingInputValidity(inputRecordSlowdown, RECORDING_LIMITS.slowdownFactor);
            changeRecordValues();
        });
        inputRecordSlowdown.addEventListener('blur', () => finalizeRecordingNumberInput(
            inputRecordSlowdown, normalizeRecordingSlowdownFactor, RECORDING_LIMITS.slowdownFactor
        ));
    }
    inputRecordScaleFactor = document.getElementById('inputRecordScaleFactor');
    if (inputRecordScaleFactor) {
        inputRecordScaleFactor.addEventListener('input', () => {
            setRecordingInputValidity(inputRecordScaleFactor, RECORDING_LIMITS.scaleFactor);
            changeRecordValues();
        });
        inputRecordScaleFactor.addEventListener('blur', () => finalizeRecordingNumberInput(
            inputRecordScaleFactor, normalizeRecordingScaleFactor, RECORDING_LIMITS.scaleFactor
        ));
    }
    inputRecordFileName = document.getElementById('inputRecordFileName');
    if (inputRecordFileName) {
        inputRecordFileName.addEventListener('input', () => changeRecordValues());
        // Le thème actif a pu changer depuis le dernier affichage.
        inputRecordFileName.addEventListener('focus', () => updateRecordFileNameHint());
    }
    cbRecordNormalize = document.getElementById('cbRecordNormalize');
    if (cbRecordNormalize) cbRecordNormalize.addEventListener('change', () => changeRecordValues());
    // Audio utilisateur
    cbRecordAudioEnable = document.getElementById('cbRecordAudioEnable');
    if (cbRecordAudioEnable) cbRecordAudioEnable.addEventListener('change', () => { changeRecordValues(); syncMusicTabDot(); });
    inputAudioVolume = document.getElementById('inputAudioVolume');
    if (inputAudioVolume) {
        inputAudioVolume.addEventListener('input', () => {
            showAudioVolume(volumeFromSlider(inputAudioVolume.value));
            // Réglé à la main : ce n'est plus le niveau standard.
            if (cbAudioNormalize?.checked) cbAudioNormalize.checked = false;
            changeRecordValues();
        });
    }
    cbAudioTrimSilence = document.getElementById('cbAudioTrimSilence');
    if (cbAudioTrimSilence) cbAudioTrimSilence.addEventListener('change', () => changeRecordValues());
    setupPlaylistEditor();
    cbAudioKeepEnding = document.getElementById('cbAudioKeepEnding');
    if (cbAudioKeepEnding) cbAudioKeepEnding.addEventListener('change', () => changeRecordValues());
    cbAudioFadeOut = document.getElementById('cbAudioFadeOut');
    if (cbAudioFadeOut) cbAudioFadeOut.addEventListener('change', () => changeRecordValues());
    cbAudioLoop = document.getElementById('cbAudioLoop');
    if (cbAudioLoop) cbAudioLoop.addEventListener('change', () => changeRecordValues());
    cbAudioFadeIn = document.getElementById('cbAudioFadeIn');
    if (cbAudioFadeIn) cbAudioFadeIn.addEventListener('change', () => changeRecordValues());
    // Durées de fondu : appliquées à la validation du champ, comme le départ.
    inputAudioFadeInSeconds = document.getElementById('inputAudioFadeInSeconds');
    if (inputAudioFadeInSeconds) inputAudioFadeInSeconds.addEventListener('change', () => changeRecordValues());
    inputAudioFadeOutSeconds = document.getElementById('inputAudioFadeOutSeconds');
    if (inputAudioFadeOutSeconds) inputAudioFadeOutSeconds.addEventListener('change', () => changeRecordValues());
    cbAudioNormalize = document.getElementById('cbAudioNormalize');
    if (cbAudioNormalize) cbAudioNormalize.addEventListener('change', () => changeRecordValues());
    cbAudioLoopCrossfade = document.getElementById('cbAudioLoopCrossfade');
    if (cbAudioLoopCrossfade) cbAudioLoopCrossfade.addEventListener('change', () => changeRecordValues());
    inputAudioLoopCrossfadeSeconds = document.getElementById('inputAudioLoopCrossfadeSeconds');
    if (inputAudioLoopCrossfadeSeconds) inputAudioLoopCrossfadeSeconds.addEventListener('change', () => changeRecordValues());
    // Point de départ : appliqué à la validation du champ (pas à chaque
    // frappe, qui recalculerait le plan sur une valeur incomplète).
    inputAudioStart = document.getElementById('inputAudioStart');
    if (inputAudioStart) inputAudioStart.addEventListener('change', () => changeRecordValues());
    // Point de fin : même règle.
    inputAudioEnd = document.getElementById('inputAudioEnd');
    if (inputAudioEnd) inputAudioEnd.addEventListener('change', () => changeRecordValues());
    // Un clic sur la forme d'onde fait écouter à partir de là ; sa poignée
    // règle le point de départ.
    document.querySelector('#musicWaveform .music-waveform-graph')
        ?.addEventListener('click', (event) => listenFromWaveform(event));
    setupMusicBoundHandles();
    // Menu des musiques récentes (rempli par renderRecentMusicMenu).
    document.getElementById('recentMusicMenu')?.addEventListener('click', (event) => {
        const remove = event.target.closest('[data-remove-file]');
        if (remove) {
            // Le menu reste ouvert : plusieurs musiques peuvent être retirées.
            event.stopPropagation();
            removeRecentMusic(remove.dataset.removeFile);
            return;
        }
        const item = event.target.closest('[data-file]');
        if (item) loadRecentMusic(item.dataset.file);
    });
    document.getElementById('btnRecentMusic')?.addEventListener('show.bs.dropdown', refreshRecentMusicStorage);
    // Écoute seule, et tête de lecture de la forme d'onde.
    document.getElementById('btnMusicListen')?.addEventListener('click', () => toggleMusicListening(false));
    document.getElementById('btnMusicListenEnd')?.addEventListener('click', () => toggleMusicListening(true));
    document.addEventListener('mygcflow:music-playback', (event) => onMusicPlayback(event.detail));
    // Après la déclaration de tous les champs : mémorise le dernier manipulé
    // pour cibler l'indicateur « Enregistré ✓ ».
    trackRecordFieldTouches();

    inputAudioFile = document.getElementById('inputAudioFile');
    if (inputAudioFile) {
        // Gérer la sélection/désélection d'un fichier audio
        inputAudioFile.addEventListener('change', function() {
            if (this.files && this.files.length > 0) selectMusic(this.files[0]);
            else clearMusic();
        });
    }
    // La musique rechargée au démarrage n'est pas dans le champ fichier : ce
    // bouton est le seul moyen de s'en défaire (« Inclure » ne fait que
    // l'exclure de la vidéo).
    const btnAudioFileRemove = document.getElementById('btnAudioFileRemove');
    if (btnAudioFileRemove) {
        btnAudioFileRemove.addEventListener('click', () => clearMusic());
    }

    // Bouton « Caler sur la musique » : bascule le rythme en mode musique. La
    // durée réellement utilisée vient du plan de timing (et des bornes), pas
    // d'une copie de la durée dans un champ texte.
    const btnSetDurationFromAudio = document.getElementById('btnSetDurationFromAudio');
    if (btnSetDurationFromAudio) {
        btnSetDurationFromAudio.addEventListener('click', async function() {
            try {
                // Pré-déverrouiller un AudioContext global si nécessaire pour le mux post-enregistrement
                if (typeof window.mrMuxAudioCtx === 'undefined' || !window.mrMuxAudioCtx) {
                    const AC = window.AudioContext || window.webkitAudioContext;
                    window.mrMuxAudioCtx = new AC();
                    try { window.mrMuxAudioCtx.resume().catch(()=>{}); } catch(_) {}
                }
            } catch(_) {}
            if (musicTrack.hasFile()) {
                try {
                    await refreshMusicDuration();
                    if (Number.isFinite(musicDurationMs) && musicDurationMs > 0) {
                        setRhythmMode('music');
                        dbgUi(`Durée audio appliquée: ${(musicDurationMs / 1000).toFixed(2)}s - mode musique`);
                        pkg.showToast && pkg.showToast(t('Durée de l\'animation calée sur la musique'), 'info', t('Musique'), 3000);
                    }
                } catch(e) {
                    console.warn('Erreur lors de la récupération de la durée audio:', e);
                    pkg.showToast && pkg.showToast(t('Erreur lors de la lecture du fichier audio'), 'error', t('Erreur'), 3000);
                }
            }
        });
    }
}

// Vue 3D du Parcours : l'export passe forcément en rendu image par image —
// chaque image attend les tuiles de la carte 3D, ce que la capture temps
// réel ne peut pas garantir (même garde côté capture dans mapgl.js). La
// préférence utilisateur (« Capture rapide ») n'est JAMAIS réécrite : elle
// reste latente et redevient effective à la sortie de la 3D.
function forcedImageCapture() {
    try {
        return !!(isLifecyclePage() && lifecycleEngine()?.forcesImageCapture?.() === true);
    } catch (_) {
        return false;
    }
}

// Mode d'enregistrement EFFECTIF : celui qui décide du comportement et de
// l'affichage — `images` quand la vue 3D l'impose, sinon le choix de
// l'utilisateur (le select reflète pkg.options.record.mode, synchronisé par
// onRecordModeChange et le chargement des réglages).
function effectiveRecordMode() {
    if (forcedImageCapture()) return 'images';
    return (selectRecordMode?.value || pkg.options?.record?.mode || 'mediarecorder') === 'mediarecorder' ? 'mediarecorder' : 'images';
}

// Bascule de vue du Parcours (2D ⇄ 3D, annoncée par parcours_3d.js) : le
// mode effectif peut changer sans toucher au choix de l'utilisateur —
// visibilité des réglages, avertissements et résumé suivent.
document.addEventListener('mygcflow:parcours-view', () => {
    updateMediaRecorderOptionsVisibility();
    updateExportSummary();
});

// Gestionnaire pour le changement de mode d'enregistrement
function onRecordModeChange() {
    // Met à jour le mode d'enregistrement
    try {
        pkg.options.record = pkg.options.record || {};
        pkg.options.record.mediaRecorder = pkg.options.record.mediaRecorder || {};
        const mode = selectRecordMode.value === 'mediarecorder' ? 'mediarecorder' : 'images';
        pkg.options.record.mode = mode;

        // Sauvegarder immédiatement le changement de mode
        saveRecordSettings();
    } catch(e) {
        console.warn('Mode change error:', e);
    }

    changeRecordValues(); // Met à jour les autres options et sauvegarde
    updateMediaRecorderOptionsVisibility(); // Met à jour la visibilité
}

// Avertit avant l'enregistrement quand la résolution demandée dépasse ce que la
// fenêtre fournit : le rendu plus fin coûte cher, et pas de la même façon selon
// le mode. Rien n'est affiché tant qu'on reste à la taille de la fenêtre.
function updateRecordResolutionWarning() {
    const box = document.getElementById('recordResolutionWarning');
    if (!box) return;

    const record = pkg.options?.record || {};
    const isMediaRecorder = effectiveRecordMode() === 'mediarecorder';
    const screenRatio = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const plan = plannedCaptureOutput();

    if (!plan || plan.ratio <= screenRatio + 1e-9) {
        box.hidden = true;
        box.textContent = '';
        return;
    }

    const size = `${plan.width}×${plan.height}`;
    const parts = [isMediaRecorder
        ? t('Sortie estimée : ${size}. La capture rapide enregistre en temps réel : si la vidéo saccade, choisissez une résolution plus basse ou passez en « Rendu image par image ».', { size })
        : t('Sortie estimée : ${size}. En mode images, l\'enregistrement devient beaucoup plus lent : chaque image est capturée, encodée et envoyée une par une. La vidéo, elle, ne perdra aucune image.', { size })];

    // Le débit ne concerne que MediaRecorder : en mode images, ffmpeg réencode
    // à qualité constante, sans débit cible.
    if (isMediaRecorder) {
        const fps = record.fps;
        if (bitrateIsCappedFor({ width: plan.width, height: plan.height, fps })) {
            parts.push(t('Même au débit maximal (${max} Mbit/s), cette résolution restera compressée : baisser les images par seconde ou la résolution donnera une image plus propre.',
                { max: RECORDING_LIMITS.bitrateMbps.max }));
        } else {
            const bitrate = Math.round(Number(record.mediaRecorder?.videoBitsPerSecond || 0) / 1_000_000);
            parts.push(t('Débit ajusté à ${bitrate} Mbit/s pour cette résolution.', { bitrate }));
        }
    }

    box.textContent = parts.join(' ');
    box.hidden = false;
}

// Le 4:4:4 produit un fichier que certains lecteurs refusent : on le dit, mais
// seulement quand l'utilisateur l'a choisi.
function updateColorFidelityWarning() {
    const box = document.getElementById('recordColorFidelityWarning');
    if (!box) return;
    box.hidden = normalizeColorFidelity(pkg.options?.record?.colorFidelity) !== 'fidele';
}

// Taille de sortie que produira la capture, pour le mode et les réglages
// courants. Même calcul que les deux pipelines (capture_resolution.mjs).
function plannedCaptureOutput() {
    const record = pkg.options?.record || {};
    const isMediaRecorder = effectiveRecordMode() === 'mediarecorder';
    try {
        const rect = pkg.getMap?.()?.getViewport()?.getBoundingClientRect();
        if (!rect || !(rect.width > 0)) return null;
        return captureRatioFor({
            cssWidth: rect.width,
            cssHeight: rect.height,
            devicePixelRatio: Math.max(1, Math.min(3, window.devicePixelRatio || 1)),
            resolution: record.captureResolution,
            multiplier: isMediaRecorder ? record.mediaRecorder?.scaleFactor : 1,
        });
    } catch (_) {
        return null;
    }
}

// Garde : relever le débit réécrit un champ, ce qui redéclenche la chaîne
// « changement → sauvegarde → rafraîchissement ». On ne la parcourt qu'une fois.
let adjustingRecordBitrate = false;

// Relève le débit MediaRecorder quand la résolution en demande davantage. Jamais
// à la baisse : un débit choisi généreusement est conservé, et revenir à une
// petite fenêtre ne dégrade pas le réglage existant.
function raiseRecordBitrateForResolution() {
    if (adjustingRecordBitrate) return;
    const record = pkg.options?.record || {};
    if (effectiveRecordMode() !== 'mediarecorder') return;
    const plan = plannedCaptureOutput();
    if (!plan) return;

    const recommended = recommendedBitrateMbps({ width: plan.width, height: plan.height, fps: record.fps });
    const current = Number(record.mediaRecorder?.videoBitsPerSecond || 0) / 1_000_000;
    if (!(recommended > current + 1e-9)) return;

    adjustingRecordBitrate = true;
    try {
        if (inputRecordBitrate) {
            inputRecordBitrate.value = String(recommended);
            setRecordingInputValidity(inputRecordBitrate, RECORDING_LIMITS.bitrateMbps);
        }
        pkg.options.record.mediaRecorder = pkg.options.record.mediaRecorder || {};
        pkg.options.record.mediaRecorder.videoBitsPerSecond = recommended * 1_000_000;
        syncRecordingQualityProfile();
        changeRecordValues();
    } finally {
        adjustingRecordBitrate = false;
    }
}

// Met à jour la visibilité des options MediaRecorder
function updateMediaRecorderOptionsVisibility() {
    const isMediaRecorder = effectiveRecordMode() === 'mediarecorder';
    const mediaRecorderOptions = document.querySelectorAll('.mediarecorder-only');

    // Vue 3D : le rendu image par image est imposé — le choix du mode est
    // désactivé (sa valeur, elle, ne bouge pas) et la notice l'explique.
    const forced = forcedImageCapture();
    if (selectRecordMode) selectRecordMode.disabled = forced;
    const forcedNotice = document.getElementById('recordForcedImagesNotice');
    if (forcedNotice) forcedNotice.hidden = !forced;

    // Réglages propres au mode images : masqués en MediaRecorder. La résolution
    // de sortie, elle, vaut pour les deux modes et reste toujours visible.
    document.querySelectorAll('.images-only').forEach(element => {
        element.style.display = isMediaRecorder ? 'none' : 'block';
        const select = element.querySelector('select');
        if (select && !isMediaRecorder) refreshTomSelect(select);
    });

    raiseRecordBitrateForResolution();
    updateRecordResolutionWarning();

    mediaRecorderOptions.forEach(element => {
        if (isMediaRecorder) {
            element.style.display = 'block';
            // Rafraîchir Tom Select si c'est un select
            if (element.querySelector('select')) {
                const select = element.querySelector('select');
                refreshTomSelect(select);
            }
        } else {
            element.style.display = 'none';
        }
    });
}

// Clé localStorage de mémorisation de l'onglet actif, propre à la page
// (data-mode du <body>, posé dans app.html) : les modes principal et
// Évolution partagent la même interface mais pas la même donnée — l'onglet
// restauré sur l'une ne doit pas décider de l'arrivée sur l'autre.
function activeTabStorageKey() {
    return `activeTab:${appMode()}`;
}

// Gestion de la mémorisation des onglets
function initTabMemory() {
    const tabKey = activeTabStorageKey();

    // Migration de l'ancienne clé globale : elle alimente la page courante —
    // sauf si celle-ci mémorise déjà un choix plus récent — puis disparaît.
    const legacyTab = localStorage.getItem('activeTab');
    if (legacyTab !== null) {
        if (localStorage.getItem(tabKey) === null) {
            localStorage.setItem(tabKey, legacyTab);
        }
        localStorage.removeItem('activeTab');
    }

    // Vérifier s'il y a un hash dans l'URL (priorité sur localStorage)
    const urlHash = window.location.hash.substring(1); // Enlever le #
    let activeTab = urlHash || localStorage.getItem(tabKey) || 'data'; // Défaut sur 'data'

    // Vérifier que l'onglet existe
    const tabElement = document.querySelector(`a[href="#${activeTab}"]`);
    if (tabElement) {
        // Activer l'onglet via Bootstrap 5
        showBsTab(tabElement);

        // Sauvegarder dans localStorage si ce n'était pas déjà fait
        if (!urlHash) {
            localStorage.setItem(tabKey, activeTab);
        }
    }

    // Gérer le changement d'onglet (tabs Bootstrap 5)
    document.querySelectorAll('#mainTabs .nav-link').forEach(tab => {
        tab.addEventListener('click', function() {
            const tabId = this.getAttribute('href').substring(1); // Enlever le #
            localStorage.setItem(tabKey, tabId);
            userPickedMainTab = true;
        });
    });
}

// Mémorisation du sous-onglet de l'onglet Données (« Sources » /
// « Filtres & affichage »), même motif que initTabMemory : sans elle, un
// rechargement ramènerait toujours sur Sources alors que le réglage visé
// est dans l'autre pane (un contrôle d'un pane fermé n'est pas visible).
// Seule la page principale possède ces sous-onglets — ailleurs
// (Évolution, Mes poses) les boutons n'existent pas et rien n'est lu.
const DATA_SUBTAB_KEY = 'dataSubTab';

// Basculements programmatiques en cours (restauration du choix mémorisé,
// retour forcé sur « Sources » quand la base est vide) : leur « shown.bs.tab »
// ne doit pas écraser le choix mémorisé — même règle que l'onglet principal
// forcé sur Données (tab-memory.spec.mjs). Un Set par bouton : deux shows
// programmatiques peuvent se chevaucher (restauration puis forçage).
const programmaticSubTabShows = new Set();

// Affiche un sous-onglet de Données sans toucher la mémorisation (exporté :
// le routage d'un dépôt de fichiers dans bdd.js bascule sur « Sources » sans
// que ce retour imposé ne devienne le choix mémorisé).
export function showDataSubTabProgrammatic(tab) {
    if (!tab || tab.classList.contains('active')) return;
    programmaticSubTabShows.add(tab);
    showBsTab(tab);
}

function initDataSubTabMemory() {
    const sourcesTab = document.getElementById('dataSourcesTab');
    const filtersTab = document.getElementById('dataFiltersTab');
    if (!sourcesTab || !filtersTab) return;

    // Restauration : le choix mémorisé l'emporte sur l'état initial du
    // gabarit (Sources actif). Bootstrap ignore l'appel si le pane est
    // déjà affiché ; seul « filters » sort du défaut.
    if (localStorage.getItem(DATA_SUBTAB_KEY) === 'filters') {
        showDataSubTabProgrammatic(filtersTab);
    }

    for (const [tab, name] of [[sourcesTab, 'sources'], [filtersTab, 'filters']]) {
        // Un clic utilisateur pendant un basculement programmatique en
        // attente reprend la main : son « shown » mémorise normalement.
        tab.addEventListener('click', () => programmaticSubTabShows.delete(tab));
        tab.addEventListener('shown.bs.tab', () => {
            if (programmaticSubTabShows.delete(tab)) return;
            localStorage.setItem(DATA_SUBTAB_KEY, name);
        });
    }
}

// Pastille du sous-onglet « Sources » : une action est en cours ou attendue
// sur AU MOINS UNE carte source (étapes Labs à compléter ou opération en
// cours, export du favori « Mes logs » à valider…). Registre de raisons :
// plusieurs sources peuvent demander en même temps — la pastille ne
// s'éteint qu'à la dernière levée. Les rendus de statut (labs.js,
// gc_logs.js) rappellent le setter à chaque relevé : le vidage d'une
// collection est couvert par le re-rendu à zéro. La carte « Mes Géocaches »
// n'alimente rien : un import terminé ne demande aucune action.
const sourcesDotReasons = new Set();
export function setDataSourcesDot(reason, active) {
    if (active) sourcesDotReasons.add(reason);
    else sourcesDotReasons.delete(reason);
    const dot = document.getElementById('dataSourcesTabDot');
    if (dot) dot.hidden = sourcesDotReasons.size === 0;
}

function initMapTabsSplitPane() {
    const container = document.getElementById('mapTabsContainer');
    const mapWithFrames = document.getElementById('mapWithFrames');
    const resizer = document.getElementById('mapTabsResizer');
    const tabsPanel = document.getElementById('tabsPanel');
    const mainEl = document.querySelector('main');

    if (!container || !mapWithFrames || !resizer || !tabsPanel) return;

    const STORAGE_KEY = 'mapTabsMapHeightPx';
    const MODE_KEY = 'mapTabsLayoutMode';
    const MIN_MAP_PX = 200;
    const MIN_TABS_PX = 80;
    // En panneau latéral, le panneau de réglages garde une largeur utile.
    const MIN_TABS_SIDEBAR_PX = 280;
    // Sous cette largeur de fenêtre le mode latéral est inutilisable (la
    // colonne tomberait vers MIN_TABS_SIDEBAR_PX et la barre d'onglets en
    // bande de ~50 px). On retombe alors en bandeau — sans écraser le choix
    // persisté, qui reprend le dessus au réélargissement.
    const SIDEBAR_MIN_VIEWPORT_PX = 1100;
    let sidebarMode = false;

    function sidebarAllowed() {
        return window.innerWidth >= SIDEBAR_MIN_VIEWPORT_PX;
    }

    let isResizing = false;
    let suppressResizeHandler = false;
    let dragStartY = 0;
    let dragStartMapHeight = 0;
    let prevCursor = '';
    let prevUserSelect = '';
    let prevBodyOverflow = '';

    function isFullscreenMode() {
        return !!(mainEl && mainEl.classList.contains('fullscreen-mode'));
    }

    function dispatchMapResize() {
        suppressResizeHandler = true;
        setTimeout(() => {
            try { window.dispatchEvent(new Event('resize')); } catch(_) {}
            setTimeout(() => { suppressResizeHandler = false; }, 0);
        }, 0);
    }

    function getResizerSize() {
        const r = resizer.getBoundingClientRect();
        const s = sidebarMode ? r.width : r.height;
        return Number.isFinite(s) && s > 0 ? s : 8;
    }

    function containerSize() {
        return sidebarMode ? container.clientWidth : container.clientHeight;
    }

    function minTabsSize() {
        return sidebarMode ? MIN_TABS_SIDEBAR_PX : MIN_TABS_PX;
    }

    // Bascule entre le bandeau horizontal (carte au-dessus) et la colonne
    // latérale (carte à gauche). Persistée dans MODE_KEY, sauf si persist
    // vaut false (repli initial : le défaut ne doit pas passer pour un choix
    // utilisateur).
    function setSidebarMode(on, persist = true) {
        sidebarMode = on;
        container.classList.toggle('layout-sidebar', on);
        resizer.setAttribute('aria-orientation', on ? 'vertical' : 'horizontal');
        // Nettoie la dimension de l'autre axe pour repartir propre.
        if (on) mapWithFrames.style.height = '';
        else mapWithFrames.style.width = '';
        if (persist) localStorage.setItem(MODE_KEY, on ? 'sidebar' : 'rows');
    }

    // Barre de chronologie affichée (timeline_bar.js) : en bandeau, elle
    // s'intercale sous la carte et prend sa hauteur sur le panneau ; en
    // latéral, elle vit dans la colonne de la carte.
    function timelineBarSize() {
        if (sidebarMode) return 0;
        const bar = document.getElementById('timelineBar');
        return bar && !bar.hidden ? bar.getBoundingClientRect().height : 0;
    }

    function clampMapHeightPx(mapHeightPx) {
        const size = containerSize();
        const resizerSize = getResizerSize();
        const maxMapPx = Math.max(MIN_MAP_PX, size - minTabsSize() - resizerSize - timelineBarSize());
        const clamped = Math.max(MIN_MAP_PX, Math.min(mapHeightPx, maxMapPx));
        return { clamped, containerHeight: size };
    }

    // Préréglages de disposition : la part de l'axe visée pour la carte
    // (hauteur en bandeau, largeur en latéral). Le réglage résultant est
    // persisté comme un déplacement manuel du séparateur (STORAGE_KEY en px),
    // le preset n'est pas mémorisé en soi.
    const LAYOUT_PRESETS = { map: 0.75, balanced: 0.45, tabs: 0.25, sidebar: 0.62 };
    // Écart minimal entre deux préréglages voisins : 0.20 (tabs/balanced).
    // La tolérance de 0.08 reste nettement en dessous : un ratio mesuré ne
    // peut pas tomber sous deux préréglages à la fois.
    const LAYOUT_PRESET_TOLERANCE = 0.08;
    const presetButtons = document.querySelectorAll('#layoutPresets [data-layout]');

    function syncLayoutPresets() {
        const size = containerSize();
        if (!size || !presetButtons.length) return;
        const rect = mapWithFrames.getBoundingClientRect();
        const ratio = (sidebarMode ? rect.width : rect.height) / size;
        let best = sidebarMode ? 'sidebar' : null;
        let bestDist = Infinity;
        if (!sidebarMode) {
            for (const [name, r] of Object.entries(LAYOUT_PRESETS)) {
                if (name === 'sidebar') continue;
                const d = Math.abs(ratio - r);
                if (d < bestDist) { bestDist = d; best = name; }
            }
        }
        presetButtons.forEach((b) => {
            const active = b.dataset.layout === best && (sidebarMode || bestDist <= LAYOUT_PRESET_TOLERANCE);
            b.setAttribute('aria-pressed', String(active));
            b.classList.toggle('active', active);
        });
    }

    // Applique un préréglage de disposition. persist=false sert au repli
    // initial (aucune valeur en localStorage) : on n'écrit alors ni MODE_KEY
    // ni STORAGE_KEY, sinon un défaut deviendrait indistinguable d'un choix
    // explicite de l'utilisateur.
    function applyLayoutPreset(layout, persist) {
        // « sidebar » est masqué sous le seuil : un appel arrivé malgré tout
        // (viewport rétréci entre le clic et l'application) dégrade en
        // équilibré plutôt que de rendre le panneau inutilisable.
        if (layout === 'sidebar' && !sidebarAllowed()) layout = 'balanced';
        const ratio = LAYOUT_PRESETS[layout];
        if (!ratio) return;
        const wantSidebar = layout === 'sidebar';
        if (wantSidebar !== sidebarMode) setSidebarMode(wantSidebar, persist);
        applyMapHeightPx(containerSize() * ratio, persist);
    }

    presetButtons.forEach((b) => b.addEventListener('click', () => {
        if (isFullscreenMode()) return;
        applyLayoutPreset(b.dataset.layout, true);
    }));

    function applyMapHeightPx(mapHeightPx, persist) {
        const { clamped, containerHeight } = clampMapHeightPx(mapHeightPx);
        if (sidebarMode) {
            mapWithFrames.style.width = `${clamped}px`;
            mapWithFrames.style.height = '';
        } else {
            mapWithFrames.style.height = `${clamped}px`;
            mapWithFrames.style.width = '';
        }

        // Le séparateur est focusable (role="separator") : son aria-valuenow
        // reflète la part de hauteur occupée par la carte, en %.
        if (containerHeight > 0) {
            resizer.setAttribute('aria-valuenow', String(Math.round(clamped / containerHeight * 100)));
        }

        if (persist) {
            localStorage.setItem(STORAGE_KEY, String(Math.round(clamped)));
            // Le mode fait partie de l'état choisi : sans lui, une taille
            // réglée en latéral serait relue comme une hauteur en bandeau.
            localStorage.setItem(MODE_KEY, sidebarMode ? 'sidebar' : 'rows');
        }

        syncLayoutPresets();

        if (!isResizing) {
            dispatchMapResize();
        }
    }

    function applySavedRatioIfAny() {
        const raw = localStorage.getItem(STORAGE_KEY);
        const savedPx = raw ? parseFloat(raw) : NaN;
        // La taille mémorisée s'exprime sur l'axe du mode mémorisé : avec un
        // latéral suspendu (fenêtre trop étroite), cette largeur lue comme
        // hauteur donnerait une carte immense — repartir sur un ratio.
        if (!sidebarMode && localStorage.getItem(MODE_KEY) === 'sidebar') {
            applyLayoutPreset('balanced', false);
            return;
        }
        if (!Number.isFinite(savedPx) || savedPx <= 0) {
            // Rien de restauré (ni taille ni mode enregistré) : repli sur un
            // préréglage selon la largeur de fenêtre — panneau latéral sur
            // écran large, équilibré sinon. Non persisté pour que le choix
            // explicite de l'utilisateur reste le seul état sauvegardé.
            if (raw === null) {
                const savedMode = localStorage.getItem(MODE_KEY);
                if (savedMode === null) {
                    applyLayoutPreset(window.innerWidth >= 1280 ? 'sidebar' : 'balanced', false);
                    return;
                }
                // Mode mémorisé sans taille (stockage partiellement effacé) :
                // le préréglage du mode évite une carte écrasée au minimum.
                if (savedMode === 'sidebar' && sidebarAllowed()) {
                    applyLayoutPreset('sidebar', false);
                    return;
                }
            }
            const current = currentMapSize();
            if (Number.isFinite(current) && current > 0) {
                applyMapHeightPx(current, false);
            }
            return;
        }

        applyMapHeightPx(savedPx, false);
    }

    function beginResize() {
        container.classList.add('is-resizing');
        prevCursor = document.body.style.cursor;
        prevUserSelect = document.body.style.userSelect;
        prevBodyOverflow = document.body.style.overflow;
        document.body.style.cursor = sidebarMode ? 'col-resize' : 'row-resize';
        document.body.style.userSelect = 'none';
        document.body.style.overflow = 'hidden';
    }

    function currentMapSize() {
        const r = mapWithFrames.getBoundingClientRect();
        return sidebarMode ? r.width : r.height;
    }

    function endResize(persist) {
        container.classList.remove('is-resizing');
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        document.body.style.overflow = prevBodyOverflow;

        if (persist) {
            const current = currentMapSize();
            if (Number.isFinite(current) && current > 0) {
                applyMapHeightPx(current, true);
            }
        }
    }

    resizer.addEventListener('pointerdown', (e) => {
        if (isFullscreenMode()) return;
        if (e.pointerType !== 'touch' && e.button !== 0) return;

        try { resizer.setPointerCapture(e.pointerId); } catch(_) {}
        isResizing = true;
        beginResize();

        dragStartY = sidebarMode ? e.clientX : e.clientY;
        dragStartMapHeight = currentMapSize();
        applyMapHeightPx(dragStartMapHeight, false);
        e.preventDefault();
    });

    resizer.addEventListener('pointermove', (e) => {
        if (!isResizing) return;
        if (isFullscreenMode()) return;

        const deltaY = (sidebarMode ? e.clientX : e.clientY) - dragStartY;
        applyMapHeightPx(dragStartMapHeight + deltaY, false);
        e.preventDefault();
    });

    function stopPointerResize(e) {
        if (!isResizing) return;
        try { resizer.releasePointerCapture(e.pointerId); } catch(_) {}
        endResize(true);
        isResizing = false;
        dispatchMapResize();
    }

    resizer.addEventListener('pointerup', stopPointerResize);
    resizer.addEventListener('pointercancel', stopPointerResize);

    // Clavier (pattern ARIA « window splitter ») : ↑/↓ en bandeau, ←/→ en
    // latéral, PageUp/PageDown en pas plus grand, Home/End aux extrêmes.
    // Contrairement au drag (persisté au relâchement), chaque frappe persiste.
    const KEY_STEP_PX = 24;
    const KEY_PAGE_PX = 160;

    resizer.addEventListener('keydown', (e) => {
        if (isFullscreenMode()) return;

        const current = currentMapSize();
        let next = null;
        switch (e.key) {
            case 'ArrowUp':   if (!sidebarMode) next = current - KEY_STEP_PX; break;
            case 'ArrowDown': if (!sidebarMode) next = current + KEY_STEP_PX; break;
            case 'ArrowLeft':  if (sidebarMode) next = current - KEY_STEP_PX; break;
            case 'ArrowRight': if (sidebarMode) next = current + KEY_STEP_PX; break;
            case 'PageUp':    next = current - KEY_PAGE_PX; break;
            case 'PageDown':  next = current + KEY_PAGE_PX; break;
            case 'Home':      next = MIN_MAP_PX; break;
            case 'End':       next = containerSize() - minTabsSize() - getResizerSize(); break;
            default: return;
        }
        applyMapHeightPx(next, true);
        e.preventDefault();
    });

    window.addEventListener('resize', () => {
        if (isFullscreenMode()) return;
        if (isResizing) return;
        if (suppressResizeHandler) return;
        // Franchissement du seuil d'utilisabilité du mode latéral : suspendre
        // (fenêtre trop étroite) ou restaurer (réélargissement) sans toucher
        // au choix persisté — MODE_KEY garde 'sidebar' entre-temps.
        if (sidebarMode && !sidebarAllowed()) {
            setSidebarMode(false, false);
            applyLayoutPreset('balanced', false);
            return;
        }
        if (!sidebarMode && sidebarAllowed()
            && localStorage.getItem(MODE_KEY) === 'sidebar') {
            setSidebarMode(true, false);
        }
        applySavedRatioIfAny();
    });

    // Classes de largeur du panneau : les colonnes Bootstrap répondent à la
    // largeur du viewport, pas à celle du panneau. En « panneau latéral »
    // (~420 px), des contrôles débordent — sélecteur tronqué, pastilles de
    // date qui se chevauchent, groupe de rythme sur deux lignes. Les classes
    // panel-lt-md / panel-lt-sm, calquées sur les paliers Bootstrap, donnent
    // au CSS des seuils mesurés sur la largeur réelle du panneau.
    function syncPanelWidthClasses() {
        const w = tabsPanel.clientWidth;
        tabsPanel.classList.toggle('panel-lt-md', w > 0 && w < 768);
        tabsPanel.classList.toggle('panel-lt-sm', w > 0 && w < 576);
    }
    if (typeof ResizeObserver === 'function') {
        new ResizeObserver(syncPanelWidthClasses).observe(tabsPanel);
    }
    syncPanelWidthClasses();

    requestAnimationFrame(() => {
        if (isFullscreenMode()) return;
        // Restaure le mode de disposition (bandeau / latéral) avant d'appliquer
        // la taille sauvegardée, qui s'exprime sur l'axe de ce mode. Un mode
        // latéral mémorisé mais impossible (fenêtre trop étroite) reste
        // suspendu : applySavedRatioIfAny applique alors le ratio équilibré.
        if (localStorage.getItem(MODE_KEY) === 'sidebar' && sidebarAllowed()) {
            setSidebarMode(true);
        }
        applySavedRatioIfAny();
    });
}

// Initialiser les éléments UI quand le DOM est chargé
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
        initUIElements();
        initTabMemory();
        initDataSubTabMemory();
        initMapTabsSplitPane();
    });
} else {
    // DOM déjà chargé
    initUIElements();
    initTabMemory();
    initDataSubTabMemory();
    initMapTabsSplitPane();
}


// ANIMATION DE LA CARTE
// Les champs de rythme (inputDaysPerSecond, inputTotalDuration, radios,
// préréglages) et leurs écouteurs sont déclarés dans initUIElements().
const spanTotalTime = () => document.getElementById('spanTotalTime');

const btnCleanMoviePictures = document.getElementById('btnCleanMoviePictures');
if (btnCleanMoviePictures) btnCleanMoviePictures.addEventListener('click', clear_pictures_directory);
const btnOpenVideoFolder = document.getElementById('btnOpenVideoFolder');
if (btnOpenVideoFolder) btnOpenVideoFolder.addEventListener('click', open_video_folder);

// Le bouton de suppression des images de capture n'a de sens qu'après une capture
// interrompue : on interroge le serveur à l'ouverture de l'onglet Enregistrement
// (et une fois au démarrage) pour ne l'afficher que dans ce cas.
const recordingConfigTab = document.getElementById('recordingConfigTab');
if (recordingConfigTab) recordingConfigTab.addEventListener('shown.bs.tab', () => {
    refreshCapturedPicturesUi();
    updateExportSummary();
});
if (btnCleanMoviePictures) refreshCapturedPicturesUi();


// FLASH - éléments déplacés dans initUIElements()

// INFOS - éléments déplacés dans initUIElements()


// OPTIONS - éléments déplacés dans initUIElements()


// initialisation les éléments des options par défaut
export function init_ui() {
    // ------- OPTIONS  -------
    // Charger la langue depuis localStorage si elle existe, sinon utiliser celle par défaut
    const savedLanguage = localStorage.getItem('selectedLanguage');
    if (['fr', 'en', 'de'].includes(savedLanguage)) {
        pkg.options.options.language = savedLanguage;
    }

    persistLanguagePreference(pkg.options.options.language);

    selectLanguage.value = pkg.options.options.language;
    refreshTomSelect(document.getElementById('selectLanguage'));

    // Format de date : « auto » par défaut (résolu depuis la langue), ou le
    // choix explicite lu dans les préférences serveur (applyUserSettings).
    if (selectDateFormat) {
        selectDateFormat.value = pkg.options.options.dateFormat || 'auto';
    }
    // L'unité n'entre pas dans les options de thème : elle est lue directement
    // dans les préférences serveur exposées par init.js.
    if (selectTemperatureUnit) {
        selectTemperatureUnit.value = window.userSettings?.temperature_unit === 'f' ? 'f' : 'c';
    }
    // La valeur arrive soit des settings serveur (booléen), soit d'un ancien
    // stockage où elle a pu être sérialisée en chaîne.
    const checkVersionPref = pkg.options.options.checkVersion;
    switchCheckVersionOnline.checked = (checkVersionPref === true || checkVersionPref === 'true');

    try {
        const s = window.userSettings;
        // Valeurs effectives affichées : préférences enregistrées, sinon les
        // défauts embarqués (defaultValues.json) — les mêmes que centerMap()
        // applique à la vue. Les champs ne restent donc jamais vides.
        const savedCenter = (s && Array.isArray(s.map_default_center) && s.map_default_center.length === 2)
            ? s.map_default_center
            : (typeof pkg.getDefaultMapCenter === 'function' ? pkg.getDefaultMapCenter() : null);
        if (savedCenter) {
            // Stockage/API : [longitude, latitude] ; champs : latitude puis longitude.
            const lonVal = String(savedCenter[0] ?? '');
            const latVal = String(savedCenter[1] ?? '');
            setLatLonInputs(latVal, lonVal);
            lastSavedCenterKey = centerKey([lonVal, latVal]);
        }
        const savedZoom = (s && (typeof s.map_default_zoom === 'number' || typeof s.map_default_zoom === 'string'))
            ? parseInt(s.map_default_zoom)
            : null;
        const effZoom = Number.isFinite(savedZoom)
            ? savedZoom
            : (typeof pkg.getDefaultMapZoom === 'function' ? pkg.getDefaultMapZoom() : null);
        if (Number.isFinite(Number(effZoom))) {
            if (inputMapDefaultZoom) inputMapDefaultZoom.value = String(effZoom);
            lastSavedZoom = Number(effZoom);
        }
        // Mode de cadrage : « fit » par défaut (emprise des données) ; le
        // serveur renvoie « custom » pour les réglages écrits avant le mode,
        // quand un centre/zoom était déjà enregistré.
        const framing = (s && s.map_framing === 'custom') ? 'custom' : 'fit';
        if (selectMapFraming) selectMapFraming.value = framing;
        syncMapFramingUI(framing);
        // Locationless : « hidden » par défaut — leur point fictif n'apparaît
        // qu'à la demande (« shown »).
        if (selectLocationlessDisplay) {
            selectLocationlessDisplay.value = (s && s.locationless_display === 'shown') ? 'shown' : 'hidden';
        }
        // Sources affichées : « geocaches » par défaut (installations
        // existantes sans Labs importés). La normalisation partagée
        // (normalizeDiscoverySourcesMode) rejette les valeurs inconnues.
        if (selectDiscoverySources) {
            selectDiscoverySources.value = normalizeDiscoverySourcesMode(s?.main_discovery_sources);
            // Ajustements « Labs seuls » limités au mode Normal : sur la page
            // Évolution le sélecteur n'existe pas et rien ne doit changer.
            applyDiscoverySourceMode(getDiscoverySourcesMode());
        }
    } catch(_) {}

    // Charger l'arbre Country/State et peupler selects
    refreshCountryStateFilters();

    // Les contrôles de style sont remplis depuis pkg.options (valeurs par défaut
    // ici, valeurs du profil lors d'un chargement de profil) : mêmes fonctions
    // dans les deux cas, aucune valeur n'est écrite deux fois.

    // ---------- POINTS ------------------
    normalizePointOptions();
    bindSliderAndInput('sliderSizePoint', 'inputSizePoint');
    bindSliderAndInput('sliderSizeBorder', 'inputSizeBorder');
    syncPointOptionsUI();

    // ------- ANIMATION DE LA CARTE -------
    // Préférences globales (settings.json, clé `animation`) AVANT la
    // normalisation : elles priment sur les valeurs par défaut du client, et
    // aucun thème ne les touche ensuite.
    loadAnimationSettings();
    normalizeAnimationOptions();
    syncAnimationOptionsUI();

    // ------- FLASH -------
    syncFlashOptionsUI();

    // ------- TRAITS DE DÉPLACEMENT -------
    syncTrailOptionsUI();

    // ------- INFOS -------
    syncInfosOptionsUI();

    // ------- CARTES VECTORIELLE ET TONER -------
    syncMapOptionsUI();

    // Initialiser l'interface des paramètres (enregistrement)
    initOptionsUI();
}

let lastSavedCenterKey = null;
let lastSavedZoom = null;

function parseCoordinate(value) {
    if (value === null || typeof value === 'undefined') return null;
    if (typeof value !== 'string') value = String(value);
    let s = value.trim();
    if (!s) return null;

    s = s.toUpperCase();

    let hemi = null;
    const startH = s.match(/^\s*([NSEW])\s+/);
    if (startH) {
        hemi = startH[1];
        s = s.replace(/^\s*[NSEW]\s+/, '').trim();
    }
    const endH = s.match(/\s*([NSEW])\s*$/);
    if (endH) {
        if (!hemi) hemi = endH[1];
        s = s.replace(/\s*[NSEW]\s*$/, '').trim();
    }

    s = s.replace(',', '.');

    const numericOnly = s.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*$/);
    if (numericOnly) {
        const degVal = parseFloat(numericOnly[1]);
        if (!Number.isFinite(degVal)) return null;
        let sign = degVal < 0 ? -1 : 1;
        if (hemi === 'S' || hemi === 'W') sign = -1;
        if (hemi === 'N' || hemi === 'E') sign = 1;
        return sign * Math.abs(degVal);
    }

    const cleaned = s
        .replace(/[°º]/g, ' ')
        .replace(/[′’']/g, ' ')
        .replace(/[″"]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const parts = cleaned.split(' ').filter(Boolean);
    if (parts.length === 0) return null;

    const deg = parseFloat(parts[0]);
    const min = parts.length >= 2 ? parseFloat(parts[1]) : 0;
    const sec = parts.length >= 3 ? parseFloat(parts[2]) : 0;
    if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(sec)) return null;
    if (Math.abs(min) >= 60 || Math.abs(sec) >= 60) return null;

    let sign = deg < 0 ? -1 : 1;
    if (hemi === 'S' || hemi === 'W') sign = -1;
    if (hemi === 'N' || hemi === 'E') sign = 1;

    const abs = Math.abs(deg) + (Math.abs(min) / 60) + (Math.abs(sec) / 3600);
    return sign * abs;
}

function parseCombinedLatLon(value) {
    if (!value) return { lat: null, lon: null };
    const raw = value.replace(/\s+/g, ' ').trim();

    const geo = raw.toUpperCase().match(/^\s*([NS])\s*([0-9°º\.,\s'"′’]+?)\s*([EW])\s*([0-9°º\.,\s'"′’]+?)\s*$/);
    if (geo) {
        const lat = parseCoordinate(`${geo[1]} ${geo[2]}`);
        const lon = parseCoordinate(`${geo[3]} ${geo[4]}`);
        return { lat, lon };
    }

    const raw2 = raw.replace(';', ',');
    if (raw2.includes(',')) {
        const parts = raw2.split(',').map(s => s.trim()).filter(Boolean);
        if (parts.length < 2) return { lat: null, lon: null };
        const lat = parseCoordinate(parts[0]);
        const lon = parseCoordinate(parts[1]);
        return { lat, lon };
    }

    const parts = raw2.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return { lat: null, lon: null };
    const lat = parseCoordinate(parts[0]);
    const lon = parseCoordinate(parts[1]);
    return { lat, lon };
}

function setLatLonInputs(latVal, lonVal) {
    if (inputMapCenterLat) inputMapCenterLat.value = latVal;
    if (inputMapCenterLon) inputMapCenterLon.value = lonVal;
    if (inputMapCenterCombined) inputMapCenterCombined.value = `${latVal}, ${lonVal}`;
}

function centerKey(center) {
    if (!center || center.length !== 2) return 'null';
    const lat = Number(center[0]);
    const lon = Number(center[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 'null';
    return `${lat.toFixed(6)}|${lon.toFixed(6)}`;
}

function setCoordinateValidity({ latValid = true, lonValid = true, combinedValid = true } = {}) {
    if (inputMapCenterLat) {
        inputMapCenterLat.classList.toggle('invalid', !latValid);
        if (latValid) inputMapCenterLat.classList.remove('invalid');
    }
    if (inputMapCenterLon) {
        inputMapCenterLon.classList.toggle('invalid', !lonValid);
        if (lonValid) inputMapCenterLon.classList.remove('invalid');
    }
    if (inputMapCenterCombined) {
        inputMapCenterCombined.classList.toggle('invalid', !combinedValid);
        if (combinedValid) inputMapCenterCombined.classList.remove('invalid');
    }
}

// Bornes du zoom OpenLayers, en miroir des attributs min/max de
// #inputMapDefaultZoom. Les répéter ici n'est pas redondant : sur un
// <input type="number">, `min`/`max` colorent le champ mais n'empêchent pas de
// taper -5 ou 99, et la valeur partait telle quelle vers le serveur.
// Les mêmes bornes sont appliquées à la lecture de settings.json
// (cf. coerce_settings dans settings_manager.py).
const MAP_ZOOM_LIMITS = Object.freeze({ min: 0, max: 22 });

// Signale la valeur hors bornes pendant la frappe ; c'est le blur qui la
// corrige, comme pour les champs FPS/bitrate de l'enregistrement.
function setMapZoomValidity() {
    if (!inputMapDefaultZoom) return;
    const raw = (inputMapDefaultZoom.value || '').trim();
    const z = Number(raw);
    const invalid = raw !== ''
        && (!Number.isFinite(z) || z < MAP_ZOOM_LIMITS.min || z > MAP_ZOOM_LIMITS.max);
    inputMapDefaultZoom.classList.toggle('is-invalid', invalid);
    inputMapDefaultZoom.setAttribute('aria-invalid', invalid ? 'true' : 'false');
}

// Trois issues distinctes, d'où l'objet plutôt qu'un nombre :
//   { zoom: null }        champ vide = pas de zoom par défaut, à effacer ;
//   { zoom: undefined }   saisie illisible, à ignorer plutôt qu'à écraser ;
//   { zoom: n, corrected} valeur bornée à la plage acceptée par la carte.
function readMapZoomInput() {
    const raw = (inputMapDefaultZoom.value || '').trim();
    if (!raw) return { zoom: null };
    const z = Number(raw);
    if (!Number.isFinite(z)) return { zoom: undefined };
    const clamped = Math.max(MAP_ZOOM_LIMITS.min, Math.min(MAP_ZOOM_LIMITS.max, Math.round(z)));
    return { zoom: clamped, corrected: clamped !== z };
}

// `d-none` et pas `hide` : c'est la classe que Bootstrap 5 stylise (`hide`
// venait de Bootstrap 3 et n'existe plus, si bien que basculer de mode
// n'affichait rien — les champs Lat/Lon restaient masqués par le `d-none` posé
// dans le gabarit, que rien ne retirait).
function setLatLonMode(useCombined) {
    isCombinedLatLonMode = !!useCombined;
    if (fieldCombined) fieldCombined.classList.toggle('d-none', !useCombined);
    if (fieldLat) fieldLat.classList.toggle('d-none', useCombined);
    if (fieldLon) fieldLon.classList.toggle('d-none', useCombined);
}

function onCombinedCenterBlur() {
    if (!inputMapCenterCombined) return;
    const { lat, lon } = parseCombinedLatLon(inputMapCenterCombined.value);
    if (lat !== null) inputMapCenterLat.value = lat;
    if (lon !== null) inputMapCenterLon.value = lon;
    saveMapCenterSettings();
}

function onMapCenterKeyDown(e) {
    if (!e) return;
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (e.target === inputMapCenterCombined) {
        onCombinedCenterBlur();
        return;
    }
    saveMapCenterSettings();
}

// Champs du centre/zoom par défaut concernés par la sauvegarde courante :
// seuls les champs visibles reçoivent l'indicateur « Enregistré ✓ » (le mode
// combiné et le mode Lat/Lon séparés ne sont jamais affichés en même temps).
function mapCenterIndicatorFields({ centerChanged, zoomChanged }) {
    const fields = [];
    if (centerChanged) {
        if (isCombinedLatLonMode) fields.push(inputMapCenterCombined);
        else fields.push(inputMapCenterLat, inputMapCenterLon);
    }
    if (zoomChanged) fields.push(inputMapDefaultZoom);
    return fields.filter(Boolean);
}

// Panne imprévue pendant l'enregistrement du centre/zoom par défaut (DOM
// incomplet, coordonnée exotique, réseau coupé). Sans ce traitement, le
// `catch` muet renvoyait `undefined` : l'appelant lisait `ok !== false` comme
// une réussite et affichait sa confirmation alors que rien n'était parti sur
// le disque, sans la moindre trace en console pour comprendre après coup.
function reportMapCenterFailure(e) {
    console.warn('Erreur sauvegarde du centre/zoom par défaut:', e);
    // L'indicateur inline désigne les champs concernés ; s'il échoue à son
    // tour (c'est bien souvent le DOM qui manque), le toast part quand même.
    // Et si l'affichage entier est hors service, la trace en console reste,
    // sans relancer d'exception depuis ce qui est déjà un traitement d'erreur.
    try {
        mapCenterIndicatorFields({ centerChanged: true, zoomChanged: true }).forEach(f => markSaveError(f));
    } catch (_) {}
    try {
        pkg.showToast && pkg.showToast(t('Enregistrement du centre par défaut impossible'), 'error', t('Carte'), 5000);
    } catch (_) {}
    return false;
}

// `force` : enregistrer même si les valeurs n'ont pas changé. Le raccourci
// « rien n'a bougé, rien à envoyer » convient aux sorties de champ (on tabule
// sans rien modifier), mais pas à un clic explicite sur « Utiliser le cadrage
// actuel » : si la vue est déjà au centre par défaut, l'intention de
// l'utilisateur n'était jamais enregistrée (le serveur gardait
// map_default_center: null) et aucun retour visuel ne le signalait.
// Les écouteurs de blur passent un Event en argument : `event.force` vaut
// alors undefined, donc false.
async function saveMapCenterSettings({ force = false } = {}) {
    try {
        // `false` et non `undefined` : les appelants distinguent l'échec de la
        // réussite sur cette seule valeur.
        if (!inputMapCenterLat || !inputMapCenterLon || !inputMapDefaultZoom || !inputMapCenterCombined) return false;

        const patch = {};
        setCoordinateValidity({ latValid: true, lonValid: true, combinedValid: true });

        let lat = null;
        let lon = null;
        let newCenterKey = 'null';

        if (isCombinedLatLonMode) {
            const rawCombined = (inputMapCenterCombined.value || '').trim();
            if (!rawCombined) {
                patch.map_default_center = null;
            } else {
                const parsed = parseCombinedLatLon(rawCombined);
                lat = parsed.lat;
                lon = parsed.lon;
                const inRange = lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
                if (!inRange) {
                    setCoordinateValidity({ latValid: true, lonValid: true, combinedValid: false });
                    pkg.showToast && pkg.showToast(t('Coordonnées invalides. Ex: 48.85, 2.35 ou N 49° 16.029 E 006° 07.512'), 'warning', t('Carte'), 5000);
                    return false;
                }
                patch.map_default_center = [lon, lat];
                inputMapCenterLat.value = lat;
                inputMapCenterLon.value = lon;
                newCenterKey = centerKey(patch.map_default_center);
            }
        } else {
            const latRaw = (inputMapCenterLat.value || '').trim();
            const lonRaw = (inputMapCenterLon.value || '').trim();

            if (!latRaw && !lonRaw) {
                patch.map_default_center = null;
            } else {
                lat = parseCoordinate(latRaw);
                lon = parseCoordinate(lonRaw);
                const inRange = lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
                if (!inRange) {
                    const latValid = lat !== null && lat >= -90 && lat <= 90;
                    const lonValid = lon !== null && lon >= -180 && lon <= 180;
                    setCoordinateValidity({ latValid, lonValid, combinedValid: true });
                    pkg.showToast && pkg.showToast(t('Coordonnées invalides. Ex: N 49° 16.029 / E 006° 07.512'), 'warning', t('Carte'), 5000);
                    return false;
                }
                patch.map_default_center = [lon, lat];
                newCenterKey = centerKey(patch.map_default_center);
            }
        }

        const { zoom, corrected } = readMapZoomInput();
        if (zoom !== undefined) {
            patch.map_default_zoom = zoom;
            // La valeur bornée revient dans le champ : sans cela l'utilisateur
            // garderait son 99 sous les yeux alors que 22 a été enregistré.
            if (corrected) inputMapDefaultZoom.value = String(zoom);
        }
        setMapZoomValidity();

        const zoomChanged = (patch.map_default_zoom !== undefined) && (patch.map_default_zoom !== lastSavedZoom);
        const centerChanged = newCenterKey !== lastSavedCenterKey;
        if (!force && !centerChanged && !zoomChanged) {
            return true;
        }

        // Retour de sauvegarde : indicateur inline à côté des champs concernés,
        // comme pour toutes les préférences globales. Un toast serait ici plus
        // bruyant (il masque la carte) et ne dirait pas QUEL champ est parti.
        const indicatorFields = mapCenterIndicatorFields({ centerChanged, zoomChanged });
        const ok = await reportSave(indicatorFields, saveSettingsPatch(patch));
        if (patch.map_default_center && inputMapCenterCombined) {
            const lonStr = `${patch.map_default_center[0]}`;
            const latStr = `${patch.map_default_center[1]}`;
            inputMapCenterCombined.value = `${latStr}, ${lonStr}`;
            setCoordinateValidity({ latValid: true, lonValid: true, combinedValid: true });
        }
        // Le suivi « déjà enregistré » n'avance que si le serveur a pris la
        // valeur : sinon un nouvel essai avec les mêmes chiffres passerait pour
        // inchangé et ne repartirait jamais.
        if (ok) {
            lastSavedCenterKey = newCenterKey;
            if (patch.map_default_zoom !== undefined) {
                lastSavedZoom = patch.map_default_zoom;
            }
            // Miroir côté session : repasser en « Centre et zoom personnalisés »
            // relit window.userSettings, qui sinon garderait les anciennes
            // valeurs jusqu'au prochain chargement.
            try {
                if (window.userSettings) {
                    if ('map_default_center' in patch) window.userSettings.map_default_center = patch.map_default_center;
                    if ('map_default_zoom' in patch) window.userSettings.map_default_zoom = patch.map_default_zoom;
                }
            } catch(_) {}
            // Champ vidé = retour au défaut embarqué : on réaffiche la valeur
            // effective plutôt qu'un champ vide (équivalent de l'ancien bouton
            // « Réinitialiser »).
            try {
                if (patch.map_default_center === null && typeof pkg.getDefaultMapCenter === 'function') {
                    const dc = pkg.getDefaultMapCenter();
                    if (dc) {
                        setLatLonInputs(String(dc[1]), String(dc[0]));
                        lastSavedCenterKey = centerKey(dc);
                    }
                }
                if (patch.map_default_zoom === null && typeof pkg.getDefaultMapZoom === 'function') {
                    const dz = pkg.getDefaultMapZoom();
                    if (Number.isFinite(Number(dz))) {
                        inputMapDefaultZoom.value = String(dz);
                        lastSavedZoom = Number(dz);
                    }
                }
            } catch(_) {}
        }
        return ok;
    } catch(e) {
        return reportMapCenterFailure(e);
    }
}

async function applyCurrentMapViewAsDefault() {
    try {
        const map = pkg.getMap && pkg.getMap();
        if (!map || !map.getView) return;
        const view = map.getView();
        const center3857 = view.getCenter();
        if (!center3857) return;
        const lonLat = ol.proj.toLonLat(center3857);
        const lon = lonLat[0];
        const lat = lonLat[1];
        // Les trois champs d'un coup, y compris le champ combiné : c'est lui que
        // saveMapCenterSettings() lit dans le mode par défaut. Rempli à la main,
        // il restait vide et le bouton effaçait le centre au lieu de le poser.
        setLatLonInputs(lat.toFixed(6), lon.toFixed(6));
        if (inputMapDefaultZoom) inputMapDefaultZoom.value = String(view.getZoom());
        // saveMapCenterSettings() pose déjà l'indicateur « Enregistré ✓ » sur les
        // champs remplis : pas de toast en plus pour la même information.
        // `force` : le clic doit enregistrer même si la vue est déjà au centre
        // et au zoom par défaut.
        await saveMapCenterSettings({ force: true });
    } catch(e) {
    }
}

// Bascule les blocs de cadrage selon le mode : « fit » montre l'indication et
// le bouton de recadrage, « custom » les champs centre/zoom. `d-none`, comme
// pour setLatLonMode : c'est la classe stylée par Bootstrap 5.
function syncMapFramingUI(mode) {
    const fit = mode !== 'custom';
    if (mapFramingFitBlock) mapFramingFitBlock.classList.toggle('d-none', !fit);
    if (mapFramingCustomBlock) mapFramingCustomBlock.classList.toggle('d-none', fit);
}

async function onMapFramingChange() {
    try {
        if (!selectMapFraming) return;
        const mode = selectMapFraming.value === 'custom' ? 'custom' : 'fit';
        syncMapFramingUI(mode);
        try { if (window.userSettings) window.userSettings.map_framing = mode; } catch(_) {}
        await reportSave(selectMapFraming, saveSettingsPatch({ map_framing: mode }));
        // Bascule vers « fit » : le cadrage s'applique tout de suite si des
        // données sont chargées, sans attendre le prochain import. Vers
        // « custom » : la carte se réaffiche avec le centre/zoom enregistrés,
        // ou les défauts embarqués (centre France) quand rien n'est encore
        // sauvegardé — c'est ce qu'affichent les champs.
        if (mode === 'fit') {
            pkg.fitViewOnData?.({ force: true });
        } else {
            pkg.centerMap?.();
        }
    } catch(e) {
        try { markSaveError(selectMapFraming); } catch(_) {}
        console.warn('Erreur sauvegarde du mode de cadrage:', e);
    }
}

// Sort des locationless : « hidden » (défaut) les compte sans dessiner leur
// point fictif, « shown » les affiche comme les autres caches. Préférence
// globale répercutée à la volée sur la sélection déjà chargée.
async function onLocationlessDisplayChange() {
    try {
        if (!selectLocationlessDisplay) return;
        const mode = selectLocationlessDisplay.value === 'shown' ? 'shown' : 'hidden';
        try { if (window.userSettings) window.userSettings.locationless_display = mode; } catch(_) {}
        await reportSave(selectLocationlessDisplay, saveSettingsPatch({ locationless_display: mode }));
        pkg.refreshLocationlessDisplay?.();
    } catch(e) {
        try { markSaveError(selectLocationlessDisplay); } catch(_) {}
        console.warn('Erreur sauvegarde du sort des locationless:', e);
    }
}

// ---------- Sources affichées (géocaches / Lab Caches) -------------------
// DISCOVERY_SOURCE_KINDS est déclaré en tête de module (TDZ : le hint des
// sources, appelé pendant l'init, passe par normalizeDiscoverySourcesMode).

function normalizeDiscoverySourcesMode(mode) {
    return DISCOVERY_SOURCE_KINDS[mode] ? mode : 'geocaches';
}

// Mode courant : le select fait foi quand il existe (mode Normal), sinon la
// préférence déjà chargée dans window.userSettings.
export function getDiscoverySourcesMode() {
    if (selectDiscoverySources) return normalizeDiscoverySourcesMode(selectDiscoverySources.value);
    return normalizeDiscoverySourcesMode(window.userSettings?.main_discovery_sources);
}

// Liste `sources` envoyée au filtrage (changeSelect).
export function getDiscoverySourceKinds() {
    return DISCOVERY_SOURCE_KINDS[getDiscoverySourcesMode()];
}

// Change le mode de sources (sélecteur ou appel programmatique — ex. après
// un premier import Labs). Persiste la préférence puis refiltre l'affichage.
export async function setDiscoverySourcesMode(mode, { save = true } = {}) {
    mode = normalizeDiscoverySourcesMode(mode);
    if (selectDiscoverySources) selectDiscoverySources.value = mode;
    try { if (window.userSettings) window.userSettings.main_discovery_sources = mode; } catch(_) {}
    if (save) await saveSettingsPatch({ main_discovery_sources: mode });
    applyDiscoverySourceMode(mode);
    // L'univers affichable change sans rechargement : les bornes « Données »
    // des datepickers suivent les sources désormais éligibles.
    pkg.refreshDateDefaultsForDisplayedSources?.();
    applySelectionChange();
}

async function onDiscoverySourcesChange() {
    try {
        if (!selectDiscoverySources) return;
        const mode = normalizeDiscoverySourcesMode(selectDiscoverySources.value);
        selectDiscoverySources.value = mode;
        try { if (window.userSettings) window.userSettings.main_discovery_sources = mode; } catch(_) {}
        await reportSave(selectDiscoverySources, saveSettingsPatch({ main_discovery_sources: mode }));
        applyDiscoverySourceMode(mode);
        // Même recalcul que la bascule programmatique : les défauts des
        // datepickers suivent l'univers affichable courant.
        pkg.refreshDateDefaultsForDisplayedSources?.();
        applySelectionChange();
    } catch(e) {
        try { markSaveError(selectDiscoverySources); } catch(_) {}
        console.warn('Erreur sauvegarde des sources affichées:', e);
    }
}

// Ajustements d'interface selon le mode de sources. En « Lab Caches » seuls,
// les filtres sans équivalent Lab (D/T, taille) sont désactivés — la période
// de pose reste active, les Labs portant leur date de publication — et
// « Adventure Lab » est garanti dans une sélection de types EXPLICITE —
// sans elle (critère neutre), les Labs passent déjà. No-op hors mode
// Normal (pas de sélecteur de sources sur la page Évolution).
function applyDiscoverySourceMode(mode) {
    if (!selectDiscoverySources) return;
    const labsOnly = mode === 'labs';
    // Attributs et propriétaire sont désactivés comme D/T/taille : les Labs
    // n'ont pas d'attributs GPX et leur owner n'est pas un critère de
    // filtrage. La recherche reste active — elle matche aussi le nom des Labs.
    for (const sel of [selectDifficulty, selectTerrain, selectContainer, selectAttributes, selectOwners]) {
        if (!sel) continue;
        const ts = getTomSelect(sel);
        if (ts) { labsOnly ? ts.disable() : ts.enable(); }
        else { sel.disabled = labsOnly; }
    }
    const panel = document.getElementById('filterPanel');
    if (panel) {
        if (labsOnly) panel.setAttribute('data-labs-only', '');
        else panel.removeAttribute('data-labs-only');
    }
    // Sélection de types explicite sans « Adventure Lab » : le cocher —
    // sinon l'écran serait vide en « Labs seuls ». Vide = neutre : rien à
    // faire, même en revenant de « labs » à « both ».
    if (labsOnly && selectType && selectedFilterValues(selectType).length) {
        const hasLabType = Array.from(selectType.options).some(o => o.value === 'Adventure Lab' && o.selected);
        if (!hasLabType) {
            Array.from(selectType.options).forEach(o => { if (o.value === 'Adventure Lab') o.selected = true; });
            refreshTomSelect(selectType);
        }
    }
    // État des boutons d'effacement (désactivés sur les champs désactivés).
    updateFilterInfos();
}

// Initialisation des valeurs UI pour les paramètres
function initOptionsUI() {
    // ------- ENREGISTREMENT -------
    try {
        // Restaurer les paramètres sauvegardés
        loadRecordSettings();
        normalizeRecordOptionsInPlace();

        if (selectRecordMode) {
            selectRecordMode.value = (pkg.options.record?.mode) || 'mediarecorder'; // MediaRecorder par défaut
            refreshTomSelect(selectRecordMode);
        }
        if (inputRecordFps) inputRecordFps.value = pkg.options.record.fps;
        if (inputRecordBitrate) inputRecordBitrate.value = ((pkg.options.record?.mediaRecorder?.videoBitsPerSecond) || 6000000) / 1000000;
        if (selectRecordMime) {
            // Afficher le format réellement utilisable par ce navigateur (VP8
            // sous Firefox quand VP9 est demandé) sans l'écrire dans les
            // réglages : le choix sauvegardé reste valable ailleurs.
            const savedRecordMime = (pkg.options.record?.mediaRecorder?.mimeType) || 'video/webm;codecs=vp9';
            const usableRecordMime = browserRecorderMimeType(savedRecordMime) || savedRecordMime;
            recordMimeShownFallback = usableRecordMime !== savedRecordMime ? usableRecordMime : null;
            selectRecordMime.value = usableRecordMime;
            refreshTomSelect(selectRecordMime);
        }
        if (selectRecordResolution) {
            selectRecordResolution.value = normalizeCaptureResolution(pkg.options.record?.captureResolution);
            refreshTomSelect(selectRecordResolution);
        }
        if (selectRecordColorFidelity) {
            selectRecordColorFidelity.value = normalizeColorFidelity(pkg.options.record?.colorFidelity);
            refreshTomSelect(selectRecordColorFidelity);
        }
        updateColorFidelityWarning();
        updateRecordResolutionWarning();
        if (inputRecordSlowdown) inputRecordSlowdown.value = (pkg.options.record?.mediaRecorder?.slowdownFactor) || 1;
        if (inputRecordScaleFactor) inputRecordScaleFactor.value = (pkg.options.record?.mediaRecorder?.scaleFactor) || 1;
        if (inputRecordFileName) inputRecordFileName.value = pkg.options.record?.fileName || '';
        updateRecordFileNameHint();
        if (cbRecordNormalize) cbRecordNormalize.checked = !!(pkg.options.record?.mediaRecorder?.offlineNormalization ?? true);

        // Vérifier le format sauvegardé et l'état initial de normalize
        if (selectRecordMime && typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported) {
            const savedMime = selectRecordMime.value;
            // Un format de repli existe (VP8 sous Firefox) : la capture rapide
            // fonctionnera, inutile d'alerter à chaque ouverture.
            if (savedMime && !browserRecorderMimeType(savedMime)) {
                setTimeout(() => {
                    pkg.showToast && pkg.showToast(
                        t('Le format vidéo sauvegardé (${mime}) n\'est pas supporté par ce navigateur.', { mime: savedMime }),
                        'warning', t('Format non supporté'), 7000
                    );
                }, 1500);
            }
        }
        if (cbRecordNormalize && inputRecordSlowdown) {
            const sd = Math.max(1, parseInt(inputRecordSlowdown.value) || 1);
            cbRecordNormalize.disabled = sd === 1;
            const normalizeLabel = cbRecordNormalize.labels?.[0];
            if (normalizeLabel) normalizeLabel.style.opacity = sd === 1 ? '0.4' : '';
        }
        setRecordingInputValidity(inputRecordFps, RECORDING_LIMITS.fps);
        setRecordingInputValidity(inputRecordBitrate, RECORDING_LIMITS.bitrateMbps);
        setRecordingInputValidity(inputRecordSlowdown, RECORDING_LIMITS.slowdownFactor);
        setRecordingInputValidity(inputRecordScaleFactor, RECORDING_LIMITS.scaleFactor);
        syncRecordingQualityProfile();
        if (recordAdvancedSettings) {
            recordAdvancedSettings.open = selectRecordQualityProfile?.value === 'custom';
        }

        // ------- AUDIO UTILISATEUR -------
        try {
            // Restaurer options audio si existantes (désactivé par défaut)
            pkg.options.record = pkg.options.record || {};
            pkg.options.record.audio = pkg.options.record.audio || {};
            if (cbRecordAudioEnable) {
                // Ne cocher que si explicitement activé ET qu'un fichier est chargé
                const hasFile = musicTrack.hasFile();
                cbRecordAudioEnable.checked = !!pkg.options.record.audio.enabled && hasFile;
                cbRecordAudioEnable.disabled = !hasFile; // Désactiver si pas de fichier
            }
            showAudioVolume(pkg.options.record.audio.volume);
            if (cbAudioTrimSilence) cbAudioTrimSilence.checked = !!pkg.options.record.audio.trimSilence;
            if (cbAudioKeepEnding) cbAudioKeepEnding.checked = !!pkg.options.record.audio.keepEnding;
            if (cbAudioPlaylistCrossfade) cbAudioPlaylistCrossfade.checked = pkg.options.record.audio.playlistCrossfade !== false;
            if (inputAudioPlaylistCrossfadeSeconds) {
                inputAudioPlaylistCrossfadeSeconds.value = String(normalizeFadeSeconds(
                    pkg.options.record.audio.playlistCrossfadeSeconds, AUDIO_PLAYLIST_CROSSFADE_SECONDS));
            }
            if (cbAudioFadeOut) cbAudioFadeOut.checked = !!pkg.options.record.audio.fadeOut;
            if (cbAudioLoop) cbAudioLoop.checked = !!pkg.options.record.audio.loop;
            if (inputAudioStart) inputAudioStart.value = String(Math.max(0, Number(pkg.options.record.audio.startSeconds) || 0));
            if (inputAudioEnd) {
                const endSeconds = Math.max(0, Number(pkg.options.record.audio.endSeconds) || 0);
                inputAudioEnd.value = endSeconds ? String(endSeconds) : '';
            }
            if (cbAudioFadeIn) cbAudioFadeIn.checked = !!pkg.options.record.audio.fadeIn;
            if (inputAudioFadeInSeconds) {
                inputAudioFadeInSeconds.value = String(normalizeFadeSeconds(pkg.options.record.audio.fadeInSeconds, AUDIO_FADE_IN_SECONDS));
            }
            if (inputAudioFadeOutSeconds) {
                inputAudioFadeOutSeconds.value = String(normalizeFadeSeconds(pkg.options.record.audio.fadeOutSeconds, AUDIO_FADE_OUT_SECONDS));
            }
            if (cbAudioLoopCrossfade) cbAudioLoopCrossfade.checked = !!pkg.options.record.audio.loopCrossfade;
            if (cbAudioNormalize) cbAudioNormalize.checked = pkg.options.record.audio.normalize !== false;
            if (inputAudioLoopCrossfadeSeconds) {
                inputAudioLoopCrossfadeSeconds.value = String(normalizeFadeSeconds(
                    pkg.options.record.audio.loopCrossfadeSeconds, AUDIO_LOOP_CROSSFADE_SECONDS));
            }
            applyMusicBounds();
        } catch(e) { console.warn('Init audio UI error:', e); }

        // Mettre à jour la visibilité après l'initialisation
        updateMediaRecorderOptionsVisibility();

        // Synchroniser la visibilité des overlays avec les paramètres utilisateur
        updateOverlayElementsVisibility();

        // Mettre à jour l'état du bouton durée audio
        updateAudioDurationButton();
        // Initialiser l'état de synchronisation musique (badge + statut)
        updateMusicSyncUi();
        // Musiques récentes, puis la dernière choisie, rechargée en tâche de fond.
        renderRecentMusicMenu();
        restoreSavedMusic();
    } catch(e) { console.warn('Init enregistrement UI error:', e); }
}


// ----------- OPTIONS DE L'APP ------------

// Arrêt de l'application : app_quit.js (partagé avec la page Statistiques).

// Handler partagé par le sélecteur de langue et l'interrupteur de vérification
// de mise à jour. `event` sert seulement à savoir quel champ signaler comme
// enregistré.
async function changeOptionsValues(event) {
    const newLanguage = selectLanguage.value;
    const currentLanguage = pkg.options.options.language;
    const checkUpdates = switchCheckVersionOnline ? switchCheckVersionOnline.checked : undefined;

    // Sauvegarder la nouvelle langue dans les options
    pkg.options.options.language = newLanguage;
    if (checkUpdates !== undefined) {
        pkg.options.options.checkVersion = checkUpdates;
    }

    // Sauvegarder dans localStorage + cookie pour le backend
    persistLanguagePreference(newLanguage);

    // Sauvegarder côté serveur via l'API settings (comme les profils)
    const patch = { language: newLanguage };
    if (checkUpdates !== undefined) patch.check_updates = checkUpdates;
    const touchedField = event?.target || selectLanguage;
    const ok = await reportSave(touchedField, saveSettingsPatch(patch));
    if (ok) {
        dbgUi('Paramètres sauvegardés côté serveur:', patch);
    } else {
        console.warn('Échec sauvegarde côté serveur, paramètres locaux seulement');
    }

    // Si la langue a changé, l'appliquer immédiatement : le backend rend les
    // templates traduits selon le cookie/localStorage, un rechargement suffit.
    // (Le rechargement emporte l'indicateur : ici c'est la page traduite qui
    // fait office de confirmation.)
    if (newLanguage !== currentLanguage) {
        if (ok) {
            reloadWithLanguage(newLanguage);
        } else {
            // Recharger malgré l'échec afficherait la page dans une langue que
            // le serveur n'a pas retenue : au prochain démarrage l'utilisateur
            // retrouverait l'ancienne sans comprendre. Le choix affiché et la
            // persistance locale sont rétablis — le « Non enregistré » posé par
            // reportSave sur le sélecteur signale l'échec.
            pkg.options.options.language = currentLanguage;
            persistLanguagePreference(currentLanguage);
            if (selectLanguage) selectLanguage.value = currentLanguage;
        }
    }
}

// Identifiants de tous les champs-date Tempus Dominus.
const DATE_PICKER_IDS = [
    '#datePickerStart', '#datePickerEnd',
    '#publishedDatePickerStart', '#publishedDatePickerEnd',
    '#animDateStart', '#animDateEnd',
];

// Capture les dates affichées AVANT un changement de format : « 05/09/2026 »
// est ambigu (jour/mois), sa relecture dépend du format actif. Sans cette
// capture, le re-formatage changerait silencieusement la date filtrée.
export function snapshotPickerDates() {
    return DATE_PICKER_IDS.map(id => {
        const el = document.querySelector(id);
        return { el, date: el ? pkg.parseDateInput(el.value) : null };
    });
}

// Changement du format de date : enregistré comme préférence globale puis
// appliqué immédiatement — pas de rechargement, toutes les dates affichées
// sont régénérées côté client.
async function changeDateFormat() {
    const value = selectDateFormat.value;
    if (!['auto', 'eu', 'us'].includes(value)) return;
    const snapshot = snapshotPickerDates();
    pkg.options.options.dateFormat = value;
    await reportSave(selectDateFormat, saveSettingsPatch({ date_format: value }));
    refreshDateFormatDisplays(snapshot);
}

// Changement d'unité des températures : appliqué optimistement au cache des
// préférences, signalé aux affichages (météo du parcours, panneaux Stats) puis
// enregistré comme les autres préférences globales. Les calculs et ce qui est
// stocké dans les parcours restent en Celsius — seule la frontière change.
async function changeTemperatureUnit() {
    const value = selectTemperatureUnit.value;
    if (!['c', 'f'].includes(value)) return;
    const previous = window.userSettings?.temperature_unit === 'f' ? 'f' : 'c';
    window.userSettings = { ...(window.userSettings || {}), temperature_unit: value };
    notifyTemperatureUnitChanged(value);
    const ok = await reportSave(selectTemperatureUnit, saveSettingsPatch({ temperature_unit: value }));
    if (!ok) {
        // Comme la langue : ne pas laisser l'interface dans une unité que le
        // serveur n'a pas retenue.
        window.userSettings = { ...(window.userSettings || {}), temperature_unit: previous };
        selectTemperatureUnit.value = previous;
    }
    // La réponse remplace window.userSettings ; une écriture plus ancienne de
    // la file a pu, entre-temps, le faire repasser provisoirement à l'ancien
    // état. Ce second signal (ou celui du retour arrière) fige l'affichage
    // sur l'état final — il est peu coûteux et idempotent.
    notifyTemperatureUnitChanged(ok ? value : previous);
}

// Ré-applique le format de date partout où une date est affichée. Appelée après
// un changement de préférence, et au démarrage quand les settings serveur
// arrivent après l'initialisation des datepickers (init.js). `snapshot` porte
// les dates capturées sous l'ANCIEN format ; absent, elles sont relues sous le
// format courant (démarrage : les champs sont encore vides ou déjà à jour).
export function refreshDateFormatDisplays(snapshot = null) {
    const format = pkg.tdDatePickerFormat();
    const entries = snapshot || snapshotPickerDates();
    for (const { el, date } of entries) {
        if (!el) continue;
        if (getTempusDominus(el)) {
            initTempusDominus(el, { display: { components: { clock: false } }, localization: { format } });
        }
        if (date) {
            setTdDate(el, date);
            el.value = formatDateForPickers(date);
        }
    }

    // Les boutons « valeur par défaut » comparent le texte affiché au texte
    // attendu : les reformater dans le nouveau format.
    updateResetButtonsHighlight();
    updatePublishedResetButtonsHighlight();
    updateResetAnimButtonsHighlight();
    updateAnimFilterInfo();

    // Cartouche d'infos (date courante de l'animation) — seulement si des
    // métadonnées existent déjà : sans elles, updateCurrentDate écrirait le
    // texte de substitution '--/--/----'.
    if (pkg.metadata?.endDate) pkg.updateCurrentDate?.(pkg.metadata.endDate);
}

// Recharge la page pour appliquer la nouvelle langue, en conservant l'onglet
// actif. La préférence a déjà été persistée (navigateur + backend) par l'appelant.
function reloadWithLanguage(newLanguage) {
    persistLanguagePreference(newLanguage);

    // Conserver l'onglet actif sans dépendre du paramètre ?lang
    const url = new URL(window.location);
    url.searchParams.delete('lang');

    // Même clé par page que initTabMemory (mode principal / Évolution).
    const activeTab = localStorage.getItem(activeTabStorageKey());
    if (activeTab && activeTab !== 'data') { // 'data' est l'onglet par défaut
        url.hash = activeTab;
    }

    // Recharger avec la nouvelle langue (détectée via cookie/localStorage).
    // `location.replace()` seul ne suffit pas : quand seul le fragment change
    // (cas courant, on ne fait qu'ajouter #onglet), le navigateur se contente
    // d'une navigation de fragment, sans recharger. D'où l'ancien
    // `setTimeout(reload, 100)` de secours — qui partait aussi quand la
    // navigation avait bien eu lieu, et chargeait alors la page deux fois.
    // On réécrit donc l'URL sans naviguer, puis on recharge : un seul
    // chargement, quel que soit l'écart entre l'URL courante et la cible.
    try {
        window.history.replaceState(null, '', url.toString());
    } catch (e) {
        // Réécriture refusée : on recharge quand même, la langue vient du
        // cookie. Seuls l'onglet mémorisé et le nettoyage de ?lang sont perdus.
        console.warn('Réécriture de l\'URL impossible avant rechargement:', e);
    }
    window.location.reload();
}

// ----------- ENREGISTREMENT (UI -> options.record) ------------
// `field` : cible de l'indicateur « Enregistré ✓ », à nommer quand l'appel ne
// vient pas d'une saisie dans un champ suivi (cf. saveRecordSettings).
function changeRecordValues(field = undefined) {
    try {
        // S'assurer que la structure existe
        pkg.options.record = pkg.options.record || {};
        pkg.options.record.mediaRecorder = pkg.options.record.mediaRecorder || {};

        if (inputRecordFps && inputRecordFps.value !== '') {
            pkg.options.record.fps = normalizeRecordingFps(inputRecordFps.value);
        }
        if (inputRecordBitrate && inputRecordBitrate.value !== '') {
            const bitrateMbps = normalizeRecordingBitrateMbps(inputRecordBitrate.value);
            pkg.options.record.mediaRecorder.videoBitsPerSecond = bitrateMbps * 1_000_000;
        }
        // Un format de repli seulement affiché n'est pas un choix de l'utilisateur.
        if (selectRecordMime && selectRecordMime.value !== '' && selectRecordMime.value !== recordMimeShownFallback) {
            pkg.options.record.mediaRecorder.mimeType = selectRecordMime.value;
        }
        if (selectRecordResolution) {
            pkg.options.record.captureResolution = normalizeCaptureResolution(selectRecordResolution.value);
        }
        if (selectRecordColorFidelity) {
            pkg.options.record.colorFidelity = normalizeColorFidelity(selectRecordColorFidelity.value);
        }
        if (inputRecordSlowdown && inputRecordSlowdown.value !== '') {
            const sd = normalizeRecordingSlowdownFactor(inputRecordSlowdown.value);
            pkg.options.record.mediaRecorder.slowdownFactor = sd;
            if (cbRecordNormalize) {
                cbRecordNormalize.disabled = sd === 1;
                const normalizeLabel = cbRecordNormalize.labels?.[0];
                if (normalizeLabel) normalizeLabel.style.opacity = sd === 1 ? '0.4' : '';
            }
        }
        if (inputRecordScaleFactor && inputRecordScaleFactor.value !== '') {
            const sc = normalizeRecordingScaleFactor(inputRecordScaleFactor.value);
            pkg.options.record.mediaRecorder.scaleFactor = sc;
        }
        updateRecordResolutionWarning();
        if (inputRecordFileName) {
            pkg.options.record.fileName = inputRecordFileName.value.trim();
        }
        if (cbRecordNormalize) {
            pkg.options.record.mediaRecorder.offlineNormalization = !!cbRecordNormalize.checked;
        }

        // ------- AUDIO UTILISATEUR -------
        try {
            pkg.options.record.audio = pkg.options.record.audio || {};
            // Bornes de la musique lues EN PREMIER : updateMusicSyncUi (plus
            // bas) ramène le champ « Commencer à » sur la valeur appliquée, ce
            // qui effacerait une saisie pas encore lue.
            // Champ désactivé : il affiche le départ calculé par « Garder la
            // fin du morceau », pas un choix à retenir.
            if (inputAudioStart && !inputAudioStart.disabled && inputAudioStart.value !== '') {
                const seconds = Number(inputAudioStart.value);
                pkg.options.record.audio.startSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
            }
            // Point de fin : vide, ou à la fin du morceau, il n'y en a pas (0).
            if (inputAudioEnd) {
                const seconds = inputAudioEnd.value === '' ? 0 : Number(inputAudioEnd.value);
                const atEnd = musicNaturalEndMs > 0 && seconds * 1000 >= musicNaturalEndMs - 100;
                pkg.options.record.audio.endSeconds = Number.isFinite(seconds) && seconds > 0 && !atEnd ? seconds : 0;
            }
            if (cbAudioTrimSilence) {
                pkg.options.record.audio.trimSilence = !!cbAudioTrimSilence.checked;
            }
            if (cbAudioKeepEnding) pkg.options.record.audio.keepEnding = !!cbAudioKeepEnding.checked;
            // La durée utile de la musique (départ, blanc de fin) change : le
            // plan recalculé plus bas (refreshTimingPlan) s'appuie dessus.
            applyMusicBounds();
            // Départ saisi au-delà de la musique : c'est la valeur ramenée,
            // affichée dans le champ, qui est enregistrée.
            if (musicEndMs > 0 && !keepEndingApplies()) {
                pkg.options.record.audio.startSeconds = Math.round(musicStartMs / 100) / 10;
            }
            // De même pour le point de fin, ramené dans ses bornes.
            if (musicEndMs > 0 && pkg.options.record.audio.endSeconds > 0) {
                pkg.options.record.audio.endSeconds = musicEndMs < musicNaturalEndMs
                    ? Math.round(musicEndMs / 100) / 10 : 0;
            }
            // La musique récente garde ses points de départ et de fin.
            if (pkg.options.record.audio.file) {
                pkg.options.record.audio.recent = withRecentStart(pkg.options.record.audio.recent,
                    pkg.options.record.audio.file, pkg.options.record.audio.startSeconds || 0,
                    pkg.options.record.audio.endSeconds || 0);
            }
            if (cbRecordAudioEnable) {
                const wasEnabled = pkg.options.record.audio.enabled;
                pkg.options.record.audio.enabled = !!cbRecordAudioEnable.checked;
                // Audio désactivé alors que la durée était calée dessus :
                // revenir au mode rythme, en conservant le rythme calculé.
                if (wasEnabled && !pkg.options.record.audio.enabled && isMusicLocked()) {
                    dbgUi('Mode musique quitté - audio désactivé');
                    setRhythmMode('rate');
                }
                updateMusicSyncUi();
            }
            if (inputAudioVolume && inputAudioVolume.value !== '') {
                pkg.options.record.audio.volume = volumeFromSlider(inputAudioVolume.value);
            }
            if (cbAudioFadeOut) pkg.options.record.audio.fadeOut = !!cbAudioFadeOut.checked;
            if (cbAudioLoop) pkg.options.record.audio.loop = !!cbAudioLoop.checked;
            if (cbAudioFadeIn) pkg.options.record.audio.fadeIn = !!cbAudioFadeIn.checked;
            if (cbAudioLoopCrossfade) pkg.options.record.audio.loopCrossfade = !!cbAudioLoopCrossfade.checked;
            if (cbAudioNormalize) pkg.options.record.audio.normalize = !!cbAudioNormalize.checked;
            // Cochée : le curseur rejoint le niveau standard de cette musique.
            applyStandardLevel();
            if (cbAudioPlaylistCrossfade) pkg.options.record.audio.playlistCrossfade = !!cbAudioPlaylistCrossfade.checked;
            // Durées bornées, et le champ ramené à la valeur retenue.
            for (const [input, key, fallback] of [
                [inputAudioFadeInSeconds, 'fadeInSeconds', AUDIO_FADE_IN_SECONDS],
                [inputAudioFadeOutSeconds, 'fadeOutSeconds', AUDIO_FADE_OUT_SECONDS],
                [inputAudioLoopCrossfadeSeconds, 'loopCrossfadeSeconds', AUDIO_LOOP_CROSSFADE_SECONDS],
                [inputAudioPlaylistCrossfadeSeconds, 'playlistCrossfadeSeconds', AUDIO_PLAYLIST_CROSSFADE_SECONDS],
            ]) {
                if (!input) continue;
                const seconds = normalizeFadeSeconds(input.value, pkg.options.record.audio[key] ?? fallback);
                pkg.options.record.audio[key] = seconds;
                input.value = String(seconds);
            }
            // Aperçu ou écoute en cours : le nouveau volume s'entend aussitôt.
            pkg.setPlaybackVolume?.(audioOutputVolume());
        } catch(e) { console.warn('changeRecordValues audio error:', e); }

        // Sauvegarder automatiquement les paramètres d'enregistrement
        saveRecordSettings(field === undefined ? lastTouchedRecordField : field);

        // Le FPS peut modifier la durée minimale réalisable (une frame par
        // date) et le nombre d'images : recalculer le plan partagé.
        refreshTimingPlan({ save: false });
    } catch(e) {
        console.warn('changeRecordValues error:', e);
    }
}

// ----- Persistance des paramètres d'enregistrement -----
//
// Ces réglages sont une PRÉFÉRENCE GLOBALE, enregistrée dans settings.json côté
// serveur (comme la langue) et non dans le profil : ils décrivent la machine et
// le navigateur, pas le style de la carte. Ils vivaient auparavant dans le seul
// localStorage, donc étaient perdus au changement de navigateur ou au vidage du
// cache — d'où la migration ci-dessous.

const LEGACY_RECORD_SETTINGS_KEY = 'recordSettings';

const saveRecordSettingsDebounced = makeDebouncedSettingsSaver(500);

// Traduit pkg.options.record vers la forme plate attendue par l'API
// (snake_case, bitrate en Mbps comme dans l'UI plutôt qu'en bits/s).
function recordSettingsPayload() {
    const record = pkg.options.record || {};
    const mr = record.mediaRecorder || {};
    const audio = record.audio || {};
    return {
        mode: record.mode || 'mediarecorder',
        capture_resolution: normalizeCaptureResolution(record.captureResolution),
        color_fidelity: normalizeColorFidelity(record.colorFidelity),
        fps: normalizeRecordingFps(record.fps),
        mime_type: mr.mimeType || 'video/webm;codecs=vp9',
        bitrate_mbps: normalizeRecordingBitrateMbps(Number(mr.videoBitsPerSecond) / 1_000_000),
        slowdown_factor: mr.slowdownFactor || 1,
        scale_factor: mr.scaleFactor || 1,
        file_name: (record.fileName || '').trim(),
        offline_normalization: mr.offlineNormalization ?? true,
        audio_enabled: audio.enabled || false,
        audio_volume: (typeof audio.volume === 'number') ? audio.volume : 1,
        audio_trim_silence: !!audio.trimSilence,
        audio_keep_ending: !!audio.keepEnding,
        audio_fade_out: !!audio.fadeOut,
        audio_loop: !!audio.loop,
        audio_file: audio.file || '',
        audio_file_name: audio.fileName || '',
        audio_start_seconds: Math.max(0, Number(audio.startSeconds) || 0),
        audio_end_seconds: Math.max(0, Number(audio.endSeconds) || 0),
        audio_recent: Array.isArray(audio.recent) ? audio.recent : [],
        audio_playlist: Array.isArray(audio.playlist) ? audio.playlist : [],
        audio_playlist_crossfade: audio.playlistCrossfade !== false,
        audio_playlist_crossfade_seconds: normalizeFadeSeconds(audio.playlistCrossfadeSeconds, AUDIO_PLAYLIST_CROSSFADE_SECONDS),
        audio_fade_out_seconds: normalizeFadeSeconds(audio.fadeOutSeconds, AUDIO_FADE_OUT_SECONDS),
        audio_fade_in: !!audio.fadeIn,
        audio_fade_in_seconds: normalizeFadeSeconds(audio.fadeInSeconds, AUDIO_FADE_IN_SECONDS),
        audio_loop_crossfade: !!audio.loopCrossfade,
        audio_normalize: audio.normalize !== false,
        audio_loop_crossfade_seconds: normalizeFadeSeconds(audio.loopCrossfadeSeconds, AUDIO_LOOP_CROSSFADE_SECONDS),
    };
}

// Applique une réponse `recording` de l'API sur pkg.options.record.
function applyRecordSettingsPayload(recording) {
    if (!recording || typeof recording !== 'object') return false;
    pkg.options.record = pkg.options.record || {};
    pkg.options.record.mode = recording.mode || 'mediarecorder';
    pkg.options.record.captureResolution = normalizeCaptureResolution(recording.capture_resolution);
    pkg.options.record.colorFidelity = normalizeColorFidelity(recording.color_fidelity);
    pkg.options.record.fps = normalizeRecordingFps(recording.fps);
    pkg.options.record.mediaRecorder = pkg.options.record.mediaRecorder || {};
    pkg.options.record.mediaRecorder.mimeType = recording.mime_type || 'video/webm;codecs=vp9';
    pkg.options.record.mediaRecorder.videoBitsPerSecond =
        normalizeRecordingBitrateMbps(recording.bitrate_mbps) * 1_000_000;
    pkg.options.record.mediaRecorder.slowdownFactor = recording.slowdown_factor || 1;
    pkg.options.record.mediaRecorder.scaleFactor = recording.scale_factor || 1;
    pkg.options.record.fileName = (typeof recording.file_name === 'string') ? recording.file_name : '';
    pkg.options.record.mediaRecorder.offlineNormalization = recording.offline_normalization ?? true;
    pkg.options.record.audio = pkg.options.record.audio || {};
    pkg.options.record.audio.enabled = recording.audio_enabled || false;
    pkg.options.record.audio.volume =
        (typeof recording.audio_volume === 'number') ? recording.audio_volume : 1;
    pkg.options.record.audio.trimSilence = !!recording.audio_trim_silence;
    pkg.options.record.audio.keepEnding = !!recording.audio_keep_ending;
    pkg.options.record.audio.fadeOut = !!recording.audio_fade_out;
    pkg.options.record.audio.loop = !!recording.audio_loop;
    // Dernière musique choisie, rechargée par restoreSavedMusic.
    pkg.options.record.audio.file = (typeof recording.audio_file === 'string') ? recording.audio_file : '';
    pkg.options.record.audio.fileName = (typeof recording.audio_file_name === 'string') ? recording.audio_file_name : '';
    pkg.options.record.audio.startSeconds = Math.max(0, Number(recording.audio_start_seconds) || 0);
    pkg.options.record.audio.endSeconds = Math.max(0, Number(recording.audio_end_seconds) || 0);
    pkg.options.record.audio.recent = Array.isArray(recording.audio_recent) ? recording.audio_recent : [];
    pkg.options.record.audio.playlist = Array.isArray(recording.audio_playlist) ? recording.audio_playlist : [];
    pkg.options.record.audio.playlistCrossfade = recording.audio_playlist_crossfade !== false;
    pkg.options.record.audio.playlistCrossfadeSeconds = normalizeFadeSeconds(
        recording.audio_playlist_crossfade_seconds, AUDIO_PLAYLIST_CROSSFADE_SECONDS);
    pkg.options.record.audio.fadeOutSeconds = normalizeFadeSeconds(recording.audio_fade_out_seconds, AUDIO_FADE_OUT_SECONDS);
    pkg.options.record.audio.fadeIn = !!recording.audio_fade_in;
    pkg.options.record.audio.fadeInSeconds = normalizeFadeSeconds(recording.audio_fade_in_seconds, AUDIO_FADE_IN_SECONDS);
    pkg.options.record.audio.loopCrossfade = !!recording.audio_loop_crossfade;
    pkg.options.record.audio.normalize = recording.audio_normalize !== false;
    pkg.options.record.audio.loopCrossfadeSeconds = normalizeFadeSeconds(
        recording.audio_loop_crossfade_seconds, AUDIO_LOOP_CROSSFADE_SECONDS);
    return true;
}

// Reprise unique des réglages restés dans localStorage (ancien stockage).
// Ne s'applique que si le serveur n'a jamais reçu de réglages vidéo
// (recording_configured=false) : passé ce point, le serveur fait référence et
// un localStorage périmé d'un autre navigateur ne peut plus l'écraser. La clé
// locale est supprimée dans tous les cas pour ne pas rejouer la migration.
function migrateLegacyRecordSettings(userSettings) {
    let legacy = null;
    try {
        const raw = localStorage.getItem(LEGACY_RECORD_SETTINGS_KEY);
        if (raw) legacy = JSON.parse(raw);
    } catch (_) {}
    if (!legacy || !legacy.mode) return false;

    try { localStorage.removeItem(LEGACY_RECORD_SETTINGS_KEY); } catch (_) {}

    if (userSettings && userSettings.recording_configured) return false;

    pkg.options.record = pkg.options.record || {};
    pkg.options.record.mode = legacy.mode;
    pkg.options.record.fps = normalizeRecordingFps(legacy.fps);
    pkg.options.record.mediaRecorder = pkg.options.record.mediaRecorder || {};
    pkg.options.record.mediaRecorder.mimeType = legacy.mediaRecorder?.mimeType || 'video/webm;codecs=vp9';
    pkg.options.record.mediaRecorder.videoBitsPerSecond = normalizeRecordingBitrateMbps(
        Number(legacy.mediaRecorder?.videoBitsPerSecond) / 1_000_000
    ) * 1_000_000;
    pkg.options.record.mediaRecorder.slowdownFactor = legacy.mediaRecorder?.slowdownFactor || 1;
    pkg.options.record.mediaRecorder.scaleFactor = legacy.mediaRecorder?.scaleFactor || 1;
    pkg.options.record.mediaRecorder.offlineNormalization = legacy.mediaRecorder?.offlineNormalization ?? true;
    pkg.options.record.audio = pkg.options.record.audio || {};
    pkg.options.record.audio.enabled = legacy.audio?.enabled || false;
    pkg.options.record.audio.volume = (typeof legacy.audio?.volume === 'number') ? legacy.audio.volume : 1;

    // Sans attendre : la valeur reprise doit être sur le disque même si
    // l'utilisateur ne touche plus à l'onglet Enregistrement.
    saveSettingsPatch({ recording: recordSettingsPayload() });
    console.log('🎬 [RECORD] Réglages d\'enregistrement repris depuis localStorage vers le serveur');
    return true;
}

// Sauvegarde les paramètres d'enregistrement côté serveur (débouncé : les
// champs numériques émettent un événement par frappe).
//
// Exportée parce que le suivi de performance (recording_perf.js) modifie le
// ralentissement depuis un toast, donc hors de tout événement de formulaire.
// `field` désigne le champ sur lequel afficher « Enregistré ✓ » : par défaut le
// dernier manipulé, mais les appelants qui ne partent pas d'une saisie doivent
// le nommer, sinon l'indicateur s'allumerait sur un champ sans rapport.
export function saveRecordSettings(field = lastTouchedRecordField) {
    try {
        const promise = saveRecordSettingsDebounced({ recording: recordSettingsPayload() });
        // Sans champ identifié (initialisation, reprise programmatique), la
        // sauvegarde a bien lieu mais sans retour visuel : il n'y a alors aucune
        // action utilisateur à confirmer.
        if (field) reportSave(field, promise);
    } catch(e) {
        console.warn('Save record settings error:', e);
    }
}

// Restaure les paramètres d'enregistrement depuis les préférences serveur déjà
// chargées par init.js (window.userSettings), avec reprise de l'ancien
// localStorage au premier démarrage suivant la migration.
function loadRecordSettings() {
    try {
        const userSettings = window.userSettings || null;
        if (migrateLegacyRecordSettings(userSettings)) return true;
        if (userSettings && userSettings.recording_configured) {
            return applyRecordSettingsPayload(userSettings.recording);
        }
    } catch(e) {
        console.warn('Load record settings error:', e);
    }
    return false;
}

// ----- Persistance des réglages d'animation (rythme/timing) -----
//
// Comme `recording`, ce sont des PRÉFÉRENCES GLOBALES persistées dans
// settings.json (clé `animation`) : jamais dans un thème. Changer de thème ne
// doit modifier ni le tempo, ni les dates, ni le calage musique, ni le suivi
// de caméra.

const saveAnimationSettingsDebounced = makeDebouncedSettingsSaver(500);

// Les pages Évolution, Mes poses et Parcours ont leur propre rythme
// (`evolution_animation`, `poses_animation`, `parcours_animation`) : des
// années de données ne se jouent pas au tempo des trouvailles, ni un parcours
// en quanta de temps écran. Une page absente de la table écrirait la clé de
// la page principale (repli de perPage).
function animationSettingsKey() {
    return perPage({
        main: 'animation', evolution: 'evolution_animation',
        poses: 'poses_animation', parcours: 'parcours_animation',
    });
}

// Traduit pkg.options.animation/flash vers la forme snake_case de l'API.
function animationSettingsPayload() {
    const a = pkg.options.animation || {};
    const dps = Number(a.daysPerSecond);
    const total = Number(a.totalDurationSeconds);
    return {
        rhythm_mode: ['rate', 'duration', 'music'].includes(a.rhythmMode) ? a.rhythmMode : 'rate',
        days_per_second: Number.isFinite(dps) && dps > 0 ? dps : TIMING_LIMITS.daysPerSecond.fallback,
        total_duration_seconds: Number.isFinite(total) && total > 0 ? total : TIMING_LIMITS.totalDurationSeconds.fallback,
        extra_end_seconds: Math.max(0, Number(a.extraEndSeconds) || 0),
        camera_follow: a.cameraFollow === true && isMainPage(),
        camera_dynamism: Math.min(4, Math.max(1, Math.round(Number(a.cameraDynamism) || 2))),
        camera_follow_mode: a.cameraFollowMode === 'trail' ? 'trail' : 'days',
        camera_return_home: a.cameraReturnHome !== false,
        camera_prefer_home: a.cameraPreferHome === true,
        // Miroir de la durée du flash (réglage de thème) : persistée comme
        // repli au démarrage quand aucun thème ne s'applique.
        flash_duration_ms: Math.round(Number(pkg.options.flash?.duration) || 1000),
        // Idem pour la durée du tracé des traits de déplacement (sans objet en
        // mode Évolution, où les traits n'existent pas).
        ...(isLifecyclePage() ? {} : { trail_duration_ms: normalizeTrailOptions(pkg.options.trail).duration }),
        // Plage « Données » étendue aux événements des couches annexes
        // affichées — n'a de sens que sur la page principale.
        extend_side_events: a.extendSideEvents === true && isMainPage(),
    };
}

// Sauvegarde débouncée : les champs numériques émettent un événement par
// frappe. Pas d'indicateur « Enregistré » par champ : ces réglages n'en ont
// jamais eu (la confirmation visuelle porte sur l'onglet Enregistrement).
export function saveAnimationSettings() {
    try {
        saveAnimationSettingsDebounced({ [animationSettingsKey()]: animationSettingsPayload() });
    } catch(e) {
        console.warn('Save animation settings error:', e);
    }
}

// Applique la clé `animation` des préférences serveur sur pkg.options.
// Un mode 'music' persisté ne peut pas s'appliquer d'emblée (la musique n'est
// pas encore rechargée) : on part sur 'rate' avec le dernier rythme, et
// restoreSavedMusic le rétablit une fois la musique lue.
function applyAnimationSettingsPayload(anim) {
    if (!anim || typeof anim !== 'object') return false;
    pkg.options.animation = pkg.options.animation || {};
    const a = pkg.options.animation;
    const dps = Number(anim.days_per_second);
    if (Number.isFinite(dps) && dps > 0) {
        a.daysPerSecond = Math.min(TIMING_LIMITS.daysPerSecond.max, Math.max(TIMING_LIMITS.daysPerSecond.min, dps));
    }
    const total = Number(anim.total_duration_seconds);
    if (Number.isFinite(total) && total > 0) {
        a.totalDurationSeconds = Math.min(TIMING_LIMITS.totalDurationSeconds.max, total);
    }
    const extra = Number(anim.extra_end_seconds);
    if (Number.isFinite(extra) && extra >= 0) {
        a.extraEndSeconds = Math.min(TIMING_LIMITS.extraEndSeconds.max, extra);
    }
    if (typeof anim.camera_follow === 'boolean') a.cameraFollow = anim.camera_follow;
    // Suivi de caméra : sans objet quand des milliers de caches bougent à la fois.
    if (isLifecyclePage()) a.cameraFollow = false;
    const cameraDynamism = Math.round(Number(anim.camera_dynamism));
    if (cameraDynamism >= 1 && cameraDynamism <= 4) a.cameraDynamism = cameraDynamism;
    if (anim.camera_follow_mode === 'trail' || anim.camera_follow_mode === 'days') {
        a.cameraFollowMode = anim.camera_follow_mode;
    }
    if (typeof anim.camera_return_home === 'boolean') a.cameraReturnHome = anim.camera_return_home;
    if (typeof anim.camera_prefer_home === 'boolean') a.cameraPreferHome = anim.camera_prefer_home;
    if (typeof anim.extend_side_events === 'boolean') a.extendSideEvents = anim.extend_side_events;
    const flash = Number(anim.flash_duration_ms);
    if (Number.isFinite(flash) && flash > 0) {
        pkg.options.flash = pkg.options.flash || {};
        pkg.options.flash.duration = Math.round(Math.min(10000, Math.max(100, flash)));
    }
    const trail = Number(anim.trail_duration_ms);
    if (Number.isFinite(trail) && trail > 0) {
        pkg.options.trail = pkg.options.trail || {};
        const [min, max] = TRAIL_DURATION_RANGE;
        pkg.options.trail.duration = Math.round(Math.min(max, Math.max(min, trail)));
    }
    const mode = anim.rhythm_mode;
    a.rhythmMode = (mode === 'duration') ? 'duration' : 'rate';
    musicRhythmToRestore = mode === 'music';
    // timePerDay : valeur canonique dérivée du rythme ; recalée sur le plan
    // dès que le nombre de jours est connu.
    a.timePerDay = 1000 / (a.daysPerSecond || TIMING_LIMITS.daysPerSecond.fallback);
    return true;
}

// Restaure les préférences d'animation depuis window.userSettings (déjà
// chargé par init.js). Les anciens settings sans clé `animation` gardent les
// valeurs par défaut du client — pas de migration depuis les anciens thèmes
// (plusieurs profils pouvaient contenir des vitesses différentes).
function loadAnimationSettings() {
    try {
        const anim = window.userSettings?.[animationSettingsKey()];
        if (anim && typeof anim === 'object') {
            return applyAnimationSettingsPayload(anim);
        }
    } catch(e) {
        console.warn('Load animation settings error:', e);
    }
    return false;
}


// ----------- BDD ------------

// Filtres

// synchronise les dates de selection des pickers avec BDD
// Étendue (numéros de jour) des événements des couches annexes affichées :
// jours de visite des points DNF et étapes des caches posées. Les entrées
// viennent des index déjà filtrés — vides quand la couche est coupée, en
// mode Lab seul, ou sans données : l'étendue est alors null.
function sideEventDayExtent() {
    let start = Infinity, end = -Infinity;
    const feed = (day) => {
        if (!Number.isFinite(day)) return;
        if (day < start) start = day;
        if (day > end) end = day;
    };
    for (const e of pkg.getDnfEntries?.() || []) {
        for (const d of e.visitDays || []) feed(d);
        feed(e.resolveDay);
    }
    for (const e of pkg.getOwnerEntries?.() || []) {
        for (const d of e.visitDays || []) feed(d);
    }
    return end >= start ? { start, end } : null;
}

// Bornes « Données » de l'animation : étendue des trouvailles, élargie à
// celle des événements des couches annexes affichées quand la case
// « Étendre aux DNF et étapes des caches posées » est cochée — sans elle,
// un DNF ou une archive hors des dates de trouvailles n'est jamais joué.
function animDataDefaults() {
    let start = defaultStartDate, end = defaultEndDate;
    if (pkg.options?.animation?.extendSideEvents === true) {
        const side = sideEventDayExtent();
        if (side) {
            const sideStart = dayNumberToDate(side.start);
            const sideEnd = dayNumberToDate(side.end);
            start = start instanceof Date && start < sideStart ? start : sideStart;
            end = end instanceof Date && end > sideEnd ? end : sideEnd;
        }
    }
    return { start, end };
}

// Même jour calendaire ? Les bornes sont toujours à minuit local : comparer
// les composantes suffit, sans se soucier du fuseau.
function sameCalendarDay(a, b) {
    return a instanceof Date && b instanceof Date
        && a.getFullYear() === b.getFullYear()
        && a.getMonth() === b.getMonth()
        && a.getDate() === b.getDate();
}

// Recalcule les bornes « Données » de l'animation (case d'extension,
// bascule d'une couche annexe, nouveau filtrage) : une borne encore posée
// sur l'ancienne valeur « Données » suit la nouvelle ; une borne
// personnalisée ne bouge pas. Appelée par dnf_data/owner_data (bascule de
// couche) et bdd.js (reconstruction des index).
export function refreshAnimDateDefaults() {
    const next = animDataDefaults();
    const a = pkg.options?.animation;
    let changed = false;
    if (a) {
        if (!(a.dateStart instanceof Date) || sameCalendarDay(a.dateStart, lastAnimDefaultStart)) {
            if (next.start instanceof Date && !sameCalendarDay(a.dateStart, next.start)) {
                setAnimDateBound('dateStart', '#animDateStart', next.start);
                changed = true;
            }
        }
        if (!(a.dateEnd instanceof Date) || sameCalendarDay(a.dateEnd, lastAnimDefaultEnd)) {
            if (next.end instanceof Date && !sameCalendarDay(a.dateEnd, next.end)) {
                setAnimDateBound('dateEnd', '#animDateEnd', next.end);
                changed = true;
            }
        }
    }
    lastAnimDefaultStart = next.start;
    lastAnimDefaultEnd = next.end;
    updateResetAnimButtonsHighlight();
    if (changed) updateDeltaDaysAndTimes();
    // L'axe de la barre de chronologie suit la même étendue.
    pkg.refreshTimelineBar?.();
}

export function setPickerDates(metadata, { preserveAnimationDates = false } = {}) {
    const startDateElement = document.querySelector('#datePickerStart');
    const endDateElement = document.querySelector('#datePickerEnd');

    // Anciens défauts formatés, capturés AVANT la réassignation des variables
    // default* ci-dessous : ils distinguent un champ encore « au défaut » (il
    // suit les nouvelles bornes des données — réimport, vidage) d'une valeur
    // utilisateur, conservée. Défaut absent → '' (premier chargement).
    const prevFormattedStartDate = formatDateForPickers(defaultStartDate);
    const prevFormattedEndDate = formatDateForPickers(defaultEndDate);
    const prevFormattedPublishedStartDate = formatDateForPickers(defaultPublishedStartDate);
    const prevFormattedPublishedEndDate = formatDateForPickers(defaultPublishedEndDate);

    // Capture des dates par défaut (clonées pour éviter toute mutation)
    defaultStartDate = metadata.startDate ? new Date(metadata.startDate) : null;
    defaultEndDate = metadata.endDate ? new Date(metadata.endDate) : null;
    // Utiliser les vraies dates de publication depuis les métadonnées
    defaultPublishedStartDate = metadata.publishedStartDate ? new Date(metadata.publishedStartDate) : null;
    defaultPublishedEndDate = metadata.publishedEndDate ? new Date(metadata.publishedEndDate) : null;

    // La sélection persistée restaurée par restoreSelectedValues ne doit pas
    // être écrasée par les bornes des données : n'écrire le champ (et l'état
    // Tempus Dominus) que s'il est vide ou affiche encore l'ANCIEN défaut —
    // il suit alors les nouvelles bornes (nouveau défaut, ou '' si absent).
    const applyPickerDefault = (el, newDate, prevFormatted) => {
        if (!el) return;
        const current = (el.value || '').trim();
        if (current && current !== prevFormatted) return;
        setTdDate(el, newDate);
        el.value = formatDateForPickers(newDate);
    };

    // Tempus Dominus : définir la date via l'API + l'input texte. Champs absents
    // en mode Évolution (pas de période de découverte) : seules les dates
    // d'animation sont alors réglées.
    applyPickerDefault(startDateElement, defaultStartDate, prevFormattedStartDate);
    applyPickerDefault(endDateElement, defaultEndDate, prevFormattedEndDate);

    updateResetButtonsHighlight();

    // Initialiser les datepickers de publication avec les mêmes valeurs par défaut
    const publishedStartElement = document.querySelector('#publishedDatePickerStart');
    const publishedEndElement = document.querySelector('#publishedDatePickerEnd');
    if (publishedStartElement && publishedEndElement) {
        // S'assurer que Tempus Dominus est initialisé
        if (!getTempusDominus(publishedStartElement)) {
            initTempusDominus(publishedStartElement, { display: { components: { clock: false } }, localization: { format: pkg.tdDatePickerFormat() } });
        }
        if (!getTempusDominus(publishedEndElement)) {
            initTempusDominus(publishedEndElement, { display: { components: { clock: false } }, localization: { format: pkg.tdDatePickerFormat() } });
        }

        applyPickerDefault(publishedStartElement, defaultPublishedStartDate, prevFormattedPublishedStartDate);
        applyPickerDefault(publishedEndElement, defaultPublishedEndDate, prevFormattedPublishedEndDate);

        updatePublishedResetButtonsHighlight();
    }

    // Pré-remplir les datepickers Animation avec les bornes « Données » —
    // étendues aux couches annexes quand la case correspondante est cochée.
    // Au recalcul lié aux « Découvertes affichées » (pas à un chargement de
    // données), ne pas écraser une plage d'animation personnalisée : la
    // reconstruction d'index qui suit appelle refreshAnimDateDefaults, qui
    // fait suivre une borne encore à l'ancien défaut et préserve les autres.
    const animStartElement = document.querySelector('#animDateStart');
    const animEndElement = document.querySelector('#animDateEnd');
    const animDefaults = animDataDefaults();
    if (!preserveAnimationDates) {
        lastAnimDefaultStart = animDefaults.start;
        lastAnimDefaultEnd = animDefaults.end;

        if (animStartElement && animDefaults.start) {
            setTdDate(animStartElement, animDefaults.start);
            animStartElement.value = formatDateForPickers(animDefaults.start);
            pkg.options.animation.dateStart = animDefaults.start;
        }

        if (animEndElement && animDefaults.end) {
            setTdDate(animEndElement, animDefaults.end);
            animEndElement.value = formatDateForPickers(animDefaults.end);
            pkg.options.animation.dateEnd = animDefaults.end;
        }
    }

    // Mettre à jour les boutons reset Animation aussi
    updateResetAnimButtonsHighlight();

    // Un champ conservé (valeur restaurée ou personnalisée) n'a émis aucun
    // change : appliquer explicitement la sélection au jeu chargé — rôle que
    // jouaient jusqu'ici les change des champs écrasés. Le debounce coalesce
    // avec les change émis par les setTdDate restants ; les puces « Filtre »/
    // « Sélection » et les surlignages reflètent alors la valeur conservée.
    onSelectionChangedDebounced();
    updateAnimFilterInfo();
    updatePublishedResetButtonsHighlight();
}

function formatDateForPickers(date) {
    // Le texte affiché dans les champs suit la préférence de format de date
    // (jj/mm/aaaa ou mm/jj/aaaa) — jamais l'ISO, réservé aux échanges réseau.
    // null/undefined → '' (BDD vide : pas de date par défaut) ; les chaînes
    // passent par parseLocalDate pour éviter le décalage UTC de `new Date`.
    const d = date instanceof Date ? date : pkg.parseLocalDate(date);
    return pkg.formatDateDisplay(d);
}

// Raccourcis de période du panneau Filtres. Ce sont des remplissages
// one-shot : « Cette année » et « 12 derniers mois » écrivent des bornes
// concrètes (persistées comme telles), « Tout » revient aux bornes des
// données — donc à la sémantique null / suivre les données. Les deux champs
// sont écrits sous isBatchReset puis un seul cycle de filtrage est lancé.
function writeFilterPickerDate(el, date) {
    if (!el || !(date instanceof Date)) return;
    setTdDate(el, date);
    el.value = formatDateForPickers(date);
}

function applyFilterPeriodShortcut(target, shortcut) {
    const isFindPeriod = target === 'dates';
    let start = null;
    let end = null;
    if (shortcut === 'all') {
        start = isFindPeriod ? defaultStartDate : defaultPublishedStartDate;
        end = isFindPeriod ? defaultEndDate : defaultPublishedEndDate;
    } else {
        const range = filterPeriodShortcutRange(shortcut);
        start = range?.start || null;
        end = range?.end || null;
    }
    if (!(start instanceof Date) || !(end instanceof Date)) return;

    const startSelector = isFindPeriod ? '#datePickerStart' : '#publishedDatePickerStart';
    const endSelector = isFindPeriod ? '#datePickerEnd' : '#publishedDatePickerEnd';
    const startEl = document.querySelector(startSelector);
    const endEl = document.querySelector(endSelector);
    if (!startEl || !endEl) return;

    isBatchReset = true;
    try {
        writeFilterPickerDate(startEl, start);
        writeFilterPickerDate(endEl, end);
    } finally {
        isBatchReset = false;
    }
    if (isFindPeriod) {
        updateResetButtonsHighlight();
        updateResetAnimButtonsHighlight();
        updateAnimFilterInfo();
    } else {
        updatePublishedResetButtonsHighlight();
    }
    updateFilterInfos();
    onSelectionChangedDebounced();
}

function onFilterPeriodShortcutClick(event) {
    applyFilterPeriodShortcut(event.currentTarget.dataset.periodTarget, event.currentTarget.dataset.periodShortcut);
}

function resetStartDateToDefault(){
    const el = document.querySelector('#datePickerStart');
    const start = defaultStartDate;
    if (!el || !start) return;
    setTdDate(el, start);
    el.value = formatDateForPickers(start);
    onSelectionChangedDebounced();
    updateResetButtonsHighlight();
    updateResetAnimButtonsHighlight();
    updateAnimFilterInfo();
}

function resetEndDateToDefault(){
    const el = document.querySelector('#datePickerEnd');
    const end = defaultEndDate;
    if (!el || !end) return;
    setTdDate(el, end);
    el.value = formatDateForPickers(end);
    onSelectionChangedDebounced();
    updateResetButtonsHighlight();
    updateResetAnimButtonsHighlight();
    updateAnimFilterInfo();
}

function resetPublishedStartDateToDefault(){
    const el = document.querySelector('#publishedDatePickerStart');
    const start = defaultPublishedStartDate;
    if (!el || !start) return;
    setTdDate(el, start);
    el.value = formatDateForPickers(start);
    onSelectionChangedDebounced();
    updatePublishedResetButtonsHighlight();
}

function resetPublishedEndDateToDefault(){
    const el = document.querySelector('#publishedDatePickerEnd');
    const end = defaultPublishedEndDate;
    if (!el || !end) return;
    setTdDate(el, end);
    el.value = formatDateForPickers(end);
    onSelectionChangedDebounced();
    updatePublishedResetButtonsHighlight();
}

function updateDateSourceButton(button, value, isActive){
    if (!button) return;
    const valueElement = button.querySelector('.date-source-value');
    if (valueElement) valueElement.textContent = value || '—';
    button.disabled = !value;
    button.classList.toggle('is-active', Boolean(isActive));
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
}

function updatePublishedResetButtonsHighlight(){
    const btnStart = document.getElementById('btnResetPublishedStartDate');
    const btnEnd = document.getElementById('btnResetPublishedEndDate');
    const currentStart = document.querySelector('#publishedDatePickerStart')?.value;
    const currentEnd = document.querySelector('#publishedDatePickerEnd')?.value;
    const defaultStartStr = defaultPublishedStartDate ? formatDateForPickers(defaultPublishedStartDate) : null;
    const defaultEndStr = defaultPublishedEndDate ? formatDateForPickers(defaultPublishedEndDate) : null;
    if (btnStart) {
        const atDefault = currentStart && defaultStartStr && currentStart === defaultStartStr;
        updateDateSourceButton(btnStart, defaultStartStr, atDefault);
    }
    if (btnEnd) {
        const atDefault = currentEnd && defaultEndStr && currentEnd === defaultEndStr;
        updateDateSourceButton(btnEnd, defaultEndStr, atDefault);
    }
}

function updateResetButtonsHighlight(){
    const btnStart = document.getElementById('btnResetStartDate');
    const btnEnd = document.getElementById('btnResetEndDate');
    const currentStart = document.querySelector('#datePickerStart')?.value;
    const currentEnd = document.querySelector('#datePickerEnd')?.value;
    const defaultStartStr = defaultStartDate ? formatDateForPickers(defaultStartDate) : null;
    const defaultEndStr = defaultEndDate ? formatDateForPickers(defaultEndDate) : null;
    if (btnStart) {
        const atDefault = currentStart && defaultStartStr && currentStart === defaultStartStr;
        updateDateSourceButton(btnStart, defaultStartStr, atDefault);
    }
    if (btnEnd) {
        const atDefault = currentEnd && defaultEndStr && currentEnd === defaultEndStr;
        updateDateSourceButton(btnEnd, defaultEndStr, atDefault);
    }
}

function resetAnimStartDateToDefault(){
    const el = document.querySelector('#animDateStart');
    const start = animDataDefaults().start;
    if (!el || !start) return;
    setTdDate(el, start);
    el.value = formatDateForPickers(start);
    pkg.options.animation.dateStart = start;
    updateResetAnimButtonsHighlight();
    updateDeltaDaysAndTimes();
}

function resetAnimEndDateToDefault(){
    const el = document.querySelector('#animDateEnd');
    const end = animDataDefaults().end;
    if (!el || !end) return;
    setTdDate(el, end);
    el.value = formatDateForPickers(end);
    pkg.options.animation.dateEnd = end;
    updateResetAnimButtonsHighlight();
    updateDeltaDaysAndTimes();
    pkg.refreshZoneLayer?.();
}

function updateResetAnimButtonsHighlight(){
    const btnStart = document.getElementById('btnResetAnimStartDate');
    const btnEnd = document.getElementById('btnResetAnimEndDate');
    const currentStart = document.querySelector('#animDateStart')?.value;
    const currentEnd = document.querySelector('#animDateEnd')?.value;
    const defaults = animDataDefaults();
    const defaultStartStr = defaults.start ? formatDateForPickers(defaults.start) : null;
    const defaultEndStr = defaults.end ? formatDateForPickers(defaults.end) : null;

    if (btnStart) {
        updateDateSourceButton(btnStart, defaultStartStr, currentStart && defaultStartStr && currentStart === defaultStartStr);
    }
    if (btnEnd) {
        updateDateSourceButton(btnEnd, defaultEndStr, currentEnd && defaultEndStr && currentEnd === defaultEndStr);
    }
    updateAnimFilterInfo();
}

// Affichage conditionnel des dates de filtre et de sélection sous les champs
// Animation. Exportée : bdd.js l'appelle après chaque filtrage (changeSelect,
// setExternalDatasetState) puisque l'étendue de la sélection peut changer sans
// toucher aux champs.
export function updateAnimFilterInfo(){
    const startRow = document.getElementById('animFilterStartInfo');
    const endRow = document.getElementById('animFilterEndInfo');
    const startValueEl = document.getElementById('animFilterStartValue');
    const endValueEl = document.getElementById('animFilterEndValue');
    const selStartRow = document.getElementById('animSelectionStartInfo');
    const selEndRow = document.getElementById('animSelectionEndInfo');
    const selStartValueEl = document.getElementById('animSelectionStartValue');
    const selEndValueEl = document.getElementById('animSelectionEndValue');

    const filterStart = document.querySelector('#datePickerStart')?.value?.trim();
    const filterEnd = document.querySelector('#datePickerEnd')?.value?.trim();
    const animStart = document.querySelector('#animDateStart')?.value?.trim();
    const animEnd = document.querySelector('#animDateEnd')?.value?.trim();
    const defaultStartStr = defaultStartDate ? formatDateForPickers(defaultStartDate) : null;
    const defaultEndStr = defaultEndDate ? formatDateForPickers(defaultEndDate) : null;
    // « Données » côté champs d'animation : les bornes étendues aux couches
    // annexes quand la case est cochée (cf. animDataDefaults). Les sources
    // « Sélection » et « Filtre » restent sur l'étendue des trouvailles.
    const animDefaults = animDataDefaults();
    const animDefaultStartStr = animDefaults.start ? formatDateForPickers(animDefaults.start) : null;
    const animDefaultEndStr = animDefaults.end ? formatDateForPickers(animDefaults.end) : null;

    // Étendue réelle des caches sélectionnées (première/dernière date),
    // capturée par bdd.js à chaque filtrage — metadata est mutée par le moteur
    // d'animation au démarrage d'une lecture et ne peut pas servir de source.
    const extent = (typeof pkg.getSelectionDateExtent === 'function') ? pkg.getSelectionDateExtent() : null;
    const selStartStr = extent?.start instanceof Date ? formatDateForPickers(extent.start) : null;
    const selEndStr = extent?.end instanceof Date ? formatDateForPickers(extent.end) : null;

    // « Sélection » n'apporte rien quand l'étendue filtrée rejoint la borne
    // « Données » : le bouton n'apparaît que s'il propose une autre date.
    const showSelStart = !!(selStartRow && selStartStr && selStartStr !== defaultStartStr);
    const showSelEnd = !!(selEndRow && selEndStr && selEndStr !== defaultEndStr);

    if (selStartRow) {
        selStartRow.style.display = showSelStart ? 'flex' : 'none';
        if (showSelStart && selStartValueEl) {
            updateDateSourceButton(selStartValueEl, selStartStr, animStart === selStartStr);
            selStartValueEl.onclick = applySelectionStartToAnim;
        }
    }
    if (selEndRow) {
        selEndRow.style.display = showSelEnd ? 'flex' : 'none';
        if (showSelEnd && selEndValueEl) {
            updateDateSourceButton(selEndValueEl, selEndStr, animEnd === selEndStr);
            selEndValueEl.onclick = applySelectionEndToAnim;
        }
    }

    const showStart = !!(startRow && filterStart && defaultStartStr && filterStart !== defaultStartStr);
    const showEnd = !!(endRow && filterEnd && defaultEndStr && filterEnd !== defaultEndStr);

    if (startRow) {
        startRow.style.display = showStart ? 'flex' : 'none';
        if (showStart && startValueEl) {
            updateDateSourceButton(startValueEl, filterStart, animStart === filterStart);
            startValueEl.onclick = applyFilterStartToAnim;
        }
    }
    if (endRow) {
        endRow.style.display = showEnd ? 'flex' : 'none';
        if (showEnd && endValueEl) {
            updateDateSourceButton(endValueEl, filterEnd, animEnd === filterEnd);
            endValueEl.onclick = applyFilterEndToAnim;
        }
    }

    // Dernière source possible : une date qui n'est ni celle des données, ni
    // celle de la sélection, ni celle du filtre. Sans puce dédiée, les sources
    // simplement décochées laissaient croire à un état neutre au lieu de dire
    // « valeur saisie à la main ».
    const startIsCustom = !!(animStart
        && !(animDefaultStartStr && animStart === animDefaultStartStr)
        && !(showSelStart && animStart === selStartStr)
        && !(showStart && animStart === filterStart));
    const endIsCustom = !!(animEnd
        && !(animDefaultEndStr && animEnd === animDefaultEndStr)
        && !(showSelEnd && animEnd === selEndStr)
        && !(showEnd && animEnd === filterEnd));
    const startCustomInfo = document.getElementById('animCustomStartInfo');
    const endCustomInfo = document.getElementById('animCustomEndInfo');
    if (startCustomInfo) startCustomInfo.hidden = !startIsCustom;
    if (endCustomInfo) endCustomInfo.hidden = !endIsCustom;
}

function applyFilterStartToAnim(){
    const filterStart = document.querySelector('#datePickerStart')?.value;
    if (!filterStart) return;
    const parsed = pkg.parseDateInput(filterStart);
    if (!parsed) return;
    const animStartEl = document.querySelector('#animDateStart');
    if (animStartEl) {
        setTdDate(animStartEl, parsed);
        animStartEl.value = formatDateForPickers(parsed);
    }
    pkg.options.animation.dateStart = parsed;
    updateResetAnimButtonsHighlight();
    updateDeltaDaysAndTimes();
}

function applyFilterEndToAnim(){
    const filterEnd = document.querySelector('#datePickerEnd')?.value;
    if (!filterEnd) return;
    const parsed = pkg.parseDateInput(filterEnd);
    if (!parsed) return;
    const animEndEl = document.querySelector('#animDateEnd');
    if (animEndEl) {
        setTdDate(animEndEl, parsed);
        animEndEl.value = formatDateForPickers(parsed);
    }
    pkg.options.animation.dateEnd = parsed;
    updateResetAnimButtonsHighlight();
    updateDeltaDaysAndTimes();
    pkg.refreshZoneLayer?.();
}

// Boutons « Sélection » : appliquent l'étendue réelle des caches filtrées
// (première / dernière date de la sélection), capturée par bdd.js.
function applySelectionStartToAnim(){
    const start = pkg.getSelectionDateExtent?.().start;
    if (!(start instanceof Date)) return;
    const animStartEl = document.querySelector('#animDateStart');
    if (animStartEl) {
        setTdDate(animStartEl, start);
        animStartEl.value = formatDateForPickers(start);
    }
    pkg.options.animation.dateStart = start;
    updateResetAnimButtonsHighlight();
    updateDeltaDaysAndTimes();
}

function applySelectionEndToAnim(){
    const end = pkg.getSelectionDateExtent?.().end;
    if (!(end instanceof Date)) return;
    const animEndEl = document.querySelector('#animDateEnd');
    if (animEndEl) {
        setTdDate(animEndEl, end);
        animEndEl.value = formatDateForPickers(end);
    }
    pkg.options.animation.dateEnd = end;
    updateResetAnimButtonsHighlight();
    updateDeltaDaysAndTimes();
    pkg.refreshZoneLayer?.();
}

// Champ + option d'une borne de l'animation : les mêmes trois lignes que les
// boutons « Sélection » ci-dessus. Le champ peut être absent (pages sans
// onglet Animation) : l'option — seule lue par le moteur — est posée quand
// même.
function setAnimDateBound(field, selector, date) {
    const el = document.querySelector(selector);
    if (el) {
        setTdDate(el, date);
        el.value = formatDateForPickers(date);
    }
    pkg.options.animation[field] = date;
    // La fin est la référence de l'échelle de la couche de zones.
    if (field === 'dateEnd') pkg.refreshZoneLayer?.();
}

// Barre de chronologie (timeline_bar.js) : pose les bornes de l'animation
// comme les boutons « Sélection » — champ, options, pastilles et plan
// recalculés. `start`/`end` : Date à poser, null pour la valeur par
// défaut des données, undefined pour ne pas toucher.
export function setAnimationDates({ start, end } = {}) {
    let changed = false;
    const defaults = animDataDefaults();
    if (start !== undefined) {
        const date = start === null ? defaults.start : start;
        if (date instanceof Date) {
            setAnimDateBound('dateStart', '#animDateStart', date);
            changed = true;
        }
    }
    if (end !== undefined) {
        const date = end === null ? defaults.end : end;
        if (date instanceof Date) {
            setAnimDateBound('dateEnd', '#animDateEnd', date);
            changed = true;
        }
    }
    if (!changed) return;
    // Une fois pour les deux bornes : le plan (et la barre, via
    // refreshTimingPlan → refreshTimelineBar) ne se recalcule pas deux fois.
    updateResetAnimButtonsHighlight();
    updateDeltaDaysAndTimes();
}

// Debounce et wrapper
function onSelectionChangedDebounced(){
    if (isBatchReset) return; // ignoré pendant un reset groupé
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(applySelectionChange, DEBOUNCE_DELAY);
}

function applySelectionChange(){
    if (isLifecyclePage()) {
        // Sélection propre à la page, persistée sous sa clé dédiée
        // (filtersSelection:evolution / :poses) — jamais dans
        // 'filtersSelection', réservé au mode principal. Pas d'écriture tant
        // que la restauration n'a pas eu lieu : elle écraserait la sélection
        // sauvegardée avant d'avoir été lue. Le moteur relit les selects
        // lui-même (readLifecycleFilterSelection) : collectSelectedValues
        // — vocabulaire du mode principal — n'aurait aucun usage ici.
        if (lifecycleRestoreDone) persistLifecycleSelectionValues();
        updateFilterInfos();
        lifecycleEngine()?.applySelection?.();
        return;
    }
    const selectedValues = collectSelectedValues();
    // Tant qu'une sélection sauvegardée attend ses options dynamiques
    // (types inconnus, arbre pays/régions), ne pas persister : l'écriture
    // écraserait la sélection avant qu'elle soit restaurée.
    if (!pendingTypes && !pendingGeo) persistSelectedValues(selectedValues);
    updateFilterInfos();
    pkg.changeSelect(selectedValues, pkg.options);
    // Compteurs « (n) » à facettes des options de filtres : ils dépendent
    // de la sélection par construction — recomptés à chaque changement, la
    // mémoïsation écartant seulement les appels sans rien de changé.
    refreshFilterOptionCounts(selectedValues);
}

function collectSelectedValues(){
    // filterVersion 2 : seules les valeurs COCHÉES sont persistées (plus de
    // clés *_excluded) ; vide = neutre, quel que soit le nombre d'options.
    let selectedValues = { filterVersion: 2 };
    // Les types inconnus n'existent qu'une fois les options dynamiques résolues
    // (données chargées) : tant que pendingTypes attend sa résolution, la
    // persistance est suspendue (applySelectionChange) — la sélection
    // sauvegardée n'est jamais écrasée par un collect partiel.
    selectedValues["type"] = selectType ? selectedFilterValues(selectType) : [];
    selectedValues["terrain"] = selectTerrain ? selectedFilterValues(selectTerrain) : [];
    selectedValues["difficulty"] = selectDifficulty ? selectedFilterValues(selectDifficulty) : [];
    selectedValues["container"] = selectContainer ? selectedFilterValues(selectContainer) : [];
    const selCountry = document.getElementById('selectCountry');
    const selState = document.getElementById('selectState');
    // Pays/régions : options dynamiques peuplées en async — la sélection
    // réellement cochée fait foi ; une clé sauvegardée encore en attente
    // (pendingGeo) n'est jamais injectée ici : bloquée côté persistance
    // (applySelectionChange), elle ne doit pas filtrer invisiblement.
    if (selCountry) selectedValues["countries"] = selectedFilterValues(selCountry);
    if (selState) selectedValues["states"] = selectedFilterValues(selState);
    // Département : présent seulement en mode Évolution (ignoré sinon).
    if (selectCounty) selectedValues["counties"] = selectedFilterValues(selectCounty);
    // Attributs / propriétaire / recherche : sélection vide = critère
    // neutre — le tableau vide est persisté tel quel.
    if (selectAttributes) selectedValues["attributes"] = inclusiveSelectValues(selectAttributes, 'attributes');
    if (selectOwners) selectedValues["owners"] = inclusiveSelectValues(selectOwners, 'owners');
    if (inputFilterSearch) selectedValues["search"] = (inputFilterSearch.value || '').trim();
    // Les champs affichent le format choisi par l'utilisateur (jj/mm ou mm/jj) :
    // tout ce qui part au serveur ou entre dans le filtrage local est ramené
    // en ISO « yyyy-mm-dd », comparable lexicographiquement (bdd.js/normIsoDate).
    const toIsoDate = (id) => {
        const el = document.querySelector(id);
        if (!el || !el.value) return null;
        const parsed = pkg.parseDateInput(el.value);
        return parsed ? pkg.formatDateIso(parsed) : null;
    };
    // Une borne restée au défaut est persistée null — « suivre les données » —
    // et non en date absolue : une date figée masquerait les trouvailles
    // postérieures à un réimport (et les préréglages, qui partagent cette
    // forme, gèleraient la plage du jour de leur enregistrement). Le champ
    // affiche toujours la date concrète ; seul le stockage est sémantique.
    const toIsoBound = (id, defaultDate) => datePickerAtDefault(id, defaultDate) ? null : toIsoDate(id);
    selectedValues["dates"] = {startDate: toIsoBound('#datePickerStart', defaultStartDate), endDate: toIsoBound('#datePickerEnd', defaultEndDate)};
    selectedValues["published_dates"] = {startDate: toIsoBound('#publishedDatePickerStart', defaultPublishedStartDate), endDate: toIsoBound('#publishedDatePickerEnd', defaultPublishedEndDate)};
    // Sources affichées : préférence globale (pas un filtre du panneau) —
    // toujours explicite pour que le filtrage ne dépende pas du réflexe
    // « champ absent = pas de restriction ».
    if (isMainPage()) {
        selectedValues["sources"] = getDiscoverySourceKinds();
    }
    return selectedValues;
}

// Valeurs d'un filtre à options dynamiques (Attributs, Propriétaire).
// Quand le select porte de vraies options (peuplées depuis les données par
// refreshAttributeOwnerFilters), sa sélection fait foi. Tant qu'il n'a que
// son placeholder — au rechargement, le collect debouncé peut précéder le
// peuplement ; idem après un vidage de base — la sélection persistée est
// reconduite telle quelle : collecter « [] » écrirait un vide par-dessus
// filtersSelection et perdrait la sélection que le peuplement doit restaurer.
function inclusiveSelectValues(selectEl, key) {
    const hasRealOptions = Array.from(selectEl.options)
        .some(o => !o.disabled && o.value !== '');
    if (hasRealOptions) {
        return Array.from(selectEl.selectedOptions).map(o => o.value).filter(v => v !== '');
    }
    try {
        const saved = JSON.parse(localStorage.getItem('filtersSelection') || 'null');
        return Array.isArray(saved?.[key]) ? saved[key] : [];
    } catch (_) { return []; }
}

// Rendu d'une option de filtre : le libellé suivi de « (n) », nombre de
// découvertes de l'univers affichable (filterOptionCounts, déclaré en tête
// de module pour être hors TDZ quand le render s'exécute pendant l'init).
// Sans comptage pour ce select+value, le rendu nu des autres selects. À 0,
// tout l'intitulé est estompé mais l'option reste cochable — jamais disabled,
// une option bloquée en état dé-sélectionnable serait un piège. Le plugin
// checkbox_options décore ce rendu (case insérée en tête du div retourné).
function renderFilterOption(selectId, data, escape) {
    const text = escape(data.text);
    const count = filterOptionCounts.get(`${selectId}::${data.value}`);
    if (count === undefined) return `<div class="option">${text}</div>`;
    const countHtml = `<span class="filter-option-count text-muted"> (${count})</span>`;
    const label = count === 0 ? `<span class="text-muted">${text}</span>` : text;
    return `<div class="option">${label}${countHtml}</div>`;
}

// Recalcule les compteurs « (n) » des options Type/Taille/D/T/Attributs/
// Propriétaire, en facettes (countFacetedValues, filter_model.mjs — même
// régime que la page Statistiques) : le compteur d'une valeur est le nombre
// de caches qui passent TOUS LES AUTRES critères actifs (géographie, dates
// et recherche comprises) et portent cette valeur — ce que la cocher
// ajouterait à l'affichage. L'univers reste les features du jeu complet
// admises par le réglage « Découvertes affichées » : « (0) » signifie donc
// « rien de plus à ce croisement » — valeur d'une source masquée OU écartée
// par les autres filtres. Les compteurs d'un menu ne bougent pas pendant
// qu'on coche dedans (sa dimension est retirée de son propre comptage) ;
// ce sont ceux des autres menus qui se restreignent.
//
// Mémoïsation sur l'univers (identité + longueur du tableau de features,
// sources affichées) ET la sélection : une frappe dans la recherche ou tout
// changement de filtre recompte — c'est le prix des facettes, borné par
// countFacetedValues (une passe de filtrage mutualisée entre les dimensions
// non cochées, une passe de plus par dimension cochée). Sans changement réel
// (déclencheurs programmatiques), l'appel reste gratuit. Pages Évolution/
// Mes poses : pas de comptage — baseGeojson y est null, les « (0) » qu'on y
// affichait avant n'avaient aucun sens.
let filterCountsUniverse = null;
function refreshFilterOptionCounts(sel) {
    if (!isMainPage()) return;
    const features = pkg.baseGeojson?.features;
    if (!Array.isArray(features)) {
        filterCountsUniverse = null;
        return;
    }
    const kinds = getDiscoverySourceKinds();
    const kindsKey = (kinds || []).join('|');
    const selKey = JSON.stringify(sel || {});
    if (filterCountsUniverse
        && filterCountsUniverse.features === features
        && filterCountsUniverse.length === features.length
        && filterCountsUniverse.kinds === kindsKey
        && filterCountsUniverse.sel === selKey) return;
    filterCountsUniverse = { features, length: features.length, kinds: kindsKey, sel: selKey };
    const eligible = features.filter(f => kinds.includes(f?.properties?.source_kind || 'geocache'));
    const faceted = countFacetedValues(eligible, sel || {});
    for (const [selectId, dim] of Object.entries(FILTER_OPTION_COUNT_DIMS)) {
        const selectEl = document.getElementById(selectId);
        if (!selectEl) continue;
        const tally = faceted[dim.facet] || new Map();
        for (const opt of selectEl.options) {
            if (opt.disabled || opt.value === '') continue;
            const key = dim.numeric ? Number(opt.value) : String(opt.value);
            filterOptionCounts.set(`${selectId}::${opt.value}`, tally.get(key) || 0);
        }
        const ts = getTomSelect(selectEl);
        if (ts) {
            try {
                // Les options rendues sont mémoïsées par Tom Select
                // (data.$div, getOption) : invalider le cache pour que le
                // compteur soit repeint, puis rafraîchir sans rouvrir le menu.
                ts.clearCache();
                ts.refreshOptions(false);
            } catch (_) { /* noop */ }
        }
    }
}

// Listes trop longues pour être rendues en entier (des milliers de
// propriétaires) : seules les `max` premières options s'affichent — les plus
// trouvées d'abord, ordre posé par refreshAttributeOwnerFilters — et la
// recherche porte sur toutes. Une note en bas du menu le dit. Fonction et non
// const : initFilterTomSelect tourne pendant l'évaluation de ui.js, avant
// cette ligne (zone morte, cf. AGENTS.md).
function filterOptionLimit(selectId) {
    if (selectId !== 'selectOwners') return null;
    return {
        max: 100,
        idleHint: (vars) => t('Les ${shown} propriétaires les plus trouvés sur ${total} : tapez un nom pour chercher parmi tous.', vars),
    };
}

function installFilterMoreHint(ts, limit) {
    if (!limit || !ts.dropdown) return;
    const hint = document.createElement('div');
    hint.className = 'filter-more-hint text-muted';
    hint.hidden = true;
    ts.dropdown.appendChild(hint);
    const lang = document.documentElement.lang || undefined;
    const update = () => {
        // currentResults : toutes les options qui répondent à la saisie,
        // avant la coupe à maxOptions.
        const total = ts.currentResults?.items?.length || 0;
        if (total <= limit.max) {
            hint.hidden = true;
            return;
        }
        const vars = { shown: limit.max.toLocaleString(lang), total: total.toLocaleString(lang) };
        hint.textContent = ts.inputValue()
            ? t('${shown} premiers résultats sur ${total} : précisez la recherche.', vars)
            : limit.idleHint(vars);
        hint.hidden = false;
    };
    const refreshOptions = ts.refreshOptions.bind(ts);
    ts.refreshOptions = (...args) => {
        const result = refreshOptions(...args);
        update();
        return result;
    };
}

// Affiche un résumé compact dans le champ fermé et place la recherche dans le
// menu déroulant. La liste reste ouverte pendant les choix multiples et chaque
// option dispose d'une case à cocher.
function initFilterTomSelect(selectEl){
    if (!selectEl) return null;
    const placeholderOption = selectEl.querySelector('option[disabled][value=""]');
    const searchPlaceholder = placeholderOption?.textContent?.trim()
        || selectEl.getAttribute('aria-label')
        || '';
    const ts = initTomSelect(selectEl, {
        plugins: ['checkbox_options', 'dropdown_input'],
        maxItems: null,
        hideSelected: false,
        hidePlaceholder: true,
        closeAfterSelect: false,
        // Le compteur « (n) » n'orne que les options du menu déroulant : ni
        // l'item sélectionné (render.item par défaut, texte nu — le tooltip
        // des noms du contrôle fermé reste propre) ni le résumé compact.
        render: {
            option: (data, escape) => renderFilterOption(selectEl.id, data, escape),
            item: (data, escape) => `<div class="item">${escape(data.text)}</div>`,
        },
        // Tom Select n'affiche que 50 options par défaut, sans suite au
        // défilement : Attributs (~70) et Département (~100) étaient tronqués.
        maxOptions: filterOptionLimit(selectEl.id)?.max ?? null,
    });
    if (!ts) return null;

    ts.wrapper.classList.add('filter-select-control');
    installFilterMoreHint(ts, filterOptionLimit(selectEl.id));
    const searchInput = ts.dropdown?.querySelector('input');
    if (searchInput) {
        searchInput.placeholder = searchPlaceholder;
        searchInput.setAttribute('aria-label', searchPlaceholder);
    }

    // Bouton d'effacement du filtre : natif, sur le wrapper (hors combobox
    // pour rester tabulable), visible seulement quand le filtre est actif.
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'btn btn-link btn-sm filter-clear';
    clear.setAttribute('aria-label', t('Retirer le filtre ${field}', { field: selectEl.getAttribute('aria-label') }));
    clear.title = clear.getAttribute('aria-label');
    clear.innerHTML = '<i class="ti ti-x" aria-hidden="true"></i>';
    clear.hidden = true;
    clear.addEventListener('click', event => {
        event.stopPropagation();
        clearFilterSelect(selectEl);
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        updateCompactFilterSummary(selectEl);
        ts.control.focus({ preventScroll: true });
        ts.close();
    });
    ts.wrapper.append(clear);

    // Résumé mis à jour à chaque changement, sans attendre le debounce de
    // filtrage (listener propre à l'instance : aucun doublon à la recréation).
    ts.on('change', () => updateCompactFilterSummary(selectEl));

    updateCompactFilterSummary(selectEl);
    return ts;
}

// Résumé du contrôle fermé : vide = neutre (placeholder estompé) ; sinon
// pastille du premier libellé coché + compteur « +n », liste complète en
// tooltip. Le bouton d'effacement ne s'affiche que filtre actif, et est
// désactivé quand le champ l'est (mode « Labs seuls »).
function updateCompactFilterSummary(selectEl){
    const ts = getTomSelect(selectEl);
    if (!ts) return;
    const field = selectEl.getAttribute('aria-label') || '';
    const placeholderText = selectEl.querySelector('option[disabled][value=""]')?.textContent?.trim() || field;
    const labels = Array.from(selectEl.selectedOptions || [])
        .filter(o => !o.disabled && o.value !== '')
        .map(o => o.textContent.trim());
    ts.control.dataset.summary = labels[0] || placeholderText;
    ts.control.dataset.more = labels.length > 1 ? '+' + (labels.length - 1) : '';
    ts.control.title = labels.join(', ');
    ts.control.setAttribute('aria-label', `${field}: ${labels.join(', ') || placeholderText}`);
    ts.wrapper.classList.toggle('filter-active', Boolean(labels.length));
    const clear = ts.wrapper.querySelector('.filter-clear');
    if (clear) {
        clear.hidden = !labels.length;
        clear.disabled = !!(ts.isDisabled || selectEl.disabled);
    }
}

// Récupère l'arbre pays/régions depuis l'API et (re)peuple les selects. Appelé
// à l'init et après chaque import : sur une base vide au démarrage l'arbre est
// vide, il faut le recharger une fois les données importées pour que les
// filtres Pays/Région existent.
export function refreshCountryStateFilters() {
    // Pages « cycle de vie » : l'arbre vient des données de la page
    // (setCountryStateTree), pas de la base des trouvailles.
    if (isLifecyclePage()) return;
    try {
        dbgFilters('[COUNTRY] Fetching /api/country_state ...');
        const apiUrl = `${window.location.origin}/api/country_state`;
        fetch(apiUrl)
            .then(async r => {
                dbgFilters('[COUNTRY] Response ok=', r.ok, 'status=', r.status);
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                const txt = await r.text();
                dbgFilters('[COUNTRY] Response length=', txt?.length);
                // Pas de repli sur un fichier statique : l'arbre pays/régions est
                // une donnée de l'utilisateur, rangée hors de static/ (paths.py).
                let data;
                try {
                    data = txt ? JSON.parse(txt) : {};
                } catch(err) {
                    console.warn('[COUNTRY] JSON parse failed for API.', err);
                    data = {};
                }
                countryToStates = data || {};
                registerGeoFilterTree();
                dbgFilters('[COUNTRY] Data received. Countries:', Object.keys(countryToStates).length);
                populateCountryStateSelects(countryToStates);
            })
            .catch((e)=>{
                console.warn('[COUNTRY] Fetch error:', e);
                // Arbre indisponible : résolu en échec — libérer une
                // éventuelle sélection en attente et relancer l'écriture
                // debouncée que son blocage a sauté.
                geoResolved = true;
                if (pendingGeo) { pendingGeo = null; onSelectionChangedDebounced(); }
            })
            .finally(()=>{ dbgFilters('[COUNTRY] Fetch chain completed'); });
    } catch(e) {
        console.warn('[COUNTRY] Outer try/catch error:', e);
    }
}

// Mode Évolution : arbre pays -> régions de la base ouverte.
export function setCountryStateTree(tree) {
    countryToStates = tree && typeof tree === 'object' ? tree : {};
    registerGeoFilterTree();
    populateCountryStateSelects(countryToStates);
    updateFilterInfos();
}

// Mode Évolution / Mes poses : options des filtres propres à la base ouverte.
// `opts` ({ countiesByRegion, types, sizes, difficulties, terrains }) vient
// de la charge utile ; null/undefined réinitialise (aucune base). Le
// département n'a pas d'options statiques : sa liste entière est reconstruite
// à partir des régions retenues, comme Région l'est à partir des pays
// (rebuildCountyOptions). Type/Taille/D/T sont réduits aux valeurs présentes ;
// les libellés inconnus (type non reconnu conservé tel quel, taille ou
// notation hors canonique) suivent les valeurs canoniques et sont marqués
// data-evolution-extra. Les valeurs cochées d'avant sont reconduites si
// encore offertes.
export function setEvolutionFilterOptions(opts) {
    regionToCounties = (opts?.countiesByRegion && typeof opts.countiesByRegion === 'object')
        ? opts.countiesByRegion : {};
    registerGeoFilterTree();
    // Nouveau jeu de données : les départements mémorisés qui n'existent
    // plus dans l'arbre sont élagués — ils n'ont plus rien à resservir.
    const countiesOffered = new Set(Object.values(regionToCounties).flat());
    selectedCountiesMemory.forEach(v => { if (!countiesOffered.has(v)) selectedCountiesMemory.delete(v); });
    rebuildCountyOptions();

    // Type / Taille / Difficulté / Terrain : comme en mode principal, ne
    // proposer que les valeurs réellement présentes dans la base ouverte.
    // Les valeurs canoniques gardent l'ordre et les libellés du partial
    // statique ; les libellés inconnus de la base suivent dans l'ordre du
    // payload. Les choix courants sont reconduits s'ils existent encore
    // (changement de base sans perdre un critère resté pertinent).
    const syncPresentValues = (selectEl, labels, numeric = false) => {
        if (!selectEl) return;
        const keep = selectedFilterValues(selectEl);
        const ordered = orderedDataDrivenFilterEntries(selectEl,
            Array.isArray(labels) ? labels : [], numeric);
        rebuildDataDrivenFilterSelect(selectEl, ordered.entries, keep, ordered.extraValues);
    };
    syncPresentValues(selectType, opts?.types);
    syncPresentValues(selectContainer, opts?.sizes);
    syncPresentValues(selectDifficulty, opts?.difficulties, true);
    syncPresentValues(selectTerrain, opts?.terrains, true);

    updateFilterInfos();
}

// Reconstruit les options du filtre Département d'après les régions
// retenues, comme le changement de pays reconstruit les régions : union des
// départements des régions cochées — aucune région cochée = tous les
// départements des régions connues (liste vide = critère neutre). La
// mémoire de session reconduit les départements cochés qui survivent.
// Ne déclenche pas le filtrage : c'est l'appelant qui s'en charge.
function rebuildCountyOptions() {
    if (!selectCounty) return;
    const selState = document.getElementById('selectState');
    if (!selState) return;
    const picked = selectedFilterValues(selState);
    // Aucune région cochée : si des pays sont retenus, l'offre suit les
    // régions RÉELLEMENT proposées par #selectState (pas tout l'arbre) ;
    // pays neutre = tous les départements des régions connues.
    const regions = picked.length ? picked
        : selectedFilterValues(document.getElementById('selectCountry')).length
            ? Array.from(selState.options).filter(o => !o.disabled && o.value).map(o => o.value)
            : Object.keys(regionToCounties);
    const offered = [...new Set(regions.flatMap(r => regionToCounties[r] || []))]
        .sort((a, b) => a.localeCompare(b));
    rebuildInclusiveSelect(selectCounty, offered.map(c => [c, geoOptionLabel(c)]),
        t('Filtrer par département'), selectedCountiesMemory);
}

// Synchronise la mémoire de session des valeurs cochées depuis les options
// réelles du select, avant sa reconstruction : cochée → mémorisée,
// décochée → oubliée ; les valeurs sans option présente (région disparue
// avec son pays) ne sont pas relues — la mémoire les conserve.
function syncSelectedMemory(selectEl, memory) {
    if (!selectEl) return;
    for (const o of selectEl.options) {
        if (o.disabled || o.value === '') continue;
        if (o.selected) memory.add(o.value); else memory.delete(o.value);
    }
}

// Reconstruit les options de #selectState d'après les pays cochés — aucun
// pays coché = toutes les régions de l'arbre (critère neutre, tout reste
// proposé). keep = mémoire de session des régions cochées.
function rebuildStateOptions() {
    const selCountry = document.getElementById('selectCountry');
    const selState = document.getElementById('selectState');
    if (!selCountry || !selState) return;
    const selected = selectedFilterValues(selCountry);
    const scope = selected.length ? selected : Object.keys(countryToStates);
    const offered = [...new Set(scope.flatMap(c => countryToStates[c] || []))]
        .sort((a, b) => a.localeCompare(b));
    rebuildInclusiveSelect(selState, offered.map(s => [s, geoOptionLabel(s)]),
        t('Filtrer par région/état'), selectedStatesMemory);
}

// UNKNOWN_GEO (filter_model.mjs, alignée sur geojson_cache.py côté serveur) :
// valeur des options « Non renseigné ». Les features sans pays/région — Labs
// compris — n'y correspondent que sous sélection géographique réelle.
const geoOptionLabel = (v) => v === UNKNOWN_GEO
    ? (pkg.t ? pkg.t('Non renseigné') : 'Non renseigné')
    : v;

// (Re)peuple Pays / Région depuis l'arbre `tree` : options décochées par
// défaut (vide = neutre). La sélection à reconduire est `restore` —
// sélection sauvegardée (pendingGeo au rechargement, préréglage à
// l'application) — ou, sans elle, le snapshot des valeurs cochées visibles
// (repeuplement après import, changement de base Évolution : un changement
// fait entre le dernier enregistrement debouncé et le repeuplement ne doit
// pas être perdu). Les valeurs disparues du nouvel arbre sont élaguées.
// Les listeners 'change' ne sont posés qu'une fois ; le handler lit
// countryToStates (variable module, mise à jour à chaque fetch) plutôt que
// `tree`, pour rester valide quand l'arbre est rechargé.
function populateCountryStateSelects(tree, restore = pendingGeo){
    const selCountry = document.getElementById('selectCountry');
    const selState = document.getElementById('selectState');
    geoResolved = true;
    if (!selCountry || !selState) { pendingGeo = null; return; }
    const countries = Object.keys(tree).sort((a,b)=>a.localeCompare(b));
    dbgFilters('[COUNTRY] Populating countries:', countries.length);
    const previous = {
        filterVersion: 2,
        countries: selectedFilterValues(selCountry),
        states: selectedFilterValues(selState),
    };
    const saved = restore || previous;
    const keepCountries = new Set(restoredFilterValues(saved, 'countries', countries));
    rebuildInclusiveSelect(selCountry, countries.map(c => [c, geoOptionLabel(c)]),
        t('Filtrer par pays'), keepCountries);

    // Régions proposées : celles des pays RÉELLEMENT retenus après
    // assainissement — aucun pays coché = toutes les régions de l'arbre (le
    // critère reste neutre). La mémoire de session est rechargée depuis la
    // sélection restaurée pour qu'une région cachée puis cochée survive.
    const scope = keepCountries.size ? keepCountries : new Set(countries);
    const statesOffered = [...new Set([...scope].flatMap(c => countryToStates[c] || []))]
        .sort((a, b) => a.localeCompare(b));
    const keepStates = new Set(restoredFilterValues(saved, 'states', statesOffered));
    rebuildInclusiveSelect(selState, statesOffered.map(s => [s, geoOptionLabel(s)]),
        t('Filtrer par région/état'), keepStates);
    selectedStatesMemory.clear();
    keepStates.forEach(v => selectedStatesMemory.add(v));
    // Départements (mode Évolution) : la mémoire ne retient que les choix
    // visibles cochés du DOM — ceux d'une région disparue avec le nouvel
    // arbre sont élagués à la reconstruction.
    if (selectCounty) {
        selectedCountiesMemory.clear();
        selectedFilterValues(selectCounty).forEach(v => selectedCountiesMemory.add(v));
        rebuildCountyOptions();
    }

    // La sélection sauvegardée est résolue (ou caduque si l'arbre est vide :
    // release — ne pas bloquer la persistance indéfiniment).
    pendingGeo = null;

    // Les listeners ne doivent être posés qu'une fois.
    if (!selCountry.dataset.csBound) {
        selCountry.dataset.csBound = '1';

        selCountry.addEventListener('change', () => {
            dbgFilters('[COUNTRY] Country change');
            // Synchroniser la mémoire des régions cochées depuis les options
            // réelles AVANT de détruire le select : les entrées sans option
            // présente (région disparue avec son pays) ne sont pas relues —
            // c'est précisément elles que la mémoire conserve.
            syncSelectedMemory(selState, selectedStatesMemory);
            rebuildStateOptions();
            // Les régions viennent d'être recréées : les départements proposés
            // suivent (mode Évolution ; selectCounty est null ailleurs → no-op).
            if (selectCounty) {
                syncSelectedMemory(selectCounty, selectedCountiesMemory);
                rebuildCountyOptions();
            }
            updateFilterInfos();
            onSelectionChangedDebounced();
        });

        // Déclencher le filtrage quand l'utilisateur change la sélection des états directement
        selState.addEventListener('change', () => {
            dbgFilters('[COUNTRY] State selection changed');
            // Les départements proposés suivent les régions retenues.
            if (selectCounty) {
                syncSelectedMemory(selectCounty, selectedCountiesMemory);
                rebuildCountyOptions();
            }
            updateFilterInfos();
            onSelectionChangedDebounced();
        });
    }

    updateFilterInfos();
    // Une sélection restaurée (même assainie à neutre) doit refiltrer et
    // réécrire la persistance ; de même quand un pays/région actif a été
    // élagué du nouvel arbre au reimport. Peuplement initial neutre ou
    // pages « cycle de vie » : aucun cycle pour rien.
    const removed = previous.countries.some(v => !keepCountries.has(v))
        || previous.states.some(v => !keepStates.has(v));
    if (isMainPage() && (restore || removed)) onSelectionChangedDebounced();
}

// Inventaire Type/Taille/Difficulté/Terrain du jeu principal : les listes
// sont reconstruites sur les valeurs réellement présentes dans les données
// chargées — fini les nombreuses options « (0) » sans rapport avec la base.
// L'ordre canonique du partial statique est conservé pour les valeurs
// reconnues ; les libellés inconnus (Project APE, Geocaching HQ, taille non
// canonique…) suivent dans leur ordre de première rencontre et restent
// marqués data-evolution-extra. Page principale seulement : Évolution/Poses
// passent par setEvolutionFilterOptions.
function syncCacheAttributeFilterOptions(features) {
    if (!isMainPage()) return;
    const values = {
        selectType: [],
        selectContainer: [],
        selectDifficulty: [],
        selectTerrain: [],
    };
    for (const f of features) {
        const p = f?.properties || {};
        values.selectType.push(p.cache_type);
        values.selectContainer.push(p.container);
        values.selectDifficulty.push(p.difficulty);
        values.selectTerrain.push(p.terrain);
    }

    let selectionChanged = false;
    const specs = [
        [selectType, false],
        [selectContainer, false],
        [selectDifficulty, true],
        [selectTerrain, true],
    ];
    for (const [selectEl, numeric] of specs) {
        if (!selectEl) continue;
        const ordered = orderedDataDrivenFilterEntries(selectEl, values[selectEl.id], numeric);
        const before = selectedFilterValues(selectEl);
        let keep;
        if (selectEl === selectType && pendingTypes) {
            // La sélection sauvegardée attendait les options dynamiques :
            // elle fait foi, assainie à l'inventaire réel. L'univers « tout
            // coché » de l'ancien format reste la liste canonique complète,
            // pas le sous-ensemble présent dans la base courante.
            keep = restoredFilterValues(pendingTypes, 'type', ordered.offeredValues, ordered.canonicalValues);
            pendingTypes = null;
            selectionChanged = true;
        } else {
            // Restauration déjà faite sur les options statiques, ou choix
            // courant lors d'un réimport : reconduire ce qui existe encore.
            keep = before;
        }
        rebuildDataDrivenFilterSelect(selectEl, ordered.entries, keep, ordered.extraValues);
        const after = selectedFilterValues(selectEl);
        if (before.length !== after.length || before.some(v => !after.includes(v))) selectionChanged = true;
    }
    // Les options dynamiques sont résolues, même vides : une restauration
    // ultérieure n'a plus à garder pendingTypes.
    cacheFilterOptionsResolved = true;
    if (selectionChanged) onSelectionChangedDebounced();
}

// Applique la sélection de types sauvegardée en attente (pendingTypes) au
// select : valeurs cochées v2, ou conversions du format historique
// (type_excluded / tout coché), assainies aux options offertes.
function applyRestoredType() {
    if (!selectType || !pendingTypes) return;
    const offered = Array.from(selectType.options)
        .filter(o => !o.disabled && o.value !== '').map(o => o.value);
    const canonical = (canonicalFilterOptions.get('selectType') || []).map(o => o.value);
    setSelectValues(selectType, restoredFilterValues(pendingTypes, 'type', offered, canonical));
}

// Attributs et propriétaires : options reconstruites à chaque chargement du
// jeu principal — comme Pays/Région via /api/country_state, mais calculées
// ici sur baseGeojson (bdd.js) puisque le jeu complet est déjà en mémoire.
// Appelée par bdd.js à chaque pose/vidage de baseGeojson. Ce sont des
// filtres INCLUSIFS : aucune option cochée par défaut (vide = neutre) ;
// les valeurs persistées dans filtersSelection qui existent encore dans
// les données sont recochées, les autres disparaissent avec elles. Les
// Labs n'ont ni attributs ni propriétaire filtrable : exclus des options.
export function refreshAttributeOwnerFilters() {
    const selAttrs = document.getElementById('selectAttributes');
    const selOwners = document.getElementById('selectOwners');
    if (!selAttrs && !selOwners) return; // pages sans ce panneau (Évolution, poses)
    const features = Array.isArray(pkg.baseGeojson?.features) ? pkg.baseGeojson.features : [];
    // Type/Taille/Difficulté/Terrain : reconstruits sur l'inventaire réel
    // du jeu chargé (plus les libellés inconnus éventuels). Passage
    // transitoire à baseGeojson null (clearLocalData d'un rechargement) :
    // ne pas toucher aux selects — la reconstruction réelle suivra.
    const cacheAttrOptionsSynced = Array.isArray(pkg.baseGeojson?.features);
    if (cacheAttrOptionsSynced) syncCacheAttributeFilterOptions(features);

    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('filtersSelection') || 'null'); } catch (_) {}
    const savedAttrs = new Set(Array.isArray(saved?.attributes) ? saved.attributes : []);
    const savedOwners = new Set(Array.isArray(saved?.owners) ? saved.owners : []);

    const attrLabels = new Map(); // clé attributeKey -> libellé (premier nom rencontré)
    const owners = new Map(); // propriétaire -> nombre de caches trouvées
    for (const f of features) {
        const p = f?.properties || {};
        if ((p.source_kind || 'geocache') === 'lab') continue;
        for (const a of featureAttributes(p)) {
            const key = attributeKey(a);
            if (key && !attrLabels.has(key)) attrLabels.set(key, String(a?.name || key));
        }
        const ow = featureOwner(p);
        if (ow) owners.set(ow, (owners.get(ow) || 0) + 1);
    }
    rebuildInclusiveSelect(selAttrs, [...attrLabels.entries()], t('Filtrer par attribut'), savedAttrs);
    // Propriétaires : les plus trouvés d'abord — seuls les premiers sont
    // affichés sans recherche (filterOptionLimit).
    rebuildInclusiveSelect(selOwners, [...owners.keys()].map(v => [v, v]), t('Filtrer par propriétaire'), savedOwners,
        (a, b) => (owners.get(b[0]) - owners.get(a[0])) || compareFilterLabels(a, b));
    // Assainit la sélection persistée : une valeur sauvegardée absente du
    // nouveau jeu n'est pas recochée ; sans réécriture, elle resterait dans
    // filtersSelection et inclusiveSelectValues la reconduirait tant que le
    // select n'a pas d'option réelle — filtre « invisible » excluant tout
    // sans option à décocher.
    if (saved && typeof saved === 'object') {
        const restoredOf = (sel) => sel
            ? Array.from(sel.selectedOptions).map(o => o.value).filter(v => v !== '')
            : [];
        saved.attributes = restoredOf(selAttrs);
        saved.owners = restoredOf(selOwners);
        // Même assainissement pour Type/Taille/D/T, reconstruits juste
        // au-dessus : ne pas réécrire par-dessus leurs valeurs disparues en
        // attendant le collect debouncé.
        if (cacheAttrOptionsSynced) {
            for (const [sel, key] of [[selectType, 'type'], [selectContainer, 'container'],
                    [selectDifficulty, 'difficulty'], [selectTerrain, 'terrain']]) {
                if (sel) saved[key] = restoredOf(sel);
            }
        }
        try { localStorage.setItem('filtersSelection', JSON.stringify(saved)); } catch (_) {}
    }
    // Le mode « Labs seuls » désactive ces selects via Tom Select : le
    // destroy/recreate du peuplement aurait perdu l'état — le reposer.
    applyDiscoverySourceMode(getDiscoverySourcesMode());
    // Compteurs « (n) » des options fraîches + résumés des contrôles fermés.
    // La sélection est lue au DOM : les selects dynamiques viennent d'être
    // restaurés juste au-dessus — compter sur la sélection neutre ici
    // afficherait des facettes sans rapport jusqu'au prochain changement.
    refreshFilterOptionCounts(collectSelectedValues());
    updateFilterInfos();
}

// Reconstruit les options d'un select de filtre inclusif (Attributs,
// Propriétaire, listes pilotées par les données) : placeholder + options
// triées par libellé — sauf compare null, qui conserve l'ordre fourni —,
// cochées quand leur valeur est dans `keep` (sélection persistée). Le Tom
// Select est détruit avant la réécriture du <select> natif — même motif que
// populateCountryStateSelects — puis recréé s'il reste des options.
function compareFilterLabels(a, b) {
    return a[1].localeCompare(b[1], undefined, { sensitivity: 'base' });
}

function rebuildInclusiveSelect(selectEl, entries, placeholderText, keep, compare = compareFilterLabels) {
    if (!selectEl) return;
    try { const ts = getTomSelect(selectEl); if (ts) ts.destroy(); } catch (_) {}
    selectEl.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.disabled = true;
    placeholder.textContent = placeholderText;
    selectEl.appendChild(placeholder);
    const sorted = compare ? entries.slice().sort(compare) : entries.slice();
    const optgroups = new Map();
    for (const [value, label, group] of sorted) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        opt.selected = keep.has(value);
        let parent = selectEl;
        if (group) {
            if (!optgroups.has(group)) {
                const optgroup = document.createElement('optgroup');
                optgroup.label = group;
                optgroups.set(group, optgroup);
                selectEl.appendChild(optgroup);
            }
            parent = optgroups.get(group);
        }
        parent.appendChild(opt);
    }
    if (selectEl.options.length > 1) {
        try { initFilterTomSelect(selectEl); } catch (_) {}
    }
}

function persistSelectedValues(values){
    try {
        localStorage.setItem('filtersSelection', JSON.stringify(values));
    } catch(e) { console.warn('Persist filters error', e); }
}

// --- Persistance des sélections des pages Évolution / Mes poses ------------
// Clé propre à chaque page — jamais 'filtersSelection', réservé au mode
// principal. Forme reprise de readFilterSelection des moteurs (types, sizes,
// countries, regions, counties…) avec les critères propres à Mes poses
// préfixés « pose » pour ne pas entrer en collision avec « states », qui
// désigne les régions dans le mode principal.
function lifecycleSelectionStorageKey() {
    if (isEvolutionPage()) return 'filtersSelection:evolution';
    if (isPosesPage()) return 'filtersSelection:poses';
    return null;
}

// Sélection courante lue sur les selects de la page — valeurs cochées,
// élaguage laissé à la restauration. Les absents de la page (département
// hors Évolution, critères de poses hors Mes poses) ne produisent pas de clé.
function collectLifecycleSelectionValues() {
    const out = { filterVersion: 2 };
    // Couples select/clé partagés avec la lecture des moteurs
    // (lifecycle_filter_selection.mjs) — un absent de la page ne produit
    // pas de clé.
    for (const [id, key] of LIFECYCLE_FILTER_SELECTS) {
        const sel = document.getElementById(id);
        if (sel) out[key] = selectedFilterValues(sel);
    }
    // selectUndatedArchived n'est pas là : déjà persisté côté serveur
    // (préférence evolution_undated_archives).
    const search = document.getElementById('inputFilterSearch');
    if (search) out.search = (search.value || '').trim();
    return out;
}

function persistLifecycleSelectionValues() {
    const key = lifecycleSelectionStorageKey();
    if (!key) return;
    try {
        localStorage.setItem(key, JSON.stringify(collectLifecycleSelectionValues()));
    } catch (e) { console.warn('Persist lifecycle filters error', e); }
}

// Restauration de la sélection persistée de la page, appelée par le module
// de données (evolution_data.js / poses_data.js) juste après le peuplement
// des options — tous les selects sont alors complets. N'agit qu'une fois
// par chargement de page : un changement de base Évolution reconduit la
// sélection courante par les mécanismes de peuplement (snapshot DOM,
// mémoires), sans reprendre la sauvegarde. Sans sélection enregistrée, lève
// quand même le verrou de persistance : les choix de l'utilisateur doivent
// s'écrire dès son premier geste.
export function restoreLifecycleFilterSelection() {
    if (lifecycleRestoreDone) return;
    lifecycleRestoreDone = true;
    const key = lifecycleSelectionStorageKey();
    if (!key) return;
    let values = null;
    try { values = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { /* illisible : neutre */ }
    if (!values || typeof values !== 'object') { updateFilterInfos(); return; }
    applyLifecycleSelectionValues(values);
}

// Application effective d'une sélection lifecycle (restauration au
// chargement comme préréglage appliqué en cours de session) : les valeurs
// disparues du jeu courant sont élaguées, la géographie est restaurée pays
// → régions → départements, puis les pastilles sont repeintes. Ne persiste
// ni ne re-filtre : au chargement, l'affichage initial suit ; en cours de
// session, l'appelant déclenche onSelectionChangedDebounced.
function applyLifecycleSelectionValues(values) {
    const offeredOf = (sel) => sel
        ? Array.from(sel.options).filter(o => !o.disabled && o.value !== '').map(o => o.value)
        : [];
    // Listes fixes et dynamiques hors géographie : les valeurs disparues du
    // jeu courant sont élaguées (changement de contenu de la base entre
    // deux visites), comme restoredFilterValues le fait en mode principal.
    for (const [sel, k] of [
        [selectType, 'types'], [selectContainer, 'sizes'],
        [selectDifficulty, 'difficulties'], [selectTerrain, 'terrains'],
        [selectPosesStatus, 'poseStates'], [selectPosesFinds, 'poseFinds'],
    ]) {
        if (!sel || !Array.isArray(values[k])) continue;
        setSelectValues(sel, restoredFilterValues(values, k, offeredOf(sel)));
        refreshTomSelect(sel);
    }
    const search = document.getElementById('inputFilterSearch');
    if (search && typeof values.search === 'string') search.value = values.search;

    // Géographie en dernier : populateCountryStateSelects reconstruit la
    // liste des régions cadrée sur les pays restaurés, puis celle des
    // départements cadrée sur les régions — les départements restaurés
    // ensuite ne peuvent viser que des options cadrées, ce qui est juste
    // (une région élaguée emporte ses départements). La forme attendue est
    // celle du mode principal : « states » pour les régions.
    const selCounty = document.getElementById('selectCounty');
    if (geoResolved) {
        populateCountryStateSelects(countryToStates, {
            filterVersion: 2,
            countries: Array.isArray(values.countries) ? values.countries : [],
            states: Array.isArray(values.regions) ? values.regions : [],
        });
    }
    if (selCounty && Array.isArray(values.counties)) {
        const kept = restoredFilterValues({ counties: values.counties }, 'counties', offeredOf(selCounty));
        setSelectValues(selCounty, kept);
        refreshTomSelect(selCounty);
        selectedCountiesMemory.clear();
        kept.forEach(v => selectedCountiesMemory.add(v));
    }
    updateFilterInfos();
}

// --- Préréglages nommés de filtres ---------------------------------------
// localStorage « filterPresets » : { nom: sélection } — même forme que
// « filtersSelection » (collectSelectedValues) SANS la clé « sources » :
// les sources affichées sont une préférence d'affichage globale (commentaire
// en tête de menu_filtre.html), pas un filtre de sélection — un préréglage
// ne doit pas les basculer. Le menu du groupe n'est pas un filtre non
// plus : hors collectSelectedValues, filtersAreDefault et resetAllFilters.

function loadFilterPresets() {
    // Validation légère : un contenu qui n'est pas un objet JSON (parse en
    // échec, tableau, scalaire) est ignoré — comme s'il n'y avait aucun
    // préréglage.
    // Objets à prototype null : un préréglage nommé « __proto__ » (ou tout
    // nom de membre d'Object.prototype) doit être une entrée ordinaire —
    // sur un objet littéral, l'affectation écrirait le prototype et le
    // préréglage disparaîtrait à la sérialisation, sauvegarde silencieuse.
    try {
        const parsed = JSON.parse(localStorage.getItem(filterPresetsStorageKey()) || 'null');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return Object.assign(Object.create(null), parsed);
        }
    } catch (_) { /* illisible : aucun préréglage */ }
    return Object.create(null);
}

function writeFilterPresets(presets) {
    try {
        localStorage.setItem(filterPresetsStorageKey(), JSON.stringify(presets));
    } catch (e) { console.warn('Persist filter presets error', e); }
}

// Reconstruit les lignes du menu (ordre alpha insensible à la casse) entre
// l'en-tête et le séparateur : le nom applique au clic, les icônes de fin de
// ligne renomment et suppriment — même motif que le menu « Configurations »
// des panneaux de statistiques. L'entrée « Enregistrer la sélection
// courante… » est statique dans le gabarit. Appelée à l'init, à chaque
// ouverture du menu et après chaque enregistrement/renommage/suppression.
function refreshFilterPresetMenu() {
    if (!filterPresetMenu) return;
    filterPresetMenu.querySelectorAll('[data-preset-entry]').forEach((el) => el.remove());
    const names = Object.keys(loadFilterPresets())
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    const empty = document.getElementById('filterPresetEmpty');
    if (empty) empty.hidden = names.length > 0;
    const sep = document.getElementById('filterPresetSep');
    for (const name of names) {
        const item = document.createElement('li');
        item.className = 'd-flex align-items-center';
        item.dataset.presetEntry = '';

        const apply = document.createElement('button');
        apply.type = 'button';
        apply.className = 'dropdown-item text-truncate flex-grow-1';
        apply.dataset.presetApply = name;
        apply.textContent = name;
        apply.title = t('Appliquer le préréglage « ${name} »', { name });

        const rename = document.createElement('button');
        rename.type = 'button';
        rename.className = 'filter-preset-icon-btn';
        rename.dataset.presetRename = name;
        rename.title = t('Renommer le préréglage « ${name} »', { name });
        rename.setAttribute('aria-label', rename.title);
        rename.innerHTML = '<i class="ti ti-pencil" aria-hidden="true"></i>';

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'filter-preset-icon-btn filter-preset-delete';
        del.dataset.presetDelete = name;
        del.title = t('Supprimer le préréglage « ${name} »', { name });
        del.setAttribute('aria-label', del.title);
        del.innerHTML = '<i class="ti ti-trash" aria-hidden="true"></i>';

        item.append(apply, rename, del);
        sep?.before(item);
    }
}

function onFilterPresetMenuClick(event) {
    const applyBtn = event.target.closest('[data-preset-apply]');
    if (applyBtn) {
        applyFilterPreset(applyBtn.dataset.presetApply);
        return;
    }
    const renameBtn = event.target.closest('[data-preset-rename]');
    if (renameBtn) {
        renameFilterPreset(renameBtn.dataset.presetRename);
        return;
    }
    const deleteBtn = event.target.closest('[data-preset-delete]');
    if (deleteBtn) {
        deleteFilterPreset(deleteBtn.dataset.presetDelete);
        return;
    }
    if (event.target.closest('[data-preset-save]')) saveFilterPreset();
}

// « Enregistrer la sélection courante… » : le nom est demandé par
// window.prompt (pas de modale pour si peu) — vide ou espaces = annulation
// silencieuse, doublon refusé, ~20 préréglages max. La sélection enregistrée
// est la sélection COURANTE, privée de « sources ».
function saveFilterPreset() {
    const presets = loadFilterPresets();
    if (Object.keys(presets).length >= FILTER_PRESETS_MAX) {
        pkg.showError(t('Nombre maximal de préréglages atteint (${max}).', { max: FILTER_PRESETS_MAX }), t('Préréglages'));
        return;
    }
    const name = (window.prompt(t('Nom du préréglage :')) || '').trim().slice(0, FILTER_PRESET_NAME_MAX);
    if (!name) return;
    if (Object.prototype.hasOwnProperty.call(presets, name)) {
        pkg.showError(t('Un préréglage « ${name} » existe déjà.', { name }), t('Préréglages'));
        return;
    }
    // Sélection de la page courante — vocabulaire lifecycle
    // (collectLifecycleSelectionValues) sur Évolution / Mes poses,
    // vocabulaire principal sinon. « sources » n'existe que dans ce
    // dernier ; delete sans effet sur les pages lifecycle.
    const selection = isLifecyclePage() ? collectLifecycleSelectionValues() : collectSelectedValues();
    delete selection.sources;
    presets[name] = selection;
    writeFilterPresets(presets);
    refreshFilterPresetMenu();
    pkg.showToast?.(t('Préréglage « ${name} » enregistré', { name }));
}

// Renommage : même prompt pré-rempli — vide ou nom inchangé = annulation
// silencieuse, doublon refusé. La sélection enregistrée est reprise telle
// quelle sous le nouveau nom.
function renameFilterPreset(name) {
    const presets = loadFilterPresets();
    if (!Object.prototype.hasOwnProperty.call(presets, name)) return;
    const next = (window.prompt(t('Nouveau nom du préréglage :'), name) || '').trim().slice(0, FILTER_PRESET_NAME_MAX);
    if (!next || next === name) return;
    if (Object.prototype.hasOwnProperty.call(presets, next)) {
        pkg.showError(t('Un préréglage « ${name} » existe déjà.', { name: next }), t('Préréglages'));
        return;
    }
    presets[next] = presets[name];
    delete presets[name];
    writeFilterPresets(presets);
    refreshFilterPresetMenu();
    pkg.showToast?.(t('Préréglage renommé en « ${name} »', { name: next }));
}

// Application au clic sur le nom : écrit la sélection du préréglage dans
// « filtersSelection » puis rejoue le même chemin que la restauration au
// démarrage — restoreSelectedValues pour les selects fixes, la recherche et
// les datepickers ; refreshAttributeOwnerFilters relit « filtersSelection »
// pour recocher Attributs/Propriétaire (leurs options sont déjà peuplées
// ici). « sources » est réécrite avec la préférence courante pour garder à
// « filtersSelection » sa forme habituelle.
function applyFilterPreset(name) {
    if (!name) return;
    const preset = loadFilterPresets()[name];
    if (!preset || typeof preset !== 'object') return;
    if (isLifecyclePage()) {
        // Même chemin que la restauration au chargement, puis déclenchement
        // du cycle de filtrage — applySelectionChange persiste la sélection
        // (clé dédiée de la page), repeint les pastilles et re-filtre.
        applyLifecycleSelectionValues(preset);
        onSelectionChangedDebounced();
        pkg.showToast?.(t('Préréglage « ${name} » appliqué', { name }));
        return;
    }
    persistSelectedValues({ ...preset, sources: getDiscoverySourceKinds() });
    restoreSelectedValues();
    refreshAttributeOwnerFilters();
    updateResetButtonsHighlight();
    updatePublishedResetButtonsHighlight();
    updateAnimFilterInfo();
    updateFilterInfos();
    onSelectionChangedDebounced();
    pkg.showToast?.(t('Préréglage « ${name} » appliqué', { name }));
}

// Suppression : confirmation modale, retrait, menu reconstruit.
function deleteFilterPreset(name) {
    if (!name) return;
    pkg.showConfirmation(
        t('Supprimer le préréglage « ${name} » ?', { name }),
        t('Supprimer le préréglage'),
        () => {
            const presets = loadFilterPresets();
            delete presets[name];
            writeFilterPresets(presets);
            refreshFilterPresetMenu();
        },
        null,
        { danger: true, confirmText: t('Supprimer') }
    );
}

// Repeint les Tom Select des quatre listes fixes après une restauration —
// factorise les occurrences de restoreSelectedValues (démarrage, préréglage,
// erreur de lecture, pages lifecycle).
function refreshFixedFilterSelects() {
    for (const sel of [selectType, selectDifficulty, selectTerrain, selectContainer]) {
        if (sel) refreshTomSelect(sel);
    }
}

function restoreSelectedValues(){
    // La sélection des pages « cycle de vie » n'est pas persistée : ne pas la
    // polluer avec 'filtersSelection' du mode principal (même clé localStorage).
    if (isLifecyclePage()) {
        refreshFixedFilterSelects();
        if (selectPosesStatus) refreshTomSelect(selectPosesStatus);
        if (selectPosesFinds) refreshTomSelect(selectPosesFinds);
        updateFilterInfos();
        return;
    }
    try {
        const raw = localStorage.getItem('filtersSelection');
        if (!raw) {
            // Pas de sauvegarde, utiliser les valeurs par défaut du HTML (attributs selected)
            dbgFilters('[FILTER] No saved filters, using HTML defaults');
            // Juste rafraîchir Tom Select pour afficher les valeurs selected du HTML
            refreshFixedFilterSelects();
            updateFilterInfos();
            return;
        }

        const values = JSON.parse(raw);
        dbgFilters('[FILTER] Restoring saved filters:', values);
        // Listes multi-sélection : la sélection persistée est résolue par
        // restoredFilterValues (cochées v2 ; conversions de l'historique
        // *_excluded / « tout coché ») contre les options offertes.
        const offeredOf = (selectEl) => selectEl
            ? Array.from(selectEl.options).filter(o => !o.disabled && o.value !== '').map(o => o.value)
            : [];
        // Type : les options statiques sont présentes dès l'init — résolu
        // tout de suite ; si les types inconnus ne sont pas encore peuplés
        // (données non chargées), la sélection reste en attente et
        // le peuplement piloté par les données la résoudra contre les options complètes.
        // Une sélection SANS clé de type (préréglage partiel) remet le
        // critère à neutre plutôt que garder la sélection DOM d'avant.
        const hasTypeKeys = ['type', 'type_excluded']
            .some(k => Array.isArray(values[k]) && values[k].length);
        pendingTypes = hasTypeKeys ? values : null;
        if (hasTypeKeys) applyRestoredType();
        else if (selectType) setSelectValues(selectType, []);
        if (cacheFilterOptionsResolved) pendingTypes = null;
        for (const [sel, key] of [[selectDifficulty, 'difficulty'], [selectTerrain, 'terrain'], [selectContainer, 'container']]) {
            if (!sel) continue;
            const canonical = (canonicalFilterOptions.get(sel.id) || []).map(o => o.value);
            setSelectValues(sel, restoredFilterValues(values, key, offeredOf(sel), canonical));
        }
        // Pays/régions : options dynamiques — au démarrage elles ne sont
        // pas encore peuplées (l'arbre arrive en async) ; la sélection
        // reste en attente (pendingGeo) et populateCountryStateSelects
        // l'appliquera au peuplement. Arbre déjà résolu (préréglage, ou
        // peuplement vide sur base vide) : la sélection est passée telle
        // quelle à populate — un préréglage sans clés géographiques remet
        // la zone à neutre. La mémoire des régions est d'abord vidée :
        // le snapshot d'avant-préréglage ne doit pas primer.
        const selCountry = document.getElementById('selectCountry');
        const selState = document.getElementById('selectState');
        const hasGeoKeys = ['countries', 'countries_excluded', 'states', 'states_excluded']
            .some(k => Array.isArray(values[k]) && values[k].length);
        selectedStatesMemory.clear();
        selectedCountiesMemory.clear();
        if (selCountry && selState) {
            pendingGeo = !geoResolved && hasGeoKeys ? values : null;
            if (geoResolved) populateCountryStateSelects(countryToStates, values);
        } else {
            pendingGeo = null;
        }
        // dates : la sélection persistée est en ISO « yyyy-mm-dd », le champ
        // affiche le format choisi (jj/mm ou mm/jj). parseDateInput lit les
        // deux, ce qui rend aussi lisibles les sauvegardes écrites par les
        // anciennes versions (champs à slashes déjà persistés).
        // Une borne persistée null est une borne restée au défaut (« suivre
        // les données », cf. collectSelectedValues) : le champ revient aux
        // bornes des données — à l'application d'un préréglage, il retombe
        // sur l'étendue courante au lieu de garder sa valeur précédente.
        // Au démarrage les défauts ne sont pas encore connus :
        // reset*ToDefault est alors sans effet (garde if (!el || !start))
        // et le champ vide sera rempli par setPickerDates au chargement —
        // les deux cas d'usage sont couverts par le même code. Une clé
        // absente (anciennes sauvegardes sans dates) ne touche à rien.
        const start = document.querySelector('#datePickerStart');
        const end = document.querySelector('#datePickerEnd');
        const startDate = pkg.parseDateInput(values.dates?.startDate);
        const endDate = pkg.parseDateInput(values.dates?.endDate);
        if (start) {
            if (startDate) { setTdDate(start, startDate); start.value = formatDateForPickers(startDate); }
            else if (values.dates && 'startDate' in values.dates) resetStartDateToDefault();
        }
        if (end) {
            if (endDate) { setTdDate(end, endDate); end.value = formatDateForPickers(endDate); }
            else if (values.dates && 'endDate' in values.dates) resetEndDateToDefault();
        }
        // Même restauration pour le filtre « publié le », persisté sous
        // published_dates par collectSelectedValues (les pickers TD sont déjà
        // initialisés avant cet appel).
        const pubStart = document.querySelector('#publishedDatePickerStart');
        const pubEnd = document.querySelector('#publishedDatePickerEnd');
        const pubStartDate = pkg.parseDateInput(values.published_dates?.startDate);
        const pubEndDate = pkg.parseDateInput(values.published_dates?.endDate);
        if (pubStart) {
            if (pubStartDate) { setTdDate(pubStart, pubStartDate); pubStart.value = formatDateForPickers(pubStartDate); }
            else if (values.published_dates && 'startDate' in values.published_dates) resetPublishedStartDateToDefault();
        }
        if (pubEnd) {
            if (pubEndDate) { setTdDate(pubEnd, pubEndDate); pubEnd.value = formatDateForPickers(pubEndDate); }
            else if (values.published_dates && 'endDate' in values.published_dates) resetPublishedEndDateToDefault();
        }
        // Recherche : le champ existe dès l'init, sa valeur se restaure
        // directement. Attributs et propriétaire, eux, sont restaurés au
        // peuplement de leurs options (refreshAttributeOwnerFilters) — il
        // n'y a encore rien à cocher ici.
        if (inputFilterSearch && typeof values.search === 'string') {
            inputFilterSearch.value = values.search;
        }
        // refresh UI (Tom Select)
        refreshFixedFilterSelects();
        updateFilterInfos();
    } catch(e) {
        console.warn('Restore filters error', e);
        // En cas d'erreur, utiliser les valeurs par défaut du HTML
        refreshFixedFilterSelects();
        updateFilterInfos();
    }
}

function setSelectValues(selectEl, values){
    if (!selectEl || !values) return;
    Array.from(selectEl.options).forEach(opt => { opt.selected = values.includes(opt.value); });
}

// Réinitialise tous les filtres (selects + dates) à l'état neutre — vide
// partout — en un seul cycle de filtrage.
function resetAllFilters(){
    isBatchReset = true;
    try {
        // Sélections sauvegardées en attente et mémoires de session
        // effacées : sinon elles rejoueraient à la prochaine résolution.
        pendingTypes = null;
        pendingGeo = null;
        selectedStatesMemory.clear();
        selectedCountiesMemory.clear();
        // Selects : tout décocher (vide = neutre, aucune restriction).
        filterSelects().forEach(clearFilterSelect);
        filterSelects().forEach(refreshTomSelect);
        // Géographie dépendante reconstruite une fois : aucun pays coché =
        // toutes les régions/départements proposés, décochés.
        rebuildStateOptions();
        rebuildCountyOptions();
        if (inputFilterSearch) inputFilterSearch.value = '';
        // Dates : reset aux valeurs par défaut
        resetStartDateToDefault();
        resetEndDateToDefault();
        resetPublishedStartDateToDefault();
        resetPublishedEndDateToDefault();
    } finally {
        isBatchReset = false;
    }
    // Un seul cycle de filtrage à la fin
    updateFilterInfos();
    onSelectionChangedDebounced();
}

// Vrai quand tous les filtres sont à l'état neutre : aucune valeur cochée
// dans les listes (vide = neutre) et les bornes de dates sur les valeurs
// par défaut de la base. bdd.js s'en sert pour poser data-filters-active
// sur #filterPanel, ce qui repasse « Réinitialiser tous les filtres » en
// rouge.
export function filtersAreDefault(){
    for (const sel of filterSelects()) {
        if (selectedFilterValues(sel).length) return false;
    }
    // Recherche : neutre = champ vide.
    if (inputFilterSearch && (inputFilterSearch.value || '').trim() !== '') return false;
    return datePickerAtDefault('#datePickerStart', defaultStartDate)
        && datePickerAtDefault('#datePickerEnd', defaultEndDate)
        && datePickerAtDefault('#publishedDatePickerStart', defaultPublishedStartDate)
        && datePickerAtDefault('#publishedDatePickerEnd', defaultPublishedEndDate);
}

// Bornes de dates restées à leur valeur par défaut (l'étendue des
// trouvailles). Les points DNF, dont les dates sortent souvent de cette
// étendue, n'appliquent une borne que si l'utilisateur l'a déplacée
// (filterLikeCurrentSelection, bdd.js).
export function dateBoundsAtDefault(){
    return {
        findStart: datePickerAtDefault('#datePickerStart', defaultStartDate),
        findEnd: datePickerAtDefault('#datePickerEnd', defaultEndDate),
        pubStart: datePickerAtDefault('#publishedDatePickerStart', defaultPublishedStartDate),
        pubEnd: datePickerAtDefault('#publishedDatePickerEnd', defaultPublishedEndDate),
    };
}

// Le champ affiche le format choisi par l'utilisateur : la comparaison se
// fait sur la même forme que updateResetButtonsHighlight (texte affiché).
function datePickerAtDefault(selector, defaultDate){
    const el = document.querySelector(selector);
    if (!el) return true; // Champ absent (ex. mode Évolution) : critère inactif
    const expected = defaultDate ? formatDateForPickers(defaultDate) : '';
    return (el.value || '').trim() === expected;
}


// ----------- POINTS ------------

// Caches posées (page principale, menu_points.html #pointsOwner) : forme en
// vectoriel, couleur et épaisseur du contour — pkg.options.point.owner,
// normalisé par owner_model.mjs. Un changement recrée les couches de points
// (le style WebGL est figé à leur création).
function initOwnerPointControls() {
    const shape = document.getElementById('selectOwnerShape');
    const width = document.getElementById('inputOwnerBorderWidth');
    const color = document.getElementById('ownerBorderColor');
    if (!shape || !width || !color) return;
    const apply = () => {
        pkg.options.point.owner = ownerPointOptions({
            shape: shape.value,
            borderColor: color.value,
            borderWidth: width.value === '' ? pkg.options.point.owner?.borderWidth : width.value,
        });
        pkg.refreshPoints(pkg.options);
        // La pastille de la légende reprend la couleur du contour.
        pkg.syncMapLegend?.();
    };
    shape.addEventListener('change', apply);
    color.addEventListener('change', apply);
    width.addEventListener('change', apply);
    // Valeur bornée réaffichée à la sortie du champ (7 → 6).
    width.addEventListener('blur', () => { width.value = ownerPointOptions(pkg.options.point.owner).borderWidth; });
    syncOwnerPointUI();
}

function syncOwnerPointUI() {
    const shape = document.getElementById('selectOwnerShape');
    if (!shape) return;
    const owner = ownerPointOptions(pkg.options?.point?.owner);
    shape.value = owner.shape;
    const width = document.getElementById('inputOwnerBorderWidth');
    if (width) width.value = owner.borderWidth;
    const color = document.getElementById('ownerBorderColor');
    if (color) color.value = owner.borderColor;
}

// Points DNF (page principale, menu_points.html #pointsDnf) : forme, couleur
// de point et contour en vectoriel, icône des échecs ou du type en mode
// icônes — pkg.options.point.dnf, normalisé par dnf_model.mjs. Un changement
// recrée les couches (style figé à la création), comme pour les posées.
function initDnfPointControls() {
    const shape = document.getElementById('selectDnfShape');
    const color = document.getElementById('dnfPointColor');
    const icon = document.getElementById('selectDnfIcon');
    const width = document.getElementById('inputDnfBorderWidth');
    const borderColor = document.getElementById('dnfBorderColor');
    if (!shape || !color || !icon || !width || !borderColor) return;
    const apply = () => {
        pkg.options.point.dnf = dnfPointOptions({
            shape: shape.value,
            color: color.value,
            icon: icon.value,
            borderColor: borderColor.value,
            borderWidth: width.value === '' ? pkg.options.point.dnf?.borderWidth : width.value,
        });
        pkg.refreshPoints(pkg.options);
        // La pastille de la légende reprend la couleur du point.
        pkg.syncMapLegend?.();
    };
    shape.addEventListener('change', apply);
    color.addEventListener('change', apply);
    icon.addEventListener('change', apply);
    width.addEventListener('change', apply);
    borderColor.addEventListener('change', apply);
    // Valeur bornée réaffichée à la sortie du champ (7 → 6).
    width.addEventListener('blur', () => { width.value = dnfPointOptions(pkg.options.point.dnf).borderWidth; });
    syncDnfPointUI();
}

function syncDnfPointUI() {
    const shape = document.getElementById('selectDnfShape');
    if (!shape) return;
    const dnf = dnfPointOptions(pkg.options?.point?.dnf);
    shape.value = dnf.shape;
    const color = document.getElementById('dnfPointColor');
    if (color) color.value = dnf.color;
    const icon = document.getElementById('selectDnfIcon');
    if (icon) icon.value = dnf.icon;
    const width = document.getElementById('inputDnfBorderWidth');
    if (width) width.value = dnf.borderWidth;
    const borderColor = document.getElementById('dnfBorderColor');
    if (borderColor) borderColor.value = dnf.borderColor;
}

// Page Mes poses (menu_points.html #posesEffectsCard) : animation des points,
// pkg.options.point.posesEffects normalisé par poses_effects.mjs. Le niveau
// applique un préréglage (cases seulement) ; toucher un effet recalcule le
// niveau (« Personnalisé » quand aucun préréglage ne correspond). Un
// changement recrée la couche (style figé à la création) ; mapgl.js relance
// ensuite le calcul des attributs (moteur › styleChanged).
// Fonction plutôt que constante : initUIElements tourne pendant l'évaluation
// de ce module, avant cette ligne (zone morte d'une `const`, cf. AGENTS.md).
function posesFxIds() {
    return {
    popularity: 'posesFxPopularity',
    popularityScale: 'posesFxPopularityScale',
    popularityMax: 'posesFxPopularityMax',
    activity: 'posesFxActivity',
    activityColor: 'posesFxActivityColor',
    activityHalfLife: 'posesFxActivityHalfLife',
    activityIntensity: 'posesFxActivityIntensity',
    freshness: 'posesFxFreshness',
    freshnessAfter: 'posesFxFreshnessAfter',
    freshnessStrength: 'posesFxFreshnessStrength',
    milestone: 'posesFxMilestone',
    pulse: 'posesFxPulse',
    archivedStyle: 'posesFxArchivedStyle',
    };
}

function posesFxEl(key) {
    return document.getElementById(posesFxIds()[key]);
}

function readPosesEffectsUI() {
    const checked = (key) => posesFxEl(key)?.checked === true;
    const value = (key) => posesFxEl(key)?.value;
    return normalizePosesEffects({
        popularity: { enabled: checked('popularity'), scale: value('popularityScale'), max_scale: value('popularityMax') },
        activity: {
            enabled: checked('activity'),
            color: value('activityColor'),
            half_life_days: value('activityHalfLife'),
            intensity: value('activityIntensity'),
        },
        freshness: { enabled: checked('freshness'), after_days: value('freshnessAfter'), strength: value('freshnessStrength') },
        milestone_flash: checked('milestone'),
        disabled_pulse: checked('pulse'),
        archived_style: value('archivedStyle'),
    }, pkg.options?.point?.posesEffects);
}

function initPosesEffectsControls() {
    const level = document.getElementById('selectPosesEffectsLevel');
    if (!level) return;
    const commit = (effects) => {
        pkg.options.point.posesEffects = effects;
        syncPosesEffectsUI();
        pkg.refreshPoints(pkg.options);
    };
    level.addEventListener('change', () => {
        commit(withPosesEffectsPreset(pkg.options.point.posesEffects, level.value));
    });
    for (const key of Object.keys(posesFxIds())) {
        posesFxEl(key)?.addEventListener('change', () => commit(readPosesEffectsUI()));
    }
    syncPosesEffectsUI();
}

function syncPosesEffectsUI() {
    const level = document.getElementById('selectPosesEffectsLevel');
    if (!level) return;
    const fx = normalizePosesEffects(pkg.options?.point?.posesEffects);
    level.value = fx.level;
    const set = (key, prop, value) => {
        const el = posesFxEl(key);
        if (el) el[prop] = value;
    };
    set('popularity', 'checked', fx.popularity.enabled);
    set('popularityScale', 'value', fx.popularity.scale);
    set('popularityMax', 'value', fx.popularity.max_scale);
    set('activity', 'checked', fx.activity.enabled);
    set('activityColor', 'value', fx.activity.color);
    set('activityHalfLife', 'value', fx.activity.half_life_days);
    set('activityIntensity', 'value', fx.activity.intensity);
    set('freshness', 'checked', fx.freshness.enabled);
    set('freshnessAfter', 'value', fx.freshness.after_days);
    set('freshnessStrength', 'value', fx.freshness.strength);
    set('milestone', 'checked', fx.milestone_flash);
    set('pulse', 'checked', fx.disabled_pulse);
    set('archivedStyle', 'value', fx.archived_style);
    // Réglages d'un effet décoché : grisés.
    for (const [toggle, fields] of [['popularity', 'posesFxPopularityFields'],
        ['activity', 'posesFxActivityFields'], ['freshness', 'posesFxFreshnessFields']]) {
        const fieldset = document.getElementById(fields);
        if (fieldset) fieldset.disabled = !fx[toggle].enabled;
    }
}

// recupère tous les changements liés aux points
function changePointStyleUI(event){
    // switch
    if (switchIconeVectoriel.checked) {
        pkg.options.point.mode = "vectoriel";
    } else {
        pkg.options.point.mode = "icone";
    }

    // Gestion de l'affichage des sous-menus
    updatePointOptionsDisplay();
    const switchPointAppear = document.getElementById('switchPointAppear');
    if (switchPointAppear) pkg.options.point.appearAnimation = switchPointAppear.checked;
    const selectPointRecentGlow = document.getElementById('selectPointRecentGlow');
    if (selectPointRecentGlow) pkg.options.point.recentGlowDays = parseInt(selectPointRecentGlow.value) || 0;
    // colorpickers
    pkg.options.point.border.color = cpPointBorderColor.value;
    pkg.options.point.center.color = cpPointCenterColor.value;
    // radio buttons
    if (event.type == "radio") {
        if (event.name == "fillColorPoint"){
            pkg.options.point.center.mode = event.value;
        }
        else if (event.name == "borderColorPoint"){
            pkg.options.point.border.mode = event.value;
        }
    }
    // sliders - validation pour éviter NaN
    pkg.options.point.center.size = Math.max(1, parseInt(inputSizePoint.value) || 3);
    pkg.options.point.border.size = Math.max(0, parseInt(inputSizeBorder.value) || 0);
    // selects
    pkg.options.point.shape = selectShape.value

    updatePointColorPickerVisibility();

    // rafraichissement des points
    pkg.refreshPoints(pkg.options);
    // L'apparition animée réserve désormais une courte pose avant le
    // prochain départ de caméra : recalculer immédiatement la durée annoncée.
    if (event?.target?.id === 'switchPointAppear') refreshTimingPlan({ save: false });
}

// Le choix d'une couleur n'a de sens qu'en mode « couleur unique » (fix) :
// hors de ce mode la valeur du picker est ignorée, on masque donc son
// conteneur — même pattern que updateFlashColorPickerVisibility.
function updatePointColorPickerVisibility() {
    for (const [picker, mode] of [
        [cpPointCenterColor, pkg.options?.point?.center?.mode],
        [cpPointBorderColor, pkg.options?.point?.border?.mode],
    ]) {
        if (!picker?.parentElement) continue;
        picker.parentElement.style.display = mode === 'fix' ? 'block' : 'none';
    }
}

// Gestion de l'affichage des sous-menus pour les points
function updatePointOptionsDisplay() {
    const vectorielOptions = document.getElementById('vectorielOptions');
    const iconeOptions = document.getElementById('iconeOptions');

    if (switchIconeVectoriel.checked) {
        // Mode vectoriel - afficher les options vectorielles, masquer les icônes
        if (vectorielOptions) vectorielOptions.style.display = 'block';
        if (iconeOptions) iconeOptions.style.display = 'none';
    } else {
        // Mode icône - afficher les options d'icônes, masquer les vectorielles
        if (vectorielOptions) vectorielOptions.style.display = 'none';
        if (iconeOptions) iconeOptions.style.display = 'block';

        // Initialiser les options d'icônes si nécessaire
        initializeIconOptions();
    }
}

// Jeux d'icônes disponibles (sprite atlas). Données pures : ni DOM, ni options,
// ni rendu — partagées par l'écriture de l'état (setPointIconSet) et par
// l'aperçu de l'onglet Style (renderIconPreview).
const ICON_SETS = {
    geocaching: {
        url: '/static/img/geocaching-sprite.png',
        url2x: '/static/img/geocaching-sprite@2x.png',
        // Feuille paddée en puissance de 2 (2048x256) pour autoriser les mipmaps GPU (WebGL1).
        // Les icônes restent ancrées en haut-gauche, le padding est en bas-droite : les offsets ne changent pas.
        sheetWidth: 2048,
        sheetHeight: 256,
        // Rangée grisée (Mes poses : caches désactivées ou archivées) : même
        // case décalée de 152 px vers le bas, pour les icônes jusqu'à x = 1700
        // (pas de version grisée pour Adventure Lab ni DNF). Mesuré sur les
        // deux feuilles (304 px en @2x).
        greyRowY: 152,
        greyMaxX: 1700,
        items: [
            { key: 'trad',    x:   0, y:  0, w:50, h:50, label: 'Traditional' },
            { key: 'ape',   x:  100, y:  0, w:50, h:50, label: 'APE' },

            { key: 'hq',    x:  200, y:  0, w:50, h:50, label: 'HQ' },
            { key: 'multi',  x:  300, y:  0, w:50, h:50, label: 'Multi' },
            { key: 'event',   x: 400, y:  0, w:50, h:50, label: 'Event' },
            { key: 'cito',    x: 500, y:  0, w:50, h:50, label: 'CITO' },
            { key: 'mega',    x: 600, y:  0, w:50, h:50, label: 'Mega' },
            { key: 'giga',   x: 700, y:  0, w:50, h:50, label: 'Giga' },
            { key: 'maze',    x: 800, y:  0, w:50, h:50, label: 'GPS Adventures Exhibit' },
            { key: 'earth',     x: 900, y:  0, w:50, h:50, label: 'Earthcache' },
            { key: 'virtual', x: 1000, y:  0, w:50, h:50, label: 'Virtual' },
            { key: 'webcam', x: 1100, y:  0, w:50, h:50, label: 'Webcam' },
            { key: 'locationless', x: 1200, y:  0, w:50, h:50, label: 'Locationless' },
            { key: 'unknown',     x: 1300, y:  0, w:50, h:50, label: 'Unknown' },
            { key: 'letterbox',      x: 1400, y:  0, w:50, h:50, label: 'Letterbox' },
            { key: 'wherigo',   x: 1500, y:  0, w:50, h:50, label: 'Wherigo' },
            // Slot ajouté pour les étapes Adventure Lab : icône officielle,
            // collée à la suite de la feuille Geocaching qui ne la contient pas.
            { key: 'adventurelab', x: 1800, y:  0, w:50, h:50, label: 'Adventure Lab' },
            // Points DNF (docs/logs-geocaching.md) : icône du type de log
            // « Didn't find it » de geocaching.com, collée à la suite.
            { key: 'dnf', x: 1900, y:  0, w:50, h:50, label: 'DNF' },
            // Autres à ajouter éventuellement)
        ]
    },
    // Sprite Smiley: seulement l'icône "found it" du geocaching
    smiley: {
        url: '/static/img/geocaching-sprite.png',
        url2x: '/static/img/geocaching-sprite@2x.png',
        // Feuille paddée en puissance de 2 (2048x256) — voir 'geocaching'.
        sheetWidth: 2048,
        sheetHeight: 256,
        greyRowY: 152,
        greyMaxX: 1700,
        items: [
            { key: 'found', x: 1700, y: 0, w: 50, h: 50, label: 'Found It' },
            // Pendant du smiley pour les points DNF.
            { key: 'dnf', x: 1900, y: 0, w: 50, h: 50, label: 'DNF' }
        ]
    }
};
const DEFAULT_ICON_SET = 'geocaching';
const DEFAULT_ICON_SIZE = 24;

// Les écouteurs des contrôles d'icônes ne doivent être posés qu'une fois :
// initializeIconOptions() est rappelée à chaque affichage du sous-menu.
let iconOptionsBound = false;

// Écrit le jeu d'icônes et sa méta sprite dans pkg.options.point. N'écrit ni le
// DOM ni la carte : syncPointOptionsUI() reflète le choix dans les contrôles et
// refreshPoints() se charge du rendu. Renvoie le nom du jeu réellement retenu.
export function setPointIconSet(setName) {
    const point = pkg.options?.point;
    if (!point) return null;

    const name = ICON_SETS[setName] ? setName : DEFAULT_ICON_SET;
    const meta = ICON_SETS[name];
    point.iconSet = name;
    point.sprite = {
        url: meta.url,
        url2x: meta.url2x,
        sheetWidth: meta.sheetWidth,
        sheetHeight: meta.sheetHeight,
        greyRowY: meta.greyRowY,
        greyMaxX: meta.greyMaxX,
        map: Object.fromEntries(meta.items.map(it => [it.key, {x:it.x, y:it.y, w:it.w, h:it.h}]))
    };
    return name;
}

// Complète pkg.options.point des valeurs absentes de defaultValues.json (jeu
// d'icônes, sa méta sprite et la taille d'icône). Sans cet appel, un démarrage
// en mode icône n'aurait pas de sprite tant que le sous-menu n'a pas été ouvert.
function normalizePointOptions() {
    const point = pkg.options?.point;
    if (!point) return;
    const iconSize = parseInt(point.iconSize);
    point.iconSize = Number.isFinite(iconSize) && iconSize > 0 ? iconSize : DEFAULT_ICON_SIZE;
    setPointIconSet(point.iconSet);
}

// Initialisation des options d'icônes (écouteurs posés une seule fois)
function initializeIconOptions() {
    if (!iconOptionsBound) {
        // Synchroniser les sliders de taille d'icône
        const sliderSizeIcon = document.getElementById('sliderSizeIcon');
        const inputSizeIcon = document.getElementById('inputSizeIcon');

        if (sliderSizeIcon && inputSizeIcon) {
            sliderSizeIcon.oninput = function() {
                inputSizeIcon.value = this.value;
                updateIconSize();
            };
            inputSizeIcon.oninput = function() {
                sliderSizeIcon.value = this.value;
                updateIconSize();
            };
        }

        // Gestion du select d'icônes
        const selectIconSet = document.getElementById('selectIconSet');
        if (selectIconSet) {
            selectIconSet.addEventListener('change', updateIconSet);
            // Pas de remove_button : ce champ doit toujours avoir une valeur.
            initTomSelect(selectIconSet, { maxItems: 1, plugins: [] });
        }

        iconOptionsBound = true;
    }

    // L'aperçu suit l'état, pas l'inverse : aucun rafraîchissement de carte ici,
    // sans quoi ouvrir le sous-menu redessinerait les points sans changement.
    renderIconPreview();
}

// Aperçu des icônes du jeu actif. N'écrit QUE le DOM.
function renderIconPreview() {
    const iconPreview = document.getElementById('iconPreview');
    if (!iconPreview) return;

    const meta = ICON_SETS[pkg.options?.point?.iconSet] || ICON_SETS[DEFAULT_ICON_SET];
    const sheetW = meta.sheetWidth;
    const sheetH = meta.sheetHeight;
    const url1x = meta.url;
    const url2x = meta.url2x;

    iconPreview.innerHTML = meta.items.map((it) => {
        // Babel's JavaScript extractor cannot resume reliably after a template
        // literal nested inside another one. Keep this fragment separate so
        // every translation-helper call later in ui.js remains visible to
        // catalog extraction.
        const responsiveBackground = url2x
            ? `background-image: image-set(
                    url('${url1x}') 1x,
                    url('${url2x}') 2x
                );`
            : '';
        return `
            <div class="icon-item" data-icon="${it.key}">
                <div class="icon-sprite" style="
                    background-image:url('${url1x}');
                    ${responsiveBackground}
                    background-position:-${it.x}px -${it.y}px;
                    width:${it.w}px; height:${it.h}px;
                    background-size:${sheetW}px ${sheetH}px;
                "></div>
                <div class="icon-label">${it.label}</div>
            </div>
        `;
    }).join('');
}

// Changement de jeu d'icônes par l'utilisateur : état, puis aperçu, puis rendu.
function updateIconSet() {
    const selectIconSet = document.getElementById('selectIconSet');
    if (!selectIconSet) return;

    setPointIconSet(selectIconSet.value);
    renderIconPreview();
    pkg.refreshPoints(pkg.options);
}

// ... (rest of the code remains the same)
// (suppression du mode emoji)

// Sélection d'une icône dans le sprite
function selectSpriteIcon(iconKey) {
    document.querySelectorAll('.icon-item').forEach(item => item.classList.remove('selected'));
    const selectedItem = document.querySelector(`[data-icon="${iconKey}"]`);
    if (selectedItem) selectedItem.classList.add('selected');

    if (pkg.options && pkg.options.point) {
        pkg.options.point.iconKey = iconKey; // clé logique (trad, multi, ...)
        pkg.options.point.icon = iconKey;    // compat
        pkg.refreshPoints(pkg.options);
    }
}

// Mise à jour de la taille des icônes
function updateIconSize() {
    const inputSizeIcon = document.getElementById('inputSizeIcon');
    if (inputSizeIcon && pkg.options && pkg.options.point) {
        pkg.options.point.iconSize = parseInt(inputSizeIcon.value) || 24;
        pkg.refreshPoints(pkg.options);
    }
}

// Exposer les fonctions globalement pour les appels depuis le HTML
window.selectSpriteIcon = selectSpriteIcon;
window.updateIconSize = updateIconSize;

// Maintient slider et champ numérique en miroir pendant la saisie. Ne pose que
// les écouteurs : les valeurs viennent de syncPointOptionsUI().
function bindSliderAndInput(sliderId, inputId) {
    const slider = document.getElementById(sliderId);
    const input = document.getElementById(inputId);
    if (!slider || !input) return;
    slider.oninput = function() { input.value = this.value; };
    input.oninput = function() { slider.value = this.value; };
}

// Écrit la même valeur dans un couple slider / champ numérique.
function setSliderAndInput(sliderId, inputId, value) {
    if (value == null) return;
    const slider = document.getElementById(sliderId);
    const input = document.getElementById(inputId);
    if (slider) slider.value = value;
    if (input) input.value = value;
}

// Coche le bouton radio correspondant à `value` et décoche les autres du groupe.
function setRadioGroupValue(radios, value) {
    if (!radios) return;
    for (const radio of radios) {
        radio.checked = radio.value === value;
    }
}

// Reflète pkg.options.point (la source de vérité de l'état des points) dans les
// contrôles de l'onglet Style. N'écrit QUE le DOM : ne modifie aucune option et
// ne rafraîchit pas la carte — même contrat que syncMapOptionsUI(), pour rester
// utilisable au démarrage (init_ui) comme au chargement d'un profil.
export function syncPointOptionsUI() {
    const point = pkg.options?.point;
    if (!point) return;

    // Switch icône/vectoriel : tout mode inconnu est traité comme vectoriel,
    // comme le repli historique de init_ui.
    if (switchIconeVectoriel) switchIconeVectoriel.checked = point.mode !== 'icone';
    const switchPointAppear = document.getElementById('switchPointAppear');
    if (switchPointAppear) switchPointAppear.checked = point.appearAnimation === true;
    const selectPointRecentGlow = document.getElementById('selectPointRecentGlow');
    if (selectPointRecentGlow) selectPointRecentGlow.value = String(Math.max(0, parseInt(point.recentGlowDays) || 0));
    syncOwnerPointUI();
    syncDnfPointUI();
    syncPosesEffectsUI();
    // Pseudos des visiteurs (Mes poses, poses_names_ui.js) : module évalué
    // après ui.js, appelé par le paquet.
    pkg.syncPosesNamesUI?.();
    // Étapes et trait de la page Parcours (parcours_data.js), même motif.
    pkg.syncParcoursStyleUI?.();

    // Colorpickers et types de couleur
    if (cpPointCenterColor && point.center?.color) cpPointCenterColor.value = point.center.color;
    if (cpPointBorderColor && point.border?.color) cpPointBorderColor.value = point.border.color;
    setRadioGroupValue(radioFillColorPoint, point.center?.mode);
    setRadioGroupValue(radioborderColorPoint, point.border?.mode);
    updatePointColorPickerVisibility();

    // Tailles (slider + champ numérique)
    setSliderAndInput('sliderSizePoint', 'inputSizePoint', point.center?.size);
    setSliderAndInput('sliderSizeBorder', 'inputSizeBorder', point.border?.size);
    setSliderAndInput('sliderSizeIcon', 'inputSizeIcon', point.iconSize);

    // Selects
    if (selectShape && point.shape) {
        selectShape.value = point.shape;
        refreshTomSelect(selectShape);
    }
    const selectIconSet = document.getElementById('selectIconSet');
    if (selectIconSet && point.iconSet) {
        selectIconSet.value = point.iconSet;
        refreshTomSelect(selectIconSet);
    }

    // Sous-menu visible (vectoriel / icône) + aperçu des icônes. Appelé APRÈS le
    // switch : cette fonction se base sur son état.
    updatePointOptionsDisplay();
}


//  ------- CARTE VECTORIELLE -------
// TODO Faire comme pour les points : collecter tous les changements dans la même fonction

// changement de couleur de trait
function changecpStrokeColor() {
    pkg.options.map.vectorMap.strokeColor = cpStrokeColor.value;
    pkg.refreshVectorMap(pkg.options.map.vectorMap);
}

// changement de couleur de remplissage
function changecpfillColor() {
    pkg.options.map.vectorMap.fillColor = cpFillColor.value;
    pkg.refreshVectorMap(pkg.options.map.vectorMap);
}

// changement de couleur de fond
function changecpBackgroundColor() {
    pkg.options.map.vectorMap.background = cpBackgroundColor.value;
    pkg.refreshVectorMap(pkg.options.map.vectorMap);
}

// changement de largeur de trait
function changestrokeWidth() {
    // parseFloat : la valeur d'un <input range> est une chaîne. Stocker un nombre
    // garde le même type que les valeurs par défaut (defaultValues.json) et que
    // les profils, sinon la comparaison "modifications non enregistrées" (qui
    // sérialise pkg.options.map) voit "0.6" ≠ 0.6 et signale un faux changement.
    const width = parseFloat(strokeWidth.value);
    pkg.options.map.vectorMap.strokeWidth = Number.isFinite(width) ? width : 0;
    pkg.refreshVectorMap(pkg.options.map.vectorMap);
}

// mise à jour de l'affichage de la valeur du slider
function updateStrokeWidthValue() {
    const sliderValueElement = document.querySelector('.vector-slider-value');
    if (sliderValueElement && strokeWidth) {
        sliderValueElement.textContent = parseFloat(strokeWidth.value).toFixed(1);
    }
}


// ---------------- CARTE TONER -------------------

function changeStamenTonerStyle(){
    // Récupérer l'ID du bouton cliqué directement
    const styleName = this.id;
    dbgUi('Changement de style Toner:', styleName);

    let style;
    if (styleName === "stamenTonerDark"){
        style = "dark";
        dbgUi('Style sombre sélectionné');
    } else if (styleName === "stamenTonerLight"){
        style = "light";
        dbgUi('Style clair sélectionné');
    } else {
        console.warn('Style non reconnu:', styleName);
        return;
    }

    // Mettre à jour les options
    pkg.options.map.stamenToner.type = style;
    dbgUi('Options mises à jour:', pkg.options.map.stamenToner);

    // Changer l'apparence des boutons
    changeButtonsStamenToner(style);

    // Rafraîchir la carte
    pkg.refreshStamenTonerMap(pkg.options.map.stamenToner);
    dbgUi('Carte rafraîchie');
}

// selectionne/deselectionne les boutons pour le Sous menu Stamen Toner au démarrage et au clic sur un des boutons
function changeButtonsStamenToner(style){
    if (!btnStamenTonerLight || !btnStamenTonerDark) return;
    if (style == "dark"){
        btnStamenTonerLight.classList.remove('disabled');
        btnStamenTonerDark.classList.add('disabled');
    } else {
        // Tout ce qui n'est pas "dark" est traité comme clair, comme le repli de
        // refreshStamenTonerMap() : une variante inconnue laissait sinon les deux
        // boutons dans l'état précédent, en contradiction avec la carte affichée.
        btnStamenTonerLight.classList.add('disabled');
        btnStamenTonerDark.classList.remove('disabled');
    }
}

// Reflète pkg.options.map (la source de vérité de l'état carte) dans les
// contrôles de l'onglet Style. N'écrit QUE le DOM : ne modifie aucune option et
// ne rafraîchit pas la carte, pour rester utilisable aussi bien au démarrage
// (init_ui) qu'à l'application d'un profil, sans dupliquer les affectations.
export function syncMapOptionsUI(){
    const vectorMap = pkg.options?.map?.vectorMap;
    if (vectorMap) {
        if (cpStrokeColor) cpStrokeColor.value = vectorMap.strokeColor;
        if (cpFillColor) cpFillColor.value = vectorMap.fillColor;
        if (cpBackgroundColor) cpBackgroundColor.value = vectorMap.background;
        if (strokeWidth) strokeWidth.value = vectorMap.strokeWidth;
        updateStrokeWidthValue();
    }

    const stamenToner = pkg.options?.map?.stamenToner;
    if (stamenToner && stamenToner.type) changeButtonsStamenToner(stamenToner.type);

    // Calques de relief IGN (basemaps.js).
    pkg.syncIgnOverlaysUI?.();
}


// -------------CHANGEMENT DES CARTES ----------------

// Registre DOM associé au registre des fonds de carte de mapgl.js.
// Chaque entrée contient uniquement ce dont l'interface a besoin pour refléter
// la sélection ; aucune nouvelle fonction n'est nécessaire pour un nouveau fond.
const mapMenus = {};
const mapOptionsHideTimers = new WeakMap();

export function registerMapMenu(layerName, optionsPanelId = null) {
    mapMenus[layerName] = {
        button: document.getElementById(layerName),
        optionsPanel: optionsPanelId ? document.getElementById(optionsPanelId) : null,
    };
}

export function selectMapMenu(layerName) {
    const selectedMenu = mapMenus[layerName];
    if (!selectedMenu) {
        console.warn(`selectMapMenu: fond de carte non enregistré "${layerName}"`);
        return;
    }

    for (const [id, { button }] of Object.entries(mapMenus)) {
        if (!button) continue;
        const isSelected = id === layerName;
        button.classList.toggle('is-selected', isSelected);
        // La coche .map-card-check est purement visuelle : l'état sélectionné
        // doit être exposé aux lecteurs d'écran.
        button.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    }

    const selectedPanel = selectedMenu.optionsPanel;
    const optionsPanels = new Set(
        Object.values(mapMenus)
            .map(({ optionsPanel }) => optionsPanel)
            .filter(Boolean)
    );

    for (const panel of optionsPanels) {
        const pendingHide = mapOptionsHideTimers.get(panel);
        if (pendingHide) clearTimeout(pendingHide);

        if (panel === selectedPanel) {
            panel.style.display = 'block';
            panel.classList.add('show');
            mapOptionsHideTimers.delete(panel);
            continue;
        }

        panel.classList.remove('show');
        const hideTimer = setTimeout(() => {
            if (!panel.classList.contains('show')) panel.style.display = 'none';
            mapOptionsHideTimers.delete(panel);
        }, 300);
        mapOptionsHideTimers.set(panel, hideTimer);
    }
}


// ----------------- SYSTÈME DE NOTIFICATIONS (remplace les modales) ----------------

// Fonctions de compatibilité pour remplacer les modales
let currentLoadingToast = null;

export function openModalLoading(title, description){
    try {
        if (pkg && typeof pkg.t === 'function') {
            title = title ? pkg.t(title) : title;
            description = description ? pkg.t(description) : description;
        }
    } catch(_) {}
    // Fermer un éventuel loader précédent pour éviter les doublons
    try {
        if (currentLoadingToast) {
            try { pkg.hideToast(currentLoadingToast); } catch(_) { try { currentLoadingToast.remove(); } catch(_) {} }
            currentLoadingToast = null;
        }
    } catch(_) {}

    // Remplacer la modal par un toast non-bloquant
    try {
        currentLoadingToast = pkg.showLoadingToast(description, title);
        dbgUi('[LOADER] openModalLoading créé:', !!currentLoadingToast, currentLoadingToast);
        // S'assurer que le toast est bien visible (certaines implémentations peuvent retourner un élément déjà dans le DOM mais masqué)
        if (currentLoadingToast) {
            try { currentLoadingToast.style.display = 'flex'; } catch(_) {}
            try { currentLoadingToast.classList.add('show'); } catch(_) {}
        }
        // Activer l'animation indéterminée pour montrer que quelque chose se passe
        pkg.setIndeterminateProgress && pkg.setIndeterminateProgress(currentLoadingToast);
    } catch (e) {
        console.warn('[LOADER] showLoadingToast a échoué, fallback manuel', e);
        // Fallback manuel
        const container = document.querySelector('.gcm-toast-container') || (function(){
            const c = document.createElement('div');
            c.className = 'gcm-toast-container';
            c.style.position = 'fixed';
            c.style.top = '20px';
            c.style.right = '20px';
            c.style.zIndex = '2147483000';
            c.style.maxWidth = '400px';
            document.body.appendChild(c);
            return c;
        })();
        const toast = document.createElement('div');
        toast.className = 'gcm-toast info show';
        const titleMarkup = title ? `<div class="gcm-toast-title">${title}</div>` : '';
        toast.innerHTML = `
            <div class="gcm-toast-icon">ℹ️</div>
            <div class="gcm-toast-content">
                ${titleMarkup}
                <div class="gcm-toast-message">${description || ''}</div>
                <div class="gcm-toast-progress">
                    <div class="gcm-progress-bar"><div class="gcm-progress-fill indeterminate" style="width:30%"></div></div>
                </div>
            </div>
            <button class="gcm-toast-close" onclick="this.parentElement.remove()">×</button>
        `;
        container.appendChild(toast);
        currentLoadingToast = toast;
    }

    // Plus besoin d'overlay séparé - le toast est déjà dans le bon conteneur
}

export function updateTextsModal(title, description){
    try {
        if (pkg && typeof pkg.t === 'function') {
            title = title ? pkg.t(title) : title;
            description = description ? pkg.t(description) : description;
        }
    } catch(_) {}
    // Mettre à jour le toast actuel si existant
    if (currentLoadingToast) {
        const titleElement = currentLoadingToast.querySelector('.toast-title, .gcm-toast-title');
        const messageElement = currentLoadingToast.querySelector('.toast-message, .gcm-toast-message');
        if (titleElement) titleElement.textContent = title;
        if (messageElement) messageElement.textContent = description;
        dbgUi('[LOADER] updateTextsModal ok');
    } else {
        console.warn('[LOADER] updateTextsModal sans loader');
    }
}

export function closeModalLoading(){
    // Fermer le toast de chargement
    if (currentLoadingToast) {
        try { pkg.hideToast(currentLoadingToast); } catch(e) { try { currentLoadingToast.remove(); } catch(_) {} }
        currentLoadingToast = null;
        dbgUi('[LOADER] closeModalLoading');
    }
}

export function updateProgressBar(data) {
    // Mettre à jour la progress bar du toast actuel
    if (currentLoadingToast) {
        // Progression attendue en pourcentage 0..100
        let p = data && typeof data.progress === 'number' ? data.progress : 0;
        p = Math.min(100, Math.max(0, p));
        try { pkg.updateToastProgress(currentLoadingToast, p); } catch(e) {
            const fill = currentLoadingToast.querySelector('.gcm-progress-fill, .progress-fill');
            if (fill) fill.style.width = `${p}%`;
        }

        // Mettre à jour le message si fourni
        if (data.message) {
            const messageElement = currentLoadingToast.querySelector('.toast-message, .gcm-toast-message');
            if (messageElement) {
                messageElement.textContent = data.message;
            }
        }
        dbgUi('[LOADER] updateProgressBar:', data.progress);
    } else {
        console.warn('[LOADER] updateProgressBar sans loader');
    }
}


// SYSTÈME DE NOTIFICATIONS (remplace les modales d'infos)
export function openModalnfos(title, description, mode="text"){
    // Déterminer le type de toast selon le titre
    let type = 'info';
    if (title.toLowerCase().includes('erreur') || title.toLowerCase().includes('error')) {
        type = 'error';
    } else if (title.toLowerCase().includes('succès') || title.toLowerCase().includes('success')) {
        type = 'success';
    } else if (title.toLowerCase().includes('attention') || title.toLowerCase().includes('warning')) {
        type = 'warning';
    }

    // Nettoyer le HTML si nécessaire pour l'affichage en toast
    let cleanDescription = description;
    if (mode === "html") {
        // Extraire le texte des balises HTML simples
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = description;
        cleanDescription = tempDiv.textContent || tempDiv.innerText || description;
    }

    // Afficher le toast
    pkg.showToast(cleanDescription, type, title, 8000); // 8 secondes pour les messages importants
}

// Fonction de compatibilité (plus nécessaire mais gardée pour compatibilité)
export function updateTextsModalInfos(title, description, mode="text"){
    // Cette fonction n'est plus nécessaire avec les toasts
    dbgUi("updateTextsModalInfos:", title, description);
}

export function closeModalInfos(){
    // Cette fonction n'est plus nécessaire avec les toasts
    // Les toasts se ferment automatiquement ou manuellement
}



// ----------------- ANIMATION DE LA CARTE ----------------

// Pause de la lecture reflétée en data-playback-paused sur #controlBar et
// #mapWithFrames : la pilule des réglages de la vue 3D, cachée pendant la
// lecture, s'y montre — c'est en pause que la caméra se règle en situation.
// Lue sur la classe du bouton et l'état local, JAMAIS sur pkg : cette
// fonction tourne pendant l'évaluation du module (initUIElements ›
// showStartRecordButtons), où les liaisons des modules plus tardifs de la
// chaîne circulaire index.js sont encore en TDZ — l'accès y tuerait le
// démarrage. Pas de cas d'enregistrement à distinguer : la pause n'y
// existe pas (bouton désactivé, cf. clickRecordAnimation).
function syncPlaybackPausedAttr() {
    const paused = playbackUiState === 'running'
        && document.getElementById('btnPauseAnimation')?.classList.contains('restart') === true;
    for (const id of ['controlBar', 'mapWithFrames']) {
        const node = document.getElementById(id);
        if (!node) continue;
        if (paused) node.setAttribute('data-playback-paused', 'true');
        else node.removeAttribute('data-playback-paused');
    }
}

// Pose l'état repos/lecture explicite (voir playbackUiState en tête de
// module) et le reflète sur #controlBar pour l'inspection (dbg, tests).
function setPlaybackUiState(state) {
    playbackUiState = state;
    document.getElementById('controlBar')?.setAttribute('data-playback-state', state);
    document.getElementById('mapWithFrames')?.setAttribute('data-playback-state', state);
    // Repos ou départ de la lecture : jamais en pause à ces transitions.
    syncPlaybackPausedAttr();
}

function isPlaybackIdle() {
    return playbackUiState === 'idle';
}

// Affichage boutons principaux
function showStartRecordButtons(){
    dbgUi("=== showStartRecordButtons ===");
    // Posé avant toute sortie anticipée : l'appel de resetControlsToInitialState
    // (fin d'animation, arrêt) doit toujours ramener l'état « repos », même si
    // un bouton source venait à manquer.
    setPlaybackUiState('idle');
    const btnStart = document.getElementById('btnStartAnimation');
    const btnRecord = document.getElementById('btnRecordAnimation');
    const btnPause = document.getElementById('btnPauseAnimation');
    const btnStop = document.getElementById('btnStopAnimation');
    if (!btnStart || !btnRecord || !btnPause || !btnStop) {
        dbgUi("❌ Boutons manquants:", {btnStart: !!btnStart, btnRecord: !!btnRecord, btnPause: !!btnPause, btnStop: !!btnStop});
        return;
    }

    dbgUi("Configuration boutons principaux:");
    dbgUi("  Start avant:", window.getComputedStyle(btnStart).display);
    dbgUi("  Record avant:", window.getComputedStyle(btnRecord).display);
    dbgUi("  Pause avant:", window.getComputedStyle(btnPause).display);
    dbgUi("  Stop avant:", window.getComputedStyle(btnStop).display);

    btnStart.style.setProperty('display', 'inline-block', 'important');
    btnRecord.style.setProperty('display', 'inline-block', 'important');
    btnPause.style.setProperty('display', 'none', 'important');
    btnStop.style.setProperty('display', 'none', 'important');

    dbgUi("  Start après:", window.getComputedStyle(btnStart).display);
    dbgUi("  Record après:", window.getComputedStyle(btnRecord).display);
    dbgUi("  Pause après:", window.getComputedStyle(btnPause).display);
    dbgUi("  Stop après:", window.getComputedStyle(btnStop).display);
}

function showPauseStopButtons(){
    dbgUi("showPauseStopButtons")
    setPlaybackUiState('running');
    const btnStart = document.getElementById('btnStartAnimation');
    const btnRecord = document.getElementById('btnRecordAnimation');
    const btnPause = document.getElementById('btnPauseAnimation');
    const btnStop = document.getElementById('btnStopAnimation');
    if (!btnStart || !btnRecord || !btnPause || !btnStop) return;

    btnStart.style.setProperty('display', 'none', 'important');
    btnRecord.style.setProperty('display', 'none', 'important');
    btnPause.style.setProperty('display', 'inline-block', 'important');
    btnStop.style.setProperty('display', 'inline-block', 'important');
}

// Bouton Prévisualiser : la page peut préparer la carte avant la lecture
// (crochet `beforePlay` du moteur — vue 3D du Parcours : tuiles chargées pose
// par pose). Les lancements internes (saut depuis le repos, Espace sur la
// barre) restent immédiats : ils attendent un état « playing » synchrone.
let preparingPreview = false;
async function clickStartAnimationPrepared() {
    if (preparingPreview || !hasAnimationData()) return;
    let preparation = null;
    try { preparation = isLifecyclePage() ? lifecycleEngine()?.beforePlay?.() : null; } catch (e) { console.warn('beforePlay error:', e); }
    if (preparation && typeof preparation.then === 'function') {
        preparingPreview = true;
        let outcome = null;
        try { outcome = await preparation; } catch (e) { console.warn('beforePlay error:', e); } finally { preparingPreview = false; }
        // Préparation résolue à false : annulée par la page en cours de route
        // (vue 3D fermée pendant la préparation) — ne pas lancer.
        if (outcome === false) return;
        // Lancé ou enregistré entre-temps par un autre chemin : rien à faire.
        if (previewPlaybackState() !== 'idle') return;
    }
    clickStartAnimation();
}

function clickStartAnimation(){
    if (!hasAnimationData()) return;
    toggleButtonAnimationPauseAndRestart(true);
    // Vide la source vectorielle avant de démarrer l'animation
    pkg.startAnimation();
    showPauseStopButtons();
    updateControlBar();
}

function clickRecordAnimation(){
    if (!hasAnimationData()) return;
    // Vide la source vectorielle avant de démarrer l'animation.
    // false : rien n'a démarré (données absentes, enregistrement déjà en
    // cours) — les contrôles restent tels quels.
    if (pkg.recordAnimation() === false) return;
    showPauseStopButtons();
    // En mode enregistrement, la pause ferait un arrêt complet sans feedback
    // → on désactive le bouton Pause et on redirige vers Arrêter
    const btnPause = document.getElementById('btnPauseAnimation');
    if (btnPause) {
        btnPause.disabled = true;
        btnPause.title = pkg.t('Pause non disponible pendant l\'enregistrement - utilisez Arrêter');
    }
    updateControlBar();
}

// Exposé pour remise à zéro depuis mapgl.js
export function resetControlsToInitialState(){
    try {
        dbgUi('[UI] resetControlsToInitialState()');
        // Boutons principaux
        showStartRecordButtons();
        // Réactiver le bouton Pause (peut avoir été désactivé en mode enregistrement)
        const btnPause = document.getElementById('btnPauseAnimation');
        if (btnPause) { btnPause.disabled = false; btnPause.title = ''; }
        // Barre latérale
        updateControlBar();
        // Bouton plein écran (garde l'état courant visuel)
        updateFullscreenButtonAppearance && updateFullscreenButtonAppearance();
    } catch (e) {
        console.warn('resetControlsToInitialState error:', e);
    }
}

// on clique sur le bouton Pause/Restart
// on change le texte du bouton et une class qui sert d'indicateur
// si réinitialisation = true, c'est que l'on veut remettre le bouton dans son état d'origine 
// sans lancer startAnimation. Utilisé quand on clique sur Start ou Annuler
function toggleButtonAnimationPauseAndRestart(reinitialisation = false){
    const btnPauseAnimation = document.getElementById('btnPauseAnimation');
    if (!btnPauseAnimation) return;
    const icon = btnPauseAnimation.querySelector('i');
    const label = btnPauseAnimation.querySelector('.animation-pause-label');
    const pauseText = btnPauseAnimation.dataset.pauseText || 'Pause';
    const continueText = btnPauseAnimation.dataset.continueText || 'Continuer';

    if (btnPauseAnimation.classList.contains('pause') && !reinitialisation) {
        btnPauseAnimation.classList.remove('pause');
        btnPauseAnimation.classList.add('restart');
        if (label) label.textContent = continueText;
        if (icon) {
            icon.classList.remove('ti-player-pause');
            icon.classList.add('ti-player-play');
        }
        pkg.pauseAnimation(); // pause douce : stoppe l'interval sans vider la carte
    } else if (btnPauseAnimation.classList.contains('restart') || reinitialisation) {
        btnPauseAnimation.classList.remove('restart');
        btnPauseAnimation.classList.add('pause');
        if (label) label.textContent = pauseText;
        if (icon) {
            icon.classList.remove('ti-player-play');
            icon.classList.add('ti-player-pause');
        }
        if (!reinitialisation) {
            pkg.startAnimation("restart");
        }
    }

    // La classe du bouton vient de basculer : la pause reflétée suit.
    syncPlaybackPausedAttr();
    // Mettre à jour les contrôles
    updateControlBar();
}

// Barre de chronologie (timeline_bar.js) : état de la lecture, et pause /
// reprise par les mêmes chemins que les boutons pour que l'interface suive.
export function previewPlaybackState() {
    if (pkg.isRecordingActive?.()) return 'recording';
    if (isPlaybackIdle()) return 'idle';
    const btn = document.getElementById('btnPauseAnimation');
    return btn?.classList.contains('restart') ? 'paused' : 'playing';
}

export function setPreviewPaused(paused) {
    const state = previewPlaybackState();
    if ((paused && state === 'playing') || (!paused && state === 'paused')) {
        toggleButtonAnimationPauseAndRestart();
    }
}

// Espace sur la barre depuis le repos : l'aperçu se lance comme par le
// bouton Prévisualiser.
export function startPreviewPlayback() {
    if (previewPlaybackState() !== 'idle' || !hasAnimationData()) return false;
    clickStartAnimation();
    return previewPlaybackState() === 'playing';
}

// Bornes « Données » de l'animation (étendue des trouvailles, élargie aux
// événements des couches annexes affichées quand la case d'extension est
// cochée), celles que pose « Plage complète » : l'axe de la barre de
// chronologie les couvre — repères DNF/posées hors trouvailles compris.
export function getAnimationDateDefaults() {
    return animDataDefaults();
}

// Un saut depuis le repos ouvre l'aperçu, aussitôt mis en pause : la
// carte est alors prête à recevoir la date choisie.
export function startPausedPreview() {
    if (previewPlaybackState() !== 'idle' || !hasAnimationData()) return false;
    clickStartAnimation();
    if (previewPlaybackState() !== 'playing') return false;
    toggleButtonAnimationPauseAndRestart();
    return previewPlaybackState() === 'paused';
}

// Aperçu de l'animation pendant que l'onglet passe en arrière-plan : le
// navigateur y suspend le rendu (rAF), l'animation se fige… mais pas la
// musique, qui se retrouvait en avance au retour. L'aperçu est donc mis en
// pause comme par le bouton, et reprend au retour sur l'onglet — sauf si
// l'utilisateur l'avait déjà mis en pause lui-même. L'enregistrement a sa
// propre garde (cf. mapgl.js, C8).
let previewPausedByHiddenTab = false;
document.addEventListener('visibilitychange', () => {
    const btn = document.getElementById('btnPauseAnimation');
    const previewActive = () => !!btn && playbackUiState === 'running'
        && !!pkg.isAnimationInProgress?.() && !pkg.isRecordingActive?.();
    if (document.hidden) {
        if (!previewActive() || !btn.classList.contains('pause')) return;
        previewPausedByHiddenTab = true;
        toggleButtonAnimationPauseAndRestart();
    } else if (previewPausedByHiddenTab) {
        previewPausedByHiddenTab = false;
        if (previewActive() && btn.classList.contains('restart')) toggleButtonAnimationPauseAndRestart();
    }
});


// ---------------- TIMING DE L'ANIMATION ----------------
//
// Une seule source de vérité : buildTimingPlan (video_timing.mjs). L'UI, la
// prévisualisation, MediaRecorder et le mode Images partagent le même plan ;
// aucune durée n'est recalculée par une formule parallèle.
//
// Trois modes de rythme EXCLUSIFS (options.animation.rhythmMode) :
//   'rate'     — jours par seconde (champ éditable) ;
//   'duration' — durée finale de la vidéo en mm:ss (champ éditable) ;
//   'music'    — calé sur la durée du fichier audio sélectionné.
// Dans chaque mode, les deux autres valeurs sont des résultats calculés.
// Rythme et durée restent saisissables l'un comme l'autre : écrire dans un
// champ sélectionne son mode (editRhythmField). Seul 'music' les verrouille,
// la durée y étant imposée par le fichier.

// Préréglages de rythme par page (libellés assortis dans menu_animation.html) :
// des décennies de données en Évolution, une dizaine d'années sur Mes poses.
const RHYTHM_PRESETS = perPage({
    main: Object.freeze({ slow: 10, normal: 20, fast: 50 }),
    evolution: Object.freeze({ slow: 50, normal: 150, fast: 400 }),
    poses: Object.freeze({ slow: 20, normal: 40, fast: 100 }),
    // Parcours : quanta de temps écran par seconde (parcours_timeline.mjs,
    // 10 = vitesse naturelle), présentés comme ×0,5 / ×1 / ×2.
    parcours: Object.freeze({ slow: 5, normal: 10, fast: 20 }),
});

function rhythmMode() {
    return pkg.options?.animation?.rhythmMode || 'rate';
}

// Nombre de jours courant : dates d'animation si valides, sinon la valeur
// fournie par la dernière lecture de métadonnées BDD. Une plage inversée
// (fin < début) retourne NaN : rejetée par le plan, jamais masquée par un
// repli sur les métadonnées.
function currentDayCount() {
    const anim = pkg.options?.animation || {};
    if (anim.dateStart instanceof Date && anim.dateEnd instanceof Date) {
        if (anim.dateEnd < anim.dateStart) return NaN;
        return inclusiveDayCount(anim.dateStart, anim.dateEnd);
    }
    const meta = Math.floor(Number(pkg.metadata?.deltaDays));
    return Number.isFinite(meta) && meta > 0 ? meta : null;
}

function setTimingFieldValidity(input, feedbackId, ok, message) {
    if (input) {
        input.classList.toggle('is-invalid', !ok);
        input.setAttribute('aria-invalid', ok ? 'false' : 'true');
    }
    const fb = feedbackId ? document.getElementById(feedbackId) : null;
    if (fb) fb.textContent = ok ? '' : (message || '');
    return ok;
}

// Suivi « tête du trait » réellement actif : l'option est choisie ET les
// traits de déplacement sont activés — sinon le suivi retombe sur le mode
// par jour (même condition que effectiveCameraFollowMode côté mapgl.js).
function isCameraTrailMode() {
    return resolveCameraFollowMode(
        pkg.options?.animation?.cameraFollowMode,
        normalizeTrailOptions(pkg.options?.trail).enabled,
    ) === 'trail';
}

// Reflète le mode EFFECTIF, pas seulement la valeur du sélecteur : si
// « tête du trait » est demandé mais que le trajet est désactivé, le moteur
// retombe sur le suivi par jour et le réglage de dynamisme reste donc utile.
function syncCameraFollowControls() {
    const enabled = document.getElementById('switchCameraFollow')?.checked === true;
    // Préchargement des tuiles armé ici, et non au seul changement de
    // l'interrupteur : les fonds de carte sont construits avant que les
    // préférences enregistrées n'arrivent du serveur. Un utilisateur ayant
    // activé le suivi repartait donc sans préchargement au lancement suivant,
    // jusqu'à ce qu'il touche l'interrupteur.
    pkg.setCameraTilePreload?.(enabled);
    const target = document.getElementById('selectCameraTarget');
    const dynamism = document.getElementById('selectCameraDynamism');
    const trailRequested = target?.value === 'trail';
    if (target) target.disabled = !enabled;
    const trailActive = isCameraTrailMode();
    if (dynamism) dynamism.disabled = !enabled || trailActive;
    const returnHome = document.getElementById('cbCameraReturnHome');
    if (returnHome) returnHome.disabled = !enabled;
    // Comme le dynamisme : sans objet quand la caméra suit le stylo en continu.
    const preferHome = document.getElementById('cbCameraPreferHome');
    if (preferHome) preferHome.disabled = !enabled || trailActive;
    // Dynamisme grisé par la cible (et non par l'interrupteur) : le dire.
    const helpDynamism = document.getElementById('helpCameraDynamismTrail');
    if (helpDynamism) helpDynamism.hidden = !(enabled && trailActive);
    const helpDays = document.getElementById('helpCameraTargetDays');
    const helpTrail = document.getElementById('helpCameraTargetTrail');
    // Une seule aide à la fois, selon la cible DEMANDÉE ; le repli par jour
    // (trajet désactivé) est signalé à part, par l'avertissement.
    if (helpDays) helpDays.hidden = trailRequested;
    if (helpTrail) helpTrail.hidden = !trailRequested;
    const fallback = document.getElementById('cameraTrailFallbackWarning');
    if (fallback) fallback.hidden = !(enabled && trailRequested && !trailActive);
    // Pastille du sous-onglet : le suivi pèse sur la durée même onglet fermé.
    const tabDot = document.getElementById('cameraTabDot');
    if (tabDot) tabDot.hidden = !enabled;
}

// Recalcule le plan depuis l'état courant, répercute les valeurs dérivées
// (options.animation.timePerDay, record.totalTimeInMilliSec) et rafraîchit
// l'affichage (champs en lecture seule, synthèse, erreurs, avertissements,
// estimation de charge, état des boutons).
// Exportée : la carte la rappelle quand son cadrage change (basemaps.js), la
// durée des trajets du suivi de caméra dépendant de la vue de départ.
export function refreshTimingPlan({ save = true } = {}) {
    const animation = pkg.options?.animation;
    if (!animation) return;
    // Plage de dates éventuellement changée : la barre de chronologie suit.
    pkg.refreshTimelineBar?.();
    const mode = rhythmMode();
    const dayCount = currentDayCount();

    // 1. Valider les entrées du mode actif — jamais de correction silencieuse :
    // une valeur refusée laisse le champ affiché tel quel avec une explication.
    let rhythm = null;
    let fieldsValid = true;
    if (mode === 'rate') {
        const p = parseBoundedNumber(inputDaysPerSecond?.value, TIMING_LIMITS.daysPerSecond);
        fieldsValid = setTimingFieldValidity(
            inputDaysPerSecond, 'feedbackDaysPerSecond', p.ok,
            timingErrorText('daysPerSecond', p));
        if (p.ok) {
            animation.daysPerSecond = p.value;
            rhythm = { mode: 'rate', daysPerSecond: p.value };
        }
        setTimingFieldValidity(inputTotalDuration, 'feedbackTotalDuration', true);
    } else if (mode === 'duration') {
        const p = parseDurationText(inputTotalDuration?.value ?? '');
        const bounded = p.ok
            ? (p.value <= TIMING_LIMITS.totalDurationSeconds.max * 1000
                ? p : { ok: false, reason: 'out-of-range', value: p.value })
            : p;
        fieldsValid = setTimingFieldValidity(
            inputTotalDuration, 'feedbackTotalDuration', bounded.ok,
            timingErrorText('totalDuration', bounded));
        if (bounded.ok) {
            animation.totalDurationSeconds = bounded.value / 1000;
            rhythm = { mode: 'duration', totalDurationMs: bounded.value };
        }
        setTimingFieldValidity(inputDaysPerSecond, 'feedbackDaysPerSecond', true);
    } else { // music
        if (Number.isFinite(musicDurationMs) && musicDurationMs > 0) {
            rhythm = { mode: 'music', musicDurationMs };
        } else {
            // Le mode exige un fichier lu : plan construit quand même (le
            // module retourne l'erreur 'musicDuration' affichée plus bas).
            rhythm = { mode: 'music', musicDurationMs: NaN };
            fieldsValid = false;
        }
        setTimingFieldValidity(inputDaysPerSecond, 'feedbackDaysPerSecond', true);
        setTimingFieldValidity(inputTotalDuration, 'feedbackTotalDuration', true);
    }

    // Temps additionnel : commun aux trois modes.
    const extraP = parseBoundedNumber(inputExtraEndTime?.value, TIMING_LIMITS.extraEndSeconds, { allowZero: true });
    fieldsValid = setTimingFieldValidity(
        inputExtraEndTime, 'feedbackExtraEndTime', extraP.ok,
        timingErrorText('extraEnd', extraP)) && fieldsValid;
    if (extraP.ok) animation.extraEndSeconds = extraP.value;

    // Durée du flash (réglage de thème, onglet Style > Flash ; sa valeur est
    // aussi lue ici pour le plan de timing et le miroir flash_duration_ms).
    const flashP = parseBoundedNumber(inputTimeFlash?.value, { min: 100, max: 10000 });
    fieldsValid = setTimingFieldValidity(
        inputTimeFlash, 'feedbackTimeFlash', flashP.ok || inputTimeFlash === null,
        timingErrorText('flashDuration', flashP)) && fieldsValid;
    if (flashP.ok) pkg.options.flash.duration = flashP.value;

    // Durée max. du tracé d'une étape des traits de déplacement (même logique).
    const inputTimeTrail = document.getElementById('inputTimeTrail');
    if (inputTimeTrail) {
        const [min, max] = TRAIL_DURATION_RANGE;
        const trailP = parseBoundedNumber(inputTimeTrail.value, { min, max });
        fieldsValid = setTimingFieldValidity(
            inputTimeTrail, 'feedbackTimeTrail', trailP.ok,
            timingErrorText('trailDuration', trailP)) && fieldsValid;
        if (trailP.ok) {
            pkg.options.trail = pkg.options.trail || {};
            pkg.options.trail.duration = trailP.value;
        }
    }

    // Pas de timeline (jours sans trouvaille regroupés) : reposés plus bas
    // seulement si la durée imposée l'exige. Effacés d'abord : les estimations
    // de caméra et le moteur les lisent dans options.animation.
    animation.daySteps = null;

    // Suivi de caméra : les trajets sont simulés depuis la vue courante, pour
    // que leur durée entre dans le plan au lieu de s'y ajouter par surprise.
    // En mode « tête du trait » il n'y a pas de trajets à simuler (mouvement
    // continu) — estimateCameraTravel renvoie alors null. Le retour au cadrage
    // de départ (0 si décoché ou si la caméra ne quitte pas ce cadrage) est
    // tiré de la même simulation. Réestimés quand les pas changent.
    let cameraTravel = null;
    let cameraReturnMs = 0;
    const estimateCamera = () => {
        cameraTravel = animation.cameraFollow === true ? pkg.estimateCameraTravel?.() : null;
        cameraReturnMs = animation.cameraFollow === true ? (pkg.estimateCameraReturnMs?.() || 0) : 0;
    };
    estimateCamera();

    // 2. Plan de timing partagé (aperçu, MediaRecorder, Images), pour `days`
    // unités de timeline (jours, ou pas) et des pauses de dates données.
    const makePlan = (days, cameraHoldMs = 0) => buildTimingPlan({
        dayCount: days ?? undefined,
        startDate: animation.dateStart,
        endDate: animation.dateEnd,
        rhythm: rhythm || { mode: 'rate', daysPerSecond: animation.daysPerSecond || TIMING_LIMITS.daysPerSecond.fallback },
        fps: pkg.options.record?.fps,
        flashMode: pkg.effectiveFlashMode ? pkg.effectiveFlashMode() : pkg.options.flash?.mode,
        flashDurationMs: Number(pkg.options.flash?.duration) || 0,
        tailFreezeMs: pkg.options.record?.mediaRecorder?.tailFreezeMs,
        extraEndSeconds: extraP.ok ? extraP.value : (Number(animation.extraEndSeconds) || 0),
        // Mode Évolution : plusieurs jours peuvent partager une image, sinon
        // vingt ans de données imposeraient cinq minutes de vidéo au minimum.
        allowMultipleDaysPerFrame: isLifecyclePage(),
        cameraTravelMs: cameraTravel ? cameraTravel.totalMs : undefined,
        cameraJourneyCount: cameraTravel ? cameraTravel.journeyCount : 0,
        // Pré-roll du mode piste : durée vidéo du trajet du jour 0, jouée en
        // tête de l'animation (0 quand il n'y en a pas). Sans effet hors mode
        // piste — le plan l'ignore alors (cf. video_timing.mjs).
        cameraLeadMs: cameraTravel ? (cameraTravel.leadMs || 0) : 0,
        // Pauses de dates planifiées (holds), cf. planWithHolds.
        cameraHoldMs,
        cameraReturnMs,
        // Piste de caméra (défaut) : les trajets se superposent à l'affichage
        // des dates. cameraTrack:false revient au mode réactif, où les dates
        // sont en pause pendant chaque déplacement. Suivi « tête du trait » :
        // mouvement continu — jamais de pause non plus.
        cameraOverlap: animation.cameraTrack !== false || isCameraTrailMode(),
    });

    // Mode piste : les trajets qui ne peuvent pas arriver avant l'affichage de
    // leur jour mettent les dates en pause (holds). En rythme libre la durée
    // annoncée s'allonge d'autant, en durée imposée ce temps est retranché des
    // dates (le moteur refait le même calcul dans prepareCameraPacing).
    //
    // Rythme libre : le mode 'rate', mais aussi une durée imposée intenable
    // (plan au minimum, sans budget) — le moteur joue alors le rythme minimum,
    // pauses ajoutées : elles s'estiment au rythme du plan. Les omettre donnait
    // une vidéo de 4:41 annoncée 3:24 sur 16 ans de données.
    const cameraHolds = animation.cameraFollow === true && !isCameraTrailMode()
        && typeof pkg.estimateCameraTrackHold === 'function';
    const estimateHolds = (p) => {
        if (!p.cameraOverlap || !cameraHolds) return null;
        const free = rhythmMode() === 'rate' || !Number.isFinite(p.cameraTimeBudgetMs);
        return pkg.estimateCameraTrackHold(
            free ? p.timePerDayMs : null,
            // Le retour final est réservé avant le partage dates/pauses,
            // comme dans prepareCameraPacing.
            { budgetMs: free ? undefined : Math.max(1, p.cameraTimeBudgetMs - p.cameraReturnMs) },
        );
    };
    // Deux passes au plus : des pauses qui ne tiennent pas dans la durée
    // imposée la rendent intenable (video_timing.mjs) — le plan passe au
    // minimum, où elles se recalculent au rythme minimum.
    const planWithHolds = (days) => {
        let p = makePlan(days);
        for (let pass = 0; pass < 2; pass++) {
            const hold = estimateHolds(p);
            if (!hold || !(hold.holdTotalMs > 0)) break;
            const budgeted = Number.isFinite(p.cameraTimeBudgetMs);
            p = makePlan(days, hold.holdTotalMs);
            p.cameraHoldCount = hold.holdCount;
            if (Number.isFinite(p.cameraTimeBudgetMs) === budgeted) break;
        }
        return p;
    };

    // Durée imposée intenable : un jour de trouvailles garde toujours au moins
    // une image, mais les jours sans trouvaille peuvent partager la leur
    // (day_steps.mjs) — assez de pas regroupés pour que dates, approche,
    // pauses et retour de la caméra tiennent dans la durée demandée. Chaque
    // essai se mesure avec ses pauses (plus de regroupement = fenêtres de
    // trajet plus courtes = plus de pauses) ; le dépassement restant est
    // retiré en pas à l'essai suivant. Si même tous les jours vides
    // regroupés ne suffisent pas, le plan le plus court est gardé.
    const planWithDaySteps = (clamped) => {
        const events = pkg.animationDayEventFlags?.();
        if (!events || events.dayCount !== clamped.dayCount) return null;
        const frameMs = 1000 / clamped.fps;
        // Point de départ : le temps que laissent approche, pauses (estimées à
        // une image par jour) et retour. Sans les pauses, une plage dont les
        // dates seules tiennent — seules les pauses débordent — semblait ne
        // rien avoir à regrouper : le plan restait au minimum (30 jours/s à
        // 30 i/s), alors qu'un rythme plus rapide tenait la musique.
        let maxSteps = Math.min(events.dayCount - 1, Math.floor((clamped.requestedTotalDurationMs
            - clamped.endHoldMs - clamped.extraEndMs - clamped.cameraLeadMs - clamped.cameraHoldMs
            - clamped.cameraReturnMs) / frameMs));
        let best = null;
        for (let attempt = 0; attempt < 12; attempt++) {
            const steps = buildDaySteps(events.flags, Math.max(1, maxSteps));
            if (!steps) break;
            animation.daySteps = {
                startDayNumber: events.startDayNumber,
                dayCount: events.dayCount,
                stepEnds: steps.stepEnds,
            };
            estimateCamera();
            const p = planWithHolds(steps.stepCount);
            best = { plan: p, steps };
            if (!p.clampedToMinimum || steps.stepCount <= steps.eventDays) break;
            const overflowSteps = Math.ceil((p.totalDurationMs - p.requestedTotalDurationMs) / frameMs);
            maxSteps = steps.stepCount - Math.max(1, overflowSteps);
        }
        if (!best) {
            animation.daySteps = null;
            estimateCamera();
            return null;
        }
        // Le plan compte des pas ; la synthèse et le champ jours/s parlent
        // en jours (rythme moyen sur la plage).
        const p = best.plan;
        p.stepCount = best.steps.stepCount;
        p.dayCount = events.dayCount;
        const datesMs = p.timePerDayMs * p.stepCount;
        p.daysPerSecond = datesMs > 0 ? p.dayCount * 1000 / datesMs : NaN;
        return p;
    };

    let plan = planWithHolds(dayCount);
    if (plan.valid && plan.clampedToMinimum && rhythmMode() !== 'rate' && !isLifecyclePage()) {
        plan = planWithDaySteps(plan) || plan;
    }
    lastTimingPlan = plan;
    // « Garder la fin du morceau » : le départ suit la durée de la vidéo,
    // qui vient de changer peut-être.
    applyMusicStart(plan);

    if (plan.valid && Number.isFinite(plan.timePerDayMs)) {
        // Valeur canonique consommée par le moteur d'animation et les deux
        // pipelines d'enregistrement : toujours issue du plan.
        animation.timePerDay = plan.timePerDayMs;
        // Rythme recalculé : les modules qui en dépendent hors du moteur
        // (durée et densité des pseudos, poses_names_ui.js) se resynchronisent.
        document.dispatchEvent(new CustomEvent('mygcflow:timing-plan', { detail: { timePerDayMs: plan.timePerDayMs } }));
        pkg.options.record.totalTimeInMilliSec = plan.totalDurationMs;
        pkg.options.record.automaticEndHoldMs = plan.endHoldMs;
        // Durée imposée avec suivi de caméra : le moteur tient cette durée
        // d'animation, trajets compris (mapgl.js, prepareCameraPacing).
        animation.cameraTimeBudgetMs = Number.isFinite(plan.cameraTimeBudgetMs) ? plan.cameraTimeBudgetMs : null;
        // Pré-roll « piste » (ms vidéo, déjà nul hors mode piste) : conservé
        // pour l'estimation d'images d'updateInfosForPictures (utils.js).
        animation.cameraLeadMs = plan.cameraLeadMs || 0;
        // Pauses de dates planifiées du mode piste (idem : ms vidéo, 0 sinon).
        animation.cameraHoldMs = plan.cameraHoldMs || 0;
        // Retour au cadrage de départ (ms vidéo) : même usage, plus la durée
        // théorique de la capture rapide (computeTotalAnimationMs, mapgl.js).
        animation.cameraReturnMs = plan.cameraReturnMs || 0;
    }

    // 3. Rendu : champs en lecture seule + synthèse + messages.
    syncRhythmControls(plan);
    renderTimingSummary(plan);
    renderTimingMessages(plan, fieldsValid);
    updateMusicSyncUi(plan);
    renderLoadEstimate(plan);
    updateExportSummary();

    timingInputsValid = fieldsValid && plan.valid;
    updateDataAvailabilityUI();
    pkg.updateInfosForPictures();
    // Mode Évolution : la carte au repos montre l'état à la date de fin.
    if (isLifecyclePage()) lifecycleEngine()?.refreshRest?.();
    if (save) saveAnimationSettings();
}

function timingErrorText(kind, parsed) {
    if (!parsed || parsed.ok) return '';
    switch (parsed.reason) {
        case 'empty': return t('Valeur requise.');
        case 'not-a-number': case 'format': return kind === 'totalDuration'
            ? t('Format attendu : mm:ss (ex. 4:55).')
            : t('Nombre attendu.');
        case 'non-positive': return t('La valeur doit être strictement positive.');
        case 'out-of-range':
            if (kind === 'daysPerSecond') return t('Entre ${min} et ${max} jours/s.', TIMING_LIMITS.daysPerSecond);
            if (kind === 'extraEnd') return t('Entre ${min} et ${max} s.', TIMING_LIMITS.extraEndSeconds);
            if (kind === 'totalDuration') return t('Maximum ${max} s.', { max: TIMING_LIMITS.totalDurationSeconds.max });
            if (kind === 'flashDuration' || kind === 'trailDuration') return t('Entre 100 et 10000 ms.');
            return t('Hors limites.');
        default: return t('Valeur invalide.');
    }
}

// Marque un champ de tempo comme pilote (mis en avant) ou résultat calculé.
function markRhythmField(input, driving) {
    const field = input.closest('.rhythm-field');
    if (!field) return;
    field.classList.toggle('is-driving', driving);
    field.classList.toggle('is-computed', !driving);
}

// Aligne boutons et champs de tempo sur le mode actif : son champ est mis en
// avant, l'autre affiche le résultat calculé. Les deux restent saisissables,
// sauf en mode musique (lecture seule).
function syncRhythmControls(plan) {
    const mode = rhythmMode();
    const locked = mode === 'music';
    for (const [id, m] of [['rhythmModeRate', 'rate'], ['rhythmModeDuration', 'duration'], ['rhythmModeMusic', 'music']]) {
        const radio = document.getElementById(id);
        if (radio) radio.checked = (m === mode);
    }
    if (inputDaysPerSecond) {
        inputDaysPerSecond.readOnly = locked;
        markRhythmField(inputDaysPerSecond, mode === 'rate');
        if (mode !== 'rate' && plan?.valid && Number.isFinite(plan.daysPerSecond)) {
            inputDaysPerSecond.value = String(Number(plan.daysPerSecond.toFixed(2)));
        } else if (mode === 'rate' && document.activeElement !== inputDaysPerSecond) {
            const v = Number(pkg.options.animation.daysPerSecond);
            if (Number.isFinite(v)) inputDaysPerSecond.value = String(v);
        }
    }
    if (inputTotalDuration) {
        inputTotalDuration.readOnly = locked;
        markRhythmField(inputTotalDuration, mode === 'duration');
        if (mode !== 'duration' && plan?.valid) {
            inputTotalDuration.value = formatMmSs(plan.totalDurationMs);
        } else if (mode === 'duration' && document.activeElement !== inputTotalDuration) {
            const v = Number(pkg.options.animation.totalDurationSeconds);
            if (Number.isFinite(v)) inputTotalDuration.value = formatMmSs(v * 1000);
        }
    }
    if (selectRhythmPreset) {
        // Rythme affiché : hors mode jours/seconde, c'est le résultat calculé
        // (arrondi comme dans le champ), pas le dernier rythme saisi.
        const dps = mode === 'rate'
            ? Number(pkg.options.animation.daysPerSecond)
            : (plan?.valid ? Number(Number(plan.daysPerSecond).toFixed(2)) : NaN);
        const match = Object.entries(RHYTHM_PRESETS).find(([, v]) => Math.abs(v - dps) < 1e-9);
        selectRhythmPreset.value = match ? match[0] : 'custom';
    }
}

// Synthèse lisible : « 5 841 jours · 20 jours/s · animation 4:52 · fin 3 s ·
// vidéo 4:55 · 8 852 images » + décomposition en 3 parties distinctes.
function renderTimingSummary(plan) {
    const summary = document.getElementById('timingSummary');
    const baseEl = document.getElementById('spanBaseTime');
    const holdEl = document.getElementById('spanAutomaticHold');
    const extraEl = document.getElementById('spanExtraTime');
    const totalEl = document.getElementById('spanTotalTime');
    if (!plan?.valid) {
        if (summary) summary.textContent = '';
        if (baseEl) baseEl.textContent = '—';
        if (holdEl) holdEl.textContent = '—';
        if (extraEl) extraEl.textContent = '—';
        if (totalEl) totalEl.textContent = '—';
        return;
    }
    if (summary) {
        // Trajets simulés : la durée affichée les comprend. Sans simulation
        // (données absentes), elle ne reste qu'un minimum.
        const cameraTravelKnown = Number.isFinite(plan.cameraTravelMs);
        // Mode piste : la durée est exacte même sans simulation connue — les
        // trajets se jouent pendant les dates, rien ne s'ajoute. Mode « tête
        // du trait » : mouvement continu, pas de trajets à ajouter non plus.
        const cameraAddsTravel = pkg.options.animation?.cameraFollow === true && !cameraTravelKnown
            && !plan.cameraOverlap && !isCameraTrailMode();
        // Page dont les « jours » moteur ne sont pas des jours (Parcours :
        // quanta de 100 ms) : ses propres unités, et rien de ce qui suit ne
        // parle de jours.
        const units = lifecycleEngine()?.timingUnits?.() || null;
        const parts = [
            ...(units || [
                t('${n} jours', { n: plan.dayCount }),
                t('${n} jours/s', { n: Number(plan.daysPerSecond.toFixed(2)) }),
            ]),
            cameraAddsTravel
                ? t('animation minimale ${d}', { d: formatMmSs(plan.animationMs) })
                : t('animation ${d}', { d: formatMmSs(plan.animationMs) }),
            t('fin ${d}', { d: formatDurationHuman(plan.endHoldMs) }),
        ];
        if (cameraTravelKnown && plan.cameraTravelMs > 0) {
            parts.splice(3, 0, t('dont trajets de caméra ${d}', { d: formatDurationHuman(plan.cameraTravelMs) }));
        }
        // Pré-roll « piste » : l'approche caméra du jour 0 est jouée en tête
        // d'animation — mention discrète, la durée annoncée l'inclut déjà.
        if (plan.cameraLeadMs > 0) {
            parts.splice(cameraTravelKnown && plan.cameraTravelMs > 0 ? 4 : 3, 0,
                t('dont approche caméra ${d}', { d: formatDurationHuman(plan.cameraLeadMs) }));
        }
        // Pauses de dates planifiées (holds) : la durée annoncée les inclut.
        if (plan.cameraHoldMs > 0) {
            parts.splice(cameraTravelKnown && plan.cameraTravelMs > 0 ? 4 : 3, 0,
                t('dont pauses caméra ${d}', { d: formatDurationHuman(plan.cameraHoldMs) }));
        }
        // Retour au cadrage de départ : joué après la dernière date, la durée
        // annoncée l'inclut. Inséré juste avant « fin … ».
        if (plan.cameraReturnMs > 0) {
            parts.splice(parts.length - 1, 0,
                t('dont retour caméra ${d}', { d: formatDurationHuman(plan.cameraReturnMs) }));
        }
        if (plan.extraEndMs > 0) parts.push(t('+ ${d} additionnel', { d: formatDurationHuman(plan.extraEndMs) }));
        parts.push(cameraAddsTravel
            ? t('vidéo minimale ${d}', { d: formatMmSs(plan.totalDurationMs) })
            : t('vidéo ${d}', { d: formatMmSs(plan.totalDurationMs) }));
        parts.push(cameraAddsTravel
            ? t('${n} images minimum', { n: plan.totalFrameCount })
            : t('${n} images', { n: plan.totalFrameCount }));
        if (!units && plan.framesPerDayAverage > 0 && plan.framesPerDayAverage < 1) {
            parts.push(t('≈ ${n} jours par image', { n: Number((1 / plan.framesPerDayAverage).toFixed(1)) }));
        }
        // Durée imposée tenue en regroupant des jours sans trouvaille.
        if (!units && plan.stepCount < plan.dayCount) {
            const merged = plan.dayCount - plan.stepCount;
            parts.push(merged > 1
                ? t('${n} jours sans trouvaille regroupés', { n: merged })
                : t('${n} jour sans trouvaille regroupé', { n: merged }));
        }
        summary.textContent = parts.join(' · ');
    }
    if (baseEl) baseEl.textContent = formatDurationHuman(plan.animationMs);
    if (holdEl) holdEl.textContent = formatDurationHuman(plan.endHoldMs);
    if (extraEl) extraEl.textContent = formatDurationHuman(plan.extraEndMs);
    if (totalEl) totalEl.textContent = formatDurationHuman(plan.totalDurationMs);
}

// Récapitulatif affiché en tête de l'onglet « Export vidéo » : durée estimée,
// mode, définition, musique et destination — ce que l'utilisateur relit avant
// de cliquer Exporter. Mis à jour par refreshTimingPlan, donc à chaque
// changement de réglage (tout passe par changeRecordValues → refreshTimingPlan).
function updateExportSummary() {
    const el = document.getElementById('exportSummary');
    if (!el) return;

    const record = pkg.options?.record || {};

    const totalMs = lastTimingPlan?.valid ? lastTimingPlan.totalDurationMs : null;
    const parts = [t('Vidéo ~${d}', { d: Number.isFinite(totalMs) ? formatMmSs(totalMs) : '—' })];

    // Mode effectif, pas le choix latent : en vue 3D (rendu image par image
    // imposé), le résumé reflète ce que l'export fera réellement.
    if (forcedImageCapture()) {
        const imagesText = selectRecordMode?.querySelector('option[value="images"]')?.textContent?.trim();
        // Hors du template literal : pybabel n'extrait pas un t() qui y est
        // imbriqué. « Vue 3D » existe déjà pour la bascule.
        const view3dText = t('Vue 3D');
        parts.push(imagesText ? `${imagesText} (${view3dText})` : t('Rendu image par image'));
    } else {
        const modeText = selectRecordMode?.selectedOptions?.[0]?.textContent?.trim();
        if (modeText) parts.push(modeText);
    }
    const resText = selectRecordResolution?.selectedOptions?.[0]?.textContent?.trim();
    if (resText) parts.push(resText);
    parts.push(
        (cbRecordAudioEnable?.checked && musicTrack.hasFile())
            ? t('musique incluse')
            : t('sans musique'));

    // Les deux modes écrivent dans le même dossier (celui par défaut, ou celui
    // choisi plus bas) ; une copie ailleurs se fait depuis l'écran de fin.
    parts.push(t('destination : ${d}', { d: pkg.customVideoFolder?.() || t('dossier Vidéos') }));

    el.textContent = parts.join(' · ');
    updateRecordFileNameHint();
    updateExportDiagnostic();
}

// Diagnostic de qualité affiché avant l'export d'un survol 3D. Il ne prédit
// pas l'avenir — les tuiles de chaque pose seront attendues pendant la capture
// — mais signale avant de partir pour un long export ce qui est déjà connu :
// service de tuiles en erreur, trajectoire dégradée, résolution plafonnée,
// trajets estimés et altitudes inconnues.
let exportDiagnosticTimer = null;

function exportDiagnosticIcon(status) {
    return {
        ok: 'ti-check text-success',
        pending: 'ti-loader-2 text-info',
        warning: 'ti-alert-triangle text-warning',
        error: 'ti-alert-circle text-danger',
        disabled: 'ti-minus text-muted',
    }[status] || 'ti-help text-muted';
}

function exportDiagnosticItemText(item, raw, resolution) {
    const size = resolution ? `${resolution.width}×${resolution.height}` : '';
    if (item.key === 'basemap') {
        if (item.status === 'ok') return t('Fond de carte disponible');
        if (item.status === 'pending') return t('Fond de carte en cours de chargement');
        return t('Fond de carte indisponible — l’export risque d’échouer');
    }
    if (item.key === 'terrain') {
        if (item.status === 'disabled') return t('Relief désactivé');
        if (item.status === 'ok') return t('Relief disponible');
        if (item.status === 'pending') return t('Relief en cours de chargement');
        return t('Relief indisponible — l’export risque d’échouer');
    }
    if (item.key === 'trajectory') {
        if (item.status === 'ok') return t('Trajectoire calculée');
        if (item.status === 'pending') return t('Trajectoire en cours de calcul');
        if (raw?.elevations?.error) return t('Altitudes indisponibles — trajectoire en mode dégradé');
        if (raw?.trajectory?.error) return t('Relief derrière la caméra indisponible — trajectoire moins protégée');
        return t('Trajectoire encore incertaine');
    }
    if (item.key === 'resolution') {
        if (item.status === 'ok') return t('Résolution compatible (${size})', { size });
        if (item.status === 'warning') return t('Résolution plafonnée à ${size}', { size });
        return t('Résolution en cours d’estimation');
    }
    return '';
}

function exportDiagnosticWarningText(warning) {
    if (warning.key === 'estimated') {
        return warning.count === 1
            ? t('1 trajet est estimé')
            : t('${n} trajets sont estimés', { n: warning.count });
    }
    if (warning.key === 'elevations') {
        return warning.count === 1
            ? t('1 altitude est inconnue')
            : t('${n} altitudes sont inconnues', { n: warning.count });
    }
    return '';
}

function updateExportDiagnostic() {
    clearTimeout(exportDiagnosticTimer);
    exportDiagnosticTimer = null;
    const box = document.getElementById('parcours3dExportDiagnostic');
    if (!box) return;
    const raw = forcedImageCapture() ? lifecycleEngine()?.exportDiagnostic?.() : null;
    const list = box.querySelector('.parcours3d-export-diagnostic-list');
    if (!raw || !list) {
        box.hidden = true;
        if (list) list.replaceChildren();
        return;
    }

    const resolution = plannedCaptureOutput();
    const diagnostic = buildExportDiagnostic({
        basemapMissing: raw.basemap?.missing,
        basemapErrored: raw.basemap?.errored,
        terrainEnabled: raw.terrain?.enabled,
        terrainMissing: raw.terrain?.missing,
        terrainErrored: raw.terrain?.errored,
        elevationLoading: raw.elevations?.loading,
        elevationError: raw.elevations?.error,
        unknownElevations: raw.elevations?.unknown,
        trajectoryReady: raw.trajectory?.ready,
        trajectoryPending: raw.trajectory?.pending,
        trajectoryError: raw.trajectory?.error,
        resolution,
        estimatedLegs: raw.estimatedLegs,
    });

    const rows = [];
    for (const item of diagnostic.items) {
        rows.push({ status: item.status, text: exportDiagnosticItemText(item, raw, resolution) });
    }
    for (const warning of diagnostic.warnings) {
        rows.push({ status: 'warning', text: exportDiagnosticWarningText(warning) });
    }
    // Synthèse alignée sur les contrôles eux-mêmes : avant, elle ne tenait
    // compte que des avertissements informatifs — une résolution plafonnée
    // ou une trajectoire encore en calcul pouvait s'y afficher au-dessus
    // d'un « Aucun problème détecté » contradictoire (constat de revue).
    rows.push({
        error: { status: 'error', text: t('Des erreurs peuvent faire échouer l’export.') },
        pending: { status: 'pending', text: t('Vérification du survol en cours…') },
        warning: { status: 'warning', text: t('L’export est possible avec certaines limitations.') },
        ok: { status: 'ok', text: t('Aucun problème détecté avant l’export.') },
    }[diagnostic.summary]);

    list.replaceChildren(...rows.filter((row) => row.text).map((row) => {
        const li = document.createElement('li');
        li.className = 'd-flex align-items-start gap-2 mb-1';
        const icon = document.createElement('i');
        icon.className = `ti ${exportDiagnosticIcon(row.status)} flex-shrink-0 mt-1`;
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = row.text;
        li.append(icon, text);
        return li;
    }));
    box.classList.toggle('alert-danger', diagnostic.summary === 'error');
    box.classList.toggle('alert-info', diagnostic.summary === 'pending');
    box.classList.toggle('alert-warning', diagnostic.summary === 'warning');
    box.classList.toggle('alert-secondary', diagnostic.summary === 'ok');
    box.hidden = false;

    // Les tuiles et les calculs finissent de manière asynchrone : tant que
    // l'onglet reste ouvert, le bilan suit leur arrivée sans surcharger la carte.
    const pane = document.getElementById('recordingConfigPane');
    if (pane?.classList.contains('active') && forcedImageCapture()) {
        exportDiagnosticTimer = setTimeout(updateExportDiagnostic, 1500);
    }
}

// Le dossier des vidéos se choisit hors du formulaire (video_folder.js).
window.addEventListener('mygcflow:video-folder-changed', () => updateExportSummary());

// Nom de base des vidéos produites : la saisie de l'onglet Export, sinon le nom
// du thème actif. Le serveur le nettoie, l'horodate et pose l'extension
// (capture.video_output_path) ; vide, il retombe sur « mygcflow ».
export function recordingFileBaseName() {
    const typed = (pkg.options?.record?.fileName || '').trim();
    if (typed) return typed;
    return (window.profileManager?.currentProfile?.name || '').trim();
}

// Aperçu du nom que portera la prochaine vidéo. Reproduit le nettoyage du
// serveur (ASCII sans espace) pour que l'exemple soit celui du fichier réel.
function updateRecordFileNameHint() {
    if (!inputRecordFileName) return;
    const themeName = (window.profileManager?.currentProfile?.name || '').trim();
    inputRecordFileName.placeholder = themeName || 'mygcflow';
    const help = document.getElementById('recordFileNameHelp');
    if (!help) return;
    const base = recordingFileBaseName()
        .normalize('NFKD').replace(/[^\x00-\x7F]/g, '')
        .trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_.-]/g, '')
        .replace(/_{2,}/g, '_').replace(/^[._-]+|[._-]+$/g, '') || 'mygcflow';
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const name = `${base}_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}h${pad(now.getMinutes())}.mp4`;
    const example = t('Exemple : ${name}', { name });
    help.textContent = (pkg.options?.record?.fileName || '').trim()
        ? example
        : t('Vide : nom du thème actif.') + ' ' + example;
}

// Un message par ligne dans une zone d'alerte ; zone masquée si elle est vide.
// append : ajoute aux lignes déjà affichées au lieu de les remplacer.
function renderMessageLines(box, lines, { append = false } = {}) {
    if (!box) return;
    if (!append) box.replaceChildren();
    for (const line of lines) {
        const row = document.createElement('div');
        if (box.childElementCount) row.className = 'mt-1';
        row.textContent = line;
        box.appendChild(row);
    }
    box.style.display = box.childElementCount ? '' : 'none';
}

// Erreurs bloquantes (boutons désactivés) et avertissements (plan appliqué
// mais limité) : deux zones séparées pour ne pas les confondre. Les
// avertissements du suivi de caméra vont dans sa propre section.
function renderTimingMessages(plan, fieldsValid) {
    const errBox = document.getElementById('timingErrors');
    const warnBox = document.getElementById('timingWarnings');
    const cameraBox = document.getElementById('cameraTimingWarnings');
    const errors = [];
    if (plan) {
        for (const e of plan.errors) {
            if (e === 'range') errors.push(t('La plage de dates est invalide ou vide.'));
            else if (e === 'musicDuration') errors.push(t('Sélectionnez un fichier audio pour le mode « Sur la musique ».'));
            // Les erreurs de champs (daysPerSecond/totalDuration/extraEnd) sont
            // déjà affichées sous le champ concerné — pas de doublon ici.
        }
        if (!plan.errors.length && !fieldsValid && isMusicLocked()) {
            errors.push(t('En attente de la lecture de la durée de la musique.'));
        }
    }
    renderMessageLines(errBox, errors);
    const warnings = [];
    if (plan?.warnings) {
        for (const w of plan.warnings) {
            if (w.type === 'minimum-total') {
                warnings.push(t('Durée demandée (${req}) trop courte pour afficher chaque jour (minimum ${min}) : ${app} appliquée.', {
                    req: formatDurationHuman(w.requestedMs),
                    min: formatDurationHuman(w.minimumMs),
                    app: formatDurationHuman(w.appliedMs),
                }));
            }
            // 'music-shorter-than-minimum' est rendu dans la zone d'état
            // musicSyncStatus (plus précise) — pas de doublon.
        }
    }
    const cameraWarnings = [];
    // Ces trois avertissements décrivent le mode réactif (dates en pause à
    // chaque déplacement) : hors sujet en mode piste — les trajets y restent
    // annoncés via cameraTravelMs et leurs pauses planifiées via le message
    // « holds » plus bas. En mode « tête du trait » non plus : la caméra
    // glisse en continu, sans trajets.
    if (plan?.valid && pkg.options.animation?.cameraFollow === true && !plan.cameraOverlap && !isCameraTrailMode()) {
        const compressed = plan.warnings.find((w) => w.type === 'camera-travel-compressed');
        if (!Number.isFinite(plan.cameraTravelMs)) {
            cameraWarnings.push(t('Le suivi de caméra met les dates en pause pendant chaque déplacement. La durée et le nombre d\'images affichés sont des minimums ; le résultat sera plus long et peut dépasser la durée de la musique.'));
        } else if (compressed) {
            cameraWarnings.push(t('Les trajets de caméra dureraient ${travel}, trop pour la durée demandée : ils sont accélérés pour tenir en ${applied}. Pour des déplacements plus posés, baissez le dynamisme ou allongez la vidéo.', {
                travel: formatDurationHuman(compressed.travelMs),
                applied: formatDurationHuman(compressed.appliedMs),
            }));
        } else if (rhythmMode() === 'rate' && plan.cameraTravelMs > 0) {
            cameraWarnings.push(t('Le suivi de caméra met les dates en pause pendant chaque déplacement : depuis ce cadrage, ${n} trajets ajoutent environ ${d} à la vidéo. Pour tenir une durée précise, choisissez « Par durée » ou « Sur la musique ».', {
                n: plan.cameraJourneyCount,
                d: formatDurationHuman(plan.cameraTravelMs),
            }));
        }
    }
    // Mode piste : les trajets qui ne tiennent pas dans leur fenêtre mettent
    // les dates en pause (holds) — mesurés dans refreshTimingPlan via
    // estimateCameraTrackHold et déjà inclus dans la durée annoncée. Info,
    // pas alarme : chaque jour est cadré à son affichage.
    if (plan?.valid && pkg.options.animation?.cameraFollow === true && plan.cameraOverlap
        && plan.cameraHoldMs > 0) {
        cameraWarnings.push(t('${n} trajets de caméra mettront les dates en pause (+${d} au total) pour que chaque jour soit cadré à son affichage. Réduisez le dynamisme ou le rythme pour l\'éviter.', {
            n: plan.cameraHoldCount || 0,
            d: formatDurationHuman(plan.cameraHoldMs),
        }));
    }
    // Sans section caméra dans la page, rien n'est perdu : zone commune.
    if (!cameraBox) warnings.push(...cameraWarnings);
    renderMessageLines(warnBox, warnings);
    renderMessageLines(cameraBox, cameraWarnings);
}

// Estimation de charge : pics de flashs simultanés et nombre d'images. Un
// avertissement propose des pistes — jamais de suppression silencieuse de
// flashs pour tenir la cadence.
function renderLoadEstimate(plan) {
    const warnBox = document.getElementById('timingWarnings');
    if (!plan?.valid || !warnBox) return;
    let maxPointsPerDay = 0;
    let simultaneousFlashes = null;
    const flashDurationMs = Number(pkg.options.flash?.duration) || 0;
    try {
        if (isLifecyclePage()) {
            // Flashs réels sur la durée d'un flash, plutôt que le pic d'une
            // journée multiplié par le nombre de jours couverts (très pessimiste
            // quand des centaines de jours défilent par seconde).
            const windowDays = flashDurationMs / Math.max(1e-3, plan.timePerDayMs);
            simultaneousFlashes = lifecycleEngine()?.maxEventsInWindow?.(windowDays) ?? null;
        } else if (pkg.pointsByDate) {
            for (const pts of pkg.pointsByDate.values()) {
                if (pts && pts.length > maxPointsPerDay) maxPointsPerDay = pts.length;
            }
        }
    } catch(_) {}
    const estimate = buildLoadEstimate({
        plan,
        maxPointsPerDay,
        flashDurationMs,
        simultaneousFlashes,
    });
    if (!estimate || !estimate.warnings.length) return;
    const lines = [];
    if (estimate.warnings.includes('flashes')) {
        lines.push(t('Charge élevée : jusqu\'à ~${n} flashs simultanés. Pistes : raccourcir la durée du flash, ralentir l\'animation, ou utiliser le mode Images.', { n: estimate.maxSimultaneousFlashes }));
    }
    if (estimate.warnings.includes('frames')) {
        lines.push(t('${n} images à produire (~${d} en mode Images). Envisagez un fps plus bas ou une animation plus courte.', {
            n: estimate.totalFrames, d: formatDurationHuman(estimate.imageCaptureEstimateMs),
        }));
    }
    renderMessageLines(warnBox, lines, { append: true });
}

function setRhythmMode(mode) {
    const animation = pkg.options?.animation;
    if (!animation || !['rate', 'duration', 'music'].includes(mode)) return;
    // Un mode choisi avant la fin du rechargement de la musique prime sur
    // celui de la session précédente.
    musicRhythmToRestore = false;
    animation.rhythmMode = mode;
    refreshTimingPlan();
}

// Saisie dans un champ de tempo : il devient la valeur qui pilote, son bouton
// est sélectionné. Sans effet en mode musique (champs en lecture seule).
function editRhythmField(mode) {
    musicRhythmToRestore = false;
    const animation = pkg.options?.animation;
    if (animation && rhythmMode() !== 'music') animation.rhythmMode = mode;
    refreshTimingPlan();
}

function focusRhythmField(mode) {
    const field = mode === 'rate' ? inputDaysPerSecond : mode === 'duration' ? inputTotalDuration : null;
    if (!field || field.readOnly || rhythmMode() !== mode) return;
    field.focus();
    field.select();
}

// recupère tous les changements liés aux champs de timing
function changeAnimationValues(event){
    const id = event?.target?.id;
    if (id === 'inputDaysPerSecond' || id === 'inputTotalDuration' || id === 'inputExtraEndTime') {
        refreshTimingPlan();
    }
}

// Borne les options d'animation venues des valeurs par défaut ou des réglages
// persistés. Le schéma courant : rhythmMode/daysPerSecond/totalDurationSeconds
// + timePerDay (ms, valeur canonique lue par le moteur) + extraEndSeconds +
// cameraFollow/cameraDynamism/cameraReturnHome. Les anciennes clés (speed) sont converties une fois.
function normalizeAnimationOptions() {
    const animation = pkg.options?.animation;
    if (!animation) return;
    if (!['rate', 'duration', 'music'].includes(animation.rhythmMode)) {
        animation.rhythmMode = 'rate';
    }
    const dps = Number(animation.daysPerSecond);
    if (Number.isFinite(dps) && dps > 0) {
        animation.daysPerSecond = Math.min(TIMING_LIMITS.daysPerSecond.max, Math.max(TIMING_LIMITS.daysPerSecond.min, dps));
    } else {
        // Compat : l'ancien modèle stockait une durée par jour en ms.
        const tpd = Number(animation.timePerDay);
        animation.daysPerSecond = Number.isFinite(tpd) && tpd > 0 ? 1000 / tpd : TIMING_LIMITS.daysPerSecond.fallback;
    }
    if (!Number.isFinite(Number(animation.timePerDay)) || animation.timePerDay <= 0) {
        animation.timePerDay = 1000 / animation.daysPerSecond;
    }
    const total = Number(animation.totalDurationSeconds);
    animation.totalDurationSeconds = Number.isFinite(total) && total > 0
        ? Math.min(TIMING_LIMITS.totalDurationSeconds.max, total)
        : TIMING_LIMITS.totalDurationSeconds.fallback;
    animation.extraEndSeconds = Math.max(0, Number(animation.extraEndSeconds) || 0);
    animation.cameraFollow = animation.cameraFollow === true;
    const cameraDynamism = Math.round(Number(animation.cameraDynamism));
    animation.cameraDynamism = cameraDynamism >= 1 && cameraDynamism <= 4 ? cameraDynamism : 2;
    animation.cameraFollowMode = animation.cameraFollowMode === 'trail' ? 'trail' : 'days';
    animation.cameraReturnHome = animation.cameraReturnHome !== false;
    animation.cameraPreferHome = animation.cameraPreferHome === true;
    animation.extendSideEvents = animation.extendSideEvents === true;
}

// Reflète pkg.options.animation dans les contrôles de l'onglet Animation, puis
// recalcule le plan. N'écrit QUE le DOM côté options.
export function syncAnimationOptionsUI() {
    const animation = pkg.options?.animation;
    if (!animation) return;

    if (inputDaysPerSecond) inputDaysPerSecond.value = String(Number(animation.daysPerSecond) || TIMING_LIMITS.daysPerSecond.fallback);
    if (inputTotalDuration) inputTotalDuration.value = formatMmSs((Number(animation.totalDurationSeconds) || TIMING_LIMITS.totalDurationSeconds.fallback) * 1000);
    if (inputExtraEndTime) inputExtraEndTime.value = animation.extraEndSeconds ?? 0;
    if (inputTimeFlash) inputTimeFlash.value = Number(pkg.options.flash?.duration) || 1000;
    const inputTimeTrail = document.getElementById('inputTimeTrail');
    if (inputTimeTrail) inputTimeTrail.value = normalizeTrailOptions(pkg.options.trail).duration;
    const switchCameraFollow = document.getElementById('switchCameraFollow');
    if (switchCameraFollow) switchCameraFollow.checked = animation.cameraFollow === true;
    const selectCameraDynamism = document.getElementById('selectCameraDynamism');
    const selectCameraTarget = document.getElementById('selectCameraTarget');
    const trailTarget = animation.cameraFollowMode === 'trail';
    if (selectCameraTarget) {
        selectCameraTarget.value = trailTarget ? 'trail' : 'days';
    }
    if (selectCameraDynamism) {
        selectCameraDynamism.value = String(animation.cameraDynamism);
    }
    const cbCameraReturnHome = document.getElementById('cbCameraReturnHome');
    if (cbCameraReturnHome) cbCameraReturnHome.checked = animation.cameraReturnHome !== false;
    const cbCameraPreferHome = document.getElementById('cbCameraPreferHome');
    if (cbCameraPreferHome) cbCameraPreferHome.checked = animation.cameraPreferHome === true;
    const checkAnimExtendSide = document.getElementById('checkAnimExtendSide');
    if (checkAnimExtendSide) checkAnimExtendSide.checked = animation.extendSideEvents === true;
    syncCameraFollowControls();

    refreshTimingPlan({ save: false });
}

export function updateAnimationMenuAfterReadBdd(metadata){
    if (Number.isFinite(Number(metadata?.deltaDays))) {
        const days = Math.floor(Number(metadata.deltaDays));
        pkg.metadata.deltaDays = days;
        pkg.options.date.deltaDays = days;
    }
    refreshTimingPlan({ save: false });
}

function updateDeltaDaysAndTimes(){
    // Recalcule deltaDays depuis les dates d'animation (inclusif, DST-safe via
    // inclusiveDayCount) puis le plan complet.
    if (pkg.options.animation.dateStart && pkg.options.animation.dateEnd) {
        const deltaDays = inclusiveDayCount(pkg.options.animation.dateStart, pkg.options.animation.dateEnd);
        pkg.metadata.deltaDays = deltaDays;
        pkg.options.date.deltaDays = deltaDays;
    }
    refreshTimingPlan();
}


// Affiche ou masque le bouton de suppression des images de capture selon le
// contenu réel du dossier temporaire, et rappelle le nombre d'images concernées.
// `count` évite un aller-retour quand l'appelant connaît déjà la valeur (réponse
// de /clear_pictures_directory) ; sinon on interroge le serveur.
export function refreshCapturedPicturesUi(count = null) {
    const btn = document.getElementById('btnCleanMoviePictures');
    if (!btn) return Promise.resolve(0);

    const apply = (value) => {
        const n = Number.isFinite(value) && value > 0 ? value : 0;
        btn.hidden = n === 0;
        const badge = document.getElementById('spanCleanMoviePicturesCount');
        // `hidden` en plus du texte vide : une pastille vide garde son fond et son
        // rembourrage, elle se verrait quand même à côté du libellé.
        if (badge) { badge.textContent = n > 0 ? String(n) : ''; badge.hidden = n === 0; }
        return n;
    };

    if (typeof count === 'number') return Promise.resolve(apply(count));

    return fetch('/captured_pictures_count', { method: 'GET' })
        .then(response => response.json())
        .then(data => apply(data?.count))
        // Serveur injoignable : on ne masque pas un bouton peut-être utile, on
        // laisse simplement l'état courant.
        .catch(error => { console.error('Erreur:', error); return null; });
}

function clear_pictures_directory(){
    fetch('/clear_pictures_directory', {
        method: 'POST',
        headers: {
            'X-CSRFToken': pkg.getCookie('csrftoken'),
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'vider_repertoire' }),
    })
    .then(response => response.json())
    .then(data => {
        dbgUi(data);
        if(data.success) {
            refreshCapturedPicturesUi(typeof data.count === 'number' ? data.count : 0);
            pkg.showToast && pkg.showToast(t('Images de capture supprimées'), 'success', t('Nettoyage'), 4000);
        } else if (data && data.busy) {
            // Refus serveur : un assemblage lit encore les images de captured/
            pkg.showToast && pkg.showToast(data.message, 'warning', t('Assemblage en cours'), 6000);
        } else {
            refreshCapturedPicturesUi();
        }
    })
    .catch(error => console.error('Erreur:', error));
}

function open_video_folder(){
    fetch('/open_video_folder', {
        method: 'POST',
        headers: {
            'X-CSRFToken': pkg.getCookie('csrftoken'),
            'Content-Type': 'application/json',
        }
    })
    .then(response => response.json())
    .then(data => {
        dbgUi(data);
        if (data?.success && data.folder) {
            pkg.showToast && pkg.showToast(t('Dossier vidéo: ${folder}', { folder: data.folder }), 'info', t('Ouverture'));
        } else {
            pkg.showToast && pkg.showToast(data?.message || t('Impossible d’ouvrir le dossier vidéo'), 'error', t('Ouverture'));
        }
    })
    .catch(error => {
        console.error('Erreur:', error);
        pkg.showToast && pkg.showToast(t('Erreur lors de l’ouverture du dossier vidéo'), 'error', t('Ouverture'));
    });
}

// ----------------- FLASH ----------------
// recupère tous les changements liés aux flashs
function changeFlashValues(event){

    // select pour le mode de flash
    if (event.id === "selectFlashMode") {
        pkg.options.flash.mode = event.value;
    }
    // La durée du flash est validée strictement dans refreshTimingPlan
    // (bornes 100..10000 ms, champ invalide expliqué plutôt que corrigé en
    // silence) — elle est lue depuis inputTimeFlash là-bas.
    if (inputSizeFlash) {
        let size = parseInt(inputSizeFlash.value);
        // Ne valide que si c'est un nombre valide
        if (!isNaN(size)) {
            pkg.options.flash.size = size;
        }
    }
    // colorpickers
    // Les styles de flash (flash_styles.js) lisent `rgb`, pas `color` : sans cette
    // conversion ici, la nouvelle couleur n'était prise en compte qu'au prochain
    // calcul de `rgb` (démarrage d'animation ou d'enregistrement), contrairement à
    // la forme, la taille ou la durée qui sont lues telles quelles à chaque frame.
    if (cpFlashColor) {
        pkg.options.flash.color = cpFlashColor.value;
        pkg.options.flash.rgb = pkg.hexToRgb(cpFlashColor.value);
    }
    if (cpFlashBorderColor) {
        pkg.options.flash.border_color = cpFlashBorderColor.value;
        // Même convention que `rgb` : `border_rgb` est la forme lue par les
        // styles de flash (flash_styles.js).
        pkg.options.flash.border_rgb = pkg.hexToRgb(cpFlashBorderColor.value);
    }

    // Un flash plus long que le gel final étend automatiquement la fin de
    // vidéo : répercuter dans le plan de timing (durées affichées = produites).
    refreshTimingPlan({ save: false });
    saveAnimationSettings();
    // « Aucun » passe le bouton d'aperçu en désactivé, et ferme la boucle si
    // elle tournait (queueFlashPreviewRound s'en charge au prochain rendu).
    syncFlashPreviewButton();
}

// Gestion du type de couleur du flash (GC, fix, none)
function changeFlashColorType(event) {
    // Mettre à jour le mode de couleur dans les options
    pkg.options.flash.color_type = event.value;
    updateFlashColorPickerVisibility();
}

// Gestion du type de couleur du contour (auto, GC, fix, none)
function changeFlashBorderColorType(event) {
    pkg.options.flash.border_color_type = event.value;
    updateFlashBorderColorPickerVisibility();
}

// Le choix d'une couleur n'a de sens qu'en mode "couleur unique". Le conteneur
// est cherché à partir du champ lui-même (parentElement) et non par un sélecteur
// en dur : celui-ci visait un wrapper disparu à la migration Bootstrap, ne
// trouvait plus rien, et le picker restait affiché en mode GC/transparent.
function updateFlashColorPickerVisibility() {
    if (!cpFlashColor) return;
    const container = cpFlashColor.parentElement;
    if (!container) return;
    container.style.display = pkg.options?.flash?.color_type === 'fix' ? 'block' : 'none';
}

// Idem pour le contour : le picker n'apparaît qu'en mode « couleur unique ».
function updateFlashBorderColorPickerVisibility() {
    if (!cpFlashBorderColor) return;
    const container = cpFlashBorderColor.parentElement;
    if (!container) return;
    container.style.display = pkg.options?.flash?.border_color_type === 'fix' ? 'block' : 'none';
}

// Reflète pkg.options.flash dans les contrôles de l'onglet Flash.
// N'écrit QUE le DOM (cf. syncMapOptionsUI).
export function syncFlashOptionsUI() {
    const flash = pkg.options?.flash;
    if (!flash) return;

    if (selectFlashMode && flash.mode) {
        selectFlashMode.value = flash.mode;
        // Rafraîchir Tom Select après avoir changé la valeur
        refreshTomSelect(selectFlashMode);
    }
    if (inputTimeFlash && flash.duration != null) inputTimeFlash.value = flash.duration;
    if (inputSizeFlash && flash.size != null) inputSizeFlash.value = flash.size;
    if (cpFlashColor && flash.color) cpFlashColor.value = flash.color;

    setRadioGroupValue(document.getElementsByName('flashColor'), flash.color_type);
    updateFlashColorPickerVisibility();
    if (cpFlashBorderColor && flash.border_color) cpFlashBorderColor.value = flash.border_color;
    setRadioGroupValue(document.getElementsByName('flashBorderColor'), flash.border_color_type || 'auto');
    updateFlashBorderColorPickerVisibility();
    syncDisappearFlashUI();
}

// --- Traits de déplacement ---------------------------------------------------
// Réglages du thème (pkg.options.trail), onglet Style > Trajet, absent de la
// page du mode Évolution. La durée du tracé est une préférence globale (onglet
// Animation) validée par refreshTimingPlan, comme celle du flash.
// Déclarations de fonctions : appelées depuis initUIElements, qui s'exécute
// pendant l'évaluation du module.

function initTrailControls() {
    const root = document.getElementById('trail');
    if (root) {
        root.addEventListener('input', changeTrailValues);
        // 'change' arrive à la validation d'un champ (perte de focus pour un
        // nombre) : la valeur affichée est alors ramenée dans ses bornes.
        root.addEventListener('change', () => {
            changeTrailValues();
            syncTrailOptionsUI();
        });
    }
    document.getElementById('inputTimeTrail')?.addEventListener('input', () => refreshTimingPlan());

    // Bouton « Aperçu du trajet » : l'état pressé reflète la réalité côté
    // carte (le basculement peut être refusé : pas idle, option désactivée).
    document.getElementById('btnTrailPreview')?.addEventListener('click', () => {
        pkg.toggleTrailPreview?.();
        syncTrailPreviewButton();
    });

    // Préréglages d'apparence : bundle de valeurs vers les inputs, puis le
    // handler normal (contrôles -> options -> rafraîchissements).
    const presets = { trailPresetSubtle: 'subtle', trailPresetTravel: 'travel', trailPresetFull: 'full' };
    for (const [id, name] of Object.entries(presets)) {
        document.getElementById(id)?.addEventListener('click', () => applyTrailPreset(name));
    }

    // Le mini-canvas de style : sa taille réelle n'est connue que quand le
    // panneau est affiché — premier dessin à l'ouverture de l'onglet, puis à
    // chaque redimensionnement (changement de disposition du panneau).
    document.querySelector('a[href="#tabTrail"]')?.addEventListener('shown.bs.tab', drawTrailStylePreview);
    window.addEventListener('resize', drawTrailStylePreview);
    drawTrailStylePreview();
}

// Contrôles -> pkg.options.trail. La durée (préférence globale) est conservée.
function changeTrailValues() {
    const trail = pkg.options.trail = pkg.options.trail || {};
    const wasEnabled = normalizeTrailOptions(trail).enabled;
    const field = (id) => document.getElementById(id);
    const enabled = field('switchTrail');
    if (enabled) trail.enabled = enabled.checked;
    const texts = {
        routing: 'selectTrailRouting',
        curve: 'selectTrailCurve',
        jumpStyle: 'selectTrailJumpStyle',
        lineStyle: 'selectTrailLineStyle',
        effect: 'selectTrailEffect',
        head: 'selectTrailHead',
        color: 'trailColor',
    };
    for (const [key, id] of Object.entries(texts)) {
        const el = field(id);
        if (el) trail[key] = el.value;
    }
    const numbers = {
        clusterKm: 'inputTrailClusterKm',
        jumpKm: 'inputTrailJumpKm',
        width: 'inputTrailWidth',
        opacity: 'inputTrailOpacity',
        persistDays: 'selectTrailPersist',
    };
    for (const [key, id] of Object.entries(numbers)) {
        const el = field(id);
        // Champ en cours de saisie (vide) : la valeur précédente reste en vigueur.
        if (el && el.value !== '' && Number.isFinite(Number(el.value))) trail[key] = Number(el.value);
    }
    Object.assign(trail, normalizeTrailOptions(trail));
    if (trail.enabled !== wasEnabled) {
        // Le choix « tête du trait » bascule alors entre son vrai mode et le
        // repli par jour : contrôles et estimation de durée doivent suivre.
        syncCameraFollowControls();
        refreshTimingPlan();
    }
    updateTrailControlsState();
    pkg.refreshTravelTrailStyle?.();
    drawTrailStylePreview();
}

// Rayon de regroupement masqué en mode « un point par jour » — en mode
// « toutes les caches », il sert de repli quand une journée dépasse le plafond.
// Les réglages restent modifiables trajet désactivé : l'interrupteur ne pilote
// que l'affichage du trait pendant l'animation, pas la préparation (réglages,
// mini-aperçu du style, aperçu du trajet sur la carte).
function updateTrailControlsState() {
    const trail = normalizeTrailOptions(pkg.options?.trail);
    const clusterRow = document.getElementById('trailClusterRow');
    if (clusterRow) clusterRow.hidden = trail.routing === 'day';
    const opacityLabel = document.getElementById('spanTrailOpacity');
    if (opacityLabel) opacityLabel.textContent = `${trail.opacity}%`;
    // Aperçu du trajet actif : les réglages de tracé s'y appliquent tout de
    // suite (getTrailGeometry est mémoïsé — gratuit sans divergence). À faire
    // AVANT le hint ci-dessous : recalculé, le trajet n'est plus « en retard »
    // sur les réglages.
    pkg.refreshTrailPreview?.();
    // Réglages de tracé modifiés alors qu'un trajet est déjà calculé : ils ne
    // s'appliqueront qu'au prochain lancement.
    const staleHint = document.getElementById('trailStaleHint');
    if (staleHint) staleHint.hidden = pkg.isTrailGeometryStale?.() !== true;
    syncTrailPreviewButton();
}

// Bouton « Aperçu du trajet » : pressé selon l'état réel (mapgl est la source
// de vérité — l'aperçu peut se fermer sans clic, p. ex. au lancement de la
// lecture ou au rechargement des données), désactivé quand il ne pourrait de
// toute façon pas basculer (pas de données, non idle). Ouvrable trajet
// désactivé : l'aperçu sert justement à régler le trajet avant de l'activer.
function syncTrailPreviewButton() {
    const btn = document.getElementById('btnTrailPreview');
    if (!btn) return;
    const active = pkg.isTrailPreviewActive?.() === true;
    // Même mesure d'état « repos » que updateControlBar : l'état explicite
    // (les boutons source, masqués dans #animationControlsSource, n'ont plus
    // de display significatif).
    const idle = isPlaybackIdle();
    btn.disabled = !idle || !hasAnimationData();
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.classList.toggle('active', active);
}

// Bouton « Aperçu du flash » : même source de vérité que
// syncTrailPreviewButton, plus un cas qui n'existe pas côté trajet — la forme
// « aucun » n'a rien à rejouer, le basculement est refusé et le bouton
// désactivé. Les changements de réglages sont relus en direct par l'aperçu
// (couleurs à chaque frame, forme/durée à chaque vague) : pas de refresh
// explicite à appeler.
function syncFlashPreviewButton() {
    const btn = document.getElementById('btnFlashPreview');
    if (!btn) return;
    // try/catch : appelée pendant l'évaluation du module (initUIElements),
    // avant l'évaluation de mapgl.js — la lecture de l'état aperçu lèverait
    // alors un TDZ (même garde que hasAnimationData).
    let active = false;
    try { active = pkg.isFlashPreviewActive?.() === true; } catch(_) {}
    btn.disabled = !isPlaybackIdle() || !hasAnimationData()
        || pkg.options?.flash?.mode === 'none';
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.classList.toggle('active', active);
}

// Préréglages d'apparence : seuls les réglages visuels et la persistance —
// jamais le tracé (étapes, rayon, distance de saut, forme) ni la durée. Le
// style des grands sauts (« Voyage » le fixe en arc) est visuel mais entre
// dans la clé de géométrie : l'aperçu carte, s'il est ouvert, se recalcule.
const TRAIL_PRESETS = {
    subtle: {
        // La couleur du thème est conservée : « discret » porte sur la
        // discrétion du rendu (fin, estompé, sans tête), pas sur la teinte.
        opacity: 40, width: 2, lineStyle: 'solid', effect: 'none',
        head: 'none', persistDays: 30,
    },
    travel: {
        color: TRAIL_DEFAULTS.color, width: TRAIL_DEFAULTS.width,
        opacity: TRAIL_DEFAULTS.opacity, lineStyle: TRAIL_DEFAULTS.lineStyle,
        effect: TRAIL_DEFAULTS.effect, head: TRAIL_DEFAULTS.head,
        persistDays: TRAIL_DEFAULTS.persistDays, jumpStyle: TRAIL_DEFAULTS.jumpStyle,
    },
    full: {
        persistDays: 0, opacity: 60, width: 2.5, lineStyle: 'solid',
        effect: 'glow', head: 'pulse',
    },
};

function applyTrailPreset(name) {
    const preset = TRAIL_PRESETS[name];
    if (!preset) return;
    const inputs = {
        color: 'trailColor',
        width: 'inputTrailWidth',
        opacity: 'inputTrailOpacity',
        lineStyle: 'selectTrailLineStyle',
        effect: 'selectTrailEffect',
        head: 'selectTrailHead',
        persistDays: 'selectTrailPersist',
        jumpStyle: 'selectTrailJumpStyle',
    };
    for (const [key, id] of Object.entries(inputs)) {
        if (!(key in preset)) continue;
        const el = document.getElementById(id);
        if (el) el.value = String(preset[key]);
    }
    // Le handler normal relit les inputs vers pkg.options.trail, normalise,
    // rafraîchit l'aperçu carte et le mini-canvas.
    changeTrailValues();
}

// --- Fond de carte du mini-aperçu -------------------------------------------
// Le fond du canvas est la carte actuellement utilisée, cadrée sur un bout de
// France : le centre de carte de l'utilisateur (sinon le centre par défaut de
// defaultValues.json, le centre de la France), à zoom fixe.
const TRAIL_PREVIEW_ZOOM = 9;
// Résolution Web Mercator (m/px) au zoom de l'aperçu, pour les géométries
// EPSG:3857 de la carte vectorielle.
const TRAIL_PREVIEW_RESOLUTION = 156543.03392804097 / (1 << TRAIL_PREVIEW_ZOOM);
const WEB_MERCATOR_HALF_WORLD = 20037508.342789244;

// Tuiles demandées pour le fond (url -> Image). Elles se chargent en
// arrière-plan ; chaque image arrivée relance un dessin complet de l'aperçu.
const trailPreviewTiles = new Map();

// Dessine le fond de carte actif sous le trait de l'aperçu. Sans carte créée
// (démarrage) ou sans source, le fond CSS du canvas reste visible.
function drawTrailPreviewBasemap(ctx, cssW, cssH) {
    try {
        // Fond affiché, pas forcément celui du thème : le Plan IGN cède la
        // place à OSM quand les données sortent de France.
        const layer = pkg.getBasemapLayer?.(pkg.getActiveBasemapId?.());
        const source = layer?.getSource?.();
        if (!source) return;
        const center = ol.proj.fromLonLat(
            pkg.parseLonLat?.(window.userSettings?.map_default_center) || pkg.getDefaultMapCenter());
        const cx = cssW / 2;
        const cy = cssH / 2;
        if (typeof source.getTileUrlFunction === 'function') {
            drawTrailPreviewTiles(ctx, source, center, cx, cy, cssW, cssH);
        } else if (typeof source.getFeatures === 'function') {
            drawTrailPreviewVectorMap(ctx, source, layer, center, cx, cy, cssW, cssH);
        }
    } catch (e) {
        // ui.js est évalué avant basemaps.js (ordre des exports d'index.js) :
        // au tout démarrage, les liaisons pkg.* sont encore en TDZ. L'aperçu
        // sera redessiné à la première occasion (onglet Trajet affiché, fond
        // de carte changé…). Les autres erreurs remontent normalement.
        if (!(e instanceof ReferenceError)) throw e;
    }
}

// Fond raster : les tuiles couvrant le cadre, positionnées en pixels du monde
// Web Mercator au zoom de l'aperçu. Les URLs viennent de la source elle-même :
// OSM, Toner (clair ou sombre) et Watercolor passent par le même code.
function drawTrailPreviewTiles(ctx, source, center, cx, cy, cssW, cssH) {
    const tileUrlFunction = source.getTileUrlFunction();
    const worldPx = 256 * (1 << TRAIL_PREVIEW_ZOOM);
    const left = ((center[0] + WEB_MERCATOR_HALF_WORLD) / (2 * WEB_MERCATOR_HALF_WORLD)) * worldPx - cx;
    const top = ((WEB_MERCATOR_HALF_WORLD - center[1]) / (2 * WEB_MERCATOR_HALF_WORLD)) * worldPx - cy;
    const tileCount = 1 << TRAIL_PREVIEW_ZOOM;
    const projection = source.getProjection?.() || ol.proj.get('EPSG:3857');
    const tx0 = Math.floor(left / 256);
    const tx1 = Math.floor((left + cssW) / 256);
    const ty0 = Math.max(0, Math.floor(top / 256));
    const ty1 = Math.min(tileCount - 1, Math.floor((top + cssH) / 256));
    for (let tx = tx0; tx <= tx1; tx++) {
        const x = ((tx % tileCount) + tileCount) % tileCount;
        for (let ty = ty0; ty <= ty1; ty++) {
            const url = tileUrlFunction([TRAIL_PREVIEW_ZOOM, x, ty], window.devicePixelRatio || 1, projection);
            if (url) drawTrailPreviewTile(ctx, url, tx * 256 - left, ty * 256 - top);
        }
    }
    drawTrailPreviewAttribution(ctx, source, cssW, cssH);
}

// Une tuile du fond : dessinée si déjà chargée, sinon le téléchargement démarre
// et onload relance drawTrailStylePreview (idempotent). Pas de crossOrigin :
// le canvas n'est jamais relu, et certains serveurs de tuiles n'envoient pas
// d'en-têtes CORS.
function drawTrailPreviewTile(ctx, url, dx, dy) {
    let img = trailPreviewTiles.get(url);
    if (!img) {
        img = new Image();
        img.onload = drawTrailStylePreview;
        trailPreviewTiles.set(url, img);
        img.src = url;
        return;
    }
    if (img.complete && img.naturalWidth > 0) ctx.drawImage(img, dx, dy, 256, 256);
}

// Attribution du fond raster en miniature, comme sur la carte principale (CGU
// des fournisseurs de tuiles).
function drawTrailPreviewAttribution(ctx, source, cssW, cssH) {
    let attributions = typeof source.getAttributions === 'function' ? source.getAttributions() : null;
    if (typeof attributions === 'function') attributions = attributions(null);
    if (!Array.isArray(attributions) || attributions.length === 0) return;
    // innerHTML -> textContent : retire les balises et décode les entités
    // (les attributions OL sont du HTML, ex. « &#169; OpenStreetMap… »).
    const div = document.createElement('div');
    div.innerHTML = attributions.join(' ');
    const text = (div.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    ctx.save();
    ctx.font = '9px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.strokeText(text, cssW - 3, cssH - 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillText(text, cssW - 3, cssH - 2);
    ctx.restore();
}

// Fond vectoriel : même rendu que buildVectorMapStyle — couleur de fond du
// layer, pays remplis, et contour recoloré en couleur de remplissage quand sa
// largeur est nulle (recouvre les coutures entre pays). Les géométries de la
// source sont déjà en EPSG:3857 (reprojection faite par le loader).
function drawTrailPreviewVectorMap(ctx, source, layer, center, cx, cy, cssW, cssH) {
    const vectorOpts = pkg.options?.map?.vectorMap || {};
    ctx.fillStyle = layer.getBackground?.() || vectorOpts.background || '#8c8b8b';
    ctx.fillRect(0, 0, cssW, cssH);
    const features = source.getFeatures();
    if (features.length === 0) {
        // Le fichier local des pays se charge en XHR : redessiner à son arrivée.
        source.once?.('featuresloadend', drawTrailStylePreview);
        return;
    }
    const project = ([x, y]) => [
        cx + (x - center[0]) / TRAIL_PREVIEW_RESOLUTION,
        cy - (y - center[1]) / TRAIL_PREVIEW_RESOLUTION,
    ];
    const traceRing = (ring) => {
        ctx.moveTo(...project(ring[0]));
        for (let i = 1; i < ring.length; i++) ctx.lineTo(...project(ring[i]));
        ctx.closePath();
    };
    const traceGeometry = (geometry) => {
        const type = geometry.getType();
        if (type === 'Polygon') geometry.getCoordinates().forEach(traceRing);
        else if (type === 'MultiPolygon') geometry.getCoordinates().forEach((polygon) => polygon.forEach(traceRing));
        else if (type === 'GeometryCollection') geometry.getGeometries().forEach(traceGeometry);
    };
    ctx.beginPath();
    for (const feature of features) {
        const geometry = feature.getGeometry();
        if (geometry) traceGeometry(geometry);
    }
    ctx.fillStyle = vectorOpts.fillColor || '#000000';
    ctx.fill('evenodd');
    const width = parseFloat(vectorOpts.strokeWidth);
    const hasContour = Number.isFinite(width) && width > 0;
    ctx.strokeStyle = hasContour ? vectorOpts.strokeColor : ctx.fillStyle;
    ctx.lineWidth = hasContour ? width : 1;
    ctx.stroke();
}

// Mini-aperçu du style, dans la carte « Apparence » : le fond de carte actif,
// puis un trajet synthétique (étapes proches + un grand saut ~9 700 km, toujours
// au-delà du seuil réglable borné à 5 000 km) projeté directement en pixels du
// canvas, dessiné avec la même logique que drawTravelTrail (couleur, épaisseur,
// motif, lueur, tête). Statique : « pulsant » est figé à mi-période (anneau à
// moitié déployé).
export function drawTrailStylePreview() {
    const canvas = document.getElementById('trailStylePreview');
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const cssW = Math.max(120, canvas.clientWidth || 300);
    const cssH = Math.max(48, canvas.clientHeight || 72);
    canvas.width = Math.round(cssW * ratio);
    canvas.height = Math.round(cssH * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Tout est dessiné en pixels CSS : le transform applique le devicePixelRatio.
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    drawTrailPreviewBasemap(ctx, cssW, cssH);

    const opts = normalizeTrailOptions(pkg.options?.trail);
    // Positions (fractions du canvas) : zigzag puis retour en arc vers la
    // gauche — les arcs de grand saut bombent à gauche du sens de parcours.
    const stops = [
        [2.20, 48.80], [2.24, 48.82], [2.21, 48.84],
        [2.27, 48.86], [2.23, 48.81], [139.69, 35.68],
    ];
    const places = [
        [0.08, 0.70], [0.24, 0.38], [0.40, 0.66],
        [0.56, 0.34], [0.72, 0.72], [0.28, 0.30],
    ];
    const positions = new Map(stops.map(([lon, lat], i) => [
        `${lon.toFixed(4)},${lat.toFixed(4)}`, [places[i][0] * cssW, places[i][1] * cssH],
    ]));
    const days = stops.map(([lon, lat], i) => ({ day: i + 1, points: [[lon, lat]] }));
    const route = buildTrailRoute(days);
    const path = buildTrailPath(route, {
        project: (lon, lat) => positions.get(`${lon.toFixed(4)},${lat.toFixed(4)}`) || [lon, lat],
        curve: opts.curve,
        jumpKm: opts.jumpKm,
        jumpStyle: opts.jumpStyle,
    });
    const n = path.cum.length;
    if (n < 2) return;

    const width = Math.max(1, opts.width);
    const alpha = opts.opacity / 100;
    const dash = { solid: [], dashed: [width * 3, width * 2], dotted: [0.01, width * 2.2] }[opts.lineStyle];
    const jumpDash = [width * 1.2, width * 2.4];

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = opts.color;
    // Même découpage que la carte : un tracé par type de segment ; le décalage
    // de motif est ancré sur la distance parcourue pour ne pas « glisser ».
    const runs = splitTrailRuns(path.kind, () => 1, 1, n - 1);
    for (const glow of opts.effect === 'glow' ? [true, false] : [false]) {
        for (const run of runs) {
            if (run.kind === SEGMENT_HIDDEN) continue;
            if (glow) {
                ctx.setLineDash([]);
                ctx.lineWidth = width * 3;
                ctx.globalAlpha = alpha * 0.22;
            } else {
                ctx.setLineDash(run.kind === SEGMENT_JUMP_DASHED ? jumpDash : dash);
                ctx.lineDashOffset = path.cum[run.start - 1];
                ctx.lineWidth = width;
                ctx.globalAlpha = alpha;
            }
            ctx.beginPath();
            ctx.moveTo(path.xy[2 * (run.start - 1)], path.xy[2 * (run.start - 1) + 1]);
            for (let v = run.start; v <= run.end; v++) {
                ctx.lineTo(path.xy[2 * v], path.xy[2 * v + 1]);
            }
            ctx.stroke();
        }
    }

    // Tête figée en fin de parcours, comme drawTravelTrailHead.
    ctx.globalAlpha = 1;
    if (opts.head !== 'none') {
        const hx = path.xy[2 * (n - 1)];
        const hy = path.xy[2 * (n - 1) + 1];
        const radius = Math.max(2.5, opts.width * 1.4);
        ctx.fillStyle = opts.color;
        ctx.strokeStyle = opts.color;
        if (opts.head === 'pulse') {
            ctx.globalAlpha = 0.35;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(hx, hy, radius * 1.9, 0, Math.PI * 2);
            ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(hx, hy, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.stroke();
    }
    ctx.globalAlpha = 1;
}

// Reflète pkg.options.trail dans l'onglet Trajet. N'écrit QUE le DOM (cf.
// syncFlashOptionsUI).
export function syncTrailOptionsUI() {
    const trail = normalizeTrailOptions(pkg.options?.trail);
    const set = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.value = String(value);
    };
    const enabled = document.getElementById('switchTrail');
    if (enabled) enabled.checked = trail.enabled;
    set('selectTrailRouting', trail.routing);
    set('inputTrailClusterKm', trail.clusterKm);
    set('selectTrailCurve', trail.curve);
    set('inputTrailJumpKm', trail.jumpKm);
    set('selectTrailJumpStyle', trail.jumpStyle);
    set('trailColor', trail.color);
    set('inputTrailWidth', trail.width);
    set('inputTrailOpacity', trail.opacity);
    set('selectTrailLineStyle', trail.lineStyle);
    set('selectTrailEffect', trail.effect);
    set('selectTrailHead', trail.head);
    set('selectTrailPersist', trail.persistDays);
    updateTrailControlsState();
}

// --- Flashs secondaires : disparition (Évolution) et points DNF -------------
// Réglages du thème (pkg.options.flash.disappear, présent seulement sur la
// page /evolution — menu_flash_disappear.html ; pkg.options.flash.dnf,
// seulement sur la page principale — menu_flash_dnf.html). Mêmes champs :
// forme, taille, couleur et contour. Déclarations de fonctions, sans const de
// module : appelées depuis initUIElements, qui s'exécute pendant l'évaluation
// du module (cf. AGENTS.md).

function flashVariantIds(kind) {
    if (kind === 'dnf') {
        return { key: 'dnf', mode: 'selectDnfFlashMode', size: 'inputSizeDnfFlash', color: 'dnfFlashColor', border: 'dnfFlashBorderColor', own: 'dnfFlashOwnFields' };
    }
    if (kind === 'dnf_found') {
        return { key: 'dnf_found', mode: 'selectDnfFoundFlashMode', size: 'inputSizeDnfFoundFlash', color: 'dnfFoundFlashColor', border: 'dnfFoundFlashBorderColor', own: 'dnfFoundFlashOwnFields' };
    }
    return { key: 'disappear', mode: 'selectDisappearFlashMode', size: 'inputSizeDisappearFlash', color: 'disappearFlashColor', border: 'disappearFlashBorderColor', own: null };
}

function flashVariantOptions(kind) {
    const flash = pkg.options.flash;
    const { key } = flashVariantIds(kind);
    if (!flash[key] || typeof flash[key] !== 'object') {
        flash[key] = kind === 'dnf'
            ? { mode: 'same', size: 30, color: '#2992D2', color_type: 'fix', border_color: '#000000', border_color_type: 'auto' }
            : kind === 'dnf_found'
                ? { mode: 'none', size: 40, color: '#FFC107', color_type: 'fix', border_color: '#000000', border_color_type: 'auto' }
                : { mode: 'implode', size: 30, color: '#9E9E9E', color_type: 'fix', border_color: '#000000', border_color_type: 'auto' };
    }
    return flash[key];
}

function initFlashVariantControls(kind) {
    const ids = flashVariantIds(kind);
    const options = () => flashVariantOptions(kind);
    const select = document.getElementById(ids.mode);
    if (!select) return;
    select.addEventListener('change', () => {
        options().mode = select.value;
        updateFlashVariantVisibility(kind);
    });
    initTomSelect(select, { maxItems: 1, plugins: [] });

    const size = document.getElementById(ids.size);
    if (size) {
        size.addEventListener('input', () => {
            const value = parseInt(size.value);
            if (!isNaN(value)) options().size = value;
        });
        size.addEventListener('blur', () => {
            const value = Math.min(200, Math.max(5, parseInt(size.value) || 5));
            size.value = value;
            options().size = value;
        });
    }

    for (const [inputId, field, rgbField, typeField] of [
        [ids.color, 'color', 'rgb', 'color_type'],
        [ids.border, 'border_color', 'border_rgb', 'border_color_type'],
    ]) {
        const input = document.getElementById(inputId);
        if (input) {
            const apply = () => {
                const o = options();
                o[field] = input.value;
                o[rgbField] = pkg.hexToRgb(input.value);
            };
            input.addEventListener('input', apply);
            input.addEventListener('change', apply);
        }
        // Les radios portent le même nom que le sélecteur de couleur.
        document.getElementsByName(inputId).forEach((radio) => {
            radio.addEventListener('change', () => {
                options()[typeField] = radio.value;
                updateFlashVariantVisibility(kind);
            });
        });
    }
}

// Sélecteurs de couleur visibles en « Couleur unique » seulement ; pour les
// DNF, réglages propres masqués en « Comme les trouvailles » / « Pas de flash ».
function updateFlashVariantVisibility(kind) {
    const ids = flashVariantIds(kind);
    const options = flashVariantOptions(kind);
    const color = document.getElementById(ids.color);
    if (color?.parentElement) {
        color.parentElement.style.display = options.color_type === 'fix' ? 'block' : 'none';
    }
    const border = document.getElementById(ids.border);
    if (border?.parentElement) {
        border.parentElement.style.display = options.border_color_type === 'fix' ? 'block' : 'none';
    }
    // Réglages propres masqués quand ils ne servent à rien : « Comme les
    // trouvailles » (DNF) et « Pas de flash ».
    const own = ids.own ? document.getElementById(ids.own) : null;
    if (own) own.hidden = options.mode === 'same' || options.mode === 'none';
}

function syncFlashVariantUI(kind) {
    const ids = flashVariantIds(kind);
    const select = document.getElementById(ids.mode);
    if (!select) return;
    const options = flashVariantOptions(kind);
    select.value = options.mode;
    refreshTomSelect(select);
    const size = document.getElementById(ids.size);
    if (size && options.size != null) size.value = options.size;
    const color = document.getElementById(ids.color);
    if (color && options.color) color.value = options.color;
    setRadioGroupValue(document.getElementsByName(ids.color), options.color_type);
    const border = document.getElementById(ids.border);
    if (border && options.border_color) border.value = options.border_color;
    setRadioGroupValue(document.getElementsByName(ids.border), options.border_color_type || 'auto');
    updateFlashVariantVisibility(kind);
}

function initDisappearFlashControls() {
    initFlashVariantControls('disappear');
    initFlashVariantControls('dnf');
    initFlashVariantControls('dnf_found');
    initEventFlashControls();
}

function syncDisappearFlashUI() {
    syncFlashVariantUI('disappear');
    syncFlashVariantUI('dnf');
    syncFlashVariantUI('dnf_found');
    syncEventFlashUI();
}

// Flashs par type d'événement (_event_flash_rows.html) : une ligne par type,
// champs repérés par data-event-flash-field. Deux groupes, deux blocs du
// thème normalisés par profiles.js : 'events' (page Mes poses,
// pkg.options.flash.events) et 'owner' (étapes du poseur sur la carte
// principale, pkg.options.flash.owner).
// (Fonction plutôt que table : initUIElements y passe pendant l'évaluation
// du module, avant toute const déclarée ici — AGENTS.md.)
function eventFlashOptions(group, kind) {
    const key = group === 'owner' ? 'owner' : 'events';
    const normalize = key === 'owner' ? normalizeOwnerFlashes : normalizeEventFlashes;
    const flash = pkg.options.flash;
    if (!flash[key] || typeof flash[key] !== 'object') flash[key] = normalize(null);
    if (!flash[key][kind]) flash[key][kind] = normalize(null)[kind];
    return flash[key][kind];
}

function rowFlashOptions(row) {
    return eventFlashOptions(row.dataset.eventFlashGroup || 'events', row.dataset.eventFlashKind);
}

function updateEventFlashRow(row) {
    const options = rowFlashOptions(row);
    const own = row.querySelector('.event-flash-own');
    if (own) own.hidden = options.mode === 'same' || options.mode === 'none';
    const color = row.querySelector('[data-event-flash-field="color"]');
    if (color) color.hidden = options.color_type !== 'fix';
}

function initEventFlashControls() {
    document.querySelectorAll('[data-event-flash-kind]').forEach((row) => {
        row.querySelectorAll('[data-event-flash-field]').forEach((input) => {
            const field = input.dataset.eventFlashField;
            const apply = () => {
                const options = rowFlashOptions(row);
                if (field === 'size') {
                    const value = parseInt(input.value);
                    if (!isNaN(value)) options.size = Math.min(200, Math.max(5, value));
                } else {
                    options[field] = input.value;
                }
                updateEventFlashRow(row);
            };
            input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', apply);
            if (field === 'size') {
                input.addEventListener('blur', () => {
                    input.value = rowFlashOptions(row).size;
                });
            }
        });
    });
}

function syncEventFlashUI() {
    document.querySelectorAll('[data-event-flash-kind]').forEach((row) => {
        const options = rowFlashOptions(row);
        row.querySelectorAll('[data-event-flash-field]').forEach((input) => {
            const value = options[input.dataset.eventFlashField];
            if (value != null) input.value = value;
        });
        updateEventFlashRow(row);
    });
}

// Validation à la perte de focus : plus de correction silencieuse, on
// réévalue le plan qui marque le champ invalide et explique la borne.
function validateTimeFlash() {
    refreshTimingPlan();
}

// Fonction de validation à la perte de focus pour la taille du flash
function validateSizeFlash() {
    if (inputSizeFlash) {
        let size = parseInt(inputSizeFlash.value);
        // Validation de la taille (5px à 200px) seulement à la perte de focus
        if (isNaN(size) || size < 5) {
            size = 5;
            inputSizeFlash.value = size;
        } else if (size > 200) {
            size = 200;
            inputSizeFlash.value = size;
        }
        pkg.options.flash.size = size;
    }
}


// -------------------- INFOS AFFICHéEs -------------------
function changeInfosValues(event){

    pkg.options.infos.title.display = cbDisplayTitle.checked;
    // Les cases nombre de caches / date n'existent pas en mode Évolution (la
    // ligne d'infos y est un modèle libre) : ne pas les toucher alors.
    if (cbDisplayCurrentDate) pkg.options.infos.currentDate.display = cbDisplayCurrentDate.checked;
    if (cbDisplayNumberofCaches) pkg.options.infos.numberOfCaches.display = cbDisplayNumberofCaches.checked;
    if (cbDisplayLegend) {
        const legend = pkg.options.infos.legend || (pkg.options.infos.legend = {});
        legend.display = cbDisplayLegend.checked;
    }

    if (event?.target?.id === "inputTitle") {
        const title = String(event.target.value || '').slice(0, 500);
        pkg.options.infos.title.text = title;
        pkg.updateTitleFrame(title);
    }
    updateOverlayElementsVisibility();
    dbgUi(event?.target);
}

// Écriture débouncée : le champ émet un événement par frappe, une écriture
// disque par caractère serait absurde (cf. les réglages d'enregistrement).
const saveInfosTemplateDebounced = makeDebouncedSettingsSaver(500);

// Modèle libre de la ligne d'infos (texte + balises). Préférence globale
// persistée par page (infos_template, evolution_infos_template,
// poses_infos_template de settings.json) ; l'aperçu suit la frappe sans
// attendre l'enregistrement.
function changeInfosTemplate() {
    const value = inputInfosTemplate ? inputInfosTemplate.value : '';
    const engine = isLifecyclePage() ? lifecycleEngine() : null;
    if (engine?.infosTemplateKey) {
        engine.setInfosTemplate?.(value);
        if (window.userSettings) window.userSettings[engine.infosTemplateKey] = value;
        reportSave(inputInfosTemplate, saveInfosTemplateDebounced({ [engine.infosTemplateKey]: value }));
    } else {
        pkg.setMainInfosTemplate?.(value);
        if (window.userSettings) window.userSettings.infos_template = value;
        reportSave(inputInfosTemplate, saveInfosTemplateDebounced({ infos_template: value }));
    }
}

// Insère {tag} à la position du curseur dans le champ du modèle, comme une
// saisie clavier : le même handler « input » applique et sauvegarde.
function insertInfosTemplateTag(tag) {
    if (!inputInfosTemplate || !tag) return;
    inputInfosTemplate.focus();
    inputInfosTemplate.setRangeText(`{${tag}}`, inputInfosTemplate.selectionStart, inputInfosTemplate.selectionEnd, 'end');
    changeInfosTemplate();
}

// Fonction pour synchroniser la visibilité des éléments DOM avec les paramètres utilisateur
function updateOverlayElementsVisibility() {
    try {
        pkg.syncOverlayVisibility();

        dbgUi('[OVERLAY] Visibilité mise à jour:', {
            title: pkg.options.infos?.title?.display,
            date: pkg.options.infos?.currentDate?.display,
            caches: pkg.options.infos?.numberOfCaches?.display,
            titleFrame: document.getElementById('titleFrame')?.style.display,
            infosFrame: document.getElementById('infosFrame')?.style.display
        });
    } catch(e) {
        console.warn('Erreur updateOverlayElementsVisibility:', e);
    }
}

// Reflète pkg.options.infos dans les cases à cocher / le champ titre, puis dans
// les overlays de la carte (titre affiché et visibilité des blocs).
// N'écrit QUE le DOM (cf. syncMapOptionsUI).
export function syncInfosOptionsUI() {
    const infos = pkg.options?.infos;
    if (!infos) return;

    if (cbDisplayTitle) cbDisplayTitle.checked = infos.title?.display === true;
    if (cbDisplayNumberofCaches) cbDisplayNumberofCaches.checked = infos.numberOfCaches?.display === true;
    if (cbDisplayCurrentDate) cbDisplayCurrentDate.checked = infos.currentDate?.display === true;
    if (cbDisplayLegend) cbDisplayLegend.checked = infos.legend?.display === true;
    if (inputTitle) inputTitle.value = infos.title?.text ?? '';

    // displayFrames() écrit le texte du titre et applique la visibilité des
    // overlays à partir des mêmes options.
    pkg.displayFrames();
}

function extractCssDeclarationsFromFile(cssContent) {
    if (!cssContent || typeof cssContent !== 'string') return '';
    const match = cssContent.match(/\{([\s\S]*?)\}/);
    return (match?.[1] || cssContent).replace(/^\s*/gm, '').trim();
}

function beginOverlayCssDefaultsLoad() {
    if (overlayCssDefaultsStarted) return overlayCssDefaultsReady;
    overlayCssDefaultsStarted = true;
    const editors = [inputTitleCss, inputInfosCss].filter(Boolean);
    overlayCssDefaultsReady = Promise.all(editors.map(async (textarea) => {
        const url = textarea.dataset.cssUrl;
        if (!url || textarea.value.trim()) return;
        try {
            const response = await fetch(new URL(url, window.location.href));
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const cssText = await response.text();
            // Ne jamais écraser une valeur posée entre-temps par l'utilisateur.
            if (!textarea.value.trim()) {
                textarea.value = extractCssDeclarationsFromFile(cssText);
            }
        } catch (error) {
            console.warn(`Chargement du CSS Overlay par défaut impossible (${url}):`, error);
        }
    })).then(() => {
        try { window.gcCssAssistantSyncFromTextareas?.(); } catch(_) {}
    });
    return overlayCssDefaultsReady;
}

export function waitForOverlayCssDefaults() {
    return beginOverlayCssDefaultsLoad();
}

function initCssAssistant() {
    const root = document.getElementById('gcCssAssistant');
    if (!root) return;

    const btnTargetTitle = document.getElementById('gcCssTargetTitle');
    const btnTargetInfos = document.getElementById('gcCssTargetInfos');
    const btnCopyToOther = document.getElementById('gcCssCopyToOther');
    const badgeUnmanaged = document.getElementById('gcCssUnmanagedBadge');
    const cbAdvanced = document.getElementById('gcCssAdvancedMode');
    const advancedPanel = document.getElementById('gcCssAdvancedPanel');
    const rawEditor = document.getElementById('gcCssRawEditor');
    const btnApply = document.getElementById('gcCssApply');
    const tabLinks = root.querySelectorAll('.gc-css-tab');

    const infosPanelTitle = document.getElementById('gcInfosPanelTitle');
    const infosPanelInfos = document.getElementById('gcInfosPanelInfos');

    if (!btnTargetTitle || !btnTargetInfos || !btnCopyToOther || !badgeUnmanaged || !cbAdvanced || !advancedPanel || !rawEditor || !btnApply) return;

    const fields = {
        textColor: document.getElementById('gcCssTextColor'),
        fontSize: document.getElementById('gcCssFontSize'),
        fontFamily: document.getElementById('gcCssFontFamily'),
        fontWeight: document.getElementById('gcCssFontWeight'),
        textAlign: document.getElementById('gcCssTextAlign'),
        backgroundColor: document.getElementById('gcCssBackgroundColor'),
        padding: document.getElementById('gcCssPadding'),
        borderRadius: document.getElementById('gcCssBorderRadius'),
        borderWidth: document.getElementById('gcCssBorderWidth'),
        borderStyle: document.getElementById('gcCssBorderStyle'),
        borderColor: document.getElementById('gcCssBorderColor'),
        boxShadowEnable: document.getElementById('gcCssBoxShadowEnable'),
        shadowX: document.getElementById('gcCssShadowX'),
        shadowY: document.getElementById('gcCssShadowY'),
        shadowBlur: document.getElementById('gcCssShadowBlur'),
        shadowSpread: document.getElementById('gcCssShadowSpread'),
        shadowColor: document.getElementById('gcCssShadowColor'),
        textShadowEnable: document.getElementById('gcCssTextShadowEnable'),
        textShadowX: document.getElementById('gcCssTextShadowX'),
        textShadowY: document.getElementById('gcCssTextShadowY'),
        textShadowBlur: document.getElementById('gcCssTextShadowBlur'),
        textShadowColor: document.getElementById('gcCssTextShadowColor'),
        position: document.getElementById('gcCssPosition'),
        zIndex: document.getElementById('gcCssZIndex'),
        top: document.getElementById('gcCssTop'),
        right: document.getElementById('gcCssRight'),
        bottom: document.getElementById('gcCssBottom'),
        left: document.getElementById('gcCssLeft'),
        opacity: document.getElementById('gcCssOpacity'),
    };

    // Sélecteurs simples natifs (comme #selectTheme) : pas de Tom Select,
    // sinon maxItems:null + plugin remove_button les affichent en multi-sélection.

    // Valeurs par défaut pour éviter le fond noir au démarrage
    if (fields.backgroundColor && !fields.backgroundColor.value) {
        fields.backgroundColor.value = '#ffffff';
    }
    if (fields.textColor && !fields.textColor.value) {
        fields.textColor.value = '#000000';
    }

    let activeTarget = 'title';

    const managedProps = new Set([
        'color',
        'font-size',
        'font-family',
        'font-weight',
        'text-align',
        'background',
        'background-color',
        'padding',
        'border-radius',
        'border',
        'border-width',
        'border-style',
        'border-color',
        'box-shadow',
        'text-shadow',
        'position',
        'z-index',
        'top',
        'right',
        'bottom',
        'left',
        'opacity',
    ]);

    function rgbMatchToHex(rgb) {
        if (!rgb) return '';
        const r = Math.max(0, Math.min(255, parseInt(rgb[1], 10)));
        const g = Math.max(0, Math.min(255, parseInt(rgb[2], 10)));
        const b = Math.max(0, Math.min(255, parseInt(rgb[3], 10)));
        return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
    }

    // Probe réutilisé pour convertir n'importe quelle couleur CSS (noms,
    // hsl, hwb…) : le style calculé la renvoie en rgb()/rgba() — ou en
    // color(srgb …) pour les entrées modernes. Doit être attaché au document,
    // sinon getComputedStyle ne résout rien.
    let colorProbeEl = null;
    function cssColorToRgbString(value) {
        try {
            if (!colorProbeEl) {
                colorProbeEl = document.createElement('span');
                colorProbeEl.style.display = 'none';
                document.body.appendChild(colorProbeEl);
            }
            colorProbeEl.style.color = '';
            colorProbeEl.style.color = value;
            if (!colorProbeEl.style.color) return '';
            return getComputedStyle(colorProbeEl).color || '';
        } catch (_) {
            return '';
        }
    }

    function normalizeColorToHex(value) {
        if (!value || typeof value !== 'string') return '';
        const v = value.trim();
        if (/^#([0-9a-f]{3})$/i.test(v)) {
            const m = v.substring(1);
            return `#${m[0]}${m[0]}${m[1]}${m[1]}${m[2]}${m[2]}`.toLowerCase();
        }
        if (/^#([0-9a-f]{6})$/i.test(v)) return v.toLowerCase();
        const rgb = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
        if (rgb) return rgbMatchToHex(rgb);
        const srgb = v.match(/^color\(srgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)/i);
        if (srgb) {
            const to255 = (f) => Math.max(0, Math.min(255, Math.round(parseFloat(f) * 255)));
            return `#${to255(srgb[1]).toString(16).padStart(2, '0')}${to255(srgb[2]).toString(16).padStart(2, '0')}${to255(srgb[3]).toString(16).padStart(2, '0')}`;
        }
        // Mots-clés sans traduction de pastille possible : les laisser au
        // compteur « non géré » plutôt que de les peindre en noir trompeur.
        if (/^(transparent|currentcolor|inherit|initial|unset|revert)$/i.test(v)) return '';
        // Tout le reste (red, rebeccapurple, hsl(…), hwb(…)…) via le style
        // calculé, qui sérialise en rgb()/rgba() ou color(srgb) — repris par
        // les chemins plus haut. Valeur illisible → non géré.
        const computed = cssColorToRgbString(v);
        return computed && computed !== v ? normalizeColorToHex(computed) : '';
    }

    // Les profils livrés (settings_manager._create_example_profiles) écrivent
    // `background: rgba(...)` et non `background-color`, et le raccourci survit
    // au nettoyage de sanitizeOverlayCss. Sans cette extraction, le champ Fond
    // ignorait la couleur du profil et retombait sur le blanc par défaut.
    // Le CSSOM fait l'analyse : un dégradé ou une image ne rend aucune couleur.
    function backgroundColorFromShorthand(value) {
        if (!value || typeof value !== 'string') return '';
        const probe = document.createElement('div');
        probe.style.background = value;
        return probe.style.backgroundColor || '';
    }

    function parseDeclarations(css) {
        const out = {};
        const unmanaged = [];
        if (!css || typeof css !== 'string') return { declarations: out, unmanaged };
        const parts = css.split(';');
        for (const p of parts) {
            const part = p.trim();
            if (!part) continue;
            const idx = part.indexOf(':');
            if (idx === -1) continue;
            const prop = part.substring(0, idx).trim().toLowerCase();
            const value = part.substring(idx + 1).trim();
            // Chromium sérialise les quatre côtés posés ensemble en `inset`
            // (ancrages de infos_editor.js, côtés inutilisés à `auto`) : les
            // champs Haut/Droite/Bas/Gauche lisent les côtés dépliés.
            if (prop === 'inset') {
                const probe = document.createElement('div');
                probe.style.setProperty('inset', value);
                for (const side of ['top', 'right', 'bottom', 'left']) {
                    const sideValue = probe.style.getPropertyValue(side);
                    if (sideValue) out[side] = sideValue;
                }
                continue;
            }
            out[prop] = value;
            if (!managedProps.has(prop)) unmanaged.push(prop);
        }
        return { declarations: out, unmanaged };
    }

    function ensureSelectRefresh(selectEl) {
        if (!selectEl) return;
        refreshTomSelect(selectEl);
    }

    function setBadgeCount(count) {
        if (!badgeUnmanaged) return;
        // Cette icône est une aide permanente, pas un voyant d'état du profil.
        // Le comptage reste disponible pour le diagnostic interne du formulaire,
        // mais ne doit jamais afficher ou masquer le point d'interrogation.
        void count;
        badgeUnmanaged.textContent = '?';
        badgeUnmanaged.style.display = 'inline-flex';
    }

    function getTextareaForTarget(t) {
        if (t === 'infos') return inputInfosCss;
        return inputTitleCss;
    }

    function applyCssToTarget(t, css) {
        const textarea = getTextareaForTarget(t);
        let appliedCss = css;
        if (t === 'infos') {
            if (typeof pkg.changeInfosCssValues === 'function') appliedCss = pkg.changeInfosCssValues(css) ?? css;
        } else {
            if (typeof pkg.changeTitleCssValues === 'function') appliedCss = pkg.changeTitleCssValues(css) ?? css;
        }
        if (textarea) textarea.value = appliedCss;
        return appliedCss;
    }

    function syncFormFromCss(target) {
        const textarea = getTextareaForTarget(target);
        const css = textarea ? (textarea.value || '') : '';
        rawEditor.value = css;

        const { declarations, unmanaged } = parseDeclarations(css);
        const unmanagedExtra = [];

        if (fields.textColor) {
            const v = normalizeColorToHex(declarations['color']);
            if (v) fields.textColor.value = v;
            else if (declarations['color']) unmanagedExtra.push('color');
        }
        if (fields.fontSize) {
            const m = (declarations['font-size'] || '').match(/(-?\d+(?:\.\d+)?)px/i);
            if (m) fields.fontSize.value = m[1];
            else if (declarations['font-size']) unmanagedExtra.push('font-size');
        }
        if (fields.fontFamily) {
            fields.fontFamily.value = declarations['font-family'] || '';
            ensureSelectRefresh(fields.fontFamily);
        }
        if (fields.fontWeight) {
            fields.fontWeight.value = declarations['font-weight'] || '';
            ensureSelectRefresh(fields.fontWeight);
        }
        if (fields.textAlign) {
            fields.textAlign.value = declarations['text-align'] || '';
            ensureSelectRefresh(fields.textAlign);
        }
        if (fields.backgroundColor) {
            const shorthand = declarations['background'];
            const raw = declarations['background-color'] || backgroundColorFromShorthand(shorthand);
            const v = normalizeColorToHex(raw);
            if (v) fields.backgroundColor.value = v;
            // Un fond sans couleur exploitable (dégradé, image) reste éditable en
            // CSS avancé : on laisse la pastille telle quelle plutôt que de la
            // repeindre en blanc, ce qui laisserait croire à un fond blanc.
            else if (declarations['background-color'] || shorthand) unmanagedExtra.push('background-color');
            else fields.backgroundColor.value = '#ffffff';
        }
        if (fields.padding) {
            const m = (declarations['padding'] || '').match(/(\d+(?:\.\d+)?)px/i);
            if (m) fields.padding.value = m[1];
            else if (declarations['padding']) unmanagedExtra.push('padding');
        }
        if (fields.borderRadius) {
            const m = (declarations['border-radius'] || '').match(/(\d+(?:\.\d+)?)px/i);
            if (m) fields.borderRadius.value = m[1];
            else if (declarations['border-radius']) unmanagedExtra.push('border-radius');
        }

        let borderWidth = declarations['border-width'] || '';
        let borderStyle = declarations['border-style'] || '';
        let borderColor = declarations['border-color'] || '';
        const border = declarations['border'] || '';
        if (border && (!borderWidth || !borderStyle || !borderColor)) {
            const bm = border.match(/\b(-?\d+(?:\.\d+)?)px\b\s+(solid|dashed|dotted|none)\b\s+(.+)$/i);
            if (bm) {
                if (!borderWidth) borderWidth = `${bm[1]}px`;
                if (!borderStyle) borderStyle = bm[2].toLowerCase();
                if (!borderColor) borderColor = bm[3].trim();
            }
        }

        if (fields.borderWidth) {
            const m = (borderWidth || '').match(/(\d+(?:\.\d+)?)px/i);
            if (m) fields.borderWidth.value = m[1];
            else if (borderWidth) unmanagedExtra.push('border-width');
        }
        if (fields.borderStyle) {
            fields.borderStyle.value = borderStyle || '';
            ensureSelectRefresh(fields.borderStyle);
        }
        if (fields.borderColor) {
            const v = normalizeColorToHex(borderColor);
            if (v) fields.borderColor.value = v;
            else if (borderColor) unmanagedExtra.push('border-color');
        }

        // Longueurs d'une ombre (<length>px : X, Y, puis flou/étendue) et
        // couleur, dans n'importe quel ordre — style.cssText sérialise la
        // couleur en tête (rgb(...) Xpx Ypx) alors qu'une saisie manuelle la
        // met souvent en queue. On extrait les longueurs par regex globale et
        // la couleur comme « reste » : un regex alterné couleur/longueurs
        // serait piégé par les rgb() qui contiennent eux-mêmes des nombres.
        const shadowParts = (value) => ({
            lengths: value.match(/-?\d+(?:\.\d+)?px/gi) || [],
            color: value.replace(/-?\d+(?:\.\d+)?px/gi, '').trim(),
        });

        if (fields.boxShadowEnable) {
            const bs = declarations['box-shadow'] || '';
            if (bs && bs !== 'none') {
                fields.boxShadowEnable.checked = true;
                const { lengths, color } = shadowParts(bs);
                // inset est hors modèle du formulaire (et ignoré par le rendu
                // vidéo) : signalé « non géré » plutôt que perdu à la réécriture.
                if (lengths.length >= 2 && lengths.length <= 4 && !/\binset\b/i.test(color)) {
                    if (fields.shadowX) fields.shadowX.value = parseFloat(lengths[0]);
                    if (fields.shadowY) fields.shadowY.value = parseFloat(lengths[1]);
                    if (fields.shadowBlur) fields.shadowBlur.value = lengths[2] ? parseFloat(lengths[2]) : '';
                    if (fields.shadowSpread) fields.shadowSpread.value = lengths[3] ? parseFloat(lengths[3]) : '';
                    if (fields.shadowColor) {
                        const c = normalizeColorToHex(color);
                        if (c) fields.shadowColor.value = c;
                        else unmanagedExtra.push('box-shadow');
                    }
                } else {
                    unmanagedExtra.push('box-shadow');
                }
            } else {
                fields.boxShadowEnable.checked = false;
            }
        }

        if (fields.textShadowEnable) {
            const ts = declarations['text-shadow'] || '';
            if (ts && ts !== 'none') {
                fields.textShadowEnable.checked = true;
                const { lengths, color } = shadowParts(ts);
                // 2 ou 3 longueurs (X, Y, flou optionnel) ; une liste d'ombres
                // multiples dépasse le modèle du formulaire → « non géré ».
                if (lengths.length === 2 || lengths.length === 3) {
                    if (fields.textShadowX) fields.textShadowX.value = parseFloat(lengths[0]);
                    if (fields.textShadowY) fields.textShadowY.value = parseFloat(lengths[1]);
                    if (fields.textShadowBlur) fields.textShadowBlur.value = lengths[2] ? parseFloat(lengths[2]) : '';
                    if (fields.textShadowColor) {
                        const c = normalizeColorToHex(color);
                        if (c) fields.textShadowColor.value = c;
                        else unmanagedExtra.push('text-shadow');
                    }
                } else {
                    unmanagedExtra.push('text-shadow');
                }
            } else {
                fields.textShadowEnable.checked = false;
            }
        }

        if (fields.position) {
            fields.position.value = declarations['position'] || '';
            ensureSelectRefresh(fields.position);
        }
        if (fields.zIndex) fields.zIndex.value = declarations['z-index'] || '';

        // Un côté absent ou à `auto` vide son champ : sinon il garderait la
        // valeur d'avant (autre emplacement, ou autre cible Titre/Infos).
        const setPxNum = (el, prop) => {
            if (!el) return;
            const m = (declarations[prop] || '').match(/(-?\d+(?:\.\d+)?)px/i);
            if (m) {
                el.value = m[1];
                return;
            }
            el.value = '';
            if (declarations[prop] && declarations[prop] !== 'auto') unmanagedExtra.push(prop);
        };
        setPxNum(fields.top, 'top');
        setPxNum(fields.right, 'right');
        setPxNum(fields.bottom, 'bottom');
        setPxNum(fields.left, 'left');

        if (fields.opacity) {
            const op = declarations['opacity'];
            if (op !== undefined && op !== '') {
                const n = parseFloat(op);
                if (!Number.isNaN(n)) fields.opacity.value = n;
                else unmanagedExtra.push('opacity');
            }
        }

        setBadgeCount(new Set(unmanaged.concat(unmanagedExtra)).size);
    }

    function buildCssFromForm() {
        const lines = [];

        const push = (prop, val) => {
            if (val === undefined || val === null) return;
            const v = `${val}`.trim();
            if (!v) return;
            lines.push(`${prop}: ${v};`);
        };

        if (fields.textColor && fields.textColor.value) push('color', fields.textColor.value);
        if (fields.fontSize && fields.fontSize.value !== '') push('font-size', `${fields.fontSize.value}px`);
        if (fields.fontFamily && fields.fontFamily.value) push('font-family', fields.fontFamily.value);
        if (fields.fontWeight && fields.fontWeight.value) push('font-weight', fields.fontWeight.value);
        if (fields.textAlign && fields.textAlign.value) push('text-align', fields.textAlign.value);

        if (fields.backgroundColor && fields.backgroundColor.value) push('background-color', fields.backgroundColor.value);
        if (fields.padding && fields.padding.value !== '') push('padding', `${fields.padding.value}px`);
        if (fields.borderRadius && fields.borderRadius.value !== '') push('border-radius', `${fields.borderRadius.value}px`);

        const bw = fields.borderWidth && fields.borderWidth.value !== '' ? `${fields.borderWidth.value}px` : '';
        const bs = fields.borderStyle && fields.borderStyle.value ? fields.borderStyle.value : '';
        const bc = fields.borderColor && fields.borderColor.value ? fields.borderColor.value : '';
        if (bw || bs || bc) {
            const style = bs || 'solid';
            const width = bw || '1px';
            const color = bc || '#000000';
            push('border', `${width} ${style} ${color}`);
        }

        if (fields.boxShadowEnable && fields.boxShadowEnable.checked) {
            const x = fields.shadowX && fields.shadowX.value !== '' ? fields.shadowX.value : '0';
            const y = fields.shadowY && fields.shadowY.value !== '' ? fields.shadowY.value : '0';
            const blur = fields.shadowBlur && fields.shadowBlur.value !== '' ? fields.shadowBlur.value : '0';
            const spread = fields.shadowSpread && fields.shadowSpread.value !== '' ? fields.shadowSpread.value : '0';
            const color = fields.shadowColor && fields.shadowColor.value ? fields.shadowColor.value : '#000000';
            push('box-shadow', `${x}px ${y}px ${blur}px ${spread}px ${color}`);
        }

        if (fields.textShadowEnable && fields.textShadowEnable.checked) {
            const x = fields.textShadowX && fields.textShadowX.value !== '' ? fields.textShadowX.value : '0';
            const y = fields.textShadowY && fields.textShadowY.value !== '' ? fields.textShadowY.value : '0';
            const blur = fields.textShadowBlur && fields.textShadowBlur.value !== '' ? fields.textShadowBlur.value : '0';
            const color = fields.textShadowColor && fields.textShadowColor.value ? fields.textShadowColor.value : '#000000';
            push('text-shadow', `${x}px ${y}px ${blur}px ${color}`);
        }

        if (fields.position && fields.position.value) push('position', fields.position.value);
        if (fields.zIndex && fields.zIndex.value !== '') push('z-index', fields.zIndex.value);
        const pushPx = (prop, el) => {
            if (!el) return;
            if (el.value === '' || el.value === null || el.value === undefined) return;
            push(prop, `${el.value}px`);
        };
        pushPx('top', fields.top);
        pushPx('right', fields.right);
        pushPx('bottom', fields.bottom);
        pushPx('left', fields.left);
        if (fields.opacity && fields.opacity.value !== '') push('opacity', fields.opacity.value);

        return lines.join('\n');
    }

    // Modifie uniquement la propriété associée au champ touché. Cette approche
    // conserve les déclarations avancées (gradient, letter-spacing, border-left,
    // etc.) au lieu de reconstruire et d'écraser toute la feuille.
    function patchCssFromField(changedField) {
        const textarea = getTextareaForTarget(activeTarget);
        const probe = document.createElement('div');
        probe.style.cssText = textarea ? (textarea.value || '') : '';
        const set = (prop, value) => {
            const normalized = value == null ? '' : String(value).trim();
            if (normalized) probe.style.setProperty(prop, normalized);
            else probe.style.removeProperty(prop);
        };
        const px = (field) => field?.value === '' ? '' : `${field.value}px`;

        switch (changedField) {
            case fields.textColor: set('color', fields.textColor.value); break;
            case fields.fontSize: set('font-size', px(fields.fontSize)); break;
            case fields.fontFamily: set('font-family', fields.fontFamily.value); break;
            case fields.fontWeight: set('font-weight', fields.fontWeight.value); break;
            case fields.textAlign: set('text-align', fields.textAlign.value); break;
            case fields.backgroundColor: set('background-color', fields.backgroundColor.value); break;
            case fields.padding: set('padding', px(fields.padding)); break;
            case fields.borderRadius: set('border-radius', px(fields.borderRadius)); break;
            case fields.borderWidth:
            case fields.borderStyle:
            case fields.borderColor: {
                const width = fields.borderWidth?.value !== '' ? `${fields.borderWidth.value}px` : '1px';
                const style = fields.borderStyle?.value || 'solid';
                const color = fields.borderColor?.value || '#000000';
                set('border', `${width} ${style} ${color}`);
                break;
            }
            case fields.boxShadowEnable:
            case fields.shadowX:
            case fields.shadowY:
            case fields.shadowBlur:
            case fields.shadowSpread:
            case fields.shadowColor:
                if (!fields.boxShadowEnable?.checked) {
                    set('box-shadow', 'none');
                } else {
                    set('box-shadow', `${fields.shadowX?.value || 0}px ${fields.shadowY?.value || 0}px ${fields.shadowBlur?.value || 0}px ${fields.shadowSpread?.value || 0}px ${fields.shadowColor?.value || '#000000'}`);
                }
                break;
            case fields.textShadowEnable:
            case fields.textShadowX:
            case fields.textShadowY:
            case fields.textShadowBlur:
            case fields.textShadowColor:
                if (!fields.textShadowEnable?.checked) {
                    set('text-shadow', 'none');
                } else {
                    set('text-shadow', `${fields.textShadowX?.value || 0}px ${fields.textShadowY?.value || 0}px ${fields.textShadowBlur?.value || 0}px ${fields.textShadowColor?.value || '#000000'}`);
                }
                break;
            case fields.position: set('position', fields.position.value); break;
            case fields.zIndex: set('z-index', fields.zIndex.value); break;
            case fields.top: set('top', px(fields.top)); break;
            case fields.right: set('right', px(fields.right)); break;
            case fields.bottom: set('bottom', px(fields.bottom)); break;
            case fields.left: set('left', px(fields.left)); break;
            case fields.opacity: set('opacity', fields.opacity.value); break;
            default: return textarea ? (textarea.value || '') : '';
        }
        return probe.style.cssText;
    }

    function refreshTargetButtons() {
        const titleActive = activeTarget === 'title';
        btnTargetTitle.classList.toggle('active', titleActive);
        btnTargetTitle.setAttribute('aria-selected', titleActive ? 'true' : 'false');
        btnTargetTitle.tabIndex = titleActive ? 0 : -1;
        btnTargetInfos.classList.toggle('active', !titleActive);
        btnTargetInfos.setAttribute('aria-selected', titleActive ? 'false' : 'true');
        btnTargetInfos.tabIndex = titleActive ? -1 : 0;
    }

    function refreshInfosPanels() {
        if (infosPanelTitle) infosPanelTitle.hidden = activeTarget !== 'title';
        if (infosPanelInfos) infosPanelInfos.hidden = activeTarget !== 'infos';
    }

    function updateAdvancedVisibility() {
        const on = !!cbAdvanced.checked;
        advancedPanel.style.display = on ? 'block' : 'none';
        // Masquer les onglets et panes du formulaire quand le mode CSS avancé est actif
        const tabsBar = root.querySelector('.gc-css-tabs');
        if (tabsBar) tabsBar.style.display = on ? 'none' : '';
        root.querySelectorAll('.gc-css-pane').forEach(p => {
            p.style.display = on ? 'none' : '';
        });
    }

    function applyCurrentCss() {
        const textarea = getTextareaForTarget(activeTarget);
        const css = cbAdvanced.checked
            ? (rawEditor.value || '')
            : ((textarea?.value || '').trim() ? textarea.value : buildCssFromForm());
        const appliedCss = applyCssToTarget(activeTarget, css);
        rawEditor.value = appliedCss;
        syncFormFromCss(activeTarget);
    }

    function switchTarget(t) {
        if (t !== 'title' && t !== 'infos') return;
        activeTarget = t;
        refreshTargetButtons();
        refreshInfosPanels();
        syncFormFromCss(activeTarget);
    }

    // Pattern d'onglets accessible : roving tabindex (seul l'onglet actif est
    // dans l'ordre de tabulation), aria-selected resynchronisé à chaque
    // activation, navigation au clavier par flèches/Home/End — même schéma que
    // les onglets de cible Titre/Infos juste en dessous.
    function activateCssTab(tab) {
        const paneId = tab.getAttribute('data-pane');
        if (!paneId) return;
        tabLinks.forEach(x => {
            const isActive = x === tab;
            x.classList.toggle('active', isActive);
            x.setAttribute('aria-selected', isActive ? 'true' : 'false');
            x.tabIndex = isActive ? 0 : -1;
        });
        root.querySelectorAll('.gc-css-pane').forEach(p => p.classList.remove('active'));
        const pane = document.getElementById(paneId);
        if (pane) pane.classList.add('active');
    }

    tabLinks.forEach(tab => {
        tab.addEventListener('click', () => activateCssTab(tab));
    });
    [...tabLinks].forEach((tab, index, tabs) => {
        tab.addEventListener('keydown', (event) => {
            let nextIndex = null;
            if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % tabs.length;
            if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + tabs.length) % tabs.length;
            if (event.key === 'Home') nextIndex = 0;
            if (event.key === 'End') nextIndex = tabs.length - 1;
            if (nextIndex === null) return;
            event.preventDefault();
            tabs[nextIndex].focus();
            tabs[nextIndex].click();
        });
    });

    btnTargetTitle.addEventListener('click', () => switchTarget('title'));
    btnTargetInfos.addEventListener('click', () => switchTarget('infos'));
    [btnTargetTitle, btnTargetInfos].forEach((tab, index, tabs) => {
        tab.addEventListener('keydown', (event) => {
            let nextIndex = null;
            if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % tabs.length;
            if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + tabs.length) % tabs.length;
            if (event.key === 'Home') nextIndex = 0;
            if (event.key === 'End') nextIndex = tabs.length - 1;
            if (nextIndex === null) return;
            event.preventDefault();
            tabs[nextIndex].focus();
            tabs[nextIndex].click();
        });
    });
    btnCopyToOther.addEventListener('click', () => {
        const from = activeTarget;
        const to = from === 'title' ? 'infos' : 'title';
        const sourceTextarea = getTextareaForTarget(from);
        const css = cbAdvanced.checked ? (rawEditor.value || '') : (sourceTextarea?.value || '');
        applyCssToTarget(to, css);
        if (to === activeTarget) syncFormFromCss(activeTarget);
    });

    cbAdvanced.addEventListener('change', () => {
        updateAdvancedVisibility();
        const textarea = getTextareaForTarget(activeTarget);
        rawEditor.value = textarea ? (textarea.value || '') : '';
    });

    btnApply.addEventListener('click', () => {
        applyCurrentCss();
    });

    const onFieldChange = (event) => {
        const css = patchCssFromField(event.currentTarget);
        const appliedCss = applyCssToTarget(activeTarget, css);
        rawEditor.value = appliedCss;
        syncFormFromCss(activeTarget);
    };

    Object.values(fields).forEach(el => {
        if (!el) return;
        const tag = (el.tagName || '').toLowerCase();
        if (tag === 'select') {
            el.addEventListener('change', onFieldChange);
        } else {
            // Certains color pickers déclenchent seulement l'événement change selon le navigateur
            el.addEventListener('input', onFieldChange);
            el.addEventListener('change', onFieldChange);
        }
    });

    let rawPreviewRaf = null;
    rawEditor.addEventListener('input', () => {
        if (!cbAdvanced.checked) return;
        if (rawPreviewRaf !== null) cancelAnimationFrame(rawPreviewRaf);
        rawPreviewRaf = requestAnimationFrame(() => {
            rawPreviewRaf = null;
            applyCssToTarget(activeTarget, rawEditor.value || '');
        });
    });
    rawEditor.addEventListener('change', () => {
        if (!cbAdvanced.checked) return;
        applyCssToTarget(activeTarget, rawEditor.value || '');
        syncFormFromCss(activeTarget);
    });

    window.gcCssAssistantSyncFromTextareas = function() {
        syncFormFromCss(activeTarget);
    };

    // Le profil par défaut est appliqué de façon asynchrone après
    // l'initialisation de ce panneau. Recalculer une dernière fois l'état
    // sur le CSS effectivement actif lorsque toute l'application est prête.
    const syncWhenAppIsReady = () => syncFormFromCss(activeTarget);
    if (window.mygcflowReady) {
        syncWhenAppIsReady();
    } else {
        window.addEventListener('mygcflow:ready', syncWhenAppIsReady, { once: true });
    }

    // Forcer la sélection initiale sur Titre
    switchTarget('title');
    updateAdvancedVisibility();
    syncFormFromCss(activeTarget);
}

// Visibilité du menu flottant : réservé au plein écran — c'est lui qui
// porte le seul bouton de sortie du mode (le panneau y est masqué).
export function applyControlBarVisibility() {
    const controlBar = document.getElementById('controlBar');
    if (!controlBar) return;
    const inFullscreen = document.querySelector('main')?.classList.contains('fullscreen-mode') === true;
    controlBar.style.display = inFullscreen ? 'flex' : 'none';
}

// Gestion du mode plein écran
function toggleFullscreenMode() {
    const btnFullscreenMode = document.getElementById('btnFullscreenMode');
    const mainElement = document.querySelector('main');
    const mapElement = document.getElementById('map');

    // Basculer l'état
    fullscreenButtonActive = !fullscreenButtonActive;

    if (fullscreenButtonActive) {
        // Activer le mode plein écran
        mainElement.classList.add('fullscreen-mode');
        applyControlBarVisibility();

        // L'état des boutons de la barre latérale est posé par
        // updateControlBar() en fin de fonction (il tient compte de la
        // présence ou non de données chargées).

        // Redimensionner la carte pour prendre tout l'espace sans bande résiduelle
        mapElement.style.height = '100%';
        mapElement.style.width = '100%';

        // Forcer le redimensionnement d'OpenLayers
        setTimeout(() => {
            window.dispatchEvent(new Event('resize'));
        }, 100);

    } else {
        // Désactiver le mode plein écran
        exitFullscreenMode();
    }

    // Mettre à jour l'apparence du bouton
    updateFullscreenButtonAppearance();

    // Mettre à jour la barre latérale
    updateControlBar();
}

function exitFullscreenMode() {
    const mainElement = document.querySelector('main');
    const mapElement = document.getElementById('map');

    // Désactiver le mode plein écran
    mainElement.classList.remove('fullscreen-mode');
    applyControlBarVisibility();

    // Restaurer la taille normale de la carte (gérée par le split-pane)
    mapElement.style.height = '100%';
    mapElement.style.width = '100%';

    // Forcer le redimensionnement d'OpenLayers
    setTimeout(() => {
        window.dispatchEvent(new Event('resize'));
    }, 100);
}

// Mettre à jour l'apparence du bouton fullscreen : icône seule dans la
// barre collante (masquée en plein écran — il ne sert qu'à y entrer, la
// sortie passe par le menu flottant). L'état pressé suit la convention des
// préréglages de disposition voisins : aria-pressed + classe .active.
function updateFullscreenButtonAppearance() {
    const btnFullscreenMode = document.getElementById('btnFullscreenMode');
    if (!btnFullscreenMode) return;

    const icon = btnFullscreenMode.querySelector('i');
    btnFullscreenMode.setAttribute('aria-pressed', String(fullscreenButtonActive));
    btnFullscreenMode.classList.toggle('active', fullscreenButtonActive);
    if (icon) {
        icon.classList.toggle('ti-minimize', fullscreenButtonActive);
        icon.classList.toggle('ti-maximize', !fullscreenButtonActive);
    }
}

// Vrai quand la sélection courante contient au moins une cache affichable :
// c'est metadata.numberOfCaches (mis à jour par bdd.js après chargement,
// filtrage ou vidage) qui pilote l'activation de Lecture/Enregistrement.
function hasAnimationData() {
    // try/catch : initUIElements() s'exécute pendant l'évaluation du module
    // (DOM déjà chargé, cf. bas de fichier), avant que bdd.js ait fini de
    // s'initialiser — l'accès à ces exports let/const lèverait alors un TDZ.
    // À cet instant, « pas de données » est de toute façon la réalité.
    try {
        // numberOfCaches reflète la sélection courante (0 possible après
        // filtrage) ; s'il est absent, on retombe sur le GeoJSON chargé.
        const count = pkg.metadata?.numberOfCaches ?? pkg.json_data?.features?.length;
        return (Number(count) || 0) > 0;
    } catch (e) {
        return false;
    }
}

// Vrai quand une base de données est chargée, indépendamment du résultat des
// filtres : totalCaches garde le total importé (0 aussi si le GPX était vide).
// Pilote l'état vide de la carte et l'inertie des sections Filtres /
// Animation / Enregistrement — qui doivent rester actives quand les filtres
// ramènent la sélection à 0, sinon on ne pourrait plus corriger la sélection.
// Exporté : frames.js s'en sert pour masquer titre et infos de la carte.
export function hasDatabase() {
    // Même garde TDZ que hasAnimationData (appel pendant l'évaluation du
    // module, avant l'initialisation de bdd.js).
    try {
        return (Number(pkg.totalCaches) || 0) > 0;
    } catch (e) {
        return false;
    }
}

// Vrai quand la base des trouvailles contient au moins une géocache issue
// d'un GPX — les Lab Caches n'y comptent pas. Pilote la présentation de la
// carte « Mes Géocaches » (import détaillé tant que hasGeocaches est faux,
// commande compacte ensuite), indépendamment du jeu animable global.
export function hasGeocaches() {
    // Même garde TDZ que hasDatabase : geocachesCount vit dans bdd.js.
    try {
        return (Number(pkg.geocachesCount) || 0) > 0;
    } catch (e) {
        return false;
    }
}

// Synchronise l'UI avec la présence de données :
// - sans base chargée, la carte affiche l'état vide (message + bouton d'import)
//   et le panneau de filtres est inerte ;
// - les actions Lecture/Enregistrement exigent en plus une sélection non vide
//   (boutons principaux désactivés, équivalents de la barre latérale masqués).
// Les panes de configuration Animation/Enregistrement restent volontairement
// actifs : ce sont des préférences globales persistées (recording_configured),
// que l'utilisateur peut régler avant tout import.
// Vidage de la base : nouveau départ, le retour sur Données redevient
// légitime même si l'utilisateur avait choisi un autre onglet avant.
export function resetMainTabChoice() {
    userPickedMainTab = false;
}

export function updateDataAvailabilityUI({ dataResolved = false } = {}) {
    if (dataResolved) dataStateResolved = true;
    const hasDb = hasDatabase();
    const hasData = hasAnimationData();

    const emptyState = document.getElementById('emptyState');
    if (emptyState) emptyState.style.display = (dataStateResolved && !hasDb) ? '' : 'none';

    // Base vide : ramener sur l'onglet Données — c'est là que se fait
    // l'import — quelle que soit la valeur mémorisée. Le basculement n'a lieu
    // qu'aux instants où l'état « base chargée ou non » vient d'être tranché
    // (dataResolved : arrivée sur la page, vidage, résolution Évolution) —
    // initTabMemory a pu restaurer un autre onglet entre-temps. Pas sur les
    // rafraîchissements ordinaires (recalcul de timing, fin d'animation…) :
    // l'utilisateur resterait sinon prisonnier de l'onglet tant que la base
    // est vide. Un hash explicite dans l'URL garde priorité, et le choix
    // mémorisé n'est pas écrasé : il reste pour la prochaine visite avec
    // des données.
    if (dataResolved && !hasDb && !window.location.hash && !userPickedMainTab) {
        const dataTab = document.querySelector('#mainTabs a[href="#data"]');
        if (dataTab) showBsTab(dataTab);
        // Base vide = état d'accueil : ramener aussi sur le sous-onglet
        // Sources — c'est là que se fait l'import — même si « Filtres &
        // affichage » était le dernier pane mémorisé. Le choix mémorisé
        // n'est pas écrasé : il reste pour la prochaine visite avec des
        // données (comme l'onglet principal ci-dessus).
        showDataSubTabProgrammatic(document.getElementById('dataSourcesTab'));
    }

    // Suggestion « prochaine étape », sous les deux cartes de sources :
    // visible uniquement quand une base est chargée ET la sélection non
    // vide — sinon c'est l'avertissement « aucun résultat » qui prend le
    // relais. Le jeu animable fait foi : des Lab Caches seuls suffisent.
    const nextStep = document.getElementById('dataNextStep');
    if (nextStep) nextStep.hidden = !hasDb || !hasData;
    const noResults = document.getElementById('dataNoResults');
    if (noResults) noResults.hidden = !hasDb || hasData;

    // État compact de la carte Mes Géocaches : avec des géocaches chargées,
    // la zone d'import détaillée cède la place à une commande secondaire
    // (cf. .data-empty-only / .data-has-only dans ui_improvements.css).
    // Des Lab Caches seuls ne compactent pas la carte — aucun GPX n'a
    // encore été importé.
    const dataPane = document.getElementById('data');
    if (dataPane) dataPane.classList.toggle('has-geocaches', hasGeocaches());

    // inert bloque interactions, focus et lecture d'écran ; .data-disabled
    // estompe visuellement la section.
    for (const id of ['filterPanel']) {
        const el = document.getElementById(id);
        if (!el) continue;
        el.inert = !hasDb;
        el.classList.toggle('data-disabled', !hasDb);
    }

    const btnStart = document.getElementById('btnStartAnimation');
    const btnRecord = document.getElementById('btnRecordAnimation');
    // Un timing invalide (champ vide, hors bornes, plage de dates incohérente,
    // mode musique sans fichier) bloque le lancement tant qu'il n'est pas
    // expliqué et corrigé — on ne démarre jamais sur un plan invalide.
    const canRun = hasData && timingInputsValid;
    if (btnStart) btnStart.disabled = !canRun;
    // Une vidéo encore en fabrication (traitement serveur, assemblage) retient
    // aussi l'enregistrement suivant ; l'aperçu, lui, reste disponible.
    if (btnRecord) btnRecord.disabled = !canRun || !!pkg.isVideoProcessing?.();
    // Titre/infos de la carte : re-évaluer quand l'état « base chargée »
    // change — syncOverlayVisibility les masque tant qu'il n'y a pas de base.
    pkg.syncOverlayVisibility?.();
    updateControlBar();
}

function updateControlBar() {
    dbgUi("=== updateControlBar ===");
    // Tous les changements d'état de lecture passent par ici : la barre de
    // chronologie suit (curseur, désactivation pendant l'enregistrement).
    pkg.refreshTimelineBar?.();
    const controlBar = document.getElementById('controlBar');
    const btnStartBar = document.getElementById('btnStartBar');
    const btnRecordBar = document.getElementById('btnRecordBar');
    const btnPauseBar = document.getElementById('btnPauseBar');
    const btnStopBar = document.getElementById('btnStopBar');
    const btnToggleFullscreen = document.getElementById('btnToggleFullscreen');
    const btnStartAnimation = document.getElementById('btnStartAnimation');
    const btnRecordAnimation = document.getElementById('btnRecordAnimation');
    const btnPauseAnimation = document.getElementById('btnPauseAnimation');

    dbgUi("Boutons trouvés:", {
        controlBar: !!controlBar,
        btnStartBar: !!btnStartBar,
        btnRecordBar: !!btnRecordBar,
        btnPauseBar: !!btnPauseBar,
        btnStopBar: !!btnStopBar,
        btnToggleFullscreen: !!btnToggleFullscreen,
        btnStartAnimation: !!btnStartAnimation
    });

    if (!controlBar) {
        dbgUi("❌ controlBar non trouvé");
        return;
    }

    // État repos/lecture : l'état explicite fait foi — les boutons d'origine
    // sont masqués dans #animationControlsSource, leur display calculé ne
    // reflète plus rien.
    const isIdle = isPlaybackIdle();

    const hasData = hasAnimationData();

    dbgUi("État détecté:", {
        playbackUiState: playbackUiState,
        isIdle: isIdle,
        hasData: hasData
    });

    // Gestion des boutons selon l'état
    dbgUi("Configuration des boutons de la barre latérale:");
    if (isIdle) {
        dbgUi("  Mode IDLE: afficher Start/Record si données, masquer Pause/Stop");
        // État repos -> afficher Start/Record (uniquement si des caches sont
        // chargées), masquer Pause/Stop
        if (btnStartBar) {
            dbgUi("    btnStartBar avant:", window.getComputedStyle(btnStartBar).display);
            btnStartBar.style.setProperty('display', hasData ? 'flex' : 'none', 'important');
            dbgUi("    btnStartBar après:", window.getComputedStyle(btnStartBar).display);
        }
        if (btnRecordBar) {
            dbgUi("    btnRecordBar avant:", window.getComputedStyle(btnRecordBar).display);
            btnRecordBar.style.setProperty('display', hasData ? 'flex' : 'none', 'important');
            // Même blocage que le bouton Export d'origine (timing, destination).
            btnRecordBar.disabled = btnRecordAnimation ? btnRecordAnimation.disabled : true;
            dbgUi("    btnRecordBar après:", window.getComputedStyle(btnRecordBar).display);
        }
        if (btnPauseBar) {
            dbgUi("    btnPauseBar avant:", window.getComputedStyle(btnPauseBar).display);
            btnPauseBar.style.setProperty('display', 'none', 'important');
            dbgUi("    btnPauseBar après:", window.getComputedStyle(btnPauseBar).display);
        }
        if (btnStopBar) {
            dbgUi("    btnStopBar avant:", window.getComputedStyle(btnStopBar).display);
            btnStopBar.style.setProperty('display', 'none', 'important');
            dbgUi("    btnStopBar après:", window.getComputedStyle(btnStopBar).display);
        }
    } else {
        dbgUi("  Mode RUNNING: masquer Start/Record, afficher Pause/Stop");
        // Animation/enregistrement en cours -> masquer Start/Record, afficher Pause/Stop
        if (btnStartBar) {
            dbgUi("    btnStartBar avant:", window.getComputedStyle(btnStartBar).display);
            btnStartBar.style.setProperty('display', 'none', 'important');
            dbgUi("    btnStartBar après:", window.getComputedStyle(btnStartBar).display);
        }
        if (btnRecordBar) {
            dbgUi("    btnRecordBar avant:", window.getComputedStyle(btnRecordBar).display);
            btnRecordBar.style.setProperty('display', 'none', 'important');
            dbgUi("    btnRecordBar après:", window.getComputedStyle(btnRecordBar).display);
        }
        if (btnPauseBar) {
            dbgUi("    btnPauseBar avant:", window.getComputedStyle(btnPauseBar).display);
            btnPauseBar.style.setProperty('display', 'flex', 'important');
            dbgUi("    btnPauseBar après:", window.getComputedStyle(btnPauseBar).display);
        }
        if (btnStopBar) {
            dbgUi("    btnStopBar avant:", window.getComputedStyle(btnStopBar).display);
            btnStopBar.style.setProperty('display', 'flex', 'important');
            dbgUi("    btnStopBar après:", window.getComputedStyle(btnStopBar).display);
        }
    }

    // Toujours afficher le bouton pour basculer plein écran quand la barre est visible
    if (btnToggleFullscreen) {
        btnToggleFullscreen.style.display = 'flex';
        const iconToggle = btnToggleFullscreen.querySelector('i');
        const isFs = document.querySelector('main').classList.contains('fullscreen-mode');
        // Icône Tabler selon l'état. L'ancien code posait un textContent Material
        // ('fullscreen'/'fullscreen_exit') qui s'affichait en toutes lettres à côté
        // du glyphe sur les éléments .ti. Le nom accessible et la tooltip sont
        // désormais portés statiquement par le HTML (aria-label + data-bs-title) ;
        // on ne touche donc plus à .title, qui doublerait la tooltip Bootstrap.
        if (iconToggle) {
            iconToggle.classList.toggle('ti-minimize', isFs);
            iconToggle.classList.toggle('ti-maximize', !isFs);
        }
    }

    // Synchroniser l'icône Pause/Play
    if (btnPauseBar && btnPauseAnimation) {
        // Même blocage que le bouton d'origine : pas de pause pendant un
        // enregistrement (cf. clickRecordAnimation).
        btnPauseBar.disabled = btnPauseAnimation.disabled;
        const isPaused = btnPauseAnimation.classList.contains('restart');
        const icon = btnPauseBar.querySelector('i');
        // Icône Tabler selon l'état (même correctif que le bouton plein écran :
        // l'ancien textContent Material 'play_arrow'/'pause' s'affichait en toutes
        // lettres sur l'élément .ti).
        // .green est stylé dans theme.css ; l'état « en cours » garde le fond
        // d'accent par défaut des boutons (les anciennes classes 'yellow' /
        // 'darken-2' venaient de Materialize et ne stylaient plus rien).
        if (isPaused) {
            btnPauseBar.classList.add('green');
            if (icon) { icon.classList.add('ti-player-play'); icon.classList.remove('ti-player-pause'); }
        } else {
            btnPauseBar.classList.remove('green');
            if (icon) { icon.classList.add('ti-player-pause'); icon.classList.remove('ti-player-play'); }
        }
    }

    // Actions rapides de la barre d'outils collante : mêmes bascules
    // repos/lecture que la barre flottante. Le bouton Pause y reproduit
    // aussi l'état « Continuer » (classe .restart + libellé) du bouton
    // d'origine, qui est la source de vérité.
    const qPreview = document.getElementById('btnQuickPreview');
    const qExport = document.getElementById('btnQuickExport');
    const qPause = document.getElementById('btnQuickPause');
    const qStop = document.getElementById('btnQuickStop');
    if (qPreview && qExport && qPause && qStop) {
        if (isIdle) {
            qPreview.hidden = false;
            qExport.hidden = false;
            qPause.hidden = true;
            qStop.hidden = true;
            qPreview.disabled = btnStartAnimation ? btnStartAnimation.disabled : true;
            qExport.disabled = btnRecordAnimation ? btnRecordAnimation.disabled : true;
        } else {
            qPreview.hidden = true;
            qExport.hidden = true;
            qPause.hidden = false;
            qStop.hidden = false;
            if (btnPauseAnimation) {
                const isPaused = btnPauseAnimation.classList.contains('restart');
                qPause.disabled = btnPauseAnimation.disabled;
                qPause.title = btnPauseAnimation.title;
                qPause.classList.toggle('restart', isPaused);
                const qIcon = qPause.querySelector('i');
                const qLabel = qPause.querySelector('.animation-pause-label');
                if (qLabel) qLabel.textContent = isPaused
                    ? (btnPauseAnimation.dataset.continueText || 'Continuer')
                    : (btnPauseAnimation.dataset.pauseText || 'Pause');
                if (qIcon) {
                    qIcon.classList.toggle('ti-player-play', isPaused);
                    qIcon.classList.toggle('ti-player-pause', !isPaused);
                }
            }
        }
    }

    // Bouton « Aperçu du trajet » : le toggle n'est permis qu'au repos ; un
    // lancement a déjà fermé l'aperçu côté carte (resetTravelTrail), il reste
    // à refléter l'état (pressed/disabled) dans l'onglet. Idem pour l'aperçu
    // du flash (fermé côté carte par createFlashElements).
    syncTrailPreviewButton();
    syncFlashPreviewButton();
}

// Quitte le plein écran s'il est actif. Appelé en fin d'export : on enregistre
// le plus souvent en plein écran, où l'écran « Vidéo prête » et le panneau
// (liste des dernières vidéos) ne sont pas visibles.
export function leaveFullscreenMode() {
    if (document.querySelector('main')?.classList.contains('fullscreen-mode')) {
        toggleFullscreenFromButton();
    }
}

// Bouton de bascule plein écran depuis la barre latérale
function toggleFullscreenFromButton(){
    const mainElement = document.querySelector('main');
    const isFs = mainElement.classList.contains('fullscreen-mode');
    // Si on est déjà en fullscreen, on veut quitter
    if (isFs) {
        fullscreenButtonActive = true; // Pour forcer la bascule
    }
    toggleFullscreenMode();
}

// Fonction pour activer/désactiver le bouton de calage musique et la checkbox
// selon si un fichier est chargé. Le mode « Sur la musique » est également
// impossible sans fichier : son radio est désactivé plutôt que de produire
// une erreur obscure au clic.
function updateAudioDurationButton() {
    const btn = document.getElementById('btnSetDurationFromAudio');
    const cbAudio = document.getElementById('cbRecordAudioEnable');
    const radioMusic = document.getElementById('rhythmModeMusic');
    const hasFile = musicTrack.hasFile();

    // Bouton de durée
    if (btn) {
        if (hasFile) {
            btn.classList.remove('disabled');
        } else {
            btn.classList.add('disabled');
        }
    }

    if (radioMusic) {
        radioMusic.disabled = !hasFile;
        const wrapper = radioMusic.closest('.form-selectgroup-item');
        if (wrapper) wrapper.title = hasFile ? '' : t('Sélectionnez d\'abord un fichier audio');
    }

    // Checkbox : décochée sans fichier. Avec un fichier, elle garde l'état
    // posé par l'appelant (cochée pour une musique choisie, la préférence
    // pour une musique rechargée au démarrage).
    // Musique illisible : elle ne peut pas être incluse (excludeUnreadableMusic).
    if (cbAudio) {
        const includable = hasFile && !musicTrack.isUnreadable();
        cbAudio.disabled = !includable;
        if (!includable) cbAudio.checked = false;
    }
    const btnRemove = document.getElementById('btnAudioFileRemove');
    if (btnRemove) btnRemove.hidden = !hasFile;
    syncMusicTabDot();
    renderPlaylistEditor();
}

// Nom du fichier audio choisi, avec ses métadonnées en infobulle. Le nom vient
// du disque : il est posé en texte, jamais interprété comme du HTML (un `<`
// est permis dans un nom de fichier sous Linux).
async function displayAudioFileInfo(file) {
    const infoDiv = document.getElementById('audioFileInfo');
    if (!infoDiv) return;
    const name = document.createElement('strong');
    name.textContent = file.name;
    infoDiv.replaceChildren(name);
    try {
        await addAudioMetadataTooltip(file, infoDiv);
    } catch(e) {
        console.warn('Erreur lors de l\'affichage des infos audio:', e);
    }
}

// Remet le message par défaut — et retire l'infobulle du fichier précédent,
// qui restait sinon accrochée à « Aucune musique sélectionnée ».
function hideAudioFileInfo() {
    const infoDiv = document.getElementById('audioFileInfo');
    if (!infoDiv) return;
    disposeAudioFileTooltip(infoDiv);
    const empty = document.createElement('em');
    empty.textContent = t('Aucune musique sélectionnée');
    infoDiv.replaceChildren(empty);
}

// Tabler 1.4.0 n'expose pas window.bootstrap : l'API est publiée sous
// window.tabler. On résout l'une ou l'autre.
function audioTooltipApi() {
    const BS = window.bootstrap || window.tabler;
    return BS && BS.Tooltip ? BS.Tooltip : null;
}

function disposeAudioFileTooltip(element) {
    try { audioTooltipApi()?.getInstance(element)?.dispose(); } catch(_) {}
    element.removeAttribute('data-bs-toggle');
}

// Infobulle des métadonnées du fichier. Son contenu est un nœud DOM rempli en
// texte (pas une chaîne HTML) : nom et type de fichier n'y sont jamais
// interprétés. L'infobulle précédente est supprimée avant d'en poser une
// nouvelle, sinon chaque sélection en empilait une de plus sur l'élément.
async function addAudioMetadataTooltip(file, element) {
    const Tooltip = audioTooltipApi();
    if (!Tooltip) return;
    let duration = t('Non disponible');
    try {
        // Durée exacte (décodée) déjà connue pour la musique courante ; les
        // métadonnées n'en sont qu'une estimation.
        const seconds = (musicTrack.file() === file && Number.isFinite(musicFileDurationMs))
            ? musicFileDurationMs / 1000
            : await getAudioDuration(file);
        if (Number.isFinite(seconds) && seconds > 0) {
            duration = `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`;
        }
    } catch(_) { /* durée illisible : « Non disponible » */ }
    // Un autre fichier a pu être choisi, ou la musique retirée, pendant la
    // lecture de la durée : ne pas accrocher une infobulle périmée.
    if (musicTrack.file() !== file) return;

    const sizeKB = Math.round(file.size / 1024);
    const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
    // Libellés traduits hors des template literals : l'extracteur Babel ne
    // voit pas les t() imbriqués.
    const rows = [
        [t('Taille'), `${sizeKB} KB (${sizeMB} MB)`],
        [t('Type'), file.type || t('Type inconnu')],
        [t('Durée'), duration],
        [t('Modifié'), pkg.formatDateDisplay(new Date(file.lastModified))],
    ];
    const content = document.createElement('div');
    content.style.maxWidth = '300px';
    const title = document.createElement('strong');
    title.textContent = file.name;
    const details = document.createElement('small');
    for (const [label, value] of rows) {
        details.append(document.createElement('br'), `${label}: ${value}`);
    }
    content.append(title, details);

    disposeAudioFileTooltip(element);
    // data-bs-toggle seul : il sert au masquage au clic (initBsTooltips).
    element.setAttribute('data-bs-toggle', 'tooltip');
    new Tooltip(element, { title: content, html: true, placement: 'top' });
}

// Fonction pour extraire la durée d'un fichier audio.
// Mise en cache par identité de fichier (nom + taille + mtime) : relire les
// métadonnées à chaque frappe d'un champ de timing recréait un objet Audio et
// un blob URL à chaque fois, sans aucun changement de durée à la clé.
async function getAudioDuration(file) {
    const key = `${file.name}|${file.size}|${file.lastModified}`;
    if (audioDurationCache.has(key)) return audioDurationCache.get(key);
    const promise = new Promise((resolve, reject) => {
        try {
            const audio = new Audio();
            const url = URL.createObjectURL(file);

            audio.addEventListener('loadedmetadata', () => {
                URL.revokeObjectURL(url);
                resolve(audio.duration);
            });

            audio.addEventListener('error', () => {
                URL.revokeObjectURL(url);
                reject(new Error(t('Erreur lors du chargement du fichier audio')));
            });

            audio.src = url;
        } catch(e) {
            reject(e);
        }
    });
    audioDurationCache.set(key, promise);
    // Un échec ne doit pas être mémorisé : retirer la promesse rejetée pour
    // permettre une nouvelle tentative.
    promise.catch(() => audioDurationCache.delete(key));
    return promise;
}

// Musique déposée sur la fenêtre (glisser-déposer, cf. bdd.js et
// evolution_data.js) : ouvre Animation > Musique pour qu'on la voie arriver,
// puis la traite comme une musique choisie au sélecteur.
export function dropMusicFile(file) {
    // Pendant une capture, la musique de la vidéo en cours changerait.
    if (pkg.isRecordingActive?.()) {
        pkg.showToast?.(t('Attendez la fin de l\'enregistrement pour changer de musique.'), 'warning', t('Musique'), 4000);
        return null;
    }
    showBsTab(document.querySelector('#mainTabs a[href="#animation"]'));
    showBsTab(document.getElementById('musicConfigTab'));
    // Le champ fichier garde l'ancienne sélection : le vider évite qu'un
    // « Parcourir… » annulé ensuite ne la fasse revenir.
    if (inputAudioFile) inputAudioFile.value = '';
    return selectMusic(file);
}

// Musique choisie par l'utilisateur (sélecteur de fichier, dépôt, ou liste
// des récentes). `serverName` : déjà copiée sur le serveur (musique récente),
// rien à renvoyer ; `startSeconds` : son point de départ.
// `playlist` : morceaux dont `file` est l'enchaînement (vide pour une musique
// seule) ; `lockRhythm` : caler la durée de la vidéo sur elle — sauf à la
// recomposition d'un enchaînement, qui garde le mode de rythme en cours.
// `replacesRecent` : musique récente que celle-ci remplace (version précédente
// d'un enchaînement en cours de modification).
async function selectMusic(file, {
    serverName = null, startSeconds = 0, endSeconds = 0, playlist = [], lockRhythm = true, replacesRecent = null,
} = {}) {
    // Une écoute en cours jouerait encore l'ancienne musique.
    if (pkg.isListeningToMusic?.()) pkg.stopBackgroundMusic();
    if (pkg.options?.record?.audio) pkg.options.record.audio.playlist = playlist;
    // Devient la musique courante ; sa copie vers le serveur part aussitôt,
    // en tâche de fond (sauf si elle y est déjà).
    musicTrack.select(file, { serverName });
    // Durée de l'ancienne musique oubliée : le point de départ ne doit pas
    // être borné par elle en attendant l'analyse de la nouvelle.
    musicFileDurationMs = null;
    applyMusicBounds();
    if (cbRecordAudioEnable) cbRecordAudioEnable.checked = true;
    // Le point de départ de la musique précédente ne vaut pas pour celle-ci.
    if (inputAudioStart) inputAudioStart.value = String(startSeconds);
    if (inputAudioEnd) inputAudioEnd.value = endSeconds > 0 ? String(endSeconds) : '';
    // Le réglage qui change ici est « Inclure la musique », coché juste
    // au-dessus : c'est lui que l'indicateur doit confirmer. Le champ fichier
    // n'est pas suivi, sans quoi l'indicateur s'allumerait sur le dernier
    // champ manipulé, sans rapport. La musique précédente est oubliée avant
    // (rememberMusic) : cette sauvegarde ne doit plus la retenir. Le point de
    // départ, lui, est relu par rememberMusic une fois la copie connue, donc
    // après changeRecordValues.
    rememberMusic(file, { replacesRecent });
    changeRecordValues(cbRecordAudioEnable);
    const duration = await showCurrentMusic(file);
    // Une musique choisie cale d'office la durée de la vidéo dessus —
    // équivalent du bouton « Caler sur la musique ». null = lecture périmée
    // (un autre fichier a suivi) ou durée illisible : on ne change alors pas
    // le mode.
    if (lockRhythm && Number.isFinite(duration) && duration > 0) {
        const wasLocked = isMusicLocked();
        setRhythmMode('music');
        if (!wasLocked) pkg.showToast && pkg.showToast(t('Durée de l\'animation calée sur la musique'), 'info', t('Musique'), 3000);
    }
}

// Plus de musique : champ vidé (sélecteur annulé, ou bouton « Retirer »).
function clearMusic() {
    if (pkg.isListeningToMusic?.()) pkg.stopBackgroundMusic();
    musicTrack.clear();
    if (inputAudioFile) inputAudioFile.value = '';
    const audio = pkg.options?.record?.audio;
    if (audio) {
        audio.file = '';
        audio.fileName = '';
        audio.startSeconds = 0;
        audio.endSeconds = 0;
        audio.playlist = [];
    }
    if (inputAudioEnd) inputAudioEnd.value = '';
    if (inputAudioStart) inputAudioStart.value = '0';
    hideAudioFileInfo();
    // Revenir au mode rythme si la durée était calée sur cette musique.
    if (isMusicLocked()) setRhythmMode('rate');
    if (cbRecordAudioEnable) {
        cbRecordAudioEnable.checked = false;
        cbRecordAudioEnable.disabled = true;
    }
    refreshMusicDuration();
    updateAudioDurationButton();
    // Plus de musique courante : la liste propose toutes les récentes.
    renderRecentMusicMenu();
    saveRecordSettings(null);
}

// Affiche la musique devenue courante et lit sa durée : le fichier n'est
// utilisable qu'une fois ses métadonnées lues. Renvoie la durée utile (ms),
// ou null si un autre fichier a suivi ou si la durée est illisible.
async function showCurrentMusic(file) {
    const infoDiv = document.getElementById('audioFileInfo');
    if (infoDiv) {
        infoDiv.innerHTML = '<span class="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>' + t('Chargement de la musique...');
    }
    const btnDuration = document.getElementById('btnSetDurationFromAudio');
    if (btnDuration) btnDuration.classList.add('disabled');
    const duration = await refreshMusicDuration();
    // Un autre fichier a pu être choisi entre-temps : n'afficher les infos
    // que si c'est toujours celui-ci.
    if (musicTrack.file() === file) await displayAudioFileInfo(file);
    updateAudioDurationButton();
    return duration;
}

// Retient la musique dans les préférences, pour la recharger au prochain
// démarrage — une fois sa copie sur le serveur faite. D'ici là, la musique
// précédente est oubliée : en cas d'échec de copie, on ne recharge pas une
// musique que l'utilisateur a remplacée.
function rememberMusic(file, { replacesRecent = null } = {}) {
    const audio = pkg.options?.record?.audio;
    if (!audio) return;
    audio.file = '';
    audio.fileName = '';
    musicTrack.serverName(file).then((name) => {
        if (!name || musicTrack.file() !== file) return;
        audio.file = name;
        audio.fileName = file.name;
        // En tête des musiques récentes, avec son point de départ — et ses
        // morceaux pour un enchaînement, qui se remodifie une fois repris.
        const entry = {
            file: name,
            name: file.name,
            start: Math.max(0, Number(audio.startSeconds) || 0),
            end: Math.max(0, Number(audio.endSeconds) || 0),
        };
        if (audio.playlist?.length) entry.playlist = audio.playlist;
        const kept = replacesRecent && replacesRecent !== name
            ? withoutRecentMusic(audio.recent, replacesRecent) : audio.recent;
        audio.recent = withRecentMusic(kept, entry);
        renderRecentMusicMenu();
        saveRecordSettings(null);
    });
}

// Menu « Récentes » : les musiques déjà utilisées, la courante cochée. Masqué
// tant qu'il n'offre rien d'autre que la musique courante.
function renderRecentMusicMenu() {
    const wrapper = document.getElementById('recentMusicDropdown');
    const menu = document.getElementById('recentMusicMenu');
    if (!wrapper || !menu) return;
    const audio = pkg.options?.record?.audio || {};
    const recent = Array.isArray(audio.recent) ? audio.recent : [];
    const current = musicTrack.hasFile() ? audio.file : '';
    wrapper.hidden = !recent.some((r) => r.file !== current);
    const items = recent.map((entry) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'dropdown-item d-flex align-items-center gap-2';
        item.dataset.file = entry.file;
        const isCurrent = entry.file === current;
        if (isCurrent) {
            item.classList.add('active');
            item.setAttribute('aria-current', 'true');
        }
        const check = document.createElement('i');
        check.className = `ti ti-check${isCurrent ? '' : ' invisible'}`;
        check.setAttribute('aria-hidden', 'true');
        const name = document.createElement('span');
        name.className = 'text-truncate';
        name.textContent = entry.name;
        item.append(check, name);
        if (entry.start > 0) {
            const start = document.createElement('small');
            start.className = 'text-muted ms-auto';
            start.textContent = t('à partir de ${s}', { s: formatDurationHuman(entry.start * 1000) });
            item.append(start);
        }
        const li = document.createElement('li');
        li.className = 'recent-music-entry';
        li.append(item);
        // Retrait de la liste, avec sa copie du dossier audio/ — pas pour la
        // musique courante, que l'export peut encore lire.
        if (!isCurrent) {
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'btn btn-sm btn-ghost-secondary recent-music-remove';
            remove.dataset.removeFile = entry.file;
            const label = t('Retirer « ${name} » des musiques récentes', { name: entry.name });
            remove.setAttribute('aria-label', label);
            remove.title = label;
            const icon = document.createElement('i');
            icon.className = 'ti ti-x';
            icon.setAttribute('aria-hidden', 'true');
            remove.append(icon);
            li.append(remove);
        }
        return li;
    });
    // Place occupée par les copies (refreshRecentMusicStorage, à l'ouverture).
    const divider = document.createElement('li');
    const hr = document.createElement('hr');
    hr.className = 'dropdown-divider';
    divider.append(hr);
    const storage = document.createElement('li');
    const storageText = document.createElement('span');
    storageText.id = 'recentMusicStorage';
    storageText.className = 'dropdown-item-text small text-muted';
    storageText.title = t('Les musiques choisies sont copiées pour l\'export ; les copies qui ne servent plus sont supprimées.');
    storage.append(storageText);
    menu.replaceChildren(...items, divider, storage);
    refreshRecentMusicStorage();
}

// Place occupée par les copies des musiques (dossier audio/ du serveur).
async function refreshRecentMusicStorage() {
    const text = document.getElementById('recentMusicStorage');
    if (!text) return;
    try {
        const data = await (await fetch('/api/audio')).json();
        const size = pkg.formatVideoSize?.(data?.total_bytes) || '';
        text.textContent = size ? t('Copies des musiques : ${size}', { size }) : '';
        text.parentElement.hidden = !size;
    } catch (e) {
        text.parentElement.hidden = true;
    }
}

// Retire une musique des récentes, et sa copie du dossier audio/ du serveur
// (l'original, chez l'utilisateur, n'est pas touché). Refusé pendant un
// export, qui peut la lire : elle reste alors dans la liste.
async function removeRecentMusic(serverName) {
    const audio = pkg.options?.record?.audio;
    if (!audio?.recent?.some((r) => r.file === serverName)) return;
    if (musicTrack.hasFile() && audio.file === serverName) return;
    let result = null;
    try {
        const response = await fetch('/api/audio/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ file: serverName }),
        });
        result = await response.json().catch(() => null);
    } catch (e) {
        console.warn('Musique récente non retirée:', e);
    }
    if (!result?.success) {
        pkg.showToast?.(result?.message || t('La musique n\'a pas pu être retirée.'), 'error', t('Musique'), 5000);
        return;
    }
    audio.recent = withoutRecentMusic(audio.recent, serverName);
    renderRecentMusicMenu();
    saveRecordSettings(null);
}

// ----- Enchaînement de plusieurs morceaux -----
//
// Le serveur assemble les morceaux en une seule musique
// (audio_library.build_playlist_mix : volumes équilibrés, blancs retirés aux
// raccords, fondu enchaîné), choisie ensuite comme une autre (selectMusic) :
// départ, boucle, fondus, forme d'onde, écoute et exports n'ont rien de
// particulier à savoir. La liste (audio.playlist) est gardée pour être
// modifiée : chaque modification refait l'assemblage — ou le retrouve, le
// serveur le nommant d'après ses morceaux.

// Jeton de la dernière recomposition demandée : une demande plus récente rend
// les précédentes caduques. `playlistBusy` : envoi ou assemblage en cours,
// commandes de la liste inactives. `var` : renderPlaylistEditor peut servir
// pendant l'évaluation du module (initUIElements), avant cette ligne.
var playlistToken = 0;
var playlistBusy = false;

function setPlaylistStatus(text) {
    const status = document.getElementById('musicPlaylistStatus');
    if (!status) return;
    status.textContent = text || '';
    status.hidden = !text;
}

// Liste des morceaux et ses commandes. Visible avec une musique lisible ; la
// liste et le fondu, à partir de deux morceaux.
function renderPlaylistEditor() {
    const box = document.getElementById('musicPlaylist');
    const list = document.getElementById('musicPlaylistTracks');
    if (!box || !list) return;
    const audio = pkg.options?.record?.audio || {};
    const playlist = Array.isArray(audio.playlist) ? audio.playlist : [];
    const chained = playlist.length >= 2;
    box.hidden = !musicTrack.hasFile() || musicTrack.isUnreadable();
    list.hidden = !chained;
    const crossfadeBox = document.getElementById('audioPlaylistCrossfadeBox');
    if (crossfadeBox) crossfadeBox.hidden = !chained;
    if (cbAudioPlaylistCrossfade) cbAudioPlaylistCrossfade.disabled = playlistBusy;
    if (inputAudioPlaylistCrossfadeSeconds) {
        inputAudioPlaylistCrossfadeSeconds.disabled = playlistBusy || !cbAudioPlaylistCrossfade?.checked;
    }
    const add = document.getElementById('btnAudioAddTrack');
    if (add) add.disabled = playlistBusy || playlist.length >= PLAYLIST_MAX;

    list.replaceChildren(...playlist.map((track, index) => {
        const row = document.createElement('div');
        row.className = 'music-playlist-track-row';
        const name = document.createElement('span');
        name.className = 'music-playlist-track-name';
        name.textContent = track.name;
        name.title = track.name;
        const duration = document.createElement('small');
        duration.className = 'text-muted music-playlist-track-duration';
        duration.textContent = trackDurationText(track.duration);
        row.append(name, duration);
        const values = { name: track.name };
        for (const [action, icon, label, atEdge] of [
            ['up', 'ti-arrow-up', t('Monter « ${name} »', values), index === 0],
            ['down', 'ti-arrow-down', t('Descendre « ${name} »', values), index === playlist.length - 1],
            ['remove', 'ti-x', t('Retirer « ${name} » de l\'enchaînement', values), false],
        ]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn btn-sm btn-ghost-secondary';
            button.dataset.action = action;
            button.dataset.index = String(index);
            button.setAttribute('aria-label', label);
            button.title = label;
            button.disabled = atEdge || playlistBusy;
            const i = document.createElement('i');
            i.className = `ti ${icon}`;
            i.setAttribute('aria-hidden', 'true');
            button.append(i);
            row.append(button);
        }
        const li = document.createElement('li');
        li.className = 'music-playlist-track';
        li.append(row);
        return li;
    }));
}

// Recompose la musique à partir de `tracks` : l'enchaînement assemblé par le
// serveur, ou le morceau seul s'il n'en reste qu'un. Le point de départ et le
// mode de rythme sont gardés.
async function applyPlaylist(tracks) {
    const audio = pkg.options?.record?.audio;
    if (!audio || !tracks?.length) return;
    if (pkg.isRecordingActive?.()) {
        pkg.showToast?.(t('Attendez la fin de l\'enregistrement pour changer de musique.'), 'warning', t('Musique'), 4000);
        return;
    }
    const token = ++playlistToken;
    playlistBusy = true;
    setPlaylistStatus(t('Préparation de l\'enchaînement…'));
    renderPlaylistEditor();
    try {
        let serverName;
        let displayName;
        let playlist = [];
        if (tracks.length >= 2) {
            const response = await fetch('/api/audio/mix', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tracks: tracks.map((track) => track.file),
                    crossfade_seconds: audio.playlistCrossfade !== false
                        ? normalizeFadeSeconds(audio.playlistCrossfadeSeconds, AUDIO_PLAYLIST_CROSSFADE_SECONDS) : 0,
                }),
            });
            const result = await response.json().catch(() => null);
            if (token !== playlistToken) return;
            if (!result?.success || !result.file) {
                throw new Error(result?.message || t('Les morceaux n\'ont pas pu être enchaînés.'));
            }
            playlist = tracks.map((track, index) => ({
                file: track.file,
                name: track.name,
                duration: result.tracks?.[index]?.duration_seconds || track.duration || 0,
            }));
            serverName = result.file;
            displayName = playlistDisplayName(playlist);
        } else {
            // Un seul morceau restant : il redevient une musique seule.
            serverName = tracks[0].file;
            displayName = tracks[0].name;
        }
        const file = await fetchServerMusic(serverName, displayName);
        if (token !== playlistToken) return;
        if (!file) throw new Error(t('Un des morceaux est introuvable sur le serveur.'));
        if (inputAudioFile) inputAudioFile.value = '';
        await selectMusic(file, {
            serverName,
            startSeconds: Math.max(0, Number(audio.startSeconds) || 0),
            playlist,
            lockRhythm: isMusicLocked(),
            // L'enchaînement modifié remplace sa version précédente dans les
            // musiques récentes, au lieu de s'y ajouter à chaque retouche.
            replacesRecent: audio.playlist?.length >= 2 ? audio.file : null,
        });
    } catch (e) {
        if (token !== playlistToken) return;
        console.warn('Enchaînement non appliqué:', e);
        pkg.showToast?.(e?.message || t('Les morceaux n\'ont pas pu être enchaînés.'), 'error', t('Musique'), 6000);
    } finally {
        if (token === playlistToken) {
            playlistBusy = false;
            setPlaylistStatus('');
            renderPlaylistEditor();
        }
    }
}

// Ajoute `file` après la musique courante (ou à la fin de l'enchaînement) :
// le morceau est d'abord copié sur le serveur, comme toute musique.
async function addPlaylistTrack(file) {
    if (!file || !musicTrack.hasFile() || playlistBusy) return;
    const audio = pkg.options?.record?.audio;
    if (!audio) return;
    playlistBusy = true;
    setPlaylistStatus(t('Envoi du morceau…'));
    renderPlaylistEditor();
    const [currentName, addedName] = await Promise.all([musicTrack.serverName(), musicTrack.serverName(file)]);
    playlistBusy = false;
    setPlaylistStatus('');
    if (!currentName || !addedName) {
        renderPlaylistEditor();
        pkg.showToast?.(t('Le morceau n\'a pas pu être envoyé au serveur.'), 'error', t('Musique'), 6000);
        return;
    }
    const current = {
        file: currentName,
        name: audio.fileName || musicTrack.file()?.name || currentName,
        duration: (musicFileDurationMs || 0) / 1000,
    };
    await applyPlaylist(playlistWith(audio.playlist, current, { file: addedName, name: file.name, duration: 0 }));
}

// Le fondu entre les morceaux a changé : l'enchaînement est refait.
function rebuildPlaylist() {
    const playlist = pkg.options?.record?.audio?.playlist;
    if (playlist?.length >= 2) applyPlaylist(playlist);
    else renderPlaylistEditor();
}

function setupPlaylistEditor() {
    const input = document.getElementById('inputAudioAddFile');
    document.getElementById('btnAudioAddTrack')?.addEventListener('click', () => input?.click());
    input?.addEventListener('change', () => {
        const file = input.files?.[0];
        // Vidé : choisir de nouveau le même fichier redéclenche 'change'.
        input.value = '';
        if (file) addPlaylistTrack(file);
    });
    document.getElementById('musicPlaylistTracks')?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-action]');
        if (!button || playlistBusy) return;
        const playlist = pkg.options?.record?.audio?.playlist || [];
        const index = Number(button.dataset.index);
        if (button.dataset.action === 'up') applyPlaylist(playlistMoved(playlist, index, -1));
        else if (button.dataset.action === 'down') applyPlaylist(playlistMoved(playlist, index, 1));
        else if (button.dataset.action === 'remove') applyPlaylist(playlistWithout(playlist, index));
    });
    cbAudioPlaylistCrossfade = document.getElementById('cbAudioPlaylistCrossfade');
    inputAudioPlaylistCrossfadeSeconds = document.getElementById('inputAudioPlaylistCrossfadeSeconds');
    for (const field of [cbAudioPlaylistCrossfade, inputAudioPlaylistCrossfadeSeconds]) {
        field?.addEventListener('change', () => {
            changeRecordValues();
            rebuildPlaylist();
        });
    }
}

// Reprend une musique récente : déjà sur le serveur, elle n'est pas renvoyée,
// et retrouve son point de départ. Disparue du dossier audio/, elle quitte la
// liste.
async function loadRecentMusic(serverName) {
    const audio = pkg.options?.record?.audio;
    const entry = audio?.recent?.find((r) => r.file === serverName);
    if (!entry || (musicTrack.hasFile() && audio.file === serverName)) return;
    if (pkg.isRecordingActive?.()) {
        pkg.showToast?.(t('Attendez la fin de l\'enregistrement pour changer de musique.'), 'warning', t('Musique'), 4000);
        return;
    }
    let file;
    try {
        file = await fetchServerMusic(entry.file, entry.name);
    } catch (e) {
        console.warn('Musique récente non rechargée:', e);
        pkg.showToast?.(t('Erreur lors de la lecture du fichier audio'), 'error', t('Musique'), 4000);
        return;
    }
    if (!file) {
        audio.recent = withoutRecentMusic(audio.recent, entry.file);
        renderRecentMusicMenu();
        saveRecordSettings(null);
        pkg.showToast?.(t('« ${name} » n\'est plus disponible : elle a été retirée de la liste.', { name: entry.name }),
            'warning', t('Musique'), 5000);
        return;
    }
    if (inputAudioFile) inputAudioFile.value = '';
    await selectMusic(file, {
        serverName: entry.file, startSeconds: entry.start || 0, endSeconds: entry.end || 0, playlist: entry.playlist || [],
    });
}

// Musique déjà copiée dans le dossier audio/ du serveur, rechargée sous son
// nom d'origine. null si elle n'y est plus (404) ; rejette sur une autre
// erreur (serveur occupé), qui ne prouve pas qu'elle a disparu.
async function fetchServerMusic(serverName, displayName) {
    const response = await fetch(`/audio/${encodeURIComponent(serverName)}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    return new File([blob], displayName || serverName, { type: blob.type });
}

// Recharge au démarrage la dernière musique choisie, depuis le dossier
// audio/ du serveur (préférence recording.audio_file). Le mode « Sur la
// musique » est rétabli s'il était actif : il ne pouvait pas l'être avant
// (cf. applyAnimationSettingsPayload).
async function restoreSavedMusic() {
    const saved = pkg.options?.record?.audio;
    const name = saved?.file;
    if (!name || musicTrack.hasFile()) return;
    let file;
    try {
        file = await fetchServerMusic(name, saved.fileName);
    } catch (e) {
        console.warn('Musique enregistrée non rechargée:', e);
        return;
    }
    if (!file) {
        // Retirée du dossier audio/ : oublier la référence. Une autre
        // erreur (serveur occupé) la garde pour le prochain démarrage.
        if (saved.file === name) {
            saved.file = '';
            saved.fileName = '';
            saved.recent = withoutRecentMusic(saved.recent, name);
            renderRecentMusicMenu();
            saveRecordSettings(null);
        }
        return;
    }
    // L'utilisateur a pu choisir une autre musique pendant le chargement.
    if (musicTrack.hasFile() || saved.file !== name) return;
    musicTrack.select(file, { serverName: name });
    // Préférences d'avant la liste des récentes : la musique y entre.
    if (!saved.recent?.some((r) => r.file === name)) {
        saved.recent = withRecentMusic(saved.recent, {
            file: name, name: file.name, start: Math.max(0, Number(saved.startSeconds) || 0),
        });
    }
    // La musique rechargée est désormais la courante : la cocher.
    renderRecentMusicMenu();
    // « Inclure la musique » suit la préférence, sans forcer.
    if (cbRecordAudioEnable) cbRecordAudioEnable.checked = !!saved.enabled;
    const duration = await showCurrentMusic(file);
    if (musicRhythmToRestore && Number.isFinite(duration) && duration > 0) setRhythmMode('music');
}

// Relit la durée du fichier sélectionné et recalcule le plan. Le jeton
// audioReadToken garantit qu'une lecture périmée (fichier changé entre-temps)
// ne peut pas écraser l'état courant.
async function refreshMusicDuration() {
    const file = musicTrack.file();
    const token = ++audioReadToken;
    if (!file) {
        musicFileDurationMs = null;
        musicTrailingSilenceMs = 0;
        musicPeaks = null;
        musicLoudness = null;
        applyMusicBounds();
        refreshTimingPlan();
        return null;
    }
    // Durée, blanc de fin et forme d'onde viennent d'un même décodage : la
    // durée y est exacte (cf. music_analysis.mjs).
    let analysis = null;
    try {
        analysis = await getMusicAnalysis(musicTrack.playable(file));
    } catch (e) {
        // Format que le navigateur ne décode pas (.wma, .aiff…) : le serveur
        // en fait une version lisible (ffmpeg lit bien plus de formats),
        // analysée et écoutée à sa place — l'export garde l'original.
        console.warn('Musique non décodable par le navigateur, conversion demandée:', e);
        const converted = await ensurePlayableMusic(file);
        if (token !== audioReadToken) return null;
        if (converted?.playable) {
            try {
                analysis = await getMusicAnalysis(converted.playable);
            } catch (err) {
                console.warn('Version lisible de la musique non décodable:', err);
            }
        } else if (converted?.unreadable) {
            excludeUnreadableMusic();
        }
    }
    if (token !== audioReadToken) return null; // lecture périmée
    if (analysis && analysis.durationMs > 0) {
        musicFileDurationMs = analysis.durationMs;
        musicTrailingSilenceMs = analysis.trailingSilenceMs;
        musicPeaks = analysis.peaks;
        musicLoudness = { loudnessDb: analysis.loudnessDb, peak: analysis.peak };
        applyStandardLevel();
    } else {
        musicLoudness = null;
        // Format que le navigateur ne décode pas (ffmpeg le lira peut-être à
        // l'export) : durée estimée par les métadonnées, sans blanc de fin ni
        // forme d'onde.
        musicTrailingSilenceMs = 0;
        musicPeaks = null;
        try {
            const seconds = await getAudioDuration(file);
            if (token !== audioReadToken) return null;
            musicFileDurationMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
        } catch (e) {
            if (token !== audioReadToken) return null;
            musicFileDurationMs = null;
            console.warn('Durée audio illisible:', e);
        }
    }
    applyMusicBounds();
    refreshTimingPlan();
    return musicDurationMs;
}

// Musique que ni le navigateur ni ffmpeg ne lisent (fichier endommagé,
// format inconnu) : l'inclure ferait échouer l'export entier, au moment de
// l'assemblage. « Inclure la musique » est décochée et bloquée
// (updateAudioDurationButton), et l'utilisateur prévenu dès le choix.
function excludeUnreadableMusic() {
    if (cbRecordAudioEnable?.checked) {
        cbRecordAudioEnable.checked = false;
        changeRecordValues(cbRecordAudioEnable);
    }
    pkg.showToast?.(
        t('Cette musique est illisible (format inconnu ou fichier endommagé) : elle ne sera pas ajoutée à la vidéo.'),
        'warning', t('Musique'), 8000,
    );
}

// Analyse (durée, blanc de fin, forme d'onde) d'un fichier audio, mise en
// cache comme sa durée : décoder toute la piste coûte bien plus cher que lire
// des métadonnées.
function getMusicAnalysis(file) {
    const key = `${file.name}|${file.size}|${file.lastModified}`;
    if (musicAnalysisCache.has(key)) return musicAnalysisCache.get(key);
    const promise = analyzeMusicFile(file);
    musicAnalysisCache.set(key, promise);
    promise.catch(() => musicAnalysisCache.delete(key));
    return promise;
}

// Recalcule la durée utile de la musique et met à jour l'encart « blanc de
// fin ». L'encart (et donc l'option) n'apparaît que si un blanc a été détecté.
// Ne recalcule pas le plan de timing : c'est à l'appelant de le faire.
// Point de départ demandé, borné pour laisser au moins
// MIN_MUSIC_AFTER_START_MS de musique : un départ au-delà (fichier plus court
// que prévu, blanc ignoré entre-temps) est ramené, pas refusé.
function maxMusicStartMs() {
    return musicMaxStartMs(musicEndMs);
}

// Point de fin demandé, borné dans la musique : jamais après sa fin
// naturelle, ni moins de MIN_MUSIC_AFTER_START_MS après le départ choisi.
function wantedMusicEndMs() {
    const audio = pkg.options?.record?.audio;
    return planWantedMusicEndMs({ naturalEndMs: musicNaturalEndMs, startSeconds: audio?.startSeconds, endSeconds: audio?.endSeconds });
}

function wantedMusicStartMs() {
    return planWantedMusicStartMs({ startSeconds: pkg.options?.record?.audio?.startSeconds, endMs: musicEndMs });
}

// « Garder la fin du morceau » proposé : musique (fin utile) plus longue que
// la vidéo, comptée depuis le début du fichier, hors mode « Sur la musique »
// — la vidéo y prend la durée de la musique, rien n'est coupé. Le départ
// choisi n'entre pas en compte : c'est lui que l'option remplace.
function keepEndingOffered(plan = lastTimingPlan) {
    return musicKeepEndingOffered({
        hasFile: musicTrack.hasFile(), locked: isMusicLocked(),
        videoMs: plan?.valid ? plan.totalDurationMs : null, endMs: musicEndMs,
    });
}

// L'option est proposée et cochée : le point de départ est calculé.
function keepEndingApplies(plan = lastTimingPlan) {
    return !!pkg.options?.record?.audio?.keepEnding && keepEndingOffered(plan);
}

// Point de départ effectif et durée utile qui en découle. « Garder la fin du
// morceau » fait commencer la musique pour qu'elle finisse avec la vidéo ;
// sinon, le départ choisi. Le départ choisi (startSeconds) n'est pas touché :
// décocher l'option le retrouve. Sans circularité : l'option n'existe pas en
// mode « Sur la musique », seul mode où la durée de la vidéo dépend de celle
// de la musique.
function applyMusicStart(plan = lastTimingPlan) {
    const start = musicStartAndDuration({
        audio: pkg.options?.record?.audio || {}, hasFile: musicTrack.hasFile(), locked: isMusicLocked(),
        videoMs: plan?.valid ? plan.totalDurationMs : null, endMs: musicEndMs,
    });
    musicStartMs = start.startMs;
    musicDurationMs = start.durationMs;
}

function applyMusicBounds() {
    // Fin naturelle : celle du fichier, ou de son dernier son quand le blanc
    // de fin est ignoré (music_plan.mjs ; piste entièrement muette : rien à
    // proposer).
    const natural = musicNaturalEnd({
        fileDurationMs: musicFileDurationMs, trailingSilenceMs: musicTrailingSilenceMs,
        trimSilence: !!pkg.options?.record?.audio?.trimSilence,
    });
    const notable = natural.notableSilence;
    musicNaturalEndMs = natural.naturalEndMs;
    musicEndMs = wantedMusicEndMs();
    applyMusicStart();

    const box = document.getElementById('audioTrailingSilence');
    if (!box) return;
    box.style.display = notable ? '' : 'none';
    const text = document.getElementById('audioTrailingSilenceText');
    if (text && notable) {
        text.textContent = t('Blanc de ${s} s détecté à la fin de la musique.', {
            s: (musicTrailingSilenceMs / 1000).toFixed(1),
        });
    }
}
