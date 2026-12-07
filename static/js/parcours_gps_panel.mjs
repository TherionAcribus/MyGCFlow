// Panneau « GPS Garmin » de la page Parcours (gps_visits.py) : lit le
// journal des visites d'un GPS branché (`Garmin/geocache_visits.txt`) ou
// le fichier choisi à la main, puis rouvre le parcours — les heures du GPS
// calent les étapes (`gpsAnchors` de parcours_tracks.mjs) et les caches
// absentes du My Finds deviennent des étapes « lues sur le GPS ».
//
// Les visites sont gardées pour TOUS les parcours (table `gps_visit`) : le
// fichier est cumulatif, un parcours créé plus tard en profite même GPS
// vidé. L'état du parcours ouvert arrive par `getState()` ; le module reste
// sans import de parcours_data.js.
import { showConfirmation, showToast, t } from './notifications.js';
import { CONFIG } from './init.js';
import { FETCH_TIMEOUTS, fetchWithTimeout } from './fetch_with_timeout.mjs';
import { formatDay } from './parcours_labels.mjs';
import { parcoursStops } from './parcours_model.mjs';

const el = (id) => document.getElementById(id);
const SHORT = { day: 'numeric', month: 'short', year: 'numeric' };

// Bilan d'un import, pour le toast : « 12 visites lues, 3 nouvelles ».
export function gpsReportText(report) {
    if (!report) return '';
    const parts = [report.visits === 1 ? t('1 visite lue') : t('${n} visites lues', { n: report.visits })];
    if (report.added === 0) parts.push(t('aucune nouvelle'));
    else parts.push(report.added === 1 ? t('1 nouvelle') : t('${n} nouvelles', { n: report.added }));
    if (report.located > 0) {
        parts.push(report.located === 1
            ? t('1 cache située grâce aux fichiers du GPS')
            : t('${n} caches situées grâce aux fichiers du GPS', { n: report.located }));
    }
    return parts.join(', ');
}

// deps : { getState, fetchJson, reload, pendingTracks, revealTracks }
// getState() → { inputs, ordered, gpsAnchors (Map), selectedId }
export function createGpsPanel(deps) {
    const s = () => deps.getState() || {};
    let busy = false;
    let lastStatus = '';

    function setStatus(text) {
        lastStatus = text || '';
        const status = el('parcoursGpsStatus');
        if (status) status.textContent = lastStatus;
    }

    function setBusy(value) {
        busy = value;
        // Bouton « Lire le GPS » : sa prise devient une pastille qui tourne.
        const icon = el('btnParcoursGpsRead')?.querySelector('.parcours-gps-read-icon');
        const spinner = el('btnParcoursGpsRead')?.querySelector('.parcours-gps-read-spinner');
        if (icon) icon.hidden = value;
        if (spinner) spinner.hidden = !value;
        for (const id of ['btnParcoursGpsRead', 'btnParcoursGpsFile', 'btnParcoursGpsClear']) {
            const button = el(id);
            if (button) button.disabled = value;
        }
        for (const button of el('parcoursGpsDevices')?.querySelectorAll('button') || []) button.disabled = value;
    }

    // Ce que le GPS apporte au parcours ouvert.
    function summaryText() {
        const { inputs, ordered, gpsAnchors } = s();
        const stored = inputs?.gpsVisits?.count || 0;
        if (!stored) return t('Aucune visite de GPS importée.');
        const stops = ordered ? parcoursStops(ordered) : [];
        const timed = gpsAnchors?.size || 0;
        const only = stops.filter((stop) => stop.gps).length;
        const parts = [];
        if (timed) parts.push(timed === 1 ? t('1 étape à l’heure du GPS') : t('${n} étapes à l’heure du GPS', { n: timed }));
        // Étapes que seul le GPS connaît (absentes du My Finds et des logs).
        if (only) {
            parts.push(only === 1
                ? t('1 lue sur le GPS seulement')
                : t('${n} lues sur le GPS seulement', { n: only }));
        }
        return parts.length ? parts.join(' · ') : t('Aucune visite du GPS aux dates de ce parcours.');
    }

    function render() {
        const { inputs } = s();
        const card = el('parcoursGpsCard');
        if (!card) return;
        card.hidden = !inputs;
        if (!inputs) return;
        const text = summaryText();
        const summary = el('parcoursGpsSummary');
        if (summary) summary.textContent = text;
        const hint = el('parcoursGpsHint');
        if (hint && !(progress && progress.phase !== 'done')) hint.textContent = text;
        const visits = inputs.gpsVisits || { count: 0 };
        const stored = el('parcoursGpsStored');
        if (stored) {
            stored.textContent = visits.count > 0 && visits.first && visits.last
                ? t('${n} visites gardées, du ${first} au ${last}, pour tous les parcours', {
                    n: visits.count,
                    first: formatDay(visits.first.slice(0, 10), SHORT),
                    last: formatDay(visits.last.slice(0, 10), SHORT),
                })
                : '';
        }
        const clear = el('btnParcoursGpsClear');
        if (clear) clear.hidden = !(visits.count > 0);
        // Caches du GPS sans position : ni dans les fichiers du GPS, ni sur
        // une fiche lue — à compléter depuis geocaching.com.
        const unplaced = Array.isArray(inputs.gpsUnplaced) ? inputs.gpsUnplaced : [];
        const box = el('parcoursGpsUnplaced');
        if (box) {
            box.hidden = unplaced.length === 0;
            box.textContent = unplaced.length === 0 ? '' : t('Sans position, donc pas sur la carte : ${codes}. Chargez-les sur le GPS puis relisez-le, ou complétez le parcours depuis geocaching.com.', {
                codes: unplaced.map((item) => item.code).join(', '),
            });
        }
        setStatus(lastStatus);
    }

    // --- Lecture en cours ---------------------------------------------------
    // L'import part en tâche de fond (gps_visits.py) : le journal est lu
    // tout de suite, puis la recherche des caches à situer parcourt les
    // GPX/GGZ du GPS — plusieurs secondes sur un gros GGZ. Le bloc de
    // progression montre l'étape et le fichier en cours : la lecture ne
    // paraît jamais figée.
    const TASK_POLL_MS = 400;
    // Bloc gardé un instant à 100 % (vert) : une lecture éclair ne doit pas
    // se réduire à un clignotement.
    const DONE_HOLD_MS = 1200;
    let progress = null;     // { phase, title, detail, value } — relevé e2e
    let taskId = null;
    let lastResult = '';
    let holdTimer = null;    // effacement différé du bloc « terminé »
    let offerCount = 0;      // traces du GPS proposées après la lecture

    function showProgress(next) {
        // Une nouvelle lecture (ou un échec) reprend la main sur le bloc
        // « terminé » encore affiché.
        if (holdTimer && next?.phase !== 'done') {
            clearTimeout(holdTimer);
            holdTimer = null;
        }
        progress = next ? { ...(progress || {}), ...next } : null;
        const result = el('parcoursGpsResult');
        if (result) result.hidden = !lastResult || !!progress;
        const box = el('parcoursGpsProgress');
        if (!box) return;
        box.hidden = !progress;
        box.classList.toggle('is-done', progress?.phase === 'done');
        if (!progress) return;
        // Terminé : la pastille qui tourne laisse place à une coche.
        const done = progress.phase === 'done';
        const spinner = box.querySelector('.parcours-gps-progress-spinner');
        if (spinner) spinner.hidden = done;
        const check = box.querySelector('.parcours-gps-progress-done');
        if (check) check.hidden = !done;
        const title = el('parcoursGpsProgressTitle');
        if (title) title.textContent = progress.title || '';
        const detail = el('parcoursGpsProgressDetail');
        if (detail) detail.textContent = progress.detail || '';
        const bar = el('parcoursGpsProgressBar');
        if (bar) {
            // Valeur inconnue (lecture du journal) : barre indéterminée.
            const known = Number.isFinite(progress.value);
            bar.classList.toggle('progress-bar-indeterminate', !known);
            bar.style.width = known ? `${Math.max(2, Math.round(progress.value))}%` : '100%';
            if (known) bar.setAttribute('aria-valuenow', String(Math.round(progress.value)));
            else bar.removeAttribute('aria-valuenow');
        }
        const stop = el('btnParcoursGpsStop');
        if (stop) {
            stop.hidden = progress.phase !== 'search';
            stop.disabled = !!progress.stopping;
            stop.textContent = progress.stopping ? t('Arrêt…') : t('Arrêter');
        }
        const hint = el('parcoursGpsHint');
        if (hint && progress.phase !== 'done') hint.textContent = progress.title || '';
    }

    function showResult(text) {
        lastResult = text || '';
        const box = el('parcoursGpsResult');
        // Sous le bloc de progression tant qu'il est affiché : pas de doublon.
        if (box) box.hidden = !lastResult || !!progress;
        const span = el('parcoursGpsResultText');
        if (span) span.textContent = lastResult;
    }

    function startedTitle(started) {
        const visits = started.visits === 1 ? t('1 visite lue') : t('${n} visites lues', { n: started.visits });
        const what = t('${finds} trouvailles, ${dnf} DNF', { finds: started.finds, dnf: started.dnf });
        return started.device
            ? t('${device} : ${visits} (${what})', { device: started.device, visits, what })
            : `${visits} (${what})`;
    }

    async function waitTask(id) {
        for (;;) {
            const response = await fetchWithTimeout(
                `${CONFIG.BASE_URL}/tasks/${encodeURIComponent(id)}?include_result=true`,
                {}, { timeoutMs: FETCH_TIMEOUTS.status, t });
            const body = await response.json().catch(() => ({}));
            if (body?.state === 'finished') return body.result || {};
            if (body?.state === 'failed') throw new Error(body.error || t('Lecture du GPS impossible'));
            if (body?.state === 'running' && body.message) {
                showProgress({ phase: 'search', detail: body.message, value: Number(body.progress) });
            }
            await new Promise((resolve) => setTimeout(resolve, TASK_POLL_MS));
        }
    }

    // Étapes calées ou ajoutées par cette lecture : surlignées un instant
    // dans la liste, le temps de les repérer.
    function gpsKeys() {
        const { ordered, gpsAnchors } = s();
        const keys = new Set(gpsAnchors?.keys?.() || []);
        for (const stop of ordered ? parcoursStops(ordered) : []) if (stop.gps) keys.add(stop.key);
        return keys;
    }

    function flashNewStops(before) {
        const fresh = [...gpsKeys()].filter((key) => !before.has(key));
        for (const key of fresh) {
            const row = document.querySelector(`.parcours-stop[data-stop-key="${CSS.escape(key)}"]`);
            if (!row) continue;
            row.classList.remove('is-gps-new');
            void row.offsetWidth; // relance l'animation sur une ligne déjà marquée
            row.classList.add('is-gps-new');
            setTimeout(() => row.classList.remove('is-gps-new'), 2600);
        }
        return fresh.length;
    }

    // Réponse 202 de l'import → suivi de la tâche → bilan, rechargement.
    async function followImport(started) {
        taskId = started.task_id;
        showResult('');
        showProgress({ phase: 'search', title: startedTitle(started), detail: t('Recherche des caches à situer…'), value: 2 });
        const before = gpsKeys();
        const result = await waitTask(taskId);
        taskId = null;
        const report = result.report || {};
        showProgress({ phase: 'done', detail: t('Mise à jour du parcours…'), value: 100, stopping: false });
        await deps.reload();
        const fresh = flashNewStops(before);
        const parts = [gpsReportText(report)];
        if (fresh) parts.push(fresh === 1 ? t('1 étape mise à jour') : t('${n} étapes mises à jour', { n: fresh }));
        if (report.stopped) parts.push(t('recherche arrêtée avant la fin'));
        const text = parts.join(', ');
        showProgress({ phase: 'done', detail: text });
        showToast(text, report.stopped ? 'warning' : 'success', report.device || t('GPS Garmin'));
        showResult(text);
        // Le GPS est branché : ses traces aux dates du parcours sont
        // proposées dans la foulée (section Traces GPS).
        showOffer(await deps.pendingTracks?.() || 0);
        // Maintien purement visuel : la carte est de nouveau utilisable tout
        // de suite (un fichier choisi pendant ce temps n'est pas ignoré).
        holdTimer = setTimeout(() => {
            holdTimer = null;
            showProgress(null);
            render();
        }, DONE_HOLD_MS);
    }

    function showOffer(count) {
        offerCount = count;
        const box = el('parcoursGpsTracksOffer');
        if (box) box.hidden = !count;
        const text = el('parcoursGpsTracksOfferText');
        if (text) {
            text.textContent = count === 1
                ? t('Le GPS a aussi enregistré 1 trace aux dates du parcours : elle peut caler les autres étapes et dessiner le vrai chemin.')
                : t('Le GPS a aussi enregistré ${n} traces aux dates du parcours : elles peuvent caler les autres étapes et dessiner le vrai chemin.', { n: count });
        }
    }

    function reset() {
        showOffer(0);
        showResult('');
    }

    async function stopSearch() {
        if (!taskId || progress?.stopping) return;
        showProgress({ stopping: true });
        try {
            await deps.fetchJson(`/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' });
        } catch (_) { /* tâche déjà finie : rien à arrêter */ }
    }

    function failImport(error, fallback) {
        taskId = null;
        showProgress(null);
        setStatus('');
        render();
        showToast(error.message || fallback, 'warning', t('GPS Garmin'));
    }

    async function importDevice(deviceId) {
        if (busy) return;
        setBusy(true);
        showResult('');
        showProgress({ phase: 'read', title: t('Lecture du GPS…'), detail: '', value: NaN });
        try {
            const started = await deps.fetchJson('/api/parcours/gps/import', {
                method: 'POST',
                body: JSON.stringify({ device: deviceId }),
            });
            const devices = el('parcoursGpsDevices');
            if (devices) { devices.hidden = true; devices.replaceChildren(); }
            setStatus('');
            await followImport(started);
        } catch (error) {
            failImport(error, t('Lecture du GPS impossible'));
        } finally {
            setBusy(false);
        }
    }

    // « Lire le GPS » : un seul GPS branché, il est lu tout de suite ;
    // plusieurs, on propose de choisir ; aucun, on explique.
    async function readDevice() {
        if (busy) return;
        setBusy(true);
        showResult('');
        showProgress({ phase: 'detect', title: t('Recherche du GPS…'), detail: '', value: NaN });
        let devices = [];
        try {
            devices = (await deps.fetchJson('/api/parcours/gps')).devices || [];
        } catch (error) {
            setBusy(false);
            failImport(error, t('Recherche du GPS impossible'));
            return;
        }
        showProgress(null);
        setBusy(false);
        const box = el('parcoursGpsDevices');
        if (devices.length === 0) {
            if (box) { box.hidden = true; box.replaceChildren(); }
            setStatus(t('Aucun GPS Garmin détecté. Branchez-le (il doit apparaître comme un lecteur), ou choisissez le fichier geocache_visits.txt de son dossier Garmin.'));
            render();
            return;
        }
        if (devices.length === 1) {
            await importDevice(devices[0].id);
            return;
        }
        setStatus(t('Plusieurs GPS branchés : lequel lire ?'));
        if (box) {
            box.replaceChildren(...devices.map((device) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn-sm btn-outline-primary';
                button.dataset.gpsDevice = device.id;
                button.textContent = `${device.name} (${device.root})`;
                button.addEventListener('click', () => importDevice(device.id));
                return button;
            }));
            box.hidden = false;
        }
    }

    async function importFile(file) {
        if (!file || busy) return;
        setBusy(true);
        showResult('');
        showProgress({ phase: 'read', title: t('Lecture du fichier…'), detail: file.name, value: NaN });
        try {
            const form = new FormData();
            form.append('visits', file, file.name);
            const response = await fetchWithTimeout(`${CONFIG.BASE_URL}/api/parcours/gps/import`,
                { method: 'POST', body: form }, { timeoutMs: FETCH_TIMEOUTS.upload, t });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(body.message || `HTTP ${response.status}`);
            setStatus('');
            await followImport(body);
        } catch (error) {
            failImport(error, t('Fichier refusé'));
        } finally {
            setBusy(false);
        }
    }

    function clearVisits() {
        const count = s().inputs?.gpsVisits?.count || 0;
        showConfirmation(
            t('Oublier les ${n} visites lues sur le GPS ? Tous les parcours perdent leurs heures du GPS et les caches absentes du My Finds. Relire le GPS les remet.', { n: count }),
            t('Oublier les visites du GPS'),
            async () => {
                setBusy(true);
                try {
                    await deps.fetchJson('/api/parcours/gps/visits', { method: 'DELETE' });
                    await deps.reload();
                } catch (error) {
                    showToast(error.message || t('Impossible d’oublier les visites'), 'warning', t('GPS Garmin'));
                } finally {
                    setBusy(false);
                }
            },
            null,
            { confirmText: t('Oublier'), danger: true },
        );
    }

    function bind() {
        el('btnParcoursGpsRead')?.addEventListener('click', () => readDevice());
        const input = el('parcoursGpsInput');
        el('btnParcoursGpsFile')?.addEventListener('click', () => input?.click());
        input?.addEventListener('change', () => {
            const file = input.files?.[0] || null;
            input.value = '';
            importFile(file);
        });
        el('btnParcoursGpsClear')?.addEventListener('click', () => clearVisits());
        el('btnParcoursGpsStop')?.addEventListener('click', () => stopSearch());
        el('btnParcoursGpsTracksOffer')?.addEventListener('click', () => {
            showOffer(0);
            deps.revealTracks?.();
        });
    }

    return {
        bind, render, importFile, reset,
        progress: () => (progress ? { ...progress } : null),
        result: () => lastResult,
        offer: () => offerCount,
    };
}
