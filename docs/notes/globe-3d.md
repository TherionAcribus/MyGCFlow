# Prototype : globe de toutes les trouvailles (MapLibre GL)

Page autonome `/proto/globe`, janvier 2027, ouverte par le sélecteur 2D / 3D de
la barre d'outils de « Mes Géocaches » (`globe3d_entry.js`). Question
posée : toutes les trouvailles (et non un parcours) sur un globe animé, est-ce
fluide, et est-ce lisible ? Rien n'est branché sur « Mes Géocaches » ; la page
lit `/api/stats/finds` et n'enregistre rien.

| Fichier | Rôle |
| --- | --- |
| `static/js/globe3d_story.mjs` | Scénario (pur) : scènes, temps d'écran, caméra. Tests : `tests/js/globe3d_story.test.mjs` |
| `static/js/globe3d_points.js` | Points, flashs et arcs : calque WebGL personnalisé |
| `static/js/globe3d_proto.js`, `templates/proto_globe.html` | Page, commandes, bandeau « Nouveau pays » |

## Choix

- **Scènes plutôt que calendrier.** Sur 16 ans en 90 s, une semaine de voyage
  durerait ~0,1 s. Les jours sont groupés en séjours ; le rayon de groupement
  s'élargit (300 km, 450 km…) jusqu'à ce que voyages et séjours minimaux
  tiennent dans 60 % de la durée. Une vidéo plus longue détaille donc plus de
  voyages.
- **Un tampon écrit une fois.** Chaque point porte son instant d'apparition ;
  une image ne change que l'horloge. Un saut coûte le prix d'une image.
- **Fond « Pays » sans réseau** (`static/geo/countries.json`) ; satellite
  Sentinel-2 2016 (CC BY) en option.
- « Locationless » écartées : leur position est fictive.

## Mesures

RTX 5070 Ti, 1920 × 1080, cadence débridée, données réelles (24 421 points),
temps par image en ms.

| Cas | médiane | 95 % | 99 % |
| --- | --- | --- | --- |
| Fond Pays | 1,9 | 3,3 | 4,4 |
| Points × 10 (244 210) | 1,9 | 3,3 | 4,9 |
| Satellite | 3,3 | 5,3 | 6,8 |
| Processeur ralenti 6 fois | 14,8 | 27,3 | 57,7 |

Une image isolée peut être longue au premier affichage (120 ms ; 550 ms avec
dix fois plus de points). Le ralentissement ne simule que le processeur :
**aucun PC à carte graphique intégrée n'a été mesuré**.

## Non fait

Export vidéo, filtres, thèmes, DNF et caches posées, musique, panneaux,
traductions. Un pays s'allume en entier, territoires lointains compris
(la Guyane avec la France).
