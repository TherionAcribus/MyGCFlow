# Traitements GPX et GeoJSON en tâche de fond

Ce projet exécute désormais les prétraitements lourds (import GPX et génération GeoJSON) dans des tâches de fond pour ne plus bloquer les requêtes Flask.

## Vue d'ensemble
- Les tâches sont exécutées dans un pool de threads (`task_manager.py`).
- Chaque soumission retourne un `task_id` utilisé pour sonder l'état et récupérer le résultat.
- Les opérations longues existantes (import GPX, génération GeoJSON) ont été adaptées pour utiliser ce mécanisme.

## API disponibles

### Import GPX
- **POST** `/upload`  
  - Body: formulaire avec `file` (.gpx).  
  - Réponse: `202` + `{ success, task_id, state }` ; `409` si un import est déjà en cours (tâche exclusive — l'import remplace intégralement la table, deux imports concurrents s'écraseraient). Aucune donnée importée n'est renvoyée dans la réponse immédiate.
  - Même garde sur `/api/geocaches/import/commit` (réimport avec aperçu) — et **POST** `/clear_database` refuse à `409` tant qu'un import est actif : sinon son DELETE se heurte au verrou d'écriture SQLite, ou vide pendant la phase de lecture du GPX une base que l'import va aussitôt remplir. Le client verrouille déjà le bouton ; ces refus couvrent la course et les appels directs.

- **GET** `/progressBar?task_id=<id>` (compat rétro)  
  - Réponse: `{ progress, message, state, task_id, error }`.

### Génération de GeoJSON
- **POST** `/get_geojson_points`  
  - Réponse: `202` + `{ success, task_id, state }` pour la génération complète.

### Import CSV du mode Évolution
- **POST** `/api/evolution/datasets/<id>/import`
  - Body: formulaire multipart avec un ou plusieurs `files` (.csv, 500 Mo max chacun). L'en-tête de chaque fichier est vérifié avant la soumission (400 si des colonnes obligatoires manquent).
  - Réponse: `202` + `{ success, task_id, state }` ; `409` si un import est déjà en cours (tâche exclusive).
  - Résultat de tâche : `{ files: [compte rendu par fichier], dataset }`. Chaque fichier est importé dans sa propre transaction. Détails : `docs/mode-evolution.md`.

### Page Parcours
Trois tâches, toutes exclusives par type (`exclusive=True` : une seule à la
fois, `409` sinon). Routes, corps et résultats détaillés dans
`docs/parcours.md` (§ API).

- **POST** `/api/parcours/<id>/log-photos` — type `parcours_log_photos`
  - Télécharge les photos des logs du parcours qui ne s'y trouvent pas encore.
  - Réponse : `202` + `{ success, task_id, state, … }` ; `400` s'il n'y a rien
    à récupérer, `409` si une récupération tourne déjà.
  - Progression : une photo après l'autre (« Photos de vos logs : n / total »).
  - Résultat de tâche : `{ imported, duplicates, failed, refused, full, total, status }`.
    Une image en échec n'arrête pas les autres ; le plafond de photos du
    parcours, si.

- **POST** `/api/parcours/gps/import` — type `parcours_gps_import`
  - Body : `{ device }` (identifiant rendu par `GET /api/parcours/gps`) ou
    multipart avec le champ `visits`. Le journal est lu et vérifié dans la
    requête : un mauvais fichier est refusé tout de suite, sans tâche.
  - Réponse : `202` + `{ success, task_id, state, device, visits, finds, dnf }` ;
    `409` `gps-busy` si une lecture tourne déjà.
  - En tâche de fond : recherche des caches à situer dans les GPX/GGZ des GPS
    branchés (progression par fichier), puis écriture des visites.
  - Résultat de tâche : `{ report, count, first, last }`.
  - Le drapeau d'annulation n'écourte que la recherche : les visites sont
    toujours enregistrées, avec les caches déjà situées (`report.stopped`).

- **POST** `/api/parcours/<id>/gps-tracks` — type `parcours_gps_tracks`
  - Body : `{ ids }` (identifiants rendus par le `GET` de la même route, 100
    au plus).
  - Réponse : `202` + `{ success, task_id, state }` ; `400`
    `gps-tracks-invalid` sans identifiant, `409` `gps-busy`.
  - Progression : une trace après l'autre (« Trace n sur total : fichier »).
  - Résultat de tâche : `{ added, replaced, duplicates, skipped, stopped }`.

Ces trois tâches lisent `status.cancel_requested` entre deux éléments
(`should_stop`), mais leurs types ne sont pas dans la liste acceptée par
`/tasks/<task_id>/cancel` (ci-dessous).

### Suivi générique de tâche
- **GET** `/tasks/<task_id>?include_result=true`  
  - Réponse: `{ task_id, type, state, progress, message, error, result? }`.  
  - `result` est présent uniquement quand `state == "finished"` et `include_result` n'est pas `false`.  
  - La réponse porte aussi `cancel_requested`.
  - Types connus : `gpx_import`, `geojson_generation` (bdd.py),
    `evolution_import` (blueprints/evolution.py), `log_import`
    (blueprints/gc_logs.py), `lab_import`, `lab_fetch_coords`
    (blueprints/labs.py), `video_assembly`, `video_processing` (capture.py),
    `parcours_log_photos`, `parcours_gps_import`, `parcours_gps_tracks`
    (blueprints/parcours.py).

- **POST** `/tasks/<task_id>/cancel` (blueprints/tasks.py)
  - Annulation coopérative : pose le drapeau `cancel_requested`, que la tâche
    consulte quand elle le peut.
  - Réponse : `{ success: true }` ; `400` pour un type non annulable, `409`
    si la tâche est déjà terminée, `404` si elle est inconnue.
  - Types acceptés par la route : `lab_fetch_coords` et `video_processing`
    seulement.

## Comportement frontend (static/js/bdd.js)
- Upload GPX (formulaire principal et modale) : envoie `/upload`, récupère `task_id`, puis sonde `/tasks/<id>` et n’affiche le succès qu’après `finished`.
- Chargement initial (readBdd) et refresh points (loadAndDisplayPoints) : déclenchent `/get_geojson_points`, puis sonde `/tasks/<id>` pour récupérer `geojson` + `metadata`.
- Filtrage (changeSelect) : intégralement côté client (`filterFeaturesClientSide` dans bdd.js), sans appel serveur — la route `/filter_caches` et le filtrage côté serveur ont été retirés.

## Points d’extension
- Ajouter une nouvelle tâche longue : soumettre via `task_manager.submit(<type>, fn, *args)` et retourner `task_id` dans la route. Exposer le résultat en fin de tâche via `status.set_result(...)`.
- Toute tâche peut signaler une erreur avec `status.fail(err)`; l’API renverra `state: "failed"` + `error`.

## Rappels d’usage
- Les appels `/upload` et `/get_geojson_points` répondent en différé (`202`). Les clients doivent **obligatoirement** consommer `/tasks/<task_id>` (ou `/progressBar` pour l’import) pour obtenir l’issue et les données.

## Cache GeoJSON
- `geojson_cache.py` maintient un cache mémoire du jeu GeoJSON complet, persisté dans `instance/geojson_data.json` avec une enveloppe de validation (version, empreinte des données de zones, révision du jeu « carte ») dans `instance/geojson_envelope.json`.
- `run_geojson_task` sert la requête depuis ce cache ; s'il est manquant ou périmé, il régénère le GeoJSON complet. Le filtrage est intégralement côté client (`filterFeaturesClientSide` dans bdd.js) : il n'existe ni jeu filtré ni index de filtrage côté serveur.
- La validité du cache se lit sur la révision du jeu « carte » (compteur `data_revision` de la table `db_meta`, cf. db_meta.py), incrémentée dans la transaction de chaque mutation des géocaches ou des Labs — import GPX, vidage BDD, imports et corrections Labs. Une écriture sans rapport à la carte (parcours, logs, itinéraires) ne change pas la révision : le jeu n'est plus régénéré au retour sur la carte.
