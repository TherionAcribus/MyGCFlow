// Cœur partagé — parcours paginé de l'historique Adventure Lab.
//
// Inclus tel quel dans le favori « MyGCFlow — Lab Caches »
// (bookmarklet.src.js) et dans le script d'export manuel
// (export_lab_logs.src.js) par blueprints/labs.py : c'est la seule copie de
// la boucle de pagination. Il s'exécute sur labs.geocaching.com/logs, avec
// les cookies de session de la page.
//
// Contrainte d'écriture (ce fichier finit sur une seule ligne dans le
// favori) : commentaires en lignes entières uniquement, chaque instruction
// terminée par un point-virgule, aucune chaîne sur plusieurs lignes.

// `range` (facultatif, demande de la page Parcours) : `{start, end}` en
// AAAA-MM-JJ. Seules les étapes trouvées dans la plage sont gardées, et la
// lecture s'arrête tôt. Le site renvoie les Adventures de la plus récente à
// la plus ancienne selon leur DERNIER log (une Adventure commencée des
// années plus tôt et finie à la date voulue est rangée à cette date), avec
// des écarts : sur un historique réel de 1 121 Adventures, jusqu'à 47
// Adventures plus anciennes à la suite avant une plus récente. L'arrêt
// attend donc `RANGE_STOP_AFTER` Adventures consécutives dont tous les logs
// précèdent le début de la plage — plus de trois fois ce pire cas.
// `onPage` reçoit alors le compte des étapes gardées, pas des étapes lues.
async function mygcflowCollectLabLogs(playerId, onPage, range) {
  var API_URL = '/Logs/GetLogsByAdventureGrouping/';
  var RANGE_STOP_AFTER = 150;
  var olderRun = 0;
  var DELAY_MS = 300;
  // 50 : le plus grand lot que le site accepte (100 et 200 → HTTP 500).
  var take = 50;
  var skip = 0;
  var guard = 0;
  var discoveries = [];
  var adventureIds = new Set();
  var seenLogs = new Set();

  while (true) {
    var response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ id: playerId, skip: skip, take: take })
    });
    if (!response.ok) {
      // Le site refuse parfois les grandes pages : repli progressif jusqu'à 10.
      if (take > 10) {
        take = Math.max(10, Math.floor(take / 2));
        continue;
      }
      throw new Error('HTTP ' + response.status);
    }
    var data = await response.json();
    var items = data.items || [];
    var before = adventureIds.size;

    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      adventureIds.add(item.adventureId);
      var logs = item.playerLogs || [];
      // Dernier log de l'Adventure (jour civil). Un log sans date, ou une
      // Adventure sans log, ne la font jamais compter comme « plus ancienne ».
      var latest = '';
      for (var j = 0; j < logs.length; j++) {
        var log = logs[j];
        // Date civile dans l'offset de la source — celle que la page affiche
        // (« Complétées: JJ/MM/AAAA »), pas la date UTC.
        var day = /^\d{4}-\d{2}-\d{2}/.exec(log.dateLogged || '');
        if (!day) {
          latest = '9999-12-31';
        } else if (day[0] > latest) {
          latest = day[0];
        }
        if (seenLogs.has(log.id)) {
          continue;
        }
        seenLogs.add(log.id);
        if (range && (!day || day[0] < range.start || day[0] > range.end)) {
          continue;
        }
        discoveries.push({
          adventure_id: item.adventureId || null,
          stage_id: log.stageId || null,
          adventure_title: item.adventureTitle || null,
          stage_title: log.stageTitle || null,
          found_date: day ? day[0] : null,
          found_at: log.dateLogged || null,
          date_precision: 'instant',
          date_basis: 'source_offset',
          latitude: null,
          longitude: null,
          coordinate_scope: null,
          adventure_url: null,
          stage_image_url: log.stageKeyImageUrl || null,
          adventure_image_url: item.adventureKeyImageUrl || null,
          log_id: log.id == null ? null : log.id,
          is_archived: !!log.isArchived,
          adventure_is_archived: !!item.isArchived
        });
      }
      if (range) {
        olderRun = latest && latest < range.start ? olderRun + 1 : 0;
      }
    }

    if (onPage) {
      onPage(adventureIds.size, discoveries.length);
    }
    skip += items.length;
    // Arrêt : page vide, ou plus aucune nouvelle Adventure (borne de sécurité),
    // ou plage dépassée depuis assez longtemps.
    if (items.length === 0 || adventureIds.size === before || ++guard > 500
        || olderRun >= RANGE_STOP_AFTER) {
      break;
    }
    await new Promise(function (resolve) { setTimeout(resolve, DELAY_MS); });
  }

  return { discoveries: discoveries, adventureIds: Array.from(adventureIds) };
}

// Enveloppe « mygcflow-lab-finds » v1 attendue par l'import.
function mygcflowLabFindsPayload(discoveries) {
  return {
    format: 'mygcflow-lab-finds',
    schema_version: 1,
    exported_at: new Date().toISOString(),
    account: { username: null },
    source: 'labs.geocaching.com/logs',
    coverage: 'complete',
    discoveries: discoveries
  };
}
