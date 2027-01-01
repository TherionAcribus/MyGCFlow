import { expect, test } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { importGpx } from './gpx-import.mjs';


const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'my-finds.gpx');

// Préférences globales : thème et réglages d'enregistrement vivaient dans le
// seul localStorage, donc étaient perdus au changement de navigateur ou au
// vidage du cache, alors que la langue survivait. Ces tests vérifient qu'ils
// sont désormais dans settings.json côté serveur, et que chaque écriture donne
// à l'utilisateur le même retour visuel (« Enregistré ✓ » inline).
//
// Le serveur de test écrit sa configuration dans le runtime jetable
// (MYGCFLOW_CONFIG_DIR, cf. tests/e2e/run_server.py) : rien ne touche
// %APPDATA%\MyGCFlow.

async function openReadyApp(page, url = '/') {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);

  await dismissFirstUseModal(page);
}

async function readServerSettings(page) {
  return page.evaluate(async () => (await fetch('/api/settings')).json());
}

// Remet les préférences partagées entre tests à leur valeur de départ : le
// runtime Playwright est unique pour toute la série de tests.
// `check_updates` reste à false comme dans le seed du runtime : la
// vérification de version ouvre une modale de changelog qui intercepte les
// clics (cf. tests/e2e/run_server.py).
test.afterEach(async ({ page }) => {
  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      theme: 'system',
      check_updates: false,
      date_format: 'auto',
      temperature_unit: 'c',
      // Le runtime est partagé : plusieurs tests d'ici basculent le cadrage sur
      // « personnalisé » et n'y revenaient pas. Les specs suivantes démarraient
      // alors sur une vue qui n'était plus ajustée aux données, ce qui change
      // la durée des trajets de caméra (constaté sur « le plan annonce les
      // pauses de dates »).
      map_framing: 'fit',
      map_default_center: null,
      map_default_zoom: null,
      recording: { fps: 30, bitrate_mbps: 6, slowdown_factor: 1, offline_normalization: true, file_name: '' },
    }),
  })).catch(() => {});
});


test('le thème choisi est enregistré côté serveur, pas seulement dans le navigateur', async ({ page }) => {
  await openReadyApp(page);
  await page.locator('a[href="#settings"]').click();

  await page.locator('#selectTheme').selectOption('dark');

  await expect.poll(async () => (await readServerSettings(page)).theme).toBe('dark');
  // Le miroir local reste écrit : c'est lui que lit le script anti-FOUC du
  // <head>, avant tout aller-retour réseau.
  expect(await page.evaluate(() => localStorage.getItem('mygcflow_theme'))).toBe('dark');
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
});


test('un navigateur sans miroir local reprend le thème enregistré au démarrage', async ({ page }) => {
  // Le scénario que l'ancien stockage perdait : réglé ici, retrouvé ailleurs.
  await openReadyApp(page);
  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: 'dark' }),
  }));

  await page.evaluate(() => localStorage.removeItem('mygcflow_theme'));
  await openReadyApp(page);

  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('mygcflow_theme'))).toBe('dark');
});


test('la vérification des mises à jour se règle par interrupteur, dans les deux sens', async ({ page }) => {
  // Réglage booléen passé du select Oui/Non à un form-switch : c'est
  // désormais `checked` — et non plus `value` — qui porte la préférence, des
  // deux côtés (lecture au démarrage et écriture sur `change`).
  await openReadyApp(page);
  await page.locator('a[href="#settings"]').click();

  // Le runtime démarre avec check_updates à false : l'interrupteur doit le refléter.
  const toggle = page.locator('#switchCheckVersionOnline');
  await expect(toggle).not.toBeChecked();

  await toggle.check();
  await expect.poll(async () => (await readServerSettings(page)).check_updates).toBe(true);
  await expect(page.locator('label[for="switchCheckVersionOnline"] .gc-saved-indicator.is-saved.is-visible')).toBeVisible();

  // Le retour à false doit partir aussi : un décochage qui n'écrit rien
  // laisserait la préférence bloquée sur true.
  // (Pas de rechargement de page ici : avec check_updates à true, la
  // vérification au démarrage ouvre une modale qui intercepte les clics.)
  await toggle.uncheck();
  await expect.poll(async () => (await readServerSettings(page)).check_updates).toBe(false);
});


test('changer de langue recharge la page une fois, sur l\'onglet courant', async ({ page }) => {
  // Cas courant : l'URL cible ne diffère que par son fragment (#settings). Un
  // `location.replace()` seul n'y déclencherait aucun rechargement — la page
  // resterait en français. C'est ce que garantit ce test, en plus du compte de
  // chargements.
  await openReadyApp(page);
  await page.locator('a[href="#settings"]').click();

  let loads = 0;
  page.on('load', () => { loads += 1; });

  await page.locator('#selectLanguage').selectOption('en');

  // Assertion auto-réessayée : elle ne passe qu'une fois le document retraduit
  // par le serveur rendu, donc après le rechargement.
  await expect(page.locator('label[for="selectLanguage"]')).toHaveText('Language choice');
  // L'onglet ouvert avant le changement est retrouvé après.
  expect(new URL(page.url()).hash).toBe('#settings');
  await expect(page.locator('#settings')).toHaveClass(/active/);
  await expect.poll(async () => (await readServerSettings(page)).language).toBe('en');

  // Laisser largement passer le délai de l'ancien reload de secours avant de
  // conclure qu'il n'y a bien eu qu'un chargement.
  await page.waitForTimeout(600);
  expect(loads).toBe(1);

  // La langue est partagée par toute la série de tests (settings.json du
  // runtime) : la remettre au français attendu par les autres.
  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: 'fr' }),
  }));
});


test('depuis une URL ?lang=, le rechargement n\'est pas doublé ni annulé', async ({ page }) => {
  // Le cas que l'ancien code ratait : quand l'URL cible diffère vraiment de
  // l'URL courante (ici le paramètre ?lang est retiré), `location.replace()`
  // navigue pour de bon — mais le `location.reload()` de secours programmé
  // 100 ms plus tard partait quand même. Selon la vitesse du serveur, cela
  // donnait un second chargement, ou pire : le reload annulait la navigation en
  // cours et rechargeait l'URL courante, ?lang compris, donc dans l'ancienne
  // langue. Le rendu est ralenti ci-dessous pour rendre cette course
  // reproductible.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    localStorage.setItem('selectedLanguage', 'en');
    localStorage.setItem('activeTab', 'settings');
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: 'en' }),
    });
  });
  await openReadyApp(page, '/?lang=en');
  await expect(page.locator('label[for="selectLanguage"]')).toHaveText('Language choice');
  // Base vide (runtime jetable) : l'onglet d'arrivée est forcé sur Données
  // même quand 'settings' est mémorisé — l'utilisateur y retourne par un clic.
  await page.locator('a[href="#settings"]').click();

  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.continue();
    },
  );

  let loads = 0;
  page.on('load', () => { loads += 1; });

  await page.locator('#selectLanguage').selectOption('fr');

  // La page revient bien en français : c'est la navigation vers l'URL nettoyée
  // qui aboutit, pas un rechargement de l'URL courante.
  await expect(page.locator('label[for="selectLanguage"]')).toHaveText('Choix de la langue');
  const reloaded = new URL(page.url());
  expect(reloaded.search).toBe('');
  expect(reloaded.hash).toBe('#settings');

  await page.waitForTimeout(600);
  expect(loads).toBe(1);
});


test('sans réglages vidéo enregistrés, l\'onglet ouvre quand même sur le mode MediaRecorder', async ({ page }) => {
  // L'état d'une installation neuve. Le client n'applique les réglages du
  // serveur qu'une fois `recording_configured` vrai : avant cela il garde ceux
  // de defaultValues.json, qui annonçait "images". Le mode affiché était donc
  // faux et tous les blocs `.mediarecorder-only` restaient masqués.
  await openReadyApp(page);
  await page.evaluate(async () => {
    await fetch('/api/settings/reset', { method: 'POST' });
    // Le reset remet check_updates à true, dont la modale de changelog
    // intercepterait les clics au rechargement.
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ check_updates: false }),
    });
  });
  // Sans cela, d'anciens réglages en localStorage seraient repris et
  // marqueraient les préférences comme configurées.
  await page.evaluate(() => localStorage.clear());
  await openReadyApp(page);

  expect((await readServerSettings(page)).recording_configured).toBe(false);

  await page.locator('a[href="#animation"]').click();
  await page.locator('#recordingConfigTab').click();

  await expect(page.locator('#selectRecordMode')).toHaveValue('mediarecorder');
  // Les réglages MediaRecorder doivent être atteignables, pas masqués.
  await expect(page.locator('#recordAdvancedSettings summary')).toBeVisible();
  await expect(page.locator('#selectRecordQualityProfile')).toBeVisible();
});


test('les réglages d\'enregistrement partent vers le serveur et confirment le champ modifié', async ({ page }) => {
  await openReadyApp(page);
  await page.locator('a[href="#animation"]').click();
  await page.locator('#recordingConfigTab').click();
  await page.locator('#recordAdvancedSettings summary').click();

  const fps = page.locator('#inputRecordFps');
  await fps.fill('24');
  await fps.blur();

  await expect.poll(async () => (await readServerSettings(page)).recording.fps).toBe(24);
  await expect.poll(async () => (await readServerSettings(page)).recording_configured).toBe(true);

  // L'indicateur se pose dans le <label> du champ modifié, et seulement celui-là.
  await expect(page.locator('label[for="inputRecordFps"] .gc-saved-indicator.is-saved.is-visible')).toBeVisible();
  await expect(page.locator('label[for="inputRecordBitrate"] .gc-saved-indicator.is-visible')).toHaveCount(0);

  // Cases à cocher et champs numériques annexes : leurs écouteurs enveloppent
  // changeRecordValues() au lieu de la passer nue, sinon l'objet Event
  // atterrirait dans le paramètre `field` et l'indicateur ne s'afficherait pas.
  await page.locator('#inputRecordFileName').fill('Mes vacances');
  await expect(page.locator('label[for="inputRecordFileName"] .gc-saved-indicator.is-saved.is-visible')).toBeVisible();
  await expect.poll(async () => (await readServerSettings(page)).recording.file_name).toBe('Mes vacances');

  await page.locator('#inputRecordSlowdown').fill('2');
  await expect(page.locator('label[for="inputRecordSlowdown"] .gc-saved-indicator.is-saved.is-visible')).toBeVisible();
  await expect.poll(async () => (await readServerSettings(page)).recording.slowdown_factor).toBe(2);

  // « Normaliser la vitesse » n'est actif qu'avec un ralentissement > 1.
  await page.locator('#cbRecordNormalize').uncheck();
  await expect(page.locator('label[for="cbRecordNormalize"] .gc-saved-indicator.is-saved.is-visible')).toBeVisible();
  await expect.poll(async () => (await readServerSettings(page)).recording.offline_normalization).toBe(false);
});


test('les réglages d\'enregistrement survivent à un rechargement sans localStorage', async ({ page }) => {
  await openReadyApp(page);
  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recording: { fps: 24, bitrate_mbps: 12 } }),
  }));

  await page.evaluate(() => localStorage.clear());
  await openReadyApp(page);
  await page.locator('a[href="#animation"]').click();
  await page.locator('#recordingConfigTab').click();
  await page.locator('#recordAdvancedSettings summary').click();

  await expect(page.locator('#inputRecordFps')).toHaveValue('24');
  await expect(page.locator('#inputRecordBitrate')).toHaveValue('12');
});


test('les anciens réglages restés en localStorage sont repris une seule fois', async ({ page }) => {
  await openReadyApp(page);
  // Remettre le serveur dans l'état « jamais configuré » qu'aurait un
  // settings.json antérieur à la migration. Le reset remet aussi
  // check_updates à true : on le redésactive sans toucher au bloc `recording`,
  // qui doit rester non configuré pour que la reprise se déclenche.
  await page.evaluate(async () => {
    await fetch('/api/settings/reset', { method: 'POST' });
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ check_updates: false }),
    });
  });
  await page.evaluate(() => localStorage.setItem('recordSettings', JSON.stringify({
    mode: 'mediarecorder',
    fps: 48,
    mediaRecorder: { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 9_000_000 },
    audio: { enabled: false, volume: 1 },
  })));

  await openReadyApp(page);

  await expect.poll(async () => (await readServerSettings(page)).recording.fps).toBe(48);
  await expect.poll(async () => (await readServerSettings(page)).recording.bitrate_mbps).toBe(9);
  // La clé locale disparaît : la reprise ne doit pas se rejouer à chaque
  // démarrage et écraser une valeur choisie depuis un autre navigateur.
  expect(await page.evaluate(() => localStorage.getItem('recordSettings'))).toBeNull();
});


test('le ralentissement suggéré par le suivi de performance est persisté', async ({ page }) => {
  // recording_perf.js applique ce réglage depuis un toast, hors de tout
  // événement de formulaire, via pkg.saveRecordSettings(). Tant que cette
  // fonction n'était pas exportée, l'appel était un no-op silencieux et le
  // ralentissement disparaissait au rechargement.
  await openReadyApp(page);

  const exported = await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    if (typeof app.saveRecordSettings !== 'function') return false;
    app.options.record.mediaRecorder.slowdownFactor = 3;
    app.saveRecordSettings('inputRecordSlowdown');
    return true;
  });
  expect(exported).toBe(true);

  await expect.poll(async () => (await readServerSettings(page)).recording.slowdown_factor).toBe(3);

  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recording: { slowdown_factor: 1 } }),
  }));
});


test('le centre de carte par défaut confirme dans le champ au lieu d\'un toast', async ({ page }) => {
  await openReadyApp(page);
  await page.locator('a[href="#settings"]').click();
  // Le bloc centre/zoom n'apparaît qu'en mode « Centre et zoom personnalisés »
  // (« Sur les Geocaches chargées » est le mode par défaut).
  await page.locator('#selectMapFraming').selectOption('custom');

  const combined = page.locator('#inputMapCenterCombined');
  await combined.fill('45.5, 4.5');
  await combined.blur();

  await expect(page.locator('label[for="inputMapCenterCombined"] .gc-saved-indicator.is-saved.is-visible')).toBeVisible();
  await expect.poll(async () => (await readServerSettings(page)).map_default_center)
    .toEqual([4.5, 45.5]);

  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ map_default_center: null, map_default_zoom: null }),
  }));
});


test('un centre refusé par le serveur est signalé, et la même valeur repart au deuxième essai', async ({ page }) => {
  // La sauvegarde notait la valeur comme « déjà enregistrée » sans regarder le
  // résultat : après un refus du serveur, ressaisir les mêmes chiffres passait
  // pour un non-changement et ne repartait jamais. Le centre restait absent de
  // settings.json alors que l'utilisateur venait de le retaper.
  await openReadyApp(page);
  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ map_default_center: null, map_default_zoom: null }),
  }));
  await page.locator('a[href="#settings"]').click();
  await page.locator('#selectMapFraming').selectOption('custom');

  let refuseWrites = true;
  await page.route('**/api/settings', async (route) => {
    if (refuseWrites && route.request().method() === 'PUT') {
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error": "refus simulé"}' });
      return;
    }
    await route.continue();
  });

  const combined = page.locator('#inputMapCenterCombined');
  const indicator = page.locator('label[for="inputMapCenterCombined"] .gc-saved-indicator');
  await combined.fill('45.5, 4.5');
  await combined.blur();

  // L'échec reste affiché : la valeur n'est PAS sur le disque.
  await expect(indicator).toHaveClass(/is-error/);
  expect((await readServerSettings(page)).map_default_center).toBeNull();

  refuseWrites = false;
  await combined.fill('45.5, 4.5');
  await combined.blur();

  await expect(indicator).toHaveClass(/is-saved/);
  await expect.poll(async () => (await readServerSettings(page)).map_default_center)
    .toEqual([4.5, 45.5]);

  await page.unroute('**/api/settings');
  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ map_default_center: null, map_default_zoom: null }),
  }));
});


test('« Enregistrer le cadrage » enregistre le centre dans les deux modes de saisie', async ({ page }) => {
  // Le bouton ne remplissait que les champs Latitude/Longitude. Dans le mode
  // par défaut (champ combiné), la sauvegarde lit le champ combiné resté vide :
  // le bouton effaçait donc le centre au lieu de l'enregistrer.
  await openReadyApp(page);
  await page.locator('a[href="#settings"]').click();
  await page.locator('#selectMapFraming').selectOption('custom');

  const readCenter = async () => (await readServerSettings(page)).map_default_center;

  await page.locator('#btnUseCurrentMapCenter').click();
  await expect(page.locator('#inputMapCenterCombined')).not.toHaveValue('');
  await expect.poll(readCenter).not.toBeNull();
  const fromCombined = await readCenter();

  await page.locator('label[for="latLonModeSplit"]').click();
  await page.locator('#btnUseCurrentMapCenter').click();
  await expect.poll(readCenter).toEqual(fromCombined);

  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ map_default_center: null, map_default_zoom: null }),
  }));
});


test('un zoom par défaut hors plage est signalé puis ramené dans les bornes', async ({ page }) => {
  // min/max sur un <input type="number"> colorent le champ sans rien empêcher :
  // au clavier, 99 partait tel quel vers settings.json.
  await openReadyApp(page);
  await page.locator('a[href="#settings"]').click();
  await page.locator('#selectMapFraming').selectOption('custom');

  const zoom = page.locator('#inputMapDefaultZoom');
  await zoom.fill('99');
  // Pendant la frappe, la valeur est signalée mais pas encore corrigée.
  await expect(zoom).toHaveAttribute('aria-invalid', 'true');
  await expect(zoom).toHaveValue('99');

  await zoom.blur();
  // Au blur, c'est la valeur bornée qui est enregistrée ET affichée.
  await expect(zoom).toHaveValue('22');
  await expect(zoom).toHaveAttribute('aria-invalid', 'false');
  await expect.poll(async () => (await readServerSettings(page)).map_default_zoom).toBe(22);

  await zoom.fill('-5');
  await zoom.blur();
  await expect(zoom).toHaveValue('0');
  await expect.poll(async () => (await readServerSettings(page)).map_default_zoom).toBe(0);

  // Champ vidé = plus de zoom par défaut, ce qui reste une valeur légitime.
  await zoom.fill('');
  await zoom.blur();
  await expect.poll(async () => (await readServerSettings(page)).map_default_zoom).toBeNull();

  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ map_default_center: null, map_default_zoom: null }),
  }));
});


test('le centre de carte se saisit en un champ ou en deux, au choix', async ({ page }) => {
  // Le basculement était piloté par un bouton-icône qui ajoutait une classe
  // `hide` sans style : rien ne se passait à l'écran. Ce test verrouille
  // l'échange effectif des champs dans les deux sens.
  await openReadyApp(page);
  await page.locator('a[href="#settings"]').click();
  await page.locator('#selectMapFraming').selectOption('custom');

  const combined = page.locator('#inputMapCenterCombined');
  const lat = page.locator('#inputMapCenterLat');
  const lon = page.locator('#inputMapCenterLon');

  await expect(combined).toBeVisible();
  await expect(lat).toBeHidden();

  await page.locator('label[for="latLonModeSplit"]').click();
  await expect(combined).toBeHidden();
  await expect(lat).toBeVisible();
  await expect(lon).toBeVisible();

  // Le mode affiché est celui qui compte à la sauvegarde : ici ce sont les
  // deux champs séparés qui doivent partir vers le serveur.
  await lat.fill('45.5');
  await lon.fill('4.5');
  await lon.blur();
  await expect.poll(async () => (await readServerSettings(page)).map_default_center)
    .toEqual([4.5, 45.5]);
  await expect(page.locator('label[for="inputMapCenterLat"] .gc-saved-indicator.is-saved.is-visible')).toBeVisible();

  // Retour au champ unique : il reprend la valeur enregistrée.
  await page.locator('label[for="latLonModeCombined"]').click();
  await expect(lat).toBeHidden();
  await expect(combined).toBeVisible();
  await expect(combined).toHaveValue('45.5, 4.5');

  await page.evaluate(() => fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ map_default_center: null, map_default_zoom: null }),
  }));
});


test('le format de date se règle dans les préférences et reformate les dates affichées', async ({ page }) => {
  await openReadyApp(page);
  // Les champs de date restent inaccessibles tant qu'aucune base n'est
  // chargée : l'import peuple les datepickers avec les bornes de la BDD
  // (fixture : 2026-01-01 → 2026-01-06).
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6 / 6', { timeout: 45_000 });

  // « auto » + langue fr : jj/mm/aaaa → la fin de plage s'affiche 06/01/2026.
  const endInput = page.locator('#datePickerEnd');
  await expect(endInput).toHaveValue('06/01/2026');

  await page.locator('a[href="#settings"]').click();
  const select = page.locator('#selectDateFormat');
  await expect(select).toHaveValue('auto');

  await select.selectOption('us');
  await expect.poll(async () => (await readServerSettings(page)).date_format).toBe('us');

  // La date garde son sens — le 6 janvier — mais s'affiche en mm/jj/aaaa.
  // Sans la capture préalable du changement de format, la relecture de
  // « 06/01 » en mois/jour l'aurait silencieusement changée en 1er juin.
  await page.locator('a[href="#data"]').click();
  await expect(endInput).toHaveValue('01/06/2026');

  // Retour à « auto » (fr) : jj/mm/aaaa.
  await page.locator('a[href="#settings"]').click();
  await select.selectOption('auto');
  await expect.poll(async () => (await readServerSettings(page)).date_format).toBe('auto');
  await page.locator('a[href="#data"]').click();
  await expect(endInput).toHaveValue('06/01/2026');
});


test("l'unité de température est une préférence globale relue au démarrage", async ({ page }) => {
  await openReadyApp(page);
  await page.locator('a[href="#settings"]').click();
  const select = page.locator('#selectTemperatureUnit');
  await expect(select).toHaveValue('c');

  await select.selectOption('f');
  await expect.poll(async () => (await readServerSettings(page)).temperature_unit).toBe('f');

  // Pas une préférence de session : le sélecteur est réinitialisé depuis
  // settings.json au rechargement.
  await openReadyApp(page, '/#settings');
  await expect(page.locator('#selectTemperatureUnit')).toHaveValue('f');
});


test('chaque section indique où son réglage est enregistré', async ({ page }) => {
  // /#style dans l'URL : base vide, l'app forcerait sinon le retour sur
  // l'onglet Données à chaque résolution du statut — y compris pendant une
  // attente d'assertion, ce qui masquerait les badges en cours de test.
  await openReadyApp(page, '/#style');

  // Sous-onglet actif par défaut de l'onglet Style.
  await expect(page.locator('#tabMap .gc-scope-badge.gc-scope-profile').first()).toBeVisible();
  await page.locator('a[href="#tabPoints"]').click();
  await expect(page.locator('#points .gc-scope-badge.gc-scope-profile')).toBeVisible();
  await page.locator('a[href="#tabFlash"]').click();
  await expect(page.locator('#flash .gc-scope-badge.gc-scope-profile')).toBeVisible();
  // Une seule dérogation de portée dans l'onglet Style : la durée max. du
  // tracé (inputTimeTrail), préférence globale placée dans Style > Trajet
  // pour être réglée à côté de l'aperçu. Tout le reste est du thème.
  // S'y ajoute l'ambiance du globe, visible en vue 3D seulement.
  await expect(page.locator('#style #parcours3dMapSettings .gc-scope-badge.gc-scope-global')).toHaveCount(1);
  await expect(page.locator('#style .gc-scope-badge.gc-scope-global')).toHaveCount(2);
  await page.locator('a[href="#tabTrail"]').click();
  await expect(page.locator('label[for="inputTimeTrail"] .gc-scope-badge.gc-scope-global')).toBeVisible();

  await page.locator('a[href="#settings"]').click();
  await expect(page.locator('#settings .gc-scope-badge.gc-scope-global')).toBeVisible();
  await expect(page.locator('#settings .gc-scope-badge.gc-scope-profile')).toHaveCount(0);
});
