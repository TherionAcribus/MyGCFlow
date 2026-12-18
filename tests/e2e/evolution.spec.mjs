// Mode Évolution (/evolution) : bases de caches importées depuis des CSV,
// apparition au placement et disparition à l'archivage, compteur de caches
// actives qui monte et descend. Le mode principal ne doit pas en être affecté.
//
// Fixtures (9 caches distinctes, France) :
//   evolution-a.csv (export du 10/01/2026) : GC1A01..GC1A06, dont GC1A03
//     archivée sans date (masquée par défaut, cf. selectUndatedArchived) ;
//   evolution-b.csv (export du 10/02/2026) : GC1A01 archivée le 01/02/2026
//     (mise à jour), GC1B01..GC1B03.
// Caches affichées : 8 au total ; actives : 12/01/2020 -> 5 ; 10/02/2026 -> 4
// (GC1A03 réintégrée en mode « keep » : 9, 6 et 5 ; en « expire » elle
// disparaît le 12/01/2020, 7 jours après son placement). La préférence est
// persistée côté serveur et partagée entre les tests : beforeEach la réinitialise.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_A = path.join(HERE, 'fixtures', 'evolution-a.csv');
const FIXTURE_B = path.join(HERE, 'fixtures', 'evolution-b.csv');
// Trois caches : taille inconnue, date d'archivage illisible, « Ajouté » vide.
const FIXTURE_WARNINGS = path.join(HERE, 'fixtures', 'evolution-warnings.csv');
// Sans colonne « Date de placement » (obligatoire) : refusé dès l'envoi.
const FIXTURE_BAD = path.join(HERE, 'fixtures', 'evolution-bad.csv');
// Dates à slash au format américain (03/25/2020 tranche : 25 ne peut être un mois).
const FIXTURE_US_DATES = path.join(HERE, 'fixtures', 'evolution-us-dates.csv');
// Dates à slash toutes ambiguës (jour et mois ≤ 12) : repli JJ/MM signalé.
const FIXTURE_AMBIGUOUS_DATES = path.join(HERE, 'fixtures', 'evolution-ambiguous-dates.csv');

// Le runtime est partagé entre les specs : on repart d'aucune base.
async function deleteAllDatasets(request) {
  const res = await request.get('/api/evolution/datasets');
  expect(res.ok()).toBeTruthy();
  for (const dataset of (await res.json()).datasets) {
    const del = await request.delete(`/api/evolution/datasets/${dataset.id}`);
    expect(del.ok()).toBeTruthy();
  }
}

// Prédicats SYNCHRONES : une fonction async rendrait une Promise, truthy.
async function openEvolution(page) {
  await page.goto('/evolution', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);
}

// Attend le prochain chargement de base (import, changement de base).
function nextDatasetLoad(page) {
  return page.evaluate(() => new Promise((resolve) => {
    window.addEventListener('mygcflow:evolution-loaded', (e) => resolve(e.detail), { once: true });
  }));
}

async function importFixtures(page) {
  const loaded = nextDatasetLoad(page);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_A, FIXTURE_B]);
  const detail = await loaded;
  // GC1A03 (archivée sans date) est masquée par défaut : 9 - 1.
  expect(detail.selected).toBe(8);
}

async function setAnimationEnd(page, text) {
  await page.locator('a[href="#animation"]').click();
  const end = page.locator('#animDateEnd');
  await end.fill(text);
  await end.dispatchEvent('change');
}

test.beforeEach(async ({ request }) => {
  await deleteAllDatasets(request);
  // Préférence persistée : les tests repartent du comportement par défaut.
  await request.put('/api/settings', { data: { evolution_undated_archives: 'hide' } });
});

test('import de deux exports : fusion, compteur au repos et date de fin', async ({ page }) => {
  await openEvolution(page);

  // Pas de modale « chargez votre GPX », état vide propre au mode.
  await expect(page.locator('#modal_first_use')).toHaveCount(0);
  await expect(page.locator('#emptyState')).toBeVisible();
  await expect(page.locator('#btnEvolutionEmptyStateImport')).toBeVisible();
  await expect(page.locator('#btnQuickPreview')).toBeDisabled();

  await importFixtures(page);

  // Base créée au nom du premier fichier, fusion par code GC.
  await expect(page.locator('#selectEvolutionDataset option')).toHaveText(['evolution-a (9 caches)']);
  const summary = page.locator('#evolutionImportSummary');
  await expect(summary).toContainText('6 lignes lues : 6 nouvelles, 0 mises à jour, 0 inchangées');
  await expect(summary).toContainText('4 lignes lues : 3 nouvelles, 1 mises à jour, 0 inchangées');
  await expect(summary).toContainText('1 caches archivées depuis le précédent export');
  await expect(summary).toContainText("1 caches archivées sans date d'archivage");

  await expect(page.locator('#emptyState')).toBeHidden();
  // GC1A03 (archivée sans date) est masquée par défaut : 8 affichées sur 8
  // possibles — le total du compteur ne compte pas les caches hors champ.
  await expect(page.locator('#filtersCounter')).toContainText('8 / 8');
  // Carte au repos : caches actives à la date de l'export le plus récent.
  await expect(page.locator('#spanNbCaches')).toHaveText('4');
  await expect(page.locator('#spanCurrentDate')).toHaveText('10/02/2026');
  await expect(page.locator('#btnQuickPreview')).toBeEnabled();

  // La carte au repos suit la date de fin choisie.
  await setAnimationEnd(page, '12/01/2020');
  await expect(page.locator('#spanNbCaches')).toHaveText('5');
  await expect(page.locator('#spanCurrentDate')).toHaveText('12/01/2020');
});

test('le sort des « archivées sans date » : masquées, gardées ou disparues 7 jours après', async ({ page }) => {
  await openEvolution(page);
  await importFixtures(page);
  const sel = page.locator('#selectUndatedArchived');
  await expect(sel).toHaveValue('hide');
  await expect(page.locator('#filtersCounter')).toContainText('8 / 8');
  await expect(page.locator('#spanNbCaches')).toHaveText('4');

  // « Affichées jusqu'à la fin » : GC1A03 revient, comptée comme active.
  await sel.selectOption('keep');
  await expect(page.locator('#filtersCounter')).toContainText('9 / 9');
  await expect(page.locator('#spanNbCaches')).toHaveText('5');

  // « Disparaissent 7 jours après leur apparition » : GC1A03 (placée le
  // 05/01/2020) est encore là le 11/01, disparue le 12/01.
  // (setAnimationEnd bascule sur l'onglet Animation : retour à Données pour
  // que le select soit visible.)
  await setAnimationEnd(page, '11/01/2020');
  await expect(page.locator('#spanNbCaches')).toHaveText('6');
  await page.locator('a[href="#data"]').click();
  await sel.selectOption('expire');
  await expect(page.locator('#spanNbCaches')).toHaveText('6');
  await setAnimationEnd(page, '13/01/2020');
  await expect(page.locator('#spanNbCaches')).toHaveText('5');

  // Préférence globale persistée : le mode est retrouvé et réappliqué au
  // rechargement (toujours disparue le 13/01).
  await page.reload();
  await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);
  await expect(page.locator('#selectUndatedArchived')).toHaveValue('expire');
  await expect(page.locator('#filtersCounter')).toContainText('9 / 9');
  await setAnimationEnd(page, '13/01/2020');
  await expect(page.locator('#spanNbCaches')).toHaveText('5');
});

test('la lecture fait monter puis descendre le compteur', async ({ page }) => {
  await openEvolution(page);
  await importFixtures(page);
  await setAnimationEnd(page, '12/01/2020');

  await page.locator('#rhythmModeRate').check({ force: true });
  const rate = page.locator('#inputDaysPerSecond');
  await rate.fill('5');
  await rate.dispatchEvent('input');

  // Relevé du compteur à chaque frame, dans la page (indépendant du rythme
  // des allers-retours Playwright).
  await page.evaluate(() => {
    window.__counterSamples = [];
    const sample = () => {
      const text = document.getElementById('spanNbCaches')?.textContent;
      if (text) window.__counterSamples.push(Number(text));
      window.__counterRaf = requestAnimationFrame(sample);
    };
    sample();
  });
  await page.locator('#btnQuickPreview').click();
  await expect(page.locator('#spanCurrentDate')).toHaveText('12/01/2020', { timeout: 20_000 });
  await expect(page.locator('#btnQuickPreview')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#spanNbCaches')).toHaveText('5');

  const samples = await page.evaluate(() => {
    cancelAnimationFrame(window.__counterRaf);
    return window.__counterSamples;
  });
  // Départ avant le 01/01/2020 : aucune cache.
  expect(samples).toContain(0);
  expect(Math.max(...samples)).toBe(5);
  // Au moins une baisse (archivages du 06/01 et du 08/01).
  const decreased = samples.some((value, i) => i > 0 && value < samples[i - 1]);
  expect(decreased).toBe(true);
});

test('un export d\'une autre zone demande où importer', async ({ page }) => {
  await openEvolution(page);
  let loaded = nextDatasetLoad(page);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_A]);
  expect((await loaded).selected).toBe(5);

  // Réimport du même export : il correspond à la base, aucune question.
  loaded = nextDatasetLoad(page);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_A]);
  await loaded;
  const modal = page.locator('#modalEvolutionImportTarget');
  await expect(modal).toBeHidden();

  // evolution-b ne ressemble pas à « evolution-a » : question, nouvelle base
  // proposée par défaut ; Annuler n'importe rien.
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_B]);
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('« evolution-b.csv »');
  await expect(page.locator('#radioEvolutionTargetNew')).toBeChecked();
  await expect(page.locator('#evolutionTargetOtherRow')).toBeHidden();
  await modal.locator('.modal-footer [data-bs-dismiss="modal"]').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#selectEvolutionDataset option')).toHaveText(['evolution-a (6 caches)']);

  // Nouvelle base au nom du fichier : la base ouverte reste intacte.
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_B]);
  await expect(modal).toBeVisible();
  loaded = nextDatasetLoad(page);
  await page.locator('#btnEvolutionImportTargetConfirm').click();
  expect((await loaded).selected).toBe(4);
  await expect(page.locator('#selectEvolutionDataset option'))
    .toHaveText(['evolution-a (6 caches)', 'evolution-b (4 caches)']);

  // Retour sur evolution-a, puis fusion explicite dans la base ouverte.
  loaded = nextDatasetLoad(page);
  await page.locator('#selectEvolutionDataset').selectOption({ label: 'evolution-a (6 caches)' });
  await loaded;
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_B]);
  await expect(modal).toBeVisible();
  // Une base du même nom que le fichier existe : elle est proposée.
  await expect(page.locator('#radioEvolutionTargetOther')).toBeChecked();
  await page.locator('#radioEvolutionTargetCurrent').check();
  loaded = nextDatasetLoad(page);
  await page.locator('#btnEvolutionImportTargetConfirm').click();
  expect((await loaded).selected).toBe(8);
});

test('un export sans colonnes obligatoires ne laisse pas de base vide orpheline', async ({ page, request }) => {
  await openEvolution(page);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_BAD]);

  // L'envoi est refusé : la colonne « Date de placement » est absente.
  await expect(page.locator('.gcm-toast').filter({ hasText: 'colonnes obligatoires absentes' }))
    .toBeVisible();

  // La base créée pour l'import est retirée : aucune base ne subsiste.
  // (La base existe fugitivement pendant la tentative ; toHaveCount attend
  // qu'elle disparaisse. Sans le correctif, elle resterait à 1.)
  await expect(page.locator('#selectEvolutionDataset option')).toHaveCount(0);
  await expect(page.locator('#emptyState')).toBeVisible();
  // Aucune base côté serveur non plus.
  await expect.poll(async () => {
    const res = await request.get('/api/evolution/datasets');
    return (await res.json()).datasets.length;
  }).toBe(0);
});

test('un import raté sur une nouvelle base ramène à la base affichée', async ({ page }) => {
  await openEvolution(page);
  await importFixtures(page);
  await expect(page.locator('#selectEvolutionDataset option:checked')).toHaveText('evolution-a (9 caches)');
  await expect(page.locator('#spanNbCaches')).toHaveText('4');

  // « evolution-bad » ne ressemble pas à « evolution-a » : la modale demande
  // où importer, nouvelle base proposée par défaut.
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_BAD]);
  const modal = page.locator('#modalEvolutionImportTarget');
  await expect(modal).toBeVisible();
  await expect(page.locator('#radioEvolutionTargetNew')).toBeChecked();
  await page.locator('#btnEvolutionImportTargetConfirm').click();

  // La base « evolution-bad » est créée puis l'envoi refusé : elle est retirée.
  await expect(page.locator('.gcm-toast').filter({ hasText: 'colonnes obligatoires absentes' }))
    .toBeVisible();
  await expect(page.locator('#selectEvolutionDataset option'))
    .toHaveText(['evolution-a (9 caches)']);

  // La base affichée n'a jamais changé : la carte montre toujours evolution-a.
  await expect(page.locator('#selectEvolutionDataset option:checked')).toHaveText('evolution-a (9 caches)');
  await expect(page.locator('#spanNbCaches')).toHaveText('4');
});

test('un chargement de base en échec ramène la liste à la base affichée', async ({ page }) => {
  await openEvolution(page);
  // evolution-a puis, via la modale, evolution-b dans une base à part : elle
  // devient la base ouverte et affichée.
  let loaded = nextDatasetLoad(page);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_A]);
  expect((await loaded).selected).toBe(5);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_B]);
  const modal = page.locator('#modalEvolutionImportTarget');
  await expect(modal).toBeVisible();
  loaded = nextDatasetLoad(page);
  await page.locator('#btnEvolutionImportTargetConfirm').click();
  expect((await loaded).selected).toBe(4);
  await expect(page.locator('#selectEvolutionDataset option:checked')).toHaveText('evolution-b (4 caches)');
  const nbCaches = await page.locator('#spanNbCaches').textContent();

  // Le chargement d'evolution-a échoue (réseau coupé sur les données) : la
  // liste ne doit pas rester sur une base que la carte n'affiche pas.
  await page.route('**/api/evolution/datasets/*/data', (route) => route.abort());
  await page.locator('#selectEvolutionDataset').selectOption({ label: 'evolution-a (6 caches)' });

  await expect(page.locator('.gcm-toast').filter({ hasText: 'Impossible de charger la base' }))
    .toBeVisible();
  // La liste revient à la base affichée, dont la carte n'a pas changé.
  await expect(page.locator('#selectEvolutionDataset option:checked')).toHaveText('evolution-b (4 caches)');
  await expect(page.locator('#spanNbCaches')).toHaveText(nbCaches);
});

test('le compte rendu signale date d\'archivage illisible, « Ajouté » vide et taille inconnue', async ({ page }) => {
  await openEvolution(page);
  const loaded = nextDatasetLoad(page);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_WARNINGS]);
  // GC1C02 : archivée à date illisible = archivée sans date, masquée.
  expect((await loaded).selected).toBe(2);

  const summary = page.locator('#evolutionImportSummary');
  await expect(summary).toContainText("1 dates d'archivage illisibles, ignorées");
  // Marquée archivée, sa date illisible en fait une archivée sans date.
  await expect(summary).toContainText("1 caches archivées sans date d'archivage");
  await expect(summary).toContainText('Colonne « Ajouté » absente ou vide');
  await expect(summary).toContainText('Tailles non reconnues (gardées telles quelles) : Géante');
});

test('le compte rendu signale les dates américaines détectées et les dates ambiguës', async ({ page }) => {
  await openEvolution(page);
  const loaded = nextDatasetLoad(page);
  await page.locator('#evolutionCsvInput').setInputFiles([FIXTURE_US_DATES, FIXTURE_AMBIGUOUS_DATES]);
  expect((await loaded).selected).toBe(4);

  const summary = page.locator('#evolutionImportSummary');
  // 03/25/2020 tranche le format US pour tout le fichier ; 04/05/2020 le suit.
  await expect(summary).toContainText('2 dates lues au format américain MM/JJ/AAAA');
  // Sans valeur décisive dans l'autre fichier : repli JJ/MM, signalé.
  await expect(summary).toContainText('2 dates ambiguës (jour et mois ≤ 12) lues en JJ/MM/AAAA');
});

test('une base créée pendant la lecture s\'affiche à la fin de l\'animation', async ({ page }) => {
  // Même report qu'un import qui se termine pendant une lecture : la base
  // n'est pas chargée en pleine animation, mais à sa fin (plus de refus).
  await openEvolution(page);
  await importFixtures(page);
  // Ouvre l'onglet Animation ; à 1 jour/s, la lecture dure bien plus que le test.
  await setAnimationEnd(page, '31/12/2021');

  await page.locator('#rhythmModeRate').check({ force: true });
  const rate = page.locator('#inputDaysPerSecond');
  await rate.fill('1');
  await rate.dispatchEvent('input');
  await page.locator('#btnQuickPreview').click();
  await expect(page.locator('#btnQuickStop')).toBeVisible();

  await page.locator('a[href="#data"]').click();
  await page.locator('#btnEvolutionCreate').click();
  await page.locator('#inputEvolutionName').fill('Zone vide');
  await page.locator('#btnEvolutionNameConfirm').click();
  await expect(page.locator('.gcm-toast').filter({ hasText: "La base sera affichée à la fin de l'animation." }))
    .toBeVisible();
  // La base ouverte reste celle qui est animée.
  await expect(page.locator('#selectEvolutionDataset option:checked')).toHaveText('evolution-a (9 caches)');

  const loaded = nextDatasetLoad(page);
  // Bouton Arrêter de la barre d'actions, visible depuis l'onglet Données.
  await page.locator('#btnQuickStop').click();
  expect((await loaded).selected).toBe(0);
  await expect(page.locator('#selectEvolutionDataset option:checked')).toHaveText('Zone vide (0 caches)');
});

test('filtre Région, sélection vide neutre, et restauration de la base au rechargement', async ({ page }) => {
  await openEvolution(page);
  await importFixtures(page);

  const selectOptions = async (selectId, values) => {
    await page.evaluate(([id, wanted]) => {
      const select = document.getElementById(id);
      for (const option of select.options) {
        if (option.value) option.selected = wanted.includes(option.value);
      }
      select.dispatchEvent(new Event('change'));
    }, [selectId, values]);
  };

  // Inventaire piloté par la base fusionnée : seuls les types présents sont
  // proposés, dans l'ordre canonique du panneau (Event Cache canonique vient
  // après Virtual Cache malgré son ordre d'apparition dans les CSV). Tailles
  // et notations sont réduites aux seules valeurs de la fixture.
  const optionValues = async (selectId) => page.evaluate((id) =>
    Array.from(document.getElementById(id).options)
      .filter(o => !o.disabled && o.value).map(o => o.value), selectId);
  expect(await optionValues('selectType')).toEqual([
    'Traditional Cache', 'Multi-cache', 'Unknown Cache', 'Earthcache', 'Virtual Cache', 'Event Cache',
  ]);
  expect(await optionValues('selectContainer')).toEqual(['Small']);
  expect(await optionValues('selectDifficulty')).toEqual(['1.5']);
  expect(await optionValues('selectTerrain')).toEqual(['2']);

  await selectOptions('selectState', ['Grand-Est']);
  await expect(page.locator('#filtersCounter')).toContainText('4 / 8');
  // Au 10/02/2026 : GC1A04, GC1A06, GC1B03 (GC1A05 archivée).
  await expect(page.locator('#spanNbCaches')).toHaveText('3');

  // Sélection vide = neutre : tout repasse, l'aperçu reste disponible.
  await selectOptions('selectState', []);
  await expect(page.locator('#filtersCounter')).toContainText('8 / 8');
  await expect(page.locator('#btnQuickPreview')).toBeEnabled();

  // Les types absents de la base ne sont plus proposés. Le cas « zéro »
  // reste couvert par une intersection de valeurs présentes : Event Cache
  // (Bretagne) × Grand-Est.
  expect(await page.locator('#selectType').evaluate(el =>
    Array.from(el.options).some(o => o.value === 'Letterbox Hybrid'))).toBe(false);
  await selectOptions('selectState', ['Grand-Est']);
  await selectOptions('selectType', ['Event Cache']);
  await expect(page.locator('#filtersCounter')).toContainText('0 / 8');
  await expect(page.locator('#btnQuickPreview')).toBeDisabled();
  await selectOptions('selectType', []);
  await selectOptions('selectState', []);
  await expect(page.locator('#filtersCounter')).toContainText('8 / 8');

  await page.reload();
  await page.waitForFunction(() => window.mygcflowReady === true && window.mygcflowEvolutionLoaded === true);
  await expect(page.locator('#selectEvolutionDataset')).toHaveValue(/\d+/);
  await expect(page.locator('#filtersCounter')).toContainText('8 / 8');
  await expect(page.locator('#spanNbCaches')).toHaveText('4');
});

test('export GPX de la sélection filtrée, avec ou sans les archivées', async ({ page }) => {
  await openEvolution(page);
  await importFixtures(page);

  async function exportGpx(buttonId) {
    await page.locator('#btnEvolutionExport').click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator(buttonId).click(),
    ]);
    expect(download.suggestedFilename()).toBe('evolution-a.gpx');
    const text = fs.readFileSync(await download.path(), 'utf-8');
    expect(text).toContain('xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1"');
    return [...text.matchAll(/<name>(GC[0-9A-Z]+)<\/name>[\s\S]*?archived="(True|False)"/g)]
      .map((m) => ({ code: m[1], archived: m[2] === 'True' }));
  }

  // Toute la sélection affichée : 8 caches, l'archivée sans date masquée absente.
  const all = await exportGpx('#btnEvolutionExportGpxAll');
  expect(all).toHaveLength(8);
  expect(all.map((c) => c.code)).not.toContain('GC1A03');
  const archived = all.filter((c) => c.archived).map((c) => c.code);
  expect(archived).toEqual(expect.arrayContaining(['GC1A01', 'GC1A02']));

  // Non archivées seulement : le compte du menu et le fichier concordent.
  await page.locator('#btnEvolutionExport').click();
  const activeCount = all.length - archived.length;
  await expect(page.locator('#btnEvolutionExportGpxActive [data-export-count]')).toHaveText(`(${activeCount})`);
  await expect(page.locator('#btnEvolutionExportGpxAll [data-export-count]')).toHaveText('(8)');
  await page.keyboard.press('Escape');
  const active = await exportGpx('#btnEvolutionExportGpxActive');
  expect(active).toHaveLength(activeCount);
  expect(active.every((c) => !c.archived)).toBe(true);
});

test('le mode principal reste indépendant du mode Évolution', async ({ page }) => {
  await openEvolution(page);
  await importFixtures(page);
  // Le flash de disparition se règle dans le thème, sur la page Évolution.
  await page.locator('a[href="#style"]').click();
  await expect(page.locator('#selectDisappearFlashMode')).toHaveCount(1);

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  // Lien discret vers le mode Évolution, sans ses réglages ni sa base.
  await expect(page.locator('#linkEvolutionMode')).toHaveAttribute('href', '/evolution');
  await expect(page.locator('#selectDisappearFlashMode')).toHaveCount(0);
  await expect(page.locator('#selectEvolutionDataset')).toHaveCount(0);
  // Les filtres du mode Évolution n'écrasent pas la sélection du mode principal.
  const saved = await page.evaluate(() => localStorage.getItem('filtersSelection'));
  expect(saved === null || !saved.includes('Grand-Est')).toBe(true);
});

test('filtre Département : l\'offre suit les régions des pays retenus', async ({ page }) => {
  await openEvolution(page);
  await importFixtures(page);

  // Arbre injecté (évite de dépendre des vraies régions/départements du
  // jeu) : pays → régions via setCountryStateTree, régions → départements
  // via setEvolutionFilterOptions.
  const countyValues = () => page.locator('#selectCounty option:not([disabled]):not([value=""])')
    .evaluateAll(opts => opts.map(o => o.value));
  await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    app.setCountryStateTree({ France: ['Bretagne'], Belgique: ['Wallonie'] });
    app.setEvolutionFilterOptions({ countiesByRegion: { Bretagne: ['Finistère'], Wallonie: ['Namur'] } });
    document.getElementById('selectCountry').tomselect.setValue(['France']);
  });

  // Pays retenu SANS région cochée : seuls les départements des régions
  // réellement proposées (Bretagne) sont offerts — pas tout l'arbre.
  expect(await countyValues()).toEqual(['Finistère']);

  // Pays vidé = neutre : tous les départements des régions connues.
  await page.evaluate(() => document.getElementById('selectCountry').tomselect.setValue([]));
  expect((await countyValues()).sort()).toEqual(['Finistère', 'Namur']);
});
