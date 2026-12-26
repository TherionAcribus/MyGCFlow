# Filtres des pages carte

Les pages **Mes Géocaches**, **Évolution** et **Mes poses** partagent les
contrôles de sélection. Le filtrage est effectué dans le navigateur, sur le
jeu chargé ; changer un filtre ne relit pas la base sur le serveur.
La page [Statistiques](page-statistiques.md) a son propre moteur de facettes
et ses propres filtres de tableaux de bord et de graphiques.

## Choisir les valeurs à garder

Une liste sans case cochée est neutre : elle ne restreint pas les caches.
Cocher une ou plusieurs valeurs garde celles-ci. Par exemple, cocher
Traditional et Multi garde les deux types ; retirer toutes les coches
réaffiche tous les types. Les critères différents se croisent, avec les
règles particulières de la géographie ci-dessous et des attributs (tous les
attributs cochés sont exigés).

Type, taille, difficulté et terrain proposent seulement les valeurs présentes
dans les données chargées, y compris les types rares absents de la liste
canonique. Dans Mes Géocaches, cet inventaire comprend aussi les sources
momentanément masquées par **Découvertes affichées** : changer de source ne
fait pas disparaître une valeur sélectionnée.

La recherche porte sur une partie du code GC **ou** du nom, sans distinction
de casse ni d'accents. En Évolution, les anciens caches de données sans noms
ne permettent que la recherche par code jusqu'à leur reconstruction.

Le champ fermé résume la première valeur cochée et « +n ». Son bouton
**Retirer le filtre** vide la sélection de ce critère. Les pastilles sur la
carte résument les filtres actifs et permettent de les retirer ; elles sont
masquées en lecture et en plein écran, et ne figurent pas dans la vidéo.
**Réinitialiser tous les filtres** remet l'ensemble des critères au neutre.

## Pays, régions et départements

La sélection suit un arbre : un descendant sélectionné restreint son parent,
sans retirer les autres branches sélectionnées.

| Sélection | Résultat |
| --- | --- |
| France + Belgique | Toutes les caches des deux pays |
| France + Belgique + Bretagne | Bretagne en France, et toute la Belgique |
| Bretagne + Bayern, sans pays coché | Ces deux régions seulement |
| Bretagne + Finistère | Finistère seulement dans la Bretagne |

Les départements suivent la même règle à l'intérieur de leur région.
Les régions et départements qui sortent de la liste quand leur parent est
retiré restent mémorisés pendant la session : ils retrouvent leur coche si
le parent revient. Une réinitialisation efface aussi cette mémoire. Au
rechargement de la page, seules les valeurs effectivement sélectionnées et
persistées sont restaurées.

Cette sémantique d'arbre concerne les trois pages carte ; les facettes de la
page Statistiques ne sont pas alignées sur cette règle. L'action **Reprendre
les filtres de la carte** y transfère une sélection, pas le moteur de calcul.

## Valeurs manquantes et Adventure Labs

Une cache dont la valeur manque ne satisfait pas un critère actif. Pour la
géographie, **Non renseigné** permet de choisir explicitement les caches sans
pays, région ou département. Une taille ou une difficulté absente n'a pas
d'option sélectionnable : elle sort dès que le critère correspondant est actif.

Dans Mes Géocaches, les étapes Lab n'ont ni difficulté, ni terrain, ni taille,
ni attributs, ni propriétaire : ces cinq filtres ne s'appliquent pas à elles.
Le panneau le rappelle quand les sources affichées incluent des Labs. Leur
type, leur date de découverte, leur nom et leur géographie restent filtrables.
La période de pose ne les contraint que si leur date de publication est
connue ; une publication inconnue ne les écarte pas.

## Compteurs des options (Mes Géocaches)

Les nombres « (n) » croisent la source affichable avec les autres filtres
actifs, recherche, géographie et dates comprises. Pour le type, la taille,
la difficulté, le terrain et le propriétaire, le critère compté est omis :
son menu montre les possibilités avant sa propre restriction et ses comptes
restent stables pendant qu'on y coche des valeurs. Les attributs sont comptés
sous leur propre sélection, puisqu'ils se combinent par un ET logique.
Les Labs ne gonflent pas les comptes des dimensions qui ne les filtrent pas.
Évolution et Mes poses n'affichent pas ces compteurs à facettes.

## Périodes (Mes Géocaches)

Les bornes de découverte et de pose restées à leur valeur par défaut suivent
l'étendue des données et les sources affichées. Elles sont enregistrées à
`null` ; une borne déplacée est une date absolue, conservée aux imports et
changements de sources. Les deux bornes filtrent indépendamment. Deux bornes
au défaut ne constituent pas un filtre actif et n'écartent pas les caches
sans date.

Le menu **Raccourcis** remplit les deux bornes en une fois : **Tout** revient
aux bornes des données ; **Cette année** et **12 derniers mois** posent des
dates concrètes. Les douze mois glissants incluent aujourd'hui : au
8 novembre, du 9 novembre précédent au 8 novembre. Ces raccourcis sont
disponibles sur la page principale.

## Mémoire et préréglages

La sélection courante est restaurée à l'ouverture. Le menu **Préréglages**
permet de l'enregistrer sous un nom, de la réappliquer d'un clic, de renommer
une entrée ou de la supprimer après confirmation.

| Page | Sélection courante (localStorage) | Préréglages (localStorage) |
| --- | --- | --- |
| Mes Géocaches | `filtersSelection` | `filterPresets` |
| Évolution | `filtersSelection:evolution` | `filterPresets:evolution` |
| Mes poses | `filtersSelection:poses` | `filterPresets:poses` |

Ces données sont propres au navigateur, hors des thèmes et des préférences
serveur. Les clés des pages sont distinctes ; les préréglages ne sont pas
interchangeables entre les modes. En Évolution et Mes poses, les valeurs
absentes du jeu rouvert sont élaguées après reconstruction des listes.
Le sort des archivées sans date d'Évolution reste une préférence serveur.

Le format courant, `filterVersion: 2`, conserve les valeurs **cochées**.
Les anciens enregistrements à exclusions restent lus pour compatibilité ;
ils ne sont plus écrits.

## Repères du code et vérification

- `static/js/filter_model.mjs` : prédicat principal, `compileGeoFilter`,
  recherche normalisée, `countFacetedValues`, pastilles et compatibilité.
- `static/js/ui.js` : construction des listes, arbre géographique,
  persistance, raccourcis et menu partagé `templates/_filter_presets.html`.
- `static/js/lifecycle_filter_selection.mjs` : lecture commune des filtres
  d'Évolution et Mes poses ; `evolution_timeline.mjs` et
  `poses_timeline.mjs` : application aux lignes.
- Tests : `tests/js/filter_model.test.mjs`,
  `tests/js/evolution_timeline.test.mjs`, et les specs `tests/e2e/filters-*.spec.mjs`
  / `tests/e2e/filter-presets.spec.mjs`.
