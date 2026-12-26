// Parkings proposés comme lieux (static/js/parcours_parkings.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeParkingSuggestions, suggestParkings, suggestParkingsForStops } from '../../static/js/parcours_parkings.mjs';

const days = [
    { date: '2025-07-12', stops: [{ code: 'GC1' }, { code: null }, { code: 'GC2' }, { code: 'GC3' }] },
    { date: '2025-07-13', stops: [{ code: 'GC4' }] },
];

test('par journée, dans l’ordre des étapes ; un parking partagé n’en fait qu’un', () => {
    const parkings = [
        { code: 'GC3', name: 'P3', lat: 45.2, lon: 5.2 },
        { code: 'GC1', name: 'P1', lat: 45.1, lon: 5.1 },
        // À ~15 m de P1 : le même parking.
        { code: 'GC2', name: null, lat: 45.10013, lon: 5.1 },
        { code: 'GC4', name: 'P4', lat: 45.4, lon: 5.4 },
        { code: 'GC9', name: 'Hors parcours', lat: 45.9, lon: 5.9 },
        { code: 'GC1', name: 'Sans position', lat: null, lon: 5 },
    ];
    const out = suggestParkings(days, parkings);
    assert.deepEqual([...out.keys()], ['2025-07-12', '2025-07-13']);
    assert.deepEqual(out.get('2025-07-12').map((p) => [p.name, p.codes]), [['P1', ['GC1', 'GC2']], ['P3', ['GC3']]]);
    assert.deepEqual(out.get('2025-07-13').map((p) => p.name), ['P4']);
});

test('un parking déjà posé comme lieu de la journée n’est plus proposé', () => {
    const parkings = [{ code: 'GC1', name: 'P1', lat: 45.1, lon: 5.1 }, { code: 'GC4', name: 'P4', lat: 45.1, lon: 5.1 }];
    const placed = [{ lat: 45.1002, lon: 5.1, date: '2025-07-12' }];
    const out = suggestParkings(days, parkings, placed);
    assert.equal(out.has('2025-07-12'), false);
    // Un lieu d'une autre journée ne compte pas ; une base sans date, si.
    assert.deepEqual(out.get('2025-07-13').map((p) => p.name), ['P4']);
    assert.equal(suggestParkings(days, parkings, [{ lat: 45.1, lon: 5.1, date: null }]).size, 0);
    assert.equal(suggestParkings(null, null).size, 0);
});

test('fusion pour la carte : un même parking cité deux jours de suite n’en fait qu’un', () => {
    const byDate = new Map([
        ['2025-07-13', [{ name: null, lat: 45.10013, lon: 5.1, codes: ['GC4'] }]],
        ['2025-07-12', [{ name: 'Parking du lac', lat: 45.1, lon: 5.1, codes: ['GC1', 'GC2'] }]],
    ]);
    const out = mergeParkingSuggestions(byDate);
    assert.equal(out.length, 1);
    // À ~15 m : fusionné ; le nom manquant de la seconde citation est complété.
    assert.equal(out[0].name, 'Parking du lac');
    assert.deepEqual(out[0].days, [
        { date: '2025-07-12', codes: ['GC1', 'GC2'] },
        { date: '2025-07-13', codes: ['GC4'] },
    ]);
});

test('fusion pour la carte : des parkings distincts restent séparés', () => {
    const byDate = new Map([
        ['2025-07-12', [{ name: 'P1', lat: 45.1, lon: 5.1, codes: ['GC1'] }]],
        ['2025-07-13', [{ name: 'P2', lat: 45.1005, lon: 5.1, codes: ['GC4'] }]],
    ]);
    const out = mergeParkingSuggestions(byDate);
    // À ~55 m : au-delà des 40 m de fusion.
    assert.equal(out.length, 2);
    assert.deepEqual(out.map((p) => [p.name, p.days[0].date]), [['P1', '2025-07-12'], ['P2', '2025-07-13']]);
    assert.deepEqual(mergeParkingSuggestions(null), []);
});

test('pour des étapes choisies : fusion, écart des lieux posés, tri par citations puis proximité', () => {
    const parkings = [
        { code: 'GC1', name: 'Lac', lat: 45.1, lon: 5.1 },
        { code: 'GC2', name: null, lat: 45.10013, lon: 5.1 },   // à ~15 m : fusionné avec Lac
        { code: 'GC3', name: 'Crête', lat: 45.2, lon: 5.2 },
        { code: 'GC9', name: 'Hors sélection', lat: 45.9, lon: 5.9 },
        { code: 'GC1', name: 'Posé', lat: 45.3, lon: 5.3 },
    ];
    const out = suggestParkingsForStops(['GC1', 'GC2', 'GC3'], parkings);
    // « Lac » cité par deux caches passe devant « Crête » ; « Posé » est
    // écarté ci-dessous, « Hors sélection » jamais lu.
    assert.deepEqual(out.map((p) => [p.name, p.codes]), [['Lac', ['GC1', 'GC2']], ['Crête', ['GC3']], ['Posé', ['GC1']]]);
    // Un lieu posé à moins de 60 m d'une proposition l'écarte.
    const placed = suggestParkingsForStops(['GC1', 'GC2', 'GC3'], parkings, [{ lat: 45.3002, lon: 5.3, date: '2025-07-12' }]);
    assert.deepEqual(placed.map((p) => p.name), ['Lac', 'Crête']);
    // À citations égales : le plus proche du point donné d'abord.
    const sorted = suggestParkingsForStops(['GC1', 'GC3'], [
        { code: 'GC1', name: 'Loin', lat: 45.1, lon: 5.4 },
        { code: 'GC3', name: 'Près', lat: 45.1, lon: 5.1 },
    ], [], { near: [5.1, 45.1] });
    assert.deepEqual(sorted.map((p) => p.name), ['Près', 'Loin']);
    assert.deepEqual(suggestParkingsForStops(null, null), []);
});
