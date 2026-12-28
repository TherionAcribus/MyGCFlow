"""Point d'entrée de l'application installée (MyGCFlow.exe).

    python launcher.py [--no-browser] [--no-tray] [--port N]

- démarre le serveur (waitress) sur 127.0.0.1 uniquement ;
- ouvre MyGCFlow dans le navigateur par défaut ;
- place une icône dans la zone de notification (Ouvrir, dossiers, Quitter) ;
  Windows 11 la range par défaut dans le débordement masqué, et une
  application ne peut pas se rendre visible elle-même : l'arrêt passe donc
  aussi par le bouton « Quitter » de l'interface (POST /api/quit), qui reste
  disponible même si l'icône n'a pas pu être créée ;
- instance unique : relancer MyGCFlow rouvre simplement l'onglet.

`python app.py` reste le serveur de développement (rechargement, débogueur).
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import socket
import subprocess
import sys
import threading
import urllib.request
import webbrowser
from logging.handlers import RotatingFileHandler

import migrations
import paths
from version import __version__

HOST = "127.0.0.1"
# Port fixe plutôt qu'aléatoire : le navigateur range le localStorage (thème,
# réglages d'interface…) par origine, donc par port. Un port qui changerait à
# chaque lancement ferait perdre ces préférences. Les ports suivants ne servent
# que si celui-ci est déjà pris par un autre programme.
PREFERRED_PORT = 51730
PORT_ATTEMPTS = 10
# Vidéos MediaRecorder brutes : plusieurs Go possibles (défaut waitress : 1 Go).
MAX_REQUEST_BODY = 16 * 1024 ** 3

logger = logging.getLogger("mygcflow.launcher")

_LABELS = {
    "fr": {
        "open": "Ouvrir MyGCFlow",
        "videos": "Dossier des vidéos",
        "logs": "Journaux",
        "quit": "Quitter",
        "busy_title": "MyGCFlow",
        "busy": "Un import ou un traitement vidéo est en cours.\n"
                "Il sera interrompu si vous quittez maintenant.\n\nQuitter quand même ?",
        "no_port": "Impossible de démarrer MyGCFlow : aucun port libre entre {first} et {last}.",
        "crash": "MyGCFlow n'a pas pu démarrer :\n{error}\n\nDétails dans le journal :\n{log}",
        "newer_schema": "Vos données ont été migrées par une version plus récente de MyGCFlow "
                        "(schéma v{current}). Cette version n'est compatible qu'avec le schéma "
                        "v{supported} ou antérieur.\n\nPour protéger vos données, MyGCFlow ne "
                        "démarrera pas. La base n'a pas été modifiée. Réinstallez la version la "
                        "plus récente. Si vous devez utiliser cette version plus ancienne, restaurez d'abord "
                        "la sauvegarde de la base créée avant la migration.\n\n"
                        "Dossier des données :\n{data}\n\nDétails dans le journal :\n{log}",
        "corrupted_backup": "Votre base de données est endommagée : MyGCFlow ne peut pas démarrer. "
                            "Le fichier n'a pas été modifié.\n\n"
                            "Une sauvegarde automatique existe :\n{backup}\n\n"
                            "Pour la restaurer :\n"
                            "1. Ouvrez le dossier des données :\n{data}\n"
                            "2. Supprimez le fichier geocaching.db endommagé, ainsi que les éventuels "
                            "fichiers geocaching.db-wal et geocaching.db-shm.\n"
                            "3. Copiez la sauvegarde et renommez la copie « geocaching.db ».\n"
                            "4. Relancez MyGCFlow.\n\n"
                            "Les données écrites depuis cette sauvegarde seront perdues.\n\n"
                            "Détail technique : {detail}\nDétails dans le journal :\n{log}",
        "corrupted_no_backup": "Votre base de données est endommagée : MyGCFlow ne peut pas démarrer. "
                               "Le fichier n'a pas été modifié.\n\n"
                               "Aucune sauvegarde automatique n'a été trouvée dans le dossier des données :\n"
                               "{data}\n\nAvant toute autre manipulation, faites une copie de tout ce "
                               "dossier : une récupération partielle du fichier endommagé est parfois "
                               "possible.\n\nDétail technique : {detail}\nDétails dans le journal :\n{log}",
    },
    "en": {
        "open": "Open MyGCFlow",
        "videos": "Videos folder",
        "logs": "Logs",
        "quit": "Quit",
        "busy_title": "MyGCFlow",
        "busy": "An import or a video processing task is running.\n"
                "It will be interrupted if you quit now.\n\nQuit anyway?",
        "no_port": "MyGCFlow cannot start: no free port between {first} and {last}.",
        "crash": "MyGCFlow could not start:\n{error}\n\nDetails in the log file:\n{log}",
        "newer_schema": "Your data was migrated by a newer version of MyGCFlow (schema v{current}). "
                        "This version is only compatible with schema v{supported} or older.\n\n"
                        "To protect your data, MyGCFlow will not start. The database was not modified. "
                        "Reinstall the latest version. If you must use this older version, restore "
                        "the database backup created before the migration first.\n\n"
                        "Data folder:\n{data}\n\nDetails in the log file:\n{log}",
        "corrupted_backup": "Your database is damaged: MyGCFlow cannot start. "
                            "The file was not modified.\n\n"
                            "An automatic backup exists:\n{backup}\n\n"
                            "To restore it:\n"
                            "1. Open the data folder:\n{data}\n"
                            "2. Delete the damaged geocaching.db file, along with any "
                            "geocaching.db-wal and geocaching.db-shm files.\n"
                            "3. Copy the backup and rename the copy 'geocaching.db'.\n"
                            "4. Start MyGCFlow again.\n\n"
                            "Data written since this backup will be lost.\n\n"
                            "Technical detail: {detail}\nDetails in the log file:\n{log}",
        "corrupted_no_backup": "Your database is damaged: MyGCFlow cannot start. "
                               "The file was not modified.\n\n"
                               "No automatic backup was found in the data folder:\n"
                               "{data}\n\nBefore any further handling, make a copy of this whole "
                               "folder: partial recovery of the damaged file is sometimes "
                               "possible.\n\nTechnical detail: {detail}\nDetails in the log file:\n{log}",
    },
    "de": {
        "open": "MyGCFlow öffnen",
        "videos": "Video-Ordner",
        "logs": "Protokolle",
        "quit": "Beenden",
        "busy_title": "MyGCFlow",
        "busy": "Ein Import oder eine Videoverarbeitung läuft gerade.\n"
                "Sie wird abgebrochen, wenn Sie jetzt beenden.\n\nTrotzdem beenden?",
        "no_port": "MyGCFlow kann nicht starten: kein freier Port zwischen {first} und {last}.",
        "crash": "MyGCFlow konnte nicht gestartet werden:\n{error}\n\nDetails im Protokoll:\n{log}",
        "newer_schema": "Ihre Daten wurden von einer neueren Version von MyGCFlow migriert "
                        "(Schema v{current}). Diese Version ist nur mit Schema v{supported} oder "
                        "älter kompatibel.\n\nUm Ihre Daten zu schützen, wird MyGCFlow nicht "
                        "gestartet. Die Datenbank wurde nicht verändert. Installieren Sie die "
                        "neueste Version erneut. Wenn Sie dennoch diese ältere Version verwenden "
                        "müssen, stellen Sie zuerst die vor der Migration erstellte Sicherung der Datenbank "
                        "wieder her.\n\nDatenordner:\n{data}\n\nDetails im Protokoll:\n{log}",
        "corrupted_backup": "Ihre Datenbank ist beschädigt: MyGCFlow kann nicht starten. "
                            "Die Datei wurde nicht verändert.\n\n"
                            "Eine automatische Sicherung ist vorhanden:\n{backup}\n\n"
                            "So stellen Sie sie wieder her:\n"
                            "1. Öffnen Sie den Datenordner:\n{data}\n"
                            "2. Löschen Sie die beschädigte Datei geocaching.db sowie die eventuellen "
                            "Dateien geocaching.db-wal und geocaching.db-shm.\n"
                            "3. Kopieren Sie die Sicherung und benennen Sie die Kopie in "
                            "'geocaching.db' um.\n"
                            "4. Starten Sie MyGCFlow erneut.\n\n"
                            "Daten, die seit dieser Sicherung geschrieben wurden, gehen verloren.\n\n"
                            "Technisches Detail: {detail}\nDetails im Protokoll:\n{log}",
        "corrupted_no_backup": "Ihre Datenbank ist beschädigt: MyGCFlow kann nicht starten. "
                               "Die Datei wurde nicht verändert.\n\n"
                               "Im Datenordner wurde keine automatische Sicherung gefunden:\n"
                               "{data}\n\nErstellen Sie vor jeder weiteren Änderung eine Kopie des "
                               "gesamten Ordners: eine teilweise Wiederherstellung der beschädigten "
                               "Datei ist manchmal möglich.\n\nTechnisches Detail: {detail}\n"
                               "Details im Protokoll:\n{log}",
    },
}


# --------------------------------------------------------------------------
# Journalisation
# --------------------------------------------------------------------------

class _LogWriter:
    """Remplace stdout/stderr absents (exécutable sans console) par le journal.

    Sans console, sys.stdout vaut None : les print() du code serveur seraient
    perdus, et une écriture directe sur sys.stderr lèverait une exception.
    """

    def __init__(self, log, level):
        self._log = log
        self._level = level

    def write(self, message):
        for line in str(message).rstrip().splitlines():
            if line.strip():
                self._log.log(self._level, line)
        return len(message)

    def flush(self):
        pass

    def isatty(self):
        return False


def log_file_path():
    return paths.logs_dir() / "mygcflow.log"


def setup_logging():
    paths.ensure_dir(paths.logs_dir())
    handler = RotatingFileHandler(log_file_path(), maxBytes=2 * 1024 ** 2, backupCount=3, encoding="utf-8")
    handlers = [handler]
    if sys.stderr is not None:
        handlers.append(logging.StreamHandler())
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
        handlers=handlers,
        force=True,
    )
    if sys.stdout is None:
        sys.stdout = _LogWriter(logging.getLogger("stdout"), logging.INFO)
    if sys.stderr is None:
        sys.stderr = _LogWriter(logging.getLogger("stderr"), logging.WARNING)


# --------------------------------------------------------------------------
# Instance unique et choix du port
# --------------------------------------------------------------------------

def _url(port):
    return f"http://{HOST}:{port}/"


def is_mygcflow(port, timeout=1.0):
    """Vrai si une instance de MyGCFlow répond sur ce port."""
    try:
        with urllib.request.urlopen(_url(port) + "api/ping", timeout=timeout) as response:
            return json.load(response).get("app") == "MyGCFlow"
    except Exception:
        return False


def is_port_free(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind((HOST, port))
            return True
        except OSError:
            return False


def find_port(preferred=PREFERRED_PORT, attempts=PORT_ATTEMPTS):
    """(port, déjà_lancé). Cherche d'abord une instance existante sur toute la
    plage — un port libéré entre-temps ne doit pas faire démarrer un doublon —
    puis le premier port libre. (None, False) si rien n'est disponible."""
    candidates = range(preferred, preferred + attempts)
    # On ne sonde que les ports occupés : sous Windows, une connexion vers un
    # port fermé de 127.0.0.1 n'est pas refusée immédiatement (~1 s chacune).
    free = [port for port in candidates if is_port_free(port)]
    for port in candidates:
        if port not in free and is_mygcflow(port):
            return port, True
    return (free[0], False) if free else (None, False)


# --------------------------------------------------------------------------
# Interface système
# --------------------------------------------------------------------------

def _language():
    try:
        from settings_manager import get_settings_manager
        lang = (get_settings_manager().get_app_settings().language or "fr")[:2]
    except Exception:
        lang = "fr"
    return lang if lang in _LABELS else "fr"


_INSTALL_LANGUAGE_REGISTRY_KEY = r"Software\MyGCFlow"
_INSTALL_LANGUAGE_REGISTRY_VALUE = "InstallLanguage"


def _consume_install_language():
    """Lit puis retire la langue posée par l'installeur Windows."""
    if os.name != "nt":
        return None
    try:
        import winreg
    except ImportError:
        return None

    try:
        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER, _INSTALL_LANGUAGE_REGISTRY_KEY,
            0, winreg.KEY_READ | winreg.KEY_SET_VALUE,
        ) as key:
            try:
                value, _kind = winreg.QueryValueEx(key, _INSTALL_LANGUAGE_REGISTRY_VALUE)
            except FileNotFoundError:
                return None
            try:
                winreg.DeleteValue(key, _INSTALL_LANGUAGE_REGISTRY_VALUE)
            except FileNotFoundError:
                pass
            except OSError:
                logger.warning("Langue d'installation non effaçable", exc_info=True)
    except FileNotFoundError:
        return None
    except OSError:
        logger.warning("Lecture de la langue d'installation impossible", exc_info=True)
        return None

    if not isinstance(value, str):
        return None
    language = value.strip().lower().replace("_", "-").split("-", 1)[0]
    return language if language in _LABELS else None


def _apply_install_language():
    """Règle l'interface sur la langue choisie à la toute première installation.

    L'installeur sert aussi aux mises à jour : le choix n'est donc appliqué
    que si aucun settings.json n'existe encore, et la valeur de registre est
    consommée dans tous les cas pour ne pas revenir plus tard.
    """
    language = _consume_install_language()
    if not language:
        return
    try:
        import settings_manager

        if settings_manager.SETTINGS_PATH.exists():
            logger.info(
                "Langue d'installation %s ignorée : préférences existantes",
                language,
            )
            return
        manager = settings_manager.get_settings_manager()

        def choose_language(settings):
            settings.language = language
            return settings

        manager.update_app_settings(choose_language)
        logger.info("Langue d'installation appliquée : %s", language)
    except Exception:
        logger.exception("Impossible d'appliquer la langue d'installation")


def _gui_dialog(arguments):
    """Lance un outil de dialogue externe (zenity, kdialog).

    True si l'utilisateur a confirmé (code retour 0), False s'il a refusé
    (zenity/kdialog renvoient 1 sur Annuler/Non), None si l'outil n'a pas pu
    tourner du tout — présent dans le PATH mais sans affichage joignable, par
    exemple : l'appelant essaie alors l'outil suivant.
    """
    try:
        return subprocess.run(
            arguments, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        ).returncode == 0
    except Exception:
        logger.debug("Boîte de dialogue : %s inutilisable", arguments[0], exc_info=True)
        return None


def _message_box(text, title="MyGCFlow", question=False):
    """Boîte de dialogue native. Renvoie True pour « Oui » / OK.

    Hors Windows : zenity (GTK) puis kdialog (Qt). Si aucun des deux n'est
    disponible — session serveur, bureau minimal — on renvoie True quand
    même : le seul appelant qui teste le résultat est la confirmation
    « quitter malgré les tâches en cours » de l'icône, et l'utilisateur a
    déjà choisi Quitter.
    """
    if os.name == "nt":
        import ctypes
        MB_YESNO, MB_ICONWARNING, MB_ICONERROR, MB_TOPMOST = 0x4, 0x30, 0x10, 0x40000
        flags = (MB_YESNO | MB_ICONWARNING if question else MB_ICONERROR) | MB_TOPMOST
        IDYES, IDOK = 6, 1
        return ctypes.windll.user32.MessageBoxW(None, text, title, flags) in (IDYES, IDOK)
    if shutil.which("zenity"):
        result = _gui_dialog([
            "zenity", "--question" if question else "--error",
            f"--title={title}", f"--text={text}",
        ])
        if result is not None:
            return result
    if shutil.which("kdialog"):
        result = _gui_dialog([
            "kdialog", f"--title={title}",
            f"--yesno={text}" if question else f"--error={text}",
        ])
        if result is not None:
            return result
    logger.warning("Aucune boîte de dialogue disponible (zenity/kdialog absents) : %s", text)
    print(text, file=sys.stderr)
    return True


def _display_available():
    """Faux sur une session Linux sans bureau (SSH, service) — pas de tray."""
    if os.name == "nt" or sys.platform == "darwin":
        return True
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def _open_folder(path):
    paths.ensure_dir(path)
    try:
        if os.name == "nt":
            os.startfile(path)  # type: ignore[attr-defined]
        else:
            subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(path)])
    except Exception:
        logger.exception("Ouverture du dossier impossible : %s", path)


def open_browser(port):
    webbrowser.open(_url(port), new=2)


# --------------------------------------------------------------------------
# Serveur
# --------------------------------------------------------------------------

def create_server(port):
    from waitress import create_server as waitress_server

    from app import app

    return waitress_server(
        app, host=HOST, port=port, threads=8,
        max_request_body_size=MAX_REQUEST_BODY,
        ident="MyGCFlow",
    )


# Icône de la zone de notification, une fois créée. Un arrêt demandé depuis
# l'interface doit la retirer lui aussi, sinon Windows en laisse le fantôme
# jusqu'au prochain survol de la souris.
_tray_icon = None

# `server.close()` débloque le `server.run()` du fil principal, qui enchaîne
# alors sur son propre `_shutdown` : sans ce verrou, la séquence d'arrêt se
# déroulait deux fois de front (ffmpeg tué deux fois, deux `logging.shutdown()`
# concurrents, course sur `os._exit`).
_shutdown_lock = threading.Lock()
_shutting_down = False


def _shutdown(server):
    """Arrête tout, y compris un encodage en cours, puis termine le processus.

    os._exit plutôt qu'un retour normal : les tâches de fond (import GPX,
    encodage) tournent dans un pool de threads que l'interpréteur attendrait
    à la sortie.

    Appelable depuis n'importe quel fil : le premier arrivé fait le travail,
    les suivants repartent aussitôt.
    """
    global _shutting_down
    with _shutdown_lock:
        if _shutting_down:
            return
        _shutting_down = True

    logger.info("Arrêt de MyGCFlow")
    try:
        from capture import kill_running_ffmpeg
        kill_running_ffmpeg()
    except Exception:
        logger.exception("Arrêt des processus ffmpeg")
    if _tray_icon is not None:
        try:
            _tray_icon.stop()
        except Exception:
            logger.exception("Retrait de l'icône de notification")
    try:
        server.close()
    except Exception:
        pass
    logging.shutdown()
    os._exit(0)


def _register_quit_hook(server):
    """Permet à l'interface web d'arrêter l'application (POST /api/quit).

    L'arrêt est différé de quelques centaines de millisecondes : `_shutdown`
    termine le processus sur-le-champ, et la réponse HTTP doit d'abord partir,
    sinon le navigateur n'affiche qu'une erreur réseau au lieu de la
    confirmation.
    """
    from app import app

    def request_shutdown():
        threading.Timer(0.5, _shutdown, args=(server,)).start()

    app.config['QUIT_HOOK'] = request_shutdown


def run_tray(server, port, labels):
    global _tray_icon

    # Sous Wayland, le backend Xorg de pystray n'affiche souvent rien ;
    # AppIndicator est le chemin fiable, à condition que les bindings GObject
    # (paquet python3-gi) soient installés. setdefault : l'utilisateur peut
    # forcer un autre backend via la variable d'environnement.
    import importlib.util
    if (os.environ.get("XDG_SESSION_TYPE") == "wayland"
            and importlib.util.find_spec("gi") is not None):
        os.environ.setdefault("PYSTRAY_BACKEND", "appindicator")

    import pystray
    from PIL import Image

    from task_manager import task_manager

    def on_quit(icon, _item):
        if task_manager.active_tasks() and not _message_box(labels["busy"], labels["busy_title"], question=True):
            return
        icon.stop()
        _shutdown(server)

    image = Image.open(paths.resource_dir() / "static" / "img" / "mygcflow-icon.png")
    menu = pystray.Menu(
        pystray.MenuItem(labels["open"], lambda: open_browser(port), default=True),
        pystray.MenuItem(labels["videos"], lambda: _open_folder(paths.video_dir())),
        pystray.MenuItem(labels["logs"], lambda: _open_folder(paths.logs_dir())),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem(labels["quit"], on_quit),
    )
    _tray_icon = pystray.Icon("MyGCFlow", image, f"MyGCFlow {__version__}", menu)
    _tray_icon.run()


def main(argv=None):
    parser = argparse.ArgumentParser(description="MyGCFlow")
    parser.add_argument("--no-browser", action="store_true", help="ne pas ouvrir le navigateur")
    parser.add_argument("--no-tray", action="store_true", help="pas d'icône de notification (Ctrl+C pour quitter)")
    parser.add_argument("--port", type=int, default=PREFERRED_PORT, help="port préféré")
    args = parser.parse_args(argv)

    setup_logging()
    logger.info("MyGCFlow %s — données : %s", __version__, paths.data_dir())
    _apply_install_language()
    labels = _LABELS[_language()]

    try:
        port, running = find_port(args.port)
        if running:
            logger.info("MyGCFlow tourne déjà sur le port %s : ouverture de l'onglet", port)
            if not args.no_browser:
                open_browser(port)
            return 0
        if port is None:
            _message_box(labels["no_port"].format(first=args.port, last=args.port + PORT_ATTEMPTS - 1))
            return 1

        server = create_server(port)
        _register_quit_hook(server)
    except migrations.NewerSchemaError as exc:
        # Message dédié : l'utilisateur doit comprendre que ce n'est pas un
        # plantage ordinaire et que la base n'a pas été touchée.
        _message_box(labels["newer_schema"].format(
            current=exc.database_version,
            supported=exc.supported_version,
            log=log_file_path(),
            data=paths.instance_dir(),
        ))
        return 1
    except migrations.DatabaseCorruptedError as exc:
        # Même esprit que le schéma futur : message dédié, avec la marche à
        # suivre de restauration quand une sauvegarde automatique existe.
        key = "corrupted_backup" if exc.backup is not None else "corrupted_no_backup"
        _message_box(labels[key].format(
            backup=exc.backup if exc.backup is not None else "",
            data=paths.instance_dir(),
            detail=exc.detail,
            log=log_file_path(),
        ))
        return 1
    except Exception as exc:
        logger.exception("Échec du démarrage")
        _message_box(labels["crash"].format(error=exc, log=log_file_path()))
        return 1

    logger.info("Serveur prêt : %s", _url(port))
    if not args.no_browser:
        open_browser(port)

    if args.no_tray or not _display_available():
        if not args.no_tray:
            logger.info("Aucun affichage : démarrage sans icône de notification (Ctrl+C pour quitter)")
        try:
            server.run()
        except KeyboardInterrupt:
            pass
        _shutdown(server)

    threading.Thread(target=server.run, name="waitress", daemon=True).start()
    try:
        run_tray(server, port, labels)
    except Exception as exc:
        # Pas de zone de notification disponible (session sans bureau…) : le
        # serveur continue, l'arrêt passe par le bouton « Quitter » de
        # l'interface (POST /api/quit).
        if os.name == "nt" or sys.platform == "darwin":
            # L'exécutable est construit sans console : ni Ctrl+C ni fenêtre
            # ici, et le journal doit garder la trace complète.
            logger.exception("Icône de notification indisponible — arrêt depuis l'interface uniquement")
        else:
            logger.warning(
                "Icône de notification indisponible (%s) — quitter via le "
                "bouton « Quitter » de l'interface. Pour l'icône, installer "
                "python3-gi + gir1.2-ayatanaappindicator3-0.1 (Debian/Ubuntu) "
                "ou libayatana-appindicator (Arch/Fedora).", exc)
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            pass
    _shutdown(server)
    return 0


if __name__ == "__main__":
    sys.exit(main())
