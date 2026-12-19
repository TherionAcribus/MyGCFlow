// Envoi des images d'une capture « images » au serveur (`/upload_images`,
// lots multipart ; repli image par image sur `/upload_image`), avec nouvels
// essais. Partagé par la carte (record.js) et le survol 3D
// (survol3d_export.js) — sans index.js ni DOM : la traduction et la
// configuration sont injectées.

import { createUploadBatcher, DEFAULT_BATCH_MAX_WAIT_MS, DEFAULT_BATCH_SIZE } from './upload_batcher.mjs';
import { fetchWithTimeout, FETCH_TIMEOUTS } from './fetch_with_timeout.mjs';

// Nombre de tentatives d'upload par défaut (en plus de la tentative initiale)
export const DEFAULT_UPLOAD_RETRIES = 3;
// Délai de base entre deux tentatives (backoff exponentiel : 400ms, 800ms, 1600ms...)
const UPLOAD_RETRY_BASE_DELAY = 400;

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export function imageFileName(counter, numberSize) {
    return `image_${String(counter).padStart(numberSize, '0')}.webp`;
}

// Repli automatique : un serveur antérieur à l'ajout de /upload_images répond 404.
// Dans ce cas on bascule définitivement (pour la session de la page) sur l'envoi
// image par image.
let batchEndpointUnavailable = false;

export class HttpError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
        // 4xx : erreur client, un nouvel essai ne la corrigera pas.
        this.noRetry = status >= 400 && status < 500;
    }
}

// Exécute `attemptFn` avec retry/backoff sur erreur réseau ou 5xx.
export async function withRetry(attemptFn, retries, label) {
    let lastError;

    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            return await attemptFn();
        } catch (error) {
            lastError = error;
            if (error.noRetry || attempt === retries) break;
            const wait = UPLOAD_RETRY_BASE_DELAY * Math.pow(2, attempt);
            console.warn(`[UPLOAD] Tentative ${attempt + 1}/${retries + 1} échouée pour ${label} (nouvel essai dans ${wait}ms):`, error.message);
            await delay(wait);
        }
    }

    console.error(`[UPLOAD] Échec définitif de l’envoi de ${label} après ${retries + 1} tentative(s):`, lastError);
    throw lastError;
}

async function postForm(url, formData, t) {
    // Délai borné : un POST suspendu (serveur local saturé) ne rejetait jamais
    // et laissait l'attente finale — donc l'enregistrement — en suspens
    // indéfiniment. L'erreur de timeout n'est pas un HttpError : elle reste
    // retentable par withRetry (le serveur peut se libérer entre deux essais).
    const response = await fetchWithTimeout(url, {
        method: 'POST',
        body: formData // FormData, pas de headers Content-Type explicite
    }, { timeoutMs: FETCH_TIMEOUTS.upload, t });

    if (!response.ok) {
        throw new HttpError(`Erreur lors de l’envoi de l’image (${response.status})`, response.status);
    }

    return await response.json();
}

// Envoi d'une seule image (voie historique, conservée pour le repli et pour les
// appels ponctuels hors file d'attente).
export async function uploadOne({ blob, counter, numberSize, sessionId }, { retries = DEFAULT_UPLOAD_RETRIES, baseUrl = '', t } = {}) {
    const fileName = imageFileName(counter, numberSize);

    return withRetry(async () => {
        const fd = new FormData();
        fd.append('image', blob, fileName);
        fd.append('counter', counter.toString());
        fd.append('numberSize', numberSize.toString());
        if (sessionId) fd.append('session', sessionId);
        return postForm(`${baseUrl}/upload_image`, fd, t);
    }, retries, fileName);
}

// Repli : envoi séquentiel des images d'un lot sur l'ancienne route.
async function uploadItemsIndividually(items, options) {
    const results = [];
    for (const item of items) {
        results.push(await uploadOne(item, options));
    }
    return { success: true, count: results.length, fallback: true };
}

// Envoi groupé : un seul multipart pour N images → N fois moins d'allers-retours
// HTTP et de passages dans Flask. Les écritures étant nommées par compteur, un
// nouvel essai du lot complet est idempotent (mêmes fichiers réécrits).
async function uploadBatch(items, options) {
    const { retries = DEFAULT_UPLOAD_RETRIES, baseUrl = '', t } = options;
    const label = items.length === 1
        ? imageFileName(items[0].counter, items[0].numberSize)
        : `lot de ${items.length} images (${imageFileName(items[0].counter, items[0].numberSize)}…)`;

    return withRetry(async () => {
        const fd = new FormData();
        for (const item of items) {
            fd.append('images', item.blob, imageFileName(item.counter, item.numberSize));
            fd.append('counters', item.counter.toString());
        }
        fd.append('numberSize', items[0].numberSize.toString());
        // Session de capture : toutes les images d'un lot partagent la même.
        if (items[0].sessionId) fd.append('session', items[0].sessionId);

        try {
            return await postForm(`${baseUrl}/upload_images`, fd, t);
        } catch (error) {
            if (error.status === 404 && !batchEndpointUnavailable) {
                batchEndpointUnavailable = true;
                console.warn('[UPLOAD] /upload_images indisponible (404) : repli sur l’envoi image par image.');
                return await uploadItemsIndividually(items, options);
            }
            throw error;
        }
    }, retries, label);
}

// Accumulateur d'envoi groupé d'un enregistrement : `add({ blob, counter,
// numberSize, sessionId })` se résout quand le lot de cette image est accepté
// par le serveur. La configuration est figée à la création (un accumulateur
// n'est jamais remplacé en cours d'enregistrement : des images en tampon
// seraient perdues).
export function createFrameUploader({
    batchSize = DEFAULT_BATCH_SIZE,
    maxWaitMs = DEFAULT_BATCH_MAX_WAIT_MS,
    retries = DEFAULT_UPLOAD_RETRIES,
    baseUrl = '',
    t = (text) => text,
} = {}) {
    // `retries` : un nombre, ou une fonction relue à chaque envoi.
    const resolved = () => ({ retries: typeof retries === 'function' ? retries() : retries, baseUrl, t });
    return createUploadBatcher({
        batchSize,
        maxWaitMs,
        send: (items) => (batchEndpointUnavailable
            ? uploadItemsIndividually(items, resolved())
            : uploadBatch(items, resolved())),
    });
}
