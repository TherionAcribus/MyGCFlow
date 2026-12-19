// Prototype du survol 3D : géométrie, minutage, caméra (static/js/proto3d_path.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    angleDelta, bearingDeg, buildRoute, buildSchedule, cameraMotion, createFollowCamera, elevationAtKm, frameStats,
    buildCameraTrack, cameraDistanceM, gaussianSmooth, headingAtKm, pitchCeiling, terrainProbe, keyPoses, lightingAt, lineProgressAtKm, pathUntilKm, pointAtKm, routeSource, setRouteElevations, stateAt, targetZoom, viewWidthKm,
} from '../../static/js/proto3d_path.mjs';

const stop = (key, lon, lat, extra = {}) => ({ key, kind: 'find', name: key, lon, lat, arrivalMin: null, visitMin: 0, ...extra });

// Deux journées : A → B → C (vers l'est), puis D → E (vers le nord).
const ORDERED = {
    days: [
        { date: '2025-07-12', stops: [stop('A', 6.0, 45.9, { arrivalMin: 540 }), stop('B', 6.01, 45.9, { arrivalMin: 560, visitMin: 10 }), stop('C', 6.02, 45.9, { arrivalMin: 600 })] },
        { date: '2025-07-13', stops: [stop('base', 6.02, 45.9, { kind: 'base' }), stop('D', 6.02, 45.91), stop('E', 6.02, 45.92)] },
    ],
};

test('buildRoute : polyligne continue, étapes numérotées et situées', () => {
    const route = buildRoute(ORDERED);
    assert.equal(route.stops.length, 6);
    assert.deepEqual(route.stops.map((s) => s.n), [1, 2, 3, null, 4, 5]);
    // La base au même endroit que C n'ajoute pas de point.
    assert.equal(route.points.length, 5);
    assert.ok(route.totalKm > 3 && route.totalKm < 4, `${route.totalKm}`);
    assert.equal(route.stops[3].km, route.stops[2].km);
    assert.equal(route.days.length, 2);
});

test('buildRoute : chemin de trajet (trace) utilisé, et journée seule numérotée dans le parcours', () => {
    const legPaths = new Map([['A>B', [[6.0, 45.9], [6.005, 45.905], [6.01, 45.9]]]]);
    const route = buildRoute(ORDERED, legPaths);
    assert.equal(route.points.length, 6);
    const day2 = buildRoute(ORDERED, legPaths, { dayIndex: 1 });
    assert.deepEqual(day2.stops.map((s) => s.n), [null, 4, 5]);
    assert.equal(day2.stops[0].km, 0);
});

test('pointAtKm / pathUntilKm / headingAtKm', () => {
    const route = buildRoute(ORDERED);
    assert.deepEqual(pointAtKm(route, 0), [6.0, 45.9]);
    assert.deepEqual(pointAtKm(route, 1e6), [6.02, 45.92]);
    const mid = pointAtKm(route, route.stops[1].km / 2);
    assert.ok(Math.abs(mid[0] - 6.005) < 1e-6);
    assert.equal(pathUntilKm(route, route.stops[1].km / 2).length, 2);
    assert.ok(Math.abs(headingAtKm(route, 0.1) - 90) < 1, 'vers l\'est');
    assert.ok(headingAtKm(route, route.totalKm - 0.01) < 1 || headingAtKm(route, route.totalKm - 0.01) > 359, 'vers le nord');
});

test('lineProgressAtKm : 0 au départ, 1 à l\'arrivée, croissant, proche de la part des km', () => {
    const route = buildRoute(ORDERED);
    assert.equal(lineProgressAtKm(route, 0), 0);
    assert.equal(lineProgressAtKm(route, route.totalKm), 1);
    let prev = 0;
    for (let k = 0; k <= 40; k++) {
        const p = lineProgressAtKm(route, (k / 40) * route.totalKm);
        assert.ok(p >= prev - 1e-12);
        prev = p;
    }
    // Lignes est-ouest puis nord-sud à la même latitude : Mercator étire le
    // nord-sud de 1/cos(lat), la part n'est donc pas exactement celle des km.
    const atC = lineProgressAtKm(route, route.stops[2].km);
    assert.ok(atC > 0.35 && atC < route.stops[2].km / route.totalKm + 0.01, `${atC}`);
});

test('bearingDeg et angleDelta', () => {
    assert.ok(Math.abs(bearingDeg([0, 0], [0, 1])) < 1e-9);
    assert.ok(Math.abs(bearingDeg([0, 0], [1, 0]) - 90) < 1e-6);
    assert.equal(angleDelta(350, 10), 20);
    assert.equal(angleDelta(10, 350), -20);
    assert.equal(angleDelta(0, 180), 180);
});

test('buildSchedule : durée totale tenue, phases contiguës, arrêts sur les seules étapes comptées', () => {
    const route = buildRoute(ORDERED);
    const schedule = buildSchedule(route, { durationS: 30 });
    assert.ok(Math.abs(schedule.duration - 30) < 1e-9, `${schedule.duration}`);
    for (let i = 1; i < schedule.phases.length; i++) {
        assert.ok(Math.abs(schedule.phases[i].t0 - schedule.phases[i - 1].t1) < 1e-9);
    }
    const dwells = schedule.phases.filter((p) => p.type === 'dwell').map((p) => p.stop);
    assert.deepEqual(dwells, [0, 1, 2, 4, 5]);
});

test('stateAt : la tête avance, les étapes sont atteintes dans l\'ordre, l\'heure interpolée', () => {
    const route = buildRoute(ORDERED);
    const schedule = buildSchedule(route, { durationS: 30 });
    assert.equal(stateAt(route, schedule, 0).phase, 'intro');
    assert.equal(stateAt(route, schedule, 0).reached, -1);
    let last = -1;
    let km = 0;
    for (let t = 0; t <= 30; t += 0.25) {
        const s = stateAt(route, schedule, t);
        assert.ok(s.reached >= last);
        assert.ok(s.km >= km - 1e-12);
        last = s.reached;
        km = s.km;
    }
    assert.equal(last, 5);
    assert.ok(stateAt(route, schedule, 30).done);
    const move = schedule.phases.find((p) => p.type === 'move' && p.stop === 1);
    const clock = stateAt(route, schedule, (move.t0 + move.t1) / 2).clockMin;
    assert.ok(clock > 570 && clock < 600, `${clock}`);
    // La base, au même endroit que C, est atteinte avec elle.
    const dwellC = schedule.phases.find((p) => p.type === 'dwell' && p.stop === 2);
    assert.equal(stateAt(route, schedule, dwellC.t0 + 0.01).reached, 3);
});

test('caméra : intro de la vue d\'ensemble vers la première étape, cap qui suit la route', () => {
    const route = buildRoute(ORDERED);
    const schedule = buildSchedule(route, { durationS: 30 });
    const camera = createFollowCamera(routeSource(route, schedule), { autoZoom: false, zoom: 15, pitch: 60 });
    const overview = { center: [6.01, 45.91], zoom: 12, pitch: 30, bearing: 0 };
    const start = camera.pose(stateAt(route, schedule, 0), 0, overview);
    assert.deepEqual(start.center, overview.center);
    const end = camera.pose(stateAt(route, schedule, 3), 1 / 30, overview);
    assert.equal(end.zoom, 15);
    // Centre lissé : tout près de la première étape, sans y être cloué.
    assert.ok(Math.abs(end.center[0] - 6.0) < 1e-3 && Math.abs(end.center[1] - 45.9) < 1e-3, `${end.center}`);
    // Pendant le premier trajet (vers l'est), le cap est à l'est.
    const move = schedule.phases.find((p) => p.type === 'move');
    const pose = camera.pose(stateAt(route, schedule, (move.t0 + move.t1) / 2), 1 / 30, overview);
    assert.ok(Math.abs(angleDelta(pose.bearing, 90)) < 10, `${pose.bearing}`);
});

test('caméra : pose fonction du seul instant (lecture, saut et capture identiques)', () => {
    const route = buildRoute(ORDERED);
    const schedule = buildSchedule(route, { durationS: 30 });
    const camera = createFollowCamera(routeSource(route, schedule));
    const t = 17.3;
    const direct = camera.pose(stateAt(route, schedule, t), 0);
    for (let x = 0; x < t; x += 1 / 60) camera.pose(stateAt(route, schedule, x), 1 / 60);
    assert.deepEqual(camera.pose(stateAt(route, schedule, t), 1 / 60), direct);
});

test('caméra : glisse sans s\'arrêter à chaque étape, rotation bornée, tête près du centre', () => {
    // Une vingtaine de caches en zigzag : l'ancienne caméra s'arrêtait à
    // chacune et pivotait à chaque crochet.
    const stops = [];
    for (let i = 0; i < 20; i++) stops.push(stop(`S${i}`, 6 + i * 0.004, 45.9 + (i % 2) * 0.003));
    const route = buildRoute({ days: [{ date: '2025-07-12', stops }] });
    const schedule = buildSchedule(route, { durationS: 30 });
    const dwells = schedule.phases.filter((p) => p.type === 'dwell').length;
    const m = cameraMotion(routeSource(route, schedule), {}, null, { viewPx: 1200 });
    assert.ok(m.stops <= 2, `${m.stops} arrêts pour ${dwells} étapes`);
    assert.ok(m.turn.max <= 6.5, `rotation ${m.turn.max} °/s`);
    assert.ok(m.headOffset.max < 0.3, `tête à ${m.headOffset.max} vue du centre`);
    // Nord en haut : aucune rotation.
    const north = cameraMotion(routeSource(route, schedule), { orientation: 'north' }, null, { viewPx: 1200 });
    assert.equal(north.turns, 0);
});

test('caméra : zoom automatique, plus haut sur un long trajet rapide, jamais plus près que la base', () => {
    const route = buildRoute({ days: [{ date: '2025-07-12', stops: [stop('A', 6, 45.9), stop('B', 6.003, 45.9), stop('C', 6.6, 45.9), stop('D', 6.603, 45.9)] }] });
    const schedule = buildSchedule(route, { durationS: 30 });
    const camera = createFollowCamera(routeSource(route, schedule), { zoom: 15.5 });
    const long = schedule.phases.find((p) => p.type === 'move' && p.stop === 1);
    const short = schedule.phases.find((p) => p.type === 'move' && p.stop === 0);
    const zLong = camera.pose(stateAt(route, schedule, (long.t0 + long.t1) / 2), 0).zoom;
    const zShort = camera.pose(stateAt(route, schedule, (short.t0 + short.t1) / 2), 0).zoom;
    assert.ok(zLong < zShort - 1, `${zLong} vs ${zShort}`);
    for (let t = 0; t <= schedule.duration; t += 0.5) assert.ok(camera.pose(stateAt(route, schedule, t), 0).zoom <= 15.5 + 1e-9);
    const m = cameraMotion(routeSource(route, schedule), { zoom: 15.5 }, null, { viewPx: 1200 });
    assert.ok(m.pan.p95 < 0.3, `glissement ${m.pan.p95} vue/s`);
});

test('gaussianSmooth : constante conservée, pic étalé', () => {
    assert.deepEqual(gaussianSmooth([2, 2, 2, 2], 3), [2, 2, 2, 2]);
    const spike = gaussianSmooth([0, 0, 0, 10, 0, 0, 0], 1);
    assert.ok(spike[3] < 10 && spike[2] > 0 && Math.abs(spike[2] - spike[4]) < 1e-12);
    assert.deepEqual(gaussianSmooth([1, 5, 3], 0), [1, 5, 3]);
});

test('altitudes : trous comblés, interpolation le long de la route, visée de la caméra exagérée', () => {
    const route = setRouteElevations(buildRoute(ORDERED), [400, null, 600, null, 800]);
    assert.deepEqual(route.elev, [400, 400, 600, 600, 800]);
    assert.equal(elevationAtKm(route, 0), 400);
    assert.equal(elevationAtKm(route, 1e6), 800);
    const midBC = (route.cum[1] + route.cum[2]) / 2;
    assert.ok(Math.abs(elevationAtKm(route, midBC) - 500) < 1e-9);
    assert.equal(elevationAtKm(setRouteElevations(buildRoute(ORDERED), []), 1), 0);
    // Plateau : la caméra vise le sol rendu, exagération comprise.
    const flat = setRouteElevations(buildRoute(ORDERED), [500, 500, 500, 500, 500]);
    const schedule = buildSchedule(flat, { durationS: 30 });
    const camera = createFollowCamera(routeSource(flat, schedule), { exaggeration: 1.5 });
    for (const t of [3, 10, 20, 29]) assert.ok(Math.abs(camera.pose(stateAt(flat, schedule, t), 0).elevation - 750) < 1e-6);
    // Relief : altitude visée entre les extrêmes de la route (exagérés).
    const hillySchedule = buildSchedule(route, { durationS: 30 });
    const hilly = createFollowCamera(routeSource(route, hillySchedule), { exaggeration: 1.5 });
    const e = hilly.pose(stateAt(route, hillySchedule, 15), 0).elevation;
    assert.ok(e >= 600 && e <= 1200, `${e}`);
});

test('viewWidthKm : divisée par deux à chaque niveau de zoom', () => {
    const w = viewWidthKm(15, 0, 1200);
    assert.ok(w > 2.5 && w < 3.2, `${w}`);
    assert.ok(Math.abs(viewWidthKm(16, 0, 1200) - w / 2) < 1e-9);
    assert.ok(viewWidthKm(15, 60, 1200) < w * 0.51);
});

test('keyPoses : première et dernière pose, espacement borné par la largeur de vue', () => {
    const route = setRouteElevations(buildRoute(ORDERED), []);
    const schedule = buildSchedule(route, { durationS: 30 });
    const opts = { autoZoom: false, zoom: 16, pitch: 60 };
    const overview = { center: [6.01, 45.91], zoom: 13, pitch: 40, bearing: 0, elevation: 0 };
    const poses = keyPoses(routeSource(route, schedule), opts, overview);
    assert.equal(poses[0].t, 0);
    assert.equal(poses[poses.length - 1].t, schedule.duration);
    // ~3,5 km parcourus, vue de ~1,1 km au zoom 16 : une dizaine de poses au moins.
    assert.ok(poses.length >= 10 && poses.length < 200, `${poses.length}`);
    for (let i = 1; i < poses.length; i++) {
        assert.ok(poses[i].t > poses[i - 1].t);
    }
    // Plus serré = plus de poses.
    assert.ok(keyPoses(routeSource(route, schedule), opts, overview, { fraction: 0.1 }).length > poses.length);
});

test('targetZoom : plus loin pour un long trajet, borné', () => {
    assert.equal(targetZoom(16, 0.1), 16);
    assert.ok(targetZoom(16, 10) < 13);
    assert.equal(targetZoom(16, 1e6), 11);
});

test('lightingAt : nuit voilée, plein jour sans voile', () => {
    assert.ok(lightingAt(2 * 60).tintOpacity > 0.3);
    assert.equal(lightingAt(12 * 60).tintOpacity, 0);
    assert.ok(lightingAt(20 * 60).tintOpacity > 0.15);
    assert.equal(lightingAt(null), null);
});

test('frameStats', () => {
    const stats = frameStats([16, 17, 16, 60, 16]);
    assert.equal(stats.count, 5);
    assert.equal(stats.p50, 16);
    assert.equal(stats.max, 60);
    assert.equal(stats.janks, 1);
    assert.equal(frameStats([]).fps, null);
});

test('relief : distance de la caméra, sondes derrière le point visé', () => {
    // Zoom 15 à l'équateur (2,39 m/px en tuiles de 512), vue de 900 px :
    // 1 350 px de recul, ~3,2 km.
    const d = cameraDistanceM(15, 0, 900);
    assert.ok(d > 3000 && d < 3500, `${d}`);
    assert.ok(Math.abs(cameraDistanceM(16, 0, 900) - d / 2) < 1e-6);
    const route = setRouteElevations(buildRoute(ORDERED), [500, 500, 500, 500, 500]);
    const schedule = buildSchedule(route, { durationS: 30 });
    const track = buildCameraTrack(routeSource(route, schedule), { autoZoom: false, zoom: 15 });
    const probe = terrainProbe(track, { viewH: 900, every: 30, samples: 10 });
    assert.equal(probe.points.length, probe.indices.length * 10);
    assert.equal(probe.indices[probe.indices.length - 1], track.n - 1);
});

test('relief : la caméra se redresse devant un mur, pas en plaine', () => {
    const route = setRouteElevations(buildRoute(ORDERED), [500, 500, 500, 500, 500]);
    const schedule = buildSchedule(route, { durationS: 30 });
    const opts = { autoZoom: false, zoom: 15, pitch: 62 };
    const track = buildCameraTrack(routeSource(route, schedule), opts);
    const probe = terrainProbe(track, { viewH: 900, every: 10, samples: 16 });
    // Plaine : rien à corriger, plafond au maximum.
    const flat = pitchCeiling(track, probe, probe.points.map(() => 500));
    assert.ok(Math.min(...flat) > 84, `${Math.min(...flat)}`);
    // Mur de 2 000 m derrière toutes les poses, à partir de 300 m : la
    // caméra (≈ 2,2 km de recul) doit monter au-dessus de sa visée.
    const wall = probe.points.map((_, k) => ((k % 16) + 1) * (cameraDistanceM(15, 45.9, 900) / 16) > 300 ? 2500 : 500);
    const ceiling = pitchCeiling(track, probe, wall);
    assert.equal(ceiling.length, track.n);
    assert.ok(Math.max(...ceiling) < 45, `${Math.max(...ceiling)}`);
    // Appliqué à la trajectoire : inclinaison plafonnée, jamais au-delà du réglage.
    const camera = createFollowCamera(routeSource(route, schedule), { ...opts, pitchCeiling: ceiling });
    const pose = camera.pose(stateAt(route, schedule, 15), 0);
    assert.ok(pose.pitch < 45 && pose.pitch >= 5, `${pose.pitch}`);
    const relaxed = createFollowCamera(routeSource(route, schedule), { ...opts, pitchCeiling: flat });
    assert.equal(relaxed.pose(stateAt(route, schedule, 15), 0).pitch, 62);
    // Plafond calculé pour d'autres réglages (autre nombre de poses) : ignoré.
    const other = createFollowCamera(routeSource(route, schedule), { ...opts, pitchCeiling: ceiling.slice(1) });
    assert.equal(other.pose(stateAt(route, schedule, 15), 0).pitch, 62);
});
