// Arc d'un vol (static/js/parcours_arc.mjs) et sa place dans la chronologie,
// la caméra et le trait estimé.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ARC_MIN_BULGE, ARC_SEGMENTS, flightArc } from '../../static/js/parcours_arc.mjs';
import { overviewBox } from '../../static/js/parcours_camera.mjs';
import { nightOverrideKey } from '../../static/js/parcours_modes.mjs';
import { reconstructParcours } from '../../static/js/parcours_reconstruct.mjs';
import { parcoursTravelAt } from '../../static/js/parcours_stats.mjs';
import {
    buildParcoursTimeline, headAt, isEstimatedLeg, legPoints, stateAt,
} from '../../static/js/parcours_timeline.mjs';

const PARIS = { lon: 2.35, lat: 48.86 };
const NICE = { lon: 7.26, lat: 43.7 };
const NEW_YORK = { lon: -74.0, lat: 40.71 };
const QUITO = { lon: -78.5, lat: 0 };
const NAIROBI = { lon: 36.8, lat: 0 };

const DEG = Math.PI / 180;
const merc = ([lon, lat]) => [lon * DEG, Math.log(Math.tan(Math.PI / 4 + lat * DEG / 2))];
// Flèche signée (gauche du sens de parcours positive), en part de la corde.
function bulge(arc) {
    const pts = arc.map(merc);
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    return pts.map(([x, y]) => (dx * (y - a[1]) - dy * (x - a[0])) / (dx * dx + dy * dy))
        .reduce((best, d) => (Math.abs(d) > Math.abs(best) ? d : best), 0);
}

test('long vol : l’orthodromie, telle quelle', () => {
    const arc = flightArc(PARIS, NEW_YORK);
    assert.equal(arc.length, ARC_SEGMENTS + 1);
    assert.deepEqual([arc[0], arc[ARC_SEGMENTS]], [[2.35, 48.86], [-74.0, 40.71]]);
    // Milieu du grand cercle Paris – New York (somme des deux vecteurs).
    const v = ({ lon, lat }) => [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)];
    const m = v(PARIS).map((x, i) => x + v(NEW_YORK)[i]);
    const [lon, lat] = arc[ARC_SEGMENTS / 2];
    assert.ok(Math.abs(lon - Math.atan2(m[1], m[0]) / DEG) < 1e-9);
    assert.ok(Math.abs(lat - Math.atan2(m[2], Math.hypot(m[0], m[1])) / DEG) < 1e-9);
    assert.ok(Math.max(...arc.map((p) => p[1])) > 51);
    assert.ok(Math.abs(bulge(arc)) > ARC_MIN_BULGE);
});

test('vol court ou le long d’un méridien : la courbure minimale', () => {
    for (const [a, b] of [[PARIS, NICE], [NICE, PARIS], [QUITO, NAIROBI], [PARIS, { lon: 2.35, lat: 30 }],
        [PARIS, { lon: 2.36, lat: 48.87 }]]) {
        assert.ok(Math.abs(Math.abs(bulge(flightArc(a, b))) - ARC_MIN_BULGE) < 0.005, JSON.stringify([a, b]));
    }
    // Vers le pôle dans chaque hémisphère.
    const midLat = (a, b) => flightArc(a, b)[ARC_SEGMENTS / 2][1];
    assert.ok(midLat(PARIS, { lon: 21, lat: 48.86 }) > 49);
    assert.ok(midLat({ lon: 115, lat: -32 }, { lon: 151, lat: -32 }) < -33);
    // Plein nord : l'aller et le retour ne se superposent pas.
    const south = { lon: 2.35, lat: 30 };
    assert.ok(flightArc(PARIS, south)[24][0] > 2.35 && flightArc(south, PARIS)[24][0] < 2.35);
});

test('pas d’arc : bouts confondus, invalides, ou méridien 180 franchi', () => {
    assert.equal(flightArc(PARIS, { ...PARIS }), null);
    assert.equal(flightArc(PARIS, { lon: NaN, lat: 1 }), null);
    assert.equal(flightArc(PARIS, null), null);
    assert.equal(flightArc({ lon: 139.7, lat: 35.7 }, { lon: -118.2, lat: 34 }), null);
    assert.equal(flightArc({ lon: 0, lat: 0 }, { lon: 180, lat: 0 }), null);
});

const stop = (key, { lon, lat }, logId) => ({
    key, kind: 'find', type: 'Traditional Cache', lon, lat, logId, localTime: null,
});
const LYON = { lon: 4.84, lat: 45.76 };       // 390 km de Paris : ligne droite devinée
const TROYES = { lon: 4.08, lat: 48.3 };      // 140 km : voiture
const build = (points, overrides = [], options = {}) => buildParcoursTimeline(reconstructParcours({
    days: points.map((day, d) => ({
        date: `2025-07-1${2 + d}`, stops: day.map(([key, at], i) => stop(key, at, d * 10 + i + 1)),
    })),
    overrides,
}), options);
const pair = (to, legMode, options) => build([[['A', PARIS], ['B', to]]], legMode ? [{ key: 'leg:A>B', legMode }] : [], options).legs[0];

test('chronologie : un arc pour l’avion choisi ou deviné, pour lui seul', () => {
    assert.equal(pair(LYON).arc, true);
    assert.equal(pair(TROYES, 'plane').arc, true);
    assert.equal(pair(TROYES).path, undefined);
    for (const mode of ['straight', 'car', 'train', 'ferry']) assert.equal(pair(LYON, mode).path, undefined, mode);
    // Un vrai chemin (trace GPS du vol, points de passage) prime.
    const path = [[2.35, 48.86], [3, 47], [4.84, 45.76]];
    const tracked = pair(LYON, 'plane', { legPaths: new Map([['A>B', path]]) });
    assert.deepEqual([tracked.path, tracked.arc], [path, undefined]);
});

test('chronologie : les kilomètres et le mode ne changent pas, la tête suit l’arc', () => {
    const straight = build([[['A', PARIS], ['B', LYON]]], [{ key: 'leg:A>B', legMode: 'straight' }]);
    const flight = build([[['A', PARIS], ['B', LYON]]], [{ key: 'leg:A>B', legMode: 'plane' }]);
    const leg = flight.legs[0];
    assert.equal(leg.km, straight.legs[0].km);
    assert.equal(flight.totalKm, straight.totalKm);
    assert.equal(leg.mode, 'plane');
    assert.ok(Math.abs(leg.cum[leg.cum.length - 1] - leg.km) < 1e-9);
    const mid = (leg.startQ + leg.endQ) / 2;
    const head = headAt(flight, mid);
    const onLine = headAt(straight, (straight.legs[0].startQ + straight.legs[0].endQ) / 2);
    assert.ok(Math.hypot(head.lon - onLine.lon, head.lat - onLine.lat) > 0.3);
    assert.ok(Math.abs(stateAt(flight, mid).km - leg.km / 2) < 1e-6);
    assert.deepEqual(legPoints(flight, 0, 0.5).at(-1), [head.lon, head.lat]);
    assert.ok(Math.abs(parcoursTravelAt(flight).byMode.get('plane') - leg.km) < 1e-6);
});

test('entre deux journées : l’arc du vol choisi, rien pour une nuit', () => {
    const days = [[['A', PARIS]], [['B', NEW_YORK]]];
    const night = (legMode) => build(days, legMode ? [{ key: nightOverrideKey('2025-07-13'), legMode }] : []).legs[0];
    assert.equal(night('plane').arc, true);
    assert.equal(night('plane').km, night(null).km);
    assert.equal(night('train').path, undefined);
    assert.equal(night(null).path, undefined);
});

test('vue d’ensemble : l’arc tient dans le cadre', () => {
    const days = [[['A', PARIS]], [['B', NEW_YORK]]];
    const plain = overviewBox(build(days));
    const flight = overviewBox(build(days, [{ key: nightOverrideKey('2025-07-13'), legMode: 'plane' }]));
    assert.ok(flight[3] > plain[3] + 300_000);
    assert.deepEqual(flight.slice(0, 3), plain.slice(0, 3));
});

test('trait estimé : une droite ou un arc, pas un vrai chemin', () => {
    assert.deepEqual([pair(LYON), pair(TROYES),
        pair(LYON, null, { legPaths: new Map([['A>B', [[2.35, 48.86], [4.84, 45.76]]]]) })].map(isEstimatedLeg), [true, true, false]);
});
