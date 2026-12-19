# Prototype : survol 3D d'un parcours (MapLibre GL)

Branche `proto/survol-3d-maplibre`, décembre 2026. Évaluation d'un second
moteur de carte, **MapLibre GL JS 5.24.1**, cantonné à un survol 3D de la
page Parcours : caméra inclinée qui suit le trait sur le relief. OpenLayers
reste le moteur de toute l'application ; le prototype n'en touche rien.

Trois questions à trancher avant tout chantier :

1. le rendu justifie-t-il un second moteur de carte ?
2. s'enregistre-t-il en vidéo, en temps réel comme image par image ?
3. performances et volume de tuiles sont-ils acceptables ?

## Lancer

Page autonome `/proto/survol-3d` (paramètres facultatifs :
`?parcours=<id>&day=<index>&basemap=<id>`, `pdb=1` pour comparer avec
`preserveDrawingBuffer`). Aucun lien dans l'interface.

| Fichier | Rôle |
| --- | --- |
| `blueprints/proto3d.py` | page + tuiles de relief `/proto/terrain/{z}/{x}/{y}.png` + relais IGN `/proto/tiles/ign/<couche>/{z}/{x}/{y}` (cache disque `proto_tiles/`) |
| `elevation.py` › `terrain_tile_png` | tuile Terrarium, même source et même cache disque que les profils d'altitude |
| `templates/proto_survol3d.html` | page (non traduite) |
| `static/js/proto3d.js` | carte MapLibre, lecture, mesures, deux essais de capture |
| `static/js/proto3d_path.mjs` | pur : polyligne, minutage, caméra, altitudes, éclairage selon l'heure |
| `static/vendor/maplibre/` | MapLibre 5.24.1 (BSD-3, ~1 Mo) |
| `tests/js/proto3d_path.test.mjs` | tests unitaires du module pur |
| `tests/test_proto3d.py` | relais IGN (cache disque, refus hors grille, échecs) |
| `tests/e2e/proto-survol3d.spec.mjs` | lecture complète + deux captures ; `PROTO3D_GPU=1` = vraie carte graphique |

Le parcours est reconstruit par les modules purs existants
(`reconstructWithEvidence`, tracés prévus, points de passage) : traces GPS
quand il y en a, sinon lignes droites. Les itinéraires calculés ne sont **pas**
repris (la requête peut partir chez le fournisseur).

## Ce que fait la page

- Fonds : Stadia Outdoors / Stamen Terrain (monde), Sentinel-2 cloudless
  d'EOX (satellite monde, 10 m), photos aériennes et Plan IGN (France), OSM.
- Relief Terrarium avec exagération réglable, ombrage, ciel et brume, globe.
- Lecture : intro (vue d'ensemble → première étape), arrêt à chaque étape
  avec rotation lente, trajets dont la durée ∝ √km, zoom qui recule sur les
  longs trajets, cap lissé qui regarde 200 m devant.
- Éclairage selon l'heure de l'étape (voile coloré aube/crépuscule/nuit, ciel).
- Mesures en direct : images/s, saccades, tuiles par source, requêtes par hôte.
- Capture **temps réel** (canevas recopié dans l'événement `render` →
  MediaRecorder, comme le pipeline « mediarecorder ») et **image par image**
  (pose → attente de `idle` → copie, comme le pipeline « images ») ; sortie
  à la taille exacte demandée (rapport de pixels ajusté).

## Mesures (2026-12-19)

RTX 5070 Ti (ANGLE D3D11), fenêtre 1270 × 900, inclinaison 62°.

| Scénario | Résultat |
| --- | --- |
| Lecture, vraies tuiles Stadia (12 s) | **60 i/s**, médiane 16,7 ms, max 33 ms, 0 saccade |
| Capture temps réel 1280 × 720 | 60 images/s copiées, 0 saccade |
| Image par image 1920 × 1080, vraies tuiles | 90 images en 2,9 s (médiane 18 ms, max 0,5 s) — ≈ temps réel |
| Volume réseau, lecture 12 s | ~470 requêtes Stadia (≈ 40/s) + 141 tuiles de relief (cache disque ensuite) |
| SwiftShader (e2e) | ~4 i/s — sans valeur pour juger, seulement pour la non-régression |

Un survol de 2 minutes demande donc de l'ordre de **5 000 tuiles de fond**,
davantage en capture haute résolution : à mettre en regard du quota gratuit
Stadia (à vérifier), et à proscrire sur `tile.openstreetmap.org`.

## Carte vide sous la tête : préparation et attente des tuiles

Constat à l'usage : la tête avançait très souvent sur une carte vide (noire,
avant l'ajout d'un fond gris). Mesuré par image (`uncoveredTiles` : tuile du
fond sans données ET sans tuile dessinée qui la couvre — un parent flou ne
compte pas comme vide) : **45 % (Stadia) à 54 % (IGN) des images** d'une
lecture de 30 s avaient une zone vide.

Trois parades, toutes actives par défaut :

1. **Préparation** (`prepare`, `keyPoses`) : la caméra est rejouée à vide,
   une pose dès que la vue a glissé de 30 % de sa largeur (ou zoomé, tourné),
   en attendant `idle` à chaque pose — exactement les tuiles de la lecture,
   relief et niveaux de détail de la vue inclinée compris. Refaite seulement
   si un réglage qui change les tuiles a bougé (`prepareKey`).
2. **Rétention** : cache du navigateur (Stadia 6 h, EOX 7 jours) ; IGN relayé
   par le serveur (`/proto/tiles/ign/…`, cache disque, immuable) car la
   Géoplateforme n'envoie aucun en-tête de cache ; et surtout cache mémoire de
   MapLibre agrandi (`maxTileCacheZoomLevels: 40`) — relire une tuile depuis
   le disque reste trop lent en mouvement.
3. **Attente des tuiles** : une image avec zone vide ne fait pas avancer
   l'horloge (au plus 3 s par attente) — la tête ne bouge jamais sur du vide.

Mesures (RTX 5070 Ti, profil navigateur neuf à cache disque, lecture 30 s) :

| Cas | Zones vides | Préparation |
| --- | --- | --- |
| Stadia, rien | 31 % | — |
| Stadia, préparation | 27 % | 3 min (Stadia ralentit les rafales) |
| Stadia, préparation + cache mémoire 40-120 | 11 % | 23 s |
| Sentinel-2, rien | 14 % | — |
| Sentinel-2, préparation + cache 40 | 4 % | 4 s |
| IGN relayé, préparation (cache serveur chaud) | 6 % | 2 s |
| N'importe lequel + attente des tuiles | **0 % tête en mouvement** | + 4 à 7 s d'images figées sur 30 s |

En capture image par image, chaque image attend déjà ses tuiles : la vidéo
n'a jamais de zone vide, par construction. Coût à surveiller du cache
mémoire : jusqu'à ~1 200 textures (≈ 1 Go pour les tuiles Stadia @2x) — à
dimensionner sur le nombre de tuiles de la préparation dans une intégration.

L'e2e ne peut pas mesurer l'effet du cache : Playwright coupe le cache HTTP
dès qu'une route d'interception est posée (tuiles 1×1 de base-test.mjs).

## Pièges rencontrés (à garder si le chantier continue)

- **Altitude du point visé figée à 0.** Avec le relief, MapLibre recalcule
  l'altitude du centre à chaque rendu (`centerClampedToGround`), mais la gèle
  pendant une animation de caméra (`_elevationFreeze`) et ne la dégèle pas si
  un `jumpTo` interrompt cet `easeTo` : la caméra visait le niveau de la mer,
  la tête filait en haut de l'écran. Correctif : `centerClampedToGround:
  false` et altitude fournie à chaque pose, interpolée sur les altitudes de la
  route (`/api/parcours/elevation`, × exagération) — déterministe en capture.
- **`idle` attend le fondu des symboles** (300 ms par défaut) : 315 ms par
  image en capture image par image. `fadeDuration: 0` → 17 ms.
- **Trait parcouru** : un `setData` par image retaille la source GeoJSON dans
  le worker. Remplacé par un `line-gradient` coupé à `line-progress`, la
  progression étant mesurée en longueur Web Mercator (`lineProgressAtKm`)
  pour coïncider avec la tête.
- **Tuiles de relief AWS sans CORS** : la carte WebGL ne peut pas les lire
  directement → servies par l'app (`/proto/terrain`), cache disque partagé
  avec les profils d'altitude, et donc hors ligne après un premier passage.
- **Taille exacte de capture** : une largeur d'affichage quelconque donnait
  1280 × 719. La largeur est choisie pour que hauteur et rapport de pixels
  tombent juste.
- **Pas de couche texte sans serveur de glyphes** : numéros d'étapes en
  images générées (`addImage`).
- **Relief de test** : la rampe de `run_server.py` est la même tuile à tous
  les zooms (altitude dépendante du zoom) ; le spec sert un plateau à 500 m
  (`flat-500.png`) à la carte et à l'API d'altitude.

## Constats

- Le rendu le plus convaincant est la **photo aérienne IGN en relief** (effet
  « drone ») — France seulement. Hors de France, Sentinel-2 donne un vrai
  relief en vue large mais devient flou de près (10 m/pixel) ; les fonds
  Stadia restent nets mais « cartographiques ».
- Les parcours de la base de dev (Lorraine, Ljubljana) sont peu montagneux :
  l'apport du relief y est modeste ; il prend tout son sens en montagne.
- Le globe est très réussi pour une vue d'ensemble d'un voyage lointain.
- **Licence à vérifier** : Sentinel-2 cloudless 2020 est sous CC BY-NC-SA 4.0
  (non commercial) ; MapLibre BSD-3 ; IGN et Terrarium libres.

## Reste à faire si on intègre

Itinéraires calculés, photos, cartons, fiches, panneaux Stats, musique ;
branchement sur les vrais pipelines d'enregistrement (envoi des images,
assemblage) ; préchargement des tuiles le long du trajet ; parité visuelle
avec le style des étapes du thème (`points.parcours_style`) ; traduction.
