// Photos d'un parcours (MyGCFlow_Plan_Parcours.md, § 8 ; lot 4) : heure
// corrigée, rattachement aux étapes, ancres pour la reconstruction.
//
// Une photo (parcours_photos.py) porte l'heure MURALE de l'appareil
// (`takenAt`, « AAAA-MM-JJTHH:MM:SS »), parfois une position GPS, et le nom
// de l'appareil. Rattachement, du plus sûr au plus faible :
//
// 1. MANUEL (`stopKey`) : choisi par l'utilisateur ;
// 2. POSITION : l'étape la plus proche à moins de PHOTO_MATCH_RADIUS_M, le
//    même jour quand la photo a une heure — position de l'EXIF, ou lue sur
//    une trace GPS à l'heure recalée d'un appareil sans GPS ;
// 3. HEURE : sans position, une photo datée va à l'étape dont
//    la visite (± marge) contient son heure, sinon à l'arrivée la plus proche
//    dans PHOTO_TIME_WINDOW_MIN.
//
// Une photo téléchargée depuis un LOG Geocaching (`gcLog` : code, log, jour
// — parcours_log_photos.py) n'a ni heure ni position (le site retire
// l'EXIF) : elle va à l'étape de sa cache (`logStop`), avant tout autre
// critère sauf le choix manuel.
//
// Heure de la photo : celle de l'appareil, supposée juste (un téléphone suit
// le réseau), corrigée du décalage de son horloge quand l'utilisateur l'a
// recalée (`cameras[].offsetMinutes` ; clé : `cameraKey`, « appareil
// inconnu » sans marque ni modèle). Une horloge très fausse s'écarte
// d'elle-même : une ancre ne vaut que le jour même de l'étape. Heure
// VÉRIFIÉE (`photoTimeVerified`) : photo géolocalisée ou appareil recalé —
// seules références d'un recalage par une paire. Une photo rattachée par
// position ou à la main, datée, devient une ANCRE de son étape (raison
// `photo`) — sauf si l'étape a déjà une heure sûre (épinglée, Lab).
//
// Les ancres changent l'horaire, et l'horaire sert au rattachement par
// l'heure : `reconstructWithPhotos` fait deux passes (reconstruction sans
// photo, rattachement, ancres, reconstruction finale, rattachement final).
//
// Aucune dépendance au DOM ni à OpenLayers : testé sous Node
// (tests/js/parcours_photos.test.mjs).

import { groundDistanceKm } from './travel_trail.mjs';
import { isDerivedStop, reconstructParcours } from './parcours_reconstruct.mjs';

export const PHOTO_MATCH_RADIUS_M = 150;
export const PHOTO_TIME_WINDOW_MIN = 45;
// Marge autour de la visite estimée pour le rattachement par l'heure.
const VISIT_MARGIN_MIN = 10;

export const MATCH_MANUAL = 'manual';
export const MATCH_GPS = 'gps';
// Position lue sur une trace GPS du parcours à l'heure (recalée) de la photo
// (`locatePhotosOnTracks`, parcours_tracks.mjs) : rattachée comme une photo
// géolocalisée, mais jamais ancre — la trace cale déjà ses étapes.
export const MATCH_TRACK = 'track';
export const MATCH_TIME = 'time';
export const MATCH_LOG = 'log';
export const POSITION_TRACK = 'track';

const TAKEN_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

// Décalages par appareil : Map clé d'appareil → minutes.
export function cameraOffsets(cameras) {
    const map = new Map();
    for (const c of Array.isArray(cameras) ? cameras : []) {
        if (c && typeof c.camera === 'string' && Number.isFinite(c.offsetMinutes)) map.set(c.camera, c.offsetMinutes);
    }
    return map;
}

// Clé d'appareil d'une photo (celle d'un recalage) : « marque modèle »,
// suivie de « #numéro » quand l'EXIF donne le numéro de série du boîtier —
// deux appareils du même modèle ont ainsi chacun leur horloge.
// UNKNOWN_CAMERA sans marque ni modèle dans l'EXIF : ces photos partagent
// une horloge, recalable comme les autres.
export const UNKNOWN_CAMERA = '?';

export function cameraKey(photo) {
    if (!photo?.camera) return UNKNOWN_CAMERA;
    return photo.cameraSerial ? `${photo.camera}#${photo.cameraSerial}` : photo.camera;
}

// Décalage d'horloge d'une photo : celui de son boîtier, sinon celui du
// modèle (photos sans numéro de série, ou envoyées avant sa lecture : un
// boîtier recalé ainsi le reste) ; undefined si aucun.
export function photoCameraOffset(photo, offsets = new Map()) {
    const key = cameraKey(photo);
    return offsets.has(key) ? offsets.get(key) : offsets.get(photo?.camera);
}

// Heure corrigée d'une photo : { date: 'AAAA-MM-JJ', minutes } (décalage de
// l'appareil appliqué, la date suit si l'heure passe minuit), ou null.
export function photoClock(photo, offsets = new Map()) {
    const m = TAKEN_RE.exec(String(photo?.takenAt || ''));
    if (!m) return null;
    const offset = photoCameraOffset(photo, offsets) || 0;
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
        + offset * 60000;
    const d = new Date(ms);
    const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    return { date, minutes: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 };
}

export function hasPosition(photo) {
    return Number.isFinite(photo?.lat) && Number.isFinite(photo?.lon);
}

// Photos complétées des positions lues sur la trace (Map id → { lon, lat }) :
// `posSource` les distingue d'une position EXIF. Les autres sont rendues
// telles quelles.
export function withTrackPositions(photos, positions) {
    const list = Array.isArray(photos) ? photos : [];
    if (!positions?.size) return list;
    return list.map((photo) => {
        const at = positions.get(photo?.id);
        return at && !hasPosition(photo) ? { ...photo, lat: at.lat, lon: at.lon, posSource: POSITION_TRACK } : photo;
    });
}

// --- Recalage par une paire de photos ----------------------------------------
//
// Une photo de l'appareil à recaler et une photo de RÉFÉRENCE prise au même
// moment (téléphone géolocalisé, ou appareil déjà recalé) : la différence de
// leurs heures est le décalage de l'appareil. Borné comme côté serveur
// (OFFSET_RANGE_MINUTES de parcours_photos.py) : au-delà, ce n'est plus la
// même sortie.
export const PAIR_OFFSET_MAX_MIN = 2 * 24 * 60;

// Décalage (minutes entières) à donner à l'appareil de `photo` pour que son
// heure soit celle de `reference`, ou null. L'heure de `photo` est prise
// brute (le décalage est absolu, pas une correction de l'actuel) ; celle de
// la référence, corrigée.
export function pairOffset(photo, reference, offsets = new Map()) {
    const raw = photoClock(photo);
    const ref = photoClock(reference, offsets);
    if (!raw || !ref) return null;
    const days = (Date.parse(`${ref.date}T00:00:00Z`) - Date.parse(`${raw.date}T00:00:00Z`)) / 86400000;
    const offset = Math.round(days * 24 * 60 + ref.minutes - raw.minutes);
    return Math.abs(offset) <= PAIR_OFFSET_MAX_MIN ? offset : null;
}

// Références possibles pour recaler l'appareil de `photo` : les photos à
// heure vérifiée d'un AUTRE appareil (position EXIF, ou appareil recalé),
// les plus proches de l'heure actuelle de `photo` d'abord (son horloge est
// fausse, mais rarement de beaucoup).
export function pairCandidates(photos, photo, offsets = new Map()) {
    const own = cameraKey(photo);
    const at = photoClock(photo, offsets);
    const instant = (c) => Date.parse(`${c.date}T00:00:00Z`) / 60000 + c.minutes;
    return (Array.isArray(photos) ? photos : [])
        .filter((p) => p && p.id !== photo?.id && cameraKey(p) !== own && photoTimeVerified(p, offsets)
            && pairOffset(photo, p, offsets) !== null)
        .map((p) => ({ photo: p, gap: at ? Math.abs(instant(photoClock(p, offsets)) - instant(at)) : 0 }))
        .sort((a, b) => a.gap - b.gap || a.photo.id - b.photo.id)
        .map((c) => c.photo);
}

// --- Recalage proposé (horloge d'un appareil manifestement décalée) ----------
//
// Un appareil resté à l'heure d'hiver ou du pays de départ : ses photos sans
// position tombent loin de toute visite et ne se rattachent à rien. Pour
// chaque appareil, on essaie les décalages par demi-heure de
// ±OFFSET_SUGGEST_RANGE_MIN et l'on compte les photos qui se rattacheraient
// alors par l'heure (mêmes critères que matchPhotos). Le meilleur n'est
// proposé que s'il change nettement la donne — au moins la moitié des photos
// rattachées, et au moins un quart (2 au minimum) de plus qu'aujourd'hui :
// sur une journée dense en étapes, presque tout décalage « rattache », et
// rien n'est alors proposé tant que l'heure actuelle rattache déjà.
// À égalité : plus de photos DANS une visite (pas seulement dans sa marge),
// puis un décalage en heures pleines (fuseau, heure d'été), puis le plus
// petit changement.
export const OFFSET_SUGGEST_RANGE_MIN = 14 * 60;
export const OFFSET_SUGGEST_STEP_MIN = 30;

// Photos qui comptent pour l'horloge d'un appareil : datées, sans position
// EXIF, ni photo de log ni étape choisie à la main (leur rattachement ne
// dépend pas de l'heure).
function clockDependent(photo) {
    return photo && !hasPosition(photo) && !photo.gcLog && !photo.stopKey && photoTimeTrusted(photo);
}

// → [{ camera: clé d'appareil, offsetMinutes (absolu, à poser tel quel),
// before (photos rattachées aujourd'hui), after (avec ce décalage), total }].
// `matches` : rattachement actuel (matchPhotos, traces comprises).
export function suggestCameraOffsets(reconstructed, photos, matches, offsets = new Map(),
    { windowMin = PHOTO_TIME_WINDOW_MIN } = {}) {
    const byDate = new Map();
    for (const c of candidates(reconstructed)) {
        if (!Number.isFinite(c.stop.arrivalMin)) continue;
        if (!byDate.has(c.date)) byDate.set(c.date, []);
        byDate.get(c.date).push(c);
    }
    if (byDate.size === 0) return [];
    const groups = new Map();
    for (const photo of Array.isArray(photos) ? photos : []) {
        if (!clockDependent(photo)) continue;
        const key = cameraKey(photo);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(photo);
    }
    const out = [];
    for (const [camera, list] of groups) {
        const total = list.length;
        if (total < 2) continue;
        const current = photoCameraOffset(list[0], offsets) || 0;
        const before = list.filter((photo) => matches?.get?.(photo.id)?.key).length;
        let best = null;
        for (let offset = -OFFSET_SUGGEST_RANGE_MIN; offset <= OFFSET_SUGGEST_RANGE_MIN; offset += OFFSET_SUGGEST_STEP_MIN) {
            if (offset === current) continue;
            const trial = new Map(offsets).set(camera, offset);
            let linked = 0;
            let inside = 0;
            for (const photo of list) {
                const clock = photoClock(photo, trial);
                const hit = nearestVisit(byDate.get(clock.date) || [], clock.minutes, windowMin);
                if (!hit) continue;
                linked += 1;
                if (hit.core === 0) inside += 1;
            }
            const cand = { offset, linked, inside, hours: offset % 60 === 0, change: Math.abs(offset - current) };
            if (!best || cand.linked > best.linked
                || (cand.linked === best.linked && (cand.inside > best.inside
                    || (cand.inside === best.inside && (cand.hours > best.hours
                        || (cand.hours === best.hours && cand.change < best.change)))))) {
                best = cand;
            }
        }
        if (!best) continue;
        if (best.linked < Math.ceil(total / 2)) continue;
        if (best.linked - before < Math.max(2, Math.ceil(total / 4))) continue;
        out.push({ camera, offsetMinutes: best.offset, before, after: best.linked, total });
    }
    return out.sort((a, b) => (a.camera < b.camera ? -1 : a.camera > b.camera ? 1 : 0));
}

// Heure utilisable (ancre, rattachement par l'heure, trace) : toute photo
// datée — l'horloge de l'appareil est supposée juste, sauf recalage.
export function photoTimeTrusted(photo) {
    return TAKEN_RE.test(String(photo?.takenAt || ''));
}

// Heure vérifiée : photo géolocalisée (l'horloge suit le réseau) ou appareil
// recalé par l'utilisateur (même à 0).
export function photoTimeVerified(photo, offsets = new Map()) {
    if (!photoTimeTrusted(photo)) return false;
    return hasPosition(photo) || photoCameraOffset(photo, offsets) !== undefined;
}

// Étapes candidates : toutes sauf les bases et les retours au parking (on ne
// photographie pas « le retour à l'hôtel » comme une étape), avec leur journée.
function candidates(reconstructed) {
    const out = [];
    for (const day of reconstructed?.days || []) {
        for (const stop of day.stops) {
            if (!isDerivedStop(stop)) out.push({ stop, date: day.date });
        }
    }
    return out;
}

// Étape d'une photo de log : le DNF de ce log s'il est une étape, sinon
// l'étape de la cache le jour du log (la trouvaille avant le DNF), sinon
// celle du jour le plus proche (log écrit le lendemain) ; null si la cache
// n'est pas une étape du parcours (exclue, sans position).
function logStop(all, gcLog) {
    if (!gcLog?.code) return null;
    const dnfKey = Number.isFinite(gcLog.logId) ? `dnf:${gcLog.logId}` : null;
    const own = all.find((c) => c.stop.key === dnfKey);
    if (own) return own.stop;
    const day = Date.parse(`${gcLog.date}T00:00:00Z`);
    let best = null;
    for (const c of all) {
        if (c.stop.code !== gcLog.code) continue;
        const gap = Number.isFinite(day) ? Math.abs(Date.parse(`${c.date}T00:00:00Z`) - day) : 0;
        const rank = c.stop.kind === 'find' ? 0 : 1;
        if (!best || gap < best.gap || (gap === best.gap && rank < best.rank)) best = { stop: c.stop, gap, rank };
    }
    return best ? best.stop : null;
}

// Rattachement par l'heure : parmi les étapes d'UNE journée (`cands`,
// candidates() filtrées), celle dont la visite élargie de la marge est la
// plus proche de `minutes`, dans `windowMin` ; à égalité (deux visites
// voisines dont les marges se chevauchent), celle dont la visite elle-même
// est la plus proche — une photo prise à l'arrivée sur une étape n'est pas
// donnée à la précédente. → { key, gap, core (écart à la visite elle-même) }
// ou null.
function nearestVisit(cands, minutes, windowMin) {
    const outside = (start, end) => (minutes < start ? start - minutes : minutes > end ? minutes - end : 0);
    let best = null;
    for (const c of cands) {
        if (!Number.isFinite(c.stop.arrivalMin)) continue;
        const arrival = c.stop.arrivalMin;
        const leave = arrival + (c.stop.visitMin || 0);
        const gap = outside(arrival - VISIT_MARGIN_MIN, leave + VISIT_MARGIN_MIN);
        const core = outside(arrival, leave);
        if (gap <= windowMin && (!best || gap < best.gap || (gap === best.gap && core < best.core))) {
            best = { key: c.stop.key, gap, core };
        }
    }
    return best;
}

// Rattachement de chaque photo : Map id → { key, source, distanceM?,
// lostKey? } ; key null si la photo n'est rattachée à rien.
//
// Une étape choisie à la main qui ne figure plus dans le parcours (cache
// exclue, lieu supprimé) n'est pas oubliée : `stopKey` reste stocké, pour
// que la photo la retrouve si elle revient (annulation, cache réincluse).
// En attendant, la photo suit le rattachement automatique, et `lostKey`
// signale l'étape disparue.
export function matchPhotos(reconstructed, photos, offsets = new Map(),
    { radiusM = PHOTO_MATCH_RADIUS_M, windowMin = PHOTO_TIME_WINDOW_MIN } = {}) {
    const all = candidates(reconstructed);
    const known = new Set(all.map((c) => c.stop.key));
    const result = new Map();
    for (const photo of Array.isArray(photos) ? photos : []) {
        if (!photo || !Number.isFinite(photo.id)) continue;
        if (photo.stopKey && known.has(photo.stopKey)) {
            result.set(photo.id, { key: photo.stopKey, source: MATCH_MANUAL });
            continue;
        }
        const lost = photo.stopKey ? { lostKey: photo.stopKey } : null;
        if (photo.gcLog) {
            const stop = logStop(all, photo.gcLog);
            result.set(photo.id, { ...(stop ? { key: stop.key, source: MATCH_LOG } : { key: null, source: null }), ...lost });
            continue;
        }
        const clock = photoClock(photo, offsets);
        if (hasPosition(photo)) {
            const source = photo.posSource === POSITION_TRACK ? MATCH_TRACK : MATCH_GPS;
            let best = null;
            for (const c of all) {
                if (clock && c.date !== clock.date) continue;
                const m = groundDistanceKm([photo.lon, photo.lat], [c.stop.lon, c.stop.lat]) * 1000;
                if (m <= radiusM && (!best || m < best.distanceM)) best = { key: c.stop.key, source, distanceM: m };
            }
            result.set(photo.id, { ...(best || { key: null, source: null }), ...lost });
            continue;
        }
        if (clock && photoTimeTrusted(photo)) {
            const best = nearestVisit(all.filter((c) => c.date === clock.date), clock.minutes, windowMin);
            result.set(photo.id, { ...(best ? { key: best.key, source: MATCH_TIME } : { key: null, source: null }), ...lost });
            continue;
        }
        result.set(photo.id, { key: null, source: null, ...lost });
    }
    return result;
}

// Pourquoi une photo n'est rattachée à rien, et l'étape la plus proche à
// proposer en un clic — mêmes critères que matchPhotos, qui l'a écartée.
// `photo` porte sa position de trace s'il y a lieu (withTrackPositions).
// → { reason, suggestion: { key, distanceM?, gapMin?, date } | null,
//     date?, code? } :
// - UNLINKED_LOG_ABSENT : photo d'un log dont la cache n'est pas une étape ;
// - UNLINKED_OTHER_DAY : à moins de radiusM d'une étape, mais d'un autre jour
//   (horloge décalée, ou étape revue un autre jour) — proposée ;
// - UNLINKED_FAR : trop loin de toute étape du jour (ou de toutes, sans
//   heure) — la plus proche proposée avec sa distance ;
// - UNLINKED_DAY_OUTSIDE : datée d'un jour sans étape (`date`) ;
// - UNLINKED_TIME_GAP : sans position, aucune visite du jour assez proche en
//   heure — la plus proche proposée avec l'écart (minutes) ;
// - UNLINKED_NO_DATA : ni heure ni position.
export const UNLINKED_LOG_ABSENT = 'log-absent';
export const UNLINKED_OTHER_DAY = 'other-day';
export const UNLINKED_FAR = 'far';
export const UNLINKED_DAY_OUTSIDE = 'day-outside';
export const UNLINKED_TIME_GAP = 'time-gap';
export const UNLINKED_NO_DATA = 'no-data';

export function explainUnlinked(reconstructed, photo, offsets = new Map(),
    { radiusM = PHOTO_MATCH_RADIUS_M } = {}) {
    const all = candidates(reconstructed);
    if (photo?.gcLog) return { reason: UNLINKED_LOG_ABSENT, code: photo.gcLog.code || null, suggestion: null };
    const clock = photoClock(photo, offsets);
    const sameDay = clock ? all.filter((c) => c.date === clock.date) : all;
    if (hasPosition(photo)) {
        const nearest = (list) => {
            let best = null;
            for (const c of list) {
                const m = groundDistanceKm([photo.lon, photo.lat], [c.stop.lon, c.stop.lat]) * 1000;
                if (Number.isFinite(m) && (!best || m < best.distanceM)) best = { key: c.stop.key, distanceM: m, date: c.date };
            }
            return best;
        };
        const any = nearest(all);
        if (clock && any && any.distanceM <= radiusM && any.date !== clock.date) {
            return { reason: UNLINKED_OTHER_DAY, date: clock.date, suggestion: any };
        }
        if (clock && sameDay.length === 0) return { reason: UNLINKED_DAY_OUTSIDE, date: clock.date, suggestion: null };
        const near = nearest(sameDay);
        return near ? { reason: UNLINKED_FAR, suggestion: near } : { reason: UNLINKED_NO_DATA, suggestion: null };
    }
    if (!clock) return { reason: UNLINKED_NO_DATA, suggestion: null };
    const timed = sameDay.filter((c) => Number.isFinite(c.stop.arrivalMin));
    if (timed.length === 0) return { reason: UNLINKED_DAY_OUTSIDE, date: clock.date, suggestion: null };
    const best = nearestVisit(timed, clock.minutes, Infinity);
    return { reason: UNLINKED_TIME_GAP, suggestion: { key: best.key, gapMin: best.gap, date: clock.date } };
}

// Ancres tirées des photos : Map clé d'étape → minutes (la plus tôt des
// photos de l'étape). Seulement les rattachements manuels ou par position
// (celui par l'heure découle de l'horaire : il ne peut pas le caler),
// de photos datées, le jour même de l'étape.
export function photoAnchors(reconstructed, photos, matches, offsets = new Map()) {
    const dateOf = new Map();
    for (const day of reconstructed?.days || []) for (const stop of day.stops) dateOf.set(stop.key, day.date);
    const anchors = new Map();
    for (const photo of Array.isArray(photos) ? photos : []) {
        const match = matches.get(photo?.id);
        if (!match?.key || (match.source !== MATCH_MANUAL && match.source !== MATCH_GPS)) continue;
        if (!photoTimeTrusted(photo)) continue;
        const clock = photoClock(photo, offsets);
        if (!clock || clock.date !== dateOf.get(match.key)) continue;
        const current = anchors.get(match.key);
        if (current === undefined || clock.minutes < current) anchors.set(match.key, clock.minutes);
    }
    return anchors;
}

// Ordre de prise de vue (heure corrigée), sans heure à la fin, puis par id.
// Jour d'une photo : celui de son heure, sinon celui de son log (photo de
// log Geocaching, sans heure) ; null sinon.
export function photoDay(photo, offsets = new Map()) {
    return photoClock(photo, offsets)?.date || photo?.gcLog?.date || null;
}

function byShot(offsets) {
    // Photo de log sans heure : en tête de son jour.
    const key = (photo) => {
        const c = photoClock(photo, offsets);
        if (c) return `${c.date}${String(Math.round(c.minutes * 60)).padStart(6, '0')}`;
        return photo?.gcLog?.date ? `${photo.gcLog.date}-` : '~';
    };
    return (a, b) => {
        const ka = key(a);
        const kb = key(b);
        return ka < kb ? -1 : ka > kb ? 1 : a.id - b.id;
    };
}

// Ordre des photos d'une étape (`ids` déjà dans l'ordre de prise de vue) :
// d'abord celles qui portent un rang choisi à la main POUR CETTE ÉTAPE
// (`sortStop`, `sortIndex` — glisser dans la grille de l'onglet Photos),
// par rang ; puis les autres, dans l'ordre reçu. Un rang posé pour une autre
// étape (photo rattachée ailleurs depuis) ne compte pas.
export function orderInStop(ids, key, photoById) {
    const rank = (id) => {
        const photo = photoById(id);
        return photo?.sortStop === key && Number.isInteger(photo.sortIndex) ? photo.sortIndex : null;
    };
    return ids
        .map((id, at) => ({ id, at, rank: rank(id) }))
        .sort((a, b) => (a.rank === null) - (b.rank === null)
            || (a.rank !== null && a.rank - b.rank) || a.at - b.at)
        .map((item) => item.id);
}

function photoLookup(photos) {
    const byId = new Map((Array.isArray(photos) ? photos : []).filter(Boolean).map((photo) => [photo.id, photo]));
    return (id) => byId.get(id);
}

// Photos à montrer par étape (ordre choisi, sinon de prise de vue) : Map
// clé → [id]. Une photo masquée (`hidden`, lot 8) reste un indice
// (rattachement, ancre) mais n'est pas montrée : elle n'y figure pas.
export function photosByStop(photos, matches, offsets = new Map()) {
    const byKey = new Map();
    const sorted = (Array.isArray(photos) ? photos : []).filter((photo) => photo && !photo.hidden).sort(byShot(offsets));
    for (const photo of sorted) {
        const key = matches.get(photo.id)?.key;
        if (!key) continue;
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(photo.id);
    }
    const lookup = photoLookup(photos);
    for (const [key, ids] of byKey) byKey.set(key, orderInStop(ids, key, lookup));
    return byKey;
}

// Photos « en chemin » (option `en_route` de l'affichage) : géolocalisées
// (EXIF ou trace), datées, non masquées et rattachées à
// aucune étape — prises entre deux étapes, loin de l'une comme de l'autre.
// Chacune va au trajet de sa journée dont la fenêtre [départ, arrivée]
// contient son heure (à PHOTO_TIME_WINDOW_MIN près ; à égalité, le trajet le
// plus proche) ; avant la première étape ou après la dernière, aucune.
// → Map « from>to » → [{ id, lon, lat, minutes (heure de la photo) }] dans
// l'ordre de prise de vue.
export function routePhotos(reconstructed, photos, matches, offsets = new Map(),
    { windowMin = PHOTO_TIME_WINDOW_MIN } = {}) {
    const byLeg = new Map();
    const days = new Map((reconstructed?.days || []).map((day) => [day.date, day.stops || []]));
    const sorted = (Array.isArray(photos) ? photos : []).filter((photo) => photo && !photo.hidden
        && hasPosition(photo) && !matches?.get?.(photo.id)?.key && photoTimeTrusted(photo))
        .sort(byShot(offsets));
    for (const photo of sorted) {
        const clock = photoClock(photo, offsets);
        const stops = clock ? days.get(clock.date) : null;
        if (!stops || stops.length < 2) continue;
        let best = null;
        for (let i = 1; i < stops.length; i++) {
            const a = stops[i - 1];
            const b = stops[i];
            if (!Number.isFinite(a.arrivalMin) || !Number.isFinite(b.arrivalMin)) continue;
            const depart = a.arrivalMin + (a.visitMin || 0);
            const gap = clock.minutes < depart ? depart - clock.minutes
                : clock.minutes > b.arrivalMin ? clock.minutes - b.arrivalMin : 0;
            if (gap > windowMin) continue;
            const km = segmentDistanceKm([photo.lon, photo.lat], [a.lon, a.lat], [b.lon, b.lat]);
            if (!best || gap < best.gap || (gap === best.gap && km < best.km)) best = { key: `${a.key}>${b.key}`, gap, km };
        }
        if (!best) continue;
        if (!byLeg.has(best.key)) byLeg.set(best.key, []);
        byLeg.get(best.key).push({ id: photo.id, lon: photo.lon, lat: photo.lat, minutes: clock.minutes });
    }
    return byLeg;
}

// Distance (km) d'un point [lon, lat] au segment [a, b], projection
// équirectangulaire locale — assez juste à l'échelle d'un trajet.
function segmentDistanceKm(p, a, b) {
    const k = Math.cos((p[1] * Math.PI) / 180) * 111.195;
    const ax = (a[0] - p[0]) * k;
    const ay = (a[1] - p[1]) * 111.195;
    const dx = (b[0] - a[0]) * k;
    const dy = (b[1] - a[1]) * 111.195;
    const len2 = dx * dx + dy * dy;
    const u = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    return Math.hypot(ax + u * dx, ay + u * dy);
}

// Grille de l'onglet Photos : filtre, puis regroupement par journée (date
// corrigée de l'appareil).
export const PHOTO_FILTER_ALL = 'all';
export const PHOTO_FILTER_UNLINKED = 'unlinked';
export const PHOTO_FILTER_HIDDEN = 'hidden';
export const PHOTO_FILTER_FAVORITE = 'favorite';
export const PHOTO_FILTERS = Object.freeze([
    PHOTO_FILTER_ALL, PHOTO_FILTER_UNLINKED, PHOTO_FILTER_FAVORITE, PHOTO_FILTER_HIDDEN,
]);

export function photoInFilter(photo, match, filter) {
    if (filter === PHOTO_FILTER_UNLINKED) return !match?.key;
    if (filter === PHOTO_FILTER_HIDDEN) return !!photo?.hidden;
    if (filter === PHOTO_FILTER_FAVORITE) return !!photo?.favorite;
    return true;
}

// Ids des photos favorites (cartons, priorité au-delà du plafond).
export function favoritePhotoIds(photos) {
    return new Set((Array.isArray(photos) ? photos : []).filter((p) => p?.favorite).map((p) => p.id));
}

// Rangée par étape : dans chaque journée, une section par étape qui a des
// photos (dans l'ordre du parcours), et les photos rattachées à rien
// glissées à leur heure entre ces sections — le résultat du rattachement se
// lit d'un coup d'œil, une erreur saute aux yeux. Une photo rattachée est
// rangée dans la journée de SON ÉTAPE (`ordered`, parcours reconstruit), même
// prise un autre jour ou sans heure ; une photo libre, dans celle de sa prise
// de vue. Sans `ordered`, les étapes suivent l'ordre de leur première photo.
//
// → [{ date: 'AAAA-MM-JJ' | null (sans heure), ids, sections: [{ key: clé
// d'étape | null (hors étape), ids }] }] : journées dans l'ordre, sans heure
// en dernier ; `ids` = les ids des sections mises bout à bout (ordre
// affiché) ; dans une section, l'ordre de prise de vue.
//
// `emptyStops` (avec `ordered`) : chaque étape du parcours sans photo
// affichée a aussi sa section, vide (`ids: []`) — cibles du glisser d'une
// vignette vers une étape qui n'a encore aucune photo ; les journées sans
// photo en reçoivent une (`ids: []`). Rangées par étape parmi les autres
// sections, elles ne coupent jamais une série de photos libres : placées
// avant ou après la série selon l'heure d'arrivée de l'étape. Les étapes
// dérivées (bases, retours au parking) n'en ont pas, comme dans le
// sélecteur « Rattacher à… ».
export function photoGridGroups(photos, matches, offsets = new Map(), filter = PHOTO_FILTER_ALL, ordered = null,
    { emptyStops = false } = {}) {
    const stops = new Map();
    // date → étapes à qui offrir une section vide (emptyStops), dans l'ordre.
    const offered = new Map();
    for (const day of ordered?.days || []) {
        (day.stops || []).forEach((stop, rank) => {
            stops.set(stop.key, { date: day.date, rank, arrivalMin: stop.arrivalMin });
            if (!emptyStops || isDerivedStop(stop)) return;
            if (!offered.has(day.date)) offered.set(day.date, []);
            offered.get(day.date).push({ key: stop.key, rank, arrivalMin: stop.arrivalMin });
        });
    }
    const sorted = (Array.isArray(photos) ? photos : [])
        .filter((photo) => photo && photoInFilter(photo, matches?.get?.(photo.id), filter))
        .sort(byShot(offsets));
    // date → { linked: Map clé → ids, first: Map clé → heure de la première
    // photo, loose: [{ id, minutes }] }
    const days = new Map();
    for (const photo of sorted) {
        const key = matches?.get?.(photo.id)?.key || null;
        const date = (key && stops.get(key)?.date) || photoDay(photo, offsets);
        if (!days.has(date)) days.set(date, { linked: new Map(), first: new Map(), loose: [] });
        const day = days.get(date);
        const minutes = photoClock(photo, offsets)?.minutes ?? null;
        if (key) {
            if (!day.linked.has(key)) {
                day.linked.set(key, []);
                day.first.set(key, minutes);
            }
            day.linked.get(key).push(photo.id);
        } else {
            // Ordre de prise de vue : les sans heure (photo de log) en tête.
            day.loose.push({ id: photo.id, minutes });
        }
    }
    for (const date of offered.keys()) {
        if (!days.has(date)) days.set(date, { linked: new Map(), first: new Map(), loose: [] });
    }
    const dates = [...days.keys()].sort((a, b) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1));
    const lookup = photoLookup(photos);
    return dates.map((date) => {
        const { linked, first, loose } = days.get(date);
        const rank = (key) => stops.get(key)?.rank ?? Infinity;
        const sections = [];
        // Série libre → heure de sa première photo (placement des étapes vides).
        const looseStart = new Map();
        const pushLoose = ({ id, minutes }) => {
            const last = sections[sections.length - 1];
            if (last && last.key === null) last.ids.push(id);
            else {
                const section = { key: null, ids: [id] };
                looseStart.set(section, minutes);
                sections.push(section);
            }
        };
        let i = 0;
        // Tri stable : une étape inconnue garde l'ordre de sa première photo,
        // dont l'heure tient lieu d'arrivée pour placer les photos libres.
        // Dans une étape, l'ordre choisi à la main d'abord (orderInStop).
        for (const [key, shot] of [...linked].sort((a, b) => rank(a[0]) - rank(b[0]))) {
            const ids = orderInStop(shot, key, lookup);
            const known = stops.get(key)?.arrivalMin;
            const arrival = Number.isFinite(known) ? known : first.get(key);
            if (Number.isFinite(arrival)) {
                while (i < loose.length && (loose[i].minutes === null || loose[i].minutes < arrival)) pushLoose(loose[i++]);
            }
            sections.push({ key, ids });
        }
        while (i < loose.length) pushLoose(loose[i++]);
        insertEmptyStops(sections, (offered.get(date) || []).filter((stop) => !linked.has(stop.key)), rank, looseStart);
        return { date, ids: sections.flatMap((section) => section.ids), sections };
    });
}

// Sections vides des étapes sans photo (photoGridGroups, `emptyStops`),
// glissées en place dans `sections` : après les étapes de rang inférieur,
// après une série libre commencée avant leur arrivée — jamais au milieu
// d'une série. `empty` est dans l'ordre du parcours, et chacune se place
// après la précédente.
function insertEmptyStops(sections, empty, rank, looseStart) {
    let pos = 0;
    for (const stop of empty) {
        while (pos < sections.length) {
            const section = sections[pos];
            if (section.key !== null) {
                if (rank(section.key) >= stop.rank) break;
            } else {
                const start = looseStart.get(section);
                if (!Number.isFinite(stop.arrivalMin) || (start !== null && start >= stop.arrivalMin)) break;
            }
            pos += 1;
        }
        sections.splice(pos, 0, { key: stop.key, ids: [] });
        pos += 1;
    }
}

// Lieux proposés (lot 10) pour les photos géolocalisées qui ne tombent sur
// aucune étape : regroupées par journée et par proximité. Une photo rejoint
// un groupe à moins de radiusM / 2 de sa première photo : toutes sont alors
// à moins de radiusM du centre, où le lieu sera posé — elles s'y
// rattacheront seules. Seules les journées du parcours (`dates`) comptent ;
// les photos masquées, sans heure ou rattachées sont laissées — une photo
// dont l'étape choisie à la main a disparu est proposée comme les autres.
// → [{ date, lat, lon, minutes (heure de la première photo : géolocalisée,
// elle est de confiance), photoIds }], dans l'ordre chronologique.
export function suggestPhotoPlaces(photos, matches, offsets = new Map(),
    { radiusM = PHOTO_MATCH_RADIUS_M, dates = null } = {}) {
    const groups = [];
    const sorted = (Array.isArray(photos) ? photos : [])
        .map((photo) => ({ photo, clock: photoClock(photo, offsets) }))
        .filter(({ photo, clock }) => photo && !photo.hidden && hasPosition(photo) && clock
            && !matches.get(photo.id)?.key && (!dates || dates.has(clock.date)))
        .sort((a, b) => (a.clock.date === b.clock.date ? a.clock.minutes - b.clock.minutes : a.clock.date < b.clock.date ? -1 : 1));
    for (const { photo, clock } of sorted) {
        const near = groups.find((g) => g.date === clock.date
            && groundDistanceKm([g.seed.lon, g.seed.lat], [photo.lon, photo.lat]) * 1000 <= radiusM / 2);
        if (near) near.members.push(photo);
        else groups.push({ date: clock.date, seed: photo, members: [photo], minutes: clock.minutes });
    }
    return groups.map((g) => ({
        date: g.date,
        lat: g.members.reduce((sum, p) => sum + p.lat, 0) / g.members.length,
        lon: g.members.reduce((sum, p) => sum + p.lon, 0) / g.members.length,
        minutes: g.minutes,
        photoIds: g.members.map((p) => p.id),
    }));
}

// Reconstruction complète, photos comprises : { ordered, matches, anchors,
// byStop }.
export function reconstructWithPhotos(inputs, options = null) {
    const photos = Array.isArray(inputs?.photos) ? inputs.photos : [];
    const offsets = cameraOffsets(inputs?.cameras);
    let ordered = reconstructParcours(inputs, { options });
    if (photos.length === 0) {
        return { ordered, matches: new Map(), anchors: new Map(), byStop: new Map() };
    }
    let matches = matchPhotos(ordered, photos, offsets);
    const anchors = photoAnchors(ordered, photos, matches, offsets);
    if (anchors.size > 0) {
        ordered = reconstructParcours(inputs, { options, photoAnchors: anchors });
        matches = matchPhotos(ordered, photos, offsets);
    }
    return { ordered, matches, anchors, byStop: photosByStop(photos, matches, offsets) };
}
