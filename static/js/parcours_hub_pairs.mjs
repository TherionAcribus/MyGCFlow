// Paires de gares, de ports ou d'aéroports dans l'ordre automatique d'une
// journée d'un parcours : le départ et l'arrivée d'un même voyage se
// suivent. Rien d'autre ne le dit à l'ordonnancement — une gare posée en
// ville, au milieu des caches, se logeait entre deux d'entre elles, et le
// train n'était plus déduit (`hubLegMode`, parcours_modes.mjs).
//
// Module pur, testé sous Node (tests/js/parcours_hub_pairs.test.mjs).
import { HUB_MODES, hubLegMode } from './parcours_modes.mjs';
import { groundDistanceKm } from './travel_trail.mjs';

const EPS = 1e-9;
const at = (stop) => [stop.lon, stop.lat];

// Deux lieux entre lesquels un voyage se déduit.
export function hubsLinked(a, b) {
    return hubLegMode(a, b, groundDistanceKm(at(a), at(b))) !== null;
}

// Paires d'une journée : [[i, j], …], indices dans `stops`, dans l'ordre du
// voyage quand les deux heures sont connues. `anchorMin[i]` : heure sûre ou
// null ; `skip` : clés déjà tenues par une boucle de parking déclarée.
//
// Seulement ce qui est clair : les lieux à l'heure s'associent dans l'ordre
// (aller le matin, retour le soir), si aucune étape à l'heure sûre ne tombe
// entre les deux ; puis les deux derniers restants, s'il en reste deux. À
// trois ou plus sans heure, rien ne dit qui va avec qui.
export function hubPairs(stops, anchorMin, { skip = new Set() } = {}) {
    const pairs = [];
    const timed = (i) => Number.isFinite(anchorMin[i]);
    const linked = (i, j) => hubsLinked(stops[i], stops[j]);
    const interrupted = (i, j) => stops.some((_, k) => timed(k) && anchorMin[k] > anchorMin[i] && anchorMin[k] < anchorMin[j]);
    for (const category of Object.keys(HUB_MODES)) {
        const members = [];
        stops.forEach((stop, i) => { if (stop.category === category && !skip.has(stop.key)) members.push(i); });
        if (members.length < 2) continue;
        const byTime = members.filter(timed).sort((a, b) => anchorMin[a] - anchorMin[b] || a - b);
        const left = new Set(members);
        for (let k = 0; k + 1 < byTime.length; k++) {
            const [i, j] = [byTime[k], byTime[k + 1]];
            if (!linked(i, j) || interrupted(i, j)) continue;
            pairs.push([i, j]);
            left.delete(i);
            left.delete(j);
            k++;
        }
        if (left.size !== 2) continue;
        const [i, j] = [...left];
        // Deux heures connues : déjà jugées ci-dessus.
        if (!(timed(i) && timed(j)) && linked(i, j)) pairs.push([i, j]);
    }
    return pairs;
}

// --- D'une journée à l'autre --------------------------------------------------------
//
// Une gare sans partenaire dans sa journée peut en avoir un le lendemain : le
// voyage du soir ou de la nuit. L'une finit alors sa journée, l'autre ouvre
// la sienne (reconstructParcours).

// Un lieu à l'heure, dans une journée où d'autres étapes n'en ont pas : on ne
// part pas pour la nuit avant midi, on n'arrive pas de la nuit après 18 h.
const LEAVE_FROM_MIN = 12 * 60;
const ARRIVE_UNTIL_MIN = 18 * 60;

// Lieux qui peuvent finir (`side` 'end') ou ouvrir ('start') la journée :
// Map catégorie → indice dans `stops`. Écartés : ceux d'une paire de la
// journée ou d'une boucle déclarée (`skip`), ceux qu'une heure sûre place
// ailleurs, et ceux que l'utilisateur a classés ailleurs (`ranks[i]` ou
// null). Plusieurs possibles au même endroit (arrivée le matin, départ le
// soir) : selon l'heure, sinon l'ordre des lieux ; en des endroits
// différents, rien ne dit lequel.
export function nightHubs(stops, anchorMin, side, { skip = new Set(), ranks = [] } = {}) {
    const out = new Map();
    if (!stops.some((stop) => Object.hasOwn(HUB_MODES, stop.category || ''))) return out;
    const end = side === 'end';
    const beyond = (a, b) => (end ? a > b : a < b);
    const paired = new Set(hubPairs(stops, anchorMin, { skip }).flat());
    const allowed = (i) => {
        const time = anchorMin[i];
        if (Number.isFinite(time)) {
            if (anchorMin.some((other) => Number.isFinite(other) && beyond(other, time))) return false;
            const loose = stops.some((_, k) => k !== i && !Number.isFinite(anchorMin[k]));
            if (loose && (end ? time < LEAVE_FROM_MIN : time > ARRIVE_UNTIL_MIN)) return false;
        }
        const rank = ranks[i];
        return !Number.isFinite(rank) || !ranks.some((other) => Number.isFinite(other) && beyond(other, rank));
    };
    for (const category of Object.keys(HUB_MODES)) {
        const found = [];
        stops.forEach((stop, i) => {
            if (stop.category === category && !skip.has(stop.key) && !paired.has(i) && allowed(i)) found.push(i);
        });
        if (found.length === 0 || found.some((i) => found.some((j) => i !== j && hubsLinked(stops[i], stops[j])))) continue;
        const time = (i) => (Number.isFinite(anchorMin[i]) ? anchorMin[i] : 12 * 60);
        found.sort((a, b) => time(a) - time(b) || a - b);
        out.set(category, end ? found[found.length - 1] : found[0]);
    }
    return out;
}

// `a` et `b` forment une paire : aucune étape ne s'insère entre elles.
export function isHubPair(pairs, a, b) {
    return pairs.some(([i, j]) => (i === a && j === b) || (i === b && j === a));
}

// Réunit et place les paires de `path` (indices dans `stops`), sans toucher à
// l'ordre des autres étapes. Une paire est posée d'un bloc, là où elle coûte
// le moins (`cost(km)`, le voyage lui-même ne compte pas) :
// - entre les étapes à l'heure sûre qui l'encadrent, si l'une de ses heures
//   est connue, et dans le sens des deux heures ;
// - `fixed(i)` : étape classée à la main, qui ne bouge pas — l'autre vient à
//   côté d'elle ; les deux classées : l'utilisateur les a séparées.
// `start` / `end` ([lon, lat] ou null) : d'où part et où finit la journée ;
// `next` ([[lon, lat], …]) : à défaut d'`end`, les étapes du lendemain — un
// voyage du soir y mène, sinon c'est un voyage du matin.
// Retourne le nouvel ordre (`path` lui-même si rien ne change).
export function joinHubPairs(path, pairs, { stops, anchorMin, cost, start = null, end = null, next = [], fixed = () => false }) {
    let order = path;
    const leg = (p, q) => (p && q ? cost(groundDistanceKm(p, q)) : 0);
    for (const [i, j] of pairs) {
        const joined = Math.abs(order.indexOf(i) - order.indexOf(j)) === 1;
        const moved = [i, j].filter((k) => !fixed(k));
        if (moved.length === 0 || (joined && moved.length === 1)) continue;
        const rest = order.filter((k) => !moved.includes(k));
        const times = [i, j].map((k) => anchorMin[k]).filter(Number.isFinite);
        const inOrder = times.length === 2 && times[0] < times[1];
        let slots = [];          // [position dans `rest`, étapes insérées]
        if (moved.length === 1) {
            const other = moved[0] === i ? j : i;
            const k = rest.indexOf(other);
            if (!inOrder || other === j) slots.push([k, moved]);
            if (!inOrder || other === i) slots.push([k + 1, moved]);
        } else {
            let from = 0;
            let to = rest.length;
            if (times.length > 0) {
                const first = Math.min(...times);
                rest.forEach((k, pos) => {
                    if (!Number.isFinite(anchorMin[k])) return;
                    if (anchorMin[k] <= first) from = pos + 1;
                    else to = Math.min(to, pos);
                });
                // Ordre manuel contraire aux heures : il prime, elles ne
                // bornent plus rien.
                if (from > to) [from, to] = [0, rest.length];
            }
            for (let k = from; k <= to; k++) {
                slots.push([k, [i, j]]);
                if (!inOrder) slots.push([k, [j, i]]);
            }
        }
        // Jamais au milieu d'une autre paire, sauf si rien d'autre n'est permis.
        const open = slots.filter(([k]) => !(k > 0 && k < rest.length && isHubPair(pairs, rest[k - 1], rest[k])));
        if (open.length > 0) slots = open;
        let best = null;
        let bestCost = Infinity;
        for (const [k, seq] of slots) {
            const before = k > 0 ? at(stops[rest[k - 1]]) : start;
            const after = k < rest.length ? at(stops[rest[k]]) : end;
            const last = at(stops[seq[seq.length - 1]]);
            let c = leg(before, at(stops[seq[0]])) + leg(last, after) - leg(before, after);
            if (!after && before && next.length > 0) {
                c += next.reduce((sum, p) => sum + leg(last, p) - leg(before, p), 0) / next.length;
            }
            // À coût égal, une paire déjà réunie reste où elle est.
            const same = joined && seq.every((s, n) => order[k + n] === s);
            if (c < bestCost - EPS || (same && c <= bestCost + EPS)) {
                best = [k, seq];
                bestCost = c;
            }
        }
        const placed = [...rest.slice(0, best[0]), ...best[1], ...rest.slice(best[0])];
        if (placed.some((s, n) => s !== order[n])) order = placed;
    }
    return order;
}
