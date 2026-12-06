import { expect, test } from './base-test.mjs';
import { cleanUp, clearLogs, createWeekend, deleteAllParcours, importFixture, openParcoursPage, snapshot } from './parcours-helpers.mjs';

test.beforeEach(async ({ page, request }) => {
  await deleteAllParcours(request);
  await clearLogs(request);
  await importFixture(page, request);
  await createWeekend(request);
});
test.afterEach(async ({ request }) => { await cleanUp(request); });

const row = (page, key) => page.locator(`.parcours-stop[data-stop-key="${key}"]`);
async function openReady(page) {
  await openParcoursPage(page);
  await expect.poll(async () => (await snapshot(page)).status).toBe('ready');
}
for (const time of [null, '10:00']) {
  test(`parking ${time}`, async ({ page, request }) => {
    const { id } = (await (await request.get('/api/parcours')).json()).parcours[0];
    const created = await request.post(`/api/parcours/${id}/places`, {
      data: { kind: 'place', name: 'Parking du lac', lat: 45.8985, lon: 6.114, date: '2025-07-12', category: 'parking', time },
    });
    const key = `place:${(await created.json()).place.id}`;
    await openReady(page);
    let s = await snapshot(page);
    console.log('initial', JSON.stringify(s.days.map((d) => d.keys)));
    const r = row(page, key);
    await r.hover();
    console.log('up', await r.locator('.parcours-stop-up').count(), 'down', await r.locator('.parcours-stop-down').count(),
      'grip', await r.locator('.parcours-stop-grip').count(), 'downDisabled', await r.locator('.parcours-stop-down').isDisabled().catch(() => 'n/a'));
    await r.locator('.parcours-stop-down').click();
    await page.waitForTimeout(1500);
    s = await snapshot(page);
    console.log('after down', JSON.stringify(s.days.map((d) => d.keys)), JSON.stringify(s.overrides));
    await r.hover();
    await r.locator('.parcours-stop-down').click();
    await page.waitForTimeout(1500);
    s = await snapshot(page);
    console.log('after down2', JSON.stringify(s.days.map((d) => d.keys)), JSON.stringify(s.days[0].times));
    await r.hover();
    await r.locator('.parcours-stop-grip').dragTo(row(page, 'GCPAR04'), { targetPosition: { x: 20, y: 2 } });
    await page.waitForTimeout(1500);
    s = await snapshot(page);
    console.log('after drag day2', JSON.stringify(s.days.map((d) => d.keys)));
  });
}
