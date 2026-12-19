// Plan musical d'une vidéo : bornes de la musique dans le fichier (départ,
// fin, blanc de fin ignoré, « garder la fin du morceau »), boucle, fondus et
// paramètres audio de l'assemblage. Logique extraite de ui.js, partagée par
// la carte et le survol 3D (MyGCFlow_Plan_Survol_3D.md, lot 2) : les deux
// font exactement la même musique avec les mêmes réglages. Module pur.
//
// L'état d'une musique (`state`) :
//   audio          réglages au format client (options.record.audio : enabled,
//                  loop, loopCrossfade(Seconds), fadeIn(Seconds),
//                  fadeOut(Seconds), keepEnding, trimSilence, start/endSeconds)
//   hasFile        une musique est choisie
//   startMs        départ effectif dans le fichier (ms)
//   endMs          fin utile dans le fichier (ms), null sans durée connue
//   durationMs     durée utile (endMs − startMs)
//   fileDurationMs durée du fichier
//   videoMs        durée de la vidéo (ms), null si le plan n'est pas valide

import { hasNotableTrailingSilence, trimmedDurationMs } from './audio_silence.mjs';
import { LOOP_JOIN_MS, loopCrossfadeMs } from './music_playback.mjs';
import { clampFades, normalizeFadeSeconds } from './music_waveform.mjs';

// En deçà de cet écart, musique et vidéo sont considérées de même durée.
export const MUSIC_VIDEO_TOLERANCE_MS = 1000;
// Musique gardée au minimum après le point de départ.
export const MIN_MUSIC_AFTER_START_MS = 1000;
// Durées par défaut des fondus (secondes) ; réglables, bornées par FADE_LIMITS.
export const AUDIO_FADE_OUT_SECONDS = 3;
export const AUDIO_FADE_IN_SECONDS = 2;
export const AUDIO_LOOP_CROSSFADE_SECONDS = 1;

const hasVideo = (state) => Number.isFinite(state?.videoMs);

// --- Bornes dans le fichier -----------------------------------------------------

// Fin naturelle : celle du fichier, ou de son dernier son quand le blanc de
// fin est ignoré (et qu'il y en a un notable, sans que la piste soit muette).
export function musicNaturalEnd({ fileDurationMs, trailingSilenceMs = 0, trimSilence = false }) {
    const notable = !!fileDurationMs && hasNotableTrailingSilence(trailingSilenceMs)
        && trailingSilenceMs < fileDurationMs;
    const naturalEndMs = notable && trimSilence ? trimmedDurationMs(fileDurationMs, trailingSilenceMs) : fileDurationMs;
    return { notableSilence: notable, naturalEndMs };
}

// Point de fin demandé, borné dans la musique : jamais après sa fin
// naturelle, ni moins de MIN_MUSIC_AFTER_START_MS après le départ choisi.
export function wantedMusicEndMs({ naturalEndMs, startSeconds = 0, endSeconds = 0 }) {
    const wanted = Math.max(0, Number(endSeconds) || 0) * 1000;
    if (!(naturalEndMs > 0) || !(wanted > 0)) return naturalEndMs;
    const wantedStart = Math.max(0, Number(startSeconds) || 0) * 1000;
    return Math.min(naturalEndMs, Math.max(wanted, wantedStart + MIN_MUSIC_AFTER_START_MS));
}

// Départ le plus tardif admis : MIN_MUSIC_AFTER_START_MS de musique gardés.
export function maxMusicStartMs(endMs) {
    return endMs > 0 ? Math.max(0, endMs - MIN_MUSIC_AFTER_START_MS) : 0;
}

// Point de départ demandé, ramené (pas refusé) dans la musique.
export function wantedMusicStartMs({ startSeconds = 0, endMs }) {
    return Math.min(Math.max(0, Number(startSeconds) || 0) * 1000, maxMusicStartMs(endMs));
}

// « Garder la fin du morceau » proposé : musique (fin utile) plus longue que
// la vidéo, comptée depuis le début du fichier, hors mode « Sur la musique »
// (`locked`) — la vidéo y prend la durée de la musique, rien n'est coupé.
export function keepEndingOffered({ hasFile, locked, videoMs, endMs }) {
    return !!hasFile && !locked && Number.isFinite(videoMs) && endMs > videoMs + MUSIC_VIDEO_TOLERANCE_MS;
}

// Départ effectif et durée utile. « Garder la fin du morceau » fait
// commencer la musique pour qu'elle finisse avec la vidéo ; sinon le départ
// choisi. Sans circularité : l'option n'existe pas en mode « Sur la
// musique », seul mode où la durée de la vidéo dépend de celle de la musique.
export function musicStartAndDuration({ audio = {}, hasFile, locked, videoMs, endMs }) {
    const applies = !!audio.keepEnding && keepEndingOffered({ hasFile, locked, videoMs, endMs });
    const startMs = applies ? endMs - videoMs : wantedMusicStartMs({ startSeconds: audio.startSeconds, endMs });
    return { startMs, durationMs: endMs > 0 ? endMs - startMs : endMs, keepEndingApplies: applies };
}

// Bornes complètes d'une musique analysée (durée et blanc de fin du fichier).
export function musicBounds({ audio = {}, hasFile, fileDurationMs, trailingSilenceMs = 0, locked = false, videoMs = null }) {
    const { notableSilence, naturalEndMs } = musicNaturalEnd({ fileDurationMs, trailingSilenceMs, trimSilence: !!audio.trimSilence });
    const endMs = wantedMusicEndMs({ naturalEndMs, startSeconds: audio.startSeconds, endSeconds: audio.endSeconds });
    return { notableSilence, naturalEndMs, endMs, ...musicStartAndDuration({ audio, hasFile, locked, videoMs, endMs }) };
}

// --- Musique et vidéo -------------------------------------------------------------

// La musique (durée utile) déborde de la vidéo : coupée en fin de vidéo, ou
// terminée en fondu si l'option est cochée.
export function musicOutlastsVideo(state) {
    return !!state.hasFile && hasVideo(state) && Number.isFinite(state.durationMs)
        && state.durationMs > state.videoMs + MUSIC_VIDEO_TOLERANCE_MS;
}

// La musique s'arrête avant la fin de la vidéo : fin muette, ou boucle.
export function musicEndsBeforeVideo(state) {
    return !!state.hasFile && hasVideo(state) && Number.isFinite(state.durationMs) && state.durationMs > 0
        && state.durationMs < state.videoMs - MUSIC_VIDEO_TOLERANCE_MS;
}

// La musique sera répétée en boucle jusqu'à la fin de la vidéo.
export function musicLoops(state) {
    return !!state.audio?.loop && musicEndsBeforeVideo(state);
}

// Durée de musique entendue dans la vidéo (ms) : toute la vidéo quand la
// musique la remplit (plus longue, ou en boucle), sinon jusqu'à sa fin. C'est
// là que s'achève le fondu de sortie.
export function musicPlayedMs(state) {
    const videoMs = hasVideo(state) ? state.videoMs : 0;
    if (musicLoops(state)) return videoMs;
    const music = Number.isFinite(state.durationMs) && state.durationMs > 0 ? state.durationMs : 0;
    if (!videoMs) return music;
    return music ? Math.min(videoMs, music) : videoMs;
}

// Boucle, ou null : motif (positions dans le fichier) et raccord fondu
// effectif entre les reprises. Sans fondu demandé, le raccord minimal
// (LOOP_JOIN_MS) évite le clic d'une coupe nette.
export function musicLoop(state) {
    if (!musicLoops(state) || !(state.endMs > state.startMs)) return null;
    const audio = state.audio || {};
    const wantedMs = audio.loopCrossfade
        ? normalizeFadeSeconds(audio.loopCrossfadeSeconds, AUDIO_LOOP_CROSSFADE_SECONDS) * 1000 : LOOP_JOIN_MS;
    return { startMs: state.startMs, endMs: state.endMs, crossfadeMs: loopCrossfadeMs(state.endMs - state.startMs, wantedMs) };
}

// Durées effectives des fondus (ms) : celles demandées, réduites ensemble si
// elles dépassent la musique entendue.
export function musicFades(state) {
    const audio = state.audio || {};
    return clampFades({
        videoMs: musicPlayedMs(state),
        fadeInMs: audio.fadeIn ? normalizeFadeSeconds(audio.fadeInSeconds, AUDIO_FADE_IN_SECONDS) * 1000 : 0,
        fadeOutMs: audio.fadeOut && state.hasFile
            ? normalizeFadeSeconds(audio.fadeOutSeconds, AUDIO_FADE_OUT_SECONDS) * 1000 : 0,
    });
}

// Point de fin dans la musique pour l'export (ms), ou 0 : jusqu'au bout du
// fichier (à l'arrondi de l'analyse près, pas de coupe).
export function musicExportEndMs(state) {
    if (!state.hasFile || !(state.endMs > 0) || !(state.fileDurationMs > 0)) return 0;
    return state.endMs < state.fileDurationMs - 20 ? state.endMs : 0;
}

// Fondus et boucle à appliquer à l'export, ou null — comme les lisent les
// deux pipelines de la carte (audioFadeOutPlan & co de ui.js).
export function musicFadeOutPlan(state) {
    if (!state.audio?.enabled || !state.audio.fadeOut || !state.hasFile) return null;
    const ms = musicFades(state).fadeOutMs;
    return ms > 0 ? { seconds: ms / 1000, endMs: musicPlayedMs(state) } : null;
}

export function musicFadeInPlan(state) {
    if (!state.audio?.enabled || !state.audio.fadeIn || !state.hasFile) return null;
    const ms = musicFades(state).fadeInMs;
    return ms > 0 ? { seconds: ms / 1000 } : null;
}

export function musicLoopPlan(state) {
    return state.audio?.enabled ? musicLoop(state) : null;
}

// Champs audio de `/start_create_video` (mêmes que mapgl.js), ou {} sans
// musique incluse. `file` : nom de la musique dans le dossier audio/ du
// serveur ; `volume` : volume effectif.
export function assembleAudioFields(state, { file, volume }) {
    if (!state.audio?.enabled || !file) return {};
    const fadeOut = musicFadeOutPlan(state);
    const body = {
        audio: file,
        audio_volume: volume,
        audio_fade_out: fadeOut?.seconds || 0,
        audio_start: (state.hasFile ? state.startMs : 0) / 1000,
        audio_end: musicExportEndMs(state) / 1000,
        audio_fade_out_end: (fadeOut?.endMs || 0) / 1000,
        audio_fade_in: musicFadeInPlan(state)?.seconds || 0,
    };
    const loop = musicLoopPlan(state);
    if (loop) {
        body.audio_loop = true;
        body.audio_loop_end = (loop.endMs || 0) / 1000;
        body.audio_loop_crossfade = (loop.crossfadeMs || 0) / 1000;
    }
    return body;
}

// Réglages de musique de la préférence `recording` (format serveur) au format
// client de `options.record.audio` — pour une page qui les lit sans ui.js.
export function audioFromRecording(recording = {}) {
    return {
        enabled: !!recording.audio_enabled,
        volume: typeof recording.audio_volume === 'number' ? recording.audio_volume : 1,
        file: typeof recording.audio_file === 'string' ? recording.audio_file : '',
        normalize: recording.audio_normalize !== false,
        trimSilence: !!recording.audio_trim_silence,
        fadeOut: !!recording.audio_fade_out,
        fadeOutSeconds: recording.audio_fade_out_seconds,
        keepEnding: !!recording.audio_keep_ending,
        fadeIn: !!recording.audio_fade_in,
        fadeInSeconds: recording.audio_fade_in_seconds,
        loop: !!recording.audio_loop,
        loopCrossfade: !!recording.audio_loop_crossfade,
        loopCrossfadeSeconds: recording.audio_loop_crossfade_seconds,
        startSeconds: recording.audio_start_seconds,
        endSeconds: recording.audio_end_seconds,
    };
}
