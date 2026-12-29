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

// Transports où l'on embarque : jamais devinés à la distance pour le train et
// le ferry (rien ne les distingue d'une voiture ; de gare à gare ou de port à
// port, oui : `hubLegMode`), jamais routés, et la voiture restée au parking
// n'y est pas nécessaire.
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

// --- De gare à gare, de port à port, d'aéroport à aéroport ------------------------
//
// Deux lieux (ou bases) de même catégorie qui se suivent disent le moyen de
// transport. `minKm`, à vol d'oiseau : en dessous, la catégorie ne prouve
// rien — deux gares voisines se relient à pied, deux quais sont le même
// port, et de Roissy à Orly (35 km) on change d'aéroport par la route.
export const HUB_MODES = Object.freeze({
    station: Object.freeze({ mode: 'train', minKm: 1.5 }),
    port: Object.freeze({ mode: 'ferry', minKm: 0.2 }),
    airport: Object.freeze({ mode: 'plane', minKm: 80 }),
});

// Mode déduit du trajet entre deux étapes consécutives distantes de `km`, ou
// null. Un indice, pas un choix : le mode imposé, un itinéraire ou un tracé
// prévu suivi, et le mode d'une boucle de parking déclarée priment.
export function hubLegMode(from, to, km) {
    const hub = from?.category && from.category === to?.category && Object.hasOwn(HUB_MODES, from.category)
        ? HUB_MODES[from.category] : null;
    return hub && km >= hub.minKm ? hub.mode : null;
}

// --- Trajet entre deux journées --------------------------------------------------
//
// Par défaut une « nuit » : rien ne dit comment il a été fait — sauf de gare à
// gare, etc. (`hubLegMode`). L'utilisateur peut lui donner un mode (vol, train
// de nuit), ou imposer la nuit (NIGHT_MODE) : ajustement `legMode` de clé
// `night:<date d'arrivée>`. Attaché à la journée et non aux deux étapes
// (contrairement à `leg:<départ>><arrivée>`) : réordonner une journée,
// changer de base ou exclure sa dernière étape ne le perd pas.
export const NIGHT_KEY_PREFIX = 'night:';
export const NIGHT_MODE = 'night';

export function nightOverrideKey(date) {
    return `${NIGHT_KEY_PREFIX}${date}`;
}

// Mode imposé du trajet qui mène à la journée `date` (NIGHT_MODE : une nuit,
// quoi que disent ses deux bouts), ou null.
export function forcedNightMode(overrides, date) {
    const mode = overrides?.get?.(nightOverrideKey(date))?.legMode;
    return mode === NIGHT_MODE || TRAVEL_MODES.includes(mode) ? mode : null;
}

// Moyen de transport du trajet `from` → `to` qui mène à la journée `date`,
// imposé ou déduit de ses deux bouts ; null : une nuit.
export function arrivalModeFor(overrides, date, from, to, km) {
    const mode = forcedNightMode(overrides, date) ?? hubLegMode(from, to, km);
    return mode === NIGHT_MODE ? null : mode;
}
