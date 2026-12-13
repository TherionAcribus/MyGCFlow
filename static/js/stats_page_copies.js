// Page Statistiques : restauration d'une copie datée des tableaux de bord
// (dashboards-history/, docs/page-statistiques.md). Une copie par jour
// d'activité au plus, sept conservées, plus les copies de prudence
// horodatées écrites avant chaque restauration — qui la rendent réversible.

import { showConfirmation, showError, showToast, t } from './notifications.js';
import { getBsModal, hideBsModal } from './ui_bootstrap.js';
import { markSaved } from './saved_indicator.mjs';
import { normalizeDocument } from './dashboard_model.mjs';
import { renderDashboard } from './stats_page_cards.js';
import { activeDashboard } from './stats_page_dashboard.js';
import { ensureEvolution } from './stats_page_data.js';
import { closeEditor } from './stats_page_themes.js';
import { $, state } from './stats_page_state.js';

// Date d'une copie en lisible, dans la locale de la page (« 4 mars 2026 ») —
// même forme que la note de données du tableau (dataNote). Les copies de
// prudence ajoutent leur heure, pour être distinguées de la copie du jour.
function copyDateLabel(copy) {
    const date = new Intl.DateTimeFormat(state.labels.locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
        .format(new Date(copy.date + 'T00:00:00Z'));
    return copy.time ? t('${date} à ${time}', { date, time: copy.time.slice(0, 5) }) : date;
}

// « 2 tableaux · 31 graphiques » — le pluriel suit chaque compte.
function copyCountsLabel(copy) {
    const dashboards = copy.dashboards.length;
    const charts = copy.dashboards.reduce((count, d) => count + d.items, 0);
    const first = dashboards === 1 ? t('1 tableau') : t('${n} tableaux', { n: dashboards });
    const second = charts === 1 ? t('1 graphique') : t('${n} graphiques', { n: charts });
    return `${first} · ${second}`;
}

function renderCopyRow(copy) {
    const row = document.createElement('li');
    row.className = 'list-group-item d-flex align-items-center gap-3 px-0';
    row.dataset.copyId = copy.id;
    const text = document.createElement('div');
    text.className = 'flex-grow-1';
    text.style.minWidth = '0';  // sans quoi text-truncate n'a rien à borner
    const title = document.createElement('div');
    title.textContent = copyDateLabel(copy);
    text.append(title);
    if (copy.corrupt) {
        const bad = document.createElement('div');
        bad.className = 'text-warning-emphasis small';
        bad.textContent = t('Copie illisible : elle ne peut pas être restaurée.');
        text.append(bad);
    } else {
        const counts = document.createElement('div');
        counts.className = 'text-secondary small';
        counts.textContent = copyCountsLabel(copy);
        const names = document.createElement('div');
        names.className = 'text-muted small text-truncate';
        names.textContent = copy.dashboards.map((d) => d.name || t('Mon tableau de bord')).join(' · ');
        text.append(counts, names);
    }
    row.append(text);
    if (!copy.corrupt) {
        const restore = document.createElement('button');
        restore.type = 'button';
        restore.className = 'btn btn-outline-primary btn-sm text-nowrap';
        restore.dataset.restoreCopy = copy.id;
        restore.textContent = t('Restaurer');
        row.append(restore);
    }
    return row;
}

async function loadCopies() {
    const loading = $('statsCopiesLoading');
    const empty = $('statsCopiesEmpty');
    const list = $('statsCopiesList');
    loading.hidden = false;
    empty.hidden = true;
    list.replaceChildren();
    let copies;
    try {
        const response = await fetch('/api/dashboards/copies', { headers: { Accept: 'application/json' } });
        const body = await response.json();
        if (!response.ok || body.success === false || !Array.isArray(body.copies)) throw new Error('bad-response');
        copies = body.copies;
    } catch (e) {
        console.warn('[stats] Copies non lues :', e?.message || e);
        loading.hidden = true;
        showError(t('Les copies n\'ont pas pu être lues.'), t('Restaurer une copie'));
        return;
    }
    loading.hidden = true;
    if (!copies.length) {
        empty.hidden = false;
        return;
    }
    list.replaceChildren(...copies.map(renderCopyRow));
}

export function openCopies() {
    getBsModal('statsCopiesModal')?.show();
    loadCopies();
}

async function restoreCopy(copyId, label) {
    let body;
    try {
        const response = await fetch(`/api/dashboards/copies/${encodeURIComponent(copyId)}/restore`, { method: 'POST' });
        body = await response.json();
        if (!response.ok || body.success === false) throw new Error(body.error || `HTTP ${response.status}`);
    } catch (e) {
        console.warn('[stats] Restauration de la copie impossible :', e?.message || e);
        showError(t('La restauration de la copie a échoué.'), t('Restaurer une copie'));
        return;
    }
    const doc = normalizeDocument(body.document);
    if (!doc) {
        showError(t('La restauration de la copie a échoué.'), t('Restaurer une copie'));
        return;
    }
    // Même adoption que « Reprendre l'autre version » du conflit
    // (stats_page_save.js) : document et révision du serveur, plus rien
    // à enregistrer — le fichier EST cette version.
    closeEditor();
    state.doc = doc;
    state.docRev = typeof body.rev === 'string' ? body.rev : null;
    state.docDirty = false;
    markSaved($('statsSaveStatus'));
    hideBsModal('statsCopiesModal');
    // Un tableau Évolution restauré dont le jeu n'est pas chargé : les
    // tables sont mémoïsées, un rechargement ne coûte rien.
    await ensureEvolution(activeDashboard().dataset);
    renderDashboard();
    showToast(t('Copie du ${date} restaurée.', { date: label }), 'success');
}

// Clic « Restaurer » d'une ligne : destructeur pour l'état courant, on
// confirme — en disant que l'état actuel est copié au préalable, ce qui
// rend la restauration elle-même réversible.
export function onCopiesListClick(event) {
    const button = event.target.closest('[data-restore-copy]');
    if (!button) return;
    const row = button.closest('[data-copy-id]');
    const label = row?.querySelector('div')?.textContent || '';
    showConfirmation(
        t('Restaurer la copie du ${date} ? Les tableaux de bord actuels seront remplacés — leur état est copié au préalable, pour pouvoir revenir.', { date: label }),
        t('Restaurer une copie'),
        () => restoreCopy(button.dataset.restoreCopy, label),
        null,
        { confirmText: t('Restaurer') },
    );
}
