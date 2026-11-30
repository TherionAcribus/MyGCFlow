// Récapitulatifs des sections de l'éditeur de graphique
// (static/js/stats_editor_model.mjs — lot 4 du chantier UX).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editorRecaps, repairMessages } from '../../static/js/stats_editor_model.mjs';
import { createChartSpec } from '../../static/js/chart_spec.mjs';
import { makeLabels } from '../../static/js/chart_labels.mjs';

const labels = makeLabels({ locale: 'fr' });
// Un graphique par année tout au défaut : aucune section n'a rien à dire
// (sauf « Filtres », dont l'héritage est un choix, pas un défaut).
const baseSpec = (overrides = {}) => createChartSpec(overrides);
const baseItem = (spec, overrides = {}) => ({ size: 'M', height: 'M', spec, ...overrides });
const recaps = (spec, item = baseItem(spec)) => editorRecaps(spec, item, labels);

test('tout au défaut : valeurs, apparence et objectif sans récapitulatif ; filtres et carte en disent le choix', () => {
    const spec = baseSpec();
    const out = recaps(spec);
    assert.equal(out.filters, 'ceux du tableau de bord');
    assert.equal(out.values, null);
    assert.equal(out.appearance, null);
    assert.equal(out.goal, null);
    assert.equal(out.card, 'Moyen');
});

test('filtres propres : « champ : valeurs » joints par « · » ; sélection vide = tableau ignoré', () => {
    const one = baseSpec({ filters: { cache_type: ['Traditional Cache'] } });
    assert.equal(recaps(one).filters, 'Type de cache : Traditional Cache');
    const two = baseSpec({ filters: { cache_type: ['Traditional Cache', 'Multi-cache'], country: ['France'] } });
    assert.equal(recaps(two).filters, 'Type de cache : Traditional Cache, Multi-cache · Pays : France');
    const empty = baseSpec({ filters: {} });
    assert.equal(recaps(empty).filters, 'aucun — les filtres du tableau sont ignorés');
});

test('valeurs et tri : unité, nombre de valeurs, ordre, empilement — chacun présent quand il sort du défaut', () => {
    const spec = baseSpec({
        compare: { normalize: 'percent' },
        splitBy: 'cache_type',
        view: { top: 10, sort: 'value', stack: true },
    });
    const out = recaps(spec).values;
    assert.ok(out.includes('En pourcentage du total'), out);
    assert.ok(out.includes('10 premières'), out);
    assert.ok(out.includes('du plus grand au plus petit'), out);
    assert.ok(out.includes('empilées'), out);
    // Ordre alphabétique ; pourcentage seul, sans le reste.
    assert.ok(recaps(baseSpec({ view: { sort: 'label' } })).values.includes('alphabétique'));
    // « Par jour » n'existe que sur un total ou une caractéristique.
    assert.equal(recaps(baseSpec({ groupBy: 'cache_type', compare: { normalize: 'per_day' } })).values, 'Par jour de la période');
    // Jointure par « · ».
    assert.ok(out.split(' · ').length >= 3, out);
});

test('apparence : valeurs affichées, horizontales, palette, lissée, log, record', () => {
    const spec = baseSpec({
        splitBy: 'cache_type',
        view: { labels: true, orientation: 'horizontal', palette: 'multi', smooth: true, log: true, record: true },
    });
    const out = recaps(spec).appearance;
    assert.ok(out.includes('valeurs affichées'), out);
    assert.ok(out.includes('horizontales'), out);
    assert.ok(out.includes(labels.palette('multi')), out);
    assert.ok(out.includes('lissée'), out);
    assert.ok(out.includes('échelle log'), out);
    assert.ok(out.includes('record'), out);
    // Chaque réglage seul suffit ; une barre verticale au défaut ne dit rien.
    assert.equal(recaps(baseSpec({ view: { labels: true } })).appearance, 'valeurs affichées');
    assert.equal(recaps(baseSpec({ view: { orientation: 'vertical' } })).appearance, null);
});

test('objectif : valeur formatée, « + projection », projection seule, rien sinon', () => {
    const goalSpec = () => baseSpec({ groupBy: 'none', view: { chart: 'number' } });
    const spec = createChartSpec({ groupBy: 'none', goal: { value: 1000 }, view: { chart: 'number' } });
    assert.equal(recaps(spec).goal, labels.formatValue(1000, spec.measure));
    const projected = createChartSpec({ groupBy: 'none', goal: { value: 1000 }, view: { chart: 'number', projection: true } });
    const out = recaps(projected).goal;
    assert.ok(out.includes('projection'), out);
    assert.ok(out.includes(labels.formatValue(1000, projected.measure)), out);
    const loneProjection = createChartSpec({ groupBy: 'none', view: { chart: 'number', projection: true } });
    assert.equal(recaps(loneProjection).goal, 'projection');
    assert.equal(recaps(goalSpec()).goal, null);
});

test('objectif : les caps franchis se disent, seuls ou à la suite de la valeur', () => {
    // Caps seuls : courbe de cumul sans objectif chiffré.
    const lone = createChartSpec({ measure: { op: 'cumulative' }, groupBy: 'month', view: { chart: 'line', milestones: true } });
    assert.equal(recaps(lone).goal, 'caps');
    // Valeur + caps ; valeur + projection + caps.
    const withGoal = createChartSpec({ measure: { op: 'cumulative' }, groupBy: 'month', goal: { value: 1000 }, view: { chart: 'line', milestones: true } });
    const out = recaps(withGoal).goal;
    assert.ok(out.includes(labels.formatValue(1000, withGoal.measure)), out);
    assert.ok(out.includes('caps'), out);
    assert.ok(out.includes('·'), out);
    const full = createChartSpec({ measure: { op: 'cumulative' }, groupBy: 'month', goal: { value: 1000 }, view: { chart: 'line', projection: true, milestones: true } });
    const outFull = recaps(full).goal;
    assert.ok(outFull.includes('projection'), outFull);
    assert.ok(outFull.includes('caps'), outFull);
    // Sans les caps, rien ne change (comportement du lot 4).
    const sansCaps = createChartSpec({ measure: { op: 'cumulative' }, groupBy: 'month', view: { chart: 'line' } });
    assert.equal(recaps(sansCaps).goal, null);
});

// Réparations de la normalisation (lot 5) : repairMessages compare les
// valeurs suivies avant / après — le champ à l'origine du geste est retiré
// par l'appelant, pas ici. severalSeries / normalizeChoices décrivent la
// visibilité des contrôles : une réparation sur un contrôle masqué n'est
// pas dite.
const REPAIRED_BASE = { groupBy: 'cache_type', splitBy: null, chart: 'bar', layout: 'overlay', align: 'calendar', normalize: 'none', size: 'M', severalSeries: true, normalizeChoices: 2 };
const repaired = (overrides) => ({ ...REPAIRED_BASE, ...overrides });

test('réparations : un cumul recale le regroupement sur le temps, avec le motif', () => {
    const out = repairMessages(repaired(), repaired({ groupBy: 'month', measureOp: 'cumulative' }), labels);
    assert.equal(out.length, 1);
    assert.equal(out[0].field, 'groupBy');
    assert.ok(out[0].text.includes('par mois'), out[0].text);
    assert.ok(out[0].text.includes('un cumul suit le temps'), out[0].text);
    // Sans cumul : la phrase courte, sans motif.
    const plain = repairMessages(repaired(), repaired({ groupBy: 'year' }), labels);
    assert.equal(plain[0].text, 'Regroupement passé à « par année ».');
});

test('réparations : « au total » passe en chiffre clé, avec le motif', () => {
    const out = repairMessages(repaired({ groupBy: 'month' }), repaired({ groupBy: 'none', chart: 'number' }), labels);
    const chart = out.find((repair) => repair.field === 'chart');
    assert.ok(chart.text.includes('chiffre clé'), chart.text);
    assert.ok(chart.text.includes('au total'), chart.text);
    // Un repli ordinaire : la phrase courte.
    const plain = repairMessages(repaired({ chart: 'donut' }), repaired({ chart: 'bar' }), labels);
    assert.equal(plain.find((repair) => repair.field === 'chart').text, 'Graphique passé en barres.');
});

test('réparations : découpage retiré, taille recalée, présentation en écart retirée', () => {
    const out = repairMessages(
        repaired({ splitBy: 'container', layout: 'delta', size: 'M' }),
        repaired({ splitBy: null, layout: 'overlay', size: 'S' }),
        labels,
    );
    assert.deepEqual(out.map((repair) => repair.field), ['splitBy', 'layout', 'size']);
    assert.equal(out[0].text, 'Découpage retiré.');
    assert.ok(out[1].text.includes('côte à côte') === false, out[1].text);
    assert.ok(out[1].text.includes('superposées'), out[1].text);
    assert.ok(out[1].text.includes('deux séries'), out[1].text);
    assert.equal(out[2].text, 'Taille passée à Petit.');
    // Rien n'a changé : rien à dire.
    assert.deepEqual(repairMessages(repaired(), repaired(), labels), []);
    // Un découpage qui survit n'est pas une réparation.
    assert.deepEqual(repairMessages(repaired({ splitBy: null }), repaired({ splitBy: null }), labels), []);
});

test('réparations : une seule série — présentation et alignement recalés ne se disent pas (bloc masqué, sans effet)', () => {
    const out = repairMessages(
        repaired({ layout: 'delta', align: 'elapsed' }),
        repaired({ layout: 'overlay', align: 'calendar', severalSeries: false }),
        labels,
    );
    assert.deepEqual(out, []);
    // Les autres réparations, elles, restent dites : leurs contrôles sont visibles.
    const mixed = repairMessages(
        repaired({ layout: 'delta', chart: 'donut' }),
        repaired({ layout: 'overlay', chart: 'bar', severalSeries: false }),
        labels,
    );
    assert.deepEqual(mixed.map((repair) => repair.field), ['chart']);
});

test('réparations : une seule unité permise — son recalage ne se dit pas (menu masqué)', () => {
    const out = repairMessages(
        repaired({ normalize: 'percent' }),
        repaired({ normalize: 'none', normalizeChoices: 1 }),
        labels,
    );
    assert.deepEqual(out, []);
    // Deux unités ou plus : le menu est visible, la réparation se dit.
    const shown = repairMessages(
        repaired({ normalize: 'percent' }),
        repaired({ normalize: 'none', normalizeChoices: 2 }),
        labels,
    );
    assert.equal(shown.length, 1);
    assert.equal(shown[0].field, 'normalize');
    assert.ok(shown[0].text.includes('Nombre'), shown[0].text);
    // L'information absente n'efface rien (appelant simple).
    const lenient = repairMessages(repaired({ normalize: 'percent' }), { ...repaired({ normalize: 'none' }), normalizeChoices: undefined }, labels);
    assert.equal(lenient.length, 1);
});

test('dans le tableau de bord : la taille, la hauteur quand grande (pas pour un chiffre clé)', () => {
    const spec = baseSpec();
    assert.equal(recaps(spec, baseItem(spec, { size: 'S' })).card, 'Petit');
    assert.equal(recaps(spec, baseItem(spec, { size: 'XL' })).card, 'Toute la largeur');
    const tall = recaps(spec, baseItem(spec, { height: 'L' })).card;
    assert.ok(tall.includes('Moyen'), tall);
    assert.ok(tall.includes('grande hauteur'), tall);
    // Un chiffre clé n'a pas de hauteur réglable : elle ne se dit pas.
    const number = createChartSpec({ groupBy: 'none', view: { chart: 'number' } });
    assert.equal(recaps(number, baseItem(number, { height: 'L' })).card, 'Moyen');
});
