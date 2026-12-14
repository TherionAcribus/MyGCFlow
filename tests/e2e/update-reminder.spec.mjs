import { expect, test } from './base-test.mjs';
import { dismissFirstUseModal } from './first-use.mjs';

// Rappel persistant de mise à jour : la modale peut être renvoyée à plus
// tard, mais une version connue doit rester visible dans l'en-tête. Les
// réponses /check_version sont simulées côté navigateur : le comportement
// serveur (mémorisation, espacement) est couvert par tests/test_update_route.py.

function updatePayload({ checked = true, skipped = false, downloadKind = 'windows-installer' } = {}) {
  const fileName = {
    'windows-installer': 'MyGCFlow-Setup-9.9.0.exe',
    'windows-portable': 'MyGCFlow-9.9.0-portable.zip',
    'linux-archive': 'MyGCFlow-9.9.0-linux-x86_64.tar.gz',
  }[downloadKind] || 'MyGCFlow-Setup-9.9.0.exe';
  const latest = {
    version: '9.9.0',
    date: '2026-12-01',
    download_url: `https://github.com/TherionAcribus/MyGCFlow/releases/download/v9.9.0/${fileName}`,
    download_kind: downloadKind,
    download_file_name: fileName,
    download_sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    release_url: 'https://github.com/TherionAcribus/MyGCFlow/releases/tag/v9.9.0',
  };
  return {
    error: false,
    checked,
    update_available: true,
    skipped,
    current_version: '1.0.0',
    latest_version: latest,
    versions: [{
      version: '9.9.0',
      release_date: '2026-12-01',
      changelog: ['Une nouveauté de test'],
      download_url: latest.download_url,
      download_kind: latest.download_kind,
      download_file_name: latest.download_file_name,
      download_sha256: latest.download_sha256,
      release_url: latest.release_url,
    }],
  };
}

function rememberedPayload({ skipped = false } = {}) {
  const payload = updatePayload({ checked: false, skipped });
  payload.versions = [];
  return payload;
}

async function openReadyApp(page, url = '/') {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

async function reloadReadyApp(page) {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
}

test.afterEach(async ({ page }) => {
  await page.request.put('/api/settings', {
    data: { check_updates: false, skipped_update_version: null },
  }).catch(() => {});
});

test('le rappel de l’en-tête survit à « Plus tard » et rouvre la modale', async ({ page }) => {
  let initCalls = 0;
  let manualCalls = 0;
  await page.route('**/check_version*', (route) => {
    const mode = new URL(route.request().url()).searchParams.get('mode') || 'manual';
    if (mode === 'init') initCalls += 1;
    if (mode === 'manual') manualCalls += 1;
    const body = mode === 'init' && initCalls > 1
      ? rememberedPayload()
      : updatePayload();
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });

  await openReadyApp(page);
  await page.request.put('/api/settings', { data: { check_updates: true } });
  await reloadReadyApp(page);

  const reminder = page.locator('#appHeaderUpdate');
  const modal = page.locator('.update-modal');
  await expect(modal).toBeVisible();
  await expect(reminder).toBeVisible();
  await expect(reminder).toContainText('9.9.0');

  await modal.locator('button.modal-close').click();
  await expect(modal).toHaveCount(0);
  await expect(reminder).toBeVisible();

  // Le chargement suivant reçoit une réponse « vérification reportée ». La
  // modale ne se rouvre pas seule, mais la version mémorisée reste affichée.
  await reloadReadyApp(page);
  await expect(modal).toHaveCount(0);
  await expect(reminder).toBeVisible();
  await expect(reminder).toContainText('9.9.0');

  await reminder.click();
  await expect(modal).toBeVisible();
  expect(manualCalls).toBe(1);
});

test('une version ignorée ne pose pas le rappel, mais reste vérifiable à la demande', async ({ page }) => {
  await page.route('**/check_version*', (route) => {
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(updatePayload({ skipped: true })) });
  });

  await openReadyApp(page);
  await page.request.put('/api/settings', { data: { check_updates: true } });
  await reloadReadyApp(page);

  await expect(page.locator('#appHeaderUpdate')).toBeHidden();
  await expect(page.locator('.update-modal')).toHaveCount(0);

  await page.locator('a[href="#settings"]').click();
  await page.locator('#buttonCheckVersion').click();
  await expect(page.locator('.update-modal')).toBeVisible();
});

test('une copie portable reçoit l’archive, la consigne et le lien des formats', async ({ page }) => {
  await page.route('**/check_version*', (route) => {
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(updatePayload({ downloadKind: 'windows-portable' })),
    });
  });

  await openReadyApp(page);
  await page.request.put('/api/settings', { data: { check_updates: true } });
  await reloadReadyApp(page);

  const modal = page.locator('.update-modal');
  await expect(modal).toBeVisible();
  await expect(modal.locator('.update-install-note')).toContainText('Version portable détectée');
  await expect(modal.locator('a.btn-success')).toHaveAttribute('href', /MyGCFlow-9\.9\.0-portable\.zip$/);
  const otherFormats = modal.locator('a', { hasText: 'Autres formats' });
  await expect(otherFormats).toBeVisible();
  await expect(otherFormats).toHaveAttribute('href', /\/releases\/tag\/v9\.9\.0$/);
  const integrity = modal.locator('.update-integrity');
  await expect(integrity).toBeVisible();
  await integrity.locator('summary').click();
  await expect(integrity.locator('.update-file-name')).toContainText('MyGCFlow-9.9.0-portable.zip');
  await expect(integrity.locator('.update-hash')).toHaveText('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
});

test('une copie Linux reçoit l’archive et la consigne install.sh', async ({ page }) => {
  await page.route('**/check_version*', (route) => {
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(updatePayload({ downloadKind: 'linux-archive' })),
    });
  });

  await openReadyApp(page);
  await page.request.put('/api/settings', { data: { check_updates: true } });
  await reloadReadyApp(page);

  const modal = page.locator('.update-modal');
  await expect(modal).toBeVisible();
  await expect(modal.locator('.update-install-note')).toContainText('Mise à jour Linux');
  await expect(modal.locator('.update-install-note')).toContainText('./install.sh');
  await expect(modal.locator('.update-install-note')).toContainText('~/.local/opt/MyGCFlow');
  await expect(modal.locator('a.btn-success')).toHaveAttribute('href', /MyGCFlow-9\.9\.0-linux-x86_64\.tar\.gz$/);
});

test('la page Statistiques affiche aussi le rappel', async ({ page }) => {
  await page.route('**/check_version*', (route) => {
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(updatePayload()) });
  });

  await openReadyApp(page);
  await page.request.put('/api/settings', { data: { check_updates: true } });

  await page.goto('/stats', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowStatsReady === true);

  const reminder = page.locator('#appHeaderUpdate');
  await expect(reminder).toBeVisible();
  await expect(reminder).toContainText('9.9.0');
});
