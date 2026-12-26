// Parkings proposés comme lieux (MyGCFlow_Plan_Parcours.md § 15.6) : ceux
// des caches de chaque journée, lus sur leur fiche par le favori « Mes
// logs » (`inputs.parkings`, docs/parcours.md). Rien n'est créé sans un
// clic, rien n'est retenu d'une proposition ignorée.
//
// Module pur (aucun DOM, ni OpenLayers) : testé par node --test.

import { groundDistanceKm } from './travel_trail.mjs';

// Deux parkings à moins de PARKING_MERGE_M n'en font qu'un (caches voisines
// qui partagent le même) ; un parking à moins de PARKING_NEAR_PLACE_M d'un
// lieu ou d'une base de la journée n'est plus proposé : il est posé.
export const PARKING_MERGE_M = 40;
export const PARKING_NEAR_PLACE_M = 60;

function near(a, b, meters) {
    return groundDistanceKm([a.lon, a.lat], [b.lon, b.lat]) * 1000 <= meters;
}

// `days` : journées de la reconstruction ({ date, stops }) — étapes gardées
// seulement, dans l'ordre de la journée ; `parkings` : [{ code, name, lat,
// lon }] ; `places` : lieux et bases posés ({ lat, lon, date }, date nulle :
// toutes les journées). Renvoie Map date → [{ name, lat, lon, codes }],
// dans l'ordre de la première étape qui les cite.
export function suggestParkings(days, parkings, places = [],
    { mergeM = PARKING_MERGE_M, nearPlaceM = PARKING_NEAR_PLACE_M } = {}) {
    const byCode = new Map();
    for (const p of Array.isArray(parkings) ? parkings : []) {
        if (!p?.code || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
        if (!byCode.has(p.code)) byCode.set(p.code, []);
        byCode.get(p.code).push(p);
    }
    const posed = (Array.isArray(places) ? places : [])
        .filter((place) => Number.isFinite(place?.lat) && Number.isFinite(place?.lon));
    const out = new Map();
    for (const day of Array.isArray(days) ? days : []) {
        const dayPlaces = posed.filter((place) => place.date == null || place.date === day.date);
        const found = [];
        for (const stop of day.stops || []) {
            for (const p of byCode.get(stop.code) || []) {
                if (dayPlaces.some((place) => near(place, p, nearPlaceM))) continue;
                const same = found.find((f) => near(f, p, mergeM));
                if (same) {
                    if (!same.codes.includes(stop.code)) same.codes.push(stop.code);
                    if (!same.name && p.name) same.name = p.name;
                    continue;
                }
                found.push({ name: p.name || null, lat: p.lat, lon: p.lon, codes: [stop.code] });
            }
        }
        if (found.length) out.set(day.date, found);
    }
    return out;
}

// Parkings indiqués dans les fiches des caches `codes` (panneau
// d'association d'une boucle) : fusionnés à 40 m, écartés à 60 m d'un lieu
// posé (mêmes règles que suggestParkings), triés par nombre de caches
// citées décroissant puis — `near` ([lon, lat]) passé — par distance à ce
// point. Retour [{ name, lat, lon, codes }].
export function suggestParkingsForStops(codes, parkings, places = [],
    { mergeM = PARKING_MERGE_M, nearPlaceM = PARKING_NEAR_PLACE_M, near: closeTo = null } = {}) {
    const wanted = new Set(Array.isArray(codes) ? codes : []);
    const posed = (Array.isArray(places) ? places : [])
        .filter((place) => Number.isFinite(place?.lat) && Number.isFinite(place?.lon));
    const found = [];
    for (const p of Array.isArray(parkings) ? parkings : []) {
        if (!p?.code || !wanted.has(p.code) || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
        if (posed.some((place) => near(place, p, nearPlaceM))) continue;
        const same = found.find((f) => near(f, p, mergeM));
        if (same) {
            if (!same.codes.includes(p.code)) same.codes.push(p.code);
            if (!same.name && p.name) same.name = p.name;
            continue;
        }
        found.push({ name: p.name || null, lat: p.lat, lon: p.lon, codes: [p.code] });
    }
    found.sort((a, b) => b.codes.length - a.codes.length
        || (closeTo ? groundDistanceKm([a.lon, a.lat], closeTo) - groundDistanceKm([b.lon, b.lat], closeTo) : 0));
    return found;
}

// Fusion des propositions de toutes les journées pour la carte : un même
// parking physique cité sur plusieurs journées n'y paraît qu'une fois.
export function mergeParkingSuggestions(byDate, { mergeM = PARKING_MERGE_M } = {}) {
    const out = [];
    for (const [date, parkings] of byDate instanceof Map ? byDate : []) {
        for (const p of Array.isArray(parkings) ? parkings : []) {
            if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lon)) continue;
            const same = out.find((f) => near(f, p, mergeM));
            if (same) {
                if (!same.name && p.name) same.name = p.name;
                const day = same.days.find((d) => d.date === date);
                if (day) {
                    for (const code of p.codes || []) if (!day.codes.includes(code)) day.codes.push(code);
                } else {
                    same.days.push({ date, codes: [...(p.codes || [])] });
                    same.days.sort((a, b) => String(a.date).localeCompare(String(b.date)));
                }
                continue;
            }
            out.push({
                name: p.name || null,
                lat: p.lat,
                lon: p.lon,
                days: [{ date, codes: [...(p.codes || [])] }],
            });
        }
    }
    return out;
}
