// Diff feuille par feuille entre deux sérialisations d'un thème, pour le
// patch partiel du PUT /api/profiles/<name> (profiles.js).
//
// Chaque page sérialise le thème entier depuis pkg.options, y compris les
// blocs qu'elle ne règle pas (style de parcours sur la page principale,
// flash de disparition hors mode Évolution…) — figés à l'instant du
// chargement. Renvoyer ces blocs au serveur écrasait les réglages faits
// depuis une autre page ouverte en parallèle : le PUT ne fusionne que les
// clés reçues, donc n'envoyer que les feuilles réellement modifiées depuis
// le chargement (ou la dernière sauvegarde) préserve le reste du fichier.
//
// La comparaison se fait entre deux sérialisations produites par le même
// chemin (loadCurrentSettings + normalisation du payload) : un bloc absent
// des contrôles de la page s'y sérialise de façon stable, ne produit jamais
// de différence et n'est donc jamais renvoyé — même s'il ne reflète pas le
// contenu du thème chargé.
//
// Module pur (aucun DOM) : testé par node --test.

// Sections de thème du payload (miroir de PROFILE_SECTIONS côté serveur,
// hors métadonnées name/uid/version).
export const PAYLOAD_SECTIONS = Object.freeze(['map', 'points', 'flash', 'infos', 'trail', 'zones']);

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Comparaison de feuilles via leur forme JSON : undefined s'y compare à
// undefined, les tableaux sont des feuilles atomiques (le serveur remplace
// une liste entière, il ne la fusionne pas).
function sameLeaf(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

// Diff récursif entre `base` et `current`. Renvoie undefined quand rien ne
// diffère, sinon la portion de `current` qui a changé :
// - objets : un sous-objet ne contenant que les clés modifiées ;
// - feuilles (scalaires, tableaux, null) : la valeur courante entière.
// Seules les clés de `current` sont parcourues : la sérialisation ne
// supprime jamais un réglage, et le serveur ignore de toute façon les clés
// absentes du patch.
export function diffLeaves(base, current) {
    if (isPlainObject(base) && isPlainObject(current)) {
        let out = null;
        for (const key of Object.keys(current)) {
            const sub = diffLeaves(base[key], current[key]);
            if (sub !== undefined) {
                if (!out) out = {};
                out[key] = sub;
            }
        }
        return out === null ? undefined : out;
    }
    return sameLeaf(base, current) ? undefined : current;
}

// Réduit un payload complet aux seules sections et feuilles qui diffèrent
// de la référence (état sérialisé au chargement ou à la dernière
// sauvegarde). `baselineSections` vaut null quand rien n'a encore été
// chargé — le payload complet part alors (création, premier
// enregistrement). Renvoie null quand rien n'a changé : l'appelant peut
// alors s'économiser le PUT.
export function buildPartialSections(baselineSections, payload) {
    if (!baselineSections) {
        const full = {};
        for (const key of PAYLOAD_SECTIONS) {
            if (payload[key] !== undefined) full[key] = payload[key];
        }
        return full;
    }
    let out = null;
    for (const key of PAYLOAD_SECTIONS) {
        if (payload[key] === undefined) continue;
        const diff = diffLeaves(baselineSections[key], payload[key]);
        if (diff !== undefined) {
            if (!out) out = {};
            out[key] = diff;
        }
    }
    return out;
}

// Les sections d'un payload, pour mémoire de la référence au moment du
// chargement ou de la sauvegarde. Copie canonique (forme JSON) : l'état
// ultérieur de pkg.options ne doit pas la modifier par aliasing.
export function sectionsOfPayload(payload) {
    const sections = {};
    for (const key of PAYLOAD_SECTIONS) {
        if (payload[key] !== undefined) {
            sections[key] = JSON.parse(JSON.stringify(payload[key]));
        }
    }
    return sections;
}
