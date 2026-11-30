// Éditeur de graphique de la page Statistiques : récapitulatifs des sections
// repliables, affichés dans leur <summary> — une section fermée dit ce qu'elle
// contient (lot 4 du chantier UX, docs/notes/README_TODO_ux_editeur_graphique.md).
// Module pur (ni DOM ni index.js dans la chaîne), testé par
// tests/js/stats_editor_model.test.mjs.
//
// `labels` : l'objet de chart_labels.mjs › makeLabels — il porte `t`, qui
// traduit les chaînes propres au récapitulatif. Dans la page, l'appelant peut
// lier `filterValue` à attributeName (noms d'attributs lus des données) :
// { ...state.labels, filterValue: filterValueLabel }.
//
// Rien à dire → null : le récapitulatif n'est pas affiché du tout. La section
// « Filtres » fait exception : en héritage, « ceux du tableau de bord » est
// toujours dit — c'est un choix (l'autre étant « propres »), pas un défaut.

import { describeFilters } from './chart_filters.mjs';
import { CHART_SPEC_DEFAULTS } from './chart_spec.mjs';
import { ELAPSED_UNITS } from './chart_query.mjs';

const join = (parts) => (parts.length ? parts.join(' · ') : null);

// Résumé des filtres propres, même forme que la pastille des cartes
// (stats_page_cards.js › .stats-card-scope) : « champ : valeurs » joints
// par « · » ; une sélection vide ignore quand même ceux du tableau — dit.
function filtersRecap(spec, labels) {
    if (spec.filters === null) return labels.t('ceux du tableau de bord');
    const described = describeFilters(spec.filters, (field, value) => labels.filterValue(field, value))
        .map(({ field, values }) => labels.filterField(field) + ' : ' + values.join(', '));
    return described.length ? described.join(' · ') : labels.t('aucun — les filtres du tableau sont ignorés');
}

// « Valeurs et tri » : unité, nombre de valeurs, ordre, empilement — seulement
// ce qui s'écarte du défaut.
function valuesRecap(spec, labels) {
    const { t } = labels;
    const parts = [];
    if (spec.compare.normalize !== 'none') parts.push(labels.normalize(spec.compare.normalize));
    if (spec.view.top !== CHART_SPEC_DEFAULTS.view.top) parts.push(t('${n} premières', { n: spec.view.top }));
    if (spec.view.sort === 'value') parts.push(t('du plus grand au plus petit'));
    else if (spec.view.sort === 'label') parts.push(t('alphabétique'));
    if (spec.view.stack) parts.push(t('empilées'));
    return join(parts);
}

// « Apparence » : valeurs affichées, barres horizontales, palette, lissage,
// échelle log, record — seulement ce qui s'écarte du défaut.
function appearanceRecap(spec, labels) {
    const { t } = labels;
    const parts = [];
    if (spec.view.labels) parts.push(t('valeurs affichées'));
    if (spec.view.orientation === 'horizontal') parts.push(t('horizontales'));
    if (spec.view.palette !== 'auto') parts.push(labels.palette(spec.view.palette));
    if (spec.view.smooth) parts.push(t('lissée'));
    if (spec.view.log) parts.push(t('échelle log'));
    if (spec.view.record) parts.push(t('record'));
    return join(parts);
}

// « Objectif » : la valeur formatée, « + projection » le cas échéant ; la
// projection seule (sans objectif) se dit aussi. Rien → null, comme les
// autres sections (la règle commune prime sur le « aucun » de la maquette).
function goalRecap(spec, labels) {
    const { t } = labels;
    let base = null;
    if (spec.goal) {
        const value = labels.formatValue(spec.goal.value, spec.measure);
        base = spec.view.projection ? t('${value} + projection', { value }) : value;
    } else if (spec.view.projection) {
        base = t('projection');
    }
    // Caps franchis sur la courbe : dits aussi, seuls ou à la suite.
    if (!spec.view.milestones) return base;
    const caps = t('caps');
    return base ? `${base} · ${caps}` : caps;
}

// « Dans le tableau de bord » : la taille, et la hauteur quand elle sort de
// l'ordinaire (pas pour un chiffre clé, qui n'a pas de hauteur réglable).
function cardRecap(spec, item, labels) {
    const { t } = labels;
    const parts = [labels.size(item.size)];
    if ((item.height || 'M') === 'L' && spec.view.chart !== 'number') parts.push(t('grande hauteur'));
    return join(parts);
}

// Réparations de la normalisation à dire à l'utilisateur (lot 5 du chantier
// UX : un réglage qu'on n'a pas touché ne change plus silencieusement).
// `before` / `after` : les valeurs suivies avant / après relecture du
// formulaire — { groupBy, splitBy, chart, layout, align, normalize, size } —
// `after` portant aussi measureOp (motif « un cumul suit le temps »),
// severalSeries (le bloc Comparaison est-il visible ?) et normalizeChoices
// (nombre d'unités permises : une seule masque le menu « Unité »).
// Résultat : une liste de { field, text } dans l'ordre de la phrase, vide
// quand rien n'a été réparé. Le champ à l'origine du changement (le contrôle
// manipulé) est retiré par l'appelant, qui connaît le geste.
//
// Une réparation sur un réglage dont le contrôle est masqué n'est pas dite :
// sans plusieurs séries, présentation et alignement sont sans effet et le
// bloc Comparaison entier est invisible — annoncer leur recalage tromperait
// (rien ne change à l'écran). Même silence pour l'unité quand une seule est
// permise. L'information absente n'efface rien (appelant simple, tests).
export function repairMessages(before, after, labels) {
    const { t } = labels;
    const out = [];
    const comparisonVisible = after.severalSeries !== false;
    const normalizeVisible = after.normalizeChoices === undefined || after.normalizeChoices >= 2;
    if (before.groupBy !== after.groupBy) {
        const group = labels.groupPhrase(after.groupBy);
        // Le motif n'est expliqué que pour les cas connus ; sinon la phrase
        // courte suffit.
        out.push({ field: 'groupBy', text: after.measureOp === 'cumulative'
            ? t('Regroupement passé à « ${group} » : un cumul suit le temps.', { group })
            : t('Regroupement passé à « ${group} ».', { group }) });
    }
    // Un découpage incompatible ne survit pas à la normalisation : repli
    // null, jamais une autre dimension — la réparation est toujours un retrait.
    if ((before.splitBy || null) !== (after.splitBy || null) && !after.splitBy) {
        out.push({ field: 'splitBy', text: t('Découpage retiré.') });
    }
    if (before.chart !== after.chart) {
        const chart = labels.chart(after.chart);
        out.push({ field: 'chart', text: after.chart === 'number' && after.groupBy === 'none'
            ? t('Graphique passé en ${chart} : « au total » tient en un nombre.', { chart })
            : t('Graphique passé en ${chart}.', { chart }) });
    }
    if (before.layout !== after.layout && comparisonVisible) {
        const layout = labels.layout(after.layout);
        out.push({ field: 'layout', text: before.layout === 'delta'
            ? t("Présentation passée à « ${layout} » : l'écart oppose exactement deux séries.", { layout })
            : t('Présentation passée à « ${layout} ».', { layout }) });
    }
    if (before.align !== after.align && comparisonVisible) {
        const align = labels.align(after.align, ELAPSED_UNITS[after.groupBy]);
        out.push({ field: 'align', text: t('Alignement passé à « ${align} ».', { align }) });
    }
    if (before.normalize !== after.normalize && normalizeVisible) {
        const normalize = labels.normalize(after.normalize);
        out.push({ field: 'normalize', text: t('Unité passée à « ${normalize} ».', { normalize }) });
    }
    if (before.size !== after.size) {
        out.push({ field: 'size', text: t('Taille passée à ${size}.', { size: labels.size(after.size) }) });
    }
    return out;
}

// Récapitulatif de chaque section repliable de l'éditeur : la chaîne à
// afficher dans le <summary>, ou null quand tout est au défaut (rien à dire).
export function editorRecaps(spec, item, labels) {
    return {
        filters: filtersRecap(spec, labels),
        values: valuesRecap(spec, labels),
        appearance: appearanceRecap(spec, labels),
        goal: goalRecap(spec, labels),
        card: cardRecap(spec, item, labels),
    };
}
