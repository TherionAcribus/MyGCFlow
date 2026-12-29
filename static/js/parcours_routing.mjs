// Itinéraires réels d'un parcours (MyGCFlow_Plan_Parcours.md, § 10 ; lot 6) :
// quel mode pour chaque trajet, quelles requêtes envoyer, et ce que les
// itinéraires calculés changent (durées, chemins).
//
// Les itinéraires sont calculés par le serveur (parcours_routing.py,
// POST /api/parcours/routes), un appel par SUITE de trajets consécutifs de
// même profil dans une journée : une journée coûte une poignée d'appels.
//
// Mode d'un trajet : celui imposé pour ce segment (`forcedLegMode`, clé
// d'ajustement `leg:<départ>><arrivée>`), sinon celui que la reconstruction a
// déduit de ses deux bouts (`leg.hub`, de gare à gare…), sinon le mode doux du parcours
// (à pied jusqu'à walkMaxKm, 1,5 km ; à vélo jusqu'à bikeMaxKm dans un
// parcours à vélo), en voiture jusqu'à STRAIGHT_BEYOND_KM, en ligne droite
// au-delà (avion, ferry : pas d'itinéraire) — `legModeFor` de
// parcours_reconstruct.mjs.
// La nuit n'est jamais routée (d'une journée à l'autre), ni un trajet qui
// suit déjà une trace GPS (prioritaire).
//
// Aucune dépendance au DOM ni à OpenLayers : testé sous Node
// (tests/js/parcours_routing.test.mjs).

import { groundDistanceKm } from './travel_trail.mjs';
import {
    LEG_MODES,
    RECONSTRUCT_DEFAULTS,
    STRAIGHT_BEYOND_KM,
    forcedLegMode,
    legModeFor,
    legOverrideKey,
} from './parcours_reconstruct.mjs';

export { LEG_MODES, STRAIGHT_BEYOND_KM, legModeFor };
export const ROUTE_PROFILES = Object.freeze({ walk: 'foot', bike: 'bike', car: 'car' });
// openrouteservice : 50 points au plus par itinéraire.
export const MAX_RUN_WAYPOINTS = 50;

export function legKey(fromKey, toKey) {
    return `${fromKey}>${toKey}`;
}

// Points de passage du trajet `fromKey` → `toKey` ([[lon, lat, link?], …],
// dans l'ordre du trajet), ou null. Posés sur l'ajustement du segment
// (`leg:<départ>><arrivée>`, champ `via`) : si un réordonnancement brise le
// segment, parcours_leg_split.mjs les répartit sur les trajets de
// remplacement, comme le mode imposé.
export function legVia(overrides, fromKey, toKey) {
    const via = overrides?.get?.(legOverrideKey(fromKey, toKey))?.via;
    return Array.isArray(via) && via.length > 0 ? via : null;
}

// Liaison d'un point de passage aux tronçons qui le touchent : `line`
// (imposée : ligne droite — sentier inconnu des services), `route`
// (imposée : par les chemins du service), `auto` (défaut : par les
// chemins, sauf si le service rattache le point à plus de VIA_SNAP_KM de
// lui — il ne connaît pas de chemin à cet endroit).
export const VIA_LINKS = Object.freeze(['line', 'route']);
export function viaLink(point) {
    return VIA_LINKS.includes(point?.[2]) ? point[2] : 'auto';
}

// Écart au-delà duquel un point de passage rattaché par le service est
// jugé hors de ses chemins : le service l'a ramené sur une route ou un
// chemin voisin, le trajet aurait ignoré le sentier voulu.
export const VIA_SNAP_KM = 0.05;

// Points de contrôle d'un trajet : départ, points de passage, arrivée
// ([lon, lat], liaison retirée).
export function legControlPoints(a, b, via) {
    return [[a.lon, a.lat], ...(via || []).map((p) => [p[0], p[1]]), [b.lon, b.lat]];
}

const fmtPoint = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;

// Clé de requête/cache d'un trajet ou d'un tronçon : ses deux bouts y
// entrent — déplacer une étape ou un point de passage redemande les tronçons
// touchés, et le cache de la page ne sert jamais un chemin périmé.
export function partKey(key, p, q) {
    return `${key}@${fmtPoint(p)}>${fmtPoint(q)}`;
}

// Mode du trajet `stops[i - 1]` → `stops[i]` d'une journée reconstruite, avant
// tout itinéraire.
function dayLegMode(day, i, km, overrides, opts) {
    const forced = forcedLegMode(overrides, day.stops[i - 1].key, day.stops[i].key);
    return legModeFor(km, forced ?? day.legs?.[i - 1]?.hub ?? null, opts);
}

// Requêtes à envoyer : [{ profile, keys, waypoints, legs, lines }], une par
// suite de trajets consécutifs de même profil dans une journée. `keys[i]`
// est la clé `partKey` (« from>to@lon,lat>lon,lat ») du trajet ou tronçon
// entre waypoints[i] et waypoints[i + 1] ;
// `legs[i]` dit de quel trajet il est le tronçon ({ key, part, parts, ends
// } — `ends` : liaison de ses deux bouts, `stop` pour une étape). Les
// tronçons en ligne droite imposée (point `line`) ne sont pas demandés :
// `lines` ({ key, part, parts, a, b }), rattachés à la suite où ils
// tombent — une suite peut n'avoir qu'eux (`keys` vide). `overrides` : Map
// clé d'ajustement → ajustements ; `skip` : trajets à ne pas router (déjà
// sur une trace). Le mode doux est celui de la reconstruction
// (`reconstructed.softMode`).
export function routeRuns(reconstructed, overrides = new Map(), { skip = new Set(), opts = RECONSTRUCT_DEFAULTS } = {}) {
    if (reconstructed?.softMode) opts = { ...opts, softMode: reconstructed.softMode };
    const runs = [];
    for (const day of reconstructed?.days || []) {
        let run = null;
        let holder = null;       // suite qui porte les dernières lignes droites
        for (let i = 1; i < day.stops.length; i++) {
            const a = day.stops[i - 1];
            const b = day.stops[i];
            const key = legKey(a.key, b.key);
            const km = groundDistanceKm([a.lon, a.lat], [b.lon, b.lat]);
            const mode = dayLegMode(day, i, km, overrides, opts);
            const profile = ROUTE_PROFILES[mode];
            const via = legVia(overrides, a.key, b.key);
            // Deux étapes au même endroit : rien à router (sauf détour posé).
            if (!profile || skip.has(key) || (km < 0.005 && !via)) {
                run = null;
                holder = null;
                continue;
            }
            const points = legControlPoints(a, b, via);
            const links = ['stop', ...(via || []).map(viaLink), 'stop'];
            const parts = points.length - 1;
            for (let j = 0; j < parts; j++) {
                const ends = [links[j], links[j + 1]];
                if (ends.includes('line')) {
                    // Ligne droite imposée : rien à demander, et la suite
                    // reprend après ce tronçon. Les lignes consécutives
                    // restent dans la même suite.
                    holder = run && run.profile === profile ? run
                        : holder && holder.profile === profile ? holder : null;
                    if (!holder) {
                        holder = { profile, keys: [], legs: [], waypoints: [], lines: [] };
                        runs.push(holder);
                    }
                    holder.lines.push({ key, part: j, parts, a: points[j], b: points[j + 1] });
                    run = null;
                    continue;
                }
                holder = null;
                const segment = partKey(key, points[j], points[j + 1]);
                const leg = { key, part: j, parts, ends };
                if (run && run.profile === profile && run.keys.length < MAX_RUN_WAYPOINTS - 1) {
                    run.keys.push(segment);
                    run.legs.push(leg);
                    run.waypoints.push(points[j + 1]);
                } else {
                    run = { profile, keys: [segment], legs: [leg], waypoints: [points[j], points[j + 1]], lines: [] };
                    runs.push(run);
                }
            }
        }
    }
    return runs;
}

// Suites `runs` restreintes aux tronçons routables du trajet `key` — la
// requête ciblée de « Recalculer ce trajet ». Un trajet à beaucoup de points
// de passage, ou coupé par un tronçon en ligne droite imposée, peut couvrir
// plusieurs suites : chacune est retournée avec les seuls waypoints de ce
// trajet (les lignes droites imposées, qui ne se demandent jamais, sont
// seulement recopiées pour mémoire).
export function runsForLeg(runs, key) {
    const out = [];
    for (const run of runs || []) {
        const indexes = [];
        run.keys.forEach((segment, i) => {
            const owner = run.legs?.[i]?.key || segment.split('@')[0];
            if (owner === key) indexes.push(i);
        });
        if (indexes.length === 0) continue;
        const first = indexes[0];
        const last = indexes[indexes.length - 1];
        out.push({
            ...run,
            keys: run.keys.slice(first, last + 1),
            legs: (run.legs || []).slice(first, last + 1),
            waypoints: run.waypoints.slice(first, last + 2),
            lines: (run.lines || []).filter((line) => line.key === key),
        });
    }
    return out;
}

// Trajets à points de passage qui ne sont pas routés — ligne droite
// (imposée, ou au-delà de 300 km), ou tous quand les itinéraires sont
// désactivés (`routing: false`) : chemin en ligne brisée par leurs points.
// Map « from>to » → [[lon, lat]]. Pas de durée : l'estimation reste celle
// du trajet (comme une trace GPS, le chemin ne change que le tracé).
export function straightViaPaths(reconstructed, overrides = new Map(), { skip = new Set(), routing = true, opts = RECONSTRUCT_DEFAULTS } = {}) {
    if (reconstructed?.softMode) opts = { ...opts, softMode: reconstructed.softMode };
    const paths = new Map();
    for (const day of reconstructed?.days || []) {
        for (let i = 1; i < day.stops.length; i++) {
            const a = day.stops[i - 1];
            const b = day.stops[i];
            const key = legKey(a.key, b.key);
            const via = legVia(overrides, a.key, b.key);
            if (!via || skip.has(key)) continue;
            if (routing) {
                const km = groundDistanceKm([a.lon, a.lat], [b.lon, b.lat]);
                if (ROUTE_PROFILES[dayLegMode(day, i, km, overrides, opts)]) continue;
            }
            paths.set(key, legControlPoints(a, b, via));
        }
    }
    return paths;
}

// Clé de cache côté page : un même trajet peut être demandé à pied puis en
// voiture.
export function cacheKey(profile, key) {
    return `${profile}|${key}`;
}

const MODE_OF_PROFILE = Object.freeze({ foot: 'walk', bike: 'bike', car: 'car' });

// Écart en deçà duquel un bout d'itinéraire est considéré sur l'étape
// (arrondis du fournisseur) : pas de raccord.
export const ANCHOR_MIN_KM = 0.003;

// Chemin `path` raccordé à ses deux étapes `a` et `b` ([lon, lat]) : le
// fournisseur rattache chaque étape au chemin le plus proche, et son
// itinéraire commence et finit SUR ce chemin. Une cache à 150 m d'un
// sentier laissait le trait passer à côté de sa pastille, et deux trajets
// consécutifs rattachés à deux chemins différents « sautaient » de l'un à
// l'autre. Le raccord est le bout hors sentier — en ligne droite, comme on
// quitte le chemin pour aller à la cache. Retourne { path, offKm }.
export function anchorPath(path, a, b) {
    let offKm = 0;
    const out = path.slice();
    const head = groundDistanceKm(a, out[0]);
    if (head >= ANCHOR_MIN_KM) {
        out.unshift([a[0], a[1]]);
        offKm += head;
    }
    const tail = groundDistanceKm(out[out.length - 1], b);
    if (tail >= ANCHOR_MIN_KM) {
        out.push([b[0], b[1]]);
        offKm += tail;
    }
    return { path: out, offKm };
}

// Ce que les itinéraires calculés apportent aux trajets demandés :
// { hints: Map « from>to » → { minutes, km, mode }, paths: Map « from>to » →
// [[lon, lat]], drafts, autoLines, states: Map « from>to » →
// 'ready' / 'no-route' / 'pending', missing: nombre de trajets pas encore
// calculés }. `cache` : Map cacheKey → réponse du serveur pour ce trajet ou
// tronçon ({ path, distanceM, durationS } ; path null : pas de route,
// ligne droite). Les chemins sont raccordés à leurs étapes (`anchorPath`) ;
// les bouts hors sentier s'ajoutent à la distance et se font à pied
// (walkKmh), quel que soit le mode — en voiture, c'est la marche de la
// route à la cache.
//
// Trajet à points de passage : ses tronçons sont recollés dans l'ordre.
// Passe en ligne droite (au pas du mode) un tronçon sans route, celui
// d'un point `line`, et celui d'un point `auto` que le service a rattaché
// à plus de VIA_SNAP_KM de lui — il ne connaît pas de chemin là : sans
// cela, le trajet repartait par la route en laissant le point à l'écart
// (`autoLines` : « from>to » → rangs des points concernés). Seuls les deux
// bouts du trajet sont raccordés aux étapes — un point relié par les
// chemins est un repère pour le calcul, pas un lieu où aller. Tant qu'un
// tronçon manque, `drafts` donne la ligne brisée par ses points : le geste
// se voit tout de suite sur le plan.
export function routeEffects(runs, cache, opts = RECONSTRUCT_DEFAULTS) {
    const hints = new Map();
    const paths = new Map();
    const drafts = new Map();
    const autoLines = new Map();
    const states = new Map();
    const legs = new Map();      // « from>to » → { mode, parts: [{ cached?, line?, ends?, a, b }] }
    const entryOf = (key, parts, mode) => {
        let entry = legs.get(key);
        if (!entry) {
            entry = { mode, parts: new Array(parts) };
            legs.set(key, entry);
        }
        return entry;
    };
    for (const run of runs) {
        const mode = MODE_OF_PROFILE[run.profile];
        run.keys.forEach((segment, i) => {
            const of = run.legs?.[i] || { key: segment.split('@')[0], part: 0, parts: 1, ends: ['stop', 'stop'] };
            entryOf(of.key, of.parts, mode).parts[of.part] = {
                cached: cache.get(cacheKey(run.profile, segment)),
                ends: of.ends || ['stop', 'stop'],
                a: run.waypoints[i],
                b: run.waypoints[i + 1],
            };
        });
        for (const line of run.lines || []) {
            entryOf(line.key, line.parts, mode).parts[line.part] = { line: true, a: line.a, b: line.b };
        }
    }
    let missing = 0;
    const speed = { walk: opts.walkKmh, bike: opts.bikeKmh, car: opts.carKmh };
    const brokenLine = (parts) => [parts[0].a, ...parts.map((part) => part.b)];
    for (const [key, { mode, parts }] of legs) {
        // Un trajet entièrement en ligne droite imposée (points `line`) n'a
        // pas d'état de routage : ce n'est ni une erreur ni un calcul à faire.
        const hasRoutablePart = parts.some((part) => !part.line);
        if (parts.some((part) => !part.line && part.cached === undefined)) {
            missing++;
            if (hasRoutablePart) states.set(key, 'pending');
            if (parts.length > 1) drafts.set(key, brokenLine(parts));
            continue;
        }
        let coords = [];
        let km = 0;
        let minutes = 0;
        let routed = false;
        const offRoad = new Set();
        parts.forEach((part, j) => {
            const { cached, a, b } = part;
            let segment = null;
            if (!part.line && cached?.path?.length >= 2 && Number.isFinite(cached.durationS)) {
                // Point `auto` rattaché loin de lui : le service ne connaît
                // pas de chemin à cet endroit.
                const [endA, endB] = part.ends;
                const farA = endA === 'auto' && groundDistanceKm(a, cached.path[0]) > VIA_SNAP_KM;
                const farB = endB === 'auto' && groundDistanceKm(b, cached.path[cached.path.length - 1]) > VIA_SNAP_KM;
                if (farA) offRoad.add(j - 1);
                if (farB) offRoad.add(j);
                if (!farA && !farB) {
                    segment = cached.path;
                    km += (cached.distanceM || 0) / 1000;
                    minutes += cached.durationS / 60;
                    routed = true;
                }
            }
            if (!segment) {
                // Pas de route (un trajet simple garde alors l'estimation,
                // sans effet) ; le tronçon d'un trajet à points de passage
                // passe en ligne droite.
                if (parts.length === 1) return;
                segment = [a, b];
                const straight = groundDistanceKm(a, b);
                km += straight;
                minutes += (straight / (speed[mode] || opts.walkKmh)) * 60;
            }
            const last = coords[coords.length - 1];
            const joined = last && last[0] === segment[0][0] && last[1] === segment[0][1];
            coords = coords.concat(joined ? segment.slice(1) : segment);
        });
        if (offRoad.size) autoLines.set(key, [...offRoad].sort((x, y) => x - y));
        // Verdict du fournisseur, distinct de la ligne droite choisie :
        // aucun tronçon routable n'a produit de chemin utilisable.
        if (hasRoutablePart) states.set(key, routed ? 'ready' : 'no-route');
        // Trajet simple sans route : l'estimation reste.
        if (parts.length === 1 && !routed) continue;
        // Trajet à points de passage tout en lignes droites : la ligne
        // brisée, au pas du mode (le tracé voulu par l'utilisateur).
        const { path, offKm } = routed
            ? anchorPath(coords, parts[0].a, parts[parts.length - 1].b)
            : { path: coords, offKm: 0 };
        hints.set(key, {
            minutes: minutes + (mode === 'car' ? opts.parkMin : 0) + (offKm / opts.walkKmh) * 60,
            km: km + offKm,
            mode,
            // Bouts hors chemin raccordés aux deux étapes (comptés dans la
            // distance et la durée, à pied quel que soit le mode) : la
            // ligne du trajet les affiche au-delà d'un seuil.
            offKm,
        });
        paths.set(key, path);
    }
    return { hints, paths, drafts, autoLines, states, missing };
}

// Requêtes encore utiles : les suites dont au moins un trajet manque (une
// suite sans tronçon à demander — lignes droites imposées seules — n'en est
// jamais une).
export function pendingRuns(runs, cache) {
    return runs.filter((run) => run.keys.some((key) => !cache.has(cacheKey(run.profile, key))));
}
