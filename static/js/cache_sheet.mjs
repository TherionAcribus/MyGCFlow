// Fiche d'une cache (page Statistiques, tableau « Une de mes caches ») : les
// caches proposées par le sélecteur de la barre, et celle choisie d'office à
// la création. Module pur, testé par tests/js/cache_sheet.test.mjs ; le
// sélecteur lui-même vit dans stats_page_cache_sheet.js, le modèle du
// tableau (`focus`) dans dashboard_model.mjs.
//
// Une cache est identifiée par son code GC (clé de la dimension `cache` des
// tables Mes poses, chart_sources.mjs › posesCacheKeys).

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
