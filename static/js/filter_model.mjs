// Règles pures des filtres du panneau Filtres (onglet Données, mode
// principal) — sans DOM ni carte, testées par
// tests/js/filter_model.test.mjs.
//
// Toutes les listes multi-sélection sont « inclusives » : une sélection
// VIDE est NEUTRE — le critère ne retire rien ; on coche les valeurs à
// GARDER. Attributs et propriétaire ne s'appliquent pas aux Lab Caches
// (écart traité par l'appelant, bdd.js) ; la recherche, si.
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
