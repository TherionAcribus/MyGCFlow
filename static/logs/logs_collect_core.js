// Cœur partagé — collecte des logs geocaching.com (DNF et caches posées).
//
// Inclus tel quel dans le favori « MyGCFlow — Mes logs »
// (logs_bookmarklet.src.js) par blueprints/gc_logs.py : seule copie du
// moteur de collecte. Il s'exécute sur une page de geocaching.com, avec les
// cookies de session, et relit les mêmes pages qu'une consultation à la
// main : la liste de vos journaux filtrée sur « Didn't find it », la liste
// de vos caches, puis pour chaque cache concernée sa fiche et son carnet
// de logs — une pause entre les requêtes (LOGS_DELAY_MS). Ce qu'il lit :
//   - vos DNF : le carnet de chaque cache concernée, limité à VOS logs
//     (DNF, trouvaille éventuelle, notes) ;
//   - vos caches : TOUS les logs du carnet (les vôtres de poseur et ceux
//     des autres, avec le point favori éventuel).
// Le périmètre choisi dans l'application (state.scope : « all », « dnf »
// ou « owned », relu par le favori via /api/logs/receive/state) peut
// limiter la collecte à une seule de ces familles.
// Le texte des logs, l'e-mail et l'avatar des auteurs ne sont jamais repris.
//
// Contrainte d'écriture (ce fichier finit sur une seule ligne dans le
// favori) : commentaires en lignes entières uniquement, chaque instruction
// terminée par un point-virgule, aucune chaîne sur plusieurs lignes.

var LOGS_DELAY_MS = 800;
var LOGBOOK_PAGE_SIZE = 100;
// Rythme de sauvegarde de la progression (state.persist, posé par le
// favori) : plan localStorage + fragment vers l'application.
var CHECKPOINT_EVERY = 15;
var DNF_TYPE_ID = 3;
// Types que seul le propriétaire (ou un relecteur) publie : leurs listes
// servent à retrouver vos caches si la page « vos caches » ne répond pas.
var OWNER_LOG_TYPES = [46, 47, 22, 23];
var MAX_CONSECUTIVE_FAILURES = 5;
var LOGS_FORMAT = 'mygcflow-logs';
var LOGS_SCHEMA_VERSION = 1;
var LOGS_GENERATOR = 'mygcflow-gc-logs-bookmarklet';
var LOGS_GENERATOR_VERSION = '1.0.0';

// ---------------------------------------------------------------------
// Fonctions pures
// ---------------------------------------------------------------------

// Libellés <groundspeak:type> des GPX : ceux de la base MyGCFlow.
var GC_LOGS_CACHE_TYPES = {
  2: 'Traditional Cache',
  3: 'Multi-cache',
  4: 'Virtual Cache',
  5: 'Letterbox Hybrid',
  6: 'Event Cache',
  8: 'Unknown Cache',
  9: 'Project APE Cache',
  11: 'Webcam Cache',
  12: 'Locationless (Reverse) Cache',
  13: 'Cache In Trash Out Event',
  137: 'Earthcache',
  453: 'Mega-Event Cache',
  1304: 'GPS Adventures Exhibit',
  1858: 'Wherigo Cache',
  3653: 'Community Celebration Event',
  3773: 'Geocaching HQ',
  3774: 'Geocaching HQ Celebration',
  4738: 'Geocaching HQ Block Party',
  7005: 'Giga-Event Cache'
};

var GC_LOGS_CONTAINERS = {
  micro: 'Micro',
  small: 'Small',
  regular: 'Regular',
  large: 'Large',
  other: 'Other',
  virtual: 'Virtual',
  not_chosen: 'Not chosen'
};

// Variantes d'images de types de logs (relevées dans pycaching) ramenées
// à l'identifiant canonique du contrat.
var LOG_TYPE_ALIASES = { 1: 12, 6: 5, 68: 18, 1003: 24 };

function toInt(value) {
  if (value === null || value === undefined || value === '') return null;
  var n = Number(value);
  return Number.isInteger(n) ? n : null;
}

// Nombre affiché par la fiche, séparateurs de milliers compris (« 1,234 »,
// « 1 234 », « 1.234 ») : null si le texte n'est pas un nombre entier.
function countValue(text) {
  var value = String(text === null || text === undefined ? '' : text).trim();
  if (!/^\d[\d\s.,']*$/.test(value)) return null;
  return toInt(value.replace(/\D/g, ''));
}

function logTypeIdFromImage(image) {
  var m = /(\d+)\.(?:png|gif|svg)\b/i.exec(String(image || ''));
  if (!m) return null;
  var id = Number(m[1]);
  return LOG_TYPE_ALIASES[id] || id;
}

var CODE_PATTERNS = [
  /\/geocache\/(GC[0-9A-Z]+)/i,
  /coord\.info\/(GC[0-9A-Z]+)/i,
  /[?&]wp=(GC[0-9A-Z]+)/i
];
var GUID_PATTERN = /cache_details\.aspx\?guid=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

// Codes GC (et GUID de caches, liens anciens) d'une liste de liens.
function refsFromHrefs(hrefs) {
  var codes = new Set();
  var guids = new Set();
  for (var i = 0; i < hrefs.length; i++) {
    var href = hrefs[i];
    if (!href) continue;
    var found = false;
    for (var p = 0; p < CODE_PATTERNS.length; p++) {
      var m = CODE_PATTERNS[p].exec(href);
      if (m) {
        codes.add(m[1].toUpperCase());
        found = true;
        break;
      }
    }
    if (!found) {
      var g = GUID_PATTERN.exec(href);
      if (g) guids.add(g[1].toLowerCase());
    }
  }
  return { codes: Array.from(codes), guids: Array.from(guids) };
}

// « N 49° 16.032 E 006° 15.586 » → degrés décimaux.
function parseDdm(text) {
  var m = /([NS])\s*(\d{1,2})\s*°\s*(\d{1,2}(?:[.,]\d+)?)\s*'?\s*([EWO])\s*(\d{1,3})\s*°\s*(\d{1,2}(?:[.,]\d+)?)/i
    .exec(String(text || ''));
  if (!m) return null;
  var lat = (Number(m[2]) + Number(m[3].replace(',', '.')) / 60) * (/s/i.test(m[1]) ? -1 : 1);
  var lon = (Number(m[5]) + Number(m[6].replace(',', '.')) / 60) * (/[wo]/i.test(m[4]) ? -1 : 1);
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { latitude: round6(lat), longitude: round6(lon) };
}

function round6(x) {
  return Math.round(x * 1e6) / 1e6;
}

var MONTH_PATTERNS = [
  [/^jan/, 1], [/^(feb|fev)/, 2], [/^mar/, 3], [/^(apr|avr)/, 4],
  [/^(may|mai)/, 5], [/^(jun|juin)/, 6], [/^(jul|juil)/, 7], [/^(aug|aou)/, 8],
  [/^sep/, 9], [/^(oct|okt)/, 10], [/^nov/, 11], [/^(dec|dez)/, 12]
];

function monthFromName(word) {
  var w = String(word).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\.$/, '');
  if (w.length < 3) return null;
  for (var i = 0; i < MONTH_PATTERNS.length; i++) {
    if (MONTH_PATTERNS[i][0].test(w)) return MONTH_PATTERNS[i][1];
  }
  return null;
}

function isoDate(year, month, day) {
  var maxYear = new Date().getUTCFullYear() + 1;
  if (!(year >= 2000 && year <= maxYear) || !(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) {
    return null;
  }
  var d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

function fullYear(text) {
  var n = Number(text);
  return text.length <= 2 ? 2000 + n : n;
}

// Date affichée par le site → 'AAAA-MM-JJ', ou null si illisible. `order`
// ne sert qu'aux dates entièrement numériques.
function parseDateText(text, order) {
  if (!text) return null;
  var s = String(text).trim();
  var iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s]|$)/.exec(s);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  var tokens = s.match(/\d+|[A-Za-zÀ-ÿ]+\.?/g) || [];
  var nums = [];
  var month = null;
  for (var t = 0; t < tokens.length; t++) {
    var token = tokens[t];
    if (/^\d+$/.test(token)) {
      nums.push(token);
      continue;
    }
    var mo = monthFromName(token);
    if (mo !== null) {
      if (month !== null) return null;
      month = mo;
    }
  }
  if (month !== null) {
    if (nums.length !== 2) return null;
    var a2 = nums[0];
    var b2 = nums[1];
    if (a2.length === 4) return isoDate(Number(a2), month, Number(b2));
    return isoDate(fullYear(b2), month, Number(a2));
  }
  if (nums.length !== 3) return null;
  var a = nums[0];
  var b = nums[1];
  var c = nums[2];
  if (a.length === 4 || order === 'YMD') return isoDate(fullYear(a), Number(b), Number(c));
  if (order === 'DMY') return isoDate(fullYear(c), Number(b), Number(a));
  if (order === 'MDY') return isoDate(fullYear(c), Number(a), Number(b));
  return null;
}

// Ordre compatible avec TOUTES les dates numériques relevées. null si
// plusieurs ordres restent possibles et donnent des dates différentes.
function detectDateOrder(samples) {
  var numeric = samples.filter(function (s) { return s && !/[A-Za-zÀ-ÿ]/.test(s); });
  if (!numeric.length) return { order: 'DMY', candidates: ['DMY', 'MDY', 'YMD'] };
  var candidates = ['DMY', 'MDY', 'YMD'].filter(function (order) {
    return numeric.every(function (s) { return parseDateText(s, order) !== null; });
  });
  if (candidates.length === 1) return { order: candidates[0], candidates: candidates };
  if (candidates.length > 1) {
    var same = numeric.every(function (s) {
      var first = parseDateText(s, candidates[0]);
      return candidates.every(function (o) { return parseDateText(s, o) === first; });
    });
    if (same) return { order: candidates[0], candidates: candidates };
  }
  return { order: null, candidates: candidates };
}

// 'dd/MM/yyyy' (préférence du compte) → 'DMY'.
function dateOrderFromFormat(format) {
  var f = String(format || '');
  var pos = { D: f.indexOf('d'), M: f.indexOf('M'), Y: f.toLowerCase().indexOf('y') };
  if (pos.D < 0 || pos.M < 0 || pos.Y < 0) return null;
  return Object.keys(pos).sort(function (a, b) { return pos[a] - pos[b]; }).join('');
}

function toBool(value) {
  if (value === true || value === false) return value;
  if (value === 'true' || value === 'True') return true;
  if (value === 'false' || value === 'False') return false;
  return null;
}

// Seuls ces champs sont lus : le carnet renvoie aussi le texte, l'e-mail
// et l'avatar de l'auteur, qui ne sortent jamais de la page.
function normalizeLogbookEntry(entry, gcCode) {
  var rawType = toInt(entry.LogTypeID);
  return {
    log_id: toInt(entry.LogID),
    gc_code: gcCode,
    type_id: rawType !== null ? (LOG_TYPE_ALIASES[rawType] || rawType) : logTypeIdFromImage(entry.LogTypeImage),
    type_label: entry.LogType || null,
    date_text: entry.Visited || null,
    author: { id: toInt(entry.AccountID), name: entry.UserName || null },
    favorite: toBool(entry.FavoritePointUsed)
  };
}

// Photos jointes à un log du carnet (champ Images : FileName, Name…). Seul
// le nom du fichier sur le serveur d'images de geocaching.com est gardé,
// avec le titre donné par le joueur : l'application télécharge elle-même
// l'image en taille « large ». Une URL complète (ImageUrl, Url) donne son
// dernier segment. [] sans photo ; null si le champ manque (carnet d'un
// autre format : rien à conclure, les photos déjà connues restent).
var MAX_LOG_IMAGES = 30;
var LOG_IMAGE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function logImages(raw) {
  if (!Array.isArray(raw)) return null;
  var out = [];
  var seen = {};
  for (var i = 0; i < raw.length && out.length < MAX_LOG_IMAGES; i++) {
    var image = raw[i];
    if (!image || typeof image !== 'object') continue;
    var file = image.FileName ? String(image.FileName).trim() : '';
    if (!file) {
      var url = String(image.ImageUrl || image.Url || image.url || '');
      file = url.split('?')[0].split('/').pop() || '';
    }
    if (!LOG_IMAGE_FILE.test(file) || seen[file.toLowerCase()]) continue;
    seen[file.toLowerCase()] = true;
    var name = image.Name ? String(image.Name).replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    out.push({ file: file, name: name || null });
  }
  return out;
}

function sameName(a, b) {
  return !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

// Assemble le fichier final à partir de l'état collecté.
function buildPayload(state, order) {
  var rejected = [];
  var logs = [];
  state.logs.forEach(function (raw) {
    var date = parseDateText(raw.date_text, order);
    if (raw.log_id === null || raw.type_id === null || !date) {
      rejected.push({ gc_code: raw.gc_code, log_id: raw.log_id, date_text: raw.date_text, type_id: raw.type_id });
      return;
    }
    var log = {
      log_id: raw.log_id,
      gc_code: raw.gc_code,
      type_id: raw.type_id,
      type_label: raw.type_label,
      date: date,
      author: raw.author,
      favorite: raw.favorite === undefined ? null : raw.favorite
    };
    // Photos : seulement quand la collecte les a relevées (demande de la
    // page Parcours qui les veut) — absentes, l'import ne touche à rien.
    if (Array.isArray(raw.images)) log.images = raw.images;
    logs.push(log);
  });
  logs.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.log_id - b.log_id; });

  var caches = [];
  state.caches.forEach(function (info) {
    var owned = state.owned.codes.has(info.gc_code);
    var cache = {
      gc_code: info.gc_code,
      name: info.name,
      type: info.type,
      latitude: info.latitude,
      longitude: info.longitude,
      difficulty: info.difficulty,
      terrain: info.terrain,
      container: info.container,
      country: info.country,
      state: info.state,
      owner: owned ? { id: state.me.id, name: state.me.name } : { id: null, name: info.owner_name },
      placed_date: parseDateText(info.placed_text, order),
      status: info.status,
      favorite_points: info.favorite_points,
      found_count: info.found_count,
      attributes: info.attributes,
      waypoints: info.waypoints
    };
    if (info.corrected) cache.corrected = info.corrected;
    caches.push(cache);
  });
  caches.sort(function (a, b) { return a.gc_code < b.gc_code ? -1 : 1; });

  var coverage = [];
  // `read` couvre aussi les caches lues par un passage précédent (leurs
  // logs sont dans les fragments côté application, pas dans state.caches).
  var dnfAllRead = Array.from(state.dnf.codes).every(function (code) {
    return state.caches.has(code) || state.read.has(code);
  });
  if (state.dnf.listingComplete && !state.limited && !state.dnf.failed.length && dnfAllRead &&
      state.me.id !== null) {
    // Incrémental : la couverture est bornée à la fenêtre — seuls les
    // logs datés depuis `since` peuvent être retirés à l'import.
    var dnfScope = { kind: 'author', author_id: state.me.id, type_ids: [DNF_TYPE_ID], complete: true };
    if (state.since) dnfScope.since = state.since;
    coverage.push(dnfScope);
  }
  var fullOwned = Array.from(state.owned.full).sort();
  if (fullOwned.length) {
    coverage.push({ kind: 'caches', gc_codes: fullOwned, complete: true });
  }

  return {
    payload: {
      format: LOGS_FORMAT,
      schema_version: LOGS_SCHEMA_VERSION,
      exported_at: new Date().toISOString(),
      generator: { name: LOGS_GENERATOR, version: LOGS_GENERATOR_VERSION },
      account: { user_id: state.me.id, username: state.me.name },
      coverage: coverage,
      caches: caches,
      logs: logs
    },
    rejected: rejected
  };
}

function newState() {
  return {
    me: { name: null, id: null },
    caches: new Map(),
    logs: new Map(),
    dnf: { codes: new Set(), listingComplete: false, failed: [] },
    owned: { codes: new Set(), full: new Set(), failed: [] },
    limited: false,
    prefOrder: null,
    // Ordre figé par un premier fragment (les fragments déjà envoyés
    // portent des dates écrites avec) — prioritaire sur la détection.
    order: null,
    // Collecte incrémentale : date ISO (« AAAA-MM-JJ ») du dernier export
    // connu de l'application, lue avant de partir — null = tout relire.
    since: null,
    // Périmètre choisi dans l'application : « all » (journal + caches),
    // « dnf » (journal seul) ou « owned » (caches seules).
    scope: 'all',
    // Demande de la page Parcours ({ id, label, codes }) : seules ces
    // caches sont lues — null = collecte ordinaire.
    request: null,
    dateSamples: [],
    // Reprise de collecte : identifiant du passage (fragments serveur),
    // codes traités (y compris par un passage précédent, restaurés),
    // plan sauvegardé à reprendre, instantané de la file pour le plan,
    // et callback de sauvegarde périodique posé par le favori.
    runId: null,
    read: new Set(),
    resume: null,
    queueSnapshot: null,
    persist: null
  };
}

// ---------------------------------------------------------------------
// Lecture des pages
// ---------------------------------------------------------------------

function textOf(doc, selector) {
  var el = doc.querySelector(selector);
  return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
}

function starValue(doc, selectors) {
  for (var i = 0; i < selectors.length; i++) {
    var img = doc.querySelector(selectors[i]);
    var m = img && /^(\d(?:[.,]5)?)/.exec(img.getAttribute('alt') || '');
    if (m) return Number(m[1].replace(',', '.'));
  }
  return null;
}

function latLngPair(pair) {
  if (!Array.isArray(pair) || pair.length < 2) return null;
  var lat = Number(pair[0]);
  var lon = Number(pair[1]);
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { latitude: round6(lat), longitude: round6(lon) };
}

// Coordonnées corrigées par le joueur, telles que la fiche les annonce
// (relevé du 2026-11-21) : window.userDefinedCoords porte les vôtres (newLatLng)
// et les publiées (oldLatLng, oldLatLngDisplay), tandis que mapLatLng
// contient déjà les vôtres sans le dire. Sans ce bloc, les corrigées
// étaient prises pour les publiées. → { posted, corrected } ou null.
function userDefinedCoords(html) {
  var block = /window\.userDefinedCoords\s*=\s*(\{[\s\S]*?\})\s*;/.exec(html || '');
  if (!block) return null;
  var data = null;
  try {
    data = (JSON.parse(block[1]) || {}).data;
  } catch (e) {
    return null;
  }
  if (!data || data.isUserDefined !== true) return null;
  var corrected = latLngPair(data.newLatLng);
  var posted = latLngPair(data.oldLatLng) || parseDdm(data.oldLatLngDisplay);
  return corrected && posted ? { posted: posted, corrected: corrected } : null;
}

// Point favori DONNÉ par le joueur connecté, lu sur la fiche : la page
// porte deux panneaux, pnlFavoriteCache (« vous l'avez mise en favori »)
// et pnlNonfavoriteCache, celui qui ne s'applique pas étant masqué par la
// classe hideMe (motif de c:geo). Le carnet « mes logs » (sp=true) ne le
// dit pas : son FavoritePointUsed reste false même sur une cache mise en
// favori (constaté le 2026-12-10, 3 PF donnés, 0 relevé). true / false ;
// null si la page ne permet pas de conclure (panneau absent).
function myFavoriteFromPage(html) {
  var tag = function (id) {
    var m = new RegExp('<div\\b[^>]*\\bid=["\']' + id + '["\'][^>]*>', 'i').exec(html || '');
    if (!m) return null;
    return /\bhideMe\b|display\s*:\s*none/i.test(m[0]) ? 'hidden' : 'shown';
  };
  var yes = tag('pnlFavoriteCache');
  var no = tag('pnlNonfavoriteCache');
  if (yes === 'shown' && no !== 'shown') return true;
  if (yes === 'hidden') return false;
  return null;
}

function parseCachePage(doc, html, url) {
  var title = (doc.title || '').trim();
  var codeMatch = /\/geocache\/(GC[0-9A-Z]+)/i.exec(url || '') || /^(GC[0-9A-Z]+)\b/i.exec(title);
  var info = {
    gc_code: codeMatch ? codeMatch[1].toUpperCase() : null,
    name: textOf(doc, '#ctl00_ContentBody_CacheName') || null,
    type: null,
    latitude: null,
    longitude: null,
    corrected: null,
    difficulty: null,
    terrain: null,
    container: null,
    owner_name: textOf(doc, '#ctl00_ContentBody_mcd1 a') || null,
    placed_text: null,
    status: 'active',
    favorite_points: null,
    found_count: null,
    attributes: [],
    country: null,
    state: null,
    waypoints: [],
    token: null
  };

  var token = /userToken\s*=\s*'([^']+)'/.exec(html);
  info.token = token ? token[1] : null;

  // Coordonnées : mapLatLng (décimal) ; si vous avez corrigé celles d'une
  // mystery, la page affiche les vôtres et garde les publiées à part.
  var map = /mapLatLng\s*=\s*(\{[\s\S]*?\})\s*;/.exec(html);
  var mapText = map ? map[1] : '';
  var ll = /"lat"\s*:\s*(-?\d+(?:\.\d+)?)\s*,\s*"lng"\s*:\s*(-?\d+(?:\.\d+)?)/.exec(mapText);
  var shown = ll ? { latitude: round6(Number(ll[1])), longitude: round6(Number(ll[2])) }
    : parseDdm(textOf(doc, '#uxLatLon'));
  var user = userDefinedCoords(html);
  var userDefined = /"isUserDefined"\s*:\s*true/.test(mapText);
  var original = /"oldLatLngDisplay"\s*:\s*"([^"]+)"/.exec(mapText);
  if (user) {
    info.latitude = user.posted.latitude;
    info.longitude = user.posted.longitude;
    info.corrected = user.corrected;
  } else if (userDefined && original && parseDdm(original[1])) {
    var posted = parseDdm(original[1]);
    info.latitude = posted.latitude;
    info.longitude = posted.longitude;
    info.corrected = shown;
  } else if (shown) {
    info.latitude = shown.latitude;
    info.longitude = shown.longitude;
  }

  var typeId = null;
  var use = doc.querySelector('svg.cache-icon use');
  var href = use && (use.getAttribute('xlink:href') || use.getAttribute('href'));
  var iconMatch = href && /(\d+)/.exec(href.split('#').pop());
  if (iconMatch) typeId = Number(iconMatch[1]);
  if (typeId === null || !GC_LOGS_CACHE_TYPES[typeId]) {
    var t = /"type"\s*:\s*(\d+)/.exec(mapText);
    if (t) typeId = Number(t[1]);
  }
  info.type = GC_LOGS_CACHE_TYPES[typeId] || null;

  info.difficulty = starValue(doc, ['#ctl00_ContentBody_uxLegendScale img', '.CacheStarLabels img:nth-of-type(1)']);
  info.terrain = starValue(doc, ['#ctl00_ContentBody_Localize12 img', '.CacheStarLabels img:nth-of-type(2)']);

  var sizeImg = doc.querySelector('.CacheSize img');
  var sizeMatch = sizeImg && /\/([a-z_]+)\.(?:gif|png|svg)/i.exec(sizeImg.getAttribute('src') || '');
  info.container = sizeMatch ? (GC_LOGS_CONTAINERS[sizeMatch[1].toLowerCase()] || null) : null;

  var hidden = textOf(doc, '#ctl00_ContentBody_mcd2');
  info.placed_text = hidden ? hidden.split(':').pop().trim() : null;

  if (doc.getElementById('ctl00_ContentBody_archivedMessage')) info.status = 'archived';
  else if (doc.getElementById('ctl00_ContentBody_disabledMessage')) info.status = 'disabled';
  else if (doc.getElementById('unpublishedMessage') || doc.getElementById('unpublishedReviewerNoteMessage')) {
    info.status = 'unknown';
  }

  var fav = doc.querySelector('.favorite-value');
  info.favorite_points = fav ? countValue(fav.textContent) : null;
  info.my_favorite = myFavoriteFromPage(html);
  info.found_count = foundCount(html);
  info.waypoints = parkingWaypoints(html);
  info.attributes = cacheAttributes(doc);
  var place = cacheLocation(doc);
  info.country = place.country;
  info.state = place.state;
  return info;
}

// Pays et région de la fiche. D'abord le titre (« GC… Nom (Traditional
// Cache) in Grand Est, France created by … », en anglais comme les GPX —
// motif de c:geo ; le dernier « ) in » pour un nom qui en contiendrait un) ;
// sinon le bloc #ctl00_ContentBody_Location (« In Grand Est, France »,
// préposition traduite : premier mot retiré). Dernière partie = pays, le
// reste = région ; une seule partie = pays seul. Rien de lisible : null,
// signalé une fois en console.
var warnedLocation = false;

function cacheLocation(doc) {
  var title = String(doc.title || '').replace(/\s+/g, ' ');
  var m = /.*\) in (.+?) created by /.exec(title);
  var text = m ? m[1] : textOf(doc, '#ctl00_ContentBody_Location').replace(/^\S+\s+/, '');
  var parts = text.split(',').map(function (part) { return part.trim(); }).filter(Boolean);
  if (!parts.length) {
    if (!warnedLocation) {
      warnedLocation = true;
      console.warn('[mygcflow-logs] Pays introuvable sur la fiche : pays et région non relevés.');
    }
    return { country: null, state: null };
  }
  return { country: parts[parts.length - 1], state: parts.length > 1 ? parts.slice(0, -1).join(', ') : null };
}

// Attributs Groundspeak : nom de l'icône de la fiche
// (/images/attributes/<nom>-yes.png, « -no » = forme barrée « pas de… »)
// → identifiant. Jamais l'alt de l'icône, traduit dans la langue du
// compte : le serveur pose le nom anglais des GPX (gc_attributes.py).
// Tirets et soulignés confondus (s-tool / s_tool).
var GC_ATTRIBUTE_IDS = {
  dogs: 1, fee: 2, rappelling: 3, boat: 4, scuba: 5, kids: 6, onehour: 7,
  scenic: 8, hiking: 9, climbing: 10, wading: 11, swimming: 12, available: 13,
  night: 14, winter: 15, poisonoak: 17, dangerousanimals: 18, snakes: 18,
  ticks: 19, mine: 20, cliff: 21, hunting: 22, danger: 23, wheelchair: 24,
  parking: 25, public: 26, water: 27, restrooms: 28, phone: 29, picnic: 30,
  camping: 31, bicycles: 32, motorcycles: 33, quads: 34, jeeps: 35,
  snowmobiles: 36, horses: 37, campfires: 38, thorn: 39, stealth: 40,
  stroller: 41, firstaid: 42, cow: 43, flashlight: 44, landf: 45, rv: 46,
  field_puzzle: 47, uv: 48, snowshoes: 49, skiis: 50, s_tool: 51,
  nightcache: 52, parkngrab: 53, abandonedbuilding: 54, hike_short: 55,
  hike_med: 56, hike_long: 57, fuel: 58, food: 59, wirelessbeacon: 60,
  partnership: 61, seasonal: 62, touristok: 63, treeclimbing: 64,
  frontyard: 65, teamwork: 66, geotour: 67, bonuscache: 69, powertrail: 70,
  challengecache: 71, hqsolutionchecker: 72
};
var ATTRIBUTE_ICON = /\/attributes\/([a-z0-9_-]+?)-(yes|no)\.(?:png|gif|svg)/i;
// Icônes recopiées par le propriétaire dans sa description : pas les
// attributs de la cache.
var USER_CONTENT = '#ctl00_ContentBody_ShortDescription, #ctl00_ContentBody_LongDescription';
var warnedAttributes = {};

// Liste [{id, inc}] de la fiche (inc 1 = attribut, 0 = forme barrée) ;
// [] sans attribut. Icône vide (attribute-blank) et doublons écartés, nom
// inconnu signalé une fois en console.
function cacheAttributes(doc) {
  var out = [];
  var seen = {};
  Array.from(doc.querySelectorAll('img[src*="/attributes/"]')).forEach(function (img) {
    if (img.closest && img.closest(USER_CONTENT)) return;
    var m = ATTRIBUTE_ICON.exec(img.getAttribute('src') || '');
    if (!m) return;
    var key = m[1].toLowerCase().replace(/-/g, '_');
    var id = GC_ATTRIBUTE_IDS[key];
    if (!id) {
      if (!warnedAttributes[key]) {
        warnedAttributes[key] = true;
        console.warn('[mygcflow-logs] Attribut inconnu sur la fiche : ' + key + ' (ignoré).');
      }
      return;
    }
    if (seen[id]) return;
    seen[id] = true;
    out.push({ id: id, inc: m[2].toLowerCase() === 'yes' ? 1 : 0 });
  });
  return out;
}

// Type de waypoint « Parking Area » : identifiant Geocaching et nom de
// l'icône (/images/wpttypes/sm/pkg.jpg).
var PARKING_TYPE_ID = 217;
var PARKING_ICON = /wpttypes\/(?:sm\/)?(?:pkg|217)\./i;

function htmlText(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&#39;|&#039;|&apos;/g, "'").replace(/&quot;/g, '\x22').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

// Parkings de la fiche. D'abord le tableau des waypoints
// (#ctl00_ContentBody_Waypoints) : une ligne à l'icône de parking, nom dans
// son lien (sans le type entre parenthèses), coordonnées en texte — un
// waypoint caché n'en a pas (« ??? ») et reste de côté. Sans tableau, la
// liste de la petite carte (cmapAdditionalWaypoints), si elle est lisible.
// [] sans parking.
function parkingWaypoints(html) {
  var out = [];
  var table = /id="ctl00_ContentBody_Waypoints"[\s\S]*?<\/table>/.exec(html);
  if (table) {
    table[0].split(/<tr\b/i).forEach(function (row) {
      if (!PARKING_ICON.test(row)) return;
      var at = parseDdm(htmlText(row));
      if (!at) return;
      var link = /<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(row);
      var name = link ? htmlText(link[1]).replace(/\s*\([^)]*\)$/, '') : '';
      out.push({ kind: 'parking', name: name || null, latitude: at.latitude, longitude: at.longitude });
    });
    return out;
  }
  var cmap = /cmapAdditionalWaypoints\s*=\s*(\[[\s\S]*?\])\s*;/.exec(html);
  var list = null;
  try {
    list = cmap ? JSON.parse(cmap[1]) : null;
  } catch (e) {
    list = null;
  }
  (Array.isArray(list) ? list : []).forEach(function (w) {
    if (!w || (Number(w.type) !== PARKING_TYPE_ID && !PARKING_ICON.test(String(w.icon || '')))) return;
    var lat = Number(w.lat);
    var lng = Number(w.lng);
    if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) return;
    out.push({ kind: 'parking', name: w.name ? htmlText(w.name) : null, latitude: round6(lat), longitude: round6(lng) });
  });
  return out;
}

// Types de logs comptés comme trouvailles : Found it, Attended, Webcam
// Photo Taken.
var FOUND_COUNT_TYPES = { 2: true, 10: true, 11: true };
var warnedFoundCount = false;

// Compteurs de la fiche (#ctl00_ContentBody_lblFindCounts, ou .LogTotals) :
// chaque icône de type de log (/images/logtypes/2.png) suivie de son
// nombre. Lus dans le HTML, jusqu'à la première fin de liste ou de
// paragraphe. Somme des types de trouvaille, null sans compteurs lisibles.
function foundCount(html) {
  var block = /id="ctl00_ContentBody_lblFindCounts"[\s\S]*?<\/(?:span|ul|p)>/.exec(html) ||
    /class="LogTotals"[\s\S]*?<\/(?:span|ul|p)>/.exec(html);
  var total = null;
  var re = /logtypes\/(\d+)\.(?:png|gif|svg)[^>]*>([^<]*)/gi;
  var m;
  while (block && (m = re.exec(block[0]))) {
    var id = LOG_TYPE_ALIASES[Number(m[1])] || Number(m[1]);
    var n = countValue(m[2].replace(/&nbsp;|&#160;/g, ' '));
    if (FOUND_COUNT_TYPES[id] && n !== null) total = (total || 0) + n;
  }
  if (total === null && !warnedFoundCount) {
    warnedFoundCount = true;
    console.warn('[mygcflow-logs] Compteurs de logs introuvables sur la fiche : nombre de trouvailles non relevé.');
  }
  return total;
}

// ---------------------------------------------------------------------
// Réseau
// ---------------------------------------------------------------------

var lastRequestAt = 0;

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function politeFetch(url, init) {
  for (var attempt = 0; ; attempt++) {
    var wait = lastRequestAt + LOGS_DELAY_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    var res = await fetch(url, Object.assign({ credentials: 'include' }, init || {}));
    if (/\/account\/signin/i.test(res.url)) {
      throw new Error('session expirée : reconnectez-vous puis relancez');
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      console.warn('[mygcflow-logs] HTTP ' + res.status + ', nouvel essai dans ' +
        Math.round(LOGS_DELAY_MS * 5 * (attempt + 1) / 1000) + ' s');
      await sleep(LOGS_DELAY_MS * 5 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status + ' sur ' + url);
    return res;
  }
}

async function fetchHtml(url, init) {
  var res = await politeFetch(url, init);
  var html = await res.text();
  return { html: html, doc: new DOMParser().parseFromString(html, 'text/html'), url: res.url };
}

// Liste paginée par postback ASP.NET (« Vos journaux », « Vos caches »).
async function collectListing(url) {
  var page = await fetchHtml(url);
  var codes = new Set();
  var guids = new Set();
  for (var n = 0; n < 1000; n++) {
    var before = codes.size + guids.size;
    var hrefs = Array.from(page.doc.querySelectorAll('table a[href]'), function (a) { return a.getAttribute('href'); });
    var refs = refsFromHrefs(hrefs);
    refs.codes.forEach(function (c) { codes.add(c); });
    refs.guids.forEach(function (g) { guids.add(g); });
    var next = page.doc.querySelector('a[href*="__doPostBack(\'ctl00$ContentBody$pgrTop$ctl08\'"]');
    if (!next || codes.size + guids.size === before) {
      return { codes: codes, guids: guids, complete: true };
    }
    var form = page.doc.querySelector('form');
    if (!form) break;
    var body = new URLSearchParams();
    form.querySelectorAll('input[type=hidden][name]').forEach(function (input) {
      body.append(input.name, input.value || '');
    });
    body.set('__EVENTTARGET', 'ctl00$ContentBody$pgrTop$ctl08');
    body.set('__EVENTARGUMENT', '');
    page = await fetchHtml(page.url, {
      method: 'POST',
      body: body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
  }
  return { codes: codes, guids: guids, complete: false };
}

// La ligne d'un journal « vos logs » est-elle dans la fenêtre ? La date
// est lue dans ses cellules ; date illisible = prudence, on la relit.
// Ordre inconnu : la ligne est dans la fenêtre si UN ordre possible la
// fait basculer dedans (trop relire coûte du temps, trop peu perd des
// logs — le choix est vite fait).
function rowInWindow(tr, since, order) {
  var texts = Array.from(tr.querySelectorAll('td'), function (td) {
    return td.textContent.replace(/\s+/g, ' ').trim();
  });
  var orders = order ? [order] : ['DMY', 'MDY', 'YMD'];
  var dates = [];
  for (var t = 0; t < texts.length && !dates.length; t++) {
    for (var o = 0; o < orders.length; o++) {
      var d = parseDateText(texts[t], orders[o]);
      if (d) dates.push(d);
    }
  }
  if (!dates.length) return true;
  return dates.some(function (d) { return d >= since; });
}

var POSTBACK_LINK = 'a[href*="__doPostBack(\'ctl00$ContentBody$pgrTop$ctl08\'"]';

// « Vos journaux », ligne à ligne : chaque <tr> porte le lien de la cache
// et la date de VOTRE log. since = null → toutes les lignes (comportement
// de collectListing) ; sinon, seules les lignes de la fenêtre comptent et
// la lecture s'arrête dès qu'une page entière en sort.
//   complete : true quand le périmètre visé a été lu en entier — listing
//   complet sans since, fenêtre entièrement couverte avec.
// Une page sans AUCUNE ligne reconnue (mise en page changée, redirection,
// session perdue) ne prouve rien : complete reste false. Sinon l'export
// déclarait « 0 DNF, liste complète » et l'application en tirait un
// horizon qui faisait sauter tous les DNF aux collectes suivantes. Un
// compte sans aucun DNF n'y perd qu'une relecture d'une page à chaque fois.
async function collectJournal(url, since, order) {
  var codes = new Set();
  var guids = new Set();
  var seen = 0;
  var page = await fetchHtml(url);
  for (var n = 0; n < 1000; n++) {
    var before = codes.size + guids.size;
    var rows = page.doc.querySelectorAll('table tr');
    var anyRecent = false;
    for (var r = 0; r < rows.length; r++) {
      var hrefs = Array.from(rows[r].querySelectorAll('a[href]'), function (a) {
        return a.getAttribute('href');
      });
      var refs = refsFromHrefs(hrefs);
      if (!refs.codes.length && !refs.guids.length) continue;
      seen++;
      if (since && !rowInWindow(rows[r], since, order)) continue;
      anyRecent = true;
      refs.codes.forEach(function (c) { codes.add(c); });
      refs.guids.forEach(function (g) { guids.add(g); });
    }
    var next = page.doc.querySelector(POSTBACK_LINK);
    if (!seen) {
      console.warn('[mygcflow-logs] « Vos journaux » : aucune ligne reconnue sur ' + page.url + ' — liste non déclarée complète.');
      return { codes: codes, guids: guids, complete: false };
    }
    if (!next || (since && !anyRecent)) {
      return { codes: codes, guids: guids, complete: true };
    }
    if (codes.size + guids.size === before) {
      // Postback rejoué sans nouveauté : sortie prudente — la fenêtre
      // n'est pas garantie couverte.
      return { codes: codes, guids: guids, complete: !since };
    }
    var form = page.doc.querySelector('form');
    if (!form) break;
    var body = new URLSearchParams();
    form.querySelectorAll('input[type=hidden][name]').forEach(function (input) {
      body.append(input.name, input.value || '');
    });
    body.set('__EVENTTARGET', 'ctl00$ContentBody$pgrTop$ctl08');
    body.set('__EVENTARGUMENT', '');
    page = await fetchHtml(page.url, {
      method: 'POST',
      body: body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
  }
  return { codes: codes, guids: guids, complete: false };
}

var loggedLogbookFields = false;

async function fetchLogbook(token, ownOnly) {
  var entries = [];
  var truncated = false;
  for (var idx = 1; ; idx++) {
    var params = new URLSearchParams({
      tkn: token, idx: String(idx), num: String(LOGBOOK_PAGE_SIZE),
      sp: String(ownOnly), sf: 'false', decrypt: 'false'
    });
    var res = await politeFetch('/seek/geocache.logbook?' + params.toString());
    var json;
    try {
      json = await res.json();
    } catch (e) {
      throw new Error('carnet : réponse non JSON (session expirée ?)');
    }
    if (json.status !== 'success') throw new Error('carnet refusé : ' + (json.msg || 'raison inconnue'));
    var data = Array.isArray(json.data) ? json.data : [];
    if (data.length && !loggedLogbookFields) {
      loggedLogbookFields = true;
      console.log('[mygcflow-logs] Champs d\'un log du carnet : ' + Object.keys(data[0]).join(', '));
    }
    entries.push.apply(entries, data);
    var totalPages = json.pageInfo && toInt(json.pageInfo.totalPages);
    if (!data.length || (totalPages !== null ? idx >= totalPages : data.length < LOGBOOK_PAGE_SIZE)) break;
  }
  return { entries: entries, truncated: truncated };
}

function detectUsername() {
  var params = window.serverParameters;
  var info = params && params['user:info'];
  if (info && info.username) return info.username;
  var scripts = document.querySelectorAll('script:not([src])');
  for (var i = 0; i < scripts.length; i++) {
    var m = /"username"\s*:\s*"([^"]+)"/.exec(scripts[i].textContent);
    if (m) return m[1];
  }
  return null;
}

async function detectPreferredOrder() {
  try {
    var page = await fetchHtml('/account/settings/preferences');
    var selects = page.doc.querySelectorAll('select');
    for (var i = 0; i < selects.length; i++) {
      var select = selects[i];
      if (!/date/i.test((select.name || '') + ' ' + (select.id || ''))) continue;
      var option = select.querySelector('option[selected]');
      var order = option && (dateOrderFromFormat(option.value) || dateOrderFromFormat(option.textContent));
      if (order) return order;
    }
  } catch (e) {
    console.warn('[mygcflow-logs] Préférences illisibles (' + e.message + ') : ordre des dates déduit des données.');
  }
  return null;
}

// Trouvailles susceptibles de porter un point favori (Found it, Attended,
// Webcam Photo Taken — CATEGORY_FIND de log_formats.py).
var FAVORITE_LOG_TYPES = { 2: true, 10: true, 11: true };

// La fiche fait foi pour le favori donné (myFavoriteFromPage) : un seul
// point par cache, porté par une seule trouvaille — celle que le carnet
// désigne s'il le fait, sinon la plus ancienne (plus petit log_id).
// `pageFavorite` null : rien à conclure, valeurs du carnet gardées.
function applyPageFavorite(myFinds, pageFavorite) {
  if (pageFavorite === null || pageFavorite === undefined || !myFinds.length) return;
  var holder = null;
  if (pageFavorite) {
    for (var i = 0; i < myFinds.length; i++) {
      if (myFinds[i].favorite === true) {
        holder = myFinds[i];
        break;
      }
      if (!holder || myFinds[i].log_id < holder.log_id) holder = myFinds[i];
    }
  }
  myFinds.forEach(function (log) { log.favorite = log === holder; });
}

async function processCache(state, ref, ownOnly) {
  var page = await fetchHtml(ref.url);
  var info = parseCachePage(page.doc, page.html, page.url);
  if (!info.gc_code) throw new Error('code GC introuvable sur la page');
  if (!info.token) throw new Error('jeton du carnet introuvable sur la page');
  var book = await fetchLogbook(info.token, ownOnly);
  var others = 0;
  // Photos de VOS logs, seulement quand la demande de la page Parcours les
  // veut : elles sont dans la réponse du carnet, sans requête de plus.
  var withPhotos = !!(state.request && state.request.photos);
  var myFinds = [];
  for (var i = 0; i < book.entries.length; i++) {
    var log = normalizeLogbookEntry(book.entries[i], info.gc_code);
    var mine = sameName(log.author.name, state.me.name);
    if (mine && state.me.id === null && log.author.id !== null) state.me.id = log.author.id;
    if (ownOnly && !mine) {
      others++;
      continue;
    }
    if (withPhotos && mine) {
      var images = logImages(book.entries[i].Images);
      if (images !== null) {
        log.images = images;
        state.photoCount = (state.photoCount || 0) + images.length;
      }
    }
    if (log.log_id !== null) state.logs.set(log.log_id, log);
    if (mine && FAVORITE_LOG_TYPES[log.type_id]) myFinds.push(log);
  }
  applyPageFavorite(myFinds, info.my_favorite);
  if (ownOnly && others) {
    console.warn('[mygcflow-logs] ' + info.gc_code + ' : le carnet « mes logs » contenait ' + others +
      ' log(s) d\'autres joueurs, écartés.');
  }
  delete info.token;
  state.caches.set(info.gc_code, info);
  return { code: info.gc_code, count: book.entries.length - others, truncated: book.truncated };
}

// ---------------------------------------------------------------------
// Collecte pilotée — note(étape, a, b, c) suit l'avancement pour le
// bandeau de la page ; la console garde le détail.
// ---------------------------------------------------------------------

// Clé de file (code GC ou guid) retrouvée depuis l'URL enregistrée dans
// le plan de reprise.
function keyOfUrl(url) {
  var m = /\/geocache\/(GC[0-9A-Z]+)/i.exec(url || '');
  if (m) return m[1].toUpperCase();
  var g = /guid=([0-9a-f-]+)/i.exec(url || '');
  return g ? g[1].toLowerCase() : String(url || '');
}

// Restaure un plan sauvegardé (state.resume = objet du localStorage) :
// file, avancement, jeux de codes et échecs — les listes ne sont pas
// relues, la collecte reprend à l'indice conservé. Renvoie le couple
// [file, indice de départ] ; sans reprise, [file ordinaire, 0].
function resumeEntries(state) {
  var saved = state.resume;
  if (!saved || !sameName(saved.me && saved.me.name, state.me.name)) {
    // Autre compte connecté : le plan et son ordre des dates ne valent
    // que pour celui qui l'a produit.
    state.resume = null;
    state.order = null;
    return [null, 0];
  }
  if (state.me.id === null && saved.me && saved.me.id !== undefined) {
    state.me.id = saved.me.id;
  }
  state.since = saved.since || null;
  state.scope = saved.scope || 'all';
  state.dnf.listingComplete = !!saved.dnfComplete;
  var failedD = {};
  var failedO = {};
  ((saved.failed && saved.failed.d) || []).forEach(function (k) { failedD[k] = true; });
  ((saved.failed && saved.failed.o) || []).forEach(function (k) { failedO[k] = true; });
  var entries = saved.queue.map(function (q, idx) {
    var url = q.u;
    var ownOnly = !!q.o;
    var key = keyOfUrl(url);
    var isCode = /^GC[0-9A-Z]+$/i.test(key);
    if (ownOnly) {
      if (isCode) state.dnf.codes.add(key);
      if (failedD[key]) state.dnf.failed.push({ ref: key, error: 'interrompu' });
    } else {
      if (isCode) state.owned.codes.add(key);
      if (failedO[key]) state.owned.failed.push({ ref: key, error: 'interrompu' });
      else if (idx < saved.done && isCode) state.owned.full.add(key);
    }
    return [key, { url: url, ownOnly: ownOnly }];
  });
  ((saved.read) || []).forEach(function (c) { state.read.add(c); });
  console.log('[mygcflow-logs] Reprise : ' + (entries.length - saved.done) +
    ' cache(s) restante(s) sur ' + entries.length + '.');
  return [entries, saved.done];
}

async function mygcflowCollectGcLogs(state, note) {
  state.me.name = detectUsername();
  if (!state.me.name) {
    throw new Error('pseudo introuvable sur la page');
  }
  console.log('[mygcflow-logs] Compte : ' + state.me.name);
  note('account', state.me.name, 0, 0);

  var callPersist = async function (i) {
    if (!state.persist) return;
    try {
      await state.persist(i);
    } catch (e) {
      console.warn('[mygcflow-logs] Progression non enregistrée : ' + e.message);
    }
  };

  var resumed = resumeEntries(state);
  var entries = resumed[0];
  var start = resumed[1];
  state.prefOrder = (state.resume ? state.order : null) || await detectPreferredOrder();

  if (entries === null) {
    var todo = new Map();
    var addRefs = function (refs, ownOnly) {
      refs.codes.forEach(function (code) {
        var prev = todo.get(code);
        todo.set(code, { url: '/geocache/' + code, ownOnly: prev ? prev.ownOnly && ownOnly : ownOnly });
      });
      refs.guids.forEach(function (guid) {
        if (!todo.has(guid)) todo.set(guid, { url: '/seek/cache_details.aspx?guid=' + guid, ownOnly: ownOnly });
      });
    };

    // « Vos journaux » : collecte complète sur vos DNF, ou fenêtre depuis
    // le dernier export — alors sur TOUS vos types de logs (une trouvaille
    // récente sur une vieille cache en DNF doit la faire relire aussi).
    // Périmètre « caches posées seulement » : bloc sauté entièrement.
    // Demande de la page Parcours : ni journal ni « Vos caches », ses
    // seules caches, vos logs seuls (aucune couverture n'en découle).
    if (state.request) {
      var asked = state.request.codes.filter(function (c) { return /^GC[0-9A-Z]+$/.test(String(c)); });
      console.log('[mygcflow-logs] Parcours « ' + (state.request.label || '?') + ' » : ' + asked.length + ' cache(s).');
      addRefs({ codes: asked, guids: [] }, true);
    }
    if (!state.request && state.scope !== 'owned') {
      var journalUrl = state.since
        ? '/my/logs.aspx?s=1'
        : '/my/logs.aspx?s=1&lt=' + DNF_TYPE_ID;
      var dnf = await collectJournal(journalUrl, state.since, state.prefOrder);
      state.dnf.listingComplete = dnf.complete;
      dnf.codes.forEach(function (c) { state.dnf.codes.add(c); });
      console.log('[mygcflow-logs] ' + (state.since ? 'Logs à vous depuis le ' + state.since : 'DNF') +
        ' : ' + dnf.codes.size + ' cache(s)' +
        (dnf.guids.size ? ' + ' + dnf.guids.size + ' lien(s) ancien(s)' : ''));
      note('dnf', dnf.codes.size, 0, 0);
      addRefs({ codes: Array.from(dnf.codes), guids: Array.from(dnf.guids) }, true);
    }

    // « Vos caches » : périmètre « DNF seulement » → bloc sauté.
    if (!state.request && state.scope !== 'dnf') {
      var owned = new Set();
      var listed = 0;
      try {
        var list = await collectListing('/my/owned.aspx');
        listed = list.codes.size;
        list.codes.forEach(function (c) { owned.add(c); });
      } catch (e) {
        console.warn('[mygcflow-logs] Page « vos caches » illisible (' + e.message + ').');
      }
      if (!listed) {
        console.warn('[mygcflow-logs] Aucune cache trouvée sur « vos caches » : repli sur vos logs de poseur.');
        for (var t = 0; t < OWNER_LOG_TYPES.length; t++) {
          var ownerList = await collectListing('/my/logs.aspx?s=1&lt=' + OWNER_LOG_TYPES[t]);
          ownerList.codes.forEach(function (c) { owned.add(c); });
        }
      }
      owned.forEach(function (c) { state.owned.codes.add(c); });
      console.log('[mygcflow-logs] Vos caches : ' + owned.size);
      note('owned', owned.size, 0, 0);
      addRefs({ codes: Array.from(owned), guids: [] }, false);
    }

    entries = Array.from(todo.entries());
    var minutes = Math.ceil(entries.length * 2 * LOGS_DELAY_MS / 60000);
    console.log('[mygcflow-logs] ' + entries.length + ' cache(s) à lire — au moins ' + minutes + ' min.');
    note('plan', entries.length, minutes, 0);
  }
  state.queueSnapshot = entries.map(function (entry) {
    return { u: entry[1].url, o: entry[1].ownOnly ? 1 : 0 };
  });
  await callPersist(start);

  var consecutiveFailures = 0;
  for (var i = start; i < entries.length; i++) {
    var key = entries[i][0];
    var ref = entries[i][1];
    try {
      var done = await processCache(state, ref, ref.ownOnly);
      consecutiveFailures = 0;
      state.read.add(done.code);
      if (!ref.ownOnly && !done.truncated) state.owned.full.add(done.code);
      console.log('[mygcflow-logs] [' + (i + 1) + '/' + entries.length + '] ' + done.code + ' — ' +
        done.count + ' log(s)' + (done.truncated ? ' (tronqué)' : ''));
      note('cache', i + 1, entries.length, done.code);
    } catch (e) {
      consecutiveFailures++;
      (ref.ownOnly ? state.dnf.failed : state.owned.failed).push({ ref: key, error: e.message });
      console.warn('[mygcflow-logs] [' + (i + 1) + '/' + entries.length + '] ' + key + ' : ' + e.message);
      if (/session expirée/.test(e.message) || consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        console.error('[mygcflow-logs] Arrêt : trop d\'échecs consécutifs. Export de ce qui a été lu.');
        state.limited = true;
        note('stopped', i, entries.length, 0);
        break;
      }
    }
    if ((i + 1) % CHECKPOINT_EVERY === 0) await callPersist(i + 1);
  }
  await callPersist(entries.length);
  if (state.dnf.failed.length || state.owned.failed.length) {
    console.table(state.dnf.failed.concat(state.owned.failed));
  }
}

// Ordre des dates : préférence du compte si elle a été lue, sinon déduit
// des échantillons. order null = ambiguïté, l'appelant propose les
// candidats (mygcflowLogsFinish côté favori).
function mygcflowGcLogsOrder(state, forcedOrder) {
  if (forcedOrder && !/^(DMY|MDY|YMD)$/.test(forcedOrder)) {
    return { order: null, candidates: [], samples: [] };
  }
  var order = forcedOrder || state.order || state.prefOrder;
  if (order) {
    return { order: order, candidates: [], samples: [] };
  }
  var samples = Array.from(state.logs.values(), function (l) { return l.date_text; })
    .concat(Array.from(state.caches.values(), function (c) { return c.placed_text; }));
  var detected = detectDateOrder(samples);
  return {
    order: detected.order,
    candidates: detected.candidates,
    samples: samples.filter(Boolean).slice(0, 5)
  };
}

// Assemble le fichier final ; rapport détaillé en console.
function mygcflowGcLogsFinish(state, order) {
  var result = buildPayload(state, order);
  var payload = result.payload;
  var mine = payload.logs.filter(function (l) { return l.author.id !== null && l.author.id === state.me.id; }).length;
  var byType = {};
  payload.logs.forEach(function (l) {
    var key = l.type_id + ' ' + (l.type_label || '');
    byType[key] = (byType[key] || 0) + 1;
  });
  console.log('[mygcflow-logs] Ordre des dates : ' + order + ' ; compte : ' + state.me.name +
    ' (id ' + state.me.id + ')');
  console.table(byType);
  var favorites = payload.logs.filter(function (l) { return l.favorite === true; }).length;
  console.log('[mygcflow-logs] ' + payload.logs.length + ' logs (' + mine + ' à vous, ' +
    favorites + ' avec point favori), ' +
    payload.caches.length + ' caches (' + payload.caches.filter(function (c) { return c.latitude === null; }).length +
    ' sans coordonnées), ' + result.rejected.length + ' logs écartés (date ou identité illisible).');
  if (result.rejected.length) console.table(result.rejected.slice(0, 20));
  if (state.request && state.request.photos) {
    console.log('[mygcflow-logs] Photos de vos logs relevées : ' + (state.photoCount || 0) +
      ' (téléchargées ensuite par l\'application).');
  }
  if (!payload.coverage.length) {
    console.warn('[mygcflow-logs] Export partiel : aucun périmètre déclaré complet ' +
      '(l\'import ne pourra qu\'ajouter et mettre à jour, jamais retirer).');
  }
  return result;
}
