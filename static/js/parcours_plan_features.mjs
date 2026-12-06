// Features du plan du parcours pour les traces GPS et les tracés prévus
// (renderLayer de parcours_plan.mjs) : une ligne par segment, géométrie
// reprojetée en coordonnées carte.
//
// Ces features ne dépendent que des segments de la trace ou du tracé :
// jamais de la sélection, du survol, des ajustements ni d'un réglage —
// leur style est fixe (`trackStyle` de parcours_paints.mjs, `plannedStyle`
// de parcours_plan.mjs). Or une trace peut porter des dizaines de milliers
// de points, projetés un à un, et renderLayer reconstruit tout à chaque
// geste (ajustement, point de passage, itinéraire arrivé…) : le coût de la
// projection y est payé en plein alors que la donnée n'a pas bougé.
//
// Les objets trace/tracé viennent d'une réponse du serveur et ne sont
// jamais mutés en place : une relecture (envoi ou retrait d'un fichier,
// changement de parcours) les remplace entièrement. L'identité de l'objet
// est donc une clé de cache sûre, en WeakMap pour être libérée avec lui —
// aucune invalidation explicite à maintenir.
//
// Aucune dépendance au DOM ; `ol` global, comme dans le navigateur —
// importable sous Node en chargeant d'abord static/vendor/ol/ol.js
// (tests/js/parcours_plan_features.test.mjs, tools/parcours_plan_bench.mjs).

const trackCache = new WeakMap();
const plannedCache = new WeakMap();

// Une feature `role` par segment d'au moins deux points, reprojeté — les
// mêmes objets sont rendus à chaque appel tant que la trace/ le tracé est
// le même objet : la source les retire puis les ré-ajoute sans les refaire.
function lineFeatures(segments, properties) {
    const features = [];
    for (const segment of segments || []) {
        if (segment.length < 2) continue;
        features.push(new ol.Feature({
            ...properties,
            geometry: new ol.geom.LineString(segment.map((p) => ol.proj.fromLonLat([p[0], p[1]]))),
        }));
    }
    return features;
}

// Features d'une trace GPS (rôle `track`), mémoïsées sur l'objet trace.
export function buildTrackFeatures(track) {
    let cached = trackCache.get(track);
    if (!cached) {
        cached = lineFeatures(track.segments, { role: 'track' });
        trackCache.set(track, cached);
    }
    return cached;
}

// Features d'un tracé prévu (rôle `planned`, `plannedId` pour le relevé),
// mémoïsées sur l'objet tracé.
export function buildPlannedFeatures(route) {
    let cached = plannedCache.get(route);
    if (!cached) {
        cached = lineFeatures(route.segments, { role: 'planned', plannedId: route.id });
        plannedCache.set(route, cached);
    }
    return cached;
}
