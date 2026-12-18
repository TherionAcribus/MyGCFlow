// Filtres et restauration des sélections : une liste vide est neutre.
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    activeFilterChips,
    attributeKey,
    attributePresent,
    featureAttributes,
    featureOwner,
    filterPeriodShortcutRange,
    matchesAttributes,
    matchesSearch,
    normalizeSearchText,
    restoredFilterValues,
} from '../../static/js/filter_model.mjs';

const props = (over = {}) => ({ gc_code: 'GC123', name: 'Café Crème', ...over });
const attr = (id, name, inc) => ({ id, name, inc });

test('featureAttributes : liste native, chaîne JSON, vides', () => {
    const list = [attr('13', 'Available at all times', '1')];
    assert.deepEqual(featureAttributes(props({ attributes: list })), list);
    assert.deepEqual(featureAttributes(props({ attributes: JSON.stringify(list) })), list);
    assert.deepEqual(featureAttributes(props({ attributes: null })), []);
    assert.deepEqual(featureAttributes(props({})), []);
    assert.deepEqual(featureAttributes(props({ attributes: '[cassé' })), []);
    assert.deepEqual(featureAttributes(props({ attributes: 42 })), []);
});

test('attributeKey : id prioritaire, nom en repli', () => {
    assert.equal(attributeKey(attr('13', 'Available', '1')), '13');
    assert.equal(attributeKey(attr('', 'No id', '1')), 'No id');
    assert.equal(attributeKey(attr(null, 'No id', '1')), 'No id');
    assert.equal(attributeKey(null), '');
});

test('attributePresent : inc "0" = absent explicite, le reste est présent', () => {
    assert.equal(attributePresent(attr('1', 'A', '1')), true);
    assert.equal(attributePresent(attr('1', 'A', '0')), false);
    assert.equal(attributePresent(attr('1', 'A', 1)), true);
    assert.equal(attributePresent(attr('1', 'A', null)), true);
    assert.equal(attributePresent(attr('1', 'A', undefined)), true);
    assert.equal(attributePresent(null), false);
});

test('matchesAttributes : vide = neutre, ET logique, inc "0" ne compte pas', () => {
    const p = props({
        attributes: [
            attr('13', 'Available at all times', '1'),
            attr('44', 'Flashlight required', '1'),
            attr('42', 'Needs maintenance', '0'),
        ],
    });
    assert.equal(matchesAttributes(p, []), true);
    assert.equal(matchesAttributes(p, new Set()), true);
    assert.equal(matchesAttributes(p, ['13']), true);
    assert.equal(matchesAttributes(p, new Set(['13', '44'])), true);
    // Attribut déclaré mais explicitement absent (inc '0') : ne matche pas.
    assert.equal(matchesAttributes(p, ['42']), false);
    // Attribut absent de la liste : ne matche pas.
    assert.equal(matchesAttributes(p, ['99']), false);
    // Combinaison exigeante : une condition manquante suffit à exclure.
    assert.equal(matchesAttributes(p, new Set(['13', '99'])), false);
    // Cache sans attributs : aucune sélection non vide ne matche.
    assert.equal(matchesAttributes(props({ attributes: null }), ['13']), false);
});

test('featureOwner : owner prioritaire, placed_by en repli', () => {
    assert.equal(featureOwner(props({ owner: 'Alice', placed_by: 'Bob' })), 'Alice');
    assert.equal(featureOwner(props({ owner: null, placed_by: 'Bob' })), 'Bob');
    assert.equal(featureOwner(props({ owner: '', placed_by: 'Bob' })), 'Bob');
    assert.equal(featureOwner(props({ owner: '   ', placed_by: null })), null);
    assert.equal(featureOwner(props({})), null);
});

test('normalizeSearchText : casse et diacritiques ignorés', () => {
    assert.equal(normalizeSearchText('  Café Été  '), '  cafe ete  ');
    assert.equal(normalizeSearchText('ÎLE-DE-FRANCE'), 'ile-de-france');
    assert.equal(normalizeSearchText(null), '');
    assert.equal(normalizeSearchText(123), '123');
});

test('matchesSearch : sous-chaîne sur code OU nom, normalisée', () => {
    const p = props({ gc_code: 'GCDIFF1', name: 'Café Crème' });
    assert.equal(matchesSearch(p, ''), true);            // vide = neutre
    assert.equal(matchesSearch(p, 'gcdiff'), true);      // code, casse
    assert.equal(matchesSearch(p, 'creme'), true);       // nom sans accent
    assert.equal(matchesSearch(p, normalizeSearchText('Crème')), true);
    assert.equal(matchesSearch(p, 'xyz'), false);
    // Lab-like : pas de gc_code, le nom suffit.
    assert.equal(matchesSearch(props({ gc_code: null, name: 'Étape finale' }), 'etape'), true);
    assert.equal(matchesSearch(props({ gc_code: null, name: 'Étape finale' }), 'gc'), false);
    // Code seul sans nom : le champ absent ne bloque pas le match.
    assert.equal(matchesSearch(props({ gc_code: 'GC9', name: null }), 'gc9'), true);
});

// ---------------------------------------------------------------------------
// restoredFilterValues : restauration d'une sélection persistée — format
// courant (filterVersion 2, valeurs cochées) et historique (*_excluded /
// tout coché), assainie aux options offertes.
// ---------------------------------------------------------------------------

const OFFERED = ['France', 'Belgique', 'Allemagne'];

test('restoredFilterValues : v2 — seules les valeurs cochées et offertes', () => {
    // Sélection étroite : conservée telle quelle.
    assert.deepEqual(
        restoredFilterValues({ filterVersion: 2, countries: ['France'] }, 'countries', OFFERED),
        ['France']);
    // Vide = neutre.
    assert.deepEqual(
        restoredFilterValues({ filterVersion: 2, countries: [] }, 'countries', OFFERED),
        []);
    // Valeurs disparues de l'offre : filtrées.
    assert.deepEqual(
        restoredFilterValues({ filterVersion: 2, countries: ['France', 'Narnia'] }, 'countries', OFFERED),
        ['France']);
    // Tout coché en v2 : explicite, conservé (≠ ancien « tout »).
    assert.deepEqual(
        restoredFilterValues({ filterVersion: 2, countries: OFFERED }, 'countries', OFFERED),
        OFFERED);
});

test('restoredFilterValues : historique — exclusions, nouveau pays inclus', () => {
    // Belgique écartée à l'enregistrement ; l'Allemagne, apparue depuis,
    // est incluse (la dé-sélection fait foi pour l'historique).
    assert.deepEqual(
        restoredFilterValues({ countries_excluded: ['Belgique'] }, 'countries', OFFERED),
        ['France', 'Allemagne']);
    // Exclusions vides = ancien « Tout » → neutre.
    assert.deepEqual(
        restoredFilterValues({ countries_excluded: [] }, 'countries', OFFERED),
        []);
    // Tout écarté (ancien « Aucun ») : rien n'est coché — neutre.
    assert.deepEqual(
        restoredFilterValues({ countries_excluded: OFFERED }, 'countries', OFFERED),
        []);
    // Exclusion sans effet dans l'offre courante : les valeurs offertes sont
    // cochées explicitement, sans conversion en neutre — sinon la valeur
    // écartée reviendrait au prochain import.
    assert.deepEqual(
        restoredFilterValues({ countries_excluded: ['Narnia'] }, 'countries', OFFERED),
        OFFERED);
});

test('restoredFilterValues : historique — tout coché → neutre, partiel → conservé', () => {
    // Anciennes sauvegardes « tout coché » : équivalent neutre.
    assert.deepEqual(
        restoredFilterValues({ countries: OFFERED }, 'countries', OFFERED),
        []);
    // Sous-ensemble : conservé, valeurs disparues filtrées.
    assert.deepEqual(
        restoredFilterValues({ countries: ['France', 'Narnia'] }, 'countries', OFFERED),
        ['France']);
    // v2 : le même tableau est explicite, jamais ramené à neutre.
    assert.deepEqual(
        restoredFilterValues({ filterVersion: 2, countries: ['France'] }, 'countries', OFFERED),
        ['France']);
    // Rien de sauvegardé : neutre.
    assert.deepEqual(restoredFilterValues({}, 'countries', OFFERED), []);
    assert.deepEqual(restoredFilterValues(null, 'countries', OFFERED), []);
});

test('restoredFilterValues : listes canoniques — l’univers « tout coché » ne suit pas les données', () => {
    const canonical = ['Traditional Cache', 'Multi-cache', 'Unknown Cache'];
    const offered = ['Traditional Cache', 'Multi-cache'];
    // Sélection historique partielle qui couvre tout l'inventaire courant :
    // elle reste explicite — un import ultérieur d'Unknown ne doit pas
    // l'élargir par conversion en sélection neutre.
    assert.deepEqual(
        restoredFilterValues({ type: offered }, 'type', offered, canonical),
        offered);
    // Ancien « tout coché » canonique : neutre même si la base courante ne
    // propose qu'un sous-ensemble.
    assert.deepEqual(
        restoredFilterValues({ type: canonical }, 'type', offered, canonical),
        []);
    // Sans univers canonique fourni, le comportement historique générique
    // (géographie dynamique) reste inchangé : couvrir l'offre = neutre.
    assert.deepEqual(
        restoredFilterValues({ countries: offered }, 'countries', offered),
        []);
});

// ---------------------------------------------------------------------------
// activeFilterChips : description pure des pastilles posées sur la carte.
// L'ordre des entrées (celui du panneau) est conservé ; seules les dimensions
// réellement actives produisent une pastille.
// ---------------------------------------------------------------------------

const CHIP_TEXT = {
    both: (start, end) => `du ${start} au ${end}`,
    since: (date) => `depuis le ${date}`,
    until: (date) => `jusqu'au ${date}`,
    more: (count) => `+${count}`,
    quote: (query) => `«${query}»`,
};

test('activeFilterChips : sélection compacte, ordre conservé, valeurs vides ignorées', () => {
    const chips = activeFilterChips([
        { kind: 'select', id: 'selectType', label: 'Types', values: ['Traditionnelle', 'Multi', 'Mystery'] },
        { kind: 'select', id: 'selectContainer', label: 'Tailles', values: [] },
        { kind: 'select', id: 'selectCountry', label: 'Pays', values: ['  ', 'France'] },
    ], CHIP_TEXT);
    assert.equal(chips.length, 2);
    assert.equal(chips[0].target, 'selectType');
    assert.equal(chips[0].text, 'Types : Traditionnelle +2');
    assert.equal(chips[0].body, 'Types : Traditionnelle');
    assert.equal(chips[0].suffix, '+2');
    assert.equal(chips[0].title, 'Types : Traditionnelle, Multi, Mystery');
    assert.equal(chips[1].text, 'Pays : France');
    assert.equal(chips[1].title, 'Pays : France');
});

test('activeFilterChips : période selon les bornes réellement personnalisées', () => {
    const mk = (startCustom, endCustom) => ({
        kind: 'period', id: 'dates', label: 'Période',
        startText: '01/01/2020', endText: '31/12/2020', startCustom, endCustom,
    });
    assert.equal(activeFilterChips([mk(true, true)], CHIP_TEXT)[0].text, 'Période : du 01/01/2020 au 31/12/2020');
    assert.equal(activeFilterChips([mk(true, false)], CHIP_TEXT)[0].text, 'Période : depuis le 01/01/2020');
    assert.equal(activeFilterChips([mk(false, true)], CHIP_TEXT)[0].text, "Période : jusqu'au 31/12/2020");
    // Une période entièrement au défaut n'est pas un filtre : pas de pastille.
    assert.deepEqual(activeFilterChips([mk(false, false)], CHIP_TEXT), []);
});

test('activeFilterChips : recherche citée, vide neutre, entrées inconnues ignorées', () => {
    assert.equal(
        activeFilterChips([{ kind: 'search', id: 'search', label: 'Recherche', value: ' abc ' }], CHIP_TEXT)[0].text,
        'Recherche : «abc»');
    assert.deepEqual(
        activeFilterChips([{ kind: 'search', id: 'search', label: 'Recherche', value: '   ' }], CHIP_TEXT), []);
    assert.deepEqual(
        activeFilterChips([{ kind: 'unknown', id: 'x', label: 'X' }, null], CHIP_TEXT), []);
});

// ---------------------------------------------------------------------------
// filterPeriodShortcutRange : raccourcis de période du panneau. « 12 derniers
// mois » reprend la convention de la page Statistiques (aujourd'hui compris,
// donc début au lendemain du même jour un an plus tôt).
// ---------------------------------------------------------------------------

test('filterPeriodShortcutRange : année calendaire entière', () => {
    const range = filterPeriodShortcutRange('current_year', new Date(2026, 11, 18));
    assert.deepEqual(range.start, new Date(2026, 0, 1));
    assert.deepEqual(range.end, new Date(2026, 11, 31));
});

test('filterPeriodShortcutRange : 12 derniers mois, aujourd’hui compris', () => {
    const range = filterPeriodShortcutRange('rolling_12_months', new Date(2026, 11, 18));
    assert.deepEqual(range.start, new Date(2025, 11, 19));
    assert.deepEqual(range.end, new Date(2026, 11, 18));
});

test('filterPeriodShortcutRange : fins de mois et années bissextiles', () => {
    // 31 mars : les 12 mois glissants commencent le 1er avril précédent.
    let range = filterPeriodShortcutRange('rolling_12_months', new Date(2026, 2, 31));
    assert.deepEqual(range.start, new Date(2025, 3, 1));
    assert.deepEqual(range.end, new Date(2026, 2, 31));
    // 28 février 2025 : le même jour en 2024 existe (année bissextile), le
    // lendemain est donc le 29 février.
    range = filterPeriodShortcutRange('rolling_12_months', new Date(2025, 1, 28));
    assert.deepEqual(range.start, new Date(2024, 1, 29));
    assert.deepEqual(range.end, new Date(2025, 1, 28));
});

test('filterPeriodShortcutRange : raccourci ou date invalide', () => {
    assert.equal(filterPeriodShortcutRange('all', new Date(2026, 0, 1)), null);
    assert.equal(filterPeriodShortcutRange('inconnu', new Date(2026, 0, 1)), null);
    assert.equal(filterPeriodShortcutRange('current_year', new Date(NaN)), null);
});
