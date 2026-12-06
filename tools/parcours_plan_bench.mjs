// Banc du plan du parcours au repos (renderLayer de static/js/parcours_plan.mjs) :
// à chaque geste, la couche est vidée puis reconstruite — traces GPS et
// tracés prévus compris, qui peuvent porter des dizaines de milliers de
// points et ne changent qu'à l'envoi ou au retrait d'un fichier.
//
// Usage : node tools/parcours_plan_bench.mjs [--runs 30] [--points 50000]
//
// Mesures, sur un parcours synthétique réaliste (une trace de --points
// points, un tracé prévu dense, dix journées de huit étapes avec trajets
// routés) :
// - « complet » : construction de TOUTES les features + clear/addFeatures
//   de la source (le renderLayer d'avant, à chaque geste) ;
// - « cache chaud » : traces et tracés prévus repris du cache, le reste
//   reconstruit (le renderLayer optimisé) ;
// - le détail : construction des seules traces/tracés prévus, du reste,
//   et les opérations de la source.
//
// La construction est celle du module de production
// static/js/parcours_plan_features.mjs — le même code servait le renderLayer
// complet avant le cache (extraction littérale).
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Le bundle OpenLayers de l'app (global `ol`, comme dans le navigateur).
vm.runInThisContext(fs.readFileSync(path.join(HERE, '..', 'static', 'vendor', 'ol', 'ol.js'), 'utf8'), { filename: 'ol.js' });

const { buildPlannedFeatures, buildTrackFeatures } = await import('../static/js/parcours_plan_features.mjs');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? Number(args[i + 1]) : fallback;
};
const RUNS = opt('runs', 30);
const TRACK_POINTS = opt('points', 50000);

// --- Jeu synthétique ---------------------------------------------------------

// Trace serpentant ~20 km de va-et-vient (comme tools/bench_tracks_grid.mjs),
// en trois segments ; tracé prévu de 20 000 points en deux segments.
function synthInputs() {
    const t0 = Date.parse('2025-07-12T06:00:00Z') / 1000;
    const segments = [];
    const perSegment = Math.ceil(TRACK_POINTS / 3);
    for (let s = 0; s < 3; s++) {
        const points = [];
        for (let i = 0; i < perSegment; i++) {
            const n = s * perSegment + i;
            const x = (n % 500) / 500 * 0.25;
            const y = Math.floor(n / 500) * 0.004 + Math.sin(n / 40) * 0.001;
            points.push([6.0 + x, 45.9 + y, t0 + n * 10]);
        }
        segments.push(points);
    }
    const plannedSegments = [];
    for (let s = 0; s < 2; s++) {
        const points = [];
        for (let i = 0; i < 10000; i++) {
            const n = s * 10000 + i;
            points.push([6.05 + (n % 400) / 400 * 0.2, 46.0 + Math.floor(n / 400) * 0.004, 800 + Math.sin(n / 200) * 150]);
        }
        plannedSegments.push(points);
    }
    // Dix journées de huit étapes ; chaque trajet suit un chemin routé de
    // ~200 sommets (ordre de grandeur d'un itinéraire entre deux caches).
    const days = [];
    for (let d = 0; d < 10; d++) {
        const stops = [];
        for (let i = 0; i < 8; i++) {
            const n = d * 8 + i;
            stops.push({
                key: `GC${String(n).padStart(4, '0')}`,
                kind: 'find',
                type: 'Traditional Cache',
                index: n,
                lon: 6.0 + n * 0.03,
                lat: 45.95 + (n % 5) * 0.01,
            });
        }
        days.push({ date: `2025-07-${String(12 + d).padStart(2, '0')}`, stops });
    }
    return {
        tracks: [{ id: 1, name: 'trace.gpx', segments, pointCount: TRACK_POINTS }],
        planned: [{ id: 2, name: 'prevu.gpx', segments: plannedSegments, pointCount: 20000 }],
        days,
    };
}

// Chemin routé synthétique d'un trajet : ~200 sommets entre les deux étapes.
function synthLegPath(from, to) {
    const path = [];
    for (let i = 0; i <= 200; i++) {
        const f = i / 200;
        path.push([from.lon + (to.lon - from.lon) * f + Math.sin(i / 12) * 0.0008,
            from.lat + (to.lat - from.lat) * f + Math.cos(i / 15) * 0.0006]);
    }
    return path;
}

// --- Construction mesurée ----------------------------------------------------

// Rejoue la part « hors traces » de renderLayer : lignes de trajets (chemin
// connu ou droite) et points d'étapes, en suivant les mêmes boucles.
function buildRestFeatures(inputs) {
    const features = [];
    for (const day of inputs.days) {
        const coords = [];
        for (let k = 1; k < day.stops.length; k++) {
            const leg = synthLegPath(day.stops[k - 1], day.stops[k]);
            const last = coords[coords.length - 1];
            const same = last && last[0] === leg[0][0] && last[1] === leg[0][1];
            coords.push(...(same ? leg.slice(1) : leg));
        }
        features.push(new ol.Feature({
            role: 'line',
            date: day.date,
            legs: [],
            geometry: new ol.geom.LineString(coords.map((p) => ol.proj.fromLonLat([p[0], p[1]]))),
        }));
    }
    for (const day of inputs.days) {
        for (const stop of day.stops) {
            features.push(new ol.Feature({
                role: 'stop',
                key: stop.key,
                kind: stop.kind,
                type: stop.type,
                index: stop.index,
                geometry: new ol.geom.Point(ol.proj.fromLonLat([stop.lon, stop.lat])),
            }));
        }
    }
    return features;
}

function measure(label, fn, runs = RUNS) {
    // Chauffe puis mesure ; médiane des répétitions.
    fn();
    const times = [];
    for (let i = 0; i < runs; i++) {
        const t0 = performance.now();
        fn();
        times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    console.log(`${label.padEnd(44)} ${median.toFixed(2).padStart(8)} ms   (min ${times[0].toFixed(2)}, max ${times.at(-1).toFixed(2)})`);
    return median;
}

const inputs = synthInputs();
const totalPoints = inputs.tracks[0].segments.flat().length + inputs.planned[0].segments.flat().length;
console.log(`parcours synthétique : trace de ${inputs.tracks[0].segments.flat().length} points (3 segments), `
    + `tracé prévu de ${inputs.planned[0].segments.flat().length} points (2 segments), `
    + `${inputs.days.length} journées de ${inputs.days[0].stops.length} étapes — ${totalPoints} points statiques\n`);

const source = new ol.source.Vector();

// Traces + tracés prévus seuls, construction complète — mesurée sur des
// copies de surface des objets (identité nouvelle → cache manqué, comme à
// leur arrivée du serveur) : le coût évité à chaud.
const staticBuild = measure('construction traces + tracés prévus', () => {
    buildTrackFeatures({ ...inputs.tracks[0] });
    buildPlannedFeatures({ ...inputs.planned[0] });
});
// Le reste (lignes routées + étapes), reconstruit dans tous les cas.
const restBuild = measure('construction lignes + étapes', () => {
    buildRestFeatures(inputs);
});
// renderLayer « avant » : tout reconstruit à chaque geste (cache manqué
// sur copies de surface, comme aux gestes d'avant l'optimisation).
const before = measure('renderLayer complet (avant / cache froid)', () => {
    const track = { ...inputs.tracks[0] };
    const route = { ...inputs.planned[0] };
    source.clear();
    source.addFeatures([
        ...buildTrackFeatures(track),
        ...buildPlannedFeatures(route),
        ...buildRestFeatures(inputs),
    ]);
});
// renderLayer optimisé à cache chaud : traces et tracés repris, reste refait.
buildTrackFeatures(inputs.tracks[0]);
buildPlannedFeatures(inputs.planned[0]);
const after = measure('renderLayer geste courant (cache chaud)', () => {
    source.clear();
    source.addFeatures([
        ...buildTrackFeatures(inputs.tracks[0]),
        ...buildPlannedFeatures(inputs.planned[0]),
        ...buildRestFeatures(inputs),
    ]);
});

console.log(`\npart des traces/tracés dans un renderLayer complet : ${(staticBuild / before * 100).toFixed(0)} %`);
console.log(`gain à cache chaud : ${(before / after).toFixed(1)}× (${(before - after).toFixed(2)} ms évités par geste)`);
if (process.argv.includes('--check') && after > restBuild * 3) {
    console.error('inattendu : le cache chaud coûte bien plus que la reconstruction du reste');
    process.exit(1);
}
