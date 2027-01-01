// Temps écran d'un parcours (MyGCFlow_Plan_Parcours.md, § 5) : quand chaque
// étape apparaît dans la vidéo, où est le géocacheur entre deux étapes, quelle
// heure afficher.
//
// Le moteur d'animation des pages « cycle de vie » avance en « jours » ; sur
// la page Parcours, un jour est un QUANTUM de temps écran (QUANTUM_MS à la
// vitesse naturelle, 10 par seconde). Chaque étape porte le quantum de son
// arrivée : le moteur la fait apparaître (et flasher) à ce quantum, et la
// position fractionnaire du moteur (quantum + part écoulée) donne celle de la
// tête et du trait. Durée totale, calage sur la musique, enregistrement image
// par image : tout passe par le moteur existant, qui ne fait que changer la
// durée d'un quantum.
//
// Deux rythmes :
// - « régulier » (défaut) : chaque étape a la même durée à l'écran, un trajet
//   dure a·√km, borné ;
// - « proportionnel » : visites et trajets proportionnels aux durées
//   reconstruites (parcours_reconstruct.mjs) — les longues attentes et les
//   longs trajets se voient.
// Entre deux journées, une transition de durée fixe (la nuit).
//
// Aucune dépendance au DOM ni à OpenLayers : testé sous Node
// (tests/js/parcours_timeline.test.mjs).

import { flightArc } from './parcours_arc.mjs';
import { TRAVEL_MODES } from './parcours_modes.mjs';

export const QUANTUM_MS = 100;
export const NATURAL_QUANTA_PER_SECOND = 1000 / QUANTUM_MS;

export const PACE_REGULAR = 'regular';
export const PACE_PROPORTIONAL = 'proportional';
export const PACES = Object.freeze([PACE_REGULAR, PACE_PROPORTIONAL]);

export const HOURS_APPROX = 'approx';
export const HOURS_EXACT = 'exact';
export const HOURS_SLOTS = 'slots';
export const HOURS_NONE = 'none';
export const HOURS_DISPLAYS = Object.freeze([HOURS_APPROX, HOURS_EXACT, HOURS_SLOTS, HOURS_NONE]);

export const CAMERA_FOLLOW = 'follow';
export const CAMERA_FIXED = 'fixed';
export const CAMERA_MODES = Object.freeze([CAMERA_FOLLOW, CAMERA_FIXED]);

// Cadrage de la caméra suivie (option `frame` de parcours_camera.mjs :
// multiplicateur de l'emprise visée — 1,5 montre ~50 % de plus autour).
export const FRAMING_TIGHT = 'tight';
export const FRAMING_BALANCED = 'balanced';
export const FRAMING_WIDE = 'wide';
export const FRAMINGS = Object.freeze([FRAMING_TIGHT, FRAMING_BALANCED, FRAMING_WIDE]);
export const FRAMING_FRAME = Object.freeze({ [FRAMING_TIGHT]: 0.7, [FRAMING_BALANCED]: 1, [FRAMING_WIDE]: 1.5 });

export const HEAD_PICTOGRAM = 'mode';
export const HEAD_DOT = 'dot';
export const HEAD_STYLES = Object.freeze([HEAD_PICTOGRAM, HEAD_DOT]);

// Titre de la carte et de la vidéo : le nom du parcours, le titre du thème
// (partagé avec les autres pages — le changer d'ici les changerait), ou un
// titre propre au parcours (`title_text`, vide = nom du parcours).
export const TITLE_NAME = 'name';
export const TITLE_THEME = 'theme';
export const TITLE_CUSTOM = 'custom';
export const TITLE_SOURCES = Object.freeze([TITLE_NAME, TITLE_THEME, TITLE_CUSTOM]);
export const TITLE_TEXT_MAX = 200;

// Lot 7 : caméra qui suit le géocacheur, cartons et nuit entre deux journées,
// pictogramme du mode de déplacement, trajets estimés en pointillés.
export const PLAYBACK_DEFAULTS = Object.freeze({
    pace: PACE_REGULAR,
    hours: HOURS_APPROX,
    camera: CAMERA_FOLLOW,
    framing: FRAMING_BALANCED,
    day_cards: true,
    head: HEAD_PICTOGRAM,
    estimated_dashed: false,
    title: TITLE_NAME,
    title_text: '',
});

// Durées en quanta (× 100 ms à la vitesse naturelle).
export const TIMELINE_DEFAULTS = Object.freeze({
    introQ: 5,            // avant la première étape
    openCardQ: 30,        // carton d'ouverture sur la vue d'ensemble (cartons activés)
    openDescentQ: 15,     // descente de la caméra vers le départ, après le carton
    outroQ: 10,           // après la dernière
    stopQ: 12,            // régulier : durée d'une étape à l'écran
    legMinQ: 4,           // régulier : trajet le plus court
    legMaxQ: 30,          // régulier : trajet le plus long
    baseQ: 4,             // départ ou retour à la base : un bref arrêt
    photoQ: 15,           // chaque photo d'une étape (lot 4) : 1,5 s de plus
    maxPhotosPerStop: 4,  // au-delà, les photos se partagent ce temps…
    photoOverflow: 'share', // … ou seules les premières sont montrées (`first`)
    legQPerSqrtKm: 6,     // régulier : trajet = 6·√km quanta, borné
    nightQ: 20,           // transition entre deux journées
    propQPerMinute: 0.5,  // proportionnel : 1 quantum pour 2 minutes réelles
    propMinStopQ: 3,      // proportionnel : une étape reste visible un instant
    propMinLegQ: 1,
    endCardQ: 24,         // carton final de synthèse : temps d'écran ajouté
    dayRecapQ: 0,         // planche de la journée (0 : aucune ; DAY_RECAP_Q)
});

// Planche de la journée (option `day_recap` de l'affichage des photos) : à la
// fin de chaque journée qui a montré au moins DAY_RECAP_MIN photos, le
// géocacheur reste sur sa dernière étape le temps d'une planche-contact de
// DAY_RECAP_MAX photos au plus (les favorites d'abord, puis réparties sur la
// journée), avant la nuit.
export const DAY_RECAP_Q = 30;
export const DAY_RECAP_MIN = 2;
export const DAY_RECAP_MAX = 9;

export function normalizePlayback(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const flag = (key) => (typeof o[key] === 'boolean' ? o[key] : PLAYBACK_DEFAULTS[key]);
    return {
        pace: PACES.includes(o.pace) ? o.pace : PLAYBACK_DEFAULTS.pace,
        hours: HOURS_DISPLAYS.includes(o.hours) ? o.hours : PLAYBACK_DEFAULTS.hours,
        camera: CAMERA_MODES.includes(o.camera) ? o.camera : PLAYBACK_DEFAULTS.camera,
        framing: FRAMINGS.includes(o.framing) ? o.framing : PLAYBACK_DEFAULTS.framing,
        day_cards: flag('day_cards'),
        head: HEAD_STYLES.includes(o.head) ? o.head : PLAYBACK_DEFAULTS.head,
        estimated_dashed: flag('estimated_dashed'),
        title: TITLE_SOURCES.includes(o.title) ? o.title : PLAYBACK_DEFAULTS.title,
        title_text: typeof o.title_text === 'string' ? o.title_text.slice(0, TITLE_TEXT_MAX) : PLAYBACK_DEFAULTS.title_text,
    };
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function quanta(value, min = 1) {
    return Math.max(min, Math.round(value));
}

function dayNumber(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
    return m ? Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000) : NaN;
}

// Construit la chronologie écran d'un parcours reconstruit
// (reconstructParcours). Retourne :
//   quanta : nombre de quanta (jours du moteur) de l'animation ;
//   stops  : étapes dans l'ordre, avec `q` (quantum d'arrivée), `departQ`,
//            `day` (index dans `days`), `km` (distance parcourue à l'arrivée) ;
//   legs   : trajets { from, to, startQ, endQ, km, mode, night } (index dans
//            `stops`) ;
//   days   : journées ayant des étapes { date, dayNumber, first, last, startQ }
//            — `dayNumber` : rang de la date dans la plage (1 = premier jour).
//   photos sur chaque étape : `photos` (ids, dans l'ordre d'affichage), et
//   `photoQ` (quanta de chaque photo) quand `photosByStop` en donne ;
//   `photoFavorites` (Set d'ids) : gardées d'abord quand le plafond ne
//   montre que les premières (`photoOverflow: 'first'`) ;
//   photos en chemin sur chaque trajet de jour : `photos` ([{ id, f, lon,
//   lat }], f = fraction de distance, point le plus proche du trajet) et
//   `photoQ`, quand `photosByLeg` (« from>to » → [{ id, lon, lat }]) en
//   donne — le trajet s'allonge de leur temps d'écran (`legPauses`) ;
//   vrai chemin d'un trajet : `path` ([[lon, lat], ...], extrémités
//   comprises) et `cum` (km cumulés) quand `legPaths` (« from>to ») en donne
//   — sa longueur remplace la distance à vol d'oiseau. `trackLegKeys` (Set
//   « from>to ») : trajets portés par une trace GPS, seuls à prendre le mode
//   `track` ; sans lui, tout chemin non routé est une trace.
//   Vol sans chemin connu : `path` est l'arc de parcours_arc.mjs, signalé
//   par `arc: true` — un dessin, pas un chemin relevé (`isEstimatedLeg`).
//   endCard : ajoute `endCardQ` quanta de clôture après l'outro, le temps
//             d'afficher le carton final de synthèse (cartons activés).
//   openCard : ajoute `openCardQ` + `openDescentQ` quanta d'ouverture avant
//             l'intro — le carton d'ouverture sur la vue d'ensemble, puis la
//             descente de la caméra vers le départ (cartons activés).
//   timing ({ msPerDay, fixedTotal }) : sous le quantum naturel, les contenus
//             « à lire » — photos, nuits (carton du jour), intro, outro et
//             carton final — gardent leur durée écran naturelle, le temps
//             manquant étant pris sur les visites et les trajets. Avec
//             `fixedTotal` (durée imposée, musique), le total de quanta est
//             conservé ; sinon la chronologie s'allonge d'autant.
// Photos d'une planche de journée : toutes jusqu'à `max` ; au-delà, les
// favorites d'abord, puis des autres réparties du début à la fin — dans leur
// ordre d'apparition.
export function pickRecapPhotos(ids, favorites, max = DAY_RECAP_MAX) {
    if (ids.length <= max) return [...ids];
    const fav = favorites?.size ? ids.filter((id) => favorites.has(id)).slice(0, max) : [];
    const rest = ids.filter((id) => !fav.includes(id));
    const room = max - fav.length;
    const spread = room <= 0 ? []
        : room === 1 ? [rest[0]]
            : Array.from({ length: room }, (_, i) => rest[Math.round((i * (rest.length - 1)) / (room - 1))]);
    const kept = new Set([...fav, ...spread]);
    return ids.filter((id) => kept.has(id));
}

// Les `max` photos gardées d'une étape : les favorites d'abord, puis les
// premières prises ; montrées dans leur ordre d'origine.
function keepFirstPhotos(ids, max, favorites) {
    if (ids.length <= max) return ids;
    if (!favorites?.size) return ids.slice(0, max);
    const kept = new Set([...new Set([...ids.filter((id) => favorites.has(id)), ...ids])].slice(0, max));
    return ids.filter((id) => kept.has(id));
}

export function buildParcoursTimeline(reconstructed, {
    pace = PACE_REGULAR, photosByStop = null, photosByLeg = null, photoFavorites = null, legPaths = null,
    trackLegKeys = null,
    endCard = false, openCard = false, options = null, timing = null,
} = {}) {
    const o = { ...TIMELINE_DEFAULTS, ...(options || {}) };
    const proportional = pace === PACE_PROPORTIONAL;
    const stops = [];
    const legs = [];
    const days = [];
    const rawDays = Array.isArray(reconstructed?.days) ? reconstructed.days : [];
    const origin = rawDays.length ? dayNumber(rawDays[0].date) : NaN;
    const openCardQ = openCard ? o.openCardQ : 0;
    const openDescentQ = openCard ? o.openDescentQ : 0;
    let q = openCardQ + openDescentQ + o.introQ;
    let km = 0;
    for (const rawDay of rawDays) {
        const dayStops = Array.isArray(rawDay?.stops) ? rawDay.stops : [];
        if (dayStops.length === 0) continue;
        const dayIndex = days.length;
        const legByKey = new Map((rawDay.legs || []).map((leg) => [`${leg.from}>${leg.to}`, leg]));
        days.push({
            date: rawDay.date,
            dayNumber: Number.isFinite(origin) ? dayNumber(rawDay.date) - origin + 1 : dayIndex + 1,
            first: stops.length,
            last: stops.length + dayStops.length - 1,
            startQ: q,
        });
        for (let k = 0; k < dayStops.length; k++) {
            const stop = dayStops[k];
            if (stops.length > 0) {
                const prev = stops[stops.length - 1];
                const night = k === 0;
                // Trajet entre deux journées dont l'utilisateur a choisi le
                // mode (vol, train de nuit) : reste la transition entre les
                // journées, mais le voyage se voit — temps d'un trajet en
                // plus, ni obscurité ni lune.
                const nightMode = night && TRAVEL_MODES.includes(rawDay.arrivalMode) ? rawDay.arrivalMode : null;
                const leg = night ? null : legByKey.get(`${prev.key}>${stop.key}`);
                const known = night ? null : legPaths?.get?.(`${prev.key}>${stop.key}`) || null;
                const knownCum = known ? cumulativeKm(known) : null;
                const legKm = knownCum ? knownCum[knownCum.length - 1] : (leg ? leg.km : distanceKm(prev, stop));
                // Vol sans chemin connu : un arc, à la distance du sol — sa
                // courbure ne compte pas de kilomètres en plus.
                const arc = !known && isFlight(night ? { night, forced: nightMode } : leg)
                    ? flightArc(prev, stop) : null;
                const path = known || arc;
                const cum = arc ? scaledCumulativeKm(arc, legKm) : knownCum;
                const travelQ = clamp(o.legQPerSqrtKm * Math.sqrt(legKm), o.legMinQ, o.legMaxQ);
                let duration;
                let cardFromShare = null;
                if (night) {
                    // Trou calendaire avant la journée : la nuit dure plus —
                    // ellipse ressentie (lendemain ×1, un jour sauté ×1,5,
                    // plafond ×2).
                    const jump = Math.max(1,
                        (days[dayIndex].dayNumber || 0) - (days[dayIndex - 1].dayNumber || 0));
                    duration = quanta(o.nightQ * Math.min(2, 1 + 0.5 * (jump - 1)));
                    if (nightMode) {
                        // Le carton du jour garde son temps, en fin de
                        // voyage : le trajet se voit d'abord.
                        const cardQ = duration * (1 - SCENE_DEFAULTS.cardFromShare);
                        duration += quanta(travelQ);
                        cardFromShare = 1 - cardQ / duration;
                    }
                }
                else if (proportional) {
                    // Le trajet dure ce que dit l'horaire (ancres comprises),
                    // à défaut l'estimation du trajet.
                    const depart = (prev.arrivalMin ?? 0) + (prev.visitMin ?? 0);
                    const scheduled = Number.isFinite(stop.arrivalMin) ? stop.arrivalMin - depart : NaN;
                    const minutes = scheduled > 0 ? scheduled : (leg?.minutes ?? 0);
                    duration = quanta(minutes * o.propQPerMinute, o.propMinLegQ);
                } else duration = quanta(travelQ);
                // Photos en chemin : un arrêt à la position de chacune (le
                // point du trajet le plus proche), le temps de la montrer —
                // même plafond et même règle de dépassement qu'une étape.
                let legPhotos = [];
                let legPhotoQ = 0;
                const found = night ? null : photosByLeg?.get?.(`${prev.key}>${stop.key}`);
                if (found?.length) {
                    const ids = found.map((r) => r.id);
                    const kept = o.photoOverflow === 'first'
                        ? new Set(keepFirstPhotos(ids, o.maxPhotosPerStop, photoFavorites)) : null;
                    const points = path || [[prev.lon, prev.lat], [stop.lon, stop.lat]];
                    const along = cum || cumulativeKm(points);
                    legPhotos = found.filter((r) => !kept || kept.has(r.id))
                        .map((r) => ({ id: r.id, minutes: r.minutes, ...nearestAlong(points, along, [r.lon, r.lat]) }))
                        .sort((a, b) => a.f - b.f);
                    legPhotoQ = o.photoQ * Math.min(legPhotos.length, o.maxPhotosPerStop) / legPhotos.length;
                    duration += legPhotoQ * legPhotos.length;
                }
                legs.push({
                    from: stops.length - 1,
                    to: stops.length,
                    startQ: q,
                    endQ: q + duration,
                    km: legKm,
                    // Chemin d'un itinéraire (lot 6) : son mode ; d'une trace : « track ».
                    // Chemin hors trace (`trackLegKeys`, quand donné) : ligne
                    // brisée par des points de passage — le mode du trajet.
                    mode: night ? 'night' : (leg?.routed ? leg.mode
                        : known && (!trackLegKeys || trackLegKeys.has(`${prev.key}>${stop.key}`)) ? 'track'
                            : (leg?.mode || 'walk')),
                    // Mode imposé par l'utilisateur pour ce trajet : prime
                    // pour le pictogramme, y compris sur une trace. Entre deux
                    // journées : le mode choisi, null pour une nuit.
                    forced: night ? nightMode : (leg?.forced || null),
                    // Mode déduit des deux bouts (de gare à gare…).
                    ...(!night && leg?.hub ? { hub: leg.hub } : {}),
                    night,
                    ...(cardFromShare !== null ? { cardFromShare } : {}),
                    photos: legPhotos,
                    photoQ: legPhotoQ,
                    ...(path ? { path, cum } : {}),
                    ...(arc ? { arc: true } : {}),
                });
                if (night) days[dayIndex].startQ = q;
                q += duration;
                km += legKm;
            }
            let dwell;
            // Retour au parking (`returnOf`) : bref arrêt, comme une base.
            if (stop.kind === 'base' || stop.returnOf) dwell = o.baseQ;
            else if (proportional) dwell = quanta((stop.visitMin ?? 0) * o.propQPerMinute, o.propMinStopQ);
            else dwell = o.stopQ;
            // Photos : chacune a son temps d'écran, ajouté à celui de l'étape.
            // Au-delà du plafond, elles se partagent ce temps, ou seules les
            // premières restent (créneaux, piles, vignettes et repères suivent)
            // — les favorites d'abord, montrées dans l'ordre de prise de vue.
            const attached = photosByStop?.get?.(stop.key) || [];
            const photos = o.photoOverflow === 'first' ? keepFirstPhotos(attached, o.maxPhotosPerStop, photoFavorites)
                : attached;
            const photoQ = photos.length ? o.photoQ * Math.min(photos.length, o.maxPhotosPerStop) / photos.length : 0;
            dwell += photoQ * photos.length;
            // Planche de la journée, après la dernière étape (et ses photos).
            let recapQ = 0;
            let recapPhotos = [];
            if (o.dayRecapQ > 0 && k === dayStops.length - 1) {
                const first = days[dayIndex].first;
                const shown = [];
                for (let i = first; i < stops.length; i++) {
                    const leg = i > first ? legs[i - 1] : null;
                    for (const p of leg?.photos || []) shown.push(p.id);
                    shown.push(...stops[i].photos);
                }
                for (const p of legs[stops.length - 1]?.photos || []) {
                    if (stops.length > first) shown.push(p.id);
                }
                shown.push(...photos);
                if (shown.length >= DAY_RECAP_MIN) {
                    recapQ = o.dayRecapQ;
                    recapPhotos = pickRecapPhotos(shown, photoFavorites);
                    dwell += recapQ;
                }
            }
            stops.push({ ...stop, q, departQ: q + dwell, day: dayIndex, km, photos, photoQ, recapQ, recapPhotos });
            q += dwell;
        }
    }
    const quantaCount = stops.length ? q + o.outroQ + (endCard ? o.endCardQ : 0) : 0;
    return compressTimeline(
        {
            quanta: quantaCount, endCardQ: endCard ? o.endCardQ : 0,
            openCardQ, openDescentQ, stops, legs, days, totalKm: km,
            softMode: reconstructed?.softMode === 'bike' ? 'bike' : 'walk',
        },
        timing, o,
    );
}

// Part du budget que les contenus « à lire » (photos, nuits, cartons) peuvent
// occuper au maximum quand la durée est imposée : au-delà, leurs planchers se
// réduisent ensemble plutôt que d'écraser les visites et les trajets.
const FLOOR_MAX_SHARE = 0.7;

// Réalloue les quanta de la chronologie naturelle quand le quantum est
// compressé (msPerDay < QUANTUM_MS) : les contenus à lire gardent leur durée
// écran naturelle — leur plancher —, le reste absorbe la compression.
function compressTimeline(tl, timing, o) {
    const msPerDay = Number(timing?.msPerDay);
    if (!tl.stops.length || !Number.isFinite(msPerDay) || !(msPerDay < QUANTUM_MS)) return tl;
    const stretch = QUANTUM_MS / msPerDay;   // > 1 : un quantum vaut moins de 100 ms
    const floorQ = (naturalQ) => Math.max(1, Math.round(naturalQ * stretch));
    const items = {
        // Ouverture : la descente de caméra absorbe la compression (le zoom
        // continue simplement plus loin dans l'étape). Le carton, lui, est
        // un prologue alloué à part — il ne fait pas rétrécir les planchers
        // des photos, nuits et autres contenus à lire.
        openDescent: { natural: tl.openDescentQ, elastic: true },
        intro: { natural: o.introQ, floor: true },
        outro: { natural: o.outroQ, floor: true },
        endCard: { natural: tl.endCardQ, floor: true },
    };
    // Par étape : durée hors photos (élastique) et bloc des photos (plancher) ;
    // par trajet : trajet de jour (élastique) ou nuit (plancher).
    const baseDwells = tl.stops.map((stop) => {
        const block = stop.photoQ * stop.photos.length;
        return { natural: (stop.departQ - stop.q) - block - (stop.recapQ || 0), elastic: true };
    });
    // Planche de la journée : un contenu à lire (plancher).
    const recapBlocks = tl.stops.map((stop) => (stop.recapQ > 0 ? { natural: stop.recapQ, floor: true } : null));
    const photoBlocks = tl.stops.map((stop) => {
        const block = stop.photoQ * stop.photos.length;
        return block > 0 ? { natural: block, floor: true } : null;
    });
    // Trajet : son mouvement (élastique, plancher la nuit) et le bloc de ses
    // arrêts photo (plancher, comme celui d'une étape).
    const legBlocks = tl.legs.map((leg) => {
        const block = (leg.photoQ || 0) * (leg.photos?.length || 0);
        return block > 0 ? { natural: block, floor: true } : null;
    });
    const legItems = tl.legs.map((leg, i) => ({
        natural: leg.endQ - leg.startQ - (legBlocks[i]?.natural || 0), floor: leg.night,
    }));
    const all = [items.openDescent, items.intro, items.outro, items.endCard,
        ...baseDwells, ...photoBlocks.filter(Boolean), ...recapBlocks.filter(Boolean),
        ...legItems, ...legBlocks.filter(Boolean)]
        .filter((it) => it.natural > 0);
    let floorTotal = 0;
    let elasticTotal = 0;
    for (const it of all) {
        if (it.floor) floorTotal += floorQ(it.natural);
        else elasticTotal += it.natural;
    }
    let floorScale = 1;
    let elasticScale = 1;
    let openAlloc = tl.openCardQ ? Math.max(1, floorQ(tl.openCardQ)) : 0;
    if (timing.fixedTotal) {
        const budget = tl.quanta;
        // Le prologue garde son temps de lecture, borné au quart de la vidéo
        // en compression extrême ; il n'entre pas dans les 70 % des contenus
        // à lire, qui gardent donc leur plancher à elles.
        if (openAlloc) openAlloc = Math.max(1, Math.min(openAlloc, Math.floor(budget * 0.25)));
        const cap = Math.floor(budget * FLOOR_MAX_SHARE);
        if (floorTotal > cap) floorScale = cap / floorTotal;
        const pool = Math.max(0, budget - openAlloc - Math.min(floorTotal, cap));
        elasticScale = elasticTotal > 0 ? pool / elasticTotal : 0;
    }
    const rawOf = (it) => (it.floor ? floorQ(it.natural) * floorScale : it.natural * elasticScale);
    const alloc = new Map();
    const allocOf = (it) => alloc.get(it) ?? Math.max(1, Math.round(rawOf(it)));
    // Durée imposée : le total doit valoir EXACTEMENT le budget. Arrondis
    // un à un, les éléments dérivaient de quelques quanta ; le plan de
    // rythme (ui.js) recalculait alors le quantum sur ce total, la
    // chronologie se reconstruisait avec, dérivait dans l'autre sens… sans
    // jamais converger (mygcflow:timing-plan) : la barre de chronologie
    // oscillait au repos. Le reste d'arrondi va aux éléments élastiques
    // (puis aux planchers en dernier recours) selon leur part fractionnaire.
    if (timing.fixedTotal) {
        const used = [
            tl.openDescentQ ? items.openDescent : null, items.intro,
            ...baseDwells, ...photoBlocks, ...recapBlocks, ...legItems, ...legBlocks,
            items.outro, tl.endCardQ ? items.endCard : null,
        ].filter(Boolean);
        for (const it of used) alloc.set(it, allocOf(it));
        let diff = tl.quanta - openAlloc - used.reduce((sum, it) => sum + alloc.get(it), 0);
        // Élastiques d'abord (planchers seulement s'il n'y en a plus à
        // ajuster) ; parmi eux, le plus gros reste d'arrondi reçoit — ou le
        // plus petit cède — le quantum en premier. Jamais sous 1 quantum.
        const remainder = (it) => rawOf(it) - alloc.get(it);
        while (diff !== 0) {
            const sign = diff > 0 ? 1 : -1;
            const movable = used.filter((it) => sign > 0 || alloc.get(it) > 1);
            const elastic = movable.filter((it) => !it.floor);
            const pool = (elastic.length ? elastic : movable)
                .sort((a, b) => sign * (remainder(b) - remainder(a)));
            if (!pool.length) break;
            for (const it of pool.slice(0, Math.abs(diff))) {
                alloc.set(it, alloc.get(it) + sign);
                diff -= sign;
            }
        }
    }
    // Le carton alloué est retenu sur la chronologie : la caméra en tient la
    // vue d'ensemble, puis descend vers le départ (parcours_camera.mjs).
    tl.openCardQ = openAlloc;
    tl.openDescentQ = tl.openDescentQ ? allocOf(items.openDescent) : 0;
    let q = tl.openCardQ + tl.openDescentQ + allocOf(items.intro);
    if (tl.days.length) tl.days[0].startQ = q;
    for (let i = 0; i < tl.stops.length; i++) {
        const stop = tl.stops[i];
        const leg = i > 0 ? tl.legs[i - 1] : null;
        if (leg) {
            const legBlockQ = legBlocks[i - 1] ? allocOf(legBlocks[i - 1]) : 0;
            leg.startQ = q;
            leg.endQ = q + allocOf(legItems[i - 1]) + legBlockQ;
            if (legBlockQ) leg.photoQ = legBlockQ / leg.photos.length;
            q = leg.endQ;
            if (leg.night) tl.days[stop.day].startQ = leg.startQ;
        }
        const blockQ = photoBlocks[i] ? allocOf(photoBlocks[i]) : 0;
        stop.photoQ = blockQ ? blockQ / stop.photos.length : 0;
        stop.q = q;
        stop.recapQ = recapBlocks[i] ? allocOf(recapBlocks[i]) : 0;
        stop.departQ = q + allocOf(baseDwells[i]) + blockQ + stop.recapQ;
        q = stop.departQ;
    }
    tl.endCardQ = tl.endCardQ ? allocOf(items.endCard) : 0;
    tl.quanta = q + allocOf(items.outro) + tl.endCardQ;
    return tl;
}

const DEG = Math.PI / 180;
function distanceKm(a, b) {
    const dLat = (b.lat - a.lat) * DEG;
    const dLon = (b.lon - a.lon) * DEG;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function smoothstep(t) {
    return t * t * (3 - 2 * t);
}

// Inverse de smoothstep sur [0, 1] (forme close).
function smoothstepInverse(y) {
    return 0.5 - Math.sin(Math.asin(clamp(1 - 2 * y, -1, 1)) / 3);
}

// Point d'un trajet le plus proche de `p` ([lon, lat]) : { f (fraction de
// distance, 0..1), lon, lat }. `points` : le chemin, ou [départ, arrivée] ;
// `cum` : ses km cumulés.
function nearestAlong(points, cum, p) {
    if (points.length < 2) return { f: 0, lon: points[0][0], lat: points[0][1] };
    const kx = Math.cos(p[1] * DEG) * 111.195;
    let best = null;
    for (let i = 0; i + 1 < points.length; i++) {
        const ax = (points[i][0] - p[0]) * kx;
        const ay = (points[i][1] - p[1]) * 111.195;
        const dx = (points[i + 1][0] - points[i][0]) * kx;
        const dy = (points[i + 1][1] - points[i][1]) * 111.195;
        const len2 = dx * dx + dy * dy;
        const u = len2 > 0 ? clamp(-(ax * dx + ay * dy) / len2, 0, 1) : 0;
        const d = Math.hypot(ax + u * dx, ay + u * dy);
        if (!best || d < best.d) best = { d, i, u };
    }
    const total = cum[cum.length - 1];
    const a = points[best.i];
    const b = points[best.i + 1];
    const along = cum[best.i] + best.u * (cum[best.i + 1] - cum[best.i]);
    return { f: total > 0 ? clamp(along / total, 0, 1) : 0, lon: a[0] + (b[0] - a[0]) * best.u, lat: a[1] + (b[1] - a[1]) * best.u };
}

// Arrêts photo d'un trajet (photos en chemin, `leg.photos` triées par f) :
// [{ id, k, fromQ, toQ }]. Le géocacheur s'arrête à chaque photo — à sa
// fraction de distance f, le temps `photoQ` — et le reste du trajet garde
// l'adoucissement d'un trajet sans arrêt. Recalculés quand la chronologie
// est réallouée (compressTimeline déplace startQ / endQ).
const pausesMemo = new WeakMap();

export function legPauses(leg) {
    const photos = leg?.photos;
    if (!photos?.length || !(leg.photoQ > 0)) return [];
    const memo = pausesMemo.get(leg);
    if (memo && memo.startQ === leg.startQ && memo.endQ === leg.endQ && memo.photoQ === leg.photoQ) return memo.pauses;
    const moving = Math.max(0, leg.endQ - leg.startQ - leg.photoQ * photos.length);
    const pauses = photos.map((photo, k) => {
        const fromQ = leg.startQ + smoothstepInverse(photo.f) * moving + k * leg.photoQ;
        return { id: photo.id, k, fromQ, toQ: fromQ + leg.photoQ };
    });
    pausesMemo.set(leg, { startQ: leg.startQ, endQ: leg.endQ, photoQ: leg.photoQ, pauses });
    return pauses;
}

// Avancement d'un trajet à `qf` (0..1, avant adoucissement), arrêts photo
// exclus : pendant un arrêt, il ne bouge pas.
function legTime(leg, qf) {
    const span = leg.endQ - leg.startQ;
    const pauses = legPauses(leg);
    if (!pauses.length) return clamp((qf - leg.startQ) / Math.max(1e-9, span), 0, 1);
    let paused = 0;
    for (const pause of pauses) paused += clamp(qf - pause.fromQ, 0, pause.toQ - pause.fromQ);
    const moving = span - leg.photoQ * pauses.length;
    return clamp((qf - leg.startQ - paused) / Math.max(1e-9, moving), 0, 1);
}

// Heure affichée le long d'un trajet de jour (`t` : avancement de legTime) :
// interpolée du départ à l'arrivée, en passant par l'heure de chaque photo
// en chemin à son arrêt (heures de confiance) — gardée entre ses voisines.
function legClock(leg, t, depart, arrival) {
    const knots = [[0, depart]];
    for (const photo of leg.photos || []) {
        if (!Number.isFinite(photo.minutes)) continue;
        const prev = knots[knots.length - 1][1];
        knots.push([smoothstepInverse(photo.f), clamp(photo.minutes, Math.min(prev, arrival), Math.max(prev, arrival))]);
    }
    knots.push([1, arrival]);
    for (let i = 1; i < knots.length; i++) {
        const [t1, m1] = knots[i];
        if (t > t1 && i < knots.length - 1) continue;
        const [t0, m0] = knots[i - 1];
        return t1 > t0 ? m0 + (m1 - m0) * clamp((t - t0) / (t1 - t0), 0, 1) : m1;
    }
    return arrival;
}

function cumulativeKm(path) {
    const cum = [0];
    for (let i = 1; i < path.length; i++) {
        cum.push(cum[i - 1] + distanceKm({ lon: path[i - 1][0], lat: path[i - 1][1] }, { lon: path[i][0], lat: path[i][1] }));
    }
    return cum;
}

// Les mêmes, ramenés à une longueur donnée (arc d'un vol).
function scaledCumulativeKm(path, km) {
    const cum = cumulativeKm(path);
    const total = cum[cum.length - 1];
    return total > 0 ? cum.map((value) => (value / total) * km) : cum;
}

// Longueur d'un chemin [[lon, lat], …] en km (trajet sur une trace GPS).
export function pathLengthKm(path) {
    if (!Array.isArray(path) || path.length < 2) return 0;
    const cum = cumulativeKm(path);
    return cum[cum.length - 1];
}

// Cumul de longueur valide pour `path` : celui donné s'il est aligné et
// monotone, sinon la longueur cartésienne des coordonnées elles-mêmes. Le
// repli ne sert qu'aux lignes déjà dans l'espace où elles seront mesurées —
// un chemin [lon, lat] doit arriver avec ses kilomètres cumulés.
function cumulativeFor(path, cumulative) {
    if (Array.isArray(cumulative) && cumulative.length === path.length) {
        let monotonic = true;
        for (let i = 0; i < cumulative.length; i++) {
            if (!Number.isFinite(cumulative[i]) || (i > 0 && cumulative[i] < cumulative[i - 1])) monotonic = false;
        }
        if (monotonic) return cumulative;
    }
    const cum = [0];
    for (let i = 1; i < path.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    }
    return cum;
}

function cutAtDistance(path, cum, target) {
    if (target <= 0) return { index: 0, f: 0 };
    if (target >= cum[cum.length - 1]) return { index: path.length - 2, f: 1 };
    let lo = 0;
    let hi = cum.length - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= target) lo = mid;
        else hi = mid;
    }
    const span = cum[hi] - cum[lo];
    return { index: lo, f: span > 0 ? (target - cum[lo]) / span : 0 };
}

function pointAtCut(path, cut) {
    const p = path[cut.index];
    const r = path[Math.min(cut.index + 1, path.length - 1)];
    return [p[0] + (r[0] - p[0]) * cut.f, p[1] + (r[1] - p[1]) * cut.f];
}

// Découpe d'une polyligne aux fractions de longueur `fractions` — bornes
// complètes, 0 et 1 compris pour couvrir toute la ligne ; elles sont triées,
// écrêtées et dédupliquées. Renvoie un tableau de polylignes [début, …, fin]
// par intervalle, avec les sommets d'origine strictement intérieurs. Un
// cumul de distances peut être fourni (les km réels du chemin, par exemple) :
// il décide où tombent les fractions, tandis que l'interpolation est faite
// dans les coordonnées de `path` — ainsi une géométrie projetée se découpe
// aux distances réelles tout en restant sur ses segments déjà rendus. Chemin
// de longueur nulle ou bornes vides : [].
export function slicePolylineAtFractions(path, fractions, cumulative = null) {
    if (!Array.isArray(path) || path.length < 2 || !Array.isArray(fractions) || fractions.length < 2) return [];
    const cum = cumulativeFor(path, cumulative);
    const total = cum[cum.length - 1];
    if (!(total > 0)) return [];
    const bounds = [...new Set(fractions.map(Number).filter(Number.isFinite).map((f) => clamp(f, 0, 1)))]
        .sort((a, b) => a - b);
    if (bounds.length < 2) return [];
    const cuts = bounds.map((f) => ({ ...cutAtDistance(path, cum, f * total), target: f * total }));
    const out = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
        const a = cuts[i];
        const b = cuts[i + 1];
        if (!(b.target > a.target)) continue;
        const coords = [pointAtCut(path, a)];
        for (let v = a.index + 1; v <= b.index; v++) {
            if (cum[v] > a.target && cum[v] < b.target) coords.push(path[v]);
        }
        coords.push(pointAtCut(path, b));
        out.push(coords);
    }
    return out;
}

// Quantum auquel la tête atteint la fraction de distance `progress` d'un
// trajet. L'avancement visible est adouci (`smoothstep`) et les arrêts photo
// suspendent la progression : ce n'est PAS startQ + progress × durée. La
// lecture inverse garde la couleur d'un point du trajet à la même source que
// la pastille au moment où la tête y passe. À la fraction exacte d'une
// photo, la position est immobile pendant tout l'arrêt : le début de l'arrêt
// est choisi (la température y est déjà celle du passage).
export function legQuantumAtProgress(leg, progress) {
    if (!leg || !Number.isFinite(leg.startQ) || !Number.isFinite(leg.endQ)) return NaN;
    const span = leg.endQ - leg.startQ;
    if (!(span > 0)) return leg.startQ;
    const t = smoothstepInverse(clamp(progress, 0, 1));
    const pauses = legPauses(leg);
    if (!pauses.length) return leg.startQ + t * span;
    const moving = Math.max(0, span - leg.photoQ * pauses.length);
    if (!(moving > 0)) return leg.startQ;
    let paused = 0;
    for (const pause of pauses) {
        const photo = leg.photos?.[pause.k];
        if (photo && smoothstepInverse(photo.f) < t - 1e-12) paused += leg.photoQ;
    }
    return leg.startQ + t * moving + paused;
}

// Avancement `progress` (0..1, en distance) le long d'un trajet : { index, f }
// — la position est entre path[index] et path[index + 1], à la fraction f.
// Sans chemin, le trajet est le segment [départ, arrivée] (index 0).
export function legCut(leg, progress) {
    if (!leg?.path || leg.path.length < 2) return { index: 0, f: progress };
    const total = leg.cum[leg.cum.length - 1];
    if (!(total > 0)) return { index: 0, f: 0 };
    const target = progress * total;
    let lo = 0;
    let hi = leg.cum.length - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (leg.cum[mid] <= target) lo = mid;
        else hi = mid;
    }
    const span = leg.cum[hi] - leg.cum[lo];
    return { index: lo, f: span > 0 ? (target - leg.cum[lo]) / span : 0 };
}

// Points du trajet parcourus jusqu'à `progress` ([lon, lat], départ compris,
// position courante en dernier).
export function legPoints(timeline, legIndex, progress) {
    const leg = timeline.legs[legIndex];
    const a = timeline.stops[leg.from];
    const b = timeline.stops[leg.to];
    const path = leg.path || [[a.lon, a.lat], [b.lon, b.lat]];
    if (progress >= 1) return path;
    const { index, f } = legCut(leg, progress);
    const p = path[index];
    const r = path[Math.min(index + 1, path.length - 1)];
    return [...path.slice(0, index + 1), [p[0] + (r[0] - p[0]) * f, p[1] + (r[1] - p[1]) * f]];
}

// Position à `progress` le long du trajet `legIndex` ([lon, lat]) : le
// dernier point de legPoints, sans recopier le chemin.
export function pointOnLeg(timeline, legIndex, progress) {
    const leg = timeline.legs[legIndex];
    const a = timeline.stops[leg.from];
    const b = timeline.stops[leg.to];
    const path = leg.path || [[a.lon, a.lat], [b.lon, b.lat]];
    if (progress >= 1) return path[path.length - 1];
    const { index, f } = legCut(leg, progress);
    const p = path[index];
    const r = path[Math.min(index + 1, path.length - 1)];
    return [p[0] + (r[0] - p[0]) * f, p[1] + (r[1] - p[1]) * f];
}

// Dernière étape atteinte à la position `qf` (quanta fractionnaires) : -1
// avant la première.
export function reachedIndex(timeline, qf) {
    const stops = timeline?.stops || [];
    let lo = 0;
    let hi = stops.length - 1;
    let found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (stops[mid].q <= qf) {
            found = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    return found;
}

// Trajet en cours à `qf` (index dans `legs`), ou -1.
export function legIndexAt(timeline, qf) {
    const legs = timeline?.legs || [];
    let lo = 0;
    let hi = legs.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (qf < legs[mid].startQ) hi = mid - 1;
        else if (qf >= legs[mid].endQ) lo = mid + 1;
        else return mid;
    }
    return -1;
}

// Position du géocacheur à `qf` : { lon, lat, leg, progress } ; progress
// (0..1, adouci) le long du trajet `leg` (-1 à l'arrêt). null sans étape.
export function headAt(timeline, qf) {
    const stops = timeline?.stops || [];
    if (stops.length === 0) return null;
    const legIndex = legIndexAt(timeline, qf);
    if (legIndex >= 0) {
        const leg = timeline.legs[legIndex];
        const progress = smoothstep(legTime(leg, qf));
        const [lon, lat] = pointOnLeg(timeline, legIndex, progress);
        return { lon, lat, leg: legIndex, progress };
    }
    const reached = Math.max(0, reachedIndex(timeline, qf));
    return { lon: stops[reached].lon, lat: stops[reached].lat, leg: -1, progress: 0 };
}

// Comptes cumulés d'étapes par nature, pré-calculés une fois par
// chronologie : `stateAt` les lit en O(1) au lieu de recompter les étapes
// atteintes à chaque appel (plusieurs fois par image pendant la lecture).
const countPrefixMemo = new WeakMap();

function countPrefix(timeline) {
    let prefix = countPrefixMemo.get(timeline);
    if (!prefix) {
        const stops = timeline?.stops || [];
        const counted = new Int32Array(stops.length + 1);
        const finds = new Int32Array(stops.length + 1);
        const labs = new Int32Array(stops.length + 1);
        const favorites = new Int32Array(stops.length + 1);
        for (let i = 0; i < stops.length; i++) {
            const kind = stops[i].kind;
            counted[i + 1] = counted[i];
            finds[i + 1] = finds[i];
            labs[i + 1] = labs[i];
            favorites[i + 1] = favorites[i];
            if (kind === 'place' || kind === 'base') continue;
            counted[i + 1]++;
            if (kind === 'lab') labs[i + 1]++;
            else if (kind === 'find') {
                finds[i + 1]++;
                if (stops[i].favorite) favorites[i + 1]++;
            }
        }
        prefix = { counted, finds, labs, favorites };
        countPrefixMemo.set(timeline, prefix);
    }
    return prefix;
}

// État affiché à `qf` : étape atteinte, journée, heure (minutes depuis
// minuit, interpolée entre les heures reconstruites), heure estimée ou sûre,
// distance parcourue, comptes d'étapes par nature.
export function stateAt(timeline, qf) {
    const stops = timeline?.stops || [];
    if (stops.length === 0) return null;
    const reached = reachedIndex(timeline, qf);
    const legIndex = legIndexAt(timeline, qf);
    let dayIndex;
    let minutes;
    let estimated;
    let km;
    if (legIndex >= 0) {
        const leg = timeline.legs[legIndex];
        const a = stops[leg.from];
        const b = stops[leg.to];
        const t = legTime(leg, qf);
        if (leg.night) {
            // La nuit : la nouvelle journée commence, l'heure est celle de la
            // première étape du lendemain.
            dayIndex = b.day;
            minutes = b.arrivalMin;
            estimated = b.confidence !== 'anchored';
        } else {
            dayIndex = a.day;
            const depart = a.arrivalMin + (a.visitMin ?? 0);
            minutes = legClock(leg, t, depart, b.arrivalMin);
            estimated = a.confidence !== 'anchored' || b.confidence !== 'anchored';
        }
        km = a.km + leg.km * smoothstep(t);
    } else {
        const at = stops[Math.max(0, reached)];
        dayIndex = at.day;
        if (reached < 0) {
            minutes = at.arrivalMin;
        } else {
            const t = clamp((qf - at.q) / Math.max(1e-9, at.departQ - at.q), 0, 1);
            minutes = at.arrivalMin + (at.visitMin ?? 0) * t;
        }
        estimated = at.confidence !== 'anchored';
        km = reached < 0 ? 0 : at.km;
    }
    // Lieux et bases posés par l'utilisateur : pas des étapes du parcours
    // (comptes cumulés pré-calculés à la construction).
    const counts = countPrefix(timeline);
    const counted = counts.counted[reached + 1];
    const finds = counts.finds[reached + 1];
    const labs = counts.labs[reached + 1];
    const favorites = counts.favorites[reached + 1];
    const day = timeline.days[dayIndex];
    return {
        reached,
        stopsReached: counted,
        finds,
        labs,
        favorites,
        dayIndex,
        date: day?.date ?? null,
        dayNumber: day?.dayNumber ?? dayIndex + 1,
        minutes,
        estimated,
        km,
    };
}

// Heure affichée selon le réglage : « 10:40 », « ≈ 10:40 », une tranche de
// la journée (`slotLabels` : { morning, noon, afternoon, evening }, fournis
// traduits par l'appelant) ou rien.
export function formatClock(minutes, estimated, mode, slotLabels = {}) {
    if (!Number.isFinite(minutes) || mode === HOURS_NONE) return '';
    if (mode === HOURS_SLOTS) {
        const h = minutes / 60;
        if (h < 12) return slotLabels.morning ?? '';
        if (h < 14) return slotLabels.noon ?? '';
        if (h < 18) return slotLabels.afternoon ?? '';
        return slotLabels.evening ?? '';
    }
    const total = clamp(Math.round(minutes), 0, 24 * 60 - 1);
    const text = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    return mode === HOURS_APPROX && estimated ? `≈ ${text}` : text;
}

// Trajets à dessiner jusqu'à `qf` : index des trajets terminés et, s'il y en
// a un, le trajet en cours avec sa part parcourue. Les fins de trajet
// croissent le long de la chronologie : borne dichotomique.
export function trailAt(timeline, qf) {
    const legs = timeline?.legs || [];
    let done = 0;
    let hi = legs.length;
    while (done < hi) {
        const mid = (done + hi) >> 1;
        if (legs[mid].endQ <= qf) done = mid + 1;
        else hi = mid;
    }
    const current = done < legs.length && legs[done].startQ <= qf
        ? { leg: done, progress: smoothstep(legTime(legs[done], qf)) }
        : null;
    return { done, current };
}

// Étapes qui apparaissent dans les quanta [first, last] (index dans `stops`).
// Les quanta croissent le long de la chronologie : bornes dichotomiques.
export function stopsInRange(timeline, first, last) {
    const stops = timeline?.stops || [];
    const out = [];
    let lo = 0;
    let hi = stops.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (stops[mid].q < first) lo = mid + 1;
        else hi = mid;
    }
    for (let i = lo; i < stops.length && stops[i].q <= last; i++) out.push(i);
    return out;
}

// Dernière étape apparue au quantum `q` (index dans `stops`, -1 avant la
// première) : l'étape en cours de la liste pendant la lecture.
export function lastStopReached(timeline, q) {
    const stops = timeline?.stops || [];
    let lo = 0;
    let hi = stops.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (stops[mid].q <= q) lo = mid + 1;
        else hi = mid;
    }
    return lo - 1;
}

// --- Nuit, cartons de jour, tête (lot 7) ---------------------------------------

export const SCENE_DEFAULTS = Object.freeze({
    nightRampShare: 0.3,  // part de la nuit pour assombrir (puis éclaircir)
    cardFromShare: 0.25,  // le carton paraît au quart de la nuit…
    cardHoldQ: 6,         // …et reste ce temps après l'arrivée à la 1re étape
    cardFadeQ: 3,
});

// Durées de scène ramenées au rythme de lecture : fondu et maintien du carton
// de journée gardent leur temps écran quand le quantum est compressé (durée
// imposée, rythme rapide). À vitesse naturelle ou plus lente : les défauts.
export function sceneTimingOptions(msPerDay) {
    const scale = QUANTUM_MS / Math.max(1e-3, Number(msPerDay) || QUANTUM_MS);
    if (!(scale > 1)) return {};
    return {
        cardHoldQ: SCENE_DEFAULTS.cardHoldQ * scale,
        cardFadeQ: SCENE_DEFAULTS.cardFadeQ * scale,
    };
}

// Assombrissement de la nuit à `qf` : 0 (jour) à 1 (cœur de la nuit). Aucun
// quand le trajet entre les deux journées a son mode : c'est un voyage.
export function nightLevelAt(timeline, qf, options = {}) {
    const o = { ...SCENE_DEFAULTS, ...options };
    const legIndex = legIndexAt(timeline, qf);
    if (legIndex < 0 || !isPlainNight(timeline.legs[legIndex])) return 0;
    const leg = timeline.legs[legIndex];
    const t = clamp((qf - leg.startQ) / Math.max(1e-9, leg.endQ - leg.startQ), 0, 1);
    return smoothstep(clamp(Math.min(t, 1 - t) / Math.max(1e-9, o.nightRampShare), 0, 1));
}

// Jambes de nuit par étape d'arrivée, calculées une fois par chronologie :
// `dayCardAt` est appelé à chaque image pendant la lecture.
const nightIntoMemo = new WeakMap();

function nightIntoMap(timeline) {
    let map = nightIntoMemo.get(timeline);
    if (!map) {
        map = new Map();
        for (const leg of timeline?.legs || []) if (leg.night) map.set(leg.to, leg);
        nightIntoMemo.set(timeline, map);
    }
    return map;
}

// Bilan d'une journée pour son carton : étapes comptées et km parcourus
// dans la journée (le trajet de nuit qui l'amène n'y compte pas), et saut
// calendaire avant elle (`gapDays` = 1 au lendemain, > 1 après des jours
// vides — la nuit de transition est d'autant plus longue).
export function dayStats(timeline, dayIndex) {
    const day = timeline?.days?.[dayIndex];
    if (!day) return null;
    let counted = 0;
    for (let i = day.first; i <= day.last; i++) {
        const kind = timeline.stops[i]?.kind;
        if (kind !== 'place' && kind !== 'base') counted++;
    }
    const km = Math.max(0, (timeline.stops[day.last]?.km ?? 0) - (timeline.stops[day.first]?.km ?? 0));
    const prev = timeline.days[dayIndex - 1];
    const gapDays = prev ? Math.max(1, (day.dayNumber || 0) - (prev.dayNumber || 0)) : 1;
    return { counted, km, gapDays };
}

// Carton de journée à `qf` : { day (index dans `days`), alpha } ou null.
// Seulement pour un parcours de plusieurs journées : le premier dès le
// début, les suivants pendant la nuit qui y mène.
export function dayCardAt(timeline, qf, options = {}) {
    const days = timeline?.days || [];
    if (days.length < 2) return null;
    const o = { ...SCENE_DEFAULTS, ...options };
    const nightInto = nightIntoMap(timeline);
    for (let d = 0; d < days.length; d++) {
        const first = timeline.stops[days[d].first];
        const night = nightInto.get(days[d].first);
        // « Jour 1 » attend la fin du carton d'ouverture : il s'affiche
        // pendant la descente de la caméra.
        const from = night
            ? night.startQ + (night.endQ - night.startQ) * (night.cardFromShare ?? o.cardFromShare)
            : (timeline.openCardQ || 0);
        const to = first.q + o.cardHoldQ;
        if (qf < from || qf > to) continue;
        const fadeIn = night || timeline.openCardQ ? clamp((qf - from) / o.cardFadeQ, 0, 1) : 1;
        const fadeOut = clamp((to - qf) / o.cardFadeQ, 0, 1);
        return { day: d, alpha: Math.min(fadeIn, fadeOut) };
    }
    return null;
}

// Planches de la chronologie, une par journée qui en a une : [{ day, stop
// (index de sa dernière étape), photos, fromQ, toQ }] — la planche occupe la
// fin du séjour sur cette étape.
const recapsMemo = new WeakMap();
export function dayRecaps(timeline) {
    if (!timeline || typeof timeline !== 'object') return [];
    let list = recapsMemo.get(timeline);
    if (!list) {
        list = [];
        (timeline.stops || []).forEach((stop, i) => {
            if (!(stop.recapQ > 0) || !stop.recapPhotos?.length) return;
            list.push({ day: stop.day, stop: i, photos: stop.recapPhotos, fromQ: stop.departQ - stop.recapQ, toQ: stop.departQ });
        });
        recapsMemo.set(timeline, list);
    }
    return list;
}

// Planche à `qf` : { day, stop, photos, fromQ, toQ, progress (0..1 dans la
// planche), alpha (fondus d'entrée et de sortie) } ou null.
export function dayRecapAt(timeline, qf, options = {}) {
    const o = { ...SCENE_DEFAULTS, ...options };
    for (const recap of dayRecaps(timeline)) {
        if (qf < recap.fromQ) break;
        if (qf > recap.toQ) continue;
        const span = Math.max(1e-9, recap.toQ - recap.fromQ);
        const fade = Math.min(o.cardFadeQ, span / 3);
        return {
            ...recap,
            progress: clamp((qf - recap.fromQ) / span, 0, 1),
            alpha: Math.min(clamp((qf - recap.fromQ) / fade, 0, 1), clamp((recap.toQ - qf) / fade, 0, 1)),
        };
    }
    return null;
}

// Carton d'ouverture à `qf` : { alpha } ou null. Il occupe les `openCardQ`
// premiers quanta — vue d'ensemble du parcours, avant la descente de la
// caméra — temps ajouté quand la chronologie est construite avec `openCard`
// (cartons activés).
export function openCardAt(timeline, qf, options = {}) {
    const to = timeline?.openCardQ || 0;
    if (!(to > 0) || qf < 0 || qf > to) return null;
    const o = { ...SCENE_DEFAULTS, ...options };
    const fadeIn = clamp(qf / o.cardFadeQ, 0, 1);
    const fadeOut = clamp((to - qf) / o.cardFadeQ, 0, 1);
    return { alpha: Math.min(fadeIn, fadeOut) };
}

// Carton final de synthèse à `qf` : { alpha } ou null. Il occupe les
// `endCardQ` derniers quanta, temps ajouté quand la chronologie est
// construite avec `endCard` (cartons activés).
export function endCardAt(timeline, qf, options = {}) {
    if (!timeline?.stops?.length) return null;
    const o = { ...TIMELINE_DEFAULTS, ...SCENE_DEFAULTS, ...options };
    const from = timeline.quanta - (timeline.endCardQ || o.endCardQ);
    if (qf < from || qf > timeline.quanta) return null;
    const fadeIn = clamp((qf - from) / o.cardFadeQ, 0, 1);
    const fadeOut = clamp((timeline.quanta - qf) / o.cardFadeQ, 0, 1);
    return { alpha: Math.min(fadeIn, fadeOut) };
}

export const HEAD_MODES = Object.freeze([...TRAVEL_MODES, 'night']);

// Trajet entre deux journées sans mode choisi : la nuit, lune et pointillés.
export function isPlainNight(leg) {
    return !!leg?.night && !TRAVEL_MODES.includes(leg.forced);
}

// Mode de déplacement d'un trajet `leg` ({ mode, km, forced?, hub?, night? }) qui
// dure `minutes` dans l'horaire, pour le pictogramme : le mode imposé (même
// sur une trace GPS ou entre deux journées), sinon celui de l'itinéraire ou de
// l'estimation ; sur une trace ou en ligne droite, déduit de la vitesse
// (au-delà de 150 km en ligne droite : l'avion). La vitesse ne départage que
// le mode doux du parcours (`softMode` : 'walk' par défaut, ou 'bike') et la
// voiture : un parcours à pied ne devine jamais le vélo (une voiture en
// ville roule souvent sous 22 km/h), un parcours à vélo jamais la marche. De
// gare à gare… (`hub`), la vitesse d'une trace ne dit qu'une chose : assez
// lente, le trajet s'est fait à pied ou à vélo ; sinon c'est le train, pas la
// voiture.
// Partagé par la tête et la liste des étapes (parcours_stops_panel.mjs).
export function travelModeOf(leg, minutes, softMode = 'walk') {
    if (!leg) return softMode === 'bike' ? 'bike' : 'walk';
    if (TRAVEL_MODES.includes(leg.forced)) return leg.forced;
    if (leg.night) return 'night';
    if (TRAVEL_MODES.includes(leg.mode)) return leg.mode;
    if ((leg.mode === 'straight' || leg.forced === 'straight') && leg.km > 150) return 'plane';
    const bike = softMode === 'bike';
    if (Number.isFinite(minutes) && minutes > 0) {
        const speed = leg.km / (minutes / 60);
        if (speed < (bike ? 22 : 7)) return bike ? 'bike' : 'walk';
        if (leg.hub) return leg.hub;
        return speed > 250 ? 'plane' : 'car';
    }
    if (leg.hub) return leg.hub;
    if (bike) return leg.km <= 20 ? 'bike' : 'car';
    return leg.km <= 1.5 ? 'walk' : 'car';
}

// Trajet (reconstruit, ou entre deux journées) dessiné en arc faute de chemin
// connu : celui que la tête montre en avion — choisi, ou deviné sur un long
// trajet. « En ligne droite » imposé reste une droite.
export function isFlight(leg) {
    return !!leg && leg.forced !== 'straight' && travelModeOf(leg, NaN) === 'plane';
}

// Trajet sans vrai chemin (option « trajets estimés en pointillés ») : ligne
// droite, ou arc d'un vol.
export function isEstimatedLeg(leg) {
    return !!leg && (!(leg.path?.length >= 2) || leg.arc === true);
}

// Mode effectif du trajet entre deux étapes consécutives `from` → `to` d'une
// journée reconstruite, hors chronologie : `leg` (celui de `day.legs`),
// `path` (chemin d'une trace GPS, sans itinéraire calculé), `forced` (mode
// imposé), `km` (longueur connue ; sinon celle du trajet, ou à vol
// d'oiseau), `softMode` (mode doux du parcours). Le même que la tête de
// lecture : ligne de trajet de la liste, ligne du plan au repos aux couleurs
// des modes.
export function pairTravelMode(from, to, { leg = null, path = null, forced = null, km = NaN, softMode = 'walk' } = {}) {
    const scheduled = (to?.arrivalMin ?? NaN) - ((from?.arrivalMin ?? NaN) + (from?.visitMin ?? 0));
    const minutes = Number.isFinite(scheduled) && scheduled > 0 ? scheduled : (leg?.minutes ?? NaN);
    const length = Number.isFinite(km) ? km
        : (path ? pathLengthKm(path) : (leg?.km ?? distanceKm(from, to)));
    return travelModeOf({ mode: path ? 'track' : (leg?.mode || softMode), km: length, forced, hub: leg?.hub }, minutes, softMode);
}

// Mode du trajet `legIndex` de la chronologie (pictogramme de la tête).
export function legTravelMode(timeline, legIndex) {
    const leg = timeline?.legs?.[legIndex];
    if (!leg) return timeline?.softMode === 'bike' ? 'bike' : 'walk';
    if (leg.night) return travelModeOf(leg);
    const a = timeline.stops[leg.from];
    const b = timeline.stops[leg.to];
    return travelModeOf(leg, (b?.arrivalMin ?? NaN) - ((a?.arrivalMin ?? NaN) + (a?.visitMin ?? 0)),
        timeline.softMode);
}

// Pictogramme de la tête à `qf` : le trajet en cours ; à l'arrêt, le trajet
// qui y a mené (sinon le suivant).
export function headModeAt(timeline, qf) {
    const legs = timeline?.legs || [];
    if (legs.length === 0) return timeline?.softMode === 'bike' ? 'bike' : 'walk';
    const legIndex = legIndexAt(timeline, qf);
    if (legIndex >= 0) return legTravelMode(timeline, legIndex);
    const reached = Math.max(0, reachedIndex(timeline, qf));
    // Jambe qui a mené à l'étape atteinte : la plus récente dont l'arrivée la
    // précède — `to` croît le long de la chronologie, recherche dichotomique.
    // Une nuit coupe : le trajet qui suit reprend la main.
    let lo = 0;
    let hi = legs.length - 1;
    let prev = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (legs[mid].to <= reached) {
            prev = mid;
            lo = mid + 1;
        } else hi = mid - 1;
    }
    if (prev >= 0 && !isPlainNight(legs[prev])) return legTravelMode(timeline, prev);
    // Sinon : le prochain trajet, premier non nocturne dont le départ n'est
    // pas avant l'étape atteinte — `from` croît lui aussi.
    lo = 0;
    hi = legs.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (legs[mid].from < reached) lo = mid + 1;
        else hi = mid;
    }
    for (let k = lo; k < legs.length && isPlainNight(legs[k]); k++) lo++;
    return lo < legs.length ? legTravelMode(timeline, lo) : 'walk';
}

// --- Barre de chronologie --------------------------------------------------------
//
// La barre (timeline_bar.js) compte en « jours » du moteur, donc ici en quanta :
// sa piste couvre `span` quanta à partir de `firstQ`. Le quantum k y est l'état
// affiché après lui (position du moteur ≈ k) — une étape est comptée au premier
// quantum entier qui atteint son arrivée, comme dans stateAt.

function isBarCounted(stop) {
    return stop.kind !== 'place' && stop.kind !== 'base';
}

// Par quantum : arrivées des étapes comptées (`events`, Labs à part dans
// `secondary`) et étapes atteintes à la fin du quantum (`level`) ; `base` :
// étapes arrivées avant `firstQ`.
export function barSeries(timeline, firstQ, span) {
    const n = Math.max(0, Math.floor(Number(span) || 0));
    const events = new Float64Array(n);
    const secondary = new Float64Array(n);
    const level = new Float64Array(n);
    let base = 0;
    for (const stop of timeline?.stops || []) {
        if (!isBarCounted(stop)) continue;
        const offset = Math.ceil(stop.q - 1e-6) - firstQ;
        if (offset < 0) base++;
        else if (offset < n) (stop.kind === 'lab' ? secondary : events)[offset]++;
    }
    let total = base;
    for (let k = 0; k < n; k++) {
        total += events[k] + secondary[k];
        level[k] = total;
    }
    return { events, secondary, level, base };
}

// Repères de la piste :
//   bands : nuits entre deux journées { from, to } (quanta de la piste) ;
//   days  : début de chaque journée { offset, day } (index dans `days`), la
//           première comprise — seulement pour plusieurs journées ;
//   hours : heures pleines d'une journée unique { offset, hour }, au premier
//           quantum où l'heure affichée l'atteint.
export function barTicks(timeline, firstQ, span) {
    const out = { bands: [], days: [], hours: [] };
    const n = Math.max(0, Math.floor(Number(span) || 0));
    const days = timeline?.days || [];
    if (!n || days.length === 0) return out;
    const inAxis = (offset) => offset >= 0 && offset < n;
    if (days.length > 1) {
        for (const leg of timeline.legs || []) {
            if (!leg.night) continue;
            const from = Math.max(0, Math.floor(leg.startQ) - firstQ);
            const to = Math.min(n, Math.ceil(leg.endQ) - firstQ);
            if (to > from) out.bands.push({ from, to });
        }
        // Une journée commence à la piste à la fin de sa nuit (arrivée à sa
        // première étape) : l'étiquette suit la bande au lieu de la couvrir.
        days.forEach((day, d) => {
            const first = timeline.stops[day.first];
            const offset = (d === 0 || !first ? 0 : Math.ceil(first.q - 1e-6)) - firstQ;
            if (inAxis(offset)) out.days.push({ offset, day: d });
        });
        return out;
    }
    let last = NaN;
    for (let k = 0; k < n; k++) {
        const state = stateAt(timeline, firstQ + k);
        const hour = Number.isFinite(state?.minutes) ? Math.floor(state.minutes / 60) : NaN;
        if (!Number.isFinite(hour)) continue;
        if (Number.isFinite(last) && hour > last) out.hours.push({ offset: k, hour });
        last = Number.isFinite(last) ? Math.max(last, hour) : hour;
    }
    return out;
}
