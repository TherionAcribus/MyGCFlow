// Panneaux Stats de la page Parcours (docs/parcours.md § Stats) : les étapes
// de la chronologie écran deviennent les événements comptés par
// stats_panels.js, comme les trouvailles de la carte principale.
//
// Le moteur de la page compte en quanta (dates fictives depuis le
// 2000-01-01) : l'index est rangé par quantum d'apparition — la clé de jour
// que le moteur passe à accumulateStatsForDates —, mais chaque événement
// porte la VRAIE date de sa journée (`date_find`) et son heure d'arrivée
// (`arrival_min`) : journées, heures, âge des caches lisent le voyage. Le
// jour du moteur (`trip_q`) sert d'axe à la courbe, qui avance ainsi au
// rythme de la vidéo.
//
// Hors accumulateur, lus à la position jouée : distance parcourue (totale et
// par mode de déplacement), temps de terrain, photos, DNF et trouvailles
// atteints (tuiles « au jour » du compteur).
//
// Module pur (testé par tests/js/parcours_stats.test.mjs) : ni DOM ni
// index.js dans sa chaîne d'imports.

import { TRAVEL_MODES } from './parcours_modes.mjs';
import { legIndexAt, legTravelMode, reachedIndex, stateAt } from './parcours_timeline.mjs';

// Type des Labs dans les Stats : celui de la carte principale (lab_geojson.py),
// pour que palettes et libellés soient les mêmes d'une page à l'autre — les
// étapes portent « Lab Cache » (point du thème, gc_colors.js).
export const STATS_LAB_TYPE = 'Adventure Lab';

// Modes de déplacement du panneau « Distance par mode », dans l'ordre de
// parcours_modes.mjs.
export { TRAVEL_MODES };

// Étapes comptées comme trouvailles : géocaches trouvées (ajoutées à la main
// comprises) et étapes de Lab Caches. Ni les DNF, ni les lieux et bases.
export function isStatsFindStop(stop) {
    return stop?.kind === 'find' || stop?.kind === 'lab';
}

// Étapes de la source « DNF » : les tentatives sans trouvaille du parcours.
export function isStatsDnfStop(stop) {
    return stop?.kind === 'dnf';
}

// Étapes d'une source ('finds' ou 'dnf').
export function statsStopsOf(source) {
    return source === 'dnf' ? isStatsDnfStop : source === 'finds' ? isStatsFindStop : () => false;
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
// principale (bdd.py), géométrie GeoJSON en degrés (points extrêmes), plus
// l'heure d'arrivée (minutes depuis minuit) et le jour du moteur (axe de la
// courbe, `tripDay`).
export function parcoursStatsRecord(stop, dateFind, tripDay = null) {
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
            arrival_min: Number.isFinite(stop.arrivalMin) ? stop.arrivalMin : null,
            trip_q: Number.isFinite(tripDay) ? tripDay : null,
        },
    };
}

// Index par jour du moteur : Map(clé de date du quantum → [événements]),
// dans l'ordre de la chronologie. `dateKeyOfQ(q)` donne la clé
// (`Date.toDateString()` de la date fictive du quantum), `tripDayOfQ(q)` le
// numéro de jour du moteur (axe de la courbe). `source` : 'finds'
// (trouvailles et Labs) ou 'dnf'.
export function parcoursStatsByDate(timeline, dateKeyOfQ, { source = 'finds', tripDayOfQ = null } = {}) {
    const byDate = new Map();
    const days = timeline?.days || [];
    const counted = statsStopsOf(source);
    for (const stop of timeline?.stops || []) {
        if (!counted(stop)) continue;
        const q = statsQuantumOf(stop);
        const key = dateKeyOfQ(q);
        let list = byDate.get(key);
        if (!list) byDate.set(key, (list = []));
        list.push(parcoursStatsRecord(stop, days[stop.day]?.date ?? null, tripDayOfQ ? tripDayOfQ(q) : null));
    }
    return byDate;
}

// Vraie date (AAAA-MM-JJ) de la journée jouée au quantum `q` : celle de
// l'étape atteinte, ou de la journée dont la nuit est en cours ; avant la
// première étape (carton d'ouverture), la première journée.
export function parcoursDayOfQ(timeline, q) {
    return stateAt(timeline, Number(q) || 0)?.date ?? null;
}

// Mode d'un trajet de nuit (entre deux journées) : celui que l'utilisateur a
// choisi ; sinon rien ne dit comment il a été fait : le mode doux du parcours sur une courte distance, l'avion
// au-delà de 1 000 km, la voiture entre les deux.
function nightLegMode(leg, softMode) {
    if (TRAVEL_MODES.includes(leg.forced)) return leg.forced;
    if (leg.km <= (softMode === 'bike' ? 20 : 1.5)) return softMode === 'bike' ? 'bike' : 'walk';
    return leg.km > 1000 ? 'plane' : 'car';
}

// Mode de chaque trajet de la chronologie (mémoïsé par chronologie) : celui
// de la tête de lecture pour les trajets de jour (legTravelMode), déduit de
// la distance pour les nuits.
const legModesMemo = new WeakMap();
export function parcoursLegModes(timeline) {
    let modes = legModesMemo.get(timeline);
    if (!modes) {
        const soft = timeline?.softMode === 'bike' ? 'bike' : 'walk';
        modes = (timeline?.legs || []).map((leg, i) => {
            const mode = leg.night ? nightLegMode(leg, soft) : legTravelMode(timeline, i);
            return TRAVEL_MODES.includes(mode) ? mode : soft;
        });
        legModesMemo.set(timeline, modes);
    }
    return modes;
}

// Distance parcourue à la position `qf` (quanta ; Infinity : tout le
// parcours) : `km` (celle de la tête de lecture, stateAt — comme le carton
// final), et `byMode` (Map mode → km) dans l'ordre TRAVEL_MODES, modes sans
// distance omis. Le trajet en cours compte au prorata de la tête.
export function parcoursTravelAt(timeline, qf = Infinity) {
    const legs = timeline?.legs || [];
    const modes = parcoursLegModes(timeline);
    const sums = new Map();
    const end = Number.isFinite(qf) ? qf : Infinity;
    const current = Number.isFinite(end) ? legIndexAt(timeline, end) : -1;
    let km = 0;
    for (let i = 0; i < legs.length; i++) {
        const leg = legs[i];
        if (leg.startQ >= end) break;
        let part = leg.km || 0;
        if (i === current) {
            // La tête est sur ce trajet : stateAt lisse la progression
            // (smoothstep, pauses photo comprises).
            const at = stateAt(timeline, end);
            const from = timeline.stops[leg.from]?.km ?? 0;
            part = Math.max(0, Math.min(part, (at?.km ?? from) - from));
        } else if (leg.endQ > end) part = 0;
        if (part <= 0) continue;
        sums.set(modes[i], (sums.get(modes[i]) || 0) + part);
        km += part;
    }
    const byMode = new Map();
    for (const mode of TRAVEL_MODES) if (sums.get(mode) > 0) byMode.set(mode, sums.get(mode));
    return { km, byMode };
}

// Temps de terrain (minutes) jusqu'à `qf` : pour chaque journée commencée, de
// la première arrivée au départ de la dernière étape — ou à l'heure de la
// tête pour la journée en cours. Les nuits n'y entrent pas.
function fieldMinutes(timeline, qf) {
    const days = timeline?.days || [];
    const stops = timeline?.stops || [];
    const at = Number.isFinite(qf) ? stateAt(timeline, qf) : null;
    let minutes = 0;
    for (let d = 0; d < days.length; d++) {
        const first = stops[days[d].first];
        const last = stops[days[d].last];
        if (!first || !Number.isFinite(first.arrivalMin)) continue;
        if (at && first.q > qf) break;
        const live = at && d === at.dayIndex && last.departQ > qf;
        const endMin = live ? at.minutes : (last.arrivalMin ?? first.arrivalMin) + (last.visitMin ?? 0);
        if (Number.isFinite(endMin)) minutes += Math.max(0, endMin - first.arrivalMin);
    }
    return minutes;
}

// Chiffres du compteur lus à la position `qf` (Infinity : parcours entier) :
// distance, temps de terrain, photos montrées (étapes atteintes et trajets
// passés), DNF, trouvailles de géocaches et Labs atteints.
export function parcoursCounterStats(timeline, qf = Infinity) {
    const stops = timeline?.stops || [];
    const legs = timeline?.legs || [];
    const end = Number.isFinite(qf) ? qf : Infinity;
    const reached = Number.isFinite(end) ? reachedIndex(timeline, end) : stops.length - 1;
    let finds = 0;
    let labs = 0;
    let dnf = 0;
    let photos = 0;
    for (let i = 0; i <= reached; i++) {
        const stop = stops[i];
        if (stop.kind === 'find') finds++;
        else if (stop.kind === 'lab') labs++;
        else if (stop.kind === 'dnf') dnf++;
        photos += stop.photos?.length || 0;
    }
    for (const leg of legs) {
        if (leg.endQ > end) break;
        photos += leg.photos?.length || 0;
    }
    return {
        km: parcoursTravelAt(timeline, end).km,
        minutes: fieldMinutes(timeline, end),
        photos,
        dnf,
        finds,
        labs,
    };
}

// Axe de la courbe des trouvailles cumulées, en quanta : de 0 à la fin de la
// chronologie, un repère au début de chaque journée après la première
// (`startQ`, la nuit qui y mène comprise). `dates` : vraies dates de la
// première et de la dernière journée ; pour une seule journée, `times` :
// première arrivée et dernier départ (minutes) — les bords de l'axe.
export function parcoursLineAxis(timeline) {
    const days = timeline?.days || [];
    const stops = timeline?.stops || [];
    if (!days.length || !stops.length) return null;
    const firstStop = stops[0];
    const lastStop = stops[stops.length - 1];
    return {
        firstQ: 0,
        lastQ: Math.max(1, Math.ceil(Number(timeline.quanta) || lastStop.departQ || 1)),
        ticks: days.slice(1).map((day) => ({ q: day.startQ, date: day.date })),
        dates: [days[0].date, days[days.length - 1].date],
        times: days.length === 1
            ? [firstStop.arrivalMin ?? null, (lastStop.arrivalMin ?? null) === null ? null
                : lastStop.arrivalMin + (lastStop.visitMin ?? 0)]
            : null,
    };
}
