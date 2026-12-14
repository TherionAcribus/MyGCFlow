// Interface « Mes Lab Caches » (onglet Données, mode Normal).
//
// La carte montre l'essentiel : l'état de la collection, le parcours en un
// clic (favori « MyGCFlow — Lab Caches ») et, pendant toute opération, un
// bloc d'activité qui nomme l'étape en cours. Le reste — import de fichiers
// avec aperçu, réglage du placement automatique, export — vit dans « Options
// avancées ». Complétion des étapes sans position/date et suppression
// gardent leurs boutons.
// Les éléments n'existent que sur la page principale : toutes les
// fonctions se replient en no-op en mode Évolution.

import * as pkg from './index.js';
import { CONFIG } from './init.js';
import {
    showSuccess, showError, showWarning, showInfo, t,
    showLoadingToast, updateToastMessage, updateToastProgress, setIndeterminateProgress, hideToast,
} from './notifications.js';
import { showBsModal, hideBsModal } from './ui_bootstrap.js';
import { saveSettingsPatch } from './settings_api.mjs';
import { countLabel, syncGuideToggle } from './utils.js';

// Adventures (groupes d'étapes en attente) par page de la modale.
const PENDING_PAGE_SIZE = 20;

let elementsBound = false;
let labsFileInput = null;
let importToken = null;        // jeton opaque retourné par /import/preview
let previewConflicts = [];     // conflits tranchables de l'aperçu affiché
let pendingOffset = 0;
let pendingGroupTotal = 0;     // Adventures ayant des étapes en attente
let pendingLoadSeq = 0;        // une réponse ancienne ne doit pas écraser une plus récente
let fetchableAdventures = 0;   // Adventures qu'une récupération peut encore servir
let pendingDirty = false;      // une correction a été enregistrée → recharger
let guideOpen = false;         // parcours du favori rouvert via « Afficher le favori et les instructions »
// Dernier statut appliqué : la révision de la collection (absente → 0) change
// à TOUTE mutation — titre, image, date ou coordonnée corrigée — même quand
// total/ready restent identiques.
let knownLabsStatus = { revision: 0, total: 0, ready: 0 };
let statusSeen = false;          // le premier relevé pose la base de comparaison
let statusRequestPromise = null; // requête /api/labs/status en vol (partagée)
let statusRequestDetectOutside = false; // la requête en vol détecte-t-elle l'externe ?
let statusRequestSeq = 0;        // jeton croissant des requêtes lancées
let watchingTaskId = null;     // tâche serveur suivie par le bloc d'activité
let activityToast = null;      // relais de l'activité quand l'onglet Données est masqué
let sequenceReport = null;     // { importMsg, fetch, sourceSwitched } — bilan unique en fin de séquence

// Relevé périodique du statut : un import lancé par le favori démarre hors de
// cette page, et l'onglet peut rester affiché sans jamais reprendre le focus.
// Cadence adaptative — dense juste après un retour de focus ou une mutation
// (le moment où une activité externe est probable), puis espacée ; suspendue
// quand l'onglet navigateur est masqué. Jamais pendant une animation ou une
// capture (checkOutside le verrouille déjà).
const STATUS_POLL_FAST_MS = 4000;    // fenêtre dense : 30 s après focus/import
const STATUS_POLL_SLOW_MS = 15000;   // régime de croisière
const STATUS_POLL_FAST_WINDOW_MS = 30000;
let statusPollTimer = null;
let statusPollUntil = 0;   // fin de la fenêtre dense
let bumpStatusPoll = () => {};  // défini par initLabsUI (horloge partagée)
// ETag du dernier statut connu : renvoyé en If-None-Match — le serveur
// répond 304 quand la révision n'a pas bougé, zéro recalcul côté client.
let statusETag = null;
// Suivi d'une tâche serveur pendant une animation ou une capture : plus espacé.
const TASK_POLL_BUSY_MS = 2000;
// Attente du repos de la carte avant d'y appliquer un changement Labs.
const IDLE_CHECK_MS = 1000;

let deferredMapUpdate = null;  // { source } en attente du repos de la carte
let idleWaitTimer = null;

function el(id) { return document.getElementById(id); }

// Animation en lecture ou en pause, ou capture vidéo : la carte n'affiche
// qu'une partie des points et ne doit être ni vidée ni refiltrée.
function mapBusy() {
    return !!(pkg.isAnimationInProgress?.() || pkg.isRecordingActive?.());
}

export function initLabsUI() {
    if (elementsBound) return;
    labsFileInput = el('labs-file-input');
    if (!labsFileInput) return;   // page sans carte Labs (Évolution)
    elementsBound = true;

    el('labs-file-btn')?.addEventListener('click', () => labsFileInput.click());
    labsFileInput.addEventListener('change', onLabsFilesChosen);
    el('labs-help-btn')?.addEventListener('click', () => showBsModal(el('labsHelpModal')));
    el('labsPreviewConfirmBtn')?.addEventListener('click', onPreviewConfirm);
    el('labsPendingBtn')?.addEventListener('click', openPendingModal);
    el('labsPendingPrev')?.addEventListener('click', () => loadPendingPage(pendingOffset - PENDING_PAGE_SIZE));
    el('labsPendingNext')?.addEventListener('click', () => loadPendingPage(pendingOffset + PENDING_PAGE_SIZE));
    el('clearLabsBtn')?.addEventListener('click', onClearLabs);
    el('labsExportBtn')?.addEventListener('click', onExportLabs);
    el('labsAutoFetch')?.addEventListener('change', onAutoFetchToggle);
    el('labsFetchBtn')?.addEventListener('click', onFetchNow);
    el('labsRetryFetchBtn')?.addEventListener('click', onFetchNow);
    el('labsUpdateBtn')?.addEventListener('click', () => {
        if (guideOpen) {
            guideOpen = false;
            renderGuide();
        } else {
            revealGuide();
        }
    });

    // Le favori « MyGCFlow — Lab Caches » est fait pour être glissé dans la
    // barre de favoris : un clic dessus depuis l'app serait un no-op. Tant
    // que le lien réel n'est pas chargé il est inerte (aria-disabled, non
    // glissable, hors tabulation) ; en échec, l'import de fichiers prend le
    // relais. « Copier le lien » rend le parcours possible au clavier.
    const bm = el('labsBookmarkletLink');
    if (bm) {
        bm.addEventListener('click', (e) => {
            e.preventDefault();
            if (bm.getAttribute('aria-disabled') === 'true') return;
            showInfo(
                t('Glissez ce bouton dans la barre de favoris de votre navigateur, puis cliquez-le depuis la page de vos logs Adventure Lab.'),
                t('MyGCFlow — Lab Caches'));
        });
        loadBookmarklet(bm);
    }
    el('labsCopyLinkBtn')?.addEventListener('click', onCopyBookmarklet);
    el('labsBookmarkletFallbackBtn')?.addEventListener('click', () => labsFileInput.click());
    el('labs-file-btn-guide')?.addEventListener('click', () => labsFileInput.click());
    el('labsRegenTokenBtn')?.addEventListener('click', onRegenBookmarkletToken);
    loadAutoFetchSetting();

    // Recharger la carte si des coordonnées ont été corrigées dans la modale.
    el('labsPendingModal')?.addEventListener('hidden.bs.modal', () => {
        if (!pendingDirty) return;
        pendingDirty = false;
        updateMapAfterLabsChange();
    });

    // Un import peut démarrer hors de cet onglet (favori
    // « MyGCFlow — Lab Caches » → /api/labs/receive) : le statut expose la tâche active et
    // le bloc d'activité prend le relais — sinon le favori importerait en
    // silence. Relevé au retour sur la fenêtre ou sur l'onglet Données, et
    // périodiquement tant que celui-ci est affiché. Rien pendant une
    // opération de cette page (elle suit déjà sa tâche : un second suivi
    // doublerait bilans et rechargements) ni pendant une animation ou une
    // capture.
    const checkOutside = () => {
        if (document.hidden || watchingTaskId || activityRunning() || mapBusy()) return;
        refreshLabsStatus({ detectOutside: true });
    };
    // Relevé chaîné (setTimeout replanifié, jamais setInterval) : le délai
    // se recalcule à chaque tick — fenêtre dense après focus/import, puis
    // croisière ; rien ne part quand l'onglet navigateur est masqué.
    const scheduleStatusPoll = () => {
        if (statusPollTimer) return;
        const delay = Date.now() < statusPollUntil
            ? STATUS_POLL_FAST_MS : STATUS_POLL_SLOW_MS;
        statusPollTimer = setTimeout(() => {
            statusPollTimer = null;
            if (el('data')?.classList.contains('active')) checkOutside();
            scheduleStatusPoll();
        }, delay);
    };
    const suspendStatusPoll = () => {
        if (statusPollTimer) { clearTimeout(statusPollTimer); statusPollTimer = null; }
    };
    bumpStatusPoll = () => {
        statusPollUntil = Date.now() + STATUS_POLL_FAST_WINDOW_MS;
        // Un relevé espacé armé est avancé dans la fenêtre dense.
        suspendStatusPoll();
        scheduleStatusPoll();
    };
    window.addEventListener('focus', () => { checkOutside(); bumpStatusPoll(); });
    document.addEventListener('visibilitychange', () => {
        checkOutside();
        if (document.hidden) suspendStatusPoll();
        else bumpStatusPoll();
    });
    const dataTabLink = document.querySelector('a[href="#data"]');
    // Quitter l'onglet Données pendant une séquence : l'activité se transforme
    // en un toast global unique ; y revenir rend la main au bloc de la carte.
    dataTabLink?.addEventListener('shown.bs.tab', () => { syncActivityToast(); checkOutside(); });
    dataTabLink?.addEventListener('hidden.bs.tab', () => syncActivityToast());
    // Une modale ouverte (aperçu, étapes en attente…) prend le pas : le toast
    // d'activité, persistant, ne doit pas la masquer durablement — il
    // réapparaît à sa fermeture si l'activité continue hors onglet.
    document.addEventListener('shown.bs.modal', () => syncActivityToast());
    document.addEventListener('hidden.bs.modal', () => syncActivityToast());
    el('labsActivityCancelBtn')?.addEventListener('click', onCancelActivity);
    bumpStatusPoll();       // démarrage = fenêtre dense

    refreshLabsStatus();
}

// ---------------------------------------------------------------- statut

// Relit le statut serveur et l'affiche. `detectOutside` : relevé de
// surveillance — si la collection a bougé sans tâche en cours ni action de
// cette page (import du favori déjà terminé), la carte est rechargée.
// Une seule requête en vol : focus, visibilitychange et le relevé périodique
// peuvent se chevaucher — les appelants passifs partagent la promesse en
// cours ; `fresh` (fin d'une action de cette page) enchaîne une relecture
// après celle en vol, pour garantir des données postérieures à la mutation.
// Jamais deux requêtes parallèles : les réponses ne peuvent plus revenir
// dans le désordre — `statusRequestSeq` verrouille le cas où une promesse
// orpheline se résoudrait quand même après une relecture plus récente.
export function refreshLabsStatus({ detectOutside = false, fresh = false } = {}) {
    const statusEl = el('labsStatus');
    if (!statusEl) return Promise.resolve(null);
    if (statusRequestPromise) {
        // Enchaîner — jamais en parallèle — quand l'appelant attend un
        // traitement que la requête en vol ne fera pas : relevé postérieur
        // à sa propre mutation (`fresh`), ou détection externe alors que la
        // requête en vol est passive.
        if (fresh || (detectOutside && !statusRequestDetectOutside)) {
            return statusRequestPromise.then(() => refreshLabsStatus({ detectOutside, fresh }));
        }
        return statusRequestPromise.then(() => null);
    }
    statusRequestDetectOutside = detectOutside;
    const seq = ++statusRequestSeq;
    statusRequestPromise = (async () => {
        try {
            const r = await fetch(`${CONFIG.BASE_URL}/api/labs/status`, {
                headers: statusETag ? { 'If-None-Match': statusETag } : {},
            });
            // Révision inchangée : rien à recalculer ni à recharger.
            if (r.status === 304) return null;
            const data = await r.json();
            // Une relecture plus récente a été demandée entre-temps : cette
            // réponse, potentiellement plus ancienne, ne rétablit rien.
            if (seq !== statusRequestSeq) return null;
            if (!data.success) throw new Error(data.message || 'statut indisponible');
            statusETag = r.headers.get('etag') || statusETag;
            const total = data.total || 0;
            const ready = data.ready || 0;
            // Collection absente → révision 0 : sa suppression est vue comme
            // une mutation (révision positive → 0).
            const revision = Number(data.collection?.revision) || 0;
            const prev = knownLabsStatus;
            const moved = statusSeen
                && (revision !== prev.revision
                    || total !== prev.total || ready !== prev.ready);
            // Compteurs « avant » de la mutation détectée : la suggestion de
            // source en a besoin pour ne basculer que sur un premier affichage.
            const prevReady = prev.ready;
            knownLabsStatus = { revision, total, ready };
            statusSeen = true;
            renderLabsStatus(data);
            if (data.active_task) {
                watchActiveTask(data.active_task);
            } else if (detectOutside && moved && !watchingTaskId) {
                // Le toast « mis à jour » n'est émis qu'après le rechargement
                // (finishSequence) : jamais avant, jamais doublé.
                await updateMapAfterLabsChange('suggest',
                    { readyBefore: prevReady, notifyExternal: true });
            }
            return data;
        } catch (e) {
            console.warn('[LABS] statut indisponible:', e);
            statusEl.textContent = t('Statut indisponible');
            return null;
        } finally {
            statusRequestPromise = null;
            statusRequestDetectOutside = false;
        }
    })();
    return statusRequestPromise;
}

function renderLabsStatus(st) {
    const statusEl = el('labsStatus');
    const pendingAlert = el('labsPendingAlert');
    const pendingText = el('labsPendingText');
    const total = st?.total || 0;
    const ready = st?.ready || 0;
    const unresolved = st?.unresolved || 0;
    fetchableAdventures = st?.fetchable_adventures || 0;
    // Proposer la récupération seulement si elle peut encore aboutir : quand
    // il ne reste que des étapes déjà tentées sans résultat, le bouton
    // inviterait à cliquer sans fin pour rien.
    const canFetch = fetchableAdventures > 0;

    if (statusEl) {
        if (total === 0) {
            statusEl.textContent = t('Aucun Lab Cache importé');
        } else if (ready === 0) {
            // Tout est en attente : le statut le dit en clair — l'alerte
            // « à compléter » porte les deux issues (récupération, saisie).
            // Libellés hors template literal pour l'extracteur Babel.
            const importedLabel = countLabel(total, t('étape importée'), t('étapes importées'));
            const noneReadyLabel = t('aucune encore prête');
            statusEl.textContent = `${importedLabel} — ${noneReadyLabel}`;
        } else {
            // Libellés résolus hors template literal pour l'extracteur Babel.
            const stepLabel = total > 1 ? t('étapes') : t('étape');
            const readyLabel = t('sur la carte');
            const pendingLabel = t('à compléter');
            const parts = [`${total} ${stepLabel}`, `${ready} ${readyLabel}`];
            if (unresolved > 0) parts.push(`${unresolved} ${pendingLabel}`);
            statusEl.textContent = parts.join(' · ');
        }
    }
    if (pendingAlert && pendingText) {
        // Pendant une opération, le bloc d'activité dit déjà ce qui se
        // passe : pas d'appel à l'action concurrent.
        pendingAlert.classList.toggle('d-none', unresolved === 0 || activityRunning());
        if (unresolved > 0) {
            pendingText.textContent = canFetch
                ? (unresolved === 1
                    ? t("Une étape n'est pas encore sur la carte : position ou date manquante.")
                    : t('${count} étapes ne sont pas encore sur la carte : position ou date manquante.', { count: unresolved }))
                : (unresolved === 1
                    ? t("Une étape n'a pas pu être placée automatiquement : sa position est introuvable. Vous pouvez la compléter à la main.")
                    : t("${count} étapes n'ont pas pu être placées automatiquement : leur position est introuvable. Vous pouvez les compléter à la main.", { count: unresolved }));
        }
    }
    // Collecte du favori en cours sur labs.geocaching.com : bloc dédié,
    // jamais #labsActivity — activityRunning() couperait le relevé externe
    // (checkOutside) qui alimente justement ces compteurs.
    const collectBox = el('labsCollectProgress');
    if (collectBox) {
        const collecting = st?.collection_in_progress;
        collectBox.hidden = !collecting;
        if (collecting) {
            const textEl = el('labsCollectProgressText');
            if (textEl) {
                textEl.textContent = t(
                    'Collecte en cours — ${adv} Adventures, ${disc} étapes reçues…',
                    { adv: collecting.adventures || 0, disc: collecting.stages || 0 });
            }
        }
    }
    const fetchBtn = el('labsFetchBtn');
    if (fetchBtn) fetchBtn.style.display = canFetch ? '' : 'none';
    const retryBtn = el('labsRetryFetchBtn');
    if (retryBtn) retryBtn.style.display = (unresolved > 0 && !canFetch) ? '' : 'none';
    // Instructions, export et suppression (fin des « Options avancées ») :
    // rien à exporter ni à supprimer sans Labs, et le guide est alors déplié.
    const dataActions = el('labsDataActions');
    if (dataActions) dataActions.hidden = total === 0;
    // Pastille du sous-onglet « Sources » : des étapes à compléter ou une
    // opération en cours demandent l'attention même pane Filtres ouvert.
    pkg.setDataSourcesDot?.('labs',
        unresolved > 0 || !!st?.active_task || !!st?.collection_in_progress);
    renderGuide();
}

// Le parcours du favori s'affiche d'office tant que rien n'est importé ;
// ensuite il se replie derrière « Afficher le favori et les instructions »
// (options avancées) — c'est là qu'on réinstalle un favori supprimé.
function renderGuide() {
    const guide = el('labsGuide');
    if (!guide) return;
    const empty = knownLabsStatus.total === 0;
    guide.hidden = !(empty || guideOpen);
    syncGuideToggle(el('labsUpdateBtn'), !guide.hidden);
}

// Ouvre le parcours du favori et l'amène à l'écran : le bouton qui
// l'ouvre vit plus bas, dans les options avancées.
function revealGuide() {
    guideOpen = true;
    renderGuide();
    el('labsGuide')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ---------------------------------------------------------------- activité
//
// Un seul endroit dit qu'un travail est en cours : le bloc #labsActivity de
// la carte. Quand l'onglet Données n'est pas affiché, le bloc est invisible :
// l'activité est alors transformée en UN toast global (jamais empilé, jamais
// doublé avec le bloc — onglet Données visible = bloc seul, autre onglet =
// toast seul). Titre = étape en clair ; détail = message de progression du
// serveur.

let lastActivity = null;    // { title, detail, pct } — re-servi au toast hors onglet
let activityCancelTaskId = null; // tâche annulable en cours (lab_fetch_coords)

// Le bouton « Annuler » du bloc n'existe que pour la récupération des
// coordonnées — un commit d'import atomique ne peut pas être interrompu
// proprement. L'arrêt est coopératif : la tâche finit son lot en cours.
function setActivityCancellable(taskId) {
    activityCancelTaskId = taskId || null;
    const btn = el('labsActivityCancelBtn');
    if (!btn) return;
    btn.hidden = !activityCancelTaskId;
    btn.disabled = false;
}

async function onCancelActivity() {
    const taskId = activityCancelTaskId;
    if (!taskId) return;
    const btn = el('labsActivityCancelBtn');
    if (btn) btn.disabled = true;
    try {
        await fetch(`${CONFIG.BASE_URL}/tasks/${encodeURIComponent(taskId)}/cancel`,
            { method: 'POST' });
        // Le suivi continue jusqu'au bilan : la tâche rend la main au
        // prochain lot et conserve ce qui est déjà enregistré.
        showActivity(lastActivity?.title || t('Placement de vos étapes sur la carte…'),
            { pct: lastActivity?.pct ?? null, detail: t('Annulation en cours…') });
    } catch (_) {
        if (btn) btn.disabled = false;
    }
}

function activityRunning() {
    const box = el('labsActivity');
    return !!box && !box.hidden;
}

function dataTabVisible() {
    if (!el('data')?.classList.contains('active')) return false;
    // La note vit dans le pane « Sources » : fermé (« Filtres & affichage »
    // affiché), elle ne se verrait pas — toast à la place. Tolérant quand
    // le pane n'existe pas (page Évolution, sans sous-onglets).
    const pane = el('dataSourcesPane');
    if (pane && !pane.classList.contains('active') && !pane.classList.contains('show')) return false;
    return true;
}

// Bilan de fin d'opération de la carte « Mes Lab Caches » : quand l'onglet
// Données est affiché, un toast se poserait SUR le panneau en cours de
// lecture — le bilan s'écrit alors dans #labsReportNote (sous #labsStatus,
// zone réservée aux relevés périodiques) et AUCUN toast n'est émis. Onglet
// masqué → toast comme avant. `warning` bascule la note en text-warning
// (succès sinon ; une info rejoint le succès). Les erreurs ne passent
// jamais par ici : elles restent des toasts.
function emitLabsReport(message, { warning = false, info = false, title = t('Lab Caches') } = {}) {
    const note = el('labsReportNote');
    if (note && dataTabVisible()) {
        note.textContent = message;
        note.classList.toggle('text-success', !warning);
        note.classList.toggle('text-warning', warning);
        note.hidden = false;
        return;
    }
    (warning ? showWarning : info ? showInfo : showSuccess)(message, title);
}

// La note persiste (bilan, pas statut) mais s'efface au démarrage d'une
// nouvelle opération de la carte — c'est-à-dire dès que le bloc d'activité
// s'affiche (showActivity).
function hideLabsReportNote() {
    const note = el('labsReportNote');
    if (note) { note.textContent = ''; note.hidden = true; }
}

// Le toast d'activité n'existe que quand le bloc de la carte n'est pas
// visible ; il disparaît au retour sur l'onglet Données et au rechargement
// (l'indicateur générique « Affichage des points » prend le relais).
function syncActivityToast() {
    try {
        // Modale ouverte : pas de toast persistant — il la recouvrirait
        // durablement (la fermeture réévalue et le recrée au besoin).
        const modalOpen = !!document.querySelector('.modal.show, .modal.showing');
        if (!activityRunning() || dataTabVisible() || modalOpen) {
            if (activityToast) { hideToast(activityToast); activityToast = null; }
            return;
        }
        const { title, detail = '', pct = null } = lastActivity || {};
        if (!title) return;
        if (!activityToast) activityToast = showLoadingToast(title, t('Lab Caches'));
        else updateToastMessage(activityToast, detail ? `${title} ${detail}` : title);
        if (typeof pct === 'number' && pct > 0) updateToastProgress(activityToast, pct);
        else setIndeterminateProgress(activityToast);
    } catch (_) { /* le bloc de la carte suffit */ }
}

function showActivity(title, { pct = null, detail = '' } = {}) {
    lastActivity = { title, detail, pct };
    // Nouvelle opération : le bilan précédent est périmé — la note
    // s'efface avec l'apparition de l'indicateur d'activité.
    hideLabsReportNote();
    const box = el('labsActivity');
    if (box) {
        box.hidden = false;
        const titleEl = box.querySelector('.labs-activity-title');
        const detailEl = box.querySelector('.labs-activity-detail');
        const bar = box.querySelector('.labs-activity-bar');
        if (titleEl) titleEl.textContent = title;
        if (detailEl) detailEl.textContent = detail || '';
        if (bar) {
            const known = typeof pct === 'number' && isFinite(pct) && pct > 0;
            const value = known ? Math.min(100, Math.max(0, pct)) : 0;
            bar.classList.toggle('progress-bar-indeterminate', !known);
            bar.style.width = known ? `${value}%` : '100%';
            bar.setAttribute('aria-valuenow', String(value));
        }
    }
    el('labsPendingAlert')?.classList.add('d-none');
    for (const id of ['labs-file-btn', 'labsFetchBtn', 'labsRetryFetchBtn']) {
        const btn = el(id);
        if (btn) btn.disabled = true;
    }
    syncActivityToast();
}

function hideActivity() {
    lastActivity = null;
    setActivityCancellable(null);
    const box = el('labsActivity');
    if (box) box.hidden = true;
    for (const id of ['labs-file-btn', 'labsFetchBtn', 'labsRetryFetchBtn']) {
        const btn = el(id);
        if (btn) btn.disabled = false;
    }
    try { if (activityToast) hideToast(activityToast); } catch (_) {}
    activityToast = null;
}

// Tâche Labs trouvée en cours au relevé du statut (lancée par le favori ou
// par un autre onglet) : même suivi que si cette page l'avait démarrée.
function watchActiveTask(active) {
    if (!active || !active.task_id || watchingTaskId) return;
    if (active.type === 'lab_fetch_coords') followFetch(active.task_id);
    else followImport(active.task_id);
}

// ---------------------------------------------------------------- import

function onLabsFilesChosen() {
    const files = Array.from(labsFileInput?.files || []);
    labsFileInput.value = '';   // même fichier re-sélectionnable
    return importLabFiles(files);
}

// Aperçu puis import d'un lot de fichiers Lab Caches. Point d'entrée commun
// au bouton « Importer des fichiers… » et au glisser-déposer sur la fenêtre
// (bdd.js y route les fichiers Labs reconnus). No-op sur une page sans carte
// Labs (Évolution).
export async function importLabFiles(files) {
    files = Array.from(files || []);
    if (!files.length || !el('labsPreviewModal')) return;

    showActivity(t('Analyse de vos fichiers…'));
    try {
        const fd = new FormData();
        files.forEach(f => fd.append('files', f));
        const resp = await fetch(`${CONFIG.BASE_URL}/api/labs/import/preview`, { method: 'POST', body: fd });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.success) {
            throw new Error(previewErrorMessage(data));
        }
        importToken = data.import_token;
        renderPreviewModal(data);
        showBsModal(el('labsPreviewModal'));
    } catch (e) {
        showError(e.message || t("Erreur lors de l'analyse"), t('Import Lab Caches'));
    } finally {
        hideActivity();
        refreshLabsStatus();
    }
}

// Message d'échec complet de l'aperçu (ex. aucun fichier exploitable) :
// chaque erreur est attribuée à son fichier, pas seulement résumée.
const PREVIEW_ERRORS_SHOWN = 3;
function previewErrorMessage(data) {
    const base = data?.message || t('Import impossible');
    const errors = (data?.files || [])
        .filter(rep => rep.status === 'error' && rep.error)
        .map(rep => `${rep.name} : ${rep.error}`);
    if (!errors.length) return base;
    const shown = errors.slice(0, PREVIEW_ERRORS_SHOWN);
    if (errors.length > shown.length) {
        shown.push(moreLabel(errors.length - shown.length));
    }
    return `${base} — ${shown.join(' ; ')}`;
}

// « … et N autres » — ligne de troncature partagée par les listes bornées.
function moreLabel(n) {
    return n === 1 ? t('… et 1 autre') : t('… et ${n} autres', { n });
}

function fmtLabel(format) {
    return format === 'mygcflow-lab-finds' ? t('historique')
        : format === 'lab2gpx-gpx' ? t('coordonnées')
        : format || '?';
}

// Diff technique de l'aperçu, en mots utilisateur : aucun compteur interne
// (resolved, ignored, unchanged…) ne s'affiche tel quel — « ignoré » devient
// la raison réelle (« waypoint sans découverte correspondante »).
// `format` précise le nombril (découverte vs étape/waypoint) ; absent, les
// libellés restent génériques pour le total du lot.
function summaryBits(summary, format = null) {
    if (!summary) return [];
    const history = format === 'mygcflow-lab-finds';
    const gpx = format === 'lab2gpx-gpx';
    const bits = [];
    const push = (n, singular, plural) => { if (n) bits.push(countLabel(n, singular, plural)); };
    push(summary.added, t('nouvelle découverte'), t('nouvelles découvertes'));
    push(summary.resolved, t('étape associée'), t('étapes associées'));
    push(summary.updated,
        history ? t('découverte mise à jour') : gpx ? t('étape mise à jour') : t('élément mis à jour'),
        history ? t('découvertes mises à jour') : gpx ? t('étapes mises à jour') : t('éléments mis à jour'));
    push(summary.ignored,
        t('waypoint sans découverte correspondante'),
        t('waypoints sans découverte correspondante'));
    push(summary.rejected,
        gpx ? t('waypoint illisible') : t('ligne illisible'),
        gpx ? t('waypoints illisibles') : t('lignes illisibles'));
    push(summary.conflicts, t('conflit à trancher'), t('conflits à trancher'));
    push(summary.unchanged,
        history ? t('découverte déjà connue') : gpx ? t('étape déjà positionnée') : t('élément déjà à jour'),
        history ? t('découvertes déjà connues') : gpx ? t('étapes déjà positionnées') : t('éléments déjà à jour'));
    return bits;
}

function renderPreviewModal(data) {
    const filesEl = el('labsPreviewFiles');
    const summaryEl = el('labsPreviewSummary');
    const projectedEl = el('labsPreviewProjected');
    const detailsEl = el('labsPreviewDetails');
    const confirmBtn = el('labsPreviewConfirmBtn');
    if (!filesEl) return;

    // Le résumé parle résultat, pas mécanique : l'état de la collection
    // une fois importée — en premier, avant tout détail technique.
    if (projectedEl) {
        const p = data.projected;
        if (p && typeof p.total === 'number') {
            projectedEl.textContent = '';
            projectedEl.classList.remove('d-none');
            const title = document.createElement('div');
            title.className = 'fw-bold mb-1';
            title.textContent = t('Après import');
            projectedEl.appendChild(title);
            for (const line of [
                countLabel(p.total, t('découverte enregistrée'), t('découvertes enregistrées')),
                countLabel(p.ready, t('prête à afficher'), t('prêtes à afficher')),
                `${p.unresolved} ${t('à compléter')}`,
            ]) {
                const div = document.createElement('div');
                div.textContent = line;
                projectedEl.appendChild(div);
            }
        } else {
            projectedEl.classList.add('d-none');
        }
    }

    // Conflits et avertissements : action ou signal — visibles hors repli.
    renderPreviewConflicts(data.conflicts_detail || []);
    renderPreviewWarnings(data.warnings || []);

    // Détail des fichiers : dans un <details>, la lecture n'est pas subie.
    filesEl.textContent = '';
    const list = document.createElement('ul');
    list.className = 'list-unstyled mb-0 small';
    for (const rep of (data.files || [])) {
        const li = document.createElement('li');
        li.className = 'mb-1';
        const name = document.createElement('strong');
        name.textContent = rep.name;
        li.appendChild(name);
        const tail = document.createElement('span');
        if (rep.status === 'error') {
            tail.className = 'text-danger';
            tail.textContent = ' — ' + (rep.error || t('illisible'));
        } else {
            const bits = summaryBits(rep.summary, rep.format);
            const detail = bits.join(', ') || t('rien de nouveau');
            tail.textContent = ` (${fmtLabel(rep.format)}) : ${detail}`;
        }
        li.appendChild(tail);
        list.appendChild(li);
    }
    filesEl.appendChild(list);

    if (summaryEl) {
        const totals = data.totals || {};
        const bits = summaryBits(totals);
        const summaryDetail = bits.join(', ') || t('aucun changement');
        summaryEl.textContent = `${t('Total')} : ${summaryDetail}`;
    }
    if (detailsEl) detailsEl.open = false;

    // Rien d'exploitable (tout est déjà connu ou illisible) : Importer ne
    // servirait à rien, on le désactive plutôt que laisser un import vide.
    // Un conflit reste exploitable : l'utilisateur peut choisir « remplacer ».
    if (confirmBtn) {
        const totals = data.totals || {};
        const actionable = (totals.added || 0) + (totals.updated || 0)
            + (totals.resolved || 0) + (totals.conflicts || 0);
        confirmBtn.disabled = actionable <= 0;
    }
}

// Les listes de diagnostics sont bornées côté serveur : la dernière entrée
// `{truncated: n}` dit combien manquent.
function splitTruncated(items) {
    const last = items[items.length - 1];
    return typeof last?.truncated === 'number'
        ? { shown: items.slice(0, -1), hidden: last.truncated }
        : { shown: items, hidden: 0 };
}

function conflictValue(field, value) {
    if (field === 'coordinates' && Array.isArray(value)) {
        return value.map(v => Number(v).toFixed(5)).join(', ');
    }
    return value == null ? '—' : String(value);
}

function conflictFieldLabel(field) {
    return field === 'coordinates' ? t('coordonnées')
        : field === 'found_date' ? t('date')
        : field === 'adventure_uuid' ? t("identifiant d'Adventure")
        : field === 'stage_uuid' ? t("identifiant d'étape")
        : field;
}

// Conflits : la valeur existante est conservée par défaut. Date et
// coordonnées se tranchent ici (radios) ; un identifiant contradictoire est
// seulement signalé. Titres en textContent — données importées.
function renderPreviewConflicts(items) {
    const box = el('labsPreviewConflicts');
    if (!box) return;
    const { shown, hidden } = splitTruncated(items);
    previewConflicts = shown;
    box.textContent = '';
    box.classList.toggle('d-none', shown.length === 0);
    if (!shown.length) return;

    const title = document.createElement('div');
    title.className = 'fw-bold small mb-1';
    const conflictCount = countLabel(shown.length + hidden, t('conflit'), t('conflits'));
    const conflictNote = t('sans choix de votre part, la valeur existante est conservée');
    title.textContent = `${conflictCount} — ${conflictNote}`;
    box.appendChild(title);

    shown.forEach((c, i) => {
        const item = document.createElement('div');
        item.className = 'border rounded p-2 mb-1 small';
        item.dataset.conflictIndex = String(i);

        const head = document.createElement('div');
        const stage = document.createElement('strong');
        stage.textContent = c.stage_title || t('(étape sans titre)');
        head.appendChild(stage);
        const what = document.createElement('span');
        what.className = 'text-muted';
        const adventure = c.adventure_title ? ` — ${c.adventure_title}` : '';
        what.textContent = `${adventure} · ${conflictFieldLabel(c.field)}`;
        head.appendChild(what);
        item.appendChild(head);

        const values = document.createElement('div');
        // Libellés résolus hors template literal pour l'extracteur Babel.
        const keptLabel = t('conservé');
        const receivedLabel = t('reçu');
        const manualLabel = t('(correction manuelle)');
        const manual = c.protected === 'user_correction' ? ` ${manualLabel}` : '';
        values.textContent = `${keptLabel} : ${conflictValue(c.field, c.existing)}${manual} · `
            + `${receivedLabel} : ${conflictValue(c.field, c.incoming)}`;
        item.appendChild(values);

        if (c.field === 'coordinates' || c.field === 'found_date') {
            const choices = document.createElement('div');
            choices.className = 'mt-1';
            for (const [value, label] of [['keep', t('Garder')], ['replace', t('Remplacer')]]) {
                const wrap = document.createElement('label');
                wrap.className = 'form-check form-check-inline mb-0';
                const radio = document.createElement('input');
                radio.type = 'radio';
                radio.className = 'form-check-input';
                radio.name = `lab-conflict-${i}`;
                radio.value = value;
                radio.checked = value === 'keep';
                const text = document.createElement('span');
                text.className = 'form-check-label';
                text.textContent = label;
                wrap.appendChild(radio);
                wrap.appendChild(text);
                choices.appendChild(wrap);
            }
            item.appendChild(choices);
        }
        box.appendChild(item);
    });

    if (hidden > 0) {
        const more = document.createElement('div');
        more.className = 'form-hint text-muted';
        more.textContent = moreLabel(hidden);
        box.appendChild(more);
    }
}

// Conflits que l'utilisateur tranche pour la valeur reçue : la valeur fait
// partie du choix, le serveur ne l'applique qu'à ce conflit précis.
function collectOverrides() {
    const box = el('labsPreviewConflicts');
    if (!box) return [];
    const overrides = [];
    previewConflicts.forEach((c, i) => {
        const picked = box.querySelector(`input[name="lab-conflict-${i}"]:checked`);
        if (picked?.value === 'replace') {
            overrides.push({ local_uid: c.local_uid, field: c.field, incoming: c.incoming });
        }
    });
    return overrides;
}

function renderPreviewWarnings(items) {
    const box = el('labsPreviewWarnings');
    if (!box) return;
    const { shown, hidden } = splitTruncated(items);
    box.textContent = '';
    box.open = false;
    box.classList.toggle('d-none', shown.length === 0);
    if (!shown.length) return;

    const summary = document.createElement('summary');
    summary.textContent = t('Avertissements (${n})', { n: shown.length + hidden });
    box.appendChild(summary);
    const list = document.createElement('ul');
    list.className = 'mb-0 ps-3';
    for (const w of shown) {
        const li = document.createElement('li');
        li.textContent = w.count > 1 ? `${w.reason} (×${w.count})` : (w.reason || '');
        list.appendChild(li);
    }
    if (hidden > 0) {
        const li = document.createElement('li');
        li.textContent = moreLabel(hidden);
        list.appendChild(li);
    }
    box.appendChild(list);
}

async function onPreviewConfirm() {
    const overrides = collectOverrides();
    hideBsModal(el('labsPreviewModal'));
    if (!importToken) return;
    const token = importToken;
    importToken = null;

    showActivity(t('Import de vos Lab Caches…'));
    try {
        const resp = await fetch(`${CONFIG.BASE_URL}/api/labs/import/commit`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ import_token: token, overrides }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.success || !data.task_id) {
            throw new Error(data.message || t('Import refusé'));
        }
        await followImport(data.task_id);
    } catch (e) {
        hideActivity();
        refreshLabsStatus();
        showError(e.message || t("Erreur lors de l'import"), t('Import Lab Caches'));
    }
}

// Bornes du suivi d'une tâche, distinctes :
// - réseau : chaque requête est abandonnée après `taskHttpTimeoutMs`
//   (AbortController) et dix erreurs consécutives mettent fin au suivi ;
// - tâche figée : la signature `état|progression|message` doit évoluer sous
//   `taskStallTimeoutMs` — répondre running/50 % en boucle n'est pas une
//   activité et finit signalé comme blocage.
// Surchargées par les tests (les valeurs réelles sont longues : 10 s et 5 min).
let taskStallTimeoutMs = 5 * 60 * 1000;
let taskHttpTimeoutMs = 10 * 1000;

export function setLabTaskPollLimits({ stallMs = null, httpMs = null } = {}) {
    if (Number.isFinite(stallMs)) taskStallTimeoutMs = stallMs;
    if (Number.isFinite(httpMs)) taskHttpTimeoutMs = httpMs;
}

// Palier d'interrogation d'une tâche : dense au début (un import court
// reste réactif), espacé sur la durée (une récupération lab2gpx dure des
// minutes — pas besoin de 2 requêtes/s indéfiniment). Pendant une animation
// ou une capture, le palier monté ne descend jamais sous 2 s.
export function taskPollDelay(elapsedMs, busy = false) {
    const delay = elapsedMs < 10_000 ? 500 : elapsedMs < 60_000 ? 1000 : 2000;
    return busy ? Math.max(delay, TASK_POLL_BUSY_MS) : delay;
}

// Interroge une tâche serveur jusqu'à son terme : résout avec son résultat,
// rejette si elle échoue, si le serveur ne répond plus ou si la tâche n'évolue
// plus. `onProgress` n'est appelé que lorsque la progression change.
function pollLabTask(taskId, onProgress) {
    return new Promise((resolve, reject) => {
        const startedAt = Date.now();
        let lastProgressAt = startedAt;  // dernière évolution de la signature
        let lastSignature = null;
        let consecutiveErrors = 0;
        const nextDelay = () => taskPollDelay(Date.now() - startedAt, mapBusy());
        const tick = () => {
            if (Date.now() - lastProgressAt > taskStallTimeoutMs) {
                reject(new Error(t('La tâche semble bloquée — aucune progression depuis plusieurs minutes.')));
                return;
            }
            const ctrl = new AbortController();
            const httpTimer = setTimeout(() => ctrl.abort(), taskHttpTimeoutMs);
            fetch(`${CONFIG.BASE_URL}/tasks/${encodeURIComponent(taskId)}?include_result=true`, { signal: ctrl.signal })
                .then(r => {
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    return r.json();
                })
                .then(status => {
                    clearTimeout(httpTimer);
                    consecutiveErrors = 0;
                    if (status?.state === 'finished') {
                        resolve(status.result || {});
                        return;
                    }
                    if (status?.state === 'failed') {
                        reject(new Error(status?.error || t('Import échoué')));
                        return;
                    }
                    const signature = `${status?.state}|${status?.progress}|${status?.message}`;
                    if (signature !== lastSignature) {
                        lastSignature = signature;
                        lastProgressAt = Date.now();
                        onProgress?.(status?.progress, status?.message || '');
                    }
                    setTimeout(tick, nextDelay());
                })
                .catch(() => {
                    clearTimeout(httpTimer);
                    consecutiveErrors++;
                    if (consecutiveErrors >= 10) {
                        reject(new Error(t('Le serveur ne répond plus — vérifiez sa disponibilité.')));
                        return;
                    }
                    setTimeout(tick, nextDelay());
                });
        };
        tick();
    });
}

// Suit une tâche en alimentant le bloc d'activité sous le titre donné.
// `cancellable` : la récupération des coordonnées est la seule tâche
// proposant « Annuler » (coopérative, par lots).
function followTask(taskId, title, { cancellable = false } = {}) {
    watchingTaskId = taskId;
    showActivity(title);
    setActivityCancellable(cancellable ? taskId : null);
    return pollLabTask(taskId, (pct, detail) => showActivity(title, { pct, detail }));
}

// Fin commune d'une séquence suivie : bloc retiré, compteurs relus, carte
// rechargée si des données ont changé. `readyBefore` : étapes affichables
// avant l'opération — ready_before remonté par la tâche d'import quand il
// existe, sinon le dernier statut connu (capturé AVANT la relecture).
async function settleActivity(changed, { readyBefore = null } = {}) {
    watchingTaskId = null;
    hideActivity();
    const before = readyBefore ?? knownLabsStatus.ready;
    // `fresh` : une relecture passive peut être en vol depuis avant la fin de
    // la tâche — enchaîner pour lire un statut postérieur au commit, sinon le
    // relevé suivant verrait une « mutation externe » déjà vue et rechargerait
    // une seconde fois.
    const status = await refreshLabsStatus({ fresh: true });
    if (!changed) { sequenceReport = null; return; }
    await updateMapAfterLabsChange(status ? 'suggest' : null, { readyBefore: before });
    // Les instants après un import sont ceux où l'activité externe est
    // probable (envoi du favori, correction) : relevé dense 30 s.
    bumpStatusPoll();
}

// Report des changements Labs sur la carte : choix des sources affichées
// (`source` : 'suggest' après un import, 'reset' après un vidage) puis
// rechargement du jeu principal. Pendant une animation ou une capture —
// un placement d'étapes dure plusieurs minutes et peut s'achever en plein
// enregistrement — vider la carte casserait la vidéo : la mise à jour attend
// le retour au repos. Une seule mise à jour en attente suffit, elle relit
// l'état courant du serveur ; la dernière source demandée l'emporte.
function updateMapAfterLabsChange(source = null, suggestInfo = null) {
    if (!mapBusy()) return applyMapUpdate(source, suggestInfo);
    deferredMapUpdate = {
        source: source || deferredMapUpdate?.source || null,
        suggestInfo: suggestInfo || deferredMapUpdate?.suggestInfo || null,
    };
    if (!idleWaitTimer) {
        idleWaitTimer = setInterval(() => {
            if (mapBusy()) return;
            clearInterval(idleWaitTimer);
            idleWaitTimer = null;
            const pending = deferredMapUpdate;
            deferredMapUpdate = null;
            if (pending) applyMapUpdate(pending.source, pending.suggestInfo);
        }, IDLE_CHECK_MS);
    }
    return Promise.resolve();
}

async function applyMapUpdate(source, suggestInfo = null) {
    let switched = false;
    if (source === 'suggest' && statusSeen) {
        switched = await suggestSourceAfterImport(suggestInfo || {});
    } else if (source === 'reset') {
        // Plus de Labs : revenir aux géocaches AVANT le rechargement pour
        // que l'affichage applique directement le nouveau mode.
        const mode = pkg.getDiscoverySourcesMode?.();
        if (mode === 'labs' || mode === 'both') {
            try { await pkg.setDiscoverySourcesMode?.('geocaches'); } catch (_) {}
        }
    }
    // Le toast d'activité passe le relais à l'indicateur générique des points
    // — il ne doit jamais s'empiler avec lui.
    if (activityToast) { try { hideToast(activityToast); } catch (_) {} activityToast = null; }
    pkg.reloadMainDatasetAfterMutation?.({
        onDone: () => finishSequence(suggestInfo, switched),
    });
}

// Bilan unique, émis une fois les points rechargés : jamais de toast pendant
// la séquence (le bloc d'activité — ou son relais hors onglet — suffit), et
// jamais avant la fin du placement automatique. Une bascule de source ou une
// mutation détectée de l'extérieur est fusionnée dans le même message.
function finishSequence(suggestInfo, switched) {
    const rep = sequenceReport;
    sequenceReport = null;
    const note = switched
        ? ' ' + t('Les Lab Caches sont maintenant affichés (réglable via « Découvertes affichées »).')
        : '';
    if (rep && (rep.importMsg || rep.fetch)) {
        let msg = rep.importMsg || '';
        if (rep.fetch?.msg) msg += (msg ? ' ' : '') + rep.fetch.msg;
        msg += note;
        emitLabsReport(msg, { warning: !!rep.fetch?.warning });
    } else if (suggestInfo?.notifyExternal || switched) {
        emitLabsReport(t('Vos Lab Caches ont été mis à jour.') + note, { info: true });
    }
}

// Import, puis placement des étapes si le serveur l'enchaîne (son bilan porte
// alors `fetch_task_id`) : une seule séquence, bloc d'activité continu — c'est
// entre ces deux tâches que l'application semblait ne plus rien faire.
async function followImport(taskId) {
    let changed = false;
    let importResult = null;
    sequenceReport = {};
    try {
        importResult = await followTask(taskId, t('Import de vos Lab Caches…'));
        if (importResult.success === false) throw new Error(t("L'import a échoué"));
        changed = true;
        sequenceReport.importMsg = importSummary(importResult);
        if (importResult.fetch_task_id) {
            sequenceReport.fetch = fetchSummary(
                await followTask(importResult.fetch_task_id,
                    t('Placement de vos étapes sur la carte…'), { cancellable: true }));
        }
    } catch (e) {
        sequenceReport = null;
        showError(e.message || t("Erreur lors de l'import"), t('Import Lab Caches'));
    } finally {
        const before = importResult && Number.isFinite(importResult.ready_before)
            ? importResult.ready_before : null;
        await settleActivity(changed, { readyBefore: before });
    }
}

async function followFetch(taskId) {
    let changed = false;
    sequenceReport = sequenceReport || {};
    try {
        const result = await followTask(taskId, t('Placement de vos étapes sur la carte…'),
            { cancellable: true });
        changed = true;
        sequenceReport.fetch = fetchSummary(result);
    } catch (e) {
        showError(e.message || t('Erreur de récupération'), t('Lab Caches'));
    } finally {
        await settleActivity(changed);
    }
}

// Résumé de l'import pour le bilan final — aucun toast ici : la séquence
// n'affiche qu'un message, émis après le rechargement de la carte.
function importSummary(result) {
    const added = (result.added || 0) + (result.updated || 0);
    const imported = countLabel(added, t('étape importée'), t('étapes importées'));
    let msg = `${imported}.`;
    if (!result.fetch_task_id) {
        // Les compteurs « sur la carte » n'ont pas encore de sens quand le
        // placement démarre tout juste — le bilan des étapes prêtes vient
        // du résumé de récupération qui suit.
        const readyLabel = countLabel(result.ready_total || 0, t('affichable'), t('affichables'));
        const pendingWord = t('en attente');
        const pendingLabel = `${result.unresolved || 0} ${pendingWord}`;
        msg = `${imported} — ${readyLabel}, ${pendingLabel}.`;
    }
    if ((result.conflicts || 0) > 0) {
        // Import sans aperçu (favori) ou conflits laissés tels quels.
        const conflictCount = countLabel(result.conflicts, t('conflit'), t('conflits'));
        const keptNote = t('valeurs existantes conservées.');
        msg += ` ${conflictCount} — ${keptNote}`;
    }
    return msg;
}

// Après un premier import de Labs affichables : les proposer à l'affichage.
// La bascule n'a lieu QUE si la collection ne comptait aucune étape prête
// avant l'opération (readyBefore === 0) et en compte désormais : un réimport
// sur une collection déjà affichable préserve le mode choisi, y compris un
// « geocaches » sélectionné à la main. Tout-en-attente (rien d'affichable
// après coup) : jamais de bascule — l'alerte de la carte porte les issues.
// « both » si des géocaches existent, « labs » sinon. Retourne true quand la
// bascule a eu lieu — l'information est fusionnée au bilan final de la
// séquence plutôt qu'affichée en toast immédiat.
async function suggestSourceAfterImport({ readyBefore = null } = {}) {
    const readyAfter = knownLabsStatus.ready;
    if (readyAfter <= 0) return false;
    if ((readyBefore ?? 0) > 0) return false;   // réimport : préserver le choix courant
    try {
        const mode = pkg.getDiscoverySourcesMode?.() || 'geocaches';
        if (mode !== 'geocaches') return false;   // Labs déjà affichés
        let hasGeocaches = false;
        try {
            const r = await fetch(`${CONFIG.BASE_URL}/db_status`);
            const s = await r.json();
            hasGeocaches = (s?.sources?.geocaches || 0) > 0;
        } catch (_) { /* repli : afficher les deux */ }
        await pkg.setDiscoverySourcesMode?.(hasGeocaches ? 'both' : 'labs');
        return true;
    } catch (e) {
        console.warn('[LABS] bascule des sources après import:', e);
        return false;
    }
}

// ------------------------------------- placement automatique des étapes
//
// Les UUID d'Adventures sont envoyés au service public lab2gpx (aucun
// identifiant de compte) — activé par défaut, annoncé dans la carte et
// réglable dans les options avancées. Le serveur fait les appels, parse les
// GPX retournés et enrichit les étapes par le même chemin que l'import.

// Bascule le bouton en favori prêt : vrai lien javascript:, glissable,
// annoncé et atteignable au clavier, copie autorisée.
function markBookmarkletReady(link, bookmarklet) {
    link.href = bookmarklet;
    link.draggable = true;
    link.removeAttribute('aria-disabled');
    link.removeAttribute('tabindex');
    const label = el('labsBookmarkletLabel');
    if (label) label.textContent = t('MyGCFlow — Lab Caches');
    const copyBtn = el('labsCopyLinkBtn');
    if (copyBtn) copyBtn.disabled = false;
    const errBox = el('labsBookmarkletError');
    if (errBox) errBox.hidden = true;
}

async function loadBookmarklet(link) {
    try {
        const r = await fetch(`${CONFIG.BASE_URL}/api/labs/bookmarklet`);
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success || !d.bookmarklet) throw new Error('indisponible');
        markBookmarkletReady(link, d.bookmarklet);
    } catch (e) {
        console.warn('[LABS] bookmarklet indisponible:', e);
        // Le bouton reste inerte ; le message visible propose le repli
        // « importer des fichiers » plutôt qu'un favori muet.
        const label = el('labsBookmarkletLabel');
        if (label) label.textContent = t('Favori indisponible');
        const errBox = el('labsBookmarkletError');
        if (errBox) errBox.hidden = false;
    }
}

// Copie du lien javascript: dans le presse-papiers — alternative clavier au
// glisser-déposer (un favori peut être créé à la main avec ce contenu).
// L'annonce « Lien copié » passe par la zone aria-live à côté du bouton.
async function onCopyBookmarklet() {
    const link = el('labsBookmarkletLink');
    const statusEl = el('labsBookmarkletStatus');
    const href = link?.getAttribute('href');
    if (!href || href === '#') return;
    try {
        await navigator.clipboard.writeText(href);
        if (statusEl) statusEl.textContent = t('Lien copié');
    } catch (_) {
        if (statusEl) statusEl.textContent = t('Copie impossible — glissez le bouton à la place.');
    }
}

// Régénération du jeton : explicite sur l'invalidation de l'ancien favori
// (confirmation) puis le lien est rechargé avec le nouveau jeton.
function onRegenBookmarkletToken() {
    pkg.showConfirmation?.(
        t('Régénérer le jeton ? Le favori actuel cessera de fonctionner : il faudra glisser à nouveau le bouton « MyGCFlow — Lab Caches » dans vos favoris.'),
        t('Jeton du favori'),
        async () => {
            try {
                const r = await fetch(`${CONFIG.BASE_URL}/api/labs/bookmarklet/regenerate`,
                    { method: 'POST' });
                const d = await r.json().catch(() => ({}));
                if (!r.ok || !d.success || !d.bookmarklet) throw new Error('refusé');
                const link = el('labsBookmarkletLink');
                if (link) markBookmarkletReady(link, d.bookmarklet);
                const statusEl = el('labsBookmarkletStatus');
                if (statusEl) statusEl.textContent =
                    t('Nouveau favori prêt — remplacez l\'ancien dans vos favoris.');
                // Le nouveau bouton vit dans le parcours, replié dès que des
                // Labs existent : sans cela, rien de visible ne changeait.
                revealGuide();
            } catch (e) {
                showError(t('Jeton non régénéré'), t('Lab Caches'));
            }
        });
}

async function loadAutoFetchSetting() {
    const box = el('labsAutoFetch');
    if (!box) return;
    try {
        const r = await fetch(`${CONFIG.BASE_URL}/api/settings`);
        const d = await r.json();
        box.checked = !!d.labs_auto_fetch_coords;
    } catch (e) {
        console.warn('[LABS] réglage auto-fetch illisible:', e);
    }
}

async function onAutoFetchToggle() {
    const box = el('labsAutoFetch');
    if (!box) return;
    const wanted = box.checked;
    try {
        // Par la file d'écriture des préférences : deux réglages proches ne
        // doivent jamais arriver au serveur dans le désordre.
        const ok = await saveSettingsPatch({ labs_auto_fetch_coords: wanted });
        if (!ok) throw new Error('refusé');
        // Cocher avec des étapes déjà en attente déclenche tout de suite —
        // c'est l'effet attendu du réglage, pas seulement pour les imports futurs.
        if (wanted && fetchableAdventures > 0) onFetchNow();
    } catch (e) {
        box.checked = !wanted;
        showError(t('Réglage non enregistré'), t('Lab Caches'));
    }
}

async function onFetchNow() {
    showActivity(t('Placement de vos étapes sur la carte…'));
    try {
        const resp = await fetch(`${CONFIG.BASE_URL}/api/labs/fetch-coordinates`, { method: 'POST' });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.success || !data.task_id) {
            throw new Error(data.message || t('Récupération refusée'));
        }
        await followFetch(data.task_id);
    } catch (e) {
        hideActivity();
        refreshLabsStatus();
        showError(e.message || t('Erreur de récupération'), t('Lab Caches'));
    }
}

// Résumé de la récupération pour le bilan final : { msg, warning } — le
// toast d'échec reste immédiat (il n'y a plus rien à attendre).
function fetchSummary(result) {
    if (!result || result.success === false) {
        showError(t('La récupération a échoué'), t('Lab Caches'));
        return null;
    }
    const resolved = result.resolved || 0;
    const failed = (result.failed_uuids || []).length;
    const pending = result.unresolved || 0;
    const placed = countLabel(resolved, t('étape placée sur la carte'), t('étapes placées sur la carte'));
    let msg = `${placed}.`;
    if (failed > 0) {
        const failedLabel = countLabel(failed, t('Adventure introuvable par le service'),
                                       t('Adventures introuvables par le service'));
        msg += ` ${failedLabel}.`;
    }
    if (pending > 0) {
        const toComplete = countLabel(pending, t('étape reste à compléter'), t('étapes restent à compléter'));
        msg += ` ${toComplete}.`;
    }
    if (result.cancelled) {
        // Arrêt demandé par l'utilisateur : bilan partiel, pas un échec.
        msg += ' ' + t('Récupération interrompue — les positions déjà obtenues sont conservées.');
        return { msg, warning: true };
    }
    if (result.interrupted) {
        // Bilan partiel : les lots déjà reçus sont enregistrés, le reste
        // attend une relance.
        console.warn('[LABS] récupération interrompue:', result.error);
        msg += ' ' + t('Le service a cessé de répondre avant la fin — relancez la récupération pour terminer.');
        return { msg, warning: true };
    }
    return { msg, warning: false };
}

// ------------------------------------------------- étapes en attente
//
// Une carte par Adventure : les étapes d'une Adventure archivée attendent
// ensemble, et une seule position (saisie au format du géocacheur) peut toutes
// les placer. Le détail des étapes reste disponible pour une position ou une
// date propre à chacune.

async function openPendingModal() {
    pendingOffset = 0;
    showBsModal(el('labsPendingModal'));
    await loadPendingPage(0);
}

async function loadPendingPage(offset) {
    const listEl = el('labsPendingList');
    if (!listEl) return;
    // Numéro de requête : une page lente ne remplace pas une page demandée
    // après elle.
    const seq = ++pendingLoadSeq;
    const prev = el('labsPendingPrev');
    const next = el('labsPendingNext');
    if (prev) prev.disabled = true;
    if (next) next.disabled = true;
    listEl.textContent = '';
    const spinner = document.createElement('div');
    spinner.className = 'd-flex justify-content-center align-items-center gap-2 py-3';
    spinner.setAttribute('role', 'status');
    const wheel = document.createElement('div');
    wheel.className = 'spinner-border spinner-border-sm';
    wheel.setAttribute('aria-hidden', 'true');
    spinner.appendChild(wheel);
    const spinText = document.createElement('span');
    spinText.className = 'small text-muted';
    spinText.textContent = t('Chargement');
    spinner.appendChild(spinText);
    listEl.appendChild(spinner);
    try {
        const r = await fetch(`${CONFIG.BASE_URL}/api/labs/unresolved/adventures?limit=${PENDING_PAGE_SIZE}&offset=${Math.max(0, offset)}`);
        const data = await r.json();
        if (seq !== pendingLoadSeq) return;  // réponse périmée
        if (!data.success) throw new Error(data.message || 'erreur');
        pendingOffset = data.offset || 0;
        pendingGroupTotal = data.total || 0;
        renderPendingList(data.items || []);
        updatePendingPager();
    } catch (e) {
        if (seq !== pendingLoadSeq) return;
        listEl.textContent = t('Chargement impossible');
        updatePendingPager();
    }
}

function updatePendingPager() {
    const prev = el('labsPendingPrev');
    const next = el('labsPendingNext');
    const page = el('labsPendingPage');
    const total = pendingGroupTotal || 0;
    if (prev) prev.disabled = pendingOffset <= 0;
    if (next) next.disabled = pendingOffset + PENDING_PAGE_SIZE >= total;
    if (page) {
        const start = total === 0 ? 0 : pendingOffset + 1;
        const end = Math.min(pendingOffset + PENDING_PAGE_SIZE, total);
        const unit = total === 1 ? t('Adventure') : t('Adventures');
        page.textContent = `${start}–${end} / ${total} ${unit}`;
    }
}

function renderPendingList(groups) {
    const listEl = el('labsPendingList');
    listEl.textContent = '';
    if (!groups.length) {
        const empty = document.createElement('p');
        empty.className = 'form-hint text-muted';
        empty.textContent = t('Aucune étape en attente sur cette page.');
        listEl.appendChild(empty);
        return;
    }
    for (const group of groups) {
        listEl.appendChild(buildPendingGroup(group));
    }
}

function fmtCoord(value) {
    return Number(value).toFixed(5);
}

// Carte d'une Adventure : titre (textContent — données importées), état,
// position commune quand plusieurs étapes en manquent, détail des étapes.
function buildPendingGroup(group) {
    const stages = group.stages || [];
    const card = document.createElement('div');
    card.className = 'border rounded p-2 mb-2';
    card.dataset.adventureKey = group.key;

    const head = document.createElement('div');
    head.className = 'small';
    const title = document.createElement('strong');
    title.textContent = group.adventure_title || t('Adventure inconnue');
    head.appendChild(title);
    if (group.is_archived) {
        const badge = document.createElement('span');
        badge.className = 'badge bg-secondary-lt ms-1';
        badge.textContent = t('archivée');
        head.appendChild(badge);
    }
    const count = document.createElement('span');
    count.className = 'text-muted';
    count.dataset.role = 'count';
    const pendingCount = countLabel(stages.length, t('étape en attente'), t('étapes en attente'));
    count.textContent = ` — ${pendingCount}`;
    head.appendChild(count);
    card.appendChild(head);

    const placeAll = !!group.adventure_uuid && (group.missing_coordinates || 0) > 1;
    if (placeAll) card.appendChild(buildPlaceAdventureRow(card, group));

    if (stages.length === 1) {
        card.appendChild(buildPendingRow(stages[0]));
        return card;
    }
    const details = document.createElement('details');
    details.className = 'mt-2';
    // Ouvert d'office quand une position commune ne suffit pas : pas de
    // placement groupé, suggestion à valider ou date à compléter.
    details.open = !placeAll || stages.some(s =>
        s.suggestion || (s.reasons || []).includes('missing_date'));
    const summary = document.createElement('summary');
    summary.className = 'small';
    summary.textContent = t('Détail des étapes');
    details.appendChild(summary);
    for (const stage of stages) details.appendChild(buildPendingRow(stage));
    card.appendChild(details);
    return card;
}

// Position commune : toutes les étapes sans position de l'Adventure, portée
// « adventure » (le popup la dit approximative).
function buildPlaceAdventureRow(card, group) {
    const wrap = document.createElement('div');
    wrap.className = 'mt-2';
    wrap.dataset.role = 'place-all';
    const form = document.createElement('div');
    form.className = 'd-flex flex-wrap gap-2 align-items-end';
    const feedback = document.createElement('div');
    feedback.className = 'small';
    feedback.dataset.role = 'feedback';
    feedback.id = `lab-pending-fb-${Math.random().toString(36).slice(2, 8)}`;
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'polite');

    const field = makePendingInput('adventure-coords', t("Position de l'Adventure"), '',
        'N 48° 51.504 E 002° 17.670', feedback.id);
    field.classList.add('flex-grow-1');
    form.appendChild(field);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm btn-primary';
    btn.dataset.action = 'place-adventure';
    btn.textContent = t('Placer les ${n} étapes ici', { n: group.missing_coordinates });
    btn.addEventListener('click', () => onPlaceAdventure(card, wrap, group));
    form.appendChild(btn);
    submitOnEnter(form, btn);
    wrap.appendChild(form);

    const hint = document.createElement('div');
    hint.className = 'form-hint text-muted';
    hint.textContent = t('Toutes ses étapes sans position y seront placées, signalées comme approximatives.');
    wrap.appendChild(hint);
    wrap.appendChild(feedback);
    return wrap;
}

// Une ligne par étape : titre, motifs de l'attente, puis uniquement les
// champs qui manquent réellement (position absente ou incohérente, date
// absente). Les deux présentes = état incohérent, dit explicitement.
function rowNeedsCoords(item) {
    const reasons = item.reasons || [];
    return reasons.includes('missing_coordinates')
        || reasons.some(r => r.startsWith('coordinate_'));
}

function rowNeedsDate(item) {
    return (item.reasons || []).includes('missing_date');
}

function pendingReasonLabel(r) {
    return r === 'missing_date' ? t('date manquante')
        : r === 'missing_coordinates' ? t('coordonnées manquantes')
        : r === 'coordinates_unavailable' ? t('introuvables par le service lab2gpx')
        : r === 'coordinate_ambiguous' ? t('position connue mais ambiguë — à confirmer')
        : r === 'coordinate_invalid' ? t('position connue mais invalide — à ressaisir')
        : r.startsWith('coordinate_') ? t('position présente mais statut incohérent — à ressaisir')
        : r;
}

function buildPendingRow(item) {
    const needsCoords = rowNeedsCoords(item);
    const needsDate = rowNeedsDate(item);
    const row = document.createElement('div');
    row.className = 'border-top pt-2 mt-2 labs-pending-row';
    row.dataset.localUid = item.local_uid;
    row.tabIndex = -1;  // cible de focus quand la ligne précédente disparaît
    row._pendingItem = item;

    const head = document.createElement('div');
    head.className = 'small';
    const stage = document.createElement('span');
    stage.className = 'fw-medium';
    stage.textContent = item.stage_title || t('(étape sans titre)');
    head.appendChild(stage);
    row.appendChild(head);

    const reasons = document.createElement('div');
    reasons.className = 'form-hint text-muted mb-1';
    reasons.dataset.role = 'reasons';
    reasons.textContent = (item.reasons || []).map(pendingReasonLabel).join(' · ');
    row.appendChild(reasons);

    const feedback = document.createElement('div');
    feedback.className = 'small';
    feedback.dataset.role = 'feedback';
    feedback.id = `lab-pending-fb-${Math.random().toString(36).slice(2, 8)}`;
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'polite');

    if (!needsCoords && !needsDate) {
        // Position et date présentes mais statut non résolu : incohérence
        // interne, rien à saisir — le problème est expliqué, pas masqué.
        const note = document.createElement('div');
        note.className = 'small text-warning';
        note.textContent = t('Position et date sont présentes mais leur état est incohérent — aucune correction possible ici.');
        row.appendChild(note);
        row.appendChild(feedback);
        return row;
    }

    const form = document.createElement('div');
    form.className = 'd-flex flex-wrap gap-2 align-items-end';
    let coordsField = null;
    if (needsCoords) {
        coordsField = makePendingInput('coords', t('Position'), '',
            'N 48° 51.504 E 002° 17.670', feedback.id);
        coordsField.classList.add('flex-grow-1');
        form.appendChild(coordsField);
    }

    // Proposition (même titre dans l'Adventure, étape remaniée) : elle ne
    // fait que préremplir le champ — « Enregistrer » reste la validation.
    const suggestion = needsCoords ? item.suggestion : null;
    if (suggestion) {
        const hint = document.createElement('div');
        hint.className = 'small mb-1';
        hint.dataset.role = 'suggestion';
        const text = document.createElement('span');
        text.textContent = t("Suggestion : ${lat}, ${lon} — même titre dans l'Adventure", {
            lat: fmtCoord(suggestion.latitude),
            lon: fmtCoord(suggestion.longitude),
        }) + ' ';
        hint.appendChild(text);
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'btn btn-sm btn-outline-primary';
        useBtn.dataset.action = 'use-suggestion';
        useBtn.textContent = t('Utiliser la suggestion');
        useBtn.addEventListener('click', () => {
            coordsField.querySelector('input').value = `${suggestion.latitude}, ${suggestion.longitude}`;
        });
        hint.appendChild(useBtn);
        row.appendChild(hint);
    }

    if (needsDate) {
        const dateWrap = makePendingInput('date', t('Date de découverte'),
            item.found_date || '', 'AAAA-MM-JJ', feedback.id);
        const dateInput = dateWrap.querySelector('input');
        if (dateInput) dateInput.setAttribute('type', 'date');
        form.appendChild(dateWrap);
    }

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-sm btn-primary';
    saveBtn.dataset.role = 'save';
    saveBtn.textContent = t('Enregistrer');
    saveBtn.addEventListener('click', () => onResolveRow(row, item.local_uid));
    form.appendChild(saveBtn);
    submitOnEnter(form, saveBtn);
    row.appendChild(form);
    row.appendChild(feedback);
    return row;
}

function makePendingInput(key, label, value, placeholder, describedById) {
    const wrap = document.createElement('div');
    wrap.dataset.fieldWrap = key;
    const lab = document.createElement('label');
    lab.className = 'form-label small mb-0';
    lab.textContent = label;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-control form-control-sm';
    input.dataset.field = key;
    input.placeholder = placeholder;
    if (value !== null && typeof value !== 'undefined') input.value = String(value);
    const id = `lab-pending-${key}-${Math.random().toString(36).slice(2, 8)}`;
    lab.setAttribute('for', id);
    input.id = id;
    if (describedById) input.setAttribute('aria-describedby', describedById);
    wrap.appendChild(lab);
    wrap.appendChild(input);
    return wrap;
}

// Entrée dans un champ = clic sur le bouton de sa ligne.
function submitOnEnter(form, button) {
    form.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            button.click();
        }
    });
}

function setFeedback(container, kind, text) {
    const fb = container.querySelector(':scope > [data-role="feedback"]');
    if (!fb) return;
    fb.className = `small text-${kind}`;
    fb.textContent = text;
}

// Après une correction : compteurs relus, carte rechargée à la fermeture de
// la modale, modale fermée s'il ne reste rien.
function afterPendingCorrection(data) {
    pendingDirty = true;
    if (typeof data.unresolved === 'number' && data.unresolved <= 0) {
        hideBsModal(el('labsPendingModal'));
    }
    refreshLabsStatus({ fresh: true });
}

async function postCorrection(url, body) {
    const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.success) throw new Error(data.message || t('Correction refusée'));
    return data;
}

// Erreur de correction : le champ fautif est marqué pour le lecteur
// d'écran (aria-invalid + description par le feedback, déjà aria-live) et
// reçoit le focus. `container` est la ligne ou le bloc « position commune ».
function markPendingInvalid(container, msg) {
    const fb = container.querySelector(':scope > [data-role="feedback"]');
    const lower = (msg || '').toLowerCase();
    let target = null;
    if (lower.includes('date')) {
        target = container.querySelector('input[data-field="date"]');
    } else if (lower.includes('coordonn') || lower.includes('position')) {
        target = container.querySelector('input[data-field="coords"], input[data-field="adventure-coords"]');
    }
    if (!target) {
        target = container.querySelector('input[data-field="coords"], input[data-field="date"], input[data-field="adventure-coords"]');
    }
    if (target) {
        target.setAttribute('aria-invalid', 'true');
        if (fb) target.setAttribute('aria-describedby', fb.id);
        target.focus();
    }
    setFeedback(container, 'danger', msg);
}

// Après une correction partielle (date posée, position encore absente, ou
// l'inverse) : le champ enregistré disparaît, les motifs sont relus.
function refreshPendingRowAfterSave(row, item, d, body) {
    if (body.found_date && d.found_date) {
        item.found_date = d.found_date;
        item.reasons = (item.reasons || []).filter(r => r !== 'missing_date');
        row.querySelector('input[data-field="date"]')?.closest('[data-field-wrap]')?.classList.add('d-none');
    }
    if (body.coordinates && d.latitude != null && d.coordinate_status === 'resolved') {
        item.reasons = (item.reasons || []).filter(r =>
            r !== 'missing_coordinates' && r !== 'coordinates_unavailable'
            && !r.startsWith('coordinate_'));
        row.querySelector('input[data-field="coords"]')?.closest('[data-field-wrap]')?.classList.add('d-none');
        row.querySelector('[data-role="suggestion"]')?.classList.add('d-none');
    }
    const reasonsEl = row.querySelector('[data-role="reasons"]');
    if (reasonsEl) reasonsEl.textContent = (item.reasons || []).map(pendingReasonLabel).join(' · ');
    row.querySelectorAll('[aria-invalid]').forEach(i => i.removeAttribute('aria-invalid'));
}

// Le placement commun a résolu la position d'une étape : résolue → ligne
// retirée ; encore sans date → seul le champ date reste.
function refreshPendingRowAfterPlace(row) {
    const item = row._pendingItem;
    if (!item || !rowNeedsCoords(item)) return false;
    item.reasons = (item.reasons || []).filter(r =>
        r !== 'missing_coordinates' && r !== 'coordinates_unavailable'
        && !r.startsWith('coordinate_'));
    if ((item.reasons || []).length > 0) {
        refreshPendingRowAfterSave(row, item,
            { latitude: 0, coordinate_status: 'resolved' }, { coordinates: 'x' });
        return false;
    }
    return true;  // tout est là : la ligne part
}

// Retrait d'une ligne résolue : focus vers la ligne suivante, sinon le
// groupe suivant, sinon Fermer ; compteurs et pagination corrigés sans
// fermer la modale.
function removePendingRow(row) {
    const card = row.closest('[data-adventure-key]');
    const listEl = el('labsPendingList');
    const modal = el('labsPendingModal');
    const closeBtn = modal?.querySelector('#labsPendingClose, .modal-footer [data-bs-dismiss="modal"]');
    const siblings = [...(card?.querySelectorAll('.labs-pending-row') || [])];
    const nextRow = siblings[siblings.indexOf(row) + 1] || siblings.find(r => r !== row);
    const nextCard = card?.nextElementSibling?.matches?.('[data-adventure-key]')
        ? card.nextElementSibling : null;
    if (nextCard) nextCard.tabIndex = -1;
    const target = nextRow || nextCard || closeBtn;
    row.remove();

    if (card) {
        const remaining = card.querySelectorAll('.labs-pending-row').length;
        if (remaining === 0) {
            card.remove();
            pendingGroupTotal = Math.max(0, pendingGroupTotal - 1);
        } else {
            const countEl = card.querySelector('[data-role="count"]');
            if (countEl) {
                countEl.textContent = ` — ${countLabel(remaining, t('étape en attente'), t('étapes en attente'))}`;
            }
            updatePlaceAllAfterRemoval(card);
        }
    }
    updatePendingPager();

    if (listEl && !listEl.querySelector('[data-adventure-key]')) {
        // La page s'est vidée : reculer d'une page plutôt qu'afficher du
        // vide (la première page vide = plus rien en attente, la modale se
        // ferme via afterPendingCorrection).
        closeBtn?.focus();
        loadPendingPage(pendingOffset > 0 ? pendingOffset - PENDING_PAGE_SIZE : 0);
    } else {
        target?.focus();
    }
}

function updatePlaceAllAfterRemoval(card) {
    const wrap = card.querySelector('[data-role="place-all"]');
    if (!wrap) return;
    const remaining = [...card.querySelectorAll('.labs-pending-row')]
        .filter(r => rowNeedsCoords(r._pendingItem || {})).length;
    if (remaining === 0) {
        wrap.remove();
        return;
    }
    const btn = wrap.querySelector('[data-action="place-adventure"]');
    if (btn) btn.textContent = t('Placer les ${n} étapes ici', { n: remaining });
}

async function onPlaceAdventure(card, wrap, group) {
    const input = wrap.querySelector('input[data-field="adventure-coords"]');
    const text = input?.value?.trim() || '';
    if (!text) {
        setFeedback(wrap, 'warning', t('Rien à enregistrer'));
        input?.focus();
        return;
    }
    const btn = wrap.querySelector('[data-action="place-adventure"]');
    if (btn) btn.disabled = true;
    wrap.setAttribute('aria-busy', 'true');
    input?.removeAttribute('aria-invalid');
    try {
        const data = await postCorrection(
            `${CONFIG.BASE_URL}/api/labs/adventures/${encodeURIComponent(group.adventure_uuid)}/place`,
            { coordinates: text });
        // Les étapes dont la position vient d'être placée : résolue →
        // ligne retirée ; date encore absente → seul son champ reste.
        for (const row of [...card.querySelectorAll('.labs-pending-row')]) {
            if (refreshPendingRowAfterPlace(row)) removePendingRow(row);
        }
        if (card.isConnected) {
            card.classList.add('border-success');
            if (input) input.setAttribute('disabled', '');
            if (btn) btn.setAttribute('disabled', '');
            const placedLabel = countLabel(data.placed, t('étape placée'), t('étapes placées'));
            const coords = t('en ${lat}, ${lon}.', {
                lat: fmtCoord(data.latitude), lon: fmtCoord(data.longitude),
            });
            setFeedback(wrap, 'success', `${placedLabel} ${coords}`);
        }
        afterPendingCorrection(data);
    } catch (e) {
        markPendingInvalid(wrap, e.message || t('Erreur'));
        if (btn) btn.disabled = false;
    } finally {
        wrap.removeAttribute('aria-busy');
    }
}

async function onResolveRow(row, localUid) {
    const val = (key) => row.querySelector(`input[data-field="${key}"]`)?.value?.trim() || '';
    const body = {};
    if (val('coords')) body.coordinates = val('coords');
    if (val('date')) body.found_date = val('date');
    const saveBtn = row.querySelector('[data-role="save"]');
    if (!Object.keys(body).length) {
        setFeedback(row, 'warning', t('Rien à enregistrer'));
        (row.querySelector('input[data-field="coords"]')
            || row.querySelector('input[data-field="date"]'))?.focus();
        return;
    }
    if (saveBtn) saveBtn.disabled = true;
    row.setAttribute('aria-busy', 'true');
    row.querySelectorAll('[aria-invalid]').forEach(i => i.removeAttribute('aria-invalid'));
    try {
        const data = await postCorrection(
            `${CONFIG.BASE_URL}/api/labs/discoveries/${encodeURIComponent(localUid)}/resolve`, body);
        const d = data.discovery || {};
        const resolved = d.latitude != null && d.coordinate_status === 'resolved' && d.found_date;
        // La position retenue, en décimal : l'utilisateur voit comment sa
        // saisie a été lue.
        const saved = t('Enregistré');
        const item = row._pendingItem;
        if (resolved) {
            removePendingRow(row);
        } else {
            setFeedback(row, 'success', body.coordinates && d.latitude != null
                ? `${saved} : ${fmtCoord(d.latitude)}, ${fmtCoord(d.longitude)}`
                : saved);
            if (item) refreshPendingRowAfterSave(row, item, d, body);
        }
        afterPendingCorrection(data);
    } catch (e) {
        markPendingInvalid(row, e.message || t('Erreur'));
    } finally {
        if (row.isConnected) {
            row.removeAttribute('aria-busy');
            if (saveBtn) saveBtn.disabled = false;
        }
    }
}

// ------------------------------------------------------ export / vidage

function onExportLabs() {
    // Téléchargement direct : la route pose Content-Disposition=attachment.
    window.location.href = `${CONFIG.BASE_URL}/api/labs/export`;
}

async function onClearLabs() {
    const confirmed = await new Promise(resolve => {
        pkg.showConfirmation?.(
            t('Supprimer toutes vos étapes Lab Caches ? Vos géocaches sont conservées. Cette action est irréversible.'),
            t('Confirmation de suppression'),
            () => resolve(true),
            () => resolve(false),
            { danger: true, confirmText: t('Supprimer mes Lab Caches') });
    });
    if (!confirmed) return;
    // Nouvelle opération de la carte : le bilan précédent est périmé.
    hideLabsReportNote();
    try {
        const resp = await fetch(`${CONFIG.BASE_URL}/api/labs/clear`, { method: 'POST' });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.success) throw new Error(data.message || t('Erreur inconnue'));
        refreshLabsStatus({ fresh: true });
        // Les géocaches peuvent subsister : le rechargement affiche la
        // source restante au lieu de laisser un écran vide.
        await updateMapAfterLabsChange('reset');
        emitLabsReport(t('Lab Caches supprimés'), { title: t('Suppression réussie') });
    } catch (e) {
        showError(e.message || t('Erreur lors de la suppression'), t('Erreur'));
    }
}

// Initialisation au chargement du DOM (même pattern que ui.js).
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLabsUI);
} else {
    initLabsUI();
}
