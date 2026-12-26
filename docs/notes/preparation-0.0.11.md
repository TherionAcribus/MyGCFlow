# Préparation de la version 0.0.11

Relevé documentaire du **25 décembre 2026**, sur `68dd76f6` : **172 commits**
depuis le tag `v0.0.10`. Le nom « 0.11 » est ici repris selon la numérotation
actuelle du dépôt : **0.0.11**. `version.py` reste à **0.0.10**.

## Périmètre de la vérification

Comparaison de l'historique depuis le tag avec les README français et
anglais, le guide intégré et les fiches de référence concernées dans `docs/`.
Les comportements résumés ont été recoupés avec leurs modules et tests,
notamment les filtres (`filter_model.mjs`, `ui.js`, moteurs lifecycle), la
vue 3D, les surcharges du parcours, les préférences et les notes embarquées.
Il s'agit d'une revue de documentation et d'une préparation éditoriale ;
elle ne constitue pas une recette fonctionnelle complète de la version.
Les anciennes notes de travail et les notes des versions publiées sont
conservées comme documents historiques.

| Domaine | Référence | Résultat de cette passe |
| --- | --- | --- |
| Présentation et accès aux fiches | `README.fr.md`, `README.md` | Ajout du survol 3D et des filtres actuels ; liens vers leurs fiches ; précision sur le stockage local et les services en ligne |
| Sélection et préréglages | `docs/filtres.md` (nouveau) | Règles inclusives, arbre géographique, dates, compteurs, limites Labs, mémoire par page et compatibilité des anciens enregistrements |
| Évolution et Mes poses | `docs/mode-evolution.md`, `docs/mode-poses.md` | Retrait des mentions périmées « non persistés », ajout de la recherche et des préréglages propres à chaque page |
| Parcours et survol 3D | `docs/parcours.md`, `docs/survol-3d.md` | Fiche 3D déjà détaillée ; ajout de son accès depuis la présentation de Parcours et les README |
| Stockage des réglages | `docs/preferences-et-profils.md` | Distinction entre thèmes, préférences globales, surcharges de parcours et localStorage des filtres |
| Fonds de carte | `docs/fonds-de-carte.md` | Règles de tuiles, caches et clé Stadia déjà documentées ; distinction explicite entre fonds 2D et 3D |
| Statistiques | `docs/page-statistiques.md`, `docs/panneaux-stats.md` | Fiches déjà enrichies au fil des changements ; présentation de la page corrigée pour tenir compte de Parcours |
| Guide utilisateur | `templates/guide.html` | Ajouts sur les filtres, les fonds et le survol 3D ; correction des photos en chemin ; ajouts traduits en français, anglais et allemand |
| Distribution et traductions | `docs/distribution.md`, `docs/translations.md` | Mécanisme de publication et notes multilingues déjà documentés ; validation de la langue dans les préférences corrigée dans la fiche de traduction |

## Brouillon des notes

Source française : [0.0.11.md](../release_notes/0.0.11.md).
Les nouveautés sont regroupées par usage : survol 3D, filtres, statistiques,
puis améliorations de parcours, cartes et fiabilité. Les fonctionnalités
déjà publiées en 0.0.10 ne sont pas présentées comme nouvelles : le survol
complète la page Parcours existante, et les statistiques Mes poses complètent
la page Statistiques existante.

Le brouillon contient **32 puces et une introduction** ; les 33 entrées
passent dans la limite de 40 entrées de la modale actuelle. Le titre
« brouillon » est un titre Markdown, ignoré par cette modale.

## Vérifications effectuées

- Tests Python existants `tests.test_release_notes` et `tests.test_whats_new` :
  **29 tests réussis**.
- Assemblage français avec `release_notes.build('0.0.11')` et lecture par
  `options._changelog_lines` : dernière puce présente, aucune troncature.
  Les traductions de ces notes ne sont pas encore rédigées.
- Guide rendu par Flask en environnement temporaire : réponses **200** en
  français, anglais et allemand, avec le nouveau titre 3D traduit.
- Catalogues extraits, mis à jour et compilés ;
  `check_missing_translations.py` : **aucune traduction manquante**.
  L'extraction ajoute 13 messages et retire l'ancien paragraphe des photos :
  11 ajouts/remplacements du guide et deux messages d'erreur récents du
  code, également traduits. Les traductions existantes encore actives sont
  conservées ; une grande partie du diff des catalogues est le décalage des
  références de lignes après les ajouts au guide et les changements récents.
- Liens Markdown locaux des README et fiches de premier niveau de `docs/` :
  cibles vérifiées sur disque, sans lien cassé. Les liens web externes et les
  anciens documents de travail ne font pas partie de cette vérification.

## Avant la publication

- Relire et ajuster la sélection éditoriale à la fin du développement ;
  retirer la mention « brouillon » du titre une fois les notes arrêtées.
- Traduire les notes en `0.0.11.en.md` et `0.0.11.de.md`, puis vérifier
  `python release_notes.py 0.0.11 --require-all --out corps.md`.
- Effectuer la recette de version : suites applicatives, aperçu et export
  3D sur des parcours réels, installation et mise à jour des distributions.
  Ces contrôles ne sont pas couverts par cette passe documentaire.
- Mettre à jour `version.py` et préparer les distributions au moment retenu
  pour la sortie, puis publier selon `docs/distribution.md`.

Point de comportement à garder visible : les facettes de la page
Statistiques n'utilisent pas la sémantique d'arbre géographique des pages
carte. La nouvelle fiche des filtres le précise ; aucune harmonisation du
moteur n'a été faite dans ce travail documentaire.
