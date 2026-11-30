// Éditeur de graphique de la page Statistiques : choix du type dans le
// sélecteur visuel (boutons, lot 2 du chantier UX — avant, un menu
// déroulant). Un type grisé (aria-disabled) ne répond pas au clic : le
// test qui veut un type doit d'abord poser le regroupement qui le permet.

// Choisit un type de graphique dans l'éditeur ouvert (« bar », « line »…).
export async function pickChart(page, chart) {
  await page.locator(`#statsEdChart [data-chart="${chart}"]`).click();
}

// Ouvre une section <details> de la colonne gauche de l'éditeur
// (« statsEdValuesSection », « statsEdOptions », « statsEdCardSection »…),
// seulement si elle est fermée : cliquer le summary d'une section déjà
// ouverte la refermerait, et un contrôle d'une section fermée est invisible
// pour Playwright. Sans effet sur une section masquée (aucune rangée n'y
// est visible : elle est retirée entièrement, syncEditorForm).
export async function openEdSection(page, id) {
  // La modale s'ouvre en fondu : sans cette attente, le isVisible() ponctuel
  // ci-dessous tombe pendant la transition et le helper retournerait sans
  // rien ouvrir (les assertions Playwright, elles, retentent — le test
  // attendrait alors indéfiniment une rangée invisible).
  await page.locator('#statsEditorModal').waitFor({ state: 'visible' });
  const section = page.locator(`#${id}`);
  if (!(await section.isVisible())) return;
  if (await section.evaluate((el) => el.open)) return;
  await section.locator('summary').first().click();
}

// Tab en boucle jusqu'à ce que le sélecteur soit focalisé (la prison à focus
// de Bootstrap fait tourner dans la modale, on y arrive toujours). Vrai si
// atteint — faux, le test en cours doit échouer explicitement.
export async function tabUntilFocused(page, selector, max = 80) {
  for (let i = 0; i < max; i += 1) {
    if (await page.evaluate((sel) => document.activeElement?.matches(sel), selector)) return true;
    await page.keyboard.press('Tab');
  }
  return false;
}

// Nombre de flèches nécessaires pour passer un select de sa valeur courante
// à la valeur cible, en ne comptant que les entrées actives : aux flèches,
// un select fermé focalisé change de valeur à chaque pression (et ne choisit
// jamais une entrée grisée). Sens : positif = ArrowDown, négatif = ArrowUp.
export async function arrowDelta(page, id, target) {
  return page.evaluate(({ selectId, value }) => {
    const select = document.getElementById(selectId);
    const values = [...select.options].filter((o) => !o.disabled).map((o) => o.value);
    return values.indexOf(value) - values.indexOf(select.value);
  }, { selectId: id, value: target });
}
