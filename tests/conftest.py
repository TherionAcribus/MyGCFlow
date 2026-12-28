"""Isole configuration et données de toute la suite pytest.

`blueprints.profiles` crée le SettingsManager partagé dès son import, sur le
dossier de configuration résolu à l'import de `settings_manager` : sans la
redirection de la configuration, lancer les tests exécute la migration des
thèmes d'exemple dans le vrai %APPDATA%\\MyGCFlow. Un lot déclaré avant que
ses thèmes ne soient définis y a ainsi été marqué « installé » sans rien
installer.

La redirection des données est tout aussi vitale : `app.py` crée
l'application au niveau module (`app = create_app()`, pour le serveur de
développement, le CLI flask et le lanceur) — un simple `from app import
create_app`, que font la plupart des modules de test, exécute donc
create_all, les migrations et l'entretien sur la vraie base de développement
avant même le premier test. Conséquence mesurée le 2026-12-28 : la purge des
sauvegardes d'avant migration y a effacé une quarantaine de `.vN.bak`
réels à la première suite lancée après son introduction. Sans redirection,
lancer les tests muterait durablement les données du développeur.

Posées ici, avant tout import de test : CONFIG_DIR est figé à l'import.
"""
import atexit
import os
import shutil
import tempfile

_config_dir = tempfile.mkdtemp(prefix="mygcflow-pytest-config-")
os.environ["MYGCFLOW_CONFIG_DIR"] = _config_dir
os.environ.pop("GCMAP_CONFIG_DIR", None)
atexit.register(shutil.rmtree, _config_dir, True)

# Base SQLite, caches GeoJSON, médias : tout part dans un dossier jetable.
# MYGCFLOW_DATA_DIR prime sur les anciennes variables (paths._data_override),
# mais les retirer évite qu'un reste d'environnement ne contredise le récit.
_data_dir = tempfile.mkdtemp(prefix="mygcflow-pytest-data-")
os.environ["MYGCFLOW_DATA_DIR"] = _data_dir
for _legacy in ("GCMAP_DATA_DIR", "MYGCFLOW_RUNTIME_DIR", "GCMAP_RUNTIME_DIR"):
    os.environ.pop(_legacy, None)
atexit.register(shutil.rmtree, _data_dir, True)

# Les suppressions de thèmes passent par la Corbeille (recycle_bin) : sans
# cette désactivation, les tests qui suppriment des thèmes ou des vidéos
# encombreraient la Corbeille réelle de la machine de développement.
os.environ["MYGCFLOW_TRASH_DISABLED"] = "1"
