# Lab Caches (Adventure Lab)

Le mode Normal peut afficher les **étapes d'Adventure Lab** découvertes, aux
côtés des géocaches ou seules, dans la même carte, la même animation et la
même vidéo. Une **découverte = une étape** (pas un point par Adventure) :
5 étapes d'une même Adventure donnent 5 points.

Aucune connexion à l'API officielle n'est requise. Deux chemins coexistent :

- **le favori « MyGCFlow — Lab Caches »** — un clic depuis la page `/logs`
  connectée envoie l'historique directement à l'application ;
- **l'import de fichiers** — historique `.json` + coordonnées `.gpx`/`.zip`
  déposés dans la carte « Mes Lab Caches » de l'onglet Données.

## La méthode « un clic »

1. **Une fois** : glisser le bouton **« MyGCFlow — Lab Caches »** de la carte
   « Mes Lab Caches » dans la barre de favoris du navigateur. Le lien
   `javascript:` est généré par `GET /api/labs/bookmarklet` avec l'origine
   locale réelle et un jeton d'installation (`labs_receive_token`, révocable
   en régénérant — le favori existant devient alors invalide).
2. Sur `labs.geocaching.com/logs` connecté : cliquer le favori. Il pagine le
   même endpoint JSON que la page (`/Logs/GetLogsByAdventureGrouping/`, avec
   les cookies de session), détecte le GUID joueur seul (session → GUIDs
   nommés et liens profil de la page → balayage validé de tous les GUIDs
   présents dans le HTML, les cookies lisibles et le storage → interception
   de la prochaine requête que la page émet elle-même quand on fait défiler
   l'historique → invite en dernier recours, mémorisé en `localStorage`),
   puis POSTe l'export `mygcflow-lab-finds` à `POST /api/labs/receive`.
   Chaque candidat automatique est validé par un appel `take:1` exigeant
   des `items` non vides — le site répond HTTP 500 (ou une liste vide) pour
   tout GUID qui n'est pas le joueur.
3. `/api/labs/receive` n'accepte que l'origine `https://labs.geocaching.com`
   (CORS + Private-Network-Access) **et** le jeton local ; le payload est
   ensuite importé par la tâche habituelle. Ce sont les deux seules routes
   exemptées du garde inter-sites global (`security.py`), avec
   `/api/labs/receive/progress` ci-dessous.

### Progression de la collecte en direct

La boucle du favori dure le temps de paginer tout l'historique : sans
retour intermédiaire, l'application n'apprendrait rien avant le POST final.
Le favori envoie donc des **pings de progression** à
`POST /api/labs/receive/progress` — même jeton, même CORS restreint —
fire-and-forget et throttlés (un ping au démarrage `{adventures: 0,
stages: 0}`, puis au plus toutes les 3 s avec les compteurs courants).

Chaque ping écrase `pending_lab_imports/labs-collect-progress.json` (sous
le répertoire de données — une seule collecte à la fois, pas de Run-Id).
`/api/labs/status` le remonte sous `collection_in_progress` tant qu'il a
moins de **5 minutes** (`COLLECTION_PROGRESS_STALE_SECONDS`) — au-delà, il
signale une collecte interrompue, pas « en cours ». La carte « Mes Lab
Caches » l'affiche dans un bloc dédié (`#labsCollectProgress`), distinct
de `#labsActivity` qui reste réservé aux tâches serveur. Le POST final de
`/api/labs/receive` supprime le journal : l'`active_task` de l'import
prend le relais. Un journal abandonné est aussi balayé par le ménage des
jetons expirés passé un jour.

### Collecte limitée aux dates d'un parcours

La page Parcours (section « Adventure Lab » de l'onglet Données ›
Enrichir, docs/parcours.md) peut poser une **demande de collecte** : un
fichier `labs_collect_request.json` du répertoire de données
(`{id, label, parcours_id, date_start, date_end, fetch_coords,
created_at}`, une seule à la fois, oubliée après 6 h —
`LABS_REQUEST_TTL_SECONDS`, pour qu'un clic ordinaire bien plus tard
relise de nouveau tout l'historique). Avant de collecter, le favori lit
`GET /api/labs/receive/state` (même jeton, même CORS — `GET` ajouté aux
méthodes autorisées ; un `GET` n'a rien à déclarer dans `security.py`) :

- `request: null` (ou route illisible) : collecte complète, comme avant ;
- sinon : seules les étapes dont `found_date` tombe dans la plage sont
  gardées (`range` de `mygcflowCollectLabLogs`, lab_logs_core.js) et
  envoyées, en couverture `partial`, avec l'en-tête `X-MyGCFlow-Request`
  (ajouté aux en-têtes CORS autorisés). Le site ne filtre pas par date,
  mais renvoie les Adventures de la plus récente à la plus ancienne selon
  leur **dernier** log (une Adventure commencée en 2021 et finie en 2026
  est rangée en 2026), avec des écarts : jusqu'à 47 Adventures plus
  anciennes à la suite devant une plus récente, sur un historique réel de
  1 121 Adventures (relevé du 2026-12-08). La lecture s'arrête donc après
  `RANGE_STOP_AFTER` = 150 Adventures consécutives dont tous les logs
  précèdent le début de la plage. Rejouée sur cet historique pour une
  journée à chacune de ses 224 dates : aucune étape manquée ; un parcours
  récent se lit en quelques pages au lieu de tout l'historique. Le bandeau
  du favori annonce la plage au départ, puis « n Adventures parcourues,
  k étapes du … au … » (étapes GARDÉES — les pings de progression portent
  ce compte), et le compte envoyé à la fin.

À la réception, l'export qui porte la demande la satisfait et la retire.
Un favori installé avant cette version n'envoie pas l'en-tête mais tout
l'historique : il la satisfait aussi. Un export portant un AUTRE
identifiant (demande expirée ou remplacée) laisse la demande en cours. La
demande satisfaite décide seule de la suite : `fetch_coords` (case de la
page, cochée par défaut) lance `lab_fetch_coords` **limitée aux étapes de
la plage**, même si l'option globale ci-dessous est coupée — et rien sinon,
même si elle est cochée. Le bilan de l'import porte `request_id` et
`parcours_id`.

`POST /api/labs/fetch-coordinates` accepte de même `{date_start,
date_end}` (ISO, ensemble) : seules les Adventures dont une étape trouvée à
ces dates est sans position sont demandées (400 si aucune, ou dates
invalides).

### Placement automatique des étapes

Tant que **« Placer automatiquement les étapes sur la carte après un
import »** reste cochée (options avancées de la carte « Mes Lab Caches » —
`labs_auto_fetch_coords`, activée par défaut), chaque import réussi enchaîne
une tâche `lab_fetch_coords` : le serveur appelle l'API publique
`api.lab2gpx.gcutils.de/download` avec les UUID d'Adventures des étapes en
attente (`lab_coords_provider.py` — lots de 50, débit modéré, reprises, et
bissection des lots en échec pour isoler les UUID cassés ou archivés qui
répondent en erreur). Les GPX reçus sont reparsés par le même chemin qu'un
import Lab2Gpx : jointure par UUID d'étape exact, provenance `lab2gpx`,
échecs conservés en attente.

Le bilan de l'import porte l'identifiant de cette tâche (`fetch_task_id`) :
l'interface suit les deux à la suite dans un même bloc d'activité, sans
laisser croire que tout est fini entre l'une et l'autre.

Le bouton **« Récupérer les positions »** (alerte des étapes pas encore sur
la carte) déclenche la même tâche à la demande.

Transparence : cette option envoie les **identifiants d'Adventures** au
service tiers lab2gpx — jamais d'identifiant de compte. Elle est activée par
défaut, sans quoi un historique importé n'affiche rien ; la carte le dit en
clair et le réglage se coupe dans les options avancées. Les étapes que le
service ne connaît pas (Adventures archivées ou cassées) restent à compléter,
par fichier ou à la main.

## Les deux fichiers à fournir (méthode manuelle)

L'affichage complet exige deux exports, qu'on peut importer ensemble ou l'un
après l'autre :

1. **L'historique de découvertes** (`labs.geocaching.com/logs`) — qui a été
   trouvé, et quand. Obtenu avec le script d'export, téléchargeable depuis
   la modale d'aide de « Mes Lab Caches » (`/api/labs/export-script`) : à
   exécuter dans la console du navigateur sur la page `/logs` connectée ; il
   produit un JSON `mygcflow-lab-finds` (le script interroge le même
   endpoint JSON que la page, avec les cookies de session — sources dans
   `static/labs/export_lab_logs.src.js` et `static/labs/lab_logs_core.js`,
   état des lieux dans `docs/notes/lab-caches-sources.md`).
2. **Les coordonnées des étapes** — un ou plusieurs GPX **Lab2Gpx**
   (`lab2gpx` produit un waypoint par étape, nommé `LC…` / UUID d'étape).
   Les `.zip` produits par Lab2Gpx sont acceptés tels quels. Inutile si la
   récupération automatique est activée.

Un fichier seul suffit pour enregistrer les découvertes : elles restent
stockées « en attente » tant que les coordonnées (ou la date) manquent, et
deviennent des points dès qu'un import ultérieur les résout.

## Formats reconnus

| Fichier | Détection | Contenu attendu |
|---|---|---|
| `.json` | Contenu (pas l'extension) | `mygcflow-lab-finds`, `schema_version: 1`, liste `discoveries` |
| `.gpx` | Contenu | GPX Lab2Gpx : un `<wpt>` par étape, identifiant d'étape en `desc`/`cmt` |
| `.zip` | Contenu | Archive Lab2Gpx contenant un ou plusieurs `.gpx` |

Le dépôt d'un GPX Lab2Gpx dans la zone d'import **géocaches** est refusé avec
un message renvoyant vers « Mes Lab Caches » — un waypoint Lab2Gpx n'est pas
une géocache Groundspeak.

### Rapprochement historique ↔ coordonnées

La jointure se fait sur l'**UUID d'étape exact** — jamais sur le titre ni
l'ordre (fragiles). Une découverte dont l'UUID n'apparaît dans aucun GPX
importé reste en attente ; les réimports sont idempotents (même fichier →
rien de nouveau, fichier enrichi → mise à jour des champs autorisés, conflit
UUID → avertissement, jamais d'écrasement silencieux). Les corrections
manuelles (`coordinate_source = user_correction`) sont protégées : un
réimport ultérieur ne les efface pas.

Un GPX qui ne couvre **aucune** découverte connue n'ajoute rien (pas de
« find » fabriqué à partir de seules coordonnées).

## Import

Onglet **Données** → carte **« Mes Lab Caches »** :

1. Sélection d'un ou plusieurs fichiers `.json` / `.gpx` / `.zip`.
2. **Aperçu** : résultat projeté *du lot entier* dans une transaction unique
   (le GPX « voit » l'historique du même lot) puis annulé — détail par
   fichier plus les totaux projetés (nouvelles, mises à jour, inchangées,
   résolues, en attente).
3. **Validation** : import en tâche de fond (exclusif avec les autres
   mutations), puis bilan « N importées, X affichables, Y en attente ».
4. Après un premier import, l'affichage bascule automatiquement sur la
   source qui a du contenu (mixte si géocaches et Labs coexistent, Labs
   sinon) pour que le résultat soit immédiatement visible.

Le statut de la collection (total / affichables / en attente) est visible en
permanence dans la carte, avec accès à la liste des étapes en attente.

### Étapes « en attente » (cas non résolus)

Une découverte n'apparaît **jamais** comme point — ni dans la carte, ni dans
l'animation, ni dans les compteurs vidéo — tant qu'il lui manque une
coordonnée ou une date. Elle reste conservée en base. Le bouton « Compléter
les coordonnées » ouvre la modale des étapes en attente, **groupées par
Adventure** (`GET /api/labs/unresolved/adventures`, paginé par Adventure) :

- **une position pour toute l'Adventure** quand plusieurs de ses étapes en
  manquent — cas typique des Adventures archivées, dont aucun service ne
  rend plus les étapes (`POST /api/labs/adventures/<uuid>/place`). Seules
  les étapes sans position sont placées, en portée `adventure` : le popup
  les signale comme approximatives ;
- **par étape**, position et/ou date propres
  (`POST /api/labs/discoveries/<local_uid>/resolve`).

La position se saisit en un seul champ, aux formats du géocacheur
(`lab_formats.parse_coordinates_text`) : `N 48° 51.504 E 002° 17.670`
(geocaching.com), décimal `48.8584, 2.2945` (virgule décimale acceptée :
`48,8584 2,2945`), DMS `48°51'30.2"N 2°17'40.2"E`, lettres devant ou
derrière, `O` pour Ouest. Une saisie ambiguë est refusée, jamais devinée ;
la position retenue est réaffichée en décimal. Ces corrections sont
enregistrées comme `user_correction` et survivent aux réimports.

Motifs d'attente remontés par `GET /api/labs/unresolved` :
`missing_coordinates` (UUID d'étape inconnu des GPX fournis — typiquement
une Adventure dont le GPX n'a pas été exporté, ou une étape séquentielle
non débloquée dans Lab2Gpx), `missing_date`, et `coordinate_<statut>`
(`ambiguous`, `invalid`…).

## Sources affichées

Le sélecteur **« Découvertes affichées »** en tête du panneau Filtres offre
trois choix persistés (`main_discovery_sources` dans les préférences) :

- **Géocaches** (défaut) — comportement historique inchangé ;
- **Lab Caches** — seules les étapes ;
- **Géocaches et Lab Caches** — les deux, mélangés chronologiquement.

Le choix s'applique dès le chargement initial, après un import, après une
suppression de source, et survit au rechargement.

### Filtres

| Dimension | Comportement |
|---|---|
| Type | `Adventure Lab` est un type comme les autres (sélection type vide → rien, Labs comprises) |
| Difficulté / Terrain / Taille | **Non applicables** : ils ne retirent jamais une étape Lab ; en mode « Labs seuls » ils sont désactivés |
| Période de pose | Appliquée aux étapes dont la date de publication de l'Adventure est connue (lue dans le GPX Lab2Gpx) ; une publication inconnue (coordonnées saisies à la main) ne retire jamais l'étape |
| Pays / Région | **Empruntés à la géocache la plus proche** de la base (≤ 10 km, `lab_geojson.borrowed_geo`) : les GPX Lab2Gpx n'en portent pas, et les noms restent ceux des filtres. Mesuré sur une base réelle : pays juste à 99,55 %, pays + région à 99,37 % (chaque géocache devinée d'après les autres) ; 96,6 % des étapes ont une géocache à moins de 10 km. Au-delà → option **« Non renseigné »** (sentinelle interne `__unknown__`), incluse à l'état neutre, exclue d'une sélection réelle sauf si cochée. Calcul mémorisé (~190 ms pour 5 500 étapes), refait quand les Labs ou les géocaches changent. Pays sans régions (Luxembourg, Malte, Réunion…) : les GPX geocaching.com y écrivent la région « None », lue comme une absence (`bdd.clean_geo_text`, et migration v7 pour les bases déjà importées) — géocaches et étapes y sont en région « Non renseigné » |
| Date de découverte | Appliquée à `found_date` des étapes |

Suppression : « Supprimer mes géocaches » et « Supprimer mes Lab Caches »
sont indépendantes ; l'affichage bascule sur la source restante.

## Rendu sur la carte

- **Couleur** : `#00C5A1` (turquoise de la palette MyGCFlow — choix interne,
  aucune couleur officielle attestée), déclarée dans
  `static/json/defaultGcColors.json` ; utilisée par les points en mode
  « Couleurs GC », les bordures et les flashs.
- **Icône** : slot `adventurelab` ajouté dans les sprites
  `static/img/geocaching-sprite*.png` (icône officielle Adventure Lab,
  détourée en disque avec le liseré blanc des autres icônes), mappé dans
  `point_webgl_style.js`. En mode « forme » (cercle /
  triangle), les étapes suivent le style du thème comme les géocaches.
- **Popup** : image de l'étape (celle de l'Adventure à défaut), titre de
  l'étape, titre de l'Adventure, rang et avancement (« Étape 2/5 ·
  Adventure complète » ou « 3/5 étapes trouvées »), propriétaire,
  publication, date de découverte.
  - Images : `stageKeyImageUrl`/`adventureKeyImageUrl` de `/logs`, relevées
    par le favori et le script d'export ; retenues seulement en HTTPS sur
    `gsmediadata.blob.core.windows.net` (`lab_formats.LAB_IMAGE_HOSTS`, même
    contrôle côté popup), chargées sans référent, retirées si injoignables.
    Une collection importée avant leur prise en charge les obtient en
    repassant le favori (réimport additif).
  - Rang (`S3` du `<urlname>` Lab2Gpx, à défaut le suffixe `-3` du code) et
    nombre d'étapes (`stagesTotal`) viennent du GPX ; l'avancement compte
    toutes les étapes trouvées de l'Adventure, placées ou en attente.
  - Ces champs (migration v6) suivent « Exporter » et le réimport.

  Pas de D/T/taille (sans objet), pas de code GC ni de lien `coord.info`.
  Le titre de l'Adventure devient un lien **uniquement** quand l'URL
  importée est une URL HTTPS sur `labs.geocaching.com` ou
  `adventurelab.page.link` (champ `adventure_url`, présent dans les GPX
  Lab2Gpx) ; toute autre valeur est ignorée. Quand la coordonnée vient du
  centre de l'Adventure plutôt que de l'étape (`coordinate_scope =
  "adventure"`), le popup le signale.

## Animation, trajet, vidéo

Les étapes résolues entrent dans le même index `pointsByDate` (clé =
`date_find`) que les géocaches : elles participent à la lecture
chronologique, aux flashs, au trajet et au suivi de caméra sans code
spécifique — et donc à l'export vidéo, qui capture le même rendu. Seule
différence : le trajet ordonne une journée selon l'heure de validation des
étapes (`found_local_time`, heure de `/logs` lue telle quelle) au lieu de la
deviner par la géométrie — détail dans `docs/traits-de-deplacement.md`. Une étape
compte pour **une** découverte dans les balises `{trouvees}` / `{total}` ;
les étapes en attente n'existent dans aucun de ces totaux.

## Export et données persistées

« Exporter » (carte Mes Lab Caches) produit un JSON `mygcflow-lab-finds`
**enrichi** des coordonnées, URLs et corrections — réimportable tel quel
dans MyGCFlow pour sauvegarde ou transfert.

Données conservées par découverte (`models.py` → `lab_discovery`) : UUIDs
Adventure et étape, date (civile, instant, offset, précision, base), coordonnées
(portée `stage`/`adventure`, source `lab2gpx`/`user_correction`, statut),
provenance du fichier source, archivage. Révision de collection utilisée
pour détecter un commit obsolète.

**Dates de `/logs`** : `dateLogged` porte l'heure locale du joueur avec une
étiquette d'offset du Pacifique (`-07:00`/`-08:00`). La date civile et
l'heure lues telles quelles sont justes ; l'instant `found_at_utc` qui en
découle est décalé (8 à 9 h pour l'Europe) et ne sert qu'à comparer deux
imports — détail et mesures dans `docs/notes/lab-caches-sources.md`.

## Limites connues

- Pas d'accès à l'API officielle : historique et coordonnées passent par les
  canaux communautaires décrits ci-dessus (endpoint same-origin de `/logs`,
  API publique lab2gpx) — aucune clé consommateur Groundspeak n'est utilisée
  ni usurpée.
- La récupération automatique dépend de la disponibilité et du contenu de
  lab2gpx : les UUID qu'il ne résout pas restent en attente.
- La jointure exige l'UUID d'étape : les étapes présentes dans l'historique
  mais absentes de tout GPX importé restent en attente (197 sur 4 953 sur
  les données réelles de test — Adventures non exportées).
- Les liens d'étape n'existent pas : seul le lien de l'Adventure importé
  est proposé.
