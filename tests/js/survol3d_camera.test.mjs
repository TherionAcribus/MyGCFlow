// Caméra du survol 3D (static/js/survol3d_camera.mjs) : trajectoire calculée
// d'avance et lissée, plafond du relief, préparation, mesures, éclairage.
// Repris des tests du prototype (retiré au lot 7 de MyGCFlow_Plan_Survol_3D.md),
// sur une source synthétique.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    angleDelta, applyLookToPose, buildCameraTrack, cameraDistanceM, cameraMotion, cameraSmoothingOptions, cappedMinimum, createFollowCamera, frameStats, gaussianSmooth,
    keyPoses, lightingAt, pitchCeiling, posePitchCeiling, targetZoom, terrainProbe, viewWidthKm,
} from '../../static/js/survol3d_camera.mjs';
import { groundDistanceKm } from '../../static/js/travel_trail.mjs';

// Source synthétique : intro de `introS`, puis la tête parcourt `points`
// ([lon, lat]), chaque trajet en un temps ∝ sa longueur, avec un arrêt de
// `dwellS` à chaque point ; altitude `elev(lon, lat)`.
function pathSource(points, { durationS = 30, introS = 3, dwellS = 0.5, elev = () => 0 } = {}) {
    const legs = points.slice(1).map((p, i) => groundDistanceKm(points[i], p));
    const total = legs.reduce((s, km) => s + km, 0);
    const moving = durationS - introS - dwellS * points.length;
    const phases = [];
    let t = introS;
    points.forEach((p, i) => {
        phases.push({ t0: t, t1: t + dwellS, a: p, b: p });
        t += dwellS;
        if (i < legs.length) {
            const span = total > 0 ? (legs[i] / total) * moving : 0;
            phases.push({ t0: t, t1: t + span, a: p, b: points[i + 1] });
            t += span;
        }
    });
    return {
        duration: durationS,
        introEnd: introS,
        sample(time) {
            const ph = phases.find((x) => time >= x.t0 && time <= x.t1) || (time < introS ? phases[0] : phases[phases.length - 1]);
            const u = ph.t1 > ph.t0 ? Math.min(1, Math.max(0, (time - ph.t0) / (ph.t1 - ph.t0))) : 1;
            const lon = ph.a[0] + (ph.b[0] - ph.a[0]) * u;
            const lat = ph.a[1] + (ph.b[1] - ph.a[1]) * u;
            return { lon, lat, elev: elev(lon, lat) };
        },
    };
}

// A → B → C vers l'est (~1,5 km).
const EAST = [[6.0, 45.9], [6.01, 45.9], [6.02, 45.9]];

test('intro de la vue d\'ensemble vers la première pose, cap qui suit le trajet', () => {
    const source = pathSource(EAST);
    const camera = createFollowCamera(source, { autoZoom: false, zoom: 15, pitch: 60 });
    const overview = { center: [6.01, 45.91], zoom: 12, pitch: 30, bearing: 0 };
    assert.deepEqual(camera.pose(0, 0, overview).center, overview.center);
    const end = camera.pose(3, 0, overview);
    assert.equal(end.zoom, 15);
    // Centre lissé : tout près du départ, sans y être cloué.
    assert.ok(Math.abs(end.center[0] - 6.0) < 1e-3 && Math.abs(end.center[1] - 45.9) < 1e-3, `${end.center}`);
    // Au milieu de la lecture (vers l'est), le cap est à l'est.
    assert.ok(Math.abs(angleDelta(camera.pose(15).bearing, 90)) < 10, `${camera.pose(15).bearing}`);
});

test('pose fonction du seul instant (lecture, saut et capture identiques)', () => {
    const camera = createFollowCamera(pathSource(EAST));
    const direct = camera.pose(17.3);
    for (let x = 0; x < 17.3; x += 1 / 60) camera.pose(x, 1 / 60);
    assert.deepEqual(camera.pose(17.3, 1 / 60), direct);
});

test('glisse sans s\'arrêter à chaque étape, rotation bornée, tête près du centre ; nord en haut', () => {
    // Vingt caches en zigzag : une caméra collée à la tête s'arrêtait à
    // chacune et pivotait à chaque crochet.
    const zigzag = Array.from({ length: 20 }, (_, i) => [6 + i * 0.004, 45.9 + (i % 2) * 0.003]);
    const source = pathSource(zigzag);
    const m = cameraMotion(source, {}, null, { viewPx: 1200 });
    assert.ok(m.stops <= 2, `${m.stops} arrêts`);
    assert.ok(m.turn.max <= 6.5, `rotation ${m.turn.max} °/s`);
    assert.ok(m.headOffset.max < 0.3, `tête à ${m.headOffset.max} vue du centre`);
    assert.equal(cameraMotion(source, { orientation: 'north' }, null, { viewPx: 1200 }).turns, 0);
});

test('douceur de la caméra : réactive suit davantage, très douce amortit les rotations', () => {
    // Virages serrés : le niveau ne change ni la chronologie ni la géométrie,
    // seulement la manière dont la caméra épouse les changements de cap.
    const lacets = [[6, 45.9], [6.02, 45.9], [6.02, 45.92], [6.04, 45.92], [6.04, 45.9], [6.06, 45.9], [6.06, 45.92]];
    const source = pathSource(lacets, { dwellS: 0.2 });
    const motion = (level) => cameraMotion(source, cameraSmoothingOptions(level), null, { viewPx: 1200 });
    const reactive = motion('reactive');
    const balanced = motion('balanced');
    const gentle = motion('gentle');

    assert.ok(reactive.turn.max > gentle.turn.max,
        `rotation réactive ${reactive.turn.max} / très douce ${gentle.turn.max}`);
    assert.ok(reactive.turns > gentle.turns,
        `rotation cumulée réactive ${reactive.turns} / très douce ${gentle.turns}`);
    assert.ok(gentle.turn.max < balanced.turn.max,
        `rotation très douce ${gentle.turn.max} / équilibrée ${balanced.turn.max}`);
    // Le niveau inconnu ou absent retombe sur l'équilibre historique :
    // les constantes antérieures au réglage restent le comportement par défaut.
    assert.equal(cameraSmoothingOptions('inconnu').maxTurnDegPerS, 6);
    assert.equal(cameraSmoothingOptions().headingSigmaS, 3);
});

test('zoom automatique : plus haut sur un long trajet rapide, jamais plus près que la base', () => {
    const source = pathSource([[6, 45.9], [6.003, 45.9], [6.6, 45.9], [6.603, 45.9]], { dwellS: 1 });
    const camera = createFollowCamera(source, { zoom: 15.5 });
    const zooms = Array.from({ length: 61 }, (_, i) => camera.pose(i * 0.5).zoom);
    assert.ok(Math.min(...zooms) < 13, `${Math.min(...zooms)}`);
    assert.ok(zooms.every((z) => z <= 15.5 + 1e-9));
    const m = cameraMotion(source, { zoom: 15.5 }, null, { viewPx: 1200 });
    assert.ok(m.pan.p95 < 0.3, `glissement ${m.pan.p95} vue/s`);
});

test('gaussianSmooth : constante conservée, pic étalé', () => {
    assert.deepEqual(gaussianSmooth([2, 2, 2, 2], 3), [2, 2, 2, 2]);
    const spike = gaussianSmooth([0, 0, 0, 10, 0, 0, 0], 1);
    assert.ok(spike[3] < 10 && spike[2] > 0 && Math.abs(spike[2] - spike[4]) < 1e-12);
    assert.deepEqual(gaussianSmooth([1, 5, 3], 0), [1, 5, 3]);
});

test('minimum borné : une série de six heures à 30 Hz ne dépasse pas la pile', () => {
    const n = 6 * 3600 * 30 + 1;
    const values = new Array(n).fill(70);
    values[400_000] = 12;
    assert.equal(cappedMinimum(60, values), 12);
    values[400_000] = 80;
    assert.equal(cappedMinimum(60, values), 60);
    assert.equal(cappedMinimum(60, []), 60);
    assert.equal(cappedMinimum(60, null), 60);
    assert.ok(Number.isNaN(cappedMinimum(60, [62, NaN])));
});

test('altitude visée : celle du sol rendu, exagération comprise', () => {
    const flat = createFollowCamera(pathSource(EAST, { elev: () => 500 }), { exaggeration: 1.5 });
    for (const t of [3, 10, 20, 29]) assert.ok(Math.abs(flat.pose(t).elevation - 750) < 1e-6);
    const slope = createFollowCamera(pathSource(EAST, { elev: (lon) => (lon - 6) * 40_000 }), { exaggeration: 1 });
    const e = slope.pose(15).elevation;
    assert.ok(e > 0 && e < 800, `${e}`);
});

test('viewWidthKm : divisée par deux à chaque niveau de zoom', () => {
    const w = viewWidthKm(15, 0, 1200);
    assert.ok(w > 2.5 && w < 3.2, `${w}`);
    assert.ok(Math.abs(viewWidthKm(16, 0, 1200) - w / 2) < 1e-9);
    assert.ok(viewWidthKm(15, 60, 1200) < w * 0.51);
});

test('keyPoses : première et dernière pose, espacement borné par la largeur de vue', () => {
    const source = pathSource([[6.0, 45.9], [6.02, 45.9], [6.02, 45.92]]);
    const opts = { autoZoom: false, zoom: 16, pitch: 60 };
    const overview = { center: [6.01, 45.91], zoom: 13, pitch: 40, bearing: 0, elevation: 0 };
    const poses = keyPoses(source, opts, overview);
    assert.equal(poses[0].t, 0);
    assert.equal(poses[poses.length - 1].t, source.duration);
    assert.ok(poses.length >= 8 && poses.length < 200, `${poses.length}`);
    for (let i = 1; i < poses.length; i++) assert.ok(poses[i].t > poses[i - 1].t);
    // Plus serré = plus de poses.
    assert.ok(keyPoses(source, opts, overview, { fraction: 0.1 }).length > poses.length);
});

test('keyPoses fenêtré : la recherche et la dernière pose s\'arrêtent à la borne', () => {
    const source = pathSource([[6.0, 45.9], [6.02, 45.9], [6.02, 45.92]]);
    const opts = { autoZoom: false, zoom: 16, pitch: 60 };
    const bounded = keyPoses(source, opts, null, { seconds: 10 });
    assert.equal(bounded[bounded.length - 1].t, 10);
    assert.ok(bounded.every((pose) => pose.t <= 10));
    assert.ok(bounded.length < keyPoses(source, opts).length);
    // Borne au-delà de la vidéo : comportement inchangé.
    assert.equal(keyPoses(source, opts, null, { seconds: 999 }).at(-1).t, source.duration);
});

test('targetZoom, lightingAt, frameStats', () => {
    assert.equal(targetZoom(16, 0.1), 16);
    assert.ok(targetZoom(16, 10) < 13);
    assert.equal(targetZoom(16, 1e6), 11);
    assert.ok(lightingAt(2 * 60).tintOpacity > 0.3);
    assert.equal(lightingAt(12 * 60).tintOpacity, 0);
    assert.ok(lightingAt(20 * 60).tintOpacity > 0.15);
    assert.equal(lightingAt(null), null);
    const stats = frameStats([16, 17, 16, 60, 16]);
    assert.deepEqual([stats.count, stats.p50, stats.max, stats.janks], [5, 16, 60, 1]);
    assert.equal(frameStats([]).fps, null);
});

test('relief : distance de la caméra, sondes derrière le point visé', () => {
    // Zoom 15 à l'équateur (2,39 m/px en tuiles de 512), vue de 900 px :
    // 1 350 px de recul, ~3,2 km.
    const d = cameraDistanceM(15, 0, 900);
    assert.ok(d > 3000 && d < 3500, `${d}`);
    assert.ok(Math.abs(cameraDistanceM(16, 0, 900) - d / 2) < 1e-6);
    const track = buildCameraTrack(pathSource(EAST, { elev: () => 500 }), { autoZoom: false, zoom: 15 });
    const probe = terrainProbe(track, { viewH: 900, every: 30, samples: 10 });
    assert.equal(probe.points.length, probe.indices.length * 10);
    assert.equal(probe.indices[probe.indices.length - 1], track.n - 1);
});

test('relief : la caméra se redresse devant un mur, pas en plaine', () => {
    const source = pathSource(EAST, { elev: () => 500 });
    const opts = { autoZoom: false, zoom: 15, pitch: 62 };
    const track = buildCameraTrack(source, opts);
    const probe = terrainProbe(track, { viewH: 900, every: 10, samples: 16 });
    // Plaine : rien à corriger, plafond au maximum.
    const flat = pitchCeiling(track, probe, probe.points.map(() => 500));
    assert.ok(Math.min(...flat) > 84, `${Math.min(...flat)}`);
    // Mur de 2 000 m derrière toutes les poses, à partir de 300 m.
    const reach = cameraDistanceM(15, 45.9, 900);
    const wall = probe.points.map((_, k) => (((k % 16) + 1) * (reach / 16) > 300 ? 2500 : 500));
    const ceiling = pitchCeiling(track, probe, wall);
    assert.equal(ceiling.length, track.n);
    assert.ok(Math.max(...ceiling) < 45, `${Math.max(...ceiling)}`);
    // Appliqué à la trajectoire : inclinaison plafonnée, jamais au-delà du réglage.
    const pose = createFollowCamera(source, { ...opts, pitchCeiling: ceiling }).pose(15);
    assert.ok(pose.pitch < 45 && pose.pitch >= 5, `${pose.pitch}`);
    assert.equal(createFollowCamera(source, { ...opts, pitchCeiling: flat }).pose(15).pitch, 62);
    // Plafond calculé pour d'autres réglages (autre nombre de poses) : ignoré.
    assert.equal(createFollowCamera(source, { ...opts, pitchCeiling: ceiling.slice(1) }).pose(15).pitch, 62);
});

test('relief : plafond temps réel d\'une pose libre — mur selon le cap, plaine, relief absent', () => {
    // Pose au centre [6, 45.9], zoom 15, vue de 900 px : portée ~3 km.
    // La caméra se tient DERRIÈRE le point visé : regarder au nord (bearing 0)
    // la place au sud, et réciproquement.
    const pose = { center: [6, 45.9], zoom: 15, viewH: 900 };
    // Plaine uniforme : aucun cap ne contraint.
    const flat = () => 500;
    for (const bearing of [0, 90, 180]) {
        assert.equal(posePitchCeiling({ ...pose, bearing }, flat), 85);
    }
    // Massif au sud (1 200 m au sud du centre, plaine à 500 m au nord).
    const southWall = (ll) => (ll[1] < 45.9 ? 1200 : 500);
    // Regarder au nord : la caméra recule au sud, dans le massif → plafonnée.
    const north = posePitchCeiling({ ...pose, bearing: 0 }, southWall);
    assert.ok(north < 62 && north > 5, `${north}`);
    // Regarder au sud : la caméra recule au nord, dans la plaine → libre.
    assert.equal(posePitchCeiling({ ...pose, bearing: 180 }, southWall), 85);
    // La contrainte grandit avec l'altitude du massif.
    const higher = posePitchCeiling({ ...pose, bearing: 0 }, (ll) => (ll[1] < 45.9 ? 2500 : 500));
    assert.ok(higher < north, `${higher} < ${north}`);
    // Relief non chargé (tuiles absentes) : pas de contrainte — jamais pire
    // que sans regard libre.
    assert.equal(posePitchCeiling({ ...pose, bearing: 0 }, () => null), 85);
    // Plancher : même un mur infranchissable ne prive pas de la vue zénithale.
    const pit = (ll) => (Math.abs(ll[0] - 6) < 0.0001 && Math.abs(ll[1] - 45.9) < 0.0001 ? 500 : 4000);
    assert.equal(posePitchCeiling({ ...pose, bearing: 0 }, pit), 5);
});

test('géométrie de la trajectoire mémoïsée : partagée à réglages égaux, inclinaison en surcouche', () => {
    const source = pathSource(EAST);
    const a = buildCameraTrack(source, { zoom: 15, pitch: 60 });
    const b = buildCameraTrack(source, { zoom: 15, pitch: 60 });
    // Mêmes réglages : la géométrie (le coût) n'est calculée qu'une fois.
    assert.equal(a.lon, b.lon);
    // L'inclinaison ne touche pas la géométrie : partagée aussi, constante exacte par appel.
    const c = buildCameraTrack(source, { zoom: 15, pitch: 30 });
    assert.equal(c.lon, a.lon);
    assert.equal(c.pitch, 30);
    assert.equal(a.pitch, 60);
});

test('géométrie mémoïsée : le plafond d\'inclinaison est une surcouche, pas une reconstruction', () => {
    const source = pathSource(EAST);
    const bare = buildCameraTrack(source, { zoom: 15, pitch: 60 });
    const n = bare.n;
    const ceiling = new Array(n).fill(45);
    const capped = buildCameraTrack(source, { zoom: 15, pitch: 60, pitchCeiling: ceiling });
    // Même géométrie ; la série plafonnée est propre à l'appel.
    assert.equal(capped.lon, bare.lon);
    assert.equal(bare.pitchSeries, null);
    assert.equal(capped.pitchSeries.length, n);
    assert.ok(capped.pitchSeries.every((p) => p === 45));
    // Un plafond au-dessus de l'inclinaison n'y change rien (min des deux).
    const high = buildCameraTrack(source, { zoom: 15, pitch: 60, pitchCeiling: new Array(n).fill(80) });
    assert.ok(high.pitchSeries.every((p) => p === 60));
    // Et l'inclinaison elle-même borne la série.
    const lowPitch = buildCameraTrack(source, { zoom: 15, pitch: 20, pitchCeiling: ceiling });
    assert.ok(lowPitch.pitchSeries.every((p) => p === 20));
});

test('géométrie mémoïsée : un réglage de géométrie différent recalcule, une autre source est indépendante', () => {
    const source = pathSource(EAST);
    const a = buildCameraTrack(source, { zoom: 15 });
    const z = buildCameraTrack(source, { zoom: 14 });
    assert.notEqual(z.lon, a.lon);
    // Retour au réglage d'origine : la géométrie est recalculée (une seule
    // entrée par source) — pas de fuite, juste le coût du dernier aller-retour.
    const a2 = buildCameraTrack(source, { zoom: 15 });
    assert.notEqual(a2.lon, a.lon);
    // Une autre source a sa propre mémoire.
    const other = buildCameraTrack(pathSource(EAST), { zoom: 14 });
    assert.notEqual(other.lon, z.lon);
});

test('regard libre : la pose est pivotée sans mutation, l\'inclinaison reste bornée', () => {
    const pose = { center: [6, 45.9], zoom: 15, pitch: 60, bearing: 20, elevation: 500 };
    const turned = applyLookToPose(pose, { bearing: 35, pitch: 15 });
    assert.equal(turned.bearing, 55);
    assert.equal(turned.pitch, 75);
    assert.equal(pose.bearing, 20);
    assert.equal(pose.pitch, 60);
    // Bornes de la lecture : jamais sous l'horizontale ni au-delà du maximum
    // de MapLibre — la préparation doit suivre exactement ces limites.
    assert.equal(applyLookToPose(pose, { bearing: 0, pitch: 40 }).pitch, 85);
    assert.equal(applyLookToPose(pose, { bearing: 0, pitch: -80 }).pitch, 0);
    // Regard nul : la pose guidée est réutilisée telle quelle.
    assert.equal(applyLookToPose(pose, { bearing: 0, pitch: 0 }), pose);
});
