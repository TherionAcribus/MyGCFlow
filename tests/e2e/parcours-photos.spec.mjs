// Page Parcours, lot 4 : photos (MyGCFlow_Plan_Parcours.md § 8,
// docs/parcours.md) ; lot 8 : onglet Photos, réglages par photo (§ 14). Fixtures tests/e2e/fixtures/parcours-photos/ :
// - telephone.jpg : iPhone, géolocalisée à ~15 m de GCPAR01, 12/07/2025 11:20 ;
// - appareil.jpg  : Canon EOS 80D, sans GPS, 13/07/2025 08:00 (horloge fausse) ;
// - sans-exif.png : rien ;
// - boitier-a.jpg, boitier-b.jpg : deux Canon EOS 80D, numéros de série
//   083021000111 et 083021000222, 13/07/2025 08:00, sans GPS ;
// - decale-1.jpg, decale-2.jpg, decale-3.jpg : OLYMPUS TG-6 sans GPS,
//   12/07/2025 03:02, 03:21, 03:44 — horloge 6 h en retard (générées par
//   Pillow : Make, Model et DateTimeOriginal seulement).
// Le runtime e2e range les photos dans son propre dossier de données ; elles
// partent avec leur parcours (cleanUp, parcours-helpers.mjs).
import { expect, test } from './base-test.mjs';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  createWeekend,
  deleteAllParcours,
  importFixture,
  openParcoursPage,
  snapshot,
  openFromList,
} from './parcours-helpers.mjs';
import { importGpx } from './gpx-import.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PHOTOS = path.join(HERE, 'fixtures', 'parcours-photos');
const files = ['telephone.jpg', 'appareil.jpg', 'sans-exif.png'].map((name) => path.join(PHOTOS, name));
const RUNTIME = process.env.MYGCFLOW_E2E_RUNTIME;

function mp4Names() {
  try {
    return readdirSync(path.join(RUNTIME, 'video')).filter((name) => name.endsWith('.mp4'));
  } catch (_) {
    return [];
  }
}

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
}

async function openPhotosTab(page) {
  await page.locator('a[href="#photos"]').click();
  await expect(page.locator('#photos')).toHaveClass(/active/);
}


test('photos : rattachement par position, heure comme ancre, rattachement manuel, recalage', async ({ page, request }) => {
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await expect(page.locator('#parcoursPhotosCard')).toBeVisible();
  await expect(page.locator('#parcoursPhotosEmpty')).toBeHidden();

  await page.locator('#parcoursPhotoInput').setInputFiles(files);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(3);
  await expect(page.locator('.parcours-photo-thumb')).toHaveCount(3);
  let state = await snapshot(page);
  const { photos: listed } = await (await request.get(`/api/parcours/${parcours.id}/inputs`)).json();
  const id = (name) => listed.find((p) => p.name === name).id;

  // Téléphone géolocalisé : rattachée à GCPAR01, son heure cale l'étape.
  const phone = state.photos.find((p) => p.id === id('telephone.jpg'));
  expect(phone.match).toMatchObject({ key: 'GCPAR01', source: 'gps' });
  const day1 = state.days[0];
  expect(day1.times[day1.keys.indexOf('GCPAR01')]).toBe('11:20');
  expect(day1.reasons[day1.keys.indexOf('GCPAR01')]).toBe('photo');
  await expect(page.locator('.parcours-stop[data-stop-key="GCPAR01"]')).toContainText('1 photo');
  // Appareil sans GPS, horloge non recalée : rien ; sans EXIF : rien.
  expect(state.photos.find((p) => p.id === id('appareil.jpg')).match).toEqual({ key: null, source: null });
  expect(state.photos.find((p) => p.id === id('sans-exif.png')).match).toEqual({ key: null, source: null });
  await expect(page.locator('.parcours-camera[data-camera="Canon EOS 80D"]')).toContainText('supposée juste');

  // Non rattachée : le détail dit pourquoi (sans position, loin de toute
  // visite en heure) et propose l'étape la plus proche, rattachée d'un clic.
  await page.locator(`.parcours-photo-thumb[data-photo-id="${id('sans-exif.png')}"]`).click();
  await expect(page.locator('.parcours-photo-unlinked')).toContainText('Ni heure ni position');
  await expect(page.locator('.parcours-photo-suggest')).toHaveCount(0);
  await page.locator(`.parcours-photo-thumb[data-photo-id="${id('appareil.jpg')}"]`).click();
  await expect(page.locator('.parcours-photo-unlinked')).toContainText('Prise à 08:00, sans position');
  const suggest = page.locator('.parcours-photo-suggest');
  const proposed = await suggest.getAttribute('data-stop-key');
  expect(proposed).toBeTruthy();
  await suggest.click();
  await expect.poll(async () => (await snapshot(page)).photos.find((p) => p.id === id('appareil.jpg')).match)
    .toEqual({ key: proposed, source: 'manual' });
  await expect(page.locator('.parcours-photo-unlinked')).toHaveCount(0);

  // Rattachement manuel de la photo de l'appareil à GCPAR04.
  await page.locator('#parcoursPhotoStop').selectOption('GCPAR04');
  await expect.poll(async () => (await snapshot(page)).photos.find((p) => p.id === id('appareil.jpg')).match)
    .toEqual({ key: 'GCPAR04', source: 'manual' });

  // GCPAR04 à 10:30 (heure épinglée) : l'horloge de l'appareil se cale dessus
  // (08:00 → 10:30, +150 min).
  await request.patch(`/api/parcours/${parcours.id}/overrides`,
    { data: { overrides: [{ key: 'GCPAR04', pinnedTime: '10:30' }] } });
  await openReady(page);
  await openPhotosTab(page);
  await page.locator(`.parcours-photo-thumb[data-photo-id="${id('appareil.jpg')}"]`).click();
  await expect(page.locator('.parcours-photo-calibrate')).toContainText('+2 h 30');
  await page.locator('.parcours-photo-calibrate').click();
  await expect.poll(async () => (await snapshot(page)).cameras).toEqual([{ camera: 'Canon EOS 80D', offsetMinutes: 150 }]);
  await expect(page.locator('.parcours-camera[data-camera="Canon EOS 80D"]')).toContainText('recalée (+2 h 30)');
  state = await snapshot(page);
  expect(state.photoStops).toEqual({ GCPAR01: [id('telephone.jpg')], GCPAR04: [id('appareil.jpg')] });

  // Supprimer la photo sans EXIF : demande de confirmation, annulable.
  await page.locator(`.parcours-photo-thumb[data-photo-id="${id('sans-exif.png')}"]`).click();
  await page.locator('.parcours-photo-delete').click();
  const modal = page.locator('.gcm-confirm-modal.show');
  await expect(modal).toBeVisible();
  await modal.locator('[data-gcm-role="cancel"]').click();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page)).photos.length).toBe(3);
  await expect(page.locator('#parcoursPhotoDetail')).toBeVisible();
  await page.locator('.parcours-photo-delete').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).photos.length).toBe(2);
  expect(errors).toEqual([]);
});

test('grille : par journée, filtres, sélection de plusieurs photos et actions groupées', async ({ page, request }) => {
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(files);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(3);
  const { photos: listed } = await (await request.get(`/api/parcours/${parcours.id}/inputs`)).json();
  const id = (name) => listed.find((p) => p.name === name).id;
  const thumb = (name) => page.locator(`.parcours-photo-thumb[data-photo-id="${id(name)}"]`);
  const matchOf = async (name) => (await snapshot(page)).photos.find((p) => p.id === id(name));
  const bulk = page.locator('#parcoursPhotoBulk');

  // Une journée par date de prise de vue, les photos sans heure à la fin.
  await expect(page.locator('.parcours-photo-day')).toHaveCount(3);
  await expect(page.locator('.parcours-photo-day').nth(0)).toHaveAttribute('data-date', '2025-07-12');
  await expect(page.locator('.parcours-photo-day').nth(2)).toContainText('Sans date');
  await expect(bulk).toBeHidden();
  // Rangée par étape : la photo du téléphone sous GCPAR01 (son numéro dans
  // la liste, l'ancre de la photo peut le déplacer), pastille « position » ;
  // les deux autres dans une section « non rattachée ».
  const section = (key) => page.locator(`.parcours-photo-section[data-stop-key="${key}"]`);
  await expect(section('GCPAR01').locator('.parcours-photo-section-index')).toHaveText(/^\d+$/);
  await expect(section('GCPAR01').locator(`[data-photo-id="${id('telephone.jpg')}"] .parcours-photo-source-badge`))
    .toHaveAttribute('data-source', 'gps');
  await expect(page.locator('.parcours-photo-section.is-loose')).toHaveCount(2);
  await expect(page.locator('.parcours-photo-section.is-loose').first()).toContainText('1 photo non rattachée');
  await expect(thumb('appareil.jpg').locator('.parcours-photo-source-badge')).toHaveCount(0);

  // Filtre « non rattachées » : l'appareil non recalé et la photo sans EXIF.
  const filter = (name) => page.locator(`#parcoursPhotoFilters [data-photo-filter="${name}"]`);
  await expect(filter('unlinked')).toHaveText('Non rattachées (2)');
  await filter('unlinked').click();
  await expect(filter('unlinked')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.parcours-photo-thumb')).toHaveCount(2);
  await expect(thumb('telephone.jpg')).toHaveCount(0);

  // Ctrl + clic sur les deux, puis rattachées d'un coup à GCPAR04.
  await thumb('appareil.jpg').click({ modifiers: ['Control'] });
  await thumb('sans-exif.png').click({ modifiers: ['Control'] });
  await expect(bulk).toBeVisible();
  await expect(bulk).toContainText('2 photos sélectionnées');
  await expect(page.locator('#parcoursPhotoDetail')).toBeHidden();
  await bulk.locator('.parcours-photo-bulk-stop').selectOption('GCPAR04');
  await expect.poll(async () => (await matchOf('appareil.jpg')).match).toEqual({ key: 'GCPAR04', source: 'manual' });
  expect((await matchOf('sans-exif.png')).match).toEqual({ key: 'GCPAR04', source: 'manual' });
  // Rattachées : elles sortent du filtre, la sélection avec elles.
  await expect(page.locator('.parcours-photo-thumb')).toHaveCount(0);
  await expect(page.locator('#parcoursPhotos')).toContainText('Aucune photo dans ce filtre.');
  await expect(bulk).toBeHidden();

  // Toutes : rattachées à la main, les deux rejoignent la section de GCPAR04,
  // dans la journée de l'étape — la photo sans heure comprise.
  await filter('all').click();
  await expect(page.locator('.parcours-photo-day')).toHaveCount(2);
  await expect(section('GCPAR04').locator('.parcours-photo-thumb')).toHaveCount(2);
  await expect(section('GCPAR04').locator('.parcours-photo-source-badge[data-source="manual"]')).toHaveCount(2);
  await expect(page.locator('.parcours-photo-section.is-loose')).toHaveCount(0);
  // Le détail s'ouvre sous la vignette cliquée, dans la grille de son étape,
  // et la suit d'une section à l'autre ; refermé, il reprend sa place.
  const detail = page.locator('#parcoursPhotoDetail');
  await thumb('appareil.jpg').click();
  await expect(section('GCPAR04').locator('.parcours-photo-grid > #parcoursPhotoDetail.is-inline')).toBeVisible();
  await thumb('telephone.jpg').click();
  await expect(section('GCPAR01').locator('.parcours-photo-grid > #parcoursPhotoDetail.is-inline')).toBeVisible();
  await thumb('telephone.jpg').click();
  await expect(detail).toBeHidden();
  await expect(page.locator('#parcoursPhotos #parcoursPhotoDetail')).toHaveCount(0);
  // Maj + clic sélectionne la plage depuis le dernier clic.
  await thumb('telephone.jpg').click();
  await expect(page.locator('#parcoursPhotoDetail')).toBeVisible();
  await thumb('sans-exif.png').click({ modifiers: ['Shift'] });
  await expect(page.locator('.parcours-photo-thumb.is-selected')).toHaveCount(3);
  await expect(page.locator('#parcoursPhotoDetail')).toBeHidden();
  // Masquées d'un coup (une seule requête), puis « Montrer » seul actif.
  const patches = [];
  page.on('request', (req) => { if (req.method() === 'PATCH' && req.url().endsWith('/photos')) patches.push(req.url()); });
  await bulk.locator('.parcours-photo-bulk-hide').click();
  await expect.poll(async () => (await snapshot(page)).photos.every((p) => p.hidden)).toBe(true);
  expect(patches).toHaveLength(1);
  await expect(bulk.locator('.parcours-photo-bulk-hide')).toBeDisabled();
  await expect(bulk.locator('.parcours-photo-bulk-show')).toBeEnabled();
  await expect(filter('hidden')).toHaveText('Masquées (3)');

  // « Tout sélectionner » d'une journée, puis un clic simple vide la sélection.
  await page.locator('.parcours-photo-bulk-clear').click();
  await expect(bulk).toBeHidden();
  await page.locator('.parcours-photo-day').nth(1).locator('.parcours-photo-day-select').click();
  await expect(page.locator('.parcours-photo-thumb.is-selected')).toHaveCount(2);
  await expect(thumb('appareil.jpg')).toHaveClass(/is-selected/);
  // « Sélectionner » d'une étape : ses seules photos.
  await page.locator('.parcours-photo-bulk-clear').click();
  await section('GCPAR01').locator('.parcours-photo-section-select').click();
  await expect(page.locator('.parcours-photo-thumb.is-selected')).toHaveCount(1);
  await expect(thumb('telephone.jpg')).toHaveClass(/is-selected/);
  await thumb('telephone.jpg').click();
  await expect(bulk).toBeHidden();

  // Suppression groupée, après confirmation.
  await thumb('appareil.jpg').click({ modifiers: ['Control'] });
  await expect(bulk).toContainText('2 photos sélectionnées');
  await bulk.locator('.parcours-photo-bulk-delete').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).photos.map((p) => p.id)).toEqual([id('sans-exif.png')]);
  await expect(bulk).toBeHidden();
  await expect(page.locator('#parcoursPhotoDetail')).toBeHidden();
  expect(errors).toEqual([]);
});

test('appareil sans GPS recalé : situé par la trace, rattaché à l’étape ou proposé en lieu', async ({ page, request }) => {
  // Trace du samedi (parcours-trace.gpx) : pause à GCPAR01 de 09:05 à
  // 09:17 UTC ; à 09:50 UTC, en chemin à ~350 m de toute étape. Fuseau
  // fixé à UTC+2.
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  expect((await request.patch(`/api/parcours/${parcours.id}`, { data: { utc_offset_minutes: 120 } })).ok()).toBeTruthy();
  const trace = path.join(HERE, 'fixtures', 'parcours-trace.gpx');
  expect((await request.post(`/api/parcours/${parcours.id}/tracks`, {
    multipart: { track: { name: 'trace.gpx', mimeType: 'application/gpx+xml', buffer: readFileSync(trace) } },
  })).ok()).toBeTruthy();
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(files[1]);   // Canon, 13/07 08:00, sans GPS
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);
  const photoState = async () => (await snapshot(page)).photos[0];
  const { id } = await photoState();
  const thumb = page.locator(`.parcours-photo-thumb[data-photo-id="${id}"]`);

  // Horloge non recalée, heure supposée juste (13/07, hors de la trace du
  // samedi) : pas située, le détail dit pourquoi et propose de la recaler.
  expect(await photoState()).toMatchObject({ match: { key: null, source: null }, trackPosition: null });
  await thumb.click();
  await expect(page.locator('.parcours-photo-track-hint')).toContainText('recalez-la');

  // Recalée sur 09:10 UTC (11:10 locale) : située à GCPAR01 par la trace.
  const camera = page.locator('.parcours-camera[data-camera="Canon EOS 80D"]');
  const recaler = async (minutes) => {
    await camera.locator('.parcours-camera-offset').fill(String(minutes));
    await camera.locator('.parcours-camera-apply').click();
  };
  await recaler(-1250);
  await expect.poll(async () => (await photoState()).match).toMatchObject({ key: 'GCPAR01', source: 'track' });
  expect((await photoState()).trackPosition).not.toBeNull();
  expect((await snapshot(page)).photoStops).toEqual({ GCPAR01: [id] });
  await expect(thumb).toHaveAttribute('title', /\(trace\)/);
  await thumb.click();
  await expect(page.locator('#parcoursPhotoInfo')).toContainText('située par la trace GPS');
  await expect(page.locator('.parcours-photo-track-hint')).toHaveCount(0);
  await expect(page.locator('#parcoursPhotoPlaces')).toBeHidden();

  // 09:50 UTC : en chemin, loin des étapes — proposée comme lieu.
  await recaler(-1210);
  await expect.poll(async () => (await photoState()).match).toEqual({ key: null, source: null });
  await expect(page.locator('#parcoursPhotoPlaces')).toBeVisible();
  await expect(page.locator(`.parcours-photo-place[data-photo-ids="${id}"]`)).toBeVisible();
  // Le détail dit pourquoi (distance à l'étape la plus proche), propose de la
  // rattacher en un clic et renvoie au lieu proposé.
  const detail = page.locator('#parcoursPhotoDetail');
  if (!(await detail.isVisible())) await thumb.click();
  await expect(detail).toBeVisible();
  await expect(page.locator('.parcours-photo-unlinked')).toContainText(/À \d+ m de l’étape la plus proche/);
  await expect(page.locator('.parcours-photo-unlinked')).toContainText('plus bas');
  await expect(page.locator('.parcours-photo-suggest')).toBeVisible();

  // Hors des heures de la trace (13/07) : plus située, le détail le dit
  // (resté ouvert, il suit le recalage).
  await recaler(0);
  await expect.poll(async () => (await photoState()).trackPosition).toBeNull();
  await expect(detail).toBeVisible();
  await expect(page.locator('.parcours-photo-track-hint')).toContainText('hors des heures');
  expect(errors).toEqual([]);
});

test('photos en chemin : le géocacheur s’arrête à la position de la photo le temps de la montrer', async ({ page, request }) => {
  // Appareil recalé sur 09:50 UTC : situé par la trace entre GCPAR01 et
  // GCPAR02, à ~350 m de toute étape — rattaché à rien.
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  expect((await request.patch(`/api/parcours/${parcours.id}`, { data: { utc_offset_minutes: 120 } })).ok()).toBeTruthy();
  const trace = path.join(HERE, 'fixtures', 'parcours-trace.gpx');
  expect((await request.post(`/api/parcours/${parcours.id}/tracks`, {
    multipart: { track: { name: 'trace.gpx', mimeType: 'application/gpx+xml', buffer: readFileSync(trace) } },
  })).ok()).toBeTruthy();
  expect((await request.put(`/api/parcours/${parcours.id}/cameras`,
    { data: { camera: 'Canon EOS 80D', offsetMinutes: -1210 } })).ok()).toBeTruthy();
  const sent = await request.post(`/api/parcours/${parcours.id}/photos`, {
    multipart: { photo: { name: 'appareil.jpg', mimeType: 'image/jpeg', buffer: readFileSync(files[1]) } },
  });
  const { photo } = await sent.json();
  await openReady(page);
  await openPhotosTab(page);
  const state = await snapshot(page);
  expect(state.photos[0]).toMatchObject({ match: { key: null, source: null } });
  expect(state.photos[0].trackPosition).not.toBeNull();
  // Option coupée (défaut) : pas de créneau, proposée comme lieu.
  expect(state.photoSlots).toEqual([]);
  await expect(page.locator('#parcoursPhotoPlacesHint')).toContainText('pas montrées dans la vidéo');
  const before = state.timeline.quanta;

  // Option cochée : un créneau en chemin, sur le trajet GCPAR01 → GCPAR02.
  await page.locator('#parcoursPhotoEnRoute').check();
  await expect.poll(async () => (await page.request.get(`/api/parcours/${parcours.id}`).then((r) => r.json()))
    .parcours.photo_display.en_route).toBe(true);
  await expect.poll(async () => (await snapshot(page)).photoSlots.length).toBe(1);
  const after = await snapshot(page);
  const [slot] = after.photoSlots;
  expect(slot).toMatchObject({ photoId: photo.id, route: true, stop: null });
  expect(after.timeline.quanta).toBe(before + 15);
  await expect(page.locator('#parcoursPhotoPlacesHint')).toContainText('montrées en chemin');
  // Préchargée comme une photo d'étape : miniature d'office, pleine taille
  // attendue avant un enregistrement (jusqu'au 2026-11-23, ni l'une ni
  // l'autre : elle pouvait manquer dans la vidéo).
  await expect.poll(async () => (await snapshot(page)).photosThumbs).toBe(1);
  expect(await page.evaluate(() => window.parcoursPhotosReady())).toBe(true);
  expect((await snapshot(page)).photosMissing).toBe(0);

  // En lecture : arrêté au point de la photo pendant tout le créneau, la
  // carte postale peinte ; reparti après.
  await page.locator('#btnQuickPreview').click();
  await page.evaluate(async () => (await import('/static/js/index.js')).setPreviewPaused(true));
  await expect.poll(async () =>
    page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState())).toBe('paused');
  const seek = (q) => page.evaluate(async (target) =>
    (await import('/static/js/index.js')).seekAnimationToDate(new Date(2000, 0, 1 + target)), q);
  const headAt = async (q) => {
    await seek(q);
    return (await snapshot(page)).head;
  };
  for (const q of [Math.ceil(slot.fromQ) + 1, Math.floor(slot.toQ) - 1]) {
    const head = await headAt(q);
    expect(head.lon).toBeCloseTo(slot.at[0], 6);
    expect(head.lat).toBeCloseTo(slot.at[1], 6);
  }
  await seek(Math.ceil(slot.fromQ) + 5);
  await expect.poll(async () => (await snapshot(page)).photoCards.map((c) => c.photoId)).toContain(photo.id);
  const later = await headAt(Math.floor(slot.toQ) + 4);
  expect(Math.abs(later.lon - slot.at[0]) + Math.abs(later.lat - slot.at[1])).toBeGreaterThan(1e-5);
  await page.locator('#btnQuickStop').click();
  expect(errors).toEqual([]);
});

test('recalage par une paire : la photo du téléphone prise au même moment donne le décalage', async ({ page, request }) => {
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(files);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(3);
  const { photos: listed } = await (await request.get(`/api/parcours/${parcours.id}/inputs`)).json();
  const canon = listed.find((p) => p.name === 'appareil.jpg').id;     // Canon, 13/07 08:00, sans GPS
  const phone = listed.find((p) => p.name === 'telephone.jpg').id;    // iPhone géolocalisé, 12/07 11:20

  // La photo du téléphone et celle sans EXIF n'ont pas le bouton.
  await page.locator(`.parcours-photo-thumb[data-photo-id="${phone}"]`).click();
  await expect(page.locator('.parcours-photo-pair-open')).toHaveCount(0);

  // Photo de l'appareil : le téléphone est proposé comme référence.
  await page.locator(`.parcours-photo-thumb[data-photo-id="${canon}"]`).click();
  await page.locator('.parcours-photo-pair-open').click();
  const pair = page.locator('#parcoursPhotoPair');
  await expect(pair).toBeVisible();
  await expect(pair.locator('.parcours-photo-pair-option')).toHaveCount(1);
  await expect(pair.locator('.parcours-photo-pair-apply')).toHaveCount(0);
  await pair.locator(`.parcours-photo-pair-option[data-photo-id="${phone}"]`).click();
  // 13/07 08:00 → 12/07 11:20 : −20 h 40.
  await expect(pair.locator('.parcours-photo-pair-result')).toHaveText('Décalage de Canon EOS 80D : −20 h 40');
  await pair.locator('.parcours-photo-pair-apply').click();
  await expect.poll(async () => (await snapshot(page)).cameras).toEqual([{ camera: 'Canon EOS 80D', offsetMinutes: -1240 }]);
  await expect(pair).toBeHidden();
  // Heure de confiance désormais : rattachée par l'heure à GCPAR01, où le
  // téléphone l'a précédée.
  await expect.poll(async () => (await snapshot(page)).photos.find((p) => p.id === canon).match)
    .toEqual({ key: 'GCPAR01', source: 'time' });

  // « Annuler » referme le sélecteur sans rien changer.
  await page.locator('.parcours-photo-pair-open').click();
  await expect(pair).toBeVisible();
  await pair.locator('.parcours-photo-pair-cancel').click();
  await expect(pair).toBeHidden();
  expect(errors).toEqual([]);
});

test('deux boîtiers du même modèle : une horloge chacun, et le recalage du modèle en repli', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(
    [files[1], path.join(PHOTOS, 'boitier-a.jpg'), path.join(PHOTOS, 'boitier-b.jpg')]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(3);
  const MODEL = 'Canon EOS 80D';
  const A = `${MODEL}#083021000111`;
  const B = `${MODEL}#083021000222`;
  const row = (key) => page.locator(`.parcours-camera[data-camera="${key}"]`);
  await expect(page.locator('.parcours-camera')).toHaveCount(3);
  await expect(row(A)).toContainText('Canon EOS 80D (n° 083021000111) : heure de l’appareil, supposée juste');

  // Boîtier A recalé : B n'en hérite pas.
  await row(A).locator('.parcours-camera-offset').fill('150');
  await row(A).locator('.parcours-camera-apply').click();
  await expect.poll(async () => (await snapshot(page)).cameras).toEqual([{ camera: A, offsetMinutes: 150 }]);
  await expect(row(A)).toContainText('recalée (+2 h 30)');
  await expect(row(B)).toContainText('supposée juste');

  // Le modèle (photo sans numéro de série) recalé : B en hérite, A garde le sien.
  await row(MODEL).locator('.parcours-camera-offset').fill('60');
  await row(MODEL).locator('.parcours-camera-apply').click();
  await expect(row(B)).toContainText('recalée comme le modèle (+1 h 00)');
  await expect(row(B).locator('.parcours-camera-clear')).toHaveCount(0);
  await expect(row(A)).toContainText('recalée (+2 h 30)');
  expect(errors).toEqual([]);
});

test('recalage proposé : un appareil resté 6 h en retard, recalé d’un clic', async ({ page, request }) => {
  // decale-1..3.jpg : OLYMPUS TG-6 sans GPS, prises à 09:02, 09:21 et 09:44 le
  // 12/07 (GCPAR03, GCPAR01, GCPAR02) mais horodatées 6 h plus tôt.
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput')
    .setInputFiles(['decale-1.jpg', 'decale-2.jpg', 'decale-3.jpg'].map((name) => path.join(PHOTOS, name)));
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(3);
  expect((await snapshot(page)).photos.map((p) => p.match.key)).toEqual([null, null, null]);

  const camera = page.locator('.parcours-camera[data-camera="OLYMPUS TG-6"]');
  const proposal = camera.locator('.parcours-camera-suggestion');
  await expect(proposal).toContainText('+6 h 00');
  await expect(proposal).toContainText('3 photos sur 3');
  await expect(proposal).toContainText('heure d’été');
  // Le détail d'une de ses photos y renvoie. Ouvert sur la première vignette
  // d'une rangée de trois, il se loge après la rangée entière, pas au milieu.
  await page.locator('.parcours-photo-thumb').first().click();
  await expect(page.locator('.parcours-photo-offset-hint')).toContainText('+6 h 00');
  expect(await page.evaluate(() => {
    const box = document.getElementById('parcoursPhotoDetail');
    const cells = [...box.parentNode.querySelectorAll('.parcours-photo-thumb')];
    return box.previousElementSibling === cells.at(-1) && cells.length === 3;
  })).toBe(true);
  // Légende en cours de saisie : un envoi qui se termine redessine toute la
  // grille (le détail y est déplacé) sans lui faire perdre focus ni texte.
  const caption = page.locator('#parcoursPhotoCaption');
  await caption.click();
  await caption.pressSequentially('Plage');
  // Sans EXIF : n'ancre aucune étape, les heures du parcours ne bougent pas.
  await page.locator('#parcoursPhotoInput').setInputFiles(files[2]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(4);
  await expect(page.locator('.parcours-photo-thumb')).toHaveCount(4);
  await expect(caption).toBeFocused();
  await expect(caption).toHaveValue('Plage');

  // Ignorée : elle disparaît (détail compris) pour la session…
  await proposal.locator('.parcours-camera-suggest-dismiss').click();
  await expect(proposal).toHaveCount(0);
  await expect(page.locator('.parcours-photo-offset-hint')).toHaveCount(0);
  // … et revient à l'ouverture suivante de la page ; appliquée, les trois
  // photos se rattachent et la proposition s'efface.
  await openReady(page);
  await openPhotosTab(page);
  await proposal.locator('.parcours-camera-suggest-apply').click();
  await expect.poll(async () => (await snapshot(page)).cameras).toEqual([{ camera: 'OLYMPUS TG-6', offsetMinutes: 360 }]);
  // Les trois de l'Olympus (la photo sans EXIF reste libre).
  await expect.poll(async () => (await snapshot(page)).photos.filter((p) => p.match.key).length).toBe(3);
  await expect(camera).toContainText('recalée (+6 h 00)');
  await expect(proposal).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('carte : la photo ouverte marquée sur le plan, son étape choisie d’un clic sur la carte', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  // Deux clics au même pixel feraient un double-clic (zoom) ; un cran de zoom
  // arrière éloigne les étapes des bords (cf. parcours-map-actions.spec.mjs).
  await page.evaluate(async () => {
    const map = (await import('/static/js/index.js')).getMap();
    map.getInteractions().forEach((i) => {
      if (i instanceof ol.interaction.DoubleClickZoom) i.setActive(false);
    });
    const view = map.getView();
    await new Promise((resolve) => {
      map.once('moveend', resolve);
      view.setZoom(view.getZoom() - 1);
    });
    map.renderSync();
  });
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(files);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(3);
  const { photos: listed } = await (await request.get(`/api/parcours/${(await snapshot(page)).selectedId}/inputs`)).json();
  const id = (name) => listed.find((p) => p.name === name).id;
  const thumb = (name) => page.locator(`.parcours-photo-thumb[data-photo-id="${id(name)}"]`);
  const focus = async () => (await snapshot(page)).photoFocus;
  const matchOf = async (name) => (await snapshot(page)).photos.find((p) => p.id === id(name)).match;
  const clickStop = async (key) => {
    const pixel = (await snapshot(page)).stopPixels[key];
    const box = await page.locator('.ol-viewport').boundingBox();
    await page.mouse.click(box.x + pixel[0], box.y + pixel[1]);
  };

  // Téléphone géolocalisé : anneau sur GCPAR01, repère et trait.
  await thumb('telephone.jpg').click();
  await expect.poll(focus).toMatchObject({ id: id('telephone.jpg'), stopKey: 'GCPAR01', drawn: ['link', 'photo', 'ring'] });
  // Appareil sans position ni étape : rien à marquer.
  await thumb('appareil.jpg').click();
  await expect.poll(focus).toMatchObject({ id: id('appareil.jpg'), stopKey: null, drawn: [] });

  // « Sur la carte », puis un clic sur GCPAR05 : rattachée à la main, sans
  // bulle ; l'anneau la suit.
  const pick = page.locator('.parcours-photo-pick');
  await pick.click();
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  expect((await snapshot(page)).stopPicking).toBe(true);
  await clickStop('GCPAR05');
  await expect.poll(() => matchOf('appareil.jpg')).toEqual({ key: 'GCPAR05', source: 'manual' });
  expect((await snapshot(page)).stopPicking).toBe(false);
  await expect(page.locator('#gcPopup.is-visible')).toHaveCount(0);
  await expect(page.locator('#parcoursPhotoStop')).toHaveValue('GCPAR05');
  await expect(pick).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(focus).toMatchObject({ stopKey: 'GCPAR05', drawn: ['ring'] });

  // Échap renonce.
  await pick.click();
  await expect.poll(async () => (await snapshot(page)).stopPicking).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await snapshot(page)).stopPicking).toBe(false);
  await expect(pick).toHaveAttribute('aria-pressed', 'false');

  // Une sélection se rattache de même, d'un seul clic (photo ouverte + Ctrl+clic).
  await thumb('sans-exif.png').click({ modifiers: ['Control'] });
  await expect(page.locator('#parcoursPhotoBulk')).toContainText('2 photos sélectionnées');
  await page.locator('.parcours-photo-bulk-pick').click();
  await clickStop('GCPAR04');
  await expect.poll(() => matchOf('sans-exif.png')).toEqual({ key: 'GCPAR04', source: 'manual' });
  expect(await matchOf('appareil.jpg')).toEqual({ key: 'GCPAR04', source: 'manual' });

  // Quitter l'onglet Photos efface le marquage ; y revenir le remet.
  await thumb('telephone.jpg').click();
  await expect.poll(focus).toMatchObject({ stopKey: 'GCPAR01' });
  await page.locator('#mainTabs a[href="#data"]').click();
  await expect.poll(focus).toBeNull();
  await openPhotosTab(page);
  await expect.poll(focus).toMatchObject({ stopKey: 'GCPAR01' });
  expect(errors).toEqual([]);
});

test('ordre des photos : glisser dans une étape, vers une autre étape, ou « avant / après » — sans doublon', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(files);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(3);
  const { photos: listed } = await (await request.get(`/api/parcours/${(await snapshot(page)).selectedId}/inputs`)).json();
  const id = (name) => listed.find((p) => p.name === name).id;
  const thumb = (name) => page.locator(`.parcours-photo-thumb[data-photo-id="${id(name)}"]`);
  const stopPhotos = async (key) => (await snapshot(page)).photoStops[key] || [];
  // Avant le correctif, glisser une vignette la renvoyait comme fichier
  // déposé : une copie à 320 px s'ajoutait au parcours.
  const uploads = [];
  page.on('request', (req) => { if (req.method() === 'POST' && /\/photos$/.test(req.url())) uploads.push(req.url()); });
  const drag = async (from, to, { after = false } = {}) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2, { steps: 3 });
    await page.mouse.move(b.x + b.width * (after ? 0.8 : 0.2), b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
  };

  // Deux photos dans GCPAR04 : ordre de prise de vue (la sans heure après).
  await thumb('appareil.jpg').click({ modifiers: ['Control'] });
  await thumb('sans-exif.png').click({ modifiers: ['Control'] });
  await page.locator('.parcours-photo-bulk-stop').selectOption('GCPAR04');
  await expect.poll(() => stopPhotos('GCPAR04')).toEqual([id('appareil.jpg'), id('sans-exif.png')]);
  await page.locator('.parcours-photo-bulk-clear').click();

  // Glissée avant l'autre : nouvel ordre de lecture, et le relâcher n'ouvre
  // pas le détail.
  await drag(thumb('sans-exif.png'), thumb('appareil.jpg'));
  await expect.poll(() => stopPhotos('GCPAR04')).toEqual([id('sans-exif.png'), id('appareil.jpg')]);
  await expect(page.locator('#parcoursPhotoDetail')).toBeHidden();

  // « Avant » / « Après » du détail.
  await thumb('appareil.jpg').click();
  await expect(page.locator('.parcours-photo-rank')).toHaveText('2 / 2');
  await expect(page.locator('.parcours-photo-move-next')).toBeDisabled();
  await page.locator('.parcours-photo-move-prev').click();
  await expect.poll(() => stopPhotos('GCPAR04')).toEqual([id('appareil.jpg'), id('sans-exif.png')]);
  await expect(page.locator('.parcours-photo-rank')).toHaveText('1 / 2');
  await expect(page.locator('.parcours-photo-move-prev')).toBeDisabled();
  await thumb('appareil.jpg').click();
  await expect(page.locator('#parcoursPhotoDetail')).toBeHidden();

  // Venue d'une autre étape (GCPAR01, par sa position) : déposée après
  // l'appareil, rattachée à la main à GCPAR04, à cette place.
  await drag(thumb('telephone.jpg'), thumb('appareil.jpg'), { after: true });
  await expect.poll(async () => (await snapshot(page)).photos.find((p) => p.id === id('telephone.jpg')).match)
    .toEqual({ key: 'GCPAR04', source: 'manual' });
  await expect.poll(() => stopPhotos('GCPAR04'))
    .toEqual([id('appareil.jpg'), id('telephone.jpg'), id('sans-exif.png')]);

  // Sélection de deux photos : saisie sur l'une d'elles, les deux partent en
  // bloc, dans l'ordre de la grille ; un compteur suit le pointeur.
  await thumb('telephone.jpg').click({ modifiers: ['Control'] });
  await thumb('sans-exif.png').click({ modifiers: ['Control'] });
  const a = await thumb('sans-exif.png').boundingBox();
  const b = await thumb('appareil.jpg').boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2, { steps: 3 });
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height / 2, { steps: 8 });
  await expect(page.locator('.parcours-photo-drag-count')).toHaveText('2');
  await expect(page.locator('.parcours-photo-thumb.is-dragging')).toHaveCount(2);
  await page.mouse.up();
  await expect(page.locator('.parcours-photo-drag-count')).toHaveCount(0);
  await expect.poll(() => stopPhotos('GCPAR04'))
    .toEqual([id('telephone.jpg'), id('sans-exif.png'), id('appareil.jpg')]);
  await page.locator('.parcours-photo-bulk-clear').click();

  // Saisie hors de la sélection : seule la vignette saisie part.
  await thumb('telephone.jpg').click({ modifiers: ['Control'] });
  await drag(thumb('appareil.jpg'), thumb('telephone.jpg'));
  await expect.poll(() => stopPhotos('GCPAR04'))
    .toEqual([id('appareil.jpg'), id('telephone.jpg'), id('sans-exif.png')]);
  await page.locator('.parcours-photo-bulk-clear').click();

  expect(uploads).toEqual([]);
  expect((await snapshot(page)).photos).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('glisser vers une étape sans photo : elle paraît pendant le glisser et reçoit la photo, filtre compris', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(files);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(3);
  const { photos: listed } = await (await request.get(`/api/parcours/${(await snapshot(page)).selectedId}/inputs`)).json();
  const id = (name) => listed.find((p) => p.name === name).id;
  const thumb = (name) => page.locator(`.parcours-photo-thumb[data-photo-id="${id(name)}"]`);
  const section = (key) => page.locator(`.parcours-photo-section[data-stop-key="${key}"]`);
  const stopPhotos = async (key) => (await snapshot(page)).photoStops[key] || [];
  // Saisie, puis cible cherchée PENDANT le glisser : les étapes vides
  // n'ont pas de place au repos.
  const dragToSection = async (from, key) => {
    const a = await from.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2, { steps: 3 });
    await expect(section(key)).toBeVisible();
    await section(key).scrollIntoViewIfNeeded();
    const b = await section(key).locator('.parcours-photo-section-head').boundingBox();
    await page.mouse.move(b.x + b.width / 3, b.y + b.height / 2, { steps: 8 });
    await expect(section(key)).toHaveClass(/is-drop-target/);
    await page.mouse.up();
  };

  // GCPAR03 n'a aucune photo : sa section existe, masquée au repos.
  expect(await stopPhotos('GCPAR03')).toEqual([]);
  await expect(section('GCPAR03')).toHaveClass(/is-empty/);
  await expect(section('GCPAR03')).toBeHidden();
  await dragToSection(thumb('telephone.jpg'), 'GCPAR03');
  await expect.poll(async () => (await snapshot(page)).photos.find((p) => p.id === id('telephone.jpg')).match)
    .toEqual({ key: 'GCPAR03', source: 'manual' });
  await expect.poll(() => stopPhotos('GCPAR03')).toEqual([id('telephone.jpg')]);
  await expect(section('GCPAR03')).toBeVisible();
  await expect(section('GCPAR03')).not.toHaveClass(/is-empty/);
  await expect(thumb('telephone.jpg')).toBeVisible();
  await expect(page.locator('.parcours-photo-section.is-empty:visible')).toHaveCount(0);

  // Deux photos ordonnées à la main dans GCPAR04, puis le téléphone en
  // favorite : sous le filtre « Favorites », GCPAR04 paraît vide pendant le
  // glisser ; le dépôt ajoute la photo en fin, sans faire perdre leur rang
  // aux photos que le filtre cache.
  await thumb('appareil.jpg').click({ modifiers: ['Control'] });
  await thumb('sans-exif.png').click({ modifiers: ['Control'] });
  await page.locator('.parcours-photo-bulk-stop').selectOption('GCPAR04');
  await expect.poll(() => stopPhotos('GCPAR04')).toEqual([id('appareil.jpg'), id('sans-exif.png')]);
  await page.locator('.parcours-photo-bulk-clear').click();
  await thumb('telephone.jpg').click({ modifiers: ['Control'] });
  await page.locator('.parcours-photo-bulk-favorite').click();
  await expect.poll(async () => (await snapshot(page)).photos.find((p) => p.id === id('telephone.jpg')).favorite)
    .toBe(true);
  await page.locator('.parcours-photo-bulk-clear').click();
  await page.locator('#parcoursPhotoFilters [data-photo-filter="favorite"]').click();
  await expect(section('GCPAR04')).toBeHidden();
  await dragToSection(thumb('telephone.jpg'), 'GCPAR04');
  await expect.poll(() => stopPhotos('GCPAR04'))
    .toEqual([id('appareil.jpg'), id('sans-exif.png'), id('telephone.jpg')]);
  await page.locator('#parcoursPhotoFilters [data-photo-filter="all"]').click();
  await expect(section('GCPAR04').locator('.parcours-photo-thumb')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('étape choisie retirée du parcours : la photo suit le rattachement automatique, puis la retrouve', async ({ page, request }) => {
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(files[0]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);
  const [{ id }] = (await snapshot(page)).photos;
  const matchOf = async () => (await snapshot(page)).photos[0].match;
  const thumb = page.locator(`.parcours-photo-thumb[data-photo-id="${id}"]`);

  // Rattachée à la main à GCPAR04, que l'on retire ensuite du parcours.
  await thumb.click();
  await page.locator('#parcoursPhotoStop').selectOption('GCPAR04');
  await expect.poll(matchOf).toEqual({ key: 'GCPAR04', source: 'manual' });
  const exclude = (excluded) => request.patch(`/api/parcours/${parcours.id}/overrides`,
    { data: { overrides: [{ key: 'GCPAR04', excluded }] } });
  await exclude(true);
  await openReady(page);
  await openPhotosTab(page);
  // Plus « non rattachée » : la position la rend à GCPAR01, l'étape
  // disparue reste signalée et choisie dans la liste.
  await expect.poll(matchOf).toMatchObject({ key: 'GCPAR01', source: 'gps', lostKey: 'GCPAR04' });
  await expect(thumb).toHaveAttribute('title', /retirée du parcours/);
  await thumb.click();
  await expect(page.locator('#parcoursPhotoStop')).toHaveValue('GCPAR04');
  await expect(page.locator('#parcoursPhotoStop option[value="GCPAR04"]')).toHaveText('Étape retirée du parcours');
  await expect(page.locator('.parcours-photo-lost')).toBeVisible();

  // Réincluse : la photo retrouve son étape.
  await exclude(false);
  await openReady(page);
  await openPhotosTab(page);
  await expect.poll(matchOf).toEqual({ key: 'GCPAR04', source: 'manual' });
  await thumb.click();
  await expect(page.locator('.parcours-photo-lost')).toHaveCount(0);

  // Retirée de nouveau, « Automatique » oublie l'étape choisie.
  await exclude(true);
  await openReady(page);
  await openPhotosTab(page);
  await thumb.click();
  await page.locator('#parcoursPhotoStop').selectOption('');
  await expect.poll(async () => (await snapshot(page)).photos[0].stopKey).toBe(null);
  const match = await matchOf();
  expect(match).toMatchObject({ key: 'GCPAR01', source: 'gps' });
  expect(match.lostKey).toBeUndefined();
  await expect(page.locator('.parcours-photo-lost')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('lecture et vidéo : étapes à photos plus longues, carte postale filmée sans bloquer l’export', async ({ page, request }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  const before = (await snapshot(page)).timeline.quanta;
  await page.locator('#parcoursPhotoInput').setInputFiles(files[0]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);
  const state = await snapshot(page);
  // Une photo : 15 quanta de plus à l'écran.
  expect(state.timeline.quanta).toBe(before + 15);
  // La miniature est chargée d'office ; la pleine taille n'arrive que quand
  // la tête de lecture approche du créneau de la photo, et est libérée
  // après son passage (préchargement fenêtré + éviction : `photosLoaded`
  // retombe à 0 une fois la lecture finie — la carte peinte est relevée
  // pendant la lecture, ci-dessous).
  await expect.poll(async () => (await snapshot(page)).photosThumbs).toBe(1);

  expect((await request.put('/api/settings', { data: { parcours_animation: { rhythm_mode: 'rate', days_per_second: 20 } } })).ok())
    .toBeTruthy();
  await openReady(page);
  // Relevé des cartes peintes à chaque image de la lecture (le créneau
  // d'une photo dure ~0,9 s à ce rythme : trop court pour un sondage).
  await page.evaluate(() => {
    const seen = new Set();
    window.__seenPhotoCards = seen;
    const watch = () => {
      for (const card of window.getParcoursSnapshot().photoCards) seen.add(card.photoId);
      requestAnimationFrame(watch);
    };
    watch();
  });
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(true);
  await expect.poll(async () => (await snapshot(page)).running, { timeout: 30_000 }).toBe(false);

  // Export image par image : la photo dessinée dans le canevas (même
  // origine) ne doit pas le « contaminer » — toBlob échouerait.
  const [{ id: photoId }] = (await snapshot(page)).photos;
  expect(await page.evaluate(() => [...window.__seenPhotoCards])).toContain(photoId);
  await page.locator('a[href="#animation"]').click();
  await page.locator('#recordingConfigTab').click();
  await page.locator('#selectRecordMode').selectOption('images');
  await page.locator('#selectRecordResolution').selectOption('window');
  await page.evaluate(async () => {
    (await import('/static/js/index.js')).options.record.fps = 12;
  });
  const existing = new Set(mp4Names());
  await page.locator('#btnQuickExport').click({ force: true });
  await expect(page.locator('#modal_video_ready')).toBeVisible({ timeout: 120_000 });
  let created = [];
  await expect.poll(() => (created = mp4Names().filter((name) => !existing.has(name))).length, { timeout: 30_000 })
    .toBeGreaterThan(0);
  for (const name of created) rmSync(path.join(RUNTIME, 'video', name), { force: true });
  expect(errors).toEqual([]);
});

test('affichage par photo : masquée (reste une ancre), légende, cadrage enregistrés', async ({ page, request }) => {
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  await openReady(page);
  const before = (await snapshot(page)).timeline.quanta;
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(files[0]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);
  const [{ id }] = (await snapshot(page)).photos;
  expect((await snapshot(page)).timeline.quanta).toBe(before + 15);
  await page.locator(`.parcours-photo-thumb[data-photo-id="${id}"]`).click();
  await expect(page.locator('#parcoursPhotoDetail')).toBeVisible();
  await expect(page.locator('#parcoursPhotoShown')).toBeChecked();
  await expect(page.locator('#parcoursPhotoCropPicker')).toHaveClass(/is-full/);

  // Masquée : plus de temps d'écran, mais toujours rattachée et ancre.
  await page.locator('#parcoursPhotoShown').uncheck();
  await expect.poll(async () => (await snapshot(page)).photoStops).toEqual({});
  let state = await snapshot(page);
  expect(state.timeline.quanta).toBe(before);
  expect(state.photos[0]).toMatchObject({ hidden: true, match: { key: 'GCPAR01', source: 'gps' } });
  expect(state.days[0].reasons[state.days[0].keys.indexOf('GCPAR01')]).toBe('photo');
  await expect(page.locator('.parcours-photo-thumb.is-hidden')).toHaveCount(1);

  // Légende, cadrage carré, zoom, point focal au clavier.
  await page.locator('#parcoursPhotoCaption').fill('Vue sur le lac');
  await page.locator('#parcoursPhotoCaption').press('Tab');
  await expect.poll(async () => (await snapshot(page)).photos[0].caption).toBe('Vue sur le lac');
  await page.locator('#parcoursPhotoAspect').selectOption('1:1');
  await expect.poll(async () => (await snapshot(page)).photos[0].crop.aspect).toBe('1:1');
  await expect(page.locator('#parcoursPhotoCropPicker')).not.toHaveClass(/is-full/);
  await page.locator('#parcoursPhotoZoom').fill('150');
  await expect.poll(async () => (await snapshot(page)).photos[0].crop.zoom).toBe(150);
  await page.locator('#parcoursPhotoCropPicker').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await snapshot(page)).photos[0].crop.focusX).toBe(60);

  // Une rafale de flèches (touche maintenue) : la fenêtre suit tout de
  // suite, mais une seule requête part, avec la valeur finale.
  const patches = [];
  const onRequest = (req) => {
    if (req.method() === 'PATCH' && req.url().includes(`/photos/${id}`)) patches.push(req.postDataJSON());
  };
  page.on('request', onRequest);
  const windowLeft = () => page.locator('#parcoursPhotoCropWindow').evaluate((node) => node.style.left);
  const leftBefore = await windowLeft();
  for (let i = 0; i < 12; i += 1) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  expect(await windowLeft()).not.toBe(leftBefore);
  await expect.poll(async () => (await snapshot(page)).photos[0].crop).toMatchObject({ focusX: 72, focusY: 53 });
  expect(patches).toEqual([{ focusX: 72, focusY: 53 }]);
  page.off('request', onRequest);

  // Enregistré côté serveur : relu après rechargement.
  const { photos } = await (await request.get(`/api/parcours/${parcours.id}/inputs`)).json();
  expect(photos[0]).toMatchObject({ hidden: true, caption: 'Vue sur le lac', aspect: '1:1', zoom: 150, focusX: 72, focusY: 53 });
  await openReady(page);
  await openPhotosTab(page);
  await page.locator(`.parcours-photo-thumb[data-photo-id="${id}"]`).click();
  await expect(page.locator('#parcoursPhotoShown')).not.toBeChecked();
  await expect(page.locator('#parcoursPhotoCaption')).toHaveValue('Vue sur le lac');
  await expect(page.locator('#parcoursPhotoAspect')).toHaveValue('1:1');

  // De nouveau montrée : le temps d'écran revient.
  await page.locator('#parcoursPhotoShown').check();
  await expect.poll(async () => (await snapshot(page)).timeline.quanta).toBe(before + 15);
  expect(errors).toEqual([]);
});

test('envoi de photos : fichiers en parallèle et « Arrêter » interrompt la suite', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);

  // Réponses retardées : le temps de voir la concurrence et d'arrêter.
  // Le même fichier 8 fois : dédoublonné côté serveur (empreinte), compté
  // côté requêtes — c'est le nombre de POST partis qui est observé.
  let inFlight = 0;
  let maxInFlight = 0;
  let postCount = 0;
  await page.route('**/api/parcours/*/photos', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    postCount++;
    await new Promise((resolve) => setTimeout(resolve, 900));
    inFlight--;
    await route.continue();
  });

  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(Array.from({ length: 8 }, () => files[0]));
  // Trois envois à la fois plutôt qu'un par un.
  await expect.poll(async () => maxInFlight).toBe(3);
  await page.locator('#btnParcoursPhotosStop').click();
  // Le lot se termine (les trois partis finissent, le relevé se rafraîchit),
  // puis on vérifie que les cinq autres ne sont jamais partis.
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);
  expect(postCount).toBe(3);
  await expect(page.locator('#btnParcoursPhotosStop')).toBeHidden();
  await expect(page.locator('.gcm-toast.show').last()).toContainText('interrompu');
  expect(errors).toEqual([]);
});

test('envoi de photos : un autre parcours ouvert entre-temps ne détourne pas la suite', async ({ page, request }) => {
  const errors = collectErrors(page);
  const a = await createWeekend(request);
  const created = await request.post('/api/parcours',
    { data: { name: 'Journée', date_start: '2025-07-12', date_end: '2025-07-12' } });
  expect(created.status()).toBe(201);
  const b = (await created.json()).parcours;
  await openReady(page);
  // Le week-end (plage la plus large) est en tête de liste et ouvert.
  await expect.poll(async () => (await snapshot(page)).selectedId).toBe(a.id);

  // Les envois partent en parallèle : chaque requête est suspendue dans le
  // navigateur, le temps d'ouvrir l'autre parcours.
  const urls = [];
  let held = true;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/parcours/*/photos', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    urls.push(route.request().url());
    if (held) await gate;
    await route.continue();
  });
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles([files[0], files[1]]);
  await expect.poll(() => urls.length, { timeout: 15_000 }).toBe(2);
  expect(urls[0]).toContain(`/parcours/${a.id}/photos`);

  // La liste est dans l'onglet Données : retour dessus pour en changer.
  await page.locator('a[href="#data"]').click();
  await openFromList(page, b.id);
  await expect.poll(async () => (await snapshot(page)).selectedId).toBe(b.id);

  held = false;
  release();
  await expect.poll(() => urls.length, { timeout: 30_000 }).toBe(2);
  // La suite a continué vers le premier parcours : les deux photos y sont.
  expect(urls.every((url) => url.includes(`/parcours/${a.id}/photos`))).toBe(true);
  await expect.poll(async () => (await request.get(`/api/parcours/${a.id}/inputs`)).json()
    .then((body) => body.photos.length), { timeout: 30_000 }).toBe(2);
  const { photos: photosB } = await (await request.get(`/api/parcours/${b.id}/inputs`)).json();
  expect(photosB.length).toBe(0);
  expect(errors).toEqual([]);
});

// Dépose des fichiers sur la page, comme depuis l'explorateur.
async function dropFiles(page, paths) {
  const list = paths.map((p) => ({ name: path.basename(p), bytes: [...readFileSync(p)] }));
  const dataTransfer = await page.evaluateHandle((items) => {
    const dt = new DataTransfer();
    for (const { name, bytes } of items) dt.items.add(new File([new Uint8Array(bytes)], name));
    return dt;
  }, list);
  await page.dispatchEvent('body', 'dragenter', { dataTransfer });
  await expect(page.locator('#parcoursDropOverlay')).toHaveClass(/is-visible/);
  await page.dispatchEvent('body', 'drop', { dataTransfer });
}

test('glisser-déposer : photos et traces rejoignent le parcours ouvert, le reste est signalé', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  // Depuis un autre onglet : le dépôt de photos ouvre l'onglet Photos.
  await page.locator('a[href="#style"]').click();
  const notes = path.join(HERE, 'fixtures', 'evolution-share.csv');
  await dropFiles(page, [files[0], files[1], path.join(HERE, 'fixtures', 'parcours-trace.gpx'), notes]);
  await expect(page.locator('#parcoursDropOverlay')).not.toHaveClass(/is-visible/);
  await expect(page.locator('#photos')).toHaveClass(/active/);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(2);
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(1);
  // Trois messages à la fois depuis le 2026-11-28 (922d2108) : le fichier
  // refusé, puis les photos et la trace ajoutées — viser chacun par son
  // texte (un sélecteur strict sur `.gcm-toast.show` en trouvait trois).
  await expect(page.locator('.gcm-toast.show', { hasText: 'evolution-share.csv' })).toBeVisible();
  await expect(page.locator('.gcm-toast.show', { hasText: '2 photos ajoutées' })).toBeVisible();
  await expect(page.locator('.gcm-toast.show', { hasText: '1 trace ajoutée' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('glisser-déposer : un export .json ou .zip est importé en parcours, même sans parcours ouvert', async ({ page, request }) => {
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  // Exports produits par l'app elle-même, posés dans des fichiers temporaires.
  const dir = mkdtempSync(path.join(os.tmpdir(), 'parcours-drop-'));
  const jsonPath = path.join(dir, 'week-end.json');
  const zipPath = path.join(dir, 'week-end.zip');
  writeFileSync(jsonPath, await (await request.get(`/api/parcours/${parcours.id}/export`)).text());
  writeFileSync(zipPath, await (await request.get(`/api/parcours/${parcours.id}/export.zip`)).body());
  try {
    // Plus aucun parcours : la page s'ouvre sans sélection (status 'idle') —
    // l'import crée son parcours, il ne dépend pas d'un parcours ouvert.
    await deleteAllParcours(request);
    await openParcoursPage(page);
    await dropFiles(page, [jsonPath, zipPath]);
    await expect(page.locator('#parcoursDropOverlay')).not.toHaveClass(/is-visible/);
    // Chacun a créé un parcours « Week-end ». Le contrôle du toast après
    // l'attente : la classe .show n'arrive qu'un tick après la création.
    await expect.poll(async () => {
      const body = await (await request.get('/api/parcours')).json();
      return (body.parcours || []).filter((item) => item.name === 'Week-end').length;
    }, { timeout: 30_000 }).toBe(2);
    // Ni l'un ni l'autre n'a été signalé « non pris en charge ».
    await expect(page.locator('.gcm-toast.show', { hasText: 'non pris en charge' })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('envoi de photos : succès compté et doublon signalé à part', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);

  await page.locator('#parcoursPhotoInput').setInputFiles([files[0], files[1]]);
  const added = page.locator('.gcm-toast.show').filter({ hasText: '2 photos ajoutées' });
  await expect(added).toBeVisible({ timeout: 30_000 });
  await added.locator('.gcm-toast-close').click();

  // Même contenu renvoyé : ni second ajout ni refus, juste l'information.
  await page.locator('#parcoursPhotoInput').setInputFiles([files[0]]);
  await expect(page.locator('.gcm-toast.show').filter({ hasText: '1 photo déjà présente, ignorée' }))
    .toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.gcm-toast.show').filter({ hasText: 'ajoutée' })).toHaveCount(0);
  await expect(page.locator('.gcm-toast.show').filter({ hasText: 'Photos refusées' })).toHaveCount(0);
  expect((await snapshot(page)).photos).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('photo supprimée puis nouvelle photo : l’id réattribué ne ressort pas l’ancienne image', async ({ page, request }) => {
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  const thumb = (id) => page.locator(`.parcours-photo-thumb[data-photo-id="${id}"] img`);
  const thumbShape = (id) => thumb(id)
    .evaluate((img) => (img.complete && img.naturalWidth ? (img.naturalWidth > img.naturalHeight ? 'paysage' : 'portrait') : null));

  // Portrait : son image est servie en immutable. Le cache HTTP lui-même ne
  // se reproduit pas ici — Playwright le coupe dès qu'une interception est
  // posée (fixture des tuiles) — d'où le contrôle sur l'adresse versionnée.
  await page.locator('#parcoursPhotoInput').setInputFiles([files[2]]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);
  const [old] = (await (await request.get(`/api/parcours/${parcours.id}/inputs`)).json()).photos;
  await expect.poll(() => thumbShape(old.id)).toBe('portrait');
  const oldSrc = await thumb(old.id).getAttribute('src');
  expect(oldSrc).toContain(`?v=${old.file}`);
  await page.locator(`.parcours-photo-thumb[data-photo-id="${old.id}"]`).click();
  await page.locator('.parcours-photo-delete').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).photos.length).toBe(0);

  // Nouvelle photo, en paysage : SQLite lui redonne l'id de la supprimée.
  await page.locator('#parcoursPhotoInput').setInputFiles([files[0]]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);
  const [fresh] = (await (await request.get(`/api/parcours/${parcours.id}/inputs`)).json()).photos;
  expect(fresh.id).toBe(old.id);
  expect(fresh.file).not.toBe(old.file);
  await expect(thumb(fresh.id)).toHaveAttribute('src', new RegExp(`\\?v=${fresh.file.replace('.', '\\.')}$`));
  await expect.poll(() => thumbShape(fresh.id)).toBe('paysage');
  expect(errors).toEqual([]);
});

test('photos refusées : un toast regroupe les fichiers par cause', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  // Cinq fichiers refusés pour la même raison : trois noms + « et 2 autres ».
  const bad = Buffer.from('pas une image');
  const fake = Array.from({ length: 5 }, (_, i) => ({ name: `faux-${i}.jpg`, mimeType: 'image/jpeg', buffer: bad }));
  await page.locator('#parcoursPhotoInput').setInputFiles(fake);
  const toast = page.locator('.gcm-toast.show').last();
  await expect(toast).toContainText('faux-0.jpg');
  await expect(toast).toContainText('et 2 autres');
  await expect(toast).toContainText('pas une image lisible');
  expect(errors).toEqual([]);
});

test('enregistrement : une photo encore en chargement est attendue', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles([files[0]]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);

  // Rechargée, la page doit refaire ses images : leur réponse est retardée,
  // comme sur une connexion lente.
  await page.route('**/api/parcours/*/photos/*/file?*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    await route.continue();
  });
  await page.reload();
  await expect.poll(async () => (await snapshot(page)).status, { timeout: 30_000 }).toBe('ready');

  // parcoursPhotosReady (attendue avant le départ d'un enregistrement) ne
  // résout pas tant que la photo n'est pas décodée.
  const started = Date.now();
  const ready = await page.evaluate(() => window.parcoursPhotosReady());
  expect(ready).toBe(true);
  expect(Date.now() - started).toBeGreaterThanOrEqual(500);
  expect((await snapshot(page)).photosLoaded).toBe(1);
  expect(errors).toEqual([]);
});

test('enregistrement : une photo dont l’image échoue est signalée avant la capture', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles([files[0]]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);

  // Rechargée, la photo est re-demandée : vignette et pleine taille
  // échouent — elle ne sera jamais dessinée (la liste /photos, sans
  // segment après, n'est pas interceptée).
  await page.route('**/api/parcours/*/photos/**', (route) => route.abort());
  await page.reload();
  await expect.poll(async () => (await snapshot(page)).status, { timeout: 30_000 }).toBe('ready');
  await expect.poll(async () => page.evaluate(() => window.parcoursPhotosMissing())).toBe(1);

  // Le départ de la capture prévient plutôt que de filmer sans la photo.
  const existing = new Set(mp4Names());
  await page.locator('#btnQuickExport').click({ force: true });
  await expect(page.locator('.gcm-toast').filter({ hasText: 'peut manquer dans la vidéo' }).first())
    .toBeVisible({ timeout: 15_000 });
  await page.evaluate(async () => (await import('/static/js/index.js')).stopAnimation());
  for (const name of mp4Names().filter((n) => !existing.has(n))) {
    rmSync(path.join(RUNTIME, 'video', name), { force: true });
  }
  expect(errors).toEqual([]);
});

test('enregistrement : le plafond d’attente est proportionnel au nombre de photos', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles([files[0]]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);

  // Rechargée, la pleine taille est re-demandée : sa réponse est retardée,
  // comme sur une connexion lente (la vignette, elle, arrive vite).
  await page.route('**/api/parcours/*/photos/*/file?*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  await page.reload();
  await expect.poll(async () => (await snapshot(page)).status, { timeout: 30_000 }).toBe('ready');

  // Un plafond explicite trop court expire avant l'arrivée de la photo.
  const started = Date.now();
  const ready = await page.evaluate(() => window.parcoursPhotosReady({ timeoutMs: 400 }));
  const elapsed = Date.now() - started;
  expect(ready).toBe(false);
  expect(elapsed).toBeGreaterThanOrEqual(300);
  expect(elapsed).toBeLessThan(1200);

  // Sans plafond explicite, l'attente tient jusqu'à l'arrivée de la photo.
  const ready2 = await page.evaluate(() => window.parcoursPhotosReady());
  expect(ready2).toBe(true);
  expect((await snapshot(page)).photosLoaded).toBe(1);
  expect(errors).toEqual([]);
});

test('enregistrement : filmer sans les photos en attente', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles([files[0]]);
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(1);

  // Vignette ET pleine taille longues à venir : aucune image prête — la
  // photo comptera comme manquante — et l'attente dure assez pour que le
  // toast de préparation apparaisse (> ~800 ms).
  await page.route('**/api/parcours/*/photos/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await route.continue();
  });
  await page.reload();
  await expect.poll(async () => (await snapshot(page)).status, { timeout: 30_000 }).toBe('ready');

  // L'attente propose de partir sans les photos restantes ; la capture
  // démarre alors, avec l'avertissement des photos manquantes.
  const existing = new Set(mp4Names());
  await page.locator('#btnQuickExport').click({ force: true });
  const prep = page.locator('.gcm-toast.show').filter({ hasText: 'Préparation des photos' });
  await expect(prep).toBeVisible({ timeout: 15_000 });
  await prep.getByRole('button', { name: 'Filmer sans les photos restantes' }).click();
  await expect(page.locator('.gcm-toast').filter({ hasText: 'peut manquer dans la vidéo' }).first())
    .toBeVisible({ timeout: 15_000 });
  await page.evaluate(async () => (await import('/static/js/index.js')).stopAnimation());
  for (const name of mp4Names().filter((n) => !existing.has(n))) {
    rmSync(path.join(RUNTIME, 'video', name), { force: true });
  }
  expect(errors).toEqual([]);
});

test('lecture : les pleines tailles passées sont libérées hors enregistrement', async ({ page, request }) => {
  const errors = collectErrors(page);
  // Base « jours vides » (my-finds-gap.gpx) : deux trouvailles à 5 jours
  // d'écart — leurs créneaux photo sont à plus de 40 quanta l'un de
  // l'autre, au-delà de l'horizon derrière la tête qui libère les pleines
  // tailles. Base vidée puis page rechargée : import direct, sans la
  // modale « Remplacer ma base ».
  await request.post('/clear_database');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await importGpx(page, path.join(HERE, 'fixtures', 'my-finds-gap.gpx'));
  // Fin réelle de l'import avant de créer le parcours (le POST lirait
  // sinon la base pas encore remplie — parcours vide).
  await expect.poll(async () => (await (await request.get('/api/parcours')).json()).finds,
    { timeout: 30_000 }).toEqual({ first: '2026-01-01', last: '2026-01-06' });
  const created = await request.post('/api/parcours',
    { data: { name: 'Photos espacées', date_start: '2026-01-01', date_end: '2026-01-06' } });
  expect(created.status()).toBe(201);
  const parcours = (await created.json()).parcours;
  // Cartons coupés : une photo favorite y serait chargée en pleine taille
  // dès l'ouverture et jamais évincée — elle fausserait le compte. Rythme
  // naturel (10 j/s) posé aussi : il est partagé avec les autres specs.
  expect((await request.put('/api/settings', {
    data: {
      parcours_playback: { day_cards: false },
      parcours_animation: { rhythm_mode: 'rate', days_per_second: 10 },
    },
  })).ok()).toBeTruthy();
  await openReady(page);
  await openPhotosTab(page);
  await page.locator('#parcoursPhotoInput').setInputFiles(
    ['telephone.jpg', 'appareil.jpg'].map((name) => path.join(PHOTOS, name)));
  await expect.poll(async () => (await snapshot(page)).photos.length, { timeout: 30_000 }).toBe(2);
  const { photos } = await (await request.get(`/api/parcours/${parcours.id}/inputs`)).json();
  const ids = Object.fromEntries(photos.map((p) => [p.name, p.id]));
  const early = ids['telephone.jpg'];
  const late = ids['appareil.jpg'];
  // Rattachement à la main : les EXIF (juillet 2025, Annecy) ne disent rien
  // sur ce parcours de janvier 2026 — une photo par étape, une par journée.
  const dayKeys = (await snapshot(page)).days.map((day) => day.keys);
  await request.patch(`/api/parcours/${parcours.id}/photos/${early}`, { data: { stopKey: dayKeys[0][0] } });
  await request.patch(`/api/parcours/${parcours.id}/photos/${late}`,
    { data: { stopKey: dayKeys[dayKeys.length - 1][0] } });
  await openReady(page);
  await openPhotosTab(page);
  const [earlySlot, lateSlot] = (await snapshot(page)).photoSlots;
  expect(earlySlot.photoId).toBe(early);
  expect(lateSlot.photoId).toBe(late);
  expect(lateSlot.fromQ - earlySlot.toQ).toBeGreaterThan(40);

  // « Voir sur la carte » du détail : aperçu en pause calé sur le créneau
  // de la photo ; la carte n'est peinte qu'une fois l'image prête.
  const show = async (id) => {
    await page.locator(`.parcours-photo-thumb[data-photo-id="${id}"]`).click();
    await page.locator('.parcours-photo-preview').click();
    await expect.poll(async () => (await snapshot(page)).photoCards.map((c) => c.photoId))
      .toContain(id);
  };

  await show(early);
  await expect.poll(async () => (await snapshot(page)).photosLoaded).toBe(1);

  // La tête a dépassé la précoce de plus de 40 quanta : sa pleine taille
  // est relâchée — sans éviction, les deux resteraient chargées.
  await show(late);
  await expect.poll(async () => (await snapshot(page)).photosLoaded).toBe(1);

  // Retour en arrière : la précoce est rechargée depuis le cache disque ;
  // la tardive — devant la tête — n'est pas évincée.
  await show(early);
  await expect.poll(async () => (await snapshot(page)).photosLoaded).toBe(2);

  // Et repartie vers l'avant : la précoce est libérée de nouveau.
  await show(late);
  await expect.poll(async () => (await snapshot(page)).photosLoaded).toBe(1);
  await page.locator('#btnQuickStop').click();
  expect(errors).toEqual([]);
});
