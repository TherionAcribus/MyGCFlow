# Notes agent — GCMap / MyGCFlow

## Tests E2E (Playwright)

`npm run test:e2e` (ou `node node_modules/@playwright/test/cli.js test <filtre>`).

**Piège Node 24 :** avec Node 24.21.0, Playwright 1.52 se fige avant même
`--list` — aucun output, aucun serveur. Cause : `module.register(esmLoader)`
s'exécute dans le thread de chargement ESM de Node 24, et le `require()` du
`package.json` du projet depuis `playwright/lib/util.js:fileIsModule` y
interbloque (diagnostiqué via `--inspect` : pile coincée dans
`#loadAndMaybeBlockOnLoaderThread`).

→ Utiliser Node 22 (`C:\Users\fabie\AppData\Local\nvm\v22.22.2\node.exe` via
nvm) ou mettre à jour Playwright si une version corrige ce deadlock.

**Import obligatoire : `tests/e2e/base-test.mjs`, jamais `@playwright/test`.**
Chaque page de l'app charge la carte OpenLayers, dont les fonds raster tapent
les serveurs publics de tuiles (`tile.openstreetmap.org`,
`tiles.stadiamaps.com`) : sur une suite complète, le volume cumulé finit en
429 (throttle de l'IP — usage automatisé contraire aux règles OSM) et des
specs sans rapport échouent sur les erreurs de console. `base-test.mjs`
réexporte tout `@playwright/test` et étend `test` d'une fixture automatique
qui sert un PNG 1×1 transparent à la place de ces tuiles, sur le contexte de
chaque test — zéro requête réseau vers ces hôtes. Le header
`Access-Control-Allow-Origin` de la réponse est indispensable (les sources OL
chargent en `crossOrigin: anonymous` : sans lui, l'image est rejetée et
`tileloaderror` fausse les compteurs d'erreurs de tuiles). Une route posée
par un test prime sur la fixture (ordre inverse d'enregistrement — ex.
`theme-thumbnails.spec.mjs`, qui aborte les tuiles pour tester le repli hors
ligne). Les contextes créés à la main (`browser.newContext`) ne passent pas
par la fixture : leur poser l'interception avec `blankTileRoutes(context)`
s'ils chargent la carte (ex. les `beforeAll` d'import des specs stats/zone).
La carte vectorielle lit un topojson local : rien à intercepter. Sur les
captures de dev `VISUAL_OUT`, les tuiles sont blanches — c'est attendu.

Autres repères :
- Fonds IGN (docs/fonds-de-carte.md) : `data.geopf.fr` est dans
  `TILE_HOST_PATTERNS` de base-test.mjs comme OSM et Stadia. Les tuiles IGN
  se chargent par `fetch` (404 = tuile vide, pas une erreur) : une route
  posée par un test les atteint pareil. Relevé `getBasemapSnapshot()`
  (`chosen`/`active`, `ign.state`, calques, `tileErrors`). La carte
  `#planIGN` grisée porte `aria-disabled` : Playwright refuse de la cliquer
  (« not enabled »), et un clic forcé tombe sur le toast posé par-dessus le
  panneau — `dispatchEvent('click')` (exemple : `ign-basemap.spec.mjs`). Le
  verdict « tout en France » attend `ign.state` (`expect.poll`) : il est
  calculé après le rechargement des données, contours chargés à la demande.
- Le serveur e2e est waitress (comme en production, cf. launcher.py), pas le
  serveur de dev werkzeug — `tests/e2e/run_server.py`. Werkzeug envoie
  `Connection: close` sur chaque réponse (keep-alive désactivé volontairement,
  voir le commentaire de `werkzeug.serving`) : chaque requête ouvre une
  connexion TCP neuve, et une suite en crée des dizaines de milliers en
  quelques minutes. La plage de ports éphémères de Windows (16384 ports,
  TIME_WAIT de 120 s, soit ~136 connexions/s soutenables) finit par saturer :
  les `connect()` échouent côté navigateur sans jamais atteindre le serveur,
  qui reste sagement dans `select()` — et le test en cours meurt sur un
  timeout sans rapport avec lui (`waitForFunction mygcflowReady` à 90 s, ou
  un fetch d'action en vol qui échoue silencieusement). C'était la cause des
  échecs intermittents « photos hors étapes » / médaillons en suite (jamais
  en isolation), diagnostiquée le 2026-11-28 : le verdict se lit dans
  `netstat -ano | grep TIME_WAIT` (plusieurs milliers de sockets vers le port
  du serveur, allocation séquentielle couvrant toute la plage éphémère).
  Avec le keep-alive de waitress, le navigateur réutilise quelques connexions
  par contexte et le compte reste à quelques dizaines.
- Le runtime E2E est isolé via `MYGCFLOW_E2E_RUNTIME` (config + données en
  `%TEMP%`), voir `playwright.config.mjs` et `tests/e2e/run-tests.mjs`.
- `saveMapCenterSettings` (ui.js) n'envoie rien quand les valeurs n'ont pas
  changé, ce qui convient aux sorties de champ mais pas à un clic explicite :
  « Utiliser le cadrage actuel » passe donc `{ force: true }`. Sans cela, une
  vue déjà au centre/zoom par défaut n'était jamais enregistrée (le serveur
  gardait `map_default_center: null`), sans aucun retour visuel — c'était
  l'échec de longue date de `global-preferences.spec.mjs` › « Enregistrer le
  cadrage », corrigé le 2026-10-11.
- Muter `feature.geometry.coordinates` en place dans un `page.evaluate`
  n'incrémente pas `pointsByDateRevision` : les mémoïsations indexées dessus
  (résumés de la simulation caméra, trajet du trail) restent figées. Appeler
  `app.bumpPointsByDateRevision()` après la mutation — exemple dans
  `video-export.spec.mjs`.
- `pointsByDateRevision` n'est pas un compteur de rechargements : il bump à
  chaque reconstruction de l'index (`clearLocalData`, `buildPointsByDateIndex`,
  `changeSelect`…), donc plusieurs fois par rechargement. Pour compter les
  rechargements du jeu de données, intercepter `POST /get_geojson_points`
  (un par rechargement) — exemple dans `labs-sources.spec.mjs`. Il bouge
  encore ~200 ms APRÈS l'affichage du compteur `#filtersCounter` final
  (réapplication différée des filtres via `setPickerDates`) : avant de lire
  une révision de référence, attendre qu'elle soit stable (`expect.poll` à
  700 ms, cf. `openWithFixture` de `flash-preview.spec.mjs`) — sinon échec
  intermittent « 5 → 6 » (labs-sources, corrigé le 2026-11-09).
- Le relevé périodique du statut Labs (`refreshLabsStatus`, toutes les 4 s)
  ne tourne que quand l'onglet Données porte la classe `active`. Un test qui
  veut une fenêtre de mesure déterministe peut geler ce relevé via
  `document.getElementById('data').classList.remove('active')` ; les modales
  affichées restent utilisables car `getBsModal` les rattache à `<body>`.
- Pour compter les toasts visibles dans un test, observer
  `.gcm-toast.show` (MutationObserver) plutôt que `.gcm-toast` : les nœuds
  survivent ~300 ms après fermeture, sans la classe `show`. `.show` est
  ajoutée par `setTimeout(10)` — un toast masqué dans cette fenêtre ne doit
  pas « revivre » (garde `_gcmHiding` dans `notifications.js`).
- Cliquer une option de filtre Tom Select juste après un import est une
  course perdue d'avance : le toast de bilan recouvre le menu ouvert tant
  qu'il est visible (Playwright ne clique jamais), et le rechargement qui
  suit l'import reconstruit les selects / repeint les options (compteurs
  « (n) ») en plein clic — le nœud visé est détaché, le menu ouvert sur
  l'ancienne instance ne redevient jamais visible. Recette
  (`filters-labs-hint.spec.mjs`, flake « element is not visible » sans fin,
  corrigé le 2026-12) : attendre `.gcm-toast.show` à 0, attendre la bascule
  de `#selectDiscoverySources` qui prouve que le pipeline de l'import est
  posé, et envelopper ouvrir+cliquer dans un `expect().toPass()` qui rouvre
  le menu à chaque essai — le clic n'étant retenté que s'il n'a pas eu lieu,
  jamais de double bascule.
- Base vide → l'app force le retour sur l'onglet Données à chaque résolution
  du statut ; `updateDataAvailabilityUI` saute ce bascule quand l'URL porte
  un hash — les specs qui ont besoin de l'onglet Style doivent ouvrir `/#style`.
  Il le saute aussi dès que l'utilisateur a cliqué un onglet principal depuis
  le chargement (`userPickedMainTab`, remis à zéro au vidage de la base) :
  la résolution arrive parfois APRÈS `mygcflowReady` et reprenait l'onglet
  ouvert juste avant — 9 tests de `global-preferences.spec.mjs` échouaient
  ainsi (clic sur « Réglages » annulé ~20 ms plus tard), corrigé le 2026-11-07.
- Importer un GPX « My Finds » dans un spec : passer par `importGpx(page,
  fichier)` (`tests/e2e/gpx-import.mjs`), jamais par un `setInputFiles`
  direct sur `#file-input`. Sur une base non vide, l'app ouvre l'aperçu
  « Remplacer mes géocaches ? » (`#gpxDiffModal`) et n'importe rien avant
  « Remplacer ma base » ; le runtime étant partagé, la base est presque
  toujours déjà remplie par une spec précédente. Le helper lit
  `geocachesCount` (la valeur sur laquelle l'app décide) et ne valide la
  fenêtre que si elle doit s'ouvrir — 63 échecs de 3 min avant son
  introduction (2026-11-07). Exceptions : un fichier invalide ou un GPX
  Lab2Gpx (routé vers l'import Labs), et `data-panel-compact.spec.mjs`, qui
  teste la fenêtre elle-même.
- Listes multi-sélection des filtres (type, taille, D, T, pays, régions,
  départements, attributs, propriétaires) : toutes décochées au départ —
  sélection vide = critère neutre (« choisir les valeurs à GARDER »).
  Résumé compact du contrôle fermé : pastille du premier libellé coché +
  « +n » (`data-summary` / `data-more`, `updateCompactFilterSummary`,
  ui.js) ; bouton « Retirer le filtre » (`.filter-clear`) à droite du champ
  actif. Persistées en `filtersSelection` par listes de valeurs cochées
  (`filterVersion: 2`) — les anciennes clés `*_excluded` ne sont plus
  écrites, seulement lues (`restoredFilterValues`, filter_model.mjs).
- Raccourcis de période (menu « Raccourcis » des périodes de découverte et
  de pose, mode principal seulement) : remplissage one-shot des deux bornes
  en un seul cycle de filtrage (`applyFilterPeriodShortcut`, ui.js). « Tout »
  revient aux bornes des données — donc à la persistance null / suivre les
  données ; « Cette année » et « 12 derniers mois » écrivent des dates
  concrètes. Les 12 mois glissants suivent la convention Statistiques
  (aujourd'hui compris : au 8 novembre, du 9 novembre précédent au 8
  novembre), calculée purement par `filterPeriodShortcutRange`
  (filter_model.mjs). Spec : `filters-period-shortcuts.spec.mjs`.
- Filtres des pages Évolution et Mes poses : sélections persistées par page
  dans `filtersSelection:evolution` / `filtersSelection:poses` (même format
  v2 que le mode principal ; la case « archivées sans date » reste au réglage
  serveur `evolution_undated_archives`, pas de doublon local). Restauration
  après peuplement des selects (`restoreLifecycleFilterSelection`, ui.js,
  appelée par evolution_data.js / poses_data.js) via `restoredFilterValues` :
  les valeurs absentes du jeu rouvert sont élaguées. Les reconstructions de
  selects n'émettent pas de `change` — pas d'écrasement parasite pendant la
  restauration. Specs : `filters-lifecycle-persistence.spec.mjs`.
- Vocabulaire des filtres lifecycle : les moteurs (filterRows,
  filterPosesRows), la lecture DOM (`readLifecycleFilterSelection`,
  lifecycle_filter_selection.mjs — partagée entre evolution_data.js et
  poses_data.js, qui la dupliquaient) et la persistance par page utilisent
  les MÊMES clés au pluriel (types, sizes, regions, counties, poseStates,
  poseFinds) — distinctes du mode principal (type, container, states pour
  les régions). Les couples select/clé sont déclarés une fois dans
  `LIFECYCLE_FILTER_SELECTS` ; `states`/`finds` de Mes poses sont devenus
  `poseStates`/`poseFinds` partout (déjà les clés de persistance) pour que
  « states » garde son sens de régions. La seule traduction restante est
  regions → states dans `restoreLifecycleFilterSelection`, pour
  `populateCountryStateSelects` qui attend la forme du mode principal ;
  aligner davantage imposerait une migration des sélections déjà persistées
  chez les utilisateurs.
- Sémantique d'arbre de la géographie (pays → régions → départements,
  toutes pages de filtrage de sélection) : les trois dimensions ne sont PAS
  des listes blanches indépendantes. Une région cochée RESTREINT son propre
  pays sans affecter les autres pays cochés (France+Belgique+Bretagne → la
  Bretagne en France et toute la Belgique — l'ancien ET strict masquait la
  Belgique) ; une région dont le pays n'est pas coché inclut additivement
  (aucun pays+Bretagne/Bayern → ces deux régions seulement) ; même logique
  des départements dans les régions. `compileGeoFilter` (filter_model.mjs)
  compile la sélection une fois par passe en un prédicat partagé par
  `filterFeaturesClientSide` et `filterRows` ; il dépend de l'arbre
  enregistré par ui.js (`setGeoFilterTree`, aux reconstructions de
  `countryToStates`/`regionToCounties`) — le parentage ne sert qu'à la
  restriction, l'inclusion additive se lit sur le libellé de la feature.
  Arbre vide : aucune restriction attribuable, repli additif. La page
  Statistiques (facettes) n'est pas alignée sur cette sémantique — reste à
  faire si le besoin se confirme.
- Valeurs vides des pages lifecycle sous sélection active : la cache sort,
  comme en mode principal (`filterFeaturesClientSide`) et à la page
  Statistiques (`filterMask`) — une valeur absente ne correspond à aucune
  valeur gardée. Seule exception, la géographie : sentinelle `UNKNOWN_GEO`
  (« Non renseigné ») dans les arbres pays/région/département
  (`buildCountryRegionTree` / `buildRegionCountyTree`) et dans `filterRows` —
  une cache sans pays/région/département ne passe alors que si la sentinelle
  est cochée. Pour type, taille et D/T, le vide reste non sélectionnable
  (aucune option reconstruite), donc toujours exclu dès que le critère est
  actif. Aligné le 2026-12-25 : avant, `filterRows` laissait passer les vides
  non géographiques alors que la note prétendait l'alignement ; les tests de
  `test_evolution_timeline.mjs` et `tests/js/evolution_timeline.test.mjs` qui
  codaient ce passe-tout ont été réécrits.
- `UNKNOWN_GEO` (« __unknown__ ») a une source unique : `filter_model.mjs`.
  `evolution_timeline.mjs` et `chart_map_link.mjs` la ré-exportent pour leurs
  importateurs existants ; ui.js l'importe comme le reste.
- Recherche par code/nom en mode principal : les normalisations NFD de
  `gc_code`/`name` sont mémoïsées par objet properties dans une WeakMap de
  `filter_model.mjs` (validée par comparaison des chaînes brutes — une
  mutation en place recalcule). Mesure Node 2026-12 : ~45 ms → ~0,6 ms par
  frappe à 50 000 caches.
- Pool des entités OL du mode principal (`readMainFeaturesPooled`, mapgl.js) :
  les objets GeoJSON du jeu chargé sont stables entre deux rechargements, et
  chaque feature n'est parsée qu'une fois par chargement — un changement de
  filtre ne re-parse plus tout (~80 ms pour 50 000 caches par frappe, mesure
  Node 2026-12), ce ne sont plus que des lectures de WeakMap. Ne pas muter en
  place les properties ou géométries de `baseGeojson.features` : les entités
  poolées n'en sauraient rien — un enrichissement passe par un rechargement
  du jeu (objets neufs, pool reparti). Au repos, seuls `appear`/`vanish` sont
  écrits sur les entités, et `setAppearAttributes` récrit `appear` de façon
  déterministe (une feature passée par le flash d'import ne garde pas son
  horodatage). Le pipeline d'animation (seaux par jour) garde ses instances
  propres — la source est vidée entre les phases.
- Compteurs « (n) » des options de filtres (`refreshFilterOptionCounts`,
  ui.js) : comptage À FACETTES par `countFacetedValues` (filter_model.mjs,
  testé dans tests/js/filter_model.test.mjs) — même régime que la page
  Statistiques : le compteur d'une valeur croise l'univers affichable avec
  TOUS les autres critères actifs (géographie, dates, recherche comprises),
  la dimension comptée exceptée pour les valeurs additives (type, taille,
  D, T, propriétaire — cocher ajoute), mais PAS pour les attributs (ET
  logique : comptés sous leur propre sélection). Conséquence voulue : les
  compteurs d'un menu ne bougent pas pendant qu'on coche dedans.
  `countFacetedValues` réutilise `filterFeaturesClientSide` pour ne pas
  dériver de lui : une passe mutualisée entre les dimensions non cochées,
  une passe de plus par dimension cochée. Mémoïsation sur l'univers
  (identité + longueur du tableau, kinds des sources) ET la sélection
  sérialisée : un changement réel recompte toujours, un appel parasite
  jamais. Pages Évolution/Mes poses : pas de comptage (`isMainPage()`).
- Préréglages de filtres : `loadFilterPresets` renvoie des objets à
  prototype null — un préréglage nommé « __proto__ » est une entrée
  ordinaire (sur un objet littéral, l'affectation écrivait le prototype et
  le préréglage disparaissait à la sérialisation).
- Recherche par code ou nom sur Évolution et Mes poses : champ partagé
  `templates/_filter_search.html` (même id `inputFilterSearch` que le mode
  principal — le câblage input de ui.js est par identifiant), critère
  `search` de `readFilterSelection` et de `filterRows` (sous-chaîne sur code
  OU nom, accents ignorés, `normalizeSearchText` de filter_model.mjs). Les
  noms Évolution viennent de la colonne `name` du payload v7+
  (evolution_store.py) ; absente des caches disque plus anciens, la recherche
  porte alors sur le seul code. Les pastilles de filtres actifs et le reset
  couvrent la recherche sans adaptation (entrée `kind: 'search'` déjà
  générique). Spec : `filters-lifecycle-search.spec.mjs`.
- Préréglages nommés de filtres : menu unique `#filterPresetMenu` (ui.js),
  même motif que les « Configurations » des panneaux Stats — lignes
  reconstruites par `refreshFilterPresetMenu` (init + à chaque ouverture),
  clic sur le nom = application immédiate, icônes de ligne = renommage
  (window.prompt pré-rempli) et suppression (confirmation modale), entrée
  statique `data-preset-save` en bas = la sélection courante. Chaque action
  est confirmée par un toast. Le gabarit du menu est le partial partagé
  `_filter_presets.html`, inclus par le mode principal (menu_filtre.html)
  comme par les pages Évolution et Mes poses. Le stockage est propre à
  chaque page (`filterPresets` / `filterPresets:evolution` /
  `filterPresets:poses` — `filterPresetsStorageKey`, ui.js) : le
  vocabulaire de clés des sélections diffère, un préréglage n'est pas
  interchangeable. Côté lifecycle, l'application rejoue
  `applyLifecycleSelectionValues` (le corps factorisé de
  `restoreLifecycleFilterSelection`, sans son verrou d'unicité) puis le
  cycle de filtrage ordinaire, qui persiste sous la clé de la page. Specs :
  `filter-presets.spec.mjs`, `filters-lifecycle-persistence.spec.mjs`.
- Pastilles des filtres actifs posées sur la carte (`#activeFiltersBar`,
  ui.js) : repeintes par `updateFilterInfos` dans l'ordre du panneau, cachées
  sans filtre actif. Leur texte est calculé pur par `activeFilterChips`
  (filter_model.mjs, testé dans tests/js/filter_model.test.mjs) ; le retrait
  passe par les mêmes chemins que le panneau (`clearFilterSelect` + `change`,
  reset groupé des périodes). Interface écran seulement : masquée pendant la
  lecture (`data-playback-state` reflété sur `#mapWithFrames`) et le plein
  écran, ignorée du repli html2canvas (`ignoreElements` dans mapgl.js) —
  jamais dans la vidéo. Le compteur « +n » est un span séparé non soumis à
  l'ellipsis : il doit rester visible même quand le premier libellé est
  tronqué. Spec : `filters-active-chips.spec.mjs`.
- Type/Taille/Difficulté/Terrain : les options statiques du partial ne sont
  que la référence canonique (ordre et libellés, capturée à l'init dans
  `canonicalFilterOptions`). Au chargement des données, les trois modes
  reconstruisent ces listes sur les seules valeurs présentes ; les libellés
  inconnus suivent dans leur ordre de première rencontre/payload, marqués
  `option[data-evolution-extra]`. En mode principal, l'inventaire couvre
  toutes les données chargées indépendamment de « Découvertes affichées »
  (une valeur d'une source masquée peut donc compter `(0)` sans être retirée,
  ce qui évite de perdre la sélection au changement de sources). Specs :
  `filters-compact.spec.mjs`, `evolution.spec.mjs`, `poses.spec.mjs`.
- Types de cache absents de la liste canonique (Project APE, Geocaching
  HQ…) : proposés comme les autres valeurs présentes, en options extras —
  une sélection v2 de type dynamique est gardée en mémoire (`pendingTypes`)
  jusqu'à ce que l'option existe, sinon le premier collect du rechargement
  l'effacerait. Spec : `filters-unknown-types.spec.mjs`.
- Restauration des listes à options dynamiques (types, pays, régions) par
  `restoreSelectedValues` — démarrage comme préréglages : les listes de
  cochés v2 priment ; les clés `*_excluded` d'une sélection pré-v2 sont
  lues en exclusions sur l'offre courante (une option apparue depuis
  l'enregistrement reste retenue). Pour l'ancien repli par liste de cochés
  de Type/Taille/D/T, « tout coché » se compare à l'univers canonique
  complet, pas à l'inventaire courant — sinon une sélection partielle qui
  couvre toutes les valeurs présentes deviendrait neutre. Les régions sont
  restaurées après reconstruction liée au pays. Spec :
  `filter-presets.spec.mjs`.
- Mémoire de session des régions cochées (`selectedStatesMemory`, ui.js,
  pareil pour les départements avec `selectedCountiesMemory`) : le listener
  `change` de selectCountry reconstruit les options de `#selectState` —
  synchronisée depuis les options réelles avant chaque reconstruction
  (cochée → mémorisée, décochée → oubliée), elle garde les régions
  disparues avec leur pays et les repose cochées si le pays revient. Vidée
  par « Réinitialiser tous les filtres » (qui décoche les régions AVANT le
  `change` pays, sinon la synchro relirait la sélection du DOM). Session
  seulement, non persistée : au rechargement, seules les valeurs cochées
  (`states`) survivent. Spec : `filters-geo-persistence.spec.mjs` (« la
  sous-sélection de régions… »).
- Bornes de dates des filtres (découverte et pose) : une borne restée au
  défaut (l'étendue des données) est persistée `null` — « suivre les
  données » — dans `filtersSelection` comme dans les préréglages
  (`collectSelectedValues`, ui.js) ; seule une borne déplacée est une ISO
  absolue. `filterFeaturesClientSide` (bdd.js) filtre à bornes
  indépendantes : chaque borne non-null contraint, null = pas de contrainte
  (deux bornes au défaut = filtre inactif, qui n'écarte plus les features
  sans date). À la restauration, null = retour aux bornes des données
  (`reset*ToDefault` — sans effet au démarrage, les défauts n'étant pas
  encore connus ; la clé absente ne touche à rien). Spec :
  `filters-date-defaults.spec.mjs`.
- Ces bornes par défaut suivent aussi le réglage « Découvertes affichées » :
  `refreshDateDefaultsForDisplayedSources` (bdd.js) recalcule l'étendue sur
  `baseGeojson` filtré par source à chaque bascule ; `setPickerDates` préserve
  une borne personnalisée et, sur ce seul recalcul, la plage d'animation. Spec :
  `labs-sources.spec.mjs` (« les bornes par défaut suivent… »).
- Le mode de rythme (`animation.rhythm_mode`) et la durée totale sont des
  préférences globales persistées, partagées par tous les specs d'un run :
  un spec qui quitte le mode jours/seconde (choisir une musique suffit, elle
  cale la vidéo dessus) doit y revenir, sinon `#inputDaysPerSecond` reste en
  lecture seule pour les specs suivants — exemple dans `music-options.spec.mjs`
  (`afterEach`).
- Durée imposée (`total_duration_seconds`) dans un spec : elle comprend
  l'arrêt sur image final (3 s, ou la durée du flash si elle est plus
  longue), que l'aperçu ne joue pas. À 3 s, la lecture ne dure que ~0,1 s et
  finit avant le premier relevé (« animating » / « playing » jamais vu) :
  mettre 8 s. La poser AVANT d'ouvrir la page : une page ouverte enregistre
  son rythme ~500 ms après son chargement, et un `reload` précipite cette
  écriture, qui écrase la valeur du spec — `stats-poses.spec.mjs` jouait
  ainsi 60 s au lieu de 3 et n'échouait que lorsque les 3 s étaient gardées
  (corrigé le 2026-12-31).
- Même famille : `animation.camera_follow_mode` (cible « tête du trait ») est
  une préférence globale. La sauvegarde étant debouncée (500 ms), remettre la
  valeur par l'UI ne suffit pas : la navigation du spec suivant peut précéder
  le PUT, qui part alors sur une machine plus lente (échec CI de
  `travel-trail.spec.mjs` › « glisser la caméra », 2026-10-17). Après la
  restauration, attendre la persistance via `GET /api/settings`.
- Même piège pour la musique : la dernière choisie est retenue
  (`recording.audio_file`) et rechargée à chaque démarrage. Un spec qui en
  choisit une doit la retirer (`#btnAudioFileRemove`) et attendre
  `audio_file === ''`, sinon tous les specs suivants démarrent avec elle.
  La liste des musiques récentes (`recording.audio_recent`) survit au retrait :
  la vider par `PUT /api/settings` `{recording: {audio_recent: []}}`.
- Le Chromium de Playwright (comme Chromium sous Linux) n'a pas les codecs
  propriétaires : il ne décode ni AAC ni H.264 (`decodeAudioData` →
  `EncodingError`). Tout audio destiné au navigateur (version lisible d'un
  .wma, cf. `audio_library.py`) est donc produit en FLAC, pas en AAC/M4A.
- L'onglet Animation & vidéo a quatre sous-onglets (`#animationConfigTab`
  « Dates & rythme » — « Rythme » sur la page Parcours, dont la plage de
  dates est celle du parcours —, `#cameraConfigTab`, `#musicConfigTab`,
  `#recordingConfigTab`). Un contrôle d'un sous-onglet fermé n'est pas
  visible : l'ouvrir avant tout `fill`/`check`/`toBeVisible` — et un
  `toBeHidden` y passerait à tort. Recliquer `a[href="#animation"]` ne
  ramène pas au premier sous-onglet : celui qui était ouvert le reste.
  `#timingSummary`, `#timingErrors` et `#timingWarnings` vivent au-dessus des
  sous-onglets, visibles depuis les quatre.
- Tester qu'une courbe Stats avance pendant les jours sans trouvaille exige
  un rythme **lent** (`inputDaysPerSecond` = 1) : à ~2 j/s et plus, les lots
  arrivent dans la fenêtre des tweens (~600 ms) et le mécanisme de
  surbrillance redessine assez souvent pour masquer l'absence de `touch()`
  dans `accumulateStatsForDates` (le bug ne se voit que quand
  `msPerDay > duration`). `getStatsSnapshot().drawnHeads` expose le dernier
  jour peint par la tête de chaque courbe — exemple dans
  `stats-panels-counting.spec.mjs` (fixture `my-finds-gap.gpx`).
- `makeDebouncedSettingsSaver` expose `flush()` : il envoie tout de suite le
  patch en attente. Les actions discrètes (suppression, réordonnancement…)
  doivent l'appeler — sinon leur écriture peut mourir dans le minuteur si la
  page est rechargée juste après (`commit(..., { immediate: true })` dans
  stats_ui.js). Le retour visuel global des actions Stats vit dans
  `#statsSaveStatus` (titre « Panneaux »).
- Même famille : `stats` (panneaux de l'onglet Stats) est une préférence
  globale. Un spec qui pose des panneaux doit remettre
  `PUT /api/settings {stats: {enabled: true, panels: []}}` en sortant, sinon
  les suivants démarrent avec des canvas `.stats-panel` sur la carte —
  exemple dans les specs `stats-panels-*.spec.mjs` (`resetStats`, helpers dans
  `stats-panels-helpers.mjs`). Les pages /poses et /parcours ont leur liste
  (`poses_panels`, `parcours_panels`) : la remettre vide de même
  (`stats-poses.spec.mjs`, `stats-parcours.spec.mjs`). Sur /parcours, la
  courbe compte en jours du MOTEUR (`trip_q`, un quantum de la vidéo) :
  `drawnHeads` est un numéro de jour fictif (an 2000), au bout de l'axe au
  repos — comparer des têtes entre elles, lire les dates dans le texte
  alternatif (« 5 trouvailles au 13 juil. · 09:41 ») ; la distance par mode
  est dans `getStatsSnapshot().travel` (km, hors accumulateur). Profil
  d'altitude (courbe `elevation`, tuiles `ascent`…) : relevé
  `getStatsSnapshot().elevation` (attendre `status === 'ready'` : les
  altitudes arrivent après le premier dessin), `drawnHeads` d'un profil =
  distance de la tête en km. Les tuiles d'altitude sont lues CÔTÉ SERVEUR
  (`elevation.py`) : `page.route` ne les atteint pas — run_server.py pose
  `MYGCFLOW_ELEVATION_TILE_URL` sur une tuile synthétique locale ; pour
  simuler un échec, router `**/api/parcours/elevation` (spec « hors ligne »
  de stats-parcours.spec.mjs). Pour lire les comptes :
  `app.getStatsSnapshot()` (mode, total, comptes par métrique,
  `videoDrawCount`). Un `id` de panneau posé dans un spec doit être
  hexadécimal (`/^[0-9a-f]{6,32}$/`, `ID_RE` de stats_model.mjs) : un id
  invalide (`sel00001`, `a11y0001`…) est silencieusement régénéré et le
  `data-panel-id` cherché n'existe jamais.
- Même famille : `images` (images de l'onglet Images) est une préférence
  globale ; un spec qui en pose doit remettre
  `PUT /api/settings {images: {enabled: true, items: []}}` en sortant —
  exemple dans `images.spec.mjs` (`afterEach`) ; sur /parcours, la liste
  `parcours_items` (`images-parcours.spec.mjs`), dont le planing se
  compare en quanta : un saut vise `new Date(2000, 0, 1 + q)`, `q` pris
  dans `getParcoursSnapshot().timeline.stopQ` (arrondi au-dessus). Les fichiers envoyés
  (`POST /api/images`) restent dans `images/` du runtime E2E jusqu'au retrait
  manuel dans la bibliothèque ; seuls les envois interrompus sont balayés.
  Une image posée en tuile d'un tableau de la page Statistiques
  (`view.chart: 'image'`) est « utilisée » tant que `dashboards.json` la
  cite : `POST /api/images/delete` répond 409 — vider les tableaux
  (`DELETE /api/dashboards`) AVANT de retirer l'image (exemple : « tuile
  image » de `stats-page-organize.spec.mjs`).
- Les logs Geocaching (carte « Mes logs », docs/logs-geocaching.md) vivent
  dans la base du runtime, hors de `/clear_database` : un spec qui en importe
  doit appeler `POST /api/logs/clear` en sortant, sinon le compte reste
  posé et les specs suivants voient leurs imports refusés (« autre compte »)
  — exemple dans `gc-logs.spec.mjs`. Les logs des fixtures My Finds e2e
  n'ont pas d'attribut `id` : rejetés, ils ne créent aucune collection.
  Même famille : `dnf_display` / `dnf_in_trail` / `dnf_same_day_display`
  (points DNF) sont des préférences globales à remettre (`false` / `true` /
  `false`) en sortant, et `animation.extend_side_events` (`false` — plage «
  Données » étendue aux événements des couches annexes affichées ; une borne
  « au défaut » suit l'étendue via `refreshAnimDateDefaults`, une borne
  personnalisée ne bouge pas ; `getAnimationDateDefaults()` retourne
  l'étendue étendue, l'axe de la chronologie la couvre donc). Les points
  DNF ont leur propre couche, sous les trouvailles : source
  `window.dnfVectorSource` (pas `window.vectorSource`), jamais dans
  `pointsByDate` — exemple dans `dnf-display.spec.mjs` ; effacements et
  flashs DNF relevés par `getDnfDebugState()` (aussi `ring` et `style`, le
  style effectivement appliqué à la couche). La case « Mes DNF », les
  réglages `flash.dnf` et la carte de style `#pointsDnf` n'existent qu'avec
  des DNF importés (`OFFER_IDS` de dnf_data.js) : un spec qui les
  manipule doit d'abord importer des logs portant un DNF. Style DNF du thème
  (`points.dnf_*`) : les builders purs vivent dans `dnf_point_style.mjs`
  (testés par `tests/js/point_style.test.mjs`), avec les décorateurs
  partagés de `point_decorators.mjs` (apparition, persistance, effacement
  `vanish`) et la géométrie des formes de `point_geometry.mjs` —
  `point_webgl_style.js` n'est PAS unit-testable : il importe `gc_colors.js`
  → `index.js` → tout le graphe DOM. Les jetons d'aperçu
  (fichier ou export du favori) vivent sous `pending_log_imports/` du
  répertoire de **données** — pas dans `%TEMP%`, partagé entre l'app,
  pytest et le harnais e2e : un export reçu d'un run y ressortait au
  suivant et gardait le bandeau « export en attente » affiché après
  l'import. `blueprints/labs.py` a le même motif `%TEMP%` pour ses jetons
  (non remontés dans un statut, donc sans symptôme e2e). Même famille :
  `logs_collect_scope` (périmètre du favori « Mes logs » : « all » /
  « dnf » / « owned ») est une préférence globale — la remettre à « all »
  en sortie de spec (`POST /api/logs/bookmarklet/scope`). Même famille :
  la demande de collecte de la page Parcours (`logs_collect_request.json`
  des données, servie au favori par `/receive/state` et qui y prime sur le
  périmètre) — un spec qui en pose une la retire en sortie
  (`DELETE /api/parcours/<id>/collect`) AVANT de supprimer le parcours,
  sinon elle reste 24 h ; exemple : `parcours-gc-collect.spec.mjs`. Le
  bilan de collecte affiche `parkings` et `facts_count` (fiches dont les
  compteurs de la fiche ont été lus) — un 0 inattendu = sélecteurs du
  favori cassés ; testable via `summary["facts_count"]` et le texte
  `#parcoursCollectPendingText`. Même famille pour les Labs : la demande
  de la section « Adventure Lab » (`labs_collect_request.json` des
  données, servie au favori Labs par `/api/labs/receive/state`, 6 h) — un
  spec qui en pose une la retire en sortie
  (`DELETE /api/parcours/<id>/labs/collect`), vide les Lab Caches
  (`POST /api/labs/clear`) et remet `labs_auto_fetch_coords` (préférence
  globale) ; il poste sur `/api/labs/receive` des étapes DÉJÀ positionnées
  (`latitude`/`longitude` + `coordinate_scope: 'stage'`), sinon la
  récupération des positions interroge le vrai service lab2gpx — exemple
  `parcours-labs.spec.mjs`, relevé `getParcoursLabsSnapshot()`.
  Photos des logs (case `#parcoursCollectPhotos`, cochée par défaut,
  gardée dans le `localStorage` du contexte) : le serveur les télécharge
  lui-même, hors de portée de `page.route` — run_server.py pose
  `MYGCFLOW_GC_LOG_IMAGE_URL` sur ses propres `static/images/`, un spec
  nomme donc `osm.webp`, `vector.webp`… comme fichiers de log. Bloc
  `#parcoursLogPhotos`, relevé `logPhotos` / `photoTask` de
  `getParcoursCollectSnapshot()`, rattachement `match.source === 'log'`
  dans `getParcoursSnapshot().photos`.
- `reportSave` (saved_indicator.mjs) résout `true`/`false`, ne rejette
  jamais : un `try/catch` autour est du code mort — l'échec se teste sur le
  retour (`revertSetting` de dnf_data.js/owner_data.js remet alors la case
  et `userSettings` à la valeur du disque ; exemple e2e : le test « un échec
  de sauvegarde… » de dnf-display.spec.mjs, qui fait échouer le PUT par
  `page.route`). La bulle `title` d'une case `disabled` ne s'affiche pas
  partout : l'explication des cases « dans le trait » grisées porte sur le
  `label` (`disabledHint`).
- Même famille que les DNF : `owner_display` / `owner_in_trail` (caches
  posées sur la carte principale) sont des préférences globales à remettre
  (`false` / `true`) en sortant, et les logs à vider. Couche propre, source
  `window.ownerVectorSource` (jamais dans `pointsByDate`) ; relevé
  `getOwnerDebugState()` (états `pstate`, flashs, anneau des icônes). La case
  de l'onglet Données n'existe qu'avec des caches posées : importer les logs
  puis `page.reload()` (ou `reloadOwnerData()`) — exemple dans
  `owner-display.spec.mjs`, dont la fixture `my-finds-poses.gpx` cale la plage
  d'animation sur la vie des caches de `logs-poses.json`.
- Couche de zones de la carte (onglet Zones, docs/carte-zones.md) :
  `zones_display` est une préférence globale à remettre à `false` en
  sortant (attendre `GET /api/settings`) ; l'apparence (`pkg.options.zones`)
  est du thème, posée en mémoire — rien à remettre. Les ids de zones
  viennent des points eux-mêmes (`zone_*`, posés par le serveur à la
  construction du GeoJSON) : la fixture `my-finds-zones.gpx` couvre quatre
  départements. Un type de cache inconnu (« Mystery Cache » au lieu de
  « Unknown Cache ») est ajouté en option décochée du filtre Type —
  affiché tant que la sélection reste neutre. Relevé : `getZoneLayerDebugState()` (attendre
  `status === 'ready'` : contours chargés après le premier rendu).
  Page Évolution : préférence à part, `evolution_zones_display` (même
  remise à `false`), données = sélection du jeu ouvert en caches actives —
  un spec qui importe un jeu le supprime en sortie
  (`DELETE /api/evolution/datasets/<id>`).
  Part trouvée (`found_share`, croisement d'un jeu Évolution et de mes
  trouvailles) : fixture `evolution-share.csv`, dont les codes croisent
  `my-finds-zones.gpx`. Sur « Mes Géocaches », le jeu vient de
  `pkg.options.zones.shareDataset` (thème, en mémoire) et la couche attend
  `GET /api/stats/found_share` (`status` : `no-dataset`, `loading`,
  `missing`, puis `ready`) ; relevé `parts` (`[trouvées, base]` par zone).
  Exemple dans `zone-layer.spec.mjs`. Fiche de zone au clic
  (`zonePopupAt` → `inspectZoneAt` de mapgl.js, popup `#gcPopup`) : les
  points et les étapes de trajet gardent la priorité ; marche au repos et
  en pause (rAF arrêté = `isIdleState` vrai dans les deux cas). Légende :
  les classes extrêmes ont des bornes ouvertes (« ≤ 2 », « ≥ 3 ») car
  l'échelle est celle de l'état final — un test qui attend « 1–2 » doit
  viser les classes du milieu. Densité (`per_km2`, case « Par km² » sous
  la mesure, seulement pour `count`/`distinct_types`) : les valeurs du
  relevé sont dans l'unité affichée, pour 1 000 km² (Paris de la fixture :
  3 / 105 km² ≈ 28,6) ; les surfaces viennent de `zoneProps(id).area_km2`
  (contours chargés après le modèle) ou de `cellArea` en grille.
  Comparaison à une date (`compare_date`, champ date de l'onglet, vide =
  off, sans effet pour `first_day`) : `values`/`classes` deviennent des
  écarts signés depuis la référence — les zones inchangées n'ont ni
  valeur ni classe — et `compareDay` donne la référence ; palette
  divergente (rouge/teinte). « Zones seules » (`solo`, thème) : relevé
  `solo` ; `syncSoloLayers` de mapgl masque points/trajet/flashs tant que
  `zonesOnly()` est vrai. Réduction des mouvements : relevé
  `reducedMotion` (prefers-reduced-motion, sauf enregistrement) —
  `fading` reste à 0 en lecture réduite (test via
  `page.emulateMedia({ reducedMotion: 'reduce' })`).
  « Afficher les valeurs » (`labels`, thème, en mémoire) : relevé `labels`
  (id → texte) calculé à la résolution de la vue — poser la vue
  (`setView` de `zone-layer.spec.mjs`) avant de le lire ; les valeurs
  vivent dans une couche à part (`zone-labels`, z 1040, au-dessus des
  points).
  « Exporter la carte en image » (`exportMapImage` de mapgl.js, bouton
  `btnZonesExportImage`) télécharge un PNG composé comme une frame vidéo
  (canevas + légende zones + panneaux + habillage, haute résolution
  `beginHighResCapture` restauré dans un `finally`) — en spec, capter
  `page.waitForEvent('download')` au clic.
  Rapport de rattachement (carte « Noms reconnus » de l'onglet Zones) :
  chargé à l'ouverture de l'onglet — pour un autre contenu, intercepter
  `GET /api/zones/report*` puis rouvrir l'onglet (cliquer un autre onglet
  d'abord) ; relevé `getZoneReportSnapshot()` (`text` = texte copié). Les
  fixtures sont toutes reconnues : un nom inconnu se teste par réponse
  simulée.
- Panneaux Stats par source (`options.source` : `dnf` / `owned`) : les
  données DNF et caches posées sont chargées au démarrage même si leur
  affichage carte est coupé — un spec qui importe des logs recharge la page
  puis attend `hasDnfData()` / `hasOwnedCaches()`. Comptes par source dans
  `getStatsSnapshot().sources` (seulement pour une source qui a des
  panneaux) ; tuiles d'état lues dans `.stats-panel-alt` — exemple dans
  `stats-sources.spec.mjs`.
- Les blocs « Mes DNF » / « Mes caches posées » peuvent être déjà visibles
  alors que le rechargement déclenché par l'import (`reloadDnfData` /
  `reloadOwnerData` après le commit) n'a pas encore rendu ses données : la
  case répondait (visible grâce au DNF du My Finds) mais `mapCodes` lisait
  l'ancien chargement. Attendre le point attendu par `expect.poll`, pas une
  lecture directe — cas de `dnf-display.spec.mjs` (2026-10-26).
  Même course pour un saut (`syncDnfToDay`) fait juste après l'import des
  logs : `applyChange` remet ensuite la couche au repos. `openWithData`
  attend donc que `dnfRevision` et `pointsByDateRevision` soient stables
  (corrigé le 2026-11-09, révélé par un décalage de minutage du lot 4 des
  zones).
- L'onglet Style → « Titres » contient l'assistant CSS à DEUX cibles :
  « Titre » (`#gcCssTargetTitle`, active par défaut) et « Infos »
  (`#gcCssTargetInfos`). Les cases infos (`cbDisplayNumberofCaches`,
  `cbDisplayCurrentDate`, `cbDisplayLegend`) vivent dans
  `#gcInfosPanelInfos`, masqué tant que la cible Infos n'est pas cliquée —
  le clic sur `a[href="#tabTitles"]` ne suffit pas. La légende carte/vidéo
  (`#mapLegend`, `options.infos.legend.display`, décochée par défaut) est
  resynchronisée par `syncMapLegend` (frames.js) et repeinte dans la vidéo
  par `overlay_canvas.js` : le `hidden` doit porter sur les éléments rendus
  eux-mêmes (symbole et libellé séparés — une couleur par élément), pas
  seulement sur la ligne parente.
- `page.goto('/')` puis `page.goto('/#images')` (ou tout autre `#onglet`)
  n'est qu'un changement d'ancre : la page n'est PAS rechargée, les
  préférences posées entre les deux par `PUT /api/settings` ne sont pas
  relues (symptôme : réglages présents côté serveur, absents de
  `getImagesSnapshot()`). Envoyer les fichiers par `page.request` sans
  ouvrir de page avant, ou recharger (`page.reload()`).
- Deux `page.mouse.click` rapprochés au même pixel de la carte font un
  double-clic pour le navigateur : OpenLayers zoome d'un niveau et les clics
  suivants, calculés sur l'ancienne vue, tombent à côté — d'autant plus
  souvent que la machine est rapide. Un spec qui teste des clics (fiches,
  popups) coupe `ol.interaction.DoubleClickZoom` — exemple : « fiche de
  zone » de `zone-layer.spec.mjs` (corrigé le 2026-11-16).
- Après un clic sur un bouton de `#layoutPresets` (préréglages, plein écran,
  `#btnTimelineBar`), sa bulle d'aide réapparaît tant qu'il garde le focus et
  intercepte les clics sur ses voisins : `document.activeElement.blur()`
  avant de cliquer le suivant — exemple dans `timeline-bar.spec.mjs`
  (`hideToolbarTooltip`). Pour lancer l'aperçu depuis un spec, passer par
  `#btnQuickPreview` / `#btnQuickPause` / `#btnQuickStop` (barre d'outils,
  toujours visibles) plutôt que les boutons de l'onglet Animation.
- Barre de chronologie (`timeline_bar.js`) : un saut n'est accepté que sur un
  aperçu en pause (`seekAnimationToDate`, mapgl.js) ; la barre ouvre l'aperçu
  en pause depuis le repos (`startPausedPreview`, ui.js). L'état s'observe par
  `getTimelineBarSnapshot()` (`valueNow` = jour depuis la date de début) et
  `previewPlaybackState()` (`idle`/`playing`/`paused`/`recording`).
  L'axe de la piste déborde la plage d'une marge grisée de chaque côté
  (`timelineAxis`, ¼ de la plage dans la limite des données) : calculer
  les positions sur `getTimelineBarSnapshot()` (`axisStart`, `axisSpan`,
  `rangeOffset`) — helpers `axisX`/`clickDay` de `timeline-bar.spec.mjs`.
  Au repos, la molette n'agit que si la piste a le focus. Le suivi de
  caméra survit à un saut (piste recalée) : `getCameraFollowSnapshot()`
  compare la vue à la pose attendue — il faut des caches éloignées (GPX
  généré), sinon la piste n'a aucun trajet et `pose` vaut null.
  Repères des familles hors trouvailles (kinds `dnf`, `owner-place`,
  `owner-event` dans `getTimelineBarSnapshot().marks`,
  `sideEventMarks`) : posés seulement quand la couche est affichée
  (`getDnfEntries`/`getOwnerEntries` sont vides sinon), et seulement
  dans l'axe — l'étendue étant celle des trouvailles, un DNF ou une pose
  hors de leur fenêtre n'a pas de repère tant que la plage n'est pas
  étendue (point 2e). Pour tester, importer des événements DANS la
  fenêtre — fixture `logs-dnf-axis.json`.
- Page Mes poses (`/poses`, docs/mode-poses.md) : ses données sont les logs
  importés — un spec appelle `POST /api/logs/clear` en entrée ET en sortie
  (les specs `gc-logs`, `dnf-display` partagent la collection). Préférences à
  remettre : `poses_archived_display`, `poses_infos_template`,
  `poses_animation`, `stats.poses_panels`, `images.poses_items`. Relevés :
  `getPosesDebugState()` (états `pstate`, segments, journal des flashs,
  compteurs) ; signal `window.mygcflowPosesLoaded`. Pour tester les flashs
  sans dépendre du rythme, piloter le moteur jour par jour
  (`lifecycleEngine().begin/step/end`, exemple dans `poses.spec.mjs`).
- Effets de points de Mes poses (`points.poses_effects`, thème) : un spec
  les pose en mémoire (`app.options.point.posesEffects` puis
  `app.refreshPoints`) sans enregistrer le thème — rien à remettre. Attributs
  lus par le shader et présence de la lueur dans `getPosesDebugState()`
  (`features[].popLevels/heatVal/lastFind`, `activityLayer`) — exemple dans
  `poses-effects.spec.mjs`. `toBeDisabled()` ne voit pas un `<fieldset
  disabled>` : tester un champ qu'il contient.
- Pseudos des visiteurs de Mes poses (`points.poses_names`, thème) : un
  spec les pose en mémoire (`app.options.point.posesNames` puis
  `app.syncPosesNamesUI()`) — rien à remettre. La confidentialité
  (`poses_names_privacy`) est une préférence globale à remettre
  (`{mode: 'show', exclude: []}`). Pour tester le contenu sans dépendre du
  rythme, lire `names` dans le retour de `lifecycleEngine().step()` ; pour
  le rendu, `getNameLabelsDebugState()` — exemple dans
  `poses-names.spec.mjs`. La reprise après `#btnQuickPause` se fait en
  recliquant `#btnQuickPause` (`#btnQuickPreview` est masqué en pause).
  L'onglet Pseudos range ses réglages dans des `<details>` repliés
  (`#posesNamesSection{Content,Density,Motion,Look}`) : les ouvrir avant
  tout `fill`/`toBeVisible` (helper `openSection`), sinon un `toBeHidden`
  passe à tort. Styles : cartes `[data-names-preset]` (`aria-pressed`),
  vignettes animées au survol — relevé `posesNamesThumbsSnapshot()`
  (`drawn`, `animating`, `active`, `frames`). Durée « selon le rythme » :
  vérifier `duration` des étiquettes de l'aperçu (`getNameLabelsDebugState`),
  calculée sur `options.animation.timePerDay` ; corrections de densité :
  boutons `#posesNamesDensityHint [data-names-fix]` — exemple dans le
  dernier test de `poses-names.spec.mjs`.
- Icônes : l'app charge un **sous-ensemble** de Tabler Icons
  (`tabler-icons-subset.css`). Une nouvelle classe `ti-*` n'apparaît
  qu'après `generate_icons_subset.py` — sinon case vide, sans erreur (les
  icônes de l'onglet Pseudos manquaient ainsi jusqu'au 2026-11-06).
- Quatre pages carte, quatre prédicats (`app_mode.mjs`) : `isLifecyclePage()`
  pour le moteur partagé Évolution / Mes poses / Parcours (tout sauf la
  page principale), `isEvolutionPage()` pour ce qui tient aux bases CSV,
  `isMainPage()` pour GPX, DNF, sources, `isParcoursPage()` pour
  `/parcours` (docs/parcours.md : un « jour » du moteur y est un quantum de
  100 ms de temps écran, les dates du moteur sont fictives — la vraie date
  passe par `infosValues`). `perPage(...)` retombe sur la valeur de `main`
  pour une page absente de la table : une ÉCRITURE de réglage par page y
  écraserait celle de la page principale. Ajouter la page à chaque table
  (`animationSettingsKey`, `RHYTHM_PRESETS`, `SETTINGS_KEYS.lastUid` de
  profiles.js…) — oubli constaté le 2026-11-16 pour `animation` (suivi de
  caméra remis à false) et `last_profile_uid`. Specs Parcours : passer par
  `tests/e2e/parcours-helpers.mjs` (`cleanUp` supprime les parcours — et
  avec eux ajustements et lieux —, vide les logs, remet
  `parcours_animation` (`days_per_second: 10`) et `parcours_playback`) ;
  relevé `getParcoursSnapshot()`, signal `mygcflowParcoursLoaded`. Onglet
  Données : Traces GPS, GPS Garmin, Itinéraires, Adventure Lab et
  geocaching.com sont des `<details>` repliés —
  `openEnrichSection(page, 'tracks' | 'gps' | 'routing' | 'labs' |
  'collect' | 'weather')` avant tout clic ou `toBeVisible` (un `toBeHidden`
  y passerait à tort) ; le formulaire de création est replié dès qu'un
  parcours existe (`#btnParcoursNew` le rouvre). Onglet Données étroit
  (panneau latéral — le défaut à 1280 px —, < 992 px) : deux vues, une seule
  zone affichée (`#parcoursDataNav`, `data-view` de `#parcoursDataGrid`) ;
  `openEnrichSection` passe sur « Enrichir », qui MASQUE les étapes : avant
  un clic ou un `toBeVisible` sur une étape, un trajet ou la barre d'outils,
  `showStopsView(page)` (un `toContainText`/`toHaveAttribute` passe sur un
  élément masqué, pas un clic). La liste `#parcoursStops` défile en interne
  (barre d'outils et titre stables au-dessus ; un spec ne doit pas compter
  sur tout visible sans défiler). L'en-tête de chaque journée y est sticky
  (2026-12-26, `parcours-sticky-days.spec.mjs`) : en mesurant des positions
  de lignes, compter qu'il occupe le haut du scrollport et que les lignes
  portent un `scroll-margin-top` — un `scrollIntoView` aligné en haut laisse
  la place de l'en-tête. En mode large, tout défile dans `#tabsPanel`, dont
  `#panelToolbar` (sticky, z-index 1020) occupe le haut : barre de sélection
  et en-têtes collent sous elle, décalés des hauteurs mesurées
  `--parcours-toolbar-h` + `--parcours-bulk-h` — écrites sur
  `#parcoursAreaStops` par le ResizeObserver `bindStickyOffsets`
  (parcours_stops_panel.mjs), la hauteur de la toolbar variant avec le
  repli de ses boutons. La liste des parcours est repliée sur le
  parcours ouvert : ouvrir un autre parcours par `openFromList(page, id |
  nom)`, qui revient sur l'onglet Données et déplie la liste
  (`#btnParcoursSwitch`) au besoin — jamais un clic direct sur
  `.parcours-open` d'une autre ligne (masquée). Après
  un ajustement (PATCH puis reconstruction), attendre que
  `adjustmentRevision` augmente avant de lire l'ordre. Côté app, une
  relecture `/adjustments` partie pendant qu'une écriture d'ajustements
  était en vol (ou avant qu'une autre parte) n'applique pas ses
  `overrides` (`since`/`clean` de `receive`, parcours_adjust.mjs) : le
  serveur a pu lire avant l'écriture, et `overridesQueued` décroît au
  DÉPART d'une écriture, pas à sa réponse. Sans cette garde, déplacer
  ensemble un lieu et une étape perdait parfois la journée de l'étape
  (parcours-bulk.spec.mjs, 1 fois sur 3, 2026-12-06). `parcours_playback`
  accepte un patch partiel : une nouvelle sous-clé doit entrer dans la
  remise de `resetParcoursSettings`, sinon elle fuit d'un spec à l'autre
  (la caméra fixe d'un spec figerait la vue des suivants). Une nouvelle
  clé se déclare en QUATRE endroits : `normalizePlayback` +
  `PLAYBACK_DEFAULTS` (`parcours_timeline.mjs`), `PARCOURS_PLAYBACK_DEFAULTS`
  et le `choices` de `coerce_parcours_playback` (`settings_manager.py`), et
  `_PLAYBACK_CHOICES` (`parcours_store.py` — sinon la surcharge d'un
  parcours la jette silencieusement : le `PATCH` part, `playback` revient
  sans la clé). `framing` (`tight`/`balanced`/`wide`, cadrage de la caméra
  suivie, `frame` de `parcours_camera.mjs`) en est l'exemple. Même famille :
  `parcours_photo_display` (affichage des photos : le DÉFAUT — avec un
  parcours ouvert, un réglage s'écrit dans le parcours, `photo_display` de
  `GET /api/parcours/<id>`, supprimé avec lui ; un spec lit la valeur
  effective, cf. `savedDisplay` de parcours-photo-display.spec.mjs ; et
  changer un réglage au repos OUVRE l'aperçu en pause — « Montrer chaque
  réglage sur la carte », `localStorage` du contexte —, ce qui fait passer
  la durée ou le plafond par un arrêt puis une réouverture), remis à
  `PHOTO_DISPLAY_DEFAULTS` par le même helper, et
  `parcours_infos_template` (un spec qui écrit `#inputInfosTemplate` sur
  /parcours). Parcours ouvert SANS photo : la colonne « Affichage dans la
  vidéo » est verrouillée (`#parcoursPhotoDisplayFields`, styles tout
  faits, `#parcoursPhotoLayout`, `#parcoursPhotoAutoPreview`, hint
  `#parcoursPhotoDisplayEmpty`) — mais pas sans parcours ouvert, où elle
  écrit le défaut global. Les photos ont leur onglet
  (`a[href="#photos"]`, à ouvrir avant tout `fill`/`toBeVisible` ;
  l'explication du rattachement y est repliée dans un `<details>`
  `.parcours-photo-link-help`) ; pour
  relever une photo peinte sans rejouer le parcours, « Voir sur la carte »
  (`.parcours-photo-preview`) ouvre l'aperçu en pause sur son créneau, puis
  `getParcoursSnapshot().photoCards` (exemple : parcours-photo-display.spec.mjs).
  `photosMissing` du même relevé (et `parcoursPhotosMissing()`) compte les
  photos de la chronologie sans image prête dans les deux caches : le
  départ d'une capture les signale par un toast (« peut/peuvent manquer
  dans la vidéo »), échec de chargement comme dépassement de l'attente.
  `parcoursPhotosReady(options)` prend `{timeoutMs?, onProgress?, shouldAbort?}`
  (un nombre = `timeoutMs` ; sans option, plafond adaptatif 3 s + 30 ms/photo
  plafonné à 30 s) et résout `false` au plafond ou si `shouldAbort()` ; « prête »
  = la PLEINE taille soldée (`img.complete`), la vignette ne suffit pas — mais
  une vignette prête sort la photo du compte `photosMissing` : un spec qui veut
  le toast « manquer » doit retarder `…/file` ET `…/thumb`. Le toast d'action
  « Filmer sans les photos restantes » vit dans `parcoursPhotosPrep` (mapgl.js)
  et apparaît après ~800 ms d'attente. Hors enregistrement, `photoImages`
  évince les pleines tailles passées (`PHOTO_EVICT_BEHIND_Q` = 40 quanta
  derrière la tête, rechargées au retour depuis le cache disque) :
  `photosLoaded` du snapshot peut REDESCENDRE en lecture — un spec qui
  compte les images chargées doit viser la fenêtre autour de la tête ;
  photos des cartons et vignettes non évincées.
  En spec, faire échouer les images via `page.route('**/api/parcours/*/photos/**')`
  — le `**` final requis : `photos/*` n'atteint que l'identifiant, pas
  `…/file` ni `…/thumb` — exemple « image échoue » de
  `parcours-photos.spec.mjs`. Les adresses d'image portent `?v=<empreinte>`
  (l'id d'une photo supprimée est réattribué par SQLite, l'image servie en
  immutable : sans version, le navigateur ressortait l'ancienne) — viser
  la seule pleine taille par `…/photos/*/file?*`. Le cache HTTP ne se
  reproduit pas en e2e (Playwright le coupe dès qu'une route est posée).
  La caméra de la
  lecture (`parcours_camera.mjs`) déplace la vue : un spec qui relève la
  vue après un glisser attend la fin de l'inertie d'OpenLayers (deux
  relevés identiques) — exemple dans `parcours-finitions.spec.mjs`.
  `camera.pose` du même relevé donne la pose qu'aurait la caméra à la
  position courante : un saut en pause (barre, Ctrl+flèches, « Voir sur la
  carte ») l'atteint — `seekAnimationToDate` pose la vue via le crochet
  `camera` du moteur, sans réécrire la vue gardée pour la fin ni la
  suspension manuelle (le `begin` d'un saut voit le moteur encore en
  marche) ; un quantum vaut un jour fictif depuis le 2000-01-01
  (`new Date(2000, 0, 1 + q)` pour viser le quantum `q`).
  Sous le quantum naturel (durée imposée, musique, rythme > 10 quanta/s),
  `buildParcoursTimeline` réalloue (`timing`) : photos, nuit, cartons
  gardent leurs secondes, visites et trajets se compressent — total tenu
  en durée imposée (`fixedTotal`), allongé en vitesse libre ; planchers
  plafonnés à 70 % du temps écran. Reconstruction sur
  `mygcflow:timing-plan` (différée en lecture). La caméra exprime ses
  constantes de temps en secondes via `msPerDay`, comme les fondus des
  cartons (`sceneTimingOptions`). Relevé : `timeline.quanta` et
  `photoSlots` (`fromQ`/`toQ`) du snapshot — exemple « durée imposée »
  dans `parcours-finitions.spec.mjs`.
  Suspension du suivi de caméra : signalée par `onSuspended` de
  `parcours_camera_ui.mjs`, qui pose/retire le bouton flottant
  `.parcours-camera-resume` (viewport de la carte) — le clic lève la
  suspension et recale la vue sur `camera.pose` (`parcoursCamera(0,
  playMsPerDay)`). Suspend sur `pointerdrag`, molette, ET tout changement
  de vue non posé par la caméra (`change:*` de la vue hors drapeau
  `applyingPose` — double-clic, pincement, clavier, maj+glisser) ; en
  spec, geste plutôt en pause (`setPreviewPaused`) pour ne pas courir
  contre la fin de lecture, et point sondé `elementFromPoint` (le panneau
  latéral peut couvrir la carte). « Lire depuis ici » (`playFromQ`) : boutons
  `.parcours-stop-play` (lignes d'étapes), `.parcours-day-play`
  (en-têtes, départ à la nuit de la journée via
  `timeline.days[stop.day].startQ` — `ordered.days` inclut les jours
  vides, l'index ne coïncide pas avec `timeline.days`) et
  `.parcours-popup-play` (bulle d'étape). Depuis le repos :
  `startPausedPreview` → `seekAnimationToDate` → `setPreviewPaused(false)` ;
  refus en enregistrement. Exemples dans `parcours-finitions.spec.mjs`.
  Ellipse entre journées : la nuit s'allonge selon le trou calendaire
  (×1,5 par jour sauté, plafond ×2 — `dayNumber` des `timeline.days`),
  et le carton du jour gagne la ligne `detail` (`scene.cardText.detail`)
  — bilan `dayStats` (étapes comptées, km de la journée hors trajet de
  nuit) ; « n jours plus tard » précède la date quand `gapDays > 1`.
  Carton d'ouverture (cartons actifs, `openCard` du build) : ~5 s en tête
  de lecture (`openCardQ` 30 sur la vue d'ensemble + `openDescentQ` 15 de
  descente caméra + `introQ`) — relevé `scene.openCard`/`openCardText`
  (titre = nom du parcours), `timeline.openCardQ` borne le carton « Jour 1 »
  qui suit ; la descente se poursuit dans la première étape à grande
  échelle. En spec, poller `openCard → null` puis `cardText` tout de
  suite : la fenêtre « Jour 1 » s'ouvre à `openCardQ` exactement.
  Mouvement réduit : `prefers-reduced-motion` adoucit la lecture en
  aperçu (anneau fixe, pas de pops ni d'envols, photos au fondu sans Ken
  Burns) — jamais en enregistrement ; relevé `reducedMotion`, testable
  via `page.emulateMedia({ reducedMotion: 'reduce' })`, la requête étant
  vivante une bascule s'observe en pleine lecture (spec « mouvement
  réduit » de `parcours-finitions.spec.mjs`).
  Spec « ellipse » de `parcours-finitions.spec.mjs` : base vidée
  (`POST /clear_database`) + rechargement, sinon la modale « Remplacer
  ma base » rend l'import d'une autre fixture non déterministe.
  Perf de la lecture : banc Node `tests/js/parcours_perf_bench.mjs`
  (requêtes pures ~2 µs/image à 500 étapes, hors suite `*.test.mjs`) et
  spec `parcours-perf.spec.mjs` (GPX de 500 trouvailles généré à la
  volée ; deltas rAF + durée prerender→postrender de la couche
  `parcours-head`, créée au départ de la lecture — l'attendre). Depuis
  le culling hors écran, `playStops.drawn` = pastilles peintes à l'écran
  (souvent < 10 en zoom serré), pas les atteintes ; `dimmed`,
  `favorites`, `piles`, `current`, `ring` restent des états atteints.
  Barre de chronologie sur `/parcours` : axe en quanta (dates fictives),
  textes et repères par le crochet `timelineBar` du moteur —
  `getTimelineBarSnapshot()` donne `ticks` (`bands` = nuits, `labels`
  « Jour n ») et `rangeEditable: false` ; une position de la piste est un
  quantum (`stopQ` du relevé Parcours), exemple dans
  `parcours-timeline-bar.spec.mjs`. `hoverAt` est un crochet OPTIONNEL de
  cet adaptateur : sur /parcours il entoure d'un halo l'étape visée par le
  survol de la piste (destination d'un trajet, étape atteinte sinon),
  appelé aussi avec `(null, null)` au départ du pointeur.
  Barre d'outils des étapes : « Tout plier », « Exporter GPX » et
  « Réinitialiser les ajustements » (masqué par son `<li>` sans
  ajustement) vivent dans le menu « ⋯ » (`#btnParcoursMore`) — un spec les
  clique via `openStopsMenu(page)` de parcours-helpers.mjs. Filtre
  « à vérifier » (`#parcoursStopsReview`, combinable avec la recherche) :
  `stop.confidence === CONFIDENCE_GEO` (heure déduite de la géographie
  seule ; la fixture n'en a que sur la journée 2) — le bouton porte le
  compte des étapes concernées (`.parcours-review-count`, masqué à zéro,
  hors recherche texte et hors exclues).
  Mode d'un trajet : ligne `.parcours-leg[data-leg-key="<départ>><arrivée>"]`
  entre deux étapes (`data-mode` effectif, `data-forced` si imposé ; absente
  en vue filtrée), `.parcours-leg-toggle` puis
  `.parcours-leg-mode[data-mode="car"|…|"auto"]` ; l'ajustement vit sous la
  clé `leg:<départ>><arrivée>`, pas sur l'étape — exemple dans le dernier
  test de `parcours-adjust.spec.mjs`. Une ligne de trajet n'est pas une
  `.parcours-stop` : un compte de `li` de la liste les inclut.
  Modes de transport (2026-12-28) : liste, pictogrammes et couleurs dans
  `parcours_modes.mjs` seul (serveur : `TRAVEL_MODES` de parcours_style.py) ;
  ne jamais réécrire la liste ailleurs. Entre deux journées, ligne
  `.parcours-leg.parcours-night[data-leg-key="night:<date d'arrivée>"]`
  (`data-mode` = `night` ou le mode choisi) en tête de chaque journée sauf la
  première : un compte de `.parcours-leg` d'une journée l'inclut —
  `:not(.parcours-night)`. Dans le code, `leg.night` = transition entre deux
  journées, `isPlainNight(leg)` = vraie nuit (voile, lune, pointillés).
  Deux gares, ports ou aéroports à la suite donnent le mode du trajet
  (`hubLegMode`, 2026-12-29) : lire `leg.hub`, posé par la reconstruction, ne
  pas le redécider ailleurs ; il n'est pas « imposé » (`leg.forced` null). Un
  spec qui veut une simple icône entre deux lieux évite deux fois la même de
  ces catégories ; entre deux journées, `data-mode` vaut alors ce mode, et
  `night` peut y être imposé. L'ordre automatique garde ces deux lieux côte à
  côte, et une gare seule au bout de sa journée quand la journée voisine a la
  sienne (`parcours_hub_pairs.mjs`).
  Un vol sans trace a un arc (`parcours_arc.mjs`) : `leg.path` est alors
  posé avec `arc: true` — tester « vrai chemin » par `isEstimatedLeg(leg)`,
  jamais par la seule présence de `path`.
  Exemple : « train, ferry, avion » de `parcours-adjust.spec.mjs`.
  Actions des lignes d'étape (lire, monter, descendre, poignée) : dans un
  conteneur `.parcours-stop-actions` superposé au bout de la ligne, hors du
  flux — le texte prend toute la largeur au repos — visible au
  survol/focus/ajustement sur fond opaque ; `pointer-events` coupés quand
  il est caché, donc un clic direct sans survol ne les atteint pas (le
  survol de la souris lors du clic Playwright les réactive). La provenance
  de l'heure (« ordre des logs », « géographie »…) n'est plus dans le
  détail des lignes ni des bulles de la carte : elle s'explique dans le
  panneau d'ajustement, ligne « Heure » (`.parcours-edit-reason`, étapes
  non ancrées seulement) ; une épingle discrète (`.parcours-stop-pin`)
  suit l'heure épinglée dans la ligne.
  Parkings (accès rapide, 2026-12-25) : bouton `#btnParcoursAddParking`
  (formulaire catégorie `parking` présélectionnée, puces des propositions
  de la journée `.parcours-place-parking` qui remplissent nom ET position),
  « Poser un parking ici » (`.parcours-bubble-add-parking`, PREMIÈRE entrée
  du menu clic droit), badge « parking indiqué » des étapes citant une
  proposition (`.parcours-stop-parking-cite` dans le détail, action
  `.parcours-stop-parkings` qui ouvre le bloc de la journée), marqueurs de
  propositions sur la carte (rôle `parkingSuggest`, rond blanc cerclé —
  inverse du parking posé, plein — fusionnés entre journées par
  `mergeParkingSuggestions` ; bulle `.parcours-bubble-parking` dont
  `.parcours-parking-use` crée le lieu d'un clic, un bouton par journée
  citante). Relevés `layer.parkingSuggestions` et `parkingPixels` (positions
  écran des marqueurs). En spec, les propositions s'injectent en réécrivant
  `GET /api/parcours/*/inputs` (`body.parkings = [{code, name, lat, lon}]`,
  route posée AVANT `openParcoursPage`) — exemple `parcours-parkings.spec.mjs`,
  sans la collecte geocaching.com.
  Boucles explicites parking ↔ caches (2026-12-26, lot 2) : l'association est
  stockée SUR le lieu parking — colonne `parcours_place.loop` (migration v43),
  JSON `{keys, back, mode}` validé par `_loop_json` (parcours_store.py), clés
  `place:<id>` remappées à la duplication/import (`_remap_loop`), forcée null
  hors kind place + catégorie parking. Ni rangs ni modes de trajets ne sont
  écrits ailleurs : la reconstruction fait tout — `enforceLoopBlocks` impose
  le bloc [parking, …membres] contigu en tête à la position du premier membre
  (prime sur rangs et indices automatiques), `insertParkingReturns` ferme une
  boucle explicite APRÈS le dernier membre présent (jamais avant, même si un
  trajet intérieur est long ; `back:false` sans retour ; l'explicite prime sur
  une boucle automatique encore ouverte, close avant le bloc), les trajets
  intérieurs prennent `loop.mode` (`explicitLoopLegModes` → `loopLegModes` de
  scheduleDay, itinéraire calculé et mode imposé prioritaires) et un trajet
  QUITTANT un retour au parking repart en voiture par défaut quelle que soit
  la distance (la voiture y est stationnée). Limite actée : une boucle par
  parking par jour. Panneau `#parcoursLoopModal` (`parcours_loop_panel.mjs`,
  entrées `.parcours-bulk-loop` de la barre de sélection — une seule journée
  exigée — et `.parcours-edit-loop` du panneau d'étape) : choix = suggestions
  des fiches (`suggestParkingsForStops`), parkings posés du jour, nouveau ;
  en édition les clés sont REMPLACÉES par la sélection, et choisir un autre
  parking retire la boucle de l'ancien après succès. Chronologie : groupes
  détectés par `loopGroupsOfDay`/`loopGroupStats` — boucles automatiques
  héritées groupées au même titre, parking de passage sans membre exclu,
  groupement désactivé en vue filtrée — en-tête `.is-loop-head` (compteur
  `.parcours-loop-count`, mode `.parcours-loop-mode-icon`, stats, repli
  `.parcours-loop-toggle` dont l'état survit aux re-rendus), membres et
  retour en `.is-loop-member`/`.is-loop-return` sous filet, métadonnées
  `data-loop-key/role/mode/count/explicit`. Menu ⋯ `.parcours-loop-menu-toggle`
  : lecture bornée (`playLoop`/`pauseAtQ` de parcours_data.js — pause au
  départ du retour), édition, bascule marche/vélo, inversion (rangs manuels
  via `reorderDay`, exactement comme le drag), retrait d'association,
  suppression. PIÈGE réutilisable : un menu ou popover fixed dans la liste
  est rogné par la containment de peinture de `content-visibility: auto`
  des journées ET recouvert par la barre de sélection sticky — ouvert, le
  menu `.parcours-loop-menu-popover` est rattaché à <body> puis remis dans
  la ligne à la fermeture, et `render()` ferme tout menu ouvert avant de
  détruire les lignes (`closeOpenLoopMenu`). Specs `parcours-loops.spec.mjs`
  (moteur et association, Ctrl+clic en `position: {x: 12, y: 12}` — le centre
  de la ligne est intercepté par les actions au survol) et
  `parcours-loops-ui.spec.mjs` (chronologie et menu).
  Glisser-déposer et boucle explicite (2026-12-26) : un rang seul ne peut
  ni faire entrer une cache dans un bloc (enforceLoopBlocks la repoussait
  après la dernière membre) ni en sortir une membre (ramenée dedans) — le
  dépôt réécrit aussi `loop.keys` (`loopChangesForDrop` du panneau, zones
  dedans/dehors dans docs/parcours.md), boucles posées dans
  `inputs.places` en mémoire AVANT la reconstruction (sinon le geste
  s'affiche expulsé le temps du PATCH du lieu), entrée d'historique
  composite `{ overrides, loops }` de parcours_adjust.mjs (`save(patches,
  { loops })`, un seul Annuler). Flèches Monter/Descendre d'une étape
  seule alignées (`arrowMove`, même panneau) : un cran franchit la
  frontière du bloc (entrée/sortie, saut du bloc replié), le parking
  d'ouverture emmène son bloc ; le grisé des boutons suit `arrowMove`
  (une dernière membre en fin de journée peut encore descendre). Les
  flèches d'une SÉLECTION (`selectionShift`) restent un échange de rangs
  ignorant les boucles. En spec, vider la sélection (Échap dans la liste)
  après `createExplicitLoop`, sinon les flèches des membres sont celles
  de la sélection. Une boucle AUTOMATIQUE d'un lieu parking touchée par un
  geste (dépôt ou flèche) est figée en boucle déclarée (`loopEntryOf`) —
  `place.loop` passe de null à `{keys, back: true, mode}` ; un spec qui
  pose un parking spontané puis glisse une cache doit s'y attendre. La
  ligne du retour (`data-loop-role="return"`, sans poignée) reçoit le
  dépôt : `dragTo` sur sa moitié haute/basse (`openAutomaticLoop` du
  même spec).
  « Parking » de la bulle d'une cache (2026-12-27,
  `.parcours-bubble-cache-parking`, `addParkingForCache` de
  parcours_plan.mjs) : crée le lieu parking avec la boucle `{keys: [cache],
  back: true, mode}` puis l'arme (`armedMove` = `place:<id>`). Posé au
  parking de la fiche s'il y en a un, sinon à côté (≥ 75 m, au-delà de
  `PARKING_SAME_SPOT_M`, sans quoi pas de retour). Vue éloignée : la carte
  ZOOME 300 ms — en spec, attendre que `stopPixels[placeKey]` soit stable
  avant de glisser. Bouton absent si la cache est déjà dans la boucle
  déclarée d'un parking.
  Inversion de l'ordre (2026-12-27) : `reverseKeysSubset`
  (parcours_reverse.mjs) est la mécanique unique — les positions occupées
  sont conservées et reçoivent les clés choisies en ordre inverse.
  `reverseLoop`, l'inversion de journée et celle de la sélection la
  partagent. Ne pas réintroduire de cas particulier pour les boucles :
  `enforceLoopBlocks` ordonne leurs membres selon les rangs, pas selon
  `loop.keys`, donc une inversion plate inverse leur sens de parcours et
  repositionne le bloc parking en tête. La sélection multi-journées
  concatène les rangs de chaque fragment en UN `saveOverrides` (un seul
  Annuler), sans déplacer d'étape d'une journée à l'autre ; une double
  inversion rend l'ordre visible mais laisse les rangs manuels posés.
  Pour le grisé pendant la lecture, ne pas appeler `adjustmentsLocked()`
  au rendu (il affiche un toast) : le panneau reçoit `playbackRunning` et
  resynchronise les boutons d'inversion dans `markPlaying`.
  Apparence des étapes et du trait (`points.parcours_style`, thème) : un
  spec la règle par l'onglet Style ou en mémoire — rien à remettre ; relevés
  `style`, `stopStyles` (numéro, couleur, rayon de chaque pastille ;
  `offset` du numéro en rendu « points du thème » ; `color` = couleur
  d'identité, `hollow` pour un DNF en creux), `planLine`,
  `planLineColors` (date → couleur), `dayColors`, `trail`,
  `themePoints` (couche WebGL des points du thème affichée — masquée en
  rendu « pastilles ») et `playStops` (étapes peintes à la dernière image
  de lecture, remis à zéro au départ ; `headColor` du géocacheur ;
  `current` / `ring` : étape en cours et étape entourée, `dimmed`,
  `preview`, `places` : lieux et bases peints ; mise en avant :
  `favorites`, `dnfMarks`, `effects` par catégorie, `pulsing`, `shaking`) de
  `getParcoursSnapshot()`, exemple dans `parcours-style.spec.mjs`. Mise en
  avant des PF donnés et des DNF (`emphasis` du style, Style › Points) :
  `stopStyles[k].emphasis`/`dnfMark`/`grow`, aperçus animés de l'onglet
  dans `emphasisPreviews` ; un effet ne dure que 0,6 à 4 s — relevé serré
  (`playUntil`, intervalles de 100 ms). La
  fixture Parcours n'a pas de DNF : ce spec en simule un en réécrivant
  `GET /api/parcours/<id>/inputs` (`page.route`). Pour une lecture,
  attendre une image entière dans UN prédicat (`playUntil` de ce spec :
  `p.current === 'GCPAR01' && p.dimmed === 1…`) : deux relevés successifs
  peuvent venir de deux images. `stopStyle()` (parcours_data.js) mémoïse par
  IDENTITÉ de `app.options.point.parcoursStyle` : le remplacer par un nouvel
  objet, jamais le muter en place (sinon plan et trait gardent l'ancien
  style). Même contrat pour la fiche des caches (`points.parcours_info`,
  thème, coupée par défaut, `paints.infoSettings()`) : réglée par Style ›
  Fiches (`a[href="#tabParcoursInfo"]`), rien à remettre ; relevé `info` de
  `getParcoursSnapshot()` (`play.current/near/hidden/fixed`,
  `rest.near/hover/preview/fixed` — `fixed` est le cartouche d'exemple du
  studio, avec clé, position, taille et échelle ; `hidden` inclut les
  fiches au-delà du plafond de placement et alimente l'avertissement du
  sous-onglet en permanent ; `facts` est la couverture des chiffres de la
  fiche par cache unique — trouvailles et DNF du parcours reconstruit,
  étapes exclues/Labs/lieux ignorés — qui alimente le bandeau menant à
  « Compléter depuis geocaching.com ») — exemple `parcours-info.spec.mjs`.
  Même contrat pour les cartons (`points.parcours_cards`, thème, Style ›
  Cartons `a[href="#tabParcoursCards"]`), rien à remettre ; relevé
  `cards.settings` / `cards.look`, textes dans `scene.*CardText.lines` ;
  « Voir sur la carte » (`#btnParcoursCardsShow`, carton choisi par
  `[data-cards-preview]`) ouvre l'aperçu en pause — l'arrêter en fin de
  test. Exemple : `parcours-cards.spec.mjs`.
  Dans les libellés, distinguer `favorite` (point favori DONNÉ par le
  joueur sur sa trouvaille) de `favoritePoints`/`foundCount` (totaux
  REÇUS par la cache, relevés sur sa fiche à la collecte) ; `infoCard` `force` est libellé
  « Prioritaire en permanent », jamais « Toujours ».
  Actions depuis la carte (bulle d'une étape, glisser un lieu, clic
  droit) : `parcours-map-actions.spec.mjs` — couper
  `DoubleClickZoom` (deux clics d'étape au même pixel), viser une étape par
  `stopPixels` + `.ol-viewport`, lire la bulle dans
  `#gcPopup.is-visible .parcours-bubble[data-stop-key=…]`. Le cadrage
  serre les étapes jusqu'aux bords : en suite complète (autre thème chargé
  sur /parcours), le cartouche du titre couvrait l'étape n° 3 et prenait
  son survol et ses clics — `openReady` dézoome d'un cran (2026-11-21). La bulle de la
  carte est en position absolue dans un conteneur OpenLayers de taille
  nulle : `setPositioning` de l'overlay n'y fait rien, sa place vient de
  sa transformation CSS (`fitPopupAround`, mapgl.js) ; et le conteneur
  n'a de taille mesurable qu'une fois l'overlay positionné.
  Géocache ajoutée à la main (lieu `kind: 'cache'`, étape `find`
  comptée marquée `manual`) : `parcours-manual-cache.spec.mjs`, relevés
  `manualCaches` et `stopCount` ; `#parcoursPlaceCoords` est un CHAMP
  (`inputValue`/`toHaveValue`, plus `textContent`). Un nouveau geste sur
  une étape portée par un lieu passe par le lieu (`isPlaceBacked`) : la
  reconstruction ignore les ajustements `day`/`position` de sa clé.
  Étapes empilées : `parcours-stack.spec.mjs` — zoom 10 sur la fixture
  pour former une pile par journée ; relevés `stacks`, `stacked`, `fan`,
  `fanPixels`, et `playStops.piles` (libellés de la dernière image). La
  souris peut survoler une ligne d'étape dès l'ouverture : en suite,
  « Remplacer ma base » l'a laissée là (`importGpx`) — un `hover()` sur
  cette ligne n'émet alors aucun `mouseenter` ; la mise en évidence est
  recalculée à chaque changement de piles (`hoveredStop`, 2026-12-31). La
  journée 2 de la fixture commence par GCPAR04 (n° 4). Une lecture qui
  doit garder le zoom passe en caméra fixe
  (`PUT /api/settings {parcours_playback: {camera: 'fixed'}}`, remis par
  `cleanUp`).
  `openParcoursPage` sert une tuile vide à la place des tuiles OSM : avec
  la caméra, la suite complète recevait des 429 du serveur de tuiles, qui
  faisaient échouer un spec suivant relevant les erreurs de console
  (poses-effects, 2026-11-16). Les fixtures `.gpx` sont ignorées par
  `.gitignore` (`*.gpx`) : `git add -f` (`my-finds-parcours.gpx`, `parcours-trace.gpx`). Les clés de stockage par page
  passent par `statsPanelsKey(mode)` / `imagesItemsKey(mode)` /
  `perPage(...)`. Un module de page exporte des noms uniques
  (`posesXxx`, `parcoursXxx`) : `export *` d'index.js écarte EN SILENCE un
  nom exporté par deux modules.
  `GET /api/parcours/<id>/export.zip` = sauvegarde complète du parcours
  (document JSON enrichi — sur-ensemble v1, ignoré par l'import — + photos
  + traces reconstruites en GPX) ; `parcours_export.py` tient l'assemblage
  car `parcours_store` ne peut pas importer `parcours_photos` (circulaire).
  Toute erreur de l'API Parcours annule la transaction : `db.session.rollback()`
  vit dans `_store_error` et dans les chemins « refusé »
  (`InvalidImage`/`InvalidTrack`/`RoutingError`), pas dans les routes.
  `parcours_suggest.find_days` est mémoïsé sur l'empreinte du fichier
  SQLite (chemin + mtime + taille : tout commit l'invalide, quel que soit
  l'écrivain ; `session.get_bind()` car `session.bind` peut être `None`) —
  les jours retournés sont partagés, ne pas les modifier. La liste des
  étapes pose `content-visibility: auto` sur `.parcours-day` : les journées
  hors écran ne sont pas rendues. Quand une journée atteint
  `LARGE_DAY_STOP_THRESHOLD` (100 lignes d'étapes rendues, exclues
  comprises), `renderDay` ajoute `.parcours-day--large` et
  ui_improvements.css descend le saut aux lignes `.parcours-stop` /
  `.parcours-leg` : une journée de power trail intersecte presque toujours
  l'écran, la granularité journée n'y saute donc plus rien. En dessous du
  seuil, les lignes gardent le rendu ordinaire. Exclusions volontaires :
  tête de boucle (actions/menu), ligne portant `data-drop-label` (badge « n
  étapes » absolu qui déborde) et trajet ouvert ; les panneaux
  `.parcours-stop-edit` sont des siblings et ne sont jamais visés. Spec
  dédiée : `parcours-large-day.spec.mjs` (frontière 100/99, défilement,
  panneau, repli, repère de dépôt et exclusions). Piège de peinture :
  `content-visibility` impose une containment permanente, même
  sur une ligne rendue — un descendant peint hors de sa boîte serait rogné
  (le menu de boucle est déplacé sous `<body>` à l'ouverture). `render()`
  rebâtit toute la liste ; une journée NEUVE perd la taille mémorisée de
  l'ancienne (480 px provisoires) — la liste sautait vers le haut à chaque
  modification. Le rendu reporte la hauteur de chaque journée sur sa
  remplaçante (`dayHeights` → `contain-intrinsic-size` en ligne) et ancre
  une ligne visible à sa position d'écran (`captureScrollAnchor` /
  `restoreScrollAnchor` ; la ligne focalisée est suivie si son contrôle
  survit, « Monter »), focus rendu en `preventScroll`. Spec :
  `parcours-stops-scroll.spec.mjs` (clics par `element.click()` : le clic
  Playwright défile vers sa cible et fausserait la mesure). Trois bascules
  purement locales ne doivent PAS repasser par `render()` : panneau d'une
  étape, panneau d'un trajet et repli/dépliage d'une boucle modifient les
  nœuds existants (mêmes classes, `aria-expanded`, `hidden`, `setPickedLeg`
  et `applyPicked` qu'au rendu complet). C'est ce qui les garde à quelques
  millisecondes sur un power trail et conserve naturellement le focus ;
  `parcours-stops-in-place.spec.mjs` pose des sentinelles sur les nœuds.
  Exception assumée : Maj+clic et les transitions qui font entrer/sortir
  une sélection multiple restent en rendu complet, car les flèches des
  lignes changent alors de sémantique (étape seule ↔ groupe).
- Météo d'un parcours (docs/parcours.md § Météo) : le service (Open-Meteo)
  n'est jamais interrogé en test — run_server.py pose `MYGCFLOW_WEATHER_URL`
  et `MYGCFLOW_WEATHER_HFA_URL` (les deux points d'entrée : archive et
  prévisions historiques) sur des adresses injoignables, et un spec simule
  `**/api/parcours/*/weather` au format de `parcours_weather.weather`
  (exemple : `parcours-weather.spec.mjs`). L'appel sort par
  `parcours_weather._session` : c'est lui que mockent les tests Python. Les
  réglages vivent dans le parcours (`weather` : `enabled`, `badge`,
  `ambience`, `light`, `umbrella`, `fixes`),
  supprimés avec lui : rien à remettre. La météo arrive APRÈS
  `status === 'ready'` : `expect.poll` sur `getParcoursSnapshot().weather`.
  Un relevé simulé porte ses heures en temps Unix (`time`, `sunrise`) avec
  le nom du fuseau — jamais des heures locales. La ligne météo décale les
  indices de `scene.cardText.lines`. Ambiance (pluie, neige, lumière) :
  relevé `weather.scene`, null au soleil en plein jour et sous les cartons
  d'ouverture et de fin ; le dessin est une fonction pure du temps vidéo (ni
  `Math.random` ni horloge). La lumière suit le soleil réel à la position des
  étapes : pour une scène de nuit sans changer les heures, simuler un relevé
  d'un autre fuseau (exemple « ambiance » du même spec). Températures :
  relevés `weather.umbrellaOpen`, `planLegs[].temp` (trait, seulement avec
  `trail_color_by: 'temperature'`), `getStatsSnapshot().temperature` (courbe).
  Le panneau de cette courbe vit dans `stats.parcours_panels`, à vider en
  sortie. Un réglage de style propre au parcours est enregistré 500 ms après
  le geste : un `reload` immédiat le perd.
- Page Parcours en vue 3D (sélecteur segmenté `#parcoursViewSwitchToolbar`
  de la barre d'outils — commande principale, segments
  `[data-view3d="true"|"false"]` rattachés aux actions rapides juste avant
  « Prévisualiser », généré en mode parcours seulement — et sa commande de
  proximité sur la carte, la pilule `#parcoursViewSwitch`, seule accessible
  en plein écran ; lot 9. Le bouton montagne `#btnParcours3d` des
  préréglages de disposition N'EXISTE PLUS — ne jamais l'utiliser dans un
  test : c'est le sélecteur de la barre qui le remplace. Pilule masquée
  pendant la lecture, sauf l'accès rapide aux réglages `#parcours3dQuick`
  qui revient en pause
  (`data-playback-paused` posé par `syncPlaybackPausedAttr` de ui.js,
  calculé sur la classe du bouton et `playbackUiState` — JAMAIS via
  `previewPlaybackState()`, cf. « Ordre d'évaluation des modules ») ;
  la bascule 2D/3D de la pilule, elle, reste cachée même en pause. Le
  sélecteur de la barre, lui, n'est jamais masqué (la barre ne doit pas
  sauter) mais DÉSACTIVÉ pendant la lecture et l'enregistrement, pause
  comprise — `is-playback-disabled` + aria-disabled, synchronisé par
  MutationObserver sur `data-playback-state` de #controlBar dans
  parcours_3d.js ; le clic forcé y est ignoré silencieusement dans
  `requestView` (sauf en enregistrement : toast explicite) ; parcours_3d.js,
  docs/survol-3d.md, MyGCFlow_Plan_Survol_3D.md) : carte MapLibre montée
  dans le viewport OpenLayers ; relevé `getParcoursSnapshot().view3d`
  (`active`, `stops`, `labels`, `olVisibleLayers`, `olActiveInteractions`,
  `canvas`, `camera`, `q`, `progress`, `reachedShown`, `head`/`headPx`,
  `stopPx`, `preparation`, `terrainCamera`, `basemap`/`basemapTiles` —
  le premier est le fond RÉSOLU (réglage + étapes), le second celui posé
  sur la carte, lu dans sa source : une divergence des deux est un bogue
  d'application, pas un choix). La vue est une préférence
  globale retenue (`survol3d.enabled`, rétablie au chargement) :
  `resetParcoursSettings` la remet à `false` — un spec qui l'allume sans
  passer par `cleanUp` doit l'éteindre lui-même, sinon les specs suivants
  démarrent en 3D. Le relais IGN `/survol3d/tiles/ign/…` va chercher les
  tuiles CÔTÉ SERVEUR : intercepter `**/survol3d/tiles/**`, et
  `**/survol3d/terrain/**` + `/api/parcours/elevation` sur le plateau
  `flat-500.png` (la rampe de run_server.py donne une altitude dépendante
  du zoom) — `offline3d` de `parcours-3d.spec.mjs`. En 3D, toutes les
  couches OpenLayers sont masquées sauf `parcours-head` (`survol3dKeep`,
  calques 2D) : un test qui compte les couches visibles ou clique la carte
  OpenLayers n'a de sens qu'en 2D. La caméra 3D ne suit la lecture que
  si `clock.running` (mapgl.js appelle le crochet `camera` à chaque rendu,
  repos compris). L'export en 3D passe toujours en image par image
  (`forcesImageCapture`) ; la musique et le rythme viennent de `recording`
  et `parcours_animation`, à remettre si un spec les pose. Modules
  partagés avec la carte : `parcours_scene.mjs` (reconstruction ; les
  itinéraires y sont relus en `cache_only` hors de la page),
  `frame_upload.mjs` (record.js), `task_poll.mjs` (mapgl.js),
  `music_plan.mjs` (ui.js — la logique musicale y vit : une règle de
  musique se change là, pas dans ui.js). Pipeline « images » : canevas de
  sortie en groupe, encodage en tâche de fond (`slot.busy`,
  `awaitImgEncodes`) — un échec d'encodage abandonne l'enregistrement.
  Échecs de la bascule (specs « échec ») : charger MapLibre soi-même par
  `import('/static/js/survol3d_map.js')` + `loadMapLibre()` puis remplacer
  `window.maplibregl.Map` par une classe qui lève simule l'absence de WebGL
  (le chargement à la demande interdit de poser le piège avant) ; avorter
  la route `**/static/vendor/maplibre/maplibre-gl.js` simule l'échec de
  chargement. Dans les deux cas la page doit rester en 2D, avertie par
  toast — aucun rejet non géré. Retour visuel de l'ouverture (lot 8C.2) :
  du déclenchement à la fin d'`enter()` (succès ou échec), les deux
  commandes portent spinner et `aria-busy` et TOUTE bascule est ignorée
  (`opening` de parcours_3d.js — un test qui cliquerait 2D avant la fin de
  l'ouverture ne sortirait pas de la vue : attendre `active` d'abord) ;
  l'indication flottante `#parcours3dLoading` n'apparaît qu'au-delà de
  500 ms de chargement et vit jusqu'au premier `whenIdle` — pour
  l'observer en test, retarder la route du script MapLibre (servi en
  local) ; le relevé porte `entering`. Préparation de la carte en trois modes
  (réglage `prepare` : quick = les 20 premières secondes, smooth = tout le
  parcours en poses espacées à délai resserré, full = dense, l'historique
  ; booléens relus honorés : true=full, false=quick) : « Démarrer
  maintenant » l'écourte et la lecture suit quand même, « Annuler » ou
  sortir de la vue 3D annule le lancement — la promesse `beforePlay`
  résout à false, honorée par `clickStartAnimationPrepared` (ui.js) ; les
  retarder (`slowTiles3d` de la spec) rend la préparation interruptible en
  test. La fenêtre de préparation paraît dès le clic, AVANT l'attente des
  altitudes et de la sonde du relief : longue au premier chargement d'un
  grand voyage, cette phase préalable est annoncée (« Mesure du relief… »,
  barre indéterminée — la progression n'y a pas de sens) et annulable
  comme la répétition des poses (l'attente court contre `woken`) ;
  « Démarrer maintenant » y est désactivé — sans la trajectoire calculée,
  démarrer filmerait la caméra au niveau de la mer, précisément ce que
  l'attente empêche. Annulée, la préparation restitue le cadrage d'avant
  le lancement (`beforePose`, capturé à l'entrée) : la répétition des
  poses déplace la caméra, qui restait sinon sur la pose interrompue — au
  repos la carte s'oriente librement, ce n'est pas forcément la vue
  d'ensemble. Mémorisée faite seulement si achevée sans délai dépassé
  (`preparationMemorable` de survol3d_prepare.mjs) ; sa clé inclut le mode
  et la taille CSS du canvas — JAMAIS le bitmap, qui suit la densité de la
  qualité adaptative et la relancerait à chaque cran. Mesure e2e :
  `prepareRuns` du relevé (pas de ré-exécution si mémorisée) et
  `preparation.coverT` (couverture temporelle — le contrat exact des
  modes ; le compte de poses n'est PAS discriminant sur la fixture, le
  mouvement est concentré dans le balayage d'intro). Pièges de test : un
  PUT /api/settings n'est pas relu par la page ouverte — recharger (la vue
  3D se restaure seule) ; la fixture tient en 17,8 s < fenêtre quick de
  20 s, allonger la vidéo par `parcours_animation` rate/days_per_second 1
  (178 s — le mode duration n'est pas appliqué au repos) ; la sonde du
  relief entre dans la clé — attendre `probed && current` avant de tester
  la mémorisation. Les réglages 3D sont temporisés contre les
  rafales des curseurs : l'enregistrement passe par
  `makeDebouncedSettingsSaver(500)` avec le bloc `survol3d` COMPLET dans
  chaque patch (la fusion des écritures regroupées est superficielle, un
  patch à une clé y perdrait les clés précédentes), et la reconstruction
  de la caméra — avec sa sonde du relief côté serveur — est regroupée à
  200 ms (`rebuildCameraSoon`) ; le test « curseurs temporisés » compte
  les PUT `/api/settings` et les POST `/api/parcours/elevation` d'un
  glissement de curseur. Chaque clé visuelle de `CONTROLS` doit avoir sa
  branche dans le gestionnaire input/change — l'enregistrement seul
  n'applique rien : `hillshade` n'en avait pas et la case ne prenait
  effet qu'au prochain autre réglage ou à la réouverture de la vue
  (constat 2026-12-20) ; seuls `prepare` et `hold_tiles`, lus au moment
  de la lecture, n'en demandent pas. Deux actions « Valeurs d'usine »
  distinctes écrivent les défauts des recettes (`CAMERA_SETTING_DEFAULTS`)
  par famille — caméra (`CAMERA_KEYS` : inclinaison, zoom, zoom automatique,
  orientation, `#btnP3dCameraReset` d'Animation › Caméra) et ambiance
  (`AMBIANCE_KEYS` : relief, intensité, ombrage, ciel, éclairage,
  `#btnP3dAmbianceReset` de Style › Cartes) —, deux listes de
  survol3d_presets.mjs qui partitionnent les clés des recettes (ni le fond
  ni le globe, hors recettes) : la réinitialisation de l'une ne touche
  jamais l'autre famille. Le fond de
  carte 3D se choisit dans une galerie de cartes à vignettes
  (`#p3dBasemapGallery`, menu_style.html — même langage que la galerie
  2D) : le select `#p3dBasemap` reste dans le DOM, MASQUÉ, comme état lu
  par readControl/save et piloté par les contrôles génériques — les
  cartes ne font que l'écrire puis émettre son `change`, toute la chaîne
  est celle du réglage à la main (même motif que l'interrupteur
  Icône/Vectoriel). Les vignettes sont composées à l'init
  (`composeBasemapThumbs`) d'après survol3d_thumbs.mjs (pur — tests
  unitaires) : la tuile RÉELLE du fond sur un carreau commun (Mont-Blanc,
  z11 x1063 y729), « auto » compose ses deux fonds côte à côte ;
  `syncBasemapGallery` enfonce la carte du fond courant, appelée partout
  où syncPresetUI l'est. Disposition des galeries (lot 8C.6) : les DEUX
  galeries de fonds (2D et 3D, menu_style.html) sont HORS du système de
  colonnes Bootstrap — piège pour qui ajouterait une carte : ne JAMAIS
  remettre de `row` ni de classe `col-*` autour d'elles. La règle globale
  `#tabsPanel.panel-lt-md .tab-pane .row > [class*="col-md-"]`
  (ui_improvements.css) force tout col-md-* à 100 % de large quand le
  panneau fait moins de 768 px : les cartes s'empilaient une par ligne
  dans le panneau latéral (~420 px), et la comparaison visuelle — la
  vocation d'une galerie à vignettes — était impossible. La grille
  `.map-card-gallery` est pilotée par requêtes de conteneur
  (`container-type: inline-size` sur le wrapper dédié
  `.map-card-gallery-ctn` — volontairement pas sur un ancêtre plus large :
  container-type pose aussi un containment de layout, on en limite la
  surface) : 1/2/3/4/5/6 colonnes aux paliers de conteneur
  280/450/750/1050/1350 px — réponse continue au redimensionnement manuel
  du panneau, indépendante des deux paliers panel-lt-md/sm (le panneau a
  ~74 px de marges internes au-delà du conteneur : en panneau latéral
  courant ~420 px, la galerie ~346 px affiche 2 colonnes ; les paliers
  750+ ne concernent que la disposition en bandeau, où des vignettes en
  proportions constantes deviendraient démesurées). Les vignettes sont en
  `aspect-ratio: 3/1` (plus la hauteur fixe de 70 px d'avant) — sources
  3:1 des deux côtés (2D 600×200, 3D 288×99) —, les cartes d'une rangée
  s'étirent à la même hauteur (grid) et les libellés passent sur deux
  lignes sans casser la grille. Les coches `.map-card-check` portent
  `aria-hidden="true"` (l'état est déjà sur `aria-pressed`). Finition (lot 8C.3) : une vignette en `error`
  replie sur un span neutre à l'icône du fond (`showThumbFallback`, icônes
  de `thumbParts` — ti-trekking/ti-satellite ont rejoint le sous-ensemble
  Tabler), chaque moitié d'« auto » indépendamment, carte TOUJOURS
  cliquable ; la recomposition à l'entrée de la vue est la seule
  retentative. Piège Stadia : une clé invalide n'est PAS détectable —
  le service répond 401 avec un PNG d'erreur (QR code) VALIDE de 512×512,
  que le navigateur charge sans événement `error` malgré le statut, aux
  mêmes dimensions qu'une tuile @2x : ni `onerror` ni
  naturalWidth/naturalHeight ne la distinguent (constat mesuré au curl et
  en navigateur, 2026-12-22) — la vignette montre alors l'image de Stadia,
  limitation documentée, pas de sonde `fetch` (faudrait du par-hôte,
  faux positifs sur les hôtes sans CORS). L'indication du fond utilisé
  en « Automatique » (`#p3dBasemapAutoInfo`, syncBasemapAutoInfo, appelée
  de syncBasemapGallery ET applyData) lit `resolvedBasemap()` — JAMAIS de
  géographie dupliquée — et se tait sans étape comptée
  (`countedVerdictStops` de survol3d_route.mjs) : le repli Stadia d'un jeu
  vide n'est qu'un défaut, pas un choix. Les vignettes
  animées des préréglages (`p3d-preset-{randonnee,balade,cinema,panorama,voyage}.webp`
  dans static/images, + `-still.webp` fixes pour la réduction de
  mouvement et la pause) sont de vraies captures du survol — régénération :
  `node tools/capture_p3d_presets/capture.mjs` puis
  `assemble_webp.py` (fixture GPX fabriquée en vallée de Chamonix, tuiles
  et relief RÉELS — réseau non intercepté, runtime jetable, frames/ ignoré
  par git). Piège majeur : `tests/e2e/run_server.py` pose par setdefault
  `MYGCFLOW_ELEVATION_TILE_URL` sur une rampe synthétique qui recommence
  à chaque frontière de tuile — falaises striées artificielles, inutilisable
  pour une capture réaliste ; passer le gabarit AWS réel
  (`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`,
  TILE_URL de elevation.py) dans l'env du spawn, qui prime sur le setdefault.
  Même cadrage, trois ambiances : les vignettes des trois recettes
  historiques montrent la MÊME trajectoire de caméra (inclinaison 62°,
  zoom 15,5, réglages posés dans les contrôles — JAMAIS en cliquant les
  cartes de préréglages, qui posent chacune leur caméra), seules les
  ambiances diffèrent. Randonnée et grands voyages, eux, sont capturés
  chacun avec SA recette complète, caméra comprise — c'est elle qui les
  définit (PRESETS de capture.mjs porte les cinq clés de caméra, douceur
  `#p3dSmoothness` incluse) ; la boucle PRESETS du script ne capture que
  les deux — rééditer pour régénérer les trois historiques. Capture
  déterministe par sauts de chronologie (`startPausedPreview` +
  `seekAnimationToDate(new Date(2000, 0, 1 + q))`, jalons en fractions de
  `timeline.quanta` strictement identiques d'un préréglage à l'autre),
  convergence de `view3d.q` puis pose de stabilisation avant chaque image
  (tuiles IGN et relief à charger après chaque saut — le cache disque du
  relais IGN est partagé entre préréglages du même runtime) ; le masquage
  géométrique du chrome DOM croisant le canvas est requis avant chaque
  capture d'élément Playwright, qui inclut le DOM peint par-dessus. Côté
  interface, `bindPresetThumbsToggle` (parcours_3d.js) permute les src
  animé/`-still` : fixes d'office sous `prefers-reduced-motion`, bouton
  discret `#p3dPresetThumbsToggle` à côté du libellé — choix de session,
  jamais persisté. « Suivre les réglages globaux » (classe commune
  `.p3d-follow-global`, une instance dans chaque bloc, visibilité
  synchronisée par `syncFollowGlobalUI` — visible ssi un parcours ouvert
  porte au moins une surcharge) pose TOUTES les clés artistiques au défaut
  global courant : revenues exactement au défaut, elles sont élaguées des
  surcharges par `save()`, qui se vide entièrement — la préférence globale
  n'est JAMAIS écrite (sémantique inverse des valeurs d'usine : une clé
  d'usine distincte du défaut global RESTE en surcharge). Lecture des réglages numériques (`cameraOptions`)
  : JAMAIS de repli falsy `Number(v) || défaut` — 0 est une inclinaison
  légitime (vue zénithale) et se faisait remplacer par 62°
  (constat 2026-12-20) — passer par un garde `Number.isFinite`. Course
  réponse d'enregistrement / reconstruction (même constat, inclinaison
  restée à 30° après 30 → 0) : `updateLocalCache` (settings_api.mjs)
  REMPLACE `window.userSettings` entier à chaque réponse de PUT par
  l'état du serveur au moment de la requête — or l'écriture suivante
  attend encore dans le minuteur (500 ms) ou en file : une modification
  récente est masquée par la réponse d'une écriture plus ancienne, et
  une reconstruction de caméra lue dans cette fenêtre reste figée
  ensuite, rien ne la relançant. Parade côté parcours_3d.js : miroir
  local des réglages 3D, seule vérité du module (lui seul écrit
  `survol3d`, toujours le bloc complet), relu du cache au premier usage.
  Le travers est systémique dans settings_api.mjs — tout module lisant
  `window.userSettings` dans un rappel temporisé y est exposé. Capture
  image par image : `captureReady` attend
  les altitudes du trait (`elevationsPending`, suivie dans `refreshData`)
  AVANT la sonde du relief en cours (`terrainPending`), elle-même AVANT
  les tuiles — les altitudes ne sont pas un raffinement : la trajectoire
  échantillonne l'altitude du sol sous la tête (0 partout sans elles,
  caméra au niveau de la mer), et la sonde ne peut même pas avoir
  commencé tant qu'elles ne sont pas là, attendre `terrainPending` n'y
  suffisait pas (première image acceptée sans elles, saut en cours de
  vidéo à leur arrivée — constat 2026-12-20). La promesse résout aussi
  sur échec (mode dégradé) ; `beforePlay` attend de même (préparation). La fin de
  la sonde repose la caméra, et OpenLayers est alors redessiné en synchrone
  (`reposeCount`) pour que les calques 2D ne gardent pas la projection
  d'avant ; la spec la déclenche en réglable retard des altitudes
  (fonction lue à chaque requête dans `offline3d`). L'API d'altitudes
  refuse plus de 400 tuiles de relief par requête (`too-many-tiles`,
  long voyage) : le client recoupe le lot en moitiés contiguës
  (`fetchElevationChunk`) — la spec le simule par un seuil en points.
  La bascule 2D/3D est bloquée pendant un enregistrement (`isRecording`
  des deps, toast) : la composition des images dépend de la carte filmée.
  Tuiles en erreur : MapLibre ne les retente jamais de lui-même ;
  la capture les relance (`refreshTiles` de MapLibre 5) avec au plus
  une retentative par tuile et par 20 s (`TILE_RETRY_MS`). **Bogue
  MapLibre 5** : la retentative passe la tuile en erreur à `expired`, que
  `hasData()` compte « avec données » — le renderer dessine alors une
  texture inexistante et chaque image jette `reading 'bind'` le temps du
  rechargement. Rustine dans `refreshTiles` de survol3d_map.js : `hasData`
  des tuiles en erreur est patché pour ne valoir vrai qu'avec la donnée
  présente (`texture`/`dem`). **Barrière de la capture** (`captureTilesReady`
  de parcours_3d.js) : la carte au repos ne suffit pas — `idle` vaut aussi
  sur une panne totale (reproduit 2026-12-20 : export autorisé avec zéro
  tuile chargée). La barrière exige `uncoveredTiles('basemap',
  { includeErrored: true }) === 0` — une tuile en erreur non couverte
  compte pour vide à la capture, pas à l'aperçu (la retentative n'y
  existe pas : ralentir ne la ferait pas revenir). Budget de 45 s par
  image (`CAPTURE_TILE_BUDGET_MS`, réduit en e2e par
  `window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS`) : au-delà, `captureReady`
  rejette — `captureElementWithRetry` retente deux fois l'image entière
  (pire cas ~2 min par image en panne durable), puis
  `abortRecordingOnError` arrête l'enregistrement avec la cause.
  Côté relais (blueprints/survol3d.py), une absence légitime (404 du
  service, hors de France) est servie en tuile transparente 200
  (`TRANSPARENT_PNG` — PNG même pour l'ortho : le JPEG n'a pas de canal
  alpha) et gardée en mémoire 6 h (`_absences`) — chargée, donc jamais
  vide à la capture, et les retentatives ne repartent pas à la
  Géoplateforme — ; un échec passager sort en 503, jamais caché ; couche
  inconnue ou grille invalide reste un vrai 404. Relevé
  `view3d.tilesErrored`. L'aperçu ne retente pas : une tuile en erreur
  à l'écran n'y récupère pas. `whenIdle` (survol3d_map.js) : `idle` est
  une TRANSITION — sur une carte figée sans rien en chargement il ne se
  redéclenche pas, et l'attente partait au timeout plein à chaque appel
  (15 s par image de capture en panne durable). L'attente court-circuite
  donc quand `map.loaded()` est vrai — lu après deux frames, jamais en
  synchrone : la pose vient souvent d'être faite et les tuiles qu'elle
  demande n'entrent dans la pyramide qu'au rendu suivant.
  Bulle au clic sur une étape (`popupAt` en 3D) : hit-test sur les
  positions projetées (`stopAt` dans parcours_3d.js, tolérance 6 px sur
  les centres des pastilles, `stopPx` du relevé), même bulle qu'en 2D
  (`fillStopBubble` exposé par parcours_plan.mjs) ancrée à la position
  projetée de l'étape et re-ancrée à chaque frame tant que la caméra
  bouge (`moveMapPopup` de mapgl.js) ; fermée à la sortie de la vue et
  au clic vide. « Déplacer » sort de la vue puis délègue à la 2D.
  Invalidation du plan à la bascule : la couche `parcours` reste visible
  dans les deux vues (aperçu des fiches en 3D) et sa fonction de style
  neutralise ses géographies selon `is3d()` — OpenLayers sert sinon son
  rendu en cache : étapes 2D en doublon sur la carte 3D à l'entrée, plan
  vide au retour (constat 2026-12-21). parcours_data.js invalide la couche
  (`changed()`) sur `mygcflow:parcours-view`. Le test pixel de la spec
  (« le plan est repeint dans les deux sens ») mesure la couleur réelle au
  centre de la pastille n° 1 : identique = cache figé.
  **Projection du relief (leçon 2026-12-20)** : `map.project(lngLat)`
  de MapLibre 5 EST terrain-aware (`locationToScreenPoint` consulte
  l'altitude via `_pixelMatrix3D`, exagération comprise) MAIS se dégrade
  SILENCIEUSEMENT à plat tant que les tuiles de relief couvrant le point
  ne sont pas chargées (altitude lue 0) — jusqu'à ~30 px d'écart vertical
  sur une étape. Les marqueurs, eux, s'élèvent dès le premier rendu du
  relief : cliquer tôt sur `stopPx` manque la cible. Un test qui clique
  une étape doit attendre la stabilisation de `stopPx` (deux relevés
  identiques à ~400 ms d'intervalle, cf. la spec « clic sur une étape »).
  Autres pièges mesurés : les moteurs de page sont `Object.freeze`
  (monkey-patcher `popupAt` pour sonder échoue en silence — instrumenter
  le code à la place) ; la bulle (ol.Overlay `stopEvent: true`) avale
  les clics qui tombent sur elle — un « clic vide » de test doit être
  vérifié sur le canevas (`elementFromPoint` retourne
  `maplibregl-canvas`), pas sur la bulle ni les panneaux.
  Regard libre pendant la lecture : écart `{ bearing, pitch }` mémorisé
  (`look` de parcours_3d.js, dans le relevé), appliqué par-dessus la pose
  guidée dans `frame` — sans lui `jumpTo` effacerait le geste à l'image
  suivante — y compris à la capture : la vidéo reproduit l'écart pris en
  aperçu, conservé d'une lecture à l'autre dans la même vue (audit 2.5 —
  l'exclusion à l'enregistrement était délibérée mais incohérente avec
  l'aperçu) ; le geste, lui, reste bloqué pendant l'enregistrement.
  `lookFrame` du relevé est posé DANS la branche qui ajuste réellement la
  pose : une régression qui soustrairait la capture au regard le viderait,
  le test d'export ne passerait plus.
  Piège des arrêts de lecture en test : `#btnQuickStop` est caché au repos —
  son clic exige une lecture encore en cours, or la lecture est en temps
  réel et peut finir avant le clic quand la machine est chargée (échecs de
  lot du 2026-12-21, jamais en isolation). Pour un arrêt d'échafaudage —
  pas une assertion d'interface — utiliser le helper `stopPlayback(page)`
  de la spec (appel API `stopAnimation()`, sans effet si déjà au repos) ;
  les clics d'interface restent légitimes en pause, où le bouton est
  visible de façon certaine. Glisser capté en pointer events sur
  le canevas (180° par largeur traversée, 90° par hauteur, pitch borné
  ±70 puis pose finale bornée [0, 85]) ; gestes natifs (dragPan,
  dragRotate, doubleClickZoom) coupés pendant la lecture
  (`data-playback-state` de `#controlBar`, MutationObserver — la pause
  compte comme 'running'), rétablis au repos. En pause aucune image
  n'est pilotée : la pose est reposée au geste dès qu'aucune frame n'est
  arrivée depuis 100 ms (`performance.now() - lastFrameAt`). Double-clic
  réaligné à zéro. `camera.pose()` retourne un objet frais à chaque
  appel (trackPoseAt/lerpPose) — mutation sans danger.
  Le regard libre est retenu par le relief en temps réel (`posePitchCeiling`
  de survol3d_camera.mjs, appliqué dans `frame`) : le plafond de la
  trajectoire ne vaut que pour la pose guidée — pivoter déplace la caméra
  vers un relief jamais sondé, et l'écart d'inclinaison annule le
  redressement. L'altitude est lue par `map.queryTerrainElevation` — relief
  RENDU, exagération comprise, cohérent au point visé comme aux échantillons
  — tuile absente = échantillon ignoré, aucune donnée = pas de contrainte.
  Derrière la caméra, ce sont les tuiles mères grossières qui répondent
  (repli de la pyramide) : un monde de test en tuiles y est non
  déterministe, le test e2e patche `maplibregl.Map.prototype.
  queryTerrainElevation` (résolution dynamique, vaut pour la carte créée) ;
  la géométrie est aux tests unitaires. Relevé `lookGuard` du snapshot :
  plafond calculé et couverture des sondes. Attention au zoom automatique
  en test : la caméra recule vers 12.4 sur les trajets rapides de la
  fixture, la portée caméra passe de ~3 km à ~12-19 km.
  Réglages non repris par la 3D (couleurs par type de cache — les points
  vectoriels le sont depuis le 2026-12-26, images `v-…` de
  survol3d_map.js, relevé `view3d.vectors` —, effets animés à l'arrivée des mises en avant) : signalement au
  point d'usage plutôt que blocage (audit 2.5) — pastille « 2D » à même
  le libellé (`.p3d-2d-badge`, purement CSS sur la classe
  `parcours-view-3d` que syncButton pose sur `<body>`, avec infobulle) ;
  l'option « Par type de cache » ne peut pas être badgée (élément de
  liste déroulante) : syncButton suffixe son texte le temps de la vue
  (libellé d'origine conservé dans `dataset.p3dBaseText`, restitué en
  2D — le suffixe n'est PAS extrait d'un template literal, pybabel ne
  les y lit pas). Les notes de bloc `parcours3dPointsNote`/`TrailNote`
  (CONTEXT_BLOCKS_3D) complètent. Relief coupé : le curseur d'intensité
  est désactivé (`syncTerrainDependents`, appelé à l'affichage des
  réglages, à l'application des valeurs caméra et au changement de la
  case — avant le garde-fou `survolMap`) ; l'ombrage, calque indépendant
  lisible à plat, reste actif. Clarté des réglages (lot 8C.4) :
  `syncTerrainDependents` pilote en outre le bouton de remise à ×1
  (désactivé — pas caché — au neutre ou relief coupé), la ligne
  d'explication du curseur désactivé (visible seulement relief coupé —
  une commande désactivée ne reçoit pas le survol, l'infobulle n'y
  dirait rien) et le repère de ×1 sur la piste. Piège du repère : posé
  en `<span>` après l'input, un élément positionné se peint AU-DESSUS
  du pouce du curseur (shadow DOM compris) — exactement à ×1 il
  traversait le pouce d'une ligne ; d'où son masquage au neutre, dont
  la disparition confirme la position. Sa graduation est à
  `calc(20% + 4.8px)` et non 20 % sec : le pouce de 1 rem parcourt la
  piste moins sa propre largeur. La remise passe par la voie normale
  (input.value + événement input) — enregistrement temporisé, élagage
  des surcharges et état dérivé des préréglages sans rien de spécial.
  Indication « Certains réglages 3D sont propres à ce parcours »
  (`.p3d-follow-note`, une ligne au-dessus de chaque instance du
  bouton) : visibilité synchronisée dans `syncFollowGlobalUI`.
  Qualité adaptative de l'aperçu (survol3d_quality.mjs, pur — décisions
  aux tests unitaires) : pixelRatio piloté par la cadence mesurée de la
  lecture, fenêtres 2 s / médiane, cran ×0,7 sous 24 i/s, plancher 0,4,
  remontée ÷0,7 au-delà de 48 i/s après 2 fenêtres confortables, plafond
  = densité écran, mémoire de session seule. Jamais en enregistrement.
  Le chromium headless e2e rend en LOGICIEL — naturellement lent, l'adaptation
  s'y enclenche sans throttling : un test « machine rapide » n'y est pas
  vérifiable, le test e2e passe par Emulation.setCPUThrottlingRate CDP
  — APRES le démarrage de la lecture : sous le ralenti, les tuiles
  manquent, le freinage playbackRate fige la production de frames et il
  n'y a plus rien à mesurer. Conséquence de l'adaptation enclenchée en
  e2e : canvas.width / devicePixelRatio ne vaut PLUS la taille affichée
  (le bitmap suit le pixelRatio de MapLibre, pas l'écran) — mesurer en
  taille CSS (canvas.cssWidth/cssHeight du relevé), sinon décalage
  proportionnel à la densité (test « lecture et saut », 2025).
  Cache d'altitudes au point près (fetchElevations de parcours_3d.js,
  niveau module) : mailles 1e-4° (~11 m, plus fin que le pixel Terrarium
  ~30 m du zoom 12 — sans perte), valeurs inconnues jamais gardées. La
  sonde superpose presque totalement ses éventails (poses à 0,27 s,
  tête à quelques mètres l'une de l'autre) : ~95 % de redondance même
  en mouvement continu — dédoublonnée avant l'envoi ; les re-sondes
  (réouverture, exagération, reconstruction) ne repostent plus rien.
  Test e2e : réouverture = 0 point posté. Éviction FIFO à 100 000.
  Les demandes EN VOL sont partagées par maille (elevationInflight) —
  une sonde abandonnée en pleine requête ne double pas la suivante.
  Piège d'observabilité : `terrainCamera.current` est transitoirement
  VRAI pour la sonde « vide » d'avant l'arrivée des altitudes (values
  null — la clé inclut leur présence) ; une attente de la sonde réelle
  doit scruter `probed && current` ensemble.
  Géométrie de la trajectoire mémoïsée dans buildCameraTrack (WeakMap
  indexée sur la source + signature des réglages de géométrie) : elle
  coûte ~40 ms pour une vidéo de 10 min et était refaite 3-4 fois par
  reconstruction (caméra, sonde du relief, caméra reposée au plafond,
  keyPoses de la préparation). Inclinaison, plafond et exagération sont
  hors signature — surcouche à chaque appel. CONTRAT : les sources
  (timelineSource) sont immutables — toujours remplacées en entier, jamais
  mutées en place, sinon la géométrie servie serait périmée.
  Antiméridien : la chronologie est déroulée à l'entrée de la vue
  (`unwrapAntimeridian` de survol3d_route.mjs — longitudes rendues
  continues en ordre de lecture, stops puis chemins des trajets) avant
  TOUT usage : interpolation de la tête, trait, caméra, vue d'ensemble,
  marqueurs. Sans lui, une traversée du méridien 180 sautait de −358° —
  la tête interpolée passait par la longitude 0, la caméra faisait le
  tour du monde. MapLibre affiche les longitudes continues sans
  correction (lon 180,1 = le point −179,9, copie du monde adjacente) ;
  seule la requête d'altitudes est re-normalisée à ±180 avant l'envoi
  (`fetchElevations` — le serveur valide la plage). La chronologie
  partagée de la page (2D) garde ses longitudes brutes : le déroulé est
  une copie propre à la vue 3D, faite dans `refreshData` comme
  `refreshDataNow`. Le test e2e (fixture my-finds-antimeridian.gpx, trois
  caches aux Fidji) mesure la longitude de la caméra le long de la
  traversée — vérifié qu'il échoue sans le déroulé.
  Caches de tuiles bornés (tilecache.py, tests/test_tilecache.py) :
  `survol3d_tiles/` (500 Mo, `MYGCFLOW_IGN_CACHE_MAX_MB`) et
  `elevation_tiles/` (200 Mo, `MYGCFLOW_ELEVATION_CACHE_MAX_MB` — aussi les
  profils 2D) évincent leurs fichiers les plus anciens au-delà de la
  capacité (jusqu'à 80 %, sans battement), balayage en tâche de fond au
  plus toutes les 10 min par cache (`note_write` après chaque écriture,
  synchrone testable en `sweep`) — une tuile évincée est retéléchargée,
  pas de LRU au contact (toucher chaque tuile lue doublerait les
  écritures disque).
- Vue 3D de « Mes Géocaches » (docs/globe-3d.md) : mêmes sélecteurs et mêmes
  ids que le Parcours (`#parcoursViewSwitchToolbar`, `#parcoursViewSwitch`).
  Préférence globale `main_view_3d`, à remettre à `false` en sortie, page fermée
  d'abord (`globe-3d.spec.mjs`). Relevé `getGlobeSnapshot()` : `points` donne le
  pixel de chaque trouvaille affichée, null derrière la Terre ou une montagne :
  il monte à l'arrivée des altitudes, le relire à chaque essai. Relief : relevé
  `relief` (null de loin ou coupé ; `strength`, `layers[].hidden`), tuiles de test
  en rampes de 100 à 865 m. OpenLayers
  dessine toujours les points : `vectorSource`, `seekAnimationToDate` et
  `forEachFeatureAtPixel` restent valables en 3D. Une nouvelle couche de la page
  principale est masquée en 3D sans `globeKeep: true` et un `postrender` qui
  projette par `globeProjector()`. Caméra et ambiance : préférence globale
  `globe3d`, à remettre aux valeurs d'usine (`GLOBE3D` du même spec) ; relevés
  `pitch`, `bearing`, `heading`, `look`, `shade`. Valeurs des zones peintes sur
  le globe : `getZoneLayerDebugState().globeLabels` (vide en 2D, `labels` restant
  le relevé d'avant chevauchements). Avec le suivi de caméra,
  « Prévisualiser » prépare d'abord la carte (`preparing`, `preparation`) :
  attendre `previewPlaybackState() === 'playing'`. Un écouteur `precompose` de la
  carte ne doit jamais renvoyer `false` : OpenLayers coupe les suivants, dont
  l'alignement du globe. La fixture `my-finds.gpx` date ses trouvailles
  du 1ᵉʳ au 6 janvier 2026 (date du log), pas 2025 (`<time>`).
- Page Statistiques (`/stats`, docs/page-statistiques.md) : sans carte ni
  `index.js` — signal `window.mygcflowStatsReady` (pas `mygcflowReady`),
  relevé `getStatsPageSnapshot()` (`cards[].keys/series`), pas de modale de
  première utilisation. Les tableaux de bord (`dashboards.json`, préférence
  globale hors `settings.json`) sont partagés par le run : un spec qui en
  pose appelle `DELETE /api/dashboards` en entrée et en sortie (fichier
  absent = tableau de bord par défaut à la visite suivante). Les thèmes de
  couleurs de la page (`themes`, `theme` du document) vivent dans ce même
  fichier : le même `DELETE` les remet à zéro. Ils posent les variables
  `--chart-*` en style en ligne sur `<html>` : lire une couleur par
  `getStatsPageSnapshot().colors` plutôt que dans la feuille de style
  (exemple : `stats-themes.spec.mjs`). Pour un rendu
  sur beaucoup de données sans toucher la base, intercepter
  `GET /api/stats/finds` par `page.route` (format : stats_finds.py).
  `/api/stats/dnf` et `/api/stats/owned` comptent toutes les données (aucune
  position requise, DNF post-trouvaille et caches sans date inclus) — ne pas
  les « corriger » vers la sémantique des routes carte, qui écarte les caches
  sans coordonnées et les DNF résolus. `PUT /api/dashboards` sans en-tête
  `X-Dashboard-Rev` reste inconditionnel ; la page l'envoie (révision = sha1
  du fichier au chargement) → un PUT direct dans un spec fait échouer la
  sauvegarde suivante de la page (409 → dialogue de conflit, testé dans
  `stats-page-save.spec.mjs`).
  Ses menus de filtres (Tom Select) sont rattachés à `<body>`
  (`dropdownParent`) : les ouvrir par `el.tomselect.open()` puis cliquer
  `.ts-dropdown:visible .option[data-value=…]` — helper `pickFilter` de
  `stats-page-helpers.mjs` ; le `<select>` d'origine est masqué, pas de
  `selectOption` dessus. Les tests de sources (lot 4) importent les logs de
  Mes poses (`POST /api/logs/clear` en entrée et en sortie) et créent un jeu
  Évolution par l'API (import = tâche à suivre sur `/tasks/<id>`), supprimé
  en sortie.
  Retour à la carte (lot 6) : cliquer une valeur ECharts à l'écran via
  `chart.convertToPixel({ seriesIndex }, [index de clé, valeur])` + la
  position du conteneur (helper `markPosition`) ; le lien écrit
  `localStorage.filtersSelection` (propre au contexte du test, rien à
  remettre). « Envoyer en panneau vidéo » écrit `stats.panels` : remettre
  `{stats: {enabled: true, panels: []}}` en sortie. La vidéo animée
  s'enregistre en temps réel (durée minimale 6 s) puis passe par
  `/process_recorded_video` : attendre `getStatsPageSnapshot().video.phase
  === 'done'` et supprimer le MP4 (`video.folder` / `video.file`) par `fs`
  — `/api/videos/delete` convient aussi depuis que MYGCFLOW_TRASH_DISABLED est posé en e2e.
  Un test qui nomme l'année en cours (« 2026 (en cours) », « Cette année »
  sur la fixture de janvier 2026) appelle `setToday(page)` de
  `stats-page-helpers.mjs` AVANT d'ouvrir la page (15/11/2026, horloge qui
  avance : ECharts la lit pour ses transitions) — sinon il casse le
  31 décembre (année complète) et les années suivantes (2026-12-31).
  Date du jour (périodes relatives, « à date », série en cours) :
  `page.clock.setFixedTime` avant d'ouvrir la page — mais pas pour aller
  ensuite sur la carte : son sélecteur de dates (Tempus Dominus) lève
  « this.addInput is not a function » sous horloge figée (relever les
  erreurs de page avant d'y aller) ; puis une autre date et un `visibilitychange`
  envoyé au document — la page relit la date sans rechargement (exemple :
  « passage à une nouvelle année » dans `stats-page-save.spec.mjs`). Depuis
  le découpage en huit fichiers par domaine (`stats-page-*.spec.mjs`,
  helpers et hooks dans `stats-page-helpers.mjs`), un nouveau test va dans
  le fichier de son domaine. Le test « base vide »
  (`stats-page-core.spec.mjs`) réimporte lui-même la fixture en sortant.
  Mode présentation : relevé `presentation` du même instantané ; le
  défilement automatique se teste avec le délai de 5 s (`expect.poll`
  avec un délai de 8 s), sans horloge figée.
  Cartes par zones (forme `map`, docs/carte-zones.md) : les contours
  arrivent APRÈS le premier dessin (« Chargement de la carte… ») — attendre
  `getStatsPageSnapshot().cards[i].zones.drawn > 0`, pas `rendered`. La
  fixture my-finds.gpx ne couvre que Paris : `stats-zones.spec.mjs` sert un
  jeu synthétique sur trois pays par `page.route('**/api/stats/finds')`
  (colonnes `zone_*`). Un clic de zone se simule par
  `echarts.getInstanceByDom(host).trigger('click', { componentType: 'series',
  name: '<id>', seriesIndex })` ; il ouvre `/?at=…&bbox=…`, appliqué par
  init.js (`window.mygcflowEntryLink.applied`), qui laisse l'aperçu EN
  PAUSE : l'arrêter (`#btnQuickStop`) en fin de test.
  L'en-tête des quatre pages vit dans `templates/_app_header.html` ;
  « Quitter » dans `app_quit.js` (bouton rendu seulement sous launcher.py :
  un spec appelle `quitApp()` par `import()` et intercepte `/api/quit`).
- Pas de timeline (`day_steps.mjs`) : quand « Par durée » / « Sur la
  musique » ne laisse pas une image par jour, `refreshTimingPlan` regroupe
  les jours sans trouvaille et pose `options.animation.daySteps`
  (`{ startDayNumber, dayCount, stepEnds }`). Le moteur compte alors en
  pas, pas en jours : `timePerDay`, `cameraPacingState.dayIndex`,
  `holdsByDay`, `recordingDayCount` et la simulation caméra
  (`steppedCameraSimulation`) sont par pas ; un pas s'affiche en un lot
  (`stepDatesFrom`). Tout nouveau code qui convertit un jour en instant
  vidéo doit passer par `stepIndexOfDayNumber` / `stepsShownForDays`. Un
  spec qui règle `dateStart`/`dateEnd` attend d'abord
  `waitForStableTimeline` : un rechargement tardif remet la plage par
  défaut, même en plein enregistrement (exemples « jours regroupés » de
  `video-export.spec.mjs`).
- `navigator.clipboard.readText()` rend des fins de ligne CRLF sous
  Windows : normaliser (`replace(/\r\n/g, '\n')`) avant de comparer un texte
  copié — exemple « écran de fin » de `parcours-page.spec.mjs`.
- Échec isolé en suite longue sous Windows, `beforeEach` expiré sur
  `waitForFunction(() => window.mygcflowReady === true)` avec une page
  vide : regarder les erreurs de console de la trace (`trace.zip` →
  `*-trace.trace`, `"messageType":"error"`). `net::ERR_ADDRESS_IN_USE` sur
  le chargement des modules `static/js/*` = ports clients éphémères du
  poste épuisés (chaque page charge ~200 modules) : environnement, pas
  régression — le test passe seul. Constaté deux fois sur
  `parcours-photos.spec.mjs` › « étape choisie retirée… » (2026-11-23).
- Visites du GPS Garmin (page Parcours, `gps_visits.py`) : le serveur e2e
  ne lit jamais les vrais lecteurs — run_server.py pose
  `MYGCFLOW_GPS_ROOTS` sur `<runtime>/gps`, où un spec dépose un faux
  dossier `Garmin/` (journal UTF-16 + PQ) et le retire en sortie ; les
  visites (table `gps_visit`, hors `/clear_database`, partagée par tous
  les parcours) se vident par `DELETE /api/parcours/gps/visits` en entrée
  et en sortie — exemple `parcours-gps.spec.mjs`. Le jour local d'une
  visite dépend du décalage : un spec règle `utc_offset_minutes` du
  parcours, sinon le fuseau du poste décide. L'import est une tâche de
  fond (202 + `/tasks/<id>`) : sur la fixture elle finit avant le premier
  relevé — pour voir le bloc de progression, ralentir `**/tasks/*` par
  `page.route` (exemple dans le même spec). Traces du GPS (`gps_tracks.py`)
  : le faux GPS prend aussi `Garmin/GPX/Current/` et `Archive/` (fixtures
  `parcours-trace*.gpx` copiées) ; datées par leurs points, pas par leur
  nom.
- Vider les processus orphelins si un run est tué : `taskkill /F /T /PID <id>`
  sur les `node.exe`/`python.exe` dont la ligne de commande contient
  `@playwright\test\cli.js`, `run-tests.mjs` ou `run_server.py`. Sous Linux :
  `pkill -f @playwright/test/cli.js` / `pkill -f run_server.py`. **Pas** le
  motif nu `cli.js` : il attrape aussi `npm-cli.js`, donc un `npm start`
  lancé par l'utilisateur dans un autre projet (arrivé le 2026-11-07).
- Sous Linux, config et données suivent la spec XDG : préférences et thèmes
  dans `$XDG_CONFIG_HOME/MyGCFlow` (`~/.config`), données dans
  `$XDG_DATA_HOME/MyGCFlow` (`~/.local/share`).

## Piège `.gitignore` et dossiers nommés `logs/`

`logs/` dans `.gitignore` (journaux runtime) est un motif nu : il ignore
**tout** dossier `logs/`, où qu'il soit — `static/logs/` (sources du favori
« Mes logs ») ne ressortait pas de `git status`. Exception posée :
`!static/logs/`. Si un nouveau dossier `logs/` doit être versionné,
ajouter sa propre exception. Même piège avec `images/` (dossier des images
de l'utilisateur en dev) : il attrapait `static/images/` — une nouvelle
vignette de fond de carte n'apparaissait pas dans `git status` ; exception
`!static/images/` posée le 2026-12-01.

Autre contrainte de ces sources : elles finissent sur **une seule ligne**
dans le lien `javascript:` (commentaires en lignes entières, instructions
terminées par `;`, pas de chaîne multi-ligne) — vérifié par
`test_bookmarklet_is_a_single_comment_free_line` dans
`tests/test_logs_api.py`.

## Expressions de style WebGL (OpenLayers 10.6)

Les styles `WebGLPoints` n'acceptent que les opérateurs d'OpenLayers :
`+ - * / % ^`, `clamp`, `floor`, `round`, `sin`, `cos`, `case`, `match`,
`interpolate`, `all`, `get`, `var`… — **pas de `max` ni de `min`** (calculer
en JS quand l'opérande est fixe, ou passer par `clamp`). Les styles purs
(`dnf_point_style.mjs`, `poses_point_style.mjs`) se testent sous Node ;
`tests/js/poses_point_style.test.mjs` contient un petit interprète pour
vérifier les valeurs calculées, pas seulement la forme des expressions.

## Piège OpenLayers 10 : `source.getTile()` hors du cache du rendu

Depuis OL 10, le cache de tuiles a migré côté renderer :
`source.getTile(z, x, y, …)` crée une tuile **neuve** à chaque appel, rangée
dans aucun cache partagé avec le rendu. Tout préchargement par
`getTile`/`tile.load()` est donc un leurre : la tuile n'est jamais
réutilisée à l'affichage, le test `getState() !== 2` est toujours vrai (le
budget part en totalité, même pour des tuiles déjà affichées) et les échecs
de ces tuiles fantômes gonflent `tileErrorCount` (corrigé le 2026-12-06).
Le préchauffage des vols de caméra passe par le **cache HTTP** du navigateur
(`fetch` CORS anonyme, même partition que les tuiles réelles) :
`basemap_prefetch.mjs` (`tileUrlsForView` + `createTilePrefetcher`,
déduplication LRU persistante, erreurs absorbées en silence), utilisé par
`prefetchBasemapTiles` de basemaps.js — cf. docs/fonds-de-carte.md.

## OpenLayers 10 : `tile.load()` relance une tuile ERROR en place

`ImageTile.load()` sur une tuile en état ERROR (3) recrée une `new Image`
fraîche, ré-applique le crossOrigin et ré-invoke la `tileLoadFunction` : la
tuile est relancée **en place** et le renderer la reprend, puisqu'elle est
restée dans son cache (vérifié dans le bundle vendoré ; vaut aussi pour les
tuiles IGN au `fetch` custom, qui passent par le même état ERROR). Les
relances bornées des fonds de carte vivent dans `tile_retry.mjs` (2
tentatives, backoff ~1,2 s / ~5 s avec jitter, module pur testé par
`tests/js/tile_retry.test.mjs`), branchées dans `watchTileErrors` de
basemaps.js : le comptage d'erreurs (`tileErrorCount`, toast, bilan de fin
d'enregistrement) n'a lieu qu'à l'**épuisement** des relances — ne jamais
compter sur le premier `tileloaderror`, et penser à `tileloadend` pour
retirer une tuile du suivi (2026-12-06). Symétrique de la relance : l'éviction
du cache du renderer **détruit** la tuile par `dispose()`
(`deleteOldest()` → `pop()` + `dispose()`, vérifié dans le bundle) — signal
utilisable pour annuler un chargement custom : `ignTileLoader` y branche un
AbortController (`tile_dispose_abort.mjs`, posé une fois par tuile, aborte la
tentative courante même après relance ; un abort n'est PAS une erreur, ne
jamais le compter ni `setState(3)` une tuile morte).

## `ol.source.StadiaMaps` retina : logique interne du bundle (2026-12-06)

Les fonds Stadia retina-capables de basemaps.js passent `retina: true`
(tuiles @2x nettes en capture haute densité et sur HiDPI — cf.
docs/fonds-de-carte.md). Mécanique vérifiée dans le bundle vendoré (OL 10.6) :
le `@2x` de l'url exige **à la fois** l'option `retina` et que la couche soit
retina-capable dans la table interne — or les couches **absentes** de cette
table (`stamen_toner_lite`, `outdoors`, `osm_bright`…) tombent sur le défaut
`retina: true` : un nouveau style Stadia ajouté à `STADIA_TOPO_LAYERS` gagne
donc le @2x sans rien de plus, SAUF s'il est explicitement `retina: false`
comme `stamen_watercolor` (pas de variante @2x chez Stadia : y passer
l'option serait mort). `tilePixelRatio` découle de la présence du `@2x`
(2 ou 1) : tout suit l'url. Verrou : `tests/js/stadia_retina.test.mjs` — si
OpenLayers est mis à jour et que cette logique change, il casse. Les
sources-sondes de `getBasemapTileUrl` portent le même `retina: true` :
vignette et carte doivent demander la MÊME url, sinon le cache navigateur se
déduble et la vignette ne reflète plus la production.

## ECharts : police des graphiques

Un graphique ECharts en canvas compose `font` à partir de `fontFamily` :
`'inherit'` y est invalide, le canvas l'ignore et garde **10 px
sans-serif**, quelles que soient les tailles demandées — sans erreur. La
page Statistiques passe la police réelle de la page
(`getComputedStyle(document.body).fontFamily`, jeton `font` de
`readTokens`) à `common()` de chart_echarts.mjs (corrigé le 2026-11-09).

Autre piège : `itemStyle.opacity: 0` sur un symbole s'applique aussi à son
étiquette — elle est dans la liste d'affichage, non masquée, mais
invisible. Un symbole porteur d'étiquette se rend transparent par sa
couleur (`rgba(0,0,0,0)`) : valeurs des mini-cartes par zones
(`zoneValueSeries`, docs/carte-zones.md).

Transitions : `setOption(option, true)` anime bien le passage d'un état à
l'autre sur une instance gardée, mais un `resize()` appelé derrière
redessine sans animation et TERMINE la transition d'un coup (barres qui
sautent, sans erreur). Ne redimensionner que si la taille a changé, avant
le `setOption` (`resizeIfNeeded` de stats_page_cards.js, 2026-11-30). Le
premier dessin d'une carte y est posé sans animation : un spec qui clique
une barre juste après un changement de période ou de filtres doit attendre
la fin de la transition (500 ms).

Une carte de chaleur (grille D/T, calendrier, grille de défi) est dessinée
sur **plusieurs canevas** : les cases sur un calque à part, ce qui suit
(titre de la grille de défi) sur un troisième. Copier le seul premier
canevas (`box.querySelector('canvas')`) donne une grille vide, sans
erreur — cas du peintre vidéo de stats_page_video.js, corrigé le
2026-11-15 en composant tous les calques. Pour une image, passer par
`getRenderedCanvas` / `getDataURL`, qui les assemblent.

## Piège `hidden` + classes d'affichage Bootstrap

Un élément qui porte `hidden` ET une classe `d-block`/`d-flex`/`d-grid`…
reste **toujours visible** : ces classes posent `display: … !important`, qui
l'emporte sur l'attribut. Pour un élément masqué par `hidden`, ne pas mettre
de classe `d-*` (`.form-hint` est déjà en bloc), ou ajouter une règle
`#id[hidden] { display: none !important; }` (cf. `#audioEndRow`). Côté tests,
vérifier aussi le cas MASQUÉ (`toBeHidden`) — c'est lui qui aurait révélé
« Image manquante » affichée sous une image bien chargée (2026-10-19).

## Ordre d'évaluation des modules

`ui.js` appelle ses fonctions d'init (`initUIElements`) **pendant sa propre
évaluation**, et `index.js` évalue les modules dans l'ordre de ses `export *`.
Un appel depuis `initUIElements` vers un module listé plus loin dans
`index.js` (ex. `stats_ui.js`) tombe dans la zone morte de ses `let` :
`ReferenceError`, tout le graphe échoue, et la page n'atteint jamais
`mygcflowReady` (symptôme E2E : tous les specs expirent sur
`waitForFunction(() => window.mygcflowReady === true)`, avec en cascade des
« Cannot access 'defaultGcColors' / 'lastDbHasData' before initialization »).
Un tel module s'initialise lui-même en fin de fichier (cf. `stats_ui.js`).
Même piège à l'intérieur d'ui.js : une `const` déclarée plus bas
que le point d'init est dans la TDZ pendant l'évaluation — une fonction
d'init qui l'atteint (ex. `syncDiscoverySourcesHint` →
`DISCOVERY_SOURCE_KINDS`, 2026-12) interrompt le corps du module, et TOUTES
les const/let situées après ne s'initialisent jamais (cascade de TDZ
« DATE_PICKER_IDS »…). Déclarer ces const en tête de fichier, comme
`FILTER_OPTION_COUNT_DIMS`. Le piège vaut AUSSI pour les accès indirects
`pkg.xxx` (le namespace de l'import circulaire `./index.js`) : lire une
liaison ré-exportée d'un module postérieur à ui.js pendant l'init jette
le même `ReferenceError` — `syncPlaybackPausedAttr` calcule la pause sur
la classe du bouton et `playbackUiState`, locaux, jamais via
`previewPlaybackState()` qui lit `pkg.isRecordingActive` de mapgl.js
(constat 2026-12 : page morte au démarrage, tous les specs expirés sur
`mygcflowReady`).

## Filtrage 100 % client — pas de filtrage serveur

Le filtrage des trouvailles est intégralement côté client
(`filterFeaturesClientSide`, filter_model.mjs — déplacé hors de bdd.js le
2026-12-25 pour le rendre testable unitairement, cf. la matrice de
tests/js/filter_model.test.mjs) : le serveur ne sert que le jeu GeoJSON
complet (`/get_geojson_points`). La route `/filter_caches`, `filter_session`
(bdd.py), le repli SQL `build_lab_features_matching` (lab_geojson.py) et toute
la machinerie d'index/filtrage de `geojson_cache.py` ont été retirés
(2026-12) — il ne reste là que le cache du jeu de base, persisté dans
`geojson_data.json` avec son enveloppe de validation `geojson_envelope.json`
(version, empreinte zones, révision du jeu « carte »).

## Révision du jeu « carte » (db_meta.py)

La validité du cache GeoJSON — et l'empreinte `f<n>` de
`/api/stats/data_revision` — se lit sur le compteur `data_revision` de la
table `db_meta` (migration v46), PAS sur la date de modification du fichier
SQLite : celle-ci changeait à toute écriture sans rapport (parcours, logs,
`last_hit_at` du cache d'itinéraires), et le jeu — plusieurs secondes à
reconstruire, des dizaines de Mo réécrits — était régénéré à chaque retour
sur la carte. **Contrat : toute mutation du jeu « carte » (table `geocache`
— import ou vidage — et découvertes Labs) incrémente le compteur DANS SA
TRANSACTION** via `db_meta.bump_data_revision(session)` — côté Labs, le
helper `_bump_revisions` de lab_store.py le fait avec la révision de la
collection. Les chemins sont ceux qui appelaient déjà
`geojson_cache.invalidate()` ; celui-ci survit par prudence mais ne doit
plus rien à la correction : un appel manqué ne sert plus de données
périmées. La révision voyage avec les données — restaurer une sauvegarde
restaure sa révision, et le cache d'avant la restauration ne correspond
plus. Même table : `geocaches_imported_at`, vraie date du dernier import
« My Finds » (le `loadDate` de `/db_status` — la mtime du fichier, que
toute écriture avançait, n'est plus qu'un repli pour les imports antérieurs
au suivi). Lecture : `db_meta.data_revision(db.session)`, relue à chaque
requête — jamais mémoïsée. Le chargement du cache persisté est différé à la
première lecture (l'instance de `geojson_cache.py` est créée à l'import de
bdd.py, avant toute application). Tests : tests/test_data_revision.py.

## Sauvegardes d'avant migration (migrations.py)

La copie `geocaching.db.v<N>.bak` n'est faite que si la base contient des
données utilisateur : `_has_data` inspecte TOUTES les tables — « Vider la
base » ne vide que les géocaches, et parcours, Labs, logs ou visites GPS
(non réimportables) y survivent. **Ajouter une table au schéma = décider de
son camp** : rien à faire si elle porte des données utilisateur (elle
compte d'office) ; l'ajouter à `_TABLES_SANS_DONNEES` si elle est
rédérivable comme `route_leg_cache` — sinon sa seule présence peuplée
déclencherait des sauvegardes sans objet. Les copies sont purgées à chaque
démarrage au-delà des `BACKUP_KEEP_COUNT` (3) plus récentes — avant, une
par version migrée s'accumulait indéfiniment (~1 Go chez un utilisateur des
premières versions pour une base de 30 Mo). Seuls les fichiers exactement
nommés `<base>.v<N>.bak` sont reconnus et éligibles à la purge.
Workflow des migrations : docs/distribution.md.

Règles associées (migration v47 et test de garde) : `geocache.gc_code` est
indexé — toute recherche par code balayait la table (~10× plus lent mesuré
sur 24 000 caches). `ix_geocache_type_date` et `ix_geocache_published_date`,
morts depuis le filtrage 100 % client, sont supprimés : ne pas les réintroduire
— aucune requête serveur ne filtre ni ne trie sur `cache_type` ou
`published_date`. **Un `DEFAULT` SQL dans une migration impose le
`server_default` du modèle** (sinon bases neuves et migrées divergent ;
`test_fresh_schema_defaults_match_migration_era` impose l'inventaire exact).
Le schéma n'est retouché qu'au démarrage — l'import GPX ne rappelle ni
`create_all` ni de helpers de schéma (l'ancienne machinerie
`ensure_geocache_*` de bdd.py, supprimée, recréerait les index morts ;
la migration v1, qui la déléguait, en est devenue autonome à comportement
identique — une migration publiée reste rejouable quand ses dépendances
disparaissent).

Réglages de connexion de la base principale (extensions.py, posés dans
create_app) : `PRAGMA foreign_keys = ON` sur chaque connexion du pool —
les ForeignKey des modèles sont APPLIQUÉES, pas décoratives. Deux
conséquences : une insertion de ligne fille sans parent (parcours_photo
sans parcours, etc.) est refusée, y compris dans une fixture de test — la
fixture doit créer le parent d'abord ; et toute suppression de lignes
parentes doit supprimer les filles avant la mère, comme le font déjà
parcours_store.delete, lab_store.clear_labs et log_store.clear_logs.
Journal WAL, posé une fois au démarrage (persistant dans le fichier) :
lectures possibles pendant la transaction d'un import. Conséquences :
la sauvegarde d'avant migration passe par l'API backup SQLite (une copie
du fichier principal laisserait les pages du -wal de côté) ; la taille
affichée cumule fichier principal et -wal ; une restauration manuelle de
`.vN.bak` doit aussi supprimer les éventuels reliquats `geocaching.db-wal`
et `geocaching.db-shm` (absents après une fermeture propre), sinon leur
rejeu corrompt le fichier restauré — cf. docs/distribution.md.

## Traductions

Source en français (`msgid`), anglais et allemand en `msgstr` — et dans le
catalogue FR, `msgstr` doit reprendre le `msgid` (exceptions : msgids anglais
historiques comme `Cancel`→`Annuler`). Commandes dans README.md
(pybabel extract/update/compile + `check_missing_translations.py`). Le
`-k _tr` de l'extract est obligatoire : sans lui, les chaînes passées par
`_tr()` (settings_manager.py, task_manager.py) disparaissent en silence du
pot — une quinzaine de msgids. Ajouter une langue : `docs/translations.md`.
Remplir une nouvelle traduction : la bibliothèque babel elle-même —
`read_po(io.BytesIO(data))` (matérialiser avec `list(catalog)` avant toute
écriture : la lecture est paresseuse), poser les msgstr, retirer les
drapeaux `#, fuzzy` (`message.flags.discard('fuzzy')` — pybabel update
devine d'une chaîne proche et le fuzzy est ignoré à la compilation), puis
`write_po(buf, catalog)` — arguments dans CET ordre, vérifié byte-identique
à la sortie de pybabel update. Ne jamais utiliser polib (reformate tout).
Vérifier après `extract` que le diff de messages.pot est petit (références
de lignes + nouvelles chaînes) : un extract incomplet — mots-clés `-k`
manquants, ou un fichier nommé `nul` à la racine (réservé Windows, brise
os.path) — tronque le pot, et l'`update` suivant passe des centaines de
chaînes en obsolètes puis les recrée VIDES (double incident du 2026-12-19).
En cas de catastrophe : les traductions restent lisibles dans les entrées
`#~` obsolètes — récolter msgid→msgstr avec read_po (actif prime), restaurer,
update, remplir.
Côté JS, seul helper : `t()` via `pkg.t(...)` ; l'appeler **hors** d'un
template literal, sinon pybabel ne l'extrait pas — et sans chaînage
optionnel : `pkg.t?.('…')` n'est pas extrait non plus (chaîne absente du
`.pot`, jamais traduite).

**Piège regex (JS) :** un guillemet double littéral dans une expression
régulière (`/[;"
]/`, `replace(/"/g, …)`) fait croire au lexer JS de
pybabel qu'une chaîne s'ouvre : tous les `t()` qui suivent dans le fichier
disparaissent de `messages.pot`, sans erreur, jusqu'à ce qu'un autre
guillemet le resynchronise (cas de l'export CSV de `stats_panels.js`,
corrigé le 2026-10-19). Écrire `\x22` dans la regex. Même famille : un `/`
non échappé dans une classe (`/[\\/:*?]/`) ferme la regex pour pybabel —
écrire `\/` (cas de `fileSafe` dans `stats_page.js`, aujourd'hui `stats_page_card_actions.js` ; avec un guillemet
dans la regex de son export CSV, 38 textes de la page Statistiques
n'étaient pas traduits, corrigé le 2026-11-08). Contrôle : une ligne
`t('…')` sans référence `#: fichier:ligne` dans la pot.

**Piège fuzzy :** `pybabel update` apparie les msgids nouveaux/renommés aux
msgstr les plus proches et marque `#, fuzzy`. Si le drapeau est retiré sans
corriger le msgstr, des textes sans rapport s'affichent (ex. le bouton
« Télécharger la mise à jour » est devenu « Vérifier les mises à jour »).
Après un `update`, `grep fuzzy translations/*/LC_MESSAGES/messages.po` et
corriger avant `compile` — ou lancer `pybabel update` avec
`--no-fuzzy-matching` et traduire les chaînes vides ensuite.

**Piège `nul` (Windows) :** un fichier littéralement nommé `nul` à la racine
(créé par un redirect `> nul` sous Git Bash — nom réservé Win32) fait
**avorter `pybabel extract` en silence** : `messages.pot` ressort vide et
l'`update` suivant obsolète tout le catalogue (`#~` partout). Vérifier
`grep -c "^msgid" messages.pot` après l'extract (~5900+ au 2026-12-31 — le
chiffre croît avec le projet : comparer au pot de HEAD plutôt qu'à une
constante). Suppression
du fichier : `cmd //c "del nul"` échoue, utiliser
`python -c "import os; os.remove(r'\\?\C:\chemin\nul')"`.

## Cartes par zones : données générées

`static/geo/` et `geo/match/` sont **produits** par
`python tools/build_geo_zones.py` à partir de `geo/recipes/*.json` : ne
jamais les modifier à la main, corriger la recette et relancer (mapshaper
vient de `npm install`, Node 24 convient ; `--offline` réutilise
`geo/.cache/`). La construction est reproductible à l'octet : un diff git
après reconstruction signale un vrai changement. Les ids de zone ne doivent
jamais changer (ils seront stockés dans les tableaux de bord). Ajouter un
pays : `docs/zones-ajouter-un-pays.md` ; moteur : `docs/carte-zones.md`.
Tests : `tests.test_geo_zones` (générique, points témoins) et
`tests.test_zones` (synthétique).

## Tests unitaires JS

`npm run test:unit` (`node --test "tests/js/*.test.mjs" "test_*.mjs"`, aucune
dépendance, Node 22 comme 24) : modules purs de `static/js/*.mjs` sans DOM.
Un module importable ainsi ne doit tirer ni `index.js` ni le DOM dans sa
chaîne d'imports. Deux emplacements historiques : `tests/js/*.test.mjs`
(convention récente) et `test_*.mjs` à la racine — ces derniers n'étaient
couverts par aucun script ni workflow avant 2026-12, et une régression y
est restée invisible (test Stats Adventure Labs rendu obsolète par le
registre de métriques du Parcours, qui exclut `year` au profit de
`trip_day`/`hour`). Le workflow `video-tests.yml` lance désormais
`npm run test:unit` et `python -m unittest discover -s tests -t .` sur
push/PR — avant, les tests Python ne tournaient qu'aux releases
(`release.yml`). Les noms de fichiers se recouvrent parfois entre les deux
emplacements (`timeline_model`, `images_model`, `images_render`) : suites
distinctes toutes deux maintenues, avec un recouvrement partiel (certaines
fonctions, comme `cubicBezier`, y sont testées deux fois sous des intitulés
différents). Les fusionner demande un tri sémantique non fait à ce jour —
en attendant, mieux vaut une redondance qui passe qu'une couverture morte.

## Tests Python : isolation de la vraie base — `import app` la migre

`app.py` crée l'application **au niveau module** (`app = create_app()`, pour
le serveur de développement, le CLI flask et le lanceur) : un simple
`from app import create_app` — que font la plupart des modules de test —
exécute `create_all`, les migrations et l'entretien sur la vraie base de
développement dès la collection pytest, avant tout test et quelle que soit
la base temporaire passée ensuite à `create_app`. Sans la redirection
`MYGCFLOW_DATA_DIR` de `tests/conftest.py` (posée comme
`MYGCFLOW_CONFIG_DIR`, avant tout import de test), lancer la suite mute les
données du développeur : la purge des sauvegardes d'avant migration y a
effacé une quarantaine de `.vN.bak` réels (v0–v42) le 2026-12-28, à la
première suite lancée après son introduction — diagnostic par sondes :
`pytest --collect-only` suffisait à purger, `import app` aussi. **Tout
effet de bord au démarrage de l'app (migration, purge, entretien) touche la
vraie base dès qu'un processus importe `app` sans redirection** — y compris
les scripts de `tools/` : ne jamais en introduire un destructeur sans
mesurer cette surface.

## Tests Python : import GPX et arbre pays/régions

`uploadBdd` réécrit `paths.country_state_path()` (liste des filtres
Pays/Région) — une base SQLite temporaire ne suffit pas à l'isoler. Un test
qui importe doit détourner ce chemin (`mock.patch('paths.country_state_path',
…)`, cf. `test_log_store.py`), sinon le vrai `instance/country_state.json`
ne liste plus que les pays de la fixture, et l'app ne le reconstruit que
s'il manque (cas constaté le 2026-11-07 : filtres réduits à la France).

## Tests Python : aller-retour complet d'un thème

`tests/test_profile_roundtrip.py` envoie un thème dont **chaque feuille** de
`MapProfile` est mutée à une valeur non par défaut, puis vérifie le PUT → GET
et l'export → import. Il est né des pertes silencieuses constatées le
2026-12-06 : la section `zones` n'était pas fusionnée par le PUT et
`map.ign_overlays` manquait dans `_profile_to_dict` — le client envoyait ces
blocs, le serveur répondait succès, et les valeurs disparaissaient au
rechargement. Depuis, les sections du PUT sont `PROFILE_SECTIONS` (dérivées
de la dataclass) et `_profile_to_dict` est un simple `asdict()` : un nouveau
réglage de thème n'a plus rien à déclarer côté serveur. En revanche le test
exige que chaque feuille soit relue **non par défaut** : une feuille dont la
mutation générique est invalide (liste fermée, ensemble numérique) tombe au
défaut des deux côtés et ne vérifie rien — il faut alors une entrée dans
`MUTATION_OVERRIDES` du test avec une valeur valide (le message d'échec liste
les feuilles concernées). Attention aux pièges rencontrés : `exits` et
`entrances` sont deux tables distinctes dans poses_names, et
`poses_effects.level` est recalculé par la coercition (inutile de le muter).

Côté client, la sauvegarde d'un thème n'envoie plus que les **feuilles
modifiées** depuis le chargement ou la dernière sauvegarde (diff récursif de
`static/js/profile_diff.mjs`, référence posée par `_markSaved` dans
profiles.js) : chaque page sérialise le thème entier depuis `pkg.options`,
y compris les blocs qu'elle ne règle pas — figés au chargement — et les
renvoyer écrasait les réglages faits depuis une autre page ouverte en
parallèle (`profile-concurrent-save.spec.mjs`). Le diff compare deux
sérialisations issues du même chemin (`loadCurrentSettings` +
`_payloadFromSettings`) : un bloc sans contrôle sur la page s'y sérialise de
façon stable, ne produit jamais de différence et n'est jamais renvoyé — un
nouveau réglage de thème n'a rien à déclarer non plus côté client. Seuls la
création et « Enregistrer sous… » partent en payload complet
(`{ full: true }`). Un PUT sans aucune feuille modifiée est sauté (pas
d'écriture ni de rotation du `.bak` pour rien). Limite connue et acceptée :
deux onglets modifiant la MÊME feuille restent en « dernier écrivain
gagne », sans contrôle de révision.

Même famille : une lecture des réglages en échec (`catch` de
`loadCurrentSettings`) vaut `currentSettings = null`, JAMAIS des valeurs par
défaut de substitution — celles-ci ne décrivaient ni le thème ni l'état
affiché, et la sauvegarde suivante les écrivait dans le thème. La sauvegarde
refuse alors d'écrire (`_buildProfilePayload` renvoie null + toast, les trois
appelants interrompent leur chaîne) et `_markSaved`/`_recomputeDirtyState`
ne touchent à rien tant que la lecture échoue — la marque « modifié » reste
allumée, direction sûre (`profile-save-protection.spec.mjs`, sabotage par
getter qui lève sur `options.point`).

Même famille : la suppression d'un thème passe par la Corbeille du système
(`recycle_bin.send_to_trash`, comme les vidéos) — un thème effacé par erreur
se récupère ; à défaut de Corbeille elle est définitive et le serveur renvoie
`recoverable: false` pour que le toast l'annonce honnêtement. OSError
(fichier verrouillé) → 409, rien n'est supprimé. Le `.bak` et l'éventuel
`.corrupt` suivent le thème en meilleur effort. Le RENOMMAGE n'utilise pas
la Corbeille (`_remove_profile_file` reste un unlink) : le contenu est déjà
réécrit sous le nouveau nom, la Corbeille n'aurait qu'un doublon. Tests :
mocker `settings_manager.recycle_bin.send_to_trash` — la vraie Corbeille de
la machine ne doit jamais recevoir les fichiers jetables des tests, c'est
pourquoi `MYGCFLOW_TRASH_DISABLED=1` est posé dans tests/conftest.py et
tests/e2e/run_server.py (suppression définitive dans toute la batterie) ;
test_linux_tools.py, qui vérifie send_to_trash lui-même, retire cette
variable dans son setUp.

Même famille : les thèmes illisibles sont marqués dans la liste au lieu de
n'être découverts qu'au clic. Le scan (`_build_profile_cache`) remplit
`_corrupt_names` des fichiers qu'aucune copie .bak n'a pu restaurer (un .bak
valide guérit — pas de flag), remonté par `corrupt` dans
`/api/profiles?details=1` ; le client en tire `_corruptNames`
(profiles.js) : icône d'avertissement sur la ligne, menu « … » réduit à la
seule suppression (toute autre action échouerait en 422), option du
sélecteur compact visible mais désactivée avec « ⚠ ». Le mode d'un fichier
illisible est inconnu : il est rapporté dans le mode principal, la liste la
plus consultée (`profile-corrupt-list.spec.mjs`).

Même famille : les thèmes d'exemple ne vivent plus dans settings_manager.py
mais dans `example_profiles/*.json`, un par thème, au format exact d'un
fichier de profil (asdict complet — valeurs épinglées, la coercion complète
ce qui manquerait), chargés par `_load_example_profile_files` et passés par
`coerce_profile` (qui vaut validation : une valeur hors bornes dans le JSON
ne peut pas produire un thème que l'interface ne sait pas rendre). Un
nouveau réglage de thème s'ajoute à CHACUN de ces fichiers, à sa place dans
le bloc (`test_example_profiles.py` exige l'égalité avec la coercion). Ajouter
un exemple = déposer un fichier, avec `"batch": <dernier lot + 1>` en clé
racine s'il doit atteindre les installations existantes (les lots,
dérivés de cette clé dans `EXAMPLE_PROFILE_BATCHES`, ne s'installent qu'une
fois par installation ; le lot initial n'en porte pas) — incrémenter le
numéro, ne jamais réutiliser celui d'un lot publié, même si l'exemple est
retiré plus tard. Pas de clé `uid` dans ces fichiers : chaque chargement en
génère un neuf. Embarqués dans l'exécutable par `resource_tree(
"example_profiles")` du spec PyInstaller.

## Parcours : itinéraires (parcours_routing.py)

- Une erreur « indisponible » (réseau, 5xx) est retentée une fois, espacée
  (`RETRY_DELAY_S`, dict patchable par `mock.patch.dict` comme
  `MIN_INTERVAL_S`) ; `quota` et `key` ne sont jamais retentés.
- Un verdict « sans route » (`route_leg_cache.geometry` NULL) est
  re-vérifié après `NO_ROUTE_TTL_DAYS` = 30 jours ; un `fetched_at` NULL
  vaut périmé. Les itinéraires trouvés, eux, sont gardés tant qu'ils sont
  relus : chaque lecture servie du cache rafraîchit `last_hit_at` (migration
  v37, au plus une écriture par jour et par ligne), et `purge_cache` —
  lancée au démarrage par `create_app` — oublie les lignes non relues depuis
  `CACHE_PURGE_AFTER_DAYS` = 90 jours (bruit des positions intermédiaires
  de points de passage glissés).
- Les appels sortent par la `requests.Session` partagée `_session`
  (keep-alive) : dans les tests, mocker `pr._session` —
  `mock.patch.object(pr._session, 'get')` — pas `requests.get`.
- Les deux fournisseurs reçoivent `radiuses` (`SNAP_RADIUS_M`), et les deux
  nomment le point hors réseau dans leur message d'erreur — ORS 2010
  (« ... coordinate 1: ... »), OSRM NoSegment (« ... for coordinate 1 ») :
  `_UnroutablePoint` court-circuite la dichotomie pour les deux. Piège du
  faux serveur e2e : il n'applique les radiuses que si `snapLat > 0` — un
  test qui veut un NoSegment doit poser snapLat, pas simplement répondre
  le code.

## Benchmark saut de la barre de chronologie

`MYGCFLOW_BENCH=1 [BENCH_N=20000] npm run test:e2e -- bench-timeline-seek`
(ignoré sans la variable) : génère un GPX « My Finds » de N trouvailles sur
10 ans, ouvre l'aperçu en pause et chronomètre `seekAnimationToDate` sur un
glissement simulé (aller-retour, 120 positions), des pas d'un jour, et
`seekStatsToDate` seul.

Mesures (2026-10-21, Windows, Chromium Playwright/SwiftShader, 20 000
trouvailles, 2 panneaux Stats) :

| | glissement moy. / p50 / max | pas d'un jour p50 | Stats seules |
|---|---|---|---|
| avant | 74 / 69 / 170 ms | 69 ms | 3 ms |
| saut incrémental | 6,6 / 5,3 / 28 ms | 3,4 ms | 3 ms |

Avant, chaque saut reconvertissait en objets carte (`readFeatures`) toutes
les trouvailles jusqu'à la date, vidait puis remplissait la source
(10 000 points : conversion ~25 ms, `clear()` ~25 ms, `addFeatures` ~20 ms).
Désormais (`seekPointsToDay`, mapgl.js) les objets sont créés une fois par
jour et par `pointsByDateRevision`, et seule la différence de jours est
ajoutée/retirée — tant que la source n'a pas été touchée par autre chose
depuis le dernier saut (même objet, même `getRevision()`) ; sinon,
reconstruction complète depuis le cache (le max de 28 ms).

## Benchmark filtre Évolution

`MYGCFLOW_BENCH=1 [BENCH_N=100000] npm run test:e2e -- bench-evolution-filter`
(ignoré sans la variable) : génère un CSV de N caches, l'importe en mode
Évolution et chronomètre `applySelection` — le coût synchrone d'un changement
de filtre (reconstruction des features + remplacement dans la source).

Mesures (2026-12, Windows, Chromium Playwright/SwiftShader, 100 000 caches
dispersées) :

| | moyenne / p50 / max |
|---|---|
| avant | 571 / 572 / 605 ms |
| pool + clear(true) | 130 / 130 / 153 ms |

Deux coûts indépendants du rendu, supprimés ou réduits :

- **`vectorSource.clear()` retire les features une par une** de l'index
  spatial rbush — quasi-quadratique sur points rapprochés : ~160 ms pour
  100 000 points dispersés, mais **~5,8 s** quand ils sont confondus (les
  power trails réelles sont exactement ça). `clear(true)` vide en bloc
  (~70 ms quel que soit le nuage) : rien n'écoute les événements
  `removefeature`, et les abonnements aux changements des features sont bien
  résiliés (vérifié dans le bundle ol vendu). Appliqué dans
  `setLifecycleFeatures` — les pages Mes poses et Parcours en profitent
  aussi, leurs sources étant petites le gain y est marginal. Étendu le
  2026-12-25 à tous les vidages de `window.vectorSource` du mode principal
  (clearMap, addVector, préparations et arrêts d'animation) : la source est
  reconstruite en entier dans chacun de ces chemins, le retrait un par un
  n'y avait aucune utilité (84 ms contre 35 ms à 50 000 points en grappes,
  mesure Node sur le bundle vendu).
- **Les features étaient reconstruites à chaque filtre** (~3,5 µs pièce,
  ~380 ms à 100 000, ~2,4 s à 670 000 — mesure Node sur le bundle vendu) :
  ~2 Ko par feature, soit ~200 Mo de garbage par clic à 100 000. Leurs
  propriétés sont constantes par cache : `evolution_data.js` les crée une
  fois par ligne de la base (`featurePool`, paresseux) et ne fait plus
  qu'indexer (~6 ms à 100 000). Seul `archivedDay` des archivées sans date
  mute (réglage « expire », `setUndatedArchivedDelay`) : les entrées du pool
  concernées sont mises à jour dans `applySelection`. Le pool est
  réinitialisé à chaque (re)chargement de la base — un nouvel import peut
  changer les valeurs d'une ligne. L'animation Évolution est sans état par
  feature (uniforms de la chronologie) ; les mutations `vanish`/`pstate` ne
  concernent que les couches DNF/posées du mode principal (`syncOwner` rend
  la main sur les pages lifecycle).

Le reste (~130 ms) est l'insertion dans la source et la reconstruction des
buffers WebGL, inhérente au changement de l'ensemble affiché.

## Banc de la reconstruction des parcours

`python tools/parcours_bench_export.py --out jours.json [--myfinds MyFinds.gpx]`
puis `node tools/parcours_bench.mjs jours.json` (docs/parcours.md). L'export
travaille sur une COPIE de `instance/geocaching.db` : la migration et la
fusion des logs du My Finds ne touchent jamais la base de dev. Le JSON
contient des positions et des noms de caches : à garder hors du dépôt
(dossier temporaire). La base de dev n'a que 44 logs de trouvaille (ceux de
l'exporteur) : sans `--myfinds`, l'ordre des logs n'est jugé sur presque
aucune journée.

**Banc du pipeline rebuild** (performance, distinct du banc d'ordonnancement
ci-dessus) : `python tools/parcours_rebuild_bench_export.py` exporte les
entrées complètes de chaque parcours de la base (comme
`/api/parcours/<id>/inputs`, tracés prévus compris), puis
`node tools/parcours_rebuild_bench.mjs inputs.json [--runs n] [--dump out.json]`
rejoue le pipeline de `rebuild()` instrumenté phase par phase — ancien
(sans `orderMemo`) et nouveau (avec) entrelacés dans le même processus —
et `--compare a.json b.json` vérifie l'identité stricte de deux dumps.
JSON dans un dossier temporaire, jamais dans le dépôt.

## Benchmark aperçu → commit Labs (lot 5.4)

`tools/bench_lab_import.py [tailles]` mesure le parcours réel (test client
Flask) en enveloppant les vraies fonctions : parsing, simulation SQL de
l'aperçu (`_APPLY_BY_FORMAT` + rollback), écriture temporaire
(`_store_pending`), reparse + `commit_import_batch` du commit.

Mesures de référence (2026-10, Windows, SQLite local) — lot combiné
historique JSON + GPX lab2gpx à UUID joints :

| étapes | aperçu e2e | (parse + simul) | commit e2e | (parse + apply) |
|--------|-----------|-----------------|-----------|-----------------|
| 1 000  | 0,20 s | 31 ms + 126 ms | 0,22 s | 31 ms + 107 ms |
| 5 000  | 0,72 s | 162 ms + 499 ms | 0,77 s | 147 ms + 520 ms |
| 10 000 | 2,11 s | 397 ms + 1 616 ms | 2,40 s | 642 ms + 1 576 ms |

Objectif retenu : **aperçu < 2 s pour 5 000 étapes** → 0,72 s, respecté avec
~2,8× de marge → pas d'optimisation entreprise. Le coût dominant est la
simulation SQL (60-77 % de l'aperçu) ; l'écriture temporaire est négligeable
(quelques ms). Si une optimisation devient nécessaire (représentation
normalisée temporaire), le commit doit continuer à recalculer les conflits
sur l'état courant — `_load_pending` vérifie déjà `collection_revision`.
