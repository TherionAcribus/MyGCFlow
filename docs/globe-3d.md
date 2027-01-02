# Vue 3D de « Mes Géocaches » : le globe

Le sélecteur 2D / 3D de « Mes Géocaches » est celui du Parcours : même place
dans la barre d'outils, même pilule sur la carte, mêmes règles (désactivé
pendant une lecture ou un enregistrement). La page ne change pas ; seule la
carte devient un globe. La vue est retenue (`main_view_3d`, préférence globale).

## Principe

MapLibre dessine le fond de carte sur le globe. OpenLayers garde tout le reste :
points, DNF, caches posées, flashs, trait, zones. Filtres, dates, thème,
chronologie, clics et vidéo passent donc par le code de la 2D ; il n'y a pas de
second chemin à tenir à jour. Seule la projection est remplacée.

| Fichier | Rôle |
| --- | --- |
| `static/js/globe3d.js` | Entrée et sortie, alignement des deux cartes, crochets de lecture et de capture, sélecteurs |
| `static/js/globe_projection.mjs` | Projection (pur) : pour la carte graphique (`globeShader`) et pour le canevas (`globeProjector().project`) |
| `static/js/globe_camera.mjs` | Caméra (pur) : valeurs d'usine, styles de survol, redressement de loin (`pitchAt`), rotation (`stepHeading`) |
| `static/js/globe3d_settings.js`, `templates/_globe_camera.html` | Commandes de la caméra et de l'ambiance, mêmes ids que le Parcours |
| `static/js/look_drag.mjs`, `static/js/quick_targets.mjs` | Regard libre et menu d'accès rapide (partagés avec `parcours_3d.js`) |
| `static/js/prepare_window.mjs` | Fenêtre de préparation de la carte (partagée avec `parcours_3d.js`) |
| `static/js/ol_aside.mjs` | Couches et gestes d'OpenLayers mis de côté (partagé avec `parcours_3d.js`) |
| `lifecycle_engine.mjs` › `registerMapView`, `mapHooks` | Attente des tuiles, mode image par image, attribution : mêmes crochets que le Parcours |

## Règles

- **La vue d'OpenLayers fait foi.** Suivi de caméra, cadrage et réglages la
  posent ; le globe s'aligne avant chaque rendu (`onPrecompose`). Un geste sur le
  globe s'écrit dans cette vue. À zoom OpenLayers `z`, le globe est à `z − 1` :
  même échelle au centre.
- **Une couche de la page principale** n'apparaît en 3D que si c'est une couche
  `WebGLPoints` (projetée automatiquement) ou si elle porte `globeKeep: true` et
  dessine dans son `postrender` par `globeProjector()` (null en 2D). Sans cela,
  elle est masquée, pas mal placée.
- **Shader d'OpenLayers.** La projection remplace une ligne du shader des points.
  Ligne introuvable : la vue refuse de s'ouvrir et le dit. Le test
  `globe_projection.test.mjs` casse si une mise à jour d'OpenLayers la change.
- **Pays à cheval sur le méridien 180** (carte vectorielle) : contours déroulés
  par `unwrapRings`, sinon ils font le tour de la Terre.
- **Valeurs des zones** (`drawLabelsOnGlobe`, zone_layer.js) : règles de la 2D —
  une valeur s'écrit si elle tient dans sa zone, la plus grande zone l'emporte —,
  mais la place est mesurée à l'écran (`roomAt`) : une zone vue de biais ou au bord
  du globe perd la sienne plus tôt. Mesure (Chromium logiciel, 3 090 trouvailles,
  départements) : 3,9 ms par image, 9,1 ms en 2D.
- L'export passe toujours en image par image : chaque image attend ses tuiles.

- **Un geste se termine toujours** (`gesturing`). OpenLayers ne reconstruit pas
  ses points pendant un geste : un geste resté ouvert laisse toutes les
  trouvailles à l'écran pendant la lecture, sous un compteur juste.
- **Un écouteur `precompose` ne renvoie jamais `false`** : OpenLayers n'appelle
  plus les suivants, dont l'alignement du globe.

## Caméra

Le centre et le zoom viennent de la carte et du « Suivi de caméra », comme en 2D.
S'y ajoutent les réglages `globe3d` (préférence globale) : inclinaison,
orientation, douceur, relief et son intensité, ombrage du relief, étoiles et
atmosphère.

- **Inclinaison** : pleine quand le diamètre de la Terre dépasse quatre fois la
  hauteur de la vue, nulle quand la Terre tient dans le cadre. Inclinée, une Terre
  entière descendrait hors du cadre.
- **« Suit le trajet »** : la carte tourne selon le déplacement de la vue, donc
  seulement si le suivi de caméra est actif. Le calcul avance en temps de la
  vidéo : l'aperçu et l'export tournent pareil. À la fin, retour au nord.
- **Regard libre** : un pivot à la main s'ajoute à la caméra réglée, reste pendant
  la lecture et la vidéo, et s'annule par « Réaligner » ou la boussole. Zoomer ne
  crée pas de regard (`onCameraUpdate`).

## Relief en volume

Mêmes réglages qu'au Parcours (Style › Cartes) : « Afficher le relief », activé par
défaut, et son intensité. MapLibre soulève le fond de carte ; OpenLayers, sur un
autre canevas, doit y poser ses points (`globe_relief.mjs`).

- **Altitudes relues dans les tuiles dessinées** (`readRelief`), pas dans une autre
  source : un point reste posé sur la montagne affichée, même grossière.
- **Hauteur par point** (`pointHeights`) : un attribut `a_globeHeight` ajouté au
  shader. Il est posé dans `helper.enableAttributes`, car OpenLayers coupe tous les
  attributs avant le dessin qui sert aux clics.
- **Points cachés par une montagne** (`createHorizon`) : pour chaque direction où il
  y a des points, la plus haute pente rencontrée depuis la caméra. Comparé au
  relief dessiné (1 344 points semés dans les Alpes, vue à 70°) : aucun point
  masqué à tort ; ceux qui restent visibles à tort sont à 11 pixels au plus
  sous la crête, presque tous à moins d'un rayon de pastille.
- **Absent de loin** (`reliefStrength`) : nul sous le zoom 7 de la carte, plein au
  zoom 9. MapLibre dessine plus lentement un fond soulevé.
- **Altitude de la caméra** : moyenne du terrain autour du centre (`groundAround`),
  passée à chaque `jumpTo` ; `centerClampedToGround: false` empêche MapLibre de la
  remplacer. La caméra se redresse plutôt que d'entrer dans une montagne
  (`posePitchCeiling`, celle du Parcours).
- **Deux matrices** : celle de MapLibre compense l'imprécision des latitudes sur la
  carte graphique. Juste pour le shader, elle décalait d'environ 270 m ce que
  JavaScript place : `project` prend la matrice exacte.

## Préparation avant l'aperçu

Comme au Parcours : le mouvement de caméra est rejoué à vide, la carte chargée vue
par vue, puis l'aperçu démarre (crochet `beforePlay`). L'export n'en a pas besoin.

- **Le plan est celui de l'aperçu** : `planPreviewCamera` (mapgl.js) construit la
  piste comme le lancement et rend l'état intact. Écart mesuré avec la caméra
  réelle : 0 pixel. Le suivi « tête du trait » est approché par les trajets d'une
  zone à l'autre.
- **Le globe bouge seul**, points masqués. La vue de la page ne change pas :
  annuler n'a rien à restituer.
- **Rien à préparer** sans suivi de caméra, ou sur la carte vectorielle sans
  relief ni ombrage : l'aperçu part aussitôt.
- **Trois modes**, ceux du Parcours, « Démarrage rapide » (20 s) par défaut. Au plus
  200 vues (`PREPARE_MAX_POSES`) : suivre de près 19 644 trouvailles en demanderait
  plus de 3 000, soit des dizaines de minutes et un téléchargement de masse.
- Faite une fois pour les mêmes vues, le même fond et la même taille.

Mesure, réseau bridé (120 ms, 12 Mbit/s), cache vide, zoom 9, 20 s de lecture :
zones vides sur 41 % des relevés sans préparation, 8 % avec (15 s d'attente).

## Mesures (1ᵉʳ janvier 2027)

Base réelle, 19 644 points, RTX 5070 Ti, 1500 × 850 : aperçu à 60 images/s (95 %
des images en 16,8 ms). **Aucun PC à carte graphique intégrée n'a été mesuré.**

Relief (2 janvier 2027, même base, suivi de caméra au-dessus de l'Isère) : aperçu à
60 images/s (95 % en 17,9 ms). Sans plafond de cadence, 1920 × 1080, carte déplacée
en continu :

| Vue | sans relief | avec | processeur bridé 4×, sans | avec |
|---|---|---|---|---|
| Alpes, zoom 9 | 357 i/s | 164 | 83 | 28 |
| Alpes, zoom 11 | 357 i/s | 227 | 85 | 39 |
| Zoom 10, vue rasante (17 000 points) | 385 i/s | 100 | 85 | 18 |

## Limites

- Réglages du Parcours 3D sans équivalent ici : zoom de base et éloignement (le
  suivi de caméra s'en charge), éclairage selon l'heure.
- Trait, flashs, zones et valeurs suivent l'altitude du relief, mais se voient à
  travers les montagnes ; entre deux sommets de son tracé, un trait ou un contour va
  tout droit. Seuls les points sont masqués.

Un premier prototype, en page autonome (`/proto/globe`), groupait les jours en
séjours pour donner plus de temps aux voyages : voir le commit `397feec9`.
