// Survol 3D : chronologie du Parcours vue comme source de la caméra et comme
// trait unique (static/js/survol3d_route.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildParcoursTimeline } from '../../static/js/parcours_timeline.mjs';
import { reconstructParcours } from '../../static/js/parcours_scene.mjs';
import { cameraMotion, createFollowCamera } from '../../static/js/survol3d_camera.mjs';
import {
    allStopsInFrance, countedVerdictStops, elevationQuery, elevationTable, stopMarkers, themeVectorLook, timelineSource, timelineTrail, trailProgressAt,
    unwrapAntimeridian,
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

test('altitudes : une trace très dense ne dépasse pas la pile', () => {
    const count = 250_000;
    const timeline = {
        stops: [{ lon: 6, lat: 45 }, { lon: 7, lat: 45 }],
        legs: [{ from: 0, to: 1, path: new Array(count) }],
    };
    const values = new Array(2 + count - 1).fill(null);
    values[2] = 700;
    const table = elevationTable(timeline, values);
    assert.equal(table.legs[0].length, count);
    assert.equal(table.legs[0][0], 700);
    assert.equal(table.legs[0][count - 1], 700);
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

test('étapes comptées du verdict : hors lieux et bases, même sans pays', () => {
    // countedVerdictStops décide si le verdict « automatique » a du sens —
    // l'indication du fond utilisé (parcours_3d.js) se tait sans lui.
    assert.equal(countedVerdictStops(null).length, 0);
    assert.equal(countedVerdictStops([]).length, 0);
    assert.equal(countedVerdictStops([{ kind: 'place' }, { kind: 'base' }]).length, 0);
    assert.equal(countedVerdictStops([{ kind: 'find' }, { kind: 'place' }, { kind: 'lab' }]).length, 2);
    assert.equal(countedVerdictStops([{ kind: 'lab' }]).length, 1);
});

test('antiméridien : la chronologie déroulée ne fait pas le tour du monde', () => {
    // Deux sauts vers l'est à cheval sur le méridien 180 : +179,9 → −179,9
    // → −179,7, soit deux bonds de ~20 km — jamais 340° dans l'autre sens.
    const crossStop = (key, lon) => ({
        key, kind: 'find', type: 'Traditional Cache', lon, lat: -17, logId: null, localTime: null,
    });
    const inputs = {
        days: [{ date: '2025-07-12', stops: [crossStop('A', 179.9), crossStop('B', -179.9), crossStop('C', -179.7)] }],
    };
    const { result } = reconstructParcours(inputs);
    const raw = buildParcoursTimeline(result.ordered, { legPaths: new Map() });
    const timeline = unwrapAntimeridian(raw);
    // Sans franchissement, la chronologie est renvoyée telle quelle.
    const plain = scene();
    assert.equal(unwrapAntimeridian(plain), plain);
    // Longitudes continues, croissantes vers l'est : B et C passent au-delà
    // de 180 plutôt que de revenir par l'ouest.
    assert.ok(Math.abs(timeline.stops[1].lon - 180.1) < 1e-9, timeline.stops[1].lon);
    assert.ok(Math.abs(timeline.stops[2].lon - 180.3) < 1e-9, timeline.stops[2].lon);
    // Le trait mesure les deux petits bonds, pas le tour du monde : même
    // longueur qu'à l'identique loin du méridien.
    const east = {
        days: [{ date: '2025-07-12', stops: [crossStop('A', 5.0), crossStop('B', 5.2), crossStop('C', 5.4)] }],
    };
    const refScene = reconstructParcours(east);
    const refTrail = timelineTrail(buildParcoursTimeline(refScene.result.ordered, { legPaths: new Map() }));
    const trail = timelineTrail(timeline);
    assert.ok(Math.abs(trail.total - refTrail.total) / refTrail.total < 1e-6,
        `total=${trail.total} vs ${refTrail.total}`);
    // La tête interpolée au milieu du premier trajet reste au méridien —
    // sans le déroulé, elle passait par la longitude 0 (l'autre bout du monde).
    const source = timelineSource(timeline, { msPerQuantum: 100 });
    const leg = timeline.legs[0];
    const head = source.sample(((leg.startQ + leg.endQ) / 2) * 0.1);
    assert.ok(head.lon > 179.9 && head.lon < 180.1, `lon de la tête : ${head.lon}`);
    // Le cap de la caméra est vers l'est, pas vers l'ouest.
    const cam = createFollowCamera(timelineSource(timeline, { msPerQuantum: 100 }), { autoZoom: false, zoom: 12 });
    const pose = cam.pose((leg.endQ - leg.startQ) * 0.05 + leg.startQ * 0.1, 0, null);
    assert.ok(Math.abs(pose.bearing - 90) < 30, `cap : ${pose.bearing}`);
    // Les requêtes d'altitude peuvent sortir de ±180 (la re-normalisation
    // est faite au moment de l'envoi, dans parcours_3d.js).
    const query = elevationQuery(timeline);
    assert.ok(query.some(([lon]) => lon > 180), 'points déroulés au-delà de 180');
});

test('marqueurs en mode icônes du thème : clé de sprite par type de cache, pastilles sinon', () => {
    const timeline = scene();
    const { result } = reconstructParcours(INPUTS);
    const sprite = {
        map: { trad: { x: 0, y: 0, w: 50, h: 50 }, adventurelab: { x: 1800, y: 0, w: 50, h: 50 }, found: { x: 1700, y: 0, w: 50, h: 50 } },
        url: '/static/img/geocaching-sprite.png', url2x: '/static/img/geocaching-sprite@2x.png',
    };
    const point = { mode: 'icone', iconSet: 'defaut', iconSize: 24, sprite };
    // Rendu pastilles : aucune clé de sprite.
    for (const marker of stopMarkers(timeline, result.ordered, { render: 'stops' }, point)) {
        assert.equal(marker.spriteKey, undefined);
    }
    // Sans options de points : idem.
    for (const marker of stopMarkers(timeline, result.ordered, { render: 'theme' }, null)) {
        assert.equal(marker.spriteKey, undefined);
    }
    // Rendu icônes : « Traditional Cache » → trad.
    const icons = stopMarkers(timeline, result.ordered, { render: 'theme' }, point);
    assert.equal(icons[0].spriteKey, 'trad');
    assert.deepEqual(icons[0].spriteRect, sprite.map.trad);
    assert.ok(icons[0].iconPx >= 1);
    // Une étape lab porte « Lab Cache » → case adventurelab.
    const labTimeline = { stops: [{ key: 'L', kind: 'lab', type: null, lon: 5, lat: 45, day: null }] };
    const lab = stopMarkers(labTimeline, [], { render: 'theme' }, point)[0];
    assert.equal(lab.spriteKey, 'adventurelab');
    // Le jeu « smiley » ramène tout à la trouvaille.
    const smiley = stopMarkers(timeline, result.ordered, { render: 'theme' }, { ...point, iconSet: 'smiley' })[0];
    assert.equal(smiley.spriteKey, 'found');
    // Lieux et bases gardent la pastille.
    const placeTimeline = { stops: [{ key: 'P', kind: 'place', type: 'Traditional Cache', lon: 5, lat: 45, day: null }] };
    assert.equal(stopMarkers(placeTimeline, [], { render: 'theme' }, point)[0].spriteKey, undefined);
    // Le mode icônes ne porte pas de forme vectorielle.
    assert.equal(icons[0].vector, undefined);
});

test('marqueurs en mode points vectoriels du thème : forme, couleurs et contour du thème', () => {
    const timeline = scene();
    const { result } = reconstructParcours(INPUTS);
    const gc = { 'Traditional Cache': '#008000', 'Lab Cache': '#00c5a1' };
    const point = {
        mode: 'vecteur', shape: 'triangle',
        center: { mode: 'gc', color: '#123456', size: '6' },
        border: { mode: 'fix', color: '#ffffff', size: '10' },
    };
    // Rendu pastilles : aucune forme.
    for (const marker of stopMarkers(timeline, result.ordered, { render: 'stops' }, point, gc)) {
        assert.equal(marker.vector, undefined);
    }
    const markers = stopMarkers(timeline, result.ordered, { render: 'theme' }, point, gc);
    assert.deepEqual(markers[0].vector, { shape: 'triangle', radius: 6, fill: '#008000', stroke: '#ffffff', strokeWidth: 2 });
    assert.equal(markers[0].spriteKey, undefined);
    // Le numéro reste porté (petite pastille à côté de la forme).
    assert.equal(markers[0].label, stopMarkers(timeline, result.ordered, { render: 'stops' })[0].label);
    // Lab : couleur GC de « Lab Cache ».
    const labTimeline = { stops: [{ key: 'L', kind: 'lab', type: null, lon: 5, lat: 45, day: null }] };
    assert.equal(stopMarkers(labTimeline, [], { render: 'theme' }, point, gc)[0].vector.fill, '#00c5a1');
    // Lieux et bases gardent la pastille.
    const placeTimeline = { stops: [{ key: 'P', kind: 'place', type: 'Traditional Cache', lon: 5, lat: 45, day: null }] };
    assert.equal(stopMarkers(placeTimeline, [], { render: 'theme' }, point, gc)[0].vector, undefined);
});

test('themeVectorLook : mêmes règles que buildPointStyle', () => {
    const gc = { 'Traditional Cache': '#008000' };
    // Défauts : cercle de 3, couleur fixe absente → rouge, sans contour.
    assert.deepEqual(themeVectorLook({}, 'Traditional Cache', gc),
        { shape: 'circle', radius: 3, fill: '#FF0000', stroke: null, strokeWidth: 0 });
    // Couleur fixe ; contour « none » ou de taille 0 : aucun.
    const fixed = { center: { mode: 'fix', color: '#abcdef', size: 4 }, border: { mode: 'none', color: '#000000', size: 10 } };
    assert.deepEqual(themeVectorLook(fixed, 'Traditional Cache', gc),
        { shape: 'circle', radius: 4, fill: '#abcdef', stroke: null, strokeWidth: 0 });
    assert.equal(themeVectorLook({ border: { mode: 'fix', size: 0 } }, 'x', gc).strokeWidth, 0);
    // Couleurs GC d'un type inconnu : noir ; remplissage « none » : transparent.
    const gcBoth = { center: { mode: 'gc', size: 5 }, border: { mode: 'gc', size: 5 } };
    assert.deepEqual(themeVectorLook(gcBoth, 'Inconnu', gc),
        { shape: 'circle', radius: 5, fill: '#000000', stroke: '#000000', strokeWidth: 1 });
    assert.equal(themeVectorLook({ center: { mode: 'none' } }, 'Traditional Cache', gc).fill, null);
    // Sans table de couleurs : noir aussi.
    assert.equal(themeVectorLook(gcBoth, 'Traditional Cache', null).fill, '#000000');
});
