// Profil d'altitude de la page Parcours (static/js/parcours_elevation.mjs).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconstructParcours } from '../../static/js/parcours_reconstruct.mjs';
import { buildParcoursTimeline } from '../../static/js/parcours_timeline.mjs';
import {
    ELEVATION_HYSTERESIS_M,
    buildElevationProfile,
    elevationLegIndexes,
    elevationLegSignature,
    elevationPositionAt,
    elevationRequests,
    sampleElevationLeg,
} from '../../static/js/parcours_elevation.mjs';

const DEG_PER_100M = 0.1 / (111.195 * Math.cos(45 * Math.PI / 180));
const stop = (key, x, extra = {}) => ({
    key, code: key, kind: 'find', type: 'Traditional Cache', lon: 5 + x * DEG_PER_100M, lat: 45,
    logId: null, localTime: null, ...extra,
});

// Journée 1 : 400 m à pied, 30 km en voiture, 400 m à pied ; nuit ;
// journée 2 : 400 m à pied. Legs : 0 pied, 1 voiture, 2 pied, 3 nuit, 4 pied.
function timeline() {
    return buildParcoursTimeline(reconstructParcours({
        days: [
            { date: '2025-07-12', stops: [stop('A', 308), stop('B', 304), stop('C', 4), stop('D', 0)] },
            { date: '2025-07-13', stops: [stop('E', -4), stop('F', -8)] },
        ],
    }));
}

// Altitude « réelle » d'un point : 4 000 m + 10 m par 100 m vers l'ouest
// depuis la longitude 5 (une pente régulière), plus `offset` — A (30,8 km
// plus à l'est) est à 920 m, F à 4 080 m ; la voiture « monte » de 3 000 m
// entre B et C sans que le profil le compte.
const ramp = (tl, offset = () => 0) => (index) => sampleElevationLeg(tl, index).points
    .map(([lon]) => 4000 + ((5 - lon) / DEG_PER_100M) * 10 + offset(index));

test('trajets du profil : à pied et à vélo, ni voiture ni nuit', () => {
    const tl = timeline();
    assert.deepEqual(tl.legs.map((l) => (l.night ? 'night' : l.km > 1 ? 'car' : 'walk')),
        ['walk', 'car', 'walk', 'night', 'walk']);
    assert.deepEqual(elevationLegIndexes(tl), [0, 2, 4]);
});

test('échantillons : pas de ~30 m, extrémités sur les étapes', () => {
    const tl = timeline();
    const s = sampleElevationLeg(tl, 0);
    assert.equal(s.points.length, 15);
    assert.ok(Math.abs(s.km - 0.4) < 1e-3);
    assert.ok(Math.abs(s.d.at(-1) - s.km) < 1e-9);
    const a = tl.stops[tl.legs[0].from];
    const b = tl.stops[tl.legs[0].to];
    assert.deepEqual(s.points[0], [a.lon, a.lat]);
    assert.ok(Math.abs(s.points.at(-1)[0] - b.lon) < 1e-9);
    // Un chemin (trace, itinéraire) est suivi, pas la ligne droite.
    const leg = tl.legs[0];
    const mid = [(a.lon + b.lon) / 2, 45.001];
    const bent = { ...tl, legs: [{ ...leg, path: [[a.lon, a.lat], mid, [b.lon, b.lat]] }] };
    const sb = sampleElevationLeg(bent, 0);
    assert.ok(sb.km > s.km);
    assert.ok(Math.max(...sb.points.map((p) => p[1])) > 45.0009);
});

test('profil : distances mises bout à bout, coupures nommées, journées', () => {
    const tl = timeline();
    const p = buildElevationProfile(tl, ramp(tl));
    assert.equal(p.pending, 0);
    assert.equal(p.missing, 0);
    assert.ok(Math.abs(p.km - 1.2) < 1e-3);
    assert.deepEqual(p.legs.map((l) => l.index), [0, 2, 4]);
    assert.deepEqual(p.breaks.map((b) => [Math.round(b.d * 10) / 10, b.mode]), [[0.4, 'car'], [0.8, 'night']]);
    assert.deepEqual(p.days.map((d) => [Math.round(d.d * 10) / 10, d.day]), [[0, 0], [0.8, 1]]);
    // Pente régulière vers l'ouest : chaque trajet monte de 40 m.
    assert.ok(Math.abs(p.ascent - 120) < 2, p.ascent);
    assert.equal(p.descent, 0);
    assert.ok(Math.abs(p.max - p.points.at(-1).e) < 1e-9);
});

test("l'écart d'altitude à une coupure n'est ni monté ni descendu", () => {
    const tl = timeline();
    // Après la voiture, on repart 400 m plus haut ; après la nuit, 300 m plus bas.
    const p = buildElevationProfile(tl, ramp(tl, (index) => (index === 2 ? 400 : index === 4 ? 100 : 0)));
    assert.ok(Math.abs(p.ascent - 120) < 2, p.ascent);
    assert.equal(p.descent, 0);
});

test('hystérésis : le bruit du modèle de terrain ne monte pas', () => {
    const tl = timeline();
    const noisy = (index) => sampleElevationLeg(tl, index).points.map((_, i) => 200 + (i % 2 ? 2 : -2));
    const p = buildElevationProfile(tl, noisy);
    assert.ok(2 * 2 > ELEVATION_HYSTERESIS_M);
    assert.equal(p.ascent, 0);
    assert.equal(p.descent, 0);
});

test('altitudes manquantes : trajet en attente, points sans altitude', () => {
    const tl = timeline();
    const full = ramp(tl);
    const p = buildElevationProfile(tl, (index) => {
        if (index === 2) return null;
        const values = full(index);
        if (index === 4) values[3] = null;
        return values;
    });
    assert.equal(p.pending, 1);
    assert.equal(p.missing, 15 + 1);
    assert.ok(p.points.slice(p.legs[1].start, p.legs[1].end + 1).every((pt) => pt.e === null));
});

test('position de la tête : trajet doux, voiture, étapes, repos', () => {
    const tl = timeline();
    const p = buildElevationProfile(tl, ramp(tl));
    const [walk1, car, walk2] = tl.legs;
    // Repos : bout du profil.
    const rest = elevationPositionAt(p, tl);
    assert.ok(Math.abs(rest.d - p.km) < 1e-9);
    assert.ok(Math.abs(rest.ascent - p.ascent) < 1e-9);
    assert.ok(Math.abs(rest.e - 4080) < 1, rest.e);
    // Avant tout départ : au pied du premier trajet doux, rien de gravi.
    const start = elevationPositionAt(p, tl, tl.stops[0].q);
    assert.equal(start.d, 0);
    assert.ok(Math.abs(start.e - 920) < 1, start.e);
    assert.equal(start.ascent, 0);
    // Au milieu du premier trajet : en mouvement, entre 0 et 400 m.
    const mid = elevationPositionAt(p, tl, (walk1.startQ + walk1.endQ) / 2);
    assert.equal(mid.moving, true);
    assert.ok(mid.d > 0.05 && mid.d < 0.35, mid.d);
    assert.ok(mid.e > 925 && mid.e < 955, mid.e);
    // À l'étape B (arrivée à pied) : altitude du bout du trajet.
    const atB = elevationPositionAt(p, tl, tl.stops[1].q);
    assert.ok(Math.abs(atB.d - 0.4) < 1e-3);
    assert.ok(Math.abs(atB.e - 960) < 1, atB.e);
    // En voiture : la tête attend au bout du trajet doux, altitude inconnue.
    const driving = elevationPositionAt(p, tl, (car.startQ + car.endQ) / 2);
    assert.equal(driving.moving, false);
    assert.ok(Math.abs(driving.d - 0.4) < 1e-3);
    assert.equal(driving.e, null);
    assert.ok(Math.abs(driving.ascent - 40) < 1);
    assert.equal(driving.max, atB.e);
    // À l'étape C, arrivée en voiture : toujours inconnue.
    assert.equal(elevationPositionAt(p, tl, tl.stops[2].q).e, null);
    // Sur le second trajet doux : la distance reprend à 400 m.
    const walking = elevationPositionAt(p, tl, (walk2.startQ + walk2.endQ) / 2);
    assert.ok(walking.d > 0.45 && walking.d < 0.75, walking.d);
    assert.ok(walking.e !== null);
});

test('requêtes : trajets sans altitudes seulement, par lots', () => {
    const tl = timeline();
    const all = elevationRequests(tl, () => false);
    assert.equal(all.length, 1);
    assert.deepEqual(all[0].legs.map((l) => l.index), [0, 2, 4]);
    assert.equal(all[0].points.length, 45);
    const known = new Set([elevationLegSignature(tl, 2)]);
    const rest = elevationRequests(tl, (sig) => known.has(sig));
    assert.deepEqual(rest.flatMap((b) => b.legs.map((l) => l.index)), [0, 4]);
    const small = elevationRequests(tl, () => false, 20);
    assert.equal(small.length, 3);
    assert.deepEqual(small.map((b) => b.points.length), [15, 15, 15]);
    // Signature : stable d'une chronologie à l'autre, change avec le chemin.
    assert.equal(elevationLegSignature(timeline(), 0), elevationLegSignature(tl, 0));
    const moved = { ...tl, legs: tl.legs.map((l, i) => (i ? l : { ...l, path: [[5, 45], [5.001, 45.001], [5.002, 45]] })) };
    assert.notEqual(elevationLegSignature(moved, 0), elevationLegSignature(tl, 0));
});

test('signature : deux détours miroirs de même longueur ne partagent pas un profil', () => {
    const tl = timeline();
    const leg = tl.legs[0];
    const a = tl.stops[leg.from];
    const b = tl.stops[leg.to];
    const mid = (a.lon + b.lon) / 2;
    // Détour au nord vs au sud : mêmes étapes, même nombre de points, même
    // km de trajet — bouts, compte et longueur ne peuvent pas les distinguer,
    // seule la forme les sépare ; pourtant les altitudes de l'un ne valent
    // pas pour l'autre.
    const shape = (lat) => tl.legs.map((l, i) => (i ? l : { ...l, path: [[a.lon, a.lat], [mid, lat], [b.lon, b.lat]] }));
    const north = { ...tl, legs: shape(45.001) };
    const south = { ...tl, legs: shape(44.999) };
    assert.notEqual(elevationLegSignature(north, 0), elevationLegSignature(south, 0));
    // Le chemin inchangé garde sa signature (pas de redemande en rafale).
    const again = { ...tl, legs: shape(45.001) };
    assert.equal(elevationLegSignature(north, 0), elevationLegSignature(again, 0));
    // Un point intérieur déplacé d'une marche (≈ 1 m) suffit.
    const nudged = { ...tl, legs: shape(45.00101) };
    assert.notEqual(elevationLegSignature(north, 0), elevationLegSignature(nudged, 0));
});
