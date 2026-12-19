// Survol 3D d'un parcours (/parcours/survol?id=<id>) — MyGCFlow_Plan_Survol_3D.md.
//
// Rejoue le parcours tel que la page Parcours le reconstruit (même module,
// parcours_scene.mjs ; mêmes réglages de lecture, surcharges du parcours
// comprises ; itinéraires relus en cache seulement) sur la chronologie
// buildParcoursTimeline, avec une caméra 3D calculée d'avance
// (survol3d_camera.mjs). Sans index.js ni OpenLayers.
//
// Relevé pour les tests : window.survol3d.snapshot() ; signal
// window.mygcflowSurvolReady.

import { bindQuitButtons } from './app_quit.js';
import { t } from './notifications.js';
import { createCachedRouting, reconstructParcours } from './parcours_scene.mjs';
import { normalizeParcoursStyle, paintTextColor, stopNumberLabels, stopPaint, trailColorFor } from './parcours_style.mjs';
import {
    buildParcoursTimeline, formatClock as clockText, normalizePlayback, QUANTUM_MS, stateAt as timelineStateAt,
} from './parcours_timeline.mjs';
import { saveSettingsPatch } from './settings_api.mjs';
import {
    buildCameraTrack, createFollowCamera, frameStats, keyPoses, lightingAt, motionStats, pitchCeiling, terrainProbe,
} from './survol3d_camera.mjs';
import { basemapDef, createSurvolMap } from './survol3d_map.js';
import { exportFrames } from './survol3d_export.js';
import { normalizeAudioVolume, normalizeRecordingFps } from './recording_settings.mjs';
import { analyzeMusicFile } from './music_analysis.mjs';
import { assembleAudioFields, audioFromRecording, musicBounds } from './music_plan.mjs';
import { buildTimingPlan } from './video_timing.mjs';
import { normalizeColorFidelity } from './color_fidelity.mjs';
import { slotLabels } from './parcours_tbar.mjs';
import {
    elevationQuery, elevationTable, timelineSource, timelineTrail, trailProgressAt,
} from './survol3d_route.mjs';
import { syncThemeFromSettings } from './theme.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// Retenue de l'horloge quand une zone de la vue est vide : freinage doux
// (constante de temps), jamais plus de MAX_HOLD_S d'affilée.
const MAX_HOLD_S = 3;
const RATE_TAU_S = 0.18;
const ELEVATION_CHUNK = 20000;

const state = {
    userSettings: null,
    survol: null,
    parcours: null,
    timeline: null,
    trail: null,
    source: null,
    camera: null,
    overview: null,
    style: null,
    stops: [],
    msPerQuantum: QUANTUM_MS,
    t: 0,
    playing: false,
    preparing: false,
    lastNow: null,
    holdFor: 0,
    rate: 1,
    reachedShown: -1,
    progressShown: -1,
    lastLightAt: -Infinity,
    terrainCeiling: null,
    terrainToken: 0,
    terrainPending: Promise.resolve(),
    preparedKey: null,
    preparation: null,
    head: null,
    current: null,
    error: null,
    exporting: false,
    exportCancel: false,
    exportResult: null,
    exportProgress: null,
};

const metrics = {
    deltas: [],
    playedFrames: 0,
    blankFrames: 0,
    blankMovingFrames: 0,
    heldSeconds: 0,
    poses: [],
    clearance: [],
    errors: [],
};

let survolMap = null;
let map = null;

// --- Réglages ---------------------------------------------------------------

const CONTROLS = {
    terrain: { id: 'survolTerrain', kind: 'check' },
    exaggeration: { id: 'survolExaggeration', kind: 'number', out: (v) => `× ${v.toFixed(1)}` },
    hillshade: { id: 'survolHillshade', kind: 'check' },
    sky: { id: 'survolSky', kind: 'check' },
    lighting: { id: 'survolLighting', kind: 'check' },
    pitch: { id: 'survolPitch', kind: 'number', out: (v) => `${v}°` },
    zoom: { id: 'survolZoom', kind: 'number', out: (v) => v.toFixed(1) },
    auto_zoom: { id: 'survolAutoZoom', kind: 'check' },
    orientation: { id: 'survolOrientation', kind: 'select' },
    basemap: { id: 'survolBasemap', kind: 'select' },
    prepare: { id: 'survolPrepareAuto', kind: 'check' },
    hold_tiles: { id: 'survolHoldTiles', kind: 'check' },
    resolution: { id: 'survolResolution', kind: 'select' },
};

function showSettings() {
    for (const [key, control] of Object.entries(CONTROLS)) {
        const el = $(control.id);
        const value = state.survol[key];
        if (control.kind === 'check') el.checked = value === true;
        else el.value = String(value);
        syncOutput(key);
    }
}

function syncOutput(key) {
    const control = CONTROLS[key];
    if (!control.out) return;
    const out = $(`${control.id}Out`);
    if (out) out.textContent = control.out(Number($(control.id).value));
}

function readControl(key) {
    const control = CONTROLS[key];
    const el = $(control.id);
    if (control.kind === 'check') return el.checked;
    if (control.kind === 'number') return Number(el.value);
    return el.value;
}

// Préférence globale `survol3d` : écrite à chaque réglage (file d'écriture
// de settings_api.mjs, dans l'ordre des gestes).
function saveSetting(key) {
    state.survol = { ...state.survol, [key]: readControl(key) };
    saveSettingsPatch({ survol3d: { [key]: state.survol[key] } });
}

function exaggeration() {
    return state.survol.terrain ? state.survol.exaggeration : 0;
}

function cameraOptions() {
    const canvas = map.getCanvas();
    return {
        pitch: state.survol.pitch,
        zoom: state.survol.zoom,
        autoZoom: state.survol.auto_zoom,
        orientation: state.survol.orientation,
        exaggeration: exaggeration(),
        viewPx: Math.round(canvas.clientWidth || 1200),
        viewH: Math.round(canvas.clientHeight || 800),
    };
}

// « Automatique » : photos aériennes IGN si toutes les étapes comptées sont
// en France, Stadia Outdoors sinon.
function resolvedBasemap() {
    const wanted = state.survol.basemap;
    if (wanted !== 'auto') return wanted;
    const counted = (state.timeline?.stops || []).filter((s) => s.kind !== 'place' && s.kind !== 'base');
    const inFrance = counted.length > 0 && counted.every((s) => s.country === 'France');
    return inFrance ? 'ignOrtho' : 'stadiaOutdoors';
}

function currentBasemapDef() {
    return basemapDef(resolvedBasemap(), { stadiaKey: (state.userSettings?.stadia_api_key || '').trim() });
}

// --- Chargement -------------------------------------------------------------

async function fetchJson(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || body.error || `${response.status}`);
    return body;
}

async function fetchElevations(points) {
    const values = [];
    for (let i = 0; i < points.length; i += ELEVATION_CHUNK) {
        const body = await fetchJson('/api/parcours/elevation', { method: 'POST', body: JSON.stringify({ points: points.slice(i, i + ELEVATION_CHUNK) }) });
        if (!Array.isArray(body.elevations)) throw new Error('altitudes');
        values.push(...body.elevations);
    }
    return values;
}

// Thème de la page Parcours (dernier thème ouvert sur la page) : apparence
// des étapes et du trait (`points.parcours_style`).
async function loadStyle(settings) {
    const name = settings?.parcours_last_profile_name || settings?.last_profile_name;
    let raw = null;
    if (name) {
        try {
            const profile = await fetchJson(`/api/profiles/${encodeURIComponent(name)}`);
            raw = profile?.points?.parcours_style ?? profile?.profile?.points?.parcours_style ?? null;
        } catch (error) {
            metrics.errors.push(`thème : ${error.message}`);
        }
    }
    return normalizeParcoursStyle(raw);
}

// Reconstruction comme la page Parcours, itinéraires relus en cache
// seulement (aucun appel au fournisseur).
async function reconstruct(inputs, settings) {
    const routing = createCachedRouting({ enabled: settings?.parcours_routing?.enabled === true });
    let scene = reconstructParcours(inputs, { routing });
    const runs = routing.runs();
    if (runs.length) {
        for (const run of runs) {
            try {
                const body = await fetchJson('/api/parcours/routes', {
                    method: 'POST',
                    body: JSON.stringify({ profile: run.profile, waypoints: run.waypoints, cache_only: true }),
                });
                routing.receive(run, body.legs);
            } catch (error) {
                metrics.errors.push(`itinéraires : ${error.message}`);
            }
        }
        if (routing.size() > 0) scene = reconstructParcours(inputs, { routing });
    }
    return scene;
}

function stopsForMap(timeline, ordered, style) {
    const labels = stopNumberLabels(ordered, style.numbers);
    return timeline.stops.map((stop) => {
        const paint = stopPaint(stop, style, { dayIndex: stop.day });
        const label = labels.get(stop.key) || null;
        return { lon: stop.lon, lat: stop.lat, fill: paint.fill, hollow: paint.hollow, text: paintTextColor(paint), label };
    });
}

async function load() {
    const id = Number(params.get('id'));
    state.userSettings = await fetchJson('/api/settings');
    syncThemeFromSettings(state.userSettings);
    state.survol = { ...state.userSettings.survol3d };
    showSettings();
    const list = await fetchJson('/api/parcours');
    const parcours = (list.parcours || []).find((p) => p.id === id) || null;
    if (!parcours) throw new Error(t('Parcours introuvable : ouvrez le survol 3D depuis la page Parcours.'));
    state.parcours = parcours;
    $('survolTitle').textContent = parcours.name;
    // Retour : la page Parcours rouvre d'elle-même le dernier parcours ouvert.
    document.title = `MyGCFlow – ${parcours.name}`;
    setInfo(t('Reconstruction du parcours…'));
    const [inputs, style] = await Promise.all([fetchJson(`/api/parcours/${id}/inputs`), loadStyle(state.userSettings)]);
    state.style = style;
    const scene = await reconstruct(inputs, state.userSettings);
    // Lecture : défaut global posé sous les surcharges du parcours, comme la
    // page Parcours. Les photos entreront avec leur affichage (lot 4).
    const playback = normalizePlayback({ ...state.userSettings.parcours_playback, ...(parcours.playback || {}) });
    state.playback = playback;
    const buildTimeline = (timing = null) => buildParcoursTimeline(scene.result.ordered, {
        pace: playback.pace,
        legPaths: scene.legPaths,
        trackLegKeys: new Set(scene.trackLegPaths.keys()),
        endCard: playback.day_cards,
        openCard: playback.day_cards,
        timing,
    });
    let timeline = buildTimeline();
    // Musique de la vidéo (préférence `recording`, comme la carte) : analysée
    // avant le minutage, le rythme « Sur la musique » en dépend.
    setInfo(t('Analyse de la musique…'));
    state.music = await loadMusic(state.userSettings);
    // Rythme de la page Parcours (`parcours_animation`) : vitesse, durée
    // imposée ou calée sur la musique — même plan que la carte
    // (buildTimingPlan). Sous le quantum naturel, la chronologie est
    // réallouée comme sur la page (`timing`, photos et cartons gardent
    // leurs secondes) et le plan recalculé sur elle.
    let plan = timingPlan(timeline.quanta);
    if (plan.valid && plan.timePerDayMs < QUANTUM_MS) {
        const rate = state.userSettings.parcours_animation?.rhythm_mode === 'rate'
            || !['duration', 'music'].includes(state.userSettings.parcours_animation?.rhythm_mode);
        timeline = buildTimeline({ msPerDay: plan.timePerDayMs, fixedTotal: !rate });
        plan = timingPlan(timeline.quanta);
    }
    state.timingPlan = plan;
    state.msPerQuantum = plan.valid && plan.timePerDayMs > 0 ? plan.timePerDayMs : QUANTUM_MS;
    state.tailS = plan.valid ? (plan.endHoldMs + plan.extraEndMs) / 1000 : 0;
    state.music = musicForVideo(state.music, plan);
    state.timeline = timeline;
    state.ordered = scene.result.ordered;
    if (!timeline.stops.length) throw new Error(t('Ce parcours n’a aucune étape.'));
    setInfo(t('Altitudes du parcours…'));
    let table = null;
    try {
        table = elevationTable(timeline, await fetchElevations(elevationQuery(timeline)));
    } catch (error) {
        metrics.errors.push(`altitudes : ${error.message}`);
    }
    state.source = timelineSource(timeline, { msPerQuantum: state.msPerQuantum, elevations: table, tailS: state.tailS });
    state.trail = timelineTrail(timeline);
    state.stops = stopsForMap(timeline, state.ordered, style);
}


// --- Rythme et musique ------------------------------------------------------------

// Plan de minutage de la vidéo pour `quanta` quanta de chronologie : celui
// que la carte calcule pour la page Parcours (video_timing.mjs).
function timingPlan(quanta) {
    const anim = state.userSettings.parcours_animation || {};
    const fps = normalizeRecordingFps(state.userSettings.recording?.fps);
    let rhythm;
    if (anim.rhythm_mode === 'duration') {
        rhythm = { mode: 'duration', totalDurationMs: Number(anim.total_duration_seconds) * 1000 };
    } else if (anim.rhythm_mode === 'music' && state.music?.durationMs > 0) {
        rhythm = { mode: 'music', musicDurationMs: state.music.durationMs };
    } else {
        rhythm = { mode: 'rate', daysPerSecond: Number(anim.days_per_second) || 1000 / QUANTUM_MS };
    }
    return buildTimingPlan({
        dayCount: quanta,
        rhythm,
        fps,
        extraEndSeconds: Number(anim.extra_end_seconds) || 0,
        // Pages cycle de vie (dont Parcours) : plusieurs quanta par image.
        allowMultipleDaysPerFrame: true,
    });
}

// Musique choisie dans l'onglet Musique de la carte : décodée et analysée
// dans le navigateur (durée exacte, blanc de fin), comme la carte. Un format
// que le navigateur ne décode pas passe par sa version lisible préparée par
// le serveur ; à défaut, la durée de la sonde ffmpeg.
async function loadMusic(settings) {
    const audio = audioFromRecording(settings.recording || {});
    if (!audio.file) return { audio, hasFile: false };
    const analyze = async (name) => analyzeMusicFile(await (await fetch(`/audio/${encodeURIComponent(name)}`)).blob());
    let analysis = null;
    try {
        analysis = await analyze(audio.file);
    } catch {
        try {
            const playable = await fetchJson('/api/audio/playable', { method: 'POST', body: JSON.stringify({ file: audio.file }) });
            if (playable.file) analysis = await analyze(playable.file);
        } catch (error) {
            metrics.errors.push(`musique : ${error.message}`);
        }
    }
    let fileDurationMs = analysis?.durationMs || null;
    if (!fileDurationMs) {
        try {
            const probe = await fetchJson('/api/audio/check', { method: 'POST', body: JSON.stringify({ file: audio.file }) });
            fileDurationMs = probe.readable && probe.duration > 0 ? probe.duration * 1000 : null;
        } catch (error) {
            metrics.errors.push(`musique : ${error.message}`);
        }
    }
    if (!fileDurationMs) return { audio, hasFile: false, unreadable: true };
    const locked = settings.parcours_animation?.rhythm_mode === 'music';
    const base = { audio, hasFile: true, fileDurationMs, trailingSilenceMs: analysis?.trailingSilenceMs || 0, locked };
    return { ...base, ...musicBounds({ ...base, videoMs: null }) };
}

// Bornes finales, la durée de la vidéo connue (« garder la fin du morceau »
// en dépend), et état complet pour music_plan.mjs.
function musicForVideo(music, plan) {
    if (!music?.hasFile) return music;
    const videoMs = plan.valid ? plan.totalDurationMs : null;
    const bounds = musicBounds({ ...music, videoMs });
    return { ...music, ...bounds, videoMs };
}

// Champs audio de l'assemblage, ou {} sans musique incluse.
function musicAssembleFields() {
    const music = state.music;
    if (!music?.hasFile) return {};
    return assembleAudioFields(music, { file: music.audio.file, volume: normalizeAudioVolume(music.audio.volume) });
}

// --- Carte et caméra ----------------------------------------------------------

function computeOverview() {
    const pts = state.trail?.points || [];
    if (!pts.length) { state.overview = null; return; }
    const bounds = new window.maplibregl.LngLatBounds(pts[0], pts[0]);
    for (const p of pts) bounds.extend(p);
    const cam = map.cameraForBounds(bounds, { padding: 70, bearing: 0 });
    const center = cam?.center ? window.maplibregl.LngLat.convert(cam.center) : bounds.getCenter();
    const elevations = [];
    for (let k = 0; k <= 20; k++) elevations.push(state.source.sample((state.source.duration * k) / 20).elev);
    elevations.sort((a, b) => a - b);
    state.overview = { center: [center.lng, center.lat], zoom: Math.min(16, (cam?.zoom ?? 12) - 0.4), pitch: 40, bearing: 0, elevation: elevations[10] * exaggeration() };
}

function terrainKey() {
    const { pitch, ...rest } = cameraOptions();
    return JSON.stringify(rest);
}

function fullCameraOptions() {
    const opts = cameraOptions();
    if (state.terrainCeiling?.key === terrainKey() && state.terrainCeiling.values) opts.pitchCeiling = state.terrainCeiling.values;
    return opts;
}

// Trajectoire de la caméra recalculée ; le plafond d'inclinaison imposé par
// le relief suit en tâche de fond (`terrainPending`, attendu avant lecture
// et préparation).
function rebuildCamera() {
    if (!state.source) return;
    state.camera = createFollowCamera(state.source, fullCameraOptions());
    if (!state.playing) seek(state.t);
    state.terrainPending = refreshTerrainCeiling();
}

// La caméra se tient derrière le point visé : en montagne, ce point peut
// tomber dans le relief. On lit le sol derrière chaque pose et on redresse
// la caméra là où il le faut (docs/notes/survol-3d.md, « Montagne »).
async function refreshTerrainCeiling() {
    const key = terrainKey();
    if (state.terrainCeiling?.key === key) return;
    const token = ++state.terrainToken;
    let values = null;
    if (exaggeration() > 0) {
        try {
            const track = buildCameraTrack(state.source, cameraOptions());
            const probe = terrainProbe(track, { viewH: cameraOptions().viewH });
            values = pitchCeiling(track, probe, await fetchElevations(probe.points));
        } catch (error) {
            metrics.errors.push(`relief derrière la caméra : ${error.message}`);
        }
    }
    if (token !== state.terrainToken) return;
    const pitch = state.survol.pitch;
    state.terrainCeiling = {
        key, values,
        lowered: values ? values.filter((v) => v < pitch - 0.5).length / values.length : 0,
        minPitch: values ? Math.min(pitch, ...values) : pitch,
    };
    state.camera = createFollowCamera(state.source, fullCameraOptions());
    if (!state.playing) seek(state.t);
}

// --- Lecture ------------------------------------------------------------------

function quantum() {
    return state.source ? state.source.quantumAt(state.t) : 0;
}

function applyState({ moveCamera = true } = {}) {
    if (!state.source || !state.camera) return null;
    const qf = quantum();
    if (moveCamera) map.jumpTo(state.camera.pose(state.t, 0, state.overview));
    const s = timelineStateAt(state.timeline, qf);
    state.current = s;
    const inIntro = state.t < state.source.introEnd;
    const progress = inIntro ? 0 : trailProgressAt(state.trail, state.timeline, qf);
    if (progress !== state.progressShown) {
        state.progressShown = progress;
        survolMap.setProgress(progress);
    }
    const head = inIntro ? null : state.source.sample(state.t);
    state.head = head ? [head.lon, head.lat] : null;
    survolMap.setHead(state.head);
    syncReached(inIntro ? -1 : s.reached);
    syncLighting(s);
    syncHud(s, inIntro);
    $('survolTimeline').value = String(Math.round((state.t / state.source.duration) * 1000));
    $('survolTime').textContent = `${formatSeconds(state.t)} / ${formatSeconds(state.source.duration)}`;
    return s;
}

function formatSeconds(seconds) {
    const s = Math.max(0, Math.round(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function syncReached(reached) {
    if (reached < state.reachedShown) {
        survolMap.clearReached();
        state.reachedShown = -1;
    }
    for (let i = state.reachedShown + 1; i <= reached; i++) survolMap.setReached(i, true);
    state.reachedShown = Math.max(state.reachedShown, reached);
}

function syncLighting(s) {
    // Au plus quatre fois par seconde de lecture : la teinte change lentement.
    if (Math.abs(state.t - state.lastLightAt) < 0.25 && state.t !== 0) return;
    state.lastLightAt = state.t;
    const light = state.survol.lighting ? lightingAt(s?.minutes) : null;
    survolMap.setTint(light, state.survol.lighting);
    survolMap.setSky(light, state.survol.sky);
}

function syncHud(s, inIntro) {
    const hud = $('survolHud');
    const stop = !inIntro && s && s.reached >= 0 ? state.timeline.stops[s.reached] : null;
    const label = stop ? (stopNumberLabels(state.ordered, state.style.numbers).get(stop.key) || '') : '';
    hud.querySelector('.clock').textContent = inIntro ? '' : clockText(s?.minutes, s?.estimated, state.playback.hours, slotLabels());
    hud.querySelector('.stop').textContent = stop ? `${label ? `${label}. ` : ''}${stop.name || ''}${stop.code ? ` · ${stop.code}` : ''}` : state.parcours.name;
    hud.querySelector('.day').textContent = s?.date || '';
}

function tick(now) {
    if (!state.playing) return;
    let dt = state.lastNow === null ? 0 : (now - state.lastNow) / 1000;
    if (state.lastNow !== null) metrics.deltas.push(now - state.lastNow);
    const frameDt = dt;
    state.lastNow = now;
    const blank = survolMap.uncoveredTiles() > 0;
    metrics.playedFrames += 1;
    if (blank) metrics.blankFrames += 1;
    // Zone vide dans la vue : l'horloge freine jusqu'à l'arrêt, puis repart
    // en douceur — plutôt qu'une tête qui avance sur du vide.
    const wait = blank && state.survol.hold_tiles && state.holdFor < MAX_HOLD_S;
    state.holdFor = blank ? state.holdFor + dt : 0;
    const k = dt > 0 ? 1 - Math.exp(-dt / RATE_TAU_S) : 0;
    state.rate += ((wait ? 0 : 1) - state.rate) * k;
    if (state.rate > 0.995) state.rate = 1;
    metrics.heldSeconds += dt * (1 - state.rate);
    if (blank && dt > 0 && state.rate > 0.25) metrics.blankMovingFrames += 1;
    dt *= state.rate;
    state.t = Math.min(state.source.duration, state.t + dt);
    applyState();
    if (state.t >= state.source.introEnd) {
        metrics.clearance.push(survolMap.cameraClearance());
        metrics.poses.push({ dt: frameDt, center: map.getCenter().toArray(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), head: state.head });
    }
    if (state.t >= state.source.duration) {
        pause();
        return;
    }
    requestAnimationFrame(tick);
}

async function play({ prepareFirst = true } = {}) {
    if (!state.source || state.playing || state.preparing || state.exporting) return;
    if (state.t >= state.source.duration) seek(0);
    await state.terrainPending;
    if (prepareFirst && state.survol.prepare) {
        const resumeAt = state.t;
        await prepare();
        seek(resumeAt);
    }
    state.playing = true;
    state.holdFor = 0;
    state.rate = 1;
    state.lastNow = null;
    syncPlayButton();
    requestAnimationFrame(tick);
}

function pause() {
    state.playing = false;
    syncPlayButton();
}

function syncPlayButton() {
    const button = $('survolPlay');
    button.querySelector('i').className = `ti ${state.playing ? 'ti-player-pause' : 'ti-player-play'}`;
    button.querySelector('span').textContent = state.playing ? t('Pause') : t('Lire');
}

// Saut : la trajectoire de la caméra est calculée d'avance, la pose à
// l'instant voulu est directe.
function seek(t) {
    if (!state.source) return;
    state.t = Math.max(0, Math.min(state.source.duration, t));
    applyState();
}

function resetMetrics() {
    Object.assign(metrics, { deltas: [], playedFrames: 0, blankFrames: 0, blankMovingFrames: 0, heldSeconds: 0, poses: [], clearance: [] });
}

// --- Préparation ----------------------------------------------------------------

// Tout ce qui change les tuiles demandées par la lecture.
function prepareKey() {
    const canvas = map.getCanvas();
    return JSON.stringify({
        cam: cameraOptions(), relief: state.terrainCeiling?.key === terrainKey(),
        base: resolvedBasemap(), w: canvas.width, h: canvas.height, shade: state.survol.hillshade,
    });
}

// Rejoue la caméra à vide, pose par pose (keyPoses), en attendant à chaque
// fois que la carte soit au repos : la lecture retrouve ensuite ses tuiles
// en mémoire ou dans le cache du navigateur.
async function prepare({ force = false } = {}) {
    if (!state.source) return null;
    await state.terrainPending;
    const key = prepareKey();
    if (!force && state.preparedKey === key) return state.preparation;
    pause();
    state.preparing = true;
    const overlay = $('survolPrepareOverlay');
    const poses = keyPoses(state.source, fullCameraOptions(), state.overview, { viewPx: map.getCanvas().clientWidth });
    overlay.hidden = false;
    const startedAt = performance.now();
    let timeouts = 0;
    try {
        for (let i = 0; i < poses.length; i++) {
            const { t: _t, ...pose } = poses[i];
            map.jumpTo(pose);
            if (!(await survolMap.whenIdle(10_000))) timeouts += 1;
            overlay.textContent = t('Préparation de la carte… ${percent} %', { percent: Math.round(((i + 1) / poses.length) * 100) });
        }
    } finally {
        state.preparing = false;
        overlay.hidden = true;
    }
    state.preparation = { poses: poses.length, seconds: (performance.now() - startedAt) / 1000, timeouts };
    state.preparedKey = key;
    seek(state.t);
    return state.preparation;
}


// --- Export vidéo ---------------------------------------------------------------

const RESOLUTIONS = { 720: { w: 1280, h: 720 }, 1080: { w: 1920, h: 1080 }, 1440: { w: 2560, h: 1440 } };

// Taille de capture : la carte prend la proportion de la vidéo, et son
// rapport de pixels est poussé pour que le canevas ait la taille EXACTE de
// la sortie (largeur d'affichage choisie pour que hauteur et rapport tombent
// juste — sinon 1280 × 719).
function beginCaptureLayout({ w, h }) {
    const wrap = $('survolMapWrap');
    let cssW = Math.min(wrap.clientWidth, w);
    while (cssW > 64 && ((cssW * h) % w !== 0 || Math.floor(cssW * (w / cssW)) !== w)) cssW -= 1;
    const cssH = (cssW * h) / w;
    const el = $('survolMap');
    wrap.classList.add('capturing');
    el.style.width = `${cssW}px`;
    el.style.height = `${cssH}px`;
    const previousRatio = map.getPixelRatio();
    map.setPixelRatio(w / cssW);
    map.resize();
    return () => {
        wrap.classList.remove('capturing');
        el.style.width = '';
        el.style.height = '';
        map.setPixelRatio(previousRatio);
        map.resize();
    };
}

// Habillage minimal de la vidéo (le titre et les cartons du thème viendront
// au lot 3) : heure, étape, date, comme le bandeau de l'écran.
function composeFrame(ctx, w, h) {
    ctx.drawImage(map.getCanvas(), 0, 0, w, h);
    const lines = [...$('survolHud').children].map((el) => el.textContent).filter(Boolean);
    if (!lines.length) return;
    const scale = h / 720;
    const sizes = [30, 20, 15];
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = 4 * scale;
    let y = 24 * scale;
    for (const [i, el] of [...$('survolHud').children].entries()) {
        if (!el.textContent) continue;
        const size = sizes[i] * scale;
        y += size;
        ctx.font = `${i === 2 ? 600 : 700} ${size}px system-ui, sans-serif`;
        ctx.fillText(el.textContent, 24 * scale, y);
        y += 6 * scale;
    }
    ctx.restore();
}

function setExportStatus(text) {
    $('survolExportStatus').textContent = text;
}

function syncExportUi() {
    $('survolExport').disabled = state.exporting || !state.source;
    $('survolExportCancel').hidden = !state.exporting;
    for (const id of ['survolPlay', 'survolRestart', 'survolPrepare', 'survolTimeline']) $(id).disabled = state.exporting || !state.source;
}

// `maxSeconds` : export tronqué (tests).
async function exportVideo({ maxSeconds = null, imageQuality = undefined } = {}) {
    if (!state.source || state.exporting) return null;
    pause();
    state.exporting = true;
    state.exportCancel = false;
    state.exportResult = null;
    $('survolExportResult').hidden = true;
    syncExportUi();
    const size = RESOLUTIONS[state.survol.resolution] || RESOLUTIONS[1080];
    const recording = state.userSettings.recording || {};
    const fps = normalizeRecordingFps(recording.fps);
    const resumeAt = state.t;
    const restore = beginCaptureLayout(size);
    map.setPaintProperty('basemap', 'raster-fade-duration', 0);
    let result = null;
    try {
        // Nouvelle taille de vue : trajectoire et plafond du relief recalculés.
        await state.terrainPending;
        const seconds = maxSeconds > 0 ? Math.min(maxSeconds, state.source.duration) : state.source.duration;
        const frames = Math.max(1, Math.round(seconds * fps));
        setExportStatus(t('Préparation de l’export…'));
        result = await exportFrames({
            frames,
            width: size.w,
            height: size.h,
            t,
            showFrame: (index) => {
                state.t = Math.min(state.source.duration, index / fps);
                applyState();
            },
            whenIdle: (timeoutMs, draw) => survolMap.whenIdle(timeoutMs, draw),
            compose: composeFrame,
            isCancelled: () => state.exportCancel,
            imageQuality,
            assemble: {
                fps,
                file_name: recording.file_name || state.parcours.name,
                color_fidelity: normalizeColorFidelity(recording.color_fidelity),
                ...musicAssembleFields(),
            },
            onProgress: (progress) => {
                state.exportProgress = progress;
                if (progress.phase === 'capture') {
                    setExportStatus(t('Images : ${done} / ${total}', { done: progress.done, total: progress.total }));
                } else {
                    setExportStatus(t('Assemblage de la vidéo… ${percent} %', { percent: Math.round(progress.progress || 0) }));
                }
            },
        });
        if (result?.cancelled) {
            setExportStatus(t('Export annulé.'));
        } else {
            state.exportResult = result;
            setExportStatus(t('Vidéo prête.'));
            $('survolExportFile').textContent = result.file || '';
            $('survolExportResult').hidden = !result.file;
        }
    } catch (error) {
        metrics.errors.push(`export : ${error.message}`);
        setExportStatus(t('Échec de l’export : ${message}', { message: error.message }));
        result = { error: error.message };
    } finally {
        restore();
        map.setPaintProperty('basemap', 'raster-fade-duration', 150);
        state.exporting = false;
        syncExportUi();
        await state.terrainPending;
        seek(resumeAt);
    }
    return result;
}

async function revealVideo() {
    const file = state.exportResult?.file;
    if (!file) return;
    try {
        await fetchJson('/reveal_video', { method: 'POST', body: JSON.stringify({ file }) });
    } catch (error) {
        setExportStatus(error.message);
    }
}

// --- Interface ------------------------------------------------------------------

function setInfo(text) {
    $('survolInfo').textContent = text;
}

function routeSummary() {
    const counted = state.timeline.stops.filter((s) => s.kind !== 'place' && s.kind !== 'base').length;
    const km = state.timeline.stops[state.timeline.stops.length - 1]?.km ?? 0;
    return t('${count} étapes, ${km} km, ${seconds} s de lecture', {
        count: counted, km: km.toFixed(1), seconds: Math.round(state.source.duration),
    });
}

function bindControls() {
    const onChange = (key, apply) => {
        const el = $(CONTROLS[key].id);
        const event = CONTROLS[key].kind === 'number' ? 'input' : 'change';
        el.addEventListener(event, () => {
            syncOutput(key);
            saveSetting(key);
            apply();
        });
    };
    const relief = () => {
        survolMap.setTerrain(exaggeration());
        computeOverview();
        rebuildCamera();
    };
    onChange('terrain', relief);
    onChange('exaggeration', relief);
    onChange('hillshade', () => survolMap.setHillshade(state.survol.hillshade));
    onChange('sky', () => { state.lastLightAt = -Infinity; applyState({ moveCamera: false }); });
    onChange('lighting', () => { state.lastLightAt = -Infinity; applyState({ moveCamera: false }); });
    for (const key of ['pitch', 'zoom', 'auto_zoom', 'orientation']) onChange(key, rebuildCamera);
    onChange('basemap', () => {
        survolMap.setBasemap(currentBasemapDef());
        state.lastLightAt = -Infinity;
        applyState({ moveCamera: false });
    });
    onChange('prepare', () => {});
    onChange('hold_tiles', () => {});
    onChange('resolution', () => {});
    $('survolExport').addEventListener('click', () => exportVideo());
    $('survolExportCancel').addEventListener('click', () => { state.exportCancel = true; });
    $('survolReveal').addEventListener('click', revealVideo);
    $('survolPlay').addEventListener('click', () => (state.playing ? pause() : play()));
    $('survolRestart').addEventListener('click', () => { pause(); seek(0); });
    $('survolOverview').addEventListener('click', () => {
        pause();
        if (state.overview) map.easeTo({ ...state.overview, duration: 800 });
    });
    $('survolPrepare').addEventListener('click', async () => {
        const at = state.t;
        await prepare({ force: true });
        seek(at);
    });
    $('survolTimeline').addEventListener('input', (event) => {
        if (!state.source) return;
        pause();
        seek((Number(event.target.value) / 1000) * state.source.duration);
    });
    let lastViewPx = null;
    map.on('resize', () => {
        const px = Math.round(map.getCanvas().clientWidth);
        if (px === lastViewPx) return;
        lastViewPx = px;
        if (!state.source) return;
        computeOverview();
        rebuildCamera();
    });
}

function enableControls() {
    for (const id of ['survolPlay', 'survolRestart', 'survolOverview', 'survolPrepare', 'survolTimeline', 'survolExport']) $(id).disabled = false;
}

// --- Démarrage -------------------------------------------------------------------

window.survol3d = {
    play, pause, seek, prepare, resetMetrics, exportVideo,
    cancelExport: () => { state.exportCancel = true; },
    debugInputs: () => ({ source: state.source, cameraOptions: fullCameraOptions(), overview: state.overview }),
    snapshot() {
        const timeline = state.timeline;
        return {
            parcoursId: state.parcours?.id ?? null,
            error: state.error,
            stops: timeline?.stops.length ?? 0,
            counted: timeline ? timeline.stops.filter((s) => s.kind !== 'place' && s.kind !== 'base').length : 0,
            legs: timeline?.legs.length ?? 0,
            trailPoints: state.trail?.points.length ?? 0,
            duration: state.source?.duration ?? 0,
            msPerQuantum: state.msPerQuantum,
            basemap: state.survol ? resolvedBasemap() : null,
            settings: state.survol ? { ...state.survol } : null,
            t: state.t,
            playing: state.playing,
            preparing: state.preparing,
            reachedShown: state.reachedShown,
            progress: state.progressShown,
            head: state.head,
            headPx: state.head && map ? map.project(state.head) : null,
            centerPx: map ? map.project(map.getCenter()) : null,
            mapSize: map ? [map.getCanvas().clientWidth, map.getCanvas().clientHeight] : null,
            terrain: Boolean(map?.getTerrain()),
            camera: map ? { center: map.getCenter().toArray(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() } : null,
            hud: $('survolHud').innerText,
            stopStyles: state.stops.map((s) => ({ fill: s.fill, label: s.label, hollow: s.hollow })),
            frames: frameStats(metrics.deltas),
            playedFrames: metrics.playedFrames,
            blankFrames: metrics.blankFrames,
            blankMovingFrames: metrics.blankMovingFrames,
            heldSeconds: metrics.heldSeconds,
            motion: metrics.poses.length > 2 ? motionStats(metrics.poses, map.getCanvas().clientWidth) : null,
            clearance: metrics.clearance.length ? {
                frames: metrics.clearance.length,
                underground: metrics.clearance.filter((c) => c !== null && c < 0).length,
            } : null,
            terrainCamera: state.terrainCeiling ? { lowered: state.terrainCeiling.lowered, minPitch: state.terrainCeiling.minPitch, current: state.terrainCeiling.key === terrainKey() } : null,
            preparation: state.preparation,
            exporting: state.exporting,
            exportProgress: state.exportProgress,
            exportResult: state.exportResult,
            timing: state.timingPlan ? { valid: state.timingPlan.valid, totalDurationMs: state.timingPlan.totalDurationMs, timePerDayMs: state.timingPlan.timePerDayMs } : null,
            music: state.music ? { hasFile: state.music.hasFile, enabled: !!state.music.audio?.enabled, startMs: state.music.startMs, durationMs: state.music.durationMs, fields: musicAssembleFields() } : null,
            canvas: map ? { width: map.getCanvas().width, height: map.getCanvas().height } : null,
            errors: [...metrics.errors],
        };
    },
};

async function start() {
    bindQuitButtons();
    try {
        await load();
        survolMap = createSurvolMap('survolMap', {
            basemap: currentBasemapDef(),
            trailColor: trailColorFor(state.style, 0, null),
            onError: (event) => {
                if (metrics.errors.length < 20) metrics.errors.push(`${event.sourceId || 'carte'} : ${event.error?.message || event.error || '?'}`);
            },
        });
        map = survolMap.map;
        await survolMap.ready;
        survolMap.setTerrain(exaggeration());
        survolMap.setHillshade(state.survol.hillshade);
        survolMap.setTrail(state.trail.points, trailColorFor(state.style, 0, null));
        survolMap.setStops(state.stops);
        bindControls();
        computeOverview();
        rebuildCamera();
        await state.terrainPending;
        setInfo(routeSummary());
        enableControls();
        if (state.overview) map.jumpTo(state.overview);
    } catch (error) {
        state.error = error.message;
        setInfo(error.message);
        metrics.errors.push(error.message);
    }
    window.mygcflowSurvolReady = true;
}

start();
