// Page Parcours : apparence des étapes et du trait, réglée dans l'onglet Style
// (bloc du thème points.parcours_style, parcours_style.mjs, docs/parcours.md) —
// carte « Étapes du parcours » du sous-onglet Points, sous-onglet Trajet propre
// à la page.
//
// Réglages propres au parcours ouvert (surcharges éparses, lot 4 de
// l'ergonomie 3D) — le bloc du thème sert de défaut et n'est écrit par
// l'interface que sans parcours ouvert ; rien à remettre en sortie hormis
// les données (cleanUp).
import { expect, test } from './base-test.mjs';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openFromList,
  openParcoursPage,
  snapshot,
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
  return snapshot(page);
}

async function openStyleSubtab(page, href) {
  await page.locator('a[href="#style"]').click();
  await page.locator(`a[href="${href}"]`).click();
}

// Clés des étapes comptées (numérotées) de chaque journée.
function countedKeys(snap) {
  return snap.days.map((day) => day.keys.filter((key) => snap.stopStyles[key]?.label));
}

test('défauts : pastilles numérotées sur tout le parcours, ligne du plan à la couleur du trait', async ({ page }) => {
  const errors = collectErrors(page);
  const snap = await openReady(page);
  // Rendu « pastilles » : les points du thème ne sont pas dessinés dessous.
  expect(snap.themePoints).toBe(false);
  expect(snap.style).toMatchObject({ render: 'stops', size: 11, numbers: 'trip', plan_line: 'dashed', trail_color: '#00b8d4' });
  const [day1, day2] = countedKeys(snap);
  expect(day1.length).toBeGreaterThan(1);
  expect(day2.length).toBeGreaterThan(0);
  expect(snap.stopStyles[day1[0]]).toMatchObject({ label: '1', color: '#0072c6', textColor: '#ffffff', radius: 11 });
  // Numérotation continue : la deuxième journée poursuit la première.
  expect(snap.stopStyles[day2[0]].label).toBe(String(day1.length + 1));
  expect(snap.planLine).toEqual({ color: 'rgba(0, 184, 212, 0.55)', width: 3, dash: [6, 6] });
  expect(snap.trail).toEqual({ color: 'rgba(0, 184, 212, 1)', solid: '#00b8d4', width: 3 });
  expect(errors).toEqual([]);
});

test('carte « Étapes du parcours » : numéros par journée, couleur, taille bornée, liste assortie', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openStyleSubtab(page, '#tabPoints');
  await expect(page.locator('#parcoursStopsCard')).toBeVisible();

  await page.locator('#parcoursStyleNumbers').selectOption('day');
  await expect.poll(async () => (await snapshot(page)).style.numbers).toBe('day');
  let snap = await snapshot(page);
  const [day1, day2] = countedKeys(snap);
  expect(snap.stopStyles[day1[0]].label).toBe('1');
  expect(snap.stopStyles[day2[0]].label).toBe('1');

  // Couleur claire : le numéro passe en sombre, dans le plan comme dans la liste.
  await page.locator('#parcoursStyleColorFind').fill('#ffeb3b');
  await expect.poll(async () => (await snapshot(page)).stopStyles[day1[0]]?.color).toBe('#ffeb3b');
  snap = await snapshot(page);
  expect(snap.stopStyles[day1[0]].textColor).toBe('#212529');
  const badge = page.locator(`.parcours-stop[data-stop-key="${day1[0]}"] .parcours-stop-index`);
  await expect(badge).toHaveCSS('background-color', 'rgb(255, 235, 59)');
  await expect(badge).toHaveCSS('color', 'rgb(33, 37, 41)');
  await expect(badge).toHaveText('1');

  // Taille hors bornes : ramenée à 18, champ réaffiché à la sortie.
  const size = page.locator('#parcoursStyleSize');
  await size.fill('30');
  await size.blur();
  await expect(size).toHaveValue('18');
  await expect.poll(async () => (await snapshot(page)).stopStyles[day1[0]]?.radius).toBe(18);

  // Aucun numéro : pastilles muettes sur la carte, rang du parcours dans la liste.
  await page.locator('#parcoursStyleNumbers').selectOption('none');
  await expect.poll(async () => (await snapshot(page)).stopStyles[day2[0]]?.label).toBe('');
  await expect(page.locator(`.parcours-stop[data-stop-key="${day2[0]}"] .parcours-stop-index`))
    .toHaveText(String(day1.length + 1));

  await page.locator('#btnParcoursStyleColorsReset').click();
  await expect.poll(async () => (await snapshot(page)).stopStyles[day1[0]]?.color).toBe('#0072c6');
  await expect(page.locator('#parcoursStyleColorFind')).toHaveValue('#0072c6');
  expect(errors).toEqual([]);
});

test('sous-onglet Trajet : trait de la lecture, ligne du plan, rien du trajet du mode principal', async ({ page }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await expect(page.locator('a[href="#tabTrail"]')).toHaveCount(0);
  await openStyleSubtab(page, '#tabParcoursTrail');

  await page.locator('#parcoursStyleTrailColor').fill('#ff0000');
  await page.locator('#parcoursStyleTrailWidth').fill('6');
  await page.locator('#parcoursStyleTrailWidth').blur();
  await page.locator('#parcoursStyleTrailOpacity').fill('50');
  await expect(page.locator('#parcoursStyleTrailOpacityValue')).toHaveText('50%');
  await expect.poll(async () => (await snapshot(page)).trail)
    .toEqual({ color: 'rgba(255, 0, 0, 0.5)', solid: '#ff0000', width: 6 });
  let snap = await snapshot(page);
  expect(snap.planLine).toEqual({ color: 'rgba(255, 0, 0, 0.275)', width: 6, dash: [12, 12] });

  await page.locator('#parcoursStylePlanLine').selectOption('solid');
  await expect.poll(async () => (await snapshot(page)).planLine)
    .toEqual({ color: 'rgba(255, 0, 0, 0.275)', width: 6, dash: null });
  await page.locator('#parcoursStylePlanLine').selectOption('none');
  await expect.poll(async () => (await snapshot(page)).planLine).toBe(null);
  snap = await snapshot(page);
  expect(snap.layer.lines).toBeGreaterThan(0);

  // Le trait de la lecture prend la couleur choisie (géocacheur opaque).
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(true);
  await page.locator('#btnQuickStop').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(false);
  expect(errors).toEqual([]);
});

// Cycle réel du thème sur cette page : chargement du thème par le
// gestionnaire, modification par l'interface (« • » allumé), sauvegarde,
// rechargement complet — les réglages sont retrouvés, et le trajet du mode
// principal du thème (que cette page n'affiche pas) n'a pas été perdu.
test('cycle du thème : charger, modifier, sauvegarder, recharger — trajet principal intact', async ({ page, request }) => {
  const errors = collectErrors(page);
  // Édition du défaut de thème : seulement sans parcours ouvert — avec un
  // parcours ouvert, les réglages de style sont propres au parcours (lot 4,
  // test « réglages de style propres à chaque parcours » ci-dessous).
  await deleteAllParcours(request);
  // Thème distinctif posé côté serveur : pastilles de 14, trajet du mode
  // principal #123456 (le patch partiel du PUT conserve le reste).
  await page.evaluate(async () => {
    const post = (method, url, body) => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    await post('POST', '/api/profiles', { name: 'CycleTest' });
    await post('PUT', '/api/profiles/CycleTest', {
      points: { parcours_style: { size: 14 } },
      trail: { color: '#123456' },
    });
  });
  // Sans parcours ouvert, le statut ne passe jamais « ready » — le
  // chargement du cadre suffit.
  await openParcoursPage(page);

  // Chargement réel : les contrôles reflètent le thème.
  await page.evaluate(async () => {
    await window.profileManager.loadProfilesList();
    await window.profileManager.loadProfile('CycleTest');
  });
  await openStyleSubtab(page, '#tabPoints');
  await expect(page.locator('#parcoursStyleSize')).toHaveValue('14');

  // Modification par l'interface : la marque « modifications en attente ».
  await page.locator('#parcoursStyleSize').fill('15');
  await page.locator('#parcoursStyleSize').blur();
  await expect.poll(() => page.evaluate(() => window.profileManager?.hasUnsavedChanges)).toBe(true);

  // Sauvegarde directe : la marque s'éteint une fois les réglages écrits.
  await page.locator('#btn-save-profile').click();
  await expect.poll(() => page.evaluate(() => window.profileManager?.hasUnsavedChanges)).toBe(false);

  // Rechargement complet : le thème de la page est retrouvé, avec la taille
  // sauvegardée dans les contrôles comme sur le plan.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await page.waitForFunction(() => window.mygcflowParcoursLoaded === true, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.profileManager?.currentProfile?.name)).toBe('CycleTest');
  await openStyleSubtab(page, '#tabPoints');
  await expect(page.locator('#parcoursStyleSize')).toHaveValue('15');

  // Côté serveur : la taille est écrite, le trajet du mode principal intact.
  const saved = await page.evaluate(async () => (await fetch('/api/profiles/CycleTest')).json());
  expect(saved.points.parcours_style.size).toBe(15);
  expect(saved.trail.color).toBe('#123456');

  // Sortie : thème et référence retirés — cleanUp ne remet pas
  // `parcours_last_profile_uid`, les specs suivantes ouvriraient la page
  // avec CycleTest chargé.
  await page.evaluate(async () => {
    await fetch('/api/profiles/CycleTest', { method: 'DELETE' });
    await fetch('/api/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parcours_last_profile_uid: null }),
    });
  });
  await expect.poll(async () => page.evaluate(async () => {
    const s = await (await fetch('/api/settings')).json();
    return s.parcours_last_profile_uid ?? null;
  })).toBeNull();
  expect(errors).toEqual([]);
});

// Rendu unique : le plan au repos et la lecture dessinent les étapes de la
// même façon — pastilles du parcours, ou points du thème avec le numéro à côté.
test('réglages de style propres à chaque parcours, défaut du thème ailleurs', async ({ page, request }) => {
  const errors = collectErrors(page);
  await openReady(page);
  await openStyleSubtab(page, '#tabParcoursTrail');

  // Couleur du trait posée avec le parcours ouvert : surcharge du parcours,
  // le thème n'est pas touché (aucune modification en attente).
  await page.locator('#parcoursStyleTrailColor').fill('#ff0000');
  await page.locator('#parcoursStyleTrailColor').blur();
  await expect.poll(async () => (await snapshot(page)).trail?.solid).toBe('#ff0000');
  const first = (await (await request.get('/api/parcours')).json()).parcours[0];
  await expect.poll(async () => (await (await request.get(`/api/parcours/${first.id}`)).json()).parcours.style)
    .toEqual({ trail_color: '#ff0000' });
  expect(await page.evaluate(() => window.profileManager?.hasUnsavedChanges ?? null)).toBe(false);

  // Cartons : même régime — une case décochée part dans les surcharges du
  // parcours, sans toucher le thème.
  await openStyleSubtab(page, '#tabParcoursCards');
  const dayGap = page.locator('#parcoursCardsDayGap');
  await expect(dayGap).toBeChecked();
  await dayGap.uncheck();
  await expect.poll(async () => (await (await request.get(`/api/parcours/${first.id}`)).json()).parcours.cards)
    .toEqual({ day_gap: false });
  expect(await page.evaluate(() => window.profileManager?.hasUnsavedChanges ?? null)).toBe(false);

  // Un second parcours n'a aucune surcharge : le contrôle revient au défaut
  // du thème — la couleur du premier ne fuite pas.
  const second = await createWeekend(request, 'Escapade');
  await openParcoursPage(page);
  await openFromList(page, 'Escapade');
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await openStyleSubtab(page, '#tabParcoursTrail');
  await expect(page.locator('#parcoursStyleTrailColor')).toHaveValue('#00b8d4');
  expect((await (await request.get(`/api/parcours/${second.id}`)).json()).parcours.style).toEqual({});
  await openStyleSubtab(page, '#tabParcoursCards');
  await expect(page.locator('#parcoursCardsDayGap')).toBeChecked();

  // Rouvert, le premier retrouve sa couleur — contrôle et rendu.
  await openFromList(page, 'Week-end');
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await openStyleSubtab(page, '#tabParcoursTrail');
  await expect(page.locator('#parcoursStyleTrailColor')).toHaveValue('#ff0000');
  await expect.poll(async () => (await snapshot(page)).trail?.solid).toBe('#ff0000');
  await openStyleSubtab(page, '#tabParcoursCards');
  await expect(page.locator('#parcoursCardsDayGap')).not.toBeChecked();

  // Revenir exactement au défaut du thème retire la surcharge — le parcours
  // suit à nouveau le thème.
  await openStyleSubtab(page, '#tabParcoursTrail');
  await page.locator('#parcoursStyleTrailColor').fill('#00b8d4');
  await page.locator('#parcoursStyleTrailColor').blur();
  await expect.poll(async () => (await (await request.get(`/api/parcours/${first.id}`)).json()).parcours.style)
    .toEqual({});
  expect(errors).toEqual([]);
});

test('réglage en attente vidé sur le parcours quitté au changement de parcours', async ({ page, request }) => {
  const errors = collectErrors(page);
  const second = await createWeekend(request, 'Escapade');
  await openReady(page);
  await openFromList(page, 'Week-end');
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await openStyleSubtab(page, '#tabParcoursTrail');
  const first = (await (await request.get('/api/parcours')).json()).parcours
    .find((p) => p.name === 'Week-end');

  // Couleur posée puis changement de parcours aussitôt — dans la fenêtre
  // des 500 ms de regroupement. Le vidage doit écrire sur le parcours
  // quitté, pas sur le nouveau.
  await page.locator('#parcoursStyleTrailColor').fill('#ff0000');
  await page.locator('#parcoursStyleTrailColor').blur();
  await openFromList(page, 'Escapade');
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await expect.poll(async () => (await (await request.get(`/api/parcours/${first.id}`)).json()).parcours.style)
    .toEqual({ trail_color: '#ff0000' });
  expect((await (await request.get(`/api/parcours/${second.id}`)).json()).parcours.style).toEqual({});
  expect(errors).toEqual([]);
});

test('rendu des étapes : pastilles ou points du thème, identique au repos et en lecture', async ({ page }) => {
  const errors = collectErrors(page);
  let snap = await openReady(page);
  const [day1] = countedKeys(snap);
  const counted = snap.days.flatMap((day) => day.keys).filter((key) => snap.stopStyles[key]?.label).length;

  // Pastilles : la lecture les peint elle-même, points du thème masqués.
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await snapshot(page)).playStops.drawn).toBeGreaterThan(0);
  expect((await snapshot(page)).themePoints).toBe(false);
  await page.locator('#btnQuickStop').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(false);

  // Un seul choix d'apparence en tête de la carte des étapes. En pastilles,
  // le graphisme des points du thème (icône / vectoriel, apparition,
  // persistance) ne se voit pas : ses réglages sont masqués. Pas de bloc
  // « Graphisme des points » séparé ni d'interrupteur Icône/Vectoriel visible
  // sur /parcours.
  await openStyleSubtab(page, '#tabPoints');
  const look = (value) => page.locator(`label:has(input[name="parcoursLook"][value="${value}"])`);
  await expect(page.locator('#parcoursLookStops')).toBeChecked();
  await expect(page.locator('#parcoursLookPoints')).toBeHidden();
  await expect(page.locator('#switchPointAppear')).toBeHidden();
  await expect(page.locator('#pointsThemeBlock')).toHaveCount(0);
  await expect(page.locator('#switchIconeVectoriel')).toBeHidden();
  await expect(page.locator('#parcoursStyleSize')).toHaveAccessibleName('Taille des pastilles');

  // Icônes des caches : points du thème en mode icône, réglages des icônes
  // dans la même carte, numéro décalé selon la taille de l'icône.
  await look('icons').click();
  await expect.poll(async () => (await snapshot(page)).themePoints).toBe(true);
  await expect.poll(() => page.evaluate(async () => (await import('/static/js/index.js')).options.point.mode)).toBe('icone');
  await expect(page.locator('#parcoursLookIcons')).toBeChecked();
  await expect(page.locator('#parcoursStopsCard #iconeOptions')).toBeVisible();
  await expect(page.locator('#parcoursStopsCard #vectorielOptions')).toBeHidden();
  await expect(page.locator('#switchPointAppear')).toBeVisible();
  await expect(page.locator('#switchIconeVectoriel')).toBeHidden();
  await expect(page.locator('#parcoursStyleSize')).toHaveAccessibleName('Taille des numéros');
  await expect(page.locator('#parcoursStyleColorBy')).toHaveAccessibleName('Couleur des numéros');
  const iconBadge = (await snapshot(page)).stopStyles[day1[0]];
  const iconSize = await page.evaluate(async () => (await import('/static/js/index.js')).options.point.iconSize);
  // Coin haut-droit : au-delà de la demi-largeur de l'icône, moins le recouvrement du badge.
  expect(iconBadge.offset[0]).toBeGreaterThanOrEqual(Math.round((iconSize / 2 + iconBadge.radius * 0.45) * Math.SQRT1_2));

  // Points vectoriels : même rendu, graphisme vectoriel.
  await look('vector').click();
  await expect.poll(() => page.evaluate(async () => (await import('/static/js/index.js')).options.point.mode)).toBe('vectoriel');
  await expect(page.locator('#parcoursLookVector')).toBeChecked();
  await expect(page.locator('#parcoursStopsCard #vectorielOptions')).toBeVisible();
  await expect(page.locator('#parcoursStopsCard #iconeOptions')).toBeHidden();
  expect((await snapshot(page)).themePoints).toBe(true);
  snap = await snapshot(page);
  // Numéro dans une petite pastille, décalée en haut à droite du point.
  const badge = snap.stopStyles[day1[0]];
  expect(badge).toMatchObject({ label: '1', color: '#0072c6', radius: 8 });
  expect(badge.offset[0]).toBeGreaterThan(0);
  expect(badge.offset[1]).toBeGreaterThan(0);
  expect(snap.layer.stops).toBeGreaterThanOrEqual(counted);

  // L'étape reste survolable par son point (disque invisible).
  const [x, y] = snap.stopPixels[day1[0]];
  const box = await page.locator('#map').boundingBox();
  await page.mouse.move(box.x + x, box.y + y);
  await expect.poll(async () => (await snapshot(page)).mapHover).toContain(day1[0]);

  // Sans numéro : plus rien du plan sur les étapes, le point du thème seul.
  await page.locator('#parcoursStyleNumbers').selectOption('none');
  await expect.poll(async () => (await snapshot(page)).stopStyles[day1[0]]?.label).toBe('');
  await page.locator('#parcoursStyleNumbers').selectOption('trip');

  // Lecture en rendu thème : les numéros suivent les points qui apparaissent.
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await snapshot(page)).playStops.drawn).toBeGreaterThan(0);
  expect((await snapshot(page)).themePoints).toBe(true);
  await page.locator('#btnQuickStop').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(false);

  await look('stops').click();
  await expect.poll(async () => (await snapshot(page)).themePoints).toBe(false);
  await expect(page.locator('#parcoursLookPoints')).toBeHidden();
  await expect(page.locator('#iconeOptions')).toBeHidden();
  expect((await snapshot(page)).stopStyles[day1[0]]).toMatchObject({ label: '1', radius: 11, offset: [0, 0] });
  expect(errors).toEqual([]);
});

// Couleur par journée ou par type de cache, trait aux couleurs des journées.
const hexToRgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

test('couleur des étapes par journée ou par type ; trait aux couleurs des journées', async ({ page }) => {
  const errors = collectErrors(page);
  // GCPAR02 servi comme un DNF (la fixture n'en a pas) : pastille creuse.
  await page.route('**/api/parcours/*/inputs', async (route) => {
    const body = await (await route.fetch()).json();
    for (const stop of body.days.flatMap((day) => day.stops)) {
      if (stop.key === 'GCPAR02') Object.assign(stop, { kind: 'dnf', key: 'dnf:9003' });
    }
    await route.fulfill({ json: body });
  });
  let snap = await openReady(page);
  expect(snap.stopStyles['dnf:9003']).toMatchObject({ color: '#868e96', hollow: false });
  const [day1, day2] = countedKeys(snap);
  const [date1, date2] = snap.days.map((day) => day.date);
  await openStyleSubtab(page, '#tabPoints');
  await expect(page.locator('#parcoursStyleDayPalette')).toBeHidden();

  await page.locator('#parcoursStyleColorBy').selectOption('day');
  await expect.poll(async () => (await snapshot(page)).style.color_by).toBe('day');
  snap = await snapshot(page);
  const [c1, c2] = [snap.dayColors[date1], snap.dayColors[date2]];
  expect(c1).not.toBe(c2);
  expect(snap.stopStyles[day1[0]]).toMatchObject({ color: c1, hollow: false, textColor: '#ffffff' });
  expect(snap.stopStyles[day2[0]]).toMatchObject({ color: c2, hollow: false });
  // Palette montrée, couleurs par nature des étapes masquées (lieux et
  // bases restent réglables).
  await expect(page.locator('#parcoursStyleDayPalette')).toBeVisible();
  await expect(page.locator('#parcoursStyleDayPalette .parcours-day-swatches input')).toHaveCount(8);
  await expect(page.locator('#parcoursStyleColorFind')).toBeHidden();
  await expect(page.locator('#parcoursStyleColorPlace')).toBeVisible();
  // La liste suit : pastille de l'étape, point de couleur de la journée.
  await expect(page.locator(`.parcours-stop[data-stop-key="${day2[0]}"] .parcours-stop-index`))
    .toHaveCSS('background-color', hexToRgb(c2));
  await expect(page.locator(`.parcours-day[data-date="${date2}"] .parcours-day-dot`))
    .toHaveCSS('background-color', hexToRgb(c2));
  // Le DNF passe en creux : fond blanc, numéro de la couleur du jour.
  expect(snap.stopStyles['dnf:9003']).toMatchObject({ color: c1, hollow: true, textColor: c1 });
  const dnfBadge = page.locator('.parcours-stop[data-stop-key="dnf:9003"] .parcours-stop-index');
  await expect(dnfBadge).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(dnfBadge).toHaveCSS('color', hexToRgb(c1));

  // Par type de cache : couleurs Geocaching (traditionnelle en vert).
  await page.locator('#parcoursStyleColorBy').selectOption('type');
  await expect.poll(async () => (await snapshot(page)).stopStyles.GCPAR01?.color).toBe('#008000');
  await expect(page.locator('.parcours-day-dot')).toHaveCount(0);

  // Trait aux couleurs des journées : ligne du plan de chaque journée, trait
  // et géocacheur de la lecture ; la couleur fixe n'est plus réglable.
  await openStyleSubtab(page, '#tabParcoursTrail');
  await page.locator('#parcoursStyleTrailColorBy').selectOption('day');
  await expect.poll(async () => (await snapshot(page)).style.trail_color_by).toBe('day');
  await expect(page.locator('#parcoursStyleTrailColor')).toBeDisabled();
  snap = await snapshot(page);
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')}, ${a})`;
  expect(snap.planLineColors[date1]).toBe(rgba(c1, 0.55));
  expect(snap.planLineColors[date2]).toBe(rgba(c2, 0.55));
  await expect(page.locator(`.parcours-day[data-date="${date1}"] .parcours-day-dot`)).toHaveCount(1);
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await snapshot(page)).playStops.headColor).toBe(c1);
  await page.locator('#btnQuickStop').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(false);
  expect(errors).toEqual([]);
});

test('trait aux couleurs des modes de transport : plan, liste, lecture', async ({ page }) => {
  const errors = collectErrors(page);
  let snap = await openReady(page);
  const defaults = snap.style.mode_colors;
  expect(Object.keys(defaults)).toEqual(['walk', 'bike', 'car', 'train', 'ferry', 'plane']);
  // Une ligne par journée tant que le trait n'est pas par mode.
  expect(snap.planLegs).toEqual([]);
  await openStyleSubtab(page, '#tabParcoursTrail');
  const modeColors = page.locator('#parcoursStyleModeColors');
  await expect(modeColors).toBeHidden();

  await page.locator('#parcoursStyleTrailColorBy').selectOption('mode');
  await expect.poll(async () => (await snapshot(page)).style.trail_color_by).toBe('mode');
  await expect(modeColors).toBeVisible();
  // La couleur unique reste réglable : c'est celle de la nuit.
  await expect(page.locator('#parcoursStyleTrailColor')).toBeEnabled();
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')}, ${a})`;
  // Plan : une ligne par trajet, de la couleur de son mode — le même que
  // la ligne de trajet de la liste.
  snap = await snapshot(page);
  expect(snap.planLegs.length).toBeGreaterThan(1);
  for (const leg of snap.planLegs) expect(leg.color).toBe(rgba(defaults[leg.mode], 0.55));
  const listModes = await page.locator('.parcours-leg:not(.parcours-night)').evaluateAll((rows) => rows.map((r) => r.dataset.mode));
  expect(snap.planLegs.map((leg) => leg.mode)).toEqual(listModes);
  const first = snap.planLegs[0].mode;
  await expect(page.locator(`.parcours-leg[data-mode="${first}"] .parcours-leg-toggle i`).first())
    .toHaveCSS('color', hexToRgb(defaults[first]));

  // Couleur d'un mode changée : plan et liste suivent.
  await page.locator(`#parcoursStyleModeColors [data-mode-color="${first}"]`).fill('#ff0000');
  await expect.poll(async () => (await snapshot(page)).style.mode_colors[first]).toBe('#ff0000');
  snap = await snapshot(page);
  expect(snap.planLegs.find((leg) => leg.mode === first).color).toBe('rgba(255, 0, 0, 0.55)');
  await expect(page.locator(`.parcours-leg[data-mode="${first}"] .parcours-leg-toggle i`).first())
    .toHaveCSS('color', 'rgb(255, 0, 0)');

  // Lecture : le géocacheur prend la couleur du mode de son trajet.
  const used = new Set(snap.planLegs.map((leg) => snap.style.mode_colors[leg.mode]));
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => used.has((await snapshot(page)).playStops.headColor)).toBe(true);
  await page.locator('#btnQuickStop').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(false);

  // Couleurs par défaut ; retour à une seule couleur : une ligne par journée.
  await page.locator('#btnParcoursModeColorsReset').click();
  await expect.poll(async () => (await snapshot(page)).style.mode_colors).toEqual(defaults);
  await page.locator('#parcoursStyleTrailColorBy').selectOption('single');
  await expect.poll(async () => (await snapshot(page)).planLegs).toEqual([]);
  await expect(modeColors).toBeHidden();
  expect(errors).toEqual([]);
});

test('palette des journées modifiable : une couleur, ajout, retrait, retour aux défauts', async ({ page }) => {
  const errors = collectErrors(page);
  let snap = await openReady(page);
  const [, day2] = countedKeys(snap);
  const defaults = snap.style.day_palette;
  expect(defaults).toHaveLength(8);
  await openStyleSubtab(page, '#tabPoints');
  const palette = page.locator('#parcoursStyleDayPalette');
  const cells = palette.locator('.parcours-day-swatches input');

  // Montrée par le trait aux couleurs des journées aussi.
  await expect(palette).toBeHidden();
  await openStyleSubtab(page, '#tabParcoursTrail');
  await page.locator('#parcoursStyleTrailColorBy').selectOption('day');
  await openStyleSubtab(page, '#tabPoints');
  await expect(palette).toBeVisible();
  await page.locator('#parcoursStyleColorBy').selectOption('day');

  // Couleur de la deuxième journée : étapes, ligne du plan et liste suivent.
  await cells.nth(1).fill('#ff0000');
  await expect.poll(async () => (await snapshot(page)).stopStyles[day2[0]]?.color).toBe('#ff0000');
  snap = await snapshot(page);
  expect(snap.style.day_palette[1]).toBe('#ff0000');
  expect(Object.values(snap.planLineColors)[1]).toBe('rgba(255, 0, 0, 0.55)');
  await expect(page.locator(`.parcours-stop[data-stop-key="${day2[0]}"] .parcours-stop-index`))
    .toHaveCSS('background-color', 'rgb(255, 0, 0)');

  // Ajout : la couleur par défaut qui manque (celle remplacée par le rouge) ;
  // retrait : la dernière.
  await page.locator('#btnParcoursPaletteAdd').click();
  await expect(cells).toHaveCount(9);
  snap = await snapshot(page);
  expect(snap.style.day_palette).toHaveLength(9);
  expect(snap.style.day_palette[8]).toBe(defaults[1]);
  await page.locator('#btnParcoursPaletteRemove').click();
  await page.locator('#btnParcoursPaletteRemove').click();
  await expect(cells).toHaveCount(7);

  // Deux couleurs au moins : le retrait s'arrête.
  for (let n = 7; n > 2; n--) await page.locator('#btnParcoursPaletteRemove').click();
  await expect(cells).toHaveCount(2);
  await expect(page.locator('#btnParcoursPaletteRemove')).toBeDisabled();

  await page.locator('#btnParcoursPaletteReset').click();
  await expect(cells).toHaveCount(8);
  await expect.poll(async () => (await snapshot(page)).style.day_palette).toEqual(defaults);
  await expect(cells.nth(1)).toHaveValue(defaults[1]);
  expect(errors).toEqual([]);
});

// Lecture plus lisible : étape en cours entourée, étapes passées atténuées
// (toutes ou les journées précédentes), aperçu de la suite ; une base
// n'apparaît qu'à sa journée. Caméra fixe, relevé image par image
// (playStops) attendu dans un même prédicat.
async function playUntil(page, predicate) {
  // Relevé serré : l'envol de cœurs ne dure que la visite d'une étape (1,2 s).
  await expect.poll(async () => predicate((await snapshot(page)).playStops), { timeout: 30_000, intervals: [100] })
    .toBe(true);
}

async function stopPlayback(page) {
  await page.locator('#btnQuickStop').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(false);
}

test('lecture plus lisible : étape en cours, étapes passées, aperçu, base à sa journée', async ({ page, request }) => {
  expect((await request.put('/api/settings', { data: { parcours_playback: { camera: 'fixed' } } })).ok()).toBeTruthy();
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  expect((await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'base', name: 'Gîte', lat: 45.858, lon: 6.16, date: '2025-07-13' },
  })).status()).toBe(201);
  const errors = collectErrors(page);
  let snap = await openReady(page);
  expect(snap.style).toMatchObject({ play_current: true, play_past: 'normal', play_preview: false });
  await openStyleSubtab(page, '#tabPoints');
  await page.locator('#parcoursStylePlayPast').selectOption('dim');
  await page.locator('#parcoursStylePlayPreview').check();
  await expect.poll(async () => (await snapshot(page)).style.play_preview).toBe(true);

  // Deuxième étape du jour 1 : entourée, la première atténuée, la troisième
  // en aperçu ; la base du jour 2 n'est pas encore là.
  await page.locator('#btnQuickPreview').click();
  await playUntil(page, (p) => p.current === 'GCPAR01' && p.ring === 'GCPAR01' && p.dimmed === 1
    && p.preview === 1 && p.places === 0);
  await stopPlayback(page);

  // Journées précédentes seulement, sans anneau.
  await page.locator('#parcoursStylePlayPast').selectOption('dim_days');
  await page.locator('#parcoursStylePlayCurrent').uncheck();
  await expect.poll(async () => (await snapshot(page)).style).toMatchObject({ play_past: 'dim_days', play_current: false });
  await page.locator('#btnQuickPreview').click();
  await playUntil(page, (p) => p.current === 'GCPAR01' && p.ring === null && p.dimmed === 0);
  // Jour 2 : les trois étapes du jour 1 atténuées, la base apparue.
  await playUntil(page, (p) => p.current === 'GCPAR05' && p.dimmed === 3 && p.places === 1);
  await stopPlayback(page);

  // Rendu « points du thème » : atténuation et aperçu indisponibles.
  await page.locator('label:has(#parcoursLookVector)').click();
  await expect(page.locator('#parcoursStylePlayPast')).toBeDisabled();
  await expect(page.locator('#parcoursStylePlayPreview')).toBeDisabled();
  await expect(page.locator('#parcoursStylePlayCurrent')).toBeEnabled();
  expect(errors).toEqual([]);
});

// PF donnés (lus par « Compléter depuis geocaching.com ») : servis ici par
// les entrées du parcours. Cœur au repos et en lecture, envol de cœurs à
// l'arrivée, balise {pf}, chiffres de la fiche dans la bulle. Le modèle de
// la ligne d'infos est remis par cleanUp.
test('PF donnés : cœur sur l’étape, envol à l’arrivée, {pf}, chiffres de la fiche', async ({ page, request }) => {
  expect((await request.put('/api/settings', { data: { parcours_playback: { camera: 'fixed' } } })).ok()).toBeTruthy();
  await page.route('**/api/parcours/*/inputs', async (route) => {
    const body = await (await route.fetch()).json();
    for (const stop of body.days.flatMap((day) => day.stops)) {
      if (stop.key === 'GCPAR01') {
        Object.assign(stop, { favorite: true, favoritePoints: 1234, foundCount: 87, factsAt: '2026-11-21' });
      }
    }
    await route.fulfill({ json: body });
  });
  const errors = collectErrors(page);
  let snap = await openReady(page);
  expect(snap.style.emphasis.favorite).toMatchObject({ mark: true, symbol: 'heart', effect: 'burst' });
  expect(snap.stopStyles.GCPAR01.favorite).toBe(true);
  expect(snap.stopStyles.GCPAR02.favorite).toBe(false);
  await expect(page.locator('.parcours-stop[data-stop-key="GCPAR01"] .parcours-stop-text')).toContainText('PF donné');

  // Bulle : chiffres de la fiche, datés de la collecte.
  const box = await page.locator('.ol-viewport').boundingBox();
  const [x, y] = snap.stopPixels.GCPAR01;
  await page.mouse.click(box.x + x, box.y + y);
  const facts = page.locator('#gcPopup.is-visible .parcours-bubble[data-stop-key="GCPAR01"] .parcours-bubble-facts');
  await expect(facts).toContainText(/1\D?234 PF reçus · 87 trouvailles au 21 nov\.? 2026/);
  await page.keyboard.press('Escape');

  // Marque coupée : plus de cœur au repos.
  await openStyleSubtab(page, '#tabPoints');
  await page.locator('#parcoursEmphFavoriteMark').uncheck();
  await expect.poll(async () => (await snapshot(page)).stopStyles.GCPAR01.favorite).toBe(false);
  await expect(page.locator('#parcoursEmphFavoriteSymbol')).toBeDisabled();
  await page.locator('#parcoursEmphFavoriteMark').check();
  await expect.poll(async () => (await snapshot(page)).stopStyles.GCPAR01.favorite).toBe(true);

  // Ligne d'infos : {pf} compte les PF des trouvailles atteintes.
  await page.locator('a[href="#tabTitles"]').click();
  await page.locator('#gcCssTargetInfos').click();
  await page.locator('#inputInfosTemplate').fill('PF:{pf}');
  const line = page.locator('#spanInfosTemplate');

  // Lecture : GCPAR03 (avant GCPAR01) sans cœur ; à l'arrivée sur
  // GCPAR01, le cœur et l'envol, et {pf} passe à 1.
  await page.locator('#btnQuickPreview').click();
  await playUntil(page, (p) => p.current === 'GCPAR03' && p.favorites === 0 && p.effects.favorite === 0);
  await expect(line).toContainText('PF:0');
  await playUntil(page, (p) => p.current === 'GCPAR01' && p.favorites === 1 && p.effects.favorite === 1);
  await playUntil(page, (p) => p.current === 'GCPAR02' && p.favorites === 1 && p.effects.favorite === 0);
  await expect(line).toContainText('PF:1');
  await stopPlayback(page);

  // Effet coupé : le cœur reste, plus d'effet.
  await page.locator('a[href="#tabPoints"]').click();
  await page.locator('#parcoursEmphFavoriteEffect').selectOption('none');
  await expect.poll(async () => (await snapshot(page)).style.emphasis.favorite.effect).toBe('none');
  await expect(page.locator('#parcoursEmphFavoriteDuration')).toBeDisabled();
  await page.locator('#btnQuickPreview').click();
  await playUntil(page, (p) => p.current === 'GCPAR01' && p.favorites === 1 && p.effects.favorite === 0);
  await stopPlayback(page);
  snap = await snapshot(page);
  expect(snap.style.emphasis.favorite.mark).toBe(true);
  expect(errors).toEqual([]);
});

// Mise en avant des DNF (bloc emphasis.dnf du thème), coupée par défaut :
// symbole, halo, pastille agrandie au repos, puis effets à l'arrivée en
// lecture — onde (dessinée autour), tremblement (la pastille elle-même) —
// et aperçu animé de l'onglet Style. GCPAR02 servi comme un DNF.
test('DNF mis en avant : symbole, halo, agrandissement, effet à l’arrivée, aperçu', async ({ page, request }) => {
  expect((await request.put('/api/settings', { data: { parcours_playback: { camera: 'fixed' } } })).ok()).toBeTruthy();
  await page.route('**/api/parcours/*/inputs', async (route) => {
    const body = await (await route.fetch()).json();
    for (const stop of body.days.flatMap((day) => day.stops)) {
      if (stop.key === 'GCPAR02') Object.assign(stop, { kind: 'dnf', key: 'dnf:9003' });
    }
    await route.fulfill({ json: body });
  });
  const errors = collectErrors(page);
  let snap = await openReady(page);
  // Coupé par défaut : le DNF garde sa pastille ordinaire.
  expect(snap.style.emphasis.dnf).toMatchObject({ mark: false, halo: 'none', grow: 0, effect: 'none' });
  expect(snap.stopStyles['dnf:9003']).toMatchObject({ emphasis: ['dnf'], dnfMark: false, grow: 1 });
  expect(snap.stopStyles.GCPAR01).toMatchObject({ emphasis: [], dnfMark: false });

  await openStyleSubtab(page, '#tabPoints');
  await page.locator('#parcoursEmphDnfMark').check();
  await page.locator('#parcoursEmphDnfSymbol').selectOption('question');
  await page.locator('#parcoursEmphDnfHalo').selectOption('ring');
  await page.locator('#parcoursEmphDnfGrow').fill('40');
  await expect.poll(async () => (await snapshot(page)).stopStyles['dnf:9003'])
    .toMatchObject({ dnfMark: true, grow: 1.4 });
  snap = await snapshot(page);
  expect(snap.style.emphasis.dnf).toMatchObject({ mark: true, symbol: 'question', halo: 'ring', grow: 40 });
  // Les autres étapes ne bougent pas.
  expect(snap.stopStyles.GCPAR01).toMatchObject({ dnfMark: false, grow: 1 });
  // Aperçu : image fixe tant qu'il n'y a pas d'effet.
  expect(snap.emphasisPreviews.dnf.animating).toBe(false);

  // Onde : comptée en cours à l'arrivée sur le DNF, plus après. L'aperçu
  // de l'onglet la rejoue en boucle.
  await page.locator('#parcoursEmphDnfEffect').selectOption('wave');
  await page.locator('#parcoursEmphDnfDuration').fill('2');
  await page.locator('#parcoursEmphDnfDuration').blur();
  await expect.poll(async () => (await snapshot(page)).style.emphasis.dnf).toMatchObject({ effect: 'wave', duration: 20 });
  await expect.poll(async () => (await snapshot(page)).emphasisPreviews.dnf.animating).toBe(true);
  const frames = (await snapshot(page)).emphasisPreviews.dnf.frames;
  await expect.poll(async () => (await snapshot(page)).emphasisPreviews.dnf.frames).toBeGreaterThan(frames);
  await page.locator('#btnQuickPreview').click();
  await playUntil(page, (p) => p.current === 'GCPAR01' && p.dnfMarks === 0 && p.effects.dnf === 0);
  await playUntil(page, (p) => p.current === 'dnf:9003' && p.dnfMarks === 1 && p.effects.dnf === 1);
  await stopPlayback(page);

  // Tremblement : la pastille du DNF elle-même.
  await page.locator('#parcoursEmphDnfEffect').selectOption('shake');
  await expect.poll(async () => (await snapshot(page)).style.emphasis.dnf.effect).toBe('shake');
  await page.locator('#btnQuickPreview').click();
  await playUntil(page, (p) => p.current === 'dnf:9003' && p.effects.dnf === 1 && p.shaking === 1);
  await stopPlayback(page);
  expect(errors).toEqual([]);
});
