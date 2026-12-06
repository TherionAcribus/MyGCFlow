// Itinéraires réels d'un parcours (MyGCFlow_Plan_Parcours.md, § 10 ; lot 6) :
// quel mode pour chaque trajet, quelles requêtes envoyer, et ce que les
// itinéraires calculés changent (durées, chemins).
//
// Les itinéraires sont calculés par le serveur (parcours_routing.py,
// POST /api/parcours/routes), un appel par SUITE de trajets consécutifs de
// même profil dans une journée : une journée coûte une poignée d'appels.
//
// Mode d'un trajet : celui imposé pour ce segment (`forcedLegMode`, clé
// d'ajustement `leg:<départ>><arrivée>`), sinon le mode doux du parcours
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
} from './parcours_reconstruct.mjs';

export { LEG_MODES, STRAIGHT_BEYOND_KM, legModeFor };
export const ROUTE_PROFILES = Object.freeze({ walk: 'foot', bike: 'bike', car: 'car' });
// openrouteservice : 50 points au plus par itinéraire.
export const MAX_RUN_WAYPOINTS = 50;

export function legKey(fromKey, toKey) {
    return `${fromKey}>${toKey}`;
}

// Requêtes à envoyer : [{ profile, keys: [« from>to »], waypoints: [[lon,
// lat]] }], une par suite de trajets consécutifs de même profil dans une
// journée. `overrides` : Map clé d'ajustement → ajustements ; `skip` :
// trajets à ne pas router (déjà sur une trace). Le mode doux est celui de
// la reconstruction (`reconstructed.softMode`).
export function routeRuns(reconstructed, overrides = new Map(), { skip = new Set(), opts = RECONSTRUCT_DEFAULTS } = {}) {
    if (reconstructed?.softMode) opts = { ...opts, softMode: reconstructed.softMode };
    const runs = [];
    for (const day of reconstructed?.days || []) {
        let run = null;
        for (let i = 1; i < day.stops.length; i++) {
            const a = day.stops[i - 1];
            const b = day.stops[i];
            const key = legKey(a.key, b.key);
            const km = groundDistanceKm([a.lon, a.lat], [b.lon, b.lat]);
            const mode = legModeFor(km, forcedLegMode(overrides, a.key, b.key), opts);
            const profile = ROUTE_PROFILES[mode];
            // Deux étapes au même endroit : rien à router.
            if (!profile || skip.has(key) || km < 0.005) {
                run = null;
                continue;
            }
            if (run && run.profile === profile && run.keys.length < MAX_RUN_WAYPOINTS - 1) {
                run.keys.push(key);
                run.waypoints.push([b.lon, b.lat]);
            } else {
                run = { profile, keys: [key], waypoints: [[a.lon, a.lat], [b.lon, b.lat]] };
                runs.push(run);
            }
        }
    }
    return runs;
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
// [[lon, lat]], missing: nombre de trajets pas encore calculés }. `cache` :
// Map cacheKey → réponse du serveur pour ce trajet ({ path, distanceM,
// durationS } ; path null : pas de route, ligne droite). Les chemins sont
// raccordés à leurs étapes (`anchorPath`) ; les bouts hors sentier
// s'ajoutent à la distance et se font à pied (walkKmh), quel que soit le
// mode — en voiture, c'est la marche de la route à la cache.
export function routeEffects(runs, cache, opts = RECONSTRUCT_DEFAULTS) {
    const hints = new Map();
    const paths = new Map();
    let missing = 0;
    for (const run of runs) {
        const mode = MODE_OF_PROFILE[run.profile];
        run.keys.forEach((key, i) => {
            const leg = cache.get(cacheKey(run.profile, key));
            if (leg === undefined) {
                missing++;
                return;
            }
            if (!leg?.path || leg.path.length < 2 || !Number.isFinite(leg.durationS)) return;
            const { path, offKm } = anchorPath(leg.path, run.waypoints[i], run.waypoints[i + 1]);
            hints.set(key, {
                minutes: leg.durationS / 60 + (mode === 'car' ? opts.parkMin : 0) + (offKm / opts.walkKmh) * 60,
                km: (leg.distanceM || 0) / 1000 + offKm,
                mode,
            });
            paths.set(key, path);
        });
    }
    return { hints, paths, missing };
}

// Requêtes encore utiles : les suites dont au moins un trajet manque.
export function pendingRuns(runs, cache) {
    return runs.filter((run) => run.keys.some((key) => !cache.has(cacheKey(run.profile, key))));
}
