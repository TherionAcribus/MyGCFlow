// Points de passage des trajets : plafond et composition purs, partagés par
// le plan (parcours_plan.mjs) et la répartition au réordonnancement
// (parcours_leg_split.mjs). Aucune dépendance au DOM : testé sous Node.
//
// Le plafond ne vient pas directement des fournisseurs : les requêtes sont
// déjà découpées à 50 points au plus (limite openrouteservice, borne commune
// retenue ; OSRM rend la sienne configurable côté serveur). 100 points de passage
// suffisent à dessiner un sentier sinueux à la main tout en bornant le coût
// d'un trajet à 101 tronçons — trois lots de calcul quand tout est routable,
// davantage seulement si la bissection des tronçons sans route intervient —
// et la taille de son ajustement. La même valeur est validée côté serveur par
// parcours_store.py — les deux constantes sont comparées dans les tests.
export const MAX_VIA_POINTS = 100;

function copyViaPoint(point) {
    return Array.isArray(point) && point.length >= 2
        && Number.isFinite(point[0]) && Number.isFinite(point[1])
        ? point.slice(0, 3) : null;
}

// Ajoute les points `drawn` à la suite des points déjà posés `existing`,
// sans muter les listes reçues. Retourne { via, added, dropped, roomBefore } :
// les points au-delà du plafond ne sont pas retenus (`dropped` les compte) —
// le plan évite en pratique de les poser, mais la composition reste sûre si
// l'état a changé pendant le geste.
export function appendDrawnVia(existing, drawn, { max = MAX_VIA_POINTS } = {}) {
    const base = (Array.isArray(existing) ? existing : []).map(copyViaPoint).filter(Boolean);
    const points = (Array.isArray(drawn) ? drawn : []).map(copyViaPoint).filter(Boolean);
    const roomBefore = Math.max(0, max - base.length);
    const kept = points.slice(0, roomBefore);
    return {
        via: [...base, ...kept],
        added: kept.length,
        dropped: points.length - kept.length,
        roomBefore,
    };
}
