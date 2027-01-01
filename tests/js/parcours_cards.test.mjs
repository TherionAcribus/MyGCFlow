// Page Parcours : cartons de la lecture (static/js/parcours_cards.mjs et
// parcours_cards_draw.mjs), copie de parcours_cards.py comparée via
// tests/fixtures/parcours/parcours_cards.json (écrite par
// tests/test_parcours_cards.py).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
    PARCOURS_CARDS_CHOICES,
    PARCOURS_CARDS_CONTENT,
    PARCOURS_CARDS_RANGES,
    PARCOURS_CARDS_TEXT_MAX,
    cardAnchorY,
    cardAppearance,
    cardLines,
    cardShowsPhotos,
    cardsFromInfo,
    normalizeParcoursCards,
    parcoursCardsDefaults,
} from '../../static/js/parcours_cards.mjs';
import { cardColors, cardLayout, drawCardBox } from '../../static/js/parcours_cards_draw.mjs';
import { normalizeParcoursInfo } from '../../static/js/parcours_info.mjs';

const table = JSON.parse(readFileSync(new URL('../fixtures/parcours/parcours_cards.json', import.meta.url), 'utf8'));
const plain = (value) => JSON.parse(JSON.stringify(value));

test('mêmes défauts, choix et bornes que le serveur', () => {
    assert.deepEqual(parcoursCardsDefaults(), table.defaults);
    assert.deepEqual([...PARCOURS_CARDS_CONTENT], table.content);
    assert.deepEqual(plain(PARCOURS_CARDS_CHOICES), table.choices);
    assert.deepEqual(plain(PARCOURS_CARDS_RANGES), table.ranges);
    assert.equal(PARCOURS_CARDS_TEXT_MAX, table.text_max);
    for (const [raw, expected] of table.texts) {
        assert.equal(normalizeParcoursCards({ open_text: raw }).open_text, expected);
    }
    for (const [key, cases] of Object.entries(table.rounding)) {
        for (const [value, expected] of cases) assert.equal(normalizeParcoursCards({ [key]: value })[key], expected, `${key} ${value}`);
    }
});

test('normalisation : valeurs bornées, champs absents repris du courant', () => {
    const out = normalizeParcoursCards({
        design: 'band', font: 'comic', position: 'middle', size: 400, background_opacity: '-3',
        text_color: '#ABCDEF', accent_color: 'blue', day_gap: false, follow_info: 'no', open_text: 12,
    });
    assert.equal(out.design, 'band');
    assert.equal(out.font, 'sans');
    assert.equal(out.position, 'top');
    assert.equal(out.size, 160);
    assert.equal(out.background_opacity, 0);
    assert.equal(out.text_color, '#abcdef');
    assert.equal(out.accent_color, '#0072c6');
    assert.equal(out.day_gap, false);
    assert.equal(out.follow_info, true);
    assert.equal(out.open_text, '');
    const kept = normalizeParcoursCards({ size: 120 }, normalizeParcoursCards({ design: 'text', end_text: 'Fin' }));
    assert.equal(kept.design, 'text');
    assert.equal(kept.end_text, 'Fin');
});

const PARTS = { title: 'Week-end', date: '12 juil. → 14 juil.', steps: '5 étapes', km: '7,9 km', days: '2 journées' };

test('lignes par défaut : celles d’avant le réglage', () => {
    const cards = parcoursCardsDefaults();
    const open = cardLines('open', cards, PARTS);
    assert.deepEqual(open.lines, ['Week-end', '12 juil. → 14 juil.', '5 étapes · 7,9 km · 2 journées']);
    assert.equal(open.title, 'Week-end');
    assert.equal(open.detail, '5 étapes · 7,9 km · 2 journées');
    // Carton final : pas de dates par défaut, le bilan en sous-titre.
    const end = cardLines('end', cards, PARTS);
    assert.deepEqual(end.lines, ['Week-end', '5 étapes · 7,9 km · 2 journées']);
    assert.equal(end.detail, null);
    // Journée : écart devant la date, bilan sans journées.
    const day = cardLines('day', cards, { ...PARTS, title: 'Jour 6', date: 'jeudi 8 janvier 2026', gap: '5 jours plus tard' });
    assert.deepEqual(day.lines, ['Jour 6', '5 jours plus tard · jeudi 8 janvier 2026', '5 étapes · 7,9 km']);
});

test('lignes décochées : les suivantes remontent, bilan à la carte, ligne libre', () => {
    const cards = normalizeParcoursCards({
        open_title: false, stats_km: false, open_text: 'Une semaine en Bretagne',
        day_title: false, day_gap: false, end_stats: false, end_dates: true, end_text: 'À bientôt',
    });
    const open = cardLines('open', cards, PARTS);
    assert.deepEqual(open.lines, ['12 juil. → 14 juil.', '5 étapes · 2 journées', 'Une semaine en Bretagne']);
    assert.equal(open.title, '12 juil. → 14 juil.');
    const day = cardLines('day', cards, { title: 'Jour 2', date: 'dimanche', gap: '3 jours plus tard', steps: '1 étape', km: null });
    assert.deepEqual(day.lines, ['dimanche', '1 étape']);
    assert.deepEqual(cardLines('end', cards, PARTS).lines, ['Week-end', '12 juil. → 14 juil.', 'À bientôt']);
    // Rien de coché : aucune ligne.
    const none = normalizeParcoursCards({ open_title: false, open_dates: false, open_stats: false });
    assert.deepEqual(cardLines('open', none, PARTS), { lines: [], title: null, subtitle: null, detail: null });
    // Bilan vide (tout décoché) : pas de ligne vide.
    const noStats = normalizeParcoursCards({ stats_steps: false, stats_km: false, stats_days: false });
    assert.deepEqual(cardLines('open', noStats, PARTS).lines, ['Week-end', '12 juil. → 14 juil.']);
});

test('photos par carton et hauteur du bloc', () => {
    const cards = normalizeParcoursCards({ day_photo: false });
    assert.equal(cardShowsPhotos('open', cards), true);
    assert.equal(cardShowsPhotos('day', cards), false);
    assert.equal(cardShowsPhotos('end', cards), true);
    assert.equal(cardAnchorY('top'), 0.36);
    assert.ok(cardAnchorY('center') > cardAnchorY('top'));
    assert.ok(cardAnchorY('bottom') > cardAnchorY('center'));
});

test('apparence : reprise de la fiche ou propre, départ de ce qu’on voit', () => {
    const info = normalizeParcoursInfo({ design: 'tag', font: 'serif', text_color: '#111111', background_color: '#eeeeee', background_opacity: 70, accent: 'stop', accent_color: '#ff0000' });
    const follow = cardAppearance(normalizeParcoursCards({ size: 120, title_accent: true }), info);
    assert.equal(follow.design, 'box');               // étiquette → encadré
    assert.equal(follow.font, 'serif');
    assert.equal(follow.textColor, '#111111');
    assert.equal(follow.accent, '#ff0000');           // accent fixe de la fiche
    assert.equal(follow.size, 120);                    // taille propre aux cartons
    assert.equal(follow.titleAccent, true);
    const own = cardAppearance(normalizeParcoursCards({ follow_info: false, design: 'band' }), info);
    assert.equal(own.design, 'band');
    assert.equal(own.textColor, '#ffffff');
    // Couper la reprise : les réglages propres prennent l'apparence de la fiche.
    const fromInfo = cardsFromInfo(normalizeParcoursCards({ end_text: 'Fin' }), info);
    assert.equal(fromInfo.follow_info, false);
    assert.equal(fromInfo.end_text, 'Fin');
    assert.deepEqual(
        { ...cardAppearance(fromInfo, info) },
        { ...cardAppearance(normalizeParcoursCards({ end_text: 'Fin' }), info) },
    );
});

// Faux contexte : largeur = 0,6 em par caractère, appels relevés.
function fakeContext(width = 1000) {
    const calls = [];
    const ctx = {
        font: '10px sans-serif',
        canvas: { width, height: 600 },
        calls,
        measureText(text) {
            const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] || 10);
            return { width: String(text).length * px * 0.6 };
        },
        fillText(text) { calls.push(['fillText', text, this.fillStyle, this.font]); },
        strokeText(text) { calls.push(['strokeText', text]); },
        rect(...args) { calls.push(['rect', ...args]); },
        roundRect(...args) { calls.push(['roundRect', ...args]); },
        fillRect(...args) { calls.push(['fillRect', ...args]); },
    };
    for (const name of ['save', 'restore', 'beginPath', 'fill']) ctx[name] = () => calls.push([name]);
    return ctx;
}

test('mesure : tailles par rang, échelle, majuscules, texte trop long coupé', () => {
    const ctx = fakeContext();
    const look = cardAppearance(normalizeParcoursCards({ follow_info: false, uppercase: true }));
    const layout = cardLayout(ctx, ['Week-end', 'Dates', 'Bilan', 'Libre'], look, { ratio: 1 });
    assert.deepEqual(layout.lines.map((l) => l.size), [30, 17, 13, 13]);
    assert.equal(layout.lines[0].text, 'WEEK-END');
    assert.equal(layout.lines[1].text, 'Dates');
    const big = cardLayout(ctx, ['Week-end'], { ...look, size: 150 }, { ratio: 2 });
    assert.equal(big.lines[0].size, 90);
    assert.ok(big.h > layout.h / 4);
    const long = cardLayout(ctx, ['x'.repeat(200)], look, { ratio: 1, maxWidth: 400 });
    assert.ok(long.lines[0].text.endsWith('…'));
    assert.ok(long.w <= 400 + 1);
    assert.equal(cardLayout(ctx, [], look), null);
});

test('dessin : encadré, bande pleine largeur, texte seul liseré, titre à l’accent', () => {
    const base = normalizeParcoursCards({ follow_info: false, accent_color: '#ff8800', title_accent: true });
    const draw = (design) => {
        const ctx = fakeContext(1000);
        const look = cardAppearance({ ...base, design });
        const layout = cardLayout(ctx, ['Titre', 'Sous-titre'], look, { ratio: 1 });
        drawCardBox(ctx, layout, 500, 100, { width: 1000 });
        return ctx.calls;
    };
    const box = draw('box');
    assert.ok(box.some((c) => c[0] === 'roundRect'));
    assert.equal(box.find((c) => c[0] === 'fillText' && c[1] === 'Titre')[2], '#ff8800');
    const band = draw('band');
    const rect = band.find((c) => c[0] === 'rect');
    assert.equal(rect[1], 0);
    assert.equal(rect[3], 1000);
    assert.equal(band.filter((c) => c[0] === 'fillRect').length, 2);   // filets d'accent
    const text = draw('text');
    assert.ok(text.some((c) => c[0] === 'strokeText'));
    assert.ok(!text.some((c) => c[0] === 'roundRect' || c[0] === 'rect'));
    // Bandeau : l'accent est le fond, le titre reprend le texte contrasté.
    const colors = cardColors(cardAppearance({ ...base, design: 'banner' }));
    assert.notEqual(colors.title, '#ff8800');
});

test('météo du voyage et soleil : lignes end_weather et day_sun, positions, décochage', () => {
    const cards = parcoursCardsDefaults();
    // Carton de fin : le bilan météo du voyage passe entre les dates (si
    // cochées) et le bilan — ici sans dates (défaut), avant « étapes · km ».
    const end = cardLines('end', cards, { ...PARTS, weather: '4 jours de soleil · 1 jour de pluie · −2 → 18°' });
    assert.deepEqual(end.lines, [
        'Week-end', '4 jours de soleil · 1 jour de pluie · −2 → 18°', '5 étapes · 7,9 km · 2 journées',
    ]);
    // end_weather décoché, ou texte absent : pas de ligne.
    const noWeather = normalizeParcoursCards({ end_weather: false });
    assert.deepEqual(cardLines('end', noWeather, { ...PARTS, weather: 'soleil' }).lines, ['Week-end', '5 étapes · 7,9 km · 2 journées']);
    assert.deepEqual(cardLines('end', cards, { ...PARTS, weather: null }).lines, ['Week-end', '5 étapes · 7,9 km · 2 journées']);
    // end_weather ne concerne pas l'ouverture : elle garde day_weather.
    const open = cardLines('open', noWeather, { ...PARTS, weather: 'Ensoleillé · 24°' });
    assert.deepEqual(open.lines, ['Week-end', '12 juil. → 14 juil.', 'Ensoleillé · 24°', '5 étapes · 7,9 km · 2 journées']);

    // Carton de journée : lever/coucher après la météo, dans la ligne de
    // détail, avant le bilan.
    const day = cardLines('day', cards, {
        title: 'Jour 2', date: 'dimanche 13 juillet 2025', gap: null,
        weather: 'Pluie · 15°', sun: '↑ 06:12 · ↓ 21:24', steps: '3 étapes', km: '7,9 km',
    });
    // `lines` garde les lignes séparées ; l'alias `detail` les joint.
    assert.deepEqual(day.lines, [
        'Jour 2', 'dimanche 13 juillet 2025', 'Pluie · 15°', '↑ 06:12 · ↓ 21:24', '3 étapes · 7,9 km',
    ]);
    assert.equal(day.detail, 'Pluie · 15° · ↑ 06:12 · ↓ 21:24 · 3 étapes · 7,9 km');
    // day_sun décoché : la ligne s'efface, les autres remontent inchangées.
    const noSun = normalizeParcoursCards({ day_sun: false });
    const dayNoSun = cardLines('day', noSun, {
        title: 'Jour 2', date: 'dimanche 13 juillet 2025', weather: 'Pluie · 15°', sun: '↑ 06:12 · ↓ 21:24',
        steps: '3 étapes', km: '7,9 km',
    });
    assert.deepEqual(dayNoSun.lines, ['Jour 2', 'dimanche 13 juillet 2025', 'Pluie · 15°', '3 étapes · 7,9 km']);
    // Sans météo ni relevé (textes vides), le soleil seul tient la ligne.
    const sunOnly = cardLines('day', cards, {
        title: 'Jour 2', date: 'dimanche', weather: '', sun: '↑ 06:12 · ↓ 21:24', steps: null, km: null,
    });
    assert.deepEqual(sunOnly.lines, ['Jour 2', 'dimanche', '↑ 06:12 · ↓ 21:24']);
});
