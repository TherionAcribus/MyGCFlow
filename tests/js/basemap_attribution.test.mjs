// Attribution des fonds de carte peinte dans les vidéos/exports : calculs
// purs (static/js/basemap_attribution.mjs). Lancer : npm run test:unit
// (node --test, aucune dépendance — pas besoin du bundle ol).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    attributionHtmlToText,
    collectAttributionItems,
    drawAttributionLine,
    joinAttributions,
} from '../../static/js/basemap_attribution.mjs';

// Les chaînes réelles du bundle OpenLayers vendoré (ol.js, vérifié 10.6) et
// de basemaps.js — le test bout en bout plus bas les reprend telles quelles.
const OSM_HTML = '&#169; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors.';
const STADIA_ITEMS = [
    '&copy; <a href="https://www.stadiamaps.com/" target="_blank">Stadia Maps</a>',
    '&copy; <a href="https://stamen.com/" target="_blank">Stamen Design</a>',
    '&copy; <a href="https://openmaptiles.org/" target="_blank">OpenMapTiles</a>',
    OSM_HTML,
];
const IGN_HTML = '© <a href="https://www.ign.fr/" target="_blank" rel="noopener">IGN</a> – Géoplateforme';

test('attributionHtmlToText retire les balises et décode les entités nommées', () => {
    assert.equal(
        attributionHtmlToText('&copy; <a href="https://x">Stadia Maps</a>'),
        '© Stadia Maps',
    );
    assert.equal(attributionHtmlToText('A &amp; B'), 'A & B');
    assert.equal(attributionHtmlToText('&lt;a&gt; &quot;b&quot; &apos;c&apos;'), '<a> "b" \'c\'');
    assert.equal(attributionHtmlToText('deux&nbsp;mots'), 'deux mots');
});

test('attributionHtmlToText décode les entités numériques décimales et hexadécimales', () => {
    assert.equal(attributionHtmlToText('&#169; OSM'), '© OSM');
    assert.equal(attributionHtmlToText('&#xA9; OSM'), '© OSM');
    assert.equal(attributionHtmlToText('&#xa9; OSM'), '© OSM');
});

test('attributionHtmlToText compacte les espaces et trime', () => {
    assert.equal(attributionHtmlToText('  un   <b>deux</b>\n trois  '), 'un deux trois');
});

test('attributionHtmlToText : entrées non-chaînes → chaine vide', () => {
    assert.equal(attributionHtmlToText(null), '');
    assert.equal(attributionHtmlToText(undefined), '');
    assert.equal(attributionHtmlToText(42), '');
    assert.equal(attributionHtmlToText([]), '');
});

test('attributionHtmlToText laisse passer les entités inconnues', () => {
    assert.equal(attributionHtmlToText('&inconnue;'), '&inconnue;');
});

test('collectAttributionItems normalise un tableau de chaînes HTML', () => {
    assert.deepEqual(collectAttributionItems(STADIA_ITEMS), [
        '© Stadia Maps',
        '© Stamen Design',
        '© OpenMapTiles',
        '© OpenStreetMap contributors.',
    ]);
});

test('collectAttributionItems normalise une chaîne seule', () => {
    assert.deepEqual(collectAttributionItems(IGN_HTML), ['© IGN – Géoplateforme']);
});

test('collectAttributionItems appelle une fonction avec null et aplatit le tableau', () => {
    const fn = (frameState) => {
        assert.equal(frameState, null);
        return [OSM_HTML, '&copy; <a href="https://x">X</a>'];
    };
    assert.deepEqual(collectAttributionItems(fn), [
        '© OpenStreetMap contributors.',
        '© X',
    ]);
});

test('collectAttributionItems : une fonction qui jette → liste vide', () => {
    assert.deepEqual(collectAttributionItems(() => { throw new Error('panne'); }), []);
});

test('collectAttributionItems : formes inconnues et items vides', () => {
    assert.deepEqual(collectAttributionItems(null), []);
    assert.deepEqual(collectAttributionItems(undefined), []);
    assert.deepEqual(collectAttributionItems(42), []);
    // Les entrées qui s'aplatissent en vide sont retirées.
    assert.deepEqual(collectAttributionItems(['<a href="x"></a>', OSM_HTML, 42]), [
        '© OpenStreetMap contributors.',
    ]);
});

test('joinAttributions déduplique en préservant l\'ordre et joint par " · "', () => {
    assert.equal(
        joinAttributions(['© IGN – Géoplateforme', '© OSM', '© IGN – Géoplateforme']),
        '© IGN – Géoplateforme · © OSM',
    );
    assert.equal(joinAttributions([]), '');
    assert.equal(joinAttributions(['un']), 'un');
});

test('bout en bout réaliste : fond Stadia (4 items HTML) puis relief IGN dédupliqué', () => {
    // Fond Stamen actif : les 4 attributions du bundle ol, aplaties en une ligne.
    const items = collectAttributionItems(STADIA_ITEMS);
    assert.equal(
        joinAttributions(items),
        '© Stadia Maps · © Stamen Design · © OpenMapTiles · © OpenStreetMap contributors.',
    );
    // Plan IGN + estompage + courbes portent la MÊME attribution IGN : une seule occurrence.
    const ign = [
        ...collectAttributionItems(IGN_HTML),       // fond planIGN
        ...collectAttributionItems(IGN_HTML),       // estompage
        ...collectAttributionItems(IGN_HTML),       // courbes de niveau
    ];
    assert.equal(joinAttributions(ign), '© IGN – Géoplateforme');
    // OSM + relief IGN : les deux, fond d'abord.
    const mix = [
        ...collectAttributionItems(OSM_HTML),
        ...collectAttributionItems(IGN_HTML),
        ...collectAttributionItems(IGN_HTML),
    ];
    assert.equal(joinAttributions(mix), '© OpenStreetMap contributors. · © IGN – Géoplateforme');
});

// Canevas factice : mesure proportionnelle à la longueur du texte et à la
// taille de fonte courante — suffisant pour vérifier le rétrécissement.
function fakeCtx(measure) {
    const calls = { fonts: [], strokes: [], fills: [] };
    return {
        canvas: { width: 1000, height: 500 },
        calls,
        font: '',
        save() {},
        restore() {},
        measureText(text) { return { width: measure(text, this.font) }; },
        strokeText(text, x, y) { calls.strokes.push({ text, x, y, font: this.font }); },
        fillText(text, x, y) { calls.fills.push({ text, x, y, font: this.font }); },
    };
}

test('drawAttributionLine peint halo puis texte, aligné bas-droite', () => {
    const ctx = fakeCtx(() => 100);
    drawAttributionLine(ctx, '© OSM', { x: 992, y: 494, ratio: 2, fontFamily: 'TestFont' });
    assert.equal(ctx.calls.strokes.length, 1);
    assert.equal(ctx.calls.fills.length, 1);
    assert.deepEqual(ctx.calls.strokes[0], { text: '© OSM', x: 992, y: 494, font: '22px TestFont' });
    assert.equal(ctx.textAlign, 'right');
    assert.equal(ctx.textBaseline, 'bottom');
    assert.equal(ctx.strokeStyle, 'rgba(255, 255, 255, 0.85)');
    assert.equal(ctx.fillStyle, 'rgba(0, 0, 0, 0.7)');
    assert.equal(ctx.lineWidth, 6);
});

test('drawAttributionLine réduit la fonte quand le texte dépasse 60 % du canevas', () => {
    // Mesure = taille de fonte × nombre de caractères : large, donc réduit.
    const ctx = fakeCtx((text, font) => parseInt(font, 10) * text.length);
    const long = 'x'.repeat(60);
    drawAttributionLine(ctx, long, { x: 992, y: 494, ratio: 1, fontFamily: 'F' });
    // 11 px × 60 = 660 > 600 (60 % de 1000) : la fonte a été réduite sous les
    // 11 px de base (10 px × 60 = 600 passe, la comparaison est stricte).
    const font = ctx.calls.fills[0].font;
    assert.ok(parseInt(font, 10) < 11, `fonte réduite : ${font}`);
    assert.ok(parseInt(font, 10) >= 8, `plancher 8×ratio respecté : ${font}`);
});

test('drawAttributionLine ne fait rien sans texte', () => {
    const ctx = fakeCtx(() => 100);
    drawAttributionLine(ctx, '', { x: 0, y: 0, ratio: 1, fontFamily: 'F' });
    assert.equal(ctx.calls.fills.length, 0);
});
