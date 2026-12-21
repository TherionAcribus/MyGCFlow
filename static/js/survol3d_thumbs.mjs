// Vignettes de la galerie des fonds de la vue 3D (lot 8) : le MÊME carreau
// pour tous les fonds — massif du Mont-Blanc, zoom 11, terrain de survol par
// excellence — pour que les cartes soient directement comparables. Même
// convention que les vignettes de thèmes (theme_thumbs.js) : la tuile réelle
// du fond, demandée par la même fabrique que la carte (basemapDef de
// survol3d_map.js) — vignette et carte partagent ainsi le cache navigateur,
// et le relais IGN de l'application sert les fonds IGN.
//
// Module pur, sans DOM (tests/js/survol3d_thumbs.test.mjs).

import { basemapDef } from './survol3d_map.js';

const THUMB = Object.freeze({ z: 11, x: 1063, y: 729 });

// Fonds proposés par la galerie, dans l'ordre des cartes — 'auto' compris,
// qui n'est pas une recette de basemapDef : sa vignette est la composition
// des deux fonds qu'il choisit (photos IGN en France, Stadia Outdoors
// ailleurs), cf. thumbTiles.
export const GALLERY_BASEMAPS = Object.freeze(['auto', 'ignOrtho', 'ignPlan', 'stadiaOutdoors', 'stamenTerrain', 'eoxSatellite2016']);

// Tuile(s) d'échantillon d'un fond de la galerie, prêtes à poser sur des
// <img> : une pour les fonds simples, deux pour 'auto' — [photos IGN,
// Outdoors], la composition à gauche/droite raconte le choix automatique.
// Retourne un tableau vide pour un id inconnu.
export function thumbTiles(id, { stadiaKey = '' } = {}) {
    const at = (basemapId) => {
        const def = basemapDef(basemapId, { stadiaKey });
        return def.url
            .replace('{z}', THUMB.z)
            .replace('{x}', THUMB.x)
            .replace('{y}', THUMB.y);
    };
    if (id === 'auto') return [at('ignOrtho'), at('stadiaOutdoors')];
    if (!GALLERY_BASEMAPS.includes(id)) return [];
    return [at(id)];
}
