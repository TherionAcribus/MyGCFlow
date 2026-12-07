// Page Parcours : visites lues sur un GPS Garmin (gps_visits.py,
// parcours_gps_panel.mjs, docs/parcours.md « Visites du GPS »). Le serveur
// e2e cherche le GPS dans `<runtime>/gps` (MYGCFLOW_GPS_ROOTS, run_server.py)
// au lieu des vrais lecteurs : le spec y dépose un faux dossier `Garmin/`
// (journal en UTF-16 + PQ chargée) et le retire en sortie.
//
// Fixture my-finds-parcours.gpx : le 12/07, ordre des logs GCPAR03, GCPAR01,
// GCPAR02 (retenu sans autre indice). Le GPS dit l'inverse.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
} from './parcours-helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GPS_ROOT = path.join(process.env.MYGCFLOW_E2E_RUNTIME, 'gps');
const GARMIN = path.join(GPS_ROOT, 'Garmin');

// Heures UTC ; le parcours est réglé sur UTC+2 (heure d'été de Paris).
const VISITS = [
  'GCPAR02,2025-07-12T08:00Z,Found it,"Premier arrêt"',
  'GCPAR01,2025-07-12T08:40Z,Found it,""',
  'GCPAR03,2025-07-12T09:30Z,Found it,"TFTC, merci"',
  // Trouvée sur le GPS, absente du My Finds : située par la PQ du GPS.
  'GCGPS01,2025-07-12T10:15Z,Found it,""',
  // Trouvée, absente partout : sans position.
  'GCGPS02,2025-07-13T09:00Z,Found it,""',
  // DNF situé par la PQ.
  'GCGPS03,2025-07-13T10:00Z,Didn\'t find it,"Pas trouvé"',
  'GCPAR05,2025-07-13T11:00Z,Write note,""',
].join('\r\n') + '\r\n';

const PQ = '<?xml version="1.0" encoding="utf-8"?>'
  + '<gpx xmlns="http://www.topografix.com/GPX/1/0" version="1.0" xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">'
  + '<wpt lat="45.9080" lon="6.1350"><name>GCGPS01</name><type>Geocache|Traditional Cache</type>'
  + '<groundspeak:cache><groundspeak:name>Le lavoir</groundspeak:name><groundspeak:type>Traditional Cache</groundspeak:type></groundspeak:cache></wpt>'
  + '<wpt lat="45.8570" lon="6.1680"><name>GCGPS03</name><type>Geocache|Unknown Cache</type>'
  + '<groundspeak:cache><groundspeak:name>L\'énigme du port</groundspeak:name><groundspeak:type>Unknown Cache</groundspeak:type></groundspeak:cache></wpt>'
  + '</gpx>';

function plugGps() {
  fs.mkdirSync(path.join(GARMIN, 'GPX'), { recursive: true });
  fs.writeFileSync(path.join(GARMIN, 'geocache_visits.txt'),
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(VISITS, 'utf16le')]));
  fs.writeFileSync(path.join(GARMIN, 'GPX', 'vacances.gpx'), PQ, 'utf8');
}

// Traces du GPS : celle du samedi en cours (Current), une archive d'une
// autre semaine (jamais proposée) et une archive au nom libre le dimanche.
function plugTracks() {
  const gpx = path.join(GARMIN, 'GPX');
  fs.mkdirSync(path.join(gpx, 'Current'), { recursive: true });
  fs.mkdirSync(path.join(gpx, 'Archive'), { recursive: true });
  fs.copyFileSync(path.join(HERE, 'fixtures', 'parcours-trace.gpx'), path.join(gpx, 'Current', 'Current.gpx'));
  fs.copyFileSync(path.join(HERE, 'fixtures', 'parcours-trace-avant.gpx'),
    path.join(gpx, 'Archive', '2025-07-05 08.00.00 Day.gpx'));
  const points = Array.from({ length: 61 }, (_, i) => {
    const at = new Date(Date.UTC(2025, 6, 13, 8, i)).toISOString().replace('.000', '');
    return `<trkpt lat="${(45.855 + i * 0.0001).toFixed(6)}" lon="${(6.165 + i * 0.0001).toFixed(6)}"><time>${at}</time></trkpt>`;
  }).join('');
  fs.writeFileSync(path.join(gpx, 'Archive', 'Tour du lac.gpx'),
    `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Tour du lac</name><trkseg>${points}</trkseg></trk></gpx>`);
}

function unplugGps() {
  fs.rmSync(GARMIN, { recursive: true, force: true });
}

async function clearVisits(request) {
  expect((await request.delete('/api/parcours/gps/visits')).ok()).toBeTruthy();
}

test.beforeEach(async ({ page, request }) => {
  unplugGps();
  await clearVisits(request);
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
});

test.afterEach(async ({ request }) => {
  unplugGps();
  await clearVisits(request);
  await cleanUp(request);
});

async function openWeekend(page, request) {
  const parcours = await createWeekend(request);
  const patched = await request.patch(`/api/parcours/${parcours.id}`, { data: { utc_offset_minutes: 120 } });
  expect(patched.ok()).toBeTruthy();
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  return parcours;
}

test('GPS branché : heures du GPS, caches absentes du My Finds, oubli', async ({ page, request }) => {
  const errors = collectErrors(page);
  await openWeekend(page, request);
  const before = await snapshot(page);
  expect(before.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  await openEnrichSection(page, 'gps');
  await expect(page.locator('#parcoursGpsHint')).toHaveText('Aucune visite de GPS importée.');

  // GPS absent : on l'explique, rien n'est importé.
  await page.locator('#btnParcoursGpsRead').click();
  await expect(page.locator('#parcoursGpsStatus')).toContainText('Aucun GPS Garmin détecté');

  plugGps();
  // Suivi de la tâche ralenti : la lecture est trop rapide ici pour voir
  // passer le bloc de progression autrement.
  await page.route('**/tasks/*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });
  await page.locator('#btnParcoursGpsRead').click();
  await expect(page.locator('#parcoursGpsProgress')).toBeVisible();
  await expect(page.locator('#parcoursGpsProgressTitle'))
    .toHaveText('Garmin : 7 visites lues (5 trouvailles, 1 DNF)');
  await expect(page.locator('#btnParcoursGpsRead')).toBeDisabled();
  await expect(page.locator('#btnParcoursGpsRead .parcours-gps-read-spinner')).toBeVisible();
  if (process.env.VISUAL_OUT) await page.locator('#parcoursGpsCard').screenshot({ path: `${process.env.VISUAL_OUT}/parcours-gps-reading.png` });
  // Étapes calées par cette lecture : surlignées un instant dans la liste.
  await expect(page.locator('.parcours-stop[data-stop-key="GCPAR02"]')).toHaveClass(/is-gps-new/);
  await expect(page.locator('#parcoursGpsProgress')).toHaveClass(/is-done/);
  if (process.env.VISUAL_OUT) await page.locator('.parcours-area-enrich').locator('..').screenshot({ path: `${process.env.VISUAL_OUT}/parcours-gps-done.png` });
  // Puis le bloc s'efface, le bilan reste.
  await expect(page.locator('#parcoursGpsProgress')).toBeHidden();
  await expect(page.locator('#parcoursGpsResult')).toBeVisible();
  await expect(page.locator('#parcoursGpsResultText')).toHaveText(/^7 visites lues, 7 nouvelles, 2 caches situées grâce aux fichiers du GPS, 5 étapes mises à jour$/);
  await expect(page.locator('#btnParcoursGpsRead')).toBeEnabled();
  if (process.env.VISUAL_OUT) await page.locator('#parcoursGpsCard').screenshot({ path: `${process.env.VISUAL_OUT}/parcours-gps-result.png` });
  await page.unroute('**/tasks/*');
  await expect.poll(async () => Object.keys((await snapshot(page)).gps.times).length).toBe(5);

  const after = await snapshot(page);
  // Ordre et heures du GPS (UTC+2), la cache lue sur le GPS à sa place.
  expect(after.days[0].keys).toEqual(['GCPAR02', 'GCPAR01', 'GCPAR03', 'GCGPS01']);
  expect(after.days[0].times).toEqual(['10:00', '10:40', '11:30', '12:15']);
  expect(after.days[0].reasons).toEqual(['gps', 'gps', 'gps', 'gps']);
  expect(after.gps.times).toEqual({
    GCPAR02: '10:00', GCPAR01: '10:40', GCPAR03: '11:30', GCGPS01: '12:15', 'dnf:gps:GCGPS03:2025-07-13': '12:00',
  });
  expect(after.gps.stops.sort()).toEqual(['GCGPS01', 'dnf:gps:GCGPS03:2025-07-13']);
  expect(after.gps.unplaced).toEqual(['GCGPS02']);
  expect(after.gps.visits.count).toBe(7);
  expect(after.days[1].keys).toContain('dnf:gps:GCGPS03:2025-07-13');

  const row = page.locator('.parcours-stop[data-stop-key="GCGPS01"]');
  await expect(row).toHaveAttribute('data-gps', '');
  await expect(row).toContainText('Le lavoir');
  await expect(row).toContainText('lue sur le GPS');
  await expect(page.locator('#parcoursGpsHint'))
    .toHaveText('5 étapes à l’heure du GPS · 2 lues sur le GPS seulement');
  await expect(page.locator('#parcoursGpsUnplaced')).toBeVisible();
  await expect(page.locator('#parcoursGpsUnplaced')).toContainText('GCGPS02');

  // Relire le même GPS n'ajoute rien.
  await page.locator('#btnParcoursGpsRead').click();
  await expect(page.locator('.gcm-toast.show').filter({ hasText: 'aucune nouvelle' })).toBeVisible();
  expect((await snapshot(page)).gps.visits.count).toBe(7);

  // Oublier les visites : confirmation, puis retour à l'ordre des logs.
  await page.locator('#btnParcoursGpsClear').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).gps.visits?.count).toBe(0);
  const cleared = await snapshot(page);
  expect(cleared.days[0].keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect(cleared.gps.stops).toEqual([]);
  await expect(page.locator('#btnParcoursGpsClear')).toBeHidden();
  expect(errors).toEqual([]);
});

test('fichier choisi à la main, sans GPS branché', async ({ page, request }) => {
  await openWeekend(page, request);
  await openEnrichSection(page, 'gps');
  await page.locator('#parcoursGpsInput').setInputFiles({
    name: 'geocache_visits.txt',
    mimeType: 'text/plain',
    buffer: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(VISITS, 'utf16le')]),
  });
  await expect.poll(async () => Object.keys((await snapshot(page)).gps.times).length).toBe(3);
  // Sans GPS branché, rien ne situe GCGPS01 ni GCGPS03 : sans position.
  const p = await snapshot(page);
  expect(p.gps.stops).toEqual([]);
  expect(p.gps.unplaced.sort()).toEqual(['GCGPS01', 'GCGPS02', 'GCGPS03']);

  // Un fichier qui n'est pas un journal : refusé, rien ne change.
  await page.locator('#parcoursGpsInput').setInputFiles({
    name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('bonjour\nle monde'),
  });
  await expect(page.locator('.gcm-toast.show').filter({ hasText: 'journal de visites Garmin' })).toBeVisible();
  expect((await snapshot(page)).gps.visits.count).toBe(7);
});

test('traces du GPS : proposées après la lecture, ajoutées au parcours', async ({ page, request }) => {
  const errors = collectErrors(page);
  plugGps();
  plugTracks();
  await openWeekend(page, request);
  await openEnrichSection(page, 'gps');
  await page.locator('#btnParcoursGpsRead').click();
  // Après les visites : les traces du GPS aux dates du parcours sont proposées.
  const offer = page.locator('#parcoursGpsTracksOffer');
  await expect(offer).toBeVisible();
  await expect(page.locator('#parcoursGpsTracksOfferText')).toContainText('2 traces aux dates du parcours');
  await offer.locator('#btnParcoursGpsTracksOffer').click();
  await expect(offer).toBeHidden();

  // Section Traces GPS ouverte, les deux traces listées et cochées ;
  // l'archive de l'autre semaine n'y est pas.
  await expect(page.locator('details[data-enrich-key="tracks"]')).toHaveAttribute('open', '');
  const items = page.locator('#parcoursGpsTracksList [data-gps-track]');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Current.gpx');
  await expect(items.nth(0)).toContainText('09:30 →');   // 07:30 UTC, heure locale UTC+2
  await expect(items.nth(1)).toContainText('Tour du lac.gpx');
  await expect(page.locator('#parcoursGpsTracksList input:checked')).toHaveCount(2);
  if (process.env.VISUAL_OUT) await page.locator('#parcoursTracksCard').screenshot({ path: `${process.env.VISUAL_OUT}/parcours-gps-tracks.png` });

  // N'en garder qu'une, puis l'autre : le bouton suit les cases.
  await items.nth(1).locator('input').uncheck();
  await expect(page.locator('#btnParcoursGpsTracksAddLabel')).toHaveText('Ajouter 1 trace au parcours');
  await page.locator('#btnParcoursGpsTracksAdd').click();
  await expect.poll(async () => (await snapshot(page)).tracks.map((track) => track.name)).toEqual(['Balade du samedi']);
  await expect(items.nth(0)).toHaveAttribute('data-status', 'imported');
  await expect(items.nth(0)).toContainText('déjà ajoutée');
  await expect(items.nth(0).locator('input')).toBeDisabled();
  await expect(page.locator('#parcoursGpsTracksDetail')).toHaveText('1 trace ajoutée');

  await page.locator('#btnParcoursGpsTracksAdd').click();
  await expect.poll(async () => (await snapshot(page)).tracks.map((track) => track.name).sort())
    .toEqual(['Balade du samedi', 'Tour du lac']);
  await expect(page.locator('#btnParcoursGpsTracksAdd')).toBeHidden();
  // La trace calée sert la reconstruction comme une trace ajoutée à la main.
  expect(Object.keys((await snapshot(page)).trackTimes).length).toBeGreaterThan(0);

  // Relire le GPS ne propose plus rien.
  await page.locator('#btnParcoursGpsRead').click();
  await expect(page.locator('#parcoursGpsResult')).toBeVisible();
  expect((await snapshot(page)).gps.offer).toBe(0);
  await expect(offer).toBeHidden();
  expect(errors).toEqual([]);
});

test('traces du GPS : sans GPS branché, on le dit', async ({ page, request }) => {
  await openWeekend(page, request);
  await openEnrichSection(page, 'tracks');
  await page.locator('#btnParcoursGpsTracksFind').click();
  await expect(page.locator('#parcoursGpsTracksTitle')).toContainText('Aucun GPS Garmin détecté');
  await expect(page.locator('#btnParcoursGpsTracksAdd')).toBeHidden();
  await page.locator('#btnParcoursGpsTracksClose').click();
  await expect(page.locator('#parcoursGpsTracks')).toBeHidden();
});
