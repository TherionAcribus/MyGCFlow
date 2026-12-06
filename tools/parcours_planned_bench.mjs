// Banc du rattachement des tracés prévus (matchPlanned de
// static/js/parcours_planned.mjs), appelé par plannedEffects à chaque
// reconstruction — donc à chaque geste sur la page Parcours.
//
// Usage : node tools/parcours_planned_bench.mjs [--runs 30]
//         node tools/parcours_planned_bench.mjs --dump sortie.json
//         node tools/parcours_planned_bench.mjs --compare avant.json apres.json
//
// Cas réaliste chargé, synthétique : trois tracés prévus de deux segments
// de 4 000 points chacun (24 000 points au total), dix journées de dix
// étapes (~100 étapes) posées près des sentiers — chaque étape est dans
// l'emprise de chaque tracé, le balayage est donc payé en plein.
//
// Mesures (médiane de --runs répétitions) :
// - « matchPlanned cache froid » : segments copiés à chaque appel (identité
//   nouvelle, comme à l'arrivée des données du serveur) — préparation et
//   grille payées en plein, une fois par version des tracés ;
// - « matchPlanned / plannedEffects cache chaud » : mêmes objets d'un appel
//   à l'autre — le cas courant, le coût payé par reconstruction (les tracés
//   ne changent qu'à l'envoi ou au retrait d'un fichier) ;
// - « prepare seul (copie) » : la préparation de tous les segments, rejouée
//   par une copie locale de `prepare` — sa part dans un appel, payée à
//   chaque reconstruction avant la mise en cache.
//
// Chiffres de référence (avant optimisation, même harnais) : ~15-18 ms par
// appel, chaud comme froid — il n'y avait ni cache ni index ; après :
// ~1 ms à chaud.
//
// --dump sérialise la sortie canonique de matchPlanned (rattachements,
// longueurs, chemins, distances de raccord) pour la preuve d'invariance ;
// --compare vérifie que deux dumps sont identiques.

import fs from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === '--compare') {
    const a = JSON.parse(fs.readFileSync(args[1], 'utf-8'));
    const b = JSON.parse(fs.readFileSync(args[2], 'utf-8'));
    const sa = JSON.stringify(a);
    const sb = JSON.stringify(b);
    if (sa === sb) {
        console.log('identiques');
        process.exit(0);
    }
    console.error('DIFFÉRENCE entre les deux dumps');
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) console.error(`  entrée ${k} diffère`);
    }
    process.exit(1);
}

const { matchPlanned, plannedEffects } = await import('../static/js/parcours_planned.mjs');

const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? Number(args[i + 1]) : fallback;
};
const RUNS = opt('runs', 30);
const dumpFile = args.includes('--dump') ? args[args.indexOf('--dump') + 1] : null;

// --- Jeu synthétique ---------------------------------------------------------

const KM_E = 1 / (111.195 * Math.cos(45 * Math.PI / 180));  // 1 km est, en degrés
const KM_N = 1 / 111.195;                                   // 1 km nord, en degrés

// Sentier serpentant d'ouest en est sur ~18 km, en `count` points, avec
// altitude — la même forme pour les trois tracés, décalée au nord.
function trail(count, northShiftKm, eastShiftKm = 0) {
    const points = [];
    for (let i = 0; i < count; i++) {
        const f = i / (count - 1);
        const east = eastShiftKm + f * 18;
        const north = northShiftKm + Math.sin(f * 24) * 0.6 + Math.sin(f * 90) * 0.15;
        points.push([5 + east * KM_E, 45 + north * KM_N, 600 + Math.sin(f * 30) * 120 + f * 200]);
    }
    return points;
}

function synthInputs() {
    const planned = [];
    for (let r = 0; r < 3; r++) {
        const full = trail(8000, r * 0.9, r * 0.3);
        planned.push({
            id: r + 1,
            name: `trace-${r}.gpx`,
            segments: [full.slice(0, 4000), full.slice(4000)],
            pointCount: 8000,
        });
    }
    // Dix journées de dix étapes : le long des sentiers, à ~80 m au nord —
    // dans le rayon de rattachement, pour que le matching produise des
    // trajets (la charge est celle d'un vrai parcours qui suit ses tracés).
    const days = [];
    for (let d = 0; d < 10; d++) {
        const stops = [];
        for (let i = 0; i < 10; i++) {
            const n = d * 10 + i;
            const east = 0.4 + (n % 50) * 0.36;
            const north = 0.45 + Math.sin((east / 18) * 24) * 0.6 + Math.sin((east / 18) * 90) * 0.15 + 0.08;
            stops.push({
                key: `GC${String(n).padStart(4, '0')}`,
                kind: 'find',
                type: 'Traditional Cache',
                index: n,
                lon: 5 + east * KM_E,
                lat: 45 + north * KM_N,
            });
        }
        days.push({ date: `2025-07-${String(12 + d).padStart(2, '0')}`, stops });
    }
    return { reconstructed: { days }, planned };
}

// Copie locale de `prepare` (static/js/parcours_planned.mjs) — mesure de la
// part de la préparation dans un appel, telle qu'elle y est payée à chaque
// reconstruction avant la mise en cache.
const EARTH_KM = 6371.0088;
const DEG = Math.PI / 180;
function prepareCopy(points) {
    const lat0 = points[0][1] * DEG;
    const k = Math.cos(lat0);
    const xy = points.map((p) => [(p[0] - points[0][0]) * DEG * EARTH_KM * k, (p[1] - points[0][1]) * DEG * EARTH_KM]);
    const cum = [0];
    for (let i = 1; i < points.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    }
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const p of points) {
        minLon = Math.min(minLon, p[0]);
        maxLon = Math.max(maxLon, p[0]);
        minLat = Math.min(minLat, p[1]);
        maxLat = Math.max(maxLat, p[1]);
    }
    return {
        points, xy, cum, bbox: [minLon, minLat, maxLon, maxLat],
        toXY: (p) => [(p[0] - points[0][0]) * DEG * EARTH_KM * k, (p[1] - points[0][1]) * DEG * EARTH_KM],
    };
}

function measure(label, fn, runs = RUNS) {
    fn();
    const times = [];
    for (let i = 0; i < runs; i++) {
        const t0 = performance.now();
        fn();
        times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const med = times[Math.floor(times.length / 2)];
    console.log(`${label.padEnd(44)} ${med.toFixed(2).padStart(8)} ms   (min ${times[0].toFixed(2)}, max ${times.at(-1).toFixed(2)})`);
    return med;
}

// Sortie canonique de matchPlanned : clés triées, valeurs arrondies au
// millionième — assez fin pour la géométrie, insensible aux zéros flottants.
function canonical(matches) {
    const round = (v) => (v === null ? null : Math.round(v * 1e6) / 1e6);
    const out = {};
    for (const key of [...matches.keys()].sort()) {
        const m = matches.get(key);
        out[key] = {
            plannedId: m.plannedId,
            name: m.name,
            km: round(m.km),
            ascentM: round(m.ascentM),
            snapKm: m.snapKm.map(round),
            path: m.path.map((p) => [round(p[0]), round(p[1])]),
        };
    }
    return out;
}

const inputs = synthInputs();
const totalPoints = inputs.planned.reduce((n, r) => n + r.segments.flat().length, 0);
const totalStops = inputs.reconstructed.days.reduce((n, d) => n + d.stops.length, 0);
console.log(`cas synthétique : ${inputs.planned.length} tracés prévus de ${totalPoints} points au total `
    + `(6 segments), ${inputs.reconstructed.days.length} journées de 10 étapes (${totalStops} étapes)\n`);

const prepareCost = measure('prepare seul (copie, 6 segments)', () => {
    for (const route of inputs.planned) for (const segment of route.segments) prepareCopy(segment);
});

// Cache froid : segments copiés à chaque appel (identité nouvelle, comme à
// l'arrivée des données du serveur) — préparation et grille payées en plein.
const cold = measure('matchPlanned cache froid (données re-lues)', () => {
    const fresh = inputs.planned.map((r) => ({ ...r, segments: r.segments.map((s) => s.map((p) => [...p])) }));
    matchPlanned(inputs.reconstructed, fresh);
});

// Cache chaud : mêmes objets d'un appel à l'autre — le cas courant, les
// tracés ne changeant qu'à l'envoi ou au retrait d'un fichier.
const total = measure('matchPlanned cache chaud (geste courant)', () => {
    matchPlanned(inputs.reconstructed, inputs.planned);
});

const effects = measure('plannedEffects cache chaud (un appel)', () => {
    plannedEffects(inputs.reconstructed, inputs.planned);
});

const matches = matchPlanned(inputs.reconstructed, inputs.planned);
console.log(`\n${matches.size} trajets rattachés sur ${totalStops - inputs.reconstructed.days.length} possibles`);
console.log(`coût one-shot de la préparation (payé une fois par version des tracés) : ${prepareCost.toFixed(2)} ms`);

if (dumpFile) {
    fs.writeFileSync(dumpFile, JSON.stringify(canonical(matches), null, 1));
    console.log(`dump écrit : ${dumpFile}`);
}
