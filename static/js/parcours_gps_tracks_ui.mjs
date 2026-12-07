// Traces du GPS Garmin branché, proposées au parcours ouvert (gps_tracks.py)
// : section « Traces GPS », bouton « Chercher sur le GPS ». Le serveur
// date chaque fichier par ses points (les noms des archives varient selon
// le modèle et le réglage d'archivage) et ne garde que ceux qui touchent
// les journées du parcours ; la page les liste, cochés s'ils sont
// nouveaux, puis les ajoute — recadrés sur le parcours — en tâche de fond.
//
// L'état du parcours ouvert arrive par `getState()` ; le module reste sans
// import de parcours_data.js.
import { showToast, t } from './notifications.js';
import { CONFIG } from './init.js';
import { FETCH_TIMEOUTS, fetchWithTimeout } from './fetch_with_timeout.mjs';
import { formatDay } from './parcours_labels.mjs';
import { minutesToTime } from './parcours_reconstruct.mjs';
import { localClock } from './parcours_tracks.mjs';

const el = (id) => document.getElementById(id);
const TASK_POLL_MS = 400;
const DAY_FORMAT = { weekday: 'short', day: 'numeric', month: 'short' };

// deps : { getState, fetchJson, reloadTracks, revealSection }
// getState() → { selectedId, utcOffset }
export function createGpsTracksUI(deps) {
    const s = () => deps.getState() || {};
    let tracks = [];          // dernière liste du serveur
    let phase = 'idle';       // idle | finding | ready | adding | done
    let busy = false;
    let taskId = null;

    // « sam. 12 juil. · 09:30 → 12:30 », en heure locale du parcours.
    function spanLabel(item) {
        const offset = Number.isFinite(s().utcOffset?.minutes) ? s().utcOffset.minutes : 0;
        const from = localClock(Date.parse(item.start) / 1000, offset);
        const to = localClock(Date.parse(item.end) / 1000, offset);
        const day = formatDay(from.date, DAY_FORMAT);
        const end = to.date === from.date ? minutesToTime(to.minutes)
            : `${formatDay(to.date, DAY_FORMAT)} ${minutesToTime(to.minutes)}`;
        return `${day} · ${minutesToTime(from.minutes)} → ${end}`;
    }

    function statusLabel(item) {
        if (item.status === 'imported') return t('déjà ajoutée');
        if (item.status === 'grown') return t('plus longue que celle déjà ajoutée');
        return '';
    }

    function setIcon(spinning) {
        const button = el('btnParcoursGpsTracksFind');
        const icon = button?.querySelector('.parcours-gps-tracks-icon');
        const spinner = button?.querySelector('.parcours-gps-tracks-spinner');
        if (icon) icon.hidden = spinning;
        if (spinner) spinner.hidden = !spinning;
        if (button) button.disabled = spinning;
        const box = el('parcoursGpsTracks');
        const boxSpinner = box?.querySelector('.parcours-gps-progress-spinner');
        const boxIcon = box?.querySelector('.parcours-gps-progress-idle');
        if (boxSpinner) boxSpinner.hidden = !spinning;
        if (boxIcon) boxIcon.hidden = spinning;
    }

    function setTitle(text) {
        const title = el('parcoursGpsTracksTitle');
        if (title) title.textContent = text || '';
    }

    function setDetail(text) {
        const detail = el('parcoursGpsTracksDetail');
        if (detail) detail.textContent = text || '';
    }

    function setBar(value) {
        const wrap = el('parcoursGpsTracksProgress');
        const bar = el('parcoursGpsTracksBar');
        if (wrap) wrap.hidden = !Number.isFinite(value);
        if (bar && Number.isFinite(value)) bar.style.width = `${Math.max(2, Math.round(value))}%`;
    }

    function checkedIds() {
        return [...(el('parcoursGpsTracksList')?.querySelectorAll('input[type=checkbox]:checked') || [])]
            .map((input) => input.value);
    }

    function syncAddButton() {
        const add = el('btnParcoursGpsTracksAdd');
        const label = el('btnParcoursGpsTracksAddLabel');
        const count = checkedIds().length;
        if (add) {
            add.hidden = !tracks.some((item) => item.status !== 'imported') || phase === 'adding';
            add.disabled = count === 0 || busy;
        }
        if (label) {
            label.textContent = count === 1 ? t('Ajouter 1 trace au parcours')
                : t('Ajouter ${n} traces au parcours', { n: count });
        }
    }

    function renderList() {
        const list = el('parcoursGpsTracksList');
        if (!list) return;
        list.replaceChildren(...tracks.map((item) => {
            const li = document.createElement('li');
            const label = document.createElement('label');
            label.className = 'parcours-gps-tracks-item mb-0';
            label.dataset.gpsTrack = item.id;
            label.dataset.status = item.status;
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.className = 'form-check-input';
            input.value = item.id;
            input.checked = item.status !== 'imported';
            input.disabled = item.status === 'imported' || busy;
            input.addEventListener('change', syncAddButton);
            const text = document.createElement('span');
            const span = document.createElement('span');
            span.className = 'fw-medium';
            span.textContent = spanLabel(item);
            const file = document.createElement('span');
            file.className = 'text-muted';
            const status = statusLabel(item);
            file.textContent = ` · ${item.file}${status ? ` · ${status}` : ''}`;
            text.append(span, file);
            label.append(input, text);
            li.append(label);
            return li;
        }));
        syncAddButton();
    }

    function show(visible) {
        const box = el('parcoursGpsTracks');
        if (box) box.hidden = !visible;
        if (!visible) phase = 'idle';
    }

    // Liste des traces du GPS pour le parcours ouvert. `quiet` : relevé de
    // fond (après la lecture des visites), sans rien afficher ici.
    async function fetchCandidates() {
        const id = s().selectedId;
        if (id == null) return null;
        const body = await deps.fetchJson(`/api/parcours/${id}/gps-tracks`);
        if (id !== s().selectedId) return null;
        return body;
    }

    async function find() {
        if (busy) return;
        busy = true;
        phase = 'finding';
        show(true);
        setIcon(true);
        setTitle(t('Recherche des traces sur le GPS…'));
        setDetail('');
        setBar(NaN);
        tracks = [];
        renderList();
        try {
            const body = await fetchCandidates();
            if (!body) return;
            tracks = Array.isArray(body.tracks) ? body.tracks : [];
            phase = 'ready';
            if (!body.devices) {
                setTitle(t('Aucun GPS Garmin détecté : branchez-le (il doit apparaître comme un lecteur), ou ajoutez la trace avec « Ajouter des traces (.gpx) ».'));
            } else if (!tracks.length) {
                setTitle(t('Aucune trace du GPS aux dates de ce parcours.'));
            } else {
                setTitle(tracks.length === 1 ? t('1 trace du GPS aux dates du parcours')
                    : t('${n} traces du GPS aux dates du parcours', { n: tracks.length }));
                setDetail(t('Seule la partie dans les journées du parcours est ajoutée.'));
            }
        } catch (error) {
            phase = 'idle';
            setTitle(error.message || t('Recherche du GPS impossible'));
        } finally {
            busy = false;
            setIcon(false);
            renderList();
        }
    }

    async function waitTask(id) {
        for (;;) {
            const response = await fetchWithTimeout(
                `${CONFIG.BASE_URL}/tasks/${encodeURIComponent(id)}?include_result=true`,
                {}, { timeoutMs: FETCH_TIMEOUTS.status, t });
            const body = await response.json().catch(() => ({}));
            if (body?.state === 'finished') return body.result || {};
            if (body?.state === 'failed') throw new Error(body.error || t('Ajout des traces impossible'));
            if (body?.state === 'running' && body.message) {
                setDetail(body.message);
                setBar(Number(body.progress));
            }
            await new Promise((resolve) => setTimeout(resolve, TASK_POLL_MS));
        }
    }

    function reportText(report) {
        const parts = [];
        if (report.added) parts.push(report.added === 1 ? t('1 trace ajoutée') : t('${n} traces ajoutées', { n: report.added }));
        if (report.replaced) parts.push(report.replaced === 1 ? t('1 trace mise à jour') : t('${n} traces mises à jour', { n: report.replaced }));
        if (report.duplicates) parts.push(report.duplicates === 1 ? t('1 déjà présente') : t('${n} déjà présentes', { n: report.duplicates }));
        const skipped = report.skipped?.length || 0;
        if (skipped) parts.push(skipped === 1 ? t('1 illisible ou hors des dates') : t('${n} illisibles ou hors des dates', { n: skipped }));
        return parts.join(', ') || t('Aucune trace ajoutée');
    }

    async function add() {
        const ids = checkedIds();
        const id = s().selectedId;
        if (busy || !ids.length || id == null) return;
        busy = true;
        phase = 'adding';
        setIcon(true);
        renderList();
        setTitle(ids.length === 1 ? t('Ajout de 1 trace du GPS…') : t('Ajout de ${n} traces du GPS…', { n: ids.length }));
        setBar(2);
        try {
            const started = await deps.fetchJson(`/api/parcours/${id}/gps-tracks`, {
                method: 'POST', body: JSON.stringify({ ids }),
            });
            taskId = started.task_id;
            const report = await waitTask(taskId);
            taskId = null;
            setBar(100);
            await deps.reloadTracks(id);
            const text = reportText(report);
            showToast(text, report.skipped?.length ? 'warning' : 'success', t('Traces du GPS'));
            busy = false;
            await find();
            phase = 'done';
            setDetail(text);
        } catch (error) {
            taskId = null;
            phase = 'ready';
            setBar(NaN);
            setTitle(error.message || t('Ajout des traces impossible'));
            showToast(error.message || t('Ajout des traces impossible'), 'warning', t('Traces du GPS'));
        } finally {
            busy = false;
            setIcon(false);
            renderList();
        }
    }

    // Après la lecture des visites (panneau GPS) : combien de traces du GPS
    // touchent ce parcours sans y être encore ? 0 sans GPS ou en cas d'échec.
    async function pendingCount() {
        try {
            const body = await fetchCandidates();
            return (body?.tracks || []).filter((item) => item.status !== 'imported').length;
        } catch (_) {
            return 0;
        }
    }

    // « Voir » depuis le panneau GPS : section Traces GPS ouverte, montrée,
    // et la liste relue.
    async function reveal() {
        deps.revealSection?.();
        await find();
    }

    function reset() {
        tracks = [];
        busy = false;
        show(false);
    }

    function bind() {
        el('btnParcoursGpsTracksFind')?.addEventListener('click', () => find());
        el('btnParcoursGpsTracksAdd')?.addEventListener('click', () => add());
        el('btnParcoursGpsTracksClose')?.addEventListener('click', () => { if (!busy) show(false); });
    }

    return {
        bind, find, add, reveal, reset, pendingCount,
        snapshot: () => ({ phase, tracks: tracks.map((item) => ({ ...item })) }),
    };
}
