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
- L'export passe toujours en image par image : chaque image attend ses tuiles.

- **Un geste se termine toujours** (`gesturing`). OpenLayers ne reconstruit pas
  ses points pendant un geste : un geste resté ouvert laisse toutes les
  trouvailles à l'écran pendant la lecture, sous un compteur juste.
- **Un écouteur `precompose` ne renvoie jamais `false`** : OpenLayers n'appelle
  plus les suivants, dont l'alignement du globe.

## Caméra

Le centre et le zoom viennent de la carte et du « Suivi de caméra », comme en 2D.
S'y ajoutent les réglages `globe3d` (préférence globale) : inclinaison,
orientation, douceur, ombrage du relief, étoiles et atmosphère.

- **Inclinaison** : pleine quand le diamètre de la Terre dépasse quatre fois la
  hauteur de la vue, nulle quand la Terre tient dans le cadre. Inclinée, une Terre
  entière descendrait hors du cadre.
- **« Suit le trajet »** : la carte tourne selon le déplacement de la vue, donc
  seulement si le suivi de caméra est actif. Le calcul avance en temps de la
  vidéo : l'aperçu et l'export tournent pareil. À la fin, retour au nord.
- **Regard libre** : un pivot à la main s'ajoute à la caméra réglée, reste pendant
  la lecture et la vidéo, et s'annule par « Réaligner » ou la boussole. Zoomer ne
  crée pas de regard (`onCameraUpdate`).
- **Ombrage du relief, pas de relief en volume** : les points d'OpenLayers n'ont
  pas d'altitude, ils seraient décalés sur des montagnes soulevées.

## Mesures (1ᵉʳ janvier 2027)

Base réelle, 19 644 points, RTX 5070 Ti, 1500 × 850 : aperçu à 60 images/s (95 %
des images en 16,8 ms). **Aucun PC à carte graphique intégrée n'a été mesuré.**

## Limites

- Étiquettes de valeurs des zones : pas dessinées en 3D.
- Réglages du Parcours 3D sans équivalent ici : zoom de base et éloignement (le
  suivi de caméra s'en charge), relief en volume, éclairage selon l'heure.
- Pas de préparation de la carte avant l'aperçu : il ralentit sur une zone vide.

Un premier prototype, en page autonome (`/proto/globe`), groupait les jours en
séjours pour donner plus de temps aux voyages : voir le commit `397feec9`.
