// Vignettes de la galerie des fonds 3D (survol3d_thumbs.mjs) : chaque fond a
// sa tuile d'échantillon sur le même carreau, 'auto' compose les deux fonds
// qu'il choisit, la clé Stadia est portée par les URLs qui en relèvent.
import test from 'node:test';
import assert from 'node:assert/strict';

import { thumbParts, thumbTiles, GALLERY_BASEMAPS } from '../../static/js/survol3d_thumbs.mjs';

const TILE = /11\/1063\/729/;

test('chaque fond simple a exactement une tuile, sur le carreau commun', () => {
    // EOX est vérifié à part : son gabarit WMTS inverse y et x.
    for (const id of GALLERY_BASEMAPS.filter((x) => x !== 'auto' && x !== 'eoxSatellite2016')) {
        const urls = thumbTiles(id);
        assert.equal(urls.length, 1, id);
        assert.match(urls[0], TILE, `${id} : ${urls[0]}`);
    }
    assert.equal(thumbTiles('eoxSatellite2016').length, 1);
});

test('les fonds IGN passent par le relais de l application', () => {
    assert.match(thumbTiles('ignOrtho')[0], /^\/survol3d\/tiles\/ign\/ortho\//);
    assert.match(thumbTiles('ignPlan')[0], /^\/survol3d\/tiles\/ign\/plan\//);
});

test('auto compose photos IGN et Outdoors, dans cet ordre', () => {
    const urls = thumbTiles('auto');
    assert.equal(urls.length, 2);
    assert.match(urls[0], /^\/survol3d\/tiles\/ign\/ortho\//);
    assert.match(urls[1], /tiles\.stadiamaps\.com\/tiles\/outdoors\//);
    assert.match(urls[1], TILE);
});

test('la cle Stadia est portee par les tuiles Stadia, pas par les autres', () => {
    assert.match(thumbTiles('stadiaOutdoors', { stadiaKey: 'la clé' })[0], /api_key=la%20cl%C3%A9/);
    assert.doesNotMatch(thumbTiles('ignOrtho', { stadiaKey: 'la clé' })[0], /api_key/);
});

test('un id inconnu ne produit aucune tuile', () => {
    assert.deepEqual(thumbTiles('nope'), []);
});

test('eox inverse y et x dans son gabarit — la substitution reste juste', () => {
    const url = thumbTiles('eoxSatellite2016')[0];
    assert.match(url, /GoogleMapsCompatible\/11\/729\/1063\.jpg/);
});

test('chaque tuile porte l icone Tabler de son repli visuel, évocatrice du fond', () => {
    // Le repli d'une vignette en erreur montre l'icône de SON fond — les
    // classes sont celles du sous-ensemble Tabler régénéré
    // (generate_icons_subset.py scanne les .mjs).
    const icons = Object.fromEntries(GALLERY_BASEMAPS.filter((x) => x !== 'auto')
        .map((id) => [id, thumbParts(id)[0].icon]));
    assert.equal(icons.ignOrtho, 'ti-photo');
    assert.equal(icons.ignPlan, 'ti-map-2');
    assert.equal(icons.stadiaOutdoors, 'ti-trekking');
    assert.equal(icons.stamenTerrain, 'ti-mountain');
    assert.equal(icons.eoxSatellite2016, 'ti-satellite');
});

test('auto porte les icones de ses deux fonds, dans le même ordre que ses tuiles', () => {
    // Chaque moitié replie indépendamment sur l'icône de son fond.
    const parts = thumbParts('auto');
    assert.equal(parts.length, 2);
    assert.equal(parts[0].icon, 'ti-photo');
    assert.equal(parts[1].icon, 'ti-trekking');
});

test('thumbTiles reste la projection des seules URL de thumbParts', () => {
    for (const id of GALLERY_BASEMAPS) {
        assert.deepEqual(thumbTiles(id), thumbParts(id).map((part) => part.url), id);
    }
});
