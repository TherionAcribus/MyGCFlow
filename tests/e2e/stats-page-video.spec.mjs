// Page « Statistiques » (/stats, docs/page-statistiques.md) — vidéos des graphiques et des tableaux.
// Spec issue du découpage de stats-page.spec.mjs ; fixture et hooks communs
// dans stats-page-helpers.mjs.
import { expect, test } from './base-test.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { wavFile } from './wav.mjs';
import {
  setupStatsPage, openStats, snapshot, card, cardAction, openWithChart, dashboardAction, HERE,
} from './stats-page-helpers.mjs';

test.describe.configure({ mode: 'serial' });
setupStatsPage();

// ---------------------------------------------------------------------------
// Vidéo d’un graphique et vidéo du tableau
// ---------------------------------------------------------------------------

// Durée d'un MP4 sans le décoder (le Chromium de Playwright n'a pas H.264,
// un élément <video> n'y lit donc pas la sortie du serveur) : la boîte
// `mvhd` porte l'échelle de temps et la durée de la timeline du film.
function mp4DurationSeconds(buf) {
  const boxes = function* (start, end) {
    let p = start;
    while (p + 8 <= end) {
      const size = buf.readUInt32BE(p);
      const type = buf.toString('ascii', p + 4, p + 8);
      if (size < 8) return;
      yield { type, head: p + 8, end: p + size };
      p += size;
    }
  };
  for (const box of boxes(0, buf.length)) {
    if (box.type !== 'moov') continue;
    for (const sub of boxes(box.head, box.end)) {
      if (sub.type !== 'mvhd') continue;
      // version 1 : dates et durée sur 64 bits (version 0 : 32 bits).
      const v1 = buf.readUInt8(sub.head) === 1;
      const off = v1 ? sub.head + 20 : sub.head + 12;
      const duration = v1 ? Number(buf.readBigUInt64BE(off + 4)) : buf.readUInt32BE(off + 4);
      return duration / buf.readUInt32BE(off);
    }
  }
  return null;
}

test('envoyer un graphique en panneau vidéo de la carte', async ({ page, request }) => {
  const reset = () => request.put('/api/settings', { data: { stats: { enabled: true, panels: [] } } });
  await reset();
  try {
    const { errors, card: target } = await openWithChart(page, request, {
      groupBy: 'cache_type', view: { chart: 'donut' }, periods: [{ kind: 'year', year: 2026 }],
    });
    // Un anneau s'anime aussi (parts qui balaient) : la vidéo est proposée.
    await card(page, target.id).locator('.stats-card-menu [data-bs-toggle="dropdown"]').click();
    await expect(card(page, target.id).locator('[data-action="video"]')).toBeEnabled();
    await card(page, target.id).locator('.stats-card-menu [data-bs-toggle="dropdown"]').click();

    await cardAction(page, target.id, 'to-panel');
    const modal = page.locator('.gcm-confirm-modal');
    // La période du graphique ne suit pas : c'est dit.
    await expect(modal).toContainText(/période/);
    await modal.locator('[data-gcm-role="confirm"]').click();
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'Mes Géocaches' })).toBeVisible();
    const panels = (await (await request.get('/api/settings')).json()).stats.panels;
    expect(panels).toHaveLength(1);
    expect(panels[0]).toMatchObject({ kind: 'donut', metric: 'cache_type', title: target.title });
    expect(errors).toEqual([]);
  } finally {
    await reset();
  }
});

test('un graphique sans panneau équivalent ne peut pas être envoyé', async ({ page, request }) => {
  const { card: target } = await openWithChart(page, request, { groupBy: 'published_year', view: { chart: 'bar' } });
  await card(page, target.id).locator('.stats-card-menu [data-bs-toggle="dropdown"]').click();
  await expect(card(page, target.id).locator('[data-action="to-panel"]')).toBeDisabled();
});

test('créer une vidéo animée d\'une comparaison', async ({ page, request }) => {
  test.setTimeout(120_000);
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', measure: { op: 'cumulative' }, view: { chart: 'line' },
    periods: [{ kind: 'year', year: 2026 }, { kind: 'year', year: 2025 }],
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 90_000 }).toBe('done');
  const video = (await snapshot(page)).video;
  try {
    // Converti par le serveur : un MP4 dans le dossier des vidéos.
    expect(video.file).toMatch(/\.mp4$/);
    await expect(page.locator('#btnStatsVideoDownload')).toHaveAttribute('href', `/download_video/${encodeURIComponent(video.file)}`);
    await expect(page.locator('#btnStatsVideoReveal')).toBeVisible();
    const head = await request.get(`/download_video/${encodeURIComponent(video.file)}`);
    expect(head.ok()).toBeTruthy();
    expect((await head.body()).length).toBeGreaterThan(1000);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect((await snapshot(page)).video).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    if (video?.file && video.folder) fs.rmSync(path.join(video.folder, video.file), { force: true });
  }
});

test("l'onglet masqué gèle la prise : la vidéo reste fluide", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStatus')).toContainText('Enregistrement', { timeout: 30_000 });

  // ~2 s d'enregistrement visible, puis l'onglet est « masqué » 2 s (shadowing
  // de document.hidden + visibilitychange — ce que lit l'app). Sans le gel,
  // les images de cette fenêtre manqueraient : minuteurs bridés à ~1 i/s.
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    // `delete` retire le shadow et rend le vrai getter.
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });

  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 90_000 }).toBe('done');
  const video = (await snapshot(page)).video;
  try {
    expect(video.hiddenDuringRecording).toBe(true);
    expect(video.pauseFailed).toBeFalsy();
    expect(video.file).toMatch(/\.mp4$/);
    // Le temps masqué est exclu de la prise (pause du MediaRecorder) : la
    // durée du MP4 doit être ~6 s, pas ~8 s (2 s visibles + 2 s masquées
    // + 4 s visibles).
    const body = await (await request.get(`/download_video/${encodeURIComponent(video.file)}`)).body();
    const duration = mp4DurationSeconds(body);
    expect(duration).toBeGreaterThan(6 - 0.7);
    expect(duration).toBeLessThan(6 + 0.7);
    expect(errors).toEqual([]);
  } finally {
    if (video?.file && video.folder) fs.rmSync(path.join(video.folder, video.file), { force: true });
    // Un échec en plein masquage ne doit pas laisser le shadow en place.
    await page.evaluate(() => { delete document.hidden; });
  }
});

test('annuler pendant la conversion arrête la tâche serveur', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée : la tâche répond « running » tant qu'on ne l'annule
  // pas. Deux motifs : « * » ne franchit pas « / », le /cancel en a un dédié.
  let cancelRequested = false;
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-fake-task' }),
    });
  });
  await page.route('**/tasks/stats-fake-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'running', progress: 40 }),
    });
  });
  await page.route('**/tasks/stats-fake-task/cancel', async (route) => {
    cancelRequested = true;
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStatus')).toContainText('Conversion en MP4', { timeout: 30_000 });

  const cancelSent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/cancel'));
  await page.locator('#btnStatsVideoCancel').click();
  // Abandonner en pleine création demande confirmation (« Arrêter »).
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await cancelSent;
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(cancelRequested).toBe(true);
  expect((await snapshot(page)).video).toBeNull();
  expect(errors).toEqual([]);
});

test('la barre couvre l\'enregistrement puis la conversion sans repartir à zéro', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée figée à 40 % : la tâche répond « running » tant
  // qu'on ne l'annule pas (deux motifs : « * » ne franchit pas « / »).
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-bar-task' }),
    });
  });
  await page.route('**/tasks/stats-bar-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'running', progress: 40 }),
    });
  });
  await page.route('**/tasks/stats-bar-task/cancel', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();

  // Enregistrement : première étape de la barre (0 → 70 %), le statut
  // porte un compte à rebours.
  await expect.poll(async () => {
    const status = await page.locator('#statsVideoStatus').textContent();
    const width = await page.locator('#statsVideoProgress').evaluate((el) => el.style.width);
    const percent = Number.parseFloat(width || '');
    return status.includes('reste') && percent > 0 && percent <= 70;
  }, { timeout: 30_000 }).toBe(true);

  // Conversion : deuxième étape (70 → 100 %) — 40 % serveur = 82 % de
  // barre, sans être repassée par zéro.
  await expect(page.locator('#statsVideoStatus')).toContainText('Conversion en MP4', { timeout: 30_000 });
  await expect.poll(async () => page.locator('#statsVideoProgress').evaluate((el) => el.style.width)).toBe('82%');

  // Sortie : annulation confirmée (la tâche stubée tourne toujours).
  await page.locator('#btnStatsVideoCancel').click();
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect((await snapshot(page)).video).toBeNull();
  expect(errors).toEqual([]);
});

test('échec de conversion : le motif et la perte de musique sont dits', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée en échec : la tâche finit en « failed » avec le
  // motif remonté par le serveur (pas de /cancel : la fenêtre reste ouverte).
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-fail-task' }),
    });
  });
  await page.route('**/tasks/stats-fail-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'failed', error: 'Encodage impossible' }),
    });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  // Une musique choisie : mixée pendant la conversion, absente du repli —
  // la note doit le dire en plus du motif.
  await page.locator('#statsVideoMusicFile').setInputFiles(wavFile('fond.wav', 2, 0));
  await expect(page.locator('#statsVideoMusic')).toHaveValue('upload');
  await page.locator('#btnStatsVideoStart').click();
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');

  const note = page.locator('#statsVideoDoneNote');
  await expect(note).toContainText('Encodage impossible');
  await expect(note).toContainText('musique choisie');
  const download = page.locator('#btnStatsVideoDownload');
  // Repli WebM : la prise est délestée — le brut remuxé est servi par
  // /recorded_video/<f> (pas d'objectURL blob: à révoquer).
  await expect(download).toHaveAttribute('href', /^\/recorded_video\/.+\.webm$/);
  await expect(download).toHaveAttribute('download', /\.webm$/);
  // Repli WebM : rien n'est écrit sur disque, « Afficher dans le dossier »
  // est masqué et la copie redevient l'action principale.
  await expect(page.locator('#btnStatsVideoReveal')).toBeHidden();
  await expect(download).toHaveClass(/btn-primary/);
  // Le console.warn est attendu ; `errors` ne collecte que les pageerror.
  expect(errors).toEqual([]);

  // La musique choisie a rejoint les musiques récentes en tâche de fond
  // (préférence globale partagée, cf. AGENTS.md) : attendre que l'écriture
  // ait atterri avant de la vider — sinon elle pourrait ressortir après la
  // remise à zéro.
  await expect.poll(async () => {
    const recent = (await (await request.get('/api/settings')).json()).recording?.audio_recent || [];
    return recent.some((entry) => /^fond-.*\.wav$/.test(entry.file || ''));
  }, { timeout: 15_000 }).toBe(true);
  await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
});

test('vidéo : une musique illisible est refusée dès le choix', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  // Un texte renommé .mp3 : la copie est posée puis sondée au choix —
  // ffmpeg n'y trouve aucune piste, le refus est immédiat (toast +
  // retour à « Sans musique »), pas après l'enregistrement.
  await page.locator('#statsVideoMusicFile').setInputFiles({
    name: 'faux.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('pas de la musique'),
  });
  await expect(page.locator('.gcm-toast.show').filter({ hasText: 'illisible' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#statsVideoMusic')).toHaveValue('');
  expect((await snapshot(page)).video.music).toBeNull();
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('vidéo : une musique récente introuvable est défaite dès le choix', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Une récente dont la copie n'est plus dans audio/ : la sonde répond
    // 404 et le choix est défait dès la sélection.
    expect((await request.put('/api/settings', {
      data: { recording: { audio_recent: [{ file: 'absente.mp3', name: 'Absente' }] } },
    })).ok()).toBeTruthy();
    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await page.locator('#statsVideoMusic').selectOption('lib:absente.mp3');
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'introuvable' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#statsVideoMusic')).toHaveValue('');
    expect((await snapshot(page)).video.music).toBeNull();
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo : un fichier de l\'ordinateur rejoint les musiques récentes', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    // Envoyée puis sondée lisible, la copie entre en tête des musiques
    // récentes (fond-b-<empreinte>.wav, cf. capture._save_uploaded_audio) :
    // référencée, elle n'est plus balayée.
    await page.locator('#statsVideoMusicFile').setInputFiles(wavFile('fond-b.wav', 1, 0));
    await expect(page.locator('#statsVideoMusic')).toHaveValue('upload');
    const recentEntry = async () => {
      const recent = (await (await request.get('/api/settings')).json()).recording?.audio_recent || [];
      return recent.find((entry) => /^fond-b-.*\.wav$/.test(entry.file || '')) || null;
    };
    await expect.poll(recentEntry, { timeout: 15_000 }).not.toBeNull();
    const entry = await recentEntry();
    expect(entry).toMatchObject({ name: 'fond-b.wav', start: 0, end: 0 });
    // Le choix est mémorisé comme une entrée de bibliothèque : la prochaine
    // ouverture la retrouve dans « Musiques récentes » et la repose.
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('statsVideoPrefs') || '{}'));
    expect(prefs.music).toBe('lib:' + entry.file);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo : les réglages de la carte sont repris (bornes, volume)', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Une musique de la bibliothèque, posée directement dans audio/ puis
    // déclarée récente avec ses bornes [3 s, 9 s] ; volume de carte non
    // standard (0,4 — un cran du curseur, pas 5). La conversion doit
    // reprendre ces trois réglages.
    const upload = await request.post('/upload_audio', {
      multipart: { audio: wavFile('fond-carte.wav', 2, 0) },
    });
    expect(upload.ok()).toBeTruthy();
    const audioFile = (await upload.json()).file;
    expect(audioFile).toMatch(/^fond-carte-.*\.wav$/);
    expect((await request.put('/api/settings', {
      data: {
        recording: {
          audio_recent: [{ file: audioFile, name: 'Fond', start: 3, end: 9 }],
          audio_volume: 0.4,
        },
      },
    })).ok()).toBeTruthy();

    // Conversion simulée : le formulaire reçu est relevé, la tâche finit
    // tout de suite (« * » ne franchit pas « / » : ?include_result couvert).
    let received = null;
    await page.route('**/process_recorded_video', async (route) => {
      received = {};
      for (const match of (route.request().postData() || '').matchAll(/name="([^"]+)"\r\n\r\n([^\r\n]*)/g)) {
        received[match[1]] = match[2];
      }
      await route.fulfill({
        status: 202, contentType: 'application/json',
        body: JSON.stringify({ success: true, task_id: 'stats-music-task' }),
      });
    });
    await page.route('**/tasks/stats-music-task*', async (route) => {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ state: 'finished', progress: 100, result: { file: 'music-fake.mp4', folder: null } }),
      });
    });

    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await page.locator('#statsVideoMusic').selectOption('lib:' + audioFile);
    await expect(page.locator('#statsVideoMusic')).toHaveValue('lib:' + audioFile);
    expect((await snapshot(page)).video.music).toMatchObject({ kind: 'library', file: audioFile, start: 3, end: 9 });
    // Le bloc des réglages s'affiche avec la musique : le curseur reprend
    // le volume de la carte (0,4 → 40 %), puis volume et fondus sont
    // réglés dans la fenêtre — c'est eux qui partent à la conversion.
    await expect(page.locator('#statsVideoMusicOptions')).toBeVisible();
    await expect(page.locator('#statsVideoMusicVolume')).toHaveValue('40');
    await page.locator('#statsVideoMusicVolume').fill('55');
    await page.locator('#statsVideoMusicFadeIn').fill('1.5');
    await page.locator('#statsVideoMusicFadeOut').fill('4');
    await page.locator('#statsVideoSize').selectOption('hd');
    await page.locator('#statsVideoDuration').selectOption('6');
    await page.locator('#btnStatsVideoStart').click();
    await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');

    expect(received).toMatchObject({
      audio: audioFile, audio_start: '3', audio_end: '9', audio_volume: '0.55',
      audio_loop: '1', audio_fade_in: '1.5', audio_fade_out: '4',
    });
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [], audio_volume: 1 } } });
  }
});

test('vidéo : un enchaînement de la carte est libellé et utilisable', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Deux morceaux de la bibliothèque, enchaînés par le serveur comme le
    // fait la carte (POST /api/audio/mix → enchainement-<empreinte>.flac).
    const uploadA = await request.post('/upload_audio', {
      multipart: { audio: wavFile('alpha.wav', 5, 0) },
    });
    const uploadB = await request.post('/upload_audio', {
      multipart: { audio: wavFile('beta.wav', 5, 0) },
    });
    expect(uploadA.ok() && uploadB.ok()).toBeTruthy();
    const fileA = (await uploadA.json()).file;
    const fileB = (await uploadB.json()).file;
    const mix = await request.post('/api/audio/mix', {
      data: { tracks: [fileA, fileB], crossfade_seconds: 1 },
    });
    expect(mix.ok()).toBeTruthy();
    const mixFile = (await mix.json()).file;
    expect(mixFile).toMatch(/^enchainement-.*\.flac$/);
    // Entrée récente SANS nom : le serveur y met alors le nom de fichier —
    // le libellé doit retomber sur les morceaux, pas « enchainement-… ».
    expect((await request.put('/api/settings', {
      data: {
        recording: {
          audio_recent: [{
            file: mixFile,
            playlist: [{ file: fileA, name: 'Alpha' }, { file: fileB, name: 'Beta' }],
          }],
        },
      },
    })).ok()).toBeTruthy();

    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    const option = page.locator(`#statsVideoMusic option[value="lib:${mixFile}"]`);
    await expect(option).toHaveCount(1);
    expect(await option.evaluate((o) => o.textContent)).toBe('Enchaînement : Alpha + Beta');
    // La bulle liste les morceaux de l'enchaînement, un par ligne.
    const title = await option.getAttribute('title');
    expect(title).toContain('Alpha');
    expect(title).toContain('Beta');

    // Le mix se choisit comme une autre musique ; la sonde de son fichier
    // donne la durée de l'enchaînement entier, et le hint nomme le sujet.
    await page.locator('#statsVideoMusic').selectOption('lib:' + mixFile);
    await expect(page.locator('#statsVideoMusic')).toHaveValue('lib:' + mixFile);
    await expect(page.locator('#statsVideoMusicHint')).toHaveText(/^Enchaînement de 2 morceaux/, { timeout: 15_000 });
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo : « Écouter » joue la musique choisie puis l\'arrête', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Une musique de la bibliothèque, jouable nativement (wav — pas de
    // repli « playable »), début de passage à 3 s.
    const upload = await request.post('/upload_audio', {
      multipart: { audio: wavFile('ecoute.wav', 30, 0) },
    });
    expect(upload.ok()).toBeTruthy();
    const audioFile = (await upload.json()).file;
    expect((await request.put('/api/settings', {
      data: { recording: { audio_recent: [{ file: audioFile, name: 'Écoute', start: 3, end: 0 }] } },
    })).ok()).toBeTruthy();

    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    const listen = page.locator('#btnStatsMusicListen');
    // Grisé tant qu'aucune musique n'est choisie.
    await expect(listen).toBeDisabled();
    await page.locator('#statsVideoMusic').selectOption('lib:' + audioFile);
    await expect(listen).toBeEnabled();

    await listen.click();
    await expect.poll(async () => (await snapshot(page)).video?.listening?.paused, { timeout: 15_000 }).toBe(false);
    // Le passage choisi commence à sa borne (3 s), pas à 0. `play()` lève
    // `paused` tout de suite, AVANT les métadonnées qui placent la lecture à
    // 3 s : attendre la position (un relevé immédiat lisait 0, ~1 fois sur 4).
    await expect.poll(async () => (await snapshot(page)).video?.listening?.currentTime, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(2.5);
    const listening = (await snapshot(page)).video.listening;
    expect(listening.currentTime).toBeLessThan(8);
    await expect(listen).toHaveAttribute('aria-pressed', 'true');

    // Re-clic : arrêt (aria-pressed retombé, plus d'Audio en cours).
    await listen.click();
    await expect.poll(async () => (await snapshot(page)).video?.listening).toBeNull();
    await expect(listen).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo : « Parcourir… » ouvre le sélecteur de fichier', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    // Le choix d'un fichier vit hors du select : l'ancienne option
    // « Un fichier de mon ordinateur… » s'ouvrait aussi aux flèches.
    const values = await page.locator('#statsVideoMusic option').evaluateAll((options) => options.map((o) => o.value));
    expect(values).not.toContain('pick');
    // Le bouton déclenche le sélecteur natif ; le fichier choisi devient
    // l'option 'upload' en fin de liste (upload + sonde en tâche de fond).
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('#btnStatsMusicBrowse').click(),
    ]);
    await chooser.setFiles(wavFile('parcours.wav', 1, 0));
    await expect(page.locator('#statsVideoMusic')).toHaveValue('upload');
    await expect(page.locator('#statsVideoMusic option[value="upload"]')).toHaveCount(1);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('le focus suit les étapes de la vidéo', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée : la tâche finit tout de suite en « finished »
  // (« * » ne franchit pas « / » : le motif couvre ?include_result=true).
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-focus-task' }),
    });
  });
  await page.route('**/tasks/stats-focus-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'finished', progress: 100, result: { file: 'focus-fake.mp4', folder: null } }),
    });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoStart').click();
  // « Créer la vidéo » disparaît avec son étape : le focus est passé à
  // « Annuler », seul bouton du pied encore visible (sinon <body>).
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('btnStatsVideoCancel');
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');
  // Phase « done » : le MP4 est déjà dans le dossier des vidéos —
  // « Afficher dans le dossier » est l'action principale et prend le focus.
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('btnStatsVideoReveal');
  await expect(page.locator('#btnStatsVideoReveal')).toHaveClass(/btn-primary/);
  await expect(page.locator('#btnStatsVideoDownload')).toHaveClass(/btn-secondary/);
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('modifier les réglages ramène à l\'étape de préparation', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée : la tâche finit tout de suite en « finished »
  // (« * » ne franchit pas « / » : le motif couvre ?include_result=true).
  await page.route('**/process_recorded_video', async (route) => {
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-edit-task' }),
    });
  });
  await page.route('**/tasks/stats-edit-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'finished', progress: 100, result: { file: 'edit-fake.mp4', folder: null } }),
    });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  // « Modifier les réglages » n'existe qu'à l'étape finale.
  await expect(page.locator('#btnStatsVideoEdit')).toBeHidden();
  await page.locator('#btnStatsVideoStart').click();
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');

  await expect(page.locator('#btnStatsVideoEdit')).toBeVisible();
  await page.locator('#btnStatsVideoEdit').click();
  await expect(page.locator('#statsVideoSetup')).toBeVisible();
  await expect(page.locator('#btnStatsVideoStart')).toBeVisible();
  // Le focus suit l'étape (même mécanisme qu'à l'ouverture).
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('btnStatsVideoStart');
  const video = (await snapshot(page)).video;
  expect(video.phase).toBe('setup');
  expect(video.file).toBeNull();

  // La fenêtre est redevenue fonctionnelle : durée changée, enregistrement
  // reparti — puis annulé (confirmation, la prise serait perdue).
  await page.locator('#statsVideoDuration').selectOption('15');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStatus')).toContainText('Enregistrement', { timeout: 30_000 });
  expect((await snapshot(page)).video?.phase).toBe('recording');
  await page.locator('#btnStatsVideoCancel').click();
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('abandonner la vidéo en cours demande confirmation', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  // 30 s : la phase « recording » dure, la conversion (tâche serveur)
  // n'est jamais atteinte — le test reste rapide.
  await page.locator('#statsVideoDuration').selectOption('30');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStatus')).toContainText('Enregistrement', { timeout: 30_000 });

  // Échap : la confirmation s'ouvre, « Annuler » laisse l'enregistrement
  // tourner.
  await page.locator('#statsVideoModal').press('Escape');
  const confirm = page.locator('.gcm-confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="cancel"]').click();
  // Le nœud survit au fondu de fermeture : attendre son retrait du DOM
  // avant la sortie suivante, sinon deux confirmations cohabiteraient.
  await expect(confirm).toHaveCount(0);
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await expect(page.locator('#statsVideoStatus')).toContainText('Enregistrement');

  // « Annuler » de la fenêtre : même confirmation ; « Arrêter » abandonne.
  await page.locator('#btnStatsVideoCancel').click();
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-gcm-role="confirm"]').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect((await snapshot(page)).video).toBeNull();
  expect(errors).toEqual([]);
});

test("l'aperçu joue la vidéo sans l'enregistrer", async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  await page.locator('#btnStatsVideoPreview').click();
  // Phase « preview » : le bloc de la prise est affiché, l'animation joue
  // en direct — « Arrêter l'aperçu » remplace « Annuler ».
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await expect(page.locator('#statsVideoStatus')).toContainText('Aperçu');
  await expect(page.locator('#btnStatsVideoStopPreview')).toBeVisible();
  await expect(page.locator('#btnStatsVideoCancel')).toBeHidden();
  expect((await snapshot(page)).video?.phase).toBe('preview');

  // « Arrêter l'aperçu » : retour aux réglages, rien d'enregistré.
  await page.locator('#btnStatsVideoStopPreview').click();
  await expect(page.locator('#statsVideoSetup')).toBeVisible();
  expect((await snapshot(page)).video?.phase).toBe('setup');

  // Fin naturelle (~6 s) : retour automatique aux réglages, et le toast
  // dit que rien n'a été enregistré.
  await page.locator('#btnStatsVideoPreview').click();
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 15_000 }).toBe('setup');
  await expect(page.locator('.gcm-toast.show').filter({ hasText: "rien n'a été enregistré" })).toBeVisible();

  // La croix ferme librement pendant l'aperçu : pas de confirmation (elle
  // n'intercepte que la phase « recording »), la vidéo est relâchée —
  // releaseVideo ne s'exécute qu'à hidden.bs.modal, à la fin du fondu.
  await page.locator('#btnStatsVideoPreview').click();
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await page.locator('#btnStatsVideoClose').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  await expect(page.locator('.gcm-confirm-modal')).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page)).video).toBeNull();
  expect(errors).toEqual([]);
});

test("le format portrait produit un canevas 9:16", async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('portrait');
  await page.locator('#btnStatsVideoPreview').click();
  // L'aperçu peint dans un canevas 1080 × 1920 (Stories, Reels, Shorts) —
  // c'est la même machinerie que l'enregistrement.
  const canvas = page.locator('#statsVideoStage canvas');
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((c) => [c.width, c.height])).toEqual([1080, 1920]);
  await page.locator('#btnStatsVideoStopPreview').click();
  await expect(page.locator('#statsVideoSetup')).toBeVisible();
  expect(errors).toEqual([]);
});

test('vidéo du tableau entier : ouverture, chaque graphique, musique choisie', async ({ page, request }) => {
  test.setTimeout(150_000);
  // Trois graphiques : un chiffre clé (compte), des barres (révélées), un
  // anneau (entier) — 3 s d'ouverture + 3 × 4 s + 3 s de fermeture.
  const items = [
    { size: 'S', spec: { id: 'dddd01', groupBy: 'none', view: { chart: 'number' } } },
    { size: 'M', spec: { id: 'dddd02', groupBy: 'month_of_year', view: { chart: 'bar' } } },
    { size: 'M', spec: { id: 'dddd03', groupBy: 'cache_type', view: { chart: 'donut' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await expect(page.locator('#statsVideoTitle')).toHaveText('Vidéo du tableau de bord');
  await expect(page.locator('#statsVideoDurationLabel')).toHaveText('Durée de chaque graphique');
  await page.locator('#statsVideoDuration').selectOption('4');
  // 3 s d'ouverture + 3 × 4 s + 3 s de fermeture (bookend).
  await expect(page.locator('#statsVideoTotal')).toContainText('3 graphiques, 18 secondes en tout');
  // Musique : un fichier de l'ordinateur (2 s, bouclé par le serveur).
  await page.locator('#statsVideoMusicFile').setInputFiles(wavFile('fond.wav', 2, 0));
  await expect(page.locator('#statsVideoMusic')).toHaveValue('upload');
  expect((await snapshot(page)).video).toMatchObject({ mode: 'dashboard', slides: 3, music: { kind: 'upload', file: 'fond.wav' } });

  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#btnStatsVideoStart').click();
  await expect(page.locator('#statsVideoStage canvas')).toBeVisible();
  await expect(page.locator('#statsVideoStatus')).toContainText('graphique', { timeout: 10_000 });
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 120_000 }).toBe('done');
  const video = (await snapshot(page)).video;
  try {
    expect(video.file).toMatch(/^Mon_bilan.*\.mp4$/);
    const body = await (await request.get(`/download_video/${encodeURIComponent(video.file)}`)).body();
    // Piste audio AAC présente : la musique a bien été posée.
    expect(body.includes(Buffer.from('mp4a'))).toBe(true);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    if (video?.file && video.folder) fs.rmSync(path.join(video.folder, video.file), { force: true });
    // Le fichier choisi a rejoint les musiques récentes en tâche de fond
    // (préférence globale partagée, cf. AGENTS.md) : attendre que
    // l'écriture ait atterri avant de vider — sinon elle pourrait
    // ressortir après la remise à zéro.
    await expect.poll(async () => {
      const recent = (await (await request.get('/api/settings')).json()).recording?.audio_recent || [];
      return recent.some((entry) => /^fond-.*\.wav$/.test(entry.file || ''));
    }, { timeout: 15_000 }).toBe(true);
    await request.put('/api/settings', { data: { recording: { audio_recent: [] } } });
  }
});

test('vidéo du tableau : un seul graphique reste au singulier', async ({ page, request }) => {
  // Un tableau à 1 graphique : « 1 graphique », pas « 1 graphiques ».
  const items = [
    { size: 'M', spec: { id: 'dddd01', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  const total = page.locator('#statsVideoTotal');
  // Pas d'enregistrement : 3 s d'ouverture + 1 × 6 s (défaut) + 3 s de
  // fermeture, puis 4 s par graphique.
  await expect(total).toHaveText("1 graphique, 12 secondes en tout : la vidéo s'enregistre en temps réel.");
  await page.locator('#statsVideoDuration').selectOption('4');
  await expect(total).toHaveText("1 graphique, 10 secondes en tout : la vidéo s'enregistre en temps réel.");

  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('vidéo du tableau : choisir les écrans et leur ordre', async ({ page, request }) => {
  // Trois graphiques aux titres distincts : la liste « Écrans » les montre
  // dans l'ordre du tableau, chacun excluable et déplaçable.
  const items = [
    { size: 'S', spec: { id: 'dddd01', groupBy: 'none', view: { chart: 'number' }, title: 'Le total' } },
    { size: 'M', spec: { id: 'dddd02', groupBy: 'month_of_year', view: { chart: 'bar' }, title: 'Par mois' } },
    { size: 'M', spec: { id: 'dddd03', groupBy: 'cache_type', view: { chart: 'donut' }, title: 'Par type' } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  const rows = page.locator('#statsVideoSlidesList .stats-video-slide');
  await expect(rows).toHaveCount(3);
  await expect(rows.locator('.form-check-label')).toHaveText(['Le total', 'Par mois', 'Par type']);
  const labels = () => rows.locator('.form-check-label').allTextContents();

  // Décocher le 2ᵉ : le total annoncé le retire (3 + 2 × 6 + 3 = 18 s).
  await rows.nth(1).locator('input[type="checkbox"]').uncheck();
  await expect(page.locator('#statsVideoTotal')).toContainText('2 graphiques, 18 secondes en tout');
  expect((await snapshot(page)).video.excluded).toEqual(['dddd02']);

  // « Descendre » sur la 1ʳᵉ ligne : l'ordre du DOM (et du relevé) change,
  // la case décochée suit son graphique.
  await rows.nth(0).locator('button[data-move="down"]').click();
  expect(await labels()).toEqual(['Par mois', 'Le total', 'Par type']);
  await expect(rows.nth(0).locator('button[data-move="up"]')).toBeDisabled();
  await expect(rows.nth(0).locator('input[type="checkbox"]')).not.toBeChecked();
  await expect(rows.nth(1).locator('input[type="checkbox"]')).toBeChecked();

  // Tout décoché : pas de total, « Créer » et « Aperçu » grisés.
  await rows.nth(1).locator('input[type="checkbox"]').uncheck();
  await rows.nth(2).locator('input[type="checkbox"]').uncheck();
  await expect(page.locator('#statsVideoTotal')).toHaveText('Cochez au moins un graphique.');
  await expect(page.locator('#btnStatsVideoStart')).toBeDisabled();
  await expect(page.locator('#btnStatsVideoPreview')).toBeDisabled();

  // Une case recochée : les boutons et le total reviennent (3 + 6 + 3).
  await rows.nth(0).locator('input[type="checkbox"]').check();
  await expect(page.locator('#statsVideoTotal')).toContainText('1 graphique, 12 secondes en tout');
  await expect(page.locator('#btnStatsVideoStart')).toBeEnabled();
  await expect(page.locator('#btnStatsVideoPreview')).toBeEnabled();
  expect((await snapshot(page)).video.excluded).toEqual(['dddd01', 'dddd03']);

  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('vidéo du tableau : image d\'ouverture et écran de fin au choix', async ({ page, request }) => {
  test.setTimeout(90_000);
  // L'image envoyée rejoint la bibliothèque de l'onglet Images (préférence
  // partagée du runtime) : elle n'est retirée en sortie que si elle n'y
  // était pas déjà.
  const logo = path.join(HERE, 'fixtures', 'logo-opaque.png');
  const listed = async () => ((await (await request.get('/api/images')).json()).files || []).map((f) => f.file);
  const before = await listed();
  const items = [
    { size: 'M', spec: { id: 'dddd01', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  let file = null;
  try {
    await dashboardAction(page, 'video-dashboard');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await expect(page.locator('#statsVideoOpening')).toBeVisible();
    await page.locator('#statsVideoDuration').selectOption('4');
    // Écran de fin par défaut : 3 + 4 + 3 s ; décoché, 3 s de moins.
    await expect(page.locator('#statsVideoOutro')).toBeChecked();
    await expect(page.locator('#statsVideoTotal')).toContainText('1 graphique, 10 secondes en tout');
    await page.locator('#statsVideoOutro').uncheck();
    await expect(page.locator('#statsVideoTotal')).toContainText('1 graphique, 7 secondes en tout');

    await page.locator('#statsVideoImageFile').setInputFiles(logo);
    await expect.poll(async () => (await snapshot(page)).video?.image).toMatch(/^[0-9a-f]{16}\.\w+$/);
    file = (await snapshot(page)).video.image;
    await expect(page.locator('#statsVideoImage')).toHaveValue(file);
    expect((await snapshot(page)).video.outro).toBe(false);

    // Aperçu : pendant l'ouverture, le haut de l'écran porte l'image (des
    // pixels autres que le fond au-dessus du nom).
    await page.locator('#statsVideoSize').selectOption('hd');
    await page.locator('#btnStatsVideoPreview').click();
    const stage = page.locator('#statsVideoStage canvas');
    await expect(stage).toBeVisible();
    await expect.poll(() => stage.evaluate((c) => {
      const g = c.getContext('2d');
      const [r, gr, b] = g.getImageData(4, 4, 1, 1).data;
      const data = g.getImageData(0, 0, c.width, Math.round(c.height * 0.45)).data;
      let other = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - gr) + Math.abs(data[i + 2] - b) > 30) other++;
      }
      return other;
    }), { timeout: 5_000 }).toBeGreaterThan(20_000);
    // Sans écran de fin, l'aperçu finit sur le graphique : jamais « fin ».
    const wheres = [];
    await page.exposeFunction('noteWhere', (text) => wheres.push(text));
    await page.locator('#statsVideoStatus').evaluate((el) => {
      new MutationObserver(() => window.noteWhere(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
    });
    await expect(page.locator('#btnStatsVideoPreview')).toBeVisible({ timeout: 15_000 });
    expect(wheres.some((text) => text.includes('graphique 1 / 1'))).toBe(true);
    expect(wheres.some((text) => text.includes('(fin)'))).toBe(false);

    // Réouverture : image et choix de fin retrouvés (préférences locales).
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    await dashboardAction(page, 'video-dashboard');
    await expect(page.locator('#statsVideoImage')).toHaveValue(file);
    await expect(page.locator('#statsVideoOutro')).not.toBeChecked();
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    if (file && !before.includes(file)) await request.post('/api/images/delete', { data: { file } });
  }
});

test('vidéo du tableau : l\'anneau et la grille s\'animent', async ({ page, request }) => {
  // Les formes « statiques » se révèlent clé après clé, comme les barres au
  // fil de l'axe : parts de l'anneau qui balaient, cases de la grille qui
  // se remplissent. Avant, elles restaient figées tout l'écran.
  const items = [
    { size: 'M', spec: { id: 'dddd01', groupBy: 'cache_type', view: { chart: 'donut' } } },
    { size: 'L', spec: { id: 'dddd02', groupBy: 'dt', view: { chart: 'challenge' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  // 10 s par écran : la révélation occupe les 7 premières secondes, assez
  // pour deux relevés éloignés sans risquer la pause de fin.
  await page.locator('#statsVideoDuration').selectOption('10');
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#btnStatsVideoPreview').click();
  const stage = page.locator('#statsVideoStage canvas');
  await expect(stage).toBeVisible();
  // Empreinte réduite de l'image peinte (1 octet sur 4001) : deux empreintes
  // différentes = l'écran progresse ; figée, l'image serait identique.
  const imprint = () => stage.evaluate((c) => {
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let hash = 0;
    for (let i = 0; i < data.length; i += 4001) hash = (hash * 31 + data[i]) >>> 0;
    return hash;
  });
  const status = page.locator('#statsVideoStatus');
  for (const where of ['graphique 1 / 2', 'graphique 2 / 2']) {
    await expect(status).toContainText(where, { timeout: 30_000 });
    // Après le fondu d'entrée (0,5 s) : deux relevés à ~2 s d'écart, bien
    // avant la fin de l'animation (7 s).
    await page.waitForTimeout(800);
    const before = await imprint();
    await page.waitForTimeout(2000);
    expect(await imprint()).not.toBe(before);
  }
  await page.locator('#btnStatsVideoStopPreview').click();
  await expect(page.locator('#statsVideoSetup')).toBeVisible();
  expect(errors).toEqual([]);
});

test('vidéo du tableau : « calée sur la musique » suit la fenêtre du passage', async ({ page, request }) => {
  // Deux graphiques : la fenêtre musicale est répartie entre eux.
  const items = [
    { size: 'S', spec: { id: 'cccc01', groupBy: 'none', view: { chart: 'number' } } },
    { size: 'M', spec: { id: 'cccc02', groupBy: 'month_of_year', view: { chart: 'bar' } } },
  ];
  const doc = { v: 1, active: 'aaaaaa', dashboards: [{ id: 'aaaaaa', name: 'Mon bilan', period: { kind: 'all' }, items }] };
  expect((await request.put('/api/dashboards', { data: doc })).ok()).toBeTruthy();
  const errors = await openStats(page);
  try {
    // Une musique de 20 s en bibliothèque : sa durée est sondée à la
    // sélection — la case n'est proposée qu'alors.
    const upload = await request.post('/upload_audio', {
      multipart: { audio: wavFile('calee.wav', 20, 0) },
    });
    expect(upload.ok()).toBeTruthy();
    const audioFile = (await upload.json()).file;
    expect((await request.put('/api/settings', {
      data: { recording: { audio_recent: [{ file: audioFile, name: 'Calée' }] } },
    })).ok()).toBeTruthy();

    await dashboardAction(page, 'video-dashboard');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await page.locator('#statsVideoMusic').selectOption('lib:' + audioFile);
    const fit = page.locator('#statsVideoFitMusic');
    // Grisée tant que la sonde n'a pas répondu (durée inconnue).
    await expect(fit).toBeEnabled({ timeout: 15_000 });
    await fit.check();

    // La durée choisie est figée (sa valeur survit au décochage) ; le
    // total annonce la répartition : (20 − 6) / 2 par écran → 3 + 2 × 7
    // + 3 = 20 s. Le hint ne promet plus de boucle ni de coupure.
    await expect(page.locator('#statsVideoDuration')).toBeDisabled();
    await expect(page.locator('#statsVideoTotal'))
      .toHaveText("2 graphiques, calée sur la musique : 0:20 en tout : la vidéo s'enregistre en temps réel.");
    await expect(page.locator('#statsVideoMusicHint')).toContainText('la vidéo suit la musique');
    expect((await snapshot(page)).video.fitToMusic).toBe(true);
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('statsVideoPrefs') || '{}'));
    expect(prefs.fitToMusic).toBe(true);

    // Décochée : la durée redevient éditable et le total reparle en
    // secondes choisies.
    await fit.uncheck();
    await expect(page.locator('#statsVideoDuration')).toBeEnabled();
    await expect(page.locator('#statsVideoTotal')).toContainText('secondes en tout');
    expect((await snapshot(page)).video.fitToMusic).toBe(false);
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', { data: { recording: { audio_recent: [], audio_volume: 1 } } });
  }
});

test('vidéo : « Reprendre les réglages de la carte » applique volume et fondus', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  try {
    // Réglages de la carte posés : volume non standard, les deux fondus
    // activés — et une musique en bibliothèque pour afficher le bloc.
    const upload = await request.post('/upload_audio', {
      multipart: { audio: wavFile('repris.wav', 5, 0) },
    });
    expect(upload.ok()).toBeTruthy();
    const audioFile = (await upload.json()).file;
    expect((await request.put('/api/settings', {
      data: {
        recording: {
          audio_recent: [{ file: audioFile, name: 'Reprise' }],
          audio_volume: 0.42,
          audio_fade_in: true, audio_fade_in_seconds: 1.5,
          audio_fade_out: true, audio_fade_out_seconds: 4,
        },
      },
    })).ok()).toBeTruthy();

    await cardAction(page, target.id, 'video');
    await expect(page.locator('#statsVideoModal')).toBeVisible();
    await page.locator('#statsVideoMusic').selectOption('lib:' + audioFile);
    await expect(page.locator('#statsVideoMusicOptions')).toBeVisible();
    // Des réglages différents saisis : le bouton les remplace par ceux
    // de la carte.
    await page.locator('#statsVideoMusicVolume').fill('70');
    await page.locator('#statsVideoMusicFadeIn').fill('0');
    await page.locator('#statsVideoMusicFadeOut').fill('2');

    await page.locator('#btnStatsMusicFromMap').click();
    await expect(page.locator('.gcm-toast.show').filter({ hasText: 'Réglages de la carte repris' })).toBeVisible();
    await expect(page.locator('#statsVideoMusicVolume')).toHaveValue('42');
    await expect(page.locator('#statsVideoMusicVolumeOut')).toHaveText('42 %');
    await expect(page.locator('#statsVideoMusicFadeIn')).toHaveValue('1.5');
    await expect(page.locator('#statsVideoMusicFadeOut')).toHaveValue('4');
    // Les réglages repris sont persistés comme ceux saisis à la main.
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('statsVideoPrefs') || '{}'));
    expect(prefs).toMatchObject({ musicVolume: 0.42, musicFadeIn: 1.5, musicFadeOut: 4 });
    await page.locator('#btnStatsVideoCancel').click();
    await expect(page.locator('#statsVideoModal')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/settings', {
      data: { recording: { audio_recent: [], audio_volume: 1, audio_fade_in: false, audio_fade_out: false } },
    });
  }
});

test('vidéo : la prise est délestée au serveur (flux, recorded_file)', async ({ page, request }) => {
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });
  // Conversion simulée : le formulaire reçu est relevé — en chemin flux,
  // il désigne le brut posé (recorded_file) au lieu du champ video.
  let received = null;
  await page.route('**/process_recorded_video', async (route) => {
    received = {};
    for (const match of (route.request().postData() || '').matchAll(/name="([^"]+)"\r\n\r\n([^\r\n]*)/g)) {
      received[match[1]] = match[2];
    }
    await route.fulfill({
      status: 202, contentType: 'application/json',
      body: JSON.stringify({ success: true, task_id: 'stats-stream-task' }),
    });
  });
  await page.route('**/tasks/stats-stream-task*', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ state: 'finished', progress: 100, result: { file: 'stream-fake.mp4', folder: null } }),
    });
  });
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('hd');
  await page.locator('#statsVideoDuration').selectOption('6');
  // Le flux s'ouvre dès le départ de la prise (video_stream_begin).
  const streamBegin = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/video_stream_begin'));
  await page.locator('#btnStatsVideoStart').click();
  await streamBegin;
  await expect.poll(async () => (await snapshot(page)).video?.phase, { timeout: 60_000 }).toBe('done');

  expect(received.video).toBeUndefined();
  expect(received.recorded_file).toMatch(/^raw_.*\.webm$/);
  // Le brut remuxé reste servi par le serveur (repli WebM, Range).
  const raw = await request.get('/recorded_video/' + encodeURIComponent(received.recorded_file));
  expect(raw.ok()).toBeTruthy();
  expect((await raw.body()).length).toBeGreaterThan(100);
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});

test('les réglages de la fenêtre vidéo sont mémorisés', async ({ page, request }) => {
  // localStorage statsVideoPrefs : format, une durée par mode (graphique /
  // tableau, axes indépendants), musique de bibliothèque — pas testée ici,
  // les entrées « lib: » exigent des fichiers dans audio/.
  const { errors, card: target } = await openWithChart(page, request, {
    groupBy: 'month_of_year', view: { chart: 'bar' },
  });

  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await page.locator('#statsVideoSize').selectOption('square');
  await page.locator('#statsVideoDuration').selectOption('15');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();

  // Rouverte : format et durée du mode graphique retrouvés.
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoSize')).toHaveValue('square');
  await expect(page.locator('#statsVideoDuration')).toHaveValue('15');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();

  // Le mode tableau a sa propre durée (par graphique).
  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoModal')).toBeVisible();
  await expect(page.locator('#statsVideoSize')).toHaveValue('square');
  await page.locator('#statsVideoDuration').selectOption('10');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();

  await dashboardAction(page, 'video-dashboard');
  await expect(page.locator('#statsVideoSize')).toHaveValue('square');
  await expect(page.locator('#statsVideoDuration')).toHaveValue('10');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();

  // Pas de fuite entre modes : le graphique garde ses propres réglages.
  await cardAction(page, target.id, 'video');
  await expect(page.locator('#statsVideoSize')).toHaveValue('square');
  await expect(page.locator('#statsVideoDuration')).toHaveValue('15');
  await page.locator('#btnStatsVideoCancel').click();
  await expect(page.locator('#statsVideoModal')).toBeHidden();
  expect(errors).toEqual([]);
});
