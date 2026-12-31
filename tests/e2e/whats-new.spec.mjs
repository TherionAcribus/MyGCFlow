import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';

// Modale « Nouveautés » du premier lancement d'une version. Le runtime E2E la
// neutralise dans settings.json ; ces tests remettent donc le repère à null,
// puis le restaurent pour ne pas masquer l'interface des specs suivants.

const settingsPath = path.join(process.env.MYGCFLOW_E2E_RUNTIME, 'config', 'settings.json');
let seededSeenVersion = null;

function readSettings() {
  return JSON.parse(readFileSync(settingsPath, 'utf8'));
}

// Introduction des notes embarquées de la version courante (le repère du
// runtime la donne) : lue dans le fichier, le test survit à la version
// suivante. Les titres de section, eux, ne sont pas repris par la modale.
function noteIntro(version) {
  const file = new URL(`../../docs/release_notes/${version}.md`, import.meta.url);
  return readFileSync(file, 'utf8').split(/\r?\n/).find((line) => line.trim() && !line.startsWith('#')).trim();
}

function writeSeenVersion(value) {
  const settings = readSettings();
  settings.release_notes_seen_version = value;
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
}

async function openReadyApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

test.beforeEach(() => {
  seededSeenVersion = readSettings().release_notes_seen_version ?? seededSeenVersion;
  writeSeenVersion(null);
});

test.afterEach(async ({ page }) => {
  if (seededSeenVersion) writeSeenVersion(seededSeenVersion);
  await page.request.put('/api/settings', { data: { check_updates: false } }).catch(() => {});
});

test('les nouveautés sont affichées une fois puis acquittées à la fermeture', async ({ page }) => {
  await openReadyApp(page);

  const modal = page.locator('.whatsnew-modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('Nouveautés de la version');
  await expect(modal).toContainText(noteIntro(seededSeenVersion));
  expect(readSettings().release_notes_seen_version).toBeNull();

  await modal.locator('button.modal-close').click();
  await expect(modal).toHaveCount(0);
  await expect.poll(() => readSettings().release_notes_seen_version).toBe(seededSeenVersion);

  const whatsNewResponse = page.waitForResponse(response => response.url().includes('/api/whats_new'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await whatsNewResponse;
  await expect(page.locator('.whatsnew-modal')).toHaveCount(0);
});


test('les nouveautés passent avant la modale de mise à jour disponible', async ({ page }) => {
  await page.route('**/check_version*', (route) => {
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        error: false,
        checked: true,
        update_available: true,
        skipped: false,
        current_version: '0.0.10',
        latest_version: { version: '9.9.0', date: '', download_url: '', download_kind: 'release-page', release_url: '' },
        versions: [{ version: '9.9.0', release_date: '', changelog: ['Une version ultérieure'], download_url: '', download_kind: 'release-page', release_url: '' }],
      }),
    });
  });
  await page.request.put('/api/settings', { data: { check_updates: true } });

  await openReadyApp(page);

  const whatsNew = page.locator('.whatsnew-modal');
  await expect(whatsNew).toBeVisible();
  await expect(page.locator('.update-modal:not(.whatsnew-modal)')).toHaveCount(0);

  await whatsNew.locator('button.modal-close').click();
  await expect(page.locator('.update-modal:not(.whatsnew-modal)')).toBeVisible();
});
