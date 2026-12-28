// Moyens de transport d'un parcours : la liste unique, avec pictogramme et
// couleur de trait par défaut. Reconstruction, chronologie, liste des étapes,
// style, Stats et tête de lecture la lisent ici — ajouter un mode, c'est
// l'ajouter à ce fichier, à `TRAVEL_MODES` / `mode_colors_defaults` de
// parcours_style.py (comparés par tests/js/parcours_style.test.mjs), à
// static/json/defaultValues.json, aux couleurs de menu_trail_parcours.html et
// aux libellés (`travelModeLabel`, `TRAVEL_LABELS` de stats_panels.js).
//
// Module pur, sans import : testé sous Node (tests/js/parcours_modes.test.mjs).

// Dans l'ordre d'affichage des choix et des panneaux.
export const TRAVEL_MODES = Object.freeze(['walk', 'bike', 'car', 'train', 'ferry', 'plane']);

// Modes « doux » d'un parcours ou d'une boucle de parking.
export const SOFT_MODES = Object.freeze(['walk', 'bike']);

// Transports où l'on embarque : jamais devinés pour le train et le ferry
// (rien ne les distingue d'une voiture), jamais routés, et la voiture restée
// au parking n'y est pas nécessaire.
export const TRANSIT_MODES = Object.freeze(['train', 'ferry', 'plane']);

// Modes imposables à un trajet ; `straight` : ligne droite, sans itinéraire
// ni moyen de transport — un choix de dessin.
export const LEG_MODES = Object.freeze([...TRAVEL_MODES, 'straight']);

export const MODE_ICONS = Object.freeze({
    walk: 'ti-walk',
    bike: 'ti-bike',
    car: 'ti-car',
    train: 'ti-train',
    ferry: 'ti-ferry',
    plane: 'ti-plane',
});

export const MODE_COLORS = Object.freeze({
    walk: '#2f9e44',
    bike: '#e8590c',
    car: '#1971c2',
    train: '#c2255c',
    ferry: '#0c8599',
    plane: '#6741d9',
});

// --- Trajet entre deux journées --------------------------------------------------
//
// Par défaut une « nuit » : rien ne dit comment il a été fait. L'utilisateur
// peut lui donner un mode (vol, train de nuit) : ajustement `legMode` de clé
// `night:<date d'arrivée>`. Attaché à la journée et non aux deux étapes
// (contrairement à `leg:<départ>><arrivée>`) : réordonner une journée,
// changer de base ou exclure sa dernière étape ne le perd pas.
export const NIGHT_KEY_PREFIX = 'night:';

export function nightOverrideKey(date) {
    return `${NIGHT_KEY_PREFIX}${date}`;
}

// Mode imposé du trajet qui mène à la journée `date`, ou null (une nuit).
export function forcedNightMode(overrides, date) {
    const mode = overrides?.get?.(nightOverrideKey(date))?.legMode;
    return TRAVEL_MODES.includes(mode) ? mode : null;
}
