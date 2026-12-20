// Survol 3D : chronologie du Parcours vue comme source de la caméra et comme
// trait unique (static/js/survol3d_route.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildParcoursTimeline } from '../../static/js/parcours_timeline.mjs';
import { reconstructParcours } from '../../static/js/parcours_scene.mjs';
import { cameraMotion, createFollowCamera } from '../../static/js/survol3d_camera.mjs';
import {
    allStopsInFrance, elevationQuery, elevationTable, stopMarkers, timelineSource, timelineTrail, trailProgressAt,
} from '../../static/js/survol3d_route.mjs';

const LON_PER_KM = 1 / (111.195 * Math.cos(45 * Math.PI / 180));
const stop = (key, km, extra = {}) => ({
    key, kind: 'find', type: 'Traditional Cache', lon: 5 + km * LON_PER_KM, lat: 45, logId: null, localTime: null, ...extra,
});
const INPUTS = {
    days: [
        { date: '2025-07-12', stops: [stop('A', 0, { logId: 1 }), stop('B', 0.5, { logId: 2 }), stop('C', 1, { logId: 3 })] },
        { date: '2025-07-13', stops: [stop('D', 21, { logId: 4 }), stop('E', 22, { logId: 5 })] },
    ],
};

function scene() {
    const { result, legPaths } = reconstructParcours(INPUTS);
    // Un vrai chemin sur B>C (trace GPS ou itinéraire) : trois points.
    const b = INPUTS.days[0].stops[1];
    const c = INPUTS.days[0].stops[2];
    const paths = new Map(legPaths);
    paths.set('B>C', [[b.lon, b.lat], [b.lon + 0.002, b.lat + 0.002], [c.lon, c.lat]]);
    return buildParcoursTimeline(result.ordered, { legPaths: paths });
}

test('trait : chemins bout à bout, progression de 0 à 1 et croissante', () => {
    const timeline = scene();
    const trail = timelineTrail(timeline);
    assert.equal(trail.legStart.length, timeline.legs.length);
    // A, B, point du chemin B>C, C, D, E.
    assert.equal(trail.points.length, 6);
    let prev = -1;
    for (let q = 0; q <= timeline.quanta; q += 0.5) {
        const p = trailProgressAt(trail, timeline, q);
        assert.ok(p >= prev - 1e-9, `q=${q} : ${p} < ${prev}`);
        prev = p;
    }
    assert.equal(trailProgressAt(trail, timeline, 0), 0);
    assert.equal(trailProgressAt(trail, timeline, timeline.quanta), 1);
    // Arrêté à C : au bout du trajet B>C (le point du chemin est passé).
    const c = timeline.stops.findIndex((s) => s.key === 'C');
    const atC = trailProgressAt(trail, timeline, timeline.stops[c].q + 0.1);
    assert.ok(Math.abs(atC - trail.merc[3] / trail.total) < 1e-9, `${atC}`);
});

test('marqueurs des étapes : la clé du parcours est portée, pour le clic sur la carte', () => {
    const timeline = scene();
    const { result } = reconstructParcours(INPUTS);
    const markers = stopMarkers(timeline, result.ordered, {});
    assert.equal(markers.length, timeline.stops.length);
    for (let i = 0; i < markers.length; i++) {
        assert.equal(markers[i].key, timeline.stops[i].key, `marqueur ${i}`);
    }
});

test('source : durée au rythme de la page, tête sur les étapes, intro jusqu\'à la première', () => {
    const timeline = scene();
    const source = timelineSource(timeline, { msPerQuantum: 50 });
    assert.ok(Math.abs(source.duration - timeline.quanta * 0.05) < 1e-9);
    assert.ok(Math.abs(source.introEnd - timeline.stops[0].q * 0.05) < 1e-9);
    for (const s of timeline.stops) {
        const head = source.sample(s.q * 0.05 + 1e-6);
        assert.ok(Math.abs(head.lon - s.lon) < 1e-9 && Math.abs(head.lat - s.lat) < 1e-9, s.key);
    }
});

test('altitudes : étapes et chemins, trous comblés, interpolées sous la tête', () => {
    const timeline = scene();
    const query = elevationQuery(timeline);
    // 5 étapes + 1 point par trajet droit (4) + 2 pour B>C (3 points).
    assert.equal(query.length, 5 + 3 + 2);
    const values = query.map((_, i) => (i === 0 ? null : 1000));
    const table = elevationTable(timeline, values);
    assert.equal(table.stops[0], 1000);
    assert.equal(table.legs.length, timeline.legs.length);
    const source = timelineSource(timeline, { elevations: table });
    for (let t = 0; t < source.duration; t += 0.37) assert.equal(source.sample(t).elev, 1000);
});

test('caméra sur la chronologie : pose déterministe, glissement et rotation bornés', () => {
    const timeline = scene();
    const source = timelineSource(timeline, { msPerQuantum: 100 });
    const camera = createFollowCamera(source, { viewPx: 1200 });
    const t = source.duration * 0.6;
    assert.deepEqual(camera.pose(t), camera.pose(t));
    const m = cameraMotion(source, {}, null, { viewPx: 1200 });
    assert.ok(m.turn.max <= 6.5, `rotation ${m.turn.max}`);
    assert.ok(m.pan.p95 < 0.5, `glissement ${m.pan.p95}`);
});

test('fond automatique : en France si toutes les étapes de pays connu y sont', () => {
    const find = (country) => ({ kind: 'find', country });
    // Un Lab sans pays (éloigné de toute cache) ne fait pas tomber le
    // verdict ; les caches étrangères portent leur pays, elles le font
    // tomber. Lieux et bases ne comptent pas.
    assert.equal(allStopsInFrance([find('France'), { kind: 'lab', country: null }, find('France')]), true);
    assert.equal(allStopsInFrance([find('France'), { kind: 'lab' }, find('France')]), true);
    assert.equal(allStopsInFrance([{ kind: 'place', country: 'Italie' }, { kind: 'base' }, find('France')]), true);
    assert.equal(allStopsInFrance([find('France'), find('Belgium')]), false);
    assert.equal(allStopsInFrance([find('France'), { kind: 'lab', country: 'Belgium' }]), false);
    // Aucun pays connu (Labs éloignés de toute cache) ou aucune étape : le
    // verdict ne peut pas être rendu, Stadia sert de repli.
    assert.equal(allStopsInFrance([{ kind: 'lab', country: null }]), false);
    assert.equal(allStopsInFrance([find('')]), false);
    assert.equal(allStopsInFrance([]), false);
    assert.equal(allStopsInFrance(null), false);
});
