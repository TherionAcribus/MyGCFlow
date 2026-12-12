// Réchauffage HTTP des tuiles de fond de carte (static/js/basemap_prefetch.mjs) :
// résolution des URLs de tuiles d'une vue (wrapX, déduplication, sources non
// tuilées) et déduplication LRU / absorption des erreurs du réchauffeur fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Le module utilise le global `ol` comme dans le navigateur : le bundle
// vendored est chargé avant son import.
vm.runInThisContext(
    fs.readFileSync(path.join(HERE, '..', '..', 'static', 'vendor', 'ol', 'ol.js'), 'utf8'),
    { filename: 'ol.js' },
);
const { tileUrlsForView, createTilePrefetcher } = await import('../../static/js/basemap_prefetch.mjs');

const TEMPLATE = 'https://example.com/{z}/{x}/{y}.png';
const PROJ = ol.proj.get('EPSG:3857');

function xyzSource() {
    return new ol.source.XYZ({ url: TEMPLATE });
}

// Extrait [z, x, y] d'une url du gabarit de test.
function parseTileUrl(url) {
    const m = url.match(/^https:\/\/example\.com\/(\d+)\/(\d+)\/(\d+)\.png$/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

test('tileUrlsForView : urls du gabarit, z arrondi, compte exact du range', () => {
    const source = xyzSource();
    const tileGrid = source.getTileGrid();
    const center = ol.proj.fromLonLat([2.3522, 48.8566]); // Paris
    const half = 30000;
    const extent = [center[0] - half, center[1] - half, center[0] + half, center[1] + half];
    const urls = tileUrlsForView({ source, tileGrid, extent, zoom: 10, pixelRatio: 1, projection: PROJ });
    assert.ok(urls.length > 1);
    // Le compte exact se calcule sur le range de la pyramide, pas en dur.
    const range = tileGrid.getTileRangeForExtentAndZ(extent, 10);
    const expected = (range.maxX - range.minX + 1) * (range.maxY - range.minY + 1);
    assert.equal(urls.length, expected);
    const parsed = urls.map(parseTileUrl);
    assert.ok(parsed.every(Boolean), 'toutes les urls suivent le gabarit');
    assert.ok(parsed.every(([z]) => z === 10), 'zoom 10 partout');
    assert.equal(new Set(urls).size, urls.length, 'aucun doublon');
});

test('tileUrlsForView : zoom borné à la pyramide et arrondi', () => {
    const source = xyzSource();
    const tileGrid = source.getTileGrid();
    const center = ol.proj.fromLonLat([2.3522, 48.8566]);
    const extent = [center[0] - 30000, center[1] - 30000, center[0] + 30000, center[1] + 30000];
    const urls = tileUrlsForView({ source, tileGrid, extent, zoom: 9.6, pixelRatio: 1, projection: PROJ });
    assert.ok(urls.every((u) => parseTileUrl(u)[0] === 10), '9.6 arrondi à 10');
});

test('tileUrlsForView : wrapX — x rebouclés dans [0, 2^z), pas de doublons', () => {
    const source = xyzSource();
    const tileGrid = source.getTileGrid();
    const z = 2;
    const halfWorld = 40075016.68557849 / 2;
    // Trois fois la largeur du monde : le range brut déborde forcément.
    const extent = [-halfWorld * 3, -10000000, halfWorld * 3, 10000000];
    const urls = tileUrlsForView({ source, tileGrid, extent, zoom: z, pixelRatio: 1, projection: PROJ });
    assert.ok(urls.length > 0);
    const parsed = urls.map(parseTileUrl);
    assert.ok(parsed.every(Boolean));
    assert.ok(parsed.every(([tz, x]) => tz === z && x >= 0 && x < 2 ** z),
        'x rebouclé dans la largeur du monde');
    assert.equal(new Set(urls).size, urls.length, 'aucun doublon');
    // Le rebouclage a réellement réduit le nombre d'urls : le range brut
    // couvre plus de colonnes que la largeur du monde.
    const raw = tileGrid.getTileRangeForExtentAndZ(extent, z);
    const rawCount = (raw.maxX - raw.minX + 1) * (raw.maxY - raw.minY + 1);
    assert.ok(urls.length < rawCount, 'urls dédupliquées par le rebouclage');
});

test('tileUrlsForView : source non tuilée → []', () => {
    const urls = tileUrlsForView({
        source: new ol.source.Vector(),
        tileGrid: null,
        extent: [0, 0, 1, 1],
        zoom: 5,
        pixelRatio: 1,
        projection: PROJ,
    });
    assert.deepEqual(urls, []);
});

// --- createTilePrefetcher ---------------------------------------------------

const realFetch = globalThis.fetch;

function mockFetch(behaviour = () => ({ ok: true, status: 200, blob: async () => new Blob() })) {
    const calls = [];
    globalThis.fetch = async (url, options) => {
        calls.push([url, options]);
        return behaviour(url);
    };
    return calls;
}

// Attend que les fetchs en vol soient terminés (poll court, borné).
async function settled(prefetcher) {
    for (let i = 0; i < 200 && prefetcher.pendingCount() > 0; i++) {
        await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(prefetcher.pendingCount(), 0, 'fetchs terminés');
}

test.after(() => {
    globalThis.fetch = realFetch;
});

test('warm : lance les urls nouvelles, déduplique en vol puis en récent', async () => {
    const calls = mockFetch();
    const p = createTilePrefetcher();
    assert.equal(p.warm(['u1', 'u2']), 2);
    assert.equal(p.warm(['u1', 'u2']), 0, 'en vol : rien de relancé');
    await settled(p);
    assert.equal(p.warm(['u1', 'u2']), 0, 'récent : rien de relancé');
    assert.equal(calls.length, 2, 'deux fetchs au total');
    assert.deepEqual(calls[0][1], { mode: 'cors', credentials: 'omit' });
    globalThis.fetch = realFetch;
});

test('warm : la valeur de retour sert de budget à l’appelant', async () => {
    mockFetch();
    const p = createTilePrefetcher();
    assert.equal(p.warm(['a', 'b', 'c']), 3);
    assert.equal(p.pendingCount(), 3);
    await settled(p);
    assert.equal(p.warm(['a', 'd']), 1, 'seule la nouvelle url compte');
    await settled(p);
    globalThis.fetch = realFetch;
});

test('warm : un 404 est consommé sans rejet ni erreur', async () => {
    let blobRead = false;
    mockFetch(() => ({ ok: false, status: 404, blob: async () => { blobRead = true; return new Blob(); } }));
    const p = createTilePrefetcher();
    assert.equal(p.warm(['absente']), 1);
    await settled(p);
    assert.equal(blobRead, true, 'corps consommé pour compléter l’entrée de cache');
    assert.equal(p.warm(['absente']), 0, 'une absence connue n’est pas redemandée');
    globalThis.fetch = realFetch;
});

test('warm : un rejet réseau est absorbé en silence', async () => {
    mockFetch(() => { throw new Error('réseau coupé'); });
    const p = createTilePrefetcher();
    assert.equal(p.warm(['casse']), 1);
    await settled(p);
    // L'url a été tentée : elle reste en `recent` (pari perdu, pas de repli).
    assert.equal(p.warm(['casse']), 0);
    globalThis.fetch = realFetch;
});

test('warm : éviction LRU au-delà de maxRecent', async () => {
    mockFetch();
    const p = createTilePrefetcher({ maxRecent: 3 });
    p.warm(['u1', 'u2', 'u3']);
    await settled(p);
    p.warm(['u4']);
    await settled(p);
    assert.equal(p.warm(['u1']), 1, 'u1 évincée (la plus ancienne)');
    await settled(p);
    // u1 relancée, elle a évincé u2 à son tour ; u3 et u4 restent récentes.
    const p2 = createTilePrefetcher({ maxRecent: 3 });
    p2.warm(['v1', 'v2', 'v3']);
    await settled(p2);
    p2.warm(['v4']);
    await settled(p2);
    assert.equal(p2.warm(['v2']), 0, 'v2 encore récente');
    assert.equal(p2.warm(['v3']), 0, 'v3 encore récente');
    globalThis.fetch = realFetch;
});
