<div align="center">
  <img src="static/img/mygcflow-icon.png" alt="MyGCFlow" width="96">
  <h1>MyGCFlow</h1>
  <p>Transformez vos trouvailles de géocaching en carte animée — et enregistrez-la en vidéo.</p>
  <p><a href="README.md">🇬🇧 English version</a></p>
</div>

---

MyGCFlow est une **application de bureau pour Windows et Linux** : elle lance
un serveur Flask local et s'ouvre dans votre navigateur par défaut. Votre
fichier GPX, votre base et vos vidéos sont conservés sur votre machine.
Les cartes, le relief, le calcul d'itinéraires et les collectes facultatives
utilisent des services en ligne.

Chargez la Pocket Query « My Finds » exportée depuis geocaching.com, composez le
style de carte qui vous plaît, puis rejouez vos caches jour après jour et
exportez le résultat en vidéo (avec une musique si vous le souhaitez).

## Fonctionnalités

- **Import GPX** — fichier `.gpx` ou `.zip` téléchargé depuis geocaching.com,
  importé en tâche de fond avec barre de progression.
- **Étapes Adventure Lab** — vos Lab Caches rejoignent la carte comme des
  trouvailles : import de l'historique en un clic via un favori navigateur
  ou par fichiers (JSON / GPX Lab2Gpx), positions manquantes récupérées
  automatiquement.
- **Filtres** — recherche par code ou nom, type, taille, difficulté, terrain,
  périodes, pays, régions et départements ; sélections à garder, pastilles
  des filtres actifs et préréglages nommés, mémorisés par page.
- **Fonds de carte** — OpenStreetMap, Toner (clair/sombre), Watercolor, les
  cartes topo Relief et Randonnée, une carte vectorielle dont vous réglez
  contour, remplissage, fond et épaisseur des traits, ou le Plan IGN pour la
  France ; l'estompage et les courbes de niveau IGN se superposent à tous les
  fonds.
- **Style des points** — mode vectoriel (forme, taille, couleur du centre et de
  la bordure) ou jeux d'icônes (Geocaching, Smiley) ; les couleurs peuvent
  suivre celles des types de cache.
- **Effet « flash »** — animation jouée à l'apparition de chaque cache, dont un
  mode impulsion (halo + onde expansive, avec décalage géographique).
- **Traits de déplacement** — trait optionnel qui suit le géocacheur d'une étape
  à l'autre et arrive sur les nouvelles caches au moment où elles apparaissent
  (rayon de regroupement, courbes, arcs pour les grands sauts, couleur,
  épaisseur, motif, lueur, tête, traînée qui s'efface).
- **Panneaux de statistiques** — matrice D/T, grille Jasmer, calendrier 366,
  histogrammes (types, tailles, difficulté, terrain, années, pays, régions, en
  course de barres si on le souhaite), anneaux ou camemberts, courbe de
  progression et chiffres clés (record, plus longue série…), posés sur la carte
  — en coin ou glissés à la souris — qui se remplissent au fil de l'animation
  et apparaissent dans la vidéo.
- **Panneaux d'images** — épinglez votre avatar, le logo de votre association
  ou toute image sur la carte : forme, cadrage, bordure, ombre, rotation,
  apparition planifiée (à une date ou à la Ne trouvaille) en fondu,
  glissement ou zoom.
- **Overlay** — titre et cartouche d'informations (nombre de caches, date en
  cours), stylés via les onglets texte / boîte / ombre / position ou en CSS.
- **Animation** — dates de début et de fin, durée par jour ou durée totale
  visée, pause finale, apparition animée des points, et suivi de caméra qui
  accompagne les caches du jour ou la tête du trajet.
- **Barre de chronologie** — parcourez l'animation sous la carte : clic,
  glisser, molette ou clavier amènent la carte et les panneaux au jour voulu,
  avec détail au survol ; les poignées redéfinissent les dates de début et de
  fin.
- **Audio** — ajout d'une musique, réglage du volume, ou calage de la durée de
  l'animation sur celle du morceau.
- **Enregistrement vidéo** — deux pipelines : **MediaRecorder** (rapide, `.webm`
  directement dans le navigateur) ou **images + ffmpeg** (plus lent, sans perte,
  assemblage côté serveur), avec FPS, débit, résolution de sortie,
  ralentissement et échelle de qualité. Vous choisissez le nom du fichier et le
  dossier de destination ; les dernières vidéos restent listées dans
  l'application.
- **Thèmes** — toute la configuration de style enregistrée sous un nom, avec
  duplication / renommage / réinitialisation / import-export JSON, et des
  thèmes d'exemple fournis.
- **Mode Évolution** — au lieu de vos trouvailles, animez toutes les caches
  d'une zone à partir d'exports CSV : chacune apparaît à sa date de placement et
  disparaît à son archivage.
- **Vos logs : DNF et caches posées** — un favori du navigateur (ou un fichier)
  importe vos logs Geocaching ; vos DNF et vos caches posées peuvent alors
  rejoindre la carte, le trajet, les panneaux de statistiques et la vidéo.
- **Page Mes poses** — pour les poseurs : vos caches apparaissent à leur
  publication, puis vivent au fil des trouvailles, favoris et DNF des autres
  joueurs, de la maintenance et de l'archivage, avec les pseudos des visiteurs
  qui passent (en initiales ou masqués si vous le souhaitez).
- **Page Parcours** — une journée ou des vacances rejouées cache par cache :
  ordre de passage et heures reconstruits depuis vos logs (et ajustables),
  le géocacheur qui avance d'étape en étape avec l'heure et les kilomètres,
  nuits et cartons de journée, caméra qui suit ; vos photos, traces GPS,
  tracés de randonnée préparés et itinéraires réels enrichissent le trajet,
  retouchable à la main (points de passage, tracé dessiné), et une fiche
  peut présenter chaque cache.
- **Survol 3D des parcours** — bascule 2D/3D, relief, fonds aériens ou
  topographiques, cinq styles de survol, caméra réglable en pause et vidéo
  image par image avec photos, fiches et musique.
- **Zones colorées** — pays, régions ou départements (découpage fin pour la
  France, l'Allemagne, le Royaume-Uni, l'Irlande et les États-Unis), ou une
  grille partout, se colorent au fil de vos trouvailles, sur la carte et dans
  la vidéo.
- **Page Statistiques** — des tableaux de bord de graphiques sur toutes vos
  données : comparaison de périodes, grilles de défis (D/T, 366 jours,
  Jasmer), séries et records, objectifs, cartes par zones, export PNG/SVG,
  mode présentation et vidéo du tableau.
- **Interface trilingue** — français, anglais et allemand, changement à chaud.
- **Ressources locales** — les bibliothèques tierces sont hébergées localement,
  sans CDN. Les fonds raster et le relief ont besoin du réseau pour les
  tuiles non déjà en cache ; les itinéraires déjà calculés sont réutilisables.

## Installation (utilisateurs)

Récupérez la dernière version sur la
[page des Releases](https://github.com/TherionAcribus/MyGCFlow/releases) :

- `MyGCFlow-Setup-<version>.exe` — installeur ;
- l'archive portable — à décompresser, puis lancer `MyGCFlow.exe` ;
- `MyGCFlow-<version>-linux-x86_64.tar.gz` — version Linux, voir
  [Linux](#linux) plus bas.

Les deux versions Windows embarquent Python, les dépendances et ffmpeg : il
n'y a rien d'autre à installer.

Au lancement, MyGCFlow démarre un serveur sur `127.0.0.1:51730`, ouvre votre
navigateur et affiche une icône dans la zone de notification (*Ouvrir
MyGCFlow*, *Dossier des vidéos*, *Journaux*, *Quitter*). Il n'y a ni fenêtre ni
console : pour fermer l'application, passez par cette icône ou par le bouton
**Quitter** du bandeau de l'interface. Relancer MyGCFlow rouvre simplement un
onglet.

Options de dépannage : `MyGCFlow.exe --no-browser`, `--no-tray` (arrêt par
Ctrl+C), `--port N`.

## Linux

Récupérez `MyGCFlow-<version>-linux-x86_64.tar.gz` sur la page des Releases,
puis :

```bash
tar xf MyGCFlow-*-linux-x86_64.tar.gz
cd MyGCFlow
./install.sh
```

`install.sh` copie l'application dans `~/.local/opt/MyGCFlow`, crée un lien
`mygcflow` dans `~/.local/bin` et installe l'entrée `.desktop`, si bien que
MyGCFlow apparaît dans le menu des applications. Depuis les sources,
`python launcher.py` est le même point d'entrée.

Pour mettre à jour une installation existante, fermez MyGCFlow puis recommencez
ces trois étapes avec la nouvelle archive : `install.sh` remplace le programme
dans `~/.local/opt/MyGCFlow` sans toucher aux données ni aux réglages.

Les options de dépannage sont les mêmes — `mygcflow --no-browser`, `--no-tray`
(arrêt par Ctrl+C), `--port N`. Tout ce qui dépasse Python lui-même est
optionnel : en cas d'absence, l'application se contente de fonctionnalités
réduites.

- **Icône de notification** — nécessite les bindings GObject et une
  bibliothèque AppIndicator : `python3-gi` +
  `gir1.2-ayatanaappindicator3-0.1` sous Debian/Ubuntu,
  `libayatana-appindicator` sur les autres distributions. Sans eux — ou sans
  affichage du tout — l'application tourne sans icône, comme avec `--no-tray`.
- **Boîtes de dialogue natives** (sélecteur de dossier, confirmations) —
  `zenity` ou `kdialog` ; à défaut, l'application retombe sur la saisie
  manuelle et les journaux.
- **Corbeille** — `gio` ou `kioclient` ; sans eux, les suppressions sont
  définitives.

Les fichiers suivent les dossiers de base XDG : préférences et thèmes sous
`$XDG_CONFIG_HOME/MyGCFlow` (`~/.config/MyGCFlow`), données (base, caches,
captures, journaux) sous `$XDG_DATA_HOME/MyGCFlow`
(`~/.local/share/MyGCFlow`), et vidéos produites dans le dossier « Vidéos »
XDG par défaut. `MYGCFLOW_DATA_DIR` et `MYGCFLOW_CONFIG_DIR` continuent de
tout rediriger.

## Utilisation

1. **Données** — sur geocaching.com, allez dans *Profil › Pocket Query › My
   Finds*, cliquez sur « Add to Queue » et téléchargez le fichier une fois prêt
   (générable une fois tous les 3 jours). Chargez-le dans l'onglet **Données**,
   puis filtrez.
2. **Style** — choisissez un fond de carte, réglez les points, le flash et le
   trajet, ajoutez un titre et un cartouche d'infos, puis sauvegardez le tout
   dans un thème.
3. **Animation & vidéo** — définissez la période et la vitesse, ajoutez
   éventuellement une musique, cliquez sur **Prévisualiser** pour vérifier le
   rendu, puis sur **Exporter** pour la version finale.
4. **Préférences** — langue, vérification des mises à jour, thème par défaut au
   démarrage, cadrage de la carte.

Un mode d'emploi complet est intégré à l'application, à l'adresse `/guide`.

## Où sont vos fichiers

| Contenu | Application installée | Développement |
| --- | --- | --- |
| Programme et ressources | `%LOCALAPPDATA%\Programs\MyGCFlow` (lecture seule) | dossier du projet |
| Base SQLite, caches GeoJSON | `%LOCALAPPDATA%\MyGCFlow\instance` | `instance/` |
| Images de capture, pistes audio | `%LOCALAPPDATA%\MyGCFlow\` | dossier du projet |
| Vidéos produites | `Vidéos\MyGCFlow` par défaut (modifiable dans *Animation & vidéo › Export vidéo*) | `video/` |
| Journaux | `%LOCALAPPDATA%\MyGCFlow\logs\mygcflow.log` | `logs/` |
| Préférences et thèmes | `%APPDATA%\MyGCFlow` | `%APPDATA%\MyGCFlow` |

La désinstallation supprime le programme mais **conserve** les données et les
vidéos. `MYGCFLOW_DATA_DIR` redirige toutes les données et `MYGCFLOW_CONFIG_DIR`
les préférences — c'est ce qu'utilisent les tests.

## Développement

Prérequis : Python 3.12, et Node.js uniquement pour les tests de bout en bout.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe app.py      # serveur de développement (Werkzeug, débogueur)
```

Sous Linux : `python3.12 -m venv .venv`, puis `.venv/bin/python` à la place de
`.\.venv\Scripts\python.exe`.

`python app.py` est le serveur de **développement** ; `launcher.py` est le point
d'entrée de la version empaquetée (waitress + icône de notification).

### Organisation

```
app.py              fabrique de l'application Flask
launcher.py         point d'entrée empaqueté (waitress, zone de notification, instance unique)
paths.py            tous les emplacements de fichiers, ressources vs données utilisateur
config.py           configuration Flask
blueprints/         routes : core, filters, gpx, media, profiles, tasks
bdd.py              lecture du GPX et accès à la base
geojson_cache.py    génération et mise en cache du GeoJSON
capture.py          pipelines vidéo (images + ffmpeg, post-traitement MediaRecorder)
settings_manager.py préférences et profils de style (JSON, sous %APPDATA%)
task_manager.py     pool de tâches de fond (import, GeoJSON)
static/js/          carte OpenLayers, animation, enregistrement, interface
templates/          gabarits Jinja, dont le mode d'emploi intégré
translations/       catalogues gettext (fr, en, de)
installer/          spec PyInstaller, script Inno Setup, build.ps1
docs/               documentation interne
```

Pile technique : Flask + Flask-Babel + SQLAlchemy (SQLite), OpenLayers (points
WebGL), Tabler/Bootstrap, HTMX, ffmpeg via `imageio-ffmpeg`.

### Tests

```powershell
# tests unitaires Python
.\.venv\Scripts\python.exe -m unittest discover -s tests -t .

# pipelines vidéo (produit de vrais fichiers, contrôlés avec ffprobe)
.\.venv\Scripts\python.exe run_video_tests.py            # --quick pour éviter le réencodage
# (sous Linux, lancez les deux avec .venv/bin/python)

# bout en bout dans le navigateur (Playwright)
npm install && npx playwright install chromium
npm run test:e2e
```

### Traductions

Le français est la langue source (`msgid`), l'anglais et l'allemand vivent dans le `msgstr`.

```bash
pybabel extract -F babel.cfg -k _ -k _l -k t -k _tr -o messages.pot .
pybabel update -i messages.pot -d translations
pybabel compile -d translations
python check_missing_translations.py
```

Les règles qui s'appliquent aux chaînes JavaScript sont dans
[docs/translations.md](docs/translations.md).

### Construire la version Windows

Prérequis : Python 3.12 (ou `uv`) et [Inno Setup 6](https://jrsoftware.org/isinfo.php).

```powershell
powershell -ExecutionPolicy Bypass -File installer\build.ps1
```

Produit `dist\MyGCFlow\MyGCFlow.exe` (version portable) et
`dist\MyGCFlow-Setup-<version>.exe`. `-SkipInstaller` s'arrête après
l'exécutable.

Publier une version : mettre à jour `__version__` dans `version.py`, committer,
puis `git tag v1.2.0 && git push origin v1.2.0` — le
[workflow de release](.github/workflows/release.yml) construit et publie la
Release GitHub.

## Documentation

- [docs/filtres.md](docs/filtres.md) — sélection, compteurs, géographie, dates et préréglages des pages carte
- [docs/survol-3d.md](docs/survol-3d.md) — vue 3D intégrée à Parcours, caméra, relief, préparation et export vidéo
- [docs/distribution.md](docs/distribution.md) — empaquetage, emplacements, mises à jour
- [docs/preferences-et-profils.md](docs/preferences-et-profils.md) — réglages globaux vs profils
- [docs/async-tasks.md](docs/async-tasks.md) — API des tâches de fond
- [docs/mode-evolution.md](docs/mode-evolution.md) — mode Évolution (apparition et disparition des caches d'une zone, imports CSV)
- [docs/mode-poses.md](docs/mode-poses.md) — page Mes poses (vie des caches posées, moteur de cycle de vie, pseudos des visiteurs)
- [docs/parcours.md](docs/parcours.md) — page Parcours (reconstruction de l'ordre et des heures, lecture et vidéo, ajustements, photos, traces GPS, tracés prévus, itinéraires et points de passage, fiche des caches, cartons)
- [docs/page-statistiques.md](docs/page-statistiques.md) — page Statistiques (tableaux de bord, galerie de graphiques, filtres et périodes, exports, mode présentation, vidéo du tableau)
- [docs/carte-zones.md](docs/carte-zones.md) — cartes par zones (moteur des zones, couche de la carte, mini-cartes de la page Statistiques)
- [docs/zones-ajouter-un-pays.md](docs/zones-ajouter-un-pays.md) — ajouter les subdivisions d'un pays aux cartes par zones (recettes, données générées)
- [docs/fonds-de-carte.md](docs/fonds-de-carte.md) — fonds de carte (Plan IGN et calques pour la France, fonds topo Stadia, disponibilité)
- [docs/lab-caches.md](docs/lab-caches.md) — étapes Adventure Lab (exports par fichiers, import, sources affichées, cas en attente)
- [docs/logs-geocaching.md](docs/logs-geocaching.md) — logs Geocaching (DNF, actions de poseur, logs reçus sur ses caches) : contrat `mygcflow-logs`, stockage, import
- [docs/traits-de-deplacement.md](docs/traits-de-deplacement.md) — traits de déplacement (calcul du trajet, synchronisation, coût)
- [docs/panneaux-stats.md](docs/panneaux-stats.md) — panneaux de statistiques (comptage incrémental, référence d'échelle, rendu aperçu/vidéo)
- [docs/images.md](docs/images.md) — panneaux d'images (bibliothèque, mise en page, apparition planifiée, rendu aperçu/vidéo)
- [docs/translations.md](docs/translations.md) — règles d'internationalisation
- [docs/notes/README_TESTS_VIDEO.md](docs/notes/README_TESTS_VIDEO.md) — matrice des tests vidéo

## Crédits

MyGCFlow est fortement inspiré de
[Geocaching-Animation](https://github.com/GarenKreiz/Geocaching-Animation) de
**GarenKreiz**, un script Python qui produit des vidéos animant les trouvailles
de géocaching sur une carte — l'idée de rejouer ses trouvailles jour après jour
vient de là.

MyGCFlow n'est pas affilié à Groundspeak / Geocaching.com.

## Contact

Questions, problèmes, suggestions : écrivez-moi via mon
[profil Geocaching](https://www.geocaching.com/p/?guid=b19d6e80-a3cd-49f5-8bad-35351a14681c),
par mail à <at_mop@hotmail.com>, ou ouvrez un
[ticket](https://github.com/TherionAcribus/MyGCFlow/issues).

## Licence

MyGCFlow est distribué sous [licence MIT](LICENSE).

Les dépendances embarquées gardent leur propre licence, listée dans
[installer/licenses/THIRD_PARTY_NOTICES.txt](installer/licenses/THIRD_PARTY_NOTICES.txt)
— notamment le ffmpeg embarqué, sous GPL v3, lancé comme un programme séparé.
