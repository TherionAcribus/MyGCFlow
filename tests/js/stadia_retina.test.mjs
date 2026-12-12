// Verrouille le comportement de l'option `retina` d'ol.source.StadiaMaps dans
// le bundle vendored (OpenLayers 10.6), dont dépendent les fonds Stadia de
// basemaps.js : tuiles @2x nettes en capture vidéo haute densité et sur écrans
// HiDPI. Si OpenLayers est un jour mis à jour et que l'option change de
// comportement, ce test casse — et il faudra revoir basemaps.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Le bundle vendored pose le global `ol` comme dans le navigateur.
vm.runInThisContext(
    fs.readFileSync(path.join(HERE, '..', '..', 'static', 'vendor', 'ol', 'ol.js'), 'utf8'),
    { filename: 'ol.js' },
);

const PROJ = ol.proj.get('EPSG:3857');
const TILE_COORD = [9, 254, 184]; // bassin d'Arcachon, comme les vignettes

// URL de tuile produite par une source Stadia pour un tileCoord quelconque.
function tileUrlOf(source) {
    const url = source.getTileUrlFunction()(TILE_COORD, 1, PROJ);
    assert.ok(url, 'la source produit une url');
    return url;
}

test('StadiaMaps retina:true — stamen_toner_lite produit une url @2x', () => {
    const source = new ol.source.StadiaMaps({ layer: 'stamen_toner_lite', retina: true });
    assert.ok(tileUrlOf(source).includes('@2x'), 'url en @2x');
    // tilePixelRatio 2 : OpenLayers rend les tuiles 512 px à leur taille
    // logique au lieu de les agrandir — c'est ce qui les garde nettes.
    assert.equal(source.getTilePixelRatio(1), 2, 'tilePixelRatio 2');
});

test('StadiaMaps retina:true — stamen_terrain produit une url @2x', () => {
    const source = new ol.source.StadiaMaps({ layer: 'stamen_terrain', retina: true });
    assert.ok(tileUrlOf(source).includes('@2x'), 'url en @2x');
});

test("StadiaMaps retina:true — outdoors produit une url @2x", () => {
    const source = new ol.source.StadiaMaps({ layer: 'outdoors', retina: true });
    assert.ok(tileUrlOf(source).includes('@2x'), 'url en @2x');
});

test("StadiaMaps retina:true — stamen_watercolor n'a PAS de variante @2x", () => {
    // Documente pourquoi l'aquarelle est exclue de la recette retina de
    // basemaps.js : même avec retina:true, Stadia ne sert pas d'@2x pour ce
    // layer (table interne du bundle : retina false) — l'option y serait morte.
    const source = new ol.source.StadiaMaps({ layer: 'stamen_watercolor', retina: true });
    assert.ok(!tileUrlOf(source).includes('@2x'), "pas d'@2x même avec retina:true");
});

test('StadiaMaps sans retina — pas d\'@2x (comportement antérieur)', () => {
    const source = new ol.source.StadiaMaps({ layer: 'stamen_toner_lite' });
    assert.ok(!tileUrlOf(source).includes('@2x'), 'url en 1x sans l\'option');
    assert.equal(source.getTilePixelRatio(1), 1, 'tilePixelRatio 1');
});

// Verrouille l'assemblage de la clé API dans l'url du bundle vendored :
// `?api_key=` vient APRÈS l'extension (…/{y}@2x.png?api_key=…), donc les deux
// marqueurs doivent cohabiter. La clé est posée par la fabrique de basemaps.js
// quand l'utilisateur en a enregistré une (préférence globale stadia_api_key).
test('StadiaMaps apiKey — api_key dans l\'url, après le @2x', () => {
    const source = new ol.source.StadiaMaps({ layer: 'outdoors', retina: true, apiKey: 'CLEF' });
    const url = tileUrlOf(source);
    assert.ok(url.includes('api_key=CLEF'), 'api_key dans l\'url');
    assert.ok(url.includes('@2x'), 'retina toujours actif');
    assert.ok(url.indexOf('@2x') < url.indexOf('api_key=CLEF'), 'le ?api_key= vient après l\'extension');
});

test('StadiaMaps sans apiKey — pas d\'api_key dans l\'url', () => {
    const source = new ol.source.StadiaMaps({ layer: 'outdoors', retina: true });
    assert.ok(!tileUrlOf(source).includes('api_key'), 'pas de paramètre api_key');
});

test('StadiaMaps apiKey vide — pas de paramètre api_key (retrait de la clé)', () => {
    // basemaps.js passe la clé trimée : une chaîne vide ne doit produire
    // aucun paramètre (comportement falsy du bundle).
    const source = new ol.source.StadiaMaps({ layer: 'outdoors', retina: true, apiKey: '' });
    assert.ok(!tileUrlOf(source).includes('api_key'), 'chaîne vide = pas de paramètre');
});
