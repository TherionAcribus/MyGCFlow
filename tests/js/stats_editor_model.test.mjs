// Récapitulatifs des sections de l'éditeur de graphique
// (static/js/stats_editor_model.mjs — lot 4 du chantier UX).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editorRecaps } from '../../static/js/stats_editor_model.mjs';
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
