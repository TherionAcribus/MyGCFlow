// Survol 3D (MyGCFlow_Plan_Survol_3D.md, lot 2) : export vidéo image par
// image, sur le pipeline « images » de l'application — envoi groupé des
// images (frame_upload.mjs, `/upload_images`), assemblage en tâche de fond
// (`/start_create_video`) suivi par task_poll.mjs. Chaque image attend que la
// carte soit au repos (tuiles du fond et du relief chargées) : la vidéo n'a
// jamais de zone vide, quelle que soit la vitesse du réseau.

import { CAPTURE_IMAGE_QUALITY, CAPTURE_IMAGE_TYPE } from './capture_image_format.mjs';
import { createFrameUploader } from './frame_upload.mjs';
import { pollTaskStatus } from './task_poll.mjs';

// Images en tampon ou en vol au plus : au-delà, la capture attend l'envoi.
const MAX_FRAMES_IN_FLIGHT = 48;
// Attente maximale du repos de la carte pour une image (tuile qui n'arrive
// jamais) : l'image part quand même, comptée dans `timeouts`.
const IDLE_TIMEOUT_MS = 20_000;
// Images encodées en parallèle au plus (un canevas de sortie chacune) :
// selon les cœurs du poste, de 2 à 8. Mesuré sur 28 cœurs, photo aérienne
// IGN en 1080p : 341 ms par image sans chevauchement, 90 ms à 4, 61 ms à 8.
const ENCODERS = Math.max(2, Math.min(8, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 2)));

function toBlob(canvas, quality) {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob'))), CAPTURE_IMAGE_TYPE, quality);
    });
}

export function captureSessionId() {
    return `s3d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// Export complet. `frames` : nombre d'images ; `showFrame(index)` pose la
// carte sur l'image `index` (caméra, tête, trait) ; `whenIdle(timeoutMs,
// draw)` attend le repos de la carte et appelle `draw` DANS l'événement
// (le tampon WebGL est encore celui de l'image) ; `compose(ctx, w, h)` peint
// l'image de sortie (carte + habillage). `assemble` : paramètres de
// `/start_create_video` (fps, session, nom, musique…).
export async function exportFrames({
    frames, width, height, showFrame, whenIdle, compose, assemble, t,
    onProgress = () => {}, isCancelled = () => false, imageQuality = CAPTURE_IMAGE_QUALITY,
}) {
    const sessionId = assemble.session || captureSessionId();
    const numberSize = Math.max(4, String(frames).length);
    const uploader = createFrameUploader({ t });
    // Encodage chevauché : Chrome encode les images en tâche de fond. Pendant
    // qu'une image s'encode, la carte rend les suivantes, chacune dans son
    // canevas de sortie (ENCODERS en parallèle au plus) — l'encodage WebP
    // d'une photo aérienne en 1080p coûte ~290 ms, ~6 fois le rendu.
    const pool = Array.from({ length: ENCODERS }, () => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        return { canvas, ctx: canvas.getContext('2d'), busy: null };
    });
    const inFlight = new Set();
    let timeouts = 0;
    let uploadError = null;
    // Temps passé par étape (ms) : attente de la carte, attente d'un canevas
    // libre (encodage), contre-pression de l'envoi.
    const timing = { idle: 0, encode: 0, upload: 0 };
    const startedAt = performance.now();
    const encodeAndSend = async (slot, index) => {
        const blob = await toBlob(slot.canvas, imageQuality);
        const sent = uploader.add({ blob, counter: index + 1, numberSize, sessionId })
            .catch((error) => { uploadError = uploadError || error; })
            .finally(() => inFlight.delete(sent));
        inFlight.add(sent);
    };
    for (let index = 0; index < frames; index++) {
        if (isCancelled()) {
            await Promise.allSettled(pool.map((slot) => slot.busy));
            uploader.reset(t('Export annulé'));
            return { cancelled: true };
        }
        if (uploadError) throw uploadError;
        const slot = pool[index % ENCODERS];
        let mark = performance.now();
        if (slot.busy) await slot.busy;
        timing.encode += performance.now() - mark;
        showFrame(index);
        mark = performance.now();
        const settled = await whenIdle(IDLE_TIMEOUT_MS, () => compose(slot.ctx, width, height));
        if (!settled) timeouts += 1;
        timing.idle += performance.now() - mark;
        slot.busy = encodeAndSend(slot, index);
        // Contre-pression : la capture ne prend pas trop d'avance sur l'envoi.
        mark = performance.now();
        while (inFlight.size >= MAX_FRAMES_IN_FLIGHT) await Promise.race(inFlight);
        timing.upload += performance.now() - mark;
        onProgress({ phase: 'capture', done: index + 1, total: frames });
    }
    await Promise.all(pool.map((slot) => slot.busy));
    await uploader.drain();
    await Promise.all(inFlight);
    if (uploadError) throw uploadError;
    const captureSeconds = (performance.now() - startedAt) / 1000;
    onProgress({ phase: 'assemble', progress: 0 });
    const response = await fetch('/start_create_video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...assemble, session: sessionId, expected_frames: frames }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.task_id) throw new Error(body.message || t('Assemblage impossible'));
    const result = await pollTaskStatus(body.task_id, {
        t,
        onProgress: (progress, message) => onProgress({ phase: 'assemble', progress, message }),
    });
    if (result && result.success === false) throw new Error(result.message || t('Assemblage impossible'));
    return { ...result, frames, timeouts, captureSeconds, timing };
}
