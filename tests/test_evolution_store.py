import json
import os
import sqlite3
import tempfile
import unittest
from unittest import mock

import evolution_csv as ec
import evolution_store as store
from evolution_csv import FileReport
from tests.test_evolution_csv import HEADER, row


class StoreTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = os.path.join(self.tmp.name, 'evolution.db')
        self.dataset = store.create_dataset(self.db, 'Zone test')

    def csv(self, rows, name='export.csv'):
        path = os.path.join(self.tmp.name, name)
        with open(path, 'w', encoding='utf-8', newline='') as fh:
            fh.write('\n'.join([HEADER] + rows) + '\n')
        return path

    def import_rows(self, rows, name='export.csv'):
        report = FileReport(filename=name)
        store.import_file(self.db, self.dataset['id'], self.csv(rows, name), report)
        return report

    def caches(self):
        conn = sqlite3.connect(self.db)
        try:
            return {r[0]: r[1:] for r in conn.execute(
                'SELECT gc_code, archived_on, is_archived, exported_at, name FROM caches')}
        finally:
            conn.close()


class DatasetTests(StoreTestCase):
    def test_schema_version(self):
        conn = sqlite3.connect(self.db)
        try:
            self.assertEqual(conn.execute('PRAGMA user_version').fetchone()[0], store.SCHEMA_VERSION)
        finally:
            conn.close()

    def test_names_are_unique_case_insensitively(self):
        with self.assertRaises(store.EvolutionStoreError) as ctx:
            store.create_dataset(self.db, '  zone   TEST ')
        self.assertEqual(ctx.exception.code, 'name-taken')
        for bad, code in (('', 'name-empty'), ('x' * 101, 'name-too-long')):
            with self.assertRaises(store.EvolutionStoreError) as ctx:
                store.create_dataset(self.db, bad)
            self.assertEqual(ctx.exception.code, code)

    def test_rename_and_list(self):
        other = store.create_dataset(self.db, 'Alsace')
        store.rename_dataset(self.db, self.dataset['id'], 'Bretagne')
        self.assertEqual([d['name'] for d in store.list_datasets(self.db)], ['Alsace', 'Bretagne'])
        with self.assertRaises(store.EvolutionStoreError):
            store.rename_dataset(self.db, other['id'], 'bretagne')

    def test_delete_cascades(self):
        self.import_rows([row('GC1'), row('GC2')])
        store.delete_dataset(self.db, self.dataset['id'])
        conn = sqlite3.connect(self.db)
        try:
            self.assertEqual(conn.execute('SELECT COUNT(*) FROM caches').fetchone()[0], 0)
            self.assertEqual(conn.execute('SELECT COUNT(*) FROM imports').fetchone()[0], 0)
        finally:
            conn.close()
        with self.assertRaises(store.EvolutionStoreError):
            store.get_dataset(self.db, self.dataset['id'])

    def test_delete_vacuums_when_the_freelist_is_large(self):
        # SQLite ne rend pas les pages au système : sans VACUUM, le fichier
        # garderait sa taille après la suppression de la base. Seuil abaissé
        # à 0 ici — le vrai seuil (10 Mo) demanderait trop de lignes.
        self.import_rows([row(f'GC{i}X') for i in range(200)])
        big = os.path.getsize(self.db)
        with mock.patch.object(store, '_VACUUM_MIN_FREE_BYTES', 0):
            store.delete_dataset(self.db, self.dataset['id'])
        self.assertLess(os.path.getsize(self.db), big)


class MergeTests(StoreTestCase):
    def test_newer_export_wins_and_older_is_ignored(self):
        self.import_rows([row('GC1', added='2026-01-01 10:00:00'),
                          row('GC2', added='2026-01-01 10:00:00')], 'a.csv')
        report = self.import_rows([
            row('GC1', archived='true', archived_on='2026-03-01', added='2026-06-01 10:00:00'),
            row('GC2', name='Ancien nom', added='2025-01-01 10:00:00'),
            row('GC3', added='2026-06-01 10:00:00'),
        ], 'b.csv')
        self.assertEqual((report.rows_new, report.rows_updated, report.rows_older), (1, 1, 1))
        self.assertEqual(report.rows_newly_archived, 1)
        caches = self.caches()
        self.assertEqual(caches['GC1'][:2], ('2026-03-01', 1))
        self.assertEqual(caches['GC2'][3], 'Go France Go')

    def test_tie_goes_to_the_last_imported_file(self):
        self.import_rows([row('GC1', name='Premier')], 'a.csv')
        report = self.import_rows([row('GC1', name='Second')], 'b.csv')
        self.assertEqual(report.rows_updated, 1)
        self.assertEqual(self.caches()['GC1'][3], 'Second')

    def test_reimport_is_reported_unchanged(self):
        rows = [row('GC1'), row('GC2', archived='true', archived_on='2010-01-01')]
        self.import_rows(rows)
        report = self.import_rows(rows)
        self.assertEqual((report.rows_new, report.rows_updated, report.rows_unchanged), (0, 0, 2))

    def test_duplicates_inside_a_file(self):
        # Doublons dans un même lot et entre deux lots (batch_size par défaut
        # 5000 : on force deux lots via assez de lignes intermédiaires).
        filler = [row(f'GC{i:X}F') for i in range(5001)]
        report = self.import_rows([
            row('GC1', name='v1', added='2026-01-01 00:00:00'),
            row('GC1', name='v2', added='2026-01-02 00:00:00'),
            *filler,
            row('GC1', name='v0', added='2025-01-01 00:00:00'),
        ])
        self.assertEqual(report.rows_duplicate, 2)
        self.assertEqual(report.rows_new, 5002)
        self.assertEqual(self.caches()['GC1'][3], 'v2')

    def test_stats_and_revision(self):
        self.import_rows([
            row('GC1', placed='2005-01-01'),
            row('GC2', placed='2003-01-01', archived='true', archived_on='2010-01-01'),
            row('GC3', placed='2008-01-01', archived='true', archived_on=''),
        ])
        dataset = store.get_dataset(self.db, self.dataset['id'])
        self.assertEqual(dataset['revision'], 1)
        self.assertEqual(dataset['import_count'], 1)
        self.assertEqual(dataset['stats'], {
            'total': 3, 'active': 1, 'archived': 1, 'archived_no_date': 1,
            'min_placed': '2003-01-01', 'max_placed': '2008-01-01',
            'max_archived': '2010-01-01', 'snapshot_date': '2026-09-30',
        })
        history = store.list_imports(self.db, self.dataset['id'])
        self.assertEqual(history[0]['report']['rows_new'], 3)


class ExportTests(StoreTestCase):
    def test_export_csv_streams_header_and_rows(self):
        self.import_rows([
            row('GC2', placed='2001-01-11', archived='true', archived_on='2001-02-01'),
            row('GC1', placed='2001-01-01', type_='Cache Mystère', size='Micro', d='2.5'),
        ])
        chunks = list(store.export_csv(self.db, self.dataset['id']))
        # BOM en premier (Excel), puis l'en-tête des exports réels, puis les
        # lignes triées par (placement, code).
        self.assertEqual(chunks[0], '﻿')
        lines = ''.join(chunks[1:]).splitlines()
        self.assertEqual(lines[0], store._EXPORT_HEADER)
        self.assertEqual(len(lines), 3)
        self.assertTrue(lines[1].startswith('GC1,'))
        self.assertTrue(lines[2].startswith('GC2,'))
        self.assertIn(',2.5,', lines[1])
        self.assertIn(',true,', lines[2])

        # L'en-tête émis (et le BOM) sont reconnus tels quels par le parseur
        # d'import : le fichier est ré-importable sans retouche.
        path = os.path.join(self.tmp.name, 'dump.csv')
        with open(path, 'w', encoding='utf-8', newline='') as fh:
            fh.write(''.join(chunks))
        mapping, encoding, delimiter = ec.read_header(path)
        self.assertEqual(encoding, 'utf-8-sig')
        self.assertEqual(delimiter, ',')
        for key in ('gc_code', 'latitude', 'longitude', 'placed', 'archived_on',
                    'archived', 'exported_at'):
            self.assertIn(key, mapping)

    def test_export_csv_empty_dataset(self):
        chunks = list(store.export_csv(self.db, self.dataset['id']))
        self.assertEqual(''.join(chunks), '﻿' + store._EXPORT_HEADER + '\r\n')

    def test_export_neutralizes_formula_cells_and_reimport_strips_them(self):
        # Un nom ou un pseudo commençant par un caractère de formule serait
        # interprété par Excel : l'export le préfixe d'une apostrophe
        # (csv_formula, même règle que csv_cell.mjs), le ré-import la retire
        # — l'aller-retour est exact. Un simple nombre reste tel quel.
        self.import_rows([
            row('GC1', name='=HYPERLINK cache', placed='2001-01-01'),
            row('GC2', name='-5', placed='2001-01-02'),
        ])
        text = ''.join(store.export_csv(self.db, self.dataset['id']))
        self.assertIn("'=HYPERLINK cache", text)
        self.assertIn(',-5,', text)
        self.assertNotIn("'-5", text)
        path = os.path.join(self.tmp.name, 'dump.csv')
        with open(path, 'w', encoding='utf-8', newline='') as fh:
            fh.write(text)
        report = FileReport(filename='dump.csv')
        rows = [r for batch in ec.iter_batches(path, report) for r in batch]
        names = {r[0]: r[1] for r in rows}      # gc_code → name (ROW_FIELDS)
        self.assertEqual(names['GC1'], '=HYPERLINK cache')
        self.assertEqual(names['GC2'], '-5')


class PayloadTests(StoreTestCase):
    def test_payload_version_is_exposed(self):
        # Entre dans l'ETag de /data (blueprints/evolution.py) : à incrémenter
        # quand le format de load_payload change.
        self.assertIsInstance(store.PAYLOAD_VERSION, int)

    def test_columnar_payload(self):
        self.import_rows([
            row('GC2', placed='2001-01-11', archived='true', archived_on='2001-02-01',
                region='Bretagne', size='Micro', d='2.5', t='3'),
            row('GC1', placed='2001-01-01', type_='Cache Mystère'),
            row('GC3', placed='2001-01-05', archived='true', archived_on='', d=''),
        ])
        dataset, body = store.load_payload(self.db, self.dataset['id'])
        data = json.loads(body)
        self.assertEqual(data['origin'], '2001-01-01')
        self.assertEqual(data['code'], ['GC1', 'GC3', 'GC2'])
        self.assertEqual(data['placed'], [0, 4, 10])
        self.assertEqual(data['archived'], [-1, -1, 31])
        self.assertEqual(data['status'], [0, 2, 1])
        self.assertEqual([data['types'][i] for i in data['type']],
                         ['Unknown Cache', 'Traditional Cache', 'Traditional Cache'])
        self.assertEqual([data['regions'][i] for i in data['region']],
                         ['Île-de-France', 'Île-de-France', 'Bretagne'])
        # Taille et département : libellés texte ; difficulté/terrain : format
        # des options du filtre (« 1 », « 1.5 »…) et « » pour une valeur NULL.
        self.assertEqual([data['sizes'][i] for i in data['size']],
                         ['Small', 'Small', 'Micro'])
        self.assertEqual([data['difficulties'][i] for i in data['difficulty']],
                         ['1', '', '2.5'])
        self.assertEqual([data['terrains'][i] for i in data['terrain']],
                         ['1.5', '1.5', '3'])
        self.assertEqual([data['counties'][i] for i in data['county']],
                         ['Essonne', 'Essonne', 'Essonne'])
        self.assertEqual(data['meta']['snapshotDate'], '2026-09-30')
        self.assertEqual(data['dataset']['revision'], dataset['revision'])

        # Nouvelle révision après un import : la charge utile est reconstruite.
        self.import_rows([row('GC4', placed='2001-01-02')])
        _, body = store.load_payload(self.db, self.dataset['id'])
        self.assertEqual(json.loads(body)['count'], 4)

    def test_payload_is_kept_on_disk_and_reread_without_rebuilding(self):
        self.import_rows([row('GC1', placed='2001-01-01'), row('GC2', placed='2001-01-05')])
        dataset_id = self.dataset['id']
        _, first = store.load_payload(self.db, dataset_id)
        files = store._payload_files(self.db, dataset_id)
        self.assertEqual(len(files), 1)
        self.assertEqual(files[0].parent, store.payload_dir(self.db))
        # Redémarrage simulé (mémoire vide) : relu sur disque, pas reconstruit.
        store._PAYLOAD_CACHE.clear()
        with mock.patch.object(store, '_build_payload', side_effect=AssertionError('reconstruit')):
            _, again = store.load_payload(self.db, dataset_id)
        self.assertEqual(again, first)
        # Le nom du jeu n'est pas dans la charge (un renommage ne la périme pas).
        self.assertEqual(set(json.loads(first)['dataset']), {'id', 'revision'})

        # Import : nouvelle révision, ancien fichier retiré, nouveau écrit.
        self.import_rows([row('GC3', placed='2001-01-02')])
        self.assertEqual(store._payload_files(self.db, dataset_id), [])
        _, body = store.load_payload(self.db, dataset_id)
        self.assertEqual(json.loads(body)['count'], 3)
        files = store._payload_files(self.db, dataset_id)
        self.assertEqual(len(files), 1)
        self.assertIn(f"-r{store.get_dataset(self.db, dataset_id)['revision']}-", files[0].name)

        # Fichier abîmé : ignoré, la charge est reconstruite et réécrite.
        files[0].write_bytes(b'pas du gzip')
        store._PAYLOAD_CACHE.clear()
        _, body = store.load_payload(self.db, dataset_id)
        self.assertEqual(json.loads(body)['count'], 3)
        self.assertEqual(files[0].read_bytes()[:2], b'\x1f\x8b')

        # Suppression du jeu : fichiers retirés.
        store.delete_dataset(self.db, dataset_id)
        self.assertEqual(store._payload_files(self.db, dataset_id), [])

    def test_payload_serves_the_owner_unknown_names_as_unknown(self):
        self.import_rows([row('GC1', placed='2001-01-01'), row('GC2', placed='2001-01-02'),
                          row('GC3', placed='2001-01-03')])
        conn = sqlite3.connect(self.db)
        with conn:
            conn.execute("UPDATE caches SET owner = 'Alice' WHERE gc_code = 'GC1'")
            conn.execute("UPDATE caches SET owner = '[unknown name]' WHERE gc_code = 'GC2'")
        conn.close()
        store._forget_payloads(self.db, self.dataset['id'])
        data = json.loads(store.load_payload(self.db, self.dataset['id'])[1])
        # Propriétaire de l'export inconnu : libellé vide (valeur inconnue).
        self.assertEqual([data['owners'][i] for i in data['owner']], ['Alice', '', 'owner'])

    def test_disk_cache_key_follows_the_zones_data(self):
        self.import_rows([row('GC1')])
        store.load_payload(self.db, self.dataset['id'])
        store._PAYLOAD_CACHE.clear()
        # Données de zones changées (mise à jour de l'app) : autre fichier.
        with mock.patch.object(store.zones, 'data_signature', return_value='nouvelles-zones'), \
                mock.patch.object(store, '_build_payload', wraps=store._build_payload) as build:
            store.load_payload(self.db, self.dataset['id'])
        self.assertEqual(build.call_count, 1)
        self.assertEqual(len(store._payload_files(self.db, self.dataset['id'])), 1)

    def test_cache_details(self):
        self.import_rows([row('GC1')])
        cache = store.get_cache(self.db, self.dataset['id'], 'gc1')
        self.assertEqual((cache['name'], cache['owner'], cache['county']), ('Go France Go', 'owner', 'Essonne'))
        with self.assertRaises(store.EvolutionStoreError):
            store.get_cache(self.db, self.dataset['id'], 'GC404')


class ZonesTests(StoreTestCase):
    """Zones des caches (docs/carte-zones.md) : calculées au premier
    affichage, gardées dans la base, refaites quand il le faut."""

    def zones_in_db(self):
        conn = sqlite3.connect(self.db)
        try:
            return {r[0]: r[1:] for r in conn.execute(
                'SELECT gc_code, zone_country, zone_region, zone_subregion FROM caches')}
        finally:
            conn.close()

    def payload(self):
        return json.loads(store.load_payload(self.db, self.dataset['id'])[1])

    def test_payload_carries_zone_columns(self):
        # Essonne (CSV) ; Brest par la position, région GC « Bretagne ».
        self.import_rows([row('GC1'), row('GC2', lat='48.3904', lon='-4.4861', region='Bretagne')])
        self.assertEqual(self.zones_in_db()['GC1'], (None, None, None))   # pas encore calculées
        data = self.payload()
        zone = lambda col, labels: [data[labels][i] for i in data[col]]
        self.assertEqual(zone('zone_country', 'zone_countries'), ['FR', 'FR'])
        self.assertEqual(zone('zone_region', 'zone_regions'), ['FR-IDF', 'FR-BRE'])
        # Le CSV dit « Essonne » pour les deux : GC2, en Bretagne, n'a pas de
        # département de l'Île-de-France (noms contradictoires) → par position.
        self.assertEqual(zone('zone_subregion', 'zone_subregions'), ['FR-91', 'FR-29'])
        self.assertEqual(self.zones_in_db()['GC1'], ('FR', 'FR-IDF', 'FR-91'))

    def test_an_updated_cache_is_assigned_again(self):
        self.import_rows([row('GC1')])
        self.payload()
        self.import_rows([row('GC1', lat='48.3904', lon='-4.4861', region='Bretagne',
                              added='2026-10-30 06:09:21')])
        self.assertEqual(self.zones_in_db()['GC1'], (None, None, None))
        data = self.payload()
        self.assertEqual(data['zone_subregions'][data['zone_subregion'][0]], 'FR-29')

    def test_locationless_caches_stay_off_the_map(self):
        # Siège de Geocaching.com à Seattle : ni les États-Unis, ni la France.
        self.import_rows([row('GC1'), row('GC2', type_='Locationless', lat='47.6218', lon='-122.3525')])
        data = self.payload()
        self.assertEqual([data['zone_countries'][i] if i >= 0 else None for i in data['zone_country']], ['FR', ''])
        dataset, groups = store.zone_name_groups(self.db, self.dataset['id'])
        self.assertEqual(sum(g[-1] for g in groups), 1)

    def test_new_zone_data_redoes_every_cache(self):
        self.import_rows([row('GC1')])
        self.payload()
        conn = sqlite3.connect(self.db)
        with conn:
            conn.execute("UPDATE caches SET zone_subregion = 'XX'")
            conn.execute("UPDATE datasets SET zones_signature = 'ancienne'")
        conn.close()
        # Base modifiée à la main : caches mémoire ET disque à oublier.
        store._forget_payloads(self.db, self.dataset['id'])
        self.assertEqual(self.payload()['zone_subregions'], ['FR-91'])

    def test_a_lock_failure_is_served_but_not_cached(self):
        # Import en cours sur une autre base : le verrou d'écriture refuse le
        # rattachement. La charge est servie sans zones mais n'est pas gardée,
        # sinon elle le resterait jusqu'à la prochaine révision.
        self.import_rows([row('GC1')])
        store._PAYLOAD_CACHE.clear()
        with mock.patch.object(store, '_ensure_zones',
                               side_effect=sqlite3.OperationalError('database is locked')):
            data = self.payload()
        self.assertEqual(data['count'], 1)  # servie quand même
        self.assertEqual(store._payload_files(self.db, self.dataset['id']), [])
        self.assertEqual(len(store._PAYLOAD_CACHE), 0)
        # Requête suivante : rattachement retenté, réussi, gardé cette fois.
        data = self.payload()
        self.assertEqual(data['zone_subregions'][data['zone_subregion'][0]], 'FR-91')
        self.assertEqual(len(store._payload_files(self.db, self.dataset['id'])), 1)

    def test_a_non_lock_zones_failure_is_cached_as_before(self):
        # Erreur non transitoire : comportement inchangé — servie sans zones
        # et gardée, pour ne pas reconstruire la charge à chaque requête.
        self.import_rows([row('GC1')])
        store._PAYLOAD_CACHE.clear()
        with mock.patch.object(store, '_ensure_zones', side_effect=ValueError('cassé')):
            data = self.payload()
        self.assertEqual(data['count'], 1)
        self.assertEqual(len(store._payload_files(self.db, self.dataset['id'])), 1)
        self.assertEqual(len(store._PAYLOAD_CACHE), 1)

    def test_v1_database_is_migrated(self):
        path = os.path.join(self.tmp.name, 'v1.db')
        conn = sqlite3.connect(path)
        conn.executescript(store._SCHEMA.replace(
            ",\n    zone_country TEXT,\n    zone_region TEXT,\n    zone_subregion TEXT", "").replace(
            ",\n    zones_signature TEXT NOT NULL DEFAULT ''", ""))
        conn.execute('PRAGMA user_version = 1')
        conn.commit()
        conn.close()
        dataset = store.create_dataset(path, 'Ancienne')
        conn = sqlite3.connect(path)
        try:
            self.assertEqual(conn.execute('PRAGMA user_version').fetchone()[0], store.SCHEMA_VERSION)
            columns = {r[1] for r in conn.execute('PRAGMA table_info(caches)')}
            self.assertTrue({'zone_country', 'zone_region', 'zone_subregion'} <= columns)
        finally:
            conn.close()
        self.assertEqual(json.loads(store.load_payload(path, dataset['id'])[1])['count'], 0)


class ExportReadingsTests(StoreTestCase):
    def test_v2_database_gets_the_new_columns(self):
        path = os.path.join(self.tmp.name, 'v2.db')
        conn = sqlite3.connect(path)
        v2 = store._SCHEMA
        for column in ('favorites', 'finds', 'elevation', 'premium', 'challenge'):
            v2 = v2.replace(f"    {column} INTEGER,\n", '')
        v2 = v2.replace("    last_found TEXT,\n", '').replace("    fav_percent REAL,\n", '')
        conn.executescript(v2)
        conn.execute('PRAGMA user_version = 2')
        conn.commit()
        conn.close()
        dataset = store.create_dataset(path, 'Ancienne')
        conn = sqlite3.connect(path)
        try:
            columns = {r[1] for r in conn.execute('PRAGMA table_info(caches)')}
            self.assertTrue({'favorites', 'finds', 'elevation', 'premium', 'challenge',
                             'last_found', 'fav_percent'} <= columns)
            self.assertEqual(conn.execute('PRAGMA user_version').fetchone()[0], 4)
        finally:
            conn.close()
        # Base sans relevés : meta.extras à 0 (exports à réimporter).
        self.assertEqual(json.loads(store.load_payload(path, dataset['id'])[1])['meta']['extras'], 0)

    def test_columns_without_any_reading_are_omitted(self):
        header = ',"GC code",Latitude,Longitude,"Date de placement",PF'
        path = os.path.join(self.tmp.name, 'partial.csv')
        with open(path, 'w', encoding='utf-8', newline='') as fh:
            fh.write(header + '\n,GC1,48.7,2.26,2001-03-07,4\n')
        store.import_file(self.db, self.dataset['id'], path, FileReport(filename='partial.csv'))
        data = json.loads(store.load_payload(self.db, self.dataset['id'])[1])
        self.assertEqual(data['favorites'], [4])
        for key in ('finds', 'elevation', 'premium', 'challenge'):
            self.assertNotIn(key, data)
        self.assertEqual(data['meta']['extras'], 1)

    def test_payload_and_export_carry_the_readings(self):
        self.import_rows([row('GC1', placed='2001-01-01'),
                          row('GC2', placed='2001-01-02').replace(',1,1,0,0,0,false,false,false,false,false,',
                                                                  ',1,250,37,9,4,false,false,false,true,true,')])
        data = json.loads(store.load_payload(self.db, self.dataset['id'])[1])
        self.assertEqual(data['favorites'], [0, 37])
        self.assertEqual(data['finds'], [1, 250])
        self.assertEqual(data['elevation'], [72, 72])
        self.assertEqual(data['premium'], [0, 1])
        self.assertEqual(data['challenge'], [0, 1])
        self.assertEqual(data['meta']['extras'], 2)
        # L'export fusionné les porte, et se réimporte à l'identique.
        dump = ''.join(store.export_csv(self.db, self.dataset['id']))
        path = os.path.join(self.tmp.name, 'dump.csv')
        with open(path, 'w', encoding='utf-8', newline='') as fh:
            fh.write(dump)
        other = store.create_dataset(self.db, 'Copie')
        store.import_file(self.db, other['id'], path, FileReport(filename='dump.csv'))
        copy = json.loads(store.load_payload(self.db, other['id'])[1])
        for key in ('favorites', 'finds', 'elevation', 'premium', 'challenge'):
            self.assertEqual(copy[key], data[key], key)

    def test_payload_and_export_carry_last_found_and_fav_percent(self):
        # « Date de dernière trouvaille » et PF% (v4/v8) : dans le payload
        # (jours depuis origin, -1 = inconnu) comme dans l'export fusionné.
        def with_readings(code, lf, pf):
            parts = row(code).split(',')
            idx = ec_header_lf_index()
            parts[idx] = lf
            line = ','.join(parts)
            return line.replace(',1,1,0,0,0,false,', f',1,1,0,{pf},0,false,')

        def ec_header_lf_index():
            from tests.test_evolution_csv import HEADER
            return HEADER.split(',').index('"Date de dernière trouvaille"')

        self.import_rows([with_readings('GC1', '2024-05-12', '26.190476'),
                          with_readings('GC2', '', '')])
        data = json.loads(store.load_payload(self.db, self.dataset['id'])[1])
        from datetime import date
        origin = date.fromisoformat(data['origin'])
        self.assertEqual(data['last_found'],
                         [(date(2024, 5, 12) - origin).days, -1])
        self.assertEqual(data['fav_percent'], [26.2, None])
        self.assertEqual(data['meta']['extras'], 2)
        # Aller-retour par l'export fusionné : mêmes valeurs à la réimport.
        dump = ''.join(store.export_csv(self.db, self.dataset['id']))
        self.assertIn('"Date de dernière trouvaille","PF%"', dump.splitlines()[0])
        path = os.path.join(self.tmp.name, 'dump.csv')
        with open(path, 'w', encoding='utf-8', newline='') as fh:
            fh.write(dump)
        other = store.create_dataset(self.db, 'Copie LF')
        store.import_file(self.db, other['id'], path, FileReport(filename='dump.csv'))
        copy = json.loads(store.load_payload(self.db, other['id'])[1])
        self.assertEqual(copy['fav_percent'], data['fav_percent'])
        self.assertEqual(copy['last_found'], data['last_found'])

    def test_new_readings_do_not_count_as_updates(self):
        self.import_rows([row('GC1')])
        # Même cache, mêmes données, favoris changés : « inchangée », valeur
        # écrite quand même.
        report = self.import_rows([row('GC1', added='2026-10-30 06:09:21').replace(',1,1,0,0,0,', ',1,9,5,0,0,')])
        self.assertEqual((report.rows_updated, report.rows_unchanged), (0, 1))
        data = json.loads(store.load_payload(self.db, self.dataset['id'])[1])
        self.assertEqual(data['favorites'], [5])


if __name__ == '__main__':
    unittest.main()
