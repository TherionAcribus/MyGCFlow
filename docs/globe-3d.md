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

## Mesures (1ᵉʳ janvier 2027)

Base réelle, 19 644 points, RTX 5070 Ti, 1500 × 850 : aperçu à 60 images/s (95 %
des images en 16,8 ms). **Aucun PC à carte graphique intégrée n'a été mesuré.**

## Limites

- Étiquettes de valeurs des zones : pas dessinées en 3D.
- Inclinaison, relief, préréglages et réglages rapides du Parcours 3D : pas
  proposés. Le globe s'incline à la main (clic droit), et cette inclinaison n'est
  pas retenue.
- Pas de préparation de la carte avant l'aperçu : il ralentit sur une zone vide.

Un premier prototype, en page autonome (`/proto/globe`), groupait les jours en
séjours pour donner plus de temps aux voyages : voir le commit `397feec9`.
