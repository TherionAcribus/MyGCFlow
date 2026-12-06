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
  await expect.poll(async () => (await snapshot(page)).utcOffset).toEqual({ minutes: 120, source: 'manual' });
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
  await expect.poll(async () => (await snapshot(page)).utcOffset).toEqual({ minutes: 120, source: 'manual' });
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
  await expect.poll(async () => (await snapshot(page)).utcOffset).toEqual({ minutes: 120, source: 'manual' });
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
