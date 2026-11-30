# Programme UX — éditeur de graphique de la page Statistiques

Audit du 2026-11-30 de la modale « Modifier le graphique » / « Nouveau
graphique » (`#statsEditorModal`, page `/stats`). Ce document est le cahier
des charges de l'agent qui fera les modifications : constats mesurés, puis
lots à livrer, classés par rapport effet / effort.

> **Statut** — Lots 1 à 6 implémentés et commités (2026-11-30) : lot 1
> `f10eab0e`, lot 2 `8f64a110`, lot 3 `cf1a556b`, lot 4 `4514d12c`,
> lot 5 `68f0959f`, lot 6 `56133c66`. Lot 7 (finitions facultatives)
> écarté par l'utilisateur. Recette finale validée
> (2026-11-30) : parcours clavier permanent, dashboards.json identique à
> réglages égaux, état par défaut allégé (524 px contre 648 px de colonne,
> sans défilement), suite e2e complète 770/772 (les 2 échecs sont
> l'intermittent 429 des tuiles OSM préexistant, verts en isolation).
> Point résiduel corrigé (2026-11-30) : le menu « sur » tronquait le
> libellé hérité long (« Période du tableau de bord (Toute la période) »)
> à 1440 px et moins — le libellé est inversé (« Toute la période (tableau
> de bord) » : la période d'abord, la provenance en suffixe) et le test de
> troncature du lot 6, qui ne détectait pas le clipping de texte des
> selects (scrollWidth == clientWidth dans Chromium), mesure désormais le
> texte affiché par canvas (`measureText`, police calculée).
> Écart notable : « Objectif » ne dit pas « aucun » sans contenu (la règle
> « rien à dire → pas de récapitulatif » prime, cohérente avec les autres
> sections) ; les réparations d'alignement, de présentation et d'unité ne
> sont annoncées que quand leur contrôle est visible (filtrage ajouté en
> review du lot 5).

**Lire d'abord** : `AGENTS.md` (pièges e2e, Node 22 obligatoire pour
Playwright), `docs/page-statistiques.md` (sections « Éditeur », « Comparer
des périodes », « Tests »).

## 1. Périmètre et fichiers

| Fichier | Rôle |
|---|---|
| `templates/stats_page.html` (l. 278-567) | Gabarit de la modale |
| `static/js/stats_page_editor.js` | Remplissage (`syncEditorForm`), lecture (`readEditorForm`), aperçu (`renderPreview`), ouverture, enregistrement |
| `static/js/stats_page.js` (l. 389-467) | Écouteurs de la modale (liste d'ids → `onEditorChange`), confirmation de fermeture |
| `static/js/stats_filters_ui.js` | Formulaire de filtres (partagé avec le tableau de bord) |
| `static/js/chart_spec.mjs` | Format et compatibilités (`allowedCharts`, `allowedGroupBy`, `normalizeChartSpec`…) — pur, testé sous Node |
| `static/js/chart_labels.mjs` | Libellés des menus (`MEASURE_CHOICES`, `GROUP_CHOICES`, `EDITOR_CHARTS`, `CHARTS`) |
| `static/css/stats_page.css` (l. 763-957) | `.stats-phrase`, `.stats-ed-*`, `.stats-pick*` |
| `tests/e2e/stats-page.spec.mjs` | ~220 lignes touchant `statsEd*` ; aussi `stats-zones`, `stats-sources`, `stats-poses`, `stats-evolution`, `stats-themes` |

**Hors périmètre** : le format d'un graphique (`chart_spec.mjs`, `v: 1`) ne
change pas — aucune migration, aucune clé nouvelle dans `dashboards.json`.
Le moteur (`chart_query.mjs`), l'adaptateur ECharts, la galerie et l'éditeur
d'image ne sont pas concernés. Tout est de la réorganisation d'interface.

**État de référence** (2026-11-30, commit `1eea39c3`, branche `main`, arbre
propre) — tout échec ultérieur vient du chantier :

| Suite | Commande | Résultat |
|---|---|---|
| Unitaires JS | `npm run test:unit` | 749 passés, 0 échec (0,6 s) |
| E2E Statistiques | `"C:\Users\fabie\AppData\Local\nvm\v22.22.2\node.exe" tests/e2e/run-tests.mjs stats-page stats-zones stats-sources stats-poses stats-evolution stats-themes` | 163 passés, 0 échec (7,9 min ; `stats-page` 131, `stats-zones` 11, `stats-themes` 10, `stats-sources` 7, `stats-poses` 5, `stats-evolution` 4) |

Avant de lancer l'e2e, vérifier qu'aucun `tests/e2e/run_server.py` orphelin
n'occupe le port 5011 (vu une fois pendant l'audit : le lanceur attend
alors sans fin).

## 2. État actuel (mesuré)

Relevé Playwright sur le runtime e2e (fixture `my-finds.gpx`, 6
trouvailles), sans erreur console. Captures et `releve.json` :
`docs/notes/ux_editeur_captures/` (`02-bar-default.png` = état par défaut,
`03-left-column-full.png` = colonne entièrement dépliée, `04-*` =
comparaisons, `07-*` = fenêtres étroites ; `releve.json` = options de chaque
menu, tailles, liste ordonnée des contrôles).

Structure, de haut en bas dans la colonne gauche (`col-lg-5`) :

1. **Phrase** (encadré bleu, grille 2 colonnes) : « Dans [source] /
   + Comparer à une autre source / afficher [mesure] / [regroupement] /
   découpé par [dimension] / sur [période] / + Comparer à une autre période /
   en [graphique] ».
2. **Titre**, **Taille**, **Hauteur**.
3. **Bloc de comparaison** (`#statsEdCompareBlock`, seulement avec plusieurs
   périodes ou sources) : Périodes, Graphiques par ligne, mise en avant,
   Alignement, « à date ».
4. `<details>` **Filtres**, **Options d'affichage** (groupes « Données » et
   « Apparence »), **Objectif**.

Colonne droite (`col-lg-7`) : aperçu collant (`position: sticky`).

| Mesure (1440×900) | Chiffre clé | Barres | Barres, tout déplié |
|---|---|---|---|
| Contrôles visibles | 21 | 23 | 43 |
| Hauteur de la colonne gauche | 630 px | 648 px | 1 509 px |
| `.modal-body` défilable / visible | 678 / 678 | 696 / 696 | 1 557 / 709 |
| Aperçu | 626×174 | 626×394 | 626×394 |

Colonnes : 464 px (formulaire) / 650 px (aperçu). Le menu « mesure » a 21
options à plat (44 avec les sources Évolution / Mes poses), le
regroupement 26 en 5 familles, le graphique 2 à 4 selon le regroupement.

## 3. Constats

Gravité : **A** gêne la tâche ou trompe, **B** ralentit, **C** finition.

### Bogues (code lu, comportement certain)

- **C1 (A)** — `#statsEdContext` (« Situer le chiffre ») n'a aucun écouteur :
  absent de la liste d'ids de `stats_page.js` l. 418-421. Cocher la case ne
  redessine pas l'aperçu, et `state.editor.item` n'étant pas relu, la
  fermeture ne demande pas confirmation alors qu'il y a une modification.
- **C2 (A, accessibilité clavier)** — chaque changement appelle
  `syncEditorForm`, qui reconstruit les lignes « comparé à »
  (`renderCompareRows` → `replaceChildren`) et « et dans »
  (`fillSourceSelects`). Changer la valeur d'un de ces menus détruit le menu
  qui avait le focus : le focus retombe sur `<body>`, la navigation au
  clavier repart du début de la modale.
- **C3 (B)** — repasser « Données comptées » sur « Selon les filtres du
  tableau de bord » pose `filters: null` (`onFilterModeChange`) : les
  filtres propres saisis sont perdus sans retour possible, et revenir à
  « propres » repart de ceux du tableau.

### Organisation

- **C4 (A)** — **Le type de graphique est le dernier mot de la phrase**
  (« en [barres] »), un menu de texte sans icône, à 350 px du haut. C'est
  pourtant la décision la plus visuelle. Surtout, le menu ne liste que les
  types compatibles avec le regroupement courant (`allowedCharts`) : par
  année, on ne voit que barres / courbe / aire. Rien ne dit que l'anneau, le
  radar, le calendrier, la grille, le classement ou la carte existent, ni
  quel réglage les débloque. Sept types sur onze sont introuvables depuis un
  graphique donné.
- **C5 (A)** — **Le bloc de comparaison apparaît loin de ce qui le
  déclenche** : on clique « Comparer à une autre période » dans la phrase,
  et les réglages (présentation, alignement, « à date ») naissent sous
  Titre / Taille, en partie sous la ligne de flottaison à 900 px de haut
  (capture `04-picked-month.png`). Son premier libellé, « Périodes », a pour
  valeur « superposées » : le libellé nomme l'objet, pas le réglage.
- **C6 (B)** — **Trois natures de réglages sont entremêlées** : ce que
  montre le graphique (phrase), sa place dans le tableau de bord (Taille,
  Hauteur — déjà réglables en tirant le coin de la carte) et sa présentation
  (options). Taille et Hauteur occupent la deuxième position, avant les
  filtres et les options, alors que ce sont les réglages les moins liés au
  contenu.
- **C7 (B)** — **« Options d'affichage » cache des réglages de données** :
  « Valeurs » (nombre / pourcentage / par jour), « Nombre de valeurs
  affichées », « Ordre », « Empiler » changent ce que le graphique dit, pas
  son allure. Repliés par défaut, sous un titre qui annonce du cosmétique.
  Aucun indice de ce que contient une section fermée ni de ce qui y est
  réglé.
- **C8 (B)** — **Les deux boutons « + Comparer à… » occupent deux rangées
  permanentes de la phrase** (84 px sur 350), dont « une autre source »,
  usage rare, en deuxième position de l'éditeur.

### Lisibilité et libellés

- **C9 (B)** — Le menu du regroupement n'a pas de libellé visible : deux
  menus empilés derrière « afficher », le second sans mot devant.
- **C10 (B)** — Le menu des mesures est une liste plate de 21 à 44 entrées
  (comptes, moyennes, médianes, records, cumuls, croisements) sans groupes,
  alors que le regroupement en a.
- **C11 (C)** — « découpé par [rien] » ; menu « Valeurs » dont la première
  option s'appelle « Valeurs » ; section « Objectif » qui contient un champ
  « Objectif » ; aide « En pourcentage, des périodes de tailles différentes
  se comparent mieux » affichée même avec une seule période.
- **C12 (B)** — « Période du tableau de bord » ne dit pas laquelle : il faut
  fermer l'éditeur pour le savoir.
- **C13 (B)** — Options grisées du regroupement (`option.disabled` quand la
  mesure les exclut) : aucune explication.
- **C14 (B)** — **Réparations silencieuses** : la normalisation corrige une
  combinaison impossible « sous les yeux de l'utilisateur » (cumul → par
  mois ; « au total » → chiffre clé ; chiffre clé → taille S ; présentation
  « en écart » retirée…), mais rien ne dit ce qui a changé ni pourquoi. Un
  menu que l'on n'a pas touché change de valeur.

### Mise en page et adaptation

- **C15 (A)** — **Sous 992 px, l'aperçu passe sous tout le formulaire**
  (capture `07-800-default.png` : aperçu invisible). On règle à l'aveugle,
  alors que l'aperçu en direct est le principe de l'éditeur.
- **C16 (B)** — **Entre 992 et 1 199 px**, la colonne du formulaire tombe à
  ~290 px : menus tronqués (« Mes trouvaille », « Toute la péric ») et les
  boutons « + Comparer à… » débordent de l'encadré bleu (capture
  `07-1024-open.png`).
- **C17 (C)** — À 1440×900, 300 px restent vides sous l'aperçu pendant que
  la colonne gauche défile sur 1 500 px.
- **C18 (C)** — L'aperçu a toujours 626 px de large, quelle que soit la
  taille choisie (Petit = un quart du tableau) : un graphique lisible dans
  l'éditeur peut avoir des étiquettes qui se chevauchent une fois posé.
- **C19 (B)** — « Mois choisis… » : cases de 0,75 rem sans hauteur minimale
  (~18 px, sous les 24 px de WCAG 2.2 § 2.5.8), initiales ambiguës
  (J J J, M M, A A — le nom complet n'est qu'en bulle), défilement imbriqué
  (`max-height: 220px` dans une modale qui défile).

### Ce qui fonctionne et doit rester

La phrase à compléter, l'aperçu en direct, la confirmation à la fermeture
avec modifications, le titre et la taille automatiques tant qu'on n'y a pas
touché, les sections masquées quand elles n'ont pas d'objet, l'annulation
après enregistrement (`withUndo`).

## 4. Cible

```
┌ Modifier le graphique ─────────────────────────────────────────────┐
│ ┌ colonne gauche ───────────┐  ┌ colonne droite (collante) ───────┐ │
│ │ CE QUE MONTRE LE GRAPHIQUE│  │ [▮▮][╱][◢][◔][12][▦][▤][✶][🗺]… │ │
│ │  Dans      [source]   [+] │  │  ← types de graphique, tous       │ │
│ │  afficher  [mesure]       │  │    visibles, incompatibles grisés │ │
│ │  regroupé  [par année]    │  │ ┌──────────────────────────────┐ │ │
│ │  découpé   [— aucun —]    │  │ │ Titre du graphique (champ)  │ │ │
│ │  sur       [période]      │  │ │ aperçu                       │ │ │
│ │  comparé à [période]  [×] │  │ └──────────────────────────────┘ │ │
│ │  + Comparer à une période │  │ note de réparation (aria-live)    │ │
│ │ ┌ Comparaison ──────────┐ │  └──────────────────────────────────┘ │
│ │ │ Présentation, …       │ │                                       │
│ │ └───────────────────────┘ │                                       │
│ │ ▸ Filtres · ceux du tableau                                       │
│ │ ▸ Valeurs et tri · 10 premières, par nombre                       │
│ │ ▸ Apparence · verticales, valeurs affichées                       │
│ │ ▸ Objectif · aucun                                                │
│ │ ▸ Dans le tableau de bord · Moyen                                 │
│ └───────────────────────────┘                                       │
│                                            [Annuler] [Enregistrer]  │
└─────────────────────────────────────────────────────────────────────┘
```

Principes : le type de graphique se choisit en image, à côté de l'aperçu ;
ce qui naît d'un geste apparaît à côté du geste ; une section fermée dit ce
qu'elle contient ; rien ne change sans le dire.

## 5. Lots

Chaque lot est livrable seul. Ordre conseillé : 1 → 2 → 3 → 4 → 5 → 6 → 7.

### Règles communes

- **Garder tous les `id` existants** des contrôles (`statsEd*`,
  `btnStatsEd*`) sauf mention contraire : les specs e2e et
  `readEditorForm` en dépendent. Déplacer un élément dans le gabarit ne
  casse rien tant que son `id` et son type restent.
- Un contrôle d'une section fermée n'est pas visible pour Playwright :
  toute spec qui remplit un contrôle déplacé dans un `<details>` doit
  l'ouvrir d'abord.
- Chaînes : toute chaîne nouvelle passe par `_()` (gabarit) ou `t()` (JS)
  et suit `docs/translations.md` (section « Traductions » d'`AGENTS.md`).
- Thèmes clair et sombre : n'utiliser que les variables `--color-*`.
- Masquage : les rangées se masquent par l'attribut `hidden`. Un élément
  qui reçoit `display: flex` / `grid` en CSS ignore `hidden` : lui ajouter
  la règle `[hidden] { display: none; }` (motif déjà présent, ex.
  `.stats-ed-overlay-hint[hidden]`) — voir `AGENTS.md`, « Piège hidden +
  classes d'affichage Bootstrap ».
- Un commit par lot, message en français au format du dépôt
  (« Statistiques > … »).
- Vérification par lot : `npm run test:unit`, puis sous Node 22
  `tests/e2e/run-tests.mjs stats-page stats-zones stats-sources stats-poses
  stats-evolution stats-themes`. Suite complète une seule fois, à la fin.
- Mettre à jour `docs/page-statistiques.md` (section « Éditeur ») à chaque
  lot.

### Lot 1 — Bogues (C1, C2, C3)

1. Ajouter `'statsEdContext'` à la liste d'ids de `stats_page.js` (l. 418).
   Test e2e : sur un chiffre clé situé, décocher la case → le bloc de
   contexte disparaît de `#statsEdPreviewNumber` sans autre action ; fermer
   → la confirmation « Fermer sans enregistrer » s'ouvre.
2. Dans `onEditorChange` : relever `document.activeElement?.id` avant
   `syncEditorForm`, et après `renderPreview`, si l'élément n'est plus dans
   le document, refocaliser `$(id)` (les lignes reconstruites reprennent
   les mêmes ids : `statsEdCompare<i>`, `statsEdExtraSource<i>`). Test e2e :
   `selectOption` sur `#statsEdCompare0`, puis
   `expect(page.locator('#statsEdCompare0')).toBeFocused()`.
3. Filtres propres conservés pendant la session d'édition : dans
   `onFilterModeChange`, en quittant « own », ranger
   `state.editor.ownFilters = item.spec.filters` ; en y revenant, repartir
   de `state.editor.ownFilters` s'il existe, sinon de ceux du tableau
   (comportement actuel). Test e2e : own → cocher un type → inherit → own :
   le type est encore coché.

### Lot 2 — Sélecteur visuel du type de graphique (C4, C13 en partie)

Remplacer le menu `#statsEdChart` par un groupe de boutons en tête de la
colonne droite, au-dessus de `.stats-ed-preview-frame`.

- Gabarit : retirer de la phrase le libellé « en » et le `<select
  id="statsEdChart">` ; poser dans `col-lg-7`, avant le cadre d'aperçu,
  `<div id="statsEdChart" class="stats-chart-picker" role="radiogroup"
  aria-label="Type de graphique">`. Le même `id` est gardé sur le
  conteneur ; sa valeur vit dans `dataset.value`.
- JS (`fillChartSelect` → `fillChartPicker`) : un bouton par entrée
  d'`EDITOR_CHARTS`, **toutes**, dans cet ordre. Chaque bouton :
  `type="button"`, `role="radio"`, `data-chart`, `aria-checked`, icône
  Tabler + nom (`state.labels.chart`) sous l'icône. Icônes : bar
  `ti-chart-bar`, line `ti-chart-line`, area `ti-chart-area`, donut
  `ti-chart-donut`, number `ti-123`, calendar `ti-calendar`, heatmap
  `ti-grid-dots`, radar `ti-chart-radar`, challenge `ti-table`, map
  `ti-map`, bump `ti-chart-arrows`. La page charge un **sous-ensemble**
  d'icônes (`tabler-icons-subset.css`) : `ti-chart-area`, `ti-chart-radar`
  et `ti-chart-arrows` n'y sont pas encore (vérifié ; les huit autres y
  sont) — relancer `generate_icons_subset.py` après les avoir écrites dans
  le code, sinon case vide sans erreur (`AGENTS.md`, « Icônes »). Test e2e :
  chaque bouton a une icône de largeur non nulle.
- Types hors `allowedCharts(spec)` : `aria-disabled="true"` (pas
  `disabled` : le bouton doit rester focalisable pour que sa raison soit
  lue), style atténué, clic sans effet, et `title` + `aria-describedby`
  portant la raison. Nouvelle fonction pure dans `chart_spec.mjs` :
  `chartRequirement(chart)` → clé de raison, traduite par
  `chart_labels.mjs`. Raisons, calquées sur `allowedCharts` :
  - `number` : « Choisir “au total”. »
  - `line`, `area` : « Choisir un regroupement dans le temps ou une échelle
    ordonnée (difficulté, terrain, âge…). »
  - `donut` : « Choisir un regroupement par caractéristique, avec une mesure
    qui s'additionne (nombre, total). »
  - `radar` : « Choisir un regroupement par caractéristique. »
  - `calendar` : « Choisir “par jour”. »
  - `heatmap` : « Choisir “par difficulté / terrain”, ou ajouter un
    découpage. »
  - `bump` : « Choisir un regroupement dans le temps et un découpage, sur
    une seule source. »
  - `challenge` : « Choisir “par difficulté / terrain”, “par jour de
    l'année”, “par mois” ou “par mois de publication”, en comptant, sans
    découpage et sur une seule source. » (`CHALLENGE_GROUPS` = `dt`,
    `day_of_year`, `month`, `published_month` ; `CHALLENGE_OPS` = `count`,
    `distinct`.)
  - `map` : « Choisir un regroupement “sur une carte”. »
  - `bar` : toujours disponible sauf zone / mois de publication : « Non
    disponible pour ce regroupement. »
  Test unitaire : pour chaque type, `chartRequirement` rend une clé connue.
- Clavier : motif radiogroup (flèches gauche / droite passent au type
  disponible suivant, `tabindex` itinérant, Espace / Entrée choisit).
- `readEditorForm` : `chart: $('statsEdChart').dataset.value`. Le clic sur
  un bouton disponible pose `dataset.value` puis appelle `onEditorChange`.
  Retirer `'statsEdChart'` de la liste des écouteurs `change` de
  `stats_page.js` (un `div` n'émet pas `change`) et y brancher le clic et
  le clavier du groupe.
- CSS : boutons de 64×52 px au moins, `flex-wrap`, état choisi =
  `--color-accent` (fond plein, même convention que
  `.stats-pick-chip[aria-pressed="true"]`).
- Tests à adapter (7 occurrences de `statsEdChart`, dans 2 specs) : ajouter
  un helper `pickChart(page, 'bar')` (clic sur
  `#statsEdChart [data-chart="bar"]`) ; remplacer
  `toHaveValue('bar')` par `toHaveAttribute('data-value', 'bar')` et
  `option[value="number"]` `toHaveCount(0)` par
  `[data-chart="number"]` `toHaveAttribute('aria-disabled', 'true')`.
  Nouveau test : regroupement « par année » → onze boutons, `donut`
  `aria-disabled` avec un `title` non vide ; passer à « par type de cache »
  → `donut` disponible, clic → aperçu en anneau.

### Lot 3 — Réordonner la colonne gauche (C5, C6, C7, C8, C9, C11)

Déplacements dans le gabarit, ids inchangés.

1. **Phrase**
   - Libellé visible « regroupé » devant `#statsEdGroupBy` (retirer la
     classe `visually-hidden` de son `<label>`, texte « regroupé » ; retirer
     la règle CSS `.stats-phrase #statsEdGroupBy { grid-column: 2 }`).
     Vérifier que la phrase se lit avec chaque option : « regroupé — au
     total », « regroupé — par année », « regroupé — sur une carte des
     pays ».
   - « découpé par » : option vide « — aucun découpage — » au lieu de
     « rien ».
   - « Comparer à une autre source » : sort des rangées de la phrase et
     devient un bouton icône `ti-plus` à droite du menu `#statsEdSource`
     (même gabarit que le `×` de `.stats-compare-row` : envelopper le menu
     dans un `div.stats-compare-row`), `aria-label` et `title` = « Comparer
     à une autre source ». Garder `id="btnStatsEdAddSource"` ; la rangée
     `#statsEdAddSourceRow` disparaît (son masquage dans `fillSourceSelects`
     porte alors sur le bouton).
   - « Comparer à une autre période » reste un bouton à texte (la
     comparaison est une fonction centrale), dernière rangée de la phrase.
2. **Bloc de comparaison** `#statsEdCompareBlock` : le déplacer juste après
   `.stats-phrase` (avant tout le reste), avec un titre
   `.stats-ed-group-title` « Comparaison ». Libellé `#statsEdLayoutLabel` :
   « Présentation des périodes » / « Présentation des séries » (au lieu de
   « Périodes » / « Séries » — 2 occurrences dans les specs à suivre).
3. **Sections**, dans cet ordre, toutes en `<details class="stats-ed-options">` :
   - `#statsEdFiltersSection` « Filtres » (inchangé) ;
   - **nouveau** `#statsEdValuesSection` « Valeurs et tri » : y déplacer
     `#statsEdNormalizeRow`, `#statsEdTopRow`, `#statsEdSortRow`,
     `#statsEdStackRow`, et les trois rangées de carte
     (`#statsEdMapFrameRow`, `#statsEdMapScaleRow`, `#statsEdMapClassesRow`) ;
   - `#statsEdOptions`, renommé « Apparence » : `#statsEdLabelsRow`,
     `#statsEdOrientationRow`, `#statsEdPaletteRow`, `#statsEdSmoothRow`,
     `#statsEdLogRow`, `#statsEdContextRow`, `#statsEdRecordRow` ; les
     sous-titres « Données » / « Apparence » disparaissent ;
   - `#statsEdGoalSection` « Objectif » : le champ s'appelle « Valeur à
     atteindre » ;
   - **nouveau** `#statsEdCardSection` « Dans le tableau de bord » : Taille,
     Hauteur (pas le titre — voir 7).
   Une section dont toutes les rangées sont masquées est masquée elle-même
   (à calculer en fin de `syncEditorForm` : `section.hidden =
   ![...rows].some((row) => !row.hidden)`).
4. Libellés : menu « Valeurs » → libellé « Unité », options « Nombre »,
   « En pourcentage du total », « Par jour de la période »… : changer
   `NORMALIZE.none` dans `chart_labels.mjs` (« Valeurs » → « Nombre ») —
   vérifié, `labels.normalize` ne sert qu'à ce menu et à
   `stats_page_exports.js`, qui saute `none` ; l'aide « En pourcentage,
   des périodes de tailles différentes… » seulement quand
   `hasSeveralSeries(spec)`.
5. Ouverture (`openEditor`) : « Filtres » et « Objectif » gardent leur règle
   (ouvertes quand elles ont un contenu) ; « Dans le tableau de bord »
   ouverte en mode `new` (la taille se choisit à la création ; en
   modification, elle est déjà réglable par le coin de la carte).
6. Tests à adapter : toute spec qui touche `#statsEdSize` ou
   `#statsEdHeight` ouvre d'abord `#statsEdCardSection summary` ; celles qui
   touchent `#statsEdNormalize`, `#statsEdTop`, `#statsEdSort`,
   `#statsEdStack`, `#statsEdMap*` ouvrent `#statsEdValuesSection` au lieu
   de `#statsEdOptions`. `#statsEdTitle` n'est dans aucune section (voir 7)
   : les specs qui le remplissent n'ont rien à ouvrir. Écrire un helper
   `openEdSection(page, id)` qui n'ouvre que si fermé (lire la propriété
   `open`). Le test « l'aperçu reste en vue quand le formulaire défile »
   doit ouvrir toutes les sections.
7. **Le titre est toujours visible, dans le cadre d'aperçu** (choix
   utilisateur du 2026-11-30) : déplacer le champ `#statsEdTitle` dans
   `.stats-ed-preview-frame`, à la place du `<h3 id="statsEdPreviewTitle">`,
   qu'il remplace — stylé comme le titre de la carte (gras, sans bordure au
   repos, bordure au survol / focus, pleine largeur), `aria-label` « Titre
   du graphique », indication = titre automatique (comportement du
   `placeholder` actuel). Ce que l'on voit est ce que la carte affichera :
   vide, le titre automatique ; rempli, le titre choisi — sans duplication.
   - `renderPreview` ne pose plus `textContent` sur `#statsEdPreviewTitle` :
     il rafraîchit le `placeholder` de `#statsEdTitle` (déjà fait dans
     `syncEditorForm` — à y laisser ou à déplacer, mais une seule fois).
   - L'écouteur `input` de `stats_page.js` ne met plus à jour
     `#statsEdPreviewTitle` (le champ est lui-même l'affichage) ; il garde
     `titleTouched` et `readEditorForm`.
   - Le `<label>` « Titre » et le `<h3>` sont retirés du gabarit.
   - Tests : les 2 occurrences de `#statsEdPreviewTitle` deviennent
     `#statsEdTitle` — `toHaveAttribute('placeholder', 'Jours de cache')`
     pour le titre automatique, `toHaveValue` pour le titre écrit.
   - Attention, largeur : le cadre d'aperçu est aussi la colonne qui
     rétrécit sous 1 200 px ; le champ ne doit pas forcer une largeur
     minimale (`min-width: 0`).

### Lot 4 — Sections qui se résument, périodes qui se nomment (C7, C12)

1. Chaque `<summary>` porte un `<span class="stats-ed-recap">` atténué,
   recalculé en fin de `syncEditorForm`, visible section fermée comme
   ouverte :
   - Filtres : « ceux du tableau de bord » ou le résumé des filtres propres
     (`describeFilters(filters, valueLabel)` de `chart_filters.mjs`, employée
     comme dans `stats_page_cards.js` l. 201-205 : `champ : valeurs`, joints
     par « · ») — remplace le badge « propres » ;
   - Valeurs et tri : unité si ≠ nombre, « 10 premières », ordre si ≠ défaut,
     « empilées » ;
   - Apparence : « valeurs affichées », orientation si horizontale, palette
     si ≠ automatique, « lissée », « échelle log », « record » ;
   - Objectif : la valeur, « + projection », ou « aucun » ;
   - Dans le tableau de bord : la taille (et la hauteur si « Grande »).
   Rien à dire → pas de récapitulatif. Fonction pure
   `editorRecaps(spec, item, labels)` dans un module pur testé sous Node
   (`dashboard_model.mjs` ou un nouveau `stats_editor_model.mjs`).
2. Mode « Selon les filtres du tableau de bord » : afficher sous le menu,
   en lecture seule, le résumé des filtres du tableau (ou « Aucun filtre sur
   ce tableau de bord. »).
3. Option héritée du menu de période : « Période du tableau de bord
   (2026) » — le libellé de la période du tableau entre parenthèses
   (`state.labels.periodChoiceLabel(activeDashboard().period)` — le champ
   est bien `period`). Dans `fillPeriodSelect`, derrière `inherit: true`
   seulement.

### Lot 5 — Dire ce que l'éditeur a corrigé (C14, C13)

1. Dans `onEditorChange` : relever avant `readEditorForm` les valeurs
   affichées de `groupBy`, `splitBy`, `view.chart`, `compare.layout`,
   `compare.align`, `compare.normalize`, `item.size` ; après normalisation,
   comparer. Pour chaque champ qui a changé **sans être le contrôle à
   l'origine de l'événement** (`event.target.id`), composer une phrase et
   l'écrire dans `<p id="statsEdRepairNote" class="form-hint"
   role="status" aria-live="polite">` sous le sélecteur de type (colonne
   droite). Exemples : « Regroupement passé à “par mois” : un cumul suit le
   temps. », « Graphique passé en barres. », « Taille passée à Moyen. ».
   Le motif (« : un cumul suit le temps ») n'est donné que pour les cas
   connus ; sinon la phrase courte suffit. La note s'efface au changement
   suivant qui ne répare rien.
2. Le contrôle réparé reçoit pendant 1,2 s une classe `stats-ed-flash`
   (contour `--color-accent`) ; pas d'animation sous
   `prefers-reduced-motion` (`state.reduceMotion`).
3. Regroupements grisés : suffixer le texte de l'option désactivée —
   « par type de cache (pas avec un cumul) » ne tient pas pour toutes les
   mesures ; faire simple : quand au moins une option est grisée, afficher
   sous le menu l'aide « Les regroupements grisés ne s'appliquent pas à
   cette mesure. »
4. Test e2e : choisir `cumulative:all` sur un graphique par type →
   `#statsEdRepairNote` contient « par mois ».

### Lot 6 — Fenêtres étroites (C15, C16, C19)

1. Sous 992 px : `col-lg-7` passe **avant** le formulaire
   (`order-first order-lg-last` sur la colonne) et reste collante en haut de
   `.modal-body` ; `.stats-ed-preview-frame .stats-chart` plafonnée à 220 px
   (variable `--stats-chart-height` posée par `renderPreview` : la borner en
   CSS par `max-height` dans la media query) ; fond opaque et
   `z-index` pour que le formulaire défile dessous. Le sélecteur de type
   (lot 2) défile horizontalement sur une ligne (`overflow-x: auto`,
   `flex-wrap: nowrap`).
2. Phrase étroite : requête de conteneur sur `.stats-phrase`
   (`container-type: inline-size`) — sous 360 px de large, grille à une
   colonne, le mot au-dessus de son menu. Supprime la troncature de 992 à
   1 199 px. `.stats-add-compare` : `white-space: normal; text-align: left`.
3. « Mois choisis… » : cases de 24 px de haut au moins ; rangée d'en-tête
   avec les initiales des mois au-dessus de la grille et cases sans texte
   (pleines ou vides), `aria-label` complet inchangé ; retirer le
   `max-height` / défilement imbriqué quand il y a 8 années ou moins.
4. Tests e2e : à 800×900, `#statsEdPreview` `toBeInViewport()` à
   l'ouverture et après défilement du formulaire ; à 1024×700, aucun
   `select` de `.stats-phrase` dont `scrollWidth > clientWidth`, et
   `#btnStatsEdAddCompare` contenu dans la boîte de `.stats-phrase`.

### Lot 7 — Finitions (C10, C17, C18) — facultatif

1. Menu des mesures en `<optgroup>` : ajouter `family` à chaque entrée de
   `MEASURE_CHOICES` — `count` (« Compter » : `count`, `distinct:*`,
   `dt_coverage`), `average` (« Moyennes et médianes » : `mean:*`,
   `median:*`, `active_mean:*`), `record` (« Records et séries » : `max:*`,
   `max_per_day`, `streak*`, `gap`, `first_day`), `total` (« Totaux et
   cumuls » : `sum:*`, `cumulative*`), `stock` (« Caches en place » :
   `active`, `found_share*`, `unfound`, `survival`). L'ordre des entrées
   dans chaque groupe reste celui d'aujourd'hui ; un groupe vide n'est pas
   affiché.
2. Aperçu à la largeur de la carte : borner `.stats-ed-preview-frame` par
   la taille choisie (`SIZE_COLUMNS` : S 4, M 6, L 8, XL 12 colonnes sur
   12 — Petit : `max-width: 320px` ; les autres : pleine largeur de la
   colonne) pour que le chiffre clé et les petites cartes se
   jugent à leur vraie échelle.

## 6. Recette finale

- Parcours au clavier seul : ouvrir l'éditeur, changer mesure,
  regroupement, type, ajouter puis retirer une comparaison, enregistrer —
  le focus ne retombe jamais sur `<body>`.
- Captures 1440×900, 1024×700, 800×900, thèmes clair et sombre : aucun
  texte tronqué, aucun débordement de l'encadré de la phrase, aperçu
  toujours visible.
- État par défaut d'un graphique en barres : pas plus de contrôles visibles
  qu'aujourd'hui (23) hors sélecteur de type, et colonne gauche qui tient
  sans défiler à 900 px de haut.
- `dashboards.json` écrit par l'éditeur : identique, à réglages égaux, à
  celui d'avant (aucune clé nouvelle).
