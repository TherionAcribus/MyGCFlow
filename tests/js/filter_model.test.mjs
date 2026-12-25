// Filtres et restauration des sélections : une liste vide est neutre.
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    UNKNOWN_GEO,
    setGeoFilterTree,
    activeFilterChips,
    attributeKey,
    countFacetedValues,
    attributePresent,
    featureAttributes,
    featureOwner,
    filterFeaturesClientSide,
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

// --- filterFeaturesClientSide : prédicat du mode principal -------------------

const feat = (over = {}) => ({
    type: 'Feature',
    properties: {
        gc_code: 'GC123', name: 'Café des Sports', cache_type: 'Traditional Cache',
        container: 'Small', difficulty: 2, terrain: 1.5,
        country: 'France', state: 'Alsace', owner: 'geovelo',
        date_find: '2024-05-10', published_date: '2020-03-01',
        ...over,
    },
});
const lab = (over = {}) => feat({ source_kind: 'lab', cache_type: 'Adventure Lab', ...over });
const codes = (rows) => rows.map((f) => f.properties.gc_code);

test('filterFeaturesClientSide : sources — absent = neutre, liste = restriction, vide = rien', () => {
    const jeu = [feat(), lab({ gc_code: 'LABC1' })];
    assert.equal(filterFeaturesClientSide(jeu, {}).length, 2);
    assert.deepEqual(codes(filterFeaturesClientSide(jeu, { sources: ['geocache'] })), ['GC123']);
    assert.deepEqual(codes(filterFeaturesClientSide(jeu, { sources: ['lab'] })), ['LABC1']);
    assert.deepEqual(filterFeaturesClientSide(jeu, { sources: [] }), []);
    // kind absent de la feature = 'geocache' par convention.
    const sansKind = { type: 'Feature', properties: { gc_code: 'GCX' } };
    assert.deepEqual(codes(filterFeaturesClientSide([sansKind], { sources: ['geocache'] })), ['GCX']);
});

test('filterFeaturesClientSide : sélection vide neutre, valeurs à garder, vides exclus', () => {
    const micro = feat({ gc_code: 'GCMIC', container: 'Micro' });
    const sansTaille = feat({ gc_code: 'GCVIDE', container: null });
    const jeu = [feat(), micro, sansTaille];
    // Vide = neutre : tout passe.
    assert.equal(filterFeaturesClientSide(jeu, { container: [] }).length, 3);
    // Small ne garde que la Small ; Micro et la cache sans taille sortent —
    // une valeur vide ne correspond à aucune valeur gardée.
    assert.deepEqual(codes(filterFeaturesClientSide(jeu, { container: ['Small'] })), ['GC123']);
    // Difficulté/terrain : comparaison numérique, l'option « 1.5 » vaut 1.5.
    // GCVIDE a bien D 2 / T 1.5 (seule sa taille est vide) : elle passe.
    assert.deepEqual(codes(filterFeaturesClientSide(jeu, { difficulty: ['2'], terrain: ['1.5'] })), ['GC123', 'GCMIC', 'GCVIDE']);
    assert.deepEqual(filterFeaturesClientSide(jeu, { difficulty: ['5'] }), []);
    // Notation absente : exclue sous filtre actif, conservée en neutre.
    const sansDiff = feat({ gc_code: 'GCDNOD', difficulty: null });
    assert.deepEqual(filterFeaturesClientSide([sansDiff], { difficulty: ['2'] }), []);
    assert.deepEqual(codes(filterFeaturesClientSide([sansDiff], { difficulty: [] })), ['GCDNOD']);
    // Type : même règle, en chaînes (les trois sont des Traditional —
    // seule la taille de GCVIDE est vide, sans effet sur ce critère).
    assert.deepEqual(codes(filterFeaturesClientSide(jeu, { type: ['Traditional Cache'] })), ['GC123', 'GCMIC', 'GCVIDE']);
    assert.deepEqual(filterFeaturesClientSide(jeu, { type: ['Multi-cache'] }), []);
});

test('filterFeaturesClientSide : géographie en arbre et sentinelle « Non renseigné »', () => {
    // feat() : France/Alsace. L'arbre est enregistré comme le fait
    // l'interface — la restriction d'une région sur son pays en dépend.
    const sansPays = feat({ gc_code: 'GCGEO', country: null, state: null });
    const bretonne = feat({ gc_code: 'GCBRET', state: 'Bretagne' });
    const belge = feat({ gc_code: 'GCBELG', country: 'Belgique', state: 'Flandre' });
    const jeu = [feat(), sansPays, bretonne, belge];
    setGeoFilterTree({
        countryToStates: { France: ['Alsace', 'Bretagne'], Belgique: ['Flandre'] },
        regionToCounties: {},
    });
    try {
        // Pays seul : entier — le vide ne passe que par la sentinelle.
        assert.deepEqual(codes(filterFeaturesClientSide(jeu, { countries: ['France'] })), ['GC123', 'GCBRET']);
        assert.deepEqual(codes(filterFeaturesClientSide(jeu, { countries: [UNKNOWN_GEO] })), ['GCGEO']);
        assert.deepEqual(codes(filterFeaturesClientSide(jeu, { states: ['Alsace'] })), ['GC123']);
        // Pays + région de ce pays : restriction — l'Alsace sort…
        assert.deepEqual(codes(filterFeaturesClientSide(jeu, { countries: ['France'], states: ['Bretagne'] })), ['GCBRET']);
        // … mais la restriction n'affecte pas les autres pays cochés : la
        // Belgique reste entière, là où l'ancien ET strict la masquait.
        assert.deepEqual(codes(filterFeaturesClientSide(jeu, { countries: ['France', 'Belgique'], states: ['Bretagne'] })), ['GCBRET', 'GCBELG']);
        // Région seule, sans pays coché : inclusion additive de la région.
        assert.deepEqual(codes(filterFeaturesClientSide(jeu, { states: ['Bretagne'] })), ['GCBRET']);
    } finally {
        setGeoFilterTree(null);
    }
});

test('filterFeaturesClientSide : bornes de dates indépendantes, features sans date', () => {
    const sansDate = feat({ gc_code: 'GCNODATE', date_find: null });
    const jeu = [feat(), sansDate];
    // Deux bornes au défaut (null) = filtre inactif : les sans-date passent.
    assert.equal(filterFeaturesClientSide(jeu, { dates: { startDate: null, endDate: null } }).length, 2);
    // Une seule borne active contraint et écarte les sans-date.
    assert.deepEqual(codes(filterFeaturesClientSide(jeu, { dates: { startDate: '2024-01-01', endDate: null } })), ['GC123']);
    assert.deepEqual(filterFeaturesClientSide(jeu, { dates: { startDate: '2024-06-01', endDate: null } }), []);
    assert.deepEqual(codes(filterFeaturesClientSide(jeu, { dates: { startDate: null, endDate: '2024-12-31' } })), ['GC123']);
    // ISO invalide ou tronquée : pas une contrainte.
    assert.equal(filterFeaturesClientSide(jeu, { dates: { startDate: '10/05/2024', endDate: null } }).length, 2);
    // Période de pose : idem sur published_date.
    assert.deepEqual(filterFeaturesClientSide(jeu, { published_dates: { startDate: '2021-01-01', endDate: null } }), []);
});

test('filterFeaturesClientSide : exemptions et limites des Lab Caches', () => {
    const l = lab();
    // D/T, taille, attributs, propriétaire : jamais retirés pour un Lab.
    assert.deepEqual(codes(filterFeaturesClientSide([l], {
        difficulty: ['5'], terrain: ['5'], container: ['Micro'],
        owners: ['quelquun'], attributes: ['13'],
    })), ['GC123']);
    // Type, géographie, recherche et période de découverte s'appliquent.
    assert.deepEqual(filterFeaturesClientSide([l], { type: ['Traditional Cache'] }), []);
    assert.deepEqual(filterFeaturesClientSide([l], { countries: ['Belgique'] }), []);
    assert.deepEqual(filterFeaturesClientSide([l], { dates: { startDate: '2025-01-01', endDate: null } }), []);
    // Période de pose : publication inconnue = pas de retrait.
    const labSansPub = lab({ published_date: null });
    assert.deepEqual(codes(filterFeaturesClientSide([labSansPub], { published_dates: { startDate: '2021-01-01', endDate: null } })), ['GC123']);
    const cacheSansPub = feat({ published_date: null });
    assert.deepEqual(filterFeaturesClientSide([cacheSansPub], { published_dates: { startDate: '2021-01-01', endDate: null } }), []);
    // Publication connue hors fenêtre : le Lab sort.
    assert.deepEqual(filterFeaturesClientSide([l], { published_dates: { startDate: '2021-01-01', endDate: null } }), []);
});

test('filterFeaturesClientSide : attributs en ET, propriétaire en OU', () => {
    const avec = feat({ gc_code: 'GCATTR', attributes: [{ id: 13, name: 'a', inc: '1' }, { id: 7, name: 'b', inc: '1' }] });
    const partiel = feat({ gc_code: 'GCPART', attributes: [{ id: 13, name: 'a', inc: '1' }, { id: 7, name: 'b', inc: '0' }] });
    const jeu = [avec, partiel];
    assert.deepEqual(codes(filterFeaturesClientSide(jeu, { attributes: ['13'] })), ['GCATTR', 'GCPART']);
    // ET logique : il faut tous les attributs, inc '0' ne compte pas.
    assert.deepEqual(codes(filterFeaturesClientSide(jeu, { attributes: ['13', '7'] })), ['GCATTR']);
    // Propriétaire : placed_by en repli, owner absent ne matche rien.
    const parRepli = feat({ gc_code: 'GCREPLI', owner: null, placed_by: 'geovelo' });
    assert.deepEqual(codes(filterFeaturesClientSide([parRepli], { owners: ['geovelo'] })), ['GCREPLI']);
    const sansOwner = feat({ owner: null, placed_by: null });
    assert.deepEqual(filterFeaturesClientSide([sansOwner], { owners: ['geovelo'] }), []);
});

test('filterFeaturesClientSide : recherche normalisée, cache invalidé sur mutation', () => {
    const f = feat({ gc_code: 'GCCAFE', name: 'Les Érables ultimes' });
    // Accents ignorés, casse ignorée ; la recherche porte sur le code ou le nom.
    assert.deepEqual(codes(filterFeaturesClientSide([f], { search: 'erables' })), ['GCCAFE']);
    assert.deepEqual(codes(filterFeaturesClientSide([f], { search: 'ULTIMES' })), ['GCCAFE']);
    assert.deepEqual(codes(filterFeaturesClientSide([f], { search: 'gccafe' })), ['GCCAFE']);
    assert.deepEqual(filterFeaturesClientSide([f], { search: 'introuvable' }), []);
    // Le cache de normalisation suit une mutation en place du nom.
    f.properties.name = 'Cascade';
    assert.deepEqual(filterFeaturesClientSide([f], { search: 'erables' }), []);
    assert.deepEqual(codes(filterFeaturesClientSide([f], { search: 'cascade' })), ['GCCAFE']);
});

// ---------------------------------------------------------------------------
// countFacetedValues : compteurs « (n) » à facettes — chaque valeur compte
// les features qui passent TOUS LES AUTRES critères actifs (dimension additive
// retirée de son propre comptage ; attributs, restrictifs, comptés sous leur
// propre sélection). Cohérence vérifiée contre filterFeaturesClientSide.
// ---------------------------------------------------------------------------

const facetFeat = (over = {}) => ({ type: 'Feature', properties: {
    gc_code: 'GCX', name: 'Cache', source_kind: 'geocache', ...over } });

const FACET_FEATURES = [
    facetFeat({ gc_code: 'GC00001', cache_type: 'Traditional Cache', container: 'Small',
        difficulty: 2, terrain: 3, owner: 'Alice', country: 'France', date_find: '2024-05-10',
        attributes: [{ id: '13', name: 'Available', inc: '1' }, { id: '44', name: 'Flashlight', inc: '1' }] }),
    facetFeat({ gc_code: 'GC00002', cache_type: 'Traditional Cache', container: 'Micro',
        difficulty: 1.5, terrain: 1.5, owner: 'Bob', country: 'France', date_find: '2024-06-10',
        attributes: [{ id: '13', name: 'Available', inc: '1' }] }),
    facetFeat({ gc_code: 'GC00003', cache_type: 'Multi-cache', container: 'Regular',
        difficulty: 3, terrain: 2, owner: 'Alice', country: 'Belgique', date_find: '2024-07-10' }),
    facetFeat({ gc_code: 'GC00004', cache_type: 'Event Cache', container: 'Other',
        difficulty: 1, terrain: 1, owner: 'Bob', country: 'France', date_find: '2024-08-10' }),
    // Lab : pas de taille/D/T/attributs/propriétaire filtrable, géographie absente.
    facetFeat({ gc_code: null, name: 'Étape Lab', cache_type: 'Adventure Lab', source_kind: 'lab',
        date_find: '2024-09-10' }),
];

const NEUTRAL_SEL = { type: [], container: [], difficulty: [], terrain: [], attributes: [], owners: [], search: '' };

test('countFacetedValues : sélection neutre = inventaire brut, Labs hors D/T/taille/attributs/propriétaire', () => {
    const counts = countFacetedValues(FACET_FEATURES, { ...NEUTRAL_SEL });
    assert.equal(counts.type.get('Traditional Cache'), 2);
    assert.equal(counts.type.get('Adventure Lab'), 1);
    // Le Lab n'a pas de taille : absent des compteurs de container.
    assert.equal(counts.container.get('Small'), 1);
    assert.equal([...counts.container.values()].reduce((a, b) => a + b, 0), 4);
    // Clés numériques pour D/T, comme les valeurs d'options du panneau.
    assert.equal(counts.difficulty.get(1.5), 1);
    assert.equal(counts.terrain.get(3), 1);
    assert.equal(counts.owners.get('Alice'), 2);
    assert.equal(counts.owners.get('Bob'), 2);
    assert.equal(counts.attributes.get('13'), 2);
    assert.equal(counts.attributes.get('44'), 1);
});

test('countFacetedValues : filtre type actif — autres dimensions restreintes, type inchangé', () => {
    const sel = { ...NEUTRAL_SEL, type: ['Traditional Cache'] };
    const counts = countFacetedValues(FACET_FEATURES, sel);
    // Container compte les traditionnelles seules (plus le rien du Lab,
    // qui passe le critère type mais n'a pas de taille).
    assert.equal(counts.container.get('Small'), 1);
    assert.equal(counts.container.get('Micro'), 1);
    assert.equal(counts.container.get('Regular') || 0, 0);
    // La dimension filtrée compte sans son propre critère : inchangée.
    assert.equal(counts.type.get('Multi-cache'), 1);
    assert.equal(counts.type.get('Event Cache'), 1);
    // Cohérence avec le prédicat : compter par valeur parmi les filtrés.
    const rows = filterFeaturesClientSide(FACET_FEATURES, sel);
    for (const [v, n] of counts.container) {
        assert.equal(rows.filter(f => f.properties.container === v).length, n);
    }
});

test('countFacetedValues : propriétaires additifs — croisés aux autres dimensions seulement', () => {
    // Avec type ET owner cochés, le compteur d'un owner ignore le critère
    // owner mais subit le critère type : Alice n'a qu'une Multi-cache.
    const sel = { ...NEUTRAL_SEL, type: ['Multi-cache'], owners: ['Bob'] };
    const counts = countFacetedValues(FACET_FEATURES, sel);
    assert.equal(counts.owners.get('Alice'), 1);
    assert.equal(counts.owners.get('Bob') || 0, 0);
});

test('countFacetedValues : attributs restrictifs — comptés sous leur propre sélection', () => {
    // « 13 » coché : le compteur de « 44 » ne vaut que les caches portant
    // les deux — cocher 44 ne peut que réduire (ET logique).
    const counts = countFacetedValues(FACET_FEATURES, { ...NEUTRAL_SEL, attributes: ['13'] });
    assert.equal(counts.attributes.get('13'), 2);
    assert.equal(counts.attributes.get('44'), 1);
    const both = countFacetedValues(FACET_FEATURES, { ...NEUTRAL_SEL, attributes: ['13', '44'] });
    assert.equal(both.attributes.get('13'), 1);
});

test('countFacetedValues : exemption Labs — un Lab passe les autres critères dans les facettes', () => {
    // Container coché : les tailles comptent sans leur critère (inventaire),
    // mais le type « Adventure Lab » compte toujours 1 — le Lab n'est pas
    // retiré par le filtre de taille.
    const counts = countFacetedValues(FACET_FEATURES, { ...NEUTRAL_SEL, container: ['Small'] });
    assert.equal(counts.type.get('Adventure Lab'), 1);
    assert.equal(counts.type.get('Traditional Cache'), 1);
    assert.equal(counts.type.get('Multi-cache') || 0, 0);
});

test('countFacetedValues : recherche et dates croisent les facettes', () => {
    const byName = countFacetedValues(FACET_FEATURES, { ...NEUTRAL_SEL, search: 'gc00003' });
    assert.equal(byName.type.get('Multi-cache'), 1);
    assert.equal(byName.type.get('Traditional Cache') || 0, 0);
    const byDate = countFacetedValues(FACET_FEATURES, { ...NEUTRAL_SEL,
        dates: { startDate: '2024-06-01', endDate: '2024-07-31' } });
    // Seules GC00002 et GC00003 dans la fenêtre.
    assert.equal([...byDate.type.values()].reduce((a, b) => a + b, 0), 2);
});
