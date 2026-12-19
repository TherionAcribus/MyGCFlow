import * as pkg from './index.js';
import { CONFIG } from './init.js';
import { CAPTURE_IMAGE_QUALITY, CAPTURE_IMAGE_TYPE } from './capture_image_format.mjs';
import {
    normalizeBatchSize,
    DEFAULT_BATCH_SIZE,
    DEFAULT_BATCH_MAX_WAIT_MS,
} from './upload_batcher.mjs';
import { createFrameUploader, DEFAULT_UPLOAD_RETRIES, uploadOne } from './frame_upload.mjs';

// Fonction utilitaire pour convertir dataUrl en Blob WebP
function dataUrlToBlob(dataUrl) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            // Pas de willReadFrequently : canvas seulement dessiné puis exporté via toBlob
            // (jamais relu), ce qui préserve l'accélération GPU.
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);

            canvas.toBlob((blob) => {
                if (blob) {
                    resolve(blob);
                } else {
                    reject(new Error(pkg.t('Échec conversion en Blob')));
                }
            }, CAPTURE_IMAGE_TYPE, CAPTURE_IMAGE_QUALITY);
        };
        img.onerror = () => reject(new Error(pkg.t('Échec chargement image')));
        img.src = dataUrl;
    });
}

function currentNumberSize() {
    const size = Number(pkg.options?.record?.numberOfDigits);
    return Number.isFinite(size) && size > 0 ? Math.floor(size) : 4;
}

function currentRetries() {
    return Math.max(0, Number(pkg.options?.record?.uploadRetries ?? DEFAULT_UPLOAD_RETRIES));
}

/** Taille de lot effective (configurable, bornée). Exposée pour le dimensionnement
 *  de la backpressure côté capture (cf. mapgl.js). */
export function getUploadBatchSize() {
    return normalizeBatchSize(pkg.options?.record?.uploadBatchSize, DEFAULT_BATCH_SIZE);
}

function batchMaxWaitMs() {
    const wait = Number(pkg.options?.record?.uploadBatchMaxWaitMs);
    return Number.isFinite(wait) && wait >= 0 ? wait : DEFAULT_BATCH_MAX_WAIT_MS;
}

// Envoi des lots, nouvels essais et repli image par image : frame_upload.mjs
// (partagé avec le survol 3D).

let batcher = null;

function getBatcher() {
    // La taille de lot est figée à la création : l'accumulateur n'est jamais
    // remplacé en cours d'enregistrement (des images en tampon seraient perdues).
    // resetImageUploadQueue() le libère entre deux enregistrements, ce qui relit
    // la configuration courante.
    if (!batcher) {
        batcher = createFrameUploader({
            batchSize: getUploadBatchSize(),
            maxWaitMs: batchMaxWaitMs(),
            retries: currentRetries,
            baseUrl: CONFIG.BASE_URL,
            t: pkg.t,
        });
    }
    return batcher;
}

function toBlobPromise(imageData) {
    // Détecter si c'est déjà un Blob (canvas-only) ou une dataUrl (html2canvas)
    if (imageData instanceof Blob) {
        return Promise.resolve(imageData);
    }
    if (typeof imageData === 'string' && imageData.startsWith('data:')) {
        return dataUrlToBlob(imageData);
    }
    return Promise.reject(new Error(pkg.t('Type de données image non supporté')));
}

/**
 * Met une image en file d'envoi groupé. La promesse retournée se résout quand le
 * lot contenant cette image a été accepté par le serveur (et rejette si le lot a
 * définitivement échoué). L'appelant garde donc un suivi par frame.
 */
export function queueImageUpload(imageData, counter, sessionId = null) {
    const numberSize = currentNumberSize();
    return toBlobPromise(imageData)
        .then(blob => getBatcher().add({ blob, counter, numberSize, sessionId }));
}

/** Force l'envoi immédiat du lot partiel en attente (fin de capture, backpressure). */
export function flushImageUploads() {
    return batcher ? batcher.flush() : Promise.resolve(null);
}

/** Vide le tampon puis attend la fin de tous les lots en vol. */
export function drainImageUploads() {
    return batcher ? batcher.drain() : Promise.resolve();
}

/** Abandonne le tampon (nouvel enregistrement / annulation). */
export function resetImageUploadQueue() {
    if (!batcher) return;
    batcher.reset(pkg.t('Enregistrement réinitialisé'));
    batcher = null; // relecture de la configuration au prochain enregistrement
}

/** Envoi immédiat d'une image, sans passer par la file (compatibilité). */
export function sendImageToServer(imageData, counter) {
    const numberSize = currentNumberSize();
    return toBlobPromise(imageData)
        .then(blob => uploadOne({ blob, counter, numberSize }, { retries: currentRetries(), baseUrl: CONFIG.BASE_URL, t: pkg.t }));
}
