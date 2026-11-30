// Éditeur de graphique de la page Statistiques : choix du type dans le
// sélecteur visuel (boutons, lot 2 du chantier UX — avant, un menu
// déroulant). Un type grisé (aria-disabled) ne répond pas au clic : le
// test qui veut un type doit d'abord poser le regroupement qui le permet.

// Choisit un type de graphique dans l'éditeur ouvert (« bar », « line »…).
export async function pickChart(page, chart) {
  await page.locator(`#statsEdChart [data-chart="${chart}"]`).click();
}
