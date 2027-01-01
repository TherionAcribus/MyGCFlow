# Page Parcours

La page `/parcours` rejoue une journée ou des vacances **cache par cache**,
dans l'ordre de passage, avec la progression des heures et des jours. C'est
le quatrième mode de l'application, à côté de « Mes Géocaches » (`/`),
« Évolution » (`/evolution`) et « Mes poses » (`/poses`), atteint par le
lien `#linkParcoursMode` de l'en-tête.

Plan, choix produit et découpage : `MyGCFlow_Plan_Parcours.md`. État au
2026-12-25 : **plan entièrement livré** (lots 0 à 15), enrichi depuis hors
plan (dernier point ci-dessous).
- 2026-11-16, **lots 0 à 7** — parcours enregistrés, ordre de passage et
  heures reconstruits, lecture et vidéo (géocacheur, trait, heure,
  distance), ajustements manuels (ordre, heure épinglée, journée,
  exclusion, lieux et bases), photos (rattachement, heure comme ancre,
  carte postale), traces GPS (heures de passage, vrai chemin, fuseau),
  itinéraires réels (FOSSGIS ou openrouteservice, cache local), finitions
  (caméra, nuit et cartons, pictogramme, parcours suggérés).
- 2026-11-17, **lots 8 à 10** — onglet Photos, réglages par photo
  (masquée, légende, cadrage), affichage modulable (près de l'étape,
  emplacement fixe, bande de vignettes), lieux proposés pour les photos
  hors étapes ; barre de chronologie.
- 2026-11-21, **lots 11 à 15** — compléter un parcours depuis
  geocaching.com (coordonnées corrigées, PF, compteurs, parkings), étape
  déplacée à la main.
- Ensuite, hors plan : apparence des étapes et du trait
  (`points.parcours_style`), réglages de lecture et d'affichage des photos
  propres à chaque parcours, export complet en ZIP, fiche des caches
  (`points.parcours_info`), mode de chaque trajet, photos des logs,
  style Diaporama, trait coloré par mode de transport, cartons réglables
  (`points.parcours_cards`), habillage Parcours des thèmes d'exemple,
  géocaches ajoutées à la main (2026-12-05, ci-dessous).
- 2026-12-05 et 2026-12-06, hors plan : retour au parking en fin de boucle,
  parcours à pied ou à vélo (`soft_mode`), déplacement armé depuis la
  bulle, sélection multiple et actions groupées des étapes ; grille des
  photos rangée par étape, raison d'un non-rattachement, recalage
  d'horloge proposé, photo ouverte montrée sur la carte, ordre des photos
  d'une étape ; itinéraires (openrouteservice sur `api.heigit.org`,
  sentiers de randonnée, raccord aux étapes, état du calcul par trajet et
  « Recalculer ce trajet », purge du cache non relu), plan au repos qui
  suit les chemins connus, points de passage et tracé à la main d'un
  trajet (100 points au plus), tracés prévus (GPX sans heures), retouches
  réparties au réordonnancement, suppression des traces confirmée par une
  modale, liens vers geocaching.com ; mémoïsations (ordonnancement,
  features du plan, index des tracés prévus).
- 2026-12-07, hors plan : **visites du GPS Garmin** (journal
  `geocache_visits.txt`) — heure exacte des trouvailles et DNF, caches
  absentes du My Finds ajoutées au parcours (section « Visites du GPS »),
  puis **traces du GPS** proposées aux dates du parcours (section « Traces
  du GPS »).
- Depuis la 0.0.10 : [vue 3D intégrée](survol-3d.md), avec caméra en relief,
  préparation de la carte et vidéo image par image ; surcharges artistiques
  de style, cartons et vue 3D propres à chaque parcours. La fiche du survol
  détaille les réglages repris en 3D et les limites du rendu actuel.
- 2026-12-30, hors plan : **météo passée**, en option par parcours (section
  « Météo ») : pastille, cartons, ambiance animée, lumière, parapluie, fiche
  des caches, trait à la température, courbe des Stats.

## Parcours enregistrés

Un parcours est une **sélection** : nom (80 caractères au plus), plage de
dates (92 jours au plus, `parcours_store.MAX_DAYS`), sources retenues en
plus des trouvailles (étapes Lab, DNF). Table `parcours` (migration v10).

Principe : on stocke la sélection et les ajustements de l'utilisateur
(tables `parcours_override` et `parcours_place`, migration v11), **jamais
l'ordre ni les heures reconstruits**. Ils sont recalculés à chaque
ouverture : un réimport du GPX ne perd rien, une amélioration de la
reconstruction profite aux anciens parcours. Supprimer un parcours supprime
ses ajustements et ses lieux.

Les parcours vivent hors de `/clear_database` : vider la base des
trouvailles laisse les parcours, qui se retrouvent simplement vides.

Trois exports, trois usages. Sur la liste, « Exporter » produit le document
JSON réimportable (sélection, ajustements, lieux — pas de photos ni de
traces). Les lieux copiés ou recréés reçoivent un nouvel id : les clés
« place:<id> » des ajustements y sont recollées (duplication comme
import). Exception à l'import : les clés d'un lieu **supprimé avant
l'export** — ajustement `place:<id>`, trajet `leg:` dont un bout est le
lieu, `stopKey` d'une photo — sont écartées (`_place_key_alive` de
`parcours_store.py`) plutôt que recollées : ne renvoyant à aucun lieu du
document, elles ne recolleraient jamais, et l'id réattribué sur la machine
de destination les rattacherait à un lieu sans rapport (mauvaise étape
ajustée ou photographiée, voire doublon sur l'unicité avec l'ajustement de
ce lieu). Les clés de trouvailles, Labs et DNF, elles, sont toujours
importées : leur source peut revenir par un réimport des données (cf.
`orphanedOverrides`). Toujours sur la liste, « Exporter tout » produit une archive ZIP
de sauvegarde (`parcours_export.py`, `GET /api/parcours/<id>/export.zip`) :
le même document JSON **enrichi** des métadonnées `photos`, `cameras`,
`tracks` et `planned` — un sur-ensemble du document v1, que l'import JSON
ignore sans relever de version — plus les fichiers, photos normalisées sous
`photos/`, traces reconstruites en GPX sous `tracks/` (géométrie et heures
de la trace simplifiée ; le fichier d'origine n'est pas conservé) et tracés
prévus sous `planned/` (géométrie simplifiée, altitude comprise). Depuis
le 2026-12-25, une trace **raccourcie** part avec sa complète dans un
membre `.full.gpx` voisin — « Rétablir » reste possible après
l'aller-retour — et l'archive est montée dans un fichier temporaire
au-delà de 8 Mo, photos stockées sans compression (des JPEG/PNG ne se
déflatent pas, c'était du CPU perdu aux deux bouts). But :
sauvegarde et transfert entre machines — surcharges de lecture,
d'affichage des photos, de style, de cartons et de vue 3D comprises, à
l'export JSON comme à l'archive.

Les relevés météo déjà gardés partent eux aussi, à l'export JSON comme dans
`parcours.json` de l'archive : clé racine `weather` (pas dans `parcours`),
liste de `{cell, day, payload, final}`, absente quand aucune ligne ne
correspond — jamais de liste vide. Ce sont les relevés publics du temps
qu'il a fait, sans lien avec un déplacement précis. Le serveur ne sait pas
exactement quels points la page échantillonnera (étapes et points des longs
trajets sont choisis côté client) : il retient donc les lignes dont la date
est dans la plage du parcours et dont la case tombe dans la boîte englobante
des positions connues, élargie de 0,2°. Positions connues : étapes reconstruites
de la plage (trouvailles, Labs, DNF, GPS), lieux et bases, étapes déplacées
et points de passage des ajustements, traces GPS et tracés prévus. Sans
aucune position connue, repli volontairement large sur la plage de dates
seule — documenté ici, sur-inclusif plutôt que sous-inclusif : une case en
trop ne coûte que peu de données publiques, une case manquante serait
retéléchargée. Il n'y a pas de plafond de lignes : la plage est déjà bornée
à 92 jours et le volume reste celui du cache local. À l'import, ces relevés
sont un supplément **best-effort** : les entrées malformées sont ignorées
sans invalider le document. Pour être reprise, une entrée doit porter une
clé de case au format du cache, une date ISO, un booléen `final` et un
relevé dont les séries horaires suivent des instants croissants. Seules les
lignes absentes sont insérées : une ligne déjà présente n'est jamais
écrasée, la copie locale étant au moins aussi fraîche, et `final` est gardé.
`fetched_at` n'est pas transporté :
une ligne définitive sert quand même, une provisoire est naturellement
redemandée au service au prochain besoin. L'import JSON n'a pas de rapport
de reprise ; celui de l'archive compte ces lignes dans `weather`. La version
du format reste 1 volontairement : une version ancienne ignore la clé
`weather` comme les autres clés inconnues, une version récente accepte un
export ancien qui ne l'a pas — la compatibilité ne doit pas casser pour un
supplément facultatif.

« Importer un export » reprend aussi l'archive : document, traces, tracés
prévus, appareils et photos partent désormais en **une seule transaction**
(depuis le 2026-12-25 —
avant, une erreur disque au milieu des photos laissait un parcours à
moitié importé ; une telle erreur refuse tout, `import-io`, et les photos
déjà écrites sont retirées). Chaque fichier est relu par le chemin normal
: les GPX sont re-lus et resimplifiés (`save_track` ou `save_planned` ;
la géométrie déjà simplifiée est un point fixe de Douglas-Peucker à la
tolérance près), mais les photos ne sont **plus ré-encodées** — déjà
normalisées dans l'archive, elles sont seulement revérifiées
(`image_library.verify_image`) et copiées à l'octet près : l'aller-retour
ne perd plus une génération JPEG à chaque fois et l'empreinte du contenu
(le nom du fichier) reste stable. Leurs métadonnées sont validées champ
par champ depuis le JSON (l'EXIF, retiré à la première normalisation,
n'est plus dans le fichier) et les clés « place:<id> » recollées sur les
lieux recréés. Un fichier absent ou refusé n'arrête pas les suivants : il
part dans le rapport `skipped` de la réponse, signalé par un toast. JSON comme archive, la réponse d'un import
réussi signale sans bloquer `nameExists` (un autre parcours porte déjà
exactement ce nom) et `orphanedOverrides` (nombre d'ajustements visant un
code GC absent de la base locale — fréquent quand la base de la machine de
destination n'est pas à jour ; les clés `lab:`, `dnf:` et `place:` ne sont
pas comptées). L'import refuse toujours un document dont la version est
plus récente, mais avec le code précis `import-version` plutôt que le
fourre-tout `import-invalid`. Sur un parcours ouvert, « Exporter GPX » du menu « ⋯ » de la
barre des étapes (`#btnParcoursExportGpx`, `parcours_gpx.mjs` côté client — l'itinéraire
reconstruit suffit, rien ne repasse par le serveur) télécharge un fichier
lisible par un GPS : une `<rte>` par journée, les étapes dans l'ordre,
`<time>` = heure d'arrivée prévue convertie en UTC via le décalage du
parcours ; les étapes exclues ou sans position n'y figurent pas. L'ordre
des éléments de chaque `<rtept>` suit le schéma GPX 1.1 (`<time>` avant
`<name>` — avant le 2026-12-25 c'était l'inverse, qu'un validateur strict
refuse ; vérifié contre `gpx.xsd`).

## API (`blueprints/parcours.py`)

Toute erreur annule la transaction : `db.session.rollback()` vit dans
`_store_error` et dans les chemins « refusé » (fichier non pris, itinéraire
invalide), jamais dans les routes.

| Route | Rôle |
|---|---|
| `GET /parcours` | La page (`render_app_page('parcours')`) |
| `GET /api/parcours` | `{parcours, finds: {first, last}, maxDays, home, suggestions, suggestionsTotal}` — `finds` borne le formulaire de création ; le relevé des journées de trouvailles est partagé entre le centre habituel et les suggestions, et mémoïsé (`find_days`) sur l'empreinte du fichier de données : tout commit le rebâtit |
| `GET /api/parcours/suggestions` | Parcours suggérés `{suggestions: [{kind: trip / day, start, end, days, findDays, finds, place}], total}` (lot 7, ci-dessous), hors séjours déjà couverts par des parcours (moitié des journées de trouvailles, ci-dessous) — seul « … et N autres » l'appelle encore (`limit=0`), la liste les reçoit déjà avec `GET /api/parcours` |
| `POST /api/parcours` | Création `{name, date_start, date_end?, include_labs?, include_dnf?, soft_mode?}` ; `date_end` absente = une journée ; `soft_mode` : `walk` (défaut) ou `bike` |
| `GET` / `PATCH` / `DELETE /api/parcours/<id>` | Lecture, patch (clé absente = inchangée), suppression. Le parcours porte aussi ses surcharges `playback`, `photo_display`, `style`, `cards` et `survol3d` (JSON épars — défauts respectifs : préférences globales pour `playback`/`photo_display`/`survol3d`, blocs du thème pour `style`/`cards` ; voir « Préférences globales », « Affichage dans la vidéo » et « Réglages de style propres au parcours »). Un rétrécissement de la plage qui laisserait des lieux datés — fin de plage `endDate` comprise pour une base — ou des ajustements « journée » dehors est refusé (409 `out-of-range`, compteurs `places`/`days`) : confirmation puis renvoi avec `drop_orphans` — les lieux datés sont supprimés, la journée des ajustements effacée |
| `POST /api/parcours/<id>/duplicate` | Copie sélection, ajustements, lieux et tracés prévus (`<nom> (copie)` ; pas les photos ni les traces GPS) |
| `GET /api/parcours/<id>/export` | Document JSON réimportable `{format: mygcflow-parcours, version: 1, parcours, overrides, places}` |
| `GET /api/parcours/<id>/export.zip` | Sauvegarde complète (« Exporter tout ») : le même document enrichi (`photos`, `cameras`, `tracks`, `planned` — clés ignorées de l'import JSON v1, exploitées par la réimportation de l'archive) + photos normalisées, traces reconstruites et tracés prévus en GPX (`parcours_export.py`) |
| `POST /api/parcours/import` | Recrée un parcours depuis un export. Deux formes : document JSON — mêmes validations qu'à la création, tout ou rien ; ou multipart champ `archive` (zip « Exporter tout », `parcours_export.import_zip`) — photos, traces, tracés prévus et appareils repris au mieux (un fichier illisible part dans `skipped` sans invalider les autres), le tout commité en une seule transaction depuis le 2026-12-25 : une erreur disque refuse tout au lieu de laisser un parcours à moitié importé. Réponse 201 `{success, parcours, …}` ; l'archive ajoute `photos`, `tracks`, `planned`, `cameras`, `skipped` (compteurs repris et fichiers non repris `{type, name, reason}`) et les deux formes ajoutent, le cas échéant, `nameExists` et `orphanedOverrides` |
| `GET /api/parcours/<id>/inputs` | Entrées de la reconstruction (ci-dessous) avec `parkings`, plus tout ce que renvoie `/adjustments?tracks=1` : `overrides`, `places`, `photos`, `cameras`, traces (`tracks`) et tracés prévus (`planned`) |
| `GET /api/parcours/<id>/adjustments` | Relecture légère après un geste : `{overrides, places, photos, cameras}` (journées et parkings ne sont pas reconstruits) ; `?tracks=1` ajoute les traces et les tracés prévus avec leurs points |
| `PATCH /api/parcours/<id>/overrides` | `{overrides: [{key, rank?, pinnedTime?, day?, excluded?, legMode?, visitMin?, position?, infoCard?, via?, plannedOff?}]}` : un champ présent remplace (null efface), un absent est gardé ; tout ou rien ; une étape sans plus d'ajustement perd sa ligne. `position` : `{lat, lon}` (étape déplacée sur la carte) ; `infoCard` : état de la fiche de l'étape (voir « Fiche des caches ») ; `legMode`, `via` (points de passage) et `plannedOff` (détaché du tracé prévu) se posent sur la clé d'un trajet, `leg:<départ>><arrivée>` (voir « Mode d'un trajet », « Points de passage », « Tracés prévus ») — `legMode` posé sur une clé d'étape, c'est l'ancien format ; sur `night:<date d'arrivée>`, `legMode` seul (ni `straight` ni autre champ) : le trajet entre deux journées. Renvoie `{overrides}` |
| `DELETE /api/parcours/<id>/overrides` | Annule tous les ajustements (les lieux restent). Renvoie `{overrides}` |
| `POST /api/parcours/<id>/places` | Lieu `{kind: place, name, lat, lon, date, time?, category?, icon?}`, base `{kind: base, name, lat, lon, date?, endDate?, role?, category?, icon?}` (base sans date : toutes les journées ; `endDate` : dernière journée incluse d'une base datée — dans la plage du parcours, jamais avant `date`, refusée sans `date`, égale à `date` normalisée à null ; `role` : `both`/`start`/`end` ; `category` : `other`/`parking`/`station`/`port`/`airport`/`meal`/`viewpoint`/`lodging`/`supply`/`custom`, `icon` : classe `ti-…` seulement pour `custom`) ou géocache ajoutée à la main `{kind: cache, name?, code?, cacheType?, lat, lon, date, time?}` (nom ou code exigé, `code` normalisé en majuscules, `GC` + 1 à 8 lettres/chiffres ; `cacheType` 50 caractères au plus, `Traditional Cache` par défaut ; catégorie et icône forcées à `other`/null). Toutes les formes servent `code`, `cacheType` et `endDate` — les deux premiers null hors géocache, le dernier null hors base. Un lieu de catégorie `parking` accepte en outre `loop` (`{keys, back, mode}`, boucle explicite — voir « Boucle explicite d'un parking » ; forcée à null ailleurs) |
| `GET /api/parcours/cache-lookup?code=GC…` | Ce que la base locale sait d'un code (My Finds, fiche lue par le favori) : `{cache: {code, known, name, type, lat, lon, foundOn}}` — position par `log_store.cache_position`, `foundOn` jour de trouvaille du My Finds. Pré-remplit l'ajout d'une géocache |
| `PATCH` / `DELETE /api/parcours/<id>/places/<pid>` | Modification (patch), suppression |
| `POST /api/parcours/<id>/photos` | Envoi d'une photo (multipart, champ `photo`, 50 Mo au plus) ; la même photo deux fois n'est gardée qu'une fois, la seconde réponse porte `duplicate: true` |
| `GET /api/parcours/<id>/photos/<ph>/file` / `thumb` | Photo normalisée / vignette 320 px (cache long, nom = empreinte). La page ajoute `?v=<empreinte>` à l'adresse : SQLite réattribue l'id d'une photo supprimée, et sans version le navigateur ressortait l'ancienne image, servie en `immutable` |
| `PATCH` / `DELETE /api/parcours/<id>/photos/<ph>` | Rattachement manuel `{stopKey}` (null : automatique), affichage `{hidden, favorite, caption, aspect, focusX, focusY, zoom}` (lot 8 ; tout ou rien) ; suppression (fichiers compris) |
| `PATCH /api/parcours/<id>/photos` | Sélection de l'onglet Photos : `{ids, changes}`, mêmes champs que ci-dessus, appliqués à toutes ou à aucune (un id inconnu ou en double refuse tout) → `{photos, cameras}` |
| `POST /api/parcours/<id>/photos/delete` | Suppression d'une sélection `{ids}`, tout ou rien, fichiers après le commit → `{photos, cameras}` |
| `PUT /api/parcours/<id>/photos/order` | Ordre des photos d'une étape `{stopKey, ids, link?}` : rangs 0..n-1 dans l'ordre de `ids` (`sort_stop`, `sort_index`, migration v33) ; une photo qui portait un rang pour cette étape sans figurer dans `ids` le perd ; `link` (⊂ `ids`) : rattachées à la main à `stopKey` dans la même écriture. Tout ou rien → `{photos, cameras}` |
| `PUT /api/parcours/<id>/cameras` | Décalage d'horloge d'un appareil `{camera, offsetMinutes}` (null : l'oublie ; ±2 jours au plus) |
| `POST /api/parcours/<id>/tracks` | Envoi d'un GPX (multipart, champ `track`, 30 Mo au plus), simplifié à l'import. Avec des points horodatés : une trace GPS (`kind: track`, `track`) ; sans aucun point horodaté : un tracé prévu (`kind: planned`, `planned`, voir « Tracés prévus »). Un contenu identique n'est gardé qu'une fois, la seconde réponse porte `duplicate: true` |
| `DELETE /api/parcours/<id>/tracks/<tid>` | Suppression d'une trace |
| `POST /api/parcours/<id>/tracks/<tid>/cut` | Raccourcir une trace `{start, end, mode}` (secondes UTC ; `mode` : `keep` garde l'intervalle, `remove` le retire — au milieu, la trace est coupée en deux segments), ou `{ops: [{start, end, mode}, …]}` (1 à 8 coupes appliquées dans l'ordre, en une écriture : couper une journée sans toucher aux autres). Bornes interpolées, sauf dans un trou d'enregistrement (`CUT_GAP_S` 30 min ET `CUT_GAP_M` 50 m entre deux points : la coupe se fait au bord du trou) ; la trace complète est gardée à la première coupe (`original_segments`, migration v39). Refus `track-cut-invalid` (intervalle vide ou à l'envers, mode inconnu), `track-cut-empty` (il ne resterait rien) → `{track}` (avec `trimmed`, `fullStart`, `fullEnd`) |
| `POST /api/parcours/<id>/tracks/<tid>/restore` | Rétablir la trace complète telle qu'importée (toutes les coupes annulées) → `{track}` |
| `DELETE /api/parcours/<id>/planned/<pid>` | Suppression d'un tracé prévu ; le dernier emporte les détachements `plannedOff` devenus sans objet |
| `PATCH /api/parcours/<id>` `{utc_offset_minutes}` | Heure locale des traces (minutes, −12 h à +14 h ; null : automatique) |
| `POST /api/parcours/routes` | Itinéraires d'une suite de trajets `{profile: foot / bike / car, waypoints, force?}` (le profil `hike` des sentiers est déduit côté serveur du réglage `foot_profile`) → `{legs, provider, requested, error, message, truncated}` (`truncated` : budget d'appels atteint, des trajets restent à trancher — recalculés au besoin suivant) ; 409 `routing-disabled` si les itinéraires ne sont pas activés. Forme groupée `{batch: [{profile, waypoints}, …]}` → `{provider, results}` parallèle à `batch` : relecture du cache seule, jamais de calcul (un trajet inconnu reste `None`) — validation de tout le lot avant la première lecture, sinon 400 `routing-invalid` ; la page l'utilise à l'ouverture d'un parcours |
| `GET` / `DELETE /api/parcours/routes/cache` | Contenu du cache des itinéraires (`cache_stats`) / « Vider le cache » (tous fournisseurs, tous parcours ; `removed`) |
| `GET` / `POST` / `DELETE /api/parcours/<id>/collect` | État, pose et retrait de la demande de collecte du favori (voir « Compléter depuis geocaching.com ») |
| `GET /api/parcours/<id>/labs` | Étapes Lab des dates du parcours `{include_labs, date_start, date_end, ready, unresolved, fetchable, revision, active_task, collection_in_progress, bookmarklet, request, otherRequest}` (voir « Adventure Lab des dates du parcours ») |
| `POST` / `DELETE /api/parcours/<id>/labs/collect` | Pose `{fetch_coords?}` (défaut `true`) et retrait de la demande de collecte du favori « Lab Caches » limitée aux dates du parcours → même état que le `GET` |
| `GET /api/parcours/gps` | GPS Garmin branchés `{devices: [{id, name, root, size, modified}], count, first, last}` (journal présent ; `count`… : visites gardées) — voir « Visites du GPS » |
| `POST /api/parcours/gps/import` | Import du journal d'un GPS `{device}` (un `id` rendu par la route précédente, jamais un chemin libre) ou d'un fichier (multipart, champ `visits`). Journal lu et vérifié tout de suite (refus immédiat), puis tâche de fond : 202 `{task_id, visits, finds, dnf, device}` ; résultat sur `/tasks/<id>` : `{report: {visits, added, finds, dnf, located, unlocated, stopped, first, last, device}, count, first, last}`. 409 `gps-busy` si une lecture tourne déjà |
| `GET /api/parcours/<id>/gps-tracks` | Traces des GPS branchés qui touchent les journées du parcours `{devices, tracks: [{id, file, folder, start, end, fileStart, fileEnd, status}]}` — voir « Traces du GPS » |
| `POST /api/parcours/<id>/gps-tracks` | Ajoute les traces `{ids}` (identifiants de la route précédente) recadrées sur le parcours, en tâche de fond : 202 `{task_id}`, bilan `{added, replaced, duplicates, skipped: [{file, reason}], stopped}` sur `/tasks/<id>` ; 400 `gps-tracks-invalid` sans id, 409 `gps-busy` |
| `DELETE /api/parcours/gps/visits` | Oublie toutes les visites gardées (tous parcours) → `{removed, count, …}` |
| `POST /api/parcours/<id>/weather` | Météo passée d'étapes `{points: [{lat, lon, date}]}` → `{keys, cells, altitudes, error, message}` ; 409 `weather-disabled` tant que la météo du parcours n'est pas activée, 400 `weather-invalid` (voir « Météo ») |
| `GET` / `DELETE /api/parcours/weather/cache` | Contenu du cache météo (`cache_stats` : `count`, `final`, `provisional`, `bytes`) / « Vider le cache » (tous parcours ; `removed`) |
| `POST /api/parcours/<id>/log-photos` | Téléchargement des photos des logs, en tâche de fond (202 `{task_id, …}`, 409 si une récupération tourne déjà ; voir « Compléter depuis geocaching.com ») |

Erreurs : `{success: false, error, message}` avec les codes `not-found`,
`name-empty`, `name-too-long`, `date-invalid`, `range-reversed`,
`range-too-long`, `time-invalid` (« HH:MM » attendu), `day-out-of-range`,
`soft-mode-invalid`, `override-invalid`, `place-invalid`,
`place-not-found`, `cache-code-invalid`, `cache-name-empty`,
`photo-not-found`, `photo-invalid`, `photos-full` (300 photos par
parcours), `camera-invalid`, `photo-refused` (fichier refusé : `reason`
comme l'onglet Images), `track-refused` (`reason` : `too_large`,
`not_gpx`, `waypoints` — fichier de géocaches —, `empty` — ni trace ni
route), `tracks-full` (50 traces par parcours), `track-not-found`,
`planned-full` (50 tracés prévus par parcours), `planned-not-found`,
`utc-offset-invalid`, `import-invalid`, `import-version` (export écrit par
une version plus récente), `out-of-range` (409), `routing-disabled` (409),
`routing-invalid`, `gps-not-found` (404 : GPS débranché ou inconnu),
`gps-refused` (`reason` : `too_large`, `not_visits`), `gps-unreadable` (500),
`gps-busy` (409 : une lecture du GPS tourne déjà).

## Entrées (`parcours_dataset.py`)

Un jour par date de la plage, **même vide** (un jour sans cache compte dans
un voyage), chacun avec ses étapes :

| `kind` | Source | Clé | Indices |
|---|---|---|---|
| `find` | `geocache` (My Finds) | code GC | `logId` : plus petit identifiant de log de trouvaille du même jour (`log_event`, compte du joueur) |
| `lab` | `lab_discovery` résolue et datée | `lab:<uuid d'étape>` (sinon `local_uid`) | `localTime` : heure locale réelle (`lab_geojson.found_local_time`) |
| `dnf` | `log_event` (DNF du joueur) | `dnf:<log_id>` | `logId` — un DNF par cache et par jour, le premier essai (plus petit `log_id`), comme la trouvaille : deux logs le même jour ne font pas deux étapes au même endroit |

- **Position** d'une trouvaille ou d'un DNF : `log_store.cache_position`
  (fiche `cache_ref` et ligne `geocache`), dans l'ordre : position saisie
  dans « Caches sans position », coordonnées corrigées lues par le favori,
  My Finds (qui porte déjà les corrigées du site au jour de l'export),
  coordonnées publiées de la fiche. `posSource` vaut `corrected` ou
  `manual` dans les deux premiers cas (`null` sinon) ; la liste des étapes
  l'affiche (« coordonnées corrigées », « position saisie ») et le porte
  en `data-pos-source`.
- **PF et chiffres de la fiche** (lot 13) : `favorite` (vrai quand un log
  de trouvaille du joueur ce jour-là porte un point favori,
  `log_event.favorite`), `favoritePoints` et `foundCount` (points favoris
  reçus et nombre de trouvailles de la fiche `cache_ref`), `factsAt` (jour de
  l'export qui les porte : `source_exported_at`, sinon `updated_at`).
  Valeurs **du jour de la collecte**, jamais de celui du passage : la bulle
  de l'étape les date (« 87 PF reçus · 1 505 trouvailles au 21 nov. 2026 »), la
  liste dit « PF donné ».
- **Propriétaire** (`owner`, fiche des caches) : le « placée par » du My
  Finds (`geocache.placed_by`, le nom que montre geocaching.com), sinon le
  propriétaire lu par le favori (`cache_ref.owner_name`), sinon le compte
  propriétaire du GPX (`geocache.owner`) ; `null` pour une étape Lab.
- **Parkings** (lot 14) : `parkings` à côté de `days`, `[{code, name, lat,
  lon}]` — waypoints « parking » des caches du parcours (`cache_waypoint`,
  lus sur leur fiche par le favori). Proposés par la page, jamais posés
  d'office (§ Compléter depuis geocaching.com).
- `logId` croît avec l'ordre de **saisie** des logs, pas forcément avec
  l'ordre de passage. `logsAvailable` est faux sans logs importés ou sans
  compte identifié.
- Un DNF est écarté quand la même cache est trouvée le même jour : la
  trouvaille représente déjà le passage.
- L'heure des trouvailles (`time_find`) n'est **jamais** servie : elle est
  factice dans les GPX (19:00 / 20:00 UTC).
- **Visites du GPS** (section du même nom) : `gpsTime` (instant UTC du log
  sur le GPS) sur les trouvailles et DNF visités ce jour-là ; étapes
  `gps: true` pour les caches que seul le GPS connaît ; `counts.gps`,
  `counts.gps_times`, `gpsUnplaced` (caches du GPS sans position) et
  `gpsVisits` (`{count, first, last}` des visites gardées) à côté de
  `days`.
- Une étape sans position est comptée dans `counts.missing_position`, jamais
  placée.

## Client

| Fichier | Rôle |
|---|---|
| `static/js/parcours_reconstruct.mjs` | Pur : ordre de passage, heures, confiance (ci-dessous). Tests : `tests/js/parcours_reconstruct.test.mjs` |
| `static/js/parcours_timeline.mjs` | Pur : temps écran (quanta), position du géocacheur, heure et distance affichées, nuit, cartons de jour, mode de la tête. Tests : `tests/js/parcours_timeline.test.mjs` |
| `static/js/parcours_camera.mjs` | Pur : pose de la caméra de la lecture (lot 7). Tests : `tests/js/parcours_camera.test.mjs` |
| `static/js/parcours_model.mjs` | Pur : utilitaires (étapes du parcours, emprise, jours d'une plage). Tests : `tests/js/parcours_model.test.mjs` |
| `static/js/parcours_style.mjs` | Pur : apparence des étapes et du trait (normalisation, numéros, contraste). Copie de `parcours_style.py`. Tests : `tests/js/parcours_style.test.mjs`, `tests/test_parcours_style.py` |
| `static/js/parcours_stack.mjs` | Pur : étapes empilées (piles, libellé, éventail). Tests : `tests/js/parcours_stack.test.mjs` |
| `static/js/parcours_labels.mjs` | Libellés et formatage de la page (dates, distances, icônes, diagnostics) — pur, `parcours_data.js` lui passe l'état courant. `parcours_gpx.mjs` : export GPX (ci-dessus) |
| `static/js/parcours_tbar.mjs` | Barre de chronologie : série, repères (nuits, jours, DNF, photos), textes et sauts de journée pour `timeline_bar.js`, survol (`hoverAt` : halo de l'étape visée sur le plan). Fabrique `createParcoursTimelineBar` — l'état du parcours ouvert arrive par `getState()` |
| `static/js/parcours_stops_panel.mjs` | Liste des étapes par journée : pliage, recherche (nom, code GC, accents ignorés ; journées dépliées et réordonnancement masqués en vue filtrée), filtre « à vérifier » (`CONFIDENCE_GEO`, combiné à la recherche), réordonnancement (flèches, glisser-déposer), panneau d'ajustement, lignes de trajet (mode, état du calcul d'itinéraire, points de passage, tracé prévu ; « Masquer les trajets courts », option globale en localStorage — voir « Mode d'un trajet »), sélection multiple et barre d'actions groupées (`renderBulk`), parkings suggérés. Fabrique `createStopsPanel` — `editKey`/`collapsedDays`/`dragged`/`filterText`/`filterReview`/`selectedKeys` y sont internes. Les journées portent `content-visibility: auto` : seules celles à l'écran sont rendues. À partir de 100 lignes d'étapes rendues dans une journée (exclues comprises), `renderDay` ajoute `parcours-day--large` et le saut descend aux lignes `.parcours-stop` / `.parcours-leg` (têtes de boucle, lignes portant le compteur de dépôt groupé et trajets ouverts exclus) ; la classe est recalculée à chaque reconstruction. Les bascules purement locales (panneau d'une étape ou d'un trajet, repli d'une boucle) ajustent les lignes existantes sans reconstruire la liste. L'en-tête de chaque journée reste collé en haut de la zone de défilement pendant le défilement de sa journée (sticky dans la section, ui_improvements.css), en mode large tout défile dans `#tabsPanel`, dont `#panelToolbar` (barre d'onglets sticky, z-index 1020) occupe le haut : la barre de sélection colle sous la toolbar et l'en-tête sous les deux, décalés des hauteurs mesurées — `--parcours-toolbar-h` (la toolbar passe à deux lignes quand le panneau est étroit : elle se mesure, ne se devine pas) et `--parcours-bulk-h` (barre masquée → 0), écrites sur `#parcoursAreaStops` par un ResizeObserver (`bindStickyOffsets`) ; en panneau étroit la liste défile en interne, toolbar et barre hors de cette zone, et l'en-tête colle sans décalage |
| `static/js/parcours_place_form.mjs` | Pose et déplacement d'un lieu au clic carte + formulaire (journée, type, rôle, catégorie, icône ; code GC et type de cache d'une géocache ajoutée à la main, coordonnées saisies ou pointées, recherche du code dans la base locale). Fabrique `createPlaceForm` — `picking`/`placeDraft`/écouteur de clic y sont internes. `MANUAL_CACHE_TYPES` : types proposés (ceux de `RECONSTRUCT_DEFAULTS.visitMin` hors Lab) |
| `static/js/coords_parse.mjs` | Coordonnées saisies → `{lat, lon}` : décimal (virgule décimale admise), format geocaching.com `N 48° 51.502 E 002° 17.669`, DMS. Pur, testé sous Node |
| `static/js/parcours_adjust.mjs` | Moteur des ajustements : file d'écritures PATCH (fusion locale, ordre des gestes), historique Annuler/Rétablir (y compris lieux recréés : `remapPlaceId`), gestes rang/journée, CRUD des lieux. Écritures en `keepalive` et renvoi de secours de celles encore en file à la fermeture de la page (`closingWrites` sur `pagehide`, dans `parcours_data.js` — une écriture déjà reçue s'applique sans effet). Fabrique `createParcoursAdjust` — `undoStack`/`redoStack`/`overridesQueued`/`pendingWrites` y sont internes |
| `static/js/parcours_style_ui.mjs` | Panneau « Style du parcours » : contrôles ↔ objet `parcours_style` normalisé (rendu, numéros, palette des journées, lecture, mise en avant, trait). Fabrique `createParcoursStyleUI` — écriture injectée (surcharges du parcours ouvert, thème sinon) |
| `static/js/parcours_emphasis_preview.mjs` | Aperçu animé de la mise en avant d'une catégorie (PF donnés, DNF) dans Style › Points : canevas 2D, mêmes fonctions pures que la carte |
| `static/js/parcours_paints.mjs` | Peintures des étapes du plan et de la lecture : pastilles numérotées, lieux/bases, piles et éventails, halo, mise en avant des PF et des DNF (symbole, halo, agrandissement), lignes de journées, points du thème. Fabrique `createParcoursPaints` — mémoïsé par objet de réglages ; l'état de la pile (`fan`) est injecté, il vit dans `parcours_plan.mjs` |
| `static/js/parcours_tracks_panel.mjs` | Panneau « Traces GPS » : traces et tracés prévus (diagnostic des traces qui ne calent rien, tracés qui ne guident aucun trajet), réglage du décalage UTC, envoi, éditeur de coupe (« Raccourcir », « Rétablir la trace complète ») et suppression confirmée par une modale. Fabrique `createTracksPanel` — état par `getState()`, opérations du parcours injectées |
| `static/js/parcours_track_trim.mjs` | Pur : géométrie de l'éditeur de coupe — étendue d'une trace (`trackTimeSpan`), partie choisie aux bornes interpolées comme au serveur (`clipSegments`), instant visé par un clic (`nearestTime`), borne déplacée (`moveNearestHandle`), journées du parcours touchées par la trace (`trimDays`, `parcoursWindow`) et coupes de « Garder cette partie » d'une journée (`keepOps`). Tests : `tests/js/parcours_track_trim.test.mjs` |
| `static/js/parcours_planned.mjs` | Pur : rattachement des tracés prévus aux trajets (`matchPlanned`) et leurs effets sur l'horaire (`plannedEffects`). Tests : `tests/js/parcours_planned.test.mjs` |
| `static/js/parcours_via.mjs` | Pur : plafond des points de passage (`MAX_VIA_POINTS`) et prolongation d'un tracé à la main (`appendDrawnVia`). Tests : `tests/js/parcours_via.test.mjs` |
| `static/js/parcours_leg_split.mjs` | Pur : répartition des retouches d'un trajet brisé par un réordonnancement (`redistributeBrokenLegs`). Tests : `tests/js/parcours_leg_split.test.mjs` |
| `static/js/parcours_photos_panel.mjs` | Panneau « Photos » : grille, lieux proposés, détail (rattachement, légende, cadrage), réglages d'affichage. Fabrique `createPhotosPanel` — `photoDetailId`/`photosDirty` y sont internes |
| `static/js/parcours_upload.mjs` | Envois mutualisés photos/traces (`createParcoursUploads` : concurrence bornée, « Arrêter », cible figée au départ) et glisser-déposer de fichiers sur la page (`bindParcoursFileDrop`) |
| `static/js/parcours_play.mjs` | Dessin de la lecture : couches `parcours-trail`/`parcours-head` (postrender), trait parcouru et trajet en cours, géocacheur, étapes atteintes, nuit, cartons, crédits des itinéraires, cartes postales des photos (chargement vignette/pleine taille, `photosReady`, `previewPhoto`). Fabrique `createParcoursPlayDraw` — couches et caches d'images y sont internes, état par `getState()`, peintures partagées via `paints` |
| `static/js/parcours_list.mjs` | Liste des parcours (ouvrir, modifier, dupliquer, exporter, supprimer), formulaire de création/modification (import JSON, plages rétrécies avec `drop_orphans`), parcours suggérés, export GPX. Fabrique `createParcoursList` — édition en cours et suggestions y sont internes |
| `static/js/parcours_routing_ui.mjs` | Carte « Itinéraires » : réglages (activation, fournisseur, clé ORS), calcul des routes en chaîne, cache de page, progression et « Réessayer »/« Arrêter »/« Recalculer ». Fabrique `createParcoursRouting` — `routeCache`/`routeSeq`/`routeState`/`routeRunsNow`/`routeEffectsNow` y sont internes, `computeRuns` sert la reconstruction |
| `static/js/parcours_camera_ui.mjs` | Caméra de la lecture : suivi du géocacheur (pose pré-rendu de `parcours_camera.mjs`), vue sauvegardée/restituée, suspension quand l'utilisateur reprend la main, tuiles préchargées. Fabrique `createParcoursCamera` |
| `static/js/parcours_playback_ui.mjs` | Réglages de lecture répartis selon leur famille — section « Lecture » et caméra 2D (onglet Animation & vidéo), géocacheur et pointillés (Style › Trajet), titre (Style › Titres) : rythme, heures, caméra, tête, cartons, nuit — persiste `parcours_playback` et redessine ou reporte la chronologie. Fabrique `createParcoursPlaybackUI` |
| `parcours_cards.py`, `static/js/parcours_cards.mjs` | Bloc du thème `points.parcours_cards` (« Cartons ») : défauts, choix, bornes (Python = source de vérité, table comparée via `tests/fixtures/parcours/parcours_cards.json`), lignes de chaque carton (`cardLines`), apparence effective (`cardAppearance`). Tests : `tests/test_parcours_cards.py`, `tests/js/parcours_cards.test.mjs` |
| `static/js/parcours_cards_draw.mjs` | Dessin du bloc texte d'un carton (`cardLayout`, `drawCardBox`) : lecture, vidéo et vignettes de l'onglet — sans DOM |
| `static/js/parcours_cards_ui.mjs` | Sous-onglet Style › Cartons (`menu_cards_parcours.html`) : contrôles, aperçu 16:9 du carton choisi avec les vrais textes du parcours ouvert, vignettes des designs, « Voir sur la carte ». Fabrique `createParcoursCardsUI` |
| `parcours_weather.py`, `static/js/parcours_weather.mjs` | Météo passée : service, cache et réglages côté serveur ; temps à une étape, résumé d'une journée, piste de la pastille côté page (pur). Tests : `tests/test_parcours_weather.py`, `tests/js/parcours_weather.test.mjs`, e2e `parcours-weather.spec.mjs` |
| `static/js/parcours_sky_draw.mjs` | Icône de ciel et texte d'une température (« −3° »), communs à la pastille et à la fiche des caches — sans DOM |
| `static/js/parcours_weather_draw.mjs` | Pastille et parapluie, dessinés au canevas — sans DOM |
| `static/js/parcours_ambience.mjs`, `static/js/parcours_ambience_draw.mjs` | Ambiance météo : soleil, lumière et temps à peindre (pur) ; dessin de la lumière, des nuages, de la brume, de la pluie, de la neige et des éclairs. Tests : `tests/js/parcours_ambience.test.mjs` |
| `static/js/parcours_weather_ui.mjs` | Section Données › Météo : activation, demandes, corrections, textes. Fabrique `createParcoursWeather` |
| `static/js/parcours_plan.mjs` | Plan du parcours au repos : couche `parcours` (z 1060, étapes reliées par journée le long des chemins connus, traces GPS et tracés prévus, point provisoire de la pose), piles et éventail, lien liste/barre ↔ carte (halo, lignes surlignées — le survol de la piste de chronologie entoure aussi l'étape visée), déplacement armé des repères (lieu, base, étape → ajustement), points de passage (insertion en glissant un tracé, déplacement, bulle) et tracé à la main d'un trajet (`startLegDraw`), photo ouverte (`setPhotoFocus`) et choix d'une étape d'un clic (`pickStop`), bulle d'actions au clic, menu « Poser un lieu / une base » au clic droit, cadrage sur l'emprise. Fabrique `createParcoursPlan` — couche, piles, éventail, survol et glisser y sont internes |
| `static/js/parcours_plan_features.mjs` | Features des traces GPS et tracés prévus du plan, mémoïsées en WeakMap sur l'objet trace/tracé (jamais muté en place : une relecture le remplace) — leur géométrie reprojetée n'est pas refaite à chaque geste. Pur, testé sous Node |
| `static/js/parcours_data.js` | Module de page : liste, création, suppression, étapes, plan, actions depuis la carte, moteur de lecture |
| `templates/menu_data_parcours.html` | Onglet Données |

Dans l'onglet Données, chaque étape porte son heure d'arrivée (exacte pour
une ancre, « ≈ » sinon ; une épingle discrète `.parcours-stop-pin` suit
une heure épinglée). Chaque journée ouvre sur sa ligne de bilan
(`.parcours-day-diagnostic`, `dayDiagnosticParts` de parcours_labels.mjs) :
« 09:00 → 18:32 (9 h 32) · 12,4 km · 🚶 4,2 · 🚗 8,2 · ordre de saisie des
logs retenu · n heures sûres ». Le début est l'arrivée de la première
étape, la fin le départ de la dernière (arrivée + visite — un retour au
parking ou à la base a une visite nulle : la fin est l'heure du retour) ;
la durée, entre parenthèses au format des lignes de trajet (« n min » sous
l'heure, « X h YY » au-delà), est masquée quand elle est nulle, négative
ou incalculable. Pas de « ≈ » sur cette synthèse : les estimations restent
lisibles sur les étapes, journée dépliée. Après la distance totale, la
répartition par mode — pictogrammes des lignes de trajet, libellé du mode
en title/aria-label, km sans « km » répété, du plus grand au plus petit —
ne figure que lorsqu'au moins deux modes dépassent chacun 0,05 km
(`dayModeKm` ; `straight` compte comme les autres). Suivent le verdict sur
l'ordre des logs, les heures sûres, « horaire comprimé » et le recul de
l'heure. La ligne vit hors du corps repliable de la journée : repliée,
c'est la seule information qui reste visible. La provenance de l'heure
(« ordre des logs », « géographie »…)
n'est plus dans le détail des lignes ni dans les bulles de la carte —
jargon redondant avec le « ≈ » : elle s'explique dans le panneau
d'ajustement, ligne « Heure » (`.parcours-edit-reason`, étapes non ancrées
seulement), là où l'heure s'épingle. L'en-tête de journée
(« Samedi 12 juillet 2025 », majuscule au premier mot seulement, compte
d'étapes au singulier comme au pluriel — en vue normale, les étapes
comptées, celles qui portent un numéro : ni lieux, ni bases, ni retours
au parking, comme le résumé du parcours ; en vue filtrée, les lignes
affichées, lieux et bases compris, comme le résumé filtré « k étapes
sur n » dont la somme des compteurs de journée égale le « k ») est plus
grand que les étapes et
souligné. Les actions d'une ligne (lire depuis ici, monter, descendre,
poignée) vivent dans un conteneur `.parcours-stop-actions` superposé au
bout de la ligne, hors du flux : le texte prend toute la largeur au repos.
Elles apparaissent, sur fond opaque, au survol, au focus clavier, au survol
du point sur la carte (`is-map-hover`) et pendant l'ajustement
(`is-editing`) ; cachées, elles ne reçoivent pas les clics
(`pointer-events`).

Disposition de l'onglet (grille `.parcours-data-grid`, trois zones) :
« Mes parcours », « Étapes », « Enrichir le parcours ». Large : étapes à
droite, enrichissements sous la liste. Étroit — fenêtre < 992 px ou
panneau latéral, où le viewport reste large — : une colonne et deux vues,
« Étapes » (par défaut) ou « Enrichir », choisies par la barre
`#parcoursDataNav` (attribut `data-view` de la grille,
`parcours_data_view.mjs`) : une seule zone affichée à la fois — empilées,
les sections d'enrichissement repoussaient les étapes sous la ligne de
flottaison. La barre est masquée en large et sans parcours ouvert. La liste
des étapes a une hauteur bornée (52vh) et défile en interne (barre d'outils
et titre restent au-dessus). Tout chemin qui mène à une section
d'enrichissement passe par `revealSection` (offre de traces du GPS, dépôt de
traces, bandeau « Compléter depuis geocaching.com ») ; tout chemin qui mène
à une étape (panneau d'ajustement, clic sur la carte) rouvre la vue
« Étapes ».

« Mes parcours » : un parcours ouvert, la liste se replie sur sa seule
ligne (classe `is-collapsed`, un sélecteur) ; « N parcours »
(`#btnParcoursSwitch`) ou un clic sur cette ligne la déplie, ouvrir un
autre parcours la replie, dupliquer ou importer la déplie (le nouveau
parcours doit se voir). Rien à replier avec un seul parcours. Le formulaire
de création (suggestions et import compris) est replié derrière « Nouveau
parcours » dès qu'un parcours existe ; il s'ouvre d'office sans parcours et
en modification (crayon), « Fermer » le replie. « Enrichir le parcours »
regroupe Traces GPS, GPS Garmin, Itinéraires et Compléter depuis
geocaching.com en `<details>` repliés (`data-enrich-key` : `tracks`, `gps`,
`routing`, `collect`), avec un état lisible dans l'en-tête ; l'ouverture
est retenue par le navigateur (`localStorage` `parcours.enrichOpen`). Un
envoi de traces ouvre leur section, une demande de collecte ou un export
reçu celle de geocaching.com.

Le cadrage automatique sur l'emprise du parcours (`fitParcours`,
parcours_plan.mjs) est refait quand la carte change de taille
(disposition, séparateur, fenêtre) tant que la vue n'a pas bougé depuis et
qu'aucune lecture ne tourne — une vue déplacée par l'utilisateur n'est
jamais recadrée. Un clic sur une étape de la carte referme le panneau
d'ajustement d'une autre étape (`closeDetailsExcept`). Dans la liste des
parcours, les comptes s'écrivent en clair et s'accordent (« 1 ajustement »,
« 5 étapes »).

**État vide de la carte** (`#emptyState` d'app.html, affiché tant que le
parcours ouvert n'a aucune étape comptée) :
- sans parcours : bouton « Créer un parcours » (onglet Données, curseur
  dans le nom) et les puces des parcours suggérés (`#parcoursEmptySuggestions`,
  mêmes puces que le formulaire, rendues en deux exemplaires par
  `fillSuggestionList`) — un clic bascule sur l'onglet Données et remplit
  le formulaire ;
- parcours ouvert sans trouvaille (`syncParcoursEmptyCard`,
  parcours_data.js) : le texte le dit et en donne la raison d'après
  l'étendue des trouvailles importées — plage après la dernière (« réimportez
  votre fichier My Finds… »), avant la première, ou entre deux — et le
  bouton devient « Changer les dates » (`#btnParcoursEmptyEdit`, formulaire
  en modification). « Créez un parcours » laissait croire que la création
  avait échoué.

Le formulaire de création avertit de même, sans bloquer, quand la plage
saisie tombe hors des trouvailles importées (« Aucune trouvaille importée
à ces dates : la dernière date du… ») : Labs et DNF peuvent déborder de
cette étendue.

**Plan au repos** : couche vectorielle propre (`parcoursLayer`, zIndex 1060,
au-dessus des points WebGL pour garder les numéros lisibles), points
numérotés colorés par nature (trouvaille, Lab, DNF) et une ligne par jour
(la nuit n'est pas un trajet). Masqué pendant la lecture. Rien n'entre dans
`pointsByDate`. Le dernier parcours ouvert est retenu
(`localStorage['parcours.lastId']`) et cadré (zoom 16 au plus).

**Apparence des étapes et du trait** (bloc du thème `points.parcours_style`,
`parcours_style.py` / `parcours_style.mjs`, depuis le 2026-11-19) :

Réglages de style propres au parcours (ergonomie 3D, lot 4) : avec un
parcours ouvert, chaque modification de ces réglages — et de ceux des
cartons (`points.parcours_cards`) — s'enregistre dans les surcharges éparses
`style` / `cards` du parcours, posées sur le bloc du thème qui sert de
défaut. Seules les clés que le geste a changées sont touchées ; une clé
revenue exactement au défaut du thème est retirée des surcharges — le
parcours suit à nouveau le thème, et un changement de thème s'applique à
toutes les clés non personnalisées. Sans parcours ouvert, l'écriture va
dans le thème comme avant (marque « modifications en attente », sauvegarde
explicite). Copie, export et import du parcours portent les surcharges.
Les fiches (`points.parcours_info`) restent au seul thème.

| Clé | Valeurs (défaut en premier) | Où |
|---|---|---|
| `render` | `stops` (pastilles numérotées), `theme` (points du thème : icônes ou vectoriel selon `point.mode`) | Style › Points, carte « Étapes du parcours » |
| `numbers` | `trip` (rang sur tout le parcours), `day` (rang dans la journée), `none` | Style › Points, carte « Étapes du parcours » |
| `size` | rayon des pastilles, 7-18 px : 11 | idem |
| `color_by` | `kind` (par nature : `colors`), `day` (par journée : `day_palette`), `type` (par type de cache : couleurs Geocaching, `defaultGcColors`) | idem |
| `colors` | `find` #0072c6, `lab` #f59f00, `dnf` #868e96, `place` #ae3ec9, `base` #343a40 | idem |
| `plan_line` | `dashed`, `solid`, `none` | Style › Trajet (sous-onglet propre à la page) |
| `trail_color`, `trail_width`, `trail_opacity` | #00b8d4, 1-12 px : 3, 10-100 % : 100 | idem |
| `trail_color_by` | `single` (`trail_color`), `day` (trait, ligne du plan et géocacheur aux couleurs des journées), `mode` (aux couleurs des modes de transport : `mode_colors`), `temperature` (à la couleur de la température relevée, voir « Météo » ; `trail_color` la nuit et sans relevé) — remplace le booléen `trail_by_day` (2026-12-04), encore lu dans un thème qui n'a pas la clé (vrai → `day`) | idem |
| `temperature_legend` | `true` : en `temperature`, légende de l'échelle et curseur de la température courante pendant la lecture | idem (montrée en `temperature`) |
| `mode_colors` | `walk` #2f9e44, `bike` #e8590c, `car` #1971c2, `train` #c2255c, `ferry` #0c8599, `plane` #6741d9 | idem (montrées en `mode`) |
| `play_current` | `true` : l'étape en cours entourée d'un anneau qui pulse | Style › Points, rubrique « Pendant la lecture » |
| `play_past` | `normal`, `dim` (étapes quittées atténuées), `dim_days` (celles des journées précédentes) | idem — rendu « pastilles » |
| `play_preview` | `false` ; vrai : aperçu pâle des étapes à venir de la journée, reliées par un fil | idem — rendu « pastilles » |
| `emphasis` | mise en avant des étapes où un PF a été donné (`favorite`) et des DNF (`dnf`) — détail ci-dessous | Style › Points, rubrique « Mise en avant » |
| `day_palette` | 2 à 12 couleurs, `DAY_PALETTE` (8) par défaut | Style › Points, sous « Couleur des étapes » (montrée en couleur par journée ou avec le trait par journée) |

**Vue 3D** : elle dessine toujours les étapes en pastilles et reprend
leurs numéros, leur taille (`size`), leurs couleurs par nature ou par
journée et la pastille creuse des DNF. Le trait parcouru suit `trail_width`
(× 1,5) et `trail_opacity` ; la ligne du plan suit `plan_line` (la couleur
par journée de la partie à venir demande la ligne pleine — MapLibre ignore
les dégradés sur les pointillés). En lecture, les états des étapes sont
fidèles à la 2D : futures invisibles jusqu'à l'atteinte (ou en fondu avec
l'aperçu), passées atténuées selon `play_past`, anneau de l'étape en cours
selon `play_current` ; le pointillé différencié des trajets estimés est
repris sur le trait parcouru ; les icônes des caches, les points vectoriels
et la partie statique d'`emphasis` (symbole, halo, agrandissement) sont
reprises aussi. Restent sans effet en 3D pour l'instant : la couleur
par type et les effets animés à l'arrivée d'`emphasis` — signalé quand la
vue 3D est active par les notes des onglets Style › Points et Trajet et par
un marqueur « 2D » à même les commandes concernées, sans désactiver les
réglages qui restent ceux de la 2D. Le géocacheur
(pictogramme ou point) et les habillages (photos, fiches, cartons,
panneaux) sont eux bien repris — l'aperçu des fiches du studio est projeté
au repos comme en 2D.

**Mise en avant** (`emphasis`, depuis le 2026-12-07) : un bloc par
catégorie, `favorite` (étape d'une trouvaille où un PF a été donné,
`stop.favorite`) et `dnf` (étape DNF) — `stopEmphasisKinds` de
`parcours_style.mjs`. Une pile hérite des catégories de ses étapes.
Chaque champ est facultatif, au repos, en lecture et dans la vidéo :

| Champ | Valeurs (PF / DNF par défaut) |
|---|---|
| `mark` | symbole sur un rond blanc cerclé de `color`, en haut à gauche de la pastille ; le second d'une pile qui porte les deux en bas à gauche (`emphasisBadge`) — `true` / `false` |
| `symbol` | `heart` ♥, `star` ★, `cross` ✕, `question` ?, `exclamation` ! — `heart` / `cross` |
| `color` | symbole, halo et effet — #e03131 / #f08c00 |
| `halo` | `none`, `glow` (disque diffus), `ring` (anneau net), sous la pastille (`emphasisHalo`) |
| `grow` | agrandissement de la pastille, 0-60 % — rendu « pastilles » seulement (`emphasisScale` ; le plus grand des catégories d'une pile) |
| `effect` | à l'arrivée : `none`, `burst` (envol du symbole en éventail), `sparkle` (étincelles tout autour), `wave` (ondes concentriques), `pulse` (la pastille bat deux fois), `shake` (elle tremble) — `burst` / `none` |
| `duration` | 6-40 quanta : 12 (l'interface l'affiche en secondes, 0,6-4 s au rythme naturel) |
| `intensity` | `low`, `normal`, `high` : nombre de symboles, portée, amplitude |

`emphasisEffect(elapsedQ, radius, entry)` est fonction de la position du
moteur seule (comme l'anneau de l'étape en cours) : `particles`, `rings`,
`scale` (pulsation), `shiftX` (tremblement, px). Envol, étincelles et
ondes se dessinent par-dessus les pastilles (`drawEmphasisEffects` de
parcours_play.mjs, styles mutés en place) ; pulsation et tremblement
transforment la pastille de la pile. Coupés en mouvement réduit, comme
les pops. Anciens booléens (avant le 2026-12-07), encore lus dans un thème
qui n'a pas `emphasis.favorite` : `favorite_mark` → `mark`,
`favorite_burst` → `effect` `burst` / `none` ; la normalisation prend,
champ par champ, la dernière valeur valide de : défaut, anciens booléens
du bloc courant, sa mise en avant, anciens booléens du bloc reçu, sa mise
en avant (cas partagés Python/JS : `emphasis_cases` de la table). Aperçu
animé dans l'onglet (`parcours_emphasis_preview.mjs`, canevas 2D, boucle
seulement à l'écran, `emphasisPreviews` du relevé).

**Lecture plus lisible** (depuis le 2026-11-20, `playPhase` et
`currentRingRadius` de `parcours_style.mjs`) :
- une étape est « en cours » de son arrivée (`q`) à son départ
  (`departQ`) : anneau de sa couleur, sur un voile blanc léger, dont le
  rayon pulse d'une seconde d'écran (de +6 à +12 px : il déborde du
  géocacheur, posé sur l'étape pendant la visite). Fonction de la position
  du moteur seule, donc identique en capture image par image. Une pile
  qui contient l'étape en cours est entourée ; un lieu aussi, pas une base ;
- étapes passées (`dim` : quittées ; `dim_days` : des journées d'avant
  celle du géocacheur — la nuit compte pour le lendemain) : opacité 0,4,
  échelle 0,85 ; une pile n'est atténuée que si toutes ses étapes le sont ;
- aperçu de la suite : étapes comptées de la journée du géocacheur pas
  encore atteintes, opacité 0,3, reliées depuis lui par un fil pointillé
  fin de la couleur du trait ; pas de piles dans l'aperçu ;
- atténuation et aperçu demandent le rendu « pastilles » (contrôles grisés
  en points du thème : les points WebGL y apparaissent seuls) ;
- sans réglage : en lecture, un lieu apparaît en grossissant comme les
  étapes ; une base n'apparaît qu'à sa première occurrence (sa journée),
  une seule fois, en grossissant — avant, toutes les bases étaient là dès
  le début de la vidéo.

Coût par image (banc `tests/js/parcours_perf_bench.mjs` et
`tests/e2e/parcours-perf.spec.mjs`, parcours de 500 étapes) : les requêtes
pures de la chronologie (trajet, tête, compteurs, scène — bissections et
préfixes mémorisés) pèsent ~2 µs ; le dessin est l'essentiel. Trois
mécanismes le bornent : les piles sont regroupées par mémo (`playStacksMemo`)
dont la résolution est lue par paliers de ~3 % (en zoom continu, le
regroupement serait sinon refait à chaque image) ; les piles hors écran ne
sont pas peintes (`drawn` du relevé = peintes ; `dimmed`, `favorites`,
`dnfMarks`, `piles`, `current`, `ring` restent des états atteints) ;
anneau et effets de mise en avant
réutilisent leurs styles (palier de 0,25 px ; style muté en place) au lieu
d'allouer à chaque image. Mesuré : dessin médian 1,1 → 0,2 ms/image.

**Couleur par journée ou par type** (depuis le 2026-11-20, `stopPaint` de
`parcours_style.mjs`) :
- palette du thème (`day_palette`, depuis le 2026-11-20) : une case par
  couleur, « + » (la première couleur par défaut absente, sinon la teinte la
  plus éloignée de celles de la palette, `nextPaletteColor`), « − » (la
  dernière), « Palette par défaut » (`DAY_PALETTE` / `PARCOURS_DAY_PALETTE`,
  huit couleurs, comparées par le test JS avec les bornes `PALETTE_SIZE`).
  Elle reprend au début après sa dernière couleur. Une liste invalide ou de
  moins de deux couleurs valides retombe sur la valeur courante.
  L'index d'une journée est son rang dans la plage du parcours, jours vides
  compris (`dayIndexes` de parcours_data.js) : une journée garde sa couleur
  quand une autre se vide ;
- par type de cache : couleur Geocaching du type (`Adventure Lab` pour une
  étape Lab), à défaut celle de la nature. Le type des étapes Lab est
  « Lab Cache » sur /parcours et /evolution : depuis le 2026-12-06,
  `gc_colors.js` lui donne la couleur d'« Adventure Lab » et
  `point_webgl_style.js` son icône (`adventurelab`) — avant, point noir,
  flash sans couleur et icône de la traditionnelle en points du thème ;
- hors du mode par nature, un DNF n'a plus de couleur propre : il passe en
  **pastille creuse** (fond blanc, contour et numéro de la couleur) ;
- lieux et bases gardent toujours leur couleur ;
- la liste suit : pastille de l'étape, et point de couleur devant la date
  de chaque journée (couleur par journée ou trait aux couleurs des journées) ;
- trait aux couleurs des journées : un trajet prend la couleur de la
  journée de son arrivée — la nuit, celle du lendemain ; le géocacheur,
  celle du trajet en cours ou de la dernière étape atteinte. Les trajets
  terminés sont regroupés par nature et par journée (`doneTrailGroups`) ;
- trait aux couleurs des modes de transport (depuis le 2026-12-04) : un
  trajet prend la couleur de son mode effectif — le pictogramme de la tête
  (`legTravelMode`) en lecture, `pairTravelMode` au repos (le même calcul
  que la ligne de trajet de la liste : mode imposé, itinéraire, vitesse
  sur une trace, avion en ligne droite au-delà de 150 km). La nuit garde la
  couleur unique (`trail_color`, réglable sous le choix), sauf si le mode du
  trajet entre les deux journées a été choisi. Au repos, la
  ligne du plan est alors découpée en un trajet par feature (`mode` posé
  sur la feature, relevé `planLegs` de `getParcoursSnapshot()`), au lieu
  d'une ligne par journée ; le pictogramme des lignes de trajet de la liste
  prend la couleur du mode. Les trajets terminés sont regroupés aussi par
  mode.

- La liste de l'onglet Données reprend la couleur et le numéro du plan
  (sans numéros sur la carte, elle garde le rang sur tout le parcours).
- Le numéro passe en sombre sur une couleur claire (`contrastTextColor`) et
  rétrécit à partir de trois chiffres (`numberFontPx`).
- La ligne du plan prend la couleur (celle de sa journée ou de son mode
  selon `trail_color_by`) et l'épaisseur du trait, à 55 % de son opacité ; le
  géocacheur prend la couleur du trait, opaque.
- **Un seul rendu** (depuis le 2026-11-20), au repos, pendant la lecture
  et dans la vidéo :
  - `stops` : les étapes comptées sont des pastilles numérotées, dessinées
    par la page — le plan au repos, `drawPlayStops` image par image en
    lecture. La couche WebGL des points du thème est masquée (moteur ›
    `hidesPoints`, lu par `mainPointsHidden` de mapgl.js) mais garde ses
    features : flashs, compteurs et étendue en dépendent. Le graphisme des
    points du thème (Icône / Vectoriel, apparition animée, persistance —
    les pastilles ont leur propre apparition) n'y a donc aucun effet
    visible.
  - `theme` : les points du thème (onglet Points) sont affichés ; le plan
    et la lecture n'y ajoutent que le numéro, dans une petite pastille en
    haut à droite (`themeNumberBadge`, posée d'après le rayon approché du
    point : centre + contour ; en icônes, la demi-largeur de l'icône,
    `iconSize` / 2 — avant le 2026-12-06, le rayon vectoriel faisait
    chevaucher le numéro et l'icône). Au repos, un disque invisible garde
    l'étape survolable et cliquable.
  - Interface (2026-12-06) : un seul choix « Apparence des étapes » en tête
    de la carte « Étapes du parcours » (onglet Style › Points), trois cases
    `input[name="parcoursLook"]` — « Pastilles numérotées » (`stops`),
    « Icônes des caches » et « Points vectoriels » (`theme` + `point.mode`
    `icone` / `vectoriel`). Les réglages du graphisme choisi (jeu et taille
    des icônes, ou centre / forme / bordure, puis apparition et
    persistance) s'affichent juste dessous (`#parcoursLookPoints`, masqué
    en pastilles) : sur /parcours, `menu_points.html` pose ces blocs
    (macros `icon_options`, `vector_options`, `point_motion`) dans la carte
    au lieu du bloc « Graphisme des points ». L'interrupteur Icône/Vectoriel
    reste dans le DOM, masqué : il porte l'état lu par ui.js et les thèmes,
    et le choix d'apparence le bascule (`setPointMode` de
    parcours_data.js). Avant, il fallait passer « Rendu des étapes » en
    « Points du thème » puis trouver cet interrupteur plus bas. Hors
    pastilles, « Taille » et « Couleur » ne règlent que le numéro : leurs
    libellés le disent (`data-look-text`).
  - En lecture, une étape qui arrive grossit de rien à sa taille en 3
    quanta (`stopPopScale`, léger dépassement) ; la dernière arrivée est
    dessinée au-dessus (au repos, c'est le n° 1). Lieux et bases gardent
    leur couleur et leur pastille de catégorie dans les deux rendus.
  - En mouvement réduit (`prefers-reduced-motion`, aperçu seulement — la
    vidéo enregistrée garde le dynamisme complet) : pastilles à taille
    pleine dès l'arrivée, anneau fixe à mi-amplitude, pas d'envol de
    cœurs, photos qui entrent au fondu et sans Ken Burns.
  - Avant, le plan posait ses pastilles PAR-DESSUS les points du thème,
    affichés aussi au repos, et la lecture ne montrait que les points du
    thème, sans numéros : la vidéo ne ressemblait pas au plan préparé.
- Le sous-onglet Trajet du mode principal reste masqué sur les pages cycle
  de vie : le thème étant partagé, régler `trail` d'ici changerait la page
  principale. Avant ce bloc, la lecture lisait `trail.color` / `trail.width`
  sans aucun moyen de les régler depuis `/parcours`.
- Un thème chargé passe par `syncPointOptionsUI` (→ `syncParcoursStyleUI`)
  puis `refreshPoints` (→ moteur › `styleChanged`, qui redessine le plan et
  la liste).
- Thèmes d'exemple : tous les exemples du mode principal sauf « Default »
  ont un habillage Parcours assorti (`parcours_style`, `parcours_info`,
  `parcours_cards`), écrit dans leur définition `example_profiles/*.json`
  — la plupart y activent la fiche des caches
  (bandeau de « Nocturne Neon », manuscrite de « Carnet Aquarelle »,
  cartouche de carte ancienne d'« Atlas Vintage », légendes permanentes
  d'« Encre & Papier », étiquette de « Randonnée Topo », carte de
  « Présentation Impact » et de « Road Trip ») ; seule « Cinématique » la
  laisse coupée. Plusieurs ont leurs propres cartons (générique au tiers bas de
  « Cinématique », bande orange de « Road Trip »…). « Road Trip » (lot 5 de
  `EXAMPLE_PROFILE_BATCHES`) a été ajouté pour cette page : couleurs par
  journée et fiche fixe. Le lot 6 (collection geocaching) montre ce que les
  autres n'utilisent pas : smileys des logs en points du thème
  (`render: theme`, « Found it! », carton final « TFTC ! »), code GC et
  contenant dans un bandeau fixe (« Ammo Box »), trace seule sans numéros ni
  ligne du plan avec cadran mono (« GPSr »), fiche réservée aux PF donnés
  (`filter: favorites`, « Coups de cœur »). « Atlas Vintage » et
  « Cinématique » gardent la carte vectorielle, qui n'a que les contours des
  pays : à l'échelle d'un parcours, le fond est un aplat — c'est voulu (rendu
  abstrait), la fiche en cartouche d'« Atlas Vintage » situe les étapes.

**Onglets** : Données, Style, Animation & vidéo, Stats, Images, Photos,
Préférences. Images (avatar, logo… posés sur la carte, 2026-12-09) est
l'onglet commun aux quatre pages ; Photos (ci-dessous) est propre au
parcours : les photos du voyage, rattachées aux étapes. La plage de dates et le champ « jours par
seconde » de l'onglet Animation sont masqués par CSS
(`body[data-mode="parcours"]`) ; la barre de chronologie est adaptée
(ci-dessous).

## Lecture et vidéo (`parcours_timeline.mjs`, `parcours_data.js`)

La page passe par le moteur « cycle de vie » d'Évolution et de Mes poses
(`isLifecyclePage()` est vrai sur `/parcours`, `lifecycle_engine.mjs`).
Un « jour » du moteur y est un **quantum de temps écran** : 100 ms à la
vitesse naturelle, 10 quanta par seconde.
- Chaque étape est une feature WebGL dont `placedDay` est le quantum de son
  arrivée : le shader la fait apparaître, `mapgl.js` joue le flash. En
  rendu « pastilles », cette couche est masquée et les pastilles sont
  peintes par la page (voir « Apparence des étapes et du trait »).
- Les dates du moteur partent d'une origine fictive (1er janvier 2000), qui
  n'est jamais affichée.
- Durée totale, calage sur la musique, pause, enregistrement image par image
  et MediaRecorder : tout passe par le moteur existant, qui ne fait que
  changer la durée d'un quantum.

**Temps écran** (`buildParcoursTimeline`, réglage « Rythme des étapes ») :

| | Durée d'une étape | Durée d'un trajet |
|---|---|---|
| **Régulier** (défaut) | 12 quanta (1,2 s) | 6·√km quanta, borné entre 4 et 30 |
| **Proportionnel** | visite reconstruite, 1 quantum pour 2 min (3 au moins) | trajet reconstruit, même échelle (1 au moins) |

S'y ajoutent :
- 5 quanta avant la première étape et 10 après la dernière ;
- une **nuit** de 20 quanta entre deux journées : trajet pointillé, la date
  et l'heure passent au lendemain. Un trou calendaire l'allonge — ellipse
  ressentie : ×1,5 pour un jour sauté, plafond ×2.

Les jours sans étape sont sautés, mais `{jour}` garde le rang de la date
dans la plage — c'est lui qui fait ressortir le trou ci-dessus.

**Sous le quantum naturel** (durée imposée, musique, rythme au-delà de
10 quanta/s), la compression ne rend pas illisible ce qui doit être lu :
les contenus « à lire » — photos, nuit (le carton du jour s'y affiche),
intro, outro et carton final — gardent leur durée écran naturelle, qui
devient un plancher de quanta (`timing` de `buildParcoursTimeline`). Le
temps manquant est pris sur les visites et les trajets, qui se
compressent. En durée imposée ou calée sur la musique, le total de quanta
est conservé (`fixedTotal` : la durée annoncée tient exactement) ; en
vitesse libre, la chronologie s'allonge d'autant. Quand les planchers ne
tiennent plus ensemble dans la durée voulue, ils se partagent jusqu'à
70 % du temps écran. La chronologie est reconstruite au changement du
plan (`mygcflow:timing-plan`), différée à la fin de lecture comme un
changement de rythme. Maintien et fondu du carton de jour suivent le même
principe (`sceneTimingOptions`).

**À chaque image**, `frameVars` donne la position fractionnaire du moteur
(dernier quantum joué + part écoulée). Elle reste calée sur les apparitions
même quand le moteur rattrape plusieurs quanta dans une image. De cette
position se déduisent :
- **la tête** (le géocacheur) : interpolation adoucie le long du trajet en
  cours (`headAt`), dessinée par la couche `parcours-head` (zIndex 1050) ;
- **le trait** : trajets terminés, plus la part faite du trajet en cours
  (`trailAt`), dessiné par la couche `parcours-trail` (zIndex 1000) ;
- **la ligne d'infos** : `infosValues` (`stateAt`).

Les deux couches dessinent dans leur `postrender` : la capture vidéo, qui
compose tous les canevas de la carte, les filme. Leur couleur, leur
épaisseur et leur opacité sont celles du thème (`points.parcours_style`,
ci-dessus).

Coût par image : l'état à `currentQ` (trait, tête, journée, pictogramme) est
mémoïsé une fois par image (`frame` de `parcours_play.mjs`) au lieu d'être
relu par chaque dessin ; les balayages de la chronologie sont bornés
(`reachedIndex`, dichotomies de `trailAt`, `legIndexAt`, `stopsInRange`,
`headModeAt`), les comptes de `stateAt` viennent de sommes préfixes
calculées à la construction, la table des nuits de `dayCardAt` est gardée
par chronologie, et les géométries de travail (tête, aperçu, point partagé)
sont réutilisées au lieu d'être allouées à chaque image.

**Ligne d'infos** (modèle `parcours_infos_template`, onglet Style ›
Titres) :
- `{date}` : la vraie date du jour, pas le quantum du moteur ;
- `{heure}` : interpolée entre les heures reconstruites. Pendant un
  trajet, de l'heure de départ à l'heure d'arrivée ; la nuit, l'heure
  d'arrivée du lendemain. Elle suit le réglage « Heures affichées » :
  approximatives (« ≈ » si une extrémité est estimée), exactes, moments de
  la journée (matin < 12 h, midi < 14 h, après-midi < 18 h, soir) ou
  aucune ;
- `{jour}`, `{jours}`, `{km}` ;
- compteurs animés `{etapes}`, `{caches}`, `{labs}`, `{pf}` (PF donnés sur
  les trouvailles atteintes), et `{total}`.

Crochets optionnels ajoutés au contrat du moteur :
- `infosValues(now)` : valeurs texte qui priment sur les compteurs et sur la
  date du moteur ;
- `frameActive(now)` : entretient le rendu entre deux quanta ;
- `camera(leadMs, msPerDay)` : pose la vue avant chaque rendu (lot 7,
  ci-dessous) ;
- `titleText()` : titre de la carte et de la vidéo imposé par la page (nom
  du parcours, réglage `title`) ; `null` rend celui du thème ;
- `timingUnits()` : tête de la synthèse du minutage de l'onglet Animation
  (« 5 étapes · 2 jours » au lieu de « 178 jours · 10 jours/s », des
  quanta) ; les mentions en jours qui suivent (« jours par image », jours
  regroupés) sont alors omises.

Ouvrir un autre parcours ou changer le rythme pendant une lecture : appliqué
à la fin (`applyPending`).

**Préférences globales** (settings.json), toutes propres à la page — le
repli de `perPage` sur la page principale faisait réécrire ses clés
(`animation`, avec le suivi de caméra remis à `false`, et
`last_profile_uid`) :

| Clé | Contenu |
|---|---|
| `parcours_animation` | Rythme (défaut : « Vitesse » 10 quanta/s ; préréglages lent ×0,5 / normal / rapide ×2), durée totale, musique ; jamais de suivi de caméra du mode principal |
| `parcours_infos_template` | Modèle de la ligne d'infos (défaut `{date} · {heure} · {etapes} / {total} · {km}`) |
| `parcours_playback` | `{pace: regular / proportional, hours: approx / exact / slots / none, camera: follow / fixed, framing: tight / balanced / wide, day_cards, head: mode / dot, estimated_dashed, title: name / theme / custom, title_text}` (défauts : `regular`, `approx`, `follow`, `balanced`, `true`, `mode`, `false`, `name`, `''`) — `title` : titre de la carte et de la vidéo, nom du parcours ouvert, titre du thème ou titre personnalisé `title_text` (200 caractères, une ligne ; vide = nom du parcours) (Style › Titres, « Titre affiché ») ; le titre du thème, partagé avec les autres pages, n'est jamais réécrit — le crochet moteur `titleText()` le remplace à l'affichage (`updateTitleFrame`, frames.js), et la vidéo peint `#titleFrame` |
| `parcours_last_profile_uid` | Dernier thème de la page (thèmes du mode principal ; première visite : celui de la page principale) |
| `stats.parcours_panels` | Panneaux de l'onglet Stats de la page (trouvailles et Labs du parcours ouvert, docs/panneaux-stats.md § Page Parcours) |
| `images.parcours_items` | Images de l'onglet Images de la page (§ Images, docs/images.md) |

**Réglages de lecture propres au parcours** (depuis le 2026-11-22, colonne
`parcours.playback`, migration v22) : `parcours_playback` n'est que le
**défaut**. Avec un parcours ouvert, un réglage de lecture (rythme, heures,
caméra, cadrage, tête, cartons, pointillés, titre) s'écrit dans le
parcours, en surcharges éparses — seules les clés réglées y vivent
(`_playback_in` de parcours_store.py ne garde que les clés connues et
valides ; rien de valable → NULL) ; les autres suivent le défaut. Sans
parcours ouvert, le réglage écrit le défaut. Les surcharges suivent la
duplication et l'export. La pastille « Parcours » (`parcours_scope_badge`
de `_scope_badges.html`) marque ces réglages. Le parcours visé est celui
ouvert **au geste** : en ouvrir un autre pendant l'envoi ne lui pose pas
les réglages renvoyés (test e2e de parcours-page.spec.mjs). Même principe
pour l'affichage des photos (`photo_display`, voir « Affichage dans la
vidéo »).

Limites actuelles :
- trajets en lignes droites sans chemin connu : ni trace GPS, ni tracé
  prévu, ni itinéraire (option du lot 6, désactivée par défaut), ni points
  de passage ou tracé à la main ;
- en rendu « points du thème », un DNF reste un point WebGL de son type de
  cache (les pastilles, elles, le distinguent : couleur propre ou pastille
  creuse, et la fiche porte le marqueur « DNF »).

### Panneaux Stats

L'onglet **Stats** (2026-12-08, revu le 2026-12-09) pose des panneaux qui
comptent les trouvailles et les Labs du parcours ouvert — ou ses DNF, source
à part, proposée quand le parcours en a — et se remplissent étape par étape
pendant la lecture et dans la vidéo. Liste propre `stats.parcours_panels`.

Registre adapté à un voyage de quelques jours : matrice D/T, types,
tailles, difficulté, terrain, âge des caches, pays, régions, attributs,
propriétaires, points extrêmes — sans Jasmer, mois × année, calendrier,
année d'activité, années, mois ni jours de la semaine. En plus : trouvailles
**par journée**, **heures** de trouvaille, **distance par mode** de
déplacement (barres ou anneau, lue dans la chronologie), et les tuiles
distance parcourue, caches par heure de terrain, photos, Adventure Labs,
favoris donnés, DNF et taux de réussite. La courbe de progression avance
sur l'axe de la vidéo (un repère par journée) : elle monte étape après
étape, même sur une seule journée. Profil d'altitude des trajets à pied et
à vélo et tuiles de dénivelé (2026-12-10) : § Altitudes ci-dessous.
Détails : docs/panneaux-stats.md § Page Parcours.

Pays, région et attributs d'une étape (`_cache_place` de
parcours_dataset.py) viennent du My Finds, sinon de la fiche relue par la
collecte geocaching.com (`cache_ref` ; pays, région et attributs lus par le
favori depuis 2026-12-08) — une cache absente du My Finds (DNF, trouvaille
plus récente que le fichier) n'a ni pays ni attributs avant une collecte.
Pour une étape **Lab** (les GPX Lab2Gpx n'en portent pas), pays et région
sont empruntés à la géocache de la base la plus proche, comme en mode
Normal (`compute_borrowed_geo` de lab_geojson.py) ; attributs toujours
`null`.

### Altitudes (`elevation.py`, `parcours_elevation.mjs`)

Profil d'altitude et dénivelés des panneaux Stats (2026-12-10). Ni les
caches ni les itinéraires calculés n'ont d'altitude, et les traces GPS
importées ne la gardent pas (`parcours_tracks.parse_gpx` : `[lon, lat, t]`) :
toutes les altitudes viennent d'un **modèle de terrain**, une seule source
pour tout le profil (pas de saut entre une trace et le reste).

**Serveur** — `POST /api/parcours/elevation` `{points: [[lon, lat], …]}` →
`{elevations: [m | null], unavailable}` (400 : `points-invalid`,
`too-many-points` au-delà de 50 000, `too-many-tiles` au-delà de 400
tuiles). `elevation.py` lit les tuiles **Terrarium** du jeu Terrain Tiles
d'AWS Open Data (monde entier, sans clé ; altitude = `R × 256 + G + B / 256
− 32768`) au zoom 12 (~30 m le pixel en France, la résolution du modèle
source), interpolation bilinéaire sur les centres de pixels. Seules les
coordonnées des tuiles partent sur le réseau (une zone d'une dizaine de
kilomètres, comme un fond de carte). Tuiles gardées sur disque
(`paths.elevation_tiles_dir()`, `<données>/elevation_tiles/z/x/y.png`,
cache borné à 200 Mo avec éviction des plus anciennes — `tilecache.py`,
`MYGCFLOW_ELEVATION_CACHE_MAX_MB`) et les 64 dernières décodées en
mémoire ; téléchargement en parallèle (4) ; une tuile en échec n'est pas
redemandée avant une minute. `MYGCFLOW_ELEVATION_TILE_URL` remplace le
gabarit (`{z}`, `{x}`, `{y}`) — http(s), ou chemin local lu tel quel (le
harnais e2e y pose `tests/fixtures/elevation/ramp.png`, une tuile unique
où l'altitude vaut 100 + px + 2 × py m).

**Client** — `parcours_elevation.mjs` (pur, tests/js/parcours_elevation.test.mjs) :

- trajets du profil (`elevationLegIndexes`) : ni nuit ni mode motorisé —
  mode de `parcoursLegModes` (parcours_stats.mjs : celui de la tête, déduit
  de la distance la nuit), `walk` ou `bike` ;
- échantillons tous les 30 m le long du chemin (trace, itinéraire ou ligne
  droite), 2 000 au plus par trajet (`sampleElevationLeg`) ;
- lissage par moyenne glissante de 5 échantillons (fenêtre resserrée et
  symétrique aux bords : extrémités et pentes régulières exactes), puis
  dénivelés à hystérésis de 3 m — même seuil que les tracés prévus ;
- les trajets doux sont mis bout à bout sur l'axe ; entre deux trajets
  séparés par un trajet motorisé ou une nuit, une **coupure** (`breaks`,
  nommée par le plus « fort » : avion > ferry > train > voiture > nuit) remet l'hystérésis
  à zéro — l'écart d'altitude n'est ni monté ni descendu ;
- `elevationPositionAt` : sur un trajet doux, la tête suit la distance
  (`stateAt().km`, comme la distance par mode) ; en voiture ou la nuit, elle
  attend au bout du dernier trajet doux, altitude inconnue (`e: null`,
  `curve` = altitude du profil, où le dessin la pose).

`parcours_data.js` : `parcoursStatsElevation()` lance la demande des
trajets sans altitudes (lots de 20 000 points, `elevationRequests`) — rien
n'est demandé tant qu'aucun panneau ni tuile ne lit le profil. Cache par
**signature** de trajet (étapes, forme du chemin — empreinte de tous ses
points : deux chemins différents entre les mêmes étapes ne partagent pas
un profil, fut-ce de même longueur) : une chronologie
reconstruite (rythme, photos, ajustement ailleurs) ne redemande que les
trajets changés ; un trajet incomplet ou une requête en échec est redemandé
au plus une fois par minute. `status` : `empty` (aucun trajet doux),
`loading`, `error`, `partial`, `ready`. `parcoursStatsElevationAt(date)` :
position à une date du moteur. Rendu : docs/panneaux-stats.md § Page
Parcours.

### Météo (`parcours_weather.py`, `parcours_weather*.mjs`)

Le temps qu'il faisait pendant le parcours (2026-12-30), en option et
**parcours par parcours** : pastille pendant la lecture, ligne sur le carton
de chaque journée, ligne sous l'en-tête des journées de la liste, ambiance
animée et lumière de l'heure. Section
« Météo » de l'onglet Données (`#parcoursWeatherCard`, repliée).

**Source** : Open-Meteo, sans clé, heure par heure — deux points d'entrée
au même format, choisis selon la date. Les prévisions historiques
(`historical-forecast-api`), à partir du 1er janvier 2017 : orage,
brouillard et averses y sont connus. L'archive (`/v1/archive`) avant 2017 —
elle ne connaît ni orage (codes 95+), ni brouillard (45/48), ni averses
(80-82) — et en repli quand les premières n'ont rien (hors couverture : 200
et des séries de null, pas une erreur). Maille d'environ 9 km depuis 2017,
25 km avant : une averse très locale peut manquer, d'où les corrections.
Accès gratuit réservé
à un usage non commercial (10 000 appels par jour), données CC BY 4.0 : la
source est citée avec un lien sur la page et en toutes lettres dans la vidéo
(`videoCreditText`), dès qu'un relevé est affiché.

**Accord et vie privée** : activer la météo d'un parcours, c'est accepter
d'envoyer ses dates et ses positions, arrondies au dixième de degré (~10 km),
et rien d'autre. Sans cela, la route répond 409 `weather-disabled`. Un
parcours importé garde ses corrections mais arrive météo coupée ; une copie
garde tout.

**Serveur** — `POST /api/parcours/<id>/weather` `{points: [{lat, lon,
date}, …]}` (500 au plus) → `{keys, cells, altitudes, error, message}` :
`keys` donne pour chaque point la clé `<case>|<date>` de son relevé dans
`cells`, null sans météo. Un échec du service reste une réponse 200, avec
`error` et ce qui est déjà gardé. Trois codes distinguent la cause :
`unavailable` — réseau ou 5xx, transitoire ; `quota` — limite journalière du
service, transitoire ; `refused` — autre 4xx, donc refus définitif de la
requête elle-même. La page affiche « Réessayer » pour les deux premiers,
pas pour `refused` : insister à l'identique ne changerait rien.
- Table `weather_cache` (migration v48), par case et par date, partagée
  entre parcours : la vidéo se refait hors ligne. Rédérivable, elle est dans
  `_TABLES_SANS_DONNEES`. Une journée de moins de deux jours contient encore
  de la prévision (`final` faux) : redemandée au bout de 3 h. La migration
  v49 a requalifié en provisoires les relevés d'après 2017 déjà gardés —
  venus de l'archive, sans orage ni brouillard — pour qu'ils soient
  redemandés une fois aux prévisions historiques.
- `GET /api/parcours/weather/cache` compte les journées gardées (`count`),
  leur part définitive (`final`) et provisoire (`provisional`), et le volume
  approché des relevés (`bytes` : somme des JSON sérialisés, sans l'overhead
  SQLite). `DELETE` vide la table et renvoie `removed`. Les relevés
  définitifs ne périment pas d'eux-mêmes : vider est un choix de place
  disque, et chaque relevé sera redemandé au service au prochain besoin.
- 25 couples (case, date) par appel, un appel à la fois. Regrouper les dates
  consécutives d'une même case en plages a été évalué puis écarté : volume
  transféré et temps de réponse identiques, pour un découpage de réponses
  multi-jours par fuseau local nettement plus complexe.
- `MYGCFLOW_WEATHER_URL` et `MYGCFLOW_WEATHER_HFA_URL` remplacent les
  adresses — archive et prévisions historiques (harnais e2e : injoignables).

Pièges du service :
- `timezone=auto` découpe la journée avec le décalage **d'aujourd'hui** : en
  hiver, un 14 août commence à 01:00. Les heures sont donc demandées en temps
  Unix et converties par le nom du fuseau (`localMinutes`) ;
- une seule date future (ou avant 1940) fait refuser toute la requête : ces
  dates sont écartées avant l'appel ;
- le code météo de la **journée** est son pire moment, pas son résumé : il
  n'est pas demandé ;
- les précipitations d'un relevé couvrent l'heure qui le **précède** ;
- `precipitation` est le cumul en millimètres de toute précipitation, neige
  comprise à son équivalent en eau — le total d'une journée peut donc venir
  d'une chute de neige ;
- une « bruine » de 0,1 mm est du bruit : sous 0,2 mm, le ciel est décrit
  par ses nuages (`WET_MIN_MM`).

**Client** — `parcours_weather.mjs` (pur) : temps à une étape et à une
heure (`weatherAt`), température corrigée de l'altitude réelle de l'étape
(0,65 °C pour 100 m, altitudes d'`elevation.py`) ; nuit d'après le vrai
lever et coucher du soleil ; résumé de la journée **sur les heures du
parcours**, lu à la position du voyageur comme la pastille (`daySummary` :
temps dominant, « pluie l'après-midi » quand il a plu sans dominer, cumul des
précipitations dès 0,5 mm — chaque relevé horaire
ne compte qu'une fois — et vent dès 30 km/h, arrondi à 5) ; bilan météo du
voyage (`tripSummary` : journées regroupées par familles de ciel (beau
temps, grisaille, pluie, neige) ; tous les groupes non vides affichés, chaque
journée compte exactement une fois et le total est toujours exact ; min des
mins et max des maxs — carton de fin) ; heure murale d'un
instant dans le fuseau du relevé (`wallMinutes` — lever et coucher du soleil
du carton de journée) ; piste de la
pastille (`buildWeatherTrack` : un temps de moins d'une seconde à l'écran est
absorbé par le précédent). Les
corrections de l'utilisateur changent le ciel et la température, jamais le
vent ni le cumul : elles décrivent ce qu'il a vu, pas les mesures du modèle.

**Unité des températures** : relevés, corrections enregistrées, interpolation,
couleur du trait et courbe interne restent en **degrés Celsius**. La
préférence globale `temperature_unit` (`c` par défaut, `f` pour Fahrenheit —
Préférences de l'application) ne sert qu'aux frontières : textes de la page,
pastille, cartons, fiche des caches, légende, panneaux Stats, export CSV de la
courbe et champs de correction. Le changement s'applique au prochain rendu,
sans rechargement. L'affichage compact arrondit au degré et ne suffixe pas
l'unité (« 24° » devient « 75° ») ; la saisie est bornée à −60…60 °C, donc
−76…140 °F, puis reconvertie en °C arrondis pour le stockage. Les deux
arrondis font qu'un aller-retour Celsius → Fahrenheit → Celsius peut différer
d'un degré Celsius : c'est assumé pour une correction saisie à la main, jamais
pour une valeur qui ne passe pas par un champ. L'export CSV de la courbe suit
l'unité choisie mais garde le dixième, comme il le faisait en Celsius : ce
n'est pas un affichage compact.

**Échantillonnage des longs trajets** (`legWeatherSamples`) : lue aux seules
étapes, une averse traversée pendant trois heures de route n'apparaîtrait
jamais. Les trajets au sol sont donc lus en chemin : un point tous les
~20 km (`LEG_SAMPLE_KM`), huit au plus par trajet (`LEG_SAMPLE_MAX`),
également répartis en distance et posés sur le chemin réel (itinéraire,
trace) quand il existe. Vols exclus — la météo au sol le long de l'arc n'a
pas de sens, on ne l'y a pas vécue — et trajets de nuit, inchangés. Pendant
un trajet, le ciel est celui du point de passage le plus proche (étapes aux
bouts, échantillons entre elles) et la température glisse de l'un au suivant,
par morceaux ; la hauteur du soleil est calculée à la position exacte de la
tête — sur un long trajet est-ouest, elle suit le voyageur. Les points sont
demandés avec ceux des étapes (mêmes clés, mêmes lots) : arrondis aux mêmes
cellules de 0,1° et servis par le cache partagé, un échantillon proche d'une
étape ne coûte rien — le surcoût reste modéré.

**Coloration du trait selon la température** (`temperatureTrailSegmentTones`)
: quand `trail_color_by` vaut `'temperature'`, chaque trajet de jour est
découpé en tronçons réguliers d'environ 5 km (`ceil(km / 5)`), plafonnés à
24 par trajet — au-delà de 120 km, les tronçons grandissent plutôt que de
multiplier les lignes. Chaque tronçon est coloré par la température de la
piste interpolée ci-dessus, lue au quantum où la tête atteint son **milieu
spatial** ; `legQuantumAtProgress` inverse l'adoucissement du déplacement et
tient compte des arrêts photo, donc la couleur suit exactement la même source
que la pastille au passage — corrections applicables à ce moment comprises.
La température est arrondie au degré Celsius avant le choix de la couleur. Un
tronçon sans relevé garde la couleur ordinaire du trait (« sans relevé ») ;
un trajet de nuit n'est pas découpé et garde ce même repli, comme avant.
Pendant la lecture, les bornes des tronçons sont fixes : le tronçon actif
grandit jusqu'à sa borne, puis le suivant prend sa propre tonalité — aucune
couleur ne glisse pendant que la ligne s'allonge. Les traits terminés, le
trajet en cours et la ligne continue de la vue 3D utilisent les mêmes
tonalités et les mêmes fractions de distance. Exception assumée de la 3D :
un tronçon de trajet **estimé** déjà parcouru est masqué du dégradé puis
repeint en pointillés par trajet, avec l'ancienne moyenne de ses bouts ;
les trajets réels suivent la parité exacte. La ligne du plan au repos
reste, elle aussi, à la moyenne arrondie des deux bouts (`legTemperatures`) :
elle n'est qu'une vue d'ensemble statique, pas le trait joué.

**Corrections** : deux niveaux, qui se combinent **champ par champ** (le
ciel et la température se décident indépendamment) — la correction d'étape,
puis celle du moment, puis le relevé. Les corrections de moment (`fixes`,
panneau « Corriger » d'une journée) valent pour un moment entier, partout.
Celles d'étape (`stop_fixes`, lignes « Par étape » du même panneau) décrivent
ce qu'il a vu À cette étape : elles ne s'appliquent que pendant la fenêtre de
visite, de l'arrivée au départ (bornes incluses, en minutes réelles). Une
averse de vingt minutes ne fausse donc plus le reste de la journée : la
correction ne « fuit » pas — pendant le trajet qui suit, les minutes sont
postérieures au départ, hors fenêtre ; avant l'arrivée à l'étape suivante,
antérieures. Effets proportionnés : le résumé du jour gagne des minutes de
pluie au prorata de la visite (« pluie le matin » peut paraître sans
retourner le temps dominant), l'icône de l'étape dans la liste reflète la
correction (lue à l'arrivée, dans la fenêtre) ; les tronçons du trajet qui
suit sont lus après le départ, au moment de passage — la correction d'étape
ne s'y applique donc pas. Sont exclues des lignes « Par étape » les
étapes dérivées (bases et retours parking) et celles sans heure d'arrivée.

**Glissement en douceur aux bornes** (`smoothedSlotTemp`) : une correction
de température de moment ne saute plus à midi ou à 18 h — elle glisse sur
une heure de rampe (`SLOT_RAMP_MIN`). Quand un seul côté de la borne est
corrigé, la rampe reste à l'intérieur du créneau corrigé : poids nul à la
borne exacte — la température y vaut le mesuré, ce que vaut l'autre côté,
donc la continuité est exacte — et plein une heure à l'intérieur ; la
température y est `w·correction + (1−w)·mesuré à l'instant`. Quand les deux
côtés sont corrigés, la zone de transition est centrée sur la borne (d'une
heure avant à une heure après) et interpole linéairement d'une correction à
l'autre, sans jamais passer par le mesuré : y revenir à la borne exacte
serait un pic parasite, puisque c'est lui qu'on corrige ; aux extrémités de
la zone, le raccord avec les plateaux des deux corrections est exact.
Minuit est toujours une borne simple : de l'autre côté c'est une autre
date, dont la correction n'est jamais regardée. Au cœur des créneaux, la
correction vaut à plein comme avant. Sans mesuré (service injoignable,
date trop ancienne), la rampe d'un côté seul n'a rien à quoi se raccorder
et la correction vaut à plat ; la zone centrée, elle, glisse quand même —
elle n'a pas besoin du mesuré. Ni les corrections d'étape — courtes et
précises par nature, elles valent à plat pendant la visite — ni le ciel,
catégoriel, ne sont lissés : seule la température glisse. Tous les
consommateurs en profitent sans adaptation puisque le glissement vit dans
`fixedWeather` : pastille, résumés (qui échantillonnent toutes les dix
minutes — les valeurs de rampe y paraissent, c'est voulu), courbe des
Stats, tonalités du trait.

**Réglages** (`parcours.weather`, JSON `{enabled, badge, ambience, light,
umbrella, fixes, stop_fixes}`) : `ambience` = `none`, `light`, `normal`
(défaut), `strong` ;
`light` = lumière de l'heure (défaut `true`) ; `umbrella` = parapluie du
géocacheur (défaut `true`) ; `badge` =
coin de l'image (`top_left`, `top_right`, `bottom_left`, `bottom_right`,
`none`) ; `fixes` = `{date: {morning | afternoon | evening: {sky?, temp?}}}`
et `stop_fixes` = `{clé d'étape: {sky?, temp?}}` (200 au plus,
`MAX_STOP_FIXES`),
prioritaires sur le relevé et valables sans lui.

**Héritage de l'apparence** : les quatre clés `badge`, `ambience`, `light`
et `umbrella` forment aussi la préférence globale `weather_appearance`. En
changer une dans un parcours enregistre l'objet complet comme défaut global,
en retrait ; activer la météo d'un parcours encore vierge — aucune apparence
personnalisée ni correction — y copie ce défaut. `enabled`, `fixes` et
`stop_fixes` ne sont jamais hérités : l'accord reste propre à chaque parcours
et les corrections décrivent un voyage particulier. Un parcours déjà
personnalisé n'est pas réensemencé quand on coupe puis réactive sa météo.
La pastille contourne
le titre, la ligne d'infos, les images et les panneaux Stats de son coin : sous
leur pile (au-dessus en bas), ou à côté quand la pile prend toute la hauteur
(`clearFixedPosition`) ; le cartouche fixe de la fiche des caches s'écarte
d'elle. Elle s'efface sous les cartons d'ouverture
et de fin. Les lignes météo des cartons se décochent dans Style › Cartons
(`day_weather`, `day_sun` et `end_weather` de `points.parcours_cards`) ; sur
un parcours d'une journée, la météo du jour est portée par le carton
d'ouverture. Le carton de fin porte le **bilan météo du voyage** — « 4 jours
de beau temps · 1 jour de pluie · −2 → 18° » : journées regroupées par
familles de ciel (beau temps, grisaille, pluie, neige), tous les groupes non
vides affichés ; chaque journée compte exactement une fois et le total est
toujours exact, les jours sans relevé étant exclus des comptes ; puis min-max
des journées dans l'unité de température choisie ; rien n'est
redemandé au service, tout vient des résumés déjà calculés. Celui d'un
parcours d'une journée n'a pas lieu d'être : l'ouverture dit déjà le temps.
Le carton de journée porte le **lever et le coucher du soleil** (« ↑ 06:12 ·
↓ 21:24 », `day_sun`) quand la météo est activée et que la journée a un
relevé : heures murales dans le vrai fuseau du lieu, lues sur la cellule de
la première étape non dérivée qui en a un — même choix que l'avertissement
de fuseau ; ligne absente, silencieusement, sinon. Les flèches ne sont pas
dans tous les sous-ensembles de polices servis en local : comme le « ♥ » et
le « ✓ » des fiches, le canevas les prend alors dans la police de repli du
système, où elles sont partout — le rendu reste celui de la machine qui
produit la vidéo.

Quand `trail_color_by` vaut `temperature`, la lecture ajoute en bas à gauche
une **légende des températures** (`temperature_legend`, défaut `true`) :
même carte arrondie que la pastille, titre « Température », dégradé horizontal
de l'échelle fixe `TEMPERATURE_SCALE`, curseur blanc à la température courante
— écrêté aux bornes comme la couleur du trait, absent sans relevé au moment
courant. L'échelle reste définie de −10 à 35 °C ; seuls les libellés suivent
l'unité choisie (« −10° »/« 35° » en Celsius, « 14° »/« 95° » en Fahrenheit).
Elle n'apparaît que si un
trajet au moins a une température, s'efface proportionnellement sous les
cartons d'ouverture et de fin, et contourne les mêmes cartouches ; la pastille
météo a la priorité quand les deux visent le bas à gauche. Relevé :
`weather.temperatureLegend` (`rect`, `temp` en °C, `text` affiché dans l'unité
choisie, `alpha`, null sans elle).

`parcours_weather_ui.mjs` demande ce qui manque, par lots, à chaque
changement du parcours ; un échec suspend les demandes jusqu'à « Réessayer »
— bouton absent sur un refus définitif (`refused`). Quand la météo du
parcours est activée, la section affiche aussi le cache serveur (« Cache :
n journées (…) ») et propose de le vider avec confirmation. Ce vidage ne
touche pas les relevés déjà résolus en mémoire par la page ouverte : les
vider relancerait aussitôt leur téléchargement, à l'inverse du geste
demandé. Ils ne sont pas relus depuis la table ; en revanche cette mémoire
est invalidée au changement de parcours qui suit le vidage (elle l'est
naturellement au rechargement de la page) : les relevés sont alors redemandés
puisque le cache serveur est vide. Dans le parcours encore ouvert, une
journée déplacée ou une étape ajoutée est redemandée elle aussi, n'étant pas
en mémoire.
La météo arrive après le premier rendu de la liste :
`stopsPanel.refreshWeather()` écrit en place, sans la rebâtir, les lignes des
journées et la pastille de chaque étape non dérivée (petit ciel et
température à côté de l'heure, avec libellé accessible ; ni bases ni retours
au parking). Quand une journée n'a aucune étape à heure sûre — trace, photo,
GPS, Lab ou heure épinglée — la section Météo ajoute la mention discrète
« heures estimées » : la journée démarre à l'heure par défaut et le temps lu
peut être décalé. Elle disparaît dès qu'une étape est ancrée ; son titre
invite à épingler une heure. Relevé : `getParcoursSnapshot().weather`.

**Heures hors du fuseau du lieu** (avertissement `#parcoursWeatherOffset`,
`offsetMismatch`) : les heures des étapes sont reconstituées dans le décalage
résolu du parcours (`resolveUtcOffset` : réglage manuel, EXIF des photos,
traces, et en dernier repli le fuseau DE L'ORDINATEUR) alors que chaque
relevé porte le nom du fuseau du lieu (`cell.timezone` — la vérité terrain).
En voyage à l'étranger avec seulement des traces, le repli donne les heures
murales de la maison : la météo et la lumière sont lues à des heures
décalées. La section compare donc, journée par journée, le décalage du lieu
(`zoneOffsetMinutes` — le vrai décalage À CETTE DATE, évalué à midi UTC,
heure d'été comprise) à `utcOffset.forDay(date)` : différence non nulle → la
journée est signalée (« Heures à vérifier : le …, le lieu est à UTC+10 mais
le parcours à UTC+2 — … », « (et n autres journées) » au-delà d'une), avec un
bouton qui ouvre la carte « Traces GPS » (`revealSection('tracks')`), où vit
le réglage « Heure locale des traces ». Limites et choix :
- la comparaison se fait sur la première étape non dérivée de la journée
  ayant un relevé — une journée traversant plusieurs fuseaux n'est vue que
  par elle ; sans relevé, sans fuseau ou sans résolution par journée, pas de
  comparaison (l'avertissement n'apparaît donc qu'avec la météo activée et
  les relevés arrivés) ;
- le réglage manuel ne dispense PAS de l'avertissement : c'est un conseil de
  vérification, pas une erreur — l'utilisateur peut avoir une raison
  (appareil photo resté à l'heure française).
Relevé : `weather.offsetMismatch` — null ou `{ days: [{ date,
parcoursMinutes, placeMinutes, timeZone }], text }`. Changer le décalage
reconstruit la chronologie sans redemander la météo : les clés des relevés
(position arrondie et date) ne portent pas l'heure.

**Ambiance animée** (`parcours_ambience.mjs` pur, `parcours_ambience_draw.mjs`
sans DOM), peinte par la couche `parcours-head`, donc aussi en vue 3D et dans
la vidéo :
- sous le géocacheur (`drawGround`) : voile gris du ciel chargé — il fait
  ressortir pluie et neige sur un fond clair —, ombres de nuages, brume,
  éclaboussures ; par-dessus lui (`drawAir`) : pluie, neige, éclairs. Photos,
  fiches et cartons restent au-dessus ;
- **sans état ni hasard** : la position d'une goutte est une fonction du temps
  de la vidéo (`noise` pour le tirage). Une capture image par image, une
  pause ou un saut redonnent la même image — ne jamais y introduire
  `Math.random` ni l'horloge ;
- tailles en pixels CSS × `ratio`, nombres par surface CSS (plafond
  `MAX_ITEMS`) : même densité dans l'aperçu et en haute résolution ;
- la pluie penche selon le vent réel (composante est-ouest), moyenné sur tout
  le passage : un vent changeant en cours de route ferait sauter les gouttes ;
- fondu de 0,9 s d'un temps à l'autre ; rien sous les cartons d'ouverture et
  de fin, sur la vue d'ensemble ;
- éclairs : deux pulsations au plus toutes les 3,6 s (seuil gênant : trois par
  seconde). Mouvement réduit : pluie et neige figées, ni éclair ni
  éclaboussure, en aperçu seulement.

**Lumière de l'heure** (`light`) : hauteur du soleil calculée sur place
(`sunPosition`) d'après l'instant UTC du relevé et la position de l'étape —
juste en toute saison et à toute latitude. `lightAt` en tire une teinte dorée
du côté du soleil (atténuée sous un ciel couvert), puis la nuit, où une lampe
éclaire les abords du géocacheur. Entre deux journées, l'heure saute du soir au
matin : la hauteur du soleil, elle, glisse. Le voile de la nuit entre deux
journées et celui-ci ne s'additionnent pas (le plus fort gagne). En vue 3D, le
canevas ne peint pas de lumière : `lightClockAt` convertit la hauteur du soleil
en heure d'une journée type, lue par l'éclairage de la carte (`lightingAt`,
réglage « éclairage » de la vue 3D). Sans relevé (service injoignable,
correction seule), pas de lumière.

« Voir un passage » lit depuis le passage le plus parlant (`showcaseQ`).
Relevé : `weather.scene` (`layers`, `light`, `items`, `flash`, `still`), null
quand rien n'est peint ; `view3d.lightClock`.

**Parapluie** (`umbrella`) : le géocacheur l'ouvre sous la pluie, la neige ou
l'orage, à une étape, à pied ou à vélo ; il le ferme en véhicule et entre deux
journées (`umbrellaAt`, ouverture de 0 à 1). Indépendant de l'ambiance : il
marche aussi avec `ambience: 'none'`. Relevé : `weather.umbrellaOpen`.

**Températures ailleurs sur la page** — trois affichages réglés chacun à sa
place, sans effet tant que la météo du parcours est coupée (les réglages le
disent : `[data-weather-off-hint]`). Tous suivent `temperature_unit` ; seule
l'échelle de couleur, définie en Celsius, ne change pas :
- **fiche des caches** : élément `weather` de `points.parcours_info` (décoché
  par défaut), icône du ciel et température à l'heure de l'étape ;
- **trait** : `trail_color_by: 'temperature'`, sur une échelle fixe de −10 à
  35 °C (`TEMPERATURE_SCALE`) : une même couleur vaut la même température d'un
  parcours à l'autre. Le trait joué (terminé ou en cours) et la ligne 3D sont
  segmentés en chemin comme décrit plus haut ; sans relevé ou pendant la nuit,
  la couleur ordinaire sert de repli. Le géocacheur garde la température à sa
  position courante. La ligne du plan au repos reste à la moyenne arrondie du
  départ et de l'arrivée (`legTemperatures`). La case `temperature_legend`
  ajoute l'échelle et la température courante en bas à gauche de la lecture ;
- **Stats** : courbe `temperature` (docs/panneaux-stats.md § Page Parcours).

La météo arrive après le premier rendu et change avec une correction : tout ce
qui met ces valeurs en cache doit porter `weather.revision()` dans sa clé.

### Images

L'onglet **Images** (2026-12-09) pose les mêmes images que sur les autres
pages (avatar, logo, blason…), liste propre `images.parcours_items`,
dessinées dans l'aperçu et dans la vidéo. Le planing (« Apparaît / Disparaît
») se compare en quanta (`parcours_images.mjs`, pur) : une date du voyage
tombe au début de sa journée (nuit comprise, premier jour dès le départ), un
jalon « par trouvailles » au quantum de la Ne trouvaille ou étape Lab, au
quantum près — « de la 2e à la 4e trouvaille » marche dans une seule
journée. Dates des jalons, avertissement et « Jour affiché » de l'onglet
lisent les vraies dates ; repères d'apparition sur la barre de chronologie.
Détails : docs/images.md § Page Parcours.

### Barre de chronologie

La barre commune (`timeline_bar.js`, bouton `#btnTimelineBar`) compte en
jours du moteur, donc ici en quanta sur des dates fictives. Le moteur de la
page lui passe un crochet `timelineBar` (`PARCOURS_TIMELINE_BAR` de
parcours_data.js, contrat dans lifecycle_engine.mjs) qui remplace ce qui
supposait de vraies dates :

| | Page principale | Parcours |
|---|---|---|
| Piste | plage + marges grisées | le parcours entier, sans marges |
| Histogramme / courbe | trouvailles par jour, cumul | arrivées aux étapes par quantum (Labs empilés), étapes atteintes (`barSeries`) |
| Repères de fond | débuts d'année | nuits en bandes, « Jour n » ; journée unique : heures pleines, sauf heures masquées ou en tranches (`barTicks`) |
| Repères du haut | trouvailles rondes, DNF, poseur, images | DNF, photos d'une étape (carré ambré, au début de la première) |
| Bouts, étiquette, bulle | dates | vraie date et heure ; bulle : jour, étape / trajet (mode, km) / nuit, total en étapes et km |
| Bornes tirables, clic droit | oui | non (`rangeEditable: false`) |
| Pg.Préc / Pg.Suiv | un mois | journée suivante / précédente (arrivée à sa première étape) |
| Molette | un jour par cran | 5 quanta (½ s) par cran |

Le survol de la piste (hors geste et enregistrement) entoure d'un halo le
point de l'étape visée sur le plan — destination du trajet sous le
pointeur, étape atteinte sinon — via le crochet `hoverAt` de l'adaptateur
(optionnel : les autres pages ne l'ont pas). Le sens inverse, survol d'une
ligne de la liste → halo sur le plan, existait déjà.

Ctrl+← / → saute d'une arrivée à l'autre ; le saut lui-même est celui de
toutes les pages (`seekAnimationToDate`, aperçu ouvert en pause). L'étiquette
au curseur (date, heure, étapes, instant de la vidéo) a une largeur fixe sur
cette page : sa longueur varie d'une étape à l'autre et la piste se
décalait sous le pointeur. Elle tient sur deux lignes (« date · heure »,
puis étapes et instant de la vidéo — saut de ligne posé par
`barPositionText`, `white-space: pre-line`), 14em au lieu de 22em, et les
bouts sont courts (la date seule sur plusieurs journées, l'heure seule sur
une journée) : en panneau latéral, la piste n'avait plus que ~190 px sur
une barre de 890 px (452 px depuis le 2026-11-23). Une barre étroite
(< 520 px) remet l'étiquette sur une ligne et masque les bouts. Les
étiquettes de la piste (journées ; années sur la page principale) ont un
liseré de la couleur du voile, lisibles sur une barre de l'histogramme.
La série et les repères sont mémoïsés sur
`timelineRevision` (incrémenté à chaque chronologie) et le réglage des
heures.

### Chapitres de la vidéo

Une vidéo de parcours sur plusieurs journées porte un chapitre par journée
(`parcours_chapters.mjs`, côté serveur `video_chapters.py`) :

- **Bornes.** Un chapitre commence avec la nuit qui précède sa journée
  (`timeline.days[i].startQ` : trajet de nuit et carton « n jours plus
  tard » inclus, comme dans la chronologie) ; le premier commence à 0 s et
  couvre le carton d'ouverture.
- **Instants relevés, pas recalculés.** `parcoursStep` note l'instant
  vidéo (`recordingVideoTimeMs` de mapgl.js : images capturées ÷ fps en mode
  images, temps actif en MediaRecorder) au premier pas qui atteint chaque
  borne. Pré-roll, pauses et images de caméra sont ainsi comptés tels qu'ils
  sont dans le fichier. Le ralentissement MediaRecorder est retiré à l'envoi
  (`serverNormalizationFactor`). Un aperçu ne note rien.
- **Envoi.** Champ `chapters` (JSON `[{start, day, date}]`, date déjà
  formatée) de `/start_create_video` et de `/process_recorded_video` ;
  moins de deux chapitres : rien. `parse_chapters` écarte toute entrée mal
  formée sans faire échouer l'export.
- **Dans le MP4.** Tous les chapitres, quelle que soit leur durée : fichier
  de métadonnées ffmpeg passé en entrée (`-f ffmetadata`, `-map_chapters`)
  dans l'encodage existant, sans passe de plus. Titres « Jour n — date »
  traduits côté serveur. Lus par VLC, mpv… ; `video_validator.py` les
  rapporte (`chapters`).
- **Pour YouTube.** `<vidéo>.youtube.txt`, à côté du MP4, et bloc
  « Copier pour YouTube » de l'écran « Vidéo prête ». YouTube ignore toute
  la liste si un chapitre dure moins de 10 s ou s'il y en a moins de
  trois : une journée trop courte rejoint la précédente (« Jours 3 à 4 »),
  la première rejoint la suivante ; sous trois chapitres, pas de fichier
  et l'écran le dit. La suppression d'une vidéo (« Dernières vidéos »)
  emporte son `.youtube.txt`.

Relevé : `getParcoursSnapshot().chapters` (journal de la dernière capture,
ms bruts) et `timeline.dayStartQ`.

### Fiche des caches (`points.parcours_info`)

Nom, numéro d'étape (« 3/12 », `index`/`stepTotal` de la reconstruction),
D/T, code GC, type, taille, date de pose, indication de coordonnées
corrigées, propriétaire, points favoris reçus par la cache
(`favoritePoints`) et trouvailles de la cache (`foundCount`) d'une étape,
**au choix**, avec la météo de l'étape (douze cases ; rien de coché = rien
d'affiché). Trois
préréglages cochent un ensemble cohérent : « Minimal » (nom seul),
« Standard » (nom, D/T et points favoris reçus — les défauts) et
« Complet » (les douze éléments) ; ils ne changent ni « Lieux et bases »
ni le nom sur deux lignes, et une combinaison modifiée à la main n'est
plus marquée comme préréglage. Bloc du thème
`points.parcours_info` (`parcours_info.py`, copie `parcours_info.mjs`, table
comparée via `tests/fixtures/parcours/parcours_info.json`), sous-onglet
Style › Fiches propre à la page (`menu_info_parcours.html`,
`parcours_info_ui.mjs` ; « Tout réinitialiser » en bas remet tous les
réglages de la fiche aux défauts après confirmation, là où le « Par
défaut » des couleurs ne touche qu'aux couleurs). **Coupée par défaut** (`near` et `fixed` à
`none`) : un thème antérieur garde son rendu. L'interrupteur « Afficher la
fiche » en tête du sous-onglet (`#parcoursInfoOn`) n'est pas une clé du
bloc : le couper pose `near` et `fixed` à `none`, le réenclencher restaure
la dernière configuration active de la session (temporaire à côté de la
cache à défaut). Sous les emplacements, une aide courte par mode choisi
(temporaire, permanent, cartouche) remplace l'ancien pavé commun ; la
durée minimale est signalée sans effet en permanent sans cartouche.

- **Contenu** (`infoContent`) : un élément inconnu est omis — Lab sans D/T
  ni propriétaire ni code. La fiche d'un DNF porte toujours le marqueur
  « DNF » en tête de ses faits (pastille en carte, texte gras ailleurs) :
  ce n'est pas un élément coché — sans lui, elle se lirait comme une
  trouvaille. La taille et la date de pose viennent du My
  Finds, la fiche relue par « Compléter depuis geocaching.com » primant
  quand elle les porte ; l'indication « coords corrigées » n'apparaît que
  quand la position affichée est identifiée comme telle (fiche relue ou
  position corrigée connue), jamais pour une position simplement saisie ou
  déplacée à la main. Les points favoris reçus et les trouvailles de
  la cache sont les totaux relevés à la collecte par « Compléter depuis
  geocaching.com », jamais estimés au jour du passage ; ils restent
  inconnus sans cette collecte. Quand l'un de ces chiffres est demandé
  alors qu'il manque sur des caches du parcours reconstruit, l'onglet
  affiche un bandeau avec leur nombre — par cache unique, Labs, lieux,
  bases et étapes exclues ignorés — et un accès direct à la section
  « Compléter depuis geocaching.com » de l'onglet Données ; il disparaît
  dès que les cases n'en demandent plus ou que les étapes rechargées ont
  leurs chiffres. Lieux et bases n'ont pas de fiche sauf si
  « Lieux et bases » est coché (`places`) : le nom seul la compose
  — en temporaire un lieu visité devient l'étape en cours (et coupe la
  fenêtre de la cache précédente), en permanent ils participent comme les
  caches (le filtre du permanent, qui vise les caches, les écarte dès
  qu'il est actif).
- **Réglage par étape** (`infoCard` de l'ajustement, sélecteur « Fiche »
  de la bulle de l'étape, migration v27) : « Jamais » (`hide`) — jamais
  de fiche, quel que soit le mode (le contenu est vide, donc ni temporaire,
  ni permanent, ni survol, ni cartouche) ; « Prioritaire en permanent »
  (`force`) — en permanent, passe outre le filtre et posée en priorité
  juste après l'étape en cours, recouvrant au besoin comme elle, sans
  effet hors du mode permanent (la bulle le rappelle) ; « Normale » (null)
  suit les réglages, et l'effacement retire la ligne d'ajustement. À la fiche (design `card`) : numéro d'étape (couleur d'accent,
  en tête), D/T, PF reçus (cœur) et trouvailles (coche) sur la ligne des faits,
  code, type, taille, date de pose, coords corrigées et propriétaire sur la
  ligne discrète, séparés de « · » —
  jamais doublé ni en tête sur les designs à ligne unique. Le nom est
  tronqué de « … » à la largeur de la fiche, ou coupé aux mots sur deux
  lignes (`two_lines` — seule la seconde est tronquée ; l'étiquette reste
  d'une ligne par nature).
- **À côté de la cache** (`near`) : `current` (« temporaire ») = la
  dernière étape comptée atteinte, de son arrivée jusqu'à son départ et au
  moins `duration` s d'écran (converties en quanta par `msPerDay`), coupée
  à l'arrivée de la suivante (`infoAlpha`, `currentInfo`) ; `all`
  (« permanent ») = toutes les étapes atteintes, passant le filtre réglé
  (`filter` : toutes, celles où le joueur a donné un point favori, ou D/T
  au moins au seuil `filter_dt` — `infoFilterPass` ; l'étape en cours, l'étape
  survolée et la fiche d'exemple du sous-onglet passent toujours).
  Placement glouton sans
  chevauchement (`placeInfoLabels` : droite, gauche, dessus, dessous, puis
  les quatre diagonales) par priorité — étape en cours toujours posée
  (`force` : la place qui recouvre le moins, ramenée dans l'image si elle
  en sortait — jamais hors cadre), puis de la plus récente à la plus
  ancienne ; les fiches sans place sont masquées (`hidden` du relevé). Obstacles : pastilles des étapes, cartouches HTML
  de la carte (titre, ligne d'infos, légende), panneaux Stats, images et
  pastille météo — tout ce qui est peint par-dessus la carte. Les **miniatures des
  photos** (vignettes posées sur la carte, médaillons, vignettes au repos
  dans la bande — `isMiniatureCard` de parcours_play.mjs) sont des
  obstacles souples (`soft`) : évitées quand une place libre existe,
  jamais cause de masquage — faute de mieux, la fiche prend la place qui
  les recouvre le moins. Ordre de dessin : éclairs et miniatures, puis
  fiches, puis photos montrées ou en mouvement (la carte postale reste
  au-dessus des fiches). Dans une pile, seule la plus
  récente garde sa fiche. L'étape en cours la pose au-delà de l'anneau et
  du géocacheur (`ring`), avec un trait de rappel. Le placement est
  **stable d'une image à l'autre** : chaque fiche retient son côté
  (`memory` de `placeInfoLabels`, clé = étape) et ne le quitte que s'il ne
  tient plus — sinon les fiches changeraient de côté à chaque mouvement de
  caméra. Apparitions et disparitions en **fondu** de 0,3 s
  (`createInfoVisibility` : une fiche qui perd ou regagne sa place ne
  saute pas ; celle qui disparaît finit son fondu à sa dernière place,
  sans trait de rappel, depuis l'opacité qu'elle avait — une fiche
  temporaire en fin de fenêtre, déjà éteinte, ne ressurgit pas). Le temps
  des fondus est celui de la chronologie en lecture, pause et
  enregistrement (déterministe pour la vidéo image par image), l'horloge
  réelle au repos — où le rendu est redemandé tant qu'un fondu n'est pas
  fini. Un saut en arrière fige l'état (tout net, pas de fiche fantôme) ;
  lecture réduite : fondus nuls. Le relevé `near`/`hidden` ne voit que le
  placement de l'image (les fiches en fondu de sortie n'y figurent pas).
  En permanent, le sous-onglet Style › Fiches signale le nombre de fiches
  actuellement masquées faute de place — au repos comme pendant la lecture —
  et suggère les leviers utiles (taille, filtre, nom sur deux lignes) ;
  l'avertissement suit le placement en direct et disparaît hors du mode
  permanent ou dès que tout tient.
- **Ailleurs** (`fixed`) : cartouche de l'étape en cours (même fenêtre que
  le temporaire), 1,3× plus grand, en haut, en bas ou dans un coin ;
  `clearFixedPosition` le décale sous (en haut) ou au-dessus (en bas) des
  cartouches HTML, des images, des panneaux Stats et de la pastille météo
  qu'il chevaucherait — à côté quand leur pile prend toute la hauteur — et
  le borne dans l'image : même décalé par plusieurs d'entre eux ou trop
  large, il reste visible, quitte en tout dernier recours à recouvrir ce
  qu'il évitait. L'agrandissement
  est réduit quand le cartouche dépasserait la largeur de l'image
  (`fixedInfoScale` : long nom, grande taille, vidéo verticale).
- **Au repos** (couche du plan, postrender) : permanent = toutes les
  étapes seules à leur place (une pile fermée n'en a pas, son éventail
  oui) ; temporaire = l'étape survolée, sur la carte ou dans la liste.
  **Sous-onglet Style › Fiches ouvert** : une vraie fiche d'exemple est
  épinglée sur l'étape la plus proche du centre de la vue — même fiche
  coupée, pour juger les réglages tout de suite — et le survol d'une
  autre étape montre la sienne (en permanent, tout est déjà visible).
  Si un cartouche est réglé, cette même étape le montre net à la place
  choisie, avec l'agrandissement, l'évitement des cartouches et panneaux et la
  réduction de largeur de la lecture : position, taille, design, couleurs
  et collisions se règlent sans lancer la lecture. L'étape épinglée est
  gardée tant qu'elle reste visible à l'écran, pour ne pas sauter d'étape
  en étape au fil du panoramique ; les exemples disparaissent dès que le
  sous-onglet — ou l'onglet Style — est quitté.
- **Design** (`parcours_info_draw.mjs`, canevas, filmé) : `tag` (une
  ligne en pilule), `card` (nom, D et T en pastilles, PF reçus, propriétaire,
  barre d'accent), `banner` (fond à la couleur d'accent, texte contrasté),
  `text` (texte seul, liseré de la couleur du fond) ; police (piles de
  `name_labels.mjs`), taille, couleurs du texte et du fond (grisées en
  bandeau, dont le fond est l'accent et le texte contrasté ; appliquées
  pendant le choix au nuancier), opacité,
  accent « couleur de l'étape » (`paintOfStop`) ou fixe. Fondu de 0,3 s
  (et glissement du cartouche), sans mouvement en lecture réduite — borné
  au quart de la fenêtre de l'étape : une fenêtre courte (étapes
  rapprochées, la suivante coupe la durée réglée) garde une fiche nette à
  l'opacité pleine sur sa moitié centrale au lieu de clignoter sans
  jamais s'afficher franchement. Les vignettes des designs dessinent une
  fiche d'exemple avec les réglages courants : l'échelle y est constante,
  calée pour que la taille maximale (28 px) remplisse la vignette — la
  taille réglée s'y juge donc (petite taille, petite fiche) — et le fond
  stylisé porte une bande sombre en partie droite, pour juger contraste
  et opacité comme sur un fond satellite ou un thème sombre. Pour la
  fiche et l'étiquette, un avertissement apparaît quand le texte — sa
  ligne discrète comprise — n'atteint pas 4,5:1 sur ces fonds clair et
  sombre de référence compte tenu de l'opacité du fond ; il invite à
  changer de couleur ou à augmenter cette opacité.
- **Bitmap par fiche** (`infoSpriteOf`, parcours_play.mjs) : chaque fiche
  est dessinée une fois dans un canevas hors écran — ombre portée
  comprise — puis copiée par `drawImage` à chaque image ; le fondu est
  rendu par `globalAlpha` à la copie et le trait de rappel est repeint à
  part. Sans cela, le `shadowBlur` des designs fiche et étiquette serait
  recalculé jusqu'à 80 fois par image (mesure jetable, 600 dessins d'une
  fiche complète à densité 2 : 235 ms en direct contre 1 ms en copie,
  2026-11-27). Mesures et bitmaps partagent le même cycle de vie
  (`ensureInfoMemo`) : invalidés ensemble au changement de réglages, de
  densité ou de police — y compris une webfont arrivant après coup
  (`fonts.ready` et `loadingdone`, comme overlay_canvas.js, avec
  redessin). En enregistrement image par image, les obstacles (titre,
  ligne d'infos, légende) sont relus à chaque image au lieu du cache de
  250 ms : le placement de la vidéo suit exactement l'aperçu.

Relevé : `getParcoursSnapshot().info` — `settings`, `play` (`current`,
`near`, `hidden`, `fixed`, `alpha`, `size` de la dernière image) et `rest`
(`near`, `hidden`, `hover`, `preview` — clé de la fiche d'exemple épinglée
ou `null`). Tests : `tests/test_parcours_info.py`,
`tests/js/parcours_info.test.mjs`, `test_stop_owner_for_the_cache_card` de
test_parcours_api.py, e2e `tests/e2e/parcours-info.spec.mjs`.

### Finitions (lot 7)

Réglages de la section « Lecture » de l'onglet Animation & vidéo (sous-onglet
« Rythme » ; caméra, cadrage et géocacheur dans le sous-onglet
« Caméra »), lus à chaque image : ils s'appliquent aussi en pleine lecture.

**Caméra** (`parcours_camera.mjs`, réglage « Caméra », défaut « Suit le
géocacheur ») :
- deux pistes précalculées une fois par chronologie et par taille de vue
  (un échantillon par demi-quantum, interpolées entre deux) ;
- centre : la position du géocacheur (`headAt`), lissée par une gaussienne
  (σ = 4 quanta), plus une avance dans le sens de la marche (le déplacement
  de 3 quanta, au plus 30 % du demi-écran). La caméra suit le chemin et
  ne part pas avant le géocacheur ;
- zoom : ce que le géocacheur parcourt de 0,4 s avant à 0,8 s après doit
  tenir dans 70 % du demi-écran (900 m de côté au moins, zoom 16 au plus).
  Un rezoom de moins de 6 s n'a pas lieu (fermeture du besoin de zoom :
  maximum puis minimum glissants sur 6 s, signal prolongé par ses bords) :
  en road trip, une étape — même avec photos ou deux ou trois caches
  proches — garde le cadre de la route au lieu de zoomer puis dézoomer ;
  une balade plus longue entre deux trajets garde son cadre serré. Seuls
  les trajets (nuits comprises) bordent un creux comblé : la vue
  d'ensemble du début et de la fin n'en est pas un, la descente du carton
  d'ouverture va donc jusqu'au départ même si la première balade est brève.
  Le dézoom est tenu 1,5 s avant de rezoomer (une balade garde un seul
  cadre, pas un par cache), la vitesse est bornée à 2,5 niveaux/s (le
  dézoom d'un long trajet ou de la nuit commence donc un peu avant le
  départ), puis le tout est lissé (σ = 4 quanta, résolution en logarithme) ;
- après la dernière étape, la vue d'ensemble (85 % du demi-écran) est une
  cible comme une autre ;
- le géocacheur est enfin gardé à 40 px du bord au moins (filet de
  sécurité, normalement inutile) ;
- cadrage (réglage « Cadrage », `parcours_playback.framing`) : « Équilibré »
  par défaut ; « Serré » vise une emprise ×0,7 et « Large » ×1,5 — les
  pistes sont recalculées avec l'emprise multipliée (`frame`), le
  dézoom tenu, la vitesse et le plancher de zoom restent tels quels. Sans
  effet en caméra fixe (le réglage est alors grisé).

Les constantes de temps de la caméra (lissages, fenêtres, maintien de
dézoom, vitesse de zoom) sont lues en **temps écran** : `msPerDay` les
convertit du rythme naturel vers le rythme courant — une durée imposée
accélère le contenu sans accélérer la caméra, le confort (2,5 niveaux/s,
σ = 0,4 s) vaut à tous les rythmes.

Avant le 2026-11-18, la caméra lissait des cadres par segment (le trajet
entier, l'étape) : elle partait vers le trajet suivant pendant l'arrêt
(jusqu'à 230 px par image), restait fixe pendant que le géocacheur
traversait l'écran, et le zoom pompait d'une cache à l'autre (jusqu'à
7,8 niveaux/s). Jusqu'au 2026-11-23, le seul maintien de 1,5 s ne
couvrait pas une étape entre deux trajets en voiture (1,2 s d'arrêt, dézoom
du trajet suivant anticipé par la vitesse bornée) : un aller-retour de zoom
par cache, 16 changements de sens sur un road trip de 10 étapes, plus de
70 niveaux parcourus en 80 s avec des grappes de caches. Les réglages sont dans `CAMERA_DEFAULTS` ; les tests
(`tests/js/parcours_camera.test.mjs`) vérifient ces critères de confort.

La pose ne dépend que de la position du moteur : aperçu, saut et vidéo image
par image cadrent pareil. `mapgl.js` appelle le crochet `camera` après
`frameVars`, dans le pré-rendu. La vue posée s'applique donc à l'image
suivante : en capture image par image, `leadMs` (une image) la fait tomber
sur la bonne, comme la piste de caméra du mode principal.

Les tuiles de la suite sont demandées d'avance (`prefetchBasemapTiles`, pose
1,5 s plus loin, une fois par seconde d'écran). Glisser ou zoomer la carte
pendant la lecture suspend la caméra — y compris pour un saut en pause, qui
la respecte. Tout changement de vue que la caméra n'a pas posé elle-même
suspend pareil (`change:center`/`resolution`/`rotation` de la vue, hors
drapeau `applyingPose`) : double-clic, pincement, clavier, maj+glisser ou
tout recadrage extérieur comptent donc aussi, sans énumérer les gestes. Un
bouton flottant « Reprendre le suivi » apparaît alors sur la carte : le
clic lève la suspension et recale la vue tout de suite sur la pose du point
courant. Sinon la suspension tient jusqu'à la lecture suivante ; à la fin,
la vue d'avant la lecture revient, sauf si l'utilisateur a repris la main.

Un saut en pause (barre de chronologie, Ctrl+flèches, « Voir sur la carte »
d'une photo) pose la vue sur la pose de la piste au point visé : le
géocacheur ne part pas hors écran. Le `begin` du moteur, rappelé alors qu'il
tourne encore, ne réécrit ni la vue gardée pour la fin ni la suspension —
`seekAnimationToDate` pose la vue via le crochet `camera` du moteur.

« Lire depuis ici » (`playFromQ`) démarre ou reprend la lecture à un quantum
donné : bouton de chaque ligne d'étape et de chaque en-tête de journée (la
journée repart de sa nuit, carton « Jour n » compris), et entrée de la bulle
d'étape sur la carte. Depuis le repos, l'aperçu démarre en pause
(`startPausedPreview`), saute au point visé puis reprend ; en cours de
lecture ou en pause, même saut puis reprise. En enregistrement, refus : la
vidéo se joue toujours depuis le début.

Pendant la lecture, la liste suit : la dernière étape atteinte
(`lastStopReached`, dichotomie sur les quanta) porte la classe
`is-playing` et est amenée en vue (`markPlaying` de
parcours_stops_panel.mjs, appelé par `step` et par `begin` — un saut en
pause ne rappelle que `begin`, état de la veille). La marque reste en
pause, disparaît à la fin de la lecture ; une journée repliée le reste.
Relevé : `listPlaying` de `getParcoursSnapshot()`.

**Nuit et cartons** (réglage « Nuit et carton », défaut : oui) :
- le carton d'ouverture (`openCardAt`) lance la lecture : `openCardQ`
  (30) quanta de carton — nom du parcours, ses dates (`formatRange`) et
  son bilan (étapes, distance, journées) — posés sur la vue d'ensemble du
  parcours (la caméra la vise comme à la fin), puis `openDescentQ` (15)
  quanta de descente vers le départ, à la vitesse de zoom bornée — elle
  se poursuit dans la première étape si l'échelle du parcours l'exige.
  « Jour 1 » prend le relais pendant la descente (`dayCardAt` attend la
  fin de `openCardQ`). Carton en plancher, descente élastique sous durée
  imposée. Cartons inactifs : rien d'ajouté, l'intro reste `introQ` ;
- la nuit assombrit la carte en cloche (`nightLevelAt` : 30 % de la nuit
  pour monter, 30 % pour redescendre ; voile bleu nuit à 50 % au cœur) —
  rien quand le trajet entre les deux journées a son mode (voir « Trajet
  entre deux journées ») ;
- le carton « Jour 2 » et la date longue (`dayCardAt`), pour un parcours
  de plusieurs journées :
  - le premier dès la fin de l'ouverture ;
  - les suivants du quart de la nuit jusqu'à 6 quanta après la première
    étape du jour, avec un fondu de 3 quanta ;
  - après des journées sautées, « n jours plus tard » précède la date
    (`dayStats().gapDays`) — l'ellipse se lit aussi dans la durée de la
    nuit, allongée d'autant ;
  - une troisième ligne donne le bilan de la journée (`dayStats`) :
    étapes comptées et km parcourus dans la journée (le trajet de nuit
    qui l'amène n'y compte pas) ;
- le carton final de synthèse (`endCardAt`), pour tout parcours : nom du
  parcours, étapes, distance et journées ; `endCardQ` (24) quanta de
  clôture ajoutés après l'outro quand les cartons sont actifs, fondu de
  3 quanta aux deux bouts.

**Cartons** (sous-onglet Style › Cartons, bloc du thème
`points.parcours_cards`, `parcours_cards.py` / `parcours_cards.mjs`) : ce
que dit chaque carton et son apparence. Leur présence reste le réglage de
lecture « Nuit et carton » (`day_cards`) — le bloc n'ajoute ni ne retire de
temps à la chronologie ; l'onglet signale quand ils sont coupés et mène au
réglage.

- Contenu, carton par carton : ouverture (nom, dates, bilan, photo
  favorite, ligne libre `open_text`), journées (« Jour n », date, « n jours
  plus tard », météo — `day_weather`, voir « Météo » —, lever et coucher du
  soleil — `day_sun` —, bilan de la
  journée, photo), fin (nom, dates — décochées par
  défaut —, bilan météo du voyage — `end_weather`, parcours de plusieurs
  journées —, bilan, mosaïque, ligne libre `end_text`). Le bilan compte au
  choix étapes, distance, journées (`stats_*`, communs aux trois ; jamais
  de journées dans celui d'une journée). Lignes libres : une ligne, blancs
  réduits, 80 caractères. `cardLines` retire les lignes décochées ou vides
  et fait remonter les suivantes : la première prend le style du titre
  (30 px), la deuxième du sous-titre (17 px), les autres du détail (13 px).
  Le relevé `scene.openCardText` / `cardText` / `endCardText` porte
  `lines` et les alias `title`, `subtitle`, `detail` (troisième ligne et
  suivantes jointes). Les photos décochées ne sont ni dessinées ni
  attendues avant une capture (`cardPhotoIds`), leur choix
  (`scene.cardPhotos`) ne change pas.
- Apparence : par défaut (`follow_info`, rendu d'avant le bloc), design,
  police et couleurs de la fiche des caches (`cardAppearance` — étiquette
  et fiche deviennent l'encadré ; l'accent « couleur de l'étape » ne se
  résolvant pas sans étape en cours, c'est la couleur d'accent fixe).
  Sinon les leurs : `box` (encadré arrondi), `banner` (fond d'accent, texte
  contrasté), `band` (bande sur toute la largeur, filets d'accent), `text`
  (liseré de la couleur du fond), police, couleurs, opacité. Couper la
  reprise copie l'apparence de la fiche (`cardsFromInfo`) : l'image ne
  change pas. Dans les deux cas : taille (60-160 %), position (`top` au
  tiers haut — place d'avant —, `center`, `bottom` ; en caméra suivie,
  `center` recouvre la tête du géocacheur, que la caméra garde au milieu :
  les thèmes d'exemple l'évitent), titre à l'accent
  (sauf bandeau), titre en majuscules. Une ligne trop large pour l'image
  est coupée d'une ellipse. Relevé : `cards.settings` et `cards.look`
  (apparence effective) de `getParcoursSnapshot()`.
- L'aperçu de l'onglet figure une carte de 1 100 px de large ; les photos
  favorites du parcours ouvert y sont des cadres gris. Son canevas est
  borné (44rem de large, 40 % de la hauteur de fenêtre en 16:9) et
  redessiné quand sa taille change ; dans un panneau large (conteneur
  ≥ 52rem), il passe à gauche des réglages et reste collé sous la barre
  des onglets pendant leur défilement (`.parcours-cards-aside`, hauteur de
  `#panelToolbar` suivie par `--parcours-cards-sticky-top`). « Voir sur la
  carte » ouvre l'aperçu en pause au cœur du carton choisi
  (`cardPeakQ` : milieu de l'ouverture et de la fin, premier quantum
  pleinement visible du carton « Jour 2 » — ou « Jour 1 » pour un parcours
  d'un jour).

La planche de fin de journée (`day_recap`), elle, reste un effet de nuit :
voile sombre et titre blanc, quel que soit le thème.

**Tête** (réglage « Géocacheur », défaut : pictogramme) : un rond de la
couleur du trait et un glyphe Tabler (`ti-walk`, `ti-bike`, `ti-car`,
`ti-train`, `ti-ferry`, `ti-plane`, `ti-moon` — `MODE_ICONS` de
parcours_modes.mjs), lu dans la feuille de style et dessiné au canevas.
Le mode vient de `headModeAt` / `legTravelMode` (règle commune
`travelModeOf`, aussi utilisée par la ligne de trajet de la liste) :
- le mode imposé, quel qu'il soit — même sur une trace GPS ;
- celui de l'itinéraire ou de l'estimation ;
- sur une trace ou en ligne droite, déduit de la vitesse de l'horaire,
  entre le mode doux du parcours et la voiture : parcours à pied, moins de
  7 km/h à pied ; parcours à vélo, moins de 22 km/h à vélo ; au-delà en
  voiture, au-delà de 250 km/h en avion. Le vélo n'est jamais deviné dans
  un parcours à pied (une voiture en ville roule souvent sous 22 km/h), ni
  la marche dans un parcours à vélo ;
- en ligne droite au-delà de 150 km : l'avion ;
- à l'arrêt, le mode du trajet d'arrivée.

Sans police chargée, la tête redevient un point.

**Trajets estimés en pointillés** (option, désactivée par défaut) : un
trajet sans chemin connu (`!leg.path` : ni trace GPS, ni tracé prévu, ni
itinéraire, ni ligne brisée de points de passage) se dessine en tirets dans
le trait de la lecture.

**Crédits des itinéraires** :
- à l'écran, dans l'attribution de la carte (sources du plan et du trait) ;
- dans la vidéo, peints en bas à droite par la couche de la tête, car la
  capture ne compose que les canevas.

Ils n'apparaissent que si un trajet suit un itinéraire.

**Parcours suggérés** (`parcours_suggest.py`, carte « Nouveau parcours ») :
- centre habituel : la case de 0,5° qui compte le plus de journées de
  trouvailles. Une journée est placée à la médiane de ses trouvailles ;
- **séjours** : jours consécutifs à plus de 100 km de ce centre. Un ou deux
  jours sans trouvaille ne coupent pas le séjour ; il faut 3 trouvailles au
  moins ; un séjour est coupé à 92 jours ;
- **grosses journées** : 20 trouvailles ou plus hors séjour ;
- nom : la région si elle fait 60 % d'un séjour dans un seul pays (80 %),
  sinon le pays, sinon les deux pays principaux. La page y ajoute les dates.

Les six plus récents sont proposés, dans le
formulaire (replié derrière « Nouveau parcours » quand des parcours
existent) et dans l'état vide de la carte. Une suggestion disparaît quand
la moitié au moins de ses journées de trouvailles est déjà couverte par
des parcours enregistrés, quel que soit le parcours — depuis le 2026-12-25 :
avant, seule une plage strictement identique la masquait, et un jour de
plus ou de moins aux dates enregistrées la faisait réapparaître. Un clic remplit le formulaire
de création, en basculant sur l'onglet Données au besoin.

## Ajustements manuels (lot 3)

Dans l'onglet Données :
- **les flèches** d'une étape et **le glisser-déposer** dans sa journée
  fixent l'ordre de la journée : un rang pour chacune de ses étapes.
  Au clavier, **Ctrl/Cmd+↑ et Ctrl/Cmd+↓** déplacent la ligne qui porte le
  focus — toute la sélection si elle en fait partie, exactement comme les
  flèches affichées — et **Suppr / Retour arrière** exclut une étape
  excluable (geste annulable, jamais la suppression d'un lieu ou d'une
  base). Ces raccourcis sont inactifs depuis les champs du panneau, et le
  déplacement l'est aussi en vue filtrée, comme les boutons ;
- **un clic sur une étape** ouvre son panneau : heure épinglée (« Épingler »
  / « Retirer », ou l'Entrée dans le champ ; une heure estimée y est
  suivie de sa provenance),
  durée de visite (vide : durée estimée du type de l'étape),
  journée (logs datés du mauvais jour), « Exclure du parcours ».
  Pour un lieu, une base ou une géocache ajoutée à la main, le panneau
  édite en outre les champs du lieu : nom, journée, type, rôle et
  catégorie — plus, pour une base datée, la fin de sa plage (« Jusqu’au » ;
  « Cette journée seulement » = pas de fin) — et ses **coordonnées**
  (`coords_parse.mjs`, mêmes formats
  qu'au formulaire de création : décimal, « N 48° 51.502 E 002° 17.669 »,
  degrés-minutes-secondes), validées à l'Entrée ou à la sortie du champ ;
  une saisie illisible est marquée sans rien écrire, le champ vidé ne
  retire jamais la position. « Déplacer sur la carte » reste le recours
  au clic ;
- **le menu « Ajouter »** de la barre d'outils regroupe les trois créations
  (les entrées gardent les ids des anciens boutons, dont
  `#btnParcoursAddCache`) :
  - **« Poser un lieu ou une base sur la carte »** attend un clic sur la
    carte (Échap annule ; un point provisoire cerclé de pointillés marque
    l'endroit tant que le formulaire est ouvert), puis un petit formulaire :
    type, nom, journée, heure facultative, catégorie (parking, gare, port,
    aéroport, repas, point de vue, hébergement, ravitaillement,
    personnalisée à icône libre — une simple icône, sauf le parking, qui
    ouvre une boucle, et gare, port, aéroport, dont deux à la suite disent
    le mode du trajet : « De gare à gare »), et
    pour une base son rôle (départ et retour, ou une seule extrémité —
    partir d'un hôtel, dormir ailleurs). La fin d'une plage de journées ne
    fait pas partie du formulaire : elle se règle ensuite au panneau de la
    base (« Jusqu’au », ci-dessus) ;
  - **« Ajouter une géocache »** ouvre le même formulaire, type « Géocache
    trouvée » choisi, **sans position** : voir « Géocache ajoutée à la main »
    ci-dessous ;
  - **« Parking »** ouvre ce formulaire en mode lieu, catégorie parking
    déjà choisie, et propose les parkings indiqués dans les fiches de la
    journée ;
- **la recherche** (champ de la barre des étapes) filtre la liste sur le
  nom, le code GC, la clé ou l'adventure d'une Lab — casse et accents
  ignorés, frappe temporisée. Une journée sans résultat disparaît ; les
  autres sont dépliées et le réordonnancement y est masqué (inopérant dans
  une liste tronquée). Le compteur d'en-tête devient « k étapes sur n » ;
- **le filtre « à vérifier »** (bouton du champ de recherche,
  `filterReview`) ne garde que les étapes dont l'heure est déduite de la
  géographie seule (`stop.confidence === CONFIDENCE_GEO`). Combinable avec
  la recherche, mêmes règles de vue filtrée ;
- **la sélection multiple** (depuis le 2026-12-05, même grammaire que
  l'onglet Photos) : Ctrl/Cmd + clic ajoute ou retire une étape, Maj + clic
  ajoute la plage depuis le dernier clic (lignes visibles, d'une journée à
  l'autre), un clic simple vide la sélection et ouvre le panneau, Échap
  (focus dans la liste ou la barre) désélectionne ; « Tout sélectionner »
  du menu « ⋯ » prend les étapes de la vue (filtre compris, journées
  repliées incluses). Seules les étapes à ligne propre se sélectionnent
  (ni base, ni retour au parking, ni exclue) ; la sélection survit aux
  filtres et aux reconstructions, une étape exclue ou disparue en sort.
  **Au tactile**, un appui long (~500 ms, mouvement de plus de ~10 px
  annulé) sur une étape sélectionnable entre en mode sélection et la
  bascule ; tant que cette sélection tactile n'est pas vide, un tap simple
  sur une autre étape sélectionnable la bascule au lieu d'ouvrir son
  panneau (`touchSelectMode`). Le click qui suit l'appui long est étouffé,
  le menu contextuel natif et la sélection de texte sont empêchés sur les
  lignes — sur Android, ce menu peut devancer le minuteur puis annuler le
  pointeur : il y sert alors de reconnaissance du geste — et le
  glisser-déposer reste réservé à leur poignée. Dès que la
  sélection redevient vide, le tap redevient le clic normal ; un tap sur
  une base ou un retour au parking garde toujours ce comportement.
  Les lignes sélectionnées portent `.is-selected`, leurs points du plan un
  halo plus appuyé que le survol (`isSelectedFeature` de
  parcours_plan.mjs, lu par `haloOf` de parcours_paints.mjs ; une pile dès
  qu'un membre l'est). La barre `#parcoursStopsBulk` (collée en haut de la
  zone qui défile, reconstruite seulement quand ce qu'elle montre change)
  propose :
  - **« Déplacer vers… »** une journée : comme la liste « Journée » du
    panneau, `day` (null au retour à la journée d'origine) et `rank: null`
    — la reconstruction place les étapes ; un lieu ou une géocache
    ajoutée à la main change de journée par son lieu (une requête par
    lieu) : les dates d'avant des lieux entrent dans l'entrée composite
    du geste — rangs des caches et journées des lieux forment un seul
    Annuler, même sans aucun rang à écrire (sélection de lieux seule) ;
  - **« Trajet pour y aller… »** : le mode imposé (ou « Automatique ») du
    trajet qui MÈNE à chaque étape sélectionnée, depuis l'étape précédente
    de sa journée (base, retour au parking compris) — sélectionner une
    boucle et choisir « à pied » règle toute la boucle, approche comprise ;
    la première étape d'une journée n'a pas de trajet d'arrivée (liste
    grisée si aucune n'en a). Mêmes clés `leg:<départ>><arrivée>` que la
    ligne de trajet ; un ancien `legMode` posé sur l'étape de départ est
    converti au passage ;
  - **« Inverser »** : intervertit les positions des étapes sélectionnées
    dans chaque journée, fragment par fragment (voir « Inverser l'ordre »
    ci-dessous) — actif seulement si une journée au moins en compte deux ;
  - **« Exclure »** (étapes comptées hors lieux), « Tout sélectionner (n) »
    quand la vue en montre plus, « Désélectionner ».
  Les **flèches** et la **poignée** d'une étape sélectionnée (sélection
  d'au moins deux étapes) déplacent toute la sélection : chaque flèche
  fait passer chaque étape sélectionnée par-dessus sa voisine non
  sélectionnée, journée par journée (`selectionShift` — un bloc bouge d'un
  cran, une étape bloquée en tête bloque celles qui la suivent ; flèche
  grisée quand plus rien ne peut bouger) ; le glisser pose le groupe d'un
  bloc, dans l'ordre du parcours, au point de dépôt (`moveGroupTo`, d'une
  journée à l'autre comme `moveStopToDay`), lignes du groupe estompées et
  « n étapes » sur le repère d'insertion (`data-drop-label`). Une étape
  hors sélection garde ses flèches à elle seule. Ctrl/Cmd+flèche suit la
  même règle : sélectionnée, la ligne focus déplace le groupe ; sinon elle
  ne déplace qu'elle-même (`moveStopByKeyboard`, qui réutilise
  `selectionShift` et `arrowMove`).
  Les ajustements d'une action partent en un seul `PATCH /overrides` :
  un seul Annuler les défait tous ;

**Bascules locales en place.** Sur un power trail, reconstruire toute la
liste pour ouvrir un simple panneau coûte des dizaines de millisecondes.
Le clic qui ouvre ou ferme le panneau d'une étape, celui d'une ligne de
trajet et le chevron de repli d'une boucle modifient donc les lignes déjà
rendues : insertion/retrait du seul panneau (frère de la ligne d'étape,
enfants de la ligne de trajet), classes et `aria-expanded`, `hidden` des
membres de boucle, puis fermeture du menu de boucle ouvert et remise à
jour de la mise en avant carte (`applyPicked`) comme le ferait `render`.
Le trajet publie aussi `setPickedLeg`. Les nœuds ne bougent pas : le
focus reste naturellement dans la liste, sans capture/restauration de
défilement. Un Ctrl/Cmd+clic qui ne fait qu'ajouter ou retirer une étape
isolée suit la même voie (classe et marque accessible de la ligne,
`publishSelection` et `renderBulk`). En revanche, Maj+clic et les
transitions qui font entrer ou sortir une sélection multiple gardent le
rendu complet : le sens des flèches de chaque ligne sélectionnée change
alors (étape seule ou groupe), et une divergence vaudrait bug.

- **le menu « ⋯ »** de la barre d'outils regroupe les actions secondaires :
  « Tout sélectionner », « Tout plier / Tout déplier », « Exporter GPX » et
  « Réinitialiser les ajustements » — ce dernier masqué (son `<li>`) tant
  qu'il n'y a pas d'ajustement —, ainsi que la bascule « Masquer les
  trajets courts » (voir « Mode d'un trajet » : les lignes de trajet
  routine de moins de 0,5 km sortent de la liste ; item à état, coché
  quand l'option est active). Annuler / Rétablir, « Ajouter », le mode
  des trajets courts et la recherche restent dans la barre.

**Couverture d'Annuler / Rétablir** (boutons de la barre, Ctrl+Z /
Ctrl+Y ou Ctrl+Shift+Z ; 50 entrées, réinitialisée à l'ouverture du
parcours). Chaque geste forme une seule entrée, y compris les gestes
mixtes — une entrée composite `{ overrides, loops?, placeEdits? }` quand
l'ordre des étapes, les boucles et les journées des lieux bougent
ensemble (« Déplacer vers… », glisser-déposer groupé, liste « Journée »
du panneau d'une géocache ajoutée à la main). Sont couverts :
- les **gestes d'ordre** : flèches, glisser-déposer, inversions de journée
  ou de sélection, retour à l'ordre automatique, réinitialisation — l'état
  d'avant est rejoué comme des patches (répartition des retouches de
  trajets comprise) ;
- les **ajustements d'étape** : heure épinglée, journée, exclusion,
  durée de visite, position déplacée sur la carte, mode et points de
  passage des trajets — même mécanique, ce sont tous des overrides ;
- les **lieux** : création (annulée en supprimant), suppression (annulée
  en recréant — nouvel identifiant, références recollées par
  `remapPlaceId`), position glissée sur la carte (`{ place, lat, lon }`)
  et **édition de leurs champs** — nom, journée, type, rôle, catégorie,
  icône, code et type d'une géocache ajoutée à la main, heure épinglée,
  coordonnées saisies au panneau ou reprises par un clic de la carte,
  boucle modifiée par les
  panneaux. `updatePlace` enregistre par défaut les valeurs d'avant des
  seules clés qui changent (`{ placeEdit, fields }` ; rien si aucune ne
  change) ; les gestes qui portent déjà leur entrée — déplacement carte,
  chemins groupés, annuler/rétablir eux-mêmes — la passent en
  `record: false`. Les boucles modifiées par glisser-déposer gardent leur
  mécanisme propre (`writePlaceLoops`, hors `updatePlace`) : pas de double
  enregistrement. Supprimer un lieu retire de l'historique ses entrées
  propres (déplacements, éditions, création) ; les entrées composites
  restent, leurs boucles et éditions du lieu disparu sont sautées à
  l'application ;
- **hors historique** : traces GPS (coupes), photos, tracés prévus et
  itinéraires, qui ont leurs gestes propres.

Le résumé d'en-tête rappelle aussi l'état d'enrichissement du parcours
ouvert, suffixé par « · » : photos et traces posées, itinéraires calculés
(`itinéraires done/total`, quand l'option « Suivre les routes » est active)
et caches jamais relues — ce dernier relevé à la cadence de la collecte
(~4 s), le résumé au prochain rendu de la liste. L'icône d'information au
bout du résumé remplace l'ancienne note en ligne : son infobulle rappelle la
provenance de l'ordre et des heures reconstruits (« ≈ » : heure estimée) et
l'astuce de sélection multiple (Ctrl/Maj + clic ou appui long tactile).

**Agir depuis la carte** (au repos, depuis le 2026-11-20 ; rien pendant une
lecture, même en pause) :
- **clic sur une étape** : bulle d'actions (la bulle `#gcPopup` de
  mapgl.js, remplie par le crochet moteur `popupAt` avant les points du
  thème) — numéro et nom, heure et détail (sans la provenance de l'heure,
  depuis le 2026-11-28), champ d'heure et
  « Épingler » (« Retirer » si épinglée ; l'Entrée dans le champ épingle), « Exclure » (étape comptée) ou
  « Supprimer » (lieu, base : avec confirmation), « Déplacer » (étape
  comptée, lieu, base), « Détails » (le panneau de l'onglet Données). La
  ligne de la liste est amenée en vue ; chaque geste ferme la bulle, comme
  un plan refait (`renderLayer`) ;
- **« Parking » d'une cache** (bulle d'une étape comptée, au clic comme au
  clic droit, 2026-12-27) : raccourci du panneau des boucles pour une seule
  cache. Le lieu parking est créé avec `loop: {keys: [cache], back: true,
  mode: mode doux du parcours}` — aller juste avant la cache, retour à la
  voiture juste après —, puis armé comme par « Déplacer » : il n'y a plus
  qu'à le glisser à sa vraie place (`addParkingForCache`,
  parcours_plan.mjs). Position : le parking indiqué par la fiche de la cache
  (`suggestParkingsForStops`, nom compris) s'il n'est pas déjà posé à la
  journée, sinon à côté de la cache, au nord-ouest, à 44 px au zoom courant
  bornés au sol entre 75 m (au-delà des 60 m de `PARKING_SAME_SPOT_M` :
  plus près, la boucle n'aurait pas de retour tant que le repère n'est pas
  glissé) et 150 m ; vue trop éloignée, la carte zoome pour montrer
  l'écart, et se recentre si le parking tombe hors de la vue. Absent quand
  la cache appartient déjà à la boucle déclarée d'un parking (le panneau
  des boucles la modifie). Deux Annuler : le glisser, puis la création ;
- **fiche geocaching.com** (depuis le 2026-12-06) : le code GC du détail
  est un lien `https://coord.info/<code>` (nouvel onglet), dans la bulle du
  plan comme dans celle de la lecture (`fillStopDetail`) ; aussi en tête
  du panneau d'ajustement de l'étape (`.parcours-edit-gc` — pas dans la
  ligne de la liste : son texte est un bouton, et ses actions superposées,
  élargies, couvraient le texte des lignes courtes) et dans l'en-tête des
  sections de l'onglet Photos (`.parcours-photo-section-gc`). Seulement
  pour un vrai code GC (`gcCacheUrl`, parcours_labels.mjs) : ni Lab, ni
  lieu, ni base ;
- **déplacer, armé depuis la bulle** (depuis le 2026-12-05) : un repère ne
  se glisse plus d'emblée — un glisser involontaire, en voulant déplacer
  la carte ou cliquer une étape, le déplaçait. « Déplacer » arme ce seul
  repère (halo, curseur « attraper », toast « Glissez… (Échap pour
  annuler) ») pour UN geste ; le lâcher, Échap, un clic sur la carte ou un
  plan où il n'existe plus le désarment (`armMove` / `disarmMove` de
  parcours_plan.mjs, relevé `armedMove` de `getParcoursSnapshot()`). Le
  point provisoire du formulaire de pose reste glissable sans armement ;
- **glisser un lieu ou une base** (une fois armé) : la position est
  enregistrée au lâcher (`ol.interaction.Translate`, `movePlaceTo`) ; un
  refus remet le repère en place. Le déplacement entre dans l'historique
  des ajustements (boutons Annuler / Rétablir, Ctrl+Z / Ctrl+Y) ; supprimer
  le lieu retire ses déplacements de l'historique. La création comme la
  suppression d'un lieu ou d'une base sont elles-mêmes annulables :
  l'annulation d'une suppression recrée le lieu tel qu'il était (nouvel
  identifiant — ses ajustements et ses photos sont recollés sur la
  nouvelle clé). L'identifiant d'un lieu supprimé n'est jamais
  réattribué (`AUTOINCREMENT`, migration v26) : sans cela, le lieu
  suivant héritait des ajustements et des photos gardés pour l'annulation.
  Ces ajustements orphelins sont purgés au chargement des entrées
  (`GET …/inputs`, depuis le 2026-12-25) : la pile d'annulation est
  réinitialisée à l'ouverture du parcours, ils ne servent alors plus —
  et comptaient sinon indéfiniment dans le plafond des ajustements.
  Le point provisoire du formulaire de pose
  se glisse aussi (coordonnées du formulaire mises à jour) ;
- **glisser une étape comptée** (lot 15, depuis le 2026-11-21 ; une fois
  armée ; seule ou sortie de sa pile par l'éventail) : sa position devient un ajustement
  (`parcours_override.latitude/longitude`, migration v21, champ
  `position: {lat, lon}` des overrides, arrondi à 6 décimales). Elle prime
  sur toute autre (`applyAdjustments` : `posSource: 'manual'`,
  `positionMoved`) — le recours pour une mystery résolue jamais corrigée
  sur geocaching.com. Ordre, itinéraires, caméra et rattachement des
  photos suivent la nouvelle position. Annuler / Rétablir comme les autres
  ajustements ; la liste dit « position déplacée sur la carte », la bulle
  propose « Position d'origine » (`position: null`) ;
- **clic droit** : sur une étape, sa bulle ; ailleurs, « Poser un lieu ici »
  / « Poser une base ici » / « Ajouter une géocache ici », qui ouvre le
  formulaire de pose à cet endroit, type choisi d'avance (onglet Données
  affiché). Sans parcours ouvert, le menu du navigateur.

**Géocache ajoutée à la main** (2026-12-05, migration v32) : une cache
trouvée qui manque au parcours (log oublié ou daté d'un autre jour, My
Finds pas à jour, trouvaille d'un proche) s'ajoute sans passer par
geocaching.com. Elle est stockée comme un lieu de type `cache`
(`parcours_place`, colonnes `code` et `cache_type`) — et profite ainsi de
tous les gestes des lieux : clé `place:<id>`, déplacement armé depuis la
bulle, suppression et annulation (recréée avec code et type), photos,
duplication, export et import. Mais la reconstruction en fait une étape
`find` **comptée** (`manual: true`, `isManualCache`) : numéro, `{etapes}`,
point du thème selon son type, durée de visite du type, compteurs de la
lecture. Ses particularités :
- **formulaire** : type « Géocache trouvée (absente de la liste) » — code
  GC (facultatif), type de cache, nom (nom ou code exigé), journée, heure
  facultative (heure épinglée, comme un lieu). Le champ « Coordonnées »
  (de tous les types) est éditable : décimal ou format geocaching.com
  (`coords_parse.mjs`) ; le bouton de pointe arme un clic sur la carte
  sans fermer le formulaire ; le point provisoire se glisse. Sans
  position, l'ajout est refusé (champ marqué). Le code validé (Entrée ou
  sortie du champ) interroge `GET /api/parcours/cache-lookup` : connu de
  la base locale, il remplit le nom (s'il est vide), le type et la
  position (s'il n'y en a pas encore) et dit le jour de trouvaille du My
  Finds ; déjà dans le parcours, il le signale (doublon probable) ;
- **gestes portés par le lieu** (`isPlaceBacked`) : heure épinglée =
  `time` du lieu, journée = `date` du lieu (panneau, et glisser-déposer
  vers une autre journée — `moveStopToDay` met à jour le lieu ; corrige au
  passage les lieux, dont l'ajustement « journée » était ignoré),
  position = celle du lieu. Rang et durée de visite restent des
  ajustements de sa clé ;
- **bulle et panneau** : « Supprimer » (confirmation) au lieu
  d'« Exclure » ; le panneau édite nom, code GC, type et coordonnées ;
  la liste dit
  « ajoutée à la main ». Un ajustement `excluded` sur sa clé est respecté
  (listée barrée) mais l'interface ne le propose pas ;
- **hors collecte** : sans fiche lue par le favori, elle n'a ni PF reçus
  ni compteurs — elle n'entre pas dans la couverture `facts` de la fiche
  des caches (pas de bandeau qui réclamerait une collecte impossible), ni
  dans les codes relus par « Compléter depuis geocaching.com ».

Relevé `manualCaches` de `getParcoursSnapshot()` (`key`, `date`, `index`,
`code`, `type`, position) et `stopCount` ; spec
`parcours-manual-cache.spec.mjs` (clic droit ; liste avec recherche
simulée par `page.route('**/api/parcours/cache-lookup*')` ; coordonnées
saisies ; panneau).

**Étapes empilées** (depuis le 2026-11-20, `parcours_stack.mjs`) : au zoom
courant, les étapes comptées d'une même journée dont les centres sont à
moins de 1,5 rayon de pastille (`STACK_DISTANCE`) forment une **pile** —
deux journées ne s'empilent jamais, lieux et bases jamais.
- Regroupement glouton dans l'ordre du parcours : une étape rejoint la pile
  la plus proche dont la PREMIÈRE étape est à portée (pas de chaîne qui
  s'étire), sinon en ouvre une. Il est stable par préfixe : la lecture,
  qui regroupe les étapes déjà atteintes au zoom de l'image, retrouve à la
  fin les piles du repos.
- La pile prend la place de sa première étape : pastille un peu plus
  grande (rayon + 2) posée sur une seconde décalée, libellé « 4–7 » si les
  numéros se suivent, « ×4 » sinon ou sans numéros. En lecture, le libellé
  grandit (« 1–2 » puis « 1–3 ») et la pile regrossit à chaque arrivée.
- Au repos, les autres étapes sont cachées (`stacked` : ni dessin ni clic).
  Survol de la pile : toutes ses lignes surlignées ; survol d'une de ses
  lignes : la pile mise en évidence. Recalcul à chaque changement de zoom
  (`moveend`, `updateStacks`) et à chaque plan refait.
- **Clic sur une pile** : elle s'écarte en **éventail** (cercle jusqu'à
  neuf étapes, spirale au-delà, `fanOffsets`), chaque étape reliée au
  centre par un fil ; un clic sur l'une ouvre sa bulle. Un clic ailleurs,
  Échap, un zoom ou une lecture le referment. Le crochet `popupAt` répond
  alors sans `coordinate` : mapgl.js ne montre pas de bulle.
- En rendu « points du thème », la pile ne regroupe que les numéros : les
  points WebGL restent chacun à leur place.

Gestes communs à la bulle et au panneau : `pinStopTime`, `excludeStop`,
`openStopDetails`. Les bulles de mapgl.js (`openPopupAt`) se posent sous le
point quand la place manque au-dessus, et se décalent vers l'intérieur près
d'un bord latéral ; ouvertes, elles passent au-dessus des cartouches
(titre, infos).

Ce que la reconstruction en fait (`applyAdjustments`, puis
`reconstructDay`) :

| Ajustement | Effet |
|---|---|
| `rank` | Les étapes classées gardent l'ordre choisi, les autres s'y insèrent au moindre détour ; il prime sur tout, y compris sur l'heure des ancres. Raison `manual`, confiance `manual` (ordre sûr, heure estimée). La journée porte `manual` : badge « ordre manuel » et « Ordre automatique », qui efface les rangs de la journée |
| `pinnedTime` | Ancre exacte, raison `pinned` |
| `visitMin` | Durée de visite imposée en minutes (0 à 720, null : estimée selon le type) ; les arrivées des étapes suivantes s'en décalent, et la chronologie proportionnelle allonge l'arrêt à l'écran |
| `day` | L'étape passe à une autre journée de la plage (`movedFrom` garde la date d'origine, « déplacée du… ») ; son rang est effacé |
| `excluded` | L'étape sort du parcours, de la chronologie et des comptes ; listée barrée en fin de journée, « Réintégrer » |
| `position` | Position déplacée sur la carte (voir « glisser une étape comptée » ci-dessus) : prime sur toute autre, `posSource: 'manual'` |
| `infoCard` | État de la fiche de l'étape (voir « Fiche des caches ») ; sans effet sur l'ordre ni l'horaire |
| `legMode`, `via`, `plannedOff` (clé `leg:<départ>><arrivée>`) | Mode imposé, points de passage et détachement du tracé prévu d'un trajet : voir « Itinéraires » et « Tracés prévus » |
| `legMode` (clé `night:<date d'arrivée>`) | Mode du trajet entre deux journées, à la place de la nuit : voir « Mode d'un trajet » |
| géocache ajoutée à la main (`cache`) | Une étape `find` comptée de sa journée (`manual: true`, clé `place:<id>`, `type` = `cacheType`) : à son heure si elle en a une (raison `pinned`), sinon placée comme une trouvaille sans log |
| lieu (`place`) | Une étape de plus dans sa journée, à son heure si elle en a une (raison `pinned`), sinon au moindre détour ; visite de 30 min ; jamais comptée (`index` null, `{etapes}`, résumé) |
| parking (lieu ou base de catégorie `parking`) | Ouvre une boucle à pied : avant le premier trajet suivant qui n'est pas à pied (mode effectif : itinéraire, mode imposé, sinon distance — « en ligne droite » imposé est un choix de dessin, jugé au mode de la distance comme pour la durée ; avant le 2026-12-07, les quelques mètres du parking à la première cache tracés en ligne droite passaient pour un départ en voiture et la boucle ne s'ouvrait jamais), ou en fin de journée, la reconstruction insère un **retour à la voiture** (`insertParkingReturns`) — étape dérivée de clé `<clé du parking>:back`, `returnOf` = clé du parking, même lieu, visite 0, raison `parking-return`, non comptée. Rien si la boucle finit déjà à moins de 60 m du parking (dernière étape, ou trajet suivant qui y mène). Un parking atteint à pied pendant une boucle n'en ouvre pas d'autre (la voiture est restée au premier). Comme un passage de base (`isDerivedStop`) : ni rang, ni heure épinglée, ni durée, ni photo, ni trace ; pas de point à lui sur le plan (celui du parking sert) ; ses trajets se règlent comme les autres (`leg:<étape>><parking>:back`). Un parking dont le lieu porte une **boucle explicite** (`loop`) échappe à cette heuristique : voir « Boucle explicite d'un parking » ci-dessous |
| base (`base`) | Départ et retour de chaque journée qui a des étapes (clés `place:<id>:<date>:start` / `:end`, visite 0) ; une base datée sert sa seule journée ou, `endDate` posé (migration v44), chaque journée de la plage `[date, endDate]` — comme si la même base était posée sur chacune de ces journées. Elle oriente l'ordre géographique de la journée. Son `role` restreint l'extrémité servie : `start` (départ seul), `end` (retour seul) ou `both`. Dans chaque portée, la dernière base posée gagne son rôle ; pour chaque extrémité, la reconstruction prend le rôle précis daté, puis le `both` daté, puis le rôle précis de toutes les journées, puis le `both` global |

**Inverser l'ordre** (2026-12-27) : deux gestes utilisent le même mécanisme
d'inversion de positions (`reverseKeysSubset`, `parcours_reverse.mjs`) —
les positions occupées sont conservées et reçoivent les clés choisies en
ordre inverse. Comme les flèches et le glisser-déposer, ils écrivent des
rangs manuels : la journée passe en « ordre manuel », et « Ordre
automatique » reste le moyen de retrouver l'ordre reconstruit.
- **Inverser l'ordre de la journée** : petit bouton de l'en-tête de
  journée (icône `ti-arrows-up-down`), présent dès qu'au moins deux étapes
  classables s'y trouvent et masqué comme les autres gestes d'ordre en vue
  filtrée. L'inversion est plate sur toutes les clés non dérivées de la
  journée, en un seul `reorderDay` — donc un seul Annuler. Les passages de
  base et retours au parking sont recalculés ; surtout, les rôles des
  bases `start`/`end` ne sont pas échangés : inverser une journée inverse
  le parcours des étapes, pas l'hébergement de départ ou de retour, que
  l'utilisateur peut éditer séparément. Une double inversion redonne
  l'ordre visible initial, mais laisse la journée en ordre manuel (sauf
  passage par Annuler ou « Ordre automatique ») ;
- **Inverser** dans la barre de sélection : les positions des étapes
  sélectionnées sont interverties **dans chaque journée qui en contient
  au moins deux**, fragment par fragment — une sélection étalée sur
  plusieurs journées n'en déplace jamais une étape de l'une à l'autre, et
  un fragment d'une seule étape est ignoré. Les étapes non classables ne
  participent pas. Toutes les journées touchées partent dans le même
  `PATCH /overrides` : un seul Annuler défait l'ensemble. Le bouton est
  inactif tant qu'aucune journée ne compte deux étapes sélectionnées, et
  pendant la lecture.

Les boucles explicites n'ont aucun traitement particulier dans ces gestes :
`enforceLoopBlocks` ordonne les membres selon leurs rangs (et non selon
l'ordre déclaré de `loop.keys`), puis reforme le bloc à la position du
premier membre, parking en tête. L'inversion plate inverse donc
naturellement leur sens de parcours et repositionne leur bloc ; `loop.keys`
n'est pas réécrit. Le menu de la tête de boucle garde son entrée
« Inverser le sens de la boucle », qui n'intervertit que les positions des
membres sans déplacer les autres étapes de la journée.

**Boucle explicite d'un parking** (lot 2 des parkings, migration v43 —
colonne `loop` de `parcours_place`) : quand l'allure de la journée ne
suffit pas à la deviner (la cache qui suit la boucle est proche, le retour
n'est pas voulu, les caches à faire depuis le même parking ne se suivent
pas), l'utilisateur déclare lui-même la boucle. Elle est écrite **sur le
lieu parking seul** — `loop: {keys, back, mode}`, JSON normalisé par
`_place_fields` : `keys` clés des étapes membres (200 au plus, 120
caractères chacune), `back` (vrai par défaut) : insérer le retour à la
voiture, `mode` (`walk`/`bike`, `walk` par défaut) : mode des trajets
intérieurs. Ni rangs, ni modes de trajets posés ailleurs : tout se déduit
à la reconstruction, et retirer l'association (`loop: null`) défait tout
d'un coup. La duplication et l'import réécrivent les clés `place:<id>`
remappées comme les autres références de lieux.

Ce que la reconstruction en fait :
- **bloc ordonné** (`enforceLoopBlocks`, après l'ordonnancement de la
  journée) : `[parking, …membres dans leur ordre courant]` réinséré d'une
  pièce à la position du premier membre — les étapes hors boucle gardent
  leur place relative, avant ou après le bloc. Membres exclus ou absents
  ignorés ; un membre déplacé à une autre journée sort de fait de la
  boucle ;
- **fermeture** (`insertParkingReturns`) : le retour à la voiture suit la
  dernière membre dès que `back` est vrai — même quand la cache suivante
  est proche ou le trajet suivant à pied, l'heuristique automatique ne
  s'applique plus à ce parking ; `back` faux : jamais de retour. L'évitement
  des 60 m reste appliqué (rien si la boucle finit déjà au parking) ;
- **trajets intérieurs** au mode de la boucle (`walk`/`bike`) plutôt qu'à
  la distance ou au mode doux — y compris l'approche depuis le parking et
  le trajet vers le retour ; le trajet qui QUITTE le retour est jugé en
  voiture quelle que soit sa longueur (la voiture y est stationnée) ;
- **priorité sur l'automatique** : si un simple parking placé juste avant le
  parking associé avait ouvert une boucle heuristique, elle est close avant
  le bloc déclaré — l'association explicite ne peut pas être absorbée par
  une boucle devinée.

Dans la liste des étapes, `loopGroupsOfDay` relit la journée reconstruite
(sans rien recomposer) et groupe aussi bien les boucles explicites que les
boucles automatiques qui ont un retour inséré. Le parking devient l'en-tête
du groupe : chevron de repli à gauche, résumé sur la ligne de détail, à
la suite de l'identité du parking — nombre de caches membres, pictogramme
du mode, distance et durée des trajets intérieurs (`loopGroupStats`, mêmes
durées que les lignes de trajet) ; la première ligne rend toute sa largeur
au nom du parking, que le résumé tronquait en panneau étroit. Les
membres et le retour sont indentés d'un cran et reliés par un fin filet ;
le retour (ou la dernière membre quand `back` est faux) en forme le pied.
Le repli masque membres, retour et trajets intérieurs sans masquer l'en-tête.
Le chevron applique ce masquage en place, lignes et panneaux ouverts compris,
puis synchronise son état accessible ; au dépliage, un trajet court déjà
masqué par l'option dédiée (`data-short-leg-hidden`) n'est pas révélé.
L'état survit aux reconstructions de la liste. Un parking de passage sans
aucune membre comptée ne forme pas de groupe.

**Glisser-déposer et boucle explicite** (2026-12-26) : le bloc étant imposé
contigu, un simple rang ne suffit pas — une cache lâchée dans le bloc en
était repoussée après la dernière membre, une membre lâchée hors du bloc y
était ramenée. Le dépôt réécrit donc aussi `loop.keys`
(`loopChangesForDrop`, parcours_stops_panel.mjs) : une étape comptée lâchée
sous le parking d'ouverture, entre deux membres, sur la dernière membre ou
au-dessus du retour devient membre ; au-dessus du parking, sous le retour ou
au-dessus de l'étape qui suit le bloc (pas de retour : la ligne de trajet
qui quitte la dernière membre est hors bloc), elle est hors boucle — et une
membre qui en sort (même journée ou autre journée) est retirée de ses clés ;
la dernière retirée passe `loop` à null. Boucle repliée : un dépôt sous
l'en-tête vaut « après la boucle ». Boucle dont le parking suit le geste
(sélection emportée entière) : inchangée. La ligne du retour au parking
reçoit le dépôt comme une étape (moitié haute dans la boucle, moitié basse
après elle) — elle n'avait pas de poignée et renvoyait la cache en fin de
journée. Boucle automatique d'un lieu parking (retour posé par
l'heuristique, aucune clé déclarée) : sa composition dépendait des seules
distances, et une cache lâchée entre le parking et son retour en ressortait
dès que le trajet dépassait la marche ; touchée par un geste (cache qui
entre, membre qui sort, dépôt juste sous son retour), elle est figée en
boucle déclarée — membres présents, retour, à vélo si tous ses trajets
intérieurs l'étaient, à pied sinon (`loopEntryOf`). Annuler la rend
automatique. Seule limite : sortir la dernière membre d'une boucle
automatique (une boucle vide n'impose rien, l'heuristique décide). Une
base parking ne porte pas d'association : ses boucles restent
automatiques. Les boucles sont posées dans les lieux
en mémoire AVANT la reconstruction du geste (pas d'aller-retour où la cache
serait expulsée), puis envoyées (`PATCH …/places/<id>`) et relues ; ordre et
appartenance forment UNE entrée d'historique (`{ overrides, loops }`,
parcours_adjust.mjs) — un seul Annuler. Spec : test « glisser une cache
dans une boucle… » de `parcours-loops-ui.spec.mjs`.

Les flèches **Monter / Descendre** d'une étape seule suivent la même logique
(`arrowMove`) : un échange de rangs étant sans effet au bord d'un bloc, un
cran franchit la frontière. Dernière membre ↓ : sort sous le bloc ;
première membre ↑ : sort au-dessus du parking ; étape juste au-dessus du
parking ↓ : devient première membre ; étape juste sous le bloc ↑ : devient
dernière membre — boucle repliée, lieu ou parking : saute le bloc entier.
Les flèches du parking d'ouverture déplacent tout le bloc d'un cran. Le
grisé suit le même calcul (une dernière membre en fin de journée peut
descendre, sortie de boucle). Une boucle automatique d'un lieu parking suit
les mêmes règles et se fige en boucle déclarée au premier cran qui la
touche (entrée, sortie, bloc déplacé, saut sous son retour) ; sortir sa
dernière membre reste un simple échange. Les flèches d'une sélection de
plusieurs étapes restent un simple échange de rangs. Specs : tests
« flèches… » et « boucle automatique… » du même fichier.

Le menu « ⋯ » de l'en-tête propose :
- **Lire uniquement cette boucle** : lecture bornée — départ au quantum du
  parking, pause automatique au quantum de départ du retour à la voiture
  (ou de la dernière membre sans retour) ; un saut manuel ou une autre
  lecture abandonne cette borne ;
- **Modifier la boucle…** : le panneau d'association s'ouvre sur les membres
  du groupe. Sur une boucle automatique, c'est le chemin de conversion en
  boucle explicite ;
- **Boucle à pied / à vélo** (explicite seulement) : inverse `loop.mode` ;
- **Inverser le sens de la boucle** : les positions des membres sont
  interverties en réécrivant les rangs de la journée exactement comme le
  glisser-déposer (`reorderDay`) ; le parking reste en tête ;
- **Retirer l'association** (explicite seulement) : `loop: null` — le
  parking reste posé et l'heuristique automatique reprend la main ;
- **Supprimer le parking…** : suppression du lieu avec confirmation, comme
  depuis la carte.

Panneau `#parcoursLoopModal` (`parcours_loop_panel.mjs`) — entrées :
« Parking » de la barre d'actions groupées (`.parcours-bulk-loop`) pour la
sélection, « Associer à un parking… » (`.parcours-edit-loop`) du panneau
d'une étape comptée. Grisé avec titre explicatif si la sélection étale
plusieurs journées ou ne compte aucune étape du parcours ; les étapes
dérivées et exclues ne sont pas proposées. Le panneau propose les parkings
indiqués dans les fiches des caches choisies (`suggestParkingsForStops`,
mêmes règles de fusion que la liste — rien à moins de 60 m d'un parking
déjà posé à la journée), les parkings déjà posés à la journée, ou la
saisie d'un nouveau (nom, coordonnées) ; case « retour à la voiture » et
mode intérieur (celui de la boucle en édition, sinon le mode doux du
parcours). Les clés sont retenues dans l'ordre du parcours, pas celui de
la sélection. Rouvert sur une sélection qui touche une boucle posée, le
panneau est en édition : parking présélectionné, « Mettre à jour »
remplace les clés par la sélection courante, « Retirer l'association »
passe `loop` à null. Les écritures passent par les mêmes wrappers que les
autres gestes (historique d'annulation compris). Spec
`parcours-loops.spec.mjs`. Raccourci pour une seule cache depuis la carte :
« Parking » de sa bulle (voir « Agir depuis la carte »), spec
`parcours-parkings.spec.mjs`.

Pendant la lecture, lieux et bases n'ont pas de point WebGL. Ils sont
dessinés par la couche de la tête, avec le même marqueur : les bases
toujours, les lieux une fois atteints. Au repos, le plan les montre en un
seul symbole (`placeStyle`) : carré sombre pour une base, rond violet pour un
lieu (couleurs du thème), avec au centre, en blanc, l'icône Tabler de la
catégorie — à défaut celle du type (maison, drapeau). La liste la reprend
dans le badge et le détail de l'étape. La catégorie est purement
affichage : le comportement reste celui du type. Une base dure 4 quanta à
l'écran. Les ajustements sont refusés pendant une lecture (« Arrêtez la
lecture… »).

## Photos (lot 4 : `parcours_photos.py`, `parcours_photos.mjs`)

**À l'envoi**, l'empreinte sha256 tronquée des octets source (`source_hash`)
est d'abord cherchée : si une photo du parcours la porte déjà, elle est
rendue sans relire l'EXIF ni normaliser. Sinon, dans cet ordre :
1. l'EXIF est lu : heure murale de l'appareil (`DateTimeOriginal`),
   `OffsetTimeOriginal`, GPS, marque et modèle ;
2. l'image est normalisée comme dans l'onglet Images (redressée, 2048 px,
   HEIC décodé — **l'EXIF disparaît du fichier gardé**, position comprise) ;
3. une vignette de 320 px est tirée ;
4. le tout est rangé dans `parcours_photos/<parcours>/` du dossier de
   données, le nom de fichier étant l'empreinte du contenu normalisé.
   Supprimer le parcours supprime le dossier.

Les envois (photos comme traces) partent par **trois à la fois** ; le
bouton « Arrêter » à côté du compteur interrompt : les fichiers partis se
terminent, les suivants ne partent pas. En fin de lot, un toast compte les
fichiers ajoutés ; les contenus déjà présents sont comptés à part
(`duplicate: true` dans leur réponse), sans être ni succès ni refus. Le
dédoublonnage a deux portes : l'empreinte source avant décodage, puis
l'empreinte du fichier normalisé — filet de sécurité entre envois parallèles
et seul repère des photos antérieures ou réimportées d'archive, dont
`source_hash` est NULL ; quand cette seconde porte reconnaît un doublon, elle
remplit l'empreinte source avec les octets alors fournis, et le renvoi
suivant est reconnu avant décodage. Côté serveur, les écritures d'un même
parcours sont sérialisées par `parcours_store.save_lock` : un contenu envoyé
deux fois rend la même photo, et les plafonds restent exacts.

Table `parcours_photo` (`source_hash` depuis la migration v45), décalages
d'horloge dans `parcours_camera` (migration v12).

**Rattachement** (calculé côté client, jamais stocké, sauf le choix manuel) :

| Photo | Étape |
|---|---|
| choisie à la main (`stopKey`) | celle-là |
| géolocalisée | la plus proche à moins de 150 m, le jour de la photo (bases exclues) |
| sans GPS, datée, prise pendant une trace | comme géolocalisée, à la position lue sur la trace (source `track`) |
| datée, sans position | celle dont la visite estimée (± 10 min) contient l'heure, sinon l'arrivée la plus proche à 45 min au plus ; deux visites voisines dont les marges contiennent l'heure : celle dont la visite elle-même est la plus proche (une photo prise à l'arrivée n'est pas donnée à l'étape d'avant — défaut corrigé le 2026-11-23) |
| sinon | aucune (vignette estompée) |

**Situées par la trace** (`locatePhotosOnTracks`, parcours_tracks.mjs) :
une photo sans GPS datée (heure de l'appareil, recalée s'il y a lieu) ;
convertie en UTC (décalage du parcours), elle donne une position sur les
traces, interpolée entre les deux points qui l'encadrent — la
simplification à l'import (distance synchronisée) garantit que cette
interpolation reste à 10 m près. Marge de 2 min hors d'un segment ; un
trou évident (plus de 30 min sans point et plus de 500 m parcourus) ne
situe rien — un trou plus court reste interpolé en ligne droite, limite
connue. La photo se rattache alors comme une photo géolocalisée (150 m,
le jour même, source `track`, « (trace) » dans l'onglet) et peut devenir
un lieu proposé, mais n'est jamais une ancre : la trace cale déjà l'étape,
et ne sert pas non plus à déduire le fuseau (calculé sur les seules
positions EXIF, avant). Relevé : `photos[].trackPosition` de
`getParcoursSnapshot()`. Le détail dit pourquoi une photo n'est pas
située (prise hors des heures des traces) et propose de recaler une
horloge décalée. Exemple e2e :
« appareil sans GPS recalé » de `parcours-photos.spec.mjs`.

**Photo non rattachée : pourquoi, et l'étape proposée** (2026-12-05,
`explainUnlinked`, parcours_photos.mjs — mêmes critères que `matchPhotos`,
sur la photo avec sa position de trace) : le détail d'une photo rattachée à
rien (`.parcours-photo-unlinked`) donne la raison, et un bouton
« Rattacher à n. Étape » (`.parcours-photo-suggest[data-stop-key]`) la
rattache à la main d'un clic quand une étape peut être proposée :

| Raison | Cas | Proposée |
|---|---|---|
| `far` | position à plus de 150 m de toute étape du jour (de toutes, sans heure) ; renvoie aux lieux proposés si elle y figure | la plus proche, avec sa distance |
| `other-day` | position à moins de 150 m d'une étape d'un AUTRE jour (horloge décalée ?) | cette étape |
| `time-gap` | sans position, aucune visite du jour à moins de 45 min (marges de 10 min comprises) | la visite la plus proche en heure |
| `day-outside` | datée d'un jour sans étape : recaler l'horloge, ou choisir à la main | — |
| `log-absent` | photo d'un log dont la cache n'est pas une étape | — |
| `no-data` | ni heure ni position | — |

Une étape choisie à la main qui disparaît du parcours (cache exclue, lieu
supprimé) n'est pas oubliée : `stopKey` reste stocké, pour que la photo la
retrouve si elle revient (annulation, cache réincluse). En attendant, la
photo suit le rattachement automatique (position, heure — elle peut donc
caler son étape, ou être proposée comme lieu) et son rattachement porte
`lostKey`. Le détail garde l'étape disparue choisie dans la liste, avec une
explication ; « Automatique » l'oublie. Avant le 2026-11-23, une telle photo
restait « non rattachée » sans retour possible et la liste s'affichait vide.

**Heure d'une photo** : celle de l'appareil, **supposée juste** — corrigée
de son décalage quand l'utilisateur l'a recalé (`photoTimeTrusted` : toute
photo datée). Une photo rattachée à la main ou par position, datée du jour
même de son étape, devient une **ancre** de cette étape : raison `photo`,
heure exacte. Une heure épinglée ou une heure Lab primeraient. Le
rattachement par l'heure découle de l'horaire : il ne peut pas le caler.
Une horloge très fausse s'écarte d'elle-même (une ancre ne vaut que le jour
de l'étape) ; une horloge décalée de quelques heures (fuseau d'un appareil
photo) se corrige par un recalage.

Avant le 2026-11-23, seule une photo géolocalisée ou d'un appareil recalé
avait une heure utilisable — c'est désormais l'heure **vérifiée**
(`photoTimeVerified`), qui ne sert plus qu'aux références d'un recalage par
une paire. Une journée sans logs (collecte antérieure au voyage) et sans
base, photographiée au téléphone sans GPS ni marque/modèle dans l'EXIF,
n'avait ainsi aucune ancre : le plus court chemin, parcouru dans les deux
sens, sortait à l'envers.

`reconstructWithPhotos` fait donc deux passes :
1. reconstruction sans photo ;
2. rattachement, puis ancres ;
3. reconstruction finale, puis rattachement final.

**Recalage d'un appareil** (carte Photos) : saisie du décalage en minutes,
ou « Caler l'horloge sur l'étape », proposé pour une photo sans position
rattachée à une étape à heure sûre (épinglée, Lab) : décalage = heure de
l'étape − heure de la photo. Ou « Caler sur une autre photo » (détail d'une
photo sans position d'un appareil) : on choisit une photo de RÉFÉRENCE
prise au même moment — téléphone géolocalisé, ou autre appareil déjà
recalé (`pairCandidates`, heure vérifiée, les plus proches en heure
d'abord) — et le
décalage vaut heure de la référence (corrigée) − heure brute de la photo
(`pairOffset`, absolu : celui déjà posé n'y entre pas ; ±2 jours au plus,
comme le serveur). Avec une trace GPS, c'est le chemin le plus court pour
situer toute une carte mémoire.

**Recalage proposé** (2026-12-05, `suggestCameraOffsets`,
parcours_photos.mjs) : un appareil resté à l'heure d'hiver ou du pays de
départ a des photos sans position qui ne tombent sur aucune visite. Pour
chaque clé d'appareil (au moins 2 photos datées, sans position EXIF, ni
photo de log ni étape choisie à la main), les décalages ABSOLUS de −14 h à
+14 h par demi-heure sont essayés avec le rattachement par l'heure de
`matchPhotos` (helper `nearestVisit`, partagé). Le meilleur — plus de
photos rattachées, puis plus de photos DANS une visite, puis heures
pleines, puis le plus petit changement — n'est proposé que s'il rattache au
moins la moitié des photos ET un quart de plus (2 au minimum) qu'aujourd'hui
(compte réel, traces comprises). Sur une journée dense en étapes, presque
tout décalage « rattache » : rien n'est proposé tant que l'heure actuelle
rattache déjà — un écart d'une heure n'y est donc pas détectable, seul un
gros décalage l'est. L'encart (`.parcours-camera-suggestion`, sous la ligne
de l'appareil) dit combien de photos se rattacheraient, applique le
décalage (`.parcours-camera-suggest-apply`, même `PUT` qu'un recalage
saisi) ou l'écarte pour la session (`.parcours-camera-suggest-dismiss`,
« clé|décalage » : une autre valeur proposée plus tard se montre). Le
détail d'une photo non rattachée de cet appareil y renvoie
(`.parcours-photo-offset-hint`). Calcul mémoïsé sur l'identité du parcours
reconstruit, des photos, des rattachements et des recalages. Exemple e2e :
« recalage proposé » de `parcours-photos.spec.mjs` (fixtures
`decale-1..3.jpg`, OLYMPUS TG-6 horodaté 6 h trop tôt, générées par Pillow).

**Clé d'appareil** (`cameraKey`, parcours_photos.mjs) : « marque modèle »,
suivie de « #numéro de série » quand l'EXIF donne celui du boîtier
(`BodySerialNumber`, colonne `camera_serial`, migration v23) — deux
appareils du même modèle ont chacun leur horloge. Le numéro n'est lu qu'à
l'envoi (l'EXIF ne survit pas à la normalisation) : les photos envoyées
avant n'en ont pas, et un boîtier sans recalage propre prend celui de son
modèle (`photoCameraOffset`) — un parcours commencé avant garde ainsi ses
heures. La carte Appareils montre une ligne par clé, et garde celle du
modèle tant qu'un boîtier en hérite (« recalée comme le modèle »). Tous
les appareils n'écrivent pas ce champ (beaucoup de Sony et de Fujifilm le
rangent dans leurs notes de fabricant, illisibles ici ; les téléphones,
jamais) : ceux-là restent regroupés par modèle. Les photos datées sans
marque ni modèle partagent la clé `UNKNOWN_CAMERA` (« ? », ligne
« Appareil inconnu »), recalable comme les autres.

**Lecture et vidéo** :
- chaque photo ajoute 15 quanta (1,5 s) au temps d'écran de son étape (4
  photos au plus en temps cumulé, partagé au-delà) ;
- pendant ce temps, une **carte postale** (bordure blanche, ombre, légère
  inclinaison, 220 px CSS de grand côté) apparaît au-dessus à droite de
  l'étape, gardée dans l'écran. Les photos d'une étape passent l'une après
  l'autre, avec un fondu de 2 quanta ;
- elle est dessinée dans le `postrender` de la couche de la tête, donc
  filmée. L'image est servie par le serveur local (même origine) : le
  canevas reste exportable, ce que vérifie un export du spec e2e ;
- les photos sont préchargées fenêtré autour de la position de lecture —
  celles des créneaux de la chronologie (`photoSlots`), photos en chemin
  comprises (avant le 2026-11-23, seules celles des étapes : une photo en
  chemin pouvait manquer dans la vidéo) :
  les miniatures (vignettes épinglées sur la carte) toutes d'office, les
  pleines tailles seulement pour les créneaux proches de la tête (~4 jours
  d'avance, un peu derrière pour l'effacement et les retours) — ouvrir un
  long parcours très illustré ne télécharge plus des centaines d'images
  2048 px. Hors enregistrement, la lecture libère en plus les pleines
  tailles passées : au-delà de ~40 quanta derrière la tête, l'image est
  relâchée — un retour en arrière la recharge depuis le cache disque
  (`Cache-Control: immutable`), quasi gratuit ; les photos des cartons et
  les vignettes ne sont jamais évincées. Les cases de la bande de
  vignettes, montrées bien au-delà de cette fenêtre, sont d'ailleurs
  dessinées depuis les miniatures comme les vignettes épinglées (`thumb`
  des cartes) — sans quoi l'éviction les faisait disparaître en lecture
  et en pause (jamais dans la vidéo, qui n'évince rien). En lecture, une photo encore en
  chargement n'est simplement pas dessinée. Avant un enregistrement, elles
  sont toutes chargées et
  attendues (`parcoursPhotosReady`, branché sur le `whenImagesReady` de
  l'image par image et, en capture rapide, avant le départ de
  l'animation) : une photo encore en vol ne manque pas dans la vidéo.
  L'attente est proportionnelle au nombre de photos (3 s + 30 ms par
  photo, 30 s au plus — un plafond fixe de 3 s laissait partir la vidéo
  sans photos sur un parcours très illustré) et résout dès que tout est
  prêt ; au-delà de ~800 ms, un toast « Préparation des photos n / N »
  suit la progression et propose « Filmer sans les photos restantes »
  (`parcoursPhotosPrep`, mapgl.js), qui interrompt l'attente. Celles qui
  manqueraient quand même — échec de chargement, attente dépassée ou
  départ anticipé — sont comptées (`parcoursPhotosMissing`) et signalées
  par un toast au départ de la capture.

La mise en page et le cadre décrits ci-dessus sont ceux par défaut ; ils se
règlent depuis le lot 9 (ci-dessous).

## Onglet Photos (lots 8 à 10)

Les photos ont leur onglet (`#photos`, `templates/menu_photos_parcours.html`),
à la place de l'onglet Images, masqué sur `/parcours` : bibliothèque,
appareils, détail d'une photo, lieux proposés, réglages d'affichage. Un
contrôle d'un onglet fermé n'est pas visible : les specs ouvrent
`a[href="#photos"]` avant d'y toucher.

**Grille** (`photoGridGroups`, parcours_photos.mjs), **rangée par étape**
(2026-12-05) : une rubrique par journée, et dans chacune une section par
étape qui a des photos (`.parcours-photo-section[data-stop-key]` : numéro
de la liste, nom, heure), dans l'ordre du parcours. Les photos rattachées à
rien forment des sections « n photos non rattachées » (`.is-loose`, bord en
pointillés, heures de prise de vue), glissées à leur heure entre les étapes
(avant l'étape dont l'arrivée suit leur heure ; sans heure, en tête). Une
photo rattachée est rangée dans la journée de SON ÉTAPE — prise un autre
jour ou sans heure (photo sans EXIF rattachée à la main) comprise ; une
photo libre, dans celle de sa prise de vue (date corrigée par le recalage
de l'appareil), les sans heure en dernier (« Sans date »). Chaque vignette
rattachée porte en bas à gauche la source du rattachement
(`.parcours-photo-source-badge[data-source]` : main, position, trace,
heure, log — `MATCH_ICONS` du panneau ; libellé complet dans la bulle). Le
résultat du calcul se lit ainsi d'un coup d'œil : une photo mal rangée saute
aux yeux. Filtres Toutes / Non rattachées / Favorites / Masquées, avec leurs
comptes. Clic simple : détail de la photo, **ouvert dans la grille sous
la rangée de la vignette** (2026-12-05, `placeDetail` du panneau) : toute
la largeur (`#parcoursPhotoDetail.is-inline`, `grid-column: 1 / -1`), une
pointe vers la vignette (`--caret-x`), amené en vue au clic — avant, il
était sous toute la grille et il fallait descendre le chercher. Les
colonnes réelles de la grille (auto-fill) donnent la fin de la rangée ; un
`ResizeObserver` le replace quand la largeur change. Fermé, il retourne à
sa place d'origine (fin de la carte) : toujours dans le document, ses
champs restent trouvés par leur id — `renderPhotoGrid` l'en sort avant de
remplacer la grille. Déplacer un élément lui retire le focus :
`keepDetailFocus` le rend au champ en cours (texte de la légende et
sélection compris) après le rendu, si c'est la même photo — sinon une
légende en cours de frappe perdait son texte à la fin d'un envoi. Ctrl (Cmd) + clic
ajoute ou retire une photo de la sélection — celle dont le détail était
ouvert y entre aussi —, Maj + clic ajoute la plage depuis le dernier clic
(dans l'ordre affiché, sections comprises), « Tout sélectionner » prend
une journée et « Sélectionner » (au survol d'une section) une étape. La barre de la sélection
rattache à une étape (ou rend l'automatique), masque, montre ou supprime
(après confirmation), en une requête. La sélection se réduit aux photos
affichées : une photo qui sort du filtre (rattachée sous « Non
rattachées ») la quitte. Les conteneurs masqués par `hidden` n'ont pas de
`d-flex` (AGENTS.md) : leur `display` vient de la feuille de style.

**Ordre des photos d'une étape** (2026-12-05) : par défaut, l'ordre de
prise de vue ; glisser une vignette (événements pointeur, seuil 6 px — le
glisser natif des images est coupé) la dépose avant ou après une autre
vignette d'une section d'étape (barre `is-drop-before` / `is-drop-after`),
ou en fin d'étape sur le reste de la section (`is-drop-target`) ; les
sections « non rattachées » ne reçoivent rien, Échap renonce, le clic du
relâcher n'ouvre pas le détail. Venue d'une autre étape ou d'une section
libre, la photo y est en plus rattachée à la main (`link`). Saisie sur
une vignette d'une sélection de plusieurs photos, c'est toute la sélection
qui part (ordre de la grille conservé, compteur
`.parcours-photo-drag-count` sous le pointeur) et se dépose en bloc, les
photos venues d'ailleurs rattachées dans la même écriture ; saisie hors de
la sélection, seule la vignette saisie part. Étapes sans photo
(2026-12-26) : pendant un glisser, chaque étape du parcours qui n'a aucune
photo affichée paraît en section vide d'une ligne (`.parcours-photo-section.is-empty`,
« Déposer ici », journées sans photo comprises — `emptyStops` de
`photoGridGroups`), cible de dépôt comme les autres ; au repos elles sont
masquées (`display: none` hors de `body.parcours-photo-dragging`), et leur
apparition est compensée dans le défilement pour garder la vignette prise
sous le pointeur. Rangées par étape, elles ne coupent jamais une série de
photos libres (avant ou après selon l'heure d'arrivée de l'étape) ; pas de
section pour les étapes dérivées (bases, retours au parking), comme dans
« Rattacher à… ». Sous un filtre, une étape dont les photos sont cachées
paraît vide aussi : l'ordre écrit au dépôt (et par « Avant » / « Après »)
est toujours l'ordre COMPLET de l'étape (`stopOrder` du panneau, filtre
ignoré) — avant, il ne reprenait que les vignettes affichées, et les
photos cachées par le filtre perdaient leur rang. Le détail
offre « Ordre dans l'étape » : `.parcours-photo-move-prev` / `-next` et le
rang `.parcours-photo-rank` (« 2 / 5 »). Rangs stockés par photo pour UNE
étape (`sortStop`, `sortIndex`) : `orderInStop` (parcours_photos.mjs) met
d'abord les photos qui ont un rang pour l'étape où elles sont rattachées,
puis les autres dans l'ordre de prise de vue — une photo rattachée ailleurs
depuis garde un rang sans effet, une photo nouvellement rattachée arrive à
la fin. L'ordre vaut pour la grille et pour la lecture (`photosByStop`,
masquées exclues), et survit à « Exporter tout » (clé de lieu remappée,
oubliée avec un lieu supprimé avant l'export). Relevé : `photoStops` de
`getParcoursSnapshot()` ; exemple e2e « ordre des photos » de
`parcours-photos.spec.mjs`.

**Photo ouverte sur la carte, étape choisie d'un clic** (2026-12-05,
parcours_plan.mjs › `setPhotoFocus` / `pickStop`) : tant que le détail
d'une photo est ouvert ET l'onglet Photos affiché, une couche à part
(`parcours-photo-focus`, z 1059 — SOUS le plan, pour que la pastille et
son numéro restent lisibles ; jamais cliquable) marque d'un anneau orange
l'étape de la photo, d'un repère l'endroit de la prise de vue (EXIF ou
trace) et d'un trait pointillé les deux. Orange : distinct du halo bleu de
la sélection de la liste des étapes. Une nouvelle photo hors de la vue
(marge 40 px) y ramène la vue, sans zoomer davantage (`view.fit`, `maxZoom`
= zoom courant). La couche suit la visibilité du plan (cachée en lecture)
et est redessinée avec lui (l'étape a pu bouger). « Sur la carte »
(`.parcours-photo-pick` dans le détail, `.parcours-photo-bulk-pick` dans
la barre de sélection, `aria-pressed`) arme le choix : le clic suivant sur
une étape y rattache la photo ou la sélection (choix manuel, une requête),
sans ouvrir de bulle — une pile s'ouvre d'abord en éventail, une base est
refusée (toast), un clic hors des étapes, Échap, un second appui, un clic
de vignette, un changement de sélection, la sortie de l'onglet ou le départ
d'une lecture renoncent. Relevés `photoFocus` (`{ id, stopKey, lon, lat,
drawn }`, `drawn` = rôles dessinés triés : `link`, `photo`, `ring`) et
`stopPicking` de `getParcoursSnapshot()` ; exemple e2e « carte : la photo
ouverte… » de `parcours-photos.spec.mjs`.

**Photos d'une étape ailleurs dans la page** (`stopPhotoStrip`,
parcours_data.js) : la bulle d'une étape sur la carte (4 vignettes au
plus) et sa ligne dans la liste des étapes (5, sous le texte — hors du
bouton, qui n'en contient pas d'autre) montrent ses photos, celles que
montre la lecture (masquées exclues), puis « +n ». Un clic ouvre la photo
dans l'onglet Photos (`showPhoto` du panneau : bulle fermée, sélection
vidée, filtre « Toutes » si le courant la cachait, vignette et détail
amenés en vue).

**Glisser-déposer** (`bindParcoursFileDrop`, parcours_upload.mjs) : des fichiers déposés
n'importe où sur la page vont au parcours ouvert — les images aux photos
(l'onglet Photos s'ouvre), les `.gpx` aux traces, une musique à Animation >
Musique ; les autres sont signalés, et rien n'est envoyé sans parcours
ouvert. Exception : un export de parcours (`.json` ou archive `.zip`
« Exporter tout ») est **importé** — il crée un parcours et passe donc même
sans parcours ouvert ; un json qui n'est pas un export reçoit le refus du
serveur, comme par le sélecteur de fichiers. Sans ce gestionnaire, le
navigateur ouvrirait le fichier à la place de l'application. Un glisser
parti de la page elle-même (`dragstart` vu par le document) n'est jamais
un envoi : Chrome présente une image glissée comme un fichier (`Files`),
et une vignette glissée puis lâchée revenait en double, à 320 px
(corrigé le 2026-12-05).

### Réglages par photo (lot 8, migration v15)

Colonnes de `parcours_photo` : `hidden`, `caption` (200 caractères, espaces
resserrés), `aspect` (`original`, `1:1`, `4:3`, `3:4`, `16:9`), `focus_x` /
`focus_y` (0-100 %), `zoom` (100-300 %). Null = défaut (photo entière,
centre, 100 %).

- **Masquée** : toujours un indice (rattachement, ancre d'heure), mais
  absente de `photosByStop` — ni dessinée ni comptée dans le temps d'écran.
  La changer reconstruit le parcours (refusé pendant une lecture).
- **Favorite** (`favorite`, migration v24, aussi en sélection groupée et
  en filtre de la grille) : orne les cartons — ouverture (la première
  favorite montrée), journées (la première de chaque journée ; « Jour 1 »
  ne répète pas celle de l'ouverture), fin (mosaïque carrée de 5 au plus,
  réparties sur tout le parcours) — et passe en premier au-delà du
  plafond quand il ne garde que les premières (`photoFavorites` de
  `buildParcoursTimeline`). Choix : `cardPhotos` (parcours_photo_layout.mjs,
  parmi les photos que la chronologie montre, dans son ordre — photos
  prises en chemin comprises (`legPauses`), à la journée de l'étape d'où
  part leur trajet ; aucune avec « Aucune photo dans la vidéo »). Sans
  favorite, les cartons restent du texte. Peintes
  au-dessus du texte (pleine taille préchargée dès l'ouverture, attendues
  avant un enregistrement, comptées dans les photos manquantes). Relevés :
  `scene.cardPhotos` (choix) et `scene.cardPhotosDrawn` (peintes à la
  dernière image) de `getParcoursSnapshot()`. La changer reconstruit le
  parcours (refusé pendant une lecture), comme « Masquée ».
- **Légende** : la balise `{legende}` du gabarit d'affichage.
- **Cadrage** (`photoCropRect`, `parcours_photo_layout.mjs`) : la plus
  grande fenêtre aux proportions voulues, réduite de 1/zoom, centrée sur le
  point focal et gardée dans l'image. Sélecteur sur la vignette (glisser, ou
  flèches : 1 %, Maj = 10 %), enregistré au relâchement ; au clavier, la
  fenêtre suit chaque appui mais l'envoi attend 400 ms sans frappe (ou la
  sortie du sélecteur) — une touche maintenue envoyait une requête par
  répétition, dans le désordre possible. Proportions, zoom et point focal
  passent par ce même brouillon (`saveCrop`, parcours_photos_panel.mjs),
  dont les envois se suivent. Légende et cadrage ne touchent que le
  dessin : la photo est remplacée en mémoire, sans reconstruction, et seul
  le détail est redessiné (pas la grille des vignettes).

### Affichage dans la vidéo (lot 9)

Préférence globale `parcours_photo_display` (`coerce_parcours_photo_display`
de settings_manager.py, `normalizePhotoDisplay` côté client, mêmes bornes) :
c'est le **défaut**, surchargé par le parcours ouvert depuis le 2026-11-23
(colonne `photo_display`, migration v25, JSON épars validé par
`clean_parcours_photo_display_value` ; copié par la duplication et
l'export) — même principe que `playback` : avec un parcours ouvert, un
réglage ne vaut que pour lui ; sans parcours ouvert, il écrit le défaut.
La pastille « Parcours » du titre porte le modèle ; un bandeau en tête de
la carte (`photoDisplayScope`) n'apparaît que quand le parcours a ses
propres réglages — son apparition signale la surcharge — et propose
« Revenir aux réglages par défaut » (surcharges oubliées) et « En faire
les réglages par défaut » (le défaut prend les réglages effectifs, le
parcours n'a plus de surcharge). Parcours ouvert **sans photo** : la
colonne est verrouillée —
les réglages ne peuvent rien montrer — et un hint l'annonce ; sans
parcours ouvert elle reste active, puisqu'elle écrit le défaut. Clés :

| Clé | Valeurs (défaut en premier) |
|---|---|
| `layout` | `stop` (près de l'étape), `fixed` (emplacement fixe), `strip` (bande), `none` (aucune photo) |
| `side` | près de l'étape : `auto` (vers le centre de l'écran ; haut-droite près du centre, pour que la caméra qui suit ne la fasse pas basculer ; choisi à la première image d'une pile et gardé tant qu'elle est montrée — `sideMemo` —, la caméra lissée déplaçant encore l'étape à l'arrivée et au départ), `top-right`, `top-left`, `bottom-right`, `bottom-left` |
| `anchor` | emplacement fixe : `top-right` et les 7 autres ancres des images, à 16 px du bord |
| `leader` | trait de l'étape vers la carte (près de l'étape, emplacement fixe) : `false` |
| `stack` | pile (près de l'étape, emplacement fixe) : les photos d'une étape se posent les unes sur les autres, décalées et inclinées selon leur rang, et la pile s'efface d'un bloc après la dernière : `false` |
| `pin`, `pin_size` | vignettes sur la carte (près de l'étape, emplacement fixe) : au lieu de s'effacer, chaque photo (la pile entière avec `stack`) descend en 4 quanta vers une petite pile attachée à son étape, et y reste jusqu'à la fin ; grand côté 40-160 px CSS : `false`, 72 |
| `pin_shape` | forme des vignettes : `card` (la carte en petit, en petite pile inclinée) ou `round` (médaillon : voir ci-dessous) : `card` |
| `pin_group` | regroupement des vignettes qui se chevauchent à l'écran (voir ci-dessous) : `true` |
| `strip_edge`, `strip_reset`, `strip_all` | bande : `bottom` / `top` / `left` / `right` ; vidée à l'arrivée sur la première étape d'une nouvelle journée (bande complète : seulement les photos de la journée en cours) : `false` ; bande complète, toutes les photos en gris dès le départ : `false` |
| `size` | grand côté de l'image, 120-600 px CSS : 220 |
| `frame` | `postcard` (marge blanche, ombre), `polaroid` (marge basse épaisse), `rounded` (coins arrondis, ombre), `plain`, `stamp` (timbre : papier blanc dentelé, un chemin creusé de demi-cercles — rien n'est effacé du canevas de la carte), `tape` (marge de carte postale et deux bandes de scotch translucides aux coins du haut), `film` (pellicule : bandes noires perforées en haut et en bas, légende sur bandeau) |
| `tilt` | ± 2,5° en alternance : `true` |
| `effect` | `fade`, `slide`, `zoom` (courbes d'`images_render.mjs`), `pop` (« Depuis l'étape » : la photo sort du point de son étape en grandissant, avec un léger rebond, et y rentre à la sortie ; repli sur `zoom` quand l'étape est hors de l'écran ; en bande, elle part de son étape vers sa place en grand) |
| `ken_burns` | zoom lent pendant l'affichage, mouvement alterné d'une photo à l'autre (voir ci-dessous) : `false` |
| `flash` | éclair de déclencheur sur l'étape (ou le point d'arrêt d'une photo en chemin) à l'arrivée de chaque photo, 5 quanta (`photoFlashesAt`, `drawShutterFlash`), sous les cartes ; coupé en mouvement réduit ; relevé `photoFlashes` : `false` |
| `duration`, `max_per_stop` | 1,5 s par photo (0,5-6), 4 photos au plus en temps cumulé par étape (1-12) |
| `overflow` | au-delà du plafond : `share` (toutes, chacune plus brève), `first` (les favorites puis les premières prises, à leur durée entière, montrées dans l'ordre de prise de vue ; les suivantes n'ont pas de créneau, donc ni pile, ni vignette, ni repère sur la barre) |
| `en_route` | photos prises en chemin (voir ci-dessous) : `false` |
| `pano_pan` | panoramas parcourus : une photo d'au moins 2:1 sans cadrage choisi (`isPanorama` ; un cadrage ou un zoom prime) est montrée dans une fenêtre 16:9 qui glisse de gauche à droite pendant son créneau (`pan` des cartes, adouci ; `panoramaRect` au dessin) — vignettes et piles gardent la dernière position ; coupé, la photo entière en bande : `true` |
| `day_recap` | planche de la journée (voir ci-dessous) : `false` |
| `caption` | gabarit `{legende}`, `{etape}`, `{heure}`, `{jour}`, `{date}` (120 caractères ; vide : pas de légende) |

- **Chronologie** : `photoSlots` (créneaux : arrivée + 2 quanta, puis une
  photo après l'autre, fondu de 2 quanta). Avec `overflow: first`,
  `buildParcoursTimeline` ne garde que les premières photos de l'étape
  (`stops[].photos`) — les rattachements (`photoStops` du relevé) ne
  changent pas. `duration`, `max_per_stop`, `overflow` et
  `none` changent le temps d'écran (`photoTimelineOptions`), donc la
  chronologie — appliqués à la fin d'une lecture en cours, comme le rythme.
  En **pause**, ils s'appliquent tout de suite : l'aperçu est arrêté (sa
  fin applique la chronologie), puis rouvert en pause sur la même photo
  (`reopenPausedAt`, parcours_data.js ; la première si elle n'a plus de
  créneau).
- **Styles tout faits** (`PHOTO_DISPLAY_PRESETS`, `photoDisplayPreset`) :
  Carte postale (= défaut), Carnet de voyage (scotch, pile, vignettes,
  depuis l'étape), Sobre (emplacement fixe, coins arrondis, zoom lent),
  Pellicule (bande vidée chaque jour, cadre pellicule), Diaporama (bande
  complète en bas, coins arrondis, zoom lent). Ils ne posent que placement et
  apparence — jamais durée, plafond, photos en chemin, légende ni taille ;
  le bouton du style que les réglages reproduisent est pressé
  (`aria-pressed`). Les réglages sont rangés sous des intertitres
  (Placement, Apparence, Mouvement, Temps d'écran), sans repli.
- **Temps d'écran** (`photoScreenTime`, sous l'intertitre du même nom) :
  « n photos montrées : 45 s sur 6 min 20 s de vidéo », au rythme courant
  (quanta des créneaux × durée d'un quantum) — refait à chaque
  reconstruction de la chronologie (réglage photo, rythme, durée imposée).
- **Aperçu automatique** (case « Montrer chaque réglage sur la carte »,
  cochée par défaut, retenue par navigateur dans `localStorage`
  `parcoursPhotoAutoPreview`) : un réglage changé au repos ouvre l'aperçu en
  pause sur la photo du détail (si la lecture la montre), sinon la
  première ; en pause sans photo à l'écran, il y saute. Jamais en lecture.
- **Mise en page** : `photoFrameAt(timeline, q, réglages, vue)` rend les
  cartes du quantum (centre, taille, cadre, rotation, opacité, effet, zoom
  lent, légende, trait) en px du canevas ; `parcours_photo_draw.mjs` les
  peint dans le `postrender` de la couche de la tête : filmées, et à la
  bonne échelle en capture haute résolution (`ratio`). Avec les vignettes
  sur la carte ou la bande, TOUTES les photos passées sont remises en page
  à chaque image : légendes mémorisées par créneau (`memoCaption`,
  parcours_play.mjs) et photos indexées par id — composer les légendes et
  chercher les photos linéairement coûtait ~17 ms par image pour 300
  photos (mesuré sous Node, 2026-11-23).
- **Bande** : la photo entre en grand au-dessus de la bande (en dessous pour
  une bande en haut, à côté pour une bande latérale — vignettes de même
  largeur, l'une sous l'autre), puis rejoint sa case en rétrécissant pendant
  le dernier tiers de son temps (4 quanta au plus) ; la bande défile vers la
  gauche (le haut) quand elle déborde, les vignettes sorties s'effacent.
- **Bande complète** (`strip_all`, `stripAllCards`) : toutes les photos de
  la lecture sont dans la bande dès le départ, centrée, en gris
  (`grey`, `ctx.filter = grayscale()` sur l'image seule, le cadre garde sa
  couleur) et estompées (`STRIP_DIM_ALPHA` = 0,7). Celle du moment sort de
  sa case du côté intérieur (`stripFocus` : montée sur le premier quart du
  créneau, 4 quanta au plus, descente sur le dernier), grandit jusqu'à la
  taille réglée avec un petit rebond (courbe `zoom`) et l'inclinaison
  réglée, reprend ses couleurs et sa légende, puis rentre et redevient
  grise. Trop longue, la bande défile en douceur pour garder la photo en
  cours au milieu (la suivante dès que la précédente rentre), fondu aux
  deux bords. Avec `strip_reset`, seulement la journée de la dernière étape
  atteinte, en fondu (`STRIP_DAY_FADE_Q`) autour des arrivées qui la
  bornent. L'effet d'apparition n'y a pas cours (champ masqué) ; mouvement
  réduit : ni rebond ni inclinaison. Vignettes au repos préparées une fois
  (`sprite`, comme les vignettes posées — `pinSprite`, gris compris dans la
  clé) ; la photo qui sort part de la miniature, gardée tant que la pleine
  taille n'est pas prête (`strip`). Relevé : `grey` et `thumb` des
  `photoCards` (exemple « bande complète » de
  `parcours-photo-display.spec.mjs`).
- **Vignettes sur la carte** : côté choisi par `pinDirection` parmi 8
  directions, la moins encombrée par le trajet (tout le parcours, chemins
  réels compris, passé et à venir) et les autres étapes dans un rayon de
  500 m, chaque point pesant d'autant plus qu'il est proche et dans l'axe.
  Calculé en distances au sol, une fois par étape : le côté ne change ni
  avec le zoom ni quand la caméra suit. Une vignette suit son étape à
  décalage fixe, avec un trait vers elle : rognée par le bord de l'écran
  plutôt que déplacée (elle ne glisse jamais par rapport à la carte), plus
  dessinée quand elle est hors de l'écran. Peintes depuis les miniatures
  (320 px), sous les photos montrées. Photo prise en chemin :
  `pointPinDirection`, même calcul autour de son point d'arrêt — posée
  sur son trajet, qui la traverse, sa vignette part en travers (elle
  allait toujours en haut à droite, souvent sur le trait).
- **Vignettes préparées** (`pinSprite`, parcours_play.mjs) : une vignette
  posée est dessinée une fois dans un petit canevas, puis recopiée à
  chaque image (opacité appliquée à la recopie, trait et nombre dessinés
  à part). Mesure (2026-11-24, `drawPhotoCard` × 300 vignettes,
  miniature 320 px, cadre carte postale) : en rendu logiciel (Chromium de
  Playwright), 26 ms par image en 1080p (dont ~6 ms d'ombre floutée,
  ~7 ms de réduction en qualité haute, le reste en découpe et tracés),
  77 ms en capture deux fois plus fine ; recopie : 1,6 et 7 ms. Dans
  Chrome accéléré, l'écart est noyé dans le bruit (l'ombre y est
  quasi gratuite). Clé : image, taille, cadre, inclinaison, forme,
  cercle, résolution (une capture haute résolution prépare les siennes) ;
  oubliées après 120 images sans servir, et avec l'image (`evictImage`).
  Relevé : `photosPinSprites` de `getParcoursSnapshot()`.
- **Médaillons** (`pin_shape: 'round'`) : un par étape, sans décalage ni
  inclinaison — chaque photo se pose sur la précédente, seule celle du
  dessus est dessinée. Pendant la seconde moitié de la descente, la carte
  s'efface et le médaillon paraît à sa taille (`round` 0..1, `pinSize`) ;
  posé, il fait `pin_size` de diamètre. Photo au cadrage carré (point
  focal), liseré blanc, cercle de la couleur de la journée
  (`dayColor` de la palette du style, journée de l'étape ou du trajet
  d'une photo en chemin — que les étapes soient colorées par journée ou
  non). Le trait vers l'étape s'arrête au bord du cercle. Nombre de photos
  (`badge`) dans une pastille de la même couleur dès que le médaillon en
  porte plusieurs.
- **Regroupement** (`pin_group`, `groupPins`) : à chaque image, en partant
  de la plus récente, une vignette (la pile d'une étape) dont le centre
  tombe à moins de 0,75 × `pin_size` d'une vignette gardée s'y ajoute et
  n'est plus dessinée — sa pile compte dans le nombre affiché par la
  gardée (médaillon : toujours ; carte : seulement quand elle en a absorbé
  d'autres, sa propre pile se voit déjà). En pixels écran : la vue
  d'ensemble regroupe, le zoom sépare. Grille de la taille du seuil, 9
  cases regardées par vignette.
- **Zoom lent** (`ken_burns`, `kenBurnsMotion`) : selon le rang de la
  photo, en alternance, avancée (+ 8 %), recul (− 8 %) ou travelling
  (fenêtre serrée de 12 % qui glisse d'un bord à l'autre, adouci, sens
  alterné à chaque cycle) ; un panorama n'a que l'avancée. La fenêtre
  (`kenBurnsRect`) garde le point focal du cadrage à sa place : le zoom va
  vers lui (centré pour un point focal au milieu). Relevé `kenBurns`,
  `kenBurnsShift` des `photoCards`.
- **Légende** (`photoCaptionText`) : une balise vide ne laisse pas de
  séparateur orphelin. `{heure}` : celle de la photo si elle est
  datée, sinon celle de l'étape (« ≈ » selon « Heures affichées »).
  Écrite dans la marge (carte postale, polaroid) ou sur un bandeau dégradé
  (coins arrondis, sans cadre), tronquée (…).
- **« Voir sur la carte »** (détail d'une photo, et « Voir la première photo
  sur la carte ») : ouvre l'aperçu en pause (`startPausedPreview`) et saute
  au créneau de la photo (`seekAnimationToDate`) — pour régler l'affichage
  sans rejouer le parcours.

### Planche de la journée (option `day_recap`)

Coupée par défaut, réglable par parcours. À la fin de chaque journée qui a
montré au moins `DAY_RECAP_MIN` (2) photos — étapes et photos en chemin
comprises, la dernière journée aussi —, le géocacheur reste sur sa
dernière étape `DAY_RECAP_Q` (30 quanta, 3 s) de plus, après les photos de
celle-ci et avant la nuit : la carte s'assombrit (comme la nuit), le titre
de la journée paraît, puis ses photos en vignettes carrées à bord blanc,
l'une après l'autre (fondu et petit rebond, fondu seul en mouvement
réduit), légèrement inclinées si « Légère inclinaison » est cochée.

- **Chronologie** (`buildParcoursTimeline`, option `dayRecapQ` posée par
  `photoTimelineOptions`) : `recapQ` et `recapPhotos` sur la dernière étape
  de la journée, inclus dans son `departQ` ; `dayRecaps(timeline)` →
  `[{ day, stop, photos, fromQ, toQ }]`, `dayRecapAt(timeline, q)` ajoute
  `progress` et `alpha`. Sous durée imposée, c'est un contenu à lire
  (plancher, comme un bloc photo). Compté dans le temps d'écran des
  photos (`photoScreenTime`).
- **Choix des photos** (`pickRecapPhotos`) : toutes jusqu'à
  `DAY_RECAP_MAX` (9) ; au-delà, les favorites d'abord, puis les autres
  réparties du début à la fin de la journée, dans l'ordre d'apparition.
- **Disposition** (`recapSheetLayout`, parcours_photo_layout.mjs) : grille
  (1 à 3 en une rangée, 2 × 2, 3 × 2, 4 × 2, 3 × 3), rangée du bas
  centrée, dans 72 % × 66 % de l'écran, 240 px CSS de côté au plus, écart
  de 14 % du côté (bord blanc et inclinaison ne se touchent pas) ; les
  vignettes arrivent pendant les premiers 45 % de la planche.
- **Dessin** (`drawDayRecap`, parcours_play.mjs) : peintes depuis les
  miniatures 320 px (préchargées pour toutes les photos montrées), la
  pleine taille à défaut ; carré au cadrage de la photo (point focal).
- **Relevé** : `scene.recaps` (planches de la chronologie) et
  `scene.recap` (`{ day, photos, alpha }` peinte à la dernière image) de
  `getParcoursSnapshot()` — exemple : « planche de la journée » de
  `parcours-photo-display.spec.mjs`.

### Photos en chemin (option `en_route`)

Choix du § 14 : une photo rattachée à rien n'est pas montrée — l'option,
coupée par défaut, revient dessus pour celles prises ENTRE deux étapes
(paysages, belvédères). Sélection (`routePhotos`, parcours_photos.mjs) :
géolocalisées (EXIF ou trace), datées, non masquées, sans
étape ; chacune va au trajet de sa journée dont la fenêtre [départ de A,
arrivée en B] contient son heure (45 min de marge ; à égalité, le trajet
le plus proche) — avant la première étape ou après la dernière : aucune.

Chronologie (`buildParcoursTimeline`, option `photosByLeg`) : chaque
trajet de jour porte ses photos (`leg.photos` : fraction de distance `f`
et point du trajet le plus proche, triées par f ; même plafond et même
dépassement qu'une étape) et s'allonge de leur temps d'écran. Le
géocacheur s'ARRÊTE au point de chaque photo le temps de la montrer
(`legPauses` : l'avancement `legTime` exclut les arrêts, l'adoucissement
du trajet est gardé) ; l'heure affichée passe par celle de la photo
(`legClock`). En durée imposée, l'arrêt est un plancher, comme les photos
d'une étape. Créneaux (`photoSlots`) : `route`, `leg`, `at` (point
d'arrêt), `stop: null`, fusionnés par fromQ ; chacun a sa pile, ancrée au
point (`view.pointPixel`) — vignette laissée sur la carte, trait, légende
(`{etape}` vide) comme les autres ; repère « en chemin » sur la barre de
chronologie. Elles restent proposées comme lieux (le texte de la carte
« photos hors des étapes » le dit selon l'option). Exemple e2e : « photos
en chemin » de `parcours-photos.spec.mjs`.

### Lieux proposés (lot 10)

Une photo géolocalisée à plus de 150 m de toute étape n'est rattachée à
rien, donc pas montrée. `suggestPhotoPlaces` (parcours_photos.mjs) regroupe
ces photos par journée du parcours : une photo rejoint un groupe à moins de
75 m de sa première photo, toutes sont donc à moins de 150 m du centre, où
le lieu est posé. Chaque groupe propose « Créer ce lieu » (nom facultatif,
heure de la première photo) : `POST /places`, puis les photos s'y rattachent
par position. Rien n'est stocké pour une proposition ignorée ; les photos
masquées, sans heure, hors des dates du parcours ou rattachées à la main ne
sont pas proposées.

## Traces GPS (lot 5 : `parcours_tracks.py`, `parcours_tracks.mjs`)

**À l'import** (table `parcours_track`, migration v13 ; colonne
`parcours.utc_offset_minutes`) :
- seuls les points de trace (`trk/trkseg/trkpt`) **horodatés** sont gardés,
  segment par segment (GPX 1.0 et 1.1) ;
- une trace GPS est un GPX horodaté : les formats TCX, FIT ou KML ne sont
  pas lus. Un GPX sans aucun point horodaté (traces sans heures, routes
  `<rte>`) ne peut pas caler les étapes : depuis le 2026-12-06, il devient
  un **tracé prévu**, qui guide seulement les trajets (section suivante) ;
- le nom retenu est celui du `<name>` enfant direct de `<trk>` (le premier
  si plusieurs traces), à défaut celui de `<metadata>` — une pile de
  balises donne le parent exact : le `<name>` d'un waypoint, d'un point de
  trace ou d'une extension ne compte pas (un export Garmin pose ses
  waypoints avant la trace, et le nom du premier ne devenait pas celui de
  la trace) ;
- un fichier sans point horodaté est refusé comme trace (`no_time`, ou
  `waypoints` s'il porte des `<wpt>`), puis repris comme tracé prévu ;
  seul un fichier de `<wpt>` sans trace ni route garde le refus
  `waypoints` (« c'est un fichier de géocaches, il s'importe depuis
  l'onglet Données de « Mes Géocaches » ») ;
- chaque segment est simplifié par un Douglas-Peucker en **distance
  synchronisée** (10 m) : un point est comparé à la position qu'aurait le
  marcheur à son heure sur le tronçon gardé. Un Douglas-Peucker purement
  spatial effaçait une pause sur place (points alignés), et l'heure
  interpolée était fausse de toute sa durée ;
- au-delà de 50 000 points après simplification, éclaircissement uniforme.

**Dédoublonnage** (`save_track`) : la trace simplifiée est sérialisée en
JSON canonique (exactement ce qui est stocké), dont l'empreinte sha256 est
comparée à celles des traces du parcours — une trace identique (même sous
un autre nom de fichier : le nom n'entre pas en compte) rend l'existante
sans rien créer, comme les photos. Contrôle et insertion sous le même
verrou que le plafond de 50 : un double est reconnu même parcours plein.

**Heure locale** (`resolveUtcOffset`), les traces étant en UTC — résolue
**par journée** depuis le 2026-12-25 : la source retenue (la première
disponible du tableau) donne un décalage pour chaque date, pas un seul
pour tout le parcours. Photos et indices sont groupés par jour mural (une
journée sans valeur prend celle du jour daté le plus proche — continuité
du voyage — et non celle d'une autre source, qui la contredirait peut-être) ;
le fuseau de l'ordinateur est évalué à chaque date. Un changement d'heure
ou de fuseau en cours de parcours ne décale donc plus les journées
suivantes d'une heure (heures des traces et du GPS, photos situées par la
trace, `<time>` de l'export GPX, bornes de la coupe). Seul le réglage
manuel reste uniforme — c'est un choix de l'utilisateur. Le résumé de la
carte Traces GPS liste les valeurs distinctes quand elles varient
(« UTC+02:00 / UTC+01:00 ») ; `uniform` et `utcOffsetPerDay` du snapshot
les relisent.

| Ordre | Source |
|---|---|
| 1 | réglage du parcours (« Heure locale des traces », carte Traces GPS) — uniforme |
| 2 | médiane des `OffsetTimeOriginal` des photos, par jour de prise de vue |
| 3 | médiane des écarts entre heures murales situées sur la trace (étapes Lab, photos géolocalisées, à moins de 50 m) et heure UTC du passage, au quart d'heure, par jour mural |
| 4 | fuseau de l'ordinateur, évalué à chaque date |

**Rattachement** (`matchStopsToTracks`) :
- la distance est mesurée au **tronçon** de trace (projection, heure
  interpolée), pas aux points : une ligne droite simplifiée n'en garde que
  les bouts ;
- un **passage** est une suite de tronçons à moins de 100 m de l'étape,
  le jour de l'étape. Le passage retenu est celui où l'on s'attarde le
  plus (on cherche la cache ; un aller-retour repasse vite), la durée
  comptée étant le temps passé **dans le rayon**, interpolé tronçon par
  tronçon — une longue ligne droite qui frôle la cache ne pèse que sa
  traversée, pas sa durée entière (avant le 2026-12-25, elle comptait
  pour toute sa durée et pouvait caler l'étape sur le mauvais passage) ;
- l'**arrivée** est le premier instant du passage à moins de max(30 m,
  2 × distance minimale) ;
- les bases ne sont pas rattachées.

Cette heure devient une **ancre** : raison `track`, après l'heure épinglée
et celle des Labs, avant celle des photos.

**Diagnostic par trace** (`trackDiagnosis`, affiché dans la ligne de la
trace de la carte Traces GPS) : une trace qui ne cale aucune étape alors
que le parcours a des étapes positionnées porte un avertissement —
« Hors des dates du parcours » si elle est entièrement en dehors de la
plage du parcours en heure locale (mauvais fichier, ou décalage UTC mal
deviné qui la sort de la fenêtre), « Ne passe à moins de 100 m d'aucune
étape » sinon, avec une incitation à vérifier l'heure locale des traces
tant que le décalage n'est pas réglé à la main. Diagnostic approximatif,
jamais une accusation : une trace peut légitimement passer loin de toute
cache (trajet autoroutier enregistré) — dates ou instants illisibles, rien
n'est affiché.

**Vrai chemin** (`trackLegPaths`) : entre deux étapes consécutives
rattachées au même segment d'une trace, dans l'ordre du temps, le trajet est
la portion de trace. Sa longueur remplace la distance à vol d'oiseau, et
le trait comme le géocacheur la suivent (`legCut`, `legPoints` de
parcours_timeline.mjs). Ces trajets ont le mode `track`.

**Rythme proportionnel** : la durée d'un trajet vient désormais de
l'horaire (arrivée − départ, ancres comprises), et non plus de
l'estimation seule.

Au repos, les traces sont tracées sous le plan (fin trait gris). La
`reconstructWithEvidence` de parcours_tracks.mjs enchaîne traces puis
photos et remplace `reconstructWithPhotos` dans la page.

**Suppression** (bouton de la ligne de la trace, panneau Traces GPS) :
confirmée par une modale qui nomme la trace et dit la suppression
définitive — la trace n'existe plus côté serveur ensuite, irrécupérable
sans le fichier d'origine. Elle n'entre pas dans Annuler/Rétablir, qui ne
porte que sur les ajustements.

**Raccourcir une trace** (2026-12-07) : bouton ciseaux de la ligne de la
trace. L'éditeur s'ouvre sous la ligne (`.parcours-track-trim`) et
travaille **une journée du parcours à la fois** (heure locale du
parcours) : une trace peut couvrir plusieurs jours (archive hebdomadaire
du GPS, montre jamais arrêtée) quand le parcours n'en couvre qu'un. Choix
de la journée (`.parcours-trim-day`) quand la trace en touche plusieurs ;
curseurs « Début » / « Fin » du premier au dernier point ENREGISTRÉ de la
journée (`trimDays` de parcours_track_trim.mjs, à la seconde) ; la carte
cadre cette partie de la trace. Trace hors des dates du parcours : toute
sa durée, avec un avertissement. « Garder cette partie » retire le début
et la fin de la journée jusqu'à ses bornes, sans toucher aux autres
journées du parcours, et ce qui déborde des dates du parcours
(`keepOps`, une seule requête `ops`) ; garder toute la journée reste
possible quand la trace déborde. « Ne garder que les dates du parcours »
(`.parcours-trim-window`, affiché si la trace déborde) retire seulement
le débordement. Une trace d'un seul tenant sur plusieurs jours (GPS
éteint la nuit, sans nouveau segment) : une coupe qui tombe dans le trou
de la nuit n'invente pas de point (`CUT_GAP_S`/`CUT_GAP_M`, même règle
côté page et serveur) — sinon couper une journée laissait un bout de
trait vers minuit. Un clic sur une autre journée de la trace est ignoré.
**Repères des caches** : sous chaque curseur, un drapeau vert à
l'arrivée à la première cache de la journée et un drapeau rouge au départ
de la dernière (`cacheMarks` ; lieux, bases et retours au parking
exclus), pour couper l'approche depuis le parking ou le retour. Une cache
calée sur la trace éditée prend ses heures sur la trace : arrivée `t` et
départ `leaveT` du rattachement (`matchStopsToTracks`, dernier instant du
passage au plus près de la cache) — la visite reconstruite n'est qu'une
estimation selon le type (40 min pour une multi). Sinon, l'horaire
reconstruit (arrivée, arrivée + visite), marqué « ≈ » dans la légende.
Un clic sur un drapeau ou sur la légende y place la borne la plus proche ;
« De la première à la dernière cache » choisit la partie entre les deux.
Un repère hors de la trace de la journée n'a pas de drapeau et sa légende
est grisée. Relevé : `trackTrim.edit.marks` (`kind`, `key`, `t`,
`onTrack`). La trace éditée est repassée en foncé
sur le plan, la partie choisie en jaune sous liseré sombre (features
`trimTrack` / `trimSel` de parcours_plan.mjs, sous les étapes ; un
déplacement des curseurs ne change que leur géométrie). Un clic à moins de
12 px de la trace y place la borne la plus proche dans le temps — repéré
au temps plutôt qu'à la position : une boucle repasse au même endroit.
Pendant l'édition, les trajets ne se glissent pas (`canEditLegs`).
« Garder cette partie » coupe le début et la fin ; « Retirer cette
partie » enlève un morceau (au milieu : deux segments, sans ligne entre
eux — par exemple le temps passé à autre chose pendant la balade). Les
coupes s'enchaînent sur la trace courante, l'éditeur reste ouvert et
reprend toute la trace relue. La première coupe garde la trace complète
(`parcours_track.original_segments`) : la ligne de la trace l'annonce
(« Raccourcie — trace complète : … ») et « Rétablir la trace complète »
(confirmé) annule toutes les coupes d'un coup. Comme la suppression, une
coupe n'entre pas dans Annuler/Rétablir des ajustements. Effets : la trace
relue (`reloadAdjustments(…, { tracks: true })`), les heures de passage et
les trajets sur la trace sont recalculés. Une trace raccourcie reste le
double de son fichier (un nouvel envoi rend `duplicate`), et une trace du
GPS se juge sur sa version complète (`full_span`, gps_tracks.py) : elle
reste « déjà importée ». Limites : une trace en cours du GPS relue plus
longue (`grown`) remplace la trace raccourcie, coupes comprises ; l'export
ZIP du parcours écrit la trace raccourcie (sans la version complète).
Relevés : `tracks[].trimmed/start/end/segments` et `trackTrim` (`edit` de
l'éditeur avec sa journée `day`, `plan` : partie peinte, nombre de morceaux et de points) de
`getParcoursSnapshot()` ; tests « raccourcir une trace » et « … de
plusieurs jours » de `parcours-tracks.spec.mjs`, `CutTests` de `tests/test_parcours_tracks.py`.

**Features mémoïsées** (`parcours_plan_features.mjs`, 2026-12-06) : le
plan est entièrement reconstruit à chaque geste (vidé puis rempli), et la
projection des dizaines de milliers de points d'une trace y dominait tout
(~80 % d'un rendu sur une trace de 50 000 points, banc
`tools/parcours_plan_bench.mjs` — ~7 ms ramenés à ~1,6 ms par geste, ×4,5).
Or ces features ne dépendent que des segments de la trace ou du tracé
prévu — style fixe, jamais de survol ni de sélection — et leurs objets ne
sont jamais mutés en place : une relecture (envoi ou retrait d'un fichier,
changement de parcours) les remplace entièrement. Leurs features
reprojetées sont donc mémoïsées en WeakMap sur l'identité de l'objet
trace/tracé et remises dans la source aux mêmes rangs ; l'invalidation est
automatique, sans chemin à maintenir. Testé sous Node
(`tests/js/parcours_plan_features.test.mjs`, le bundle `ol` vendored y est
chargé en global) et en e2e (dessin identique après un geste, features
retirées à la suppression — `parcours-tracks.spec.mjs`).

## Visites du GPS (`gps_visits.py`, `parcours_gps_panel.mjs`)

Un GPS Garmin de géocaching tient le journal des caches loguées sur place
dans `Garmin/geocache_visits.txt` (« field notes ») : une ligne par log,
`code,instant UTC,type,"commentaire"`, en UTF-16 avec BOM
(`GC12ABC,2025-07-12T08:14Z,Found it,"TFTC"`). L'instant est celui où le
joueur a validé **sur place** : la meilleure heure possible pour une étape.

**Import** (carte « GPS Garmin » d'Enrichir, bouton « Lire le GPS ») :
- détection des volumes portant un dossier `Garmin` (lecteurs amovibles ou
  fixes sous Windows — `GetDriveTypeW` 2 ou 3, ni réseau ni CD, boîte « pas
  de disque » coupée par `SetThreadErrorMode` ; `/media`, `/run/media`,
  `/mnt` sous Linux ; `/Volumes` sous macOS). `MYGCFLOW_GPS_ROOTS`
  (chemins séparés par `os.pathsep`) remplace la détection — tests et GPS
  montés ailleurs. Un GPS = un `id` (sa racine), seule clé acceptée par
  l'import ; plusieurs branchés : la carte propose de choisir. Le modèle
  affiché vient de `Garmin/GarminDevice.xml` ;
- repli « Choisir le fichier… » (même route, multipart) ;
- les GPS récents en **MTP** (sans lettre de lecteur : GPSMAP 65/66/67…)
  ne sont pas détectés — passer par le fichier ; certains écrivent
  `geocache_logs.xml` au lieu du journal texte, format non lu à ce jour ;
- décodage : BOM UTF-16/UTF-8, sinon UTF-16 deviné aux octets nuls, sinon
  UTF-8 puis Latin-1 ; CSV (virgules et retours à la ligne dans le
  commentaire entre guillemets) ; lignes illisibles ignorées, fichier sans
  aucune ligne lisible refusé (`not_visits`) ;
- types : `Found it`, `Attended`, `Webcam Photo Taken` → trouvaille ;
  `Didn't find it` → DNF ; le reste (note, maintenance, non tenté) est
  gardé mais ignoré du parcours.

**Progression** : la lecture du journal est immédiate, mais la recherche
des caches à situer parcourt tous les GPX/GGZ du GPS — plusieurs secondes
sur un gros GGZ, sans quoi la page semblait figée. Elle tourne donc en
tâche de fond (`run_gps_import_task`, exclusive) dont le message dit
l'étape et le fichier en cours (« Fichier 2 sur 5 : vacances.ggz · 3 / 5
caches situées »), la valeur suivant les octets lus (au prorata des
entrées compressées dans un GGZ). La carte affiche un bloc de progression
(titre : GPS, visites lues, trouvailles et DNF ; barre indéterminée le
temps de lire le journal, puis déterminée ; pastille qui tourne dans
« Lire le GPS ») et un bouton « Arrêter » : annulation coopérative,
vérifiée entre fichiers et tous les 2 000 waypoints, qui écourte la
recherche seulement — les visites sont enregistrées avec les caches déjà
situées (`report.stopped`). Fin : barre verte et coche ~1,2 s (maintien
purement visuel, la carte reste utilisable), bilan gardé sous les boutons
(`#parcoursGpsResult`), toast, et surlignage bref (`is-gps-new`) des
étapes que la lecture vient de caler ou d'ajouter. Relevé
`getParcoursSnapshot().gps.progress` (`phase` : `detect`, `read`,
`search`, `done` ; `title`, `detail`, `value`) et `gps.result`.

**Stockage** : table `gps_visit` (migration v38), **partagée par tous les
parcours** — le journal est cumulatif, un parcours créé plus tard en
profite même GPS vidé depuis. Clé d'unicité code + instant + type : relire
le GPS n'ajoute que les nouvelles visites. Hors de `/clear_database` et
des exports de parcours ; « Oublier ces visites » vide la table.

**Situer une cache inconnue** : à l'import, les caches visitées que ni le
My Finds ni une fiche lue par le favori ne placent sont cherchées dans les
GPX (`Garmin/GPX/*.gpx`) et GGZ (`Garmin/GGZ/*.ggz`, zip de GPX) des GPS
branchés — sans sous-dossiers (traces archivées). Nom, type, D/T et
position sont recopiés dans la ligne : l'étape reste placée GPS débranché.

**Dans les entrées** (`parcours_dataset.build_days`) : fenêtre UTC
débordant d'un jour de chaque côté de la plage, jour local d'une visite
par le décalage réglé du parcours, sinon le fuseau de l'ordinateur à cet
instant (repli du client `resolveUtcOffset`).
- trouvaille ou DNF existant : `gpsTime` = la visite de même catégorie du
  même jour local, sinon la plus proche à un jour près ;
- trouvaille du GPS dont le code est **absent du My Finds** (à toute date)
  et qui n'est pas déjà posée à la main dans ce parcours : étape `find`
  marquée `gps`, **clé = code GC** — la même qu'une fois le My Finds
  réimporté, les ajustements la suivent. Position : saisie ou corrigée sur
  la fiche lue > relevée sur le GPS > publiée de la fiche ; sans position,
  comptée `missing_position` et listée dans `gpsUnplaced` ;
- DNF du GPS sans log DNF ni trouvaille de la cache ce jour-là (et
  parcours avec DNF) : étape `dnf` marquée `gps`, clé
  `dnf:gps:<code>:<jour>` ;
- `collect_codes` y ajoute les codes GC visités : « Compléter depuis
  geocaching.com » peut relire leur fiche (nom, type, position) ;
- `finds_extent` compte les trouvailles du GPS (jour local de
  l'ordinateur) : au retour de vacances, le formulaire de création propose
  le dernier jour du GPS, avant tout réimport du My Finds.

**Reconstruction** (`gpsAnchors` de parcours_tracks.mjs) : sur le parcours
reconstruit, `gpsTime` + décalage des traces → minutes locales, gardées
seulement si l'heure tombe le jour de l'étape (une étape déplacée vers une
autre journée perd son heure du GPS). Ancre de raison `gps`, après l'heure
épinglée et celle des Labs, **avant la trace** : c'est l'instant de la
validation, la trace n'en donne qu'une approche. Calculées avant le
rattachement aux traces, qui se cale sur l'ordre qu'elles règlent.

**Liste et relevé** : une étape du GPS seul porte `data-gps` et « lue sur
le GPS » dans son détail. `getParcoursSnapshot().gps` : `times` (clé →
HH:MM des ancres appliquées), `stops` (clés des étapes du GPS seul),
`unplaced`, `visits`. Spec `parcours-gps.spec.mjs` ; tests
`tests/test_gps_visits.py` et `tests/js/parcours_tracks.test.mjs`.

Pistes : enrichir ces étapes depuis geocaching.com à la demande (la
collecte les inclut déjà), lire `geocache_logs.xml` et les GPS en MTP.

## Traces du GPS (`gps_tracks.py`, `parcours_gps_tracks_ui.mjs`)

Le GPS branché a aussi la trace de la balade : plutôt que de la chercher
dans ses dossiers, « Chercher sur le GPS » (section Traces GPS) liste
celles qui touchent les journées du parcours, et la lecture des visites
les propose dans la foulée (« Le GPS a aussi enregistré 2 traces… »,
bouton « Voir » qui ouvre la section et lance la recherche).

**Où** : `Garmin/GPX/Current/Current.gpx` (trace en cours),
`Garmin/GPX/Archive/*.gpx` (archives automatiques) et `Garmin/GPX/*.gpx`
(traces enregistrées à la main), sur tous les volumes `Garmin` branchés
(mémoire interne et carte SD). Les noms d'archives varient — date et heure
de début suivies du mode d'archivage, « … Day.gpx », « … Auto.gpx »… selon
le modèle et le réglage (« quand plein », quotidien, hebdomadaire) — : ils
ne servent que d'indice.

**Datation** (`time_span`) : heure du premier point de trace lue dans les
64 premiers Kio, du dernier dans les 64 derniers (chez Garmin, les
waypoints précèdent la trace) ; relecture complète seulement si ces bords
ne disent rien et que le fichier fait moins de 8 Mo. Un fichier qui
mentionne `groundspeak` dans son début est une Pocket Query, écarté. Le
stockage USB d'un GPS est lent et l'archive peut compter des centaines de
fichiers : les archives dont le nom porte une date ne sont datées que si
elle laisse un recouvrement possible (une archive court au plus jusqu'au
début de la suivante, ± 1 jour pour l'heure du GPS) ; un nom sans date est
toujours daté. Fenêtre du parcours : minuit du premier jour → minuit après
le dernier, en heure locale (décalage réglé, sinon fuseau de
l'ordinateur — `utc_window`).

**Liste** : pour un fichier à cheval sur la fenêtre (archive
hebdomadaire, trace commencée la veille), la partie gardée est calculée
en lisant le fichier entier — sans cela, une trace déjà importée (donc
recadrée) ne serait jamais reconnue. `status` : `new`, `imported` (une
trace du parcours commence au même instant, à 2 min près, et finit au
moins aussi tard) ou `grown` (même début, fin plus tardive : la trace en
cours relue le soir). La page affiche jour et heures locales, nom du
fichier et état ; cases cochées pour les traces nouvelles, désactivées
pour les déjà ajoutées. `id` : empreinte opaque du chemin — la page ne
manipule jamais de chemin, l'import recalcule la liste depuis les GPS
branchés (`gone` si le fichier a disparu).

**Import** (tâche de fond exclusive, progression « Trace 2 sur 3 :
… ») : lecture par `parse_gpx` comme une trace envoyée, points hors de la
fenêtre retirés (`_crop` — les points gardés d'un segment restent d'un
tenant), puis `save_segments` (simplification, dédoublonnage, plafond de
50, nom = `<name>` de la trace, sinon le nom du fichier). Une trace
`grown` remplace l'ancienne dans la même écriture (`replace_id`) : relire
le soir la trace en cours importée le midi ne fait pas de doublon. Bilan
dans la section et en toast ; la liste se relit ensuite.

Relevé : `getParcoursSnapshot().gps.tracks` (`phase`, `tracks`) et
`gps.offer` (traces proposées après la lecture des visites). Tests
`tests/test_gps_tracks.py`, spec `parcours-gps.spec.mjs`.

## Tracés prévus (`parcours_planned.py`, `parcours_planned.mjs`)

Un GPX préparé (Visorando, IGN Rando…) donne la forme du sentier sans
heures. Il ne cale aucune étape, contrairement à une trace GPS, mais il
guide les trajets.

**Import** : même bouton et même dépôt que les traces. `upload_track`
tente d'abord une trace (`parcours_tracks.save_track`). Sur un refus
`no_time` ou `waypoints` (aucun point horodaté : Visorando joint ses
waypoints d'étapes à la trace), le fichier passe à
`parcours_planned.save_planned`. La réponse porte `kind` (`track` ou
`planned`), et le toast le dit (« 1 tracé prévu ajouté »). Seul un fichier
de waypoints sans trace ni route garde le refus « fichier de géocaches ».
Un GPX sans aucun segment de 2 points est refusé `empty` (« ni trace ni
route »). Les points de trace (`trkseg`) comme de route (`rte`, exports
IGN) sont lus, horodatés ou non, altitude (`ele`) comprise. Chaque segment
est simplifié par un Douglas-Peucker spatial (5 m), qui garde aussi tout
point s'écartant de plus de 5 m de la pente du tronçon gardé (sommets,
cols : le dénivelé d'une portion reste juste). Longueur et dénivelé
positif (hystérésis 3 m) sont mesurés sur le tracé complet. Table
`parcours_planned` (migration v35), 50 tracés au plus par parcours,
dédoublonnés sur le contenu simplifié comme les traces. Servis avec les
traces (`planned` de `/inputs` et de `/adjustments?tracks=1`). Supprimés
avec le parcours, exportés dans l'archive (`planned/*.gpx`, relus par
`save_planned`) et, depuis le 2026-12-06, copiés à la duplication — à la
différence des photos et des traces GPS : ils sont légers, et les détachements
`plannedOff` copiés avec les ajustements resteraient sinon sans objet.

**Rattachement** (`matchPlanned`, côté page, à chaque reconstruction) :
géographique. Pour chaque journée et chaque segment de tracé :
1. chaque étape est projetée sur le tracé : chaque passage à moins de
   300 m (`PLANNED_RADIUS_KM`) donne une position candidate — une boucle
   ou un aller-retour en donnent plusieurs. Les étapes hors de l'emprise
   du tracé (élargie du rayon) sont écartées sans parcourir ses segments ;
2. une programmation dynamique choisit, étape par étape, un candidat ou
   aucun, de sorte que deux étapes consécutives rattachées avancent le
   long du tracé. Les deux sens sont essayés (tracé dessiné à l'envers).
   Elle vise le plus de trajets possible, au plus près du tracé. Une
   portion absurde (plus de 5 × la distance entre les étapes + 2 km) ne
   compte pas ;
3. un trajet entre deux étapes consécutives rattachées prend la portion
   entre leurs positions. Plusieurs tracés : chaque trajet garde le plus
   proche.

Le coût du rattachement ne dépend pas de la taille des tracés : chaque
segment n'est projeté (longueurs cumulées, emprise) et indexé qu'une fois
par version de la donnée — les objets viennent du serveur et ne sont
jamais mutés en place, l'identité du tableau de points est donc une clé de
cache sûre (WeakMap, libérée avec lui, comme pour les features du plan de
`parcours_plan_features.mjs`) —, et la recherche des passages d'une étape
ne mesure que les segments de sa cellule d'une grille spatiale (256 m,
marge 364 m, dans la projection locale du tracé ; au-delà de la marge, un
rayon de recherche plus large rebascule sur le balayage complet). Le
regroupement des passages par indices de segments consécutifs reproduit
exactement le balayage séquentiel : le rattachement est inchangé, mesuré
par le harnais `tools/parcours_planned_bench.mjs` (trois tracés de
8 000 points, cent étapes : ~16 ms par reconstruction avant, moins d'une
après) et par comparaison bit à bit sur entrées aléatoires.

Ambiguïté connue : une boucle dont seules les étapes de départ et
d'arrivée (au même endroit) et une étape du milieu sont connues se lit
dans les deux sens ; une étape de plus lève le doute (test « boucle » de
tests/js/parcours_planned.test.mjs).

**Effets** (`plannedEffects`) : la portion est raccordée aux étapes
(`anchorPath`). Sa durée est au pas du mode doux (ou du mode imposé, à
pied ou à vélo), plus 1 h par 600 m de montée (`ASCENT_M_PER_HOUR`), plus
les bouts hors sentier à pied. Elle entre dans l'horaire comme un
itinéraire (`legHints`) : le trajet reste à pied même au-delà de 1,5 km.
Les trajets d'un tracé prévu ne sont pas routés.
**Priorités** (`rebuild` de parcours_data.js) : trace GPS > retouche du
trajet (points de passage, tracé à la main) > tracé prévu > itinéraire
calculé > ligne droite. Un trajet dont le mode imposé n'est ni à pied ni à
vélo ne suit pas le tracé. Un trajet peut s'en **détacher** : `plannedOff` de
l'ajustement du segment `leg:<départ>><arrivée>` (colonne
`parcours_override.planned_off`), géré par « Détacher du tracé » /
« Suivre le tracé prévu » dans son panneau de la liste. Supprimer le
dernier tracé prévu d'un parcours efface ces détachements devenus sans
objet — sans quoi ils survivraient orphelins dans les ajustements.

**Affichage** : le tracé est en fin pointillé vert sous le plan (rôle
`planned`), les trajets qui le suivent sont dessinés par-dessus. La ligne
de trajet de la liste dit « tracé prévu » (`data-planned` : `on` /
`off`). Le panneau Traces GPS liste chaque tracé : longueur, D+, nombre de
trajets qui le suivent, et un avertissement s'il n'en guide aucun. Sa
suppression (bouton de la ligne) est confirmée par une modale qui nomme le
tracé et, le cas échéant, dit le nombre de trajets qui le suivent — ils
repasseront à l'itinéraire calculé ou à la ligne droite.
Relevé : `planned` de `getParcoursSnapshot()` (`routes`, `legs`,
`drawn`). Exemple : `parcours-planned.spec.mjs`.

## Itinéraires (lot 6 : `parcours_routing.py`, `parcours_routing.mjs`)

Option globale `parcours_routing`, **désactivée par défaut** (carte
« Itinéraires » de l'onglet Données).

| Fournisseur | Accès | Conditions |
|---|---|---|
| **FOSSGIS** (défaut) | OSRM, `routing.openstreetmap.de/routed-<foot\|bike\|car>/route/v1/driving/...`, sans clé | 1 requête/s au plus, sans garantie de disponibilité ; adresse réglable (`fossgis_url`) |
| **openrouteservice** (option « plus fiable ») | `api.heigit.org/openrouteservice/v2/directions/<profil>/geojson` (ex-`api.openrouteservice.org`, fermée le 2026-11-24 ; l'ancienne adresse enregistrée est réécrite au chargement), clé gratuite de l'utilisateur | 2 000 itinéraires par jour, 40 par minute, 50 points par itinéraire |

**Côté serveur** :
- appels faits par Flask, jamais par la page, avec un User-Agent
  « MyGCFlow/<version> » et un débit limité par fournisseur ;
- une requête par **suite** de trajets consécutifs de même profil dans une
  journée (50 points au plus), découpée ensuite trajet par trajet : les
  étapes d'OSRM, les `way_points` d'openrouteservice ;
- chaque trajet est gardé dans **`route_leg_cache`** (fournisseur, profil,
  adresse effective du serveur, extrémités arrondies au 1e-5°), partagé par
  tous les parcours — changer `fossgis_url` ou `ors_url` ne ressert pas les
  géométries de l'ancien serveur, qui restent retrouvées si l'adresse
  revient (les lignes antérieures à ce périmètre de clé ont été vidées,
  migration v36). Un trajet
  sans route possible y est gardé sans géométrie : le verdict est
  re-vérifié après 30 jours (`NO_ROUTE_TTL_DAYS`) — une route nouvelle ou
  un fournisseur réparé peut alors répondre ; les itinéraires trouvés, eux,
  sont gardés (vidéo reproductible) tant qu'ils sont relus. Chaque lecture
  servie du cache rafraîchit `last_hit_at` (au plus une écriture par jour
  et par ligne) ; au démarrage de l'application, `purge_cache` oublie les
  lignes non relues depuis 90 jours (`CACHE_PURGE_AFTER_DAYS`) — chaque
  glisser d'un point de passage écrit deux tronçons à des positions
  intermédiaires jamais redemandées, et la table grossirait sans fin. Le
  critère est la relecture plutôt que la correspondance avec les parcours
  actuels : la table ne garde des extrémités que leur empreinte sha1, pas
  leurs coordonnées, et une ligne encore utile à la reproductibilité est
  précisément une ligne encore relue. « Pas de route » portant sur toute
  une requête de plusieurs trajets : openrouteservice nomme le point fautif
  dans le message de son erreur 2010 (« ... coordinate 1: ... » — le rang
  dans les coordonnées de la requête) ; les trajets qui le touchent sont
  alors directement sans route et seules les sous-suites de part et
  d'autre sont redemandées (`_split_unroutable`, récursivement — un autre
  point peut y être nommé), sans dichotomie. Les verdicts sans indice
  (OSRM NoRoute/NoSegment, openrouteservice 2009 ou message non reconnu),
  eux, sont re-découpés par dichotomie jusqu'à isoler le ou les coupables
  (`_route_chunk`) — dans les deux cas, les trajets routables voisins
  gardent leur itinéraire.
  La bissection est bornée par un budget d'appels par requête
  (`MAX_CALLS_PER_REQUEST`) et par une durée maximale
  (`MAX_REQUEST_DURATION_S`, 240 s — sous le délai client de 300 s pour que
  la page reçoive toujours les résultats partiels) : une suite entièrement
  sans route (île sans voirie) y coûterait sinon jusqu'à une centaine
  d'appels temporisés dans une seule requête HTTP — les trajets non
  tranchés restent non calculés
  et non gardés, et chaque calcul en résout de nouveaux (`truncated` de la
  réponse). Une erreur fournisseur en cours de bissection ne fait pas tout
  perdre : les verdicts déjà tranchés sont écrits en cache, et le
  fournisseur probablement en panne n'est plus sollicité de la requête.
  La lecture du verdict puis l'insertion sont sous un verrou
  (`_cache_write_lock`) : deux calculs simultanés du même trajet (deux
  onglets) mettent à jour la même ligne au lieu que le second la réinsère
  en violation de la contrainte d'unicité.
  « Recalculer » ignore le cache (`force`) ; « Réessayer », proposé après
  un échec ou une annulation, reprend le calcul sans l'ignorer ; « Vider
  le cache » oublie tous les itinéraires gardés (tous fournisseurs, tous
  parcours — `GET`/`DELETE /api/parcours/routes/cache`), qui seront
  recalculés au prochain besoin ;
- une erreur « indisponible » (réseau, serveur) est retentée une fois,
  espacée (`RETRY_DELAY_S` par fournisseur) : une panne passagère ne
  suspend pas tout le calcul ; quota et clé ne sont jamais retentés. La
  retentative est comptée au débit comme tout appel — l'intervalle minimal
  du fournisseur est mesuré depuis elle, pas depuis le premier essai ;
- en cas d'échec (réseau, quota, clé), les trajets restent non calculés,
  avec un message, et l'API répond quand même 200 ;
- la clé openrouteservice est stockée dans settings.json mais **jamais
  renvoyée** par `GET /api/settings` (`ors_key_set` seulement) ;
- OSRM est appelé avec `continue_straight=false` : le profil voiture
  interdit sinon le demi-tour aux étapes, et le trajet qui repart d'une
  cache faisait une boucle pour revenir ;
- les deux fournisseurs reçoivent `radiuses` (`SNAP_RADIUS_M` : 1 km à
  pied et à vélo, 3 km en voiture), rayon de recherche du chemin le plus
  proche de chaque étape. openrouteservice le borne à 350 m par défaut —
  au-delà (cache dans les bois), erreur 2010 et trajet en ligne droite ;
  un serveur qui refuse le paramètre (erreurs 2003/2004) est retenu
  (`_ors_radius_refused`) et redemandé sans. OSRM, lui, cherche sans
  limite par défaut : une cache sur une île était « calculée », rattachée
  à une route du continent — un verdict différent d'openrouteservice pour
  la même cache. Au-delà du rayon, les deux disent « pas de route » de la
  même façon : le NoSegment d'OSRM nomme le point hors réseau (« ... for
  coordinate n »), exploité comme l'erreur 2010 (`_UnroutablePoint`,
  pas de dichotomie) ;
- **sentiers de randonnée** (case de la carte, `foot_profile: hiking`,
  `walking` par défaut) : les trajets à pied passent en `foot-hiking` chez
  openrouteservice, profil interne `hike` — aussi la clé du cache, les deux
  variantes d'un trajet ne s'écrasent pas. Sans effet sur FOSSGIS (un seul
  profil piéton) : la case y est grisée.

**Mode d'un trajet** (`legModeFor`, `forcedLegMode` de
parcours_reconstruct.mjs) :
- celui imposé pour ce trajet : à pied, vélo, voiture, train, ferry, avion,
  ligne droite ;
- sinon celui de ses deux bouts, de gare à gare, de port à port ou
  d'aéroport à aéroport (ci-dessous) ;
- sinon le mode doux du parcours — à pied jusqu'à 1,5 km, ou à vélo
  jusqu'à 20 km (`bikeMaxKm`) dans un parcours à vélo —, en voiture
  jusqu'à 300 km, en ligne droite au-delà — à vol d'oiseau.

**Train, ferry, avion** (2026-12-28, `TRANSIT_MODES`). La liste des modes,
leurs pictogrammes et leurs couleurs par défaut ont une source unique,
`parcours_modes.mjs` (côté serveur : `TRAVEL_MODES` de parcours_style.py).
Ces trois modes :
- se choisissent à la main, ou se déduisent des lieux ; à la distance
  seule, le train et le ferry ne sont jamais devinés (rien ne les distingue
  de la voiture) ;
- ne sont pas routés (`ROUTE_PROFILES` n'a pas d'entrée pour eux) : la
  ligne est droite pour le train et le ferry, un arc pour l'avion ;
- ont leur estimation de durée (`legForKm`), attente comprise : train
  10 min puis 80 km/h, 180 au-delà de 50 km (détour ×1,2) ; ferry 20 min
  puis 35 km/h (détour ×1,1) ; avion 45 min puis 750 km/h ;
- ferment une boucle de parking **sans** retour à la voiture : on embarque
  sans elle, et un parking près de la gare n'ajoute pas d'aller-retour.

« En ligne droite » reste un choix de dessin, sans moyen de transport.

**De gare à gare, de port à port, d'aéroport à aéroport** (2026-12-29,
`HUB_MODES` et `hubLegMode` de parcours_modes.mjs) : deux lieux ou bases de
même catégorie qui se suivent donnent le train, le ferry ou l'avion.
- Distance minimale à vol d'oiseau, sinon la catégorie ne prouve rien :
  1,5 km entre deux gares (correspondance à pied), 200 m entre deux ports
  (quais voisins), 80 km entre deux aéroports (Roissy – Orly se fait par la
  route). En dessous, la règle de distance ordinaire.
- Les deux lieux doivent **se suivre** : l'ordre automatique garde les paires
  ensemble (« Paires de gares », dans « Reconstruction d'une journée »).
- Un indice, pas un choix. Priment sur lui : le mode imposé, un tracé prévu
  suivi (la randonnée de gare à gare), le mode d'une boucle de parking
  déclarée. Sur une trace GPS, il remplace la voiture ; à l'allure de la
  marche (ou du vélo, dans un parcours à vélo), la vitesse l'emporte.
- Décidé une seule fois, par la reconstruction : `leg.hub` à côté de
  `leg.mode`, absent quand autre chose a décidé. Routage, chronologie, plan
  et liste le lisent ; `leg.forced` reste null, donc pas de cadenas, et
  « Automatique (en train) » dans le choix du mode.
- Entre deux journées aussi (`arrivalModeFor`) : `day.arrivalMode` vaut ce
  mode au lieu d'une nuit. Le choix propose alors « nuit » (`legMode:
  "night"` de la clé `night:<date>`, refusé sur un trajet « leg: »).


**Arc d'un vol** (`flightArc`, parcours_arc.mjs) : l'orthodromie, le plus
court chemin sur le globe, en 48 segments. Elle se courbe vers le pôle sur
la carte — nettement sur Paris – New York, à peine sur Paris – Nice : sous
12 % de flèche (`ARC_MIN_BULGE`), la courbure est complétée du même côté (à
gauche du sens de parcours pour un vol plein nord ou plein sud).
- Pour quels trajets (`isFlight`) : ceux que la tête montre en avion, choisis
  ou devinés (au-delà de 300 km), entre deux journées aussi. « En ligne
  droite » imposé reste une droite ; une trace GPS du vol ou des points de
  passage priment.
- Où : `buildParcoursTimeline` le pose comme `path` du trajet, avec
  `arc: true` — trait, tête, caméra et vue 3D le suivent sans code à eux ;
  le plan au repos le calcule de son côté (`arcCoords`). Les vues d'ensemble
  l'incluent, il monte plus haut que les étapes.
- Un dessin, pas un chemin relevé : les kilomètres restent ceux du sol, et
  il reste un trajet estimé pour l'option des pointillés (`isEstimatedLeg` —
  ne pas tester `leg.path` pour savoir si le chemin est réel).
- Limite : pas d'arc quand le vol franchit le méridien 180 (la carte 2D
  garde les longitudes brutes et le traverserait d'un bord à l'autre).
Ajouter un mode : `parcours_modes.mjs`, `TRAVEL_MODES` et sa couleur dans
parcours_style.py, `legForKm`, les libellés (`travelModeLabel`,
stats_panels.js), le champ couleur du gabarit, l'icône
(`generate_icons_subset.py`), `defaultValues.json` et les thèmes d'exemple.

**Trajet entre deux journées** (2026-12-28) : une nuit par défaut (voile
sombre, lune, pointillés), sauf de gare à gare, etc. (ci-dessus). La première ligne de chaque journée sauf la
première (`.parcours-leg.parcours-night`, `data-leg-key="night:<date>"`)
permet d'en choisir le mode — vol, train de nuit, route du soir. Le trajet
devient alors un voyage : trait plein à la couleur du mode, pictogramme du
mode, ni voile ni lune, durée allongée de celle d'un trajet, carton du jour
reporté à la fin (`cardFromShare` du trajet), ligne sur le plan (feature
`night: true`, sans point de passage ni dessin), kilomètres comptés sous ce
mode dans les Stats. L'ajustement est attaché à la **date d'arrivée**
(`nightOverrideKey`), pas aux deux étapes : réordonner la veille ou changer
d'hôtel le garde. Dans la chronologie, `leg.night` reste vrai (c'est
toujours la transition entre deux journées) et `leg.forced` porte le mode ;
« est-ce une nuit ? » se demande à `isPlainNight(leg)`. La ligne est absente
quand la journée commence là où la précédente a fini (moins de 50 m), et
dans une vue filtrée.

**Parcours à pied ou à vélo** (`soft_mode` du parcours, `walk` par
défaut) : un parcours se fait entièrement à pied ou entièrement à vélo, la
voiture restant choisie pour les longs trajets. Réglé au formulaire du
parcours (« Entre les caches proches ») ou par la bascule `#parcoursSoftMode`
de la barre des étapes (PATCH, puis reconstruction : durées, ordre — le
coût d'insertion `detourMinutes` suit le mode doux —, itinéraires au
profil vélo ou piéton, pictogrammes). Lu par `reconstructParcours` dans
`inputs.parcours.soft_mode` (une option `softMode` explicite prime) et
rendu dans le résultat (`softMode`), d'où le routage (`routeRuns`), la
chronologie (`timeline.softMode`) et la liste le reprennent. Copié à la
duplication, exporté, importé (absent d'un ancien export : à pied). Un
retour au parking (boucle depuis un lieu « parking ») vaut aussi pour une
boucle à vélo. Relevé : `softMode` et `days[].legModes` de
`getParcoursSnapshot()` — exemple « parcours à vélo » de
`parcours-adjust.spec.mjs`.

**Choisir le mode** : dans la liste des étapes, une ligne de trajet
(`.parcours-leg`, `data-leg-key="<départ>><arrivée>"`) sépare deux étapes
consécutives — pictogramme et mode effectif (le même que la tête de
lecture), distance, durée de l'horaire, « trace GPS » le cas échéant ; un
cadenas et la couleur d'accent signalent un mode imposé. Un clic ouvre le
choix : « Automatique (…) » (ce que l'app choisirait : selon les deux
lieux reliés, la distance à vol d'oiseau, ou la vitesse sur une trace), à pied, à vélo, en voiture,
en train, en ferry, en avion, en ligne droite. Aussi au départ d'une base (le trajet du matin depuis
l'hôtel). Lignes masquées dans une vue filtrée (recherche, « à
vérifier »), où deux lignes voisines ne sont pas deux étapes consécutives.
Lâcher une étape glissée sur une ligne de trajet l'insère entre ses deux
étapes.

**« Masquer les trajets courts »** (menu « ⋯ » de la barre d'outils des
étapes, bascule persistée en `localStorage['parcoursHideShortLegs']` —
globale, pas propre au parcours —, désactivée par défaut) : sur un power
trail, la ligne « à pied · 0,1 km · 1 min » intercalée entre chaque cache
double la liste sans rien apporter. Quand l'option est active, une ligne
de trajet est masquée quand TOUTES ces conditions sont réunies
(`isRoutineShortLeg` de parcours_reconstruct.mjs, testé dans
tests/js/parcours_stops_legs.test.mjs) :

1. la distance affichée (le `km` calculé par `renderLegRow`, itinéraire
   ou trace compris) est strictement inférieure à 0,5 km ;
2. le mode effectif est le mode doux du parcours (`softMode`) — le trajet
   « routine » attendu : tout mode inhabituel (une voiture sur un parcours
   à pied) reste visible ;
3. rien de particulier : ni mode imposé, ni trace GPS, ni tracé prévu,
   ni points de passage, ni état de routage particulier — une erreur, une
   attente, un calcul ou un verdict « pas de route » restent visibles ;
   seul « itinéraire calculé » n'est pas particulier, étant l'état
   permanent de tout trajet routé quand les itinéraires sont actifs.

Comme pour les boucles repliées, la ligne reste dans le DOM avec ses
dataset — elle porte simplement l'attribut `hidden`. Quand c'est l'option
qui la masque, elle porte aussi `data-short-leg-hidden="true"` : le repli
en place d'une boucle et cette option se combinent sans se révéler l'un
l'autre (le dépliage ne retire que le masquage de boucle), et basculer
l'option re-rend la liste.

Depuis le 2026-12-06, quand les itinéraires sont actifs, la ligne porte aussi
l'état du calcul (`data-route-state`) : « itinéraire calculé », « pas de
route : ligne droite » (verdict du service, distinct d'une ligne droite
choisie), « calcul en attente » ou « en cours », « erreur de calcul ». Le
panneau du trajet répète le diagnostic et propose « Recalculer ce trajet »
(`.parcours-leg-route-recompute`) : la requête forcée ne reprend que les
waypoints de ce segment (`runsForLeg`), sans redemander les trajets voisins ;
pendant une boucle de calcul, l'action est grisée plutôt que de tuer la
requête en vol. Un échec du fournisseur est aussi suffixé au résumé des
étapes (« échec des itinéraires »), visible sans ouvrir la section
« Itinéraires ». Relevé : `routing.legStates` de `getParcoursSnapshot()`.

Le choix est **attaché au segment** : ajustement de clé
`leg:<départ>><arrivée>` (`legOverrideKey`), avec `legMode` seul. Depuis le
2026-12-06, un réordonnancement qui brise le segment reporte ce mode sur les
trajets de remplacement (voir « Points de passage » ci-dessous), dans le
même geste annulable ; avant, la ligne restait en base, sans effet, tant
qu'elle n'était pas remise à « Automatique » ou effacée par « Réinitialiser
les ajustements ». Ses bouts « place:<id> », passages de base
compris (`place:<id>:<date>:start`), sont recollés à la duplication, à
l'import (`_remap_place_key`) et à l'annulation d'une suppression de lieu
(`remapPlaceKey` de parcours_adjust.mjs) ; elle n'entre pas dans le compte
`orphanedOverrides`. Ancien format (avant le 2026-12-02) : `legMode` posé
sur la clé de l'étape de départ, valable pour le trajet qui en part quel
qu'il soit — lu à défaut du segment, et converti (segment posé, ancienne
valeur effacée dans le même envoi) dès que le mode de ce trajet est
rechoisi.

Ni la nuit ni un trajet déjà sur une trace GPS ne sont routés. Sans
itinéraire, un mode imposé change quand même l'estimation (vélo : 15 km/h,
détour ×1,2). Un trajet en ligne droite (imposée, ou au-delà de 300 km)
porte le mode `straight` dans la reconstruction ; sa durée reste estimée
comme en voiture. Chaque trajet reconstruit garde son mode imposé
(`forced`), repris par la chronologie : sur une trace, le pictogramme suit
le mode imposé plutôt que la vitesse.

**Côté page** (`rebuild` puis `ensureRoutes` de parcours_data.js) :
1. le parcours s'affiche d'abord avec ce qui est connu ;
2. les suites sont d'abord relues en une seule requête groupée
   (`batch`, relecture du cache seule, jamais d'appel au fournisseur) :
   une journée en voiture alterne les profils à chaque cache, et la
   relecture du cache serveur suite par suite coûterait un aller-retour
   à chacune pour rien. Seules les suites dont un trajet manque encore
   sont ensuite calculées, une à une, puis tout est reconstruit ;
3. les durées des itinéraires (`legHints`, stationnement de 5 min ajouté en
   voiture) remplacent les estimations dans l'horaire, et leurs chemins
   s'ajoutent aux tracés (la trace GPS reste prioritaire). Un trajet routé
   garde son mode (`walk`, `bike`, `car`).

**Mémoire de l'ordonnancement** (2026-12-06, `orderMemo`) : un rebuild en
chaîne jusqu'à six reconstructions complètes — trois passes internes de
`reconstructWithEvidence` (sans ancres, ancres traces, ancres photos),
rejouées avec les indices de trajets. Or les indices n'entrent que dans les
retours au parking et l'horaire, jamais dans l'ordre de passage : chaque
rebuild porte une Map partagée par toutes ses reconstructions, et une
journée dont la clé (date, heures sûres et leur provenance, extrémités dont
la fin de la veille, réglages) est déjà connue saute intrus, 2-opt et
insertion au moindre détour pour ne garder que la suite — retours au
parking et horaire, qui dépendent des indices. Sorties rigoureusement
identiques (harnais `tools/parcours_rebuild_bench.mjs`, comparaison complète
anciens/nouveaux résultats) ; rebuilds mesurés 27 à 50 % plus courts, sans
surcoût quand l'ordonnancement change d'une passe à l'autre. La mémoire
meurt avec le rebuild : un geste suivant repart d'une Map neuve.

Depuis le 2026-12-06, la clé du cache de page porte les coordonnées des
extrémités du trajet : une étape déplacée (glisser sur le plan, ajustement
`position`, déplacement d'un lieu) fait redemander ses itinéraires au lieu de
resservir l'ancien chemin.

Depuis le 2026-12-06 aussi, une seule boucle de calcul tourne à la fois
(`activeLoop` de parcours_routing_ui.mjs) : un geste pendant le calcul
(déplacement, mode imposé, réordonnancement) ne le relance pas — les trajets
nouvellement utiles sont demandés à sa fin, par la chaîne reconstruction →
chronologie → `ensureRoutes`. Avant, chaque geste tuait la boucle en vol et
en repartait une : la réponse déjà demandée au fournisseur était jetée avant
d'être gardée, puis les mêmes suites étaient redemandées — doublons chez le
fournisseur (quota openrouteservice, règle 1 req/s de FOSSGIS) et threads
waitress occupés. Changer de parcours, de fournisseur, de clé
openrouteservice, de profil sentiers, ou désactiver les itinéraires
interrompt la boucle en vol (`routeSeq++`) : ses itinéraires déjà calculés
restent gardés côté serveur, et la boucle tuée relit l'état courant à sa fin
pour couvrir ce que l'appel qui l'a remplacée ne demandait pas.

**Raccord aux étapes** (`anchorPath` de parcours_routing.mjs) : le
fournisseur rattache chaque étape au chemin le plus proche, et son
itinéraire commence et finit sur ce chemin. Le trait passait donc à côté
d'une cache éloignée du sentier, et deux trajets consécutifs rattachés à
deux chemins différents « sautaient » de l'un à l'autre. Chaque chemin est
prolongé en ligne droite jusqu'à ses deux étapes (au-delà de 3 m,
`ANCHOR_MIN_KM`) : c'est le bout hors sentier. Cas limite : deux étapes
qui se rattachent au MÊME point du chemin (caches proches d'un même côté
de rue) — le service répond un chemin réduit à ce point, distance nulle ;
c'est un trajet valide, entièrement marché hors chemin (le raccord le
reconstruit : étape, point de rattachement, étape), pas un « pas de
route ». Sa longueur s'ajoute à la
distance, et sa durée est comptée à pied (`walkKmh`), quel que soit le
mode : en voiture, c'est la marche de la route à la cache. Le raccord est
fait par la page : le cache du serveur garde l'itinéraire brut, et les
itinéraires déjà gardés en profitent. Au-delà de 100 m de raccords
(`OFFROAD_MIN_KM`), la ligne du trajet l'affiche — « dont 800 m hors
chemin » : la part du « calculé » qui est une ligne droite à travers
bois ou bord d'eau. Relevé : `routing.pathEnds` de
`getParcoursSnapshot()` (« from>to » → [début, fin]).

**Plan au repos** (`renderLayer` de parcours_plan.mjs) : la ligne du plan
suit le chemin connu de chaque trajet — portion de trace GPS ou itinéraire
calculé (`legPathOf`, le même que la lecture) —, la ligne droite à défaut ;
redessinée à la fin de chaque calcul. Relevé : `planLineVertices` (date →
sommets de la ligne, plus que d'étapes dès qu'un trajet suit un chemin).

Une **journée de randonnée** entière à pied (trajets de plus de 1,5 km
compris) : sélectionner ses étapes (Maj+clic), puis « Trajet pour y
aller… » → « À pied » dans la barre de sélection.

### Points de passage d'un trajet

Repères donnés au calcul d'itinéraire quand il choisit le mauvais chemin
(sentier parallèle, route au lieu du chemin).

- **Donnée** : champ `via` ([[lon, lat, liaison?], …], dans l'ordre du trajet) de
  l'ajustement du segment `leg:<départ>><arrivée>` (colonne
  `parcours_override.via`, JSON, migration v34), à côté de `legMode`.
  Réservé aux clés `leg:`, 100 points au plus depuis le 2026-12-06
  (`MAX_VIA_POINTS` — 25 auparavant), arrondis au 1e-6°. La constante
  cliente est partagée dans `parcours_via.mjs` ; celle du serveur vit dans
  `parcours_store.py`, sans mécanisme de synchronisation autre qu'un test
  qui les compare. Liaison facultative (3e élément, `VIA_LINKS`) :
  `line` (ligne droite imposée) ou `route` (chemins du service imposés) ;
  absente = automatique ; `[]` ou `null` les effacent, et la ligne qui n'a
  plus qu'eux disparaît. Copiés à la duplication, exportés, importés. La
  table unique des champs de parcours_adjust.mjs (fusion locale,
  historique, recollage d'un lieu) les porte.
- **Répartition au réordonnancement** (2026-12-06,
  `parcours_leg_split.mjs`) : quand un geste d'ordre (flèches,
  glisser-déposer, groupe, retour à l'ordre automatique) brise un trajet
  retouché, ses retouches ne restent plus orphelines. Les points de passage
  — y compris ceux produits par un tracé à la main, qui est enregistré sous
  cette même forme — sont projetés sur le chemin parcouru avant le geste
  quand il est connu (trace, itinéraire, ligne brisée), sinon sur la
  polyligne de contrôle départ → points → arrivée ; chacun rejoint le
  nouveau trajet dont la portion le couvre. Le mode imposé et le
  détachement du tracé prévu sont reportés sur toute la chaîne. À
  l'envers (inversion), les points sont retournés ; si les deux étapes ne
  sont plus dans la même journée, il n'y a plus de suite de trajets et les
  retouches sont retirées. Deux chaînes peuvent se recouvrir sur un même
  segment (transposition de deux étapes aux modes distincts) : le mode de
  la chaîne la plus courte prime, répartition la plus directe — avant le
  2026-12-25 le premier ajustement lu l'emportait et l'autre mode
  disparaissait. L'ancienne clé est vidée, un toast résume la
  répartition (ou ce retrait), et l'opération complète — réordonnancement,
  répartition, nettoyage — forme un seul Annuler/Rétablir. Si plusieurs
  étapes insérées ne suivent pas l'ordre géographique, le premier passage
  sur une portion de l'ancien chemin garde ses points, sans les dupliquer
  sur le trajet qui y revient en arrière.
- **Calcul** (`routeRuns` de parcours_routing.mjs) : un trajet à points
  de passage devient des tronçons [départ, p1], [p1, p2]…, routés dans la
  même suite que ses voisins. Leur clé de page (`partKey`) contient leurs
  deux bouts : déplacer un point ne redemande que les deux tronçons qui
  le touchent. Le serveur ne change pas : il route une suite de points et
  garde chaque tronçon par coordonnées. `run.legs[i]` dit de quel trajet
  est chaque tronçon. Le plafond de 100 n'est pas une limite fournisseur :
  openrouteservice accepte 50 points par requête (la borne commune retenue,
  `MAX_RUN_WAYPOINTS` / `MAX_WAYPOINTS` ; OSRM rend sa propre borne
  configurable côté serveur), et les suites sont déjà découpées à
  cette taille. Il borne le coût d'un trajet dessiné puis routé — 101
  tronçons, donc trois lots de calcul pour ce seul trajet quand tout est
  routable — et la taille de l'ajustement. La bissection des lots
  entièrement sans route peut multiplier les appels, bornée par
  `MAX_CALLS_PER_REQUEST` et le temps de requête.
  Un tracé à la main laissé en lignes droites, cas courant d'un sentier
  inconnu du service, ne coûte lui aucune requête. L'export GPX des étapes
  ne porte pas ces points ; hors
  calcul, durées et rendu les traitent linéairement sans autre plafond.
- **Liaison d'un point** (`viaLink`) : un tronçon qui touche un point
  `line` n'est pas demandé au service (`run.lines` ; une suite peut n'avoir
  que des lignes, `keys` vide, jamais envoyée). En automatique, un point
  que le service rattache à plus de 50 m de lui (`VIA_SNAP_KM`) est jugé
  hors de ses chemins : ses deux tronçons passent en ligne droite
  (`autoLines` des effets). Sans cela, un sentier inconnu du service (cas
  réel du 2026-12-06) faisait repasser le trajet par la route : le point,
  rattaché à la route voisine, restait à l'écart du tracé. `route`
  impose le service quand la détection se trompe (point posé un peu loin
  d'un chemin connu).
- **Recollage** (`routeEffects`) : tronçons mis bout à bout, durées et
  distances additionnées. Un tronçon sans route ou relié en ligne droite
  passe en ligne droite, au pas du mode. Un trajet entièrement en lignes
  droites garde sa ligne brisée et sa durée au pas (le tracé voulu). Seuls les deux bouts du trajet sont raccordés aux étapes
  (`anchorPath`) : un point de passage est un repère pour le calcul, pas
  un lieu où aller, et le chemin passe par le sentier le plus proche sans
  aller-retour jusqu'au point. Tant qu'un tronçon manque, `drafts` donne
  la ligne brisée par les points : le geste se voit tout de suite.
- **Sans itinéraire** (ligne droite imposée, au-delà de 300 km, ou
  itinéraires désactivés) : `straightViaPaths` trace la ligne brisée par
  les points, sans changer l'estimation de durée — c'est déjà un tracé à
  la main. Un trajet porté par une trace GPS ignore ses points : la trace
  prime, et ses repères ne sont pas dessinés.
- **Trace GPS ou pas** : `legPaths` mêle désormais traces, itinéraires et
  lignes brisées. Les usages qui en déduisent « trace GPS » (mode de la
  ligne de trajet, pictogramme) lisent `trackPathOf` ; la chronologie
  reçoit `trackLegKeys` (sans elle, tout chemin non routé reste une
  trace).
- **Sur le plan** (parcours_plan.mjs) : glisser le tracé d'un trajet pose
  un point là où on le lâche. Un `ol.interaction.Pointer` est ajouté après
  `Translate`, donc consulté avant lui et avant le déplacement de la
  carte. Il ne prend que les appuis sur un tracé (repère sous le pointeur :
  la main reste au repère). Un appui sans mouvement (< 4 px) reste un
  clic. Pendant le geste, un repère fantôme et deux traits pointillés
  montrent où le point s'insère. Le rang du nouveau point : après les
  points que le tracé atteint avant le segment saisi (`viaInsertIndex`).
  Chaque ligne du plan porte `legs` ([{ key, from, to, start, end }],
  indices de sommets) pour retrouver le trajet visé (`legAtPixel`). Les
  points se glissent (Translate, leur liaison les suit) ; leur bulle dit
  comment ils sont reliés et propose « Automatique / Chemins / Ligne
  droite », et « Retirer ». Repère bleu : relié par les chemins ; orange :
  en ligne droite (imposée ou détectée). Le tracé survolé prend le curseur « main » et une bulle
  d'aide. Au repos seulement, ajustements déverrouillés.
- **Dans la liste** : la ligne de trajet affiche « n points de passage »
  (`data-via`). Son panneau explique le geste et propose « Dessiner le
  trajet » et « Effacer les points de passage ».
- **Trajet mis en évidence** (2026-12-07) : le trajet qu'on modifie est
  repeint sur le plan par-dessus son trait, en jaune (`LEG_FOCUS_COLOR`,
  `#fab005`, absent des palettes du trait) sous un liseré sombre — celui
  ouvert dans la liste (`setPickedLeg`, appelé par le rendu de la liste
  avec `editLegKey`), celui survolé sur la carte (son tracé ou l'un de ses
  points de passage, gardé pendant le glisser, oublié quand le pointeur
  quitte la carte) et celui en cours de tracé à la main. Sur une ligne de
  journée, seule la portion `legs[i].start..end` est repeinte
  (`legFocusStyles`, géométrie mémoïsée par feature) ; montré même avec
  la ligne du plan masquée. Dans la liste, la ligne du trajet ouvert ou
  survolé sur la carte (`is-open`, `is-map-hover`) prend la même couleur.
  Relevé `legFocus` de `getParcoursSnapshot()` ; test dans
  `parcours-via.spec.mjs`.
- **Tracé à la main** (`startLegDraw` de parcours_plan.mjs) : depuis le
  panneau du trajet, ou le clic droit sur son tracé (« Dessiner ce trajet
  à la main »). Chaque clic sur la carte ajoute un point. La carte se
  déplace et zoome toujours. Le tracé en cours vit sur une couche à part
  (`parcours-draw`, orange : trait plein jusqu'au pointeur, pointillé
  jusqu'à l'arrivée), avec une barre flottante dans le viewport
  (`.parcours-draw-bar`, ses événements ne vont pas à la carte). Terminer :
  bouton, Entrée, double-clic, ou clic sur l'étape d'arrivée.
  Depuis le 2026-12-06, les points tracés **prolongent** ceux du trajet au
  lieu de les remplacer : sans point existant, le dessin part du départ ;
  sinon le trait plein reprend les points existants et repart de leur
  dernier, que la suite clicquée prolonge. Les liaisons des points
  existants ne changent pas ; les nouveaux sont en liaison `line`, ou
  automatique si « Suivre les chemins entre les points » est coché (retenu
  d'un tracé à l'autre). Le plafond compte existants et nouveaux : au
  démarrage sur un trajet déjà plein, puis au clic au-delà, un toast
  rappelle la limite. Retour arrière retire le dernier point du tracé en
  cours, jamais un point existant. Échap ou « Annuler » renonce sans rien
  changer, et zéro nouveau point ne change rien. Pour repartir de zéro,
  « Effacer les points de passage » du panneau du trajet vide d'abord la
  liste. Pendant le tracé, les autres gestes sur les trajets sont suspendus
  (`canEditLegs`), le clic droit est ignoré, et une lecture lancée y met
  fin. `DoubleClickZoom` est coupé le temps du tracé.
  **Double-clic** : on écoute le `dblclick` du navigateur sur le viewport
  (même endroit), pas celui d'OpenLayers, qui apparie deux clics rapides
  même éloignés. Avec celui d'OpenLayers, cliquer vite le chemin coupait
  le tracé, et un clic suivi d'un double-clic ailleurs avalait ce
  dernier. Le second clic d'un double-clic tombe sur le point que le
  premier vient de poser : il est ignoré (`repeat`), et seul un `dblclick`
  qui suit un tel clic termine le tracé. Relevé : `legDraw` de
  `getParcoursSnapshot()` ({ from, to, base (points existants au départ du
  geste), points (nouveaux), snap } ou null).
- **Relevé** : `planVia` de `getParcoursSnapshot()` donne `points`
  ([{ legKey, index, link, straight, lonLat, pixel }]) et `legMid` (trajet → pixel au
  milieu de son tracé, où le saisir). Exemples : `parcours-via.spec.mjs`
  (geste, itinéraires désactivés) et les deux derniers tests de
  `parcours-routing.spec.mjs` (routage par tronçons ; point hors des
  chemins du service, liaisons imposées) ; tracé à la main : tests « tracé
  à la main » de `parcours-via.spec.mjs` (prolongation et plafond compris).

Après un échec (ou une annulation), les nouvelles tentatives sont
suspendues jusqu'à une action (réglage, « Réessayer », « Recalculer ») :
sinon chaque reconstruction relancerait le fournisseur en panne.

Attribution affichée dans la carte : « Itinéraires © contributeurs
OpenStreetMap, calculés par FOSSGIS ou openrouteservice ».

Vérifié une fois contre le vrai FOSSGIS (2026-11-16) : deux trajets à pied
à Annecy, 670 m / 9 min et 1,26 km / 17 min, 89 et 68 points.
openrouteservice n'est testé que par des réponses simulées (format v2).

## Adventure Lab des dates du parcours (`parcours_labs.js`)

Section « Adventure Lab » de l'onglet Données › Enrichir (2026-12-08,
`data-enrich-key="labs"`, entre Itinéraires et geocaching.com). Elle
récupère les étapes Lab trouvées **aux dates du parcours seulement**, sans
passer par la carte « Mes Lab Caches » de la page principale : sans elles,
une journée Lab restait vide tant que tout l'historique n'avait pas été
importé et placé là-bas.

- **État** : `GET /api/parcours/<id>/labs` compte les étapes Lab de la
  plage — placées (`ready`, celles que le parcours affiche), sans position
  (`unresolved`), Adventures dont la position peut encore être demandée
  (`fetchable`, hors échecs lab2gpx récents) — avec la révision de la
  collection et l'opération Labs en cours (`active_task`, import ou
  positions, d'où qu'elle vienne). En-tête replié : « n étapes Lab ».
  Parcours sans Labs (`include_labs` faux) : avertissement, la section
  reste utilisable.
- **Demande** : « Préparer la collecte » → `POST …/labs/collect`
  `{fetch_coords}` (case « Placer les étapes sur la carte (service
  lab2gpx) », cochée par défaut, choix gardé dans `localStorage`, clé
  `parcoursLabsFetchCoords`). Une seule demande à la fois pour
  l'application (`otherRequest` : celle d'un autre parcours, remplacée) ;
  supprimer le parcours retire la sienne. Contrat côté favori et serveur :
  docs/lab-caches.md, « Collecte limitée aux dates d'un parcours ». La
  carte montre le favori à glisser (« installé avant cette version » :
  l'ancien relit tout l'historique, ce qui satisfait aussi la demande).
- **Suivi** : relevé de `GET …/labs` toutes les 2 s tant qu'une demande,
  une collecte (`collection_in_progress`) ou une opération est en cours.
  À la fin, bilan (« n étapes Lab ajoutées au parcours », plus les étapes
  restées sans position), toast, et rechargement du parcours si la
  révision de la collection a bougé.
- **Positions** : « Placer avec lab2gpx » (étapes de la plage sans
  position) → `POST /api/labs/fetch-coordinates {date_start, date_end}`.
- Relevé e2e : `getParcoursLabsSnapshot()` (`labs` = dernier état,
  `watching`, `polling`) — exemple `parcours-labs.spec.mjs`, qui simule le
  favori par un POST sur `/api/labs/receive` d'étapes déjà positionnées
  (aucun appel à lab2gpx).

## Compléter depuis geocaching.com (lot 12 : `parcours_collect.js`)

Carte de l'onglet Données (MyGCFlow_Plan_Parcours.md § 15). Le favori
« MyGCFlow — Mes logs » (docs/logs-geocaching.md) relit les caches **du
parcours ouvert seulement** : fiche (coordonnées corrigées, total de PF,
état) et carnet filtré sur les logs du joueur (PF donné). Le My Finds
porte déjà les coordonnées corrigées des trouvailles : l'apport tient aux
PF, aux DNF (fiche et position) et à l'indication « coordonnées
corrigées » de la liste.

- **Demande** : `POST /api/parcours/<id>/collect` (`mode` : `unread` =
  caches sans fiche lue par le favori, `all` = toutes ; sans caches jamais
  relues, la carte désactive `unread` et coche `all` — sinon refus 400). Codes =
  trouvailles et DNF de la plage (`collect_codes`, parcours_dataset.py),
  étapes exclues et caches sans position comprises ; ni Labs ni lieux. Au
  plus `MAX_COLLECT_CODES` (1 000) : au-delà, refus. `GET` donne
  `total`, `unread`, la demande du parcours (`request`) ou celle d'un autre
  (`otherRequest`, remplacée par la suivante) ; `DELETE` l'annule. Une
  seule demande à la fois, fichier `logs_collect_request.json` des
  données (24 h), servi au favori par `/api/logs/receive/state` ;
  supprimer le parcours retire sa demande (celle d'un autre parcours
  survit).
- **Collecte** : le favori confirme (« Parcours « … » : relire ses N
  caches ? »), ne lit que ces codes et n'envoie aucune couverture ; chaque
  fragment porte `X-MyGCFlow-Request`. Au scellement, l'aperçu garde
  `request_id` / `parcours_id` et la demande disparaît.
- **Validation** : la carte relève `/api/logs/status` toutes les 4 s tant
  qu'une demande ou un export est attendu (onglet Données affiché) :
  `collection_in_progress.request_id` → « Collecte en cours », puis
  `pending_import` du parcours → bilan (`caches_in_file`,
  `caches_corrected`, `favorites_mine`, `parkings`, `facts_count`) et
  « Valider l'import »
  (`/api/logs/import/commit`, tâche suivie, puis rechargement du
  parcours). Pas la fenêtre d'aperçu de « Mes logs » : sans couverture,
  rien ne peut être retiré.
- Relevé e2e : `getParcoursCollectSnapshot()` (`collect`, `pending`,
  `progress`, `polling`).
- **Ce qui en sort** (lot 13) : PF donnés (cœur, envol, `{pf}`), points
  favoris reçus et nombre de trouvailles dans la bulle (§ Entrées). Le favori lit le
  nombre de trouvailles dans les compteurs de la fiche
  (`#ctl00_ContentBody_lblFindCounts` : Found it + Attended + Webcam) ;
  sans compteurs lisibles, il le signale une fois dans la console. Le
  bilan de la collecte affiche le nombre de parkings relevés et les
  fiches dont les compteurs ont été lus (`facts_count`) : un « 0 »
  inattendu y trahit une casse des sélecteurs de la fiche, muette sinon.
- **Photos des logs** (2026-12-02, `parcours_log_photos.py`) : case
  « Récupérer aussi les photos de mes logs » (cochée par défaut, choix
  gardé dans `localStorage`, clé `parcoursCollectPhotos`) → `photos: true`
  dans la demande (`POST …/collect`), servi au favori. Le favori garde
  alors, pour les logs DU JOUEUR, le champ `Images` du carnet JSON (déjà
  dans la réponse : aucune requête de plus sur le site) → `logs[].images`
  du contrat (`{file, name}`, docs/logs-geocaching.md), table `log_image`
  à l'import. Le bilan affiche `log_photos` ; à la validation, la page
  lance le téléchargement (`POST /api/parcours/<id>/log-photos`, tâche de
  fond `parcours_log_photos`, une seule à la fois dans l'application,
  suivie et reprise après rechargement via `logPhotos.task` de
  `GET …/collect`). Candidates : photos des logs du joueur datés dans la
  plage, sur une cache de `collect_codes` (trouvailles, DNF si inclus).
  Téléchargées en taille « large » (`img.geocaching.com/cache/log/large/`,
  repli `imgcdn.`), 0,3 s entre deux, une photo en échec n'arrête pas les
  autres, le plafond `MAX_PHOTOS` si ; rangées comme un envoi
  (`save_photo`, `origin` : `gc_image`, `gc_log_id`, `gc_code`,
  `log_date` — migration v28). Une photo déjà là (même `gc_image`) n'est
  pas reprise ; la même image sous un autre fichier de log (envoyée deux
  fois sur le site — cas réel du 2026-12-02) n'est gardée qu'une fois, son
  fichier noté sur la photo gardée (`gc_duplicates`, migration v29 ;
  `duplicates` du bilan et de `gcLog`) — sans quoi elle restait « manquante »
  et retéléchargée à chaque clic. Une image durablement indisponible —
  refusée à la normalisation (format, taille : les octets du serveur ne
  changeront pas) ou absente des deux hôtes (404 partout) — est écartée
  (`parcours_log_photo_skip`, migration v30, comptée en `skipped` du
  statut) : ni comptée « à télécharger » ni retéléchargée à chaque clic,
  et supprimée avec le parcours. Une erreur réseau ou un 5xx reste
  réessayable : rien n'est noté. Une erreur imprévue sur une photo est
  écrite au journal et comptée en échec, sans arrêter les autres ; le bilan
  et l'erreur d'une récupération restent affichés dans la carte
  (`#parcoursCollectStatus`), pas seulement dans un toast. Supprimée du
  parcours, une photo redevient candidate (avec ses doublons) — le bloc
  `#parcoursLogPhotos` (« N sur M dans le parcours », « Récupérer les N
  photos manquantes ») relance. Pas d'EXIF (le site le retire) : ni heure
  ni position. `gcLog` de la photo (`{code, logId, date, file}`) la
  rattache à l'étape de sa cache (`MATCH_LOG`, `logStop` de
  parcours_photos.mjs : le DNF de ce log, sinon l'étape de la cache le
  jour du log — trouvaille avant DNF —, sinon au jour le plus proche) ;
  seul un choix manuel passe avant. Rangée en tête de son jour
  (`photoDay`). Jamais une ancre (pas d'heure). Gardée par l'export ZIP
  (`gcLog` réimporté). En e2e, `MYGCFLOW_GC_LOG_IMAGE_URL` (posé par
  run_server.py) sert les images statiques de l'app : un spec nomme
  `osm.webp`… comme fichiers de log (`parcours-gc-collect.spec.mjs`).
- **Parkings** (lot 14) : sous le bilan de chaque journée, un bloc replié
  « N parkings connus pour cette journée » (`suggestParkings`,
  parcours_parkings.mjs) : parkings des étapes gardées de la journée, ceux
  à moins de 40 m fusionnés (caches qui partagent un parking), ceux à
  moins de 60 m d'un lieu ou d'une base de la journée (ou sans date)
  écartés. « Créer ce lieu » pose un lieu de catégorie `parking`, sans
  heure : la reconstruction le place, et son tronçon se règle comme les
  autres (lignes de trajet : voiture jusqu'au parking, puis à pied, et retour
  à la voiture en fin de boucle — voir « parking » dans le tableau des
  ajustements). La pose est aussi directe : bouton « Parking » de la barre
  d'outils et « Poser un parking ici » du clic droit ouvrent le formulaire
  avec la catégorie choisie ; le formulaire propose les parkings indiqués
  pour la journée sous forme de puces, qui remplissent nom et position. Une
  étape dont la fiche cite un parking porte le repère « parking indiqué »
  et un bouton qui ouvre le bloc de sa journée. Sur la carte, les
  propositions de toutes les journées sont fusionnées
  (`mergeParkingSuggestions`) en marqueurs blancs cerclés ; leur bulle
  rappelle les caches concernées et crée le parking pour la journée choisie.
  Rien n'est retenu d'une proposition ignorée. Relevé `parkings` (date →
  liste) de `getParcoursSnapshot()` ; `layer.parkingSuggestions` compte les
  marqueurs fusionnés et `parkingPixels` donne leurs positions écran.

## Reconstruction (`parcours_reconstruct.mjs`)

Journée par journée, la dernière étape de la veille orientant la suivante.

**Ordre de passage** :

1. **Ancres** : étapes à heure sûre, par priorité : heure épinglée, heure
   de validation des Labs, heure du GPS (`gps`), trace (`track`), photo
   (`photo`). Ossature dans l'ordre chronologique.
2. **Ordre des logs** :
   - les types souvent logués après coup (virtuelle, earthcache, webcam,
     locationless) sont mis de côté (`late-type`) ;
   - puis les **intrus**, une étape qu'il est nettement plus court de visiter
     ailleurs dans la chaîne (économie > max(0,5 km, 15 % du chemin), au
     plus 20 % des étapes) : log tardif de n'importe quel type
     (`intruder`) ;
   - l'ordre restant est **retenu** si son chemin fait au plus 1,3 fois le
     meilleur chemin géographique (ou le dépasse de moins de 300 m) ; sinon
     il est écarté et la géographie décide.
   - Ordre retenu : les ancres s'y insèrent dans l'ordre chronologique, au
     moindre détour.
3. **Géographie** : sans ordre des logs retenu ni deux ancres, plus court
   chemin de la journée (plus proche voisin + 2-opt, `orderStops` de
   travel_trail.mjs). Il se parcourt dans les deux sens : le sens vient du
   premier indice disponible (`reversedIsBetter`) — départ (base de
   départ, ou dernière étape de la veille), arrivée (base de retour), heure
   d'une ancre seule (le sens où son arrivée estimée depuis 9 h tombe le
   plus près), tendance des logs (corrélation des rangs position / saisie :
   un ordre de saisie écarté garde un sens). Sans aucun indice — journée
   sans logs, ancre, base ni veille —, le sens d'`orderStops` (départ à
   l'extrémité du nuage) reste arbitraire. Avant le 2026-11-23, seule la
   veille orientait. Banc : indicateurs inchangés (les Labs masquées
   gardent deux ancres), 7 journées de l'historique retournées sur 746
   ordonnées par la géographie, temps de calcul identique. Sinon, toutes les étapes
   mises de côté s'insèrent au moindre détour en minutes de trajet
   (marche puis voiture, sans saut : `detourMinutes`), sans réordonner
   l'ossature.

**Paires de gares, de ports, d'aéroports** (2026-12-29,
parcours_hub_pairs.mjs). Une gare posée en ville, au milieu des caches, se
logeait entre deux d'entre elles, et une cache sans heure s'intercalait entre
deux gares, même à heure fixe : le voyage n'était plus un trajet.
- `hubPairs` dit quels lieux de la journée vont ensemble (mêmes distances
  minimales que `hubLegMode`). Ceux qui ont une heure s'associent dans
  l'ordre — aller le matin, retour le soir —, sauf si une étape à l'heure
  sûre tombe entre les deux ; puis les deux derniers, s'il en reste deux. À
  trois ou plus sans heure, rien ne dit qui va avec qui : aucune paire.
- `insertCheapestFirst` n'insère rien entre les deux ; `joinHubPairs` pose
  ensuite chaque paire d'un bloc là où le détour est le plus
  faible, dans le sens de leurs heures et entre les heures sûres qui les
  encadrent. Sans heure, le sens vient de là où l'on a dormi et de la
  journée suivante (sa base de départ, sinon ses étapes) : le train du soir
  y mène. Sans indice, c'est arbitraire. Les autres étapes gardent leur
  ordre.
- Une étape classée à la main ne bouge pas : l'autre vient à côté d'elle, et
  deux gares que l'utilisateur a séparées le restent.
- Hors du champ : une base et une étape d'une boucle de parking déclarée.

**D'une journée à l'autre** (`nightHubs`, `startHub` / `endHub` de
`reconstructDay`) : une gare sans partenaire dans sa journée finit la sienne
quand la journée suivante a la sienne, qui l'ouvre — le train du soir ou de
nuit, déduit à la place de la nuit. Une gare seule ouvre aussi la journée
quand la veille finit à une gare, paire du soir comprise.
- Deux gares au même endroit le même jour (arriver le matin, repartir le
  soir) servent l'une à l'arrivée, l'autre au départ, selon leurs heures. Une
  seule gare ne sert qu'une fois : à l'arrivée d'abord. Plusieurs gares en des
  endroits différents : rien ne dit laquelle, aucune ne bouge.
- Ne bougent pas : une gare qu'une heure sûre place ailleurs ; une gare à
  l'heure avant midi (départ) ou après 18 h (arrivée) quand d'autres étapes
  n'ont pas d'heure ; une gare classée à la main ailleurs qu'au bout.
- Une base du soir ou du lendemain matin l'emporte : on a dormi là.
- La gare oriente l'ordre de la journée, comme une base ; la voiture laissée
  au parking pour rejoindre à pied la gare du soir y reste (pas de retour).
- Le mode choisi pour la nuit ne change pas l'ordre des étapes.

Sans paire, l'ordre est exactement celui d'avant.

L'ordre ainsi construit est ensuite repris par `enforceLoopBlocks` pour
les parkings à boucle explicite (bloc `[parking, …membres]` d'une pièce —
voir « Boucle explicite d'un parking »), avant l'insertion des retours à
la voiture.

**Heures** :
- départ à 9 h sans ancre ;
- durée de visite par type (traditionnelle 10 min, multi 40, mystery 15,
  event 90…, étape Lab 1, DNF 15) ;
- trajet à pied jusqu'à 1,5 km (4,5 km/h, détour ×1,25) — dans un parcours
  à vélo, à vélo jusqu'à 20 km (15 km/h, détour ×1,2) —, en voiture au-delà
  (50 km/h, 80 au-delà de 30 km, détour ×1,3, +5 min de stationnement) ;
  train, ferry, avion : voir « Mode d'un trajet » ;
  un mode imposé, un itinéraire calculé, un tracé prévu ou une trace GPS
  remplacent cette estimation (voir « Itinéraires », « Tracés prévus »).

Entre deux ancres, les durées sont mises à l'échelle pour tomber juste.
Avant la première, l'horaire se calcule à rebours, sans descendre sous 5 h.
Une journée qui finirait après 22 h est comprimée (`compressed`).

**Confiance** (`anchored`, `logged`, `geo`, `manual`) et **raison**
(`time`, `log-order`, `late-type`, `intruder`, `geo`, `inserted` ; posées
par les ajustements et les indices : `pinned`, `manual`, `track`, `photo`,
`base`, `parking-return`) par étape ;
`diagnostics` par journée : `logOrder` (`trusted` / `rejected` / `none`),
`logRatio`, `lateTypes`, `intruders`, `anchors`, `compressed`.

### Banc sur un historique réel

`tools/parcours_bench_export.py` exporte les journées d'une base, sur une
COPIE, en y fusionnant au besoin les identifiants de logs d'un GPX My Finds.
`tools/parcours_bench.mjs` les rejoue.

```
python tools/parcours_bench_export.py --out jours.json --myfinds MyFinds.gpx
node tools/parcours_bench.mjs jours.json
```

Mesures du 2026-11-16 (historique de l'auteur : 1 058 journées d'au moins
deux étapes, 19 591 trouvailles, 4 774 étapes Lab horodatées) :

- **Les identifiants de logs ne donnent pas l'heure.** Ils croissent avec
  l'heure d'ENVOI. Environ la moitié des journées de 4 trouvailles ou plus
  sont loguées le jour même. L'étendue médiane des identifiants d'une
  journée vaut ~0,07 jour de logs mondiaux : une séance de saisie groupée,
  pas un étalement sur la journée. L'ordre de saisie reste un indice
  d'ordre, jugé géométriquement.
- **Ordre des logs** (862 journées de 4 étapes à log ou plus) : rapport
  chemin des logs / meilleur chemin p25 1,06, p50 1,18, p75 1,40, p90
  1,66 ; ordre retenu pour 65,5 % des journées à 1,3. Seuil 1,2 : 53 % ;
  1,5 : 82 %. 431 étapes de types tardifs mises de côté, 149 intrus (84
  traditionnelles, 38 mystery…). **Aucune vérité terrain** pour les
  géocaches : ces chiffres décrivent le verdict, ils ne le valident pas.
- **Heures Lab masquées** (199 journées d'au moins 4 Labs horodatées, une
  heure sur deux masquée, 2 231 étapes) : erreur p50 4,9 min, p75 34, p90
  120 ; étape replacée entre ses deux vraies ancres voisines : 46,7 %. Sur
  ces étapes, 800 sont à moins de 30 m d'une ancre voisine : la géographie
  ne peut pas trancher. Plafond structurel, pas un défaut de réglage.
- **Insertion qui tient compte du temps** (pénalité de dépassement du temps
  entre deux ancres, avec ou sans les bornes de la journée en ancres
  virtuelles) : toujours moins bonne (entre ses ancres : 36 à 43 %, erreur
  p50 6 à 10 min). Retirée.
- **Coût du détour continu** (2026-11-23, `detourMinutes`) : l'insertion
  comptait le détour avec `legForKm`, dont le saut marche → voiture à
  1,5 km casse l'inégalité triangulaire (marcher 1 km : 17 min ; rouler
  2 km : 8). Constaté sur une journée sans logs ancrée par des photos
  (col du Vršič) : étapes de la vallée logées entre deux photos à 15 min
  d'écart, celles du départ au milieu de la montée. Désormais : marche
  jusqu'à 1,5 km, puis seuls les km au-delà en voiture, sans
  stationnement (courbe concave). Heures Lab masquées, même historique
  (199 journées, 2 231 étapes) — avant / km seuls / continu : erreur p50
  4,4 / 5,1 / 4,2 min, p75 26,2 / 30,4 / 22,5, p90 111,5 / 111,9 / 103,3 ;
  entre ses ancres 49,2 / 46,9 / 50,9 %. Les km seuls réparaient la
  journée mais dégradaient les Labs : les minutes portent l'écart de
  vitesse, seul le saut posait problème.
- **Labs consécutives** : au même endroit, écart médian 12 s (d'où la
  visite Lab à 1 min) ; 0,2 à 1,5 km, vitesse à vol d'oiseau p50 2,5 km/h,
  visite comprise (modèle : 3,6 km/h hors visite). Au-delà de 5 km, p50
  14,5 km/h, mais ces paires incluent les géocaches trouvées entre deux Labs :
  le modèle voiture n'est pas recalé dessus.
- **Temps de calcul** : p50 0,03 ms, p99 0,9 ms, max 6 ms par journée
  (jusqu'à 818 étapes).

## Tests

- Python : `tests/test_parcours_api.py` (CRUD, validation, entrées, DNF,
  Labs, ajustements, migration), `tests/test_parcours_photos.py` (EXIF
  synthétique, envoi, doublon, vignette, rattachement, appareils,
  suppression), `tests/test_parcours_tracks.py` (lecture GPX, simplification
  qui garde une pause, envoi, refus, décalage UTC),
  `tests/test_parcours_routing.py` (réponses OSRM et openrouteservice
  simulées, découpage par trajet, cache, échecs, API),
  `tests/test_parcours_suggest.py` (centre habituel, séjours, grosses
  journées, noms, API), `tests/test_parcours_planned.py` (tracés prévus :
  GPX Visorando et IGN, refus, simplification qui garde les sommets,
  longueur et D+, bascule d'un GPX sans heures, `plannedOff`, duplication,
  nettoyage des détachements, archive ZIP), `tests/test_parcours_log_photos.py` (photos des
  logs : contrat `logs[].images`, table `log_image`, demande de collecte,
  téléchargement, doublons, images écartées), `tests/test_parcours_style.py`,
  `tests/test_parcours_info.py`, `tests/test_parcours_cards.py` (blocs du
  thème, tables comparées au JS) ; export et réimport ZIP dans
  test_parcours_api.py ; préférences de la
  page dans `tests/test_global_preferences.py`
  (`test_parcours_preferences_have_their_own_keys`, clé openrouteservice
  jamais renvoyée, `parcours_photo_display` borné).
- Stats : `tests/js/parcours_stats.test.mjs`, e2e `stats-parcours.spec.mjs`.
- Images : `tests/js/parcours_images.test.mjs`, e2e `images-parcours.spec.mjs`.
- JS : `tests/js/parcours_reconstruct.test.mjs`,
  `tests/js/parcours_timeline.test.mjs` (dont `barSeries` / `barTicks` de la
  barre de chronologie), `tests/js/parcours_photos.test.mjs`,
  `tests/js/parcours_tracks.test.mjs`, `tests/js/parcours_routing.test.mjs`,
  `tests/js/parcours_camera.test.mjs`, `tests/js/parcours_model.test.mjs`,
  `tests/js/parcours_photo_layout.test.mjs` (cadrage, réglages, légende,
  créneaux, trois placements, effets, dessin sur un contexte factice),
  `tests/js/parcours_chapters.test.mjs`, `tests/js/app_mode.test.mjs`,
  `tests/js/parcours_adjust.test.mjs` (file d'écritures des ajustements :
  fusion, envois séquentiels, resynchronisation après refus, recollage des
  clés `place:`), `tests/js/parcours_gpx.test.mjs` (export GPX),
  `tests/js/parcours_stack.test.mjs`, `tests/js/parcours_style.test.mjs`,
  `tests/js/parcours_info.test.mjs`, `tests/js/parcours_cards.test.mjs`,
  `tests/js/parcours_planned.test.mjs` (rattachement des tracés prévus,
  boucle ambiguë), `tests/js/parcours_via.test.mjs` (plafond partagé,
  prolongation d'un tracé à la main), `tests/js/parcours_leg_split.test.mjs`
  (répartition des retouches au réordonnancement),
  `tests/js/parcours_plan_features.test.mjs` (features mémoïsées du plan),
  `tests/js/coords_parse.test.mjs` (coordonnées saisies) ; bancs hors
  suite `tests/js/parcours_perf_bench.mjs`, `tools/parcours_plan_bench.mjs`,
  `tools/parcours_planned_bench.mjs` et `tools/parcours_rebuild_bench.mjs`
  (voir leurs sections).
- Chapitres : `tests/test_video_chapters.py` (validation, formats,
  regroupement YouTube, encodages ffmpeg réels avec et sans musique),
  `test_delete_takes_the_youtube_chapters_along` de
  test_recent_videos.py ; e2e : « export vidéo » (chapitres lus dans le
  MP4, deux modes) et « écran de fin » de parcours-page.spec.mjs.
- Compléter depuis geocaching.com : `CollectRequestTests` et
  `test_stop_positions_follow_cache_position`,
  `test_favorite_and_cache_facts` et `test_parkings_of_the_parcours_caches`
  de test_parcours_api.py, `tests/js/parcours_parkings.test.mjs`,
  demande et favori dans tests/test_logs_api.py, mode « demande » du cœur
  dans `tests/js/logs_collect_core.test.mjs`, e2e
  `tests/e2e/parcours-gc-collect.spec.mjs` (export du favori simulé par un
  envoi direct à `/api/logs/receive/fragment`).
- Adventure Lab des dates du parcours : `LabsRequestTests` de
  test_parcours_api.py, demande, réception, positions limitées à la plage
  et favori (banc Node `bookmarklet_harness.cjs`, scénario `request` /
  `stateFails`) dans `LabsAutomationTests` de tests/test_labs_api.py, e2e
  `tests/e2e/parcours-labs.spec.mjs`.
- E2E : `tests/e2e/parcours-page.spec.mjs` (lots 0 à 2),
  `tests/e2e/parcours-adjust.spec.mjs` (lot 3),
  `tests/e2e/parcours-photos.spec.mjs` (lot 4, photos de
  `tests/e2e/fixtures/parcours-photos/`, générées par `photo_bytes` de
  test_parcours_photos.py), `tests/e2e/parcours-tracks.spec.mjs` (lot 5,
  trace `tests/e2e/fixtures/parcours-trace.gpx` — `*.gpx` est ignoré :
  `git add -f`) et `tests/e2e/parcours-routing.spec.mjs` (lot 6 : faux
  serveur OSRM local sur un port libre, `parcours_routing.fossgis_url` pointé
  dessus — aucun appel réseau ; le cache `route_leg_cache` est partagé par le
  runtime, les comptes de requêtes sont relatifs) et
  `tests/e2e/parcours-finitions.spec.mjs` (lot 7 : caméra, nuit, carton,
  pictogramme, carte déplacée, réglages, suggestions simulées par
  `page.route`), `tests/e2e/parcours-photo-display.spec.mjs` (lots 9-10 :
  réglages, trois placements relevés par `photoCards`, lieu proposé ;
  fixtures `belvedere*.jpg`), `tests/e2e/parcours-timeline-bar.spec.mjs`
  (barre de chronologie : repères, sauts, clavier, bulle ; relevé
  `getTimelineBarSnapshot()`, `ticks` et `rangeEditable`),
  `tests/e2e/parcours-style.spec.mjs` (apparence des étapes et du trait :
  relevés `style`, `stopStyles` (`favorite` : cœur affiché, `dnfMark`,
  `emphasis`, `grow`), `planLine`, `trail`, `playStops` (`favorites`,
  `dnfMarks`, `effects` par catégorie, `pulsing`, `shaking`),
  `emphasisPreviews` ; PF et DNF servis par `page.route` sur `/inputs`), `tests/e2e/parcours-info.spec.mjs` (fiche
  des caches), `tests/e2e/parcours-cards.spec.mjs` (Style › Cartons,
  textes lus dans `scene`), `tests/e2e/parcours-map-actions.spec.mjs`
  (bulle d'une étape, glisser un lieu, clic droit),
  `tests/e2e/parcours-stack.spec.mjs` (piles et éventail),
  `tests/e2e/parcours-manual-cache.spec.mjs` (géocache ajoutée à la main),
  `tests/e2e/parcours-planned.spec.mjs` (tracés prévus : trajets guidés,
  détachement, suppression confirmée), `tests/e2e/parcours-via.spec.mjs`
  (points de passage, tracé à la main, répartition au réordonnancement),
  `tests/e2e/parcours-perf.spec.mjs` (500 étapes générées) et
  `tests/e2e/parcours-gc-collect.spec.mjs` (ci-dessus) ; captures de dev
  hors suite : `tests/e2e/parcours-theme-capture.spec.mjs` (repos et
  lecture de chaque thème d'exemple, ignorée sans `PARCOURS_CAPTURES` =
  dossier de sortie). Aides communes dans
  `tests/e2e/parcours-helpers.mjs`. Fixture
  `tests/e2e/fixtures/my-finds-parcours.gpx` (deux journées, compte 4242 :
  ordre des logs retenu le premier jour, earthcache loguée après coup le
  second).
  - Nettoyage (`cleanUp`) : logs, parcours (et donc leurs ajustements,
    lieux et photos), `parcours_animation` (10 quanta/s),
    `parcours_playback`, `parcours_photo_display`
    (`PHOTO_DISPLAY_DEFAULTS` de parcours-helpers.mjs) et
    `parcours_infos_template` (modèle par défaut).
  - Lecture complète, et export vidéo dans les deux pipelines (durée
    contrôlée par `video_validator.py`, MP4 supprimé ensuite).
  - Ajustements : flèches, glisser-déposer (`dragTo`), persistance,
    heure, journée, exclusion, annulation, base posée d'un clic sur la carte ;
    raccourcis clavier de la liste (Ctrl+flèches, Suppr, garde des champs)
    et sélection tactile par appui long dans
    `tests/e2e/parcours-adjust.spec.mjs`.
  - Sélection multiple et actions groupées :
    `tests/e2e/parcours-bulk.spec.mjs` (`click({ modifiers: ['Control'] })`
    / `['Shift']` sur `.parcours-stop-text`, barre `#parcoursStopsBulk`,
    relevés `selection` — ordre du parcours — et `selectedOnMap`).
  - Relevé : `window.getParcoursSnapshot()` (`timeline`, `running`,
    `currentQ`, `head`, `infos`, `playLayers`, `camera`, `scene`,
    `routeCredit`, `suggestions`, `overrides`, `places`, `photos`
    (`hidden`, `caption`, `crop`), `photoDisplay`, `photoSlots`,
    `photoCards` (cartes peintes à la dernière image, px du canevas
    `photoView`),
    `days[].manual` / `excluded`, `adjustmentRevision` — à attendre après
    un ajustement) ; signal `window.mygcflowParcoursLoaded` / événement
    `mygcflow:parcours-loaded`.
