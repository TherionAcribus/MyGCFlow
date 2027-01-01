// Page Parcours (/parcours) : une journée ou des vacances rejouées cache par
// cache (MyGCFlow_Plan_Parcours.md).
//
// Parcours enregistrés (liste, création, suppression) et étapes du parcours
// ouvert — liste par jour dans l'onglet Données, plan numéroté sur la carte —
// dans l'ordre et aux heures RECONSTRUITS (parcours_reconstruct.mjs).
//
// Lecture et vidéo (lot 2) : la page passe par le moteur « cycle de vie »
// (lifecycle_engine.mjs), dont un « jour » est ici un QUANTUM de temps écran
// (parcours_timeline.mjs). Chaque étape est une feature WebGL dont
// `placedDay` est le quantum de son arrivée : le shader la fait apparaître,
// mapgl.js joue le flash. La tête (le géocacheur) et le trait sont dessinés
// à chaque image par deux couches dédiées, à la position fractionnaire du
// moteur. Les dates du moteur partent d'une origine fictive (QUANTUM_ORIGIN) :
// la vraie date et l'heure passent par `infosValues`.
//
// Au repos, le plan (`parcoursLayer` : étapes reliées par jour) ; il est
// masqué pendant la lecture, où les mêmes étapes sont dessinées image par
// image. Un seul rendu dans les deux cas (`points.parcours_style.render`) :
// pastilles du parcours — les points WebGL du thème restent alors dans la
// source (flashs, compteurs) mais leur couche est masquée (moteur ›
// hidesPoints) — ou points du thème, numéro en petite pastille à côté.
// Les étapes qui se recouvrent forment des piles (parcours_stack.mjs), au
// repos comme en lecture ; au repos, une pile s'écarte en éventail au clic.
//
// Noms exportés uniques (parcoursXxx) : `export *` d'index.js écarte en
// silence un nom exporté par deux modules.

import * as pkg from './index.js';
import { CONFIG } from './init.js';
import { showConfirmation, showToast, t } from './notifications.js';
import { FETCH_TIMEOUTS, fetchWithTimeout } from './fetch_with_timeout.mjs';
import { isParcoursPage } from './app_mode.mjs';
import { registerLifecycleEngine } from './lifecycle_engine.mjs';
import { DEFAULT_PARCOURS_TEMPLATE, PARCOURS_INFO_TAGS } from './infos_template.mjs';
import { EVO_NEVER_DAY } from './evolution_style.mjs';
import {
    fillStopDetail,
    formatDay,
    formatKm,
    formatRange,
    stopLabel,
    stopTime,
    stopsCountText,
    suggestionName,
} from './parcours_labels.mjs';
import {
    beginEvolution,
    createEvolutionClock,
    dateOfDayIndex,
    dateToDayNumber,
    dayIndexOf,
    endEvolution,
    evolutionFrameVariables,
    stepEvolution,
} from './evolution_timeline.mjs';
import {
    FRAMING_FRAME,
    HEAD_PICTOGRAM,
    QUANTUM_MS,
    buildParcoursTimeline,
    dayCardAt,
    dayRecaps,
    openCardAt,
    endCardAt,
    formatClock,
    headAt,
    headModeAt,
    TITLE_CUSTOM,
    TITLE_THEME,
    lastStopReached,
    nightLevelAt,
    normalizePlayback,
    sceneTimingOptions,
    stateAt,
    stopsInRange,
} from './parcours_timeline.mjs';
import { chaptersForUpload, createChapterLog } from './parcours_chapters.mjs';
import {
    isStatsDnfStop,
    parcoursCounterStats,
    parcoursDayOfQ,
    parcoursLineAxis,
    parcoursStatsByDate,
    parcoursTravelAt,
} from './parcours_stats.mjs';
import { dayNumberOfDate } from './stats_model.mjs';
import {
    buildElevationProfile,
    elevationLegSignature,
    elevationPositionAt,
    elevationRequests,
} from './parcours_elevation.mjs';
import {
    parcoursFindDayCounts,
    parcoursImageIndex,
    parcoursScheduleIssue,
    parcoursScheduleQuanta,
} from './parcours_images.mjs';
import { createParcoursTimelineBar, slotLabels } from './parcours_tbar.mjs';
import { createParcoursAdjust } from './parcours_adjust.mjs';
import { createParcoursStyleUI } from './parcours_style_ui.mjs';
import { createParcoursInfoUI } from './parcours_info_ui.mjs';
import { createParcoursCardsUI } from './parcours_cards_ui.mjs';
import { cardAppearance, normalizeParcoursCards } from './parcours_cards.mjs';
import { infoFactsCoverage } from './parcours_info.mjs';
import { createParcoursPaints } from './parcours_paints.mjs';
import { createParcoursPlayDraw } from './parcours_play.mjs';
import { createParcoursList } from './parcours_list.mjs';
import { createParcoursPlan } from './parcours_plan.mjs';
import { createPlaceForm } from './parcours_place_form.mjs';
import { mergeParkingSuggestions, suggestParkings } from './parcours_parkings.mjs';
import { createLoopPanel } from './parcours_loop_panel.mjs';
import { createStopsPanel } from './parcours_stops_panel.mjs';
import { createTracksPanel } from './parcours_tracks_panel.mjs';
import { createGpsPanel } from './parcours_gps_panel.mjs';
import { createGpsTracksUI } from './parcours_gps_tracks_ui.mjs';
import { createPhotosPanel } from './parcours_photos_panel.mjs';
import { bindParcoursFileDrop, createParcoursUploads } from './parcours_upload.mjs';
import { cameraPoseAt } from './parcours_camera.mjs';
import { createParcoursCamera } from './parcours_camera_ui.mjs';
import { createParcoursPlaybackUI } from './parcours_playback_ui.mjs';
import { saveSettingsPatch } from './settings_api.mjs';
import { initParcoursCollect, parcoursCollectSnapshot, refreshParcoursCollect } from './parcours_collect.js';
import { initParcoursLabs, parcoursLabsSnapshot, refreshParcoursLabs } from './parcours_labs.js';
import {
    KIND_BASE,
    KIND_PLACE,
    LOG_ORDER_REJECTED,
    LOG_ORDER_TRUSTED,
    REASON_BASE,
    REASON_GEO,
    REASON_INSERTED,
    REASON_INTRUDER,
    REASON_LATE_TYPE,
    REASON_LOG_ORDER,
    REASON_MANUAL,
    REASON_PHOTO,
    REASON_PINNED,
    REASON_TIME,
    REASON_TRACK,
    isCountedStop,
    isDerivedStop,
    isParkingReturn,
    isPlaceBacked,
    minutesToTime,
} from './parcours_reconstruct.mjs';
import {
    PHOTO_LAYOUT_NONE,
    normalizePhotoDisplay,
    photoCrop,
    photoSlots,
    photoTimelineOptions,
} from './parcours_photo_layout.mjs';
import { favoritePhotoIds } from './parcours_photos.mjs';
import { reconstructParcours } from './parcours_scene.mjs';
import { createParcours3d } from './parcours_3d.js';
import { createParcoursRouting } from './parcours_routing_ui.mjs';
import { legVia } from './parcours_routing.mjs';
import { createParcoursWeather, skyLabel, WEATHER_CREDIT_URL } from './parcours_weather_ui.mjs';
import { toDisplayUnit } from './parcours_weather.mjs';
import { temperatureText } from './parcours_sky_draw.mjs';
import { dayColor, normalizeParcoursStyle } from './parcours_style.mjs';
import { createParcoursDataView } from './parcours_data_view.mjs';

const LAST_ID_KEY = 'parcours.lastId';
// Opacité de la ligne du plan, relative à celle du trait : elle reste sous
// les pastilles sans les concurrencer.

// Plan au repos au-dessus des points WebGL (zIndex 1001) : ses numéros
// restent lisibles. Masqué pendant la lecture.
// Rendu des étapes (`points.parcours_style.render`), au repos comme en lecture.
const RENDER_STOPS = 'stops';
const RENDER_THEME = 'theme';
// Cadrage d'un parcours : une sortie tient souvent dans quelques kilomètres.

let listing = [];             // parcours enregistrés (GET /api/parcours)
let findsExtent = { first: null, last: null };
let homeCenter = null;        // centre habituel des trouvailles (GET /api/parcours)
let maxDays = 92;
let selectedId = null;
let inputs = null;            // entrées du parcours ouvert, ajustements compris
let ordered = null;           // reconstruction du parcours ouvert (photos comprises)
let photoMatches = new Map(); // rattachement de chaque photo (parcours_photos.mjs)
let photoPositions = new Map(); // photos sans GPS situées par la trace : id → { lon, lat }
let photoByLeg = new Map();    // photos en chemin : « from>to » → [{ id, lon, lat }] (routePhotos)
let photoByStop = new Map();  // clé d'étape → photos, dans l'ordre d'affichage
let trackMatches = new Map(); // clé d'étape → passage d'une trace (parcours_tracks.mjs)
let gpsAnchorTimes = new Map(); // clé d'étape → minutes locales de l'heure du GPS (gpsAnchors)
let legPaths = new Map();     // « from>to » → vrai chemin [[lon, lat], ...]
// Trajets portés par une trace GPS (« from>to » → portion de la trace) : un
// chemin de `legPaths` hors de cette table est un itinéraire ou une ligne
// brisée par des points de passage, jamais « trace GPS ».
let trackLegPaths = new Map();
// Trajets rattachés à un tracé prévu (« from>to » → { plannedId, name,
// detached }), détachés compris : panneau du trajet, relevés.
let plannedLegs = new Map();
let utcOffset = { minutes: 0, source: 'computer' };
let legProjected = [];        // chemin de chaque trajet, en coordonnées carte
// Itinéraires (lot 6).
let counts = null;
let logsAvailable = false;
let status = 'idle';          // idle | loading | ready | error
let loadSeq = 0;

// Lecture (lot 2).
// Origine fictive des dates du moteur : le quantum k est le jour
// QUANTUM_ORIGIN + k. Jamais affichée (infosValues donne la vraie date).
const QUANTUM_ORIGIN = new Date(2000, 0, 1);
const quantumBase = { originDay: dateToDayNumber(QUANTUM_ORIGIN) };
// Réglages de lecture : la préférence globale `parcours_playback` fait
// office de défaut, surchargée par les réglages propres au parcours ouvert
// (colonne `playback`, JSON épars — une journée à pied et trois semaines de
// voyage n'appellent pas les mêmes réglages).
let playbackDefaults = normalizePlayback(window.userSettings?.parcours_playback);
let playbackOverrides = {};     // surcharges du parcours ouvert
let playback = { ...playbackDefaults };
// Affichage des photos (lot 9) : même principe — la préférence globale
// `parcours_photo_display` sert de défaut, surchargée par le parcours ouvert
// (colonne `photo_display`, JSON épars ; une balade de dix photos et un
// voyage de deux cents n'appellent pas les mêmes réglages).
let photoDisplayDefaults = normalizePhotoDisplay(window.userSettings?.parcours_photo_display);
let photoDisplayOverrides = {};  // surcharges du parcours ouvert
let photoDisplay = { ...photoDisplayDefaults };
let infosTemplate = normalizeInfosTemplate(window.userSettings?.parcours_infos_template);
let timeline = null;          // buildParcoursTimeline(ordered) du parcours ouvert
let timelineRevision = 0;     // change à chaque `timeline` (barre de chronologie)
let projected = [];           // coordonnées carte des étapes de `timeline`
let olFeatures = [];          // une feature WebGL par étape de `timeline`
const clock = createEvolutionClock();
let endDay = 0;
let currentQ = 0;             // position du moteur, en quanta fractionnaires
// Borne de la lecture d'une boucle (quantum de départ de sa dernière étape) :
// atteinte, l'aperçu se met en pause au lieu de poursuivre le parcours.
let pausePlaybackAtQ = null;
// `parcoursBegin` est aussi rappelé par les sauts manuels de la barre de
// chronologie. Ce drapeau distingue le saut interne de `playFromQ` : seul il
// conserve la borne posée pour la boucle.
let playFromQSeeking = false;
// Débuts de journée relevés pendant une capture : chapitres de la vidéo.
const chapterLog = createChapterLog();
let pendingOpenId = null;     // parcours ouvert pendant une lecture
let pendingTimeline = false;  // rythme changé pendant une lecture
let playMsPerDay = QUANTUM_MS;  // quantum à l'écran, tenu par parcoursFrameVars
let timingMemo = null;        // `timing` de la chronologie construite
let timingTimer = null;       // reconstruction différée au changement de plan
// Caméra de la lecture (lot 7, parcours_camera.mjs) : vue d'avant la lecture,
// rendue à la fin ; suspendue dès que l'utilisateur déplace la carte.

// Ajustements (lot 3).

function normalizeInfosTemplate(value) {
    return typeof value === 'string' ? value : DEFAULT_PARCOURS_TEMPLATE;
}

function el(id) {
    return document.getElementById(id);
}

function readLastId() {
    try {
        const value = Number(localStorage.getItem(LAST_ID_KEY));
        return Number.isInteger(value) && value > 0 ? value : null;
    } catch (_) {
        return null;
    }
}

// Vues « Étapes » / « Enrichir » de l'onglet Données en colonne étroite
// (parcours_data_view.mjs).
const dataView = createParcoursDataView();

// Onglet Données sur la vue des étapes : panneau d'ajustement, étape visée
// sur la carte.
function showStopsInData() {
    pkg.showBsTab?.(document.querySelector('#mainTabs a[href="#data"]'));
    dataView.show('stops');
}

// Sections « Enrichir le parcours » (traces, itinéraires, geocaching.com) :
// repliées par défaut, état d'ouverture retenu par ce navigateur — simple
// confort, perdu sans stockage.
const ENRICH_OPEN_KEY = 'parcours.enrichOpen';

function bindEnrichSections() {
    let state = {};
    try {
        state = JSON.parse(localStorage.getItem(ENRICH_OPEN_KEY) || '{}') || {};
    } catch (_) { /* stockage indisponible ou illisible */ }
    for (const section of document.querySelectorAll('details[data-enrich-key]')) {
        const key = section.dataset.enrichKey;
        if (state[key] === true) section.open = true;
        section.addEventListener('toggle', () => {
            state[key] = section.open;
            try {
                localStorage.setItem(ENRICH_OPEN_KEY, JSON.stringify(state));
            } catch (_) { /* stockage indisponible : simple confort perdu */ }
        });
    }
}

function writeLastId(id) {
    try {
        if (id) localStorage.setItem(LAST_ID_KEY, String(id));
        else localStorage.removeItem(LAST_ID_KEY);
    } catch (_) { /* stockage indisponible : simple confort perdu */ }
}


// Requêtes de la page bornées en durée (un fetch suspendu ne se résout
// jamais seul). `timeoutMs` dans les options le règle par appel : les
// itinéraires en ont besoin d'un long (le serveur chaîne des appels
// fournisseur temporisés).
async function fetchJson(url, options = {}) {
    const { timeoutMs, ...fetchOptions } = options;
    const response = await fetchWithTimeout(`${CONFIG.BASE_URL}${url}`, {
        ...fetchOptions,
        headers: { 'Content-Type': 'application/json', ...(fetchOptions.headers || {}) },
    }, { timeoutMs: timeoutMs || FETCH_TIMEOUTS.control, t });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(body.message || `HTTP ${response.status}`);
        error.code = body.error;
        // Compteurs et détails joints à certaines erreurs ('out-of-range').
        error.detail = body;
        throw error;
    }
    return body;
}

function signalLoaded() {
    window.mygcflowParcoursLoaded = true;
    window.dispatchEvent(new CustomEvent('mygcflow:parcours-loaded'));
}

// --- Démarrage ------------------------------------------------------------------

export async function initParcoursPage() {
    if (!isParcoursPage()) return;
    // Les préférences arrivent après l'évaluation du module : relues ici.
    playbackDefaults = normalizePlayback(window.userSettings?.parcours_playback);
    playback = normalizePlayback({ ...playbackDefaults, ...playbackOverrides });
    photoDisplayDefaults = normalizePhotoDisplay(window.userSettings?.parcours_photo_display);
    photoDisplay = normalizePhotoDisplay({ ...photoDisplayDefaults, ...photoDisplayOverrides });
    infosTemplate = normalizeInfosTemplate(window.userSettings?.parcours_infos_template);
    const inp = el('inputInfosTemplate');
    if (inp) inp.value = infosTemplate;
    bindForm();
    dataView.bind();
    bindEnrichSections();
    bindPlayback();
    bindAdjustments();
    photosPanel.bind();
    tracksPanel.bind();
    gpsPanel.bind();
    gpsTracksUI.bind();
    bindRouting();
    weather.bind();
    bindParcoursStyle();
    bindTimingPlan();
    bindParcoursFileDrop({
        getSelectedId: () => selectedId,
        uploadPhotos: photosPanel.upload,
        uploadTracks: tracksPanel.upload,
        showBsTab: (a) => pkg.showBsTab?.(a),
        revealTracks: () => dataView.revealSection('tracks'),
        dropMusicFile: (f) => pkg.dropMusicFile?.(f),
        // Import d'un export (.json/.zip) : crée un parcours, ne dépend
        // donc pas du parcours ouvert.
        importFile: (f) => listUI.importFile(f),
    });
    // Compléter depuis geocaching.com : rechargement des étapes après import.
    initParcoursCollect({ reload: () => (selectedId != null ? openParcours(selectedId) : Promise.resolve()) });
    // Adventure Lab des dates du parcours : de même après import ou positions.
    initParcoursLabs({ reload: () => (selectedId != null ? openParcours(selectedId) : Promise.resolve()) });
    pkg.syncOverlayVisibility?.();
    view3d.bind();
    await refreshParcoursList({ select: readLastId() });
    // Vue 3D retenue d'une session à l'autre (préférence survol3d.enabled).
    view3d.restore();
}

export async function refreshParcoursList({ select = selectedId } = {}) {
    let body;
    try {
        body = await fetchJson('/api/parcours');
        listing = Array.isArray(body.parcours) ? body.parcours : [];
        findsExtent = body.finds || findsExtent;
        maxDays = Number(body.maxDays) || maxDays;
        homeCenter = Number.isFinite(body.home?.lon) ? body.home : null;
    } catch (error) {
        console.warn('[PARCOURS] Liste indisponible :', error);
        listing = [];
        renderListError();
        status = 'error';
        signalLoaded();
        return;
    }
    fillFormDefaults();
    loadSuggestions(body);
    const target = listing.find((item) => item.id === select) || listing[0] || null;
    renderList(target?.id ?? null);
    if (target) {
        await openParcours(target.id);
    } else {
        selectedId = null;
        // Plus rien à enrichir : la vue des étapes porte l'état vide.
        dataView.show('stops');
        applyPlaybackContext();
        inputs = null;
        ordered = null;
        infoUI.reportFacts(null);
        stopsPanel.reset();
        adjust.resetHistory();
        playDraw.clearImages();
        playDraw.clearInfo();
        renderStops();
        applyTimeline();
        status = 'idle';
        signalLoaded();
        refreshParcoursCollect(null);
        refreshParcoursLabs(null);
    }
}

// Réglages artistiques propres au parcours ouvert (ergonomie 3D, lot 4) :
// surcharges éparses posées sur les défauts — blocs du thème pour le style
// des étapes/trait (`style`) et les cartons (`cards`), préférence globale
// `survol3d` pour les clés artistiques de la vue 3D (la préparation de
// l'aperçu reste une préférence technique globale). Même principe que
// `playback`. L'écriture est regroupée à 500 ms — les curseurs tirent en
// rafale —, toutes les familles en un seul PATCH, et vidée au changement de
// parcours pour ne pas poser les réglages de l'un sur l'autre.
let styleOverrides = {};
let cardsOverrides = {};
let survol3dOverrides = {};
let artSaveTimer = null;
let artSavePid = null;
const artSaveDirty = new Set();

function saveParcoursArtistic(family) {
    if (selectedId == null) return;
    artSaveDirty.add(family);
    artSavePid = selectedId;
    clearTimeout(artSaveTimer);
    artSaveTimer = setTimeout(() => { void flushParcoursArtistic(); }, 500);
}

// `next` est le remplacement complet des surcharges (les clés revenues au
// défaut global en ont été retirées par la vue 3D) — pas un patch à fusionner.
function saveParcoursSurvol3d(next) {
    if (selectedId == null) return;
    survol3dOverrides = { ...next };
    saveParcoursArtistic('survol3d');
}

async function flushParcoursArtistic() {
    if (!artSaveTimer) return;
    clearTimeout(artSaveTimer);
    artSaveTimer = null;
    const pid = artSavePid;
    if (pid == null) return;
    // Instantané posé avant tout await : au changement de parcours, le vidage
    // vise le parcours quitté — ses surcharges, pas celles du nouveau.
    const dirty = [...artSaveDirty];
    artSaveDirty.clear();
    const payload = {};
    for (const family of dirty) {
        if (family === 'style') payload.style = { ...styleOverrides };
        if (family === 'cards') payload.cards = { ...cardsOverrides };
        if (family === 'survol3d') payload.survol3d = { ...survol3dOverrides };
    }
    if (!Object.keys(payload).length) return;
    try {
        const body = await fetchJson(`/api/parcours/${pid}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
        });
        const item = listing.find((entry) => entry.id === pid);
        if (item) {
            for (const family of dirty) item[family] = { ...(body?.parcours?.[family] || {}) };
        }
    } catch (error) {
        // Parcours supprimé entre le geste et l'écriture : les réglages
        // meurent avec lui, rien n'est perdu — pas d'alerte.
        if (error.code === 'not-found') return;
        console.warn('[PARCOURS] Réglages du parcours non enregistrés :', error);
        showToast(t('Les réglages du parcours n’ont pas pu être enregistrés.'), 'error', t('Parcours'));
    }
}

// Lecture effective du parcours ouvert : ses surcharges posées sur le défaut
// global ; les contrôles (Animation) reflètent la valeur effective. Sans
// parcours ouvert, le défaut global seul.
function applyPlaybackContext() {
    // Les réglages artistiques en attente appartiennent au parcours quitté.
    void flushParcoursArtistic();
    const item = listing.find((entry) => entry.id === selectedId) || null;
    playbackOverrides = { ...(item?.playback || {}) };
    playback = normalizePlayback({ ...playbackDefaults, ...playbackOverrides });
    playbackUI.sync();
    applyParcoursTitle();
    photoDisplayOverrides = { ...(item?.photo_display || {}) };
    photoDisplay = normalizePhotoDisplay({ ...photoDisplayDefaults, ...photoDisplayOverrides });
    photosPanel.renderDisplay();
    survol3dOverrides = { ...(item?.survol3d || {}) };
    view3d.setParcoursOverrides?.(survol3dOverrides);
    // Style et cartons : les peintures relisent les surcharges par les deps
    // de `paints` ; les contrôles de l'onglet Style reflètent l'effectif.
    styleOverrides = { ...(item?.style || {}) };
    cardsOverrides = { ...(item?.cards || {}) };
    // Avant les cartons, qui relisent son résumé.
    weather.setContext(item);
    styleUI.sync();
    cardsUI.sync();
    parcoursStyleChanged();
}

// Titre de la carte et de la vidéo (réglage « Titre affiché », Style ›
// Titres) : le nom du parcours ouvert, le titre du thème, ou un titre
// personnalisé (vide : le nom du parcours). Crochet `titleText` du moteur,
// lu par updateTitleFrame (frames.js) — le titre du thème, partagé avec les
// autres pages, n'est jamais réécrit.
function parcoursTitleText() {
    if (playback.title === TITLE_THEME) return null;
    if (playback.title === TITLE_CUSTOM) {
        const custom = playback.title_text.trim();
        if (custom) return custom;
    }
    return selectedParcoursName();
}

function selectedParcoursName() {
    if (selectedId == null) return null;
    return listing.find((item) => item.id === selectedId)?.name || null;
}

function applyParcoursTitle() {
    const theme = pkg.options?.infos?.title;
    if (theme) pkg.updateTitleFrame?.(theme.text);
}

export async function openParcours(id) {
    if (clock.running) {
        // Les étapes de la lecture en cours restent à l'écran jusqu'à sa fin.
        pendingOpenId = id;
        showToast(t('Le parcours s’ouvrira à la fin de l’animation.'), 'info', t('Parcours'));
        return;
    }
    const seq = ++loadSeq;
    selectedId = id;
    writeLastId(id);
    applyPlaybackContext();
    renderList(id);
    status = 'loading';
    infoUI.reportFacts(null);
    stopsPanel.reset();
    adjust.resetHistory();
    placeForm.dismiss();
    renderStops();
    // Itinéraires : toute suite en vol appartient au parcours quitté — le
    // numéro de séquence la tue, son état et son cache ne le suivent pas
    // (deux parcours peuvent partager les clés « place:n » de trajets).
    routing.reset();
    // Traces du GPS proposées : celles du parcours quitté.
    gpsTracksUI.reset();
    gpsPanel.reset();
    // Photos et fiches du parcours quitté : images, bitmaps, fondus et
    // mémoire de placement sont libérés, sinon ils s'accumulent ou traversent
    // d'un parcours à l'autre.
    playDraw.clearImages();
    playDraw.clearInfo();
    // La réponse arrive dans une variable locale : une ouverture plus récente
    // peut finir pendant l'attente — écrire `inputs` avant le contrôle de
    // séquence y poserait les entrées de CE parcours sous l'identité de
    // l'autre (reconstruction et envois d'ajustements repartiraient des
    // étapes du mauvais parcours).
    let fresh;
    try {
        fresh = await fetchJson(`/api/parcours/${id}/inputs`);
    } catch (error) {
        if (seq !== loadSeq) return;
        console.warn('[PARCOURS] Étapes indisponibles :', error);
        status = 'error';
        inputs = null;
        ordered = null;
        infoUI.reportFacts(null);
        playDraw.clearInfo();
        renderStops(error.message);
        applyTimeline();
        signalLoaded();
        return;
    }
    if (seq !== loadSeq) return;
    inputs = fresh;
    playDraw.clearInfo();
    rebuild();
    counts = inputs.counts || null;
    logsAvailable = inputs.logsAvailable === true;
    status = 'ready';
    renderStops();
    applyTimeline({ fit: true });
    signalLoaded();
    refreshParcoursCollect(id);
    refreshParcoursLabs(id);
}

// --- Chronologie et moteur ------------------------------------------------------

// Rythme de la chronologie (réglages Animation de la page, plan recalculé
// dans ui.js) : sous le quantum naturel, les contenus à lire gardent un
// plancher de temps écran — voir `timing` de buildParcoursTimeline. En
// durée imposée ou calée sur la musique, le total de quanta est conservé
// (`fixedTotal`) : le plan garde sa durée exacte.
function playbackTiming() {
    const msPerDay = Number(pkg.options?.animation?.timePerDay);
    if (!Number.isFinite(msPerDay) || msPerDay >= QUANTUM_MS) return null;
    return { msPerDay, fixedTotal: pkg.options?.animation?.rhythmMode !== 'rate' };
}

// Le plan de rythme change (durée saisie, musique, vitesse) : la chronologie
// est reconstruite avec le nouveau `timing` — différée en cours de lecture,
// comme un changement de rythme du parcours.
function bindTimingPlan() {
    document.addEventListener('mygcflow:timing-plan', () => {
        const next = playbackTiming();
        const same = (!next && !timingMemo)
            || (!!next && !!timingMemo && next.fixedTotal === timingMemo.fixedTotal
                && Math.abs(next.msPerDay - timingMemo.msPerDay) < 0.5);
        if (same || !ordered) return;
        clearTimeout(timingTimer);
        timingTimer = setTimeout(() => {
            if (clock.running) pendingTimeline = true;
            else applyTimeline();
        }, 300);
    });
}

// (Re)construit la chronologie écran du parcours ouvert et la donne au moteur :
// métadonnées (dates fictives des quanta), features WebGL, plan au repos.
function applyTimeline({ fit = false } = {}) {
    // Sans photos dans la vidéo, les étapes ne s'allongent pas pour elles.
    timingMemo = playbackTiming();
    // Le relevé `camera.pose` cadre comme le crochet caméra du moteur :
    // même quantum à l'écran (parcoursFrameVars l'affinerait en lecture).
    playMsPerDay = Number(pkg.options?.animation?.timePerDay) || QUANTUM_MS;
    timeline = ordered ? buildParcoursTimeline(ordered, {
        pace: playback.pace,
        photosByStop: photoDisplay.layout === PHOTO_LAYOUT_NONE ? null : photoByStop,
        // Photos en chemin : seulement si l'option est cochée.
        photosByLeg: photoDisplay.layout !== PHOTO_LAYOUT_NONE && photoDisplay.en_route ? photoByLeg : null,
        photoFavorites: favoritePhotoIds(inputs?.photos),
        legPaths,
        trackLegKeys: new Set(trackLegPaths.keys()),
        // Cartons d'ouverture (vue d'ensemble puis descente) et final :
        // temps d'écran ajoutés avec les cartons.
        endCard: playback.day_cards,
        openCard: playback.day_cards,
        options: photoTimelineOptions(photoDisplay),
        timing: timingMemo,
    }) : null;
    const stops = timeline?.stops || [];
    projected = stops.map((stop) => ol.proj.fromLonLat([stop.lon, stop.lat]));
    legProjected = (timeline?.legs || []).map((leg) => (leg.path ? leg.path.map((p) => ol.proj.fromLonLat(p)) : null));
    // Une feature WebGL par étape comptée : lieux et bases sont dessinés par
    // le plan et les couches de lecture (`olFeatures` est creux).
    olFeatures = stops.map((stop, i) => (!isCountedStop(stop) ? null : new ol.Feature({
        geometry: new ol.geom.Point(projected[i]),
        cache_type: stop.kind === 'lab' ? 'Lab Cache' : (stop.type || ''),
        gc_code: stop.code || '',
        name: stop.name || '',
        placedDay: stop.q,
        archivedDay: EVO_NEVER_DAY,
        stagger: 0,
        stopIndex: i,
    })));
    const counted = stops.filter(isCountedStop).length;
    timelineRevision++;
    // Aperçu de Style › Cartons : les vrais textes du parcours.
    cardsUI.sync();
    pkg.setExternalDatasetState(buildMeta(), { selected: counted, total: counted });
    pkg.setPickerDates?.(pkg.metadata);
    pkg.updateAnimationMenuAfterReadBdd?.(pkg.metadata);
    pkg.setLifecycleFeatures(olFeatures.filter(Boolean));
    pkg.updateDataAvailabilityUI?.({ dataResolved: true });
    syncParcoursEmptyCard(counted);
    renderLayer({ fit });
    playDraw.preloadPhotos();
    photosPanel.render();
    tracksPanel.render();
    gpsPanel.render();
    renderRouting();
    ensureRoutes();
    // La liste est rendue avant la chronologie, dont dépend le résumé.
    stopsPanel.refreshWeather();
    weather.ensure();
    pkg.refreshTimelineBar?.();
    // Panneaux Stats : l'index (parcoursStatsFinds) suit timelineRevision,
    // il suffit de redessiner — totaux du parcours au repos.
    pkg.refreshStatsPanels?.();
    // Onglet Images : jalons de trouvailles et avertissement du planing
    // relus sur la nouvelle chronologie (parcoursImageLimits suit
    // timelineRevision).
    pkg.refreshImagesForData?.();
    view3d.timelineChanged();
}

// Carte d'état vide de la carte (app.html) : elle s'affiche dès que le
// parcours ouvert n'a aucune étape comptée. Sans parcours, elle invite à en
// créer un ; avec un parcours vide (dates sans trouvaille — typiquement
// au-delà du dernier My Finds importé), elle le dit et mène à la
// modification des dates — « Créez un parcours » laissait croire que la
// création venait d'échouer.
function syncParcoursEmptyCard(counted) {
    const text = el('parcoursEmptyText');
    const createBtn = el('btnParcoursEmptyCreate');
    const editBtn = el('btnParcoursEmptyEdit');
    if (!text || !createBtn || !editBtn) return;
    // Texte d'invitation du gabarit (déjà traduit) : gardé pour y revenir.
    if (text.dataset.createText === undefined) text.dataset.createText = text.textContent;
    const item = listing.find((entry) => entry.id === selectedId) || null;
    const emptyParcours = !!item && status === 'ready' && counted === 0;
    createBtn.hidden = emptyParcours;
    editBtn.hidden = !emptyParcours;
    if (!emptyParcours) {
        text.textContent = text.dataset.createText;
        return;
    }
    const range = formatRange(item.date_start, item.date_end);
    const parts = [t('Aucune trouvaille dans « ${name} » (${range}).', { name: item.name, range })];
    const short = { day: 'numeric', month: 'long', year: 'numeric' };
    if (findsExtent.last && item.date_start > findsExtent.last) {
        parts.push(t('Votre dernière trouvaille importée date du ${date} : réimportez votre fichier My Finds sur la page Mes Géocaches, ou changez les dates.',
            { date: formatDay(findsExtent.last, short) }));
    } else if (findsExtent.first && item.date_end < findsExtent.first) {
        parts.push(t('Votre première trouvaille date du ${date} : changez les dates du parcours.',
            { date: formatDay(findsExtent.first, short) }));
    } else {
        parts.push(t('Changez les dates du parcours pour couvrir des jours de trouvailles.'));
    }
    text.textContent = parts.join(' ');
}

function buildMeta() {
    if (!timeline || timeline.stops.length === 0) {
        return { startDate: null, endDate: null, deltaDays: null, numberOfCaches: 0, tagMaxes: {} };
    }
    const lastDay = timeline.quanta - 1;
    const kinds = { find: 0, lab: 0 };
    let favorites = 0;
    for (const stop of timeline.stops) {
        if (stop.kind in kinds) kinds[stop.kind]++;
        if (stop.kind === 'find' && stop.favorite) favorites++;
    }
    const counted = timeline.stops.filter(isCountedStop).length;
    const lastDayNumber = timeline.days[timeline.days.length - 1]?.dayNumber || 1;
    return {
        startDate: pkg.formatDateIso(QUANTUM_ORIGIN),
        endDate: pkg.formatDateIso(dateOfDayIndex(quantumBase, lastDay)),
        deltaDays: timeline.quanta,
        numberOfCaches: counted,
        // Réserve de largeur de la ligne d'infos (frames.js) : plus grandes
        // valeurs à venir.
        tagMaxes: {
            etapes: counted,
            caches: kinds.find,
            labs: kinds.lab,
            pf: favorites,
            jour: lastDayNumber,
            jours: lastDayNumber,
            heure: '≈ 00:00',
            km: formatKm(timeline.totalKm),
        },
    };
}


// Compteurs animés de la ligne d'infos à la position `q` (quanta).
function countersAt(q) {
    const state = timeline ? stateAt(timeline, q) : null;
    return {
        etapes: state ? state.stopsReached : 0,
        caches: state ? state.finds : 0,
        labs: state ? state.labs : 0,
        pf: state ? state.favorites : 0,
    };
}

// Valeurs texte de la ligne d'infos (priment sur la date fictive du moteur).
function parcoursInfosValues() {
    const state = timeline ? stateAt(timeline, currentQ) : null;
    if (!state) return {};
    const lastDayNumber = timeline.days[timeline.days.length - 1]?.dayNumber || 1;
    const date = state.date ? pkg.parseLocalDate?.(state.date) : null;
    return {
        date: date ? (pkg.formatDateDisplay?.(date) || state.date) : '',
        heure: formatClock(state.minutes, state.estimated, playback.hours, slotLabels()),
        jour: String(state.dayNumber),
        jours: String(lastDayNumber),
        km: formatKm(state.km),
    };
}

// Liste des étapes : la dernière atteinte au quantum `q` est marquée « en
// cours » et amenée en vue (aucune avant la première).
function markPlayingAt(q) {
    stopsPanel.markPlaying(timeline?.stops[lastStopReached(timeline, q)]?.key ?? null);
}

function parcoursBegin(startDate, endDate, at) {
    // Un saut manuel ou une nouvelle lecture ordinaire abandonne la borne
    // d'une boucle ; `playFromQ` protège le sien avec `playFromQSeeking`.
    if (!playFromQSeeking) pausePlaybackAtQ = null;
    const startDay = Math.max(0, dayIndexOf(quantumBase, startDate));
    endDay = endDate instanceof Date ? dayIndexOf(quantumBase, endDate) : (timeline?.quanta || 1) - 1;
    // Saut en pause (barre de chronologie, Ctrl+flèches, aperçu d'une
    // photo) : le moteur tourne encore — la vue d'avant la lecture et une
    // suspension manuelle de la caméra sont gardées, pas réécrites.
    const wasRunning = clock.running;
    beginEvolution(clock, startDay, at);
    currentQ = startDay;
    chapterLog.begin(timeline, startDay);
    playDraw.reset();
    pkg.hideMapPopup?.();
    closeFan();
    setPlanVisible(false);
    playDraw.ensureLayers();
    if (!wasRunning) beginCamera();
    // Départ, ou saut en pause (seul `begin` est rappelé) : état de la veille.
    markPlayingAt(startDay - 1);
    return countersAt(startDay - 1);
}

function parcoursStep(dates, at) {
    if (!timeline || !dates || dates.length === 0) return null;
    const first = dayIndexOf(quantumBase, dates[0]);
    const last = dayIndexOf(quantumBase, dates[dates.length - 1]);
    const placed = stopsInRange(timeline, first, last).map((i) => olFeatures[i]).filter(Boolean);
    stepEvolution(clock, last, at, last >= endDay);
    chapterLog.note(last, pkg.recordingVideoTimeMs?.());
    markPlayingAt(last);
    return { placed, archived: [], values: countersAt(last) };
}

function parcoursFrameVars(now, msPerDay) {
    const vars = evolutionFrameVariables(clock, { now, msPerDay });
    if (clock.running) {
        // Position continue : le dernier quantum joué, plus la part écoulée
        // du suivant. Elle reste calée sur les apparitions même quand le
        // moteur rattrape plusieurs quanta dans une image.
        const perDay = Math.max(1e-3, Number(msPerDay) || 1);
        playMsPerDay = perDay;
        const elapsed = Math.max(0, (Number(now) || 0) - clock.stepAt);
        currentQ = Math.max(0, clock.day + Math.min(1, elapsed / perDay));
        // Lecture bornée à une boucle : pause au départ de sa dernière étape.
        // La borne est consommée même si l'utilisateur avait déjà mis en pause,
        // pour ne pas s'arrêter plus tard au milieu d'une lecture ordinaire.
        if (pausePlaybackAtQ !== null && currentQ >= pausePlaybackAtQ) {
            pausePlaybackAtQ = null;
            pkg.setPreviewPaused?.(true);
        }
    }
    return vars;
}

// Chapitres de la dernière capture, pour l'encodage (mapgl.js) ; `speed` :
// accélération appliquée par le post-traitement.
function parcoursRecordingChapters(speed) {
    const display = (iso) => {
        const date = iso ? pkg.parseLocalDate?.(iso) : null;
        return (date && pkg.formatDateDisplay?.(date)) || iso || '';
    };
    return chaptersForUpload(chapterLog.entries(), speed, display);
}

// --- Panneaux Stats (parcours_stats.mjs) ------------------------------------

const statsSourceMemo = new Map();    // source → { revision, byDate } de `timeline`

// Numéro de jour (stats_model › dayNumberOfDate) de la date fictive du
// quantum `q` : l'axe de la courbe Stats, dans l'unité de la tête
// (animation.lastDate, une date du moteur).
function statsTripDayOfQ(q) {
    return dayNumberOfDate(dateOfDayIndex(quantumBase, q));
}

// Événements comptés par les panneaux Stats de la page, par jour du moteur
// (clés Date.toDateString() des quanta, comme le `dates` de step) : les
// trouvailles et les Labs du parcours (source « finds »), ou ses DNF
// (« dnf »), avec la vraie date de leur journée. null pour toute autre.
export function parcoursStatsFinds(source = 'finds') {
    if ((source !== 'finds' && source !== 'dnf') || !timeline) return null;
    let memo = statsSourceMemo.get(source);
    if (memo?.revision !== timelineRevision) {
        memo = {
            revision: timelineRevision,
            byDate: parcoursStatsByDate(timeline,
                (q) => dateOfDayIndex(quantumBase, q).toDateString(),
                { source, tripDayOfQ: statsTripDayOfQ }),
        };
        statsSourceMemo.set(source, memo);
    }
    return memo;
}

// Le parcours ouvert a-t-il des DNF ? (source « DNF » des panneaux Stats)
export function parcoursHasDnf() {
    return !!timeline?.stops?.some(isStatsDnfStop);
}

// Révision de la chronologie : les lectures hors accumulateur des panneaux
// (distance, tuiles) en dépendent.
export function parcoursStatsRevision() {
    return timeline ? timelineRevision : -1;
}

// Quantum d'une date du moteur, Infinity sans date (repos : parcours entier).
function statsQuantumOfDate(date) {
    return date instanceof Date ? dayIndexOf(quantumBase, date) : Infinity;
}

// Distance parcourue à une date du moteur (null : tout le parcours) — total
// et Map mode → km (parcours_stats.mjs › parcoursTravelAt).
export function parcoursStatsTravel(date = null) {
    return timeline ? parcoursTravelAt(timeline, statsQuantumOfDate(date)) : null;
}

// Tuiles du compteur lues dans la chronologie à une date du moteur (null :
// tout le parcours) : distance, temps de terrain, photos, DNF, trouvailles.
export function parcoursStatsCounters(date = null) {
    return timeline ? parcoursCounterStats(timeline, statsQuantumOfDate(date)) : null;
}

// Moment du voyage à un numéro de jour du moteur (axe de la courbe Stats) :
// « 12 juil. · 10:40 » — infobulle et texte alternatif de la courbe.
export function parcoursStatsMoment(day) {
    if (!timeline || !Number.isFinite(day)) return '';
    const at = stateAt(timeline, day - statsTripDayOfQ(0));
    if (!at) return '';
    const date = at.date ? formatDay(at.date, { day: 'numeric', month: 'short' }) : '';
    const clock = formatClock(at.minutes, false, 'exact');
    return [date, clock].filter(Boolean).join(' · ');
}

// Axe de la courbe Stats, en numéros de jour du moteur : de la première à la
// dernière image, repères au début de chaque journée (`date` réelle) ;
// `dates` et `times` (une seule journée) servent aux libellés des bords.
export function parcoursStatsLineAxis() {
    const axis = timeline ? parcoursLineAxis(timeline) : null;
    if (!axis) return null;
    return {
        firstDay: statsTripDayOfQ(axis.firstQ),
        lastDay: statsTripDayOfQ(axis.lastQ),
        ticks: axis.ticks.map((tick) => ({ day: statsTripDayOfQ(Math.round(tick.q)), date: tick.date })),
        dates: axis.dates,
        times: axis.times,
    };
}

// --- Altitudes (profil d'altitude des panneaux Stats, parcours_elevation.mjs)
//
// Demandées au serveur (/api/parcours/elevation, tuiles Terrarium) dès
// qu'un panneau ou une tuile les lit — jamais sinon : seuls les trajets à
// pied et à vélo, échantillonnés tous les ~30 m. Gardées par trajet
// (signature) : une chronologie reconstruite ne redemande que les trajets
// changés. Un trajet resté incomplet (tuile injoignable) ou une requête en
// échec est redemandé au plus une fois par minute.

const ELEVATION_RETRY_MS = 60_000;
const ELEVATION_CACHE_MAX = 4000;
const elevationByLeg = new Map();   // signature → { values, partial, at }
let elevationRevision = 0;
let elevationInflight = false;
let elevationError = null;          // { at, message }
let elevationMemo = null;           // { key, profile }

function elevationKnown(signature) {
    const entry = elevationByLeg.get(signature);
    return !!entry && !(entry.partial && Date.now() - entry.at >= ELEVATION_RETRY_MS);
}

function elevationsChanged() {
    elevationRevision++;
    pkg.refreshStatsPanels?.();
}

function requestElevations() {
    if (elevationInflight || !timeline) return;
    if (elevationError && Date.now() - elevationError.at < ELEVATION_RETRY_MS) return;
    const batches = elevationRequests(timeline, elevationKnown);
    if (!batches.length) return;
    elevationInflight = true;
    (async () => {
        try {
            for (const batch of batches) {
                const body = await fetchJson('/api/parcours/elevation', {
                    method: 'POST', body: JSON.stringify({ points: batch.points }),
                });
                if (elevationByLeg.size > ELEVATION_CACHE_MAX) elevationByLeg.clear();
                let offset = 0;
                for (const leg of batch.legs) {
                    const values = (body.elevations || []).slice(offset, offset + leg.count);
                    offset += leg.count;
                    elevationByLeg.set(leg.signature, {
                        values, partial: values.length !== leg.count || values.some((v) => v === null), at: Date.now(),
                    });
                }
                elevationError = null;
                elevationsChanged();
            }
        } catch (err) {
            elevationError = { at: Date.now(), message: String(err?.message || err) };
            elevationsChanged();
        } finally {
            elevationInflight = false;
        }
    })();
}

// Profil d'altitude du parcours ouvert (null sans parcours) : { profile
// (buildElevationProfile), revision, status } — `status` : 'empty' (aucun
// trajet à pied ou à vélo), 'loading', 'error' (altitudes manquantes après
// un échec), 'partial' (points sans altitude) ou 'ready'. Lance la demande
// des altitudes manquantes.
export function parcoursStatsElevation() {
    if (!timeline) return null;
    requestElevations();
    const key = `${timelineRevision}:${elevationRevision}`;
    if (elevationMemo?.key !== key) {
        elevationMemo = {
            key,
            profile: buildElevationProfile(timeline,
                (index) => elevationByLeg.get(elevationLegSignature(timeline, index))?.values ?? null),
        };
    }
    const { profile } = elevationMemo;
    let status = 'ready';
    if (!profile.points.length) status = 'empty';
    else if (profile.pending > 0) status = elevationInflight ? 'loading' : (elevationError ? 'error' : 'loading');
    else if (profile.missing > 0) status = elevationInflight ? 'loading' : 'partial';
    return { profile, revision: key, status, error: elevationError?.message ?? null };
}

// Position sur le profil à une date du moteur (null : parcours entier) :
// distance, altitude, dénivelés et extrêmes cumulés (elevationPositionAt).
export function parcoursStatsElevationAt(date = null) {
    const state = parcoursStatsElevation();
    if (!state || state.status === 'empty') return null;
    return elevationPositionAt(state.profile, timeline, statsQuantumOfDate(date));
}

// Panneaux Stats ou images déplacés, ajoutés ou retirés (stats_panels.js) : la
// pastille météo et les fiches des caches les contournent, et rien ne
// redessine la carte en pause.
export function parcoursPanelsMoved() {
    if (isParcoursPage()) pkg.getMap?.()?.render();
}

// Températures du parcours ouvert (null sans parcours) : { curve
// (temperatureCurve), revision, status } — `status` : 'off' (météo coupée),
// 'loading', 'error', 'empty' (aucun relevé possible) ou 'ready'.
export function parcoursStatsTemperature() {
    const state = weather.temperatures();
    return state && { ...state, revision: `${timelineRevision}:${state.revision}` };
}

// Position sur la courbe à une date du moteur (null : la fin), et résumé de
// la journée jouée.
export function parcoursStatsTemperatureAt(date = null) {
    const at = timeline ? weather.temperatureAt(statsQuantumOfDate(date)) : null;
    if (!at) return null;
    const day = date ? stateAt(timeline, at.d)?.dayIndex : (timeline.days.length === 1 ? 0 : null);
    return { ...at, dayText: Number.isInteger(day) ? weather.dayText(day) : '' };
}

// Vraie date de la journée jouée à une date du moteur (quantum fictif) :
// date affichée de l'onglet Images (images_ui.js). null sans parcours.
export function parcoursStatsDate(date) {
    if (!timeline || !(date instanceof Date)) return null;
    const iso = parcoursDayOfQ(timeline, dayIndexOf(quantumBase, date));
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return parts ? new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])) : null;
}

// --- Images planifiées (parcours_images.mjs) --------------------------------
//
// Le planing des images (onglet Images, images_panels.js) se compare ici en
// quanta du moteur, pas en jours : bornes datées au début de leur journée,
// jalons de trouvailles au quantum de la trouvaille.

let imageIndexMemo = null;    // { revision, index, dayCounts } de `timeline`

function imageIndex() {
    if (!timeline) return null;
    if (imageIndexMemo?.revision !== timelineRevision) {
        const index = parcoursImageIndex(timeline);
        imageIndexMemo = { revision: timelineRevision, index, dayCounts: parcoursFindDayCounts(index) };
    }
    return imageIndexMemo;
}

// Bornes d'un planing en quanta ({ start, end }, null = pas de borne).
export function parcoursImageLimits(schedule) {
    const memo = imageIndex();
    return memo ? parcoursScheduleQuanta(memo.index, schedule) : { start: null, end: null };
}

// Trouvailles par vraie journée ({ revision, dayCounts }) : dates des
// jalons affichées par l'onglet, total des trouvailles du parcours.
export function parcoursImageFindDays() {
    const memo = imageIndex();
    return { revision: `parcours:${memo?.revision ?? 'none'}`, dayCounts: memo?.dayCounts || [] };
}

// Quantum joué à une date du moteur, et numéro de jour (dateToDayNumber)
// de la date fictive d'un quantum — l'axe de la barre de chronologie.
export function parcoursQuantumOf(date) {
    return dayIndexOf(quantumBase, date);
}
export function parcoursQuantumDayNumber(q) {
    return quantumBase.originDay + q;
}

// Avertissement du planing de l'onglet : `issue` (parcours_images.mjs ›
// parcoursScheduleIssue) et vraies dates de la première et de la dernière
// journée, pour le message.
export function parcoursImageScheduleCheck(schedule) {
    const memo = imageIndex();
    if (!memo) return { issue: null, start: null, end: null };
    const days = memo.index.days;
    const dateOf = (iso) => {
        const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
        return parts ? new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])) : null;
    };
    return {
        issue: parcoursScheduleIssue(parcoursScheduleQuanta(memo.index, schedule), memo.index.quanta),
        start: dateOf(days[0]?.date),
        end: dateOf(days[days.length - 1]?.date),
    };
}

function parcoursEnd() {
    pausePlaybackAtQ = null;
    view3d.rest();
    endEvolution(clock);
    stopsPanel.markPlaying(null);
    setPlanVisible(true);
    playDraw.hideLayers();
    endCamera();
    applyPending();
}

// Changements reçus pendant la lecture : appliqués à la fin, une fois
// l'enregistrement éventuel terminé.
function applyPending() {
    if (clock.running) return;
    if (pkg.isRecordingActive?.()) {
        setTimeout(applyPending, 250);
        return;
    }
    if (pendingOpenId !== null) {
        const id = pendingOpenId;
        pendingOpenId = null;
        pendingTimeline = false;
        openParcours(id);
        return;
    }
    if (pendingTimeline) {
        pendingTimeline = false;
        rebuild();
        renderStops();
        applyTimeline();
    }
}

function parcoursRestState() {
    if (!timeline || timeline.stops.length === 0) return null;
    const day = timeline.quanta - 1;
    clock.restDay = day;
    currentQ = timeline.quanta;
    return { day, date: dateOfDayIndex(quantumBase, day), values: countersAt(day) };
}

function setParcoursInfosTemplate(value) {
    const next = normalizeInfosTemplate(value);
    if (next === infosTemplate) return;
    infosTemplate = next;
    pkg.updateInfosReserve?.();
    pkg.invalidateOverlayCache?.();
    pkg.syncOverlayVisibility?.();
    if (!clock.running) pkg.showLifecycleRestState?.();
}

// Pic d'apparitions sur une fenêtre de `windowDays` quanta (estimation de
// charge des flashs, mapgl.js).
function maxStopsInWindow(windowDays) {
    const qs = (timeline?.stops || []).map((stop) => stop.q);
    let best = 0;
    for (let i = 0, j = 0; i < qs.length; i++) {
        while (qs[i] - qs[j] >= windowDays) j++;
        best = Math.max(best, i - j + 1);
    }
    return best;
}

function renderParcoursPopup(feature, container) {
    const stop = timeline?.stops?.[feature.get('stopIndex')];
    if (!stop) return;
    const title = document.createElement('div');
    title.className = 'fw-medium';
    title.textContent = stopLabel(stop);
    const detail = document.createElement('div');
    detail.className = 'small text-muted';
    fillStopDetail(detail, stop, {
        time: stopTime(stop),
        photoCount: photoByStop.get(stop.key)?.length || 0,
        linkClass: 'gc-popup-link parcours-popup-gc',
    });
    // « Lire depuis ici » : la lecture (re)démarre à cette étape.
    const play = button('btn btn-sm btn-primary w-100 mt-1 parcours-popup-play', 'ti-player-play',
        t('Lire depuis ici'), { text: t('Lire depuis ici') });
    play.addEventListener('click', () => playFromQ(stop.q));
    container.replaceChildren(title, detail, play);
}

// --- Barre de chronologie ---------------------------------------------------------
//
// timeline_bar.js compte en jours du moteur, donc ici en quanta : la
// fabrique de parcours_tbar.mjs lit l'état courant (timeline, lecture) à
// chaque appel.

const PARCOURS_TIMELINE_BAR = createParcoursTimelineBar({
    quantumBase,
    getState: () => ({ timeline, playback, timelineRevision }),
    // Survol de la piste : le point de l'étape visée s'entoure d'un halo,
    // comme le fait déjà le survol de sa ligne dans la liste.
    onHoverStop: (stop) => setHoveredStop(stop),
});

// Synthèse du minutage (onglet Animation) : étapes et journées comme dans la
// liste des étapes, au lieu des quanta du moteur.
function parcoursTimingUnits() {
    if (!ordered) return null;
    const days = ordered.days.length;
    return [stopsCountText(ordered.stopCount), days === 1 ? t('Une journée') : t('${n} jours', { n: days })];
}

const PARCOURS_ENGINE = Object.freeze({
    timelineBar: PARCOURS_TIMELINE_BAR,
    id: 'parcours',
    counterKeys: Object.freeze(['etapes', 'caches', 'labs', 'pf']),
    infosTags: PARCOURS_INFO_TAGS,
    hasData: () => !!(timeline && timeline.stops.length > 0),
    infosTemplate: () => infosTemplate,
    infosTemplateKey: 'parcours_infos_template',
    setInfosTemplate: setParcoursInfosTemplate,
    begin: parcoursBegin,
    step: parcoursStep,
    frameVars: parcoursFrameVars,
    frameActive: () => clock.running,
    camera: parcoursCamera,
    infosValues: parcoursInfosValues,
    end: parcoursEnd,
    restState: parcoursRestState,
    refreshRest: () => {},
    applySelection: () => {},
    maxEventsInWindow: maxStopsInWindow,
    renderPopup: renderParcoursPopup,
    styleChanged: parcoursStyleChanged,
    hidesPoints: () => stopStyle().render === RENDER_STOPS,
    timingUnits: parcoursTimingUnits,
    titleText: parcoursTitleText,
    popupAt: parcoursPopupAt,
    recordingChapters: parcoursRecordingChapters,
    // Vue 3D (parcours_3d.js) : vitesse de l'aperçu (ralentie tant que la
    // carte 3D a des zones vides) et préparation de la carte avant lecture.
    playbackRate: (ms) => view3d.playbackRate(ms),
    beforePlay: () => view3d.beforePlay(),
    // Export en vue 3D : image par image, carte 3D au repos à chaque image,
    // attribution de ses fonds.
    captureReady: (ratio) => view3d.captureReady(ratio),
    forcesImageCapture: () => view3d.active(),
    exportDiagnostic: () => view3d.exportDiagnostic(),
    attributionText: () => view3d.attributionText(),
});


// --- Caméra de la lecture (parcours_camera_ui.mjs) ------------------------

// Suivi du géocacheur : pose pré-rendu, vue sauvegardée/restituée,
// suspension quand l'utilisateur reprend la main, tuiles préchargées.
const playCamera = createParcoursCamera({
    getState: () => ({ clock, playback, timeline, currentQ }),
    getMap: () => pkg.getMap?.(),
    isRecording: () => pkg.isRecordingActive?.() === true,
    // Glisser en vue 3D (regard libre) : pas une reprise de main sur la
    // caméra 2D — la suspension n'a pas lieu (vue3d est une fermeture
    // paresseuse, initialisée plus bas dans le module).
    isView3d: () => view3d.active(),
    prefetchTiles: (center, zoom) => pkg.prefetchBasemapTiles?.(center, zoom),
    onSuspended: (suspended) => syncCameraResumeButton(suspended),
});

function beginCamera() { playCamera.begin(); }
function endCamera() { playCamera.end(); }
function cameraFollowing() { return playCamera.following(); }
function bindCameraSuspension(map) { playCamera.bindSuspension(map); }
// En vue 3D, la position de lecture pilote la caméra 3D (parcours_3d.js) :
// la caméra 2D reste au repos sous la carte masquée.
function parcoursCamera(leadMs, msPerDay) {
    // mapgl.js appelle ce crochet à chaque rendu, repos compris : la 3D ne
    // suit la position que pendant une lecture (en cours ou en pause) ; au
    // repos, vue d'ensemble libre.
    if (view3d.active()) return clock.running ? view3d.frame(currentQ, leadMs, msPerDay) : false;
    return playCamera.camera(leadMs, msPerDay);
}

// Bouton flottant « Reprendre le suivi » : posé sur la carte dès qu'un geste
// manuel suspend le suivi, retiré quand le suivi reprend ou que la lecture
// s'arrête (transitions signalées par onSuspended).
let cameraResumeButton = null;

function syncCameraResumeButton(suspended) {
    if (!suspended) {
        cameraResumeButton?.remove();
        cameraResumeButton = null;
        return;
    }
    if (cameraResumeButton) return;
    const viewport = pkg.getMap?.()?.getViewport();
    if (!viewport) return;
    cameraResumeButton = button('btn btn-sm btn-primary parcours-camera-resume', 'ti-video',
        t('Reprendre le suivi'), { text: t('Reprendre le suivi') });
    // Le bouton vit dans le viewport de la carte : sans stopPropagation, son
    // clic compterait comme un clic carte (bulle d'étape, glisser).
    for (const type of ['pointerdown', 'dblclick']) {
        cameraResumeButton.addEventListener(type, (event) => event.stopPropagation());
    }
    cameraResumeButton.addEventListener('click', (event) => {
        event.stopPropagation();
        playCamera.unsuspend();
        // La pose déterministe du point courant est appliquée tout de suite ;
        // le rendu suivant confirme.
        parcoursCamera(0, playMsPerDay);
    });
    viewport.append(cameraResumeButton);
}

// « Lire depuis ici » : la lecture (re)démarre à un quantum donné — depuis
// le repos, en pause ou en cours de route. En capture, refus : la vidéo se
// joue toujours depuis le début.
function playFromQ(q, { pauseAtQ = null } = {}) {
    if (!timeline || !Number.isFinite(q)) return false;
    const state = pkg.previewPlaybackState?.();
    if (state === 'recording') return false;
    const clamped = Math.max(0, Math.min(timeline.quanta - 1, Math.floor(q)));
    const pauseQ = Number.isFinite(pauseAtQ)
        ? Math.max(clamped, Math.min(timeline.quanta, pauseAtQ))
        : null;
    const target = dateOfDayIndex(quantumBase, clamped);
    pausePlaybackAtQ = pauseQ;
    playFromQSeeking = true;
    try {
        if (state === 'idle') {
            if (pkg.startPausedPreview?.() === false) {
                pausePlaybackAtQ = null;
                return false;
            }
        } else if (state === 'playing') {
            pkg.setPreviewPaused?.(true);
        }
        if (pkg.seekAnimationToDate?.(target) === false) {
            pausePlaybackAtQ = null;
            return false;
        }
        pkg.setPreviewPaused?.(false);
        return true;
    } catch (error) {
        // Pas de borne orpheline si le lancement ou le saut échoue en
        // plein milieu : une lecture ordinaire ne doit pas s'arrêter plus
        // tard au quantum de cette boucle.
        pausePlaybackAtQ = null;
        throw error;
    } finally {
        playFromQSeeking = false;
    }
}

// Le quantum d'une étape du panneau se relit dans la chronologie (les objets
// `ordered` et `timeline.stops` diffèrent ; la clé les relie).
function timelineStopOf(stop) {
    return timeline?.stops?.find((item) => item.key === stop?.key) ?? null;
}

function qOfStop(stop) {
    return timelineStopOf(stop)?.q ?? null;
}

// « Lire uniquement cette boucle » : départ au parking, pause au départ de
// sa dernière étape (le retour à la voiture quand il existe). Sans borne
// retrouvée, repli sur la lecture ordinaire depuis le parking.
function playLoop(fromStop, endStop) {
    const startQ = qOfStop(fromStop);
    const end = timelineStopOf(endStop);
    const endQ = end ? (Number.isFinite(end.departQ) ? end.departQ : end.q) : null;
    return playFromQ(startQ, { pauseAtQ: endQ });
}

// Crédits des itinéraires (CGU des fournisseurs) : à l'écran, dans
// l'attribution de la carte ; dans la vidéo, peints en bas à droite (la vidéo
// ne compose que les canevas de la carte).
function routeCreditText() {
    if (!routingConfig().enabled || routing.effects().paths.size === 0) return '';
    return routingConfig().provider === 'ors'
        ? t('Itinéraires © contributeurs OpenStreetMap, openrouteservice')
        : t('Itinéraires © contributeurs OpenStreetMap, FOSSGIS');
}

function weatherCreditText() {
    return t('Données météo : Open-Meteo.com');
}

// Crédits peints dans la vidéo : itinéraires et météo.
function videoCreditText() {
    return [routeCreditText(), weather.credited() ? weatherCreditText() : ''].filter(Boolean).join(' · ');
}

function syncRouteAttribution() {
    // À l'écran, la source de la météo est un lien (licence CC BY).
    const text = [
        routeCreditText(),
        weather.credited() ? `<a href="${WEATHER_CREDIT_URL}" target="_blank" rel="noopener">${weatherCreditText()}</a>` : '',
    ].filter(Boolean).join(' · ') || null;
    for (const layer of [planMap.layer(), playDraw.trailLayer()]) {
        const source = layer?.getSource();
        if (source && (source.get('routeCredit') ?? null) !== text) {
            source.set('routeCredit', text);
            source.setAttributions(text);
        }
    }
}

function setPlanVisible(visible) {
    planMap.setVisible(visible);
}

// --- Réglages de lecture (parcours_playback_ui.mjs) -------------------------------

// Réglages de lecture (Animation, Style › Trajet et Style › Titres) :
// rythme, heures, caméra, tête, cartons, nuit — écrit `playback` via
// setPlayback et redessine ou reporte la chronologie. La persistance va au parcours ouvert (surcharges éparses) ou,
// à défaut, à la préférence globale — cf. parcours_playback_ui.mjs.
const playbackUI = createParcoursPlaybackUI({
    getState: () => ({ playback, clock, selectedId, parcoursName: selectedParcoursName() }),
    // Sans parcours ouvert, le réglage écrit est le défaut global : les
    // surcharges d'un parcours ouvert ensuite repartent de la valeur à jour.
    setPlayback: (next) => {
        playback = next;
        if (selectedId == null) playbackDefaults = next;
        applyParcoursTitle();
        // « Nuit et carton » coupé : Style › Cartons le signale.
        cardsUI.sync();
    },
    saveParcoursPlayback: async (patch) => {
        // Le parcours ciblé est capturé au geste : ouvrir un autre parcours
        // pendant l'envoi ne doit pas lui poser les réglages renvoyés ici.
        const pid = selectedId;
        playbackOverrides = { ...playbackOverrides, ...patch };
        try {
            const body = await fetchJson(`/api/parcours/${pid}`, {
                method: 'PATCH',
                body: JSON.stringify({ playback: playbackOverrides }),
            });
            const item = listing.find((entry) => entry.id === pid);
            if (item) item.playback = { ...(body?.parcours?.playback || {}) };
        } catch (error) {
            // Comme les réglages artistiques : un parcours supprimé
            // emporte ses réglages, l'échec n'a pas à être signalé.
            if (error.code === 'not-found') return;
            console.warn('[PARCOURS] Réglages de lecture non enregistrés :', error);
            showToast(t('Les réglages de lecture n’ont pas pu être enregistrés.'), 'error', t('Parcours'));
        }
    },
    applyTimeline,
    deferTimeline: () => { pendingTimeline = true; },
    unsuspendCamera: () => playCamera.unsuspend(),
    notifyRest: () => { pkg.showLifecycleRestState?.(); pkg.refreshTimelineBar?.(); },
    redraw: () => pkg.getMap?.()?.render(),
});

function bindPlayback() { playbackUI.bind(); }

// --- Liste, formulaire et suggestions (parcours_list.mjs) --------------------------

// Liste des parcours enregistrés, formulaire de création/modification et
// parcours suggérés. L'état du panneau (édition en cours, suggestions) vit
// dans le module ; les mutations de la sélection passent par les deps.
const listUI = createParcoursList({
    getState: () => ({ listing, selectedId, findsExtent, maxDays, ordered, inputs, utcOffset }),
    fetchJson,
    openParcours: (id) => openParcours(id),
    refreshParcoursList: (options) => refreshParcoursList(options),
    clearSelection: () => { selectedId = null; writeLastId(null); applyPlaybackContext(); },
    showBsTab: (a) => pkg.showBsTab?.(a),
});

function renderListError() { listUI.renderListError(); }
function renderList(activeId) { listUI.renderList(activeId); }
function bindForm() {
    listUI.bindForm();
    // État vide de la carte : « Créer un parcours » ouvre l'onglet Données
    // sur le formulaire, curseur dans le nom.
    el('btnParcoursEmptyCreate')?.addEventListener('click', () => {
        pkg.showBsTab?.(document.querySelector('#mainTabs a[href="#data"]'));
        listUI.openCreateForm();
    });
    // Parcours ouvert sans trouvaille : formulaire en modification.
    el('btnParcoursEmptyEdit')?.addEventListener('click', () => {
        const item = listing.find((entry) => entry.id === selectedId);
        if (!item) return;
        pkg.showBsTab?.(document.querySelector('#mainTabs a[href="#data"]'));
        listUI.startEdit(item);
    });
}
function fillFormDefaults() { listUI.fillFormDefaults(); }
function loadSuggestions(body) { listUI.loadSuggestions(body); }
function exportGpx() { listUI.exportGpx(); }
export function duplicateParcours(id) { return listUI.duplicate(id); }
export function exportParcours(item) { return listUI.exportItem(item); }
export function deleteParcours(id) { return listUI.deleteItem(id); }


// --- Étapes ---------------------------------------------------------------------


// Catégories d'affichage des lieux et bases (parcours_store.PLACE_CATEGORIES) :
// icône et libellé — le comportement reste celui du `kind`.
const PLACE_CATEGORIES = Object.freeze([
    'other', 'parking', 'station', 'port', 'airport', 'meal', 'viewpoint', 'lodging', 'supply', 'custom',
]);
// Icônes proposées pour la catégorie « custom » (toutes présentes dans la
// fonte embarquée).
const CUSTOM_ICONS = Object.freeze([
    'ti-flag', 'ti-tent', 'ti-car', 'ti-bus', 'ti-sailboat', 'ti-anchor', 'ti-horse',
    'ti-bike', 'ti-swimming', 'ti-fish', 'ti-tree', 'ti-mountain', 'ti-building-castle',
    'ti-building-arch', 'ti-building-pavilion', 'ti-tower', 'ti-coffee', 'ti-beer',
    'ti-ice-cream', 'ti-campfire',
]);


function overrideOf(key) {
    return (inputs?.overrides || []).find((o) => o.key === key) || null;
}

function placeOf(stop) {
    return Number.isFinite(stop.placeId) ? (inputs?.places || []).find((p) => p.id === stop.placeId) || null : null;
}

function button(className, iconClass, label, { title = label, text = '' } = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.setAttribute('aria-label', label);
    btn.title = title;
    const icon = document.createElement('i');
    icon.className = `ti ${iconClass}`;
    icon.setAttribute('aria-hidden', 'true');
    btn.append(icon);
    if (text) {
        icon.classList.add('me-1');
        btn.append(text);
    }
    return btn;
}


// Gestes communs au panneau d'ajustement et à la bulle de la carte. Heure
// épinglée : celle du lieu pour un lieu posé, un ajustement pour une étape
// comptée ; `null` la retire.
function stopByKey(key) {
    for (const day of ordered?.days || []) {
        const stop = day.stops.find((s) => s.key === key);
        if (stop) return stop;
    }
    return null;
}

// Position écran (px, y vers le bas) d'une étape pour le calcul des piles ;
// `group` : sa journée. Partagée entre les piles du plan et celles de la
// lecture (injectée dans parcours_play.mjs).
function stackItem(coordinate, key, resolution) {
    const res = resolution || 1;
    return { x: coordinate[0] / res, y: -coordinate[1] / res, group: dayIndexes().byKey.get(key) ?? 0 };
}

// Glyphe d'une classe Tabler lu dans la feuille de style, pour les
// marqueurs de la carte et la tête de lecture (injectée dans les deux
// modules) ; null sans la police chargée.
const tablerGlyphs = new Map();

function tablerGlyph(className) {
    // Appelé à chaque rendu des lieux : un glyphe déjà lu évite la sonde.
    const known = tablerGlyphs.get(className);
    if (known) return known;
    if (!document.fonts?.check?.('16px "tabler-icons"')) return null;
    if (!tablerGlyphs.has(className)) {
        const probe = document.createElement('i');
        probe.className = `ti ${className}`;
        probe.style.position = 'absolute';
        probe.style.visibility = 'hidden';
        document.body.appendChild(probe);
        const content = getComputedStyle(probe, '::before').content || '';
        probe.remove();
        const match = /^["'](.+)["']$/.exec(content);
        tablerGlyphs.set(className, match ? match[1] : null);
    }
    return tablerGlyphs.get(className);
}

function pinnedTimeOf(stop) {
    // Retour au parking : étape dérivée, l'heure du lieu est celle de l'aller.
    if (isParkingReturn(stop)) return null;
    return isPlaceBacked(stop) ? placeOf(stop)?.time || null : overrideOf(stop.key)?.pinnedTime || null;
}

function pinStopTime(stop, time) {
    if (time === '' || isDerivedStop(stop)) return;
    if (isPlaceBacked(stop)) updatePlace(stop.placeId, { time });
    else saveOverrides([{ key: stop.key, pinnedTime: time }]);
}

function excludeStop(stop) {
    if (stopsPanel.getEditKey() === stop.key) stopsPanel.setEditKey(null);
    saveOverrides([{ key: stop.key, excluded: true, rank: null }]);
}

// Panneau d'ajustement d'une étape ouvert dans la liste (onglet Données).
function openStopDetails(key) {
    stopsPanel.openDetails(key);
}

// --- Ajustements : écriture puis reconstruction ---------------------------------

// Moteur des ajustements (parcours_adjust.mjs) : file d'écritures, fusion
// locale, historique Annuler/Rétablir, gestes de rang/journée, CRUD des
// lieux. Les fonctions ci-dessous ne font que déléguer — les panneaux, la
// bulle de la carte et les déplacements carte les utilisent.
const adjust = createParcoursAdjust({
    getState: () => ({ selectedId, inputs, ordered }),
    fetchJson,
    rebuild,
    renderStops,
    applyTimeline,
    renderLayer,
    linkPhoto: (id, key) => photosPanel.linkPhoto(id, key),
    clockRunning: () => clock.running,
    // Chemins dessinés avant un réordonnancement : la répartition des points
    // de passage s'y projette (copie des entrées, la reconstruction remplace
    // la Map elle-même).
    legPaths: () => [...legPaths.entries()],
    showToast,
    t,
});

function adjustmentsLocked() { return adjust.locked(); }
function receiveAdjustments(payload, forId = selectedId) { adjust.receive(payload, forId); }
async function reloadAdjustments(forId = selectedId, options = {}) { return adjust.reload(forId, options); }
function saveOverrides(patches, options) { adjust.save(patches, options); }
function updateUndoButtons() { adjust.updateButtons(); }
function reorderDay(keys, options) { adjust.reorderDay(keys, options); }
function moveStop(day, key, delta) { adjust.moveStop(day, key, delta); }
function moveStopToDay(day, key, index, options) { adjust.moveStopToDay(day, key, index, options); }
function resetDayOrder(day) { adjust.resetDayOrder(day); }
function resetAllAdjustments() { adjust.resetAll(); }
function undoAdjustment() { adjust.undo(); }
function redoAdjustment() { adjust.redo(); }
function pushHistory(entry) { adjust.push(entry); }
function placeById(id) { return adjust.placeById(id); }
async function createPlace(data, options) { return adjust.createPlace(data, options); }
async function updatePlace(id, data, options) { return adjust.updatePlace(id, data, options); }
async function deletePlace(id, options) { return adjust.deletePlace(id, options); }

// Fermeture ou rechargement avec des ajustements encore en file : dernier
// envoi en keepalive, qui survit au déchargement (les patches sont
// minuscules, loin de la limite keepalive de 64 Kio — cf. la sauvegarde de
// secours des tableaux de bord, stats_page_save.js). Une écriture déjà
// reçue est appliquée une seconde fois sans effet.
window.addEventListener('pagehide', () => {
    for (const request of adjust.closingWrites()) {
        try {
            fetch(`${CONFIG.BASE_URL}${request.url}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: request.body,
                keepalive: true,
            }).catch(() => {});
        } catch (_) {}
    }
});

// Caches réellement dans le parcours reconstruit (étapes exclues à part) :
// leur couverture alimente l'appel à la collecte de Style › Fiches.
function orderedStops() {
    return (ordered?.days || []).flatMap((day) => day.stops || []);
}

function currentInfoFactsCoverage() {
    return infoFactsCoverage(orderedStops());
}

function reportInfoFacts() {
    infoUI.reportFacts(currentInfoFactsCoverage());
}

// Reconstruction complète : ordre et heures, traces GPS (heures de passage,
// vrai chemin) et photos (rattachement, heures) comme ancres
// (parcours_tracks.mjs), tracés prévus, itinéraires connus — calcul partagé
// avec le survol 3D (parcours_scene.mjs).
function rebuild() {
    const scene = reconstructParcours(inputs, {
        routing: {
            enabled: routingConfig().enabled,
            clearRunState: routing.clearRunState,
            computeRuns: routing.computeRuns,
            effects: routing.effects,
        },
    });
    const result = scene.result;
    plannedLegs = scene.planned.legs;
    ordered = result.ordered;
    photoMatches = result.matches;
    photoByStop = result.byStop;
    trackMatches = result.trackMatches;
    gpsAnchorTimes = result.gpsAnchors || new Map();
    // Trace GPS d'abord, itinéraire ensuite, puis ligne brisée par les
    // points de passage (trajet non routé, ou tronçons pas encore calculés).
    trackLegPaths = scene.trackLegPaths;
    legPaths = scene.legPaths;
    utcOffset = result.utcOffset;
    photoPositions = result.photoPositions;
    photoByLeg = result.byLeg;
    reportInfoFacts();
}



function bindAdjustments() {
    el('btnParcoursResetAdjustments')?.addEventListener('click', () => {
        showConfirmation(
            t('Annuler tous les ajustements de ce parcours (ordre, heures, journées, exclusions) ? Les lieux posés sont gardés.'),
            t('Annuler les ajustements'),
            () => resetAllAdjustments(),
            null,
            { danger: true, confirmText: t('Tout annuler') },
        );
    });
    el('btnParcoursUndo')?.addEventListener('click', undoAdjustment);
    el('btnParcoursRedo')?.addEventListener('click', redoAdjustment);
    // Ctrl+Z / Ctrl+Y (ou Ctrl+Maj+Z) sur la page, hors champs de saisie.
    document.addEventListener('keydown', (event) => {
        if (!selectedId || !(event.ctrlKey || event.metaKey)) return;
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
                || document.activeElement?.isContentEditable) return;
        const key = event.key.toLowerCase();
        if (key === 'z' && !event.shiftKey) {
            event.preventDefault();
            undoAdjustment();
        } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
            event.preventDefault();
            redoAdjustment();
        }
    });
    el('btnParcoursCollapseDays')?.addEventListener('click', () => stopsPanel.toggleCollapseAll());
    el('btnParcoursSelectAll')?.addEventListener('click', () => stopsPanel.selectAll());
    el('btnParcoursExportGpx')?.addEventListener('click', exportGpx);
    placeForm.bind();
}

// --- Photos : panneau, envois et glisser-déposer -----------------------------
// parcours_photos_panel.mjs / parcours_upload.mjs : l'état du parcours ouvert
// arrive par getState(), les opérations transverses sont injectées.

const uploads = createParcoursUploads({
    getSelectedId: () => selectedId,
    reloadAdjustments,
});

// --- Affichage des photos : parcours ouvert ou défaut global -----------------------

// { parcours : un parcours est ouvert ; custom : ses réglages diffèrent du
// défaut sur au moins une clé }.
function photoDisplayScope() {
    const custom = Object.keys(photoDisplayOverrides)
        .some((key) => photoDisplay[key] !== photoDisplayDefaults[key]);
    return { parcours: selectedId != null, custom: selectedId != null && custom };
}

function storePhotoDisplayDefaults(next) {
    photoDisplayDefaults = next;
    const full = { ...next };
    if (window.userSettings) window.userSettings.parcours_photo_display = full;
    return saveSettingsPatch({ parcours_photo_display: full }).then((ok) => {
        if (window.userSettings) window.userSettings.parcours_photo_display = full;
        return ok;
    });
}

async function storePhotoDisplayOverrides(pid) {
    try {
        const body = await fetchJson(`/api/parcours/${pid}`, {
            method: 'PATCH',
            body: JSON.stringify({ photo_display: photoDisplayOverrides }),
        });
        const item = listing.find((entry) => entry.id === pid);
        if (item) item.photo_display = { ...(body?.parcours?.photo_display || {}) };
    } catch (error) {
        console.warn('[PARCOURS] Affichage des photos non enregistré :', error);
        showToast(t('Les réglages des photos n’ont pas pu être enregistrés.'), 'error', t('Parcours'));
    }
}

// Réglage changé (`patch`, valeur effective `next`) : écrit dans le parcours
// ouvert, ou dans le défaut global sans parcours ouvert.
function savePhotoDisplay(patch, next) {
    photoDisplay = next;
    if (selectedId == null) return storePhotoDisplayDefaults(next);
    photoDisplayOverrides = { ...photoDisplayOverrides, ...patch };
    return storePhotoDisplayOverrides(selectedId);
}

// « Revenir aux réglages par défaut » : surcharges du parcours oubliées. →
// valeur effective.
function resetPhotoDisplay() {
    photoDisplayOverrides = {};
    photoDisplay = { ...photoDisplayDefaults };
    if (selectedId != null) storePhotoDisplayOverrides(selectedId);
    return photoDisplay;
}

// « En faire les réglages par défaut » : les réglages du parcours deviennent
// le défaut global (les autres parcours sans surcharge les suivent) ; le
// parcours n'a plus de surcharge.
function makePhotoDisplayDefault() {
    const next = { ...photoDisplay };
    photoDisplayOverrides = {};
    if (selectedId != null) storePhotoDisplayOverrides(selectedId);
    return storePhotoDisplayDefaults(next);
}

// Photo montrée en grand à la dernière image (pas une vignette posée sur la
// carte), ou null.
function shownPhotoId() {
    const cards = playDraw.lastPhotoCards();
    for (let i = cards.length - 1; i >= 0; i--) {
        // Vignette posée sur la carte ou au repos dans la bande complète :
        // pas « la photo montrée ».
        if (!cards[i].pinned && !cards[i].sprite) return cards[i].photoId;
    }
    return null;
}

// Réglage qui change la chronologie, fait en pause : l'aperçu est arrêté
// (sa fin applique la chronologie en attente, applyPending), puis rouvert
// en pause sur `photoId` — ou sur la première photo si celle-ci n'a plus de
// créneau. Faux si l'aperçu n'a pas pu être arrêté (le réglage attend alors
// la fin, comme en lecture).
function reopenPausedAt(photoId) {
    if (pkg.previewPlaybackState?.() !== 'paused') return false;
    pendingTimeline = true;
    // Le bouton plutôt que stopAnimation nu : il remet aussi les commandes.
    el('btnStopAnimation')?.click();
    if (clock.running) return false;
    if (pendingTimeline) applyPending();
    const slots = timeline ? photoSlots(timeline) : [];
    const target = slots.some((slot) => slot.photoId === photoId) ? photoId : slots[0]?.photoId;
    if (target != null) previewPhoto(target);
    return true;
}

const photosPanel = createPhotosPanel({
    getState: () => ({ inputs, ordered, photoMatches, photoPositions, timeline, selectedId }),
    uploads,
    button,
    fetchJson,
    reloadAdjustments,
    receiveAdjustments,
    adjustmentsLocked,
    stopByKey,
    createPlace,
    previewPhoto,
    evictPhotoImages: (id) => playDraw.evictImage(id),
    getMap: () => pkg.getMap?.(),
    getPhotoDisplay: () => photoDisplay,
    setPhotoDisplay: (next) => { photoDisplay = next; },
    photoDisplayScope,
    savePhotoDisplay,
    resetPhotoDisplay,
    makePhotoDisplayDefault,
    previewState: () => pkg.previewPlaybackState?.(),
    shownPhotoId,
    reopenPausedAt,
    msPerQuantum: () => playMsPerDay,
    clockRunning: () => clock.running,
    deferTimeline: () => { pendingTimeline = true; },
    applyTimeline: () => applyTimeline(),
    // Photo ouverte marquée sur le plan, étape choisie d'un clic sur la carte.
    setPhotoFocus: (focus) => planMap.setPhotoFocus(focus),
    pickStop: (options) => planMap.pickStop(options),
    cancelStopPick: () => planMap.cancelStopPick(),
});

// Photos d'une étape en vignettes cliquables (bulle de la carte, liste des
// étapes) : celles que montre la lecture (masquées exclues), `max` au plus
// puis « +n ». Un clic ouvre la photo dans l'onglet Photos. null sans photo.
function stopPhotoStrip(stopKey, { max = 4 } = {}) {
    const ids = photoByStop.get(stopKey) || [];
    if (!ids.length || !selectedId) return null;
    const strip = document.createElement('div');
    strip.className = 'parcours-stop-photos';
    for (const id of ids.slice(0, max)) {
        const photo = (inputs?.photos || []).find((p) => p.id === id);
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'parcours-stop-photo';
        open.dataset.photoId = String(id);
        open.title = photo?.caption || photo?.name || '';
        open.setAttribute('aria-label', t('Ouvrir la photo ${name} dans l’onglet Photos', { name: photo?.name || '' }));
        const img = document.createElement('img');
        // `?v=` : empreinte du fichier (id réattribué après une suppression).
        const version = photo?.file ? `?v=${encodeURIComponent(photo.file)}` : '';
        img.src = `${CONFIG.BASE_URL}/api/parcours/${selectedId}/photos/${id}/thumb${version}`;
        img.alt = '';
        img.loading = 'lazy';
        open.append(img);
        open.addEventListener('click', (event) => {
            event.stopPropagation();
            openPhoto(id);
        });
        strip.append(open);
    }
    if (ids.length > max) {
        const more = document.createElement('span');
        more.className = 'parcours-stop-photos-more small text-muted';
        more.textContent = `+${ids.length - max}`;
        strip.append(more);
    }
    return strip;
}

function openPhoto(id) {
    pkg.hideMapPopup?.();
    pkg.showBsTab?.(document.querySelector('#mainTabs a[href="#photos"]'));
    photosPanel.showPhoto(id);
}

// --- Traces GPS (lot 5) ---------------------------------------------------------

const tracksPanel = createTracksPanel({
    getState: () => ({ inputs, ordered, utcOffset, homeCenter, trackMatches, plannedLegs, selectedId }),
    button,
    fetchJson,
    adjustmentsLocked,
    runUpload: uploads.run,
    reloadAdjustments,
    receiveAdjustments,
    cancelUploads: uploads.cancel,
    // Coupe d'une trace : partie choisie sur le plan, clic sur la trace.
    setTrackTrim: (trim) => planMap.setTrackTrim(trim),
});

// --- Visites du GPS Garmin (gps_visits.py) ---------------------------------------

// Après un import (ou l'oubli des visites) : liste et parcours relus — les
// bornes du formulaire de création suivent les trouvailles du GPS.
const gpsPanel = createGpsPanel({
    getState: () => ({ inputs, ordered, gpsAnchors: gpsAnchorTimes, selectedId }),
    fetchJson,
    reload: () => refreshParcoursList({ select: selectedId }),
    // Après la lecture : traces du GPS aux dates du parcours, à proposer.
    pendingTracks: () => gpsTracksUI.pendingCount(),
    revealTracks: () => gpsTracksUI.reveal(),
});

// Traces enregistrées par le GPS (gps_tracks.py), section « Traces GPS ».
const gpsTracksUI = createGpsTracksUI({
    getState: () => ({ selectedId, utcOffset }),
    fetchJson,
    reloadTracks: (id) => reloadAdjustments(id, { tracks: true }),
    revealSection: () => dataView.revealSection('tracks'),
});

// --- Pose d'un lieu et liste des étapes ------------------------------------------

// Peintures des étapes (parcours_paints.mjs) : pastilles, lieux, piles,
// halo, lignes de journées — fonctions du thème et de la reconstruction,
// mémoïsées par objet de réglages. Définies avant les panneaux qui les
// reçoivent en dépendance.
const paints = createParcoursPaints({
    getPoint: () => pkg.options?.point,
    getStyleOverrides: () => styleOverrides,
    getCardsOverrides: () => cardsOverrides,
    getOrdered: () => ordered,
    getFan: () => planMap.fan(),
    isSelectedFeature: (feature) => planMap.isSelectedFeature(feature),
    getGcColors: () => pkg.defaultGcColors,
    tablerGlyph,
    renderTheme: RENDER_THEME,
});
const {
    stopStyle, cachedStyle, kindColor, dayIndexes, paintOfStop, featurePaint,
    currentStopLabels, haloStyle, featureIconClass, stopIconClass, pointStyle,
    featureEmphasisKinds, featureShowsMark, featureShowsFavorite, emphasisGrowth,
    numberedStyleFor, numberedStyle, featureLabel,
    pileShadowStyle, fanStopStyle, fanLineStyle, fanCenterStyle,
    themePointRadius, themeNumberStyle, placeStyle, lineStyle, trackStyle,
} = paints;

// Dessin de la lecture (parcours_play.mjs) : tête, trait parcouru, étapes
// atteintes, nuit, cartons, cartes postales — deux couches postrender
// recréées par `ensureLayers` au début de chaque lecture.
const playDraw = createParcoursPlayDraw({
    getState: () => ({
        clock, timeline, currentQ, playback, projected, legProjected,
        inputs, photoByStop, photoDisplay, listing, selectedId,
        msPerDay: playMsPerDay,
    }),
    paints,
    quantumBase,
    renderTheme: RENDER_THEME,
    tablerGlyph,
    stackItem,
    bindCamera: bindCameraSuspension,
    syncAttribution: syncRouteAttribution,
    routeCredit: videoCreditText,
    // Déclarée plus bas : lue au dessin, jamais à l'évaluation du module.
    weather: {
        badge: (qf, options) => weather.badge(qf, options),
        corner: () => weather.corner(),
        scene: (qf) => weather.scene(qf),
        umbrella: (qf, options) => weather.umbrella(qf, options),
        stopWeather: (key) => weather.stopWeather(key),
        legTemp: (index) => weather.legTemp(index),
        tempAt: (qf) => weather.tempAt(qf),
        temperatureUnit: () => weather.temperatureUnit(),
        revision: () => weather.revision(),
        dayText: (dayIndex) => weather.dayText(dayIndex),
        tripText: () => weather.tripText(),
        daySunText: (dayIndex) => weather.daySunText(dayIndex),
    },
    getMap: () => pkg.getMap?.(),
    getPanelRects: () => pkg.getMapPanelRects?.(),
    isRecording: () => pkg.isRecordingActive?.() === true,
    previewState: () => pkg.previewPlaybackState?.(),
    startPreview: () => pkg.startPausedPreview?.(),
    seekTo: (date) => pkg.seekAnimationToDate?.(date),
    // Compte des fiches sans place, repos comme lecture : l'onglet Fiches
    // l'affiche pendant le réglage. Le callback ne part qu'au rendu, donc
    // après l'initialisation complète du module.
    onInfoHidden: (count) => infoUI.reportHidden(count),
    // Vue 3D : projection de la carte 3D pour les calques 2D (photos,
    // fiches, géocacheur), null en 2D.
    project3d: () => view3d.projector(),
    // Réglages de flash du thème (Style › Flash) : en vue 3D, la couche
    // WebGL qui les joue en 2D est masquée — la couche de lecture les
    // dessine en canvas aux positions projetées.
    flashOptions: () => pkg.options?.flash,
});

// Appelé par le panneau photo pour cadrer la lecture sur une photo.
function previewPhoto(photoId) {
    return playDraw.previewPhoto(photoId);
}

// Attendue avant la première frame d'un enregistrement : résout `true` quand
// toutes les photos de la chronologie sont prêtes, `false` au plafond —
// proportionnel à leur nombre par défaut, ou `timeoutMs` explicite — ou si
// `shouldAbort` le demande ; `onProgress` (prêtes, total) optionnel.
// Exportée pour record.js.
export function parcoursPhotosReady(options) {
    return playDraw.photosReady(options);
}

// Photos de la chronologie sans image prête : elles manqueront dans la
// vidéo — le départ d'une capture le signale (mapgl.js).
export function parcoursPhotosMissing() {
    return playDraw.photosMissing();
}

const placeForm = createPlaceForm({
    getState: () => ({ ordered }),
    adjustmentsLocked,
    createPlace,
    updatePlace,
    button,
    renderLayer,
    getMap: () => pkg.getMap?.(),
    lonLatAt: lonLatAtPixel,
    customIcons: CUSTOM_ICONS,
    // Géocache ajoutée à la main : ce que la base locale sait de son code,
    // et les étapes qui le portent déjà (doublon signalé).
    lookupCache: async (code) => (await fetchJson(`/api/parcours/cache-lookup?code=${encodeURIComponent(code)}`)).cache,
    stopsWithCode: (code) => (ordered?.days || []).flatMap((day) => [...day.stops, ...(day.excluded || [])])
        .filter((stop) => stop.code === code),
    parkingsForDay: (date) => suggestParkings(ordered?.days, inputs?.parkings, inputs?.places).get(date) || [],
});

// Panneau d'association à un parking (boucle explicite) : créé après le
// panneau des étapes, qui l'ouvre par la closure paresseuse `openLoopPanel`.
let loopPanel = null;

const stopsPanel = createStopsPanel({
    getState: () => ({
        status, ordered, inputs, counts, logsAvailable, photoByStop,
        // Itinéraires calculés, pour la ligne d'état du résumé : trajets
        // pourvus / trajets au total, seulement quand l'option « Suivre les
        // routes » est active et qu'il y a des trajets.
        routes: (() => {
            if (!routingConfig().enabled) return null;
            const states = [...(routing.effects().states?.values() || [])];
            const total = states.length;
            const done = states.filter((state) => state === 'ready').length;
            return total > 0 ? { done, total, error: routing.state().state === 'error' } : null;
        })(),
        // Approximation : le compteur « jamais relues » se met à jour à la
        // cadence de la collecte (4 s) et le résumé au prochain render().
        collectUnread: parcoursCollectSnapshot()?.collect?.unread || 0,
    }),
    button,
    pruneHoverRows: () => planMap.pruneHoverRows(),
    updateUndoButtons,
    setHoveredStop,
    saveOverrides,
    createPlace,
    updatePlace,
    deletePlace,
    adjustmentsLocked,
    // État de lecture sans le toast d'`adjustmentsLocked` : le panneau
    // l'utilise pour griser des boutons pendant le rendu.
    playbackRunning: () => clock.running,
    weatherOfDay: (date) => weather.dayTextOf(date),
    // Pastille d'une ligne d'étape : le libellé accessible est composé ici,
    // où vivent déjà les textes de la météo, pas dans le panneau de liste.
    weatherOfStop: (key) => {
        const w = weather.stopWeather(key);
        if (!w) return null;
        // Les lignes de la liste sont une frontière d'affichage : `temp` y
        // est déjà dans l'unité choisie (la météo interne reste en °C).
        const temp = toDisplayUnit(w.temp, weather.temperatureUnit());
        const label = [skyLabel(w.sky, w.night), temperatureText(temp)].filter(Boolean).join(' · ');
        return { ...w, temp, label };
    },
    reorderDay,
    moveStop,
    moveStopToDay,
    resetDayOrder,
    overrideOf,
    placeOf,
    pinnedTimeOf,
    pinStopTime,
    excludeStop,
    startPlaceMove: (place) => placeForm.startMove(place),
    buildIconPicker: (container, selected, onPick) => placeForm.buildIconPicker(container, selected, onPick),
    stopStyle,
    dayIndexes,
    paintOfStop,
    currentStopLabels,
    placeCategories: PLACE_CATEGORIES,
    customIcons: CUSTOM_ICONS,
    getMap: () => pkg.getMap?.(),
    showDataTab: showStopsInData,
    photoStrip: stopPhotoStrip,
    // Portion de trace GPS d'un trajet « from>to » : la ligne de trajet de
    // la liste y lit la vraie longueur et la vitesse d'une trace.
    trackPathOf: (key) => trackLegPaths.get(key) || null,
    // Points de passage d'un trajet (panneau du trajet : compte, effacer).
    legViaOf: (fromKey, toKey) => legViaOf(fromKey, toKey),
    // « Dessiner le trajet » : tracé à la main sur le plan.
    startLegDraw: (fromKey, toKey) => planMap.startLegDraw(fromKey, toKey),
    // Tracé prévu suivi (ou dont le trajet est détaché).
    plannedLegOf: (key) => plannedLegs.get(key) || null,
    // État de calcul d'un trajet routable, tel qu'affiché dans sa ligne :
    // 'ready' / 'no-route' / 'pending' (routeEffects), décliné en 'loading'
    // pendant la boucle et en 'error' pour les trajets restés non calculés
    // après un échec du fournisseur.
    routeLegState: (key) => visibleRouteLegState(key),
    // Distance hors chemin (km) du trajet calculé — les raccords en ligne
    // droite à ses deux étapes ; 0 sans itinéraire (non calculé, pas de
    // route, trace ou tracé prévu, ligne droite).
    routeLegOffKm: (key) => routing.effects().hints.get(key)?.offKm || 0,
    routeBusy: () => routing.state().state === 'loading',
    recomputeLegRoute: (key) => routing.recomputeLeg(key),
    // Étapes sélectionnées dans la liste : halo sur le plan.
    setSelectedStops: (keys) => planMap.setSelectedKeys(keys),
    // Trajet ouvert dans la liste : mis en évidence sur le plan.
    setPickedLeg: (key) => planMap.setPickedLeg(key),
    // « Lire depuis ici » : l'étape directement, la journée depuis sa nuit
    // (le carton « Jour n » s'affiche donc aussi). `timeline.days` ne liste
    // que les journées avec étapes : le rang se relit par la première étape.
    playFromStop: (stop) => playFromQ(qOfStop(stop)),
    playLoop: (fromStop, endStop) => playLoop(fromStop, endStop),
    playFromDay: (day) => {
        const first = timeline?.stops?.find((item) => item.key === day?.stops?.[0]?.key);
        const startQ = first ? timeline.days[first.day]?.startQ : null;
        return playFromQ(startQ ?? qOfStop(day?.stops?.[0]));
    },
    saveSoftMode: (mode) => saveSoftMode(mode),
    // « Associer à un parking » (barre de sélection et panneau d'étape) :
    // boucle explicite écrite sur le lieu parking (parcours_loop_panel.mjs).
    openLoopPanel: (entries) => loopPanel?.open(entries),
});

loopPanel = createLoopPanel({
    getState: () => ({ ordered, inputs }),
    createPlace,
    updatePlace,
    adjustmentsLocked,
});

function renderStops(errorMessage = '') {
    stopsPanel.render(errorMessage);
}

// Trajets courts du parcours ouvert : à pied (défaut) ou à vélo
// (`soft_mode`). Enregistré dans le parcours, puis reconstruction : durées,
// ordre, itinéraires (profil vélo ou piéton) et pictogrammes suivent.
async function saveSoftMode(mode) {
    const pid = selectedId;
    const next = mode === 'bike' ? 'bike' : 'walk';
    if (pid == null || !inputs?.parcours || adjustmentsLocked()) return;
    if ((inputs.parcours.soft_mode || 'walk') === next) return;
    let body;
    try {
        body = await fetchJson(`/api/parcours/${pid}`, {
            method: 'PATCH',
            body: JSON.stringify({ soft_mode: next }),
        });
    } catch (error) {
        console.warn('[PARCOURS] Mode des trajets non enregistré :', error);
        showToast(error.message || t('Le mode des trajets n’a pas pu être enregistré.'), 'error', t('Parcours'));
        renderStops();
        return;
    }
    const saved = body?.parcours?.soft_mode === 'bike' ? 'bike' : 'walk';
    const item = listing.find((entry) => entry.id === pid);
    if (item) item.soft_mode = saved;
    if (pid !== selectedId || !inputs?.parcours) return;
    inputs.parcours = { ...inputs.parcours, soft_mode: saved };
    rebuild();
    renderStops();
    applyTimeline();
}


// --- Itinéraires (lot 6, parcours_routing_ui.mjs) --------------------------------

// Carte « Itinéraires » : réglages (activation, fournisseur, clé ORS),
// calcul des routes en chaîne et cache de page — tout l'état y vit ;
// `rebuild` lui demande requêtes et effets via `computeRuns`.
const routing = createParcoursRouting({
    getState: () => ({ selectedId, ordered, inputs }),
    fetchJson,
    adjustmentsLocked,
    receiveAdjustments,
    rebuild,
    renderStops,
    applyTimeline,
    clockRunning: () => clock.running,
    deferTimeline: () => { pendingTimeline = true; },
    syncAttribution: syncRouteAttribution,
});

function routingConfig() { return routing.config(); }

// --- Météo (parcours_weather_ui.mjs) ----------------------------------------------

// Section « Météo » : accord par parcours, relevés, corrections. Elle ne change
// ni l'ordre ni les durées : rien à reconstruire, seulement à redessiner.
const weather = createParcoursWeather({
    getState: () => ({ selectedId, timeline, inputs, listing, msPerDay: playMsPerDay, utcOffset }),
    fetchJson,
    syncAttribution: syncRouteAttribution,
    playFrom: (q) => playFromQ(q),
    revealTracks: () => dataView.revealSection('tracks'),
    changed: () => {
        stopsPanel.refreshWeather();
        cardsUI.sync();
        // Trait aux couleurs des températures : plan et vue 3D les gardent.
        if (stopStyle().trail_color_by === 'temperature') {
            renderLayer();
            view3d.styleChanged();
        }
        pkg.refreshStatsPanels?.();
        pkg.getMap?.()?.render();
    },
});

// État de routage montré dans la liste des étapes : l'état intrinsèque du
// trajet ('ready' / 'no-route' / 'pending'), décliné avec la boucle globale —
// en cours pendant le calcul, en erreur pour les trajets restés non calculés
// après un échec du fournisseur.
function visibleRouteLegState(key) {
    const base = routing.effects().states?.get(key) || null;
    if (!base || base !== 'pending') return base;
    const global = routing.state().state;
    if (global === 'error') return 'error';
    if (global === 'loading' && routing.legActive(key)) return 'loading';
    return 'pending';
}

// Points de passage du trajet « from>to » ([[lon, lat], …]) ou null.
function legViaOf(fromKey, toKey) {
    return legVia(new Map((inputs?.overrides || []).map((o) => [o.key, o])), fromKey, toKey);
}
function renderRouting() { routing.render(); }
function bindRouting() { routing.bind(); }
function ensureRoutes(options) { return routing.ensure(options); }

// --- Onglet Style : étapes et trait (points.parcours_style) -------------------------
//
// Carte « Étapes du parcours » (menu_points.html) et sous-onglet Trajet de la
// page (menu_trail_parcours.html). Réglages du thème : le suivi « modifié » du
// thème les voit passer (profiles.js écoute l'onglet Style), sans
// enregistrement ici.


// Panneau « Style du parcours » : contrôles de la carte Étapes
// (parcours_style_ui.mjs). L'écriture dans le thème et le rafraîchissement
// restent ici.
const styleUI = createParcoursStyleUI({
    getStyle: stopStyle,
    commitStyle: commitParcoursStyle,
    renderTheme: RENDER_THEME,
    // Graphisme des points du thème : l'interrupteur Icône/Vectoriel (masqué
    // sur /parcours) reste la source lue par ui.js et les thèmes — le
    // basculer passe par son `change` (options, aperçu, rafraîchissement).
    getPointMode: () => pkg.options?.point?.mode,
    setPointMode: (mode) => {
        const toggle = document.getElementById('switchIconeVectoriel');
        const vector = mode !== 'icone';
        if (!toggle || toggle.checked === vector) return;
        toggle.checked = vector;
        toggle.dispatchEvent(new Event('change'));
    },
});

// Sous-onglet Style › Fiches : fiche des caches (points.parcours_info,
// parcours_info_ui.mjs). Dessinée par la lecture et par le plan au repos.
const infoUI = createParcoursInfoUI({
    getInfo: () => paints.infoSettings(),
    commitInfo: commitParcoursInfo,
    accentSample: () => paints.stopStyle().colors.find,
    tablerGlyph,
    // Bandeau « chiffres manquants » : mène à la section de collecte, ouverte
    // et repérée une fois l'onglet Données réellement affiché (fondu ~150 ms).
    showCollect: () => {
        pkg.showBsTab?.(document.querySelector('#mainTabs a[href="#data"]'));
        dataView.show('enrich');
        setTimeout(() => {
            const card = dataView.revealSection('collect', { block: 'center' });
            if (!card) return;
            card.querySelector('summary')?.focus({ preventScroll: true });
            card.classList.add('gc-control-flash');
            setTimeout(() => card.classList.remove('gc-control-flash'), 2000);
        }, 250);
    },
    // Fiche épinglée d'exemple : apparition/disparition avec le sous-onglet.
    onStudioToggle: () => {
        planMap.refreshInfo();
        pkg.getMap?.()?.render();
    },
});

// Sous-onglet Style › Cartons : contenu et apparence des cartons de la
// lecture (points.parcours_cards, parcours_cards_ui.mjs).
const cardsUI = createParcoursCardsUI({
    getCards: () => paints.cardsSettings(),
    getInfo: () => paints.infoSettings(),
    commitCards: commitParcoursCards,
    previewLines: (kind) => {
        if (!timeline?.stops?.length) return null;
        if (kind === 'open') return playDraw.openCardText();
        if (kind === 'end') return playDraw.endCardText();
        return playDraw.dayCardText(timeline.days?.length > 1 ? 1 : 0);
    },
    cardsOn: () => !!playback.day_cards,
    showPlayback: () => {
        pkg.showBsTab?.(document.querySelector('#mainTabs a[href="#animation"]'));
        const box = el('parcoursDayCards');
        const pane = box?.closest('.tab-pane');
        // Sous-onglets d'Animation : boutons à `data-bs-target`.
        if (pane?.id) pkg.showBsTab?.(document.querySelector(`[data-bs-target="#${pane.id}"], a[href="#${pane.id}"]`));
        setTimeout(() => {
            if (!box) return;
            box.scrollIntoView({ block: 'center' });
            box.focus({ preventScroll: true });
            const row = box.closest('label') || box;
            row.classList.add('gc-control-flash');
            setTimeout(() => row.classList.remove('gc-control-flash'), 2000);
        }, 250);
    },
    showOnMap: showCardOnMap,
    cardHasPhotos: (kind) => {
        if (!timeline?.stops?.length) return null;
        const chosen = playDraw.cardPhotos();
        if (kind === 'open') return chosen.open != null;
        if (kind === 'end') return chosen.end.length > 0;
        return chosen.days[timeline.days?.length > 1 ? 1 : 0] != null;
    },
});

function commitParcoursCards(cards) {
    if (!pkg.options?.point) return;
    if (selectedId == null) {
        pkg.options.point.parcoursCards = cards;
        cardsUI.sync();
        pkg.getMap?.()?.render();
        return;
    }
    const base = normalizeParcoursCards(pkg.options.point.parcoursCards);
    cardsOverrides = artisticOverridesAfter(base, paints.cardsSettings(), cards, cardsOverrides);
    cardsUI.sync();
    // En pause, rien ne redessine la carte de lui-même.
    pkg.getMap?.()?.render();
    saveParcoursArtistic('cards');
}

// Quantum au cœur d'un carton (`kind` : open, day, end) — pleinement
// visible —, ou null quand la chronologie n'en a pas (cartons coupés).
function cardPeakQ(kind) {
    if (!timeline?.stops?.length || !playback.day_cards) return null;
    if (kind === 'open') return timeline.openCardQ > 0 ? timeline.openCardQ / 2 : null;
    if (kind === 'end') return timeline.endCardQ > 0 ? timeline.quanta - timeline.endCardQ / 2 : null;
    const day = timeline.days?.length > 1 ? 1 : 0;
    const options = sceneTimingOptions(playMsPerDay);
    let best = null;
    for (let q = 0; q <= timeline.quanta; q++) {
        const card = dayCardAt(timeline, q, options);
        if (card?.day !== day) {
            if (best) break;
            continue;
        }
        if (!best || card.alpha > best.alpha) best = { q, alpha: card.alpha };
        if (card.alpha >= 1) break;
    }
    return best ? best.q : null;
}

// « Voir sur la carte » de Style › Cartons : l'aperçu s'ouvre en pause sur
// le carton — comme un saut de la barre de chronologie.
function showCardOnMap(kind) {
    const q = cardPeakQ(kind);
    if (q == null) {
        showToast(!timeline?.stops?.length
            ? t('Ouvrez un parcours pour voir ses cartons sur la carte.')
            : t('Les cartons sont coupés : allumez « Nuit et carton » dans les réglages de lecture.'), 'info', t('Parcours'));
        return false;
    }
    const state = pkg.previewPlaybackState?.();
    if (state === 'recording') return false;
    if (state === 'idle') {
        if (pkg.startPausedPreview?.() === false) return false;
    } else if (state === 'playing') {
        pkg.setPreviewPaused?.(true);
    }
    const target = dateOfDayIndex(quantumBase, Math.max(0, Math.min(timeline.quanta - 1, Math.round(q))));
    return pkg.seekAnimationToDate?.(target) !== false;
}

function commitParcoursInfo(info) {
    if (!pkg.options?.point) return;
    pkg.options.point.parcoursInfo = info;
    infoUI.sync();
    // Cartons qui reprennent les couleurs de la fiche.
    cardsUI.sync();
    // Au repos ou en pause, rien ne redessine la carte de lui-même.
    planMap.refreshInfo();
    pkg.getMap?.()?.render();
}

// Surcharges après un geste de réglage : seules les clés que le geste a
// changées sont touchées — posées quand la valeur diffère du défaut (bloc du
// thème), retirées quand elle y revient. Les clés couvertes par aucun
// contrôle ne risquent donc pas de disparaître au premier geste venu.
function artisticOverridesAfter(base, before, after, overrides) {
    const next = { ...overrides };
    for (const key of Object.keys(after)) {
        if (JSON.stringify(after[key]) === JSON.stringify(before[key])) continue;
        if (JSON.stringify(after[key]) === JSON.stringify(base[key])) delete next[key];
        else next[key] = after[key];
    }
    return next;
}

// Parcours ouvert : le réglage est propre au parcours — le thème, qui sert
// de défaut, n'est pas touché. Sans parcours ouvert, l'écriture dans le
// thème est inchangée (suivi « modifié » de profiles.js).
function commitParcoursStyle(style) {
    if (!pkg.options?.point) return;
    if (selectedId == null) {
        pkg.options.point.parcoursStyle = style;
        styleUI.sync();
        parcoursStyleChanged();
        return;
    }
    const base = normalizeParcoursStyle(pkg.options.point.parcoursStyle);
    styleOverrides = artisticOverridesAfter(base, stopStyle(), style, styleOverrides);
    styleUI.sync();
    parcoursStyleChanged();
    saveParcoursArtistic('style');
}

// Le plan et la liste suivent tout de suite ; la lecture relit le style à
// chaque image. Aussi appelé par mapgl.js quand la couche de points est
// recréée (chargement d'un thème : moteur › styleChanged).
function parcoursStyleChanged() {
    pkg.syncSoloLayers?.();
    renderLayer();
    renderStops();
    view3d.styleChanged();
}

// Vue 3D de la page (parcours_3d.js, MyGCFlow_Plan_Survol_3D.md) : carte
// MapLibre montée dans le viewport OpenLayers, sur la même chronologie.
const view3d = createParcours3d({
    lightClock: (q) => weather.lightClock(q),
    getMap: () => pkg.getMap?.(),
    getState: () => ({ timeline, ordered, msPerQuantum: playMsPerDay }),
    getStyle: () => stopStyle(),
    getPlayback: () => playback,
    getPoint: () => pkg.options?.point,
    // Couleurs GC par type : points vectoriels en mode « gc ».
    getGcColors: () => pkg.defaultGcColors,
    // Couleur de chaque trajet du trait, comme la lecture 2D ; en mode
    // température, tonalités de leurs tronçons pour le dégradé segmenté.
    legColor: (k) => playDraw.legTrailColor(k),
    legTones: (k) => playDraw.legTrailToneSegments(k),
    saveSettings: saveSettingsPatch,
    isRecording: () => pkg.isRecordingActive?.() === true,
    parcoursSelected: () => selectedId != null,
    saveParcoursSurvol3d,
    movePopup: (coordinate) => pkg.moveMapPopup?.(coordinate),
    hidePopup: () => pkg.hideMapPopup?.(),
    showBsTab: (a) => pkg.showBsTab?.(a),
    t,
});

// Bascule 2D ⇄ 3D (annoncée par parcours_3d.js) : la couche du plan reste
// visible dans les deux vues — en 3D, elle porte l'aperçu des fiches projeté
// pendant que sa fonction de style neutralise ses géographies. OpenLayers
// sertirait sinon son rendu en cache sans invalidation : étapes et trajets
// 2D en doublon par-dessus la carte 3D à l'entrée, plan vide au retour en
// 2D (constat 2026-12-21).
document.addEventListener('mygcflow:parcours-view', () => {
    planMap.layer()?.changed();
});

// Reflète le thème dans les contrôles (même contrat que syncPointOptionsUI,
// qui l'appelle au chargement d'un thème).
export function syncParcoursStyleUI() {
    styleUI.sync();
    infoUI.sync();
    cardsUI.sync();
}

function bindParcoursStyle() {
    styleUI.bind();
    infoUI.bind();
    cardsUI.bind();
}


// --- Carte : plan du parcours (parcours_plan.mjs) ---------------------------------

// Couche `parcours` au repos : étapes par journée, piles et éventail,
// lien liste ↔ carte, glisser des repères, bulle et menu au clic droit.
// La couche et son état y vivent ; les gestes sont injectés.
const planMap = createParcoursPlan({
    getState: () => ({ clock, ordered, inputs, selectedId, photoByStop }),
    paints,
    stackItem,
    placeForm,
    stopByKey, placeOf, button,
    pinnedTimeOf, pinStopTime, excludeStop,
    saveOverrides, placeById, updatePlace, pushHistory, deletePlace, createPlace,
    openStopDetails, adjustmentsLocked,
    exit3d: () => { if (view3d.active()) void view3d.setEnabled(false); },
    is3d: () => view3d.active(),
    lonLatAt: lonLatAtPixel,
    closeDetailsExcept,
    pickStopRow,
    getMap: () => pkg.getMap?.(),
    hidePopup: () => pkg.hideMapPopup?.(),
    showPopup: (coordinate, render) => pkg.showMapPopup?.(coordinate, render),
    showDataTab: showStopsInData,
    photoStrip: stopPhotoStrip,
    drawInfoLabels: (event, entries, info) => playDraw.drawNearLabels(event, entries, info),
    drawInfoFixedPreview: (event, stop, info) => playDraw.drawInfoFixedPreview(event, stop, info),
    // Chemin dessiné d'un trajet (trace, itinéraire ou ligne brisée) ; la
    // portion de trace seule pour le mode du trajet.
    legPathOf: (key) => legPaths.get(key) || null,
    trackPathOf: (key) => trackLegPaths.get(key) || null,
    legTemp: (key) => weather.legTemp(key),
    legViaOf: (fromKey, toKey) => legViaOf(fromKey, toKey),
    viaAutoLines: (key) => routing.autoLines(key),
    parkingSuggestions: () => mergeParkingSuggestions(stopsPanel.parkingsByDate()),
});

// Étape cliquée sur la carte (2D ou 3D) : sa ligne est mise en avant dans
// la liste tant que la bulle de la carte montre cette étape — la bulle
// fermée (Échap, clic ailleurs, plan refait) ou remplacée par une autre,
// la mise en avant s'éteint. Observée sur la bulle elle-même (#gcPopup de
// mapgl.js) : tous les chemins qui la ferment y passent.
let pickedBubbleObserver = null;
function pickStopRow(stop) {
    stopsPanel.markPicked(stop);
    const popup = document.getElementById('gcPopup');
    if (!popup || pickedBubbleObserver) return;
    pickedBubbleObserver = new MutationObserver(() => {
        const key = stopsPanel.pickedKey();
        if (key === null) return;
        const shown = popup.classList.contains('is-visible')
            && popup.querySelector(`.parcours-bubble[data-stop-key="${CSS.escape(key)}"]`);
        if (!shown) stopsPanel.markPicked(null);
    });
    pickedBubbleObserver.observe(popup, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
}

function closeDetailsExcept(key) {
    const open = stopsPanel.getEditKey();
    if (open === null || open === key) return;
    stopsPanel.setEditKey(null);
    renderStops();
}

function renderLayer(options) { planMap.render(options); }
function setHoveredStop(stop) { planMap.setHoveredStop(stop); }
// Clic sur la carte : en 2D, les objets du plan ; en 3D, hit-test des étapes
// rendues par la carte 3D (relief compris) — même bulle, ancrée à la
// projection de l'étape et suivie aux mouvements de la caméra.
function parcoursPopupAt(pixel) {
    if (!view3d.active()) return planMap.popupAt(pixel);
    const hit = view3d.stopAt(pixel);
    if (!hit) return null;
    const stop = stopByKey(hit.key);
    const map = pkg.getMap?.();
    if (!stop || !map) return null;
    closeDetailsExcept(stop.key);
    pickStopRow(stop);
    view3d.setPopupAnchor(hit.lonlat);
    return { coordinate: map.getCoordinateFromPixel(hit.px), render: (box) => planMap.fillStopBubble(box, stop) };
}
// [lon, lat] sous un pixel de la carte : en 3D, lu sur la carte MapLibre
// (relief compris) — la vue OpenLayers y est masquée et ne suit pas la
// caméra 3D, sa coordonnée ne désigne pas le point cliqué.
function lonLatAtPixel(pixel) {
    if (view3d.active()) return view3d.lonLatAt(pixel);
    const coordinate = pkg.getMap?.()?.getCoordinateFromPixel(pixel);
    return coordinate ? ol.proj.toLonLat(coordinate) : null;
}
function closeFan() { planMap.closeFan(); }

// --- Relevé (tests) ---------------------------------------------------------------

export function getParcoursSnapshot() {
    const source = planMap.layer()?.getSource();
    return {
        status,
        ids: listing.map((item) => item.id),
        suggestions: listUI.suggestions().map((item) => ({ ...item, name: suggestionName(item) })),
        suggestionsTotal: listUI.totalSuggestions(),
        selectedId,
        logsAvailable,
        days: (ordered?.days || []).map((day) => ({
            date: day.date,
            keys: day.stops.map((stop) => stop.key),
            times: day.stops.map((stop) => minutesToTime(stop.arrivalMin)),
            reasons: day.stops.map((stop) => stop.reason),
            logOrder: day.diagnostics.logOrder,
            clockBacktrack: day.diagnostics.clockBacktrack,
            manual: day.manual,
            excluded: day.excluded.map((stop) => stop.key),
            legModes: day.legs.map((leg) => leg.mode),
        })),
        // Mode des trajets courts de la reconstruction (`soft_mode`).
        softMode: ordered?.softMode || null,
        // Étapes comptées du parcours, et géocaches ajoutées à la main
        // (étapes `find` portées par un lieu « cache »).
        stopCount: ordered?.stopCount ?? 0,
        manualCaches: (ordered?.days || []).flatMap((day) => day.stops
            .filter((stop) => stop.manual)
            .map((stop) => ({ key: stop.key, date: day.date, index: stop.index, code: stop.code,
                name: stop.name, type: stop.type, lat: stop.lat, lon: stop.lon }))),
        overrides: (inputs?.overrides || []).map((o) => ({ ...o })),
        places: (inputs?.places || []).map((p) => ({ ...p })),
        // Parkings proposés par journée (date → [{ name, lat, lon, codes }]).
        parkings: Object.fromEntries([...stopsPanel.parkingsByDate()].map(([date, list]) => [date, list.map((p) => ({ ...p }))])),
        adjustmentRevision: adjust.revision(),
        overridesQueued: adjust.queued(),
        undoDepth: adjust.depths().undo,
        redoDepth: adjust.depths().redo,
        editKey: stopsPanel.getEditKey(),
        // Sélection multiple de la liste (ordre du parcours) et étapes du
        // plan qui portent son halo (une pile : si l'un de ses membres l'est).
        selection: stopsPanel.selectedKeys(),
        selectedOnMap: (source?.getFeatures() || [])
            .filter((f) => f.get('role') === 'stop' && planMap.isSelectedFeature(f))
            .map((f) => f.get('key')),
        picking: placeForm.isPicking(),
        placeDraft: placeForm.draft() ? { ...placeForm.draft() } : null,
        // Photo ouverte dans l'onglet Photos, marquée sur le plan ({ id,
        // stopKey, lon, lat, drawn: rôles dessinés }), et mode « choisir
        // l'étape sur la carte ».
        photoFocus: planMap.photoFocus(),
        stopPicking: planMap.stopPicking(),
        photos: (inputs?.photos || []).map((photo) => ({
            id: photo.id,
            stopKey: photo.stopKey,
            match: photoMatches.get(photo.id) || null,
            trackPosition: photoPositions.get(photo.id) || null,
            hidden: !!photo.hidden,
            favorite: !!photo.favorite,
            caption: photo.caption || '',
            crop: photoCrop(photo),
        })),
        cameras: (inputs?.cameras || []).map((c) => ({ ...c })),
        photoStops: Object.fromEntries([...photoByStop].map(([key, ids]) => [key, [...ids]])),
        photosLoaded: playDraw.imageStats().loaded,
        photosThumbs: playDraw.imageStats().thumbs,
        photosPinSprites: playDraw.imageStats().pinSprites,
        photosMissing: playDraw.photosMissing(),
        // Lot 9 : réglages d'affichage, créneaux et cartes peintes à la
        // dernière image (centre, taille et cadre en px du canevas).
        photoDisplay: { ...photoDisplay },
        photoSlots: timeline ? photoSlots(timeline).map((slot) => ({ ...slot })) : [],
        photoView: playDraw.lastPhotoView() ? { ...playDraw.lastPhotoView() } : null,
        photoCards: playDraw.lastPhotoCards().map((card) => ({
            photoId: card.photoId,
            x: card.x + card.dx,
            y: card.y + card.dy,
            width: (card.w + 2 * card.frame.side) * card.scale * card.effectScale,
            height: (card.h + card.frame.top + card.frame.bottom) * card.scale * card.effectScale,
            frame: card.frame.kind,
            scale: card.scale,
            alpha: card.alpha,
            rotation: card.rotation,
            caption: card.captionAlpha > 0 ? card.caption : '',
            leader: !!card.leader,
            pinned: !!card.pinned,
            pan: card.pan ?? null,
            round: card.round ?? 0,
            badge: card.badge ?? 0,
            ring: card.ring ?? null,
            kenBurns: card.kenBurns ?? null,
            kenBurnsShift: card.kenBurnsShift ?? 0,
            grey: card.grey ?? 0,
            thumb: !!card.thumb,
        })),
        photoFlashes: [...playDraw.lastFlashes()],
        tracks: (inputs?.tracks || []).map((track) => ({
            id: track.id, name: track.name, pointCount: track.pointCount,
            start: track.start, end: track.end, trimmed: !!track.trimmed,
            segments: (track.segments || []).length,
        })),
        // Traces dessinées sur le plan : features et sommets reprojetés
        // (mémoïsés d'un geste à l'autre, parcours_plan_features.mjs).
        tracksDrawn: (source?.getFeatures() || []).filter((f) => f.get('role') === 'track')
            .reduce((out, f) => ({ features: out.features + 1, vertices: out.vertices + f.getGeometry().getCoordinates().length }),
                { features: 0, vertices: 0 }),
        trackTimes: Object.fromEntries([...trackMatches].map(([key, m]) => [key, minutesToTime(m.minutes)])),
        // Sérialisable (forDay est une fonction, perDay une Map) : forme
        // plate, les décalages par journée à part pour les recettes du fuseau.
        utcOffset: {
            minutes: utcOffset.minutes,
            source: utcOffset.source,
            uniform: utcOffset.uniform ?? true,
        },
        utcOffsetPerDay: Object.fromEntries(utcOffset.perDay || []),
        utcOffsetSuspect: tracksPanel.offsetSuspect(),
        // Visites du GPS : heures appliquées (clé → HH:MM locale), étapes
        // lues sur le GPS seul, caches sans position, visites gardées.
        gps: {
            times: Object.fromEntries([...gpsAnchorTimes].map(([key, minutes]) => [key, minutesToTime(minutes)])),
            stops: orderedStops().filter((stop) => stop.gps).map((stop) => stop.key),
            unplaced: (inputs?.gpsUnplaced || []).map((item) => item.code),
            visits: inputs?.gpsVisits ? { ...inputs.gpsVisits } : null,
            // Lecture en cours (phase, titre, détail, valeur) et dernier bilan.
            progress: gpsPanel.progress(),
            result: gpsPanel.result(),
            offer: gpsPanel.offer(),
            tracks: gpsTracksUI.snapshot(),
        },
        trackLegs: (timeline?.legs || []).filter((leg) => leg.mode === 'track').length,
        routing: {
            ...routingConfig(),
            ...routing.state(),
            revision: routing.revision(),
            requests: routing.runs().filter((run) => run.keys.length > 0).length,
            routed: routing.effects().paths.size,
            // Extrémités de chaque itinéraire (« from>to » → [début, fin]),
            // raccordées aux étapes (anchorPath de parcours_routing.mjs).
            pathEnds: Object.fromEntries([...routing.effects().paths].map(([key, path]) => [key, [path[0], path.at(-1)]])),
            // États affichés dans les lignes de trajet (« from>to » →
            // ready / no-route / pending / loading / error).
            legStates: Object.fromEntries([...(routing.effects().states?.keys() || [])]
                .map((key) => [key, visibleRouteLegState(key)])),
            modes: (timeline?.legs || []).filter((leg) => !leg.night).map((leg) => leg.mode),
        },
        // Météo : réglages, demande, résumé de chaque journée, pastille et
        // légende des températures de la dernière image de lecture.
        weather: {
            ...weather.snapshot(),
            badge: playDraw.lastWeatherBadge(),
            temperatureLegend: playDraw.lastTemperatureLegend(),
            corner: weather.corner(),
            scene: playDraw.lastAmbience(),
            umbrellaOpen: playDraw.lastUmbrella(),
        },
        // Apparence des étapes et du trait (thème, points.parcours_style) et
        // ce que le plan en fait : numéro et couleur de chaque pastille (rendu
        // thème : de la pastille du numéro, `offset` = son décalage), style
        // de la ligne (null : aucune). `themePoints` : couche WebGL des points
        // du thème affichée ; `playStops` : étapes peintes à la dernière image
        // de la lecture (dont en train d'apparaître).
        style: stopStyle(),
        // Fiche des caches (thème, points.parcours_info) : réglages, et ce
        // qui est dessiné — en lecture (`play` : étape de la fiche
        // temporaire `current`, fiches à côté des étapes `near`, masquées
        // faute de place `hidden`, cartouche `fixed`) et au repos (`rest`,
        // dont le cartouche d'exemple `fixed` du sous-onglet Fiches) ;
        // `facts` : couverture des chiffres lus sur les fiches geocaching.com.
        info: {
            settings: paints.infoSettings(),
            play: { ...playDraw.lastInfo() },
            rest: planMap.infoState(),
            cache: playDraw.infoCacheStats(),
            facts: currentInfoFactsCoverage(),
        },
        // Cartons de la lecture (thème, points.parcours_cards) : réglages et
        // apparence effective (la leur ou celle de la fiche des caches).
        cards: {
            settings: paints.cardsSettings(),
            look: cardAppearance(paints.cardsSettings(), paints.infoSettings()),
        },
        stopStyles: Object.fromEntries((source?.getFeatures() || [])
            .filter((f) => f.get('role') === 'stop')
            .map((f) => {
                const kind = f.get('kind');
                const place = kind === KIND_BASE || kind === KIND_PLACE;
                const paint = place ? { fill: kindColor(kind), hollow: false } : featurePaint(f);
                let main;
                if (place) main = placeStyle(kind, featureIconClass(f));
                else if (stopStyle().render === RENDER_THEME) main = themeNumberStyle(paint, f.get('label') || '');
                else main = numberedStyle(f);
                const image = main?.getImage();
                return [f.get('key'), {
                    // Lieu, base : le texte est le pictogramme, pas un numéro.
                    label: place ? '' : main?.getText()?.getText() || '',
                    color: paint.fill,
                    hollow: paint.hollow,
                    textColor: main?.getText()?.getFill()?.getColor() || null,
                    radius: image?.getRadius?.() ?? null,
                    offset: image?.getDisplacement?.() || null,
                    favorite: featureShowsFavorite(f),
                    // Mise en avant : catégories, symbole DNF, agrandissement.
                    emphasis: featureEmphasisKinds(f),
                    dnfMark: featureShowsMark(f, 'dnf'),
                    grow: emphasisGrowth(featureEmphasisKinds(f)),
                }];
            })),
        themePoints: !!pkg.mainPointsLayerVisible?.(),
        // Aperçus animés de la mise en avant (Style › Points).
        emphasisPreviews: styleUI.previewsSnapshot(),
        // Piles du plan (tête, étapes, libellé), éventail ouvert et position
        // écran de ses étapes.
        stacks: (source?.getFeatures() || [])
            .filter((f) => f.get('role') === 'stop' && (f.get('stackKeys')?.length || 0) > 1)
            .map((f) => ({ key: f.get('key'), keys: [...f.get('stackKeys')], label: f.get('stackLabel') }))
            .sort((a, b) => a.keys.length - b.keys.length || a.key.localeCompare(b.key)),
        stacked: (source?.getFeatures() || []).filter((f) => f.get('stacked')).map((f) => f.get('key')),
        fan: planMap.fan() ? { key: planMap.fan().repKey, keys: [...planMap.fan().keys] } : null,
        fanPixels: Object.fromEntries((source?.getFeatures() || [])
            .filter((f) => f.get('role') === 'fan')
            .map((f) => [f.get('key'), pkg.getMap?.()?.getPixelFromCoordinate(f.getGeometry().getCoordinates())])),
        playStops: { ...playDraw.stopsDrawn() },
        // Trait de lecture réellement groupé/dessiné (relevé e2e : tonalités
        // et couleurs des tronçons en mode température).
        playTrail: playDraw.trailDrawn(),
        // Ligne de la liste marquée « en cours » pendant la lecture.
        listPlaying: stopsPanel.playingKey(),
        planLine: (() => {
            const style = lineStyle();
            const stroke = style?.getStroke();
            return stroke ? { color: stroke.getColor(), width: stroke.getWidth(), dash: stroke.getLineDash() || null } : null;
        })(),
        // Couleur de la ligne de chaque journée (date → couleur), et de chaque
        // journée de la palette (date → couleur).
        planLineColors: Object.fromEntries((source?.getFeatures() || [])
            .filter((f) => f.get('role') === 'line')
            .map((f) => [f.get('date'), lineStyle(dayIndexes().byDate.get(f.get('date')) ?? 0)?.getStroke().getColor() ?? null])),
        // Sommets de la ligne du plan par journée : plus que d'étapes quand
        // les trajets suivent leurs itinéraires ou traces (au repos aussi).
        planLineVertices: (source?.getFeatures() || [])
            .filter((f) => f.get('role') === 'line')
            .reduce((out, f) => {
                out[f.get('date')] = (out[f.get('date')] || 0) + f.getGeometry().getCoordinates().length;
                return out;
            }, {}),
        // Points de passage dessinés (trajet, rang, position, pixel) et pixel
        // du milieu du tracé de chaque trajet (où le saisir pour en poser un).
        planVia: planMap.viaState(),
        // Trajets mis en évidence sur le plan (« from>to », triés) : ouvert
        // dans la liste, survolé/saisi sur la carte, en cours de dessin.
        legFocus: planMap.legFocus(),
        // Coupe d'une trace en cours : éditeur du panneau et partie peinte
        // sur le plan ({ trackId, start, end, drawn, pieces, points }).
        trackTrim: { edit: tracksPanel.trimEdit(), plan: planMap.trimState() },
        // Tracé à la main en cours ({ from, to, points, snap }) ou null.
        legDraw: planMap.drawState(),
        // Tracés prévus : importés (sans les points) et trajets qui les
        // suivent (« from>to » → { plannedId, name, detached }).
        planned: {
            routes: (inputs?.planned || []).map((r) => ({
                id: r.id, name: r.name, pointCount: r.pointCount, lengthM: r.lengthM, ascentM: r.ascentM,
            })),
            legs: Object.fromEntries(plannedLegs),
            drawn: (source?.getFeatures() || []).filter((f) => f.get('role') === 'planned').length,
        },
        // Aux couleurs des modes ou des températures : une ligne par trajet
        // (date, mode ou température, couleur).
        planLegs: (source?.getFeatures() || [])
            .filter((f) => f.get('role') === 'line' && (f.get('mode') ?? f.get('temp')) !== undefined)
            .map((f) => ({
                date: f.get('date'),
                mode: f.get('mode'),
                temp: f.get('temp'),
                color: lineStyle(dayIndexes().byDate.get(f.get('date')) ?? 0, f.get('mode') ?? f.get('temp'))?.getStroke().getColor() ?? null,
            })),
        dayColors: Object.fromEntries((ordered?.days || []).map((day, i) => [day.date, dayColor(i, stopStyle().day_palette)])),
        trail: playDraw.trailOptions(),
        layer: source ? {
            stops: source.getFeatures().filter((f) => f.get('role') === 'stop').length,
            lines: source.getFeatures().filter((f) => f.get('role') === 'line').length,
            draft: source.getFeatures().filter((f) => f.get('role') === 'draft').length,
            parkingSuggestions: source.getFeatures().filter((f) => f.get('role') === 'parkingSuggest').length,
            onMap: !!pkg.getMap?.()?.getLayers().getArray().includes(planMap.layer()),
            visible: planMap.layer().getVisible(),
        } : null,
        // Lien liste ↔ carte : point entouré d'un halo, lignes surlignées.
        hovered: planMap.hoveredFeature()?.get('key') || null,
        // Repère armé par « Déplacer » de sa bulle (seul glissable).
        armedMove: planMap.armedMove(),
        mapHover: planMap.hoverRows().filter((row) => row.isConnected).map((row) => row.dataset.stopKey),
        stopPixels: Object.fromEntries((source?.getFeatures() || [])
            .filter((f) => f.get('role') === 'stop')
            .map((f) => [f.get('key'), pkg.getMap?.()?.getPixelFromCoordinate(f.getGeometry().getCoordinates())])
            .filter(([, px]) => !!px)),
        parkingPixels: (source?.getFeatures() || [])
            .filter((f) => f.get('role') === 'parkingSuggest')
            .map((f) => ({ name: f.get('name') || '', px: pkg.getMap?.()?.getPixelFromCoordinate(f.getGeometry().getCoordinates()) }))
            .filter((item) => !!item.px),
        playback: { ...playback },
        // Lecture : chronologie écran, position du moteur, géocacheur.
        timeline: timeline ? {
            quanta: timeline.quanta,
            stopQ: timeline.stops.map((stop) => stop.q),
            nightLegs: timeline.legs.filter((leg) => leg.night).length,
            totalKm: timeline.totalKm,
            // Début de chaque journée (nuit comprise) : bornes des chapitres.
            dayStartQ: timeline.days.map((day) => day.startQ),
        } : null,
        // Chapitres relevés pendant la dernière capture (ms de vidéo brute).
        chapters: chapterLog.entries(),
        running: clock.running,
        playbackState: pkg.previewPlaybackState?.() || 'idle',
        pauseAtQ: pausePlaybackAtQ,
        currentQ,
        reducedMotion: playDraw.reducedMotion(),
        head: timeline ? headAt(timeline, currentQ) : null,
        infos: parcoursInfosValues(),
        playLayers: playDraw.layersVisible(),
        // Lot 7 : caméra, nuit, carton, pictogramme, crédits.
        camera: (() => {
            const view = pkg.getMap?.()?.getView();
            const pose = cameraPoseAt(timeline, currentQ, pkg.getMap?.()?.getSize(), {
                msPerDay: Math.round(playMsPerDay * 10) / 10,
                frame: FRAMING_FRAME[playback.framing] ?? 1,
            });
            return {
                following: cameraFollowing(),
                suspended: playCamera.suspended(),
                center: view?.getCenter() ? ol.proj.toLonLat(view.getCenter()) : null,
                zoom: view?.getZoom() ?? null,
                // Pose qu'aurait la caméra à la position courante : un saut
                // en pause doit l'atteindre, comme en déroulé continu.
                pose: pose ? { center: ol.proj.toLonLat(pose.center), zoom: pose.zoom } : null,
            };
        })(),
        scene: timeline ? {
            night: playback.day_cards ? nightLevelAt(timeline, currentQ) : 0,
            card: playback.day_cards ? dayCardAt(timeline, currentQ, sceneTimingOptions(playMsPerDay)) : null,
            cardText: (() => {
                const card = playback.day_cards ? dayCardAt(timeline, currentQ, sceneTimingOptions(playMsPerDay)) : null;
                return card ? playDraw.dayCardText(card.day) : null;
            })(),
            openCard: playback.day_cards ? openCardAt(timeline, currentQ, sceneTimingOptions(playMsPerDay)) : null,
            openCardText: (() => {
                const card = playback.day_cards ? openCardAt(timeline, currentQ, sceneTimingOptions(playMsPerDay)) : null;
                return card ? playDraw.openCardText() : null;
            })(),
            endCard: playback.day_cards ? endCardAt(timeline, currentQ, sceneTimingOptions(playMsPerDay)) : null,
            endCardText: (() => {
                const card = playback.day_cards ? endCardAt(timeline, currentQ, sceneTimingOptions(playMsPerDay)) : null;
                return card ? playDraw.endCardText() : null;
            })(),
            // Photos favorites des cartons (choisies) et celles peintes à la
            // dernière image.
            cardPhotos: playDraw.cardPhotos(),
            cardPhotosDrawn: [...playDraw.lastCardPhotos()],
            // Planches de journée de la chronologie, et celle peinte à la
            // dernière image ({ day, photos, alpha }).
            recaps: dayRecaps(timeline).map((r) => ({ ...r, photos: [...r.photos] })),
            recap: playDraw.lastRecap(),
            headMode: headModeAt(timeline, currentQ),
            headGlyph: playback.head === HEAD_PICTOGRAM && !!playDraw.headGlyph(headModeAt(timeline, currentQ)),
        } : null,
        routeCredit: routeCreditText(),
        view3d: view3d.snapshot(),
    };
}

if (isParcoursPage()) {
    registerLifecycleEngine(PARCOURS_ENGINE);
    window.getParcoursSnapshot = getParcoursSnapshot;
    window.getParcoursCollectSnapshot = parcoursCollectSnapshot;
    window.getParcoursLabsSnapshot = parcoursLabsSnapshot;
    window.parcoursPhotosReady = parcoursPhotosReady;
    window.parcoursPhotosMissing = parcoursPhotosMissing;
}
