// Préréglages de la caméra 3D (page Parcours, vue 3D) : Balade, Cinéma,
// Panorama. Module pur, sans DOM (tests/js/survol3d_presets.test.mjs).
//
// Un préréglage est un point de départ, pas un mode verrouillé : il pose les
// quatre réglages de la caméra (clés de la préférence `survol3d`), et tout
// ajustement manuel qui s'en écarte donne un style « Personnalisé » — l'état
// est toujours DÉRIVÉ des valeurs, jamais enregistré (même convention que le
// niveau d'animation de Mes poses).

// Valeurs de la préférence quand une clé n'a jamais été écrite — les mêmes
// replis que cameraOptions() de parcours_3d.js. Cinéma les porte exactement :
// une installation neuve est donc en Cinéma, et « Réinitialiser » y revient.
export const CAMERA_SETTING_DEFAULTS = Object.freeze({
    pitch: 62,
    zoom: 15.5,
    auto_zoom: true,
    orientation: 'follow',
});

export const CAMERA_PRESETS = Object.freeze({
    // Proche du chemin, immersif : la caméra est basse et serre la tête.
    balade: Object.freeze({ pitch: 55, zoom: 16.2, auto_zoom: true, orientation: 'follow' }),
    // Équilibre du survol (les défauts).
    cinema: Object.freeze({ ...CAMERA_SETTING_DEFAULTS }),
    // Haut et large : le paysage plutôt que le chemin, carte stable au nord.
    panorama: Object.freeze({ pitch: 70, zoom: 14.6, auto_zoom: true, orientation: 'north' }),
});

export const CAMERA_PRESET_ORDER = Object.freeze(['balade', 'cinema', 'panorama']);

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
    };
}

// Préréglage que portent exactement ces valeurs, ou null (« Personnalisé »).
export function cameraPresetOf(values) {
    const v = cameraSettingValues(values);
    for (const name of CAMERA_PRESET_ORDER) {
        const preset = CAMERA_PRESETS[name];
        if (Math.abs(v.pitch - preset.pitch) <= PITCH_EPSILON
            && Math.abs(v.zoom - preset.zoom) <= ZOOM_EPSILON
            && v.auto_zoom === preset.auto_zoom
            && v.orientation === preset.orientation) {
            return name;
        }
    }
    return null;
}
