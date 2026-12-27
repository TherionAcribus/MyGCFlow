// Reconstruction d'un parcours (static/js/parcours_reconstruct.mjs).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    CONFIDENCE_ANCHORED,
    CONFIDENCE_GEO,
    CONFIDENCE_LOGGED,
    CONFIDENCE_MANUAL,
    KIND_BASE,
    KIND_CACHE,
    KIND_PLACE,
    REASON_BASE,
    isManualCache,
    isPlaceBacked,
    REASON_MANUAL,
    REASON_PARKING_RETURN,
    isDerivedStop,
    isParkingReturn,
    REASON_PINNED,
    LOG_ORDER_NONE,
    LOG_ORDER_REJECTED,
    LOG_ORDER_TRUSTED,
    REASON_GEO,
    REASON_INSERTED,
    REASON_INTRUDER,
    REASON_LATE_TYPE,
    REASON_LOG_ORDER,
    REASON_TIME,
    legEstimate,
    loopGroupStats,
    loopGroupsOfDay,
    minutesToTime,
    reconstructDay,
    reconstructParcours,
    timeToMinutes,
} from '../../static/js/parcours_reconstruct.mjs';

// Étapes sur une ligne est-ouest à 45° N : `x` en centaines de mètres
// (0,1 km ≈ 0,00127° de longitude).
const DEG_PER_100M = 0.1 / (111.195 * Math.cos(45 * Math.PI / 180));
const at = (x) => 5 + x * DEG_PER_100M;
const stop = (key, x, extra = {}) => ({
    key, kind: 'find', type: 'Traditional Cache', lon: at(x), lat: 45, logId: null, localTime: null, ...extra,
});
const keys = (day) => day.stops.map((s) => s.key);

test('heures : conversions', () => {
    assert.equal(timeToMinutes('10:42:30'), 642.5);
    assert.equal(timeToMinutes('25:00'), null);
    assert.equal(timeToMinutes(null), null);
    assert.equal(minutesToTime(642.5), '10:43');
    assert.equal(minutesToTime(-5), '00:00');
    assert.equal(minutesToTime(NaN), '');
});

test('trajets : à pied jusqu’à 1,5 km, en voiture au-delà', () => {
    const walk = legEstimate([5, 45], [at(10), 45]);
    assert.equal(walk.mode, 'walk');
    assert.ok(Math.abs(walk.km - 1) < 0.01);
    assert.ok(Math.abs(walk.minutes - 1 * 1.25 / 4.5 * 60) < 0.5);
    const car = legEstimate([5, 45], [at(200), 45]);
    assert.equal(car.mode, 'car');
    assert.ok(Math.abs(car.minutes - (5 + 20 * 1.3 / 50 * 60)) < 0.5);
});

test('journée vide ou étapes sans position', () => {
    const day = reconstructDay({ date: '2025-07-12', stops: [stop('GC1', 0, { lon: NaN })] });
    assert.deepEqual(day.stops, []);
    assert.equal(day.dropped, 1);
    assert.equal(day.diagnostics.logOrder, LOG_ORDER_NONE);
});

test('logs saisis dans l’ordre du passage : ordre retenu, confiance « logs »', () => {
    const day = reconstructDay({
        date: '2025-07-12',
        stops: [stop('C', 6, { logId: 3 }), stop('A', 0, { logId: 1 }), stop('D', 9, { logId: 4 }), stop('B', 3, { logId: 2 })],
    });
    assert.deepEqual(keys(day), ['A', 'B', 'C', 'D']);
    assert.equal(day.diagnostics.logOrder, LOG_ORDER_TRUSTED);
    assert.ok(day.stops.every((s) => s.confidence === CONFIDENCE_LOGGED && s.reason === REASON_LOG_ORDER));
    // Le sens vient des logs : saisis de D vers A, le parcours va de D vers A.
    const reversed = reconstructDay({
        date: '2025-07-12',
        stops: [stop('A', 0, { logId: 4 }), stop('B', 3, { logId: 3 }), stop('C', 6, { logId: 2 }), stop('D', 9, { logId: 1 })],
    });
    assert.deepEqual(keys(reversed), ['D', 'C', 'B', 'A']);
});

test('logs saisis en désordre : ordre géographique', () => {
    const day = reconstructDay({
        date: '2025-07-12',
        stops: [
            stop('A', 0, { logId: 1 }), stop('E', 12, { logId: 2 }), stop('B', 3, { logId: 3 }),
            stop('F', 15, { logId: 4 }), stop('C', 6, { logId: 5 }), stop('D', 9, { logId: 6 }),
        ],
    });
    assert.equal(day.diagnostics.logOrder, LOG_ORDER_REJECTED);
    assert.ok(day.diagnostics.logRatio > 1.3);
    const order = keys(day);
    assert.ok(order.join('') === 'ABCDEF' || order.join('') === 'FEDCBA', order.join(''));
    assert.ok(day.stops.every((s) => s.confidence === CONFIDENCE_GEO && s.reason === REASON_GEO));
});

test('virtuelle loguée après coup : remise à sa place sur le chemin', () => {
    const day = reconstructDay({
        date: '2025-07-12',
        stops: [
            stop('A', 0, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('D', 9, { logId: 3 }),
            stop('E', 12, { logId: 4 }), stop('V', 6, { logId: 9, type: 'Virtual Cache' }),
        ],
    });
    assert.deepEqual(keys(day), ['A', 'B', 'V', 'D', 'E']);
    const v = day.stops.find((s) => s.key === 'V');
    assert.equal(v.reason, REASON_LATE_TYPE);
    assert.equal(v.confidence, CONFIDENCE_GEO);
    assert.equal(day.diagnostics.lateTypes, 1);
    assert.equal(day.diagnostics.logOrder, LOG_ORDER_TRUSTED);
});

test('log tardif d’une traditionnelle : repéré comme intrus et replacé', () => {
    const day = reconstructDay({
        date: '2025-07-12',
        stops: [
            stop('B', 3, { logId: 1 }), stop('C', 6, { logId: 2 }), stop('D', 9, { logId: 3 }),
            stop('E', 12, { logId: 4 }), stop('F', 15, { logId: 5 }), stop('A', 0, { logId: 6 }),
        ],
    });
    assert.deepEqual(keys(day), ['A', 'B', 'C', 'D', 'E', 'F']);
    assert.equal(day.stops[0].reason, REASON_INTRUDER);
    assert.equal(day.diagnostics.intruders, 1);
    assert.equal(day.diagnostics.logOrder, LOG_ORDER_TRUSTED);
});

test('ancres (Labs) : ordre chronologique, caches insérées, heures calées', () => {
    const day = reconstructDay({
        date: '2025-07-12',
        stops: [
            stop('L2', 12, { kind: 'lab', type: 'Lab Cache', localTime: '11:00:00' }),
            stop('L1', 0, { kind: 'lab', type: 'Lab Cache', localTime: '10:00:00' }),
            stop('G1', 4), stop('G2', 8),
        ],
    });
    assert.deepEqual(keys(day), ['L1', 'G1', 'G2', 'L2']);
    const [l1, g1, g2, l2] = day.stops;
    assert.equal(l1.arrivalMin, 600);
    assert.equal(l2.arrivalMin, 660);
    assert.ok(l1.arrivalMin < g1.arrivalMin && g1.arrivalMin < g2.arrivalMin && g2.arrivalMin < l2.arrivalMin);
    assert.equal(l1.confidence, CONFIDENCE_ANCHORED);
    assert.equal(l1.reason, REASON_TIME);
    assert.equal(g1.reason, REASON_INSERTED);
    assert.equal(day.diagnostics.anchors, 2);
});

test('insertion entre deux ancres à 2 km : l’étape du milieu y reste (marche puis voiture, sans saut)', () => {
    // 1 km de chaque côté. Avec le coût de legForKm, marcher 2 × 1 km
    // (≈ 33 min) dépassait rouler 2 km (≈ 8 min) de plus que revenir à C
    // (≈ 17 min) : B partait en tête, à contresens.
    const day = reconstructDay({
        date: '2025-07-12',
        stops: [
            stop('A', 0, { kind: 'lab', type: 'Lab Cache', localTime: '11:00:00' }),
            stop('B', 10),
            stop('C', 20, { kind: 'lab', type: 'Lab Cache', localTime: '10:00:00' }),
        ],
    });
    assert.deepEqual(keys(day), ['C', 'B', 'A']);
});

test('sens du chemin sans veille : base de retour, ancre seule, tendance des logs', () => {
    const line = () => [stop('A', 0), stop('B', 10), stop('C', 20)];
    const finds = (day) => keys(day).filter((key) => !key.startsWith('place:'));
    // Base de retour seule : la journée finit près d'elle.
    for (const [x, expected] of [[25, ['A', 'B', 'C']], [-5, ['C', 'B', 'A']]]) {
        const day = reconstructDay({ date: '2025-07-12', stops: line() },
            { baseEnd: { key: 'place:1', lon: at(x), lat: 45, name: 'Camping' } });
        assert.deepEqual(finds(day), expected);
    }
    // Ancre seule : le sens où son heure estimée (départ à 9 h) tombe juste.
    for (const [time, expected] of [['09:05:00', ['L', 'B', 'A']], ['16:00:00', ['A', 'B', 'L']]]) {
        const day = reconstructDay({
            date: '2025-07-12',
            stops: [stop('A', 0), stop('B', 10), stop('L', 20, { kind: 'lab', type: 'Lab Cache', localTime: time })],
        });
        assert.deepEqual(keys(day), expected);
    }
    // Ordre de saisie écarté (même après retrait d'un intrus) mais plutôt à
    // rebours, de l'est vers l'ouest : le chemin part de l'est ; et
    // inversement.
    const logged = (ids) => reconstructDay({
        date: '2025-07-12',
        stops: [0, 10, 20, 30, 40].map((x, k) => stop(`S${x}`, x, { logId: ids[k] })),
    });
    let day = logged([4, 5, 2, 1, 3]);
    assert.equal(day.diagnostics.logOrder, LOG_ORDER_REJECTED);
    assert.deepEqual(keys(day), ['S40', 'S30', 'S20', 'S10', 'S0']);
    day = logged([2, 1, 4, 5, 3]);
    assert.equal(day.diagnostics.logOrder, LOG_ORDER_REJECTED);
    assert.deepEqual(keys(day), ['S0', 'S10', 'S20', 'S30', 'S40']);
});

test('ancres et logs fiables : les deux ordres sont respectés', () => {
    const day = reconstructDay({
        date: '2025-07-12',
        stops: [
            stop('A', 0, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 9, { logId: 3 }), stop('D', 12, { logId: 4 }),
            stop('L1', 1.5, { kind: 'lab', type: 'Lab Cache', localTime: '09:30' }),
            stop('L2', 10.5, { kind: 'lab', type: 'Lab Cache', localTime: '11:30' }),
        ],
    });
    assert.deepEqual(keys(day), ['A', 'L1', 'B', 'C', 'L2', 'D']);
    assert.equal(day.diagnostics.logOrder, LOG_ORDER_TRUSTED);
});

test('épingle (ajustement manuel) : prise comme ancre', () => {
    const day = reconstructDay(
        { date: '2025-07-12', stops: [stop('A', 0), stop('B', 3)] },
        { overrides: new Map([['B', { pinnedTime: '14:15' }]]) },
    );
    const b = day.stops.find((s) => s.key === 'B');
    assert.equal(b.arrivalMin, 14 * 60 + 15);
    assert.equal(b.confidence, CONFIDENCE_ANCHORED);
});

test('horaire sans ancre : départ à 9 h, durées par type, heures croissantes', () => {
    const day = reconstructDay({
        date: '2025-07-12',
        stops: [stop('A', 0, { logId: 1 }), stop('B', 3, { logId: 2, type: 'Multi-cache' }), stop('C', 6, { logId: 3 })],
    });
    const [a, b, c] = day.stops;
    assert.equal(a.arrivalMin, 540);
    assert.equal(a.visitMin, 10);
    assert.equal(b.visitMin, 40);
    const walk03 = legEstimate([a.lon, a.lat], [b.lon, b.lat]).minutes;
    assert.ok(Math.abs(b.arrivalMin - (540 + 10 + walk03)) < 1e-6);
    assert.ok(c.arrivalMin > b.arrivalMin + 40);
    assert.deepEqual(day.legs.map((l) => [l.from, l.to, l.mode]), [['A', 'B', 'walk'], ['B', 'C', 'walk']]);
    assert.equal(day.diagnostics.compressed, false);
});

test('durée de visite imposée : elle décale les étapes suivantes', () => {
    const stops = [stop('A', 0, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 })];
    const day = reconstructDay(
        { date: '2025-07-12', stops },
        { overrides: new Map([['A', { visitMin: 120 }]]) },
    );
    const [a, b] = day.stops;
    assert.equal(a.visitMin, 120);
    const walk03 = legEstimate([a.lon, a.lat], [b.lon, b.lat]).minutes;
    assert.ok(Math.abs(b.arrivalMin - (540 + 120 + walk03)) < 1e-6);
    // Bien plus tard qu'avec les 10 min estimées d'une Traditional.
    const auto = reconstructDay({ date: '2025-07-12', stops });
    assert.ok(b.arrivalMin > auto.stops[1].arrivalMin + 100);
});

test('journée trop longue : comprimée pour finir à 22 h', () => {
    const stops = Array.from({ length: 30 }, (_, i) => stop(`M${String(i).padStart(2, '0')}`, i * 3,
        { logId: i + 1, type: 'Multi-cache' }));
    const day = reconstructDay({ date: '2025-07-12', stops });
    const last = day.stops[day.stops.length - 1];
    assert.equal(day.diagnostics.compressed, true);
    assert.ok(Math.abs(last.arrivalMin + last.visitMin - 22 * 60) < 1e-6);
    assert.equal(day.stops[0].arrivalMin, 540);
});

test('parcours : jours dans l’ordre, numérotation globale, la veille oriente le lendemain', () => {
    const result = reconstructParcours({
        days: [
            // Lendemain sans logs : ordre géographique, à partir du bout le
            // plus proche de la fin de la veille (x = 20).
            { date: '2025-07-13', stops: [stop('Y', 30), stop('X', 24), stop('Z', 36)] },
            { date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 20, { logId: 2 })] },
            { date: '2025-07-14', stops: [] },
        ],
    });
    assert.deepEqual(result.days.map((d) => d.date), ['2025-07-12', '2025-07-13', '2025-07-14']);
    assert.deepEqual(result.days.map(keys), [['A', 'B'], ['X', 'Y', 'Z'], []]);
    assert.deepEqual(result.days[1].stops.map((s) => s.index), [3, 4, 5]);
    assert.equal(result.stopCount, 5);
});

// --- Ajustements manuels (lot 3) ------------------------------------------------

test('ordre manuel : les étapes classées gardent l’ordre choisi, les autres s’y insèrent', () => {
    const inputs = {
        days: [{ date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 }), stop('D', 9, { logId: 4 })] }],
        overrides: [{ key: 'C', rank: 0 }, { key: 'A', rank: 1 }],
    };
    const [day] = reconstructParcours(inputs).days;
    assert.equal(day.manual, true);
    const order = day.stops.map((s) => s.key);
    assert.ok(order.indexOf('C') < order.indexOf('A'), order.join(''));
    assert.equal(day.stops.find((s) => s.key === 'C').reason, REASON_MANUAL);
    assert.equal(day.stops.find((s) => s.key === 'C').confidence, CONFIDENCE_MANUAL);
    // Sans rang, l'ordre automatique reste en place.
    assert.equal(reconstructParcours({ days: inputs.days }).days[0].manual, false);
});

test('ordre contraire aux heures sûres : recul de l’horloge signalé', () => {
    const inputs = {
        days: [{ date: '2025-07-12', stops: [
            stop('A', 0, { localTime: '09:00' }),
            stop('B', 3, { localTime: '10:00' }),
            stop('C', 6, { localTime: '12:00' }),
        ] }],
        overrides: [{ key: 'C', rank: 0 }, { key: 'A', rank: 1 }, { key: 'B', rank: 2 }],
    };
    const [day] = reconstructParcours(inputs).days;
    assert.deepEqual(day.stops.map((s) => s.key), ['C', 'A', 'B']);
    // L'horloge affichée recule : 12 h puis 9 h.
    assert.equal(day.stops[0].arrivalMin, 12 * 60);
    assert.equal(day.stops[1].arrivalMin, 9 * 60);
    assert.equal(day.diagnostics.clockBacktrack, true);
    // Ordre compatible avec les heures sûres : pas de recul.
    const auto = reconstructParcours({ days: inputs.days }).days[0];
    assert.equal(auto.diagnostics.clockBacktrack, false);
});

test('heure épinglée : ancre exacte, raison « épinglée »', () => {
    const [day] = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 3, { logId: 2 })] }],
        overrides: [{ key: 'B', pinnedTime: '15:00' }],
    }).days;
    const b = day.stops.find((s) => s.key === 'B');
    assert.equal(b.arrivalMin, 15 * 60);
    assert.equal(b.reason, REASON_PINNED);
    assert.equal(b.confidence, CONFIDENCE_ANCHORED);
});

test('journée corrigée et exclusion', () => {
    const result = reconstructParcours({
        days: [
            { date: '2025-07-12', stops: [stop('A', 0), stop('V', 2, { type: 'Virtual Cache' })] },
            { date: '2025-07-13', stops: [stop('B', 40), stop('X', 41)] },
        ],
        overrides: [{ key: 'V', day: '2025-07-13' }, { key: 'X', excluded: true }, { key: 'Z', day: '2025-07-12' }],
    });
    const [d1, d2] = result.days;
    assert.deepEqual(d1.stops.map((s) => s.key), ['A']);
    assert.deepEqual(d2.stops.map((s) => s.key).sort(), ['B', 'V']);
    assert.equal(d2.stops.find((s) => s.key === 'V').movedFrom, '2025-07-12');
    assert.deepEqual(d2.excluded.map((s) => s.key), ['X']);
    assert.equal(result.stopCount, 3);
});

test('position posée à la main : prime, et change l’ordre géographique', () => {
    // B publiée au bout de la ligne ; sa vraie place est entre A et C.
    const days = [{ date: '2025-07-12', stops: [stop('A', 0), stop('B', 50), stop('C', 6)] }];
    const before = keys(reconstructParcours({ days }).days[0]);
    assert.notEqual(before[1], 'B', before.join(''));
    const [day] = reconstructParcours({
        days,
        overrides: [{ key: 'B', position: { lat: 45, lon: at(3) } }, { key: 'C', position: { lat: 'x', lon: 5 } }],
    }).days;
    assert.equal(keys(day)[1], 'B', keys(day).join(''));
    const b = day.stops.find((s) => s.key === 'B');
    assert.deepEqual([b.lon, b.lat, b.posSource, b.positionMoved], [at(3), 45, 'manual', true]);
    // Position invalide : ignorée.
    assert.equal(day.stops.find((s) => s.key === 'C').positionMoved, undefined);
});

test('lieu posé : une étape de plus, à son heure, non comptée', () => {
    const result = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 6, { logId: 2 })] }],
        places: [
            { id: 7, kind: KIND_PLACE, name: 'Belvédère', lat: 45, lon: stop('P', 3).lon, date: '2025-07-12', time: null,
                category: 'viewpoint', icon: null },
            { id: 8, kind: KIND_PLACE, name: 'Hors plage', lat: 45, lon: 5, date: '2025-08-01', time: null },
        ],
    });
    const [day] = result.days;
    assert.deepEqual(day.stops.map((s) => s.key), ['A', 'place:7', 'B']);
    const place = day.stops[1];
    assert.equal(place.kind, KIND_PLACE);
    assert.equal(place.index, null);
    assert.equal(place.visitMin, 30);
    // Catégorie d'affichage propagée à l'étape (icône dans la liste et sur
    // la carte) ; sans catégorie, « other ».
    assert.equal(place.category, 'viewpoint');
    assert.equal(place.icon, null);
    assert.equal(result.stopCount, 2);
    assert.deepEqual(day.stops.map((s) => s.index), [1, null, 2]);
});

test('géocache ajoutée à la main : une trouvaille comptée, portée par son lieu', () => {
    const result = reconstructParcours({
        days: [
            { date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 6, { logId: 2 })] },
            { date: '2025-07-13', stops: [] },
        ],
        places: [
            { id: 9, kind: KIND_CACHE, name: 'Oubliée', code: 'GC9', cacheType: 'Multi-cache',
                lat: 45, lon: stop('M', 3).lon, date: '2025-07-12', time: null },
            // Sans type : traditionnelle ; à son heure : épinglée.
            { id: 10, kind: KIND_CACHE, name: '', code: 'GC10', cacheType: null,
                lat: 45, lon: stop('N', 1).lon, date: '2025-07-13', time: '10:30' },
            { id: 11, kind: KIND_CACHE, name: 'Exclue', code: null, cacheType: 'Traditional Cache',
                lat: 45, lon: stop('X', 2).lon, date: '2025-07-12', time: null },
            { id: 12, kind: KIND_CACHE, name: 'Hors plage', lat: 45, lon: 5, date: '2025-08-01', time: null },
        ],
        overrides: [{ key: 'place:11', excluded: true }],
    });
    const [first, second] = result.days;
    assert.deepEqual(first.stops.map((s) => s.key), ['A', 'place:9', 'B']);
    const manual = first.stops[1];
    assert.equal(manual.kind, 'find');
    assert.equal(manual.code, 'GC9');
    assert.equal(manual.type, 'Multi-cache');
    assert.equal(manual.visitMin, 40);
    assert.ok(isManualCache(manual));
    assert.ok(isPlaceBacked(manual));
    assert.ok(!isPlaceBacked(first.stops[0]));
    assert.deepEqual(first.stops.map((s) => s.index), [1, 2, 3]);
    assert.deepEqual(first.excluded.map((s) => s.key), ['place:11']);
    const [pinned] = second.stops;
    assert.equal(pinned.type, 'Traditional Cache');
    assert.equal(pinned.reason, REASON_PINNED);
    assert.equal(minutesToTime(pinned.arrivalMin), '10:30');
    assert.equal(pinned.index, 4);
    assert.equal(result.stopCount, 4);
});

test('base : départ et retour de chaque journée, la base datée prime', () => {
    const result = reconstructParcours({
        days: [
            { date: '2025-07-12', stops: [stop('A', 10), stop('B', 20)] },
            { date: '2025-07-13', stops: [stop('C', 30)] },
            { date: '2025-07-14', stops: [] },
        ],
        places: [
            { id: 1, kind: KIND_BASE, name: 'Camping', lat: 45, lon: stop('H', 0).lon, date: null,
                category: 'custom', icon: 'ti-tent' },
            { id: 2, kind: KIND_BASE, name: 'Hôtel', lat: 45, lon: stop('H2', 40).lon, date: '2025-07-13' },
        ],
    });
    const [d1, d2, d3] = result.days;
    assert.deepEqual(d1.stops.map((s) => s.key),
        ['place:1:2025-07-12:start', 'A', 'B', 'place:1:2025-07-12:end']);
    assert.deepEqual(d2.stops.map((s) => s.key), ['place:2:2025-07-13:start', 'C', 'place:2:2025-07-13:end']);
    assert.deepEqual(d3.stops, []);
    // Départ de la base à 9 h ; la base ne compte pas, sa visite dure 0.
    assert.equal(d1.stops[0].arrivalMin, 540);
    assert.equal(d1.stops[0].visitMin, 0);
    assert.equal(d1.stops[0].reason, REASON_BASE);
    // La catégorie d'affichage suit la base sur les deux extrémités.
    assert.equal(d1.stops[0].category, 'custom');
    assert.equal(d1.stops[0].icon, 'ti-tent');
    assert.equal(d2.stops[0].category, 'other');
    assert.equal(d1.stops[1].arrivalMin > 540, true);
    assert.equal(result.stopCount, 3);
});

test('base de plage : départ et retour de chaque journée couverte, pas au-delà', () => {
    const result = reconstructParcours({
        days: [
            { date: '2025-07-12', stops: [stop('A', 10)] },
            { date: '2025-07-13', stops: [stop('B', 20)] },
            { date: '2025-07-14', stops: [stop('C', 30)] },
            { date: '2025-07-15', stops: [stop('D', 40)] },
        ],
        places: [
            { id: 1, kind: KIND_BASE, name: 'Maison', lat: 45, lon: stop('H', 0).lon, date: null },
            { id: 2, kind: KIND_BASE, name: 'Hôtel trois nuits', lat: 45, lon: stop('H2', 50).lon,
                date: '2025-07-12', endDate: '2025-07-14' },
        ],
    });
    // Du 12 au 14 : la base de plage pose ses deux extrémités, avec la date
    // de la journée dans chaque clé. Le 15, hors plage : repli inchangé sur
    // la base de toutes les journées.
    assert.deepEqual(result.days.map((day) => [day.stops[0]?.key, day.stops[day.stops.length - 1]?.key]), [
        ['place:2:2025-07-12:start', 'place:2:2025-07-12:end'],
        ['place:2:2025-07-13:start', 'place:2:2025-07-13:end'],
        ['place:2:2025-07-14:start', 'place:2:2025-07-14:end'],
        ['place:1:2025-07-15:start', 'place:1:2025-07-15:end'],
    ]);
    assert.equal(result.stopCount, 4);
});

test('bases de plage : la dernière posée gagne les journées chevauchées', () => {
    const days = [
        { date: '2025-07-12', stops: [stop('A', 10)] },
        { date: '2025-07-13', stops: [stop('B', 20)] },
    ];
    const range = { id: 1, kind: KIND_BASE, name: 'Hôtel', lat: 45, lon: stop('H', 0).lon,
        date: '2025-07-12', endDate: '2025-07-13' };
    const dated = { id: 2, kind: KIND_BASE, name: 'Refuge', lat: 46, lon: 6, date: '2025-07-13' };

    // Plage posée avant la base datée simple : le refuge gagne les deux
    // extrémités du 13, sans toucher au 12.
    const rangeFirst = reconstructParcours({ days, places: [range, dated] });
    assert.deepEqual(rangeFirst.days.map((day) => day.stops.map((s) => s.key)), [
        ['place:1:2025-07-12:start', 'A', 'place:1:2025-07-12:end'],
        ['place:2:2025-07-13:start', 'B', 'place:2:2025-07-13:end'],
    ]);

    // Mêmes bases dans l'autre sens : la plage, posée après, reprend le
    // 13 — « dernière posée gagne » plutôt qu'une priorité de type.
    const datedFirst = reconstructParcours({ days, places: [dated, range] });
    assert.deepEqual(datedFirst.days[1].stops.map((s) => s.key),
        ['place:1:2025-07-13:start', 'B', 'place:1:2025-07-13:end']);
});

test('bases de plage à rôles : chaque extrémité ne remplace que son rôle', () => {
    const result = reconstructParcours({
        days: [
            { date: '2025-07-12', stops: [stop('A', 10)] },
            { date: '2025-07-13', stops: [stop('B', 20)] },
            { date: '2025-07-14', stops: [stop('C', 30)] },
        ],
        places: [
            { id: 1, kind: KIND_BASE, name: 'Départ global', lat: 45, lon: 5, date: null, role: 'start' },
            { id: 2, kind: KIND_BASE, name: 'Retour global', lat: 45, lon: 5.1, date: null, role: 'end' },
            { id: 3, kind: KIND_BASE, name: 'Hôtel départ', lat: 45, lon: 5.2,
                date: '2025-07-12', endDate: '2025-07-13', role: 'start' },
            { id: 4, kind: KIND_BASE, name: 'Hôtel retour', lat: 45, lon: 5.3,
                date: '2025-07-13', endDate: '2025-07-14', role: 'end' },
        ],
    });
    // 12 : départ de plage, retour global ; 13 : les deux rôles de plage ;
    // 14 : départ global, retour de plage. Chaque plage n'a remplacé que
    // l'extrémité de son rôle, et seulement sur ses journées.
    assert.deepEqual(result.days.map((day) => [day.stops[0]?.key, day.stops[day.stops.length - 1]?.key]), [
        ['place:3:2025-07-12:start', 'place:2:2025-07-12:end'],
        ['place:3:2025-07-13:start', 'place:4:2025-07-13:end'],
        ['place:1:2025-07-14:start', 'place:4:2025-07-14:end'],
    ]);
});

test('parking : la boucle à pied revient à la voiture avant de la reprendre', () => {
    const parking = { id: 7, kind: KIND_PLACE, name: 'Parking du lac', lat: 45, lon: at(0), date: '2025-07-12',
        time: null, category: 'parking', icon: null };
    const days = [{ date: '2025-07-12', stops: [
        stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 }), stop('E', 100, { logId: 4 }),
    ] }];
    const [day] = reconstructParcours({ days, places: [parking] }).days;
    assert.deepEqual(keys(day), ['A', 'place:7', 'B', 'C', 'place:7:back', 'E']);
    const back = day.stops[4];
    assert.equal(isParkingReturn(back), true);
    assert.equal(isDerivedStop(back), true);
    assert.equal(isDerivedStop(day.stops[1]), false);
    assert.deepEqual([back.kind, back.returnOf, back.placeId, back.category, back.lon], [KIND_PLACE, 'place:7', 7, 'parking', at(0)]);
    assert.equal(back.reason, REASON_PARKING_RETURN);
    assert.equal(back.visitMin, 0);
    assert.equal(back.index, null);
    assert.deepEqual(day.stops.map((s) => s.index), [1, null, 2, 3, null, 4]);
    // À pied jusqu'au parking, puis en voiture depuis le parking.
    assert.deepEqual(day.legs.map((l) => `${l.from}>${l.to}:${l.mode}`), [
        'A>place:7:car', 'place:7>B:walk', 'B>C:walk', 'C>place:7:back:walk', 'place:7:back>E:car',
    ]);

    // Boucle en fin de journée : retour à la voiture quand même.
    const [last] = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 })] }],
        places: [parking],
    }).days;
    assert.deepEqual(keys(last), ['A', 'place:7', 'B', 'C', 'place:7:back']);

    // Boucle qui finit déjà au parking (dernière cache à 30 m) : pas de retour.
    const [near] = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [
            stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 0.3, { logId: 3 }), stop('E', 100, { logId: 4 }),
        ] }],
        places: [parking],
    }).days;
    assert.equal(near.stops.some(isParkingReturn), false, keys(near).join(' '));

    // Lieu d'une autre catégorie : aucun retour.
    const [view] = reconstructParcours({ days, places: [{ ...parking, category: 'viewpoint' }] }).days;
    assert.equal(view.stops.some(isParkingReturn), false);

    // Trajet imposé en voiture au milieu de la boucle : elle s'arrête là.
    const [forced] = reconstructParcours({
        days, places: [parking], overrides: [{ key: 'leg:B>C', legMode: 'car' }],
    }).days;
    assert.deepEqual(keys(forced), ['A', 'place:7', 'B', 'place:7:back', 'C', 'E']);

    // « En ligne droite » imposé sur un trajet court (dessin, pas transport) :
    // la boucle reste à pied — depuis le parking comme au milieu, et le
    // retour à la voiture est bien posé en fin de journée.
    const [straight] = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 })] }],
        places: [parking],
        overrides: [
            { key: 'place:7', rank: 0 }, { key: 'B', rank: 1 }, { key: 'C', rank: 2 },
            { key: 'leg:place:7>B', legMode: 'straight' }, { key: 'leg:B>C', legMode: 'straight' },
        ],
    }).days;
    assert.deepEqual(keys(straight), ['place:7', 'B', 'C', 'place:7:back']);
    // Le pictogramme garde la ligne droite choisie.
    assert.deepEqual(straight.legs.map((l) => l.mode), ['straight', 'straight', 'walk']);

    // Parcours à vélo : la boucle depuis le parking se fait à vélo, et le
    // retour à la voiture précède le long trajet suivant (30 km : voiture).
    const [bike] = reconstructParcours({
        parcours: { soft_mode: 'bike' },
        days: [{ date: '2025-07-12', stops: [
            stop('A', -300, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 }), stop('E', 300, { logId: 4 }),
        ] }],
        places: [parking],
    }).days;
    assert.deepEqual(bike.legs.map((l) => `${l.from}>${l.to}:${l.mode}`), [
        'A>place:7:car', 'place:7>B:bike', 'B>C:bike', 'C>place:7:back:bike', 'place:7:back>E:car',
    ]);
});

test('parcours à vélo : estimations au vélo jusqu’à bikeMaxKm, ordre et heures recalculés', () => {
    const days = [{ date: '2025-07-12', stops: [
        stop('A', 0, { logId: 1, localTime: '09:00' }), stop('B', 30, { logId: 2 }), stop('C', 80, { logId: 3 }),
    ] }];
    const [walk] = reconstructParcours({ days }).days;
    const [bike] = reconstructParcours({ days, parcours: { soft_mode: 'bike' } }).days;
    assert.deepEqual(walk.legs.map((l) => l.mode), ['car', 'car']);              // 3 km et 5 km
    assert.deepEqual(bike.legs.map((l) => l.mode), ['bike', 'bike']);
    // 3 km à vélo (15 km/h, détour 1,2) : 14 min 24 s.
    assert.equal(Math.round(bike.legs[0].minutes * 10) / 10, 14.4);
    // Option explicite : prime sur le réglage du parcours.
    const [forcedWalk] = reconstructParcours({ days, parcours: { soft_mode: 'bike' } }, { options: { softMode: 'walk' } }).days;
    assert.deepEqual(forcedWalk.legs.map((l) => l.mode), ['car', 'car']);
});

test('parking en base : retour à la voiture avant de repartir, pas de doublon au retour du soir', () => {
    const [day] = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [stop('B', 3, { logId: 1 }), stop('C', 6, { logId: 2 }), stop('E', 100, { logId: 3 })] }],
        places: [{ id: 1, kind: KIND_BASE, name: 'Parking', lat: 45, lon: at(0), date: null, category: 'parking' }],
    }).days;
    assert.deepEqual(keys(day), [
        'place:1:2025-07-12:start', 'B', 'C', 'place:1:2025-07-12:start:back', 'E', 'place:1:2025-07-12:end',
    ]);
    assert.equal(day.stops[3].kind, KIND_BASE);
    assert.equal(day.stops[3].visitMin, 0);
});

test('bases à rôles : partir d’un hôtel, dormir au camping', () => {
    const result = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [stop('A', 10), stop('B', 20)] }],
        places: [
            { id: 1, kind: KIND_BASE, name: 'Hôtel', lat: 45, lon: 5, date: null, role: 'start' },
            { id: 2, kind: KIND_BASE, name: 'Camping', lat: 46, lon: 6, date: null, role: 'end' },
        ],
    });
    const [day] = result.days;
    assert.deepEqual(day.stops.map((s) => s.key),
        ['place:1:2025-07-12:start', 'A', 'B', 'place:2:2025-07-12:end']);
    assert.equal(day.stops[0].visitMin, 0);
    assert.equal(day.stops[0].reason, REASON_BASE);
    assert.equal(day.stops[3].reason, REASON_BASE);

    // Une base datée « retour » prime sur le retour de la base globale.
    const dated = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [stop('A', 10)] }],
        places: [
            { id: 1, kind: KIND_BASE, name: 'Maison', lat: 45, lon: 5, date: null },
            { id: 2, kind: KIND_BASE, name: 'Refuge', lat: 46, lon: 6, date: '2025-07-12', role: 'end' },
        ],
    });
    assert.deepEqual(dated.days[0].stops.map((s) => s.key),
        ['place:1:2025-07-12:start', 'A', 'place:2:2025-07-12:end']);
});

test('déterministe : même entrée, même résultat', () => {
    const input = {
        days: [{
            date: '2025-07-12',
            stops: [stop('A', 0), stop('B', 5), stop('C', 2), stop('D', 2.0001), stop('E', 8, { logId: 3 }), stop('F', 1, { logId: 1 })],
        }],
    };
    assert.deepEqual(reconstructParcours(input), reconstructParcours(input));
});

test('mémoire de l’ordonnancement (orderMemo) : ordonnancement partagé, sorties identiques', () => {
    const input = () => ({
        days: [
            {
                date: '2025-07-12',
                stops: [stop('A', 0, { logId: 1, localTime: '09:00' }), stop('B', 5, { logId: 2 }),
                    stop('C', 2, { logId: 3 }), stop('D', 8, { logId: 4 })],
            },
            {
                date: '2025-07-13',
                stops: [stop('E', 10, { logId: 5 }), stop('F', 15, { logId: 6 }), stop('G', 12, { logId: 7 })],
            },
        ],
    });
    const hints = new Map([['B>D', { minutes: 15, km: 3, mode: 'car' }]]);
    // Séquence d'un rebuild : sans indices puis avec, mémoire partagée.
    const memo = new Map();
    const passe1 = reconstructParcours(input(), { orderMemo: memo });
    const passe2 = reconstructParcours(input(), { orderMemo: memo, legHints: hints });
    // Chaque passe est identique à une reconstruction indépendante sans mémoire.
    assert.deepEqual(passe1, reconstructParcours(input()));
    assert.deepEqual(passe2, reconstructParcours(input(), { legHints: hints }));
    // L'ordonnancement a été réutilisé : la mémoire porte une entrée par journée.
    assert.equal(memo.size, 2);
});

test('mémoire de l’ordonnancement : les indices de trajet gardent leur effet malgré un ordonnancement réutilisé', () => {
    // Cas limite du parking : la boucle se referme avant le premier trajet
    // « dur » — un indice qui rend ce trajet doux déplace le retour à la
    // voiture alors même que l'ordonnancement (sans les retours) est mémoïsé.
    const parking = { id: 7, kind: KIND_PLACE, name: 'Parking du lac', lat: 45, lon: at(0), date: '2025-07-12',
        time: null, category: 'parking', icon: null };
    const input = () => ({
        days: [{ date: '2025-07-12', stops: [
            stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 }), stop('E', 100, { logId: 4 }),
        ] }],
        places: [parking],
    });
    const hints = new Map([['C>E', { minutes: 130, km: 9.4, mode: 'walk' }]]);
    const memo = new Map();
    const [sansIndices] = reconstructParcours(input(), { orderMemo: memo }).days;
    assert.deepEqual(keys(sansIndices), ['A', 'place:7', 'B', 'C', 'place:7:back', 'E']);
    // L'indice rend le trajet C>E « à pied » : la boucle ne se referme plus avant E.
    const [avecIndices] = reconstructParcours(input(), { orderMemo: memo, legHints: hints }).days;
    assert.deepEqual(keys(avecIndices), ['A', 'place:7', 'B', 'C', 'E', 'place:7:back']);
    // Identique à la reconstruction indépendante avec les mêmes indices.
    assert.deepEqual(avecIndices, reconstructParcours(input(), { legHints: hints }).days[0]);
});

test('mémoire de l’ordonnancement : ancres et fin de la veille entrent dans la clé', () => {
    // La même mémoire ne doit pas servir une journée dont l'ancrage ou la fin
    // de la veille a changé (passe avec traces GPS, journées chaînées).
    const input = (timeB) => ({
        days: [
            { date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 5, { logId: 2, localTime: timeB })] },
            { date: '2025-07-13', stops: [stop('C', 6, { logId: 3 }), stop('D', 9, { logId: 4 })] },
        ],
    });
    const memo = new Map();
    const matin = reconstructParcours(input('09:30'), { orderMemo: memo });
    const size1 = memo.size;
    const soir = reconstructParcours(input('21:30'), { orderMemo: memo });
    // L'ancre de la première journée a changé : nouvelle entrée, pas de recyclage.
    assert.ok(memo.size > size1);
    assert.deepEqual(soir, reconstructParcours(input('21:30')));
    assert.deepEqual(matin, reconstructParcours(input('09:30')));
});

test('mémoire de l’ordonnancement : réglages et périmètre entrent dans la clé', () => {
    const input = () => ({
        days: [{ date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 30, { logId: 2 }), stop('C', 80, { logId: 3 })] }],
    });
    const memo = new Map();
    const walk = reconstructParcours(input(), { orderMemo: memo, options: { softMode: 'walk' } }).days[0];
    const bike = reconstructParcours(input(), { orderMemo: memo, options: { softMode: 'bike' } }).days[0];
    assert.deepEqual(walk.legs.map((l) => l.mode), ['car', 'car']);
    assert.deepEqual(bike.legs.map((l) => l.mode), ['bike', 'bike']);
    assert.deepEqual(bike, reconstructParcours(input(), { options: { softMode: 'bike' } }).days[0]);
});

// --- Boucles explicites de parkings (lot « boucles parking ») -------------------

test('boucle explicite : le bloc [parking, …membres] est rassemblé, parking en tête, quels que soient les rangs', () => {
    // Parking loin à l'est (x = 50) : l'ordre automatique le place entre C
    // et E ; la boucle le ramène en tête de ses membres, rassemblés.
    const parking = {
        id: 7, kind: KIND_PLACE, name: 'Parking', lat: 45, lon: at(50), date: '2025-07-12',
        time: null, category: 'parking', icon: null, loop: { keys: ['B', 'C'], back: true, mode: 'walk' },
    };
    const days = [{ date: '2025-07-12', stops: [
        stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 }), stop('E', 100, { logId: 4 }),
    ] }];
    const [day] = reconstructParcours({ days, places: [parking] }).days;
    assert.deepEqual(keys(day), ['A', 'place:7', 'B', 'C', 'place:7:back', 'E']);
    // Le rang manuel ne casse pas le bloc non plus (l'association prime).
    const [ranked] = reconstructParcours({
        days, places: [parking],
        overrides: [{ key: 'place:7', rank: 0 }, { key: 'E', rank: 1 }, { key: 'B', rank: 2 }, { key: 'C', rank: 3 }, { key: 'A', rank: 4 }],
    }).days;
    const order = keys(ranked);
    assert.ok(order.indexOf('place:7') === order.indexOf('B') - 1 && order.indexOf('C') === order.indexOf('B') + 1, order.join(' '));
    // L'étape parking porte la boucle, le retour dérivé non.
    assert.deepEqual(ranked.stops.find((s) => s.key === 'place:7').loop, { keys: ['B', 'C'], back: true, mode: 'walk' });
    assert.equal(ranked.stops.find((s) => isParkingReturn(s))?.loop, undefined);
});

test('boucle explicite : fermeture après le dernier membre malgré de longs trajets intérieurs', () => {
    // Même géographie qu'au-dessus : parking à 5 km de ses membres — les
    // trajets intérieurs sont longs (voiture à la distance), la boucle se
    // ferme quand même après C, jamais avant. Sans boucle déclarée, aucun
    // retour n'est inséré (la boucle automatique se referme aussitôt, sur
    // place).
    const base = {
        id: 7, kind: KIND_PLACE, name: 'Parking', lat: 45, lon: at(50), date: '2025-07-12',
        time: null, category: 'parking', icon: null,
    };
    const days = [{ date: '2025-07-12', stops: [
        stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 }), stop('E', 100, { logId: 4 }),
    ] }];
    const [loop] = reconstructParcours({ days, places: [{ ...base, loop: { keys: ['B', 'C'], back: true, mode: 'walk' } }] }).days;
    assert.deepEqual(keys(loop), ['A', 'place:7', 'B', 'C', 'place:7:back', 'E']);
    // Trajets intérieurs au mode de la boucle (à pied malgré les kilomètres),
    // sortie du retour en voiture quelle que soit la distance.
    assert.deepEqual(loop.legs.map((l) => `${l.from}>${l.to}:${l.mode}`), [
        'A>place:7:car', 'place:7>B:walk', 'B>C:walk', 'C>place:7:back:walk', 'place:7:back>E:car',
    ]);
    const [auto] = reconstructParcours({ days, places: [base] }).days;
    assert.equal(auto.stops.some(isParkingReturn), false, keys(auto).join(' '));
});

test('boucle explicite : pas de retour avant le dernier membre, même proche du parking', () => {
    // B est à 30 m du parking : une fermeture là n'insérerait rien — mais la
    // boucle n'est de toute façon pas finie avant C, le dernier membre.
    const parking = {
        id: 7, kind: KIND_PLACE, name: 'Parking', lat: 45, lon: at(0), date: '2025-07-12',
        time: null, category: 'parking', icon: null, loop: { keys: ['B', 'C'], back: true, mode: 'walk' },
    };
    const days = [{ date: '2025-07-12', stops: [
        stop('A', -100, { logId: 1 }), stop('B', 0.3, { logId: 2 }), stop('C', 6, { logId: 3 }),
    ] }];
    const [day] = reconstructParcours({ days, places: [parking] }).days;
    const order = keys(day);
    assert.deepEqual(order, ['A', 'place:7', 'B', 'C', 'place:7:back']);
    assert.equal(order.indexOf('place:7:back'), order.indexOf('C') + 1);
});

test('boucle explicite sans retour (back: false) : aucun retour inséré, le bloc tient', () => {
    const parking = {
        id: 7, kind: KIND_PLACE, name: 'Parking', lat: 45, lon: at(50), date: '2025-07-12',
        time: null, category: 'parking', icon: null, loop: { keys: ['B', 'C'], back: false, mode: 'bike' },
    };
    const days = [{ date: '2025-07-12', stops: [
        stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 }), stop('E', 100, { logId: 4 }),
    ] }];
    const [day] = reconstructParcours({ days, places: [parking] }).days;
    assert.deepEqual(keys(day), ['A', 'place:7', 'B', 'C', 'E']);
    assert.equal(day.stops.some(isParkingReturn), false);
    // Mode vélo de la boucle : trajets intérieurs à vélo, sortie au mode de
    // la distance (pas de retour au parking, la règle voiture ne joue pas).
    assert.deepEqual(day.legs.map((l) => `${l.from}>${l.to}:${l.mode}`), [
        'A>place:7:car', 'place:7>B:bike', 'B>C:bike', 'C>E:car',
    ]);
});

test('boucle explicite : la sortie du retour au parking est en voiture même à 300 m', () => {
    const parking = {
        id: 7, kind: KIND_PLACE, name: 'Parking', lat: 45, lon: at(0), date: '2025-07-12',
        time: null, category: 'parking', icon: null, loop: { keys: ['B'], back: true, mode: 'walk' },
    };
    const days = [{ date: '2025-07-12', stops: [
        stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('E', 3.3, { logId: 3 }),
    ] }];
    const [day] = reconstructParcours({ days, places: [parking] }).days;
    assert.deepEqual(keys(day), ['A', 'place:7', 'B', 'place:7:back', 'E']);
    const exit = day.legs.find((l) => l.from === 'place:7:back');
    // 330 m : à pied à la distance — en voiture, la voiture est stationnée là.
    assert.equal(exit.mode, 'car');
    // Un mode imposé sur ce trajet reste prioritaire.
    const [forced] = reconstructParcours({
        days, places: [parking], overrides: [{ key: 'leg:place:7:back>E', legMode: 'walk' }],
    }).days;
    assert.equal(forced.legs.find((l) => l.from === 'place:7:back').mode, 'walk');
});

test('boucle explicite : mode intérieur ignoré hors boucle, indice d’itinéraire prioritaire', () => {
    const parking = {
        id: 7, kind: KIND_PLACE, name: 'Parking', lat: 45, lon: at(0), date: '2025-07-12',
        time: null, category: 'parking', icon: null, loop: { keys: ['B', 'C'], back: true, mode: 'bike' },
    };
    const days = [{ date: '2025-07-12', stops: [
        stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 }), stop('E', 30, { logId: 4 }),
    ] }];
    const [day] = reconstructParcours({ days, places: [parking] }).days;
    // Intérieur à vélo, arrivée au parking en voiture (150 m marche ? non :
    // le trajet A>place:7 n'est pas intérieur — distance 10 km : voiture).
    assert.deepEqual(day.legs.map((l) => `${l.from}>${l.to}:${l.mode}`), [
        'A>place:7:car', 'place:7>B:bike', 'B>C:bike', 'C>place:7:back:bike', 'place:7:back>E:car',
    ]);
    // Itinéraire calculé sur un trajet intérieur : il prime sur le mode de
    // la boucle.
    const hints = new Map([['B>C', { minutes: 12, km: 0.5, mode: 'car' }]]);
    const [hinted] = reconstructParcours({ days, places: [parking] }, { legHints: hints }).days;
    assert.equal(hinted.legs.find((l) => l.from === 'B' && l.to === 'C').mode, 'car');
});

test('boucle explicite : elle prime sur une boucle automatique ouverte juste avant elle', () => {
    const simple = {
        id: 6, kind: KIND_PLACE, name: 'Ancien parking', lat: 45, lon: at(-1), date: '2025-07-12',
        time: null, category: 'parking', icon: null,
    };
    const explicit = {
        id: 7, kind: KIND_PLACE, name: 'Parking associé', lat: 45, lon: at(0), date: '2025-07-12',
        time: null, category: 'parking', icon: null,
        loop: { keys: ['B', 'C'], back: true, mode: 'walk' },
    };
    const days = [{ date: '2025-07-12', stops: [stop('B', 3, { logId: 1 }), stop('C', 6, { logId: 2 }), stop('E', 100, { logId: 3 })] }];
    // Rangs imposés : le simple parking précède immédiatement le parking
    // associé. Sans priorité de la boucle déclarée, la boucle automatique du
    // premier absorbait le bloc et insérait `<ancien>:back` après C.
    const overrides = [
        { key: 'place:6', rank: 0 }, { key: 'place:7', rank: 1 }, { key: 'B', rank: 2 },
        { key: 'C', rank: 3 }, { key: 'E', rank: 4 },
    ];
    const [day] = reconstructParcours({ days, places: [simple, explicit], overrides }).days;
    assert.deepEqual(keys(day), ['place:6', 'place:7', 'B', 'C', 'place:7:back', 'E']);
});

// --- Groupes visuels des boucles (liste des étapes) ---------------------------

const parkingPlace = (loop = null) => ({
    id: 7, kind: KIND_PLACE, name: 'Parking', lat: 45, lon: at(0), date: '2025-07-12',
    time: null, category: 'parking', icon: null, ...(loop ? { loop } : {}),
});
const loopInput = (loop = null, overrides = []) => ({
    days: [{ date: '2025-07-12', stops: [
        stop('A', -100, { logId: 1 }), stop('B', 3, { logId: 2 }), stop('C', 6, { logId: 3 }), stop('E', 100, { logId: 4 }),
    ] }],
    places: [parkingPlace(loop)],
    overrides,
});

test('loopGroupsOfDay : boucle explicite avec retour, statistiques des trajets intérieurs', () => {
    const [day] = reconstructParcours(loopInput({ keys: ['B', 'C'], back: true, mode: 'bike' })).days;
    assert.deepEqual(keys(day), ['A', 'place:7', 'B', 'C', 'place:7:back', 'E']);
    const groups = loopGroupsOfDay(day);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0], {
        parkingKey: 'place:7', returnKey: 'place:7:back', keys: ['B', 'C'],
        startIndex: 1, endIndex: 4, mode: 'bike', back: true, explicit: true,
    });
    const stats = loopGroupStats(day, groups[0]);
    assert.equal(stats.count, 2);
    const inner = day.legs.slice(1, 4); // parking → B, B → C, C → retour
    assert.ok(Math.abs(stats.km - inner.reduce((sum, leg) => sum + leg.km, 0)) < 1e-9);
    assert.ok(Math.abs(stats.minutes - inner.reduce((sum, leg) => sum + leg.minutes, 0)) < 1e-9);
});

test('loopGroupsOfDay : boucle explicite sans retour (back: false)', () => {
    const [day] = reconstructParcours(loopInput({ keys: ['B', 'C'], back: false, mode: 'bike' })).days;
    assert.deepEqual(keys(day), ['A', 'place:7', 'B', 'C', 'E']);
    const groups = loopGroupsOfDay(day);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0], {
        parkingKey: 'place:7', returnKey: null, keys: ['B', 'C'],
        startIndex: 1, endIndex: 3, mode: 'bike', back: false, explicit: true,
    });
});

test('loopGroupsOfDay : boucle automatique héritée groupée comme une explicite', () => {
    const [day] = reconstructParcours(loopInput()).days;
    assert.deepEqual(keys(day), ['A', 'place:7', 'B', 'C', 'place:7:back', 'E']);
    const groups = loopGroupsOfDay(day);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0], {
        parkingKey: 'place:7', returnKey: 'place:7:back', keys: ['B', 'C'],
        startIndex: 1, endIndex: 4, mode: 'walk', back: true, explicit: false,
    });
});

test('loopGroupsOfDay : parking de passage sans membre, membres exclus ou absents', () => {
    // Sans boucle déclarée ni étape membre avant le trajet en voiture : pas
    // de retour, donc rien à regrouper visuellement.
    const [passage] = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [stop('E', 100, { logId: 1 })] }],
        places: [parkingPlace()],
    }).days;
    assert.deepEqual(loopGroupsOfDay(passage), []);

    // C exclue : elle ne compte plus parmi les membres présentes ; X absente
    // n'ouvre rien non plus. B seule suffit à constituer le groupe.
    const [day] = reconstructParcours(loopInput(
        { keys: ['X', 'B', 'C'], back: true, mode: 'walk' },
        [{ key: 'C', excluded: true }],
    )).days;
    const groups = loopGroupsOfDay(day);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].keys, ['B']);

    // Toutes les membres déclarées sont absentes ou exclues : pas de groupe.
    const [empty] = reconstructParcours(loopInput(
        { keys: ['X', 'C'], back: true, mode: 'walk' },
        [{ key: 'C', excluded: true }],
    )).days;
    assert.deepEqual(loopGroupsOfDay(empty), []);
});
