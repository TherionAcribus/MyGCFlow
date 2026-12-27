# Page Statistiques

Page de l'application (`/stats`), à côté de « Mes Géocaches »,
« Évolution », « Mes poses » et « Parcours » : des tableaux de bord de graphiques, sans
carte. Plan, décisions et lots : `MyGCFlow_Plan_Statistiques.md` (section 0
= état d'avancement).

À ne pas confondre avec les **panneaux Stats** (`docs/panneaux-stats.md`),
incrustés sur la carte et dans la vidéo.

## État

- Lot 0 (2026-11-08) : page servie, lien dans l'en-tête des quatre pages,
  ECharts vendoré, format d'un graphique (`chart_spec.mjs`) figé en v1.
- Lot 1 (2026-11-08) : trouvailles de « Mes Géocaches », moteur de calcul,
  barres / courbe / aire / anneau / chiffre clé, un tableau de bord
  enregistré, période globale, galerie de 15 questions, éditeur en phrase,
  export PNG.
- Lot 2 (2026-11-08) : comparer — périodes relatives (en cours,
  précédente, celle du tableau de bord), plusieurs périodes par graphique,
  superposées / côte à côte / en écart, alignement, « à date »,
  pourcentage ou par jour, case en cours repérée, 7 questions de
  comparaison, galerie par sections.
- Lot 3 (2026-11-08) : filtres du tableau de bord et propres à un
  graphique, 2ᵉ dimension (« découpé par ») et empilement, grille (D/T ou
  deux dimensions), calendrier de l'année, radar, palettes.
- Lot 4 (2026-11-08) : toutes les sources — DNF, caches posées, Mes poses
  (trouvailles, DNF, favoris reçus), jeux Évolution — en deux familles
  étanches ; plusieurs tableaux de bord (changer, créer, supprimer) ; un
  graphique sur plusieurs sources ; mesure « caches actives ».
- Lot 5 (2026-11-08) : organisation — déplacer (glisser par la poignée),
  redimensionner (coin : largeur S→XL, hauteur normale / grande), export
  SVG, export / import d'un tableau de bord en fichier, duplication,
  impression.
- Lot 6 (2026-11-08) : retour à la carte — clic sur une valeur → carte
  filtrée, « Envoyer en panneau vidéo », vidéo animée d'un graphique.
- Fiche d'une cache (2026-12-13) : identité par code GC, tableau « Une de
  mes caches » et son sélecteur, ouverture depuis un graphique par cache
  ou la bulle d'une cache (`?cache=`) (§ Sources › « Fiche d'une cache »).
- Mes poses enrichi (2026-12-13) : source « Tous les logs de mes caches »
  et type de log, durée de vie / statut / zones des caches posées, statut,
  année de pose et zones des logs reçus, visiteur nouveau ou habitué, taux
  de favoris et de DNF, 17 questions en trois rubriques (§ Sources ›
  « Mes poses enrichi »). Lot 2 le même jour : frise de vie des caches
  (forme `lifeline`) et courbes de lancement (mesure `launch`), 4 questions.
  Lot 3 le même jour : premier trouveur, caches endormies, fidélité,
  matrice caches × mois, tableau « Mes poses » tout prêt, 7 questions.

## Parcours des données

```
GET /api/stats/finds      stats_finds.py : jeu de base du cache GeoJSON → colonnes
        │
findsTable()              chart_sources.mjs : table d'événements (numéros de jour…)
        │
runChartQuery()           chart_query.mjs : filtres → périodes → regroupement → mesure
        │                   (périodes déployées par chart_periods.mjs)
buildChartOption()        chart_echarts.mjs : options ECharts (null pour le chiffre clé)
        │
stats_page*.js            câblage DOM : cartes, éditeur, galerie, sauvegarde…
```

Tout le calcul est côté navigateur, dans des modules purs testés sous Node.
Le serveur ne fait que servir les colonnes et le fichier des tableaux de bord.

## Fichiers

| Fichier | Rôle |
|---|---|
| `blueprints/statistics.py` | `/stats`, `GET /api/stats/finds`, `GET /api/stats/data_revision` (empreinte des données, pastille « périmé »), `GET /api/stats/dnf`, `GET /api/stats/owned`, `GET/PUT/DELETE /api/dashboards`, `PUT /api/dashboards/<id>` (secours à la fermeture), `GET /api/dashboards/copies`, `POST /api/dashboards/copies/<nom>/restore` |
| `stats_finds.py` | Trouvailles en colonnes (chaînes codées par dictionnaire, ETag) |
| `dashboards_store.py` | `dashboards.json` dans le répertoire de config : forme, version, taille ≤ 1 Mo, révision (sha1), restauration `.bak`, copies datées de `dashboards-history/` |
| `dashboard_saver.mjs` | File d'écriture : une requête en vol, rétention après échec, ordre causal writer/seq ; requête de secours à la fermeture (`closingSaveRequest`) |
| `templates/stats_page.html` | Gabarit : barre, grille, galerie, éditeur, renommage |
| `templates/_app_header.html` | En-tête commun aux quatre pages (lien actif selon `mode`) |
| `static/js/stats_page.js` | Point d'entrée : suivi du thème et de la date du jour, relevé E2E (`getStatsPageSnapshot`), démarrage |
| `static/js/stats_page_*.js` | Câblage DOM, un module par fonction : `state` (état partagé, constantes, `readTokens`), `data` (chargement des sources), `save` (sauvegarde), `dashboard` (barre, tableaux, filtres, renommer), `copies` (restauration d'une copie datée), `cards` (cartes et dessin), `card_actions` (menu d'une carte, glisser, redimensionner), `links` (carte filtrée, panneau vidéo), `video`, `exports` (valeurs, PNG, SVG, image du tableau, impression), `gallery`, `editor`, `present`, `themes` (thèmes de couleurs : application et panneau « Couleurs ») |
| `static/js/stats_filters_ui.js` | Formulaire de filtres (boutons à bascule, Tom Select, comptes à facettes) : tableau de bord et éditeur |
| `static/js/chart_filters.mjs` | Pur : valeurs proposées par champ (avec comptes), résumé, nettoyage |
| `static/js/cache_sheet.mjs`, `stats_page_cache_sheet.js` | Fiche d'une cache : caches proposées (pur) et sélecteur de la barre |
| `static/js/app_quit.js` | « Quitter » (sorti de ui.js, partagé avec les pages carte) |
| `static/js/chart_spec.mjs` | Format versionné d'un graphique, normalisation, compatibilités |
| `static/js/chart_sources.mjs` | Colonnes du serveur → table d'événements |
| `static/js/chart_periods.mjs` | Périodes → intervalles de jours (« aujourd'hui » passé par l'appelant) |
| `static/js/chart_query.mjs` | Moteur : jeu de séries |
| `static/js/chart_labels.mjs` | Libellés (traduction et locale injectées) |
| `static/js/csv_cell.mjs` | Cellule CSV partagée : neutralisation des cellules-formules et échappement (« ; », guillemets) |
| `static/js/chart_echarts.mjs` | Adaptateur ECharts |
| `static/js/chart_zones.mjs`, `zone_model.mjs`, `stats_page_geo.js` | Cartes par zones (forme `map`) : calcul, contours, encarts — doc dédiée [carte-zones.md](carte-zones.md) |
| `static/js/dashboard_model.mjs` | Document des tableaux de bord, héritage, questions |
| `static/js/stats_theme_model.mjs` | Pur : thèmes de couleurs (fournis, personnels), résolution clair / sombre, dégradé généré, avertissements, partage |
| `static/css/stats_page.css` | Mise en page et palette des graphiques |
| `static/vendor/echarts/` | ECharts 6.1.0 + `langFR.js` (+ LICENSE, NOTICE) |

## Page sans carte

`stats_page.html` ne charge ni OpenLayers ni `index.js` : le graphe de la
page carte évalue `ui.js`, qui initialise toute l'interface carte pendant
son évaluation. Le point d'entrée n'importe que des modules autonomes
(`theme.js`, `app_quit.js`, `notifications.js`, `ui_bootstrap.js`,
`saved_indicator.mjs`) et des modules purs. Feuilles chargées : Tabler,
icônes, `ui_improvements.css` (en-tête, indicateur « Enregistré »),
`theme.css`, `tabler_theme.css`, `stats_page.css`.

Le `<body>` porte `data-page="stats"` et **pas** `data-mode` : les
prédicats d'`app_mode.mjs` ne concernent que les trois pages carte.

## Format d'un graphique (`chart_spec.mjs`)

Objet JSON versionné (`v: 1`) que toute l'interface édite ; exemple et
vocabulaire en tête du module, détail dans le plan (§ 2).

- `normalizeChartSpec(raw)` rend **toujours** une description utilisable
  (valeur inconnue → défaut, combinaison impossible → réparée), sauf pour une
  version future : `null`.
- `filters: null` / `periods: null` = hérités du tableau de bord
  (`effectiveQueryOptions`, dashboard_model.mjs) ; un objet ou une liste =
  propres au graphique.
- Compatibilités : `allowedGroupBy(measure)` (un cumul suit le temps),
  `allowedSplitBy`, `allowedAligns`, `allowedCharts` (le premier sert de
  repli), `chartRequirement(chart, spec)` (null si le type est dessinable,
  sinon la clé de la règle qui manque — `need_total`, `need_time`,
  `need_parts_additive`, `need_parts`, `need_few_parts` — anneau et radar
  refusés aux catégories à longue traîne : D/T, propriétaire, cache,
  visiteur, département, attribut —, `need_day`, `need_dt_or_split`,
  `need_time_split_single`, `need_challenge`, `need_zone`, `unavailable` —
  traduite en aide actionnable par `labels.chartRequirement`).
- Pas de dimension « heure » : l'import GPX pose une heure factice
  (19 h / 20 h UTC).
- **8 séries au plus** (`MAX_SERIES`) : la taille de la palette
  catégorielle. Au-delà, « Autres ». Un anneau a au plus 7 parts nommées
  + « Autres ».
- **`view.top`** : 3 à 50 (`CHART_TOP_RANGE`), 3 à 81 pour la D/T
  (`chartTopRange`) — ses 81 cases tiennent en barres. Une grille D/T
  (carte de chaleur ou grille de défi) passée en barres dans l'éditeur
  prend `top: 81` et `sort: 'label'` (ordre D puis T, readEditorForm).
- **Côte à côte, la palette vaut par petit graphique** (2026-11-29) :
  barres, courbes ou aires en présentation « côte à côte », anneaux et
  vignettes de carte (`periodsSideBySide`) gardent jusqu'à 40 périodes
  (`SIDE_MAX_FRAMES` — « chaque année » depuis 2000) ; la 2ᵉ dimension y
  garde 8 valeurs par petit graphique (`splitsPerPeriod`, partagées entre
  les sources), sans coupe globale dans `runChartQueries`. Superposées, les
  périodes restent à 8 (une teinte chacune). La teinte d'un petit graphique
  suit sa source, plus sa période (son titre la dit) : au-delà de huit, elle
  bouclait. Disposition (`gridCells`, chart_echarts.mjs) : jusqu'à 8, deux
  rangées au plus dans la hauteur de la carte ; dès 9, colonnes de 200 px
  au moins (4 au minimum), rangées de 190 px et carte qui s'allonge
  (`gridHeight` via `chartHeight`). **Graphiques par ligne** (2026-11-30,
  `view.columns`, 1 à 8, absent = automatique) : choisi dans l'éditeur sous
  la présentation des périodes, quand `columnsApply` (barres, courbes,
  aires et grilles côte à côte, anneaux, vignettes de carte, plusieurs
  séries). Il impose les colonnes (bornées au nombre de graphiques) et la
  carte prend la hauteur de ses rangées, proportionnelle à la largeur
  d'une case (`chosenRowHeight` : 0,6 × la largeur — 0,85 pour anneaux et
  grilles —, entre 190 et 420 px ; vignettes de carte jusqu'à 420 px) :
  moins par ligne, des graphiques plus grands. Cases en pixels (`sideBoxes`) : un
  redimensionnement redessine (`laidOutInPixels` → `data-map-size`,
  `onHostsResized`). La légende d'anneaux liste les catégories seules
  (`legend.data`) : sans, ECharts y ajoutait le nom d'un anneau vide.
- **Total au centre des anneaux** (2026-11-29) : la somme des parts, en
  titre ECharts posé au centre de chaque anneau (`donutCenterLabel`) — un
  seul texte enrichi sur deux lignes (`{v|…}` + `{n|…}`), centré comme un
  bloc (un sous-titre laissait pendre le nom sous le centre). Taille selon le
  rayon intérieur (`donutInnerPx`, 48 px supposés sans taille connue),
  valeur abrégée si elle déborde, rien sous 16 px ; le nom de la mesure
  (`measureName`, au pluriel) seulement s'il tient et pas sous un 1.
  Seulement quand la somme est un total (`donutTotalShown`) : compte,
  actives, reste à trouver, somme, caches différentes — pas en %, ni par
  attribut (une cache en porte plusieurs). Absent des vignettes de la
  galerie (`thumbnailOption` retire les titres) ; en vidéo, il suit les
  parts révélées.
- **Années vides** (2026-11-29) : un anneau sans aucune part garde le
  cercle vide d'ECharts (`showEmptyCircle`, dessiné seulement quand la série
  n'a aucune donnée) mais en contour pointillé gris « Autres »
  (`emptyCircleStyle`) avec « 0 » discret au centre — le disque gris plein
  se lisait comme une catégorie à 100 %. Un petit graphique côte à côte
  sans aucune valeur non nulle porte « Aucune donnée » au milieu de sa case
  (`sideOption`, en pixels seulement).
- **Axes partagés des petits graphiques** (2026-11-29, barres, courbes,
  aires côte à côte, taille connue) : `sharedAxisBoxes` place des tracés
  TOUS de même taille (même échelle = même hauteur de barre d'une case à
  l'autre — masquer les étiquettes en `containLabel` aurait agrandi les
  cases sans étiquettes) ; l'axe de gauche n'est écrit que sur la première
  colonne (marge `valueGutter`, ou `keyGutter` pour les catégories des
  barres horizontales, tronquées au-delà de 130 px), l'axe du bas que sous
  les cases sans voisine en dessous (dernière rangée, bas de colonne d'une
  dernière rangée incomplète — une bande réservée par rangée qui en a une).
  Écart de 24 px entre cases (à 14, « 1 0 », « nov. janv. »). Sans taille
  connue : repli en % (`sideBoxes`), chaque case garde ses étiquettes.

## Moteur (`chart_query.mjs`)

- Dates en **numéros de jour** (jours depuis 1970, UTC) : pas de fuseau.
  « Aujourd'hui » vient de `todayDay()` (jour local), relu par la page au
  retour sur l'onglet et chaque minute (`refreshToday`) : une page restée
  ouverte passé minuit ou le 31 décembre suit la nouvelle date sans
  rechargement (la date fait partie de la clé du cache de résultats).
- Clés : nombres pour le temps (`year` 2024, `quarter` 20242, `month`
  202403, `week` = lundi, `day`), les dimensions cycliques
  (`day_of_year` sur 366 cases, 29 février = 60), l'âge et l'année de
  publication ; chaînes pour les catégories ; tableau pour les attributs
  (une trouvaille compte dans chaque attribut porté). Valeur manquante →
  `UNKNOWN_KEY`, toujours en fin d'axe ; regroupement → `OTHERS_KEY`.
- Axe : continu pour le temps (trous à zéro, jours futurs et hors période à
  `null`), domaine complet pour les cycliques, D/T et âge ; catégories triées
  par nombre, `view.top` premières + « Autres » (sauf D/T, âge, année de
  publication : domaine fixe).
- « Autres » non dessiné (2026-12-13, demande utilisateur : il regroupait
  souvent plus que toutes les autres valeurs et écrasait les barres) : sur
  les formes à échelle (`OTHERS_HIDABLE_CHARTS` : barres, courbes, aires,
  radar, grille), `hideOthers` (chart_query.mjs, appelé par
  `runChartQueries`, point d'entrée unique de la page) retire la case de
  l'axe et des séries APRÈS le calcul — pourcentages, tri et écarts restent
  ceux du total ; sa valeur par série va dans `result.othersHidden`, dite
  par la note de la carte (« « Autres » (12) non dessiné »). Case de
  l'éditeur « Dessiner « Autres » » (`view.others`, sous « Nombre de
  valeurs affichées ») pour le remettre. L'anneau le garde toujours (parts
  d'un tout). « Autres » d'une 2ᵉ dimension (une série) et « Inconnu » ne
  sont pas concernés.
- Filtres : valeurs d'un champ en « ou », champs en « et », attributs tous
  requis (comme la carte, `matchesAttributes`).
- Cumul : depuis le début de la période, ou depuis toujours
  (`measure.from: 'all'`, lignes filtrées antérieures ajoutées au départ).
  Une courbe ou aire de cumul « depuis toujours » sur une période tardive
  (2024 : 2 950 → 3 326) n'est plus dessinée depuis zéro, où elle n'était
  qu'un trait plat en haut du cadre : `cumulativeFloor` (chart_echarts.mjs)
  fait partir l'axe d'une valeur ronde sous la plus petite valeur (pas d'un
  quart de l'étendue) dès que la courbe occuperait moins de la moitié de la
  hauteur. Jamais pour des barres, un empilement, une échelle log ou des
  pourcentages ; un objectif déjà dépassé reste dans le cadre ; même bas
  d'axe pour tous les petits graphiques côte à côte.

## Comparer des périodes (lot 2)

**Périodes relatives** (`chart_spec.mjs`, résolues par `chart_periods.mjs`) :
`current` (année ou mois en cours, suit le calendrier), `previous` (la
période juste avant l'entrée qui la précède : 2025 avant 2026, les 12 mois
avant les 12 derniers — nommée « Les 12 mois précédents »), `dashboard`
(la période du tableau de bord quand le graphique la compare :
`[dashboard, previous]` suit le menu global ; `[dashboard]` seul se
normalise en `null`). Chaque entrée déployée porte `as` (ce qu'elle est,
pour la nommer), `step` (pas d'un décalage), `ongoing`, `fullTo`.

**Moteur** (`runChartQuery`) :
- `toDate` : avec plusieurs périodes dont une en cours, les autres sont
  coupées au même point (`toDateCut` : même jour du calendrier pour des
  années ou des mois, sinon même nombre de jours ; 29 février → 28).
  `result.toDate`, `entry.cut` ; note sous la carte.
- `align` : `calendar` (clés communes : catégories, mois de l'année…),
  `absolute` (vraies dates), `elapsed` (rang depuis le début de chaque
  période : `ELAPSED_UNITS`, clés 0…n-1, `series.dates` = vrai premier jour
  de chaque case pour l'infobulle). Une seule période : toujours dates
  réelles. Le jour de la semaine n'a que `calendar`.
- Cases sans valeur : hors période, au-delà de la coupe, à venir ; sur une
  dimension cyclique, seulement si la période tient dans une année civile
  (sinon pas de dates). 29 février d'une année ordinaire : `null`, sauf
  pour un cumul (valeur de la veille).
- `series.partial` : case incomplète (période en cours ou coupée).
- `normalize` (`allowedNormalize`) : `percent` (total de la série ; d'un
  cumul : sa valeur finale) pour les comptes, valeurs distinctes et
  cumuls ; `per_day` (jours écoulés de la période) pour les comptes et
  caches distinctes sans axe de temps.
- `layout: 'delta'` (`allowedLayouts` : deux périodes fixes, pas de
  2ᵉ dimension, ni anneau) : `delta.values` = première − seconde,
  `delta.ratios` en proportion de la seconde.

**Rendu** : `side` = un repère ECharts par période (au plus 4 par ligne),
même maximum d'axe, titre par repère ; anneaux côte à côte (un anneau ne
se superpose pas : `side` imposé) avec une teinte par catégorie stable
d'un anneau à l'autre (`keyColors`) ; écart = barres `--chart-up` (bleu)
au-dessus de zéro, `--chart-down` (rouge) en dessous, signe toujours
écrit, infobulle avec les deux valeurs. Case incomplète : barre atténuée à
bord en tirets. Séries nommées « 2026 (en cours) », « 2025 (au 8 nov.) ».
Chiffre clé : une valeur par période, la première avec l'écart
(« +60 (+25 %) par rapport aux 12 mois précédents », flèche colorée,
texte neutre). Une période coupée « à date » se dit par son jour (« par
rapport au 15 nov. 2025 », `comparedTo`) ; un écart qui s'arrondit à 0 %
n'affiche pas de pourcentage (`formatRatio`).

**Chiffre clé situé** (2026-11-15, `view.context`, présent seulement sur un
chiffre clé, activé par défaut, case « Situer le chiffre » des options) : un
nombre seul ne dit pas s'il est grand. `numberContext` (dashboard_model.mjs)
décide d'une requête de plus, sur la même source et les mêmes filtres —
`delta` sur une période précise (elle et `previous`, `toDate` forcé :
« ▼ −10 (−3 %) par rapport au 15 nov. 2025 », rendu par `numberModel` comme
une comparaison), `trend` sur « Toute la période » (même mesure par année :
mini-barres de `trendModel`, chart_echarts.mjs, l'année en cours atténuée,
détail en `aria-label` et en bulle par barre). Rien pour un objectif ou une
projection (leur barre situe déjà), une comparaison, plusieurs sources,
« chaque année », les moments clés ou une mesure autre que compte / valeurs
distinctes. Le résultat porte `context: { kind, spec, result }`, calculé et
mis en cache avec lui (`computeResult`) ; relevé E2E `cards[].context`.
Affiché sur la carte et en présentation ; pas encore dans la vidéo ni l'image
du tableau.

**Éditeur** : « sur [période] comparé à [la période précédente] [×] /
+ Comparer à une autre période » (lignes en `display: contents` dans la
grille de la phrase) ; bloc « Comparaison » juste sous la phrase
(« Présentation des périodes » / Alignement / « à date ») visible dès
plusieurs périodes ou sources ; l'unité (nombre, pourcentage, par jour)
dans la section « Valeurs et tri ». Menus : global =
tout, 12 derniers mois, cette année, ce mois-ci, années passées ;
graphique = + chaque année / chaque mois ; « comparé à » = + la période
précédente. **« La période précédente » se lit d'après la ligne d'avant**
(`expandPeriods`) : enchaînée derrière une période datée, elle remonte le
temps (2026 → 2025 → 2024) ; derrière « Toute la période » (sans pas), elle
ne donne rien. D'où (2026-11-30) : « Comparer à une autre période » ajoute
la précédente seulement si elle existe, sinon la première proposition du
menu qui donne quelque chose et n'est pas déjà là (`nextComparePeriod`,
dashboard_model.mjs ; bouton grisé quand il n'y en a plus, et d'office pour
les mesures qui ne comparent pas — lancement, survie) ; l'éditeur
retire à l'ouverture les « précédente » vides (`withoutVoidCompares`,
via `periodYields` de chart_periods.mjs — enregistré seulement si on
enregistre) ; `normalizePeriods` écarte les vrais doublons (même
description, libellé mis à part), jamais « la période précédente ».
« Chaque année / mois » se borne par deux menus « de … à … »
(`#statsEdEachRow`, années ou mois abrégés des données, « Début » / « Fin » =
toutes — des libellés courts : les deux menus partagent une colonne étroite) : la période
garde des dates (`from` = début, `to` = fin de l'année ou du mois choisi,
`eachBoundDate` de dashboard_model.mjs) — une année vaut aussi en mois,
passer de l'un à l'autre garde les bornes. Le menu de période montre
« Chaque année » (sans bornes) ; la pastille dit « Chaque année de 2015 à
2020 » (`eachLabel`).
« Années choisies… » / « Mois choisis… » (2026-11-29) : période `picked`
(`{ kind: 'picked', unit, values: ['2012', '2018'] }` ou `'AAAA-MM'`,
triées, uniques, `SIDE_MAX_FRAMES` au plus — `normalizePeriod`), une entrée
année ou mois par valeur (`expandBase`). Comme `each`, elle donne plusieurs
séries à elle seule (`MULTI_PERIOD_KINDS`, `periodIsMultiple` : pas de
chiffre clé situé, pastille au nom de la règle — « 2012, 2018, 2024 »
jusqu'à trois, « 5 années choisies » au-delà, `pickedLabel`). Dans le menu
de période, deux entrées qui ne sont pas du JSON (`picked:year`,
`picked:month`, `addPickChoices`) ; les valeurs viennent du sélecteur
`#statsEdPick` (`syncPicked`) : une pastille par année des données, ou une
grille d'une rangée de douze cases par année (la plus récente en haut).
Pour les mois (2026-12, lot 6 du chantier UX) : une rangée d'en-tête porte
l'initiale de chaque mois au-dessus de sa colonne et les cases sont sans
texte (pleines ou vides — les initiales dans les cases étaient ambiguës,
J J J) ; le nom complet du mois reste en `aria-label` et en bulle. Cases de
24 px de haut au moins (WCAG 2.2 § 2.5.8). Le défilement imbriqué
(`max-height` + `overflow-y`, classe `is-scrollable`) ne s'impose qu'au-delà
de huit années : en dessous, la modale défile déjà — pas de double
défilement. Choisie sans case cochée : les trois dernières des données
(`pickedDefaults`). La dernière case cochée le reste. Le sélecteur n'est
reconstruit que si ses années changent : un clic garde le focus.
Superposées et coupées à huit (`overlayCutsPeriods` de chart_spec.mjs :
résultat `truncated`, au moins `MAX_SERIES` périodes, « côte à côte »
permis, pas une survie) : la note de la carte le dit (« Seules les 8
périodes les plus récentes sont superposées : « côte à côte » les montre
toutes ») et l'éditeur pose sous « Présentation des périodes » une aide
avec le bouton « Passer en côte à côte » (`#statsEdOverlayHint`,
`syncOverlayHint`, `useSideBySide`) — et, pour des courbes, « Mettre la
plus récente en avant » (`#btnStatsEdHighlight`, `useHighlight`).

**Période mise en avant** (`compare.highlight`, 2026-11-29) : case
« Mettre en avant la période la plus récente » sous « Présentation des
périodes » (`#statsEdHighlightRow`), seulement quand `highlightApplies` (chart_spec.mjs) :
superposées, courbe ou aire, plusieurs périodes, une seule source, sans
2ᵉ dimension, pas une survie — une série par période. Pas pour les barres
(des dizaines de barres grises groupées ne se lisent pas). Coupée par
défaut ; la normalisation la remet à `false` dès que la combinaison ne
s'y prête plus (passer en barres puis revenir en courbe la décoche). Effets :
- calcul : `expandPeriods` garde jusqu'à `SIDE_MAX_FRAMES` (40) périodes au
  lieu de huit (`periodsHighlighted`), `overlayCutsPeriods` ne signale plus
  rien ; `result.highlight` = index de la période qui finit le plus tard
  (`highlightedPeriod` de chart_query.mjs : « 2026, puis l'année d'avant »
  met 2026 en avant bien qu'il soit en tête) ;
- rendu (`highlightSeries`) : la période en 1ʳᵉ teinte, trait plus épais,
  au-dessus, son nom court au bout de la courbe (`endLabel`, sans « (en
  cours) », marge droite réservée) ; les autres au gris de « Autres », fines,
  translucides, sans points, aire ni surbrillance (l'infobulle d'axe les
  allumait toutes d'un bloc), sous un nom commun « Autres périodes » —
  légende à deux entrées, un clic les masque toutes. `seriesIdentity` garde
  les vrais noms (tableau « Voir les valeurs ») et marque `muted`. Seule la
  période en couleur porte la projection ;
- infobulle (`highlightTooltipFormatter`) : sa valeur, « Rang 2 sur 13 »
  (« ex æquo » à égalité), puis « Plus haut » / « Plus bas » des autres
  avec leur nom — une seule ligne « Autres périodes : 0 » quand toutes ont
  la même valeur.

Aperçu collant (2026-11-15) : à partir de 992 px (formulaire et
aperçu côte à côte), `.stats-ed-preview-frame` est en `position: sticky` en
haut du corps de la fenêtre — filtres, options et objectif dépliés, le
formulaire défile et l'aperçu reste en vue.

Fenêtres étroites (lot 6 du chantier UX, 2026-12) : en dessous de 992 px,
la colonne de l'aperçu passe **avant** le formulaire (`order-first` /
`order-lg-last` sur les colonnes) et reste collée en haut du corps de la
fenêtre qui défile (`.stats-ed-preview-col` en `position: sticky`, fond
opaque, marge et décalage négatifs compensés par le padding — motif de
`.stats-gallery-top`) : on ne règle plus à l'aveugle. Le graphique est
plafonné à 220 px (`max-height` en media query) pour ne pas remplir la
fenêtre, et le sélecteur de type défile horizontalement sur une ligne
(`flex-wrap: nowrap; overflow-x: auto`). Entre 992 et 1 199 px, la colonne
du formulaire tombe à ~290 px : la phrase passe alors à une colonne (le mot
au-dessus de son menu) plutôt que de tronquer ses menus — requête de
conteneur sur `.stats-ed-form-col` (`container-type: inline-size`, seuil
360 px ; la requête ne peut pas styler le conteneur lui-même, d'où la
colonne pour conteneur) ; « + Comparer à une autre période » passe à la
ligne au lieu de déborder (`white-space: normal`).

## « Depuis le début » (2026-11-11)

Une période à fin propre (`UP_TO_KINDS` : année, mois, cette année / ce
mois-ci, plage) peut porter `upTo: true` : elle ne fixe plus que la fin, et
tout ce qui précède compte aussi (2011 → du début jusqu'à fin 2011 : total,
carte par zones, types… à cette date). Pas pour « tout », les périodes
glissantes ni « chaque année / mois ».

- `chart_periods.mjs › fromStart` : `from` = premières données (ou le début
  de la période s'il est antérieur), `anchor` = début de la période
  elle-même, `as.upTo = true`. `previous` d'une base « depuis le début »
  l'est aussi (calculée sur `anchor` : jusqu'à fin 2024 avant jusqu'à fin
  2025) ; `toDateCut` coupe sur `anchor` (tout au 11 nov. 2026 contre tout
  au 11 nov. 2025).
- Libellés (`chart_labels.mjs`) : « Jusqu'à fin 2011 », « Jusqu'à fin mars
  2025 », « Jusqu'au 10 févr. 2024 » (plage), « Jusqu'à aujourd'hui »
  (période en cours) ; écart d'un chiffre clé « par rapport à fin 2024 » /
  « par rapport au 11 nov. 2025 » (coupe à date).
- Interface : case « Depuis le début » à côté du menu « Période » du tableau
  de bord (`#statsGlobalUpTo`) et en fin de bloc des périodes de l'éditeur
  (`#statsEdUpTo`, pour les périodes propres au graphique — sa place dit sa
  portée : elle vaut pour toutes ; celle du tableau de bord suit sa propre
  case). Les menus restent
  sans `upTo` (`fillPeriodSelect` le retire, `withUpTo` le repose) ;
  masquée et décochée pour une période qui ne l'accepte pas.

## Rendu (`chart_echarts.mjs`)

Règles : barres de 24 px au plus, bout arrondi 4 px et base carrée ;
courbes 2 px ; aire à 10 % ; quadrillage 1 px plein ; légende dès deux
séries ; texte toujours aux couleurs de texte. Zoom à la molette au-delà de
60 clés de temps, glissière au-delà de 400.

**En crêtes** (`compare.layout: 'ridge'`, 2026-11-30) : quatrième
présentation de plusieurs périodes, pour courbes et aires d'une source sans
2ᵉ dimension (`allowedLayouts`, pas une survie). Une ligne de base par
période, la plus ancienne en haut, la plus récente à 0 en bas
(`ridgeOrder` : ordre du calendrier, pas celui de la liste) ; chaque courbe
monte d'au plus `RIDGE_PEAK` (1,8) lignes au-dessus de la sienne, échelle
commune (une crête plus haute = une période plus forte). Fond opaque (teinte
mêlée au fond de carte, `mixHex`) jusqu'à la ligne de base
(`areaStyle.origin`), les plus récentes devant (`z`) : chaque crête cache
le bas de celle du dessus ; la plus récente plus foncée et plus épaisse.
Axe vertical `id: 'ridge'` : un entier par ligne de base, nommé par
`periodLabel` (« 2026 », sans « (en cours) »), pas de quadrillage (le fond
marque la base). Infobulle : toutes les périodes, de la plus récente à la
plus ancienne, en colonnes de douze. Hauteur : `ridgeHeight` (30 px par
ligne, au-delà de 260 px). Jusqu'à `SIDE_MAX_FRAMES` périodes
(`periodsUncapped`). Vidéo : `ctx.lockedMax` fixe l'échelle dès la première
image, et `lockOption` laisse l'axe `ridge` tranquille. Pas d'objectif, de
projection ni de caps (une période par ligne).

**Grilles côte à côte** (carte de chaleur, 2026-11-30) : `allowedLayouts`
donne `['side', 'overlay']` à la grille — côte à côte d'abord pour un
nouveau graphique, « superposées » gardé par les anciens (la première
période seule, note « Seule la première période est dessinée »).
`heatmapSideOption` : une grille par période (`heatmapCells`, D/T 9 × 9 ou
clés × valeurs de la 2ᵉ dimension), titre = période, une seule échelle de
couleurs (`visualMap.seriesIndex` = toutes les grilles, maximum commun :
une case plus foncée = plus de trouvailles d'une année à l'autre),
étiquettes écrites une fois (`sharedAxisBoxes`, bande `bottomPx` pour
l'échelle), valeurs dans les cases dès 18 px. D/T : terrain 1 en haut, et
« Difficulté → · Terrain ↓ » en bas à gauche à la place des noms d'axes.
Hauteur : une rangée de 220 px par ligne de grilles (même sous neuf
périodes), dessin en pixels (`laidOutInPixels`).

**Valeurs lisibles dans les cases** (2026-11-30, grille seule et côte à
côte) : `heatCellLabel` recalcule la teinte de chaque case comme la pose
`visualMapOption` (`rampColor(tokens.heat, v / max)`) et choisit, par
`labelColorOn`, blanc cerné de sombre ou presque noir sans cerne — le blanc
seul ne se lisait pas sur le bas du dégradé (et sur le haut en mode
sombre). Le choix passe par du texte enrichi (`{light|…}` / `{dark|…}`) :
les données de la série restent des tableaux `[x, y, v]`. La grille de
défi faisait déjà ce choix case par case (`challengeOption`).

**Classement dans le temps** (`view.chart: 'bump'`, 2026-11-30) : axe de
temps avec un « découpé par » (types, régions…), une source, pas une
survie (`allowedCharts`) ; présentation `overlay` seule (première période,
note sinon). `bumpRanks` : rang de chaque valeur de la 2ᵉ dimension à
chaque clé (1 = la plus forte), sans « Autres » ni « Inconnu », absent
quand la valeur est nulle ou à 0 ; égalité départagée par l'ordre des
séries (total décroissant). `bumpOption` : une ligne par valeur (couleurs
de `seriesIdentity` — celles de la carte pour les types), séries alignées
sur le résultat (clic), axe `id: 'rank'` inversé (1 en haut), demi-case de
marge aux bouts, nom au bout de chaque ligne (`endLabel`, couleur ramenée
à celle du texte sous 3:1 de contraste — `readableOn`), pas de légende.
« Afficher les valeurs » écrit le rang dans le point (et masque les
chiffres de l'axe). Infobulle : du premier au dernier, avec la valeur.
Vidéo : les lignes avancent comme des courbes (`chartAnimates`, rangs
recalculés sur les valeurs révélées) ; `lockOption` laisse l'axe `rank`.

Galerie : `seasons_ridge` (« Mes saisons, année après année », crêtes),
`types_rank` (« Le classement de mes types ») et `dt_by_year` (« Difficulté
et terrain, année par année » — pas « Ma grille D/T… », titre de la grille
de défi).

**Transitions** (2026-11-30) : changer la période ou les filtres du tableau
(ou un réglage dans l'éditeur) fait glisser barres, parts d'anneau et
courbes vers leurs nouvelles valeurs — `animationDurationUpdate` 500 ms,
`animationEasingUpdate: 'cubicOut'` (`common`), coupées en mouvement
réduit. `setOption(option, true)` les anime très bien sur une instance
gardée ; c'est `resize()` qui les tuait : il redessine sans animation et
termine aussitôt la transition en cours (les barres sautaient en une
image). `renderChartInto` ne redimensionne donc que si la taille de l'hôte
a changé (`resizeIfNeeded`), AVANT le `setOption` (l'ancien dessin prend
la nouvelle taille, la transition part de là) ; même garde dans
`onHostsResized` (un `observe()` neuf rappelle aussitôt) et plus de
`resize()` après l'aperçu de l'éditeur. Le PREMIER dessin d'une instance
reste posé d'un coup (`animation: false`) : l'entrée de 400 ms prévue par
`animationDuration` n'avait jamais joué (même `resize()`), et la rendre
aurait fait cliquer les specs sur des barres encore en train de pousser.
Test e2e : hauteurs de barre relevées à chaque image (`barHeightsDuring`
de stats-page-compare.spec.mjs).

**Couleurs** (`stats_page.css`, lues par `readTokens`) : palette
catégorielle de 8 teintes dans un ordre fixe, réglée pour le clair et le
sombre et vérifiée sur les fonds de l'app (#ffffff, #1b2635) — séparation
pour les daltoniens, écart en vision normale. En clair, trois teintes (aqua,
jaune, rose) sont sous 3:1 de contraste : infobulles et « Afficher les
valeurs » compensent. Les **types de caches** gardent les couleurs de la
carte (`static/json/defaultGcColors.json`, valeurs par défaut — pas celles
d'un thème de la carte), sauf thème de couleurs qui en choisit (voir plus
bas) ; une couleur illisible sur le fond (le blanc des
Locationless) passe au gris des notes. Plusieurs types partagent une couleur
sur la carte (Mystery, Wherigo, Letterbox en bleu ; Earthcache, Virtual,
Webcam en bleu clair ; les sept événements en rouge), où les icônes les
distinguent — pas dans un anneau ni une pile. `distinctTypeColors`
(chart_echarts.mjs) laisse sa couleur au premier type de chaque couleur
(ordre du fichier) et donne aux suivants la première nuance voisine (luminosité,
puis teinte ±24°) à au moins 0,1 en OKLab de toutes les couleurs déjà prises,
et pas moins lisible sur le fond que la couleur d'origine (plafond 2:1).
Résultat mémorisé par jeu de couleurs et par fond : un type garde sa nuance
d'un graphique à l'autre, mais pas forcément du clair au sombre (le bleu
marine de Wherigo en clair devient un bleu lumineux en sombre). La carte et
ses panneaux Stats gardent les couleurs d'origine.

Le thème change (attribut `data-bs-theme` de `<html>`) → couleurs relues,
graphiques redessinés.

### Thèmes de couleurs (2026-11-16)

Plan : [MyGCFlow_Plan_Themes_Statistiques.md](../MyGCFlow_Plan_Themes_Statistiques.md).
Bouton **Couleurs** de la barre → panneau latéral sans voile
(`#statsColorsPanel`) : sur un écran large la page se resserre à sa gauche
(`body.stats-colors-open` ; `#statsPage` ayant `width: 100%`, la règle
réduit aussi sa largeur — une marge seule l'élargissait sous le panneau),
le tableau reste entier et se recolore en direct.

Choix d'un thème : les deux menus (page, tableau) ou un clic sur un thème
de la liste (nom + bande de couleurs, bouton `[data-theme-action="pick"]`,
`aria-pressed` sur le thème affiché). Le clic l'applique là où le choix
actuel est posé : au tableau s'il a ses propres couleurs, sinon à toute la
page — la phrase sous « Thèmes » le dit (`#statsThemeListHint`).

- **Contenu d'un thème** (`stats_theme_model.mjs`) : 8 teintes des séries,
  dégradé de 5 pas (`--chart-heat-*`), hausse / baisse, facultativement
  une couleur par type de cache, une couleur de repères (`accent`, null =
  celle de l'app) et une **allure** (`look`, ajoutée le 2026-11-16 : les
  thèmes ne changeaient sinon que de teintes, « pas assez de look »).
  Quadrillage, « Autres », « Inconnu », cases vides et textes restent ceux
  de `stats_page.css`.
- **Allure** (`LOOK_CHOICES`, le premier choix = l'app) : barres arrondies /
  carrées / en pilule et leur largeur (24 / 12 / 40 px au plus), courbes
  (2 / 1,5 / 3,5 px), points (ronds, carrés, losanges, aucun — gardés pour
  une courbe d'une seule clé), opacité des aires (0,1 / 0,22 / 0,38),
  anneaux (rayon intérieur 0,66 / 0,82 / 0,42 du rayon extérieur), cartes
  (simples, teintées, bandeau de 4 px, contour coloré), coins (12 / 4 /
  20 px), et ton des types de caches (couleurs de la carte, adoucies,
  atténuées : mêmes repères, Traditional reste vert). `lookTokens` →
  `tokens.look`, lu par `chart_echarts.mjs` (`lookOf`, Défaut sans
  thème) ; cartes et pastilles par variables CSS (`--stats-card-*`,
  `--stats-badge-*`, `lookCssVars`), posées seulement quand l'allure ou la
  couleur de repères les demande. Le fond teinté d'une carte devient
  `tokens.surface` (`readTokens` lit `--stats-card-bg`) : séparations des
  anneaux, vidéo et exports suivent. L'image du tableau lit les styles
  calculés : bandeau et contour y passent (bords pleins, sans ombre).
- **Pastilles des périodes** : fond = couleur de repères mêlée au fond de
  la carte (14 % en clair, 28 % en sombre), texte = la même couleur
  assombrie ou éclaircie jusqu'à 4,5:1 (`readableOn`).
- **Allures des thèmes fournis** : Pastel (pilules larges, courbes épaisses,
  aires marquées, anneaux épais, cartes teintées très arrondies, types
  adoucis), Vives (barres carrées larges, losanges, bandeau, coins nets),
  Terre (barres et points carrés, cartes teintées, types atténués), Océan
  (pilules fines, traits fins sans points, anneaux fins, contour coloré,
  types atténués), Daltonisme (barres carrées, traits épais, losanges, types
  en Okabe-Ito : Traditional vert-bleu, Multi orange, Mystery bleu,
  événements vermillon — le vert et le rouge de la carte sont ceux que
  confondent les daltoniens). Un test vérifie que chacun a une allure
  propre.
- **Portée** : `doc.theme` (toute la page, null = Défaut) et
  `dashboard.theme` (null = comme la page). `effectiveThemeId` : celui du
  tableau, sinon de la page, sinon Défaut ; une référence disparue est remise
  à null à la lecture (`normalizeDocument`).
- **Thèmes fournis** (lecture seule) : Défaut (= `stats_page.css`, aucune
  variable posée — un test le vérifie), Pastel, Vives, Terre, Océan,
  Daltonisme (Okabe-Ito). Chacun a une variante claire et une sombre,
  vérifiées par test : chaque teinte ≥ 1,5:1 sur son fond, deux teintes à
  ≥ 0,06 en OKLab.
- **Thèmes personnels** (`doc.themes`, 30 au plus, identifiants hexadécimaux) :
  un seul jeu de couleurs pour les deux modes. Dégradé `{ color }` (généré
  par `heatRamp` pour le fond de chaque mode : deux pas vers le fond, la
  couleur, deux pas qui s'en éloignent) ou `{ colors: [5] }` (pris tels
  quels). « Dupliquer » un thème fourni prend la variante du mode affiché ;
  son dégradé devient un dégradé généré depuis sa couleur centrale.
- **Application** (`stats_page_themes.js` › `applyChartTheme`) : variables
  `--chart-*` posées sur `<html>` (style en ligne, donc aussi lues par les
  chiffres clés, la présentation, la vidéo et les exports), puis
  `readTokens` ; `tokensRev` n'avance que si quelque chose change (clé : mode,
  variables, types). Appelée par `renderDashboard` (changement de tableau),
  au changement clair / sombre et avant l'impression (variante claire).
- **Types** : `themeTypeColors` complète les couleurs de la carte par celles
  du thème ; même objet tant qu'elles ne changent pas (`distinctTypeColors`
  mémorise par objet). Deux types de même couleur restent nuancés, couleurs
  personnelles comprises. Les thèmes de la carte n'ont pas de couleurs par
  type (seulement « couleur GC » ou fixe) : rien à en reprendre.
- **Éditeur** : modifie l'objet du document en place, enregistrement
  débouncé ; le tableau affiché montre le thème modifié (`state.themeEdit`),
  même s'il ne l'utilise pas — l'encadré « Aperçu seulement » propose alors
  de l'appliquer à la page ou au tableau. « Annuler les modifications »
  rend l'état de l'ouverture. Avertissements (`themeWarnings`) : teinte sous
  1,5:1 sur le fond clair (#ffffff) ou sombre (#1b2635), teintes à moins de
  0,06 en OKLab. « Nouveau thème » copie le thème affiché et le met à sa
  place (tableau s'il avait le sien, sinon page).
- **Partage** : un tableau exporté emporte son thème — un thème fourni par son
  identifiant, un thème personnel en entier (sans identifiant) ; à l'import,
  un thème personnel de mêmes couleurs est réutilisé, sinon ajouté sous un
  nom libre (`adoptTheme`). Un tableau qui suit la page n'emporte rien.
  « Dupliquer ce tableau de bord » garde son thème.
- **Secours à la fermeture** : l'envoi d'un seul tableau (`PUT
  /api/dashboards/<id>`) emporte aussi `themes` et `theme`, que
  `save_dashboard` remplace s'ils sont présents.
- **Fond des exports** (2026-11-16) : « Comme l'écran » (défaut), « Clair »
  ou « Sombre », quel que soit le mode affiché — pour sortir une vidéo
  sombre en travaillant en clair. Préférence locale au navigateur
  (`localStorage.statsExportBackground`, comme les réglages de la vidéo),
  choisie dans le menu « Exporter » (« Fond des images et des vidéos »,
  `menuitemradio`) ou dans la fenêtre vidéo (`#statsVideoBackground`) :
  un seul réglage pour l'image du tableau, le PNG et le SVG d'un graphique
  et la vidéo. L'impression reste toujours sur fond clair.
  Mécanique (`stats_page_themes.js`) : `enterMode` pose l'attribut
  `data-bs-theme` et les variables du thème du mode voulu, relit les jetons
  et les couleurs des types ; `leaveMode` rétablit tout ; `state.exportMode`
  fait ignorer la bascule au suivi du mode (rien n'est redessiné à l'écran).
  Image du tableau et PNG / SVG : `inExportMode` — polices attendues
  AVANT la bascule, puis un dessin qui n'attend que des promesses déjà
  résolues : aucune tâche entre l'aller et le retour, donc aucun
  clignotement (le spec vérifie qu'il n'y a qu'un aller-retour). Vidéo :
  dessinée sur plusieurs secondes, elle ne peut pas basculer l'écran —
  `colorsForMode` lit une fois les jetons du mode (aller-retour dans la
  même tâche), figés dans `state.video.colors` au lancement de l'aperçu ou
  de l'enregistrement (`frameTokens` / `frameContext` des peintres). Le PNG
  « comme l'écran » reste l'image du graphique affiché ; dans l'autre mode
  il est redessiné hors écran. Relevés : `colors.exportBackground`,
  `image.background` (fond de la dernière image), `video.surface`.
- Libellés : « Allure » et « Cartes » sont déjà traduits ailleurs (« Pace »,
  « Maps ») — l'éditeur dit « Allure des graphiques » et « Cartes du
  tableau ».
- Relevé E2E : `getStatsPageSnapshot().colors` (`page`, `dashboard`,
  `shown`, `editing`, `mode`, `themes`, jetons `series` / `heat` / `up` /
  `down`, `typeColors` du thème ou null). Spec : `stats-themes.spec.mjs`.

**Boutons** (2026-11-15) : Tabler met `.btn` en flex, où l'espace écrit
entre `<i class="ti">` et le texte ne compte pas — icône et texte étaient
collés partout sur la page. `stats_page.css` pose `column-gap: 0.4em` sur
`.btn` (l'écart flex compte le texte, qu'un sélecteur comme `:only-child`
ne voit pas) et annule `me-1` / `me-2` des icônes qui en avaient, pour ne
pas doubler l'écart. Barre : boutons à 32 px (la hauteur du menu
« Période »), icônes à 15 px, « Actualiser » carré (`btn-icon` lui retirait
toute marge intérieure : 14 × 24 px).

**Période affichée** (2026-11-15) : « Toute la période » reste le nom du
choix dans les menus, mais là où la période est affichée — pastille d'une
carte, légende sous un chiffre clé, présentation, écran d'ouverture de la
vidéo, en-tête de l'image du tableau — elle est nommée par les années
qu'elle couvre : « 2012 – 2026 », « 2026 » sur une seule année
(`periodShownLabel` de chart_labels.mjs). Les jours viennent de l'entrée
déployée du résultat, sinon de l'étendue des données du tableau
(`allPeriodSpan`, `dashboardPeriodLabel` de stats_page_dashboard.js). Les
périodes déjà précises (année, mois, plage de dates) gardent leur libellé ;
« Comprendre ce chiffre » garde « Toute la période », suivi des dates
exactes.

La pastille d'une carte résout aussi les périodes relatives comme le moteur
(`resolvedPeriodNames` : `effectiveQueryOptions` puis `expandPeriods`, la
pastille étant posée avant le calcul) : « 2026 vs 2025 » plutôt que « Cette
année · La période précédente », « novembre 2026 vs octobre 2026 ». Deux
périodes sont jointes par « vs », une seule garde son nom ; au-delà de deux,
« n périodes » — n compté sur les périodes RÉSOLUES (2026-11-30) : une
période qui ne donne rien n'est ni nommée ni comptée (un chiffre clé sur
« Toute la période » suivi de sept « période précédente » vides affichait
« 8 périodes »). Gardent leur nom de règle : « chaque année » / « chaque
mois » et les moments clés (plusieurs entrées), et « depuis le début »
choisi au menu, déjà nommé par sa fin (« Jusqu'à aujourd'hui »).

Pastille **épinglée** (2026-11-15) : la même forme servait à une période
propre (le graphique ignore le menu « Période ») et à une comparaison qui
suit le tableau (première période `dashboard`). Une période propre
(`hasOwnPeriod`) porte la classe `is-own` et une punaise `ti-pin` en tête,
`role="img"` + `aria-label` « Période propre à ce graphique » — le sens
passe par l'icône, le texte de la pastille reste la seule période (relu
par les tests). Bulle : « Période propre à ce graphique : il ne suit pas le
menu « Période » — <période> ». La présentation garde le texte seul.
`ti-pin` ajoutée au sous-ensemble d'icônes (`generate_icons_subset.py`).

**Bilan d'une comparaison** (2026-11-15) : un graphique qui compare deux
périodes (compte ou cumul, sans 2ᵉ dimension, une seule source) répond en
clair sous son titre — « 2026 à ce jour : 343 · ▼ −10 (−3 %) par rapport
au 15 nov. 2025 ». `comparisonVerdict` (chart_query.mjs, `result.verdict`)
compte les lignes filtrées au jour près, indépendamment de l'axe : « à
date » dès qu'une période est en cours (l'autre arrêtée par `toDateCut`,
même quand le graphique la montre entière — « Suis-je en avance ? » a
`toDate: false`), sinon sur toute leur durée ; un cumul « depuis toujours »
compte aussi ce qui précède. Une case mensuelle en cours ne se compare donc
pas au même mois complet, et une dimension multi-valuée (attributs) ne
compte pas deux fois une ligne. Texte : `verdictLines` (chart_labels.mjs),
modèle : `verdictModel` (chart_echarts.mjs, barres / courbes / aires /
anneaux / radar — pas le chiffre clé, qui a son propre écart, ni calendrier,
grilles et cartes, qui ne dessinent que la première période), rendu :
`fillVerdict` (stats_page_cards.js) sur la carte et dans l'en-tête de la
présentation. Pas encore dans l'image du tableau ni la vidéo. Les écarts en
pourcentage (`formatRatio`) prennent le même signe moins que les écarts en
valeur (« −10 (−3 %) », plus « (-3 %) »).

## Sources (lot 4)

**Deux familles étanches** (choix de l'utilisateur : Mes poses se mêle à
ses trouvailles, Évolution jamais) :

| Famille | Sources | Route |
|---|---|---|
| `personal` | `finds` | `GET /api/stats/finds` |
| | `dnf` (un enregistrement par DNF) | `GET /api/stats/dnf` |
| | `owned` (une par cache posée, au jour de sa pose ; fin = dernier archivage) | `GET /api/stats/owned` |
| | `poses.received`, `poses.dnf`, `poses.favorites` (un par log reçu, avec `cache` et `finder`), `poses.logs` (tous les logs des caches, avec leur type `log_kind`) | `GET /api/poses/data` |
| `evolution` | `evolution:<id>` (publiées, fin = archivage), `evolution:<id>:archived` (archivages datés) | `GET /api/evolution/datasets/<id>/data` |

`chart_sources.mjs` convertit chaque réponse (`dnfTable`, `ownedTable`,
`posesTables`, `evolutionTables`) en enregistrements, puis en table commune
(`tableFromRecords`, mêmes colonnes que les trouvailles + `endDay`, +
champs `cache`, `finder`, `county`). Le `finder` de Mes poses suit la
préférence de confidentialité `poses_names_privacy` — mêmes formes que les
panneaux de la page Mes poses (initiales, « Un visiteur », exclusions,
discriminant stable « #n », docs/mode-poses.md) ; le chargeur attend donc
les préférences avant de construire les tables (`loadUserSettings`
mémoïsé). Si leur lecture échoue, les trois sources Mes poses sont
marquées indisponibles : un réglage de confidentialité ne se devine pas —
jamais les pseudos en clair ni masqués d'office — et « Réessayer » repart
d'une nouvelle lecture (l'échec n'est pas gardé en cache). DNF et caches posées ont des routes
dédiées (`dnf_geojson.build_dnf_stats`, `owner_geojson.build_owner_stats`)
qui comptent toutes les données : aucune position requise et les règles
d'affichage de la carte ne s'appliquent pas — un DNF postérieur à la
trouvaille compte, une cache trouvée avant son premier DNF garde ses DNF,
une cache posée sans date est servie « sans date ». Les routes de la carte
(`/api/logs/dnf_features`, `/api/logs/owner_features`) écartent au
contraire les caches sans coordonnées, les DNF résolus et les caches posées
sans date. Une source absente (pas de logs) donne une table vide ; seules
les trouvailles sont indispensables au chargement.

Un ÉCHEC de chargement n'est pas un zéro : la source est marquée
`sourceErrors`, chaque graphique qui en dépend affiche « données
indisponibles » avec un bouton **Réessayer** (`retrySources`, recharge
ciblée puis `renderDashboard`), la note de périmètre la signale et
l'éditeur la suffixe « (indisponible) ». Pour Évolution, seul le 404 est
traité comme un jeu supprimé (« n'existe plus », pas de relance) — toute
autre erreur est relançable, la promesse n'étant pas gardée en cache.
Archivée sans date (Évolution) : même sort que sur la carte `/evolution`
(préférence `evolution_undated_archives`, lue au chargement du jeu et
relue par « Actualiser ») — `hide` (défaut) l'écarte des publiées comme
des archivages, `keep` la compte active jusqu'au bout, `expire` l'archive
7 jours après son placement (`UNDATED_VISIBLE_DAYS` d'evolution_timeline.mjs,
partagé avec la carte). Leur nombre et le mode appliqué sont notés sur la
table des publiées (`undatedArchived`, `undatedMode`) et dits dans la note
de périmètre du tableau. Jusqu'au 2026-11-29, la page avait sa propre
règle (publiée, jamais active ni archivée) : ses totaux différaient de la
carte.

**Présent d'un jeu Évolution** : la date de l'export le plus récent
(`meta.snapshotDate`, colonne « Ajouté » → `snapshotDay` des deux tables,
NaN si inconnue). Pour un tableau Évolution, `dataToday(dashboard)`
(stats_page_data.js) remplace le jour réel partout où il entre dans un
calcul — résolution des périodes relatives (« cette année », « ce
mois-ci », « les 12 derniers mois »), coupe « à date » des comparaisons,
case en cours, projections, menus de périodes, clé du cache de résultats —
sans jamais dépasser le jour réel. Avant, les semaines d'après l'export
comptaient pour zéro : « cette année » d'un export de 2025 était vide en
2026, et une comparaison « à date » mettait une année coupée à l'export en
face d'une année entière (bilan « en retard » à tort). La note de périmètre
donne la date (« Données au … (dernier export) ») et, quand elle est passée,
précise que les périodes en cours s'y arrêtent ; les libellés « Jusqu'à
aujourd'hui » / « (en cours) » s'entendent alors à cette date. Relevé E2E
`dataToday` (à côté de `today`).

**Performance.** Mesures du 2026-11-08 sur une copie des données réelles
(19 591 trouvailles, jeu Évolution « France » de 464 475 caches) :

| | serveur | navigateur |
|---|---|---|
| Tableau personnel (8 graphiques par défaut) | trouvailles 56 ms (304 : ~0), DNF ~20 ms, caches posées ~65-100 ms, Mes poses ~10-110 ms, en parallèle | tables 64 ms, graphiques 34 ms |
| Tableau Évolution « France » (7 graphiques) | 2,9 s au 1ᵉʳ appel après le démarrage (puis en mémoire, 304 aux visites suivantes) ; 24,7 Mo (6,3 Mo compressés) | lecture JSON ~95 ms, tables 524 → **100 ms**, graphiques 550 → **380 ms** |

Depuis le 2026-11-29 (jeu « France » passé à 671 356 caches, 41 Mo) :
les données servies sont gardées compressées sur disque et en mémoire, et
le 304 ne les lit plus — premier affichage après un redémarrage 0,01 s au
lieu de 5 à 9 s (docs/mode-evolution.md › Cache des données servies).

Ce qui a été fait pour Évolution : `evolutionTables` convertit les colonnes
du serveur directement (plus d'enregistrement par cache), les faits
calendaires d'un jour (année, semaine ISO…) sont mémorisés (`dayFacts`,
chart_sources.mjs — aussi pour les autres sources), et `activeGroups`
(mesure « actives ») n'alloue plus rien par ligne et trie des
`Float64Array`. Résultats identiques à l'ancienne version, vérifiés sur le
jeu réel (tables et 10 requêtes) et par `chart_sources.test.mjs`.

Écarté après mesure : charger seulement les sources du tableau ouvert, et
ETag des routes DNF / caches posées — ces routes coûtent 20 à 100 ms, en
parallèle des trouvailles. Le reste du temps Évolution est du calcul sur
le fil principal (tri, filtres, comptages) : le sortir de la page passerait
par un Web Worker.

Moteur sur 20 000 trouvailles fictives : moins de 5 ms par question de la
galerie, 16 ms pour un cumul « depuis toujours » découpé par type sur
chaque année. Côté serveur, `GET /api/stats/finds`
compare l'ETag AVANT de construire les colonnes (~60 ms et 1,7 Mo de JSON
pour 20 000 trouvailles, jetés sinon sur un 304). Trois mécanismes évitent
le travail redondant dans la page :

- **Cache de résultats** (`state.resultCache`, borné à 300) : `computeResult`
  mémorise par clé {requête, période, filtres, données}. Toute écriture de
  table passe par `setTable` qui incrémente `dataRev` et invalide le cache.
  Déplacer une carte, renommer le tableau ou changer de thème ne recalcule
  rien.
- **Cartes réutilisées** : `renderDashboard` compare chaque carte à son
  `cardKey` (contenu de l'item + état de ses sources) et garde le DOM et
  l'instance ECharts d'une carte inchangée ; `state.rendered` mémorise
  {résultat, révision de thème} — une carte déjà à jour n'est pas
  redessinée (`setOption` sauté).
- **Dessin différé** : au-delà de `DEFER_CHARTS_BEYOND` (12) cartes, les
  graphiques hors écran ne sont dessinés qu'à l'approche
  (`IntersectionObserver`, marge 400 px, hôte `.is-pending`). Le résultat
  est calculé quand même : relevés, exports (`renderDeferred` dessine à la
  demande) et impression (`beforeprint`) restent exacts.

**Confort et accessibilité.**

- **« Voir les valeurs »** (menu d'une carte) : les données du graphique
  dans un tableau accessible (`valuesModel` — noms de séries partagés avec
  la légende via `seriesIdentity`), export CSV « français » (`;` + BOM).
  Les cellules qui commenceraient par `=`, `+`, `-` ou `@` sont préfixées
  d'une apostrophe (`csv_cell.mjs`, partagé avec les exports des pages
  carte) : sans cela un nom de cache deviendrait une formule dans Excel.
- **Périmètre visible** : les filtres propres d'une carte s'affichent en
  clair sous le titre (`.stats-card-scope`), pas seulement en infobulle —
  ils remplacent ceux du tableau.
- **Annuler** (`withUndo`) : supprimer, déplacer, dupliquer, redimensionner,
  enregistrer ou ajouter un graphique depuis la galerie propose « Annuler »
  dans un toast d'action — la copie d'avant la mutation est restaurée, un
  seul niveau.
- **Fermeture de l'éditeur** : avec des modifications non enregistrées,
  « Annuler », la croix ou Échap demandent confirmation avant de les perdre
  (`hide.bs.modal` + `snapshot` posé à l'ouverture) ; sans changement, la
  fermeture est immédiate.
- **Titre du graphique** : un titre écrit par l'utilisateur survit au
  changement de mesure, de regroupement ou de source (`titleTouched`, posé
  à l'ouverture quand le titre n'est celui d'aucune question) ; le titre
  venu d'une question de la galerie redevient automatique — il ne décrivait
  plus le graphique.
- **Aperçus de la galerie** : chaque question montre sa forme sur les
  données réelles, avec la période et les filtres du tableau
  (`thumbnailOption` de chart_echarts.mjs : ni texte, ni légende, ni
  interaction ; chiffre clé en texte ; « Aucune donnée pour l'instant » ou
  « Données indisponibles » sinon, carte grisée). Dessin à l'approche
  (`IntersectionObserver` sur le corps de la modale, démarré à
  `shown.bs.modal`), au plus ~12 ms par image ; instances libérées à
  `hidden.bs.modal`. L'élément de l'aperçu est celui qui est ajouté : son
  résultat est déjà dans le cache.
- **Recherche de la galerie** (`filterGallery`) : titre, description et
  mots-clés de la question (3ᵉ élément de `QUESTIONS` dans chart_labels.mjs,
  `data-keywords` de la carte, jamais affichés) — les noms usuels absents du
  texte : « matrice » pour les grilles D/T (nom des panneaux de la carte,
  2026-11-15). Casse, accents et ponctuation ignorés (« dt » trouve « D/T »),
  chaque mot requis.
- **Parcourir la galerie** (2026-11-15) : une soixantaine de questions
  défilaient sur deux colonnes. Fenêtre `modal-xl`, cartes de 220 px au
  moins (quatre par rangée en grand écran, trois vers 1 024 px). Recherche
  et rubriques dans une barre collante (`.stats-gallery-top`, `position:
  sticky` dans le corps qui défile) ; une pastille par rubrique avec son
  nombre de questions (`#statsGalleryNav`, `onGalleryNav`) fait défiler la
  section sous la barre (`scroll-margin-top` = hauteur de la barre, mesurée
  à `shown.bs.modal`) et met le focus sur sa première question. La
  recherche masque les pastilles des rubriques vides et recompte les
  autres. Les questions dont le tableau contient déjà le graphique portent
  « Déjà dans le tableau » (`questionsInDashboard`, dashboard_model.mjs :
  même source, mesure, regroupements, périodes, filtres, forme,
  présentation de comparaison et présence d'un objectif — titre, couleurs
  et taille ne comptent pas) ; elles restent cliquables (doublon voulu).
  Relevé E2E `gallery[].added`.
- **« Actualiser les données »** (`refreshData`, bouton à côté de
  « Filtres ») : relit trouvailles, DNF, caches posées, Mes poses, la liste
  des jeux et le jeu Évolution du tableau (les autres jeux au prochain
  passage) sans recharger la page — pour un import fait sur la carte
  entre-temps. Les préférences sont relues elles aussi, en forcé
  (`loadUserSettings({ force: true })` jette la promesse mémoïsée) : un
  réglage changé sur la carte — confidentialité des pseudos, sort des
  archivées sans date — s'applique sans recharger. Un échec des trouvailles
  garde les données affichées et le
  dit ; les autres sources suivent la règle « échec ≠ zéro ».
- **Détection des données périmées** (`GET /api/stats/data_revision`) : la
  page capture l'empreinte des données à chaque chargement ou actualisation
  réussis (`state.dataStamp`, un par chargement — chaîne opaque composée de
  la révision du jeu « carte » (db_meta.py), de la révision de la collection de logs, des
  révisions des jeux Évolution et de la signature des zones, trivial à
  produire : aucune construction de payload). Au retour sur l'onglet
  (`visibilitychange`) et au focus de la fenêtre — les deux seuls
  déclencheurs, debouncés à ~2 s, une vérification à la fois, jamais de
  minuteur — le client la relit et la compare (`watchDataFreshness` de
  stats_page.js) : une différence pose une pastille ambrée au coin du
  bouton (`#statsStaleDot`, `.stats-stale-dot` — cf. les `.subtab-dot` de
  la page carte), dont la bulle et le nom accessible disent « nouvelles
  données disponibles ». Le rechargement n'est JAMAIS automatique :
  l'utilisateur peut être en train d'éditer un graphique — la pastille
  invite, « Actualiser » agit, et elle disparaît au succès (ignorée, elle
  reste). Un échec de la vérification ne change rien. Relevé E2E
  `staleData` / `dataStamp` du snapshot.
- **Attente visible** (`whileBusy`) : changement vers un tableau Évolution
  dont le jeu n'est pas encore chargé (~3 s pour un jeu national au premier
  appel), actualisation — rien sous 200 ms, puis un message
  (`#statsBusy`) et la grille atténuée, non cliquable (`aria-busy`).
  L'écran de chargement nomme le jeu quand la page démarre sur un tableau
  Évolution (`#statsLoadingText`).
- **Réduire les animations** : `watchReducedMotion` suit
  `prefers-reduced-motion` ; `chartContext().reduceMotion` met les durées
  ECharts à 0 (`common` de chart_echarts.mjs) et coupe les défilements
  doux.

**Barrière** :
- `chart_spec.mjs` : `sourceFamily`, `sameSourceGroup` (même famille et,
  pour Évolution, même jeu) — `extraSources` n'admet que des sources du
  même groupe que `source`.
- `dashboard_model.mjs` : un tableau a un `kind` (`personal` /
  `evolution` + `dataset`) ; à la normalisation, un graphique d'une autre
  famille est écarté, un graphique Évolution d'un autre jeu rattaché au jeu
  du tableau (`rebindEvolution`). `dashboardSources` donne les sources
  proposées par l'éditeur ; la galerie filtre ses questions par famille
  (`questionFamily`) ; les questions Évolution sont écrites sur
  `evolution:1` et rattachées au jeu à la création (`itemFromQuestion` ›
  `dataset`).

**Dimensions et mesures par source** (`sourceDimensions`,
`sourceDistinctFields`, `sourceMeanFields`) : chaque source n'offre que ce
que ses données portent (attributs : trouvailles ; propriétaire :
trouvailles, DNF et Évolution ; cache et visiteur : Mes poses ; type de
log : tous les logs de Mes poses ; visiteur nouveau ou habitué : logs reçus
de Mes poses ; département : Évolution ; durée de vie : Évolution et caches
posées ; statut : Évolution, caches posées et Mes poses ; année de
publication : trouvailles, DNF, Évolution et Mes poses (année de pose) ;
zones : trouvailles, Évolution, caches posées et Mes poses ; taux de
favoris et de DNF : Mes poses, cf. « Mes poses enrichi »). Plusieurs sources : l'intersection. L'éditeur masque les
dimensions absentes, grise celles que la mesure exclut.

**Évolution : propriétaire, durée de vie, statut** (2026-11-29). La charge
du jeu porte le propriétaire (format v5 ; « [unknown name] » des exports
compte comme inconnu). `evolutionTables` écrit le jour de pose comme date
de « publication » des deux tables (année de publication, cohortes) et la
DURÉE DE VIE dans `age` / `ageDays` : de la pose à l'archivage — sur les
archivages, l'âge au jour de la ligne ; sur les publiées, jusqu'à
`endDay`, rien pour une cache encore active. Un archivage antérieur à la
pose est ramené à la pose, comme sur la carte (535 caches du jeu « France » :
elles comptaient −1 active entre les deux dates).
- `lifetime` : les 10 tranches de l'âge (« Le jour même » → « 15 ans et
  plus »), plus « Encore active » (`STILL_ACTIVE_KEY`) pour les publiées ;
  domaine fixe, ordinal (courbe possible). `mean:lifetime` = durée de vie
  moyenne des archivées, en années.
- `status` : « Encore active » / « Archivée » au dernier export (`endDay`
  connu ou non) — publiées seulement. Croisé avec l'année (empilé) : ce qui
  reste de chaque année de publication (question « Que reste-t-il de chaque
  année ? »). Les séries d'un domaine fixe gardent son ordre
  (`FIXED_CATEGORIES` de chart_spec.mjs).
- Ni l'un ni l'autre pour un stock de caches actives (toutes « encore
  actives ») : `allowedGroupBy` et `allowedSplitBy(…, measure)` les
  écartent.

**Évolution : cache et mois de publication** (2026-12). La dimension
`cache` est servie par les tables Évolution : le code GC est la clé de
groupement (une ligne par cache — comptez-la peu, mesurez-la : les
classements prennent `max` des relevés favoris / trouvailles / altitude,
questions « Les caches les plus favorisées / trouvées / hautes »). Le nom
affiché vient de la colonne `name` du format v7, portée par
`table.cacheNames` (code → nom) et FUSIONNÉE dans `state.cacheNames` —
Mes poses et chaque jeu Évolution apportent les leurs sans s'écraser
(une cache renommée est écrasée par sa nouvelle valeur ; une cache
disparue ne laisse qu'une entrée jamais affichée). `published_month`
(année × 100 + mois, avant mai 2000 = date corrompue ignorée) ouvre la
grille Jasmer de la zone — type « challenge » choisi d'office, domaine
fixe de tous les mois depuis mai 2000, les trous sont les cases à 0
(question « La grille Jasmer de la zone »).

**« Caches actives »** (`measure.op: 'active'`, caches posées et publiées
Évolution) : un stock lu à la fin de chaque case de temps, ou de la période
pour un total ou des catégories (`activeGroups` + `activeAt` : jours de
début et de fin triés, recherche dichotomique — rapide sur un gros jeu).
L'étendue d'une table court jusqu'à son dernier archivage. Un stock par
catégorie se CLASSE par ses caches actives à la fin de chaque période
(`rankCountsOf`, top N et ordre des séries), plus par ses lignes : un
poseur aux nombreuses caches archivées passait devant ceux qui en ont le
plus en place (même défaut sur les départements). Toutes les valeurs
restent, à zéro si aucune n'est active.

**Part trouvée hors carte** (2026-11-29 ; `found_share`, jeux Évolution) :
aussi en chiffre clé, au fil du temps et par catégorie (type, D/T,
propriétaire…), plus seulement en carte — `found_share` est sorti de
`ZONE_ONLY_OPS` et rejoint `STOCK_OPS`. Deux stocks par groupe
(`foundShareGroups`), lus au même jour par `foundShareAt` : la base (actives
à la date, ou toutes les caches posées pour `base: 'all'`) et les trouvées
— comptées dès ma première trouvaille (`found` = `foundDaysOf` des
trouvailles, passé par `computeResult`), ou dès la pose si la trouvaille
précède ; en base active, sorties des deux comptes à l'archivage, et
jamais comptées si trouvées après. Mêmes règles que les cartes, vérifié
jour par jour contre `createShareState` dans les deux bases
(`zone_share.test.mjs`). Pas d'anneau ni d'objectif : la projection d'un
objectif suppose un rythme de comptage, sans sens pour une part.

**Solde net** : publiées − archivées, par l'écart de deux sources
(`compare.layout: 'delta'`, barres bleues / rouges) — question « Solde net
chaque année » (et 12 derniers mois).

**Écart trié « par valeur »** (2026-11-29, `sortByDelta` de chart_query.mjs) :
par l'écart lui-même — ce que montrent les barres —, du plus grand gain à
la plus forte perte, « Autres » / « Inconnu » en fin ; avant, le tri suivait
le total des deux séries, calculé avant l'écart. Question « Les
départements qui gagnent ou perdent » (solde 12 mois, top 50, carte haute :
`height` d'une question, `itemFromQuestion`). Les autres questions du
bloc du 2026-11-29 n'utilisent que l'existant : jour de pose, saison des
archivages, pyramide (caches actives par année de publication — un stock
ne garde dans ce domaine que les années ayant des caches en place),
durée de vie moyenne par type, cartes des publications / archivages de
l'année.

**Bloc 2 (2026-11-29)** :
- `median` (mêmes champs que `mean`) : la valeur du milieu — cellule
  = liste des valeurs (`medianOf`). Durée de vie selon le type passée à la
  médiane (événements et caches très anciennes ne la tirent plus).
- Mise à l'échelle `share` (« En part de chaque case (100 %) ») : chaque
  valeur rapportée au total de sa case entre les séries d'une même période,
  une pile fait 100 % ; seulement avec une 2ᵉ dimension, une source, et une
  mesure qui s'additionne. Axe 0–100 %. Question « Le mélange des types au
  fil des ans ».
- `unfound` (« Pas encore trouvées », publiées Évolution) : caches en place
  à la date moins celles que j'ai trouvées — les deux stocks de la part
  trouvée en base active (`unfoundAt`) ; s'additionne (anneau possible),
  pas de carte. Rubrique « Ma couverture ».
- `survival` + axe `years_since` (`survivalQuery`) : une courbe par
  génération (année de pose, une « période » chacune : nom et couleur), la
  part encore en place N ans après la pose, donnée seulement quand TOUTE
  la génération a ce recul (fin de son année + N ans ≤ aujourd'hui).
  Événements écartés (`EVENT_TYPE_RE`, note sous la carte), générations de
  moins de 0,5 % du jeu (3 caches au moins) écartées, au plus 8,
  régulièrement espacées dont la plus récente (`spacedPick`). Caches posées
  ou publiées Évolution, une seule source, pas de 2ᵉ dimension. Pas de
  comparaison de périodes non plus : les séries sont les générations, le
  calcul ne lit qu'une période — `normalizeChartSpec` n'en garde qu'une et
  « Comparer à une autre période » est grisé (`nextComparePeriod` → null,
  comme pour `launch`).
  Mesuré sur 671 356 caches : 46 ms ; la plus ancienne génération retenue
  garde 34 % de ses caches au bout de 17 ans.

**Bloc 3 (2026-11-29) : relevés de l'export Évolution** (format v6 :
`favorites`, `finds`, `elevation`, `premium`, `challenge` ; colonnes de
toutes les tables, inconnues hors Évolution) :
- dimensions `premium`, `challenge` (oui / non), `elevation` (8 tranches,
  `ELEVATION_LIMITS`), `favorites` (7 tranches, `FAVORITES_LIMITS`) —
  domaine fixe, valeurs présentes seulement ;
- `mean` / `median` des favoris, trouvailles, altitude (`FIELD_DIMENSION` :
  proposés seulement si la source a la dimension) ; `sum` (favoris,
  trouvailles — s'additionne : anneau, %, part de chaque case) ; `max`
  (altitude, favoris, trouvailles) ;
- cartes : moyenne des trois relevés (`ZONE_MEAN_FIELDS` de zone_model) ;
- altitude affichée en mètres entiers ;
- rubrique « Popularité et terrain » (9 questions). Note de périmètre :
  « réimportez vos exports » quand le jeu n'a aucun relevé.

**Lot 3 (2026-12) : dernière trouvaille et PF%** (schéma v4, format v8 :
`last_found` en jours depuis l'origine — −1 = inconnu —, `fav_percent` en
réel arrondi au dixième à l'import ; colonnes omises si vides, comme les
autres relevés — les bases importées avant la v4 doivent être réimportées,
`meta.extras` compte aussi ces relevés) :
- `table.lastFound` (jour absolu, NaN si inconnue) alimente `since_last` :
  pour une cache Évolution, le compte part du dernier signe de vie —
  dernière trouvaille, publication si jamais trouvée (ailleurs : jour de
  la ligne, dernier log). La mesure s'appelle « Jours depuis la dernière
  activité » pour rester exacte sur les deux familles de sources.
  Question « Les caches endormies » (actives filtrées, par cache).
- `fav_percent` : dimension en 6 tranches (`FAV_PERCENT_LIMITS`, domaine
  fixe), mesures `mean` / `median` / `max` — le PF% n'est PAS recalculable
  des compteurs favoris / trouvailles (les favoris retirés comptent), il
  est importé tel quel. Tranches libellées sans lettre après « % »
  (« De 10 à 25 % ») : « % d » serait un marqueur de format Python pour
  babel, qui refusait la chaîne à la compilation. Questions « Les types
  les plus appréciés », « Quelle qualité ont les caches ? », « Où sont
  les caches de qualité » (carte, `zoneMeasureAllowed` étendu).

**« Toute la période » s'arrête à aujourd'hui** (le jour de l'export pour un
tableau Évolution, `dataToday`) : des événements annoncés à l'avance (pose
datée dans le futur : jusqu'en mai 2027 dans le jeu « France ») étiraient
l'axe de tous les graphiques Évolution de mois vides (`expandBase` de
chart_periods.mjs).

**Moyenne du stock** (`measure.op: 'active_mean'`, `field` : `age` — l'âge
du parc, en années —, `difficulty`, `terrain` ; mêmes sources que
« caches actives ») : chaque groupe garde ses jours de début et de fin
triés AVEC les sommes cumulées de la valeur dans ces deux ordres (jour et
valeur entière empaquetés dans un Float64Array trié : `MEAN_PACK`,
`sortedWithSums`), puis `activeMeanAt` lit la moyenne des actives à une
date en deux recherches dichotomiques. Pas d'anneau, de pourcentage ni de
carte ; « — » quand aucune n'est active. Mesuré sur 671 356 caches : âge
moyen mois par mois 67 ms, poseurs actifs (top 10) 160 ms, survie par
année 52 ms.

**Plusieurs sources dans un graphique** (`runChartQueries`) : chaque
source est calculée à part sur les mêmes périodes et la même étendue
(réunion des étendues), puis les séries sont réunies sur un axe commun.
Les plafonds sont choisis sur les comptages **réunis** des sources
(`sharedAxisCaps` : top N de l'axe et de la 2ᵉ dimension, étendue des
années de publication) — un plafond par source mettrait une valeur
« Autres » ici et principale là, affichée à zéro pour la première alors
qu'elle compte ; chaque source émet alors une série à zéro explicite pour
les valeurs de découpage qu'elle n'a pas. Séries nommées par source
(« Trouvailles / Trouvailles reçues »), couleur par position ; l'écart
d'un chiffre clé dit « par rapport aux trouvailles reçues ». Écart
possible entre deux sources sur une période.

**Mes poses enrichi** (2026-12-13, demande « beaucoup plus d'informations
sur ses propres poses ») — rien de nouveau à collecter : la charge de
`/api/poses/data` portait déjà les 13 types de logs, l'archivage et le
statut de chaque cache, la page n'en gardait que trouvailles, DNF et favoris.

- `poses.logs` : TOUS les logs des caches posées (publication, notes,
  alertes « besoin d'entretien », entretiens, désactivations, archivages,
  logs du relecteur, ceux du poseur compris). Dimension et filtre
  `log_kind` (codes de `POSES_LOG_KINDS`, libellés `LOG_KINDS` de
  chart_labels.mjs ; plafonnée en top N comme les types). Pas de lien
  « panneau vidéo » (`panelTarget` → null) : les panneaux de /poses n'ont
  pas cette source.
- Caches posées (`owned`) : `age` / `ageDays` = durée de vie, de la pose au
  dernier archivage (`tableFromRecords(…, { lifetimeToEnd: true })`, même
  règle que les publiées d'Évolution) → dimensions `lifetime`, `status`,
  moyenne et médiane `lifetime`. Position et zones servies par
  `build_owner_stats` (`lat`, `lon`, `zone_*` ; sans position, pays et
  région seuls) → cartes par zones.
- Logs reçus (`poses.*`) : chaque log porte les propriétés de sa cache —
  `published` (apparition : `published_year` = année de pose, `age` = âge
  au log), `endDay` (son archivage : `status` = statut actuel ; une
  désactivée compte active), position et zones (charge utile v3 :
  `zone_country`, `zone_region`, `zone_subregion` par cache, rattachées
  par `zones.get_index().assign` comme les trouvailles).
- `newcomer` (`poses.received`, `.dnf`, `.favorites`) : « new » pour le
  PREMIER log du visiteur dans la source (sa première trouvaille, son
  premier DNF, son premier favori), « returning » ensuite. Calculé sur
  l'indice de l'auteur, jamais sur le pseudo affiché (la confidentialité
  ne change pas les comptes) ; auteur inconnu = inconnu. Compter les
  lignes « new » = compter les nouveaux visiteurs. Pas sur `poses.logs`
  (« premier log » toutes sortes confondues n'y aurait pas de sens net).
- Taux (`RATE_FIELDS` de chart_spec.mjs) : moyennes d'un indicateur 0 / 100
  par ligne (`meanAccessor`), donc des pourcentages qui se découpent comme
  toute moyenne. `fav_rate` = part des trouvailles avec un point favori
  (colonne `fav` : 1 / 0 sur une trouvaille, −1 ailleurs) — sources
  `poses.received` et `poses.logs` ; `dnf_rate` = part des DNF parmi
  trouvailles + DNF (les autres logs sont ignorés) — `poses.logs` seule.
  Proposés par source (`RATE_SOURCES`), jamais en médiane (un 0 / 100 n'a
  pas de médiane utile), axe à partir de 0 (pas de `scale`), affichés en
  « 33,3 % » (`formatValue`, `valueUnit`). Le taux de favoris de
  geocaching.com se rapporte aux trouvailles Premium : l'export n'en dit
  rien, le nôtre porte sur toutes les trouvailles. Une cache à une seule
  trouvaille, favorisée, vaut 100 % : les classements par cache le
  montrent tel quel.
- Galerie : rubriques `poses` (enrichie : ce qui reste de chaque année,
  durée de vie, carte, logs par type, alertes et entretiens),
  `poses_visitors` et `poses_caches` ; `top_finders` et `top_caches` y
  ont été rangées. Le test « chaque question donne un graphique valide »
  vérifie désormais qu'aucune question n'est réparée en silence par la
  normalisation (mesure, regroupements, filtres, graphique).

**Mes poses, lot 2** (2026-12-13) — deux formes nouvelles :

- **Frise de vie** (`view.chart: 'lifeline'`, `lifelineOption` de
  chart_echarts.mjs) : par cache (`groupBy: 'cache'`), un comptage, une
  seule source de Mes poses (`allowedCharts` reçoit la source). Une ligne
  par cache sur un axe de dates (`type: 'time'`, millisecondes) : couloir
  neutre (`tokens.others`) plein en place, en tirets désactivée, estompé
  archivée puis désarchivée ; les logs de la période en points, une teinte
  par série (2ᵉ dimension, `seriesIdentity`). Données : `table.lifelines`
  (`posesLifelines` de chart_sources.mjs, tiré de `st` de la charge utile,
  même objet sur les quatre tables) et `result.lifeline` (`lifelineOf` de
  chart_query.mjs : `rows` alignées sur les clés, `events` par valeur de
  `splits`, fenêtre `from` / `to`). Ordre « naturel » = par apparition ;
  « Autres » (au-delà de `view.top`) n'est pas dessiné, la note le dit.
  « Toute la période » court de la première APPARITION (le premier log
  peut venir après) à aujourd'hui. Sans clic vers la carte
  (`clickTarget` → null), sans panneau vidéo, sans animation de vidéo
  (image fixe).
- **Courbes de lancement** (mesure `launch`, `launchQuery`) : axe
  `weeks_since_pub` ou `months_since_pub` (semaine / mois n après la
  publication, libellés « Semaine n » / « Mois n » ; ces axes ne servent qu'à
  cette mesure et ne sont jamais proposés en découpage ailleurs). Valeur
  d'une série à la case k = moyenne, sur ses caches qui avaient déjà k
  unités d'âge aujourd'hui, de leurs logs cumulés jusqu'à k — une série par
  cache (sa propre courbe), ou par propriété de cache (`LAUNCH_SPLITS` :
  type, année de pose, statut…), « Autres » = la moyenne des caches
  restantes. La période choisit les caches par leur PUBLICATION (toutes sur
  « toute la période », qui commence au premier log), avec tous leurs logs
  jusqu'à aujourd'hui. Une cache sans log retenu n'est pas dans la table :
  hors des moyennes. Présentation superposée seulement, ni ridge ni mise en
  avant ; valeurs à une décimale. Pas de comparaison de périodes : la
  période choisit les caches, le calcul n'en lit qu'une — `normalizeChartSpec`
  ramène `periods` à sa première entrée et « Comparer à une autre période »
  est grisé (`nextComparePeriod` → null) ; les cohortes se comparent par le
  découpage (`splitBy: 'published_year'`).
- Questions : `lifeline_caches` (rubrique `poses`, filtrée sur trouvailles,
  DNF, alertes et entretiens, découpée par type de log, top 50, XL / grande
  hauteur), `launch_caches`, `launch_generations`, `launch_types`
  (`poses_caches`).
- Caches homonymes : le nom affiché d'une cache de Mes poses est unique —
  deux caches de même nom sont distinguées par leur code, « Nom (GCXXXXX) »
  (`posesCacheLabels` de chart_sources.mjs, partagé par les tables et la
  frise). Sans cela la seconde manquait dans la frise et les deux
  fusionnaient dans la dimension `cache` (axes, filtres, matrices). Depuis
  la fiche d'une cache (ci-dessous), les clés sont les codes : le suffixe
  ne sert plus qu'au nom affiché.

**Mes poses, lot 3** (2026-12-13) :

- `first_find` (dimension et filtre, domaine fixe « ftf » / « later ») :
  la première trouvaille de chaque cache dans l'ordre des logs (jour puis
  log_id ; une trouvaille de bêta-test ramenée à l'apparition compte) ;
  rien sur les autres logs. Chasseurs de FTF = par visiteur, filtré sur
  « ftf ». Le FTF de geocaching.com est une convention de joueurs (premier
  à signer le carnet) : le nôtre est le premier LOG de trouvaille.
- `ftf_delay` (moyenne / médiane, en jours) : âge de la cache sur sa ligne
  « ftf » — une valeur par cache. Sources `poses.received` et `poses.logs`
  (`RATE_SOURCES`), axe à partir de 0.
- Mesure `since_last` : jours entre la dernière ligne de la case et la fin
  de la période (aujourd'hui pour « toute la période », comme une série en
  cours). Au total ou par caractéristique, jamais sur un axe de temps.
  « Mes caches endormies » = par cache, filtre `status: ['active']`.
- Filtre `status` (encore en place / archivée, d'après `endDay`) : toutes
  les sources qui ont des fins — il apparaît aussi dans les tableaux
  Évolution (caches publiées), masqué ailleurs (une seule valeur).
- `loyalty` (dimension ordinale, domaine fixe) : tranche du nombre de
  caches DIFFÉRENTES de la source sur lesquelles l'auteur a un log
  (`LOYALTY_LIMITS` de chart_sources.mjs : 1, 2, 3–5, 6–10, 11–20, 21–50,
  51+), calculée sur tout l'historique de la source à la construction de
  la table — pas sur la période ni les filtres. « Visiteurs différents »
  par tranche = la répartition de la fidélité.
- Grille croisée par cache ou par visiteur (`splitBy` `cache` / `finder`,
  forme `heatmap`, une seule grille) : une ligne par valeur jusqu'au
  `view.top` de la vue — la palette ne la borne plus (`oneRowEach` de
  runChartQuery) ; ailleurs, toujours MAX_SERIES séries.
- Tableau tout prêt : `defaultDashboard({ template: 'poses' })` →
  `DEFAULT_POSES_QUESTIONS`, ordonnées pour des rangées pleines de 12
  colonnes ; choix « Mes caches posées » de la fenêtre « Nouveau tableau
  de bord » (`#statsNewKindPoses`, nom proposé « Mes poses »), un tableau
  de la famille personnelle.
- Questions : `caches_matrix` (rubrique `poses`), `collectors`, `loyalty`,
  `ftf_hunters` (`poses_visitors`), `ftf_delay_total`, `ftf_delay_caches`,
  `sleeping_caches` (`poses_caches`).

**Fiche d'une cache** (2026-12-13, demande « les statistiques d'une seule
cache ou d'un groupe ») — Mes poses d'abord :

- **Une cache = son code GC.** La dimension et le filtre `cache` ont pour
  valeurs des codes (`posesCacheKeys` de chart_sources.mjs ; une cache sans
  code garde son libellé comme clé) : un renommage ne casse aucun filtre
  enregistré, deux homonymes ne se mélangent jamais. Le nom vient de
  `table.cacheNames` (code → libellé, même objet sur les quatre tables
  Mes poses), repris par `setTable` dans `state.cacheNames` et lu par
  `makeLabels({ cacheName })` : nom seul sur les axes, « Nom · GCXXXXX »
  dans les filtres (recherche par nom ou par code) et les infobulles
  (`cacheLabel`, `withCode`). `table.lifelines` est indexée par code
  (`name` dans chaque vie). Le filtre compare `table.code` (filterMask) :
  il vaut pour TOUTES les sources — sur les trouvailles ou les DNF, une de
  mes caches donne honnêtement zéro.
- **Tableau « Une de mes caches »** (fenêtre « Nouveau tableau de bord »,
  `#statsNewKindCache`, grisée sans logs de mes caches) :
  `defaultDashboard({ template: 'cache', caches })` pose `focus:
  { caches: [codes] }` et les 15 questions de `CACHE_SHEET_QUESTIONS`
  (chiffres clés, frise en hauteur normale, rythme, cumul, logs par type,
  saisons, visiteurs ; une entrée objet retouche taille ou hauteur). Créée
  sur la cache du log le plus récent (`latestCache`, cache_sheet.mjs).
  Questions ajoutées pour elle, utiles aussi sur toutes les caches :
  `received_total`, `dnf_received_total`, `received_progress`,
  `logs_kinds`, `last_find_since`.
- **`focus` s'ajoute aux filtres de chaque graphique**, propres compris
  (`effectiveQueryOptions` : `cache` posé par-dessus) — sans cela, la frise
  (filtrée sur des types de logs) et toute question à filtres propres
  montraient toutes les caches. `dashboardFilters(dashboard)` donne les
  filtres effectifs du tableau (note des données, en-tête des images,
  détail d'un graphique). Tableaux personnels seulement ; gardé par la
  duplication, l'export et l'import. Aucun code = toutes les caches.
- **Sélecteur** (`#statsCacheSheet` sous la barre,
  stats_page_cache_sheet.js) : Tom Select des caches de `cacheSheetChoices`
  (cache_sheet.mjs, pur : toutes les caches de la frise, même sans log
  retenu, triées par nom, avec leurs logs et « archivée »). Une cache à la
  fois (en choisir une autre la remplace) ; « Réunir plusieurs caches »
  (`#statsCacheSheetSeveral`, coché d'office avec plusieurs codes
  enregistrés) en ajoute — décoché, la première reste. Reconstruit
  seulement si les caches proposées, la sélection ou le mode changent.
  Piège : détruire le Tom Select AVANT de remplacer les options — sa
  destruction remet le contenu du `<select>` de sa création et effaçait la
  sélection. Note des données de la fiche : « n trouvailles reçues · n
  logs » de la sélection. Relevé E2E `dashboard.focus`.
- **Ouvrir la fiche d'ailleurs** (étape 3) : `focusCacheSheet(code)`
  (stats_page_dashboard.js) choisit la fiche — l'active si c'en est une,
  sinon la première du document (`sheetDashboardFor`), sinon une fiche
  créée (refus au-delà de `MAX_DASHBOARDS`) —, la passe sur cette seule
  cache (mode « plusieurs » coupé) et l'active ; un toast prévient si la
  cache n'est pas dans les logs importés.
  - Clic sur un graphique « par cache » (`chartOpensCache` : regroupé ou
    découpé par cache, hors chiffre clé, grilles, radar ; cache cliquée par
    `cacheOfTarget`, jamais « Autres ») : confirmation « Ouvrir la fiche »,
    puis `openCacheSheet` avec « Annuler » (tableaux et actif d'avant
    rendus, fiche créée retirée). Ces graphiques n'étaient pas cliquables
    (la carte ne montre que les trouvailles). La frise porte `keyIndex` sur
    chaque couloir et chaque log : `clickTarget` en tire la cache.
  - Lien d'entrée `/stats?cache=GCXXXX` (`entryCacheCode`, insensible à la
    casse) : lu par `loadPage` après le chargement du document, puis retiré
    de l'adresse (`history.replaceState`) — un rechargement ne refait rien.
    Posé par la bulle d'une cache de la carte Mes poses
    (`posesCacheStatsLink`, poses_data.js) et par celle d'une cache posée
    de la carte principale (`ownerStatsLinkHtml`, mapgl.js), classe
    `.gc-popup-stats-link`.

**Plusieurs tableaux de bord** (avancé du lot 5) : menu à côté du nom
(changer, « Nouveau tableau de bord… », supprimer — pas le dernier),
pastille « Évolution · <jeu> », fenêtre de création (famille, jeu, nom
proposé, « Commencer avec des graphiques prêts »).

Depuis le 2026-11-15, le **titre est le bouton du menu** (`#btnStatsDashboards`,
`.stats-dashboard-toggle`) : nom, « n tableaux » quand il y en a plusieurs
(`#statsDashboardCount`), chevron, fond au survol — un petit chevron seul
passait inaperçu. Bootstrap cherche le menu à côté de son bouton (ou dans
son parent direct) : le bouton ne peut pas être dans le `<h1>`, qui reste
pour les lecteurs d'écran (`#statsDashboardHeading`, `visually-hidden`,
même texte). Marge négative sur le conteneur, pas sur le bouton : avec son
`max-width: 100%`, elle recoupait le nom de 8 px. Menu : tableaux, créer /
dupliquer, puis **Importer et Exporter (fichier) côte à côte** (l'export
reste aussi dans « Exporter », avec les autres sorties), puis supprimer.
À l'impression, chevron et compte sont masqués, le nom reste.

## Retour à la carte (lot 6)

### Évolution : une date → la carte du jeu en pause (2026-11-29)

La page Évolution n'a pas de sélection persistée : pas de carte filtrée,
mais un graphique Évolution dans le temps (année, trimestre, mois,
semaine, jour, et jour / semaine / mois de l'année d'une comparaison) ouvre
`/evolution?dataset=<id>&at=<date>` — le jeu du graphique, aperçu en pause
au DERNIER jour de la case cliquée, borné à la période et à `dataToday`
(`evolutionLinkFor`, chart_map_link.mjs, pur ; la date suit la valeur
lue, « Toute la période » finissant au dernier événement). Même lien
d'entrée que les zones (`zoneLinkUrl`), lu par `initEvolutionPage` puis
`applyEntryLink` (init.js). Le solde net (écart) se clique aussi.
- Une catégorie (type, département, poseur…) ne propose que « Filtrer ce
  tableau » (`dashboardScope`) ; une date, les deux. `chartClickable`
  (stats_page_cards.js) : Évolution hors chiffre clé, chaleur, radar, si
  la dimension est de temps ou filtrable (`scopeFilterable`, partagé avec
  `clickHint` : « Cliquer : filtrer le tableau » pour une catégorie).
- Date hors de la plage d'animation de la page : le saut s'arrête au bord
  (`seekAnimationToDate`) ; `applyEntryLink` le dit par un toast et note
  `mygcflowEntryLink.outside` (relevé E2E) — vaut aussi pour les zones.

### Clic sur une valeur → carte filtrée

- `clickTarget(result, spec, params)` (chart_echarts.mjs) : l'événement
  `click` d'ECharts → `{ seriesIndex, keyIndex }` (barre / point :
  `dataIndex` ; part d'anneau : `keyIndex` posé sur la donnée ; case du
  calendrier : sa date ; écart : la case, lue sur la 1ʳᵉ série —
  seulement cliquable pour Évolution, cf. ci-dessous). Chaleur, radar :
  rien.
- `mapSelectionFor(...)` (chart_map_link.mjs, pur) : la sélection
  `filtersSelection` de la page carte (même forme que
  `collectSelectedValues`, ui.js) ; une clé absente garde le défaut « tout
  coché ». Dates : la période de la série ∩ la clé (temps absolu :
  `timeKeyBounds` ; « depuis le début » : `series.dates` ; cases d'une année
  : `cyclicBounds`, seulement dans une période d'une année civile) ;
  « Toute la période » n'écrit pas de dates. Catégories : type, taille, D,
  T, D/T, pays (`countries` — « Non renseigné » non cliquable), propriétaire,
  attribut, année de publication ; la série découpée et les filtres du
  graphique s'ajoutent (intersection). La sélection écrite porte
  `filterVersion: 2` (listes des valeurs cochées, vide = neutre) ; si
  l'intersection vide l'une d'elles, le lien est annulé (null) plutôt que
  d'ouvrir la carte entière.
- Pas de lien (null) : autre source que les trouvailles, « Autres » /
  « Inconnu », dimension ou filtre sans équivalent carte (jour de la
  semaine, âge, région, cache, visiteur, années de publication non
  contiguës). `chartLinksToMap(spec)` décide du curseur.
- « Filtrer ce tableau » (`dashboardScope`, stats_page_links.js) : proposé
  à côté du lien quand la valeur a un équivalent en filtres / période du
  tableau — sauf sur une grille de défi (2026-11-15) : filtrer sur la case
  cliquée réduisait la grille à cette seule case. Le toast permet
  d'annuler ; ensuite, la croix de la pastille du filtre.
- Aide d'infobulle (2026-11-15) : rien n'annonçait le clic. `clickHint`
  (stats_page_links.js) donne « Cliquer : filtrer le tableau ou voir sur la
  carte » (même règle que `dashboardScope`, sans la valeur cliquée),
  « Cliquer : voir sur la carte » (grille de défi, dimension sans filtre)
  ou « … voir cette zone sur la carte » (carte par zones) ;
  `withClickHint` (chart_echarts.mjs) l'ajoute au bas du formateur
  d'infobulle, une infobulle vide restant vide. Seulement dans une carte du
  tableau (`renderChartInto` : `host.closest('.stats-card')`) — en
  présentation et dans l'aperçu de l'éditeur le clic n'agit pas, le curseur
  y reste normal.
- Géocaches / Labs ne sont pas dans la sélection mais dans la préférence
  globale `main_discovery_sources` : `discoveryModeFor` donne le mode à poser
  (un type de cache ou une taille désigne les géocaches, « Adventure Lab »
  les Labs ; sans contrainte, tous les types présents). La page la change
  par `PUT /api/settings` seulement si nécessaire.
- Confirmation (« ses filtres actuels seront remplacés ») puis
  `localStorage.filtersSelection` et navigation vers `/`.

### Sens inverse : « Reprendre les filtres de la carte »

Bouton de la fenêtre Filtres (masqué pour un tableau Évolution et sans
trouvailles). `filtersFromMapSelection(selection, { table, discovery })`
(chart_map_link.mjs, pur) lit `localStorage.filtersSelection` avec les
règles de la carte (bdd.js › `filterFeaturesClientSide`) et la préférence
`main_discovery_sources` (relue par `GET /api/settings` au clic) :

- type, taille, D, T : listes inclusives (`filterVersion: 2`) — vide = pas
  de filtre. Taille, D, T, propriétaires et attributs ne s'appliquent pas
  aux Labs sur la carte : une restriction les écarte ici (signalé) ;
- pays / régions : valeurs cochées ; les anciennes clés `*_excluded` d'une
  sélection pré-v2 sont lues en exclusions sur l'offre courante ;
  « Non renseigné » gardé par la carte n'a pas d'équivalent (signalé) ;
- dates de trouvaille → période `range` du tableau, proposée par une case
  cochée ; dates de pose → années de publication si elles tombent sur des
  années entières (sinon signalé) ;
- recherche texte : sans équivalent (la page n'a pas les noms), signalée ;
- un critère qui ne retire aucune trouvaille n'est pas repris : les bornes
  restées au défaut sont persistées `null` — absentes de la sélection,
  elles ne filtrent rien, pas même les dates de pose.

Le formulaire est rempli, rien n'est appliqué avant « Appliquer » ; ensuite
un toast propose « Annuler » (filtres et période d'avant). Compte rendu
`#statsMapFiltersReport` (`data-state` none / taken / empty) ; « Tout
effacer » le retire avec la période proposée.

### Envoyer en panneau vidéo

- `panelFromSpec(spec, { title, periods, filters })` (chart_panel_link.mjs,
  pur) → `{ list, page, panel, dropped }` ou `{ error }`. Source → liste :
  trouvailles / DNF / caches posées → `stats.panels` (`options.source`),
  Mes poses → `stats.poses_panels`, Évolution → `stats.evolution_panels`
  (`options.counted` : `placed`, `archived` pour la source « archivées »,
  `active` pour la mesure « caches actives »).
- Forme : barres / anneau / radar → panneau `bar` / `donut` de la même
  dimension (mois de l'année → `month`) ; mois (axe de temps) → grille
  `finds_ym` ; D/T → grille `dt` ; calendrier → grille `activity` ; courbe
  ou aire sur le temps → `line` (`cumulative`, ou `actives` / `placees` /
  `archivees`) ; chiffre clé → `counter`. Orientation, nombre d'éléments,
  tri, palette repris. Refus : plusieurs sources, mesure autre qu'un
  comptage, dimension sans panneau (trimestre, année de publication…).
- Un panneau compte au fil de l'animation, avec les filtres de la carte :
  période, filtres et découpage du graphique ne suivent pas (`dropped`, dit
  dans la confirmation). Ajout par `GET` puis `PUT /api/settings {stats:
  {<liste>: [...]}}`, refusé au-delà de `STATS_MAX_PANELS`.

### Vidéo animée

- `chart_video.mjs` (pur) : `chartAnimates` (barres / courbes / aires sur
  un axe de temps ou les cases d'une année, mais aussi les formes sans axe
  de temps — `SWEEP_CHARTS` : anneau, grille, calendrier, défi — révélées
  dans l'ordre de leurs clés ; jamais d'écart, ni carte, ni radar),
  `revealProgress`
  (linéaire puis pause sur le graphique complet : `VIDEO_HOLD` = 15 %
  de la durée, avec un plancher `VIDEO_HOLD_MIN_MS` = 2 s),
  `revealResult` (clés atteintes pleines, la clé en cours grandit — barre,
  part d'anneau qui balaie, case qui monte en intensité —
  ou glisse depuis la précédente — courbe), `valueMax` / `niceCeil` /
  `lockOption` (échelle figée, plus de glissière ni d'animation ECharts ;
  les formes sans axe de valeurs n'ont pas de borne à figer).
- stats_page_video.js › `videoPainter` : une instance ECharts hors écran, mise en
  page comme une fenêtre de 540 px de haut puis dessinée en pleine
  définition (`devicePixelRatio`), recopiée dans un canevas avec le titre et
  la clé atteinte (« juin »). `captureStream(30)` + `MediaRecorder` (WebM
  VP9/VP8) en temps réel ; `fixWebmDuration` ; `POST
  /process_recorded_video` (`slowdown` 1) puis `/tasks/<id>` → MP4 dans le
  dossier des vidéos, aperçu `/download_video/<f>?inline=1`. Délestage
  mémoire (`video_stream.mjs`, le module de la carte) : les fragments
  partent au serveur au fil de l'eau (`openVideoStream`,
  `POST /video_stream_begin|append`) plutôt que de s'accumuler — ~200 Mo
  pour un tableau de 20 écrans à 8 Mbit/s —, puis `finishVideoStream`
  demande le remux (`POST /video_stream_finish` → `raw_*.webm`, répare la
  durée, `fixWebmDuration` n'est pas joué) et la conversion désigne le
  brut par son nom (`recorded_file`, pas de champ `video`). `begin` en
  échec → accumulation en mémoire comme avant ; `drain`/`finish` en échec
  → pas de blob de repli (fragments perdus : erreur, retour aux réglages,
  `abort`). Annulation : `releaseVideo` et la sortie de boucle avortent le
  flux (`POST /video_stream_abort`). Repli WebM en chemin flux : le brut
  est servi par `/recorded_video/<f>` (Range, `download` honoré), pas
  d'objectURL. Le fichier
  étant déjà écrit, « Afficher dans le dossier » (`POST /reveal_video`)
  est l'action principale de l'étape finale ; « Enregistrer une copie »
  (`<a download>`) n'en fait qu'une copie dans Téléchargements. Échec
  serveur : le WebM brut, téléchargeable — rien n'est sur disque, la
  copie redevient alors l'action principale (seule issue) ; la note de
  la fenêtre affiche le motif (première ligne
  de l'erreur, bornée) et rappelle que la musique choisie, mixée pendant
  la conversion, n'y est pas incluse. Onglet masqué pendant la prise :
  `visibilitychange` met le `MediaRecorder` en pause et l'horloge est
  gelée (`watchRecordingVisibility`) — le temps masqué est exclu du
  fichier, la vidéo reste continue ; si `pause()` est refusée (vieux
  navigateur), la note de fin prévient qu'elle peut être saccadée.
  La barre couvre les deux étapes sans repartir à zéro : l'enregistrement
  0 → 70 % (statut avec compte à rebours « reste ~N s »), puis la
  conversion 70 → 100 % (`RECORD_SHARE`, même découpage que la carte).
  Fermer la fenêtre pendant
  l'enregistrement ou la
  conversion (Échap, croix, « Annuler ») demande confirmation
  (`showConfirmation`, `confirmVideoClose` sur `hide.bs.modal`, annulable)
  ; confirmée, elle appelle `POST /tasks/<id>/cancel` pendant la
  conversion : ffmpeg est tué à la prochaine ligne de progression et le
  MP4 partiel supprimé. À l'étape finale, « Modifier les réglages »
  ramène à l'étape de préparation sans fermer la fenêtre (`editVideo` :
  aperçu et blob de repli relâchés, la vidéo produite reste dans le
  dossier des vidéos).
- « Aperçu » (`previewVideo`, phase `preview`) : la même animation jouée
  dans la fenêtre, sans `MediaRecorder` ni conversion — rendu identique,
  visuel seul (la musique, mixée serveur, n'est pas jouée). « Arrêter
  l'aperçu » (`previewStop`) ou la fin naturelle (toast « rien n'a été
  enregistré ») ramènent aux réglages ; la fermeture de la fenêtre reste
  libre (`confirmVideoClose` n'intercepte que la phase `recording`).
- Textes trop longs (titre, repère d'axe, légendes, record/objectif) :
  tronqués avec « … » par `ellipsize` (chart_video.mjs) — le 4ᵉ argument de
  `fillText` compresserait les glyphes au lieu de tronquer. Le chiffre clé
  géant et le nom du tableau sont réduits (`fitFontSize`, plancher) plutôt
  que tronqués. En-tête d'une image (2026-11-15) : le repère de l'axe
  atteint (« septembre 2024 », en haut à droite) avait une largeur fixe de
  6 × la taille du titre — en gras et plus gros, un libellé mois + année n'y
  tenait jamais et l'année sautait, quel que soit le format (tout est
  proportionnel à la définition). `headerLayout` (chart_video.mjs) réserve
  la place du plus long des repères, mesuré une fois (le titre ne bouge pas
  d'une image à l'autre), au plus 45 % de la largeur — davantage si le
  titre, court, laisse la place ; le titre prend le reste. Repère daté
  (« mai 2019 », « T2 2019 », « 4 janv. 2019 ») : `splitHead` sépare
  l'année, posée à gauche sur un x fixe (ses chiffres n'ont pas tous la
  même largeur — alignée à droite elle bougerait) ; le début, aligné à
  droite contre elle, est seul à défiler et seul raccourci si besoin — l'année
  ne bouge et ne disparaît jamais. Format étroit (portrait) : si le plus
  long repère ne tient pas, sa taille est réduite une fois pour toute la
  vidéo (plancher 70 %) plutôt que de couper le mois. Repères à gabarit
  commun (grille D/T : « D1 / T1 » … « D4,5 / T5 », semaines « S1 » …) :
  `headSlots` sépare le texte fixe des nombres ; « D » et « / T » restent
  en place, chaque nombre calé à gauche d'une case large comme sa plus
  large valeur — le libellé aligné à droite faisait tout bouger, illisible
  (même réduction de taille si besoin). Autres repères (une catégorie, un
  mois en toutes lettres) : un seul texte, comme avant.
- Anneau révélé part après part : sa place et sa légende sont celles du
  résultat complet dès la première image (`ctx.layoutResult`, lu par
  `donutOption` ; part à venir = '-', ni secteur ni étiquette) — il
  naissait centré sans légende puis glissait à gauche à l'arrivée de la
  deuxième part (2026-11-15).
- Échelle (`videoScale`, chart_video.mjs) : écrans mis en page comme sur
  540 px de côté (le plus petit), puis agrandis à la définition — sauf le
  portrait, regardé en plein écran sur un téléphone, mis en page sur 432 px
  de large : textes 25 % plus grands (même taille en pixels qu'en carré
  auparavant, 1 080 px de large dans les deux cas). Tailles réduites par
  `fitFontSize` arrondies vers le bas : arrondi au plus proche, 97,97 → 98 px
  dépassait d'une fraction de pixel et le nom du tableau, réduit pour tenir,
  finissait par « … » (2026-11-15).
- Formats `VIDEO_SIZES` (1280×720, 1920×1080, 1080×1080, portrait
  9:16 1080×1920 pour Stories/Reels/Shorts), durées 6 à 30 s.
- Réglages de la fenêtre mémorisés dans le navigateur (localStorage
  `statsVideoPrefs` : format, durée du mode graphique et durée par
  graphique du mode tableau — axes indépendants —, musique de
  bibliothèque, volume et fondus de la musique, calage sur la musique) :
  préférence
  d'interface locale non synchronisée serveur,
  comme `PNG_SCALE_KEY` pour l'export PNG. Un fichier de l'ordinateur y
  entre par sa copie : une fois celle-ci dans les musiques récentes, la
  préférence porte `lib:<copie>` (restaurable à l'ouverture suivante).

### Vidéo du tableau entier, musique

« Créer la vidéo du tableau… » (menu « Exporter » de la barre d'outils) :
la même fenêtre
que la vidéo d'un graphique (`state.video.mode` : `chart` / `dashboard`),
le même enregistrement en temps réel et la même conversion serveur.
Comme les deux sorties image, l'entrée est grisée sur un tableau vide, la
raison (« Ce tableau de bord est vide. ») en bulle de la ligne de menu —
un bouton disabled ne montre pas sa propre bulle, elle vit sur le `<li>`
(`menuButton`). Le toast « Aucun graphique à mettre en vidéo. » d'
`openDashboardVideo` reste un filet pour un état périmé.

- Déroulé (`videoMoment`, dashboard_video.mjs) : ouverture de 3 s (image
  choisie, nom du tableau, période ; le nombre de graphiques n'y est plus
  annoncé), puis un écran par graphique
  (4, 6, 8 ou 10 s, durée totale annoncée), chacun en fondu (0,5 s) ;
  l'animation occupe 70 % de l'écran, le graphique complet reste ensuite.
  Après le dernier graphique, la vidéo se referme sur la carte de titre
  (bookend, `OUTRO_MS` = 3 s, même `introPainter` que l'ouverture) si la
  case « Terminer sur l'écran d'ouverture » (`#statsVideoOutro`,
  `video.outro`, persistée `outro`, cochée par défaut) l'est ; sinon elle
  s'arrête sur le dernier graphique (`videoMoment`/`dashboardVideoDuration`
  prennent un drapeau `outro`, propagé par `makeDashboardPainter` ; le
  calage sur la musique ne retire alors que l'ouverture).
  Diapositives : celles de la présentation (`presentSlides`).
- Image d'ouverture (`#statsVideoImage`, mode tableau) : « Sans image » ou
  une image de la bibliothèque de l'onglet Images (`GET /api/images`, nom
  d'origine affiché) ; « Parcourir… » envoie le fichier dans cette
  bibliothèque (`POST /api/images`, même normalisation et mêmes refus que
  l'onglet Images). Servie par `/api/images/<fichier>` (même origine : le
  canevas reste exportable), décodée dès le choix (`video.image.ready`,
  attendu avant l'aperçu et la prise) ; illisible → choix défait et toast.
  Persistée par son nom de fichier (`statsVideoPrefs.image`, empreinte du
  contenu) ; retirée de la bibliothèque depuis → « Sans image ». Dessinée
  au-dessus du nom, dans 60 % de la largeur × 30 % de la hauteur
  (proportions gardées), le bloc image + nom + période centré
  verticalement ; l'image monte avec le texte.
- Choix des écrans (fenêtre, mode tableau seulement) : la liste « Écrans »
  (`#statsVideoSlidesList`, `renderVideoSlides`) montre les graphiques du
  tableau, chacun avec une case (exclure — `state.video.excluded`, Set
  d'ids) et des flèches Monter / Descendre (`video.slides` porte
  l'ordre). Le total annoncé ne compte que les graphiques cochés
  (`includedSlides`) ; aucun coché → « Cochez au moins un graphique. » et
  « Créer » / « Aperçu » grisés. Choix propres à l'export, non persistés
  (le tableau change d'une vidéo à l'autre).
- Écrans (`slidePainter`) : barres / courbes / aires sur un axe ordonné
  révélées au fil de l'axe (`videoPainter`, comme la vidéo d'un
  graphique), anneau et grilles révélés dans l'ordre de leurs clés (parts
  qui balaient, cases qui se remplissent — même `revealResult`, la clé en
  cours croît comme une barre) ; chiffre clé qui compte de 0 à sa valeur
  (`countUp`) puis sa période, son record ou son objectif ; seules la carte
  et le radar restent entiers dès la première image (`reveal: false`).
- Musique, pour les deux modes : aucune, une des musiques récentes de la
  carte (`recording.audio_recent` / `audio_file` — libellé et bornes du
  passage repris de `audio_file_name` / `audio_start_seconds` /
  `audio_end_seconds` —, envoyée par son nom dans `audio/`), ou un
  fichier de l'ordinateur ; bouclée si elle est plus courte (le motif
  bouclé respecte les bornes [start, end]), fondue à la fin
  (`musicFields(music, { fadeOut, fadeIn })` → `audio_fade_out`,
  `audio_fade_in` seulement si non nul). Le fichier de l'ordinateur se
  choisit par le bouton « Parcourir… », hors du select (une option de
  select s'ouvrirait aussi au passage des flèches clavier) : son choix
  pose l'option `upload` en fin de liste. Le choix
  est vérifié tout de suite plutôt qu'après l'enregistrement : un fichier
  de l'ordinateur est envoyé d'emblée (`/upload_audio`, en tâche de fond
  — la conversion attend `music.ready` puis envoie le nom de la copie en
  champ `audio`, ou le blob si l'envoi a échoué), puis la copie — ou le
  nom d'une récente — est sondée (`POST /api/audio/check`, sonde ffmpeg
  `capture.probe_audio` : durée + présence d'un flux « Audio: »). Un
  fichier illisible est refusé dès le choix (toast + retour à « Sans
  musique »), une récente absente (404) est défaite de même ; un échec
  réseau de la sonde ne retire rien — l'export tranchera. Les
  avertissements de la tâche de conversion (`result.warnings`, ex.
  musique introuvable → vidéo sans musique) terminent la note de
  l'étape finale et sont chacun répétés en toast. Un fichier choisi
  rejoint les musiques récentes (`rememberUploadedMusic`, en tête —
  `audio_file`, la musique courante de la carte, n'est pas touché) :
  référencée, sa copie n'est plus balayée ; le choix est mémorisé
  (`statsVideoPrefs` porte alors `lib:<copie>`) et le prochain export n'a
  plus à renvoyer le fichier. Les enchaînements assemblés sur la carte
  (`entry.playlist` ≥ 2 morceaux, aussi pour la courante via
  `audio_playlist`) sont listés « Enchaînement : A + B » — repli sur les
  noms des morceaux (`playlistDisplayName`) quand `name` manque, sinon le
  nom technique `enchainement-<empreinte>.flac` s'afficherait ; la bulle
  de l'option liste les morceaux — et le fichier mix, sondé comme un
  autre, se choisit, s'écoute et se cale comme une musique seule.
- « Écouter » (`toggleMusicListen`) joue la musique choisie dans un
  `Audio` dédié (un seul à la fois, à la borne `start` du passage et au
  volume réglé) ; le bouton bascule « Écouter » ⇄ « Arrêter »
  (`aria-pressed`, spinner pendant la résolution). Source : le blob pour
  un fichier de l'ordinateur (`objectURL`), `/audio/<nom>` pour la
  bibliothèque ; à l'erreur native, repli sur la version lisible du
  serveur (`POST /api/audio/playable` → FLAC dans `audio/` — un .wma ne
  joue pas sous Chromium ; la copie d'un fichier choisi est retrouvée via
  `music.uploaded` une fois `music.ready` résolu). Un « unreadable »
  défait le choix comme la sonde. L'écoute s'arrête à un changement de
  musique, à la fermeture et au départ prise/aperçu ; l'objectURL est
  révoquée et les écouteurs retirés. Réimplémenté localement :
  `music_track.js`/`ensurePlayableMusic` importeraient `index.js` (tout
  le graphe de la carte), interdit sur cette page.
- Indication sous le select (`updateMusicInfo`, `#statsVideoMusicHint`) :
  sans musique le texte générique ; avec une durée sondée, « Musique m:ss
  · vidéo m:ss : effet » — « jouée une fois » (±5 %), « bouclée ~n fois »,
  « coupée avec fondu à m:ss » ou « la vidéo suit la musique » quand la
  durée est calée —, où la fenêtre utile est
  `(end || duration) - start` et la durée de la vidéo celle du mode.
- Bloc des réglages (`#statsVideoMusicOptions`, affiché avec la musique) :
  curseur de volume (initialisé depuis `statsVideoPrefs.musicVolume`,
  sinon le volume effectif de la carte `recording.audio_volume`, sinon
  1 — envoyé en `audio_volume`, borné serveur), fondu d'entrée (0–30 s,
  défaut 0) et de sortie (0,5–30 s, défaut 2). Les trois valeurs sont
  persistées dans `statsVideoPrefs` (`musicVolume`, `musicFadeIn`,
  `musicFadeOut`) et relues à l'ouverture ; les contrôles ne sont
  re-remplis qu'au premier affichage et à un changement de musique
  (`optionsSynced`), pas à chaque appel — une saisie en cours n'est pas
  écrasée. « Reprendre les réglages de la carte »
  (`takeMapMusicSettings`, `GET /api/settings`) applique aux trois
  contrôles `recording.audio_volume` et les fondus
  (`audio_fade_in[_seconds]`, `audio_fade_out[_seconds]`) puis les
  persiste (`saveMusicPrefs` — écriture partagée des réglages musique) ;
  échec : toast « Réglages de la carte illisibles. »
- « Caler la durée sur la musique » (`statsVideoFitMusic`,
  `video.fitToMusic`, persisté `fitToMusic`) : la case n'est proposée
  qu'avec une durée sondée (`music.duration`, `disabled` sinon).
  Cochée, `#statsVideoDuration` est figée (sa valeur survit au
  décochage) et la durée d'enregistrement suit la fenêtre
  `[start, end]` du passage (`videoDurationMs`, `musicWindowSeconds`) :
  `max(2 s, fenêtre)` en mode graphique ; en mode tableau la fenêtre
  moins ouverture et fermeture (6 s, 3 s sans écran de fin) est répartie entre les écrans
  cochés, plancher 1 s chacun — la somme peut alors dépasser un peu la
  fenêtre, annoncée « calée sur la musique : m:ss en tout » par
  `syncVideoTotal`. La durée arbitraire (ex. 7,33 s) est acceptée
  telle quelle : `slideSeconds`/`videoMoment`/`dashboardVideoDuration`
  prennent un drapeau `allowAny` (fini dans ]0, 600]), propagé par
  `makeDashboardPainter` — sans lui la durée serait rabattue sur les
  quatre choix du select. En pratique la musique n'est ni bouclée ni
  coupée : le hint dit « la vidéo suit la musique ».
- Relevé `video` : `mode`, `chartId` (graphique), `slides` (tableau),
  `excluded` (tableau, ids décochés), `fitToMusic` (case « calée »),
  `music` (`kind`, `file`, et `start`
  / `end` pour une bibliothèque — `null` sinon), `listening` (`paused`,
  `currentTime` de l'écoute en cours, `null` sinon).

### Image du tableau entier

« Enregistrer le tableau en image (PNG) » et « Copier l'image du tableau »
(menu du tableau de bord, grisés sans carte) : une seule image du tableau
tel qu'il est affiché — même disposition, même thème clair ou sombre.

- En-tête : nom du tableau, puis période, données (« 812 trouvailles »…)
  et filtres du tableau ; pied de page « MyGCFlow · date ».
- Dessin (`paintDashboardImage`, stats_image.js) : les cartes sont relues
  dans le DOM — fonds et bordures, textes à la position de leurs lignes
  (coupures et « … » compris), icônes Tabler (glyphe du `::before`). Les
  commandes (poignée, menu, boutons) ne sont pas reprises.
- Graphiques : redessinés hors écran, sans animation, à la netteté de
  l'image (`withOffscreenChart`, partagé avec l'export SVG) ; les cartes
  différées sont dessinées d'abord (`renderDeferred`).
- Netteté ×2, réduite pour un très grand tableau (côté ≤ 16 000 px,
  surface ≤ 100 Mpx, `imageRatio`, dashboard_image.mjs).
- Copie : `ClipboardItem` reçoit la promesse de l'image (le geste de
  l'utilisateur reste valable pendant le dessin).
- Tuiles image : l'`<img>` redessinée au cadrage affiché (`fitRect`).
- Relevé `image` : `width`, `height`, `ratio`, `cards`, `charts`, `images`, `bytes`.

## Organisation (lot 5)

- **Déplacer** : glisser-déposer HTML5 ; la carte ne devient `draggable`
  que saisie par sa poignée (`.stats-card-grip`, `pointerdown`), repère
  d'insertion `drop-before` / `drop-after` (moitié gauche / droite, haut /
  bas pour une carte pleine largeur). Le menu garde « Déplacer avant /
  après » pour le clavier.
- **Menu d'une carte** : les quatre sorties (PNG, SVG, panneau vidéo,
  vidéo animée) sont groupées dans un sous-menu « Exporter »
  (`.dropdown-submenu`), ouvert à gauche — le menu est
  `dropdown-menu-end`, à droite il sortirait de l'écran — au survol ou au
  focus (CSS `:hover` / `:focus-within`) et au clic (`.show`, utile au
  tactile ; `stopPropagation`, sinon Bootstrap referme le menu au clic sur
  un `.dropdown-item`). Replié à la fermeture du menu parent.
- **Trou de fin de grille** (2026-11-15) : une dernière rangée incomplète
  laissait une demi-ligne vide. La tuile `.stats-add-tile` (« + Ajouter un
  graphique », pointillés, ouvre la galerie) est remise en fin de grille à
  chaque rendu et prend les colonnes libres : `trailingColumns`
  (dashboard_model.mjs, placement dans l'ordre — pas de `dense`, qui
  changerait l'ordre choisi) sur la largeur calculée de chaque carte
  (`grid-column-start` : S = 4, 6 ou 12 colonnes selon la fenêtre).
  `syncAddTile` (stats_page_cards.js) la recalcule au rendu, au
  redimensionnement de la fenêtre et en direct pendant le redimensionnement
  d'une carte. Masquée sous 3 colonnes libres, au plafond de cartes, à
  l'impression ; l'image du tableau ignore les boutons. Hors de l'ordre de
  tabulation (le bouton de la barre reste l'accès clavier). Les trous au
  milieu de la grille restent : les combler réordonnerait les cartes ou
  changerait leurs tailles.
- **Redimensionner** : coin `.stats-card-resize` (pointeur) ; la largeur
  suit la souris par colonnes de la grille et se cale sur S / M / L / XL
  (`nearestSize`), 60 px vers le bas donnent la grande hauteur, vers le
  haut la normale ; appliqué en direct, enregistré au relâcher. Hauteur
  aussi dans l'éditeur (`item.height` : `M` 300 px / `L` 460 px,
  `HEIGHT_PIXELS`, variable CSS `--stats-chart-height` ; le calendrier
  garde sa hauteur calculée).
- **SVG** : `chartSvg(spec)` (async) redessine le graphique hors écran
  avec le moteur SVG d'ECharts (`renderer: 'svg'`, `renderToSVGString`),
  à la taille de la carte, fond de la carte compris. PNG, SVG et image
  du tableau attendent d'abord la fin du chargement des contours de
  zones (`whenZoneMapsReady`, bornée à 15 s) : un export ne capture pas
  le placeholder « Chargement de la carte… ».
- **Partager un tableau** (`exportDashboard` / `importDashboard`,
  dashboard_model.mjs) : fichier `{ format: 'mygcflow-dashboard', v: 1,
  dashboard }` sans identifiants ; un tableau Évolution emporte le **nom**
  de son jeu (l'identifiant ne veut rien dire ailleurs) — à l'import,
  rattaché au jeu de même nom, sinon au premier (avertissement), refusé
  sans aucun jeu. Barrière appliquée comme à la lecture du document.
  « Dupliquer » : `duplicateDashboard` (identifiants neufs, « (copie) »).
- **Imprimer** : `window.print()` ; `@media print` masque en-tête,
  commandes, menus, poignées ; `beforeprint` repasse un thème sombre en
  clair le temps de l'impression (`afterprint` le rétablit).

## Graphisme et filtres (lot 3)

**Filtres** : `dashboard.filters` (fenêtre « Filtres », pastilles
retirables sous la barre, badge du nombre de champs) et `spec.filters`
(section « Filtres » de l'éditeur : `null` = ceux du tableau de bord ; un
objet = propres, partant des filtres déjà saisis pendant l'édition s'il y
en a, sinon d'une copie de ceux du tableau ; icône d'entonnoir
sur la carte). Formulaire : `renderFilterForm` (stats_filters_ui.js),
refondu le 2026-11-15 (avant : treize menus « Aucun filtre » identiques
empilés, à faire défiler, comptes figés, aucun aperçu du résultat) :
- rubriques Caches / Lieux / Personnes (`FILTER_FORM_GROUPS`,
  chart_filters.mjs), libellé à gauche du contrôle dès que le formulaire a
  la place (requête de conteneur à 520 px : en colonne dans l'éditeur
  étroit) ;
- un `<select multiple>` par champ, garni par `filterChoices` (valeurs
  présentes et leur nombre ; un champ à une seule valeur est masqué), garde
  la sélection — `readFilterForm` ne lit que lui ;
- listes courtes (source, type, contenant, D, T, pays, année de
  publication, au plus 16 valeurs — `TOGGLE_FIELDS`) : boutons à bascule
  (`.stats-filter-toggle`, `aria-pressed`, `data-filter-value`) qui pilotent
  le `<select>` masqué ; D/T en pastilles étroites, nombre sous la valeur ;
- listes longues : Tom Select, menus rattachés à `<body>`
  (`dropdownParent`, z-index au-dessus des modales), retournés au-dessus du
  champ quand la place manque en bas et recalés au défilement de la
  fenêtre (`placeDropdown`) ;
- comptes « à facettes » (`filterFacets`) : chaque valeur dit ce qu'il
  resterait en la cochant aussi, sous les filtres des AUTRES champs
  (attributs : sous tous, leurs propres compris, puisqu'ils sont tous
  requis) ; une valeur à 0 est grisée et, dans un menu, rangée en fin de
  liste (`rank`) ;
- résultat en direct dans le pied de la fenêtre du tableau
  (`#statsFiltersResult`, `matchingCount` sur la source principale :
  trouvailles ou caches publiées du jeu Évolution), en rouge à 0 ;
- croix à côté du libellé d'un champ filtré (`.stats-filter-reset`) : le
  vide seul.

Dans l'éditeur, le formulaire n'est reconstruit qu'à l'ouverture ou au
changement de mode : le reconstruire à chaque changement couperait la
saisie dans Tom Select (les comptes, eux, se mettent à jour en place).

**2ᵉ dimension** : « découpé par » dans la phrase (`allowedSplitBy`),
« Empiler les séries » dans les options dès plusieurs séries
(barres / courbe / aire, hors écart).

**Nouvelles formes** (`chart_echarts.mjs`) :
- `heatmap` : difficulté × terrain (regroupement `dt` : 9 × 9 cases, sans
  « Autres » — `fullGrid` dans chart_query) ou regroupement × 2ᵉ dimension ;
  cases vides au fond (`'-'`), dégradé `--chart-heat-*`, échelle sous la
  grille.
- `calendar` : regroupement par jour, un bandeau par année de la première
  période (3 au plus, `calendarYears`), cases carrées calculées sur la
  largeur (`calendarCell`, 8–18 px) ; `chartHeight(result, spec, width)`
  allonge la carte. La taille de case dessinée est notée sur l'hôte
  (`data-calendar-cell`) : quand un redimensionnement la change,
  `onHostsResized` redessine le calendrier au cadre suivant (un `resize()`
  seul l'étirait et le coupait à droite). La place de la barre de
  défilement est réservée (`scrollbar-gutter: stable`) : sans cela, un
  calendrier qui grandit pouvait faire apparaître la barre, rétrécir la
  grille et osciller. Noms de jours rangés du dimanche au samedi (convention
  ECharts) ; petites cases : lun. / mer. / ven. seulement.
- `radar` : une forme par série, même maximum pour tous les axes.
- Grille et calendrier ne dessinent que la première période (note sous la
  carte) ; `allowedLayouts` = `overlay` pour les trois.

**Palettes** (`view.palette`, barres d'une série ou anneau) : `auto` (types
aux couleurs de la carte, autres catégories d'une seule teinte), `accent`,
`multi` (une teinte par valeur, types compris), `heat` (dégradé selon la
valeur, à partir du 2ᵉ pas de la rampe : contraste ≥ 2:1 sur le fond).
Rampe `--chart-heat-1…5` vérifiée au validateur dans les deux modes (le
pas 1 se fond volontairement dans le fond : case proche de zéro).

## Cartes par zones

Forme `map` : pays, régions ou sous-régions colorés, une vignette par
période ou par moment clé. Le détail (dimensions `zone_*`, mesures
`dt_coverage` / `first_day`, densité, période « moments », contours chargés
à la demande, lien vers la carte en pause) est dans
[carte-zones.md](carte-zones.md).

Titre par défaut (2026-11-15) : le niveau des zones et le cadrage —
« Trouvailles par départements · France », « … par régions · Europe »,
« … par pays · Monde » ; en cadrage automatique, pas de lieu (« Trouvailles
par régions »). Sur un pays, le niveau prend son nom dans le catalogue géo
(`index.json` › `label`, `levelName` de zone_geo.js) — un pays sans niveau 2
garde celui de ses régions ; tant que le catalogue n'est pas là, nom
générique (« départements, comtés… »), et les en-têtes sont relus à son
arrivée (`refreshMapTitles`, stats_page_cards.js). Le pays est nommé par ses
contours, sinon par `Intl.DisplayNames`. Le menu « Regrouper » de l'éditeur
garde ses libellés (« sur une carte des régions »).

## Grilles de défis

Forme `challenge` (« grille de défi ») : des cases trouvées ou non, avec le
bilan au-dessus. Quatre grilles, selon le regroupement
(`CHALLENGE_GRIDS`, chart_challenge.mjs) :

| regroupement | grille | cases |
|---|---|---|
| `dt` | D/T 81 (lignes : difficulté, colonnes : terrain) | 81 |
| `day_of_year` | Calendrier 366 (mois × jour, 30 février exclu) | 366 |
| `published_month` | Jasmer (année × mois de publication, depuis mai 2000) | jusqu'au mois de fin |
| `month` | mois de trouvaille de la période | mois de la période |

- Géométrie reprise des panneaux vidéo de la carte (`gridSpec` de
  stats_model.mjs) ; `challengeGrid(dim, entry, today)` donne les cases
  disponibles et leurs clés du moteur. La fin (Jasmer, mois) est celle de
  la période sans dépasser aujourd'hui : ni mois à venir, ni mois d'une
  cache pas encore trouvable.
- Moteur : avec `view.chart === 'challenge'`, l'axe est la liste des cases
  (trouvées ou non, une valeur par case) et `result.grid` porte la
  géométrie ; `meta.unknown` compte les lignes sans valeur (sans D/T, sans
  date de publication ou avant mai 2000), dites sous la carte.
- `published_month` (année × 100 + mois) n'existe que pour Jasmer :
  trouvailles et DNF, jamais en 2ᵉ dimension, et seule forme proposée.
- Forme permise pour un comptage (`count`, `distinct`) d'une seule source,
  sans 2ᵉ dimension ; une seule période dessinée (la première).
- Bilan (`challengeSummary`, `challengeLines` de chart_labels) : cases
  trouvées / disponibles, tours complets (le plus petit compte : chaque
  case trouvée une fois de plus), cases qui manquent au tour suivant —
  nommées jusqu'à 8, comptées au-delà. Mêmes textes que les panneaux de la
  carte pour les deux premiers. Bilan en titre ECharts : il suit les
  exports PNG / SVG.
- Dessin (`challengeOption`) : cases carrées et centrées (taille plafonnée
  par grille), la carte s'allonge (`chartHeight`) et se redessine quand sa
  largeur change (`data-challenge-width`). Case vide au fond `--chart-empty`,
  case trouvée dans le dégradé (à partir du 2ᵉ quart). Les cases qui
  manquent au tour suivant ne sont plus cerclées (2026-11-15 : liseré pris
  pour une anomalie) — le bilan seul les nomme. Années × mois plus hautes
  que larges (Jasmer) : couchées, une colonne par année.
- Clic : une case trouvée ouvre la carte filtrée (D/T, mois, mois de
  publication → `published_dates` du mois ; jour de l'année : seulement sur
  une période d'une année civile) ; « Envoyer en panneau vidéo » donne la
  même grille dans les panneaux de la carte (`dt`, `calendar`, `jasmer`,
  `finds_ym`).
- Galerie : groupe « Mes défis » (`challenge_dt`, `challenge_calendar`,
  `challenge_jasmer`, `challenge_months`), sur tout l'historique.

## Séries et records

Mesures datées (`RECORD_OPS` de chart_spec.mjs) : la valeur d'une case
vient de jours précis, que le résultat garde (`series.records[i]` =
`{ from, to }` en numéros de jour, null sans record).

| mesure | valeur | jours |
|---|---|---|
| `max_per_day` | le plus de lignes en un jour | ce jour (le plus ancien à égalité) |
| `streak` | la plus longue suite de jours consécutifs avec une ligne | la série (la plus ancienne à égalité) |
| `streak` + `current` | la série qui court jusqu'à la fin de la période, ou la veille ; sinon 0 | la série |
| `gap` | la plus longue pause entre deux jours avec une ligne | les jours sans |

- Calcul : `dayRecord(op, jour → nombre, { current, end })` (chart_query.mjs)
  sur les jours de chaque case. Une série est coupée aux bords d'une case
  (« par année » : celle du 31 décembre au 2 janvier compte dans les deux).
  Série en cours sur « Toute la période » : jugée à aujourd'hui (la
  période finit à la dernière trouvaille).
- Regroupements : pas de jour, de semaine, de jour de l'année ni de jour
  de la semaine (une case trop courte) ; série en cours : au total
  seulement. Valeurs en jours (« 23 j »), pas de pourcentage.
- Chiffre clé : les jours sous la valeur (`recordText` : « le 12 juil.
  2024 », « du 3 au 25 juil. 2024 ») et « Voir sur la carte » (meilleure
  journée, série) ; infobulles d'un axe : les jours de chaque case.
- Carte : `mapSelectionFor` réduit les dates aux jours du record ; une
  pause n'a pas de lien (rien à montrer).
- Panneau vidéo : un chiffre clé « série » ou « meilleure journée » donne
  la tuile du même nom de la carte (`streak`, `best_day`) ; série en cours
  et pause n'en ont pas.
- `view.record` (« Mettre le record en avant ») : une épingle sur la plus
  grande valeur d'une série seule en barres, courbe ou aire (marge haute
  agrandie pour qu'elle ne soit pas coupée).
- Galerie : groupe « Séries et records » (`best_day`, `streak_longest`,
  `streak_current`, `gap_longest`, `record`, `streak_by_year`,
  `best_month`).

## Objectifs et projections

`spec.goal` (`{ value }`, 1 à 10 000 000) et `view.projection`, là où ils
ont un sens (`goalApplies`) : un chiffre clé qui compte (`count`,
`distinct`) ou une courbe / aire de cumul. Calculs purs dans
chart_goal.mjs.

- **Rythme** (`periodPace`) : ce que la période a ajouté, divisé par ses
  jours écoulés (aujourd'hui compris). « Toute la période » finit à la
  dernière trouvaille : son rythme court jusqu'à aujourd'hui, et elle n'a
  pas de fin à projeter.
- **Chiffre clé** (`numberOutlook`, `outlookLines`) : barre de progression
  (`role="progressbar"`) et « 812 / 1 000 · 81 % » ; puis « Objectif
  atteint le … » (jour daté par le moteur, `series.goalDay`, pour un
  comptage), « À ce rythme : 1 000 le … », ou « … en fin de période, N de
  moins que l'objectif » ; avec la projection, « À ce rythme : N en fin de
  période ». Période finie : la progression seulement.
- **Courbe de cumul** (`projectionValues`) : prolongée en tirets depuis la
  case d'aujourd'hui (la première qui finit aujourd'hui ou après — un
  29 février d'année ordinaire garde une valeur de cumul) jusqu'à la fin
  de la période, au rythme de ce que la période a ajouté (`series.base` :
  départ d'un cumul « depuis le début »). Ligne d'objectif en tirets ;
  l'axe contient objectif et fin projetée (`niceAxisMax`, borne ronde).
  Seulement une période en cours, des valeurs non mises à l'échelle, et
  hors vidéo (`ctx.today` absent : une courbe à moitié révélée ne se
  prolonge pas).
- Éditeur : champ « Valeur à atteindre » et case « Prolonger à ce rythme »
  dans leur propre section « Objectif » (`#statsEdGoalSection`, après
  « Apparence », masquée quand `goalApplies` est faux, ouverte quand le
  graphique en a un). Panneau vidéo : objectif et projection ne suivent
  pas (`dropped: 'goal'`, signalé).
- Galerie : groupe « Objectifs et projections » — `next_milestone` (objectif
  posé à l'ajout : le cap rond au-dessus du total, `nextMilestone`),
  `year_pace`, `year_curve` ; « Suis-je en avance sur l'an dernier ? »
  prolonge l'année en cours.

### Caps franchis (2026-11-30)

`view.milestones` : case « Marquer les caps franchis » de la section
« Objectif » (`#statsEdMilestonesRow`, ouvre la section quand elle est
cochée). Gardée par la normalisation là où `goalApplies` (courbe / aire de
cumul), montrée seulement quand `milestonesApply` (chart_spec.mjs) : une
seule série en valeurs brutes — une période, ou plusieurs avec la plus
récente mise en avant ; une source ; sans 2ᵉ dimension ; sans mise à
l'échelle. Coupée par défaut.

- Calcul (`milestonesOf`, chart_query.mjs) : relevé jour par jour des lignes
  de la période concernée (même relevé que `goalDay`), puis caps
  `milestoneThresholds(base, fin)` — multiples d'un pas rond (1, 2 ou 5 ×
  10ⁿ) d'au moins un cinquième de la montée, donc cinq au plus : 10, 20 pour
  26 trouvailles ; 500, 1 000 pour 1 234 ; 3 100 … 3 400 pour une année
  « depuis le début » qui part de 3 000 (`series.base`). Chaque cap :
  `{ value, day, index }` (jour exact du franchissement, case de l'axe où
  la courbe l'atteint) dans `series.milestones` (null sans caps). Avec la
  mise en avant, seule la période en couleur en a.
- Rendu (`milestoneMark`) : anneau (fond de carte, bord de la teinte de la
  série) posé sur la valeur de la case, nombre au-dessus (« 1 000 »,
  abrégé à partir de 10 000). Remplace l'épingle du record (sur un cumul,
  elle ne marquerait que la fin). Deux caps dans une même case : le plus
  haut seul sur la courbe.
- Infobulle (`milestoneRows`, aussi dans celle de la mise en avant) :
  « Cap des 1 000 franchi le 19 nov. 2023 » sous les valeurs de la case.
- Vidéo animée : `revealResult` (chart_video.mjs) ne garde que les caps
  des cases déjà dépassées — chacun apparaît au passage de la courbe.
- Relevé e2e : `cards[].milestones` (`[[valeur, 'AAAA-MM-JJ'], …]` par
  série) et `milestoneMarks` (anneaux dessinés).

## Tuiles image (2026-11-15)

Un logo ou une photo posé entre les graphiques : galerie « Ajouter un
graphique » → « Partir de zéro » → **Image** (`data-question="image"`).

- Format (`image_tile.mjs`, chart_spec.mjs) : un élément ordinaire
  `{ size, height, spec }` dont la vue est `{ chart: 'image', image: { file,
  fit } }` ; `title` est la légende (facultative). `normalizeChartSpec`
  bifurque sur `normalizeImageSpec` : les autres champs gardent leurs
  défauts (`groupBy: 'none'`, `periods`/`filters` nuls…), si bien que le
  code commun (cartes, déplacements, redimensionnement, signatures,
  annulation) les lit sans cas particulier. `file` : un nom de la
  bibliothèque (`/^[0-9a-f]{16}\.(png|jpg)$/`, sinon '' → « image
  introuvable ») ; `fit` : `contain` (« Image entière », défaut) ou
  `cover` (« Remplir la tuile », recadrée au centre).
- Pas de source : `chartSources` rend `[]` (jamais « données
  indisponibles », admise dans un tableau Évolution — `fitItem`) ; pas de
  requête : `renderCard` pose un résultat fixe (`IMAGE_RESULT`, vide) qui
  la fait entrer dans la présentation et la vidéo (`presentSlides`).
- Carte : `imageBlock` (stats_page_image.js), `<img>` servi par
  `/api/images/<fichier>` (même origine : les canevas restent
  exportables), `object-fit` selon le cadrage ; `data-state` loading →
  ready / missing (« Image introuvable … « Modifier » permet d'en choisir
  une autre. »). Sans légende, le titre de l'en-tête reste vide ;
  `chartTitle` rend « Image » pour les listes (écrans de la vidéo,
  confirmations). Menu réduit (`imageMenu`) : Modifier, Dupliquer,
  Présenter à partir d'ici, Déplacer avant / après, Supprimer.
- Fenêtre (`#statsImageModal`, `openImageEditor`) : image de la
  bibliothèque (`libraryImages`, `GET /api/images`) ou « Parcourir… »
  (`uploadLibraryImage`, `POST /api/images` — mêmes refus que l'onglet
  Images), légende, cadrage, aperçu au cadrage choisi ; « Ajouter » /
  « Enregistrer » attend une image. Nouvelle tuile en taille S. Mêmes
  helpers pour l'image d'ouverture de la vidéo.
- Présentation : la légende en titre, sans période, l'image toujours
  entière (`contain`). Vidéo du tableau : un écran comme un graphique
  (`imagePainter`) — légende en titre, image entière qui s'avance de 95 %
  à 100 % (`imageZoom`, jamais au-delà : un logo garde ses bords) ;
  images décodées avant la prise (`tileImages`, le dessin est
  synchrone), « Image introuvable » à défaut. Image du tableau (PNG) :
  l'`<img>` est redessinée au cadrage affiché (`fitRect`, stats_image.js),
  après `decode()` de toutes les images ; relevé `image.images`.
- Bibliothèque : une image posée en tuile compte comme utilisée
  (`dashboards_store.image_files`, lu par `_referenced_image_files` de
  blueprints/images.py) — pastille « utilisée » dans l'onglet Images,
  retrait refusé (409).
- Export / import d'un tableau : le fichier ne porte que le nom de
  l'image ; sur une autre installation, la tuile s'affiche « Image
  introuvable » (embarquer l'image : chantier à part).
- Relevé `cards[].image` : `{ file, fit, state }`.

## Mode présentation

Bouton « Présenter » de la barre, ou « Présenter à partir d'ici » dans le
menu d'une carte : un graphique par écran (`#statsPresent`), en plein écran
si le navigateur l'accorde (`requestFullscreen` ; sinon toute la fenêtre).

- Diapositives (`presentSlides`, present_model.mjs) : les graphiques du
  tableau dans leur ordre, sauf ceux dont une source a échoué ; résultats
  déjà calculés (cartes différées comprises).
- Titre, période (celle du graphique, sinon celle du tableau), note sous le
  graphique ; chiffre clé en grand (record, objectif, sans lien vers la
  carte) ; graphique à toute la hauteur (`renderChartInto(…, { fill })`),
  calendrier et grille de défi gardant la leur (défilement).
- Clavier (`keyAction`) : → ↓ Page suivante Espace Entrée = suivant, ← ↑
  Page précédente Retour arrière = précédent, Début / Fin, P = défilement
  automatique, Échap = quitter (la sortie du plein écran quitte aussi).
  Les boutons gardent Espace / Entrée.
- Défilement automatique : 5, 10, 20 ou 30 s, en boucle, barre de
  progression en haut (sans animation si « réduire les animations »).
- Souris immobile 2,5 s : commandes et curseur masqués (une commande qui a
  le focus clavier reste visible).
- Thème changé ou fenêtre redimensionnée : la diapositive est redessinée.
- Relevé : `getStatsPageSnapshot().presentation` (`index`, `count`,
  `chartId`, `auto`, `delay`, `fullscreen`, `idle`, `drawn`).

## Tableaux de bord (`dashboard_model.mjs`)

`{ v: 1, active, dashboards: [{ id, name, period, filters, items: [{ size, spec }] }] }`
— 20 tableaux, 24 graphiques au plus. Tailles S / M / L / XL = 4 / 6 / 8 /
12 colonnes sur 12. Première visite (fichier absent) : `defaultDocument`,
enregistré aussitôt. Sauvegarde : PUT du document entier, débouncée (500 ms)
pour la période, immédiate pour les actions discrètes, `keepalive` à la
fermeture de la page. Le navigateur refuse un envoi `keepalive` de plus de
64 Kio (atteint vers 130 graphiques au total) : `closingSaveRequest`
(dashboard_saver.mjs) envoie alors seulement le tableau affiché à
`PUT /api/dashboards/<id>` (`{dashboard, active}`, même contrôle de
révision et même ordre causal writer/seq ; 404 si le document ou le tableau
n'existe pas).

Côté serveur, contrôle de révision et écriture forment un seul bloc sous
verrou (`dashboards_store._lock`, `save_document(doc, expected_rev, writer,
seq)` → `RevisionConflict`) : l'application traite plusieurs requêtes à la
fois, et deux onglets qui enregistraient au même instant pouvaient tous deux passer
le contrôle. Le contrôle ne relit que le sha1 du fichier (`current_rev`).

File d'écriture (`dashboard_saver.mjs`) : une seule requête en vol, la
dernière version du document gagne ; l'échec (réseau, refus) conserve le
document en file — « Non enregistré » reste affiché, une relance automatique
part à 5 s et un clic sur l'état en propose une autre. Chaque PUT porte la
révision lue au chargement (`X-Dashboard-Rev`, sha1 du fichier, 'none' =
absent), un writer (`X-Dashboard-Writer`, identifiant régénéré à chaque
chargement de page) et un numéro (`X-Dashboard-Seq`, incrémenté à chaque
envoi, reprise et keepalive compris). Si le fichier a bougé entre-temps —
autre onglet — le serveur répond 409 et la page propose « Écraser » ou
« Reprendre l'autre version » plutôt que d'écraser à l'aveugle (sans en-tête,
l'écriture reste inconditionnelle, pour les anciens clients).

Writer et numéro servent à lever une course propre à la fermeture : un PUT
débouncé peut avoir déjà écrit côté serveur sans que sa réponse soit revenue quand le
`keepalive` part ; celui-ci porte encore l'ancienne révision. Le serveur
mémorise en mémoire de processus, pour 64 writers au plus (éviction FIFO),
writer → (dernier numéro écrit, révision écrite). Rien n'est rangé dans
`dashboards.json` : la course n'existe qu'entre requêtes simultanées d'une
même vie du serveur, et un redémarrage tue ces requêtes en vol. À numéro
déjà vu ou plus ancien, l'écriture est obsolète (reprise idempotente ou PUT
arrivé après le keepalive) : succès avec la révision actuelle, sans écrire —
pas de dialogue de conflit parasite au retour de bfcache. À numéro plus
récent, le contrôle de révision reste la règle, sauf si le fichier porte
encore exactement la révision mémorisée pour ce writer : l'écriture entrante
est alors un descendant causal de sa propre écriture précédente et elle est
acceptée malgré le mismatch. Si la révision du fichier diffère, un autre
writer est passé entre-temps et le 409 ordinaire s'applique.

Le GET renvoie aussi `corrupt` et `backup_available` : un `dashboards.json`
illisible est distingué d'un fichier absent, la page propose de restaurer la
copie `.bak` (`POST /api/dashboards/restore` ; le corrompu est conservé sous
`.corrupt`, comme à toute écriture par-dessus un fichier illisible — la
`.bak` reste la dernière copie valide).

### Filet contre les erreurs de manipulation

Le `.bak` ne protège que d'un fichier corrompu : il est réécrit à chaque
sauvegarde et suivrait donc une erreur de manipulation. Trois protections
s'ajoutent (2026-12) :

- **Suppression d'un tableau annulable** : « Supprimer ce tableau de bord »
  capture le tableau et son index avant la mutation ; le toast « Tableau de
  bord « … » supprimé. » porte un « Annuler » qui le restaure exactement à
  sa place et le rend actif à nouveau — un seul niveau d'annulation, comme
  les actions sur les graphiques (`withUndo`). Pas de rechargement Évolution
  à l'annulation : le tableau restauré était actif avant sa suppression, ses
  tables sont mémoïsées.
- **Copies datées automatiques** (`dashboards-history/`, à côté de
  `dashboards.json`) : à chaque écriture réussie du document (`save_document`
  et `save_dashboard`, factorisé dans `_write_data_locked`), si aucune copie
  n'existe pour la date du jour, le NOUVEAU contenu est écrit dans
  `dashboards-YYYY-MM-DD.json` — une copie par jour d'activité au plus, la
  première écriture du jour la pose et les suivantes ne l'écrasent pas (elle
  garde l'état du matin). La copie est écrite même quand le fichier
  principal n'existait pas avant. Rétention : les **7 fichiers les plus
  récents** du dossier sont conservés, élagage à chaque écriture — le tri
  par nom est chronologique, à ceci près que l'extension fausse l'ordre des
  copies d'un même jour (« - » < « . ») : la clef est le nom SANS extension
  (`_copy_sort_key`). La copie est best-effort : une erreur n'échoue jamais
  la sauvegarde (try/except + log). `DELETE /api/dashboards` ne touche PAS
  aux copies — c'est leur raison d'être : revenir d'un effacement.
- **Restauration** : entrée « Restaurer une copie… » du menu des tableaux
  (`#statsCopiesModal`, `stats_page_copies.js`) — la liste est lue à
  l'ouverture, « Aucune copie » si vide. `GET /api/dashboards/copies`
  renvoie les copies la plus récente d'abord, chacune résumée en la
  reparsant (`{ id, date, bytes, dashboards: [{ name, items }] }`, `time`
  en plus pour les horodatées ; sept au plus, ≤ 1 Mo — coût négligeable) ;
  une copie illisible est listée avec `corrupt: true`, sans résumé ni
  bouton. `POST /api/dashboards/copies/<nom>/restore` copie d'abord le
  document actuel — s'il existe et est lisible — sous
  `dashboards-YYYY-MM-DD-HHhMMmSSs.json` (horodatée pour ne pas entrer en
  collision avec la copie du jour ; elle compte dans la rétention de 7,
  ce qui rend la restauration elle-même réversible), puis écrit le contenu
  validé de la copie dans `dashboards.json` par le même chemin sécurisé
  (`.corrupt` si illisible, `atomic_write`) et renvoie
  `{ success, rev, document }`. Le nom est validé contre une regex stricte
  (`COPY_RE`) : 404 s'il ne matche pas, si la copie est absente ou
  illisible. La page adopte alors le document et la révision retournés —
  même chemin que « Reprendre l'autre version » du conflit
  (`normalizeDocument`, `state.docRev`, `state.docDirty = false`) — et
  redessine.

Éditeur : le formulaire est relu en description, normalisé, puis recalé
dessus (une combinaison impossible est réparée sous les yeux de
l'utilisateur). **Colonne gauche** (2026-11-30, lot 3 du chantier UX) :
la phrase à compléter en tête (« Dans [source] [+] / afficher / regroupé /
découpé par — « — aucun découpage — » pour l'absence — / sur / comparé à » —
« Comparer à une autre source » est le bouton icône `+` à droite du menu de
source, masqué quand toutes les sources sont prises), puis le bloc
« Comparaison » (`#statsEdCompareBlock`, dès plusieurs périodes ou
sources), puis les sections repliables dans l'ordre : « Filtres »,
« Valeurs et tri » (`#statsEdValuesSection` : unité — libellé « Unité »,
options « Nombre » / « En pourcentage du total » /…, nombre de valeurs,
ordre, empilement, réglages des cartes par zones ; l'aide du pourcentage
seulement quand plusieurs séries se comparent), « Apparence »
(`#statsEdOptions` : valeurs affichées, sens des barres, couleurs, lissage,
échelle log, chiffre situé, record), « Objectif », « Dans le tableau de
bord » (`#statsEdCardSection` : taille et hauteur — ouverte d'office à la
création seulement). Une section dont toutes les rangées sont masquées est
masquée elle-même (fin de `syncEditorForm`). **Chaque section se résume
dans son titre** (2026-11-30, lot 4 du chantier UX) : un
`<span class="stats-ed-recap">` atténué après le titre du `<summary>`,
recalculé en fin de `syncEditorForm`, visible section fermée comme ouverte,
masqué quand tout est au défaut (rien à dire) — sauf « Filtres », dont
l'héritage est un choix : « · ceux du tableau de bord ». Contenus
(`editorRecaps` de stats_editor_model.mjs, module pur) : « Filtres » =
« ceux du tableau de bord » ou le résumé des filtres propres (même forme
que la pastille des cartes, `describeFilters` — remplace le badge
« propres » des lots précédents) ; « Valeurs et tri » = unité si ≠ nombre,
« N premières » si ≠ 12, ordre si ≠ défaut, « empilées » ; « Apparence » =
« valeurs affichées », « horizontales », palette si ≠ automatique,
« lissée », « échelle log », « record » ; « Objectif » = la valeur
formatée, « + projection » le cas échéant (rien si ni objectif ni
projection — la règle commune prime sur le « aucun » de la maquette) ;
« Dans le tableau de bord » = la taille, et « grande hauteur » si elle est
grande (pas pour un chiffre clé, sans hauteur réglable). En mode « Selon
les filtres du tableau de bord », le résumé des filtres du tableau actif
s'affiche en lecture seule sous le menu (`#statsEdFilterInheritRecap`, ou
« Aucun filtre sur ce tableau de bord. ») — masqué en filtres propres, où
le formulaire prend le relais. L'option héritée du menu de période nomme
la période du tableau : « 2026 (tableau de bord) » — la période d'abord,
la provenance en suffixe, car le select fermé coupe la fin du texte quand
il manque de place et la partie constante est la moins informative
(`fillPeriodSelect`, derrière `inherit: true` seulement — les lignes
« comparé à », sans héritage, ne la nomment pas). **Le titre est le champ en
tête du cadre d'aperçu** (`#statsEdTitle` a remplacé le `<h3>` d'aperçu) :
ce que l'on voit est ce que la carte affichera — vide, son indication est
le titre automatique (rafraîchie dans `syncEditorForm`) ; rempli, le titre
choisi — gras, sans bordure au repos, la bordure paraît au survol et au
focus. **Le type de graphique se choisit dans un sélecteur
visuel** (2026-11-30, `#statsEdChart`, en tête de la colonne de l'aperçu) :
un bouton par type d'`EDITOR_CHARTS` — tous, toujours, dans le même ordre —
icône Tabler sur nom. Un type incompatible avec la description courante
reste visible, atténué (`aria-disabled`, pas `disabled` : il garde le focus
pour que sa raison soit lue), sa raison en bulle (`chartRequirement`) ; le
clic n'y a pas d'effet. La valeur choisie vit dans `dataset.value` du
conteneur (un `div` n'émet pas `change` : clic délégué et clavier —
motif radiogroup, flèches au type disponible précédent / suivant en boucle,
les grisés sautés, `tabindex` itinérant). Les boutons sont construits une
fois puis mis à jour en place : les reconstruire ferait perdre le focus.
Titre et taille restent automatiques tant que l'utilisateur
n'y a pas touché : le titre d'une question s'efface quand la mesure ou le
regroupement change, un chiffre clé devenu graphique passe de S à M.
Chaque changement reconstruit les lignes « comparé à » et « et dans » sous
les mêmes ids (`statsEdCompare<i>`, `statsEdExtraSource<i>`) : le menu qui
avait le focus le retrouve sur son remplaçant (`onEditorChange`), la
navigation clavier ne repart pas du haut de la modale. Les filtres propres
saisis sont gardés en mémoire le temps de l'édition (`state.editor.ownFilters`,
rien de persisté) : un aller-retour de « Données comptées » sur « Selon les
filtres du tableau de bord » ne les perd pas — revenir à « propres » repart
d'eux, sinon d'une copie de ceux du tableau. **Les réparations de la
normalisation sont dites** (2026-12, lot 5 du chantier UX) : quand la
relecture + normalisation change un réglage que l'utilisateur n'a pas
touché (`groupBy`, `splitBy`, `view.chart`, `compare.layout` / `align` /
`normalize`, `item.size` — la cause directe, le contrôle de l'événement,
est écartée), `#statsEdRepairNote` (`role="status"`, sous le sélecteur de
type) énonce chaque recalage — « Regroupement passé à « par mois » : un
cumul suit le temps. », « Graphique passé en barres. », « Taille passée à
Petit. » — le motif n'étant donné que pour les cas connus (cumul → temps,
« au total » → chiffre clé, écart retiré). `repairMessages`
(stats_editor_model.mjs, pur) compose les phrases ; `noteRepairs`
(stats_page_editor.js) compare les valeurs suivantes relevées avant
`readEditorForm` au spec normalisé, dans `onEditorChange` comme dans les
chemins qui le contournent (ajout / retrait de période ou de source
comparée, mode des filtres — l'écart « en écart » retiré par une
troisième période est dit aussi). Le contrôle recalé reçoit la classe
`stats-ed-flash` pendant 1,2 s (contour `--color-accent` qui paraît puis
se dissout, keyframes ; rien sous `prefers-reduced-motion`) — le bouton du
type pour le graphique, le menu sinon. Un changement qui ne répare rien
efface la note ; à l'ouverture elle est masquée (le premier
`syncEditorForm` ne passe pas par `onEditorChange`). Une réparation dont
le contrôle est masqué n'est pas dite (2026-12, revue du lot 5) : sans
plusieurs séries, le bloc Comparaison entier est invisible et
présentation / alignement sont sans effet — `after.severalSeries` (posé
par `noteRepairs` via `hasSeveralSeries`) écarte ces messages ; de même,
le recalage de l'unité n'est dit que si le menu est visible, c'est-à-dire
quand au moins deux unités sont permises (`after.normalizeChoices` =
`allowedNormalize(spec).length`). Les regroupements
grisés par la mesure sont expliqués sous le menu (`#statsEdGroupByHint`,
dès qu'une option est `disabled`). Le récapitulatif « Objectif » dit
aussi les caps (`… · caps`, ou « caps » seul).

## Tests

- Unitaires : `chart_spec`, `chart_query` (sources, périodes, moteur),
  `chart_echarts`, `dashboard_model` (et libellés), `image_tile` (tuiles
  image) — `npm run test:unit`.
- Python : `tests/test_statistics_page.py` — route, en-tête, « Quitter »,
  colonnes des trouvailles, aller-retour et refus des tableaux de bord,
  révisions, conflits et ordre causal writer/seq.
- Unitaires du lot 3 : `chart_filters.test.mjs` ; grille, calendrier, radar,
  palettes dans `chart_echarts.test.mjs`.
- Unitaires du lot 4 : `chart_sources.test.mjs` (tables, actives, plusieurs
  sources) ; familles dans `chart_spec`, `dashboard_model`, `chart_echarts`.
- Unitaires du lot 5 : hauteur, export / import, duplication dans
  `dashboard_model.test.mjs`.
- Unitaires du lot 6 : `chart_map_link.test.mjs` (et le sens inverse,
  `filtersFromMapSelection`), `chart_panel_link.test.mjs`,
  `chart_video.test.mjs`, `clickTarget` dans `chart_echarts.test.mjs`.
- Unitaires du lot 7 : `dashboard_saver.test.mjs` (file d'écriture, en-têtes
  writer/seq) ; révision, conflit 409, ordre causal writer/seq et
  restauration dans `test_statistics_page.py`.
- Grilles de défis : `chart_challenge.test.mjs` (géométrie, calcul, bilan,
  dessin, liens carte et panneau).
- Séries et records : `chart_records.test.mjs` (`dayRecord`, calcul par
  case, libellés, épingle, liens carte et panneau).
- Objectifs et projections : `chart_goal.test.mjs` (caps, rythme, bilan,
  textes, cumul prolongé, axe, spec).
- Présentation : `present_model.test.mjs` (diapositives, navigation,
  touches, délais).
- Image du tableau : `dashboard_image.test.mjs` (netteté bornée, « … »,
  mots répartis sur les lignes, glyphes, couleurs) ; E2E : PNG téléchargé
  (taille = grille + marges, ×2), copie dans le presse-papiers.
- Vidéo du tableau : `dashboard_video.test.mjs` (durées, moments, fondus,
  comptage, champs de la musique) ; E2E : MP4 avec piste audio (atome
  `mp4a`), musique générée par `wavFile` (tests/e2e/wav.mjs).
- Vignettes de la galerie : `thumbnailOption` dans `chart_echarts.test.mjs`
  (chaque forme : barres, aire, anneau, écart, côte à côte, grille, radar,
  calendrier).
- E2E : huit specs par domaine `tests/e2e/stats-page-*.spec.mjs` (core,
  editor, compare, filters, sources, organize, video, save — helpers et
  hooks communs dans `stats-page-helpers.mjs` ; fixtures `my-finds.gpx`,
  `gc_logs/logs-poses.json`, `evolution-a.csv` ;
  `openWithChart` pose un tableau d'un seul graphique par `PUT`).
  Relevé `window.getStatsPageSnapshot()` : `rows`, `dashboard`, `cards`
  (`keys`, `series`, `periods`, `align`, `toDate`, `delta`, `partial`,
  `layout`, `grids`, `chart`, `rendered`, `size`, `heightKey`, `height` en
  px…, `linksToMap`, `unavailable` = sources en échec de la carte,
  `challenge` = bilan d'une grille de défi : `metric`, `filled`,
  `available`, `loops`, `next`, textes ; `records` = jours des records de
  la première série, `recordText` = texte affiché sous un chiffre clé),
  `editor`, `dashboards`, `sources`, `sourceErrors`, `save` (`dirty`,
  `failed`, `pending`), `video` (`phase` setup / recording / done, `file`,
  `folder`), `busy` (attente affichée ou en cours), `gallery` (aperçus de la
  galerie : `id`, `state` pending / chart / number / empty / error, `text`,
  `drawn`).
