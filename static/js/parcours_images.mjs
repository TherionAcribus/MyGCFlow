// Planing des images (onglet Images) sur la page Parcours (docs/parcours.md
// § Images) : les bornes « Apparaît / Disparaît » d'une image, posées en
// vraies dates ou en jalons de trouvailles, deviennent des quanta de la
// chronologie écran — le moteur de la page compte en quanta (dates fictives
// depuis le 2000-01-01), images_panels.js compare ces quanta à la position
// jouée.
//
// - Par dates : une borne tombe au début de la première journée jouée à
//   cette date ou après (`days[].startQ`, nuit comprise). La première
//   journée commence au quantum 0 (carton d'ouverture compris) : une image
//   datée du premier jour entre en fondu dès le départ, comme sur la page
//   principale ; une date antérieure au voyage = déjà là au départ.
// - Par trouvailles : au quantum où la Ne trouvaille apparaît (géocaches
//   trouvées et Labs, comptés comme par les panneaux Stats) — au quantum
//   près, pas à la journée.
//
// Module pur (testé par tests/js/parcours_images.test.mjs) : ni DOM ni
// index.js dans sa chaîne d'imports.

import { isStatsFindStop, statsQuantumOf } from './parcours_stats.mjs';

const MS_PER_DAY = 86_400_000;

// Numéro de jour (jours depuis l'époque, comme evolution_timeline.mjs ›
// isoToDayNumber) d'une date « AAAA-MM-JJ ».
function isoDayNumber(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_PER_DAY : NaN;
}

// Index du planing d'une chronologie (buildParcoursTimeline) : quanta et
// vraies dates des trouvailles, dans l'ordre ; journées (date, début).
export function parcoursImageIndex(timeline) {
    const days = (timeline?.days || []).map((day, i) => ({ date: day.date, startQ: i === 0 ? 0 : day.startQ }));
    const findQuanta = [];
    const findDates = [];
    for (const stop of timeline?.stops || []) {
        if (!isStatsFindStop(stop)) continue;
        findQuanta.push(statsQuantumOf(stop));
        findDates.push(timeline.days?.[stop.day]?.date ?? null);
    }
    return { quanta: Math.max(0, Number(timeline?.quanta) || 0), days, findQuanta, findDates };
}

// Trouvailles par vraie journée, triées : [[numéro de jour, nombre]] — le
// format de dayOfNthFind (images_model.mjs), pour les dates affichées sous
// les jalons de l'onglet.
export function parcoursFindDayCounts(index) {
    const counts = new Map();
    for (const iso of index?.findDates || []) {
        const day = isoDayNumber(iso);
        if (Number.isFinite(day)) counts.set(day, (counts.get(day) || 0) + 1);
    }
    return [...counts].sort((a, b) => a[0] - b[0]);
}

// Quantum de la Ne trouvaille, null si le parcours ne l'atteint pas.
export function quantumOfNthFind(index, n) {
    if (!(n >= 1)) return null;
    const q = index?.findQuanta?.[Math.floor(n) - 1];
    return Number.isFinite(q) ? q : null;
}

// Quantum où une borne datée prend effet : début de la première journée
// jouée à `iso` ou après ; -Infinity avant le voyage (déjà passée au
// départ), +Infinity après (jamais atteinte), null sans date.
export function quantumOfDate(index, iso) {
    if (!iso) return null;
    const days = index?.days || [];
    if (days.length === 0) return null;
    if (iso < days[0].date) return Number.NEGATIVE_INFINITY;
    for (const day of days) {
        if (day.date >= iso) return day.startQ;
    }
    return Number.POSITIVE_INFINITY;
}

// Bornes du planing en quanta : { start, end }, null = pas de borne. Une
// apparition jamais atteinte vaut +Infinity (image jamais visible), une
// disparition jamais atteinte n'est pas une borne.
export function parcoursScheduleQuanta(index, schedule) {
    if (!schedule) return { start: null, end: null };
    if (schedule.by === 'find') {
        return {
            start: schedule.start_find
                ? (quantumOfNthFind(index, schedule.start_find) ?? Number.POSITIVE_INFINITY) : null,
            end: schedule.end_find ? quantumOfNthFind(index, schedule.end_find) : null,
        };
    }
    const end = quantumOfDate(index, schedule.end);
    return {
        start: quantumOfDate(index, schedule.start),
        end: end === Number.POSITIVE_INFINITY ? null : end,
    };
}

// Planing comparé à la lecture (quanta 0 … quanta - 1) : 'empty' si la
// fenêtre est vide, 'after' si l'image n'apparaît qu'après la fin,
// 'before' si elle a disparu dès le départ — trois cas où elle ne se voit
// jamais dans la vidéo (cf. scheduleRangeIssue d'images_model.mjs). null
// sinon, ou sans chronologie.
export function parcoursScheduleIssue(limits, quanta) {
    const start = limits?.start ?? null;
    const end = limits?.end ?? null;
    if (start != null && end != null && end <= start) return 'empty';
    if (!(quanta > 0)) return null;
    if (start != null && start > quanta - 1) return 'after';
    if (end != null && end <= 0) return 'before';
    return null;
}
