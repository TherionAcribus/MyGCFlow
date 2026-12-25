// Export GPX d'un parcours (static/js/parcours_gpx.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildParcoursGpx } from '../../static/js/parcours_gpx.mjs';

const DAYS = [
    {
        date: '2025-07-12',
        stops: [
            { key: 'GCPAR03', kind: 'cache', code: 'GCPAR03', name: 'La grotte', lat: 45.9, lon: 6.1, arrivalMin: 630 },
            { key: 'place:2', kind: 'place', name: 'Vue sur la vallée', lat: 45.91, lon: 6.12, arrivalMin: 675 },
        ],
    },
    {
        date: '2025-07-13',
        stops: [
            { key: 'GCPAR04', kind: 'cache', code: 'GCPAR04', name: 'Le pont', lat: 45.95, lon: 6.15 },
            { key: 'GCPAR05', kind: 'cache', code: 'GCPAR05', name: 'Sans position', lat: null, lon: null, arrivalMin: 700 },
        ],
    },
];

test('une route par journée, étapes ordonnées, heures en UTC', () => {
    const gpx = buildParcoursGpx({ name: 'Vacances', days: DAYS, utcOffsetMinutes: 120 });
    assert.match(gpx, /<gpx version="1\.1" creator="MyGCFlow"/);
    assert.equal(gpx.match(/<rte>/g).length, 2);
    assert.match(gpx, /<name>Vacances · 2025-07-12<\/name>/);

    // L'heure d'arrivée (10:30 locales, UTC+2) est servie en UTC.
    assert.match(gpx, /<time>2025-07-12T08:30:00\.000Z<\/time>/);
    // Codes de caches et noms de lieux, ordre conservé.
    const first = gpx.indexOf('<name>GCPAR03</name>');
    const second = gpx.indexOf('<name>Vue sur la vallée</name>');
    assert.ok(first > 0 && second > first);
    // Ordre du schéma GPX 1.1 dans chaque rtept : <time> avant <name>,
    // <desc> après (un validateur strict refuse l'inverse).
    const rteptOf = (needle) => gpx.slice(gpx.lastIndexOf('<rtept', gpx.indexOf(needle)), gpx.indexOf('</rtept>', gpx.indexOf(needle)));
    const rtept03 = rteptOf('GCPAR03');
    assert.ok(rtept03.indexOf('<time>') > -1 && rtept03.indexOf('<time>') < rtept03.indexOf('<name>'), rtept03);
    assert.ok(rtept03.indexOf('<name>') < rtept03.indexOf('<desc>'), rtept03);
    // Un stop nommé emporte son nom en <desc>, l'étape sans heure pas de <time>.
    assert.match(gpx, /<desc>La grotte<\/desc>/);
    assert.equal(rteptOf('GCPAR04').includes('<time>'), false);
    // L'étape sans position est ignorée.
    assert.equal(gpx.indexOf('GCPAR05'), -1);
});

test('échappement XML et parcours vide', () => {
    const gpx = buildParcoursGpx({
        name: 'L\'été <à> "Annecy" & ailleurs',
        days: [{ date: '2025-07-12', stops: [
            { key: 'place:1', name: 'Chez <Mémé> & Pop', lat: 45.9, lon: 6.1, arrivalMin: 0 },
        ] }],
    });
    assert.match(gpx, /Chez &lt;Mémé&gt; &amp; Pop/);
    const empty = buildParcoursGpx({ name: 'Vide', days: [] });
    assert.equal(empty.includes('<rte>'), false);
    assert.ok(empty.startsWith('<?xml'));
});

test('décalage par journée : l’heure de chaque étape convertie avec celui de SA journée', () => {
    // Changement d'heure en cours de parcours : +120 le 24, +60 le 26.
    const days = [
        { date: '2026-10-24', stops: [{ key: 'A', kind: 'cache', code: 'GC1', lat: 45.9, lon: 6.1, arrivalMin: 600 }] },
        { date: '2026-10-26', stops: [{ key: 'B', kind: 'cache', code: 'GC2', lat: 45.9, lon: 6.1, arrivalMin: 600 }] },
    ];
    const forDay = (date) => (date === '2026-10-26' ? 60 : 120);
    const gpx = buildParcoursGpx({ name: 'Toussaint', days, utcOffsetMinutes: forDay });
    // 10:00 locales : 08:00 UTC la veille du changement, 09:00 après.
    assert.match(gpx, /<time>2026-10-24T08:00:00\.000Z<\/time>/);
    assert.match(gpx, /<time>2026-10-26T09:00:00\.000Z<\/time>/);
});
