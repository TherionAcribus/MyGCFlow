// Sources de la page Statistiques : données reçues → table d'événements en
// colonnes, prête pour chart_query.mjs. Module pur (ni DOM ni ECharts), testé
// par tests/js/chart_query.test.mjs.
//
// Une ligne = un événement daté (lot 1 : une trouvaille). Les rangées sans
// date valide sont écartées et comptées dans `undated`. Les dates sont des
// numéros de jour (jours depuis le 01/01/1970, sans fuseau : stats_model.mjs).

import { ageBucket, dayNumber, parseYmd, ymdOfDay } from './stats_model.mjs';
import { UNDATED_VISIBLE_DAYS, undatedArchiveMode } from './evolution_timeline.mjs';
import { displayPseudo } from './poses_names_model.mjs';

// Colonnes codées par dictionnaire dans le format serveur (stats_finds.py).
// `cache`, `finder` (Mes poses) et `county` (Évolution) : absentes des
// trouvailles, toujours inconnues dans findsTable. `zone_*` : ids de zones
// (zones.py, format v2 des trouvailles), lus par zone_model.mjs.
// `log_kind` (type de log, POSES_LOG_KINDS de poses_dataset.py),
// `newcomer` (« new » / « returning » : premier log du visiteur dans la
// source, ou non) et `first_find` (« ftf » : la première trouvaille de la
// cache, « later » : les suivantes ; rien hors des trouvailles) : Mes poses
// seulement.
export const ZONE_FIELDS = Object.freeze(['zone_country', 'zone_region', 'zone_subregion']);
export const DICT_FIELDS = Object.freeze([
    'cache_type', 'container', 'country', 'state', 'owner', 'cache', 'finder', 'county',
    'log_kind', 'newcomer', 'first_find', ...ZONE_FIELDS,
]);
// Fidélité d'un visiteur (Mes poses, colonne `loyalty`) : tranche du nombre
// de caches DIFFÉRENTES de la source sur lesquelles il a un log — l'indice
// est le nombre de bornes atteintes (1, 2, 3 à 5, 6 à 10, 11 à 20, 21 à 50,
// 51 et plus).
export const LOYALTY_LIMITS = Object.freeze([2, 3, 6, 11, 21, 51]);
export function loyaltyBand(caches) {
    let band = 0;
    while (band < LOYALTY_LIMITS.length && caches >= LOYALTY_LIMITS[band]) band++;
    return band;
}
export const SOURCE_KIND_VALUES = Object.freeze(['geocache', 'lab']);

const NO_VALUE = -1;

// Jour de semaine ISO (lundi = 1 … dimanche = 7) d'un numéro de jour : le
// 01/01/1970 (jour 0) était un jeudi.
export function isoWeekday(day) {
    return ((((day + 3) % 7) + 7) % 7) + 1;
}

// Numéro de semaine ISO 8601 (1 à 53) : la semaine du jeudi.
export function isoWeek(day) {
    const thursday = day - isoWeekday(day) + 4;
    const { y } = ymdOfDay(thursday);
    return Math.floor((thursday - dayNumber({ y, m: 1, d: 1 })) / 7) + 1;
}

// Lundi de la semaine d'un jour (clé de la dimension « semaine »).
export function weekStart(day) {
    return day - isoWeekday(day) + 1;
}

// Case du jour dans une année bissextile (1 à 366) : le 1ᵉʳ mars est toujours
// la case 61, le 29 février la case 60 — les années se superposent jour pour
// jour, une année ordinaire laisse simplement la case 60 vide.
const LEAP_MONTH_START = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
export function dayOfYearSlot(m, d) {
    return LEAP_MONTH_START[m - 1] + d;
}

// Trouvailles du format serveur (`GET /api/stats/finds`) → table.
export function findsTable(payload) {
    const count = Number.isInteger(payload?.count) ? payload.count : 0;
    const col = (name) => (Array.isArray(payload?.[name]) ? payload[name] : []);
    const dates = col('date');

    const keep = [];
    let undated = 0;
    const parsed = [];
    for (let i = 0; i < count; i++) {
        const ymd = parseYmd(dates[i]);
        if (ymd) {
            keep.push(i);
            parsed.push(ymd);
        } else {
            undated++;
        }
    }

    const n = keep.length;
    const table = {
        source: 'finds',
        n,
        undated,
        day: new Int32Array(n),
        y: new Int16Array(n),
        m: new Uint8Array(n),
        d: new Uint8Array(n),
        weekday: new Uint8Array(n),
        week: new Uint8Array(n),
        doy: new Uint16Array(n),
        published: new Float64Array(n),
        publishedYear: new Int16Array(n),
        age: new Int8Array(n),
        ageDays: new Float64Array(n),
        // Une trouvaille ne « cesse » pas : pas de fin (mesure « actives »).
        endDay: new Float64Array(n).fill(NaN),
        kind: new Uint8Array(n),
        difficulty: new Float64Array(n),
        terrain: new Float64Array(n),
        // Position (degrés ; NaN sans position) : niveau « grille » des cartes.
        lat: new Float64Array(n),
        lon: new Float64Array(n),
        code: new Array(n),
        attributes: new Array(n),
        dicts: {
            attribute: Array.isArray(payload?.dicts?.attribute) ? payload.dicts.attribute : [],
        },
        extent: null,
    };
    for (const field of DICT_FIELDS) {
        table[field] = new Int32Array(n);
        table.dicts[field] = Array.isArray(payload?.dicts?.[field]) ? payload.dicts[field] : [];
    }

    const published = col('published');
    const kind = col('kind');
    const code = col('code');
    const difficulty = col('difficulty');
    const terrain = col('terrain');
    const lats = col('lat');
    const lons = col('lon');
    const attributes = col('attributes');
    const dictCols = Object.fromEntries(DICT_FIELDS.map((f) => [f, col(f)]));
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

    let first = Infinity;
    let last = -Infinity;
    for (let r = 0; r < n; r++) {
        const i = keep[r];
        const ymd = parsed[r];
        const day = dayNumber(ymd);
        table.day[r] = day;
        table.y[r] = ymd.y;
        table.m[r] = ymd.m;
        table.d[r] = ymd.d;
        table.weekday[r] = isoWeekday(day);
        table.week[r] = isoWeek(day);
        table.doy[r] = dayOfYearSlot(ymd.m, ymd.d);
        if (day < first) first = day;
        if (day > last) last = day;

        const pub = parseYmd(published[i]);
        table.published[r] = pub ? dayNumber(pub) : NaN;
        table.publishedYear[r] = pub ? pub.y : 0;
        const bucket = pub ? ageBucket(pub, ymd) : null;
        table.age[r] = bucket === null ? NO_VALUE : bucket;
        table.ageDays[r] = pub && day >= table.published[r] ? day - table.published[r] : NaN;

        table.kind[r] = kind[i] === 1 ? 1 : 0;
        table.code[r] = typeof code[i] === 'string' && code[i] ? code[i] : null;
        table.difficulty[r] = num(difficulty[i]);
        table.terrain[r] = num(terrain[i]);
        table.lat[r] = num(lats[i]);
        table.lon[r] = num(lons[i]);
        table.attributes[r] = Array.isArray(attributes[i]) ? attributes[i] : [];
        for (const field of DICT_FIELDS) {
            const idx = dictCols[field][i];
            table[field][r] = Number.isInteger(idx) && idx >= 0 && idx < table.dicts[field].length ? idx : NO_VALUE;
        }
    }
    if (n) table.extent = { first, last };
    return table;
}

// ---------------------------------------------------------------------------
// Autres sources (lot 4)
// ---------------------------------------------------------------------------
//
// Chaque source est ramenée à des enregistrements { day, … } puis à la même
// table que les trouvailles (tableFromRecords). Propriétés absentes d'une
// source : valeur inconnue (-1 / NaN), et chart_spec.mjs › sourceDimensions
// ne propose pas la dimension.
//
//   dnfTable(payload)        GET /api/stats/dnf : un enregistrement
//                            par DNF (dnf_dates de chaque cache)
//   ownedTable(payload)      GET /api/stats/owned : un par cache
//                            posée, au jour de sa pose ; endDay = archivage
//   posesTables(payload)     GET /api/poses/data : { received, dnf,
//                            favorites, logs } — un par log reçu (logs :
//                            tous les logs, de tous types)
//   evolutionTables(payload, { undatedMode })
//                            GET /api/evolution/datasets/<id>/data :
//                            { placed, archived }

const isoDay = (value) => {
    const ymd = parseYmd(value);
    return ymd ? dayNumber(ymd) : NaN;
};

// 1 / 0 / null (ou true / false) → 1 / 0 / −1.
const flagOf = (value) => (value === 1 || value === true ? 1 : value === 0 || value === false ? 0 : -1);

const numberOr = (value) => {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    return typeof n === 'number' && Number.isFinite(n) ? n : NaN;
};

// Faits calendaires d'un jour, mémorisés : un gros jeu (Évolution : plus de
// 460 000 caches) n'a que quelques milliers de jours distincts, et le calcul
// de l'année et de la semaine ISO (objets Date) dominait la conversion.
const dayFactsCache = new Map();
const DAY_FACTS_MAX = 200000;

function dayFacts(day) {
    let facts = dayFactsCache.get(day);
    if (facts === undefined) {
        const { y, m, d } = ymdOfDay(day);
        facts = { y, m, d, weekday: isoWeekday(day), week: isoWeek(day), doy: dayOfYearSlot(m, d) };
        if (dayFactsCache.size >= DAY_FACTS_MAX) dayFactsCache.clear();
        dayFactsCache.set(day, facts);
    }
    return facts;
}

// Table vide de `n` lignes (mêmes colonnes que findsTable).
function allocTable(n, { source, undated = 0 }) {
    const table = {
        source,
        n,
        undated,
        day: new Int32Array(n),
        y: new Int16Array(n),
        m: new Uint8Array(n),
        d: new Uint8Array(n),
        weekday: new Uint8Array(n),
        week: new Uint8Array(n),
        doy: new Uint16Array(n),
        published: new Float64Array(n),
        publishedYear: new Int16Array(n),
        age: new Int8Array(n),
        ageDays: new Float64Array(n),
        endDay: new Float64Array(n),
        kind: new Uint8Array(n),
        difficulty: new Float64Array(n),
        terrain: new Float64Array(n),
        lat: new Float64Array(n).fill(NaN),
        lon: new Float64Array(n).fill(NaN),
        // Relevés d'un export Évolution (format v6) : points favoris,
        // trouvailles, altitude (NaN = inconnu) ; Premium, défi (1 / 0, −1 =
        // inconnu). Inconnus partout ailleurs.
        favorites: new Float64Array(n).fill(NaN),
        finds: new Float64Array(n).fill(NaN),
        elevation: new Float64Array(n).fill(NaN),
        premium: new Int8Array(n).fill(-1),
        challenge: new Int8Array(n).fill(-1),
        // Trouvaille portant un point favori (Mes poses : 1 / 0, −1 = sans
        // objet — un DNF, une note…) : taux de favoris (chart_query.mjs ›
        // meanAccessor, champ `fav_rate`).
        fav: new Int8Array(n).fill(-1),
        // Fidélité du visiteur (LOYALTY_LIMITS), −1 = inconnue.
        loyalty: new Int8Array(n).fill(-1),
        code: new Array(n),
        attributes: new Array(n),
        dicts: { attribute: [] },
        extent: null,
    };
    for (const field of DICT_FIELDS) {
        table[field] = new Int32Array(n);
        table.dicts[field] = [];
    }
    return table;
}

// Jour de l'événement (et ses faits calendaires) + date de publication
// (`pub` : numéro de jour ou NaN) et ce qui en dépend (âge, année).
function writeDates(table, r, day, pub) {
    const facts = dayFacts(day);
    table.day[r] = day;
    table.y[r] = facts.y;
    table.m[r] = facts.m;
    table.d[r] = facts.d;
    table.weekday[r] = facts.weekday;
    table.week[r] = facts.week;
    table.doy[r] = facts.doy;
    table.published[r] = pub;
    if (Number.isFinite(pub)) {
        const pubFacts = dayFacts(pub);
        table.publishedYear[r] = pubFacts.y;
        const bucket = ageBucket(pubFacts, facts);
        table.age[r] = bucket === null ? NO_VALUE : bucket;
        table.ageDays[r] = day >= pub ? day - pub : NaN;
    } else {
        table.publishedYear[r] = 0;
        table.age[r] = NO_VALUE;
        table.ageDays[r] = NaN;
    }
}

// Libellés d'une colonne texte → index dans le dictionnaire de la table, dans
// l'ordre de première apparition ('' ou absent = inconnu).
function dictEncoder(table, field) {
    const index = new Map();
    const list = table.dicts[field];
    return (raw) => {
        const value = raw === null || raw === undefined ? '' : String(raw).trim();
        if (!value) return NO_VALUE;
        let idx = index.get(value);
        if (idx === undefined) {
            idx = list.length;
            index.set(value, idx);
            list.push(value);
        }
        return idx;
    };
}

// Durée de vie d'une ligne : tranche et jours de `day` à `end` (sans fin
// connue : aucune — la cache est encore active).
function writeLifetime(table, r, day, end) {
    if (Number.isFinite(end)) {
        const bucket = ageBucket(dayFacts(day), dayFacts(end));
        table.age[r] = bucket === null ? NO_VALUE : bucket;
        table.ageDays[r] = end >= day ? end - day : NaN;
    } else {
        table.age[r] = NO_VALUE;
        table.ageDays[r] = NaN;
    }
}

// Enregistrements → table (mêmes colonnes que findsTable). Champs d'un
// enregistrement : day (numéro de jour, requis), published (jour ou NaN),
// endDay (jour où l'élément cesse d'être actif, ou NaN), kind (0 géocache,
// 1 Lab), code, difficulty, terrain, attributes ([] ) et les champs texte de
// DICT_FIELDS ('' ou absent = inconnu). `lifetimeToEnd` : `age` / `ageDays`
// = durée de vie, de `day` (la pose) à `endDay` (l'archivage), comme les
// caches publiées d'un jeu Évolution (evolutionTable).
export function tableFromRecords(records, { source = 'records', lifetimeToEnd = false } = {}) {
    const rows = records.filter((r) => Number.isFinite(r.day));
    const n = rows.length;
    const table = allocTable(n, { source, undated: records.length - n });
    const encoders = DICT_FIELDS.map((field) => [field, dictEncoder(table, field)]);
    let first = Infinity;
    let last = -Infinity;
    for (let r = 0; r < n; r++) {
        const rec = rows[r];
        const day = rec.day;
        writeDates(table, r, day, Number.isFinite(rec.published) ? rec.published : NaN);
        if (day < first) first = day;
        if (day > last) last = day;
        // Un archivage prolonge l'étendue : « toutes les données » doit
        // couvrir la disparition de la dernière cache.
        if (Number.isFinite(rec.endDay) && rec.endDay > last) last = rec.endDay;
        table.endDay[r] = Number.isFinite(rec.endDay) ? rec.endDay : NaN;
        if (lifetimeToEnd) writeLifetime(table, r, day, table.endDay[r]);
        table.kind[r] = rec.kind === 1 ? 1 : 0;
        table.code[r] = rec.code || null;
        table.difficulty[r] = numberOr(rec.difficulty);
        table.terrain[r] = numberOr(rec.terrain);
        table.lat[r] = numberOr(rec.lat);
        table.lon[r] = numberOr(rec.lon);
        table.favorites[r] = numberOr(rec.favorites);
        table.finds[r] = numberOr(rec.finds);
        table.elevation[r] = numberOr(rec.elevation);
        table.premium[r] = flagOf(rec.premium);
        table.challenge[r] = flagOf(rec.challenge);
        table.fav[r] = flagOf(rec.fav);
        table.loyalty[r] = Number.isInteger(rec.loyalty) && rec.loyalty >= 0 ? rec.loyalty : -1;
        table.attributes[r] = [];
        for (const [field, encode] of encoders) table[field][r] = encode(rec[field]);
    }
    if (n) table.extent = { first, last };
    return table;
}

// Propriétés communes d'une feature (DNF, caches posées).
function featureRecord(props) {
    return {
        published: isoDay(props.published_date),
        code: props.gc_code || props.record_uid || null,
        difficulty: props.difficulty,
        terrain: props.terrain,
        cache_type: props.cache_type,
        container: props.container,
        country: props.country,
        state: props.state,
        owner: props.owner,
        // Caches posées (/api/stats/owned) : position et ids de zones.
        lat: props.lat,
        lon: props.lon,
        zone_country: props.zone_country,
        zone_region: props.zone_region,
        zone_subregion: props.zone_subregion,
    };
}

// Mes DNF : un enregistrement par log « Didn't find it ».
export function dnfTable(payload) {
    const records = [];
    for (const feature of payload?.features || []) {
        const props = feature?.properties || {};
        const base = featureRecord(props);
        const dates = Array.isArray(props.dnf_dates) && props.dnf_dates.length ? props.dnf_dates : [props.date_find];
        for (const date of dates) records.push({ ...base, day: isoDay(date) });
    }
    return tableFromRecords(records, { source: 'dnf' });
}

// Jour où une cache posée cesse d'être active : son dernier passage à
// l'état archivé (2), s'il est encore archivé à la fin de l'historique.
function archivedDay(states) {
    if (!Array.isArray(states) || !states.length) return NaN;
    const lastChange = states[states.length - 1];
    return lastChange?.[1] === 2 ? isoDay(lastChange[0]) : NaN;
}

// Mes caches posées : un enregistrement par cache, au jour de sa pose. Le
// propriétaire est le joueur : pas de colonne « propriétaire ». `age` /
// `ageDays` = durée de vie (de la pose au dernier archivage), comme les
// caches publiées d'un jeu Évolution : dimensions `lifetime` et `status`.
export function ownedTable(payload) {
    const records = (payload?.features || []).map((feature) => {
        const props = feature?.properties || {};
        return {
            ...featureRecord(props),
            owner: null,
            published: NaN,
            day: isoDay(props.date_find),
            endDay: archivedDay(props.owner_states),
        };
    });
    return tableFromRecords(records, { source: 'owned', lifetimeToEnd: true });
}

// Mes poses : un enregistrement par log reçu sur une cache posée — les
// trouvailles, les DNF et les favoris (trouvaille portant un favori) — et
// `logs` : TOUS les logs des caches (publication, notes, alertes,
// entretiens, désactivations, archivages…, ceux du poseur compris), avec
// leur type (`log_kind`, POSES_LOG_KINDS de poses_dataset.py).
// Le trouveur suit la préférence de confidentialité `poses_names_privacy`
// (mêmes formes que les panneaux de la page Mes poses : initiales, libellé
// masqué et exclusions, avec le discriminant stable « #n » — indice de
// l'auteur dans la charge utile — pour garder des comptes exacts). Sans
// `privacy` (ou mode « show » sans exclusion), le pseudo reste en clair.
//
// Propriétés de la cache portées par chaque log : `published` (son
// apparition : année de pose, âge de la cache au log), `endDay` (son
// archivage, s'il dure encore : statut actuel), position et zones (format
// v3 de la charge utile). `newcomer` : « new » pour le premier log du
// visiteur dans la source (sa première trouvaille, son premier DNF, son
// premier favori), « returning » ensuite — compté sur l'identité de
// l'auteur, jamais sur le pseudo affiché. `fav` : 1 / 0 sur une trouvaille
// (taux de favoris), sans objet ailleurs. `first_find` : « ftf » pour la
// première trouvaille de chaque cache (ordre des logs : jour puis log_id),
// « later » pour les suivantes. `loyalty` : la tranche de fidélité de
// l'auteur dans la source (loyaltyBand du nombre de caches différentes qu'il
// y a loguées, sur tout l'historique — pas sur la période affichée).
//
// Identité d'une cache : son CODE GC (2026-12-13). La dimension et le
// filtre `cache` ont pour valeurs des codes — un renommage ne casse aucun
// filtre enregistré, deux homonymes ne se mélangent jamais. Le nom affiché
// vient de `cacheNames` (les quatre tables, même objet : code → libellé de
// `posesCacheLabels`, « Nom (GCXXXXX) » pour deux caches homonymes), lu par
// chart_labels.mjs (`cacheName`). Une cache sans code garde son libellé
// comme clé.
//
// `lifelines` (les quatre tables, même objet) : la vie de chaque cache pour
// la frise (forme `lifeline`) — clé de la dimension `cache` (son code) →
// { code, name, start, end, segments }. `start` = apparition, `end` =
// archivage (NaN : encore en place) ; `segments` = [début, fin, état] (0
// active, 1 désactivée, 2 archivée puis désarchivée ; fin NaN = jusqu'au
// bout), tirés des changements d'état (`st`) de la charge utile.

// Libellé affiché de chaque cache d'une charge « Mes poses » : son nom, à
// défaut son code. Deux caches de même nom sont distinguées par leur code
// (« Nom (GCXXXXX) ») — sinon la seconde manquait dans la frise et les deux
// fusionnaient dans la dimension `cache`. Pas de suffixe quand le libellé
// est déjà le code (pas de nom) ni quand le code manque.
export function posesCacheLabels(payload) {
    const count = Number.isInteger(payload?.count) ? payload.count : 0;
    const base = Array.from({ length: count }, (_, k) => payload.name?.[k] || payload.code?.[k] || '');
    const occurrences = new Map();
    for (const label of base) occurrences.set(label, (occurrences.get(label) || 0) + 1);
    return base.map((label, k) => {
        const code = payload.code?.[k];
        if (!label || occurrences.get(label) < 2 || !code || label === code) return label;
        return `${label} (${code})`;
    });
}

// Clé de chaque cache d'une charge « Mes poses » dans la dimension `cache` :
// son code GC, à défaut son libellé.
export function posesCacheKeys(payload) {
    const labels = posesCacheLabels(payload);
    return labels.map((label, k) => payload.code?.[k] || label);
}

// Noms affichés des caches : clé (code) → libellé.
export function posesCacheNames(payload) {
    const out = new Map();
    if (!payload || !Number.isInteger(payload.count)) return out;
    const labels = posesCacheLabels(payload);
    posesCacheKeys(payload).forEach((key, k) => { if (key && !out.has(key)) out.set(key, labels[k] || key); });
    return out;
}

export function posesLifelines(payload) {
    const out = new Map();
    if (!payload || !Number.isInteger(payload.count) || !payload.count) return out;
    const origin = isoDay(payload.origin);
    const labels = posesCacheLabels(payload);
    const keys = posesCacheKeys(payload);
    const changes = Array.from({ length: payload.count }, () => []);
    const st = payload.st || {};
    for (let i = 0; i < (st.day?.length || 0); i++) {
        const k = st.cache?.[i];
        if (changes[k]) changes[k].push([origin + st.day[i], st.state?.[i]]);
    }
    for (let k = 0; k < payload.count; k++) {
        const key = keys[k];
        if (!key || out.has(key)) continue;
        const start = origin + payload.placed[k];
        const archived = payload.archived?.[k];
        const end = Number.isInteger(archived) && archived >= 0 ? origin + archived : NaN;
        const segments = [];
        let from = start;
        let state = 0;
        for (const [day, next] of changes[k].sort((a, b) => a[0] - b[0])) {
            const at = Math.max(day, start);
            if (at > from) segments.push([from, at, state]);
            if (at >= from) from = at;
            state = next === 1 || next === 2 ? next : 0;
        }
        // Après l'archivage définitif : plus rien à dessiner.
        if (!(Number.isFinite(end) && state === 2 && from >= end)) segments.push([from, end, state]);
        out.set(key, { code: payload.code?.[k] || null, name: labels[k] || key, start, end, segments });
    }
    return out;
}

export function posesTables(payload, { privacy = null, hiddenLabel = '…' } = {}) {
    const empty = (source) => tableFromRecords([], { source });
    const none = () => ({
        received: empty('poses.received'), dnf: empty('poses.dnf'),
        favorites: empty('poses.favorites'), logs: empty('poses.logs'),
    });
    if (!payload || !Number.isInteger(payload.count) || !payload.count || !payload.ev) return none();
    const origin = isoDay(payload.origin);
    const kinds = Array.isArray(payload.logKinds) ? payload.logKinds : [];
    const FIND = kinds.indexOf('find');
    const DNF = kinds.indexOf('dnf');
    const dict = (list, i) => (Array.isArray(list) && i >= 0 ? list[i] : '');
    const at = (key, k) => (Array.isArray(payload[key]) ? payload[key][k] : undefined);
    const keys = posesCacheKeys(payload);
    const caches = Array.from({ length: payload.count }, (_, k) => {
        const archived = at('archived', k);
        return {
            code: payload.code?.[k] || null,
            cache: keys[k],
            published: origin + payload.placed[k],
            endDay: Number.isInteger(archived) && archived >= 0 ? origin + archived : NaN,
            cache_type: dict(payload.types, payload.type?.[k]),
            container: dict(payload.sizes, payload.size?.[k]),
            difficulty: dict(payload.difficulties, payload.difficulty?.[k]),
            terrain: dict(payload.terrains, payload.terrain?.[k]),
            country: dict(payload.countries, payload.country?.[k]),
            state: dict(payload.regions, payload.region?.[k]),
            lat: at('lat', k),
            lon: at('lon', k),
            zone_country: at('zone_country', k),
            zone_region: at('zone_region', k),
            zone_subregion: at('zone_subregion', k),
        };
    });
    const out = { received: [], dnf: [], favorites: [], logs: [] };
    const ev = payload.ev;
    // Forme affichable du pseudo selon la confidentialité ; le discriminant
    // « #n » distingue les formes non uniques (mêmes initiales, masqués,
    // exclus) pour que les comptes « par trouveur » restent exacts.
    const finderOf = (authorIndex) => {
        const raw = dict(payload.authors, authorIndex);
        if (!raw) return '';
        const shown = displayPseudo(raw, privacy, hiddenLabel);
        if (shown === raw) return raw;
        return `${shown || hiddenLabel} #${authorIndex + 1}`;
    };
    // Auteurs déjà vus, par source (les logs arrivent triés par jour).
    const seen = { received: new Set(), dnf: new Set(), favorites: new Set(), logs: new Set() };
    // Caches déjà trouvées (premier trouveur).
    const found = new Set();
    const push = (list, record, author) => {
        let newcomer = '';
        if (Number.isInteger(author) && author >= 0) {
            newcomer = seen[list].has(author) ? 'returning' : 'new';
            seen[list].add(author);
        }
        out[list].push({ ...record, newcomer });
    };
    for (let i = 0; i < ev.day.length; i++) {
        const base = caches[ev.cache[i]];
        if (!base) continue;
        const author = ev.author?.[i];
        const isFind = ev.kind[i] === FIND;
        let firstFind = '';
        if (isFind) {
            firstFind = found.has(ev.cache[i]) ? 'later' : 'ftf';
            found.add(ev.cache[i]);
        }
        const record = {
            ...base,
            day: origin + ev.day[i],
            finder: finderOf(author),
            log_kind: kinds[ev.kind[i]] || '',
            fav: isFind ? (ev.fav?.[i] ? 1 : 0) : null,
            first_find: firstFind,
            author: Number.isInteger(author) && author >= 0 ? author : null,
        };
        push('logs', record, author);
        if (isFind) {
            push('received', record, author);
            if (ev.fav?.[i]) push('favorites', record, author);
        } else if (ev.kind[i] === DNF) {
            push('dnf', record, author);
        }
    }
    // Fidélité : caches différentes de chaque auteur, source par source.
    for (const list of Object.values(out)) {
        const cachesOf = new Map();
        for (const record of list) {
            if (record.author === null) continue;
            let set = cachesOf.get(record.author);
            if (!set) cachesOf.set(record.author, set = new Set());
            set.add(record.code);
        }
        for (const record of list) {
            record.loyalty = record.author === null ? -1 : loyaltyBand(cachesOf.get(record.author).size);
        }
    }
    const lifelines = posesLifelines(payload);
    const cacheNames = posesCacheNames(payload);
    const tables = {
        received: tableFromRecords(out.received, { source: 'poses.received' }),
        dnf: tableFromRecords(out.dnf, { source: 'poses.dnf' }),
        favorites: tableFromRecords(out.favorites, { source: 'poses.favorites' }),
        logs: tableFromRecords(out.logs, { source: 'poses.logs' }),
    };
    for (const table of Object.values(tables)) {
        table.lifelines = lifelines;
        table.cacheNames = cacheNames;
    }
    return tables;
}

// Jeu Évolution : les caches publiées (au jour de publication, actives
// jusqu'à leur archivage) et les archivages datés. Une cache archivée sans
// date d'archivage suit le réglage de la page Évolution (`undatedMode`,
// préférence `evolution_undated_archives`), pour que la page Statistiques
// compte comme la carte (evolution_timeline.mjs › filterRows) :
//   'hide'   (défaut) écartée des deux tables ;
//   'keep'   publiée, active jusqu'au bout, jamais archivée ;
//   'expire' publiée, archivée UNDATED_VISIBLE_DAYS jours après son
//            placement (archivage compté ce jour-là).
// Leur nombre est noté `undatedArchived` sur la table des publiées, avec le
// mode appliqué (`undatedMode`), pour la note de périmètre.
// `snapshotDay` (les deux tables) : jour de l'export le plus récent du jeu
// (`meta.snapshotDate`, colonne « Ajouté »), NaN s'il est inconnu — le
// « présent » du jeu : la page y arrête ses périodes en cours.
//
// Conversion directe des colonnes du serveur, sans enregistrement
// intermédiaire : un jeu national dépasse 460 000 caches (≈ 500 ms par la
// voie des enregistrements). Résultat identique à tableFromRecords sur les
// mêmes données (vérifié par chart_query.test.mjs).
const EVO_DICTS = Object.freeze([
    ['cache_type', 'types', 'type'],
    ['container', 'sizes', 'size'],
    ['country', 'countries', 'country'],
    ['state', 'regions', 'region'],
    ['county', 'counties', 'county'],
    // Propriétaire (format v5).
    ['owner', 'owners', 'owner'],
    // Ids de zones (evolution_store.py, format v3 ; '' = hors carte).
    ['zone_country', 'zone_countries', 'zone_country'],
    ['zone_region', 'zone_regions', 'zone_region'],
    ['zone_subregion', 'zone_subregions', 'zone_subregion'],
]);
const EVO_DICT_FIELDS = new Set(EVO_DICTS.map(([field]) => field));

// Colonnes de dates d'une ligne Évolution : `published` = jour de pose (les
// deux tables : « année de publication », cohortes), et `age` / `ageDays` =
// DURÉE DE VIE — de la pose à l'archivage (dimension et moyenne `lifetime`,
// chart_spec.mjs ; la dimension `age` n'est pas proposée pour Évolution).
// Sur les archivages, c'est l'âge au jour de la ligne ; sur les publiées,
// l'écart jusqu'à `endDay`, sans valeur pour une cache encore active.
function evolutionTable(payload, rows, { source, dayOf, endOf, placedOf, lifetimeToEnd = false, lastFoundOf = () => NaN }) {
    const n = rows.length;
    const table = allocTable(n, { source });
    // Dernière trouvaille (format v8 ; NaN = jamais trouvée ou inconnue) et
    // pourcentage de favoris : `since_last` (chart_query.mjs) lit la première
    // comme dernier signe de vie, la seconde sert de mesure et de dimension.
    table.lastFound = new Float64Array(n).fill(NaN);
    table.fav_percent = new Float64Array(n).fill(NaN);
    // Index du serveur → index de la table, dans l'ordre de première
    // apparition (libellés vides ou en double après nettoyage fusionnés,
    // comme le ferait tableFromRecords).
    const remaps = EVO_DICTS.map(([field, listKey, colKey]) => {
        const list = Array.isArray(payload[listKey]) ? payload[listKey] : [];
        const encode = dictEncoder(table, field);
        const memo = new Int32Array(list.length).fill(-2);
        const column = Array.isArray(payload[colKey]) ? payload[colKey] : [];
        const remap = (i) => {
            if (!(i >= 0 && i < list.length)) return NO_VALUE;
            if (memo[i] === -2) memo[i] = encode(list[i]);
            return memo[i];
        };
        return [table[field], column, remap];
    });
    const numbers = (list) => (Array.isArray(list) ? list.map(numberOr) : []);
    const difficulties = numbers(payload.difficulties);
    const terrains = numbers(payload.terrains);
    const difficulty = Array.isArray(payload.difficulty) ? payload.difficulty : [];
    const terrain = Array.isArray(payload.terrain) ? payload.terrain : [];
    const code = Array.isArray(payload.code) ? payload.code : [];
    const lats = Array.isArray(payload.lat) ? payload.lat : [];
    const lons = Array.isArray(payload.lon) ? payload.lon : [];
    const column = (key) => (Array.isArray(payload[key]) ? payload[key] : []);
    const favorites = column('favorites');
    const finds = column('finds');
    const elevation = column('elevation');
    const premium = column('premium');
    const challenge = column('challenge');
    const favPercent = column('fav_percent');
    // Jamais modifiée : une seule liste vide pour toutes les lignes.
    const noAttributes = Object.freeze([]);
    // Identité de la cache (dimension et filtre `cache`, classements) : son
    // code GC, encodé comme les autres dictionnaires — la clé de groupement
    // est le code lui-même (chart_query.mjs › keyAccessor), le nom affiché
    // vient de `cacheNames` posé par evolutionTables.
    const encodeCache = dictEncoder(table, 'cache');
    for (const field of DICT_FIELDS) {
        if (!EVO_DICT_FIELDS.has(field) && field !== 'cache') table[field].fill(NO_VALUE);
    }
    let first = Infinity;
    let last = -Infinity;
    for (let r = 0; r < n; r++) {
        const k = rows[r];
        const day = dayOf(k);
        writeDates(table, r, day, placedOf(k));
        const end = endOf(k);
        table.endDay[r] = end;
        if (lifetimeToEnd) writeLifetime(table, r, day, end);
        if (day < first) first = day;
        if (day > last) last = day;
        if (Number.isFinite(end) && end > last) last = end;
        table.code[r] = code[k] || null;
        table.cache[r] = encodeCache(code[k]);
        table.difficulty[r] = difficulties[difficulty[k]] ?? NaN;
        table.terrain[r] = terrains[terrain[k]] ?? NaN;
        table.lat[r] = numberOr(lats[k]);
        table.lon[r] = numberOr(lons[k]);
        table.favorites[r] = numberOr(favorites[k]);
        table.finds[r] = numberOr(finds[k]);
        table.elevation[r] = numberOr(elevation[k]);
        table.premium[r] = flagOf(premium[k]);
        table.challenge[r] = flagOf(challenge[k]);
        table.lastFound[r] = lastFoundOf(k);
        table.fav_percent[r] = numberOr(favPercent[k]);
        table.attributes[r] = noAttributes;
        for (const [target, column, remap] of remaps) target[r] = remap(column[k]);
    }
    if (n) table.extent = { first, last };
    return table;
}

export function evolutionTables(payload, { undatedMode = 'hide' } = {}) {
    const mode = undatedArchiveMode(undatedMode);
    const valid = Boolean(payload) && Number.isInteger(payload.count);
    const count = valid ? payload.count : 0;
    const origin = valid ? isoDay(payload.origin) : NaN;
    const col = (key) => (valid && Array.isArray(payload[key]) ? payload[key] : []);
    const placedCol = col('placed');
    const archivedCol = col('archived');
    const status = col('status');
    const placedDay = (k) => origin + placedCol[k];
    // Archivée sans date (status 2) : seul le mode « expire » lui donne un
    // jour de disparition.
    const undatedArchived = (k) => status[k] === 2;
    // Archivage antérieur à la pose (donnée incohérente) : ramené à la pose,
    // comme sur la carte (evolution_timeline.mjs › buildEvolutionBase) —
    // sinon la cache comptait −1 active entre les deux dates.
    const archivedDay = (k) => {
        if (archivedCol[k] >= 0) return origin + Math.max(archivedCol[k], placedCol[k]);
        return mode === 'expire' && undatedArchived(k) ? placedDay(k) + UNDATED_VISIBLE_DAYS : NaN;
    };
    // Publiées : les caches à date valide ; archivages : ceux datés.
    const placedRows = [];
    const archivedRows = [];
    let undated = 0;
    let undatedCount = 0;
    for (let k = 0; k < count; k++) {
        if (undatedArchived(k)) {
            undatedCount++;
            if (mode === 'hide') continue;
        }
        if (Number.isFinite(placedDay(k))) placedRows.push(k);
        else undated++;
        if (Number.isFinite(archivedDay(k))) archivedRows.push(k);
    }
    const source = valid ? payload : {};
    // Dernière trouvaille : jours depuis l'origine dans la charge (−1 =
    // inconnue), convertie en jour absolu comme les autres dates.
    const lastFoundCol = col('last_found');
    const lastFoundOf = (k) => (lastFoundCol[k] >= 0 ? origin + lastFoundCol[k] : NaN);
    const placed = evolutionTable(source, placedRows, {
        source: 'evolution',
        dayOf: placedDay,
        endOf: archivedDay,
        placedOf: placedDay,
        lifetimeToEnd: true,
        lastFoundOf,
    });
    placed.undated = undated;
    placed.undatedArchived = undatedCount;
    placed.undatedMode = mode;
    const archived = evolutionTable(source, archivedRows, {
        source: 'evolution:archived',
        dayOf: archivedDay,
        endOf: () => NaN,
        placedOf: placedDay,
        lastFoundOf,
    });
    const snapshotDay = valid ? isoDay(payload.meta?.snapshotDate) : NaN;
    placed.snapshotDay = snapshotDay;
    archived.snapshotDay = snapshotDay;
    // Noms des caches (format v7) : code GC → nom, lu par chart_labels.mjs
    // (`cacheName`, fusionné dans stats_page_data.js comme ceux de Mes
    // poses). Absents d'une charge plus ancienne : le code s'affiche seul.
    const names = valid && Array.isArray(payload.name) ? payload.name : [];
    const codes = col('code');
    const cacheNames = new Map();
    for (let k = 0; k < count; k++) {
        if (codes[k] && names[k]) cacheNames.set(codes[k], names[k]);
    }
    placed.cacheNames = cacheNames;
    archived.cacheNames = cacheNames;
    // Caches qui ont des relevés de l'export (favoris, altitude…) : 0 =
    // exports importés avant leur prise en compte, à réimporter.
    const extras = valid && Number.isInteger(payload.meta?.extras) ? payload.meta.extras : null;
    placed.extras = extras;
    archived.extras = extras;
    return { placed, archived };
}
