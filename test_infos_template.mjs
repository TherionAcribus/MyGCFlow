import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_EVOLUTION_TEMPLATE,
    EVOLUTION_INFO_TAGS,
    MAIN_INFO_TAGS,
    renderInfosTemplate,
    reservedInfosTemplateText,
} from './static/js/infos_template.mjs';
import { WIDEST_DATE } from './static/js/infos_reserve.mjs';

const VALUES = {
    date: '10/02/2026',
    actives: 5,
    placees: 9,
    archivees: 4,
    total: 9,
};

test('les cinq balises sont remplacées par les valeurs courantes', () => {
    const text = renderInfosTemplate('{date} | {actives} | {placees} | {archivees} | {total}', VALUES);
    assert.equal(text, '10/02/2026 | 5 | 9 | 4 | 9');
});

test('le modèle par défaut est la ligne historique date · actives', () => {
    assert.equal(DEFAULT_EVOLUTION_TEMPLATE, '{date} · {actives}');
    assert.equal(renderInfosTemplate(DEFAULT_EVOLUTION_TEMPLATE, VALUES), '10/02/2026 · 5');
    assert.deepEqual(EVOLUTION_INFO_TAGS, ['date', 'actives', 'placees', 'archivees', 'pic', 'age_moyen', 'total']);
});

test('pic et âge moyen sont remplacés comme les compteurs', () => {
    const values = { ...VALUES, pic: 7, age_moyen: '3,2 ans' };
    assert.equal(renderInfosTemplate('{pic} · {age_moyen}', values), '7 · 3,2 ans');
    assert.equal(reservedInfosTemplateText('{pic} · {age_moyen}', { pic: 12345, age_moyen: '22,4 ans' }), '12345 · 22,4 ans');
});

test('la casse et les espaces autour du nom sont tolérés', () => {
    assert.equal(renderInfosTemplate('{ ACTIVES }', VALUES), '5');
    assert.equal(renderInfosTemplate('{Date}', VALUES), '10/02/2026');
    assert.equal(renderInfosTemplate('{  placees}', VALUES), '9');
});

test('balises inconnues et texte libre restent littéraux', () => {
    // Une faute de frappe reste visible plutôt qu'un trou dans la ligne.
    assert.equal(renderInfosTemplate('{nom} {archive} caches', VALUES), '{nom} {archive} caches');
    assert.equal(renderInfosTemplate('Caches : {actives} !', VALUES), 'Caches : 5 !');
    assert.equal(renderInfosTemplate('libre', VALUES), 'libre');
});

test('un modèle vide ou absent produit une ligne vide', () => {
    assert.equal(renderInfosTemplate('', VALUES), '');
    assert.equal(renderInfosTemplate(null, VALUES), '');
    assert.equal(renderInfosTemplate(undefined), '');
});

test('une balise sans valeur est remplacée par du vide', () => {
    assert.equal(renderInfosTemplate('{actives}', {}), '');
    assert.equal(renderInfosTemplate('{date}/{total}', { date: 'x' }), 'x/');
});

test('la réserve prend la plus large date et les maxima des compteurs', () => {
    const text = reservedInfosTemplateText('{date} · {actives} / {total}', {
        actives: 12345,
        placees: 99999,
        archivees: 7,
        total: 99999,
    });
    assert.equal(text, `${WIDEST_DATE} · 12345 / 99999`);
    assert.equal(WIDEST_DATE, '88/88/8888');
});

test('la réserve conserve le texte libre et les balises inconnues', () => {
    assert.equal(
        reservedInfosTemplateText('Placées : {placees} ({nom})', { placees: 42 }),
        'Placées : 42 ({nom})');
});

test('la réserve d\'une balise sans maximum vaut 0', () => {
    assert.equal(reservedInfosTemplateText('{actives}'), '0');
    assert.equal(reservedInfosTemplateText(''), '');
});

const MAIN_VALUES = {
    date: '10/02/2026',
    trouvees: '12',
    total: '48',
    pct: '25 %',
};

test('mode principal : les quatre balises sont remplacées', () => {
    const text = renderInfosTemplate('{date} · {trouvees} / {total} · {pct}', MAIN_VALUES, MAIN_INFO_TAGS);
    assert.equal(text, '10/02/2026 · 12 / 48 · 25 %');
});

test('mode principal : les balises du mode Évolution restent littérales', () => {
    // Une faute de frappe reste visible plutôt qu'un trou dans la ligne.
    assert.equal(renderInfosTemplate('{actives} caches', MAIN_VALUES, MAIN_INFO_TAGS), '{actives} caches');
    // Et réciproquement : {trouvees} n'est pas reconnue côté Évolution.
    assert.equal(renderInfosTemplate('{trouvees}', { trouvees: '5' }), '{trouvees}');
});

test('mode principal : la réserve prend le total et le plus grand pourcentage', () => {
    const text = reservedInfosTemplateText('{trouvees} / {total} · {pct}', {
        trouvees: 48,
        total: 48,
        pct: '100 %',
    }, MAIN_INFO_TAGS);
    assert.equal(text, '48 / 48 · 100 %');
});
