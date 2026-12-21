// Capture les vignettes animées des préréglages du survol 3D (lot 8b) :
// le survol RÉEL, vraies tuiles (photos IGN du Mont-Blanc, relief AWS), une
// fois par préréglage (Balade, Cinéma, Panorama). Les images sont relevées à
// des jalons de position de lecture q — indépendants du temps réel, donc
// strictement comparables d'un préréglage à l'autre (même terrain au même
// instant du survol) — puis assemblées en webp animés par assemble_webp.py.
//
// Usage : node tools/capture_p3d_presets/capture.mjs
// Prérequis : la fixture GPX fabriquée (fixture-mont-blanc.gpx — trouvailles
// fictives le long de la vallée de Chamonix, toutes en France → le fond
// « auto » réalise les photos IGN), un accès réseau (tuiles IGN et terrain).
// Le serveur tourne dans un runtime jetable : aucune donnée réelle n'est
// touchée. Réseau NON intercepté — c'est le but : de vraies tuiles.

import { chromium } from '@playwright/test';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixture-mont-blanc.gpx');
const FRAMES_DIR = path.join(HERE, 'frames');
const PORT = Number(process.env.CAPTURE_PORT || 5199);
const BASE = `http://127.0.0.1:${PORT}`;

// Fenêtre de capture en position de lecture q ∈ [0, 1] : cœur de la vallée,
// le massif en vue — hors ouverture et clôture du survol.
const Q_START = 0.30;
const Q_END = 0.55;
const FRAME_COUNT = 24;
const PRESETS = ['balade', 'cinema', 'panorama'];

const python = process.platform === 'win32'
  ? path.resolve('.venv', 'Scripts', 'python.exe')
  : path.resolve('.venv', 'bin', 'python');

function startServer(runtime) {
  const child = spawn(python, ['tests/e2e/run_server.py'], {
    env: { ...process.env, MYGCFLOW_E2E_PORT: String(PORT), MYGCFLOW_E2E_RUNTIME: runtime, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write(`[serveur] ${d}`));
  return child;
}

async function waitServer() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${BASE}/db_status`);
      if (r.ok) return;
    } catch { /* pas encore levé */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('serveur trop long à lever');
}

// Lecture pilotée déterministement par l'API du module (comme les tests).
const startPlayback = (page) => page.evaluate(async () => (await import('/static/js/index.js')).startAnimation());
const stopPlayback = (page) => page.evaluate(async () => (await import('/static/js/index.js')).stopAnimation());
const view3d = (page) => page.evaluate(() => window.getParcoursSnapshot().view3d);

async function capturePreset(page, preset, outDir) {
  // Le préréglage posé par sa carte — le geste réel.
  await page.locator('a[href="#animation"]').click();
  await page.locator('#cameraConfigTab').click();
  await page.locator(`[data-p3d-preset="${preset}"]`).click();
  await page.waitForTimeout(600);

  // Lecture CONTINUE, la plus lente : les tuiles arrivent progressivement au
  // fil du mouvement — pas de saut brutal qui laisserait les mailles du
  // relief et les tuiles de la lisière à charge devant la caméra (artefacts
  // noirs striés). La préparation, rejouée d'office au premier lancement,
  // remplit en outre le cache disque du relais : les passages suivants —
  // et les autres préréglages, mêmes positions — sont à chaud.
  await page.locator('a[href="#animation"]').click();
  await page.locator('#selectRhythmPreset').selectOption('slow').catch(() => {});
  await page.evaluate(() => {
    // Le chrome (badge du nom, pilule d'info, contrôles) n'est pas forcément
    // DANS l'hôte — frère positionné au-dessus. Masquage par géométrie :
    // tout élément visible dont la boîte croise celle du canvas sans être le
    // canvas ni un de ses ancêtres. La capture d'élément découpant la région
    // du viewport, seul le rendu nu y reste.
    const canvas = document.querySelector('.parcours-3d-host canvas');
    if (!canvas) return;
    const box = canvas.getBoundingClientRect();
    const keep = new Set([canvas]);
    for (let n = canvas.parentElement; n; n = n.parentElement) keep.add(n);
    const overlaps = (r) => r.width > 0 && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
    for (const el of document.querySelectorAll('body *')) {
      if (keep.has(el) || el.contains(canvas)) continue;
      const r = el.getBoundingClientRect();
      if (overlaps(r)) {
        const cs = getComputedStyle(el);
        if (cs.position === 'absolute' || cs.position === 'fixed') el.style.setProperty('display', 'none', 'important');
      }
    }
  });
  await startPlayback(page);
  for (let i = 0; i < 600; i++) {
    if ((await view3d(page))?.playing) break;
    await page.waitForTimeout(500);
  }
  if (!(await view3d(page))?.playing) throw new Error('lecture jamais partie');
  console.log('  lecture partie — jalons du trajet', Q_START, '→', Q_END);
  const milestones = Array.from({ length: FRAME_COUNT }, (_, i) => Q_START + ((Q_END - Q_START) * i) / (FRAME_COUNT - 1));
  let next = 0;
  let frame = 0;
  const deadline = Date.now() + 12 * 60_000;
  while (next < milestones.length && Date.now() < deadline) {
    const v = await view3d(page);
    if (!v?.playing) break;
    const prog = v?.progress;
    if (prog == null) { await page.waitForTimeout(120); continue; }
    if (prog >= milestones[next]) {
      // Le CANVAS seul, pas l'hôte : le rendu nu — badges, pilules et
      // contrôles sont du DOM posé au-dessus, jamais dans le canvas (les
      // vignettes 2D du projet sont des images nues, même convention).
      await page.locator('.parcours-3d-host canvas').first().screenshot({ path: path.join(outDir, `${String(frame).padStart(3, '0')}.png`) });
      frame += 1;
      next += 1;
      if (frame % 8 === 0) console.log(`  ${frame}/${FRAME_COUNT} images…`);
    } else {
      await page.waitForTimeout(50);
    }
  }
  await stopPlayback(page);
  await page.waitForTimeout(600);
  console.log(`  ${frame}/${FRAME_COUNT} images capturées`);
  if (frame < 6) throw new Error(`capture insuffisante pour ${preset} (${frame} images)`);
}

async function main() {
  const runtime = mkdtempSync(path.join(tmpdir(), 'mygcflow-p3d-capture-'));
  console.log(`runtime jetable : ${runtime}`);
  const server = startServer(runtime);
  try {
    await waitServer();
    const browser = await chromium.launch({
      args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--use-gl=swiftshader'],
    });
    try {
      const context = await browser.newContext({ viewport: { width: 900, height: 620 } });
      const page = await context.newPage();
      page.on('pageerror', (e) => console.warn(`[pageerror] ${e.message}`));

      // Import du GPX fabriqué (base vierge — pas de fenêtre de confirmation).
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.mygcflowReady === true, null, { timeout: 60_000 });
      await page.locator('#file-input').setInputFiles(FIXTURE);
      for (let i = 0; i < 60; i++) {
        const count = await page.evaluate(async () => (await import('/static/js/index.js')).geocachesCount);
        if (count > 0) break;
        if (i === 59) throw new Error('import GPX jamais abouti (0 cache après 45 s)');
        await page.waitForTimeout(750);
      }
      // Parcours sur la journée des trouvailles.
      const resp = await page.request.post(`${BASE}/api/parcours`, { data: { name: 'Mont-Blanc', date_start: '2025-07-12', date_end: '2025-07-12' } });
      if (resp.status() !== 201) throw new Error(`création du parcours : ${resp.status()}`);

      await page.goto(`${BASE}/parcours`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.mygcflowParcoursLoaded === true, null, { timeout: 60_000 });
      await page.locator('#btnParcours3d').click();
      for (let i = 0; i < 120; i++) {
        if ((await view3d(page))?.active) break;
        await page.waitForTimeout(500);
      }
      if (!(await view3d(page))?.active) throw new Error('la vue 3D ne s\'est pas ouverte');
      console.log('vue 3D ouverte — les tuiles réelles se chargent (IGN + relief)…');
      await page.waitForTimeout(5000);

      for (const preset of PRESETS) {
        const outDir = path.join(FRAMES_DIR, preset);
        rmSync(outDir, { recursive: true, force: true });
        mkdirSync(outDir, { recursive: true });
        console.log(`préréglage ${preset}…`);
        await capturePreset(page, preset, outDir);
      }
      console.log('captures terminées — lancer assemble_webp.py');
    } finally {
      await browser.close();
    }
  } finally {
    server.kill();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
