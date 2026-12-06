// Features mémoïsées des traces GPS et tracés prévus du plan du parcours
// (static/js/parcours_plan_features.mjs) : construction reprojetée, part
// mémoïsée (identité de l'objet trace/tracé) et remise en source des mêmes
// objets — le mécanisme qui épargne leur reconstruction à chaque geste.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Le module utilise le global `ol` comme dans le navigateur : le bundle
// vendored est chargé avant son import (aucun DOM requis pour Feature,
// géométries, projection et source).
vm.runInThisContext(
    fs.readFileSync(path.join(HERE, '..', '..', 'static', 'vendor', 'ol', 'ol.js'), 'utf8'),
    { filename: 'ol.js' },
);
const { buildPlannedFeatures, buildTrackFeatures } = await import('../../static/js/parcours_plan_features.mjs');

const SEGMENTS = [
    [[6.0, 45.9, 100], [6.01, 45.91, 110], [6.02, 45.92, 120]],
    [[6.1, 46.0, 200], [6.11, 46.01, 210]],
];
const track = (segments = SEGMENTS, id = 1) => ({ id, name: 'trace.gpx', segments, pointCount: segments.flat().length });

test('traces : une feature par segment, géométrie reprojetée', () => {
    const features = buildTrackFeatures(track());
    assert.equal(features.length, 2);
    assert.ok(features.every((f) => f.get('role') === 'track'));
    const coords = features[0].getGeometry().getCoordinates();
    assert.equal(coords.length, 3);
    assert.deepEqual(coords[0], ol.proj.fromLonLat([6.0, 45.9]));
    assert.deepEqual(coords[2], ol.proj.fromLonLat([6.02, 45.92]));
});

test('traces : segments de moins de deux points ignorés', () => {
    const features = buildTrackFeatures(track([[[6.0, 45.9, 100]], [], SEGMENTS[0]]));
    assert.equal(features.length, 1);
});

test('tracés prévus : rôle et plannedId, géométrie reprojetée', () => {
    const features = buildPlannedFeatures({ id: 7, name: 'prevu.gpx', segments: [SEGMENTS[0]] });
    assert.equal(features.length, 1);
    assert.equal(features[0].get('role'), 'planned');
    assert.equal(features[0].get('plannedId'), 7);
    assert.deepEqual(features[0].getGeometry().getCoordinates()[1], ol.proj.fromLonLat([6.01, 45.91]));
});

test('mémoïsation : même objet trace → mêmes objets features', () => {
    const t = track();
    const first = buildTrackFeatures(t);
    const again = buildTrackFeatures(t);
    assert.equal(again, first);
    assert.equal(again[0], first[0]);
});

test('invalidation : objet trace remplacé (relecture) → features reconstruites', () => {
    const first = buildTrackFeatures(track());
    const reread = buildTrackFeatures(track());
    assert.notEqual(reread, first);
    assert.notEqual(reread[0], first[0]);
    // … mais géométriquement identiques (le rendu ne change pas).
    assert.deepEqual(
        reread[0].getGeometry().getCoordinates(),
        first[0].getGeometry().getCoordinates(),
    );
});

test('tracés prévus : mémoïsés eux aussi', () => {
    const route = { id: 2, name: 'p.gpx', segments: SEGMENTS };
    assert.equal(buildPlannedFeatures(route), buildPlannedFeatures(route));
    assert.notEqual(buildPlannedFeatures({ ...route }), buildPlannedFeatures(route));
});

test('les mêmes objets features repassent par clear + addFeatures de la source', () => {
    // Usage du plan : la source est vidée à chaque geste puis remplie —
    // les objets mémoïsés doivent s'y prêter sans copie ni reconstruction.
    const t = track();
    const features = buildTrackFeatures(t);
    const source = new ol.source.Vector();
    source.addFeatures(features);
    source.clear();
    assert.equal(source.getFeatures().length, 0);
    source.addFeatures(buildTrackFeatures(t));
    assert.equal(source.getFeatures().length, 2);
    assert.ok(source.getFeatures().every((f) => features.includes(f)));
});
