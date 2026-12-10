// Cœur du favori « Mes logs » (static/logs/logs_collect_core.js) : un script
// classique, pas un module — chargé ici dans un contexte vm, ses fonctions
// de premier niveau en deviennent les propriétés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../static/logs/logs_collect_core.js', import.meta.url), 'utf8');
const core = vm.createContext({ console });
vm.runInContext(source, core);

// Document minimal : parseCachePage ne lit que des sélecteurs absents ici.
const emptyDoc = {
  title: 'GC1TEST 1-Une mystery',
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
};

// Forme relevée sur une fiche réelle le 2026-11-21 (coordonnées et nom fictifs).
const CURRENT_PAGE = `<script type="text/javascript">
//<![CDATA[
MapTilesEnvironment = 'production';window.userDefinedCoords = {"status":"success","data":{"isUserDefined":true,"newLatLng":[45.12345,3.54321],"oldLatLng":[45.1,3.5],"oldLatLngDisplay":"N 45° 06.000' E 003° 30.000'"}};
mapLatLng = {"lat":45.12345,"lng":3.54321,"type":8,"name":"Une mystery"};
</script>
<script>
function updateUserDefinedCoordsAfterSuccessfulCheck(lat, lng) {
  var currentUserDefinedCoords = window.userDefinedCoords || {};
  window.userDefinedCoords = currentUserDefinedCoords;
}
</script>`;

test('fiche actuelle : publiées et corrigées lues dans window.userDefinedCoords', () => {
  const info = core.parseCachePage(emptyDoc, CURRENT_PAGE, 'https://www.geocaching.com/geocache/GC1TEST');
  assert.equal(info.latitude, 45.1);
  assert.equal(info.longitude, 3.5);
  assert.deepEqual({ ...info.corrected }, { latitude: 45.12345, longitude: 3.54321 });
});

test('publiées en texte seulement : repli sur oldLatLngDisplay', () => {
  const html = CURRENT_PAGE.replace('"oldLatLng":[45.1,3.5],', '');
  const user = core.userDefinedCoords(html);
  assert.deepEqual({ ...user.posted }, { latitude: 45.1, longitude: 3.5 });
});

test('cache sans correction : position de mapLatLng, pas de corrigées', () => {
  const html = `<script>mapLatLng = {"lat":45.1,"lng":3.5,"type":2,"name":"Une traditionnelle"};</script>
<script>function f() { var currentUserDefinedCoords = window.userDefinedCoords || {}; window.userDefinedCoords = currentUserDefinedCoords; }</script>`;
  assert.equal(core.userDefinedCoords(html), null);
  const info = core.parseCachePage(emptyDoc, html, 'https://www.geocaching.com/geocache/GC1TEST');
  assert.equal(info.latitude, 45.1);
  assert.equal(info.longitude, 3.5);
  assert.equal(info.corrected, null);
});

test('parkings : tableau des waypoints, puis liste de la petite carte', () => {
  const table = `<table id="ctl00_ContentBody_Waypoints"><tbody>
<tr class="BorderBottom"><td><img src="/images/wpttypes/sm/pkg.jpg" alt="Parking Area" /></td><td>PK</td>
<td><a href="/seek/wpt.aspx?WID=x">Parking du Col &amp; de l&#39;Arc (Parking Area)</a></td>
<td>N 45° 06.000 E 003° 30.000&nbsp;</td></tr>
<tr><td>Note:</td><td colspan="3">Gratuit</td></tr>
<tr><td><img src="/images/wpttypes/sm/stage.jpg" /></td><td>S1</td><td><a>Étape</a></td><td>N 45° 07.000 E 003° 31.000</td></tr>
<tr><td><img src="/images/wpttypes/sm/pkg.jpg" /></td><td>P2</td><td><a>Caché</a></td><td>??? ???</td></tr>
</tbody></table>`;
  assert.deepEqual(JSON.parse(JSON.stringify(core.parkingWaypoints(table))), [
    { kind: 'parking', name: "Parking du Col & de l'Arc", latitude: 45.1, longitude: 3.5 },
  ]);
  const cmap = 'var cmapAdditionalWaypoints = [{"lat":45.2,"lng":3.6,"type":217,"name":"P"},{"lat":45.3,"lng":3.7,"type":219,"name":"S"}];';
  assert.deepEqual(JSON.parse(JSON.stringify(core.parkingWaypoints(cmap))), [
    { kind: 'parking', name: 'P', latitude: 45.2, longitude: 3.6 },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(core.parkingWaypoints('<p>rien</p>'))), []);
});

test('isUserDefined faux ou JSON illisible : rien de corrigé', () => {
  assert.equal(core.userDefinedCoords('window.userDefinedCoords = {"status":"success","data":{"isUserDefined":false}};'), null);
  assert.equal(core.userDefinedCoords('window.userDefinedCoords = {"status":;'), null);
});

// Collecte d'une demande de la page Parcours, réseau simulé : seules les
// caches demandées sont lues (ni journal ni « Vos caches »), le carnet est
// filtré sur vos logs, et l'export ne déclare aucune couverture.
test('demande de parcours : seulement ses caches, sans couverture', async () => {
  const fetched = [];
  const page = (code) => `<script>var userToken = 'tk${code}';
mapLatLng = {"lat":45.1,"lng":3.5,"type":2,"name":"x"};</script>`;
  const ctx = vm.createContext({
    console: { log() {}, warn() {}, error() {}, table() {} },
    setTimeout, URLSearchParams,
    window: { serverParameters: { 'user:info': { username: 'Moi' } } },
    document: { querySelectorAll: () => [] },
    DOMParser: class { parseFromString() { return { ...emptyDoc, title: '' }; } },
    fetch: async (url) => {
      fetched.push(url);
      const base = 'https://www.geocaching.com';
      if (url.startsWith('/seek/geocache.logbook')) {
        const code = new URLSearchParams(url.split('?')[1]).get('tkn').slice(2);
        return {
          ok: true, status: 200, url: base + url,
          json: async () => ({
            status: 'success', pageInfo: { totalPages: 1 },
            data: [{ LogID: code === 'GC1' ? 101 : 102, LogTypeID: 2, LogType: 'Found it',
              Visited: '2025-07-12', AccountID: 7, UserName: 'Moi', FavoritePointUsed: code === 'GC1' }],
          }),
        };
      }
      return { ok: true, status: 200, url: base + url, text: async () => page(url.split('/').pop()) };
    },
  });
  vm.runInContext(source, ctx);
  vm.runInContext('LOGS_DELAY_MS = 0;', ctx);
  const state = ctx.newState();
  state.request = { id: 'a'.repeat(32), label: 'Vacances', codes: ['GC1', 'GC2', 'pas-un-code'] };
  await ctx.mygcflowCollectGcLogs(state, () => {});

  assert.deepEqual(fetched.filter((u) => !u.startsWith('/seek/geocache.logbook')),
    ['/account/settings/preferences', '/geocache/GC1', '/geocache/GC2']);
  assert.ok(fetched.filter((u) => u.startsWith('/seek/geocache.logbook')).every((u) => u.includes('sp=true')));
  // Copie JSON : les objets créés dans le contexte vm ont d'autres prototypes.
  const payload = JSON.parse(JSON.stringify(ctx.buildPayload(state, 'YMD').payload));
  assert.deepEqual(payload.coverage, []);
  assert.deepEqual(payload.logs.map((l) => [l.gc_code, l.favorite]), [['GC1', true], ['GC2', false]]);
});

test('ancienne fiche : mapLatLng fusionné côté serveur', () => {
  const html = `<script>mapLatLng = {"lat":45.12345,"lng":3.54321,"isUserDefined":true,"oldLatLngDisplay":"N 45° 06.000' E 003° 30.000'"};</script>`;
  const info = core.parseCachePage(emptyDoc, html, 'https://www.geocaching.com/geocache/GC1TEST');
  assert.equal(info.latitude, 45.1);
  assert.equal(info.longitude, 3.5);
  assert.deepEqual({ ...info.corrected }, { latitude: 45.12345, longitude: 3.54321 });
});

test('photos d\'un log du carnet : nom de fichier et titre, doublons et noms douteux écartés', () => {
  const images = JSON.parse(JSON.stringify(core.logImages([
    { ImageID: 1, FileName: 'a1b2c3d4-0000-4000-8000-000000000001.jpg', Name: '  Le   sommet ' },
    { ImageID: 2, FileName: 'A1B2C3D4-0000-4000-8000-000000000001.JPG', Name: 'doublon' },
    { ImageUrl: 'https://img.geocaching.com/cache/log/large/f00d.png?x=1', Name: '' },
    { FileName: '../etc/passwd' },
    null,
  ])));
  assert.deepEqual(images, [
    { file: 'a1b2c3d4-0000-4000-8000-000000000001.jpg', name: 'Le sommet' },
    { file: 'f00d.png', name: null },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(core.logImages([]))), []);
  assert.equal(core.logImages(undefined), null);
});

// Même collecte simulée qu'au-dessus, carnet avec une photo par log : les
// photos ne partent que si la demande les veut, et seulement pour vos logs.
async function collectWithImages(photos) {
  const page = (code) => `<script>var userToken = 'tk${code}';
mapLatLng = {"lat":45.1,"lng":3.5,"type":2,"name":"x"};</script>`;
  const ctx = vm.createContext({
    console: { log() {}, warn() {}, error() {}, table() {} },
    setTimeout, URLSearchParams,
    window: { serverParameters: { 'user:info': { username: 'Moi' } } },
    document: { querySelectorAll: () => [] },
    DOMParser: class { parseFromString() { return { ...emptyDoc, title: '' }; } },
    fetch: async (url) => {
      const base = 'https://www.geocaching.com';
      if (url.startsWith('/seek/geocache.logbook')) {
        return {
          ok: true, status: 200, url: base + url,
          json: async () => ({
            status: 'success', pageInfo: { totalPages: 1 },
            data: [
              { LogID: 101, LogTypeID: 2, LogType: 'Found it', Visited: '2025-07-12', AccountID: 7,
                UserName: 'Moi', Images: [{ FileName: 'moi.jpg', Name: 'Vue' }] },
              { LogID: 102, LogTypeID: 2, LogType: 'Found it', Visited: '2025-07-12', AccountID: 8,
                UserName: 'Autre', Images: [{ FileName: 'autre.jpg', Name: 'x' }] },
            ],
          }),
        };
      }
      return { ok: true, status: 200, url: base + url, text: async () => page(url.split('/').pop()) };
    },
  });
  vm.runInContext(source, ctx);
  vm.runInContext('LOGS_DELAY_MS = 0;', ctx);
  const state = ctx.newState();
  state.request = { id: 'a'.repeat(32), label: 'Vacances', codes: ['GC1'], photos };
  await ctx.mygcflowCollectGcLogs(state, () => {});
  return JSON.parse(JSON.stringify(ctx.buildPayload(state, 'YMD').payload));
}

test('demande de parcours avec photos : images de vos logs seulement', async () => {
  const payload = await collectWithImages(true);
  assert.deepEqual(payload.logs.map((l) => [l.log_id, l.images]), [[101, [{ file: 'moi.jpg', name: 'Vue' }]]]);
});

test('demande de parcours sans photos : aucun champ images', async () => {
  const payload = await collectWithImages(false);
  assert.deepEqual(payload.logs.map((l) => l.log_id), [101]);
  assert.ok(payload.logs.every((l) => !('images' in l)));
});

test('pays et région : titre anglais, sinon bloc de la fiche', () => {
  const place = (title, location = '') => ({ ...core.cacheLocation({
    title,
    querySelector: (sel) => (sel === '#ctl00_ContentBody_Location' && location ? { textContent: location } : null),
  }) });
  // Un nom qui contient « ) in » : le dernier compte.
  assert.deepEqual(place('GC1 Pont (vieux) in situ (Traditional Cache) in Grand Est, France created by X'),
    { country: 'France', state: 'Grand Est' });
  assert.deepEqual(place('GC1 Île (Traditional Cache) in France created by X'), { country: 'France', state: null });
  assert.deepEqual(place('GC1 Nom', '  Dans  Bayern,   Germany '), { country: 'Germany', state: 'Bayern' });
  assert.deepEqual(place('GC1 Nom', ''), { country: null, state: null });
});

// Point favori DONNÉ : le carnet « mes logs » renvoie FavoritePointUsed
// false même sur une cache mise en favori — la fiche fait foi.
const FAV_SHOWN = '<div id="pnlFavoriteCache"><a>Retirer des favoris</a></div>'
  + '<div id="pnlNonfavoriteCache" class="hideMe"><a>Ajouter</a></div>';
const FAV_HIDDEN = '<div id="pnlFavoriteCache" class="hideMe"><a>Retirer</a></div>'
  + '<div id="pnlNonfavoriteCache"><a>Ajouter aux favoris</a></div>';

test('favori donné lu sur la fiche : affiché, masqué, absent', () => {
  assert.equal(core.myFavoriteFromPage(FAV_SHOWN), true);
  assert.equal(core.myFavoriteFromPage(FAV_HIDDEN), false);
  assert.equal(core.myFavoriteFromPage('<div id="pnlFavoriteCache" style="display: none"></div>'), false);
  assert.equal(core.myFavoriteFromPage('<div class="x">rien</div>'), null);
  // Deux panneaux affichés : contradictoire, rien à conclure.
  assert.equal(core.myFavoriteFromPage('<div id="pnlFavoriteCache"></div><div id="pnlNonfavoriteCache"></div>'), null);
  const info = core.parseCachePage(emptyDoc, FAV_SHOWN, 'https://www.geocaching.com/geocache/GC1TEST');
  assert.equal(info.my_favorite, true);
});

test('favori de la fiche posé sur une seule trouvaille', () => {
  const finds = () => [{ log_id: 30, favorite: false }, { log_id: 10, favorite: false }];
  let logs = finds();
  core.applyPageFavorite(logs, true);
  assert.deepEqual(logs.map((l) => l.favorite), [false, true]);   // la plus ancienne
  // Le carnet désigne déjà la trouvaille : on la garde.
  logs = [{ log_id: 10, favorite: false }, { log_id: 30, favorite: true }];
  core.applyPageFavorite(logs, true);
  assert.deepEqual(logs.map((l) => l.favorite), [false, true]);
  // Retiré des favoris : plus aucune trouvaille ne le porte.
  logs = [{ log_id: 10, favorite: true }];
  core.applyPageFavorite(logs, false);
  assert.equal(logs[0].favorite, false);
  // Fiche muette : valeurs du carnet intactes.
  logs = [{ log_id: 10, favorite: true }, { log_id: 30, favorite: null }];
  core.applyPageFavorite(logs, null);
  assert.deepEqual(logs.map((l) => l.favorite), [true, null]);
});
