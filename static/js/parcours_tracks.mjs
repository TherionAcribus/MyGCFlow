// Traces GPS d'un parcours (MyGCFlow_Plan_Parcours.md, § 9 ; lot 5) :
// heure locale, rattachement des étapes, ancres, vrai chemin.
//
// Une trace (parcours_tracks.py) est une suite de segments de points
// [lon, lat, t], t en secondes UTC, simplifiés à l'import (10 m) : une ligne
// droite peut ne garder que ses deux bouts. On mesure donc la distance d'une
// étape à chaque TRONÇON de trace (projection, heure interpolée), pas aux
// seuls points.
//
// Heure LOCALE : les heures du parcours sont murales (Labs, photos), les
// traces en UTC. Décalage, du plus sûr au plus faible (`resolveUtcOffset`) :
// réglage du parcours, décalage noté dans l'EXIF des photos, comparaison
// d'heures murales SITUÉES sur la trace (étapes Lab, photos géolocalisées),
// fuseau de l'ordinateur à cette date.
//
// Rattachement d'une étape : chaque PASSAGE (suite de tronçons à moins de
// TRACK_MATCH_RADIUS_M) le jour de l'étape ; on garde celui où l'on s'est le
// plus attardé (le géocacheur cherche la cache — un aller-retour sur le même
// sentier passe deux fois). L'attardement est le temps passé DANS le rayon,
// interpolé tronçon par tronçon — sans quoi une longue ligne droite frôlant
// la cache compterait pour toute sa durée et l'emporterait sur le vrai arrêt
// — et l'arrivée est le premier instant à moins de
// max(TRACK_ARRIVAL_RADIUS_M, 2 × distance minimale). Cette heure devient une
// ANCRE de l'étape (raison `track`), après l'heure épinglée et celle des
// Labs, avant celle des photos.
//
// Vrai chemin : entre deux étapes consécutives rattachées au même segment de
// la même trace, dans l'ordre, le trajet suit la trace (`trackLegPaths`).
//
// Photos d'un appareil sans GPS, horloge recalée : la trace donne leur
// position à leur heure (`locatePhotosOnTracks`).
//
// Aucune dépendance au DOM ni à OpenLayers : testé sous Node
// (tests/js/parcours_tracks.test.mjs).

import { isDerivedStop, reconstructParcours } from './parcours_reconstruct.mjs';
import {
    cameraOffsets,
    hasPosition,
    matchPhotos,
    photoAnchors,
    photoClock,
    photoTimeTrusted,
    photosByStop,
    routePhotos,
    withTrackPositions,
} from './parcours_photos.mjs';

export const TRACK_MATCH_RADIUS_M = 100;
export const TRACK_ARRIVAL_RADIUS_M = 30;
export const OFFSET_EVIDENCE_RADIUS_M = 50;

export const OFFSET_MANUAL = 'manual';
export const OFFSET_PHOTOS = 'photos';
export const OFFSET_EVIDENCE = 'evidence';
export const OFFSET_COMPUTER = 'computer';

const EARTH_M = 6371008.8;
const DEG = Math.PI / 180;

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Décalage du fuseau de l'ordinateur à cette date (minutes, est positif).
export function computerUtcOffset(dateIso) {
    const d = new Date(`${dateIso}T12:00:00`);
    return Number.isFinite(d.getTime()) ? -d.getTimezoneOffset() : 0;
}

// Heure locale d'un instant UTC (secondes) : { date, minutes }.
export function localClock(tSeconds, offsetMin) {
    const d = new Date((tSeconds + offsetMin * 60) * 1000);
    const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    return { date, minutes: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 };
}

// Heure murale « AAAA-MM-JJ » + minutes → secondes, comme si c'était de l'UTC.
function wallSeconds(date, minutes) {
    const ms = Date.parse(`${date}T00:00:00Z`);
    return Number.isFinite(ms) ? ms / 1000 + minutes * 60 : NaN;
}

// Point d'un tronçon [a, b] le plus proche de `p`, et part du tronçon dans
// le rayon : { d (m), u (0..1), uIn, uOut } — uIn/uOut bornent le
// sous-intervalle du paramètre où le tronçon est à moins de `radiusM`
// (null si jamais ; un tronçon dont la distance minimale est dans le rayon
// en a toujours un, fût-ce un instant). Projection équirectangulaire locale
// autour de `p`.
function nearestOnSegment(p, a, b, radiusM = 0) {
    const k = Math.cos(p[1] * DEG);
    const ax = (a[0] - p[0]) * DEG * EARTH_M * k;
    const ay = (a[1] - p[1]) * DEG * EARTH_M;
    const bx = (b[0] - p[0]) * DEG * EARTH_M * k;
    const by = (b[1] - p[1]) * DEG * EARTH_M;
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    const u = length2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2)) : 0;
    const d = Math.hypot(ax + u * dx, ay + u * dy);
    let uIn = null;
    let uOut = null;
    if (radiusM > 0) {
        if (length2 === 0) {
            // Tronçon ponctuel (pause sur place) : dedans ou dehors, en entier.
            if (d <= radiusM) { uIn = 0; uOut = 1; }
        } else {
            // distance²(u) = length2·u² + qa·u + qb est une parabole convexe :
            // un seul intervalle sous le rayon, borné par les deux racines.
            const qa = 2 * (ax * dx + ay * dy);
            const qb = ax * ax + ay * ay - radiusM * radiusM;
            const disc = qa * qa - 4 * length2 * qb;
            if (disc > 0) {
                const root = Math.sqrt(disc);
                const lo = Math.max(0, (-qa - root) / (2 * length2));
                const hi = Math.min(1, (-qa + root) / (2 * length2));
                if (lo < hi) { uIn = lo; uOut = hi; }
            }
        }
    }
    return { d, u, uIn, uOut };
}

// Tronçons d'une trace : [{ trackId, segment, k, a, b }] (points [lon, lat, t]).
function* pieces(tracks) {
    for (const track of Array.isArray(tracks) ? tracks : []) {
        const segments = track.segments || [];
        for (let s = 0; s < segments.length; s++) {
            const segment = segments[s];
            if (segment.length === 1) {
                yield { trackId: track.id, segment: s, k: 0, a: segment[0], b: segment[0] };
            }
            for (let k = 0; k + 1 < segment.length; k++) {
                yield { trackId: track.id, segment: s, k, a: segment[k], b: segment[k + 1] };
            }
        }
    }
}

// Index spatial des tronçons : grille de cellules de CELL_M mètres dans une
// projection équirectangulaire locale (latitude moyenne du jeu de traces).
// Chaque tronçon est rangé dans les cellules de sa boîte élargie de
// INDEX_MARGIN_M ; une recherche n'a alors à mesurer que les tronçons de la
// cellule du point, triés dans l'ordre d'origine (`pi`) — résultat identique
// au balayage complet, sans l'O(étapes × tronçons). Mise en cache par
// tableau de traces : reconstruite une fois par parcours, réutilisée par
// toutes les recherches et toutes les reconstructions.
const INDEX_MARGIN_M = Math.max(TRACK_MATCH_RADIUS_M, OFFSET_EVIDENCE_RADIUS_M) + 64;
const CELL_M = 128;
const trackIndexCache = new WeakMap();

function trackIndex(tracks) {
    if (!Array.isArray(tracks)) return { grid: new Map(), cosLat: 1 };
    let index = trackIndexCache.get(tracks);
    if (index) return index;
    let latSum = 0;
    let latCount = 0;
    for (const piece of pieces(tracks)) {
        latSum += piece.a[1] + piece.b[1];
        latCount += 2;
    }
    const cosLat = Math.cos((latCount ? latSum / latCount : 45) * DEG);
    const px = (point) => point[0] * DEG * EARTH_M * cosLat;
    const py = (point) => point[1] * DEG * EARTH_M;
    const grid = new Map();
    let pi = 0;
    for (const piece of pieces(tracks)) {
        const x1 = px(piece.a);
        const y1 = py(piece.a);
        const x2 = px(piece.b);
        const y2 = py(piece.b);
        const item = { piece, pi: pi++ };
        const cx1 = Math.floor((Math.min(x1, x2) - INDEX_MARGIN_M) / CELL_M);
        const cx2 = Math.floor((Math.max(x1, x2) + INDEX_MARGIN_M) / CELL_M);
        const cy1 = Math.floor((Math.min(y1, y2) - INDEX_MARGIN_M) / CELL_M);
        const cy2 = Math.floor((Math.max(y1, y2) + INDEX_MARGIN_M) / CELL_M);
        for (let cx = cx1; cx <= cx2; cx++) {
            for (let cy = cy1; cy <= cy2; cy++) {
                const key = `${cx}:${cy}`;
                let cell = grid.get(key);
                if (!cell) grid.set(key, (cell = []));
                cell.push(item);
            }
        }
    }
    index = { grid, cosLat };
    trackIndexCache.set(tracks, index);
    return index;
}

// Candidats d'une recherche autour de `point` : les tronçons dont la boîte
// élargie couvre la cellule du point — tout tronçon à moins de la marge s'y
// trouve — dans l'ordre d'itération d'origine.
function nearPieces(point, tracks) {
    const index = trackIndex(tracks);
    const x = point[0] * DEG * EARTH_M * index.cosLat;
    const y = point[1] * DEG * EARTH_M;
    const cell = index.grid.get(`${Math.floor(x / CELL_M)}:${Math.floor(y / CELL_M)}`);
    if (!cell) return [];
    return cell.sort((a, b) => a.pi - b.pi).map((item) => item.piece);
}

// Passages d'une trace près d'un point : suites de tronçons consécutifs à
// moins de `radiusM`. Chaque passage : { trackId, segment, start, end, minD,
// dwellS, pieces: [{ k, d, u, t }] }. `start`/`end` : entrée dans le rayon
// sur le premier tronçon, sortie sur le dernier (heures interpolées — un
// tronçon long ne compte que sa part dans le rayon, pas sa durée entière) ;
// `dwellS` : secondes cumulées dans le rayon, somme des parts de chaque
// tronçon — c'est elle qui mesure l'attardement, une ligne droite rapide ne
// comptant que pour les quelques secondes de sa traversée.
export function passesNear(point, tracks, radiusM) {
    const passes = [];
    let current = null;
    for (const piece of nearPieces(point, tracks)) {
        const { d, u, uIn, uOut } = nearestOnSegment(point, piece.a, piece.b, radiusM);
        const continues = current && current.trackId === piece.trackId && current.segment === piece.segment
            && current.lastK === piece.k - 1;
        if (d > radiusM) {
            if (current) passes.push(current);
            current = null;
            continue;
        }
        const span = piece.b[2] - piece.a[2];
        // Tangente au rayon (jamais vraiment dedans) : un instant, durée nulle.
        const enterT = piece.a[2] + (uIn ?? u) * span;
        const exitT = piece.a[2] + (uOut ?? u) * span;
        if (!continues) {
            if (current) passes.push(current);
            current = { trackId: piece.trackId, segment: piece.segment, start: enterT, end: exitT, minD: d, dwellS: 0, pieces: [] };
        }
        const t = piece.a[2] + u * (piece.b[2] - piece.a[2]);
        current.pieces.push({ k: piece.k, d, u, t, lon: piece.a[0] + u * (piece.b[0] - piece.a[0]), lat: piece.a[1] + u * (piece.b[1] - piece.a[1]) });
        current.end = exitT;
        current.dwellS += Math.max(0, exitT - enterT);
        current.minD = Math.min(current.minD, d);
        current.lastK = piece.k;
    }
    if (current) passes.push(current);
    return passes;
}

// Décalage UTC du parcours : { minutes, source }.
export function resolveUtcOffset({ parcours = null, photos = [], tracks = [], reconstructed = null } = {}) {
    if (Number.isFinite(parcours?.utc_offset_minutes)) {
        return { minutes: parcours.utc_offset_minutes, source: OFFSET_MANUAL };
    }
    const fromExif = (photos || []).map((p) => p?.offsetMinutes).filter(Number.isFinite);
    if (fromExif.length > 0) return { minutes: median(fromExif), source: OFFSET_PHOTOS };
    // Heures murales situées sur la trace : étapes Lab, photos géolocalisées.
    const evidence = [];
    const consider = (lon, lat, date, minutes) => {
        if (!tracks?.length || !Number.isFinite(minutes)) return;
        const wall = wallSeconds(date, minutes);
        let best = null;
        for (const pass of passesNear([lon, lat], tracks, OFFSET_EVIDENCE_RADIUS_M)) {
            for (const piece of pass.pieces) {
                const delta = (wall - piece.t) / 60;
                // Même journée à un jour près, décalage plausible.
                if (delta < -14 * 60 || delta > 14 * 60) continue;
                if (!best || piece.d < best.d) best = { d: piece.d, delta };
            }
        }
        if (best) evidence.push(best.delta);
    };
    for (const day of reconstructed?.days || []) {
        for (const stop of day.stops) {
            const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(stop.localTime || '');
            if (stop.kind === 'lab' && m) consider(stop.lon, stop.lat, day.date, Number(m[1]) * 60 + Number(m[2]) + Number(m[3] || 0) / 60);
        }
    }
    for (const photo of photos || []) {
        const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(photo?.takenAt || '');
        if (m && Number.isFinite(photo.lat) && Number.isFinite(photo.lon)) {
            consider(photo.lon, photo.lat, m[1], Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 60);
        }
    }
    if (evidence.length > 0) return { minutes: Math.round(median(evidence) / 15) * 15, source: OFFSET_EVIDENCE };
    const first = reconstructed?.days?.find((d) => d.stops.length > 0)?.date || reconstructed?.days?.[0]?.date;
    return { minutes: first ? computerUtcOffset(first) : 0, source: OFFSET_COMPUTER };
}

// Diagnostic d'une trace qui ne cale aucune étape : `null` — rien à signaler
// — ou 'outside-range' (entièrement hors des dates du parcours, en heure
// locale) ou 'no-pass' (dans les dates, mais jamais près d'une étape — cf.
// TRACK_MATCH_RADIUS_M ; sans certitude : un trajet autoroutier enregistré
// peut légitimement ne passer près d'aucune cache). La fenêtre du parcours
// va de minuit local du premier jour à la fin locale du dernier, convertie
// en UTC par le décalage retenu : minuit local du jour J vaut
// `Date.parse(J + 'T00:00:00Z')/1000 - offsetMin * 60` — avec un décalage
// mal deviné, une trace des bons jours peut sortir de la fenêtre, d'où la
// comparaison en heure locale plutôt qu'en dates brutes. Garde-fou : une
// date ou un instant illisible ne diagnostique rien — mieux vaut se taire
// qu'afficher faux.
export function trackDiagnosis(track, { matchedCount = 0, dateStart = null, dateEnd = null, offsetMin = 0, hasStops = false } = {}) {
    if (matchedCount > 0 || !hasStops) return null;
    const start = Date.parse(track?.start || '') / 1000;
    const end = Date.parse(track?.end || '') / 1000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(offsetMin)) return null;
    // Fenêtre en secondes UTC : de minuit local du premier jour (inclus) à
    // minuit local du lendemain du dernier (exclu).
    const winStart = wallSeconds(dateStart, 0) - offsetMin * 60;
    const winEnd = wallSeconds(dateEnd, 0) + 86400 - offsetMin * 60;
    if (!Number.isFinite(winStart) || !Number.isFinite(winEnd) || winEnd <= winStart) return null;
    if (end < winStart || start >= winEnd) return 'outside-range';
    return 'no-pass';
}

// Rattachement des étapes aux traces : Map clé → { trackId, segment, k, u,
// lon, lat, date, minutes, distanceM, dwellS, leaveT } — `t` : arrivée (le
// premier instant du passage à moins de `limit`), `leaveT` : départ (le
// dernier), en secondes UTC.
export function matchStopsToTracks(reconstructed, tracks, offsetMin,
    { radiusM = TRACK_MATCH_RADIUS_M, arrivalRadiusM = TRACK_ARRIVAL_RADIUS_M } = {}) {
    const matches = new Map();
    if (!tracks?.length) return matches;
    for (const day of reconstructed?.days || []) {
        for (const stop of day.stops) {
            if (isDerivedStop(stop)) continue;
            let best = null;
            for (const pass of passesNear([stop.lon, stop.lat], tracks, radiusM)) {
                const closest = pass.pieces.reduce((a, b) => (b.d < a.d ? b : a));
                if (localClock(closest.t, offsetMin).date !== day.date) continue;
                const dwell = pass.dwellS;
                if (!best || dwell > best.dwell + 1e-9 || (Math.abs(dwell - best.dwell) <= 1e-9 && pass.minD < best.pass.minD)) {
                    best = { pass, dwell };
                }
            }
            if (!best) continue;
            const limit = Math.max(arrivalRadiusM, 2 * best.pass.minD);
            const arrival = best.pass.pieces.find((piece) => piece.d <= limit) || best.pass.pieces[0];
            let leave = arrival;
            for (const piece of best.pass.pieces) if (piece.d <= limit) leave = piece;
            const clock = localClock(arrival.t, offsetMin);
            matches.set(stop.key, {
                trackId: best.pass.trackId,
                segment: best.pass.segment,
                k: arrival.k,
                u: arrival.u,
                t: arrival.t,
                lon: arrival.lon,
                lat: arrival.lat,
                date: clock.date,
                minutes: clock.minutes,
                distanceM: best.pass.minD,
                dwellS: best.dwell,
                leaveT: Math.max(leave.t, arrival.t),
            });
        }
    }
    return matches;
}

// --- Photos d'appareil situées par la trace ---------------------------------
//
// Un appareil sans GPS dont l'horloge est recalée donne l'heure de ses
// photos ; la trace donne où l'on était à cette heure. La position est
// interpolée entre les deux points qui encadrent l'instant : la
// simplification à l'import (distance synchronisée, 10 m) garantit justement
// que cette interpolation reste juste, même entre deux points gardés loin
// l'un de l'autre (une ligne droite à vitesse constante). Un vrai trou
// d'enregistrement s'en distingue mal une fois simplifié : seul l'évident
// (plus de PHOTO_TRACK_GAP_S sans point ET plus de PHOTO_TRACK_GAP_M
// parcourus) ne situe rien. Hors d'un segment, seule une marge de
// PHOTO_TRACK_EDGE_S est tolérée (horloge recalée à la minute).
export const PHOTO_TRACK_EDGE_S = 120;
export const PHOTO_TRACK_GAP_S = 30 * 60;
export const PHOTO_TRACK_GAP_M = 500;

function metersBetween(a, b) {
    const k = Math.cos(((a[1] + b[1]) / 2) * DEG);
    return Math.hypot((b[0] - a[0]) * DEG * EARTH_M * k, (b[1] - a[1]) * DEG * EARTH_M);
}

// Position sur les traces à l'instant `t` (secondes UTC) : { lon, lat,
// trackId, segment } ou null. Plusieurs traces au même instant : celle qui
// l'encadre au plus près.
export function trackPositionAt(tracks, t) {
    if (!Number.isFinite(t)) return null;
    let best = null;
    for (const track of Array.isArray(tracks) ? tracks : []) {
        (track.segments || []).forEach((segment, s) => {
            if (!segment.length) return;
            const first = segment[0];
            const last = segment[segment.length - 1];
            if (t < first[2] - PHOTO_TRACK_EDGE_S || t > last[2] + PHOTO_TRACK_EDGE_S) return;
            let point;
            let miss;
            if (t <= first[2]) {
                point = first;
                miss = first[2] - t;
            } else if (t >= last[2]) {
                point = last;
                miss = t - last[2];
            } else {
                let lo = 0;
                let hi = segment.length - 1;
                while (hi - lo > 1) {
                    const mid = (lo + hi) >> 1;
                    if (segment[mid][2] <= t) lo = mid;
                    else hi = mid;
                }
                const a = segment[lo];
                const b = segment[hi];
                const span = b[2] - a[2];
                if (span > PHOTO_TRACK_GAP_S && metersBetween(a, b) > PHOTO_TRACK_GAP_M) return;
                const u = span > 0 ? (t - a[2]) / span : 0;
                point = [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])];
                miss = 0;
            }
            if (!best || miss < best.miss) best = { lon: point[0], lat: point[1], trackId: track.id, segment: s, miss };
        });
    }
    if (!best) return null;
    const { miss, ...at } = best;
    return at;
}

// Photos sans GPS datées (heure de l'appareil, recalée s'il y a lieu) situées sur les
// traces : Map id → { lon, lat, trackId, segment }. `offsetMin` : décalage
// UTC du parcours (les heures des photos sont murales).
export function locatePhotosOnTracks(photos, tracks, offsets, offsetMin) {
    const located = new Map();
    if (!tracks?.length) return located;
    for (const photo of Array.isArray(photos) ? photos : []) {
        if (!photo || hasPosition(photo) || !photoTimeTrusted(photo)) continue;
        const clock = photoClock(photo, offsets);
        if (!clock) continue;
        const at = trackPositionAt(tracks, wallSeconds(clock.date, clock.minutes) - offsetMin * 60);
        if (at) located.set(photo.id, at);
    }
    return located;
}

// Heures du GPS (`gpsTime`, instant UTC du log sur le GPS, posé par le
// serveur — parcours_dataset.py) : Map clé → minutes locales, pour les
// étapes dont l'heure locale tombe bien le jour de l'étape (le serveur a
// choisi la visite avec son propre décalage, qui peut différer). Sur le
// parcours reconstruit : une étape déplacée vers une autre journée perd
// son heure du GPS, qui ne parle plus de ce jour-là.
export function gpsAnchors(reconstructed, offsetMin) {
    const anchors = new Map();
    if (!Number.isFinite(offsetMin)) return anchors;
    for (const day of reconstructed?.days || []) {
        for (const stop of day.stops || []) {
            if (typeof stop?.gpsTime !== 'string' || isDerivedStop(stop)) continue;
            const ms = Date.parse(stop.gpsTime);
            if (!Number.isFinite(ms)) continue;
            const clock = localClock(ms / 1000, offsetMin);
            if (clock.date === day.date) anchors.set(stop.key, clock.minutes);
        }
    }
    return anchors;
}

export function trackAnchors(matches) {
    const anchors = new Map();
    for (const [key, match] of matches) anchors.set(key, match.minutes);
    return anchors;
}

// Chemins réels : Map « from>to » → [[lon, lat], ...], pour deux étapes
// consécutives rattachées au même segment de la même trace, dans l'ordre.
export function trackLegPaths(reconstructed, matches, tracks) {
    const segmentOf = new Map();
    for (const track of tracks || []) {
        (track.segments || []).forEach((segment, s) => segmentOf.set(`${track.id}:${s}`, segment));
    }
    const paths = new Map();
    for (const day of reconstructed?.days || []) {
        for (let i = 1; i < day.stops.length; i++) {
            const a = matches.get(day.stops[i - 1].key);
            const b = matches.get(day.stops[i].key);
            if (!a || !b || a.trackId !== b.trackId || a.segment !== b.segment || !(b.t > a.t)) continue;
            const points = segmentOf.get(`${a.trackId}:${a.segment}`);
            if (!points) continue;
            const path = [[a.lon, a.lat]];
            for (let k = a.k + 1; k <= b.k; k++) path.push([points[k][0], points[k][1]]);
            path.push([b.lon, b.lat]);
            paths.set(`${day.stops[i - 1].key}>${day.stops[i].key}`, path);
        }
    }
    return paths;
}

// Reconstruction complète, heures du GPS, traces et photos comprises :
// { ordered, matches (photos), byStop, byLeg (photos en chemin),
// trackMatches, gpsAnchors (clé → minutes locales), legPaths,
// utcOffset, photoPositions (photos situées par la trace) }. `legHints` : durées des itinéraires
// calculés (lot 6), passées à chaque reconstruction. `orderMemo` : Map
// partagée entre les reconstructions d'un même rebuild (parcours_data.js) —
// l'ordonnancement, indépendant des indices de durée, n'y est calculé qu'une
// fois par journée et par jeu d'ancres (reconstructDay).
export function reconstructWithEvidence(inputs, options = null, { legHints = null, orderMemo = null } = {}) {
    const photos = Array.isArray(inputs?.photos) ? inputs.photos : [];
    const tracks = Array.isArray(inputs?.tracks) ? inputs.tracks : [];
    const offsets = cameraOffsets(inputs?.cameras);
    let ordered = reconstructParcours(inputs, { options, legHints, orderMemo });
    // Fuseau : sur les positions de l'EXIF seulement (une position lue sur la
    // trace en découle).
    const utcOffset = resolveUtcOffset({ parcours: inputs?.parcours, photos, tracks, reconstructed: ordered });
    // Heures du GPS d'abord : elles règlent l'ordre, sur lequel se calent
    // ensuite traces et photos.
    const fromGps = gpsAnchors(ordered, utcOffset.minutes);
    if (fromGps.size > 0) ordered = reconstructParcours(inputs, { options, gpsAnchors: fromGps, legHints, orderMemo });
    const trackMatches = matchStopsToTracks(ordered, tracks, utcOffset.minutes);
    const fromTracks = trackAnchors(trackMatches);
    if (fromTracks.size > 0) ordered = reconstructParcours(inputs, { options, gpsAnchors: fromGps, trackAnchors: fromTracks, legHints, orderMemo });
    const photoPositions = locatePhotosOnTracks(photos, tracks, offsets, utcOffset.minutes);
    const placed = withTrackPositions(photos, photoPositions);
    let matches = new Map();
    if (placed.length > 0) {
        matches = matchPhotos(ordered, placed, offsets);
        const fromPhotos = photoAnchors(ordered, placed, matches, offsets);
        if (fromPhotos.size > 0) {
            ordered = reconstructParcours(inputs, { options, gpsAnchors: fromGps, trackAnchors: fromTracks, photoAnchors: fromPhotos, legHints, orderMemo });
            matches = matchPhotos(ordered, placed, offsets);
        }
    }
    return {
        ordered,
        matches,
        byStop: photosByStop(placed, matches, offsets),
        // Photos rattachées à rien, prises en chemin (option `en_route`).
        byLeg: routePhotos(ordered, placed, matches, offsets),
        trackMatches,
        gpsAnchors: fromGps,
        legPaths: trackLegPaths(ordered, trackMatches, tracks),
        utcOffset,
        photoPositions,
    };
}
