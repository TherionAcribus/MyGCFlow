# Fonds de carte

Onglet **Style › Cartes**. Le fond choisi et ses options font partie du
**thème** (`map` du profil, cf. [preferences-et-profils.md](preferences-et-profils.md)).
Cette fiche décrit les fonds de la carte 2D ; la page Parcours possède aussi
des fonds et réglages de relief propres à sa [vue 3D](survol-3d.md), avec
des surcharges artistiques enregistrées par parcours.
Code : `static/js/basemaps.js` (couches, bascule, tuiles), menu dans
`templates/menu_style.html`, contrôles dans `ui.js` (`syncMapOptionsUI`).

| Id (`tile_provider`) | Fond | Fournisseur | Couverture |
|---|---|---|---|
| `OSM` | OpenStreetMap standard | tile.openstreetmap.org | monde |
| `stamenToner` | Toner clair / sombre | Stadia Maps (Stamen) | monde |
| `watercolor` | Aquarelle | Stadia Maps (Stamen) | monde |
| `stamenTerrain` | Relief (Stamen Terrain) : relief ombré, végétation | Stadia Maps (Stamen) | monde |
| `stadiaOutdoors` | Randonnée (Stadia Outdoors) : sentiers, sommets, courbes | Stadia Maps | monde |
| `vectorMap` | Carte vectorielle des pays (couleurs du thème) | fichier local `static/json/world-countries-50m.topo.json` | monde |
| `planIGN` | Plan IGN v2 | IGN Géoplateforme (data.geopf.fr) | **France** (outre-mer compris) |

Ajouter un fond : son cas dans `createRasterBasemapSource()` (basemaps.js —
**endroit unique** où la source de tuiles d'un fond raster est définie,
partagée par les couches de la carte, le remplacement de source du Toner et
les vignettes de thèmes ; pour un style Stadia sans option, une entrée de
`STADIA_TOPO_LAYERS` suffit, la fabrique la couvre déjà), une couche dans
`addMaps()` + `registerBasemap(id, …)` (inutile pour les styles de
`STADIA_TOPO_LAYERS` : la boucle d'`addMaps()` pose leurs couches toute
seule), une carte `.changeMap` d'`id` identique dans `menu_style.html` — enfant DIRECT de `.map-card-gallery`, sans `row` ni classe `col-*` : la galerie est une grille adaptative pilotée par requêtes de conteneur, hors du système de colonnes Bootstrap (cf. AGENTS.md, lot 8C.6) —, l'id dans
`TILE_PROVIDERS` (`settings_manager.py`), l'hôte dans `TILE_HOST_PATTERNS` de
`tests/e2e/base-test.mjs`, et la vignette `static/images/<id>.webp` (600×200).
Pour un style Stadia retina-capable (cf. section suivante), l'option
`retina: true` fait partie de la recette : elle se pose **dans la fabrique**,
qui est la seule source de vérité — vignette et carte demandent ainsi la même
url @2x et partagent le cache.

## Tuiles retina @2x (Stadia)

Toner, Terrain et Outdoors sont servis en **tuiles retina @2x**
(`retina: true` sur les sources Stadia de basemaps.js) : OpenLayers pose alors
`tilePixelRatio: 2` et rend les tuiles 512 px à leur taille logique — nettes
sur les écrans HiDPI et surtout en capture vidéo, dont la carte est composée
jusqu'à 3× sa densité (cf. `getCaptureDpr` dans mapgl.js) ; sans elles, le
fond était agrandi et flou alors que points et traits restent nets. Le @2x
est inconditionnel (pas de sélection par ratio) : ~2-4× plus d'octets par
tuile, y compris sur écran 1× — coût assumé pour une app locale à volume
modeste. L'**aquarelle n'a pas de variante @2x** chez Stadia : elle reste en
tuiles 1×. Le verrou de ce comportement est `tests/js/stadia_retina.test.mjs`
(si OpenLayers change, il casse). OSM et l'IGN ne servent que des tuiles
256 px : rien à faire de ce côté ; la carte vectorielle est nette à tout
ratio par construction.

## Fonds topo hors de France (Stadia)

`stamenTerrain` et `stadiaOutdoors` sont les fonds topo **mondiaux** : styles
Stadia sans option propre, déclarés dans `STADIA_TOPO_LAYERS` (basemaps.js).
Stamen Terrain s'arrête au zoom 18 (le 19 est un agrandissement du 18, comme
l'aquarelle). Ils dépendent de la même tolérance Stadia que Toner et
l'aquarelle (cf. conditions en bas de page). Ils sont servis en tuiles retina
@2x comme Toner (cf. « Tuiles retina @2x » ci-dessus). Les calques de relief
IGN s'y superposent en France comme sur les autres fonds.

## Fonds IGN

Trois couches du service WMTS public de la Géoplateforme
(`https://data.geopf.fr/wmts`, grille `PM` = Web Mercator) :

| Couche | Identifiant WMTS | Style | Zooms | Rôle |
|---|---|---|---|---|
| Plan IGN | `GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2` | `normal` | 0–19 | fond `planIGN` |
| Estompage | `ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW` | `estompage_grayscale` | 0–15 | calque superposé |
| Courbes de niveau | `ELEVATION.CONTOUR.LINE` | `normal` | 6–18 | calque superposé |

Conditions (vérifiées le 2026-12-01) : gratuit, **sans clé**, WMTS « non soumis
à limite d'usage » (page *Limites d'usage des API* de cartes.gouv.fr), Licence
Ouverte Etalab 2.0, CORS ouvert (`Access-Control-Allow-Origin: *`). Le
SCAN 25 n'est **pas** sur ce service public (accès à clé) : non proposé.
Attribution « © IGN – Géoplateforme » sur chaque couche.

### Relief superposable

L'estompage et les courbes de niveau se posent sur **n'importe quel fond**
(OSM, aquarelle, Toner, vectorielle, Plan IGN), chacun avec sa case et son
curseur d'opacité. Ils sont au-dessus des fonds et sous les points, zones et
trajets (ordre d'ajout des couches). Réglages du thème :
`map.ign_overlays = { hillshade, hillshade_opacity, contours, contours_opacity }`
(`pkg.options.map.ignOverlays` côté page, en camelCase). Un thème antérieur,
sans la clé, a le relief coupé.

L'estompage IGN est une image grise opaque (blanc = plat éclairé) : posée
telle quelle, elle masquerait le fond. `hillshadeToAlpha` (basemaps.js) la
convertit à la volée en noir dont l'opacité suit l'ombre, ce qui assombrit
n'importe quel fond comme un mode « produit » — sans mode de fusion CSS, que
la vidéo (composition des canevas de la carte) ne reproduirait pas. Les
données d'estompage s'arrêtent en marches d'escalier le long des frontières :
une vue qui déborde sur un pays voisin y montre des blocs sans relief, c'est
la donnée IGN.

### Seulement quand toutes les caches affichées sont en France

Hors de France, le service renvoie des tuiles blanches (petits zooms) puis des
404. Les fonds IGN ne sont donc proposés que si **tous les points affichés**
sont couverts :

- page principale : la sélection affichée (filtres appliqués, locationless
  masquées exclues — `displayedPointLonLats`, bdd.js) ; un filtre sur la
  France suffit donc à rendre l'IGN disponible ;
- pages Évolution, Mes poses, Parcours : les caches ou étapes posées par
  `setLifecycleFeatures` (`lifecyclePointLonLats`, mapgl.js).

Le verdict est recalculé à chaque changement de données
(`refreshBasemapCoverage`, appelée par `buildPointsByDateIndex`,
`clearLocalData` et `setLifecycleFeatures`). Les points DNF et caches posées
de la page principale (couches annexes) ne comptent pas.

Couverture (module pur `static/js/basemap_coverage.mjs`, tests
`tests/js/basemap_coverage.test.mjs`) : les régions de
`static/geo/regions/FR.json` (DROM compris), plus Saint-Martin,
Saint-Barthélemy et Saint-Pierre-et-Miquelon (`IGN_EXTRA_TERRITORIES`, pays à
part dans `static/geo/countries.json`, que l'IGN couvre aussi). Un point est
couvert s'il est dans un contour ou à moins de 3 km (côtes simplifiées), ou à
moins de 30 km **hors de tout autre pays** : les îlots effacés par la
simplification (Ouessant est à 23 km du contour, Sein, Porquerolles, la
Désirade…) restent couverts, Jersey ou Genève non. `countries.json`
(~800 Ko) n'est chargé que si les régions seules ne suffisent pas.

Quand une cache affichée sort de la couverture :

- la carte **Plan IGN** est grisée (`aria-disabled`, classe `is-unavailable`) ;
  son clic affiche une explication au lieu de basculer ;
- les cases du relief sont désactivées (`<fieldset disabled>`) et une phrase
  visible donne le nombre de caches hors de France ;
- un thème qui demande le Plan IGN s'affiche sur **OSM**, et son relief est
  masqué — **sans réécrire le thème** : `options.map.default` garde `planIGN`,
  le fond affiché est `getActiveBasemapId()`. Dès que les données repassent en
  France, le Plan IGN revient seul. Un message prévient une fois par passage à
  l'état bloqué, seulement si le thème demandait de l'IGN.

### Tuiles hors couverture

Les tuiles IGN se chargent par `fetch` (`ignTileLoader`) et non par `<img>` :
seul `fetch` voit le statut HTTP. Un **404 donne une tuile vide** (canevas 1×1
transparent, tuile chargée), pas une erreur — sinon le moindre bord de carte
hors de France déclencherait le toast « Certaines tuiles n'ont pas pu être
chargées » et fausserait le compte d'erreurs de fin d'enregistrement. Toute
autre erreur (réseau, 5xx) reste comptée. Le fond `planIGN` a un fond blanc,
comme les tuiles blanches que le service renvoie aux petits zooms hors de
France.

### Annulation des tuiles abandonnées

Quand l'utilisateur navigue vite ou que la caméra vole, des tuiles sortent de
l'écran avant d'avoir fini de charger : le renderer OpenLayers les évince de
son cache, ce qui les **détruit** par `dispose()` (fait vérifié dans le bundle
vendoré, OL 10.6). `ignTileLoader` branche un `AbortController` sur ce signal
(`tile_dispose_abort.mjs`, module pur testé par
`tests/js/tile_dispose_abort.test.mjs`) : le `fetch`, le décodage et la
transformation d'une tuile évincée sont abandonnés au lieu de se poursuivre
pour rien. Une annulation n'est **pas** une erreur : la tuile est morte, rien
n'est compté — le comptage de `tile_retry.mjs` n'est pas faussé. Le patch
survit aux relances de `tile_retry.mjs` (qui ré-invoquent la tileLoadFunction
sur la même tuile) : posé une fois, il aborte toujours la tentative courante.

### Relevé

`getBasemapSnapshot()` : fond choisi (`chosen`) et affiché (`active`),
verdict IGN (`ign.state` = `unknown` / `covered` / `outside`, `outside` =
nombre de caches dehors), état des calques (`overlays.hillshade/contours` :
`enabled`, `visible`, `opacity`), compteur d'erreurs de tuiles
(`tileErrors`). Exemple : `tests/e2e/ign-basemap.spec.mjs`.

## Relance des tuiles en échec

Une tuile qui échoue (coupure réseau, 429 Stadia, 5xx) est relancée en place
par `tile_retry.mjs` (`watchTileErrors` de basemaps.js) : depuis OpenLayers
10, `tile.load()` sur une tuile en état ERROR recrée une image fraîche et
ré-invoke la `tileLoadFunction` — cela vaut aussi pour les tuiles IGN, dont
le `fetch` custom passe par le même état ERROR. Deux tentatives au plus, avec
backoff (~1,2 s puis ~5 s, jitter ±25 % pour éviter les salves quand la
connexion tombe et que des dizaines de tuiles échouent ensemble). L'erreur
n'est comptée — toast « Certaines tuiles n'ont pas pu être chargées » et
bilan de fin d'enregistrement — que quand les relances sont épuisées : une
tuile qui finit par charger ne compte rien.

## Préchauffage pendant les vols de caméra

Au départ d'un vol de caméra (suivi de caméra, enregistrement),
`prefetchBasemapTiles` (basemaps.js) connaît déjà la destination :
`basemap_prefetch.mjs` calcule les URLs des tuiles que le renderer demandera
à l'atterrissage et les demande par `fetch` dès le départ du vol — elles ont
ainsi la durée du trajet pour arriver, avec moins de zones grises dans la
vidéo. Le mécanisme réchauffe le **cache HTTP du navigateur**, pas le cache
de tuiles d'OpenLayers : depuis OL 10, `source.getTile()` crée une tuile
neuve à chaque appel, hors de tout cache partagé avec le rendu — la charger
ne préparerait rien. Le cache HTTP est en revanche commun au `fetch` de
réchauffage et aux requêtes des tuiles réelles (requêtes CORS anonymes dans
les deux cas). Les URLs déjà demandées ne sont pas relancées (déduplication
LRU persistante, 2000 entrées, 150 tuiles maximum par vol) ; tout échec est
absorbé en silence — c'est un pari, et le vrai chargement de la tuile à
l'écran compte ses propres erreurs. Seules des tuiles sur le point d'être
affichées sont demandées : ce n'est pas le « préchargement de tuiles non
regardées » visé par la politique d'usage d'OSM ci-dessous.

## Attribution dans les vidéos et exports

Les licences des fonds (OSM, Stadia, IGN) imposent une attribution visible
**y compris dans les vidéos exportées**. Or la vidéo et l'export PNG sont
composés en peignant les canevas de la carte les uns sur les autres — et
l'attribution OpenLayers est un élément DOM, qui n'y figure donc pas. Elle est
alors **peinte dans la frame** à la composition (`drawBasemapAttribution` de
basemaps.js, appelée aux trois points de composition de mapgl.js : export PNG,
frames MediaRecorder, capture image par image) : une ligne en **bas à droite**,
texte noir adouci sur halo blanc, même style que les crédits d'itinéraires de
la page Parcours. Contenu : attributions du fond de carte **actif** et des
calques de relief IGN **visibles** (estompage, courbes), aplaties en texte et
dédupliquées — Plan IGN et relief portent la même attribution IGN. La carte
vectorielle n'exige rien (Natural Earth, domaine public) : avec elle, aucune
ligne n'est peinte. Sur la page **Parcours**, les crédits d'itinéraires
occupent déjà le bas-droite du canevas de lecture : la ligne d'attribution y
est décalée d'une ligne vers le haut, en permanence, pour ne jamais se
superposer. Le calcul du texte et le dessin vivent dans le module pur
`static/js/basemap_attribution.mjs` (tests `tests/js/basemap_attribution.test.mjs`).
Note : le repli html2canvas de la capture image par image capture l'attribution
DOM par accident — les deux chemins produisent désormais une attribution.

## Conditions des autres fournisseurs

- **tile.openstreetmap.org** : politique d'usage de l'OSMF — attribution
  visible, cache selon les en-têtes, pas de téléchargement en masse ni
  d'usage hors ligne ; le préchargement de tuiles non regardées est
  explicitement visé. Blocage possible sans préavis.
- **Stadia Maps** (Toner, Watercolor, Terrain, Outdoors) : sans clé, l'app
  profite de la tolérance accordée aux pages servies depuis `localhost`/`127.0.0.1`
  (prévue pour le développement, limites non publiées, 429 au-delà). Palier
  gratuit réservé à l'usage non commercial ; l'usage en vidéo y est permis
  pour un projet non commercial.
  Une **clé API gratuite** (créée sur client.stadiamaps.com) peut être
  enregistrée dans l'onglet Style › Cartes, champ « Clé API Stadia Maps » :
  toutes les requêtes de tuiles Stadia la portent alors (`api_key=…` dans
  l'url, posé par `ol.source.StadiaMaps` — verrouillé par
  `tests/js/stadia_retina.test.mjs`) et les limites deviennent celles du
  palier gratuit du compte, publiées et prévisibles, au lieu de la tolérance
  localhost. C'est une **préférence globale** (`stadia_api_key` dans
  settings.json), jamais un réglage de thème : un thème exporté ne doit pas
  diffuser une clé personnelle. À la saisie, `applyStadiaApiKey()`
  (basemaps.js) recrée les sources des couches Stadia pour que les tuiles
  partent avec la clé à jour sans rechargement ; la fabrique
  `createRasterBasemapSource` relit la clé à chaque construction, vignettes
  de thèmes comprises.
