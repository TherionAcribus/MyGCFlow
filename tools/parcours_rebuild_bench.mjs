// Banc du pipeline `rebuild` de la page Parcours (static/js/parcours_data.js) :
// reconstruction complète à chaque geste, traces/photos/itinéraires compris.
//
// Entrée : le JSON de tools/parcours_rebuild_bench_export.py (entrées
// complètes de parcours réels, cache d'itinéraires serveur compris).
// Usage :
//   node tools/parcours_rebuild_bench.mjs inputs.json [--runs 7]
//   node tools/parcours_rebuild_bench.mjs inputs.json --dump sortie.json
//   node tools/parcours_rebuild_bench.mjs --compare avant.json apres.json
//
// Mesures, pour chaque parcours et chaque scénario (itinéraires coupés /
// cache chaud) :
// - pipeline rebuild complet (médiane de --runs répétitions) ;
// - chaque phase : reconstruction sans indices, tracés prévus, itinéraires,
//   reconstruction avec indices ;
// - dans reconstructWithEvidence : chaque passe interne de
//   reconstructParcours (sans ancres, ancres de traces, ancres de photos),
//   le rattachement des traces et des photos.
//
// Le cache d'itinéraires du scénario « cache chaud » est synthétique mais
// complet : chaque tronçon demandé a sa réponse (chemin droit, durée au pas
// du mode) — l'état courant quand les itinéraires ont été calculés.
//
// --dump sérialise les sorties canoniques du pipeline (ordre, horaires,
// rattachements, chemins) pour la preuve d'invariance ; --compare vérifie
// que deux dumps sont identiques.

import fs from 'node:fs';
import {
    reconstructParcours,
} from '../static/js/parcours_reconstruct.mjs';
import {
    locatePhotosOnTracks,
    matchStopsToTracks,
    reconstructWithEvidence,
    resolveUtcOffset,
    trackAnchors,
    trackLegPaths,
} from '../static/js/parcours_tracks.mjs';
import {
    cameraOffsets,
    matchPhotos,
    photoAnchors,
    photosByStop,
    routePhotos,
    withTrackPositions,
} from '../static/js/parcours_photos.mjs';
import { plannedEffects } from '../static/js/parcours_planned.mjs';
import {
    cacheKey,
    routeEffects,
    routeRuns,
    straightViaPaths,
} from '../static/js/parcours_routing.mjs';
import { groundDistanceKm } from '../static/js/travel_trail.mjs';

const args = process.argv.slice(2);
if (args[0] === '--compare') {
    compareDumps(args[1], args[2]);
    process.exit(0);
}
const file = args[0];
if (!file) {
    console.error('Usage : node tools/parcours_rebuild_bench.mjs inputs.json [--runs N] [--dump sortie.json]');
    process.exit(1);
}
const runs = Math.max(1, Number(args[args.indexOf('--runs') + 1]) || 7);
const dumpFile = args.includes('--dump') ? args[args.indexOf('--dump') + 1] : null;
const data = JSON.parse(fs.readFileSync(file, 'utf-8'));

const fmt = (value, digits = 2) => (Number.isFinite(value) ? value.toFixed(digits) : '—');
const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor((sorted.length - 1) / 2)];
};

// --- reconstructWithEvidence instrumenté -------------------------------------
// Copie fidèle de static/js/parcours_tracks.mjs › reconstructWithEvidence,
// avec chronométrage de chaque phase. La sortie est validée identique à
// l'originale (canonéisation) avant toute mesure.

function reconstructInstrumented(inputs, options, { legHints = null, orderMemo = null, timings } = {}) {
    const mark = (label, fn) => {
        const t0 = performance.now();
        const out = fn();
        timings[label] = (timings[label] || 0) + (performance.now() - t0);
        return out;
    };
    const photos = Array.isArray(inputs?.photos) ? inputs.photos : [];
    const tracks = Array.isArray(inputs?.tracks) ? inputs.tracks : [];
    const offsets = cameraOffsets(inputs?.cameras);
    let ordered = mark('passe1', () => reconstructParcours(inputs, { options, legHints, orderMemo }));
    const utcOffset = mark('utcOffset', () => resolveUtcOffset({ parcours: inputs?.parcours, photos, tracks, reconstructed: ordered }));
    const trackMatches = mark('matchTracks', () => matchStopsToTracks(ordered, tracks, utcOffset.minutes));
    const fromTracks = trackAnchors(trackMatches);
    timings.passe2 = timings.passe2 || 0;
    if (fromTracks.size > 0) ordered = mark('passe2', () => reconstructParcours(inputs, { options, trackAnchors: fromTracks, legHints, orderMemo }));
    const photoPositions = mark('locatePhotos', () => locatePhotosOnTracks(photos, tracks, offsets, utcOffset.minutes));
    const placed = withTrackPositions(photos, photoPositions);
    let matches = new Map();
    timings.passe3 = timings.passe3 || 0;
    if (placed.length > 0) {
        matches = mark('matchPhotos1', () => matchPhotos(ordered, placed, offsets));
        const fromPhotos = photoAnchors(ordered, placed, matches, offsets);
        if (fromPhotos.size > 0) {
            ordered = mark('passe3', () => reconstructParcours(inputs, { options, trackAnchors: fromTracks, photoAnchors: fromPhotos, legHints, orderMemo }));
            matches = mark('matchPhotos2', () => matchPhotos(ordered, placed, offsets));
        }
    }
    const byStop = mark('byStop', () => photosByStop(placed, matches, offsets));
    const byLeg = mark('routePhotos', () => routePhotos(ordered, placed, matches, offsets));
    const legPaths = mark('trackLegPaths', () => trackLegPaths(ordered, trackMatches, tracks));
    return { ordered, matches, byStop, byLeg, trackMatches, legPaths, utcOffset, photoPositions };
}

// --- Pipeline rebuild (static/js/parcours_data.js › rebuild) ------------------
// `routeCache` : Map cacheKey → { path, distanceM, durationS } ou null
// (itinéraires désactivés — pas de seconde reconstruction sauf tracés prévus).
// `useMemo` : avec la mémoire de l'ordonnancement (comportement optimisé) ou
// sans (comportement d'avant — orderMemo reste null).

function rebuildPipeline(inputs, routeCache, timings = null, useMemo = true) {
    const mark = timings ? (label, fn) => {
        const t0 = performance.now();
        const out = fn();
        timings[label] = (timings[label] || 0) + (performance.now() - t0);
        return out;
    } : (label, fn) => fn();
    const inner = {};
    // Mémoire de l'ordonnancement partagée par les deux reconstructions,
    // comme rebuild() de parcours_data.js.
    const orderMemo = useMemo ? new Map() : null;
    let result = reconstructInstrumented(inputs, null, { orderMemo, timings: inner });
    if (timings) for (const [k, v] of Object.entries(inner)) timings[`e1.${k}`] = (timings[`e1.${k}`] || 0) + v;
    const overrides = new Map((inputs?.overrides || []).map((o) => [o.key, o]));
    const planned = mark('plannedEffects', () => plannedEffects(result.ordered, inputs?.planned, overrides,
        { skip: new Set(result.legPaths.keys()) }));
    let hints = planned.hints;
    let effects = { hints: new Map(), paths: new Map(), drafts: new Map() };
    if (routeCache) {
        effects = mark('computeRuns', () => {
            const runsList = routeRuns(result.ordered, overrides,
                { skip: new Set([...result.legPaths.keys(), ...planned.paths.keys()]) });
            return routeEffects(runsList, routeCache);
        });
        hints = new Map([...effects.hints, ...planned.hints]);
    }
    if (hints.size > 0) {
        const inner2 = {};
        result = reconstructInstrumented(inputs, null, { legHints: hints, orderMemo, timings: inner2 });
        if (timings) {
            for (const [k, v] of Object.entries(inner2)) timings[`e2.${k}`] = (timings[`e2.${k}`] || 0) + v;
            timings.secondPass = (timings.secondPass || 0) + 1;
        }
    }
    const ordered = result.ordered;
    const viaPaths = mark('straightViaPaths', () => straightViaPaths(ordered, overrides,
        { skip: new Set(result.legPaths.keys()), routing: !!routeCache }));
    const legPaths = new Map([...viaPaths, ...effects.drafts, ...effects.paths, ...planned.paths, ...result.legPaths]);
    return {
        ordered,
        matches: result.matches,
        byStop: result.byStop,
        byLeg: result.byLeg,
        trackMatches: result.trackMatches,
        legPaths,
        trackLegPaths: result.legPaths,
        utcOffset: result.utcOffset,
        hints,
    };
}

// Cache synthétique complet : chaque tronçon demandé reçoit une réponse
// (chemin droit par les deux bouts, distance × détour, durée au pas du mode).
function warmCache(inputs) {
    const first = reconstructWithEvidence(inputs);
    const overrides = new Map((inputs?.overrides || []).map((o) => [o.key, o]));
    const runsList = routeRuns(first.ordered, overrides, { skip: new Set(first.legPaths.keys()) });
    const cache = new Map();
    const speed = { foot: 4.5, bike: 15, car: 50 };
    for (const run of runsList) {
        run.keys.forEach((segment, i) => {
            const a = run.waypoints[i];
            const b = run.waypoints[i + 1];
            const km = groundDistanceKm(a, b) * 1.3;
            cache.set(cacheKey(run.profile, segment), {
                path: [a, b],
                distanceM: km * 1000,
                durationS: (km / (speed[run.profile] || 4.5)) * 3600,
            });
        });
    }
    return cache;
}

// --- Sérialisation canonique (preuve d'invariance) ----------------------------
// Tout ce que le rebuild produit pour l'affichage : ordre et horaires des
// étapes, trajets, rattachements photos/traces, chemins, fuseau. Arrondis
// à la microseconde pour tenir les erreurs d'arrondi flottant hors du
// comparatif (les chemins ne comparent que structurellement : clés et
// longueurs — leur contenu est hors reconstruction).

function canon(output) {
    const r = (v) => (Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : v ?? null);
    const days = (output.ordered?.days || []).map((day) => ({
        date: day.date,
        stops: (day.stops || []).map((s) => [s.key, s.order, r(s.arrivalMin), r(s.visitMin), s.confidence, s.reason, s.index, s.returnOf || null]),
        legs: (day.legs || []).map((l) => [l.from, l.to, r(l.minutes), r(l.km), l.mode, l.forced || null, !!l.routed]),
        diagnostics: day.diagnostics,
        excluded: day.excluded || [],
    }));
    const mapEntries = (map, fn) => [...(map || new Map()).entries()]
        .map(([k, v]) => [k, fn(v)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return {
        days,
        stopCount: output.ordered?.stopCount,
        dropped: output.ordered?.dropped,
        softMode: output.ordered?.softMode,
        utcOffset: output.utcOffset,
        matches: mapEntries(output.matches, (m) => [m.key, m.source, r(m.distanceM), m.lostKey || null]),
        trackMatches: mapEntries(output.trackMatches, (m) => [m.trackId, m.segment, r(m.minutes), r(m.distanceM)]),
        byStop: mapEntries(output.byStop, (ids) => ids),
        byLeg: mapEntries(output.byLeg, (list) => list.map((p) => [p.id, r(p.minutes)])),
        legPathKeys: [...(output.legPaths || new Map()).keys()].sort(),
        trackLegPathKeys: [...(output.trackLegPaths || new Map()).keys()].sort(),
        legPathLens: mapEntries(output.legPaths, (p) => p.length),
        hints: mapEntries(output.hints, (h) => [r(h.minutes), r(h.km), h.mode]),
    };
}

function compareDumps(fileA, fileB) {
    const a = JSON.parse(fs.readFileSync(fileA, 'utf-8'));
    const b = JSON.parse(fs.readFileSync(fileB, 'utf-8'));
    let failures = 0;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
        const sa = JSON.stringify(a[key]);
        const sb = JSON.stringify(b[key]);
        if (sa === sb) {
            console.log(`  ${key} : identique`);
        } else {
            failures++;
            console.log(`  ${key} : DIFFÉRENT`);
            if (sa && sb) {
                for (let i = 0; i < Math.max(sa.length, sb.length); i++) {
                    if (sa[i] !== sb[i]) {
                        console.log(`    première divergence au caractère ${i} :`);
                        console.log(`    avant : …${sa.slice(Math.max(0, i - 120), i + 120)}…`);
                        console.log(`    après : …${sb.slice(Math.max(0, i - 120), i + 120)}…`);
                        break;
                    }
                }
            }
        }
    }
    console.log(failures === 0 ? '\nSORTIES IDENTIQUES' : `\n${failures} DIFFÉRENCE(S)`);
    process.exit(failures === 0 ? 0 : 1);
}

// --- Mesures -------------------------------------------------------------------

const dump = {};
for (const inputs of data.parcours) {
    const pid = inputs.parcours?.id;
    const name = inputs.parcours?.name || `parcours ${pid}`;
    const stops = (inputs.days || []).reduce((n, day) => n + (day.stops || []).length, 0);
    console.log(`\n## Parcours ${pid} « ${name} » — ${(inputs.days || []).length} journées, ${stops} étapes, `
        + `${(inputs.photos || []).length} photos, ${(inputs.tracks || []).length} traces, `
        + `${(inputs.planned || []).length} tracés prévus`);

    // Validité de la copie instrumentée : sortie identique à l'originale.
    const ref = reconstructWithEvidence(inputs);
    const inner = {};
    const copy = reconstructInstrumented(inputs, null, { timings: inner });
    const same = JSON.stringify(canon(ref)) === JSON.stringify(canon(copy));
    console.log(`copie instrumentée fidèle : ${same ? 'oui' : 'NON — RÉSULTATS NON FIABLES'}`);
    if (!same) process.exit(1);

    const cache = warmCache(inputs);
    console.log(`cache d'itinéraires synthétique : ${cache.size} tronçons`);

    for (const [label, routeCache] of [['itinéraires coupés', null], ['cache chaud', cache]]) {
        // Échauffement JIT, puis `--runs` rebuilds par variante, ancien (sans
        // mémo) et nouveau (avec mémo) entrelacés — mêmes conditions de JIT.
        rebuildPipeline(inputs, routeCache, null, false);
        rebuildPipeline(inputs, routeCache, null, true);
        const totals = { avant: [], apres: [] };
        const phases = {};
        let secondPasses = 0;
        for (let k = 0; k < runs; k++) {
            for (const [variante, useMemo] of [['avant', false], ['apres', true]]) {
                const timings = useMemo ? {} : null;
                const t0 = performance.now();
                rebuildPipeline(inputs, routeCache, timings, useMemo);
                totals[variante].push(performance.now() - t0);
                if (timings) {
                    for (const [key, v] of Object.entries(timings)) {
                        if (key === 'secondPass') secondPasses += v;
                        else phases[key] = (phases[key] || 0) + v;
                    }
                }
            }
        }
        console.log(`\n### Scénario « ${label} » (${runs} rebuilds, médiane)`);
        const avant = median(totals.avant);
        const apres = median(totals.apres);
        console.log(`rebuild complet : avant ${fmt(avant)} ms → après ${fmt(apres)} ms `
            + `(${apres <= avant ? '−' : '+'}${fmt(Math.abs((100 * (apres - avant)) / avant), 1)} %) — reconstruction avec indices rejouée ${secondPasses / runs}×/rebuild`);
        console.log('phases (après) :');
        const rows = Object.entries(phases).map(([k, v]) => [k, v / runs]).sort((a, b) => b[1] - a[1]);
        for (const [key, v] of rows) console.log(`  ${key.padEnd(22)} ${fmt(v)} ms`);
    }

    // Dump canonique du scénario cache chaud (le plus riche) pour la preuve
    // d'invariance avant/après optimisation.
    const output = rebuildPipeline(inputs, cache);
    dump[`parcours-${pid}`] = canon(output);
    const outputCold = rebuildPipeline(inputs, null);
    dump[`parcours-${pid}-coupes`] = canon(outputCold);
}

if (dumpFile) {
    fs.writeFileSync(dumpFile, JSON.stringify(dump, null, 1));
    console.log(`\nDump canonique → ${dumpFile}`);
}
