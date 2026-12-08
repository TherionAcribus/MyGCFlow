// Section « Adventure Lab » de l'onglet Données › Enrichir, page Parcours.
//
// La page pose une demande de collecte limitée aux dates du parcours ouvert
// (`/api/parcours/<id>/labs/collect`) ; le favori « MyGCFlow — Lab Caches »
// la lit (`/api/labs/receive/state`), parcourt tout l'historique de
// labs.geocaching.com/logs mais n'envoie que les étapes trouvées à ces
// dates. Leur import est celui de la carte « Mes Lab Caches » (ajout et
// mise à jour, rien n'est retiré), suivi au besoin de la récupération des
// positions par lab2gpx, limitée à ces dates : sans position, une étape Lab
// n'entre pas dans le parcours. Le bouton « Placer avec lab2gpx » relance
// cette récupération pour les étapes des dates encore sans position.
//
// Module feuille : parcours_data.js lui passe de quoi recharger les étapes
// (initParcoursLabs), puis le prévient à chaque ouverture de parcours
// (refreshParcoursLabs).

import { CONFIG } from './init.js';
import { showToast, t } from './notifications.js';
import { FETCH_TIMEOUTS, fetchWithTimeout } from './fetch_with_timeout.mjs';
import { formatRange } from './parcours_labels.mjs';

// Une collecte Labs dure de quelques secondes à quelques minutes : relevé
// serré tant qu'une demande, une collecte ou une opération Labs est en cours.
const POLL_MS = 2000;
const FETCH_KEY = 'parcoursLabsFetchCoords';

let reloadParcours = async () => {};
let parcoursId = null;
let labs = null;              // dernier état de /api/parcours/<id>/labs
let pollTimer = null;
let busy = false;
let bookmarkletLoaded = false;
// Suivi d'une opération (demande posée, import, positions) : compte des
// étapes placées au départ, pour le bilan affiché à la fin.
let watch = null;             // { ready, revision, sawWork }

function el(id) {
    return document.getElementById(id);
}

function readFetchChoice() {
    try {
        return localStorage.getItem(FETCH_KEY) !== '0';
    } catch (e) {
        return true;
    }
}

function saveFetchChoice(value) {
    try {
        localStorage.setItem(FETCH_KEY, value ? '1' : '0');
    } catch (e) {
        // Stockage indisponible : la case reprend « coché » au prochain affichage.
    }
}

async function fetchJson(url, options = {}) {
    const response = await fetchWithTimeout(`${CONFIG.BASE_URL}${url}`, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    }, { timeoutMs: FETCH_TIMEOUTS.control, t });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.success === false) throw new Error(body.message || `HTTP ${response.status}`);
    return body;
}

function setStatus(text, error = false) {
    const box = el('parcoursLabsStatus');
    if (!box) return;
    box.textContent = text || '';
    box.classList.toggle('text-danger', !!error);
    box.classList.toggle('text-muted', !error);
}

function rangeText() {
    return formatRange(labs.date_start, labs.date_end);
}

function stagesText(n) {
    if (!n) return t('Aucune étape Lab');
    return n === 1 ? t('1 étape Lab') : t('${count} étapes Lab', { count: n });
}

function summaryText() {
    const range = rangeText();
    if (!labs.ready && !labs.unresolved) {
        return t('Aucune étape Lab trouvée à ces dates (${range}) dans vos Lab Caches.', { range });
    }
    const placed = labs.ready === 1
        ? t('1 étape Lab placée à ces dates (${range})', { range })
        : t('${count} étapes Lab placées à ces dates (${range})', { count: labs.ready, range });
    if (!labs.unresolved) return `${placed}.`;
    const missing = labs.unresolved === 1
        ? t('1 sans position')
        : t('${count} sans position', { count: labs.unresolved });
    return `${placed}, ${missing}.`;
}

function activityText(task) {
    const label = task.type === 'lab_fetch_coords'
        ? t('Positions des étapes Lab…')
        : t('Import des étapes Lab…');
    const message = task.message || label;
    const pct = Number(task.progress);
    return Number.isFinite(pct) && pct > 0 ? `${message} (${Math.round(pct)} %)` : message;
}

function render() {
    const card = el('parcoursLabsCard');
    if (!card) return;
    card.hidden = parcoursId == null || !labs;
    if (card.hidden) {
        syncPolling();
        return;
    }
    const request = labs.request;
    const task = labs.active_task;
    const collecting = request ? labs.collection_in_progress : null;
    const summary = el('parcoursLabsSummary');
    if (summary) summary.textContent = summaryText();
    // Résumé lisible section repliée ; une demande ou une opération en
    // cours ouvrent la section — il y a quelque chose à suivre.
    const hint = el('parcoursLabsHint');
    if (hint) {
        hint.textContent = request ? t('Collecte prête : cliquez le favori')
            : task ? t('Import en cours…')
                : stagesText(labs.ready);
    }
    if (request || task) card.open = true;
    const excluded = el('parcoursLabsExcluded');
    if (excluded) excluded.hidden = labs.include_labs !== false;
    const choose = el('parcoursLabsChoose');
    if (choose) choose.hidden = !!request;
    const other = el('parcoursLabsOther');
    if (other) {
        other.hidden = !labs.otherRequest;
        other.textContent = labs.otherRequest
            ? t('Une demande attend déjà pour « ${label} » : elle sera remplacée.', { label: labs.otherRequest })
            : '';
    }
    const prepare = el('btnParcoursLabsPrepare');
    if (prepare) prepare.disabled = busy || !!task;
    const ready = el('parcoursLabsReady');
    if (ready) ready.hidden = !request;
    if (request) {
        const text = el('parcoursLabsReadyText');
        if (text) {
            text.textContent = request.fetch_coords
                ? t('Collecte prête pour les étapes trouvées à ces dates (${range}), placées ensuite par lab2gpx.', { range: rangeText() })
                : t('Collecte prête pour les étapes trouvées à ces dates (${range}).', { range: rangeText() });
        }
        loadBookmarklet();
    }
    const progressBox = el('parcoursLabsProgress');
    if (progressBox) {
        progressBox.hidden = !collecting;
        progressBox.textContent = collecting
            ? t('Collecte en cours — ${adv} Adventures parcourues, ${disc} étapes retenues…',
                { adv: collecting.adventures || 0, disc: collecting.stages || 0 })
            : '';
    }
    const cancel = el('btnParcoursLabsCancel');
    if (cancel) cancel.disabled = busy;
    const activity = el('parcoursLabsActivity');
    if (activity) activity.hidden = !task;
    const activityLabel = el('parcoursLabsActivityText');
    if (activityLabel) activityLabel.textContent = task ? activityText(task) : '';
    // Positions encore demandables pour ces dates (hors échecs récents de
    // lab2gpx, comme la carte « Mes Lab Caches »).
    const fetchRow = el('parcoursLabsFetchRow');
    const canFetch = !request && !task && labs.fetchable > 0;
    if (fetchRow) fetchRow.hidden = !canFetch;
    if (canFetch) {
        const text = el('parcoursLabsFetchText');
        if (text) {
            text.textContent = labs.unresolved === 1
                ? t('1 étape de ces dates attend sa position.')
                : t('${count} étapes de ces dates attendent leur position.', { count: labs.unresolved });
        }
        const button = el('btnParcoursLabsFetch');
        if (button) button.disabled = busy;
    }
    syncPolling();
}

// Le favori se glisse dans la barre : chargé une fois, à la première
// demande affichée (la route crée le jeton s'il n'existe pas encore).
async function loadBookmarklet() {
    if (bookmarkletLoaded) return;
    bookmarkletLoaded = true;
    const link = el('parcoursLabsBookmarklet');
    const label = el('parcoursLabsBookmarkletLabel');
    try {
        const body = await fetchJson('/api/labs/bookmarklet');
        if (!body.bookmarklet || !link) throw new Error('indisponible');
        link.href = body.bookmarklet;
        link.draggable = true;
        link.removeAttribute('aria-disabled');
        link.removeAttribute('tabindex');
        // Un clic depuis l'application ne ferait rien : il se glisse.
        link.addEventListener('click', (event) => event.preventDefault());
        if (label) label.textContent = t('MyGCFlow — Lab Caches');
    } catch (error) {
        console.warn('[PARCOURS] Favori Labs indisponible :', error);
        bookmarkletLoaded = false;
        if (label) label.textContent = t('Favori indisponible');
    }
}

function waiting() {
    return !!(labs && (labs.request || labs.active_task || labs.collection_in_progress));
}

function syncPolling() {
    const watching = parcoursId != null && (waiting() || !!watch);
    if (watching && !pollTimer) {
        pollTimer = setInterval(() => {
            if (!busy) refreshState();
        }, POLL_MS);
    } else if (!watching && pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}

function startWatch() {
    if (!watch && labs) watch = { ready: labs.ready, revision: labs.revision, sawWork: false };
}

// Fin d'une opération suivie : bilan, et étapes rechargées si la collection
// a bougé (nouvelles étapes, positions trouvées).
async function finishWatch() {
    const started = watch;
    watch = null;
    const changed = labs.revision !== started.revision;
    if (!changed && !started.sawWork) return;
    const added = Math.max(0, labs.ready - started.ready);
    let text = added
        ? (added === 1
            ? t('1 étape Lab ajoutée au parcours.')
            : t('${count} étapes Lab ajoutées au parcours.', { count: added }))
        : t('Aucune nouvelle étape Lab placée à ces dates.');
    if (labs.unresolved) {
        text = `${text} ${labs.unresolved === 1
            ? t('1 étape reste sans position.')
            : t('${count} étapes restent sans position.', { count: labs.unresolved })}`;
    }
    setStatus(text);
    showToast(text, added ? 'success' : 'info', t('Adventure Lab'));
    if (changed) await reloadParcours();
}

async function refreshState() {
    const id = parcoursId;
    if (id == null) return;
    let body;
    try {
        body = await fetchJson(`/api/parcours/${id}/labs`);
    } catch (error) {
        if (id !== parcoursId) return;
        console.warn('[PARCOURS] État des Labs indisponible :', error);
        return;
    }
    if (id !== parcoursId) return;
    labs = body;
    // Une opération lancée ailleurs (carte « Mes Lab Caches », favori
    // cliqué sans demande) est suivie aussi : le parcours en profite.
    if (waiting()) startWatch();
    if (watch && (labs.active_task || labs.revision !== watch.revision)) watch.sawWork = true;
    if (watch && !waiting()) await finishWatch();
    if (id !== parcoursId) return;
    render();
}

async function onPrepare() {
    if (busy || parcoursId == null) return;
    const fetchCoords = !!el('parcoursLabsFetchCoords')?.checked;
    busy = true;
    setStatus('');
    render();
    try {
        labs = await fetchJson(`/api/parcours/${parcoursId}/labs/collect`, {
            method: 'POST', body: JSON.stringify({ fetch_coords: fetchCoords }),
        });
        startWatch();
    } catch (error) {
        setStatus(error.message, true);
    } finally {
        busy = false;
        render();
    }
}

async function onCancel() {
    if (busy || parcoursId == null) return;
    busy = true;
    render();
    try {
        labs = await fetchJson(`/api/parcours/${parcoursId}/labs/collect`, { method: 'DELETE' });
        // Rien n'est arrivé : pas de bilan.
        if (!waiting()) watch = null;
    } catch (error) {
        setStatus(error.message, true);
    } finally {
        busy = false;
        render();
    }
}

async function onFetch() {
    if (busy || parcoursId == null || !labs) return;
    busy = true;
    setStatus('');
    render();
    try {
        startWatch();
        await fetchJson('/api/labs/fetch-coordinates', {
            method: 'POST',
            body: JSON.stringify({ date_start: labs.date_start, date_end: labs.date_end }),
        });
        watch.sawWork = true;
    } catch (error) {
        watch = null;
        setStatus(error.message, true);
    } finally {
        busy = false;
    }
    await refreshState();
}

export function initParcoursLabs({ reload }) {
    reloadParcours = reload;
    el('btnParcoursLabsPrepare')?.addEventListener('click', onPrepare);
    el('btnParcoursLabsCancel')?.addEventListener('click', onCancel);
    el('btnParcoursLabsFetch')?.addEventListener('click', onFetch);
    const fetchCoords = el('parcoursLabsFetchCoords');
    if (fetchCoords) {
        fetchCoords.checked = readFetchChoice();
        fetchCoords.addEventListener('change', () => saveFetchChoice(fetchCoords.checked));
    }
}

// Parcours ouvert (ou aucun) : Labs de ses dates et demande éventuelle.
export async function refreshParcoursLabs(id) {
    if (id !== parcoursId) {
        watch = null;
        setStatus('');
    }
    parcoursId = id ?? null;
    if (parcoursId == null) {
        labs = null;
        render();
        return;
    }
    await refreshState();
}

// Relevé pour les tests e2e.
export function parcoursLabsSnapshot() {
    return {
        parcoursId,
        labs,
        watching: !!watch,
        polling: !!pollTimer,
    };
}
