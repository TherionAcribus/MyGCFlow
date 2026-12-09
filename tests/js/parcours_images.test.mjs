// Planing des images sur la page Parcours (static/js/parcours_images.mjs) :
// bornes datées et jalons de trouvailles traduits en quanta de la
// chronologie écran.
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconstructParcours } from '../../static/js/parcours_reconstruct.mjs';
import { buildParcoursTimeline } from '../../static/js/parcours_timeline.mjs';
import { statsQuantumOf } from '../../static/js/parcours_stats.mjs';
import {
    parcoursFindDayCounts,
    parcoursImageIndex,
    parcoursScheduleIssue,
    parcoursScheduleQuanta,
    quantumOfDate,
    quantumOfNthFind,
} from '../../static/js/parcours_images.mjs';

const DEG_PER_100M = 0.1 / (111.195 * Math.cos(45 * Math.PI / 180));
const stop = (key, x, extra = {}) => ({
    key, code: key, kind: 'find', type: 'Traditional Cache', lon: 5 + x * DEG_PER_100M, lat: 45,
    logId: null, localTime: null, ...extra,
});

// A, B le 12 ; un DNF D le 12 ; rien le 13 ; C (Lab) puis E le 14.
function timeline(options = {}) {
    return buildParcoursTimeline(reconstructParcours({
        days: [
            { date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 4, { logId: 2 }), stop('D', 6, { kind: 'dnf' })] },
            { date: '2025-07-13', stops: [] },
            { date: '2025-07-14', stops: [
                stop('C', 8, { kind: 'lab', type: 'Lab Cache', code: null, localTime: '10:30' }),
                stop('E', 12, { localTime: '11:30' }),
            ] },
        ],
    }), options);
}

const byKey = (tl, key) => tl.stops.find((s) => s.key === key);

test('index : trouvailles et Labs dans l’ordre, jamais les DNF', () => {
    const tl = timeline();
    const index = parcoursImageIndex(tl);
    assert.equal(index.quanta, tl.quanta);
    assert.deepEqual(index.findQuanta, ['A', 'B', 'C', 'E'].map((k) => statsQuantumOf(byKey(tl, k))));
    assert.deepEqual(index.findDates, ['2025-07-12', '2025-07-12', '2025-07-14', '2025-07-14']);
    // Journées jouées : la première commence au départ (ouverture comprise).
    assert.deepEqual(index.days.map((d) => d.date), ['2025-07-12', '2025-07-14']);
    assert.equal(index.days[0].startQ, 0);
    assert.equal(index.days[1].startQ, tl.days[1].startQ);
    // Trouvailles par vraie journée, au format de dayOfNthFind.
    const day = (iso) => Date.UTC(...iso.split('-').map((v, i) => Number(v) - (i === 1 ? 1 : 0))) / 86_400_000;
    assert.deepEqual(parcoursFindDayCounts(index), [[day('2025-07-12'), 2], [day('2025-07-14'), 2]]);
});

test('Ne trouvaille : au quantum de son apparition', () => {
    const tl = timeline();
    const index = parcoursImageIndex(tl);
    assert.equal(quantumOfNthFind(index, 2), statsQuantumOf(byKey(tl, 'B')));
    assert.equal(quantumOfNthFind(index, 3), statsQuantumOf(byKey(tl, 'C')));
    assert.equal(quantumOfNthFind(index, 5), null);
    assert.equal(quantumOfNthFind(index, 0), null);
});

test('borne datée : début de la première journée jouée à cette date ou après', () => {
    const tl = timeline({ openCard: true });
    const index = parcoursImageIndex(tl);
    assert.ok(tl.days[0].startQ > 0, 'carton d’ouverture avant la première journée');
    // Premier jour : dès le départ, carton d'ouverture compris.
    assert.equal(quantumOfDate(index, '2025-07-12'), 0);
    // Jour sans étape : la journée suivante, nuit comprise.
    assert.equal(quantumOfDate(index, '2025-07-13'), tl.days[1].startQ);
    assert.equal(quantumOfDate(index, '2025-07-14'), tl.days[1].startQ);
    assert.equal(quantumOfDate(index, '2025-07-01'), Number.NEGATIVE_INFINITY);
    assert.equal(quantumOfDate(index, '2025-08-01'), Number.POSITIVE_INFINITY);
    assert.equal(quantumOfDate(index, ''), null);
});

test('bornes du planing en quanta', () => {
    const tl = timeline();
    const index = parcoursImageIndex(tl);
    const qB = statsQuantumOf(byKey(tl, 'B'));
    const qE = statsQuantumOf(byKey(tl, 'E'));
    assert.deepEqual(parcoursScheduleQuanta(index, { by: 'find', start_find: 2, end_find: 4 }), { start: qB, end: qE });
    // Apparition jamais atteinte : jamais visible ; disparition jamais
    // atteinte : pas de borne.
    assert.deepEqual(parcoursScheduleQuanta(index, { by: 'find', start_find: 9, end_find: 12 }),
        { start: Number.POSITIVE_INFINITY, end: null });
    assert.deepEqual(parcoursScheduleQuanta(index, { by: 'date', start: '2025-07-14', end: '2025-09-01' }),
        { start: tl.days[1].startQ, end: null });
    assert.deepEqual(parcoursScheduleQuanta(index, { by: 'date', start: null, end: null }), { start: null, end: null });
    assert.deepEqual(parcoursScheduleQuanta(index, null), { start: null, end: null });
});

test('verdict du planing sur la lecture', () => {
    const tl = timeline();
    const index = parcoursImageIndex(tl);
    const issue = (schedule) => parcoursScheduleIssue(parcoursScheduleQuanta(index, schedule), index.quanta);
    // Deux trouvailles du même jour : fenêtre non vide (au quantum près).
    assert.equal(issue({ by: 'find', start_find: 1, end_find: 2 }), null);
    assert.equal(issue({ by: 'find', start_find: 2, end_find: 2 }), 'empty');
    assert.equal(issue({ by: 'find', start_find: 9 }), 'after');
    assert.equal(issue({ by: 'date', start: '2025-09-01' }), 'after');
    assert.equal(issue({ by: 'date', end: '2025-07-12' }), 'before');
    assert.equal(issue({ by: 'date', end: '2025-07-01' }), 'before');
    assert.equal(issue({ by: 'date', start: '2025-07-13', end: '2025-07-14' }), 'empty');
    assert.equal(issue({ by: 'date', start: '2025-07-12', end: '2025-07-14' }), null);
    assert.equal(parcoursScheduleIssue({ start: 3, end: null }, 0), null);
});
