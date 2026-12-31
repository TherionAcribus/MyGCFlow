// Liste des étapes du parcours ouvert (onglet Données) : une journée par
// section pliable, lignes réordonnables (flèches et glisser-déposer), ligne
// de trajet entre deux étapes (mode effectif, choix du mode de ce segment),
// panneau d'ajustement de l'étape (heure épinglée, durée, journée,
// exclusion ; pour un lieu : nom, type, rôle, catégorie, déplacement,
// suppression) et parkings suggérés. Sélection multiple (Ctrl/Maj + clic,
// comme les photos, ou appui long au tactile) et barre d'actions groupées :
// journée, mode du trajet d'arrivée, exclusion. Clavier : Ctrl/Cmd+flèches
// pour déplacer la ligne focus (ou toute la sélection si elle en fait
// partie), Suppr/Retour arrière pour exclure une étape excluable.
//
// L'état du parcours ouvert arrive par `getState()` ; l'état du panneau
// (étape ouverte, journées repliées, glisser-déposer, sélection) est interne. Toutes les
// écritures (ajustements, lieux) et ce qui touche la carte ou le style sont
// injectés — pas d'import de parcours_data.js.
import { showConfirmation, t } from './notifications.js';
import {
    OFFROAD_MIN_KM,
    categoryOptionLabel,
    dayDiagnosticParts,
    durationText,
    formatDay,
    formatKm,
    formatOffRoad,
    gcCacheLink,
    reasonLabel,
    stopCategoryIcon,
    stopDetail,
    stopLabel,
    stopTime,
    stopsCountText,
    travelModeLabel,
} from './parcours_labels.mjs';
import { LEG_MODES, MODE_ICONS, NIGHT_MODE, TRAVEL_MODES, forcedNightMode, hubLegMode, nightOverrideKey } from './parcours_modes.mjs';
import {
    CONFIDENCE_ANCHORED,
    CONFIDENCE_GEO,
    KIND_BASE,
    KIND_CACHE,
    KIND_PLACE,
    PARKING_CATEGORY,
    REASON_PINNED,
    RECONSTRUCT_DEFAULTS,
    forcedLegMode,
    isCountedStop,
    isDerivedStop,
    isParkingStop,
    isRoutineShortLeg,
    legModeFor,
    legOverrideKey,
    loopGroupStats,
    loopGroupsOfDay,
    minutesToTime,
    visitMinutes,
} from './parcours_reconstruct.mjs';
import { pathLengthKm, travelModeOf } from './parcours_timeline.mjs';
import { reverseKeysSubset } from './parcours_reverse.mjs';
import { MANUAL_CACHE_TYPES } from './parcours_place_form.mjs';
import { formatLatLon, parseLatLon } from './coords_parse.mjs';
import { groundDistanceKm } from './travel_trail.mjs';
import { suggestParkings } from './parcours_parkings.mjs';
import { dayColor, paintTextColor, trailColorFor } from './parcours_style.mjs';
import { drawSky, temperatureText } from './parcours_sky_draw.mjs';

const el = (id) => document.getElementById(id);

// Repère ce qui avait le focus avant la reconstruction de la liste : la
// ligne (étape ou panneau d'ajustement) et le contrôle qui le portait —
// après « Monter », le bouton de l'étape déplacée le récupère.
const FOCUSABLE_CLASSES = [
    'parcours-stop-up', 'parcours-stop-down', 'parcours-stop-text', 'parcours-stop-restore',
    'parcours-edit-time', 'parcours-edit-pin', 'parcours-edit-unpin', 'parcours-edit-visit',
    'parcours-edit-day', 'parcours-edit-exclude', 'parcours-edit-delete-place',
    'parcours-edit-place-name', 'parcours-edit-place-rename', 'parcours-edit-place-kind',
    'parcours-edit-place-day', 'parcours-edit-place-role', 'parcours-edit-place-move', 'parcours-edit-locate',
    'parcours-edit-place-category', 'parcours-loop-toggle', 'parcours-loop-menu-toggle',
];

// Pictogramme d'un mode de trajet (mêmes glyphes que la tête de lecture).
const LEG_ICONS = Object.freeze({ ...MODE_ICONS, straight: 'ti-plane', [NIGHT_MODE]: 'ti-moon' });
// Choix proposés pour un trajet : '' = automatique.
const LEG_CHOICES = Object.freeze(['', ...LEG_MODES]);
// Entre deux journées : '' = une nuit. Pas de « ligne droite » : ce trajet
// en est toujours une, seul le moyen de transport se choisit. De gare à gare…
// (mode déduit), '' = ce mode, et la nuit devient un choix.
const NIGHT_CHOICES = Object.freeze(['', ...TRAVEL_MODES]);
const NIGHT_HUB_CHOICES = Object.freeze(['', NIGHT_MODE, ...TRAVEL_MODES]);
// En dessous, deux journées s'enchaînent au même endroit (même hébergement) :
// aucun trajet à qualifier.
const NIGHT_MIN_KM = 0.05;
// À partir de ce nombre de lignes d'étapes rendues dans une journée, le
// saut de rendu descend de la journée aux lignes elles-mêmes (classe
// `parcours-day--large`, ui_improvements.css). En dessous, les petites
// journées gardent exactement le rendu ordinaire.
const LARGE_DAY_STOP_THRESHOLD = 100;
// État du calcul d'itinéraire d'un trajet routable. Les lignes droites
// voulues (mode imposé, longue distance, point `line`) n'entrent pas dans
// ces états : elles ne sont ni une erreur ni un calcul en attente.
const LEG_ROUTE_ICONS = Object.freeze({
    ready: 'ti-map-route',
    'no-route': 'ti-map-pin-off',
    pending: 'ti-clock',
    loading: 'ti-clock',
    error: 'ti-alert-triangle',
});

function legRouteStateLabel(state) {
    switch (state) {
        case 'ready': return t('itinéraire calculé');
        case 'no-route': return t('pas de route : ligne droite');
        case 'loading': return t('calcul en cours');
        case 'error': return t('erreur de calcul');
        default: return t('calcul en attente');
    }
}

function legRouteStateTitle(state) {
    switch (state) {
        case 'ready': return t('L’itinéraire de ce trajet est calculé.');
        case 'no-route': return t('Le service n’a trouvé aucune route pour ce trajet : il reste en ligne droite.');
        case 'loading': return t('Le calcul de cet itinéraire est en cours.');
        case 'error': return t('Le calcul de cet itinéraire a échoué : la ligne affichée n’est pas définitive.');
        default: return t('Cet itinéraire n’a pas encore été calculé : la ligne affichée n’est pas définitive.');
    }
}

function legModeLabel(mode) {
    if (mode === NIGHT_MODE) return t('nuit');
    return mode === 'straight' ? t('en ligne droite') : travelModeLabel(mode);
}

// Durée d'un trajet : une minute au moins (le formatage est dans
// parcours_labels.mjs, partagé avec le bilan des journées).
function legDurationText(minutes) {
    return durationText(Math.max(1, minutes));
}

// Remplit la ligne de bilan d'une journée : parties texte et répartition
// par mode — un pictogramme (mêmes glyphes que les lignes de trajet) suivi
// de ses kilomètres, sans « km » répété, le total le porte déjà. Le
// pictogramme porte le libellé du mode en title et aria-label.
function fillDayDiagnostic(box, day) {
    const nodes = [];
    for (const part of dayDiagnosticParts(day)) {
        if (nodes.length) nodes.push(document.createTextNode(' · '));
        if (part.text) {
            nodes.push(document.createTextNode(part.text));
            continue;
        }
        const chunk = document.createElement('span');
        chunk.className = 'parcours-day-mode text-nowrap';
        const icon = document.createElement('i');
        icon.className = `ti ${LEG_ICONS[part.mode] || 'ti-walk'} parcours-day-mode-icon`;
        const label = legModeLabel(part.mode);
        icon.title = label;
        icon.setAttribute('role', 'img');
        icon.setAttribute('aria-label', label);
        chunk.append(icon, document.createTextNode(` ${part.kmText}`));
        nodes.push(chunk);
    }
    box.replaceChildren(...nodes);
}

// Météo de la journée : masquée tant qu'elle n'est pas activée ou reçue.
function fillDayWeather(box, text) {
    box.hidden = !text;
    if (!text) {
        box.replaceChildren();
        return;
    }
    const icon = document.createElement('i');
    icon.className = 'ti ti-cloud me-1';
    icon.setAttribute('aria-hidden', 'true');
    box.replaceChildren(icon, document.createTextNode(text));
}

// Pastille météo d'une étape : 16 px CSS, dessinée à la résolution réelle de
// l'écran pour rester nette. Le canevas porte le libellé complet (ciel et
// température) ; la température visible n'est pas relue par les lecteurs
// d'écran.
const STOP_WEATHER_SIZE = 16;

function createStopWeather() {
    const box = document.createElement('span');
    box.className = 'parcours-stop-weather small mt-1';
    box.hidden = true;
    const canvas = document.createElement('canvas');
    canvas.className = 'parcours-stop-weather-sky';
    canvas.setAttribute('role', 'img');
    const temp = document.createElement('span');
    temp.className = 'parcours-stop-weather-temp';
    temp.setAttribute('aria-hidden', 'true');
    box.append(canvas, temp);
    return box;
}

function paintStopWeather(canvas, weather) {
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const pixels = Math.round(STOP_WEATHER_SIZE * ratio);
    if (canvas.width !== pixels || canvas.height !== pixels) {
        canvas.width = pixels;
        canvas.height = pixels;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, STOP_WEATHER_SIZE, STOP_WEATHER_SIZE);
    drawSky(ctx, weather.sky, weather.night, STOP_WEATHER_SIZE / 2, STOP_WEATHER_SIZE / 2, STOP_WEATHER_SIZE);
}

// Même valeur déjà peinte : ne pas toucher au canevas. La liste peut porter
// des milliers d'étapes, et `refreshWeather` passe sur chacune d'elles.
function fillStopWeather(box, weather) {
    const signature = weather
        ? [weather.sky || '', weather.temp ?? '', weather.night ? 'nuit' : 'jour', weather.label || ''].join('|')
        : '';
    if (box.dataset.weatherValue === signature) return;
    box.dataset.weatherValue = signature;
    box.hidden = !weather;
    if (!weather) return;
    const canvas = box.querySelector('canvas');
    canvas.setAttribute('aria-label', weather.label || '');
    paintStopWeather(canvas, weather);
    box.querySelector('.parcours-stop-weather-temp').textContent = temperatureText(weather.temp);
}

// deps : { getState, button, pruneHoverRows, updateUndoButtons,
//          setHoveredStop, saveOverrides, createPlace, updatePlace,
//          deletePlace, adjustmentsLocked, reorderDay, moveStop,
//          moveStopToDay, resetDayOrder, overrideOf, placeOf, pinnedTimeOf,
//          pinStopTime, excludeStop, startPlaceMove, buildIconPicker,
//          stopStyle, dayIndexes, paintOfStop, currentStopLabels,
//          placeCategories, customIcons, getMap, showDataTab, trackPathOf,
//          legViaOf, startLegDraw, plannedLegOf, setSelectedStops,
//          routeLegState, routeBusy, recomputeLegRoute, setPickedLeg,
//          openLoopPanel, playbackRunning, weatherOfDay, weatherOfStop }
// getState() → { status, ordered, inputs, counts, logsAvailable, photoByStop,
//                routes, collectUnread }
export function createStopsPanel(deps) {
    const s = () => deps.getState() || {};
    const button = deps.button;

    let editKey = null;            // étape dont le panneau d'ajustement est ouvert
    let editLegKey = null;         // trajet dont le choix du mode est ouvert (« from>to »)
    let collapsedDays = new Set(); // journées repliées dans la liste (dates ISO)
    let collapsedLoops = new Set(); // boucles repliées (clé du parking d'ouverture)
    let openLoopMenu = null;       // menu « ⋯ » de boucle ouvert { close }
    let loopMenuSeq = 0;
    let playingKey = null;         // étape en cours pendant la lecture
    let pickedStop = null;         // étape cliquée sur la carte { key, placeId }
    let filterText = '';           // recherche dans la liste (nom, code GC)
    let filterReview = false;      // « à vérifier » : heure déduite de la géo
    let searchBound = false;
    let searchTimer = null;
    let currentPredicate = null;   // filtre de la vue rendue (null : tout)

    // Sélection multiple (même grammaire que l'onglet Photos) : Ctrl/Cmd +
    // clic ajoute ou retire une étape, Maj + clic ajoute la plage depuis le
    // dernier clic, un clic simple vide la sélection. Seules les étapes qui
    // ont une ligne propre se sélectionnent (ni base, ni retour au parking,
    // ni exclue). La sélection survit aux filtres et aux reconstructions.
    let selectedKeys = new Set();
    let selectAnchor = null;
    let publishedSelection = '';   // dernière sélection envoyée à la carte
    let bulkSignature = '';        // barre d'actions rendue pour cet état
    let selectionKeysBound = false;
    let bulkStickyBound = false;   // observateurs des décalages posés (bindStickyOffsets)
    let canShift = { up: false, down: false }; // flèches d'une sélection, au dernier rendu

    // Sélection tactile par appui long — premier geste de ce genre dans
    // l'app : il sert de référence. Le seuil reste assez court pour être
    // découvert, la tolérance laisse passer le tremblé naturel du doigt ;
    // au-delà, le geste appartient au défilement (ou au glisser-déposer
    // depuis la poignée) et le minuteur est abandonné définitivement.
    const TOUCH_LONG_PRESS_MS = 500;
    const TOUCH_LONG_PRESS_TOLERANCE = 10; // px
    const TOUCH_CLICK_STAMP_MS = 900;      // validité du relais pointerup → click
    let touchSelectMode = false;  // sélection non vide initiée/entretenue au tactile
    let touchPress = null;        // appui en cours { key, pointerId, startX, startY, timer, fired }
    let suppressTouchClick = null; // click fantôme après un appui long { key, until }
    let touchClick = null;         // tap tactile en attente de son click { key, until }
    let touchSelectionBound = false;

    // Glisser-déposer par Pointer Events depuis la poignée de la ligne :
    // un seul chemin pour souris, tactile et stylet (le drag & drop HTML5 ne
    // fonctionne pas au tactile). La poignée porte `touch-action: none` pour
    // que le geste ne soit pas avalé par le défilement de la liste ; le reste
    // de la ligne reste scrollable et le clavier garde les flèches.
    let drag = null;          // { key, date, pointerId, startX, startY, moved }
    let dropMark = null;      // { kind: 'row', row, after } | { kind: 'day', section }
    let scrollParent = null;  // ancêtre défilant, pour l'auto-défilement
    let dndBound = false;

    function hasAdjustments() {
        return (s().inputs?.overrides?.length || 0) > 0;
    }

    // Verrou de lecture sans effet de bord : `adjustmentsLocked()` affiche
    // aussi le toast d'explication, ce qui n'a pas de sens pendant un rendu.
    function playbackLocked() {
        return deps.playbackRunning?.() === true;
    }

    // Les boutons d'inversion vivent dans des rendus qui ne sont pas refaits
    // au départ ni à la fin d'une lecture : leur état désactivé est donc
    // resynchronisé en place par markPlaying. Le bouton de sélection garde
    // son autre cause de grisé dans data-reverse-ready.
    function syncReverseButtonsDisabled() {
        const locked = playbackLocked();
        for (const btn of el('parcoursStops')?.querySelectorAll('.parcours-day-reverse') || []) {
            btn.disabled = locked;
        }
        const bulkReverse = el('parcoursStopsBulk')?.querySelector('.parcours-bulk-reverse');
        if (bulkReverse) bulkReverse.disabled = locked || bulkReverse.dataset.reverseReady !== 'true';
    }

    // « Masquer les trajets courts » (menu « ⋯ » de la barre d'outils) :
    // préférence de l'écran, globale — pas propre au parcours ouvert —,
    // désactivée par défaut. Même patron de persistance que
    // `parcoursPhotoAutoPreview` (parcours_photos_panel.mjs).
    const HIDE_SHORT_LEGS_KEY = 'parcoursHideShortLegs';
    function hideShortLegsEnabled() {
        try {
            return localStorage.getItem(HIDE_SHORT_LEGS_KEY) === '1';
        } catch {
            return false;
        }
    }

    function setHideShortLegs(enabled) {
        try {
            localStorage.setItem(HIDE_SHORT_LEGS_KEY, enabled ? '1' : '0');
        } catch {
            // Stockage indisponible : le choix vaut pour la session.
        }
    }

    // L'item du menu reflète l'état de l'option : coche affichée et
    // aria-pressed. Appelé au rendu (le clic qui bascule re-rend la liste).
    function syncHideShortLegsItem() {
        const item = el('btnParcoursHideShortLegs');
        if (!item) return;
        item.setAttribute('aria-pressed', String(hideShortLegsEnabled()));
    }

    function focusMarkerOf(el) {
        // Ligne de trajet : le focus revient sur son bouton (le choix du mode
        // se referme après un clic).
        const legRow = el?.closest?.('[data-leg-key]');
        if (legRow) return { leg: legRow.dataset.legKey };
        const row = el?.closest?.('[data-stop-key], [data-edit-key]');
        if (!row) return null;
        const key = row.dataset.stopKey || row.dataset.editKey;
        const cls = FOCUSABLE_CLASSES.find((c) => el.classList.contains(c));
        return cls ? { key, cls } : null;
    }

    // Recherche dans la liste : sous-chaîne sur le nom, le code GC, la clé
    // ou l'adventure d'une Lab, casse et accents ignorés (« belvedere »
    // trouve « Belvédère »).
    function normalized(text) {
        return (text || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    }

    function stopMatches(stop, needle) {
        return [stop.name, stop.code, stop.key, stop.adventure].some(
            (field) => normalized(field).includes(needle));
    }

    // « À vérifier » : heure purement déduite de la géographie — prédicat
    // du filtre du même nom et du compteur porté par son bouton.
    const isReviewStop = (stop) => stop.confidence === CONFIDENCE_GEO;

    // Compteur du bouton « à vérifier » : les étapes que le filtre
    // montrerait (hors recherche texte et hors exclues), affiché même
    // quand le filtre est inactif ; masqué à zéro.
    function updateReviewCount() {
        const count = el('parcoursStopsReview')?.querySelector('.parcours-review-count');
        if (!count) return;
        const days = s().ordered?.days || [];
        const n = days.reduce((total, day) => total + day.stops.filter(isReviewStop).length, 0);
        count.textContent = n > 0 ? String(n) : '';
        count.hidden = n === 0;
    }

    // Champ lié une fois : la frappe est débouncée, reconstruire toute la
    // liste à chaque touche serait lourd sur un long séjour. Le bouton « à
    // vérifier » vit dans le même input-group et n'est lié qu'ici aussi.
    function bindSearch() {
        if (searchBound) return;
        const input = el('parcoursStopsSearch');
        if (!input) return;
        searchBound = true;
        input.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => {
                filterText = input.value.trim();
                render();
            }, 150);
        });
        // « Étapes à vérifier » : ne garde que celles dont l'heure est
        // purement déduite de la géographie (CONFIDENCE_GEO). Se combine
        // avec la recherche.
        const review = el('parcoursStopsReview');
        review?.addEventListener('click', () => {
            filterReview = !filterReview;
            review.setAttribute('aria-pressed', String(filterReview));
            review.classList.toggle('active', filterReview);
            render();
        });
        // Mode des trajets courts du parcours : à pied ou à vélo (`soft_mode`,
        // enregistré dans le parcours puis reconstruit par parcours_data.js).
        for (const button of document.querySelectorAll('#parcoursSoftMode [data-soft-mode]')) {
            button.addEventListener('click', () => deps.saveSoftMode?.(button.dataset.softMode));
        }
        // « Masquer les trajets courts » (menu « ⋯ ») : bascule persistée en
        // localStorage, puis reconstruction de la liste — les lignes
        // concernées gardent leur place dans le DOM, simplement masquées.
        el('btnParcoursHideShortLegs')?.addEventListener('click', () => {
            setHideShortLegs(!hideShortLegsEnabled());
            render();
        });
    }

    // Boutons « À pied » / « À vélo » : reflètent le mode doux du parcours
    // ouvert (celui de la reconstruction).
    function syncSoftMode() {
        const mode = s().ordered?.softMode || s().inputs?.parcours?.soft_mode || 'walk';
        for (const button of document.querySelectorAll('#parcoursSoftMode [data-soft-mode]')) {
            const active = button.dataset.softMode === mode;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        }
    }

    function closeOpenLoopMenu() {
        openLoopMenu?.close();
    }

    // Position de lecture de la liste à travers une reconstruction. La liste
    // est rebâtie entière à chaque modification : les journées neuves hors
    // écran repartent à leur taille provisoire (`contain-intrinsic-size` de
    // `.parcours-day`, la taille mémorisée meurt avec l'ancien nœud) et le
    // `scrollTop` ne désigne plus le même contenu — après une exclusion, la
    // liste sautait vers le haut. On note donc, avant, une ligne de repère
    // et sa position à l'écran, puis on la remet au même endroit après :
    // d'abord la ligne qui avait le focus si son contrôle existe encore
    // (« Monter » : la vue suit l'étape déplacée), sinon les lignes visibles
    // de haut en bas, hors celle qu'on vient de modifier (exclue, elle part
    // en fin de journée : on reste sur ses voisines pour enchaîner), sinon
    // leur journée (ligne supprimée).
    function scrollerOf(node) {
        for (; node && node !== document.body; node = node.parentElement) {
            if (node.scrollHeight > node.clientHeight
                && /(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
        }
        return document.scrollingElement;
    }

    function rowSelector(node) {
        if (node.dataset.legKey) return `.parcours-leg[data-leg-key="${CSS.escape(node.dataset.legKey)}"]`;
        if (node.dataset.editKey) return `.parcours-stop[data-stop-key="${CSS.escape(node.dataset.editKey)}"]`;
        return `.parcours-stop[data-stop-key="${CSS.escape(node.dataset.stopKey)}"]`;
    }

    function captureScrollAnchor(box) {
        if (!box.firstElementChild || box.getClientRects().length === 0) return null;
        const scroller = scrollerOf(box);
        const view = scroller === document.scrollingElement
            ? { top: 0, bottom: window.innerHeight }
            : scroller.getBoundingClientRect();
        const top = Math.max(view.top, box.getBoundingClientRect().top);
        const inView = (rect) => rect.height > 0 && rect.bottom > top && rect.top < view.bottom;
        const anchors = [];
        const add = (selector, node, focus = false) => {
            const rect = node?.getBoundingClientRect();
            if (rect && inView(rect)) anchors.push({ selector, top: rect.top, focus });
        };
        const focused = box.contains(document.activeElement)
            ? document.activeElement.closest('[data-stop-key], [data-edit-key], [data-leg-key]')
            : null;
        const focusSelector = focused ? rowSelector(focused) : null;
        // Focus dans le panneau d'ajustement : le repère est la ligne de
        // l'étape, juste au-dessus.
        if (focused) add(focusSelector, box.querySelector(focusSelector), true);
        // Journées d'abord : mesurer les lignes d'une journée hors écran
        // forcerait la mise en page de son contenu, sauté par le navigateur.
        const days = [...box.querySelectorAll(':scope > .parcours-day')]
            .filter((day) => inView(day.getBoundingClientRect()));
        for (const day of days) {
            for (const row of day.querySelectorAll('.parcours-stop[data-stop-key], .parcours-leg[data-leg-key]')) {
                add(rowSelector(row), row);
            }
        }
        for (const day of days) add(`.parcours-day[data-date="${CSS.escape(day.dataset.date)}"]`, day);
        return anchors.length ? { scroller, anchors, focusSelector } : null;
    }

    // Hauteur de chaque journée avant reconstruction. Sans elle, les
    // journées neuves hors écran prennent la taille provisoire de 480 px,
    // puis celles proches de l'écran retrouvent leur vraie hauteur une image
    // plus tard : tout ce qui suit glissait d'autant, après l'ancrage. Lire
    // la hauteur d'une journée sautée ne force pas la mise en page de son
    // contenu (elle vaut sa taille mémorisée).
    function dayHeights(box) {
        const heights = new Map();
        if (box.getClientRects().length === 0) return heights;
        for (const day of box.querySelectorAll(':scope > .parcours-day')) {
            const height = Math.round(day.getBoundingClientRect().height);
            if (height > 0) heights.set(day.dataset.date, height);
        }
        return heights;
    }

    function restoreScrollAnchor(box, anchor, followFocus) {
        if (!anchor) return;
        for (const { selector, top, focus } of anchor.anchors) {
            if (!followFocus && (focus || selector === anchor.focusSelector)) continue;
            const node = box.querySelector(selector);
            if (!node) continue;
            const rect = node.getBoundingClientRect();
            if (rect.height === 0) continue;  // repliée ou masquée : repère suivant
            const delta = rect.top - top;
            if (Math.abs(delta) >= 1) anchor.scroller.scrollTop += delta;
            return;
        }
    }

    function render(errorMessage = '') {
        const { status, ordered, counts, logsAvailable } = s();
        const box = el('parcoursStops');
        closeOpenLoopMenu();
        const summary = el('parcoursSummary');
        const tools = el('parcoursStopsTools');
        if (!box) return;
        bindDrag(box);
        bindTouchSelection(box);
        bindSearch();
        bindSelectionKeys(box);
        bindStickyOffsets();
        updateReviewCount();
        syncSoftMode();
        syncHideShortLegsItem();
        if (tools) tools.hidden = !ordered;
        pruneSelection();
        // Trajet ouvert : mis en évidence sur le plan (parcours_plan.mjs).
        deps.setPickedLeg?.(ordered ? editLegKey : null);
        if (status === 'loading') {
            if (summary) summary.textContent = t('Chargement…');
            box.replaceChildren();
            renderBulk();
            return;
        }
        if (!ordered) {
            if (summary) {
                summary.textContent = status === 'error'
                    ? (errorMessage || t('Impossible de charger les étapes'))
                    : t('Ouvrez ou créez un parcours pour voir ses étapes.');
            }
            box.replaceChildren();
            renderBulk();
            return;
        }
        const needle = normalized(filterText);
        // Vue filtrée : recherche texte ET/OU « à vérifier » (heure déduite
        // de la géographie seule). Le prédicat combiné sert au comptage
        // comme au filtrage des journées.
        const filtered = !!needle || filterReview;
        const predicate = filtered
            ? (stop) => (!filterReview || isReviewStop(stop))
                && (!needle || stopMatches(stop, needle))
            : null;
        currentPredicate = predicate;
        if (summary) {
            if (filtered) {
                const matched = ordered.days.reduce(
                    (n, day) => n + day.stops.filter(predicate).length, 0);
                summary.textContent = matched === 1
                    ? t('1 étape sur ${n}', { n: ordered.stopCount })
                    : t('${k} étapes sur ${n}', { k: matched, n: ordered.stopCount });
            } else {
                const dayCount = ordered.days.length;
                const parts = [stopsCountText(ordered.stopCount),
                    dayCount === 1 ? t('Une journée') : t('${n} jours', { n: dayCount })];
                if (counts?.missing_position) parts.push(t('${n} sans position', { n: counts.missing_position }));
                // État d'enrichissement du parcours ouvert, suffixé au
                // résumé : photos et traces posées, itinéraires calculés,
                // caches jamais relues (collecte geocaching.com).
                const inputs = s().inputs || {};
                const photos = inputs.photos?.length || 0;
                const tracks = inputs.tracks?.length || 0;
                if (photos > 0) parts.push(photos === 1 ? t('1 photo') : t('${n} photos', { n: photos }));
                if (tracks > 0) parts.push(tracks === 1 ? t('1 trace') : t('${n} traces', { n: tracks }));
                const routes = s().routes;
                if (routes && routes.total > 0) {
                    parts.push(t('itinéraires ${done}/${total}', { done: routes.done, total: routes.total }));
                    // L'échec doit se voir sans ouvrir la carte « Itinéraires ».
                    if (routes.error) parts.push(t('échec des itinéraires'));
                }
                if (s().collectUnread > 0) parts.push(t('${n} jamais relues', { n: s().collectUnread }));
                summary.textContent = parts.join(' · ');
            }
        }
        // Le bouton vit dans le menu « ⋯ » : c'est son <li> qu'on masque.
        const resetItem = el('parcoursResetAdjustmentsItem');
        if (resetItem) resetItem.hidden = !hasAdjustments();
        // La note d'ordre ne prend plus de ligne dans le panneau : elle est
        // portée par l'icône d'information du résumé, avec l'astuce de
        // sélection multiple en seconde ligne (les sauts de ligne d'un title
        // sont rendus par les navigateurs).
        const orderInfo = el('parcoursOrderInfo');
        if (orderInfo) {
            const orderText = logsAvailable
                ? t('Ordre et heures reconstruits d’après l’ordre de saisie de vos logs, l’heure de vos Labs et la géographie. « ≈ » : heure estimée.')
                : t('Sans identifiants de logs, l’ordre vient de vos Labs et de la géographie : réimportez votre fichier My Finds pour en profiter. « ≈ » : heure estimée.');
            // t() hors du template literal : sinon pybabel ne l'extrait pas.
            const selectionHint = t('Ctrl+clic, Maj+clic ou appui long : sélectionner plusieurs étapes.');
            const text = `${orderText}\n${selectionHint}`;
            orderInfo.title = text;
            orderInfo.setAttribute('aria-label', text);
        }
        // La sélection peut-elle encore monter / descendre (flèches groupées) ?
        canShift = selectedKeys.size > 1 && !filtered
            ? { up: selectionShift(-1).length > 0, down: selectionShift(1).length > 0 }
            : { up: false, down: false };
        const focus = box.contains(document.activeElement) ? focusMarkerOf(document.activeElement) : null;
        const scrollAnchor = captureScrollAnchor(box);
        const heights = dayHeights(box);
        box.replaceChildren(...ordered.days.map((day) => renderDay(day, predicate, heights)).filter(Boolean));
        if (filtered && box.children.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'small text-muted';
            empty.textContent = (filterReview && !needle)
                ? t('Aucune étape à vérifier.')
                : t('Aucune étape ne correspond à « ${q} ».', { q: filterText });
            box.append(empty);
        }
        deps.pruneHoverRows();
        applyPicked();
        // Le focus revient sans faire défiler : c'est l'ancrage ci-dessous
        // qui tient la position (un focus() simple faisait aussi défiler le
        // panneau qui contient la liste).
        let followFocus = false;
        if (focus?.leg) {
            const node = box.querySelector(`[data-leg-key="${CSS.escape(focus.leg)}"] .parcours-leg-toggle`);
            node?.focus({ preventScroll: true });
            followFocus = !!node;
        } else if (focus) {
            const same = box.querySelector(
                `[data-stop-key="${focus.key}"] .${focus.cls}, [data-edit-key="${focus.key}"] .${focus.cls}`);
            const node = same || box.querySelector(`[data-stop-key="${focus.key}"] .parcours-stop-text`);
            node?.focus({ preventScroll: true });
            followFocus = !!same;
        }
        updateCollapseAll();
        renderBulk();
        restoreScrollAnchor(box, scrollAnchor, followFocus);
        deps.updateUndoButtons();
    }

    // --- Sélection multiple et actions groupées ---------------------------

    // Étapes sélectionnables, dans l'ordre du parcours : celles qui ont une
    // ligne propre dans la liste (les étapes dérivées n'en ont pas de
    // réglable, les exclues sont rangées à part).
    function selectableEntries() {
        return (s().ordered?.days || []).flatMap((day) => day.stops
            .filter((stop) => !isDerivedStop(stop))
            .map((stop) => ({ stop, day })));
    }

    function selectedEntries() {
        if (!selectedKeys.size) return [];
        return selectableEntries().filter(({ stop }) => selectedKeys.has(stop.key));
    }

    // Une étape exclue, supprimée ou devenue dérivée quitte la sélection ;
    // la carte suit (halo des étapes sélectionnées).
    function pruneSelection() {
        if (selectedKeys.size) {
            const valid = new Set(selectableEntries().map(({ stop }) => stop.key));
            for (const key of selectedKeys) if (!valid.has(key)) selectedKeys.delete(key);
        }
        if (!s().ordered) selectedKeys.clear();
        if (!selectedKeys.size) touchSelectMode = false;
        publishSelection();
    }

    function publishSelection() {
        const signature = [...selectedKeys].sort().join('\n');
        if (signature === publishedSelection) return;
        publishedSelection = signature;
        deps.setSelectedStops?.(new Set(selectedKeys));
    }

    // Lignes sélectionnables visibles, dans l'ordre affiché : la plage d'un
    // Maj + clic ne prend pas les étapes d'une journée repliée.
    function visibleSelectableKeys() {
        const box = el('parcoursStops');
        if (!box) return [];
        return [...box.querySelectorAll('.parcours-stop[data-selectable]')]
            .filter((row) => !row.closest('[hidden]'))
            .map((row) => row.dataset.stopKey);
    }

    // Étapes que « Tout sélectionner » prendrait : celles de la vue (filtre
    // compris), journées repliées incluses.
    function selectAllKeys() {
        const predicate = currentPredicate;
        return selectableEntries()
            .filter(({ stop }) => !predicate || predicate(stop))
            .map(({ stop }) => stop.key);
    }

    function stopEntryOf(key) {
        for (const day of s().ordered?.days || []) {
            const stop = day.stops.find((item) => item.key === key);
            if (stop) return { stop, day };
        }
        return null;
    }

    function rowOfStop(key) {
        return el('parcoursStops')?.querySelector(
            `.parcours-stop[data-stop-key="${CSS.escape(key)}"]`) || null;
    }

    // Marque accessible d'une ligne sélectionnée. L'espace initial vit dans
    // le libellé masqué : poser ou retirer la marque en place reproduit alors
    // exactement le rendu complet, sans laisser de nœud texte orphelin.
    function selectedMark() {
        const mark = document.createElement('span');
        mark.className = 'visually-hidden parcours-stop-selected-mark';
        mark.textContent = ' ' + t('(sélectionnée)');
        return mark;
    }

    // Répercute une sélection qui ne change que quelques lignes : classes et
    // marques accessibles, puis barre groupée et halo de la carte. Les
    // transitions qui changent le sens des flèches d'une sélection multiple
    // restent au rendu complet (voir clickStop).
    function syncSelectionRowsInPlace(before) {
        const box = el('parcoursStops');
        for (const key of new Set([...before, ...selectedKeys])) {
            const row = box?.querySelector(`.parcours-stop[data-stop-key="${CSS.escape(key)}"]`);
            if (!row) continue;
            const selected = selectedKeys.has(key);
            row.classList.toggle('is-selected', selected);
            const name = row.querySelector('.parcours-stop-text .text-truncate');
            name?.querySelector('.parcours-stop-selected-mark')?.remove();
            if (selected) name?.append(selectedMark());
        }
        publishSelection();
        renderBulk();
    }

    // Ferme le panneau d'ajustement en ne touchant que sa ligne et lui :
    // même structure que le rendu complet, sans ancrage de défilement ni
    // reconstruction — le focus ne quitte pas la ligne cliquée.
    function closeEditPanelInPlace() {
        if (!editKey) return;
        const key = editKey;
        editKey = null;
        const box = el('parcoursStops');
        box?.querySelector(`.parcours-stop-edit[data-edit-key="${CSS.escape(key)}"]`)?.remove();
        const row = box?.querySelector(`.parcours-stop[data-stop-key="${CSS.escape(key)}"]`);
        row?.classList.remove('is-editing');
        row?.querySelector('.parcours-stop-text')?.setAttribute('aria-expanded', 'false');
    }

    // Ouvre le panneau construit par la même fonction qu'au rendu complet,
    // comme sibling direct de sa ligne (la structure produite par
    // renderStopRow). Retourne false si la ligne n'est plus là : le chemin
    // appelant retombe alors sur le rendu complet.
    function openEditPanelInPlace(stop, day) {
        const row = rowOfStop(stop.key);
        if (!row) return false;
        const panel = renderEditPanel(stop, day);
        closeEditPanelInPlace();
        editKey = stop.key;
        row.classList.add('is-editing');
        row.querySelector('.parcours-stop-text')?.setAttribute('aria-expanded', 'true');
        // Membre d'une boucle repliée : son panneau suit la ligne masquée.
        panel.hidden = row.hidden;
        row.after(panel);
        return true;
    }

    // Synchronisations de fin communes aux bascules en place : un menu de
    // boucle ouvert se referme comme au rendu complet, et la mise en avant
    // d'une étape cliquée sur la carte est recalculée si sa ligne vient
    // d'être masquée ou révélée.
    function finishLocalListToggle() {
        closeOpenLoopMenu();
        deps.pruneHoverRows();
        applyPicked();
    }

    function clickStop(key, event) {
        // Base ou retour au parking : pas sélectionnables, le clic ouvre
        // leur panneau quelle que soit la touche.
        const selectable = selectableEntries().some(({ stop }) => stop.key === key);
        if (consumeSuppressedTouchClick(key, event)) return;
        // Mode sélection tactile : un tap simple sur une ligne sélectionnable
        // y ajoute ou y retire l'étape au lieu d'ouvrir son panneau. Le tap
        // est reconnu par le Pointer Event touch qui l'a précédé (ou, quand
        // le navigateur type le click, par son pointerType) : à la souris,
        // le clic simple garde son comportement même si le mode est actif.
        const touchTap = isTouchTap(key, event);
        if (touchSelectMode && selectable && touchTap) {
            event.preventDefault();
            event.stopPropagation();
            if (selectedKeys.has(key)) selectedKeys.delete(key);
            else selectedKeys.add(key);
            selectAnchor = key;
            editKey = null;
            if (!selectedKeys.size) touchSelectMode = false;
            render();
            return;
        }
        const modifier = (event.ctrlKey || event.metaKey || event.shiftKey) && selectable;
        const range = modifier && event.shiftKey && selectAnchor !== null ? visibleSelectableKeys() : null;
        if (range && range.includes(selectAnchor) && range.includes(key)) {
            const a = range.indexOf(selectAnchor);
            const b = range.indexOf(key);
            for (const k of range.slice(Math.min(a, b), Math.max(a, b) + 1)) selectedKeys.add(k);
            editKey = null;
        } else if (modifier) {
            const beforeSelection = new Set(selectedKeys);
            // L'étape dont le panneau était ouvert entre dans la sélection.
            if (!selectedKeys.size && editKey && editKey !== key
                && selectableEntries().some(({ stop }) => stop.key === editKey)) {
                selectedKeys.add(editKey);
            }
            if (selectedKeys.has(key)) selectedKeys.delete(key);
            else selectedKeys.add(key);
            selectAnchor = key;
            // Bascule simple (Ctrl/Cmd+clic) sans sélection multiple : seules
            // quelques lignes changent de classe. Dès qu'une sélection multiple
            // entre ou sort du compte, les flèches des lignes changent de sens
            // (étape seule ↔ groupe) : ce chemin garde le rendu complet, comme
            // tout Maj+clic — même un Maj+clic qui ne forme pas une plage.
            if (!event.shiftKey && beforeSelection.size <= 1 && selectedKeys.size <= 1) {
                closeEditPanelInPlace();
                syncSelectionRowsInPlace(beforeSelection);
                if (!selectedKeys.size) touchSelectMode = false;
                finishLocalListToggle();
                return;
            }
            editKey = null;
        } else {
            const beforeSelection = new Set(selectedKeys);
            const opening = editKey !== key;
            selectedKeys.clear();
            selectAnchor = key;
            if (!selectedKeys.size) touchSelectMode = false;
            const entry = opening ? stopEntryOf(key) : null;
            // Clic simple sans sélection multiple à défaire : le panneau
            // bascule en place. Au-delà d'une étape sélectionnée, les flèches
            // des lignes dépendent du groupe et le rendu complet reste requis.
            if (beforeSelection.size <= 1 && (!opening || entry)) {
                syncSelectionRowsInPlace(beforeSelection);
                if (!opening) {
                    closeEditPanelInPlace();
                    finishLocalListToggle();
                    return;
                }
                if (openEditPanelInPlace(entry.stop, entry.day)) {
                    finishLocalListToggle();
                    return;
                }
            }
            editKey = opening ? key : null;
        }
        if (!selectedKeys.size) touchSelectMode = false;
        render();
    }

    function clearSelection() {
        if (!selectedKeys.size) return;
        selectedKeys.clear();
        touchSelectMode = false;
        render();
    }

    function selectAll() {
        for (const key of selectAllKeys()) selectedKeys.add(key);
        editKey = null;
        render();
    }

    // --- Appui long tactile -------------------------------------------------

    function stampIsFresh(stamp, key) {
        if (!stamp) return false;
        if (performance.now() > stamp.until) return false;
        return stamp.key === key;
    }

    // Click fantôme du relâcher qui suit un appui long : consommé une fois,
    // sans ouvrir le panneau ni vider la sélection naissante.
    function consumeSuppressedTouchClick(key, event) {
        if (!stampIsFresh(suppressTouchClick, key)) return false;
        suppressTouchClick = null;
        event.preventDefault();
        event.stopPropagation();
        return true;
    }

    // Le click ne porte pas toujours pointerType (surtout synthétisé) : le
    // pointerup tactile l'a donc marqué pour quelques centaines de ms.
    function isTouchTap(key, event) {
        const stamped = stampIsFresh(touchClick, key);
        if (stamped) touchClick = null;
        return event.pointerType === 'touch' || stamped;
    }

    // La zone utile est la ligne, pas ses commandes : la poignée appartient
    // au glisser-déposer, les photos et actions gardent leur clic propre.
    // Le texte est bien un <button>, mais c'est lui qui porte le clic de la
    // ligne : il est la seule commande admise.
    function touchSelectionRowOf(event) {
        const target = event.target;
        const row = target?.closest?.('.parcours-stop[data-selectable]');
        if (!row) return null;
        if (target.closest('.parcours-stop-grip')) return null;
        if (target.closest('input, select, textarea, a')) return null;
        const control = target.closest('button');
        if (control && !control.classList.contains('parcours-stop-text')) return null;
        return row;
    }

    // Le suivi du doigt est posé sur le document le temps de l'appui :
    // sans capture du pointeur (qui rabattrait aussi le click final sur la ligne), un
    // mouvement qui sort de la liste doit quand même invalider le geste.
    function trackTouchPress() {
        document.addEventListener('pointermove', onTouchPressMove, true);
        document.addEventListener('pointerup', onTouchPressEnd, true);
        document.addEventListener('pointercancel', onTouchPressCancel, true);
    }

    function untrackTouchPress() {
        document.removeEventListener('pointermove', onTouchPressMove, true);
        document.removeEventListener('pointerup', onTouchPressEnd, true);
        document.removeEventListener('pointercancel', onTouchPressCancel, true);
    }

    function cancelTouchPress() {
        untrackTouchPress();
        if (!touchPress) return;
        clearTimeout(touchPress.timer);
        touchPress = null;
    }

    function onTouchPressCancel(event) {
        if (!touchPress || event.pointerId !== touchPress.pointerId) return;
        // Android peut annuler le pointeur juste après le contextmenu natif :
        // le relâcher ne sera alors pas vu, alors que le click de compatibilité
        // doit rester étouffé si le navigateur en émet un malgré tout.
        if (touchPress.fired) {
            suppressTouchClick = { key: touchPress.key, until: performance.now() + TOUCH_CLICK_STAMP_MS };
        }
        cancelTouchPress();
    }

    // Bascule de sélection commune à l'appui long et au tap en mode
    // sélection : la sélection vide fait sortir du mode — il n'est jamais
    // collant sans étape sélectionnée.
    function toggleTouchSelection(key) {
        if (!selectableEntries().some(({ stop }) => stop.key === key)) return;
        touchSelectMode = true;
        if (selectedKeys.has(key)) selectedKeys.delete(key);
        else selectedKeys.add(key);
        selectAnchor = key;
        editKey = null;
        if (!selectedKeys.size) touchSelectMode = false;
        render();
    }

    function fireTouchLongPress(press) {
        if (touchPress !== press || press.fired) return;
        // Reconnu aussi depuis le contextmenu natif (ci-dessous) : le minuteur
        // ne doit alors pas basculer une seconde fois à son échéance.
        clearTimeout(press.timer);
        if (!selectableEntries().some(({ stop }) => stop.key === press.key)) {
            cancelTouchPress();
            return;
        }
        press.fired = true;
        // Marqué tout de suite : la reconstruction peut remplacer la ligne
        // avant le relâcher, et le click fantôme reste à étouffer.
        suppressTouchClick = { key: press.key, until: performance.now() + TOUCH_CLICK_STAMP_MS };
        touchClick = null;
        toggleTouchSelection(press.key);
    }

    function onTouchPressStart(event) {
        if (event.pointerType !== 'touch') return;
        // Un second doigt transforme le geste (défilement, pincement) : il
        // ne doit pas sélectionner à la place du premier.
        if (!event.isPrimary) {
            cancelTouchPress();
            return;
        }
        const row = touchSelectionRowOf(event);
        if (!row) return;
        cancelTouchPress();
        const press = {
            key: row.dataset.stopKey,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            fired: false,
            timer: null,
        };
        press.timer = setTimeout(() => fireTouchLongPress(press), TOUCH_LONG_PRESS_MS);
        touchPress = press;
        trackTouchPress();
    }

    function onTouchPressMove(event) {
        if (!touchPress || event.pointerId !== touchPress.pointerId || touchPress.fired) return;
        if (Math.hypot(event.clientX - touchPress.startX, event.clientY - touchPress.startY)
                > TOUCH_LONG_PRESS_TOLERANCE) {
            // Défilement ou début de glissé : l'appui long est perdu, même si
            // le doigt revient ensuite à son point de départ.
            cancelTouchPress();
        }
    }

    function onTouchPressEnd(event) {
        if (!touchPress || event.pointerId !== touchPress.pointerId) return;
        const press = touchPress;
        untrackTouchPress();
        clearTimeout(press.timer);
        touchPress = null;
        // Relais vers clickStop : les Pointer Events synthétiques comme les
        // vrais taps sont suivis d'un click qui ne dit pas toujours son
        // pointerType. Un appui ayant dépassé la tolérance a déjà annulé
        // touchPress : il ne devient jamais un tap de sélection. Le repère
        // du click fantôme est réarmé au relâcher : un appui long peut durer
        // bien plus que le seuil qui l'a reconnu.
        if (press.fired) suppressTouchClick = { key: press.key, until: performance.now() + TOUCH_CLICK_STAMP_MS };
        else touchClick = { key: press.key, until: performance.now() + TOUCH_CLICK_STAMP_MS };
    }

    // Le menu contextuel natif du tactile n'a aucun sens sur une ligne dont
    // l'appui long sélectionne ; la souris garde le sien. Sur Android, cet
    // événement arrive vers le même seuil que le minuteur et est suivi d'un
    // pointercancel : s'il devance le minuteur, il EST la reconnaissance de
    // l'appui long — sinon le geste serait perdu avec le pointercancel.
    function onTouchContextMenu(event) {
        const row = event.target?.closest?.('.parcours-stop[data-selectable]');
        if (!row) return;
        const key = row.dataset.stopKey;
        const touchMenu = event.pointerType === 'touch'
            || touchPress?.key === key
            || stampIsFresh(suppressTouchClick, key);
        if (!touchMenu) return;
        if (touchPress?.key === key && !touchPress.fired) fireTouchLongPress(touchPress);
        event.preventDefault();
    }

    function bindTouchSelection(box) {
        if (touchSelectionBound) return;
        touchSelectionBound = true;
        box.addEventListener('pointerdown', onTouchPressStart);
        box.addEventListener('contextmenu', onTouchContextMenu);
    }

    // --- Raccourcis clavier de la liste --------------------------------------

    function targetIsEditable(target) {
        if (target?.closest?.('input, select, textarea')) return true;
        for (let node = target; node instanceof Element; node = node.parentElement) {
            if (node.isContentEditable) return true;
        }
        return false;
    }

    // Ctrl/Cmd+flèche : exactement le geste des boutons — `arrowMove` pour
    // une étape seule, `selectionShift` quand la ligne focus appartient à
    // une sélection multiple. Vue filtrée : comme les boutons, absents.
    function moveStopByKeyboard(key, delta) {
        if (currentPredicate || deps.adjustmentsLocked()) return false;
        const entry = selectableEntries().find(({ stop }) => stop.key === key);
        if (!entry) return false;
        if (selectedKeys.size > 1 && selectedKeys.has(key)) return moveSelection(delta);
        return applyArrowMove(entry.day, key, delta);
    }

    // Suppr/Retour arrière : exclusion annulable d'une cache — jamais la
    // suppression d'un lieu ou d'une base (ils ne sont pas excluables).
    function excludeStopByKeyboard(key) {
        const entry = selectableEntries().find(({ stop }) => stop.key === key);
        if (!entry || !isExcludable(entry.stop) || deps.adjustmentsLocked()) return false;
        deps.excludeStop(entry.stop);
        return true;
    }

    // Échap dans la liste ou la barre vide la sélection ; Ctrl/Cmd+flèches
    // déplacent la ligne focus, Suppr/Retour arrière l'excluent. Les champs
    // du panneau d'ajustement gardent leurs touches : aucun raccourci de
    // liste ne s'y applique.
    function bindSelectionKeys(box) {
        if (selectionKeysBound) return;
        selectionKeysBound = true;
        const onKey = (event) => {
            if (event.key === 'Escape') {
                if (!selectedKeys.size) return;
                if (event.target.closest?.('select')) return; // ferme d'abord la liste déroulante
                clearSelection();
                return;
            }
            if (targetIsEditable(event.target)) return;
            const row = event.target.closest?.('[data-stop-key]');
            if (!row || !box.contains(row)) return;
            const key = row.dataset.stopKey;
            const move = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
                ? { ArrowUp: -1, ArrowDown: 1 }[event.key]
                : null;
            if (move) {
                if (moveStopByKeyboard(key, move)) event.preventDefault();
                return;
            }
            if ((event.key === 'Delete' || event.key === 'Backspace')
                    && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
                if (excludeStopByKeyboard(key)) event.preventDefault();
            }
        };
        box.addEventListener('keydown', onKey);
        el('parcoursStopsBulk')?.addEventListener('keydown', onKey);
    }

    // Décalages des éléments sticky du flux de défilement, publiés en
    // variables CSS sur #parcoursAreaStops — l'ancêtre commun de la barre
    // d'actions groupées et de la liste, dont l'héritage les porte à tous
    // les consommateurs (les `top` sticky de la barre et des en-têtes de
    // journée, et le scroll-margin des lignes — ui_improvements.css) :
    // --parcours-toolbar-h : hauteur mesurée de #panelToolbar, la barre
    //   d'onglets sticky (z-index 1020) qui occupe le haut de #tabsPanel.
    //   Sa hauteur VARIE (flex-wrap : passage à deux lignes quand le
    //   panneau est étroit ou le viewport < 576 px) — elle se mesure, ne
    //   se devine pas. offsetHeight sans la marge : celle-ci est
    //   transparente (les lignes y passent déjà), coller au bord inférieur
    //   opaque est le rendu propre. Absente ou masquée → 0px.
    // --parcours-bulk-h : hauteur de la barre d'actions groupées, marge du
    //   bas comprise (elle fait partie de la zone recouverte) ; barre
    //   masquée (`hidden` : taille nulle) → 0px.
    // Lié une fois, comme bindSearch ; l'observateur notifie une première
    // fois à observe(), puis à chaque apparition / disparition / refonte
    // d'un des deux éléments.
    function bindStickyOffsets() {
        if (bulkStickyBound) return;
        const bar = el('parcoursStopsBulk');
        const area = el('parcoursAreaStops');
        if (!bar || !area) return;
        bulkStickyBound = true;
        const toolbar = el('panelToolbar');
        const write = () => {
            const height = bar.offsetHeight > 0
                ? bar.offsetHeight + (parseFloat(getComputedStyle(bar).marginBottom) || 0)
                : 0;
            area.style.setProperty('--parcours-bulk-h', `${height}px`);
            area.style.setProperty('--parcours-toolbar-h', `${toolbar ? toolbar.offsetHeight : 0}px`);
        };
        const observer = new ResizeObserver(write);
        observer.observe(bar);
        if (toolbar) observer.observe(toolbar);
    }

    // Trajet qui mène à l'étape : celui depuis l'étape précédente de sa
    // journée (base et retour au parking compris) ; aucun pour la première.
    function arrivalFrom({ stop, day }) {
        const at = day.stops.indexOf(stop);
        return at > 0 ? day.stops[at - 1] : null;
    }

    // Changer de journée : comme la liste « Journée » du panneau, le rang
    // tombe et la reconstruction place l'étape dans sa nouvelle journée ;
    // revenue à sa journée d'origine, l'ajustement disparaît. Un lieu ou une
    // géocache ajoutée à la main change de journée par son lieu — une
    // requête par lieu, dont la date d'avant entre dans l'entrée composite
    // du geste : rangs des caches et journées des lieux forment un seul
    // Annuler (même sans aucun rang à écrire — sélection de lieux seule).
    function moveSelectionToDay(date) {
        const patches = [];
        const places = [];
        for (const entry of selectedEntries()) {
            const { stop, day } = entry;
            if (day.date === date) continue;
            const place = deps.placeOf(stop);
            if (place) {
                places.push(place);
                if (deps.overrideOf(stop.key)?.rank != null) patches.push({ key: stop.key, rank: null });
                continue;
            }
            if (!isCountedStop(stop)) continue;
            const original = stop.movedFrom || day.date;
            patches.push({ key: stop.key, day: date === original ? null : date, rank: null });
        }
        // La journée d'arrivée se déplie pour montrer le résultat.
        collapsedDays.delete(date);
        // Dédoublonnés (une base de toutes les journées peut porter
        // plusieurs étapes sélectionnées) ; la capture précède toute écriture.
        const moved = [...new Map(places.map((place) => [place.id, place])).values()];
        const placeEdits = moved
            .filter((place) => (place.date ?? null) !== date)
            .map((place) => ({ id: place.id, fields: { date: place.date ?? null } }));
        if (patches.length || placeEdits.length) deps.saveOverrides(patches, { placeEdits });
        else render();
        if (moved.length) {
            (async () => {
                for (const place of moved) {
                    if (!(await deps.updatePlace(place.id, { date }, { record: false }))) break;
                }
            })();
        }
    }

    // Mode imposé (null : automatique) du trajet d'arrivée de chaque étape
    // sélectionnée : sélectionner une boucle et choisir « à pied » règle
    // toute la boucle, approche comprise. Un ancien ajustement posé sur
    // l'étape de départ est converti au passage (comme `saveLegMode`).
    function setSelectionLegMode(mode) {
        const overrides = overridesMap();
        const patches = [];
        for (const entry of selectedEntries()) {
            const from = arrivalFrom(entry);
            if (!from) continue;
            const legacy = overrides.get(from.key)?.legMode;
            if (forcedLegMode(overrides, from.key, entry.stop.key) === mode && !legacy) continue;
            patches.push({ key: legOverrideKey(from.key, entry.stop.key), legMode: mode });
            if (legacy) patches.push({ key: from.key, legMode: null });
        }
        if (patches.length) deps.saveOverrides(patches);
        else render();
    }

    const isExcludable = (stop) => isCountedStop(stop) && !deps.placeOf(stop);

    function excludeSelection() {
        const patches = selectedEntries()
            .filter(({ stop }) => isExcludable(stop))
            .map(({ stop }) => ({ key: stop.key, excluded: true, rank: null }));
        if (!patches.length) return;
        if (patches.some((patch) => patch.key === editKey)) editKey = null;
        deps.saveOverrides(patches);
    }

    // Barre des étapes sélectionnées. Reconstruite seulement quand ce
    // qu'elle montre change : un rendu de la liste (relevé périodique,
    // reconstruction) ne doit pas refermer une liste déroulante ouverte.
    function renderBulk() {
        const box = el('parcoursStopsBulk');
        const { ordered } = s();
        const chosen = ordered ? selectedEntries() : [];
        if (!box) return;
        if (!chosen.length) {
            box.hidden = true;
            box.replaceChildren();
            bulkSignature = '';
            return;
        }
        const locked = deps.adjustmentsLocked();
        const days = ordered.days;
        const dates = new Set(chosen.map(({ day }) => day.date));
        const withArrival = chosen.filter((entry) => arrivalFrom(entry)).length;
        const excludable = chosen.filter(({ stop }) => isExcludable(stop)).length;
        const reverseCounts = new Map();
        for (const { day } of chosen) reverseCounts.set(day.date, (reverseCounts.get(day.date) || 0) + 1);
        const reversible = [...reverseCounts.values()].some((count) => count >= 2);
        const allCount = selectAllKeys().length;
        const signature = JSON.stringify([chosen.map(({ stop }) => stop.key), [...dates],
            days.map((day) => day.date), withArrival, excludable, reversible, allCount, locked]);
        box.hidden = false;
        if (signature === bulkSignature) return;
        bulkSignature = signature;
        const focusClass = box.contains(document.activeElement)
            ? [...document.activeElement.classList].find((c) => c.startsWith('parcours-bulk-'))
            : null;

        const n = chosen.length;
        const count = document.createElement('span');
        count.className = 'small fw-medium parcours-bulk-count';
        count.textContent = n === 1 ? t('1 étape sélectionnée') : t('${n} étapes sélectionnées', { n });
        const controls = [count];

        if (days.length > 1) {
            const daySelect = document.createElement('select');
            daySelect.className = 'form-select form-select-sm w-auto parcours-bulk-day';
            daySelect.setAttribute('aria-label', t('Déplacer les étapes sélectionnées vers une journée'));
            const prompt = document.createElement('option');
            prompt.value = '__';
            prompt.textContent = t('Déplacer vers…');
            prompt.disabled = true;
            daySelect.append(prompt);
            for (const day of days) {
                const opt = document.createElement('option');
                opt.value = day.date;
                opt.textContent = formatDay(day.date, { weekday: 'short', day: 'numeric', month: 'short' });
                // Toutes déjà dans cette journée : rien à y déplacer.
                opt.disabled = dates.size === 1 && dates.has(day.date);
                daySelect.append(opt);
            }
            daySelect.value = '__';
            daySelect.disabled = locked;
            daySelect.addEventListener('change', () => {
                const date = daySelect.value;
                // Retour à l'invite : la barre n'est pas forcément refaite.
                daySelect.value = '__';
                if (date !== '__') moveSelectionToDay(date);
            });
            controls.push(daySelect);
        }

        const modeSelect = document.createElement('select');
        modeSelect.className = 'form-select form-select-sm w-auto parcours-bulk-mode';
        modeSelect.setAttribute('aria-label', t('Mode du trajet qui mène à chaque étape sélectionnée'));
        modeSelect.title = t('Mode du trajet qui mène à chaque étape sélectionnée');
        const modePrompt = document.createElement('option');
        modePrompt.value = '__';
        modePrompt.textContent = t('Trajet pour y aller…');
        modePrompt.disabled = true;
        modeSelect.append(modePrompt);
        for (const choice of LEG_CHOICES) {
            const opt = document.createElement('option');
            opt.value = choice || 'auto';
            opt.textContent = choice ? legModeLabel(choice) : t('Automatique');
            modeSelect.append(opt);
        }
        modeSelect.value = '__';
        modeSelect.disabled = locked || withArrival === 0;
        modeSelect.addEventListener('change', () => {
            const mode = modeSelect.value;
            modeSelect.value = '__';
            if (mode !== '__') setSelectionLegMode(mode === 'auto' ? null : mode);
        });
        controls.push(modeSelect);

        // Inversion fragment par fragment : au moins deux étapes choisies
        // dans une même journée. Une sélection étalée ne déplace jamais une
        // étape d'une journée à l'autre.
        const reverseTitle = reversible
            ? t('Inverser l’ordre des étapes sélectionnées dans chaque journée')
            : t('Inverser l’ordre : sélectionnez au moins deux étapes d’une même journée');
        const reverse = button('btn btn-sm btn-outline-primary parcours-bulk-reverse', 'ti-arrows-up-down',
            reverseTitle, { text: t('Inverser') });
        reverse.dataset.reverseReady = String(reversible);
        reverse.disabled = locked || !reversible;
        reverse.addEventListener('click', reverseSelection);
        controls.push(reverse);

        // Associer à un parking (boucle explicite) : il faut au moins une
        // étape comptée, et toutes les étapes comptées de la sélection dans
        // la même journée — la boucle est écrite sur un parking du jour.
        const countedChosen = chosen.filter(({ stop }) => isCountedStop(stop));
        const loopDays = new Set(countedChosen.map(({ day }) => day.date));
        const loopTitle = countedChosen.length === 0
            ? t('Associer à un parking : aucune étape du parcours dans la sélection')
            : loopDays.size > 1
                ? t('Associer à un parking : les étapes doivent être dans la même journée')
                : t('Associer les étapes sélectionnées à un parking');
        const loop = button('btn btn-sm btn-outline-primary parcours-bulk-loop', 'ti-parking', loopTitle,
            { text: t('Parking') });
        loop.disabled = locked || countedChosen.length === 0 || loopDays.size !== 1;
        loop.addEventListener('click', () => deps.openLoopPanel?.(chosen));
        controls.push(loop);

        const exclude = button('btn btn-sm btn-outline-danger parcours-bulk-exclude', 'ti-eye-off',
            t('Exclure du parcours les étapes sélectionnées'), { text: t('Exclure') });
        exclude.disabled = locked || excludable === 0;
        exclude.addEventListener('click', excludeSelection);
        controls.push(exclude);

        if (allCount > n) {
            const all = button('btn btn-sm btn-link parcours-bulk-all', 'ti-checks',
                t('Sélectionner toutes les étapes affichées'),
                { text: t('Tout sélectionner (${n})', { n: allCount }) });
            all.addEventListener('click', selectAll);
            controls.push(all);
        }
        const clear = button('btn btn-sm btn-link parcours-bulk-clear', 'ti-x', t('Désélectionner (Échap)'),
            { text: t('Désélectionner') });
        clear.addEventListener('click', clearSelection);
        controls.push(clear);
        box.replaceChildren(...controls);
        if (focusClass) box.querySelector(`.${focusClass}`)?.focus();
    }

    // « Tout plier / Tout déplier » : libellé et état selon les journées repliées.
    function updateCollapseAll() {
        const btn = el('btnParcoursCollapseDays');
        if (!btn) return;
        const days = s().ordered?.days || [];
        const allCollapsed = days.length > 0 && days.every((d) => collapsedDays.has(d.date));
        btn.querySelector('span').textContent = allCollapsed ? t('Tout déplier') : t('Tout plier');
    }

    // Déplie la journée qui contient l'étape — sinon son panneau d'ajustement
    // s'ouvrirait sur une ligne masquée.
    function expandDayOf(key) {
        const day = s().ordered?.days.find((d) => d.stops.some((stop) => stop.key === key));
        if (day) collapsedDays.delete(day.date);
    }

    // Index d'une journée, calculé une fois par rendu complet : les deux
    // grisages Monter/Descendre de chaque ligne réutilisent ces listes et ces
    // Maps au lieu de refaire leurs balayages et les groupes de boucles à
    // chaque ligne — un surcoût quadratique indépendant du calcul de
    // déplacement lui-même. Ce contexte ne sert qu'au rendu ; le geste réel
    // recalcule tout au moment du clic, car le repli des boucles peut changer
    // sans re-rendu.
    function buildDayRenderContext(day, movable, groups) {
        const movableKeys = movable.map((stop) => stop.key);
        const keysIndex = new Map(movableKeys.map((key, index) => [key, index]));
        const loopEntries = new Map();
        const arrowGroups = [];
        for (const group of groups) {
            const entry = loopEntryOf(day, group);
            if (!entry) continue;
            loopEntries.set(group, entry);
            arrowGroups.push(group);
        }
        const legsByKey = new Map();
        for (const leg of Array.isArray(day.legs) ? day.legs : []) {
            const key = `${leg.from}>${leg.to}`;
            // Même sémantique que le find() qu'elle remplace : la première
            // correspondance gagne si jamais la liste en doublait une.
            if (!legsByKey.has(key)) legsByKey.set(key, leg);
        }
        return {
            movableKeys,       // clés des étapes non dérivées, dans l'ordre
            movableStops: movable, // objets parallèles à movableKeys
            keysIndex,         // Map clé → rang dans movableKeys
            groups,            // groupes visuels de la journée (déjà calculés)
            arrowGroups,       // ceux qui portent une boucle utilisable par arrowMove
            loopEntries,       // Map groupe d'arrowGroups → { place, loop, auto }
            legsByKey,         // Map « from>to » → trajet
        };
    }

    function renderDay(day, predicate = null, heights = null) {
        const filtered = !!predicate;
        const stops = predicate ? day.stops.filter(predicate) : day.stops;
        const excluded = predicate ? day.excluded.filter(predicate) : day.excluded;
        // Vue filtrée : une journée sans résultat disparaît ; les autres sont
        // dépliées (le repli est un état de la lecture sans filtre) et le
        // réordonnancement est masqué — monter, descendre ou glisser une
        // étape n'aurait pas de sens dans une liste tronquée.
        if (filtered && stops.length === 0 && excluded.length === 0) return null;
        const section = document.createElement('section');
        const collapsed = collapsedDays.has(day.date) && !filtered;
        section.className = 'parcours-day mb-3';
        // Le comptage suit les lignes effectivement rendues (étapes exclues
        // comprises) : une recherche qui ne laisse que quelques résultats
        // n'active pas le mécanisme, et la classe est recalculée à chaque
        // reconstruction de la journée.
        if (stops.length + excluded.length >= LARGE_DAY_STOP_THRESHOLD) {
            section.classList.add('parcours-day--large');
        }
        if (collapsed) section.classList.add('is-collapsed');
        section.dataset.date = day.date;
        // Taille provisoire = celle de la journée qu'elle remplace (voir
        // dayHeights) : hors écran, elle garde sa place dans la liste.
        const height = heights?.get(day.date);
        if (height) section.style.containIntrinsicSize = `auto ${height}px`;
        const header = document.createElement('div');
        header.className = 'd-flex align-items-center gap-2 flex-wrap';
        const body = document.createElement('div');
        body.id = `parcoursDay-${day.date}`;
        body.className = 'parcours-day-body';
        body.hidden = collapsed;
        const toggle = button('btn btn-link btn-sm p-0 parcours-day-toggle', 'ti-chevron-down',
            collapsed ? t('Déplier la journée') : t('Replier la journée'));
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.setAttribute('aria-controls', body.id);
        toggle.hidden = filtered;
        toggle.addEventListener('click', () => {
            // Bascule en place, sans reconstruire la liste : le focus et les
            // poignées de glisser-déposer restent tels quels.
            const open = collapsedDays.delete(day.date);
            if (!open) collapsedDays.add(day.date);
            section.classList.toggle('is-collapsed', !open);
            body.hidden = !open;
            toggle.setAttribute('aria-expanded', String(open));
            toggle.setAttribute('aria-label', open ? t('Replier la journée') : t('Déplier la journée'));
            toggle.title = toggle.getAttribute('aria-label');
            updateCollapseAll();
        });
        const title = document.createElement('h6');
        title.className = 'parcours-day-title mb-0';
        // Majuscule au premier mot seulement (« Samedi 12 juillet 2025 ») :
        // `text-transform: capitalize` en mettait une au mois.
        const dayText = formatDay(day.date);
        title.textContent = dayText.charAt(0).toLocaleUpperCase() + dayText.slice(1);
        // Couleur de la journée, quand les étapes ou le trait la prennent.
        const { color_by: colorBy, trail_color_by: trailBy } = deps.stopStyle();
        if (colorBy === 'day' || trailBy === 'day') {
            const dot = document.createElement('span');
            dot.className = 'parcours-day-dot';
            dot.setAttribute('aria-hidden', 'true');
            dot.style.backgroundColor = dayColor(deps.dayIndexes().byDate.get(day.date) ?? 0, deps.stopStyle().day_palette);
            title.prepend(dot);
        }
        // Le nombre d'étapes reste lisible quand la journée est repliée.
        // Métrique en vue normale, celle du résumé du parcours : les
        // étapes comptées, celles qui portent un numéro (isCountedStop) —
        // ni lieux, ni bases, ni retours au parking ; les exclues vivent
        // hors de day.stops. En vue filtrée, le compteur suit la même
        // métrique que le résumé « k étapes sur n » : les lignes
        // affichées, lieux et bases compris — c'est un compte de
        // résultats de recherche, et la somme des compteurs de journée
        // égale le « k » du résumé.
        const count = document.createElement('span');
        count.className = 'small text-muted parcours-day-count';
        count.textContent = stopsCountText(filtered ? stops.length : stops.filter(isCountedStop).length);
        header.append(toggle, title, count);
        if (deps.playFromDay && day.stops.length > 0) {
            const play = button('btn btn-link btn-sm p-0 parcours-day-play', 'ti-player-play',
                t('Lire depuis cette journée'));
            play.addEventListener('click', () => deps.playFromDay(day));
            header.append(play);
        }
        // Réordonnancement masqué en vue filtrée, comme les flèches et les
        // poignées : l'inversion porte sur la journée complète, pas sur les
        // seules lignes trouvées.
        if (!filtered && movableKeysOf(day).length >= 2) {
            const reverse = button('btn btn-link btn-sm p-0 parcours-day-reverse', 'ti-arrows-up-down',
                t('Inverser l’ordre de la journée'));
            reverse.disabled = playbackLocked();
            reverse.addEventListener('click', () => {
                if (!deps.adjustmentsLocked()) reverseDay(day);
            });
            header.append(reverse);
        }
        if (day.manual) {
            const badge = document.createElement('span');
            badge.className = 'badge bg-azure-lt parcours-day-manual';
            badge.textContent = t('ordre manuel');
            const auto = button('btn btn-link btn-sm p-0 parcours-day-auto', 'ti-arrow-back-up',
                t('Revenir à l’ordre automatique'), { text: t('Ordre automatique') });
            auto.addEventListener('click', () => deps.resetDayOrder(day));
            header.append(badge, auto);
        }
        section.append(header, body);
        if (!filtered && day.stops.length > 0) {
            // Bilan de la journée (heures, distance, répartition par mode,
            // verdict) : hors du corps repliable — journée repliée, c'est la
            // seule information qui reste visible.
            const diagnostic = document.createElement('div');
            diagnostic.className = 'small text-muted mb-1 parcours-day-diagnostic';
            fillDayDiagnostic(diagnostic, day);
            const weather = document.createElement('div');
            weather.className = 'parcours-day-weather';
            fillDayWeather(weather, deps.weatherOfDay?.(day.date));
            diagnostic.append(weather);
            section.insertBefore(diagnostic, body);
            const parkings = dayParkings().get(day.date);
            if (parkings) body.append(renderDayParkings(day, parkings));
        } else if (!filtered) {
            const empty = document.createElement('div');
            empty.className = 'small text-muted';
            empty.textContent = t('Aucune étape ce jour-là');
            body.append(empty);
        }
        if (stops.length > 0 || excluded.length > 0) {
            const list = document.createElement('ol');
            list.className = 'list-unstyled mb-0 parcours-stop-list';
            const movable = filtered ? [] : day.stops.filter((stop) => !isDerivedStop(stop));
            // Vue complète seulement : une boucle se lit sur les étapes
            // consécutives ; filtrer la liste casserait le bloc sans rien
            // apporter.
            const groups = filtered ? [] : loopGroupsOfDay(day);
            const dayContext = filtered ? null : buildDayRenderContext(day, movable, groups);
            const loopByKey = new Map();
            for (const group of groups) {
                loopByKey.set(group.parkingKey, { group, role: 'head' });
                group.keys.forEach((key) => loopByKey.set(key, { group, role: 'member' }));
                if (group.returnKey) loopByKey.set(group.returnKey, { group, role: 'return' });
            }
            const night = filtered ? null : renderNightRow(day);
            if (night) list.append(night);
            stops.forEach((stop, i) => {
                list.append(...renderStopRow(stop, day, movable, loopByKey.get(stop.key) || null, dayContext));
                // Trajet vers l'étape suivante — seulement hors filtre, où
                // deux lignes voisines sont deux étapes consécutives. Un
                // trajet intérieur suit le retrait et le repli de sa boucle.
                if (!filtered && i + 1 < stops.length) {
                    const leg = renderLegRow(day, stop, stops[i + 1], dayContext);
                    const group = groups.find((item) => i >= item.startIndex && i < item.endIndex);
                    if (group) {
                        leg.classList.add('is-loop-leg');
                        leg.dataset.loopKey = group.parkingKey;
                        // Le repli de la boucle masque sans révéler : la
                        // ligne peut être déjà masquée par « Masquer les
                        // trajets courts » (renderLegRow).
                        leg.hidden = leg.hidden || collapsedLoops.has(group.parkingKey);
                    }
                    list.append(leg);
                }
            });
            for (const stop of excluded) list.append(...renderExcludedRow(stop));
            body.append(list);
        }
        return section;
    }

    // Écouteurs du glisser-déposer, délégués à la liste : elle est
    // reconstruite à chaque geste, mais l'élément conteneur survit.
    function bindDrag(box) {
        if (dndBound) return;
        dndBound = true;
        box.addEventListener('pointerdown', onDragStart);
        box.addEventListener('pointermove', onDragMove);
        box.addEventListener('pointerup', onDragEnd);
        box.addEventListener('pointercancel', cancelDrag);
    }

    function onDragStart(event) {
        const grip = event.target.closest?.('.parcours-stop-grip');
        const row = grip?.closest('.parcours-stop');
        const section = row?.closest('.parcours-day');
        if (!row || !section) return;
        event.preventDefault(); // souris : pas de sélection de texte
        const key = row.dataset.stopKey;
        drag = {
            key,
            date: section.dataset.date,
            // Ligne prise dans une sélection de plusieurs étapes : tout le
            // groupe suit, dans l'ordre du parcours.
            group: groupOf(key),
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            moved: false,
        };
        try {
            grip.setPointerCapture(event.pointerId);
        } catch { /* pointeur déjà inactif : le drag suit quand même */ }
        // Ancêtre défilant de la liste, pour l'auto-défilement en bordure.
        scrollParent = null;
        let node = el('parcoursStops')?.parentElement;
        while (node) {
            if (node.scrollHeight > node.clientHeight
                && /(auto|scroll)/.test(getComputedStyle(node).overflowY)) {
                scrollParent = node;
                break;
            }
            node = node.parentElement;
        }
    }

    function onDragMove(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        if (!drag.moved
            && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) {
            return;
        }
        if (!drag.moved) {
            drag.moved = true;
            const box = el('parcoursStops');
            for (const key of drag.group) {
                box?.querySelector(`.parcours-stop[data-stop-key="${CSS.escape(key)}"]`)
                    ?.classList.add('is-dragging');
            }
        }
        event.preventDefault();
        clearDropMark();
        const box = el('parcoursStops');
        const under = document.elementFromPoint(event.clientX, event.clientY);
        let row = under?.closest?.('.parcours-stop');
        let legAfter = null;
        // Ligne de trajet entre deux étapes : l'insertion se fait entre
        // elles — au-dessus de l'arrivée, ou sous le départ si l'arrivée ne
        // se déplace pas (base).
        const legRow = row ? null : under?.closest?.('.parcours-leg');
        if (legRow && box?.contains(legRow)) {
            const rowOf = (key) => box.querySelector(`.parcours-stop[data-stop-key="${CSS.escape(key)}"]`);
            const to = rowOf(legRow.dataset.toKey);
            const from = rowOf(legRow.dataset.fromKey);
            if (to?.querySelector('.parcours-stop-grip') && to.dataset.stopKey !== drag.key) {
                row = to;
                legAfter = false;
            } else if (from?.querySelector('.parcours-stop-grip')) {
                row = from;
                legAfter = true;
            }
        }
        // Une ligne déplaçable (poignée présente) reçoit l'insertion, comme
        // le retour au parking — sa moitié haute est encore dans la boucle,
        // sa moitié basse après elle ; sans lui, une cache lâchée sur le
        // retour partait en fin de journée. Lignes exclues/base et vide → la
        // journée entière (dépôt en fin).
        const droppable = row && (row.querySelector('.parcours-stop-grip') || row.dataset.loopRole === 'return');
        if (droppable && box?.contains(row) && row.dataset.stopKey !== drag.key) {
            const rect = row.getBoundingClientRect();
            const after = legAfter ?? event.clientY > rect.top + rect.height / 2;
            dropMark = { kind: 'row', row, after };
            row.classList.add(after ? 'is-drop-below' : 'is-drop-above');
            // Groupe : le repère d'insertion dit combien d'étapes arrivent.
            if (drag.group.length > 1) row.dataset.dropLabel = t('${n} étapes', { n: drag.group.length });
        } else {
            const section = under?.closest?.('.parcours-day');
            if (section && box?.contains(section)) {
                dropMark = { kind: 'day', section };
                section.classList.add('is-drop-target');
            }
        }
        // Auto-défilement en approchant les bords de la liste.
        if (scrollParent) {
            const rect = scrollParent.getBoundingClientRect();
            if (event.clientY < rect.top + 40) scrollParent.scrollTop -= 12;
            else if (event.clientY > rect.bottom - 40) scrollParent.scrollTop += 12;
        }
    }

    function onDragEnd(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const { key, date, moved, group } = drag;
        const mark = dropMark;
        cancelDrag();
        if (!moved || !mark) return;
        const days = s().ordered?.days || [];
        if (group.length > 1) {
            dropGroup(days, mark, group);
            return;
        }
        if (mark.kind === 'day') {
            // Déposé sur la journée (jour vide ou creux de la liste) : l'étape
            // la rejoint à la fin ; sur sa propre journée, elle finit en
            // dernier. La journée de dépôt se déplie pour montrer le résultat.
            const day = days.find((d) => d.date === mark.section.dataset.date);
            if (!day) return;
            collapsedDays.delete(day.date);
            const options = { loops: loopChangesForDrop(null, [key]) };
            if (day.date === date) {
                const keys = day.stops.filter((stop) => !isDerivedStop(stop)).map((stop) => stop.key);
                keys.push(...keys.splice(keys.indexOf(key), 1));
                deps.reorderDay(keys, options);
            } else {
                deps.moveStopToDay(day, key, Number.MAX_SAFE_INTEGER, options);
            }
            return;
        }
        const section = mark.row.closest('.parcours-day');
        const day = days.find((d) => d.date === section?.dataset.date);
        const target = mark.row.dataset.stopKey;
        if (!day || !target) return;
        // Rang de dépôt parmi les étapes classables : lâchée sur une étape
        // dérivée (passage de base, retour au parking), l'étape prend la
        // place de la première étape classable qui la suit.
        const at = day.stops.findIndex((stop) => stop.key === target);
        if (at < 0) return;
        const targetStop = day.stops[at];
        const before = (keys) => day.stops.slice(0, at).filter((stop) => !isDerivedStop(stop) && keys(stop)).length;
        const offset = isDerivedStop(targetStop) ? 0 : (mark.after ? 1 : 0);
        const options = { loops: loopChangesForDrop({ day, index: at, after: mark.after }, [key]) };
        if (day.date === date) {
            const keys = day.stops.filter((stop) => !isDerivedStop(stop)).map((stop) => stop.key)
                .filter((k) => k !== key);
            keys.splice(before((stop) => stop.key !== key) + offset, 0, key);
            deps.reorderDay(keys, options);
        } else {
            // Autre journée : insérée au rang où elle est lâchée.
            deps.moveStopToDay(day, key, before(() => true) + offset, options);
        }
    }

    // Dépôt d'un groupe : les étapes sélectionnées, dans l'ordre du
    // parcours, sont insérées d'un bloc au point de dépôt (en fin de
    // journée sur un creux de la liste). Lâché sur une étape du groupe, le
    // bloc se pose à sa place.
    function dropGroup(days, mark, group) {
        const inGroup = new Set(group);
        if (mark.kind === 'day') {
            const day = days.find((d) => d.date === mark.section.dataset.date);
            if (day) moveGroupTo(day, group, Number.MAX_SAFE_INTEGER, loopChangesForDrop(null, group));
            return;
        }
        const section = mark.row.closest('.parcours-day');
        const day = days.find((d) => d.date === section?.dataset.date);
        const target = mark.row.dataset.stopKey;
        const at = day ? day.stops.findIndex((stop) => stop.key === target) : -1;
        if (at < 0) return;
        const targetStop = day.stops[at];
        const before = day.stops.slice(0, at)
            .filter((stop) => !isDerivedStop(stop) && !inGroup.has(stop.key)).length;
        const offset = isDerivedStop(targetStop) || inGroup.has(target) ? 0 : (mark.after ? 1 : 0);
        // Lâché sur une étape du groupe : le bloc prend sa place, sa moitié
        // haute ou basse ne compte pas.
        const loops = loopChangesForDrop({ day, index: at, after: inGroup.has(target) ? false : mark.after }, group);
        moveGroupTo(day, group, before + offset, loops);
    }

    // Pose `group` (clés, ordre du parcours) au rang `index` de la journée,
    // parmi ses autres étapes classables : un rang pour chacune. Une étape
    // venue d'une autre journée y est rattachée comme par `moveStopToDay`
    // (journée d'origine : ajustement retiré ; lieu : par son lieu). Un seul
    // envoi d'ajustements, donc un seul Annuler.
    function moveGroupTo(day, group, index, loops = null) {
        const inGroup = new Set(group);
        const entries = new Map(selectableEntries().map((entry) => [entry.stop.key, entry]));
        const keys = day.stops.filter((stop) => !isDerivedStop(stop) && !inGroup.has(stop.key))
            .map((stop) => stop.key);
        keys.splice(Math.min(index, keys.length), 0, ...group);
        const places = [];
        const patches = keys.map((key, rank) => {
            const patch = { key, rank };
            const entry = inGroup.has(key) ? entries.get(key) : null;
            if (!entry || entry.day.date === day.date) return patch;
            const place = deps.placeOf(entry.stop);
            if (place) places.push(place);
            else if (isCountedStop(entry.stop)) {
                const original = entry.stop.movedFrom || entry.day.date;
                patch.day = day.date === original ? null : day.date;
            }
            return patch;
        });
        collapsedDays.delete(day.date);
        // Dates d'avant des lieux déplacés (dédoublonnés), capturées avant
        // toute écriture : rangs, boucles et journées des lieux forment un
        // seul Annuler.
        const moved = [...new Map(places.map((place) => [place.id, place])).values()];
        const placeEdits = moved
            .filter((place) => (place.date ?? null) !== day.date)
            .map((place) => ({ id: place.id, fields: { date: place.date ?? null } }));
        deps.saveOverrides(patches, { loops, placeEdits });
        if (moved.length) {
            (async () => {
                for (const place of moved) {
                    if (!(await deps.updatePlace(place.id, { date: day.date }, { record: false }))) break;
                }
            })();
        }
    }

    // Appartenance aux boucles explicites après un dépôt. La reconstruction
    // impose le bloc [parking, …membres déclarés] contigu
    // (enforceLoopBlocks) : sans ce calcul, une cache lâchée dans un bloc en
    // était repoussée après le dernier membre, et un membre sorti du bloc y
    // était ramené. Lâchée sous le parking d'ouverture, entre deux membres ou
    // au-dessus du retour, une cache comptée devient membre ; sortie d'un
    // bloc (ailleurs dans la journée ou dans une autre), elle quitte la
    // boucle — vidée, l'association est retirée. Une boucle dont le parking
    // suit le geste (sélection emportée entière) n'est pas touchée. Boucle
    // repliée : on ne voit que son en-tête, un dépôt dessous vaut « après la
    // boucle ». `drop` : { day, index, after } (ligne visée dans `day.stops`)
    // ou null (dépôt sur la journée, en fin de liste). Retourne
    // [{ id, loop }] pour save().
    //
    // Boucle automatique (retour posé par l'heuristique, aucune association
    // déclarée) : sa composition dépend des distances, et un geste n'y
    // pouvait rien — une cache lâchée entre le parking et son retour en
    // ressortait dès que le trajet dépassait la marche. Touchée par un geste
    // (cache qui entre, membre qui sort, dépôt juste après son retour), elle
    // est figée en boucle déclarée (`loopEntryOf`). Seul cas inexprimable :
    // sortir la dernière membre d'une boucle automatique (une boucle vide
    // n'impose rien) — l'heuristique décide.
    function loopChangesForDrop(drop, movedKeys) {
        const stopsByKey = new Map();
        const days = s().ordered?.days || [];
        for (const d of days) {
            for (const stop of d.stops) stopsByKey.set(stop.key, stop);
        }
        const moved = new Set(movedKeys);
        const joining = movedKeys.filter((key) => {
            const stop = stopsByKey.get(key);
            return stop && isCountedStop(stop) && !isParkingStop(stop);
        });
        // Boucles réinscriptibles : déclarées des lieux, puis automatiques
        // des lieux parkings (une par lieu, la première trouvée).
        const entries = new Map();
        for (const place of s().inputs?.places || []) {
            const loop = place.loop && typeof place.loop === 'object' ? place.loop : null;
            if (loop && Array.isArray(loop.keys)) entries.set(place.id, { place, loop, auto: false });
        }
        for (const d of days) {
            for (const group of loopGroupsOfDay(d)) {
                const entry = group.explicit ? null : loopEntryOf(d, group);
                if (entry && !entries.has(entry.place.id)) entries.set(entry.place.id, entry);
            }
        }
        let target = null;
        let sealed = null; // boucle automatique dont le dépôt suit le retour
        if (drop) {
            const { index: r, after } = drop;
            for (const group of loopGroupsOfDay(drop.day)) {
                if (collapsedLoops.has(group.parkingKey)) continue;
                const entry = loopEntryOf(drop.day, group);
                if (!entry) continue;
                const inside = (r === group.startIndex && after)
                    || (r > group.startIndex && r < group.endIndex)
                    || (r === group.endIndex && r > group.startIndex && (!group.returnKey || !after));
                if (inside) {
                    target = entries.get(entry.place.id) || null;
                    break;
                }
                // Juste sous le retour (moitié basse du retour, ou haut de
                // l'étape suivante) : l'heuristique avalerait l'étape dans
                // la boucle si le trajet est court — figée telle quelle.
                const next = drop.day.stops[group.endIndex + 1];
                const below = (r === group.endIndex && after)
                    || (r === group.endIndex + 1 && !after && next && !isDerivedStop(next));
                if (entry.auto && group.returnKey && below) sealed = entries.get(entry.place.id) || null;
            }
        }
        const changes = [];
        for (const { place, loop, auto } of entries.values()) {
            if (moved.has(`place:${place.id}`)) continue;
            let keys;
            if (place.id === target?.place.id) {
                const added = joining.filter((key) => !loop.keys.includes(key));
                if (!added.length) continue;
                keys = [...loop.keys, ...added];
            } else {
                keys = loop.keys.filter((key) => !moved.has(key));
                const sealing = auto && place.id === sealed?.place.id;
                if (keys.length === loop.keys.length && !sealing) continue;
                if (auto && !keys.length) continue;
            }
            changes.push({ id: place.id, loop: keys.length ? { ...loop, keys } : null });
        }
        return changes;
    }

    // Boucle d'un groupe telle qu'un geste la réécrit : `{ place, loop, auto }`.
    // Déclarée : l'association du lieu parking. Automatique : celle qu'il
    // faudrait déclarer pour la figer — membres présents, retour, mode des
    // trajets intérieurs (vélo s'ils sont tous à vélo, marche sinon). Null :
    // parking qui ne peut pas porter d'association (base, autre catégorie).
    function loopEntryOf(day, group) {
        const parking = day.stops[group.startIndex];
        const place = parking?.placeId != null ? deps.placeOf(parking) : null;
        if (!place) return null;
        if (group.explicit) {
            return place.loop && Array.isArray(place.loop.keys) ? { place, loop: place.loop, auto: false } : null;
        }
        if (place.kind !== KIND_PLACE || place.category !== PARKING_CATEGORY) return null;
        const legs = Array.isArray(day.legs) ? day.legs : [];
        const modes = [];
        for (let i = group.startIndex; i < group.endIndex; i++) {
            const from = day.stops[i]?.key;
            const to = day.stops[i + 1]?.key;
            const leg = legs.find((item) => item.from === from && item.to === to);
            if (leg?.mode) modes.push(leg.mode);
        }
        const mode = modes.length && modes.every((m) => m === 'bike') ? 'bike' : 'walk';
        return { place, loop: { keys: [...group.keys], back: true, mode }, auto: true };
    }

    // Flèches Monter/Descendre d'une étape seule, alignées sur le
    // glisser-déposer : un simple échange de rangs est sans effet au bord
    // d'une boucle déclarée (enforceLoopBlocks recompose le bloc). Un cran
    // franchit donc la frontière du bloc :
    //  - dernière membre ↓ : sort de la boucle, juste sous le bloc ;
    //    première membre ↑ : sort, juste au-dessus du parking ;
    //  - étape juste au-dessus du parking ↓ : devient première membre ;
    //    étape juste sous le bloc ↑ : devient dernière membre — sauf boucle
    //    repliée ou étape qui ne peut pas être membre (lieu, parking) : elle
    //    saute le bloc entier ;
    //  - parking d'ouverture : le bloc entier passe l'étape voisine.
    // Les boucles automatiques d'un lieu parking suivent les mêmes règles,
    // figées en boucle déclarée par le geste (cf. loopChangesForDrop).
    // Retourne { keys, loops } pour reorderDay, ou null (rien à faire :
    // bouton grisé). `renderContext` ne sert qu'au grisage pendant le rendu :
    // applyArrowMove ne le passe volontairement pas, pour relire l'état du
    // moment — le repli d'une boucle peut changer sans reconstruire la liste.
    function arrowMove(day, key, delta, renderContext = null) {
        const keys = renderContext
            ? renderContext.movableKeys
            : day.stops.filter((stop) => !isDerivedStop(stop)).map((stop) => stop.key);
        const from = renderContext
            ? (renderContext.keysIndex.get(key) ?? -1)
            : keys.indexOf(key);
        if (from < 0) return null;
        const stop = renderContext
            ? renderContext.movableStops[from]
            : day.stops.find((item) => item.key === key);
        // Boucles déclarées et automatiques des lieux parkings : une boucle
        // automatique touchée est figée en boucle déclarée (loopEntryOf).
        let entryOf;
        let groups;
        if (renderContext) {
            entryOf = renderContext.loopEntries;
            groups = renderContext.arrowGroups;
        } else {
            entryOf = new Map();
            groups = loopGroupsOfDay(day).filter((group) => {
                const entry = loopEntryOf(day, group);
                if (entry) entryOf.set(group, entry);
                return !!entry;
            });
        }
        const loopPlace = (group) => entryOf.get(group);
        const withKeys = (entry, list) => ({ id: entry.place.id, loop: list.length ? { ...entry.loop, keys: list } : null });
        const moveTo = (at) => {
            const out = keys.filter((k) => k !== key);
            out.splice(at, 0, key);
            return out;
        };
        const swap = () => {
            const to = from + delta;
            if (to < 0 || to >= keys.length) return null;
            const out = [...keys];
            out.splice(to, 0, out.splice(from, 1)[0]);
            return out;
        };
        const plain = () => {
            const out = swap();
            return out ? { keys: out, loops: [] } : null;
        };

        const headed = groups.find((group) => group.parkingKey === key);
        if (headed) {
            const block = new Set([key, ...headed.keys]);
            const positions = keys.map((k, i) => (block.has(k) ? i : -1)).filter((i) => i >= 0);
            const first = Math.min(...positions);
            const last = Math.max(...positions);
            const out = [...keys];
            if (delta < 0) {
                if (first === 0) return null;
                const [above] = out.splice(first - 1, 1);
                out.splice(last, 0, above);
            } else {
                if (last === keys.length - 1) return null;
                const [below] = out.splice(last + 1, 1);
                out.splice(first, 0, below);
            }
            // Boucle automatique : figée, sinon l'heuristique recomposerait
            // le bloc autour de l'étape franchie.
            const entry = loopPlace(headed);
            return { keys: out, loops: entry.auto ? [withKeys(entry, entry.loop.keys)] : [] };
        }

        const own = groups.find((group) => group.keys.includes(key));
        if (own) {
            const place = loopPlace(own);
            const rest = place.loop.keys.filter((k) => k !== key);
            const pos = own.keys.indexOf(key);
            // Dernière membre d'une boucle automatique : une boucle vide
            // n'impose rien, l'étape passe simplement sa voisine.
            if (place.auto && !rest.length) return plain();
            if (delta > 0 && pos === own.keys.length - 1) return { keys, loops: [withKeys(place, rest)] };
            if (delta < 0 && pos === 0) {
                const out = swap();
                return out ? { keys: out, loops: [withKeys(place, rest)] } : null;
            }
            return plain();
        }

        const joins = !!stop && isCountedStop(stop) && !isParkingStop(stop);
        if (delta > 0) {
            const group = groups.find((item) => item.parkingKey === keys[from + 1]);
            if (group) {
                const place = loopPlace(group);
                if (joins && !collapsedLoops.has(group.parkingKey)) {
                    return { keys: swap(), loops: [withKeys(place, [...place.loop.keys, key])] };
                }
                const block = new Set([group.parkingKey, ...group.keys]);
                const last = Math.max(...keys.map((k, i) => (block.has(k) ? i : -1)));
                // Posée juste sous une boucle automatique : figée, sinon
                // l'heuristique l'y ferait entrer si le trajet est court.
                return { keys: moveTo(last), loops: place.auto ? [withKeys(place, place.loop.keys)] : [] };
            }
        } else {
            const group = groups.find((item) => item.keys[item.keys.length - 1] === keys[from - 1]);
            if (group) {
                const place = loopPlace(group);
                if (joins && !collapsedLoops.has(group.parkingKey)) {
                    return { keys, loops: [withKeys(place, [...place.loop.keys, key])] };
                }
                return { keys: moveTo(keys.indexOf(group.parkingKey)), loops: [] };
            }
        }
        return plain();
    }

    // Applique le cran calculé par `arrowMove`. Partagé par les boutons et
    // Ctrl/Cmd+flèches : le clavier ne duplique pas la logique des boucles.
    function applyArrowMove(day, key, delta) {
        const move = arrowMove(day, key, delta);
        if (!move) return false;
        deps.reorderDay(move.keys, { loops: move.loops });
        return true;
    }

    // Groupe que déplace un geste sur l'étape `key` : toute la sélection si
    // elle en fait partie (et compte plusieurs étapes), sinon l'étape seule.
    function groupOf(key) {
        if (selectedKeys.size < 2 || !selectedKeys.has(key)) return [key];
        return selectedEntries().map(({ stop }) => stop.key);
    }

    // Flèches sur une étape sélectionnée : chaque étape de la sélection
    // passe par-dessus sa voisine non sélectionnée, journée par journée — un
    // bloc bouge d'un cran, une étape bloquée en tête (ou en queue) bloque
    // celles qui la suivent. Un envoi pour toutes les journées touchées.
    function selectionShift(delta) {
        const patches = [];
        for (const day of s().ordered?.days || []) {
            const keys = day.stops.filter((stop) => !isDerivedStop(stop)).map((stop) => stop.key);
            if (!keys.some((key) => selectedKeys.has(key))) continue;
            const next = [...keys];
            const order = delta < 0 ? next.map((_, i) => i).slice(1) : next.map((_, i) => i).slice(0, -1).reverse();
            for (const i of order) {
                const j = i + delta;
                if (selectedKeys.has(next[i]) && !selectedKeys.has(next[j])) [next[i], next[j]] = [next[j], next[i]];
            }
            if (next.some((key, i) => key !== keys[i])) patches.push(...next.map((key, rank) => ({ key, rank })));
        }
        return patches;
    }

    function moveSelection(delta) {
        const patches = selectionShift(delta);
        if (!patches.length) return false;
        deps.saveOverrides(patches);
        return true;
    }

    // Inversion de la sélection, fragment par fragment : les clés choisies
    // échangent leurs positions à l'intérieur de leur journée, sans jamais
    // traverser une frontière de journée. Toutes les journées touchées sont
    // écrites dans le même PATCH — un seul Annuler, comme selectionShift.
    function reverseSelectionPatches() {
        const patches = [];
        for (const day of s().ordered?.days || []) {
            const keys = movableKeysOf(day);
            if (keys.filter((key) => selectedKeys.has(key)).length < 2) continue;
            const reversed = reverseKeysSubset(keys, selectedKeys);
            if (!sameKeys(keys, reversed)) patches.push(...reversed.map((key, rank) => ({ key, rank })));
        }
        return patches;
    }

    function reverseSelection() {
        const patches = reverseSelectionPatches();
        if (patches.length) deps.saveOverrides(patches);
    }

    function cancelDrag() {
        clearDropMark();
        for (const row of el('parcoursStops')?.querySelectorAll('.parcours-stop.is-dragging') || []) {
            row.classList.remove('is-dragging');
        }
        drag = null;
        scrollParent = null;
    }

    function clearDropMark() {
        if (!dropMark) return;
        if (dropMark.kind === 'row') {
            dropMark.row.classList.remove('is-drop-above', 'is-drop-below');
            delete dropMark.row.dataset.dropLabel;
        }
        else dropMark.section.classList.remove('is-drop-target');
        dropMark = null;
    }

    // Parkings connus des caches de chaque journée (lot 14, parcours_parkings.mjs),
    // recalculés quand la reconstruction ou les lieux changent.
    let parkingMemo = { ordered: null, places: null, parkings: null, byDate: new Map() };

    function dayParkings() {
        const { ordered, inputs } = s();
        const places = inputs?.places || null;
        const parkings = inputs?.parkings || null;
        if (parkingMemo.ordered !== ordered || parkingMemo.places !== places || parkingMemo.parkings !== parkings) {
            parkingMemo = { ordered, places, parkings, byDate: suggestParkings(ordered?.days, parkings, places) };
        }
        return parkingMemo.byDate;
    }

    // Codes cités par les propositions de chaque journée (compte des parkings
    // qui les citent) : badge « parking » de la ligne de l'étape.
    let parkingCitationsMemo = { byDate: null, citations: new Map() };

    function parkingCitations() {
        const byDate = dayParkings();
        if (parkingCitationsMemo.byDate !== byDate) {
            const citations = new Map();
            for (const [date, parkings] of byDate) {
                const codes = new Map();
                for (const parking of parkings) {
                    for (const code of parking.codes || []) codes.set(code, (codes.get(code) || 0) + 1);
                }
                citations.set(date, codes);
            }
            parkingCitationsMemo = { byDate, citations };
        }
        return parkingCitationsMemo.citations;
    }

    // Bloc replié sous le bilan de la journée : un parking par ligne, avec les
    // caches qui le citent ; « Créer le lieu » pose un lieu de catégorie
    // parking à cette journée, sans heure (la reconstruction le place).
    const openParkingDays = new Set();

    function renderDayParkings(day, parkings) {
        const box = document.createElement('details');
        box.className = 'parcours-day-parkings small mb-1';
        box.open = openParkingDays.has(day.date);
        box.addEventListener('toggle', () => {
            if (box.open) openParkingDays.add(day.date);
            else openParkingDays.delete(day.date);
        });
        const summary = document.createElement('summary');
        summary.className = 'text-muted';
        const icon = document.createElement('i');
        icon.className = 'ti ti-parking me-1';
        icon.setAttribute('aria-hidden', 'true');
        summary.append(icon, parkings.length === 1 ? t('1 parking connu pour cette journée')
            : t('${n} parkings connus pour cette journée', { n: parkings.length }));
        const list = document.createElement('ul');
        list.className = 'list-unstyled mb-0 mt-1';
        for (const parking of parkings) {
            const item = document.createElement('li');
            item.className = 'parcours-parking d-flex align-items-center gap-2 py-1';
            const text = document.createElement('span');
            text.className = 'flex-grow-1';
            const caches = parking.codes.map((code) => {
                const stop = day.stops.find((s) => s.code === code);
                return stop ? stopLabel(stop) : code;
            }).join(', ');
            const name = parking.name || t('Parking');
            const forCaches = t('pour ${caches}', { caches });
            text.textContent = `${name} · ${forCaches}`;
            const create = button('btn btn-sm btn-outline-primary py-0 parcours-parking-create', 'ti-map-pin-plus',
                t('Créer ce lieu'), { text: t('Créer ce lieu') });
            create.disabled = deps.adjustmentsLocked();
            create.addEventListener('click', async () => {
                create.disabled = true;
                const ok = await deps.createPlace({
                    kind: KIND_PLACE,
                    name: name.slice(0, 80),
                    lat: parking.lat,
                    lon: parking.lon,
                    date: day.date,
                    time: null,
                    category: 'parking',
                });
                if (!ok) create.disabled = false;
            });
            item.append(text, create);
            list.append(item);
        }
        box.append(summary, list);
        return box;
    }

    // Éléments du menu « ⋯ » d'une boucle. Les actions universelles restent
    // disponibles pour une boucle automatique ; le mode et le retrait de
    // l'association n'ont de sens que pour une boucle explicitement écrite
    // sur le parking.
    function renderLoopMenu(stop, day, group) {
        const wrap = document.createElement('div');
        wrap.className = 'dropdown parcours-loop-menu';
        const toggle = button('btn btn-sm btn-ghost-secondary parcours-loop-menu-toggle', 'ti-dots-vertical',
            t('Actions de la boucle'));
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-haspopup', 'menu');
        const menu = document.createElement('ul');
        loopMenuSeq += 1;
        menu.id = `parcoursLoopMenu-${loopMenuSeq}`;
        menu.className = 'dropdown-menu dropdown-menu-end parcours-loop-menu-popover';
        menu.setAttribute('role', 'menu');
        toggle.setAttribute('aria-controls', menu.id);

        // Menu maison en position fixed : la liste des étapes défile et
        // rognerait un menu Bootstrap ordinaire, tandis que son insertion
        // sous la ligne le faisait passer sous les étapes suivantes. Ouvert,
        // il est rattaché à <body> — à l'abri de la containment de peinture
        // des journées (`content-visibility`) et des contextes d'empilement
        // intermédiaires (la barre de sélection sticky le recouvrait) — puis
        // remis dans la ligne à la fermeture. Un re-rendu de la liste le
        // ferme (render → closeOpenLoopMenu) avant de détruire les lignes.
        let closed = true;
        let session = null;
        const positionMenu = () => {
            if (!menu.isConnected) {
                closeMenu();
                return;
            }
            const rect = toggle.getBoundingClientRect();
            menu.style.left = 'auto';
            menu.style.right = `${Math.max(4, window.innerWidth - rect.right)}px`;
            menu.style.visibility = 'hidden';
            menu.classList.add('show');
            const height = menu.offsetHeight;
            let top = rect.bottom + 4;
            if (top + height > window.innerHeight - 4 && rect.top - height - 4 >= 4) {
                top = rect.top - height - 4;
            }
            menu.style.top = `${Math.max(4, top)}px`;
            menu.style.visibility = '';
        };
        const onPointerDown = (event) => {
            if (!menu.contains(event.target) && !toggle.contains(event.target)) closeMenu();
        };
        const onKeyDown = (event) => {
            if (event.key !== 'Escape') return;
            closeMenu();
            toggle.focus();
        };
        function closeMenu() {
            if (closed) return;
            closed = true;
            menu.classList.remove('show');
            // Rangé dans la ligne : si celle-ci a été détruite par un
            // re-rendu, tout l'ensemble est ramassé avec elle.
            wrap.appendChild(menu);
            toggle.setAttribute('aria-expanded', 'false');
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('scroll', positionMenu, true);
            window.removeEventListener('resize', positionMenu);
            if (openLoopMenu === session) openLoopMenu = null;
        }
        const openMenu = () => {
            closeOpenLoopMenu();
            closed = false;
            session = { close: closeMenu };
            openLoopMenu = session;
            // Rattaché à <body> le temps de l'ouverture : ni rogné ni
            // recouvert, quel que soit l'empilement de la liste.
            document.body.appendChild(menu);
            toggle.setAttribute('aria-expanded', 'true');
            positionMenu();
            document.addEventListener('pointerdown', onPointerDown, true);
            document.addEventListener('keydown', onKeyDown, true);
            document.addEventListener('scroll', positionMenu, true);
            window.addEventListener('resize', positionMenu);
        };
        toggle.addEventListener('click', (event) => {
            event.stopPropagation();
            if (closed) openMenu();
            else closeMenu();
        });

        const addItem = (className, icon, label, action, { disabled = false, danger = false } = {}) => {
            const li = document.createElement('li');
            const item = document.createElement('button');
            item.type = 'button';
            item.className = `dropdown-item ${className}${danger ? ' text-danger' : ''}`;
            item.disabled = disabled;
            const itemIcon = document.createElement('i');
            itemIcon.className = `ti ${icon} me-2`;
            itemIcon.setAttribute('aria-hidden', 'true');
            item.append(itemIcon, label);
            item.setAttribute('role', 'menuitem');
            item.addEventListener('click', () => {
                closeMenu();
                action();
            });
            li.append(item);
            menu.append(li);
        };
        const addDivider = () => {
            const li = document.createElement('li');
            const hr = document.createElement('hr');
            hr.className = 'dropdown-divider';
            li.append(hr);
            menu.append(li);
        };

        const endStop = day.stops[group.endIndex] || stop;
        addItem('parcours-loop-play', 'ti-player-play', t('Lire uniquement cette boucle'), () => {
            deps.playLoop?.(stop, endStop);
        }, { disabled: !deps.playLoop });

        const entries = group.keys.map((key) => {
            const member = day.stops.find((item) => item.key === key);
            return member ? { stop: member, day } : null;
        }).filter(Boolean);
        addItem('parcours-loop-edit', 'ti-pencil', t('Modifier la boucle…'), () => {
            deps.openLoopPanel?.(entries);
        }, { disabled: !deps.openLoopPanel || entries.length === 0 || deps.adjustmentsLocked() });

        const place = deps.placeOf(stop);
        const loop = stop.loop && typeof stop.loop === 'object' ? stop.loop : null;
        if (group.explicit && loop) {
            const nextMode = group.mode === 'bike' ? 'walk' : 'bike';
            const modeLabel = nextMode === 'bike' ? t('Boucle à vélo') : t('Boucle à pied');
            addItem('parcours-loop-mode', nextMode === 'bike' ? 'ti-bike' : 'ti-walk', modeLabel, () => {
                if (stop.placeId != null) deps.updatePlace(stop.placeId, { loop: { ...loop, mode: nextMode } });
            }, { disabled: stop.placeId == null || deps.adjustmentsLocked() });
        }

        addItem('parcours-loop-reverse', 'ti-arrows-exchange', t('Inverser le sens de la boucle'), () => {
            reverseLoop(day, group);
        }, { disabled: group.keys.length < 2 || deps.adjustmentsLocked() });

        if (group.explicit && loop) {
            addItem('parcours-loop-remove', 'ti-x', t('Retirer l’association'), () => {
                if (stop.placeId != null) deps.updatePlace(stop.placeId, { loop: null });
            }, { disabled: stop.placeId == null || deps.adjustmentsLocked() });
        }

        addDivider();
        addItem('parcours-loop-delete', 'ti-trash', t('Supprimer le parking…'), () => {
            if (stop.placeId == null) return;
            showConfirmation(
                t('Supprimer le parking « ${name} » ? Les étapes de la journée ne sont pas supprimées.', { name: stopLabel(stop) }),
                t('Supprimer le parking'),
                () => { deps.deletePlace(stop.placeId); },
                null,
                { danger: true, confirmText: t('Supprimer') },
            );
        }, { disabled: !place || deps.adjustmentsLocked(), danger: true });

        wrap.append(toggle, menu);
        return wrap;
    }

    // Clés réordonnables d'une journée : les étapes dérivées (passages de
    // base, retours au parking) sont recalculées et ne portent pas de rang.
    function movableKeysOf(day) {
        return day.stops.filter((item) => !isDerivedStop(item)).map((item) => item.key);
    }

    function sameKeys(a, b) {
        return a.length === b.length && a.every((key, index) => key === b[index]);
    }

    // Inversion exactement par le mécanisme du glisser-déposer : la liste des
    // étapes classables de la journée est réécrite, et `reorderDay` pose un
    // rang manuel sur chacune. Seules les positions des membres sont
    // interverties ; le parking garde sa place d'ouverture du bloc.
    function reverseLoop(day, group) {
        const keys = movableKeysOf(day);
        const reversed = reverseKeysSubset(keys, group.keys);
        if (sameKeys(keys, reversed)) return;
        deps.reorderDay(reversed);
    }

    // Inversion plate de toute la journée : les blocs de boucles sont
    // reformés par la reconstruction selon les nouveaux rangs, ce qui inverse
    // naturellement leur sens de parcours sans toucher à `loop.keys`.
    function reverseDay(day) {
        const keys = movableKeysOf(day);
        if (keys.length < 2) return;
        deps.reorderDay(reverseKeysSubset(keys, keys));
    }

    // Repli d'une boucle sans reconstruire la liste : mêmes lignes masquées
    // qu'au rendu complet (membres, retour, trajets intérieurs et leurs
    // panneaux), en-tête et chevron inchangés de place. Les trajets courts
    // masqués par l'option dédiée portent `data-short-leg-hidden` : au
    // dépliage, la boucle lève son propre masquage sans les révéler.
    function syncLoopCollapsedInPlace(loopKey, collapsed) {
        const box = el('parcoursStops');
        if (!box) return;
        const escaped = CSS.escape(loopKey);
        for (const row of box.querySelectorAll(`.parcours-stop[data-loop-key="${escaped}"]`)) {
            if (row.dataset.loopRole === 'head') continue;
            row.hidden = collapsed;
            const panel = box.querySelector(
                `.parcours-stop-edit[data-edit-key="${CSS.escape(row.dataset.stopKey)}"]`);
            if (panel) panel.hidden = collapsed;
        }
        for (const leg of box.querySelectorAll(`.parcours-leg[data-loop-key="${escaped}"]`)) {
            leg.hidden = collapsed || leg.dataset.shortLegHidden === 'true';
        }
        const label = collapsed ? t('Déplier la boucle') : t('Replier la boucle');
        for (const toggle of box.querySelectorAll(
            `.parcours-stop.is-loop-head[data-loop-key="${escaped}"] .parcours-loop-toggle`)) {
            toggle.classList.toggle('is-collapsed', collapsed);
            toggle.setAttribute('aria-expanded', String(!collapsed));
            toggle.setAttribute('aria-label', label);
            toggle.title = label;
        }
    }

    function renderStopRow(stop, day, movable, loopInfo = null, dayContext = null) {
        const item = document.createElement('li');
        item.className = 'parcours-stop d-flex align-items-start gap-2 py-1';
        item.dataset.stopKey = stop.key;
        if (stop.key === playingKey) item.classList.add('is-playing');
        // Panneau d'ajustement ouvert : ses actions restent affichées.
        if (stop.key === editKey) item.classList.add('is-editing');
        if (!isDerivedStop(stop)) {
            item.dataset.selectable = '';
            if (selectedKeys.has(stop.key)) item.classList.add('is-selected');
        }
        item.dataset.kind = stop.kind;
        item.dataset.confidence = stop.confidence;
        item.dataset.reason = stop.reason;
        const loopRole = loopInfo?.role || null;
        const loopGroup = loopInfo?.group || null;
        if (loopGroup) {
            item.dataset.loopKey = loopGroup.parkingKey;
            item.dataset.loopRole = loopRole;
            item.classList.add(loopRole === 'head' ? 'is-loop-head' : loopRole === 'return' ? 'is-loop-return' : 'is-loop-member');
            const endKey = loopGroup.returnKey || loopGroup.keys[loopGroup.keys.length - 1];
            if (stop.key === endKey) item.classList.add('is-loop-end');
            if (loopRole === 'head') {
                item.dataset.loopMode = loopGroup.mode;
                item.dataset.loopCount = String(loopGroup.keys.length);
                item.dataset.loopExplicit = String(loopGroup.explicit);
            } else if (collapsedLoops.has(loopGroup.parkingKey)) {
                item.hidden = true;
            }
        }
        if (stop.posSource) item.dataset.posSource = stop.posSource;
        if (stop.gps) item.dataset.gps = '';
        if (stop.placeId != null) item.dataset.placeId = stop.placeId;
        // Survol ou focus clavier : le point correspondant du plan s'entoure
        // d'un halo (lien liste ↔ carte).
        item.addEventListener('mouseenter', () => deps.setHoveredStop(stop));
        item.addEventListener('mouseleave', () => deps.setHoveredStop(null));
        item.addEventListener('focusin', () => deps.setHoveredStop(stop));
        item.addEventListener('focusout', (event) => {
            if (!item.contains(event.relatedTarget)) deps.setHoveredStop(null);
        });
        const time = document.createElement('span');
        time.className = 'parcours-stop-time small mt-1';
        time.classList.toggle('text-muted', stop.confidence !== CONFIDENCE_ANCHORED);
        time.textContent = stopTime(stop);
        // Heure épinglée : une épingle discrète suit l'heure — son titre
        // rappelle pourquoi elle est exacte (pas de « ≈ »).
        let pinMark = null;
        if (deps.pinnedTimeOf(stop)) {
            pinMark = document.createElement('span');
            pinMark.className = 'parcours-stop-pin ms-1 mt-1 small text-muted';
            pinMark.title = reasonLabel(REASON_PINNED);
            const pinIcon = document.createElement('i');
            pinIcon.className = 'ti ti-pin';
            pinIcon.setAttribute('aria-hidden', 'true');
            pinMark.append(pinIcon);
        }
        // Bases et retours au parking n'ont pas d'heure propre : pas de
        // pastille météo. Lieux et caches comptées, si.
        const stopWeather = isDerivedStop(stop) ? null : createStopWeather();
        if (stopWeather) fillStopWeather(stopWeather, deps.weatherOfStop?.(stop.key));
        const badge = document.createElement('span');
        badge.className = 'parcours-stop-index';
        // Même peinture que le plan ; creuse : fond blanc cerclé de la couleur.
        const paint = deps.paintOfStop(stop);
        badge.style.backgroundColor = paint.hollow ? '#ffffff' : paint.fill;
        badge.style.color = paintTextColor(paint);
        if (paint.hollow) badge.style.boxShadow = `inset 0 0 0 2px ${paint.fill}`;
        if (Number.isFinite(stop.index)) {
            // Même numéro que le plan ; sans numéros sur la carte, la liste
            // garde le rang sur tout le parcours.
            badge.textContent = deps.currentStopLabels().get(stop.key) || String(stop.index);
        } else {
            const icon = document.createElement('i');
            icon.className = `ti ${stopCategoryIcon(stop)}`;
            icon.setAttribute('aria-hidden', 'true');
            badge.append(icon);
        }
        const icon = document.createElement('i');
        icon.className = `ti ${stopCategoryIcon(stop)} text-muted mt-1`;
        icon.setAttribute('aria-hidden', 'true');
        // Le texte ouvre le panneau d'ajustement de l'étape.
        const text = document.createElement('button');
        text.type = 'button';
        text.className = 'btn btn-link p-0 text-start flex-grow-1 min-w-0 parcours-stop-text';
        text.setAttribute('aria-expanded', String(editKey === stop.key));
        // Le nom occupe seul la première ligne, même en tête de boucle :
        // le résumé de la boucle vit sur la ligne de détail (plus bas) et
        // ne le tronque plus en panneau étroit.
        const name = document.createElement('div');
        name.className = 'text-truncate';
        name.textContent = stopLabel(stop);
        const detail = document.createElement('div');
        detail.className = 'small text-muted';
        detail.textContent = stopDetail(stop, s().photoByStop?.get(stop.key)?.length || 0);
        if (loopRole === 'head' && loopGroup) {
            // En-tête de boucle : le résumé compact — nombre de membres,
            // mode et trajets intérieurs — suit l'identité du parking sur
            // la ligne de détail.
            const stats = loopGroupStats(day, loopGroup);
            const summary = document.createElement('span');
            summary.className = 'parcours-loop-summary text-nowrap';
            summary.dataset.mode = loopGroup.mode;
            const count = document.createElement('span');
            count.className = 'parcours-loop-count';
            count.textContent = loopGroup.keys.length === 1
                ? t('1 cache')
                : t('${n} caches', { n: loopGroup.keys.length });
            const modeIcon = document.createElement('i');
            modeIcon.className = `ti ${LEG_ICONS[loopGroup.mode] || 'ti-walk'} parcours-loop-mode-icon`;
            modeIcon.setAttribute('aria-hidden', 'true');
            summary.append(count, ' · ', modeIcon, ` ${formatKm(stats.km)} · ${legDurationText(stats.minutes)}`);
            if (detail.textContent) detail.append(' · ');
            detail.append(summary);
        }
        const parkingCited = !!stop.code && (parkingCitations().get(day.date)?.get(stop.code) || 0) > 0;
        if (parkingCited) {
            const cite = document.createElement('span');
            cite.className = 'parcours-stop-parking-cite';
            const citeIcon = document.createElement('i');
            citeIcon.className = 'ti ti-parking me-1';
            citeIcon.setAttribute('aria-hidden', 'true');
            cite.append(citeIcon, t('parking indiqué'));
            detail.append(' ', cite);
        }
        text.append(name, detail);
        if (selectedKeys.has(stop.key)) name.append(selectedMark());
        // Clic simple : panneau d'ajustement ; Ctrl/Maj + clic : sélection
        // multiple (clickStop). Maj + appui : pas de sélection de texte.
        text.addEventListener('mousedown', (event) => {
            if (event.shiftKey) event.preventDefault();
        });
        text.addEventListener('click', (event) => clickStop(stop.key, event));
        // Ses photos sous le texte (hors du bouton : un bouton n'en contient
        // pas d'autre) — un clic ouvre la photo dans l'onglet Photos.
        const photos = deps.photoStrip?.(stop.key, { max: 5 });
        const head = [time, ...(stopWeather ? [stopWeather] : []), ...(pinMark ? [pinMark] : [])];
        // Chevron de la boucle, à gauche du nom : membres, retour et
        // trajets intérieurs sont masqués ensemble ; l'en-tête reste visible.
        let loopToggle = null;
        if (loopRole === 'head' && loopGroup) {
            const collapsed = collapsedLoops.has(loopGroup.parkingKey);
            loopToggle = button('btn btn-link btn-sm p-0 parcours-loop-toggle', 'ti-chevron-down',
                collapsed ? t('Déplier la boucle') : t('Replier la boucle'));
            loopToggle.classList.toggle('is-collapsed', collapsed);
            loopToggle.setAttribute('aria-expanded', String(!collapsed));
            loopToggle.addEventListener('click', () => {
                const open = collapsedLoops.delete(loopGroup.parkingKey);
                if (!open) collapsedLoops.add(loopGroup.parkingKey);
                syncLoopCollapsedInPlace(loopGroup.parkingKey, !open);
                finishLocalListToggle();
            });
        }
        const leading = [...head, badge, icon];
        if (loopToggle) leading.push(loopToggle);
        if (photos) {
            const body = document.createElement('div');
            body.className = 'flex-grow-1 min-w-0';
            body.append(text, photos);
            item.append(...leading, body);
        } else {
            item.append(...leading, text);
        }
        // Les actions vivent dans un conteneur superposé au bout de la ligne
        // (`.parcours-stop-actions`, positionné en absolu par le CSS) :
        // elles n'encombrent plus le flux — le texte prend toute la largeur
        // au repos — et n'apparaissent qu'au survol, au focus clavier dans la
        // ligne, à son survol sur la carte et pendant son ajustement.
        const actions = document.createElement('div');
        actions.className = 'parcours-stop-actions';
        if (loopRole === 'head' && loopGroup) actions.append(renderLoopMenu(stop, day, loopGroup));
        if (parkingCited) {
            const seeParkings = button('btn btn-sm btn-ghost-secondary parcours-stop-parkings', 'ti-parking',
                t('Voir les parkings proposés'));
            seeParkings.addEventListener('click', () => {
                const box = item.closest('.parcours-day')?.querySelector('.parcours-day-parkings');
                if (!box) return;
                box.open = true;
                box.scrollIntoView({ block: 'nearest' });
            });
            actions.append(seeParkings);
        }
        if (deps.playFromStop) {
            const play = button('btn btn-sm btn-ghost-secondary parcours-stop-play', 'ti-player-play',
                t('Lire depuis ici'));
            play.addEventListener('click', () => deps.playFromStop(stop));
            actions.append(play);
        }

        const position = movable.indexOf(stop);
        if (position >= 0) {
            // Étape d'une sélection de plusieurs : les flèches déplacent
            // toute la sélection (grisées si elle ne peut plus bouger).
            const grouped = selectedKeys.size > 1 && selectedKeys.has(stop.key);
            const up = button('btn btn-sm btn-ghost-secondary parcours-stop-up', 'ti-arrow-up',
                grouped ? t('Monter les étapes sélectionnées') : t('Monter'), {
                    title: grouped ? t('Monter les étapes sélectionnées (Ctrl+↑)') : t('Monter (Ctrl+↑)'),
                });
            up.disabled = grouped ? !canShift.up : !arrowMove(day, stop.key, -1, dayContext);
            up.addEventListener('click', () => (grouped ? moveSelection(-1) : applyArrowMove(day, stop.key, -1)));
            const down = button('btn btn-sm btn-ghost-secondary parcours-stop-down', 'ti-arrow-down',
                grouped ? t('Descendre les étapes sélectionnées') : t('Descendre'), {
                    title: grouped ? t('Descendre les étapes sélectionnées (Ctrl+↓)') : t('Descendre (Ctrl+↓)'),
                });
            down.disabled = grouped ? !canShift.down : !arrowMove(day, stop.key, 1, dayContext);
            down.addEventListener('click', () => (grouped ? moveSelection(1) : applyArrowMove(day, stop.key, 1)));
            actions.append(up, down);
            // Poignée de glisser-déposer (Pointer Events, cf. bindDrag) :
            // décorative — le clavier réordonne par les flèches et la liste
            // déroulante « Journée » du panneau d'ajustement.
            const grip = document.createElement('span');
            grip.className = 'parcours-stop-grip';
            grip.setAttribute('aria-hidden', 'true');
            grip.title = grouped ? t('Glisser pour déplacer les étapes sélectionnées') : t('Glisser pour réordonner');
            const gripIcon = document.createElement('i');
            gripIcon.className = 'ti ti-grip-vertical';
            grip.append(gripIcon);
            actions.append(grip);
        }
        if (actions.children.length > 0) item.append(actions);
        if (editKey !== stop.key) return [item];
        const editPanel = renderEditPanel(stop, day);
        // Membre d'une boucle repliée : son panneau suit la ligne masquée.
        editPanel.hidden = item.hidden;
        return [item, editPanel];
    }

    // Ajustements par clé, recalculés quand la liste change (la fusion locale
    // la remplace à chaque geste) : une ligne de trajet en lit plusieurs.
    let overridesMemo = { list: null, map: new Map() };
    function overridesMap() {
        const list = s().inputs?.overrides || null;
        if (overridesMemo.list !== list) {
            overridesMemo = { list, map: new Map((list || []).map((o) => [o.key, o])) };
        }
        return overridesMemo.map;
    }

    // Longueur des chemins de trace, par identité du chemin.
    const pathKmMemo = new WeakMap();

    // Ferme le panneau d'un trajet sans reconstruire la liste : ses détails
    // sont les enfants directs de la ligne, après son bouton (modes, état de
    // routage, points de passage/tracé). La ligne et son bouton ne bougent pas.
    function closeEditLegInPlace(key = editLegKey) {
        if (!key) return;
        if (editLegKey === key) editLegKey = null;
        const item = el('parcoursStops')?.querySelector(
            `.parcours-leg[data-leg-key="${CSS.escape(key)}"]`);
        if (!item) return;
        item.classList.remove('is-open');
        item.querySelector(':scope > .parcours-leg-toggle')?.setAttribute('aria-expanded', 'false');
        for (const detail of item.querySelectorAll(
            ':scope > .parcours-leg-modes, :scope > .parcours-leg-route-detail, :scope > .parcours-leg-via')) {
            detail.remove();
        }
    }

    // Choix du mode d'un trajet : un bouton par mode, le premier (`emptyText`)
    // le rend à son défaut. `onPick(mode | null)`.
    function legModeGroup(choices, forced, emptyText, onPick) {
        const group = document.createElement('div');
        group.className = 'btn-group btn-group-sm flex-wrap parcours-leg-modes';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', t('Mode du trajet'));
        for (const choice of choices) {
            const active = (forced || '') === choice;
            const option = document.createElement('button');
            option.type = 'button';
            option.className = `btn ${active ? 'btn-primary' : 'btn-outline-secondary'} parcours-leg-mode`;
            option.dataset.mode = choice || 'auto';
            option.setAttribute('aria-pressed', String(active));
            option.textContent = choice ? legModeLabel(choice) : emptyText;
            option.addEventListener('click', () => {
                editLegKey = null;
                onPick(choice || null);
            });
            group.append(option);
        }
        return group;
    }

    // Cadenas d'un mode imposé, à la suite du texte de la ligne.
    function forcedMark() {
        const lock = document.createElement('i');
        lock.className = 'ti ti-lock parcours-leg-forced';
        lock.setAttribute('aria-hidden', 'true');
        const hidden = document.createElement('span');
        hidden.className = 'visually-hidden';
        hidden.textContent = t('mode imposé');
        return [lock, hidden];
    }

    // Bouton d'une ligne de trajet : ouvre et ferme ses détails en place, un
    // seul trajet ouvert à la fois.
    function bindLegToggle(item, toggle, key, buildDetails) {
        toggle.addEventListener('click', () => {
            const opening = editLegKey !== key;
            if (opening && editLegKey) closeEditLegInPlace(editLegKey);
            if (opening) {
                editLegKey = key;
                item.classList.add('is-open');
                toggle.setAttribute('aria-expanded', 'true');
                item.append(...buildDetails());
            } else {
                closeEditLegInPlace(key);
            }
            deps.setPickedLeg?.(editLegKey);
            finishLocalListToggle();
        });
        item.append(toggle);
        if (editLegKey === key) item.append(...buildDetails());
    }

    // Trajet depuis la journée précédente, en tête de la journée : une nuit
    // par défaut, le mode déduit de ses deux bouts (vol d'aéroport à
    // aéroport), ou le mode choisi (train de nuit…), attaché à la
    // journée d'arrivée (`night:<date>`, parcours_modes.mjs). Aucune ligne
    // pour la première journée, ni quand on repart d'où l'on a dormi.
    function renderNightRow(day) {
        const days = s().ordered?.days || [];
        const at = days.indexOf(day);
        const previous = days.slice(0, Math.max(0, at)).reverse().find((d) => d.stops.length > 0);
        const from = previous?.stops[previous.stops.length - 1];
        const to = day.stops[0];
        if (!from || !to) return null;
        const km = groundDistanceKm([from.lon, from.lat], [to.lon, to.lat]);
        const hub = hubLegMode(from, to, km);
        const chosen = forcedNightMode(overridesMap(), day.date);
        // Nuit imposée là où elle est redevenue le défaut : plus un choix.
        const forced = chosen === NIGHT_MODE && !hub ? null : chosen;
        const mode = forced || hub || NIGHT_MODE;
        if (mode === NIGHT_MODE && km < NIGHT_MIN_KM) return null;
        const key = nightOverrideKey(day.date);
        const open = editLegKey === key;

        const item = document.createElement('li');
        item.className = 'parcours-leg parcours-night';
        if (open) item.classList.add('is-open');
        item.dataset.legKey = key;
        // Étape glissée sur la ligne : posée avant la première de la journée.
        item.dataset.toKey = to.key;
        item.dataset.mode = mode;
        if (forced) item.dataset.forced = forced;

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'btn btn-link btn-sm p-0 parcours-leg-toggle';
        toggle.setAttribute('aria-expanded', String(open));
        toggle.title = t('Choisir comment est fait le trajet depuis la journée précédente');
        const icon = document.createElement('i');
        icon.className = `ti ${LEG_ICONS[mode]}`;
        icon.setAttribute('aria-hidden', 'true');
        const style = deps.stopStyle();
        if (mode !== NIGHT_MODE && style.trail_color_by === 'mode') icon.style.color = trailColorFor(style, 0, mode);
        const text = document.createElement('span');
        text.className = 'parcours-leg-text';
        text.textContent = [legModeLabel(mode), formatKm(km),
            t('depuis la journée précédente')].join(' · ');
        toggle.append(icon, text);
        if (forced) toggle.append(...forcedMark());
        const emptyText = hub ? t('Automatique (${mode})', { mode: legModeLabel(hub) }) : t('Nuit (par défaut)');
        bindLegToggle(item, toggle, key, () => [legModeGroup(hub ? NIGHT_HUB_CHOICES : NIGHT_CHOICES, forced, emptyText, (choice) => {
            if (choice === chosen) render();
            else deps.saveOverrides([{ key, legMode: choice }]);
        })]);
        return item;
    }

    // Ligne de trajet entre deux étapes consécutives : pictogramme et mode
    // effectif (le même que la tête de lecture), distance et durée de
    // l'horaire. Un clic ouvre le choix du mode, attaché à CE segment
    // (`leg:<départ>><arrivée>`, parcours_reconstruct.mjs) — y compris au
    // départ d'une base.
    function renderLegRow(day, from, to, dayContext = null) {
        const pairKey = `${from.key}>${to.key}`;
        const leg = dayContext
            ? dayContext.legsByKey.get(pairKey) || null
            : day.legs.find((l) => l.from === from.key && l.to === to.key) || null;
        const forced = forcedLegMode(overridesMap(), from.key, to.key);
        const groundKm = groundDistanceKm([from.lon, from.lat], [to.lon, to.lat]);
        // Trajet sur une trace GPS : chemin connu sans itinéraire calculé.
        const path = leg?.routed ? null : (deps.trackPathOf?.(pairKey) || null);
        let km = leg?.km ?? groundKm;
        if (path) {
            if (!pathKmMemo.has(path)) pathKmMemo.set(path, pathLengthKm(path));
            km = pathKmMemo.get(path);
        }
        const scheduled = (to.arrivalMin ?? NaN) - ((from.arrivalMin ?? NaN) + (from.visitMin ?? 0));
        const minutes = Number.isFinite(scheduled) && scheduled > 0 ? scheduled : (leg?.minutes ?? NaN);
        // Mode doux du parcours (à pied, ou à vélo) : celui des trajets courts.
        const softMode = s().ordered?.softMode || 'walk';
        // Déduit de ses deux bouts (de gare à gare…) ; sous un mode imposé, ce
        // qu'« Automatique » rendrait, sans effet sur le mode effectif.
        const hub = forced ? hubLegMode(from, to, groundKm) : (leg?.hub || null);
        const travel = { mode: path ? 'track' : (leg?.mode || softMode), km, forced, hub: forced ? null : hub };
        const mode = travelModeOf(travel, minutes, softMode);
        // Ce que l'app choisirait sans mode imposé : selon la vitesse sur une
        // trace, selon la distance à vol d'oiseau sinon (comme le routage).
        // Tracé prévu (parcours_planned.mjs) : { plannedId, name, detached }.
        const planned = path ? null : (deps.plannedLegOf?.(pairKey) || null);
        const onPlanned = !!planned && !planned.detached;
        // État du calcul d'itinéraire (trajets routables seulement) :
        // calculé, pas de route, en attente/en cours, erreur. Ni trace GPS,
        // ni tracé prévu, ni ligne droite voulue.
        const routeState = path || onPlanned ? null : (deps.routeLegState?.(pairKey) || null);
        // Bouts hors chemin du trajet calculé (raccords en ligne droite aux
        // étapes, déjà comptés dans la distance et la durée à pied) : 0 sans
        // itinéraire — trace, tracé prévu, pas de route, ligne droite voulue.
        const offKm = deps.routeLegOffKm?.(pairKey) || 0;
        // Sur un tracé prévu, l'automatique est le mode doux (randonnée).
        const auto = path ? travelModeOf({ ...travel, forced: null, hub }, minutes, softMode)
            : onPlanned ? softMode
                : legModeFor(groundKm, hub, { ...RECONSTRUCT_DEFAULTS, softMode });
        const open = editLegKey === pairKey;

        const item = document.createElement('li');
        item.className = 'parcours-leg';
        if (open) item.classList.add('is-open');
        item.dataset.legKey = pairKey;
        item.dataset.fromKey = from.key;
        item.dataset.toKey = to.key;
        item.dataset.mode = mode;
        if (forced) item.dataset.forced = forced;
        if (planned) item.dataset.planned = planned.detached ? 'off' : 'on';
        if (routeState) item.dataset.routeState = routeState;
        // Points de passage (glissés sur le plan) : comptés dans la ligne,
        // effaçables depuis son panneau.
        const via = deps.legViaOf?.(from.key, to.key) || null;
        if (via) item.dataset.via = String(via.length);

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'btn btn-link btn-sm p-0 parcours-leg-toggle';
        toggle.setAttribute('aria-expanded', String(open));
        toggle.title = t('Choisir comment est fait ce trajet');
        const icon = document.createElement('i');
        icon.className = `ti ${LEG_ICONS[mode] || 'ti-walk'}`;
        icon.setAttribute('aria-hidden', 'true');
        // Trait aux couleurs des modes : le pictogramme en prend la couleur.
        const style = deps.stopStyle();
        if (style.trail_color_by === 'mode') icon.style.color = trailColorFor(style, 0, mode);
        const parts = [legModeLabel(mode), formatKm(km)];
        if (Number.isFinite(minutes)) parts.push(legDurationText(minutes));
        // « dont 800 m hors chemin » : la part du « calculé » qui est un
        // raccord à travers bois ou bord d'eau — le reste suit les chemins.
        if (offKm >= OFFROAD_MIN_KM) parts.push(t('dont ${d} hors chemin', { d: formatOffRoad(offKm) }));
        if (path) parts.push(t('trace GPS'));
        else if (onPlanned) parts.push(t('tracé prévu'));
        else if (via) {
            parts.push(via.length === 1 ? t('1 point de passage')
                : t('${n} points de passage', { n: via.length }));
        }
        if (routeState) parts.push(legRouteStateLabel(routeState));
        const text = document.createElement('span');
        text.className = 'parcours-leg-text';
        text.textContent = parts.join(' · ');
        if (routeState) {
            const stateIcon = document.createElement('i');
            stateIcon.className = `ti ${LEG_ROUTE_ICONS[routeState] || 'ti-clock'} parcours-leg-route-icon`;
            stateIcon.title = legRouteStateTitle(routeState);
            stateIcon.setAttribute('aria-hidden', 'true');
            toggle.append(icon, stateIcon, text);
        } else {
            toggle.append(icon, text);
        }
        if (forced) toggle.append(...forcedMark());
        // Détails du trajet ouvert, construits une fois pour le rendu complet
        // et pour la bascule en place : même ordre d'enfants directs dans la
        // ligne (modes, état du routage éventuel, puis points de passage).
        const buildLegDetails = () => {
            const details = [];
            details.push(legModeGroup(LEG_CHOICES, forced, t('Automatique (${mode})', { mode: legModeLabel(auto) }),
                (mode) => saveLegMode(from, to, mode, forced)));
            if (routeState) {
                // État et action ciblée : le recalcul n'envoie que les
                // waypoints de ce trajet (parcours_routing_ui.mjs), jamais
                // ceux de toute la journée.
                const routeLine = document.createElement('div');
                routeLine.className = `d-flex gap-2 flex-wrap align-items-center small parcours-leg-route-detail is-${routeState}`;
                const stateText = document.createElement('span');
                stateText.textContent = legRouteStateTitle(routeState);
                const again = button('btn btn-link btn-sm p-0 parcours-leg-route-recompute', 'ti-refresh',
                    t('Recalculer l’itinéraire de ce trajet'), { text: t('Recalculer ce trajet') });
                again.disabled = deps.adjustmentsLocked() || deps.routeBusy?.() === true;
                again.addEventListener('click', () => {
                    deps.recomputeLegRoute?.(pairKey);
                });
                routeLine.append(stateText, again);
                details.push(routeLine);
            }
            const viaBox = document.createElement('div');
            viaBox.className = 'small text-muted parcours-leg-via';
            if (planned) {
                // Tracé prévu : le suivre ou s'en détacher (ajustement du
                // segment, `plannedOff`).
                const line = document.createElement('div');
                line.className = 'd-flex gap-2 flex-wrap align-items-center parcours-leg-planned';
                const text = document.createElement('span');
                text.textContent = planned.detached
                    ? t('Détaché du tracé prévu « ${name} ».', { name: planned.name || t('Tracé prévu') })
                    : t('Ce trajet suit le tracé prévu « ${name} ».', { name: planned.name || t('Tracé prévu') });
                const plannedToggle = planned.detached
                    ? button('btn btn-link btn-sm p-0 parcours-leg-planned-follow', 'ti-link',
                        t('Faire suivre le tracé prévu à ce trajet'), { text: t('Suivre le tracé prévu') })
                    : button('btn btn-link btn-sm p-0 parcours-leg-planned-detach', 'ti-x',
                        t('Ne plus faire suivre le tracé prévu à ce trajet'), { text: t('Détacher du tracé') });
                plannedToggle.disabled = deps.adjustmentsLocked();
                plannedToggle.addEventListener('click', () => {
                    editLegKey = null;
                    deps.saveOverrides([{ key: legOverrideKey(from.key, to.key), plannedOff: planned.detached ? null : true }]);
                });
                line.append(text, plannedToggle);
                viaBox.append(line);
            }
            if (path) viaBox.textContent = t('Ce trajet suit la trace GPS.');
            else if (!onPlanned) {
                const hint = document.createElement('div');
                hint.textContent = t('Faites glisser son tracé sur la carte pour le faire passer par un point, ou dessinez-le.');
                const actions = document.createElement('div');
                actions.className = 'd-flex gap-3 flex-wrap';
                // Tracé à la main : clics sur la carte, du départ à l'arrivée
                // (parcours_plan.mjs › startLegDraw).
                const draw = button('btn btn-link btn-sm p-0 parcours-leg-draw', 'ti-pencil',
                    t('Dessiner ce trajet à la main sur la carte'), { text: t('Dessiner le trajet') });
                draw.disabled = deps.adjustmentsLocked();
                draw.addEventListener('click', () => {
                    editLegKey = null;
                    render();
                    deps.startLegDraw?.(from.key, to.key);
                });
                actions.append(draw);
                if (via) {
                    const clear = button('btn btn-link btn-sm p-0 parcours-leg-via-clear', 'ti-eraser',
                        t('Effacer les points de passage'), { text: t('Effacer les points de passage') });
                    clear.disabled = deps.adjustmentsLocked();
                    clear.addEventListener('click', () => {
                        editLegKey = null;
                        deps.saveOverrides([{ key: legOverrideKey(from.key, to.key), via: null }]);
                    });
                    actions.append(clear);
                }
                viaBox.append(hint, actions);
            }
            details.push(viaBox);
            return details;
        };

        bindLegToggle(item, toggle, pairKey, buildLegDetails);
        // « Masquer les trajets courts » : la ligne reste dans le DOM avec
        // ses dataset, simplement masquée — même patron que les boucles
        // repliées. Un power trail n'encombre plus la liste d'une ligne
        // « à pied · 0,1 km · 1 min » entre chaque cache ; tout trajet
        // sortant de la routine (mode inhabituel ou imposé, trace, tracé
        // prévu, points de passage, état de routage) reste visible.
        if (hideShortLegsEnabled()
            && isRoutineShortLeg({ km, mode, softMode, forced, path, planned, via, routeState })) {
            // La cause du masquage reste lisible pour le dépliage en place
            // d'une boucle : il ne doit pas révéler ces lignes (voir
            // syncLoopCollapsedInPlace).
            item.dataset.shortLegHidden = 'true';
            item.hidden = true;
        }
        return item;
    }

    // Mode imposé d'un trajet (null : automatique). Un ancien ajustement posé
    // sur l'étape de départ (avant le 2026-12-02) est converti en ajustement
    // du segment dans le même envoi.
    function saveLegMode(from, to, mode, current) {
        const legacy = overridesMap().get(from.key)?.legMode;
        if (mode === current && !legacy) {
            render();
            return;
        }
        const patches = [{ key: legOverrideKey(from.key, to.key), legMode: mode }];
        if (legacy) patches.push({ key: from.key, legMode: null });
        deps.saveOverrides(patches);
    }

    function renderExcludedRow(stop) {
        const item = document.createElement('li');
        item.className = 'parcours-stop is-excluded d-flex align-items-center gap-2 py-1';
        item.dataset.stopKey = stop.key;
        if (stop.placeId != null) item.dataset.placeId = stop.placeId;
        const label = document.createElement('div');
        label.className = 'flex-grow-1 min-w-0 text-muted';
        const name = document.createElement('div');
        name.className = 'text-truncate text-decoration-line-through';
        name.textContent = stopLabel(stop);
        const detail = document.createElement('div');
        detail.className = 'small';
        detail.textContent = t('exclue du parcours');
        label.append(name, detail);
        const restore = button('btn btn-sm btn-outline-secondary parcours-stop-restore', 'ti-arrow-back-up',
            t('Réintégrer'), { text: t('Réintégrer') });
        restore.addEventListener('click', () => deps.saveOverrides([{ key: stop.key, excluded: false }]));
        item.append(label, restore);
        return [item];
    }

    // Panneau d'ajustement d'une étape : heure épinglée, journée, exclusion ;
    // pour un lieu ou une base, son heure et sa suppression.
    function renderEditPanel(stop, day) {
        const { ordered } = s();
        const panel = document.createElement('li');
        panel.className = 'parcours-stop-edit card card-body py-2 px-3 mb-2';
        panel.dataset.editKey = stop.key;
        // Le halo suit le focus ou la souris jusque dans le panneau.
        panel.addEventListener('mouseenter', () => deps.setHoveredStop(stop));
        panel.addEventListener('mouseleave', () => deps.setHoveredStop(null));
        panel.addEventListener('focusin', () => deps.setHoveredStop(stop));
        panel.addEventListener('focusout', (event) => {
            if (!panel.contains(event.relatedTarget)) deps.setHoveredStop(null);
        });
        const place = deps.placeOf(stop);

        // Fiche de la cache sur geocaching.com. Pas dans la ligne : son texte
        // est un bouton (pas de lien dedans), et ses actions superposées,
        // élargies, couvriraient le texte des lignes courtes.
        const gcLink = gcCacheLink(stop, {
            className: 'small parcours-edit-gc',
            text: t('Voir ${code} sur geocaching.com', { code: stop.code }),
            icon: 'ti-external-link me-1',
        });
        if (gcLink) {
            const gcRow = document.createElement('div');
            gcRow.className = 'mb-2';
            gcRow.append(gcLink);
            panel.append(gcRow);
        }

        if (!isDerivedStop(stop)) {
            const row = document.createElement('div');
            row.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const label = document.createElement('label');
            label.className = 'small';
            label.textContent = t('Heure');
            const input = document.createElement('input');
            input.type = 'time';
            input.className = 'form-control form-control-sm w-auto parcours-edit-time';
            const pinned = deps.pinnedTimeOf(stop);
            input.value = pinned || minutesToTime(stop.arrivalMin);
            label.htmlFor = input.id = `parcoursEditTime-${stop.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            const pin = button('btn btn-sm btn-outline-primary parcours-edit-pin', 'ti-pin', t('Épingler cette heure'),
                { text: t('Épingler') });
            pin.addEventListener('click', () => deps.pinStopTime(stop, input.value));
            // Entrée dans le champ = clic « Épingler », comme dans la bulle
            // de la carte et pour les champs Nom et Code GC du panneau.
            input.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') pin.click();
            });
            row.append(label, input, pin);
            if (pinned) {
                const unpin = button('btn btn-sm btn-link parcours-edit-unpin', 'ti-x', t('Retirer l’heure épinglée'),
                    { text: t('Retirer') });
                unpin.addEventListener('click', () => deps.pinStopTime(stop, null));
                row.append(unpin);
            }
            // Heure estimée (« ≈ ») : la provenance, retirée du détail des
            // lignes, s'explique ici — là où l'utilisateur peut l'épingler.
            if (stop.confidence !== CONFIDENCE_ANCHORED) {
                const reason = reasonLabel(stop.reason);
                if (reason) {
                    const hint = document.createElement('span');
                    hint.className = 'small text-muted parcours-edit-reason';
                    hint.textContent = reason;
                    row.append(hint);
                }
            }
            panel.append(row);

            // Durée de visite : vide = durée estimée du type de l'étape ; les
            // heures des étapes suivantes suivent la durée imposée.
            const visitRow = document.createElement('div');
            visitRow.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const visitLabel = document.createElement('label');
            visitLabel.className = 'small';
            visitLabel.textContent = t('Durée de visite');
            const visitInput = document.createElement('input');
            visitInput.type = 'number';
            visitInput.min = '0';
            visitInput.max = '720';
            visitInput.step = '5';
            visitInput.placeholder = t('${n} min', { n: visitMinutes(stop) });
            visitInput.className = 'form-control form-control-sm parcours-edit-visit';
            visitInput.style.width = '5.5rem';
            const visitOverride = deps.overrideOf(stop.key)?.visitMin;
            visitInput.value = Number.isFinite(visitOverride) ? visitOverride : '';
            visitLabel.htmlFor = visitInput.id = `parcoursEditVisit-${stop.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            const visitHint = document.createElement('span');
            visitHint.className = 'small text-muted';
            visitHint.textContent = t('min');
            visitInput.addEventListener('change', () => {
                const value = visitInput.value === '' ? null : Math.max(0, Math.min(720, Math.round(Number(visitInput.value) || 0)));
                // La suppression de l'input pendant le re-rendu relance change
                // sur blur : ignorer la valeur déjà appliquée.
                if (value === (deps.overrideOf(stop.key)?.visitMin ?? null)) return;
                deps.saveOverrides([{ key: stop.key, visitMin: value }]);
            });
            visitRow.append(visitLabel, visitInput, visitHint);
            panel.append(visitRow);
        }

        if (isCountedStop(stop) && ordered.days.length > 1) {
            const row = document.createElement('div');
            row.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const label = document.createElement('label');
            label.className = 'small';
            label.textContent = t('Journée');
            const select = document.createElement('select');
            select.className = 'form-select form-select-sm w-auto parcours-edit-day';
            label.htmlFor = select.id = `parcoursEditDay-${stop.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            for (const option of ordered.days) {
                const opt = document.createElement('option');
                opt.value = option.date;
                opt.textContent = formatDay(option.date, { weekday: 'short', day: 'numeric', month: 'short' });
                opt.selected = option.date === day.date;
                select.append(opt);
            }
            select.addEventListener('change', () => {
                // Géocache ajoutée à la main : la journée est celle de son
                // lieu (son rang dans l'ancienne journée tombe) — rang et
                // date du lieu forment un seul Annuler (entrée composite).
                if (place) {
                    const placeEdits = (place.date ?? null) !== select.value
                        ? [{ id: place.id, fields: { date: place.date ?? null } }]
                        : null;
                    deps.updatePlace(place.id, { date: select.value }, { record: false });
                    const patches = deps.overrideOf(stop.key)?.rank != null ? [{ key: stop.key, rank: null }] : [];
                    deps.saveOverrides(patches, { placeEdits });
                    return;
                }
                // Retour à la journée d'origine : l'ajustement disparaît.
                const original = stop.movedFrom || day.date;
                deps.saveOverrides([{ key: stop.key, day: select.value === original ? null : select.value, rank: null }]);
            });
            row.append(label, select);
            panel.append(row);
        }

        if (place) {
            // Nom : enregistré à l'Entrée, à la sortie du champ ou au bouton.
            const nameRow = document.createElement('div');
            nameRow.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const nameLabel = document.createElement('label');
            nameLabel.className = 'small';
            nameLabel.textContent = t('Nom');
            const nameInput = document.createElement('input');
            nameInput.type = 'text';
            nameInput.maxLength = 80;
            nameInput.className = 'form-control form-control-sm w-auto parcours-edit-place-name';
            nameInput.value = place.name || '';
            nameLabel.htmlFor = nameInput.id = `parcoursEditPlaceName-${place.id}`;
            let applied = place.name || '';
            const saveName = () => {
                const name = nameInput.value.trim();
                // La suppression de l'input pendant le re-rendu relance
                // change sur blur : ignorer la valeur déjà appliquée.
                if (name === applied) return;
                applied = name;
                deps.updatePlace(place.id, { name });
            };
            nameInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') saveName(); });
            nameInput.addEventListener('change', saveName);
            const rename = button('btn btn-sm btn-outline-primary parcours-edit-place-rename', 'ti-check',
                t('Renommer'), { text: t('Renommer') });
            rename.addEventListener('click', saveName);
            nameRow.append(nameLabel, nameInput, rename);
            panel.append(nameRow);
            if (place.kind === KIND_CACHE) panel.append(renderManualCacheFields(place));
            // Coordonnées : la position du lieu, éditable comme dans le
            // formulaire de création (décimales ou « N 48° 51.502 E 002°
            // 17.669 »), à l'Entrée ou à la sortie du champ. Illisibles, le
            // champ est marqué et rien n'est écrit ; vidé, il ne retire
            // jamais la position.
            const coordsRow = document.createElement('div');
            coordsRow.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const coordsLabel = document.createElement('label');
            coordsLabel.className = 'small';
            coordsLabel.textContent = t('Coordonnées');
            const coordsInput = document.createElement('input');
            coordsInput.type = 'text';
            coordsInput.spellcheck = false;
            coordsInput.autocomplete = 'off';
            coordsInput.className = 'form-control form-control-sm parcours-edit-place-coords';
            coordsInput.placeholder = t('48.85837, 2.29448 ou N 48° 51.502 E 002° 17.669');
            const hasPosition = Number.isFinite(place.lat) && Number.isFinite(place.lon);
            coordsInput.value = hasPosition ? formatLatLon(place) : '';
            coordsLabel.htmlFor = coordsInput.id = `parcoursEditPlaceCoords-${place.id}`;
            // Position déjà enregistrée, à la précision d'affichage du champ
            // (5 décimales) : la suppression de l'input pendant le re-rendu
            // relance change sur blur — ignorer la valeur déjà appliquée.
            let appliedCoords = hasPosition ? formatLatLon(place) : null;
            const saveCoords = () => {
                const text = coordsInput.value.trim();
                if (!text) {
                    coordsInput.classList.remove('is-invalid');
                    return;
                }
                const parsed = parseLatLon(text);
                if (!parsed) {
                    coordsInput.classList.add('is-invalid');
                    return;
                }
                coordsInput.classList.remove('is-invalid');
                const formatted = formatLatLon(parsed);
                if (formatted === appliedCoords) return;
                appliedCoords = formatted;
                deps.updatePlace(place.id, { lat: parsed.lat, lon: parsed.lon });
            };
            coordsInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') saveCoords(); });
            coordsInput.addEventListener('change', saveCoords);
            coordsRow.append(coordsLabel, coordsInput);
            panel.append(coordsRow);
        }
        if (place && place.kind !== KIND_CACHE) {
            // Type et journée : un lieu est rattaché à une journée, une base peut
            // valoir pour toutes.
            const metaRow = document.createElement('div');
            metaRow.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const kindLabel = document.createElement('label');
            kindLabel.className = 'small';
            kindLabel.textContent = t('Type');
            const kindSelect = document.createElement('select');
            kindSelect.className = 'form-select form-select-sm w-auto parcours-edit-place-kind';
            kindLabel.htmlFor = kindSelect.id = `parcoursEditPlaceKind-${place.id}`;
            for (const [value, text] of [[KIND_PLACE, t('Lieu')], [KIND_BASE, t('Base')]]) {
                const opt = document.createElement('option');
                opt.value = value;
                opt.textContent = text;
                kindSelect.append(opt);
            }
            kindSelect.value = place.kind;
            kindSelect.addEventListener('change', () => {
                const patch = { kind: kindSelect.value };
                // Une base de toutes les journées n'a pas de date : un lieu en
                // exige une — celle du jour où elle s'affichait.
                if (patch.kind === KIND_PLACE && !place.date) patch.date = day.date;
                deps.updatePlace(place.id, patch);
            });
            const dayLabel = document.createElement('label');
            dayLabel.className = 'small';
            dayLabel.textContent = t('Journée');
            const daySelect = document.createElement('select');
            daySelect.className = 'form-select form-select-sm w-auto parcours-edit-place-day';
            dayLabel.htmlFor = daySelect.id = `parcoursEditPlaceDay-${place.id}`;
            const all = document.createElement('option');
            all.value = '';
            all.textContent = t('Toutes les journées');
            all.disabled = place.kind !== KIND_BASE;
            all.hidden = place.kind !== KIND_BASE;
            daySelect.append(all);
            for (const option of ordered.days) {
                const opt = document.createElement('option');
                opt.value = option.date;
                opt.textContent = formatDay(option.date, { weekday: 'short', day: 'numeric', month: 'short' });
                daySelect.append(opt);
            }
            daySelect.value = place.date || '';
            daySelect.addEventListener('change', () => {
                const date = daySelect.value || null;
                const patch = { date };
                // Une base de plage ne peut pas finir avant son nouveau
                // début, ni garder une fin sans début (« toutes les journées ») :
                // dans ces deux cas, la fin tombe avec le changement de journée.
                // Sinon la fin choisie reste telle quelle.
                if (place.kind === KIND_BASE && place.endDate && (!date || place.endDate < date)) patch.endDate = null;
                deps.updatePlace(place.id, patch);
            });
            metaRow.append(kindLabel, kindSelect, dayLabel, daySelect);
            // Rôle d'une base : départ et retour, ou une seule extrémité — partir
            // d'un hôtel, dormir ailleurs.
            if (place.kind === KIND_BASE) {
                // Fin de plage d'une base datée seulement : une base de
                // toutes les journées n'a pas de début de plage, le contrôle
                // y serait incohérent par construction.
                if (place.date) {
                    const endLabel = document.createElement('label');
                    endLabel.className = 'small';
                    endLabel.textContent = t('Jusqu’au');
                    const endSelect = document.createElement('select');
                    endSelect.className = 'form-select form-select-sm w-auto parcours-edit-place-end-day';
                    endLabel.htmlFor = endSelect.id = `parcoursEditPlaceEndDay-${place.id}`;
                    const single = document.createElement('option');
                    single.value = '';
                    single.textContent = t('Cette journée seulement');
                    endSelect.append(single);
                    for (const option of ordered.days.filter((d) => d.date >= place.date)) {
                        const opt = document.createElement('option');
                        opt.value = option.date;
                        opt.textContent = formatDay(option.date, { weekday: 'short', day: 'numeric', month: 'short' });
                        endSelect.append(opt);
                    }
                    endSelect.value = place.endDate || '';
                    endSelect.addEventListener('change', () => {
                        // Choisir le jour du début revient à « cette journée
                        // seulement » : le serveur normalise une fin égale au
                        // début à null — l'envoyer directement évite une entrée
                        // d'historique sans effet.
                        const endDate = !endSelect.value || endSelect.value === place.date ? null : endSelect.value;
                        deps.updatePlace(place.id, { endDate });
                    });
                    metaRow.append(endLabel, endSelect);
                }
                const roleLabel = document.createElement('label');
                roleLabel.className = 'small';
                roleLabel.textContent = t('Rôle');
                const roleSelect = document.createElement('select');
                roleSelect.className = 'form-select form-select-sm w-auto parcours-edit-place-role';
                roleLabel.htmlFor = roleSelect.id = `parcoursEditPlaceRole-${place.id}`;
                for (const [value, text] of [['both', t('Départ et retour')],
                        ['start', t('Départ seulement')], ['end', t('Arrivée seulement')]]) {
                    const opt = document.createElement('option');
                    opt.value = value;
                    opt.textContent = text;
                    roleSelect.append(opt);
                }
                roleSelect.value = ['start', 'end'].includes(place.role) ? place.role : 'both';
                roleSelect.addEventListener('change', () => deps.updatePlace(place.id, { role: roleSelect.value }));
                metaRow.append(roleLabel, roleSelect);
            }
            // Catégorie d'affichage : icône dans la liste et sur la carte ; le
            // comportement reste celui du type.
            const catLabel = document.createElement('label');
            catLabel.className = 'small';
            catLabel.textContent = t('Catégorie');
            const catSelect = document.createElement('select');
            catSelect.className = 'form-select form-select-sm w-auto parcours-edit-place-category';
            catLabel.htmlFor = catSelect.id = `parcoursEditPlaceCategory-${place.id}`;
            for (const value of deps.placeCategories) {
                const opt = document.createElement('option');
                opt.value = value;
                opt.textContent = categoryOptionLabel(value);
                catSelect.append(opt);
            }
            catSelect.value = deps.placeCategories.includes(place.category) ? place.category : 'other';
            catSelect.addEventListener('change', () => deps.updatePlace(place.id, { category: catSelect.value }));
            metaRow.append(catLabel, catSelect);
            panel.append(metaRow);
            // Icône libre pour la catégorie « custom ».
            if (place.category === 'custom') {
                const picker = document.createElement('div');
                picker.className = 'parcours-icon-picker mb-2';
                const selected = /^ti-[a-z0-9-]+$/.test(place.icon || '') ? place.icon : deps.customIcons[0];
                deps.buildIconPicker(picker, selected, (cls) => deps.updatePlace(place.id, { icon: cls }));
                panel.append(picker);
            }
        }

        const actions = document.createElement('div');
        actions.className = 'd-flex gap-2 flex-wrap';
        const locate = button('btn btn-sm btn-outline-secondary parcours-edit-locate', 'ti-focus-2',
            t('Voir sur la carte'), { text: t('Voir sur la carte') });
        locate.addEventListener('click', () => {
            const map = deps.getMap();
            if (!map) return;
            map.getView().animate({
                center: ol.proj.fromLonLat([stop.lon, stop.lat]),
                zoom: Math.max(map.getView().getZoom() || 0, 15),
                duration: 300,
            });
        });
        actions.append(locate);
        if (place) {
            const move = button('btn btn-sm btn-outline-secondary parcours-edit-place-move', 'ti-map-pin',
                t('Déplacer sur la carte'), { text: t('Déplacer sur la carte') });
            move.addEventListener('click', () => deps.startPlaceMove(place));
            actions.append(move);
        }
        // Boucle explicite : associer cette étape (seule) à un parking.
        if (isCountedStop(stop)) {
            const loop = button('btn btn-sm btn-outline-secondary parcours-edit-loop', 'ti-parking',
                t('Associer à un parking…'), { text: t('Associer à un parking…') });
            loop.disabled = deps.adjustmentsLocked();
            loop.addEventListener('click', () => deps.openLoopPanel?.([{ stop, day }]));
            actions.append(loop);
        }
        if (isCountedStop(stop) && !place) {
            const exclude = button('btn btn-sm btn-outline-danger parcours-edit-exclude', 'ti-eye-off',
                t('Exclure du parcours'), {
                    title: t('Exclure du parcours (Suppr)'),
                    text: t('Exclure du parcours'),
                });
            exclude.addEventListener('click', () => deps.excludeStop(stop));
            actions.append(exclude);
        } else if (place) {
            const label = place.kind === KIND_BASE ? t('Supprimer la base')
                : place.kind === KIND_CACHE ? t('Supprimer la géocache') : t('Supprimer le lieu');
            const remove = button('btn btn-sm btn-outline-danger parcours-edit-delete-place', 'ti-trash',
                label, { text: label });
            remove.addEventListener('click', () => {
                editKey = null;
                deps.deletePlace(place.id);
            });
            actions.append(remove);
        }
        panel.append(actions);
        return panel;
    }

    // Géocache ajoutée à la main : code GC et type de cache, enregistrés au
    // changement. Un code refusé par le serveur est signalé par un toast et
    // le panneau se redessine avec la valeur gardée.
    function renderManualCacheFields(place) {
        const row = document.createElement('div');
        row.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
        const codeLabel = document.createElement('label');
        codeLabel.className = 'small';
        codeLabel.textContent = t('Code GC');
        const codeInput = document.createElement('input');
        codeInput.type = 'text';
        codeInput.maxLength = 10;
        codeInput.spellcheck = false;
        codeInput.className = 'form-control form-control-sm text-uppercase parcours-edit-cache-code';
        codeInput.style.width = '7.5rem';
        codeInput.placeholder = 'GC…';
        codeInput.value = place.code || '';
        codeLabel.htmlFor = codeInput.id = `parcoursEditCacheCode-${place.id}`;
        let applied = place.code || '';
        const saveCode = () => {
            const code = codeInput.value.trim().toUpperCase();
            if (code === applied) return;
            applied = code;
            deps.updatePlace(place.id, { code: code || null });
        };
        codeInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') saveCode(); });
        codeInput.addEventListener('change', saveCode);
        const typeLabel = document.createElement('label');
        typeLabel.className = 'small';
        typeLabel.textContent = t('Type de cache');
        const typeSelect = document.createElement('select');
        typeSelect.className = 'form-select form-select-sm w-auto parcours-edit-cache-type';
        typeLabel.htmlFor = typeSelect.id = `parcoursEditCacheType-${place.id}`;
        const types = [...MANUAL_CACHE_TYPES];
        if (place.cacheType && !types.includes(place.cacheType)) types.push(place.cacheType);
        for (const type of types) {
            const opt = document.createElement('option');
            opt.value = type;
            opt.textContent = type;
            typeSelect.append(opt);
        }
        typeSelect.value = place.cacheType || types[0];
        typeSelect.addEventListener('change', () => deps.updatePlace(place.id, { cacheType: typeSelect.value }));
        row.append(codeLabel, codeInput, typeLabel, typeSelect);
        return row;
    }

    // Panneau d'ajustement d'une étape ouvert dans la liste (onglet Données).
    function openDetails(key) {
        editKey = key;
        expandDayOf(key);
        render();
        deps.showDataTab();
        el('parcoursStops')?.querySelector(`[data-edit-key="${CSS.escape(key)}"]`)
            ?.scrollIntoView({ block: 'nearest' });
    }

    // Étape en cours de lecture (null : lecture finie) : sa ligne est marquée
    // et amenée en vue — sans reconstruire la liste, appelé à chaque
    // changement d'étape. Une journée repliée reste repliée (ligne masquée,
    // rien à faire défiler).
    function markPlaying(key) {
        // Départ et fin de lecture passent par ce crochet même quand l'étape
        // affichée ne change pas : c'est le signal qui grise/dégrise les
        // inversions sans reconstruire la liste.
        syncReverseButtonsDisabled();
        if (key === playingKey) return;
        playingKey = key;
        const box = el('parcoursStops');
        if (!box) return;
        for (const row of box.querySelectorAll('.parcours-stop.is-playing')) row.classList.remove('is-playing');
        if (key === null) return;
        const row = box.querySelector(`.parcours-stop[data-stop-key="${CSS.escape(key)}"]`);
        if (!row) return;
        row.classList.add('is-playing');
        row.scrollIntoView({ block: 'nearest' });
    }

    // Étape cliquée sur la carte (null : bulle fermée) : sa ligne est mise en
    // avant — toutes celles d'une base, dessinée une fois sur la carte. Une
    // ligne repliée passe la main à ce qui la représente : la tête de sa
    // boucle, ou l'en-tête de sa journée. Amenée en vue seulement si la
    // liste est affichée (onglet Données, vue « Étapes » du panneau étroit) :
    // ailleurs, la mise en avant attend qu'on y revienne.
    function markPicked(stop) {
        pickedStop = stop ? { key: stop.key, placeId: stop.placeId ?? null } : null;
        applyPicked(true);
    }

    function applyPicked(reveal = false) {
        const box = el('parcoursStops');
        if (!box) return;
        for (const node of box.querySelectorAll('.is-map-picked')) {
            node.classList.remove('is-map-picked', 'is-pick-flash');
        }
        if (!pickedStop) return;
        const { key, placeId } = pickedStop;
        const targets = [];
        for (const row of box.querySelectorAll('.parcours-stop')) {
            if (row.dataset.stopKey !== key && (placeId == null || row.dataset.placeId !== String(placeId))) continue;
            const day = row.closest('.parcours-day');
            let target = row;
            if (day?.classList.contains('is-collapsed')) target = day.firstElementChild;
            else if (row.hidden && row.dataset.loopKey) {
                target = box.querySelector(
                    `.parcours-stop.is-loop-head[data-loop-key="${CSS.escape(row.dataset.loopKey)}"]`);
            } else if (row.hidden) target = null;
            if (target && !targets.includes(target)) targets.push(target);
        }
        for (const node of targets) {
            node.classList.add('is-map-picked');
            if (reveal) {
                // Relancée même sur la ligne déjà mise en avant (second clic).
                void node.offsetWidth;
                node.classList.add('is-pick-flash');
            }
        }
        const shown = box.checkVisibility ? box.checkVisibility() : box.offsetParent !== null;
        if (reveal && shown && targets[0]) targets[0].scrollIntoView({ block: 'nearest' });
    }

    // Parcours changé ou fermé : rien de la liste précédente ne se reporte.
    function reset() {
        editKey = null;
        editLegKey = null;
        playingKey = null;
        pickedStop = null;
        selectedKeys.clear();
        selectAnchor = null;
        touchSelectMode = false;
        suppressTouchClick = null;
        touchClick = null;
        cancelTouchPress();
        publishSelection();
        collapsedDays.clear();
        cancelDrag();
        filterText = '';
        const input = el('parcoursStopsSearch');
        if (input) input.value = '';
    }

    // « Tout plier / Tout déplier » : bascule puis reconstruction de la liste.
    function toggleCollapseAll() {
        const days = s().ordered?.days || [];
        const allCollapsed = days.length > 0 && days.every((d) => collapsedDays.has(d.date));
        collapsedDays = allCollapsed ? new Set() : new Set(days.map((d) => d.date));
        render();
    }

    // Météo reçue, corrigée ou coupée : textes des journées et pastilles des
    // étapes remplacés en place, sans rebâtir la liste (elle peut compter des
    // milliers de lignes — un canevas n'est repeint que si sa valeur change).
    function refreshWeather() {
        const box = el('parcoursStops');
        if (!box) return;
        for (const section of box.querySelectorAll('.parcours-day')) {
            const dayWeather = section.querySelector('.parcours-day-weather');
            if (dayWeather) fillDayWeather(dayWeather, deps.weatherOfDay?.(section.dataset.date));
        }
        for (const row of box.querySelectorAll('.parcours-stop[data-stop-key]')) {
            const pastille = row.querySelector('.parcours-stop-weather');
            if (pastille) fillStopWeather(pastille, deps.weatherOfStop?.(row.dataset.stopKey));
        }
    }

    return {
        render,
        refreshWeather,
        openDetails,
        reset,
        toggleCollapseAll,
        markPlaying,
        playingKey: () => playingKey,
        markPicked,
        pickedKey: () => pickedStop?.key ?? null,
        setEditKey: (key) => { editKey = key; },
        getEditKey: () => editKey,
        selectAll,
        clearSelection,
        selectedKeys: () => selectedEntries().map(({ stop }) => stop.key),
        parkingsByDate: dayParkings,
    };
}
