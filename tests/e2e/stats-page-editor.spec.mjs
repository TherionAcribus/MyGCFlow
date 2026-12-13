// Page « Statistiques » (/stats, docs/page-statistiques.md) — galerie et éditeur de graphiques.
// Spec issue du découpage de stats-page.spec.mjs ; fixture et hooks communs
// dans stats-page-helpers.mjs.
import { expect, test } from './base-test.mjs';
import { arrowDelta, openEdSection, pickChart, tabUntilFocused } from './stats-editor.mjs';
import {
  setupStatsPage, openStats, snapshot, savedDoc, card, cardAction, closeEditorDiscarding, openWithChart, pickFilter,
} from './stats-page-helpers.mjs';

test.describe.configure({ mode: 'serial' });
setupStatsPage();

// ---------------------------------------------------------------------------
// Galerie et éditeur
// ---------------------------------------------------------------------------

test('éditeur : « Depuis le début » pour la période propre d\'un graphique', async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'none', view: { chart: 'number' } }, 'S');
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // Période du tableau de bord : c'est sa case qui décide.
  await expect(page.locator('#statsEdUpToRow')).toBeHidden();

  // Ce mois-ci (novembre 2026 ou après) : aucune trouvaille ; depuis le
  // début : les 6 de janvier 2026.
  await page.locator('#statsEdPeriod').selectOption({ label: 'Ce mois-ci' });
  await expect(page.locator('#statsEdUpToRow')).toBeVisible();
  await page.locator('#statsEdUpTo').check();
  await expect.poll(async () => (await snapshot(page)).editor.spec.periods)
    .toEqual([{ kind: 'current', unit: 'month', upTo: true }]);
  await page.locator('#btnStatsEdSave').click();

  await expect(card(page, 'c0ffee').locator('.stats-number-value')).toHaveText('6');
  await expect(card(page, 'c0ffee').locator('.stats-card-period')).toHaveText('Jusqu\'à aujourd\'hui');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[0]?.spec?.periods)
    .toEqual([{ kind: 'current', unit: 'month', upTo: true }]);
  expect(errors).toEqual([]);
});

test('galerie : une question ajoute son graphique, qui survit au rechargement', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  const gallery = page.locator('#statsGalleryModal');
  await expect(gallery).toBeVisible();
  // Questions de la famille « Mes données » seulement (pas celles d'Évolution),
  // plus « Graphique personnalisé » et « Image ».
  await expect(gallery.locator('[data-question]')).toHaveCount(87);
  await expect(gallery.locator('#statsGallerySection-custom [data-question]')).toHaveCount(2);
  await expect(gallery.locator('.stats-gallery-heading')).toHaveCount(14);
  await expect(gallery.locator('[data-question^="evo_"]')).toHaveCount(0);
  await gallery.locator('[data-question="weekdays"]').click();
  await expect(gallery).toBeHidden();

  await expect(page.locator('.stats-card')).toHaveCount(9);
  let snap = await snapshot(page);
  const added = snap.cards.at(-1);
  expect(added.groupBy).toBe('weekday');
  expect(added.keys).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(added.series[0].reduce((a, b) => a + b, 0)).toBe(6);

  await page.reload();
  await page.waitForFunction(() => window.mygcflowStatsReady === true);
  snap = await snapshot(page);
  expect(snap.cards.length).toBe(9);
  expect(snap.cards.at(-1).id).toBe(added.id);
  expect(errors).toEqual([]);
});

test('éditeur : la phrase se recale, l\'aperçu suit, l\'enregistrement remplace le graphique', async ({ page, request }) => {
  const errors = await openStats(page);
  const first = (await snapshot(page)).cards[0];
  await cardAction(page, first.id, 'edit');
  const editor = page.locator('#statsEditorModal');
  await expect(editor).toBeVisible();

  // Jours de cache, au total : chiffre clé — la section « Objectif » est
  // là (un chiffre clé qui compte en a un), sa propre section. Le titre
  // vit dans le cadre d'aperçu : c'est le champ #statsEdTitle lui-même.
  await expect(page.locator('#statsEdTitle')).toHaveValue('Nombre de trouvailles');
  await expect(page.locator('#statsEdGoalSection')).toBeVisible();
  await page.locator('#statsEdMeasure').selectOption('distinct:days');
  await expect(page.locator('#statsEdPreviewNumber .stats-number-value')).toHaveText('6');
  // Le titre de la question ne décrit plus le graphique : il redevient
  // automatique (vide, le titre par défaut en indication).
  await expect(page.locator('#statsEdTitle')).toHaveValue('');
  await expect(page.locator('#statsEdTitle')).toHaveAttribute('placeholder', 'Jours de cache');

  // Un cumul n'accepte que des regroupements dans le temps.
  await page.locator('#statsEdMeasure').selectOption('cumulative:all');
  await expect(page.locator('#statsEdGroupBy option[value="cache_type"]')).toBeDisabled();
  await expect(page.locator('#statsEdGroupBy')).toHaveValue('month');

  // Par jour de la semaine, en barres — pas d'objectif possible pour des
  // barres par catégories : la section disparaît entièrement.
  await page.locator('#statsEdMeasure').selectOption('count');
  await page.locator('#statsEdGroupBy').selectOption('weekday');
  await expect(page.locator('#statsEdGoalSection')).toBeHidden();
  await expect(page.locator('#statsEdChart [data-chart="number"]')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'bar');
  await expect(page.locator('#statsEdPreview canvas')).toHaveCount(1);
  // Le chiffre clé devenu graphique quitte la petite taille — la taille se
  // règle dans la section « Dans le tableau de bord » (fermée en modification).
  await openEdSection(page, 'statsEdCardSection');
  await expect(page.locator('#statsEdSize')).toHaveValue('M');
  await page.locator('#statsEdTitle').fill('Mes jours');
  await page.locator('#statsEdSize').selectOption('L');
  await page.locator('#btnStatsEdSave').click();
  await expect(editor).toBeHidden();

  const edited = (await snapshot(page)).cards[0];
  expect(edited.id).toBe(first.id);
  expect(edited).toMatchObject({ chart: 'bar', groupBy: 'weekday', measure: 'count', title: 'Mes jours', size: 'L' });
  await expect(card(page, first.id).locator('.stats-card-title')).toHaveText('Mes jours');
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[0]?.spec?.groupBy).toBe('weekday');
  expect(errors).toEqual([]);
});

test("éditeur : une réparation de la normalisation est dite et marquée, puis la note s'efface", async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'cache_type', view: { chart: 'bar' } });
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // À l'ouverture : aucune note — rien n'a encore été réparé, le premier
  // recalage du formulaire ne passe pas par onEditorChange.
  await expect(page.locator('#statsEdRepairNote')).toBeHidden();

  // Un cumul ne suit pas « par type de cache » : le regroupement est recalé
  // sur le temps — dit dans la note, marqué d'un bref flash sur le menu.
  await page.locator('#statsEdMeasure').selectOption('cumulative:all');
  const note = page.locator('#statsEdRepairNote');
  await expect(page.locator('#statsEdGroupBy')).toHaveClass(/stats-ed-flash/);
  await expect(note).toBeVisible();
  await expect(note).toContainText('par mois');
  await expect(note).toContainText('un cumul suit le temps');
  await expect(page.locator('#statsEdGroupBy')).toHaveValue('month');
  // Le flash ne dure que 1,2 s.
  await expect(page.locator('#statsEdGroupBy')).not.toHaveClass(/stats-ed-flash/, { timeout: 5000 });

  // Un changement sans réparation efface la note (cumul « depuis toujours »
  // → « de la période » : le regroupement par mois reste valable).
  await page.locator('#statsEdMeasure').selectOption('cumulative');
  await expect(note).toBeHidden();
  expect(errors).toEqual([]);
});

test('éditeur : « au total » passe en chiffre clé, dit dans la note', async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'month', view: { chart: 'line' } });
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdRepairNote')).toBeHidden();

  // Le type suit le regroupement sans geste sur lui : chiffre clé, dit —
  // le sélecteur visuel reflète le repli.
  await page.locator('#statsEdGroupBy').selectOption('none');
  const note = page.locator('#statsEdRepairNote');
  await expect(note).toBeVisible();
  await expect(note).toContainText('chiffre clé');
  await expect(note).toContainText('au total');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'number');

  // Retour à un regroupement dans le temps : repli en barres, dit aussi.
  await page.locator('#statsEdGroupBy').selectOption('month');
  await expect(note).toContainText('barres');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'bar');
  expect(errors).toEqual([]);
});

test("éditeur : l'aide des regroupements grisés paraît avec une mesure qui en exclut", async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'cache_type', view: { chart: 'bar' } });
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // « le nombre » : tous les regroupements des trouvailles sont permis — pas d'aide.
  await expect(page.locator('#statsEdGroupByHint')).toBeHidden();
  // Un cumul exclut les caractéristiques : des entrées grisées, expliquées.
  await page.locator('#statsEdMeasure').selectOption('cumulative:all');
  await expect(page.locator('#statsEdGroupByHint')).toBeVisible();
  await expect(page.locator('#statsEdGroupByHint')).toHaveText(/grisés/);
  await page.locator('#statsEdMeasure').selectOption('count');
  await expect(page.locator('#statsEdGroupByHint')).toBeHidden();
  expect(errors).toEqual([]);
});

test('éditeur : annuler ne change rien', async ({ page }) => {
  await openStats(page);
  const before = (await snapshot(page)).cards[3];
  await cardAction(page, before.id, 'edit');
  await page.locator('#statsEdGroupBy').selectOption('weekday');
  // Modifications non enregistrées : fermer demande confirmation.
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toContainText('Fermer sans enregistrer les modifications ?');
  // Refuser la fermeture garde l'éditeur et le formulaire.
  await confirm.locator('[data-gcm-role="cancel"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdGroupBy')).toHaveValue('weekday');
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  // Confirmer ferme, sans toucher au graphique.
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  await expect(page.locator('.gcm-confirm-modal')).toBeVisible();
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  const after = (await snapshot(page)).cards[3];
  expect(after.groupBy).toBe(before.groupBy);

  // Sans modification, « Annuler » ferme directement — pas de confirmation.
  await cardAction(page, before.id, 'edit');
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
});

test('éditeur : un titre écrit est conservé à la réédition', async ({ page }) => {
  const errors = await openStats(page);
  const before = (await snapshot(page)).cards[3];
  await cardAction(page, before.id, 'edit');
  await page.locator('#statsEdTitle').fill('Mon titre à moi');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();

  // Réouvert puis mesure changée : le titre posé par l'utilisateur reste —
  // seul celui d'une question de la galerie redevient automatique. Le champ
  // est en tête de l'aperçu : il est lui-même le titre affiché.
  await cardAction(page, before.id, 'edit');
  await expect(page.locator('#statsEdTitle')).toHaveValue('Mon titre à moi');
  await page.locator('#statsEdMeasure').selectOption('distinct:days');
  await expect(page.locator('#statsEdTitle')).toHaveValue('Mon titre à moi');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  await expect(card(page, before.id).locator('.stats-card-title')).toHaveText('Mon titre à moi');
  expect(errors).toEqual([]);
});

test('graphique personnalisé depuis la galerie', async ({ page }) => {
  await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await page.locator('#statsGalleryModal [data-question="custom"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEditorTitle')).toHaveText(/Nouveau graphique|New chart/);
  await page.locator('#statsEdGroupBy').selectOption('cache_type');
  await pickChart(page, 'donut');
  // Un anneau colore chaque part : au-delà de 7 valeurs, « Autres » —
  // le champ « Nombre de valeurs affichées » est borné et le dit (section
  // « Valeurs et tri »).
  await openEdSection(page, 'statsEdValuesSection');
  await expect(page.locator('#statsEdTop')).toHaveAttribute('max', '7');
  await expect(page.locator('#statsEdTopHint')).toContainText('7');
  await page.locator('#btnStatsEdSave').click();
  const added = (await snapshot(page)).cards.at(-1);
  expect(added).toMatchObject({ chart: 'donut', groupBy: 'cache_type' });
  expect(added.series).toEqual([[3, 2, 1]]);
});

test('éditeur : tous les types visibles, les incompatibles atténués avec leur raison', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await page.locator('#statsGalleryModal [data-question="custom"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();

  // Regroupement « par année » : les douze types sont là, mais seuls
  // barres, courbe et aire sont disponibles — les autres, atténués,
  // portent la raison en bulle.
  await page.locator('#statsEdGroupBy').selectOption('year');
  await expect(page.locator('#statsEdChart [data-chart]')).toHaveCount(12);
  await expect(page.locator('#statsEdChart [data-chart]:not([aria-disabled])')).toHaveCount(3);
  for (const chart of ['donut', 'number', 'calendar', 'radar', 'map', 'challenge', 'heatmap', 'bump', 'lifeline']) {
    const button = page.locator(`#statsEdChart [data-chart="${chart}"]`);
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).not.toHaveAttribute('title', '');
  }
  // Un clic sur un type indisponible ne change rien (force : Playwright
  // refuse de cliquer un élément aria-disabled, justement parce qu'il le
  // lit comme indisponible).
  await page.locator('#statsEdChart [data-chart="donut"]').click({ force: true });
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'bar');

  // « Par type de cache » débloque l'anneau : cliqué, l'aperçu devient un
  // anneau et la valeur du sélecteur suit.
  await page.locator('#statsEdGroupBy').selectOption('cache_type');
  const donut = page.locator('#statsEdChart [data-chart="donut"]');
  await expect(donut).not.toHaveAttribute('aria-disabled', 'true');
  await donut.click();
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'donut');
  await expect(donut).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => page.evaluate(() => {
    const chart = window.echarts.getInstanceByDom(document.getElementById('statsEdPreview'));
    return chart?.getOption()?.series?.[0]?.type ?? null;
  })).toBe('pie');
  expect(errors).toEqual([]);
});

test('éditeur : les flèches choisissent le type disponible suivant, en sautant les grisés', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await page.locator('#statsGalleryModal [data-question="custom"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // À la fin de la transition d'ouverture, la prison à focus de Bootstrap
  // focalise la modale elle-même — une seule fois. Sans attendre ce vol de
  // focus, la flèche part tantôt sur un bouton, tantôt sur la modale (qui
  // l'ignore), ou le focus rendu à l'anneau est repris juste après.
  await expect(page.locator('#statsEditorModal')).toBeFocused();

  // « Par type de cache » : seuls barres, anneau et radar sont disponibles.
  // Une flèche depuis les barres choisit l'anneau — courbe et aire,
  // indisponibles, sont sautées.
  await page.locator('#statsEdGroupBy').selectOption('cache_type');
  const bar = page.locator('#statsEdChart [data-chart="bar"]');
  await expect(bar).toHaveAttribute('aria-checked', 'true');
  await bar.focus();
  await page.keyboard.press('ArrowRight');
  const donut = page.locator('#statsEdChart [data-chart="donut"]');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'donut');
  await expect(donut).toBeFocused();
  await expect.poll(() => page.evaluate(() => {
    const chart = window.echarts.getInstanceByDom(document.getElementById('statsEdPreview'));
    return chart?.getOption()?.series?.[0]?.type ?? null;
  })).toBe('pie');
  // Encore une flèche : le radar ; en sens inverse, retour à l'anneau.
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'radar');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'donut');
  // En boucle : depuis les barres, la flèche gauche passe au radar.
  await pickChart(page, 'bar');
  await page.locator('#statsEdChart [data-chart="bar"]').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'radar');
  expect(errors).toEqual([]);
});

test('éditeur : chaque type du sélecteur a son icône (sous-ensemble Tabler)', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await page.locator('#statsGalleryModal [data-question="custom"]').click();
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // Une icône absente du sous-ensemble n'a pas de glyphe : le <i> reste
  // vide, de largeur nulle, sans erreur (AGENTS.md, « Icônes »).
  const widths = await page.locator('#statsEdChart [data-chart] i.ti').evaluateAll((icons) => icons.map((icon) => ({
    cls: icon.className,
    width: icon.getBoundingClientRect().width,
  })));
  expect(widths.length).toBe(12);
  for (const { cls, width } of widths) {
    expect(width, `icône rendue pour ${cls}`).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});

test('galerie : la recherche filtre les questions et leurs sections', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  const cards = page.locator('#statsGalleryList .stats-gallery-card');
  const total = await cards.count();
  expect(total).toBeGreaterThan(10);
  const visibleCards = page.locator('#statsGalleryList .stats-gallery-card:visible');

  // « dnf » : seules les questions qui en parlent restent, sans leur section
  // vide ; la casse ne compte pas.
  await page.locator('#statsGallerySearch').fill('dnf');
  const count = await visibleCards.count();
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(total);
  await expect(visibleCards.filter({ hasText: /dnf/i })).toHaveCount(count);
  const sections = page.locator('#statsGalleryList .stats-gallery-section');
  expect(await page.locator('#statsGalleryList .stats-gallery-section:visible').count()).toBeLessThan(await sections.count());

  // Mots-clés hors du texte affiché : « matrice » trouve la grille D/T ;
  // ponctuation ignorée et chaque mot requis (« grille dt »).
  await page.locator('#statsGallerySearch').fill('Matrice');
  await expect(visibleCards.filter({ hasText: 'Ma grille D/T' })).toHaveCount(1);
  await expect(visibleCards.filter({ hasText: 'Mon calendrier 366' })).toHaveCount(0);
  await page.locator('#statsGallerySearch').fill('grille dt');
  await expect(visibleCards.filter({ hasText: 'Ma grille D/T' })).toHaveCount(1);
  await expect(visibleCards.filter({ hasText: 'Ma grille Jasmer' })).toHaveCount(0);

  // Aucune correspondance : tout masqué ; vider le champ rend tout.
  await page.locator('#statsGallerySearch').fill('zorglub');
  await expect(visibleCards).toHaveCount(0);
  await page.locator('#statsGallerySearch').fill('');
  expect(await visibleCards.count()).toBe(total);
  await page.locator('#statsGalleryModal .btn-close').click();
  expect(errors).toEqual([]);
});

test('galerie : rubriques en pastilles, saut direct, questions déjà dans le tableau repérées', async ({ page }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  await expect(page.locator('#statsGalleryModal')).toBeVisible();
  const sections = page.locator('#statsGalleryList .stats-gallery-section');
  const chips = page.locator('#statsGalleryNav .stats-gallery-chip');
  // Une pastille par rubrique, avec son nombre de questions.
  await expect(chips).toHaveCount(await sections.count());
  // (« Partir de zéro » : graphique personnalisé et image.)
  await expect(chips.first()).toHaveText(/^Partir de zéro\s*2$/);

  // Tableau par défaut : ses questions de départ sont repérées, les autres non.
  await expect.poll(async () => (await snapshot(page)).gallery.filter((g) => g.added).map((g) => g.id).sort())
    .toEqual(['ahead', 'by_year', 'countries_count', 'days', 'months', 'progress', 'total', 'types']);
  const total = page.locator('#statsGalleryList [data-question="total"]');
  await expect(total.locator('.stats-gallery-added')).toHaveText('Déjà dans le tableau');
  await expect(page.locator('#statsGalleryList [data-question="best_day"] .stats-gallery-added')).toHaveCount(0);

  // Saut vers « Séries et records » : la rubrique arrive sous la barre
  // collante (recherche + pastilles toujours visibles), focus sur sa
  // première question.
  const records = page.locator('#statsGallerySection-records');
  await chips.filter({ hasText: 'Séries et records' }).click();
  await expect.poll(async () => {
    const [top, section] = await Promise.all([
      page.locator('.stats-gallery-top').boundingBox(), records.boundingBox()]);
    return Math.abs(section.y - (top.y + top.height));
  }).toBeLessThan(24);
  await expect(page.locator('#statsGallerySearch')).toBeInViewport();
  expect(await page.evaluate(() => document.activeElement?.closest('.stats-gallery-section')?.id))
    .toBe('statsGallerySection-records');

  // La recherche masque les pastilles des rubriques vides, recompte les autres.
  await page.locator('#statsGallerySearch').fill('dnf');
  const shown = page.locator('#statsGalleryNav .stats-gallery-chip:visible');
  expect(await shown.count()).toBe(await page.locator('#statsGalleryList .stats-gallery-section:visible').count());
  expect(await shown.count()).toBeLessThan(await chips.count());
  await page.locator('#statsGalleryModal .btn-close').click();
  expect(errors).toEqual([]);
});

test('éditeur : l\'aperçu reste en vue quand le formulaire défile', async ({ page }) => {
  const errors = await openStats(page);
  const best = (await snapshot(page)).cards[3];
  await cardAction(page, best.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // Toutes les sections dépliées : la colonne est à sa plus grande hauteur.
  for (const section of ['statsEdFiltersSection', 'statsEdValuesSection', 'statsEdOptions', 'statsEdGoalSection', 'statsEdCardSection']) {
    await openEdSection(page, section);
  }
  const body = page.locator('#statsEditorModal .modal-body');
  // Le formulaire déplié dépasse la fenêtre : il défile jusqu'en bas.
  const scrolled = await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(100);
  await expect(page.locator('#statsEdPreview')).toBeInViewport({ ratio: 0.9 });
  const [box, frame] = await Promise.all([body.boundingBox(), page.locator('.stats-ed-preview-frame').boundingBox()]);
  expect(frame.y).toBeGreaterThanOrEqual(box.y);
  expect(frame.y).toBeLessThan(box.y + 40);
  await page.locator('#statsEditorModal .btn-close').click();
  expect(errors).toEqual([]);
});

test('éditeur : fenêtre étroite, l\'aperçu précède le formulaire et reste en vue au défilement', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  const errors = await openStats(page);
  const best = (await snapshot(page)).cards[3];
  await cardAction(page, best.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  // Sous 992 px, l'aperçu passe avant le formulaire : visible dès l'ouverture
  // (avant le lot 6, il était tout en bas, hors de la fenêtre — on réglait
  // à l'aveugle).
  await expect(page.locator('#statsEdPreview')).toBeInViewport({ ratio: 0.9 });
  const [previewBox, phraseBox] = await Promise.all([
    page.locator('#statsEdPreview').boundingBox(),
    page.locator('.stats-phrase').boundingBox(),
  ]);
  expect(previewBox.y).toBeLessThan(phraseBox.y);
  // Toutes les sections dépliées : la colonne est à sa plus grande hauteur.
  for (const section of ['statsEdFiltersSection', 'statsEdValuesSection', 'statsEdOptions', 'statsEdGoalSection', 'statsEdCardSection']) {
    await openEdSection(page, section);
  }
  // Le formulaire déplié dépasse la fenêtre : il défile jusqu'en bas…
  const body = page.locator('#statsEditorModal .modal-body');
  const scrolled = await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(100);
  // …et l'aperçu, collé en haut du corps, est toujours dans la fenêtre.
  await expect(page.locator('#statsEdPreview')).toBeInViewport({ ratio: 0.9 });
  await expect(page.locator('.stats-ed-preview-frame')).toBeInViewport({ ratio: 0.9 });
  // Le graphique est plafonné à 220 px pour ne pas remplir la fenêtre.
  const height = await page.locator('#statsEdPreview').evaluate((el) => el.getBoundingClientRect().height);
  expect(height).toBeLessThanOrEqual(220);
  await closeEditorDiscarding(page);
  expect(errors).toEqual([]);
});

test('éditeur : les menus de la phrase ne tronquent pas leur texte et le bouton ne déborde pas', async ({ page }) => {
  // Mesure canvas du texte de l'option affichée, police calculée du select :
  // scrollWidth ne détecte PAS le clipping d'un <select> Chromium (il reste
  // égal à clientWidth même quand le texte est coupé — constaté à la
  // recette du lot 6, où « Période du tableau de bord (Toute la période) »
  // passait le test alors que la parenthèse était invisible). La zone de
  // texte utile est la boîte de contenu : le padding droit de .form-select
  // couvre le chevron.
  // L'option héritée du menu de période (« Toute la période (tableau de
  // bord) ») nomme la provenance en suffixe : à fenêtre étroite, la
  // parenthèse peut être coupée tant que le nom de la période reste
  // entièrement visible — la mesure porte alors sur ce préfixe.
  const truncated = (strict) => page.evaluate((strictMode) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const out = [];
    for (const select of document.querySelectorAll('.stats-phrase select')) {
      if (select.offsetParent === null) continue;
      const cs = getComputedStyle(select);
      ctx.font = `${cs.fontStyle} ${cs.fontVariant} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const usable = select.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      const option = select.options[select.selectedIndex];
      if (!option) continue;
      const inherited = !strictMode && select.id === 'statsEdPeriod' && option.value === '';
      const text = inherited ? option.text.replace(/\s*\([^()]*\)$/, '') : option.text;
      const width = ctx.measureText(text).width;
      if (width > usable) {
        out.push({ id: select.id, text, width: Math.round(width), usable: Math.round(usable) });
      }
    }
    return out;
  }, strict);

  // 1440×900 : tout tient en entier, y compris le libellé hérité complet
  // (carte « total », qui hérite de la période du tableau : c'est elle qui
  // l'affiche dans le select fermé).
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await openStats(page);
  const first = (await snapshot(page)).cards[0];
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdPeriod')).toHaveValue('');
  expect(await truncated(true)).toEqual([]);
  await closeEditorDiscarding(page);

  // 1024×700 : la colonne du formulaire tombe à ~290 px entre 992 et
  // 1 199 px — la phrase passe à une colonne plutôt que de tronquer ses
  // menus. Le nom de la période de l'option héritée reste entièrement
  // visible même si la parenthèse est coupée.
  await page.setViewportSize({ width: 1024, height: 700 });
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  expect(await truncated(false)).toEqual([]);
  await closeEditorDiscarding(page);

  const best = (await snapshot(page)).cards[3];
  await cardAction(page, best.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  expect(await truncated(false)).toEqual([]);
  // « + Comparer à une autre période » contenu dans l'encadré de la phrase.
  const [phrase, button] = await Promise.all([
    page.locator('.stats-phrase').boundingBox(),
    page.locator('#btnStatsEdAddCompare').boundingBox(),
  ]);
  expect(button.x).toBeGreaterThanOrEqual(phrase.x);
  expect(button.x + button.width).toBeLessThanOrEqual(phrase.x + phrase.width);
  expect(button.y + button.height).toBeLessThanOrEqual(phrase.y + phrase.height);
  // Même chose une comparaison ajoutée (ses menus « la période précédente »
  // étaient parmi les tronqués de la capture d'audit).
  await page.locator('#btnStatsEdAddCompare').click();
  await expect(page.locator('#statsEdCompare0')).toBeVisible();
  expect(await truncated(false)).toEqual([]);
  await closeEditorDiscarding(page);
  expect(errors).toEqual([]);
});

test('éditeur : les cases des « Mois choisis » font au moins 24 px de haut, sous les initiales des mois', async ({ page }) => {
  const errors = await openStats(page);
  const best = (await snapshot(page)).cards[3];
  await cardAction(page, best.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await page.locator('#statsEdPeriod').selectOption({ label: 'Mois choisis…' });
  await expect(page.locator('#statsEdPick')).toHaveClass(/is-months/);
  // Rangée d'en-tête : une initiale par mois au-dessus de la grille ; les
  // cases sont vides (pleines ou vides), le nom complet en aria-label.
  await expect(page.locator('#statsEdPick .stats-pick-month')).toHaveCount(12);
  const cells = await page.locator('#statsEdPick .stats-pick-chip').evaluateAll((chips) => chips.map((chip) => ({
    height: chip.getBoundingClientRect().height,
    text: chip.textContent,
    label: chip.getAttribute('aria-label'),
  })));
  expect(cells.length).toBeGreaterThanOrEqual(12);
  for (const cell of cells) {
    expect(cell.height).toBeGreaterThanOrEqual(24);
    expect(cell.text).toBe('');
    expect(cell.label).toBeTruthy();
  }
  // Une seule année de données : pas de défilement imbriqué.
  await expect(page.locator('#statsEdPick')).not.toHaveClass(/is-scrollable/);
  await closeEditorDiscarding(page);
  expect(errors).toEqual([]);
});

test('éditeur : « Situer le chiffre » redessine l\'aperçu et compte comme modification', async ({ page }) => {
  // Deux trouvailles servies en 2024 : la situation année par année a
  // plusieurs barres (une seule année ne dessine rien).
  await page.route('**/api/stats/finds', async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['if-none-match'];
    const response = await route.fetch({ headers });
    const json = await response.json();
    json.date = json.date.map((d, i) => (i < 2 && d ? `2024${d.slice(4)}` : d));
    await route.fulfill({ response, json });
  });
  const errors = await openStats(page);
  const first = (await snapshot(page)).cards[0];
  expect(first.chart).toBe('number');
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await openEdSection(page, 'statsEdOptions');
  await expect(page.locator('#statsEdContextRow')).toBeVisible();
  await expect(page.locator('#statsEdContext')).toBeChecked();
  // « Toute la période » : la situation est la mini-barre de chaque année.
  await expect(page.locator('#statsEdPreviewNumber .stats-number-trend')).toBeVisible();

  // Décochée : le bloc disparaît de l'aperçu sans autre action.
  await page.locator('#statsEdContext').uncheck();
  await expect(page.locator('#statsEdPreviewNumber .stats-number-trend')).toHaveCount(0);

  // La modification est détectée : fermer par la croix demande confirmation.
  await page.locator('#statsEditorModal .btn-close').click();
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toContainText('Fermer sans enregistrer les modifications ?');
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  // Rien d'enregistré : la carte garde sa situation.
  await expect(card(page, first.id).locator('.stats-number-trend')).toBeVisible();
  expect(errors).toEqual([]);
});

test('éditeur : comparer à la période précédente, puis présenter en écart', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'month_of_year', view: { chart: 'bar' } });
  await cardAction(page, target.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdCompareBlock')).toBeHidden();

  await page.locator('#statsEdPeriod').selectOption({ label: 'Cette année' });
  await page.locator('#btnStatsEdAddCompare').click();
  await expect(page.locator('#statsEdCompare0')).toHaveValue('{"kind":"previous"}');
  await expect(page.locator('#statsEdCompareBlock')).toBeVisible();
  // Plusieurs périodes : le bloc parle de « périodes », « à date » proposé.
  await expect(page.locator('#statsEdLayoutLabel')).toHaveText('Présentation des périodes');
  await expect(page.locator('#statsEdToDateRow')).toBeVisible();
  await expect(page.locator('#statsEdLayout option')).toHaveCount(3);

  await page.locator('#statsEdToDate').uncheck();
  await page.locator('#statsEdLayout').selectOption('delta');
  await expect(page.locator('#statsEdPreview canvas')).toHaveCount(1);
  await page.locator('#btnStatsEdSave').click();

  const saved = (await snapshot(page)).cards[0];
  expect(saved.layout).toBe('delta');
  expect(saved.periods).toEqual(['2026 (en cours)', '2025']);
  // Janvier : 6 en 2026, 0 en 2025 → +6.
  expect(saved.delta[0]).toBe(6);
  expect(saved.delta[1]).toBe(0);
  // Mois à venir : pas d'écart (aucun en décembre — le test suivait la date).
  for (let month = new Date().getMonth() + 1; month < 12; month++) expect(saved.delta[month]).toBeNull();
  expect(errors).toEqual([]);
});

test('éditeur : retirer une comparaison revient à une seule période', async ({ page, request }) => {
  const { card: target } = await openWithChart(page, request, {
    groupBy: 'cache_type', periods: [{ kind: 'dashboard' }, { kind: 'previous' }], view: { chart: 'bar' },
  });
  expect(target.periods.length).toBe(1);   // « tout » n'a pas de période précédente
  // Comparaison qui suit la période du tableau : pastille, mais pas épinglée.
  await expect(card(page, target.id).locator('.stats-card-period')).toBeVisible();
  await expect(card(page, target.id).locator('.stats-card-period .ti-pin')).toHaveCount(0);
  // Cette « précédente » ne donne rien : l'éditeur la retire d'office.
  await cardAction(page, target.id, 'edit');
  await expect(page.locator('#statsEdPeriod')).toHaveValue('');
  await expect(page.locator('#statsEdCompare0')).toHaveCount(0);
  expect((await snapshot(page)).editor.spec.periods).toBeNull();
  // Bootstrap ignore une fermeture demandée pendant le fondu d'ouverture :
  // un clic trop rapide restait sans effet (1 fois sur 5 environ) — repris
  // jusqu'à la fermeture.
  await expect(async () => {
    await page.locator('#statsEditorModal .btn-close, #statsEditorModal [data-bs-dismiss="modal"]').first().click();
    await expect(page.locator('#statsEditorModal')).toBeHidden({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });

  // Une vraie comparaison (2025) : la retirer revient à une seule période.
  const { card: real } = await openWithChart(page, request, {
    groupBy: 'cache_type', periods: [{ kind: 'dashboard' }, { kind: 'year', year: 2025 }], view: { chart: 'bar' },
  });
  expect(real.periods.length).toBe(2);
  await cardAction(page, real.id, 'edit');
  await expect(page.locator('#statsEdCompare0')).toBeVisible();
  await page.locator('[data-remove-compare="0"]').click();
  await expect(page.locator('#statsEdCompare0')).toHaveCount(0);
  await expect(page.locator('#statsEdCompareBlock')).toBeHidden();
  expect((await snapshot(page)).editor.spec.periods).toBeNull();
});

test('éditeur : le focus survit à la reconstruction des lignes « comparé à » et « et dans »', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'cache_type', view: { chart: 'bar' } });
  await cardAction(page, target.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();

  // Changer la valeur du menu « comparé à » reconstruit sa ligne : le menu
  // reprend le focus sous le même id (la navigation clavier continue).
  await page.locator('#btnStatsEdAddCompare').click();
  const compare = page.locator('#statsEdCompare0');
  await expect(compare).toBeVisible();
  const period = await compare.inputValue();
  const other = await compare.locator('option').evaluateAll(
    (options, current) => options.find((o) => o.value !== current && o.value.startsWith('{'))?.value, period);
  expect(other).toBeTruthy();
  await compare.selectOption(other);
  await expect(compare).toBeFocused();

  // Même reconstruction pour une ligne « et dans » (source ajoutée). Ni la
  // source en place ni la principale (un doublon serait retiré par la
  // normalisation, ligne comprise).
  await page.locator('#btnStatsEdAddSource').click();
  const extra = page.locator('#statsEdExtraSource0');
  await expect(extra).toBeVisible();
  const taken = [await extra.inputValue(), await page.locator('#statsEdSource').inputValue()];
  const otherSource = await extra.locator('option').evaluateAll(
    (options, busy) => options.find((o) => !busy.includes(o.value))?.value, taken);
  expect(otherSource).toBeTruthy();
  await extra.selectOption(otherSource);
  await expect(extra).toBeFocused();

  // Le focus rendu ne boucle pas : une seule reconstruction par changement.
  await expect(page.locator('#statsEdCompare0')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('éditeur : les filtres propres saisis survivent à un aller-retour sur ceux du tableau de bord', async ({ page }) => {
  const errors = await openStats(page);
  const target = (await snapshot(page)).cards[0];
  await cardAction(page, target.id, 'edit');
  await page.locator('#statsEdFiltersSection summary').click();
  await page.locator('#statsEdFilterMode').selectOption('own');
  const toggle = page.locator('#statsEdFiltersForm [data-filter-row="cache_type"] [data-filter-value="Multi-cache"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#statsEdPreviewNumber .stats-number-value')).toHaveText('2');

  // Retour sur « Selon les filtres du tableau de bord » : le formulaire
  // propre est démonté, mais les filtres saisis ne sont pas perdus.
  await page.locator('#statsEdFilterMode').selectOption('inherit');
  await expect(page.locator('#statsEdFiltersForm select[data-filter-field]')).toHaveCount(0);
  await page.locator('#statsEdFilterMode').selectOption('own');
  const again = page.locator('#statsEdFiltersForm [data-filter-row="cache_type"] [data-filter-value="Multi-cache"]');
  await expect(again).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#statsEdPreviewNumber .stats-number-value')).toHaveText('2');

  // Fermeture propre : la modification est détectée, confirmation acceptée.
  await page.locator('#statsEditorModal .btn-close').click();
  await page.locator('.gcm-confirm-modal [data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('éditeur : les sections se résument dans leur titre, visible section fermée', async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'cache_type', view: { chart: 'bar' } });
  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();

  // Au défaut : rien à dire pour « Valeurs et tri » ni « Apparence » ;
  // « Filtres » dit l'héritage, « Dans le tableau de bord » la taille.
  await expect(page.locator('#statsEdRecapValues')).toBeHidden();
  await expect(page.locator('#statsEdRecapAppearance')).toBeHidden();
  await expect(page.locator('#statsEdRecapFilters')).toHaveText('ceux du tableau de bord');
  await expect(page.locator('#statsEdRecapCard')).toHaveText('Grand');

  // « Afficher les valeurs » coché : dit dans le titre d'« Apparence »,
  // section refermée.
  await openEdSection(page, 'statsEdOptions');
  await page.locator('#statsEdLabels').check();
  await expect(page.locator('#statsEdRecapAppearance')).toHaveText('valeurs affichées');
  await page.locator('#statsEdOptions summary').click();
  expect(await page.locator('#statsEdOptions').evaluate((el) => el.open)).toBe(false);
  await expect(page.locator('#statsEdRecapAppearance')).toBeVisible();
  await expect(page.locator('#statsEdRecapAppearance')).toHaveText('valeurs affichées');

  // Plusieurs réglages se joignent par « · » ; revenir au défaut vide le récapitulatif.
  await openEdSection(page, 'statsEdOptions');
  await page.locator('#statsEdOrientation').selectOption('horizontal');
  await expect(page.locator('#statsEdRecapAppearance')).toHaveText('valeurs affichées · horizontales');
  await openEdSection(page, 'statsEdValuesSection');
  await page.locator('#statsEdSort').selectOption('value');
  await expect(page.locator('#statsEdRecapValues')).toHaveText('du plus grand au plus petit');
  await page.locator('#statsEdSort').selectOption('natural');
  await expect(page.locator('#statsEdRecapValues')).toBeHidden();

  // « Dans le tableau de bord » : taille et grande hauteur.
  await openEdSection(page, 'statsEdCardSection');
  await page.locator('#statsEdHeight').selectOption('L');
  await expect(page.locator('#statsEdRecapCard')).toHaveText('Grand · grande hauteur');
  expect(errors).toEqual([]);
});

test('éditeur : « Période du tableau de bord » nomme la période du tableau', async ({ page, request }) => {
  const { errors } = await openWithChart(page, request, { groupBy: 'none', view: { chart: 'number' } }, 'S');
  // Période du tableau : « Cette année ».
  await page.locator('#statsGlobalPeriod').selectOption({ label: 'Cette année' });
  await expect(page.locator('#statsGlobalPeriod')).toHaveValue('{"kind":"current","unit":"year"}');

  await cardAction(page, 'c0ffee', 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await expect(page.locator('#statsEdPeriod option[value=""]')).toHaveText('Cette année (tableau de bord)');
  // Les lignes « comparé à », elles, ne la nomment pas (pas d'héritage).
  await page.locator('#btnStatsEdAddCompare').click();
  await expect(page.locator('#statsEdCompare0 option[value=""]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('éditeur : les filtres du tableau de bord se lisent en mode hérité', async ({ page, request }) => {
  const errors = await openStats(page);
  // Un filtre sur le tableau de bord.
  await page.locator('#btnStatsFilters').click();
  await expect(page.locator('#statsFiltersModal')).toBeVisible();
  await pickFilter(page, 'statsFilter-cache_type', 'Traditional Cache');
  await page.locator('#btnStatsFiltersApply').click();
  await expect(page.locator('#statsFiltersModal')).toBeHidden();
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.filters)
    .toEqual({ cache_type: ['Traditional Cache'] });

  const target = (await snapshot(page)).cards[0];
  await cardAction(page, target.id, 'edit');
  await page.locator('#statsEdFiltersSection summary').click();
  // En héritage : le résumé en lecture seule ; il disparaît en filtres
  // propres (le formulaire prend le relais), revient en héritage.
  const recap = page.locator('#statsEdFilterInheritRecap');
  await expect(recap).toBeVisible();
  await expect(recap).toHaveText('Type de cache : Traditional Cache');
  await page.locator('#statsEdFilterMode').selectOption('own');
  await expect(recap).toBeHidden();
  await page.locator('#statsEdFilterMode').selectOption('inherit');
  await expect(recap).toBeVisible();
  await expect(recap).toHaveText('Type de cache : Traditional Cache');

  // Sans filtre sur le tableau de bord : dit. (L'aller-retour de mode n'a
  // rien changé : la fermeture ne demande pas confirmation.)
  await page.locator('#statsEditorModal .btn-close').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  const doc = await savedDoc(request);
  doc.dashboards[0].filters = {};
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  await page.reload();
  await page.waitForFunction(() => window.mygcflowStatsReady === true);
  await cardAction(page, target.id, 'edit');
  await page.locator('#statsEdFiltersSection summary').click();
  await expect(page.locator('#statsEdFilterInheritRecap')).toHaveText('Aucun filtre sur ce tableau de bord.');
  expect(errors).toEqual([]);
});

test('éditeur : une grille D/T passée en barres garde toutes ses cases, dans l\'ordre D puis T', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, { groupBy: 'dt', view: { chart: 'heatmap' } });
  await cardAction(page, target.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await page.locator('#statsEdChart [data-chart="bar"]').click();
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'bar');
  await expect(page.locator('#statsEdTop')).toHaveValue('81');
  await expect(page.locator('#statsEdTop')).toHaveAttribute('max', '81');
  await expect(page.locator('#statsEdSort')).toHaveValue('label');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();

  await expect.poll(async () => (await savedDoc(request)).dashboards[0].items[0].spec.view)
    .toMatchObject({ chart: 'bar', top: 81, sort: 'label' });
  const bars = (await snapshot(page)).cards[0];
  expect(bars.chart).toBe('bar');
  // Les 6 combinaisons de la fixture, sans « Autres », D puis T croissants.
  expect(bars.keys.length).toBe(6);
  const pairs = bars.keys.map((key) => String(key).split('|').map(Number));
  const ordered = [...pairs].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  expect(pairs).toEqual(ordered);
  expect(errors).toEqual([]);
});

test('éditeur : la palette se choisit pour des barres d\'une série', async ({ page, request }) => {
  const { card: target } = await openWithChart(page, request, { groupBy: 'container', view: { chart: 'bar' } }, 'M');
  await cardAction(page, target.id, 'edit');
  await openEdSection(page, 'statsEdOptions');
  await expect(page.locator('#statsEdPaletteRow')).toBeVisible();
  await expect(page.locator('#statsEdPalette option')).toHaveCount(4);
  await page.locator('#statsEdPalette').selectOption('heat');
  await page.locator('#btnStatsEdSave').click();
  const doc = await savedDoc(request);
  expect(doc.dashboards[0].items[0].spec.view.palette).toBe('heat');
});

test('éditeur : la hauteur se choisit, sauf pour un chiffre clé', async ({ page }) => {
  await openStats(page);
  const cards = (await snapshot(page)).cards;
  // Taille et hauteur vivent dans la section « Dans le tableau de bord »,
  // fermée en modification : l'ouvrir pour éprouver le masquage réel.
  await cardAction(page, cards[0].id, 'edit');
  await openEdSection(page, 'statsEdCardSection');
  await expect(page.locator('#statsEdHeightCol')).toBeHidden();
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  await cardAction(page, cards[3].id, 'edit');
  await openEdSection(page, 'statsEdCardSection');
  await expect(page.locator('#statsEdHeightCol')).toBeVisible();
  await page.locator('#statsEdHeight').selectOption('L');
  await page.locator('#btnStatsEdSave').click();
  expect((await snapshot(page)).cards[3].height).toBe(460);
});

test('galerie : chaque question montre un aperçu sur mes données, l\'ajout s\'annule', async ({ page, request }) => {
  const errors = await openStats(page);
  await page.locator('#btnStatsAddChart').click();
  const gallery = page.locator('#statsGalleryModal');
  await expect(gallery).toBeVisible();
  // « Partir de zéro » n'a pas d'aperçu ; les 85 questions en ont un.
  await expect(gallery.locator('[data-preview]')).toHaveCount(85);
  await expect(gallery.locator('[data-question="custom"] [data-preview]')).toHaveCount(0);
  const preview = async (id) => (await snapshot(page)).gallery.find((g) => g.id === id);
  // Haut de la galerie : dessiné dès l'ouverture.
  await expect.poll(async () => (await preview('total'))?.state).toBe('number');
  expect((await preview('total')).text).toBe('6');
  await expect.poll(async () => (await preview('by_year'))?.drawn).toBe(true);
  expect((await preview('by_year')).state).toBe('chart');
  // Bas de la galerie : dessiné à l'approche. Sans logs Mes poses, la
  // question le dit au lieu d'un graphique vide.
  await gallery.locator('[data-question="received_by_month"]').scrollIntoViewIfNeeded();
  await expect.poll(async () => (await preview('received_by_month'))?.state).toBe('empty');
  expect((await preview('received_by_month')).text).toBe('Aucune donnée pour l’instant');
  await expect(gallery.locator('[data-question="received_by_month"]')).toHaveClass(/is-empty/);
  // Les questions sautées par le défilement ne sont pas dessinées (pas de
  // calcul inutile) ; la dernière l'est en y arrivant.
  expect((await snapshot(page)).gallery.some((g) => g.state === 'pending')).toBe(true);
  await gallery.locator('[data-question="finds_vs_dnf"]').scrollIntoViewIfNeeded();
  await expect.poll(async () => (await preview('finds_vs_dnf'))?.drawn).toBe(true);

  // L'ajout reprend le résultat de l'aperçu, et s'annule par le toast.
  const before = (await snapshot(page)).cards.length;
  await gallery.locator('[data-question="weekdays"]').click();
  await expect(gallery).toBeHidden();
  await expect(page.locator('.stats-card')).toHaveCount(before + 1);
  const added = (await snapshot(page)).cards.at(-1);
  // Modale fermée : les instances ECharts des aperçus sont libérées.
  // (à l'événement hidden.bs.modal, après le fondu du fond).
  await expect.poll(async () => (await snapshot(page)).gallery.some((g) => g.drawn)).toBe(false);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(before + 1);
  const undo = page.locator('.gcm-toast.show', { hasText: 'Graphique ajouté' })
    .locator('.gcm-toast-action');
  await expect(undo).toHaveText('Annuler');
  await undo.click();
  await expect(page.locator('.stats-card')).toHaveCount(before);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(before);

  // Rouverte, la galerie garde ses éléments (aperçus repris du cache), sauf
  // celui déjà ajouté : le même choix donne une nouvelle carte.
  const firstId = added.id;
  await page.locator('#btnStatsAddChart').click();
  await expect.poll(async () => (await preview('total'))?.state).toBe('number');
  await gallery.locator('[data-question="weekdays"]').click();
  await expect(page.locator('.stats-card')).toHaveCount(before + 1);
  const again = (await snapshot(page)).cards.at(-1);
  expect(again.groupBy).toBe('weekday');
  expect(again.id).not.toBe(firstId);
  expect(errors).toEqual([]);
});

test('période personnalisée « du … au … » : tableau de bord et éditeur', async ({ page }) => {
  const errors = await openStats(page);

  // Période du tableau : « Personnalisée… » ouvre le sélecteur de bornes.
  await page.locator('#statsGlobalPeriod').selectOption('custom');
  await expect(page.locator('#statsRangeModal')).toBeVisible();
  await page.locator('#statsRangeFrom').fill('2024-01-01');
  await page.locator('#statsRangeTo').fill('2024-06-30');
  await page.locator('#statsRangeForm button[type="submit"]').click();
  await expect(page.locator('#statsRangeModal')).toBeHidden();
  let snap = await snapshot(page);
  expect(snap.dashboard.period).toMatchObject({ kind: 'range', from: '2024-01-01', to: '2024-06-30' });
  await expect(page.locator('#statsGlobalPeriod')).not.toHaveValue('custom');
  await expect(page.locator('#statsGlobalPeriod')).not.toHaveValue('');

  // Annuler la fenêtre : le menu revient à la période appliquée.
  await page.locator('#statsGlobalPeriod').selectOption('custom');
  await expect(page.locator('#statsRangeModal')).toBeVisible();
  // Les bornes de la plage en cours sont reprises.
  await expect(page.locator('#statsRangeFrom')).toHaveValue('2024-01-01');
  await expect(page.locator('#statsRangeTo')).toHaveValue('2024-06-30');
  await page.locator('#statsRangeModal .btn-secondary').click();
  await expect(page.locator('#statsRangeModal')).toBeHidden();
  await expect(page.locator('#statsGlobalPeriod')).not.toHaveValue('custom');

  // Dans l'éditeur : le graphique adopte sa propre plage.
  await cardAction(page, snap.cards[0].id, 'edit');
  await page.locator('#statsEdPeriod').selectOption('custom');
  await expect(page.locator('#statsRangeModal')).toBeVisible();
  await page.locator('#statsRangeFrom').fill('2023-03-01');
  await page.locator('#statsRangeTo').fill('2023-03-31');
  await page.locator('#statsRangeForm button[type="submit"]').click();
  await expect(page.locator('#statsRangeModal')).toBeHidden();
  await expect.poll(async () => (await snapshot(page)).editor?.spec?.periods?.[0]?.kind).toBe('range');
  snap = await snapshot(page);
  expect(snap.editor.spec.periods[0]).toMatchObject({ from: '2023-03-01', to: '2023-03-31' });
  expect(errors).toEqual([]);
});

test('éditeur : parcours au clavier seul, le focus ne retombe jamais sur <body>', async ({ page, request }) => {
  // Recette finale du chantier UX (docs/notes/README_TODO_ux_editeur_graphique.md,
  // section 6) : ouverture à la souris (acceptée), puis tout au clavier —
  // mesure, regroupement, type aux flèches du radiogroup, comparaison ajoutée
  // puis retirée, enregistrement. La reconstruction des lignes « comparé à »
  // et « et dans » à chaque changement rendait le focus à <body> (constat C2
  // de l'audit) : vérifié après chaque étape.
  const { errors } = await openWithChart(page, request, { groupBy: 'month', view: { chart: 'bar' } });
  await cardAction(page, 'c0ffee', 'edit');
  const editor = page.locator('#statsEditorModal');
  await expect(editor).toBeVisible();
  // Fin de la transition : la prison à focus de Bootstrap focalise la modale.
  await expect(editor).toBeFocused();

  const notBody = async (step) => expect(
    await page.evaluate(() => document.activeElement?.tagName),
    `focus tombé sur <body> après « ${step} »`,
  ).not.toBe('BODY');

  // Mesure : « le nombre » → les jours distincts, aux flèches du menu fermé.
  expect(await tabUntilFocused(page, '#statsEdMeasure'), 'menu mesure atteint au clavier').toBe(true);
  let delta = await arrowDelta(page, 'statsEdMeasure', 'distinct:days');
  for (let i = 0; i < Math.abs(delta); i += 1) await page.keyboard.press(delta > 0 ? 'ArrowDown' : 'ArrowUp');
  await expect(page.locator('#statsEdMeasure')).toHaveValue('distinct:days');
  await notBody('changement de mesure');

  // Regroupement : « par type de cache ».
  expect(await tabUntilFocused(page, '#statsEdGroupBy'), 'menu regroupement atteint au clavier').toBe(true);
  delta = await arrowDelta(page, 'statsEdGroupBy', 'cache_type');
  for (let i = 0; i < Math.abs(delta); i += 1) await page.keyboard.press(delta > 0 ? 'ArrowDown' : 'ArrowUp');
  await expect(page.locator('#statsEdGroupBy')).toHaveValue('cache_type');
  await notBody('changement de regroupement');

  // Type : les flèches du radiogroup — des barres à l'anneau (courbe et aire,
  // indisponibles par type de cache, sont sautées). Le motif à tabindex
  // itinérant fait entrer Tab sur le type choisi.
  expect(await tabUntilFocused(page, '#statsEdChart [data-chart]'), 'radiogroup atteint au clavier').toBe(true);
  await expect(page.locator('#statsEdChart [data-chart="bar"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#statsEdChart')).toHaveAttribute('data-value', 'donut');
  await notBody('choix du type aux flèches');

  // Comparaison : le bouton de la phrase, atteint au clavier, validé à Entrée.
  expect(await tabUntilFocused(page, '#btnStatsEdAddCompare'), 'bouton « Comparer » atteint au clavier').toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#statsEdCompare0')).toBeVisible();
  await notBody('ajout d’une comparaison');

  // …puis retirée par son bouton ×, lui aussi atteint et validé au clavier —
  // le focus est rendu au bouton « Comparer » (stats_page_editor.js).
  expect(await tabUntilFocused(page, '[data-remove-compare="0"]'), 'bouton × atteint au clavier').toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#statsEdCompare0')).toHaveCount(0);
  await expect(page.locator('#btnStatsEdAddCompare')).toBeFocused();
  await notBody('retrait de la comparaison');

  // Enregistrer, toujours au clavier.
  expect(await tabUntilFocused(page, '#btnStatsEdSave'), 'bouton « Enregistrer » atteint au clavier').toBe(true);
  await page.keyboard.press('Enter');
  await expect(editor).toBeHidden();

  const edited = (await snapshot(page)).cards[0];
  expect(edited).toMatchObject({ chart: 'donut', groupBy: 'cache_type', measure: 'distinct:days' });
  expect(edited.periods).toHaveLength(1);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.[0]?.spec?.measure)
    .toEqual({ op: 'distinct', field: 'days' });
  expect(errors).toEqual([]);
});

test('éditeur : enregistrer ou annuler sans rien changer laisse dashboards.json identique', async ({ page, request }) => {
  // Recette finale, section 6 : à réglages égaux, l'écriture de l'éditeur est
  // identique au document d'avant — comparaison récursive (toEqual), aucune
  // clé nouvelle ni perdue.
  await openStats(page);
  await expect.poll(async () => (await savedDoc(request))?.dashboards?.[0]?.items?.length).toBe(8);
  const before = await savedDoc(request);
  const first = (await snapshot(page)).cards[0];

  // « Enregistrer » sans rien toucher : le document réécrit est identique.
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  const put = page.waitForResponse((r) => r.url().includes('/api/dashboards') && r.request().method() === 'PUT');
  await page.locator('#btnStatsEdSave').click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  await put;
  expect(await savedDoc(request)).toEqual(before);

  // « Annuler » sans rien toucher : fermeture directe, sans confirmation —
  // et rien n'est réécrit (le délai couvre une hypothétique sauvegarde
  // différée partie au mauvais moment).
  await cardAction(page, first.id, 'edit');
  await expect(page.locator('#statsEditorModal')).toBeVisible();
  await page.locator('#statsEditorModal [data-bs-dismiss="modal"]').last().click();
  await expect(page.locator('#statsEditorModal')).toBeHidden();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  await page.waitForTimeout(1200);
  expect(await savedDoc(request)).toEqual(before);
});
