// Adaptateur ECharts de la page Statistiques (static/js/chart_echarts.mjs) :
// forme des options, jamais les pixels.
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowedCharts, allowedLayouts, milestonesApply, normalizeChartSpec, overlayCutsPeriods } from '../../static/js/chart_spec.mjs';
import { findsTable, posesTables } from '../../static/js/chart_sources.mjs';
import { milestoneThresholds, runChartQuery } from '../../static/js/chart_query.mjs';
import { lockOption, revealResult } from '../../static/js/chart_video.mjs';
import { makeLabels } from '../../static/js/chart_labels.mjs';
import {
    CALENDAR_MAX_YEARS, buildChartOption, heatCellLabel, bumpRanks, calendarCell, laidOutInPixels, seriesIdentity, RIDGE_PEAK, ridgeHeight, clickTarget, calendarYears, chartHeight, contrastRatio, cumulativeFloor, distinctTypeColors, donutTotalShown, escapeHtml, numberModel, rampColor, thumbnailOption, trendModel, verdictModel, withClickHint,
} from '../../static/js/chart_echarts.mjs';
import { dayNumber } from '../../static/js/stats_model.mjs';

const TODAY = dayNumber({ y: 2026, m: 11, d: 8 });
const tokens = {
    text: '#1f2b38',
    textMuted: '#5b6878',
    grid: '#e8ecf1',
    surface: '#ffffff',
    others: '#a9b1bb',
    unknown: '#cfd5dc',
    series: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
    up: '#2a78d6',
    down: '#e34948',
    empty: '#eef1f5',
    heat: ['#e8f1fc', '#104281'],
};
const typeColors = { 'Traditional Cache': '#008000', 'Multi-cache': '#FFA500', 'Locationless (Reverse) Cache': '#FFFFFF' };
const ctx = { labels: makeLabels({ locale: 'fr' }), tokens, typeColors, attributeName: (k) => k };

const table = findsTable({
    count: 5,
    date: ['2025-01-01', '2025-01-02', '2025-03-03', '2026-01-04', '2026-02-05'],
    published: [null, null, null, null, null],
    kind: [0, 0, 0, 0, 0],
    code: ['GC1', 'GC2', 'GC3', 'GC4', 'GC5'],
    difficulty: [1, 2, 3, 4, 5],
    terrain: [1, 2, 3, 4, 5],
    cache_type: [0, 1, 0, 2, -1],
    container: [-1, -1, -1, -1, -1],
    country: [0, 0, 0, 0, 0],
    state: [-1, -1, -1, -1, -1],
    owner: [0, 1, 2, 3, 4],
    attributes: [[], [], [], [], []],
    dicts: {
        cache_type: ['Traditional Cache', 'Multi-cache', 'Locationless (Reverse) Cache'],
        container: [], country: ['France'], state: [], owner: ['A', 'B', 'C', 'D', 'E'], attribute: [],
    },
});

function option(raw, options = {}) {
    const spec = normalizeChartSpec(raw, () => 'abcdef');
    const result = runChartQuery(spec, table, { today: TODAY, ...options });
    return { spec, result, option: buildChartOption(result, spec, ctx) };
}

test('barres d\'une série : marques fines, bout arrondi, pas de légende', () => {
    const { option: o } = option({ groupBy: 'year' });
    assert.equal(o.series.length, 1);
    const [bar] = o.series;
    assert.equal(bar.type, 'bar');
    assert.equal(bar.barMaxWidth, 24);
    assert.deepEqual(bar.itemStyle.borderRadius, [4, 4, 0, 0]);
    assert.deepEqual(bar.data, [3, 2]);
    assert.equal(bar.color, tokens.series[0]);
    assert.equal(o.legend.show, false);
    assert.deepEqual(o.xAxis.data, ['2025', '2026']);
    assert.equal(o.yAxis.type, 'value');
    assert.equal(o.tooltip.trigger, 'axis');
    assert.equal(o.aria.enabled, true);
    assert.equal(o.yAxis.splitLine.lineStyle.type, 'solid');
});

test('barres horizontales : axes échangés, première catégorie en haut', () => {
    const { option: o } = option({ groupBy: 'owner', view: { orientation: 'horizontal' } });
    assert.equal(o.yAxis.type, 'category');
    assert.equal(o.yAxis.inverse, true);
    assert.equal(o.xAxis.type, 'value');
    assert.deepEqual(o.series[0].itemStyle.borderRadius, [0, 4, 4, 0]);
});

test('types de caches : couleurs de la carte, blanc illisible remplacé, inconnu en gris', () => {
    const { result, option: o } = option({ groupBy: 'cache_type' });
    const colors = Object.fromEntries(result.keys.map((key, i) => [key, o.series[0].data[i].itemStyle.color]));
    assert.equal(colors['Traditional Cache'], '#008000');
    assert.equal(colors['Multi-cache'], '#FFA500');
    assert.equal(colors['Locationless (Reverse) Cache'], tokens.textMuted);
    assert.equal(colors.unknown, tokens.unknown);
});

test('types de même couleur sur la carte : une nuance chacun, stable et lisible sur le fond', () => {
    const shared = { 'Unknown Cache': '#0000FF', 'Wherigo Cache': '#0000FF', 'Letterbox Hybrid': '#0000FF',
        'Earthcache': '#87CEEB', 'Virtual Cache': '#87CEEB', 'Traditional Cache': '#008000' };
    for (const surface of ['#ffffff', '#1b2635']) {
        const colors = distinctTypeColors(shared, surface);
        // Le premier type de chaque couleur la garde, un type seul aussi.
        assert.equal(colors['Unknown Cache'], '#0000FF');
        assert.equal(colors.Earthcache, '#87CEEB');
        assert.equal(colors['Traditional Cache'], '#008000');
        // Six types, six couleurs.
        assert.equal(new Set(Object.values(colors)).size, 6);
        // Une nuance n'est pas moins lisible sur le fond que la couleur d'origine (ou que 2:1).
        for (const type of ['Wherigo Cache', 'Letterbox Hybrid']) {
            assert.ok(contrastRatio(colors[type], surface) >= Math.min(2, contrastRatio('#0000FF', surface)), `${type} sur ${surface}`);
        }
        // Même objet, même fond : même résultat (un type garde sa nuance d'un graphique à l'autre).
        assert.equal(distinctTypeColors(shared, surface), colors);
    }
    // Sur fond sombre, pas de bleu marine qui se fondrait dans le fond.
    assert.notEqual(distinctTypeColors(shared, '#1b2635')['Wherigo Cache'], distinctTypeColors(shared, '#ffffff')['Wherigo Cache']);
});

test('anneau : deux types de même couleur sur la carte y ont deux parts distinctes', () => {
    const shared = { ...typeColors, 'Multi-cache': '#008000' };
    const spec = normalizeChartSpec({ groupBy: 'cache_type', view: { chart: 'donut' } }, () => 'abcdef');
    const result = runChartQuery(spec, table, { today: TODAY });
    const o = buildChartOption(result, spec, { ...ctx, typeColors: shared });
    assert.equal(o.series[0].data[0].itemStyle.color, '#008000');
    assert.equal(new Set(o.series[0].data.map((d) => d.itemStyle.color)).size, o.series[0].data.length);
});

test('cumul depuis le début sur une période tardive : l\'axe ne part plus de zéro', () => {
    const progress = { groupBy: 'month', measure: { op: 'cumulative', from: 'all' }, view: { chart: 'area' } };
    // 2026 : 3 trouvailles avant, la courbe va de 4 à 5 — depuis zéro, un trait plat.
    const late = option({ ...progress, periods: [{ kind: 'year', year: 2026 }] });
    const floor = late.option.yAxis.min;
    assert.ok(floor > 0 && floor <= 4, `bas de l'axe ${floor}`);
    assert.equal(cumulativeFloor(late.result, late.spec), floor);
    // Toute la période : la courbe part de 1, l'axe de zéro.
    assert.equal(option(progress).option.yAxis.min, undefined);
    // Barres : leur longueur est la valeur, toujours depuis zéro.
    assert.equal(option({ ...progress, view: { chart: 'bar' }, periods: [{ kind: 'year', year: 2026 }] }).option.yAxis.min, undefined);
    // Cumul de la seule période : il part de zéro.
    assert.equal(option({ ...progress, measure: { op: 'cumulative' }, periods: [{ kind: 'year', year: 2026 }] }).option.yAxis.min, undefined);
    // Côte à côte : même bas d'axe pour chaque petit graphique.
    const side = option({ ...progress, periods: [{ kind: 'year', year: 2026 }, { kind: 'previous' }],
        compare: { layout: 'side', toDate: false } }).option;
    assert.equal(new Set(side.yAxis.map((axis) => axis.min)).size, 1);
});

test('bas d\'axe d\'un cumul : valeur ronde sous la plus petite valeur', () => {
    const spec = { measure: { op: 'cumulative', from: 'all' }, view: { chart: 'line' } };
    const result = (values) => ({ normalize: 'none', series: [{ values }] });
    assert.equal(cumulativeFloor(result([2950, 3100, null, 3326]), spec), 2900);
    assert.equal(cumulativeFloor(result([12040, 12050, 12061]), spec), 12040);
    // La courbe occupe déjà plus de la moitié de la hauteur : zéro.
    assert.equal(cumulativeFloor(result([64, 2000, 4000]), spec), undefined);
    // Plate (rien de trouvé sur la période) : zéro, la ligne reste en haut.
    assert.equal(cumulativeFloor(result([3000, 3000]), spec), undefined);
    // Un objectif déjà dépassé reste dans le cadre.
    assert.equal(cumulativeFloor(result([2950, 3326]), { ...spec, goal: { value: 1000 } }), undefined);
});

test('bilan d\'une comparaison : réponse en clair, à date, flèche dans le bon sens', () => {
    const periods = [{ kind: 'current', unit: 'year' }, { kind: 'previous' }];
    const { spec, result } = option({ groupBy: 'month_of_year', measure: { op: 'cumulative' }, periods,
        compare: { toDate: false }, view: { chart: 'line' } });
    const model = verdictModel(result, spec, ctx);
    // 2026 au 8 novembre : 2 ; 2025 au 8 novembre : 3.
    assert.equal(model.sign, -1);
    assert.equal(model.lead, '2026 à ce jour : 2');
    assert.equal(model.text, '−1');
    assert.match(model.ratio, /33\s?%/);
    assert.match(model.versus, /^par rapport au 8 nov\.? 2025$/);
    // Périodes révolues : sur toute leur durée, « par rapport à 2024 » (2026,
    // en cours, se compare à date même nommée par son année).
    const whole = option({ groupBy: 'month', periods: [{ kind: 'year', year: 2025 }, { kind: 'year', year: 2024 }],
        view: { chart: 'bar' } });
    const past = verdictModel(whole.result, whole.spec, ctx);
    assert.equal(past.lead, '2025 : 3');
    assert.equal(past.versus, 'par rapport à 2024');
    assert.equal(past.ratio, '');
    // Le chiffre clé a déjà son écart ; une seule période n'a pas de bilan.
    const number = option({ groupBy: 'none', periods, view: { chart: 'number' } });
    assert.equal(verdictModel(number.result, number.spec, ctx), null);
    const single = option({ groupBy: 'month' });
    assert.equal(verdictModel(single.result, single.spec, ctx), null);
});

test('aide de clic : ligne ajoutée au bas de l\'infobulle, échappée, rien sur une infobulle vide', () => {
    const { option: o } = option({ groupBy: 'year' });
    const hinted = withClickHint(o, 'Cliquer : voir <la> carte', tokens);
    const params = [{ dataIndex: 0, seriesIndex: 0, value: 3, color: '#2a78d6', axisValueLabel: '2025' }];
    const base = o.tooltip.formatter(params);
    const html = hinted.tooltip.formatter(params);
    assert.ok(html.startsWith(base));
    assert.match(html, /Cliquer : voir &lt;la&gt; carte<\/div>$/);
    assert.match(html, new RegExp(tokens.textMuted));
    // L'option d'origine n'est pas touchée ; sans aide, rien ne change.
    assert.equal(o.tooltip.formatter(params), base);
    assert.equal(withClickHint(o, null, tokens), o);
    // Infobulle vide (case sans valeur) : reste vide.
    const empty = withClickHint({ tooltip: { formatter: () => '' } }, 'Cliquer', tokens);
    assert.equal(empty.tooltip.formatter(), '');
});

test('mini-barres d\'un chiffre clé : une par année, en part de la plus forte, année en cours repérée', () => {
    const { spec, result } = option({ groupBy: 'year', periods: [{ kind: 'all' }] });
    // 2025 : 3 trouvailles, 2026 (en cours) : 2.
    const model = trendModel(result, spec, { ...ctx, today: TODAY });
    assert.deepEqual(model.bars.map((b) => [b.label, b.value, b.partial]), [['2025', 3, false], ['2026', 2, true]]);
    assert.equal(model.bars[0].level, 1);
    assert.match(model.text, /^Par année : 2025 : 3 · 2026 : 2$/);
    // Une seule année : rien à situer.
    const one = option({ groupBy: 'year', periods: [{ kind: 'year', year: 2025 }] });
    assert.equal(trendModel(one.result, one.spec, ctx), null);
});

test('anneau : une part par catégorie non vide, légende, pourcentages en infobulle', () => {
    const { option: o } = option({ groupBy: 'cache_type', view: { chart: 'donut' } });
    assert.equal(o.series[0].type, 'pie');
    assert.deepEqual(o.series[0].radius, ['48%', '72%']);
    assert.equal(o.series[0].data.length, 4);
    assert.equal(o.series[0].data[0].itemStyle.color, '#008000');
    assert.notEqual(o.legend.show, false);
    const tip = o.tooltip.formatter({ color: '#008000', name: 'Traditionnelle', value: 2, seriesIndex: 0 });
    assert.match(tip, /40\s?%/);
});

test('anneau en vidéo : place et légende du résultat complet dès la première part', () => {
    const { spec, result } = option({ groupBy: 'cache_type', view: { chart: 'donut' } });
    const full = buildChartOption(result, spec, ctx);
    // Une seule part révélée : sans `layoutResult`, l'anneau serait centré,
    // sans légende — il glissait à gauche à l'arrivée de la deuxième.
    const first = result.series[0].values.findIndex((v) => v > 0);
    const partial = { ...result, series: [{ ...result.series[0], values: result.series[0].values.map((v, k) => (k === first ? v : null)) }] };
    assert.deepEqual(buildChartOption(partial, spec, ctx).series[0].center, ['50%', '50%']);
    const video = buildChartOption(partial, spec, { ...ctx, layoutResult: result });
    assert.deepEqual(video.series[0].center, full.series[0].center);
    assert.deepEqual(video.series[0].data.map((d) => d.name), full.series[0].data.map((d) => d.name));
    assert.notEqual(video.legend.show, false);
    // Les parts à venir sont vides (ni secteur ni étiquette).
    assert.deepEqual(video.series[0].data.map((d) => d.value === '-'), full.series[0].data.map((d) => d.keyIndex !== first));
    const tip = video.tooltip.formatter({ color: '#008000', name: 'x', value: result.series[0].values[first], seriesIndex: 0 });
    assert.match(tip, /100\s?%/);
});

test('courbe et aire : trait de 2 px, aire à 10 %, points masqués sur un long axe', () => {
    const line = option({ groupBy: 'month', view: { chart: 'line' } }).option;
    assert.equal(line.series[0].type, 'line');
    assert.equal(line.series[0].lineStyle.width, 2);
    assert.equal(line.series[0].areaStyle, undefined);
    const area = option({ groupBy: 'month', view: { chart: 'area' } }).option;
    assert.equal(area.series[0].areaStyle.opacity, 0.1);
    const days = option({ groupBy: 'day', view: { chart: 'line' } }).option;
    assert.equal(days.series[0].showSymbol, false);
    // Plus de 400 jours : zoom à la molette et glissière.
    assert.deepEqual(days.dataZoom.map((z) => z.type), ['inside', 'slider']);
    // Une vingtaine de mois : ni l'un ni l'autre.
    assert.equal(line.dataZoom, undefined);
});

test('plusieurs périodes : une série chacune, nommée par sa période, légende affichée', () => {
    const { option: o } = option({
        groupBy: 'month_of_year',
        periods: [{ kind: 'year', year: 2025 }, { kind: 'year', year: 2026 }],
    });
    // 2026 est en cours (aujourd'hui = 8 novembre 2026) : 2025 est coupé
    // au même jour (« à date », par défaut).
    assert.deepEqual(o.series.map((s) => s.name), ['2025 (au 8 nov.)', '2026 (en cours)']);
    assert.deepEqual(o.series.map((s) => s.color), [tokens.series[0], tokens.series[1]]);
    assert.notEqual(o.legend.show, false);
    assert.equal(o.grid.top, 36);
});

test('2ᵉ dimension par type : la couleur suit le type, pas le rang', () => {
    const { option: o } = option({ groupBy: 'year', splitBy: 'cache_type' });
    const byName = Object.fromEntries(o.series.map((s) => [s.name, s.color]));
    assert.equal(byName['Traditional Cache'], '#008000');
    assert.equal(byName['Multi-cache'], '#FFA500');
});

test('échelle logarithmique : zéros retirés', () => {
    const { option: o } = option({ groupBy: 'month', view: { log: true } });
    assert.equal(o.yAxis.type, 'log');
    assert.ok(!o.series[0].data.includes(0));
});

test('étiquettes de valeur : seulement si demandées et pas trop de barres', () => {
    assert.equal(option({ groupBy: 'year', view: { labels: true } }).option.series[0].label.show, true);
    assert.equal(option({ groupBy: 'year' }).option.series[0].label.show, false);
    assert.equal(option({ groupBy: 'day', view: { labels: true } }).option.series[0].label.show, false);
});

test('infobulle : clé en toutes lettres, valeur formatée, HTML échappé', () => {
    const { option: o } = option({ groupBy: 'owner' });
    const html = o.tooltip.formatter([{ dataIndex: 0, seriesIndex: 0, value: 1, color: '#000' }]);
    assert.match(html, /<b>1<\/b>/);
    assert.equal(escapeHtml('<b>"A" & \'B\'</b>'), '&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;');
});

test('chiffre clé : pas d\'option ECharts, valeur formatée', () => {
    const { spec, result, option: o } = option({ groupBy: 'none', view: { chart: 'number' } });
    assert.equal(o, null);
    assert.deepEqual(numberModel(result, spec, ctx), [{ label: '', value: 5, text: '5', record: '', delta: null }]);
});

test('contraste', () => {
    assert.equal(Math.round(contrastRatio('#ffffff', '#000000')), 21);
    assert.equal(contrastRatio('#fff', '#ffffff'), 1);
    assert.equal(contrastRatio('rouge', '#ffffff'), null);
});

// ---------------------------------------------------------------------------
// Comparaison (lot 2)
// ---------------------------------------------------------------------------

const twoYears = [{ kind: 'year', year: 2026 }, { kind: 'previous' }];

test('côte à côte : un repère par période, même échelle, titre par période', () => {
    const { option: o } = option({
        groupBy: 'cache_type', periods: twoYears, compare: { layout: 'side', toDate: false },
    });
    assert.equal(o.grid.length, 2);
    assert.equal(o.xAxis.length, 2);
    assert.deepEqual(o.series.map((s) => s.xAxisIndex), [0, 1]);
    assert.equal(o.yAxis[0].max, o.yAxis[1].max);
    assert.deepEqual(o.title.map((t) => t.text), ['2026 (en cours)', '2025']);
    assert.equal(o.legend.show, false);
});

test('anneaux côte à côte : la même catégorie garde sa teinte', () => {
    const { option: o } = option({
        groupBy: 'cache_type', periods: twoYears, view: { chart: 'donut' }, compare: { toDate: false },
    });
    assert.equal(o.series.length, 2);
    assert.deepEqual(o.series.map((s) => s.center[0]), ['25%', '75%']);
    const color = (s, name) => s.data.find((d) => d.name === name)?.itemStyle.color;
    assert.equal(color(o.series[0], 'Locationless (Reverse) Cache'), tokens.textMuted);
    // Le nom de chaque anneau, puis son total au centre.
    assert.equal(o.title.length, 4);
    assert.deepEqual(o.title.slice(0, 2).map((x) => x.text), ['2026 (en cours)', '2025']);
});

test('total au centre des anneaux : la somme des parts, à sa place, à la taille du trou', () => {
    // Un anneau : 5 trouvailles (2 en 2026 et 3 en 2025 sur toute la période).
    const one = option({ groupBy: 'cache_type', view: { chart: 'donut' } });
    const [center] = one.option.title;
    assert.equal(center.value, '5');
    assert.equal(center.noun, 'Trouvailles');
    // Un seul bloc sur deux lignes, centré comme un tout.
    assert.equal(center.text, '{v|5}\n{n|Trouvailles}');
    assert.equal(center.textVerticalAlign, 'middle');
    assert.deepEqual([center.left, center.top], one.option.series[0].center);

    // Côte à côte, en pixels : un total par anneau, à son centre, la taille
    // suivant le trou.
    const raw = { groupBy: 'cache_type', periods: [{ kind: 'each', unit: 'year' }], view: { chart: 'donut' }, compare: { toDate: false } };
    const { spec, result } = longOption(raw);
    const { option: o } = longOption(raw, { width: 800, height: chartHeight(result, spec, 800) });
    const centers = o.title.filter((x) => x.textVerticalAlign === 'middle');
    assert.equal(centers.length, 12);
    assert.ok(centers.every((x) => x.value === '2' && x.noun === 'Trouvailles'));
    assert.deepEqual([centers[4].left, centers[4].top], o.series[4].center);
    const size = centers[0].textStyle.rich.v.fontSize;
    assert.ok(size >= 12 && size <= 30);
    // Sous un 1, pas de nom au pluriel (« 1 Trouvailles »).
    const lone = option({ groupBy: 'cache_type', view: { chart: 'donut' }, periods: [{ kind: 'year', year: 2025 }],
        filters: { cache_type: ['Multi-cache'] } }).option.title[0];
    assert.equal(lone.value, '1');
    assert.equal(lone.noun, '');
    assert.equal(lone.text, '{v|1}');
    // Un trou minuscule : rien d'écrit.
    const tiny = longOption(raw, { width: 120, height: 900 }).option;
    assert.equal(tiny.title.filter((x) => x.textVerticalAlign === 'middle').length, 0);
});

test('années vides : anneau en pointillés avec « 0 », petit graphique « Aucune donnée »', () => {
    // 2020 : aucune trouvaille dans la table de test.
    const picked = [{ kind: 'picked', unit: 'year', values: ['2020', '2025'] }];
    const size = { ...ctx, width: 800, height: 300 };
    const donutSpec = normalizeChartSpec({ groupBy: 'cache_type', view: { chart: 'donut' }, periods: picked, compare: { toDate: false } }, () => 'abcdef');
    const donut = buildChartOption(runChartQuery(donutSpec, table, { today: TODAY }), donutSpec, size);
    const [empty, full] = donut.series;
    assert.equal(empty.data.length, 0);
    // Le disque gris plein d'ECharts devient un contour en pointillés.
    assert.equal(empty.showEmptyCircle, true);
    assert.equal(empty.emptyCircleStyle.color, 'transparent');
    assert.equal(empty.emptyCircleStyle.borderType, 'dashed');
    assert.ok(full.data.length > 0);
    // « 0 » discret au centre de l'anneau vide, sans nom.
    const centers = donut.title.filter((x) => x.textVerticalAlign === 'middle');
    assert.deepEqual(centers.map((x) => x.value), ['0', '3']);
    assert.equal(centers[0].noun, '');
    assert.equal(centers[0].textStyle.rich.v.color, tokens.textMuted);

    // Barres côte à côte : « Aucune donnée » au milieu de la case vide.
    const barSpec = normalizeChartSpec({ groupBy: 'month_of_year', periods: picked, compare: { layout: 'side', toDate: false } }, () => 'abcdef');
    const bars = buildChartOption(runChartQuery(barSpec, table, { today: TODAY }), barSpec, size);
    const notes = bars.title.filter((x) => x.text === 'Aucune donnée');
    assert.equal(notes.length, 1);
    const grid = bars.grid[0];
    assert.equal(notes[0].left, grid.left + grid.width / 2);
    assert.equal(notes[0].top, grid.top + grid.height / 2);
    // Sans taille connue (repli en %) : rien.
    const unsized = buildChartOption(runChartQuery(barSpec, table, { today: TODAY }), barSpec, ctx);
    assert.equal(unsized.title.filter((x) => x.text === 'Aucune donnée').length, 0);
});

// Pas de total quand la somme des parts n'en est pas un (pourcentages, une
// cache comptée sous plusieurs attributs, des jours sous plusieurs types).
test('total au centre : seulement quand la somme des parts est un total', () => {
    const one = option({ groupBy: 'cache_type', view: { chart: 'donut' } });
    const pctSpec = normalizeChartSpec({ groupBy: 'cache_type', view: { chart: 'donut' }, compare: { normalize: 'percent' } }, () => 'abcdef');
    assert.equal(donutTotalShown({ normalize: 'percent', dim: 'cache_type' }, pctSpec), false);
    assert.equal(donutTotalShown({ normalize: 'none', dim: 'attribute' }, one.spec), false);
    assert.equal(donutTotalShown({ normalize: 'none', dim: 'cache_type' }, { measure: { op: 'distinct', field: 'days' } }), false);
    assert.equal(donutTotalShown({ normalize: 'none', dim: 'cache_type' }, { measure: { op: 'distinct', field: 'caches' } }), true);
});

// Douze années de trouvailles (2015 → 2026), deux types : au-delà des huit
// séries d'un graphique.
const YEARS = Array.from({ length: 12 }, (_, i) => 2015 + i);
const longTable = findsTable({
    count: YEARS.length * 2,
    date: YEARS.flatMap((y) => [`${y}-03-01`, `${y}-09-01`]),
    published: YEARS.flatMap(() => [null, null]),
    kind: YEARS.flatMap(() => [0, 0]),
    code: YEARS.flatMap((y) => [`GCA${y}`, `GCB${y}`]),
    cache_type: YEARS.flatMap(() => [0, 1]),
    dicts: { cache_type: ['Traditional Cache', 'Multi-cache'] },
});
const eachYear = [{ kind: 'each', unit: 'year' }];
function longOption(raw, size = {}) {
    const spec = normalizeChartSpec(raw, () => 'abcdef');
    const result = runChartQuery(spec, longTable, { today: TODAY });
    return { spec, result, option: buildChartOption(result, spec, { ...ctx, ...size }) };
}

test('« chaque année » côte à côte : toutes les années, grille qui s’allonge', () => {
    // Superposées : une teinte par année, huit au plus (les plus récentes).
    const overlay = longOption({ groupBy: 'month_of_year', periods: eachYear, compare: { layout: 'overlay', toDate: false } });
    assert.equal(overlay.result.periods.length, 8);
    assert.equal(overlay.result.truncated, true);
    // … et le côte à côte est proposé (note de la carte, aide de l'éditeur).
    assert.equal(overlayCutsPeriods(overlay.spec, overlay.result), true);
    const few = longOption({ groupBy: 'month_of_year', periods: [{ kind: 'picked', unit: 'year', values: ['2025', '2026'] }],
        compare: { layout: 'overlay', toDate: false } });
    assert.equal(overlayCutsPeriods(few.spec, few.result), false);
    // Côte à côte : les douze, sans coupe.
    const raw = { groupBy: 'month_of_year', periods: eachYear, compare: { layout: 'side', toDate: false } };
    const { spec, result } = longOption(raw);
    assert.equal(result.periods.length, 12);
    assert.equal(result.truncated, false);
    assert.equal(overlayCutsPeriods(spec, result), false);
    // Grille de 4 colonnes × 3 rangées à 600 px, la carte s'allonge.
    assert.equal(chartHeight(result, spec, 600), 3 * 190);
    const height = chartHeight(result, spec, 600);
    const { option: o } = longOption(raw, { width: 600, height });
    assert.equal(o.grid.length, 12);
    // Cases en pixels : quatre colonnes, une rangée tous les 190 px.
    assert.deepEqual([...new Set(o.grid.map((g) => g.left))].length, 4);
    assert.deepEqual([...new Set(o.grid.map((g) => g.top))].length, 3);
    assert.ok(o.grid.every((g) => typeof g.top === 'number' && g.height > 100));
    assert.deepEqual(o.title.map((x) => x.text).slice(0, 2), ['2015', '2016']);
    // La teinte ne dit plus la période (le titre la dit) : une seule.
    assert.equal(new Set(o.series.map((s) => s.color ?? s.itemStyle?.color)).size, 1);
    // Plus large : plus de colonnes, moins de rangées.
    assert.equal(chartHeight(result, spec, 1300), 2 * 190);
    // Jusqu'à huit petits graphiques : hauteur de la carte du tableau.
    const two = longOption({ ...raw, periods: [{ kind: 'year', year: 2026 }, { kind: 'year', year: 2025 }] });
    assert.equal(chartHeight(two.result, two.spec, 600), null);
});

test('petits graphiques par ligne choisis : colonnes imposées, rangées à la taille des cases', () => {
    const raw = { groupBy: 'month_of_year', periods: eachYear, compare: { layout: 'side', toDate: false } };
    const cols = (o) => new Set(o.grid.map((g) => g.left)).size;
    const rows = (o) => new Set(o.grid.map((g) => g.top)).size;
    // Deux par ligne à 1000 px : six rangées, chaque case de 500 px de
    // large → rangée de 300 px (0,6 × la largeur).
    const two = longOption({ ...raw, view: { columns: 2 } });
    const height = chartHeight(two.result, two.spec, 1000);
    assert.equal(height, 6 * 300);
    const { option } = longOption({ ...raw, view: { columns: 2 } }, { width: 1000, height });
    assert.equal(option.grid.length, 12);
    assert.equal(cols(option), 2);
    assert.equal(rows(option), 6);
    // Plus grands qu'en automatique (4 colonnes à 1000 px… ou plus).
    const auto = longOption(raw, { width: 1000, height: chartHeight(longOption(raw).result, longOption(raw).spec, 1000) });
    assert.ok(option.grid[0].width > auto.option.grid[0].width * 1.5);
    assert.ok(option.grid[0].height > auto.option.grid[0].height);
    // Un seul par ligne : rangée plafonnée (un graphique pas plus haut que l'écran).
    const one = longOption({ ...raw, view: { columns: 1 } });
    assert.equal(chartHeight(one.result, one.spec, 1000), 12 * 420);
    // Plus de colonnes que de graphiques : autant que de graphiques.
    const few = longOption({ ...raw, periods: [{ kind: 'year', year: 2026 }, { kind: 'year', year: 2025 }], view: { columns: 6 } });
    const fewOption = buildChartOption(few.result, few.spec, { ...ctx, width: 1000, height: chartHeight(few.result, few.spec, 1000) });
    assert.equal(cols(fewOption), 2);
    // Sans largeur connue : hauteur de la carte du tableau.
    assert.equal(chartHeight(two.result, two.spec, 0), null);
});

test('période mise en avant : la plus récente en couleur, toutes les autres en gris', () => {
    const raw = { groupBy: 'month_of_year', periods: eachYear, view: { chart: 'line' },
        compare: { layout: 'overlay', toDate: false, highlight: true } };
    const { spec, result, option } = longOption(raw);
    // Plus de coupe à huit : les douze années sont là.
    assert.equal(result.periods.length, 12);
    assert.equal(result.truncated, false);
    assert.equal(overlayCutsPeriods(spec, result), false);
    assert.equal(result.highlight, 11);
    const lines = option.series;
    assert.equal(lines.length, 12);
    const focus = lines[11];
    assert.equal(focus.color, tokens.series[0]);
    assert.equal(focus.name, '2026 (en cours)');
    assert.equal(focus.endLabel.show, true);
    assert.equal(focus.endLabel.formatter, '2026');
    assert.ok(focus.z > lines[0].z);
    for (const grey of lines.slice(0, 11)) {
        assert.equal(grey.color, tokens.others);
        assert.equal(grey.name, 'Autres périodes');
        assert.equal(grey.showSymbol, false);
        assert.ok(grey.lineStyle.width < focus.lineStyle.width);
        // L'infobulle d'axe ne les fonce pas toutes à la fois.
        assert.equal(grey.emphasis.disabled, true);
    }
    assert.deepEqual(option.legend.data, ['2026 (en cours)', 'Autres périodes']);
    // Infobulle : en mars, chaque année a une trouvaille — rang ex æquo,
    // une seule ligne pour les autres.
    const html = option.tooltip.formatter([{ dataIndex: 2, seriesIndex: 0 }]);
    assert.match(html, /2026 \(en cours\) : <b>1<\/b>/);
    assert.match(html, /Rang 1 sur 12, ex æquo/);
    assert.match(html, /Autres périodes : <b>1<\/b>/);
    assert.doesNotMatch(html, /Plus haut/);
    // Le tableau des valeurs garde le vrai nom de chaque année.
    assert.deepEqual(seriesIdentity(result, spec, ctx).map((s) => s.name), [...YEARS.slice(0, 11).map(String), '2026 (en cours)']);

    // Aire : seule la période en couleur garde son remplissage.
    const area = longOption({ ...raw, view: { chart: 'area' } }).option.series;
    assert.ok(area[11].areaStyle);
    assert.equal(area[0].areaStyle, undefined);

    // Sans la mise en avant : huit teintes, comme avant.
    const plain = longOption({ ...raw, compare: { layout: 'overlay', toDate: false } });
    assert.equal(plain.result.highlight, null);
    assert.equal(plain.result.periods.length, 8);
    assert.equal(new Set(plain.option.series.map((s) => s.color)).size, 8);
});

test('période mise en avant : rang et extrêmes des autres dans l’infobulle', () => {
    // Mars : 2023 → 3 trouvailles, 2024 → 1, 2025 → 0, 2026 → 2.
    const dates = ['2023-03-01', '2023-03-02', '2023-03-03', '2024-03-01', '2025-09-01', '2026-03-01', '2026-03-02'];
    const t4 = findsTable({
        count: dates.length, date: dates, published: dates.map(() => null), kind: dates.map(() => 0),
        code: dates.map((_, i) => `GCX${i}`), cache_type: dates.map(() => 0), dicts: { cache_type: ['Traditional Cache'] },
    });
    const spec = normalizeChartSpec({ groupBy: 'month_of_year', view: { chart: 'line' },
        periods: [{ kind: 'picked', unit: 'year', values: ['2023', '2024', '2025', '2026'] }],
        compare: { layout: 'overlay', toDate: false, highlight: true } }, () => 'abcdef');
    const result = runChartQuery(spec, t4, { today: TODAY });
    const html = buildChartOption(result, spec, ctx).tooltip.formatter([{ dataIndex: 2, seriesIndex: 0 }]);
    assert.match(html, /2026 \(en cours\) : <b>2<\/b>/);
    assert.match(html, /Rang 2 sur 4</);
    assert.match(html, /Plus haut : 2023 <b>3<\/b>/);
    assert.match(html, /Plus bas : 2025 <b>0<\/b>/);
});

test('période mise en avant : la plus récente, quel que soit son rang dans la liste', () => {
    // « 2026, puis l'année d'avant » : 2026 est en tête.
    const { result, option } = longOption({ groupBy: 'month_of_year', view: { chart: 'line' },
        periods: [{ kind: 'year', year: 2026 }, { kind: 'previous' }],
        compare: { layout: 'overlay', toDate: false, highlight: true } });
    assert.equal(result.highlight, 0);
    assert.equal(option.series[0].color, tokens.series[0]);
    assert.equal(option.series[1].color, tokens.others);
});

test('caps franchis : nombres ronds datés au jour près sur une courbe de cumul', () => {
    // 24 trouvailles (mars et septembre de 2015 à 2026) : caps de 5 en 5.
    const raw = { measure: { op: 'cumulative' }, groupBy: 'month', view: { chart: 'line', milestones: true } };
    const { spec, result, option } = longOption(raw);
    assert.equal(milestonesApply(spec), true);
    const caps = result.series[0].milestones;
    assert.deepEqual(caps.map((m) => m.value), [5, 10, 15, 20]);
    // La 5ᵉ : 1ᵉʳ mars 2017, dans la case de mars 2017, où la courbe vaut 5.
    assert.equal(caps[0].day, dayNumber({ y: 2017, m: 3, d: 1 }));
    assert.equal(result.series[0].values[caps[0].index], 5);
    assert.equal(result.series[0].values[caps[0].index - 1], 4);
    // Sur la courbe : un anneau par cap, posé sur la valeur de sa case.
    const mark = option.series[0].markPoint;
    assert.equal(mark.data.length, 4);
    assert.deepEqual(mark.data[0].coord, [caps[0].index, 5]);
    assert.equal(mark.label.formatter({ data: mark.data[3] }), '20');
    // Infobulle de la case : le cap et sa date.
    const html = option.tooltip.formatter([{ dataIndex: caps[1].index, seriesIndex: 0, value: 10, color: '#000' }]);
    assert.match(html, /Cap des 10 franchi le 1 sept. 2019/);
    assert.doesNotMatch(option.tooltip.formatter([{ dataIndex: caps[1].index + 1, seriesIndex: 0, value: 10 }]), /Cap des/);

    // Cumul depuis toujours sur 2020 : il part de 10 (2015 → 2019).
    const year = longOption({ ...raw, measure: { op: 'cumulative', from: 'all' }, periods: [{ kind: 'year', year: 2020 }] });
    assert.deepEqual(year.result.series[0].milestones.map((m) => m.value), [11, 12]);

    // Coupé : pas de caps (ni calcul ni marque).
    const off = longOption({ ...raw, view: { chart: 'line' } });
    assert.equal(off.result.series[0].milestones, null);
    assert.equal(off.option.series[0].markPoint, undefined);
    // Sans objet : 2ᵉ dimension, pourcentages, deux périodes superposées
    // sans mise en avant, barres.
    const twoYears = [{ kind: 'year', year: 2025 }, { kind: 'year', year: 2024 }];
    for (const extra of [{ splitBy: 'cache_type' }, { compare: { normalize: 'percent' } }, { periods: twoYears }]) {
        const r = longOption({ ...raw, ...extra });
        assert.equal(milestonesApply(r.spec), false, JSON.stringify(extra));
        assert.ok(r.result.series.every((x) => !x.milestones), JSON.stringify(extra));
    }
    assert.equal(normalizeChartSpec({ ...raw, view: { chart: 'bar', milestones: true } }).view.milestones, false);
    // Deux périodes, la plus récente en avant : elle seule a ses caps.
    const hl = longOption({ ...raw, groupBy: 'day_of_year', periods: twoYears,
        compare: { layout: 'overlay', align: 'calendar', toDate: false, highlight: true } });
    assert.equal(milestonesApply(hl.spec), true);
    assert.equal(hl.result.series[1].milestones, null);
    assert.deepEqual(hl.result.series[0].milestones.map((m) => m.value), [1, 2]);
});

test('caps franchis : pas rond d’au moins un cinquième de la montée', () => {
    assert.deepEqual(milestoneThresholds(0, 26), [10, 20]);
    assert.deepEqual(milestoneThresholds(0, 1234), [500, 1000]);
    assert.deepEqual(milestoneThresholds(0, 5000), [1000, 2000, 3000, 4000, 5000]);
    assert.deepEqual(milestoneThresholds(3000, 3400), [3100, 3200, 3300, 3400]);
    assert.deepEqual(milestoneThresholds(0, 6), [2, 4, 6]);
    assert.deepEqual(milestoneThresholds(5, 5), []);
});

test('caps franchis en vidéo : chacun apparaît quand la courbe l’a dépassé', () => {
    const { result } = longOption({ measure: { op: 'cumulative' }, groupBy: 'month', view: { chart: 'line', milestones: true } });
    const caps = result.series[0].milestones;
    const at = (index) => revealResult(result, (index + 0.5) / result.keys.length, { chart: 'line' }).series[0].milestones;
    assert.deepEqual(at(caps[0].index - 1), []);
    assert.deepEqual(at(caps[0].index + 1).map((m) => m.value), [5]);
    assert.equal(at(result.keys.length - 1).length, 4);
});

test('en crêtes : une ligne par année, la plus ancienne en haut, échelle commune', () => {
    const raw = { groupBy: 'month_of_year', periods: eachYear, view: { chart: 'area' },
        compare: { layout: 'ridge', toDate: false } };
    const { spec, result, option } = longOption(raw);
    assert.equal(spec.compare.layout, 'ridge');
    // Pas de coupe à huit : douze années.
    assert.equal(result.periods.length, 12);
    assert.equal(result.truncated, false);
    assert.equal(option.series.length, 12);
    const axis = option.yAxis;
    assert.equal(axis.id, 'ridge');
    assert.equal(axis.max, 11 + RIDGE_PEAK);
    // Lignes de base : 2015 tout en haut, 2026 à 0.
    assert.equal(axis.axisLabel.formatter(11), '2015');
    assert.equal(axis.axisLabel.formatter(0), '2026');
    assert.equal(axis.axisLabel.formatter(0.5), '');
    assert.equal(option.series[0].areaStyle.origin, 11);
    assert.equal(option.series[11].areaStyle.origin, 0);
    // Les plus récentes dessinées devant.
    assert.ok(option.series[11].z > option.series[0].z);
    // Échelle commune : 1 trouvaille (mars) sur un maximum de 1 → sommet.
    assert.equal(option.series[11].data[2], RIDGE_PEAK);
    assert.equal(option.series[0].data[2], 11 + RIDGE_PEAK);
    assert.equal(option.series[0].data[0], 11);
    // Grand : la carte s'allonge.
    assert.equal(chartHeight(result, spec, 600), ridgeHeight(12));
    assert.ok(ridgeHeight(12) > 400);
    assert.equal(ridgeHeight(2), null);
    // Infobulle : toutes les années, de la plus récente à la plus ancienne.
    const html = option.tooltip.formatter([{ dataIndex: 2 }]);
    assert.ok(html.indexOf('2026') < html.indexOf('2015'));
    assert.equal((html.match(/<b /g) || []).length, 12);
    // Vidéo : l'axe des crêtes n'est pas figé comme un axe de valeurs.
    const locked = lockOption(structuredClone({ ...option, tooltip: null, yAxis: { ...option.yAxis, axisLabel: {} } }), 5);
    assert.equal(locked.yAxis.max, 11 + RIDGE_PEAK);
    // L'échelle figée de la vidéo l'emporte sur celle des valeurs.
    const video = buildChartOption(result, spec, { ...ctx, lockedMax: 2 });
    assert.equal(video.series[11].data[2], RIDGE_PEAK / 2);
});

test('en crêtes : courbes et aires de plusieurs périodes d’une source, sans 2ᵉ dimension', () => {
    const base = { groupBy: 'month_of_year', periods: eachYear, view: { chart: 'line' } };
    assert.ok(allowedLayouts(normalizeChartSpec(base)).includes('ridge'));
    const none = [
        { ...base, view: { chart: 'bar' } },
        { ...base, periods: [{ kind: 'year', year: 2025 }] },
        { ...base, periods: null },
        { ...base, splitBy: 'cache_type' },
        { ...base, extraSources: ['dnf'] },
    ];
    for (const raw of none) {
        const spec = normalizeChartSpec({ ...raw, compare: { layout: 'ridge' } });
        assert.ok(!allowedLayouts(spec).includes('ridge'), JSON.stringify(raw));
        assert.notEqual(spec.compare.layout, 'ridge', JSON.stringify(raw));
    }
});

test('grille D/T côte à côte : une grille par année, une seule échelle de couleurs', () => {
    // Deux types : Traditional en D1/T1, Multi en D2/T2 (findsTable de longTable
    // n'a pas de D/T) — table dédiée sur quatre ans.
    const dates = ['2023-03-01', '2024-03-01', '2024-04-01', '2025-05-01', '2025-05-02', '2025-05-03', '2026-01-01'];
    const t4 = findsTable({
        count: dates.length, date: dates, published: dates.map(() => null), kind: dates.map(() => 0),
        code: dates.map((_, i) => `GCD${i}`), cache_type: dates.map(() => 0), dicts: { cache_type: ['Traditional Cache'] },
        difficulty: [1, 1, 2, 2, 2, 2, 5], terrain: [1, 1.5, 2, 2, 2, 2, 5],
    });
    const spec = normalizeChartSpec({ groupBy: 'dt', view: { chart: 'heatmap' },
        periods: [{ kind: 'picked', unit: 'year', values: ['2023', '2024', '2025', '2026'] }], compare: { toDate: false } }, () => 'abcdef');
    assert.equal(spec.compare.layout, 'side');
    const result = runChartQuery(spec, t4, { today: TODAY });
    const option = buildChartOption(result, spec, { ...ctx, width: 800, height: 300 });
    assert.equal(option.series.length, 4);
    assert.equal(option.grid.length, 4);
    assert.deepEqual(option.title.map((x) => x.text), ['2023', '2024', '2025', '2026 (en cours)', 'Difficulté → · Terrain ↓']);
    // Une échelle : la case D2/T2 de 2025 (3 trouvailles) en fixe le haut.
    assert.equal(option.visualMap.max, 3);
    assert.deepEqual(option.visualMap.seriesIndex, [0, 1, 2, 3]);
    const cell = (s, d, tr) => s.data.find(([x, y]) => x === (d - 1) * 2 && y === (tr - 1) * 2)?.[2];
    assert.equal(cell(option.series[2], 2, 2), 3);
    assert.equal(cell(option.series[0], 1, 1), 1);
    assert.equal(cell(option.series[0], 2, 2), '-');
    // Terrain 1 en haut ; étiquettes écrites une fois (une seule rangée de
    // quatre : en bas partout, à gauche sur la première).
    assert.ok(option.yAxis.every((a) => a.inverse));
    assert.deepEqual(option.yAxis.map((a) => a.axisLabel.show), [true, false, false, false]);
    assert.deepEqual(option.xAxis.map((a) => a.axisLabel.show), [true, true, true, true]);
    // Infobulle : l'année avec la case.
    assert.match(option.tooltip.formatter({ seriesIndex: 2, value: [2, 2, 3] }), /2025 · .*<b>3<\/b>/);
    // La carte s'allonge et se redessine à sa taille.
    assert.ok(chartHeight(result, spec, 800) > 200);
    assert.equal(laidOutInPixels(result, spec), true);
    // Ancien graphique « superposées » : la première période seule.
    const first = buildChartOption(result, { ...spec, compare: { ...spec.compare, layout: 'overlay' } }, ctx);
    assert.equal(first.series.length, 1);
    // Valeurs des cases en texte enrichi (couleur choisie par case), rien
    // sur une case vide.
    assert.match(option.series[2].label.formatter({ value: [2, 2, 3] }), /^\{(light|dark)\|3\}$/);
    assert.equal(option.series[0].label.formatter({ value: [2, 2, '-'] }), '');
});

test('valeurs des grilles : texte foncé sur case claire, blanc sur case foncée', () => {
    const tone = (heat, v, max) => heatCellLabel({ show: true, fontSize: 10, max, tokens: { heat }, text: String })
        .formatter({ value: [0, 0, v] }).match(/^\{(\w+)\|/)[1];
    // Dégradé du mode clair : du très clair au très foncé.
    const light = ['#cde2fb', '#86b6ef', '#3987e5', '#1c5cab', '#0d366b'];
    assert.equal(tone(light, 1, 20), 'dark');
    assert.equal(tone(light, 20, 20), 'light');
    // Mode sombre : le dégradé s'inverse, le texte aussi.
    const dark = ['#1c3554', '#1c5cab', '#2a78d6', '#5598e7', '#9ec5f4'];
    assert.equal(tone(dark, 1, 20), 'light');
    assert.equal(tone(dark, 20, 20), 'dark');
    // Chaque ton a son style : le blanc garde son cerne, le foncé n'en a pas.
    const { rich } = heatCellLabel({ show: true, fontSize: 9, max: 1, tokens: { heat: light }, text: String });
    assert.equal(rich.light.color, '#ffffff');
    assert.equal(rich.dark.textBorderWidth, 0);
});

test('classement dans le temps : le rang de chaque type, année après année', () => {
    // Traditionnelles devant jusqu'en 2024, Multis devant en 2025 ; un
    // Événement seul en 2024.
    const rows = [
        ['2023-01-01', 0], ['2023-02-01', 0], ['2023-03-01', 1],
        ['2024-01-01', 0], ['2024-02-01', 0], ['2024-03-01', 1], ['2024-04-01', 2],
        ['2025-01-01', 1], ['2025-02-01', 1], ['2025-03-01', 0],
    ];
    const t3 = findsTable({
        count: rows.length, date: rows.map((r) => r[0]), published: rows.map(() => null), kind: rows.map(() => 0),
        code: rows.map((_, i) => `GCR${i}`), cache_type: rows.map((r) => r[1]),
        dicts: { cache_type: ['Traditional Cache', 'Multi-cache', 'Event Cache'] },
    });
    const spec = normalizeChartSpec({ groupBy: 'year', splitBy: 'cache_type', periods: [{ kind: 'range', from: '2023-01-01', to: '2025-12-31' }],
        view: { chart: 'bump' } }, () => 'abcdef');
    assert.equal(spec.view.chart, 'bump');
    const result = runChartQuery(spec, t3, { today: TODAY });
    const { ranks, count } = bumpRanks(result);
    const bySplit = (name) => result.series.findIndex((x) => x.split === name);
    const trad = bySplit('Traditional Cache');
    const multi = bySplit('Multi-cache');
    const event = bySplit('Event Cache');
    assert.equal(count, 3);
    assert.deepEqual(ranks[trad], [1, 1, 2]);
    assert.deepEqual(ranks[multi], [2, 2, 1]);
    // Absent une année : pas de point.
    assert.deepEqual(ranks[event], [null, 3, null]);

    const option = buildChartOption(result, spec, ctx);
    assert.equal(option.yAxis.id, 'rank');
    assert.equal(option.yAxis.inverse, true);
    assert.equal(option.yAxis.max, 3);
    assert.deepEqual(option.series[multi].data, [2, 2, 1]);
    assert.equal(option.series[multi].endLabel.formatter(), 'Multi-cache');
    // Couleurs de la carte pour les types.
    assert.equal(option.series[trad].color, typeColors['Traditional Cache']);
    // Infobulle : du premier au dernier.
    const html = option.tooltip.formatter([{ dataIndex: 2 }]);
    assert.ok(html.indexOf('1. Multi-cache') < html.indexOf('2. Traditional Cache'));
    assert.doesNotMatch(html, /Event/);
    // Vidéo : l'axe des rangs n'est pas figé comme un axe de valeurs.
    assert.equal(lockOption(structuredClone({ yAxis: { id: 'rank', type: 'value', max: 3 } }), 99).yAxis.max, 3);

    // « Autres » ne concourt pas.
    assert.deepEqual(bumpRanks({ keys: ['a'], series: [
        { periodIndex: 0, split: '__others__', values: [9] },
        { periodIndex: 0, split: 'x', values: [1] },
    ] }).ranks.map((r) => r[0]).slice(1), [1]);
    // Seulement sur un axe de temps avec un « découpé par », une source.
    assert.ok(!allowedCharts({ measure: { op: 'count' }, groupBy: 'year' }).includes('bump'));
    assert.ok(!allowedCharts({ measure: { op: 'count' }, groupBy: 'cache_type', splitBy: 'country' }).includes('bump'));
    assert.ok(!allowedCharts({ measure: { op: 'count' }, groupBy: 'year', splitBy: 'cache_type', extraSources: ['dnf'] }).includes('bump'));
});

test('petits graphiques : axes écrits une fois, tracés de même taille', () => {
    // Dix années en quatre colonnes : la dernière rangée n'a que deux cases.
    const years = Array.from({ length: 10 }, (_, i) => String(2015 + i));
    const raw = { groupBy: 'month_of_year', periods: [{ kind: 'picked', unit: 'year', values: years }],
        compare: { layout: 'side', toDate: false } };
    const { spec, result } = longOption(raw);
    const height = chartHeight(result, spec, 600);
    const { option: o } = longOption(raw, { width: 600, height });
    assert.equal(o.grid.length, 10);
    // Tous les tracés ont la même taille (même échelle = même hauteur de barre).
    assert.equal(new Set(o.grid.map((g) => g.width)).size, 1);
    assert.equal(new Set(o.grid.map((g) => g.height)).size, 1);
    assert.ok(o.grid.every((g) => g.containLabel === false));
    // Valeurs : la première colonne seulement.
    assert.deepEqual(o.yAxis.map((a) => a.axisLabel.show), [true, false, false, false, true, false, false, false, true, false]);
    // Mois : sous les cases sans voisine en dessous — la dernière rangée
    // (8, 9) et le bas des colonnes 3 et 4 (6, 7).
    assert.deepEqual(o.xAxis.map((a) => a.axisLabel.show), [false, false, false, false, false, false, true, true, true, true]);
    // La marge de gauche ne sert qu'à la première colonne.
    assert.ok(o.grid[0].left > 20);
    assert.equal(o.grid[1].left - o.grid[0].left, o.grid[2].left - o.grid[1].left);
    // Tout tient dans la hauteur donnée.
    const last = o.grid.at(-1);
    assert.ok(last.top + last.height <= height);

    // Barres horizontales : catégories à gauche (tronquées), valeurs en bas.
    const flat = longOption({ ...raw, groupBy: 'cache_type', view: { orientation: 'horizontal' } }, { width: 600, height }).option;
    assert.deepEqual(flat.yAxis.map((a) => a.axisLabel.show).slice(0, 5), [true, false, false, false, true]);
    assert.equal(flat.yAxis[0].axisLabel.overflow, 'truncate');
    assert.deepEqual(flat.xAxis.map((a) => a.axisLabel.show).slice(5), [false, true, true, true, true]);

    // Sans taille connue : chaque case garde ses étiquettes (repli en %).
    const unsized = longOption(raw).option;
    assert.ok(unsized.grid.every((g) => g.containLabel === true));
    assert.ok(unsized.yAxis.every((a) => a.axisLabel.show !== false));
});

test('« chaque année » côte à côte avec un détail : la palette vaut par petit graphique', () => {
    const raw = { groupBy: 'month_of_year', splitBy: 'cache_type', periods: eachYear, compare: { layout: 'side', toDate: false } };
    const { result } = longOption(raw);
    assert.equal(result.periods.length, 12);
    // Les deux types dans chaque année (superposé, ils se partageraient
    // les huit teintes entre douze années : un seul).
    assert.equal(result.series.length, 24);
    assert.deepEqual([...new Set(result.series.map((s) => s.split))].length, 2);
});

test('anneaux de chaque année : un par case, en pixels, la carte s’allonge', () => {
    const raw = { groupBy: 'cache_type', periods: eachYear, view: { chart: 'donut' }, compare: { toDate: false } };
    const { spec, result } = longOption(raw);
    assert.equal(result.series.length, 12);
    const height = chartHeight(result, spec, 800);
    assert.equal(height, 3 * 190 + 34);
    const { option: o } = longOption(raw, { width: 800, height });
    assert.equal(o.series.length, 12);
    for (const s of o.series) {
        assert.equal(typeof s.center[0], 'number');
        assert.ok(s.radius[1] > 40 && s.radius[0] < s.radius[1]);
    }
    // Deuxième rangée sous la première.
    assert.ok(o.series[4].center[1] > o.series[0].center[1]);
    assert.equal(o.title[4].left, o.title[0].left);
});

test('écart : barres bleues au-dessus de zéro, rouges en dessous, infobulle complète', () => {
    const { result, option: o } = option({
        groupBy: 'month_of_year', periods: twoYears, compare: { layout: 'delta', toDate: false },
    });
    assert.ok(result.delta);
    const [bar] = o.series;
    const colors = bar.data.map((d) => d.itemStyle.color);
    // Janvier : 1 (2026) − 2 (2025) = −1 → rouge ; février : 1 − 0 → bleu.
    assert.equal(bar.data[0].value, -1);
    assert.equal(colors[0], tokens.down);
    assert.equal(bar.data[1].value, 1);
    assert.equal(colors[1], tokens.up);
    assert.deepEqual(bar.data[0].itemStyle.borderRadius, [0, 0, 4, 4]);
    const html = o.tooltip.formatter([{ dataIndex: 0 }]);
    assert.match(html, /2026/);
    assert.match(html, /−1/);
    assert.match(html, /−50\s?%/);
});

test('axe « depuis le début » : Mois 1…, vraie date de chaque série dans l\'infobulle', () => {
    const { option: o } = option({
        groupBy: 'month', periods: twoYears, compare: { align: 'elapsed', toDate: false },
    });
    assert.equal(o.xAxis.data[0], 'Mois 1');
    assert.equal(o.xAxis.data.length, 12);
    const html = o.tooltip.formatter([
        { dataIndex: 0, seriesIndex: 0, value: 1, color: '#000' },
        { dataIndex: 0, seriesIndex: 1, value: 2, color: '#111' },
    ]);
    assert.match(html, /janv\. 2026/);
    assert.match(html, /janv\. 2025/);
});

test('case en cours : remplissage atténué, bord en tirets', () => {
    const { result, option: o } = option({ groupBy: 'month', periods: [{ kind: 'current', unit: 'year' }] });
    const partial = result.series[0].partial;
    assert.equal(result.keys[partial], 202611);
    const item = o.series[0].data[partial];
    assert.equal(item.itemStyle.borderType, 'dashed');
    assert.equal(item.itemStyle.opacity, 0.45);
});

test('pourcentages : axe et valeurs en %', () => {
    const { option: o } = option({ groupBy: 'cache_type', compare: { normalize: 'percent' } });
    assert.equal(o.yAxis.axisLabel.formatter(40), '40,0 %');
});

test('chiffre clé comparé : l\'écart avec la deuxième période sur la première', () => {
    const { spec, result } = option({ groupBy: 'none', view: { chart: 'number' }, periods: twoYears, compare: { toDate: false } });
    const blocks = numberModel(result, spec, ctx);
    assert.equal(blocks.length, 2);
    assert.deepEqual(blocks.map((b) => b.value), [2, 3]);
    assert.equal(blocks[0].delta.text, '−1');
    assert.equal(blocks[0].delta.sign, -1);
    assert.match(blocks[0].delta.ratio, /−33\s?%/);
    assert.equal(blocks[0].delta.versus, 'par rapport à 2025');
    assert.equal(blocks[1].delta, null);
});

// ---------------------------------------------------------------------------
// Graphisme (lot 3)
// ---------------------------------------------------------------------------

test('palettes d\'une série de barres : automatique, une couleur, une par valeur, dégradé', () => {
    const colorsOf = (o) => o.series[0].data.map((d) => (typeof d === 'object' && d !== null ? d.itemStyle.color : o.series[0].color));
    // Automatique : propriétaires d'une seule teinte (l'axe les nomme).
    const auto = option({ groupBy: 'owner' }).option;
    assert.deepEqual([...new Set(colorsOf(auto))], [tokens.series[0]]);
    // Une par valeur : teintes de la palette dans l'ordre.
    const multi = option({ groupBy: 'owner', view: { palette: 'multi' } }).option;
    assert.deepEqual(colorsOf(multi).slice(0, 3), tokens.series.slice(0, 3));
    // Une par valeur sur les types : la palette, pas les couleurs de la carte.
    const typesMulti = option({ groupBy: 'cache_type', view: { palette: 'multi' } }).option;
    assert.equal(colorsOf(typesMulti)[0], tokens.series[0]);
    // Une seule couleur, même pour les types.
    const accent = option({ groupBy: 'cache_type', view: { palette: 'accent' } }).option;
    assert.ok(accent.series[0].data.every((d) => typeof d !== 'object' || d === null));
    // Dégradé : la plus grande barre a la couleur la plus forte.
    const heat = option({ groupBy: 'year', view: { palette: 'heat' } }).option;
    assert.equal(colorsOf(heat)[0], '#104281');
});

test('dégradé : interpolation le long de la rampe', () => {
    assert.equal(rampColor(['#000000', '#ffffff'], 0), '#000000');
    assert.equal(rampColor(['#000000', '#ffffff'], 1), '#ffffff');
    assert.equal(rampColor(['#000000', '#ffffff'], 0.5), '#808080');
    assert.equal(rampColor(['#000000', '#ffffff'], 7), '#ffffff');
});

test('grille D/T : 9 × 9 cases, difficulté en x, terrain en y, cases vides au fond', () => {
    const { option: o } = option({ groupBy: 'dt', view: { chart: 'heatmap' } });
    assert.equal(o.xAxis.data.length, 9);
    assert.equal(o.yAxis.data.length, 9);
    // Terrain 1 en haut, 5 en bas (convention des matrices D/T).
    assert.equal(o.yAxis.inverse, true);
    assert.equal(o.series[0].type, 'heatmap');
    assert.equal(o.series[0].data.length, 81);
    // D1/T1 (rangée 0, colonne 0) : une trouvaille.
    assert.deepEqual(o.series[0].data[0], [0, 0, 1]);
    assert.deepEqual(o.series[0].data[1], [0, 1, '-']);
    assert.equal(o.visualMap.max, 1);
    assert.deepEqual(o.visualMap.inRange.color, tokens.heat);
});

test('grille regroupement × 2ᵉ dimension : une rangée par valeur', () => {
    const { option: o } = option({ groupBy: 'year', splitBy: 'cache_type', view: { chart: 'heatmap' } });
    assert.deepEqual(o.xAxis.data, ['2025', '2026']);
    assert.equal(o.yAxis.data.length, 4);
    assert.equal(o.yAxis.inverse, false);
    assert.equal(o.series[0].data.length, 8);
});

test('calendrier : un bandeau par année, au plus trois, hauteur suivant les années', () => {
    const { result, spec, option: o } = option({ groupBy: 'day', view: { chart: 'calendar' } });
    assert.deepEqual(calendarYears(result).years, [2026, 2025]);
    assert.equal(o.calendar.length, 2);
    assert.equal(o.calendar[0].range, '2026');
    assert.equal(o.calendar[0].dayLabel.firstDay, 1);
    // Noms rangés du dimanche au samedi (convention ECharts).
    assert.equal(o.calendar[0].dayLabel.nameMap[0], 'dim.');
    assert.equal(o.calendar[0].dayLabel.nameMap[1], 'lun.');
    assert.deepEqual(o.calendar[0].cellSize, [13, 13]);
    assert.equal(o.series.length, 2);
    assert.deepEqual(o.series[1].data[0], ['2025-01-01', 1]);
    assert.equal(chartHeight(result, spec), 40 + 2 * (13 * 7 + 38));
    assert.equal(chartHeight(result, { view: { chart: 'bar' } }), null);
    // Cases carrées selon la largeur, bornées.
    assert.equal(calendarCell(1000), 17);
    assert.equal(calendarCell(300), 8);
    assert.equal(calendarCell(4000), 18);
    assert.equal(chartHeight(result, spec, 1000), 40 + 2 * (17 * 7 + 38));
    // Petites cases : un jour sur deux nommé.
    const narrow = buildChartOption(result, spec, { ...ctx, width: 600 });
    assert.deepEqual(narrow.calendar[0].dayLabel.nameMap, ['', 'lun.', '', 'mer.', '', 'ven.', '']);
    const long = calendarYears({ periods: [{ from: dayNumber({ y: 2015, m: 1, d: 1 }), to: dayNumber({ y: 2026, m: 1, d: 1 }) }] });
    assert.equal(long.years.length, CALENDAR_MAX_YEARS);
    assert.equal(long.truncated, true);
});

test('radar : un indicateur par clé, une forme par série, même maximum', () => {
    const { option: o } = option({
        groupBy: 'weekday', view: { chart: 'radar' },
        periods: [{ kind: 'year', year: 2026 }, { kind: 'previous' }], compare: { toDate: false },
    });
    assert.equal(o.radar.indicator.length, 7);
    assert.equal(o.radar.indicator[0].name, 'lun.');
    assert.equal(o.series[0].type, 'radar');
    assert.equal(o.series[0].data.length, 2);
    assert.ok(new Set(o.radar.indicator.map((i) => i.max)).size === 1);
    assert.notEqual(o.legend.show, false);
});

// ---------------------------------------------------------------------------
// Sources (lot 4)
// ---------------------------------------------------------------------------

import { runChartQueries } from '../../static/js/chart_query.mjs';
import { tableFromRecords } from '../../static/js/chart_sources.mjs';

const received = tableFromRecords([
    { day: dayNumber({ y: 2025, m: 2, d: 1 }) },
    { day: dayNumber({ y: 2026, m: 3, d: 1 }) },
    { day: dayNumber({ y: 2026, m: 4, d: 1 }) },
], { source: 'poses.received' });
const tableOf = (source) => (source === 'finds' ? table : received);

function multi(raw) {
    const spec = normalizeChartSpec({ source: 'finds', extraSources: ['poses.received'], ...raw }, () => 'abcdef');
    const result = runChartQueries(spec, tableOf, { today: TODAY });
    return { spec, result, option: buildChartOption(result, spec, ctx) };
}

test('plusieurs sources : une série nommée par source, légende', () => {
    const { option: o } = multi({ groupBy: 'year' });
    assert.deepEqual(o.series.map((s) => s.name), ['Trouvailles', 'Trouvailles reçues']);
    assert.deepEqual(o.series.map((s) => s.color), [tokens.series[0], tokens.series[1]]);
    assert.notEqual(o.legend.show, false);
});

test('écart entre deux sources : infobulle avec les deux sources', () => {
    const { result, option: o } = multi({ groupBy: 'year', compare: { layout: 'delta' } });
    assert.deepEqual(result.delta.values, [2, 0]);
    assert.match(o.title.text, /Trouvailles par rapport à Trouvailles reçues/);
});

test('chiffre clé sur deux sources : l\'écart nomme l\'autre source', () => {
    const { spec, result } = multi({ groupBy: 'none', view: { chart: 'number' } });
    const blocks = numberModel(result, spec, ctx);
    assert.deepEqual(blocks.map((b) => b.label), ['Trouvailles', 'Trouvailles reçues']);
    assert.equal(blocks[0].delta.versus, 'par rapport aux trouvailles reçues');
    assert.equal(blocks[0].delta.text, '+2');
});

test('titres par défaut selon la source', () => {
    const labels = ctx.labels;
    assert.equal(labels.defaultTitle(normalizeChartSpec({ source: 'poses.received', groupBy: 'month' })), 'Trouvailles reçues par mois');
    assert.equal(labels.defaultTitle(normalizeChartSpec({ source: 'owned', measure: { op: 'active' }, groupBy: 'year' })), 'Caches actives par année');
    assert.equal(labels.defaultTitle(normalizeChartSpec({ source: 'poses.received', measure: { op: 'distinct', field: 'finder' }, groupBy: 'month' })),
        'Visiteurs différents — Trouvailles reçues par mois');
    assert.equal(labels.defaultTitle(normalizeChartSpec({ source: 'finds', extraSources: ['poses.received'], groupBy: 'year' })),
        'Trouvailles / Trouvailles reçues par année');
    assert.equal(labels.sourceLabel('evolution:3:archived'), 'Caches archivées');
    assert.equal(labels.sourceNoun('evolution:3'), 'Caches publiées');
});

// ---------------------------------------------------------------------------
// Retour à la carte (lot 6) : le clic désigne une série et une clé
// ---------------------------------------------------------------------------

test("clic : barre, part d'anneau, case du calendrier, écart", () => {
    const bars = option({ groupBy: 'year' });
    assert.deepEqual(clickTarget(bars.result, bars.spec, { componentType: 'series', seriesIndex: 0, dataIndex: 1 }),
        { seriesIndex: 0, keyIndex: 1 });
    assert.equal(clickTarget(bars.result, bars.spec, { componentType: 'xAxis' }), null);

    // Anneau : les parts nulles sont retirées, la part porte sa clé.
    const donut = option({ groupBy: 'cache_type', view: { chart: 'donut' } });
    const slice = donut.option.series[0].data.at(-1);
    const target = clickTarget(donut.result, donut.spec, { componentType: 'series', seriesIndex: 0, dataIndex: 99, data: slice });
    assert.equal(donut.result.keys[target.keyIndex], donut.result.keys[slice.keyIndex]);

    const calendar = option({ groupBy: 'day', view: { chart: 'calendar' }, periods: [{ kind: 'year', year: 2025 }] });
    const hit = clickTarget(calendar.result, calendar.spec, { componentType: 'series', seriesIndex: 0, value: ['2025-03-03', 1] });
    assert.equal(calendar.result.keys[hit.keyIndex], dayNumber({ y: 2025, m: 3, d: 3 }));

    const delta = option({
        groupBy: 'month_of_year', periods: [{ kind: 'year', year: 2026 }, { kind: 'year', year: 2025 }],
        compare: { layout: 'delta', toDate: false },
    });
    assert.ok(delta.result.delta);
    // Écart : la case, lue sur la première série (le solde net d'un jeu
    // Évolution ouvre la carte à cette date ; chartClickable refuse toujours
    // l'écart des trouvailles, sans équivalent en filtres de la carte).
    assert.deepEqual(clickTarget(delta.result, delta.spec, { componentType: 'series', seriesIndex: 0, dataIndex: 0 }),
        { seriesIndex: 0, keyIndex: 0 });
});

test('vignette de la galerie : la forme seule, sans texte ni interaction', () => {
    const shapes = [
        { groupBy: 'year', view: { chart: 'bar', labels: true } },
        { groupBy: 'month', measure: { op: 'cumulative', from: 'all' }, view: { chart: 'area' } },
        { groupBy: 'cache_type', view: { chart: 'donut', labels: true } },
        { groupBy: 'month_of_year', periods: [{ kind: 'current', unit: 'year' }, { kind: 'previous' }], view: { chart: 'bar' }, compare: { layout: 'delta' } },
        { groupBy: 'cache_type', periods: [{ kind: 'current', unit: 'year' }, { kind: 'previous' }], view: { chart: 'donut' }, compare: { layout: 'side' } },
        { groupBy: 'dt', view: { chart: 'heatmap' } },
        { groupBy: 'weekday', view: { chart: 'radar' } },
        { groupBy: 'day', view: { chart: 'calendar' } },
    ];
    for (const raw of shapes) {
        const { option: o } = option(raw);
        const thumb = thumbnailOption(o);
        const what = raw.view.chart + '/' + (raw.compare?.layout || '-');
        assert.equal(thumb.animation, false, what);
        assert.equal(thumb.tooltip.show, false, what);
        assert.equal(thumb.legend.show, false, what);
        assert.equal(thumb.title, undefined, what);
        assert.equal(thumb.dataZoom, undefined, what);
        for (const axis of [thumb.xAxis, thumb.yAxis].flat().filter(Boolean)) {
            assert.equal(axis.axisLabel.show, false, what);
        }
        for (const s of thumb.series) {
            assert.equal(s.silent, true, what);
            assert.equal(s.label.show, false, what);
            assert.equal(s.markLine, undefined, what);
        }
        for (const v of [thumb.visualMap].flat().filter(Boolean)) assert.equal(v.show, false, what);
        // L'option d'origine n'est pas touchée (elle peut servir ailleurs).
        assert.notEqual(o.animation, false, what);
    }
    // Anneau seul recentré (sa légende à droite a disparu).
    const donut = thumbnailOption(option({ groupBy: 'cache_type', view: { chart: 'donut' } }).option);
    assert.deepEqual(donut.series[0].center, ['50%', '50%']);
    assert.equal(thumbnailOption(null), null);
});

test('grille de défi : la vidéo fige l\'échelle des couleurs (lockedMax)', () => {
    const { spec, result } = option({ groupBy: 'dt', periods: [{ kind: 'all' }], view: { chart: 'challenge' } });
    const colorOf = (o, key) => o.series[0].data.find((d) => result.keys[d.keyIndex] === key).itemStyle.color;
    // Sans échelle figée, une case à 1 sur un maximum de 1 prend la teinte
    // la plus foncée ; avec un maximum figé à 4, elle reste claire.
    const free = buildChartOption(result, spec, ctx);
    const locked = buildChartOption(result, spec, { ...ctx, lockedMax: 4 });
    assert.equal(colorOf(free, '1|1'), rampColor(tokens.heat, 1));
    assert.equal(colorOf(locked, '1|1'), rampColor(tokens.heat, 0.25 + 0.75 / 4));
});

test('allure du thème (tokens.look) : barres, courbes, anneaux', async () => {
    const { lookTokens } = await import('../../static/js/stats_theme_model.mjs');
    const themed = (raw, look) => {
        const spec = normalizeChartSpec(raw, () => 'abcdef');
        const result = runChartQuery(spec, table, { today: TODAY });
        return buildChartOption(result, spec, { ...ctx, tokens: { ...tokens, look: lookTokens(look) } });
    };
    const bar = themed({ groupBy: 'year' }, { bars: 'pill', barWidth: 'wide' }).series[0];
    assert.equal(bar.barMaxWidth, 40);
    assert.deepEqual(bar.itemStyle.borderRadius, [100, 100, 0, 0]);
    const square = themed({ groupBy: 'owner', view: { orientation: 'horizontal' } }, { bars: 'square' }).series[0];
    assert.deepEqual(square.itemStyle.borderRadius, [0, 0, 0, 0]);
    const line = themed({ groupBy: 'year', view: { chart: 'area' } }, { lines: 'bold', points: 'diamond', area: 'strong' }).series[0];
    assert.equal(line.lineStyle.width, 3.5);
    assert.equal(line.symbol, 'diamond');
    assert.equal(line.areaStyle.opacity, 0.38);
    const bare = themed({ groupBy: 'year', view: { chart: 'line' } }, { points: 'none' }).series[0];
    assert.equal(bare.showSymbol, false);
    const donut = themed({ groupBy: 'cache_type', view: { chart: 'donut' } }, { donut: 'thin', bars: 'square' }).series[0];
    assert.deepEqual(donut.radius, ['59%', '72%']);
    assert.equal(donut.itemStyle.borderRadius, 0);
    // Sans allure : celle de l'app (tests ci-dessus).
    assert.deepEqual(option({ groupBy: 'cache_type', view: { chart: 'donut' } }).option.series[0].radius, ['48%', '72%']);
});

test('frise de vie : un couloir par cache (tirets désactivée), les logs en points par série', () => {
    const payload = {
        origin: '2020-01-01', count: 2, code: ['GCA', 'GCB'], name: ['Cache A', 'Cache B'], placed: [0, 100], archived: [-1, 300],
        type: [0, 0], types: ['Traditional Cache'], size: [0, 0], sizes: ['Small'], difficulty: [0, 0], difficulties: ['2'],
        terrain: [0, 0], terrains: ['2'], country: [0, 0], countries: ['France'], region: [0, 0], regions: ['Bretagne'],
        logKinds: ['publish', 'find', 'dnf'], authors: ['Alice', 'Bob'],
        ev: { cache: [0, 0, 1, 1], day: [0, 10, 120, 130], kind: [0, 1, 1, 2], fav: [0, 0, 0, 0], folded: [0, 0, 0, 0], author: [-1, 0, 1, 0] },
        st: { cache: [0, 0, 1], day: [50, 80, 300], state: [1, 0, 2], synthetic: [0, 0, 0] },
    };
    const { logs } = posesTables(payload);
    const spec = normalizeChartSpec({ source: 'poses.logs', groupBy: 'cache', splitBy: 'log_kind', periods: [{ kind: 'all' }],
        view: { chart: 'lifeline' } }, () => 'abcdef');
    const result = runChartQuery(spec, logs, { today: TODAY });
    // Clés = codes GC ; les noms viennent de cacheNames (makeLabels › cacheName).
    assert.deepEqual(result.keys, ['GCA', 'GCB']);
    const named = { ...ctx, labels: makeLabels({ locale: 'fr', cacheName: (code) => logs.cacheNames.get(code) }) };
    assert.deepEqual(buildChartOption(result, spec, ctx).yAxis.data, ['GCA', 'GCB']);
    const o = buildChartOption(result, spec, named);
    assert.deepEqual(o.yAxis.data, ['Cache A', 'Cache B']);
    assert.equal(o.xAxis.type, 'time');
    const [lanes, ...dots] = o.series;
    assert.equal(lanes.type, 'custom');
    // A : en place, désactivée, de nouveau en place ; B : en place jusqu'à l'archivage.
    assert.deepEqual(lanes.data.map((d) => [d.value[0], d.value[3]]), [[0, 0], [0, 1], [0, 0], [1, 0]]);
    assert.deepEqual(dots.map((d) => d.type), ['scatter', 'scatter', 'scatter']);
    assert.equal(dots.reduce((n, d) => n + d.data.length, 0), 4);
    // Une série par type de log : légende.
    assert.equal(o.legend.show !== false, true);
    // Infobulles : l'état et ses dates, la cache et le jour d'un log.
    const tip = o.tooltip.formatter({ seriesType: 'custom', value: lanes.data[1].value });
    assert.match(tip, /Cache A/);
    assert.match(tip, /Désactivée · 20 févr\. 2020 – 21 mars 2020/);
    const dot = dots[0].data[0];
    assert.match(o.tooltip.formatter({ seriesType: 'scatter', value: dot.value, data: dot, color: '#000', seriesName: dots[0].name }), /Cache/);
    // Un couloir ou un log désigne sa cache (fiche de la cache), rien d'autre.
    assert.equal(clickTarget(result, spec, { componentType: 'series', seriesIndex: 1, dataIndex: 0 }), null);
    assert.deepEqual(clickTarget(result, spec, { componentType: 'series', seriesIndex: 0, data: lanes.data[3] }),
        { seriesIndex: 0, keyIndex: 1 });
    assert.deepEqual(clickTarget(result, spec, { componentType: 'series', seriesIndex: 1, data: dot }), { seriesIndex: 0, keyIndex: dot.keyIndex });
    assert.equal(result.keys[dot.keyIndex], 'GCA');
});
