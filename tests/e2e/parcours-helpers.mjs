// Aides communes aux specs de la page Parcours (/parcours,
// docs/parcours.md).
//
// Fixture my-finds-parcours.gpx (compte 4242) : deux journées autour d'Annecy.
// 12/07/2025 : GCPAR03 (log 9001), GCPAR01 (9002), GCPAR02 (9003), alignées
// dans cet ordre — l'ordre des logs est retenu ;
// 13/07/2025 : GCPAR05 (9010), puis l'earthcache GCPAR04 (9011), type souvent
// logué après coup — une seule étape à log, ordre géographique depuis la
// veille : GCPAR04, la plus proche de GCPAR02, d'abord.
//
// Les logs du My Finds vivent hors de /clear_database : vidés en entrée et en
// sortie (AGENTS.md), comme les parcours créés et les préférences de la page.
import { expect } from './base-test.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dismissFirstUseModal } from './first-use.mjs';
import { importGpx } from './gpx-import.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE = path.join(HERE, 'fixtures', 'my-finds-parcours.gpx');

export async function clearLogs(request) {
  const response = await request.post('/api/logs/clear');
  expect(response.ok()).toBeTruthy();
}

export async function deleteAllParcours(request) {
  const { parcours } = await (await request.get('/api/parcours')).json();
  for (const item of parcours) {
    expect((await request.delete(`/api/parcours/${item.id}`)).ok()).toBeTruthy();
  }
}

export async function importFixture(page, request, { file = FIXTURE, finds = { first: '2025-07-12', last: '2025-07-13' } } = {}) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await dismissFirstUseModal(page);
  await importGpx(page, file);
  // Fin réelle de l'import : trouvailles ET logs du My Finds en base.
  await expect.poll(async () => (await (await request.get('/api/parcours')).json()).finds,
    { timeout: 30_000 }).toEqual(finds);
  await expect.poll(async () => (await (await request.get('/api/logs/status')).json()).account?.user_id ?? null,
    { timeout: 30_000 }).toBe(4242);
}

export async function createWeekend(request, name = 'Week-end') {
  const response = await request.post('/api/parcours',
    { data: { name, date_start: '2025-07-12', date_end: '2025-07-13' } });
  expect(response.status()).toBe(201);
  return (await response.json()).parcours;
}

// Les tuiles des fonds de carte sont neutralisées globalement par la fixture
// automatique de base-test.mjs (PNG 1×1 transparent, zéro requête réseau vers
// les serveurs publics — voir son en-tête) : la caméra de la lecture (lot 7)
// zoome et précharge à chaque lecture, et la suite complète finissait par
// recevoir des 429 des serveurs de tuiles (usage automatisé contraire à leurs
// règles), qui faisaient échouer les specs relevant les erreurs de console.
// Cette route, posée ici à l'origine, n'a donc plus lieu d'être.
export async function openParcoursPage(page) {
  await page.goto('/parcours', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.mygcflowReady === true);
  await page.waitForFunction(() => window.mygcflowParcoursLoaded === true, null, { timeout: 30_000 });
}

// Vues de l'onglet Données en colonne étroite (panneau latéral, défaut à
// 1280 px) : « Étapes » ou « Enrichir », une seule zone affichée à la fois
// (#parcoursDataNav). En large, la barre est masquée et les deux zones
// visibles : rien à cliquer.
async function showDataView(page, view) {
  const tab = page.locator(`#parcoursDataNav [data-parcours-view="${view}"]`);
  if (await tab.isVisible()) {
    await tab.click();
    await expect(page.locator('#parcoursDataGrid')).toHaveAttribute('data-view', view);
  }
}

// Vue « Enrichir » sans ouvrir de section (en-têtes repliés et leur état).
export async function showEnrichView(page) {
  await showDataView(page, 'enrich');
}

// Retour aux étapes après une section d'enrichissement : avant tout clic ou
// `toBeVisible` sur une étape, un trajet ou la barre d'outils.
export async function showStopsView(page) {
  await showDataView(page, 'stops');
}

// Ouvre un parcours depuis la liste. Un parcours ouvert la replie sur sa
// seule ligne : « N parcours » (#btnParcoursSwitch) la déplie d'abord.
// `which` : id du parcours, ou texte de sa ligne.
export async function openFromList(page, which) {
  const row = typeof which === 'number'
    ? page.locator(`.parcours-list-item[data-parcours-id="${which}"]`)
    : page.locator('.parcours-list-item', { hasText: which });
  // La liste vit dans l'onglet Données : y revenir d'abord.
  if (!(await page.locator('#data').isVisible())) {
    await page.locator('#mainTabs a[href="#data"]').click();
    await expect(page.locator('#data')).toBeVisible();
  }
  if (!(await row.isVisible())) {
    await page.locator('#btnParcoursSwitch').click();
    await expect(row).toBeVisible();
  }
  await row.locator('.parcours-open').click();
}

// Sections « Enrichir le parcours » de l'onglet Données (`tracks`, `gps`,
// `routing`, `labs`, `collect`) : <details> repliés par défaut, dans la vue
// « Enrichir » en colonne étroite — les ouvrir avant tout clic ou
// `toBeVisible` sur leur contenu (un `toBeHidden` y passerait à tort).
// Revenir ensuite aux étapes par `showStopsView`.
export async function openEnrichSection(page, key) {
  await showDataView(page, 'enrich');
  const section = page.locator(`details[data-enrich-key="${key}"]`);
  await expect(section).toBeVisible();
  if (!(await section.evaluate((node) => node.open))) await section.locator('summary').click();
  await expect(section).toHaveAttribute('open', '');
}

// Menu « ⋯ » de la barre d'outils des étapes : « Tout plier », « Exporter
// GPX » et « Réinitialiser les ajustements » y vivent — l'ouvrir avant de
// cliquer un de ces boutons (menu Bootstrap, refermé au clic). Les menus
// « Ajouter » et « ⋯ » sont frères : viser le menu adjacent à chaque
// déclencheur, jamais `.dropdown-menu` en général.
export async function openStopsMenu(page) {
  await page.locator('#btnParcoursMore').click();
  await expect(page.locator('#btnParcoursMore + .dropdown-menu')).toBeVisible();
}

// Menu « Ajouter » : les entrées portent les ids des anciens boutons de la
// barre, mais il faut d'abord déplier le dropdown. Le clic attend sa
// fermeture pour que le menu ne recouvre pas la carte ou le formulaire.
export async function clickAdd(page, selector) {
  const menu = page.locator('#btnParcoursAdd + .dropdown-menu');
  await page.locator('#btnParcoursAdd').click();
  await expect(menu).toBeVisible();
  await page.locator(selector).click();
  await expect(menu).toBeHidden();
}

export function snapshot(page) {
  return page.evaluate(() => window.getParcoursSnapshot());
}

export function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

// Affichage des photos (lot 9), comme PHOTO_DISPLAY_DEFAULTS de
// parcours_photo_layout.mjs.
export const PHOTO_DISPLAY_DEFAULTS = Object.freeze({
  layout: 'stop', side: 'auto', anchor: 'top-right', leader: false, strip_edge: 'bottom', strip_reset: false, strip_all: false, stack: false, pin: false,
  pin_size: 72, pin_shape: 'card', pin_group: true, flash: false,
  size: 220, frame: 'postcard', tilt: true, effect: 'fade', ken_burns: false, duration: 1.5, max_per_stop: 4, overflow: 'share', en_route: false, pano_pan: true,
  day_recap: false, caption: '{legende}',
});

// Préférences globales de la page, remises en sortie de spec.
export async function resetParcoursSettings(request) {
  const response = await request.put('/api/settings', {
    data: {
      parcours_animation: { rhythm_mode: 'rate', days_per_second: 10 },
      parcours_playback: {
        pace: 'regular', hours: 'approx', camera: 'follow', framing: 'balanced',
        day_cards: true, head: 'mode', estimated_dashed: false, title: 'name', title_text: '',
      },
      parcours_routing: {
        enabled: false, provider: 'fossgis', fossgis_url: 'https://routing.openstreetmap.de', ors_key: '',
        foot_profile: 'walking',
      },
      parcours_photo_display: PHOTO_DISPLAY_DEFAULTS,
      weather_appearance: { badge: 'top_left', ambience: 'normal', light: true, umbrella: true },
      parcours_infos_template: '{date} · {heure} · {etapes} / {total} · {km}',
      // Vue 3D retenue d'une session à l'autre : éteinte pour les specs suivants.
      survol3d: { enabled: false },
    },
  });
  expect(response.ok()).toBeTruthy();
  await expect.poll(async () => (await (await request.get('/api/settings')).json()).parcours_animation.days_per_second)
    .toBe(10);
}

export async function cleanUp(request) {
  await deleteAllParcours(request);
  await clearLogs(request);
  await resetParcoursSettings(request);
}
