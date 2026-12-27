// Page Parcours, très longue journée de la liste des étapes : au-delà du
// seuil LARGE_DAY_STOP_THRESHOLD, `.parcours-day--large` active le saut de
// rendu ligne par ligne (`content-visibility` dans ui_improvements.css).
// La spec vérifie le confort du mécanisme (défilement, panneau, repli,
// indicateur de glisser-déposer) et la frontière du seuil.
//
// Fixture synthétique : 120 trouvailles le même jour, sans lieu ni boucle au
// départ — la première journée compte donc exactement ses lignes de caches.
import { expect, test } from './base-test.mjs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importGpx } from './gpx-import.mjs';
import { dismissFirstUseModal } from './first-use.mjs';
import {
  cleanUp,
  clearLogs,
  collectErrors,
  deleteAllParcours,
  openParcoursPage,
  snapshot,
} from './parcours-helpers.mjs';

const COUNT = 120;
const DAY = '2025-07-12';
const NEXT_DAY = '2025-07-13';
const code = (n) => `GCLD${String(n).padStart(4, '0')}`;

function powerTrailGpx() {
  const degPerStep = 0.1 / (111.195 * Math.cos((45.9 * Math.PI) / 180));
  const wpts = [];
  for (let n = 0; n < COUNT; n++) {
    const minutes = 6 * 60 + n * 4;
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    const lat = (45.9 + n * degPerStep).toFixed(6);
    const lon = (6.10 + (n % 5) * degPerStep * 0.3).toFixed(6);
    wpts.push(`  <wpt lat="${lat}" lon="${lon}"><time>2024-01-01T00:00:00Z</time><name>${code(n)}</name><urlname>LD ${n}</urlname><groundspeak:cache><groundspeak:name>LD ${n}</groundspeak:name><groundspeak:type>Traditional Cache</groundspeak:type><groundspeak:container>Small</groundspeak:container><groundspeak:difficulty>1.5</groundspeak:difficulty><groundspeak:terrain>1.5</groundspeak:terrain><groundspeak:country>France</groundspeak:country><groundspeak:state>Banc</groundspeak:state><groundspeak:logs><groundspeak:log id="${9100 + n}"><groundspeak:date>${DAY}T${hh}:${mm}:00Z</groundspeak:date><groundspeak:type>Found it</groundspeak:type><groundspeak:finder id="4242">e2e-parcours</groundspeak:finder><groundspeak:text encoded="False">TFTC</groundspeak:text></groundspeak:log></groundspeak:logs></groundspeak:cache></wpt>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.0" creator="Groundspeak Pocket Query"
     xmlns="http://www.topografix.com/GPX/1/0"
     xmlns:groundspeak="http://www.groundspeak.com/cache/1/0/1">
  <name>My Finds Pocket Query - grande journée</name>
  <author>Groundspeak</author>
${wpts.join('\n')}
</gpx>`;
}

let parcoursId = null;

test.beforeEach(async ({ page, request }) => {
  test.setTimeout(180_000);
  await deleteAllParcours(request);
  await clearLogs(request);
  const gpx = path.join(os.tmpdir(), 'mygcflow-parcours-large-day.gpx');
  await fs.writeFile(gpx, powerTrailGpx());
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await importGpx(page, gpx);
  await expect.poll(async () => (await (await request.get('/api/parcours')).json()).finds,
    { timeout: 60_000 }).toEqual({ first: DAY, last: DAY });
  const response = await request.post('/api/parcours', {
    data: { name: 'Grande journée', date_start: DAY, date_end: NEXT_DAY },
  });
  expect(response.status()).toBe(201);
  parcoursId = (await response.json()).parcours.id;
});

test.afterEach(async ({ request }) => {
  await cleanUp(request);
});

async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status, { timeout: 60_000 }).toBe('ready');
  await page.waitForFunction((expected) => document.querySelectorAll('.parcours-stop[data-stop-key]').length >= expected,
    COUNT, { timeout: 60_000 });
}

const day = (page) => page.locator(`.parcours-day[data-date="${DAY}"]`);
const row = (page, key) => page.locator(`.parcours-stop[data-stop-key="${key}"]`);
const grip = (page, key) => row(page, key).locator('.parcours-stop-grip');

async function frames(page, count = 2) {
  await page.evaluate((n) => new Promise((resolve) => {
    const step = () => (n -= 1) <= 0 ? resolve() : requestAnimationFrame(step);
    requestAnimationFrame(step);
  }), count);
}

// Cherche le liseré primaire de 2 px peint juste sous la ligne de dépôt.
// Le passage par une capture relue sur canvas évite d'ajouter une dépendance
// de test seulement pour décoder le PNG.
async function hasPrimaryShadowBelow(page, rect) {
  const shot = await page.screenshot({ type: 'png' });
  return page.evaluate(async ({ png, box }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const bottom = box.y + box.height;
    const x0 = Math.max(0, Math.floor(box.x + 30));
    const x1 = Math.min(canvas.width, Math.ceil(box.x + Math.min(100, box.width - 8)));
    const y0 = Math.max(0, Math.floor(bottom));
    const y1 = Math.min(canvas.height, Math.ceil(bottom + 3));
    if (x1 <= x0 || y1 <= y0) return false;
    const pixels = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i];
      const green = pixels[i + 1];
      const blue = pixels[i + 2];
      if (blue > 130 && blue > red + 50 && green > 50) return true;
    }
    return false;
  }, { png: shot.toString('base64'), box: rect });
}

test('journée de 120 étapes : lignes différées utilisables, drag net, seuil recalculé', async ({ page, request }) => {
  const errors = collectErrors(page);
  await openReady(page);
  const state0 = await snapshot(page);
  expect(state0.days[0].keys).toHaveLength(COUNT);
  await expect(day(page)).toHaveClass(/parcours-day--large/);
  await expect(row(page, code(0))).toHaveCount(1);
  expect(await row(page, code(0)).evaluate((node) => getComputedStyle(node).contentVisibility)).toBe('auto');
  expect(await page.locator('.parcours-leg').first().evaluate((node) => getComputedStyle(node).contentVisibility)).toBe('auto');

  // Bas de journée : les lignes lointaines deviennent utilisables au
  // défilement — hauteur réelle, nom et panneau d'ajustement compris.
  const bottomKey = code(COUNT - 1);
  const bottom = row(page, bottomKey);
  await bottom.scrollIntoViewIfNeeded();
  await frames(page);
  await expect(bottom.locator('.parcours-stop-text')).toBeVisible();
  await expect(bottom.locator('.text-truncate')).toHaveText(`LD ${COUNT - 1}`);
  const sizes = await bottom.evaluate((node) => {
    const text = node.querySelector('.parcours-stop-text');
    return {
      row: node.getBoundingClientRect().height,
      text: text?.getBoundingClientRect().height || 0,
    };
  });
  expect(sizes.row).toBeGreaterThan(30);
  expect(sizes.text).toBeGreaterThan(20);

  await bottom.locator('.parcours-stop-text').click();
  const panel = page.locator(`.parcours-stop-edit[data-edit-key="${bottomKey}"]`);
  await expect(panel).toBeVisible();
  await expect(panel.locator('.parcours-edit-time')).toBeVisible();
  expect(await panel.evaluate((node) => getComputedStyle(node).contentVisibility)).toBe('visible');
  await bottom.locator('.parcours-stop-text').click();
  await expect(panel).toHaveCount(0);

  // Repli/dépli de la journée : la ligne n'est pas reconstruite.
  await bottom.evaluate((node) => { node.__sentinelLargeDay = 1; });
  const toggle = day(page).locator('.parcours-day-toggle');
  await toggle.click();
  await expect(bottom).toBeHidden();
  await toggle.click();
  await expect(bottom).toBeVisible();
  expect(await bottom.evaluate((node) => node.__sentinelLargeDay || 0)).toBe(1);

  // Pendant le drag, le liseré de dépôt déborde de la boîte de la ligne :
  // il doit rester peint malgré la containment de peinture permanente.
  // La cible n'est pas la toute dernière ligne : son ombre de dépôt tombe
  // alors dans la journée, pas dans le filet extérieur de la section — le
  // cas mesuré ici est bien la containment de la ligne elle-même.
  const sourceKey = code(COUNT - 3);
  const targetKey = code(COUNT - 2);
  const target = row(page, targetKey);
  await target.scrollIntoViewIfNeeded();
  await frames(page);
  await row(page, sourceKey).hover();
  const gripBox = await grip(page, sourceKey).boundingBox();
  const targetBox = await target.boundingBox();
  expect(gripBox).not.toBeNull();
  expect(targetBox).not.toBeNull();
  const revision = (await snapshot(page)).adjustmentRevision;
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + 30, targetBox.y + targetBox.height - 2, { steps: 8 });
  await expect(target).toHaveClass(/is-drop-below/);
  const liveBox = await target.boundingBox();
  if (process.env.VISUAL_OUT) {
    await page.locator('#parcoursAreaStops').screenshot({ path: `${process.env.VISUAL_OUT}/parcours-large-day-drop.png` });
  }
  expect(await hasPrimaryShadowBelow(page, liveBox)).toBe(true);
  await page.mouse.up();
  await expect.poll(async () => (await snapshot(page)).adjustmentRevision, { timeout: 30_000 })
    .toBeGreaterThan(revision);

  // Frontière : 20 étapes déplacées au lendemain laissent exactement 100
  // lignes le premier jour — le mécanisme est encore actif au seuil.
  const move20 = await request.patch(`/api/parcours/${parcoursId}/overrides`, {
    data: { overrides: Array.from({ length: 20 }, (_, n) => ({ key: code(n), day: NEXT_DAY })) },
  });
  expect(move20.ok()).toBeTruthy();
  await openReady(page);
  expect((await snapshot(page)).days[0].keys).toHaveLength(100);
  await expect(day(page)).toHaveClass(/parcours-day--large/);

  // Une ligne de plus retirée de la journée : le rendu repasse sous le
  // seuil et la classe disparaît à la reconstruction.
  const move21st = await request.patch(`/api/parcours/${parcoursId}/overrides`, {
    data: { overrides: [{ key: code(20), day: NEXT_DAY }] },
  });
  expect(move21st.ok()).toBeTruthy();
  await openReady(page);
  expect((await snapshot(page)).days[0].keys).toHaveLength(99);
  await expect(day(page)).not.toHaveClass(/parcours-day--large/);

  // Exclusion de la tête de boucle : une fois la journée à nouveau longue
  // par l'ajout du parking et de son retour, sa ligne garde le rendu normal
  // alors qu'une membre ordinaire est bien sous `content-visibility: auto`.
  const parking = await request.post(`/api/parcours/${parcoursId}/places`, {
    data: {
      kind: 'place', name: 'Parking grande journée', lat: 45.905, lon: 6.128,
      date: DAY, time: null, category: 'parking',
      loop: { keys: [code(80), code(81), code(82)], back: true, mode: 'walk' },
    },
  });
  expect(parking.status()).toBe(201);
  const place = (await parking.json()).place;
  await openReady(page);
  await expect(day(page)).toHaveClass(/parcours-day--large/);
  const head = row(page, `place:${place.id}`);
  await expect(head).toHaveClass(/is-loop-head/);
  expect(await head.evaluate((node) => getComputedStyle(node).contentVisibility)).toBe('visible');
  const member = row(page, code(81));
  expect(await member.evaluate((node) => getComputedStyle(node).contentVisibility)).toBe('auto');
  // Le compteur « n étapes » du dépôt groupé déborde de la boîte : tant que
  // l'attribut est posé (le geste réel est couvert par parcours-bulk), la
  // ligne sort du mécanisme plutôt que de rogner ce pseudo-élément.
  await member.evaluate((node) => node.setAttribute('data-drop-label', '2 étapes'));
  expect(await member.evaluate((node) => getComputedStyle(node).contentVisibility)).toBe('visible');
  await member.evaluate((node) => node.removeAttribute('data-drop-label'));
  expect(await member.evaluate((node) => getComputedStyle(node).contentVisibility)).toBe('auto');
  await head.hover();
  await head.locator('.parcours-loop-menu-toggle').click();
  await expect(page.locator('body > .parcours-loop-menu-popover.show')).toBeVisible();

  expect(errors).toEqual([]);
});
