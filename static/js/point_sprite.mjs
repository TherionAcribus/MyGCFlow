// Sprite des pictogrammes de caches : correspondance type → case de la
// feuille, partagée par la couche WebGL de la carte principale
// (point_webgl_style.js — repli quand la méta ne la porte pas) et le survol
// 3D (survol3d_map.js), qui y découpe les cases pour ses images d'étapes.
// La géométrie de la feuille (positions, tailles) vit dans ui.js (ICON_SETS)
// et parvient aux deux par `point.sprite.map`.

// Mapping des valeurs `cache_type` des données → clés du sprite.
export const TYPE_TO_SPRITE_KEY = {
    'Traditional Cache': 'trad',
    'Multi-cache': 'multi',
    'Mystery Cache': 'myst',
    'Unknown Cache': 'unknown',
    'Letterbox Hybrid': 'letterbox',
    'Event Cache': 'event',
    'Mega-Event Cache': 'mega',
    'Giga-Event Cache': 'giga',
    'Earthcache': 'earth',
    'Virtual Cache': 'virtual',
    'Wherigo Cache': 'wherigo',
    // Aucune feuille n'a de case « lab » : sans cet alias, les Labs prenaient
    // la première icône de la feuille (Traditional).
    'Lab Cache': 'adventurelab',
    'Adventure Lab': 'adventurelab',
    'Cache In Trash Out Event': 'cito',
    'Community Celebration Event': 'event',
    'Geocaching HQ Block Party': 'hq',
    'GPS Adventures Exhibit': 'maze',
    'Locationless (Reverse) Cache': 'locationless',
    'Webcam Cache': 'webcam',
};

// Clé de sprite d'un type de cache dans le jeu `iconSet` — le jeu « smiley »
// ramène tout au smiley de trouvaille, comme la couche WebGL.
export function spriteKeyFor(cacheType, iconSet) {
    if (!cacheType) return null;
    if (iconSet === 'smiley') return 'found';
    return TYPE_TO_SPRITE_KEY[cacheType] || null;
}

// Chargement mémoïsé de la feuille, par URL — une seule requête quel que
// soit le nombre d'appels tant qu'elle n'est pas arrivée.
const loads = new Map();
export function loadSpriteImage(url) {
    if (!url) return Promise.resolve(null);
    if (!loads.has(url)) {
        loads.set(url, new Promise((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => resolve(null);
            img.src = url;
        }));
    }
    return loads.get(url);
}
