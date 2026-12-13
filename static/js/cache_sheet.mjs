// Fiche d'une cache (page Statistiques, tableau « Une de mes caches ») : les
// caches proposées par le sélecteur de la barre, et celle choisie d'office à
// la création. Module pur, testé par tests/js/cache_sheet.test.mjs ; le
// sélecteur lui-même vit dans stats_page_cache_sheet.js, le modèle du
// tableau (`focus`) dans dashboard_model.mjs.
//
// Une cache est identifiée par son code GC (clé de la dimension `cache` des
// tables Mes poses, chart_sources.mjs › posesCacheKeys).

import { OTHERS_KEY, UNKNOWN_KEY } from './stats_model.mjs';

// Caches de mes poses, d'après la table « Tous les logs de mes caches »
// (`poses.logs`) : sa frise donne toutes les caches de la charge, même sans
// log retenu ; ses lignes, le nombre de logs. Tri par nom, puis par code.
// [{ value (clé = code), code, name, logs, archived }]
export function cacheSheetChoices(table) {
    const lives = table?.lifelines;
    if (!(lives instanceof Map) || !lives.size) return [];
    const logs = new Map();
    const dict = table.dicts?.cache || [];
    for (let r = 0; r < (table.n || 0); r++) {
        const key = dict[table.cache[r]];
        if (key !== undefined) logs.set(key, (logs.get(key) || 0) + 1);
    }
    const out = [];
    for (const [key, life] of lives) {
        out.push({
            value: key,
            code: life.code || '',
            name: life.name || key,
            logs: logs.get(key) || 0,
            archived: Number.isFinite(life.end),
        });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
        || a.code.localeCompare(b.code));
}

// Cache choisie à la création de la fiche : celle du log le plus récent
// (la plus « vivante »), ou null sans log.
export function latestCache(table) {
    const dict = table?.dicts?.cache || [];
    let best = null;
    let bestDay = -Infinity;
    for (let r = 0; r < (table?.n || 0); r++) {
        const key = dict[table.cache[r]];
        if (key !== undefined && table.day[r] >= bestDay) {
            bestDay = table.day[r];
            best = key;
        }
    }
    return best;
}

// Lien d'entrée « /stats?cache=GCXXXX » (bulle d'une cache de la carte Mes
// poses) : le code demandé, en majuscules, ou null s'il n'en est pas un.
const CODE_RE = /^GC[0-9A-Z]{1,10}$/;
export function entryCacheCode(search) {
    let value = null;
    try { value = new URLSearchParams(search || '').get('cache'); } catch (_) { return null; }
    const code = String(value || '').trim().toUpperCase();
    return CODE_RE.test(code) ? code : null;
}

// Fiche qui recevra une cache ouverte d'ailleurs : le tableau actif s'il en
// est une, sinon la première fiche du document, sinon null (à créer).
export function sheetDashboardFor(doc) {
    const dashboards = Array.isArray(doc?.dashboards) ? doc.dashboards : [];
    const active = dashboards.find((d) => d.id === doc.active);
    if (active?.focus) return active;
    return dashboards.find((d) => d.focus) || null;
}

// Graphique dont une marque désigne une cache : regroupé ou découpé par
// cache, sous une forme où le clic vise une valeur (pas un chiffre clé,
// ni une grille, ni un radar).
export function chartOpensCache(spec) {
    if (!spec || !spec.view) return false;
    if (['number', 'heatmap', 'radar', 'map', 'challenge', 'calendar', 'image'].includes(spec.view.chart)) return false;
    return spec.groupBy === 'cache' || spec.splitBy === 'cache';
}

// Code de la cache cliquée (clickTarget de chart_echarts.mjs : { seriesIndex,
// keyIndex }), ou null — « Autres » et « Inconnu » ne sont pas des caches.
export function cacheOfTarget(spec, result, target) {
    if (!target || !result || !chartOpensCache(spec)) return null;
    let key = null;
    if (result.dim === 'cache') key = result.keys?.[target.keyIndex];
    else if (spec.splitBy === 'cache') key = result.series?.[target.seriesIndex]?.split;
    if (typeof key !== 'string' || !key || key === OTHERS_KEY || key === UNKNOWN_KEY) return null;
    return key;
}
