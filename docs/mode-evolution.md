# Mode Évolution

Le mode Évolution anime **toutes les caches d'une zone** au fil du temps :
chaque cache apparaît à sa date de placement et disparaît à sa date
d'archivage. La ligne d'informations en bas de carte est un **modèle libre**
(onglet Style, cible Infos, champ « Ligne d'informations ») : texte libre et
balises `{date}`, `{actives}` (présentes à la date courante), `{placees}` et
`{archivees}` (cumuls), `{pic}` (plus haut du compteur d'actives, constant),
`{age_moyen}` (âge moyen des actives à la date, « 3,2 ans »), `{total}`
(taille de la sélection), persistées dans
les préférences. C'est
un mode secondaire, sur une page à part (`/evolution`),
atteinte par le lien **Évolution** de l'en-tête
(`templates/_mode_switch.html`). Les
deux pages partagent l'interface (carte, animation, export vidéo) mais
jamais leurs données, ni leurs thèmes (voir « Thèmes » plus bas).

## Utilisation

1. Onglet **Données** de `/evolution` : sélectionner (ou glisser-déposer) un ou
   plusieurs exports CSV. Sans base existante, une base est créée au nom du
   premier fichier (horodatage final retiré) ; sinon les fichiers sont ajoutés
   à la base ouverte. Une fusion ne s'annule pas : si un fichier ne correspond
   ni au nom de la base ouverte ni à un export qu'elle a déjà reçu (noms
   comparés sans horodatage, accents, casse ni ponctuation), une modale demande
   où importer — nouvelle base au nom du fichier (choix par défaut), base
   ouverte, ou autre base (proposée d'office si son nom correspond au
   fichier). Une base vide ne pose pas la question
   (`static/js/evolution_import_target.mjs`).
2. Le compte rendu d'import détaille, par fichier : lignes lues, nouvelles,
   mises à jour, inchangées, plus anciennes ignorées, doublons, caches
   archivées depuis l'export précédent, archivées sans date, lignes invalides,
   dates d'archivage illisibles, lignes sans date d'export (« Ajouté » : elles
   ne remplacent jamais une version datée), dates à slash lues au format
   américain ou restées ambiguës, types et tailles non reconnus.
   Si l'import échoue (fichier refusé dès l'envoi, ou tous les fichiers en
   erreur), une base créée pour lui est retirée quand elle est restée vide :
   la liste ne garde pas de base orpheline et la carte continue d'afficher la
   base précédente. La base ouverte n'est réassignée qu'une fois ses données
   chargées : un changement de base dont le chargement échoue (réseau…) ramène
   la liste à la base toujours affichée, si bien que la liste, la carte et les
   statistiques désignent toujours le même jeu. La popup et l'export GPX — qui
   opèrent sur les caches affichées — interrogent eux ce jeu-là directement,
   donc le bon jeu même pendant un chargement.
3. Carte au repos : état à la **date de fin** de l'animation (par défaut la
   date de l'export le plus récent, colonne « Ajouté »). Changer la date de fin
   dans l'onglet Animation met la carte au repos à jour.
4. Filtres **Pays / Région / Type / Taille / Difficulté / Terrain /
   Département**, recherche par code ou nom et menu **Préréglages** : la
   sélection et les préréglages sont mémorisés séparément pour cette page,
   sans modifier ceux de Mes Géocaches ou de Mes poses. Une liste sans case
   cochée ne restreint pas les résultats ; cocher choisit les valeurs à
   garder. Voir [Filtres](filtres.md) pour les règles géographiques et la
   restauration des sélections.
5. Lecture et export vidéo comme dans le mode principal. Le suivi de caméra
   n'existe pas dans ce mode. Pendant une animation (pause comprise), la carte
   ne change pas : un filtre modifié, un import terminé ou une base créée
   s'appliquent à la fin — après la fin complète de l'enregistrement en
   capture vidéo, pour ne pas toucher aux dernières images filmées. Changer
   soi-même de base reste refusé tant que l'animation tourne.

Plusieurs **bases nommées** peuvent coexister (une par zone). Réimporter une
zone plus tard complète la base : nouvelles caches ajoutées, caches archivées
entre-temps mises à jour. Le bouton d'export produit le CSV fusionné de la
base, au même format que les exports importés : il sert de sauvegarde avant
une fusion délicate ou pour déplacer une zone vers une autre installation, et
se ré-importe tel quel. Comme dans tout export CSV de l'application
(`csv_cell.mjs` côté client, `csv_formula.py` côté serveur), une cellule
texte qui commencerait par `=`, `+`, `-`, `@`, une tabulation ou un retour
chariot est préfixée d'une apostrophe — noms et pseudos viennent de tiers,
et un tableur interpréterait ces valeurs comme des formules ; le parseur
d'import retire cette apostrophe de garde, l'aller-retour reste donc exact
(un simple nombre écrit en texte, « -5 » ou « +3,2 », n'est pas touché).

## Export GPX

Le menu du bouton d'export (onglet Données) produit aussi un **GPX de la
sélection filtrée** affichée — filtres de l'onglet et sort des archivées sans
date compris — au choix sans les caches archivées (`status` 0 seulement) ou
avec (`archived="True"`, `available="False"`). Format des Pocket Queries
(GPX 1.0 + extension `groundspeak:cache` 1.0.1), lu par GSAK, c:geo, Locus,
les GPS Garmin… : un `<wpt>` par cache, nom, type, taille, D/T,
propriétaire, pays/région, date de placement, altitude si connue, `id`
numérique déduit du code GC (`gc_code_to_id`). Ni description, ni indice,
ni logs : les exports CSV ne les contiennent pas.

La sélection vit dans le navigateur : ses codes partent en JSON
(`POST …/export.gpx`, une liste peut dépasser la limite des champs de
formulaire), le serveur les garde en mémoire sous un jeton (15 min, 8
sélections au plus), puis le fichier est téléchargé en flux par une simple
navigation (`GET …/export.gpx?selection=<jeton>`) — pas de blob de plusieurs
centaines de Mo dans la page.

## Format CSV

Extensions `.csv` et `.txt` acceptées (certains outils exportent en `.txt`).
Lecture en flux (`evolution_csv.py`), UTF-8 avec ou sans BOM, repli `cp1252`,
séparateur détecté (`,`, `;`, tabulation). Les en-têtes sont comparés après
normalisation (minuscules, sans accents) à une table d'alias français et
anglais ; la première colonne sans nom et les colonnes inconnues sont ignorées.
À l'envoi, chaque fichier est recopié en bornant à 500 Mo + 1 octets
(`_save_capped`) : un fichier énorme est rejeté sans être écrit en entier, et
une erreur d'écriture ne laisse pas les fichiers temporaires déjà copiés.

| Champ | En-têtes reconnus (exemples) | Obligatoire |
| --- | --- | --- |
| Code GC | `GC code`, `Code GC`, `Code` | oui |
| Coordonnées | `Latitude`, `Longitude` | oui |
| Placement | `Date de placement`, `Placed` | oui |
| Archivage | `Dernière date d'archivage`, `Archivée` | non |
| Export | `Ajouté` (horodatage de l'export) | non |
| Descriptif | `Nom de la géocache`, `Type`, `Taille`, `Difficulté`, `Terrain`, `Propriétaire`, `Placée par`, `Pays`, `Région`, `Département` | non |
| Relevés (page Statistiques, schéma v3) | `PF`, `Trouvées`, `Elévation (m)`, `Premium`, `Challenge` | non |
| Relevés (schéma v4) | `Date de dernière trouvaille` (caches endormies), `PF%` (pourcentage de favoris, arrondi au dixième) | non |

- Une ligne sans code GC valide, sans coordonnées utilisables ou sans date de
  placement est ignorée et comptée par motif.
- **Dates** : les exports réels utilisent le format ISO `AAAA-MM-JJ`,
  non ambigu. Les dates à slash (`JJ/MM/AAAA`) sont un repli : l'ordre
  jour/mois est détecté **par fichier** à la première valeur décisive (un
  nombre > 12 en position de jour ou de mois — `03/25/2020` ne peut être que
  le 25 mars au format américain), puis appliqué à toutes les lignes du
  fichier. Les dates lues en `MM/JJ/AAAA` sont comptées dans le compte rendu
  (« dates lues au format américain ») ; sans valeur décisive dans le fichier,
  le repli `JJ/MM` s'applique et les dates ambiguës (jour et mois ≤ 12) sont
  signalées en avertissement — elles peuvent être inversées si le fichier
  était en réalité au format américain.
- Types et tailles sont traduits vers les noms anglais de l'application
  (couleurs, icônes) : `Traditionnelle` → `Traditional Cache`,
  `Cache Mystère` → `Unknown Cache`, `Petite` → `Small`… Un libellé inconnu est
  conservé tel quel et signalé.
- **Archivage** :
  - archivée avec date → disparaît ce jour-là ;
  - archivée **sans date** → le réglage « Caches archivées sans date
    d'archivage » (onglet Données, préférence `evolution_undated_archives`)
    décide : `hide` les masque (défaut — sans date de disparition connue,
    elles ne sont pas représentables sur la chronologie), `keep` les garde
    jusqu'à la fin comme les actives, `expire` les fait disparaître 7 jours
    après leur placement — délai arbitraire, juste assez pour voir le flash
    d'apparition puis celui de disparition. La page Statistiques
    (`evolutionTables`) et la part trouvée de la couche de zones de « Mes
    Géocaches » (`zone_share.py`) appliquent le même réglage : les totaux
    concordent partout ;
  - non archivée mais datée → cache réactivée, date ignorée ;
  - date antérieure au placement → disparition le jour du placement.
- **Relevés de l'export** (2026-11-29, schéma v3) : points favoris,
  nombre de trouvailles, altitude (m, −500 à 9 000), Premium et défi
  (vrai / faux) — valeurs du jour de l'export, sans historique, NULL si la
  colonne manque. Ils ne comptent pas comme une « mise à jour » dans le
  compte rendu (ils bougent à chaque export ; leur arrivée aurait marqué
  chaque cache), mais sont écrits à chaque import. Une base importée avant
  v3 n'en a aucun : la page Statistiques invite à réimporter les exports
  (`meta.extras` = 0). L'export fusionné les porte (aller-retour testé).
- Les **coordonnées corrigées** sont volontairement ignorées : dans une vidéo
  publiée, elles révéleraient des finales de mystery.

## Cache des données servies

Les données en colonnes de `/data` (`load_payload`) coûtent cher à construire
sur un jeu national : 671 356 caches → ~5 s (jusqu'à 9 s disque froid) et
41 Mo de JSON. Elles sont donc gardées **compressées en gzip** (niveau 1 :
11,7 Mo, 0,4 s) — en mémoire pour les 3 dernières, et sur disque dans
`instance/evolution_payloads/` (`payload_dir`, à côté de `evolution.db`),
fichier `<id>-r<révision>-p<format>-z<empreinte des zones>.json.gz` écrit par
remplacement atomique. Un redémarrage relit le fichier (~10 ms) au lieu de
reconstruire. Un import (nouvelle révision) ou une suppression retire les
fichiers du jeu (`_forget_payloads`) ; une mise à jour du format
(`PAYLOAD_VERSION`) ou des données de zones change le nom attendu ; un
fichier illisible est ignoré puis réécrit. Une seule construction à la fois
(`_build_lock`) : la carte et la page Statistiques ouvertes ensemble n'en
paient qu'une. Exception à la garde : si le rattachement des zones échoue
sur le verrou d'écriture (« database is locked » — un import monopolise la
base), la charge est servie sans zones mais **pas gardée** ; la requête
suivante retente le rattachement au lieu de rester sans zones jusqu'à la
prochaine révision. Les autres erreurs de rattachement, non transitoires,
sont gardées comme avant pour ne pas reconstruire à chaque requête.

La route compare l'ETag AVANT de lire les données (304 en ~2 ms, contre une
construction complète après un redémarrage auparavant) et envoie le corps
compressé tel quel avec `Content-Encoding: gzip` (Flask-Compress laisse
passer une réponse déjà encodée ; il recompressait 41 Mo à chaque réponse :
0,4 s en brotli, 2,7 s en gzip pour Firefox, qui n'annonce pas brotli en
HTTP). Un client sans gzip reçoit le corps décompressé. Le nom du jeu n'est
plus dans la charge (format v4) : jamais lu, et un renommage ne change pas
la révision.

Mesuré le 2026-11-29 côté navigateur (Node, même moteur) sur ce jeu :
lecture JSON 125 ms (96 ms sans lat/lon — retrait écarté), conversion en
tables 140 ms, 5 graphiques du tableau par défaut 330 ms.

## Fusion et stockage

Fichier SQLite séparé, `instance/evolution.db` (`paths.evolution_database_path`,
voir `docs/distribution.md`), géré par `evolution_store.py` avec le module
`sqlite3` standard et son propre numéro de schéma (`PRAGMA user_version`).
Séparé de `geocaching.db` : le cache GeoJSON des trouvailles dépend de la date
de modification de celle-ci, et « Supprimer mes géocaches » ne touche pas
aux bases du mode Évolution.

- Tables `datasets` (nom unique sans distinction de casse, révision,
  statistiques), `imports` (historique et compte rendu par fichier), `caches`
  (clé `(dataset_id, gc_code)`).
- Une cache présente dans plusieurs exports prend la version de l'export le
  plus récent (`Ajouté`) ; à égalité, celle du fichier importé en dernier.
  Un export plus ancien n'écrase jamais une version plus récente.
- Chaque fichier est importé dans sa propre transaction (tâche de fond
  `evolution_import`, voir `docs/async-tasks.md`).
- SQLite ne rend jamais les pages libérées au système : la suppression d'une
  base est suivie d'un `VACUUM` quand l'espace libre dépasse 10 Mo
  (`_vacuum_if_much_free`, best effort) — sinon `evolution.db` garderait la
  taille d'une zone nationale supprimée.

## API

| Route | Rôle |
| --- | --- |
| `GET /evolution` | page du mode (même `app.html`, `data-mode="evolution"`) |
| `GET /api/evolution/datasets` | liste des bases (+ `import_task_id` si un import tourne) |
| `POST /api/evolution/datasets` | création `{ name }` (201, 409 si le nom est pris) |
| `GET /api/evolution/datasets/<id>` | base et historique des imports |
| `PATCH /api/evolution/datasets/<id>` | renommage `{ name }` |
| `DELETE /api/evolution/datasets/<id>` | suppression (409 pendant un import) |
| `GET /api/evolution/datasets/<id>/export.csv` | CSV fusionné de la base (en flux, BOM UTF-8, ré-importable tel quel) |
| `POST /api/evolution/datasets/<id>/export.gpx` | sélection `{ codes: [...] }` retenue 15 min → 201 `{ token, count }` |
| `GET /api/evolution/datasets/<id>/export.gpx` | GPX (format Pocket Query, en flux) de la base, ou de la sélection `?selection=<jeton>` (404 `selection-expired` sinon) |
| `POST /api/evolution/datasets/<id>/import` | multipart `files` (plusieurs .csv, 500 Mo max chacun) → 202 `{ task_id }` |
| `GET /api/evolution/datasets/<id>/data` | données en colonnes pour la carte et la page Statistiques (ETag par révision, 304 sans lire les données, corps gzip servi tel quel ; format v5 : + propriétaire, « [unknown name] » servi comme inconnu) |
| `GET /api/evolution/datasets/<id>/caches/<code>` | détails d'une cache (popup) |

`/data` renvoie des tableaux parallèles plutôt qu'une FeatureCollection :
`code`, `lon`, `lat`, `placed` et `archived` (jours depuis `origin`, `-1` si
la cache ne disparaît pas), `status` (0 active, 1 archivée datée, 2 archivée
sans date), `type`/`size`/`difficulty`/`terrain`/`country`/`region`/`county`
(index dans les tables de libellés `types`/`sizes`/`difficulties`/`terrains`/
`countries`/`regions`/`counties`, « » = valeur inconnue), `meta` (totaux,
dates extrêmes, date de l'export). Nom et propriétaire n'y figurent pas : la
popup les charge à la demande.

## Rendu : pourquoi rien n'est ajouté pendant l'animation

Avec OpenLayers, chaque ajout ou modification de feature reconstruit les
buffers WebGL de **tous** les points : jour après jour, c'est intenable
au-delà de quelques dizaines de milliers de caches. Le mode Évolution ajoute
donc toutes les caches sélectionnées **une seule fois** à la couche
`WebGLPoints`, avec trois attributs (`placedDay`, `archivedDay`, `stagger`),
et laisse le shader décider de leur visibilité :

- `static/js/evolution_style.mjs` : expressions de style (`EVO_AGE`,
  `EVO_GONE`) et filtre de couche `EVO_FILTER`, qui écarte aussi les points
  masqués de la détection de clic ;
- variables de style mises à jour à chaque rendu par
  `updatePointAppearClock` (`mapgl.js`) : `evoDay` (jour courant), `evoIntraMs`
  (temps écoulé dans le jour, plafonné à un jour tant que les dates défilent :
  une pause fige les effets au lieu de les rejouer), `evoFrom` (premier jour
  animé), `evoMsPerDay`, `evoStagger` ;
- `static/js/evolution_timeline.mjs` : chronologie en tableaux typés
  (événements par jour, caches actives par jour, pic), filtre multi-critères
  (`filterRows`), horloge des variables ;
- `static/js/evolution_data.js` : onglet Données, import, chargement d'une
  base, et interface avec le moteur (`evolutionBegin`, `evolutionStep`,
  `evolutionRestState`…).

Dans `mapgl.js`, chaque point d'entrée du moteur (début et fin d'animation,
jour affiché, deux pipelines d'enregistrement) teste `isLifecyclePage()` et
délègue au moteur enregistré par la page (`lifecycle_engine.mjs` :
`begin`, `step`, `frameVars`, `restState`…) ; le chemin du mode principal est
inchangé. La page Mes poses (docs/mode-poses.md) partage ce moteur avec son
propre module de données ; `isEvolutionPage()` ne garde que ce qui tient aux
bases CSV (archivées sans date, départements). Un jour
animé ne coûte que ses flashs d'apparition et de disparition (flash
« implosion », `flash_implode.mjs`).

Un **changement de filtre** ne reconstruit pas les features : leurs
propriétés sont constantes par cache, donc `evolution_data.js` les crée une
fois par ligne de la base (`featurePool`, à la demande) et ne fait plus
qu'indexer — seul `archivedDay` des archivées sans date est rafraîchi quand
leur sort change, et le pool est réinitialisé à chaque rechargement de la
base. Le remplacement dans la source se fait par `clear(true)` (vidage en
bloc) : le `clear()` simple retire les features une par une de l'index
spatial, un coût quasi-quadratique qui explose sur les nuages denses (power
trails). Mesures sur 100 000 caches : ~570 ms par filtre avant, ~130 ms
après — détail dans AGENTS.md, « Benchmark filtre Évolution ».

## Timing

Des décennies de données ne tiennent pas dans la garantie « au moins une
image par jour » du mode principal (9 300 jours = 5 min minimum à 30 fps).
En mode Évolution, `buildTimingPlan` et `buildImageTimingPlan` reçoivent
`allowMultipleDaysPerFrame` : plusieurs jours peuvent partager une image
(`framesForDay(..., { allowZero: true })`), et `captureNextFrame` affiche les
jours sans image en un seul lot. En lecture et en MediaRecorder, jusqu'à
`EVOLUTION_MAX_DAYS_PER_FRAME` jours sont affichés par frame.

Le mode Images est exact à l'image près. MediaRecorder capture en temps réel :
sur une machine lente et à un rythme très élevé (plus de 1 000 jours/s), la
vidéo peut durer plus longtemps que prévu ; le mode Images est alors
recommandé (l'estimation de charge de l'onglet Animation le signale).

## Réglages

| Réglage | Portée | Stockage |
| --- | --- | --- |
| Rythme propre au mode (défaut : durée finale 1 min) | Globale | `evolution_animation` de `settings.json` |
| Dernière base ouverte | Globale | `evolution_dataset_id` de `settings.json` |
| Ligne d'informations (modèle à balises) | Globale | `evolution_infos_template` de `settings.json` |
| Sort des archivées sans date (masquées / jusqu'à la fin / disparaissent 7 jours après l'apparition) | Globale | `evolution_undated_archives` de `settings.json` |
| Flash de disparition (forme, taille, couleur) | Thème | `flash.disappear` du profil |

Le rythme est séparé de celui du mode principal (`animation`) pour qu'un
réglage adapté à des décennies ne déborde pas sur l'animation des
trouvailles. La sélection des filtres est persistée dans
`filtersSelection:evolution` du localStorage, et les préréglages dans
`filterPresets:evolution`. Les valeurs absentes de la base ouverte sont
écartées à la restauration ; les autres pages gardent leurs propres clés.

## Thèmes

Chaque thème appartient à un mode (champ `mode` du fichier : `main` ou
`evolution` ; un fichier sans ce champ est un thème du mode principal). Les
deux pages n'affichent que les leurs : un thème réglé pour quelques milliers
de trouvailles (points de 5 à 10 px, flashs de 30 à 90 px) noie la carte quand
des dizaines de milliers de caches s'affichent, et un thème du mode Évolution
(points de 1 ou 2 px) est illisible en mode principal.

- **Liste filtrée** : `GET /api/profiles?details=1` renvoie tous les thèmes
  avec leur mode ; `profiles.js` ne garde que ceux de la page
  (`profilesList`) et retient les noms des autres (`_otherModeNames`). Les
  noms restent uniques tous modes confondus (un fichier par nom) : la modale
  de nom refuse un nom pris dans l'autre mode.
- **Thème actif et thème par défaut par mode** : `evolution_last_profile_uid`
  et `evolution_default_profile_uid` de `settings.json`, à côté de
  `last_profile_uid` / `default_profile_uid`. Changer de page ne rappelle
  donc jamais un thème de l'autre mode ; une référence vers un thème du
  mauvais mode est effacée par `get_app_settings()`. L'interrupteur
  « Toujours démarrer sur ce thème » (`startup_default_profile`) reste commun.
- **Thèmes d'exemple** : lot 4 de `EXAMPLE_PROFILE_BATCHES` (« Évolution
  Classique », « Évolution Black » et « Évolution Encre », déclinés de
  « Default », « Black » et « Encre & Papier », plus « Évolution Nuit »). Le premier est le
  thème de premier lancement de la page, y compris pour une installation
  antérieure au lot. Un thème Évolution créé ou réinitialisé part de lui
  (`_blank_profile`), pas des défauts de `MapProfile`.
- **Passage d'un mode à l'autre** : action « Copier vers … » du menu « … »
  d'un thème (`POST /api/profiles/<nom>/transfer`,
  `copy_profile_to_mode`). C'est une copie, l'original reste dans son mode.
  `convert_profile_for_mode` ne touche qu'à ce qui dépend de la densité :

  | Vers Évolution | Vers le mode principal |
  | --- | --- |
  | taille des points × 0,25 (minimum 1) | taille des points × 4 (maximum 10) |
  | contour supprimé ; un point sans centre prend la couleur de son contour | contour inchangé |
  | icônes → pastilles aux couleurs GC | — |
  | taille du flash × 0,4, durée plafonnée à 500 ms | taille du flash × 2,5 |

  Fond de carte, couleurs, titre, CSS, trajet et flash de disparition sont
  repris tels quels.
- Une sauvegarde (`PUT /api/profiles/<nom>`) ne change jamais le mode ;
  l'export l'emporte, et un thème importé rejoint la liste du mode inscrit
  dans le fichier (un toast le dit s'il s'agit de l'autre page).

## Tests

- Python : `tests/test_profile_modes.py` (séparation des thèmes par mode),
  `tests/test_evolution_csv.py`, `tests/test_evolution_store.py`,
  `tests/test_evolution_api.py`, plus les cas `flash.disappear` et
  `evolution_*` de `test_profile_validation.py` et `test_global_preferences.py`.
- Node : `test_evolution_timeline.mjs`, `test_evolution_style.mjs`,
  `test_flash_implode.mjs`, `test_infos_template.mjs` (modèle de la ligne
  d'infos), `test_evolution_import_target.mjs` (choix de la base d'un import), et les cas « plusieurs jours par image » de
  `test_video_timing.mjs`.
- Playwright : `tests/e2e/theme-modes.spec.mjs` (listes par mode, copie
  vers l'autre mode, thème actif par mode), `tests/e2e/evolution.spec.mjs` (fixtures
  `tests/e2e/fixtures/evolution-a.csv` / `evolution-b.csv`, et
  `evolution-warnings.csv` pour les avertissements du compte rendu).

## Hors périmètre (v1)

Traits de déplacement (disponibles en mode principal seulement : un trajet
suppose un seul géocacheur), caches désactivées (traitées comme actives),
coordonnées corrigées, annulation d'un import, fusion de bases, thèmes propres
à une base.
