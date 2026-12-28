// Page Parcours, lot 6 : itinéraires réels (MyGCFlow_Plan_Parcours.md § 10,
// docs/parcours.md). Aucun appel réseau : un faux serveur OSRM local (au
// format FOSSGIS, /routed-<profil>/route/v1/driving/...) répond à la place,
// et la préférence `parcours_routing.fossgis_url` pointe dessus. Chaque
// trajet y dure 30 min et passe par un détour au nord.
//
// Le cache des itinéraires (route_leg_cache) est partagé par le runtime :
// les comptes de requêtes sont donc relatifs (rechargement = 0 requête,
// « Recalculer » = une par suite de trajets).
import { expect, test } from './base-test.mjs';
import http from 'node:http';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openEnrichSection,
  openParcoursPage,
  snapshot,
  showStopsView,
} from './parcours-helpers.mjs';

let server;
let baseUrl;
let delayMs = 0;
// Décalage (en degrés de latitude) du chemin sur lequel le faux serveur
// rattache chaque étape : 0 = itinéraire qui part pile de l'étape.
let snapLat = 0;
// Paire « lon,lat » → « lon,lat » à laquelle le faux serveur répond NoRoute.
let noRoutePair = null;
const requests = [];
// Étapes reçues par le faux serveur (« lon,lat » à 6 décimales).
const seenPoints = new Set();

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push(req.url);
    const match = /\/routed-(foot|bike|car)\/route\/v1\/driving\/([^?]+)/.exec(req.url);
    const points = match ? decodeURIComponent(match[2]).split(';').map((p) => p.split(',').map(Number)) : [];
    for (const p of points) seenPoints.add(`${p[0].toFixed(6)},${p[1].toFixed(6)}`);
    const legs = points.slice(1).map((raw, i) => {
      const a = [points[i][0], points[i][1] + snapLat];
      const b = [raw[0], raw[1] + snapLat];
      const mid = [(a[0] + b[0]) / 2, Math.max(a[1], b[1]) + 0.003];
      return { distance: 2500, duration: 1800, steps: [{ geometry: { coordinates: [a, mid] } }, { geometry: { coordinates: [mid, b] } }] };
    });
    const respond = () => {
      const fmt = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
      // Le vrai service applique `radiuses` : un point plus loin du chemin
      // que le rayon est hors réseau, et NoSegment le nomme (« ... for
      // coordinate n »). Ici la distance de rattachement est snapLat,
      // uniforme — en degrés de latitude, ~111,32 km le degré.
      const radiuses = (new URL(req.url, 'http://x').searchParams.get('radiuses') || '').split(';').map(Number);
      const badIndex = radiuses.length === points.length && snapLat > 0
        ? radiuses.findIndex((r) => snapLat * 111320 > r) : -1;
      const noRoute = !!noRoutePair && points.slice(1).some((_, i) => fmt(points[i]) === noRoutePair[0] && fmt(points[i + 1]) === noRoutePair[1]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (badIndex >= 0) {
        res.end(JSON.stringify({ code: 'NoSegment', message: `Could not find a matching segment for coordinate ${badIndex}` }));
      } else {
        res.end(JSON.stringify(noRoute ? { code: 'NoRoute' } : { code: 'Ok', routes: [{ legs }] }));
      }
    };
    if (delayMs > 0) setTimeout(respond, delayMs); else respond();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test.beforeEach(async ({ page, request }) => {
  delayMs = 0;
  snapLat = 0;
  noRoutePair = null;
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  await createWeekend(request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

async function enableRouting(request, extra = {}) {
  const response = await request.put('/api/settings', {
    data: { parcours_routing: { enabled: true, provider: 'fossgis', fossgis_url: baseUrl, ...extra } },
  });
  expect(response.ok()).toBeTruthy();
}

async function openRouted(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  await expect.poll(async () => (await snapshot(page)).routing.state, { timeout: 30_000 }).toBe('ready');
  await openEnrichSection(page, 'routing');
  return snapshot(page);
}

test('itinéraires : chemins et durées réels, cache local, recalcul', async ({ page, request }) => {
  const errors = collectErrors(page);
  await enableRouting(request);
  let state = await openRouted(page);
  await expect(page.locator('#parcoursRoutingCard')).toBeVisible();
  // Samedi : deux trajets à pied d'une même suite ; dimanche : un trajet.
  expect(state.routing.requests).toBe(2);
  expect(state.routing.routed).toBe(3);
  expect(state.routing.modes).toEqual(['walk', 'walk', 'walk']);
  // Durées de l'itinéraire : départ 09:00, visite de 10 min, trajet de 30 min.
  expect(state.days[0].times.slice(0, 2)).toEqual(['09:00', '09:40']);
  await expect(page.locator('#parcoursRoutingStatus')).toContainText('3 trajets sur 3');
  // Plan au repos : les trajets suivent leurs itinéraires (chacun passe par
  // un détour au nord), pas la ligne droite d'étape en étape.
  const day1 = state.days[0].date;
  const stops1 = state.days[0].times.length;
  expect(state.planLineVertices[day1]).toBeGreaterThan(stops1);
  // Crédits du fournisseur : dans l'attribution de la carte (et la vidéo).
  expect(state.routeCredit).toContain('FOSSGIS');
  await expect(page.locator('.ol-attribution')).toContainText('FOSSGIS');

  // Rechargement : servi par le cache du serveur, aucune nouvelle requête.
  const before = requests.length;
  state = await openRouted(page);
  expect(requests.length).toBe(before);
  expect(state.routing.routed).toBe(3);

  // Recalculer : une requête par suite de trajets.
  await page.locator('#btnParcoursRoutesRecompute').click();
  await expect.poll(() => requests.length).toBe(before + 2);
  await expect.poll(async () => (await snapshot(page)).routing.state).toBe('ready');

  // Mode imposé : GCPAR01 → GCPAR02 en voiture (profil car), stationnement
  // compris — choisi sur la ligne de trajet entre les deux étapes.
  const revision = state.adjustmentRevision;
  const leg = page.locator('.parcours-leg[data-leg-key="GCPAR01>GCPAR02"]');
  await expect(leg).toHaveAttribute('data-mode', 'walk');
  // Trajets dans la vue « Étapes » (colonne étroite) ; retour ensuite à
  // « Enrichir » pour la carte Itinéraires.
  await showStopsView(page);
  await leg.locator('.parcours-leg-toggle').click();
  await leg.locator('.parcours-leg-mode[data-mode="car"]').click();
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision).toBeGreaterThan(revision);
  await expect(leg).toHaveAttribute('data-forced', 'car');
  await expect(leg).toHaveAttribute('data-mode', 'car');
  await expect.poll(() => requests.some((url) => url.includes('/routed-car/'))).toBe(true);
  await expect.poll(async () => (await snapshot(page)).routing.modes).toEqual(['walk', 'car', 'walk']);
  // GCPAR02 : 09:40 + 10 min de visite + 30 min de route + 5 min de stationnement.
  await expect.poll(async () => (await snapshot(page)).days[0].times[2]).toBe('10:25');

  // Désactivé : retour aux lignes droites et aux estimations.
  await openEnrichSection(page, 'routing');
  await page.locator('#parcoursRoutingEnabled').uncheck();
  await expect.poll(async () => (await snapshot(page)).routing.routed).toBe(0);
  await expect.poll(async () => (await snapshot(page)).planLineVertices[day1]).toBe(stops1);
  expect((await snapshot(page)).days[0].times[1]).not.toBe('09:40');
  expect(errors).toEqual([]);
});

test('réouverture : le cache serveur est relu en une requête groupée', async ({ page, request }) => {
  const errors = collectErrors(page);
  await enableRouting(request);
  await openRouted(page);

  // Tout est maintenant dans le cache serveur. À la réouverture, le cache de
  // la page est vide : une seule relecture groupée doit suffire, sans aucun
  // POST de la forme simple (qui calculerait suite par suite).
  const routeCalls = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/parcours/routes')) routeCalls.push(req.postDataJSON());
  });
  const state = await openRouted(page);
  expect(routeCalls).toHaveLength(1);
  expect(Array.isArray(routeCalls[0].batch)).toBe(true);
  expect(routeCalls[0].batch.length).toBe(2);
  // Chaque suite du week-end y est décrite profil + points.
  expect(routeCalls[0].batch.every((run) => run.profile && Array.isArray(run.waypoints))).toBe(true);
  expect(routeCalls.filter((body) => body && !Array.isArray(body.batch))).toEqual([]);
  // Tout était en cache : les trois trajets suivent leurs itinéraires comme avant.
  expect(state.routing.routed).toBe(3);
  expect(errors).toEqual([]);
});

test('trajet sans route : distingué dans la liste, puis recalculé seul', async ({ page, request }) => {
  const errors = collectErrors(page);
  const routeCalls = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/parcours/routes')) routeCalls.push(req.postDataJSON());
  });
  // Cache serveur vidé : le verdict « pas de route » ne doit pas être masqué
  // par l'itinéraire calculé dans les specs précédentes.
  await request.delete('/api/parcours/routes/cache');
  noRoutePair = ['6.121000,45.901000', '6.130000,45.905000'];  // GCPAR01 → GCPAR02
  try {
    await enableRouting(request);
    const state = await openRouted(page);
    const key = 'GCPAR01>GCPAR02';
    expect(state.routing.legStates[key]).toBe('no-route');
    expect(state.routing.legStates['GCPAR03>GCPAR01']).toBe('ready');
    const leg = page.locator(`.parcours-leg[data-leg-key="${key}"]`);
    await expect(leg).toHaveAttribute('data-route-state', 'no-route');
    await expect(leg).toContainText('pas de route');
    await expect(page.locator('.parcours-leg[data-leg-key="GCPAR03>GCPAR01"]')).toHaveAttribute('data-route-state', 'ready');

    // Le service retrouve une route : « Recalculer ce trajet » ne force que
    // ce segment (deux waypoints), sans redemander les trajets voisins.
    noRoutePair = null;
    routeCalls.length = 0;
    const providerBefore = requests.length;
    await showStopsView(page);
    await leg.locator('.parcours-leg-toggle').click();
    await leg.locator('.parcours-leg-route-recompute').click();
    await expect.poll(async () => (await snapshot(page)).routing.legStates[key], { timeout: 30_000 }).toBe('ready');
    await expect(page.locator(`.parcours-leg[data-leg-key="${key}"]`)).toHaveAttribute('data-route-state', 'ready');
    expect(routeCalls.length).toBe(1);
    expect(routeCalls[0].force).toBe(true);
    expect(routeCalls[0].waypoints.length).toBe(2);
    expect(routeCalls[0].waypoints[0][0]).toBeCloseTo(6.121, 6);
    expect(routeCalls[0].waypoints[1][0]).toBeCloseTo(6.13, 6);
    expect(requests.length).toBe(providerBefore + 1);
    expect(errors).toEqual([]);
  } finally {
    noRoutePair = null;
    await request.delete('/api/parcours/routes/cache');
  }
});

test('calcul en cours : progression affichée, annulation suspend le calcul', async ({ page, request }) => {
  const errors = collectErrors(page);
  await enableRouting(request);
  await openRouted(page);
  // Recalcul forcé avec un fournisseur lent : la progression se voit quelle
  // que soit la chaleur du cache côté serveur.
  delayMs = 800;
  await page.locator('#btnParcoursRoutesRecompute').click();
  await expect.poll(async () => (await snapshot(page)).routing.state).toBe('loading');
  await expect(page.locator('#parcoursRoutesProgress')).toBeVisible();
  await expect(page.locator('#btnParcoursRoutesCancel')).toBeVisible();
  // Après la première suite : deux trajets sur trois.
  await expect.poll(async () => (await snapshot(page)).routing.done, { timeout: 30_000 }).toBe(2);
  await expect(page.locator('#parcoursRoutingStatus')).toContainText('2 / 3');

  // Annuler pendant la seconde suite : calcul suspendu, itinéraires gardés,
  // rien ne repart sans action de l'utilisateur.
  await page.locator('#btnParcoursRoutesCancel').click();
  await expect.poll(async () => (await snapshot(page)).routing.state).toBe('cancelled');
  expect((await snapshot(page)).routing.routed).toBe(3);
  await expect(page.locator('#btnParcoursRoutesCancel')).toBeHidden();
  await expect(page.locator('#parcoursRoutesProgress')).toBeHidden();
  await page.waitForTimeout(1200);
  expect((await snapshot(page)).routing.state).toBe('cancelled');
  expect(errors).toEqual([]);
});

test('interruption : « Réessayer » reprend le calcul sans ignorer le cache', async ({ page, request }) => {
  const errors = collectErrors(page);
  const routeCalls = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/parcours/routes')) routeCalls.push(req.postDataJSON());
  });
  await enableRouting(request);
  // Un lieu à des coordonnées propres à ce test : ses trajets ne sont pas
  // dans le cache partagé, le fournisseur temporisé laisse le temps de les
  // interrompre (les suites des trajets déjà en cache passent, elles,
  // instantanément).
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const created = await request.post(`/api/parcours/${id}/places`, {
    data: { kind: 'place', name: 'Sommet', lat: 46.41, lon: 6.87, date: '2025-07-12', time: '14:00' },
  });
  expect(created.status()).toBe(201);
  // Référence prise avant l'ouverture : l'unique trajet non caché part dès
  // le début du calcul — compter après « loading » le manquerait. Délai
  // long pour laisser le temps d'interrompre pendant l'appel fournisseur.
  const providerBefore = requests.length;
  delayMs = 2500;
  await openParcoursPage(page);
  await openEnrichSection(page, 'routing');
  await expect.poll(async () => (await snapshot(page)).routing.state).toBe('loading');
  await expect.poll(async () => requests.length).toBeGreaterThan(providerBefore);
  await page.locator('#btnParcoursRoutesCancel').click();
  await expect.poll(async () => (await snapshot(page)).routing.state).toBe('cancelled');
  await expect(page.locator('#btnParcoursRoutesRetry')).toBeVisible();
  const partial = await snapshot(page);
  expect(partial.routing.routed).toBeLessThan(partial.routing.modes.length);

  const before = routeCalls.length;
  await page.locator('#btnParcoursRoutesRetry').click();
  await expect(page.locator('#btnParcoursRoutesRetry')).toBeHidden();
  await expect.poll(async () => (await snapshot(page)).routing.state, { timeout: 30_000 }).toBe('ready');
  const state = await snapshot(page);
  expect(state.routing.routed).toBe(state.routing.modes.length);
  // Reprise à l'identique : les suites renvoyées sans `force`, le cache de
  // la page gardé (contrairement à « Recalculer »).
  const sent = routeCalls.slice(before);
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.every((body) => body?.force === false)).toBe(true);
  expect(errors).toEqual([]);
});

test('geste pendant le calcul : ni relance ni doublon, les nouveaux trajets chaînent', async ({ page, request }) => {
  const errors = collectErrors(page);
  const routeCalls = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/parcours/routes')) routeCalls.push(req.postDataJSON());
  });
  await enableRouting(request);
  await openRouted(page);
  try {
    // Seuls les POST à partir du recalcul comptent : ceux de l'ouverture
    // (cache de la page vide) sont servis par le cache du serveur.
    routeCalls.length = 0;
    // Recalcul forcé avec un fournisseur lent : le calcul est long même
    // cache serveur chaud, le geste a le temps de tomber pendant la boucle.
    delayMs = 1500;
    await page.locator('#btnParcoursRoutesRecompute').click();
    await expect.poll(async () => (await snapshot(page)).routing.state).toBe('loading');
    // Pendant le calcul : mode voiture imposé sur GCPAR01 → GCPAR02. Avant
    // la garde de réentrance, ce geste tuait la boucle en vol et relançait
    // un calcul — la suite en cours, déjà partie chez le fournisseur, était
    // redemandée (doublons côté service, threads waitress occupés).
    const leg = page.locator('.parcours-leg[data-leg-key="GCPAR01>GCPAR02"]');
    await showStopsView(page);
    await leg.locator('.parcours-leg-toggle').click();
    await leg.locator('.parcours-leg-mode[data-mode="car"]').click();
    await expect.poll(async () => (await snapshot(page)).routing.state, { timeout: 30_000 }).toBe('ready');
    await expect.poll(async () => (await snapshot(page)).routing.modes).toEqual(['walk', 'car', 'walk']);
    expect((await snapshot(page)).routing.routed).toBe(3);
    // Aucun couple (profil, points) n'est demandé deux fois — le champ
    // `force` est ignoré : avec le bug, la première suite était renvoyée
    // sans force après la relance.
    const key = (body) => `${body.profile}|${JSON.stringify(body.waypoints)}`;
    const counts = new Map();
    for (const body of routeCalls) counts.set(key(body), (counts.get(key(body)) || 0) + 1);
    expect([...counts.values()].filter((n) => n > 1)).toEqual([]);
    // Exactement trois POST : les deux suites du recalcul forcé, puis la
    // suite voiture chaînée à la fin du calcul (pas de relance en vol).
    expect(routeCalls.length).toBe(3);
    expect(errors).toEqual([]);
  } finally {
    delayMs = 0;
  }
});

test('fournisseur en échec : lignes droites et message, sans boucle de tentatives', async ({ page, request }) => {
  const errors = collectErrors(page);
  const calls = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/parcours/routes')) calls.push(req.postDataJSON());
  });
  await enableRouting(request, { provider: 'ors', ors_key: '' });
  await openParcoursPage(page);
  await openEnrichSection(page, 'routing');
  await expect.poll(async () => (await snapshot(page)).routing.state, { timeout: 30_000 }).toBe('error');
  const state = await snapshot(page);
  expect(state.routing.routed).toBe(0);
  // Une seule tentative de calcul : l'échec suspend les suivantes (pas de
  // boucle de reconstructions qui relanceraient le fournisseur). La
  // relecture groupée du cache (batch), elle, part même quand le cache
  // serveur est vide — la page ne peut pas le savoir — mais elle n'est pas
  // une tentative : elle ne sollicite jamais le fournisseur.
  const afterError = calls.length;
  await page.waitForTimeout(1500);
  expect(calls.length).toBe(afterError);
  expect(calls.filter((body) => body && !Array.isArray(body.batch))).toHaveLength(1);
  await expect(page.locator('#parcoursRoutingStatus')).toContainText('openrouteservice');
  // Visible sans ouvrir la section : chaque trajet non calculé porte l'erreur,
  // et le résumé des étapes la signale aussi.
  await expect(page.locator('.parcours-leg[data-route-state="error"]')).toHaveCount(3);
  await expect(page.locator('.parcours-leg[data-route-state="error"]').first()).toContainText('erreur de calcul');
  await expect(page.locator('#parcoursSummary')).toContainText('échec des itinéraires');
  await expect(page.locator('#parcoursOrsKeyRow')).toBeVisible();
  // La clé saisie n'est jamais renvoyée par le serveur.
  await page.locator('#parcoursOrsKey').fill('cle-de-test');
  await page.locator('#btnParcoursOrsKeySave').click();
  await expect.poll(async () => (await (await request.get('/api/settings')).json()).parcours_routing.ors_key_set).toBe(true);
  expect(JSON.stringify(await (await request.get('/api/settings')).json())).not.toContain('cle-de-test');
  expect(errors).toEqual([]);
});

test('étapes hors sentier : le trait rejoint chaque cache, sentiers de randonnée réservés à openrouteservice', async ({ page, request }) => {
  const errors = collectErrors(page);
  await enableRouting(request);
  // Chaque étape rattachée à un sentier ~220 m au nord : l'itinéraire du
  // service commence et finit sur ce sentier, pas sur la cache.
  snapLat = 0.002;
  try {
    await openRouted(page);
    await page.locator('#btnParcoursRoutesRecompute').click();
    await expect.poll(async () => (await snapshot(page)).routing.state).toBe('ready');
    const fmt = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
    await expect.poll(async () => {
      const ends = Object.values((await snapshot(page)).routing.pathEnds);
      return ends.length === 3 && ends.flat().every((p) => seenPoints.has(fmt(p)));
    }).toBe(true);
    // Deux trajets consécutifs se rejoignent sur l'étape commune.
    const ends = (await snapshot(page)).routing.pathEnds;
    const into = Object.entries(ends).find(([key]) => key.endsWith('>GCPAR01'));
    expect(into).toBeTruthy();
    expect(fmt(ends['GCPAR01>GCPAR02'][0])).toBe(fmt(into[1][1]));
    // Les bouts hors sentier se font à pied : le trajet dure plus que les
    // 30 min du service.
    expect((await snapshot(page)).days[0].times[1]).not.toBe('09:40');
    // Et ils sont affichés dans la ligne du trajet : ~220 m à chaque bout,
    // soit ~440 m hors chemin au total (seuil d'affichage : 100 m).
    const legRows = page.locator('.parcours-leg:not(.parcours-night)');
    await expect(legRows.first()).toContainText(/dont \d+ m hors chemin/);
    await expect(legRows.nth(1)).toContainText(/dont \d+ m hors chemin/);

    // FOSSGIS n'a qu'un profil piéton : la case est grisée ; avec
    // openrouteservice, elle est enregistrée dans la préférence (sans clé,
    // le serveur refuse le calcul avant tout appel réseau).
    const hiking = page.locator('#parcoursRoutingHiking');
    await expect(hiking).toBeDisabled();
    await expect(page.locator('#parcoursRoutingHikingHint')).toContainText('openrouteservice');
    await page.locator('#parcoursRoutingProvider').selectOption('ors');
    await expect(hiking).toBeEnabled();
    await hiking.check();
    await expect.poll(async () => (await (await request.get('/api/settings')).json()).parcours_routing.foot_profile)
      .toBe('hiking');
    expect((await snapshot(page)).routing.hiking).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    // Itinéraires décalés gardés dans le cache partagé du runtime : oubliés.
    snapLat = 0;
    await request.delete('/api/parcours/routes/cache');
  }
});

test('étapes au-delà du rayon de rattachement : pas de route, comme openrouteservice', async ({ page, request }) => {
  const errors = collectErrors(page);
  await enableRouting(request);
  // Le faux service rattache chaque étape à un chemin ~2,2 km au nord :
  // au-delà du rayon d'1 km à pied, aucun point n'est routable — le même
  // verdict qu'openrouteservice pour une cache en mer ou sur une île,
  // là où le rattachement illimité « calculait » un trajet irreel.
  // Le cache partagé du runtime garde des itinéraires de ces trajets
  // (snapLat 0 des tests précédents) : oubliés pour forcer le calcul.
  await request.delete('/api/parcours/routes/cache');
  snapLat = 0.02;
  try {
    const state = await openRouted(page);
    expect(state.routing.routed).toBe(0);
    await expect(page.locator('.parcours-leg[data-route-state="no-route"]')).toHaveCount(3);
    // Pas d'erreur : le verdict est propre, la ligne droite reste.
    await expect(page.locator('#parcoursRoutingStatus')).not.toContainText('erreur');
    expect(errors).toEqual([]);
  } finally {
    snapLat = 0;
    await request.delete('/api/parcours/routes/cache');
  }
});

test('points de passage : le trajet est routé par tronçons et passe par chaque point', async ({ page, request }) => {
  const errors = collectErrors(page);
  await enableRouting(request);
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  // Un point de passage posé sur GCPAR01 → GCPAR02 (comme un glisser du tracé).
  const via = [6.1255, 45.904];
  const patch = await request.patch(`/api/parcours/${id}/overrides`,
    { data: { overrides: [{ key: 'leg:GCPAR01>GCPAR02', via: [via] }] } });
  expect(patch.ok()).toBeTruthy();
  const fmt = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const state = await openRouted(page);
  // Le point est un waypoint de la requête, au milieu du trajet…
  expect(seenPoints.has(fmt(via))).toBe(true);
  // … un seul trajet compté, routé, qui garde son mode.
  expect(state.routing.routed).toBe(3);
  expect(state.routing.modes).toEqual(['walk', 'walk', 'walk']);
  await expect(page.locator('#parcoursRoutingStatus')).toContainText('3 trajets sur 3');
  // Les tronçons recollés : départ et arrivée sur les étapes, le point de
  // passage sur le chemin (le faux service y passe exactement).
  const ends = state.routing.pathEnds['GCPAR01>GCPAR02'];
  expect(fmt(ends[0])).toBe(fmt(state.routing.pathEnds['GCPAR03>GCPAR01'][1]));
  const line = state.planVia.points.find((p) => p.legKey === 'GCPAR01>GCPAR02');
  expect(line.lonLat[0]).toBeCloseTo(via[0], 5);
  // Plan : deux tronçons à détour (3 sommets chacun, jonction partagée) au
  // lieu d'un seul.
  const day1 = state.days[0].date;
  expect(state.planLineVertices[day1]).toBe(3 + 5 - 1);
  expect(errors).toEqual([]);
});

test('point de passage hors des chemins du service : ligne droite, sauf choix contraire', async ({ page, request }) => {
  const errors = collectErrors(page);
  await enableRouting(request);
  const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
  const via = [6.1255, 45.904];
  const patch = await request.patch(`/api/parcours/${id}/overrides`,
    { data: { overrides: [{ key: 'leg:GCPAR01>GCPAR02', via: [via] }] } });
  expect(patch.ok()).toBeTruthy();
  // Le service rattache chaque point à un chemin ~220 m au nord : il ne
  // connaît pas le sentier où le point a été posé.
  snapLat = 0.002;
  try {
    await openRouted(page);
    await page.locator('#btnParcoursRoutesRecompute').click();
    await expect.poll(async () => (await snapshot(page)).routing.state).toBe('ready');
    const pointOf = async () => (await snapshot(page)).planVia.points.find((p) => p.legKey === 'GCPAR01>GCPAR02');
    // Automatique : relié en ligne droite (repère orange), le trajet reste
    // à pied et compté.
    await expect.poll(async () => (await pointOf())?.straight).toBe(true);
    let state = await snapshot(page);
    expect(state.routing.routed).toBe(3);
    expect(state.routing.modes).toEqual(['walk', 'walk', 'walk']);
    const day1 = state.days[0].date;
    // Ligne brisée GCPAR01 → point → GCPAR02 : 3 sommets pour ce trajet.
    const straightVertices = state.planLineVertices[day1];

    // Bulle du point : le constat, puis « Chemins » impose le service.
    await page.evaluate(async () => {
      const app = await import('/static/js/index.js');
      app.getMap().getInteractions().forEach((i) => {
        if (i instanceof ol.interaction.DoubleClickZoom) i.setActive(false);
      });
    });
    const box = await page.locator('.ol-viewport').boundingBox();
    const clickVia = async () => {
      const { pixel } = await pointOf();
      await page.mouse.click(box.x + pixel[0], box.y + pixel[1]);
      const bubble = page.locator('#gcPopup.is-visible .parcours-bubble-via');
      await expect(bubble).toBeVisible();
      return bubble;
    };
    let bubble = await clickVia();
    await expect(bubble.locator('.parcours-via-state')).toContainText('ne connaît pas de chemin');
    await expect(bubble.locator('.parcours-via-link[data-link="auto"]')).toHaveAttribute('aria-pressed', 'true');
    await bubble.locator('.parcours-via-link[data-link="route"]').click();
    await expect.poll(async () => (await pointOf())?.link).toBe('route');
    await expect.poll(async () => (await pointOf())?.straight).toBe(false);
    // Par le service : deux tronçons à détour, plus de sommets.
    await expect.poll(async () => (await snapshot(page)).planLineVertices[day1]).toBeGreaterThan(straightVertices);

    // « Ligne droite » imposée : gardée, sans redemander ses tronçons.
    bubble = await clickVia();
    await bubble.locator('.parcours-via-link[data-link="line"]').click();
    await expect.poll(async () => (await pointOf())?.link).toBe('line');
    expect((await pointOf()).straight).toBe(true);
    const saved = (await (await request.get(`/api/parcours/${id}/inputs`)).json()).overrides
      .find((o) => o.key === 'leg:GCPAR01>GCPAR02');
    expect(saved.via).toEqual([[...via, 'line']]);
    await expect.poll(async () => (await snapshot(page)).planLineVertices[day1]).toBe(straightVertices);
    expect(errors).toEqual([]);
  } finally {
    snapLat = 0;
    await request.delete('/api/parcours/routes/cache');
  }
});
