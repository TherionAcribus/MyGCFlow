// Page Statistiques : sélecteur de la fiche d'une cache (tableau « Une de
// mes caches », `focus` de dashboard_model.mjs). Une ligne sous la barre :
// la cache choisie (recherche par nom ou par code GC), ou plusieurs une fois
// « Réunir plusieurs caches » coché. Chaque changement réécrit
// `dashboard.focus.caches`, que tous les graphiques suivent
// (effectiveQueryOptions).
//
// Caches proposées : cache_sheet.mjs (pur, testé).

import { initTomSelect } from './ui_bootstrap.js';
import { t } from './notifications.js';
import { cacheSheetChoices } from './cache_sheet.mjs';
import { focusCaches } from './dashboard_model.mjs';
import { tableOf } from './stats_page_data.js';
import { $, state } from './stats_page_state.js';

// Sélecteur construit : reconstruit seulement quand les caches proposées, la
// sélection ou le mode changent (sinon un nouveau dessin de la barre
// fermerait la liste ouverte).
let built = null;          // { signature, ts }
// « Réunir plusieurs caches », par tableau (coché d'office avec plusieurs
// codes enregistrés).
const several = new Map(); // id de tableau → booléen

// Fiche ouverte d'ailleurs sur une seule cache : le mode suit.
export function setCacheSheetSeveral(id, on) {
    several.set(id, Boolean(on));
    built = built && { ...built, signature: null };
}

const signatureOf = (id, selected, multi, choices) =>
    JSON.stringify([id, selected, multi, choices.map((c) => [c.value, c.name, c.logs, c.archived])]);

// Détruit le Tom Select AVANT de remplacer les options : sa destruction
// remet le contenu du <select> tel qu'il était à sa création (la sélection
// d'alors) — faite après, elle effaçait la nouvelle liste.
function destroy() {
    const select = $('statsCacheSheetPicker');
    try { (built?.ts || select?.tomselect)?.destroy(); } catch (_) { /* déjà détruit */ }
    try { select?.tomselect?.destroy(); } catch (_) { /* déjà détruit */ }
    built = null;
}

// Caches proposées, plus les codes choisis absents des données (cache
// retirée de la collection) : gardés, pour pouvoir les retirer.
function choicesFor(selected) {
    const choices = cacheSheetChoices(tableOf('poses.logs'));
    for (const code of selected) {
        if (!choices.some((c) => c.value === code)) {
            choices.push({ value: code, code, name: state.labels.cacheLabel(code), logs: 0, archived: false });
        }
    }
    return choices;
}

function optionMeta(choice) {
    const parts = [choice.logs === 1 ? t('1 log') : t('${n} logs', { n: choice.logs })];
    if (choice.archived) parts.push(t('archivée'));
    return parts.join(' · ');
}

function hintText(selected, choices) {
    if (!choices.length) return t('Importez les logs de vos caches (carte « Mes logs » de la page Mes poses) pour choisir une cache.');
    if (!selected.length) return t('Aucune cache choisie : les graphiques comptent toutes vos caches.');
    if (selected.length > 1) return t('${n} caches réunies : leurs statistiques s’additionnent.', { n: selected.length });
    return t('Tous les graphiques de ce tableau suivent cette cache.');
}

// Dessine (ou masque) le sélecteur du tableau actif. `onChange` : appelé
// après chaque changement de la sélection, déjà écrite dans le tableau.
export function renderCacheSheet(dashboard, onChange) {
    const box = $('statsCacheSheet');
    if (!box) return;
    box.hidden = !dashboard?.focus;
    if (!dashboard?.focus) {
        destroy();
        return;
    }
    const selected = focusCaches(dashboard);
    if (selected.length > 1) several.set(dashboard.id, true);
    const multi = several.get(dashboard.id) === true;
    const choices = choicesFor(selected);
    const signature = signatureOf(dashboard.id, selected, multi, choices);
    $('statsCacheSheetSeveral').checked = multi;
    $('statsCacheSheetSeveral').onchange = (event) => {
        several.set(dashboard.id, event.target.checked);
        // Retour à une seule cache : la première choisie reste.
        if (!event.target.checked && focusCaches(dashboard).length > 1) {
            dashboard.focus = { caches: focusCaches(dashboard).slice(0, 1) };
        }
        destroy();
        onChange();
    };
    $('statsCacheSheetHint').textContent = hintText(selected, choices);
    if (built?.signature === signature && built.ts) return;

    destroy();
    const select = $('statsCacheSheetPicker');
    select.multiple = multi;
    select.replaceChildren(...choices.map((choice) => {
        const option = new Option(choice.name === choice.code || !choice.code ? choice.name : `${choice.name} · ${choice.code}`,
            choice.value, selected.includes(choice.value), selected.includes(choice.value));
        // Tom Select lit data-data : nom, code et nombre de logs affichés à part.
        option.dataset.data = JSON.stringify({ name: choice.name, code: choice.code === choice.name ? '' : choice.code, meta: optionMeta(choice) });
        return option;
    }));
    const ts = initTomSelect(select, {
        maxItems: multi ? null : 1,
        maxOptions: null,
        closeAfterSelect: !multi,
        dropdownParent: 'body',
        placeholder: t('Choisir une cache…'),
        plugins: multi ? ['remove_button'] : [],
        searchField: ['text'],
        render: {
            option: (data, escape) => '<div class="option stats-cache-option">'
                + `<span class="stats-cache-option-name">${escape(data.name || data.text)}</span>`
                + (data.code ? `<span class="stats-cache-option-code">${escape(data.code)}</span>` : '')
                + (data.meta ? `<span class="stats-cache-option-meta">${escape(data.meta)}</span>` : '')
                + '</div>',
            item: (data, escape) => `<div class="item">${escape(data.text)}</div>`,
        },
        onChange: () => {
            const value = ts.getValue();
            const caches = (Array.isArray(value) ? value : [value]).filter(Boolean);
            dashboard.focus = { caches };
            // La sélection vient d'ici : pas de reconstruction au dessin suivant.
            built = { signature: signatureOf(dashboard.id, caches, multi, choicesFor(caches)), ts };
            onChange();
        },
    });
    built = { signature, ts };
}
