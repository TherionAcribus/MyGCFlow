# Survol 3D d'un parcours

Plan rédigé le 2026-12-19, **à valider**. Il fait suite au prototype de la
branche `proto/survol-3d-maplibre` (commits 2c93d3ff, e368f12c, 59c1d965),
dont les mesures, pièges et constats sont dans `docs/notes/survol-3d.md`.

Idée : rejouer un parcours de la page Parcours en **survol 3D**. La caméra
inclinée suit le trait sur le relief, de préférence sur photo aérienne, avec
les mêmes étapes, photos et cartons que la vidéo 2D, et en sort une vidéo.

Ce que le prototype a établi :

- le rendu vaut un second moteur de carte, surtout la photo aérienne IGN en
  relief ;
- la vidéo s'enregistre, en temps réel comme image par image ; l'image par
  image n'a **jamais** de zone vide, car chaque image attend ses tuiles ;
- 60 images/s sur une RTX 5070 Ti, aucune saccade ;
- la carte vide sous la tête et la caméra saccadée, constatées à l'usage,
  sont corrigées : préparation de la carte, attente des tuiles, trajectoire
  de la caméra calculée d'avance et lissée.

## 0. État d'avancement

Prototype livré (page autonome `/proto/survol-3d`, non reliée à l'interface,
non traduite).

**Lot 0 en cours (2026-12-19)** — trois points sur quatre levés :

- **Parcours en montagne** : fait (11 caches autour de Chamonix, runtime
  isolé). Il a révélé un vrai défaut, corrigé dans le prototype : la caméra
  passait sous le sol sur 20 % des images ; désormais 0 %, en se redressant
  en douceur (plafond d'inclinaison calculé sur le relief, voir la note
  `docs/notes/survol-3d.md`, « Montagne »). Le rendu IGN en relief y est
  le plus convaincant de tous les essais.
- **Stadia** : l'offre gratuite couvre le développement et l'usage non
  commercial — le cas de MyGCFlow. Sans clé, depuis `localhost`, ça marche
  mais avec des limites de débit strictes (préparations de 3 à 5 min
  constatées) ; avec une clé gratuite propre à chaque utilisateur,
  200 000 crédits par mois à 1 crédit la tuile, soit ~20 à 40 survols
  préparés et exportés par mois. Piste : un champ « clé Stadia » facultatif
  dans les réglages. Ne PAS relayer Stadia avec un cache disque comme l'IGN
  sans avoir lu leurs conditions sur la mise en cache.
- **Sentinel-2 cloudless** : les millésimes 2018 et suivants (dont le 2020
  du prototype) sont CC BY-NC-SA 4.0, non commerciaux ; le millésime **2016
  est CC BY 4.0** (attribution seulement), proposé à côté dans le
  prototype pour comparer : rendu très proche, un peu plus de neige.
- **PC modeste** : reste à faire par l'utilisateur (le poste de dev n'a que
  la RTX 5070 Ti, aucune carte graphique intégrée à simuler).

**Lot 1 livré (2026-12-19)** — vue `/parcours/survol?id=<id>`, bouton
« Survol 3D » de la liste des parcours (`#btnParcoursSurvol`) :

- reconstruction partagée avec la page Parcours, `parcours_scene.mjs`
  (`reconstructParcours` ; `rebuild` de parcours_data.js passe par elle),
  itinéraires relus par `POST /api/parcours/routes` en `cache_only`
  (aucun appel au fournisseur, `createCachedRouting`) ;
- chronologie `buildParcoursTimeline` avec les réglages effectifs de la
  page (défaut global + surcharges du parcours, rythme
  `parcours_animation.days_per_second`) — SANS photos (lot 4) et sans
  dessin des cartons (lot 3 : leur temps est déjà réservé) ; durée imposée
  et musique : lot 2 ;
- caméra extraite du prototype (`survol3d_camera.mjs`, source = position
  de la tête par instant), adaptateur `survol3d_route.mjs` (source, trait
  unique et sa progression, altitudes par trajet), carte
  `survol3d_map.js`, page `survol3d_page.js` ;
- étapes aux numéros et couleurs du thème de la page Parcours
  (`parcours_last_profile_name` → `points.parcours_style`) ; trait d'une
  seule couleur (`trailColorFor` du jour 1 — couleurs par jour ou par mode
  à faire) ;
- préférence globale `survol3d` (fond « auto » = IGN si tout est en
  France, relief, inclinaison, zoom, orientation, préparation, attente),
  clé Stadia de l'app (`stadia_api_key`) reprise ;
- blueprint `survol3d.py` (page, relief, relais IGN en cache
  `survol3d_tiles/`), le prototype y délègue ;
- tests : `parcours_scene`, `survol3d_route` (Node), `test_survol3d.py`,
  `cache_only` (test_parcours_routing), préférences, spec
  `survol3d.spec.mjs`.

Mesuré sur le parcours de montagne (vraies tuiles, RTX) : 60 i/s, 0
saccade, caméra jamais sous le sol, 7,5 % d'images à zone vide pendant les
ralentissements.

**Lot 2 livré (2026-12-19)** — export vidéo et musique :

- envoi des images et suivi des tâches extraits en modules partagés avec la
  carte : `frame_upload.mjs` (record.js s'en sert, API inchangée) et
  `task_poll.mjs` (`pollTaskStatus` de mapgl.js délègue) ;
- plan musical extrait de ui.js en module pur `music_plan.mjs` (bornes dans
  le fichier, blanc de fin, « garder la fin », boucle, fondus, champs de
  `/start_create_video`) ; ui.js garde son état et délègue — choix de
  l'utilisateur (« module partagé » plutôt qu'une version 3D simplifiée) ;
- rythme de la 3D = celui de la page Parcours par `buildTimingPlan`
  (vitesse, durée imposée, sur la musique, temps additionnel, pause de
  fin), chronologie réallouée sous le quantum naturel comme la page ;
- `survol3d_export.js` : capture image par image (repos de la carte à
  chaque image, aucune zone vide), encodage chevauché sur 2 à 8 canevas
  selon les cœurs, envoi groupé, assemblage, « Afficher dans le dossier » ;
  résolution 720/1080/1440 (`survol3d.resolution`) ; habillage minimal
  (heure, étape, date) en attendant le lot 3.

Mesures (montagne, IGN, RTX 5070 Ti, 28 cœurs) : 33 s de vidéo en 1080p en
3 min 17 (132 ms par image, dont 98 ms d'attente des tuiles d'un
navigateur neuf). Encodage WebP qualité 1 d'une photo aérienne : 289 ms
par image, ramené à ~26 ms d'attente par le chevauchement (8 canevas). Un
WebP avec perte (0,9) ne descendait qu'à 150 ms — la qualité reste celle
de la carte.

Pas encore : aperçu musical pendant la lecture 3D (la musique n'est que
dans la vidéo), chapitres des journées (`chapters` de la carte).

## 1. Choix proposés (à valider)

1. **MapLibre GL à côté d'OpenLayers, jamais à sa place.** Il n'est chargé
   que dans la vue 3D (~1 Mo). Les quatre pages carte n'en savent rien.
2. **Une vue dédiée, ouverte depuis la page Parcours** (bouton « Survol 3D »
   sur le parcours ouvert), plutôt qu'une bascule de moteur dans `/parcours`.
   Raison : `parcours_data.js` dessine la tête, le trait, les photos et les
   cartons dans le `postrender` des couches OpenLayers, et les deux
   pipelines d'enregistrement de `mapgl.js` filment les canevas OpenLayers.
   Une bascule demanderait d'abstraire tout ça, pour un risque réel sur la
   page 2D. La vue dédiée suit le modèle de la page Statistiques : un module
   de page sans `index.js`, signal propre (`mygcflowSurvolReady`).
3. **La même chronologie que la page Parcours.** La vue lit le parcours
   comme `/parcours` : étapes, ajustements, trajets (traces GPS, tracés
   prévus, itinéraires déjà calculés), photos, cartons, rythme, durée imposée
   et musique, construits par `buildParcoursTimeline`. Le minutage propre au
   prototype (`buildSchedule`) disparaît. La 3D ne garde que ses réglages à
   elle : fond, relief et exagération, inclinaison, zoom de base,
   orientation, globe, éclairage selon l'heure.
4. **La vidéo d'abord.** L'export image par image est la sortie de
   référence. L'aperçu en direct sert à régler et garde le compromis mesuré
   (2 à 9 % d'images avec une zone vide pendant les ralentissements).
5. **Fonds proposés :** photos aériennes IGN (France), Stadia Outdoors et
   Terrain (monde), et Sentinel-2 seulement si sa licence convient (lot 0).
   OSM est exclu : ses règles interdisent un volume de cette taille.

## 2. Architecture

### Modules

| Module | Rôle | Origine |
| --- | --- | --- |
| `survol3d_camera.mjs` (pur) | trajectoire lissée (`buildCameraTrack`), poses de préparation (`keyPoses`), mesures (`cameraMotion`, `motionStats`), éclairage (`lightingAt`) | `proto3d_path.mjs` |
| `survol3d_route.mjs` (pur) | chronologie Parcours → polyligne, étapes situées, échantillons de la tête par quantum (`headAt`), altitudes | nouveau, sur `parcours_timeline.mjs` |
| `survol3d_map.js` | style MapLibre, sources et couches (fond, relief, ombrage, trait, étapes, tête), préparation, détection des zones vides | `proto3d.js` |
| `survol3d_page.js` | page : réglages, lecture, aperçu, signal, relevés | `proto3d.js` |
| `survol3d_overlay.mjs` | calque 2D au-dessus de la carte : cartons, photos, habillage | nouveau, sur les modules de dessin existants |
| `survol3d_export.js` | capture image par image, envoi, assemblage, suivi de la tâche | `recordFrames` du prototype + pipeline « images » |
| `blueprints/survol3d.py` | page, tuiles de relief, relais des tuiles avec cache disque | `blueprints/proto3d.py` |

### Chronologie

Le temps écran de la page Parcours est compté en quanta de 100 ms. La
trajectoire de la caméra est échantillonnée sur ces quanta à partir de la
position de la tête (`headAt`), puis lissée comme dans le prototype. Elle
reste une fonction du seul instant : lecture, saut et capture donnent la
même image.

- **Pause d'une photo** : la tête est immobile, la caméra ralentit
  d'elle-même, sans cas particulier.
- **Nuit entre deux journées** : le trajet de nuit est long et rapide, donc
  le zoom automatique recule de lui-même. Le globe est en option pour un
  voyage lointain.
- **Durée imposée ou calée sur la musique** : héritée telle quelle du
  `timing` de la chronologie.

### Calque 2D

Cartons, photos et fiches sont déjà peints par des modules purs sur un
contexte 2D (`parcours_cards_draw.mjs`, `parcours_photo_draw.mjs`,
`parcours_info_draw.mjs`, mise en page par `parcours_photo_layout.mjs`). La
vue 3D les peint sur un canevas 2D posé au-dessus de la carte. La capture
compose le canevas WebGL et ce calque dans le canevas de sortie, à la taille
exacte demandée (méthode du prototype).

L'habillage (titre, ligne d'infos, légende) passe aujourd'hui par
`overlay_canvas.js`, qui importe `index.js`. Il faut soit en extraire la
mise en page et le dessin dans un module pur, soit refaire une version
réduite. À trancher au lot 3.

### Export

Le pipeline « images » existe déjà : envoi groupé des images
(`/upload_images`), puis assemblage en tâche de fond (`/start_create_video`,
avec fps, musique, volume et fondu) et suivi de la tâche (`/tasks/<id>`).
Ses relances et son envoi par lots vivent dans `mapgl.js`, donc derrière
`index.js`. À extraire dans un module partagé sans DOM global, utilisé par
`mapgl.js` ET par la vue 3D, sans changer le comportement de la carte 2D
(specs vidéo existants en garde-fou).

### Tuiles

- Relief : `/survol3d/terrain/{z}/{x}/{y}.png`, même source et même cache
  disque que les profils d'altitude (`elevation.py`).
- IGN relayé avec cache disque (déjà fait dans le prototype), sous un
  dossier de données dédié, ignoré par git. Le prototype écrit aujourd'hui
  `proto_tiles/` à la racine du dépôt en dev : à ajouter au `.gitignore`.
- Cache mémoire de MapLibre dimensionné sur le nombre de tuiles de la
  préparation, et non fixé à 40 niveaux (~1 Go de textures avec les tuiles
  Stadia @2x).

## 3. Lots

### Lot 0 : lever les risques (environ une demi-journée, sans code produit)

- **PC modeste** : lecture et export sur une machine à carte graphique
  intégrée (à faire par l'utilisateur, avec les relevés du prototype). Seuil
  à fixer ensemble : par exemple, l'export image par image reste utilisable
  même lent, l'aperçu doit tenir 30 images/s.
- **Parcours en montagne** : un parcours réel ou une fixture GPX en relief
  marqué. Les parcours de la base de dev sont plats.
- **Stadia** : conditions de l'offre sans clé pour un usage local et
  répété (préparation + export ≈ 5 000 à 10 000 tuiles par vidéo).
- **Sentinel-2 cloudless** : licence CC BY-NC-SA 4.0, compatible ou non
  avec la diffusion de l'application.

Fini quand : liste des fonds retenus, seuils de performance notés, feu vert.

### Lot 1 : vue Survol 3D sur la vraie chronologie

- Page `/parcours/survol?id=<id>` (ou équivalent), bouton « Survol 3D » sur
  la page Parcours, en-tête commun `_app_header.html`.
- `survol3d_route.mjs` sur `buildParcoursTimeline` : mêmes entrées que
  `/parcours`. Vérifier d'où viennent les itinéraires calculés côté page
  Parcours : la vue ne doit déclencher AUCUNE requête au fournisseur
  d'itinéraires, seulement relire le cache.
- Étapes dans le style du thème (`points.parcours_style` : numéros,
  couleurs, DNF en creux), via les fonctions pures de `parcours_paints.mjs`
  ou `parcours_style.mjs`. Numéros en images (`addImage`), pas de serveur de
  glyphes.
- Préparation, attente des tuiles, aperçu, barre de lecture.
- Réglages 3D en préférence globale propre (`survol3d`), à déclarer partout
  où il le faut (`settings_manager.py`, remises à zéro des specs).

Tests : unitaires des deux modules purs (adaptateur de chronologie, caméra,
dont les seuils de confort de `cameraMotion`) ; spec e2e lecture complète
sur la fixture Parcours.

Fini quand : le parcours de la fixture se rejoue en 3D avec ses vrais
trajets, sans requête externe autre que les tuiles.

### Lot 2 : export vidéo image par image, avec musique

- Module d'envoi partagé extrait de `mapgl.js` (voir § 2, Export).
- Capture : pose → attente de `idle` → composition → envoi par lots ; taille
  de sortie au choix, fps des réglages d'enregistrement.
- Musique : celle des réglages d'enregistrement (fichier, volume, fondu),
  durée calée comme sur la page Parcours.
- Progression, annulation, toast de fin avec « Ouvrir le dossier », comme
  les autres exports.

Tests : spec e2e d'un export court (2 s) jusqu'au MP4, puis suppression du
fichier ; specs vidéo existants de la carte 2D inchangés.

Fini quand : un MP4 avec musique sort de la vue 3D, sans zone vide.

### Lot 3 : cartons et habillage

- Cartons d'ouverture, du jour, de fin (`parcours_cards.mjs`, réglages
  `points.parcours_cards` du thème) sur le calque 2D.
- Habillage titre / infos : décision du § 2 (module pur extrait ou version
  réduite).
- Voile de nuit entre deux journées (`nightLevelAt`) en plus de l'éclairage
  selon l'heure.

### Lot 4 : photos

- Cartes photo (`parcours_photo_draw.mjs`, réglages `parcours_photo_display`)
  et chargement des images comme sur la page Parcours (vignette puis pleine
  taille, `parcoursPhotosReady` ou équivalent avant l'export).
- Ken Burns et panoramas tels quels : ils ne dépendent pas de la carte.

### Lot 5 : finitions

- Aperçu : vérifier les tuiles des poses à venir pour freiner AVANT la zone
  vide, et non après (seule parade restante, cf. note du prototype).
- Globe pour la vue d'ensemble et les longs trajets.
- Traductions (FR/EN/DE, règles de `AGENTS.md` : `t()` hors template
  literal, contrôle de la pot).
- Doc utilisateur `docs/survol-3d.md` ; MapLibre dans
  `static/vendor/README.md` avec sa licence (BSD-3) ; vendor embarqué par le
  spec PyInstaller.
- Retrait du prototype (`/proto/*`, `proto3d*`), une fois ses mesures
  reprises dans les nouveaux tests.

## 4. Tests

- Unitaires sous Node : modules purs seulement, sans `index.js` ni DOM dans
  la chaîne d'imports.
- E2E : importer `tests/e2e/base-test.mjs`. Ajouter les hôtes de tuiles
  retenus à `TILE_HOST_PATTERNS` (`tiles.maps.eox.at` si Sentinel-2 est
  gardé ; IGN passe par le relais local). Relief : tuile synthétique de
  `run_server.py` pour l'API, plateau `flat-500.png` pour la carte (la rampe
  donne une altitude dépendante du zoom).
- SwiftShader tourne à ~4 images/s : specs courts, contrôles sur l'image
  par image plutôt que sur le temps réel.
- Mesures sur vraie carte graphique : hors suite, derrière une variable
  (`SURVOL3D_GPU=1`), comme `PROTO3D_GPU` aujourd'hui.
- Playwright coupe le cache HTTP dès qu'une route est posée : l'effet des
  caches se mesure par banc, pas en e2e.

## 5. Pièges connus (repris du prototype)

- Altitude visée figée à 0 après un `easeTo` interrompu
  (`_elevationFreeze`) : `centerClampedToGround: false`, altitude fournie à
  chaque pose.
- `idle` attend le fondu des symboles : `fadeDuration: 0`.
- Démarrer sur `style.load`, pas sur `load` : si les dernières tuiles
  échouent, aucun rendu ne suit et `load` n'arrive jamais.
- Trait parcouru par `line-gradient` coupé à `line-progress` (longueur Web
  Mercator), jamais un `setData` par image.
- Tuiles de relief AWS sans CORS : servies par l'app.
- Taille exacte de capture : largeur d'affichage choisie pour que hauteur et
  rapport de pixels tombent juste.
- Gabarit Flask mis en cache par le serveur de dev : redémarrer après une
  modification de template, sinon l'ancien gabarit et le nouveau script ne
  vont plus ensemble.

## 6. Questions ouvertes

1. Vue dédiée (proposé) ou bascule 2D / 3D dans la page Parcours ?
2. L'aperçu en direct doit-il être soigné comme la vidéo, ou rester un outil
   de réglage ?
3. Les fiches des caches (`points.parcours_info`) ont-elles leur place en
   3D, ou cartons et photos suffisent-ils ?
4. Le panneau Stats du Parcours (courbe, profil d'altitude) dans la vidéo
   3D : utile, ou hors sujet pour un survol ?
5. Faut-il un réglage de durée propre à la 3D, ou toujours celle du
   parcours ?
