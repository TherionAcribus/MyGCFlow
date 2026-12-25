// Chronologie de la page Mes poses (docs/mode-poses.md) : caches posées par le
// joueur, leurs changements d'état et tous leurs logs, en tableaux typés.
//
// La charge utile (/api/poses/data, poses_dataset.py) reprend le format en
// colonnes du mode Évolution — buildEvolutionBase, filterRows, l'arbre
// pays/régions et l'horloge de evolution_timeline.mjs servent tels quels — et
// y ajoute :
//   st : changements d'état effectifs (cache, jour, état, déduit), triés par
//        (jour, cache) ;
//   ev : un log par ligne (cache, jour, type, favori, ramené, auteur), triés
//        par (jour, cache, log_id).
//
// Module pur (aucun DOM, aucune feature OpenLayers) : testé par node --test.

import { buildEvolutionBase } from './evolution_timeline.mjs';
import { EVO_NEVER_DAY } from './evolution_style.mjs';
import { flashKindOfLog, flashPriority } from './event_flash.mjs';

export const STATE_ACTIVE = 0;
export const STATE_DISABLED = 1;
export const STATE_ARCHIVED = 2;

// Source de la date d'apparition (colonne `appearSource`) : miroir de
// poses_dataset.APPEAR_*.
export const APPEAR_PUBLISH = 0;
export const APPEAR_PLACED = 1;
export const APPEAR_BETA_FIND = 2;
export const APPEAR_FIRST_LOG = 3;

// Grandeurs comptées jour après jour : balises de la ligne d'infos (la
// première alimente aussi le compteur de caches) et courbes Stats.
//   actives      caches visibles non archivées (désactivées comprises)
//   posees       caches apparues (cumul)
//   archivees    caches archivées à ce jour (une désarchivée en sort)
//   desactivees  caches désactivées à ce jour
//   trouvailles  trouvailles reçues (cumul) — favoris et DNF : idem
//   logs         toutes les entrées des journaux (notes du poseur et du
//                relecteur comprises — c'est aussi la pile « autres logs »
//                de la barre de chronologie : logs − trouvailles)
//   trouveurs    joueurs distincts ayant trouvé au moins une cache
export const POSES_COUNTER_TAGS = Object.freeze([
    'actives', 'posees', 'archivees', 'desactivees', 'trouvailles', 'favoris', 'dnf', 'logs', 'trouveurs',
]);

export function buildPosesBase(payload) {
    const base = buildEvolutionBase(payload);
    const n = base.count;
    base.appearSource = Uint8Array.from(payload?.appearSource || [], Number);
    base.geoBorrowed = Uint8Array.from(payload?.geoBorrowed || [], Number);
    const st = payload?.st || {};
    base.st = {
        cache: Int32Array.from(st.cache || [], Number),
        day: Int32Array.from(st.day || [], Number),
        state: Uint8Array.from(st.state || [], Number),
        synthetic: Uint8Array.from(st.synthetic || [], Number),
    };
    const ev = payload?.ev || {};
    base.ev = {
        cache: Int32Array.from(ev.cache || [], Number),
        day: Int32Array.from(ev.day || [], Number),
        kind: Uint8Array.from(ev.kind || [], Number),
        fav: Uint8Array.from(ev.fav || [], Number),
        folded: Uint8Array.from(ev.folded || [], Number),
        author: Int32Array.from(ev.author || [], Number),
    };
    base.logKinds = Array.isArray(payload?.logKinds) ? payload.logKinds : [];
    base.authors = Array.isArray(payload?.authors) ? payload.authors : [];
    base.kindCode = Object.fromEntries(base.logKinds.map((kind, code) => [kind, code]));

    // Trouvailles reçues par cache (filtre « Trouvailles reçues ») : les logs
    // « folded » comptent — ce sont de vraies trouvailles, seulement ramenées
    // au jour d'apparition. Drapeau FTF : premier « find » de la cache, logs
    // pliés compris (pliée, la FTF ne flashe pas : le jour d'apparition joue
    // la publication).
    base.findTotals = new Int32Array(n);
    base.evFtf = new Uint8Array(base.ev.cache.length);
    const ftfDone = new Uint8Array(n);
    for (let j = 0; j < base.ev.cache.length; j++) {
        if (base.ev.kind[j] !== base.kindCode.find) continue;
        const i = base.ev.cache[j];
        base.findTotals[i]++;
        if (!ftfDone[i]) {
            ftfDone[i] = 1;
            base.evFtf[j] = 1;
        }
    }

    // Trouvailles reçues de chaque cache, par jour croissant (CSR : `ev` est
    // trié par jour, le remplissage par cache conserve cet ordre) — effets de
    // points (taille, lueur, fraîcheur) — et paliers ronds (`evRound`, log
    // qui porte le cumul de sa cache à un multiple du pas de la cache).
    const findStart = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) findStart[i + 1] = findStart[i] + base.findTotals[i];
    const findDay = new Int32Array(findStart[n]);
    const findFill = findStart.slice(0, n);
    const roundStep = Int32Array.from(base.findTotals, perCacheRoundStep);
    base.evRound = new Uint8Array(base.ev.cache.length);
    for (let j = 0; j < base.ev.cache.length; j++) {
        if (base.ev.kind[j] !== base.kindCode.find) continue;
        const i = base.ev.cache[j];
        const nth = findFill[i] - findStart[i] + 1;
        findDay[findFill[i]++] = base.ev.day[j];
        if (roundStep[i] > 0 && nth % roundStep[i] === 0) base.evRound[j] = 1;
    }
    base.findStart = findStart;
    base.findDay = findDay;

    // Changements de chaque cache, dans l'ordre chronologique (CSR) : `st`
    // est trié par jour, le remplissage par cache conserve cet ordre.
    const chStart = new Int32Array(n + 1);
    for (let j = 0; j < base.st.cache.length; j++) chStart[base.st.cache[j] + 1]++;
    for (let i = 0; i < n; i++) chStart[i + 1] += chStart[i];
    const fill = chStart.slice(0, n);
    const chDay = new Int32Array(base.st.cache.length);
    const chState = new Uint8Array(base.st.cache.length);
    for (let j = 0; j < base.st.cache.length; j++) {
        const at = fill[base.st.cache[j]]++;
        chDay[at] = base.st.day[j];
        chState[at] = base.st.state[j];
    }
    base.chStart = chStart;
    base.chDay = chDay;
    base.chState = chState;

    // Tous les événements de chaque cache, dans l'ordre chronologique (CSR,
    // même motif) : la popup ne lit que les logs de sa cache, pas toute la
    // colonne `ev` jusqu'au jour affiché.
    const evStart = new Int32Array(n + 1);
    for (let j = 0; j < base.ev.cache.length; j++) evStart[base.ev.cache[j] + 1]++;
    for (let i = 0; i < n; i++) evStart[i + 1] += evStart[i];
    const evOrder = new Int32Array(base.ev.cache.length);
    const evFill = evStart.slice(0, n);
    for (let j = 0; j < base.ev.cache.length; j++) evOrder[evFill[base.ev.cache[j]]++] = j;
    base.cacheEvStart = evStart;
    base.cacheEvOrder = evOrder;
    return base;
}

// Critères propres à la page Mes poses, appliqués après les filtres partagés
// (filterRows). Même convention : null/undefined ou tableau vide = critère
// inactif (neutre — tout passe). Clés préfixées « pose » — celles de la
// persistance (filtersSelection:poses) — pour que « states » garde son sens
// de régions dans le vocabulaire du mode principal.
//   selection.poseStates  états à l'export retenus (colonne `status` :
//                         0 active, 1 archivée, 3 désactivée) — valeurs du
//                         select, en Number
//   selection.poseFinds   'found' (au moins une trouvaille reçue) / 'never'
export function filterPosesRows(base, rows, selection = {}) {
    const states = Array.isArray(selection.poseStates) && selection.poseStates.length
        ? new Set(selection.poseStates.map(Number)) : null;
    const finds = Array.isArray(selection.poseFinds) && selection.poseFinds.length
        ? new Set(selection.poseFinds) : null;
    if (!states && !finds) return rows;
    return rows.filter((i) => {
        if (states && !states.has(base.status[i])) return false;
        if (finds && !finds.has(base.findTotals[i] > 0 ? 'found' : 'never')) return false;
        return true;
    });
}

// État de la cache `i` (ligne de la base) à la fin du jour `day`.
export function stateAt(base, i, day) {
    let lo = base.chStart[i];
    let hi = base.chStart[i + 1] - 1;
    let state = STATE_ACTIVE;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (base.chDay[mid] <= day) {
            state = base.chState[mid];
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    return state;
}

// Segments de présence d'une cache quand les archivées disparaissent :
// [début, fin[ ; un archivage termine le segment, un désarchivage en ouvre un.
function computeVisibleSegments(base, i) {
    const segments = [];
    let start = base.placed[i];
    let previous = STATE_ACTIVE;
    for (let j = base.chStart[i]; j < base.chStart[i + 1]; j++) {
        const day = base.chDay[j];
        const state = base.chState[j];
        if (state === STATE_ARCHIVED && previous !== STATE_ARCHIVED) {
            segments.push([start, day]);
            start = null;
        } else if (previous === STATE_ARCHIVED && state !== STATE_ARCHIVED) {
            start = day;
        }
        previous = state;
    }
    if (start !== null) segments.push([start, EVO_NEVER_DAY]);
    return segments;
}

// Mémoïsés par base (visibleSegment est appelé pour chaque point à chaque
// état de repos et à chaque changement de style) : indexés par ligne.
const segmentsMemo = new WeakMap();
function visibleSegments(base, i) {
    let perBase = segmentsMemo.get(base);
    if (!perBase) segmentsMemo.set(base, (perBase = new Array(base.count)));
    return perBase[i] || (perBase[i] = computeVisibleSegments(base, i));
}

// { placedDay, archivedDay } d'une cache pour le shader au jour `day`.
// - 'grey' : présente de l'apparition à la fin (l'archivage la grise) ;
// - 'hide' : segment de présence en cours — le dernier commencé au plus tard
//   ce jour-là, sinon le premier. Il n'est remplacé qu'au désarchivage, pour
//   que la disparition de l'archivage ait le temps de se jouer.
export function visibleSegment(base, i, day, display = 'grey') {
    if (display !== 'hide') return { placedDay: base.placed[i], archivedDay: EVO_NEVER_DAY };
    const segments = visibleSegments(base, i);
    let pick = segments[0];
    for (const segment of segments) {
        if (segment[0] <= day) pick = segment;
    }
    return { placedDay: pick[0], archivedDay: pick[1] };
}

// Index par jour (tri par comptage) des valeurs `days[idx]` pour `indices`.
function indexByDay(indices, days, firstDay, span) {
    const start = new Int32Array(span + 1);
    for (const idx of indices) start[days[idx] - firstDay + 1]++;
    for (let d = 0; d < span; d++) start[d + 1] += start[d];
    const order = new Int32Array(start[span]);
    const fill = start.slice(0, span);
    for (const idx of indices) order[fill[days[idx] - firstDay]++] = idx;
    return { start, order };
}

// Chronologie des lignes retenues par les filtres (`rows`, ordre des
// features). Les index d'événements restent ceux de la base (base.ev, base.st).
export function buildPosesTimeline(base, rows, { archivedDisplay = 'grey' } = {}) {
    const n = rows.length;
    const featureOf = new Int32Array(base.count).fill(-1);
    for (let k = 0; k < n; k++) featureOf[rows[k]] = k;

    const evIdx = [];
    for (let j = 0; j < base.ev.cache.length; j++) if (featureOf[base.ev.cache[j]] >= 0) evIdx.push(j);
    const stIdx = [];
    for (let j = 0; j < base.st.cache.length; j++) if (featureOf[base.st.cache[j]] >= 0) stIdx.push(j);

    let firstDay = Infinity;
    let lastDay = -Infinity;
    for (let k = 0; k < n; k++) {
        const p = base.placed[rows[k]];
        if (p < firstDay) firstDay = p;
        if (p > lastDay) lastDay = p;
    }
    for (const j of evIdx) if (base.ev.day[j] > lastDay) lastDay = base.ev.day[j];
    for (const j of stIdx) if (base.st.day[j] > lastDay) lastDay = base.st.day[j];
    if (n === 0) {
        firstDay = 0;
        lastDay = 0;
    }
    const span = lastDay - firstDay + 1;

    const ev = indexByDay(evIdx, base.ev.day, firstDay, span);
    const st = indexByDay(stIdx, base.st.day, firstDay, span);
    const appear = indexByDay(Array.from(rows.keys()), Int32Array.from(rows, (i) => base.placed[i]), firstDay, span);

    // Cumuls à la fin de chaque jour.
    const cum = {};
    for (const tag of POSES_COUNTER_TAGS) cum[tag] = new Int32Array(span);
    const state = new Uint8Array(n);
    const findCode = base.kindCode.find;
    const dnfCode = base.kindCode.dnf;
    const seenFinder = new Uint8Array(base.authors.length + 1);
    const groupsPerDay = new Int32Array(span);
    const touched = new Int32Array(n).fill(-1);
    let posees = 0, archivees = 0, desactivees = 0, trouvailles = 0, favoris = 0, dnf = 0, logs = 0, trouveurs = 0;
    for (let d = 0; d < span; d++) {
        let groups = 0;
        for (let a = appear.start[d]; a < appear.start[d + 1]; a++) {
            posees++;
            const k = appear.order[a];
            if (touched[k] !== d) { touched[k] = d; groups++; }
        }
        for (let s = st.start[d]; s < st.start[d + 1]; s++) {
            const j = st.order[s];
            const k = featureOf[base.st.cache[j]];
            const next = base.st.state[j];
            const prev = state[k];
            if (prev === STATE_ARCHIVED) archivees--;
            if (prev === STATE_DISABLED) desactivees--;
            if (next === STATE_ARCHIVED) archivees++;
            if (next === STATE_DISABLED) desactivees++;
            state[k] = next;
        }
        for (let e = ev.start[d]; e < ev.start[d + 1]; e++) {
            const j = ev.order[e];
            logs++;
            const kind = base.ev.kind[j];
            if (kind === findCode) {
                trouvailles++;
                if (base.ev.fav[j]) favoris++;
                const author = base.ev.author[j];
                if (author >= 0 && !seenFinder[author]) {
                    seenFinder[author] = 1;
                    trouveurs++;
                }
            } else if (kind === dnfCode) {
                dnf++;
            }
            const k = featureOf[base.ev.cache[j]];
            if (!base.ev.folded[j] && touched[k] !== d) { touched[k] = d; groups++; }
        }
        groupsPerDay[d] = groups;
        cum.posees[d] = posees;
        cum.archivees[d] = archivees;
        cum.desactivees[d] = desactivees;
        cum.actives[d] = posees - archivees;
        cum.trouvailles[d] = trouvailles;
        cum.favoris[d] = favoris;
        cum.dnf[d] = dnf;
        cum.logs[d] = logs;
        cum.trouveurs[d] = trouveurs;
    }

    return {
        count: n,
        firstDay,
        lastDay,
        span,
        rows,
        featureOf,
        archivedDisplay: archivedDisplay === 'hide' ? 'hide' : 'grey',
        evStart: ev.start,
        evOrder: ev.order,
        stStart: st.start,
        stOrder: st.order,
        appearStart: appear.start,
        appearOrder: appear.order,
        cum,
        groupsPerDay,
    };
}

// Valeur d'une grandeur à la fin du jour `day` (index depuis l'origine).
export function posesCounterAt(timeline, tag, day) {
    const values = timeline?.cum?.[tag];
    if (!values || timeline.count === 0) return 0;
    const d = day - timeline.firstDay;
    if (d < 0) return 0;
    return values[Math.min(d, timeline.span - 1)];
}

export function posesCountersAt(timeline, day) {
    const out = {};
    for (const tag of POSES_COUNTER_TAGS) out[tag] = posesCounterAt(timeline, tag, day);
    return out;
}

export function posesCounterMaxes(timeline) {
    const out = {};
    for (const tag of POSES_COUNTER_TAGS) {
        let max = 0;
        for (const value of timeline?.cum?.[tag] || []) if (value > max) max = value;
        out[tag] = max;
    }
    return out;
}

// Valeurs des tuiles « poseur » des compteurs Stats au jour `day` (jour
// affiché pendant l'animation, jour de repos sinon) :
//   ftfDelay  moyenne des délais apparition → première trouvaille reçue, en
//             jours flottants (null tant qu'aucune cache n'est trouvée) ;
//   neglected { days, code, lastDay, found } de la cache la plus délaissée :
//             jamais trouvée d'abord (la plus anciennement apparue), sinon la
//             dernière trouvaille la plus ancienne. `lastDay` est le jour de
//             la dernière visite, ou celui d'apparition quand `found` est faux ;
//   findsPerCache  trouvailles reçues par cache apparue, en moyenne (null
//             avant la première apparition) ;
//   unfound   codes des caches apparues jamais trouvées au jour affiché ;
//   maintDelay   délai moyen signalement (alerte) → maintenance, en jours
//             flottants (null tant qu'aucune alerte n'est résolue) ;
//   maintOpen codes des caches dont une alerte reste sans maintenance au
//             jour affiché ;
//   rescued   codes des caches « sauvées » : un DNF suivi d'une trouvaille ;
//   topFav    { count, code } de la cache la plus favorisée (null tant
//             qu'aucune n'a de favori — la première atteinte gagne à égalité).
// Parcours incrémental des logs pour `posesCounterAtDay` : `evOrder` est
// trié par jour — quand `day` avance (animation), seuls les logs des
// nouvelles journées sont lus au lieu de rescanner tous les logs ≤ jour ;
// un saut en arrière (barre de chronologie) repart du début. L'état vit par
// timeline dans une WeakMap (une autre timeline sur la même base — sélection
// réduite — a son propre curseur).
//   firstFind / lastFind  premier et dernier jour trouvés, par cache ;
//   hadDnf / rescued      DNF vue, puis DNF « résolue » par une trouvaille ;
//   openAlert             jour de l'alerte non résolue la plus ancienne
//                         (résolue par le log de maintenance suivant) ;
//   favCount / topFav     favoris par cache et record (premier atteint).
const logScanMemo = new WeakMap();
function logScanUpTo(timeline, base, day) {
    const n = timeline.count;
    let scan = logScanMemo.get(timeline);
    if (!scan || scan.base !== base || scan.firstFind.length !== n) {
        scan = { base, day: -Infinity, cursor: 0, findTotal: 0,
                 firstFind: new Int32Array(n).fill(-1),
                 lastFind: new Int32Array(n).fill(-1),
                 hadDnf: new Uint8Array(n),
                 rescued: new Uint8Array(n), rescuedTotal: 0,
                 openAlert: new Int32Array(n).fill(-1),
                 alertDelaySum: 0, alertResolved: 0,
                 favCount: new Int32Array(n), topFav: 0, topFavCache: -1 };
        logScanMemo.set(timeline, scan);
    }
    if (day < scan.day) {
        scan.cursor = 0;
        scan.findTotal = 0;
        scan.firstFind.fill(-1);
        scan.lastFind.fill(-1);
        scan.hadDnf.fill(0);
        scan.rescued.fill(0);
        scan.rescuedTotal = 0;
        scan.openAlert.fill(-1);
        scan.alertDelaySum = 0;
        scan.alertResolved = 0;
        scan.favCount.fill(0);
        scan.topFav = 0;
        scan.topFavCache = -1;
    }
    const findCode = base.kindCode.find;
    const dnfCode = base.kindCode.dnf;
    const alertCode = base.kindCode.alert;
    const maintCode = base.kindCode.maintenance;
    const order = timeline.evOrder;
    while (scan.cursor < order.length) {
        const j = order[scan.cursor];
        const evDay = base.ev.day[j];
        if (evDay > day) break;
        scan.cursor++;
        const k = timeline.featureOf[base.ev.cache[j]];
        if (k < 0) continue;
        const kind = base.ev.kind[j];
        if (kind === findCode) {
            scan.findTotal++;
            if (scan.firstFind[k] < 0) scan.firstFind[k] = evDay;
            scan.lastFind[k] = evDay;
            if (base.ev.fav[j] && ++scan.favCount[k] > scan.topFav) {
                scan.topFav = scan.favCount[k];
                scan.topFavCache = k;
            }
            if (scan.hadDnf[k] && !scan.rescued[k]) {
                scan.rescued[k] = 1;
                scan.rescuedTotal++;
            }
        } else if (kind === dnfCode) {
            scan.hadDnf[k] = 1;
        } else if (kind === alertCode) {
            // Une alerte déjà ouverte garde le jour le plus ancien : c'est le
            // pire délai de réponse qui compte.
            if (scan.openAlert[k] < 0) scan.openAlert[k] = evDay;
        } else if (kind === maintCode && scan.openAlert[k] >= 0) {
            scan.alertDelaySum += evDay - scan.openAlert[k];
            scan.alertResolved++;
            scan.openAlert[k] = -1;
        }
    }
    scan.day = day;
    return scan;
}

export function posesCounterAtDay(timeline, base, day) {
    const out = { ftfDelay: null, neglected: null, findsPerCache: null, unfound: [],
                  maintDelay: null, maintOpen: [], rescued: [], topFav: null };
    if (!timeline || timeline.count === 0 || !Number.isFinite(day)) return out;
    const n = timeline.count;
    const scan = logScanUpTo(timeline, base, day);
    const { firstFind, lastFind, findTotal } = scan;
    let delaySum = 0, foundCount = 0, appeared = 0;
    let pick = -1, pickVisit = 0, pickNever = false;
    for (let k = 0; k < n; k++) {
        const appearDay = base.placed[timeline.rows[k]];
        if (appearDay > day) continue;          // pas encore apparue
        appeared++;
        const never = firstFind[k] < 0;
        if (!never) {
            delaySum += firstFind[k] - appearDay;
            foundCount++;
        } else {
            out.unfound.push(base.code[timeline.rows[k]]);
        }
        const visitDay = never ? appearDay : lastFind[k];
        // Jamais trouvée : plus délaissée que toute cache déjà trouvée.
        if (pick < 0 || (never && !pickNever)
            || (never === pickNever && visitDay < pickVisit)) {
            pick = k;
            pickVisit = visitDay;
            pickNever = never;
        }
    }
    if (foundCount > 0) out.ftfDelay = delaySum / foundCount;
    if (appeared > 0) out.findsPerCache = findTotal / appeared;
    if (pick >= 0) {
        out.neglected = {
            days: day - pickVisit,
            code: base.code[timeline.rows[pick]],
            lastDay: pickVisit,
            found: !pickNever,
        };
    }
    if (scan.alertResolved > 0) out.maintDelay = scan.alertDelaySum / scan.alertResolved;
    for (let k = 0; k < n; k++) {
        if (scan.openAlert[k] >= 0) out.maintOpen.push(base.code[timeline.rows[k]]);
        if (scan.rescued[k]) out.rescued.push(base.code[timeline.rows[k]]);
    }
    if (scan.topFavCache >= 0) {
        out.topFav = { count: scan.topFav, code: base.code[timeline.rows[scan.topFavCache]] };
    }
    return out;
}

// Bornes [a, b[ d'un index par jour pour les jours [fromDay, toDay].
function dayRange(timeline, start, fromDay, toDay) {
    const a = Math.max(0, fromDay - timeline.firstDay);
    const b = Math.min(timeline.span - 1, toDay - timeline.firstDay);
    if (timeline.count === 0 || b < a) return [0, 0];
    return [start[a], start[b + 1]];
}

// Positions (dans `rows`) des caches apparues entre fromDay et toDay inclus.
export function appearancesInRange(timeline, fromDay, toDay) {
    const [a, b] = dayRange(timeline, timeline.appearStart, fromDay, toDay);
    return Array.from(timeline.appearOrder.subarray(a, b));
}

// Index (dans base.ev) des logs des jours fromDay..toDay inclus.
export function logsInRange(timeline, fromDay, toDay) {
    const [a, b] = dayRange(timeline, timeline.evStart, fromDay, toDay);
    return timeline.evOrder.subarray(a, b);
}

// Positions des caches dont l'état change entre fromDay et toDay inclus, et
// celles qui y sont archivées (changement vers l'état archivé, déduit ou non).
export function stateChangesInRange(timeline, base, fromDay, toDay) {
    const [a, b] = dayRange(timeline, timeline.stStart, fromDay, toDay);
    const changed = new Set();
    const archived = new Set();
    for (let s = a; s < b; s++) {
        const j = timeline.stOrder[s];
        const k = timeline.featureOf[base.st.cache[j]];
        changed.add(k);
        if (base.st.state[j] === STATE_ARCHIVED) archived.add(k);
    }
    return { changed: [...changed], archived: [...archived] };
}

// Un flash par cache sur les jours fromDay..toDay : le type le plus marquant
// parmi l'apparition et les logs de la cache, et le nombre de logs (taille).
// `canFlash(kind)` dit si un type a un flash (réglage du thème) : seuls ceux-
// là concourent. Les logs ramenés au jour d'apparition ne sont ni dessinés ni
// comptés ; quand les archivées disparaissent, une cache archivée ne flashe
// plus (sauf l'archivage lui-même, qui ouvre sa disparition).
// → [{ k, kind, count }]
export function flashesInRange(timeline, base, fromDay, toDay, canFlash = () => true) {
    const best = new Map();
    const entry = (k) => {
        let e = best.get(k);
        if (!e) best.set(k, (e = { k, kind: null, rank: Infinity, count: 0 }));
        return e;
    };
    const offer = (e, kind) => {
        const rank = flashPriority(kind);
        if (rank < e.rank && canFlash(kind)) {
            e.kind = kind;
            e.rank = rank;
        }
    };
    for (const k of appearancesInRange(timeline, fromDay, toDay)) offer(entry(k), 'publish');
    const hide = timeline.archivedDisplay === 'hide';
    for (const j of logsInRange(timeline, fromDay, toDay)) {
        if (base.ev.folded[j]) continue;
        const i = base.ev.cache[j];
        const logKind = base.logKinds[base.ev.kind[j]];
        if (hide && logKind !== 'archive' && stateAt(base, i, base.ev.day[j]) === STATE_ARCHIVED) continue;
        const e = entry(timeline.featureOf[i]);
        e.count++;
        // Première trouvaille reçue de la cache : son flash « ftf » l'emporte
        // sur favori/trouvaille (mais pas sur les états ni la publication).
        // Un log plié a été sauté avant tout : une FTF ramenée au jour
        // d'apparition ne flashe pas — la publication joue ce jour-là.
        if (base.evFtf?.[j]) offer(e, 'ftf');
        // Palier rond de la cache (10ᵉ, 50ᵉ… trouvaille) : au-dessus de tout
        // sauf les changements d'état et la publication.
        if (base.evRound?.[j]) offer(e, 'milestone');
        offer(e, flashKindOfLog(logKind, !!base.ev.fav[j]));
    }
    const out = [];
    for (const e of best.values()) {
        if (e.kind) out.push({ k: e.k, kind: e.kind, count: Math.max(1, e.count) });
    }
    return out;
}

// Trouvailles reçues par jour, [[jour absolu (dateToDayNumber), nombre]]
// triés : jalons « Ne trouvaille reçue » des images planifiées.
export function findDayCounts(timeline, base) {
    const out = [];
    if (!timeline || timeline.count === 0) return out;
    let previous = 0;
    for (let d = 0; d < timeline.span; d++) {
        const value = timeline.cum.trouvailles[d];
        if (value !== previous) out.push([base.originDay + timeline.firstDay + d, value - previous]);
        previous = value;
    }
    return out;
}

// Pas « ronds » des paliers de trouvailles d'une cache, du plus fin au plus
// large : le plus fin qui n'en place pas plus de PER_CACHE_MAX (même motif
// adaptatif que milestoneMarks de timeline_model.mjs, mais par cache).
const PER_CACHE_STEPS = [10, 25, 50, 100, 250, 500];
const PER_CACHE_MAX = 4;

// Pas des paliers d'une cache qui totalise `total` trouvailles (0 : aucun —
// au-delà de 2 500 trouvailles, ou moins de 10).
export function perCacheRoundStep(total) {
    if (!(total >= PER_CACHE_STEPS[0])) return 0;
    return PER_CACHE_STEPS.find((s) => Math.floor(total / s) <= PER_CACHE_MAX) ?? 0;
}

// Repères par cache de la barre de chronologie, calculés sur les trouvailles
// reçues de la sélection (`timeline.evOrder` : les caches écartées par les
// filtres ne marquent pas, c'est voulu) :
//   'ftf'        première trouvaille reçue de la cache (value 1) ;
//   'cacheRound' palier rond de trouvailles de la cache (value = multiple),
//                émis le jour où son cumul atteint le multiple.
// → [{ day, k, kind, value }] triés par jour (evOrder l'est déjà). Un premier
// find qui atteindrait un palier émettrait les deux repères le même jour
// (impossible : 1 < 10 — le garde-fou des deux conditions l'assure quand même).
export function posesCacheMilestones(timeline, base) {
    const out = [];
    const findCode = base?.kindCode?.find;
    if (!timeline || timeline.count === 0 || findCode === undefined) return out;
    const found = new Int32Array(timeline.count);
    for (const j of timeline.evOrder) {
        if (base.ev.kind[j] !== findCode) continue;
        const k = timeline.featureOf[base.ev.cache[j]];
        if (k < 0) continue;
        const n = ++found[k];
        const day = base.ev.day[j];
        if (n === 1) out.push({ day, k, kind: 'ftf', value: 1 });
        // Palier rond : drapeau posé par buildPosesBase (même pas adaptatif
        // que le flash de palier).
        if (base.evRound?.[j]) out.push({ day, k, kind: 'cacheRound', value: n });
    }
    return out;
}

// Pic de flashs simultanés sur une fenêtre de `windowDays` jours (estimation
// de charge de l'onglet Animation) : au plus un flash par cache et par jour.
export function maxFlashesInWindow(timeline, windowDays) {
    const values = timeline?.groupsPerDay;
    if (!values || values.length === 0) return 0;
    const w = Math.max(1, Math.ceil(Number(windowDays) || 1));
    let sum = 0;
    let max = 0;
    for (let d = 0; d < values.length; d++) {
        sum += values[d];
        if (d >= w) sum -= values[d - w];
        if (sum > max) max = sum;
    }
    return max;
}

// --- Effets de points (poses_effects.mjs) ---------------------------------
//
// Taille selon la popularité, lueur d'activité et fraîcheur ne dépendent que
// des trouvailles reçues de chaque cache jusqu'au jour affiché. Elles passent
// au shader par quatre attributs de la feature, réécrits seulement les jours
// où la cache reçoit une trouvaille (et au repos / au saut) :
//   lastFind   jour de la dernière trouvaille, sinon jour d'apparition ;
//   heatVal    chaleur au jour `lastFind` (somme des trouvailles passées,
//              chacune divisée par deux tous les `halfLifeDays` jours) — le
//              shader la fait décroître depuis `lastFind` ;
//   popLevels  niveau de taille courant × POP_LEVEL_PACK + niveau précédent ;
//   popDay     jour du dernier changement de niveau (transition), NO_DAY
//              sans trouvaille.

export const POP_LEVEL_MAX = 32;
export const POP_LEVEL_PACK = 64;
export const FIXED_FIND_STEPS = Object.freeze([1, 3, 10, 25, 50, 100, 250, 500, 1000]);
export const NO_DAY = -1e6;

// Niveau de taille (0..POP_LEVEL_MAX) d'une cache à `finds` trouvailles :
// 'relative' — surface proportionnelle aux trouvailles, la plus trouvée de la
// sélection (`maxFinds`) au maximum ; 'fixed' — paliers FIXED_FIND_STEPS,
// identiques quelle que soit la sélection.
export function popularityLevel(finds, { scale = 'relative', maxFinds = 0 } = {}) {
    if (!(finds > 0)) return 0;
    if (scale === 'fixed') {
        let reached = 0;
        for (const step of FIXED_FIND_STEPS) if (finds >= step) reached++;
        return Math.round(POP_LEVEL_MAX * reached / FIXED_FIND_STEPS.length);
    }
    if (!(maxFinds > 0)) return 0;
    return Math.max(1, Math.round(POP_LEVEL_MAX * Math.sqrt(Math.min(1, finds / maxFinds))));
}

// Valeurs par trouvaille (alignées sur base.findDay) des caches `rows` :
// niveau de taille, début de la série de même niveau, chaleur.
export function buildPosesEffects(base, rows, { scale = 'relative', halfLifeDays = 14 } = {}) {
    const total = base.findDay?.length || 0;
    const level = new Uint8Array(total);
    const runStart = new Int32Array(total);
    const heat = new Float32Array(total);
    let maxFinds = 0;
    for (const i of rows) if (base.findTotals[i] > maxFinds) maxFinds = base.findTotals[i];
    const halfLife = Math.max(1e-3, Number(halfLifeDays) || 14);
    for (const i of rows) {
        const a = base.findStart[i];
        const b = base.findStart[i + 1];
        let run = a;
        for (let f = a; f < b; f++) {
            const lv = popularityLevel(f - a + 1, { scale, maxFinds });
            if (f === a || lv !== level[f - 1]) run = f;
            level[f] = lv;
            runStart[f] = run;
            heat[f] = f === a ? 1 : heat[f - 1] * 2 ** (-(base.findDay[f] - base.findDay[f - 1]) / halfLife) + 1;
        }
    }
    return { level, runStart, heat, maxFinds, scale, halfLifeDays: halfLife };
}

// Attributs d'effet de la cache `i` (ligne de la base) à la fin du jour `day`.
export function posesEffectAttrs(base, fx, i, day) {
    const a = base.findStart[i];
    let lo = a;
    let hi = base.findStart[i + 1] - 1;
    let f = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (base.findDay[mid] <= day) {
            f = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    if (f < 0 || !fx) return { lastFind: base.placed[i], heatVal: 0, popLevels: 0, popDay: NO_DAY };
    const run = fx.runStart[f];
    const from = run > a ? fx.level[run - 1] : 0;
    return {
        lastFind: base.findDay[f],
        heatVal: fx.heat[f],
        popLevels: fx.level[f] * POP_LEVEL_PACK + from,
        popDay: base.findDay[run],
    };
}

// Positions (dans `rows`) des caches qui reçoivent une trouvaille entre
// fromDay et toDay inclus : leurs attributs d'effet sont à réécrire.
export function foundInRange(timeline, base, fromDay, toDay) {
    const findCode = base.kindCode.find;
    const out = new Set();
    for (const j of logsInRange(timeline, fromDay, toDay)) {
        if (base.ev.kind[j] === findCode) out.add(timeline.featureOf[base.ev.cache[j]]);
    }
    return [...out];
}
