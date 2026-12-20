# Survol 3D d'un parcours

Plan rédigé le 2026-12-19. Lots 0 à 2 livrés dans une vue dédiée ; **fusion
dans la page Parcours décidée le 2026-12-19** (§ 1, choix 2) — les lots 3 à
7 ci-dessous la décrivent, **à valider**. Prototype sur la branche
`proto/survol-3d-maplibre` ; mesures, pièges et constats dans
`docs/notes/survol-3d.md`.

Idée : rejouer un parcours de la page Parcours en **survol 3D**. La caméra
inclinée suit le trait sur le relief, de préférence sur photo aérienne, avec
les mêmes étapes, photos, cartons, habillage et musique que la vidéo 2D, et
en sort une vidéo.

## 0. État d'avancement

**Prototype** (page `/proto/survol-3d`, hors interface) : le rendu vaut un
second moteur de carte (surtout la photo aérienne IGN en relief), la vidéo
s'enregistre, 60 images/s sur une RTX 5070 Ti. Carte vide sous la tête et
caméra saccadée, constatées à l'usage, corrigées (préparation de la carte,
attente des tuiles, trajectoire de la caméra calculée d'avance et lissée).

**Lot 0 — risques** : trois sur quatre levés.

- Parcours en montagne (Chamonix, runtime isolé) : la caméra passait sous
  le sol sur 20 % des images ; désormais 0 % (plafond d'inclinaison tiré du
  relief, note « Montagne »).
- Stadia : l'offre gratuite couvre l'usage non commercial ; sans clé, débit
  bridé ; la clé facultative de l'app (`stadia_api_key`) est reprise. Ne PAS
  relayer Stadia avec un cache disque sans avoir lu leurs conditions.
- Sentinel-2 : millésimes 2018+ non commerciaux, **2016 en CC BY 4.0**
  (retenu).
- **PC modeste : reste à faire par l'utilisateur** (pas de carte graphique
  intégrée sur le poste de dev).

**Lot 1 — vue dédiée** `/parcours/survol?id=<id>` (bouton
`#btnParcoursSurvol`) : reconstruction partagée avec la page
(`parcours_scene.mjs`), itinéraires en `cache_only` (jamais d'appel au
fournisseur), chronologie `buildParcoursTimeline`, caméra
`survol3d_camera.mjs`, adaptateur `survol3d_route.mjs`, carte
`survol3d_map.js`, page `survol3d_page.js`, étapes aux couleurs du thème,
préférence globale `survol3d`, blueprint `survol3d.py` (relief, relais IGN
en cache `survol3d_tiles/`).

**Lot 2 — export et musique** : modules partagés avec la carte
`frame_upload.mjs` (record.js), `task_poll.mjs` (mapgl.js) et
`music_plan.mjs` (logique musicale extraite de ui.js) ; rythme par
`buildTimingPlan` ; capture image par image `survol3d_export.js` avec
encodage chevauché (33 s en 1080p en 3 min 17 sur le parcours de montagne).

**Lot 3 — bascule « Vue 3D » (2026-12-19)** : bouton `#btnParcours3d` de
la barre d'outils (page Parcours), `parcours_3d.js` (`createParcours3d`,
branché dans parcours_data.js : `timelineChanged` en fin
d'`applyTimeline`, `styleChanged`, relevé `getParcoursSnapshot().view3d`).
MapLibre chargé à la première bascule (`loadMapLibre` de survol3d_map.js),
monté dans un hôte en tête du viewport OpenLayers (conteneur intérieur :
MapLibre impose `position: relative` au sien), `preserveDrawingBuffer`.
Couches OpenLayers masquées et surveillées (une couche rallumée ou ajoutée
reste masquée, sa visibilité voulue est rendue en sortie), interactions
coupées, attribution OpenLayers cachée. Au repos : vue d'ensemble inclinée,
trait, étapes aux couleurs et numéros du thème (`stopMarkers`, déplacé dans
survol3d_route.mjs), altitudes en tâche de fond. Bloc de réglages
`#parcours3dSettings` (Animation › Caméra), préférence `survol3d.enabled`
retenue au rechargement — remise à `false` par `resetParcoursSettings` des
specs. Mesure : `preserveDrawingBuffer` sans coût visible sur la RTX
(60 i/s, 0 saccade dans les deux cas). Spec `parcours-3d.spec.mjs`.

**Lot 4 — lecture et saut en 3D (2026-12-19)** : en vue 3D, le crochet
`camera` du moteur appelle `view3d.frame(currentQ, leadMs, msPerDay)` —
seulement si `clock.running` (mapgl.js l'appelle à chaque rendu, repos
compris ; au repos, vue d'ensemble libre). `frame` pose la caméra
(trajectoire `createFollowCamera` sur `timelineSource`, refaite si le rythme
change), le trait parcouru, la tête, les étapes atteintes, l'éclairage ;
`parcoursEnd` → `view3d.rest()`. Plafond du relief calculé à l'arrivée des
altitudes (clé `elev`) et refait après un redimensionnement (debounce
150 ms). Nouveaux crochets du moteur (lifecycle_engine.mjs) :
`playbackRate(ms)` — mapgl.js (`livePreviewRate`) en multiplie l'avance
des dates et ralentit l'horloge live d'autant, met la musique en pause
sous 0,5 et la recale sur l'instant de la vidéo à la reprise ; jamais en
enregistrement — et `beforePlay()`, attendu par les boutons Prévisualiser
(`clickStartAnimationPrepared` d'ui.js ; les lancements internes,
`startPausedPreview`, restent immédiats). Bulles OpenLayers coupées en 3D
(`popupAt` → null). Mesuré (montagne, RTX) : préparation 18 poses en
1,3 s (cache chaud) à 5,6 s, lecture complète, 0,3 à 1,3 s de
ralentissement, caméra redressée sur 55 % de la lecture, jamais sous le
sol. Spec : test « lecture et saut » de `parcours-3d.spec.mjs`.

**Lot 5 — calques 2D sur la 3D (2026-12-19)** : la couche de la tête
(`parcours-head`, parcours_play.mjs) porte `survol3dKeep` et reste visible
en vue 3D ; une seule fonction de projection, `pixelMapper(event)` —
OpenLayers en 2D, `deps.project3d()` en 3D (`view3d.projector()`,
`map.project` de MapLibre, relief compris, ×`pixelRatio`) — sert au
géocacheur, aux fiches (`drawNearLabels`) et aux photos
(`photoLayoutView`). En 3D : pastilles d'étapes, lieux et trait OpenLayers
omis (ceux de la carte 3D), piles ignorées (chaque fiche à son étape),
géocacheur peint par le calque 2D dans le style du thème (pictogramme ou
point) et plus par MapLibre. Cartons, voile de nuit, planche du jour,
crédits : en coordonnées d'écran, inchangés. `frame()` finit par
`map.redraw()` : la carte 3D est dessinée dans la même image que les
calques 2D (sinon décalage d'une image en mouvement). Relevé
`view3d.stopPx`. Spec : test « photos, fiches et géocacheur » de
`parcours-3d.spec.mjs`.

**Lot 6 — export depuis l'onglet Export (2026-12-19)** : nouveaux crochets
du moteur `captureReady(ratio)` (attendu par `captureElement` de mapgl.js
avant chaque composition : carte 3D à la densité de la capture puis au
repos), `forcesImageCapture()` (vue 3D : la capture rapide choisie bascule
en image par image, avec un toast) et `attributionText()` (lu par
`drawBasemapAttribution` de basemaps.js : fonds et relief de la carte 3D).
Pipeline « images » de la carte : canevas de sortie en GROUPE
(`CAPTURE_ENCODERS`, 2 à 8 selon les cœurs) — numéro d'image pris à la
capture, encodage WebP et mise en file d'envoi en tâche de fond
(`slot.busy`), fin de capture qui attend les encodages (`awaitImgEncodes`)
avant les envois ; un échec d'encodage abandonne l'enregistrement (son
image manquerait). Profite aussi à la 2D. `beginHighResCapture` ne compare
plus que le canevas OpenLayers (`.ol-layers canvas`) : en 3D le premier
canevas du viewport est celui de MapLibre et la haute résolution était
abandonnée à tort. Densité d'écran rendue à MapLibre au repos. Mesure
(montagne, RTX, 1080p demandé → 2690 × 1080) : 33 s de vidéo en 3 min 49,
image : carte 3D, titre, ligne d'infos, géocacheur, fiche, attribution
IGN + relief. Spec : test « export depuis l'onglet Export ».

**Lot 7 — finitions (2026-12-19)** :

- vue dédiée retirée (`survol3d.html`, `survol3d_page.js`,
  `survol3d_export.js`, `survol3d.css`, bouton `#btnParcoursSurvol`) :
  `/parcours/survol` redirige vers `/parcours` ; prototype retiré
  (`/proto/*`, `proto3d*`), ses tests de caméra portés sur une source
  synthétique (`tests/js/survol3d_camera.test.mjs`) ; réglage
  `survol3d.resolution` (vue dédiée) retiré ;
- globe (`survol3d.globe`, case `#p3dGlobe`) ; trait coloré par journée ou
  par mode comme la 2D (`legTrailColor` de parcours_play.mjs, dégradé
  `coloredProgressGradient` à seuils strictement croissants) ;
- la 3D suit un style de thème remplacé à la prochaine image (comme la
  lecture 2D) ; caméra reposée hors du rendu OpenLayers (plafond du relief
  arrivé…) → les calques 2D sont redessinés (`reposeLast` → `render()`) —
  le géocacheur restait décalé de la carte 3D en pause ;
- traductions FR/EN/DE (22 textes), doc utilisateur `docs/survol-3d.md`,
  MapLibre dans `static/vendor/README.md` (BSD-3, chargé à la demande),
  exécutable : `resource_tree("static")` l'embarque déjà.

Non faits, volontairement :

- freiner AVANT une zone vide (anticipation) : le ralentissement mesuré
  après coup reste de 0,3 à 1,3 s sur une lecture de 30 s, préparation
  comprise — gain trop faible pour la complexité ;
- aperçu de fiche de l'onglet Style › Fiches en 3D (dessiné par la couche
  du plan, masquée) : la lecture montre bien les fiches ;
- bulles au clic sur les étapes en 3D.

Reste à l'utilisateur : le test sur un PC à carte graphique intégrée
(lot 0).

## 1. Choix

1. **MapLibre GL à côté d'OpenLayers, jamais à sa place.** Chargé seulement
   à la première bascule en vue 3D (~1 Mo). Les autres pages n'en savent
   rien.
2. **Fusion dans la page Parcours** (décidé le 2026-12-19, à la place de la
   vue dédiée) : une bascule « Vue 3D » sur `/parcours`. Raison : les lots
   suivants (cartons, photos, fiches, habillage, panneaux, export, musique,
   chapitres) consistaient à refaire dans la vue dédiée ce que la page sait
   déjà faire, réglages compris. La page garde ses onglets, son moteur et
   ses pipelines ; la 3D n'y ajoute qu'un rendu.
3. **La même chronologie, le même moteur.** L'horloge, le rythme, la barre
   de chronologie, l'aperçu musical et les deux pipelines d'enregistrement
   restent ceux de `mapgl.js` et du moteur de la page
   (`PARCOURS_ENGINE`, lifecycle_engine.mjs). En vue 3D, la position de
   lecture (`currentQ`) pilote la caméra 3D au lieu de la caméra 2D.
4. **La vidéo d'abord.** L'export image par image reste la sortie de
   référence (chaque image attend ses tuiles). L'aperçu en direct garde le
   compromis mesuré (2 à 9 % d'images avec une zone vide pendant les
   ralentissements).
5. **Fonds** : photos aériennes et Plan IGN (France, relayés et en cache),
   Stadia Outdoors et Terrain (monde), Sentinel-2 2016 (monde, CC BY). OSM
   exclu.

## 2. Architecture de la fusion

### Une carte 3D dans le conteneur de la carte 2D

`mapgl.js` reste propriétaire de la carte OpenLayers : animation, saut,
popups, capture, et la plupart des modules de la page s'appuient dessus.
En vue 3D, OpenLayers n'est donc pas retiré : il sert d'hôte.

- La carte MapLibre est montée **dans le viewport OpenLayers**
  (`map.getViewport()`), en premier enfant, à sa taille exacte, sous les
  canevas d'OpenLayers.
- Les couches OpenLayers qui dessinent la carte (fond, plan des étapes,
  points, trait, tête) sont masquées. Celles qui portent les calques 2D
  (photos, cartons, fiches) restent, transparentes au-dessus de la 3D.
- Les deux pipelines d'enregistrement composent **tous les canevas du
  viewport** (`viewport.querySelectorAll('canvas')`), puis ajoutent légende
  des zones, panneaux Stats, images, titre, ligne d'infos et attribution :
  le canevas MapLibre y entre sans réécrire l'export. Condition : MapLibre
  créé avec `preserveDrawingBuffer: true` (le canevas est relu hors de son
  rendu) — coût à mesurer au lot 3.

### Le moteur pilote la caméra 3D

`PARCOURS_ENGINE.camera(leadMs, msPerDay)` pose aujourd'hui la vue 2D à
chaque image. En vue 3D, il pose la caméra 3D : temps de lecture
t = `currentQ` × `msPerDay`, pose `createFollowCamera(timelineSource(…))`
(trajectoire calculée d'avance, plafond du relief, sauts déterministes). Les
crochets `frameVars` / `begin` / `end` mettent à jour le trait parcouru, la
tête et les étapes atteintes de la carte 3D. La barre de chronologie, les
raccourcis et « Lire depuis ici » passent déjà par `seekAnimationToDate` :
rien à changer de leur côté.

Deux crochets nouveaux, optionnels, ajoutés au contrat du moteur
(lifecycle_engine.mjs) et appelés par `mapgl.js` :

- `captureReady()` → promesse : en capture image par image, attendue avant
  de composer l'image (la carte 3D au repos, tuiles chargées) — l'équivalent
  du `whenIdle` du lot 2 ;
- `prepare()` → promesse : avant une lecture ou un export, la préparation
  de la carte (poses clés, lot 1).

### Calques 2D : la projection devient un paramètre

Photos, cartons et fiches sont dessinés dans le `postrender` de la couche
de la tête (parcours_play.mjs) par des modules purs. Ils ne dépendent
d'OpenLayers que pour placer un point à l'écran : `photoLayoutView`
(`stopPixel`, `pointPixel`) et `drawNearLabels` (transformation
`coordinateToPixel`). En vue 3D, ces fonctions passent par
`maplibre.project()` (le relief compris), mises à l'échelle du canevas
OpenLayers. Le reste du dessin ne change pas. Titre, ligne d'infos,
légende, panneaux Stats et images (overlay_canvas.js et consorts) ne
dépendent pas de la carte : rien à faire.

### Réglages

Les réglages propres à la 3D (fond, relief, exagération, ombrage, ciel,
éclairage, inclinaison, zoom, orientation, préparation, attente des
tuiles) forment un bloc de la page, visible seulement en vue 3D
(préférence `survol3d`, existante). Tout le reste vient des onglets de la
page : rythme, musique, cartons, photos, style des étapes, export.

### Modules

| Module | Rôle |
| --- | --- |
| `survol3d_camera.mjs`, `survol3d_route.mjs`, `parcours_scene.mjs` (purs) | inchangés (lots 1-2) |
| `survol3d_map.js` | carte MapLibre (fond, relief, trait, étapes, tête, zones vides, repos) ; ajout : montage dans un conteneur donné, `preserveDrawingBuffer`, projection, taille et rapport de pixels suivis |
| `parcours_3d.js` (nouveau) | la vue 3D de la page : bascule, chargement paresseux de MapLibre, crochets du moteur, couches OpenLayers masquées, projection des calques 2D, bloc de réglages |
| `parcours_play.mjs` | projection des photos, cartons et fiches injectée (2D ou 3D) |
| `mapgl.js`, `lifecycle_engine.mjs` | crochets `captureReady` et `prepare` |
| `survol3d_page.js`, `survol3d_export.js`, `templates/survol3d.html` | vue dédiée : retirée au lot 7 (ou gardée en secours, question 1) |

## 3. Lots de la fusion

### Lot 3 : bascule « Vue 3D » et carte au repos

- Bouton « Vue 3D » dans la barre d'outils de la carte (`#layoutPresets`),
  page Parcours seulement ; état retenu (question 2).
- Chargement paresseux de `maplibre-gl.js` et de sa feuille de style à la
  première bascule ; carte montée dans le viewport OpenLayers, couches
  OpenLayers de carte masquées, restituées en sortie.
- Au repos : vue d'ensemble 3D du parcours, trait, étapes aux couleurs du
  thème ; suit les changements de parcours, d'ajustements et de style
  (`timelineRevision`, `stopStyle()`).
- Bloc de réglages 3D (repris de la vue dédiée).
- Mesure : coût de `preserveDrawingBuffer` sur la RTX (images/s, temps par
  image), et sur SwiftShader pour les specs.

Tests : spec e2e « bascule » — 2D → 3D → 2D, couches restituées, aucune
erreur ; les specs Parcours existants passent tels quels (vue 3D éteinte par
défaut). Fini quand : la page bascule sans recharger, dans les deux sens.

### Lot 4 : lecture et saut en 3D

- Crochets du moteur en vue 3D : caméra, trait parcouru, tête, étapes
  atteintes, éclairage selon l'heure ; caméra 2D (`playCamera`) mise de côté.
- Saut (barre de chronologie, « Lire depuis ici », Ctrl+flèches) : pose
  directe de la caméra 3D.
- Crochet `prepare()` (préparation de la carte) avant une lecture ;
  attente des tuiles : à décider (question 3) — l'horloge de `mapgl.js` ne
  sait pas aujourd'hui freiner.
- Popups et clics sur les étapes : désactivés en 3D au début (la projection
  le permettrait plus tard).

Tests : spec lecture complète en vue 3D (étapes atteintes, progression 1,
caméra jamais sous le sol sur le plateau), saut au milieu (point visé au
centre). Fini quand : l'aperçu de la page joue le parcours en 3D, musique
comprise.

### Lot 5 : photos, cartons, fiches sur la 3D

- Projection injectée dans `photoLayoutView`, `drawNearLabels` et le dessin
  des cartons (parcours_play.mjs) : `ol` en 2D, MapLibre en 3D.
- Vérifier les cas qui comptent sur la vue 2D : cartes photo épinglées à
  l'étape, bandeau, fiches qui évitent les cartouches (`overlayRects`),
  étapes empilées (les piles n'ont pas de sens en perspective : à masquer en
  3D).
- Panneaux Stats et images, titre, infos, légende : rien à faire, à
  vérifier à l'écran et dans la vidéo.

Tests : relevés existants (`getParcoursSnapshot().photoCards`, `info`,
`scene.cardText`) en vue 3D sur la fixture photos ; photo épinglée près de
son étape projetée. Fini quand : une lecture 3D montre photos, cartons et
fiches comme en 2D.

### Lot 6 : export depuis l'onglet Export

- Capture image par image : crochet `captureReady()` (carte 3D au repos)
  avant chaque image ; haute résolution de capture (`beginHighResCapture`)
  répercutée sur le rapport de pixels de MapLibre.
- Encodage chevauché du lot 2 : à reprendre dans le pipeline « images » de
  la carte s'il y est aussi utile (à mesurer : les images 2D s'encodent
  bien plus vite que les photos aériennes).
- Pipeline temps réel (MediaRecorder) en vue 3D : question 4.
- Musique, chapitres des journées, écran « Vidéo prête » : ceux de la page.

Tests : export court en vue 3D jusqu'au MP4 (taille, durée), musique
comprise ; specs vidéo 2D inchangés. Fini quand : l'onglet Export produit
la vidéo 3D sans zone vide.

### Lot 7 : finitions et retrait

- Vue dédiée `/parcours/survol` : retirée ou redirigée vers la page en vue
  3D (question 1) ; prototype `/proto/*` retiré, ses mesures reprises.
- Aperçu : freiner AVANT une zone vide (tuiles des poses à venir).
- Globe pour la vue d'ensemble et les longs trajets ; couleurs du trait par
  jour ou par mode.
- Traductions (FR/EN/DE, règles de `AGENTS.md`), doc utilisateur
  `docs/survol-3d.md`, MapLibre dans `static/vendor/README.md` (BSD-3),
  vérification de l'exécutable PyInstaller.
- Test sur PC modeste (lot 0, utilisateur).

## 4. Tests

- Unitaires sous Node : modules purs seulement (sans `index.js` ni DOM).
- E2E : `tests/e2e/base-test.mjs` ; intercepter `**/survol3d/tiles/**`
  (relais IGN, sinon le SERVEUR va à la Géoplateforme), `**/survol3d/
  terrain/**` et `/api/parcours/elevation` sur le plateau `flat-500.png`.
  Hôtes de tuiles : `tiles.maps.eox.at` à ajouter à `TILE_HOST_PATTERNS`
  si Sentinel-2 est proposé dans la page.
- Vue 3D éteinte par défaut : tous les specs Parcours existants doivent
  passer sans modification à chaque lot (garde-fou de la fusion).
- SwiftShader ~4 images/s : specs courts, contrôles en image par image.
- Mesures sur vraie carte graphique hors suite (bancs du scratchpad, ou
  variable `SURVOL3D_GPU=1`).
- Préférence `survol3d` (et ce que posent les specs : `recording`,
  `parcours_animation`) remise en sortie.

## 5. Pièges connus

- Altitude visée figée à 0 après un `easeTo` interrompu : `centerClampedToGround:
  false`, altitude fournie à chaque pose.
- `idle` attend le fondu des symboles : `fadeDuration: 0`.
- Démarrer sur `style.load`, pas sur `load` (jamais émis si les dernières
  tuiles échouent).
- Trait parcouru par `line-gradient` coupé à `line-progress`, jamais un
  `setData` par image.
- Tuiles de relief AWS sans CORS : servies par l'app.
- Caméra sous le sol en vallée : plafond d'inclinaison (`pitchCeiling`).
- Canevas WebGL relu hors de son rendu : vide sans `preserveDrawingBuffer`
  (un `drawImage` après coup donne une image transparente).
- Encodage WebP qualité 1 d'une photo aérienne en 1080p : ~290 ms — à
  chevaucher, pas à attendre.
- Gabarit Flask mis en cache par le serveur : redémarrer après une
  modification de template.
- AGENTS.md, ordre d'évaluation des modules : `parcours_3d.js` ne doit rien
  appeler pendant l'évaluation d'ui.js ; chargement paresseux de MapLibre
  (script classique, `window.maplibregl`).

## 6. Questions ouvertes

1. Vue dédiée `/parcours/survol` après la fusion : retirée (proposé), ou
   gardée comme vue « plein écran » de secours ?
2. La vue 3D, réglage global (proposé : préférence `survol3d.enabled`) ou
   propre à chaque parcours (surcharge comme `playback`) ?
3. Attente des tuiles en aperçu (lot 4) : ajouter un crochet qui ralentit
   l'horloge de `mapgl.js` (proposé, comme la vue dédiée), ou accepter des
   zones vides passagères dans l'aperçu (la vidéo image par image n'en a
   jamais) ?
4. Pipeline temps réel (MediaRecorder) en vue 3D : autorisé avec un
   avertissement (zones vides possibles), ou export 3D toujours en image
   par image (proposé) ?
5. Fiches des caches et panneau Stats (courbe, profil d'altitude) en 3D :
   gardés comme en 2D (proposé, ils viennent avec la fusion) ?
