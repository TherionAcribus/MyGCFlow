// Page Parcours, lot 5 : traces GPS (MyGCFlow_Plan_Parcours.md § 9,
// docs/parcours.md). Fixture tests/e2e/fixtures/parcours-trace.gpx (ignorée
// par *.gpx : git add -f) : samedi 12/07/2025, départ 07:30 UTC, pauses près
// de GCPAR03 (08:10 UTC, 10 min), GCPAR01 (09:05, 12 min) et GCPAR02 (10:40,
// 15 min), un point toutes les 30 s. Nettoyage : parcours-helpers.mjs.
import { expect, test } from './base-test.mjs';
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
  showEnrichView,
} from './parcours-helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TRACE = path.join(HERE, 'fixtures', 'parcours-trace.gpx');
// Diagnostique d'une trace sans étape calée : même coin que TRACE une
// semaine avant le parcours (hors des dates), et le bon jour à ~4 km des
// caches (ne passe près d'aucune étape).
const TRACE_AVANT = path.join(HERE, 'fixtures', 'parcours-trace-avant.gpx');
const TRACE_LOIN = path.join(HERE, 'fixtures', 'parcours-trace-loin.gpx');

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
  await openEnrichSection(page, 'tracks');
}

test('trace : heures de passage comme ancres, vrai chemin, fuseau réglable', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
  // Section « Traces GPS » repliée par défaut, son état lisible en en-tête.
  const section = page.locator('#parcoursTracksCard');
  await showEnrichView(page);
  await expect(section).toBeVisible();
  await expect(section).not.toHaveAttribute('open', '');
  await expect(page.locator('#parcoursTracksHint')).toBeVisible();
  await expect(page.locator('#parcoursTracksHint')).toHaveText('Aucune trace pour ce parcours.');
  await expect(page.locator('#btnParcoursAddTracks')).toBeHidden();

  // Un envoi (ici sans passer par le bouton, comme un fichier glissé sur la
  // page) ouvre la section pour montrer sa progression.
  await page.locator('#parcoursTrackInput').setInputFiles(TRACE);
  await expect(section).toHaveAttribute('open', '');
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('#parcoursTracksHint')).toHaveText('1 trace, 3 étapes calées sur une trace');
  let state = await snapshot(page);
  // Simplifiée à l'import, mais gardée telle quelle en heure.
  expect(state.tracks[0].pointCount).toBeLessThan(461);
  expect(Object.keys(state.trackTimes).sort()).toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  await expect(page.locator('#parcoursTracks .parcours-track')).toContainText('3 étapes calées');

  // Heure locale fixée à UTC+2 : les heures de passage, exactes.
  await page.locator('#parcoursUtcOffset').selectOption('120');
  await expect.poll(async () => (await snapshot(page)).utcOffset).toEqual({ minutes: 120, source: 'manual', uniform: true });
  state = await snapshot(page);
  // GCPAR03 : la trace d'approche passe à moins de 30 m une minute avant la
  // pause — l'arrivée est le premier instant à cette distance.
  expect(state.trackTimes.GCPAR03).toMatch(/^10:(09|10)$/);
  expect(state.trackTimes.GCPAR01).toBe('11:05');
  expect(state.trackTimes.GCPAR02).toBe('12:40');
  const day1 = state.days[0];
  expect(day1.keys).toEqual(['GCPAR03', 'GCPAR01', 'GCPAR02']);
  expect(day1.times).toEqual([state.trackTimes.GCPAR03, '11:05', '12:40']);
  expect(day1.reasons).toEqual(['track', 'track', 'track']);
  await expect(page.locator('.parcours-stop[data-stop-key="GCPAR01"] .parcours-stop-time')).toHaveText('11:05');
  // Les deux trajets du samedi suivent la trace.
  expect(state.trackLegs).toBe(2);

  // Retour à l'automatique ; puis suppression (confirmée) : les heures
  // estimées reviennent.
  await page.locator('#parcoursUtcOffset').selectOption('');
  await expect.poll(async () => (await snapshot(page)).utcOffset.source).toBe('computer');
  await page.locator('.parcours-track-delete').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).tracks.length).toBe(0);
  state = await snapshot(page);
  expect(state.trackTimes).toEqual({});
  expect(state.days[0].reasons).toEqual(['log-order', 'log-order', 'log-order']);
  expect(errors).toEqual([]);
});

test('fuseau « ordinateur » : un parcours loin de chez soi avertit', async ({ page, request }) => {
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  // Un lieu en Australie (Annecy ≈ 6°E : le centre habituel est loin) rend
  // le fuseau de l'ordinateur suspect.
  const place = await request.post(`/api/parcours/${parcours.id}/places`,
    { data: { name: 'Étape lointaine', kind: 'place', date: '2025-07-13', lat: -33.87, lon: 151.2 } });
  expect(place.status()).toBe(201);
  await openReady(page);
  // Sans trace, le décalage ne sert à rien : pas d'avertissement.
  await expect(page.locator('#parcoursUtcOffsetWarn')).toBeHidden();

  await page.locator('#parcoursTrackInput').setInputFiles(TRACE);
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => (await snapshot(page)).utcOffset.source).toBe('computer');
  await expect(page.locator('#parcoursUtcOffsetWarn')).toBeVisible();
  expect((await snapshot(page)).utcOffsetSuspect).toBe(true);

  // Un décalage réglé à la main fait taire l'avertissement.
  await page.locator('#parcoursUtcOffset').selectOption('120');
  await expect(page.locator('#parcoursUtcOffsetWarn')).toBeHidden();
  expect(errors).toEqual([]);
});

test('diagnostic : trace hors des dates ou passant au large, avertissement dans sa ligne', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);

  // Une semaine avant le parcours, dans le même coin : hors des dates — le
  // fuseau de la machine de test n'y change rien (7 jours de marge).
  await page.locator('#parcoursTrackInput').setInputFiles(TRACE_AVANT);
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(1);
  const avant = page.locator('.parcours-track', { hasText: 'Balade de la semaine avant' });
  await expect(avant).toContainText('0 étapes calées');
  await expect(avant.locator('.parcours-track-warning')).toContainText('Hors des dates du parcours');

  // Le bon jour mais loin des caches : le diagnostic dit le passage au
  // large, avec l'incitation à vérifier l'heure locale (fuseau deviné, pas réglé).
  await page.locator('#parcoursTrackInput').setInputFiles(TRACE_LOIN);
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(2);
  const loin = page.locator('.parcours-track', { hasText: 'Balade au loin' });
  await expect(loin.locator('.parcours-track-warning')).toContainText('Ne passe à moins de 100 m d’aucune étape');
  await expect(loin.locator('.parcours-track-warning')).toContainText('vérifiez l’heure locale des traces');

  // Le fuseau réglé à la main : l'incitation disparaît, le constat reste.
  await page.locator('#parcoursUtcOffset').selectOption('120');
  await expect.poll(async () => (await snapshot(page)).utcOffset).toEqual({ minutes: 120, source: 'manual', uniform: true });
  await expect(loin.locator('.parcours-track-warning')).toContainText('Ne passe à moins de 100 m d’aucune étape');
  await expect(loin.locator('.parcours-track-warning')).not.toContainText('vérifiez');

  // La vraie trace, elle, cale ses étapes : pas d'avertissement sur sa ligne.
  await page.locator('#parcoursTrackInput').setInputFiles(TRACE);
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(3);
  const balade = page.locator('.parcours-track', { hasText: 'Balade du samedi' });
  await expect(balade).toContainText('3 étapes calées');
  await expect(balade.locator('.parcours-track-warning')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('lecture : le géocacheur suit la trace jusqu’au bout', async ({ page, request }) => {
  const errors = collectErrors(page);
  const parcours = await createWeekend(request);
  expect((await request.patch(`/api/parcours/${parcours.id}`, { data: { utc_offset_minutes: 120 } })).ok()).toBeTruthy();
  expect((await request.put('/api/settings', { data: { parcours_animation: { rhythm_mode: 'rate', days_per_second: 20 } } })).ok())
    .toBeTruthy();
  await openReady(page);
  await page.locator('#parcoursTrackInput').setInputFiles(TRACE);
  await expect.poll(async () => (await snapshot(page)).trackLegs, { timeout: 30_000 }).toBe(2);
  await page.locator('#btnQuickPreview').click();
  await expect.poll(async () => (await snapshot(page)).running).toBe(true);
  await expect.poll(async () => (await snapshot(page)).running, { timeout: 30_000 }).toBe(false);
  expect(errors).toEqual([]);
});

test('plan : la trace reste dessinée à l’identique après un geste, suit la suppression', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);

  // Trace dense générée (zigzag de ±20 m au nord des caches, un point
  // toutes les 2 s : la simplification à 10 m n'en retire presque rien) —
  // le plan porte ses milliers de sommets reprojetés.
  const n = 3000;
  const t0 = 1752300000; // 2025-07-12 ~07:00 UTC
  const rows = [];
  for (let i = 0; i < n; i++) {
    const lon = 6.10 + (i * 5.0) / 77300;
    const lat = 45.920 + (i % 2 ? 20.0 : -20.0) / 111195;
    const time = new Date((t0 + i * 2) * 1000).toISOString();
    rows.push(`    <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><time>${time}</time></trkpt>`);
  }
  const denseGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>Trace dense</name><trkseg>
${rows.join('\n')}
  </trkseg></trk>
</gpx>`;
  const send = (name) => page.locator('#parcoursTrackInput').setInputFiles({
    name, mimeType: 'application/gpx+xml', buffer: Buffer.from(denseGpx),
  });

  // Trace envoyée : dessinée sur le plan, autant de sommets reprojetés que
  // de points gardés (une feature par segment).
  await send('dense.gpx');
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(1);
  let state = await snapshot(page);
  expect(state.tracks[0].pointCount).toBeGreaterThan(2000);
  expect(state.tracksDrawn.features).toBeGreaterThanOrEqual(1);
  expect(state.tracksDrawn.vertices).toBe(state.tracks[0].pointCount);
  const drawn = { ...state.tracksDrawn };

  // Un geste qui refait le plan sans toucher aux traces (fuseau réglé à la
  // main : PATCH puis reconstruction) la laisse dessinée à l'identique.
  await page.locator('#parcoursUtcOffset').selectOption('120');
  await expect.poll(async () => (await snapshot(page)).utcOffset).toEqual({ minutes: 120, source: 'manual', uniform: true });
  expect((await snapshot(page)).tracksDrawn).toEqual(drawn);

  // Même trace renvoyée sous un autre nom : reconnue, pas de doublon — le
  // dessin ne change pas non plus.
  await send('copie.gpx');
  await expect(page.locator('.gcm-toast.show').last()).toContainText('déjà présente');
  expect((await snapshot(page)).tracks).toHaveLength(1);
  expect((await snapshot(page)).tracksDrawn).toEqual(drawn);

  // Suppression (confirmée) : les features de la trace ne survivent pas au
  // plan refait.
  await page.locator('.parcours-track-delete').first().click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).tracks.length).toBe(0);
  expect((await snapshot(page)).tracksDrawn).toEqual({ features: 0, vertices: 0 });
  expect(errors).toEqual([]);
});

test('suppression d’une trace : confirmation nommée, annuler la conserve, rien avant confirmer', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await page.locator('#parcoursTrackInput').setInputFiles(TRACE);
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(1);

  // Clic sur supprimer : la modale nomme la trace et dit la suppression
  // définitive ; la trace est toujours là tant que rien n'est confirmé.
  await page.locator('.parcours-track-delete').click();
  const modal = page.locator('.gcm-confirm-modal.show');
  await expect(modal).toBeVisible();
  await expect(modal.locator('.gcm-confirm-title')).toHaveText('Supprimer la trace');
  await expect(modal.locator('.gcm-confirm-message')).toContainText('Balade du samedi');
  await expect(modal.locator('.gcm-confirm-message')).toContainText('définitive');
  await expect(modal.locator('[data-gcm-role="confirm"]')).toHaveClass(/btn-danger/);
  expect((await snapshot(page)).tracks).toHaveLength(1);

  // Annuler : la trace est conservée.
  await modal.locator('[data-gcm-role="cancel"]').click();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  expect((await snapshot(page)).tracks).toHaveLength(1);

  // Échap (autre chemin d'annulation) : conservée aussi. Le focus va sur
  // Annuler (action destructive) à la fin de la transition d'ouverture —
  // sans lui dans la modale, la touche n'atteindrait pas Bootstrap.
  await page.locator('.parcours-track-delete').click();
  await expect(page.locator('.gcm-confirm-modal.show')).toBeVisible();
  await expect(page.locator('.gcm-confirm-modal.show [data-gcm-role="cancel"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  expect((await snapshot(page)).tracks).toHaveLength(1);

  // Confirmer : la trace est supprimée.
  await page.locator('.parcours-track-delete').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).tracks.length).toBe(0);
  expect(errors).toEqual([]);
});

test('raccourcir une trace : garder une partie, retirer un morceau au milieu, clic sur la carte, rétablir', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  await page.locator('#parcoursTrackInput').setInputFiles(TRACE);
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => Object.keys((await snapshot(page)).trackTimes).sort())
    .toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  const utc = (h, m) => Date.UTC(2025, 6, 12, h, m) / 1000;
  const iso = (h, m) => new Date(utc(h, m) * 1000).toISOString().replace('.000Z', '+00:00');

  // Éditeur ouvert : toute la trace choisie, peinte sur le plan ; rien à
  // couper tant que la sélection est entière.
  await page.locator('.parcours-track-trim-toggle').click();
  const editor = page.locator('.parcours-track-trim');
  await expect(editor).toBeVisible();
  let state = await snapshot(page);
  expect(state.trackTrim.edit).toMatchObject({ trackId: state.tracks[0].id, day: '2025-07-12', start: utc(7, 30), end: utc(11, 20) });
  expect(state.trackTrim.plan).toMatchObject({ drawn: true, pieces: 1 });
  await expect(editor.locator('.parcours-trim-keep')).toBeDisabled();
  await expect(editor.locator('.parcours-trim-summary')).toHaveText('Toute la journée est choisie.');
  // Trace d'une seule journée, dans les dates : ni choix du jour, ni débordement.
  await expect(editor.locator('.parcours-trim-day')).toHaveCount(0);
  await expect(editor.locator('.parcours-trim-overflow')).toHaveCount(0);

  // Repères : arrivée à la première cache (GCPAR03, pause de 08:10) et
  // départ de la dernière (GCPAR02, pause de 10:40), sous chaque curseur.
  const marks = state.trackTrim.edit.marks;
  expect(marks.map((m) => [m.kind, m.key])).toEqual([['first', 'GCPAR03'], ['last', 'GCPAR02']]);
  expect(marks[0].t).toBeGreaterThanOrEqual(utc(8, 5));
  expect(marks[0].t).toBeLessThanOrEqual(utc(8, 15));
  // Calées sur la trace : le départ de GCPAR02 est la fin de sa pause
  // (10:55), pas l'arrivée plus la visite estimée d'une multi (40 min).
  expect(marks.map((m) => m.onTrack)).toEqual([true, true]);
  expect(marks[1].t).toBeGreaterThanOrEqual(utc(10, 50));
  expect(marks[1].t).toBeLessThanOrEqual(utc(11, 0));
  await expect(editor.locator('.parcours-trim-marks .parcours-trim-mark')).toHaveCount(4);
  await expect(editor.locator('.parcours-trim-mark-pick.is-first')).toContainText('Première cache');
  // « De la première à la dernière cache » : la sélection entre les deux.
  await editor.locator('.parcours-trim-between').click();
  await expect.poll(async () => (await snapshot(page)).trackTrim.edit)
    .toMatchObject({ start: marks[0].t, end: marks[1].t });
  await expect.poll(async () => (await snapshot(page)).trackTrim.plan.start).toBe(marks[0].t);
  // Un drapeau sous le curseur : la borne la plus proche y vient.
  await editor.locator('.parcours-trim-end').fill(String(utc(11, 20)));
  await editor.locator('.parcours-trim-mark-pick.is-last').click();
  await expect.poll(async () => (await snapshot(page)).trackTrim.edit.end).toBe(marks[1].t);
  await editor.locator('.parcours-trim-start').fill(String(utc(7, 30)));
  await editor.locator('.parcours-trim-end').fill(String(utc(11, 20)));

  // Garder à partir de 08:30 UTC : la pause près de GCPAR03 (08:10) s'en va.
  await editor.locator('.parcours-trim-start').fill(String(utc(8, 30)));
  await expect(editor.locator('.parcours-trim-keep')).toBeEnabled();
  await expect.poll(async () => (await snapshot(page)).trackTrim.plan.start).toBe(utc(8, 30));
  await editor.locator('.parcours-trim-keep').click();
  await expect.poll(async () => (await snapshot(page)).tracks[0]?.start).toBe(iso(8, 30));
  state = await snapshot(page);
  expect(state.tracks[0]).toMatchObject({ trimmed: true, end: iso(11, 20), segments: 1 });
  expect(Object.keys(state.trackTimes).sort()).toEqual(['GCPAR01', 'GCPAR02']);
  await expect(page.locator('.parcours-track-trimmed')).toContainText('Raccourcie');
  // L'éditeur reste ouvert pour une autre coupe, sur toute la trace relue.
  await expect(editor).toBeVisible();
  expect(state.trackTrim.edit).toMatchObject({ start: utc(8, 30), end: utc(11, 20) });

  // Retirer un morceau au milieu (09:30 → 10:20) : deux segments, sans
  // ligne entre eux ; les deux pauses restantes gardent leur heure.
  await editor.locator('.parcours-trim-start').fill(String(utc(9, 30)));
  await editor.locator('.parcours-trim-end').fill(String(utc(10, 20)));
  await editor.locator('.parcours-trim-remove').click();
  await expect.poll(async () => (await snapshot(page)).tracks[0]?.segments).toBe(2);
  expect(Object.keys((await snapshot(page)).trackTimes).sort()).toEqual(['GCPAR01', 'GCPAR02']);
  await expect.poll(async () => (await snapshot(page)).trackTrim.plan?.pieces).toBe(2);

  // Clic sur la trace dans la carte : la borne la plus proche y vient.
  const before = (await snapshot(page)).trackTrim.edit;
  const pixel = await page.evaluate(async () => {
    const app = await import('/static/js/index.js');
    const map = app.getMap();
    const layer = map.getLayers().getArray().find((l) => l.get('name') === 'parcours');
    const full = layer.getSource().getFeatures().find((f) => f.get('role') === 'trimTrack');
    const line = full.getGeometry().getCoordinates()[0];
    const at = line[Math.floor(line.length / 4)];
    map.getView().setCenter(at);
    map.renderSync();
    return map.getPixelFromCoordinate(at);
  });
  const box = await page.locator('.ol-viewport').boundingBox();
  await page.mouse.click(box.x + pixel[0], box.y + pixel[1]);
  await expect.poll(async () => (await snapshot(page)).trackTrim.edit.start).toBeGreaterThan(before.start);
  expect((await snapshot(page)).trackTrim.edit.end).toBe(before.end);
  // Pas de bulle d'étape ni de point de passage posé par ce clic.
  await expect(page.locator('#gcPopup.is-visible')).toHaveCount(0);

  // Rétablir : confirmation, puis la trace complète et ses trois étapes.
  await page.locator('.parcours-track-restore').click();
  const modal = page.locator('.gcm-confirm-modal.show');
  await expect(modal.locator('.gcm-confirm-message')).toContainText('Toutes ses coupes seront annulées');
  await modal.locator('[data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).tracks[0]?.trimmed).toBe(false);
  state = await snapshot(page);
  expect(state.tracks[0]).toMatchObject({ start: iso(7, 30), end: iso(11, 20), segments: 1 });
  await expect.poll(async () => Object.keys((await snapshot(page)).trackTimes).sort())
    .toEqual(['GCPAR01', 'GCPAR02', 'GCPAR03']);
  await expect(page.locator('.parcours-track-restore')).toHaveCount(0);

  // Fermer : plus rien sur le plan.
  await editor.locator('.parcours-trim-close').click();
  await expect(editor).toHaveCount(0);
  state = await snapshot(page);
  expect(state.trackTrim).toEqual({ edit: null, plan: null });
  expect(errors).toEqual([]);
});

// Trace de plusieurs jours (montre jamais arrêtée, archive du GPS) : du 11
// au 13 juillet, un point toutes les 2 min en zigzag (la simplification les
// garde), pour un parcours du 12 au 13.
function multiDayGpx() {
  const pts = [];
  const add = (day, fromH, toH) => {
    for (let m = fromH * 60, i = 0; m <= toH * 60; m += 2, i++) {
      const time = new Date(Date.UTC(2025, 6, day, 0, m)).toISOString().replace('.000', '');
      pts.push(`<trkpt lat="${45.86 + (i % 2) * 0.0006}" lon="${6.07 + i * 0.0004}"><time>${time}</time></trkpt>`);
    }
  };
  add(11, 10, 12);
  add(12, 8, 11);
  add(13, 9, 10);
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Montre</name><trkseg>${pts.join('')}</trkseg></trk></gpx>`);
}

test('raccourcir une trace de plusieurs jours : une journée du parcours à la fois, débordement retiré', async ({ page, request }) => {
  const errors = collectErrors(page);
  await createWeekend(request);
  await openReady(page);
  // Heure locale UTC+2 : journées du 11/07 22:00 UTC au 12/07 22:00 UTC, etc.
  await page.locator('#parcoursUtcOffset').selectOption('120');
  await expect.poll(async () => (await snapshot(page)).utcOffset.minutes).toBe(120);
  await page.locator('#parcoursTrackInput').setInputFiles({ name: 'montre.gpx', mimeType: 'application/gpx+xml', buffer: multiDayGpx() });
  await expect.poll(async () => (await snapshot(page)).tracks.length, { timeout: 30_000 }).toBe(1);
  const at = (day, h, m = 0) => Date.UTC(2025, 6, day, h, m) / 1000;
  const iso = (day, h, m = 0) => new Date(at(day, h, m) * 1000).toISOString().replace('.000Z', '+00:00');

  // Curseurs sur la première journée du parcours seulement, pas sur les
  // trois jours de la trace.
  await page.locator('.parcours-track-trim-toggle').click();
  const editor = page.locator('.parcours-track-trim');
  let state = await snapshot(page);
  expect(state.trackTrim.edit).toMatchObject({ day: '2025-07-12', start: at(12, 8), end: at(12, 11) });
  await expect(editor.locator('.parcours-trim-start')).toHaveAttribute('min', String(at(12, 8)));
  await expect(editor.locator('.parcours-trim-end')).toHaveAttribute('max', String(at(12, 11)));
  await expect(editor.locator('.parcours-trim-start-time')).toHaveText('10:00:00');
  // Deux journées du parcours dans la trace : le choix du jour ; le 11
  // déborde des dates.
  const day = editor.locator('.parcours-trim-day');
  await expect(day.locator('option')).toHaveCount(2);
  await expect(editor.locator('.parcours-trim-overflow')).toBeVisible();
  // Toute la journée choisie : « Garder » sert encore à retirer le débordement.
  await expect(editor.locator('.parcours-trim-keep')).toBeEnabled();
  await expect(editor.locator('.parcours-trim-remove')).toBeDisabled();

  await day.selectOption('2025-07-13');
  await expect.poll(async () => (await snapshot(page)).trackTrim.edit).toMatchObject({ day: '2025-07-13', start: at(13, 9), end: at(13, 10) });
  await day.selectOption('2025-07-12');

  // Garder 09:00 → 11:00 UTC du 12 : le 11 (hors dates) s'en va, le 13
  // (autre journée du parcours) reste.
  await editor.locator('.parcours-trim-start').fill(String(at(12, 9)));
  await editor.locator('.parcours-trim-keep').click();
  await expect.poll(async () => (await snapshot(page)).tracks[0]?.start).toBe(iso(12, 9));
  state = await snapshot(page);
  expect(state.tracks[0]).toMatchObject({ trimmed: true, end: iso(13, 10) });
  await expect(editor.locator('.parcours-trim-overflow')).toHaveCount(0);
  expect(state.trackTrim.edit).toMatchObject({ day: '2025-07-12', start: at(12, 9), end: at(12, 11) });

  // Rétablir, puis « Ne garder que les dates du parcours » : seul le 11 part.
  await page.locator('.parcours-track-restore').click();
  await page.locator('.gcm-confirm-modal.show [data-gcm-role="confirm"]').click();
  await expect.poll(async () => (await snapshot(page)).tracks[0]?.start).toBe(iso(11, 10));
  await editor.locator('.parcours-trim-window').click();
  await expect.poll(async () => (await snapshot(page)).tracks[0]?.start).toBe(iso(12, 8));
  expect((await snapshot(page)).tracks[0].end).toBe(iso(13, 10));
  expect(errors).toEqual([]);
});
