# Où les réglages sont enregistrés

Les thèmes et les préférences globales sont enregistrés côté serveur, avec
deux moments de sauvegarde différents. Les parcours portent aussi leurs
réglages et surcharges artistiques dans la base ; les sélections et
préréglages de [filtres](filtres.md) restent dans le localStorage du navigateur.
Ce document décrit ces portées et leurs mécanismes de sauvegarde.

## Les quatre responsabilités

| Responsabilité | Contenu | Stockage | Sauvegarde |
| --- | --- | --- | --- |
| **Thème** | fond de carte et ses options ; forme, taille, couleurs des points ; icônes et halos ; forme, taille, durée, couleur des flashs ; traits de déplacement (tracé, couleur, épaisseur, motif, effet, tête, persistance) ; effets visuels ; présentation des textes et infos | `%APPDATA%\MyGCFlow\profiles\<nom>.json` (serveur) | manuelle, bouton **Sauvegarder** de la section Thèmes |
| **Animation** | mode de rythme (jours/s, durée finale, musique), jours par seconde, durée finale demandée, temps additionnel de fin, suivi de caméra (activation, cible, dynamisme, retour au cadrage de départ en fin d'animation — `camera_return_home`, vrai par défaut — et préférence pour ce cadrage quand les caches du jour y tiennent, `camera_prefer_home`, faux par défaut), durée du tracé des traits de déplacement — et `flash_duration_ms`, simple miroir persisté de la durée de thème servant de repli au démarrage | clé `animation` de `%APPDATA%\MyGCFlow\settings.json` | automatique, à chaque modification |
| **Enregistrement** | mode de capture, FPS, bitrate, codec, ralentissement, échelle, résolution, destinations, musique (volume `audio_volume`, en part du volume du fichier, de 0 à 4 ; « Niveau sonore standard » `audio_normalize`, vrai par défaut, y place le curseur pour ramener chaque morceau à un même niveau sans saturer — déplacer le curseur à la main le décoche —, inclusion, fondus d'entrée et de sortie avec leurs durées, boucle et raccord fondu de ses reprises, dernière musique choisie — copiée dans le dossier `audio/` des données et rechargée au démarrage, avec le mode « Sur la musique » s'il était actif — et ses points de départ `audio_start_seconds` et de fin `audio_end_seconds` (0 = jusqu'au bout), remis à 0 à chaque nouvelle musique — ou calculé pour que la fin du morceau tombe avec celle de la vidéo, `audio_keep_ending`, faux par défaut ; les 8 musiques récentes `audio_recent`, avec leur point de départ, reprises sans nouvel envoi et retirables une à une ; un enchaînement de plusieurs morceaux, assemblé par le serveur en une seule musique (`audio_library.build_playlist_mix`), garde ses morceaux dans `audio_playlist` — et dans son entrée des récentes — avec le fondu entre eux, `audio_playlist_crossfade` (vrai par défaut) et `audio_playlist_crossfade_seconds` (3 s) ; les copies du dossier `audio/` que plus aucune de ces préférences ne désigne sont supprimées à l'envoi d'une nouvelle musique, passé une heure — cf. `audio_library.py`, qui y range aussi la version FLAC lisible par le navigateur d'un format qu'il ne décode pas) | clé `recording` de `settings.json` | automatique, à chaque modification |
| **Session** | centre et zoom courants de la carte, plage de dates de l'animation | mémoire uniquement (vue courante) ; le cadrage par défaut reste une préférence globale : `map_framing` (« fit » = emprise des données au chargement, « custom » = `map_default_center`/`map_default_zoom`) | non persistée |

Les **panneaux de statistiques** (onglet Stats : matrice D/T, grilles,
histogrammes) sont eux aussi une préférence globale, clé `stats` de
`settings.json`, enregistrée automatiquement — cf. `docs/panneaux-stats.md`.

Un réglage global (Animation, Enregistrement, panneaux de stats, préférences)
suit l'utilisateur quel que soit le thème chargé. Un réglage de thème est appliqué immédiatement
à la carte mais n'existe sur disque qu'après un clic sur **Sauvegarder**.

**Règle d'isolation** : appliquer un thème ne modifie jamais le timing, les
dates, le calage musique, le suivi de caméra, les réglages d'enregistrement ni
la vue courante. Les anciens fichiers de profil qui embarquent un bloc
`animation` ou un centre/zoom (`map.default_center`/`default_zoom`) restent
**lisibles** : ces clés sont simplement ignorées par `coerce_profile()` et ne
sont plus écrites par `_profile_to_dict()` ni par `_buildProfilePayload()`
côté client. Elles ne sont **pas** migrées vers les préférences globales :
deux anciens thèmes pouvaient contenir des vitesses différentes, un choix
automatique serait arbitraire. La durée du flash (`flash.duration`) fait
exception depuis qu'elle est redevenue un réglage de thème : lue et appliquée
comme la forme, avec repli sur la valeur courante quand la clé est absente.

## Les deux portées de stockage

| Portée | Contenu | Stockage | Sauvegarde |
| --- | --- | --- | --- |
| **Globale** | langue, format des dates, unité de température (`temperature_unit` : Celsius par défaut ou Fahrenheit — affichages et saisies seulement, les valeurs restent stockées et calculées en Celsius), thème de l'app, vérification des mises à jour, thème par défaut, dernier thème actif, cadrage de la carte (`map_framing`) et centre/zoom par défaut, réglages d'enregistrement vidéo (mode, FPS, bitrate, codec, ralentissement, échelle, destinations, musique), réglages d'animation (rythme, durées, suivi de caméra, durée du tracé des traits — `flash_duration_ms` n'y est qu'un miroir de repli de la durée de thème), et pour le mode Évolution son propre rythme (`evolution_animation`), la dernière base ouverte (`evolution_dataset_id`), le sort des archivées sans date (`evolution_undated_archives`) et l'apparence météo proposée aux parcours encore vierges (`weather_appearance` : pastille, ambiance, lumière, parapluie — jamais l'activation ni les corrections) | `%APPDATA%\MyGCFlow\settings.json` (serveur) | automatique, à chaque modification |
| **Thème** | fond de carte et ses options, style des points, flash (forme/taille/durée/couleur), flash de disparition du mode Évolution (`flash.disappear`), traits de déplacement (`trail`, voir [traits-de-deplacement.md](traits-de-deplacement.md)), titre et bloc d'infos (+ CSS), habillage de la page Parcours (`points.parcours_style`, `parcours_info`, `parcours_cards`) | `%APPDATA%\MyGCFlow\profiles\<nom>.json` (serveur) | manuelle, bouton **Sauvegarder** de la section Thèmes |

Cas particulier de la page Parcours ([parcours.md](parcours.md)) : ses
réglages de lecture (`parcours_playback`) et d'affichage des photos
(`parcours_photo_display`) sont des préférences globales qui ne servent que
de **défaut**. Avec un parcours ouvert, un réglage s'écrit dans le parcours
lui-même (colonnes `playback` et `photo_display`, surcharges éparses en
base de données), automatiquement ; sans parcours ouvert, il écrit le
défaut global. Ces réglages portent la pastille « Parcours ».

L'apparence météo (`weather_appearance`) est un cas voisin mais pas un défaut
vivant : elle est copiée dans le parcours au seul moment où sa météo est
activée, et seulement s'il n'a encore ni apparence personnalisée ni correction.
Modifier le défaut ensuite ne retouche pas les parcours existants ; modifier
l'apparence d'un parcours met à jour le défaut global. `enabled` et les
corrections restent propres à chaque parcours.

L'habillage peut aussi être personnalisé pour le parcours ouvert : `style`
et `cards` surchargent les blocs du thème, et `survol3d` les préférences
artistiques de la [vue 3D](survol-3d.md) (caméra, cartes, relief, ambiance).
Ces surcharges éparses sont enregistrées automatiquement dans la base et
suivent la duplication et les exports du parcours. Les réglages techniques
3D (vue activée, préparation, ralentissement sur tuiles manquantes) restent
globaux. **Suivre les réglages globaux** retire les surcharges 3D du parcours
sans modifier les valeurs globales ; **Valeurs d'usine** rétablit les défauts
de la famille de commandes concernée.

## Fichier illisible : restauration depuis la copie `.bak`

`settings.json` et les fichiers de thèmes sont éditables à la main, et une
faute de frappe ne doit pas tout faire perdre. Chaque écriture passe par
`atomic_write()` (temporaire puis remplacement), qui laisse la version
précédente dans `<fichier>.bak`. À la lecture (`read_json()`), un fichier
présent mais qui n'est pas un objet JSON valide est **corrompu** : il est mis
de côté sous `<nom>.corrupt` — la preuve reste disponible pour une
récupération manuelle, c'est lui qui contient les dernières modifications — et
la copie `.bak`, si elle est valide, est réécrite à sa place. L'ordre est
important : copie relue en mémoire d'abord, corrompu déplacé ensuite,
réécriture enfin — ainsi `atomic_write()` ne recopie jamais le corrompu dans
le `.bak`, qui reste la dernière copie valide (le défaut historique : le
corrompu partait dans le `.bak` et il ne restait plus rien de sain). Sans
copie valide, les valeurs par défaut s'appliquent comme avant. Une erreur de
lecture (verrouillage transitoire) n'est pas une corruption : le fichier n'est
ni déplacé ni restauré, et un fichier absent ne restaure jamais — sa
suppression peut être voulue. La même protection veille à l'écriture
(`write_json()`) pour une corruption survenue entre la lecture et
l'enregistrement. La restauration ramène l'avant-dernière écriture : la
dernière n'existe plus que dans le `.corrupt`. Le mécanisme est testé dans
`tests/test_profile_storage.py` (`CorruptJsonRecoveryTests`).

## Le plan de timing partagé

`static/js/video_timing.mjs` est la **source de vérité unique** pour tout ce
qui touche au temps : le comptage des jours (inclusif, normalisé UTC — correct
autour des changements d'heure), la validation des saisies, le formatage des
durées et le plan complet (`buildTimingPlan`) qui décompose la durée finale en
animation principale + pause automatique de fin + temps additionnel. L'onglet
Animation (synthèse lisible `refreshTimingPlan` dans `ui.js`), la
prévisualisation, le pipeline MediaRecorder (`computeTotalAnimationMs` +
`mrTailMs` dans `mapgl.js`) et le mode Images (`buildImageTimingPlan` via
`updateInfosForPictures` dans `utils.js`) dérivent tous leurs durées de ce
module : la durée affichée est celle qui est produite, à une frame près.

Trois modes de rythme **exclusifs** (`options.animation.rhythmMode`) : `rate`
(jours par seconde), `duration` (durée finale mm:ss), `music` (calé sur le
fichier audio). Une seule valeur pilote ; les autres affichent le résultat
calculé. Rythme et durée restent saisissables l'un comme l'autre : écrire dans
un champ sélectionne son mode, cliquer un bouton place le curseur dans son
champ. Seul `music` verrouille les deux champs en lecture seule.

## Ce que l'interface montre

- **Badge de portée** (`templates/_scope_badges.html`) à côté de chaque titre de
  section : pastille violette « Thème », pastille bleue « Global » — et, sur
  la page Parcours, pastille « Parcours » (réglage enregistré dans le
  parcours ouvert, le global servant de défaut) —, avec une
  infobulle qui rappelle la règle de sauvegarde. Une pastille orange
  « Expérimental » (même base de style) marque les fonctionnalités en cours de
  validation. Les styles vivent dans
  `static/css/ui_improvements.css` (`.gc-scope-badge`) et leurs variantes sombres
  dans `static/css/tabler_theme.css`. Une dérogation unique : la **durée max.
  du tracé** (`inputTimeTrail`) est une préférence globale placée dans
  Style > Trajet — elle se règle à côté de l'aperçu du trajet et garde son
  badge « Global » pour rappeler qu'elle n'est pas enregistrée avec le thème.
- **Indicateur inline « Enregistré ✓ »** (`static/js/saved_indicator.mjs`) posé
  dans le `<label>` du champ modifié, pour les réglages globaux uniquement. Il
  remplace les toasts qui ne couvraient qu'une partie des champs (le centre de
  carte en avait un, la langue et le thème rien du tout). En cas d'échec, il
  affiche « Non enregistré » et **reste affiché** : la valeur n'est pas sur le
  disque, l'utilisateur doit pouvoir le constater après coup. Un échec ne doit
  pas non plus mettre à jour le suivi « déjà enregistré » d'un champ : sinon
  ressaisir la même valeur passerait pour un non-changement et ne repartirait
  jamais vers le serveur (cf. `lastSavedCenterKey` dans `ui.js`).
- **Indicateur de thème** (`#current-profile-indicator`) : masqué tant que le
  thème actif est enregistré (le sélecteur affiche déjà son nom) ; affiche
  « Modifications non enregistrées » (`aria-live="polite"`) dès que des
  réglages diffèrent de la version enregistrée. Le « • » compact reste accolé
  au nom du thème actif dans les options du sélecteur `#profile-select`.
  Le suivi (`_bindDirtyTracking()`) écoute `input`, `change` **et `click`** sur
  le conteneur `#style`, puis compare l'état lu dans `pkg.options` à la dernière
  référence enregistrée. `click` est indispensable : plusieurs réglages de thème
  ne passent par aucun champ de formulaire mais par un bouton — choix du fond de
  carte (`.changeMap`), variante Toner clair/sombre, « Appliquer » du style
  Titre/Infos. Ils n'émettent ni `input` ni `change` : leurs modifications
  partaient bien dans le thème enregistré, mais n'étaient jamais signalées comme
  en attente. Les clics de la barre et du tiroir Thèmes (`#profile-bar`,
  `#profiles-manager`) sont ignorés : ils ne touchent aucun réglage de style. Comme le suivi **compare** au lieu de
  poser un drapeau, un clic sans effet (un onglet, un bouton d'action) ne rend
  pas le thème « modifié », et revenir à la valeur enregistrée éteint le « • ».
  Le rappel lui-même est discret (texte gris, pastille verte) et ne passe en
  orange que dans l'état « modifications en attente », le seul qui mérite
  d'attirer l'œil.
- **Thème actif dans la liste** (`_setProfileItemActive()`) : liseré d'accent
  sur la ligne (`.active-profile-item`) et nom en accent (`.active-profile`).
  Volontairement sobre : l'encadré, le badge « ACTIF » et la coche cumulaient
  trois marquages pour une seule information. Le texte du badge ayant disparu,
  l'état est exposé aux lecteurs d'écran par `aria-current` sur la ligne. À ne
  pas confondre avec l'**étoile** (`.profile-default-star`), qui marque le
  thème *par défaut* : les deux états sont indépendants et rafraîchis
  séparément (cf. `profile-style-state.spec.mjs`).

## Cycle de vie d'un thème

**Création.** « Nouveau » (et « Sauvegarder » quand aucun thème n'est
actif, qui ouvre la même modale sous l'intitulé « Enregistrer dans un nouveau
thème ») enregistre **les réglages affichés**. Deux requêtes :
`POST /api/profiles` écrit un thème aux valeurs par défaut et renvoie son
`uid`, puis `PUT /api/profiles/<nom>` y dépose l'état courant — le même corps
que le bouton « Sauvegarder », construit par `_buildProfilePayload()`. Sans ce
second appel, le thème créé restait vide alors que l'écran continuait
d'afficher les réglages de l'utilisateur, présentés comme enregistrés : le
travail était perdu au rechargement suivant, sans message. Si le `PUT` échoue,
le thème existe mais est vide, et le toast le dit.

**Enregistrer sous…** Le menu du bouton « Sauvegarder » permet d'écrire les
réglages affichés dans un **autre** thème que l'actif : destination existante
(`PUT`, précédée d'une confirmation d'écrasement), ou nom libre — le nom est
alors créé par `createProfile()` comme « Nouveau », avec les réglages
affichés. Choisir le thème actif retombe sur la sauvegarde ordinaire, sans
confirmation. Convention « Save As » : la destination devient le thème actif,
la source conserve ses réglages enregistrés, et la marque « modifications en
attente » s'éteint. Choisir « Annuler » à la confirmation rouvre la modale
avec le choix intact, rien n'est écrit.

**Un thème appartient à un mode.** Le champ `mode` (`main` ou `evolution`)
sépare les thèmes de « Mes Géocaches » de ceux de la page `/evolution` :
chaque page ne liste que les siens et tient son propre dernier thème actif et
son propre thème par défaut (`evolution_last_profile_uid`,
`evolution_default_profile_uid`). Tout ce qui suit vaut pour les deux pages,
avec les clés de son mode. Détail et règles de copie d'un mode à l'autre :
[mode-evolution.md](mode-evolution.md#thèmes).

**Restauration au démarrage.** `restoreStartupProfile()` (appelée par `init.js`
après `init_ui()`) charge le **dernier thème actif** — `last_profile_uid` dans
`settings.json` — et n'utilise `default_profile_uid` qu'en repli : première
ouverture, ou dernier thème devenu illisible. L'interrupteur « Toujours
démarrer sur ce thème » de l'onglet Paramètres (`startup_default_profile`,
`handleStartupDefaultToggle()`) inverse la priorité : `default_profile_uid`
passe alors d'abord. Coché sans thème choisi, le thème actif devient le choix ;
le choix n'est jamais réécrit ni effacé en basculant l'interrupteur. Le repli
qui aboutit est aussitôt mémorisé comme dernier thème actif, sinon chaque
démarrage repasserait par la même lecture ratée. Si aucun candidat n'est
lisible, l'application démarre **sans thème actif** et le dit : pas de repli
sur un thème « Default » ni sur un pseudo-thème temporaire, que l'utilisateur
ne pourrait ni retrouver dans la liste ni enregistrer.

**Première ouverture.** Au tout premier lancement, `SettingsManager` installe
les thèmes d'exemple et fait du thème « Default » (`FIRST_LAUNCH_PROFILE`) le
thème par défaut. C'est donc lui que la restauration charge : l'utilisateur
démarre sur un vrai thème de la liste, et ses premiers réglages sont suivis
(« • », avertissement avant fermeture). Les installations existantes ne
sont pas concernées.

**Validation.** Lecture d'un fichier, import et sauvegarde (`PUT`, patch
partiel fusionné avec le thème enregistré) passent tous par `coerce_profile()`.
Fonds, formes, modes et types de couleur y sont restreints aux listes de
l'interface (`TILE_PROVIDERS`, `FLASH_MODES`…), les couleurs au format
`#rgb`/`#rrggbb`, les tailles aux bornes des curseurs. Une valeur refusée garde
la valeur enregistrée (à défaut, celle de `MapProfile`). Ajouter une option à
l'onglet Style suppose donc de l'ajouter aussi à ces listes, sans quoi elle
serait écartée à la sauvegarde.

`last_profile_uid` est écrit par `_rememberActiveProfile()` à chaque changement
de thème actif décidé par l'utilisateur (chargement depuis la liste ou le
sélecteur, création, « définir comme par défaut ») — jamais pendant la
restauration elle-même, qui recharge précisément la valeur mémorisée. Son
échec n'est pas signalé à l'utilisateur : il ne perd que la restauration
automatique, pas son thème.

Auparavant seul `default_profile_uid` décidait du démarrage : un thème créé ou
sélectionné puis enregistré revenait au lancement suivant sous les réglages d'un
autre thème, tant que l'utilisateur n'avait pas pensé à « Définir comme par
défaut ». L'étoile garde son sens — c'est le thème des débuts —, elle ne décide
plus de chaque démarrage.

## Côté client

- `static/js/settings_api.mjs` — `saveSettingsPatch(patch)` écrit un patch
  partiel via `PUT /api/settings`. Le serveur conserve tout champ absent du
  corps de la requête, donc **aucun `GET` préalable n'est nécessaire**.
  `makeDebouncedSettingsSaver()` regroupe les écritures des champs numériques,
  qui émettent un événement par frappe. Les requêtes sont **mises en file** :
  une seule est en vol à la fois, dans l'ordre des appels. Deux `fetch` lancés
  ensemble peuvent arriver au serveur dans le désordre, et deux enregistrements
  rapprochés du même champ (blur puis Entrée sur le centre de carte) laisseraient
  alors l'ancienne valeur en dernier. **Toute écriture des préférences passe par
  `saveSettingsPatch`** — un `fetch` PUT direct court-circuiterait la file et
  réintroduirait le désordre. La réponse du PUT porte l'état complet retenu,
  qui remplace `window.userSettings` : plus besoin d'y réparer les blocs à la
  main après une écriture. À l'intérieur d'une préférence objet, le sort d'un
  patch partiel appartient à son coerceur : pour `weather_appearance` (comme
  les réglages de lecture et d'affichage des photos du parcours), la fusion se
  fait clé par clé — une clé absente ou invalide garde la valeur déjà retenue,
  les autres sont remplacées. Le client envoie néanmoins l'objet complet de
  `weather_appearance` à chaque choix d'apparence, comme pour
  `poses_names_privacy`.
- `static/js/theme.js` — le thème est enregistré côté serveur, avec un
  **miroir `localStorage`** (`mygcflow_theme`). Le miroir n'existe que pour le
  script anti-FOUC du `<head>` d'`app.html`, qui doit connaître la préférence
  avant le premier octet de CSS, donc avant tout aller-retour réseau.
  `syncThemeFromSettings()` réaligne le miroir sur le serveur au démarrage : sur
  un navigateur neuf, c'est ce qui rend le thème choisi ailleurs.
- `static/js/ui.js` — `reloadWithLanguage()` : la langue est appliquée par les
  templates rendus côté serveur, donc son changement impose un rechargement.
  L'URL cible (paramètre `?lang` retiré, fragment de l'onglet courant ajouté)
  est posée par `history.replaceState()`, **puis** `location.reload()` recharge.
  Un `location.replace()` ne conviendrait pas : quand seul le fragment change —
  le cas courant — le navigateur se contente d'une navigation de fragment et la
  page reste dans l'ancienne langue.
- `static/js/ui.js` — `recordSettingsPayload()` / `applyRecordSettingsPayload()`
  traduisent entre `pkg.options.record` (camelCase, bitrate en bits/s) et la
  forme de l'API (snake_case, bitrate en Mbps comme dans l'UI).
- `static/js/ui.js` — `animationSettingsPayload()` /
  `applyAnimationSettingsPayload()` font de même pour la clé `animation`
  (préférences globales de rythme). `refreshTimingPlan()` recalcule le plan à
  chaque saisie, écrit `options.animation.timePerDay` (valeur canonique lue par
  le moteur) et `options.record.totalTimeInMilliSec`, puis enregistre le tout
  débouncé via `saveAnimationSettings()`.
- `saveRecordSettings(field)` est **exportée** : `recording_perf.js` l'appelle
  quand l'utilisateur accepte le ralentissement suggéré depuis un toast. Son
  argument nomme le champ à confirmer visuellement — indispensable hors d'une
  saisie, où le « dernier champ manipulé » désignerait un champ sans rapport.
  Corollaire : `changeRecordValues` ne doit jamais être passée nue à
  `addEventListener`, l'objet `Event` atterrirait dans ce paramètre.

## Reprise des anciens réglages vidéo

Les réglages d'enregistrement vivaient dans la seule clé `localStorage`
`recordSettings`. `migrateLegacyRecordSettings()` (dans `static/js/ui.js`) les
pousse une fois vers le serveur, puis supprime la clé locale.

La reprise n'a lieu que si `recording_configured` est `false` côté serveur.
Ce drapeau est nécessaire parce que `recording` renvoie toujours un bloc
complet : sans lui, « jamais configuré » serait indiscernable de « configuré
avec les valeurs par défaut », et un `localStorage` périmé d'un autre navigateur
pourrait écraser un réglage plus récent.

## API

`GET /api/settings` renvoie, en plus des champs existants :

```json
{
  "theme": "system",
  "recording": {
    "mode": "mediarecorder",
    "fps": 30,
    "mime_type": "video/webm;codecs=vp9",
    "bitrate_mbps": 6,
    "slowdown_factor": 1,
    "scale_factor": 1.0,
    "file_name": "",
    "output_dir": "",
    "offline_normalization": true,
    "audio_enabled": false,
    "audio_volume": 1.0,
    "audio_trim_silence": false,
    "audio_keep_ending": false,
    "audio_fade_out": false,
    "audio_loop": false
  },
  "recording_configured": false,
  "animation": {
    "rhythm_mode": "rate",
    "days_per_second": 20.0,
    "total_duration_seconds": 60.0,
    "extra_end_seconds": 0.0,
    "camera_follow": false,
    "flash_duration_ms": 1000
  },
  "default_profile_uid": null,
  "default_profile_name": null,
  "last_profile_uid": null,
  "last_profile_name": null,
  "evolution_default_profile_uid": null,
  "evolution_default_profile_name": null,
  "evolution_last_profile_uid": null,
  "evolution_last_profile_name": null
}
```

Les `*_name` sont résolus à la lecture depuis l'`uid` : le nom d'un thème
peut changer (renommage), l'`uid` non. Une référence dont l'`uid` ne correspond
plus à aucun thème est effacée par `get_app_settings()`, pour éviter un 404
récurrent à chaque démarrage.

`PUT /api/settings` accepte ces clés en patch partiel et **renvoie l'état
complet retenu** (`settings`, même contenu que le GET) : le client remplace
son cache `window.userSettings` par ces valeurs après coercition — un fps
borné à 60 alors que le patch demandait 120, une valeur invalide ignorée au
profit de l'ancienne. Avant, seul `success` était renvoyé et le client cachait
le patch brut, fusionné superficiellement : les sous-clés non patchées des
blocs (`recording`, `animation`…) disparaissaient du cache, et une dizaine de
fichiers réparaient `window.userSettings` à la main. `recording` et
`animation` sont fusionnés avec la valeur enregistrée, donc
`{"recording": {"fps": 24}}` ne touche pas au bitrate et
`{"animation": {"extra_end_seconds": 4}}` ne touche pas au rythme. `stats` est
fusionné au premier niveau seulement : `{"stats": {"enabled": false}}` garde
les panneaux, mais `panels`, s'il est envoyé, remplace la liste. Les valeurs
sont bornées côté serveur (`coerce_recording_settings`,
`coerce_animation_settings`) : `settings.json` est éditable à la main et ne doit
pas pouvoir produire un enregistrement ou une animation impossible. Deux
contrôles du même genre, au PUT comme à la relecture : `language` doit être une
langue de l'application (`SUPPORTED_LANGUAGES` de `settings_manager.py`, la
liste canonique reprise par `BABEL_SUPPORTED_LOCALES` — une valeur inconnue ou
non textuelle partait sinon telle quelle dans le cookie de langue, jusqu'à
faire échouer chaque lecture) et les six références de thèmes
(`*_profile_uid`) sont des chaînes ou None, tout autre type étant ignoré (une
liste ou un objet faisait échouer le nettoyage des références à chaque
démarrage). Les booléens sont stricts (`_coerce_bool`) : `bool("false")` vaut
True en Python, donc seul un vrai booléen JSON bascule une option — une valeur
corrompue retombe au défaut, au PUT comme à la relecture — et un corps JSON
qui n'est pas un objet est refusé d'un 400 au lieu d'échouer en 500.

`POST /api/settings/reset` remet les préférences au défaut, mais préserve ce
qui n'en est pas : les flags internes de migration et repères de version, les
identifiants de l'installation (jetons des favoris, clés Stadia et
openrouteservice — seule valeur conservée du bloc `parcours_routing`), les
pseudos écartés de l'affichage (`poses_names_privacy`, un choix de vie privée
ne doit jamais être remis au jour), les panneaux de statistiques et les images
posées sur la carte (contenu construit, comme les tableaux de bord), et le
dossier vidéo `recording.output_dir` (configuration vérifiée de
l'installation — le reste des réglages d'enregistrement repart au défaut).
Tout champ ajouté à `AppSettings` doit être classé — réinitialisé ou préservé
— dans `ResetScopeTests.test_every_appsettings_field_is_classified`.

### La table déclarative des préférences

Les quatre consommateurs des préférences — relecture du fichier
(`coerce_settings`), fusion au PUT, exposition au GET et périmètre du reset —
se lisent tous dans **une seule table**, `PREF_SPECS` de `settings_manager.py`.
Chaque champ de `AppSettings` y déclare une fois : son kind d'écriture au PUT
(`coerced` — le coerceur reçoit la brute et la valeur actuelle ; `bool` —
strict ; `uid` — chaîne/null, autre type ignoré ; `merge` — patch de niveau 1
dans un bloc objet puis re-coercition ; rien — interne au serveur), son
coerceur de relecture (déduit du kind, surchargeable), les clés exclues de la
fusion (`output_dir`, écrit par les routes `/api/video_folder` après
vérification), son exposition au GET (dont un éventuel sérialiseur — la clé
openrouteservice ne quitte jamais le serveur) et son comportement au reset
(`reset` / `preserve` / `partial`). Quatre champs restent relus « à la main »
dans `coerce_settings` (`RELOAD_SPECIAL`) : leur valeur dépend d'autres clés
ou de la version du fichier — `version` elle-même, `recording_configured`
(dérivé de la présence du bloc), `map_default_center` (migration d'ordre des
coordonnées) et `map_framing` (inférence « custom » des fichiers anciens).

Avant cette table, chaque préférence était récitée à ces quatre endroits —
~270 lignes de PUT — et l'oubli de l'un d'eux ne se voyait pas :
`logs_receive_token` était effacé par chaque écriture, la clé ORS détruite à
la première réinitialisation. **Ajouter une préférence = un champ dans
`AppSettings` + une entrée dans la table** ; les garde-fous de
`ResetScopeTests` (`test_every_appsettings_field_is_classified`,
`test_every_appsettings_field_has_a_table_entry`) et le verrou d'exposition
(`test_get_exposes_exactly_the_expected_keys`) imposent les trois déclarations.

Les écritures différées (champs numériques débouncés ~500 ms) bénéficient
d'une **sauvegarde de secours à la fermeture** : au `pagehide`, tout patch
encore dans son minuteur part immédiatement en `fetch` keepalive, qui survit
au déchargement — même mécanisme que les tableaux de bord
(`dashboard_saver.mjs`). Sans elle, fermer ou recharger la page dans les
500 ms suivant une modification la perdait (piège connu de
`camera_follow_mode`, cf. AGENTS.md).

Un patch partiel relit forcément les champs absents de la requête. Cette lecture
et l'écriture qui suit passent par `SettingsManager.update_app_settings()`, qui
les exécute d'un seul tenant sous verrou : le serveur de développement Flask est
multithread, et deux requêtes qui liraient le même état de départ perdraient
chacune la modification de l'autre. **Toute écriture des préférences globales
doit passer par `update_app_settings()`**, jamais par `get_app_settings()` suivi
de `save_app_settings()`.

## Tests

- `tests/test_global_preferences.py` — coercition, bornes, patch partiel, reset,
  et deux PUT concurrents qui doivent tous deux survivre.
- `test_settings_api.mjs` (`node --test`) — file d'attente des écritures :
  une requête en vol à la fois, dans l'ordre des appels, et un échec qui ne
  bloque pas la suite.
- `tests/e2e/global-preferences.spec.mjs` — persistance serveur du thème et de
  l'enregistrement, reprise du `localStorage`, indicateur inline, badges.

Les tests e2e écrivent leur configuration dans le runtime jetable via
`MYGCFLOW_CONFIG_DIR` (posé par `tests/e2e/run_server.py`). Sans cette variable,
`app_config_dir()` retombe sur `%APPDATA%\MyGCFlow` — c'est-à-dire la configuration
réelle de l'utilisateur.
