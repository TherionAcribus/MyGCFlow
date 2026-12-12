// Attribution des fonds de carte, aplatie en texte et peinte dans les canevas.
//
// Pourquoi ce module existe : la vidéo (et l'export PNG) est composée en
// peignant les canevas de la carte les uns sur les autres — or l'attribution
// OpenLayers est un élément DOM posé SUR la carte, elle n'y figure donc pas.
// Les licences des fonds (OpenStreetMap, Stadia Maps, IGN Géoplateforme)
// imposent pourtant une attribution visible y compris dans les vidéos
// exportées : il faut la peindre dans la frame au moment de la composition
// (cf. drawBasemapAttribution dans basemaps.js, appelée par mapgl.js aux
// trois points de composition).
//
// Les fonctions de texte (attributionHtmlToText, collectAttributionItems,
// joinAttributions) sont pures — aucune dépendance DOM, testables par
// node --test (tests/js/basemap_attribution.test.mjs). Le dessin, lui, prend
// un contexte de canevas en paramètre.

// Entités nommées usuelles des attributions de tuiles. nbsp devient une
// espace simple : le compactage des espaces l'absorbe ensuite comme les
// autres.
const NAMED_ENTITIES = {
    copy: '©',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: '\'',
    nbsp: ' ',
};

// Aplatit une attribution HTML en texte brut : balises retirées (les chaînes
// sont contrôlées — attributions des sources OL, pas du HTML arbitraire — une
// expression régulière suffit, pas besoin d'un parseur), entités nommées
// usuelles et numériques (&#169;, &#xA9;) décodées, espaces compactées.
// Entrée non-chaîne (null, undefined, nombre…) → ''.
export function attributionHtmlToText(html) {
    if (typeof html !== 'string') return '';
    return html
        .replace(/<[^>]*>/g, '')
        .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
            if (entity[0] === '#') {
                const hex = entity[1] === 'x' || entity[1] === 'X';
                const code = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
                if (!Number.isFinite(code) || code < 0 || code > 0x10FFFF) return match;
                return String.fromCodePoint(code);
            }
            const named = NAMED_ENTITIES[entity.toLowerCase()];
            return named !== undefined ? named : match;
        })
        .replace(/\s+/g, ' ')
        .trim();
}

// Normalise ce que retourne source.getAttributions() d'OpenLayers — un
// tableau de chaînes, une chaîne seule (ex. l'attribution IGN de basemaps.js)
// ou une fonction du frameState (appelée ici avec null, protégée : une
// attribution illisible ne doit jamais casser la composition d'une frame) —
// en une liste de textes aplatis non vides. Toute autre forme → [].
export function collectAttributionItems(attributions) {
    let list = attributions;
    if (typeof list === 'function') {
        try {
            list = list(null);
        } catch (_) {
            return [];
        }
    }
    if (typeof list === 'string') list = [list];
    if (!Array.isArray(list)) return [];
    return list.map(attributionHtmlToText).filter((text) => text.length > 0);
}

// Joint les attributions dédupliquées, en préservant l'ordre de première
// apparition (Plan IGN et calques de relief portent la même attribution IGN :
// elle ne doit figurer qu'une fois). Séparateur ' · ', comme à l'écran.
export function joinAttributions(items) {
    const seen = new Set();
    const unique = [];
    for (const item of items) {
        if (typeof item !== 'string' || item.length === 0 || seen.has(item)) continue;
        seen.add(item);
        unique.push(item);
    }
    return unique.join(' · ');
}

// Peint la ligne d'attribution en bas à droite du canevas, avec le style
// visuel exact des crédits d'itinéraires de la page Parcours (drawRouteCredits
// de parcours_play.mjs) : texte noir adouci sur halo blanc, aligné à droite,
// base en bas. `x`/`y` sont la position d'ancre (coin bas-droite du texte),
// `ratio` la densité de la capture, `fontFamily` la police de la page.
//
// La licence exige un texte lisible : plutôt que de tronquer, on réduit la
// fonte par pas de 0,5×ratio (plancher 8×ratio) quand la ligne dépasse ~60 %
// de la largeur du canevas — fenêtres étroites et longues attributions
// cumulées (fond + relief).
export function drawAttributionLine(ctx, text, { x, y, ratio, fontFamily }) {
    if (!ctx || typeof text !== 'string' || text.length === 0) return;
    const r = Number(ratio) > 0 ? Number(ratio) : 1;
    const family = fontFamily || 'sans-serif';
    const fontFor = (size) => `${Math.round(size * r)}px ${family}`;
    const maxWidth = ctx.canvas.width * 0.6;
    ctx.save();
    let size = 11;
    ctx.font = fontFor(size);
    while (size > 8 && ctx.measureText(text).width > maxWidth) {
        size -= 0.5;
        ctx.font = fontFor(size);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3 * r;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillText(text, x, y);
    ctx.restore();
}
