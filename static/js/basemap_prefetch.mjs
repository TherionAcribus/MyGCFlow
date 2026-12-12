// Préchauffage des tuiles de fond de carte avant un vol de caméra
// (prefetchBasemapTiles de basemaps.js).
//
// Pourquoi pas `source.getTile()` + `tile.load()` : depuis OpenLayers 10,
// le cache de tuiles a migré côté renderer — `getTile()` crée une tuile
// NEUVE à chaque appel, qui n'est rangée dans aucun cache partagé avec le
// rendu. La charger ne sert donc à rien pour l'affichage : le renderer
// redemandera sa propre tuile à l'atterrissage, et les échecs de ces tuiles
// fantômes alimentaient même tileErrorCount.
//
// Ce qui reste partagé entre le préchargement et le rendu : le cache HTTP
// du navigateur. Les tuiles réelles sont demandées en requêtes CORS
// anonymes (crossOrigin 'anonymous') ; un `fetch` équivalent (mode 'cors',
// credentials 'omit') remplit la même partition de cache, et la tuile
// demandée par le renderer à l'atterrissage y est alors servie. C'est un
// pari, pas une exigence : tout échec est absorbé en silence — le vrai
// chargement de la tuile à l'écran comptera ses propres erreurs.
//
// La déduplication (`recent`, LRU) est persistante : sans elle, chaque vol
// relancerait les mêmes requêtes pour des tuiles déjà réchauffées (le cache
// HTTP les aurait servies, mais autant épargner le réseau entièrement).
//
// Aucune dépendance au DOM ni aux modules de l'app ; `ol` global, comme
// dans le navigateur — importable sous Node en chargeant d'abord
// static/vendor/ol/ol.js (tests/js/basemap_prefetch.test.mjs).

// URLs des tuiles couvrant `extent` au niveau `zoom` (arrondi et borné à la
// pyramide de la source), telles que la source les demanderait au rendu.
// `getTileCoordForTileUrlFunction` applique le rebouclage du monde (wrapX) :
// x peut dépasser la largeur du monde dans le range, l'URL reste canonique.
// [] pour une source non tuilée (sans gabarit d'URL, ex. ol.source.Vector).
export function tileUrlsForView({ source, tileGrid, extent, zoom, pixelRatio, projection }) {
    if (!source || !tileGrid
        || typeof source.getTileUrlFunction !== 'function'
        || typeof source.getTileCoordForTileUrlFunction !== 'function') return [];
    const tileUrlFunction = source.getTileUrlFunction();
    if (typeof tileUrlFunction !== 'function') return [];
    const z = Math.min(tileGrid.getMaxZoom(),
        Math.max(tileGrid.getMinZoom(), Math.round(zoom)));
    const range = tileGrid.getTileRangeForExtentAndZ(extent, z);
    const seen = new Set();
    const urls = [];
    for (let x = range.minX; x <= range.maxX; x++) {
        for (let y = range.minY; y <= range.maxY; y++) {
            const coord = source.getTileCoordForTileUrlFunction([z, x, y]);
            if (!coord) continue;
            const url = tileUrlFunction(coord, pixelRatio, projection);
            if (!url || seen.has(url)) continue;
            seen.add(url);
            urls.push(url);
        }
    }
    return urls;
}

// Fabrique un réchauffeur de cache HTTP par fetch, fire-and-forget.
// `recent` retient les urls déjà demandées (ordre d'insertion = LRU, borné
// à maxRecent) ; `inflight` celles en cours. warm() ne lance que les urls
// nouvelles et retourne leur nombre, pour le budget de l'appelant.
export function createTilePrefetcher({ maxRecent = 2000 } = {}) {
    const recent = new Map();
    const inflight = new Map();

    function remember(url) {
        if (recent.has(url)) recent.delete(url);
        recent.set(url, true);
        // Les premières clés sont les plus anciennes : on évince en tête.
        while (recent.size > maxRecent) {
            recent.delete(recent.keys().next().value);
        }
    }

    return {
        warm(urls) {
            let launched = 0;
            for (const url of urls || []) {
                if (!url || inflight.has(url) || recent.has(url)) continue;
                remember(url);
                launched++;
                inflight.set(url, (async () => {
                    try {
                        const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
                        // 404 comprise : une absence connue est aussi mise en
                        // cache. Le corps doit être consommé pour que l'entrée
                        // de cache HTTP soit complète.
                        if (response.ok || response.status === 404) {
                            await response.blob();
                        }
                    } catch (_) {
                        // Pari perdu (réseau, HTTP) : silence — la tuile réelle
                        // comptera sa propre erreur si elle échoue à l'écran.
                    }
                })().finally(() => {
                    inflight.delete(url);
                }));
            }
            return launched;
        },
        pendingCount() {
            return inflight.size;
        },
    };
}
