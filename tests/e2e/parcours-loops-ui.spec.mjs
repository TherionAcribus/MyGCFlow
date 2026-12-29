// Page Parcours, présentation des boucles de parking dans la liste des
// étapes : en-tête résumé, filet de groupement, repli, menu « ⋯ » (mode,
// inversion, retrait d'association, lecture bornée) et boucle automatique.
import { expect, test } from './base-test.mjs';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  showStopsView,
  snapshot,
} from './parcours-helpers.mjs';

let parcours = null;

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  parcours = await createWeekend(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

async function routeParkingInputs(page) {
  await page.route('**/api/parcours/*/inputs', async (route) => {
    const body = await (await route.fetch()).json();
    // Nom long à dessein : il remplissait la ligne du nom, que le résumé
    // de la boucle tronquait en panneau étroit.
    body.parkings = [
      { code: 'GCPAR01', name: 'Parking du grand bois de la forêt enchantée', lat: 45.8990, lon: 6.1180 },
      { code: 'GCPAR02', name: 'Parking du grand bois de la forêt enchantée', lat: 45.8991, lon: 6.1181 },
    ];
    await route.fulfill({ json: body });
  });
}

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  return snapshot(page);
}

async function adjusted(page, revision) {
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  return snapshot(page);
}

const row = (page, key) => page.locator(`.parcours-stop[data-stop-key="${key}"]`);
const text = (page, key) => row(page, key).locator('.parcours-stop-text');
const bulk = (page) => page.locator('#parcoursStopsBulk');
const modal = (page) => page.locator('#parcoursLoopModal');

// Boucle explicite GCPAR01 + GCPAR02 sur la proposition fusionnée « Parking
// du lac ». Renvoie l'état après reconstruction, le lieu et sa clé d'étape.
async function createExplicitLoop(page) {
  await routeParkingInputs(page);
  let state = await openReady(page);
  await showStopsView(page);
  await text(page, 'GCPAR01').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await text(page, 'GCPAR02').click({ modifiers: ['Control'], position: { x: 12, y: 12 } });
  await bulk(page).locator('.parcours-bulk-loop').click();
  await expect(modal(page)).toBeVisible();
  const revision = state.adjustmentRevision;
  await modal(page).locator('#btnParcoursLoopSave').click();
  state = await adjusted(page, revision);
  const place = state.places.find((p) => p.category === 'parking');
  return { state, place, placeKey: `place:${place.id}` };
}

async function openLoopMenu(page, placeKey) {
  const head = row(page, placeKey);
  await head.hover();
  await head.locator('.parcours-loop-menu-toggle').click();
  // Ouvert, le menu est rattaché à <body> (hors des contextes
  // d'empilement de la liste) ; il est remis dans la ligne à la fermeture.
  const menu = page.locator('.parcours-loop-menu-popover').first();
  await expect(menu).toBeVisible();
  return menu;
}

test('en-tête « 2 caches », filet, pied de boucle et repli', async ({ page }) => {
  const errors = collectErrors(page);
  const { state, placeKey } = await createExplicitLoop(page);
  const head = row(page, placeKey);

  await expect(head).toHaveClass(/is-loop-head/);
  await expect(head).toHaveAttribute('data-loop-explicit', 'true');
  await expect(head.locator('.parcours-loop-count')).toHaveText('2 caches');
  await expect(head.locator('.parcours-loop-mode-icon')).toHaveClass(/ti-walk/);
  await expect(head.locator('.parcours-loop-summary')).toContainText('km');
  // Le résumé vit sur la ligne de détail, à la suite de l'identité du
  // parking ; la ligne du nom (troncature à toute sa largeur) ne le porte
  // plus — il ne tronque plus le nom en panneau étroit.
  await expect(head.locator('.small.text-muted > .parcours-loop-summary')).toBeVisible();
  await expect(head.locator('.small.text-muted > .parcours-loop-summary')).toContainText('2 caches');
  await expect(head.locator('.text-truncate .parcours-loop-summary')).toHaveCount(0);
  await expect(head.locator('.text-truncate')).toHaveText(/Parking du grand bois de la forêt enchantée/);
  await expect(page.locator('.is-loop-member')).toHaveCount(2);
  await expect(page.locator('.is-loop-return')).toHaveCount(1);
  await expect(page.locator(`.is-loop-return[data-loop-key="${placeKey}"]`)).toHaveClass(/is-loop-end/);
  // parking → GCPAR01, GCPAR01 → GCPAR02, GCPAR02 → retour.
  await expect(page.locator(`.is-loop-leg[data-loop-key="${placeKey}"]`)).toHaveCount(3);
  expect(state.days[0].keys).toContain(`${placeKey}:back`);

  // Compteur de journée : les étapes comptées seules (numérotées), comme
  // le résumé du parcours — 5 lignes (3 caches + parking + retour) pour
  // 3 étapes.
  await expect(page.locator('.parcours-day[data-date="2025-07-12"] .parcours-day-count')).toHaveText('3 étapes');

  await head.locator('.parcours-loop-toggle').click();
  await expect(head).toBeVisible();
  await expect(page.locator('.is-loop-member').first()).toBeHidden();
  await expect(page.locator('.is-loop-return')).toBeHidden();
  await expect(page.locator(`.is-loop-leg[data-loop-key="${placeKey}"]`).first()).toBeHidden();
  await expect(head.locator('.parcours-loop-toggle')).toHaveAttribute('aria-expanded', 'false');
  expect(errors).toEqual([]);
});

// Compteur de journée au plus inflationniste : une base posée pour toutes
// les journées ouvre et ferme chaque jour (deux passages dérivés), la
// boucle ajoute le parking et son retour — 7 lignes le samedi pour 3
// étapes comptées. Deux métriques, alignées sur le résumé de chaque vue :
// en vue normale les étapes comptées (numérotées), en vue filtrée les
// lignes affichées — une recherche qui ne montre que des lieux ou des
// bases compte ces lignes, et la somme des compteurs de journée égale le
// « k » du résumé « k étapes sur n ».
test('compteur de journée : étapes comptées en vue normale, lignes affichées en vue filtrée', async ({ page, request }) => {
  const errors = collectErrors(page);
  const response = await request.post(`/api/parcours/${parcours.id}/places`, {
    data: { kind: 'base', name: 'Hôtel du lac', lat: 45.905, lon: 6.125, category: 'lodging', date: null },
  });
  expect(response.status()).toBe(201);
  const { state, placeKey } = await createExplicitLoop(page);
  const base = state.places.find((p) => p.kind === 'base');
  expect(base).toBeTruthy();
  const dayCount = (date) => page.locator(`.parcours-day[data-date="${date}"] .parcours-day-count`);

  // La base sert le départ et le retour de chaque journée.
  expect(state.days[0].keys[0]).toBe(`place:${base.id}:2025-07-12:start`);
  expect(state.days[0].keys.at(-1)).toBe(`place:${base.id}:2025-07-12:end`);
  // 7 lignes (base ×2, 3 caches, parking, retour) pour 3 étapes comptées ;
  // 4 lignes le dimanche pour 2 étapes.
  await expect(page.locator('.parcours-day[data-date="2025-07-12"] .parcours-stop')).toHaveCount(7);
  await expect(dayCount('2025-07-12')).toHaveText('3 étapes');
  await expect(dayCount('2025-07-13')).toHaveText('2 étapes');

  // Vue filtrée : le compteur suit les lignes affichées, comme le résumé
  // « k étapes sur n ». « GCPAR0 » ne montre que des caches — lignes et
  // étapes comptées se confondent, les compteurs sont inchangés.
  const search = page.locator('#parcoursStopsSearch');
  await search.fill('GCPAR0');
  await expect(dayCount('2025-07-12')).toHaveText('3 étapes');
  await expect(dayCount('2025-07-13')).toHaveText('2 étapes');
  // « GCPAR01 » : une seule étape comptée visible, au singulier.
  await search.fill('GCPAR01');
  await expect(dayCount('2025-07-12')).toHaveText('1 étape');
  // « place » ne correspond qu'aux clés des lignes lieu et base : le
  // compteur les compte désormais — 4 lignes le samedi (base départ et
  // retour, parking de boucle et son retour), 2 le dimanche (base départ
  // et retour, sans parking ce jour-là).
  await search.fill('place');
  await expect(row(page, placeKey)).toBeVisible();
  await expect(dayCount('2025-07-12')).toHaveText('4 étapes');
  await expect(dayCount('2025-07-13')).toHaveText('2 étapes');
  // Cohérence interne de la vue filtrée : la somme des compteurs de
  // journée égale le « k » du résumé.
  const summaryText = await page.locator('#parcoursSummary').textContent();
  const matched = Number(summaryText.match(/^(\d+) étapes? sur /)?.[1]);
  const counters = await page.locator('.parcours-day-count').allTextContents();
  const sum = counters.reduce((total, label) => total + Number(label.match(/^(\d+) étape/)?.[1] || 0), 0);
  expect(sum).toBe(matched);
  await search.fill('');
  await expect(dayCount('2025-07-12')).toHaveText('3 étapes');
  expect(errors).toEqual([]);
});

test('menu : « Boucle à vélo » change le pictogramme et loop.mode', async ({ page }) => {
  const errors = collectErrors(page);
  const { state, place, placeKey } = await createExplicitLoop(page);
  expect(place.loop.mode).toBe('walk');

  const menu = await openLoopMenu(page, placeKey);
  // Un second clic sur le bouton referme le menu (l'icône dans le bouton ne
  // doit pas être prise pour un clic extérieur), puis il se rouvre.
  await row(page, placeKey).locator('.parcours-loop-menu-toggle').click();
  await expect(menu).toBeHidden();
  const reopened = await openLoopMenu(page, placeKey);
  await expect(reopened.locator('.parcours-loop-mode')).toHaveText(/Boucle à vélo/);
  const revision = state.adjustmentRevision;
  await reopened.locator('.parcours-loop-mode').click();
  const next = await adjusted(page, revision);
  expect(next.places.find((p) => p.id === place.id).loop.mode).toBe('bike');

  const head = row(page, placeKey);
  await expect(head).toHaveAttribute('data-loop-mode', 'bike');
  await expect(head.locator('.parcours-loop-mode-icon')).toHaveClass(/ti-bike/);
  expect(errors).toEqual([]);
});

test('menu : inversion du sens dans la liste et dans la reconstruction', async ({ page }) => {
  const errors = collectErrors(page);
  const { state, placeKey } = await createExplicitLoop(page);
  expect(state.days[0].keys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02', `${placeKey}:back`]);

  const menu = await openLoopMenu(page, placeKey);
  const revision = state.adjustmentRevision;
  await menu.locator('.parcours-loop-reverse').click();
  const next = await adjusted(page, revision);
  expect(next.days[0].keys).toEqual(['GCPAR03', placeKey, 'GCPAR02', 'GCPAR01', `${placeKey}:back`]);
  await expect.poll(async () => page.locator('.is-loop-member').evaluateAll(
    (nodes) => nodes.map((node) => node.dataset.stopKey),
  )).toEqual(['GCPAR02', 'GCPAR01']);
  expect(errors).toEqual([]);
});

test('menu : retrait de l’association, parking conservé et boucle automatique', async ({ page }) => {
  const errors = collectErrors(page);
  const { state, place, placeKey } = await createExplicitLoop(page);

  const menu = await openLoopMenu(page, placeKey);
  const revision = state.adjustmentRevision;
  await menu.locator('.parcours-loop-remove').click();
  const next = await adjusted(page, revision);
  const kept = next.places.find((p) => p.id === place.id);
  expect(kept).toBeTruthy();
  expect(kept.loop).toBeNull();
  expect(next.days[0].keys).toContain(placeKey);

  // Ici l'heuristique retrouve la même boucle : elle reste groupée, mais
  // n'est plus explicite et ne propose ni mode ni retrait d'association.
  const head = row(page, placeKey);
  await expect(head).toHaveAttribute('data-loop-explicit', 'false');
  const automaticMenu = await openLoopMenu(page, placeKey);
  await expect(automaticMenu.locator('.parcours-loop-play')).toHaveCount(1);
  await expect(automaticMenu.locator('.parcours-loop-edit')).toHaveCount(1);
  await expect(automaticMenu.locator('.parcours-loop-reverse')).toHaveCount(1);
  await expect(automaticMenu.locator('.parcours-loop-mode')).toHaveCount(0);
  await expect(automaticMenu.locator('.parcours-loop-remove')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('menu : lecture bornée à la boucle, du parking au départ du retour', async ({ page }) => {
  const errors = collectErrors(page);
  const { state, placeKey } = await createExplicitLoop(page);
  const keys = state.days[0].keys;
  const startQ = state.timeline.stopQ[keys.indexOf(placeKey)];

  const menu = await openLoopMenu(page, placeKey);
  // La lecture avance en temps réel : un relevé demandé après le clic arrive
  // plus ou moins tard, donc plus ou moins loin du départ. Le lancement étant
  // synchrone, la position est relevée dans le clic lui-même, par un écouteur
  // posé après celui de l'application (il passe donc juste après lui).
  const play = menu.locator('.parcours-loop-play');
  await play.evaluate((button) => {
    button.addEventListener('click', () => {
      window.__loopStart = window.getParcoursSnapshot();
    }, { once: true });
  });
  await play.click();
  let playing = await page.evaluate(() => window.__loopStart);
  expect(playing.playbackState).toBe('playing');
  // Un saut montre l'état à la fin du quantum visé : le parking est atteint.
  expect(playing.currentQ).toBe(Math.floor(startQ) + 1);
  expect(playing.pauseAtQ).toBeGreaterThan(startQ);
  const pauseAtQ = playing.pauseAtQ;

  await expect.poll(async () => (await snapshot(page)).playbackState, { timeout: 20_000 }).toBe('paused');
  playing = await snapshot(page);
  expect(playing.pauseAtQ).toBeNull();
  expect(playing.currentQ).toBeGreaterThanOrEqual(pauseAtQ);
  expect(playing.listPlaying).toBe(`${placeKey}:back`);
  expect(errors).toEqual([]);
});

test('boucle automatique héritée : groupée visuellement sans être explicite', async ({ page, request }) => {
  const errors = collectErrors(page);
  const response = await request.post(`/api/parcours/${parcours.id}/places`, {
    data: {
      kind: 'place', name: 'Parking spontané', lat: 45.8990, lon: 6.1180,
      date: '2025-07-12', category: 'parking',
    },
  });
  expect(response.status()).toBe(201);

  const state = await openReady(page);
  await showStopsView(page);
  const place = state.places.find((p) => p.category === 'parking');
  expect(place.loop).toBeNull();
  const placeKey = `place:${place.id}`;
  expect(state.days[0].keys).toContain(`${placeKey}:back`);

  const head = row(page, placeKey);
  await expect(head).toHaveClass(/is-loop-head/);
  await expect(head).toHaveAttribute('data-loop-explicit', 'false');
  expect(Number(await head.getAttribute('data-loop-count'))).toBeGreaterThan(0);
  await expect(head.locator('.parcours-loop-summary')).toContainText('cache');
  await expect(page.locator(`.is-loop-member[data-loop-key="${placeKey}"]`).first()).toBeVisible();
  await expect(page.locator(`.is-loop-return[data-loop-key="${placeKey}"]`)).toBeVisible();
  expect(errors).toEqual([]);
});

// Glisser-déposer : la reconstruction impose le bloc [parking, …membres]
// contigu. Une cache lâchée dans le bloc doit en devenir membre (sinon elle
// était repoussée après le dernier membre), et en sortir doit la retirer de
// la boucle (sinon elle y était ramenée) — un seul Annuler pour les deux.
test('glisser une cache dans une boucle l’y ajoute, l’en sortir l’en retire', async ({ page }) => {
  const errors = collectErrors(page);
  const { state, place, placeKey } = await createExplicitLoop(page);
  expect(state.days[0].keys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02', `${placeKey}:back`]);
  const grip = (key) => row(page, key).locator('.parcours-stop-grip');
  const drag = async (key, target) => {
    await row(page, key).hover();
    await grip(key).dragTo(row(page, target), { targetPosition: { x: 20, y: 2 } });
  };
  const loopKeys = async () => (await snapshot(page)).places.find((p) => p.id === place.id).loop?.keys || [];
  const dayKeys = async () => (await snapshot(page)).days[0].keys;

  // Au-dessus de GCPAR02 : entre les deux membres.
  await drag('GCPAR03', 'GCPAR02');
  await expect.poll(dayKeys).toEqual([placeKey, 'GCPAR01', 'GCPAR03', 'GCPAR02', `${placeKey}:back`]);
  await expect.poll(loopKeys).toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  await expect(row(page, placeKey).locator('.parcours-loop-count')).toHaveText('3 caches');
  await expect(row(page, 'GCPAR03')).toHaveClass(/is-loop-member/);

  // Au-dessus du parking d'ouverture : hors du bloc.
  await drag('GCPAR03', placeKey);
  await expect.poll(dayKeys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02', `${placeKey}:back`]);
  await expect.poll(loopKeys).toEqual(['GCPAR01', 'GCPAR02']);
  await expect(row(page, 'GCPAR03')).not.toHaveClass(/is-loop-member/);

  // Un Annuler rend l'ordre ET l'appartenance.
  await page.locator('#btnParcoursUndo').click();
  await expect.poll(dayKeys).toEqual([placeKey, 'GCPAR01', 'GCPAR03', 'GCPAR02', `${placeKey}:back`]);
  await expect.poll(loopKeys).toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);

  // Le serveur a bien enregistré la boucle (relue après rechargement).
  await openReady(page);
  await expect.poll(loopKeys).toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  expect(errors).toEqual([]);
});

// Flèches Monter/Descendre alignées sur le glisser-déposer : un cran
// franchit la frontière d'une boucle déclarée (entrée ou sortie), et le
// parking d'ouverture emmène tout son bloc.
test('flèches : entrer dans une boucle, en sortir, déplacer le bloc par son parking', async ({ page }) => {
  const errors = collectErrors(page);
  const { state, place, placeKey } = await createExplicitLoop(page);
  const back = `${placeKey}:back`;
  expect(state.days[0].keys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02', back]);
  // La sélection qui a créé la boucle ferait bouger les deux membres
  // ensemble : Échap dans la liste la vide.
  await text(page, 'GCPAR01').focus();
  await page.keyboard.press('Escape');
  await expect(bulk(page)).toBeHidden();
  const loopKeys = async () => (await snapshot(page)).places.find((p) => p.id === place.id).loop?.keys || [];
  const dayKeys = async () => (await snapshot(page)).days[0].keys;
  const arrow = async (key, direction) => {
    await row(page, key).hover();
    const button = row(page, key).locator(`.parcours-stop-${direction}`);
    await expect(button).toBeEnabled();
    await button.click();
  };

  // Juste au-dessus du parking, ↓ : première membre.
  await arrow('GCPAR03', 'down');
  await expect.poll(dayKeys).toEqual([placeKey, 'GCPAR03', 'GCPAR01', 'GCPAR02', back]);
  await expect.poll(loopKeys).toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);

  // Première membre, ↑ : sort au-dessus du parking.
  await arrow('GCPAR03', 'up');
  await expect.poll(dayKeys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02', back]);
  await expect.poll(loopKeys).toEqual(['GCPAR01', 'GCPAR02']);

  // Dernière membre (et dernière étape de la journée), ↓ : sort sous le
  // bloc — le bouton n'est plus grisé.
  await arrow('GCPAR02', 'down');
  await expect.poll(dayKeys).toEqual(['GCPAR03', placeKey, 'GCPAR01', back, 'GCPAR02']);
  await expect.poll(loopKeys).toEqual(['GCPAR01']);

  // Juste sous le bloc, ↑ : redevient dernière membre.
  await arrow('GCPAR02', 'up');
  await expect.poll(dayKeys).toEqual(['GCPAR03', placeKey, 'GCPAR01', 'GCPAR02', back]);
  await expect.poll(loopKeys).toEqual(['GCPAR01', 'GCPAR02']);

  // Parking d'ouverture, ↑ : le bloc entier passe au-dessus de GCPAR03.
  await arrow(placeKey, 'up');
  await expect.poll(dayKeys).toEqual([placeKey, 'GCPAR01', 'GCPAR02', back, 'GCPAR03']);
  await expect.poll(loopKeys).toEqual(['GCPAR01', 'GCPAR02']);
  expect(errors).toEqual([]);
});

// Boucle automatique (parking posé, aucune association) : l'heuristique
// des distances décidait seule de sa composition — une cache lâchée entre
// le parking et son retour en ressortait. Le geste la fige en boucle
// déclarée. Le retour au parking reçoit aussi le dépôt : sa moitié haute
// est dans la boucle, sa moitié basse après (avant, la cache partait en
// fin de journée).
async function openAutomaticLoop(page, request) {
  const response = await request.post(`/api/parcours/${parcours.id}/places`, {
    data: {
      kind: 'place', name: 'Parking spontané', lat: 45.8990, lon: 6.1180,
      date: '2025-07-12', category: 'parking',
    },
  });
  expect(response.status()).toBe(201);
  const state = await openReady(page);
  await showStopsView(page);
  const place = state.places.find((p) => p.category === 'parking');
  expect(place.loop).toBeNull();
  const placeKey = `place:${place.id}`;
  const keys = state.days[0].keys;
  const back = `${placeKey}:back`;
  const members = keys.slice(keys.indexOf(placeKey) + 1, keys.indexOf(back));
  expect(members.length).toBeGreaterThan(0);
  expect(members).not.toContain('GCPAR03');
  return { state, place, placeKey, back, members };
}

test('boucle automatique : déposer sur le retour y fait entrer la cache, sous le retour l’en sort', async ({ page, request }) => {
  const errors = collectErrors(page);
  const { place, placeKey, back, members } = await openAutomaticLoop(page, request);
  const loopOf = async () => (await snapshot(page)).places.find((p) => p.id === place.id).loop;
  const dayKeys = async () => (await snapshot(page)).days[0].keys;
  const dropOnReturn = async (y) => {
    await row(page, 'GCPAR03').hover();
    const box = await row(page, back).boundingBox();
    await row(page, 'GCPAR03').locator('.parcours-stop-grip')
      .dragTo(row(page, back), { targetPosition: { x: 20, y: y === 'top' ? 2 : box.height - 2 } });
  };

  // Moitié haute du retour : dernière membre, la boucle devient déclarée.
  await dropOnReturn('top');
  await expect.poll(async () => (await loopOf())?.keys).toEqual([...members, 'GCPAR03']);
  const inside = await dayKeys();
  expect(inside.indexOf('GCPAR03')).toBe(inside.indexOf(back) - 1);
  await expect(row(page, placeKey)).toHaveAttribute('data-loop-explicit', 'true');
  await expect(row(page, 'GCPAR03')).toHaveClass(/is-loop-member/);

  // Moitié basse du retour : juste après la boucle, hors d'elle.
  await dropOnReturn('bottom');
  await expect.poll(async () => (await loopOf())?.keys).toEqual(members);
  const outside = await dayKeys();
  expect(outside.indexOf('GCPAR03')).toBe(outside.indexOf(back) + 1);
  await expect(row(page, 'GCPAR03')).not.toHaveClass(/is-loop-member/);

  // Annuler deux fois : la boucle redevient automatique.
  await page.locator('#btnParcoursUndo').click();
  await expect.poll(async () => (await loopOf())?.keys).toEqual([...members, 'GCPAR03']);
  await page.locator('#btnParcoursUndo').click();
  await expect.poll(loopOf).toBeNull();
  expect(errors).toEqual([]);
});

test('boucle automatique : les flèches la font entrer et sortir comme une déclarée', async ({ page, request }) => {
  const errors = collectErrors(page);
  const { state, place, placeKey, back, members } = await openAutomaticLoop(page, request);
  const loopOf = async () => (await snapshot(page)).places.find((p) => p.id === place.id).loop;
  const dayKeys = async () => (await snapshot(page)).days[0].keys;
  const arrow = async (key, direction) => {
    await row(page, key).hover();
    const button = row(page, key).locator(`.parcours-stop-${direction}`);
    await expect(button).toBeEnabled();
    await button.click();
  };
  const keys = state.days[0].keys;
  // GCPAR03 juste au-dessus du parking dans la fixture.
  expect(keys.indexOf('GCPAR03')).toBe(keys.indexOf(placeKey) - 1);

  await arrow('GCPAR03', 'down');
  await expect.poll(async () => (await loopOf())?.keys).toEqual([...members, 'GCPAR03']);
  await expect.poll(async () => (await dayKeys()).indexOf('GCPAR03')).toBe(keys.indexOf(placeKey));
  await expect(row(page, placeKey)).toHaveAttribute('data-loop-explicit', 'true');

  await arrow('GCPAR03', 'up');
  await expect.poll(async () => (await loopOf())?.keys).toEqual(members);
  await expect.poll(dayKeys).toEqual(keys);
  expect(back).toBeTruthy();
  expect(errors).toEqual([]);
});
