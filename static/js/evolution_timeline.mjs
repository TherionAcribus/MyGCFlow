import { compileGeoFilter, normalizeSearchText, UNKNOWN_GEO } from './filter_model.mjs';

// Chronologie du mode Évolution : qui apparaît et qui disparaît chaque jour,
// combien de caches sont actives à une date donnée, et horloge des variables
// de style qui animent les points (voir evolution_style.mjs).
//
// Les données arrivent du serveur en colonnes (voir evolution_store.
// load_payload) : un tableau par champ plutôt qu'un objet par cache, triées
// par date de placement. Tout reste en tableaux typés : 500 000 caches tiennent
// en quelques dizaines de Mo et chaque construction est en O(n + jours).
//
// Les jours sont des index entiers depuis `origin` (placement le plus ancien
// du jeu de données). Les dates de l'animation (objets Date à minuit local)
// sont converties par leur date calendaire, comme inclusiveDayCount : le
// changement d'heure ne décale jamais un jour.
//
// Aucune dépendance au DOM ni à OpenLayers : logique pure, testable.

import { EVO_NEVER_DAY, staticEvolutionVariables } from './evolution_style.mjs';

const MS_PER_DAY = 86400000;

// Sort des caches archivées sans date d'archivage (préférence globale
// `evolution_undated_archives`, onglet Données de /evolution) : 'hide' les
// écarte, 'keep' les garde actives jusqu'au bout, 'expire' les fait
// disparaître UNDATED_VISIBLE_DAYS jours après leur placement — délai
// arbitraire, juste assez pour voir le flash d'apparition puis celui de
// disparition. Partagé par la carte (evolution_data.js) et la page
// Statistiques (chart_sources.mjs › evolutionTables) : les deux comptent pareil.
export const UNDATED_ARCHIVE_MODES = Object.freeze(['hide', 'keep', 'expire']);
export const UNDATED_VISIBLE_DAYS = 7;
export const undatedArchiveMode = (value) => (UNDATED_ARCHIVE_MODES.includes(value) ? value : 'hide');

// --- Dates ------------------------------------------------------------------

// Numéro de jour (jours depuis 1970-01-01) d'une date ISO « AAAA-MM-JJ ».
export function isoToDayNumber(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return NaN;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_PER_DAY;
}

// Numéro de jour de la date calendaire LOCALE d'un objet Date.
export function dateToDayNumber(date) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return NaN;
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / MS_PER_DAY;
}

// Date à minuit local correspondant à un numéro de jour.
export function dayNumberToDate(dayNumber) {
    const utc = new Date(dayNumber * MS_PER_DAY);
    return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
}

// --- Jeu de données -----------------------------------------------------------

// Convertit la charge utile du serveur en tableaux typés. `archived` vaut
// EVO_NEVER_DAY pour une cache qui ne disparaît pas ; une date d'archivage
// antérieure au placement (donnée incohérente) est ramenée au placement.
export function buildEvolutionBase(payload) {
    const code = Array.isArray(payload?.code) ? payload.code : [];
    const count = code.length;
    const originDay = isoToDayNumber(payload?.origin);
    const lon = Float64Array.from(payload?.lon || [], Number);
    const lat = Float64Array.from(payload?.lat || [], Number);
    const placed = new Int32Array(count);
    const archived = new Int32Array(count);
    const status = new Uint8Array(count);
    const undated = [];
    let clampedArchives = 0;
    for (let i = 0; i < count; i++) {
        const p = Number(payload.placed?.[i]) || 0;
        const a = Number(payload.archived?.[i]);
        placed[i] = p;
        if (Number.isFinite(a) && a >= 0) {
            if (a < p) clampedArchives++;
            archived[i] = Math.max(a, p);
        } else {
            archived[i] = EVO_NEVER_DAY;
        }
        status[i] = Number(payload.status?.[i]) || 0;
        if (status[i] === 2) undated.push(i);
    }
    return {
        count,
        dataset: payload?.dataset || null,
        origin: payload?.origin || null,
        originDay,
        code,
        // Noms (v7+) : recherche par code ou nom du panneau de filtres.
        // Absent des charges plus anciennes — la recherche porte alors sur
        // le seul code (filterRows).
        name: Array.isArray(payload?.name) ? payload.name : [],
        lon,
        lat,
        placed,
        archived,
        status,
        type: Uint16Array.from(payload?.type || [], Number),
        types: Array.isArray(payload?.types) ? payload.types : [],
        size: Uint16Array.from(payload?.size || [], Number),
        sizes: Array.isArray(payload?.sizes) ? payload.sizes : [],
        difficulty: Uint16Array.from(payload?.difficulty || [], Number),
        difficulties: Array.isArray(payload?.difficulties) ? payload.difficulties : [],
        terrain: Uint16Array.from(payload?.terrain || [], Number),
        terrains: Array.isArray(payload?.terrains) ? payload.terrains : [],
        country: Uint16Array.from(payload?.country || [], Number),
        countries: Array.isArray(payload?.countries) ? payload.countries : [],
        region: Uint16Array.from(payload?.region || [], Number),
        regions: Array.isArray(payload?.regions) ? payload.regions : [],
        county: Uint16Array.from(payload?.county || [], Number),
        counties: Array.isArray(payload?.counties) ? payload.counties : [],
        // Poseur (format v5+ ; libellé '' = poseur inconnu) : panneaux Stats
        // « poseurs ». Absent des charges plus anciennes — owners vide.
        owner: Uint32Array.from(payload?.owner || [], Number),
        owners: Array.isArray(payload?.owners) ? payload.owners : [],
        // Zones (cartes par zones, format v3 ; libellé '' = hors carte).
        zone_country: Int32Array.from(payload?.zone_country || [], Number),
        zone_countries: Array.isArray(payload?.zone_countries) ? payload.zone_countries : [],
        zone_region: Int32Array.from(payload?.zone_region || [], Number),
        zone_regions: Array.isArray(payload?.zone_regions) ? payload.zone_regions : [],
        zone_subregion: Int32Array.from(payload?.zone_subregion || [], Number),
        zone_subregions: Array.isArray(payload?.zone_subregions) ? payload.zone_subregions : [],
        meta: payload?.meta || {},
        clampedArchives,
        // Positions des caches archivées sans date (status 2) : exclues de la
        // sélection selon `undatedMode` (filterRows) et dotées d'un jour de
        // disparition en mode « expire » (setUndatedArchivedDelay).
        undatedRows: Int32Array.from(undated),
    };
}

// Délai de disparition attribué en bloc aux archivées sans date (status 2) :
// `days` jours après leur placement en mode « expire » — délai arbitraire,
// juste assez long pour voir le flash d'apparition puis celui de disparition
// —, EVO_NEVER_DAY sinon (mode « keep » ou hors champ). Muter avant
// filterRows/buildTimeline permet de les animer comme des archivées datées
// sans toucher au payload.
export function setUndatedArchivedDelay(base, days) {
    for (const i of base.undatedRows || []) {
        base.archived[i] = Number.isFinite(days) ? base.placed[i] + days : EVO_NEVER_DAY;
    }
}

// Index de jour (depuis l'origin du jeu) d'une date de l'animation.
export function dayIndexOf(base, date) {
    return dateToDayNumber(date) - base.originDay;
}

export function dateOfDayIndex(base, dayIndex) {
    return dayNumberToDate(base.originDay + dayIndex);
}

// Sentinelle des valeurs géographiques inconnues, définie dans
// filter_model.mjs (alignée sur l'UNKNOWN_GEO du serveur, geojson_cache.py) et
// ré-exportée ici pour les imports existants : l'option « Non renseigné » des
// listes pays/région/département, traduite à l'affichage par geoOptionLabel
// (ui.js).
export { UNKNOWN_GEO };

// Arbre pays -> régions, au format de /api/country_state (listes triées).
// Comme dans le mode principal, les libellés vides y figurent sous la clé
// sentinelle UNKNOWN_GEO — un pays inconnu devient une entrée « Non
// renseigné » filtrable, et chaque pays connu propose « Non renseigné » si
// au moins une de ses caches n'a pas de région.
export function buildCountryRegionTree(base) {
    const tree = new Map();
    for (let i = 0; i < base.count; i++) {
        const country = base.countries[base.country[i]] || UNKNOWN_GEO;
        let regions = tree.get(country);
        if (!regions) tree.set(country, regions = new Set());
        regions.add(base.regions[base.region[i]] || UNKNOWN_GEO);
    }
    const out = {};
    for (const country of [...tree.keys()].sort((a, b) => a.localeCompare(b))) {
        out[country] = [...tree.get(country)].sort((a, b) => a.localeCompare(b));
    }
    return out;
}

// Arbre région -> départements, miroir de buildCountryRegionTree, sentinelle
// comprise : une région inconnue devient la clé « Non renseigné », et chaque
// région connue propose « Non renseigné » si au moins une de ses caches n'a
// pas de département.
export function buildRegionCountyTree(base) {
    const tree = new Map();
    for (let i = 0; i < base.count; i++) {
        const region = base.regions[base.region[i]] || UNKNOWN_GEO;
        let counties = tree.get(region);
        if (!counties) tree.set(region, counties = new Set());
        counties.add(base.counties[base.county[i]] || UNKNOWN_GEO);
    }
    const out = {};
    for (const region of [...tree.keys()].sort((a, b) => a.localeCompare(b))) {
        out[region] = [...tree.get(region)].sort((a, b) => a.localeCompare(b));
    }
    return out;
}

// Lignes retenues par les filtres (pays, région, type, taille, difficulté,
// terrain, département), dans l'ordre du jeu — donc par date de placement.
// Chaque critère est la liste des libellés sélectionnés : absente
// (null/undefined) OU vide, il est inactif — vide = neutre.
//
// Valeurs vides : aligné sur le mode principal (filterFeaturesClientSide,
// filter_model.mjs) et la page Statistiques (filterMask) — sous sélection
// réelle, une cache sans valeur pour la dimension filtrée ne correspond à
// aucune valeur gardée : elle sort. La géographie (pays, région,
// département) est la seule exception : le libellé vide vaut la sentinelle
// UNKNOWN_GEO, sélectionnable en « Non renseigné » — une cache sans pays
// passe alors si « Non renseigné » est coché. Pour type, taille et D/T, le
// vide reste non sélectionnable (aucune option n'en est reconstruite).
//
// `selection.undatedMode` décide du sort des caches archivées sans date
// (status 2) : 'hide' (défaut) les exclut — sans date de disparition connue
// elles ne sont pas représentables sur une chronologie ; 'keep' les affiche
// jusqu'à la fin ; 'expire' les affiche avec une disparition au jour posé par
// setUndatedArchivedDelay (placement + quelques jours).
export function filterRows(base, selection = {}) {
    // (libellés choisis, colonne d'index, table de libellés, géo ?) par critère.
    // La géographie n'est plus dans les critères uniformes : sa sémantique
    // d'arbre (une région restreint son pays sans affecter les autres,
    // inclusion additive sinon — compileGeoFilter, filter_model.mjs) n'est
    // pas une liste blanche indépendante par dimension.
    const geoMatch = compileGeoFilter({
        countries: selection.countries,
        regions: selection.regions,
        counties: selection.counties,
    });
    const specs = [
        [selection.types, base.type, base.types],
        [selection.sizes, base.size, base.sizes],
        [selection.difficulties, base.difficulty, base.difficulties],
        [selection.terrains, base.terrain, base.terrains],
    ];
    const checks = [];
    for (const [picked, column, labels] of specs) {
        if (!Array.isArray(picked) || !picked.length) continue;
        if (!column) continue;
        checks.push({ set: new Set(picked.map(String)), column, labels: labels || [] });
    }
    const hideUndated = selection.undatedMode !== 'keep' && selection.undatedMode !== 'expire';
    // Recherche : sous-chaîne du code OU du nom, accents ignorés — même règle
    // que le mode principal (matchesSearch, filter_model.mjs), en colonnes.
    // Le nom est absent des bases anciennes : le code seul matche alors.
    const needle = normalizeSearchText(selection.search || '');
    const names = Array.isArray(base.name) ? base.name : null;
    const hideUndatedRows = base.status;
    const rows = new Int32Array(base.count);
    let n = 0;
    for (let i = 0; i < base.count; i++) {
        if (hideUndated && hideUndatedRows[i] === 2) continue;
        if (geoMatch && !geoMatch(
            base.countries[base.country[i]],
            base.regions[base.region[i]],
            base.counties ? base.counties[base.county[i]] : '',
        )) continue;
        let pass = true;
        for (const { set, column, labels } of checks) {
            const label = labels[column[i]];
            // Index hors table ou libellé vide : aucune valeur gardée ne
            // correspond, la ligne sort — même règle que
            // filterFeaturesClientSide.
            if (!set.has(label)) {
                pass = false; break;
            }
        }
        if (pass && needle) {
            pass = normalizeSearchText(base.code[i]).includes(needle)
                || (names != null && normalizeSearchText(names[i]).includes(needle));
        }
        if (pass) rows[n++] = i;
    }
    return rows.slice(0, n);
}

// Étendue [ouest, sud, est, nord] (degrés) des lignes `rows`, null si aucune.
// Une zone à cheval sur l'antiméridien (Fidji, Aléoutiennes…) donnerait,
// mesurée telle quelle, une étendue faisant presque le tour du globe : on
// mesure aussi les longitudes ramenées dans [0, 360[ et on garde l'étendue la
// plus étroite. L'est dépasse alors 180° (ex. [170, s, 190, n]), ce que la vue
// OpenLayers (wrapX) cadre sans peine.
export function lonLatExtentOf(base, rows) {
    if (!base || !rows || rows.length === 0) return null;
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    let west360 = Infinity, east360 = -Infinity;
    for (let k = 0; k < rows.length; k++) {
        const i = rows[k];
        const lon = base.lon[i];
        const lat = base.lat[i];
        const lon360 = lon < 0 ? lon + 360 : lon;
        if (lon < west) west = lon;
        if (lon > east) east = lon;
        if (lon360 < west360) west360 = lon360;
        if (lon360 > east360) east360 = lon360;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
    }
    // Strictement plus étroite seulement si des longitudes des deux signes
    // existent : l'ouest est alors une longitude positive, dans [0, 180[.
    return east360 - west360 < east - west
        ? [west360, south, east360, north]
        : [west, south, east, north];
}

// --- Chronologie --------------------------------------------------------------

// Événements par jour pour les lignes retenues. Les index produits (placed /
// archived) désignent la POSITION de la cache dans `rows`, c'est-à-dire dans
// le tableau de features construit dans le même ordre.
export function buildTimeline(base, rows) {
    const n = rows.length;
    let firstDay = Infinity;
    let lastDay = -Infinity;
    for (let k = 0; k < n; k++) {
        const i = rows[k];
        const p = base.placed[i];
        const a = base.archived[i];
        if (p < firstDay) firstDay = p;
        if (p > lastDay) lastDay = p;
        if (a !== EVO_NEVER_DAY && a > lastDay) lastDay = a;
    }
    if (n === 0) {
        firstDay = 0;
        lastDay = 0;
    }
    const span = lastDay - firstDay + 1;

    // Tri par comptage (O(n + jours)) : offsets de chaque jour dans *Order.
    const placedStart = new Int32Array(span + 1);
    const archivedStart = new Int32Array(span + 1);
    for (let k = 0; k < n; k++) {
        const i = rows[k];
        placedStart[base.placed[i] - firstDay + 1]++;
        const a = base.archived[i];
        if (a !== EVO_NEVER_DAY) archivedStart[a - firstDay + 1]++;
    }
    for (let d = 0; d < span; d++) {
        placedStart[d + 1] += placedStart[d];
        archivedStart[d + 1] += archivedStart[d];
    }
    const placedOrder = new Int32Array(placedStart[span]);
    const archivedOrder = new Int32Array(archivedStart[span]);
    const placedFill = placedStart.slice(0, span);
    const archivedFill = archivedStart.slice(0, span);
    for (let k = 0; k < n; k++) {
        const i = rows[k];
        placedOrder[placedFill[base.placed[i] - firstDay]++] = k;
        const a = base.archived[i];
        if (a !== EVO_NEVER_DAY) archivedOrder[archivedFill[a - firstDay]++] = k;
    }

    // Caches actives à la fin de chaque jour : placées ce jour-là ou avant, et
    // pas encore archivées (une cache archivée le jour J disparaît le jour J).
    const activeByDay = new Int32Array(span);
    let active = 0;
    let peakActive = 0;
    let maxEventsPerDay = 0;
    for (let d = 0; d < span; d++) {
        const placedToday = placedStart[d + 1] - placedStart[d];
        const archivedToday = archivedStart[d + 1] - archivedStart[d];
        active += placedToday - archivedToday;
        activeByDay[d] = active;
        if (active > peakActive) peakActive = active;
        if (placedToday + archivedToday > maxEventsPerDay) maxEventsPerDay = placedToday + archivedToday;
    }

    return {
        count: n,
        firstDay,
        lastDay,
        placedStart,
        placedOrder,
        archivedStart,
        archivedOrder,
        activeByDay,
        peakActive,
        maxEventsPerDay,
    };
}

// Caches actives à la fin du jour `day` (index depuis l'origin du jeu).
export function activeAt(timeline, day) {
    if (!timeline || timeline.count === 0 || !Number.isFinite(day)) return 0;
    if (day < timeline.firstDay) return 0;
    const d = Math.min(day, timeline.lastDay) - timeline.firstDay;
    return timeline.activeByDay[d];
}

// Valeur du compteur à la fin du jour `day` selon le mode choisi :
// 'active' (défaut) caches présentes à cette date, 'placed' et 'archived'
// cumuls des événements jusqu'à ce jour. Les cumuls se lisent directement
// dans les sommes préfixées placedStart/archivedStart.
export function counterAt(timeline, day, mode = 'active') {
    if (!timeline || timeline.count === 0 || !Number.isFinite(day)) return 0;
    if (mode !== 'placed' && mode !== 'archived') return activeAt(timeline, day);
    const span = timeline.lastDay - timeline.firstDay + 1;
    const offset = Math.max(0, Math.min(day - timeline.firstDay + 1, span));
    return (mode === 'placed' ? timeline.placedStart : timeline.archivedStart)[offset];
}

// Plus grande valeur atteinte par le compteur pendant l'animation :
// pic d'actives, ou total des événements pour les cumuls. Sert à réserver
// la largeur de la ligne d'infos (frames.js / overlay_canvas.js).
export function counterMaxFor(timeline, mode = 'active') {
    if (!timeline || timeline.count === 0) return 0;
    if (mode === 'placed' || mode === 'archived') {
        const sums = mode === 'placed' ? timeline.placedStart : timeline.archivedStart;
        return sums[timeline.lastDay - timeline.firstDay + 1];
    }
    return timeline.peakActive;
}

// Caches placées et archivées pendant les jours [fromDay, toDay] (bornes
// comprises) : vues sur les tableaux de la chronologie, sans copie.
export function eventsInRange(timeline, fromDay, toDay) {
    const empty = new Int32Array(0);
    if (!timeline || timeline.count === 0) return { placed: empty, archived: empty };
    const from = Math.max(fromDay, timeline.firstDay) - timeline.firstDay;
    const to = Math.min(toDay, timeline.lastDay) - timeline.firstDay;
    if (!(to >= from)) return { placed: empty, archived: empty };
    return {
        placed: timeline.placedOrder.subarray(timeline.placedStart[from], timeline.placedStart[to + 1]),
        archived: timeline.archivedOrder.subarray(timeline.archivedStart[from], timeline.archivedStart[to + 1]),
    };
}

// Nombre maximal d'événements (apparitions + disparitions) sur une fenêtre
// glissante de `windowDays` jours : ordre de grandeur des flashs affichés en
// même temps quand un flash dure `windowDays` jours d'animation.
export function maxEventsInWindow(timeline, windowDays) {
    if (!timeline || timeline.count === 0) return 0;
    const span = timeline.lastDay - timeline.firstDay + 1;
    const w = Math.max(1, Math.min(span, Math.ceil(Number(windowDays) || 1)));
    const events = (d) => (timeline.placedStart[d + 1] - timeline.placedStart[d])
        + (timeline.archivedStart[d + 1] - timeline.archivedStart[d]);
    let sum = 0;
    let best = 0;
    for (let d = 0; d < span; d++) {
        sum += events(d);
        if (d >= w) sum -= events(d - w);
        if (sum > best) best = sum;
    }
    return best;
}

// --- Horloge des variables de style -------------------------------------------
//
// Pendant une animation, `day` est le dernier jour affiché et `stepAt` l'instant
// (horloge des points) où il l'a été. Le temps écoulé depuis est plafonné à la
// durée d'un jour tant que les dates défilent : une pause fige les effets en
// cours au lieu de les laisser se terminer puis se rejouer à la reprise, et un
// rendu lent ne fait jamais « vieillir » les points plus vite que l'animation.
// Après le dernier jour, le plafond est levé pour que les effets se terminent.

export function createEvolutionClock() {
    return {
        running: false,
        fromDay: 0,
        day: 0,
        stepAt: 0,
        lastReached: false,
        restDay: 0,
    };
}

export function beginEvolution(clock, startDay, at) {
    clock.running = true;
    clock.fromDay = startDay;
    clock.day = startDay - 1;
    clock.stepAt = at;
    clock.lastReached = false;
}

export function stepEvolution(clock, day, at, isLast = false) {
    clock.day = day;
    clock.stepAt = at;
    clock.lastReached = !!isLast;
}

export function endEvolution(clock) {
    clock.running = false;
}

export function evolutionFrameVariables(clock, { now = 0, msPerDay = 1, stagger = false } = {}) {
    if (!clock.running) return staticEvolutionVariables(clock.restDay);
    const perDay = Math.max(1e-3, Number(msPerDay) || 1);
    const elapsed = Math.max(0, (Number(now) || 0) - clock.stepAt);
    return {
        evoDay: clock.day,
        evoIntraMs: clock.lastReached ? elapsed : Math.min(elapsed, perDay),
        evoFrom: clock.fromDay,
        evoMsPerDay: perDay,
        evoStagger: stagger ? 1 : 0,
    };
}
