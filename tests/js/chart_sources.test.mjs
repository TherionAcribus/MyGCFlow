// Sources de la page Statistiques autres que les trouvailles
// (static/js/chart_sources.mjs) et graphiques sur plusieurs sources
// (chart_query.mjs › runChartQueries, mesure « actives »).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    STILL_ACTIVE_KEY, allowedGroupBy, allowedSplitBy, normalizeChartSpec, normalizeMeasure, sourceDimensions, sourceMeanFields,
} from '../../static/js/chart_spec.mjs';
import {
    dnfTable, evolutionTables, findsTable, ownedTable, posesTables, tableFromRecords,
} from '../../static/js/chart_sources.mjs';
import { OTHERS_KEY, activeAt, filterMask, runChartQueries, runChartQuery } from '../../static/js/chart_query.mjs';
import { makeLabels } from '../../static/js/chart_labels.mjs';
import { ageBucket, dayNumber, ymdOfDay } from '../../static/js/stats_model.mjs';
import { UNDATED_VISIBLE_DAYS } from '../../static/js/evolution_timeline.mjs';

const day = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return dayNumber({ y, m, d });
};
const TODAY = day('2026-11-08');
const feature = (props) => ({ type: 'Feature', geometry: null, properties: props });

test('table générique : jours, publication, fin, dictionnaires, lignes sans date écartées', () => {
    const table = tableFromRecords([
        { day: day('2024-03-01'), published: day('2024-03-01'), endDay: day('2025-01-01'), cache_type: 'Traditional Cache', county: 'Finistère' },
        { day: day('2024-03-05'), cache_type: 'Traditional Cache', finder: 'Alice', difficulty: '1.5' },
        { day: NaN, cache_type: 'Mystery' },
    ], { source: 'test' });
    assert.equal(table.n, 2);
    assert.equal(table.undated, 1);
    assert.equal(table.endDay[0], day('2025-01-01'));
    assert.ok(Number.isNaN(table.endDay[1]));
    assert.equal(table.age[0], 0);
    assert.deepEqual(table.dicts.cache_type, ['Traditional Cache']);
    assert.deepEqual(table.dicts.county, ['Finistère']);
    assert.equal(table.county[1], -1);
    assert.equal(table.dicts.finder[table.finder[1]], 'Alice');
    assert.equal(table.difficulty[1], 1.5);
    // L'étendue court jusqu'au dernier archivage.
    assert.deepEqual(table.extent, { first: day('2024-03-01'), last: day('2025-01-01') });
    assert.ok(Number.isNaN(findsTable({ count: 1, date: ['2024-01-01'] }).endDay[0]));
});

test('DNF : un enregistrement par DNF, propriétés de la cache', () => {
    const table = dnfTable({
        features: [
            feature({ gc_code: 'GC1', cache_type: 'Unknown Cache', difficulty: 4, owner: 'Bob', date_find: '2024-01-01', dnf_dates: ['2024-01-01', '2024-06-01'] }),
            feature({ gc_code: 'GC2', cache_type: 'Traditional Cache', date_find: '2025-02-02' }),
        ],
    });
    assert.equal(table.n, 3);
    assert.deepEqual([...table.y], [2024, 2024, 2025]);
    assert.equal(table.dicts.owner[table.owner[0]], 'Bob');
    assert.equal(dnfTable(null).n, 0);
});

test('caches posées : une par pose, active jusqu\'à son dernier archivage', () => {
    const table = ownedTable({
        features: [
            feature({ gc_code: 'GC1', date_find: '2020-01-01', owner: 'Moi', owner_states: [['2020-01-01', 0], ['2022-05-01', 2]] }),
            feature({ gc_code: 'GC2', date_find: '2021-01-01', owner_states: [['2021-01-01', 0], ['2021-06-01', 2], ['2021-07-01', 0]] }),
            feature({ gc_code: 'GC3', date_find: '2023-01-01', owner_states: [] }),
        ],
    });
    assert.equal(table.n, 3);
    assert.equal(table.endDay[0], day('2022-05-01'));
    // Désarchivée ensuite : toujours active.
    assert.ok(Number.isNaN(table.endDay[1]));
    assert.deepEqual(table.dicts.owner, []);
});

function posesPayload() {
    return {
        origin: '2020-01-01',
        count: 2,
        code: ['GCA', 'GCB'],
        name: ['Cache A', ''],
        placed: [0, 100],
        type: [0, 1], types: ['Traditional Cache', 'Multi-cache'],
        size: [0, 0], sizes: ['Small'],
        difficulty: [0, 1], difficulties: ['1.5', '3'],
        terrain: [0, 0], terrains: ['2'],
        country: [0, 0], countries: ['France'],
        region: [0, 0], regions: ['Bretagne'],
        logKinds: ['publish', 'find', 'dnf', 'note'],
        authors: ['Alice', 'Bob'],
        ev: {
            cache: [0, 0, 1, 1, 0],
            day: [0, 10, 120, 130, 400],
            kind: [0, 1, 1, 2, 1],
            fav: [0, 1, 0, 0, 0],
            folded: [0, 0, 0, 0, 0],
            author: [-1, 0, 1, 0, 0],
        },
    };
}

test('Mes poses : trouvailles, DNF et favoris reçus, avec la cache et le visiteur', () => {
    const { received, dnf, favorites, logs } = posesTables(posesPayload());
    assert.equal(received.n, 3);
    assert.equal(dnf.n, 1);
    assert.equal(favorites.n, 1);
    // La cache est identifiée par son code GC ; le nom vient de cacheNames.
    assert.equal(received.dicts.cache[received.cache[0]], 'GCA');
    assert.equal(received.dicts.cache[received.cache[1]], 'GCB');
    assert.equal(received.cacheNames.get('GCA'), 'Cache A');
    // Sans nom : le code.
    assert.equal(received.cacheNames.get('GCB'), 'GCB');
    assert.equal(received.cacheNames, logs.cacheNames);
    assert.equal(received.dicts.finder[received.finder[1]], 'Bob');
    assert.equal(received.difficulty[1], 3);
    assert.equal(received.age[0], 2);    // 10 jours après la publication
    assert.equal(posesTables({ count: 0 }).received.n, 0);
});

test('Mes poses : la confidentialité transforme le trouveur, comptes préservés', () => {
    const finderOf = (table, row) => table.dicts.finder[table.finder[row]];
    // Rangées des trouvailles reçues : Alice, Bob, Alice (indices d'auteur 0, 1, 0).
    const initials = posesTables(posesPayload(), { privacy: { mode: 'initials', exclude: [] } }).received;
    assert.equal(finderOf(initials, 0), 'A. #1');
    assert.equal(finderOf(initials, 1), 'B. #2');
    assert.equal(finderOf(initials, 2), 'A. #1');

    const hidden = posesTables(posesPayload(), {
        privacy: { mode: 'hidden', exclude: [] }, hiddenLabel: 'Un visiteur',
    }).received;
    // Formes non uniques distinguées par l'indice de l'auteur : comptes exacts.
    assert.equal(finderOf(hidden, 0), 'Un visiteur #1');
    assert.equal(finderOf(hidden, 1), 'Un visiteur #2');

    // Exclusion en mode « show » : masquée avec discriminant, les autres en clair.
    const excluded = posesTables(posesPayload(), { privacy: { mode: 'show', exclude: ['alice'] } }).received;
    assert.equal(finderOf(excluded, 0), '… #1');
    assert.equal(finderOf(excluded, 1), 'Bob');

    // Mode « show » sans exclusion : en clair, sans discriminant.
    const shown = posesTables(posesPayload(), { privacy: { mode: 'show', exclude: [] } }).received;
    assert.equal(finderOf(shown, 0), 'Alice');

    // DNF et favoris reçus suivent la même règle.
    const dnf = posesTables(posesPayload(), { privacy: { mode: 'initials', exclude: [] } });
    assert.equal(finderOf(dnf.dnf, 0), 'A. #1');
    assert.equal(finderOf(dnf.favorites, 0), 'A. #1');
});

test('caches posées : durée de vie, statut, position et zones', () => {
    const table = ownedTable({
        features: [
            feature({ gc_code: 'GC1', date_find: '2020-01-01', owner_states: [['2020-01-01', 0], ['2020-10-01', 2]],
                lat: 48.1, lon: -3.2, zone_country: 'FR', zone_region: 'FR-BRE', zone_subregion: 'FR-29' }),
            feature({ gc_code: 'GC2', date_find: '2021-01-01', owner_states: [], lat: null, lon: null, zone_country: null }),
        ],
    });
    // Durée de vie : de la pose à l'archivage (« 6 à 12 mois »), rien tant qu'elle vit.
    assert.equal(table.age[0], 4);
    assert.equal(table.ageDays[0], day('2020-10-01') - day('2020-01-01'));
    assert.equal(table.age[1], -1);
    assert.ok(Number.isNaN(table.ageDays[1]));
    assert.equal(table.lat[0], 48.1);
    assert.ok(Number.isNaN(table.lat[1]));
    assert.equal(table.dicts.zone_subregion[table.zone_subregion[0]], 'FR-29');
    assert.equal(table.zone_country[1], -1);
    const run = (spec) => runChartQuery(normalizeChartSpec(spec), table, { today: TODAY });
    const status = run({ source: 'owned', groupBy: 'status', periods: [{ kind: 'all' }] });
    assert.deepEqual(status.keys, ['active', 'archived']);
    assert.deepEqual(status.series[0].values, [1, 1]);
    const lifetime = run({ source: 'owned', groupBy: 'lifetime', periods: [{ kind: 'all' }] });
    assert.deepEqual(lifetime.keys, [4, STILL_ACTIVE_KEY]);
    const mean = run({ source: 'owned', measure: { op: 'mean', field: 'lifetime' }, groupBy: 'none', periods: [{ kind: 'all' }] });
    assert.ok(Math.abs(mean.series[0].values[0] - 274 / 365.25) < 1e-9);
});

test('Mes poses : tous les logs, type, statut et zones de la cache', () => {
    const payload = {
        ...posesPayload(), archived: [-1, 300],
        lat: [48, 47.5], lon: [-3, -2.5],
        zone_country: ['FR', 'FR'], zone_region: ['FR-BRE', 'FR-BRE'], zone_subregion: ['FR-29', null],
    };
    const { received, logs } = posesTables(payload);
    // Tous les logs, publication comprise (auteur inconnu : pas de visiteur).
    assert.equal(logs.n, 5);
    assert.deepEqual([...logs.log_kind].map((i) => logs.dicts.log_kind[i]), ['publish', 'find', 'find', 'dnf', 'find']);
    assert.equal(logs.finder[0], -1);
    // Statut actuel de la cache : la B est archivée depuis (jour 300).
    assert.ok(Number.isNaN(received.endDay[0]));
    assert.equal(received.endDay[1], day('2020-01-01') + 300);
    assert.equal(received.dicts.zone_subregion[received.zone_subregion[0]], 'FR-29');
    assert.equal(received.zone_subregion[1], -1);
    assert.equal(received.lon[1], -2.5);
    // Année de pose de la cache.
    assert.deepEqual([...received.publishedYear], [2020, 2020, 2020]);
    const run = (spec, table) => runChartQuery(normalizeChartSpec(spec), table, { today: TODAY });
    const byStatus = run({ source: 'poses.received', groupBy: 'status', periods: [{ kind: 'all' }] }, received);
    assert.deepEqual(byStatus.keys, ['active', 'archived']);
    assert.deepEqual(byStatus.series[0].values, [2, 1]);
    const byKind = run({ source: 'poses.logs', groupBy: 'log_kind', periods: [{ kind: 'all' }],
        filters: { log_kind: ['find', 'dnf'] } }, logs);
    assert.deepEqual(byKind.keys, ['find', 'dnf']);
    assert.deepEqual(byKind.series[0].values, [3, 1]);
});

test('Mes poses : nouveau visiteur ou déjà venu, par source et par auteur', () => {
    const payload = posesPayload();
    // Trouvailles reçues : Alice (j10), Bob (j120), Alice (j400) ; DNF : Alice (j130).
    const { received, dnf, logs } = posesTables(payload, { privacy: { mode: 'hidden', exclude: [] } });
    const kinds = (table) => [...table.newcomer].map((i) => (i < 0 ? null : table.dicts.newcomer[i]));
    assert.deepEqual(kinds(received), ['new', 'new', 'returning']);
    // Premier DNF d'Alice : nouveau dans la source des DNF, même après une trouvaille.
    assert.deepEqual(kinds(dnf), ['new']);
    // La dimension n'est pas proposée pour tous les logs.
    assert.ok(!sourceDimensions('poses.logs').includes('newcomer'));
    assert.ok(sourceDimensions('poses.received').includes('newcomer'));
    assert.equal(logs.n, 5);
    const result = runChartQuery(normalizeChartSpec({ source: 'poses.received', groupBy: 'newcomer', periods: [{ kind: 'all' }] }),
        received, { today: TODAY });
    assert.deepEqual(result.keys, ['new', 'returning']);
    assert.deepEqual(result.series[0].values, [2, 1]);
});

test('Mes poses : taux de favoris et taux de DNF, en pourcentage', () => {
    const { received, logs, dnf } = posesTables(posesPayload());
    const run = (spec, table) => runChartQuery(normalizeChartSpec(spec), table, { today: TODAY });
    // 1 favori sur 3 trouvailles.
    const fav = run({ source: 'poses.received', measure: { op: 'mean', field: 'fav_rate' }, groupBy: 'none', periods: [{ kind: 'all' }] }, received);
    assert.ok(Math.abs(fav.series[0].values[0] - 100 / 3) < 1e-9);
    // Sur tous les logs : la publication ne compte pas.
    const favLogs = run({ source: 'poses.logs', measure: { op: 'mean', field: 'fav_rate' }, groupBy: 'none', periods: [{ kind: 'all' }] }, logs);
    assert.ok(Math.abs(favLogs.series[0].values[0] - 100 / 3) < 1e-9);
    // DNF : cache B = 1 trouvaille + 1 DNF → 50 % ; cache A = 2 trouvailles → 0 %.
    const dnfRate = run({ source: 'poses.logs', measure: { op: 'mean', field: 'dnf_rate' }, groupBy: 'cache', periods: [{ kind: 'all' }] }, logs);
    const byCache = Object.fromEntries(dnfRate.keys.map((k, i) => [k, dnfRate.series[0].values[i]]));
    assert.deepEqual(byCache, { GCA: 0, GCB: 50 });
    // Taux proposés seulement là où l'indicateur existe ; jamais en médiane.
    assert.deepEqual(sourceMeanFields('poses.received').filter((f) => f.endsWith('_rate')), ['fav_rate']);
    assert.deepEqual(sourceMeanFields('poses.logs').filter((f) => f.endsWith('_rate')), ['fav_rate', 'dnf_rate']);
    assert.deepEqual(sourceMeanFields(['poses.dnf']).filter((f) => f.endsWith('_rate')), []);
    assert.deepEqual(sourceMeanFields('finds').filter((f) => f.endsWith('_rate')), []);
    assert.deepEqual(normalizeMeasure({ op: 'median', field: 'dnf_rate' }, 'poses.logs'), { op: 'median', field: 'difficulty' });
    assert.equal(dnf.fav[0], -1);
});

test('Mes poses : courbes de lancement — cumul par cache depuis la publication', () => {
    // Cache A publiée le 01/01/2020 : trouvailles aux jours 10 et 400 ;
    // cache B publiée le jour 100 : une trouvaille au jour 120 (et un DNF).
    const { received } = posesTables(posesPayload());
    const run = (spec, today = TODAY) => runChartQuery(normalizeChartSpec(spec), received, { today });
    const byCache = run({ source: 'poses.received', measure: { op: 'launch' }, groupBy: 'months_since_pub', splitBy: 'cache',
        periods: [{ kind: 'all' }], view: { chart: 'line' } });
    const series = Object.fromEntries(byCache.series.map((s) => [s.split, s.values]));
    // A : 1 au premier mois, 2 à partir du 14ᵉ mois (jour 400).
    assert.equal(series.GCA[0], 1);
    assert.equal(series.GCA[12], 1);
    assert.equal(series.GCA[13], 2);
    assert.equal(series.GCB[0], 1);
    // Sans 2ᵉ dimension : la moyenne par cache.
    const mean = run({ source: 'poses.received', measure: { op: 'launch' }, groupBy: 'months_since_pub', periods: [{ kind: 'all' }] });
    assert.equal(mean.series[0].values[0], 1);
    assert.equal(mean.series[0].values[13], 1.5);
    assert.equal(mean.meta.caches, 2);
    // Pas de plat inventé au-delà de l'âge : au 15/07/2020, A a 6 mois, B 3.
    const early = run({ source: 'poses.received', measure: { op: 'launch' }, groupBy: 'weeks_since_pub', splitBy: 'cache',
        periods: [{ kind: 'all' }] }, day('2020-07-15'));
    const weeks = Object.fromEntries(early.series.map((s) => [s.split, s.values]));
    const lastOf = (values) => values.findLastIndex((v) => v !== null);
    assert.equal(early.keys.length, Math.floor((day('2020-07-15') - day('2020-01-01')) / 7) + 1);
    assert.equal(lastOf(weeks.GCA), early.keys.length - 1);
    assert.equal(lastOf(weeks.GCB), Math.floor((day('2020-07-15') - (day('2020-01-01') + 100)) / 7));
    // La période choisit les caches par leur publication.
    const only2020 = run({ source: 'poses.received', measure: { op: 'launch' }, groupBy: 'months_since_pub', splitBy: 'cache',
        periods: [{ kind: 'range', from: '2020-03-01', to: '2020-12-31' }] });
    assert.deepEqual(only2020.series.map((s) => s.split), ['GCB']);
    // Vocabulaire : axes, découpages et formes propres à la mesure.
    const spec = normalizeChartSpec({ source: 'poses.received', measure: { op: 'launch' }, groupBy: 'year', splitBy: 'finder', view: { chart: 'bar' } });
    assert.ok(['weeks_since_pub', 'months_since_pub'].includes(spec.groupBy));
    assert.equal(spec.splitBy, null);
    assert.equal(spec.view.chart, 'line');
    assert.deepEqual(normalizeMeasure({ op: 'launch' }, 'finds'), { op: 'count' });
    assert.ok(!allowedGroupBy({ op: 'count' }, 'poses.received').includes('months_since_pub'));
    assert.ok(!allowedSplitBy('year', 'poses.received', { op: 'count' }).includes('months_since_pub'));
});

test('Mes poses : frise de vie — couloirs d’état et logs datés par cache', () => {
    const payload = {
        ...posesPayload(), archived: [-1, 300],
        // A : désactivée du jour 50 au jour 80 ; B : archivée au jour 300.
        st: { cache: [0, 0, 0, 1, 1], day: [0, 50, 80, 100, 300], state: [0, 1, 0, 0, 2], synthetic: [0, 0, 0, 0, 0] },
    };
    const { logs } = posesTables(payload);
    const life = logs.lifelines.get('GCA');
    assert.equal(life.name, 'Cache A');
    const o = day('2020-01-01');
    assert.deepEqual(life.segments, [[o, o + 50, 0], [o + 50, o + 80, 1], [o + 80, NaN, 0]]);
    assert.ok(Number.isNaN(life.end));
    const b = logs.lifelines.get('GCB');
    // Rien après l'archivage définitif.
    assert.deepEqual(b.segments, [[o + 100, o + 300, 0]]);
    assert.equal(b.end, o + 300);
    const spec = normalizeChartSpec({ source: 'poses.logs', groupBy: 'cache', splitBy: 'log_kind', periods: [{ kind: 'all' }],
        view: { chart: 'lifeline' } });
    assert.equal(spec.view.chart, 'lifeline');
    const result = runChartQuery(spec, logs, { today: TODAY });
    // Ordre naturel : par apparition (A avant B), quel que soit le nombre de logs.
    assert.deepEqual(result.keys, ['GCA', 'GCB']);
    assert.equal(result.lifeline.rows[0], life);
    assert.equal(result.lifeline.to, TODAY);
    // Depuis la première apparition, même avant le premier log retenu.
    assert.equal(result.lifeline.from, o);
    // Logs rangés par série (type de log) : les trois trouvailles, sur leur cache.
    const finds = result.lifeline.events[result.lifeline.splits.indexOf('find')];
    assert.deepEqual(finds.map(([i]) => i).sort(), [0, 0, 1]);
    // Pas de frise hors de Mes poses, ni sur une autre mesure.
    assert.notEqual(normalizeChartSpec({ source: 'finds', groupBy: 'cache_type', view: { chart: 'lifeline' } }).view.chart, 'lifeline');
    assert.notEqual(normalizeChartSpec({ source: 'poses.logs', groupBy: 'cache', measure: { op: 'distinct', field: 'finder' },
        view: { chart: 'lifeline' } }).view.chart, 'lifeline');
});

test('Mes poses : deux caches homonymes distinguées par leur code', () => {
    // A et B portent le même nom : chacune garde sa courbe, sa frise et sa
    // case (clés = codes) ; leurs noms affichés sont suffixés « (GCA) » /
    // « (GCB) ».
    const payload = { ...posesPayload(), name: ['Même nom', 'Même nom'] };
    const { received, logs } = posesTables(payload);
    assert.deepEqual(received.dicts.cache, ['GCA', 'GCB']);
    assert.deepEqual([...received.cacheNames], [['GCA', 'Même nom (GCA)'], ['GCB', 'Même nom (GCB)']]);
    // Les deux vies sont dans la frise (la seconde n'est plus écartée).
    assert.equal(logs.lifelines.size, 2);
    assert.equal(logs.lifelines.get('GCA').name, 'Même nom (GCA)');
    assert.equal(logs.lifelines.get('GCB').name, 'Même nom (GCB)');
    // Dimension `cache` : deux cases distinctes.
    const run = (spec) => runChartQuery(normalizeChartSpec(spec), received, { today: TODAY });
    const byCache = run({ source: 'poses.received', groupBy: 'cache', periods: [{ kind: 'all' }] });
    assert.deepEqual(
        Object.fromEntries(byCache.keys.map((k, i) => [k, byCache.series[0].values[i]])),
        { GCA: 2, GCB: 1 },
    );
    // Sans doublon : pas de suffixe.
    const plain = posesTables(posesPayload());
    assert.deepEqual([...plain.received.cacheNames], [['GCA', 'Cache A'], ['GCB', 'GCB']]);
    assert.equal(plain.logs.lifelines.get('GCA').name, 'Cache A');
});

test('filtre « Cache » : par code GC, sur toutes les sources', () => {
    const { received, logs } = posesTables(posesPayload());
    const kept = (table, filters) => [...filterMask(table, filters)].reduce((a, b) => a + b, 0);
    // Trouvailles reçues : A (j10, j400), B (j120).
    assert.equal(kept(received, { cache: ['GCA'] }), 2);
    assert.equal(kept(received, { cache: ['GCB'] }), 1);
    // Plusieurs codes : un groupe (« l'une ou l'autre »).
    assert.equal(kept(received, { cache: ['GCA', 'GCB'] }), 3);
    assert.equal(kept(logs, { cache: ['GCA'] }), 3);
    // Un nom n'est pas un code : rien (un renommage ne déplace pas le filtre).
    assert.equal(kept(received, { cache: ['Cache A'] }), 0);
    // Les autres sources portent le code : le même filtre y vaut.
    const owned = ownedTable({ features: [
        { properties: { gc_code: 'GCA', date_find: '2020-01-01', owner_states: [] } },
        { properties: { gc_code: 'GCZ', date_find: '2021-01-01', owner_states: [] } },
    ] });
    assert.equal(kept(owned, { cache: ['GCA'] }), 1);
    const finds = findsTable({ count: 2, date: ['2024-01-01', '2024-01-02'], code: ['GCA', 'GC9'] });
    assert.equal(kept(finds, { cache: ['GC9'] }), 1);
    // Cache sans code : sa clé est son libellé, le filtre la retrouve.
    const nocode = posesTables({ ...posesPayload(), code: ['GCA', ''], name: ['Cache A', 'Sans code'] }).received;
    assert.equal(nocode.dicts.cache[nocode.cache[1]], 'Sans code');
    assert.equal(kept(nocode, { cache: ['Sans code'] }), 1);
});

test('libellés d’une cache : son nom, le code dans les filtres et les infobulles', () => {
    const { received } = posesTables({ ...posesPayload(), name: ['Cache A', 'Même (GCB)'] });
    const labels = makeLabels({ locale: 'fr', cacheName: (code) => received.cacheNames.get(code) || null });
    assert.equal(labels.axisLabel('cache', 'GCA'), 'Cache A');
    assert.equal(labels.axisLabel('cache', 'GCA', { long: true }), 'Cache A · GCA');
    assert.equal(labels.filterValue('cache', 'GCA'), 'Cache A · GCA');
    // Le code déjà dans le nom (homonymes) : pas deux fois.
    assert.equal(labels.filterValue('cache', 'GCB'), 'Même (GCB)');
    // Cache inconnue (filtre enregistré, cache disparue) : son code.
    assert.equal(labels.filterValue('cache', 'GCX'), 'GCX');
    assert.equal(makeLabels({ locale: 'fr' }).axisLabel('cache', 'GCA'), 'GCA');
});

test('Mes poses : premier trouveur, délai, fidélité, caches endormies', () => {
    // Trouvailles reçues : Alice sur A (j10), Bob sur B (j120), Alice sur A (j400).
    const payload = { ...posesPayload(), archived: [-1, 300] };
    const { received, logs } = posesTables(payload);
    const firstFind = (table) => [...table.first_find].map((i) => (i < 0 ? null : table.dicts.first_find[i]));
    assert.deepEqual(firstFind(received), ['ftf', 'ftf', 'later']);
    // Hors des trouvailles (publication, DNF) : sans objet.
    assert.deepEqual(firstFind(logs), [null, 'ftf', 'ftf', null, 'later']);
    // Fidélité : Alice a trouvé 1 cache (A, deux fois), Bob 1 ; dans tous
    // les logs, Alice en a deux (trouvaille sur A, DNF sur B).
    assert.deepEqual([...received.loyalty], [0, 0, 0]);
    assert.deepEqual([...logs.loyalty], [-1, 1, 0, 1, 1]);
    const run = (spec, table = received) => runChartQuery(normalizeChartSpec(spec), table, { today: TODAY });
    // Délai avant le premier trouveur : 10 jours pour A, 20 pour B.
    const delay = run({ source: 'poses.received', measure: { op: 'mean', field: 'ftf_delay' }, groupBy: 'cache', periods: [{ kind: 'all' }] });
    assert.deepEqual(Object.fromEntries(delay.keys.map((k, i) => [k, delay.series[0].values[i]])), { GCA: 10, GCB: 20 });
    const median = run({ source: 'poses.received', measure: { op: 'median', field: 'ftf_delay' }, groupBy: 'none', periods: [{ kind: 'all' }] });
    assert.equal(median.series[0].values[0], 15);
    // Chasseurs de FTF : filtre sur la première trouvaille.
    const hunters = run({ source: 'poses.received', groupBy: 'finder', filters: { first_find: ['ftf'] }, periods: [{ kind: 'all' }] });
    assert.deepEqual(hunters.series[0].values.reduce((a, b) => a + b, 0), 2);
    // Visiteurs par tranche de fidélité.
    const loyal = run({ source: 'poses.received', measure: { op: 'distinct', field: 'finder' }, groupBy: 'loyalty', periods: [{ kind: 'all' }] });
    assert.deepEqual(loyal.keys, [0]);
    assert.deepEqual(loyal.series[0].values, [2]);
    // Caches endormies : jours depuis la dernière trouvaille, jusqu'à
    // aujourd'hui ; filtre « encore en place » (B est archivée).
    const sleeping = run({ source: 'poses.received', measure: { op: 'since_last' }, groupBy: 'cache', filters: { status: ['active'] },
        periods: [{ kind: 'all' }] });
    assert.deepEqual(sleeping.keys, ['GCA']);
    assert.equal(sleeping.series[0].values[0], TODAY - (day('2020-01-01') + 400));
    // Sur une période close : jusqu'à sa fin.
    const in2020 = run({ source: 'poses.received', measure: { op: 'since_last' }, groupBy: 'none', periods: [{ kind: 'year', year: 2020 }] });
    assert.equal(in2020.series[0].values[0], day('2020-12-31') - (day('2020-01-01') + 120));
    // Pas sur un axe de temps.
    assert.ok(!allowedGroupBy({ op: 'since_last' }, 'poses.received').includes('month'));
    // Délai proposé sur les trouvailles seulement.
    assert.ok(sourceMeanFields('poses.received').includes('ftf_delay'));
    assert.ok(!sourceMeanFields('poses.dnf').includes('ftf_delay'));
});

test('grille croisée par cache : une ligne par cache, au-delà de la palette', () => {
    const records = Array.from({ length: 12 }, (_, k) => ({ day: day('2024-01-01') + k * 31, cache: `Cache ${k + 1}`, code: `GC${k}` }));
    const table = tableFromRecords(records, { source: 'poses.received' });
    const run = (spec) => runChartQuery(normalizeChartSpec(spec), table, { today: TODAY });
    const grid = run({ source: 'poses.received', groupBy: 'month', splitBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'heatmap', top: 20 } });
    assert.equal(grid.series.length, 12);
    assert.ok(!grid.series.some((s) => s.split === OTHERS_KEY));
    // Ailleurs, toujours la palette (8 séries).
    const bars = run({ source: 'poses.received', groupBy: 'month', splitBy: 'cache', periods: [{ kind: 'all' }], view: { chart: 'bar', top: 20 } });
    assert.equal(bars.series.length, 8);
});

function evolutionPayload() {
    return {
        origin: '2020-01-01',
        count: 4,
        code: ['GC1', 'GC2', 'GC3', 'GC4'],
        placed: [0, 31, 366, 400],
        archived: [366, -1, -1, -1],
        status: [1, 0, 2, 0],
        type: [0, 0, 1, 0], types: ['Traditional Cache', 'Earthcache'],
        size: [0, 0, 0, 0], sizes: ['Micro'],
        difficulty: [0, 0, 0, 0], difficulties: ['1'],
        terrain: [0, 0, 0, 0], terrains: ['1'],
        country: [0, 0, 0, 0], countries: ['France'],
        region: [0, 0, 0, 0], regions: ['Bretagne'],
        county: [0, 1, 0, 0], counties: ['Finistère', 'Morbihan'],
    };
}

test('Évolution : publiées (actives jusqu\'à l\'archivage), archivages datés seulement', () => {
    // Défaut (« hide », comme la carte) : GC3, archivée sans date, écartée.
    const { placed, archived } = evolutionTables(evolutionPayload());
    assert.equal(placed.n, 3);
    assert.equal(archived.n, 1);
    assert.equal(archived.day[0], day('2021-01-01'));
    assert.equal(placed.dicts.county[placed.county[1]], 'Morbihan');
    assert.equal(placed.undatedArchived, 1);
    assert.equal(placed.undatedMode, 'hide');
    assert.ok(!placed.code.includes('GC3'));
    // Mode inconnu : défaut de la carte.
    assert.equal(evolutionTables(evolutionPayload(), { undatedMode: 'x' }).placed.undatedMode, 'hide');
});

test('Évolution : propriétaire, jour de pose et durée de vie sur les deux tables', () => {
    const payload = { ...evolutionPayload(), owner: [0, 1, 0, 1], owners: ['Alice', 'Bob'] };
    const { placed, archived } = evolutionTables(payload, { undatedMode: 'keep' });
    const row = (table, code) => table.code.indexOf(code);
    assert.equal(placed.dicts.owner[placed.owner[row(placed, 'GC2')]], 'Bob');
    // GC1 posée le 1/1/2020, archivée le 1/1/2021 : 1 à 2 ans (tranche 5).
    const g1 = row(placed, 'GC1');
    assert.equal(placed.published[g1], day('2020-01-01'));
    assert.equal(placed.publishedYear[g1], 2020);
    assert.equal(placed.age[g1], 5);
    assert.equal(placed.ageDays[g1], 366);
    // Encore active : pas de durée de vie.
    assert.equal(placed.age[row(placed, 'GC2')], -1);
    assert.ok(Number.isNaN(placed.ageDays[row(placed, 'GC2')]));
    // Archivages : âge au jour de l'archivage, année de publication = pose.
    assert.equal(archived.publishedYear[0], 2020);
    assert.equal(archived.age[0], 5);
    assert.equal(archived.ageDays[0], 366);
    assert.equal(archived.dicts.owner[archived.owner[0]], 'Alice');
});

test("Évolution : jour du dernier export sur les deux tables (NaN s'il manque)", () => {
    const dated = evolutionTables({ ...evolutionPayload(), meta: { snapshotDate: '2021-03-01' } });
    assert.equal(dated.placed.snapshotDay, day('2021-03-01'));
    assert.equal(dated.archived.snapshotDay, day('2021-03-01'));
    assert.ok(Number.isNaN(evolutionTables(evolutionPayload()).placed.snapshotDay));
    assert.ok(Number.isNaN(evolutionTables({ ...evolutionPayload(), meta: { snapshotDate: null } }).placed.snapshotDay));
    assert.ok(Number.isNaN(evolutionTables(null).placed.snapshotDay));
});

test('Évolution : archivées sans date selon le réglage de la carte', () => {
    // « keep » : publiée, active jusqu'au bout, jamais archivée.
    const keep = evolutionTables(evolutionPayload(), { undatedMode: 'keep' });
    assert.equal(keep.placed.n, 4);
    assert.equal(keep.archived.n, 1);
    const k = keep.placed.code.indexOf('GC3');
    assert.ok(Number.isNaN(keep.placed.endDay[k]));
    assert.equal(keep.placed.undatedMode, 'keep');
    // « expire » : archivée 7 jours après sa publication, archivage compté.
    const expire = evolutionTables(evolutionPayload(), { undatedMode: 'expire' });
    assert.equal(expire.placed.n, 4);
    const e = expire.placed.code.indexOf('GC3');
    assert.equal(expire.placed.endDay[e], day('2021-01-01') + UNDATED_VISIBLE_DAYS);
    assert.equal(expire.archived.n, 2);
    assert.deepEqual([...expire.archived.day].sort((a, b) => a - b),
        [day('2021-01-01'), day('2021-01-01') + UNDATED_VISIBLE_DAYS]);
    // Actives en fin de période : comme la carte (keep = 3, expire et hide = 2).
    const active = (tables) => runChartQuery(normalizeChartSpec({ source: 'evolution:1', measure: { op: 'active' }, groupBy: 'none' }),
        tables.placed, { today: TODAY }).series[0].values[0];
    assert.equal(active(keep), 3);
    assert.equal(active(expire), 2);
    assert.equal(active(evolutionTables(evolutionPayload())), 2);
});

// Ancienne conversion (un enregistrement par cache, puis tableFromRecords) :
// la conversion directe en colonnes doit rendre exactement la même table.
function evolutionTablesByRecords(payload, mode = 'hide') {
    const placed = [];
    const archived = [];
    if (payload && Number.isInteger(payload.count)) {
        const origin = dayNumber({ y: +payload.origin.slice(0, 4), m: +payload.origin.slice(5, 7), d: +payload.origin.slice(8, 10) });
        const dict = (list, i) => (Array.isArray(list) && i >= 0 ? list[i] : '');
        for (let k = 0; k < payload.count; k++) {
            const undatedArchive = payload.status?.[k] === 2;
            if (undatedArchive && mode === 'hide') continue;
            const d = origin + payload.placed[k];
            const archivedOn = payload.archived[k] >= 0 ? origin + payload.archived[k]
                : undatedArchive && mode === 'expire' ? d + UNDATED_VISIBLE_DAYS : NaN;
            const base = {
                code: payload.code?.[k] || null,
                cache: payload.code?.[k] || '',
                cache_type: dict(payload.types, payload.type?.[k]),
                container: dict(payload.sizes, payload.size?.[k]),
                difficulty: dict(payload.difficulties, payload.difficulty?.[k]),
                terrain: dict(payload.terrains, payload.terrain?.[k]),
                country: dict(payload.countries, payload.country?.[k]),
                state: dict(payload.regions, payload.region?.[k]),
                county: dict(payload.counties, payload.county?.[k]),
                owner: dict(payload.owners, payload.owner?.[k]),
                favorites: payload.favorites?.[k], finds: payload.finds?.[k], elevation: payload.elevation?.[k],
                premium: payload.premium?.[k], challenge: payload.challenge?.[k],
                // Jour de pose = « publication » (année de publication,
                // durée de vie des archivages).
                published: d,
            };
            placed.push({ ...base, day: d, endDay: archivedOn });
            if (Number.isFinite(archivedOn)) archived.push({ ...base, day: archivedOn });
        }
    }
    const placedTable = tableFromRecords(placed, { source: 'evolution' });
    // Publiées : durée de vie = pose → archivage (rien si encore active).
    for (let r = 0; r < placedTable.n; r++) {
        const end = placedTable.endDay[r];
        const bucket = Number.isFinite(end) ? ageBucket(ymdOfDay(placedTable.day[r]), ymdOfDay(end)) : null;
        placedTable.age[r] = bucket === null ? -1 : bucket;
        placedTable.ageDays[r] = Number.isFinite(end) && end >= placedTable.day[r] ? end - placedTable.day[r] : NaN;
    }
    return {
        placed: placedTable,
        archived: tableFromRecords(archived, { source: 'evolution:archived' }),
    };
}

// Les listes d'attributs (toujours vides ici) comparées par contenu.
const plain = (table) => ({ ...table, attributes: table.attributes.map((a) => [...a]) });

test('Évolution : la conversion en colonnes rend la même table que par enregistrements', () => {
    const payload = {
        origin: '2019-12-30',
        count: 7,
        code: ['GC1', '', 'GC3', 'GC4', 'GC5', 'GC6', 'GC7'],
        placed: [0, 31, 366, 400, 2, 3, 790],
        archived: [366, -1, -1, 800, -1, 10, -1],
        status: [1, 0, 2, 1, 0, 1, 0],
        // Ordre du serveur ≠ ordre d'apparition ; libellé vide ; doublon
        // après nettoyage (« Earthcache » / « Earthcache  ») ; index hors liste.
        type: [2, 1, 3, 0, 9, -1, 1], types: ['', 'Earthcache', 'Traditional Cache', 'Earthcache  '],
        size: [0, 0, 1, 0, 0, 0, 0], sizes: ['Micro', 'Small'],
        difficulty: [0, 1, 2, 3, -1, 0, 0], difficulties: ['1', '1.5', '', 'x'],
        terrain: [1, 1, 0, 0, 0, 5, 0], terrains: ['2', '4.5'],
        country: [0, 0, 0, 0, 0, 0, 0], countries: ['France'],
        region: [0, 0, 0, 0, 1, 0, 0], regions: ['Bretagne', ' Normandie '],
        county: [0, 1, 0, 0, 1, 0, 1], counties: ['Finistère', 'Morbihan'],
        owner: [0, 1, 0, -1, 2, 1, 0], owners: ['Alice', 'Bob', ''],
        favorites: [3, null, 0, 12, null, 1, 7], finds: [40, null, 2, 90, 5, 6, 7],
        elevation: [72, -3, null, 1500, 0, 8, 2800], premium: [0, 1, null, 0, 1, 0, 0], challenge: [null, 0, 1, 0, 0, 0, 1],
    };
    // Comparées hors des notes de périmètre (undatedArchived, undatedMode),
    // propres à la conversion directe.
    const tableOnly = (table) => {
        const { undatedArchived, undatedMode, snapshotDay, extras, cacheNames, lastFound, fav_percent, ...rest } = plain(table);
        return rest;
    };
    for (const undatedMode of ['hide', 'keep', 'expire']) {
        const fast = evolutionTables(payload, { undatedMode });
        const reference = evolutionTablesByRecords(payload, undatedMode);
        assert.deepStrictEqual(tableOnly(fast.placed), plain(reference.placed), undatedMode);
        assert.deepStrictEqual(tableOnly(fast.archived), plain(reference.archived), undatedMode);
    }
    // Sans données valides : tables vides, comme avant.
    assert.deepStrictEqual(tableOnly(evolutionTables(null).placed), plain(tableFromRecords([], { source: 'evolution' })));
    assert.equal(evolutionTables({ count: 'x' }).archived.n, 0);
});

test('Évolution : actives par catégorie et 2ᵉ dimension = décompte ligne à ligne', () => {
    const { placed } = evolutionTables(evolutionPayload());
    const spec = normalizeChartSpec({ source: 'evolution:1', measure: { op: 'active' }, groupBy: 'county', splitBy: 'cache_type' });
    const result = runChartQuery(spec, placed, { today: TODAY });
    const end = Math.min(placed.extent.last, TODAY);
    for (const series of result.series) {
        result.keys.forEach((county, i) => {
            let expected = 0;
            for (let r = 0; r < placed.n; r++) {
                if (placed.dicts.county[placed.county[r]] !== county) continue;
                if (placed.dicts.cache_type[placed.cache_type[r]] !== series.split) continue;
                if (placed.day[r] <= end && !(placed.endDay[r] <= end)) expected++;
            }
            assert.equal(series.values[i], expected, `${series.split} / ${county}`);
        });
    }
});

test('actives : commencées et pas encore finies au jour donné', () => {
    const group = { starts: [1, 5, 10], ends: [5, 20] };
    assert.equal(activeAt(group, 0), 0);
    assert.equal(activeAt(group, 4), 1);
    assert.equal(activeAt(group, 5), 1);   // une fin le jour même retire
    assert.equal(activeAt(group, 10), 2);
    assert.equal(activeAt(group, 25), 1);
});

test('Évolution : caches actives par année, au total, par type', () => {
    // « expire » : GC3 (archivée sans date) publiée puis retirée 7 jours après.
    const { placed } = evolutionTables(evolutionPayload(), { undatedMode: 'expire' });
    const run = (raw) => runChartQuery(normalizeChartSpec({ source: 'evolution:1', ...raw }), placed, { today: TODAY });
    const byYear = run({ measure: { op: 'active' }, groupBy: 'year' });
    // Fin 2020 : GC1, GC2 ; fin 2021 : GC1 archivée le 1/1/2021, GC3 sans
    // date retirée le 8/1/2021, GC4 publiée en 2021 → GC2, GC4.
    assert.deepEqual(byYear.keys, [2020, 2021]);
    assert.deepEqual(byYear.series[0].values, [2, 2]);
    const total = run({ measure: { op: 'active' }, groupBy: 'none' });
    assert.deepEqual(total.series[0].values, [2]);
    assert.equal(total.meta.rows, 4);
    const byType = run({ measure: { op: 'active' }, groupBy: 'cache_type' });
    assert.deepEqual(byType.keys, ['Traditional Cache', 'Earthcache']);
    assert.deepEqual(byType.series[0].values, [2, 0]);
    // Actives fin 2020 seulement.
    const in2020 = run({ measure: { op: 'active' }, groupBy: 'none', periods: [{ kind: 'year', year: 2020 }] });
    assert.deepEqual(in2020.series[0].values, [2]);
});

test('plusieurs sources : un axe commun, une série par source, écart', () => {
    const finds = findsTable({ count: 3, date: ['2020-01-05', '2021-03-01', '2021-04-01'], dicts: {} });
    const { received } = posesTables(posesPayload());
    const tables = { finds, 'poses.received': received };
    const spec = normalizeChartSpec({ source: 'finds', extraSources: ['poses.received'], groupBy: 'year' });
    const result = runChartQueries(spec, (s) => tables[s], { today: TODAY });
    assert.deepEqual(result.sources, ['finds', 'poses.received']);
    assert.deepEqual(result.keys, [2020, 2021]);
    assert.deepEqual(result.series.map((s) => s.source), ['finds', 'poses.received']);
    assert.deepEqual(result.series.map((s) => s.values), [[1, 2], [2, 1]]);
    const delta = runChartQueries({ ...spec, compare: { ...spec.compare, layout: 'delta' } }, (s) => tables[s], { today: TODAY });
    assert.deepEqual(delta.delta.values, [-1, 1]);
    // Catégories : union des clés des deux sources.
    const types = runChartQueries(normalizeChartSpec({ source: 'finds', extraSources: ['poses.received'], groupBy: 'cache_type' }),
        (s) => tables[s], { today: TODAY });
    assert.deepEqual(types.keys, ['Traditional Cache', 'Multi-cache', 'unknown']);
    assert.deepEqual(types.series[0].values, [0, 0, 3]);
    assert.deepEqual(types.series[1].values, [2, 1, 0]);
    // Une seule source : même résultat que runChartQuery, avec la source.
    const one = runChartQueries(normalizeChartSpec({ groupBy: 'year' }), () => finds, { today: TODAY });
    assert.equal(one.series[0].source, 'finds');
});

test('plusieurs sources : top N commun — pas de valeur « Autres » affichée à zéro', () => {
    // Trouvailles {A 5, B 4, C 3, D 1}, DNF {D 5, B 4, C 3, A 1} : un top 3
    // choisi par source mettait D « Autres » pour les trouvailles et en tête
    // des DNF — elle s'affichait à 0 pour les trouvailles. Le top est choisi
    // sur les comptages réunis (B 8, puis A / C / D à 6, ordre des libellés).
    const rows = (counts) => Object.entries(counts).flatMap(([country, n]) =>
        Array.from({ length: n }, () => ({ day: day('2024-06-01'), country })));
    const tables = {
        finds: tableFromRecords(rows({ A: 5, B: 4, C: 3, D: 1 }), { source: 'finds' }),
        dnf: tableFromRecords(rows({ D: 5, B: 4, C: 3, A: 1 }), { source: 'dnf' }),
    };
    const spec = normalizeChartSpec({
        source: 'finds', extraSources: ['dnf'], groupBy: 'country',
        periods: [{ kind: 'all' }], view: { chart: 'bar', top: 3, others: true },
    });
    const result = runChartQueries(spec, (s) => tables[s], { today: TODAY });
    assert.deepEqual(result.keys, ['B', 'A', 'C', OTHERS_KEY]);
    assert.deepEqual(result.series.map((s) => s.values), [[4, 5, 3, 1], [4, 1, 3, 5]]);
    // Par défaut, « Autres » n'est pas dessiné : retiré de l'axe et des
    // séries, sa valeur gardée pour la note.
    const hidden = runChartQueries({ ...spec, view: { ...spec.view, others: false } }, (s) => tables[s], { today: TODAY });
    assert.deepEqual(hidden.keys, ['B', 'A', 'C']);
    assert.deepEqual(hidden.series.map((s) => s.values), [[4, 5, 3], [4, 1, 3]]);
    assert.deepEqual(hidden.othersHidden.values, [1, 5]);
});

test('« Autres » : masqué sur les formes à échelle, gardé sur l’anneau ; pourcentages du total', () => {
    const rows = Object.entries({ A: 2, B: 1, C: 1, D: 1, E: 5 }).flatMap(([country, n]) =>
        Array.from({ length: n }, () => ({ day: day('2024-06-01'), country })));
    const table = tableFromRecords(rows, { source: 'finds' });
    const run = (view, extra = {}) => runChartQueries(normalizeChartSpec({ source: 'finds', groupBy: 'country',
        periods: [{ kind: 'all' }], view, ...extra }), () => table, { today: TODAY });
    // Top 3 : E, A, puis B ; C et D dans « Autres » (2).
    const bars = run({ chart: 'bar', top: 3 });
    assert.ok(!bars.keys.includes(OTHERS_KEY));
    assert.deepEqual(bars.othersHidden.values, [2]);
    assert.ok(run({ chart: 'donut', top: 3 }).keys.includes(OTHERS_KEY));
    assert.ok(run({ chart: 'bar', top: 3, others: true }).keys.includes(OTHERS_KEY));
    // En pourcentage : toujours du total (E = 50 %), « Autres » compris.
    const pct = run({ chart: 'bar', top: 3 }, { compare: { normalize: 'percent' } });
    assert.equal(pct.series[0].values[pct.keys.indexOf('E')], 50);
    assert.equal(pct.othersHidden.values[0], 20);
    // Rien à masquer : pas de relevé.
    assert.equal(run({ chart: 'bar', top: 10 }).othersHidden, undefined);
});

test('plusieurs sources : la 2ᵉ dimension est aussi plafonnée sur les comptes réunis', () => {
    // Chaque source plafonnait ses valeurs de découpage : une valeur « Autres »
    // pour l'une n'avait pas de série pour l'autre. Série à zéro explicite.
    const rows = (types) => types.flatMap(([type, n]) =>
        Array.from({ length: n }, () => ({ day: day('2024-06-01'), cache_type: type })));
    const tables = {
        finds: tableFromRecords(rows([['A', 2], ['B', 1]]), { source: 'finds' }),
        dnf: tableFromRecords(rows([['B', 1], ['C', 2]]), { source: 'dnf' }),
    };
    const spec = normalizeChartSpec({
        source: 'finds', extraSources: ['dnf'], groupBy: 'year', splitBy: 'cache_type',
        periods: [{ kind: 'all' }],
    });
    const result = runChartQueries(spec, (s) => tables[s], { today: TODAY });
    assert.deepEqual(result.series.map((s) => [s.source, s.split]), [
        ['finds', 'A'], ['finds', 'B'], ['finds', 'C'],
        ['dnf', 'A'], ['dnf', 'B'], ['dnf', 'C'],
    ]);
    assert.deepEqual(result.series[2].values, [0]);  // pas de C dans les trouvailles
    assert.deepEqual(result.series[3].values, [0]);  // pas de A dans les DNF
});

test('plusieurs sources : années de publication sur une étendue commune ordonnée', () => {
    // Chaque source fixait sa propre étendue (2020-2022 vs 2019 et 2023) :
    // l'union n'était pas triée ([2020, 2021, 2022, 2019, 2023]).
    const finds = tableFromRecords([
        { day: day('2024-01-05'), published: day('2020-01-01') },
        { day: day('2024-01-06'), published: day('2022-01-01') },
    ], { source: 'finds' });
    const dnf = tableFromRecords([
        { day: day('2024-01-07'), published: day('2019-01-01') },
        { day: day('2024-01-08'), published: day('2023-01-01') },
    ], { source: 'dnf' });
    const spec = normalizeChartSpec({
        source: 'finds', extraSources: ['dnf'], groupBy: 'published_year',
        periods: [{ kind: 'all' }],
    });
    const result = runChartQueries(spec, (s) => ({ finds, dnf })[s], { today: TODAY });
    assert.deepEqual(result.keys, [2019, 2020, 2021, 2022, 2023]);
    assert.deepEqual(result.series.map((s) => s.values), [[0, 1, 0, 1, 0], [1, 0, 0, 0, 1]]);
});

test('plusieurs sources : le plafond de séries est partagé entre les sources', () => {
    // 8 années × 2 sources = 16 séries > MAX_SERIES : la coupe gardait les 8
    // premières — toutes « finds » — et les DNF disparaissaient du graphique.
    const table = (source) => tableFromRecords(
        Array.from({ length: 8 }, (_, i) => ({ day: day(`${2018 + i}-06-01`) })),
        { source });
    const tables = { finds: table('finds'), dnf: table('dnf') };
    const spec = normalizeChartSpec({
        source: 'finds', extraSources: ['dnf'], groupBy: 'month_of_year',
        periods: Array.from({ length: 8 }, (_, i) => ({ kind: 'year', year: 2018 + i })),
        view: { chart: 'line' },
    });
    const result = runChartQueries(spec, (s) => tables[s], { today: TODAY });
    assert.equal(result.truncated, true);
    assert.equal(result.series.length, 8);
    assert.deepEqual(result.series.map((s) => s.source), [
        'finds', 'finds', 'finds', 'finds', 'dnf', 'dnf', 'dnf', 'dnf',
    ]);
    // Les périodes conservées sont les plus récentes de chaque source.
    assert.deepEqual(result.series.filter((s) => s.source === 'finds').map((s) => s.periodIndex), [4, 5, 6, 7]);
    assert.deepEqual(result.series.filter((s) => s.source === 'dnf').map((s) => s.periodIndex), [4, 5, 6, 7]);
});

// ---------------------------------------------------------------------------
// Évolution : propriétaire, durée de vie, statut, moyennes du stock actif
// ---------------------------------------------------------------------------

// GC1 posée le 1/1/2020, archivée le 1/1/2021 ; GC2 posée le 1/2/2020,
// active ; GC3 posée le 1/1/2021, archivée sans date (gardée : « keep ») ;
// GC4 posée le 4/2/2021, active.
const keepTables = () => evolutionTables({ ...evolutionPayload(), owner: [0, 1, 0, 1], owners: ['Alice', 'Bob'] },
    { undatedMode: 'keep' });

test('Évolution : dimensions et mesures par source (publiées / archivages)', () => {
    const placedDims = sourceDimensions('evolution:1');
    for (const dim of ['owner', 'lifetime', 'status', 'published_year']) assert.ok(placedDims.includes(dim), dim);
    const archivedDims = sourceDimensions('evolution:1:archived');
    assert.ok(archivedDims.includes('lifetime'));
    assert.ok(!archivedDims.includes('status'));
    // Deux sources (flux) : l'intersection, sans statut.
    assert.ok(!sourceDimensions(['evolution:1', 'evolution:1:archived']).includes('status'));
    assert.ok(sourceMeanFields('evolution:1:archived').includes('lifetime'));
    assert.ok(!sourceMeanFields('finds').includes('lifetime'));
    assert.ok(!sourceMeanFields('evolution:1').includes('age'));
    // Stock de caches actives : ni durée de vie, ni statut (toutes actives).
    assert.ok(!allowedGroupBy({ op: 'active' }, 'evolution:1').includes('status'));
    assert.ok(!allowedGroupBy({ op: 'active' }, 'evolution:1').includes('lifetime'));
    assert.ok(allowedGroupBy({ op: 'active' }, 'evolution:1').includes('owner'));
    assert.ok(!allowedSplitBy('year', 'evolution:1', { op: 'active' }).includes('status'));
    assert.ok(allowedSplitBy('year', 'evolution:1', { op: 'count' }).includes('status'));
    // Moyenne du stock : sources des caches actives, champ par défaut l'âge,
    // jamais sur une carte.
    assert.deepEqual(normalizeMeasure({ op: 'active_mean' }, 'evolution:1'), { op: 'active_mean', field: 'age' });
    assert.deepEqual(normalizeMeasure({ op: 'active_mean', field: 'terrain' }, 'owned'), { op: 'active_mean', field: 'terrain' });
    assert.deepEqual(normalizeMeasure({ op: 'active_mean' }, 'finds'), { op: 'count' });
    assert.ok(!allowedGroupBy({ op: 'active_mean', field: 'age' }, 'evolution:1').includes('zone_region'));
});

test('Évolution : par durée de vie, et ce qui reste de chaque année (statut)', () => {
    const { placed, archived } = keepTables();
    const run = (raw, table = placed) => runChartQuery(normalizeChartSpec({ source: 'evolution:1', periods: [{ kind: 'all' }], ...raw }),
        table, { today: TODAY });
    const lifetime = run({ groupBy: 'lifetime' });
    // GC1 : 1 à 2 ans (tranche 5) ; les trois autres encore actives.
    assert.deepEqual(lifetime.keys, [5, STILL_ACTIVE_KEY]);
    assert.deepEqual(lifetime.series[0].values, [1, 3]);
    const archivedLifetime = run({ source: 'evolution:1:archived', groupBy: 'lifetime' }, archived);
    assert.deepEqual(archivedLifetime.keys, [5]);
    // Survie par année de pose : séries dans l'ordre « active », « archivée ».
    const survival = run({ groupBy: 'year', splitBy: 'status', view: { chart: 'bar', stack: true } });
    assert.deepEqual(survival.keys, [2020, 2021]);
    assert.deepEqual(survival.series.map((s) => s.split), ['active', 'archived']);
    assert.deepEqual(survival.series.map((s) => s.values), [[1, 2], [1, 0]]);
    // Propriétaire et archivages par année de publication (cohorte).
    const owners = run({ groupBy: 'owner' });
    assert.deepEqual(owners.keys, ['Alice', 'Bob']);
    const cohort = run({ source: 'evolution:1:archived', groupBy: 'published_year' }, archived);
    assert.deepEqual(cohort.keys, [2020]);
    // Durée de vie moyenne des archivées, en années.
    const mean = run({ source: 'evolution:1:archived', groupBy: 'none', measure: { op: 'mean', field: 'lifetime' } }, archived);
    assert.ok(Math.abs(mean.series[0].values[0] - 366 / 365.25) < 1e-9);
});

test('Évolution : âge moyen et difficulté moyenne des caches actives, lus à chaque date', () => {
    const { placed } = keepTables();
    const run = (raw) => runChartQuery(normalizeChartSpec({ source: 'evolution:1', periods: [{ kind: 'all' }], ...raw }),
        placed, { today: TODAY });
    const age = run({ groupBy: 'year', measure: { op: 'active_mean', field: 'age' } });
    assert.deepEqual(age.keys, [2020, 2021]);
    // Fin 2020 : GC1 (365 jours) et GC2 (334 jours).
    const end2020 = day('2020-12-31');
    const expected2020 = ((end2020 - day('2020-01-01')) + (end2020 - day('2020-02-01'))) / 2 / 365.25;
    assert.ok(Math.abs(age.series[0].values[0] - expected2020) < 1e-9);
    // Fin de l'étendue (2021-02-04, dernière pose) : GC2, GC3, GC4 — GC1
    // archivée le 1/1/2021 sort du calcul.
    const last = placed.extent.last;
    const expectedEnd = ((last - day('2020-02-01')) + (last - day('2021-01-01')) + (last - day('2021-02-04'))) / 3 / 365.25;
    assert.ok(Math.abs(age.series[0].values[1] - expectedEnd) < 1e-9);
    // Difficulté : toutes à 1 ; par catégorie (type) aussi.
    const difficulty = run({ groupBy: 'none', measure: { op: 'active_mean', field: 'difficulty' } });
    assert.equal(difficulty.series[0].values[0], 1);
    // Par catégorie : une moyenne par type.
    const byType = run({ groupBy: 'cache_type', measure: { op: 'active_mean', field: 'age' } });
    assert.deepEqual(byType.keys, ['Traditional Cache', 'Earthcache']);
    // Aucune active dans une catégorie : pas de valeur (pas un zéro).
    const none = runChartQuery(normalizeChartSpec({ source: 'evolution:1', groupBy: 'none', measure: { op: 'active_mean', field: 'age' },
        periods: [{ kind: 'range', from: '2019-01-01', to: '2019-06-30' }] }), placed, { today: TODAY });
    assert.equal(none.series[0].values[0], null);
});

test('Évolution : archivage antérieur à la pose ramené à la pose (comme la carte)', () => {
    const payload = { ...evolutionPayload(), archived: [-1, 10, -1, -1], status: [0, 1, 0, 0] };
    const { placed, archived } = evolutionTables(payload);
    const gc2 = placed.code.indexOf('GC2');
    // GC2 posée le jour 31, « archivée » le jour 10 : disparue à la pose.
    assert.equal(placed.endDay[gc2], placed.day[gc2]);
    assert.equal(archived.day[0], placed.day[gc2]);
    assert.equal(placed.age[gc2], 0);           // durée de vie : le jour même
    // Jamais un stock négatif entre les deux dates.
    const actives = runChartQuery(normalizeChartSpec({ source: 'evolution:1', measure: { op: 'active' }, groupBy: 'day',
        periods: [{ kind: 'range', from: '2020-01-05', to: '2020-02-05' }] }), placed, { today: TODAY });
    assert.ok(actives.series[0].values.every((v) => v === null || v >= 0));
});

test('caches actives par catégorie : top N classé sur les actives, pas sur les publications', () => {
    // Alice : 3 caches posées, toutes archivées ; Bob : 1 active ; Carol : 2 actives.
    const rows = [
        ...[0, 1, 2].map(() => ({ day: day('2020-01-01'), endDay: day('2020-06-01'), owner: 'Alice' })),
        { day: day('2020-01-01'), owner: 'Bob' },
        { day: day('2020-01-01'), owner: 'Carol' }, { day: day('2020-01-02'), owner: 'Carol' },
    ];
    const table = tableFromRecords(rows, { source: 'evolution' });
    const spec = normalizeChartSpec({ source: 'evolution:1', measure: { op: 'active' }, groupBy: 'owner',
        periods: [{ kind: 'all' }], view: { chart: 'bar' } });
    const result = runChartQuery(spec, table, { today: TODAY });
    // Alice, la plus présente en lignes, passe dernière : aucune en place.
    assert.deepEqual(result.keys, ['Carol', 'Bob', 'Alice']);
    assert.deepEqual(result.series[0].values, [2, 1, 0]);
});

test('« toute la période » s’arrête à aujourd’hui (événements annoncés à l’avance)', () => {
    // Une pose datée dans le futur (événement annoncé) n'étire pas l'axe.
    const table = tableFromRecords([{ day: day('2024-03-01') }, { day: day('2031-06-01') }], { source: 'evolution' });
    const spec = normalizeChartSpec({ source: 'evolution:1', groupBy: 'year', periods: [{ kind: 'all' }] });
    const result = runChartQuery(spec, table, { today: day('2026-11-29') });
    assert.equal(result.keys.at(-1), 2026);
});

test('Évolution : pyramide des caches en place (sans année encore vide) et solde par catégorie trié par écart', () => {
    const rows = [
        { day: day('2019-05-01'), county: 'A' }, { day: day('2020-05-01'), county: 'A' },
        { day: day('2020-06-01'), endDay: day('2021-01-01'), county: 'B' },
        // Événement annoncé : posé dans le futur, pas encore en place.
        { day: day('2031-06-01'), county: 'B' },
    ];
    const placed = tableFromRecords(rows.map((r) => ({ ...r, published: r.day })), { source: 'evolution' });
    const pyramid = runChartQuery(normalizeChartSpec({ source: 'evolution:1', measure: { op: 'active' }, groupBy: 'published_year',
        periods: [{ kind: 'all' }] }), placed, { today: day('2026-11-29') });
    assert.deepEqual(pyramid.keys, [2019, 2020]);
    assert.deepEqual(pyramid.series[0].values, [1, 1]);

    // Solde par département : A +2 (2 posées, aucun archivage) ; B plus
    // actif (1 posée, 3 archivées) mais −2. Par activité, B passerait
    // devant ; trié par écart, le gain d'abord.
    const archived = tableFromRecords(['2021-01-01', '2021-02-01', '2021-03-01'].map((d) => ({ day: day(d), county: 'B' })),
        { source: 'evolution:archived' });
    const tables = { 'evolution:1': placed, 'evolution:1:archived': archived };
    const raw = { source: 'evolution:1', extraSources: ['evolution:1:archived'], groupBy: 'county',
        periods: [{ kind: 'range', from: '2019-01-01', to: '2026-11-29' }], compare: { layout: 'delta' } };
    const run = (sort) => runChartQueries(normalizeChartSpec({ ...raw, view: { chart: 'bar', sort } }), (s) => tables[s],
        { today: day('2026-11-29') });
    assert.deepEqual(run('natural').keys, ['B', 'A']);
    const net = run('value');
    assert.deepEqual(net.keys, ['A', 'B']);
    assert.deepEqual(net.delta.values, [2, -2]);
    assert.deepEqual(net.series.map((s) => s.values), [[2, 1], [0, 3]]);
});

// ---------------------------------------------------------------------------
// Bloc 2 : médiane, part de chaque case, pas encore trouvées, survie
// ---------------------------------------------------------------------------

test('médiane : la valeur du milieu, insensible à une durée extrême', () => {
    // Durées de vie 1, 2, 3 ans et 30 ans : moyenne 9 ans, médiane 2,5 ans.
    const rows = [1, 2, 3, 30].map((years, i) => ({ day: day('2021-01-01') + i, published: day('2000-01-01') + i }));
    const archived = tableFromRecords(rows.map((r, i) => ({ ...r, published: r.day - [1, 2, 3, 30][i] * 365.25 })),
        { source: 'evolution:archived' });
    const run = (op) => runChartQuery(normalizeChartSpec({ source: 'evolution:1:archived', groupBy: 'none',
        measure: { op, field: 'lifetime' }, periods: [{ kind: 'all' }] }), archived, { today: TODAY }).series[0].values[0];
    assert.ok(Math.abs(run('mean') - 9) < 0.01);
    assert.ok(Math.abs(run('median') - 2.5) < 0.01);
    assert.deepEqual(normalizeMeasure({ op: 'median', field: 'lifetime' }, 'evolution:1:archived'), { op: 'median', field: 'lifetime' });
});

test('part de chaque case : une pile fait 100 %', () => {
    const table = tableFromRecords([
        ...[0, 1, 2].map(() => ({ day: day('2020-03-01'), cache_type: 'Traditional Cache' })),
        { day: day('2020-04-01'), cache_type: 'Unknown Cache' },
        { day: day('2021-03-01'), cache_type: 'Unknown Cache' },
    ], { source: 'evolution' });
    const spec = normalizeChartSpec({ source: 'evolution:1', groupBy: 'year', splitBy: 'cache_type', periods: [{ kind: 'all' }],
        view: { chart: 'bar', stack: true }, compare: { normalize: 'share' } });
    assert.equal(spec.compare.normalize, 'share');
    const result = runChartQuery(spec, table, { today: TODAY });
    const bySplit = Object.fromEntries(result.series.map((s) => [s.split, s.values]));
    assert.deepEqual(bySplit['Traditional Cache'], [75, 0]);
    assert.deepEqual(bySplit['Unknown Cache'], [25, 100]);
    // Sans 2ᵉ dimension : pas proposé.
    assert.equal(normalizeChartSpec({ source: 'evolution:1', groupBy: 'year', compare: { normalize: 'share' } }).compare.normalize, 'none');
});

test('pas encore trouvées : caches en place moins celles trouvées (complément de la part trouvée)', () => {
    const table = tableFromRecords([
        { day: day('2020-01-01'), code: 'GC1', cache_type: 'Traditional Cache' },
        { day: day('2020-01-01'), code: 'GC2', cache_type: 'Traditional Cache' },
        { day: day('2020-01-01'), endDay: day('2021-01-01'), code: 'GC3', cache_type: 'Unknown Cache' },
        { day: day('2020-01-01'), code: 'GC4', cache_type: 'Unknown Cache' },
    ], { source: 'evolution' });
    const found = new Map([['GC1', day('2020-06-01')], ['GC3', day('2020-06-01')]]);
    const run = (op, groupBy = 'none', to = '2026-01-01') => runChartQuery(normalizeChartSpec({ source: 'evolution:1', groupBy,
        measure: { op }, periods: [{ kind: 'range', from: '2019-01-01', to }] }), table, { today: TODAY, found });
    // Fin 2020 : 4 en place, 2 trouvées ; ensuite GC3 (trouvée) archivée.
    assert.deepEqual(run('unfound', 'none', '2020-12-31').series[0].values, [2]);
    assert.deepEqual(run('unfound').series[0].values, [2]);
    const byType = run('unfound', 'cache_type');
    assert.deepEqual(Object.fromEntries(byType.keys.map((k, i) => [k, byType.series[0].values[i]])),
        { 'Traditional Cache': 1, 'Unknown Cache': 1 });
    // Complément exact de la part trouvée.
    const share = run('found_share').series[0].values[0];
    assert.ok(Math.abs(share - (100 * 1) / 3) < 1e-9);
    assert.deepEqual(normalizeMeasure({ op: 'unfound' }, 'finds'), { op: 'count' });
});

test('survie : part de chaque génération encore en place N ans après la pose', () => {
    const rows = [];
    // Génération 2015 : 4 caches, archivées après 0,5 / 2,5 / 6 ans, une encore là.
    [0.5, 2.5, 6, null].forEach((years, i) => rows.push({ day: day('2015-03-01') + i, cache_type: 'Traditional Cache',
        endDay: years === null ? undefined : day('2015-03-01') + i + Math.round(years * 365.25) }));
    // Génération 2025 : moins d'un an de recul au 8/11/2026 ? non : fin 2025 + 1 an > today → écartée.
    rows.push({ day: day('2025-06-01'), cache_type: 'Traditional Cache' });
    // Un événement : écarté.
    rows.push({ day: day('2015-05-01'), cache_type: 'Event Cache', endDay: day('2015-05-02') });
    const table = tableFromRecords(rows, { source: 'evolution' });
    const spec = normalizeChartSpec({ source: 'evolution:1', measure: { op: 'survival' }, groupBy: 'years_since', periods: [{ kind: 'all' }] });
    assert.equal(spec.groupBy, 'years_since');
    assert.equal(spec.view.chart, 'line');
    const result = runChartQuery(spec, table, { today: TODAY });
    assert.equal(result.periods.length, 1);
    assert.equal(result.periods[0].as.year, 2015);
    const v = result.series[0].values;
    assert.equal(v[0], 100);
    assert.equal(v[1], 75);          // une partie à 0,5 an
    assert.equal(v[3], 50);          // puis à 2,5 ans
    assert.equal(v[7], 25);          // puis à 6 ans
    // Fin 2015 + 11 ans > 8/11/2026 : pas encore observable pour toute la génération.
    assert.equal(v.length, 11);
    assert.ok(v.every((x) => x !== null));
    assert.equal(result.meta.events, 1);
    // Seulement les caches posées / publiées Évolution, une seule source.
    assert.deepEqual(normalizeMeasure({ op: 'survival' }, 'finds'), { op: 'count' });
    assert.deepEqual(allowedSplitBy('years_since', 'evolution:1', { op: 'survival' }), []);
    assert.ok(!allowedGroupBy({ op: 'count' }, 'evolution:1').includes('years_since'));
});

// ---------------------------------------------------------------------------
// Bloc 3 : relevés de l'export (favoris, trouvailles, altitude, Premium, défi)
// ---------------------------------------------------------------------------

test('Évolution : relevés de l’export — tranches, part Premium, total, maximum, médiane', async () => {
    const { runZoneQuery } = await import('../../static/js/chart_zones.mjs');
    const at = day('2020-01-01');
    const rows = [
        { day: at, favorites: 0, finds: 10, elevation: 50, premium: 0, challenge: 0, county: 'A', zone_subregion: 'FR-29', zone_region: 'FR-BRE', zone_country: 'FR' },
        { day: at, favorites: 3, finds: 40, elevation: 300, premium: 1, challenge: 0, county: 'A', zone_subregion: 'FR-29', zone_region: 'FR-BRE', zone_country: 'FR' },
        { day: at, favorites: 120, finds: 900, elevation: 2800, premium: 1, challenge: 1, county: 'B', zone_subregion: 'FR-74', zone_region: 'FR-ARA', zone_country: 'FR' },
        // Importée avant la v6 : aucun relevé.
        { day: at, county: 'B', zone_subregion: 'FR-74', zone_region: 'FR-ARA', zone_country: 'FR' },
    ];
    const table = tableFromRecords(rows, { source: 'evolution' });
    const run = (raw) => runChartQuery(normalizeChartSpec({ source: 'evolution:1', periods: [{ kind: 'all' }], ...raw }), table, { today: TODAY });
    const pairs = (result) => Object.fromEntries(result.keys.map((k, i) => [k, result.series[0].values[i]]));
    // Tranches : favoris 0 / 1-4 / ≥ 100 ; altitude < 100 / 250-500 / ≥ 2 500 ; inconnu à part.
    assert.deepEqual(pairs(run({ groupBy: 'favorites' })), { 0: 1, 1: 1, 6: 1, unknown: 1 });
    assert.deepEqual(pairs(run({ groupBy: 'elevation' })), { 0: 1, 2: 1, 7: 1, unknown: 1 });
    // Part Premium de l'année (inconnues hors du compte « oui / non »).
    const share = run({ groupBy: 'year', splitBy: 'premium', view: { chart: 'bar', stack: true }, compare: { normalize: 'share' } });
    const bySplit = Object.fromEntries(share.series.map((s) => [s.split, s.values[0]]));
    assert.ok(Math.abs(bySplit.yes - 50) < 1e-9 && Math.abs(bySplit.no - 25) < 1e-9);
    // Total, maximum, médiane, moyenne (valeurs inconnues ignorées).
    assert.equal(run({ groupBy: 'none', measure: { op: 'sum', field: 'favorites' } }).series[0].values[0], 123);
    assert.equal(run({ groupBy: 'none', measure: { op: 'max', field: 'elevation' } }).series[0].values[0], 2800);
    assert.equal(run({ groupBy: 'none', measure: { op: 'median', field: 'finds' } }).series[0].values[0], 40);
    assert.deepEqual(pairs(run({ groupBy: 'county', measure: { op: 'mean', field: 'favorites' } })), { A: 1.5, B: 120 });
    // Carte : altitude moyenne par zone.
    const map = runZoneQuery(normalizeChartSpec({ source: 'evolution:1', groupBy: 'zone_subregion', measure: { op: 'mean', field: 'elevation' },
        periods: [{ kind: 'all' }], view: { chart: 'map' } }), table, { today: TODAY });
    assert.equal(map.series[0].values[map.keys.indexOf('FR-29')], 175);
    // Trouvailles : ni ces dimensions, ni ces mesures.
    assert.ok(!sourceDimensions('finds').includes('favorites'));
    assert.deepEqual(normalizeMeasure({ op: 'sum', field: 'favorites' }, 'finds'), { op: 'count' });
    assert.ok(!sourceMeanFields('finds').includes('elevation'));
});

// ---------------------------------------------------------------------------
// Lot 2 (2026-12) : dimension cache (classements) et mois de publication
// ---------------------------------------------------------------------------

test('Évolution : la dimension cache groupe par code GC, noms servis pour le libellé', () => {
    const payload = {
        ...evolutionPayload(),
        name: ['Alpha', 'Bravo', 'Charlie', 'Delta'],
        favorites: [5, 9, null, 9],
    };
    const { placed } = evolutionTables(payload);
    // GC3 (archivée sans date) est écartée : trois caches dans la table.
    assert.deepEqual(placed.dicts.cache, ['GC1', 'GC2', 'GC4']);
    // Les noms viennent de la colonne `name` (format v7), pour toutes les
    // caches du jeu — même celles hors table.
    assert.equal(placed.cacheNames.get('GC2'), 'Bravo');
    assert.equal(placed.cacheNames.get('GC3'), 'Charlie');
    // Classement par points favoris : le maximum d'une cache = son relevé.
    const spec = normalizeChartSpec({ source: 'evolution:1', measure: { op: 'max', field: 'favorites' }, groupBy: 'cache', periods: [{ kind: 'all' }] });
    assert.equal(spec.groupBy, 'cache');
    const result = runChartQuery(spec, placed, { today: TODAY });
    const pairs = Object.fromEntries(result.keys.map((k, i) => [k, result.series[0].values[i]]));
    assert.deepEqual(pairs, { GC1: 5, GC2: 9, GC4: 9 });
    // Sans colonne de noms (charge plus ancienne) : la table reste utilisable.
    assert.equal(evolutionTables(evolutionPayload()).placed.cacheNames.size, 0);
});

test('Évolution : mois de publication offert (grille Jasmer de la zone)', () => {
    // La dimension est proposée pour les deux sources, pas pour les trouvailles personnelles…
    assert.ok(sourceDimensions('evolution:1').includes('published_month'));
    assert.ok(sourceDimensions('evolution:1:archived').includes('published_month'));
    assert.ok(sourceDimensions('evolution:1').includes('cache'));
    // … et elle survit à la normalisation (rejetée avant ce lot, repli « year »).
    const spec = normalizeChartSpec({ source: 'evolution:1', groupBy: 'published_month', periods: [{ kind: 'all' }] });
    assert.equal(spec.groupBy, 'published_month');
    // Domaine fixe : tous les mois depuis mai 2000 (les trous de la grille
    // sont des cases à 0), la grille « challenge » choisie d'office.
    assert.equal(spec.view.chart, 'challenge');
    const { placed } = evolutionTables(evolutionPayload());
    const result = runChartQuery(spec, placed, { today: TODAY });
    assert.equal(result.keys[0], 200005);
    const atKey = (key) => result.series[0].values[result.keys.indexOf(key)];
    assert.equal(atKey(202001), 1);
    assert.equal(atKey(202002), 1);
    assert.equal(atKey(202102), 1);
    assert.equal(atKey(201906), 0);
    // Avant mai 2000 : date corrompue, la cache ne compte dans aucune case.
    const old = evolutionTables({ origin: '2000-04-10', count: 1, code: ['GC1'], placed: [0], archived: [-1], status: [0] });
    const corrupted = runChartQuery(normalizeChartSpec({ source: 'evolution:1', groupBy: 'published_month', periods: [{ kind: 'all' }] }), old.placed, { today: TODAY });
    assert.ok(corrupted.series[0].values.every((v) => !v));
});

test('Évolution : dernière trouvaille et PF% sur les tables (format v8)', () => {
    const payload = {
        origin: '2020-01-01',
        count: 3,
        code: ['GC1', 'GC2', 'GC3'],
        placed: [0, 31, 60],
        archived: [-1, -1, -1],
        status: [0, 0, 0],
        last_found: [100, -1, 0],
        fav_percent: [26.2, null, 0],
    };
    const { placed } = evolutionTables(payload);
    // Jour absolu comme les autres dates ; −1 (jamais trouvée / inconnu) → NaN.
    assert.equal(placed.lastFound[0], day('2020-01-01') + 100);
    assert.ok(Number.isNaN(placed.lastFound[1]));
    assert.equal(placed.lastFound[2], day('2020-01-01') + 0);
    assert.equal(placed.fav_percent[0], 26.2);
    assert.ok(Number.isNaN(placed.fav_percent[1]));
    assert.equal(placed.fav_percent[2], 0);
    // Charge plus ancienne (v7) : colonnes absentes, inconnues partout.
    const old = evolutionTables(evolutionPayload()).placed;
    assert.ok([...old.lastFound].every((v) => Number.isNaN(v)));
    assert.ok([...old.fav_percent].every((v) => Number.isNaN(v)));
});

test('Évolution : since_last = jours depuis le dernier signe de vie de la cache', () => {
    const payload = {
        origin: '2020-01-01',
        count: 2,
        code: ['GC1', 'GC2'],
        placed: [0, 31],
        archived: [-1, -1],
        status: [0, 0],
        last_found: [100, -1],
    };
    const { placed } = evolutionTables(payload);
    const spec = normalizeChartSpec({ source: 'evolution:1', measure: { op: 'since_last' }, groupBy: 'cache', periods: [{ kind: 'all' }] });
    const result = runChartQuery(spec, placed, { today: TODAY });
    const byCode = Object.fromEntries(result.keys.map((k, i) => [k, result.series[0].values[i]]));
    // GC1 : dernière trouvaille à origin+100 ; GC2 jamais trouvée : sa
    // publication fait office de dernier signe de vie (origin+31).
    assert.equal(byCode.GC1, TODAY - (day('2020-01-01') + 100));
    assert.equal(byCode.GC2, TODAY - (day('2020-01-01') + 31));
    // PF% : tranches de la dimension, moyenne de la mesure.
    const bands = runChartQuery(normalizeChartSpec({ source: 'evolution:1', groupBy: 'fav_percent', periods: [{ kind: 'all' }] }),
        evolutionTables({ ...payload, fav_percent: [26.2, 60] }).placed, { today: TODAY });
    assert.deepEqual(bands.keys, [2, 3]);
});
