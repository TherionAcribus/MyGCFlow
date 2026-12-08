// Panneaux Stats de la page Parcours (docs/parcours.md § Stats) : les étapes
// de la chronologie écran deviennent les événements comptés par
// stats_panels.js, comme les trouvailles de la carte principale.
//
// Le moteur de la page compte en quanta (dates fictives depuis le
// 2000-01-01) : l'index est rangé par quantum d'apparition — la clé de jour
// que le moteur passe à accumulateStatsForDates —, mais chaque événement
// porte la VRAIE date de sa journée (`date_find`) : années, mois, jours de la
// semaine, calendrier, séries et courbe lisent les dates du voyage.
//
// Module pur (testé par tests/js/parcours_stats.test.mjs) : ni DOM ni
// index.js dans sa chaîne d'imports.

import { stateAt } from './parcours_timeline.mjs';

// Type des Labs dans les Stats : celui de la carte principale (lab_geojson.py),
// pour que palettes et libellés soient les mêmes d'une page à l'autre — les
// étapes portent « Lab Cache » (point du thème, gc_colors.js).
export const STATS_LAB_TYPE = 'Adventure Lab';

// Étapes comptées comme trouvailles : géocaches trouvées (ajoutées à la main
// comprises) et étapes de Lab Caches. Ni les DNF, ni les lieux et bases.
export function isStatsFindStop(stop) {
    return stop?.kind === 'find' || stop?.kind === 'lab';
}

// Quantum où l'étape apparaît : stopsInRange (parcours_timeline.mjs) la
// livre au premier pas entier `last` tel que `stop.q <= last`.
export function statsQuantumOf(stop) {
    return Math.ceil(Number(stop?.q) || 0);
}

function text(value) {
    return typeof value === 'string' ? value : '';
}

function dt(value) {
    return Number.isFinite(value) ? value : '';
}

// Événement compté d'une étape : propriétés d'une trouvaille de la carte
// principale (bdd.py), géométrie GeoJSON en degrés (points extrêmes).
export function parcoursStatsRecord(stop, dateFind) {
    const lab = stop.kind === 'lab';
    return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [Number(stop.lon), Number(stop.lat)] },
        properties: {
            source_kind: lab ? 'lab' : 'geocache',
            gc_code: text(stop.code),
            name: text(stop.name),
            cache_type: lab ? STATS_LAB_TYPE : text(stop.type),
            container: text(stop.container),
            difficulty: dt(stop.difficulty),
            terrain: dt(stop.terrain),
            owner: text(stop.owner),
            country: text(stop.country),
            state: text(stop.state),
            attributes: Array.isArray(stop.attributes) ? stop.attributes : null,
            published_date: typeof stop.placedDate === 'string' ? stop.placedDate : null,
            date_find: typeof dateFind === 'string' ? dateFind : null,
            favorite: stop.favorite === true,
        },
    };
}

// Index par jour du moteur : Map(clé de date du quantum → [événements]),
// dans l'ordre de la chronologie. `dateKeyOfQ(q)` donne la clé
// (`Date.toDateString()` de la date fictive du quantum).
export function parcoursStatsByDate(timeline, dateKeyOfQ) {
    const byDate = new Map();
    const days = timeline?.days || [];
    for (const stop of timeline?.stops || []) {
        if (!isStatsFindStop(stop)) continue;
        const key = dateKeyOfQ(statsQuantumOf(stop));
        let list = byDate.get(key);
        if (!list) byDate.set(key, (list = []));
        list.push(parcoursStatsRecord(stop, days[stop.day]?.date ?? null));
    }
    return byDate;
}

// Vraie date (AAAA-MM-JJ) de la journée jouée au quantum `q` : celle de
// l'étape atteinte, ou de la journée dont la nuit est en cours ; avant la
// première étape (carton d'ouverture), la première journée.
export function parcoursDayOfQ(timeline, q) {
    return stateAt(timeline, Number(q) || 0)?.date ?? null;
}
