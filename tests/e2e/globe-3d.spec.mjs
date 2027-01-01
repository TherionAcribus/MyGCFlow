// Globe de toutes les trouvailles (prototype, docs/notes/globe-3d.md) : accès
// depuis « Mes Géocaches » et retour.
import { expect, test } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { importGpx } from './gpx-import.mjs';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'my-finds.gpx');

test('le bouton 3D ouvre le globe des trouvailles, 2D ramène à la carte', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await importGpx(page, FIXTURE);
  await expect(page.locator('#filtersCounter')).toContainText('6');

  const button = page.locator('#mainViewSwitch [data-open-globe]');
  await expect(button).toBeVisible();
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/bouton-3d.png` });

  // Pendant une lecture, quitter la page la perdrait : bouton sans effet.
  await page.evaluate(() => document.getElementById('controlBar').setAttribute('data-playback-state', 'running'));
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await button.dispatchEvent('click');
  await page.evaluate(() => document.getElementById('controlBar').setAttribute('data-playback-state', 'idle'));
  await expect(button).toHaveAttribute('aria-disabled', 'false');
  expect(new URL(page.url()).pathname).toBe('/');

  await button.click();
  await page.waitForURL('**/proto/globe');
  await page.waitForFunction(() => Boolean(window.globeProto));
  await page.evaluate(() => { globeProto.play(false); globeProto.show(globeProto.state.story.duration); });
  await expect(page.locator('#count')).toHaveText('6 trouvailles');
  if (process.env.VISUAL_OUT) await page.screenshot({ path: `${process.env.VISUAL_OUT}/globe.png` });

  await page.getByRole('link', { name: '2D' }).click();
  await page.waitForFunction(() => window.mygcflowReady === true);
});

test('le sélecteur n\'est pas proposé sur les pages sans globe', async ({ page }) => {
  await page.goto('/evolution', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#btnQuickPreview')).toBeAttached();
  await expect(page.locator('#mainViewSwitch')).toHaveCount(0);
});
