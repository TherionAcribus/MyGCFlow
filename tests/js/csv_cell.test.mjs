// Cellule CSV — static/js/csv_cell.mjs (partagée par les trois exports CSV).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvCell } from '../../static/js/csv_cell.mjs';

test('csvCell : vide et nombres', () => {
    assert.equal(csvCell(null), '');
    assert.equal(csvCell(undefined), '');
    assert.equal(csvCell(-5), '-5');
    assert.equal(csvCell(3.2), '3.2');
});

test('csvCell : nombres écrits en texte restent intacts', () => {
    assert.equal(csvCell('-5'), '-5');
    assert.equal(csvCell('+3,2'), '+3,2');
    assert.equal(csvCell('-12 %'), '-12 %');
});

test('csvCell : cellules-formules préfixées d\'une apostrophe', () => {
    assert.equal(csvCell('=1+1'), "'=1+1");
    assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(csvCell('+cmd'), "'+cmd");
    assert.equal(csvCell('-x'), "'-x");
    assert.equal(csvCell('\tnom'), "'\tnom");
});

test('csvCell : préfixe puis échappement (« ; » → guillemets)', () => {
    assert.equal(csvCell('=a;b'), '"\'=a;b"');
});

test('csvCell : échappement « ; », guillemets doublés, retours à la ligne', () => {
    assert.equal(csvCell('a;b'), '"a;b"');
    assert.equal(csvCell('dé "jà"'), '"dé ""jà"""');
    assert.equal(csvCell('ligne\nligne'), '"ligne\nligne"');
    assert.equal(csvCell('texte ordinaire'), 'texte ordinaire');
});
