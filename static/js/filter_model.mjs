// Règles pures des filtres du panneau Filtres (onglet Données, mode
// principal) — sans DOM ni carte, testées par
// tests/js/filter_model.test.mjs.
//
// Toutes les listes multi-sélection sont « inclusives » : une sélection
// VIDE est NEUTRE — le critère ne retire rien ; on coche les valeurs à
// GARDER. Attributs et propriétaire ne s'appliquent pas aux Lab Caches
// (écart traité dans filterFeaturesClientSide) ; la recherche, si.
//
// restoredFilterValues lit une sélection persistée : format courant
// (filterVersion 2, tableaux de valeurs cochées) et format historique
// (clés *_excluded — la dé-sélection faisait foi — ou tableaux de valeurs
// cochées où « tout coché » équivalait à neutre).

// Attributs GPX d'une feature : properties.attributes est la liste
// [{id, name, inc}] produite par bdd.create_geojson (inc '1' = présent,
// '0' = explicitement absent, null si aucun). Une chaîne JSON du même
// format est acceptée — exports ou caches sérialisés.
export function featureAttributes(props) {
    const raw = props?.attributes;
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }
    return [];
}

// Clé stable d'un attribut — valeur d'option ET terme de comparaison :
// l'id GPX quand il existe (canonique Groundspeak), le libellé sinon.
export function attributeKey(attr) {
    if (!attr) return '';
    if (attr.id !== null && attr.id !== undefined && attr.id !== '') return String(attr.id);
    return String(attr.name || '');
}

// Attribut réellement « porté » par la cache : inc '0' marque une absence
// explicite, toute autre valeur ('1', absence d'inc) est une présence.
export function attributePresent(attr) {
    return !!attr && String(attr.inc) !== '0';
}

// Vrai si la feature porte TOUS les attributs demandés avec inc ≠ '0'
// (ET logique). `selectedKeys` : itérable de clés attributeKey. Une
// sélection vide est neutre — vrai par convention d'un « et » sur rien.
export function matchesAttributes(props, selectedKeys) {
    const wanted = [...(selectedKeys || [])];
    if (!wanted.length) return true;
    const present = new Set(
        featureAttributes(props).filter(attributePresent).map(attributeKey));
    return wanted.every(k => present.has(k));
}

// Propriétaire de la cache : `owner`, `placed_by` en repli. Chaîne vide ou
// absente → null (la feature ne peut matcher aucune option).
export function featureOwner(props) {
    const v = props?.owner || props?.placed_by;
    return (typeof v === 'string' && v.trim() !== '') ? v : null;
}

// Texte normalisé pour la recherche : minuscules et diacritiques retirés —
// « Café » et « cafe » confondus (NFD puis suppression des marques).
export function normalizeSearchText(value) {
    return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

// Vrai si `needle` (déjà normalisé via normalizeSearchText) est une
// sous-chaîne du code OU du nom. « Ce qui existe » suffit : les Labs ont
// un name sans gc_code, les features annexes (DNF, caches posées) les
// deux — un champ absent ne peut pas matcher mais ne bloque pas l'autre.
export function matchesSearch(props, needle) {
    if (!needle) return true;
    return normalizeSearchText(props?.gc_code).includes(needle)
        || normalizeSearchText(props?.name).includes(needle);
}

// --- Prédicat du mode principal --------------------------------------------
// Né de la reproduction de la sémantique du filtrage serveur d'origine
// (geojson_cache.py, depuis supprimé — le serveur ne sert plus que le jeu
// complet), dont il a pris le relais complet. Les dates (find /
// published) et les bornes des date pickers sont au format ISO 'YYYY-MM-DD',
// donc comparables lexicographiquement.

// Sentinelle des valeurs géographiques inconnues — identique à UNKNOWN_GEO
// côté serveur (geojson_cache.py). Les Labs n'ont ni pays ni région : sous
// sélection neutre (rien de coché) ils restent visibles ; sous sélection
// réelle ils ne passent que via cette valeur.
export const UNKNOWN_GEO = '__unknown__';

export function normIsoDate(value) {
    if (typeof value !== 'string' || value.length < 10) return null;
    const iso = value.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function toFloatSet(values) {
    const s = new Set();
    for (const v of values || []) {
        const n = Number(v);
        if (Number.isFinite(n)) s.add(n);
    }
    return s;
}

function toStrSet(values) {
    const s = new Set();
    for (const v of values || []) s.add(String(v));
    return s;
}

// Normalisations NFD du code et du nom par objet properties, mémoïsées dans
// une WeakMap : la recherche renormalisait chaque feature à chaque frappe
// (~45 ms pour 50 000 caches par caractère, contre moins d'1 ms une fois
// caché). La validation compare les chaînes brutes : une mutation en place
// du gc_code ou du nom (imports de tests) recalcule au lieu de servir du
// périmé. Les entrées s'en vont avec leurs objets — rien à invalider au
// rechargement.
const searchNormCache = new WeakMap();

function cachedMatchesSearch(props, needle) {
    if (!props || typeof props !== 'object') return matchesSearch(props, needle);
    let entry = searchNormCache.get(props);
    if (!entry || entry.code !== props.gc_code || entry.name !== props.name) {
        entry = {
            code: props.gc_code,
            name: props.name,
            ncode: normalizeSearchText(props.gc_code),
            nname: normalizeSearchText(props.name),
        };
        searchNormCache.set(props, entry);
    }
    return entry.ncode.includes(needle) || entry.nname.includes(needle);
}

// Toutes les listes multi-sélection sont « inclusives » : un ensemble VIDE
// est NEUTRE (critère inactif), non vide = valeurs à garder. Une feature
// sans valeur pour une dimension filtrée ne correspond à aucune valeur
// gardée : elle sort — comme dans filterMask (stats) et filterRows
// (Évolution/Poses) ; seule la géographie échappe à la règle via la
// sentinelle UNKNOWN_GEO, sélectionnable en « Non renseigné ».
// --- Sémantique d'arbre de la géographie (pays → régions → départements) ---
// Les trois dimensions ne sont PAS des listes blanches indépendantes : une
// région cochée RESTREINT son propre pays sans affecter les autres pays
// cochés, et inclut additivement quand son pays n'est pas coché. Exemples :
// France+Belgique cochées et région Bretagne → la Bretagne en France et
// TOUTE la Belgique (le ET strict masquait la Belgique entière) ; aucun
// pays et Bretagne+Bayern → ces deux régions seulement. Même logique pour
// les départements dans les régions.

// Arbre géographique du jeu courant, enregistré par l'interface à chaque
// (re)construction — countryToStates (toutes pages) et regionToCounties
// (Évolution). Le parentage ne sert qu'à décider quelles régions
// RESTREIGNENT un pays coché : l'inclusion additive, elle, se lit sur le
// libellé propre de la feature. Arbre vide (non résolu, tests) : aucune
// restriction ne peut être attribuée — repli sur le seul volet additif.
let geoFilterTree = { countryToStates: {}, regionToCounties: {} };

export function setGeoFilterTree(tree) {
    geoFilterTree = {
        countryToStates: tree?.countryToStates && typeof tree.countryToStates === 'object' ? tree.countryToStates : {},
        regionToCounties: tree?.regionToCounties && typeof tree.regionToCounties === 'object' ? tree.regionToCounties : {},
    };
}

// Compile la sélection géographique en un prédicat (country, region, county)
// — une fois par passe de filtrage, les tables inversées n'étant pas
// reconstruites par feature. null quand aucune dimension géo n'est cochée
// (critère neutre). Les libellés vides passent par la sentinelle UNKNOWN_GEO,
// valeur cochable comme les autres.
export function compileGeoFilter(sel = {}) {
    const C = new Set((Array.isArray(sel.countries) ? sel.countries : []).map(String));
    const R = new Set((Array.isArray(sel.regions) ? sel.regions : []).map(String));
    const K = new Set((Array.isArray(sel.counties) ? sel.counties : []).map(String));
    if (!C.size && !R.size && !K.size) return null;

    // Tables inversées : région → pays parents, département → région parente.
    const countriesOfRegion = new Map();
    for (const [country, regions] of Object.entries(geoFilterTree.countryToStates)) {
        if (!Array.isArray(regions)) continue;
        for (const region of regions) {
            const key = String(region);
            if (!countriesOfRegion.has(key)) countriesOfRegion.set(key, new Set());
            countriesOfRegion.get(key).add(country);
        }
    }
    const regionOfCounty = new Map();
    for (const [region, counties] of Object.entries(geoFilterTree.regionToCounties)) {
        if (!Array.isArray(counties)) continue;
        for (const county of counties) regionOfCounty.set(String(county), String(region));
    }

    // Régions cochées restreignant chaque pays ; départements cochés
    // restreignant chaque région ou directement un pays (via leur lignée).
    const narrowingRegionsByCountry = new Map();
    for (const r of R) {
        for (const c of countriesOfRegion.get(r) || []) {
            if (!narrowingRegionsByCountry.has(c)) narrowingRegionsByCountry.set(c, new Set());
            narrowingRegionsByCountry.get(c).add(r);
        }
    }
    const narrowingCountiesByRegion = new Map();
    const narrowingCountiesByCountry = new Map();
    for (const k of K) {
        const region = regionOfCounty.get(k);
        if (region !== undefined) {
            if (!narrowingCountiesByRegion.has(region)) narrowingCountiesByRegion.set(region, new Set());
            narrowingCountiesByRegion.get(region).add(k);
            for (const c of countriesOfRegion.get(region) || []) {
                if (!narrowingCountiesByCountry.has(c)) narrowingCountiesByCountry.set(c, new Set());
                narrowingCountiesByCountry.get(c).add(k);
            }
        }
    }

    return (country, region, county) => {
        const c = country || UNKNOWN_GEO;
        const r = region || UNKNOWN_GEO;
        const k = county || UNKNOWN_GEO;
        if (C.has(c)) {
            // Pays coché : entier, sauf restriction descendante cochée.
            const regions = narrowingRegionsByCountry.get(c);
            if (regions && regions.size) {
                if (!regions.has(r)) return false;
                const counties = narrowingCountiesByRegion.get(r);
                return counties && counties.size ? counties.has(k) : true;
            }
            const counties = narrowingCountiesByCountry.get(c);
            if (counties && counties.size) return counties.has(k);
            return true;
        }
        // Pays non coché : inclusions additives seulement — la région de la
        // cache est cochée (restreinte aux départements cochés le cas
        // échéant), ou son département est coché directement.
        if (R.has(r)) {
            const counties = narrowingCountiesByRegion.get(r);
            return counties && counties.size ? counties.has(k) : true;
        }
        return K.has(k);
    };
}

export function filterFeaturesClientSide(features, sel) {
    // Restriction de sources explicite : liste vide = aucun résultat ;
    // champ absent = pas de restriction (même règle que le serveur).
    const sources = sel.sources;
    if (Array.isArray(sources) && sources.length === 0) return [];

    const types = new Set(sel.type || []);

    const terrains = toFloatSet(sel.terrain);
    const difficulties = toFloatSet(sel.difficulty);
    const containers = toStrSet(sel.container);
    // Géographie en sémantique d'arbre, compilée une fois pour la passe ;
    // null = aucune dimension cochée, critère neutre. Le vocabulaire du mode
    // principal nomme « states » les régions.
    const geoMatch = compileGeoFilter({
        countries: sel.countries,
        regions: sel.states,
        counties: sel.counties,
    });

    // Bornes indépendantes : chaque borne non-null contraint, null = pas de
    // contrainte (une borne restée au défaut est persistée null — « suivre
    // les données » —, cf. collectSelectedValues). « Les deux bornes au
    // défaut » est donc un filtre réellement inactif, qui n'écarte plus les
    // features sans date.
    const dStart = normIsoDate(sel.dates?.startDate);
    const dEnd = normIsoDate(sel.dates?.endDate);
    const dateActive = !!(dStart || dEnd);

    const pStart = normIsoDate(sel.published_dates?.startDate);
    const pEnd = normIsoDate(sel.published_dates?.endDate);
    const pubActive = !!(pStart || pEnd);

    // Attributs, propriétaire, recherche : même
    // convention que les listes ci-dessus — une sélection VIDE est NEUTRE
    // (le critère ne retire rien), non vide = la feature doit satisfaire le
    // critère. Attributs et propriétaire ne s'appliquent pas aux Labs (pas
    // d'attributs GPX ; l'owner qu'ils portent n'est pas filtrable, cf.
    // applyDiscoverySourceMode) ; la recherche s'applique à tous.
    const wantedAttrs = new Set(sel.attributes || []);
    const wantedOwners = new Set(sel.owners || []);
    const searchNeedle = normalizeSearchText(sel.search || '');

    const matchFloat = (val, set) => {
        if (set.size === 0) return true;
        const n = Number(val);
        return Number.isFinite(n) && set.has(n);
    };
    const matchStr = (val, set) => set.size === 0 || set.has(String(val));

    const out = [];
    for (const f of features) {
        const p = (f && f.properties) || {};
        const kind = p.source_kind || 'geocache';
        if (Array.isArray(sources) && !sources.includes(kind)) continue;
        if (types.size && !types.has(p.cache_type)) continue;

        const isLab = kind === 'lab';
        if (!isLab) {
            // Les Labs, auxquels ces dimensions ne s'appliquent pas, ne sont
            // jamais retirés ici.
            if (!matchFloat(p.terrain, terrains)) continue;
            if (!matchFloat(p.difficulty, difficulties)) continue;
            if (!matchStr(p.container, containers)) continue;
            if (pubActive) {
                const pd = normIsoDate(p.published_date);
                if (!pd || (pStart && pd < pStart) || (pEnd && pd > pEnd)) continue;
            }
            // Attributs : la cache doit porter TOUS ceux demandés (inc ≠ '0').
            if (wantedAttrs.size && !matchesAttributes(p, wantedAttrs)) continue;
            // Propriétaire : owner (placed_by en repli) ∈ sélection (ANY).
            if (wantedOwners.size && !wantedOwners.has(featureOwner(p))) continue;
        } else if (pubActive) {
            // Période de pose : un Lab n'y est soumis que si sa publication
            // est connue — inconnue, elle ne le retire pas.
            const pd = normIsoDate(p.published_date);
            if (pd && ((pStart && pd < pStart) || (pEnd && pd > pEnd))) continue;
        }
        // Sous sélection géographique réelle, la valeur inconnue ne correspond
        // qu'à la sentinelle « Non renseigné ».
        if (geoMatch && !geoMatch(p.country, p.state, p.county)) continue;

        if (dateActive) {
            const df = normIsoDate(p.date_find);
            if (!df || (dStart && df < dStart) || (dEnd && df > dEnd)) continue;
        }
        // Recherche texte : toutes features confondues, Labs comprises — le
        // match porte sur gc_code ET name, ce qui existe dans les deux cas.
        if (searchNeedle && !cachedMatchesSearch(p, searchNeedle)) continue;
        out.push(f);
    }
    return out;
}

// --- Comptage à facettes ----------------------------------------------------
// « (n) » des options du panneau, façon page Statistiques (filterFacets) : le
// compteur d'une valeur est le nombre de features qui passent TOUS les autres
// critères actifs et portent cette valeur — soit ce que cocher la valeur
// ajouterait à l'affichage. La dimension comptée est donc retirée du filtre le
// temps de son propre comptage (valeurs additives : type, taille, D, T,
// propriétaire) ; les attributs, restrictifs (ET logique), sont comptés sous
// tous les critères y compris leur propre sélection — cocher un attribut ne
// peut que réduire. Conséquence voulue : les compteurs d'un menu ne bougent
// pas pendant qu'on coche dedans, seuls ceux des AUTRES dimensions se
// restreignent.
//
// Réutilise filterFeaturesClientSide pour ne pas dériver de lui. Coût : une
// passe de filtrage de base sert à toutes les dimensions dont la sélection
// est vide — cas dominant (rien de coché : une seule passe au total) — plus
// une passe supplémentaire par dimension OU réellement cochée. Mesuré bien
// en dessous du pipeline carte, qui domine chaque changement de filtre.
const FACET_VALUE_DIMS = {
    type: { numeric: false, value: (p) => p.cache_type },
    container: { numeric: false, value: (p) => p.container },
    difficulty: { numeric: true, value: (p) => p.difficulty },
    terrain: { numeric: true, value: (p) => p.terrain },
    // Dimensions multi-valeurs : attributs restrictifs (comptés sous leur
    // propre sélection), propriétaires additifs. Les Labs n'ont ni attributs
    // ni propriétaire filtrable : exclus du comptage, comme du critère.
    attributes: {
        restrictive: true,
        valuesOf: (p) => (p?.source_kind === 'lab') ? []
            : featureAttributes(p).filter(attributePresent).map(attributeKey),
    },
    owners: {
        valuesOf: (p) => (p?.source_kind === 'lab') ? []
            : [featureOwner(p)].filter(Boolean),
    },
};

// `features` : univers compté (déjà restreint aux sources affichées) ;
// `sel` : sélection courante au format de filterFeaturesClientSide. Renvoie
// { type: Map, container: Map, ..., owners: Map } — clés normalisées comme
// les valeurs d'options : Number pour difficulté/terrain, String ailleurs.
export function countFacetedValues(features, sel) {
    const list = Array.isArray(features) ? features : [];
    const selection = sel || {};
    const baseRows = filterFeaturesClientSide(list, selection);
    const out = {};
    for (const [dimKey, dim] of Object.entries(FACET_VALUE_DIMS)) {
        let rows = baseRows;
        // Dimension additive déjà filtrée : son propre critère doit être
        // retiré pour compter ce que chaque valeur ajouterait. Sélection
        // vide = critère inactif : la passe de base fait déjà foi.
        if (!dim.restrictive && Array.isArray(selection[dimKey]) && selection[dimKey].length) {
            rows = filterFeaturesClientSide(list, { ...selection, [dimKey]: [] });
        }
        const tally = new Map();
        for (const f of rows) {
            const p = (f && f.properties) || {};
            if (dim.valuesOf) {
                for (const v of dim.valuesOf(p)) {
                    if (v === null || v === undefined || v === '') continue;
                    tally.set(v, (tally.get(v) || 0) + 1);
                }
                continue;
            }
            const raw = dim.value(p);
            if (raw === null || raw === undefined || raw === '') continue;
            const key = dim.numeric ? Number(raw) : String(raw);
            if (dim.numeric && !Number.isFinite(key)) continue;
            tally.set(key, (tally.get(key) || 0) + 1);
        }
        out[dimKey] = tally;
    }
    return out;
}

// Sélection à restaurer pour un filtre multi-sélection, lue dans la
// sélection persistée `saved` (filtersSelection / préréglage) pour la clé
// `key` parmi les valeurs `offered` actuellement proposées.
//
// Format courant (saved.filterVersion === 2) : `saved[key]` est la liste
// des valeurs COCHÉES — vide = neutre, rien n'est coché. Format
// historique (absence de filterVersion) : les dimensions « exclusives »
// persistaient les options DÉCOCHÉES (`key + '_excluded'`), qui font foi —
// une option apparue depuis était cochée ; ancien « Tout » (excluded
// vide) devient [] neutre, toute exclusion non vide reste explicite même
// sans effet sur l'offre courante. Repli historique : la liste des cochés —
// « tout coché » devenait alors [] (les anciennes versions ne filtraient pas
// quand tout était sélectionné). Pour les listes canoniques autrefois figées,
// `legacyNeutralUniverse` peut fournir cette liste complète : elle seule
// décide de l'ancien « tout coché », indépendamment de l'inventaire courant.
// Les valeurs hors `offered` tombent.
export function restoredFilterValues(saved, key, offered, legacyNeutralUniverse = offered) {
    const checked = new Set(Array.isArray(saved?.[key]) ? saved[key].map(String) : []);
    const excluded = saved?.[key + '_excluded'];
    if (saved?.filterVersion !== 2 && Array.isArray(excluded)) {
        const omitted = new Set(excluded);
        if (!omitted.size) return [];
        // Une exclusion non vide reste une sélection explicite même quand la
        // valeur écartée est absente de l'offre courante : la convertir en
        // sélection neutre la réintroduirait au prochain import. kept peut
        // donc couvrir toute l'offre sans devenir neutre.
        return offered.filter(v => !omitted.has(v));
    }
    const kept = offered.filter(v => checked.has(v));
    // « Tout coché » historique : pour les listes autrefois figées (type,
    // taille, D/T), l'univers de référence est la liste canonique complète,
    // pas l'inventaire du jeu courant — sinon une sélection partielle qui
    // couvre par hasard toutes les valeurs présentes serait convertie en
    // neutre et s'élargirait aux prochaines données importées.
    const legacyAllChecked = legacyNeutralUniverse.length > 0
        && legacyNeutralUniverse.every(v => checked.has(String(v)));
    return saved?.filterVersion !== 2 && legacyAllChecked ? [] : kept;
}

// --- Raccourcis de période ---------------------------------------------------
// Bornes concrètes des raccourcis relatifs du panneau Filtres. Le module ne
// lit pas l'horloge : `today` est injecté, ce qui rend les règles testables.
// « Cette année » est l'année calendaire entière. « 12 derniers mois » suit
// la convention de la page Statistiques : une période glissante incluant
// aujourd'hui — au 8 novembre, du 9 novembre précédent au 8 novembre.
function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
}

function monthsBeforeClamped(date, count) {
    const index = date.getFullYear() * 12 + date.getMonth() - count;
    const year = Math.floor(index / 12);
    const month = index % 12;
    return new Date(year, month, Math.min(date.getDate(), daysInMonth(year, month + 1)));
}

export function filterPeriodShortcutRange(shortcut, today = new Date()) {
    if (!(today instanceof Date) || Number.isNaN(today.getTime())) return null;
    const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (shortcut === 'current_year') {
        return {
            start: new Date(end.getFullYear(), 0, 1),
            end: new Date(end.getFullYear(), 11, 31),
        };
    }
    if (shortcut === 'rolling_12_months') {
        const start = monthsBeforeClamped(end, 12);
        start.setDate(start.getDate() + 1);
        return { start, end };
    }
    return null;
}

// --- Pastilles des filtres actifs ------------------------------------------
// Décrit les filtres réellement actifs pour la barre posée sur la carte.
// `entries` est déjà dans l'ordre du panneau ; chaque entrée porte :
// - kind 'select' : { id, label, values } — libellés des valeurs cochées ;
// - kind 'search' : { id, label, value } ;
// - kind 'period' : { id, label, startText, endText, startCustom, endCustom }.
// Toutes les chaînes sont injectées (`text.both/since/until/more/quote`) : le module
// reste pur et les msgid explicites restent dans ui.js. La sortie ne contient
// que du texte et des cibles techniques ; rendu DOM et retrait restent à ui.js.
export function activeFilterChips(entries, text = {}) {
    const chips = [];
    const both = text.both || ((a, b) => `du ${a} au ${b}`);
    const since = text.since || ((date) => `depuis le ${date}`);
    const until = text.until || ((date) => `jusqu'au ${date}`);
    const more = text.more || ((count) => `+${count}`);
    const quote = text.quote || ((query) => `«${query}»`);
    const dash = (value) => (value && String(value).trim()) || '—';
    for (const entry of entries || []) {
        if (!entry || !entry.id) continue;
        if (entry.kind === 'select') {
            const values = (entry.values || []).map(v => String(v).trim()).filter(Boolean);
            if (!values.length) continue;
            // Une ligne courte : première valeur + compteur. Le détail complet
            // reste dans title, dont le séparateur « : » évite toute ambiguïté.
            const rest = values.length - 1;
            const body = `${entry.label} : ${values[0]}`;
            const suffix = rest ? more(rest) : '';
            const chipText = `${body}${suffix ? ` ${suffix}` : ''}`;
            const title = `${entry.label} : ${values.join(', ')}`;
            chips.push({ kind: 'select', target: entry.id, field: entry.label, text: chipText, body, suffix, title });
            continue;
        }
        if (entry.kind === 'search') {
            const query = String(entry.value || '').trim();
            if (!query) continue;
            const chipText = `${entry.label} : ${quote(query)}`;
            chips.push({ kind: 'search', target: entry.id, field: entry.label, text: chipText, title: chipText });
            continue;
        }
        if (entry.kind === 'period') {
            const startCustom = !!entry.startCustom;
            const endCustom = !!entry.endCustom;
            if (!startCustom && !endCustom) continue;
            const start = dash(entry.startText);
            const end = dash(entry.endText);
            const range = startCustom && endCustom
                ? both(start, end)
                : startCustom ? since(start) : until(end);
            const chipText = `${entry.label} : ${range}`;
            chips.push({ kind: 'period', target: entry.id, field: entry.label, text: chipText, title: chipText });
        }
    }
    return chips;
}
