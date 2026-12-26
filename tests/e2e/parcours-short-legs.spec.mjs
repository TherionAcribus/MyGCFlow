// Page Parcours, option « Masquer les trajets courts » du menu « ⋯ » de la
// barre d'outils des étapes : sur un power trail, les lignes de trajet
// routine (moins de 0,5 km dans le mode doux du parcours, rien de
// particulier) sont masquées — elles restent dans le DOM, attribut hidden —
// tandis que les exceptions (mode imposé, mode inhabituel, trajet plus
// long) restent visibles. L'option est persistée en localStorage
// (« parcoursHideShortLegs », globale, désactivée par défaut) et survit au
// rechargement de la page.
//
// Fixture my-finds-powertrail.gpx : six caches en ligne vers l'est, les
// cinq premières à ~250 m l'une de l'autre (trajets courts à pied), la
// sixième à ~830 m (trajet long) — une seule journée, logs dans l'ordre du
// passage.
//
// localStorage : chaque test Playwright vit dans un contexte navigateur
// neuf, l'option activée ici ne fuit donc pas dans les autres specs ; la
// clé est malgré tout retirée en fin de test par hygiène.
import { expect, test } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  openStopsMenu,
  snapshot,
} from './parcours-helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds-powertrail.gpx');

let parcoursId = null;

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request, {
    file: FIXTURE,
    finds: { first: '2025-07-12', last: '2025-07-12' },
  });
  const response = await request.post('/api/parcours',
    { data: { name: 'Power trail', date_start: '2025-07-12', date_end: '2025-07-12' } });
  expect(response.status()).toBe(201);
  parcoursId = (await response.json()).parcours.id;
});

test.afterEach(async ({ page, request }) => {
  // Hygiène : le contexte meurt avec le test, mais la clé ne doit jamais
  // compter dans un état partagé.
  await page.evaluate(() => localStorage.removeItem('parcoursHideShortLegs')).catch(() => {});
  await cleanUp(request);
});

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
}

const leg = (page, from, to) => page.locator(`.parcours-leg[data-leg-key="${from}>${to}"]`);

test('« Masquer les trajets courts » : trajets routine masqués, exceptions visibles, persistance au rechargement', async ({ page, request }) => {
  const errors = collectErrors(page);

  // Exceptions posées avant l'ouverture : mode imposé « à pied » (le mode
  // doux lui-même — seul l'ajustement garde la ligne visible) sur le
  // premier trajet, mode imposé « en voiture » (mode inhabituel sur un
  // parcours à pied) sur le deuxième.
  const forced = await request.patch(`/api/parcours/${parcoursId}/overrides`, {
    data: {
      overrides: [
        { key: 'leg:GCPT01>GCPT02', legMode: 'walk' },
        { key: 'leg:GCPT02>GCPT03', legMode: 'car' },
      ],
    },
  });
  expect(forced.ok()).toBeTruthy();

  await openReady(page);
  const state = await snapshot(page);
  expect(state.days[0].keys).toEqual(['GCPT01', 'GCPT02', 'GCPT03', 'GCPT04', 'GCPT05', 'GCPT06']);

  // Cinq lignes de trajet, toutes visibles tant que l'option est inactive
  // (désactivée par défaut) : trois courtes routine, deux à mode imposé.
  await expect(page.locator('.parcours-leg')).toHaveCount(5);
  await expect(page.locator('.parcours-leg[hidden]')).toHaveCount(0);
  await expect(leg(page, 'GCPT03', 'GCPT04')).toHaveAttribute('data-mode', 'walk');
  await expect(leg(page, 'GCPT04', 'GCPT05')).toHaveAttribute('data-mode', 'walk');
  await expect(leg(page, 'GCPT05', 'GCPT06')).toHaveAttribute('data-mode', 'walk');
  await expect(leg(page, 'GCPT01', 'GCPT02')).toHaveAttribute('data-forced', 'walk');
  await expect(leg(page, 'GCPT02', 'GCPT03')).toHaveAttribute('data-forced', 'car');
  // Sanctuarisation du scénario : les trois trajets routine font moins de
  // 0,5 km affichés, le dernier est plus long.
  await expect(leg(page, 'GCPT03', 'GCPT04')).toContainText('0,2 km');
  await expect(leg(page, 'GCPT05', 'GCPT06')).toContainText('0,8 km');
  expect(await page.evaluate(() => localStorage.getItem('parcoursHideShortLegs'))).toBeNull();
  if (process.env.VISUAL_OUT) await page.locator('#parcoursAreaStops').screenshot({ path: `${process.env.VISUAL_OUT}/parcours-short-legs-avant.png` });

  // Activation depuis le menu « ⋯ » : l'item reflète l'état (aria-pressed).
  await openStopsMenu(page);
  await expect(page.locator('#btnParcoursHideShortLegs')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#btnParcoursHideShortLegs').click();
  await expect(page.locator('#btnParcoursHideShortLegs')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('parcoursHideShortLegs'))).toBe('1');

  // Les lignes restent dans le DOM (mêmes dataset), simplement masquées.
  await expect(page.locator('.parcours-leg')).toHaveCount(5);
  if (process.env.VISUAL_OUT) await page.locator('#parcoursAreaStops').screenshot({ path: `${process.env.VISUAL_OUT}/parcours-short-legs-apres.png` });
  // Masquées : les deux trajets courts routine sans rien de particulier.
  await expect(leg(page, 'GCPT03', 'GCPT04')).toBeHidden();
  await expect(leg(page, 'GCPT04', 'GCPT05')).toBeHidden();
  await expect(page.locator('.parcours-leg[hidden]')).toHaveCount(2);
  // Visibles : le mode imposé au mode doux, le mode inhabituel imposé et
  // le trajet de plus de 0,5 km.
  await expect(leg(page, 'GCPT01', 'GCPT02')).toBeVisible();
  await expect(leg(page, 'GCPT02', 'GCPT03')).toBeVisible();
  await expect(leg(page, 'GCPT05', 'GCPT06')).toBeVisible();

  // Rechargement : l'option persistée s'applique dès le premier rendu.
  await openReady(page);
  await expect(page.locator('.parcours-leg[hidden]')).toHaveCount(2);
  await expect(leg(page, 'GCPT03', 'GCPT04')).toBeHidden();
  await expect(leg(page, 'GCPT02', 'GCPT03')).toBeVisible();
  await openStopsMenu(page);
  await expect(page.locator('#btnParcoursHideShortLegs')).toHaveAttribute('aria-pressed', 'true');
  if (process.env.VISUAL_OUT) await page.locator('#btnParcoursMore + .dropdown-menu').screenshot({ path: `${process.env.VISUAL_OUT}/parcours-short-legs-menu.png` });

  // Désactivation : toutes les lignes reviennent.
  await page.locator('#btnParcoursHideShortLegs').click();
  await expect(page.locator('.parcours-leg[hidden]')).toHaveCount(0);
  await expect(leg(page, 'GCPT03', 'GCPT04')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('parcoursHideShortLegs'))).toBe('0');
  expect(errors).toEqual([]);
});
