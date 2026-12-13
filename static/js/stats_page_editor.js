// Page Statistiques : éditeur d'un graphique (phrase, options, aperçu).

import { t } from './notifications.js';
import { getBsModal, hideBsModal } from './ui_bootstrap.js';
import {
    allowedAligns, allowedCharts, allowedGroupBy, allowedLayouts, allowedNormalize, allowedSplitBy,
    chartTopRange, chartRequirement, chartSources, columnsApply, goalApplies, hasSeveralSeries, milestonesApply, MAP_CONTINENTS, mapFrameCountry, MAX_EXTRA_SOURCES, MAX_SERIES, OTHERS_HIDABLE_CHARTS,
    highlightApplies, normalizeChartSpec, normalizeMeasure, normalizePeriod, overlayCutsPeriods, periodAcceptsUpTo, periodsAreMultiple, sourceDimensions, withUpTo,
} from './chart_spec.mjs';
import { loadFile, zoneName } from './zone_geo.js';
import { ELAPSED_UNITS } from './chart_query.mjs';
import { describeFilters } from './chart_filters.mjs';
import { editorRecaps, repairMessages } from './stats_editor_model.mjs';
import { destroyFilterForm, readFilterForm, renderFilterForm } from './stats_filters_ui.js';
import { EDITOR_CHARTS, GROUP_CHOICES, MEASURE_CHOICES, measureKey, measureOfKey } from './chart_labels.mjs';
import {
    chartPeriodChoices, comparePeriodChoices, DASHBOARD_HEIGHTS, DASHBOARD_SIZES, dashboardSources, eachBoundValue,
    eachBoundValues, effectiveQueryOptions, HEIGHT_PIXELS, MAX_ITEMS, nextComparePeriod, numberContext, periodOfValue, pickedDefaults, QUESTIONS,
    withEachBounds, withoutVoidCompares,
} from './dashboard_model.mjs';
import { withUndo } from './stats_page_card_actions.js';
import {
    cardSelector, computeResult, renderChartInto, renderNumber, unavailableBlock,
} from './stats_page_cards.js';
import { activeDashboard, attributeName, fillPeriodSelect, filterValueLabel, pickRangeIfCustom } from './stats_page_dashboard.js';
import { dashboardExtent, dashboardTables, dataToday, tableOf } from './stats_page_data.js';
import { $, state } from './stats_page_state.js';

// ---------------------------------------------------------------------------
// Éditeur
// ---------------------------------------------------------------------------

// Sources de la phrase : la principale, puis chaque « et [source] ». Les
// menus ne proposent que les sources de la famille du tableau (barrière).
function fillSourceSelects(spec) {
    const allowed = dashboardSources(activeDashboard());
    const option = (source) => {
        const empty = tableOf(source).n === 0;
        const suffix = state.sourceErrors.has(source) ? t('(indisponible)')
            : empty ? t('(aucune donnée)') : '';
        const text = state.labels.sourceLabel(source) + (suffix ? ' ' + suffix : '');
        return new Option(text, source);
    };
    const main = $('statsEdSource');
    main.replaceChildren(...allowed.map(option));
    main.value = spec.source;
    const list = $('statsEdSourceList');
    list.replaceChildren();
    spec.extraSources.forEach((source, i) => {
        const label = document.createElement('label');
        label.className = 'stats-phrase-word';
        label.htmlFor = 'statsEdExtraSource' + i;
        label.textContent = t('et dans');
        const row = document.createElement('div');
        row.className = 'stats-compare-row';
        const select = document.createElement('select');
        select.className = 'form-select';
        select.id = 'statsEdExtraSource' + i;
        select.dataset.extraSource = String(i);
        select.replaceChildren(...allowed.map(option));
        select.value = source;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn btn-ghost-secondary btn-icon';
        remove.dataset.removeSource = String(i);
        remove.setAttribute('aria-label', t('Retirer cette source'));
        remove.title = t('Retirer cette source');
        remove.innerHTML = '<i class="ti ti-x" aria-hidden="true"></i>';
        row.append(select, remove);
        list.append(label, row);
    });
    const free = allowed.filter((source) => !chartSources(spec).includes(source));
    // Le « + » à droite du menu de source : masqué quand toutes les sources
    // sont prises (ou le maximum atteint).
    $('btnStatsEdAddSource').hidden = !free.length || spec.extraSources.length >= MAX_EXTRA_SOURCES;
}

function readEditorSources() {
    const source = $('statsEdSource').value;
    const extraSources = [...$('statsEdSourceList').querySelectorAll('select')].map((select) => select.value);
    return { source, extraSources };
}

export function addSource() {
    if (!state.editor) return;
    const before = captureReparable();
    readEditorForm();
    const { item } = state.editor;
    const free = dashboardSources(activeDashboard()).filter((source) => !chartSources(item.spec).includes(source));
    if (!free.length) return;
    // De préférence une source qui a des données.
    const next = free.find((source) => tableOf(source).n > 0) || free[0];
    item.spec = normalizeChartSpec({ ...item.spec, extraSources: [...item.spec.extraSources, next] });
    syncEditorForm();
    renderPreview();
    noteRepairs(before, null);
    $('statsEdExtraSource' + (item.spec.extraSources.length - 1))?.focus();
}

export function onSourceListClick(event) {
    const button = event.target.closest('[data-remove-source]');
    if (!button || !state.editor) return;
    const before = captureReparable();
    readEditorForm();
    const { item } = state.editor;
    const extraSources = [...item.spec.extraSources];
    extraSources.splice(Number(button.dataset.removeSource), 1);
    item.spec = normalizeChartSpec({ ...item.spec, extraSources });
    syncEditorForm();
    renderPreview();
    noteRepairs(before, null);
    $('btnStatsEdAddSource').focus();
}

// Mesures valables pour toutes les sources du graphique.
function fillMeasureSelect(spec) {
    const sources = chartSources(spec);
    const choices = MEASURE_CHOICES.filter((choice) => measureKey(normalizeMeasure(choice.measure, sources)) === choice.key);
    const select = $('statsEdMeasure');
    select.replaceChildren(...choices.map((choice) => new Option(state.labels.measurePhrase(choice.key), choice.key)));
    select.value = measureKey(spec.measure);
}

// Regroupements : ceux des sources (les autres n'apparaissent pas), grisés
// quand la mesure les exclut.
function fillGroupSelect(spec) {
    const sources = chartSources(spec);
    const available = new Set(sourceDimensions(sources));
    const allowed = new Set(allowedGroupBy(spec.measure, sources));
    const select = $('statsEdGroupBy');
    select.replaceChildren();
    for (const { family, dims } of GROUP_CHOICES) {
        const options = dims.filter((dim) => available.has(dim)).map((dim) => {
            const option = new Option(state.labels.groupPhrase(dim), dim);
            option.disabled = !allowed.has(dim);
            return option;
        });
        if (!options.length) continue;
        const group = document.createElement('optgroup');
        group.label = state.labels.groupFamily(family);
        group.append(...options);
        select.append(group);
    }
    select.value = spec.groupBy;
    // La mesure grise les regroupements qu'elle exclut : dit sous le menu,
    // sinon rien n'expliquait les entrées inertes.
    $('statsEdGroupByHint').hidden = ![...select.options].some((option) => option.disabled);
}

// Sélecteur visuel du type de graphique : un bouton par type, TOUS dans
// l'ordre d'EDITOR_CHARTS — un type incompatible avec la description
// courante reste visible, atténué, sa raison en bulle (chartRequirement),
// plutôt que de disparaître du menu sans laisser de trace. Les boutons sont
// construits une fois puis mis à jour en place : les reconstruire à chaque
// changement ferait perdre le focus à la navigation au clavier.
const CHART_PICKER_ICONS = Object.freeze({
    bar: 'ti-chart-bar',
    line: 'ti-chart-line',
    area: 'ti-chart-area',
    donut: 'ti-chart-donut',
    number: 'ti-123',
    calendar: 'ti-calendar',
    heatmap: 'ti-grid-dots',
    radar: 'ti-chart-radar',
    challenge: 'ti-table',
    map: 'ti-map',
    bump: 'ti-chart-arrows',
    lifeline: 'ti-timeline',
});

function fillChartPicker(spec) {
    const box = $('statsEdChart');
    if (!box.firstChild) {
        for (const chart of EDITOR_CHARTS) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'stats-chart-pick';
            button.id = 'statsEdChart-' + chart;
            button.dataset.chart = chart;
            button.setAttribute('role', 'radio');
            const icon = document.createElement('i');
            icon.className = 'ti ' + (CHART_PICKER_ICONS[chart] || 'ti-chart-bar');
            icon.setAttribute('aria-hidden', 'true');
            const name = document.createElement('span');
            name.className = 'stats-chart-pick-name';
            button.append(icon, name);
            box.append(button);
        }
    }
    const charts = allowedCharts(spec).filter((chart) => EDITOR_CHARTS.includes(chart));
    const current = charts.includes(spec.view.chart) ? spec.view.chart : charts[0];
    box.dataset.value = current;
    for (const button of box.querySelectorAll('[data-chart]')) {
        const chart = button.dataset.chart;
        const checked = chart === current;
        button.setAttribute('aria-checked', String(checked));
        // Tabindex itinérant du motif radiogroup : le type choisi seul dans
        // l'ordre de tabulation, les autres atteignables aux flèches — y
        // compris les indisponibles, focalisables pour que leur raison
        // soit lue, mais que les flèches sautent (onChartPickerKeydown).
        button.tabIndex = checked ? 0 : -1;
        button.querySelector('.stats-chart-pick-name').textContent = state.labels.chart(chart);
        const reason = chartRequirement(chart, spec);
        if (reason) {
            // Pas l'attribut disabled : le bouton garderait sa raison
            // inaccessible aux lecteurs d'écran.
            button.setAttribute('aria-disabled', 'true');
            button.title = state.labels.chartRequirement(reason);
        } else {
            button.removeAttribute('aria-disabled');
            button.removeAttribute('title');
        }
    }
}

// Clic sur un type : choisi immédiatement. Un type indisponible ne répond
// pas ; re-cliquer le type choisi ne redessine rien.
export function onChartPickerClick(event) {
    const button = event.target.closest('#statsEdChart [data-chart]');
    if (!button || !state.editor) return;
    if (button.getAttribute('aria-disabled') === 'true') return;
    if (button.getAttribute('aria-checked') === 'true') return;
    $('statsEdChart').dataset.value = button.dataset.chart;
    onEditorChange(event);
}

// Clavier du radiogroup : les flèches choisissent le type disponible
// précédent / suivant dans l'ordre des boutons, en boucle — les
// indisponibles sont sautés, où qu'on parte (ils restent focalisables
// par programme pour que leur raison soit lue).
export function onChartPickerKeydown(event) {
    if (!state.editor) return;
    const button = event.target.closest('#statsEdChart [data-chart]');
    if (!button) return;
    const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!dir) return;
    event.preventDefault();
    const box = $('statsEdChart');
    const buttons = [...box.querySelectorAll('[data-chart]')];
    const start = buttons.indexOf(button);
    if (start === -1) return;
    for (let step = 1; step <= buttons.length; step++) {
        const next = buttons[(((start + dir * step) % buttons.length) + buttons.length) % buttons.length];
        if (next.getAttribute('aria-disabled') === 'true') continue;
        if (next.getAttribute('aria-checked') !== 'true') {
            box.dataset.value = next.dataset.chart;
            onEditorChange(event);
        }
        next.focus();
        return;
    }
}

// Bornes de « Chaque année / Chaque mois » : années (ou mois) des données,
// vides = de la première à la dernière. Une borne posée hors des données
// (données retirées depuis) reste proposée.
function syncEachBounds(period) {
    const each = period?.kind === 'each';
    $('statsEdEachRow').hidden = !each;
    const fromSelect = $('statsEdEachFrom');
    const toSelect = $('statsEdEachTo');
    if (!each) {
        fromSelect.replaceChildren();
        toSelect.replaceChildren();
        return;
    }
    const month = period.unit === 'month';
    // Mois abrégés, « Début » / « Fin » : les deux menus partagent une
    // colonne étroite de la phrase (« Première année », « septembre 2024 »
    // y étaient tronqués).
    const monthFmt = new Intl.DateTimeFormat(state.labels.locale, { month: 'short', year: 'numeric', timeZone: 'UTC' });
    const label = (value) => (month ? monthFmt.format(Date.parse(value + '-01T00:00:00Z')) : value);
    const from = eachBoundValue(period.from, period.unit);
    const to = eachBoundValue(period.to, period.unit);
    const values = eachBoundValues(period.unit, dashboardExtent());
    const fill = (select, first, current) => {
        const list = current && !values.includes(current) ? [...values, current].sort() : values;
        select.replaceChildren(new Option(first, ''), ...list.map((value) => new Option(label(value), value)));
        select.value = current;
    };
    fill(fromSelect, t('Début'), from);
    fill(toSelect, t('Fin'), to);
}

// « Années choisies… » / « Mois choisis… » : entrées du menu de période qui
// ne sont pas une période toute faite (pas de JSON) — les valeurs viennent
// du sélecteur, posées juste avant « Personnalisée… ».
const PICK_UNITS = ['year', 'month'];
const PICK_VALUE = { year: 'picked:year', month: 'picked:month' };

function addPickChoices(select, picked) {
    const custom = select.querySelector('option[value="custom"]');
    for (const unit of PICK_UNITS) {
        select.insertBefore(new Option(unit === 'month' ? t('Mois choisis…') : t('Années choisies…'), PICK_VALUE[unit]), custom);
    }
    if (picked) {
        select.value = PICK_VALUE[picked.unit];
        select.dataset.applied = select.value;
    }
}

// Sélecteur des années (pastilles) ou des mois (une rangée de douze cases
// par année, la plus récente en haut) : années des données, plus celles déjà
// choisies hors des données. Reconstruit seulement quand la liste change —
// un clic garde le focus sur sa case.
function syncPicked(period) {
    const box = $('statsEdPick');
    $('statsEdPickRow').hidden = !period;
    if (!period) {
        box.replaceChildren();
        delete box.dataset.layout;
        return;
    }
    const month = period.unit === 'month';
    const years = [...new Set([
        ...eachBoundValues('year', dashboardExtent()),
        ...period.values.map((value) => value.slice(0, 4)),
    ])].sort();
    const layout = period.unit + ':' + years.join(',');
    if (box.dataset.layout !== layout) {
        box.dataset.layout = layout;
        box.classList.toggle('is-months', month);
        // Défilement imbriqué seulement au-delà de huit années : en dessous
        // (le plus souvent), la modale défile déjà — pas de double défilement.
        box.classList.toggle('is-scrollable', years.length > 8);
        const chip = (value, text, label) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'stats-pick-chip';
            button.dataset.value = value;
            button.textContent = text;
            if (label) {
                button.title = label;
                button.setAttribute('aria-label', label);
            }
            return button;
        };
        if (!month) {
            box.replaceChildren(...years.map((year) => chip(year, year)));
        } else {
            const locale = state.labels.locale;
            const short = new Intl.DateTimeFormat(locale, { month: 'narrow', timeZone: 'UTC' });
            const long = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
            const cells = [];
            // Rangée d'en-tête : l'initiale de chaque mois au-dessus de sa
            // colonne. Les cases sont alors sans texte (pleines ou vides) —
            // les initiales dans chaque case étaient ambiguës (J J J, M M) ;
            // le nom complet reste porté par l'aria-label et la bulle.
            cells.push(document.createElement('span'));
            for (let m = 1; m <= 12; m++) {
                const head = document.createElement('span');
                head.className = 'stats-pick-month';
                head.setAttribute('aria-hidden', 'true');
                head.textContent = short.format(Date.UTC(2020, m - 1, 1));
                cells.push(head);
            }
            for (const year of [...years].reverse()) {
                const head = document.createElement('span');
                head.className = 'stats-pick-year';
                head.textContent = year;
                cells.push(head);
                for (let m = 1; m <= 12; m++) {
                    const date = Date.UTC(Number(year), m - 1, 1);
                    cells.push(chip(`${year}-${String(m).padStart(2, '0')}`, '', long.format(date)));
                }
            }
            box.replaceChildren(...cells);
        }
    }
    const chosen = new Set(period.values);
    for (const button of box.querySelectorAll('[data-value]')) {
        button.setAttribute('aria-pressed', String(chosen.has(button.dataset.value)));
    }
}

// Période des cases cochées ; aucune (on vient de choisir l'entrée du menu,
// ou on change d'unité) : les trois dernières des données.
function readPicked(unit) {
    const box = $('statsEdPick');
    const values = box.dataset.layout?.startsWith(unit + ':')
        ? [...box.querySelectorAll('[aria-pressed="true"]')].map((button) => button.dataset.value)
        : [];
    return normalizePeriod({ kind: 'picked', unit, values: values.length ? values : pickedDefaults(unit, dashboardExtent()) });
}

// Clic sur une case : cochée ↔ décochée. La dernière cochée le reste (une
// période sans valeur retomberait sur celle du tableau de bord).
export function onPickClick(event) {
    const button = event.target.closest('#statsEdPick [data-value]');
    if (!button || !state.editor) return;
    const pressed = button.getAttribute('aria-pressed') === 'true';
    if (pressed && $('statsEdPick').querySelectorAll('[aria-pressed="true"]').length <= 1) return;
    button.setAttribute('aria-pressed', String(!pressed));
    onEditorChange();
}

// Lignes « comparé à … » de la phrase : une par période après la première.
function renderCompareRows(spec) {
    const list = $('statsEdCompareList');
    list.replaceChildren();
    const compares = Array.isArray(spec.periods) ? spec.periods.slice(1) : [];
    const choices = comparePeriodChoices(dashboardExtent(), dataToday());
    compares.forEach((period, i) => {
        const label = document.createElement('label');
        label.className = 'stats-phrase-word';
        label.htmlFor = 'statsEdCompare' + i;
        label.textContent = i === 0 ? t('comparé à') : t('et à');
        const row = document.createElement('div');
        row.className = 'stats-compare-row';
        const select = document.createElement('select');
        select.className = 'form-select';
        select.id = 'statsEdCompare' + i;
        select.dataset.compareIndex = String(i);
        fillPeriodSelect(select, period, { choices });
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn btn-ghost-secondary btn-icon';
        remove.dataset.removeCompare = String(i);
        remove.setAttribute('aria-label', t('Retirer cette période'));
        remove.title = t('Retirer cette période');
        const icon = document.createElement('i');
        icon.className = 'ti ti-x';
        icon.setAttribute('aria-hidden', 'true');
        remove.append(icon);
        row.append(select, remove);
        list.append(label, row);
    });
    $('btnStatsEdAddCompare').disabled = (spec.periods?.length || 1) >= MAX_SERIES
        || !nextComparePeriod(spec, activeDashboard(), { extent: dashboardExtent(), today: dataToday() });
}

function fillSplitSelect(spec) {
    const dims = allowedSplitBy(spec.groupBy, chartSources(spec), spec.measure);
    const select = $('statsEdSplitBy');
    select.replaceChildren(new Option(t('— aucun découpage —'), ''), ...dims.map((dim) => new Option(state.labels.dimension(dim), dim)));
    select.value = spec.splitBy || '';
    $('statsEdSplitRow').hidden = !dims.length;
}

// Palettes proposées : pour des barres d'une seule série ou un anneau.
function paletteChoices(spec) {
    const chart = spec.view.chart;
    const single = !spec.splitBy && !hasSeveralSeries(spec);
    if (chart === 'donut') return ['auto', 'multi'];
    if (chart === 'bar' && single && spec.compare.layout !== 'delta') return ['auto', 'accent', 'multi', 'heat'];
    return [];
}

// Filtres de l'éditeur : mode (hérités / propres) et formulaire. Le
// formulaire n'est construit qu'à l'ouverture ou au changement de mode — le
// reconstruire à chaque changement couperait la saisie dans Tom Select.
function syncEditorFilters({ rebuild = false } = {}) {
    const { spec } = state.editor.item;
    const own = spec.filters !== null;
    $('statsEdFilterMode').value = own ? 'own' : 'inherit';
    // Avec des filtres propres, le tableau de bord n'y touche plus : dit.
    $('statsEdFilterOwnHint').hidden = !own;
    // En héritage : le résumé de ce que le tableau de bord retient, en
    // lecture seule (même forme que la pastille des cartes) — le formulaire
    // propre prend le relais en mode « own », le récapitulatif est masqué.
    const inheritRecap = $('statsEdFilterInheritRecap');
    inheritRecap.hidden = own;
    if (!own) {
        const described = describeFilters(activeDashboard().filters, filterValueLabel)
            .map(({ field, values }) => state.labels.filterField(field) + ' : ' + values.join(', '));
        inheritRecap.textContent = described.length ? described.join(' · ') : t('Aucun filtre sur ce tableau de bord.');
    }
    const container = $('statsEdFiltersForm');
    if (rebuild) {
        destroyFilterForm(container);
        container.replaceChildren();
        if (own) {
            renderFilterForm(container, {
                tables: dashboardTables(),
                filters: spec.filters,
                labels: state.labels,
                attributeName,
                idPrefix: 'statsEdFilter-',
                onChange: onEditorChange,
            });
        }
    }
}

export function onFilterModeChange() {
    if (!state.editor) return;
    // Mémoire relevée avant readEditorForm : en entrant en « propres », il
    // lit un formulaire pas encore construit (vide) et l'écraserait d'un
    // objet vide.
    const memorized = state.editor.ownFilters;
    const before = captureReparable();
    readEditorForm();
    const { item } = state.editor;
    // Filtres propres : on repart de ceux saisis pendant cette édition s'il
    // y en a, sinon de ceux du tableau de bord. En quittant « propres », la
    // mémoire n'est pas effacée : y revenir retrouve les filtres saisis.
    const entering = $('statsEdFilterMode').value === 'own';
    const filters = entering ? structuredClone(memorized || activeDashboard().filters || {}) : null;
    if (entering) state.editor.ownFilters = structuredClone(filters);
    item.spec = normalizeChartSpec({ ...item.spec, filters });
    syncEditorForm();
    syncEditorFilters({ rebuild: true });
    renderPreview();
    noteRepairs(before, null);
}

function fillChoiceSelect(select, values, labelOf, current) {
    select.replaceChildren(...values.map((value) => new Option(labelOf(value), value)));
    select.value = values.includes(current) ? current : values[0];
}

export function syncEditorForm() {
    const { item } = state.editor;
    const { spec } = item;
    fillSourceSelects(spec);
    fillMeasureSelect(spec);
    fillGroupSelect(spec);
    const first = spec.periods?.[0];
    const own = first && first.kind !== 'dashboard' ? first : null;
    // « Chaque année / mois » bornée : le menu montre « Chaque année », les
    // bornes ont leurs propres menus (syncEachBounds).
    // Années / mois choisis : le menu dit « Années choisies… », les valeurs
    // sont dans le sélecteur (syncPicked).
    const picked = own?.kind === 'picked' ? own : null;
    fillPeriodSelect($('statsEdPeriod'), picked ? null : own?.kind === 'each' ? withEachBounds(own, '', '') : own, {
        inherit: true,
        choices: chartPeriodChoices(dashboardExtent(), dataToday()),
    });
    addPickChoices($('statsEdPeriod'), picked);
    syncEachBounds(own);
    syncPicked(picked);
    // « Depuis le début » : pour les périodes propres au graphique (celle du
    // tableau de bord suit sa propre case, « la précédente » suit sa base).
    const upToAble = (spec.periods || []).filter(periodAcceptsUpTo);
    $('statsEdUpToRow').hidden = !upToAble.length;
    $('statsEdUpTo').checked = upToAble.some((p) => p.upTo);
    renderCompareRows(spec);
    fillSplitSelect(spec);
    fillChartPicker(spec);

    // Comparaison : présentation, alignement, « à date » — seulement quand
    // le graphique compare plusieurs périodes ou plusieurs sources.
    $('statsEdCompareBlock').hidden = !hasSeveralSeries(spec);
    // Avec une seule période, ce sont des sources qu'on compare : le menu
    // dit « séries », et « à date » (qui coupe les périodes) est sans objet.
    const multiplePeriods = periodsAreMultiple(spec.periods);
    $('statsEdLayoutLabel').textContent = multiplePeriods ? t('Présentation des périodes') : t('Présentation des séries');
    $('statsEdToDateRow').hidden = !multiplePeriods;
    fillChoiceSelect($('statsEdLayout'), allowedLayouts(spec), state.labels.layout, spec.compare.layout);
    const aligns = allowedAligns(spec.groupBy);
    fillChoiceSelect($('statsEdAlign'), aligns,
        (align) => state.labels.align(align, ELAPSED_UNITS[spec.groupBy]), spec.compare.align);
    $('statsEdAlignRow').hidden = aligns.length < 2;
    $('statsEdToDate').checked = spec.compare.toDate;
    $('statsEdHighlightRow').hidden = !highlightApplies(spec);
    $('statsEdHighlight').checked = spec.compare.highlight;
    // Petits graphiques par ligne : 0 = automatique.
    $('statsEdColumnsRow').hidden = !columnsApply(spec);
    $('statsEdColumns').value = String(spec.view.columns || 0);
    const normalizes = allowedNormalize(spec);
    fillChoiceSelect($('statsEdNormalize'), normalizes, state.labels.normalize, spec.compare.normalize);
    $('statsEdNormalizeRow').hidden = normalizes.length < 2;
    // L'aide du pourcentage ne vaut que pour des séries qu'on compare :
    // avec une seule, des « tailles différentes » sont sans objet.
    $('statsEdNormalizeHint').hidden = !hasSeveralSeries(spec);
    // Carte par zones : taille des cases (grille), échelle et nuances.
    const map = spec.view.chart === 'map' ? spec.view.map : null;
    $('statsEdGridRow').hidden = spec.groupBy !== 'zone_grid';
    $('statsEdMapScaleRow').hidden = !map;
    $('statsEdMapClassesRow').hidden = !map;
    $('statsEdMapFrameRow').hidden = !map;
    if (map) fillMapFrameSelect(map.frame);
    if (map) {
        $('statsEdGridSize').value = String(map.gridSize);
        $('statsEdMapScale').value = map.scale;
        // Une date de première trouvaille se classe par années.
        $('statsEdMapScale').disabled = spec.measure.op === 'first_day';
        $('statsEdMapClasses').value = String(map.classes);
    }
    $('statsEdTitle').value = spec.title;
    $('statsEdTitle').placeholder = state.labels.defaultTitle(spec);
    const size = $('statsEdSize');
    size.replaceChildren(...DASHBOARD_SIZES.map((s) => new Option(state.labels.size(s), s)));
    size.value = item.size;
    $('statsEdHeight').value = item.height || 'M';
    $('statsEdHeightCol').hidden = spec.view.chart === 'number';
    $('statsEdOrientation').value = spec.view.orientation;
    $('statsEdTop').value = spec.view.top;
    $('statsEdSort').value = spec.view.sort;
    $('statsEdLabels').checked = spec.view.labels;
    $('statsEdSmooth').checked = spec.view.smooth;
    $('statsEdRecord').checked = spec.view.record;
    // Situer un chiffre clé : seulement là où numberContext a quelque chose à
    // montrer (période seule, compte ou valeurs distinctes, sans objectif).
    $('statsEdContext').checked = spec.view.context !== false;
    $('statsEdContextRow').hidden = !numberContext({ ...spec, view: { ...spec.view, context: true } },
        effectiveQueryOptions(spec, activeDashboard()).periods);
    // Objectif, projection : chiffre clé qui compte, courbe de cumul. La
    // section entière disparaît quand le graphique n'en a pas ; les lignes
    // gardent leur propre masquage (relevé par les tests).
    const goalable = goalApplies(spec);
    $('statsEdGoalSection').hidden = !goalable;
    $('statsEdGoalRow').hidden = !goalable;
    $('statsEdProjectionRow').hidden = !goalable;
    $('statsEdGoal').value = spec.goal ? String(spec.goal.value) : '';
    $('statsEdProjection').checked = spec.view.projection;
    $('statsEdMilestonesRow').hidden = !milestonesApply(spec);
    $('statsEdMilestones').checked = spec.view.milestones;
    $('statsEdLog').checked = spec.view.log;

    const chart = spec.view.chart;
    const category = ['cache_type', 'container', 'country', 'state', 'owner', 'attribute', 'dt', 'cache', 'finder', 'county', 'log_kind'].includes(spec.groupBy);
    $('statsEdOrientationRow').hidden = chart !== 'bar';
    // « Nombre de valeurs affichées » : sans effet sur la grille D/T, qui
    // dessine toutes ses cases (fullGrid dans chart_query.mjs › axisTopLimit).
    $('statsEdTopRow').hidden = !category || (spec.groupBy === 'dt' && chart === 'heatmap');
    // Anneau et radar colorent chaque part : au-delà de MAX_SERIES - 1
    // valeurs, le moteur regroupe dans « Autres » quoi qu'on saisisse
    // (axisTopLimit) — le champ et son indice le disent.
    const topMax = chartTopRange(spec.groupBy)[1];
    const topCap = ['donut', 'radar'].includes(chart) ? MAX_SERIES - 1 : topMax;
    $('statsEdTop').max = String(topCap);
    $('statsEdTopHint').textContent = topCap === topMax
        ? t('Les suivantes sont regroupées dans « Autres ».')
        : t('Au-delà de ${max} valeurs, les suivantes sont regroupées dans « Autres ».', { max: topCap });
    // « Autres » : seulement là où il serait dessiné à l'échelle.
    const othersRow = !OTHERS_HIDABLE_CHARTS.includes(chart);
    $('statsEdOthersRow').hidden = othersRow;
    $('statsEdOthersHint').hidden = othersRow;
    $('statsEdOthers').checked = spec.view.others === true;
    $('statsEdSortRow').hidden = !category || chart === 'number';
    // Un chiffre clé n'a rien à « afficher » comme valeurs sur le graphique.
    $('statsEdLabelsRow').hidden = chart === 'number';
    $('statsEdSmoothRow').hidden = !['line', 'area', 'bump'].includes(chart);
    $('statsEdLogRow').hidden = !['bar', 'line', 'area'].includes(chart);
    const palettes = paletteChoices(spec);
    fillChoiceSelect($('statsEdPalette'), palettes.length ? palettes : ['auto'], state.labels.palette, spec.view.palette);
    $('statsEdPaletteRow').hidden = palettes.length < 2;
    // Empiler : plusieurs séries superposées en barres, courbe ou aire.
    const several = Boolean(spec.splitBy) || hasSeveralSeries(spec);
    $('statsEdStack').checked = spec.view.stack;
    $('statsEdStackRow').hidden = !several || !['bar', 'line', 'area'].includes(chart)
        || spec.compare.layout === 'delta';
    // Record mis en avant : une seule série, en barres, courbe ou aire.
    $('statsEdRecordRow').hidden = several || !['bar', 'line', 'area'].includes(chart) || spec.compare.layout === 'delta';
    // Une section dont toutes les rangées sont masquées est masquée
    // elle-même (un chiffre clé n'a ni tri ni allure de séries à régler).
    for (const [sectionId, rowIds] of [
        ['statsEdValuesSection', ['statsEdNormalizeRow', 'statsEdTopRow', 'statsEdSortRow', 'statsEdStackRow',
            'statsEdMapFrameRow', 'statsEdMapScaleRow', 'statsEdMapClassesRow']],
        ['statsEdOptions', ['statsEdLabelsRow', 'statsEdOrientationRow', 'statsEdPaletteRow', 'statsEdSmoothRow',
            'statsEdLogRow', 'statsEdContextRow', 'statsEdRecordRow']],
    ]) {
        $(sectionId).hidden = !rowIds.some((rowId) => !$(rowId).hidden);
    }
    // Récapitulatif de chaque section dans son <summary> : une section
    // fermée dit ce qu'elle contient (masqué quand tout est au défaut).
    // filterValue y est lié aux noms d'attributs des données, comme sur les
    // cartes.
    const recaps = editorRecaps(spec, item, { ...state.labels, filterValue: filterValueLabel });
    for (const [spanId, text] of [
        ['statsEdRecapFilters', recaps.filters],
        ['statsEdRecapValues', recaps.values],
        ['statsEdRecapAppearance', recaps.appearance],
        ['statsEdRecapGoal', recaps.goal],
        ['statsEdRecapCard', recaps.card],
    ]) {
        const span = $(spanId);
        span.hidden = !text;
        span.textContent = text || '';
    }
}

// Périodes de la phrase : la première (vide = celle du tableau de bord),
// puis chaque « comparé à ». Sans comparaison, la période du tableau de
// bord s'écrit null (héritage simple).
function readEditorPeriods() {
    const upTo = $('statsEdUpTo').checked;
    // Bornes lues même quand on vient de choisir « Chaque … » (menus encore
    // vides : toutes les données) ; une année reste valable en mois.
    const value = $('statsEdPeriod').value;
    const pickUnit = PICK_UNITS.find((unit) => PICK_VALUE[unit] === value);
    const first = pickUnit ? readPicked(pickUnit)
        : withEachBounds(withUpTo(periodOfValue(value), upTo), $('statsEdEachFrom').value, $('statsEdEachTo').value);
    const compares = [...$('statsEdCompareList').querySelectorAll('select')]
        .map((select) => withUpTo(periodOfValue(select.value), upTo))
        .filter(Boolean);
    if (compares.length) return [first || { kind: 'dashboard' }, ...compares];
    return first ? [first] : null;
}

// Formulaire → description normalisée (une combinaison impossible est
// réparée par la normalisation, puis le formulaire se recale dessus).
export function readEditorForm() {
    const { item } = state.editor;
    const spec = item.spec;
    const measure = measureOfKey($('statsEdMeasure').value);
    const groupBy = $('statsEdGroupBy').value;
    const splitBy = $('statsEdSplitBy').value || null;
    const sources = readEditorSources();
    // Type choisi dans le sélecteur visuel ; vide (pas encore rempli) :
    // le premier type permis par la description lue.
    const chart = $('statsEdChart').dataset.value
        || allowedCharts({ measure, groupBy, splitBy, extraSources: sources.extraSources })[0];
    const raw = {
        ...spec,
        ...sources,
        title: $('statsEdTitle').value,
        measure,
        groupBy,
        splitBy,
        periods: readEditorPeriods(),
        filters: $('statsEdFilterMode').value === 'own' ? readFilterForm($('statsEdFiltersForm')) : null,
        goal: Number($('statsEdGoal').value) > 0 ? { value: Math.round(Number($('statsEdGoal').value)) } : null,
        compare: {
            ...spec.compare,
            layout: $('statsEdLayout').value || spec.compare.layout,
            align: $('statsEdAlign').value || spec.compare.align,
            toDate: $('statsEdToDate').checked,
            highlight: $('statsEdHighlight').checked,
            normalize: $('statsEdNormalize').value || spec.compare.normalize,
        },
        view: {
            ...spec.view,
            chart,
            orientation: $('statsEdOrientation').value,
            top: Number($('statsEdTop').value),
            sort: $('statsEdSort').value,
            labels: $('statsEdLabels').checked,
            smooth: $('statsEdSmooth').checked,
            record: $('statsEdRecord').checked,
            context: $('statsEdContext').checked,
            projection: $('statsEdProjection').checked,
            milestones: $('statsEdMilestones').checked,
            others: $('statsEdOthers').checked,
            log: $('statsEdLog').checked,
            stack: $('statsEdStack').checked,
            // 0 (automatique) : la normalisation retire la clé.
            columns: Number($('statsEdColumns').value) || 0,
            palette: $('statsEdPaletteRow').hidden ? spec.view.palette : $('statsEdPalette').value,
            ...(spec.view.map ? {
                map: {
                    ...spec.view.map,
                    gridSize: Number($('statsEdGridSize').value),
                    frame: $('statsEdMapFrame').value || spec.view.map.frame,
                    scale: $('statsEdMapScale').value,
                    classes: Number($('statsEdMapClasses').value),
                },
            } : {}),
        },
    };
    // Filtres propres saisis : gardés en mémoire le temps de l'édition —
    // un aller-retour sur « Selon les filtres du tableau de bord » les
    // retrouve (onFilterModeChange) au lieu de repartir de ceux du tableau.
    if ($('statsEdFilterMode').value === 'own') state.editor.ownFilters = structuredClone(raw.filters);
    // Titre venu d'une question (« Nombre de trouvailles ») : il ne décrit
    // plus le graphique dès que la mesure ou le regroupement change. Tant
    // que l'utilisateur n'a pas écrit le sien, il redevient automatique.
    const content = raw.groupBy !== spec.groupBy || measureKey(raw.measure) !== measureKey(spec.measure)
        || raw.source !== spec.source || raw.extraSources.join() !== spec.extraSources.join();
    if (content && !state.editor.titleTouched) raw.title = '';
    // Passer à « au total » propose le chiffre clé ; le quitter, les barres.
    if (raw.groupBy === 'none' && spec.groupBy !== 'none') raw.view.chart = 'number';
    if (raw.groupBy !== 'none' && spec.view.chart === 'number') raw.view.chart = 'bar';
    // Grille D/T (carte de chaleur, grille de défi) passée en barres : toutes
    // ses cases, par ordre alphabétique (D1 / T1, D1 / T1,5… — D puis T).
    if (raw.groupBy === 'dt' && raw.view.chart === 'bar'
        && spec.groupBy === 'dt' && ['heatmap', 'challenge'].includes(spec.view.chart)) {
        raw.view.top = chartTopRange('dt')[1];
        raw.view.sort = 'label';
    }
    item.spec = normalizeChartSpec(raw);
    item.size = DASHBOARD_SIZES.includes($('statsEdSize').value) ? $('statsEdSize').value : item.size;
    item.height = DASHBOARD_HEIGHTS.includes($('statsEdHeight').value) ? $('statsEdHeight').value : (item.height || 'M');
    // Un chiffre clé devenu graphique quitte la petite taille (et
    // inversement), sauf si l'utilisateur a choisi la taille lui-même.
    if (!state.editor.sizeTouched) {
        const wasNumber = spec.view.chart === 'number';
        const isNumber = item.spec.view.chart === 'number';
        if (wasNumber && !isNumber && item.size === 'S') item.size = 'M';
        if (!wasNumber && isNumber) item.size = 'S';
    }
}

// Périodes superposées coupées à huit : l'aide sous « Périodes » propose
// le côte à côte (bouton btnStatsEdSideBySide → useSideBySide) et, pour des
// courbes, la mise en avant de la plus récente (→ useHighlight).
function syncOverlayHint(spec, result) {
    const show = overlayCutsPeriods(spec, result);
    $('statsEdOverlayHint').hidden = !show;
    if (show) {
        $('statsEdOverlayHintText').textContent = t('Superposées, seules les ${n} périodes les plus récentes sont affichées.',
            { n: result.periods.length });
        $('btnStatsEdHighlight').hidden = !highlightApplies(spec);
    }
}

export function useHighlight() {
    if (!state.editor) return;
    $('statsEdHighlight').checked = true;
    onEditorChange();
    $('statsEdHighlight').focus();
}

export function useSideBySide() {
    if (!state.editor) return;
    $('statsEdLayout').value = 'side';
    onEditorChange(null, 'layout');
    $('statsEdLayout').focus();
}

export function renderPreview() {
    if (!state.editor) return;
    const { spec } = state.editor.item;
    const dashboard = activeDashboard();
    // Le titre n'est plus rendu ici : le champ #statsEdTitle du cadre en
    // tient lieu (sa valeur, ou le titre automatique en indication — posé
    // dans syncEditorForm, une seule fois).
    const host = $('statsEdPreview');
    const number = $('statsEdPreviewNumber');
    // Même règle que la carte : une source en échec n'est pas un zéro —
    // l'aperçu affiche l'explication et la relance, pas une valeur fausse.
    const failed = chartSources(spec).filter((s) => state.sourceErrors.has(s));
    if (failed.length) {
        $('statsEdOverlayHint').hidden = true;
        state.previewChart?.dispose();
        state.previewChart = null;
        host.hidden = true;
        number.hidden = false;
        number.replaceChildren(unavailableBlock(failed));
        return;
    }
    const result = computeResult(spec, dashboard);
    syncOverlayHint(spec, result);
    if (spec.view.chart === 'number') {
        host.hidden = true;
        number.hidden = false;
        renderNumber(number, result, spec, dashboard);
        return;
    }
    number.hidden = true;
    host.hidden = false;
    host.style.setProperty('--stats-chart-height', HEIGHT_PIXELS[state.editor.item.height || 'M'] + 'px');
    state.previewChart = renderChartInto(host, result, spec);
    // Fenêtre redimensionnée : l'aperçu suit (calendrier redessiné).
    state.resizeObserver.observe(host);
}

// Cadrage d'une carte : automatique, monde, continents, puis tous les pays
// (noms de countries.json, chargé à la demande ; le menu se remplit à son
// arrivée, la valeur choisie restant affichée en attendant).
function fillMapFrameSelect(current) {
    const select = $('statsEdMapFrame');
    const auto = t('Automatique (zones avec des données)');
    const world = t('Monde entier');
    const continentsLabel = t('Continents');
    const countriesLabel = t('Pays');
    const continents = document.createElement('optgroup');
    continents.label = continentsLabel;
    continents.append(...MAP_CONTINENTS.map((id) => new Option(state.labels.continentName(id), id)));
    const countries = document.createElement('optgroup');
    countries.label = countriesLabel;
    const entry = loadFile('countries.json');
    const ids = entry.data
        ? entry.data.features.map((f) => f.properties.id)
        : [mapFrameCountry(current)].filter(Boolean);
    const locale = state.labels?.locale || document.documentElement.lang || 'fr';
    countries.append(...ids
        .map((id) => ({ id, name: zoneName(id) || id }))
        .sort((a, b) => a.name.localeCompare(b.name, locale))
        .map(({ id, name }) => new Option(name, 'country:' + id)));
    select.replaceChildren(new Option(auto, 'auto'), new Option(world, 'world'), continents, countries);
    select.value = current;
    if (!entry.data && !entry.error) {
        entry.promise?.then(() => {
            if (!$('statsEdMapFrameRow').hidden) fillMapFrameSelect(select.value || current);
        });
    }
}

// ---------------------------------------------------------------------------
// Réparations de la normalisation, dites et marquées (lot 5 du chantier UX)
// ---------------------------------------------------------------------------

// Valeurs que la normalisation peut recaler sans geste direct sur leur
// contrôle : relevées avant la relecture du formulaire (le spec est l'état
// recalé du tour précédent, auquel le formulaire est conforme), comparées
// après dans noteRepairs.
function captureReparable() {
    const { item } = state.editor;
    return {
        groupBy: item.spec.groupBy,
        splitBy: item.spec.splitBy,
        chart: item.spec.view.chart,
        layout: item.spec.compare.layout,
        align: item.spec.compare.align,
        normalize: item.spec.compare.normalize,
        size: item.size,
    };
}

// Contrôle à l'origine du changement → champ suivi qu'il commande : sa
// variation est le geste de l'utilisateur, pas une réparation.
const CAUSE_FIELDS = Object.freeze({
    statsEdGroupBy: 'groupBy',
    statsEdSplitBy: 'splitBy',
    statsEdLayout: 'layout',
    statsEdAlign: 'align',
    statsEdNormalize: 'normalize',
    statsEdSize: 'size',
});

function causeFieldOf(target) {
    if (!target?.id) return null;
    // Les types se choisissent par bouton (#statsEdChart-<type>) : leur
    // conteneur ne porte pas le changement dans CAUSE_FIELDS.
    if (target.closest?.('#statsEdChart')) return 'chart';
    return CAUSE_FIELDS[target.id] || null;
}

// Contrôle qui reçoit le flash d'une réparation : le menu recalé — le
// bouton du type pour le graphique.
const REPAIR_TARGETS = Object.freeze({
    groupBy: () => 'statsEdGroupBy',
    splitBy: () => 'statsEdSplitBy',
    chart: (after) => 'statsEdChart-' + after.chart,
    layout: () => 'statsEdLayout',
    align: () => 'statsEdAlign',
    normalize: () => 'statsEdNormalize',
    size: () => 'statsEdSize',
});

let repairFlashTimer = null;

function clearRepairFlash() {
    if (repairFlashTimer) {
        clearTimeout(repairFlashTimer);
        repairFlashTimer = null;
    }
    for (const el of document.querySelectorAll('.stats-ed-flash')) el.classList.remove('stats-ed-flash');
}

// Après chaque relecture + normalisation : ce qui a changé sans geste direct
// sur son contrôle est une réparation — dite dans #statsEdRepairNote
// (aria-live) et marquée d'un bref flash sur le contrôle recalé. Un
// changement qui ne répare rien efface la note.
function noteRepairs(before, causeField) {
    const { item } = state.editor;
    // severalSeries / normalizeChoices : une réparation dont le contrôle est
    // masqué (bloc Comparaison absent sans plusieurs séries, menu « Unité »
    // masqué quand une seule unité est permise) n'est pas annoncée —
    // repairMessages les filtre.
    const after = {
        ...captureReparable(),
        measureOp: item.spec.measure.op,
        severalSeries: hasSeveralSeries(item.spec),
        normalizeChoices: allowedNormalize(item.spec).length,
    };
    const repairs = repairMessages(before, after, state.labels)
        .filter((repair) => repair.field !== causeField);
    const note = $('statsEdRepairNote');
    note.hidden = !repairs.length;
    note.textContent = repairs.map((repair) => repair.text).join(' ');
    clearRepairFlash();
    if (!repairs.length || state.reduceMotion) return;
    for (const repair of repairs) {
        const id = REPAIR_TARGETS[repair.field]?.(after);
        if (id) document.getElementById(id)?.classList.add('stats-ed-flash');
    }
    repairFlashTimer = setTimeout(clearRepairFlash, 1200);
}

// Réinitialise note et flash (ouverture de l'éditeur : rien n'a encore été
// réparé — le premier syncEditorForm ne passe pas par onEditorChange).
function resetRepairNote() {
    const note = $('statsEdRepairNote');
    note.hidden = true;
    note.textContent = '';
    clearRepairFlash();
}

export function onEditorChange(event, causeField) {
    // Un menu de périodes demande « Personnalisée… » : la modale de bornes
    // prend le relais ; le formulaire sera relu au choix effectif.
    if (pickRangeIfCustom(event?.target)) return;
    // Les lignes « comparé à » et « et dans » sont reconstruites sous les
    // mêmes ids : le menu qui avait le focus est détruit avec sa ligne et
    // la navigation clavier repartait du haut de la modale. Le focus est
    // rendu au remplaçant (un focus() ne déclenche pas « change »).
    const focused = document.activeElement;
    const before = captureReparable();
    readEditorForm();
    syncEditorForm();
    syncEditorFilters();
    renderPreview();
    noteRepairs(before, causeField !== undefined ? causeField : causeFieldOf(event?.target));
    if (focused?.id && !focused.isConnected) document.getElementById(focused.id)?.focus();
}

// « Comparer à une autre période » : ajoute « la période précédente » (de
// la dernière de la liste), le choix le plus courant.
export function addComparePeriod() {
    if (!state.editor) return;
    const before = captureReparable();
    readEditorForm();
    const { item } = state.editor;
    const periods = item.spec.periods ? [...item.spec.periods] : [{ kind: 'dashboard' }];
    if (periods.length >= MAX_SERIES) return;
    const next = nextComparePeriod(item.spec, activeDashboard(), { extent: dashboardExtent(), today: dataToday() });
    if (!next) return;
    periods.push(next);
    item.spec = normalizeChartSpec({ ...item.spec, periods });
    syncEditorForm();
    renderPreview();
    noteRepairs(before, null);
    $('statsEdCompare' + (periods.length - 2))?.focus();
}

export function onCompareListClick(event) {
    const button = event.target.closest('[data-remove-compare]');
    if (!button || !state.editor) return;
    const before = captureReparable();
    readEditorForm();
    const { item } = state.editor;
    const periods = [...(item.spec.periods || [])];
    periods.splice(Number(button.dataset.removeCompare) + 1, 1);
    item.spec = normalizeChartSpec({ ...item.spec, periods });
    syncEditorForm();
    renderPreview();
    noteRepairs(before, null);
    $('btnStatsEdAddCompare').focus();
}

export function openEditor({ mode, index = -1, item }) {
    // Un titre qui n'est celui d'aucune question de la galerie (dans la
    // langue affichée) est présumé écrit par l'utilisateur : il survit à un
    // changement de mesure, de regroupement ou de source — alors que le
    // titre d'une question redevient automatique (il ne décrivait plus le
    // graphique). Voir readEditorForm.
    const questionTitle = QUESTIONS.some((q) => state.labels.question(q.id).title === item.spec?.title);
    // Comparaisons sans effet (« la période précédente » de « Toute la
    // période ») retirées d'office : la phrase ne montre que ce qui compte,
    // la carte les perd à l'enregistrement.
    const clean = structuredClone(item);
    if (clean.spec) {
        const periods = withoutVoidCompares(clean.spec, activeDashboard(), { extent: dashboardExtent(), today: dataToday() });
        if (periods !== clean.spec.periods) clean.spec = normalizeChartSpec({ ...clean.spec, periods });
    }
    state.editor = {
        mode, index, item: clean,
        titleTouched: Boolean(item.spec?.title) && !questionTitle, sizeTouched: false,
        // Filtres propres — d'abord ceux du graphique, puis ceux saisis
        // pendant l'édition : mémoire de la session d'édition (rien de
        // persisté), pour qu'un aller-retour sur « Selon les filtres du
        // tableau de bord » ne les perde pas (onFilterModeChange).
        ownFilters: clean.spec?.filters ? structuredClone(clean.spec.filters) : null,
        // Contenu à l'ouverture : sert à distinguer une fermeture qui perd
        // des modifications (confirmation) d'une sortie sans changement.
        snapshot: JSON.stringify(clean), discard: false,
    };
    $('statsEditorTitle').textContent = mode === 'new' ? t('Nouveau graphique') : t('Modifier le graphique');
    resetRepairNote();
    syncEditorForm();
    syncEditorFilters({ rebuild: true });
    // Section des filtres ouverte d'office quand le graphique en a ;
    // « Objectif » ouverte quand il en a un (ou une projection) ; « Dans le
    // tableau de bord » ouverte à la création (la taille se choisit alors —
    // en modification, elle est déjà réglable par le coin de la carte).
    $('statsEdFiltersSection').open = state.editor.item.spec.filters !== null;
    $('statsEdGoalSection').open = Boolean(item.spec?.goal || item.spec?.view?.projection || item.spec?.view?.milestones);
    $('statsEdCardSection').open = mode === 'new';
    const modal = getBsModal('statsEditorModal');
    modal?.show();
}

export function saveEditor() {
    if (!state.editor) return;
    readEditorForm();
    const { mode, index, item } = state.editor;
    const dashboard = activeDashboard();
    // Enregistrer n'est pas une perte : la fermeture ne demande rien.
    // hideBsModal (pas hide() nu) : Bootstrap ignore hide() tant que le
    // fondu d'ouverture n'est pas fini (_isTransitioning) — un « Enregistrer »
    // très rapide laissait la modale ouverte.
    state.editor.discard = true;
    hideBsModal('statsEditorModal');
    if (mode === 'new') {
        if (dashboard.items.length >= MAX_ITEMS) return;
        withUndo(t('Graphique ajouté.'), () => dashboard.items.push(item));
        // Même geste qu'à l'ajout depuis la galerie : la nouvelle carte
        // rejoint la vue (elle peut naître tout en bas du tableau).
        $('statsGrid').querySelector(cardSelector(item.spec.id))
            ?.scrollIntoView({ block: 'nearest', behavior: state.reduceMotion ? 'auto' : 'smooth' });
    } else if (dashboard.items[index]) {
        withUndo(t('Graphique enregistré.'), () => { dashboard.items[index] = item; });
    }
}

