# Distribution Windows

MyGCFlow est livré sous forme d'un installeur Windows (`MyGCFlow-Setup-<version>.exe`)
et d'une version portable (dossier zippé). Les deux contiennent Python, les
dépendances, ffmpeg et les ressources : l'utilisateur n'installe rien d'autre.

L'assistant d'installation est proposé en français, anglais et allemand. La
langue choisie est écrite dans la valeur `InstallLanguage` de
`HKCU\Software\MyGCFlow` ; `launcher.py` la consomme au premier démarrage et
la supprime. Elle ne règle l'interface que si aucun `settings.json` n'existe
encore : une mise à jour, ou une réinstallation qui conserve les préférences,
ne change jamais la langue déjà choisie par l'utilisateur.

## Ce que fait l'application installée

`MyGCFlow.exe` (point d'entrée : `launcher.py`) :

- démarre le serveur **waitress** sur `127.0.0.1` uniquement, port **51730**
  (fixe : le `localStorage` du navigateur est rangé par port ; les ports
  51731–51739 ne servent que si 51730 est occupé par un autre programme) ;
- ouvre MyGCFlow dans le navigateur par défaut ;
- affiche une icône dans la zone de notification : *Ouvrir MyGCFlow*, *Dossier des
  vidéos*, *Journaux*, *Quitter* ;
- instance unique : relancer MyGCFlow rouvre simplement un onglet.

### Fermer l'application

Il n'y a ni fenêtre ni console : l'arrêt passe par l'un des deux chemins.

1. **Bouton *Quitter*** à droite du bandeau supérieur, visible depuis tous les
   onglets, doublé par *Quitter MyGCFlow* en bas de l'onglet *Préférences*
   (`POST /api/quit`). C'est le chemin principal, parce qu'il est sous les yeux
   de l'utilisateur.
2. **Menu de l'icône** dans la zone de notification.

Le bouton existe parce que l'icône ne suffit pas : Windows 11 range les
nouvelles icônes dans le débordement masqué (le chevron), et une application ne
peut pas se rendre visible elle-même — Microsoft a retiré cette possibilité.
Un utilisateur qui ne pense pas à déplier ce menu n'avait auparavant aucun moyen
de fermer MyGCFlow autrement que par le Gestionnaire des tâches. Le bouton
couvre aussi le cas où l'icône n'a pas pu être créée du tout.

Quitter pendant un import ou un encodage demande confirmation (dans le
navigateur pour le bouton, par boîte de dialogue native pour l'icône), puis
arrête ffmpeg.

Options utiles au dépannage : `MyGCFlow.exe --no-browser`, `--no-tray`,
`--port N`. Sous `--no-tray`, seul le bouton de l'interface ferme l'application
(l'exécutable est construit sans console : pas de Ctrl+C).

`python app.py` reste le serveur de **développement** (Werkzeug, débogueur).

## Où sont les fichiers

Tous les chemins sont centralisés dans `paths.py`.

| Contenu | Application installée | Développement |
| --- | --- | --- |
| Programme et ressources (templates, static, translations) | `%LOCALAPPDATA%\Programs\MyGCFlow` (lecture seule) | dossier du projet |
| Base SQLite, caches GeoJSON, arbre pays/régions | `%LOCALAPPDATA%\MyGCFlow\instance` | `instance/` |
| Bases du mode Évolution (`evolution.db`, voir `docs/mode-evolution.md`) et leur cache de données compressées (`evolution_payloads/`, se reconstruit s'il est effacé) | `%LOCALAPPDATA%\MyGCFlow\instance` | `instance/` |
| Captures en cours (`captured/`), pistes audio (`audio/`) | `%LOCALAPPDATA%\MyGCFlow\` | dossier du projet |
| Vidéos produites | `Vidéos\MyGCFlow` (dossier Vidéos de Windows) | `video/` |
| Journaux | `%LOCALAPPDATA%\MyGCFlow\logs\mygcflow.log` | `logs/` |
| Préférences et profils | `%APPDATA%\MyGCFlow` | `%APPDATA%\MyGCFlow` |

`MYGCFLOW_DATA_DIR` redirige toutes les données (base, caches, médias, journaux)
et `MYGCFLOW_CONFIG_DIR` les préférences : c'est ce qu'utilisent les tests.

La désinstallation supprime le programme mais **conserve** les données et les
vidéos ; une mise à jour les reprend telles quelles.

### Reprise des dossiers de l'ancien nom (GCMap)

L'application s'est appelée GCMap jusqu'à la version 1.0.0. Au premier
démarrage sous le nouveau nom, `%APPDATA%\GCMap` et `%LOCALAPPDATA%\GCMap`
sont renommés vers `MyGCFlow` s'ils existent et que le dossier du nouveau nom
n'existe pas encore (`settings_manager.adopt_legacy_dir()` et
`paths._adopt_legacy_data_dir()`). Un échec n'est pas bloquant : l'application
repart alors sur une configuration vierge, l'ancien dossier restant intact.

Ne sont **pas** repris : les vidéos déjà produites, qui restent dans
`Vidéos\GCMap` (déplacer des fichiers de l'utilisateur serait plus surprenant
qu'utile). Les variables `GCMAP_DATA_DIR`, `GCMAP_RUNTIME_DIR` et
`GCMAP_CONFIG_DIR` restent acceptées comme anciens noms.

## Construire

Prérequis : Python 3.12 (ou `uv`), et [Inno Setup 6](https://jrsoftware.org/isinfo.php)
pour l'installeur (`winget install JRSoftware.InnoSetup`).

```powershell
powershell -ExecutionPolicy Bypass -File installer\build.ps1
```

Le script crée l'environnement `.venv-build` (dépendances de
`requirements-build.txt` uniquement : rien de l'environnement de
développement n'est embarqué), lance PyInstaller (`installer/mygcflow.spec`),
copie les licences des paquets Python, puis compile `installer/mygcflow.iss`.

Résultats :

- `dist\MyGCFlow\MyGCFlow.exe` : version portable, à lancer directement ;
- `dist\MyGCFlow-Setup-<version>.exe` : installeur (~50 Mo).

`-SkipInstaller` s'arrête après l'exécutable.

Tester la version construite sans toucher à ses propres données :

```powershell
$env:MYGCFLOW_DATA_DIR = "$env:TEMP\mygcflow-test"; $env:MYGCFLOW_CONFIG_DIR = "$env:TEMP\mygcflow-test-config"
dist\MyGCFlow\MyGCFlow.exe
```

## Publier une version

1. Mettre à jour `__version__` dans `version.py` (source unique : application,
   propriétés de l'exécutable, installeur).
2. Committer, puis `git tag v<version>` et `git push origin v<version>`.
3. Le workflow `.github/workflows/release.yml` lance les tests unitaires,
   puis deux jobs parallèles : `build-windows` (installeur + version
   portable) et `build-linux` (exécutable PyInstaller vérifié au démarrage,
   archivé en `MyGCFlow-<version>-linux-x86_64.tar.gz` avec `install.sh` et
   `MyGCFlow.desktop`). Le job `publish` crée ensuite la Release GitHub avec
   les trois fichiers. `options.py` choisit l'asset à proposer selon l'OS —
   le repère `-linux` dans le nom est ce qui désigne l'archive Linux. Sous
   Windows, il distingue aussi la copie courante : installée par Inno Setup
   (chemin enregistré dans la clé de désinstallation, ou `unins000.exe` à
   côté de l'exécutable) → installeur ; archive portable → zip `-portable`.
   Si ce zip venait à manquer, la copie portable retombe sur la page de la
   Release plutôt que sur l'installeur. Les Releases marquées *pre-release*
   sont ignorées par l'application, comme par le site qui lit
   `/releases/latest` : une RC n'est jamais poussée à tous les utilisateurs.
   Le workflow marque automatiquement une version PEP 440 de prépublication
   (`1.0b1`, `1.0rc1`…) ; même si ce marquage venait à manquer,
   l'application ignore aussi ces numéros de préversion.
   Sous Linux, la mise à jour reste manuelle : la modale renvoie vers
   l'archive et rappelle de fermer l'application, décompresser l'archive puis
   relancer `install.sh`, qui remplace `~/.local/opt/MyGCFlow` sans toucher
   aux données ni aux réglages XDG.
   La Release créée est **la** source de la vérification des mises à jour
   (`options.py` lit `api.github.com/repos/<owner>/<repo>/releases`) : rien
   d'autre à publier, et rien qui puisse diverger de ce qu'a construit la CI.
   Les notes de Release deviennent la liste des nouveautés affichée dans
   l'application. Écrire les trois fichiers `docs/release_notes/<version>.md`,
   `<version>.en.md` et `<version>.de.md` **avant** de poser le tag : même
   contenu, mêmes règles d'écriture. Le workflow les assemble
   (`python release_notes.py <version> --out corps.md --require-all`) et le
   job `publish` échoue avant toute publication si l'un des trois manque —
   pas de repli sur les titres de commits, lisibles pour un développeur mais
   pas pour un utilisateur, et pas de Release partiellement traduite.

### Notes en trois langues

Sur GitHub, chaque langue est une section repliée `<details>` (ordre fixe :
français, anglais, allemand — `LANGUAGES` de `release_notes.py`), précédée
d'un repère invisible `<!-- lang:xx -->` sur la même ligne. L'application
(≥ 0.0.11) ne garde que la section de la langue de l'interface
(`select_section`, repli anglais puis français) avant d'en extraire les puces :
la borne de 40 entrées s'applique donc à une seule langue. Un corps sans
repère est lu entier, comme avant.

Les applications ≤ 0.0.10 ignorent ce format : elles lisent le corps depuis
le début, d'où le français en tête, et affichent une ligne de balisage par
langue (`<!-- lang:fr --><details>…`, `</details>`) avant que la borne ne
coupe. Coût ponctuel, qui disparaît une fois les utilisateurs passés en
0.0.11.

### Empreintes SHA-256

GitHub calcule désormais une empreinte SHA-256 pour chaque asset de Release et
la renvoie dans le champ `digest` de l'API (`sha256:<64 hex>`). L'application
la transmet avec le fichier adapté à la plateforme (`download_file_name` et
`download_sha256`) ; la modale de mise à jour la présente dans un encart replié
« Vérifier le téléchargement », avec un rappel de `Get-FileHash` et
`sha256sum`. Le site de téléchargement affiche de même les empreintes des trois
assets lorsque l'API les fournit.

C'est un contrôle d'intégrité pour utilisateur motivé, pas une preuve d'éditeur
ni une réputation SmartScreen : l'empreinte et le fichier étant publiés au même
endroit, elle ne protège pas contre un compromis du dépôt. La vérification reste
manuelle ; l'application ne recalcule pas le hash du fichier téléchargé par le
navigateur.

### Nouveautés après installation

`installer/mygcflow.spec` embarque aussi `docs/release_notes/` dans
l'exécutable. Au premier lancement d'une version, `/api/whats_new` compare
`APP_VERSION` au repère interne `release_notes_seen_version` et présente les
notes embarquées : la version courante seule à la première installation, ou
toutes les versions traversées après une mise à jour en plusieurs bonds. Le
repère n'est écrit qu'à la fermeture de la modale (`/api/whats_new/ack`) —
une application tuée pendant l'affichage reproposera donc les notes. Cette
présentation est locale : elle ne dépend ni de GitHub ni de l'option de
vérification automatique des mises à jour.

Pour retoucher une Release déjà publiée (traduction ajoutée après coup) :
`python release_notes.py <version> --out corps.md` puis
`gh release edit v<version> --notes-file corps.md`. Ne pas modifier le corps
à la main sur GitHub sans garder le repère `<!-- lang:xx -->` de chaque
section : sans lui, l'application affiche tout.

### Comment écrire ces notes

La modale de mise à jour n'affiche pas du Markdown : elle en extrait une liste
de puces. D'où trois règles, tant que des versions ≤ 0.0.1 sont installées
quelque part :

- **une puce par ligne, sans repli.** La 0.0.1 traite chaque ligne du corps
  comme une puce : un paragraphe replié sur trois lignes y apparaît en trois
  fragments. Les versions suivantes recollent les lignes, mais écrire des
  lignes longues donne le même rendu partout ;
- **les intertitres en `##`.** Les deux versions ignorent les lignes commençant
  par `#` : GitHub affiche les sections, la modale n'affiche que les puces. Un
  `**Titre**` s'afficherait au contraire avec ses astérisques ;
- **pas de balisage dans le texte** (accents graves, italiques) : il ressort
  littéralement dans la modale.

Pour prévisualiser ce que verra l'utilisateur :
`python -c "import html, pathlib, options; [print('•', html.unescape(e)) for e in options._changelog_lines(pathlib.Path('docs/release_notes/0.0.2.md').read_text(encoding='utf-8'))]"`
(pour une langue précise, passer le corps assemblé et la langue :
`options._changelog_lines(release_notes.build('0.0.10')[0], 'de')`).

> **Le dépôt doit être public.** L'API Releases d'un dépôt privé répond 404 aux
> utilisateurs, et ses assets ne sont pas téléchargeables : ni la vérification
> ni le lien de téléchargement ne fonctionneraient.

Le workflow peut aussi être lancé à la main (onglet *Actions*) : il construit
sans publier, les fichiers sont dans les artefacts du run.

## Faire évoluer la base

`db.create_all()` ne modifie jamais une table existante. Toute évolution du
modèle (`models.py`) s'accompagne d'une migration dans `migrations.py` :

```python
def _v2_ajout_colonne_note(db):
    with db.engine.begin() as conn:
        conn.exec_driver_sql("ALTER TABLE geocache ADD COLUMN note TEXT")

MIGRATIONS = [
    (1, _v1_colonnes_et_index),
    (2, _v2_ajout_colonne_note),
]
```

La version du schéma est stockée dans la base (`PRAGMA user_version`). Au
démarrage, les migrations manquantes sont appliquées dans l'ordre, après une
copie de sauvegarde `geocaching.db.v<ancienne version>.bak`. Ne jamais modifier
une migration déjà publiée — pas même ses dépendances : une migration doit
rester rejouable à l'identique (la v1 déléguait aux helpers
`ensure_geocache_*` de bdd.py et a été rendue autonome quand ils ont été
retirés, à comportement strictement inchangé).

Toute migration doit être **idempotente** et tenir en **une seule
transaction** (`with db.engine.begin()` unique) — les 47 actuelles le sont.
Le corps est alors atomique, mais le numéro de version est écrit dans une
transaction séparée (écrire `PRAGMA user_version` dans la transaction du
corps exigerait de modifier les migrations publiées) : un arrêt entre les
deux laisse le corps appliqué et la version en retard, et la migration est
rejouée au redémarrage. L'idempotence est l'invariant qui rend ce rejeu
correct — `test_interrupted_migration_replays_cleanly` le vérifie de bout
en bout en repliant toutes les migrations sur une base à jour.

Un `DEFAULT` SQL dans une migration doit se retrouver en `server_default`
du modèle : sinon une base neuve (`create_all`) diverge d'une base migrée
de l'époque — les valeurs ne seraient remplies par la base que chez une
partie des utilisateurs. Le test
`test_fresh_schema_defaults_match_migration_era` vérifie l'inventaire exact
des `DEFAULT` du schéma neuf. Le schéma n'est jamais retouché ailleurs
qu'au démarrage : l'import GPX ne rappelle ni `create_all` ni de helpers de
colonnes/index (machinerie d'avant le versionnement, retirée — elle
recréerait les index morts `ix_geocache_type_date` et
`ix_geocache_published_date` supprimés par la migration v47).

La sauvegarde n'est faite que si la base contient des données utilisateur —
toutes les tables sont inspectées, pas seulement `geocache` : « Vider la
base » ne vide que les géocaches, et parcours, Labs, logs ou visites GPS
(non réimportables) suffisent à la justifier. Seuls le cache d'itinéraires
et les métadonnées internes (`db_meta`), rédérivables, ne comptent pas.
Ces copies ne s'accumulent pas indéfiniment : seules les
`BACKUP_KEEP_COUNT` (3) plus récentes sont conservées — la purge tourne à
chaque démarrage, même sans migration en attente, et ne touche qu'aux
fichiers exactement nommés `geocaching.db.v<N>.bak`. La copie passe par
l'API backup de SQLite et non par une copie de fichier : en journal WAL,
les pages validées peuvent n'exister que dans le `-wal`, qu'une copie du
fichier principal laisserait de côté.

Réglages de connexion de la base principale (extensions.py) : chaque
connexion du pool pose `PRAGMA foreign_keys = ON` (par connexion, impossible
dans une transaction — posé à sa création) : les ForeignKey des modèles ne
sont plus décoratives, une cascade manuelle incomplète échoue au lieu de
laisser des orphelins — les suppressions de parcours, Labs et logs sont
déjà ordonnées filles avant mère. Le journal est WAL, posé une fois au
démarrage (persistant dans le fichier) : les lectures restent possibles
pendant la transaction d'écriture d'un import. Toute suppression de lignes
parentes dans du code nouveau doit respecter le même ordre, et une fixture
de test qui insère une ligne fille sans parent est désormais refusée.

Le retour à une version antérieure n'est pas un fonctionnement pris en charge :
si `user_version` dépasse le dernier schéma connu de l'exécutable, le démarrage
est refusé **avant** `db.create_all()` — celui-ci pourrait sinon recréer des
tables abandonnées par le schéma plus récent. Le lanceur affiche alors un
message traduit indiquant que la base n'a pas été modifiée, la version à
réinstaller et le dossier des données. Pour revenir malgré tout à une version
antérieure, fermer MyGCFlow puis remplacer `instance/geocaching.db` par la
sauvegarde `.vN.bak` la plus récente dont `N` est accepté par la version
réinstallée ; cette restauration perd les données écrites depuis, et doit
rester un geste manuel et assumé. La base est en journal WAL : si un arrêt
brutal a laissé `geocaching.db-wal` ou `geocaching.db-shm` à côté, les
supprimer en même temps — ces reliquats appartiennent à l'ancien fichier et
leur rejeu sur le fichier restauré le corromprait. À la fermeture propre de
l'application, ils n'existent normalement plus.

Une base corrompue est détectée au démarrage : l'initialisation qui échoue
est arbitrée par `PRAGMA quick_check` (`diagnose_database` dans
migrations.py) — trop coûteux pour chaque démarrage (~0,4 s pour 30 Mo),
il ne s'exécute que sur un démarrage déjà échoué, à coût nul sur le chemin
sain. Si la corruption est confirmée, `DatabaseCorruptedError` remonte au
lanceur, qui affiche un message traduit avec la marche à suivre et la
sauvegarde `.vN.bak` la plus récente à restaurer — même esprit que le
refus de schéma futur. Un fichier `geocaching.db` de zéro octet est
détecté avant même l'ouverture quand des sauvegardes existent : SQLite
l'ouvrirait sinon comme une base neuve et repartirait à zéro en silence.
Sans cette détection, l'échec se lisait en traceback brute (« file is not
a database ») sans mention des sauvegardes. Les corruptions limitées à des
pages jamais lues au démarrage restent hors de portée — elles ne gênent le
démarrage qu'autant qu'elles ne se manifestent pas, et le scan systématique
coûterait plus cher que tous les démarrages sains cumulés.

## Sécurité du serveur local

`security.py` refuse :

- les requêtes dont l'en-tête `Host` n'est pas `127.0.0.1` / `localhost`
  (protection contre le *DNS rebinding*) ;
- les requêtes modifiantes (POST…) venant d'une autre origine : n'importe
  quelle page web ouverte dans le navigateur pourrait sinon appeler
  `/clear_database`.

Aucune en-tête CORS n'est émise : le front est servi par le même serveur.

## Licences

MyGCFlow est sous **licence MIT** (`LICENSE` à la racine). Le fichier est copié
à côté de l'exécutable (`LICENSE.txt`, par `installer/build.ps1`) et embarqué
dans `_internal\` pour la route `/license`, vers laquelle pointe le pied de
l'onglet Préférences (avec `/license/third-party` pour les composants tiers).

Le ffmpeg embarqué (build gyan.dev, via imageio-ffmpeg) est sous **GPL v3**.
Sa licence et les liens vers ses sources sont livrés dans
`_internal\licenses\` avec l'inventaire des autres composants
(`installer/licenses/THIRD_PARTY_NOTICES.txt`, complété à la construction par
`installer/collect_licenses.py`).

## Icône

Les icônes viennent du kit d'identité « Carte vivante », tenu dans le dépôt du
site (`../Site_MyGCFlow/MyGCFlow-identite/`, voir son `LIRE-MOI.md`). Ce kit est
la source : les fichiers de l'app en sont des copies, à remplacer depuis le kit
plutôt qu'à retoucher ici.

| Fichier de l'app | Rôle | Copie de (dans le kit) |
| --- | --- | --- |
| `installer/mygcflow.ico` | exécutable (`mygcflow.spec`) et installeur (`SetupIconFile`) | `windows/mygcflow.ico` |
| `static/img/mygcflow-icon.png` | zone de notification (`launcher.py`), README | `png/mygcflow-icone-512.png` |
| `static/branding/favicon.ico`, `favicon.svg` | onglet du navigateur (`templates/_branding_head.html`) | `web/` |
| `static/branding/mygcflow-logo-horizontal-*.svg` | logo dans l'interface (clair / sombre) | `svg/` |
| `static/branding/mygcflow-symbole.svg` | symbole seul | `svg/` |
| `static/fonts/montserrat-600-800.woff2` | titres (sous-ensemble latin de Montserrat, OFL) | site, `assets/fonts/` |

Après un changement d'ICO, reconstruire l'exécutable et l'installeur. Windows et
le navigateur peuvent garder l'ancienne icône en cache quelque temps.

## Reste à faire

- **Signature de code** : sans certificat, Windows SmartScreen affiche
  « Windows a protégé votre ordinateur » au premier lancement de l'installeur
  (*Informations complémentaires* → *Exécuter quand même*). Options :
  Azure Trusted Signing, ou un certificat OV/EV.
- **Dépôt public** : la vérification des mises à jour interroge les Releases
  GitHub, invisibles tant que le dépôt est privé (voir *Publier une version*).
