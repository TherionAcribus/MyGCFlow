// Caméra du globe de « Mes Géocaches » : réglages, styles de survol et
// orientation. Module pur : tests/js/globe_camera.test.mjs.
//
// Centre et zoom n'y figurent pas : ils viennent de la carte et du « Suivi de
// caméra » de la page, communs à la 2D et à la 3D.

import { angleDelta, smoothstep } from './survol3d_camera.mjs';

// Miroir de GLOBE3D_DEFAULTS (settings_manager.py).
export const GLOBE_DEFAULTS = Object.freeze({
    pitch: 45, orientation: 'north', smoothness: 'balanced', hillshade: false, sky: true,
});

// Un style est un point de départ : tout ajustement donne « Personnalisé ».
export const GLOBE_PRESETS = Object.freeze({
    ciel: Object.freeze({ pitch: 0, orientation: 'north', smoothness: 'balanced', hillshade: false, sky: true }),
    cinema: GLOBE_DEFAULTS,
    panorama: Object.freeze({ pitch: 65, orientation: 'north', smoothness: 'balanced', hillshade: true, sky: true }),
    voyage: Object.freeze({ pitch: 55, orientation: 'follow', smoothness: 'gentle', hillshade: false, sky: true }),
});

export const GLOBE_CAMERA_KEYS = Object.freeze(['pitch', 'orientation', 'smoothness']);
export const GLOBE_AMBIANCE_KEYS = Object.freeze(['hillshade', 'sky']);

export function globePresetOf(values) {
    return Object.keys(GLOBE_PRESETS).find((name) => (
        Object.entries(GLOBE_PRESETS[name]).every(([key, value]) => values[key] === value))) || null;
}

// Inclinaison à l'écran. Vue entière, la Terre reste droite : inclinée, elle
// descendrait hors du cadre. Elle se couche en s'approchant, pleinement quand
// elle déborde quatre fois la vue. `earth` : son diamètre, en pixels.
export function pitchAt(pitch, earth, height) {
    return pitch * smoothstep(Math.log2(earth / height) / 2);
}

// --- Orientation « suit le trajet » -----------------------------------------------

// Temps de réponse (s) et vitesse de rotation maximale (°/s) par douceur.
const TURN = Object.freeze({
    reactive: [0.5, 120], balanced: [1.1, 60], gentle: [2.4, 30],
});
// Retour au nord : fin de lecture, retour au cadrage de départ.
const TURN_HOME = [0.35, 180];
// Vitesse (largeurs d'écran par seconde) à partir de laquelle le cap compte
// pleinement : en dessous, la carte tourne moins — de petits glissements entre
// des caches voisines ne doivent pas la faire tournoyer.
const FULL_SPEED = 0.5;

export const HEADING_REST = Object.freeze({ bearing: 0, rate: 0 });

// Un pas de l'orientation. `move` : déplacement du centre depuis le pas
// précédent, en largeurs d'écran (x vers l'est, y vers le nord), ou null pour
// revenir au nord. `dt` en secondes de la vidéo : la même lecture donne la même
// orientation à l'écran et à l'export. Ressort amorti, à vitesse bornée.
export function stepHeading(state, move, dt, level = 'balanced') {
    if (!(dt > 0)) return state;
    let [response, maxRate] = TURN[level] || TURN.balanced;
    let toward = 0;
    if (move) {
        const speed = Math.hypot(move[0], move[1]) / dt;
        const weight = Math.min(1, speed / FULL_SPEED);
        if (weight > 0.02) {
            toward = angleDelta(state.bearing, Math.atan2(move[0], move[1]) * 180 / Math.PI) * weight;
        }
    } else {
        [response, maxRate] = TURN_HOME;
        toward = angleDelta(state.bearing, 0);
    }
    // Amortissement critique, intégré exactement : stable quel que soit `dt`.
    const limit = maxRate * response;
    const change = -Math.max(-limit, Math.min(limit, toward));
    const omega = 2 / response;
    const decay = Math.exp(-omega * dt);
    const temp = (state.rate + omega * change) * dt;
    const bearing = state.bearing - change + (change + temp) * decay;
    const rate = (state.rate - omega * temp) * decay;
    if (!move && Math.abs(angleDelta(bearing, 0)) < 0.05 && Math.abs(rate) < 0.5) return HEADING_REST;
    return { bearing: angleDelta(0, bearing), rate };
}
