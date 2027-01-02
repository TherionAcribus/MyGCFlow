import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  GLOBE_AMBIANCE_KEYS, GLOBE_CAMERA_KEYS, GLOBE_DEFAULTS, GLOBE_PRESETS, globePresetOf, HEADING_REST, pitchAt, previewPoses, stepHeading,
} from '../../static/js/globe_camera.mjs';

const FPS = 30;
// Joue `seconds` d'un déplacement constant (largeurs d'écran par seconde).
function play(state, speed, seconds, level, fps = FPS) {
  let peak = 0;
  for (let i = 0; i < seconds * fps; i += 1) {
    const next = stepHeading(state, speed && speed.map((v) => v / fps), 1 / fps, level);
    peak = Math.max(peak, Math.abs(next.rate));
    state = next;
  }
  return { ...state, peak };
}

test('un style par recette, « Personnalisé » dès qu’une valeur s’en écarte', () => {
  for (const name of Object.keys(GLOBE_PRESETS)) assert.equal(globePresetOf({ ...GLOBE_PRESETS[name] }), name);
  assert.equal(globePresetOf(GLOBE_DEFAULTS), 'cinema');
  assert.equal(globePresetOf({ ...GLOBE_DEFAULTS, pitch: 46 }), null);
  // Ni le relief ni la préparation de l'aperçu ne font partie d'un style.
  const relief = ['terrain', 'exaggeration'];
  const keys = [...GLOBE_CAMERA_KEYS, ...GLOBE_AMBIANCE_KEYS].filter((key) => !relief.includes(key)).sort();
  assert.deepEqual([...keys, ...relief, 'hold_tiles', 'prepare'].sort(), Object.keys(GLOBE_DEFAULTS).sort());
  assert.equal(globePresetOf({ ...GLOBE_DEFAULTS, prepare: 'full', terrain: false, exaggeration: 2 }), 'cinema');
  for (const preset of Object.values(GLOBE_PRESETS)) assert.deepEqual(Object.keys(preset).sort(), keys);
});

test('défauts identiques côté serveur', async () => {
  const py = await readFile(new URL('../../settings_manager.py', import.meta.url), 'utf8');
  const block = py.match(/^GLOBE3D_DEFAULTS = (\{[^}]*\})/m)[1];
  const json = block.replace(/^\s*#.*$/gm, '').replace(/False/g, 'false').replace(/True/g, 'true').replace(/,\s*\}/, '}');
  assert.deepEqual(JSON.parse(json), { ...GLOBE_DEFAULTS });
});

test('un long trajet vers l’est tourne la carte vers l’est, sans dépassement', () => {
  for (const level of ['reactive', 'balanced', 'gentle']) {
    const s = play(HEADING_REST, [1, 0], 12, level);
    assert.ok(Math.abs(s.bearing - 90) < 0.5, `${level} : ${s.bearing}`);
  }
  assert.ok(play(HEADING_REST, [1, 0], 1, 'reactive').bearing > play(HEADING_REST, [1, 0], 1, 'gentle').bearing + 20);
});

test('demi-tour : par le plus court, à vitesse bornée', () => {
  const s = play({ bearing: 170, rate: 0 }, [-0.1, -1], 8, 'balanced');
  assert.ok(Math.abs(s.bearing) > 170, String(s.bearing));
  assert.ok(play(HEADING_REST, [0.01, -1], 8, 'gentle').peak <= 30);
});

test('de petits glissements tournent peu, l’arrêt pas du tout', () => {
  assert.ok(play(HEADING_REST, [0.05, 0], 0.5, 'balanced').bearing < 4);
  const still = { bearing: 40, rate: 0 };
  assert.deepEqual(stepHeading(still, [0, 0], 1 / FPS, 'balanced'), still);
  assert.equal(stepHeading(still, [1, 0], 0, 'balanced'), still);
});

test('fin du trajet : retour au nord, exactement', () => {
  assert.equal(play({ bearing: -150, rate: 20 }, null, 3, 'gentle').bearing, 0);
});

test('même orientation à 30 et à 60 images par seconde', () => {
  const a = play(HEADING_REST, [0.7, 0.4], 2, 'balanced', 30).bearing;
  const b = play(HEADING_REST, [0.7, 0.4], 2, 'balanced', 60).bearing;
  assert.ok(Math.abs(a - b) < 1, `${a} / ${b}`);
});

test('la Terre entière reste droite, elle se couche en s’approchant', () => {
  assert.equal(pitchAt(60, 600, 800), 0);
  assert.equal(pitchAt(60, 3200, 800), 60);
  const mid = pitchAt(60, 1600, 800);
  assert.ok(mid > 25 && mid < 35, String(mid));
});

// Vue de 1000 px à 1 m/px qui file vers l'est à une largeur par seconde.
const eastward = (endMs) => ({ endMs, at: (t) => ({ center: [Math.min(t, endMs), 0], resolution: 1 }) });

test('préparation : une pose par fraction de vue, la première et la dernière comprises', () => {
  const poses = previewPoses(eastward(3000), { widthPx: 1000, fraction: 0.3 });
  assert.deepEqual([poses[0].t, poses.at(-1).t], [0, 3]);
  poses.slice(1).forEach((pose, i) => assert.ok(pose.center[0] - poses[i].center[0] <= 300 + 66));
  assert.ok(poses.every((pose) => pose.bearing === 0));
  assert.equal(previewPoses(eastward(3000), { widthPx: 1000, seconds: 1 }).at(-1).t, 1);
  assert.equal(previewPoses(eastward(3_000_000), { widthPx: 1000, max: 50 }).length, 50);
  assert.equal(previewPoses(eastward(0), { widthPx: 1000 }).length, 1);
});

test('préparation : un changement d’échelle et la rotation du trajet gardent aussi des poses', () => {
  const zooming = { endMs: 2000, at: (t) => ({ center: [0, 0], resolution: 2 ** (t / 1000) }) };
  assert.ok(previewPoses(zooming, { widthPx: 1000 }).length >= 4);
  const turned = previewPoses(eastward(6000), { widthPx: 1000, follow: true, smoothness: 'reactive' });
  assert.ok(Math.abs(turned.at(-1).bearing) > 5);
});
