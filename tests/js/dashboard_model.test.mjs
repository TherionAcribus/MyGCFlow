// Tableaux de bord de la page Statistiques (static/js/dashboard_model.mjs)
// et libellés (static/js/chart_labels.mjs).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    DASHBOARDS_VERSION,
    CACHE_SHEET_QUESTIONS, DEFAULT_POSES_QUESTIONS, DEFAULT_QUESTIONS, SIZE_COLUMNS,
    dashboardFilters, focusCaches, normalizeFocus,
    MAX_ITEMS,
    QUESTIONS,
    defaultDocument,
    effectiveQueryOptions,
    hasOwnPeriod,
    itemFromQuestion,
    normalizeDashboard,
    normalizeDocument,
    normalizeItem,
    numberContext,
    questionsInDashboard,
    trailingColumns,
    QUESTION_GROUPS,
    chartPeriodChoices,
    comparePeriodChoices,
    nextComparePeriod,
    withoutVoidCompares,
    periodChoices,
    periodOfValue,
    periodValue,
    eachBoundDate,
    eachBoundValue,
    eachBoundValues,
    pickedDefaults,
    withEachBounds,
} from '../../static/js/dashboard_model.mjs';
import {
    CHART_SPEC_VERSION, SIDE_MAX_FRAMES, allowedCharts, normalizePeriod, normalizePeriods, periodIsMultiple, periodsAreMultiple,
} from '../../static/js/chart_spec.mjs';
import { expandPeriods, periodYields } from '../../static/js/chart_periods.mjs';
import { GROUP_CHOICES, MEASURE_CHOICES, makeLabels, measureKey, measureOfKey } from '../../static/js/chart_labels.mjs';
import { dayNumber } from '../../static/js/stats_model.mjs';

let counter = 0;
const seqId = () => `abc${String(counter++).padStart(4, '0')}`;
const day = (y, m, d) => dayNumber({ y, m, d });

test('document par défaut : un tableau, les questions de départ, titres posés', () => {
    const doc = defaultDocument({ newId: seqId, name: 'Mon tableau', titleOf: (id) => `Q ${id}` });
    assert.equal(doc.v, DASHBOARDS_VERSION);
    assert.equal(doc.dashboards.length, 1);
    assert.equal(doc.active, doc.dashboards[0].id);
    const dashboard = doc.dashboards[0];
    assert.equal(dashboard.name, 'Mon tableau');
    assert.deepEqual(dashboard.period, { kind: 'all' });
    assert.deepEqual(dashboard.items.map((item) => item.spec.title), DEFAULT_QUESTIONS.map((id) => `Q ${id}`));
    // Le document par défaut est déjà normalisé.
    assert.deepEqual(normalizeDocument(JSON.parse(JSON.stringify(doc))), doc);
});

test('chaque question donne un graphique valide, dessinable au lot 1', () => {
    const ids = new Set();
    for (const question of QUESTIONS) {
        assert.ok(!ids.has(question.id), question.id);
        ids.add(question.id);
        const item = itemFromQuestion(question.id, { newId: seqId, dataset: 7 });
        assert.equal(item.size, question.size);
        assert.equal(item.spec.v, CHART_SPEC_VERSION);
        assert.ok(allowedCharts(item.spec).includes(item.spec.view.chart), question.id);
        assert.ok(['bar', 'line', 'area', 'donut', 'number', 'heatmap', 'challenge', 'map', 'bump', 'lifeline'].includes(item.spec.view.chart), question.id);
        // La question garde sa source (et son jeu, pour Évolution).
        assert.equal(item.spec.source, (question.spec.source || 'finds').replace('evolution:1', 'evolution:7'), question.id);
        assert.match(question.icon, /^ti-[a-z0-9-]+$/);
        // Jamais réparée en silence : mesure, regroupements, filtres et
        // graphique de la question survivent à la normalisation.
        const raw = question.spec;
        assert.deepEqual(item.spec.measure, raw.measure || { op: 'count' }, question.id);
        assert.equal(item.spec.groupBy, raw.groupBy, question.id);
        assert.equal(item.spec.splitBy, raw.splitBy ?? null, question.id);
        assert.deepEqual(item.spec.filters, raw.filters ?? null, question.id);
        if (raw.view?.chart) assert.equal(item.spec.view.chart, raw.view.chart, question.id);
    }
    assert.equal(itemFromQuestion('bogus'), null);
    for (const id of DEFAULT_QUESTIONS) assert.ok(ids.has(id), id);
    for (const question of QUESTIONS) assert.ok(QUESTION_GROUPS.includes(question.group), question.id);
});

test('questions de comparaison : périodes relatives gardées telles quelles', () => {
    const ahead = itemFromQuestion('ahead', { newId: seqId }).spec;
    assert.deepEqual(ahead.periods, [{ kind: 'current', unit: 'year' }, { kind: 'previous' }]);
    assert.equal(ahead.compare.toDate, false);
    const delta = itemFromQuestion('year_delta', { newId: seqId }).spec;
    assert.equal(delta.compare.layout, 'delta');
    // Le mois en cours contre le même nombre de jours l'an dernier.
    assert.equal(delta.compare.toDate, true);
    assert.equal(itemFromQuestion('types_vs_last', { newId: seqId }).spec.compare.layout, 'side');
    assert.deepEqual(itemFromQuestion('all_years', { newId: seqId }).spec.periods, [{ kind: 'each', unit: 'year' }]);
});

test('période du tableau de bord comparée : remplacée au calcul, pas de pastille', () => {
    const spec = { periods: [{ kind: 'dashboard' }, { kind: 'previous' }], filters: null };
    const dashboard = { period: { kind: 'year', year: 2024 }, filters: {} };
    assert.deepEqual(effectiveQueryOptions(spec, dashboard).periods, [{ kind: 'year', year: 2024 }, { kind: 'previous' }]);
    assert.equal(hasOwnPeriod(spec), false);
    assert.equal(hasOwnPeriod({ periods: [{ kind: 'year', year: 2024 }, { kind: 'previous' }] }), true);
});

test('élément : taille inconnue → M, description future écartée', () => {
    assert.equal(normalizeItem({ size: 'XXL', spec: {} }, seqId).size, 'M');
    assert.equal(normalizeItem({ size: 'S', spec: { v: CHART_SPEC_VERSION + 1 } }), null);
    assert.equal(normalizeItem('x'), null);
});

test('tableau : nom aplati, période par défaut, identifiants de graphiques uniques, plafond', () => {
    const items = Array.from({ length: MAX_ITEMS + 3 }, () => ({ spec: { id: 'deadbeef' } }));
    const dashboard = normalizeDashboard({ id: 'bad id', name: '  Mes\nstats ', period: { kind: 'week' }, items },
        { newId: seqId, defaultName: 'Défaut' });
    assert.match(dashboard.id, /^abc/);
    assert.equal(dashboard.name, 'Mes stats');
    assert.deepEqual(dashboard.period, { kind: 'all' });
    assert.deepEqual(dashboard.filters, {});
    assert.equal(dashboard.items.length, MAX_ITEMS);
    assert.equal(new Set(dashboard.items.map((item) => item.spec.id)).size, MAX_ITEMS);
    assert.equal(normalizeDashboard({ name: '' }, { newId: seqId, defaultName: 'Défaut' }).name, 'Défaut');
});

test('document : version inconnue ou vide → null, tableau actif retrouvé ou le premier', () => {
    assert.equal(normalizeDocument(null), null);
    assert.equal(normalizeDocument({ v: 2, dashboards: [{}] }), null);
    assert.equal(normalizeDocument({ v: 1, dashboards: [] }), null);
    const doc = normalizeDocument({ v: 1, active: 'nope', dashboards: [{ id: 'aaaaaa' }, { id: 'bbbbbb' }] });
    assert.equal(doc.active, 'aaaaaa');
    const dup = normalizeDocument({ v: 1, active: 'bbbbbb', dashboards: [{ id: 'bbbbbb' }, { id: 'bbbbbb' }] }, { newId: seqId });
    assert.equal(dup.active, 'bbbbbb');
    assert.notEqual(dup.dashboards[1].id, 'bbbbbb');
});

test('héritage : périodes et filtres du graphique, sinon du tableau de bord', () => {
    const dashboard = { period: { kind: 'year', year: 2024 }, filters: { country: ['France'] } };
    const inherited = itemFromQuestion('months', { newId: seqId }).spec;
    assert.equal(hasOwnPeriod(inherited), false);
    assert.deepEqual(effectiveQueryOptions(inherited, dashboard), {
        periods: [{ kind: 'year', year: 2024 }],
        filters: { country: ['France'] },
    });
    const own = itemFromQuestion('by_year', { newId: seqId }).spec;
    assert.equal(hasOwnPeriod(own), true);
    assert.deepEqual(effectiveQueryOptions(own, dashboard).periods, [{ kind: 'all' }]);
    assert.deepEqual(effectiveQueryOptions(inherited, null), { periods: [{ kind: 'all' }], filters: {} });
});

test('périodes proposées : tout, 12 mois, année et mois en cours, puis les années passées', () => {
    const choices = periodChoices({ first: day(2021, 5, 1), last: day(2026, 1, 6) }, day(2026, 11, 8));
    assert.deepEqual(choices, [
        { kind: 'all' },
        { kind: 'rolling', unit: 'month', count: 12 },
        { kind: 'current', unit: 'year' },
        { kind: 'current', unit: 'month' },
        { kind: 'year', year: 2025 },
        { kind: 'year', year: 2024 },
        { kind: 'year', year: 2023 },
        { kind: 'year', year: 2022 },
        { kind: 'year', year: 2021 },
    ]);
    assert.equal(periodChoices(null, day(2026, 11, 8)).length, 4);
    const chart = chartPeriodChoices(null, day(2026, 11, 8));
    assert.deepEqual(chart.slice(-2), [{ kind: 'each', unit: 'year' }, { kind: 'each', unit: 'month' }]);
    assert.deepEqual(comparePeriodChoices(null, day(2026, 11, 8))[0], { kind: 'previous' });
    for (const period of choices) assert.deepEqual(periodOfValue(periodValue(period)), period);
    assert.equal(periodValue(null), '');
    assert.equal(periodOfValue(''), null);
    assert.equal(periodOfValue('{pas du json'), null);
});

test('comparaisons : « la période précédente » enchaînée remonte le temps, sans effet après « Toute la période »', () => {
    const extent = { first: day(2001, 5, 1), last: day(2026, 11, 20) };
    const today = day(2026, 11, 30);
    const opts = { extent, today };
    const prev = { kind: 'previous' };
    // Chaînées derrière une année : 2026, 2025, 2024, 2023.
    assert.deepEqual(periodYields([{ kind: 'current', unit: 'year' }, prev, prev, prev], opts), [1, 1, 1, 1]);
    const chained = expandPeriods([{ kind: 'current', unit: 'year' }, prev, prev], opts).periods.map((e) => e.as.year);
    assert.deepEqual(chained, [2026, 2025, 2024]);
    // Derrière « Toute la période » : rien (pas de pas).
    assert.deepEqual(periodYields([{ kind: 'all' }, prev, prev], opts), [1, 0, 0]);
    // Une année après une précédente vide repart d'elle-même.
    assert.deepEqual(periodYields([{ kind: 'all' }, prev, { kind: 'year', year: 2024 }, prev], opts), [1, 0, 1, 1]);

    // Le cas relevé : période du tableau = tout, sept « précédente » vides.
    const dashboard = { period: { kind: 'all' } };
    const spec = { periods: [{ kind: 'dashboard' }, ...Array(7).fill(prev)] };
    assert.deepEqual(withoutVoidCompares(spec, dashboard, opts), [{ kind: 'dashboard' }]);
    // Sur l'année en cours, elles comptent : rien de retiré (même liste).
    const yearly = { period: { kind: 'current', unit: 'year' } };
    assert.equal(withoutVoidCompares(spec, yearly, opts), spec.periods);
    // Héritée ou seule : intacte.
    assert.equal(withoutVoidCompares({ periods: null }, dashboard, opts), null);

    // « Comparer à une autre période » : la précédente quand elle existe…
    assert.deepEqual(nextComparePeriod({ periods: null }, yearly, opts), prev);
    assert.deepEqual(nextComparePeriod({ periods: [{ kind: 'current', unit: 'year' }, prev] }, dashboard, opts), prev);
    // … sinon la première proposition utile qui n'est pas déjà là.
    assert.deepEqual(nextComparePeriod({ periods: null }, dashboard, opts), { kind: 'rolling', unit: 'month', count: 12 });
    const after = nextComparePeriod({ periods: [{ kind: 'all' }, { kind: 'rolling', unit: 'month', count: 12 }, prev] }, dashboard, opts);
    // 12 derniers mois → 12 mois d'avant : la précédente redevient possible.
    assert.deepEqual(after, prev);
    assert.deepEqual(
        nextComparePeriod({ periods: [{ kind: 'all' }, { kind: 'rolling', unit: 'month', count: 12, label: 'Récent' }] }, dashboard, opts),
        prev,
    );
    // Lancement et survie ne comparent pas de périodes : rien à proposer.
    assert.equal(nextComparePeriod({ measure: { op: 'launch' }, periods: [{ kind: 'all' }] }, dashboard, opts), null);
    assert.equal(nextComparePeriod({ measure: { op: 'survival' }, periods: [{ kind: 'all' }] }, dashboard, opts), null);
});

test('périodes en double écartées, sauf « la période précédente » (enchaînée)', () => {
    const prev = { kind: 'previous' };
    assert.deepEqual(normalizePeriods([{ kind: 'year', year: 2024 }, { kind: 'year', year: '2024' }, { kind: 'year', year: 2023 }]),
        [{ kind: 'year', year: 2024 }, { kind: 'year', year: 2023 }]);
    // Même période, autre libellé : un doublon aussi (la première reste).
    assert.deepEqual(normalizePeriods([{ kind: 'all' }, { kind: 'year', year: 2024, label: 'A' }, { kind: 'year', year: 2024, label: 'B' }]),
        [{ kind: 'all' }, { kind: 'year', year: 2024, label: 'A' }]);
    assert.deepEqual(normalizePeriods([{ kind: 'current', unit: 'year' }, prev, prev, prev]),
        [{ kind: 'current', unit: 'year' }, prev, prev, prev]);
    assert.deepEqual(normalizePeriods([{ kind: 'dashboard' }, { kind: 'dashboard' }]), null);
});

test('libellés : mesures et regroupements du menu, clés aller-retour', () => {
    for (const choice of MEASURE_CHOICES) {
        assert.equal(measureKey(choice.measure), choice.key);
        assert.deepEqual(measureOfKey(choice.key), choice.measure);
    }
    assert.deepEqual(measureOfKey('bogus'), { op: 'count' });
    const labels = makeLabels({ locale: 'fr' });
    for (const choice of MEASURE_CHOICES) {
        assert.notEqual(labels.measurePhrase(choice.key), choice.key, choice.key);
        assert.ok(labels.measureName(choice.measure));
    }
    for (const { family, dims } of GROUP_CHOICES) {
        assert.notEqual(labels.groupFamily(family), family);
        for (const dim of dims) {
            assert.notEqual(labels.groupPhrase(dim), dim, dim);
            assert.notEqual(labels.dimension(dim), dim, dim);
        }
    }
    for (const question of QUESTIONS) assert.notEqual(labels.question(question.id).title, question.id);
});

test('libellés : clés d\'axe, périodes et valeurs en français', () => {
    const labels = makeLabels({ locale: 'fr' });
    assert.equal(labels.axisLabel('year', 2024), '2024');
    assert.equal(labels.axisLabel('quarter', 20242), 'T2 2024');
    assert.equal(labels.axisLabel('month_of_year', 3, { long: true }), 'mars');
    assert.equal(labels.axisLabel('weekday', 1, { long: true }), 'lundi');
    assert.equal(labels.axisLabel('weekday', 7, { long: true }), 'dimanche');
    assert.equal(labels.axisLabel('day_of_year', 60), '29 févr.');
    assert.equal(labels.axisLabel('week_of_year', 12), 'S12');
    assert.equal(labels.axisLabel('dt', '1.5|2'), 'D1,5 / T2');
    assert.equal(labels.axisLabel('age', 0), 'Le jour même');
    assert.equal(labels.axisLabel('cache_type', '__others__'), 'Autres');
    assert.equal(labels.axisLabel('owner', 'unknown'), 'Inconnu');
    assert.equal(labels.axisLabel('attribute', '6', { attributeName: () => 'Kids' }), 'Kids');
    assert.equal(labels.periodLabel({ period: { kind: 'all' } }), 'Toute la période');
    assert.equal(labels.periodLabel({ period: { kind: 'year', year: 2024 }, year: 2024 }), '2024');
    assert.equal(labels.periodLabel({ period: { kind: 'rolling', unit: 'month', count: 12 } }), 'Les 12 derniers mois');
    assert.equal(labels.periodLabel({ period: { kind: 'year', year: 2024, label: 'Mon année' }, year: 2024 }), 'Mon année');
    assert.equal(labels.periodChoiceLabel(null), 'Période du tableau de bord');
    // Libellé affiché : « Toute la période » nommée par ses années ; une
    // période déjà précise, un libellé personnalisé ou l'absence d'étendue
    // gardent le libellé du menu.
    const span = (a, b) => ({ from: dayNumber({ y: a, m: 5, d: 3 }), to: dayNumber({ y: b, m: 11, d: 8 }) });
    assert.equal(labels.periodShownLabel({ kind: 'all' }, span(2012, 2026)), '2012 – 2026');
    assert.equal(labels.periodShownLabel({ kind: 'all' }, span(2026, 2026)), '2026');
    assert.equal(labels.periodShownLabel({ kind: 'all' }, null), 'Toute la période');
    assert.equal(labels.periodShownLabel({ kind: 'all', label: 'Depuis toujours' }, span(2012, 2026)), 'Depuis toujours');
    assert.equal(labels.periodShownLabel({ kind: 'year', year: 2024 }, span(2012, 2026)), '2024');
    assert.equal(labels.periodShownLabel({ kind: 'range', from: '2025-03-01', to: '2025-06-30' }, span(2012, 2026)), '1 mars 2025 – 30 juin 2025');
    assert.equal(labels.formatValue(2.345, { op: 'mean', field: 'difficulty' }), '2,3');
    assert.equal(labels.formatValue(410.4, { op: 'mean', field: 'age' }), '410 j');
    // Mes poses : taux en pourcentage, types de logs, visiteurs.
    assert.equal(labels.formatValue(33.333, { op: 'mean', field: 'fav_rate' }).replace(/\s/g, ' '), '33,3 %');
    assert.equal(labels.formatValue(50, { op: 'mean', field: 'dnf_rate' }, { bare: true }), '50,0');
    assert.equal(labels.valueUnit({ op: 'mean', field: 'dnf_rate' }), '%');
    assert.equal(labels.axisLabel('log_kind', 'alert'), "Alerte (besoin d'entretien)");
    assert.equal(labels.axisLabel('newcomer', 'new'), 'Nouveau visiteur');
    assert.equal(labels.filterValue('log_kind', 'maintenance'), 'Entretien du propriétaire');
    assert.equal(labels.formatValue(null, { op: 'count' }), '—');
    assert.equal(labels.defaultTitle({ measure: { op: 'count' }, groupBy: 'year' }), 'Trouvailles par année');
    assert.equal(labels.defaultTitle({ measure: { op: 'count' }, groupBy: 'none' }), 'Trouvailles');
});

test('libellés de comparaison : en cours, coupée, rang depuis le début', () => {
    const labels = makeLabels({ locale: 'fr' });
    const entry = { period: { kind: 'current', unit: 'year' }, as: { kind: 'year', year: 2026 }, ongoing: true };
    assert.equal(labels.seriesPeriodLabel(entry), '2026 (en cours)');
    const cut = { period: { kind: 'previous' }, as: { kind: 'year', year: 2025 }, cut: true, to: dayNumber({ y: 2025, m: 11, d: 8 }) };
    assert.equal(labels.seriesPeriodLabel(cut), '2025 (au 8 nov.)');
    assert.equal(labels.periodLabel(cut), '2025');
    assert.equal(labels.elapsedLabel('month', 0), 'Mois 1');
    const before = { period: { kind: 'previous' }, as: { kind: 'previous_rolling', unit: 'month', count: 12 } };
    assert.equal(labels.periodLabel(before), 'Les 12 mois précédents');
    assert.equal(labels.comparedTo(before), 'par rapport aux 12 mois précédents');
    assert.equal(labels.comparedTo({ period: { kind: 'year', year: 2025 }, as: { kind: 'year', year: 2025 } }), 'par rapport à 2025');
    assert.equal(labels.elapsedLabel('day', 9), 'Jour 10');
    assert.equal(labels.periodChoiceLabel({ kind: 'previous' }), 'La période précédente');
    assert.equal(labels.periodChoiceLabel({ kind: 'current', unit: 'month' }), 'Ce mois-ci');
    // « Depuis le début » : nommée par sa fin.
    assert.equal(labels.periodChoiceLabel({ kind: 'year', year: 2011, upTo: true }), "Jusqu'à fin 2011");
    assert.equal(labels.periodChoiceLabel({ kind: 'month', year: 2025, month: 3, upTo: true }), "Jusqu'à fin mars 2025");
    assert.equal(labels.periodChoiceLabel({ kind: 'current', unit: 'year', upTo: true }), "Jusqu'à aujourd'hui");
    assert.equal(labels.periodChoiceLabel({ kind: 'range', from: '2024-01-01', to: '2024-02-10', upTo: true }), "Jusqu'au 10 févr. 2024");
    const upToNow = { period: { kind: 'current', unit: 'year', upTo: true }, as: { kind: 'year', year: 2026, upTo: true }, ongoing: true };
    assert.equal(labels.seriesPeriodLabel(upToNow), "Jusqu'à aujourd'hui");
    const upToCut = { period: { kind: 'previous' }, as: { kind: 'year', year: 2025, upTo: true }, cut: true, to: dayNumber({ y: 2025, m: 11, d: 8 }) };
    assert.equal(labels.seriesPeriodLabel(upToCut), "Jusqu'au 8 nov. 2025");
    assert.equal(labels.comparedTo(upToCut), 'par rapport au 8 nov. 2025');
    const upTo2024 = { period: { kind: 'previous' }, as: { kind: 'year', year: 2024, upTo: true } };
    assert.equal(labels.periodLabel(upTo2024), "Jusqu'à fin 2024");
    assert.equal(labels.comparedTo(upTo2024), 'par rapport à fin 2024');
    assert.equal(labels.formatValue(12.345, { op: 'count' }, { normalize: 'percent' }), '12,3 %');
    assert.equal(labels.formatValue(0.4567, { op: 'count' }, { normalize: 'per_day' }), '0,46 / jour');
    assert.equal(labels.formatDelta(-3, { op: 'count' }), '−3');
    assert.equal(labels.formatDelta(5, { op: 'count' }), '+5');
    assert.match(labels.formatRatio(0.18), /\+18\s?%/);
    assert.match(labels.formatRatio(-0.03), /^−3\s?%$/);
    assert.equal(labels.formatRatio(null), '');
    // Arrondi à 0 % : pas de pourcentage du tout.
    assert.equal(labels.formatRatio(0.004), '');
    assert.equal(labels.formatRatio(0), '');
    // Coupée « à date » : la comparaison dit jusqu'à quel jour.
    const cut2025 = { period: { kind: 'previous' }, as: { kind: 'year', year: 2025 }, cut: true, to: dayNumber({ y: 2025, m: 11, d: 15 }) };
    assert.equal(labels.comparedTo(cut2025), 'par rapport au 15 nov. 2025');
});

test('galerie : une question est « déjà dans le tableau » quand un graphique montre la même chose', () => {
    const ids = (() => { let n = 0; return () => (++n).toString(16).padStart(6, 'a'); })();
    const dashboard = defaultDashboard({ newId: ids });
    const itemOf = (id) => itemFromQuestion(id, { newId: ids });
    // Le tableau par défaut : ses questions de départ, et elles seules.
    assert.deepEqual([...questionsInDashboard(dashboard, itemOf)].sort(), [...DEFAULT_QUESTIONS].sort());
    // Titre, couleurs, taille changés : toujours la question.
    const total = dashboard.items.find((item) => item.spec.view.chart === 'number');
    total.spec = { ...total.spec, title: 'Mon total', view: { ...total.spec.view, palette: 'accent' } };
    total.size = 'XL';
    assert.ok(questionsInDashboard(dashboard, itemOf).has('total'));
    // Autre mesure : ce n'est plus elle.
    total.spec = { ...total.spec, measure: { op: 'distinct', field: 'days' } };
    const now = questionsInDashboard(dashboard, itemOf);
    assert.ok(!now.has('total'));
    assert.ok(now.has('days'));
    // Tableau vide : rien.
    assert.equal(questionsInDashboard({ items: [] }, itemOf).size, 0);
});

test('trou de fin de grille : placement dans l\'ordre, une carte trop large passe à la rangée suivante', () => {
    // Tableau par défaut en grand écran : S S S / M M / M M / M → 6 colonnes libres.
    assert.equal(trailingColumns([4, 4, 4, 6, 6, 6, 6, 6]), 6);
    // Rangées pleines : rien.
    assert.equal(trailingColumns([4, 4, 4, 12]), 0);
    assert.equal(trailingColumns([]), 0);
    // S + L : rangée pleine ; puis M + S (10 colonnes) : il en reste 2.
    assert.equal(trailingColumns([4, 8, 6, 4]), 2);
    // Une carte qui ne tient pas laisse un trou au milieu, pas en fin : seul le bout compte.
    assert.equal(trailingColumns([8, 6]), 6);
    // Fenêtre moyenne (S = 6, M = 12) : S S / S + trou / M → plein.
    assert.equal(trailingColumns([6, 6, 6, 12]), 0);
    assert.equal(trailingColumns([6, 6, 6]), 6);
});

test('chiffre clé situé : écart avec la période précédente, ou année par année sur tout', () => {
    const spec =(raw) => normalizeChartSpec({ groupBy: 'none', view: { chart: 'number' }, ...raw });
    // Option : sur un chiffre clé seulement, activée par défaut.
    assert.equal(spec({}).view.context, true);
    assert.equal(spec({ view: { chart: 'number', context: false } }).view.context, false);
    assert.equal(normalizeChartSpec({ groupBy: 'year' }).view.context, undefined);
    // Toute la période : la même mesure par année.
    const trend = numberContext(spec({}), [{ kind: 'all' }]);
    assert.equal(trend.kind, 'trend');
    assert.equal(trend.spec.groupBy, 'year');
    assert.deepEqual(trend.periods, [{ kind: 'all' }]);
    // Une période précise : elle et la précédente, à date.
    const year = numberContext(spec({ measure: { op: 'distinct', field: 'country' } }), [{ kind: 'year', year: 2024 }]);
    assert.equal(year.kind, 'delta');
    assert.deepEqual(year.periods, [{ kind: 'year', year: 2024 }, { kind: 'previous' }]);
    assert.equal(year.spec.compare.toDate, true);
    // Rien à situer.
    assert.equal(numberContext(spec({ view: { chart: 'number', context: false } }), [{ kind: 'all' }]), null);
    assert.equal(numberContext(spec({ goal: { value: 5000 } }), [{ kind: 'all' }]), null);
    assert.equal(numberContext(spec({ measure: { op: 'streak' } }), [{ kind: 'all' }]), null);
    assert.equal(numberContext(spec({}), [{ kind: 'year', year: 2025 }, { kind: 'previous' }]), null);
    assert.equal(numberContext(spec({}), [{ kind: 'each', unit: 'year' }]), null);
    assert.equal(numberContext(normalizeChartSpec({ groupBy: 'year' }), [{ kind: 'all' }]), null);
});

// ---------------------------------------------------------------------------
// Familles de tableaux (lot 4)
// ---------------------------------------------------------------------------

import {
    DEFAULT_EVOLUTION_QUESTIONS,
    dashboardSources,
    defaultDashboard,
    rebindEvolution,
    specFitsDashboard,
} from '../../static/js/dashboard_model.mjs';
import { normalizeChartSpec } from '../../static/js/chart_spec.mjs';

test('barrière : un tableau personnel écarte Évolution, un tableau Évolution écarte le reste', () => {
    const items = [
        { spec: { id: 'aaaaa1', source: 'finds' } },
        { spec: { id: 'aaaaa2', source: 'poses.received' } },
        { spec: { id: 'aaaaa3', source: 'evolution:4' } },
        { spec: { id: 'aaaaa4', source: 'evolution:9:archived', extraSources: ['evolution:9'] } },
    ];
    const personal = normalizeDashboard({ id: 'bbbbbb', items }, { newId: seqId });
    assert.equal(personal.kind, 'personal');
    assert.deepEqual(personal.items.map((i) => i.spec.source), ['finds', 'poses.received']);
    const evolution = normalizeDashboard({ id: 'cccccc', kind: 'evolution', dataset: 4, items }, { newId: seqId });
    assert.equal(evolution.kind, 'evolution');
    assert.equal(evolution.dataset, 4);
    // Un graphique d'un autre jeu est rattaché à celui du tableau.
    assert.deepEqual(evolution.items.map((i) => [i.spec.source, i.spec.extraSources]),
        [['evolution:4', []], ['evolution:4:archived', ['evolution:4']]]);
    // Sans jeu, un tableau Évolution redevient personnel.
    assert.equal(normalizeDashboard({ id: 'dddddd', kind: 'evolution' }).kind, 'personal');
});

test('nouveau tableau « Mes poses » : personnel, ses propres graphiques de départ', () => {
    const doc = defaultDashboard({ newId: seqId, name: 'Mes poses', template: 'poses', titleOf: (id) => id });
    assert.equal(doc.kind, 'personal');
    assert.deepEqual(doc.items.map((item) => item.spec.title), [...DEFAULT_POSES_QUESTIONS]);
    assert.ok(doc.items.every((item) => specFitsDashboard(item.spec, doc)));
    assert.ok(doc.items.some((item) => item.spec.view.chart === 'lifeline'));
    // Des rangées pleines : S S S · M M · XL · M M (le L de fin laisse la
    // place à la tuile « Ajouter »).
    const spans = doc.items.map((item) => SIZE_COLUMNS[item.size]);
    let row = 0;
    for (const span of spans.slice(0, -1)) {
        row += span;
        if (row >= 12) { assert.equal(row, 12); row = 0; }
    }
});

test('fiche d’une cache : la cache choisie suit tous les graphiques', () => {
    const doc = defaultDashboard({ newId: seqId, name: 'Fiche', template: 'cache', caches: ['GC123'], titleOf: (id) => id });
    assert.equal(doc.kind, 'personal');
    assert.deepEqual(doc.focus, { caches: ['GC123'] });
    assert.deepEqual(doc.items.map((item) => item.spec.title),
        CACHE_SHEET_QUESTIONS.map((entry) => (typeof entry === 'string' ? entry : entry.id)));
    assert.ok(doc.items.every((item) => specFitsDashboard(item.spec, doc)));
    // Tailles retouchées par le modèle : frise d'une seule cache en hauteur
    // normale, logs par type en M.
    const lifeline = doc.items.find((item) => item.spec.view.chart === 'lifeline');
    assert.equal(lifeline.size, 'XL');
    assert.equal(lifeline.height, 'M');
    // Rangées pleines de 12 colonnes.
    assert.equal(doc.items.reduce((sum, item) => sum + SIZE_COLUMNS[item.size], 0) % 12, 0);
    let row = 0;
    for (const item of doc.items) {
        row += SIZE_COLUMNS[item.size];
        assert.ok(row <= 12);
        if (row === 12) row = 0;
    }
    // La cache s'ajoute aux filtres de chaque graphique — même à ceux qui ont
    // leurs filtres propres (la frise filtre les types de logs).
    const dashboard = { ...doc, filters: { status: ['active'] } };
    assert.deepEqual(effectiveQueryOptions(lifeline.spec, dashboard).filters,
        { log_kind: ['find', 'dnf', 'alert', 'maintenance'], cache: ['GC123'] });
    assert.deepEqual(effectiveQueryOptions(doc.items[0].spec, dashboard).filters, { status: ['active'], cache: ['GC123'] });
    assert.deepEqual(dashboardFilters(dashboard), { status: ['active'], cache: ['GC123'] });
    // Aucune cache choisie : rien n'est ajouté.
    const empty = { ...doc, focus: { caches: [] } };
    assert.deepEqual(effectiveQueryOptions(doc.items[0].spec, empty).filters, {});
    assert.deepEqual(focusCaches(empty), []);
    assert.deepEqual(focusCaches({ filters: {} }), []);
    // Relue : gardée, nettoyée ; un tableau ordinaire n'en a pas.
    const again = normalizeDashboard(JSON.parse(JSON.stringify(doc)), { newId: seqId });
    assert.deepEqual(again.focus, { caches: ['GC123'] });
    assert.equal('focus' in normalizeDashboard({ id: 'eeeeee' }), false);
    assert.deepEqual(normalizeFocus({ caches: ['GC1', 'GC1', null, '', 'GC2'] }), { caches: ['GC1', 'GC2'] });
    assert.equal(normalizeFocus(null), null);
    // Pas de fiche dans un tableau Évolution.
    assert.equal('focus' in normalizeDashboard({ id: 'ffffff', kind: 'evolution', dataset: 2, focus: { caches: ['GC1'] } }), false);
    // Dupliquée, exportée puis importée : la fiche reste une fiche.
    assert.deepEqual(duplicateDashboard(doc, { newId: seqId }).focus, { caches: ['GC123'] });
    const file = exportDashboard(doc);
    assert.deepEqual(file.dashboard.focus, { caches: ['GC123'] });
    assert.deepEqual(importDashboard(file, { newId: seqId }).dashboard.focus, { caches: ['GC123'] });
});

test('sources proposées et respect de la famille', () => {
    const evo = { kind: 'evolution', dataset: 3 };
    assert.deepEqual(dashboardSources(evo), ['evolution:3', 'evolution:3:archived']);
    assert.ok(dashboardSources({ kind: 'personal' }).includes('poses.favorites'));
    assert.ok(dashboardSources({ kind: 'personal' }).includes('poses.logs'));
    assert.ok(specFitsDashboard(normalizeChartSpec({ source: 'evolution:3' }), evo));
    assert.ok(!specFitsDashboard(normalizeChartSpec({ source: 'evolution:2' }), evo));
    assert.ok(!specFitsDashboard(normalizeChartSpec({ source: 'finds' }), evo));
    assert.equal(rebindEvolution(normalizeChartSpec({ source: 'evolution:2:archived' }), 5).source, 'evolution:5:archived');
});

test('nouveau tableau Évolution : questions de la zone, sur son jeu', () => {
    const dashboard = defaultDashboard({ newId: seqId, kind: 'evolution', dataset: 6, name: 'Zone' });
    assert.equal(dashboard.kind, 'evolution');
    assert.equal(dashboard.items.length, DEFAULT_EVOLUTION_QUESTIONS.length);
    assert.ok(dashboard.items.every((i) => i.spec.source.startsWith('evolution:6')));
    assert.equal(defaultDashboard({ newId: seqId, withCharts: false }).items.length, 0);
    // Pas de question Évolution sans jeu.
    assert.equal(itemFromQuestion('evo_active', { newId: seqId }), null);
});

// ---------------------------------------------------------------------------
// Organisation (lot 5)
// ---------------------------------------------------------------------------

import {
    DASHBOARD_FILE_FORMAT,
    duplicateDashboard,
    exportDashboard,
    importDashboard,
} from '../../static/js/dashboard_model.mjs';

test('hauteur d\'une carte : normale par défaut, grande possible', () => {
    assert.equal(normalizeItem({ spec: {} }, seqId).height, 'M');
    assert.equal(normalizeItem({ height: 'L', spec: {} }, seqId).height, 'L');
    assert.equal(normalizeItem({ height: 'XXL', spec: {} }, seqId).height, 'M');
});

test('export puis import : même tableau, identifiants neufs', () => {
    const original = defaultDashboard({ newId: seqId, name: 'Mes stats', titleOf: (id) => id });
    original.items[0].height = 'L';
    const file = exportDashboard(original);
    assert.equal(file.format, DASHBOARD_FILE_FORMAT);
    assert.equal(file.dashboard.items[0].spec.id, undefined);
    assert.equal(file.dashboard.id, undefined);
    const { dashboard, warning } = importDashboard(JSON.parse(JSON.stringify(file)), { newId: seqId });
    assert.equal(warning, null);
    assert.equal(dashboard.name, 'Mes stats');
    assert.notEqual(dashboard.id, original.id);
    assert.equal(dashboard.items.length, original.items.length);
    assert.equal(dashboard.items[0].height, 'L');
    assert.deepEqual(dashboard.items.map((i) => i.spec.groupBy), original.items.map((i) => i.spec.groupBy));
    assert.ok(dashboard.items.every((item, i) => item.spec.id !== original.items[i].spec.id));
});

test('import Évolution : jeu retrouvé par son nom, sinon le premier, refusé sans jeu', () => {
    const zone = defaultDashboard({ newId: seqId, kind: 'evolution', dataset: 3, name: 'Zone' });
    const file = JSON.parse(JSON.stringify(exportDashboard(zone, { datasetName: 'Bretagne' })));
    assert.equal(file.dashboard.datasetName, 'Bretagne');
    const found = importDashboard(file, { newId: seqId, datasets: [{ id: 8, name: 'Alsace' }, { id: 9, name: 'Bretagne' }] });
    assert.equal(found.dashboard.dataset, 9);
    assert.ok(found.dashboard.items.every((i) => i.spec.source.startsWith('evolution:9')));
    const guessed = importDashboard(file, { newId: seqId, datasets: [{ id: 8, name: 'Alsace' }] });
    assert.equal(guessed.dashboard.dataset, 8);
    assert.equal(guessed.warning, 'dataset-guessed');
    assert.deepEqual(importDashboard(file, { newId: seqId, datasets: [] }), { error: 'no-dataset' });
});

test('import refusé : autre format, version future', () => {
    assert.deepEqual(importDashboard({ v: 1, dashboard: {} }), { error: 'not-a-dashboard' });
    assert.deepEqual(importDashboard([1, 2]), { error: 'not-a-dashboard' });
    assert.deepEqual(importDashboard({ format: DASHBOARD_FILE_FORMAT, v: 9, dashboard: {} }), { error: 'unknown-version' });
});

test('dupliquer : identifiants neufs, nom donné', () => {
    const original = defaultDashboard({ newId: seqId, name: 'A' });
    const copy = duplicateDashboard(original, { newId: seqId, name: 'A (copie)' });
    assert.equal(copy.name, 'A (copie)');
    assert.notEqual(copy.id, original.id);
    assert.equal(copy.items.length, original.items.length);
    assert.ok(copy.items.every((item, i) => item.spec.id !== original.items[i].spec.id));
});

test('couleurs : thèmes du document gardés, références disparues remises à null', () => {
    const base = defaultDocument({ newId: seqId, name: 'A' });
    const other = defaultDashboard({ newId: seqId, name: 'B' });
    const raw = {
        ...base,
        dashboards: [{ ...base.dashboards[0], theme: 'abcdef01' }, { ...other, theme: 'bbbbbb02' }],
        themes: [{ id: 'abcdef01', name: 'Mien', series: ['#112233'] }, 'nope'],
        theme: 'pastel',
    };
    const doc = normalizeDocument(raw, { newId: seqId });
    assert.equal(doc.themes.length, 1);
    assert.equal(doc.themes[0].series[0], '#112233');
    assert.equal(doc.theme, 'pastel');
    assert.equal(doc.dashboards[0].theme, 'abcdef01');
    assert.equal(doc.dashboards[1].theme, null);
    assert.equal(normalizeDocument({ ...raw, theme: 'Vives' }).theme, null);
    // Document d'avant les thèmes : aucun thème, Défaut partout.
    const old = normalizeDocument({ v: base.v, active: base.active, dashboards: [{ ...base.dashboards[0], theme: undefined }] });
    assert.deepEqual(old.themes, []);
    assert.equal(old.theme, null);
    assert.equal(old.dashboards[0].theme, null);
});

test('couleurs partagées : thème fourni par son nom, thème personnel en entier, réutilisé à l\'import', () => {
    const theme = { id: 'abcdef01', name: 'Mien', series: ['#112233', '#ff0000', '#00aa00', '#0000ff', '#aa00aa', '#00aaaa', '#888800', '#444444'], heat: { color: '#3366cc' }, up: '#0000ff', down: '#ff0000', types: null };
    const dashboard = { ...defaultDashboard({ newId: seqId, name: 'A' }), theme: 'abcdef01' };
    const file = JSON.parse(JSON.stringify(exportDashboard(dashboard, { themes: [theme] })));
    assert.equal(file.dashboard.theme.id, undefined);
    assert.equal(file.dashboard.theme.name, 'Mien');
    // Destinataire sans ce thème : ajouté, le tableau le prend.
    const fresh = importDashboard(file, { newId: seqId, themes: [] });
    assert.equal(fresh.themes.length, 1);
    assert.equal(fresh.dashboard.theme, fresh.themes[0].id);
    // Destinataire qui l'a déjà : réutilisé.
    const again = importDashboard(file, { newId: seqId, themes: [theme] });
    assert.equal(again.themes.length, 1);
    assert.equal(again.dashboard.theme, 'abcdef01');
    // Thème fourni : par son nom ; suivre la page : rien n'est écrit.
    const vivid = JSON.parse(JSON.stringify(exportDashboard({ ...dashboard, theme: 'vivid' })));
    assert.equal(vivid.dashboard.theme, 'vivid');
    assert.equal(importDashboard(vivid, { newId: seqId }).dashboard.theme, 'vivid');
    const page = JSON.parse(JSON.stringify(exportDashboard({ ...dashboard, theme: null })));
    assert.equal(page.dashboard.theme, undefined);
    assert.equal(importDashboard(page, { newId: seqId }).dashboard.theme, null);
    // Dupliquer garde les couleurs du tableau.
    assert.equal(duplicateDashboard(dashboard, { newId: seqId }).theme, 'abcdef01');
});

test('question : hauteur de carte propre (liste longue), M sinon', () => {
    assert.equal(itemFromQuestion('evo_net_counties', { dataset: 3 }).height, 'L');
    assert.equal(itemFromQuestion('evo_weekday', { dataset: 3 }).height, 'M');
});

test('« chaque année / chaque mois » bornés : menus, dates, libellés', () => {
    const extent = { first: dayNumber({ y: 2023, m: 11, d: 5 }), last: dayNumber({ y: 2024, m: 2, d: 1 }) };
    assert.deepEqual(eachBoundValues('year', extent), ['2023', '2024']);
    assert.deepEqual(eachBoundValues('month', extent), ['2023-11', '2023-12', '2024-01', '2024-02']);
    assert.deepEqual(eachBoundValues('year', null), []);
    // Une année vaut aussi en mois : début de janvier, fin de décembre.
    assert.equal(eachBoundDate('2015', 'from'), '2015-01-01');
    assert.equal(eachBoundDate('2015', 'to'), '2015-12-31');
    assert.equal(eachBoundDate('2024-02', 'to'), '2024-02-29');
    assert.equal(eachBoundDate('2024-02', 'from'), '2024-02-01');
    assert.equal(eachBoundDate('', 'from'), null);
    assert.equal(eachBoundValue('2024-02-29', 'month'), '2024-02');
    assert.equal(eachBoundValue('2024-02-29', 'year'), '2024');
    assert.equal(eachBoundValue(undefined, 'year'), '');
    // Bornes posées, retirées, inversées (remises dans l'ordre).
    const each = { kind: 'each', unit: 'year' };
    assert.deepEqual(withEachBounds(each, '2015', '2020'), { kind: 'each', unit: 'year', from: '2015-01-01', to: '2020-12-31' });
    assert.deepEqual(withEachBounds({ ...each, from: '2015-01-01' }, '', ''), each);
    assert.deepEqual(withEachBounds(each, '2020', '2015'), { kind: 'each', unit: 'year', from: '2015-01-01', to: '2020-12-31' });
    const month = { kind: 'month', year: 2024, month: 3 };
    assert.equal(withEachBounds(month, '2015', ''), month);
    assert.equal(withEachBounds(null, '2015', ''), null);
    // Le choix du menu reste « Chaque année » : même valeur qu'avant.
    assert.ok(chartPeriodChoices(extent, extent.last).some((p) => periodValue(p) === periodValue(withEachBounds(each, '', ''))));

    const labels = makeLabels({ locale: 'fr' });
    assert.equal(labels.periodChoiceLabel(each), 'Chaque année');
    assert.equal(labels.periodChoiceLabel({ ...each, from: '2015-01-01', to: '2020-12-31' }), 'Chaque année de 2015 à 2020');
    assert.equal(labels.periodChoiceLabel({ ...each, from: '2015-01-01' }), 'Chaque année depuis 2015');
    assert.equal(labels.periodChoiceLabel({ ...each, to: '2020-12-31' }), "Chaque année jusqu'à 2020");
    assert.equal(labels.periodChoiceLabel({ kind: 'each', unit: 'month', from: '2024-03-01', to: '2024-08-31' }),
        'Chaque mois de mars 2024 à août 2024');
});

test('années / mois choisis : description, déploiement, libellés, choix d’office', () => {
    // Normalisés : valides, uniques, triés ; un nombre vaut une année.
    assert.deepEqual(normalizePeriod({ kind: 'picked', unit: 'year', values: ['2024', 2012, '2018', '2012', 'x', '1800'] }),
        { kind: 'picked', unit: 'year', values: ['2012', '2018', '2024'] });
    assert.deepEqual(normalizePeriod({ kind: 'picked', unit: 'month', values: ['2024-03', '2024-13', '2023-12', '2024'] }),
        { kind: 'picked', unit: 'month', values: ['2023-12', '2024-03'] });
    // Aucune valeur valide : pas de période.
    assert.equal(normalizePeriod({ kind: 'picked', unit: 'year', values: [] }), null);
    // Au plus SIDE_MAX_FRAMES, les plus récentes.
    const many = normalizePeriod({ kind: 'picked', unit: 'year', values: Array.from({ length: 50 }, (_, i) => 1990 + i) });
    assert.equal(many.values.length, SIDE_MAX_FRAMES);
    assert.equal(many.values.at(-1), '2039');
    // Plusieurs séries à elle seule (comme « chaque année »).
    assert.equal(periodIsMultiple(many), true);
    assert.equal(periodsAreMultiple([{ kind: 'picked', unit: 'year', values: ['2012'] }]), true);

    // Déployée : une entrée par valeur, une année ou un mois entier.
    const { periods } = expandPeriods([{ kind: 'picked', unit: 'month', values: ['2023-12', '2024-02'] }], { extent: null, today: Infinity });
    assert.deepEqual(periods.map((p) => p.as), [{ kind: 'month', year: 2023, month: 12 }, { kind: 'month', year: 2024, month: 2 }]);
    assert.equal(periods[1].to - periods[1].from + 1, 29);
    const labels = makeLabels({ locale: 'fr' });
    assert.deepEqual(periods.map((p) => labels.seriesPeriodLabel(p)), ['décembre 2023', 'février 2024']);

    // Libellé : nommées jusqu'à trois, comptées au-delà.
    assert.equal(labels.periodChoiceLabel({ kind: 'picked', unit: 'year', values: ['2012', '2018', '2024'] }), '2012, 2018, 2024');
    assert.equal(labels.periodChoiceLabel({ kind: 'picked', unit: 'year', values: ['2012', '2014', '2018', '2024'] }), '4 années choisies');
    assert.equal(labels.periodChoiceLabel({ kind: 'picked', unit: 'month', values: ['2024-03'] }), 'mars 2024');
    assert.equal(labels.periodChoiceLabel({ kind: 'picked', unit: 'month', values: ['2024-01', '2024-02', '2024-03', '2024-04'] }), '4 mois choisis');

    // Choix d'office : les trois dernières années (ou mois) des données.
    const extent = { first: dayNumber({ y: 2019, m: 5, d: 1 }), last: dayNumber({ y: 2024, m: 2, d: 1 }) };
    assert.deepEqual(pickedDefaults('year', extent), ['2022', '2023', '2024']);
    assert.deepEqual(pickedDefaults('month', extent), ['2023-12', '2024-01', '2024-02']);
    assert.deepEqual(pickedDefaults('year', null), []);
    // Pas de chiffre clé situé ni de nom résolu pour une liste de périodes.
    const spec = { view: { chart: 'number', context: true }, measure: { op: 'count' }, extraSources: [] };
    assert.equal(numberContext(spec, [{ kind: 'picked', unit: 'year', values: ['2024'] }]), null);
});
