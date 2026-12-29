// Page Parcours, lot 3 : ajustements manuels des étapes (ordre, heure
// épinglée, journée, exclusion) et lieux posés sur la carte
// (MyGCFlow_Plan_Parcours.md, docs/parcours.md). Fixture et nettoyage :
// parcours-helpers.mjs — journée 1 : GCPAR03, GCPAR01, GCPAR02 ; journée 2 :
// GCPAR04, GCPAR05.
import { readFileSync } from 'node:fs';
import { expect, test } from './base-test.mjs';
import {
  cleanUp,
  clearLogs,
  clickAdd,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  openStopsMenu,
  snapshot,
  openFromList,
} from './parcours-helpers.mjs';

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  await createWeekend(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
}

const row = (page, key) => page.locator(`.parcours-stop[data-stop-key="${key}"]`);
// Le glisser-déposer part de la poignée de la ligne (Pointer Events).
const grip = (page, key) => row(page, key).locator('.parcours-stop-grip');

// Les actions d'une ligne sont superposées, sans pointer-events au repos :
// le hit-test de Playwright échouerait avant même que la souris ne les
// survole — comme un utilisateur, survoler la ligne avant de les cliquer.
async function clickAction(page, key, selector) {
  await row(page, key).hover();
  await row(page, key).locator(selector).click();
}

async function dragStop(page, key, target, options) {
  // Survol de la ligne plutôt que de la poignée : le hit-test de la poignée
  // échouerait (le texte intercepte tant que les actions sont masquées),
  // celui de la ligne passe — le texte est son propre descendant.
  await row(page, key).hover();
  await grip(page, key).dragTo(target, options);
}

// Gestes tactiles synthétiques sur le texte d'une étape. Les Pointer Events
// ne déclenchent pas de click à eux seuls : touchEnd le rejoue explicitement,
// ce qui met aussi à l'épreuve la suppression du click fantôme des appuis longs.
async function touchStart(page, key) {
  await row(page, key).scrollIntoViewIfNeeded();
  await page.evaluate((stopKey) => {
    const target = document.querySelector(`.parcours-stop[data-stop-key="${stopKey}"] .parcours-stop-text`);
    const rect = target.getBoundingClientRect();
    window.__parcoursTouch = { x: rect.x + Math.min(30, rect.width / 2), y: rect.y + rect.height / 2, pointerId: 9 };
    target.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, isPrimary: true,
      pointerId: 9, pointerType: 'touch', clientX: window.__parcoursTouch.x, clientY: window.__parcoursTouch.y,
    }));
  }, key);
}

async function touchMove(page, key, dx, dy) {
  await page.evaluate(({ stopKey, dx: moveX, dy: moveY }) => {
    const target = document.querySelector(`.parcours-stop[data-stop-key="${stopKey}"] .parcours-stop-text`);
    const point = window.__parcoursTouch;
    target?.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, cancelable: true, isPrimary: true,
      pointerId: point.pointerId, pointerType: 'touch', clientX: point.x + moveX, clientY: point.y + moveY,
    }));
  }, { stopKey: key, dx, dy });
}

async function touchEnd(page, key, { click = true } = {}) {
  await page.evaluate(({ stopKey, click: withClick }) => {
    const target = document.querySelector(`.parcours-stop[data-stop-key="${stopKey}"] .parcours-stop-text`);
    const point = window.__parcoursTouch;
    target?.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, cancelable: true, isPrimary: true,
      pointerId: point.pointerId, pointerType: 'touch', clientX: point.x, clientY: point.y,
    }));
    if (withClick) target?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }, { stopKey: key, click });
}

// Android peut annuler le pointeur après son contextmenu natif, sans
// pointerup : le click est rejoué ici exprès pour vérifier qu'un click de
// compatibilité malgré tout émis resterait étouffé.
async function touchCancel(page, key) {
  await page.evaluate((stopKey) => {
    const target = document.querySelector(`.parcours-stop[data-stop-key="${stopKey}"] .parcours-stop-text`);
    const point = window.__parcoursTouch;
    target?.dispatchEvent(new PointerEvent('pointercancel', {
      bubbles: true, cancelable: true, isPrimary: true,
      pointerId: point.pointerId, pointerType: 'touch', clientX: point.x, clientY: point.y,
    }));
    target?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }, key);
}

async function touchTap(page, key) {
  await touchStart(page, key);
  await page.waitForTimeout(80);
  await touchEnd(page, key);
}

// Événement natif qu'Android envoie vers le seuil de l'appui long, parfois
// juste avant le minuteur puis un pointercancel : la ligne doit le traiter
// comme la reconnaissance du geste, et toujours empêcher le menu.
async function touchContextMenu(page, key) {
  return page.evaluate((stopKey) => {
    const target = document.querySelector(`.parcours-stop[data-stop-key="${stopKey}"] .parcours-stop-text`);
    const event = new PointerEvent('contextmenu', {
      bubbles: true, cancelable: true, pointerId: 9, pointerType: 'touch',
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }, key);
}

// Attend la reconstruction qui suit un ajustement enregistré.
async function adjusted(page, revision) {
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  return snapshot(page);
}

test('ordre manuel : flèches, glisser-déposer, persistance, retour à l’ordre automatique', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);

  await clickAction(page, 'GCPAR03', '.parcours-stop-down');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR03', 'GCPAR02']);
  expect(state.days[0].manual).toBe(true);
  expect(state.days[0].reasons).toEqual(['manual', 'manual', 'manual']);
  await expect(page.locator('.parcours-day-manual')).toHaveCount(1);
  // Le plan et la chronologie suivent : la n° 1 est désormais GCPAR01.
  await expect(row(page, 'GCPAR01').locator('.parcours-stop-index')).toHaveText('1');

  // Glisser GCPAR02 au-dessus de GCPAR01.
  await dragStop(page, 'GCPAR02', row(page, 'GCPAR01'), { targetPosition: { x: 20, y: 2 } });
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR02', 'GCPAR01', 'GCPAR03']);

  // Enregistré : rechargement, même ordre.
  await openReady(page);
  expect((await snapshot(page)).days[0].keys).toEqual(['GCPAR02', 'GCPAR01', 'GCPAR03']);

  state = await snapshot(page);
  await page.locator('.parcours-day-auto').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect(state.days[0].manual).toBe(false);
  expect(state.overrides).toEqual([]);
  expect(errors).toEqual([]);
});

test('glisser-déposer une étape vers la journée suivante', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  expect(state.days).toHaveLength(2);

  // GCPAR03 lâchée au-dessus de GCPAR04 : elle ouvre le dimanche.
  await dragStop(page, 'GCPAR03', row(page, 'GCPAR04'), { targetPosition: { x: 20, y: 2 } });
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR02']);
  expect(state.days[1].keys).toEqual(['GCPAR03', 'GCPAR04', 'GCPAR05']);
  expect(state.days[1].manual).toBe(true);
  expect(state.overrides.find((o) => o.key === 'GCPAR03')?.day).toBe('2025-07-13');

  // Enregistré : rechargement, même répartition.
  await openReady(page);
  expect((await snapshot(page)).days.map((d) => d.keys))
    .toEqual([['GCPAR01', 'GCPAR02'], ['GCPAR03', 'GCPAR04', 'GCPAR05']]);
  expect(errors).toEqual([]);
});

test('réordonnancement au tactile : Pointer Events de type touch', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);

  // Le drag & drop HTML5 n'existe pas au tactile : la poignée capture les
  // Pointer Events (souris, doigt, stylet) dans un seul chemin de code.
  // elementFromPoint n'a de réponse qu'à l'écran : la ligne visée doit être
  // dans le viewport.
  await row(page, 'GCPAR01').scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const grip = document.querySelector('.parcours-stop[data-stop-key="GCPAR02"] .parcours-stop-grip');
    const target = document.querySelector('.parcours-stop[data-stop-key="GCPAR01"]');
    const g = grip.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    const fire = (type, x, y) => grip.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, isPrimary: true,
      pointerId: 7, pointerType: 'touch', clientX: x, clientY: y,
    }));
    fire('pointerdown', g.x + g.width / 2, g.y + g.height / 2);
    fire('pointermove', r.x + 20, r.y + 2);
    fire('pointerup', r.x + 20, r.y + 2);
  });
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR02', 'GCPAR01']);
  expect(errors).toEqual([]);
});

test('raccourcis clavier des étapes : déplacement, sélection multiple, exclusion et champs', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  const text = (key) => row(page, key).locator('.parcours-stop-text');
  // Les infobulles des gestes annoncent leurs raccourcis.
  await expect(row(page, 'GCPAR03').locator('.parcours-stop-up')).toHaveAttribute('title', 'Monter (Ctrl+↑)');
  await expect(row(page, 'GCPAR03').locator('.parcours-stop-down')).toHaveAttribute('title', 'Descendre (Ctrl+↓)');

  // Ctrl+flèches sur la ligne focus : même déplacement que les boutons.
  await text('GCPAR03').focus();
  await page.keyboard.press('Control+ArrowDown');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR03', 'GCPAR02']);
  await text('GCPAR03').focus();
  await page.keyboard.press('Control+ArrowUp');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);

  // La ligne focus fait partie d'une sélection multiple : tout le groupe
  // monte puis redescend, comme avec les flèches de sa ligne.
  await text('GCPAR01').click({ modifiers: ['Control'] });
  await text('GCPAR02').click({ modifiers: ['Control'] });
  await expect(row(page, 'GCPAR02').locator('.parcours-stop-up'))
    .toHaveAttribute('title', 'Monter les étapes sélectionnées (Ctrl+↑)');
  await expect(row(page, 'GCPAR02').locator('.parcours-stop-down'))
    .toHaveAttribute('title', 'Descendre les étapes sélectionnées (Ctrl+↓)');
  await text('GCPAR02').focus();
  await page.keyboard.press('Control+ArrowUp');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  expect(state.selection).toEqual(['GCPAR01', 'GCPAR02']);
  await text('GCPAR02').focus();
  await page.keyboard.press('Control+ArrowDown');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);

  // Suppr exclut la seule étape focus ; Ctrl+Z la réintègre.
  await page.keyboard.press('Escape');
  expect((await snapshot(page)).selection).toEqual([]);
  await text('GCPAR02').focus();
  await page.keyboard.press('Delete');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].excluded).toEqual(['GCPAR02']);
  await page.keyboard.press('Control+Z');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect(state.days[0].excluded).toEqual([]);

  // Dans un champ du panneau ouvert, les mêmes touches restent au champ :
  // Retour arrière édite le texte, aucune touche ne déplace ni n'exclut.
  await text('GCPAR01').click();
  expect((await snapshot(page)).editKey).toBe('GCPAR01');
  await expect(page.locator('.parcours-stop-edit[data-edit-key="GCPAR01"] .parcours-edit-exclude'))
    .toHaveAttribute('title', 'Exclure du parcours (Suppr)');
  const visit = page.locator('.parcours-stop-edit[data-edit-key="GCPAR01"] .parcours-edit-visit');
  await visit.fill('12');
  await visit.press('Backspace');
  await expect(visit).toHaveValue('1');
  const before = (await snapshot(page)).days[0].keys;
  await visit.press('Control+ArrowDown');
  await visit.press('Delete');
  await page.waitForTimeout(250);
  state = await snapshot(page);
  expect(state.days[0].keys).toEqual(before);
  expect(state.days[0].excluded).toEqual([]);
  expect(state.editKey).toBe('GCPAR01');

  // Vue filtrée : les flèches y sont inopérantes comme les boutons.
  await page.locator('#parcoursStopsSearch').fill('GCPAR01');
  await expect(page.locator('.parcours-stop[data-selectable]')).toHaveCount(1);
  await text('GCPAR01').focus();
  await page.keyboard.press('Control+ArrowDown');
  await page.waitForTimeout(250);
  expect((await snapshot(page)).days[0].keys).toEqual(before);
  await page.locator('#parcoursStopsSearch').fill('');
  expect(errors).toEqual([]);
});

test('sélection tactile : appui long, taps en mode sélection, sortie et glissement annulé', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);

  // Les lignes refusent la sélection de texte qui parasiterait l'appui long.
  await expect(row(page, 'GCPAR03')).toHaveCSS('user-select', 'none');

  // Appui long au minuteur (iOS) : l'étape est sélectionnée, sans ouvrir son
  // panneau. Le click synthétique rejoué au relâcher vérifie que le click
  // fantôme est étouffé.
  await touchStart(page, 'GCPAR03');
  await page.waitForTimeout(650);
  await touchEnd(page, 'GCPAR03');
  await expect(row(page, 'GCPAR03')).toHaveClass(/is-selected/);
  expect((await snapshot(page)).selection).toEqual(['GCPAR03']);
  expect((await snapshot(page)).editKey).toBeNull();

  // Appui long reconnu par le contextmenu natif (Android) : il sélectionne
  // aussi l'étape, sans menu ni panneau — même quand il devance le minuteur.
  // Le pointercancel qui le suit ne rouvre pas non plus le panneau.
  await touchStart(page, 'GCPAR01');
  await page.waitForTimeout(100);
  expect(await touchContextMenu(page, 'GCPAR01')).toBe(true);
  await expect(row(page, 'GCPAR01')).toHaveClass(/is-selected/);
  await touchCancel(page, 'GCPAR01');
  expect((await snapshot(page)).selection).toEqual(['GCPAR03', 'GCPAR01']);
  expect((await snapshot(page)).editKey).toBeNull();

  // En mode sélection, un tap simple ajoute une autre étape sans ouvrir son
  // panneau ; la sélection est relevée dans l'ordre du parcours.
  await touchTap(page, 'GCPAR02');
  expect((await snapshot(page)).selection).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect((await snapshot(page)).editKey).toBeNull();
  await expect(row(page, 'GCPAR02')).toHaveClass(/is-selected/);

  // Sélection vidée par la barre : le mode sort avec elle et un appui court
  // redevient le clic normal — le panneau de l'étape s'ouvre.
  await page.locator('.parcours-bulk-clear').click();
  expect((await snapshot(page)).selection).toEqual([]);
  await touchTap(page, 'GCPAR02');
  expect((await snapshot(page)).selection).toEqual([]);
  expect((await snapshot(page)).editKey).toBe('GCPAR02');
  await row(page, 'GCPAR02').locator('.parcours-stop-text').click();
  expect((await snapshot(page)).editKey).toBeNull();

  // Un appui qui devient un glissement avant le seuil ne sélectionne rien
  // (le défilement garde le geste) ; sans click ensuite, rien ne s'ouvre.
  await touchStart(page, 'GCPAR04');
  await page.waitForTimeout(100);
  await touchMove(page, 'GCPAR04', 30, 0);
  await page.waitForTimeout(550);
  await touchEnd(page, 'GCPAR04', { click: false });
  expect((await snapshot(page)).selection).toEqual([]);
  expect((await snapshot(page)).editKey).toBeNull();
  await expect(row(page, 'GCPAR04')).not.toHaveClass(/is-selected/);
  expect(errors).toEqual([]);
});

test('journées repliables : chevron, tout plier, dépôt qui déplie', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const sat = page.locator('.parcours-day[data-date="2025-07-12"]');
  const sun = page.locator('.parcours-day[data-date="2025-07-13"]');
  // En-tête : majuscule au seul premier mot (le mois restait capitalisé).
  await expect(sat.locator('.parcours-day-title')).toHaveText('Samedi 12 juillet 2025');

  // Actions d'une étape : le conteneur superposé est effacé au repos (sans
  // pointer-events, pour ne pas piéger le clic du texte), montré au survol.
  const opacity = (locator) => locator.evaluate((node) => Number(getComputedStyle(node).opacity));
  const actions = row(page, 'GCPAR01').locator('.parcours-stop-actions');
  await page.mouse.move(0, 0);
  await expect.poll(() => opacity(actions)).toBe(0);
  await row(page, 'GCPAR01').hover();
  await expect.poll(() => opacity(actions)).toBeGreaterThan(0.5);

  // Chevron : la journée se replie, son nombre d'étapes reste lisible.
  await sat.locator('.parcours-day-toggle').click();
  await expect(sat.locator('.parcours-day-body')).toBeHidden();
  await expect(sat.locator('.parcours-day-count')).toContainText('3 étapes');
  await expect(sat.locator('.parcours-day-toggle')).toHaveAttribute('aria-expanded', 'false');
  await sat.locator('.parcours-day-toggle').click();
  await expect(sat.locator('.parcours-day-body')).toBeVisible();

  // Tout plier / tout déplier (dans le menu « ⋯ » de la barre d'outils).
  await openStopsMenu(page);
  await page.locator('#btnParcoursCollapseDays').click();
  await expect(sat.locator('.parcours-day-body')).toBeHidden();
  await expect(sun.locator('.parcours-day-body')).toBeHidden();
  await openStopsMenu(page);
  await expect(page.locator('#btnParcoursCollapseDays')).toContainText('Tout déplier');
  await page.locator('#btnParcoursCollapseDays').click();
  await expect(sun.locator('.parcours-day-body')).toBeVisible();

  // Déposer sur une journée repliée la déplie : le résultat reste visible.
  await sun.locator('.parcours-day-toggle').click();
  const before = (await snapshot(page)).adjustmentRevision;
  await dragStop(page, 'GCPAR03', sun);
  const state = await adjusted(page, before);
  expect(state.days[1].keys).toEqual(['GCPAR04', 'GCPAR05', 'GCPAR03']);
  await expect(sun.locator('.parcours-day-body')).toBeVisible();
  expect(errors).toEqual([]);
});

test('bilan de journée : plage horaire et durée, répartition par mode, visible journée repliée', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const state = await snapshot(page);
  const sat = page.locator('.parcours-day[data-date="2025-07-12"]');
  const bilan = sat.locator('.parcours-day-diagnostic');
  await expect(bilan).toBeVisible();

  // « HH:MM → HH:MM (durée) » en tête — la durée est « X h YY » au-delà
  // d'une heure, « n min » en deçà : la fixture n'en fixe pas la forme.
  const text = await bilan.textContent();
  const head = text.match(/^(\d{2}:\d{2}) → (\d{2}:\d{2}) \((?:(\d+) h (\d{2})|(\d+) min)\)/);
  expect(head, `plage horaire et durée en tête de « ${text} »`).toBeTruthy();
  const minutesOf = (hhmm) => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };
  // Le début est l'heure d'arrivée de la première étape, lue dans le relevé.
  expect(head[1]).toBe(state.days[0].times[0]);
  // Fin après début, et la durée affichée en est l'écart (à la minute
  // d'arrondi près — heures et durée sont arrondies indépendamment).
  const span = minutesOf(head[2]) - minutesOf(head[1]);
  expect(span).toBeGreaterThan(0);
  const duration = head[3] ? Number(head[3]) * 60 + Number(head[4]) : Number(head[5]);
  expect(Math.abs(duration - span)).toBeLessThanOrEqual(1);
  // La distance totale suit, porteuse du « km » de la ligne.
  expect(text).toContain('km');
  // La fixture n'a que des trajets à pied : un seul mode, pas de répartition.
  await expect(bilan.locator('.parcours-day-mode')).toHaveCount(0);

  // Un trajet imposé en voiture fait apparaître la répartition : deux
  // pictogrammes, libellés des modes en title (les km dépendent de la
  // géographie — on n'en teste pas les valeurs).
  const leg = page.locator('.parcours-leg[data-leg-key="GCPAR03>GCPAR01"]');
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-mode[data-mode="car"]').click();
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision)
    .toBeGreaterThan(state.adjustmentRevision);
  await expect(bilan.locator('.parcours-day-mode')).toHaveCount(2);
  const titles = await bilan.locator('.parcours-day-mode i').evaluateAll(
    (icons) => icons.map((icon) => icon.title));
  expect([...titles].sort()).toEqual(['en voiture', 'à pied'].sort());
  for (const label of titles) expect(label.length).toBeGreaterThan(0);

  // Journée repliée : la ligne de bilan reste visible et complète — c'est
  // alors la seule information de la journée.
  await sat.locator('.parcours-day-toggle').click();
  await expect(sat.locator('.parcours-day-body')).toBeHidden();
  await expect(bilan).toBeVisible();
  await expect(bilan).toContainText('→');
  await expect(bilan.locator('.parcours-day-mode')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('annuler / rétablir : boutons, Ctrl+Z, et remise à zéro annulable', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const undo = page.locator('#btnParcoursUndo');
  const redo = page.locator('#btnParcoursRedo');
  await expect(undo).toBeDisabled();

  // Un déplacement : le bouton Annuler s'active, l'annulation le défait.
  await clickAction(page, 'GCPAR03', '.parcours-stop-down');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR03', 'GCPAR02']);
  await expect(undo).toBeEnabled();

  await undo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect(state.overrides).toEqual([]);
  await expect(redo).toBeEnabled();

  await redo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR03', 'GCPAR02']);

  // Les raccourcis font la même chose que les boutons.
  await page.keyboard.press('Control+z');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  await page.keyboard.press('Control+Shift+z');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR03', 'GCPAR02']);

  // « Réinitialiser les ajustements » (menu « ⋯ ») est lui-même annulable.
  await openStopsMenu(page);
  await expect(page.locator('#btnParcoursResetAdjustments')).toContainText('Réinitialiser');
  await page.locator('#btnParcoursResetAdjustments').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.overrides).toEqual([]);
  await undo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR03', 'GCPAR02']);
  expect(errors).toEqual([]);
});

test('épingler une heure, changer de journée, exclure puis réintégrer', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  // Heure épinglée : exacte, sans « ≈ ».
  await row(page, 'GCPAR01').locator('.parcours-stop-text').click();
  const panel = page.locator('.parcours-stop-edit[data-edit-key="GCPAR01"]');
  await panel.locator('.parcours-edit-time').fill('14:05');
  await panel.locator('.parcours-edit-pin').click();
  state = await adjusted(page, state.adjustmentRevision);
  const day1 = state.days[0];
  expect(day1.times[day1.keys.indexOf('GCPAR01')]).toBe('14:05');
  expect(day1.reasons[day1.keys.indexOf('GCPAR01')]).toBe('pinned');
  await expect(row(page, 'GCPAR01').locator('.parcours-stop-time')).toHaveText('14:05');

  // Journée corrigée : GCPAR04 (loguée le 13) rejoint le 12.
  await row(page, 'GCPAR04').locator('.parcours-stop-text').click();
  await page.locator('.parcours-stop-edit[data-edit-key="GCPAR04"] .parcours-edit-day').selectOption('2025-07-12');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toContain('GCPAR04');
  expect(state.days[1].keys).toEqual(['GCPAR05']);
  await expect(row(page, 'GCPAR04')).toContainText('déplacée du');
  // Une seule étape le dimanche : compte au singulier.
  await expect(page.locator('.parcours-day[data-date="2025-07-13"] .parcours-day-count')).toHaveText('1 étape');

  // Exclusion : hors du parcours et de la chronologie, réintégrable.
  await row(page, 'GCPAR05').locator('.parcours-stop-text').click();
  await page.locator('.parcours-stop-edit[data-edit-key="GCPAR05"] .parcours-edit-exclude').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[1].keys).toEqual([]);
  expect(state.days[1].excluded).toEqual(['GCPAR05']);
  expect(state.timeline.stopQ).toHaveLength(4);
  await expect(page.locator('#parcoursSummary')).toContainText('4 étapes');
  // La synthèse du minutage (onglet Animation) suit la reconstruction.
  await expect(page.locator('#timingSummary')).toContainText(/^4 étapes · /);
  await row(page, 'GCPAR05').locator('.parcours-stop-restore').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[1].keys).toEqual(['GCPAR05']);

  // Tout annuler (confirmation) : l'ordre et les heures automatiques reviennent.
  await openStopsMenu(page);
  await page.locator('#btnParcoursResetAdjustments').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.overrides).toEqual([]);
  expect(state.days.map((d) => d.keys)).toEqual([['GCPAR03', 'GCPAR01', 'GCPAR02'], ['GCPAR04', 'GCPAR05']]);
  // Plus d'ajustement : l'item du menu « ⋯ » est masqué.
  await openStopsMenu(page);
  await expect(page.locator('#btnParcoursResetAdjustments')).toBeHidden();
  expect(errors).toEqual([]);
});

test('l’Entrée dans le champ Heure épingle l’heure', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  // Comme dans la bulle de la carte : valider le champ à l'Entrée épingle,
  // sans cliquer « Épingler ».
  await row(page, 'GCPAR01').locator('.parcours-stop-text').click();
  const panel = page.locator('.parcours-stop-edit[data-edit-key="GCPAR01"]');
  await panel.locator('.parcours-edit-time').fill('15:40');
  await panel.locator('.parcours-edit-time').press('Enter');
  state = await adjusted(page, state.adjustmentRevision);
  const day1 = state.days[0];
  expect(day1.times[day1.keys.indexOf('GCPAR01')]).toBe('15:40');
  expect(day1.reasons[day1.keys.indexOf('GCPAR01')]).toBe('pinned');
  await expect(row(page, 'GCPAR01').locator('.parcours-stop-time')).toHaveText('15:40');
  expect(errors).toEqual([]);
});

test('ajustement en vol : la réponse d’un autre parcours n’écrase pas celui ouvert', async ({ page, request }) => {
  const errors = collectErrors(page);
  // Deuxième parcours, une journée : il partage GCPAR01 avec le premier.
  const created = await request.post('/api/parcours',
    { data: { name: 'Journée', date_start: '2025-07-12', date_end: '2025-07-12' } });
  expect(created.status()).toBe(201);
  const b = (await created.json()).parcours;
  await openReady(page);
  const a = (await snapshot(page)).selectedId;
  const before = (await snapshot(page)).days[0];
  const gcpaTime = before.times[before.keys.indexOf('GCPAR01')];

  // L'écriture de l'heure épinglée est suspendue le temps de changer de parcours.
  const urls = [];
  let held = true;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/parcours/*/overrides', async (route) => {
    urls.push(route.request().url());
    if (held) await gate;
    await route.continue();
  });
  await row(page, 'GCPAR01').locator('.parcours-stop-text').click();
  const panel = page.locator('.parcours-stop-edit[data-edit-key="GCPAR01"]');
  await panel.locator('.parcours-edit-time').fill('14:05');
  await panel.locator('.parcours-edit-pin').click();
  await expect.poll(() => urls.length, { timeout: 15_000 }).toBe(1);
  expect(urls[0]).toContain(`/parcours/${a}/overrides`);

  await openFromList(page, b.id);
  await expect.poll(async () => (await snapshot(page)).selectedId).toBe(b.id);

  held = false;
  release();
  // L'écriture a abouti côté serveur, sur le premier parcours.
  await expect.poll(async () => (await request.get(`/api/parcours/${a}/inputs`)).json()
    .then((body) => body.overrides.length), { timeout: 30_000 }).toBe(1);
  // Le parcours ouvert n'a rien reçu : ni ajustement, ni heure de l'autre.
  const state = await snapshot(page);
  expect(state.overrides).toEqual([]);
  const day = state.days[0];
  expect(day.times[day.keys.indexOf('GCPAR01')]).toBe(gcpaTime);
  expect(day.reasons[day.keys.indexOf('GCPAR01')]).not.toBe('pinned');
  expect(errors).toEqual([]);
});

test('le focus clavier survit au déplacement d’une étape', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const down = row(page, 'GCPAR03').locator('.parcours-stop-down');
  await down.focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await snapshot(page)).days[0].keys)
    .toEqual(['GCPAR01', 'GCPAR03', 'GCPAR02']);
  // Le bouton « Descendre » de GCPAR03, re-rendu à sa nouvelle place, garde
  // le focus : un second appui descend encore.
  await expect(row(page, 'GCPAR03').locator('.parcours-stop-down')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await snapshot(page)).days[0].keys)
    .toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  expect(errors).toEqual([]);
});

test('clics rapides sur « descendre » : les deux déplacements composent', async ({ page }) => {
  const errors = collectErrors(page);
  // Chaque écriture d'ajustement attend 300 ms : le second clic est donc
  // calculé avant le retour du premier envoi.
  const urls = [];
  await page.route('**/api/parcours/*/overrides', async (route) => {
    urls.push(route.request().url());
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  await openReady(page);
  const rev = (await snapshot(page)).adjustmentRevision;
  expect((await snapshot(page)).days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);

  await clickAction(page, 'GCPAR03', '.parcours-stop-down');
  // La ligne est déjà re-rendue à sa nouvelle place : le second clic repart
  // de cet état pendant que le premier envoi est encore en vol.
  await clickAction(page, 'GCPAR03', '.parcours-stop-down');

  const state = await adjusted(page, rev);
  expect(urls.length).toBe(2);
  expect(state.days[0].keys).toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  // Persisté : rechargement, même ordre.
  await openReady(page);
  expect((await snapshot(page)).days[0].keys).toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  expect(errors).toEqual([]);
});

test('poser une base d’un clic sur la carte : départ et retour de chaque journée', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  await clickAdd(page, '#btnParcoursAddPlace');
  await expect(page.locator('#parcoursPlaceHint')).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).picking).toBe(true);
  const map = page.locator('#map');
  const box = await map.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  await form.locator('#parcoursPlaceKind').selectOption('base');
  await expect(form.locator('#parcoursPlaceTimeRow')).toBeHidden();
  await form.locator('#parcoursPlaceName').fill('Hôtel du lac');
  await form.locator('#parcoursPlaceDay').selectOption('');
  await form.locator('#btnParcoursPlaceSave').click();
  state = await adjusted(page, state.adjustmentRevision);
  await expect(form).toBeHidden();

  const [place] = state.places;
  expect(place.kind).toBe('base');
  expect(place.date).toBeNull();
  for (const day of state.days) {
    expect(day.keys[0]).toBe(`place:${place.id}:${day.date}:start`);
    expect(day.keys.at(-1)).toBe(`place:${place.id}:${day.date}:end`);
  }
  // La base ne compte pas parmi les étapes, ni dans les points du moteur.
  await expect(page.locator('#parcoursSummary')).toContainText('5 étapes');
  expect(state.timeline.stopQ).toHaveLength(9);

  // Suppression depuis son panneau.
  await page.locator(`.parcours-stop[data-stop-key="place:${place.id}:2025-07-12:start"]`)
    .locator('.parcours-stop-text').click();
  await page.locator('.parcours-edit-delete-place').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places).toEqual([]);
  expect(state.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect(errors).toEqual([]);
});

test('poser un lieu : le point provisoire reste affiché jusqu’à la validation', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const stops = state.layer.stops;
  expect(state.placeDraft).toBeNull();
  expect(state.layer.draft).toBe(0);

  // Clic sur la carte : le point provisoire paraît tant que le formulaire
  // est ouvert — le clic n'est pas resté sans effet.
  await clickAdd(page, '#btnParcoursAddPlace');
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  state = await snapshot(page);
  expect(state.placeDraft).not.toBeNull();
  expect(state.layer.draft).toBe(1);

  // Annulation : le point provisoire disparaît, rien n'est posé.
  await page.locator('#btnParcoursPlaceCancel').click();
  state = await snapshot(page);
  expect(state.placeDraft).toBeNull();
  expect(state.layer.draft).toBe(0);
  expect(state.places).toEqual([]);

  // Validation : le provisoire laisse la place au vrai point.
  await clickAdd(page, '#btnParcoursAddPlace');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(form).toBeVisible();
  await form.locator('#parcoursPlaceName').fill('Point de vue');
  await form.locator('#btnParcoursPlaceSave').click();
  state = await adjusted(page, state.adjustmentRevision);
  await expect(form).toBeHidden();
  expect(state.layer.draft).toBe(0);
  expect(state.places.map((p) => p.name)).toEqual(['Point de vue']);
  expect(state.layer.stops).toBe(stops + 1);
  expect(errors).toEqual([]);
});

test('catégories de lieux : icône choisie, icône libre pour « personnalisée »', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  // Pose d'un lieu « parking » par le formulaire : la ligne prend l'icône
  // et le détail de la catégorie.
  await clickAdd(page, '#btnParcoursAddPlace');
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  await form.locator('#parcoursPlaceCategory').selectOption('parking');
  await expect(form.locator('#parcoursPlaceIconRow')).toBeHidden();
  await form.locator('#parcoursPlaceName').fill('Parking du col');
  await form.locator('#btnParcoursPlaceSave').click();
  state = await adjusted(page, state.adjustmentRevision);
  const parking = state.places.find((p) => p.name === 'Parking du col');
  expect(parking.category).toBe('parking');
  const parkingKey = `place:${parking.id}`;
  await expect(row(page, parkingKey)).toContainText('parking');
  await expect(row(page, parkingKey).locator('i.ti-parking').first()).toBeVisible();

  // Formulaire et panneau proposent les mêmes catégories, dans le même ordre.
  const optionsOf = (select) => select.locator('option').evaluateAll(
    (nodes) => nodes.map((node) => [node.value, node.textContent.trim()]));
  await row(page, parkingKey).locator('.parcours-stop-text').click();
  const panel = page.locator(`.parcours-stop-edit[data-edit-key="${parkingKey}"]`);
  expect(await optionsOf(panel.locator('.parcours-edit-place-category')))
    .toEqual(await optionsOf(form.locator('#parcoursPlaceCategory')));

  // Gare, port, aéroport : icône et détail de la ligne. L'icône doit exister
  // dans la fonte réduite, sinon case vide sans erreur.
  for (const [category, icon, text] of [
    ['station', 'ti-train', 'gare'], ['port', 'ti-anchor', 'port'], ['airport', 'ti-plane-departure', 'aéroport'],
  ]) {
    await panel.locator('.parcours-edit-place-category').selectOption(category);
    state = await adjusted(page, state.adjustmentRevision);
    expect(state.places.find((p) => p.id === parking.id).category).toBe(category);
    await expect(row(page, parkingKey)).toContainText(text);
    const glyph = row(page, parkingKey).locator(`i.${icon}`).first();
    await expect(glyph).toBeVisible();
    expect(await glyph.evaluate((node) => getComputedStyle(node, '::before').content)).not.toBe('none');
  }

  // « Personnalisée » : la grille d'icônes apparaît dans le panneau, le
  // choix s'enregistre et s'affiche.
  await panel.locator('.parcours-edit-place-category').selectOption('custom');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === parking.id).category).toBe('custom');
  const picker = panel.locator('.parcours-icon-picker');
  await expect(picker).toBeVisible();
  await picker.locator('.parcours-icon-choice:has(i.ti-tent)').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === parking.id).icon).toBe('ti-tent');
  await expect(row(page, parkingKey).locator('i.ti-tent').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('bases à rôles : partir d’un hôtel, dormir au camping', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const depart = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'base', name: 'Hôtel', lat: 45.91, lon: 6.13, role: 'start' },
  });
  const retour = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'base', name: 'Camping', lat: 45.89, lon: 6.11, role: 'end' },
  });
  expect(depart.status()).toBe(201);
  expect(retour.status()).toBe(201);
  const startId = (await depart.json()).place.id;
  const endId = (await retour.json()).place.id;
  const errors = collectErrors(page);
  await openReady(page);
  const state = await snapshot(page);
  // Chaque journée part de l'hôtel et finit au camping.
  for (const day of state.days) {
    expect(day.keys[0]).toBe(`place:${startId}:${day.date}:start`);
    expect(day.keys.at(-1)).toBe(`place:${endId}:${day.date}:end`);
  }

  // Le formulaire de pose propose le rôle pour une base seulement.
  await clickAdd(page, '#btnParcoursAddPlace');
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const form = page.locator('#parcoursPlaceForm');
  await expect(form.locator('#parcoursPlaceRoleRow')).toBeHidden();
  await form.locator('#parcoursPlaceKind').selectOption('base');
  await expect(form.locator('#parcoursPlaceRoleRow')).toBeVisible();
  await page.locator('#btnParcoursPlaceCancel').click();

  // Le panneau d'une base change son rôle : l'hôtel ne sert plus que le
  // retour — mais le camping, posé après, garde l'arrivée ; plus de départ.
  await page.locator(`.parcours-stop[data-stop-key="place:${startId}:2025-07-12:start"]`)
    .locator('.parcours-stop-text').click();
  await page.locator('.parcours-edit-place-role').selectOption('end');
  const next = await adjusted(page, state.adjustmentRevision);
  expect(next.days[0].keys[0]).not.toContain(':start');
  expect(next.days[0].keys.at(-1)).toBe(`place:${endId}:2025-07-12:end`);
  expect(next.places.find((p) => p.id === startId)?.role).toBe('end');
  expect(errors).toEqual([]);
});

test('éditer un lieu : nom, journée, type et déplacement sur la carte', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Belvédère', lat: 45.903, lon: 6.125, date: '2025-07-12', time: '09:45' },
  });
  expect(created.status()).toBe(201);
  const placeId = (await created.json()).place.id;
  const placeKey = `place:${placeId}`;
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);

  // Renommer depuis le panneau de l'étape.
  await row(page, placeKey).locator('.parcours-stop-text').click();
  const panel = page.locator(`.parcours-stop-edit[data-edit-key="${placeKey}"]`);
  await panel.locator('.parcours-edit-place-name').fill('Mont Veyrier');
  await panel.locator('.parcours-edit-place-rename').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === placeId).name).toBe('Mont Veyrier');
  await expect(row(page, placeKey)).toContainText('Mont Veyrier');

  // Quitter le champ enregistre aussi (pas seulement Entrée ou le bouton).
  await panel.locator('.parcours-edit-place-name').fill('Mont Baron');
  await panel.locator('.parcours-edit-place-name').press('Tab');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === placeId).name).toBe('Mont Baron');

  // Changer de journée : le lieu rejoint le 13.
  await panel.locator('.parcours-edit-place-day').selectOption('2025-07-13');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === placeId).date).toBe('2025-07-13');
  expect(state.days[1].keys).toContain(placeKey);
  expect(state.days[0].keys).not.toContain(placeKey);

  // Type : le lieu devient une base de sa journée (départ et retour).
  await panel.locator('.parcours-edit-place-kind').selectOption('base');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.find((p) => p.id === placeId).kind).toBe('base');
  expect(state.days[1].keys[0]).toBe(`place:${placeId}:2025-07-13:start`);
  expect(state.days[1].keys.at(-1)).toBe(`place:${placeId}:2025-07-13:end`);

  // Déplacer sur la carte : un clic envoie les nouvelles coordonnées.
  await page.locator(`.parcours-stop[data-stop-key="place:${placeId}:2025-07-13:start"]`)
    .locator('.parcours-stop-text').click();
  await page.locator('.parcours-stop-edit[data-edit-key] .parcours-edit-place-move').click();
  await expect.poll(async () => (await snapshot(page)).picking).toBe(true);
  const mapBox = await page.locator('#map').boundingBox();
  await page.mouse.click(mapBox.x + mapBox.width / 4, mapBox.y + mapBox.height / 4);
  state = await adjusted(page, state.adjustmentRevision);
  const moved = state.places.find((p) => p.id === placeId);
  expect(Math.abs(moved.lat - 45.903) + Math.abs(moved.lon - 6.125)).toBeGreaterThan(0.01);
  expect(errors).toEqual([]);
});

test('éditer un lieu : coordonnées saisies dans le panneau', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Belvédère', lat: 45.903, lon: 6.125, date: '2025-07-12' },
  });
  expect(created.status()).toBe(201);
  const placeId = (await created.json()).place.id;
  const placeKey = `place:${placeId}`;
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const undo = page.locator('#btnParcoursUndo');
  const placeOf = (s) => s.places.find((p) => p.id === placeId);

  // Le champ Coordonnées du panneau est pré-rempli de la position du lieu.
  await row(page, placeKey).locator('.parcours-stop-text').click();
  const panel = page.locator(`.parcours-stop-edit[data-edit-key="${placeKey}"]`);
  const coords = panel.locator('.parcours-edit-place-coords');
  await expect(coords).toHaveValue('45.90300, 6.12500');

  // Décimales validées à l'Entrée : le lieu est déplacé.
  await coords.fill('45.91234, 6.13456');
  await coords.press('Enter');
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).lat).toBeCloseTo(45.91234, 5);
  expect(placeOf(state).lon).toBeCloseTo(6.13456, 5);

  // Saisie illisible : le champ est marqué, rien n'est écrit.
  await coords.fill('n importe quoi');
  await coords.press('Enter');
  await expect(coords).toHaveClass(/is-invalid/);
  const revision = state.adjustmentRevision;
  await page.waitForTimeout(600);
  state = await snapshot(page);
  expect(state.adjustmentRevision).toBe(revision);
  expect(placeOf(state).lat).toBeCloseTo(45.91234, 5);

  // Champ vidé : la marque d'erreur tombe, la position n'est jamais retirée.
  await coords.fill('');
  await coords.press('Enter');
  await expect(coords).not.toHaveClass(/is-invalid/);
  await page.waitForTimeout(400);
  expect(placeOf(await snapshot(page)).lat).toBeCloseTo(45.91234, 5);

  // Format geocaching.com (degrés, minutes décimales) accepté aussi.
  await coords.fill('N 45° 54.740 E 006° 08.074');
  await coords.press('Enter');
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).lat).toBeCloseTo(45.912333, 4);
  expect(placeOf(state).lon).toBeCloseTo(6.134567, 4);

  // Annuler ramène la position d'avant — les décimales du premier geste.
  await undo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).lat).toBeCloseTo(45.91234, 5);
  expect(placeOf(state).lon).toBeCloseTo(6.13456, 5);
  expect(errors).toEqual([]);
});

test('durée de visite réglable : les heures suivantes se décalent', async ({ page }) => {
  const errors = collectErrors(page);
  const toMin = (text) => {
    const m = text.match(/(\d{1,2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  await openReady(page);
  const timeOf = (key) => row(page, key).locator('.parcours-stop-time').textContent().then(toMin);
  const before = await timeOf('GCPAR02');

  // Panneau de GCPAR01 : durée imposée à 120 min au lieu des ~10 estimées.
  await row(page, 'GCPAR01').locator('.parcours-stop-text').click();
  const visit = page.locator('#parcoursEditVisit-GCPAR01');
  await expect(visit).toBeVisible();
  const before0 = (await snapshot(page)).adjustmentRevision;
  await visit.fill('120');
  await visit.dispatchEvent('change');
  const state = await adjusted(page, before0);
  expect(state.overrides.find((o) => o.key === 'GCPAR01')?.visitMin).toBe(120);
  // GCPAR02 arrive 110 min plus tard (120 imposées − 10 par défaut).
  expect(await timeOf('GCPAR02') - before).toBe(110);

  // Enregistré : rechargement, la durée est conservée.
  await openReady(page);
  expect((await snapshot(page)).overrides.find((o) => o.key === 'GCPAR01')?.visitMin).toBe(120);
  expect(errors).toEqual([]);
});

test('un lieu posé à son heure devient une étape de sa journée', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Belvédère', lat: 45.903, lon: 6.125, date: '2025-07-12', time: '09:45' },
  });
  expect(created.status()).toBe(201);
  const placeKey = `place:${(await created.json()).place.id}`;
  await openReady(page);
  const state = await snapshot(page);
  const day1 = state.days[0];
  expect(day1.keys).toContain(placeKey);
  expect(day1.times[day1.keys.indexOf(placeKey)]).toBe('09:45');
  expect(day1.reasons[day1.keys.indexOf(placeKey)]).toBe('pinned');
  await expect(row(page, placeKey)).toContainText('Belvédère');
  await expect(page.locator('#parcoursSummary')).toContainText('5 étapes');
});

test('parking : la boucle à pied revient à la voiture, étape dérivée sans réglage', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  // Près de GCPAR03 : la journée 1 se fait à pied depuis le parking.
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Parking du lac', lat: 45.8985, lon: 6.114, date: '2025-07-12', category: 'parking' },
  });
  expect(created.status()).toBe(201);
  const placeKey = `place:${(await created.json()).place.id}`;
  const backKey = `${placeKey}:back`;
  await openReady(page);
  const day1 = (await snapshot(page)).days[0];
  expect(day1.keys[0]).toBe(placeKey);
  // Fin de journée : retour à la voiture, sans compter d'étape de plus.
  expect(day1.keys.at(-1)).toBe(backKey);
  expect(day1.reasons.at(-1)).toBe('parking-return');
  await expect(page.locator('#parcoursSummary')).toContainText('5 étapes');
  await expect(row(page, backKey)).toContainText('retour à la voiture');
  // Ni flèches ni poignée ; son panneau n'offre ni heure ni durée.
  await row(page, backKey).hover();
  await expect(row(page, backKey).locator('.parcours-stop-up')).toHaveCount(0);
  await row(page, backKey).locator('.parcours-stop-text').click();
  const panel = page.locator(`.parcours-stop-edit[data-edit-key="${backKey}"]`);
  await expect(panel).toBeVisible();
  await expect(panel.locator('.parcours-edit-time')).toHaveCount(0);
  await expect(panel.locator('.parcours-edit-visit')).toHaveCount(0);
  // Un seul point sur le plan : celui du parking.
  const styled = Object.keys((await snapshot(page)).stopStyles);
  expect(styled).toContain(placeKey);
  expect(styled).not.toContain(backKey);
});

test('annuler / rétablir : création et suppression de lieu', async ({ page, request }) => {
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const undo = page.locator('#btnParcoursUndo');
  const redo = page.locator('#btnParcoursRedo');
  await expect(undo).toBeDisabled();

  // Création par le formulaire : avec une heure, le lieu devient une étape.
  await clickAdd(page, '#btnParcoursAddPlace');
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const form = page.locator('#parcoursPlaceForm');
  await expect(form).toBeVisible();
  await form.locator('#parcoursPlaceName').fill('Vue sur la vallée');
  await form.locator('#parcoursPlaceTime').fill('10:30');
  await form.locator('#btnParcoursPlaceSave').click();
  state = await adjusted(page, state.adjustmentRevision);
  const placeKey = `place:${state.places[0].id}`;
  expect(state.undoDepth).toBe(1);
  expect(state.days[0].keys).toContain(placeKey);

  // Annuler la création supprime le lieu ; Rétablir le recrée sous un
  // nouvel id — mêmes données, même place dans la journée.
  await undo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places).toEqual([]);
  expect(state.undoDepth).toBe(0);
  expect(state.redoDepth).toBe(1);

  await redo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places).toHaveLength(1);
  expect(state.places[0].name).toBe('Vue sur la vallée');
  expect(state.places[0].time).toBe('10:30');
  const newKey = `place:${state.places[0].id}`;
  expect(state.days[0].keys).toContain(newKey);

  // Le lieu est déplacé d'un rang : l'ajustement cite sa clé.
  const down = row(page, newKey).locator('.parcours-stop-down');
  await clickAction(page, newKey, await down.isDisabled() ? '.parcours-stop-up' : '.parcours-stop-down');
  state = await adjusted(page, state.adjustmentRevision);
  const rankIndex = state.days[0].keys.indexOf(newKey);
  expect(state.overrides.some((o) => o.key === newKey)).toBe(true);

  // Un second lieu occupe la base : la recréation aura un id différent,
  // ce qui force le recollage des références sur la nouvelle clé.
  const other = await request.post(`/api/parcours/${state.selectedId}/places`, {
    data: { kind: 'place', name: 'Aire de pique-nique', lat: 45.9, lon: 6.12, date: '2025-07-13', time: '12:00' },
  });
  expect(other.status()).toBe(201);

  // Suppression par le panneau puis Annuler : le lieu revient sous un
  // nouvel id, son ajustement recollé sur la nouvelle clé (même rang).
  await row(page, newKey).locator('.parcours-stop-text').click();
  await page.locator('.parcours-edit-delete-place').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.map((p) => p.name)).toEqual(['Aire de pique-nique']);

  await undo.click();
  state = await adjusted(page, state.adjustmentRevision);
  const back = state.places.find((p) => p.name === 'Vue sur la vallée');
  const backKey = `place:${back.id}`;
  expect(back.id).not.toBe(state.places.find((p) => p.name === 'Aire de pique-nique').id);
  expect(state.overrides.some((o) => o.key === backKey)).toBe(true);
  expect(state.days[0].keys.indexOf(backKey)).toBe(rankIndex);

  await redo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.places.map((p) => p.name)).toEqual(['Aire de pique-nique']);
  expect(state.days[0].keys).not.toContain(backKey);

  // Une écriture refusée n'ajoute pas d'entrée d'historique.
  const depth = state.undoDepth;
  await page.route('**/api/parcours/*/places', (route) => route.abort());
  await clickAdd(page, '#btnParcoursAddPlace');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(form).toBeVisible();
  await form.locator('#parcoursPlaceName').fill('Refusé');
  await form.locator('#btnParcoursPlaceSave').click();
  await expect(page.locator('.gcm-toast.show')).toBeVisible();
  await expect(form).toBeVisible();
  expect((await snapshot(page)).undoDepth).toBe(depth);
  await page.locator('#btnParcoursPlaceCancel').click();
  expect(errors).toEqual([]);
});

test('annuler / rétablir : éditions d’un lieu depuis le panneau (nom, journée, heure)', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Belvédère', lat: 45.903, lon: 6.125, date: '2025-07-12' },
  });
  expect(created.status()).toBe(201);
  const placeId = (await created.json()).place.id;
  const placeKey = `place:${placeId}`;
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  const undo = page.locator('#btnParcoursUndo');
  const redo = page.locator('#btnParcoursRedo');
  const placeOf = (s) => s.places.find((p) => p.id === placeId);
  const depthBefore = state.undoDepth;

  // Renommer depuis le panneau : un Annuler rend le nom d'origine.
  await row(page, placeKey).locator('.parcours-stop-text').click();
  const panel = page.locator(`.parcours-stop-edit[data-edit-key="${placeKey}"]`);
  await panel.locator('.parcours-edit-place-name').fill('Mont Veyrier');
  await panel.locator('.parcours-edit-place-rename').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).name).toBe('Mont Veyrier');
  expect(state.undoDepth).toBe(depthBefore + 1);

  await undo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).name).toBe('Belvédère');
  await redo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).name).toBe('Mont Veyrier');

  // Changer de journée : le lieu rejoint le dimanche, un Annuler le ramène.
  await panel.locator('.parcours-edit-place-day').selectOption('2025-07-13');
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).date).toBe('2025-07-13');
  expect(state.days[1].keys).toContain(placeKey);

  await undo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).date).toBe('2025-07-12');
  expect(state.days[0].keys).toContain(placeKey);

  // Heure épinglée puis retirée : les deux gestes sont annulables.
  await panel.locator('.parcours-edit-time').fill('10:45');
  await panel.locator('.parcours-edit-pin').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).time).toBe('10:45');
  await undo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).time ?? null).toBeNull();

  // Re-épingler, retirer par « Retirer », puis annuler : l'heure revient.
  await redo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).time).toBe('10:45');
  await panel.locator('.parcours-edit-unpin').click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).time ?? null).toBeNull();
  await undo.click();
  state = await adjusted(page, state.adjustmentRevision);
  expect(placeOf(state).time).toBe('10:45');
  expect(errors).toEqual([]);
});

test('export GPX : une route par journée, étapes dans l’ordre', async ({ page }) => {
  await openReady(page);
  await openStopsMenu(page);
  await expect(page.locator('#btnParcoursExportGpx')).toContainText('GPX');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#btnParcoursExportGpx').click(),
  ]);
  const gpx = readFileSync(await download.path(), 'utf8');
  expect(download.suggestedFilename()).toMatch(/\.gpx$/);
  // Deux journées → deux <rte>, le code de la première étape y figure.
  expect(gpx.match(/<rte>/g)).toHaveLength(2);
  expect(gpx.indexOf('GCPAR03')).toBeGreaterThan(-1);
  expect(gpx.indexOf('GCPAR03')).toBeLessThan(gpx.indexOf('GCPAR05'));
  // Schéma GPX 1.1 : dans chaque rtept, <time> avant <name> — validateurs stricts.
  const firstRtept = gpx.slice(gpx.indexOf('<rtept'), gpx.indexOf('</rtept>'));
  expect(firstRtept).toContain('<time>');
  expect(firstRtept.indexOf('<time>')).toBeLessThan(firstRtept.indexOf('<name>'));
});

test('parcours à vélo : tous les trajets courts passent au vélo, et retour à pied', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const errors = collectErrors(page);
  await openReady(page);
  const softButton = (mode) => page.locator(`#parcoursSoftMode [data-soft-mode="${mode}"]`);
  // À pied par défaut : aucun trajet n'est deviné à vélo.
  let state = await snapshot(page);
  expect(state.softMode).toBe('walk');
  await expect(softButton('walk')).toHaveAttribute('aria-pressed', 'true');
  expect(state.days.flatMap((d) => d.legModes)).not.toContain('bike');
  await expect(page.locator('.parcours-leg[data-mode="bike"]')).toHaveCount(0);
  const walked = state.days.flatMap((d) => d.legModes).filter((m) => m === 'walk').length;
  expect(walked).toBeGreaterThan(0);

  // Bascule : enregistrée dans le parcours, les trajets à pied passent au vélo.
  await softButton('bike').click();
  await expect.poll(async () => (await snapshot(page)).softMode).toBe('bike');
  await expect(softButton('bike')).toHaveAttribute('aria-pressed', 'true');
  state = await snapshot(page);
  expect(state.days.flatMap((d) => d.legModes)).not.toContain('walk');
  await expect(page.locator('.parcours-leg[data-mode="walk"]')).toHaveCount(0);
  await expect(page.locator('.parcours-leg[data-mode="bike"]')).not.toHaveCount(0);
  expect((await (await request.get(`/api/parcours/${id}`)).json()).parcours.soft_mode).toBe('bike');
  // Le choix « Automatique » d'un trajet annonce le vélo.
  const firstLeg = page.locator('.parcours-leg[data-mode="bike"]').first();
  await firstLeg.locator('.parcours-leg-toggle').click();
  await expect(firstLeg.locator('.parcours-leg-mode[data-mode="auto"]')).toContainText('vélo');
  await firstLeg.locator('.parcours-leg-toggle').click();

  // Rechargement : toujours à vélo ; retour à pied.
  await openReady(page);
  await expect(softButton('bike')).toHaveAttribute('aria-pressed', 'true');
  await softButton('walk').click();
  await expect.poll(async () => (await snapshot(page)).softMode).toBe('walk');
  state = await snapshot(page);
  expect(state.days.flatMap((d) => d.legModes)).not.toContain('bike');
  expect(state.days.flatMap((d) => d.legModes).filter((m) => m === 'walk').length).toBe(walked);
  expect(errors).toEqual([]);
});

test('mode d’un trajet : choisi sur la ligne entre deux étapes, attaché au segment, au départ d’une base', async ({ page, request }) => {
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const hotel = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'base', name: 'Hôtel', lat: 45.91, lon: 6.13, role: 'start' },
  });
  expect(hotel.status()).toBe(201);
  const baseKey = `place:${(await hotel.json()).place.id}:2025-07-12:start`;
  const errors = collectErrors(page);
  await openReady(page);
  let state = await snapshot(page);
  expect(state.days[0].keys).toEqual([baseKey, 'GCPAR03', 'GCPAR01', 'GCPAR02']);
  // Une ligne de trajet entre deux étapes consécutives de chaque journée.
  await expect(page.locator(`section[data-date="2025-07-12"] .parcours-leg`)).toHaveCount(3);
  await expect(page.locator(`section[data-date="2025-07-13"] .parcours-leg:not(.parcours-night)`)).toHaveCount(2);
  // Et une pour la nuit, en tête de chaque journée sauf la première.
  await expect(page.locator('.parcours-night')).toHaveCount(1);

  const leg = (from, to) => page.locator(`.parcours-leg[data-leg-key="${from}>${to}"]`);
  async function chooseMode(from, to, mode) {
    const revision = (await snapshot(page)).adjustmentRevision;
    await leg(from, to).locator('.parcours-leg-toggle').click();
    await expect(leg(from, to).locator('.parcours-leg-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(leg(from, to).locator('.parcours-leg-mode[data-mode="auto"]')).toContainText('Automatique');
    await leg(from, to).locator(`.parcours-leg-mode[data-mode="${mode}"]`).click();
    return adjusted(page, revision);
  }

  // Au départ de la base : le trajet du matin se fait en voiture.
  state = await chooseMode(baseKey, 'GCPAR03', 'car');
  await expect(leg(baseKey, 'GCPAR03')).toHaveAttribute('data-forced', 'car');
  await expect(leg(baseKey, 'GCPAR03')).toHaveAttribute('data-mode', 'car');
  await expect(leg(baseKey, 'GCPAR03').locator('.parcours-leg-modes')).toHaveCount(0);
  expect(state.overrides.find((o) => o.key === `leg:${baseKey}>GCPAR03`)?.legMode).toBe('car');

  // GCPAR03 → GCPAR01 à vélo, puis GCPAR03 descend : les deux trajets sont
  // brisés et leurs modes répartis sur les nouveaux segments (2026-12-06).
  // La voiture couvre la chaîne base → GCPAR03 en deux segments ; le vélo,
  // inversion exacte des deux caches, prime sur le segment partagé — la
  // chaîne la plus courte est la répartition la plus directe.
  state = await chooseMode('GCPAR03', 'GCPAR01', 'bike');
  await expect(leg('GCPAR03', 'GCPAR01')).toHaveAttribute('data-mode', 'bike');
  await clickAction(page, 'GCPAR03', '.parcours-stop-down');
  state = await adjusted(page, state.adjustmentRevision);
  expect(state.days[0].keys).toEqual([baseKey, 'GCPAR01', 'GCPAR03', 'GCPAR02']);
  await expect(leg(baseKey, 'GCPAR01')).toHaveAttribute('data-forced', 'car');
  await expect(leg('GCPAR01', 'GCPAR03')).toHaveAttribute('data-forced', 'bike');
  await expect(page.locator('.parcours-leg[data-forced]')).toHaveCount(2);

  // Retour à l'ordre automatique : la répartition est sans perte dans ce
  // scénario — les deux segments et leurs modes reviennent à l'identique.
  await page.locator('.parcours-day-auto').click();
  state = await adjusted(page, state.adjustmentRevision);
  await expect(leg('GCPAR03', 'GCPAR01')).toHaveAttribute('data-forced', 'bike');
  await expect(leg(baseKey, 'GCPAR03')).toHaveAttribute('data-forced', 'car');

  // Enregistré : rechargement, mêmes modes ; « Automatique » retire l'ajustement.
  await openReady(page);
  await expect(leg(baseKey, 'GCPAR03')).toHaveAttribute('data-forced', 'car');
  state = await chooseMode(baseKey, 'GCPAR03', 'auto');
  await expect(leg(baseKey, 'GCPAR03')).not.toHaveAttribute('data-forced', /.*/);
  expect(state.overrides.map((o) => o.key)).toEqual(['leg:GCPAR03>GCPAR01']);
  expect(errors).toEqual([]);
});

test('train, ferry, avion : choisis sur un trajet, et entre deux journées à la place de la nuit', async ({ page, request }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const leg = page.locator('.parcours-leg[data-leg-key="GCPAR01>GCPAR02"]');
  const night = page.locator('.parcours-leg[data-leg-key="night:2025-07-13"]');
  async function chooseMode(line, mode) {
    const revision = (await snapshot(page)).adjustmentRevision;
    await line.locator('.parcours-leg-toggle').click();
    await line.locator(`.parcours-leg-mode[data-mode="${mode}"]`).click();
    return adjusted(page, revision);
  }
  // Dans une journée : le train, puis le ferry.
  let state = await chooseMode(leg, 'train');
  expect(state.days[0].legModes[1]).toBe('train');
  await expect(leg).toHaveAttribute('data-mode', 'train');
  await expect(leg.locator('.parcours-leg-toggle i').first()).toHaveClass(/ti-train/);
  await expect(leg.locator('.parcours-leg-text')).toContainText('en train');
  state = await chooseMode(leg, 'ferry');
  await expect(leg.locator('.parcours-leg-toggle i').first()).toHaveClass(/ti-ferry/);
  await expect(leg.locator('.parcours-leg-text')).toContainText('en ferry');

  // Entre les journées : la nuit par défaut, sans trait sur le plan ; pas de
  // ligne avant la première journée.
  await expect(page.locator('.parcours-night')).toHaveCount(1);
  await expect(night).toHaveAttribute('data-mode', 'night');
  await expect(night.locator('.parcours-leg-toggle i').first()).toHaveClass(/ti-moon/);
  const lines = state.layer.lines;
  await night.locator('.parcours-leg-toggle').click();
  await expect(night.locator('.parcours-leg-mode[data-mode="straight"]')).toHaveCount(0);
  await expect(night.locator('.parcours-leg-mode[data-mode="auto"]')).toContainText('Nuit');
  if (process.env.VISUAL_OUT) {
    await night.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.VISUAL_OUT}/parcours-modes-nuit.png` });
  }
  await night.locator('.parcours-leg-toggle').click();
  state = await chooseMode(night, 'plane');
  await expect(night).toHaveAttribute('data-forced', 'plane');
  await expect(night.locator('.parcours-leg-toggle i').first()).toHaveClass(/ti-plane/);
  expect(state.overrides.find((o) => o.key === 'night:2025-07-13')?.legMode).toBe('plane');
  state = await snapshot(page);
  expect(state.layer.lines).toBe(lines + 1);
  // Le vol est un arc de 48 segments (49 sommets) ; l'autre trajet de la
  // journée reste une droite.
  expect(state.planLineVertices['2025-07-13']).toBe(49 + 2);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/parcours-modes-avion.png` });

  // Annuler rend la nuit, rétablir par le menu ; enregistré au rechargement.
  await page.locator('#btnParcoursUndo').click();
  await expect(night).toHaveAttribute('data-mode', 'night');
  await expect.poll(async () => (await snapshot(page)).layer.lines).toBe(lines);
  await chooseMode(night, 'plane');
  await openReady(page);
  await expect(night).toHaveAttribute('data-forced', 'plane');
  await expect(leg).toHaveAttribute('data-forced', 'ferry');

  // Lecture : l'avion à la place de la lune, sans obscurité.
  // La nuit va de `dayStartQ` à l'arrivée à la première étape du lendemain.
  const { timeline } = await snapshot(page);
  const q = Math.round((timeline.dayStartQ[1] + timeline.stopQ[3]) / 2);
  await page.evaluate(async (target) => {
    const app = await import('/static/js/index.js');
    await app.startPausedPreview();
    app.seekAnimationToDate(new Date(2000, 0, 1 + target));
  }, q);
  await expect.poll(async () => (await snapshot(page)).scene?.headMode).toBe('plane');
  expect((await snapshot(page)).scene.night).toBe(0);
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/parcours-modes-vol.png` });
  await page.evaluate(async () => (await import('/static/js/index.js')).stopAnimation());
  await expect.poll(async () => (await snapshot(page)).running).toBe(false);

  // Retour à la nuit.
  state = await chooseMode(night, 'auto');
  await expect(night).not.toHaveAttribute('data-forced', /.*/);
  expect(state.overrides.map((o) => o.key)).toEqual(['leg:GCPAR01>GCPAR02']);
  expect(errors).toEqual([]);
});

test('de gare à gare : le train est déduit, dans la journée et à la place de la nuit', async ({ page, request }) => {
  const errors = collectErrors(page);
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const ids = [];
  for (const [name, lat, lon, date, time] of [
    ['Gare d’Annecy', 45.902, 6.1217, '2025-07-12', '18:00'],
    ['Gare de Chambéry', 45.5714, 5.9196, '2025-07-12', '19:00'],
    ['Gare de Lyon', 45.7606, 4.8596, '2025-07-13', null],
  ]) {
    const response = await request.post(`/api/parcours/${id}/places`, {
      data: { kind: 'place', category: 'station', name, lat, lon, date, time },
    });
    expect(response.status()).toBe(201);
    ids.push((await response.json()).place.id);
  }
  // Première journée laissée à l'ordre automatique : la gare d'Annecy est au
  // milieu des caches, et l'une d'elles n'a pas d'heure ; les deux gares se
  // suivent quand même
  // (parcours_hub_pairs.mjs). La seconde est classée, comme après un
  // glisser-déposer : sa gare, seule, n'a pas de place désignée.
  const [annecy, chambery, lyon] = ids.map((n) => `place:${n}`);
  const ranks = [lyon, 'GCPAR04', 'GCPAR05'].map((key, rank) => ({ key, rank }));
  expect((await request.patch(`/api/parcours/${id}/overrides`, { data: { overrides: ranks } })).status()).toBe(200);
  await openReady(page);
  let state = await snapshot(page);
  expect(state.days[0].keys.slice(-2)).toEqual([annecy, chambery]);
  expect(state.days[1].keys[0]).toBe(lyon);
  expect(state.days[0].legModes.at(-1)).toBe('train');

  const leg = page.locator(`.parcours-leg[data-leg-key="${annecy}>${chambery}"]`);
  const night = page.locator('.parcours-leg[data-leg-key="night:2025-07-13"]');
  async function chooseMode(line, mode) {
    const revision = (await snapshot(page)).adjustmentRevision;
    await line.locator('.parcours-leg-toggle').click();
    await line.locator(`.parcours-leg-mode[data-mode="${mode}"]`).click();
    return adjusted(page, revision);
  }
  // Déduit, pas imposé : ni cadenas ni ajustement enregistré.
  for (const line of [leg, night]) {
    await expect(line).toHaveAttribute('data-mode', 'train');
    await expect(line).not.toHaveAttribute('data-forced', /.*/);
    await expect(line.locator('.parcours-leg-text')).toContainText('en train');
    await line.locator('.parcours-leg-toggle').click();
    await expect(line.locator('.parcours-leg-mode[data-mode="auto"]')).toHaveText('Automatique (en train)');
    await line.locator('.parcours-leg-toggle').click();
  }
  expect(state.overrides.filter((o) => o.legMode)).toEqual([]);
  if (process.env.VISUAL_OUT) {
    await night.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.VISUAL_OUT}/parcours-gares.png` });
  }

  // Un autre mode choisi à la main prime ; « Automatique » rend le train.
  await chooseMode(leg, 'car');
  await expect(leg).toHaveAttribute('data-forced', 'car');
  await expect(leg).toHaveAttribute('data-mode', 'car');
  await chooseMode(leg, 'auto');
  await expect(leg).toHaveAttribute('data-mode', 'train');

  // Entre les journées : revenir à la nuit, gardée au rechargement.
  const { lines } = (await snapshot(page)).layer;
  await chooseMode(night, 'night');
  await expect(night).toHaveAttribute('data-mode', 'night');
  await expect(night.locator('.parcours-leg-toggle i').first()).toHaveClass(/ti-moon/);
  await expect.poll(async () => (await snapshot(page)).layer.lines).toBe(lines - 1);
  await openReady(page);
  await expect(night).toHaveAttribute('data-forced', 'night');
  await chooseMode(night, 'auto');
  await expect(night).toHaveAttribute('data-mode', 'train');

  // Ce n'est plus une gare : plus de train dans la journée (les deux lieux ne
  // sont même plus tenus ensemble), la nuit ensuite.
  await row(page, chambery).locator('.parcours-stop-text').click();
  const revision = (await snapshot(page)).adjustmentRevision;
  await page.locator(`.parcours-stop-edit[data-edit-key="${chambery}"] .parcours-edit-place-category`).selectOption('lodging');
  state = await adjusted(page, revision);
  expect(state.days[0].legModes).not.toContain('train');
  await expect(night).toHaveAttribute('data-mode', 'night');
  await night.locator('.parcours-leg-toggle').click();
  await expect(night.locator('.parcours-leg-mode[data-mode="night"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
