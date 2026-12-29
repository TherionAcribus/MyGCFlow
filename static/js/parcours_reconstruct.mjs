// Reconstruction d'un parcours : ordre de passage et heures, journée par
// journée (MyGCFlow_Plan_Parcours.md, § 4).
//
// Les données ne disent ni l'heure ni l'ordre réels : l'heure des GPX est
// factice, et les logs sont souvent saisis en bloc, parfois dans le désordre
// (virtuelles et earthcaches loguées une fois les réponses envoyées). On
// combine donc tous les indices, du plus sûr au plus faible :
//
// 1. ANCRES : étapes à heure sûre (heure de validation des Labs, heure
//    épinglée par l'utilisateur). Elles forment l'ossature, dans l'ordre
//    chronologique, et calent l'horaire.
// 2. ORDRE DES LOGS : `logId` croît avec l'ordre de SAISIE. Les types
//    « logables plus tard » sont mis de côté, puis les INTRUS (une étape
//    qu'il est nettement plus court de visiter ailleurs : log tardif, quel
//    que soit son type). L'ordre restant n'est retenu que s'il dessine un
//    chemin à peine plus long que le meilleur chemin géographique — sinon la
//    saisie ne suivait pas le passage.
// 3. GÉOGRAPHIE : plus court chemin (plus proche voisin + 2-opt de
//    travel_trail.mjs) quand rien d'autre ne tient, et insertion au moindre
//    détour de toutes les étapes mises de côté.
//
// Puis l'HORAIRE : début de journée, durée de visite par type, durée de
// trajet par distance (à pied ou en voiture) ; entre deux ancres, les durées
// estimées sont étirées ou comprimées pour tomber juste.
//
// Chaque étape garde sa CONFIANCE (`anchored`, `logged`, `geo`) et la raison
// de sa place (`reason`), affichées dans l'onglet Données et, plus tard,
// dans l'animation (« ≈ 10:40 »).
//
// Aucune dépendance au DOM ni à OpenLayers : testé sous Node
// (tests/js/parcours_reconstruct.test.mjs). Seuils calibrés par
// tools/parcours_bench.mjs (mesures dans docs/parcours.md).

import { groundDistanceKm, orderStops, timeOfDaySeconds } from './travel_trail.mjs';
import { hubPairs, hubsLinked, isHubPair, joinHubPairs, nightHubs } from './parcours_hub_pairs.mjs';
import { LEG_MODES, SOFT_MODES, TRANSIT_MODES, arrivalModeFor, hubLegMode } from './parcours_modes.mjs';
import { parcoursDates } from './parcours_track_trim.mjs';

export const CONFIDENCE_ANCHORED = 'anchored';
export const CONFIDENCE_LOGGED = 'logged';
export const CONFIDENCE_GEO = 'geo';
// Ordre fixé par l'utilisateur, heure estimée (lot 3).
export const CONFIDENCE_MANUAL = 'manual';

// Étapes posées par l'utilisateur (lot 3) : un lieu est une étape de plus,
// une base le départ et le retour de la journée. Ni l'un ni l'autre n'est
// compté parmi les étapes du parcours (numérotation, {etapes}).
export const KIND_PLACE = 'place';
export const KIND_BASE = 'base';
// Géocache ajoutée à la main (type de lieu « cache » côté serveur) :
// trouvée mais absente des données importées. Elle devient une étape
// `find` comptée comme les autres (numéro, {etapes}, points du thème),
// marquée `manual` et portée par son lieu (`placeId`, clé « place:<id> ») :
// heure, journée, position, suppression et annulation passent par le lieu.
export const KIND_CACHE = 'cache';
export const KIND_FIND = 'find';
export function isManualCache(stop) {
    return stop?.manual === true && stop.placeId != null;
}
// Étape portée par un lieu posé (lieu, géocache ajoutée à la main) : son
// heure épinglée et sa journée sont celles du lieu, pas un ajustement.
export function isPlaceBacked(stop) {
    return stop?.kind === KIND_PLACE || isManualCache(stop);
}
const UNCOUNTED_KINDS = new Set([KIND_PLACE, KIND_BASE]);
export function isCountedStop(stop) {
    return !UNCOUNTED_KINDS.has(stop?.kind);
}

// Retour au parking : quand un lieu ou une base de catégorie « parking »
// ouvre une boucle à pied (ou à vélo), la reconstruction ramène le
// géocacheur à sa voiture avant le trajet suivant en voiture ou en ligne
// droite (ou en fin de journée). Étape dérivée, comme les passages de base : clé
// `<clé du parking>:back`, `returnOf` = clé du parking, ni rang, ni heure,
// ni photo, ni trace. Une étape à moins de PARKING_SAME_SPOT_M du parking
// y est déjà : pas de retour.
export const PARKING_CATEGORY = 'parking';
export const PARKING_RETURN_SUFFIX = ':back';
export const PARKING_SAME_SPOT_M = 60;

export function isParkingReturn(stop) {
    return typeof stop?.returnOf === 'string';
}

// Étape posée par la reconstruction elle-même (passage de base, retour au
// parking) : pas de rang, pas d'heure épinglée, pas de photo ni de trace.
export function isDerivedStop(stop) {
    return stop?.kind === KIND_BASE || isParkingReturn(stop);
}

// Raisons de la place d'une étape (codes, traduits par l'appelant).
export const REASON_TIME = 'time';            // heure sûre (Lab, épinglée)
export const REASON_LOG_ORDER = 'log-order';  // ordre de saisie des logs, retenu
export const REASON_LATE_TYPE = 'late-type';  // type souvent logué après coup
export const REASON_INTRUDER = 'intruder';    // log manifestement tardif
export const REASON_GEO = 'geo';              // ordre géographique (logs écartés ou absents)
export const REASON_INSERTED = 'inserted';    // sans indice : insérée au moindre détour
export const REASON_PINNED = 'pinned';        // heure épinglée par l'utilisateur
export const REASON_MANUAL = 'manual';        // ordre fixé par l'utilisateur
export const REASON_BASE = 'base';            // départ ou retour à la base
export const REASON_PHOTO = 'photo';          // heure d'une photo rattachée (lot 4)
export const REASON_TRACK = 'track';          // heure de passage d'une trace GPS (lot 5)
export const REASON_GPS = 'gps';              // heure du log sur le GPS (geocache_visits.txt)
export const REASON_PARKING_RETURN = 'parking-return'; // retour à la voiture

// Verdict sur l'ordre des logs d'une journée.
export const LOG_ORDER_TRUSTED = 'trusted';
export const LOG_ORDER_REJECTED = 'rejected';
export const LOG_ORDER_NONE = 'none';         // moins de deux étapes à log

export const RECONSTRUCT_DEFAULTS = Object.freeze({
    // Fenêtre de journée (minutes depuis minuit) quand aucune ancre ne la fixe.
    dayStartMin: 9 * 60,
    dayEndMin: 22 * 60,
    earliestMin: 5 * 60,
    // Types dont le log suit souvent la visite de plusieurs heures ou jours.
    lateTypes: Object.freeze(['Virtual Cache', 'Earthcache', 'Webcam Cache', 'Locationless (Reverse) Cache']),
    // Ordre des logs retenu si son chemin ≤ trustRatio × le meilleur chemin
    // géographique, ou s'il ne le dépasse que de trustSlackKm (petits nuages).
    trustRatio: 1.3,
    trustSlackKm: 0.3,
    // Intrus : déplacer l'étape économise plus que max(minKm, part du chemin) ;
    // au plus maxShare des étapes à log.
    intruderMinKm: 0.5,
    intruderFraction: 0.15,
    intruderMaxShare: 0.2,
    // Trajets : à pied jusqu'à walkMaxKm, en voiture au-delà ; dans un
    // parcours à vélo (`softMode`), à vélo jusqu'à bikeMaxKm.
    softMode: 'walk',
    walkMaxKm: 1.5,
    walkKmh: 4.5,
    walkDetour: 1.25,
    carKmh: 50,
    carFastKmh: 80,
    carFastFromKm: 30,
    carDetour: 1.3,
    parkMin: 5,
    // Vélo : parcours à vélo, ou mode imposé d'un trajet (lot 6).
    bikeMaxKm: 20,
    bikeKmh: 15,
    bikeDetour: 1.2,
    // Transports imposés (jamais devinés) : attente à l'embarquement, puis
    // la distance au sol majorée du détour. Train : lent sur les premiers
    // kilomètres (omnibus), rapide au-delà.
    trainKmh: 80,
    trainFastKmh: 180,
    trainFastFromKm: 50,
    trainDetour: 1.2,
    trainWaitMin: 10,
    ferryKmh: 35,
    ferryDetour: 1.1,
    ferryWaitMin: 20,
    planeKmh: 750,
    planeWaitMin: 45,
    // Durée de visite par type (minutes).
    visitMin: Object.freeze({
        'Traditional Cache': 10,
        'Multi-cache': 40,
        'Unknown Cache': 15,
        'Letterbox Hybrid': 20,
        'Wherigo Cache': 45,
        'Virtual Cache': 10,
        Earthcache: 20,
        'Webcam Cache': 5,
        'Event Cache': 90,
        'Mega-Event Cache': 180,
        'Giga-Event Cache': 240,
        'Cache In Trash Out Event': 120,
        'Community Celebration Event': 90,
        'Geocaching HQ Block Party': 120,
        'GPS Adventures Exhibit': 60,
        'Locationless (Reverse) Cache': 5,
        // Les étapes d'une aventure se valident en rafales (banc : écart
        // médian de 12 s entre deux étapes au même endroit).
        'Lab Cache': 1,
    }),
    defaultVisitMin: 15,
    dnfVisitMin: 15,
    placeVisitMin: 30,
});

// Au-delà, ni recherche d'intrus (cubique) ni 2-opt : journées « power
// trail », ordre géographique simple.
export const FULL_ANALYSIS_MAX_STOPS = 300;

const EPS = 1e-9;

function options(raw) {
    return { ...RECONSTRUCT_DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
}

function point(stop) {
    return [stop.lon, stop.lat];
}

function isValidStop(stop) {
    return stop && typeof stop.key === 'string' && stop.key !== ''
        && Number.isFinite(stop.lon) && Number.isFinite(stop.lat)
        && stop.lon >= -180 && stop.lon <= 180 && stop.lat >= -90 && stop.lat <= 90;
}

// Heure locale « HH:MM[:SS] » → minutes depuis minuit, null sinon.
export function timeToMinutes(value) {
    const seconds = timeOfDaySeconds(value);
    return seconds === null ? null : seconds / 60;
}

// Minutes depuis minuit → « HH:MM » (arrondi à la minute, borné à la journée).
export function minutesToTime(minutes) {
    if (!Number.isFinite(minutes)) return '';
    const total = Math.min(24 * 60 - 1, Math.max(0, Math.round(minutes)));
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function visitMinutes(stop, opts = RECONSTRUCT_DEFAULTS) {
    if (stop.kind === 'dnf') return opts.dnfVisitMin;
    if (stop.kind === KIND_BASE || isParkingReturn(stop)) return 0;
    if (stop.kind === KIND_PLACE) return opts.placeVisitMin;
    const value = opts.visitMin[stop.type];
    return Number.isFinite(value) ? value : opts.defaultVisitMin;
}

// Mode « doux » d'un parcours (réglage `soft_mode` du parcours) : celui
// des trajets courts, à pied par défaut. Un parcours se fait entièrement à
// pied ou entièrement à vélo — la voiture reste choisie pour les longs
// trajets ; le vélo n'est jamais deviné dans un parcours à pied (seulement
// imposé, trajet par trajet).
export { SOFT_MODES };

export function softModeOf(value) {
    return value === 'bike' ? 'bike' : 'walk';
}

function softProfile(opts) {
    return softModeOf(opts?.softMode) === 'bike'
        ? { mode: 'bike', maxKm: opts.bikeMaxKm, kmh: opts.bikeKmh, detour: opts.bikeDetour }
        : { mode: 'walk', maxKm: opts.walkMaxKm, kmh: opts.walkKmh, detour: opts.walkDetour };
}

// Trajet estimé pour une distance à vol d'oiseau : { km, mode, minutes }.
// `mode` (lot 6) : mode imposé (TRAVEL_MODES) ; sinon le mode doux
// du parcours (à pied jusqu'à walkMaxKm, ou à vélo jusqu'à bikeMaxKm), en
// voiture au-delà.
export function legForKm(km, opts = RECONSTRUCT_DEFAULTS, mode = null) {
    if (mode === 'bike') {
        return { km, mode: 'bike', minutes: (km * opts.bikeDetour / opts.bikeKmh) * 60 };
    }
    if (mode === 'walk') {
        return { km, mode: 'walk', minutes: (km * opts.walkDetour / opts.walkKmh) * 60 };
    }
    if (mode === 'train') {
        const track = km * opts.trainDetour;
        const slow = Math.min(track, opts.trainFastFromKm);
        const hours = slow / opts.trainKmh + (track - slow) / opts.trainFastKmh;
        return { km, mode: 'train', minutes: opts.trainWaitMin + hours * 60 };
    }
    if (mode === 'ferry') {
        return { km, mode: 'ferry', minutes: opts.ferryWaitMin + (km * opts.ferryDetour / opts.ferryKmh) * 60 };
    }
    if (mode === 'plane') {
        return { km, mode: 'plane', minutes: opts.planeWaitMin + (km / opts.planeKmh) * 60 };
    }
    if (mode !== 'car') {
        const soft = softProfile(opts);
        if (km <= soft.maxKm) return { km, mode: soft.mode, minutes: (km * soft.detour / soft.kmh) * 60 };
    }
    const speed = km >= opts.carFastFromKm ? opts.carFastKmh : opts.carKmh;
    return { km, mode: 'car', minutes: opts.parkMin + (km * opts.carDetour / speed) * 60 };
}

// Modes d'un trajet (lot 6, parcours_modes.mjs) ; `straight` : ligne droite,
// sans itinéraire. Au-delà de STRAIGHT_BEYOND_KM, le choix automatique.
export { LEG_MODES };
export const STRAIGHT_BEYOND_KM = 300;

// Mode d'un trajet de `km` km à vol d'oiseau, `forced` : mode imposé ou null.
// Mode doux du parcours (à pied jusqu'à walkMaxKm, ou à vélo jusqu'à
// bikeMaxKm), en voiture jusqu'à STRAIGHT_BEYOND_KM, en ligne droite au-delà.
export function legModeFor(km, forced = null, opts = RECONSTRUCT_DEFAULTS) {
    if (LEG_MODES.includes(forced)) return forced;
    const soft = softProfile(opts);
    if (km <= soft.maxKm) return soft.mode;
    return km <= STRAIGHT_BEYOND_KM ? 'car' : 'straight';
}

// Mode imposé d'un trajet : attaché au SEGMENT (départ → arrivée), sous la
// clé d'ajustement `leg:<départ>><arrivée>`. Quand un réordonnancement brise
// ce segment, parcours_adjust.mjs le reporte sur les trajets de remplacement
// (parcours_leg_split.mjs) dans le même geste annulable.
export const LEG_KEY_PREFIX = 'leg:';

export function legOverrideKey(fromKey, toKey) {
    return `${LEG_KEY_PREFIX}${fromKey}>${toKey}`;
}

// Mode imposé du trajet `fromKey` → `toKey`, ou null. Ancien format (avant
// le 2026-12-02) : `legMode` posé sur l'étape de départ, valable pour le
// trajet qui en part, quel qu'il soit — lu à défaut du segment, converti
// dès que l'utilisateur rechoisit le mode de ce trajet.
export function forcedLegMode(overrides, fromKey, toKey) {
    const own = overrides?.get?.(legOverrideKey(fromKey, toKey))?.legMode;
    if (LEG_MODES.includes(own)) return own;
    const legacy = overrides?.get?.(fromKey)?.legMode;
    return LEG_MODES.includes(legacy) ? legacy : null;
}

// Seuil des « trajets courts » masquables (option « Masquer les trajets
// courts » de la liste des étapes) : en dessous de 0,5 km affichés.
export const ROUTINE_SHORT_LEG_KM = 0.5;

// Trajet « routine » d'un power trail, que l'option « Masquer les trajets
// courts » retire de la liste des étapes : TOUTES ces conditions réunies —
// distance affichée strictement sous ROUTINE_SHORT_LEG_KM, mode effectif
// égal au mode doux du parcours (le trajet attendu ; tout mode inhabituel
// — une voiture sur un parcours à pied — reste visible), et rien de
// particulier : ni mode imposé (`forced`), ni trace GPS (`path`), ni tracé
// prévu (`planned`), ni points de passage (`via`), ni état de routage
// particulier (`routeState`). Pour ce dernier, seul « ready » n'est pas
// particulier : c'est l'état permanent de tout trajet routé quand les
// itinéraires sont actifs — le traiter comme une information bloquante
// rendrait l'option inopérante précisément sur les parcours à itinéraires.
// Une erreur, une attente, un calcul ou un verdict « pas de route »
// restent visibles.
// Fonction pure, testée sous Node (tests/js/parcours_stops_legs.test.mjs).
export function isRoutineShortLeg({ km, mode, softMode, forced = null, path = null, planned = null, via = null, routeState = null }) {
    if (!Number.isFinite(km) || km >= ROUTINE_SHORT_LEG_KM) return false;
    if (!softMode || mode !== softMode) return false;
    if (forced) return false;
    if (path) return false;
    if (planned) return false;
    if (via && via.length) return false;
    if (routeState && routeState !== 'ready') return false;
    return true;
}

// Durée de trajet servant au coût d'une insertion : au mode doux (à pied
// jusqu'à walkMaxKm, ou à vélo jusqu'à bikeMaxKm), puis seuls les
// kilomètres AU-DELÀ vont en voiture, sans stationnement. Pentes décroissantes (concave) : l'inégalité triangulaire
// tient. Avec legForKm, le saut marche → voiture la cassait (marcher 1 km :
// 17 min ; rouler 2 km : 8) — passer entre deux étapes proches coûtait plus
// qu'un retour lointain en voiture, et une journée sans logs semait ses
// étapes libres à contresens entre ses ancres (vallée entière logée entre
// deux photos à 15 min d'écart). Mesures : docs/parcours.md (2026-11-23).
function detourMinutes(km, opts) {
    const soft = softProfile(opts);
    const softKm = Math.min(km, soft.maxKm);
    const slowKm = Math.max(0, Math.min(km, opts.carFastFromKm) - soft.maxKm);
    const fastKm = Math.max(0, km - Math.max(opts.carFastFromKm, soft.maxKm));
    return 60 * (softKm * soft.detour / soft.kmh
        + slowKm * opts.carDetour / opts.carKmh + fastKm * opts.carDetour / opts.carFastKmh);
}

// Trajet estimé entre deux points [lon, lat].
export function legEstimate(a, b, opts = RECONSTRUCT_DEFAULTS) {
    return legForKm(groundDistanceKm(a, b), opts);
}

// --- Chemins ------------------------------------------------------------------

function makeDistance(stops) {
    const n = stops.length;
    if (n <= FULL_ANALYSIS_MAX_STOPS) {
        const matrix = new Float64Array(n * n);
        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
                const d = groundDistanceKm(point(stops[i]), point(stops[j]));
                matrix[i * n + j] = d;
                matrix[j * n + i] = d;
            }
        }
        return (a, b) => matrix[a * n + b];
    }
    return (a, b) => groundDistanceKm(point(stops[a]), point(stops[b]));
}

export function pathLength(order, dist) {
    let total = 0;
    for (let k = 1; k < order.length; k++) total += dist(order[k - 1], order[k]);
    return total;
}

// Meilleur chemin ouvert (heuristique) sur un sous-ensemble d'étapes :
// plus proche voisin depuis une extrémité du nuage, puis 2-opt (orderStops).
function geoOrder(indices, stops) {
    if (indices.length <= 2) return [...indices];
    const local = orderStops(indices.map((i) => point(stops[i])), null);
    return local.map((k) => indices[k]);
}

// Surcoût d'une insertion de `u` avant path[k] (k = path.length : à la fin).
function insertionCost(path, u, k, dist) {
    if (path.length === 0) return 0;
    if (k === 0) return dist(u, path[0]);
    if (k === path.length) return dist(path[k - 1], u);
    return dist(path[k - 1], u) + dist(u, path[k]) - dist(path[k - 1], path[k]);
}

function bestInsertion(path, u, dist, minK = 0) {
    let bestK = minK;
    let bestCost = Infinity;
    for (let k = minK; k <= path.length; k++) {
        const cost = insertionCost(path, u, k, dist);
        if (cost < bestCost - EPS) {
            bestK = k;
            bestCost = cost;
        }
    }
    return [bestK, bestCost];
}

// Insertion la moins coûteuse d'abord (une chaîne d'étapes libres s'enfile
// de proche en proche), sans jamais réordonner le chemin existant ni couper
// une paire de gares (`pairs`, parcours_hub_pairs.mjs). Coût = le détour en
// minutes de trajet, continu (detourMinutes).
//
// Une variante qui pénalisait aussi le dépassement du temps disponible entre
// deux ancres a été mesurée sur un historique réel (tools/parcours_bench.mjs,
// heures Lab masquées) : toujours moins bonne que le détour seul, même avec
// les bornes de la journée en ancres virtuelles — retirée (docs/parcours.md).
function insertCheapestFirst(path, free, dist, opts, pairs = []) {
    const leg = (a, b) => detourMinutes(dist(a, b), opts);
    const remaining = [...free];
    while (remaining.length > 0) {
        const m = path.length;
        let pick = 0;
        let pickK = 0;
        let pickCost = Infinity;
        for (let r = 0; r < remaining.length; r++) {
            const u = remaining[r];
            for (let k = 0; k <= m; k++) {
                const prev = k > 0 ? path[k - 1] : -1;
                const next = k < m ? path[k] : -1;
                if (pairs.length > 0 && prev >= 0 && next >= 0 && isHubPair(pairs, prev, next)) continue;
                let cost = 0;
                if (prev >= 0) cost += leg(prev, u);
                if (next >= 0) cost += leg(u, next);
                if (prev >= 0 && next >= 0) cost -= leg(prev, next);
                if (cost < pickCost - EPS) {
                    pick = r;
                    pickK = k;
                    pickCost = cost;
                }
            }
        }
        path.splice(pickK, 0, remaining[pick]);
        remaining.splice(pick, 1);
    }
    return path;
}

// Retire de `chain` les intrus : à chaque tour, l'étape qu'il est le plus
// avantageux de visiter ailleurs dans la chaîne, tant que l'économie dépasse
// le seuil. Retourne les étapes retirées (chaîne modifiée en place).
function extractIntruders(chain, dist, opts) {
    const removed = [];
    const maxMoves = Math.floor(chain.length * opts.intruderMaxShare);
    while (removed.length < maxMoves && chain.length >= 3) {
        const threshold = Math.max(opts.intruderMinKm, opts.intruderFraction * pathLength(chain, dist));
        let bestPos = -1;
        let bestSaving = threshold;
        for (let p = 0; p < chain.length; p++) {
            const u = chain[p];
            const prev = p > 0 ? chain[p - 1] : -1;
            const next = p < chain.length - 1 ? chain[p + 1] : -1;
            let gain;
            if (prev < 0) gain = dist(u, next);
            else if (next < 0) gain = dist(prev, u);
            else gain = dist(prev, u) + dist(u, next) - dist(prev, next);
            const rest = chain.filter((_, q) => q !== p);
            const [, cost] = bestInsertion(rest, u, dist);
            const saving = gain - cost;
            if (saving > bestSaving + EPS) {
                bestSaving = saving;
                bestPos = p;
            }
        }
        if (bestPos < 0) break;
        removed.push(chain[bestPos]);
        chain.splice(bestPos, 1);
    }
    return removed;
}

// --- Une journée --------------------------------------------------------------

// Le plus court chemin se parcourt dans les deux sens : faut-il retourner
// `path` ? Premier indice disponible, du plus sûr au plus faible :
// 1. départ (`start` : base de départ, ou dernière étape de la veille) ;
// 2. arrivée (`end` : base de retour) ;
// 3. heure d'une ancre seule : le sens où son arrivée estimée, en partant
//    à dayStartMin, tombe le plus près de son heure ;
// 4. tendance des identifiants de logs (paires dans l'ordre de saisie
//    contre paires à rebours) : un ordre de saisie écarté — pas assez
//    géographique — garde un sens. Types logables après coup exclus.
// Sans indice, le sens de orderStops (départ à l'extrémité du nuage),
// arbitraire : une journée sans logs, ni ancre, ni base, ni veille.
function reversedIsBetter(path, stops, anchorMin, start, end, opts) {
    const first = point(stops[path[0]]);
    const last = point(stops[path[path.length - 1]]);
    for (const [at, nearFirst] of [[start, true], [end, false]]) {
        if (!at) continue;
        const dFirst = groundDistanceKm(at, first);
        const dLast = groundDistanceKm(at, last);
        if (Math.abs(dFirst - dLast) > EPS) return nearFirst ? dLast < dFirst : dFirst < dLast;
    }
    const anchors = path.filter((i) => Number.isFinite(anchorMin[i]));
    if (anchors.length === 1) {
        const target = anchorMin[anchors[0]];
        const arrival = (order) => {
            let t = opts.dayStartMin;
            for (let k = 0; order[k] !== anchors[0]; k++) {
                t += visitMinutes(stops[order[k]], opts) + legEstimate(point(stops[order[k]]), point(stops[order[k + 1]]), opts).minutes;
            }
            return t;
        };
        const forward = Math.abs(arrival(path) - target);
        const backward = Math.abs(arrival([...path].reverse()) - target);
        if (Math.abs(forward - backward) > EPS) return backward < forward;
    }
    // Corrélation des rangs (Spearman, au signe près) : position sur le
    // chemin contre rang de saisie — O(n log n), une journée a parfois des
    // centaines d'étapes.
    const late = new Set(opts.lateTypes);
    const ids = path.map((i) => stops[i]).filter((s) => Number.isFinite(s.logId) && !late.has(s.type)).map((s) => s.logId);
    const rank = new Array(ids.length);
    ids.map((id, k) => [id, k]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).forEach(([, k], r) => { rank[k] = r; });
    const mid = (ids.length - 1) / 2;
    let trend = 0;
    for (let k = 0; k < ids.length; k++) trend += (k - mid) * (rank[k] - mid);
    return trend < -EPS;
}

// Ordre de passage d'une journée. `stops` : étapes valides de la journée ;
// `anchorMin[i]` : heure sûre (minutes) ou null ; `start` / `end` : [lon,
// lat] du départ (base, ou dernière étape de la veille) et de l'arrivée
// (base de retour), qui orientent l'ordre géographique, ou null ; `pairs` :
// paires de gares à ne pas couper.
// Retourne { order, reasons, confidence, diagnostics }.
function orderDay(stops, anchorMin, start, end, opts, pairs = []) {
    const n = stops.length;
    const dist = makeDistance(stops);
    const reasons = new Array(n).fill(REASON_INSERTED);
    const confidence = new Array(n).fill(CONFIDENCE_GEO);
    const late = new Set(opts.lateTypes);
    const diagnostics = {
        logOrder: LOG_ORDER_NONE, logRatio: null, lateTypes: 0, intruders: 0, anchors: 0,
    };

    const anchors = [];
    const logged = [];
    const free = [];
    for (let i = 0; i < n; i++) {
        if (Number.isFinite(anchorMin[i])) {
            anchors.push(i);
            reasons[i] = REASON_TIME;
            confidence[i] = CONFIDENCE_ANCHORED;
        } else if (Number.isFinite(stops[i].logId)) {
            if (late.has(stops[i].type)) {
                free.push(i);
                reasons[i] = REASON_LATE_TYPE;
                diagnostics.lateTypes++;
            } else {
                logged.push(i);
            }
        } else {
            free.push(i);
        }
    }
    anchors.sort((a, b) => anchorMin[a] - anchorMin[b] || a - b);
    diagnostics.anchors = anchors.length;
    logged.sort((a, b) => stops[a].logId - stops[b].logId || a - b);

    // Ordre des logs : intrus, puis verdict géométrique.
    let chain = [...logged];
    let trusted = false;
    if (chain.length >= 2) {
        if (n <= FULL_ANALYSIS_MAX_STOPS) {
            for (const u of extractIntruders(chain, dist, opts)) {
                free.push(u);
                reasons[u] = REASON_INTRUDER;
                diagnostics.intruders++;
            }
        }
        const logLen = pathLength(chain, dist);
        const geoLen = pathLength(geoOrder(chain, stops), dist);
        diagnostics.logRatio = geoLen > EPS ? logLen / geoLen : 1;
        trusted = logLen <= opts.trustRatio * geoLen + EPS || logLen - geoLen <= opts.trustSlackKm;
        diagnostics.logOrder = trusted ? LOG_ORDER_TRUSTED : LOG_ORDER_REJECTED;
    } else if (chain.length === 1) {
        free.push(chain[0]);
        chain = [];
    }

    if (!trusted && diagnostics.intruders > 0) {
        // Ordre des logs écarté : « log tardif » n'a plus de sens.
        for (let i = 0; i < n; i++) if (reasons[i] === REASON_INTRUDER) reasons[i] = REASON_GEO;
        diagnostics.intruders = 0;
    }

    let path;
    if (trusted) {
        for (const u of chain) {
            reasons[u] = REASON_LOG_ORDER;
            confidence[u] = CONFIDENCE_LOGGED;
        }
        // Ancres dans l'ordre chronologique, chacune après la précédente,
        // au moindre détour : l'ordre des logs et celui des heures tiennent
        // tous les deux.
        path = [...chain];
        let minK = 0;
        for (const a of anchors) {
            const [k] = bestInsertion(path, a, dist, minK);
            path.splice(k, 0, a);
            minK = k + 1;
        }
    } else if (anchors.length >= 2) {
        for (const u of chain) reasons[u] = REASON_GEO;
        free.push(...chain);
        path = [...anchors];
    } else {
        // Ni logs fiables ni deux ancres : ordre géographique de toute la
        // journée (une ancre seule ne contraint pas l'ordre, elle l'oriente).
        for (const u of chain) reasons[u] = REASON_GEO;
        path = geoOrder(stops.map((_, i) => i), stops);
        if (path.length > 1 && reversedIsBetter(path, stops, anchorMin, start, end, opts)) path.reverse();
        for (const i of path) if (reasons[i] === REASON_INSERTED) reasons[i] = REASON_GEO;
        return { order: path, reasons, confidence, diagnostics };
    }

    const inPath = new Set(path);
    insertCheapestFirst(path, free.filter((i) => !inPath.has(i)), dist, opts, pairs);
    return { order: path, reasons, confidence, diagnostics };
}

// Heures d'arrivée (minutes depuis minuit) le long de `order`. `scale[k]`
// s'applique au pas k (visite de k + trajet vers k + 1) : 1 = durées
// estimées, < 1 = journée comprimée, > 1 = étirée entre deux ancres. Les
// durées de visite rendues sont les durées mises à l'échelle.
// Trajets : itinéraire calculé (`legHints`, « from>to » → { minutes, km,
// mode }, lot 6) s'il y en a un, sinon estimation, au mode imposé pour ce
// trajet (`forcedLegMode`) le cas échéant. Chaque trajet garde son mode
// imposé (`forced`) : le pictogramme le suit même sur une trace GPS. `hub` :
// mode déduit de ses deux bouts (de gare à gare…), quand rien d'autre n'en
// décide — routage, tracé et pictogramme le lisent là, sans le redécider. Un
// trajet en ligne droite (imposée, ou au-delà de STRAIGHT_BEYOND_KM) a le
// mode `straight`, sa durée reste estimée comme en voiture.
function scheduleDay(stops, order, anchorMin, opts, { overrides = null, legHints = null, loopLegModes = null } = {}) {
    const m = order.length;
    // Durée de visite imposée (lot « durée réglable ») ou estimée du type.
    const visit = order.map((i) => {
        const forced = overrides?.get?.(stops[i].key)?.visitMin;
        return Number.isFinite(forced) && forced >= 0 ? Math.min(forced, 12 * 60) : visitMinutes(stops[i], opts);
    });
    const legs = [];
    const travel = [0];
    for (let k = 1; k < m; k++) {
        const from = stops[order[k - 1]];
        const to = stops[order[k]];
        const hint = legHints?.get?.(`${from.key}>${to.key}`);
        const forced = forcedLegMode(overrides, from.key, to.key);
        let leg;
        let hub = null;
        if (hint && Number.isFinite(hint.minutes)) {
            leg = { km: hint.km, mode: hint.mode, minutes: hint.minutes, routed: true };
        } else {
            const km = groundDistanceKm(point(from), point(to));
            // Mode par défaut du trajet, avant la distance : un trajet
            // quittant un retour au parking repart en voiture quelle que
            // soit la distance — la voiture y est stationnée ; un trajet
            // intérieur d'une boucle explicite se fait au mode de la boucle
            // (`loopLegModes`) ; de gare à gare, de port à port ou
            // d'aéroport à aéroport, au transport correspondant.
            // L'itinéraire calculé (ci-dessus) et le mode imposé restent
            // prioritaires sur tous.
            let fallback = forced;
            if (!fallback) {
                if (isParkingReturn(from)) fallback = 'car';
                else fallback = loopLegModes?.get?.(`${from.key}>${to.key}`) ?? null;
                if (!fallback) fallback = hub = hubLegMode(from, to, km);
            }
            leg = legForKm(km, opts, fallback === 'straight' ? null : fallback);
            if (legModeFor(km, fallback, opts) === 'straight') leg.mode = 'straight';
        }
        legs.push({ from: from.key, to: to.key, ...leg, forced, ...(hub ? { hub } : {}) });
        travel.push(leg.minutes);
    }
    // Durée estimée de l'arrivée en k à l'arrivée en k + 1 ; la dernière
    // étape n'a que sa visite.
    const step = (k) => visit[k] + (k + 1 < m ? travel[k + 1] : 0);
    const sumSteps = (from, to) => {
        let total = 0;
        for (let k = from; k < to; k++) total += step(k);
        return total;
    };
    const scale = new Array(m).fill(1);
    const setScale = (from, to, value) => {
        for (let k = from; k < to; k++) scale[k] = value;
    };
    const anchorPos = [];
    for (let k = 0; k < m; k++) if (Number.isFinite(anchorMin[order[k]])) anchorPos.push(k);
    let compressed = false;

    // Fin de journée dépassée après `from` (arrivée `at`) : on comprime, sauf
    // si le segment commence lui-même au-delà.
    const fitTail = (from, at) => {
        const est = sumSteps(from, m);
        if (est > 0 && at + est > opts.dayEndMin && at < opts.dayEndMin) {
            setScale(from, m, (opts.dayEndMin - at) / est);
            compressed = true;
        }
    };

    const arrival = new Array(m).fill(0);
    let pivot = 0;
    if (anchorPos.length === 0) {
        arrival[0] = opts.dayStartMin;
        fitTail(0, opts.dayStartMin);
    } else {
        pivot = anchorPos[0];
        const t0 = anchorMin[order[pivot]];
        arrival[pivot] = t0;
        // Avant la première ancre : à rebours, borné au petit matin.
        const before = sumSteps(0, pivot);
        if (before > 0 && t0 - before < opts.earliestMin) {
            setScale(0, pivot, Math.max(0, t0 - opts.earliestMin) / before);
            compressed = true;
        }
        // Entre deux ancres : durées mises à l'échelle pour tomber juste.
        for (let a = 0; a + 1 < anchorPos.length; a++) {
            const p = anchorPos[a];
            const q = anchorPos[a + 1];
            const span = sumSteps(p, q);
            setScale(p, q, span > 0 ? Math.max(0, anchorMin[order[q]] - anchorMin[order[p]]) / span : 0);
        }
        const last = anchorPos[anchorPos.length - 1];
        fitTail(last, anchorMin[order[last]]);
    }
    for (let k = pivot - 1; k >= 0; k--) arrival[k] = arrival[k + 1] - step(k) * scale[k];
    for (let k = pivot + 1; k < m; k++) arrival[k] = arrival[k - 1] + step(k - 1) * scale[k - 1];
    // Les ancres tombent juste par construction ; on les pose exactement
    // (pas d'erreur d'arrondi cumulée).
    for (const k of anchorPos) arrival[k] = anchorMin[order[k]];
    return { arrival, visit: visit.map((v, k) => v * scale[k]), legs, compressed };
}

// Rang manuel (lot 3) : les étapes classées par l'utilisateur gardent son
// ordre ; les autres s'y insèrent au moindre détour. L'ordre manuel prime
// sur tout, y compris sur l'heure des ancres (l'horaire s'en accommode).
function applyManualRanks(stops, order, ranks, reasons, confidence, anchorMin, opts, pairs = []) {
    const ranked = order.filter((i) => Number.isFinite(ranks[i]))
        .sort((a, b) => ranks[a] - ranks[b] || a - b);
    if (ranked.length === 0) return order;
    for (const i of ranked) {
        if (Number.isFinite(anchorMin[i])) continue;
        reasons[i] = REASON_MANUAL;
        confidence[i] = CONFIDENCE_MANUAL;
    }
    const rankedSet = new Set(ranked);
    return insertCheapestFirst([...ranked], order.filter((i) => !rankedSet.has(i)), makeDistance(stops), opts, pairs);
}

// Moyen de transport du trajet `from` → `to`, comme scheduleDay l'estime :
// itinéraire calculé, sinon mode imposé, sinon celui de ses deux bouts (de
// gare à gare…), sinon selon la distance. « En
// ligne droite » imposé est un choix de DESSIN, pas un moyen de transport :
// scheduleDay en estime la durée au mode de la distance, la boucle du
// parking aussi — sinon les 100 m du parking à la première cache tracés en
// ligne droite passaient pour un départ en voiture, et la boucle n'était
// jamais ouverte (pas de retour à la voiture, 2026-12-07).
function effectiveLegMode(from, to, opts, overrides, legHints) {
    const hint = legHints?.get?.(`${from.key}>${to.key}`);
    if (hint && Number.isFinite(hint.minutes) && hint.mode) return hint.mode;
    const forced = forcedLegMode(overrides, from.key, to.key);
    const km = groundDistanceKm(point(from), point(to));
    return legModeFor(km, forced === 'straight' ? null : (forced ?? hubLegMode(from, to, km)), opts);
}

export function isParkingStop(stop) {
    return (stop.kind === KIND_PLACE || stop.kind === KIND_BASE) && stop.category === PARKING_CATEGORY
        && !isParkingReturn(stop);
}

// Boucles explicites des parkings (lot « boucles parking ») : un lieu
// parking porte la liste des clés de sa boucle (`loop.keys`). Le bloc
// [parking, …membres] est imposé contigu, parking en tête, réinséré à la
// position du premier membre — l'association explicite prime sur les
// indices d'ordre automatiques ET sur les rangs manuels. Boucles multiples :
// dans l'ordre d'apparition des parkings ; une étape déjà groupée par une
// boucle n'est pas reprise par la suivante. `order` (indices dans `all`)
// est muté en place.
function enforceLoopBlocks(all, order) {
    const claimed = new Set();
    for (const index of [...order]) {
        const parking = all[index];
        const keys = Array.isArray(parking?.loop?.keys) ? parking.loop.keys : null;
        if (!keys?.length || !isParkingStop(parking)) continue;
        const members = order.filter((i) => i !== index && !claimed.has(all[i].key) && keys.includes(all[i].key));
        if (members.length === 0) continue;
        const firstPos = order.indexOf(members[0]);
        const group = new Set([index, ...members]);
        // Position du premier membre avant retrait, comptée dans les étapes
        // restantes : le bloc prend sa place.
        const before = order.slice(0, firstPos).filter((i) => !group.has(i)).length;
        const rest = order.filter((i) => !group.has(i));
        order.length = 0;
        order.push(...rest.slice(0, before), index, ...members, ...rest.slice(before));
        for (const i of members) claimed.add(all[i].key);
    }
    return order;
}

// Trajets intérieurs des boucles explicites, après insertion des retours :
// les deux extrémités sont « dans » la boucle (positions entre le parking
// et son retour — ou son dernier membre — inclus). Leur mode par défaut est
// `loop.mode`, pas celui de la distance. Retourne Map « from>to » → mode.
function explicitLoopLegModes(all, order) {
    const modes = new Map();
    for (let k = 0; k < order.length; k++) {
        const parking = all[order[k]];
        const keys = Array.isArray(parking?.loop?.keys) ? parking.loop.keys : null;
        if (!keys?.length || !isParkingStop(parking)) continue;
        // Fin de la boucle : le retour au parking s'il a été inséré, sinon
        // le dernier membre présent.
        let end = -1;
        for (let p = k + 1; p < order.length; p++) {
            const stop = all[order[p]];
            if (isParkingReturn(stop) && stop.returnOf === parking.key) { end = p; break; }
            if (keys.includes(stop.key)) end = p;
        }
        if (end < 0) continue;
        const mode = SOFT_MODES.includes(parking.loop.mode) ? parking.loop.mode : 'walk';
        for (let p = k; p < end; p++) modes.set(`${all[order[p]].key}>${all[order[p + 1]].key}`, mode);
    }
    return modes;
}

// Boucles à pied (ou à vélo) depuis un parking : `order` (indices dans `all`) reçoit,
// pour chaque parking où l'on arrive, un retour à la voiture avant le premier
// trajet ni à pied ni à vélo, ou en fin de journée. Un train, un ferry ou un
// avion (imposé, ou de gare à gare…) ferme la boucle sans retour : on embarque sans la voiture (si
// elle embarque aussi, le trajet jusqu'au port la reprend). Rien si la boucle finit
// déjà au parking (dernière étape à moins de PARKING_SAME_SPOT_M, ou trajet
// suivant qui y mène), ni si la journée finit à la gare d'un voyage de nuit
// (`leaving` : la voiture reste). Un parking atteint à pied pendant une boucle n'en
// ouvre pas d'autre : la voiture est restée au premier. `onAdd(stop)` est
// appelé pour chaque retour ajouté à `all` (pour compléter les tableaux
// parallèles) ; retourne le nouvel ordre.
function insertParkingReturns(all, order, opts, { overrides = null, legHints = null, leaving = false, onAdd } = {}) {
    if (!order.some((i) => isParkingStop(all[i]))) return order;
    const atSpot = (stop, parking) => groundDistanceKm(point(stop), point(parking)) * 1000 <= PARKING_SAME_SPOT_M;
    const out = [];
    let open = null;         // parking de la boucle ouverte
    let openLastKey = null;  // boucle explicite : clé du dernier membre présent
    const close = (cur, next, { skip = false } = {}) => {
        const parking = open;
        open = null;
        openLastKey = null;
        if (skip || atSpot(cur, parking) || (next && atSpot(next, parking))) return;
        const back = {
            key: `${parking.key}${PARKING_RETURN_SUFFIX}`, kind: parking.kind, type: parking.type,
            name: parking.name || '', code: null, lon: parking.lon, lat: parking.lat, logId: null,
            localTime: null, placeId: parking.placeId ?? null, category: parking.category,
            icon: parking.icon || null, returnOf: parking.key,
        };
        all.push(back);
        onAdd(back);
        out.push(all.length - 1);
    };
    for (let k = 0; k < order.length; k++) {
        const cur = all[order[k]];
        // Une boucle explicite prime sur une boucle automatique encore
        // ouverte : sinon un simple parking placé juste avant le parking
        // associé « absorbait » tout le bloc déclaré, qui se fermait alors
        // sur le retour du mauvais parking. La boucle automatique est close
        // AVANT l'étape courante (souvent sans retour : elle n'a encore
        // aucune membre et finit sur son propre emplacement).
        if (open && openLastKey === null && cur !== open && isParkingStop(cur)) {
            const keys = Array.isArray(cur.loop?.keys) ? cur.loop.keys : null;
            const hasMembers = !!keys?.length && order.some((i) => keys.includes(all[i].key));
            if (hasMembers) {
                const previous = k > 0 ? all[order[k - 1]] : cur;
                close(previous, cur);
            }
        }
        out.push(order[k]);
        if (!open && isParkingStop(cur)) {
            open = cur;
            // Boucle explicite (`loop.keys`, au moins un membre présent) :
            // la fermeture est déclarée, pas devinée — le retour suit le
            // dernier membre présent dans la journée, JAMAIS avant (un long
            // trajet intérieur ne ferme plus la boucle), sans tenir compte
            // des modes des trajets.
            const keys = Array.isArray(cur.loop?.keys) ? cur.loop.keys : null;
            if (keys?.length) {
                let lastKey = null;
                for (const i of order) if (keys.includes(all[i].key)) lastKey = all[i].key;
                openLastKey = lastKey;
            }
        }
        if (!open) continue;
        const nextIndex = order[k + 1];
        const next = nextIndex === undefined ? null : all[nextIndex];
        if (openLastKey !== null) {
            // `back: false` : aucun retour pour ce parking — la boucle se
            // referme quand même après le dernier membre.
            if (cur.key === openLastKey) close(cur, next, { skip: open.loop?.back === false });
            continue;
        }
        if (nextIndex === undefined) {
            close(cur, null, { skip: leaving });
            break;
        }
        const nextMode = effectiveLegMode(cur, next, opts, overrides, legHints);
        if (!SOFT_MODES.includes(nextMode)) {
            close(cur, next, { skip: TRANSIT_MODES.includes(nextMode) });
            // Le trajet suivant mène peut-être à un autre parking : il ouvrira
            // sa propre boucle au tour suivant.
        }
    }
    return out;
}

// Groupes visuels des boucles d'une journée reconstruite, dans l'ordre des
// étapes : le parking ouvre le groupe, son retour dérivé le ferme ; sans
// retour, une boucle explicite se lit jusqu'à son dernier membre présent.
// `keys` ne garde que les étapes comptées membres présentes (exclues ou
// déplacées ailleurs : sorties). Les boucles automatiques — retour inséré
// par l'heuristique — sont décrites comme les explicites, avec les défauts
// walk/true. La reconstruction produit des blocs contigus ; si une entrée
// ne l'est pas, le premier groupe trouvé gagne et rien n'est recomposé.
export function loopGroupsOfDay(day) {
    const stops = Array.isArray(day?.stops) ? day.stops : [];
    const groups = [];
    const claimed = new Set();
    for (let i = 0; i < stops.length; i++) {
        if (claimed.has(i)) continue;
        const parking = stops[i];
        if (!isParkingStop(parking)) continue;
        const loop = parking.loop && typeof parking.loop === 'object' ? parking.loop : null;
        const explicit = !!loop;
        const declared = new Set(Array.isArray(loop?.keys) ? loop.keys : []);
        let returnIndex = -1;
        for (let j = i + 1; j < stops.length; j++) {
            if (claimed.has(j)) break;
            if (isParkingReturn(stops[j]) && stops[j].returnOf === parking.key) {
                returnIndex = j;
                break;
            }
        }
        let memberKeys = [];
        let endIndex = -1;
        let returnKey = null;
        if (returnIndex >= 0) {
            memberKeys = stops.slice(i + 1, returnIndex)
                .filter((stop) => isCountedStop(stop) && (!explicit || declared.has(stop.key)))
                .map((stop) => stop.key);
            endIndex = returnIndex;
            returnKey = stops[returnIndex].key;
        } else if (explicit && declared.size > 0) {
            // Bloc déclaré : les membres doivent suivre le parking sans
            // trou. Un membre absent en fin de liste ne change rien ; une
            // étape étrangère intercalée (structure déjà incorrecte) ne
            // doit pas être aspirée dans le groupe.
            const positions = [];
            for (let j = i + 1; j < stops.length; j++) {
                const stop = stops[j];
                if (!isCountedStop(stop) || !declared.has(stop.key)) break;
                positions.push(j);
            }
            memberKeys = positions.map((j) => stops[j].key);
            endIndex = positions.length ? positions[positions.length - 1] : -1;
        }
        // Parking de passage : sans aucune étape comptée membre, pas de
        // regroupement visuel.
        if (!memberKeys.length || endIndex < 0) continue;
        groups.push({
            parkingKey: parking.key,
            returnKey,
            keys: memberKeys,
            startIndex: i,
            endIndex,
            mode: explicit && SOFT_MODES.includes(loop.mode) ? loop.mode : 'walk',
            back: explicit ? loop.back !== false : true,
            explicit,
        });
        for (let j = i; j <= endIndex; j++) claimed.add(j);
    }
    return groups;
}

// Distance et durée des trajets intérieurs d'un groupe (parking → première
// membre, …, dernière membre → retour éventuel), lues dans `day.legs` avec
// la même durée affichée que les lignes de trajet : l'horaire reconstruit
// quand il est positif, l'estimation du trajet sinon.
export function loopGroupStats(day, group) {
    const stops = Array.isArray(day?.stops) ? day.stops : [];
    const legs = Array.isArray(day?.legs) ? day.legs : [];
    const stats = { count: Array.isArray(group?.keys) ? group.keys.length : 0, km: 0, minutes: 0 };
    if (!group || group.startIndex < 0 || group.endIndex <= group.startIndex) return stats;
    for (let index = group.startIndex; index < group.endIndex; index++) {
        const from = stops[index];
        const to = stops[index + 1];
        if (!from || !to) continue;
        const leg = legs.find((item) => item.from === from.key && item.to === to.key) || null;
        stats.km += Number.isFinite(leg?.km) ? leg.km : groundDistanceKm(point(from), point(to));
        const scheduled = (to.arrivalMin ?? NaN) - ((from.arrivalMin ?? NaN) + (from.visitMin ?? 0));
        stats.minutes += Number.isFinite(scheduled) && scheduled > 0
            ? scheduled
            : (Number.isFinite(leg?.minutes) ? leg.minutes : 0);
    }
    return stats;
}

// Heure sûre de chaque étape (minutes ou null), et ce qui la donne : heure
// épinglée, heure propre, GPS, trace, photos.
function dayAnchors(stops, { overrides = null, trackAnchors = null, photoAnchors = null, gpsAnchors = null } = {}) {
    const pinned = stops.map((stop) => timeToMinutes(overrides?.get?.(stop.key)?.pinnedTime));
    const anchorOf = (map) => stops.map((stop) => {
        const value = map?.get?.(stop.key);
        return Number.isFinite(value) ? value : null;
    });
    const fromGps = anchorOf(gpsAnchors);
    const fromTrack = anchorOf(trackAnchors);
    const fromPhoto = anchorOf(photoAnchors);
    // Heure du GPS avant celle de la trace : c'est l'instant où le joueur a
    // validé sur place, la trace n'en donne qu'une approche (passage le plus
    // long à moins de 100 m).
    const anchorMin = stops.map((stop, i) => {
        const value = pinned[i] ?? timeToMinutes(stop.localTime) ?? fromGps[i] ?? fromTrack[i] ?? fromPhoto[i];
        return Number.isFinite(value) ? value : null;
    });
    return { anchorMin, pinned, fromGps, fromTrack, fromPhoto };
}

// Rang manuel de chaque étape, ou null.
function dayRanks(stops, overrides) {
    return stops.map((stop) => {
        const rank = overrides?.get?.(stop.key)?.rank;
        return Number.isFinite(rank) ? rank : null;
    });
}

// Étapes tenues par une boucle de parking déclarée.
function loopMembers(stops) {
    return new Set(stops.flatMap((stop) => stop.loop?.keys || []));
}

// Reconstruit une journée : `day` = { date, stops } des entrées
// (parcours_dataset.py). Options :
//   overrides : Map clé → { rank?, pinnedTime? } (ajustements, lot 3) ;
//   prevEnd   : [lon, lat] de la dernière étape de la veille, ou null ;
//   baseStart/baseEnd : { key, name, lon, lat } — départ et retour de la
//                  journée (rôles « start »/« end » des bases ; une base
//                  « both » sert les deux, une seule extrémité possible) ;
//   trackAnchors : Map clé → minutes, heure de passage des traces GPS (lot 5,
//                  parcours_tracks.mjs) — après l'heure épinglée et celle
//                  des Labs ;
//   photoAnchors : Map clé → minutes, heure des photos rattachées (lot 4,
//                  parcours_photos.mjs) — en dernier.
//   legHints : Map « from>to » → { minutes, km, mode }, itinéraires calculés
//              (lot 6, parcours_routing.mjs).
//   nextStops : étapes de la journée suivante (ou sa base de départ), pour
//              le sens d'un voyage de gare à gare (parcours_hub_pairs.mjs).
//   startHub / endHub : clé de la gare (port, aéroport) où arrive un voyage
//              parti la veille, d'où part celui qui mène au lendemain, ou
//              null ; sans effet du côté d'une base.
//   orderMemo : Map partagée entre les reconstructions d'un même rebuild —
//              mémoïse l'ordonnancement (voir ci-dessous).
export function reconstructDay(day, {
    overrides = null, prevEnd = null, baseStart = null, baseEnd = null,
    trackAnchors = null, photoAnchors = null, gpsAnchors = null, legHints = null,
    options: raw = null, orderMemo = null, nextStops = [],
    startHub = null, endHub = null,
} = {}) {
    const opts = options(raw);
    const rawStops = Array.isArray(day?.stops) ? day.stops : [];
    const stops = rawStops.filter(isValidStop);
    const result = {
        date: day?.date,
        stops: [],
        legs: [],
        excluded: Array.isArray(day?.excluded) ? day.excluded : [],
        manual: false,
        dropped: rawStops.length - stops.length,
        diagnostics: { logOrder: LOG_ORDER_NONE, logRatio: null, lateTypes: 0, intruders: 0, anchors: 0, compressed: false, clockBacktrack: false },
    };
    if (stops.length === 0) return result;

    const { anchorMin, pinned, fromGps, fromTrack, fromPhoto } = dayAnchors(stops,
        { overrides, trackAnchors, photoAnchors, gpsAnchors });
    const ranks = dayRanks(stops, overrides);
    const hasStart = !!baseStart && Number.isFinite(baseStart.lon) && Number.isFinite(baseStart.lat);
    const hasEnd = !!baseEnd && Number.isFinite(baseEnd.lon) && Number.isFinite(baseEnd.lat);
    // Gare d'arrivée ou de départ d'un voyage de nuit : aux deux bouts, là où
    // une base serait.
    const nightAt = (key, taken) => (key && !taken ? stops.findIndex((stop) => stop.key === key) : -1);
    const firstHub = nightAt(startHub, hasStart);
    const lastHub = nightAt(endHub, hasEnd);
    const start = hasStart ? [baseStart.lon, baseStart.lat] : firstHub >= 0 ? point(stops[firstHub]) : prevEnd;
    const end = hasEnd ? [baseEnd.lon, baseEnd.lat] : lastHub >= 0 ? point(stops[lastHub]) : null;

    // Ordonnancement (ordre des étapes, avant les retours au parking et
    // l'horaire) : le coût de la reconstruction — intrus, 2-opt, insertions.
    // Il ne dépend PAS des indices de durée (`legHints` n'entre que dans
    // insertParkingReturns et scheduleDay, plus bas) : avec `orderMemo`
    // (partagée entre les reconstructions d'un même rebuild, parcours_data.js),
    // les passes rejouant les mêmes entrées le reprennent sans le recalculer.
    // La clé retient tout ce qui varie d'une passe à l'autre : heures sûres
    // et leur provenance, extrémités (dont la dernière étape de la veille et
    // les gares d'un voyage de nuit) ;
    // étapes, ajustements, bases et réglages sont figés le temps d'un rebuild.
    // Le résultat mémoïsé est recopié à l'usage : la suite mute les tableaux.
    let memoKey = null;
    let core = null;
    if (orderMemo) {
        // Les réglages entrent dans la clé par l'empreinte de `raw` (petit,
        // le plus souvent null), pas celle de `opts` résolu — le coût de la
        // clé reste négligeable devant l'ordonnancement.
        memoKey = (raw ? JSON.stringify(raw) : '') + JSON.stringify([day?.date, anchorMin, fromGps, fromTrack, fromPhoto, start, end, firstHub, lastHub]);
        core = orderMemo.get(memoKey) || null;
    }
    let all;
    let order;
    let reasons;
    let confidence;
    let diagnostics;
    if (core) {
        all = [...core.all];
        order = [...core.order];
        anchorMin.length = 0;
        anchorMin.push(...core.anchorMin);
        reasons = [...core.reasons];
        confidence = [...core.confidence];
        diagnostics = core.diagnostics;
        result.manual = core.manual;
    } else {
        // Gares, ports et aéroports qui vont par deux (hors boucle de parking
        // déclarée, qui tient déjà ses étapes).
        const pairs = hubPairs(stops, anchorMin, { skip: loopMembers(stops) });
        const ordered = orderDay(stops, anchorMin, start, end, opts, pairs);
        reasons = ordered.reasons;
        confidence = ordered.confidence;
        diagnostics = ordered.diagnostics;
        for (let i = 0; i < stops.length; i++) {
            // Heure épinglée, ou lieu posé à son heure : un choix de l'utilisateur.
            if (Number.isFinite(pinned[i]) || (isPlaceBacked(stops[i]) && timeToMinutes(stops[i].localTime) !== null)) {
                reasons[i] = REASON_PINNED;
            } else if (timeToMinutes(stops[i].localTime) === null && Number.isFinite(fromGps[i])) {
                reasons[i] = REASON_GPS;
            } else if (timeToMinutes(stops[i].localTime) === null && Number.isFinite(fromTrack[i])) {
                reasons[i] = REASON_TRACK;
            } else if (timeToMinutes(stops[i].localTime) === null && Number.isFinite(fromPhoto[i])) {
                reasons[i] = REASON_PHOTO;
            }
        }
        order = applyManualRanks(stops, ordered.order, ranks, reasons, confidence, anchorMin, opts, pairs);
        result.manual = order !== ordered.order;
        if (pairs.length > 0) {
            order = joinHubPairs(order, pairs, {
                stops, anchorMin, start, end,
                next: nextStops.filter(isValidStop).map(point),
                cost: (km) => detourMinutes(km, opts),
                fixed: (i) => Number.isFinite(ranks[i]),
            });
        }
        if (firstHub >= 0 || lastHub >= 0) {
            order = [firstHub, ...order.filter((i) => i !== firstHub && i !== lastHub), lastHub].filter((i) => i >= 0);
        }

        // Bases : départ et retour de la journée, aux deux bouts du chemin — deux
        // bases distinctes possibles (rôles « start »/« end »). Clé propre à la
        // journée : une même base sert plusieurs jours.
        all = stops;
        const baseStop = (base, suffix) => ({
            key: `${base.key}:${day.date}:${suffix}`, kind: KIND_BASE, type: 'Base', name: base.name || '', code: null,
            lon: base.lon, lat: base.lat, logId: null, localTime: null, placeId: base.id ?? null,
            category: base.category || 'other', icon: base.icon || null,
        });
        const pushBase = () => {
            anchorMin.push(null);
            reasons.push(REASON_BASE);
            confidence.push(CONFIDENCE_MANUAL);
        };
        if (hasStart) {
            all = [...all, baseStop(baseStart, 'start')];
            pushBase();
            order = [all.length - 1, ...order];
        }
        if (hasEnd) {
            all = [...all, baseStop(baseEnd, 'end')];
            pushBase();
            order = [...order, all.length - 1];
        }
        all = [...all];
        if (orderMemo) {
            // Copies figées : l'insertion des retours au parking continue de
            // pousser dans ces tableaux.
            orderMemo.set(memoKey, {
                all: [...all], order: [...order], anchorMin: [...anchorMin],
                reasons: [...reasons], confidence: [...confidence],
                diagnostics, manual: result.manual,
            });
        }
    }
    // Blocs des boucles explicites de parkings (le parking en tête, ses
    // membres à la suite) : appliqués à chaque passe, hors de la mémoïsation
    // — peu coûteux, et le bloc memo ci-dessus restaure `order`/`all`.
    enforceLoopBlocks(all, order);
    order = insertParkingReturns(all, order, opts, {
        overrides, legHints, leaving: lastHub >= 0,
        onAdd: () => {
            anchorMin.push(null);
            reasons.push(REASON_PARKING_RETURN);
            confidence.push(CONFIDENCE_MANUAL);
        },
    });
    const loopLegModes = explicitLoopLegModes(all, order);
    const { arrival, visit, legs, compressed } = scheduleDay(all, order, anchorMin, opts, { overrides, legHints, loopLegModes });
    // Ordre contraire aux heures sûres (manuel, ou ancres en contradiction) :
    // l'horloge affichée recule au passage d'une ancre à l'autre.
    let clockBacktrack = false;
    for (let k = 1; k < arrival.length; k++) {
        if (arrival[k] < arrival[k - 1] - 1e-6) { clockBacktrack = true; break; }
    }
    result.stops = order.map((i, k) => ({
        ...all[i],
        order: k + 1,
        arrivalMin: arrival[k],
        visitMin: visit[k],
        confidence: confidence[i],
        reason: reasons[i],
    }));
    result.legs = legs;
    result.diagnostics = { ...diagnostics, compressed, clockBacktrack };
    return result;
}

// Ajustements du lot 3 appliqués aux entrées, avant la reconstruction :
// étapes déplacées vers une autre journée (`day`), exclues (`excluded`),
// placées à la main (`position`, lot 15), lieux posés ajoutés à leur journée. Retourne { days, overrides, bases }.
export function applyAdjustments(inputs) {
    const overrides = new Map();
    for (const o of Array.isArray(inputs?.overrides) ? inputs.overrides : []) {
        if (o && typeof o.key === 'string') overrides.set(o.key, o);
    }
    const rawDays = Array.isArray(inputs?.days) ? inputs.days : [];
    const days = rawDays.map((day) => ({ date: day?.date, stops: [], excluded: [] }));
    const byDate = new Map(days.map((day) => [day.date, day]));
    rawDays.forEach((rawDay, d) => {
        for (const stop of Array.isArray(rawDay?.stops) ? rawDay.stops : []) {
            const o = overrides.get(stop.key);
            const target = (o?.day && byDate.get(o.day)) || days[d];
            let moved = target !== days[d] ? { ...stop, movedFrom: rawDay.date } : stop;
            // Position posée en glissant l'étape (lot 15) : prime sur toute
            // autre ; `positionMoved` permet de la retirer.
            const at = o?.position;
            if (at && Number.isFinite(at.lat) && Number.isFinite(at.lon)) {
                moved = { ...moved, lat: at.lat, lon: at.lon, posSource: 'manual', positionMoved: true };
            }
            (o?.excluded ? target.excluded : target.stops).push(moved);
        }
    });
    // Bases par rôle : `both` sert départ et retour, `start`/`end` une seule
    // extrémité — partir d'un hôtel, dormir ailleurs. Une portée (chaque
    // journée datée, plage `endDate` comprise, ou toutes journées) garde au
    // plus une base par rôle : la dernière posée — l'ordre de `places` décide
    // aussi entre une base datée simple et une base de plage chevauchées.
    const bases = { all: {}, byDate: new Map() };
    for (const place of Array.isArray(inputs?.places) ? inputs.places : []) {
        if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) continue;
        const key = `place:${place.id}`;
        if (place.kind === KIND_BASE) {
            const base = { key, id: place.id, name: place.name, lon: place.lon, lat: place.lat,
                category: place.category || 'other', icon: place.icon || null };
            const role = (place.role === 'start' || place.role === 'end') ? place.role : 'both';
            if (place.date) {
                // « Base du 12 au 14 » : posée sur chaque journée couverte,
                // comme autant de bases datées posées une à une. Une fin
                // incohérente (le serveur la refuse) retombe sur la seule
                // journée ; parcoursDates borne sainement l'itération.
                const endDate = place.endDate && place.endDate > place.date ? place.endDate : place.date;
                for (const date of parcoursDates(place.date, endDate)) {
                    const scope = bases.byDate.get(date) || {};
                    scope[role] = base;
                    bases.byDate.set(date, scope);
                }
            } else {
                bases.all[role] = base;
            }
        } else if (place.kind === KIND_PLACE && byDate.has(place.date)) {
            byDate.get(place.date).stops.push({
                key, kind: KIND_PLACE, type: 'Place', name: place.name || '', code: null,
                lon: place.lon, lat: place.lat, logId: null, localTime: place.time || null, placeId: place.id,
                category: place.category || 'other', icon: place.icon || null,
                // Boucle explicite d'un parking (lot « boucles parking ») :
                // objet { keys, back, mode } déjà validé et parsé par le
                // serveur, tel quel — la donnée déclarative suffit, ni rangs
                // ni modes de trajets ne sont écrits ailleurs.
                loop: place.loop || null,
            });
        } else if (place.kind === KIND_CACHE && byDate.has(place.date)) {
            // Exclue par un ajustement (« Exclure » de la bulle) : listée
            // barrée comme les trouvailles, « Réintégrer » la rend.
            const stop = {
                key, kind: KIND_FIND, manual: true, type: place.cacheType || 'Traditional Cache',
                name: place.name || '', code: place.code || null,
                lon: place.lon, lat: place.lat, logId: null, localTime: place.time || null, placeId: place.id,
                favorite: false, posSource: null,
            };
            const day = byDate.get(place.date);
            (overrides.get(key)?.excluded ? day.excluded : day.stops).push(stop);
        }
    }
    return { days, overrides, bases };
}

// Reconstruit tout le parcours, jours dans l'ordre des dates : la dernière
// étape d'une journée oriente la suivante. Les ajustements du lot 3
// (`inputs.overrides`, `inputs.places`) sont appliqués. Numérotation globale
// `index` des étapes comptées (pas des lieux ni des bases).
// `orderMemo` : Map partagée entre les reconstructions d'un même rebuild —
// l'ordonnancement des journées, indépendant des indices de durée, n'y est
// calculé qu'une fois (reconstructDay).
export function reconstructParcours(inputs, {
    options = null, trackAnchors = null, photoAnchors = null, gpsAnchors = null, legHints = null, orderMemo = null,
} = {}) {
    // Mode doux du parcours (`soft_mode`, à pied par défaut), sauf option
    // explicite : rendu avec le résultat pour le routage et les pictogrammes.
    const softMode = softModeOf(options?.softMode ?? inputs?.parcours?.soft_mode);
    const raw = { ...(options && typeof options === 'object' ? options : {}), softMode };
    const { days: adjusted, overrides, bases } = applyAdjustments(inputs);
    adjusted.sort((a, b) => (String(a?.date) < String(b?.date) ? -1 : String(a?.date) > String(b?.date) ? 1 : 0));
    const days = [];
    let prevEnd = null;
    let prevStop = null;     // dernière étape de la journée jouée avant
    let index = 0;
    let dropped = 0;
    // Une base ne sert que les journées qui ont des étapes. Pour chaque
    // extrémité (`role`) : la base datée prime (rôle précis puis « both »),
    // sinon celle de toutes les journées.
    const baseOf = (rawDay, role) => {
        const scope = bases.byDate.get(rawDay.date);
        return rawDay.stops.length > 0
            && (scope?.[role] || scope?.both || bases.all[role] || bases.all.both || null);
    };
    // Gares sans partenaire dans leur journée, qui peuvent la finir ou
    // l'ouvrir : Map catégorie → étape. Pas là où une base dit où l'on a dormi.
    const hubsOf = (rawDay, side, except = null) => {
        const found = new Map();
        if (!rawDay || baseOf(rawDay, side)) return found;
        const stops = rawDay.stops.filter(isValidStop);
        const { anchorMin } = dayAnchors(stops, { overrides, trackAnchors, photoAnchors, gpsAnchors });
        const skip = loopMembers(stops);
        if (except) skip.add(except);
        for (const [category, i] of nightHubs(stops, anchorMin, side, { skip, ranks: dayRanks(stops, overrides) })) {
            found.set(category, stops[i]);
        }
        return found;
    };
    for (const [d, rawDay] of adjusted.entries()) {
        const baseStart = baseOf(rawDay, 'start');
        const baseEnd = baseOf(rawDay, 'end');
        const nextDay = adjusted.slice(d + 1).find((other) => other.stops.length > 0);
        const nextBase = nextDay && baseOf(nextDay, 'start');
        const nextStops = nextBase ? [nextBase] : (nextDay?.stops || []);
        // Voyage de nuit, de gare à gare : la veille finit déjà à la sienne ;
        // celle d'aujourd'hui finit la journée si demain a la sienne.
        const arrival = prevStop && hubsOf(rawDay, 'start').get(prevStop.category);
        const startHub = arrival && hubsLinked(prevStop, arrival) ? arrival.key : null;
        const tomorrow = hubsOf(nextDay, 'start');
        const leaving = tomorrow.size > 0
            ? [...hubsOf(rawDay, 'end', startHub)].find(([category, stop]) => tomorrow.has(category) && hubsLinked(stop, tomorrow.get(category)))
            : null;
        const endHub = leaving ? leaving[1].key : null;
        const day = reconstructDay(rawDay, { overrides, prevEnd, baseStart, baseEnd, trackAnchors, photoAnchors, gpsAnchors, legHints, options: raw, orderMemo, nextStops, startHub, endHub });
        // Trajet depuis la journée précédente : mode choisi, ou déduit de ses
        // deux bouts (vol d'aéroport à aéroport), sinon une nuit.
        const first = day.stops[0];
        const arrivalMode = arrivalModeFor(overrides, day.date, prevStop, first,
            prevStop && first ? groundDistanceKm(point(prevStop), point(first)) : NaN);
        if (arrivalMode) day.arrivalMode = arrivalMode;
        for (const stop of day.stops) {
            stop.index = isCountedStop(stop) ? ++index : null;
            stop.infoCard = overrides?.get?.(stop.key)?.infoCard || null;
        }
        dropped += day.dropped;
        if (day.stops.length > 0) {
            const last = day.stops[day.stops.length - 1];
            prevEnd = [last.lon, last.lat];
            prevStop = last;
        }
        days.push(day);
    }
    for (const day of days) for (const stop of day.stops) if (stop.index) stop.stepTotal = index;
    return { days, stopCount: index, dropped, softMode };
}
