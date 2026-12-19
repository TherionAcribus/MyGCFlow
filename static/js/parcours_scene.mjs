// Reconstruction d'un parcours à partir de ses entrées
// (`GET /api/parcours/<id>/inputs`) : ordre et heures, traces GPS, tracés
// prévus, itinéraires déjà connus et points de passage. Partagée par la page
// Parcours (parcours_data.js, `rebuild`) et le survol 3D
// (MyGCFlow_Plan_Survol_3D.md) : les deux rejouent exactement le même
// parcours. Module pur, sans DOM ni OpenLayers.

import { reconstructWithEvidence } from './parcours_tracks.mjs';
import { plannedEffects } from './parcours_planned.mjs';
import { cacheKey, routeEffects, routeRuns, straightViaPaths } from './parcours_routing.mjs';

const emptyEffects = () => ({ hints: new Map(), paths: new Map(), drafts: new Map(), autoLines: new Map(), states: new Map(), missing: 0 });

// `routing` : { enabled, clearRunState(), computeRuns(ordered, overrides,
// skip) → effets, effects() } — l'état des itinéraires de la page Parcours
// (parcours_routing_ui.mjs), ou `createCachedRouting` hors de la page.
// Retourne { result, planned, trackLegPaths, legPaths } : `result` est celui
// de reconstructWithEvidence (ordered, matches, byStop, byLeg…), `legPaths`
// le chemin retenu de chaque trajet « from>to » — trace GPS d'abord, tracé
// prévu, itinéraire, puis ligne brisée par les points de passage.
export function reconstructParcours(inputs, { routing = null, orderMemo = new Map() } = {}) {
    // Mémoire de l'ordonnancement des journées, partagée par les deux
    // passes : les indices de durée ne changent pas l'ordre.
    let result = reconstructWithEvidence(inputs, null, { orderMemo });
    routing?.clearRunState?.();
    const overrides = new Map((inputs?.overrides || []).map((o) => [o.key, o]));
    const enabled = routing?.enabled === true;
    // Tracés prévus : après les traces GPS, avant les itinéraires — leurs
    // trajets ne sont pas routés.
    const planned = plannedEffects(result.ordered, inputs?.planned, overrides,
        { skip: new Set(result.legPaths.keys()) });
    let hints = planned.hints;
    if (enabled) {
        // Itinéraires déjà connus : leurs durées entrent dans l'horaire,
        // leurs chemins dans le tracé.
        const effects = routing.computeRuns(result.ordered, overrides,
            new Set([...result.legPaths.keys(), ...planned.paths.keys()]));
        hints = new Map([...effects.hints, ...planned.hints]);
    }
    if (hints.size > 0) result = reconstructWithEvidence(inputs, null, { legHints: hints, orderMemo });
    const trackLegPaths = result.legPaths;
    const viaPaths = straightViaPaths(result.ordered, overrides, { skip: new Set(trackLegPaths.keys()), routing: enabled });
    const effects = routing?.effects?.() || emptyEffects();
    const legPaths = new Map([...viaPaths, ...effects.drafts, ...effects.paths, ...planned.paths, ...trackLegPaths]);
    return { result, planned, trackLegPaths, legPaths };
}

// Itinéraires hors de la page Parcours : un cache rempli de l'extérieur
// (réponses de `POST /api/parcours/routes` en `cache_only`), mêmes calculs
// que la page (routeRuns / routeEffects). `runs()` : les requêtes utiles au
// dernier ordre calculé ; `receive(run, legs)` range leurs réponses.
export function createCachedRouting({ enabled = false } = {}) {
    const cache = new Map();
    let runsNow = [];
    let effectsNow = emptyEffects();
    return {
        enabled: enabled === true,
        clearRunState() {
            runsNow = [];
            effectsNow = emptyEffects();
        },
        computeRuns(ordered, overrides, skip) {
            runsNow = this.enabled ? routeRuns(ordered, overrides, { skip }) : [];
            effectsNow = routeEffects(runsNow, cache);
            return effectsNow;
        },
        effects: () => effectsNow,
        runs: () => runsNow.filter((run) => run.keys.length > 0),
        receive(run, legs) {
            (legs || []).forEach((leg, i) => {
                if (leg) cache.set(cacheKey(run.profile, run.keys[i]), leg);
            });
        },
        size: () => cache.size,
    };
}
