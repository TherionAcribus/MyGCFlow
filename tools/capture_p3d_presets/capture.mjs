// Capture les vignettes animées des préréglages du survol 3D (lots 8b/8c) :
// le survol RÉEL, vraies tuiles (photos IGN du Mont-Blanc, relief AWS réel),
// une fois par préréglage (Balade, Cinéma, Panorama). Les trois vignettes
// montrent la MÊME trajectoire de caméra — même cadrage, trois ambiances :
// seuls relief, ombrage, ciel et éclairage diffèrent d'un préréglage à
// l'autre. Les images sont relevées par SAUTS de chronologie (aperçu en
// pause + seekAnimationToDate) à des jalons de position q — strictement
// identiques d'un préréglage à l'autre, donc frames synchronisées — puis
// assemblées en webp animés par assemble_webp.py.
//
// Usage : node tools/capture_p3d_presets/capture.mjs
// Prérequis : la fixture GPX fabriquée (fixture-mont-blanc.gpx — trouvailles
// fictives le long de la vallée de Chamonix, toutes en France → le fond
// « auto » réalise les photos IGN), un accès réseau (tuiles IGN et terrain).
// Le serveur tourne dans un runtime jetable : aucune donnée réelle n'est
// touchée. Réseau NON intercepté — c'est le but : de vraies tuiles.
//
// Altitudes RÉELLES : tests/e2e/run_server.py pose par setdefault une tuile
// Terrarium synthétique (rampe recommençant à chaque frontière de tuile —
// falaises striées artificielles). Le gabarit AWS réel est passé ici dans
// l'environnement du spawn, qui prime sur le setdefault.

import { chromium } from '@playwright/test';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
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
const MIN_FRAMES = 20;
// Stabilisation après chaque saut : tuiles IGN et relief réels à charger.
// La première passe est la plus lente — le relais IGN a un cache disque
// partagé entre préréglages au sein du même runtime.
const SETTLE_MS = 4000;
// Tolérance de convergence du saut, en quanta : le saut vise la fin du
// jour fictif du jalon (±1 quantum) et les jalons arrondis peuvent dériver
// d'un cran.
const Q_TOLERANCE = 2;

// Recettes COMPLÈTES tirées de static/js/survol3d_presets.mjs. Randonnée et
// Grands voyages se définissent par leur caméra autant que par leur ambiance
// — contrairement aux trois vignettes historiques (même cadrage, trois
// ambiances), ils sont capturés chacun avec SA recette réelle : la vignette
// montre ce que le préréglage fait vraiment, douceur comprise (la trajectoire
// lissée diffère d'un niveau à l'autre, même en sauts de pause).
const PRESETS = {
  randonnee: {
    pitch: 56, zoom: 16.2, auto_zoom: true, orientation: 'follow', smoothness: 'reactive',
    terrain: true, exaggeration: 1.0, hillshade: true, sky: true, lighting: true,
  },
  voyage: {
    pitch: 68, zoom: 14.2, auto_zoom: true, orientation: 'follow', smoothness: 'gentle',
    terrain: true, exaggeration: 1.0, hillshade: true, sky: true, lighting: false,
  },
};

const python = process.platform === 'win32'
  ? path.resolve('.venv', 'Scripts', 'python.exe')
  : path.resolve('.venv', 'bin', 'python');

function startServer(runtime) {
  const child = spawn(python, ['tests/e2e/run_server.py'], {
    env: {
      ...process.env,
      MYGCFLOW_E2E_PORT: String(PORT),
      MYGCFLOW_E2E_RUNTIME: runtime,
      // Le relief RÉEL (TILE_URL de elevation.py) à la place de la rampe
      // synthétique posée par setdefault dans run_server.py.
      MYGCFLOW_ELEVATION_TILE_URL: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
      PYTHONUTF8: '1',
      PYTHONUNBUFFERED: '1',
    },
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

const view3d = (page) => page.evaluate(() => window.getParcoursSnapshot().view3d);

// Pose des réglages directement dans les contrôles (méthode éprouvée de
// tests/e2e/parcours-3d.spec.mjs) : valeur puis événement — input pour les
// curseurs, change pour cases et selects, comme le geste à la main. Toute
// la chaîne (enregistrement, reconstruction de la caméra) suit.
async function setControls(page, values) {
  await page.evaluate((vals) => {
    const kinds = {
      pitch: ['p3dPitch', 'input'],
      zoom: ['p3dZoom', 'input'],
      orientation: ['p3dOrientation', 'change'],
      smoothness: ['p3dSmoothness', 'change'],
      auto_zoom: ['p3dAutoZoom', 'check'],
      terrain: ['p3dTerrain', 'check'],
      exaggeration: ['p3dExaggeration', 'input'],
      hillshade: ['p3dHillshade', 'check'],
      sky: ['p3dSky', 'check'],
      lighting: ['p3dLighting', 'check'],
    };
    for (const [key, val] of Object.entries(vals)) {
      const spec = kinds[key];
      if (!spec) continue;
      const [id, kind] = spec;
      const input = document.getElementById(id);
      if (!input) continue;
      if (kind === 'check') {
        if (input.checked !== val) {
          input.checked = val;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else {
        input.value = String(val);
        input.dispatchEvent(new Event(kind, { bubbles: true }));
      }
    }
  }, values);
}

// Le chrome (badge du nom, pilule d'info, contrôles) n'est pas forcément
// DANS l'hôte — frère positionné au-dessus. Masquage par géométrie : tout
// élément visible dont la boîte croise celle du canvas sans être le canvas
// ni un de ses ancêtres. La capture d'élément découpant la région du
// viewport, seul le rendu nu y reste. Rejoué avant chaque image : toasts et
// pilules peuvent (re)paraître entre deux jalons.
async function maskChrome(page) {
  await page.evaluate(() => {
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
}

async function seekTo(page, dayIndex) {
  return page.evaluate(async (day) => {
    const pkg = await import('/static/js/index.js');
    return pkg.seekAnimationToDate(new Date(2000, 0, 1 + day));
  }, dayIndex);
}

const playbackState = (page) => page.evaluate(async () => (await import('/static/js/index.js')).previewPlaybackState?.());

async function capturePreset(page, preset, recipe, outDir, milestones) {
  // Recette complète du préréglage — caméra ET ambiance : la vignette montre
  // ce que le préréglage fait réellement.
  await setControls(page, recipe);
  // Reconstruction de la caméra temporisée (200 ms) + enregistrement (500 ms).
  await page.waitForTimeout(1500);

  // L'aperçu en pause n'est lancé qu'une fois — il le reste d'un préréglage
  // à l'autre, les sauts suivants ne font que le repositionner.
  if ((await playbackState(page)) !== 'paused') {
    for (let i = 0; i < 40; i++) {
      const started = await page.evaluate(async () => (await import('/static/js/index.js')).startPausedPreview());
      if (started) break;
      if (i === 39) throw new Error('aperçu en pause jamais parti');
      await page.waitForTimeout(500);
    }
  }

  let frame = 0;
  let expired = 0;
  for (const target of milestones) {
    const day = Math.max(1, Math.round(target));
    await seekTo(page, day);
    // Convergence de la position de lecture vers le jalon (le saut vise la
    // fin du jour fictif, ±1 quantum — tolérance de 2).
    let ok = false;
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const q = (await view3d(page))?.q;
      if (q != null && Math.abs(q - target) <= Q_TOLERANCE) { ok = true; break; }
      await page.waitForTimeout(250);
    }
    if (!ok) {
      expired += 1;
      console.warn(`  jalon ${target.toFixed(1)} : position jamais convergée — image capturée quand même`);
    }
    // Stabilisation : les tuiles IGN relayées et le relief réel arrivent
    // après chaque saut — sans elle, mailles vides et aplats dans l'image.
    await page.waitForTimeout(SETTLE_MS);
    await maskChrome(page);
    // Le CANVAS seul, pas l'hôte : le rendu nu — badges, pilules et
    // contrôles sont du DOM posé au-dessus, jamais dans le canvas (les
    // vignettes 2D du projet sont des images nues, même convention).
    await page.locator('.parcours-3d-host canvas').first().screenshot({ path: path.join(outDir, `${String(frame).padStart(3, '0')}.png`) });
    frame += 1;
    if (frame % 8 === 0) console.log(`  ${frame}/${FRAME_COUNT} images…`);
  }
  console.log(`  ${frame}/${FRAME_COUNT} images capturées (${expired} jalons expirés)`);
  if (frame < MIN_FRAMES) throw new Error(`capture insuffisante pour ${preset} (${frame} images)`);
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
      await page.locator('#parcoursViewSwitchToolbar [data-view3d="true"]').click();
      for (let i = 0; i < 120; i++) {
        if ((await view3d(page))?.active) break;
        await page.waitForTimeout(500);
      }
      if (!(await view3d(page))?.active) throw new Error('la vue 3D ne s\'est pas ouverte');
      console.log('vue 3D ouverte — les tuiles réelles se chargent (IGN + relief AWS)…');

      // Les altitudes réelles du trait sont la vérité de la caméra : le
      // serveur télécharge les tuiles Terrarium du massif — long au premier
      // passage. Sans elles, la caméra filmerait au niveau de la mer.
      for (let i = 0; i < 240; i++) {
        if ((await view3d(page))?.elevations) break;
        if (i === 239) throw new Error('altitudes du trait jamais arrivées');
        await page.waitForTimeout(1000);
      }
      console.log('altitudes du trait arrivées (relief réel).');

      // Jalons de la capture, en position de lecture q : fractions de la
      // chronologie totale, STRICTEMENT identiques pour les trois
      // préréglages — frames synchronisées, la vallée au même endroit.
      const quanta = await page.evaluate(() => window.getParcoursSnapshot().timeline?.quanta);
      if (!quanta) throw new Error('chronologie du parcours introuvable');
      console.log(`chronologie : ${quanta} quanta — jalons du trajet ${Q_START} → ${Q_END}`);
      const milestones = Array.from({ length: FRAME_COUNT }, (_, i) => quanta * (Q_START + ((Q_END - Q_START) * i) / (FRAME_COUNT - 1)));

      for (const [preset, ambiance] of Object.entries(PRESETS)) {
        const outDir = path.join(FRAMES_DIR, preset);
        rmSync(outDir, { recursive: true, force: true });
        mkdirSync(outDir, { recursive: true });
        console.log(`préréglage ${preset}…`);
        await capturePreset(page, preset, ambiance, outDir, milestones);
      }
      // Sortie propre de l'aperçu.
      await page.evaluate(async () => (await import('/static/js/index.js')).stopAnimation()).catch(() => {});
      console.log('captures terminées — lancer assemble_webp.py');
    } finally {
      await browser.close();
    }
  } finally {
    server.kill();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
