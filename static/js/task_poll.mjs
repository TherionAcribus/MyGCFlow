// Suivi d'une tâche de fond du serveur (/tasks/<id>, task_manager.py)
// jusqu'à sa fin (assemblage vidéo de mapgl.js). Sans index.js : traduction
// et journal injectés, utilisable par une page qui ne charge pas la carte.

import { fetchWithTimeout, FETCH_TIMEOUTS } from './fetch_with_timeout.mjs';

// Poll générique d'une tâche de fond serveur (/tasks/<id>) jusqu'à ce qu'elle
// soit terminée. Résout avec le résultat, rejette en cas d'échec ou de timeout.
// Utilisé pour l'assemblage vidéo, lancé en tâche de fond côté serveur pour
// éviter l'expiration du fetch HTTP sur les vidéos longues.
// maxConsecutiveErrors : la tâche continue côté serveur pendant une micro-coupure
// réseau ou un pic de charge ; on ne renonce au suivi qu'après plusieurs échecs
// d'affilée, un seul fetch raté ne doit pas faire échouer tout l'assemblage.
export function pollTaskStatus(taskId, { intervalMs = 700, timeoutMs = 1800000, maxConsecutiveErrors = 5, onProgress, baseUrl = '', t = (text, vars) => text, log = () => {} } = {}) {
    return new Promise((resolve, reject) => {
        const startedAt = Date.now();
        let consecutiveErrors = 0;
        const tick = () => {
            if (!taskId) { reject(new Error(t('task_id manquant'))); return; }
            if (Date.now() - startedAt > timeoutMs) { reject(new Error(t('Délai d\'assemblage dépassé'))); return; }
            fetchWithTimeout(`${baseUrl}/tasks/${encodeURIComponent(taskId)}?include_result=true`,
                { method: 'GET' }, { timeoutMs: FETCH_TIMEOUTS.status, t })
                .then(r => {
                    // 404 : la tâche est définitivement perdue (purgée du
                    // TaskManager, serveur redémarré). Aucun nouvel essai ne la
                    // fera réapparaître : on échoue tout de suite au lieu de
                    // laisser le compteur d'erreurs transitoires s'épuiser.
                    if (r.status === 404) {
                        const lost = new Error(t('Tâche introuvable sur le serveur (purgée ou serveur redémarré)'));
                        lost.fatal = true;
                        throw lost;
                    }
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    return r.json();
                })
                .then(status => {
                    consecutiveErrors = 0;
                    const state = status?.state;
                    if (typeof onProgress === 'function' && typeof status?.progress === 'number') {
                        onProgress(status.progress, status.message);
                    }
                    if (state === 'finished') { resolve(status?.result || {}); return; }
                    if (state === 'failed') { reject(new Error(status?.error || status?.message || t('Tâche échouée'))); return; }
                    setTimeout(tick, intervalMs);
                })
                .catch(err => {
                    if (err && err.fatal) { reject(err); return; }
                    consecutiveErrors++;
                    if (consecutiveErrors >= maxConsecutiveErrors) {
                        reject(new Error(t('Suivi de la tâche interrompu après ${count} erreurs consécutives : ${detail}', { count: consecutiveErrors, detail: err?.message || err })));
                        return;
                    }
                    log(`[TASK] Erreur de suivi ${consecutiveErrors}/${maxConsecutiveErrors} : ${err?.message || err}`);
                    // Back-off progressif pour laisser le serveur/réseau se rétablir
                    setTimeout(tick, intervalMs * (consecutiveErrors + 1));
                });
        };
        tick();
    });
}
