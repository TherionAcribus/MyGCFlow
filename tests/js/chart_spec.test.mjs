// Description d'un graphique de la page Statistiques (static/js/chart_spec.mjs).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    CHART_SPEC_DEFAULTS,
    CHART_SPEC_VERSION,
    FILTER_VALUES_MAX,
    MAX_PERIODS,
    allowedAligns,
    allowedCharts,
    allowedLayouts,
    allowedNormalize,
    periodsAreMultiple,
    highlightApplies,
    periodsHighlighted,
    overlayCutsPeriods,
    allowedGroupBy,
    allowedSplitBy,
    chartRequirement,
    columnsApply,
    createChartSpec,
    dimensionKind,
    isChartSource,
    newChartId,
    normalizeChartSpec,
    normalizeFilters,
    normalizeMeasure,
    normalizePeriod,
    normalizePeriods,
} from '../../static/js/chart_spec.mjs';

const fixedId = () => 'abc123';

test('une entrée vide donne la description par défaut, avec un identifiant neuf', () => {
    const spec = normalizeChartSpec(undefined, fixedId);
    assert.deepEqual(spec, {
        v: CHART_SPEC_VERSION,
        id: 'abc123',
        title: '',
        source: 'finds',
        extraSources: [],
        measure: { op: 'count' },
        groupBy: 'year',
        splitBy: null,
        filters: null,
        periods: null,
        goal: null,
        compare: { layout: 'overlay', align: 'elapsed', normalize: 'none', toDate: true, highlight: false },
        view: { ...CHART_SPEC_DEFAULTS.view },
    });
});

test('les valeurs par défaut forment elles-mêmes une description normalisée', () => {
    const defaults = { ...CHART_SPEC_DEFAULTS, id: 'abc123' };
    assert.deepEqual(normalizeChartSpec(defaults), JSON.parse(JSON.stringify(defaults)));
});

test('une description valide ressort identique (point fixe)', () => {
    const raw = {
        v: 1,
        id: 'a3f09c12',
        title: 'Cette année contre l\'an dernier',
        source: 'finds',
        extraSources: [],
        measure: { op: 'count' },
        groupBy: 'month_of_year',
        splitBy: null,
        filters: { cache_type: ['Traditional Cache'], country: ['France'] },
        periods: [{ kind: 'year', year: 2025 }, { kind: 'year', year: 2024, label: 'L\'an dernier' }],
        goal: null,
        compare: { layout: 'delta', align: 'elapsed', normalize: 'percent', toDate: false, highlight: false },
        view: {
            chart: 'line', orientation: 'horizontal', stack: true, palette: 'gc',
            labels: true, log: true, top: 20, sort: 'value', smooth: true, record: true, projection: false, milestones: false,
            others: true,
        },
    };
    const spec = normalizeChartSpec(raw);
    assert.deepEqual(spec, raw);
    assert.deepEqual(normalizeChartSpec(spec), spec);
});

test('identifiant : hexadécimal 6-32 gardé, sinon régénéré', () => {
    assert.equal(normalizeChartSpec({ id: 'deadbeef' }).id, 'deadbeef');
    assert.equal(normalizeChartSpec({ id: 'sel00001' }, fixedId).id, 'abc123');
    assert.equal(normalizeChartSpec({ id: 'abc' }, fixedId).id, 'abc123');
    assert.match(newChartId(), /^[0-9a-f]{12}$/);
});

test('createChartSpec part d\'un modèle mais prend toujours un identifiant neuf', () => {
    const spec = createChartSpec({ id: 'deadbeef', groupBy: 'weekday' }, fixedId);
    assert.equal(spec.id, 'abc123');
    assert.equal(spec.groupBy, 'weekday');
});

test('version : absente = v1, future = null (format inconnu, on ne devine pas)', () => {
    assert.equal(normalizeChartSpec({ groupBy: 'month' }).v, 1);
    assert.equal(normalizeChartSpec({ v: CHART_SPEC_VERSION + 1, groupBy: 'month' }), null);
    assert.equal(normalizeChartSpec({ v: 'abc' }).v, 1);
});

test('titre aplati, blancs de bord retirés, tronqué en points de code', () => {
    assert.equal(normalizeChartSpec({ title: '  Mes\ntrouvailles\r\n ' }).title, 'Mes trouvailles');
    const long = '🎯'.repeat(100);
    assert.equal(Array.from(normalizeChartSpec({ title: long }).title).length, 80);
    assert.equal(normalizeChartSpec({ title: 42 }).title, '');
});

test('sources : liste connue et jeux Évolution par identifiant', () => {
    for (const source of ['finds', 'dnf', 'owned', 'poses.received', 'poses.dnf', 'poses.favorites', 'evolution:3']) {
        assert.ok(isChartSource(source), source);
        assert.equal(normalizeChartSpec({ source }).source, source);
    }
    for (const source of ['evolution:', 'evolution:0', 'evolution:abc', 'poses', 'FINDS', null]) {
        assert.equal(isChartSource(source), false, String(source));
        assert.equal(normalizeChartSpec({ source }).source, 'finds');
    }
});

test('mesures : champ par défaut, champ inconnu remplacé, « actives » réservé aux ensembles vivants', () => {
    assert.deepEqual(normalizeMeasure({ op: 'distinct' }), { op: 'distinct', field: 'caches' });
    assert.deepEqual(normalizeMeasure({ op: 'distinct', field: 'country' }), { op: 'distinct', field: 'country' });
    assert.deepEqual(normalizeMeasure({ op: 'distinct', field: 'difficulty' }), { op: 'distinct', field: 'caches' });
    assert.deepEqual(normalizeMeasure({ op: 'mean' }), { op: 'mean', field: 'difficulty' });
    assert.deepEqual(normalizeMeasure({ op: 'mean', field: 'age' }), { op: 'mean', field: 'age' });
    assert.deepEqual(normalizeMeasure({ op: 'count', field: 'country' }), { op: 'count' });
    assert.deepEqual(normalizeMeasure({ op: 'cumulative', from: 'all' }), { op: 'cumulative', from: 'all' });
    assert.deepEqual(normalizeMeasure({ op: 'cumulative', from: 'x' }), { op: 'cumulative' });
    assert.deepEqual(normalizeMeasure({ op: 'active' }, 'finds'), { op: 'count' });
    assert.deepEqual(normalizeMeasure({ op: 'active' }, 'owned'), { op: 'active' });
    assert.deepEqual(normalizeMeasure({ op: 'active' }, 'evolution:2'), { op: 'active' });
    assert.deepEqual(normalizeMeasure('max_per_day'), { op: 'max_per_day' });
    assert.deepEqual(normalizeMeasure({ op: 'sum' }), { op: 'count' });
});

test('un cumul impose un axe qui suit le temps (repli sur le mois)', () => {
    assert.ok(!allowedGroupBy({ op: 'cumulative' }).includes('cache_type'));
    assert.ok(!allowedGroupBy({ op: 'cumulative' }).includes('weekday'));
    assert.ok(allowedGroupBy({ op: 'cumulative' }).includes('day_of_year'));
    const spec = normalizeChartSpec({ measure: { op: 'cumulative' }, groupBy: 'cache_type' });
    assert.equal(spec.groupBy, 'month');
    assert.equal(normalizeChartSpec({ measure: { op: 'cumulative' } }).groupBy, 'month');
    assert.equal(normalizeChartSpec({ measure: { op: 'cumulative' }, groupBy: 'day_of_year' }).groupBy, 'day_of_year');
});

test('genre des dimensions', () => {
    assert.equal(dimensionKind('none'), 'none');
    assert.equal(dimensionKind('month'), 'time');
    assert.equal(dimensionKind('month_of_year'), 'cyclic');
    assert.equal(dimensionKind('owner'), 'category');
    assert.equal(dimensionKind('bogus'), null);
});

test('2ᵉ dimension : jamais l\'axe lui-même, pas « année » sur un axe de temps, rien sur un chiffre clé', () => {
    assert.ok(!allowedSplitBy('cache_type').includes('cache_type'));
    assert.ok(allowedSplitBy('cache_type').includes('year'));
    assert.ok(!allowedSplitBy('month').includes('year'));
    assert.ok(allowedSplitBy('month_of_year').includes('year'));
    assert.deepEqual(allowedSplitBy('none'), []);
    assert.equal(normalizeChartSpec({ groupBy: 'month', splitBy: 'year' }).splitBy, null);
    assert.equal(normalizeChartSpec({ groupBy: 'month_of_year', splitBy: 'year' }).splitBy, 'year');
    assert.equal(normalizeChartSpec({ groupBy: 'country', splitBy: 'country' }).splitBy, null);
    assert.equal(normalizeChartSpec({ groupBy: 'country', splitBy: 'bogus' }).splitBy, null);
});

test('alignements selon l\'axe', () => {
    assert.deepEqual(allowedAligns('month'), ['elapsed', 'absolute']);
    assert.deepEqual(allowedAligns('day_of_year'), ['calendar', 'elapsed']);
    assert.deepEqual(allowedAligns('cache_type'), ['calendar']);
    assert.deepEqual(allowedAligns('none'), ['calendar']);
    assert.equal(normalizeChartSpec({ groupBy: 'month', compare: { align: 'calendar' } }).compare.align, 'elapsed');
    assert.equal(normalizeChartSpec({ groupBy: 'month', compare: { align: 'absolute' } }).compare.align, 'absolute');
    assert.equal(normalizeChartSpec({ groupBy: 'weekday', compare: { align: 'absolute' } }).compare.align, 'calendar');
});

test('périodes relatives : en cours, précédente, tableau de bord', () => {
    assert.deepEqual(normalizePeriod({ kind: 'current' }), { kind: 'current', unit: 'year' });
    assert.deepEqual(normalizePeriod({ kind: 'current', unit: 'month' }), { kind: 'current', unit: 'month' });
    assert.deepEqual(normalizePeriod({ kind: 'current', unit: 'week' }), { kind: 'current', unit: 'year' });
    assert.deepEqual(normalizePeriod({ kind: 'previous', year: 3 }), { kind: 'previous' });
    assert.deepEqual(normalizePeriod({ kind: 'dashboard' }), { kind: 'dashboard' });
    // « La précédente » en tête ne précède rien ; le tableau de bord seul
    // revient à l'héritage simple.
    assert.deepEqual(normalizePeriods([{ kind: 'previous' }, { kind: 'year', year: 2024 }, { kind: 'previous' }]),
        [{ kind: 'year', year: 2024 }, { kind: 'previous' }]);
    assert.equal(normalizePeriods([{ kind: 'dashboard' }]), null);
    assert.deepEqual(normalizePeriods([{ kind: 'dashboard' }, { kind: 'previous' }]),
        [{ kind: 'dashboard' }, { kind: 'previous' }]);
    assert.equal(periodsAreMultiple(null), false);
    assert.equal(periodsAreMultiple([{ kind: 'year', year: 2024 }]), false);
    assert.equal(periodsAreMultiple([{ kind: 'each', unit: 'year' }]), true);
    assert.equal(periodsAreMultiple([{ kind: 'dashboard' }, { kind: 'previous' }]), true);
});

test('mise à l\'échelle : pourcentage pour les comptes et cumuls, par jour sans axe de temps', () => {
    assert.deepEqual(allowedNormalize({ measure: { op: 'count' }, groupBy: 'cache_type' }), ['none', 'percent', 'per_day']);
    assert.deepEqual(allowedNormalize({ measure: { op: 'count' }, groupBy: 'month' }), ['none', 'percent']);
    assert.deepEqual(allowedNormalize({ measure: { op: 'cumulative' }, groupBy: 'day_of_year' }), ['none', 'percent']);
    assert.deepEqual(allowedNormalize({ measure: { op: 'distinct', field: 'caches' }, groupBy: 'none' }), ['none', 'percent', 'per_day']);
    assert.deepEqual(allowedNormalize({ measure: { op: 'distinct', field: 'country' }, groupBy: 'none' }), ['none', 'percent']);
    assert.deepEqual(allowedNormalize({ measure: { op: 'mean', field: 'difficulty' }, groupBy: 'none' }), ['none']);
    assert.equal(normalizeChartSpec({ measure: { op: 'mean' }, compare: { normalize: 'percent' } }).compare.normalize, 'none');
});

test('présentations : anneau côte à côte seulement, écart sans 2ᵉ dimension', () => {
    const two = [{ kind: 'year', year: 2024 }, { kind: 'previous' }];
    assert.deepEqual(allowedLayouts({ periods: two, view: { chart: 'bar' } }), ['overlay', 'side', 'delta']);
    assert.deepEqual(allowedLayouts({ periods: two, view: { chart: 'donut' } }), ['side']);
    assert.deepEqual(allowedLayouts({ periods: two, splitBy: 'country', view: { chart: 'bar' } }), ['overlay', 'side']);
    assert.deepEqual(allowedLayouts({ periods: null, view: { chart: 'number' } }), ['overlay', 'side', 'delta']);
    const donut = normalizeChartSpec({ groupBy: 'cache_type', periods: two, view: { chart: 'donut' }, compare: { layout: 'overlay' } });
    assert.equal(donut.compare.layout, 'side');
    assert.deepEqual(allowedAligns('weekday'), ['calendar']);
    for (const chart of ['calendar', 'radar']) {
        assert.deepEqual(allowedLayouts({ periods: two, view: { chart } }), ['overlay'], chart);
    }
    // Grille : une par période côte à côte (d'abord) ; « superposées » garde
    // l'ancien rendu, la première période seule.
    assert.deepEqual(allowedLayouts({ periods: two, view: { chart: 'heatmap' } }), ['side', 'overlay']);
    const kept = normalizeChartSpec({ groupBy: 'dt', periods: two, view: { chart: 'heatmap' }, compare: { layout: 'overlay' } });
    assert.equal(kept.compare.layout, 'overlay');
    assert.equal(normalizeChartSpec({ groupBy: 'dt', periods: two, view: { chart: 'heatmap' } }).compare.layout, 'side');
    // En crêtes : courbes et aires de plusieurs périodes.
    assert.deepEqual(allowedLayouts({ periods: two, view: { chart: 'line' } }), ['overlay', 'side', 'delta', 'ridge']);
});

test('écart : exactement deux périodes fixes, sinon superposé ; gardé si les périodes sont héritées', () => {
    const two = [{ kind: 'year', year: 2024 }, { kind: 'year', year: 2025 }];
    assert.equal(normalizeChartSpec({ periods: two, compare: { layout: 'delta' } }).compare.layout, 'delta');
    assert.equal(normalizeChartSpec({ periods: two.slice(0, 1), compare: { layout: 'delta' } }).compare.layout, 'overlay');
    assert.equal(normalizeChartSpec({
        periods: [{ kind: 'each', unit: 'year' }, { kind: 'all' }], compare: { layout: 'delta' },
    }).compare.layout, 'overlay');
    assert.equal(normalizeChartSpec({ compare: { layout: 'delta' } }).compare.layout, 'delta');
});

test('lancement et survie : une seule période, les « comparé à » sont retirées', () => {
    const two = [{ kind: 'all' }, { kind: 'year', year: 2024 }];
    // Lancement (Mes poses) : la période choisit les caches, pas de comparaison.
    const launch = normalizeChartSpec({ source: 'poses.received', measure: { op: 'launch' }, groupBy: 'months_since_pub', periods: two });
    assert.deepEqual(launch.periods, [{ kind: 'all' }]);
    // Survie (caches posées) : les séries sont les générations, pas de comparaison.
    const survival = normalizeChartSpec({ source: 'owned', measure: { op: 'survival' }, groupBy: 'years_since', periods: two });
    assert.deepEqual(survival.periods, [{ kind: 'all' }]);
    // Une période seule est inchangée, héritage compris.
    const single = normalizeChartSpec({ source: 'poses.received', measure: { op: 'launch' }, groupBy: 'months_since_pub', periods: [{ kind: 'all' }] });
    assert.deepEqual(single.periods, [{ kind: 'all' }]);
    assert.equal(normalizeChartSpec({ source: 'owned', measure: { op: 'survival' }, groupBy: 'years_since' }).periods, null);
    // Les autres mesures gardent leurs périodes comparées.
    assert.deepEqual(normalizeChartSpec({ periods: two }).periods, two);
});

test('graphiques compatibles selon l\'axe et la mesure', () => {
    assert.deepEqual(allowedCharts({ measure: { op: 'count' }, groupBy: 'none' }), ['number', 'bar']);
    assert.deepEqual(allowedCharts({ measure: { op: 'count' }, groupBy: 'month' }), ['bar', 'line', 'area', 'challenge']);
    assert.deepEqual(allowedCharts({ measure: { op: 'count' }, groupBy: 'day' }), ['bar', 'line', 'area', 'calendar']);
    assert.deepEqual(allowedCharts({ measure: { op: 'count' }, groupBy: 'cache_type' }), ['bar', 'donut', 'radar']);
    assert.deepEqual(allowedCharts({ measure: { op: 'mean' }, groupBy: 'cache_type' }), ['bar', 'radar']);
    assert.deepEqual(allowedCharts({ measure: { op: 'count' }, groupBy: 'difficulty' }), ['bar', 'line', 'area', 'donut', 'radar']);
    // Grille D/T (81 cases) et autres catégories à longue traîne : ni anneau
    // ni radar, « Autres » y avalerait la plupart des valeurs.
    assert.deepEqual(allowedCharts({ measure: { op: 'count' }, groupBy: 'dt' }), ['bar', 'heatmap', 'challenge']);
    for (const groupBy of ['owner', 'cache', 'finder', 'county', 'attribute']) {
        const charts = allowedCharts({ measure: { op: 'count' }, groupBy });
        assert.ok(!charts.includes('donut') && !charts.includes('radar'), groupBy);
    }
    assert.ok(allowedCharts({ measure: { op: 'count' }, groupBy: 'country' }).includes('donut'));
    // En barres, la grille D/T peut montrer ses 81 cases ; ailleurs, 50 au plus.
    assert.equal(normalizeChartSpec({ groupBy: 'dt', view: { chart: 'bar', top: 81 } }).view.top, 81);
    assert.equal(normalizeChartSpec({ groupBy: 'dt', view: { chart: 'bar', top: 500 } }).view.top, 81);
    assert.equal(normalizeChartSpec({ groupBy: 'owner', view: { chart: 'bar', top: 81 } }).view.top, 50);
    assert.deepEqual(allowedCharts({ measure: { op: 'count' }, groupBy: 'weekday' }), ['bar', 'line', 'area', 'donut', 'radar']);
    assert.ok(allowedCharts({ measure: { op: 'count' }, groupBy: 'month_of_year', splitBy: 'year' }).includes('heatmap'));
});

test('raison d\'indisponibilité d\'un type de graphique (chartRequirement)', () => {
    // Disponible → null, pour chaque type dans au moins une configuration.
    assert.equal(chartRequirement('bar', { measure: { op: 'count' }, groupBy: 'year' }), null);
    assert.equal(chartRequirement('line', { measure: { op: 'count' }, groupBy: 'year' }), null);
    assert.equal(chartRequirement('area', { measure: { op: 'count' }, groupBy: 'difficulty' }), null);
    assert.equal(chartRequirement('donut', { measure: { op: 'count' }, groupBy: 'cache_type' }), null);
    assert.equal(chartRequirement('number', { measure: { op: 'count' }, groupBy: 'none' }), null);
    assert.equal(chartRequirement('calendar', { measure: { op: 'count' }, groupBy: 'day' }), null);
    assert.equal(chartRequirement('heatmap', { measure: { op: 'count' }, groupBy: 'dt' }), null);
    assert.equal(chartRequirement('heatmap', { measure: { op: 'count' }, groupBy: 'year', splitBy: 'cache_type' }), null);
    assert.equal(chartRequirement('radar', { measure: { op: 'mean', field: 'difficulty' }, groupBy: 'cache_type' }), null);
    assert.equal(chartRequirement('challenge', { measure: { op: 'count' }, groupBy: 'dt' }), null);
    assert.equal(chartRequirement('map', { measure: { op: 'count' }, groupBy: 'zone_country' }), null);
    assert.equal(chartRequirement('bump', { measure: { op: 'count' }, groupBy: 'year', splitBy: 'cache_type' }), null);
    // Indisponible → la clé de la règle qui manque, sur un regroupement
    // « par année » (barres, courbe et aire seules y sont dessinables).
    const year = { measure: { op: 'count' }, groupBy: 'year' };
    assert.equal(chartRequirement('number', year), 'need_total');
    assert.equal(chartRequirement('donut', year), 'need_parts_additive');
    assert.equal(chartRequirement('radar', year), 'need_parts');
    assert.equal(chartRequirement('calendar', year), 'need_day');
    assert.equal(chartRequirement('heatmap', year), 'need_dt_or_split');
    assert.equal(chartRequirement('bump', year), 'need_time_split_single');
    assert.equal(chartRequirement('challenge', year), 'need_challenge');
    assert.equal(chartRequirement('map', year), 'need_zone');
    // Courbe et aire sur une catégorie sans ordre : le temps leur manque.
    assert.equal(chartRequirement('line', { measure: { op: 'count' }, groupBy: 'cache_type' }), 'need_time');
    assert.equal(chartRequirement('area', { measure: { op: 'count' }, groupBy: 'cache_type' }), 'need_time');
    // Anneau : une mesure qui ne s'additionne pas le refuse même sur une
    // caractéristique.
    assert.equal(chartRequirement('donut', { measure: { op: 'mean', field: 'difficulty' }, groupBy: 'cache_type' }), 'need_parts_additive');
    // Anneau et radar d'une catégorie à longue traîne (grille D/T…).
    assert.equal(chartRequirement('donut', { measure: { op: 'count' }, groupBy: 'dt' }), 'need_few_parts');
    assert.equal(chartRequirement('radar', { measure: { op: 'count' }, groupBy: 'owner' }), 'need_few_parts');
    // Classement : le découpage seul ne suffit pas hors du temps, ni avec
    // plusieurs sources.
    assert.equal(chartRequirement('bump', { measure: { op: 'count' }, groupBy: 'cache_type', splitBy: 'year' }), 'need_time_split_single');
    assert.equal(chartRequirement('bump', { measure: { op: 'count' }, groupBy: 'year', splitBy: 'cache_type', extraSources: ['dnf'] }), 'need_time_split_single');
    // Grille de défi : refusée par une mesure qui ne compte pas.
    assert.equal(chartRequirement('challenge', { measure: { op: 'mean', field: 'difficulty' }, groupBy: 'dt' }), 'need_challenge');
    // Repli : les barres d'une carte ou du mois de publication.
    assert.equal(chartRequirement('bar', { measure: { op: 'count' }, groupBy: 'zone_country' }), 'unavailable');
    assert.equal(chartRequirement('bar', { measure: { op: 'count' }, groupBy: 'published_month' }), 'unavailable');
    // Un type inconnu n'est jamais dessinable : repli, sans erreur.
    assert.equal(chartRequirement('unknown', year), 'unavailable');
    assert.equal(chartRequirement(null, year), null);
});

test('grille de défi : un comptage d’une source, sans 2ᵉ dimension ; Jasmer n’a qu’elle', () => {
    assert.ok(allowedCharts({ measure: { op: 'count' }, groupBy: 'day_of_year' }).includes('challenge'));
    assert.ok(allowedCharts({ measure: { op: 'distinct', field: 'caches' }, groupBy: 'dt' }).includes('challenge'));
    assert.ok(!allowedCharts({ measure: { op: 'mean', field: 'difficulty' }, groupBy: 'month' }).includes('challenge'));
    assert.ok(!allowedCharts({ measure: { op: 'count' }, groupBy: 'dt', splitBy: 'cache_type' }).includes('challenge'));
    assert.ok(!allowedCharts({ measure: { op: 'count' }, groupBy: 'dt', extraSources: ['dnf'] }).includes('challenge'));
    assert.ok(!allowedCharts({ measure: { op: 'count' }, groupBy: 'year' }).includes('challenge'));
    assert.deepEqual(allowedCharts({ measure: { op: 'count' }, groupBy: 'published_month' }), ['challenge']);
    const jasmer = normalizeChartSpec({ groupBy: 'published_month', splitBy: 'cache_type', view: { chart: 'bar' } });
    assert.equal(jasmer.view.chart, 'challenge');
    assert.equal(jasmer.splitBy, null);
    assert.deepEqual(jasmer.compare.layout, 'overlay');
    // Mois de publication : trouvailles et DNF seulement, jamais en 2ᵉ dimension.
    assert.equal(normalizeChartSpec({ source: 'owned', groupBy: 'published_month' }).groupBy, 'year');
    assert.equal(normalizeChartSpec({ groupBy: 'dt', splitBy: 'published_month' }).splitBy, null);
});

test('un graphique incompatible est remplacé par le premier compatible', () => {
    assert.equal(normalizeChartSpec({ groupBy: 'none', view: { chart: 'line' } }).view.chart, 'number');
    assert.equal(normalizeChartSpec({ groupBy: 'month', view: { chart: 'donut' } }).view.chart, 'bar');
    assert.equal(normalizeChartSpec({ groupBy: 'month', view: { chart: 'line' } }).view.chart, 'line');
    assert.equal(normalizeChartSpec({ groupBy: 'country', view: { chart: 'donut' } }).view.chart, 'donut');
    assert.equal(normalizeChartSpec({ measure: { op: 'mean' }, groupBy: 'country', view: { chart: 'donut' } }).view.chart, 'bar');
});

test('vue : valeurs inconnues remplacées, top borné', () => {
    const view = normalizeChartSpec({
        view: { orientation: 'diagonal', stack: 'yes', palette: 'rainbow', top: 999, sort: 'random' },
    }).view;
    assert.equal(view.orientation, 'vertical');
    assert.equal(view.stack, false);
    assert.equal(view.palette, 'auto');
    assert.equal(view.top, 50);
    assert.equal(view.sort, 'natural');
    assert.equal(normalizeChartSpec({ view: { top: 1 } }).view.top, 3);
    assert.equal(normalizeChartSpec({ view: { top: '7' } }).view.top, 7);
});

test('petits graphiques par ligne : absent = automatique, 1 à 8, proposé seulement en petits graphiques', () => {
    // Automatique : la clé n'existe pas (descriptions existantes inchangées).
    assert.equal('columns' in normalizeChartSpec({}).view, false);
    assert.equal('columns' in normalizeChartSpec({ view: { columns: 0 } }).view, false);
    assert.equal('columns' in normalizeChartSpec({ view: { columns: 9 } }).view, false);
    assert.equal('columns' in normalizeChartSpec({ view: { columns: 2.5 } }).view, false);
    assert.equal(normalizeChartSpec({ view: { columns: 3 } }).view.columns, 3);
    assert.equal(normalizeChartSpec({ view: { columns: '2' } }).view.columns, 2);
    const years = [{ kind: 'year', year: 2025 }, { kind: 'year', year: 2024 }];
    const side = normalizeChartSpec({ groupBy: 'month_of_year', periods: years, compare: { layout: 'side' } });
    assert.equal(columnsApply(side), true);
    assert.equal(columnsApply({ ...side, compare: { ...side.compare, layout: 'overlay' } }), false);
    // Une seule période : un seul graphique, rien à répartir.
    assert.equal(columnsApply({ ...side, periods: null }), false);
    // « Chaque année » : plusieurs graphiques.
    assert.equal(columnsApply({ ...side, periods: [{ kind: 'each', unit: 'year' }] }), true);
    // Anneaux : toujours côte à côte.
    const donut = normalizeChartSpec({ groupBy: 'cache_type', periods: years, view: { chart: 'donut' } });
    assert.equal(columnsApply(donut), true);
    assert.equal(columnsApply({ ...side, view: { ...side.view, chart: 'radar' } }), false);
});

test('filtres : null hérite, objet propre (même vide), valeurs canoniques et dédoublonnées', () => {
    assert.equal(normalizeFilters(null), null);
    assert.equal(normalizeFilters(undefined), null);
    assert.equal(normalizeFilters(['France']), null);
    assert.deepEqual(normalizeFilters({}), {});
    assert.deepEqual(normalizeFilters({ country: [] }), {});
    assert.deepEqual(normalizeFilters({
        country: [' France ', 'France', '', 12, null],
        difficulty: ['1.5', 2, '2.0', 6, 1.25, 'x', true],
        published_year: [2004, '2010', 1850, 'abc'],
        source_kind: ['lab', 'geocache', 'other'],
        bogus: ['x'],
    }), {
        source_kind: ['lab', 'geocache'],
        difficulty: ['1.5', '2'],
        country: ['France', '12'],
        published_year: ['2004', '2010'],
    });
    const many = Array.from({ length: FILTER_VALUES_MAX + 20 }, (_, i) => `v${i}`);
    assert.equal(normalizeFilters({ owner: many }).owner.length, FILTER_VALUES_MAX);
});

test('périodes : chaque sorte, bornes remises dans l\'ordre, libellé facultatif', () => {
    assert.deepEqual(normalizePeriod({ kind: 'all' }), { kind: 'all' });
    assert.deepEqual(normalizePeriod({ kind: 'year', year: '2024' }), { kind: 'year', year: 2024 });
    assert.equal(normalizePeriod({ kind: 'year', year: 1850 }), null);
    assert.equal(normalizePeriod({ kind: 'year', year: 2024.5 }), null);
    assert.deepEqual(normalizePeriod({ kind: 'month', year: 2024, month: 2 }), { kind: 'month', year: 2024, month: 2 });
    assert.equal(normalizePeriod({ kind: 'month', year: 2024, month: 13 }), null);
    assert.deepEqual(normalizePeriod({ kind: 'range', from: '2024-03-01', to: '2023-01-31' }),
        { kind: 'range', from: '2023-01-31', to: '2024-03-01' });
    assert.equal(normalizePeriod({ kind: 'range', from: '2023-02-29', to: '2023-03-01' }), null);
    assert.equal(normalizePeriod({ kind: 'range', from: '2023-02-01T00:00', to: '2023-03-01' }), null);
    assert.deepEqual(normalizePeriod({ kind: 'rolling' }), { kind: 'rolling', unit: 'month', count: 12 });
    assert.deepEqual(normalizePeriod({ kind: 'rolling', unit: 'day', count: 99999 }), { kind: 'rolling', unit: 'day', count: 3650 });
    assert.deepEqual(normalizePeriod({ kind: 'each' }), { kind: 'each', unit: 'year' });
    assert.deepEqual(normalizePeriod({ kind: 'each', unit: 'month', from: '2024-12-31', to: '2020-01-01' }),
        { kind: 'each', unit: 'month', from: '2020-01-01', to: '2024-12-31' });
    assert.deepEqual(normalizePeriod({ kind: 'each', from: 'bad', to: '2020-01-01' }),
        { kind: 'each', unit: 'year', to: '2020-01-01' });
    assert.deepEqual(normalizePeriod({ kind: 'year', year: 2024, label: '  L\'an\ndernier ' }),
        { kind: 'year', year: 2024, label: 'L\'an dernier' });
    assert.equal(normalizePeriod({ kind: 'week' }), null);
    assert.equal(normalizePeriod('2024'), null);
});

test('liste de périodes : null hérite, invalides écartées, plafond', () => {
    assert.equal(normalizePeriods(null), null);
    assert.equal(normalizePeriods([]), null);
    assert.equal(normalizePeriods([{ kind: 'bogus' }]), null);
    assert.deepEqual(normalizePeriods([{ kind: 'bogus' }, { kind: 'all' }]), [{ kind: 'all' }]);
    const many = Array.from({ length: MAX_PERIODS + 5 }, (_, i) => ({ kind: 'year', year: 2000 + i }));
    assert.equal(normalizePeriods(many).length, MAX_PERIODS);
});

test('comparaison : normalisation et « à date »', () => {
    const compare = normalizeChartSpec({
        groupBy: 'country', compare: { normalize: 'per_day', toDate: false, layout: 'side' },
    }).compare;
    assert.deepEqual(compare, { layout: 'side', align: 'calendar', normalize: 'per_day', toDate: false, highlight: false });
    assert.equal(normalizeChartSpec({ compare: { normalize: 'log' } }).compare.normalize, 'none');
    assert.equal(normalizeChartSpec({ compare: 'overlay' }).compare.layout, 'overlay');
});

test('mise en avant de la plus récente : courbes superposées de plusieurs périodes, une série chacune', () => {
    const base = {
        groupBy: 'month_of_year', periods: [{ kind: 'each', unit: 'year' }],
        view: { chart: 'line' }, compare: { layout: 'overlay', highlight: true },
    };
    const on = normalizeChartSpec(base);
    assert.equal(on.compare.highlight, true);
    assert.equal(highlightApplies(on), true);
    assert.equal(periodsHighlighted(on), true);
    assert.equal(normalizeChartSpec({ ...base, view: { chart: 'area' } }).compare.highlight, true);
    // Deux périodes listées suffisent.
    assert.equal(normalizeChartSpec({ ...base, periods: [{ kind: 'year', year: 2025 }, { kind: 'year', year: 2024 }] }).compare.highlight, true);
    // Sans objet : barres, côte à côte, une seule période, 2ᵉ dimension,
    // plusieurs sources, survie.
    const off = [
        { ...base, view: { chart: 'bar' } },
        { ...base, compare: { layout: 'side', highlight: true } },
        { ...base, periods: [{ kind: 'year', year: 2025 }] },
        { ...base, periods: null },
        { ...base, splitBy: 'cache_type' },
        { ...base, extraSources: ['dnf'] },
    ];
    for (const raw of off) {
        const spec = normalizeChartSpec(raw);
        assert.equal(spec.compare.highlight, false, JSON.stringify(raw));
        assert.equal(periodsHighlighted({ ...spec, compare: { ...spec.compare, highlight: true } }), false, JSON.stringify(raw));
    }
    // Défaut : coupé ; une valeur non booléenne ne l'allume pas.
    assert.equal(normalizeChartSpec({ ...base, compare: { layout: 'overlay' } }).compare.highlight, false);
    assert.equal(normalizeChartSpec({ ...base, compare: { layout: 'overlay', highlight: 'yes' } }).compare.highlight, false);
    // Plus de coupe à huit à signaler : la mise en avant les garde toutes.
    assert.equal(overlayCutsPeriods(on, { truncated: true, periods: new Array(40) }), false);
    assert.equal(overlayCutsPeriods({ ...on, compare: { ...on.compare, highlight: false } }, { truncated: true, periods: new Array(8) }), true);
});

test('la normalisation est idempotente sur des entrées abîmées', () => {
    const inputs = [
        null, 42, 'x', [],
        { measure: { op: 'cumulative' }, groupBy: 'owner', splitBy: 'owner', view: { chart: 'donut' } },
        { groupBy: 'none', splitBy: 'year', view: { chart: 'heatmap' }, compare: { layout: 'delta', align: 'absolute' } },
        { source: 'evolution:7', measure: { op: 'active' }, groupBy: 'weekday', periods: [{ kind: 'all' }, {}] },
    ];
    for (const input of inputs) {
        const once = normalizeChartSpec(input, fixedId);
        assert.deepEqual(normalizeChartSpec(once, fixedId), once, JSON.stringify(input));
    }
});

// ---------------------------------------------------------------------------
// Sources (lot 4)
// ---------------------------------------------------------------------------

import {
    evolutionDatasetOf,
    evolutionSource,
    hasSeveralSeries,
    sameSourceGroup,
    sourceDimensions,
    sourceFamily,
} from '../../static/js/chart_spec.mjs';

test('familles de sources : personnelles d\'un côté, chaque jeu Évolution de l\'autre', () => {
    assert.equal(sourceFamily('finds'), 'personal');
    assert.equal(sourceFamily('poses.favorites'), 'personal');
    assert.equal(sourceFamily('evolution:3'), 'evolution');
    assert.equal(sourceFamily('evolution:3:archived'), 'evolution');
    assert.equal(evolutionDatasetOf('evolution:12:archived'), 12);
    assert.equal(evolutionDatasetOf('finds'), null);
    assert.equal(evolutionSource(4), 'evolution:4');
    assert.equal(evolutionSource(4, { archived: true }), 'evolution:4:archived');
    assert.ok(isChartSource('evolution:4:archived'));
    assert.ok(!isChartSource('evolution:4:placed'));
    assert.ok(sameSourceGroup('finds', 'poses.received'));
    assert.ok(sameSourceGroup('evolution:2', 'evolution:2:archived'));
    assert.ok(!sameSourceGroup('evolution:2', 'evolution:3'));
    assert.ok(!sameSourceGroup('finds', 'evolution:2'));
});

test('sources ajoutées : même groupe, sans doublon, plafonnées', () => {
    const spec = normalizeChartSpec({
        source: 'finds',
        extraSources: ['poses.received', 'finds', 'evolution:2', 'poses.received', 'dnf', 'owned', 'poses.dnf'],
    });
    assert.deepEqual(spec.extraSources, ['poses.received', 'dnf', 'owned']);
    const evo = normalizeChartSpec({ source: 'evolution:2', extraSources: ['evolution:2:archived', 'evolution:3', 'finds'] });
    assert.deepEqual(evo.extraSources, ['evolution:2:archived']);
    assert.equal(hasSeveralSeries(evo), true);
    assert.equal(hasSeveralSeries(normalizeChartSpec({})), false);
});

test('dimensions selon la source, communes à plusieurs sources', () => {
    assert.ok(sourceDimensions('finds').includes('attribute'));
    assert.ok(!sourceDimensions('owned').includes('owner'));
    assert.ok(sourceDimensions('poses.received').includes('finder'));
    assert.ok(sourceDimensions('evolution:2').includes('county'));
    assert.ok(!sourceDimensions('evolution:2').includes('age'));
    const shared = sourceDimensions(['finds', 'poses.received']);
    assert.ok(shared.includes('age'));
    assert.ok(!shared.includes('finder'));
    assert.ok(!shared.includes('owner'));
    // Une dimension étrangère à la source est remplacée.
    assert.equal(normalizeChartSpec({ source: 'owned', groupBy: 'owner' }).groupBy, 'year');
    assert.equal(normalizeChartSpec({ source: 'poses.received', groupBy: 'finder' }).groupBy, 'finder');
    assert.equal(normalizeChartSpec({ source: 'finds', extraSources: ['poses.received'], groupBy: 'finder' }).groupBy, 'year');
    assert.equal(normalizeChartSpec({ source: 'finds', groupBy: 'year', splitBy: 'county' }).splitBy, null);
});

test('mesures selon la source : actives pour les caches posées et publiées, visiteurs pour Mes poses', () => {
    assert.deepEqual(normalizeChartSpec({ source: 'owned', measure: { op: 'active' }, groupBy: 'cache_type' }).measure, { op: 'active' });
    assert.equal(normalizeChartSpec({ source: 'owned', measure: { op: 'active' }, groupBy: 'cache_type' }).groupBy, 'cache_type');
    assert.deepEqual(normalizeChartSpec({ source: 'evolution:2:archived', measure: { op: 'active' } }).measure, { op: 'count' });
    assert.deepEqual(normalizeChartSpec({ source: 'owned', extraSources: ['finds'], measure: { op: 'active' } }).measure, { op: 'count' });
    assert.deepEqual(normalizeChartSpec({ source: 'poses.received', measure: { op: 'distinct', field: 'finder' } }).measure,
        { op: 'distinct', field: 'finder' });
    assert.deepEqual(normalizeChartSpec({ source: 'finds', measure: { op: 'distinct', field: 'finder' } }).measure,
        { op: 'distinct', field: 'caches' });
    assert.deepEqual(normalizeChartSpec({ source: 'owned', measure: { op: 'mean', field: 'age' } }).measure,
        { op: 'mean', field: 'difficulty' });
});

test('écart entre deux sources sur une période', () => {
    const spec = { periods: [{ kind: 'year', year: 2024 }], extraSources: ['poses.received'], view: { chart: 'bar' } };
    assert.ok(allowedLayouts(spec).includes('delta'));
    assert.ok(!allowedLayouts({ ...spec, periods: [{ kind: 'year', year: 2024 }, { kind: 'previous' }] }).includes('delta'));
    assert.ok(!allowedLayouts({ ...spec, extraSources: ['poses.received', 'dnf'] }).includes('delta'));
});
