// Annulation d'un chargement de tuile custom à la destruction de la tuile.
//
// Fait OpenLayers 10 (vérifié dans static/vendor/ol/ol.js, OL 10.6) : le cache
// de tuiles du renderer évince par `deleteOldest()` → `pop()` + `dispose()` —
// une tuile évincée (plus affichée, navigation rapide, vol de caméra) est
// **détruite** via la méthode publique `dispose()` de la classe Disposable.
// C'est le seul signal auquel un chargement custom (fetch dans une
// tileLoadFunction, cf. ignTileLoader de basemaps.js) peut se brancher pour
// annuler sa requête : sans lui, les tuiles abandonnées continuent à être
// téléchargées, décodées et transformées — gaspillage pur de bande passante
// et de CPU.
//
// Mécanisme : le patch est posé **une seule fois** par tuile et chaîne le
// dispose antérieur ; le controller de la tentative courante est stocké sur
// la tuile elle-même (`tile[CTRL_PROP]`). En effet, `tile.load()` ré-invoke
// la tileLoadFunction à chaque relance (tile_retry.mjs) : sans ce stockage,
// chaque relance empilerait une couche de dispose supplémentaire et le patch
// ne verrait que le controller de la première tentative. Avec le stockage,
// la nouvelle tentative remplace simplement le controller pointé — le patch
// unique aborte toujours la tentative **courante**. Un dispose() arrivé
// entre deux tentatives aborte le controller de l'ancienne (déjà morte ou
// remplacée) : sans effet de bord, abort() est idempotent.
//
// Module pur : aucune dépendance au DOM, à `ol` ni aux modules de l'app —
// la tuile est manipulée en duck-typing (dispose()). Testable sous Node
// (tests/js/tile_dispose_abort.test.mjs).

// Propriété de la tuile portant le controller de la tentative courante.
// Nommée par module pour rester privée d'usage : seul ce module y touche.
const CTRL_PROP = '_disposeAbortController';
// Marqueur du patch posé, pour ne pas empiler les surcharges.
const PATCH_PROP = '_disposeAbortPatched';

// Branche `controller.abort()` sur la destruction de `tile` : au prochain
// `tile.dispose()`, le controller de la tentative alors courante est aborté,
// puis le dispose antérieur est appelé (chaînage — la destruction OpenLayers
// doit avoir lieu). Sans effet si la tuile n'a pas de méthode dispose
// (canard incomplet : rien à brancher).
export function abortOnDispose(tile, controller) {
    if (!tile || typeof tile.dispose !== 'function') return;
    // Toujours mettre à jour le controller pointé, même si le patch est déjà
    // posé : c'est lui qui rend la relance correcte sans empilement.
    tile[CTRL_PROP] = controller;
    if (tile[PATCH_PROP]) return;
    const originalDispose = tile.dispose.bind(tile);
    tile[PATCH_PROP] = true;
    tile.dispose = () => {
        // Le controller de la tentative courante — pas celui de la pose du
        // patch, qui peut être celui d'une tentative depuis remplacée.
        tile[CTRL_PROP]?.abort();
        originalDispose();
    };
}
