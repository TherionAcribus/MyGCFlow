// Diff feuille par feuille du patch partiel de thème
// (static/js/profile_diff.mjs) — la pièce qui empêche une page d'écraser
// les réglages faits depuis une autre page ouverte en parallèle.
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPartialSections, diffLeaves, sectionsOfPayload } from '../../static/js/profile_diff.mjs';

test('aucune différence ne produit rien', () => {
    assert.equal(diffLeaves({ a: 1, b: { c: 2 } }, { a: 1, b: { c: 2 } }), undefined);
    assert.equal(diffLeaves({ a: [1, 2] }, { a: [1, 2] }), undefined);
});

test('une feuille modifiée est renvoyée, les autres non', () => {
    const base = { size: 8, color: '#ff5722', border: { size: 2, color: '#000' } };
    const current = { size: 12, color: '#ff5722', border: { size: 2, color: '#000' } };
    assert.deepEqual(diffLeaves(base, current), { size: 12 });
});

test('le diff est récursif et ne garde que la feuille changée', () => {
    const base = { border: { size: 2, color: '#000' }, shape: 'circle' };
    const current = { border: { size: 2, color: '#fff' }, shape: 'circle' };
    assert.deepEqual(diffLeaves(base, current), { border: { color: '#fff' } });
});

test('un tableau est une feuille atomique', () => {
    const base = { entries: [1, 2, 3] };
    assert.deepEqual(diffLeaves(base, { entries: [1, 2, 4] }), { entries: [1, 2, 4] });
    assert.equal(diffLeaves(base, { entries: [1, 2, 3] }), undefined);
});

test('un changement de type est une modification', () => {
    assert.deepEqual(diffLeaves({ a: 1 }, { a: '1' }), { a: '1' });
    assert.deepEqual(diffLeaves({ a: { b: 1 } }, { a: null }), { a: null });
    assert.deepEqual(diffLeaves({ a: null }, { a: { b: 1 } }), { a: { b: 1 } });
});

test('une clé nouvelle côté courant est envoyée', () => {
    assert.deepEqual(diffLeaves({}, { a: 1 }), { a: 1 });
    assert.deepEqual(diffLeaves({ a: {} }, { a: { b: 2 } }), { a: { b: 2 } });
});

test('undefined se compare sans fausse différence', () => {
    // strokeWidth peut valoir undefined dans la sérialisation carte : la
    // comparaison JSON ne doit pas en faire un changement permanent.
    assert.equal(diffLeaves({ a: undefined }, { a: undefined }), undefined);
    assert.deepEqual(diffLeaves({ a: undefined }, { a: 3 }), { a: 3 });
});

test('buildPartialSections ne garde que les sections touchées', () => {
    const baseline = sectionsOfPayload({
        map: { tile_provider: 'OSM' },
        points: { size: 8, parcours_style: { render: 'theme' } },
        flash: { size: 50 },
        infos: { legend: false },
        trail: { display: true },
        zones: { color: '#1E6FD9' },
    });
    const payload = {
        map: { tile_provider: 'OSM' },
        points: { size: 12, parcours_style: { render: 'theme' } },
        flash: { size: 50 },
        infos: { legend: false },
        trail: { display: true },
        zones: { color: '#1E6FD9' },
    };
    // Seule points.size a changé : les autres sections ne partent pas, et
    // dans points, parcours_style non plus.
    assert.deepEqual(buildPartialSections(baseline, payload), { points: { size: 12 } });
});

test('buildPartialSections renvoie null quand rien n\'a changé', () => {
    const payload = {
        map: { tile_provider: 'OSM' },
        points: { size: 8 },
        flash: {}, infos: {}, trail: {}, zones: {},
    };
    assert.equal(buildPartialSections(sectionsOfPayload(payload), payload), null);
});

test('sans référence, le payload complet part', () => {
    const payload = {
        map: { tile_provider: 'OSM' },
        points: { size: 8 },
        flash: { size: 50 },
        infos: {}, trail: {}, zones: {},
    };
    assert.deepEqual(buildPartialSections(null, payload), {
        map: { tile_provider: 'OSM' },
        points: { size: 8 },
        flash: { size: 50 },
        infos: {}, trail: {}, zones: {},
    });
});

test('sectionsOfPayload copie sans aliasing', () => {
    const payload = { points: { border: { size: 2 } } };
    const sections = sectionsOfPayload(payload);
    payload.points.border.size = 9;
    assert.equal(sections.points.border.size, 2);
});

test('le scénario inter-pages : un bloc non géré ne part jamais', () => {
    // La page Parcours enregistre parcours_style.render ; l'onglet principal,
    // ouvert avant, n'y a pas touché : sa sérialisation du bloc est restée
    // identique à SA référence, donc le bloc n'est pas renvoyé et le réglage
    // de l'autre page survit côté serveur.
    const baseline = sectionsOfPayload({
        points: { size: 8, parcours_style: { render: 'theme' } },
    });
    const mainPagePayload = {
        points: { size: 10, parcours_style: { render: 'theme' } },
    };
    const patch = buildPartialSections(baseline, mainPagePayload);
    assert.deepEqual(patch, { points: { size: 10 } });
    assert.ok(!('parcours_style' in patch.points));
});
