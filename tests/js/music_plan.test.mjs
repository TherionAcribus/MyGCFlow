// Plan musical partagé par la carte et le survol 3D (static/js/music_plan.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    assembleAudioFields, audioFromRecording, keepEndingOffered, musicBounds, musicExportEndMs, musicFades,
    musicLoop, musicLoops, musicNaturalEnd, musicOutlastsVideo, musicPlayedMs, wantedMusicEndMs, wantedMusicStartMs,
} from '../../static/js/music_plan.mjs';

const state = (over = {}) => ({
    audio: { enabled: true }, hasFile: true, startMs: 0, endMs: 120_000, durationMs: 120_000,
    fileDurationMs: 120_000, videoMs: 60_000, ...over,
});

test('bornes : blanc de fin ignoré seulement s’il est notable, fin et départ ramenés dans la musique', () => {
    assert.deepEqual(musicNaturalEnd({ fileDurationMs: 100_000, trailingSilenceMs: 5000, trimSilence: true }).notableSilence, true);
    assert.ok(musicNaturalEnd({ fileDurationMs: 100_000, trailingSilenceMs: 5000, trimSilence: true }).naturalEndMs < 100_000);
    assert.equal(musicNaturalEnd({ fileDurationMs: 100_000, trailingSilenceMs: 5000, trimSilence: false }).naturalEndMs, 100_000);
    assert.equal(musicNaturalEnd({ fileDurationMs: 100_000, trailingSilenceMs: 200, trimSilence: true }).naturalEndMs, 100_000);
    // Fin demandée au-delà du fichier : la fin naturelle ; trop près du départ : 1 s après lui.
    assert.equal(wantedMusicEndMs({ naturalEndMs: 100_000, endSeconds: 500 }), 100_000);
    assert.equal(wantedMusicEndMs({ naturalEndMs: 100_000, startSeconds: 50, endSeconds: 50 }), 51_000);
    assert.equal(wantedMusicEndMs({ naturalEndMs: 100_000, endSeconds: 0 }), 100_000);
    assert.equal(wantedMusicStartMs({ startSeconds: 200, endMs: 100_000 }), 99_000);
});

test('garder la fin du morceau : départ calculé pour finir avec la vidéo, jamais en mode « Sur la musique »', () => {
    const audio = { keepEnding: true, startSeconds: 10 };
    const bounds = musicBounds({ audio, hasFile: true, fileDurationMs: 120_000, videoMs: 60_000 });
    assert.equal(bounds.keepEndingApplies, true);
    assert.equal(bounds.startMs, 60_000);
    assert.equal(bounds.durationMs, 60_000);
    const locked = musicBounds({ audio, hasFile: true, fileDurationMs: 120_000, videoMs: 60_000, locked: true });
    assert.equal(locked.startMs, 10_000);
    assert.equal(keepEndingOffered({ hasFile: true, locked: false, videoMs: 119_500, endMs: 120_000 }), false);
});

test('musique et vidéo : plus longue, boucle, durée entendue', () => {
    assert.equal(musicOutlastsVideo(state()), true);
    assert.equal(musicPlayedMs(state()), 60_000);
    const short = state({ endMs: 20_000, durationMs: 20_000, fileDurationMs: 20_000 });
    assert.equal(musicLoops(short), false);
    assert.equal(musicPlayedMs(short), 20_000);
    const looping = state({ audio: { enabled: true, loop: true }, endMs: 20_000, durationMs: 20_000, fileDurationMs: 20_000 });
    assert.equal(musicLoops(looping), true);
    assert.equal(musicPlayedMs(looping), 60_000);
    assert.deepEqual(musicLoop(looping), { startMs: 0, endMs: 20_000, crossfadeMs: 10 });
    // Plan invalide : pas de vidéo connue.
    assert.equal(musicOutlastsVideo(state({ videoMs: null })), false);
});

test('fondus bornés par la musique entendue, fin d’export à 0 au bout du fichier', () => {
    const fades = musicFades(state({ audio: { enabled: true, fadeIn: true, fadeInSeconds: 2, fadeOut: true, fadeOutSeconds: 3 } }));
    assert.deepEqual([fades.fadeInMs, fades.fadeOutMs], [2000, 3000]);
    assert.equal(musicExportEndMs(state()), 0);
    assert.equal(musicExportEndMs(state({ endMs: 90_000 })), 90_000);
});

test('champs d’assemblage : ceux de la carte, rien sans musique incluse', () => {
    const s = state({ audio: { enabled: true, fadeOut: true, fadeOutSeconds: 3, fadeIn: true, fadeInSeconds: 2 }, startMs: 5000, durationMs: 115_000 });
    assert.deepEqual(assembleAudioFields(s, { file: 'abc.mp3', volume: 0.8 }), {
        audio: 'abc.mp3', audio_volume: 0.8, audio_fade_out: 3, audio_start: 5, audio_end: 0,
        audio_fade_out_end: 60, audio_fade_in: 2,
    });
    assert.deepEqual(assembleAudioFields(state({ audio: { enabled: false } }), { file: 'abc.mp3', volume: 1 }), {});
    const loop = assembleAudioFields(state({ audio: { enabled: true, loop: true }, endMs: 20_000, durationMs: 20_000, fileDurationMs: 20_000 }), { file: 'a.mp3', volume: 1 });
    assert.equal(loop.audio_loop, true);
    assert.equal(loop.audio_loop_end, 20);
});

test('réglages serveur → client', () => {
    const audio = audioFromRecording({ audio_enabled: true, audio_volume: 0.5, audio_loop: true, audio_start_seconds: 4, audio_file: 'x.mp3', audio_keep_ending: true });
    assert.deepEqual([audio.enabled, audio.volume, audio.loop, audio.startSeconds, audio.file, audio.keepEnding], [true, 0.5, true, 4, 'x.mp3', true]);
    assert.equal(audioFromRecording({}).volume, 1);
});
