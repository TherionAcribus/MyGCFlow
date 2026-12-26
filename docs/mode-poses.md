# Page « Mes poses »

La page `/poses` anime la **vie des caches posées** par le joueur : leur
apparition, les trouvailles, favoris et DNF des autres joueurs, les
signalements, la maintenance, les désactivations et l'archivage. C'est la
troisième page de l'application, à côté de « Mes Géocaches » (`/`) et
« Évolution » (`/evolution`), atteinte par le sélecteur de l'en-tête
(`#linkPosesMode`).

Rien ne s'importe sur cette page : les données sont celles de la carte
« Mes logs » de la page principale (docs/logs-geocaching.md, lots D et E).
Le favori de collecte relit chaque cache posée en entier (tous les logs, tous
les auteurs, point favori par log, couverture `caches` complète).

## Règles de données (`poses_dataset.py`)

**Caches posées** : fiches `cache_ref` dont `owner_id` vaut le compte de la
collection (`log_collection.account_user_id`) ; à défaut d'identifiant, le
pseudo du compte (compté dans `meta.ownerMatchedByName`, affiché dans le
détail de la carte « Mes caches posées »). Le poseur est reconnu de même
parmi les auteurs de logs : à l'identifiant, sinon au pseudo (casse
ignorée) — sans ce repli, ses propres logs sur une fiche reconnue au nom
seraient comptés comme des événements « reçus ».

**Types d'événements** (`classify_log`, ordre = code servi au client) :

| Type | Logs |
|---|---|
| `publish` | Publish Listing (24) |
| `find` | Found it / Attended / Webcam (2, 10, 11) d'un **autre** joueur |
| `dnf` | Didn't find it (3) d'un autre joueur |
| `note` | Write note (4) d'un autre joueur |
| `owner_note` | note, trouvaille ou DNF du poseur sur sa propre cache (présence à son event…) — jamais « reçus » |
| `alert` | Needs Maintenance (45), Needs Archived (7) |
| `maintenance` | Owner Maintenance (46), Update Coordinates (47) |
| `disable` / `enable` | 22 / 23 |
| `unarchive` / `archive` | 12 / 5 et Retract (25) |
| `reviewer` | notes du relecteur (18, 68, 76) |
| `other` | le reste (Will Attend, Announcement, types inconnus) |

**Apparition** (choix de l'utilisateur, 2026-10-25) : publication (premier
log 24), sinon date de pose déclarée ; une trouvaille antérieure (bêta-test)
avance l'apparition. Sans publication, pose ni trouvaille : premier log ;
sans rien, la cache n'est pas datable (`meta.undatable`). Sur le compte réel
de l'utilisateur, 13 caches sur 41 apparaissent ainsi par une bêta-trouvaille
(série publiée le 2020-08-29, testée 5 à 8 jours avant).

**Logs antérieurs à l'apparition** (notes avant publication) : ramenés au jour
de l'apparition (`folded`). Ils comptent partout mais ne sont jamais dessinés
et n'agrandissent pas le flash de publication.

**Pseudo servi** (colonne `authors`) : celui du log le plus récent de
l'auteur, toutes caches confondues — à jour égal, celui du `log_id` le plus
grand. Un visiteur qui a changé de pseudo est affiché partout sous son nom
actuel ; la récence est comparée par `(jour, log_id)` car les caches sont
parcourues par date d'apparition, pas par log.

**États** : active → désactivée (22) → réactivée (23) ; archivée (5, 25) →
désarchivée (12). Dans une journée, ordre `log_id`, seul le dernier état
compte. Un état final qui contredit le statut de la fiche à l'export
(`cache_ref.status`) ajoute un changement **déduit** à la date de l'export
(`status_at`), sans flash (`meta.inferredStates`) — mais seulement si le
statut est attesté au moins aussi récemment que le dernier log d'état de la
cache : attesté avant (imports fusionnés dont l'un n'a pas relu le statut),
il est périmé et ce sont les logs qui font foi.

**Position** : fiche (correction manuelle comprise), sinon ligne du My Finds ;
sans position, la cache est en attente (`meta.pending`), jamais placée.
Limite connue : la position servie est la position **finale** — un log
« Update Coordinates » joue un flash de maintenance mais ne repositionne
pas le point (la position passée n'est pas collectée).
Quand **aucune** cache posée n'est plaçable (sans position ou sans date), la
charge utile est vide avec `meta.reason = "no-placed-caches"` — les compteurs
`ownedTotal` / `pending` / `undatable` restent servis, à la différence de
`"no-owned-caches"` (aucune cache possédée).
**Pays et région** manquants (le favori ne les collecte pas) : ceux du My
Finds, sinon empruntés à la trouvaille la plus proche à 10 km
(`lab_geojson.compute_borrowed_geo`, drapeau `geoBorrowed`).

**Date de fin** : horizon de connaissance des fiches
(`log_collection.caches_covered_at` — le `exported_at` le plus récent d'un
export qui déclare une couverture « caches », avancé à l'import par
`_advance_caches_horizon`, comme `dnf_covered_at` pour les DNF). Une
recollecte sans changement prolonge donc la chronologie : les fiches ont
été relues, leur état est attesté — ce que `status_at` ne peut pas dire
puisqu'il ne bouge qu'au changement de statut. Un GPX My Finds ne déclare
pas de couverture « caches » et ne prolonge rien. Jamais avant le dernier
événement connu.

## Affichage

Même moteur que le mode Évolution (« cycle de vie », `lifecycle_engine.mjs`) :
les caches sont ajoutées une fois à la couche de points et le shader décide de
leur visibilité ; plusieurs jours par image ; ni caméra, ni trajet, ni DNF.
Le module de la page (`poses_data.js`) enregistre son moteur ; les règles
pures vivent dans `poses_timeline.mjs` (tests `tests/js/poses_timeline.test.mjs`).

- **États** : attribut `pstate` (0 active, 1 désactivée, 2 archivée), réécrit
  seulement les jours où l'état d'une cache change (`setFeatureState`).
  Vectoriel : la couleur du thème vire au gris (désactivée gris franc,
  archivée gris clair à 55 % d'opacité) ; icônes : la rangée grisée de
  `geocaching-sprite*.png` (y = 152, 304 en @2x ; absente pour Lab et DNF →
  opacité seule) — `applyPosesColors` / `applyPosesOpacity` de
  `point_webgl_style.js`.
- **Archivées** (préférence `poses_archived_display`, onglet Données) :
  `grey` (défaut) — elles restent grisées ; `hide` — elles disparaissent comme
  en Évolution, et réapparaissent à un désarchivage (segments de présence,
  `visibleSegment`).
- **Filtres propres** (onglet Données, après Pays / Région) : « État actuel »,
  la colonne `status` de la charge utile (état à l'export : 0 active,
  1 archivée, 3 désactivée), et « Trouvailles reçues » (au moins une / jamais
  trouvée, comptées sur `ev` dans `findTotals` — les logs « folded » compris).
  Appliqués côté client par `filterPosesRows` après `filterRows` et
  persistés avec les autres filtres dans `filtersSelection:poses` du
  localStorage. La recherche par code ou nom et le menu **Préréglages**
  sont aussi disponibles ; les préréglages vivent dans
  `filterPresets:poses`, indépendamment des autres pages. Voir
  [Filtres](filtres.md) pour la sélection inclusive, la géographie et la
  restauration des valeurs encore présentes.
- **Flashs par événement** : un flash par cache et par lot de jours affichés,
  le type le plus marquant l'emporte — archive > désactivation > réactivation
  > publication > palier de trouvailles > signalement > maintenance >
  première trouvaille > favori > trouvaille > DNF > note > relecteur ; seuls
  les types dont le flash n'est pas « aucun » concourent. Le palier
  (`milestone`) est le log qui porte le cumul d'une cache à un multiple de son
  pas adaptatif (drapeau `evRound`, mêmes paliers que la barre de
  chronologie) ; il ne joue que si l'effet « Flash de palier » est coché
  (ci-dessous). « Première trouvaille » (`ftf`) est le premier
  log « find » reçu de la cache (drapeau `evFtf` de `buildPosesBase`) ; une
  première trouvaille ramenée au jour d'apparition (« folded ») ne flashe
  pas — la publication joue ce jour-là.
  Sa taille grandit avec le nombre de logs de la cache dans le lot :
  `min(1 + log2(n)/3, 2,5)`, quantifiée au 1/8 (`flashScale`). L'apparition
  joue le flash `publish` (« Comme le flash principal » par défaut). Quand les
  archivées disparaissent, une cache archivée ne flashe plus.
- **Ligne d'infos** (`poses_infos_template`, défaut
  `{date} · {actives} · {trouvailles}`) : `{actives}` (non archivées),
  `{posees}`, `{archivees}` et `{desactivees}` **à la date** (une cache
  désarchivée sort de `{archivees}` : `actives + archivees = posees`, à la
  différence du cumul d'Évolution), `{trouvailles}`, `{favoris}`, `{dnf}`,
  `{logs}` (cumul de toutes les entrées des journaux — notes du poseur et
  du relecteur comprises ; c'est aussi la pile « autres logs » de la barre
  de chronologie), `{trouveurs}` (joueurs distincts), `{total}`.
- **Barre de chronologie** : histogramme des trouvailles reçues par jour, les
  autres logs empilés dessus ; courbe du cumul des trouvailles reçues ;
  jalons « Nᵉ trouvaille reçue » (losange plein), première trouvaille reçue
  de chaque cache (rond bleu) et paliers ronds par cache « Nᵉ trouvaille :
  GCxxxx » (losange creux — pas adaptatif, comme les jalons globaux).
- **Popup** : type, taille, D/T, état au jour affiché, premier trouveur —
  tout est lu côté client dans la charge utile (`base`), sans fetch, pour que
  les comptes trouvailles / favoris / DNF s'arrêtent au jour affiché pendant
  l'animation (index par cache `cacheEvStart`/`cacheEvOrder`, pas de balayage
  de toute la colonne `ev`). Le libellé d'apparition suit `appearSource` :
  « Publiée le », « Posée le », « Trouvée avant sa publication le »,
  « Premier log le ». Le premier trouveur suit la préférence de
  confidentialité `poses_names_privacy` (initiales, « Un visiteur »,
  exclusions). Une ligne « Pays et région déduits des trouvailles voisines »
  apparaît quand la géographie est empruntée (`geoBorrowed`).

## Animation des points

Bloc du thème `points.poses_effects` (onglet Style › Points, carte
« Animation des caches posées ») : chaque effet est optionnel, pour une carte
aussi sobre ou animée que le joueur le veut. Source de vérité
`poses_effects.py`, copie `static/js/poses_effects.mjs` (test croisé via
`tests/fixtures/poses/poses_effects.json`). Sans effet sur les autres pages.

| Effet | Réglages | Rendu |
|---|---|---|
| Taille selon la popularité (`popularity`) | échelle `relative` (la plus trouvée de la sélection au maximum, surface ∝ trouvailles) ou `fixed` (paliers 1, 3, 10, 25, 50, 100, 250, 500, 1 000) ; taille maximale ×1,2 à ×4 | 33 niveaux ; transition de 500 ms (temps vidéo) au jour du changement |
| Lueur d'activité (`activity`) | couleur, demi-vie (jours), intensité | disque sous le point (couche `posesActivityLayer` de mapgl.js, même source) ; chaque trouvaille ajoute 1 à la chaleur, divisée par deux à chaque demi-vie ; une trouvaille seule = mi-intensité |
| Fraîcheur (`freshness`) | délai (jours), intensité | une cache active sans trouvaille (depuis son apparition si jamais trouvée) pâlit après le délai, pleinement au double : vers le gris-bleu `#90a4ae` (70 % au plus) et un peu d'opacité en vectoriel, opacité seule en icônes |
| Flash de palier (`milestone_flash`) | forme et couleur : onglet Flash, « Palier de trouvailles » | voir Flashs par événement |
| Pulsation des désactivées (`disabled_pulse`) | — | opacité qui ondule (1,6 s) pendant l'animation, jamais au repos |
| Style des archivées (`archived_style`) | `grey` / `ghost` | fantôme : centre transparent, contour à la couleur grisée en vectoriel ; icône très effacée (35 %) en icônes |

**Niveau d'animation** (`level`) : préréglages qui ne touchent que les cases —
Sobre (aucun effet, défaut : un thème antérieur garde son rendu), Équilibré
(taille, fraîcheur, palier), Riche (tous). Chaque effet garde ses réglages
d'un préréglage à l'autre ; une case touchée qui ne correspond à aucun
préréglage donne « Personnalisé ». Le niveau est recalculé à la validation,
jamais lu tel quel. Le style des archivées est hors préréglages.

**Mécanique** : aucun calcul par image. Le shader lit quatre attributs des
features — `lastFind`, `heatVal`, `popLevels` (niveau × 64 + niveau
précédent), `popDay` — réécrits par poses_data.js les jours où la cache reçoit
une trouvaille (`foundInRange`), au repos et au saut
(`posesEffectAttrs`, recherche dichotomique dans `base.findDay`), et les
variables evo* (jour fractionnaire `evoDay + evoIntraMs / evoMsPerDay`).
Décorateurs purs dans `static/js/poses_point_style.mjs`, appelés par
`buildPointStyle` ; un changement de style recrée la couche puis appelle le
crochet `styleChanged` du moteur. Tant qu'un effet évolue (lueur, pâleur,
croissance, pulsation), mapgl.js compte l'animation comme continue
(`setPointsGlowing`) : le compositing MediaRecorder n'écarte aucune image.

## Pseudos des visiteurs

Onglet Style › **Pseudos** (page Mes poses seulement, `menu_names.html`) : à
chaque log reçu, le pseudo du visiteur apparaît près de la cache, se déplace
puis s'efface — sur la carte et dans la vidéo. Désactivé par défaut.

**Portées** : l'apparence est un bloc du thème, `points.poses_names`
(`poses_names.py`, source de vérité ; copie `static/js/poses_names.mjs`,
test croisé via `tests/fixtures/poses/poses_names.json`). La
confidentialité est une préférence globale, `poses_names_privacy`
(`{mode: show|initials|hidden, exclude: [pseudos]}`) : changer de thème ne
remet jamais au jour un pseudo écarté.

| Groupe | Réglages |
|---|---|
| Quels logs | trouvailles / DNF / notes ; seulement les logs marquants (première trouvaille, palier rond, favori, visiteur fidèle dès `loyal_min` trouvailles sur toutes les caches) ; symboles ♛ ✦ ♥ ★ ✗ ✎ ; modèle `{pseudo}`, `{code}`, `{nom}`, `{n}` (rang sur la cache), `{visites}` (rang du visiteur) ; texte final borné à `NAME_TEXT_MAX` caractères (ellipse, appliquée avant le « +N » des lots fusionnés) |
| Densité | plafond d'étiquettes à l'écran (`max_visible`) ; plusieurs logs d'une cache dans un lot : une étiquette « Pseudo +2 » ou une par visiteur, décalées de `stagger_ms` ; anti-chevauchement ; logs marquants agrandis (`emphasis`) |
| Mouvement | les pseudos partent de la cache / arrivent dessus / restent sur place ; direction (haut, bas, gauche, droite, en étoile, au hasard) ; trajectoire droite, en arc, ondulante, en spirale ; allure ; distance ; durée de vie (voir ci-dessous) ; entrée (fondu, pop, zoom, lettre à lettre, chute) ; sortie (fondu, rétrécit, s'évapore, lettres éparpillées, clignote) ; balancement, inclinaison, décalage vertical, trait de rappel |
| Texte | police (6 familles), taille, gras / italique / majuscules, opacité ; couleur unique, par événement (`kind_colors`), par visiteur (teinte tirée du pseudo, stable) ou du type de cache ; contour, halo, fond (pastille, étiquette, bulle de dialogue) |

Les six familles citent d'abord une police servie en local
(`static/fonts/`, licences OFL) — Inter, Nunito, Oswald, Merriweather,
JetBrains Mono, Caveat : la vidéo a le même rendu sur toutes les machines,
les replis système ne servent qu'en cas d'échec de chargement. Les polices
sont préchargées à la création de la couche (`ensureNamesFonts`, mapgl.js)
et les métriques des étiquettes nées avant leur arrivée sont invalidées au
chargement.

**Styles prêts à l'emploi** (`PRESETS`) : Envol, Bulles, Éclatement,
Atterrissage, Machine à écrire, Arcade, Feuilles au vent, Tourbillon. Ils ne
touchent que le mouvement et le texte (`PRESET_KEYS`). Cartes cliquables :
celle que porte exactement le thème est enfoncée ; dès qu'un réglage s'en
écarte, aucune ne l'est et l'onglet rappelle le style le plus proche
(`posesNamesNearestPreset`, « Style personnalisé, d'après … »).
Chaque carte est une vignette dessinée par le vrai moteur
(`names_thumbs.mjs`, pur ; boucle dans `poses_names_ui.js`) : un pseudo
fictif (Alice, Bob, Chloé — jamais un vrai visiteur) près d'un point, image
figée au repos, animation en boucle au survol ou au focus clavier (rien
d'animé avec « réduire les animations » du système). Le trajet est réduit
d'un facteur `k` pour tenir dans la vignette, le texte garde ~11 px :
le moteur dessine à `ratio = k × dpr` avec un texte grossi de `1/k`. Les
réglages hors style (couleurs par événement, opacité) sont ceux du thème.
Relevé : `posesNamesThumbsSnapshot()`.

**Organisation de l'onglet** : l'essentiel reste visible (interrupteur,
style, aperçu, quels logs, taille, durée de vie, avertissement de densité) ;
le reste vit dans quatre sections repliées — Texte affiché, Densité,
Mouvement, Apparence — dont le résumé reprend les valeurs courantes
(`syncSummaries`). Les réglages sans objet sont masqués : trajet (direction,
trajectoire, allure, distance) quand les pseudos restent sur place,
décalage quand les logs d'une cache sont regroupés. La confidentialité
reste dépliée.

**Durée de vie** (`names_density.mjs`, pur) : fixe (`duration_ms`, temps
vidéo) ou **selon le rythme** (`duration_mode: rhythm`) — `duration_days`
jours d'animation, bornés par `duration_min_ms` / `duration_max_ms` pour
rester lisible (`effectiveNameDurationMs`). Défaut : fixe, un thème
antérieur garde son rendu. Le mode et les bornes ne font pas partie des
styles prêts à l'emploi ; en mode rythme, la durée d'un style est sans
effet. Appliquée à la naissance des étiquettes (`namesSpawnOptions`,
mapgl.js), sur le rythme en temps vidéo : en capture rapide, `timePerDay`
et la durée des étiquettes sont tous deux étirés du ralentissement.

**Avertissement de densité** : nombre d'étiquettes qui voudraient
s'afficher en même temps au moment le plus chargé, au rythme courant —
compte exact des étiquettes par jour avec les réglages courants
(`nameDayCounts`, poses_names_model.mjs, même filtre que la lecture ; une
par cache et par jour en mode regroupé), sur une fenêtre glissante de la
durée de vie (`peakConcurrentNames`). Au-delà du plafond, des boutons
proposent une correction avec la densité qu'elle donnerait
(`nameDensityReport`) : seulement les logs marquants ; raccourcir (la plus
longue durée qui tient, jamais sous 1 s — en mode rythme, moins de jours ou
un plancher plus bas) ; monter la limite (60 au plus). Recalculé à chaque
réglage, au changement de rythme (événement `mygcflow:timing-plan`, ui.js)
et au chargement des données (`mygcflow:poses-loaded`).

**Choix des logs** (`poses_names_model.mjs`, pur) : par lot de jours, les
logs non « folded » des familles cochées, sans les pseudos exclus ni les
caches archivées masquées ; priorité première trouvaille > palier > favori
> fidèle > trouvaille > DNF > note ; coupés au plafond. **Animation**
(`name_labels.mjs`, pur) : file des étiquettes, pose (trajet, entrée,
sortie) calculée à chaque image depuis l'horloge des points de mapgl.js —
temps vidéo en capture image par image, temps actif en MediaRecorder (durées
étirées par le ralentissement, `nameLabelsTimeScale`), figée en pause. Plein :
une étiquette plus marquante écourte (250 ms) la moins marquante encore
entière ; sinon elle est écartée. Placement : décalage vertical qui évite
les étiquettes visibles aux mêmes instants. Dessin dans le postrender d'une
couche dédiée (zIndex 1150, au-dessus des flashs) ; l'apparence est relue à
chaque image, d'où l'aperçu en direct.

**Aperçu** (bouton de l'onglet, carte au repos) : vagues de pseudos réels
(visiteurs seulement : `visitorNames`) sur quelques caches visibles, types
variés pour juger couleurs et symboles. Arrêté par un lancement de lecture.

Relevé pour les tests : `getNameLabelsDebugState()` (étiquettes actives et
leur pose, compteurs `spawned` / `dropped` / `evicted`, historique,
aperçu) ; `step()` du moteur renvoie aussi `names`.

## Thèmes

La page liste les thèmes du **mode principal** (choix de l'utilisateur :
styles très proches de « Mes Géocaches ») et retient son propre dernier thème
(`poses_last_profile_uid` ; à la première visite, celui de Mes Géocaches). Le
thème par défaut est partagé. Les flashs par événement sont un bloc du thème,
`flash.events.<type>` (forme, taille, couleur, contour), sans effet sur les
autres pages : une table unique, `event_flash.py` (types, libellés, défauts,
priorité), copiée dans `static/js/event_flash.mjs` — le test
`tests/js/event_flash.test.mjs` compare les deux via
`tests/fixtures/flash/event_flash_kinds.json`, écrit par
`tests/test_event_flash.py`. Interface : `menu_flash_events.html` (une ligne
par type, générée par boucle), liaison générique `initEventFlashControls`
(ui.js). La durée reste celle du flash principal.

## Stats et Images

**Stats** : liste propre `stats.poses_panels`. Chaque panneau compte une
**source** (`options.source`) : les **trouvailles reçues** par défaut
(`finds`), les **DNF reçus** (`dnf` — même valeur que la page principale,
autre sens : échecs des visiteurs, pas ceux du joueur) ou les **favoris
reçus** (`favorites` — trouvailles reçues portant un point favori ; la
« trouvaille » du poseur sur sa propre cache est une note du poseur, jamais
reçue). Chaque source est servie par `posesStatsFinds(source)` avec les
propriétés des trouvailles du mode principal (date du log en `date_find`,
attributs de la cache, plus `finder` et `favorite`) : le chemin de comptage
du mode principal s'applique tel quel (`findIndexes` de stats_panels.js).
`finder` suit la préférence de confidentialité `poses_names_privacy` — les
panneaux « par trouveur » se dessinent dans la vidéo : initiales, « Un
visiteur » et exclusions y sont respectés, avec un discriminant stable
« #n » (indice de l'auteur) sur les formes non uniques pour garder des
comptes exacts. Le trouveur est figé dans l'index mémoïsé : la révision de
celui-ci intègre une empreinte de la préférence, de sorte qu'un changement
de confidentialité reconstruit l'index et redessine les panneaux sans
rechargement (`refreshStatsPanels` à l'enregistrement).
Registre `POSES_METRICS_BY_KIND`, commun aux trois sources : grilles D/T,
mois × année, calendrier, année d'activité ; histogrammes et anneaux par
cache (`cache`, course « caches les plus trouvées »), par trouveur
(`finder`), année, mois, jour de semaine, âge de la cache à la trouvaille,
type, taille, D, T, pays, région ; courbe cumulée ; tuiles
`POSES_COUNTER_ITEMS` pour les trouvailles reçues (trouveurs, favoris,
caches trouvées, jours, record, série, trouvées le jour de publication,
catégories, points extrêmes), `POSES_ALT_COUNTER_ITEMS` pour les DNF reçus
et les favoris reçus — accumulateur seul, aucune tuile « au jour ». Tuiles
« poseur » en plus, lues dans la chronologie au jour affiché
(`posesCounterAtDay`/`posesCounterStats`), pas dans l'accumulateur :
« Part de favoris » (favoris / trouvailles), « Trouveurs fidèles » (au moins
3 trouvailles reçues, détail = trouveur le plus assidu), « Délai moyen avant
la première trouvaille », « Cache la plus délaissée » (la jamais trouvée la
plus anciennement apparue, sinon la dernière trouvaille la plus ancienne),
« Moyenne de trouvailles par cache » (trouvailles reçues / caches apparues),
« Caches jamais trouvées » (détail = leurs codes), « Délai moyen avant
maintenance » (signalement NM/NA → log de maintenance, moyenne des alertes
résolues), « Caches en attente de maintenance » (alerte sans maintenance,
détail = leurs codes), « Caches sauvées » (un DNF puis une trouvaille,
détail = leurs codes) et « Cache la plus favorisée » (détail = son code).
Configurations nommées de mode `poses`.

**Images** : liste propre `images.poses_items`. La planification « par
trouvailles » compte les trouvailles reçues (`findDayCounts` du moteur).

## Réglages

| Réglage | Portée | Stockage |
|---|---|---|
| Rythme (défaut : 1 min pour toute la période) | Globale | `poses_animation` |
| Ligne d'informations | Globale | `poses_infos_template` |
| Sort des archivées (`grey` / `hide`) | Globale | `poses_archived_display` |
| Dernier thème | Globale | `poses_last_profile_uid` |
| Panneaux Stats / images | Globale | `stats.poses_panels`, `images.poses_items` |
| Flashs par événement | Thème | `flash.events` |
| Animation des points (niveau, effets) | Thème | `points.poses_effects` |
| Pseudos des visiteurs (apparence) | Thème | `points.poses_names` |
| Pseudos : confidentialité, exclusions | Globale | `poses_names_privacy` |

## API

| Route | Rôle |
|---|---|
| `GET /poses` | page (`app.html`, `data-mode="poses"`) |
| `GET /api/poses/data` | données en colonnes (format de `/api/evolution/.../data` + `st`, `ev`, `authors`, `logKinds`, `meta`), ETag par collection, révision et contenu de `geocache` |
| `GET /api/poses/export.csv` | téléchargement CSV (`poses_dataset.export_csv`, lien « Exporter en CSV » de l'onglet Données) : **toutes** les caches posées de la collection, en attente et non datables comprises — pas la sélection filtrée. BOM UTF-8, séparateur « ; », une ligne par cache (ordre du code GC) ; colonnes : code, nom, type, taille, D/T, position, pays/région, apparition et sa source, statut, comptes (trouvailles, favoris, DNF, logs), première trouvaille et son auteur, dernier log ; les cellules texte (nom, pseudo…) sont neutralisées contre les cellules-formules — préfixées d'une apostrophe si elles commencent par =, +, -, @, une tabulation ou un retour chariot, même règle que `csv_cell.mjs`, portée côté serveur par `csv_formula.py` |

## Tests

- Python : `tests/test_poses_dataset.py` (une règle par test, sur la fixture
  `tests/fixtures/gc_logs/logs-poses.json`, API comprise),
  `tests/test_event_flash.py`, `tests/test_poses_effects.py`,
  `tests/test_poses_names.py`, cas `poses_*`
  de `test_global_preferences.py` et `flash.events` de
  `test_profile_validation.py`.
- Node : `tests/js/poses_timeline.test.mjs`, `tests/js/event_flash.test.mjs`,
  `tests/js/poses_effects.test.mjs`, `tests/js/poses_point_style.test.mjs`
  (les expressions de style y sont évaluées par un petit interprète),
  `tests/js/app_mode.test.mjs`, `tests/js/poses_names.test.mjs` (réglages,
  choix des logs, mouvement, file et dessin sur faux contexte).
- Playwright : `tests/e2e/poses.spec.mjs` (état vide, états au repos, mode
  masqué, flashs du moteur jour par jour, aperçu complet),
  `tests/e2e/poses-effects.spec.mjs` (niveau et cases, attributs, lueur,
  flash de palier, aperçu riche en vectoriel et en icônes),
  `tests/e2e/stats-poses.spec.mjs`, `tests/e2e/poses-names.spec.mjs`
  (onglet, lots de jours, confidentialité, aperçu et lecture). Les logs vivent hors de
  `/clear_database` : chaque spec appelle `POST /api/logs/clear` en entrée et
  en sortie. `getPosesDebugState()` expose états, segments, journal des
  flashs et compteurs.

## Mesures

Export réel (41 caches, 4 755 logs) : charge utile construite en 23 ms
(124 Ko).
