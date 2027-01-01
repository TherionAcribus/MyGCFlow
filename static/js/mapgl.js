// TODO EN COURS -> Reprendre le nombre de Frame pas seconde et toute la chaine + Synchro Filtre et affichage dans Menu Animation. C'est peut être ça qui déconne

// TODO Afficher le contenu de la Session : stats, liste des caches, matrice (v3) Chargement dynamique au chargment de l'onglet

// EN COURS -> CREATION DES DATEPICKERS. POur l'instant initialisés au démarrage avec des dates au pif. Réécrire JS pour mettre date début + fin 
// + Voir si possible d'ajouter des infos sur nbre cache par date 
// + coloration de la période ou il y a des caches ?

// TODO MODAL au premier affichage pour langue et connexion.

// TODO Traduction
// TODO Refresh page apres changement de langue + avertissement

// TODO BDD:
// Tester les fichiers GPX issus d'autres sources (GSAK, ProjectGC...)

// TODO Ajouter les autres filtres (Pays, Region, Poseur, Attributs)
// TODO COloration selon autre critères que le type (T, D, size) (v2)
// TODO Permettre afficher images à la place des cercles (icones officielles) (V2)
// TODO Permettre d'afficher des images à la places des flash (avec icones officielles) (V2)

// Possibilité d'utiliser des icones:
// https://openlayers.org/en/v8.1.0/examples/icon-sprite-webgl.html

// TODO Lors d'un refresh ou redémarrage de l'application demander si réinit ou si utilise les données du localstorage (si existe) ou utilisation cookies ?
// TODO Gestion des préférences

// CARTES
// TODO Création de différents profils pour les cartes vectorielles (V2)
// TODO Pour Stamen Toner, il est à priori possible d'avoir 3 types de layers avec ou non route / labels et possibilité choisir police labels (V2)
// TODO Watercolor, on peut ajouter labels
// TODO Vectorielle, il y a des version avec regions

// stockage des infos dans cookies au lieu localstorage ? Laissez le choix ?

// TODO Gerer les arret / pause chargement pour Enregistrement

// TODO GEstion Traduction

// TODO Menu point : désactiver/réactiver ce qui n'est pas utilisable

// FRAMES (TItre, infos)
// TODO Faire input pour les différentes option et rendre css optionnel (v2)
// TODO AJouter colorisation syntaxique pour le css (V2)
// TODO Ajouter une image (V2)
// TODO Nombre de caches du jour avec un chiffre qui grossi (+ gradient couleur) (V2)
// TODO Raccourci clavier pour valider css
// TODO Permettre de choisir le format de la date pour tout le programme (Frame, pickers...)

// POINTS 
// TODO GEstion des anneaux
// WEBGL AVec style standard peut être plus rapide. A tester 
// Taille relative ou absolue
// remettre pas de bordures

// TODO Fusionner les deux fonctions tout en bas.
// Mettre le switch dans la bonne position
// Aller lire le json s'il existe au lieu de recharger le fichier

// TODO Juste une capture d'une image (a Faire affichage carte avec choix d'une date précise)

// TODO Forcer la taille de la carte (V2)

// TODO Check nouvelle version -> Autoriser ou non (connexion serveur)


import * as pkg from './index.js';
import { CONFIG } from './init.js';
import {
    automaticEndHoldMs,
    buildImageTimingPlan,
    clampPlaybackRate,
    framesForDay,
    inclusiveDayCount,
    serverNormalizationFactor,
    splitCameraBudget,
} from './video_timing.mjs';
import {
    browserRecorderMimeType,
    DEFAULT_RECORDER_MIME,
    normalizeRecordingBitrateMbps,
    normalizeRecordingFps,
    recorderMimeLabel,
} from './recording_settings.mjs';
import { createMapDirtyTracker } from './map_dirty.mjs';
// Fonds de carte extraits dans basemaps.js. `olMap` est importé sous le nom
// `map` : c'est une liaison vivante d'ES modules, donc l'affectation faite par
// createMap() côté basemaps.js est visible ici sans accesseur.
import { olMap as map, prefetchBasemapTiles, resetTileErrorCount, warnIfTileErrors, drawBasemapAttribution } from './basemaps.js';
import { perfMetrics, recordingPerformanceMonitor, resetPerfMetrics } from './recording_perf.js';
import {
    awaitAllUploads,
    awaitUploadSlot,
    enqueueImageUpload,
    resetUploadQueue,
} from './upload_queue.js';
import {
    setBackgroundAudioBlocked,
    startBackgroundMusicIfAny,
    pauseBackgroundMusic,
    resumeBackgroundMusic,
    stopBackgroundMusic,
} from './background_audio.js';
import {
    fixWebmFinalDuration,
    muxRecordedVideoWithAudio,
    normalizeRecordedVideoSpeed,
} from './video_postprocess.js';
import {
    addOverlaysToCanvas,
    buildOverlayCache,
    getOverlayCacheRevision,
    getOverlayTextContent,
} from './overlay_canvas.js';
import { buildOwnerRingStyle, buildPointStyle } from './point_webgl_style.js';
import { buildDnfRingStyle } from './dnf_point_style.mjs';
import { DNF_NOT_VANISHING } from './point_decorators.mjs';
import { createAppearClock, POINT_APPEAR_MS, STATIC_APPEAR } from './point_appear.mjs';
import { EVO_FILTER, EVO_STATIC_FROM, POINT_DISAPPEAR_MS } from './evolution_style.mjs';
import { isLifecyclePage, isParcoursPage, isPosesPage } from './app_mode.mjs';
import { buildPosesActivityStyle, POSES_ACTIVITY_FILTER } from './poses_point_style.mjs';
import { posesEffectsAnimate } from './poses_effects.mjs';
import { normalizePosesNames } from './poses_names.mjs';
import { effectiveNameDurationMs } from './names_density.mjs';
import {
    clearNameLabels,
    createNameLabels,
    drawNameLabels,
    nameLabelsSnapshot,
    spawnNameLabels,
} from './name_labels.mjs';
import { lifecycleEngine, mapHooks } from './lifecycle_engine.mjs';
import { curveSteps, globeProjector } from './globe_projection.mjs';
import { CAPTURE_IMAGE_QUALITY, CAPTURE_IMAGE_TYPE } from './capture_image_format.mjs';
import { captureRatioFor } from './capture_resolution.mjs';
import { normalizeColorFidelity } from './color_fidelity.mjs';
import {
    buildCameraTrack,
    CAMERA_JOURNEY_EXTRA_FRAMES,
    cameraTrackStateAt,
    fitCameraTrackDayMs,
    alignWorldExtent,
    clampToExtent,
    createCameraJourney,
    createCameraPacing,
    createReturnJourney,
    INTENSE_EXTRA_ZOOM_OUT,
    LONG_TRAVEL_THRESHOLD_PX,
    MIN_CRUISE_ZOOM,
    nearestWorldX,
    normalizeCameraDynamism,
    normalizeWorldX,
    preferredHomeTarget,
    pacedDayMs,
    resolveCameraFollowMode,
    sampleCameraJourney,
    shouldMoveCamera,
    simulateCameraJourneys,
    smoothingFactor,
    stepCenter,
    summarizeCameraFocus,
    summarizeWorldCoordinates,
    trailCameraZoomTarget,
    zoomForExtent,
} from './camera_follow.mjs';
import { dateToDayNumber, dayNumberToDate, isoToDayNumber } from './evolution_timeline.mjs';
import { countDaysUpTo } from './timeline_model.mjs';
import { compactBySteps, stepIndexOfDay, stepsShownForDays } from './day_steps.mjs';
import { dnfRevisitBetween, dnfSameDayResolved, dnfVisibleAt, dnfVisibleStatic, dnfVisitsByDay } from './dnf_model.mjs';
import { ownerFlashBetween, ownerStateAt, ownerVisibleAt, ownerVisitsByDay } from './owner_model.mjs';
import { OWNER_FLASH_KINDS, resolveOwnerFlash } from './event_flash.mjs';
import {
    buildTrailPath,
    buildTrailRoute,
    composeTransform,
    lengthAtDay,
    nextDayIndex,
    normalizeTrailOptions,
    opacityBucket,
    penLengthAt,
    pointAtLength,
    scheduleStroke,
    SEGMENT_HIDDEN,
    SEGMENT_JUMP_DASHED,
    SEGMENT_NORMAL,
    splitTrailRuns,
    timeOfDaySeconds,
    TRAIL_DEFAULTS,
    trailOpacity,
    visibleVertexRange,
} from './travel_trail.mjs';
import { flashStyleAt } from './flash_styles.js';
import { liveFlashStep } from './flash_style_cache.mjs';
import { IMPULSE_MAX_STAGGER_MS, staggerDelayFrames, staggerDelayMs } from './flash_impulse.mjs';
import { COUNTER_ANIMATION_MS, createCountAnimator } from './overlay_counter.mjs';
import { renderInfosTemplate } from './infos_template.mjs';
import { fetchWithTimeout, FETCH_TIMEOUTS } from './fetch_with_timeout.mjs';
import { pollTaskStatus as pollTaskStatusShared } from './task_poll.mjs';
import { includedMusicFile, musicTrack } from './music_track.js';
import { createPausableTimeout } from './pausable_timer.mjs';
import { createVideoStream } from './video_stream.mjs';

// Debug toasts/assemblage
const TOAST_DEBUG = false;
function logToast(...args) { if (TOAST_DEBUG) { try { console.log('[TOAST]', ...args); } catch(e) {} } }

// Flag de debug général pour le reste de ce fichier. Mettre à true pour
// réactiver les logs en console. Désactivé par défaut : certains de ces logs
// sérialisent des compteurs/objets à chaque frame (boucle d'animation,
// displayWebGLPoints), ce qui a un coût mesurable pendant une animation.
const DEBUG_MAPGL = false;
const dbgMapgl = (...args) => { if (DEBUG_MAPGL) console.log(...args); };

// html2canvas n'est utilisé que comme repli rare quand la capture "canvas-only"
// échoue pendant l'enregistrement image par image (cf. scheduleCaptureFrame) : le
// charger sur chaque page serait du poids mort pour l'immense majorité des sessions
// qui n'en ont jamais besoin. On l'injecte donc à la demande, en tâche de fond, dès
// le début d'un enregistrement (le temps de téléchargement se recouvre alors avec le
// début de la capture plutôt que de bloquer la première frame qui en aurait besoin).
// Servi en local (static/js/vendor/) plutôt que depuis cdnjs : ce repli d'enregistrement
// ne doit pas dépendre de la disponibilité d'un tiers externe au moment précis où on
// en a besoin.
let html2canvasLoadPromise = null;
function loadHtml2Canvas() {
    if (typeof html2canvas !== 'undefined') return Promise.resolve();
    if (html2canvasLoadPromise) return html2canvasLoadPromise;
    html2canvasLoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = `${CONFIG.BASE_URL}/static/js/vendor/html2canvas.min.js`;
        script.onload = () => resolve();
        script.onerror = () => {
            // Échec de chargement : on remet à null pour permettre un nouvel essai
            // lors d'un prochain enregistrement, plutôt que de rester bloqué en échec.
            html2canvasLoadPromise = null;
            reject(new Error(pkg.t('Impossible de charger html2canvas')));
        };
        document.head.appendChild(script);
    });
    return html2canvasLoadPromise;
}

// couche de points
let vectorLayer;
// Page Mes poses : lueur d'activité sous les points, même source
// (points.poses_effects.activity, poses_point_style.mjs) — absente quand
// l'effet est décoché.
let posesActivityLayer;
// Couche des points DNF (syncDnf), sous celle des trouvailles : un
// géocacheur veut voir ce qu'il a trouvé avant ce qu'il n'a pas trouvé.
// Source : window.dnfVectorSource.
let dnfLayer;
let dnfRingLayer;               // anneau des icônes (contour du thème), dessous
let dnfRingChecked = false;     // style de l'anneau évalué depuis la création
let dnfStyleUsed = null;        // dernier style de la couche (relevé tests)
// Couches des caches posées (syncOwner, owner_data.js), entre les DNF et les
// trouvailles ; l'anneau des icônes dessous. Source : window.ownerVectorSource.
let ownerLayer;
let ownerRingLayer;
let ownerRingChecked = false;     // style de l'anneau évalué depuis la création
let features;
// Mode Évolution : vrai tant que la source contient toutes les caches filtrées
// (elles y restent en permanence ; seul le style décide de leur visibilité).
let evolutionPointsLoaded = false;
// Popup d'information (overlay)
let popupOverlay;
let popupEl;
// ANIMATION
// date en cours pour l'animation
let currentDate;
// ENREGISTREMENT
// Compteur de frames pour le jour en cours
let currentFrame = 0;
let globalRecordFrame = 0;  // avance d'1 par capture (pas par rendu)
let infosProgressBar = new Object;
// TEMP
export let framesPerDay = 30;  
let imageCounter = 0;
// Identifiant de la session de capture en cours (mode images). Chaque
// enregistrement écrit ses frames dans captured/<sessionId>/ : un upload tardif
// de la session précédente atterrit dans son propre dossier au lieu de se
// mélanger aux images de la nouvelle (les lots déjà partis ne s'annulent pas).
let captureSessionId = null;
let recordingDayIndex = 0;
let recordingDayCount = 1;
let recordingBaseFrameCount = 1;
let currentDayFrameTarget = 1;
// Pré-roll « piste » en capture image par image : vrai tant que les images de
// tête (le vol vers le jour 0) n'ont pas été écoulées — le jour 0 n'est alors
// pas encore affiché. Posé par startRecordingProcess, consommé dans la branche
// « jour suivant » de captureNextFrame.
let recordingLeadPending = false;
// Pause « piste » planifiée en capture : vrai tant que les images de hold du
// jour à venir ne sont pas écoulées — la date n'avance pas pendant ce temps.
let recordingHoldPending = false;
// FLASH
let animationSource;
let animationLayer;
// Flashs en cours, tous dessinés par l'unique listener postrender de
// animationLayer (drawActiveFlashes) plutôt que par un listener chacun.
let activeFlashes = [];

// Boucle de prévisualisation (startAnimation/pauseAnimation/stopAnimation) pilotée
// par requestAnimationFrame + accumulateur de temps plutôt que setInterval : un
// setInterval dont le délai est plus court que le temps de rendu d'un jour (frame
// dense, onglet en arrière-plan, etc.) empile ses callbacks et les décharge en
// rafale dès que le thread se libère, ce qui saccade l'animation. rAF ne peut pas
// s'empiler (un seul callback par frame de rendu) et l'accumulateur rattrape au
// plus MAX_DAYS_PER_FRAME jours à la fois, donc jamais de rafale.
//
// Ce plafond ne peut pas valoir 1 : à 60 Hz l'animation serait bloquée à 60
// jours/s, alors qu'un timePerDay court en demande davantage (10 ms/jour = 100
// jours/s). L'animation dériverait et durerait plus longtemps que configuré.
// 4 jours/frame couvre jusqu'à ~240 jours/s tout en bornant le travail d'une
// frame ; les jours rattrapés sont agrégés en un seul addFeatures.
const MAX_DAYS_PER_FRAME = 4;
// Mode Évolution : un jour ne coûte que ses flashs (aucun point n'est ajouté à
// la source), et des décennies doivent tenir en quelques secondes : une vidéo
// de 10 s sur 25 ans demande ~1 300 jours/s. Le plafond reste large pour tenir
// ce rythme même quand le rendu tombe à 15-20 images/s (grosse base, machine
// modeste) ; il ne sert qu'à éviter une rafale au retour d'un onglet masqué.
const EVOLUTION_MAX_DAYS_PER_FRAME = 120;
let animationRafId = null;
let animationLastTs = null;
let animationAccMs = 0;
let animationDatesComplete = false;
// Vrai entre le démarrage d'une animation de prévisualisation et sa fin réelle
// (arrêt manuel ou dernier jour atteint). Reste vrai pendant une pause, où
// animationRafId est remis à null alors que la carte n'affiche toujours qu'une
// partie des points : c'est ce que animationRafId seul ne permet pas de savoir.
let animationInProgress = false;
// Maintien de fin d'animation (extraEndSeconds). Suspendable : pendant une pause
// « onglet masqué » de l'enregistrement MediaRecorder, un setTimeout ordinaire
// finirait par se déclencher (les timers d'arrière-plan restent bridés mais non
// bloqués) et arrêterait la capture au milieu de la pause.
const endHoldTimer = createPausableTimeout(() => finalizeAnimationEnd());
// element qui stocke les infos à afficher dans les frames. Sortie de la fonction pour pouvoir les garder en mémoire
let infos;
// flag pour indiquer si un enregistrement est en cours
let isRecording = false;
// Génération de l'enregistrement : incrémentée à chaque lancement et à chaque
// arrêt. Toute suite asynchrone d'un enregistrement (frame en cours de capture,
// réponse du serveur, ouverture du flux vidéo) compare la valeur relevée à son
// lancement : différente, elle appartient à un enregistrement annulé et
// s'arrête sans rien toucher. Un simple booléen ne suffit pas — relancer dans
// la foulée le remet à vrai, et la boucle annulée repartait avec la nouvelle.
let recordingSession = 0;
// Vrai tant qu'une vidéo capturée est en cours de fabrication (gel de fin et
// traitement serveur de la capture rapide, assemblage du mode images). La
// capture est finie, la carte est libre, mais un nouvel enregistrement
// partagerait la fenêtre de progression et l'écran « Vidéo prête » de celui
// qui s'achève : il est refusé jusqu'à la fin ou l'annulation.
let videoProcessing = false;

export function isVideoProcessing() {
    return videoProcessing;
}

// Pose l'état et laisse updateDataAvailabilityUI en déduire celui du bouton
// Enregistrer (et de ses relais) : un simple disabled posé ici serait défait
// par le premier recalcul de timing venu.
function setVideoProcessing(processing) {
    videoProcessing = !!processing;
    try { pkg.updateDataAvailabilityUI?.(); } catch(_) {}
}

// MediaRecorder pipeline state
let mrRecorder = null;
let mrRecordedChunks = [];
let mrOutCanvas = null;
let mrOutCtx = null;
let mrDrawIntervalId = null;
let mrProgressIntervalId = null;
// Filet de sécurité (durée théorique très généreuse) : suspendable, sinon il
// finirait par se déclencher pendant une pause « onglet masqué » et arrêterait
// l'enregistrement alors que tout va bien.
const mrSafetyTimer = createPausableTimeout(() => {
    if (isMediaRecording) {
        console.warn('[MediaRecorder] Arrêt par filet de sécurité (fin d\'animation non détectée)');
        stopMediaRecorderPipeline(true);
    }
});
// Arrêt réel piloté par la fin d'animation + tail freeze : suspendable pour la
// même raison (le gel ne doit pas s'écouler pendant que rien n'est enregistré).
const mrTailTimer = createPausableTimeout(() => {
    if (isMediaRecording) stopMediaRecorderPipeline(true);
});
let mrTailMs = 3000;             // durée du gel de la dernière frame après la fin d'animation
// Horloge « temps actif » du pipeline MediaRecorder : exclut les pauses d'onglet
// masqué. mrStartedAtTs = performance.now() au démarrage ; mrPausedSince borne
// la pause en cours ; mrPausedTotalMs cumule les pauses terminées.
let mrStartedAtTs = 0;
let mrPausedSince = null;
let mrPausedTotalMs = 0;
// Facteur de ralentissement réellement appliqué à la timeline au démarrage. La
// préférence peut être modifiée en cours de route (moniteur de performance) :
// la normalisation finale doit utiliser le facteur qui a gouverné la capture.
let mrAppliedSlowdown = 1;
let isMediaRecording = false;
let mrIsFinalizing = false;
// Flux de délestage mémoire : les fragments .webm partent vers le serveur au
// fil de l'eau au lieu de s'accumuler dans mrRecordedChunks. null si le flux
// n'a pas pu s'ouvrir (repli : accumulation en mémoire comme avant).
let mrVideoStream = null;
let mrOnFinalizeRestoreTimePerDay = null;
// Paramètres du compositing MR conservés au niveau module pour pouvoir relancer
// la boucle de dessin après une mise en pause (onglet masqué, cf. C8).
let mrDrawParams = null;
// Suivi « carte sale » : évite un renderSync() + une recomposition complète pour
// des frames strictement identiques (cas courant dès que timePerDay > 1/fps).
// Alimenté par displayFeaturesForDates, les flashs et les rendus naturels d'OL.
const mapDirtyTracker = createMapDirtyTracker();
// Apparition animée des points (voir point_appear.mjs). L'objet des variables de
// style est partagé par référence avec le layer WebGLPoints, qui relit 'now' à
// chaque rendu : le mettre à jour ne demande ni changed() ni nouveau style.
const pointAppearClock = createAppearClock();
// Pause de lecture (bouton Pause) : le temps « live » de l'horloge des points
// est figé tant que livePausedAt est posé ; à la reprise, la pause écoulée est
// accumulée dans livePauseOffsetMs pour que les animations reprennent sans
// rattraper le temps passé en pause. Sans effet sur les sources 'frames' et
// 'mediarecorder' (enregistrement, où la pause n'existe pas).
let livePausedAt = null;
let livePauseOffsetMs = 0;
// Barre de chronologie (timeline_bar.js) : déroulé de l'aperçu tel qu'il
// était planifié au lancement (pré-roll de la piste, durée d'un jour, pauses
// par jour), pour retrouver l'instant de la vidéo — donc de la musique — qui
// correspond à une date après un saut. seekDayMs garde le rythme de la piste
// une fois celle-ci abandonnée par le saut.
let previewTimeline = null;
let seekDayMs = null;
// glowMs : durée de la fenêtre de persistance des points récents, en temps
// d'animation. Toujours >= 1, les expressions de style divisant par elle.
// Les variables evo* pilotent le mode Évolution (voir evolution_style.mjs) :
// elles doivent exister dès la création du layer, une variable absente
// donnant un uniform indéfini au shader.
const pointStyleVariables = {
    now: 0,
    glowMs: 1,
    evoDay: 0,
    evoIntraMs: 0,
    evoFrom: EVO_STATIC_FROM,
    evoMsPerDay: 1,
    evoStagger: 0,
};
let pointsAppearUntil = 0;       // fin de la dernière apparition en cours (horloge)
let pointsAppearing = false;     // compte comme une animation pour mapDirtyTracker
let pointsGlowing = false;       // persistance active : la carte change à chaque frame
// Suivi de caméra (voir camera_follow.mjs) : cible = barycentre des caches du
// jour, étendue = celle de toutes les caches affichées, horloge = celle des points.
// cameraTargetExtent : étendue des seules caches du jour visé — sert à choisir
// le zoom d'arrivée quand l'option « cadrer le jour » est active.
// cameraHomeZoom : zoom de la vue au lancement de l'animation ; borne sup du
// zoom d'arrivée (jamais plus près que la vue choisie par l'utilisateur).
let cameraTarget = null;
let cameraTargetExtent = null;
let cameraExtent = null;
let cameraHomeZoom = null;
// Cadrage complet au lancement ({ center, zoom, resolution }) : cible du
// retour de fin d'animation (options.animation.cameraReturnHome, actif par
// défaut) et des jours qui y tiennent (cameraPreferHome).
let cameraHome = null;
// Suivi réactif : la cible courante est le cadrage de départ, à ne pas borner
// sur l'étendue des caches.
let cameraTargetIsHome = false;
// Retour au cadrage de départ. cameraReturnPlan : fenêtre réservée sur la
// timeline après la dernière date ({ windowMs, delayMs }, ms de timeline,
// ralentissement de la capture rapide compris), posée par prepareCameraPacing.
// cameraReturn : le retour en cours, armé par beginCameraReturn quand la
// dernière date est affichée ; il reste en place une fois terminé, pour que le
// suivi ne reparte pas vers les dernières caches.
let cameraReturnPlan = null;
let cameraReturn = null;
// Durée vidéo du dernier retour planifié, resservie pendant qu'une animation
// tourne (même raison que lastCameraTravelEstimate).
let lastCameraReturnEstimate = 0;
// Images du retour restant à capturer en mode image par image.
let recordingReturnFrames = 0;
let cameraInteractionKey = null;
let cameraTravelPending = false;
let cameraJourney = null;
let cameraJourneyStartedAt = null;
let cameraRenderPending = false;
let cameraRenderKey = null;
let cameraRenderTimeout = null;
let cameraDynamism = 2;
const CAMERA_RENDER_TIMEOUT_MS = 6000;

function cameraWorldWidth() {
    const extent = ol.proj.get('EPSG:3857')?.getExtent?.();
    const width = Array.isArray(extent) ? Number(extent[2]) - Number(extent[0]) : NaN;
    return width > 0 ? width : null;
}

function canonicalCameraCenter(center) {
    if (!Array.isArray(center)) return center;
    return [normalizeWorldX(center[0], cameraWorldWidth()), center[1]];
}
// Suivi « tête du trait » : réponse du glissement amorti derrière le stylo
// (~1 s) — assez vif pour rester sur le géocacheur, assez amorti pour ne pas
// trembler à chaque frame. Indépendant de la cadence (exponentielle).
const TRAIL_FOLLOW_RESPONSE_MS = 1000;
// Zoom adaptatif du suivi « tête du trait » : sa cible suit la vitesse
// instantanée du stylo (trailCameraZoomTarget), mais le zoom la rejoint plus
// lentement que le centre — un changement d'échelle nerveux fatigue bien plus
// qu'un glissement. Indépendant de la cadence (même exponentielle).
const TRAIL_ZOOM_RESPONSE_MS = 1500;
// Zone morte du zoom adaptatif : sous ~1/50 de niveau l'écart est invisible
// mais re-rendrait la carte — et la cible n'étant jamais atteinte exactement,
// la boucle de rendu ne s'arrêterait plus.
const TRAIL_ZOOM_DEADBAND = 0.02;
// Durée imposée (rythme « Par durée » ou « Sur la musique ») : les trajets sont
// simulés au lancement, puis chaque date reçoit le temps qui permet de finir à
// l'heure (cf. prepareCameraPacing). null quand les trajets s'ajoutent librement.
let cameraPacing = null;
// Mode « piste » (défaut, options.animation.cameraTrack !== false) : tous les
// trajets simulés au lancement sont planifiés sur la timeline — chacun se
// termine pile quand son jour s'affiche, pendant l'affichage des jours
// précédents (buildCameraTrack, camera_follow.mjs). Les dates ne sont donc
// jamais en pause et la durée annoncée est exacte. null hors animation ou en
// mode réactif (repli).
let cameraTrack = null;
let cameraTrackStartAt = null;    // origine de la piste sur l'horloge de `now`
// Suivi « tête du trait » (options.animation.cameraFollowMode === 'trail') :
// la caméra glisse en continu derrière le stylo du trail au lieu de recadrer
// chaque jour. Vol dédié quand le stylo franchit un saut, lissage amorti sinon.
let trailCamJourney = null;
let trailCamJourneyStartedAt = null;
let trailCamLastNow = null;       // dernier échantillon, pour le dt du lissage
// Vrai après une interaction manuelle pendant l'animation : la suspension vaut
// pour TOUS les modes (piste, suivi par jour et tête du trait), jusqu'au prochain
// lancement. Sans cet état commun, annuler la piste ne suffisait pas : le jour
// suivant recréait une cible réactive et la caméra reprenait la main.
let cameraFollowSuspended = false;
// Temps écoulé et avancement de l'animation en cours, pour ce calcul.
let cameraPacingState = { elapsedMs: 0, travelSpentMs: 0, dayIndex: 0, travelFrames: 0, retarget: false };
// Facteur appliqué à la durée des trajets : accélération pour tenir la durée
// imposée, multipliée par le ralentissement éventuel de la capture rapide.
let cameraDurationScale = 1;
// Dernière simulation des trajets, resservie pendant qu'une animation tourne
// (la vue est alors en plein déplacement : la simuler n'aurait aucun sens).
let lastCameraTravelEstimate = null;
// Delta maximal compté par frame dans le temps écoulé : un onglet revenu au
// premier plan ne doit pas faire croire à plusieurs secondes d'animation.
const CAMERA_PACING_MAX_STEP_MS = 1000;
// Surcoût forfaitaire d'un trajet en lecture live tant qu'aucun n'a encore été
// chronométré : chaque déplacement impose une pause « rendercomplete » avant
// que les dates reprennent. pacedDayMs remplace cette estimation par la mesure
// réelle dès le premier trajet effectué.
const CAMERA_LIVE_OVERHEAD_ESTIMATE_MS = 250;
// Résumés par jour et étendue globale des caches, indexés sur la révision de
// l'index des dates : la simulation des trajets est relancée à chaque
// refreshTimingPlan (retouche d'option) alors que les données, elles, ne
// changent que sur re-filtrage ou chargement. -1 force un premier calcul (la
// révision démarre à 0) ; un rechargement du module repart d'un cache vide.
let cameraSummariesRevision = -1;
let cameraSummaries = null;
let cameraSummariesExtent = null;
// Traits de déplacement (voir travel_trail.mjs) : couche sous les points,
// trajet précalculé au lancement et mémoïsé, stylo piloté par l'horloge des
// points (déterministe en capture image par image).
let trailLayer = null;          // le trait, sous les points
// Pseudos des visiteurs (Mes poses, points.poses_names du thème) : couche
// dédiée au-dessus des flashs, dessinée dans son postrender (name_labels.mjs).
let nameLabelsLayer = null;
const nameLabels = createNameLabels();
let nameLabelsAnimating = false; // compte comme une animation pour mapDirtyTracker
// Ralentissement MediaRecorder : les durées des étiquettes sont étirées comme
// la timeline (la vidéo est accélérée ensuite).
let nameLabelsTimeScale = 1;
let namesPreview = false;        // aperçu en boucle (onglet Style › Pseudos)
let namesPreviewWaves = 0;
let namesMeasureCtx = null;
let namesFontsWatched = false;   // polices locales préchargées (cf. style.css)
let trailHeadLayer = null;      // la tête du trait, au-dessus des points
// var et non let : initUIElements (ui.js) s'exécute pendant l'évaluation des
// modules, alors que mapgl n'a pas encore fini la sienne (import circulaire
// via index.js). Les fonctions exportées ci-dessous, déjà hissées, peuvent
// donc être appelées avant cette ligne : var est initialisé à undefined dès
// l'instanciation, ce qui évite la zone morte (TDZ) d'un let.
var trailGeometry = null;       // { key, route, path, buildMs } — trajet mémoïsé
let trailState = null;          // animation en cours (voir resetTravelTrail)
// Aperçu statique du trajet calculé (bouton « Aperçu du trajet » de l'onglet
// Trajet) : { route, path } mémoïsés, dessinés à pleine opacité hors animation.
var trailPreview = null;
let trailAnimating = false;     // compte comme une animation pour mapDirtyTracker
let trailDrawnVertices = 0;     // sommets dessinés à la dernière frame (tests)
// Maximums dessinés depuis le dernier lancement (tests, diagnostic) : gardés
// après l'arrêt, pour vérifier après coup un enregistrement image par image.
let trailDrawnMax = { vertices: 0, length: 0 };
let trailLastDrawMs = null;     // durée du dernier dessin du trait (mesure)
// Durée appliquée au dernier tracé planifié : conservée après l'arrêt comme
// trailDrawnMax, pour vérifier après coup un enregistrement image par image.
let trailLastStrokeDurationMs = null;
// Compteur de caches animé : la valeur affichée rejoint le total du jour au lieu
// de sauter. Piloté par la même horloge que les points, donc déterministe en
// enregistrement image par image.
const cacheCountAnimator = createCountAnimator();
// Pages « cycle de vie » (Évolution, Mes poses) : chaque grandeur numérique de
// la ligne d'infos à balises (counterKeys du moteur : actives, cumuls…) est
// animée par son propre compteur, créé à la première demande.
const lifecycleCounters = new Map();
function lifecycleCounter(key) {
    let counter = lifecycleCounters.get(key);
    if (!counter) {
        counter = createCountAnimator();
        lifecycleCounters.set(key, counter);
    }
    return counter;
}
function lifecycleCounterKeys() {
    return lifecycleEngine()?.counterKeys || [];
}
// Grandeur affichée par #spanNbCaches : la première balise du moteur.
function lifecyclePrimaryCount(now) {
    const key = lifecycleCounterKeys()[0];
    return key ? lifecycleCounter(key).valueAt(now) : 0;
}
let displayedCacheCount = null;
let pointAppearListenerKey = null;
// Garde : true pendant nos propres renderSync de compositing (cf. mrPostrenderKey).
let mrOwnRender = false;
let mrPostrenderKey = null;
// Canevas de sortie du mode images : un petit groupe réutilisé entre frames
// (P4 : les recréer à chaque frame générait une pression GC inutile).
// L'encodage WebP (toBlob) d'une image se fait en tâche de fond : pendant
// qu'une image s'encode, les suivantes sont composées dans les autres canevas
// du groupe. Une photo aérienne en 1080p (vue 3D du Parcours) coûte ~290 ms
// d'encodage, à chevaucher plutôt qu'attendre (MyGCFlow_Plan_Survol_3D.md).
// Chaque canevas n'est réutilisé qu'une fois son encodage et son envoi en file
// faits (`busy`) : la contre-pression des envois passe par là.
const CAPTURE_ENCODERS = Math.max(2, Math.min(8, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 2)));
let imgOutPool = null;          // [{ canvas, ctx, busy }]
let imgOutIndex = 0;
let imgEncodeError = null;      // échec d'un encodage en tâche de fond

function releaseImgOutPool() {
    imgOutPool = null;
    imgOutIndex = 0;
    imgEncodeError = null;
}

// Fin de capture : les encodages en cours doivent avoir mis leur image en
// file avant qu'on attende la fin des envois.
async function awaitImgEncodes() {
    if (imgOutPool) await Promise.all(imgOutPool.map((slot) => slot.busy));
    if (imgEncodeError) throw imgEncodeError;
}
// Garde « onglet masqué » (C8) : handlers visibilitychange + toast d'avertissement.
let mrVisibilityHandler = null;
let mrVisibilityToast = null;
let captureVisibilityHandler = null;
let captureVisibilityToast = null;


// Consulté par basemaps.js (suivi des erreurs de tuiles) : pendant une capture,
// on n'interrompt pas l'utilisateur avec un toast.
export function isRecordingActive() {
    return isRecording || isMediaRecording;
}




// Pool des entités OL du mode principal, indexées par objet feature GeoJSON.
// Les objets du jeu chargé sont stables entre deux rechargements (le filtrage
// les sous-ensemble sans copie), mais readFeatures recréait TOUTES les entités
// à chaque application de filtre — ~80 ms pour 50 000 caches par frappe dans
// la recherche, mesure Node 2026-12. Désormais chaque feature n'est parsée
// qu'une fois par chargement ; un changement de filtre n'est plus que des
// lectures de table. WeakMap : les entrées partent avec le jeu remplacé au
// rechargement, rien à invalider. Le pipeline d'animation (seaux par jour)
// conserve ses instances propres — source vidée entre les phases, aucune
// feature principale n'est mutée au repos au-delà des attributs
// d'apparition, que setAppearAttributes récrit de façon déterministe.
const pooledMainFeatures = new WeakMap();
const mainGeojsonReader = new ol.format.GeoJSON();

// Entités OL des features GeoJSON données, dans le même ordre : celles déjà
// vues viennent du pool, les autres sont parsées en un lot puis mémorisées.
function readMainFeaturesPooled(plainList) {
    const out = new Array(plainList.length);
    const missing = [];
    const missingAt = [];
    for (let i = 0; i < plainList.length; i++) {
        const hit = pooledMainFeatures.get(plainList[i]);
        if (hit) out[i] = hit;
        else { missing.push(plainList[i]); missingAt.push(i); }
    }
    if (missing.length) {
        const parsed = mainGeojsonReader.readFeatures({
            type: 'FeatureCollection',
            features: missing,
        }, {
            dataProjection: 'EPSG:4326',
            featureProjection: 'EPSG:3857',
        });
        for (let j = 0; j < parsed.length; j++) {
            pooledMainFeatures.set(missing[j], parsed[j]);
            out[missingAt[j]] = parsed[j];
        }
    }
    return out;
}

// Fonction pour ajouter les données GeoJSON à la source vectorielle au chargement du GeoJSON
export function addVector(data) {
    // Le trajet affiché (animation ou simple aperçu) décrivait l'ancienne
    // sélection.
    clearTravelTrail();
    clearTrailPreview();
    clearFlashPreview();
    if (!data) {
        console.warn('[addVector] data is null/undefined, abort');
        features = [];
        return;
    }
    // Entités OL des features retenues — poolées par objet GeoJSON : seules
    // les jamais affichées sont parsées (toutes, au premier affichage du jeu).
    features = readMainFeaturesPooled(Array.isArray(data.features) ? data.features : []);
    // Locationless masquées (préférence « hidden ») : comptées dans les
    // métadonnées et le compteur animé, mais jamais dessinées — leur position
    // GPX est fictive, ce n'est pas un lieu où l'utilisateur est allé.
    if (!pkg.isLocationlessShown?.()) {
        features = features.filter((feature) => !pkg.isLocationlessFeature(feature));
    }
    dbgMapgl('[addVector] features lues:', features.length, '| vectorSource existant:', !!window.vectorSource, '| vectorLayer existant:', !!vectorLayer);

    // Vider la source avant le rechargement pour éviter l'accumulation de features
    if (window.vectorSource) {
        window.vectorSource.clear(true);
    }

    displayWebGLPoints(features || [], pkg.options.point);
    syncDnfStatic();
    syncOwnerStatic();
}

// fonction appelée au changement d'options graphique
export function refreshPoints(){
    // Un changement de style ne doit jamais changer QUELS points sont visibles.
    // Pendant une animation (en cours, en pause ou en enregistrement), la carte
    // n'affiche que les points déjà « sortis » : repartir de `features` ferait
    // surgir d'un coup toute la base. On reprend donc le contenu courant de la
    // source, capturé avant clearMap() — lequel reste indispensable car un layer
    // WebGLPoints ignore tout nouveau style tant qu'il n'est pas recréé.
    // Hors animation, la source contient déjà tous les points affichés ; on garde
    // `features` en repli si elle est vide (source pas encore alimentée).
    let toDisplay = features || [];
    let dnfToDisplay = [];
    let ownerToDisplay = [];
    if (!isLifecyclePage() && isAnimationInProgress() && window.vectorSource) {
        toDisplay = window.vectorSource.getFeatures();
        dnfToDisplay = window.dnfVectorSource?.getFeatures() || [];
        ownerToDisplay = window.ownerVectorSource?.getFeatures() || [];
    }

    // Toast seulement s'il y a des points à redessiner : le thème appliqué au
    // démarrage passe ici avant le chargement de la base, et le toast n'y
    // annonçait rien (il se superposait en outre à celui d'un import lancé
    // aussitôt).
    if (toDisplay.length > 0) {
        const title = pkg.t ? pkg.t('Affichage des points') : 'Affichage des points';
        const message = pkg.t ? pkg.t('Mise à jour de l\'affichage des points...') : 'Mise à jour de l\'affichage des points...';
        pkg.showPointsToast(message, title);

        // Masquer automatiquement après 1.5 secondes
        setTimeout(() => {
            pkg.hidePointsToast();
        }, 1500);
    }

    clearMap();
    displayWebGLPoints(toDisplay, pkg.options.point);
    // En animation, les DNF visibles sont recopiés tels quels (même état,
    // effacements en cours compris) ; au repos, recalculés.
    if (dnfToDisplay.length) displayDnfPoints(dnfToDisplay);
    else if (!isAnimationInProgress()) syncDnfStatic();
    // Caches posées : même règle (état grisé porté par les objets eux-mêmes).
    if (ownerToDisplay.length) displayOwnerPoints(ownerToDisplay);
    else if (!isAnimationInProgress()) syncOwnerStatic();
    // Pages « cycle de vie » : le moteur recalcule ce que le nouveau style lit
    // dans les features (Mes poses : attributs des effets de points).
    if (isLifecyclePage()) lifecycleEngine()?.styleChanged?.();
}


// recherche une couche en particulier sur la carte
function isLayerOnMap(map, layerToFind) {
    const layers = map.getLayers().getArray();
    return layers.includes(layerToFind);
}

// Vrai tant qu'une animation n'a pas déroulé toutes ses dates : lecture en cours,
// lecture en pause, ou enregistrement (images ou MediaRecorder). Dans ces états,
// la carte n'affiche qu'un sous-ensemble des points.
export function isAnimationInProgress(){
    return !!animationInProgress || !!isRecording || !!isMediaRecording;
}

// Détermine si l'application est au repos (ni animation, ni enregistrement en cours)
function isIdleState(){
    try {
        const isAnimating = !!animationRafId; // boucle rAF active => animation en cours
        const rec = !!isRecording || !!isMediaRecording; // enregistrement en cours
        return !isAnimating && !rec;
    } catch(_) { return true; }
}

// Distance de capture d'une étape, en pixels écran, pour l'inspection au clic.
const TRAIL_PICK_PX = 12;

// En aperçu du trajet, ouvre la popup sur l'étape la plus proche du clic si
// elle est à portée : date de l'étape et nombre de caches qu'elle regroupe.
// Retourne vrai si une étape a été trouvée (popup affichée).
// NOTE : concaténation plutôt que gabarit `${}` — le lexer Babel qui extrait
// les chaînes t() se désynchronise sur les gabarits imbriqués (comme celui du
// popup cache plus bas) ; rester en code simple garantit l'extraction.
function inspectTrailStopAt(pixel, coordinate) {
    // Le trailState anime déjà la carte : l'aperçu est alors masqué.
    if (!trailPreview || trailState || !map) return false;
    const { route, path } = trailPreview;
    let best = -1;
    let bestD2 = TRAIL_PICK_PX * TRAIL_PICK_PX;
    const globe = globeProjector();
    for (let i = 0; i < route.lon.length; i++) {
        const v = path.stopVertex[i];
        const p = globe ? globe.project(path.xy[2 * v], path.xy[2 * v + 1])
            : map.getPixelFromCoordinate([path.xy[2 * v], path.xy[2 * v + 1]]);
        if (!p) continue;
        const dx = p[0] - pixel[0];
        const dy = p[1] - pixel[1];
        const d2 = dx * dx + dy * dy;
        if (d2 <= bestD2) {
            bestD2 = d2;
            best = i;
        }
    }
    if (best < 0) return false;

    const t = pkg.t || ((s) => s);
    const count = route.stopSize?.[best] || 1;
    const sizeLabel = count > 1
        ? t('${count} caches regroupées', { count })
        : t('1 cache');
    const date = dayNumberToDate(route.day[best]);
    const dateLabel = pkg.formatDateDisplay?.(date) || '';
    const titleLabel = t('Étape ${index} sur ${total}', { index: best + 1, total: route.lon.length });
    const html = '<div class="gc-popup-title">' + sanitize(titleLabel) + '</div>'
        + (dateLabel ? '<div>' + sanitize(dateLabel) + '</div>' : '')
        + '<div>' + sizeLabel + '</div>';
    const contentEl = popupEl.querySelector('.gc-popup-content') || popupEl;
    contentEl.innerHTML = html;
    popupEl.classList.add('is-visible');
    openPopupAt(coordinate);
    return true;
}

// Couche de zones affichée : la zone sous le clic décrit sa valeur au jour
// montré (repos : état final ; aperçu en pause : jour courant — la boucle
// rAF étant arrêtée, isIdleState laisse passer les deux). Contenu calculé
// par zone_layer.js › zonePopupAt ; retourne vrai si une zone a été touchée.
function inspectZoneAt(pixel, coordinate) {
    if (!map) return false;
    const info = pkg.zonePopupAt?.(pixel);
    if (!info) return false;
    const html = '<div class="gc-popup-title">' + sanitize(info.title) + '</div>'
        + (info.subtitle ? '<div class="gc-popup-note">' + sanitize(info.subtitle) + '</div>' : '')
        + '<div>' + sanitize(info.main) + '</div>'
        + (info.detail ? '<div class="gc-popup-note">' + sanitize(info.detail) + '</div>' : '');
    const contentEl = popupEl.querySelector('.gc-popup-content') || popupEl;
    contentEl.innerHTML = html;
    popupEl.classList.add('is-visible');
    openPopupAt(coordinate);
    return true;
}

// Initialise l'overlay de popup et les interactions de clic
// Exportée pour createMap() (basemaps.js), qui l'appelle une fois la carte créée.
export function initPopupOverlay(){
    // Créer l'élément DOM de la popup à partir du gabarit s'il n'existe pas
    // déjà (initPopupOverlay peut être rappelée si la carte est recréée).
    // Styles visuels : classes .gc-popup* (tabler_theme.css), pas de style inline.
    popupEl = document.getElementById('gcPopup');
    if (!popupEl) {
        const template = document.getElementById('gcPopupTemplate');
        if (template) {
            document.body.appendChild(template.content.cloneNode(true));
            popupEl = document.getElementById('gcPopup');
        } else {
            // Fallback si le gabarit est absent de la page (ne devrait pas arriver)
            popupEl = document.createElement('div');
            popupEl.id = 'gcPopup';
            popupEl.className = 'gc-popup';
            popupEl.innerHTML = '<div class="gc-popup-content"></div>';
            document.body.appendChild(popupEl);
        }
    }

    // Créer l'overlay OpenLayers si besoin
    if (!popupOverlay) {
        popupOverlay = new ol.Overlay({
            element: popupEl,
            offset: [0, -10],
            positioning: 'bottom-center',
            stopEvent: true
        });
        map.addOverlay(popupOverlay);
    }

    // Clic sur la carte
    map.on('click', function(evt){
        // Afficher seulement si au repos
        if (!isIdleState()) {
            hidePopup();
            return;
        }

        const pixel = evt.pixel;
        // Page dont le moteur a ses propres objets cliquables (Parcours :
        // étapes du plan, avec leurs actions) : ils passent avant les points.
        // Sans `coordinate` : clic traité par la page (Parcours : une pile
        // d'étapes qui s'écarte en éventail), sans bulle.
        const own = isLifecyclePage() ? lifecycleEngine()?.popupAt?.(pixel) : null;
        if (own) {
            if (own.coordinate) showMapPopup(own.coordinate, own.render);
            else hidePopup();
            return;
        }
        const feature = map.forEachFeatureAtPixel(pixel, function(ft, layer){
            // On cible uniquement nos couches de points (trouvailles, puis
            // caches posées et DNF dessous : parcours du haut vers le bas).
            if (layer === vectorLayer || layer === ownerLayer || layer === dnfLayer) return ft;
        });

        if (!feature) {
            // Aperçu du trajet : un clic près d'une étape (sans cache touchée)
            // décrit le groupe de caches qu'elle représente.
            if (inspectTrailStopAt(pixel, evt.coordinate)) return;
            // Couche de zones affichée : fiche de la zone sous le clic.
            if (inspectZoneAt(pixel, evt.coordinate)) return;
            hidePopup();
            return;
        }

        if (isLifecyclePage()) {
            // Dates de placement et d'archivage ; nom et propriétaire sont
            // chargés à la demande (absents des données de la carte).
            const contentEl = popupEl.querySelector('.gc-popup-content') || popupEl;
            lifecycleEngine()?.renderPopup?.(feature, contentEl);
            popupEl.classList.add('is-visible');
            openPopupAt(evt.coordinate);
            return;
        }

        const props = feature.getProperties() || {};
        // Construire le contenu
        const name = sanitize(props.name);
        const type = sanitize(props.cache_type);
        const dif = sanitize(props.difficulty);
        const ter = sanitize(props.terrain);
        const cont = sanitize(props.container);
        const gcRaw = props.gc_code ? String(props.gc_code) : '';
        const gcEsc = sanitize(gcRaw);
        const linkHref = gcRaw ? `https://coord.info/${encodeURIComponent(gcRaw)}` : null;
        const owner = sanitize(props.owner);
        // Les propriétés GeoJSON sont en ISO « yyyy-mm-dd » : affichage dans le
        // format choisi dans les préférences (jj/mm ou mm/jj). Si la valeur
        // n'est pas une date lisible, on retombe sur le texte brut échappé.
        const fmtPopupDate = (v) => {
            const d = pkg.parseLocalDate?.(v);
            const formatted = d ? pkg.formatDateDisplay?.(d) : '';
            return formatted || sanitize(v);
        };
        const dateFind = fmtPopupDate(props.date_find);
        const publishedDate = fmtPopupDate(props.published_date);

        const t = pkg.t || ((s) => s);
        const nameLabel = name || t('Sans nom');
        const foundLabel = props.found ? t('Trouvé') : t('DNF');
        const publishedLabel = publishedDate ? t('Publié le ${date}', { date: publishedDate }) : '';
        const dateFindLabel = dateFind ? t('le ${date}', { date: dateFind }) : '';

        // Popup des points DNF : tentatives et, la cache trouvée ensuite, la
        // date de la trouvaille. Concaténation, pas de gabarit imbriqué (cf.
        // la note sur le lexer Babel plus haut).
        if (props.source_kind === 'dnf') {
            const tries = Array.isArray(props.dnf_dates) ? props.dnf_dates.length : 1;
            const triesLabel = tries > 1
                ? t('${n} DNF, le premier le ${date}', { n: tries, date: dateFind })
                : t('DNF le ${date}', { date: dateFind });
            const resolvedLabel = props.resolved_date
                ? t('Trouvée ensuite, le ${date}', { date: fmtPopupDate(props.resolved_date) })
                : t('Pas encore trouvée');
            const titleHtml = (linkHref
                ? '<a href=' + JSON.stringify(linkHref) + ' target="_blank" rel="noopener noreferrer" class="gc-popup-link">' + gcEsc + '</a>'
                : gcEsc) + ' - ' + nameLabel;
            const contentEl = popupEl.querySelector('.gc-popup-content') || popupEl;
            contentEl.innerHTML = '<div class="gc-popup-title">' + titleHtml + '</div>'
                + '<div>' + (type || '-') + ', ' + (cont || '-') + ', ' + (dif || '-') + '/' + (ter || '-') + '</div>'
                + (owner ? '<div>' + owner + '</div>' : '')
                + '<div>' + sanitize(triesLabel) + '</div>'
                + '<div>' + sanitize(resolvedLabel) + '</div>';
            popupEl.classList.add('is-visible');
            openPopupAt(evt.coordinate);
            return;
        }

        // Popup des caches posées : apparition, état affiché et dernière
        // maintenance — aucun log des autres joueurs.
        if (props.source_kind === 'owned') {
            const contentEl = popupEl.querySelector('.gc-popup-content') || popupEl;
            contentEl.innerHTML = ownerPopupHtml(feature, props, { gcEsc, linkHref, nameLabel, type, cont, dif, ter, fmtPopupDate, t });
            popupEl.classList.add('is-visible');
            openPopupAt(evt.coordinate);
            return;
        }

        // Popup dédié aux étapes Adventure Lab : D/T et taille sans objet,
        // pas de code GC ni de lien coord.info. L'étape, l'Adventure (liée
        // si l'URL importée est une URL HTTPS de confiance), le propriétaire
        // et la publication quand le GPX les a fournis, et la date de
        // découverte sont affichés.
        if (props.source_kind === 'lab') {
            const labUrl = trustedLabUrl(props.adventure_url);
            const labImage = trustedLabImageUrl(props.image_url);
            const labAdventure = sanitize(props.adventure_title);
            const labAdventureHtml = labAdventure
                ? (labUrl ? `<a href="${labUrl}" target="_blank" rel="noopener noreferrer" class="gc-popup-link">${labAdventure}</a>` : labAdventure)
                : '';
            // Rang de l'étape et avancement de l'Adventure, quand le GPX
            // Lab2Gpx les a fournis. Libellés résolus hors template literal
            // pour l'extracteur Babel.
            const count = (v) => (Number.isInteger(v) && v > 0 ? v : null);
            const rank = count(props.stage_number);
            const total = count(props.stages_total);
            const found = count(props.adventure_found_stages);
            const meta = [];
            if (rank) meta.push(total ? t('Étape ${n}/${total}', { n: rank, total }) : t('Étape ${n}', { n: rank }));
            if (total && found) {
                meta.push(found >= total
                    ? t('Adventure complète')
                    : t('${found}/${total} étapes trouvées', { found, total }));
            }
            const metaLabel = meta.join(' · ');
            const approxLabel = props.coordinate_scope === 'adventure'
                ? t('Position approximative (centre de l’Adventure)') : '';
            const labHtml = `
                ${labImage ? `<img class="gc-popup-image" src="${labImage}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
                <div class="gc-popup-title">${nameLabel}</div>
                ${labAdventureHtml ? `<div>${labAdventureHtml}</div>` : ''}
                ${metaLabel ? `<div>${metaLabel}</div>` : ''}
                <div>${type || 'Adventure Lab'}</div>
                ${owner ? `<div>${owner}</div>` : ''}
                ${publishedLabel ? `<div>${publishedLabel}</div>` : ''}
                <div>${foundLabel} ${dateFindLabel}</div>
                ${approxLabel ? `<div class="gc-popup-note">${approxLabel}</div>` : ''}`;
            const contentEl = popupEl.querySelector('.gc-popup-content') || popupEl;
            contentEl.innerHTML = labHtml;
            // Image injoignable (hors ligne, supprimée) : pas de cadre vide.
            const img = contentEl.querySelector('img.gc-popup-image');
            img?.addEventListener('error', () => img.remove(), { once: true });
            popupEl.classList.add('is-visible');
            openPopupAt(evt.coordinate);
            return;
        }

        const html = `
            <div class="gc-popup-title">${linkHref ? `<a href=\"${linkHref}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"gc-popup-link\">` : ''}${gcEsc}${linkHref ? '</a>' : ''} - ${nameLabel}</div>
            <div>${type || '-'}, ${cont || '-'}, ${dif||'-'}/${ter||'-'}</div>
            ${owner ? `<div>${owner}</div>` : ''}
            ${publishedLabel ? `<div>${publishedLabel}</div>` : ''}
            <div>${foundLabel} ${dateFindLabel}</div>`;
        const contentEl = popupEl.querySelector('.gc-popup-content') || popupEl;
        contentEl.innerHTML = html;
        popupEl.classList.add('is-visible');
        openPopupAt(evt.coordinate);
    });

    // Masquer à l'échappement
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') hidePopup();
    });

    // Masquer si on clique ailleurs sur la carte (sans feature)
    map.on('pointermove', function(evt){
        if (!isIdleState()) return; // pas de survol en mode non-idle
        const hit = map.hasFeatureAtPixel(evt.pixel, { layerFilter: l => l === vectorLayer || l === ownerLayer || l === dnfLayer });
        // Une zone colorée est cliquable (fiche de zone) : même affordance.
        map.getTargetElement().style.cursor = (hit || pkg.zonePopupAt?.(evt.pixel)) ? 'pointer' : '';
    });
}

function hidePopup(){
    if (popupEl) popupEl.classList.remove('is-visible');
    if (popupOverlay) popupOverlay.setPosition(undefined);
}

// Bulle de la carte remplie par un autre module (page Parcours : bulle
// d'actions d'une étape, menu du clic droit). `fill(contentEl)` écrit le
// contenu ; les contrôles interactifs y portent leur propre
// `pointer-events` (la bulle laisse passer la souris par défaut).
export function showMapPopup(coordinate, fill) {
    if (!popupEl || !popupOverlay || !coordinate) return false;
    const contentEl = popupEl.querySelector('.gc-popup-content') || popupEl;
    contentEl.replaceChildren();
    fill?.(contentEl);
    popupEl.classList.add('is-visible');
    openPopupAt(coordinate);
    return true;
}

// Toute bulle s'ouvre par ici (contenu déjà écrit, classe is-visible posée).
// Placée d'abord : sans position, OpenLayers masque son conteneur et la
// bulle ne se mesure pas.
function openPopupAt(coordinate) {
    popupOverlay.setPosition(coordinate);
    fitPopupAround(coordinate);
}

// Bulle au-dessus du point, centrée — sous lui si la place manque en haut,
// décalée vers l'intérieur près d'un bord latéral : sinon le bord de la carte
// la coupe (point proche du titre, en haut à gauche). La position par défaut
// est remise à chaque ouverture.
function fitPopupAround(coordinate) {
    const pixel = map.getPixelFromCoordinate(coordinate);
    const size = map.getSize();
    let vertical = 'bottom';
    let horizontal = 'center';
    if (pixel && size) {
        const width = popupEl.offsetWidth;
        const height = popupEl.offsetHeight;
        if (pixel[1] - height - 10 < 0 && pixel[1] + height + 10 <= size[1]) vertical = 'top';
        if (pixel[0] - width / 2 < 0) horizontal = 'left';
        else if (pixel[0] + width / 2 > size[0]) horizontal = 'right';
    }
    // La bulle est en position absolue dans un conteneur OpenLayers de
    // taille nulle : le `positioning` de l'overlay n'y change rien, c'est sa
    // transformation (feuille de style : translate(-50%, -100%)) qui la place.
    const tx = horizontal === 'left' ? '0' : (horizontal === 'right' ? '-100%' : '-50%');
    popupEl.style.transform = `translate(${tx}, ${vertical === 'top' ? '0' : '-100%'})`;
    const dx = horizontal === 'left' ? -12 : (horizontal === 'right' ? 12 : 0);
    popupOverlay.setOffset([dx, vertical === 'top' ? 10 : -10]);
}

export function hideMapPopup() {
    hidePopup();
}

// Bulle ouverte déplacée à une autre coordonnée — suivi de l'ancre d'une
// étape en vue 3D (reprojetée aux mouvements de la caméra 3D). Sans effet
// tant que la bulle est fermée : inutile de désabonner le suivi.
export function moveMapPopup(coordinate) {
    if (!popupEl?.classList.contains('is-visible') || !coordinate) return false;
    openPopupAt(coordinate);
    return true;
}

function sanitize(v){
    if (v == null) return '';
    return String(v).replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}

// URL d'Adventure digne de confiance pour un lien dans le popup : HTTPS
// uniquement, sur un hôte Adventure Lab connu. Toute autre valeur importée
// est ignorée (aucune URL coord.info n'est fabriquée pour les Labs).
function trustedLabUrl(raw){
    if (!raw || typeof raw !== 'string') return null;
    try {
        const u = new URL(raw);
        if (u.protocol !== 'https:') return null;
        const h = u.hostname;
        if (h === 'labs.geocaching.com' || h === 'adventurelab.page.link'
            || h.endsWith('.labs.geocaching.com')) {
            return u.href;
        }
    } catch (e) { /* URL invalide ou relative : pas de lien */ }
    return null;
}

// Image d'étape Adventure Lab : HTTPS sur l'hôte des médias de /logs
// (même liste que LAB_IMAGE_HOSTS côté serveur), sinon rien.
function trustedLabImageUrl(raw){
    if (!raw || typeof raw !== 'string') return null;
    try {
        const u = new URL(raw);
        if (u.protocol === 'https:' && u.hostname === 'gsmediadata.blob.core.windows.net'
            && !u.username && !u.password && !u.port) {
            return u.href;
        }
    } catch (e) { /* URL invalide : pas d'image */ }
    return null;
}


// appear (facultatif) : { at, delayMs(lon, lat) } pour animer l'apparition des
// points ajoutés. Sans lui, les points sont affichés d'emblée à leur taille.
function displayWebGLPoints(features, pointOptions, appear = null) {
    dbgMapgl('[displayWebGLPoints] featureList count:', (Array.isArray(features) ? features.length : 'not-array'), '| mode:', pointOptions?.mode, '| shape:', pointOptions?.shape, '| sprite:', !!pointOptions?.sprite);

    const featureList = Array.isArray(features) ? features : [];

    // Réutiliser la source existante si possible (évite les sources orphelines)
    if (!window.vectorSource) {
        dbgMapgl('[displayWebGLPoints] Création nouvelle vectorSource');
        window.vectorSource = new ol.source.Vector({ wrapX: true });
    }

    // Créer le layer seulement si absent (la source est réutilisée). Le style
    // n'est calculé que dans ce cas : il était auparavant reconstruit à chaque
    // appel (donc à chaque frame de l'animation) puis jeté sans être utilisé,
    // puisqu'un layer WebGLPoints existant ignore un nouveau style tant qu'il
    // n'est pas recréé (cf. clearMap() dans les autres appelants qui veulent
    // réellement changer le style).
    if (!vectorLayer) {
        dbgMapgl('[displayWebGLPoints] Création nouveau vectorLayer WebGLPoints');
        const evolution = isLifecyclePage();
        vectorLayer = new ol.layer.WebGLPoints({
            source: window.vectorSource,
            style: buildPointStyle(pointOptions, { evolution, poses: isPosesPage() }),
            // Mode Évolution : les points pas encore placés ou déjà disparus
            // sont écartés par le shader, y compris pour le clic (popup).
            ...(evolution ? { filter: EVO_FILTER } : {}),
            variables: pointStyleVariables,
            zIndex: 1001,
            visible: !mainPointsHidden(),
        });
        map.addLayer(vectorLayer);
        if (isPosesPage()) {
            const activityStyle = buildPosesActivityStyle(pointOptions, pointOptions.posesEffects);
            if (activityStyle) {
                posesActivityLayer = new ol.layer.WebGLPoints({
                    source: window.vectorSource,
                    style: activityStyle,
                    filter: POSES_ACTIVITY_FILTER,
                    variables: pointStyleVariables,
                    zIndex: 1000.95,
                    visible: !soloActive(),
                });
                map.addLayer(posesActivityLayer);
            }
        }
    }
    if (!pointAppearListenerKey) {
        pointAppearListenerKey = map.on('precompose', updatePointAppearClock);
    }

    // Vérifier que le layer existe toujours sur la carte (il peut avoir été supprimé)
    const layerOnMap = map.getLayers().getArray().includes(vectorLayer);
    // getFeatures() reconstruit un tableau de TOUTES les features de la source : sur une
    // grosse BDD c'est un parcours O(n) exécuté à chaque frame d'animation. Comme les
    // arguments d'un appel sont évalués avant d'entrer dans dbgMapgl(), le passer en
    // argument le calculerait même flag éteint. On gate donc l'appel entier.
    if (DEBUG_MAPGL) dbgMapgl('[displayWebGLPoints] vectorLayer sur carte:', layerOnMap, '| vectorSource features avant add:', window.vectorSource.getFeatures().length);
    if (vectorLayer && !layerOnMap) {
        dbgMapgl('[displayWebGLPoints] Re-ajout du layer sur la carte');
        map.addLayer(vectorLayer);
    }
    if (posesActivityLayer && !map.getLayers().getArray().includes(posesActivityLayer)) {
        map.addLayer(posesActivityLayer);
    }

    // Alimenter la source avec les features filtrées
    if (featureList.length > 0) {
        let toAdd = featureList;
        const first = featureList[0];
        const isOlFeature = first && typeof first.getGeometry === 'function';
        dbgMapgl('[displayWebGLPoints] isOlFeature:', isOlFeature, '| toAdd count:', toAdd.length);

        if (!isOlFeature) {
            toAdd = new ol.format.GeoJSON().readFeatures({
                type: 'FeatureCollection',
                features: featureList
            }, {
                dataProjection: 'EPSG:4326',
                featureProjection: 'EPSG:3857'
            });
        }

        if (isLifecyclePage()) {
            // Apparition et disparition calculées par le style (evolution_style.mjs).
            window.vectorSource.addFeatures(toAdd);
            evolutionPointsLoaded = true;
        } else {
            setAppearAttributes(toAdd, featureList, isOlFeature, pointOptions, appear);
            window.vectorSource.addFeatures(toAdd);
        }
        // Même précaution : getFeatures().length ne doit pas s'exécuter quand le debug est éteint.
        if (DEBUG_MAPGL) dbgMapgl('[displayWebGLPoints] Après addFeatures:', window.vectorSource.getFeatures().length, 'features dans source');
    } else {
        console.warn('[displayWebGLPoints] featureList vide, rien à afficher');
    }
}

// Horloge de l'apparition des points : temps vidéo pendant une capture image par
// image (déterministe, comme les flashs), temps réel sinon.
function sampleAppearClock() {
    if (isRecording) {
        const fps = Number(pkg.options.record.framesPerSec) || 30;
        return pointAppearClock.sample('frames', globalRecordFrame * 1000 / fps);
    }
    // En capture MediaRecorder, l'horloge live exclut les pauses « onglet
    // masqué » : sans cela le temps de pause serait compté au retour et toutes
    // les apparitions en cours sauteraient à leur état final dans la vidéo.
    // Source distincte de 'live' : ce temps actif repart de zéro au démarrage
    // du pipeline, et seul un changement de source fait raccorder l'horloge.
    // Sous le même nom, elle restait figée à sa dernière valeur live pendant
    // toute la capture (compteur et apparitions des points immobiles).
    if (isMediaRecording) {
        return pointAppearClock.sample('mediarecorder', mrActiveElapsedMs());
    }
    return pointAppearClock.sample('live', (livePausedAt ?? performance.now()) - livePauseOffsetMs);
}

// Instant de la vidéo en cours de capture (ms), null hors capture : relevé
// des chapitres (parcours_data.js). En MediaRecorder, temps actif brut — le
// ralentissement est retiré à l'envoi (recordingChapters).
export function recordingVideoTimeMs() {
    if (isRecording) return globalRecordFrame * 1000 / (Number(pkg.options.record.framesPerSec) || 30);
    if (isMediaRecording) return mrActiveElapsedMs();
    return null;
}

// Chapitres de la capture terminée pour l'encodage serveur (JSON), '' sans
// chapitres. `speed` : accélération appliquée par le post-traitement.
function recordingChapters(speed = 1) {
    try {
        const chapters = lifecycleEngine()?.recordingChapters?.(speed) || [];
        return chapters.length ? JSON.stringify(chapters) : '';
    } catch (e) {
        console.warn('[RECORD END] Chapitres indisponibles :', e);
        return '';
    }
}

// Temps écoulé depuis le démarrage du pipeline MediaRecorder, pauses « onglet
// masqué » exclues. Progression affichée, filet de sécurité et horloge
// d'apparition des points partagent cette mesure.
function mrActiveElapsedMs() {
    let paused = mrPausedTotalMs;
    if (mrPausedSince !== null) paused += performance.now() - mrPausedSince;
    return Math.max(0, performance.now() - mrStartedAtTs - paused);
}

// Écrit l'attribut 'appear' lu par le style WebGL. Il est posé silencieusement
// AVANT l'ajout à la source : le layer lit les attributs à l'insertion. Une
// feature qui en a déjà un (réaffichage après un changement de style) le garde,
// pour qu'une apparition en cours se poursuive.
function setAppearAttributes(olFeatures, featureList, isOlFeature, pointOptions, appear) {
    const animate = Boolean(appear && pointOptions?.appearAnimation);
    let latest = -Infinity;
    for (let i = 0; i < olFeatures.length; i++) {
        const feature = olFeatures[i];
        // Attribut lu par le style de tous les points (fin d'un DNF trouvé).
        if (feature.get('vanish') === undefined) feature.set('vanish', DNF_NOT_VANISHING, true);
        if (!animate) {
            // Réécriture systématique (et non seulement si undefined) : les
            // features du mode principal sont poolées d'un affichage à
            // l'autre — celle qui est passée par une apparition animée
            // (flash d'import) garderait son horodatage.
            if (feature.get('appear') !== STATIC_APPEAR) feature.set('appear', STATIC_APPEAR, true);
            continue;
        }
        let delay = 0;
        if (appear.delayMs) {
            const lonLat = isOlFeature
                ? ol.proj.toLonLat(feature.getGeometry().getCoordinates())
                : featureList[i].geometry.coordinates;
            delay = appear.delayMs(lonLat[0], lonLat[1]);
        }
        feature.set('appear', appear.at + delay, true);
        latest = Math.max(latest, appear.at + delay);
    }
    if (animate && olFeatures.length > 0) {
        extendPointsAnimation(latest + POINT_APPEAR_MS);
    }
}

// Signale qu'une apparition (ou disparition) de points est en cours jusqu'à
// l'instant `until` de l'horloge des points.
function extendPointsAnimation(until) {
    pointsAppearUntil = Math.max(pointsAppearUntil, until);
    if (!pointsAppearing) {
        pointsAppearing = true;
        // Tant qu'un point apparaît, chaque frame diffère : le compositing
        // MediaRecorder ne doit rien sauter.
        mapDirtyTracker.beginAnimation();
    }
}

// Panneaux de stats : dessine ce qui a changé à l'horloge de cette frame.
// Tant qu'une case ou une barre reste en surbrillance, chaque frame diffère :
// comme pour l'apparition des points, le compositing MediaRecorder ne doit
// alors rien sauter (la révision des stats change, mais encore faut-il qu'une
// frame soit demandée pour la faire avancer).
let statsHighlighting = false;
function updateStatsPanels(now) {
    let active = false;
    try { active = pkg.tickStatsPanels?.(now) === true; } catch (e) { console.warn('tickStatsPanels error:', e); }
    if (active !== statsHighlighting) {
        statsHighlighting = active;
        if (active) mapDirtyTracker.beginAnimation();
        else mapDirtyTracker.endAnimation();
    }
    return active;
}

// Couche de zones : un fondu en cours entretient le rendu, et le pipeline
// MediaRecorder ne doit sauter aucune frame (comme les panneaux de stats).
let zonesFading = false;
function updateZones(now) {
    let active = false;
    try { active = pkg.updateZoneLayer?.(now) === true; } catch (e) { console.warn('updateZoneLayer error:', e); }
    if (active !== zonesFading) {
        zonesFading = active;
        if (active) mapDirtyTracker.beginAnimation();
        else mapDirtyTracker.endAnimation();
    }
    return active;
}

// Avant chaque rendu : avance l'horloge des points, et entretient le rendu tant
// qu'une apparition est en cours (en lecture live, rien d'autre ne redemande de
// rendu si le flash est désactivé).
function updatePointAppearClock() {
    const now = sampleAppearClock();
    pointStyleVariables.now = now;
    // Lecture en pause : horloge figée, aucune frame ne diffère — ne pas
    // entretenir une boucle de rendu pendant toute la pause. Jamais `false` ici :
    // OpenLayers y voit un arrêt, et le globe (globe3d.js) ne serait plus prévenu.
    if (livePausedAt !== null) return;
    if (isLifecyclePage()) {
        const engine = lifecycleEngine();
        const vars = engine?.frameVars?.(now, animationMsPerDay());
        if (vars) Object.assign(pointStyleVariables, vars);
        // Caméra propre au moteur (page Parcours, la tête suivie) : même avance
        // d'une image en capture image par image que la piste du mode principal.
        engine?.camera?.(isRecording ? 1000 / (Number(pkg.options.record.framesPerSec) || 30) : 0, animationMsPerDay());
    }

    const glowDays = Math.max(0, Number(pkg.options.point?.recentGlowDays) || 0);
    if (glowDays > 0) pointStyleVariables.glowMs = Math.max(1, glowDays * animationMsPerDay());
    // La persistance s'estompe en continu : chaque frame diffère de la précédente
    // tant qu'une animation tourne, même sans nouveau point ni flash. Même cas
    // pour les effets de Mes poses (lueur qui s'éteint, pâleur, croissance,
    // pulsation).
    const posesEffectsLive = isPosesPage() && posesEffectsAnimate(pkg.options.point?.posesEffects);
    setPointsGlowing((glowDays > 0 || posesEffectsLive) && isAnimationInProgress());

    // updateAnimatedCacheCount écrit le compteur dans le DOM : il doit
    // s'évaluer même quand la persistance est active, sinon le compteur reste
    // figé à sa valeur de départ pendant toute l'animation.
    let pending = updateAnimatedCacheCount(now) || pointsGlowing;
    // Moteur qui dessine entre deux jours (page Parcours : la tête et le trait
    // avancent en continu) : chaque frame diffère de la précédente.
    if (isLifecyclePage() && lifecycleEngine()?.frameActive?.(now)) pending = true;
    if (pointsAppearing) {
        if (now >= pointsAppearUntil) {
            pointsAppearing = false;
            mapDirtyTracker.endAnimation();
        } else {
            pending = true;
        }
    }
    if (updateCameraFollow(now)) pending = true;
    if (updateTravelTrail(now)) pending = true;
    if (updateStatsPanels(now)) pending = true;
    if (updateZones(now)) pending = true;

    // Capture image par image et MediaRecorder pilotent eux-mêmes leurs rendus.
    if (pending && !isRecording && !isMediaRecording) map.render();
}

// Fait glisser la vue vers la cible, une fois par frame rendue. Retourne true
// tant que la caméra bouge, pour entretenir le rendu comme les autres animations.
//
// Le centre est posé pendant le pré-rendu : il s'applique donc à la frame
// suivante. C'est voulu — modifier la vue au milieu du rendu courant
// produirait une frame incohérente (tuiles et points décalés d'un cran).
function updateCameraFollow(now) {
    // Pas de condition « animation en cours » : la caméra doit finir son
    // glissement après le dernier jour plutôt que de se figer en plein
    // mouvement. Elle s'arrête d'elle-même en entrant dans la zone morte.
    if (!pkg.options.animation?.cameraFollow) {
        cancelCameraFollowMotion();
        return false;
    }
    if (cameraFollowSuspended) return false;
    if (cameraReturn) {
        if (cameraReturn.finished) return false;
        // Même avance d'une frame que la piste en capture image par image : la
        // pose posée en pré-rendu s'applique à la frame suivante.
        const returnNow = now
            + (isRecording ? 1000 / (Number(pkg.options.record.framesPerSec) || 30) : 0);
        if (returnNow >= cameraReturn.startAt) return stepCameraReturn(returnNow);
        // Avant le départ (apparition des derniers points) : le suivi normal
        // garde la main, et le rendu doit continuer jusqu'au départ.
        updateCameraFollowMotion(now);
        return true;
    }
    return updateCameraFollowMotion(now);
}

// Suivi proprement dit : tête du trait, piste précalculée ou trajet réactif.
function updateCameraFollowMotion(now) {
    if (effectiveCameraFollowMode() === 'trail') {
        return updateTrailCameraFollow(now);
    }
    if (cameraTrack) {
        // Mode « piste » : la position est lue sur la piste précalculée,
        // indexée sur la même horloge que les points (temps vidéo en capture
        // image par image, temps actif en capture rapide, temps réel sinon).
        // Pas d'attente « rendercomplete » : les dates ne s'arrêtant plus,
        // elle n'aurait plus rien à geler — le trajet suivant démarre à l'heure.
        if (cameraTrackStartAt === null) cameraTrackStartAt = now;
        // En capture image par image la pose posée en pré-rendu s'applique à la
        // frame suivante (cf. ci-dessus) : échantillonner une frame en avance
        // fait arriver chaque trajet pile sur sa frame de date, comme le recul
        // d'origine du trajet réactif.
        const trackNow = now - cameraTrackStartAt
            + (isRecording ? 1000 / (Number(pkg.options.record.framesPerSec) || 30) : 0);
        // La piste continue tant qu'un trajet est actif ou à venir : sans cela,
        // un départ programmé dans le silence entre deux dates ne serait jamais
        // échantillonné en lecture live (aucune frame pendant le trou).
        const events = cameraTrack.events || [];
        const lastEvent = events[events.length - 1];
        const trackEndMs = lastEvent
            ? lastEvent.startMs + Math.max(0, Number(lastEvent.durationMs) || 0)
            : 0;
        // Préchargement des tuiles des destinations à venir : chaque trajet
        // connaît sa cible dès le lancement — déclencher les chargements ~une
        // durée de trajet avant le départ laisse aux tuiles le temps d'arriver
        // pour l'atterrissage (et d'être prêtes pour les frames capturées).
        while (cameraTrack.prefetchIndex < events.length) {
            const event = events[cameraTrack.prefetchIndex];
            if (event.startMs - event.durationMs > trackNow) break;
            prefetchBasemapTiles(canonicalCameraCenter(event.journey.targetCenter), event.journey.endZoom);
            cameraTrack.prefetchIndex++;
        }
        const pending = trackNow < trackEndMs;
        const state = cameraTrackStateAt(cameraTrack, trackNow);
        if (!state) return pending;
        const view = map.getView();
        const prevCenter = view.getCenter();
        const prevZoom = view.getZoom();
        const renderedCenter = canonicalCameraCenter(state.center);
        const changed = !prevCenter
            || prevCenter[0] !== renderedCenter[0]
            || prevCenter[1] !== renderedCenter[1]
            || prevZoom !== state.zoom;
        // Ne poser la vue que si elle change : un setCenter identique notifie
        // quand même un changement (ol.Object ne compare pas), ce qui
        // entretiendrait une boucle de rendu après la fin de la piste — pile
        // ce que le retour `false` final est censé éviter.
        if (changed) {
            view.setCenter(renderedCenter);
            view.setZoom(state.zoom);
        }
        return pending || changed;
    }
    if (cameraRenderPending) return false;
    if (!cameraTarget) {
        cameraTravelPending = false;
        return false;
    }

    const view = map.getView();
    if (!cameraJourney) {
        const center = view.getCenter();
        const width = cameraWorldWidth();
        const aligned = [nearestWorldX(cameraTarget[0], center[0], width), cameraTarget[1]];
        const target = cameraTargetIsHome
            ? aligned
            : clampToExtent(aligned, alignWorldExtent(cameraExtent, center[0], width));
        // Zoom d'arrivée « fitDay » : le jour entier tient dans le viewport,
        // jamais plus près que la vue au lancement, plus loin si l'étendue
        // déborde. Zoom et résolution sont lus avant de créer le trajet : la
        // vue est encore là où le trajet précédent l'a laissée.
        let endZoom = null;
        if (cameraTargetIsHome) {
            endZoom = cameraHome.zoom;
        } else if (effectiveCameraFitDay()) {
            const startZoom = view.getZoom();
            const homeZoom = Number.isFinite(cameraHomeZoom) ? cameraHomeZoom : startZoom;
            endZoom = Math.max(cameraMinZoomFloor(), Math.min(
                homeZoom,
                zoomForExtent(cameraTargetExtent, map.getSize(), view.getResolution(), startZoom),
            ));
        }
        cameraJourney = createCameraJourney(
            view.getCenter(),
            target,
            view.getZoom(),
            view.getResolution(),
            {
                extraZoomOut: cameraDynamism === 4 ? INTENSE_EXTRA_ZOOM_OUT : 0,
                durationScale: cameraDurationScale,
                path: effectiveCameraPath(),
                minCruiseZoom: cameraMinZoomFloor(),
                endZoom,
            },
        );
        // En capture image par image, la frame qui montrait déjà cette vue de
        // départ vient d'être enregistrée : reculer l'origine d'une frame fait
        // commencer le premier échantillon capturé à une frame de mouvement,
        // au lieu de reproduire à l'identique l'image précédente. Hors capture,
        // le trajet démarre à l'instant présent comme avant.
        if (isRecording) {
            const frameMs = 1000 / (Number(pkg.options.record.framesPerSec) || 30);
            cameraJourneyStartedAt = now - frameMs;
        } else {
            cameraJourneyStartedAt = now;
        }
        if (!cameraJourney) {
            cameraTarget = null;
            cameraTargetExtent = null;
            beginCameraRenderWait();
            return false;
        }
        // La destination est connue dès le départ du vol : lancer le chargement
        // de ses tuiles maintenant leur laisse la durée du trajet pour arriver.
        prefetchBasemapTiles(canonicalCameraCenter(cameraJourney.targetCenter), cameraJourney.endZoom);
    }

    const state = sampleCameraJourney(cameraJourney, now - cameraJourneyStartedAt);
    if (!state) {
        cancelCameraFollowMotion();
        return false;
    }
    cameraTravelPending = true;
    view.setCenter(canonicalCameraCenter(state.center));
    view.setZoom(state.zoom);
    if (state.done) {
        cameraTarget = null;
        cameraTargetExtent = null;
        cameraJourney = null;
        cameraJourneyStartedAt = null;
        beginCameraRenderWait();
        return false;
    }
    return true;
}

// « Privilégier le cadrage de départ » (cf. preferredHomeTarget), désactivé
// par défaut : il change la destination des trajets en cours d'animation.
function effectiveCameraPreferHome() {
    return pkg.options.animation?.cameraPreferHome === true;
}

// Retour au cadrage de départ, activé par défaut : sans lui la dernière image
// reste là où se trouvaient les dernières caches, souvent décentrée.
function effectiveCameraReturnHome() {
    return pkg.options.animation?.cameraReturnHome !== false;
}

// À appeler quand la dernière date vient d'être affichée : arme le retour sur
// l'horloge des points. Sans effet si rien n'est planifié (option décochée,
// suivi inactif) ou si l'utilisateur a repris la main sur la carte.
function beginCameraReturn() {
    if (cameraReturn || !cameraReturnPlan || !cameraHome || cameraFollowSuspended) return;
    const now = sampleAppearClock();
    cameraReturn = {
        startAt: now + cameraReturnPlan.delayMs,
        endAt: now + cameraReturnPlan.windowMs,
        journey: null,
        rate: 1,
        started: false,
        finished: false,
    };
    if (!isRecording && !isMediaRecording) map.render();
}

// Vrai tant que la fenêtre du retour n'est pas écoulée : la fin de l'animation
// (temps additionnel, gel de fin) attend, comme elle attendrait une date.
function cameraReturnBlocksEnd() {
    return !!cameraReturn && sampleAppearClock() < cameraReturn.endAt;
}

// Joue le retour. Le trajet part de la vue RÉELLE à l'instant du départ, puis
// sa vitesse est ajustée pour qu'il se termine avec la fenêtre planifiée : la
// durée annoncée reste exacte même quand la vue diffère de la simulation
// (suivi « tête du trait », dont la position finale n'est qu'estimée).
function stepCameraReturn(now) {
    const view = map.getView();
    const state = cameraReturn;
    if (!state.started) {
        state.started = true;
        // Le retour remplace tout mouvement en cours du suivi réactif.
        clearCameraRenderWait();
        cameraTarget = null;
        cameraTargetExtent = null;
        cameraJourney = null;
        cameraJourneyStartedAt = null;
        cameraTravelPending = false;
        state.journey = createReturnJourney(
            view.getCenter(), view.getZoom(), view.getResolution(), cameraHome,
            {
                path: effectiveCameraPath(),
                minCruiseZoom: cameraMinZoomFloor(),
                worldWidth: cameraWorldWidth(),
            },
        );
        if (state.journey) {
            const flightMs = state.endAt - state.startAt;
            // Fenêtre nulle (rien n'était prévu) : vitesse naturelle, le
            // retour déborde alors sur la pause de fin plutôt que de sauter.
            state.rate = flightMs > 0
                ? state.journey.totalDurationMs / flightMs
                : 1 / Math.max(1, cameraDurationScale);
            prefetchBasemapTiles(cameraHome.center, cameraHome.zoom);
        }
    }
    const pose = state.journey
        ? sampleCameraJourney(state.journey, (now - state.startAt) * state.rate)
        : null;
    if (pose && !pose.done) {
        view.setCenter(canonicalCameraCenter(pose.center));
        view.setZoom(pose.zoom);
        return true;
    }
    // Arrivée : le cadrage de départ exact, pas sa copie à un arrondi près.
    state.finished = true;
    const center = view.getCenter();
    const changed = !center
        || center[0] !== cameraHome.center[0]
        || center[1] !== cameraHome.center[1]
        || view.getZoom() !== cameraHome.zoom;
    if (changed) {
        view.setCenter([...cameraHome.center]);
        view.setZoom(cameraHome.zoom);
    }
    return changed;
}

// Mode de suivi : 'days' (par jour affiché — piste précalculée ou réactif,
// défaut) ou 'trail' (glissement continu derrière la tête du trait de
// déplacement). 'trail' exige les traits activés ; sinon retombe sur 'days'.
function effectiveCameraFollowMode() {
    return resolveCameraFollowMode(
        pkg.options.animation?.cameraFollowMode,
        currentTrailOptions().enabled,
    );
}

// Position carte de la tête du trait à l'instant `now` (même horloge que les
// points), avec l'index du sommet courant — path.kind y distingue les sauts
// (pointillés, tronçon masqué) des segments normaux.
function trailHeadMapPosition(now) {
    const state = trailState;
    if (!state?.pen || !state?.path) return null;
    const head = pointAtLength(state.path, penLengthAt(state.pen, now));
    return head ? { x: head.x, y: head.y, segment: head.segment, path: state.path } : null;
}

// Mode « tête du trait » : la caméra suit le stylo en amorti exponentiel
// (stepCenter, zoom inchangé) ; quand le stylo s'engage sur un saut ou
// s'éloigne au-delà du seuil de grand trajet, un vol dédié la rejoint — cible :
// la fin du saut, pas la position instantanée du stylo. Les dates ne sont
// jamais en pause : le retour ne sert qu'à entretenir le rendu.
function updateTrailCameraFollow(now) {
    const view = map.getView();
    // Vol dédié en cours (saut du stylo) : il va jusqu'au bout, puis le suivi
    // amorti reprend la main sur la position du stylo d'alors.
    if (trailCamJourney) {
        const st = sampleCameraJourney(trailCamJourney, now - trailCamJourneyStartedAt);
        if (st) {
            view.setCenter(canonicalCameraCenter(st.center));
            view.setZoom(st.zoom);
        }
        if (!st || st.done) {
            trailCamJourney = null;
            trailCamJourneyStartedAt = null;
            trailCamLastNow = null;
        } else {
            return true;
        }
    }
    const head = trailHeadMapPosition(now);
    if (!head) {
        trailCamLastNow = null;
        return false;
    }
    const center = view.getCenter();
    const width = cameraWorldWidth();
    const headCenter = center
        ? [nearestWorldX(head.x, center[0], width), head.y]
        : [head.x, head.y];
    const resolution = view.getResolution() || 1;
    const distancePx = center
        ? Math.hypot(headCenter[0] - center[0], headCenter[1] - center[1]) / resolution
        : Infinity;
    const { path } = head;
    const jumping = path.kind[head.segment] !== SEGMENT_NORMAL;
    if (jumping || distancePx > LONG_TRAVEL_THRESHOLD_PX) {
        // Le stylo traverse un saut : viser son point de chute (dernier sommet
        // du tronçon de saut) plutôt que sa position en vol.
        let target = headCenter;
        if (jumping) {
            let v = head.segment;
            while (v + 1 < path.cum.length && path.kind[v + 1] !== SEGMENT_NORMAL) v++;
            target = [nearestWorldX(path.xy[2 * v], center[0], width), path.xy[2 * v + 1]];
        }
        trailCamJourney = createCameraJourney(
            center, target, view.getZoom(), resolution,
            {
                path: effectiveCameraPath(),
                minCruiseZoom: cameraMinZoomFloor(),
                durationScale: cameraDurationScale,
            },
        );
        if (trailCamJourney) {
            trailCamJourneyStartedAt = isRecording
                ? now - 1000 / (Number(pkg.options.record.framesPerSec) || 30)
                : now;
            prefetchBasemapTiles(canonicalCameraCenter(target), view.getZoom());
            trailCamLastNow = null;
            return true;
        }
    }
    const dtMs = trailCamLastNow === null ? 0 : now - trailCamLastNow;
    trailCamLastNow = now;
    const step = stepCenter(center, headCenter, dtMs, {
        responseMs: TRAIL_FOLLOW_RESPONSE_MS,
        resolution,
        extent: alignWorldExtent(cameraExtent, center?.[0], width),
    });
    let moving = step.moved;
    if (step.moved) view.setCenter(canonicalCameraCenter(step.center));
    // Zoom adaptatif « GPS » : la vue s'écarte quand le stylo avance vite,
    // revient au zoom de lancement quand il ralentit ou se pose. Lissage
    // séparé et plus lent que celui du centre — l'œil supporte mal un
    // changement d'échelle nerveux. Pas de gestion ici pendant un vol dédié
    // (le trajet pilote le zoom, cf. le return plus haut) ni sur un saut (le
    // déclenchement du vol prime).
    if (!jumping && effectiveTrailAdaptiveZoom()) {
        const pen = trailState?.pen;
        const penDur = pen ? pen.endAt - pen.startAt : 0;
        // Vitesse instantanée du stylo, analytique : dérivée du smoothstep de
        // penLengthAt — (toLen−fromLen)/durée × 6p(1−p). p borné à [0,1] :
        // la vitesse est nulle avant startAt comme après endAt (stylo posé).
        const p = penDur > 0
            ? Math.min(1, Math.max(0, (now - pen.startAt) / penDur))
            : 1;
        const vLenMs = penDur > 0
            ? (pen.toLen - pen.fromLen) / penDur * 6 * p * (1 - p)
            : 0;
        const zoom = view.getZoom();
        const targetZoom = trailCameraZoomTarget(vLenMs, resolution, zoom, {
            homeZoom: Number.isFinite(cameraHomeZoom) ? cameraHomeZoom : zoom,
            minZoom: cameraMinZoomFloor(),
            responseMs: TRAIL_FOLLOW_RESPONSE_MS,
        });
        const nextZoom = zoom + (targetZoom - zoom) * smoothingFactor(dtMs, TRAIL_ZOOM_RESPONSE_MS);
        // Même quand le centre n'a pas bougé (stylo posé), le zoom peut avoir
        // à rejoindre la vue de lancement : le rendu doit alors continuer.
        if (Math.abs(nextZoom - zoom) >= TRAIL_ZOOM_DEADBAND) {
            view.setZoom(nextZoom);
            moving = true;
        }
    }
    return moving;
}

function cameraFollowBlocksDates() {
    // Mode piste : les dates ne sont jamais en pause — les trajets se jouent
    // pendant leur affichage, la branche « pause » devient inerte partout.
    return pkg.options.animation?.cameraFollow === true
        && !cameraTrack
        && cameraTravelPending;
}

function clearCameraRenderWait() {
    if (cameraRenderKey) {
        try { ol.Observable.unByKey(cameraRenderKey); } catch(_) {}
        cameraRenderKey = null;
    }
    if (cameraRenderTimeout) {
        clearTimeout(cameraRenderTimeout);
        cameraRenderTimeout = null;
    }
    cameraRenderPending = false;
}

function finishCameraRenderWait(timedOut = false) {
    clearCameraRenderWait();
    cameraTravelPending = false;
    mapDirtyTracker.markDirty();
    if (timedOut) console.warn('[CAMERA] Rendu final libéré après le délai de sécurité.');
    if (!isRecording && !isMediaRecording) map.render();
}

// `rendercomplete` n'est émis qu'une fois les sources et tuiles nécessaires au
// viewport chargées. La date reste donc visible avant que la suivante puisse
// déplacer la caméra. Le timeout évite un blocage infini hors connexion.
function beginCameraRenderWait() {
    clearCameraRenderWait();
    cameraRenderPending = true;
    cameraTravelPending = true;
    cameraRenderKey = map.once('rendercomplete', () => finishCameraRenderWait(false));
    cameraRenderTimeout = setTimeout(
        () => finishCameraRenderWait(true),
        CAMERA_RENDER_TIMEOUT_MS,
    );
    map.render();
}

function cancelCameraFollowMotion() {
    clearCameraRenderWait();
    cameraTarget = null;
    cameraTargetExtent = null;
    cameraJourney = null;
    cameraJourneyStartedAt = null;
    cameraTravelPending = false;
    // Piste précalculée : pointerdown de l'utilisateur = fin du suivi, comme
    // pour un trajet réactif en cours — la vue reste où il l'a mise.
    cameraTrack = null;
    cameraTrackStartAt = null;
    // Suivi « tête du trait » : le vol dédié est abandonné avec le reste ;
    // la suspension (pointerdown) est armée par le gestionnaire d'événement.
    trailCamJourney = null;
    trailCamJourneyStartedAt = null;
    trailCamLastNow = null;
    // Retour au cadrage de départ : abandonné lui aussi, en cours ou planifié.
    cameraReturn = null;
    cameraReturnPlan = null;
}

// À appeler au début d'une lecture ou d'un enregistrement : la caméra repart de
// la vue courante, et ne sortira pas de l'étendue des caches affichées.
function resetCameraFollow() {
    cancelCameraFollowMotion();
    cameraFollowSuspended = false;
    cameraExtent = null;
    // Zoom de départ de toute l'animation : borne supérieure du zoom d'arrivée
    // « fitDay » — la caméra ne se rapproche jamais plus que la vue choisie.
    // Posé avant le early return : sans suivi la valeur est simplement inutile.
    cameraHomeZoom = map?.getView?.()?.getZoom() ?? null;
    const homeCenter = map?.getView?.()?.getCenter();
    cameraHome = Array.isArray(homeCenter) && Number.isFinite(cameraHomeZoom)
        ? { center: [...homeCenter], zoom: cameraHomeZoom, resolution: map.getView().getResolution() }
        : null;
    if (!pkg.options.animation?.cameraFollow || isLifecyclePage()) return;
    // L'utilisateur reprend la main dès qu'il touche la carte : sans cela, la
    // vue glisserait de nouveau vers la cible juste après son déplacement.
    if (!cameraInteractionKey) {
        cameraInteractionKey = map.on('pointerdown', () => {
            // En capture, un geste parasite ne doit pas figer le suivi pour
            // tout le reste de la vidéo.
            if (isRecordingActive()) return;
            // Vue 3D : le geste y pivote le regard, le suivi continue.
            if (mapHooks()?.keepsCameraFollow?.()) return;
            // L'annulation retire la piste/le trajet courant ; la suspension
            // empêche aussi les jours suivants d'en recréer un. Le prochain
            // lancement (resetCameraFollow) réactive normalement le suivi.
            cameraFollowSuspended = true;
            cancelCameraFollowMotion();
        });
    }
    try {
        const points = getAllFilteredPoints() || [];
        const coordinates = points.map((feature) => ol.proj.fromLonLat([
            feature.geometry.coordinates[0],
            feature.geometry.coordinates[1],
        ]));
        const summary = summarizeWorldCoordinates(
            coordinates,
            cameraWorldWidth(),
            map.getView().getCenter()?.[0],
        );
        if (summary) cameraExtent = summary.extent;
    } catch (e) {
        console.warn('[CAMERA] Étendue des caches indisponible, suivi sans bornes:', e);
    }
}

// Requête « prefers-reduced-motion », créée paresseusement au premier appel et
// mémoïsée : MediaQueryList.matches reste vivante si le réglage système change,
// et hors navigateur (tests, workers) l'absence de window/matchMedia vaut
// « pas de réduction » plutôt qu'une erreur.
let reducedMotionQuery;
export function prefersReducedMotion() {
    if (reducedMotionQuery === undefined) {
        try {
            reducedMotionQuery = (typeof window !== 'undefined' && typeof window.matchMedia === 'function')
                ? window.matchMedia('(prefers-reduced-motion: reduce)')
                : null;
        } catch (_) {
            reducedMotionQuery = null;
        }
    }
    return !!reducedMotionQuery?.matches;
}

// Dynamisme de caméra effectivement appliqué : le réglage configuré, plafonné
// au niveau 1 en lecture live quand le système demande de réduire les
// animations. Les enregistrements gardent le réglage tel quel : la vidéo
// produite doit être identique quel que soit le poste qui la génère. La
// simulation des trajets lit cette même valeur pour ne pas diverger de la
// lecture réelle.
//
// `forRecording` : le drapeau isRecording/isMediaRecording est posé APRÈS la
// simulation de planification (prepareCameraPacing) — les chemins
// d'enregistrement le passent donc explicitement, sans quoi le dynamisme
// simulé (plafonné) différerait de celui exécuté (réglage réel).
function effectiveCameraDynamism(forRecording = isRecording || isMediaRecording) {
    const dynamism = normalizeCameraDynamism(pkg.options.animation?.cameraDynamism);
    if (forRecording) return dynamism;
    return prefersReducedMotion() ? Math.min(dynamism, 1) : dynamism;
}

// Tracé des trajets caméra : 'fly' (van Wijk & Nuij, zoom et translation
// simultanés) est le défaut ; 'phases' conserve l'ancien trajet séquentiel.
// Option de préférence non documentée — repli et comparaison à l'ancien mode.
function effectiveCameraPath() {
    return pkg.options.animation?.cameraPath === 'phases' ? 'phases' : 'fly';
}

// Zoom d'arrivée adapté à l'étendue des caches du jour (cf. zoomForExtent) :
// désactivé par défaut — sur des jours « grappe + cache isolée », cadrer tout
// le jour dézoome trop et vise le centre d'une étendue vide. Le défaut revient
// au zoom de départ, cible barycentre ; l'option non documentée
// cameraFitDay:true réactive le cadrage pour comparaison ou diagnostic.
function effectiveCameraFitDay() {
    return pkg.options.animation?.cameraFitDay === true;
}

// Piste de caméra précalculée avec anticipation : mode par défaut. L'option
// non documentée cameraTrack:false restaure le mode réactif (chaque trajet
// déclenché à l'affichage de son jour, dates en pause) pour comparaison ou
// diagnostic.
function effectiveCameraTrack() {
    // Sans objet en suivi « tête du trait » : mouvement continu, sans trajets
    // planifiés ni pause des dates — la piste n'a rien à rejouer.
    return pkg.options.animation?.cameraTrack !== false
        && effectiveCameraFollowMode() !== 'trail';
}

// Zoom adaptatif du suivi « tête du trait » (la vue s'écarte quand le stylo
// avance vite, revient au zoom de lancement quand il se pose) : actif par
// défaut ; l'option non documentée cameraTrailAdaptiveZoom:false conserve le
// zoom de lancement pendant tout le suivi, pour comparaison ou diagnostic.
function effectiveTrailAdaptiveZoom() {
    return pkg.options.animation?.cameraTrailAdaptiveZoom !== false;
}

// Plancher de zoom pendant un vol 'fly'. La vue (multiWorld absent, donc false)
// n'affiche qu'un monde : en EPSG:3857 il fait 256·2^z px de large, et sous
// log2(largeurViewport/256) il ne couvre plus l'écran. Sans cette borne, OL
// relèverait le zoom et contraindrait le centre en plein trajet — un accroc
// visible. Anticiper la borne ici produit un plateau propre à la place.
function cameraMinZoomFloor() {
    const width = Math.max(1, Number(map?.getSize?.()?.[0]) || 256);
    return Math.max(MIN_CRUISE_ZOOM, Math.log2(width / 256));
}

// Barycentre et étendue du groupe principal des caches d'un jour, et étendue
// de toutes (`bounds`), en coordonnées de carte : ce que displayFeaturesForDates
// donne à viser à la caméra (summarizeCameraFocus, camera_follow.mjs).
function summarizeCameraDay(points) {
    const coordinates = [];
    for (let i = 0; i < points.length; i++) {
        const lonLat = points[i]?.geometry?.coordinates;
        if (!lonLat) continue;
        const [x, y] = ol.proj.fromLonLat([lonLat[0], lonLat[1]]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        coordinates.push([x, y]);
    }
    return summarizeCameraFocus(coordinates, cameraWorldWidth());
}

// Résumés par jour (cameraSummaries) et étendue de toutes les caches
// (cameraSummariesExtent, même borne que resetCameraFollow). Re-projeter chaque
// cache est le coût dominant de la simulation : ils ne sont reconstruits que
// quand l'index des dates a changé (re-filtrage, chargement), pas à chaque
// refreshTimingPlan.
function ensureCameraSummaries() {
    if (cameraSummariesRevision === pkg.pointsByDateRevision) return;
    const summaries = new Map();
    let extent = null;
    for (const [dateKey, points] of pkg.pointsByDate.entries()) {
        const summary = summarizeCameraDay(points || []);
        if (!summary) continue;
        summaries.set(dateKey, summary);
        // Toutes les caches du jour, pas seulement le groupe visé.
        if (extent) {
            const referenceX = (extent[0] + extent[2]) / 2;
            ol.extent.extend(
                extent,
                alignWorldExtent(summary.bounds, referenceX, cameraWorldWidth()),
            );
        } else {
            extent = [...summary.bounds];
        }
    }
    cameraSummaries = summaries;
    cameraSummariesExtent = extent;
    // Révision posée après un calcul mené à terme : une projection qui
    // lèverait une exception à mi-parcours laisse le cache périmé (il
    // sera retenté à l'appel suivant) plutôt que tronqué.
    cameraSummariesRevision = pkg.pointsByDateRevision;
}

// Déroule à blanc les trajets que fera la caméra depuis la vue courante, sur la
// plage de dates animée. null si le suivi est inactif ou les données absentes.
// `forRecording` : cf. effectiveCameraDynamism.
function simulateCurrentCameraJourneys({ forRecording } = {}) {
    if (!pkg.options.animation?.cameraFollow || isLifecyclePage()) return null;
    try {
        const start = animationStartDate();
        const end = animationEndDate();
        if (!map || !pkg.pointsByDate || !(start instanceof Date) || !(end instanceof Date) || end < start) return null;

        ensureCameraSummaries();

        const days = [];
        const day = new Date(start);
        while (day <= end) {
            days.push(cameraSummaries.get(day.toDateString()) || null);
            day.setDate(day.getDate() + 1);
        }

        const view = map.getView();
        return steppedCameraSimulation(simulateCameraJourneys(days, {
            center: view.getCenter(),
            zoom: view.getZoom(),
            resolution: view.getResolution(),
            viewportSize: map.getSize(),
            dynamism: effectiveCameraDynamism(forRecording),
            extent: cameraSummariesExtent,
            path: effectiveCameraPath(),
            minCruiseZoom: cameraMinZoomFloor(),
            // Même règle que la lecture réelle : endZoom cadre le jour, borné
            // par le zoom de lancement (homeZoom = zoom de la vue à l'appel).
            fitDay: effectiveCameraFitDay(),
            worldWidth: cameraWorldWidth(),
            returnHome: effectiveCameraReturnHome(),
            preferHome: effectiveCameraPreferHome(),
        }));
    } catch (e) {
        console.warn('[CAMERA] Simulation des trajets indisponible:', e);
        return null;
    }
}

// Temps pendant lequel la caméra doit rester sur chaque zone après l'affichage
// de ses points. La vague « Impulsion » décale leur départ de 120 ms au plus ;
// la caméra attend donc aussi ce décalage avant de viser la zone suivante.
function cameraPointSettleMsByDay(simulation) {
    const settleMs = cameraPointSettleMs();
    return (simulation?.hasPointsByDay || []).map((hasPoints) => (hasPoints ? settleMs : 0));
}

function cameraPointSettleMs() {
    return pkg.options.point?.appearAnimation === true
        ? POINT_APPEAR_MS + (pkg.options.flash?.mode === 'impulse' ? IMPULSE_MAX_STAGGER_MS : 0)
        : 0;
}

// Suivi « tête du trait » : aucune simulation ne dit où la caméra finira. Elle
// suit le stylo, qui se pose sur la dernière cache — le retour est donc estimé
// depuis le dernier jour animé qui en contient, au zoom de lancement. Le
// trajet réel partira de la vue du moment (stepCameraReturn) ; seule sa durée
// est prise ici.
function estimateTrailReturnJourney() {
    const start = animationStartDate();
    const end = animationEndDate();
    if (!map || !pkg.pointsByDate || !(start instanceof Date) || !(end instanceof Date) || end < start) return null;
    ensureCameraSummaries();
    let last = null;
    const day = new Date(end);
    while (day >= start && !last) {
        last = cameraSummaries.get(day.toDateString()) || null;
        day.setDate(day.getDate() - 1);
    }
    if (!last) return null;
    const view = map.getView();
    const center = view.getCenter();
    const width = cameraWorldWidth();
    const from = clampToExtent(
        [nearestWorldX(last.center[0], center[0], width), last.center[1]],
        alignWorldExtent(cameraSummariesExtent, center[0], width),
    );
    return createReturnJourney(from, view.getZoom(), view.getResolution(),
        { center, zoom: view.getZoom() },
        { path: effectiveCameraPath(), minCruiseZoom: cameraMinZoomFloor(), worldWidth: width });
}

// Fenêtre du retour au cadrage de départ, en ms vidéo : { delayMs, totalMs }.
// delayMs laisse finir l'apparition des derniers points avant de quitter leur
// zone ; totalMs y ajoute le trajet. null quand le retour n'a pas lieu d'être,
// fenêtre nulle quand la caméra est déjà chez elle. `simulation` : celle des
// trajets par jour (sans objet en suivi « tête du trait »).
function planCameraReturn(simulation) {
    if (!pkg.options.animation?.cameraFollow || isLifecyclePage() || !effectiveCameraReturnHome()) return null;
    let journey = null;
    try {
        journey = effectiveCameraFollowMode() === 'trail'
            ? estimateTrailReturnJourney()
            : (simulation?.returnJourney || null);
    } catch (e) {
        console.warn('[CAMERA] Estimation du retour indisponible:', e);
    }
    const travelMs = Math.max(0, Number(journey?.totalDurationMs) || 0);
    if (!(travelMs > 0)) return { delayMs: 0, totalMs: 0 };
    const delayMs = cameraPointSettleMs();
    return { delayMs, totalMs: delayMs + travelMs };
}

// Durée vidéo du retour au cadrage de départ de la prochaine animation, pour
// le plan de durée affiché (ui.js, refreshTimingPlan). À appeler APRÈS
// estimateCameraTravel : le retour du suivi par jour vient de sa simulation.
export function estimateCameraReturnMs() {
    if (!animationInProgress && !isRecording && !isMediaRecording) {
        lastCameraReturnEstimate = planCameraReturn(lastCameraTravelEstimate)?.totalMs || 0;
    }
    return lastCameraReturnEstimate;
}

// Durée cumulée et nombre des trajets de caméra de la prochaine animation, pour
// le plan de durée affiché (ui.js, refreshTimingPlan).
export function estimateCameraTravel() {
    if (!pkg.options.animation?.cameraFollow || isLifecyclePage()) return null;
    // Suivi « tête du trait » : aucun trajet à simuler — le mouvement continu
    // ne met jamais les dates en pause, la durée annoncée est exacte.
    if (effectiveCameraFollowMode() === 'trail') return null;
    if (!animationInProgress && !isRecording && !isMediaRecording) {
        lastCameraTravelEstimate = simulateCurrentCameraJourneys();
    }
    return lastCameraTravelEstimate;
}

// Diagnostic plan-time du mode « piste » : rejoue la planification des trajets
// simulés pour mesurer les pauses de dates (holds) que la congestion impose —
// un trajet sans fenêtre assez large retarde l'affichage de son jour plutôt
// que d'arriver après lui. Indépendant de la piste effective : celle-ci n'est
// construite qu'au lancement (prepareCameraPacing), avec le rythme réel.
//
// Rythme libre : passer dayMs (ms vidéo par jour). Durée imposée : passer
// budgetMs = budget d'animation ENTIER, pré-roll compris (la convention de
// fitCameraTrackDayMs : lead + n·dayMs + holds ≤ budget). Retourne
// { dayMs, holdTotalMs, holdCount } (ms vidéo), ou null quand le diagnostic
// n'a pas de sens : suivi inactif, mode « tête du trait », piste désactivée,
// simulation absente/vide ou rythme invalide.
export function estimateCameraTrackHold(dayMs, { budgetMs } = {}) {
    if (!pkg.options.animation?.cameraFollow) return null;
    if (effectiveCameraFollowMode() === 'trail') return null;
    if (!effectiveCameraTrack()) return null;
    const estimate = lastCameraTravelEstimate;
    if (!estimate || !Array.isArray(estimate.journeysByDay) || estimate.journeysByDay.length === 0) {
        return null;
    }
    const dayCount = estimate.dayCount || estimate.journeysByDay.length;
    const settleMsByDay = cameraPointSettleMsByDay(estimate);
    const budget = Number(budgetMs);
    if (Number.isFinite(budget) && budget > 0) {
        const fps = normalizeRecordingFps(pkg.options.record?.fps);
        const fit = fitCameraTrackDayMs(estimate.journeysByDay, {
            budgetMs: budget,
            // leadMs réel, comme dans prepareCameraPacing : sans lui le fit
            // verrait un hold fantôme sur le jour 0.
            leadMs: estimate.leadMs || 0,
            dayCount,
            minDayMs: 1000 / fps,
            settleMsByDay,
        });
        return { dayMs: fit.dayMs, holdTotalMs: fit.holdTotalMs, holdCount: fit.holdCount };
    }
    const step = Number(dayMs);
    if (!Number.isFinite(step) || step <= 0) return null;
    const track = buildCameraTrack(estimate.journeysByDay, {
        dayMs: step,
        leadMs: estimate.leadMs || 0,
        holdLate: true,
        settleMsByDay,
    });
    return { dayMs: step, holdTotalMs: track.holdTotalMs, holdCount: track.holdCount };
}

// Mouvement de caméra de l'aperçu à venir, pour préparer la carte du globe
// (globe3d.js) : `at(ms)` donne la vue { center, resolution } à cet instant,
// `endMs` la fin du dernier trajet. null si la vue ne bougera pas. Ne change ni la
// vue ni l'état de la lecture. Suivi « tête du trait » : approché par les trajets
// d'une zone à l'autre — le trait les relie dans le même ordre.
export function planPreviewCamera() {
    if (animationInProgress || isRecording || isMediaRecording) return null;
    if (!pkg.options.animation?.cameraFollow || isLifecyclePage()) return null;
    let track = null;
    let back = null;
    try {
        prepareCameraPacing({ forRecording: false });
        track = cameraTrack;
        back = cameraReturnPlan;
    } finally {
        cameraPacing = null;
        cameraTrack = null;
        cameraReturnPlan = null;
    }
    const simulation = simulateCurrentCameraJourneys({ forRecording: false });
    if (!simulation) return null;
    track ||= buildCameraTrack(simulation.journeysByDay, {
        dayMs: Number(pkg.options.animation.timePerDay) || 0,
        leadMs: Number(simulation.journeysByDay[0]?.totalDurationMs) || 0,
        holdLate: true,
    });
    const view = map.getView();
    const home = { center: view.getCenter(), zoom: view.getZoom() };
    const last = track.events[track.events.length - 1];
    const travelEnd = last ? last.startMs + last.durationMs : 0;
    const journey = back && simulation.returnJourney;
    const backAt = Math.max(travelEnd, track.totalMs + (back?.delayMs || 0));
    if (!last && !journey) return null;
    return {
        endMs: journey ? backAt + journey.totalDurationMs : travelEnd,
        at(ms) {
            const pose = (journey && ms >= backAt && sampleCameraJourney(journey, ms - backAt))
                || cameraTrackStateAt(track, ms) || home;
            return { center: canonicalCameraCenter(pose.center), resolution: view.getResolutionForZoom(pose.zoom) };
        },
    };
}

// À appeler au lancement d'une lecture ou d'un enregistrement, la vue étant
// celle du départ. Simule les trajets et, si la durée est imposée, partage
// cette durée entre dates et trajets : la vidéo finit alors à l'heure au lieu
// de s'allonger de tous les déplacements.
//
// timelineScale : ralentissement de la capture rapide. Toute la timeline est
// étirée puis ramenée à sa vitesse par la normalisation : les trajets doivent
// l'être aussi, sinon ils seraient accélérés dans la vidéo finale.
//
// Le retour au cadrage de départ (planCameraReturn) est réservé ici : en durée
// imposée il est retranché du budget avant tout partage, comme le fait le plan.
//
// Retourne { travelMs, datesMs, returnMs } en temps vidéo final (datesMs null
// quand la durée n'est pas imposée), ou null sans suivi de caméra.
function prepareCameraPacing({ timelineScale = 1, forRecording = isRecording || isMediaRecording } = {}) {
    const stretch = Math.max(1, Number(timelineScale) || 1);
    cameraPacing = null;
    cameraTrack = null;
    cameraTrackStartAt = null;
    cameraReturnPlan = null;
    cameraReturn = null;
    cameraPacingState = { elapsedMs: 0, travelSpentMs: 0, dayIndex: 0, travelFrames: 0, retarget: false };
    cameraDurationScale = stretch;

    // Budget d'animation entier, retour compris ; `budgetMs` est ce qu'il en
    // reste une fois le retour réservé.
    const fullBudgetMs = Number(pkg.options.animation?.cameraTimeBudgetMs);
    let budgetMs = fullBudgetMs;
    let returnMs = 0;
    const reserveReturn = (simulation) => {
        const plan = planCameraReturn(simulation);
        returnMs = plan?.totalMs || 0;
        lastCameraReturnEstimate = returnMs;
        cameraReturnPlan = plan
            ? { windowMs: plan.totalMs * stretch, delayMs: plan.delayMs * stretch }
            : null;
        if (fullBudgetMs > 0) budgetMs = Math.max(1, fullBudgetMs - returnMs);
    };

    // Suivi « tête du trait » : mouvement continu qui ne met jamais les dates
    // en pause — aucune piste ni répartition à construire, tout le budget
    // d'animation va aux dates et la durée demandée est tenue telle quelle.
    if (effectiveCameraFollowMode() === 'trail') {
        reserveReturn(null);
        return { travelMs: 0, datesMs: budgetMs > 0 ? budgetMs : null, returnMs };
    }

    const simulation = simulateCurrentCameraJourneys({ forRecording });
    if (!simulation) return null;
    lastCameraTravelEstimate = simulation;
    reserveReturn(simulation);

    // Mode « piste » (défaut) : les trajets simulés sont planifiés pour se
    // terminer pile quand leur jour s'affiche, pendant l'affichage des jours
    // précédents. Tout le budget va aux dates — rien n'est retranché.
    if (effectiveCameraTrack()) {
        // Pré-roll : le trajet du jour 0 n'a sinon aucune fenêtre — rien ne
        // peut commencer avant t=0, il serait compressé ou instantané. On lui
        // réserve le début de la timeline (leadMs, temps timeline étiré) : la
        // caméra vole vers le jour 0 pendant que les dates attendent, puis les
        // dates démarrent. Sans trajet au jour 0 : 0, comportement inchangé.
        const leadVideoMs = simulation.journeysByDay[0]
            ? Math.max(0, Number(simulation.journeysByDay[0].totalDurationMs) || 0)
            : 0;
        const leadMs = leadVideoMs * stretch;
        const settleMsByDay = cameraPointSettleMsByDay(simulation);
        let dayMs;
        // Temps vidéo des pauses de dates planifiées (holds) : déduit du budget
        // des dates en durée imposée, ajouté à la durée annoncée en rythme
        // libre (le plan fait l'un et l'autre via cameraHoldMs).
        let holdTotalVideoMs = 0;
        if (budgetMs > 0 && simulation.dayCount > 0) {
            // Durée imposée : le pré-roll mange le budget — dates et pauses se
            // partagent ce qui reste, la vidéo garde sa durée totale. Le plus
            // grand rythme tenable est cherché par dichotomie (les holds
            // allongent la timeline : ils entrent dans le même budget).
            const fps = normalizeRecordingFps(pkg.options.record?.fps);
            const fit = fitCameraTrackDayMs(simulation.journeysByDay, {
                // Convention : le budget passé au fit est le budget animation
                // entier, pré-roll compris — la contrainte du fit est
                // lead + n·dayMs + holds ≤ budget. Passer leadMs: 0 avec un
                // budget amputé du pré-roll créerait un hold fantôme sur le
                // jour 0 (son trajet aurait pour échéance t=0).
                budgetMs: budgetMs * stretch,
                leadMs,
                timeScale: stretch,
                dayCount: simulation.dayCount,
                // Une image par jour minimum, en temps timeline étiré.
                minDayMs: 1000 / fps * stretch,
                settleMsByDay,
            });
            dayMs = fit.dayMs;
            holdTotalVideoMs = fit.holdTotalMs / stretch;
        } else {
            // Rythme libre : timePerDay est déjà étiré par la capture rapide
            // (la préférence est multipliée avant l'appel) : stretch ne s'y
            // applique pas, au contraire du budget qui vient du plan non étiré.
            dayMs = Number(pkg.options.animation.timePerDay);
        }
        cameraTrack = buildCameraTrack(simulation.journeysByDay, {
            dayMs, timeScale: stretch, leadMs, holdLate: true, settleMsByDay,
        });
        // Rythme timeline réellement planifié : l'accumulateur de dates
        // (animationStep) s'en sert comme seuil de base, plus holdsByDay[i].
        cameraTrack.dayMs = dayMs;
        cameraTrack.holdTotalVideoMs = holdTotalVideoMs || cameraTrack.holdTotalMs / stretch;
        // Mémorisée sur la piste pour le runtime : décalage de départ de
        // l'accumulateur de dates (lecture) et images de tête (capture).
        cameraTrack.leadMs = leadMs;
        // Prochaine destination dont les tuiles ne sont pas encore demandées —
        // comptable runtime, cf. updateCameraFollow (pas une donnée de la piste).
        cameraTrack.prefetchIndex = 0;
        // Origine de la piste : posée paresseusement au premier échantillon
        // d'updateCameraFollow. Ne PAS la prendre ici sur sampleAppearClock :
        // cette horloge est raccordée monotone — basculer sur la source
        // 'frames'/'mediarecorder' préserve la valeur courante, le temps vidéo
        // zéro n'y vaut donc PAS zéro. Le premier appel reçoit le `now` du tout
        // premier rendu de l'animation, ce qui aligne pile la piste.
        cameraTrackStartAt = null;
        dbgMapgl('[CAMERA] Piste précalculée:', simulation.journeyCount, 'trajets,', dayMs,
            'ms/jour, pré-roll', leadMs, 'ms, pauses', cameraTrack.holdTotalMs, 'ms sur',
            cameraTrack.holdCount, 'jours —', JSON.stringify(cameraTrack.holdsByDay));
        return {
            travelMs: simulation.totalMs,
            // Les pauses de dates sont financées sur le budget, comme le
            // pré-roll : le temps des dates est ce qui reste aux jours.
            datesMs: budgetMs > 0 ? budgetMs - leadVideoMs - holdTotalVideoMs : null,
            returnMs,
        };
    }

    if (!(budgetMs > 0) || !(simulation.dayCount > 0)) {
        return { travelMs: simulation.totalMs, datesMs: null, returnMs };
    }
    const fps = normalizeRecordingFps(pkg.options.record?.fps);
    const split = splitCameraBudget({
        animationMs: budgetMs,
        minDatesMs: simulation.dayCount * 1000 / fps,
        travelMs: simulation.totalMs,
    });
    cameraDurationScale = split.travelScale * stretch;
    cameraPacing = createCameraPacing({
        budgetMs: budgetMs * stretch,
        travelMsByDay: simulation.travelMsByDay,
        travelScale: cameraDurationScale,
    });
    dbgMapgl('[CAMERA] Durée imposée:', budgetMs, 'ms dont trajets', split.travelMs, 'ms (x' + split.travelScale + ')');
    return { travelMs: split.travelMs, datesMs: split.datesMs, returnMs };
}

// Nombre d'images à accorder à la date courante en capture image par image,
// quand la durée est imposée. travelDone : son trajet vient d'être capturé.
function cameraPacedFrameTarget(travelDone) {
    const fps = Number(pkg.options.record.framesPerSec) || 30;
    const frameMs = 1000 / fps;
    const dayMs = pacedDayMs(cameraPacing, {
        dayIndex: recordingDayIndex,
        spentMs: globalRecordFrame * frameMs,
        travelSpentMs: cameraPacingState.travelFrames * frameMs,
        travelDone,
        minMs: frameMs,
        // Un trajet coûte en pratique ~1 image de plus que sa durée : celle
        // capturée pendant l'attente du rendu final (l'image de départ,
        // redondante, a été supprimée — cf. updateCameraFollow).
        defaultOverheadMs: CAMERA_JOURNEY_EXTRA_FRAMES * frameMs,
    });
    return Math.max(1, Math.round(dayMs / frameMs));
}

// Images de la pause « piste » planifiée avant l'affichage du jour dayIndex
// (holdLate, camera_follow.mjs). Répartition cumulative, comme framesForDay :
// la somme sur tous les jours vaut exactement round(holdTotalMs·fps/1000) —
// le holdFrameCount du plan d'images.
function cameraTrackHoldFrames(dayIndex) {
    const holds = cameraTrack?.holdsByDay;
    if (!holds || !(holds.length > 0)) return 0;
    const fps = Number(pkg.options.record.framesPerSec) || 30;
    let cumMs = 0;
    let cumPrevMs = 0;
    const index = Math.max(0, Math.min(holds.length - 1, dayIndex));
    for (let i = 0; i <= index; i++) {
        cumPrevMs = cumMs;
        cumMs += Math.max(0, Number(holds[i]) || 0);
    }
    return Math.max(0, Math.round(cumMs * fps / 1000) - Math.round(cumPrevMs * fps / 1000));
}

// Écrit la valeur courante du compteur dans l'overlay. Retourne true tant que
// l'animation du compteur n'est pas terminée (il faut continuer à redessiner).
function updateAnimatedCacheCount(now) {
    if (isLifecyclePage()) {
        // spanNbCaches reste alimenté en arrière-plan avec la première
        // grandeur (actives) : la valeur sert au dessin de débogage et à la
        // réserve historique.
        const primary = lifecyclePrimaryCount(now);
        if (primary !== displayedCacheCount) {
            displayedCacheCount = primary;
            pkg.updateNbCaches(primary);
        }
        renderLifecycleInfosLine(now);
        return lifecycleCounterKeys().some((key) => lifecycleCounter(key).isAnimating(now));
    }
    const value = cacheCountAnimator.valueAt(now);
    if (value !== displayedCacheCount) {
        displayedCacheCount = value;
        pkg.updateNbCaches(value);
    }
    return cacheCountAnimator.isAnimating(now);
}

// Compose la ligne d'infos des pages « cycle de vie » depuis le modèle à
// balises et l'écrit dans son span si elle a changé. {date} lit
// #spanCurrentDate, alimenté en arrière-plan comme les autres spans classiques.
function renderLifecycleInfosLine(now) {
    const span = document.getElementById('spanInfosTemplate');
    if (!span) return;
    const engine = lifecycleEngine();
    if (!engine) return;
    const values = {
        date: document.getElementById('spanCurrentDate')?.textContent ?? '',
        total: pkg.metadata?.numberOfCaches ?? 0,
    };
    for (const key of lifecycleCounterKeys()) values[key] = lifecycleCounter(key).valueAt(now);
    // Valeurs texte du moteur (page Parcours : date réelle du jour, heure,
    // distance) : elles priment sur la date du moteur, qui y est un quantum.
    Object.assign(values, engine.infosValues?.(now) || {});
    const text = renderInfosTemplate(engine.infosTemplate?.() ?? '', values, engine.infosTags);
    if (span.textContent !== text) span.textContent = text;
}

// Remet le compteur à une valeur exacte, sans animation.
function resetCacheCount(value = 0) {
    cacheCountAnimator.set(value);
    displayedCacheCount = value;
    pkg.updateNbCaches(value);
}

// Infos au repos, comme après un chargement ou un filtrage : la carte affiche
// de nouveau toute la sélection, le compteur et la date doivent la décrire —
// pas le jour où l'animation a été interrompue.
function showRestInfos() {
    resetCacheCount(Math.max(0, Number(pkg.metadata?.numberOfCaches) || 0));
    if (pkg.metadata?.endDate) pkg.updateCurrentDate(pkg.metadata.endDate);
    pkg.showStatsTotals?.();
    pkg.showZonesRest?.();
    // Au repos, le planing d'apparition des images est ignoré.
    pkg.syncImagesToRest?.();
}

// Pages « cycle de vie » : pose les compteurs sans animation et réécrit la
// ligne d'infos immédiatement (état au repos, début d'animation).
function resetLifecycleCounters(values = {}) {
    for (const key of lifecycleCounterKeys()) lifecycleCounter(key).set(values?.[key]);
    const primary = lifecyclePrimaryCount(sampleAppearClock());
    displayedCacheCount = primary;
    pkg.updateNbCaches(primary);
    renderLifecycleInfosLine(sampleAppearClock());
}

// Durée d'un jour d'animation, dans l'unité de l'horloge des points : temps vidéo
// pendant une capture image par image, temps réel sinon.
function animationMsPerDay() {
    if (isRecording) {
        const fps = Number(pkg.options.record.framesPerSec) || 30;
        const framesPerDay = Number(pkg.options.record.framesPerDay) || fps;
        return framesPerDay * 1000 / fps;
    }
    return Number(pkg.options.animation.timePerDay) || 1000;
}

function setPointsGlowing(active) {
    if (active === pointsGlowing) return;
    pointsGlowing = active;
    if (active) mapDirtyTracker.beginAnimation();
    else mapDirtyTracker.endAnimation();
}

// À appeler quand le compteur d'animations de mapDirtyTracker est remis à zéro.
function resetPointAppearAnimation() {
    pointsAppearing = false;
    pointsGlowing = false;
    trailAnimating = false;
    nameLabelsAnimating = false;
}

// Couche de points WebGL retirée pour de bon : détruite aussi. Retirée
// seulement, elle perdait son contexte WebGL mais gardait son worker ; le
// calcul de tampons lancé par le vidage de la source (juste avant) répondait
// ensuite à une couche sans contexte — « Cannot read properties of undefined
// (reading 'flushBufferData') » au lancement d'un aperçu. La destruction
// arrête le worker ; la source, partagée et réutilisée, n'est que détachée.
function dropWebGLLayer(layer) {
    if (!layer) return;
    map.removeLayer(layer);
    try { layer.dispose(); } catch (e) { console.warn('[clearMap] Couche non détruite :', e?.message || e); }
}

// supprime les points de la carte (centre et bordures si existantes)
export function clearMap(){
    evolutionPointsLoaded = false;
    // Garder vectorSource mais vider son contenu
    if (window.vectorSource) {
        window.vectorSource.clear(true);
    }

    // Retirer vectorLayer de la carte avant de perdre la référence
    dropWebGLLayer(vectorLayer);
    vectorLayer = undefined;
    dropWebGLLayer(posesActivityLayer);
    posesActivityLayer = undefined;
    // Couche DNF : même sort (un style changé la recrée aussi).
    if (window.dnfVectorSource) window.dnfVectorSource.clear();
    for (const layer of [dnfLayer, dnfRingLayer]) dropWebGLLayer(layer);
    dnfLayer = dnfRingLayer = undefined;
    dnfRingChecked = false;
    dnfStyleUsed = null;
    // Caches posées : idem (deux couches, une source).
    if (window.ownerVectorSource) window.ownerVectorSource.clear();
    for (const layer of [ownerLayer, ownerRingLayer]) dropWebGLLayer(layer);
    ownerLayer = ownerRingLayer = undefined;
    ownerRingChecked = false;

    // Supprimer les autres layers si nécessaire
    if (window.borderLayer) {
        map.removeLayer(window.borderLayer);
        window.borderLayer = undefined;
    }
    if (window.centerLayer) {
        map.removeLayer(window.centerLayer);
        window.centerLayer = undefined;
    }

    // Nettoyer les layers d'animation
    if (window.animationLayer) {
        window.animationLayer.setVisible(false);
        window.animationLayer = undefined;
    }
}


// ----------- ANIMATION DE LA CARTE  ------------
// Concatène points dans target sans spread : push(...points) passe chaque point
// en argument et dépasse la taille de pile au-delà de ~65k éléments (limite
// variable selon le navigateur), ce qui casse les très grosses journées.
function appendPoints(target, points) {
    if (!points) return target;
    for (let i = 0; i < points.length; i++) {
        target.push(points[i]);
    }
    return target;
}

// Fonction helper pour récupérer tous les points filtrés
function getAllFilteredPoints() {
    if (isLifecyclePage()) return features || [];
    const allPoints = [];
    if (pkg.pointsByDate) {
        for (const points of pkg.pointsByDate.values()) {
            appendPoints(allPoints, points);
        }
    }
    return allPoints;
}

// Date de début effective de l'animation : plage de l'onglet Animation, sinon
// première trouvaille de la sélection.
function animationStartDate() {
    return pkg.options.animation.dateStart instanceof Date
        ? pkg.options.animation.dateStart
        : pkg.metadata.startDate;
}

// Date de fin effective de l'animation : plage de l'onglet Animation, sinon
// dernière trouvaille de la sélection.
function animationEndDate() {
    return pkg.options.animation.dateEnd instanceof Date
        ? pkg.options.animation.dateEnd
        : pkg.metadata.endDate;
}

// --- Pas de timeline (day_steps.mjs) ------------------------------------------
//
// Durée imposée trop courte pour une image par jour : le plan (ui.js,
// refreshTimingPlan) regroupe les jours sans trouvaille en pas et les pose dans
// options.animation.daySteps ({ startDayNumber, dayCount, stepEnds }). Le
// moteur avance alors pas par pas : rythme, trajets et pauses de la caméra,
// images de la capture sont comptés en pas, et chaque pas affiche ses jours en
// un lot. Sans pas (cas courant), un pas vaut un jour.

// Pas applicables à la plage animée, ou null. Des pas posés pour une autre
// plage (dates changées depuis le dernier plan) sont ignorés.
function activeDaySteps() {
    if (isLifecyclePage()) return null;
    const steps = pkg.options.animation?.daySteps;
    if (!steps || !Array.isArray(steps.stepEnds) || steps.stepEnds.length === 0) return null;
    const start = animationStartDate();
    const end = animationEndDate();
    if (!(start instanceof Date) || !(end instanceof Date)) return null;
    if (steps.startDayNumber !== dateToDayNumber(start)) return null;
    if (steps.dayCount !== inclusiveDayCount(start, end)) return null;
    return steps;
}

// Indice dans la plage animée (0 = premier jour) d'une date.
function rangeDayIndex(date) {
    return dateToDayNumber(date) - dateToDayNumber(animationStartDate());
}

// Nombre d'unités de la timeline (pas, ou jours sans pas) de la plage.
function animationStepCount(start = animationStartDate(), end = animationEndDate()) {
    return activeDaySteps()?.stepEnds.length ?? inclusiveDayCount(start, end);
}

// Jours du pas qui commence à `date` (le pas qui la contient, depuis elle),
// bornés à `endDate` : un seul sans pas.
function stepDatesFrom(date, endDate = pkg.metadata.endDate) {
    const steps = activeDaySteps();
    const dates = [new Date(date)];
    if (!steps) return dates;
    const index = rangeDayIndex(date);
    const last = steps.stepEnds[stepIndexOfDay(steps.stepEnds, index)];
    for (let i = index + 1; i <= last; i++) {
        const next = new Date(dates[dates.length - 1]);
        next.setDate(next.getDate() + 1);
        if (next > endDate) break;
        dates.push(next);
    }
    return dates;
}

// Pas qui contient le jour dayNumber (numéro absolu) : indice de pas ou, sans
// pas, de jour dans la plage.
function stepIndexOfDayNumber(dayNumber) {
    const index = dayNumber - dateToDayNumber(animationStartDate());
    const steps = activeDaySteps();
    return steps ? stepIndexOfDay(steps.stepEnds, index) : index;
}

// Simulation de la caméra (par jour) ramenée aux pas : un pas ne contient
// jamais qu'un jour de trouvailles, donc au plus un trajet — la suite des
// décisions est identique, seul l'instant de chaque trajet change.
function steppedCameraSimulation(simulation) {
    const steps = activeDaySteps();
    if (!simulation || !steps) return simulation;
    const journeysByDay = compactBySteps(simulation.journeysByDay, steps.stepEnds);
    return {
        ...simulation,
        dayCount: steps.stepEnds.length,
        journeysByDay,
        travelMsByDay: compactBySteps(simulation.travelMsByDay, steps.stepEnds,
            (values) => values.reduce((sum, ms) => sum + (Number(ms) || 0), 0)),
        hasPointsByDay: compactBySteps(simulation.hasPointsByDay, steps.stepEnds,
            (values) => values.some(Boolean)),
        leadMs: journeysByDay[0] ? journeysByDay[0].totalDurationMs : 0,
    };
}

// Plan (ui.js) : jours de la plage animée qui ont des trouvailles — points
// affichés ou locationless masquées, qui montent le compteur. null sans plage.
export function animationDayEventFlags() {
    const start = animationStartDate();
    const end = animationEndDate();
    if (!(start instanceof Date) || !(end instanceof Date) || end < start || !pkg.pointsByDate) return null;
    const count = inclusiveDayCount(start, end);
    const flags = new Array(count).fill(false);
    const startDay = dateToDayNumber(start);
    const mark = (index) => {
        if (!index) return;
        for (const key of index.keys()) {
            const i = dateToDayNumber(new Date(key)) - startDay;
            if (i >= 0 && i < count) flags[i] = true;
        }
    };
    mark(pkg.pointsByDate);
    mark(pkg.hiddenPointsByDate);
    return { startDayNumber: startDay, dayCount: count, flags };
}

// Pages « cycle de vie » dont les panneaux Stats comptent des trouvailles
// jour après jour (accumulateStatsForDates) : Mes poses (trouvailles reçues)
// et Parcours (étapes atteintes). Évolution s'initialise au premier lot.
function lifecycleCountsFinds() {
    return isPosesPage() || isParcoursPage();
}

// Panneaux de stats : l'accumulateur repart des caches antérieures à la date
// de début, comme la carte et le compteur. Appelé par les TROIS démarrages
// (aperçu, capture image par image, MediaRecorder) : un oubli ferait partir
// la vidéo des compteurs laissés par l'aperçu. Même garde pour le planing
// d'apparition des images : état instantané au jour précédent le départ.
function resetStatsPanelsForAnimation() {
    try {
        pkg.resetStatsForAnimation?.({
            startDate: animationStartDate(),
            endDate: animationEndDate(),
            highlightMs: animationMsPerDay(),
        });
    } catch (e) { console.warn('resetStatsForAnimation error:', e); }
    try { pkg.resetImagesForAnimation?.(animationStartDate()); }
    catch (e) { console.warn('resetImagesForAnimation error:', e); }
    // Couche de zones : état au jour précédant le départ, échelle de la fin.
    try { pkg.resetZonesForAnimation?.({ startDate: animationStartDate() }); }
    catch (e) { console.warn('resetZonesForAnimation error:', e); }
}

// Fonction helper pour récupérer tous les points filtrés jusqu'à la date de début d'animation
function getFilteredPointsAtStart() {
    // Mode Évolution : toutes les caches sont dans la source dès le départ.
    if (isLifecyclePage()) return features || [];
    const allPoints = [];
    if (pkg.pointsByDate) {
        // Utiliser la date de début d'animation comme limite supérieure
        const startDate = animationStartDate();

        for (const [dateKey, points] of pkg.pointsByDate.entries()) {
            const date = new Date(dateKey);
            if (date < startDate) {
                appendPoints(allPoints, points);
            }
        }
    }
    return allPoints;
}

// --- Saut : objets carte réutilisés d'un saut à l'autre ---------------------
//
// Un saut reconstruisait toute la carte : conversion GeoJSON → objets carte
// de chaque trouvaille jusqu'à la date, vidage puis remplissage de la source
// — ~70 ms pour 10 000 points, à chaque frame d'un glissement (mesuré en
// 2026-10 : conversion ~25 ms, vidage ~25 ms, ajout ~20 ms). Les objets sont
// désormais créés une fois par jour et par révision de l'index ; tant que
// rien d'autre n'a touché la source depuis le dernier saut, seuls les jours
// compris entre l'ancienne et la nouvelle position sont ajoutés ou retirés.

// { revision, entries: [{ list, features }], days (triés), counts (cumul) }
let seekIndex = null;
// La source contient exactement les `count` premiers jours de seekIndex —
// valable tant que source et révision de la source n'ont pas bougé.
let seekShown = null;
let seekFormat = null;

function seekPointIndex() {
    const revision = pkg.pointsByDateRevision;
    if (seekIndex?.revision === revision) return seekIndex;
    const entries = [];
    if (pkg.pointsByDate) {
        for (const [dateKey, list] of pkg.pointsByDate.entries()) {
            const day = dateToDayNumber(new Date(dateKey));
            if (list?.length && Number.isFinite(day)) entries.push({ day, list, features: null });
        }
    }
    entries.sort((a, b) => a.day - b.day);
    const counts = [0];
    for (const entry of entries) counts.push(counts[counts.length - 1] + entry.list.length);
    seekIndex = { revision, entries, days: entries.map((entry) => entry.day), counts };
    seekShown = null;
    return seekIndex;
}

function seekFeaturesOf(entry) {
    if (!entry.features) {
        const first = entry.list[0];
        if (typeof first?.getGeometry === 'function') {
            entry.features = entry.list;
        } else {
            seekFormat ??= new ol.format.GeoJSON();
            entry.features = seekFormat.readFeatures({ type: 'FeatureCollection', features: entry.list }, {
                dataProjection: 'EPSG:4326',
                featureProjection: 'EPSG:3857',
            });
        }
    }
    return entry.features;
}

function seekFeaturesBetween(entries, from, to) {
    const out = [];
    for (let i = from; i < to; i++) appendPoints(out, seekFeaturesOf(entries[i]));
    return out;
}

// Carte à la fin du jour `day` (numéro de jour) ; renvoie le nombre de
// points affichés.
function seekPointsToDay(day) {
    const index = seekPointIndex();
    const target = countDaysUpTo(index.days, day);
    const source = window.vectorSource;
    const incremental = !!source && !!vectorLayer
        && seekShown?.source === source
        && seekShown.sourceRevision === source.getRevision()
        && map.getLayers().getArray().includes(vectorLayer);
    if (incremental) {
        const shown = seekShown.count;
        if (target > shown) {
            displayWebGLPoints(seekFeaturesBetween(index.entries, shown, target), pkg.options.point);
        } else if (target < shown) {
            source.removeFeatures(seekFeaturesBetween(index.entries, target, shown));
        }
    } else {
        if (source) source.clear();
        if (target > 0) displayWebGLPoints(seekFeaturesBetween(index.entries, 0, target), pkg.options.point);
    }
    // DNF du jour, dans leur propre couche (la source des trouvailles et sa
    // révision, mémorisée ci-dessous, n'en sont pas touchées).
    syncDnfToDay(day);
    syncOwnerToDay(day);
    const after = window.vectorSource;
    seekShown = after ? { source: after, sourceRevision: after.getRevision(), count: target } : null;
    return index.counts[target];
}

// --- Points DNF (dnf_data.js, docs/logs-geocaching.md) ----------------------
//
// Dans leur propre couche, sous les trouvailles, et hors de pointsByDate :
// ni compteur, ni Stats, ni chronologie ne les voient. Ajoutés et retirés ici
// selon le jour montré — un DNF disparaît le jour où sa trouvaille apparaît.
// L'état se recale sur la source réelle (hasFeature) : un vidage de la carte
// par un autre chemin ne laisse pas de fantôme.

const dnfShown = new Set();
// DNF trouvés en train de s'effacer : objet carte -> fin de l'effacement
// (horloge des points). Retirés de la source à la synchronisation suivante.
const dnfVanishing = new Map();
// Dernier jour synchronisé : les flashs de DNF répétés couvrent
// ]dnfSyncedDay, jour] (même motif que ownerSyncedDay).
let dnfSyncedDay = -Infinity;
let dnfFormat = null;

function dnfOlFeature(entry) {
    if (!entry.ol) {
        dnfFormat ??= new ol.format.GeoJSON();
        entry.ol = dnfFormat.readFeature(entry.feature, {
            dataProjection: 'EPSG:4326',
            featureProjection: 'EPSG:3857',
        });
    }
    return entry.ol;
}

// Flash d'un DNF qui apparaît : celui des trouvailles (« same », défaut du
// thème) ou son flash propre (pkg.options.flash.dnf). null : pas de flash.
function dnfFlashOptions(findFlash) {
    const own = pkg.options.flash?.dnf;
    const options = !own || own.mode === 'same' ? findFlash : own;
    if (!options || !options.mode || options.mode === 'none') return null;
    if (options === own) {
        if (!own.rgb && own.color) own.rgb = pkg.hexToRgb(own.color);
        if (!own.border_rgb && own.border_color) own.border_rgb = pkg.hexToRgb(own.border_color);
    }
    return options;
}

// Célébration d'un DNF trouvé (pkg.options.flash.dnf_found), facultative.
function dnfFoundFlashOptions() {
    const options = pkg.options.flash?.dnf_found;
    if (!options || !options.mode || options.mode === 'none') return null;
    if (!options.rgb && options.color) options.rgb = pkg.hexToRgb(options.color);
    if (!options.border_rgb && options.border_color) options.border_rgb = pkg.hexToRgb(options.border_color);
    return options;
}

// `flash` : { findFlash, record } pendant l'animation — chaque DNF qui
// apparaît y joue son flash, chaque nouvelle tentative sur une cache déjà
// affichée le rejoue, chaque DNF trouvé s'efface (et peut célébrer) ;
// absent (départ, saut, repos) : ajouts et retraits immédiats, sans flash.
// Couche DNF créée à la demande, sous celle des trouvailles (zIndex 1000 <
// 1001), avec son style propre (thème points.dnf_*) et les mêmes variables
// (horloge des points) ; l'anneau des icônes, à la couleur du contour, est
// une couche dessous (999.9) — même motif que les caches posées.
function ensureDnfLayer() {
    if (!window.dnfVectorSource) window.dnfVectorSource = new ol.source.Vector({ wrapX: true });
    const source = window.dnfVectorSource;
    if (!dnfLayer) {
        dnfStyleUsed = buildPointStyle(pkg.options.point, { dnf: true });
        dnfLayer = new ol.layer.WebGLPoints({
            source,
            style: dnfStyleUsed,
            variables: pointStyleVariables,
            zIndex: 1000,
            visible: !soloActive(),
        });
    }
    if (!dnfRingChecked) {
        dnfRingChecked = true;
        const ringStyle = buildDnfRingStyle(pkg.options.point);
        if (ringStyle) {
            dnfRingLayer = new ol.layer.WebGLPoints({
                source,
                style: ringStyle,
                variables: pointStyleVariables,
                zIndex: 999.9,
                visible: !soloActive(),
            });
        }
    }
    const onMap = map.getLayers().getArray();
    for (const layer of [dnfRingLayer, dnfLayer]) {
        if (layer && !onMap.includes(layer)) map.addLayer(layer);
    }
    if (!pointAppearListenerKey) {
        pointAppearListenerKey = map.on('precompose', updatePointAppearClock);
    }
    return source;
}

function displayDnfPoints(olFeatures, appear = null) {
    const source = ensureDnfLayer();
    setAppearAttributes(olFeatures, olFeatures, true, pkg.options.point, appear);
    source.addFeatures(olFeatures);
}

function syncDnf(isVisible, day, appear = null, flash = null) {
    if (isLifecyclePage()) return;
    const entries = pkg.getDnfEntries?.() || [];
    const from = dnfSyncedDay;
    dnfSyncedDay = day;
    if (!entries.length && !dnfShown.size && !dnfVanishing.size) return;
    const source = window.dnfVectorSource;
    const now = sampleAppearClock();

    // Effacements terminés — ou tous, hors animation.
    const done = [];
    for (const [feature, until] of dnfVanishing) {
        if (!flash || until <= now) {
            dnfVanishing.delete(feature);
            if (source?.hasFeature(feature)) done.push(feature);
        }
    }
    if (done.length) source.removeFeatures(done);

    const wanted = new Set();
    const toAdd = [];
    const revisit = [];     // caches déjà affichées recevant un autre DNF
    for (const entry of entries) {
        if (!isVisible(entry)) continue;
        const feature = dnfOlFeature(entry);
        wanted.add(feature);
        if (dnfVanishing.delete(feature)) {
            feature.set('vanish', DNF_NOT_VANISHING);     // revenu avant la fin
        } else if (!source || !source.hasFeature(feature)) {
            feature.set('vanish', DNF_NOT_VANISHING, true);
            toAdd.push(feature);
        } else if (flash && day > from && dnfRevisitBetween(entry, from, day)) {
            revisit.push(feature);
        }
    }
    const leaving = [];
    for (const feature of dnfShown) {
        if (!wanted.has(feature) && source?.hasFeature(feature)) leaving.push(feature);
    }
    if (leaving.length && flash) {
        // Animation : la trouvaille arrive, le DNF s'efface puis sera retiré.
        for (const feature of leaving) {
            feature.set('vanish', now);
            dnfVanishing.set(feature, now + POINT_DISAPPEAR_MS);
        }
        extendPointsAnimation(now + POINT_DISAPPEAR_MS);
        dnfVanishedTotal += leaving.length;
        const celebration = dnfFoundFlashOptions();
        if (celebration) {
            pushFeatureFlashes(leaving, celebration, flash.record, false);
            for (let i = 0; i < leaving.length; i++) dnfCelebrationLog.push(celebration.mode);
            if (dnfCelebrationLog.length > 200) dnfCelebrationLog.splice(0, dnfCelebrationLog.length - 200);
        }
    } else if (leaving.length) {
        source.removeFeatures(leaving);
    }
    dnfShown.clear();
    for (const feature of wanted) dnfShown.add(feature);
    if (toAdd.length) {
        displayDnfPoints(toAdd, appear);
        const options = flash ? dnfFlashOptions(flash.findFlash) : null;
        if (options) {
            pushFeatureFlashes(toAdd, options, flash.record, false);
            for (let i = 0; i < toAdd.length; i++) dnfFlashLog.push(options.mode);
            if (dnfFlashLog.length > 200) dnfFlashLog.splice(0, dnfFlashLog.length - 200);
        }
    }
    // Un DNF de plus sur une cache déjà affichée : le point rejoue le même
    // flash qu'à l'apparition (chaque tentative est un déplacement).
    if (revisit.length) {
        const options = dnfFlashOptions(flash.findFlash);
        if (options) {
            pushFeatureFlashes(revisit, options, flash.record, false);
            for (let i = 0; i < revisit.length; i++) dnfFlashLog.push(options.mode);
            if (dnfFlashLog.length > 200) dnfFlashLog.splice(0, dnfFlashLog.length - 200);
        }
    }
    // DNF trouvé le jour même (option dnf_same_day_display) : jamais affiché
    // sinon (il disparaît le jour où il apparaît) — il s'affiche un instant,
    // s'efface comme tout DNF résolu et joue la célébration si elle est
    // réglée. Jamais au départ ni lors d'un saut (pas de `flash`).
    if (flash && day > from && pkg.isDnfSameDayDisplay?.()) {
        const sameDay = [];
        for (const entry of entries) {
            if (dnfSameDayResolved(entry, from, day)) sameDay.push(dnfOlFeature(entry));
        }
        if (sameDay.length) {
            for (const feature of sameDay) {
                feature.set('vanish', now);
                dnfVanishing.set(feature, now + POINT_DISAPPEAR_MS);
            }
            displayDnfPoints(sameDay, appear);
            extendPointsAnimation(now + POINT_DISAPPEAR_MS);
            dnfVanishedTotal += sameDay.length;
            const celebration = dnfFoundFlashOptions();
            if (celebration) {
                pushFeatureFlashes(sameDay, celebration, flash.record, false);
                for (let i = 0; i < sameDay.length; i++) dnfCelebrationLog.push(celebration.mode);
                if (dnfCelebrationLog.length > 200) dnfCelebrationLog.splice(0, dnfCelebrationLog.length - 200);
            }
        }
    }
}

// Jour auquel la couche DNF est synchronisée (numéro de jour) : dernier
// jour animé, ou fin de la fenêtre de découverte au repos — Infinity quand
// la sélection n'a pas de borne. La ligne d'infos y lit ses compteurs DNF
// ({dnf}, {dnf_resolus} de infos_template.mjs).
export function dnfCurrentDay() {
    return dnfSyncedDay;
}

// Relevé pour les tests : DNF présents sur la carte, en train de s'effacer,
// forme des derniers flashs d'apparition et des célébrations (200 au plus).
const dnfFlashLog = [];
const dnfCelebrationLog = [];
let dnfVanishedTotal = 0;
export function getDnfDebugState() {
    return {
        shown: dnfShown.size,
        day: dnfSyncedDay,
        vanishing: dnfVanishing.size,
        vanished: dnfVanishedTotal,
        flashes: dnfFlashLog.slice(),
        celebrations: dnfCelebrationLog.slice(),
        ring: !!dnfRingLayer && map.getLayers().getArray().includes(dnfRingLayer),
        style: dnfStyleUsed,
    };
}

// Carte à la fin du jour `day` (animation, saut de la chronologie).
export function syncDnfToDay(day, appear = null, flash = null) {
    syncDnf((entry) => dnfVisibleAt(entry, day), day, appear, flash);
}

// Carte au repos : état à la fin de la fenêtre « Période de découverte » —
// borne déplacée s'il y en a une, sinon la dernière trouvaille de la
// sélection. Un DNF résolu avant cette fin a laissé place à sa trouvaille.
export function syncDnfStatic() {
    const bound = pkg.movedDiscoveryBounds?.().end;
    const end = bound ? isoToDayNumber(bound)
        : pkg.metadata?.endDate instanceof Date ? dateToDayNumber(pkg.metadata.endDate) : NaN;
    const endDay = Number.isFinite(end) ? end : Infinity;
    syncDnf((entry) => dnfVisibleStatic(entry, endDay), endDay);
}

// --- Caches posées (owner_data.js, docs/logs-geocaching.md) ------------------
//
// Dans leurs propres couches, entre les DNF et les trouvailles, hors de
// pointsByDate. Une cache posée apparaît à sa publication puis reste : son
// état (actif, désactivé, archivé) est l'attribut 'pstate', réécrit les jours
// où il change, que le style grise comme sur la page Mes poses. Les étapes
// du poseur jouent leur flash (pkg.options.flash.owner), un par cache et par
// lot de jours, le plus marquant l'emporte.

const ownerShown = new Set();
// Dernier jour synchronisé : les flashs d'un lot couvrent ]ownerSyncedDay, jour].
let ownerSyncedDay = -Infinity;
let ownerFormat = null;
// Options de flash résolues par type, pour une animation (l'identité des
// options regroupe les flashs) ; vidées à chaque départ, saut ou repos.
let ownerFlashResolved = null;
const ownerFlashLog = [];
let ownerStateChanges = 0;

function ownerOlFeature(entry) {
    if (!entry.ol) {
        ownerFormat ??= new ol.format.GeoJSON();
        entry.ol = ownerFormat.readFeature(entry.feature, {
            dataProjection: 'EPSG:4326',
            featureProjection: 'EPSG:3857',
        });
    }
    return entry.ol;
}

function ownerFlashOptionsByKind() {
    if (!ownerFlashResolved) {
        ownerFlashResolved = new Map();
        for (const kind of OWNER_FLASH_KINDS) ownerFlashResolved.set(kind, resolveOwnerFlash(kind, pkg.options.flash));
    }
    return ownerFlashResolved;
}

// Couches créées à la demande : les points (forme et contour propres en
// vectoriel, icône en mode icônes) au-dessus des DNF, sous les trouvailles
// (zIndex 1000 < 1000,6 < 1001), et en mode icônes l'anneau à la couleur du
// contour juste dessous. Même horloge et mêmes variables que les trouvailles.
function ensureOwnerLayers() {
    if (!window.ownerVectorSource) window.ownerVectorSource = new ol.source.Vector({ wrapX: true });
    const source = window.ownerVectorSource;
    if (!ownerLayer) {
        ownerLayer = new ol.layer.WebGLPoints({
            source,
            style: buildPointStyle(pkg.options.point, { owner: true }),
            variables: pointStyleVariables,
            zIndex: 1000.6,
            visible: !soloActive(),
        });
    }
    if (!ownerRingChecked) {
        ownerRingChecked = true;
        const ringStyle = buildOwnerRingStyle(pkg.options.point);
        if (ringStyle) {
            ownerRingLayer = new ol.layer.WebGLPoints({
                source,
                style: ringStyle,
                variables: pointStyleVariables,
                zIndex: 1000.5,
                visible: !soloActive(),
            });
        }
    }
    const onMap = map.getLayers().getArray();
    for (const layer of [ownerRingLayer, ownerLayer]) {
        if (layer && !onMap.includes(layer)) map.addLayer(layer);
    }
    if (!pointAppearListenerKey) {
        pointAppearListenerKey = map.on('precompose', updatePointAppearClock);
    }
    return source;
}

function displayOwnerPoints(olFeatures, appear = null) {
    const source = ensureOwnerLayers();
    setAppearAttributes(olFeatures, olFeatures, true, pkg.options.point, appear);
    source.addFeatures(olFeatures);
}

// `flash` : { findFlash, record } pendant l'animation ; absent (départ, saut,
// repos) : ajouts, retraits et états immédiats, sans flash.
function syncOwner(isVisible, day, appear = null, flash = null) {
    if (isLifecyclePage()) return;
    if (!flash) ownerFlashResolved = null;
    const entries = pkg.getOwnerEntries?.() || [];
    const from = ownerSyncedDay;
    ownerSyncedDay = day;
    if (!entries.length && !ownerShown.size) return;
    const source = window.ownerVectorSource;
    const resolved = flash && day > from ? ownerFlashOptionsByKind() : null;
    const flashOn = resolved ? (kind) => !!resolved.get(kind) : null;

    const wanted = new Set();
    const toAdd = [];
    const flashes = new Map();       // options -> objets carte
    for (const entry of entries) {
        if (!isVisible(entry)) continue;
        const feature = ownerOlFeature(entry);
        wanted.add(feature);
        const state = ownerStateAt(entry, day);
        if (!source || !source.hasFeature(feature)) {
            // Attribut posé avant l'ajout : le layer le lit à l'insertion.
            feature.set('pstate', state, true);
            toAdd.push(feature);
        } else if (feature.get('pstate') !== state) {
            feature.set('pstate', state);
            ownerStateChanges++;
        }
        if (resolved) {
            const kind = ownerFlashBetween(entry, from, day, flashOn);
            if (kind) {
                const options = resolved.get(kind);
                const list = flashes.get(options) || [];
                list.push(feature);
                flashes.set(options, list);
                ownerFlashLog.push(kind);
            }
        }
    }
    const leaving = [];
    for (const feature of ownerShown) {
        if (!wanted.has(feature) && source?.hasFeature(feature)) leaving.push(feature);
    }
    if (leaving.length) source.removeFeatures(leaving);
    ownerShown.clear();
    for (const feature of wanted) ownerShown.add(feature);
    if (toAdd.length) displayOwnerPoints(toAdd, appear);
    for (const [options, list] of flashes) pushFeatureFlashes(list, options, flash.record, false);
    if (ownerFlashLog.length > 200) ownerFlashLog.splice(0, ownerFlashLog.length - 200);
}

// Relevé pour les tests : caches posées sur la carte et leur état, types des
// derniers flashs (200 au plus), changements d'état appliqués, anneau présent.
// Tests : la couche de lueur d'activité de Mes poses est sur la carte.
export function posesActivityLayerShown() {
    return !!posesActivityLayer && map.getLayers().getArray().includes(posesActivityLayer);
}

export function getOwnerDebugState() {
    const shownFeatures = window.ownerVectorSource?.getFeatures() || [];
    return {
        shown: ownerShown.size,
        day: ownerSyncedDay,
        states: Object.fromEntries(shownFeatures.map((f) => [f.get('gc_code'), f.get('pstate')])),
        flashes: ownerFlashLog.slice(),
        stateChanges: ownerStateChanges,
        ring: !!ownerRingLayer && map.getLayers().getArray().includes(ownerRingLayer),
    };
}

// Carte à la fin du jour `day` (animation, saut de la chronologie).
export function syncOwnerToDay(day, appear = null, flash = null) {
    syncOwner((entry) => ownerVisibleAt(entry, day), day, appear, flash);
}

// Carte au repos : toutes les caches posées de la sélection, dans leur état
// à la fin de la période choisie — leur état actuel sans borne de fin
// déplacée (la fin par défaut est la dernière trouvaille, souvent antérieure
// au dernier archivage).
export function syncOwnerStatic() {
    // Fin de la fenêtre « Période de découverte » (borne déplacée, sinon la
    // dernière trouvaille) : elle borne l'état — grisée à cette date — et le
    // trait, pas la présence (une cache posée ne disparaît jamais).
    const bound = pkg.movedDiscoveryBounds?.().end;
    let endDay = bound ? isoToDayNumber(bound) : NaN;
    if (!Number.isFinite(endDay)
        && pkg.dateBoundsAtDefault?.()?.findEnd === false
        && pkg.metadata?.endDate instanceof Date) {
        endDay = dateToDayNumber(pkg.metadata.endDate);
    }
    if (!Number.isFinite(endDay)) endDay = Infinity;
    syncOwner(() => true, endDay);
}

// Contenu du popup d'une cache posée (au repos : état affiché sur la carte).
// Concaténation, pas de gabarit imbriqué (lexer Babel).
function ownerPopupHtml(feature, props, { gcEsc, linkHref, nameLabel, type, cont, dif, ter, fmtPopupDate, t }) {
    const appearDate = fmtPopupDate(props.date_find);
    const appearText = {
        0: t('Publiée le ${date}', { date: appearDate }),
        1: t('Posée le ${date}', { date: appearDate }),
        2: t('Trouvée avant sa publication le ${date}', { date: appearDate }),
        3: t('Premier log le ${date}', { date: appearDate }),
    };
    const stateText = { 0: t('Active'), 1: t('Désactivée'), 2: t('Archivée') };
    const events = Array.isArray(props.owner_events) ? props.owner_events : [];
    const shownDay = ownerSyncedDay;
    let last = null;
    for (const pair of events) {
        if (pair?.[1] !== 'maintenance') continue;
        const date = pkg.parseLocalDate?.(pair[0]);
        if (date && dateToDayNumber(date) > shownDay) break;
        last = pair[0];
    }
    const maintenanceText = last
        ? t('Dernière maintenance le ${date}', { date: fmtPopupDate(last) })
        : t('Aucune maintenance enregistrée');
    const titleHtml = (linkHref
        ? '<a href=' + JSON.stringify(linkHref) + ' target="_blank" rel="noopener noreferrer" class="gc-popup-link">' + gcEsc + '</a>'
        : gcEsc) + ' - ' + nameLabel;
    return '<div class="gc-popup-title">' + titleHtml + '</div>'
        + '<div>' + (type || '-') + ', ' + (cont || '-') + ', ' + (dif || '-') + '/' + (ter || '-') + '</div>'
        + '<div>' + sanitize(t('Ma cache')) + '</div>'
        + '<div>' + sanitize(appearText[props.appear_source] || appearText[0]) + '</div>'
        + '<div>' + sanitize(stateText[feature.get('pstate')] || stateText[0]) + '</div>'
        + '<div>' + sanitize(maintenanceText) + '</div>'
        + ownerStatsLinkHtml(props.gc_code, t);
}

// Lien vers la fiche de la cache sur la page Statistiques (« ?cache= »,
// stats_page_data.js › loadPage) — même lien que la bulle de Mes poses
// (poses_data.js › posesCacheStatsLink). Libellé résolu hors gabarit
// (extracteur Babel).
function ownerStatsLinkHtml(code, t) {
    if (!code) return '';
    const label = t('Statistiques de cette cache');
    return '<div class="gc-popup-stats"><a href="/stats?cache=' + encodeURIComponent(String(code))
        + '" class="gc-popup-stats-link"><i class="ti ti-chart-bar" aria-hidden="true"></i> '
        + sanitize(label) + '</a></div>';
}

// Caches comptées sans point (locationless masquées) sur un lot de jours :
// l'animation les fait monter dans le compteur à leur date de trouvaille,
// comme les caches affichées, mais sans rien dessiner (bdd.js les indexe dans
// hiddenPointsByDate plutôt que pointsByDate).
function countHiddenPointsFor(dates) {
    const index = pkg.hiddenPointsByDate;
    if (!index || index.size === 0) return 0;
    let n = 0;
    for (const date of dates) {
        n += index.get(date.toDateString())?.length || 0;
    }
    return n;
}

// Locationless masquées antérieures à la date de début d'animation : déjà
// « trouvées », elles rejoignent le compteur initial comme les points visibles
// de getFilteredPointsAtStart.
function countHiddenPointsBefore(startDate) {
    const index = pkg.hiddenPointsByDate;
    if (!index || index.size === 0 || !(startDate instanceof Date)) return 0;
    let n = 0;
    for (const [dateKey, points] of index.entries()) {
        const date = new Date(dateKey);
        if (date < startDate) n += points.length;
    }
    return n;
}

// Compteur de départ de l'animation : caches affichées avant la date de début
// + locationless masquées du même passé.
function initialCacheCount() {
    return getFilteredPointsAtStart().length + countHiddenPointsBefore(animationStartDate());
}

function getExtraEndMs() {
    const extraSeconds = Number(pkg.options?.animation?.extraEndSeconds) || 0;
    return Math.max(0, extraSeconds) * 1000;
}

// Ratio de pixels device utilisé pour la capture (borné pour éviter des sorties démesurées).
// OpenLayers rend la carte en pixels device ; capturer à ce ratio évite le flou HiDPI.
function getCaptureDpr() {
    return Math.max(1, Math.min(3, window.devicePixelRatio || 1));
}

// Rendu haute résolution du pipeline « images » (voir capture_resolution.mjs).
// Tant qu'il est actif, la carte est rendue à cette densité : c'est elle qui
// dimensionne les frames et les overlays, à la place de celle de l'écran.
let highResRatio = null;
let highResPreviousPixelRatio = null;

// ---------------------------------------------------------------------------
// Export PNG de la carte (bouton « Exporter la carte en image » de l'onglet
// Zones) : une frame composite identique à celle de la vidéo — fonds, zones,
// points et trajet visibles, légende des zones, panneaux et cartouches.
// « Zones seules » donne donc une image épurée, et en pause c'est le jour
// montré qui est capturé.
let mapExportCanvas = null;
export async function exportMapImage() {
    if (!map) return false;
    // Haute résolution : la densité réglée pour la vidéo. Pendant un
    // enregistrement, elle est déjà posée — ne pas y toucher.
    const capturing = isRecordingActive();
    if (!capturing) beginHighResCapture({ multiplier: 1 });
    try {
        await mapHooks()?.captureReady?.(getCaptureRatio());
        const viewport = map.getViewport();
        const allCanvases = viewport.querySelectorAll('canvas');
        const rect = viewport.getBoundingClientRect();
        const dpr = getCaptureRatio();
        const w = Math.max(1, Math.floor(rect.width * dpr));
        const h = Math.max(1, Math.floor(rect.height * dpr));
        if (!mapExportCanvas) mapExportCanvas = document.createElement('canvas');
        if (mapExportCanvas.width !== w || mapExportCanvas.height !== h) {
            mapExportCanvas.width = w;
            mapExportCanvas.height = h;
        }
        const ctx = mapExportCanvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        // Chaque canvas OL couvre le même viewport : l'étirer à la densité de
        // capture mappe correctement les sources de résolution différente.
        allCanvases.forEach((c) => { if (c.width > 0 && c.height > 0) ctx.drawImage(c, 0, 0, w, h); });
        // Légende des zones, panneaux, images et cartouches — comme la vidéo.
        pkg.addZoneLegendToCanvas?.(ctx, w, h, dpr);
        pkg.addStatsPanelsToCanvas?.(ctx, w, h, dpr);
        pkg.addImagePanelsToCanvas?.(ctx, w, h, dpr, sampleAppearClock());
        addOverlaysToCanvas(ctx, w, h, dpr);
        // Attribution du fond de carte, peinte dans la frame : obligation de
        // licence — le contrôle DOM d'OpenLayers n'entre pas dans la capture.
        drawBasemapAttribution(ctx, w, h, dpr);
        const blob = await new Promise((resolve) => mapExportCanvas.toBlob(resolve, 'image/png'));
        if (!blob) return false;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `mygcflow-carte-${new Date().toISOString().slice(0, 10)}.png`;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        return true;
    } finally {
        if (!capturing) endHighResCapture();
    }
}

// Densité à laquelle la frame courante est composée.
function getCaptureRatio() {
    return highResRatio || getCaptureDpr();
}

// Fait rendre la carte à la densité demandée. OpenLayers relit `pixelRatio_` à
// chaque frame : lui donner une valeur plus élevée revient à brancher un écran
// plus fin — tuiles d'un zoom plus fin, vecteurs et textes redessinés, tailles
// de points mises à l'échelle — sans toucher à la mise en page ni au cadrage.
//
// `pixelRatio_` est interne à OpenLayers (10.6 vendoré ici, donc figé) : on
// vérifie qu'il existe et que les canvas ont bien grandi, faute de quoi on
// repart à la densité de l'écran plutôt que de produire une vidéo étirée.
function beginHighResCapture({ multiplier = 1 } = {}) {
    endHighResCapture();
    const viewport = map.getViewport();
    const rect = viewport.getBoundingClientRect();
    const plan = captureRatioFor({
        cssWidth: rect.width,
        cssHeight: rect.height,
        devicePixelRatio: getCaptureDpr(),
        resolution: pkg.options.record?.captureResolution,
        // Facteur d'échelle du mode MediaRecorder : même calcul pour les deux
        // pipelines, donc même définition de « résolution de sortie ».
        multiplier,
    });
    if (plan.ratio <= getCaptureDpr() + 1e-9) return plan;
    if (typeof map.pixelRatio_ !== 'number') {
        console.warn('[RECORD] Rendu haute résolution indisponible (OpenLayers a changé) : capture à la densité de l\'écran.');
        return null;
    }

    // Canevas d'OpenLayers seulement : en vue 3D du Parcours, le premier
    // canevas du viewport est celui de MapLibre (suivi par captureReady), et
    // il peut n'y avoir aucun canevas OpenLayers au départ (couches masquées)
    // — rien à comparer alors.
    const olCanvas = () => viewport.querySelector('.ol-layers canvas');
    const before = olCanvas()?.width || 0;
    highResPreviousPixelRatio = map.pixelRatio_;
    map.pixelRatio_ = plan.ratio;
    map.updateSize();
    map.renderSync();
    const after = olCanvas()?.width || 0;
    if (before > 0 && after <= before) {
        console.warn('[RECORD] Rendu haute résolution sans effet : retour à la densité de l\'écran.');
        endHighResCapture();
        return null;
    }
    highResRatio = plan.ratio;
    dbgMapgl('[RECORD] Capture en', plan.width + 'x' + plan.height, '(densité', plan.ratio + ')');
    return plan;
}

// Remet la carte à la densité de l'écran. Appelée à la fin de la capture comme
// sur tous les chemins d'abandon : sans cela, l'aperçu resterait rendu en 4x.
function endHighResCapture() {
    if (highResPreviousPixelRatio === null) return;
    try {
        map.pixelRatio_ = highResPreviousPixelRatio;
        map.updateSize();
        map.renderSync();
    } catch (e) {
        console.warn('[RECORD] Restauration de la densité de rendu échouée:', e);
    }
    highResPreviousPixelRatio = null;
    highResRatio = null;
}

function finalizeAnimationEnd() {
    // Toutes les dates ont été déroulées : la carte affiche de nouveau la totalité
    // des points filtrés, un changement de style peut repartir de `features`.
    animationInProgress = false;
    animationDatesComplete = false;
    // La piste de caméra n'existe que pendant l'animation : hors de celle-ci
    // l'état piste doit être nul (la cible réactive resterait sinon inhibée).
    cameraTrack = null;
    cameraTrackStartAt = null;
    if (isLifecyclePage()) endLifecycleTimeline();

    // Fin RÉELLE de l'animation atteinte. En mode MediaRecorder, c'est ici qu'il
    // faut arrêter le recorder : le setTimeout théorique se désynchronise dès que
    // le rendu rame (l'animation prend du retard) et tronque la vidéo. On stoppe
    // depuis la fin réelle, après un court "tail" pour figer la dernière frame.
    if (isMediaRecording) {
        // Les contrôles reviennent au repos plus bas, alors que le gel de fin
        // puis le traitement restent à faire : Enregistrer attend leur terme.
        setVideoProcessing(true);
        // Annuler le filet de sécurité théorique
        mrSafetyTimer.clear();
        const tailMs = Math.max(0, Number(mrTailMs) || 0);
        if (tailMs > 0) {
            // Suspendable : une pause « onglet masqué » pendant le gel ne doit
            // pas écouler le tail sans rien enregistrer.
            mrTailTimer.arm(tailMs);
        } else if (isMediaRecording) {
            stopMediaRecorderPipeline(true);
        }
    }

    // Couper la musique de fond et remettre l'interface
    try { stopBackgroundMusic(); } catch(e) { console.warn('stopBackgroundMusic error:', e); }
    try { pkg.resetControlsToInitialState && pkg.resetControlsToInitialState(); } catch(e) { console.warn(e); }
    try { hidePopup(); } catch(_) {}
}

export function startAnimation(restart=false) {
    animationInProgress = true;
    // Reprise après pause : la pause écoulée ne fait plus partie du temps actif.
    if (livePausedAt !== null) livePauseOffsetMs += performance.now() - livePausedAt;
    livePausedAt = null;
    stallMusicPaused = false;
    if (!restart) livePauseOffsetMs = 0;
    endHoldTimer.clear();
    if (!restart && isLifecyclePage()) {
        animationDatesComplete = false;
        // Toutes les caches restent dans la source : seul le style change.
        ensureLifecyclePoints();
        createFlashElements();
        // Le compteur et l'horloge des points sont posés plus bas, une fois la
        // date de début connue.
        try { startBackgroundMusicIfAny(); } catch(e) { console.warn('startBackgroundMusicIfAny error:', e); }
    } else if (!restart) {
        animationDatesComplete = false;
        // Vérification que vectorSource existe avant de l'utiliser
        if (window.vectorSource) {
        window.vectorSource.clear(true);
        }

        // Afficher les caches filtrés jusqu'à la date de début d'animation (sans effet flash)
        const filteredPointsAtStart = getFilteredPointsAtStart();
        if (filteredPointsAtStart.length > 0) {
            displayWebGLPoints(filteredPointsAtStart, pkg.options.point);
        }
        // DNF déjà en cours la veille du départ (non résolus à cette date),
        // caches posées déjà apparues (dans leur état de ce jour).
        syncDnfToDay(dateToDayNumber(animationStartDate()) - 1);
        syncOwnerToDay(dateToDayNumber(animationStartDate()) - 1);

        createFlashElements();
        resetCameraFollow();
        resetTravelTrail();
        resetStatsPanelsForAnimation();
        infos = createObjectInfos(filteredPointsAtStart.length + countHiddenPointsBefore(animationStartDate()));
        // Démarrer la musique de fond si activée (lecture seule)
        try { startBackgroundMusicIfAny(); } catch(e) { console.warn('startBackgroundMusicIfAny error:', e); }
    } else {
        // En mode restart, s'assurer que 'infos' existe pour éviter les erreurs
        if (!infos) {
            infos = createObjectInfos();
        }
        // Reprendre la musique de fond là où la pause l'avait laissée
        try { resumeBackgroundMusic(); } catch(e) { console.warn('resumeBackgroundMusic error:', e); }
        // Flashs et apparitions figés pendant la pause : rien d'autre ne
        // redemande de rendu avant le prochain jour affiché.
        map.render();
    }

    let flashOptions = pkg.options.flash

    flashOptions.rgb = pkg.hexToRgb(flashOptions.color);
    if (flashOptions.border_color) flashOptions.border_rgb = pkg.hexToRgb(flashOptions.border_color);
    const baseDayDuration = pkg.options.animation.timePerDay;

    // Appliquer plage de dates définie dans l'onglet Animation si présente
    if (pkg.options.animation.dateStart instanceof Date) {
        pkg.metadata.startDate = new Date(pkg.options.animation.dateStart);
    }

    if (pkg.options.animation.dateEnd instanceof Date) {
        pkg.metadata.endDate = new Date(pkg.options.animation.dateEnd);
    }

    if (!restart) {
        currentDate = new Date(pkg.metadata.startDate);
        if (isLifecyclePage()) {
            infos = createObjectInfos(beginLifecycleTimeline(currentDate));
            // Mes poses et Parcours : Stats et images repartent de la date de
            // début, comme en mode principal.
            if (lifecycleCountsFinds()) resetStatsPanelsForAnimation();
        }
    }
    // Sans effet à la reprise d'une pause : l'approche n'est planifiée qu'une fois.
    startTravelTrailApproach();
    // Durée imposée : partage du temps entre dates et trajets de caméra. Pas à
    // la reprise d'une pause, ni en capture rapide (qui arrive ici par
    // restart=true après avoir fait son propre partage, ralentissement compris).
    if (!restart) {
        prepareCameraPacing();
        seekDayMs = null;
        previewTimeline = {
            leadMs: cameraTrack?.leadMs || 0,
            dayMs: cameraTrack?.dayMs ?? baseDayDuration,
            holdsByDay: cameraTrack?.holdsByDay || null,
        };
        pkg.refreshTimelineBar?.();
    }

    // Repart avec un accumulateur neutre : la reprise (restart=true) ne rattrape
    // pas le temps écoulé pendant la pause, exactement comme l'ancien
    // setInterval + clearInterval + nouveau setInterval.
    animationLastTs = null;
    // Pré-roll « piste » : l'accumulateur démarre en négatif de la marge
    // d'anticipation — les dates attendent pendant que la caméra vole vers le
    // jour 0 (le trajet 0 de la piste joue de t=0 à t=leadMs).
    // Condition : la piste vient d'être planifiée et son origine pas encore
    // échantillonnée (cameraTrackStartAt === null) — c'est le cas d'un premier
    // lancement ET du démarrage MediaRecorder (restart=true technique après sa
    // propre préparation), mais pas d'une reprise de pause, où l'origine est
    // déjà posée : le pré-roll n'est alors pas rejoué.
    const cameraLeadMs = cameraTrack?.leadMs || 0;
    animationAccMs = cameraLeadMs > 0 && cameraTrackStartAt === null ? -cameraLeadMs : 0;

    const animationStep = (ts) => {
        if (animationLastTs === null) animationLastTs = ts;
        const pacedStepMs = cameraPacing ? Math.min(ts - animationLastTs, CAMERA_PACING_MAX_STEP_MS) : 0;
        cameraPacingState.elapsedMs += pacedStepMs;
        if (cameraFollowBlocksDates()) {
            // Le rythme configuré décrit le temps d'affichage des dates. Le
            // trajet de caméra s'y ajoute : on ne cumule donc aucun retard à
            // rattraper pendant le déplacement. (Durée imposée : ce temps est
            // compté, et retranché de celui des dates restantes.)
            cameraPacingState.travelSpentMs += pacedStepMs;
            animationLastTs = ts;
            animationAccMs = 0;
            animationRafId = requestAnimationFrame(animationStep);
            return;
        }
        if (animationDatesComplete) {
            // Retour au cadrage de départ : la fin (temps additionnel, gel de
            // la capture rapide) attend que sa fenêtre soit écoulée.
            beginCameraReturn();
            if (cameraReturnBlocksEnd()) {
                animationLastTs = ts;
                animationRafId = requestAnimationFrame(animationStep);
                return;
            }
            animationRafId = null;
            const extraMs = getExtraEndMs();
            if (extraMs > 0) {
                endHoldTimer.arm(extraMs);
            } else {
                finalizeAnimationEnd();
            }
            return;
        }
        // Borner le delta évite qu'un onglet remis au premier plan après une
        // longue mise en arrière-plan ne fasse défiler des dizaines de jours
        // d'un coup (rAF est suspendu en arrière-plan, contrairement à setInterval).
        // Le plafond vaut exactement ce qu'une frame sait consommer : l'accumulateur
        // ne peut donc pas gonfler indéfiniment quand le rendu ne suit pas.
        const maxDaysThisFrame = isLifecyclePage()
            ? EVOLUTION_MAX_DAYS_PER_FRAME
            // La limite à 1 jour/frame ne se justifie qu'en mode réactif, où
            // chaque date affichée peut figer l'animation pour un trajet. En
            // mode piste les dates ne s'arrêtent pas : rattrapage normal.
            // Suivi suspendu (interaction, saut dans la chronologie) : plus
            // aucun trajet ne fige les dates.
            : (pkg.options.animation?.cameraFollow && !cameraTrack && !cameraFollowSuspended
                ? 1 : MAX_DAYS_PER_FRAME);
        // Durée imposée avec suivi de caméra : le temps d'une date se déduit de
        // ce qui reste une fois les trajets à venir retranchés. Le temps déjà
        // accumulé vers la date suivante est exclu du temps écoulé : le
        // résultat reste donc stable d'une frame à l'autre.
        const dayDuration = cameraPacing
            ? pacedDayMs(cameraPacing, {
                dayIndex: cameraPacingState.dayIndex,
                spentMs: cameraPacingState.elapsedMs - pacedStepMs - animationAccMs,
                travelSpentMs: cameraPacingState.travelSpentMs,
                // Avant le premier trajet chronométré, provisionner l'attente
                // « rendercomplete » de chaque déplacement à venir : sinon les
                // premières dates consomment un temps qu'elles n'ont pas.
                defaultOverheadMs: CAMERA_LIVE_OVERHEAD_ESTIMATE_MS,
            })
            // Mode piste en durée imposée : le rythme réel est celui choisi par
            // fitCameraTrackDayMs (pauses comprises), pas la préférence —
            // conservé après un saut, qui abandonne la piste.
            : (cameraTrack?.dayMs ?? seekDayMs ?? baseDayDuration);
        // Vitesse imposée par le moteur (vue 3D du Parcours : ralentie tant
        // que la carte a des zones vides) — aperçu seulement.
        const previewRate = livePreviewRate(ts - animationLastTs);
        animationAccMs += Math.min((ts - animationLastTs) * previewRate, dayDuration * Math.max(MAX_DAYS_PER_FRAME, maxDaysThisFrame));
        animationLastTs = ts;

        // Rattrape jusqu'à MAX_DAYS_PER_FRAME jours par frame — nécessaire dès que
        // timePerDay descend sous la durée d'une frame — mais jamais plus : pas de
        // rafale, contrairement à un setInterval dont les callbacks en retard se
        // déchargeraient d'un coup. Les jours du lot sont affichés ensemble.
        // Un franchissement affiche un pas : un jour, ou plusieurs jours sans
        // trouvaille regroupés (activeDaySteps) — le plafond compte les pas.
        const daysThisFrame = [];
        let stepsThisFrame = 0;
        let reachedEnd = false;
        while (stepsThisFrame < maxDaysThisFrame) {
            // Pause « piste » planifiée : le jour i n'est affiché qu'une fois
            // son trajet terminé — le seuil du passage qui l'affiche porte son
            // hold (holdsByDay est indexé comme journeysByDay, donc comme
            // l'indice du jour affiché par ce franchissement).
            const threshold = dayDuration
                + (cameraTrack?.holdsByDay?.[cameraPacingState.dayIndex] || 0);
            if (animationAccMs < threshold) break;
            animationAccMs -= threshold;
            // Copies : currentDate est muté juste après.
            const stepDates = stepDatesFrom(currentDate);
            daysThisFrame.push(...stepDates);
            stepsThisFrame++;
            cameraPacingState.dayIndex++;
            currentDate = new Date(stepDates[stepDates.length - 1]);
            currentDate.setDate(currentDate.getDate() + 1);
            if (currentDate > pkg.metadata.endDate) {
                reachedEnd = true;
                break;
            }
        }

        if (daysThisFrame.length > 0) {
            displayFeaturesForDates(daysThisFrame, pkg.options.point, flashOptions, false, infos);
            if (cameraFollowBlocksDates()) animationAccMs = 0;
        }

        if (reachedEnd) {
            animationDatesComplete = true;
        }
        animationRafId = requestAnimationFrame(animationStep);
    };
    animationRafId = requestAnimationFrame(animationStep);
}

export function stopAnimation(){
    // Arrêter l'enregistrement si en cours : c'est une annulation, rien n'est
    // assemblé. Changer de génération congédie la boucle de capture, la
    // préparation en attente du serveur et le démarrage du flux vidéo.
    const wasRecording = isRecording || isMediaRecording;
    recordingSession++;
    isRecording = false;
    releaseImgOutPool(); // libérer les canevas réutilisés (P4)
    endHighResCapture();
    animationInProgress = false;
    animationDatesComplete = false;
    removeCaptureVisibilityGuard();

    if (animationRafId) {
        cancelAnimationFrame(animationRafId);
        animationRafId = null;
    }
    animationLastTs = null;
    livePausedAt = null;
    stallMusicPaused = false;
    livePauseOffsetMs = 0;
    // La piste de caméra précalculée appartient à l'animation qui s'arrête,
    // comme tout trajet en cours : sans cela la vue continuerait de glisser.
    cancelCameraFollowMotion();

    endHoldTimer.clear();

    // Arrêter le pipeline MediaRecorder si actif, sans finaliser de vidéo
    try {
        if (isMediaRecording) {
            stopMediaRecorderPipeline(false);
        }
    } catch(e) { console.warn('Erreur arrêt MediaRecorder:', e); }
    try { recordingPerformanceMonitor.stopMonitoring(); } catch(_) {}
    // Les images encore en tampon n'ont plus de vidéo à rejoindre.
    if (wasRecording) { try { resetUploadQueue(null); } catch(_) {} }

    // Arrêter musique de fond si lecture seule
    try { stopBackgroundMusic(); } catch(e) { console.warn('stopBackgroundMusic error:', e); }
    // Posé par l'enregistrement : sans cette levée, la prévisualisation
    // resterait muette après une annulation.
    try { setBackgroundAudioBlocked(false); } catch(_) {}

    // Fermer le toast de chargement s'il est ouvert
    // IMPORTANT: ne pas utiliser de sélecteur large type [class*="toast"] qui peut matcher
    // le conteneur (.gcm-toast-container) et casser l'affichage des loaders suivants.
    try {
        const loadingToast = document.querySelector('.toast-loading') ||
                           document.querySelector('.gcm-toast') ||
                           document.querySelector('.toast');
        if (loadingToast) {
            dbgMapgl('[STOP] Toast trouvé, tentative de fermeture:', loadingToast);
            pkg.hideToast && pkg.hideToast(loadingToast);
        } else {
            dbgMapgl('[STOP] Aucun toast trouvé avec les sélecteurs testés');
        }

        // Fermer aussi tous les toasts visibles (sans toucher au conteneur)
        const allToasts = document.querySelectorAll('.gcm-toast, .toast, .toast-loading');
        allToasts.forEach((toast, index) => {
            dbgMapgl(`[STOP] Fermeture toast ${index}:`, toast.textContent);
            pkg.hideToast && pkg.hideToast(toast);
        });
    } catch(e) {
        console.warn('Erreur lors de la fermeture du toast:', e);
    }
    // Le loader vient d'être retiré de l'écran : ui.js doit aussi l'oublier.
    try { pkg.closeModalLoading && pkg.closeModalLoading(); } catch(_) {}
    if (wasRecording) {
        try { pkg.showToast && pkg.showToast(pkg.t('Aucune vidéo n\'a été créée.'), 'info', pkg.t('Arrêt de l\'enregistrement'), 4000); } catch(_) {}
        // Les images déjà envoyées restent dans le dossier temporaire jusqu'au
        // prochain enregistrement : le bouton de nettoyage doit les annoncer.
        try { pkg.refreshCapturedPicturesUi && pkg.refreshCapturedPicturesUi(); } catch(_) {}
    }

    // Remettre la carte à l'état d'origine avec tous les points filtrés.
    // Mode Évolution : les points restent dans la source, seul l'état au repos
    // du style est rétabli (plus bas).
    const evolution = isLifecyclePage();
    if (!evolution) {
        dbgMapgl('[STOP] Nettoyage de la carte...');
        clearMap();

        // Nettoyer les animations et effets
        if (window.vectorSource) {
            window.vectorSource.clear(true);
            dbgMapgl('[STOP] Vector source nettoyé');
        }
    }

    // Nettoyer les animations de flash
    if (animationSource) {
        animationSource.clear();
        dbgMapgl('[STOP] Animation source nettoyé');
    }

    // Nettoyer les layers d'animation
    if (animationLayer) {
        animationLayer.setVisible(false);
        dbgMapgl('[STOP] Animation layer masqué');
    }
    clearTravelTrail();
    clearPosesNameLabels();

    // Nettoyer les références globales
    if (window.animationSource) {
        window.animationSource.clear();
        window.animationSource = undefined;
        dbgMapgl('[STOP] Window animation source nettoyé');
    }

    if (window.animationLayer) {
        window.animationLayer.setVisible(false);
        window.animationLayer = undefined;
        dbgMapgl('[STOP] Window animation layer nettoyé');
    }

    // Redéclencher un rendu pour appliquer le nettoyage ci-dessus
    map.render();
    dbgMapgl('[STOP] Styles d\'animation remis à zéro');

    if (evolution) {
        ensureLifecyclePoints();
        endLifecycleTimeline();
    } else {
        const allFilteredPoints = getAllFilteredPoints();
        dbgMapgl('[STOP] Nombre de points filtrés à afficher:', allFilteredPoints.length);
        if (allFilteredPoints.length > 0) {
            displayWebGLPoints(allFilteredPoints, pkg.options.point);
            dbgMapgl('[STOP] Points affichés avec succès');
        } else {
            dbgMapgl('[STOP] Aucun point à afficher');
        }
        showRestInfos();
    }

    // Remettre les contrôles UI dans l'état initial
    try { pkg.resetControlsToInitialState && pkg.resetControlsToInitialState(); } catch(e) { console.warn(e); }

    // S'assurer que la popup est masquée
    try { hidePopup(); } catch(_) {}
}

// Vitesse de l'aperçu demandée par le moteur de la page (crochet
// `playbackRate`, lifecycle_engine.mjs), jamais en enregistrement. Ralenti,
// le temps « live » des animations ralentit d'autant (livePauseOffsetMs) ;
// presque à l'arrêt, la musique se met en pause, puis reprend recalée sur
// l'instant de la vidéo — sans quoi elle prendrait de l'avance.
let stallMusicPaused = false;
function livePreviewRate(rawMs) {
    if (isRecording || isMediaRecording) return 1;
    let rate = 1;
    try { rate = mapHooks()?.playbackRate?.(rawMs); } catch (e) { console.warn('playbackRate error:', e); }
    if (!Number.isFinite(rate) || rate >= 1) {
        if (stallMusicPaused) {
            stallMusicPaused = false;
            try { pkg.seekBackgroundMusic?.(previewVideoMs(), { playing: true }); } catch (e) { console.warn(e); }
        }
        return 1;
    }
    rate = Math.max(0, rate);
    livePauseOffsetMs += Math.max(0, rawMs) * (1 - rate);
    if (rate < 0.5 && !stallMusicPaused) {
        stallMusicPaused = true;
        try { pauseBackgroundMusic(); } catch (e) { console.warn(e); }
    }
    return rate;
}

/**
 * Pause l'animation en cours (lecture seule) sans vider la carte ni réinitialiser l'état.
 * La reprise se fait via startAnimation("restart") qui reprend depuis currentDate.
 * NE PAS appeler en mode enregistrement (utiliser stopAnimation() à la place).
 */
export function pauseAnimation() {
    // Figer l'horloge « live » : le stylo du trail, les apparitions de points et
    // la persistance s'arrêtent avec l'avancement des dates (reprise sans saut
    // dans startAnimation, via livePauseOffsetMs).
    if (livePausedAt === null) livePausedAt = performance.now();
    // Régler l'horloge tout de suite sur l'instant de pause : sinon le prochain
    // rendu rattraperait le cran entre la dernière frame et le clic, faisant
    // avancer le stylo (et les apparitions) une dernière fois pendant la pause.
    sampleAppearClock();
    // Stopper uniquement la boucle rAF d'avancement des dates
    if (animationRafId) {
        cancelAnimationFrame(animationRafId);
        animationRafId = null;
    }
    animationLastTs = null;
    // Stopper le maintien de fin éventuel
    endHoldTimer.clear();
    // Mettre la musique de fond en pause (elle reprendra à la reprise)
    try { pauseBackgroundMusic(); } catch(e) { console.warn('pauseAnimation pauseBackgroundMusic error:', e); }
    // La carte, vectorSource, les points et currentDate sont conservés tels quels
}

// --- Barre de chronologie -----------------------------------------------------
//
// timeline_bar.js montre la plage de l'animation et y place un curseur : le
// dernier jour affiché pendant une animation, la fin au repos (la carte montre
// alors toute la sélection). Un saut n'est permis que sur un aperçu en pause —
// la barre met elle-même l'aperçu en pause, ou l'ouvre en pause depuis le repos.

function startOfDay(date) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function getTimelineState() {
    const start = startOfDay(animationStartDate());
    const end = startOfDay(animationEndDate());
    if (!start || !end || end < start || !hasTimelineData()) return null;
    const recording = isRecordingActive();
    const active = !!animationInProgress || recording;
    let position = end;
    if (active && currentDate instanceof Date) {
        // currentDate est le prochain jour à afficher : la veille au plus tôt
        // la date de début (rien de la plage n'est encore affiché).
        const last = startOfDay(currentDate);
        last.setDate(last.getDate() - 1);
        position = last < start ? start : (last > end ? end : last);
    }
    return {
        start,
        end,
        position,
        active,
        recording,
        paused: !!animationInProgress && !recording && livePausedAt !== null,
    };
}

// Amène l'aperçu en pause à la fin du jour `date` (bornée à la plage) : carte,
// compteur, date, traits et panneaux Stats prennent l'état qu'ils auraient
// après l'affichage de ce jour, sans flash ni apparition — comme un lancement
// dont la date de début serait le lendemain. La reprise continue de là.
export function seekAnimationToDate(date) {
    if (!animationInProgress || livePausedAt === null || isRecordingActive()) return false;
    const range = getTimelineState();
    let day = startOfDay(date);
    if (!range || !day) return false;
    if (day < range.start) day = range.start;
    if (day > range.end) day = range.end;
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    const now = sampleAppearClock();

    // Rythme de la piste gardé si elle est abandonnée plus tard (carte
    // déplacée à la main) : sans elle, l'accumulateur retomberait sur la
    // préférence au lieu du rythme ajusté par la durée imposée.
    if (cameraTrack && seekDayMs === null) seekDayMs = cameraTrack.dayMs ?? null;
    endHoldTimer.clear();

    const showDate = pkg.options.infos?.currentDate?.display === true;
    if (isLifecyclePage()) {
        createFlashElements();
        // La date avant les compteurs : la ligne d'infos à balises la relit.
        pkg.updateCurrentDate(day);
        infos = createObjectInfos(beginLifecycleTimeline(next));
        // Caméra du moteur (page Parcours) : la pose du point visé, comme
        // seekCameraFollow recale la piste du mode principal. La suspension
        // manuelle (carte déplacée pendant la lecture) reste respectée.
        lifecycleEngine()?.camera?.(0, animationMsPerDay());
    } else {
        const shown = seekPointsToDay(dateToDayNumber(day));
        createFlashElements();
        if (showDate) pkg.updateCurrentDate(day);
        infos = createObjectInfos(shown + countHiddenPointsBefore(next));
        seekTravelTrail(dateToDayNumber(day), now);
    }
    pkg.seekStatsToDate?.(day);
    pkg.seekZonesToDate?.(day);
    // Planing des images : état instantané à la fin du jour sauté.
    pkg.syncImagesToDate?.(day, null);

    currentDate = next;
    // Pas à afficher ensuite : celui qui contient le lendemain (le reste de
    // ses jours si le saut tombe au milieu d'un regroupement).
    cameraPacingState.dayIndex = stepIndexOfDayNumber(dateToDayNumber(next));
    animationAccMs = 0;
    animationLastTs = null;
    animationDatesComplete = currentDate > pkg.metadata.endDate;
    seekCameraFollow(now);
    mapDirtyTracker.markDirty();
    try { map.render(); } catch (_) {}
    pkg.refreshTimelineBar?.();
    return true;
}

// Saut : le suivi de caméra reprend là où la vidéo en serait, au lieu d'être
// suspendu jusqu'au prochain lancement.
//   - piste (défaut) : son origine est recalée sur l'instant vidéo du jour
//     atteint ; la vue prend tout de suite la pose de la piste à cet instant,
//     et la reprise continue la piste — même rendu qu'un déroulé continu ;
//   - tête du trait : la vue saute sur le stylo, replacé par seekTravelTrail ;
//   - réactif : le trajet en cours est abandonné, les jours suivants
//     reposent leurs cibles.
// La durée imposée sans piste (cameraPacing) répartit le temps depuis le
// début : abandonnée, le rythme repasse au réglage. Une suspension manuelle
// (carte déplacée pendant l'animation) reste respectée.
// À appeler une fois dayIndex et l'accumulateur recalés (previewVideoMs).
function seekCameraFollow(now) {
    clearCameraRenderWait();
    cameraTarget = null;
    cameraTargetExtent = null;
    cameraJourney = null;
    cameraJourneyStartedAt = null;
    cameraTravelPending = false;
    trailCamJourney = null;
    trailCamJourneyStartedAt = null;
    trailCamLastNow = null;
    // Retour au cadrage : son plan est gardé, la fin des dates le réarme.
    cameraReturn = null;
    cameraPacing = null;
    if (!pkg.options.animation?.cameraFollow || cameraFollowSuspended || isLifecyclePage()) return;
    const view = map.getView();
    if (cameraTrack) {
        const trackMs = previewVideoMs();
        cameraTrackStartAt = now - trackMs;
        // Préchargement : les destinations déjà passées ne sont pas
        // redemandées (un saut en avant les déchargerait toutes d'un coup).
        const events = cameraTrack.events || [];
        let next = 0;
        while (next < events.length
            && events[next].startMs + Math.max(0, Number(events[next].durationMs) || 0) <= trackMs) next++;
        cameraTrack.prefetchIndex = next;
        const pose = cameraTrackStateAt(cameraTrack, trackMs);
        if (pose) {
            view.setCenter(canonicalCameraCenter(pose.center));
            view.setZoom(pose.zoom);
        }
        return;
    }
    if (effectiveCameraFollowMode() === 'trail') {
        const head = trailHeadMapPosition(now);
        if (head) view.setCenter(canonicalCameraCenter([head.x, head.y]));
    }
}

// Tests : état du suivi de caméra — suspension, piste et pose attendue de
// la piste à l'instant courant de l'horloge des points (comparée à la vue).
export function getCameraFollowSnapshot() {
    const view = map?.getView?.();
    const trackMs = cameraTrack && cameraTrackStartAt !== null
        ? sampleAppearClock() - cameraTrackStartAt
        : null;
    const pose = trackMs !== null ? cameraTrackStateAt(cameraTrack, trackMs) : null;
    return {
        enabled: !!pkg.options.animation?.cameraFollow,
        suspended: cameraFollowSuspended,
        track: !!cameraTrack,
        trackMs,
        pose: pose ? { center: canonicalCameraCenter(pose.center), zoom: pose.zoom } : null,
        view: view ? { center: view.getCenter(), zoom: view.getZoom() } : null,
    };
}

// Vue 3D (globe3d.js) : mouvement de caméra en cours et horloge de la vidéo, pour
// orienter la carte dans le sens du trajet, à l'écran comme à l'export.
export function cameraMotionState() {
    return {
        following: animationInProgress && pkg.options.animation?.cameraFollow === true
            && !cameraFollowSuspended && !cameraReturn,
        clockMs: pointAppearClock.last,
    };
}

// Barre de chronologie : instant de la vidéo à la fin de `shownDays` jours
// de la plage (pré-roll et pauses de la piste compris). Exact pendant un
// aperçu ou un enregistrement (plan du lancement) ; au repos, estimé sur le
// rythme réglé — `exact: false` quand le suivi de caméra ajoutera un
// pré-roll et des pauses que seul le lancement calcule. Le plan n'est pas
// lu pendant un enregistrement (capture rapide : timeline étirée).
export function videoTimeAtDays(shownDays) {
    // Pas de timeline : les jours vides regroupés ne comptent qu'avec leur pas.
    const steps = activeDaySteps();
    const shown = steps
        ? stepsShownForDays(steps.stepEnds, shownDays)
        : Math.max(0, Math.floor(Number(shownDays) || 0));
    const preview = !!animationInProgress && !isRecordingActive();
    const plan = preview && previewTimeline ? previewTimeline : null;
    if (plan) {
        let holdsMs = 0;
        if (plan.holdsByDay) {
            for (let i = 0; i < shown && i < plan.holdsByDay.length; i++) holdsMs += plan.holdsByDay[i] || 0;
        }
        return { ms: plan.leadMs + holdsMs + shown * plan.dayMs, exact: true };
    }
    const camera = !!pkg.options.animation?.cameraFollow && !isLifecyclePage();
    return { ms: shown * animationMsPerDay(), exact: !camera };
}

// Instant de la vidéo qui correspond à l'état affiché : pré-roll, jours déjà
// déroulés (avec les pauses de la piste qui les précédaient) et temps déjà
// accumulé vers le jour suivant.
function previewVideoMs() {
    const plan = previewTimeline;
    if (!plan) return 0;
    const shown = Math.max(0, cameraPacingState.dayIndex);
    let holdsMs = 0;
    if (plan.holdsByDay) {
        for (let i = 0; i < shown && i < plan.holdsByDay.length; i++) holdsMs += plan.holdsByDay[i] || 0;
    }
    return plan.leadMs + holdsMs + shown * plan.dayMs + Math.max(0, animationAccMs);
}

// Après un saut : la musique de l'aperçu repart de l'instant correspondant.
// Appelé une fois le saut confirmé (relâchement, fin de frappe) — relancer la
// lecture à chaque mouvement recréerait un contexte audio par frame.
export function resyncPreviewMusic() {
    if (!animationInProgress || isRecordingActive()) return;
    pkg.seekBackgroundMusic?.(previewVideoMs(), { playing: livePausedAt === null });
}

// Le stylo est posé sur la dernière étape atteinte au jour `day`, puis le
// trait vers l'étape suivante est planifié comme après l'affichage de ce jour.
function seekTravelTrail(day, now) {
    const state = trailState;
    if (!state || !Number.isFinite(day)) return;
    const { route, path } = state;
    const idx = nextDayIndex(route, day);
    const len = Math.max(state.startLen, idx > 0 ? lengthAtDay(route, path, idx - 1) : 0);
    state.pen = { fromLen: len, toLen: len, startAt: -Infinity, endAt: -Infinity };
    state.scheduledIdx = -1;
    scheduleTravelTrail(day, now);
}

// Renvoie false quand l'enregistrement n'a pas été lancé : l'appelant laisse
// alors les contrôles dans leur état de repos.
export function recordAnimation(){
    // Un enregistrement tourne encore (gel de fin de la capture rapide, par
    // exemple) ou sa vidéo est encore en fabrication : en lancer un second
    // mélangerait leurs états.
    if (isRecordingActive() || videoProcessing) return false;

    resetTileErrorCount(); // repartir d'un compte propre pour cette session d'enregistrement

    // Branche MediaRecorder si demandé et supporté
    let mediaRecorderMode = false;
    try {
        const mode = pkg.options?.record?.mode;
        if (mode === 'mediarecorder' && isMediaRecorderSupported()) {
            mediaRecorderMode = true;
        } else if (mode === 'mediarecorder' && !isMediaRecorderSupported()) {
            pkg.showToast && pkg.showToast(pkg.t('Capture rapide non supportée, bascule en mode image par image.'), 'warning', pkg.t('Compatibilité'));
        }
    } catch(e) { console.warn('Detection MediaRecorder error:', e); }
    // Vue 3D : export toujours image par image — chaque image
    // attend les tuiles de la carte 3D (aucune zone vide), ce que la capture
    // temps réel ne peut pas garantir.
    if (mediaRecorderMode && mapHooks()?.forcesImageCapture?.()) {
        mediaRecorderMode = false;
        pkg.showToast?.(pkg.t('Vue 3D : export image par image, pour qu’aucune zone de la carte ne manque.'), 'info', pkg.t('Enregistrement'));
    }
    if (mediaRecorderMode) return recordAnimationMediaRecorder();

    // Vérifier que les données sont prêtes
    if (!hasTimelineData()) {
        console.error("Les données de géocaches ne sont pas encore chargées");
        pkg.showToast(pkg.t("Données en cours de chargement. Veuillez réessayer."), "warning", pkg.t("Attention"));
        return false;
    }

    const session = ++recordingSession;

    // Nouvelle session de capture : identifiant propre à cet enregistrement.
    // Généré avant le nettoyage : même si celui-ci échoue, les frames de cette
    // session restent isolées des reliquats des enregistrements précédents.
    captureSessionId = `cap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

    // Démarrer la surveillance des performances pour le mode images
    recordingPerformanceMonitor.startMonitoring();

    // Nettoyage initial du répertoire d'images avant la capture
    const prepToast = pkg.showToast && pkg.showToast(pkg.t('Préparation de l\'enregistrement...'), 'info', pkg.t('Nettoyage initial'), 0);
    fetchWithTimeout(`${CONFIG.BASE_URL}/clear_pictures_directory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'vider_repertoire' })
    }, { timeoutMs: FETCH_TIMEOUTS.control, t: pkg.t })
    .then(r => r.json())
    .then(d => {
        if (prepToast) { pkg.hideToast && pkg.hideToast(prepToast); }
        // Arrêté pendant la préparation : ne pas démarrer après coup.
        if (session !== recordingSession) return;
        // Assemblage en cours côté serveur : le dossier n'a pas pu être vidé.
        // On annule la capture au lieu de poursuivre : les nouvelles images se
        // mélangeraient aux anciennes et la vidéo finale contiendrait les deux.
        if (d && d.busy) {
            try { recordingPerformanceMonitor.stopMonitoring(); } catch(_) {}
            // Rien ne tourne : les boutons Pause/Arrêter n'ont pas lieu d'être.
            try { pkg.resetControlsToInitialState && pkg.resetControlsToInitialState(); } catch(_) {}
            pkg.showToast && pkg.showToast(
                d.message || pkg.t('Un assemblage vidéo est en cours. Réessayez à la fin du traitement.'),
                'warning', pkg.t('Enregistrement annulé'), 6000
            );
            return;
        }
        if (d && d.success) {
            pkg.showToast && pkg.showToast(pkg.t('Répertoire d’images nettoyé.'), 'success', pkg.t('Préparation'), 2000);
        } else {
            pkg.showToast && pkg.showToast(pkg.t('Nettoyage initial impossible. Poursuite de l\'enregistrement.'), 'warning', pkg.t('Attention'), 3000);
        }
        startRecordingWhenImagesReady(session);
    })
    .catch(err => {
        if (prepToast) { pkg.hideToast && pkg.hideToast(prepToast); }
        if (session !== recordingSession) return;
        pkg.showToast && pkg.showToast(pkg.t('Erreur nettoyage initial. Poursuite.'), 'warning', pkg.t('Attention'), 3000);
        startRecordingWhenImagesReady(session);
    });
    try { hidePopup(); } catch(_) {}
    return;
}

// Préparation des photos du parcours avant la première frame filmée :
// indécelable en général ; si l'attente dépasse ~800 ms, un toast montre
// « n / N » et offre de filmer sans les photos restantes (shouldAbort).
function parcoursPhotosPrep(session) {
    if (typeof pkg.parcoursPhotosReady !== 'function') return Promise.resolve();
    let toast = null;
    let skipped = false;
    const toastTimer = setTimeout(() => {
        try {
            toast = pkg.showActionToast?.(
                pkg.t('Préparation des photos…'),
                { label: pkg.t('Filmer sans les photos restantes'), onClick: () => { skipped = true; } },
                { type: 'info', title: pkg.t('Enregistrement'), duration: 0 });
        } catch(_) {}
    }, 800);
    return Promise.resolve(pkg.parcoursPhotosReady({
        onProgress: (done, total) => {
            if (!toast) return;
            try { pkg.updateToastMessage?.(toast, pkg.t('Préparation des photos : ${done} / ${total}', { done, total })); } catch(_) {}
        },
        shouldAbort: () => skipped || session !== recordingSession,
    })).catch(() => false).finally(() => {
        clearTimeout(toastTimer);
        if (toast) { try { pkg.hideToast?.(toast); } catch(_) {} }
    });
}

// Images de l'onglet Images : décodées avant la première frame du mode image
// par image, sinon les premières images de la vidéo sortiraient sans elles.
// Plafond de 3 s (cf. imagesReady) : une image injoignable ne bloque pas
// l'enregistrement. Le mode MediaRecorder n'attend pas (temps réel, cf.
// startMediaRecorderPipeline). Photos du parcours : même attente, mais un
// plafond proportionnel à leur nombre avec progression affichée et choix de
// filmer sans les photos restantes (cf. parcoursPhotosPrep), sinon elles
// manqueraient dans les frames capturées.
function whenImagesReady(session) {
    return Promise.allSettled([
        Promise.resolve(pkg.imagesReady?.(3000)).catch(() => false),
        parcoursPhotosPrep(session),
    ]);
}

// Photos du parcours encore sans image prête au départ de la capture :
// la vidéo sortira sans elles — prévenir plutôt que de filmer
// silencieusement (échecs de chargement comme dépassement de l'attente).
function warnMissingParcoursPhotos() {
    const missing = Number(pkg.parcoursPhotosMissing?.()) || 0;
    if (!missing) return;
    try {
        const message = missing > 1
            ? pkg.t('${n} photos du parcours n’ont pas pu être chargées — elles peuvent manquer dans la vidéo.', { n: missing })
            : pkg.t('${n} photo du parcours n’a pas pu être chargée — elle peut manquer dans la vidéo.', { n: missing });
        pkg.showToast?.(message, 'warning', pkg.t('Enregistrement'), 8000);
    } catch(_) {}
}

function startRecordingWhenImagesReady(session) {
    whenImagesReady(session).then(() => {
        // Arrêté pendant l'attente : ne pas démarrer après coup.
        if (session !== recordingSession) return;
        warnMissingParcoursPhotos();
        startRecordingProcess(session);
    });
}

function startRecordingProcess(session){
    // Précharger html2canvas en tâche de fond : s'il est nécessaire (repli rare,
    // cf. scheduleCaptureFrame), le téléchargement se recouvre avec le début de
    // la capture au lieu de bloquer la première frame qui en aurait besoin.
    loadHtml2Canvas().catch(() => {});

    // Remise à zéro de l'état de la carte et des informations affichées.
    // Mode Évolution : les caches restent dans la source (seul le style change),
    // les recharger coûterait plusieurs secondes sur un gros jeu de données.
    if (!isLifecyclePage()) clearMap(); // Nettoie les points sur la carte

    // Remise à zéro des compteurs d'images/frames pour un nouvel enregistrement
    imageCounter = 0;
    currentFrame = 0;
    globalRecordFrame = 0;
    infosProgressBar = {};
    // Pré-roll « piste » : jamais de reliquat d'une capture précédente
    // interrompue — l'affichage initial du jour 0 en dépend.
    recordingLeadPending = false;
    recordingHoldPending = false;
    recordingReturnFrames = 0;

    // NB : l'affichage des caches antérieures à la date de début est fait plus bas,
    // APRÈS le window.vectorSource.clear(true) de préparation — sinon ce clear les efface
    // et l'enregistrement démarre sur une carte vide (contrairement à la lecture).

    // Déterminer plage de dates d'animation si définie
    if (pkg.options.animation.dateStart instanceof Date) {
        currentDate = new Date(pkg.options.animation.dateStart);
        pkg.metadata.startDate = new Date(pkg.options.animation.dateStart);
        dbgMapgl('[RECORD] Date de début personnalisée appliquée:', pkg.metadata.startDate);
    } else {
        currentDate = new Date(pkg.metadata.startDate); // copie explicite pour ne pas muter pkg.metadata via setDate()
        dbgMapgl('[RECORD] ❌ Utilisation date de début par défaut:', currentDate);
    }
    if (pkg.options.animation.dateEnd instanceof Date) {
        pkg.metadata.endDate = new Date(pkg.options.animation.dateEnd);
        dbgMapgl('[RECORD] Date de fin personnalisée appliquée:', pkg.metadata.endDate);
    } else {
        dbgMapgl('[RECORD] ❌ Utilisation date de fin par défaut:', pkg.metadata.endDate);
    }

    dbgMapgl('[RECORD] 🚀 Démarrage enregistrement avec date:', currentDate, '->', pkg.metadata.endDate);

    // Remise à zéro du suivi AVANT la simulation : resetCameraFollow annule
    // tout mouvement en cours (cancelCameraFollowMotion), ce qui effacerait la
    // piste fraîchement construite si elle était appelée après.
    resetCameraFollow();

    // Calculer le total global puis répartir ses fractions entre les jours. Arrondir
    // chaque jour séparément faisait dériver fortement les vidéos longues.
    try {
        // Unités de la timeline : les pas quand des jours vides sont regroupés.
        recordingDayCount = animationStepCount(currentDate, pkg.metadata.endDate);
        // Suivi de caméra : les trajets sont simulés depuis la vue de départ.
        // Durée imposée → le temps des dates est ce qu'ils laissent libre.
        // forRecording : isRecording n'est posé que plus bas, mais la lecture
        // enregistrée utilisera le dynamisme réel (sans plafond reduced-motion).
        const cameraPlan = prepareCameraPacing({ forRecording: true });
        const timingPlan = buildImageTimingPlan({
            dayCount: recordingDayCount,
            timePerDayMs: Number.isFinite(cameraPlan?.datesMs)
                ? cameraPlan.datesMs / recordingDayCount
                : pkg.options.animation.timePerDay,
            // Mode piste : les frames de trajet SONT des frames de dates —
            // nbOfImages ne reçoit plus d'extension trajets.
            cameraTravelMs: cameraTrack ? 0 : (cameraPlan?.travelMs || 0),
            // Pré-roll « piste » : ses images de tête s'ajoutent au total sans
            // rogner le quota des jours (baseFrameCount inchangé). timelineScale
            // vaut 1 sur ce chemin : cameraTrack.leadMs est en ms vidéo.
            cameraLeadMs: cameraTrack?.leadMs || 0,
            // Pauses de dates planifiées (holds) : leurs images s'ajoutent au
            // total, chaque jour gardant son quota (captureNextFrame les
            // consomme avant l'affichage du jour concerné).
            cameraHoldMs: cameraTrack?.holdTotalMs || 0,
            // Retour au cadrage de départ : ses images suivent le dernier jour
            // (captureNextFrame les écoule avant la pause de fin).
            cameraReturnMs: cameraPlan?.returnMs || 0,
            fps: pkg.options.record.fps,
            extraEndSeconds: pkg.options.animation.extraEndSeconds,
            tailFreezeMs: pkg.options.record?.mediaRecorder?.tailFreezeMs,
            flashMode: effectiveFlashMode(),
            flashDurationMs: pkg.options.flash.duration,
            allowMultipleDaysPerFrame: isLifecyclePage(),
        });

        recordingDayIndex = 0;
        recordingLeadPending = false;
        recordingHoldPending = false;
        recordingBaseFrameCount = timingPlan.baseFrameCount;
        recordingReturnFrames = timingPlan.returnFrameCount || 0;
        currentDayFrameTarget = framesForDay(0, recordingDayCount, recordingBaseFrameCount,
            { allowZero: isLifecyclePage() });
        framesPerDay = timingPlan.framesPerDayAverage;
        pkg.options.record.framesPerDay = framesPerDay;
        pkg.options.record.framesPerSec = timingPlan.fps;
        pkg.options.record.flashFrames = Math.max(1, Math.round(
            Math.max(0, Number(pkg.options.flash.duration) || 0) * timingPlan.fps / 1000
        ));
        pkg.options.record.extraFrames = timingPlan.tailFrameCount;
        pkg.options.record.nbOfImages = timingPlan.totalFrameCount;
        pkg.options.record.numberOfDigits = Math.max(4, String(timingPlan.totalFrameCount).length);
        if (cameraPacing) currentDayFrameTarget = cameraPacedFrameTarget(false);
        // Pré-roll « piste » : les leadFrameCount premières images montrent le
        // vol de la caméra vers le jour 0 — celui-ci n'est affiché qu'à leur
        // écoulement (branche recordingLeadPending de captureNextFrame).
        const leadFrames = timingPlan.leadFrameCount || 0;
        if (leadFrames > 0) {
            recordingLeadPending = true;
            currentDayFrameTarget = leadFrames;
        }
        dbgMapgl('[RECORD] Jours animation:', recordingDayCount, 'frames animation:', recordingBaseFrameCount, 'total images:', timingPlan.totalFrameCount);
    } catch(e) { console.warn('Calcul jours animation échoué:', e); }

    // Remise à zéro de l'affichage des informations
    resetCacheCount(0); // Remet le compteur de géocaches à zéro
    pkg.updateCurrentDate(currentDate); // Remet la date au début effectif
    try { pkg.updateProgressBar({ progress: 0, message: pkg.t('0% | préparation...') }); } catch(_) {}

    // Bloquer la musique et détecter l'audio pour l'intégrer dans le toast
    let _captureAudioNote = '';
    try {
        setBackgroundAudioBlocked(true);
        stopBackgroundMusic();
        if (includedMusicFile()) {
            _captureAudioNote =pkg.t(' ♪ La musique sera intégrée automatiquement après la capture.');
        }
    } catch(_) {}

    // ouverture modale avec avertissement dans le titre et info audio dans le message
    pkg.openModalLoading(
        pkg.t("Capture en cours – Ne pas bouger la fenêtre"),
        pkg.t("Préparation de la capture...") + _captureAudioNote
    );

    // Init métriques
    resetPerfMetrics();

    // Réinitialiser la file d'upload (uploads découplés de la capture en mode
    // images) et lui attacher la session : chaque lot emportera cet identifiant.
    resetUploadQueue(captureSessionId);

    // Marquer le début de l'enregistrement
    isRecording = true;

    // C8 — Onglet masqué : requestAnimationFrame est gelé, donc la capture se met
    // silencieusement en pause. La capture étant déterministe (indexée sur
    // globalRecordFrame, pas sur le temps réel), il n'y a pas de corruption : elle
    // reprend exactement où elle en était au retour au premier plan. On informe
    // simplement l'utilisateur pour ne pas laisser croire à un plantage.
    removeCaptureVisibilityGuard();
    captureVisibilityHandler = () => {
        if (!isRecording) return;
        if (document.hidden) {
            if (!captureVisibilityToast) {
                try { captureVisibilityToast = pkg.showToast && pkg.showToast(pkg.t('Capture en pause : revenez sur cet onglet pour la poursuivre.'), 'warning', pkg.t('Onglet masqué'), 0); } catch(_) {}
            }
        } else if (captureVisibilityToast) {
            try { pkg.hideToast && pkg.hideToast(captureVisibilityToast); } catch(_) {}
            captureVisibilityToast = null;
        }
    };
    document.addEventListener('visibilitychange', captureVisibilityHandler);

    // mise à jour des options RGB (MEttre ailleurs ? + idem lecture seule)
    pkg.options.flash.rgb = pkg.hexToRgb(pkg.options.flash.color);
    if (pkg.options.flash.border_color) {
        pkg.options.flash.border_rgb = pkg.hexToRgb(pkg.options.flash.border_color);
    }

    // Assurez-vous que vectorSource est initialisé
    if (!window.vectorSource) {
        window.vectorSource = new ol.source.Vector({
            wrapX: true,
        });
    }
    
    let initialCount;
    if (isLifecyclePage()) {
        ensureLifecyclePoints();
        createFlashElements();
        initialCount = beginLifecycleTimeline(currentDate);
        if (lifecycleCountsFinds()) resetStatsPanelsForAnimation();
    } else {
        window.vectorSource.clear(true);

        // Afficher les caches filtrées jusqu'à la date de début d'animation (sans effet flash).
        // L'état de départ dépend du FILTRE, pas de la date de début : restreindre la période
        // d'animation ne doit pas masquer les caches déjà présentes avant cette date.
        const filteredPointsAtStart = getFilteredPointsAtStart();
        if (filteredPointsAtStart.length > 0) {
            displayWebGLPoints(filteredPointsAtStart, pkg.options.point);
        }
        // DNF déjà en cours la veille du départ (non résolus à cette date),
        // caches posées déjà apparues (dans leur état de ce jour).
        syncDnfToDay(dateToDayNumber(animationStartDate()) - 1);
        syncOwnerToDay(dateToDayNumber(animationStartDate()) - 1);

        // resetCameraFollow a déjà été fait avant prepareCameraPacing, plus haut.
        createFlashElements();
        resetTravelTrail();
        resetStatsPanelsForAnimation();
        initialCount = filteredPointsAtStart.length + countHiddenPointsBefore(animationStartDate());
    }
    // creation objet pour stocker les infos liées aux Frames (dt nombre de caches)
    let infos = createObjectInfos(initialCount);

    currentFrame = 0;  // Réinitialisez le compteur de frames

    // Rendu haute résolution éventuel AVANT le cache d'overlays : c'est lui qui
    // fixe l'échelle à laquelle les cartouches sont dessinées.
    beginHighResCapture();

    // Précalculer les propriétés statiques des overlays à l'échelle de capture,
    // cohérent avec le canvas de capture images dimensionné en pixels device.
    buildOverlayCache(getCaptureRatio());

    // Afficher les points initiaux pour la date de début — sauf en pré-roll
    // « piste » : les images de tête montrent le vol vers le jour 0, qui n'est
    // affiché qu'à leur écoulement (captureNextFrame, branche leadPending).
    if (!recordingLeadPending) {
        displayRecordingStep(pkg.options.point, pkg.options.flash, infos);
    }

    // Attendre que le rendu soit complet avant de commencer la capture.
    // scheduleCaptureFrame attrape toute erreur de la boucle asynchrone pour
    // éviter que la modale reste bloquée en cas d'échec (upload, timeout, etc.).
    // Contrairement aux frames suivantes (captureElement borne chaque attente à
    // 5 s), cette première attente n'avait pas de limite : un rendu qui ne
    // termine jamais laissait la modale « Capture en cours » ouverte sans explication.
    let initialRenderKey = map.once('rendercomplete', () => {
        clearTimeout(initialRenderTimeout);
        initialRenderKey = null;
        scheduleCaptureFrame(pkg.options.point, pkg.options.flash, infos, session);
    });
    const initialRenderTimeout = setTimeout(() => {
        if (initialRenderKey) {
            ol.Observable.unByKey(initialRenderKey);
            initialRenderKey = null;
        }
        // Arrêté entre-temps : ne pas faire échouer l'enregistrement suivant.
        if (session !== recordingSession) return;
        abortRecordingOnError(new Error(pkg.t('Le rendu initial de la carte n\'a pas abouti (timeout)')));
    }, 10000);
    try {
        // Forcer un rendu pour déclencher rendercomplete
        map.renderSync();
    } catch (e) {
        clearTimeout(initialRenderTimeout);
        if (initialRenderKey) {
            ol.Observable.unByKey(initialRenderKey);
            initialRenderKey = null;
        }
        abortRecordingOnError(e);
    }
}


// créé un objet pour les infos pour permet de garder une consistance pour le nombre de caches
// initialCount : caches déjà présentes sur la carte au démarrage (celles antérieures
// à la date de début d'animation). Le compteur doit partir de ce nombre, sinon il
// annonce 0 alors que ces points sont bien visibles.
// Sur les pages « cycle de vie », beginLifecycleTimeline passe un objet { actives, placees,
// archivees } qui initialise les trois compteurs de la ligne d'infos à balises.
function createObjectInfos(initialCount = initialCacheCount()){
    let infos = new Object();
    infos.displayDate = pkg.options.infos.currentDate.display
    infos.displayNumberofCaches = pkg.options.infos.numberOfCaches.display
    if (initialCount && typeof initialCount === 'object') {
        infos.cacheNumber = Math.max(0, Number(initialCount.actives) || 0);
        // Les balises puisent indifféremment dans la date et les compteurs :
        // les deux grandeurs sont alimentées quelles que soient les cases du
        // profil (ces cases ne sont pas proposées dans ce mode).
        infos.displayDate = true;
        infos.displayNumberofCaches = true;
        // La ligne repart des valeurs d'avant la date de début, sans animer
        // depuis le total de la base affiché hors animation.
        resetLifecycleCounters(initialCount);
        return infos
    }
    infos.cacheNumber = Math.max(0, Number(initialCount) || 0);
    // Le compteur affiché repart du nombre de caches déjà affichées, sans animer
    // depuis le total de la base affiché hors animation.
    resetCacheCount(infos.cacheNumber);
    return infos
}


// Capture une frame avec retry automatique. captureElement() peut rejeter
// (timeout rendercomplete, toBlob null, upload épuisé) : on retente quelques
// fois avant d'abandonner, pour absorber les incidents transitoires.
async function captureElementWithRetry() {
    const maxRetries = Math.max(0, Number(pkg.options?.record?.frameRetries ?? 2));
    const session = recordingSession;
    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        // Enregistrement arrêté pendant l'attente : un nouvel essai capturerait
        // une image pour le compte de l'enregistrement suivant.
        if (session !== recordingSession) return;
        try {
            await captureElement();
            return;
        } catch (error) {
            lastError = error;
            if (attempt < maxRetries) {
                console.warn(`[CAPTURE] Frame ${imageCounter} échouée (tentative ${attempt + 1}/${maxRetries + 1}): ${error?.message || error} — nouvel essai`);
                await new Promise(r => setTimeout(r, 300));
            }
        }
    }
    if (session !== recordingSession) return;
    throw lastError;
}

// Planifie la frame suivante en attrapant TOUTE erreur de la boucle asynchrone.
// Sans ce .catch(), une seule frame échouée tuait la boucle silencieusement et
// laissait la modale « Capture en cours » ouverte à jamais.
// `session` : génération de l'enregistrement auquel la boucle appartient — une
// boucle annulée s'éteint ici, sans erreur ni nettoyage (stopAnimation l'a fait).
function scheduleCaptureFrame(pointOptions, flashOptions, infos, session) {
    requestAnimationFrame(() => {
        if (session !== recordingSession) return;
        captureNextFrame(true, pointOptions, flashOptions, infos, session).catch(err => {
            if (session !== recordingSession) return;
            abortRecordingOnError(err);
        });
    });
}

// Bascule l'état « occupé » des boutons nettoyer/enregistrer (B6 : la même
// séquence enable/disable était dupliquée dans plusieurs branches).
function setAssembleUiBusy(busy) {
    const cleanBtn = document.getElementById('btnCleanMoviePictures');
    if (cleanBtn) {
        cleanBtn.disabled = busy;
        // Seul le libellé change : écrire dans le bouton lui-même effacerait son
        // icône et le compteur d'images.
        const label = cleanBtn.querySelector('.btn-label');
        if (label) {
            if (busy) {
                if (!cleanBtn.dataset.idleLabel) cleanBtn.dataset.idleLabel = label.textContent;
                label.textContent = pkg.t('Nettoyage en cours...');
            } else if (cleanBtn.dataset.idleLabel) {
                label.textContent = cleanBtn.dataset.idleLabel;
            }
        }
    }
    // Enregistrer : désactivé pendant l'opération, puis rendu à l'arbitrage
    // de updateDataAvailabilityUI (sans données ou avec un timing invalide,
    // il doit rester désactivé).
    setVideoProcessing(busy);
    // Fin d'opération : le dossier temporaire a pu être vidé (ou pas, en cas
    // d'échec) → réaligner l'affichage du bouton sur son contenu réel.
    if (!busy) { try { pkg.refreshCapturedPicturesUi && pkg.refreshCapturedPicturesUi(); } catch(_) {} }
}

// Retire la garde « onglet masqué » du mode images (C8) et ferme son toast.
// Idempotent : sûr à appeler même si aucune garde n'est active.
function removeCaptureVisibilityGuard() {
    try { if (captureVisibilityHandler) { document.removeEventListener('visibilitychange', captureVisibilityHandler); captureVisibilityHandler = null; } } catch(_) {}
    try { if (captureVisibilityToast) { pkg.hideToast && pkg.hideToast(captureVisibilityToast); captureVisibilityToast = null; } } catch(_) {}
}

// Termine proprement l'enregistrement en cas d'erreur irrécupérable :
// ferme la modale/les toasts, nettoie les animations, restaure la carte et
// les contrôles, puis affiche un message d'erreur explicite à l'utilisateur.
function abortRecordingOnError(error) {
    console.error('[CAPTURE] Abandon de l\'enregistrement suite à une erreur:', error);

    recordingSession++; // congédie ce qui reste de la boucle de capture
    isRecording = false;
    endHighResCapture();
    removeCaptureVisibilityGuard();
    releaseImgOutPool(); // libérer les canevas réutilisés (P4)
    try { recordingPerformanceMonitor.stopMonitoring(); } catch(_) {}
    try { setBackgroundAudioBlocked(false); } catch(_) {}
    // La piste précalculée est indexée sur le temps vidéo : après l'abandon,
    // l'horloge repasse au temps réel et son échantillonnage enverrait la vue
    // directement sur la dernière cible — on la jette donc avec la capture.
    cameraTrack = null;
    cameraTrackStartAt = null;
    // Idem pour un vol « tête du trait » en cours, indexé sur la même horloge.
    trailCamJourney = null;
    trailCamJourneyStartedAt = null;
    trailCamLastNow = null;

    // Fermer la modale de chargement et les toasts
    try { pkg.closeModalLoading && pkg.closeModalLoading(); } catch(_) {}
    try {
        const allToasts = document.querySelectorAll('.gcm-toast, .toast, .toast-loading');
        allToasts.forEach(toast => { pkg.hideToast && pkg.hideToast(toast); });
    } catch(_) {}

    // Nettoyer les animations de flash
    try { if (animationSource) animationSource.clear(); } catch(_) {}
    try { if (animationLayer) animationLayer.setVisible(false); } catch(_) {}
    try { clearTravelTrail(); } catch(_) {}
    try { clearPosesNameLabels(); } catch(_) {}

    // Remettre la carte avec tous les points filtrés
    try {
        if (isLifecyclePage()) {
            ensureLifecyclePoints();
            endLifecycleTimeline();
        } else {
            clearMap();
            const allFilteredPoints = getAllFilteredPoints();
            if (allFilteredPoints.length > 0) {
                displayWebGLPoints(allFilteredPoints, pkg.options.point);
            }
            showRestInfos();
        }
    } catch(_) {}

    // Réactiver les boutons et restaurer les contrôles
    try { setAssembleUiBusy(false); } catch(_) {}
    try { pkg.resetControlsToInitialState && pkg.resetControlsToInitialState(); } catch(_) {}

    // Informer l'utilisateur
    try {
        const errDetail = error?.message || pkg.t('erreur inconnue');
        pkg.showToast && pkg.showToast(
            pkg.t('La capture a été interrompue suite à une erreur : ${message}', { message: errDetail }),
            'error',
            pkg.t('Capture interrompue'),
            8000
        );
    } catch(_) {}
}

// Fin d'export réussie : l'écran « Vidéo prête » présente le fichier et les
// actions pour y accéder. Sans fichier côté serveur (repli navigateur avec
// téléchargement seul), il n'y a rien à présenter : simple toast.
// Avertissements : ceux du serveur (`video.warnings`) et `clientWarnings`,
// ce que le navigateur n'a pas pu faire (ex. musique non transmise).
function announceVideoReady(video, clientWarnings = []) {
    let shown = false;
    const warnings = [...(video?.warnings || []), ...clientWarnings];
    // La capture est terminée : redimensionner la carte n'affecte plus la vidéo.
    try { pkg.leaveFullscreenMode?.(); } catch (e) { console.warn('[RECORD END] Sortie du plein écran impossible:', e); }
    try { shown = !!pkg.showVideoReady?.(video && { ...video, warnings }); } catch (e) { console.warn('[RECORD END] Écran de fin indisponible:', e); }
    if (!shown) {
        pkg.showToast && pkg.showToast(pkg.t('Vidéo prête'), 'success', pkg.t('Enregistrement'));
        for (const message of warnings) pkg.showToast?.(message, 'warning', pkg.t('Musique'), 10000);
    }
    // La liste « Dernières vidéos » de l'onglet Export se met à jour.
    window.dispatchEvent(new CustomEvent('mygcflow:video-exported'));
}

// Musique demandée qui n'a pas pu rejoindre la vidéo, côté navigateur (le
// serveur signale lui-même une musique introuvable, cf. capture._audio_warnings).
function musicNotSentWarning() {
    return pkg.t('La musique n\'a pas pu être envoyée au serveur : la vidéo a été créée sans musique.');
}

function musicNotMixedWarning() {
    return pkg.t('La musique n\'a pas pu être ajoutée à la vidéo : elle a été créée sans musique.');
}

// Lancement de l'assemblage vidéo. En POST : la route déclenche un encodage, et
// un GET pouvait être rejoué par un préchargement de lien ou un scanner d'URL.
function postStartCreateVideo(body) {
    return fetchWithTimeout(`${CONFIG.BASE_URL}/start_create_video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // file_name : nom de base de la vidéo (saisie ou thème actif), que le
        // serveur horodate — même règle qu'en capture rapide.
        body: JSON.stringify({ file_name: pkg.recordingFileBaseName?.() || '', ...(body || {}) }),
    }, { timeoutMs: FETCH_TIMEOUTS.control, t: pkg.t });
}

// Suivi d'une tâche de fond serveur : task_poll.mjs (partagé avec le survol 3D).
function pollTaskStatus(taskId, options = {}) {
    return pollTaskStatusShared(taskId, { baseUrl: CONFIG.BASE_URL, t: pkg.t, log: dbgMapgl, ...options });
}

// TODO Voir pour Capture, car à priori c'est forcement == True
async function captureNextFrame(capture, pointOptions, flashOptions, infos, session) {
    // Enregistrement arrêté (ou relancé depuis) : cette boucle n'a plus lieu
    // d'être. stopAnimation a déjà remis la carte et les contrôles en état ;
    // refaire ce nettoyage ici viderait la carte de l'enregistrement suivant.
    // À revérifier après chaque attente, l'arrêt pouvant survenir pendant.
    const cancelled = () => session !== recordingSession;
    if (cancelled()) return;

    if (cameraFollowBlocksDates()) {
        // En mode Images, chaque pas de caméra devient une vraie frame vidéo,
        // mais ne consomme pas le temps d'affichage réservé à la date courante.
        if (capture == true) {
            // Les trajets simulés sont déjà dans le total : il ne grandit que
            // s'ils en demandent davantage que prévu.
            pkg.options.record.nbOfImages = Math.max(
                imageCounter + 2,
                Number(pkg.options.record.nbOfImages) || 0
            );
            await captureElementWithRetry();
            if (cancelled()) return;
            globalRecordFrame++;
            cameraPacingState.travelFrames++;
            cameraPacingState.retarget = true;
        }
        scheduleCaptureFrame(pointOptions, flashOptions, infos, session);
        return;
    }

    // Durée imposée : le trajet de la date courante vient de se terminer, son
    // coût réel est connu — ses images sont recalculées avant d'être capturées.
    if (cameraPacingState.retarget) {
        cameraPacingState.retarget = false;
        if (cameraPacing && currentFrame === 0 && currentDate <= pkg.metadata.endDate) {
            currentDayFrameTarget = cameraPacedFrameTarget(true);
        }
    }

    // Retour au cadrage de départ : ses images sont capturées entre le dernier
    // jour et la pause de fin. Elles le sont même si le retour a été annulé
    // entre-temps (carte déplacée à la main) : la vidéo garde sa durée.
    if (currentDate > pkg.metadata.endDate && recordingReturnFrames > 0) {
        beginCameraReturn();
        recordingReturnFrames--;
        if (capture == true) {
            await captureElementWithRetry();
            if (cancelled()) return;
        }
        globalRecordFrame++;
        scheduleCaptureFrame(pointOptions, flashOptions, infos, session);
        return;
    }

    if (currentDate > pkg.metadata.endDate) {
        for (let extraFrames = 0; extraFrames < pkg.options.record.extraFrames; extraFrames++) {
            // Avancer l'animation d'un cran et redéclencher un rendu : drawActiveFlashes
            // (flashs indexés sur globalRecordFrame) termine
            // ainsi le fondu des flashs encore actifs sur les frames de fin.
            globalRecordFrame++;
            map.render();
            if (capture == true) {
                await captureElementWithRetry();
                // Arrêt pendant les images de fin : ne pas aller jusqu'à
                // l'assemblage d'une vidéo que l'utilisateur vient d'annuler.
                if (cancelled()) return;
                currentFrame++;

            } else {
                currentFrame++;
            }
        }

        // Les uploads sont découplés de la capture : attendre que TOUTES les images
        // soient effectivement envoyées avant de lancer l'assemblage (sinon la vidéo
        // serait assemblée sur des images manquantes). Une erreur d'upload propage ici
        // et déclenche l'abandon propre via scheduleCaptureFrame().
        try { pkg.updateProgressBar({ progress: 99, message: pkg.t('Envoi des dernières images...') }); } catch(_) {}
        await awaitImgEncodes();
        if (cancelled()) return;
        await awaitAllUploads();
        if (cancelled()) return;

        // Traitement de fin
        isRecording = false; // Marquer la fin de l'enregistrement
        // La piste précalculée est indexée sur le temps vidéo : une fois la
        // capture terminée, l'horloge des points repasse au temps réel et un
        // échantillon pourrait téléporter la vue sur la dernière cible.
        cameraTrack = null;
        cameraTrackStartAt = null;
        // Idem pour un vol « tête du trait » en cours, indexé sur cette horloge.
        trailCamJourney = null;
        trailCamJourneyStartedAt = null;
        trailCamLastNow = null;
        endHighResCapture();
        removeCaptureVisibilityGuard();
        releaseImgOutPool(); // libérer les canevas réutilisés (P4)

        // Arrêter la surveillance des performances
        recordingPerformanceMonitor.stopMonitoring();
        
        try { setBackgroundAudioBlocked(false); } catch(_) {}

        // Fermer le toast de chargement
        // IMPORTANT: ne pas utiliser de sélecteur large type [class*="toast"] qui peut matcher le conteneur (.gcm-toast-container)
        // et casser l'affichage des loaders suivants.
        try {
            const loadingToast = document.querySelector('.toast-loading') ||
                               document.querySelector('.gcm-toast') ||
                               document.querySelector('.toast');
            if (loadingToast) {
                pkg.hideToast && pkg.hideToast(loadingToast);
            }

            // Essayer aussi de fermer tous les toasts visibles (sans toucher au conteneur)
            const allToasts = document.querySelectorAll('.gcm-toast, .toast, .toast-loading');
            allToasts.forEach((toast, index) => {
                pkg.hideToast && pkg.hideToast(toast);
            });
        } catch(e) {
            console.warn('Erreur lors de la fermeture du toast:', e);
        }

        // Nettoyer les animations de flash
        if (animationSource) {
            animationSource.clear();
            dbgMapgl('[RECORD END] Animation source nettoyé');
        }
        if (animationLayer) {
            animationLayer.setVisible(false);
            dbgMapgl('[RECORD END] Animation layer masqué');
        }
        clearTravelTrail();
        clearPosesNameLabels();

        // Remettre la carte avec tous les points filtrés
        if (isLifecyclePage()) {
            ensureLifecyclePoints();
            endLifecycleTimeline();
        } else {
            clearMap();
            const allFilteredPoints = getAllFilteredPoints();
            if (allFilteredPoints.length > 0) {
                displayWebGLPoints(allFilteredPoints, pkg.options.point);
                dbgMapgl('[RECORD END] Affichage de', allFilteredPoints.length, 'points filtrés');
            }
        }

        try { pkg.resetControlsToInitialState && pkg.resetControlsToInitialState(); } catch(e) { console.warn(e); }

        // Assembler automatiquement puis nettoyer
        dbgMapgl('[RECORD END] Démarrage de l\'assemblage automatique...');

        // Désactiver temporairement les boutons pour éviter les clics multiples
        setAssembleUiBusy(true);

        // Réutiliser la modal/loader existante pour garantir l'affichage (système qui marche déjà chez toi)
        try { pkg.openModalLoading(pkg.t('Assemblage en cours'), pkg.t('Création de la vidéo à partir des images...')); } catch(e) { console.warn('openModalLoading erreur:', e); }

        // Musique incluse : elle est déjà sur le serveur depuis sa sélection
        // (copie attendue si elle n'est pas finie) ; l'assemblage reçoit son nom.
        // Vrai quand la vidéo sortira sans la musique demandée : l'écran de
        // fin le dit, au lieu d'une vidéo muette sans explication.
        let musicDropped = false;
        // Journées du parcours : chapitres intégrés à la vidéo.
        const chapters = recordingChapters();
        const tryAssembleWithAudio = async () => {
            try {
                const file = includedMusicFile();
                // null : la copie vers le serveur a échoué, même retentée.
                const audioFileName = file ? await musicTrack.serverName(file) : null;
                if (file && !audioFileName) musicDropped = true;
                // Volume effectif : curseur, harmonisé si demandé (cf. audioOutputVolume).
                const audioVol = pkg.audioOutputVolume();
                // FPS configurable : doit correspondre à celui utilisé pour calculer
                // les frames, sinon la vitesse de lecture est faussée côté serveur.
                const fps = normalizeRecordingFps(pkg.options?.record?.fps);
                const body = {
                    fps,
                    color_fidelity: normalizeColorFidelity(pkg.options?.record?.colorFidelity),
                    // Session + nombre de frames : le serveur assemble le dossier
                    // de CETTE capture et refuse un assemblage incomplet.
                    session: captureSessionId,
                    expected_frames: imageCounter,
                };
                if (chapters) body.chapters = chapters;
                if (audioFileName) {
                    body.audio = audioFileName;
                    body.audio_volume = audioVol;
                    body.audio_fade_out = pkg.audioFadeOutPlan()?.seconds || 0;
                    body.audio_start = pkg.audioStartMs() / 1000;
                    // Point de fin dans la musique, et fin de son fondu de
                    // sortie dans la vidéo (là où la musique s'arrête).
                    body.audio_end = pkg.audioEndMs() / 1000;
                    body.audio_fade_out_end = (pkg.audioFadeOutPlan()?.endMs || 0) / 1000;
                    body.audio_fade_in = pkg.audioFadeInPlan()?.seconds || 0;
                    const loop = pkg.audioLoopPlan();
                    if (loop) {
                        body.audio_loop = true;
                        body.audio_loop_end = (loop.endMs || 0) / 1000;
                        body.audio_loop_crossfade = (loop.crossfadeMs || 0) / 1000;
                    }
                }
                return postStartCreateVideo(body);
            } catch(e) {
                console.warn('Assemblage avec audio: fallback sans audio', e);
                if (includedMusicFile()) musicDropped = true;
                const fps = normalizeRecordingFps(pkg.options?.record?.fps);
                return postStartCreateVideo({
                    fps,
                    color_fidelity: normalizeColorFidelity(pkg.options?.record?.colorFidelity),
                    session: captureSessionId,
                    expected_frames: imageCounter,
                    ...(chapters ? { chapters } : {}),
                });
            }
        };

        // Réactive les boutons de l'UI (utilisé dans plusieurs branches)
        const reEnableRecordButtons = () => setAssembleUiBusy(false);
        // Résultat de l'assemblage (nom, taille, durée) pour l'écran de fin.
        let assembledVideo = null;

        tryAssembleWithAudio()
          .then(response => { logToast('Réponse assemblage reçue, status:', response?.status); return response.json(); })
          .then(data => {
            // L'assemblage tourne désormais en tâche de fond : on récupère un task_id
            // et on suit sa progression via /tasks/<id> (fini l'expiration du fetch).
            if (!data || !data.task_id) {
              throw new Error(data && data.message ? data.message : pkg.t('Impossible de lancer l\'assemblage vidéo'));
            }
            dbgMapgl('[RECORD END] Assemblage lancé en tâche de fond, task_id:', data.task_id);
            return pollTaskStatus(data.task_id, {
              onProgress: (p, msg) => {
                // Encodage vidéo mappé sur 0→70% de la barre globale
                try { pkg.updateProgressBar({ progress: Math.round(p * 0.7), message: msg || pkg.t('Création de la vidéo...') }); } catch(e) {}
              }
            });
          })
          .then((result) => {
            assembledVideo = result;
            dbgMapgl('[RECORD END] Assemblage réussi, nettoyage automatique...');
            try { pkg.updateProgressBar({progress: 70, message: pkg.t('Vidéo créée. Nettoyage des images...')}); } catch(e) {}
            try { pkg.updateTextsModal(pkg.t('Nettoyage en cours'), pkg.t('Vidéo créée avec succès. Nettoyage des images...')); } catch(e) {}

            // Nettoyer automatiquement
            return fetchWithTimeout(`${CONFIG.BASE_URL}/clear_pictures_directory`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ action: 'vider_repertoire' })
            }, { timeoutMs: FETCH_TIMEOUTS.control, t: pkg.t });
          })
          .then(response => response ? response.json() : null)
          .then(cleanData => {
            reEnableRecordButtons();
            if (cleanData && cleanData.success) {
              dbgMapgl('[RECORD END] Nettoyage automatique terminé');
              try { pkg.updateProgressBar({progress: 100, message: pkg.t('Nettoyage terminé')}); } catch(e) {}
              setTimeout(() => { try { pkg.closeModalLoading(); } catch(e) {} }, 400);
              announceVideoReady(assembledVideo, musicDropped ? [musicNotSentWarning()] : []);
              warnIfTileErrors();
            } else {
              if (cleanData) console.warn('[RECORD END] Échec du nettoyage:', cleanData.message);
              try { pkg.closeModalLoading(); } catch(e) {}
            }
          })
          .catch(err => {
            console.error('[RECORD END] Erreur dans la chaîne automatique:', err);
            reEnableRecordButtons();
            try { pkg.closeModalLoading(); } catch(e) {}
            pkg.showToast && pkg.showToast(
              pkg.t('Erreur lors du traitement automatique: ${message}', { message: err.message }),
              'error',
              pkg.t('Erreur chaîne'),
              5000
            );
          });

        return;
    }

    if (currentFrame < currentDayFrameTarget) {
        // Capturez la frame actuelle
        if (capture == true) {
            await captureElementWithRetry();
            if (cancelled()) return;
                globalRecordFrame++;  // avancer l'animation d'1 cran par capture
                currentFrame++;
                scheduleCaptureFrame(pointOptions, flashOptions, infos, session);
        } else {
            currentFrame++;
            // De même ici, si vous avez besoin de passer des arguments spécifiques
            scheduleCaptureFrame(pointOptions, flashOptions, infos, session);
        }
    } else {
        // JOUR SUIVANT
        // Mise à jour de la Modale
        updateProgress();

        if (recordingLeadPending) {
            // Pré-roll « piste » écoulé : le jour 0 s'affiche à présent — la
            // caméra vient d'achever son approche sur lui — et reçoit son quota
            // d'images normal. La date n'avance PAS encore : currentDate et
            // recordingDayIndex restent sur le jour 0.
            recordingLeadPending = false;
            currentDayFrameTarget = cameraPacing
                ? cameraPacedFrameTarget(false)
                : framesForDay(0, recordingDayCount, recordingBaseFrameCount);
            displayRecordingStep(pointOptions, flashOptions, infos);
        } else if (isLifecyclePage()) {
            // Plusieurs jours peuvent partager une image : les jours qui n'en
            // reçoivent aucune sont affichés en un seul lot avec le suivant.
            const batch = [];
            do {
                currentDate.setDate(currentDate.getDate() + 1);
                if (currentDate > pkg.metadata.endDate) break;
                recordingDayIndex++;
                currentDayFrameTarget = framesForDay(
                    recordingDayIndex,
                    recordingDayCount,
                    recordingBaseFrameCount,
                    { allowZero: true },
                );
                batch.push(new Date(currentDate));
            } while (currentDayFrameTarget === 0);
            if (batch.length > 0) displayFeaturesForDates(batch, pointOptions, flashOptions, true, infos);
        } else {
            // Pause « piste » planifiée (hold) : avant d'afficher un jour dont
            // le trajet ne tenait pas dans sa fenêtre, on écoule ses images de
            // pause — la date n'avance pas, rien de nouveau n'est affiché. À
            // l'écoulement, on retombe ici et le jour s'affiche normalement.
            const prochainJour = new Date(currentDate);
            prochainJour.setDate(prochainJour.getDate() + 1);
            const holdFrames = !recordingHoldPending && prochainJour <= pkg.metadata.endDate
                ? cameraTrackHoldFrames(recordingDayIndex + 1)
                : 0;
            if (holdFrames > 0) {
                recordingHoldPending = true;
                currentDayFrameTarget = holdFrames;
            } else {
                recordingHoldPending = false;
                currentDate.setDate(currentDate.getDate() + 1);
                if (currentDate <= pkg.metadata.endDate) {
                    recordingDayIndex++;
                    currentDayFrameTarget = cameraPacing
                        ? cameraPacedFrameTarget(false)
                        : framesForDay(
                            recordingDayIndex,
                            recordingDayCount,
                            recordingBaseFrameCount,
                        );
                    displayRecordingStep(pointOptions, flashOptions, infos);
                }
            }
        }
        currentFrame = 0;  // Réinitialisez le compteur de frames pour le nouveau jour
        scheduleCaptureFrame(pointOptions, flashOptions, infos, session);
    }
}

// ---------------- MEDIARECORDER PIPELINE ----------------
function isMediaRecorderSupported() {
    try {
        const hasMR = typeof window !== 'undefined' && 'MediaRecorder' in window;
        const hasCanvasCapture = typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
        // Un format de repli suffit (VP8 sous Firefox, qui n'encode pas le VP9).
        const mimeOk = hasMR && !!browserRecorderMimeType(pkg.options?.record?.mediaRecorder?.mimeType);
        return hasMR && hasCanvasCapture && mimeOk;
    } catch(_) { return false; }
}

function recordAnimationMediaRecorder(){
    // Vérifier données
    if (!hasTimelineData()) {
        pkg.showToast && pkg.showToast(pkg.t('Données en cours de chargement. Réessayez.'), 'warning', pkg.t('Attention'));
        return false;
    }
    const session = ++recordingSession;

    // Bloquer la musique et détecter l'audio pour l'intégrer dans le toast
    let _mrAudioNote = '';
    try {
        setBackgroundAudioBlocked(true);
        stopBackgroundMusic();
        if (includedMusicFile()) {
            _mrAudioNote =pkg.t(' ♪ La musique sera intégrée automatiquement après la capture.');
            // Débloquer un AudioContext PENDANT le geste utilisateur (clic Enregistrer).
            // Le mux audio s'exécute après la capture, hors geste : un contexte créé à ce
            // moment-là resterait "suspended" et produirait une vidéo muette. On le pré-crée
            // et le résume ici pour que muxRecordedVideoWithAudio le réutilise.
            try {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (AC && (!window.mrMuxAudioCtx || window.mrMuxAudioCtx.state === 'closed')) {
                    window.mrMuxAudioCtx = new AC();
                }
                if (window.mrMuxAudioCtx && window.mrMuxAudioCtx.state === 'suspended') {
                    window.mrMuxAudioCtx.resume().catch(()=>{});
                }
            } catch(_) {}
        }
    } catch(_) {}

    // Préparation carte: points initiaux, animations, etc.
    // NB : les points initiaux sont affichés plus bas, APRÈS le window.vectorSource.clear(true)
    // de préparation — sinon ce clear les efface et la vidéo démarre sur une carte vide.
    if (!isLifecyclePage()) {
        try { clearMap(); } catch(_) {}
    }

    // Déterminer plage de dates
    if (pkg.options.animation.dateStart instanceof Date) {
        currentDate = new Date(pkg.options.animation.dateStart);
        pkg.metadata.startDate = new Date(pkg.options.animation.dateStart);
    } else {
        currentDate = new Date(pkg.metadata.startDate); // copie explicite pour ne pas muter pkg.metadata via setDate()
    }
    if (pkg.options.animation.dateEnd instanceof Date) {
        pkg.metadata.endDate = new Date(pkg.options.animation.dateEnd);
    }

    // Frames/informations
    window.vectorSource = window.vectorSource || new ol.source.Vector({ wrapX: true });
    let initialCount;
    if (isLifecyclePage()) {
        ensureLifecyclePoints();
        createFlashElements();
        initialCount = beginLifecycleTimeline(currentDate);
        if (lifecycleCountsFinds()) resetStatsPanelsForAnimation();
    } else {
        window.vectorSource.clear(true);

        // Afficher les caches filtrées jusqu'à la date de début d'animation (sans effet flash).
        // L'état de départ dépend du FILTRE, pas de la date de début : restreindre la période
        // d'animation ne doit pas masquer les caches déjà présentes avant cette date.
        const filteredPointsAtStart = getFilteredPointsAtStart();
        if (filteredPointsAtStart.length > 0) {
            displayWebGLPoints(filteredPointsAtStart, pkg.options.point);
        }
        // DNF déjà en cours la veille du départ (non résolus à cette date),
        // caches posées déjà apparues (dans leur état de ce jour).
        syncDnfToDay(dateToDayNumber(animationStartDate()) - 1);
        syncOwnerToDay(dateToDayNumber(animationStartDate()) - 1);

        createFlashElements();
        resetCameraFollow();
        // Silencieux : isMediaRecording n'est posé que dans
        // startMediaRecorderPipeline, plus bas — sans `silent`, les toasts
        // d'info apparaîtraient au lancement de l'enregistrement.
        resetTravelTrail(true);
        resetStatsPanelsForAnimation();
        initialCount = filteredPointsAtStart.length + countHiddenPointsBefore(animationStartDate());
    }
    animationDatesComplete = false;
    // IMPORTANT : réinitialiser la variable module 'infos' (compteur de caches).
    // startAnimation(true) réutilise ce même objet ; sans reset, cacheNumber
    // repart de l'ancien total accumulé → compteur faux. (Avant : un 'infosLocal'
    // local était créé puis jamais utilisé.)
    infos = createObjectInfos(initialCount);
    pkg.updateCurrentDate(currentDate);

    // UI loader
    const totalMs = computeTotalAnimationMs();
    try { pkg.openModalLoading(
        pkg.t('Enregistrement en cours – Ne pas bouger la fenêtre'),
        pkg.t('Démarrage de la capture...') + _mrAudioNote
    ); } catch(_) {}

    // Appliquer un éventuel ralentissement utilisateur sur la timeline
    const originalTimePerDay = pkg.options.animation.timePerDay;
    const originalFlashDuration = pkg.options.flash.duration;
    const originalTrailDuration = pkg.options.trail?.duration;
    const originalExtraEndSeconds = pkg.options.animation.extraEndSeconds;
    let appliedSlowdown = 1;
    try {
        const sd = Math.max(1, parseInt(pkg.options?.record?.mediaRecorder?.slowdownFactor) || 1);
        appliedSlowdown = sd;
        if (sd > 1) {
            pkg.options.animation.timePerDay = originalTimePerDay * sd;
            // Ralentir aussi l'animation des flashs pour compenser la normalisation
            pkg.options.flash.duration = originalFlashDuration * sd;
            // Idem pour le tracé des traits de déplacement.
            if (pkg.options.trail) pkg.options.trail.duration = normalizeTrailOptions(pkg.options.trail).duration * sd;
            // Idem pour les pseudos des visiteurs (Mes poses).
            nameLabelsTimeScale = sd;
            // Toute la timeline doit être ralentie, y compris la fin demandée.
            // Sinon ffmpeg raccourcit cette partie lors de la normalisation.
            pkg.options.animation.extraEndSeconds = originalExtraEndSeconds * sd;
            dbgMapgl('[RECORD] Slowdown x' + sd + ' appliqué: timePerDay=' + pkg.options.animation.timePerDay + ', flash.duration=' + pkg.options.flash.duration);
        }
    } catch(_) {}

    // Suivi de caméra : trajets simulés depuis la vue de départ et, si la durée
    // est imposée, partage de cette durée — le tout étiré comme la timeline.
    // forRecording : cf. ci-dessus, isMediaRecording n'est pas encore posé.
    prepareCameraPacing({ timelineScale: appliedSlowdown, forRecording: true });

    // Photos du parcours : décodées avant le départ de l'animation (plafond
    // proportionnel, progression et « filmer sans les photos » dans
    // parcoursPhotosPrep). L'attente se tient ici, capture pas encore
    // lancée : après le départ, une photo encore en vol arriverait trop
    // tard pour figurer dans la vidéo.
    parcoursPhotosPrep(session).then(() => {
        // Arrêté pendant l'attente : ne pas démarrer après coup.
        if (session !== recordingSession) return;
        warnMissingParcoursPhotos();
        // Démarrer animation timeline existante (musique bloquée)
        try { startAnimation(true); } catch(_) { startAnimation(); }

        // Démarrer capture MediaRecorder
        startMediaRecorderPipeline(totalMs * appliedSlowdown, appliedSlowdown, session).catch(e => {
            // Arrêté entre-temps : ne pas relancer une capture en mode images.
            if (session !== recordingSession) return;
            console.error('MediaRecorder pipeline error:', e);
            pkg.showToast && pkg.showToast(pkg.t('Erreur de la capture rapide, bascule en mode image par image.'), 'error', pkg.t('Enregistrement'));
            // Stopper proprement la boucle animation (rAF) déjà lancée par startAnimation()
            // AVANT de relancer recordAnimation(), pour éviter deux boucles d'avancement de date en parallèle
            try { stopMediaRecorderPipeline(false); } catch(_) {}
            if (animationRafId) { cancelAnimationFrame(animationRafId); animationRafId = null; }
            // Forcer le mode images pour éviter une boucle infinie MediaRecorder → fallback → MediaRecorder
            try { pkg.options.record.mode = 'images'; } catch(_) {}
            recordAnimation();
        });
    });

    // Restaurer timePerDay après démarrage (sera effectif pour la suite)
    // On le fera surtout à la fin (onStop) pour garantir l’état UI
    mrOnFinalizeRestoreTimePerDay = () => {
        try { pkg.options.animation.timePerDay = originalTimePerDay; } catch(_) {}
        try { pkg.options.flash.duration = originalFlashDuration; } catch(_) {}
        try { if (pkg.options.trail) pkg.options.trail.duration = originalTrailDuration; } catch(_) {}
        try { pkg.options.animation.extraEndSeconds = originalExtraEndSeconds; } catch(_) {}
        nameLabelsTimeScale = 1;
    };
}

function computeTotalAnimationMs(){
    try {
        // Pas restants (jours sans regroupement) depuis currentDate.
        const steps = activeDaySteps();
        const animationDays = steps
            ? steps.stepEnds.length - stepIndexOfDay(steps.stepEnds, rangeDayIndex(currentDate))
            : inclusiveDayCount(currentDate, pkg.metadata.endDate);
        const perDay = Number(pkg.options.animation?.timePerDay) || 50;
        let base = animationDays * perDay;
        // Suivi de caméra : la durée imposée couvre déjà dates et trajets ;
        // sinon les trajets s'ajoutent au temps des dates.
        const cameraBudgetMs = Number(pkg.options.animation?.cameraTimeBudgetMs);
        const cameraTravel = estimateCameraTravel();
        // Mode piste : les trajets se jouent pendant les dates — rien à
        // ajouter, sauf le pré-roll (le trajet du jour 0 joué en tête, avant
        // la première date) et les pauses de dates planifiées (holds), qui
        // allongent l'animation d'autant en rythme libre. Avec durée imposée,
        // cameraBudgetMs inclut déjà les deux.
        if (cameraTravel) base = cameraBudgetMs > 0
            ? cameraBudgetMs
            : (effectiveCameraTrack()
                ? base + (cameraTravel.leadMs || 0) + (pkg.options.animation?.cameraHoldMs || 0)
                : base + cameraTravel.totalMs);
        // Retour au cadrage de départ : déjà dans cameraBudgetMs quand la durée
        // est imposée, à ajouter sinon (suivi « tête du trait » compris, dont
        // le temps des dates exclut déjà le retour).
        if (!(cameraTravel && cameraBudgetMs > 0)) base += pkg.options.animation?.cameraReturnMs || 0;
        const extraEndMs = Math.max(0, Number(pkg.options?.animation?.extraEndSeconds) || 0) * 1000;
        const endHoldMs = automaticEndHoldMs({
            tailFreezeMs: pkg.options.record?.mediaRecorder?.tailFreezeMs,
            flashMode: pkg.options.flash?.mode,
            flashDurationMs: pkg.options.flash?.duration,
        });
        return base + endHoldMs + extraEndMs;
    } catch(_) { return 3000; }
}

// (Re)démarre la boucle de compositing MediaRecorder à partir des paramètres
// mémorisés dans mrDrawParams. Idempotent : ne fait rien si une boucle tourne déjà
// ou si les paramètres ne sont pas encore initialisés. Extrait pour permettre la
// pause/reprise sur changement de visibilité de l'onglet (C8).
function startMrDrawLoop() {
    if (mrDrawIntervalId || !mrDrawParams) return;
    const { viewport, effScale, intervalMs } = mrDrawParams;
    // Reprise après pause (onglet masqué) : l'état de la carte a pu changer sans
    // que nous en soyons informés, la première frame est donc toujours dessinée.
    mapDirtyTracker.markDirty();
    let drawing = false;
    mrDrawIntervalId = setInterval(() => {
        if (!isMediaRecording || drawing) return;

        // Rien n'a bougé depuis la frame précédente : le canvas de sortie garde
        // déjà le bon contenu, on économise le rendu complet de la carte.
        const frameStart = performance.now();
        const signature = overlayContentSignature();
        if (!mapDirtyTracker.shouldDraw(frameStart, signature)) return;

        drawing = true;
        try {
            // renderSync() émet un postrender : la garde évite que notre propre
            // rendu remarque la carte comme sale.
            mrOwnRender = true;
            try { map.renderSync(); } finally { mrOwnRender = false; }
            const canvasList = viewport.querySelectorAll('canvas');
            const w = mrOutCanvas.width;
            const h = mrOutCanvas.height;
            mrOutCtx.clearRect(0, 0, w, h);
            canvasList.forEach(c => { if (c.width > 0 && c.height > 0) mrOutCtx.drawImage(c, 0, 0, w, h); });
            // Légende des zones, puis panneaux de stats sous le titre et les
            // infos, comme dans l'aperçu.
            pkg.addZoneLegendToCanvas?.(mrOutCtx, w, h, effScale);
            pkg.addStatsPanelsToCanvas?.(mrOutCtx, w, h, effScale);
            // Images de l'utilisateur : au-dessus des stats, sous les cartouches.
            pkg.addImagePanelsToCanvas?.(mrOutCtx, w, h, effScale, sampleAppearClock());
            addOverlaysToCanvas(mrOutCtx, w, h, effScale);
            // Attribution du fond de carte, peinte dans la frame (licence).
            drawBasemapAttribution(mrOutCtx, w, h, effScale);
            mapDirtyTracker.noteDraw(frameStart, signature);
        } catch(e) {
            console.warn('Composite frame error:', e);
        } finally {
            // Seules les frames réellement composées alimentent le moniteur : les
            // ticks sautés coûtent ~0 et masqueraient les vraies chutes de perf.
            const frameTime = performance.now() - frameStart;
            recordingPerformanceMonitor.checkPerformance(frameTime, intervalMs, 'mediarecorder');
            drawing = false;
        }
    }, intervalMs);
}

// Signature du contenu redessiné à chaque frame par addOverlaysToCanvas : le
// texte peut changer (date, compteur de caches, titre édité en direct) sans que
// la carte, elle, soit modifiée. La révision du cache couvre les changements de
// style/police/dimension. Lecture de textContent uniquement : pas de reflow.
function overlayContentSignature() {
    try {
        const { title, infos } = getOverlayTextContent();
        // Panneaux de stats : une matrice qui se remplit sur une carte
        // immobile doit quand même produire des frames. Images : une image
        // qui finit de se décoder pendant l'enregistrement (le mode
        // MediaRecorder n'attend pas imagesReady) apparaît dès que possible.
        const stats = pkg.getStatsRevision?.() ?? 0;
        const images = pkg.getImagesRevision?.() ?? 0;
        const zones = pkg.getZoneLayerRevision?.() ?? 0;
        // Un fondu d'image en cours dessine des frames même sur carte immobile.
        const imagesAlpha = pkg.getImagesAlphaSignature?.() ?? '';
        return `${getOverlayCacheRevision()}\u0000${stats}\u0000${zones}\u0000${images}\u0000${imagesAlpha}\u0000${title}\u0000${infos}`;
    } catch(_) {
        // Contenu illisible : on ne prend pas le risque d'une frame périmée.
        mapDirtyTracker.markDirty();
        return null;
    }
}

async function startMediaRecorderPipeline(totalDurationMs, timelineScale = 1, session = recordingSession){
    // Pas d'attente des images de l'onglet Images ici (cf. whenImagesReady) :
    // l'animation est déjà lancée, la capture en temps réel perdrait son
    // début. Ces images sont décodées dès le chargement des préférences et à
    // chaque envoi ; une image encore en cours apparaît dès qu'elle est
    // prête. Les photos du parcours, elles, sont attendues avant le départ
    // de l'animation (recordAnimationMediaRecorder).
    const fps = normalizeRecordingFps(pkg.options.record?.fps);
    const wantedMime = pkg.options?.record?.mediaRecorder?.mimeType || DEFAULT_RECORDER_MIME;
    const mime = browserRecorderMimeType(wantedMime);
    if (mime && mime !== wantedMime) {
        // Le navigateur n'encode pas le format demandé (VP9 sous Firefox) : le
        // dire, la vidéo ne sortira pas dans le format affiché dans les réglages.
        try {
            pkg.showToast && pkg.showToast(
                pkg.t('Format ${wanted} non pris en charge par ce navigateur : enregistrement en ${used}.',
                    { wanted: recorderMimeLabel(wantedMime), used: recorderMimeLabel(mime) }),
                'info', pkg.t('Compatibilité'), 7000);
        } catch(_) {}
    }
    const vbps = normalizeRecordingBitrateMbps(
        Number(pkg.options?.record?.mediaRecorder?.videoBitsPerSecond) / 1_000_000
    ) * 1_000_000;
    const scaleFactor = Math.max(1, Math.min(3, Number(pkg.options?.record?.mediaRecorder?.scaleFactor) || 1));

    // Durée du gel de la dernière frame après la fin réelle de l'animation.
    // L'arrêt du recorder est piloté par finalizeAnimationEnd (fin réelle), pas
    // par un setTimeout théorique qui tronque la vidéo si le rendu prend du retard.
    mrTailMs = automaticEndHoldMs({
        tailFreezeMs: Math.max(0, Number(pkg.options?.record?.mediaRecorder?.tailFreezeMs ?? 3000)) * timelineScale,
        flashMode: pkg.options.flash?.mode,
        // La durée du flash a déjà été multipliée avant le démarrage de l'animation.
        flashDurationMs: pkg.options.flash?.duration,
    });

    // Résolution de sortie : même calcul que le mode images (facteur d'échelle et
    // hauteur visée réunis). La carte est RENDUE à cette densité — tuiles plus
    // fines, vecteurs et textes redessinés — au lieu d'être étirée vers un canvas
    // plus grand, ce qui grossissait l'image sans ajouter le moindre détail.
    //
    // Contrairement au mode images, ce pipeline tourne en temps réel : le coût
    // d'une frame composée croît avec le carré de la densité. Mesuré en rendu
    // logiciel (le pire cas, celui des tests) depuis une fenêtre 1280x540 :
    // 7,5 ms en 1x, 34 ms en 2x, 81 ms en 3x. Au-delà de 2x, 30 images/s n'est
    // plus tenable sans carte graphique : le moniteur de performance prévient
    // alors l'utilisateur des images perdues.
    const plan = beginHighResCapture({ multiplier: scaleFactor }) || {};
    // Repli : si le rendu haute résolution n'a pas pu être activé, on retrouve
    // l'ancien comportement (étirement vers un canvas plus grand) plutôt que de
    // rendre une sortie plus petite que celle demandée.
    const effScale = highResRatio || scaleFactor * getCaptureDpr();

    const viewport = map.getViewport();
    const rect = viewport.getBoundingClientRect();
    mrOutCanvas = document.createElement('canvas');
    mrOutCanvas.width = Math.max(1, Math.floor(rect.width * effScale));
    mrOutCanvas.height = Math.max(1, Math.floor(rect.height * effScale));
    if (plan.limited) {
        try {
            pkg.showToast && pkg.showToast(
                pkg.t ? pkg.t('Résolution réduite aux capacités du navigateur.') : 'Résolution réduite aux capacités du navigateur.',
                'warning', 'Enregistrement', 6000);
        } catch(_) {}
    }
    // Pas de willReadFrequently : ce canvas n'est jamais relu (getImageData) ; il est
    // uniquement composité puis exporté via captureStream. willReadFrequently:true
    // forçait un backing store CPU (pas d'accélération GPU) → compositing lent et saccades.
    mrOutCtx = mrOutCanvas.getContext('2d');

    // Pas d'audio pendant l'enregistrement MediaRecorder : la piste est muxée
    // après coup par muxRecordedVideoWithAudio() (cf. video_postprocess.js).
    const mixedStream = mrOutCanvas.captureStream(fps);

    mrRecordedChunks = [];
    mrRecorder = new MediaRecorder(mixedStream, { mimeType: mime, videoBitsPerSecond: vbps });
    isMediaRecording = true;
    // Horloge « temps actif » : repart de zéro pour cette session. Les pauses
    // « onglet masqué » seront déduites par mrActiveElapsedMs().
    mrStartedAtTs = performance.now();
    mrPausedSince = null;
    mrPausedTotalMs = 0;
    // Instantané du ralentissement réellement appliqué : la préférence peut être
    // modifiée pendant la capture (moniteur de performance), la normalisation
    // finale doit utiliser le facteur en vigueur ici.
    mrAppliedSlowdown = Math.max(1, Number(timelineScale) || 1);

    mrRecorder.ondataavailable = (e) => {
        if (!e.data || e.data.size <= 0) return;
        if (mrVideoStream) {
            mrVideoStream.push(e.data);
            // Un fragment perdu rend la vidéo incomplète : arrêter tout de suite
            // plutôt que de poursuivre une capture irrécupérable.
            if (mrVideoStream.error) {
                console.error('[MediaRecorder] Échec d\'envoi d\'un fragment:', mrVideoStream.error);
                try { pkg.showToast && pkg.showToast(pkg.t('La copie de la vidéo a échoué. Arrêt de l\'enregistrement.'), 'error', pkg.t('Enregistrement'), 8000); } catch(_) {}
                try { stopMediaRecorderPipeline(true); } catch(_) {}
            }
        } else {
            mrRecordedChunks.push(e.data);
        }
    };
    mrRecorder.onstop = () => finalizeMediaRecorderVideo();
    // C9 — Échec de l'encodeur (mémoire, reset GPU...) : sans ce handler, ni onstop
    // ni finalize ne sont appelés, la modale « Enregistrement » reste ouverte à
    // jamais. On arrête proprement le pipeline (stopMediaRecorderPipeline route vers
    // finalize, qui tente de récupérer les chunks déjà capturés et ferme la modale).
    mrRecorder.onerror = (e) => {
        console.error('[MediaRecorder] Erreur encodeur:', e?.error || e);
        try { pkg.showToast && pkg.showToast(pkg.t('Erreur de l\'encodeur vidéo. Arrêt de l\'enregistrement et récupération de la séquence déjà capturée.'), 'error', pkg.t('Enregistrement'), 8000); } catch(_) {}
        try { stopMediaRecorderPipeline(true); } catch(_) {}
    };
    // Utiliser un timeslice plus grand pour réduire le nombre de chunks et la pression GC
    const timesliceMs = Math.max(200, Number(pkg.options?.record?.mediaRecorder?.timesliceMs) || 1000);
    // Délestage mémoire : ouvrir le flux vers le serveur local avant le premier
    // fragment. Sans lui, les chunks s'accumuleraient en RAM jusqu'à la fin
    // (~225 Mo/min à 30 Mbit/s). Repli silencieux sur l'accumulation en mémoire.
    const stream = createVideoStream({
        baseUrl: CONFIG.BASE_URL,
        fetchImpl: (url, opts) => fetchWithTimeout(url, opts, { timeoutMs: FETCH_TIMEOUTS.upload, t: pkg.t }),
        t: pkg.t,
    });
    mrVideoStream = stream;
    let streamError = null;
    try { await stream.begin(); } catch (e) { streamError = e; }
    // Arrêté pendant l'ouverture du flux : mrRecorder et mrVideoStream ne sont
    // plus les nôtres (remis à zéro, voire repris par l'enregistrement suivant).
    // Seul le fichier que le serveur vient d'ouvrir reste à purger.
    if (session !== recordingSession) {
        if (!streamError) stream.abort();
        return;
    }
    if (streamError) {
        console.warn('[MediaRecorder] Flux serveur indisponible, accumulation en mémoire:', streamError);
        mrVideoStream = null;
    }
    mrRecorder.start(timesliceMs);

    // Précalculer les propriétés statiques des overlays pour éviter les reflows par frame
    buildOverlayCache(effScale);

    // Démarrer la surveillance des performances
    recordingPerformanceMonitor.startMonitoring();

    // Suivi « carte sale ». Remise à zéro sûre ici : cette fonction s'exécute de
    // façon synchrone juste après startAnimation(), aucune frame rAF n'a encore pu
    // créer de flash. Un compteur non nul serait donc un reliquat d'une lecture
    // précédente interrompue (listeners jamais expirés faute de rendu), qui
    // désactiverait l'optimisation pour tout l'enregistrement.
    mapDirtyTracker.reset();
    resetPointAppearAnimation();
    // Filet générique : tout rendu déclenché par OpenLayers lui-même (tuile de fond
    // chargée, animation de vue, source modifiée hors animation) passe par un
    // postrender. Nos propres renderSync de compositing en sont exclus par la
    // garde mrOwnRender, sans quoi aucune frame ne serait jamais considérée
    // comme propre.
    mrPostrenderKey = map.on('postrender', () => { if (!mrOwnRender) mapDirtyTracker.markDirty(); });

    // Dessin périodique (compositing) — factorisé au niveau module (startMrDrawLoop)
    // pour pouvoir être suspendu puis relancé lors d'un changement de visibilité de
    // l'onglet (cf. mrVisibilityHandler / C8).
    mrDrawParams = { viewport, effScale, intervalMs: Math.max(4, Math.floor(1000 / fps)) };
    startMrDrawLoop();

    // C8 — Onglet/fenêtre masqué : rAF (avancement des jours) est gelé par le
    // navigateur et le setInterval de compositing est bridé à ~1 Hz, alors que le
    // MediaRecorder continue d'accumuler du temps réel → long segment figé et
    // désynchronisé dans la vidéo. On met donc tout en pause de façon cohérente :
    // pause du recorder (le temps mis en pause est exclu de la vidéo) + arrêt du
    // compositing, ce qui reste synchrone avec l'animation gelée.
    mrVisibilityHandler = () => {
        if (!isMediaRecording) return;
        if (document.hidden) {
            // Figer les horloges : temps actif, minuteurs de fin et filet de
            // sécurité cessent de s'écouler tant que la pause dure.
            if (mrPausedSince === null) mrPausedSince = performance.now();
            mrSafetyTimer.pause();
            mrTailTimer.pause();
            endHoldTimer.pause();
            try { if (mrDrawIntervalId) { clearInterval(mrDrawIntervalId); mrDrawIntervalId = null; } } catch(_) {}
            try { if (mrRecorder && mrRecorder.state === 'recording') mrRecorder.pause(); } catch(_) {}
            // rAF est déjà gelé ; remettre la référence temporelle à null évite tout
            // rattrapage de jours au retour (la 1re frame repart d'un delta nul).
            animationLastTs = null;
            if (!mrVisibilityToast) {
                try { mrVisibilityToast = pkg.showToast && pkg.showToast(pkg.t('Enregistrement en pause : revenez sur cet onglet pour reprendre la capture.'), 'warning', pkg.t('Onglet masqué'), 0); } catch(_) {}
            }
        } else {
            // Déplier la pause : cumuler son temps. Les flashs « live » suivent
            // l'horloge des points, qui exclut ce temps (mrActiveElapsedMs) :
            // ils reprennent là où ils en étaient, sans décalage à appliquer.
            if (mrPausedSince !== null) {
                mrPausedTotalMs += performance.now() - mrPausedSince;
                mrPausedSince = null;
            }
            mrSafetyTimer.resume();
            mrTailTimer.resume();
            endHoldTimer.resume();
            try { if (mrRecorder && mrRecorder.state === 'paused') mrRecorder.resume(); } catch(_) {}
            startMrDrawLoop();
            if (mrVisibilityToast) { try { pkg.hideToast && pkg.hideToast(mrVisibilityToast); } catch(_) {} mrVisibilityToast = null; }
        }
    };
    document.addEventListener('visibilitychange', mrVisibilityHandler);

    // Progression : temps actif, pauses « onglet masqué » exclues — sinon le
    // pourcentage continuerait de grimper pendant que rien n'est enregistré.
    mrProgressIntervalId = setInterval(() => {
        const elapsed = mrActiveElapsedMs();
        const progress = Math.min(100, Math.max(0, (elapsed / totalDurationMs) * 100));
        const _hasAudio = !!includedMusicFile();
        const msg = `${progress.toFixed(1)}% | capture .webm${_hasAudio ? ' ♪' : ''}`;
        try { pkg.updateProgressBar({ progress, message: msg }); } catch(_) {}
    }, 200);

    // Filet de sécurité UNIQUEMENT : l'arrêt normal est déclenché par
    // finalizeAnimationEnd() (fin réelle de l'animation). Ce timeout, volontairement
    // très généreux, ne sert qu'à éviter un enregistrement infini si la fin
    // d'animation n'était jamais atteinte (cas anormal). Il ne doit surtout PAS
    // se déclencher avant la fin réelle, même quand le rendu rame fortement.
    // Suspendable : il s'écoule en temps actif, jamais pendant une pause.
    mrSafetyTimer.arm(Math.max(0, totalDurationMs) * 4 + 60000);
}

function stopMediaRecorderPipeline(finalize){
    try { if (mrDrawIntervalId) { clearInterval(mrDrawIntervalId); mrDrawIntervalId = null; } } catch(_) {}
    try { if (mrProgressIntervalId) { clearInterval(mrProgressIntervalId); mrProgressIntervalId = null; } } catch(_) {}
    mrSafetyTimer.clear();
    mrTailTimer.clear();
    // Toute pause en cours s'arrête avec le pipeline : l'horloge active repartira
    // de zéro à la prochaine session.
    mrPausedSince = null;
    mrPausedTotalMs = 0;

    // Retirer la garde « onglet masqué » (C8) et fermer son toast éventuel.
    try { if (mrVisibilityHandler) { document.removeEventListener('visibilitychange', mrVisibilityHandler); mrVisibilityHandler = null; } } catch(_) {}
    try { if (mrVisibilityToast) { pkg.hideToast && pkg.hideToast(mrVisibilityToast); mrVisibilityToast = null; } } catch(_) {}
    try { if (mrPostrenderKey) { ol.Observable.unByKey(mrPostrenderKey); mrPostrenderKey = null; } } catch(_) {}
    mrOwnRender = false;
    mrDrawParams = null;

    // Arrêter la surveillance des performances
    recordingPerformanceMonitor.stopMonitoring();
    // La carte doit retrouver la densité de l'écran, sinon l'aperçu resterait
    // rendu en haute résolution après l'enregistrement.
    endHighResCapture();

    if (!finalize) {
        // Annulation : aucune vidéo ne doit sortir. Les handlers sont détachés
        // AVANT stop(), qui déclenche sinon onstop — donc la finalisation — de
        // façon asynchrone : la vidéo tronquée était traitée par le serveur puis
        // annoncée « prête », en fermant au passage la fenêtre de progression
        // d'un enregistrement relancé entre-temps.
        const recorder = mrRecorder;
        if (recorder) {
            recorder.ondataavailable = null;
            recorder.onstop = null;
            recorder.onerror = null;
            try { if (recorder.state !== 'inactive') recorder.stop(); } catch(_) {}
            try { recorder.stream?.getTracks().forEach(track => track.stop()); } catch(_) {}
        }
        // Restaurer timePerDay immédiatement
        try { mrOnFinalizeRestoreTimePerDay?.(); } catch(_) {}
        mrOnFinalizeRestoreTimePerDay = null;
        // Un flux ouvert sans finalisation : le purger côté serveur (le fichier
        // partiel n'a plus de raison d'être).
        try { if (mrVideoStream) { mrVideoStream.abort(); mrVideoStream = null; } } catch(_) {}
        mrRecorder = null;
        mrRecordedChunks = [];
        mrOutCanvas = null;
        mrOutCtx = null;
        setVideoProcessing(false);
    } else if (mrRecorder && mrRecorder.state !== 'inactive') {
        try { mrRecorder.stop(); } catch(_) {}
    } else {
        finalizeMediaRecorderVideo();
    }
    isMediaRecording = false;
    mrIsFinalizing = false;
    // Pas de nettoyage audio ici : le flux MediaRecorder ne porte aucune piste
    // audio (elle est ajoutée après coup au mux).
}

function finalizeMediaRecorderVideo(){
    if (mrIsFinalizing) return;
    mrIsFinalizing = true;
    // Levé à chaque issue ci-dessous : vidéo livrée, ou échec annoncé.
    setVideoProcessing(true);
    try {
        const mime = browserRecorderMimeType(pkg.options?.record?.mediaRecorder?.mimeType) || 'video/webm';
        // Chemin « flux » : les fragments ont déjà été poussés au serveur au fil
        // de l'eau — rien à assembler en mémoire, blob reste null.
        const stream = mrVideoStream;
        mrVideoStream = null;
        let blob = stream ? null : new Blob(mrRecordedChunks || [], { type: mime });
        // Nom de l'enregistrement brut remuxé côté serveur (renseigné par
        // finish() du flux) ; il reste dans le dossier de travail du serveur.
        let streamedFile = null;

        // Nom de base de la vidéo (saisie de l'onglet Export, sinon thème actif).
        // Le serveur le nettoie, l'horodate et pose l'extension : aucun nom de
        // fichier n'est construit ici.
        const baseName = pkg.recordingFileBaseName?.() || '';
        // Facteur réellement appliqué à la timeline (instantané du démarrage) :
        // la préférence a pu être modifiée pendant la capture par le moniteur
        // de performance, et normaliser avec une autre valeur désynchroniserait
        // la vidéo (vitesse, audio, tail freeze).
        const slowdown = mrAppliedSlowdown;
        const wantsNorm = !!pkg.options?.record?.mediaRecorder?.offlineNormalization;
        const doNormalize = wantsNorm && slowdown > 1;

        // Ce que le repli navigateur n'a pas pu faire (musique non ajoutée),
        // annoncé avec la vidéo.
        const clientWarnings = [];

        // `video` : description du fichier produit dans le dossier des vidéos
        // (absente si la vidéo n'a été que téléchargée par le navigateur).
        const afterAll = (video) => {
            // Réactiver boutons et fermer loader
            try { pkg.updateProgressBar({ progress: 100, message: pkg.t('Terminé') }); } catch(_) {}
            setTimeout(() => { try { pkg.closeModalLoading(); } catch(_) {} }, 400);
            announceVideoReady(video, clientWarnings);
            warnIfTileErrors();
            // Débloquer la lecture de fond après enregistrement MR
            try { setBackgroundAudioBlocked(false); } catch(_) {}
            setVideoProcessing(false);
        };

        // Repli navigateur : la vidéo finale n'existe que dans cet onglet. Elle
        // rejoint le dossier des vidéos comme les autres ; si cette copie
        // échoue, on la télécharge plutôt que de la perdre.
        const deliver = (finalBlob) => {
            const uploadName = `${baseName || 'mygcflow'}.webm`;
            const fd = new FormData();
            fd.append('video', finalBlob, 'recording.webm');
            fd.append('fileName', uploadName);
            fetchWithTimeout(`${CONFIG.BASE_URL}/upload_video`, { method: 'POST', body: fd }, { timeoutMs: FETCH_TIMEOUTS.videoUpload, t: pkg.t })
                .then(r => r.json())
                .then(res => {
                    if (!res?.success) throw new Error(res?.message || pkg.t('Copie vers le dossier vidéo échouée'));
                    afterAll(res);
                })
                .catch((e) => {
                    console.warn('Copie vers le dossier vidéo échouée, téléchargement de secours:', e);
                    try {
                        const a = document.createElement('a');
                        a.href = URL.createObjectURL(finalBlob);
                        a.download = uploadName;
                        document.body.appendChild(a);
                        a.click();
                        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
                    } catch(err) { console.warn('Download failed:', err); }
                    afterAll();
                });
        };

        // Avant livraison : réécrire l'en-tête WebM pour y injecter la durée réelle.
        // Sans ça, MediaRecorder produit un .webm sans "Duration" : les lecteurs
        // n'affichent pas la durée et la barre de progression ne permet pas de chercher.
        const proceedWith = (finalBlob) => {
            try { pkg.updateTextsModal(pkg.t('Finalisation'), pkg.t('Écriture de la durée de la vidéo...')); } catch(_) {}
            fixWebmFinalDuration(finalBlob)
                .catch(() => null)
                .then((fixedBlob) => deliver(fixedBlob || finalBlob));
        };

        // Musique à intégrer, figée pour toute la suite du traitement.
        const audioFile = includedMusicFile();

        // ---- Repli navigateur (ancien pipeline) : normalisation playbackRate + mux par re-capture ----
        // Lent et doublement lossy, conservé uniquement en secours si le serveur échoue.
        const doMux = (videoBlob) => {
            if (audioFile) {
                try { pkg.updateTextsModal(pkg.t('Ajout audio'), pkg.t('Fusion de la piste audio avec la vidéo en cours...')); } catch(_) {}
                muxRecordedVideoWithAudio(videoBlob, audioFile, {
                    volume: pkg.audioOutputVolume(),
                    fadeOut: pkg.audioFadeOutPlan(),
                    fadeIn: pkg.audioFadeInPlan(),
                    loop: pkg.audioLoopPlan(),
                    startMs: pkg.audioStartMs(),
                    endMs: pkg.audioEndMs(),
                }).then((mixed) => {
                    if (!mixed) clientWarnings.push(musicNotMixedWarning());
                    proceedWith(mixed || videoBlob);
                }).catch((e) => {
                    console.warn('Mux audio échoué, utilisation de la vidéo seule:', e);
                    clientWarnings.push(musicNotMixedWarning());
                    proceedWith(videoBlob);
                });
            } else {
                proceedWith(videoBlob);
            }
        };
        // Le repli navigateur travaille sur un Blob : en chemin « flux », on le
        // re-télécharge depuis le serveur — cas rare (serveur de traitement en
        // échec alors que le flux a abouti), la mémoire n'est plus le souci ici.
        const ensureBlob = () => {
            if (blob) return Promise.resolve(blob);
            if (!streamedFile) return Promise.reject(new Error('pas de données vidéo disponibles'));
            return fetchWithTimeout(
                `${CONFIG.BASE_URL}/recorded_video/${encodeURIComponent(streamedFile)}`,
                {}, { timeoutMs: FETCH_TIMEOUTS.videoUpload, t: pkg.t },
            ).then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.blob();
            });
        };
        const runClientFallback = () => {
            ensureBlob().then((b) => {
                blob = b;
                if (doNormalize) {
                    // Annoncer le facteur réellement applicable : le navigateur plafonne playbackRate.
                    const applicable = clampPlaybackRate(slowdown).rate;
                    try { pkg.updateTextsModal(pkg.t('Normalisation'), pkg.t('Accélération x${applicable} pour lecture à vitesse normale...', { applicable })); } catch(_) {}
                    normalizeRecordedVideoSpeed(blob, slowdown).then((normBlob) => {
                        doMux(normBlob || blob);
                    }).catch((e) => {
                        console.warn('Normalization failed, continue without normalization:', e);
                        doMux(blob);
                    });
                } else {
                    doMux(blob);
                }
            }).catch((e) => {
                console.error('Flux indisponible pour le repli local:', e);
                try { pkg.closeModalLoading(); } catch(_) {}
                try { setBackgroundAudioBlocked(false); } catch(_) {}
                setVideoProcessing(false);
                try { pkg.showToast && pkg.showToast(pkg.t('La vidéo n\'a pas pu être assemblée.'), 'error', pkg.t('Enregistrement'), 8000); } catch(_) {}
            });
        };

        // ---- Traitement serveur (ffmpeg, une seule passe) : normalisation + mux ----
        // Rapide, robuste, sans onglet actif obligatoire. Remplace jusqu'à 3 ré-encodages navigateur.
        const processOnServer = () => new Promise((resolve, reject) => {
            try { pkg.updateTextsModal(pkg.t('Traitement serveur'), pkg.t('Envoi de la vidéo au serveur...')); } catch(_) {}
            // Musique : déjà sur le serveur depuis sa sélection, seul son nom
            // est transmis. Si cette copie a échoué, le fichier part ici.
            const musicServerName = () => (audioFile ? musicTrack.serverName(audioFile) : Promise.resolve(null));
            const launchProcessing = () => musicServerName().then((musicName) => {
                const fd = new FormData();
                if (streamedFile) {
                    // Le .webm est déjà sur le serveur (flux délesté) : on désigne
                    // son nom au lieu de re-téléverser le fichier complet.
                    fd.append('recorded_file', streamedFile);
                } else {
                    fd.append('video', blob, 'recording.webm');
                }
                // Le serveur ne doit accélérer la vidéo que si l'utilisateur a
                // explicitement demandé la normalisation. Auparavant, décocher
                // l'option n'avait aucun effet dans le chemin ffmpeg.
                const speed = serverNormalizationFactor(slowdown, doNormalize);
                fd.append('slowdown', String(speed));
                // Journées du parcours : chapitres intégrés à la vidéo.
                const chapters = recordingChapters(speed);
                if (chapters) fd.append('chapters', chapters);
                fd.append('fps', String(normalizeRecordingFps(pkg.options?.record?.fps)));
                // Fidélité de couleur de l'encodage final (cf. color_fidelity.mjs).
                fd.append('color_fidelity', normalizeColorFidelity(pkg.options?.record?.colorFidelity));
                fd.append('fileName', baseName);
                if (audioFile) {
                    if (musicName) fd.append('audio', musicName);
                    else fd.append('audio', audioFile, audioFile.name || 'music');
                    fd.append('audio_volume', String(pkg.audioOutputVolume()));
                    fd.append('audio_fade_out', String(pkg.audioFadeOutPlan()?.seconds || 0));
                    fd.append('audio_start', String(pkg.audioStartMs() / 1000));
                    fd.append('audio_end', String(pkg.audioEndMs() / 1000));
                    fd.append('audio_fade_out_end', String((pkg.audioFadeOutPlan()?.endMs || 0) / 1000));
                    fd.append('audio_fade_in', String(pkg.audioFadeInPlan()?.seconds || 0));
                    const loop = pkg.audioLoopPlan();
                    if (loop) {
                        fd.append('audio_loop', '1');
                        fd.append('audio_loop_end', String((loop.endMs || 0) / 1000));
                        fd.append('audio_loop_crossfade', String((loop.crossfadeMs || 0) / 1000));
                    }
                }
                try { pkg.updateProgressBar({ progress: 0, message: pkg.t('Traitement serveur...') }); } catch(_) {}
                return fetchWithTimeout(`${CONFIG.BASE_URL}/process_recorded_video`, { method: 'POST', body: fd }, { timeoutMs: FETCH_TIMEOUTS.videoUpload, t: pkg.t });
            })
                .then(r => r.json())
                .then(data => {
                    if (!data || !data.task_id) throw new Error(data && data.message ? data.message : pkg.t('Traitement serveur non démarré'));
                    return pollTaskStatus(data.task_id, {
                        onProgress: (p, msg) => { try { pkg.updateProgressBar({ progress: p, message: msg || pkg.t('Traitement serveur...') }); } catch(_) {} }
                    });
                })
                .then(result => {
                    afterAll(result);
                    resolve();
                })
                .catch(reject);

            if (stream) {
                // Les fragments ont été poussés au fil de l'eau : on attend la
                // file d'envoi puis on demande le remux serveur, qui répare au
                // passage l'élément « Duration » absent des flux MediaRecorder
                // (remplace fixWebmFinalDuration sans charger le blob en mémoire).
                stream.drain()
                    .then(() => stream.finish())
                    .then((fin) => { streamedFile = fin.file; launchProcessing(); })
                    .catch(reject);
            } else {
                // Réécrire la durée du .webm pour que ffmpeg la lise correctement
                // (opération légère, pas de ré-encodage)
                fixWebmFinalDuration(blob).then((fixedBlob) => {
                    blob = fixedBlob || blob;
                    launchProcessing();
                }).catch(reject);
            }
        });

        processOnServer().catch((err) => {
            if (stream && !streamedFile) {
                // Le flux n'a pas abouti (fragment perdu ou remux impossible) :
                // la vidéo est incomplète et rien n'est rattrapable côté client.
                console.error('[MediaRecorder] Flux vidéo incomplet:', err);
                try { stream.abort(); } catch(_) {}
                try { pkg.closeModalLoading(); } catch(_) {}
                try { setBackgroundAudioBlocked(false); } catch(_) {}
                setVideoProcessing(false);
                try { pkg.showToast && pkg.showToast(pkg.t('L\'enregistrement a été interrompu : la copie des données a échoué.'), 'error', pkg.t('Enregistrement'), 8000); } catch(_) {}
                return;
            }
            console.warn('Traitement serveur échoué, repli sur le pipeline navigateur:', err);
            try { pkg.showToast && pkg.showToast(pkg.t('Traitement serveur indisponible, repli local...'), 'warning', pkg.t('Enregistrement'), 4000); } catch(_) {}
            runClientFallback();
        });

    } catch(e) {
        console.error('Finalize MediaRecorder error:', e);
        try { pkg.closeModalLoading(); } catch(_) {}
        setVideoProcessing(false);
    } finally {
        try { if (typeof mrOnFinalizeRestoreTimePerDay === 'function') { mrOnFinalizeRestoreTimePerDay(); } } catch(_) {}
        mrOnFinalizeRestoreTimePerDay = null;
        mrRecorder = null;
        mrRecordedChunks = [];
        mrOutCanvas = null;
        mrOutCtx = null;
        mrIsFinalizing = false;
    }
}

// Le repli navigateur accélère la vidéo via playbackRate, plafonné à 16x par les
// navigateurs : au-delà, la valeur est ignorée en silence et le résultat sort au
// mauvais rythme sans la moindre erreur. On borne donc explicitement la demande,
// on relit le taux réellement retenu par l'élément, et on prévient l'utilisateur
// quand l'accélération obtenue est inférieure à celle demandée.

// mise à jour de la barre de progression
function updateProgress(){
    // Sécuriser nbOfImages pour éviter une division par 0 ou undefined
    const totalImages = Math.max(1, Number(pkg.options.record?.nbOfImages) || 1);
    let percent = Math.min(100, (imageCounter / totalImages) * 100)
    infosProgressBar.progress = percent

    // THROTTLE: Mettre à jour le toast toutes les 2 frames (plus fluide mais raisonnable)
    if (perfMetrics.capturedFrames % 2 === 0 || percent >= 100) {
        const elapsed = performance.now() - perfMetrics.startedAt;
        const avgCapture = perfMetrics.capturedFrames ? (perfMetrics.captureTimeMs / perfMetrics.capturedFrames).toFixed(1) : 0;
        const avgUpload = (perfMetrics.uploadOk + perfMetrics.uploadFail) ? (perfMetrics.uploadTimeMs / (perfMetrics.uploadOk + perfMetrics.uploadFail)).toFixed(1) : 0;
        const fps = elapsed > 0 ? (perfMetrics.capturedFrames / (elapsed / 1000)).toFixed(1) : 0;
        const msg = `${percent.toFixed(1)}% | ${currentDate ? currentDate.toLocaleDateString() : ''} | f:${imageCounter}/${totalImages} | fps:${fps} | cap:${avgCapture}ms | up:${avgUpload}ms`;
        pkg.updateProgressBar({ progress: percent, message: msg });
    }
}


async function captureElement() {
    return new Promise((resolve, reject) => {
        const element = document.getElementById('mapWithFrames');
        if (!element) {
            reject(pkg.t('Élément non trouvé'));
            return;
        }

        const session = recordingSession;
        const captureStart = performance.now();
        perfMetrics.lastCaptureStart = captureStart;

        // OPTIMISATION MAJEURE : Capture canvas-only (3-10x plus rapide)
        try {
            // Timeout de sécurité : si rendercomplete ne se déclenche pas dans 5s,
            // on rejette la Promise pour éviter un blocage silencieux de la capture
            let renderCompleteListenerKey = null;
            const renderTimeout = setTimeout(() => {
                if (renderCompleteListenerKey) {
                    ol.Observable.unByKey(renderCompleteListenerKey);
                    renderCompleteListenerKey = null;
                }
                reject(new Error(pkg.t('Timeout rendercomplete (5s) : rendu carte bloqué')));
            }, 5000);

            // IMPORTANT : enregistrer le listener AVANT map.renderSync() car renderSync()
            // déclenche rendercomplete de façon synchrone. Si le listener est enregistré après,
            // il rate cet événement et la capture se fait sur un rendu ultérieur qui peut ne pas
            // inclure les calques d'animation (animationLayer) mis à jour.
            renderCompleteListenerKey = map.once('rendercomplete', async () => {
                clearTimeout(renderTimeout);
                renderCompleteListenerKey = null;
                try {
                    // Un encodage précédent a échoué : son image manquerait à la
                    // vidéo (l'assemblage compte les images) — l'enregistrement
                    // est abandonné proprement, après les nouveaux essais.
                    if (imgEncodeError) throw imgEncodeError;
                    // Vue 3D : sa carte, hors d'OpenLayers, doit être au
                    // repos — tuiles chargées — avant la composition ; à la
                    // densité de la capture.
                    if (mapHooks()?.captureReady) {
                        await mapHooks().captureReady(getCaptureRatio());
                        if (session !== recordingSession) { resolve(); return; }
                    }
                    // Récupérer tous les canvas de la carte (carte + points WebGL + animations)
                    const viewport = map.getViewport();
                    const allCanvases = viewport.querySelectorAll('canvas');

                    if (allCanvases.length === 0) {
                        reject(new Error(pkg.t('Aucun canvas trouvé dans la carte')));
                        return;
                    }

                    // Dimensions en pixels device (dpr) pour éviter le flou HiDPI :
                    // les canvas de la carte sont rendus par OpenLayers en pixels device.
                    const rect = viewport.getBoundingClientRect();
                    const dpr = getCaptureRatio();
                    const canvasWidth = Math.max(1, Math.floor(rect.width * dpr));
                    const canvasHeight = Math.max(1, Math.floor(rect.height * dpr));

                    // Canevas de sortie du groupe, réutilisé entre frames (P4) une
                    // fois son encodage précédent parti. Pas de willReadFrequently :
                    // canvas jamais relu (uniquement composité puis toBlob) ;
                    // willReadFrequently:true forçait un backing store CPU.
                    if (!imgOutPool) {
                        imgOutPool = Array.from({ length: CAPTURE_ENCODERS }, () => {
                            const canvas = document.createElement('canvas');
                            return { canvas, ctx: canvas.getContext('2d'), busy: null };
                        });
                    }
                    const slot = imgOutPool[imgOutIndex++ % imgOutPool.length];
                    if (slot.busy) await slot.busy;
                    if (session !== recordingSession) { resolve(); return; }
                    if (imgEncodeError) throw imgEncodeError;
                    // Ne redimensionner (ce qui réinitialise le bitmap) que si nécessaire.
                    if (slot.canvas.width !== canvasWidth || slot.canvas.height !== canvasHeight) {
                        slot.canvas.width = canvasWidth;
                        slot.canvas.height = canvasHeight;
                    }
                    const outCanvas = slot.canvas;
                    const ctx = slot.ctx;
                    // Effacer la frame précédente (canvas réutilisé) avant de recomposer.
                    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

                    // Composer tous les canvas (carte + points WebGL + animations).
                    // Chaque canvas OL couvre le même viewport : l'étirer vers la taille de
                    // sortie mappe correctement les sources de résolution différente (P6).
                    allCanvases.forEach(canvas => {
                        if (canvas.width > 0 && canvas.height > 0) {
                            ctx.drawImage(canvas, 0, 0, canvasWidth, canvasHeight);
                        }
                    });

                    // Ajouter les overlays (titre, date, nombre de caches) à l'échelle dpr
                    // Légende des zones, puis panneaux de stats sous le titre et
                    // les infos, comme dans l'aperçu.
                    pkg.addZoneLegendToCanvas?.(ctx, canvasWidth, canvasHeight, dpr);
                    pkg.addStatsPanelsToCanvas?.(ctx, canvasWidth, canvasHeight, dpr);
                    // Images de l'utilisateur : au-dessus des stats, sous les cartouches.
                    pkg.addImagePanelsToCanvas?.(ctx, canvasWidth, canvasHeight, dpr, sampleAppearClock());
                    addOverlaysToCanvas(ctx, canvasWidth, canvasHeight, dpr);
                    // Attribution du fond de carte, peinte dans la frame (licence).
                    drawBasemapAttribution(ctx, canvasWidth, canvasHeight, dpr);

                    // Convertir en WebP Blob puis uploader SANS bloquer la capture
                    // suivante : le numéro de l'image est pris maintenant (ordre de
                    // capture), l'encodage et la mise en file d'envoi continuent en
                    // tâche de fond dans ce canevas (`slot.busy`), et la frame suivante
                    // se compose dans un autre — capture, encodage et upload se
                    // recouvrent (pipeline).
                    const counter = imageCounter++;
                    const startedAt = perfMetrics.lastCaptureStart;
                    slot.busy = new Promise((done) => outCanvas.toBlob(done, CAPTURE_IMAGE_TYPE, CAPTURE_IMAGE_QUALITY))
                        .then(async (blob) => {
                            if (!blob) throw new Error(pkg.t('Échec conversion canvas en blob'));
                            // Mesurer le temps de capture (encodage compris)
                            perfMetrics.captureTimeMs += performance.now() - startedAt;
                            perfMetrics.capturedFrames += 1;
                            perfMetrics.totalFrames += 1;
                            // Backpressure : attend un créneau si trop d'uploads en vol,
                            // et remonte une éventuelle erreur d'upload déjà survenue.
                            await awaitUploadSlot();
                            // Enregistrement arrêté pendant l'encodage : cette image
                            // ne doit pas partir.
                            if (session !== recordingSession) return;
                            // Upload en tâche de fond (ne bloque pas la frame suivante)
                            enqueueImageUpload(blob, counter);
                        })
                        .catch((error) => {
                            if (session === recordingSession) imgEncodeError = imgEncodeError || error;
                        });

                    // NB : recordingPerformanceMonitor.checkPerformance ignore le mode
                    // images (return anticipé) ; on ne l'appelle donc plus ici. Le suivi
                    // du temps de capture se fait via perfMetrics (bilan de fin).

                    try { updateProgress(); } catch(e) {}
                    resolve();
                } catch (error) {
                    reject(error);
                }
            });

            // Forcer un rendu complet (marquer animationLayer dirty pour que postrender fire)
            if (animationLayer) { animationLayer.changed(); }
            if (trailLayer) { trailLayer.changed(); }
            if (trailHeadLayer) { trailHeadLayer.changed(); }
            map.renderSync();

        } catch (error) {
            console.warn('Canvas-only a échoué, fallback vers html2canvas:', error.message);

            // Fallback vers html2canvas avec options optimisées. Chargé à la demande
            // (cf. loadHtml2Canvas) : le préchargement lancé par startRecordingProcess()
            // a normalement déjà résolu à ce stade ; s'il ne l'a pas encore fait (tout
            // premier fallback d'une session, réseau lent), on attend simplement ici.
            loadHtml2Canvas().then(() => {
                const canvasOptions = {
                    backgroundColor: '#ffffff',
                    scale: 1,
                    useCORS: true,
                    allowTaint: false,
                    width: element.offsetWidth,
                    height: element.offsetHeight,
                    // Interface écran uniquement : les pastilles de filtres
                    // actifs ne doivent pas se retrouver dans la vidéo.
                    ignoreElements: (node) => node?.id === 'activeFiltersBar' || node?.id === 'parcoursViewSwitch'
                        || node?.id === 'parcours3dLoading' || node?.id === 'parcours3dStall' || node?.id === 'parcours3dLookNotice',
                    logging: false
                };

                return html2canvas(element, canvasOptions)
                .then(canvas => {
                    perfMetrics.captureTimeMs += performance.now() - perfMetrics.lastCaptureStart;
                    perfMetrics.capturedFrames += 1;
                    perfMetrics.totalFrames += 1;

                    // toBlob() est callback-based : on le wrappe dans une Promise. L'upload
                    // est découplé (file bornée) comme dans le chemin principal.
                    return new Promise((resBlob, rejBlob) => {
                        canvas.toBlob(async (blob) => {
                            if (!blob) { rejBlob(new Error('html2canvas toBlob a retourné null')); return; }
                            try { await awaitUploadSlot(); } catch(e) { rejBlob(e); return; }
                            if (session !== recordingSession) { resBlob(); return; }
                            enqueueImageUpload(blob, imageCounter++);
                            try { updateProgress(); } catch(e) {}
                            resBlob();
                        }, CAPTURE_IMAGE_TYPE, CAPTURE_IMAGE_QUALITY);
                    });
                })
                .then(() => resolve())
                .catch(fallbackError => {
                    console.error('html2canvas a aussi échoué:', fallbackError);
                    reject(fallbackError);
                });
            }).catch(() => {
                // Échec de chargement de html2canvas : impossible de tenter le repli,
                // on rejette avec l'erreur d'origine (comportement identique à l'ancien
                // cas "typeof html2canvas === 'undefined'").
                reject(error);
            });
        }
    });
}

// Capture image par image : affiche le pas qui commence à currentDate (un jour,
// ou des jours vides regroupés avec le suivant) et laisse currentDate sur son
// dernier jour — le passage au pas suivant repart du lendemain.
function displayRecordingStep(pointOptions, flashOptions, infos) {
    const dates = stepDatesFrom(currentDate);
    currentDate = new Date(dates[dates.length - 1]);
    displayFeaturesForDates(dates, pointOptions, flashOptions, true, infos);
}

// Traite un lot de jours consécutifs en une passe : un seul addFeatures et une
// seule mise à jour des infos, quel que soit le nombre de jours rattrapés par la
// frame rAF. Les enregistrements (frame par frame) passent un pas : un jour, ou
// des jours sans trouvaille regroupés avec le suivant (activeDaySteps).
function displayFeaturesForDates(dates, pointOptions, flashOptions, record, infos) {
    if (!dates || dates.length === 0) return;
    // Le curseur de la barre de chronologie suit les jours affichés (le
    // dessin est regroupé à la frame suivante).
    pkg.refreshTimelineBar?.();
    if (isLifecyclePage()) {
        displayLifecycleDates(dates, flashOptions, record, infos);
        return;
    }

    // OPTIMISATION PERFORMANCE : Utilise l'index pré-calculé au lieu du filter coûteux
    // Avant : filter() sur tous les points à chaque frame (très lent)
    // Après : lookup instantanée dans Map pré-calculé (très rapide)

    // IMPORTANT: n'ajouter que les nouveaux points du lot pour éviter l'accumulation de doublons
    // Les points des jours précédents restent déjà visibles car ajoutés aux itérations antérieures

    // Pour l'effet flash, utiliser seulement les points des dates du lot
    let newFeatures = [];
    if (dates.length === 1) {
        // Cas courant : réutiliser directement le tableau indexé, sans recopie.
        newFeatures = pkg.pointsByDate.get(dates[0].toDateString()) || [];
    } else {
        for (const date of dates) {
            appendPoints(newFeatures, pkg.pointsByDate.get(date.toDateString()));
        }
    }

    // Afficher seulement les points des jours du lot
    if (newFeatures.length > 0) {
        displayWebGLPoints(newFeatures, pointOptions, {
            at: sampleAppearClock(),
            // En mode impulsion, chaque point apparaît avec le même décalage que son
            // flash : la vague touche le point et son flash ensemble.
            delayMs: flashOptions.mode === 'impulse' ? staggerDelayMs : null,
        });
    }
    // DNF : apparus au premier échec (avec leur flash), retirés quand la
    // trouvaille les résout — jamais comptés : ce ne sont pas des trouvailles.
    syncDnfToDay(dateToDayNumber(dates[dates.length - 1]), { at: sampleAppearClock() },
        { findFlash: flashOptions, record });
    // Caches posées : apparition, changements d'état et étapes du poseur du
    // lot, avec leurs flashs propres — jamais comptées non plus.
    syncOwnerToDay(dateToDayNumber(dates[dates.length - 1]), { at: sampleAppearClock() },
        { findFlash: flashOptions, record });

    if (flashOptions.mode != "none") {
        // Animation de flash seulement pour les nouvelles features (dates du lot)
        if (record) {
            flashRecord(newFeatures, flashOptions);
        } else {
            flashFeatures(newFeatures, flashOptions);
        }
    }

    // Traits de déplacement : le stylo atteint (ou rattrape) les caches du lot et
    // part vers le prochain jour de trouvailles, pour y arriver à son apparition.
    if (trailState) advanceTravelTrail(dateToDayNumber(dates[dates.length - 1]), sampleAppearClock());

    // affiche éventuellement les infos demandées : la date affichée est celle du
    // dernier jour du lot, le compteur reçoit le total des points ajoutés —
    // locationless masquées comprises (comptées, jamais dessinées).
    displayInfosForDate(infos, dates[dates.length - 1], newFeatures, countHiddenPointsFor(dates));
    // Panneaux de stats : mêmes caches que le compteur (locationless masquées
    // comprises), relues dans l'index par stats_panels.js.
    pkg.accumulateStatsForDates?.(dates, sampleAppearClock());
    // Couche de zones : les zones qui changent de classe passent en fondu.
    pkg.accumulateZonesForDates?.(dates, sampleAppearClock());
    // Images planifiées : fondus à la date du dernier jour du lot.
    pkg.syncImagesToDate?.(dates[dates.length - 1], sampleAppearClock());

    // Mode piste : la caméra suit la piste précalculée (updateCameraFollow) —
    // aucune cible réactive à poser, sinon elle se superposerait à la piste.
    // Mode « tête du trait » : idem, la cible est la position du stylo.
    if (pkg.options.animation?.cameraFollow && !cameraFollowSuspended && !cameraTrack
        && effectiveCameraFollowMode() !== 'trail') {
        // La caméra vise le barycentre du groupe principal des caches du jour
        // (même résumé que la simulation) ; c'est le lissage qui fait le
        // mouvement, pas ce saut de cible.
        const coordinates = newFeatures.map((feature) => ol.proj.fromLonLat([
            feature.geometry.coordinates[0],
            feature.geometry.coordinates[1],
        ]));
        cameraDynamism = effectiveCameraDynamism();
        const view = map.getView();
        const summary = summarizeCameraFocus(
            coordinates,
            cameraWorldWidth(),
            view.getCenter()?.[0],
        );
        const target = summary?.center || null;
        const targetExtent = summary?.extent || null;
        if (target && shouldMoveCamera(
            view.getCenter(),
            view.getResolution(),
            map.getSize(),
            targetExtent,
            cameraDynamism,
        )) {
            // Même décision que la simulation : un jour qui tient dans le
            // cadrage de départ y ramène la caméra.
            const homeTarget = effectiveCameraPreferHome()
                ? preferredHomeTarget(cameraHome, view.getCenter(), map.getSize(),
                    targetExtent, cameraDynamism, cameraWorldWidth())
                : null;
            cameraTargetIsHome = !!homeTarget;
            // « Cadrer le jour » vise le centre de l'étendue, pas le
            // barycentre : le zoom calculé sur l'étendue suppose la vue
            // centrée dessus (jour « grappe + cache isolée »).
            cameraTarget = homeTarget || (effectiveCameraFitDay() && targetExtent
                ? ol.extent.getCenter(targetExtent)
                : target);
            // Étendue propre au jour visé : elle choisira le zoom d'arrivée
            // du trajet quand l'option « cadrer le jour » est active.
            cameraTargetExtent = targetExtent;
            cameraJourney = null;
            cameraJourneyStartedAt = null;
            cameraTravelPending = true;
        }
    }

    // Source de changement principale de l'animation : signalée explicitement pour
    // que la frame suivante du compositing MR soit composée sans attendre le
    // postrender naturel d'OpenLayers (qui arriverait une frame plus tard).
    mapDirtyTracker.markDirty();
}

// affiche les infos (date, nb de caches) en fonction des jours.
// hiddenCount : caches du lot comptées sans point (locationless masquées) —
// elles montent le compteur comme les points affichés.
function displayInfosForDate(infos, date, featuresForDate, hiddenCount = 0) {
    if (infos.displayDate) {
        pkg.updateCurrentDate(date);
    }
    if (infos.displayNumberofCaches) {
        const newCaches = featuresForDate.length + hiddenCount;
        infos.cacheNumber += newCaches
        // L'animation du compteur ne dure jamais plus d'un jour d'animation : la
        // valeur exacte du jour est toujours atteinte avant le jour suivant.
        cacheCountAnimator.setTarget(
            infos.cacheNumber,
            sampleAppearClock(),
            Math.min(COUNTER_ANIMATION_MS, animationMsPerDay()),
        );
    }    
}

// -------------- MODE ÉVOLUTION ------------------------------
//
// Toutes les caches filtrées sont ajoutées une seule fois à la source ; leur
// apparition (placement) et leur disparition (archivage) sont calculées par le
// style WebGL à partir des variables evo* (voir evolution_style.mjs), mises à
// jour par updatePointAppearClock. Les données et la chronologie vivent dans
// evolution_data.js ; ici, seulement ce qui touche la carte et l'animation.

// Remplace les points affichés par les caches de la sélection courante.
export function setLifecycleFeatures(olFeatures) {
    features = Array.isArray(olFeatures) ? olFeatures : [];
    if (vectorLayer && isLayerOnMap(map, vectorLayer) && window.vectorSource) {
        // Le layer garde son style : seules les features changent. Le recréer
        // à chaque filtre relancerait la compilation des shaders, et un layer
        // WebGL retiré pendant la préparation de ses buffers lève une erreur
        // dans OpenLayers.
        // clear(true) : vidage en bloc plutôt que retrait une par une de
        // l'index spatial — quasi-quadratique (100 000 points : ~6 s contre
        // ~70 ms). Rien n'écoute les événements removefeature, et les
        // abonnements aux changements des features sont bien résiliés.
        window.vectorSource.clear(true);
        if (features.length > 0) window.vectorSource.addFeatures(features);
        evolutionPointsLoaded = true;
    } else {
        clearMap();
        if (features.length > 0) displayWebGLPoints(features, pkg.options.point);
    }
    showLifecycleRestState();
    // Fonds IGN : proposés seulement si toutes ces caches sont en France.
    pkg.refreshBasemapCoverage?.();
}
// Nom historique, encore appelé par evolution_data.js.
export const setEvolutionFeatures = setLifecycleFeatures;

// Positions [lon, lat] des caches ou étapes des pages Évolution, Mes poses et
// Parcours (celles posées par setLifecycleFeatures).
export function lifecyclePointLonLats() {
    const out = [];
    for (const feature of features || []) {
        const geometry = feature?.getGeometry?.();
        if (!geometry || geometry.getType?.() !== 'Point') continue;
        const [lon, lat] = ol.proj.toLonLat(geometry.getCoordinates());
        if (Number.isFinite(lon) && Number.isFinite(lat)) out.push([lon, lat]);
    }
    return out;
}

// Cadre la vue sur l'étendue [ouest, sud, est, nord] (degrés) d'une base.
// Sert au mode Évolution et au cadrage automatique du mode principal
// (préférence map_framing = "fit", voir fitViewOnData dans bdd.js).
// onlyIfOutside : ne rien faire si la zone est déjà (en partie) visible, pour
// respecter un cadrage choisi par l'utilisateur.
export function fitMapView(lonLatExtent, { onlyIfOutside = false } = {}) {
    if (!map || !Array.isArray(lonLatExtent) || !lonLatExtent.every(Number.isFinite)) return;
    const extent = ol.proj.transformExtent(lonLatExtent, 'EPSG:4326', 'EPSG:3857');
    const view = map.getView();
    const size = map.getSize();
    if (onlyIfOutside && size) {
        const visible = view.calculateExtent(size);
        if (ol.extent.intersects(visible, extent)) return;
    }
    view.fit(extent, { padding: [40, 40, 40, 40], maxZoom: 13, size });
}

// Remet les caches dans la source si un nettoyage de la carte les en a retirées.
function ensureLifecyclePoints() {
    if (evolutionPointsLoaded && vectorLayer && isLayerOnMap(map, vectorLayer)) return;
    clearMap();
    if (features && features.length > 0) displayWebGLPoints(features, pkg.options.point);
}

// Carte au repos : état final à la date de fin, ligne d'infos et date à
// l'avenant (la date avant les compteurs : la balise {date} la lit).
export function showLifecycleRestState() {
    const rest = lifecycleEngine()?.restState?.();
    if (!rest) return;
    if (rest.date) pkg.updateCurrentDate(rest.date);
    resetLifecycleCounters(rest.values);
    // Panneaux Stats : retour aux totaux de l'état de fin (repos).
    pkg.refreshStatsPanels?.();
    pkg.showZonesRest?.();
    // Au repos, le planing d'apparition des images est ignoré (comme
    // showRestInfos de la page principale) — sans cela, une image planifiée
    // gardait après l'arrêt l'état du dernier jour joué.
    pkg.syncImagesToRest?.();
    mapDirtyTracker.markDirty();
    try { map.render(); } catch (_) {}
}
// Nom historique, encore appelé par evolution_data.js.
export const showEvolutionRestState = showLifecycleRestState;

// Début d'animation ou d'enregistrement ; retourne les compteurs du moteur
// ({ actives, placees, archivees } en Évolution) juste avant la date de début.
function beginLifecycleTimeline(startDate) {
    const disappear = pkg.options.flash?.disappear;
    if (disappear?.color) disappear.rgb = pkg.hexToRgb(disappear.color);
    if (disappear?.border_color) disappear.border_rgb = pkg.hexToRgb(disappear.border_color);
    const counters = lifecycleEngine()?.begin?.(startDate, pkg.metadata.endDate, sampleAppearClock(),
        { stagger: pkg.options.flash?.mode === 'impulse' }) || {};
    // Couche de zones (Évolution) : état de la veille du départ.
    try { pkg.resetZonesForAnimation?.({ startDate }); }
    catch (e) { console.warn('resetZonesForAnimation error:', e); }
    return counters;
}

function endLifecycleTimeline() {
    lifecycleEngine()?.end?.();
    showLifecycleRestState();
}

function hasTimelineData() {
    if (isLifecyclePage()) return !!lifecycleEngine()?.hasData?.();
    // Les locationless masquées n'ont pas de point mais restent comptées :
    // une sélection qui n'en contient que des masquées a quand même une
    // chronologie à jouer (le compteur avance de jour en jour).
    return !!((pkg.pointsByDate && pkg.pointsByDate.size > 0)
        || (pkg.hiddenPointsByDate && pkg.hiddenPointsByDate.size > 0));
}

// Mode du flash retenu pour la pause de fin : sur les pages « cycle de vie »,
// les flashs propres au moteur (disparition, événements) comptent aussi — ils
// peuvent être les seuls actifs.
export function effectiveFlashMode() {
    const mode = pkg.options.flash?.mode || 'none';
    if (mode !== 'none' || !isLifecyclePage()) return mode;
    return lifecycleEngine()?.hasOwnFlashes?.() ? 'circle' : 'none';
}

// Équivalent de displayFeaturesForDates pour les pages « cycle de vie » :
// aucun point n'est ajouté ni retiré, le jour courant avance et les flashs
// partent.
function displayLifecycleDates(dates, flashOptions, record, infos) {
    const at = sampleAppearClock();
    const ev = lifecycleEngine()?.step?.(dates, at);
    if (!ev) return;

    // Panneaux Stats : le lot du moteur (poses, archivages, événements)
    // alimente les accumulateurs de la page.
    pkg.accumulateLifecycleStats?.(dates, ev, at);
    // Couche de zones : caches posées et archivées du lot (fondus).
    pkg.accumulateZonesForDates?.(dates, at);
    // Images planifiées : fondus à la date du dernier jour du lot.
    pkg.syncImagesToDate?.(dates[dates.length - 1], at);

    if (Array.isArray(ev.flashes)) {
        // Flashs par événement, déjà choisis et dimensionnés par le moteur :
        // un appel par jeu d'options (le cache de styles les partage).
        const byOptions = new Map();
        for (const { feature, options } of ev.flashes) {
            if (!feature || !options) continue;
            let list = byOptions.get(options);
            if (!list) byOptions.set(options, (list = []));
            list.push(feature);
        }
        for (const [options, list] of byOptions) {
            pushFeatureFlashes(list, options, record, options.mode === 'impulse');
        }
    } else {
        if (flashOptions.mode !== 'none' && ev.placed.length > 0) {
            pushFeatureFlashes(ev.placed, flashOptions, record, flashOptions.mode === 'impulse');
        }
        const disappear = pkg.options.flash?.disappear;
        if (disappear && disappear.mode && disappear.mode !== 'none' && ev.archived.length > 0) {
            pushFeatureFlashes(ev.archived, disappear, record, false);
        }
    }
    if (ev.placed.length > 0 || ev.archived.length > 0 || ev.changed) {
        extendPointsAnimation(at + Math.max(POINT_APPEAR_MS, POINT_DISAPPEAR_MS) + IMPULSE_MAX_STAGGER_MS);
    }
    // Pseudos des visiteurs (Mes poses) : étiquettes du lot, déjà choisies
    // par le moteur (poses_names_model.mjs).
    if (Array.isArray(ev.names) && ev.names.length > 0) spawnPosesNameLabels(ev.names, at);

    if (infos.displayDate) pkg.updateCurrentDate(dates[dates.length - 1]);
    if (infos.displayNumberofCaches) {
        // Valeurs absolues des compteurs de la ligne d'infos (actives
        // présentes, cumuls…), chacun animé vers sa nouvelle valeur.
        const duration = Math.min(COUNTER_ANIMATION_MS, animationMsPerDay());
        const keys = lifecycleCounterKeys();
        for (const key of keys) lifecycleCounter(key).setTarget(ev.values?.[key], at, duration);
        if (keys.length) infos.cacheNumber = ev.values?.[keys[0]];
    }

    mapDirtyTracker.markDirty();
    // Aucune feature n'a changé : rien ne redemande de rendu à OpenLayers.
    if (!isRecording && !isMediaRecording) map.render();
}

// Flashs de features OpenLayers (mode Évolution) : même file que flashRecord /
// flashFeatures, sans reconversion des coordonnées. Le décalage de vague est
// précalculé sur chaque feature (attribut 'stagger', en ms).
function pushFeatureFlashes(olFeatures, flashOptions, record, useStagger) {
    if (soloActive()) return;
    const durationMs = Math.max(0, Number(pkg.options.flash?.duration) || 0);
    if (record) {
        const maxFrames = Math.max(1, pkg.options.record.flashFrames || 1);
        const startFrame = globalRecordFrame;
        for (let i = 0; i < olFeatures.length; i++) {
            const feature = olFeatures[i];
            const delay = useStagger && durationMs > 0
                ? Math.round((Number(feature.get('stagger')) || 0) * maxFrames / durationMs)
                : 0;
            mapDirtyTracker.beginAnimation();
            activeFlashes.push({
                geometry: feature.getGeometry(),
                cacheType: feature.get('cache_type'),
                flashOptions,
                startFrame: startFrame + delay,
                maxFrames,
            });
        }
        return;
    }
    const start = sampleAppearClock(); // horloge des points, comme flashFeatures
    for (let i = 0; i < olFeatures.length; i++) {
        const feature = olFeatures[i];
        mapDirtyTracker.beginAnimation();
        activeFlashes.push({
            geometry: feature.getGeometry(),
            cacheType: feature.get('cache_type'),
            flashOptions,
            start: start + (useStagger ? (Number(feature.get('stagger')) || 0) : 0),
            duration: durationMs,
        });
    }
}

// -------------- TRAITS DE DÉPLACEMENT -------------------------
//
// Le trajet (étapes et polyligne) est calculé par travel_trail.mjs au lancement
// de la lecture ou de l'enregistrement, puis mémoïsé. Pendant l'animation, un
// « stylo » avance le long de la polyligne : à chaque jour de trouvailles
// affiché, il part vers le suivant pour y arriver quand ses caches apparaissent.
// Le dessin se fait dans le postrender d'une couche dédiée, directement sur le
// canvas : pas de géométrie OpenLayers créée à chaque frame.

// Période de la tête « pulsante », en ms d'horloge des points.
const TRAIL_PULSE_MS = 1200;
// Deux sommets consécutifs plus proches que cela (px écran) ne sont pas tracés
// séparément : moins de segments quand beaucoup d'étapes se superposent à
// l'écran (vue très dézoomée). Le coût restant est surtout la rastérisation.
const TRAIL_MIN_STEP_PX = 1.5;

function currentTrailOptions() {
    return normalizeTrailOptions(pkg.options.trail);
}

// Durée max réellement appliquée à un tracé : la borne 100-10000 ms vaut pour la
// saisie utilisateur, pas pour l'exécution — le ralentissement MediaRecorder
// multiplie la préférence pendant la capture et peut légitimement la dépasser.
function trailStrokeDurationMs() {
    const d = Number(pkg.options.trail?.duration);
    return Number.isFinite(d) && d > 0 ? d : TRAIL_DEFAULTS.duration;
}

// Deux couches : le trait SOUS les points (1001), pour mener aux caches sans
// jamais les masquer, et la tête (le géocacheur) AU-DESSUS, sinon elle
// disparaîtrait sous la cache sur laquelle elle vient de se poser. Les flashs
// (1100) restent au premier plan.
function ensureTrailLayers() {
    if (!trailLayer || !isLayerOnMap(map, trailLayer)) {
        trailLayer = new ol.layer.Vector({
            source: new ol.source.Vector(), style: null, zIndex: 1000, visible: false,
        });
        trailLayer.set('globeKeep', true);
        trailLayer.on('postrender', drawTravelTrail);
        map.addLayer(trailLayer);
    }
    if (!trailHeadLayer || !isLayerOnMap(map, trailHeadLayer)) {
        trailHeadLayer = new ol.layer.Vector({
            source: new ol.source.Vector(), style: null, zIndex: 1050, visible: false,
        });
        trailHeadLayer.set('globeKeep', true);
        trailHeadLayer.on('postrender', drawTravelTrailHead);
        map.addLayer(trailHeadLayer);
    }
}

function setTrailLayersVisible(visible) {
    const solo = !!pkg.zonesOnly?.();
    for (const layer of [trailLayer, trailHeadLayer]) {
        if (!layer) continue;
        layer.setVisible(visible && !solo);
        if (visible) layer.changed();
    }
}

// Mode « zones seules » (option du thème, onglet Zones) : points, trajet et
// flashs masqués pour lire la carte colorée seule. La visibilité de base du
// trajet est reproduite ici (trait : aperçu ou animation ; tête : animation
// seulement) ; les points et leurs pendants (poses, DNF, anneaux) sont
// toujours visibles hors mode solo. Ces couches naissent à la demande (lancement,
// saut, premier DNF affiché…) : chacune est créée avec `visible: !soloActive()`,
// sinon elle réapparaîtrait en cours de lecture.
function soloActive() {
    return !!pkg.zonesOnly?.();
}

// Points de la couche principale masqués : mode solo, ou page dont le moteur
// dessine lui-même ses points (Parcours en rendu « pastilles », au repos comme
// en lecture). Ils restent dans la source : flashs, compteurs et étendue en
// dépendent.
function mainPointsHidden() {
    return soloActive() || !!lifecycleEngine()?.hidesPoints?.();
}

// Visibilité effective de la couche principale (relevés de tests).
export function mainPointsLayerVisible() {
    return !!vectorLayer && isLayerOnMap(map, vectorLayer) && vectorLayer.getVisible();
}

export function syncSoloLayers() {
    const solo = soloActive();
    if (vectorLayer) vectorLayer.setVisible(!mainPointsHidden());
    for (const layer of [posesActivityLayer, ownerLayer, ownerRingLayer, dnfLayer, dnfRingLayer]) {
        if (layer) layer.setVisible(!solo);
    }
    if (trailLayer) trailLayer.setVisible(!solo && !!(trailState || trailPreview));
    if (trailHeadLayer) trailHeadLayer.setVisible(!solo && !!trailState);
    if (animationLayer) animationLayer.setVisible(!solo);
    // Couche masquée = plus de postrender : les flashs en cours ne seraient
    // jamais retirés de la file ni décomptés (mapDirtyTracker).
    if (solo && activeFlashes.length) {
        for (let i = 0; i < activeFlashes.length; i++) mapDirtyTracker.endAnimation();
        activeFlashes = [];
    }
}

// Clé de mémoïsation du trajet : révision de l'index des jours, réglages de
// tracé et borne de fin. Toute divergence invalide la géométrie calculée.
function trailGeometryKey(opts) {
    const endDay = dateToDayNumber(animationEndDate());
    return [
        pkg.pointsByDateRevision,
        pkg.isDnfInTrail?.() ? 'dnf' + pkg.dnfRevision : 'sans-dnf',
        pkg.isOwnerInTrail?.() ? 'poses' + pkg.ownerRevision : 'sans-poses',
        opts.routing, opts.clusterKm, opts.jumpKm, opts.jumpStyle, opts.curve,
        Number.isFinite(endDay) ? endDay : 'all',
    ].join('|');
}

// Trajet de la sélection courante. Recalculé seulement si les données
// (révision de l'index des jours) ou les réglages de tracé ont changé :
// relancer une lecture ou un enregistrement ne coûte rien de plus.
function getTrailGeometry(opts) {
    const endDay = dateToDayNumber(animationEndDate());
    const key = trailGeometryKey(opts);
    if (trailGeometry?.key === key) return trailGeometry;

    const startedAt = performance.now();
    const days = [];
    for (const [dateKey, points] of pkg.pointsByDate.entries()) {
        const day = dateToDayNumber(new Date(dateKey));
        if (!Number.isFinite(day) || !points?.length) continue;
        // Les trouvailles postérieures à la date de fin ne font pas partie de
        // l'animation (le passé avant la date de début reste inclus : il
        // positionne le stylo).
        if (Number.isFinite(endDay) && day > endDay) continue;
        days.push({
            day,
            points: points.map((feature) => feature.geometry.coordinates),
            // Heure de passage fiable (étapes Labs) : elle ordonne la
            // journée. Le `time_find` des géocaches est factice, jamais lu ici.
            times: points.map((feature) => timeOfDaySeconds(feature.properties?.found_local_time)),
        });
    }
    // Un DNF est un déplacement : chaque tentative est une étape du trajet,
    // sauf si l'utilisateur les en a retirées (préférence dnf_in_trail).
    const visitEnd = Number.isFinite(endDay) ? endDay : Infinity;
    if (pkg.isDnfInTrail?.()) {
        mergeTrailVisits(days, dnfVisitsByDay(pkg.getDnfEntries?.() || [], visitEnd));
    }
    // Pose, maintenance, désactivation, archivage : le poseur s'est déplacé
    // jusqu'à sa cache (préférence owner_in_trail).
    if (pkg.isOwnerInTrail?.()) {
        mergeTrailVisits(days, ownerVisitsByDay(pkg.getOwnerEntries?.() || [], visitEnd));
    }
    const route = buildTrailRoute(days, opts);
    const path = buildTrailPath(route, {
        project: (lon, lat) => ol.proj.fromLonLat([lon, lat]),
        curve: opts.curve,
        jumpKm: opts.jumpKm,
        jumpStyle: opts.jumpStyle,
    });
    trailGeometry = { key, route, path, buildMs: performance.now() - startedAt };
    dbgMapgl('[TRAIL] Trajet calculé :', route.lon.length, 'étapes,', path.cum.length,
        'sommets en', trailGeometry.buildMs.toFixed(1), 'ms');
    return trailGeometry;
}

// Ajoute aux jours du trajet des passages hors trouvailles (DNF, caches
// posées) : Map jour → [[lon, lat], …], sans heure de passage.
function mergeTrailVisits(days, visits) {
    if (!visits.size) return;
    const byDay = new Map(days.map((entry) => [entry.day, entry]));
    for (const [day, coords] of visits) {
        const entry = byDay.get(day);
        if (entry) {
            appendPoints(entry.points, coords);
            appendPoints(entry.times, coords.map(() => null));
        } else {
            const added = { day, points: coords.slice(), times: coords.map(() => null) };
            days.push(added);
            byDay.set(day, added);
        }
    }
    days.sort((a, b) => a.day - b.day);
}

// À appeler au début d'une lecture ou d'un enregistrement, une fois les points
// antérieurs à la date de début affichés. `silent` supprime les toasts d'info :
// sur le chemin MediaRecorder, `isMediaRecording` n'est posé qu'au démarrage
// effectif du pipeline (il choisit la source de l'horloge), après cet appel.
function resetTravelTrail(silent = false) {
    // L'aperçu statique cède la place à l'animation ; l'arrêt de lecture, lui,
    // ne l'efface pas (clearTravelTrail ne touche pas trailPreview) : après un
    // stop, l'utilisateur revoit sa route.
    clearTrailPreview();
    clearTravelTrail();
    if (isLifecyclePage()) return;
    const opts = currentTrailOptions();
    if (!opts.enabled) return;

    let geometry;
    try {
        geometry = getTrailGeometry(opts);
    } catch (e) {
        console.warn('[TRAIL] Trajet impossible à calculer, animation sans traits :', e);
        return;
    }
    const { route, path } = geometry;
    // Le trait est activé mais sans effet visible : le dire, hors capture
    // (en enregistrement, un toast n'apparaîtrait pas dans la vidéo mais
    // dérangerait l'utilisateur qui la prépare).
    if (!silent && !isRecording && !isMediaRecording) {
        if (route.lon.length < 2) {
            pkg.showToast?.(pkg.t('Aucun déplacement à tracer pour cette sélection.'), 'info', pkg.t('Trajet'));
        } else if (route.fallbackDays.length > 0) {
            pkg.showToast?.(pkg.t('Journées très chargées : regroupement automatique appliqué sur le rayon choisi.'), 'info', pkg.t('Trajet'));
        }
    }
    const startDay = dateToDayNumber(animationStartDate());
    if (route.days.length === 0 || !Number.isFinite(startDay)) return;

    // Trouvailles antérieures à la date de début : le stylo part de la dernière
    // étape connue, sans que ce passé soit dessiné.
    const firstIdx = nextDayIndex(route, startDay - 1);
    const startLen = firstIdx > 0 ? lengthAtDay(route, path, firstIdx - 1) : 0;
    trailState = {
        route,
        path,
        startDay,
        startLen,
        hasHistory: firstIdx > 0,
        firstDay: firstIdx < route.days.length ? route.days[firstIdx] : Infinity,
        pen: { fromLen: startLen, toLen: startLen, startAt: -Infinity, endAt: -Infinity },
        shownDay: startDay - 1,
        shownAt: null,
        scheduledIdx: -1,
        approachPending: true,
    };
    trailDrawnMax = { vertices: 0, length: 0 };
    trailLastDrawMs = null;
    trailLastStrokeDurationMs = null;
    ensureTrailLayers();
    setTrailLayersVisible(true);
}

// Retire le trait (arrêt, fin d'enregistrement, nouvelles données).
// Ne touche pas volontairement trailPreview : l'aperçu survit à l'arrêt de la
// lecture (l'utilisateur revoit sa route). Il est effacé explicitement par
// resetTravelTrail (l'animation prend le relais), addVector (les données
// changent) et refreshTrailPreview (mode Évolution).
function clearTravelTrail() {
    setTrailAnimating(false);
    trailState = null;
    trailDrawnVertices = 0;
    setTrailLayersVisible(false);
}

// --- Aperçu statique du trajet ------------------------------------------------
//
// Le trajet calculé (étapes + polyligne mémoïsée) affiché tel quel, sans
// animation : tout le parcours à pleine opacité, style courant, pas de tête.
// Utile pour vérifier les réglages de tracé sans lancer la lecture.

export function isTrailPreviewActive() {
    return !!trailPreview;
}

export function toggleTrailPreview() {
    if (trailPreview) {
        clearTrailPreview();
        return false;
    }
    // Le trajet n'a pas de sens en mode Évolution (onglet absent) ; pendant
    // une lecture ou un enregistrement, l'aperçu serait de toute façon masqué
    // par l'animation — le bouton est alors désactivé côté UI. La pause garde
    // animationInProgress vrai (isIdleState seul la laisserait passer). Trajet
    // désactivé, l'aperçu reste ouvrable : il sert à régler avant d'activer.
    if (isLifecyclePage() || !isIdleState() || isAnimationInProgress()) return !!trailPreview;
    const opts = currentTrailOptions();

    let geometry;
    try {
        geometry = getTrailGeometry(opts);
    } catch (e) {
        console.warn('[TRAIL] Aperçu impossible à calculer :', e);
        return false;
    }
    if (geometry.route.lon.length < 2) {
        pkg.showToast?.(pkg.t('Aucun déplacement à tracer pour cette sélection.'), 'info', pkg.t('Trajet'));
        return false;
    }
    trailPreview = { route: geometry.route, path: geometry.path };
    ensureTrailLayers();
    // La couche de tête reste cachée : pas de géocacheur dans l'aperçu.
    trailLayer.setVisible(!pkg.zonesOnly?.());
    trailLayer.changed();
    return true;
}

function clearTrailPreview() {
    if (!trailPreview) return;
    trailPreview = null;
    // Sans animation en cours la couche n'a plus rien à dessiner ; sinon
    // l'animation la garde visible (le reprendre n'arrive que via
    // resetTravelTrail, qui réaffiche ensuite les deux couches).
    if (trailLayer) {
        if (!trailState) trailLayer.setVisible(false);
        else trailLayer.changed();
    }
}

// Réglages modifiés pendant l'aperçu : recalcul si la géométrie a divergé
// (la clé mémoïsée couvre routing/clusterKm/jumpKm/jumpStyle/curve et la
// borne de fin), redessin sinon. Le trajet désactivé ne ferme PAS l'aperçu :
// il est permis justement pour régler avant d'activer.
export function refreshTrailPreview() {
    if (!trailPreview) return;
    const opts = currentTrailOptions();
    if (isLifecyclePage()) {
        clearTrailPreview();
        return;
    }
    let geometry;
    try {
        geometry = getTrailGeometry(opts);
    } catch (e) {
        console.warn('[TRAIL] Aperçu impossible à recalculer :', e);
        clearTrailPreview();
        return;
    }
    trailPreview = { route: geometry.route, path: geometry.path };
    trailLayer?.changed();
}

// Premier trajet : planifié comme si la veille de la date de début venait de
// s'afficher. Appelé par startAnimation, donc APRÈS l'éventuel ralentissement
// MediaRecorder : durées et rythme sont ceux de la capture. En image par image,
// le premier jour s'affiche dès la frame 0 et c'est lui qui lance le stylo.
function startTravelTrailApproach() {
    if (!trailState?.approachPending) return;
    scheduleTravelTrail(trailState.startDay - 1, sampleAppearClock());
}

// Un lot de jours vient de s'afficher ; `lastDay` est son dernier jour.
function advanceTravelTrail(lastDay, now) {
    if (!trailState || !Number.isFinite(lastDay)) return;
    scheduleTravelTrail(lastDay, now);
}

function scheduleTravelTrail(lastDay, now) {
    const state = trailState;
    state.approachPending = false;
    state.shownDay = lastDay;
    state.shownAt = now;

    const { route, path } = state;
    const nextIdx = nextDayIndex(route, lastDay);
    // Jour sans trouvaille : le trait déjà planifié poursuit sa route.
    if (nextIdx === state.scheduledIdx) return;
    state.scheduledIdx = nextIdx;

    // Durée brute de la préférence (non bornée) : le ralentissement
    // MediaRecorder la multiplie au-delà de la saisie maximale autorisée.
    const maxDurationMs = trailStrokeDurationMs();
    state.lastStrokeDurationMs = maxDurationMs;
    trailLastStrokeDurationMs = maxDurationMs;
    const msPerDay = animationMsPerDay();
    // Étapes déjà affichées : le stylo doit les avoir atteintes, sinon il est en
    // retard et repart immédiatement.
    const behindLen = Math.max(state.startLen, nextIdx > 0 ? lengthAtDay(route, path, nextIdx - 1) : 0);
    let targetLen;
    let arrivalAt;
    if (nextIdx < route.days.length) {
        targetLen = lengthAtDay(route, path, nextIdx);
        // Estimation : les pas (jours, ou jours vides regroupés) défilent au
        // rythme configuré. Si le suivi de caméra fait attendre une date, le
        // stylo arrive en avance et patiente.
        arrivalAt = now + (stepIndexOfDayNumber(route.days[nextIdx]) - stepIndexOfDayNumber(lastDay)) * msPerDay;
    } else {
        targetLen = behindLen;
        arrivalAt = now + Math.min(maxDurationMs, msPerDay);
    }
    state.pen = scheduleStroke(state.pen, { now, targetLen, arrivalAt, maxDurationMs, behindLen });
    mapDirtyTracker.markDirty();
}

// Avant chaque rendu : vrai tant que le trait change d'une frame à l'autre
// (stylo en mouvement ou en attente de départ, fondu de la traînée pendant
// l'animation), pour entretenir le rendu et le compositing MediaRecorder.
function updateTravelTrail(now) {
    const state = trailState;
    let active = false;
    if (state && pkg.options.trail?.enabled === true) {
        active = now < state.pen.endAt
            || (isAnimationInProgress() && state.shownAt !== null && now - state.shownAt < animationMsPerDay());
    }
    setTrailAnimating(active);
    return active;
}

function setTrailAnimating(active) {
    if (active === trailAnimating) return;
    trailAnimating = active;
    if (active) mapDirtyTracker.beginAnimation();
    else mapDirtyTracker.endAnimation();
}

// État du trait pour la frame en cours, commun au trait et à sa tête. null si
// rien n'est à dessiner.
function trailFrame(event) {
    const state = trailState;
    const frameState = event.frameState;
    if (!state) {
        // Aperçu statique : tout le trajet est déjà « tracé » (stylo en bout
        // de chemin, jour courant infini). L'animation, si elle tourne,
        // l'emporte sur l'aperçu.
        if (!trailPreview) return null;
        const opts = currentTrailOptions();
        if (!opts.enabled) return null;
        return {
            state: {
                path: trailPreview.path,
                route: trailPreview.route,
                startDay: -Infinity,
                hasHistory: false,
            },
            preview: true,
            opts,
            now: sampleAppearClock(),
            penLen: trailPreview.path.length,
            dayNow: Infinity,
            ratio: frameState.pixelRatio || 1,
            m: composeTransform(event.inversePixelTransform, frameState.coordinateToPixelTransform),
        };
    }
    const opts = currentTrailOptions();
    if (!opts.enabled) return null;
    const now = sampleAppearClock();
    // Jour courant en continu, pour un fondu sans à-coups : au plus un jour
    // après le dernier affiché (pause, attente du suivi de caméra).
    const msPerDay = Math.max(1, animationMsPerDay());
    const elapsed = state.shownAt === null ? 0 : (now - state.shownAt) / msPerDay;
    return {
        state,
        opts,
        now,
        penLen: penLengthAt(state.pen, now),
        dayNow: state.shownDay + Math.min(1, Math.max(0, elapsed)),
        ratio: frameState.pixelRatio || 1,
        m: composeTransform(event.inversePixelTransform, frameState.coordinateToPixelTransform),
    };
}

// Listener postrender de trailLayer : le trait lui-même.
function drawTravelTrail(event) {
    const startedAt = performance.now();
    trailDrawnVertices = 0;
    const frame = trailFrame(event);
    if (!frame) return;
    const { state, opts, penLen, dayNow, ratio, m } = frame;
    const { path } = state;
    // Aperçu : tout le trajet (minDay = -Infinity) à pleine opacité, sans le
    // fondu de persistance — c'est le tracé calculé, pas la traînée animée.
    const minDay = frame.preview ? -Infinity
        : opts.persistDays > 0
            ? Math.max(state.startDay, dayNow - opts.persistDays)
            : state.startDay;
    const range = visibleVertexRange(path, penLen, minDay);
    if (!range) return;

    const ctx = event.context;
    const width = opts.width * ratio;
    const alpha = opts.opacity / 100;
    const bucketOf = frame.preview
        ? () => 1
        : (v) => opacityBucket(trailOpacity(dayNow - path.vday[v], opts.persistDays));
    const runs = splitTrailRuns(path.kind, bucketOf, range.first, range.last);
    // Longueur de carte -> pixels du canvas, pour caler les tirets sur la
    // distance parcourue : le motif ne « glisse » pas quand la queue avance.
    const pxPerUnit = ratio / event.frameState.viewState.resolution;
    const dash = {
        solid: [],
        dashed: [width * 3, width * 2],
        dotted: [0.01, width * 2.2],
    }[opts.lineStyle];
    const jumpDash = [width * 1.2, width * 2.4];
    const globe = globeProjector();

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = opts.color;
    for (const glow of opts.effect === 'glow' ? [true, false] : [false]) {
        for (const run of runs) {
            if (run.kind === SEGMENT_HIDDEN || run.bucket <= 0) continue;
            if (glow) {
                ctx.setLineDash([]);
                ctx.lineWidth = width * 3;
                ctx.globalAlpha = alpha * run.bucket * 0.22;
            } else {
                ctx.setLineDash(run.kind === SEGMENT_JUMP_DASHED ? jumpDash : dash);
                ctx.lineDashOffset = path.cum[run.start - 1] * pxPerUnit;
                ctx.lineWidth = width;
                ctx.globalAlpha = alpha * run.bucket;
            }
            const minStep = TRAIL_MIN_STEP_PX * ratio;
            if (globe) strokeTrailRunOnGlobe(ctx, path, run, range, globe, event.inversePixelTransform, minStep);
            else strokeTrailRun(ctx, path, run, range, m, minStep);
        }
    }
    ctx.restore();
    trailDrawnMax.vertices = Math.max(trailDrawnMax.vertices, trailDrawnVertices);
    trailDrawnMax.length = Math.max(trailDrawnMax.length, penLen);
    trailLastDrawMs = performance.now() - startedAt;
}

// Listener postrender de trailHeadLayer : la tête, c'est-à-dire le géocacheur.
// Masquée avant qu'il ait une position connue, et pendant un grand saut
// « masqué » (il se téléporte).
function drawTravelTrailHead(event) {
    const frame = trailFrame(event);
    // Pas de tête dans l'aperçu : rien ne se déplace, un point fixe en bout de
    // trajet ferait croire à une position courante.
    if (!frame || frame.preview || frame.opts.head === 'none') return;
    const { state, opts, now, penLen, ratio, m } = frame;
    const { path } = state;
    const started = state.hasHistory || penLen > state.startLen + 1e-6 || state.shownDay >= state.firstDay;
    if (!started) return;
    const head = pointAtLength(path, penLen);
    if (!head) return;
    if (path.kind[head.segment] === SEGMENT_HIDDEN && penLen < path.cum[head.segment] - 1e-6) return;

    const ctx = event.context;
    const globe = globeProjector();
    const onGlobe = globe?.project(head.x, head.y);
    if (globe && !onGlobe) return; // derrière la Terre
    const [hx, hy] = onGlobe
        ? applyTransform(event.inversePixelTransform, onGlobe)
        : applyTransform(m, [head.x, head.y]);
    const radius = Math.max(2.5, opts.width * 1.4) * ratio;
    ctx.save();
    ctx.strokeStyle = opts.color;
    ctx.fillStyle = opts.color;
    if (opts.head === 'pulse') {
        const phase = (((now % TRAIL_PULSE_MS) + TRAIL_PULSE_MS) % TRAIL_PULSE_MS) / TRAIL_PULSE_MS;
        ctx.globalAlpha = (1 - phase) * 0.7;
        ctx.lineWidth = 1.5 * ratio;
        ctx.beginPath();
        ctx.arc(hx, hy, radius * (1 + 1.8 * phase), 0, Math.PI * 2);
        ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(hx, hy, radius, 0, Math.PI * 2);
    ctx.fill();
    // Liseré clair : la tête reste lisible sur un fond de la même couleur.
    ctx.lineWidth = 1.2 * ratio;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.stroke();
    ctx.restore();
}

// Trace un tronçon (segments run.start..run.end) en un seul stroke. Le dernier
// segment visible s'arrête au stylo s'il est en cours de tracé.
function strokeTrailRun(ctx, path, run, range, m, minStep) {
    const xy = path.xy;
    const v0 = run.start - 1;
    let lastX = m[0] * xy[2 * v0] + m[2] * xy[2 * v0 + 1] + m[4];
    let lastY = m[1] * xy[2 * v0] + m[3] * xy[2 * v0 + 1] + m[5];
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    for (let v = run.start; v <= run.end; v++) {
        let x = xy[2 * v];
        let y = xy[2 * v + 1];
        if (v === range.last && range.partial) [x, y] = range.point;
        const px = m[0] * x + m[2] * y + m[4];
        const py = m[1] * x + m[3] * y + m[5];
        if (v < run.end && Math.abs(px - lastX) + Math.abs(py - lastY) < minStep) continue;
        ctx.lineTo(px, py);
        lastX = px;
        lastY = py;
        trailDrawnVertices++;
    }
    ctx.stroke();
}

// Même tronçon sur le globe (vue 3D) : un long segment y est courbe, et le trait
// s'interrompt là où il passe derrière la Terre.
function strokeTrailRunOnGlobe(ctx, path, run, range, globe, toCanvas, minStep) {
    const xy = path.xy;
    let [x0, y0] = [xy[2 * (run.start - 1)], xy[2 * (run.start - 1) + 1]];
    let last = null;
    const to = (x, y, end) => {
        const css = globe.project(x, y);
        if (!css) { last = null; return; }
        const p = applyTransform(toCanvas, css);
        if (last && !end && Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) < minStep) return;
        if (last) ctx.lineTo(p[0], p[1]);
        else ctx.moveTo(p[0], p[1]);
        last = p;
        trailDrawnVertices++;
    };
    ctx.beginPath();
    to(x0, y0, true);
    for (let v = run.start; v <= run.end; v++) {
        const [x, y] = v === range.last && range.partial ? range.point : [xy[2 * v], xy[2 * v + 1]];
        const steps = curveSteps(x0, y0, x, y);
        for (let k = 1; k <= steps; k++) {
            to(x0 + (x - x0) * k / steps, y0 + (y - y0) * k / steps, v === run.end && k === steps);
        }
        [x0, y0] = [x, y];
    }
    ctx.stroke();
}

// Un réglage d'apparence a changé : le trait affiché (animation, aperçu ou
// trait terminé) est redessiné tout de suite, sans attendre la frame suivante.
export function refreshTravelTrailStyle() {
    if ((trailState || trailPreview) && trailLayer?.getVisible()) map.render();
}

// Vrai si les réglages de tracé ont divergé de la géométrie mémoïsée : le trait
// affiché (animation en cours ou terminée) ne reflète pas les derniers réglages.
export function isTrailGeometryStale() {
    return !!trailGeometry && trailGeometry.key !== trailGeometryKey(currentTrailOptions());
}

// État observable du trait, pour les tests navigateur et le diagnostic.
export function getTravelTrailDebugState() {
    const state = trailState;
    const now = pointAppearClock.last;
    return {
        active: !!state,
        preview: !!trailPreview,
        layerVisible: !!trailLayer?.getVisible(),
        stops: trailGeometry?.route.lon.length ?? 0,
        vertices: trailGeometry?.path.cum.length ?? 0,
        fallbackDays: trailGeometry?.route.fallbackDays?.length ?? 0,
        totalLength: trailGeometry?.path.length ?? 0,
        startLength: state?.startLen ?? 0,
        penLength: state ? penLengthAt(state.pen, now) : 0,
        drawnVertices: trailDrawnVertices,
        maxDrawnVertices: trailDrawnMax.vertices,
        maxDrawnLength: trailDrawnMax.length,
        buildMs: trailGeometry?.buildMs ?? null,
        lastDrawMs: trailLastDrawMs,
        // trailState disparaît à l'arrêt (clearTravelTrail) : repli sur la
        // valeur conservée pour le diagnostic post-enregistrement.
        strokeDurationMs: state?.lastStrokeDurationMs ?? trailLastStrokeDurationMs,
    };
}

// -------------- PSEUDOS DES VISITEURS (Mes poses) -------------
//
// Le moteur de la page choisit les étiquettes d'un lot de jours
// (poses_names_model.mjs) ; elles sont animées et dessinées ici, dans le
// postrender d'une couche dédiée (name_labels.mjs), avec l'horloge des
// points : même rendu en lecture, en capture image par image et en
// MediaRecorder.

// Mémoïsé sur l'identité du bloc (commitNames le remplace, jamais muté en
// place) : normaliser ~50 clés à chaque postrender serait du gaspillage.
let namesOptsSrc;
let namesOptsMemo = null;
function currentNamesOptions() {
    const src = pkg.options?.point?.posesNames;
    if (src !== namesOptsSrc) {
        namesOptsSrc = src;
        namesOptsMemo = normalizePosesNames(src);
    }
    return namesOptsMemo;
}

// Les familles « sans » et « arrondie » des étiquettes citent des polices
// servies en local (style.css) : lancer leur téléchargement dès la création de
// la couche, puis redessiner quand elles arrivent — les métriques mesurées
// avec le repli sont invalidées, faute de quoi une étiquette née avant la
// police garderait la mauvaise largeur jusqu'à sa fin.
function ensureNamesFonts() {
    if (namesFontsWatched || typeof document === 'undefined') return;
    namesFontsWatched = true;
    try {
        for (const spec of [
            '400 16px Inter', '700 16px Inter', 'italic 400 16px Inter', 'italic 700 16px Inter',
            '400 16px Nunito', '700 16px Nunito', 'italic 400 16px Nunito', 'italic 700 16px Nunito',
            '400 16px Oswald', '700 16px Oswald', 'italic 400 16px Oswald', 'italic 700 16px Oswald',
            '400 16px Merriweather', '700 16px Merriweather', 'italic 400 16px Merriweather', 'italic 700 16px Merriweather',
            '400 16px "JetBrains Mono"', '700 16px "JetBrains Mono"', 'italic 400 16px "JetBrains Mono"', 'italic 700 16px "JetBrains Mono"',
            '400 16px Caveat', '700 16px Caveat', 'italic 400 16px Caveat', 'italic 700 16px Caveat',
        ]) {
            document.fonts?.load?.(spec);
        }
        document.fonts?.ready?.then(() => {
            for (const l of nameLabels.labels) { l.metrics = null; l.metricsCss = null; }
            if (nameLabels.labels.length > 0 || namesPreview) try { map.render(); } catch (_) {}
        });
    } catch (_) {}
}

function ensureNameLabelsLayer() {
    if (!map) return;
    ensureNamesFonts();
    if (!nameLabelsLayer || !isLayerOnMap(map, nameLabelsLayer)) {
        nameLabelsLayer = new ol.layer.Vector({
            // Au-dessus des flashs (1100) : un pseudo ne se cache pas sous
            // le cercle de sa propre trouvaille.
            source: new ol.source.Vector(), style: null, zIndex: 1150,
        });
        nameLabelsLayer.on('postrender', drawNameLabelsLayer);
        map.addLayer(nameLabelsLayer);
    }
}

function measureNameText(text, font) {
    if (!namesMeasureCtx) namesMeasureCtx = document.createElement('canvas').getContext('2d');
    namesMeasureCtx.font = font;
    return namesMeasureCtx.measureText(text).width;
}

function nameCacheTypeColor(type) {
    const color = type && pkg.defaultGcColors ? pkg.defaultGcColors[type] : null;
    return typeof color === 'string' && color.startsWith('#') ? color : null;
}

// Tant qu'une étiquette est à l'écran, chaque frame diffère : le compositing
// MediaRecorder ne doit rien sauter.
function syncNameLabelsAnimating() {
    const active = nameLabels.labels.length > 0;
    if (active === nameLabelsAnimating) return;
    nameLabelsAnimating = active;
    if (active) mapDirtyTracker.beginAnimation();
    else mapDirtyTracker.endAnimation();
}

// Réglages au moment de faire naître des étiquettes : durée de vie
// effective (fixe, ou selon le rythme — names_density.mjs). Rythme en temps
// vidéo : en capture rapide, timePerDay et la durée des étiquettes sont tous
// deux étirés du ralentissement, qu'il ne faut pas compter deux fois.
function namesSpawnOptions(extra = null) {
    const opts = currentNamesOptions();
    if (opts.duration_mode !== 'rhythm') return extra ? { ...opts, ...extra } : opts;
    const videoMsPerDay = animationMsPerDay() / (nameLabelsTimeScale || 1);
    return { ...opts, ...extra, duration_ms: effectiveNameDurationMs(opts, videoMsPerDay) };
}

function spawnPosesNameLabels(candidates, at) {
    ensureNameLabelsLayer();
    nameLabels.previewing = false;
    spawnNameLabels(nameLabels, candidates, {
        at,
        opts: namesSpawnOptions(),
        timeScale: nameLabelsTimeScale,
        anchorOf: (c) => c.feature?.getGeometry?.()?.getCoordinates?.() ?? null,
        pixelOf: (coord) => { try { return map.getPixelFromCoordinate(coord); } catch (_) { return null; } },
        measure: measureNameText,
    });
    syncNameLabelsAnimating();
}

function clearPosesNameLabels() {
    clearNameLabels(nameLabels);
    namesPreview = false;
    nameLabels.previewing = false;
    syncNameLabelsAnimating();
}

function drawNameLabelsLayer(event) {
    if (nameLabels.labels.length === 0 && !namesPreview) {
        syncNameLabelsAnimating();
        return;
    }
    const now = sampleAppearClock();
    const opts = currentNamesOptions();
    const frameState = event.frameState;
    const m = composeTransform(event.inversePixelTransform, frameState.coordinateToPixelTransform);
    drawNameLabels(event.context, nameLabels, {
        now,
        opts,
        ratio: frameState.pixelRatio || 1,
        toPixel: (c) => [m[0] * c[0] + m[2] * c[1] + m[4], m[1] * c[0] + m[3] * c[1] + m[5]],
        cacheTypeColor: nameCacheTypeColor,
    });
    // Aperçu : la vague qui s'achève enfile la suivante.
    if (namesPreview && nameLabels.labels.length === 0) queueNamesPreviewWave();
    syncNameLabelsAnimating();
    // Lecture live seulement : en capture, la boucle de capture pilote les
    // rendus (cf. drawActiveFlashes) ; en pause, les étiquettes sont figées.
    if (nameLabels.labels.length > 0 && !isRecording && !isMediaRecording && livePausedAt === null) {
        map.render();
    }
}

// Un réglage d'apparence a changé : les étiquettes affichées (aperçu, pause)
// sont redessinées tout de suite.
export function refreshPosesNamesStyle() {
    if (nameLabels.labels.length > 0 || namesPreview) {
        try { map.render(); } catch (_) {}
    }
}

export function isPosesNamesPreviewActive() {
    return !!namesPreview;
}

// Aperçu en boucle sur quelques caches visibles, carte au repos, avec des
// pseudos réels : même dessin et même horloge que la lecture.
export function togglePosesNamesPreview() {
    if (namesPreview) {
        namesPreview = false;
        return false;
    }
    if (!isPosesPage() || !isIdleState() || isAnimationInProgress()) return false;
    if (pickFlashPreviewFeatures().length === 0) {
        pkg.showToast?.(pkg.t('Aucune cache visible à l’écran : déplacez la carte au-dessus de vos points.'), 'info', pkg.t('Pseudos'));
        return false;
    }
    ensureNameLabelsLayer();
    namesPreview = true;
    namesPreviewWaves = 0;
    queueNamesPreviewWave();
    try { map.render(); } catch (_) {}
    return true;
}

function queueNamesPreviewWave() {
    const features = pickFlashPreviewFeatures().slice(0, 6);
    const candidates = lifecycleEngine()?.namesPreview?.(features, namesPreviewWaves) || [];
    if (candidates.length === 0) {
        namesPreview = false;
        return;
    }
    namesPreviewWaves++;
    nameLabels.previewing = true;
    spawnNameLabels(nameLabels, candidates, {
        at: sampleAppearClock() + FLASH_PREVIEW_GAP_MS,
        // Plafond ignoré : la vague entière se montre.
        opts: namesSpawnOptions({ max_visible: 60 }),
        anchorOf: (c) => c.feature?.getGeometry?.()?.getCoordinates?.() ?? null,
        pixelOf: (coord) => { try { return map.getPixelFromCoordinate(coord); } catch (_) { return null; } },
        measure: measureNameText,
    });
    syncNameLabelsAnimating();
}

// État observable (tests navigateur, diagnostic).
export function getNameLabelsDebugState() {
    const now = pointAppearClock.last;
    return {
        ...nameLabelsSnapshot(nameLabels, now, currentNamesOptions()),
        now,
        preview: !!namesPreview,
        waves: namesPreviewWaves,
        timeScale: nameLabelsTimeScale,
        layer: !!nameLabelsLayer && isLayerOnMap(map, nameLabelsLayer),
        animating: nameLabelsAnimating,
    };
}

// -------------- FLASH ---------------------------------------

function flashGeometry(featureData) {
    return new ol.geom.Point(ol.proj.fromLonLat([
        featureData.geometry.coordinates[0],
        featureData.geometry.coordinates[1]
    ]));
}

// Enregistrement : l'avancement d'un flash se compte en captures
// (globalRecordFrame), pas en temps réel, pour rester déterministe.
function flashRecord(features, flashOptions = pkg.options.flash) {
    // Zones seules : couche des flashs masquée, donc jamais dessinée — un
    // flash enfilé ne serait jamais retiré de la file (cf. drawActiveFlashes).
    if (soloActive()) return;
    const maxFrames = Math.max(1, pkg.options.record.flashFrames || 1);
    // Capturer la valeur de globalRecordFrame au moment de l'appel (frame de départ du flash)
    const startFrame = globalRecordFrame;

    const stagger = flashOptions.mode === 'impulse';

    features.forEach(featureData => {
        const [lon, lat] = featureData.geometry.coordinates;
        // Un flash en cours redessine la carte à chaque rendu : le compositing MR
        // ne peut donc rien sauter tant qu'il n'est pas terminé.
        mapDirtyTracker.beginAnimation();
        activeFlashes.push({
            geometry: flashGeometry(featureData),
            cacheType: featureData.properties?.cache_type,
            flashOptions,
            startFrame: startFrame + (stagger ? staggerDelayFrames(lon, lat, maxFrames, flashOptions.duration) : 0),
            maxFrames,
        });
    });
}

// Lecture live : l'avancement se mesure sur l'horloge des points
// (sampleAppearClock), qui exclut les pauses : un flash se fige avec les
// points au lieu de se terminer pendant la pause.
function flashFeatures(features, flashOptions) {
    if (soloActive()) return;
    const start = sampleAppearClock();
    // Durée figée au lancement du flash ; forme, taille et couleur restent relues
    // à chaque frame (voir flashStyleAt).
    const duration = flashOptions.duration;
    const stagger = flashOptions.mode === 'impulse';

    features.forEach(featureData => {
        const [lon, lat] = featureData.geometry.coordinates;
        mapDirtyTracker.beginAnimation();
        activeFlashes.push({
            geometry: flashGeometry(featureData),
            cacheType: featureData.properties?.cache_type,
            flashOptions,
            start: start + (stagger ? staggerDelayMs(lon, lat) : 0),
            duration,
        });
    });
}

// Vue 3D : un flash est dessiné là où le globe montre sa cache — la position
// que la carte à plat donnerait à ce pixel. null derrière la Terre.
function globeFlashGeometry(globe, geometry, frameState) {
    const pixel = globe.project(...geometry.getCoordinates());
    return pixel && new ol.geom.Point(
        applyTransform(frameState.pixelToCoordinateTransform, pixel));
}

function applyTransform(t, [x, y]) {
    return [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
}

// Unique listener postrender de animationLayer : dessine tous les flashs actifs
// et retire ceux qui sont terminés. Un flash dont le départ est décalé (mode
// impulsion) reste en attente, sans être dessiné, jusqu'à son tour.
function drawActiveFlashes(event) {
    if (activeFlashes.length === 0 && !flashPreview) return;

    // Même horloge que flashFeatures : figée pendant une pause.
    const now = sampleAppearClock();
    let vectorContext = null;
    let liveFlashPending = false;
    let kept = 0;
    const globe = globeProjector();

    for (const flash of activeFlashes) {
        let step, steps;
        if (flash.maxFrames !== undefined) {
            // elapsed = nombre de captures depuis le début de ce flash
            step = globalRecordFrame - flash.startFrame;
            steps = flash.maxFrames;
            if (step >= steps) {
                mapDirtyTracker.endAnimation();
                continue;
            }
        } else {
            const elapsed = now - flash.start;
            if (elapsed >= flash.duration) {
                mapDirtyTracker.endAnimation();
                continue;
            }
            liveFlashPending = true;
            if (elapsed >= 0) ({ step, steps } = liveFlashStep(elapsed, flash.duration));
        }
        activeFlashes[kept++] = flash;
        if (!(step >= 0)) continue; // départ décalé pas encore atteint

        const geometry = globe ? globeFlashGeometry(globe, flash.geometry, event.frameState) : flash.geometry;
        if (!geometry) continue; // derrière le globe
        const style = flashStyleAt(step, steps, flash.flashOptions, flash.cacheType);
        if (style) {
            vectorContext ??= ol.render.getVectorContext(event);
            for (const layerStyle of (Array.isArray(style) ? style : [style])) {
                vectorContext.setStyle(layerStyle);
                vectorContext.drawGeometry(geometry);
            }
        }
    }
    activeFlashes.length = kept;

    // Aperçu du flash : la vague qui s'achève enfile tout de suite la suivante
    // (avec sa petite pause de départ) — sans cela la boucle de rendu
    // s'arrêterait entre deux vagues.
    if (flashPreview && activeFlashes.length === 0) queueFlashPreviewRound();

    // En capture MediaRecorder, la boucle de dessin (renderSync @fps) pilote déjà
    // les rendus : se re-planifier ici via map.render() doublerait (voire pire, en
    // rafale rAF) le rendu par frame → saccades. On ne le fait qu'en lecture live,
    // et pas en pause : les flashs y sont figés, la reprise relance le rendu.
    // En aperçu, la file non vide entretient la boucle jusqu'à la vague suivante ;
    // file vide = plus de cible à l'écran, le prochain rendu (pan, zoom)
    // retentera l'échantillonnage.
    if ((liveFlashPending || (flashPreview && activeFlashes.length > 0))
            && !isMediaRecording && livePausedAt === null) {
        map.render();
    }
}


function createFlashElements(){
    if (animationLayer) {
        map.removeLayer(animationLayer);
        // Les flashs encore actifs sont abandonnés avec la couche (voir plus bas) :
        // ils ne décrémenteront plus le compteur d'animations eux-mêmes.
        mapDirtyTracker.resetAnimations();
        resetPointAppearAnimation();
    }
    // Lancement ou saut : les pseudos encore à l'écran (ou l'aperçu)
    // appartenaient à l'état d'avant.
    clearPosesNameLabels();
    animationSource = new ol.source.Vector();
    animationLayer = new ol.layer.Vector({
        source: animationSource,
        style: null,
        zIndex: 1100,
        visible: !soloActive(),
    });
    // Redessinée sur le globe en vue 3D (globe3d.js), comme le trait.
    animationLayer.set('globeKeep', true);
    map.addLayer(animationLayer);
    // Les flashs de l'ancienne couche ne seront plus dessinés : on repart à vide.
    activeFlashes = [];
    // Lancement d'une lecture ou d'un enregistrement : les vrais flashs
    // occupent la file, l'aperçu s'arrête (le bouton se resynchronise à la
    // prochaine maj de la barre de contrôle).
    flashPreview = false;
    animationLayer.on('postrender', drawActiveFlashes);
}

// --- Aperçu du flash -------------------------------------------------------
// Rejoue le flash en boucle sur un échantillon de caches visibles, sans
// lancer l'animation : la forme, la taille et les couleurs se jugent sur le
// fond de carte réel, à côté des vrais points. Chaque vague est une série de
// flashs « live » ordinaires dans activeFlashes — même dessin, même horloge
// que la lecture (sampleAppearClock tourne aussi au repos).
const FLASH_PREVIEW_MAX_POINTS = 8;  // au-delà, l'écran se couvre
const FLASH_PREVIEW_GAP_MS = 600;    // souffle entre deux vagues

// Vrai tant que l'aperçu est demandé. Aucune géométrie n'est conservée :
// chaque vague ré-échantillonne la vue, ce qui suit le déplacement de la
// carte et les changements de sélection sans recalcul explicite.
let flashPreview = false;
// Nombre de vagues enfilées depuis l'ouverture : la boucle se prouve sans
// observer le canvas (specs e2e, diagnostic).
let flashPreviewWaves = 0;

export function isFlashPreviewActive() {
    return !!flashPreview;
}

// État exposé pour les specs e2e et le diagnostic (cf.
// getTravelTrailDebugState) : bascule, file en cours, vagues déjà parties.
export function getFlashPreviewDebugState() {
    return {
        preview: !!flashPreview,
        waves: flashPreviewWaves,
        queued: activeFlashes.length,
        layerVisible: animationLayer ? animationLayer.getVisible() === true : false,
    };
}

// Bascule calquée sur toggleTrailPreview : refusée pendant la lecture ou
// l'enregistrement (les vrais flashs occupent alors la file) et quand la
// forme est « aucun » — il n'y a rien à rejouer.
export function toggleFlashPreview() {
    if (flashPreview) {
        clearFlashPreview();
        return false;
    }
    if (!isIdleState() || isAnimationInProgress()) return false;
    if (pkg.options.flash?.mode === 'none') {
        pkg.showToast?.(pkg.t('Choisissez d’abord une forme de flash.'), 'info', pkg.t('Flash'));
        return false;
    }
    if (pickFlashPreviewFeatures().length === 0) {
        pkg.showToast?.(pkg.t('Aucune cache visible à l’écran : déplacez la carte au-dessus de vos points.'), 'info', pkg.t('Flash'));
        return false;
    }
    // animationLayer ne naît qu'au premier lancement d'animation : l'aperçu
    // doit pouvoir s'ouvrir avant toute lecture ; les nettoyages de fin
    // l'avaient éventuellement laissée masquée.
    if (!animationLayer) createFlashElements();
    else if (!animationLayer.getVisible()) animationLayer.setVisible(!pkg.zonesOnly?.());
    flashPreview = true;
    flashPreviewWaves = 0;
    map.render();
    return true;
}

// Fermeture : les vagues déjà en file jouent jusqu'au bout (fondu naturel),
// la suivante ne sera plus enfilée — cf. queueFlashPreviewRound.
function clearFlashPreview() {
    flashPreview = false;
}

// Cibles d'une vague : jusqu'à FLASH_PREVIEW_MAX_POINTS caches dans la vue
// courante, mélangées par type (« Couleurs GC » ne se juge que si plusieurs
// types clignotent ensemble) et étirées dans chaque groupe pour disperser
// les cibles. En mode Évolution, la source contient aussi les caches hors
// vue temporelle (pas encore placées ou déjà disparues) : flasher un
// emplacement vide serait trompeur, on ne garde que le visible à l'instant.
function pickFlashPreviewFeatures() {
    if (!map || !window.vectorSource) return [];
    const extent = map.getView().calculateExtent(map.getSize());
    const restDay = isLifecyclePage() ? pointStyleVariables.evoDay : null;
    const byType = new Map();
    window.vectorSource.forEachFeatureInExtent(extent, (feature) => {
        if (restDay !== null) {
            const placed = Number(feature.get('placedDay')) || 0;
            const archived = Number(feature.get('archivedDay')) || 0;
            if (!(placed <= restDay && archived > restDay)) return;
        }
        const type = feature.get('cache_type') || '';
        let bucket = byType.get(type);
        if (!bucket) byType.set(type, bucket = []);
        // Plafond par type : l'échantillonnage reste borné quand la vue
        // couvre des dizaines de milliers de caches.
        if (bucket.length < FLASH_PREVIEW_MAX_POINTS * 4) bucket.push(feature);
    });
    // Indice échelonné dans chaque groupe puis rotation entre types.
    const queues = [...byType.values()].map((bucket) => {
        const take = Math.min(bucket.length, FLASH_PREVIEW_MAX_POINTS);
        const step = bucket.length / take;
        const queue = [];
        for (let i = 0; i < take; i++) queue.push(bucket[Math.floor(i * step)]);
        return queue;
    });
    const picked = [];
    while (picked.length < FLASH_PREVIEW_MAX_POINTS) {
        let progressed = false;
        for (const queue of queues) {
            if (picked.length >= FLASH_PREVIEW_MAX_POINTS) break;
            const feature = queue.shift();
            if (feature) { picked.push(feature); progressed = true; }
        }
        if (!progressed) break;
    }
    return picked;
}

// Une vague de l'aperçu : un flash par cache de l'échantillon, dont le départ
// est différé d'un souffle pour laisser la vague précédente s'achever. Les
// réglages sont relus à chaque vague (forme, taille, durée) et à chaque frame
// par flashStyleAt (couleurs) : modifier l'onglet s'applique sans réarmer
// l'aperçu — sauf « aucun », qui ferme la boucle.
function queueFlashPreviewRound() {
    const flashOptions = pkg.options.flash;
    if (!flashOptions || flashOptions.mode === 'none') {
        clearFlashPreview();
        return;
    }
    const duration = Math.max(1, Number(flashOptions.duration) || 0);
    const stagger = flashOptions.mode === 'impulse';
    const start = sampleAppearClock() + FLASH_PREVIEW_GAP_MS;
    const targets = pickFlashPreviewFeatures();
    if (targets.length > 0) flashPreviewWaves++;
    for (const feature of targets) {
        const [lon, lat] = ol.proj.toLonLat(feature.getGeometry().getCoordinates());
        // Même raison que pushFeatureFlashes : un flash en cours empêche le
        // compositing d'enregistrement de sauter des rendus.
        mapDirtyTracker.beginAnimation();
        activeFlashes.push({
            geometry: feature.getGeometry(),
            cacheType: feature.get('cache_type'),
            flashOptions,
            start: start + (stagger ? staggerDelayMs(lon, lat) : 0),
            duration,
        });
    }
}
