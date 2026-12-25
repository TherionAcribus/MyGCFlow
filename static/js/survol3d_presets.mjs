// Préréglages visuels de la vue 3D (page Parcours) : Randonnée, Balade,
// Cinéma, Panorama et Grands voyages. Module pur, sans DOM
// (tests/js/survol3d_presets.test.mjs).
//
// Un préréglage est une recette complète, pas un mode verrouillé : il pose
// les réglages de la caméra ET de l'ambiance (relief, ombrage, ciel,
// éclairage — clés de la préférence `survol3d`), et tout ajustement manuel
// qui s'en écarte donne un style « Personnalisé » — l'état est toujours
// DÉRIVÉ des valeurs, jamais enregistré (même convention que le niveau
// d'animation de Mes poses). Le fond de carte et le globe n'y figurent pas :
// le fond est le choix de carte de l'utilisateur, le globe un mode de
// projection — hors recette.

// Valeurs de la préférence quand une clé n'a jamais été écrite — les mêmes
// replis que cameraOptions() de parcours_3d.js. Cinéma les porte exactement :
// une installation neuve est donc en Cinéma, et « Réinitialiser » y revient.
export const CAMERA_SETTING_DEFAULTS = Object.freeze({
    pitch: 62,
    zoom: 15.5,
    auto_zoom: true,
    orientation: 'follow',
    terrain: true,
    exaggeration: 1.0,
    hillshade: false,
    sky: true,
    lighting: true,
    smoothness: 'balanced',
});

export const CAMERA_PRESETS = Object.freeze({
    // Usage « à pied » : proche du chemin, relief naturel (pas d'exagération)
    // mais ombré pour rester lisible à basse hauteur, et caméra réactive qui
    // suit les lacets d'un sentier.
    randonnee: Object.freeze({
        pitch: 56, zoom: 16.2, auto_zoom: true, orientation: 'follow',
        terrain: true, exaggeration: 1.0, hillshade: true, sky: true, lighting: true,
        smoothness: 'reactive',
    }),
    // Proche du chemin, immersif : la caméra est basse et serre la tête —
    // le relief est accentué et ombré, il se lit à cette hauteur.
    balade: Object.freeze({
        pitch: 55, zoom: 16.2, auto_zoom: true, orientation: 'follow',
        terrain: true, exaggeration: 1.5, hillshade: true, sky: true, lighting: true,
        smoothness: 'balanced',
    }),
    // Équilibre du survol (les défauts).
    cinema: Object.freeze({ ...CAMERA_SETTING_DEFAULTS }),
    // Haut et large, carte stable au nord : lumière stable aussi — les
    // ombres qui voyagent avec l'heure y distrairaient du paysage.
    panorama: Object.freeze({
        pitch: 70, zoom: 14.6, auto_zoom: true, orientation: 'north',
        terrain: true, exaggeration: 1.2, hillshade: true, sky: true, lighting: false,
        smoothness: 'balanced',
    }),
    // Longues distances : cadre plus large, relief naturel, caméra qui suit
    // toujours le cap mais amortit fortement ses transitions — la carte
    // tourne moins souvent et plus lentement.
    voyage: Object.freeze({
        pitch: 68, zoom: 14.2, auto_zoom: true, orientation: 'follow',
        terrain: true, exaggeration: 1.0, hillshade: true, sky: true, lighting: false,
        smoothness: 'gentle',
    }),
});

export const CAMERA_PRESET_ORDER = Object.freeze(['randonnee', 'balade', 'cinema', 'panorama', 'voyage']);

// Familles des actions « Valeurs d'usine » : ensemble, elles partitionnent
// les clés des recettes (CAMERA_SETTING_DEFAULTS) — ni le fond de carte ni
// le globe, qui restent hors recettes (un choix de carte, un mode de
// projection). La caméra vit dans Animation › Caméra, l'ambiance dans
// Style › Cartes.
export const CAMERA_KEYS = Object.freeze(['pitch', 'zoom', 'auto_zoom', 'orientation', 'smoothness']);
export const AMBIANCE_KEYS = Object.freeze(['terrain', 'exaggeration', 'hillshade', 'sky', 'lighting']);

// Tolérances de comparaison : le curseur d'inclinaison avance par pas de 1°,
// celui du zoom par pas de 0,1 — les nombres flottants lus des contrôles
// ne sont pas toujours exactement ceux du pas affiché.
const PITCH_EPSILON = 0.5;
const ZOOM_EPSILON = 0.051;

// Valeurs normalisées d'un bloc de réglages (miroir de la préférence, clés
// éventuellement absentes ou en chaînes) — mêmes replis qu'à la lecture.
export function cameraSettingValues(values) {
    const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
    const src = values || {};
    return {
        pitch: num(src.pitch, CAMERA_SETTING_DEFAULTS.pitch),
        zoom: num(src.zoom, CAMERA_SETTING_DEFAULTS.zoom),
        auto_zoom: src.auto_zoom !== false,
        orientation: src.orientation === 'north' ? 'north' : 'follow',
        terrain: src.terrain !== false,
        exaggeration: num(src.exaggeration, CAMERA_SETTING_DEFAULTS.exaggeration),
        hillshade: src.hillshade === true,
        sky: src.sky !== false,
        lighting: src.lighting !== false,
        smoothness: ['reactive', 'balanced', 'gentle'].includes(src.smoothness) ? src.smoothness : 'balanced',
    };
}

// Tolérance de l'exagération : le curseur avance par pas de 0,1.
const EXAGGERATION_EPSILON = 0.051;

// Préréglage que portent exactement ces valeurs, ou null (« Personnalisé ») —
// comparaison sur toutes les clés de la recette, caméra comme ambiance.
export function cameraPresetOf(values) {
    const v = cameraSettingValues(values);
    for (const name of CAMERA_PRESET_ORDER) {
        const preset = CAMERA_PRESETS[name];
        if (Math.abs(v.pitch - preset.pitch) <= PITCH_EPSILON
            && Math.abs(v.zoom - preset.zoom) <= ZOOM_EPSILON
            && v.auto_zoom === preset.auto_zoom
            && v.orientation === preset.orientation
            && v.terrain === preset.terrain
            && Math.abs(v.exaggeration - preset.exaggeration) <= EXAGGERATION_EPSILON
            && v.hillshade === preset.hillshade
            && v.sky === preset.sky
            && v.lighting === preset.lighting
            && v.smoothness === preset.smoothness) {
            return name;
        }
    }
    return null;
}
