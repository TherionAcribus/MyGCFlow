# Vue 3D de la page Parcours (survol)

Sur la page `/parcours`, le sélecteur segmenté **2D | 3D** de la barre
d'outils (`#parcoursViewSwitchToolbar`, rattaché aux actions rapides juste
avant « Prévisualiser » — c'est lui qui porte la découvrabilité de la vue)
remplace la carte 2D par une carte en relief : la caméra, inclinée, suit le
géocacheur sur le terrain — de préférence sur photo aérienne. Sa commande
de proximité, la pilule posée en bas à gauche de la carte
(`#parcoursViewSwitch`, masquée pendant la lecture, jamais dans la vidéo),
est la seule accessible en plein écran — la barre d'outils y disparaît avec
le panneau. Pendant la lecture et l'enregistrement (pause comprise), le
sélecteur de la barre est désactivé mais reste visible à sa place — changer
de vue en cours de lecture n'est pas un geste prévu, et le masquer ferait
sauter la mise en page ; contrairement à la pilule il n'est jamais filmé.
Tout le reste est celui de la page : étapes, trajets, rythme, musique,
cartons, photos, fiches, panneaux, export.

En vue 3D, la pilule de la bascule ajoute un bouton **Réglages de la vue
3D** (icône de réglages) : fond/relief/ambiance, caméra, préparation de
l'aperçu ou export y ouvrent directement l'onglet où vit le réglage, puis
le signalent un instant. Aucun réglage n'est dupliqué. La pilule entière
sort de la carte pendant la lecture, mais **en pause, l'accès rapide
revient** — c'est là que la caméra se règle en situation — sans la
bascule 2D/3D, changer de vue en cours de lecture n'étant pas un geste
prévu ; en enregistrement, la pause n'existe pas et rien ne revient.

Plan, choix produit et découpage : `MyGCFlow_Plan_Survol_3D.md` (lots 0 à 7,
2026-12-19). Mesures, pièges et constats du prototype :
`docs/notes/survol-3d.md`.

## Ce qu'on voit

- **À l'ouverture de la vue** (clic sur la bascule, ou rétablissement
  automatique au chargement) : le chargement — script MapLibre, création
  de la carte, tuiles et relief — prend une à trois secondes. Dès le
  déclenchement, le segment 3D des deux commandes — sélecteur de la barre
  d'outils et pilule — montre un spinner à la place de l'icône montagne
  (`aria-busy`), et les bascules sont ignorées jusqu'à la fin de
  l'ouverture : elle se termine toujours. Si le chargement dépasse une demi-seconde, une pilule
  flottante « Chargement de la carte 3D… » paraît en bas au centre de la
  carte — non bloquante, sans voile, la carte reste manipulable — et reste
  jusqu'au premier rendu stable (tuiles et relief de la vue d'ensemble
  arrivés), au plus quinze secondes : une tuile indisponible ne la fige
  pas. Interface écran seulement : masquée en lecture et en plein écran,
  jamais dans la vidéo. À l'échec, tout rentre dans l'ordre avec le
  message d'erreur.
- **Au repos** : vue d'ensemble inclinée du parcours, trait prévu, étapes
  aux numéros et couleurs du thème (`points.parcours_style`). La souris
  oriente, incline et zoome la carte 3D librement.
- **En lecture** (Prévisualiser, barre de chronologie, « Lire depuis
  ici ») : la caméra suit la tête ; le trait parcouru, les étapes atteintes
  et l'éclairage selon l'heure de l'étape suivent la position de lecture.
  Photos, fiches, cartons, géocacheur (pictogramme ou point du thème) sont
  dessinés par-dessus, à la place de leur étape **projetée sur le relief**.
- **Export** (onglet Export) : toujours **image par image**, même si la
  capture rapide est choisie (un message le signale) — chaque image attend
  que la carte 3D ait toutes ses tuiles, la vidéo n'a jamais de zone vide.
  Elle attend aussi les altitudes du parcours et la sonde du relief en
  cours : altitude et inclinaison de la caméra ne sautent pas en cours
  de vidéo — un export lancé sitôt la vue ouverte attend donc un peu sa
  première image. Une tuile en erreur (panne passagère du réseau
  ou du service) est retentée — sans quoi elle figerait blanche dans
  toute la vidéo. Musique, chapitres des journées, résolution de
  sortie, écran « Vidéo prête » : ceux de la page. L'attribution peinte
  dans la vidéo est celle des fonds 3D (IGN ou Stadia, relief). La
  bascule 2D/3D est bloquée pendant un enregistrement — la composition
  des images dépend de la carte filmée. Si le fond de carte reste
  indisponible malgré les retentatives (panne durable du réseau ou du
  service), l'enregistrement est abandonné avec un message explicite
  plutôt que de filmer des zones vides — relancer l'export une fois la
  connexion revenue. Les zones sans imagerie (hors de la couverture du
  fond, fréquent hors de France) ne bloquent rien : le relais les sert
  transparentes, définitivement. L'ombrage du relief, lui, n'est pas
  structurel : une panne y est attendue quelques secondes à la première
  image, signalée d'un avertissement, puis la vidéo continue avec un
  ombrage partiel — la panne constatée n'est PAS réattendue à chaque
  image (sinon cinq secondes s'ajouteraient à chacune), mais les tuiles
  en erreur continuent d'être retentées en tâche de fond et le calque
  réapparaît si le service revient.
- **Vérification du survol 3D** (onglet Export, vue 3D active) : petit
  bilan affiché avant de lancer un export potentiellement long — fond de
  carte, relief, trajectoire et résolution, plus les avertissements
  informatifs (trajets estimés, altitudes inconnues). La synthèse distingue
  quatre états : erreurs pouvant faire échouer l'export (tuiles en erreur),
  vérification en cours (tuiles ou calculs encore en vol), export possible
  avec certaines limitations (trajectoire dégradée, résolution plafonnée,
  avertissements), aucun problème détecté. Il mesure l'état connu de la
  vue courante — tuiles manquantes ou en erreur, calculs en cours —, pas
  une analyse préventive de tout le parcours : l'export, lui, attendra
  chaque pose.

## Réglages

Les réglages se divisent en deux portées (ergonomie 3D, lot 4 — comme les
réglages de lecture) :

- les clés **artistiques** — fond de carte, relief, intensité, ombrage, ciel,
  éclairage, inclinaison, zoom, zoom automatique, orientation, globe — sont
  propres à chaque parcours : elles s'enregistrent dans les surcharges
  éparses `survol3d` du parcours ouvert, posées sur la préférence globale
  `survol3d` qui sert de défaut. Une clé revenue exactement au défaut est
  retirée des surcharges : le parcours suit à nouveau la préférence.
  Sans parcours ouvert, l'écriture va dans la préférence globale. Copie,
  export et import du parcours les portent ;
- les clés **techniques** — bascule 2D/3D, préparation de l'aperçu,
  ralentissement tant que des zones sont vides — restent des préférences
  globales, indépendantes du parcours.

Les réglages sont répartis selon leur famille et ne sont visibles qu'en vue
3D ; les réglages de carte et de caméra propres à la 2D sont alors masqués,
tandis que ceux de style encore non repris par la 3D restent visibles avec
une mention explicite. Le menu rapide de la pilule de bascule mène à chaque
famille sans avoir à chercher son emplacement.

| Emplacement | Réglage | Effet |
| --- | --- | --- |
| Style › Cartes, « Cartes de la vue 3D » | Fond de carte | Galerie de cartes à vignettes — même langage que la galerie 2D —, chacune composée à l'exécution de la tuile réelle du fond sur un carreau commun (massif du Mont-Blanc, zoom 11), directement comparables — la grille s'adapte à la largeur réelle du panneau (une à trois colonnes en panneau latéral selon sa largeur, davantage en bandeau large) pour que les vignettes restent côte à côte même quand le panneau est étroit ; « Automatique » compose ses deux fonds côte à côte. Une vignette dont la tuile d'échantillon ne charge pas (hors ligne, panne du service) replie sur un fond neutre portant l'icône du fond — chaque moitié d'« Automatique » indépendamment — et la carte reste sélectionnable : une tuile d'échantillon indisponible ne dit rien de la disponibilité du fond ; la nouvelle tentative se fait à la réouverture de la vue ou au rechargement, sans mécanisme dédié. Quand le réglage est « Automatique », une ligne discrète sous la galerie nomme le fond réellement utilisé pour le parcours — photos aériennes IGN ou Stadia Outdoors —, masquée dès qu'un fond explicite est choisi et quand le verdict n'a pas de sens (aucune étape comptée). Automatique (photos aériennes IGN si toutes les étapes de pays connu sont en France — le pays des étapes Lab est emprunté à la géocache la plus proche, comme en mode Normal —, Stadia Outdoors sinon ; réévalué au changement de parcours, même sans quitter la vue 3D), Photos aériennes (IGN), Plan IGN, Randonnée (Stadia Outdoors), Relief (Stamen Terrain), Sentinel-2 (millésime 2016, CC BY) |
| Style › Cartes, « Cartes de la vue 3D » | Relief, intensité, ombrage | Terrain Terrarium (AWS), servi par l'application avec un cache disque. Le neutre ×1 (relief naturel) est repéré d'une graduation discrète sur la piste du curseur — à 20 % de la course (échelle 0,5–3), masquée exactement à ×1 où elle passerait sur le pouce, sa disparition confirmant la position — et un bouton discret à côté de la valeur ramène la seule intensité à ×1, sans toucher les autres réglages (contrairement à « Valeurs d'usine ») ; désactivé mais visible quand la valeur est déjà ×1 ou le relief coupé, sa présence annonçant la possibilité. Relief coupé, le curseur d'intensité — sans aucun effet visible — est désactivé et une ligne discrète dit pourquoi (une commande désactivée ne reçoit pas le survol, aucune infobulle ne pourrait l'expliquer) ; l'ombrage, calque indépendant lisible même à plat, reste réglable |
| Style › Cartes, « Cartes de la vue 3D » | Ciel et brume, éclairage selon l'heure | Voile coloré à l'aube, au crépuscule et la nuit ; mené par la vraie hauteur du soleil quand la météo du parcours est activée ([parcours.md](parcours.md), « Météo ») |
| Style › Cartes, « Cartes de la vue 3D » | Globe | Projection en globe pour la vue d'ensemble d'un long voyage |
| Animation › Caméra, « Caméra 3D » | Style de survol | Recettes visuelles complètes, posées d'un clic — caméra ET ambiance (relief, ombrage, ciel, éclairage) : **Randonnée** (caméra proche du sentier, relief naturel ombré, mouvements réactifs pour les lacets), **Balade** (caméra basse proche du géocacheur, relief accentué et ombré, éclairage du soleil), **Cinéma** (l'équilibre — les réglages par défaut), **Panorama** (haut et large, nord en haut, relief ombré, lumière stable — le paysage plutôt que le chemin) et **Grands voyages** (cadrage plus large, relief naturel, rotations amorties et transitions longues pour les longues distances). Le fond de carte et le globe n'en font pas partie. Chaque recette porte une **vignette animée** — le survol réel capturé dans la vallée de Chamonix (photos IGN, relief réel), en boucle de trois secondes. Même cadrage, trois ambiances : les vignettes des trois recettes historiques montrent la **même trajectoire de caméra**, relevée aux mêmes jalons de la chronologie — seuls relief, ombrage et éclairage diffèrent, la vallée défile au même endroit d'une vignette à l'autre. Randonnée et Grands voyages, eux, sont capturés chacun avec SA recette complète — caméra comprise, puisque c'est précisément elle qui les définit : la vignette de Randonnée serre le sentier, celle des Grands voyages embrasse large. Sous réduction de mouvement (`prefers-reduced-motion`), l'image fixe remplace d'office l'animation, et un bouton discret à côté du libellé « Style de survol » permet de la suspendre ou de la reprendre à la main (choix de session, jamais enregistré). Un point de départ, pas un mode : tout réglage ajusté à la main qui s'en écarte donne un style « Personnalisé », état dérivé des valeurs et jamais enregistré |
| Animation › Caméra, « Caméra 3D » | Inclinaison, zoom de base | Inclinaison de la caméra (abaissée d'elle-même en vallée pour ne jamais passer sous le relief), zoom de base |
| Animation › Caméra, « Caméra 3D » | Éloigner la caméra sur les trajets rapides | Le zoom recule sur les trajets rapides : la vue glisse au plus d'environ un cinquième de largeur par seconde |
| Animation › Caméra, « Caméra 3D » | Orientation | « Suit le trajet, en douceur » ou « Nord en haut » |
| Animation › Caméra, « Caméra 3D » › Réglages avancés | Douceur de la caméra | Trois niveaux de lissage de la trajectoire : « Réactive » resserre les lissages et autorise des rotations plus vives pour suivre les lacets ; « Équilibrée » porte exactement le comportement historique (rotation bornée à 6°/s, tolérance de 40°) ; « Très douce » allonge les transitions et pivote moins pour les longues distances. La durée du survol n'est pas changée |
| Animation › Caméra, « Caméra 3D » | Valeurs d'usine | Remet les cinq réglages de la caméra aux défauts — que Cinéma porte exactement ; l'ambiance et les cartes (Style › Cartes) ne sont pas touchées |
| Style › Cartes, « Cartes de la vue 3D » | Valeurs d'usine | Remet l'ambiance aux défauts (relief activé, intensité ×1, ombrage désactivé, ciel et éclairage activés) ; la caméra, le fond de carte et le globe ne sont pas touchés |
| Animation › Caméra et Style › Cartes | Suivre les réglages globaux | Visible seulement quand le parcours ouvert porte au moins une personnalisation 3D : efface toutes ses surcharges (caméra, cartes, relief et ambiance), qui suit à nouveau les préférences globales — la préférence globale, elle, n'est jamais touchée. Une ligne discrète juste au-dessus de chaque instance du bouton — « Certains réglages 3D sont propres à ce parcours » — paraît et disparaît avec lui : la situation n'est plus à deviner de sa seule présence |
| Animation › Rythme, « Prévisualisation 3D » | Préparation avant l'aperçu | Avant un aperçu, la caméra est rejouée à vide pour charger les tuiles du parcours, en trois modes : « Démarrage rapide » ne prépare que les vingt premières secondes (la suite se charge en vol — le mouvement continu ne demande que la lisière de la vue, et le ralentissement couvre les trous), « Lecture fluide » couvre tout le parcours en poses espacées au délai resserré, « Complète » en poses denses — longue sur un grand voyage ou un fond lent. La fenêtre de préparation paraît dès la mesure du relief — l'attente des altitudes, longue au premier chargement d'un grand voyage, y est annoncée d'une barre indéterminée, et « Démarrer maintenant » n'y est pas encore possible tant que la trajectoire n'est pas calculable ; elle affiche ensuite les trois phases — analyse du parcours, calcul de la trajectoire, chargement des cartes — puis la progression en pourcentage avec une estimation du temps restant comptée à partir du seul chargement des cartes (la mesure initiale du relief ne la gonfle plus) ; si l'attente réseau se prolonge, une ligne « Le réseau semble lent, le chargement continue. » le dit plutôt que de laisser croire à un blocage. « Démarrer maintenant » l'écourte (la lecture démarre, les zones vides la ralentissent), « Annuler » renonce à la lecture, comme quitter la vue 3D — la caméra retrouve alors le cadrage qu'elle avait avant le lancement. N'est mémorisée faite qu'achevée sans délai dépassé : des positions parties sans leurs tuiles sont retentées à la lecture suivante |
| Animation › Rythme, « Prévisualisation 3D » | Ralentir tant que des zones sont vides | En aperçu seulement : la lecture freine (et la musique s'arrête) tant qu'une tuile manque, au plus 3 s d'affilée. Quand le freinage se prolonge au-delà d'une demi-seconde, une petite pilule « Chargement de la carte… » paraît en bas de la carte — l'utilisateur ne croit ni à un ordinateur lent ni à une animation défectueuse ; elle disparaît dès que la carte est de nouveau couverte, n'apparaît jamais pendant l'enregistrement et n'est jamais filmée |

Pendant la lecture (pause comprise), glisser la souris pivote le regard —
la caméra continue de suivre le trajet, mais tournée dans la direction
choisie ; un double-clic réaligne la vue sur le trajet, comme le bouton
« Réaligner » de la pilule **Caméra personnalisée** qui paraît en bas de
la carte dès que le regard est pivoté — et y reste au repos, puisque
l'écart survit à l'arrêt de l'aperçu. Le regard choisi est gardé d'une
lecture à l'autre tant que la vue 3D reste ouverte, et la vidéo l'honore :
l'enregistrement reproduit ce que l'aperçu montrait. L'onglet Export le
rappelle explicitement (« Caméra personnalisée — la vidéo utilisera le
regard pivoté dans la vue 3D ») avec le même bouton Réaligner. Pendant
l'enregistrement, en revanche, TOUTE modification du regard est
verrouillée — glisser, double-clic comme boutons : un réalignement en
cours de capture ferait revenir la caméra brutalement dans l'axe du
parcours au milieu du film. L'écart filmé est donc exactement celui pris
en aperçu ; le rappel de l'onglet Export se retire pendant la capture
(son bouton serait inopérant) et revient à la fin.

**Régler la caméra en situation.** L'aperçu mis en pause sur une étape —
barre de chronologie, ou saut depuis le repos — montre exactement l'image
de la vidéo à cet instant : chaque réglage de la caméra (préréglage,
inclinaison, zoom, orientation) s'y voit aussitôt, et le regard peut y
être pivoté par glisser pour vérifier ce qui entre dans le champ. C'est
l'essai de survol interactif : pas de mode « test » séparé.

La vue 3D elle-même (`survol3d.enabled`) est retenue d'une session à
l'autre.

**Style du parcours en 3D, aujourd'hui.** Les étapes y suivent l'apparence
choisie : pastilles numérotées, ou pictogrammes du type de cache quand le
parcours est rendu aux « Icônes des caches » — la case du sprite du thème
(jeu et taille d'icône compris), découpée une fois et cuite en image de
calque, avec le numéro en petite pastille en haut à droite comme la 2D ;
le jeu « smiley » ramène tout à la trouvaille, les lieux et les bases
restent des pastilles. En « Points vectoriels », chaque cache est la forme
du thème (cercle ou triangle, taille, remplissage et contour — fixes ou aux
couleurs GC du type, `themeVectorLook` de survol3d_route.mjs, mêmes règles
que `buildPointStyle`), cuite en image avec le numéro en petite pastille à
côté, comme la 2D ; lieux et bases restent des pastilles. Les numéros, la taille, les couleurs par nature ou
par journée et la pastille creuse des DNF sont repris. Le trait parcouru
suit le thème
(couleurs, épaisseur — × 1,5, soit 4,5 px pour le défaut 3 —, opacité) et la
ligne du plan est reprise : aucune, pleine ou en pointillés, épaisseur et
transparence de la 2D, partie à venir aux couleurs du trait (par journée ou
mode quand la ligne est pleine — en pointillés, MapLibre ignore les dégradés
et la ligne garde la couleur unique du trait).

**Lecture.** Comme en 2D, les étapes futures sont invisibles et paraissent
quand la tête les atteint (l'aperçu de la suite les garde visibles en fondu),
les étapes passées s'atténuent selon le réglage « Étapes passées » et l'étape
en cours porte un anneau à la couleur de sa pastille (sans la pulsation de la
2D pour l'instant). Les trajets estimés — segments en ligne droite, sans
chemin réel — sont peints en pointillés différenciés sur le trait parcouru
quand le réglage est actif : le trait plein s'y évide et le pointillé est
rendu par une géométrie propre découpée à la progression, MapLibre ignorant
les dégradés sur les lignes en pointillés. Au repos, rien de tout cela : le
parcours est montré en entier. Les flashs de découverte (Style › Flash) y
sont dessinés en canvas dans la couche de lecture — la couche WebGL qui les
joue en 2D est masquée —, à la position projetée de chaque étape dans la
fenêtre de durée du réglage, figés en pause comme l'avancée. Les six formes
simples sont reprises à la paramétrie près (cercle, étoile, scintillement,
carré, triangle, losange) ; les modes élaborés (impulsion, implosion, écho,
cible, feux d'artifice) sont ramenés au cercle pour l'instant.

**Aperçu des fiches.** Au repos, l'onglet Style › Fiches montre son aperçu
projeté sur la carte 3D comme en 2D — fiches voisines et cartouche épinglé
suivent les mouvements de la caméra. La couche du plan, gardée visible pour
lui, n'y dessine plus aucune géographie (étapes, trajets et piles sont ceux
de la carte 3D) ; en lecture, les fiches étaient déjà projetées avec les
autres habillages.

La mise en avant des PF et DNF y est reprise dans sa partie statique :
symbole sur rond blanc en haut à gauche, halo en lueur ou anneau net,
agrandissement de la pastille — cuits dans l'image de l'étape, au repos
comme en lecture. Les effets animés à l'arrivée de la tête (envol de
symboles, étincelles, onde, pulsation, tremblement) restent propres à la 2D,
comme les couleurs par type de cache.
Les onglets Style › Points et Style › Trajet le signalent en vue 3D, sans
désactiver ces réglages : ils continuent de régler la vue 2D et sa vidéo.
Au-delà des notes de bloc, chaque commande concernée porte le temps de la
vue un marqueur « 2D » à même son libellé (effet à l'arrivée des mises
en avant) — l'option « Par type de cache », qui ne
peut pas être marquée dans une liste déroulante, porte la mention dans son
texte.

## Fonds de carte et réseau

- Les tuiles IGN et le relief passent par l'application
  (`/survol3d/tiles/ign/…`, `/survol3d/terrain/…`) et sont gardés sur
  disque : un parcours déjà vu se rejoue hors ligne.
- Stadia : clé facultative de l'application (`stadia_api_key`) ; sans clé,
  le débit est bridé par Stadia (préparation plus lente).
- MapLibre GL (~1 Mo, BSD-3) n'est chargé qu'à la première bascule.

## Limites connues

- Les étapes empilées ne forment pas de piles en 3D (perspective) : chaque
  fiche reste à son étape.
- Performances mesurées sur une carte graphique récente (RTX 5070 Ti) ; un
  PC à carte graphique intégrée reste à éprouver.
- Sans WebGL (carte graphique ancienne, bureau à distance) ou si MapLibre ne
  se charge pas, la vue 3D ne démarre pas : un message l'annonce, la page
  reste en 2D et la préférence retombe pour ne pas retenter à chaque visite.

## Pour les développeurs

- `static/js/parcours_3d.js` : bascule, couches OpenLayers mises de côté et
  restituées, crochets du moteur de la page (caméra, `playbackRate`,
  `beforePlay`, `captureReady`, `forcesImageCapture`, `attributionText`),
  réglages, blocs contextuels 2D/3D et accès rapide posé sur la carte,
  relevé `getParcoursSnapshot().view3d`.
- Galerie des fonds (lot 8C.3) : le repli d'une vignette en erreur est posé
  par `composeBasemapThumbs`/`showThumbFallback` — l'<img> en `error` est
  remplacée par un span neutre à l'icône du fond, dans la même case
  (moitiés comprises pour « auto ») ; les icônes vivent dans
  `survol3d_thumbs.mjs` (`thumbParts`, pur — tests unitaires) et le
  sous-ensemble Tabler est régénéré pour `ti-trekking`/`ti-satellite`. La
  recomposition à chaque entrée dans la vue est la nouvelle tentative
  naturelle, indolore grâce au cache navigateur. L'indication du fond
  utilisé en réglage « Automatique » (`#p3dBasemapAutoInfo`,
  `syncBasemapAutoInfo`) lit `resolvedBasemap()` — jamais de logique
  géographique dupliquée — et n'est visible que si le verdict a du sens
  (`countedVerdictStops` de `survol3d_route.mjs`, partagé avec
  `allStopsInFrance`) ; elle est synchronisée depuis `syncBasemapGallery`
  (réglages) et `applyData` (étapes). Limite connue : une clé Stadia
  invalide n'est PAS détectable — Stadia sert alors un PNG d'erreur valide
  (QR code) en 512×512, que le navigateur charge sans `error` malgré le
  statut 401, aux mêmes dimensions qu'une tuile @2x : ni `onerror` ni la
  taille ne la distinguent, la vignette montre l'image de Stadia.
- Retour visuel de l'ouverture (lot 8C.2) : l'état `opening` est vrai du
  déclenchement à la fin d'`enter()`, succès ou échec (relevé `entering` du
  snapshot) — `syncButton` le reflète en spinner et `aria-busy` sur les deux
  commandes. L'indication flottante `#parcours3dLoading` est programmée à
  500 ms (annulée avant d'apparaître sur machine rapide), puis refermée à
  la première résolution de `survolMap.whenIdle(15 s)` après `active` —
  la séquence `openingSeq` la lie à son ouverture : sortie de la vue,
  échec ou réouverture invalident l'attente en cours. Les bascules pendant
  l'ouverture sont ignorées dans `requestView` : quitter en pleine
  construction laisserait une carte à moitié posée.
- La couche OpenLayers du plan reste visible en vue 3D (elle porte l'aperçu
  des fiches) pendant que sa fonction de style y neutralise ses géographies :
  OpenLayers sertirait son rendu en cache sans invalidation (étapes 2D en
  doublon à l'entrée, plan vide au retour) — `parcours_data.js` invalide la
  couche à chaque annonce `mygcflow:parcours-view`.
- Bulle au clic sur une étape : même bulle qu'en 2D (heure épinglée, photos,
  actions) par hit-test sur les positions projetées (`stopAt`, tolérance
  6 px), ancrée à la position projetée de l'étape et re-suivie à chaque
  frame pendant que la caméra bouge ; fermée au clic vide comme à la sortie
  de la vue. « Déplacer » n'y a pas de sens (édition 2D) : l'action sort de
  la vue 3D puis délègue à la 2D.
- Regard libre : écart `{ bearing, pitch }` mémorisé (`look`), appliqué
  par-dessus la pose guidée dans `frame`, capture comprise — la vidéo
  reproduit l'écart pris en aperçu ; pendant l'enregistrement, le geste
  est bloqué ET `realignLook` est verrouillée (`deps.isRecording`) —
  double-clic et boutons de réalignement compris, la caméra ne peut pas
  sauter en pleine vidéo. Le glisser est capté en pointer
  events sur le canevas, les gestes natifs coupés pendant la lecture
  (`syncLookInteractions`, `data-playback-state` de `#controlBar`). En
  pause plus aucune image n'est pilotée : la pose est reposée au geste
  (`reposeLast`) dès qu'aucune frame n'est arrivée depuis 100 ms.
  L'inclinaison de la pose réelle est plafonnée à l'instant par le relief
  rendu (`posePitchCeiling`, altitude lue par `queryTerrainElevation`,
  relevé `lookGuard` du snapshot) : pivoter le regard déplace la caméra
  vers un relief que le plafond de la trajectoire n'a jamais sondé —
  sans cette retenue, elle pouvait rentrer dans une montagne.
- `static/js/survol3d_map.js` (carte MapLibre), `survol3d_camera.mjs`
  (caméra pure), `survol3d_route.mjs` (chronologie → source de la caméra,
  trait, altitudes, pastilles), `survol3d_presets.mjs` (préréglages de la
  caméra, état « Personnalisé » dérivé), `parcours_scene.mjs`
  (reconstruction partagée avec la page).
- Qualité adaptative de l'aperçu (`survol3d_quality.mjs`) : la densité de
  rendu (pixelRatio) suit la puissance réelle de la machine, mesurée sur
  la lecture elle-même — positions pilotées par le temps, les images
  manquées ne se rattrapent pas, et la densité est le levier dominant du
  coût GPU (le travail croît avec son carré). Fenêtres de 2 s, médiane
  des cadences plausibles (4-250 ms, 4 échantillons minimum — une pause
  ne produit pas assez de frames pour décider, une machine très lente
  reste mesurable) ; descente par crans de ×0,7 sous 24 i/s, plancher
  absolu 0,4, refroidissement 4 s ; remontée ÷0,7 au-delà de 48 i/s,
  deux fenêtres confortables d'affilée exigées, plafond à la densité de
  l'écran — une machine juste ne doit pas osciller. Mémoire de session
  seule (arrêts et réouvertures ne repartent pas en saccades), rien de
  persisté : c'est la machine qui décide, une valeur enregistrée pourrait
  rester fausse. Jamais en enregistrement (la capture impose sa densité)
  ; `rest()` restaure la densité adaptée, pas celle de l'écran. Relevé
  `quality` du snapshot. Test e2e au ralentissement processeur CDP réel
  — le chromium headless rend en logiciel, y est naturellement lent :
  indépendant de la vitesse de l'environnement.
- Demandes d'altitude : cache au point près, au niveau du module (survit
  aux sorties de la vue), en mailles d'environ 11 m — plus fines que le
  pixel Terrarium de ~30 m servi au zoom 12, aucune altitude n'y est
  perdue. Deux réductions : les points d'une même fournée tombant dans la
  même maille ne partent qu'une fois (les éventails des poses voisines se
  superposent presque totalement — ~95 % de redondance intra-sonde en
  mouvement continu), et toute re-sonde aux mêmes points (réouverture de
  la vue, reconstruction, exagération) ne repose plus aucune demande. Une
  altitude inconnue n'est jamais gardée : sa tuile peut arriver plus tard.
  Les demandes en vol sont elles-mêmes partagées par maille : une sonde
  abandonnée en pleine requête (sortie de la vue, reconstruction) ne
  double pas la suivante — chaque maille ne part qu'une fois, les
  concurrentes attendent la même promesse. Relevé `terrainCamera.probed` :
  la sonde est réellement faite — sans lui, `current` est transitoirement
  vrai pour la sonde « vide » d'avant l'arrivée des altitudes.
- Trajectoire de la caméra calculée une fois par couple (chronologie,
  réglages de géométrie) : sa construction coûte des dizaines de
  millisecondes sur une vidéo de quelques minutes (échantillonnage à 30 Hz,
  lissages gaussiens dont le rayon croît avec la durée) et elle était
  refaite trois à quatre fois par reconstruction — caméra de lecture, sonde
  du relief, caméra reposée à l'arrivée du plafond, préparation. La
  géométrie est mémoïsée dans `buildCameraTrack` (WeakMap indexée sur la
  source, traitée comme immutable partout ; signature des réglages de
  géométrie). Inclinaison, plafond du relief et exagération n'en font pas
  partie : surcouche appliquée à chaque appel — un curseur d'inclinaison ne
  recalcule plus rien du tout.
- Préparation de la carte (`survol3d_prepare.mjs`, pur — modes et décisions
  aux tests unitaires) : trois modes, choix persisté — quick (les vingt
  premières secondes de poses, denses), smooth (tout le parcours, poses
  espacées à 0,75 de largeur de vue, délai par pose de 4 s), full (poses
  denses à 0,3, délai de 10 s — le comportement historique). Les booléens
  historiques sont honorés à la relecture : coché = full, décoché = quick.
  La clé de mémorisation inclut le mode et la taille CSS du canvas — pas
  le bitmap, qui suit la densité de la qualité adaptative et la ferait
  repartir à chaque cran. Mémorisée faite seulement si achevée sans délai
  dépassé (`preparationMemorable`) — avant, des positions parties au bout
  du délai sans leurs tuiles n'étaient jamais retentées (constat 3.6).
  Relevé : `preparation` (poses, couverture temporelle `coverT`, délais,
  écart/annulation) et `prepareRuns` — une mémorisation effective ne
  ré-exécute pas.
- Antiméridien : la chronologie est déroulée à l'entrée de la vue
  (`unwrapAntimeridian`, longitudes rendues continues en ordre de lecture,
  stops puis chemins des trajets — une traversée du méridien 180 vers
  l'est avance de +2° au lieu de sauter de −358°). Tout ce qui suit —
  interpolation de la tête, trait, caméra, vue d'ensemble — vit dans ces
  longitudes continues, que MapLibre affiche sans correction (lon 180,1
  est le même point que −179,9, dans la copie du monde adjacente : trait
  et marqueurs y restent voisins). Sans ce déroulé, la tête interpolée
  franchissait le méridien en passant par la longitude 0 et la caméra
  faisait le tour du monde. Seule exception : la requête d'altitudes,
  re-normalisée à ±180 avant l'envoi (`fetchElevations`) — le serveur
  valide la plage, et l'altitude au sol ne dépend pas de la copie du
  monde. Le déroulé touche la seule vue 3D : la chronologie partagée de
  la page garde ses longitudes brutes.
- Réglages temporisés contre les rafales des curseurs : enregistrement
  regroupé à 500 ms (`makeDebouncedSettingsSaver`, vidé à la fermeture de
  la page), reconstruction de la caméra et sa sonde du relief à 200 ms —
  un test qui règle un curseur doit scruter (`expect.poll`) la caméra
  comme les préférences enregistrées.
- Altitudes d'un long voyage : le serveur refuse une requête couvrant
  plus de 400 tuiles de relief (`too-many-tiles`) — le client recoupe le
  lot en moitiés contiguës jusqu'à acceptance (`fetchElevationChunk`),
  plutôt que de perdre toutes les altitudes.
- `captureReady` attend les altitudes du trait (`elevationsPending`,
  suivie dans `refreshData`) AVANT la sonde du relief, elle-même attendue
  (`terrainPending`, bouclée tant qu'une reconstruction la relance) AVANT
  les tuiles. Les altitudes ne sont pas un raffinement : la trajectoire
  échantillonne l'altitude du sol sous la tête — 0 partout sans elles,
  la caméra filmerait au niveau de la mer — et la sonde ne peut même pas
  avoir commencé tant qu'elles ne sont pas là, attendre `terrainPending`
  n'y suffisait donc pas (première image acceptée sans elles, puis tout
  sautait à leur arrivée en cours de vidéo — constat 2026-12-20). La
  promesse résout aussi sur échec : le mode dégradé filme plutôt que de
  ne rien produire. `beforePlay` attend de même (préparation) — une lecture
  lancée sitôt la vue ouverte attend que la caméra soit la bonne. La
  fin de la sonde repose la caméra (`reposeLast`), et les tuiles de la
  pose définitive sont alors demandées. Si la pose a été reposée pendant
  l'attente (`reposeCount`), OpenLayers est redessiné en synchrone —
  sinon les calques 2D de la vidéo garderaient la projection d'avant.
- Barrière tuiles de la capture (`captureTilesReady` de parcours_3d.js) :
  au repos ET aucune tuile requise réellement vide, les tuiles en erreur
  non couvertes comptant pour vides (`uncoveredTiles` avec
  `includeErrored` — sans l'option elles sont ignorées, comportement de
  l'aperçu). Les tuiles en erreur sont retentées dans la boucle, au plus
  une fois par tuile et par 20 s : MapLibre ne les retente jamais de
  lui-même, et sa retentative fait passer la tuile à `expired` — état
  que `hasData()` compte « avec données », crash du renderer sur une
  texture inexistante. Rustine dans `refreshTiles` de `survol3d_map.js`
  (`hasData` patché). Budget de 45 s par image
  (`CAPTURE_TILE_BUDGET_MS`, réduit en e2e par
  `window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS`) : au-delà, `captureReady`
  rejette — `captureElementWithRetry` retente l'image entière deux fois,
  puis `abortRecordingOnError` arrête l'enregistrement avec la cause.
  Le relais distingue absence (404 du service : tuile transparente 200,
  revalidée au rythme du cache négatif mémoire de 6 h — chargée, jamais
  vide) et échec passager (503, jamais caché) ; couche ou grille
  invalide reste un vrai 404. L'ombrage n'est pas structurel : sa panne
  est attendue au plus ~5 s à la première image (`hillshadeUnavailable`
  mémorise alors l'indisponibilité — les images suivantes partent sans
  attendre, les retentatives continuant en tâche de fond ; le drapeau
  retombe quand les tuiles reviennent ou que l'ombrage est coupé).
  `whenIdle` court-circuite quand
  `map.loaded()` est vrai — lu après deux frames, car `idle` est une
  transition qui ne se redéclenche pas sur une carte figée (l'attente
  partait au timeout plein à chaque appel).
- Caches de tuiles bornés (`tilecache.py`) : les tuiles IGN
  (`survol3d_tiles/`, 500 Mo) comme celles d'altitude (`elevation_tiles/`,
  200 Mo — aussi les profils 2D) évincent leurs fichiers les plus
  anciens quand la capacité est dépassée (jusqu'à 80 %, sans battement) ;
  une tuile évincée est simplement retéléchargée. Balayage en tâche de
  fond, au plus toutes les 10 min par cache, déclenché par les écritures.
  Bornes : `MYGCFLOW_IGN_CACHE_MAX_MB`, `MYGCFLOW_ELEVATION_CACHE_MAX_MB`.
- Tests : `tests/js/survol3d_*.test.mjs`, `tests/test_survol3d.py`,
  `tests/e2e/parcours-3d.spec.mjs` ; pièges e2e dans `AGENTS.md`.
