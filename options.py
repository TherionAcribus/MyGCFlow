"""Vérification des mises à jour : lecture des Releases GitHub du dépôt.

Source unique de vérité : les Releases créées par `.github/workflows/release.yml`
sur un tag `v*`. Il n'y a donc plus de fichier de versions à tenir à jour à la
main — ce que publie la CI est exactement ce que voit l'utilisateur.

Le module est sans état : la périodicité des vérifications et la version que
l'utilisateur a choisi d'ignorer vivent dans les préférences globales, et sont
appliquées par la route `/check_version` (blueprints/core.py).
"""

import html
import json
import logging
import os
import platform
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

import requests
from packaging.version import InvalidVersion, Version

import paths
import release_notes

# Dépôt public de distribution. Le tag `v<version>` de chaque Release porte le
# numéro de version, ses assets l'installeur et l'archive portable.
GITHUB_OWNER = "TherionAcribus"
GITHUB_REPO = "MyGCFlow"
RELEASES_URL = f"https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/releases"
# Page du dépôt : lien « GitHub » du pied de l'onglet Préférences.
REPO_URL = f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}"

# Paramètres HTTP pour la robustesse réseau.
HTTP_TIMEOUT = 5
RELEASES_PER_PAGE = 30
HTTP_HEADERS = {
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": f"MyGCFlow/VersionCheck (+{REPO_URL})",
}

# Délai minimal entre deux vérifications automatiques. Une vérification demandée
# par l'utilisateur (bouton « Vérifier ») l'ignore toujours.
CHECK_INTERVAL = timedelta(hours=24)

# Le lien de téléchargement est le seul élément de la réponse sur lequel
# l'utilisateur va cliquer pour exécuter un binaire : il doit venir de GitHub et
# de nulle part ailleurs, même si la réponse est un jour servie par autre chose
# que l'API officielle.
ALLOWED_DOWNLOAD_HOSTS = frozenset({
    "github.com",
    "www.github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
})

# Asset proposé en priorité : celui qui convient à la plateforme courante —
# installeur `MyGCFlow-Setup-*` sous Windows, archive `*-linux*` ou AppImage
# sous Linux, `*-macos*` ou .dmg sous macOS. À défaut, on renvoie vers la page
# de la Release, où l'utilisateur choisit parmi tous les assets.

# Les notes de Release générées par GitHub tiennent en quelques lignes ; la borne
# évite qu'un corps de Release inhabituel remplisse la modale.
MAX_CHANGELOG_ENTRIES = 40


def _text(value):
    """Texte distant échappé avant insertion dans le HTML de la modale.

    Le client insère ces champs via `innerHTML` : les échapper ici garantit
    qu'un corps de Release ne peut pas injecter de balise, quel que soit le
    chemin qu'emprunte ensuite la donnée.
    """
    return html.escape(str(value if value is not None else ''))


def _safe_url(value):
    """Ne laisse passer qu'une URL HTTPS hébergée par GitHub."""
    url = str(value or '')
    try:
        parsed = urlparse(url)
    except ValueError:
        return ''
    if parsed.scheme != 'https':
        return ''
    hostname = parsed.hostname
    if hostname is None or hostname.lower() not in ALLOWED_DOWNLOAD_HOSTS:
        return ''
    return url


def _version_of(tag_name):
    """Numéro de version porté par un tag `v1.2.0`, ou None s'il est illisible."""
    raw = str(tag_name or '').strip().lstrip('vV')
    try:
        return Version(raw)
    except InvalidVersion:
        return None


def _changelog_lines(body, locale=None):
    """Corps Markdown d'une Release ramené à une liste d'entrées échappées.

    Un corps multilingue (release_notes.py) est d'abord réduit à la section
    de la langue de l'interface : sans cela, la modale empilait les trois
    langues et la borne de MAX_CHANGELOG_ENTRIES coupait l'anglais en route.

    Les notes produites par `gh release create --generate-notes` sont une liste
    à puces précédée d'un titre et suivie d'un lien de comparaison : ni l'un ni
    l'autre n'apportent quelque chose dans la modale.

    Un texte Markdown est replié sur plusieurs lignes, mais une ligne n'est pas
    une entrée : les lignes qui suivent appartiennent à la même puce ou au même
    paragraphe, et sont donc recollées. Une entrée se termine sur une ligne
    vide ou au début de la puce suivante. Sans ce recollage, un paragraphe de
    trois lignes s'affichait en trois puces.
    """
    entries = []
    current = []

    def flush():
        if current:
            entries.append(' '.join(current))
            current.clear()

    for raw_line in release_notes.select_section(body, locale).splitlines():
        line = raw_line.strip()
        if not line or line.startswith('#') or line.startswith('**Full Changelog**'):
            flush()
            continue
        # Soulignement de titre (`-----`, `=====`) : un titre en notation
        # reStructuredText passe sinon pour une puce de deux caractères.
        if not line.strip('-=~^*_'):
            flush()
            continue
        if line[:2] in ('- ', '* ', '+ '):
            flush()
            line = line[2:].strip()
        if line:
            current.append(line)
        if len(entries) >= MAX_CHANGELOG_ENTRIES:
            break
    flush()
    return [_text(entry) for entry in entries[:MAX_CHANGELOG_ENTRIES]]


# Clé de désinstallation produite par Inno Setup (installer/mygcflow.iss).
# Son emplacement d'installation permet de distinguer une copie installée
# d'une archive portable, même si les deux contiennent les mêmes fichiers.
INNO_UNINSTALL_SUBKEY = (
    r"Software\Microsoft\Windows\CurrentVersion\Uninstall"
    r"\{B86CA1D8-794D-4C01-AF22-6586C84257C5}_is1"
)


def _inno_installed_app_paths():
    """Dossiers d'installation enregistrés par Inno Setup."""
    if platform.system() != "Windows":
        return []
    try:
        import winreg
    except ImportError:
        return []
    paths = []
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            key = winreg.OpenKey(root, INNO_UNINSTALL_SUBKEY)
        except OSError:
            continue
        with key:
            for value_name in ("Inno Setup: App Path", "InstallLocation"):
                try:
                    value, _kind = winreg.QueryValueEx(key, value_name)
                except OSError:
                    continue
                if value:
                    text = str(value)
                    if not any(_same_directory(text, path) for path in paths):
                        paths.append(text)
    return paths


def _same_directory(first, second):
    """Compare deux dossiers Windows sans tenir compte de la casse."""
    def normalize(value):
        return os.path.normcase(os.path.realpath(str(value)))
    return normalize(first) == normalize(second)


def _windows_package_kind():
    """'installed', 'portable' ou 'unknown' pour le programme Windows courant.

    L'installeur Inno laisse `unins000.exe` à côté de MyGCFlow.exe, ce que
    l'archive portable n'a pas. Le chemin inscrit dans le registre prime :
    une archive portable lancée sur un poste qui possède aussi une
    installation ne doit pas recevoir l'installeur de cette autre copie.
    """
    if platform.system() != "Windows":
        return None
    if not getattr(sys, "frozen", False):
        # En développement, aucun paquet ne correspond vraiment : conserver le
        # choix historique de l'installeur, sans incidence pour l'utilisateur.
        return "unknown"
    executable_dir = Path(sys.executable).parent
    installed_paths = _inno_installed_app_paths()
    if installed_paths:
        matches = any(_same_directory(path, executable_dir) for path in installed_paths)
        return "installed" if matches else "portable"
    return "installed" if (executable_dir / "unins000.exe").is_file() else "portable"


def _matches_platform_asset(name, windows_package=None):
    """L'asset d'une Release convient-il à la plateforme courante ?"""
    system = platform.system()
    name = name.lower()
    if system == "Windows":
        kind = windows_package or _windows_package_kind()
        if kind == "portable":
            return "-portable" in name and name.endswith(".zip")
        return name.startswith("mygcflow-setup")
    if system == "Darwin":
        return "-macos" in name or name.endswith(".dmg")
    return "-linux" in name or name.endswith(".appimage")


def _download_kind(asset_name):
    """Nature du fichier proposé, pour adapter l'aide de la modale."""
    name = str(asset_name or '').lower()
    if name.startswith("mygcflow-setup"):
        return "windows-installer"
    if "-portable" in name and name.endswith(".zip"):
        return "windows-portable"
    if "-linux" in name or name.endswith(".appimage"):
        return "linux-archive"
    if "-macos" in name or name.endswith(".dmg"):
        return "macos-archive"
    return "release-page" if not name else "asset"


def _sha256_digest(value):
    """Empreinte hexadécimale d'un digest GitHub `sha256:<64 hex>`, ou vide."""
    text = str(value or '').strip().lower()
    if not text.startswith('sha256:'):
        return ''
    digest = text.split(':', 1)[1]
    if len(digest) == 64 and all(char in '0123456789abcdef' for char in digest):
        return digest
    return ''


def _release_entry(release, locale=None, windows_package="unknown"):
    """Release GitHub convertie en entrée exploitable, ou None si inutilisable."""
    if not isinstance(release, dict) or release.get('draft') or release.get('prerelease'):
        return None
    version = _version_of(release.get('tag_name'))
    if version is None:
        logging.debug("Release ignorée : tag illisible (%r).", release.get('tag_name'))
        return None
    if version.is_prerelease:
        return None

    download_url = ''
    asset_name = ''
    asset_sha256 = ''
    assets = release.get('assets')
    if isinstance(assets, list):
        for asset in assets:
            if not isinstance(asset, dict):
                continue
            # Seul l'asset de la plateforme et du mode d'installation courants
            # est proposé au clic.
            name = str(asset.get('name') or '')
            if not _matches_platform_asset(name, windows_package):
                continue
            download_url = _safe_url(asset.get('browser_download_url'))
            if download_url:
                asset_name = name
                asset_sha256 = _sha256_digest(asset.get('digest'))
                break
    release_url = _safe_url(release.get('html_url'))

    # `published_at` est une date ISO-8601 en UTC : la partie date suffit.
    published_at = str(release.get('published_at') or '')
    return {
        'parsed_version': version,
        'version': _text(str(release.get('tag_name') or '').strip().lstrip('vV')),
        'release_date': _text(published_at.split('T')[0]),
        'changelog': _changelog_lines(release.get('body'), locale),
        'download_url': _text(download_url or release_url),
        'download_kind': _download_kind(asset_name),
        'download_file_name': _text(asset_name),
        'download_sha256': _text(asset_sha256),
        'release_url': _text(release_url),
    }


def _empty_payload(current_version, checked, error=False):
    """Réponse sans version à proposer : à jour, report, ou échec."""
    return {
        "error": error,
        "checked": checked,
        "update_available": False,
        "skipped": False,
        "current_version": current_version,
        "latest_version": None,
        "versions": [],
    }


def check_version_error(reason, current_version=None):
    """Réponse d'échec. Le détail reste dans les journaux, pas dans l'interface.

    L'ancienne version renvoyait le texte brut de l'exception (donc l'URL
    interrogée) directement dans la modale : sans intérêt pour l'utilisateur,
    et une fuite d'information gratuite.
    """
    logging.error("Vérification des mises à jour impossible : %s", reason)
    return _empty_payload(current_version, checked=False, error=True)


def throttled_payload(current_version):
    """Réponse renvoyée quand la vérification est reportée : aucune donnée."""
    return _empty_payload(current_version, checked=False)


def remembered_update(current_version, known_version):
    """Entrée minimale de la version mémorisée, si elle reste plus récente."""
    candidate = _version_of(known_version)
    installed = _version_of(current_version)
    if candidate is None or installed is None or candidate <= installed:
        return None
    raw = str(known_version or '').strip().lstrip('vV')
    return {
        'version': _text(raw),
        'date': '',
        'download_url': '',
        'release_url': '',
    }


def with_remembered_update(payload, current_version, known_version, skipped_version=None):
    """Ajoute la version mémorisée à une réponse qui n'en propose pas.

    Sert aux vérifications reportées et aux échecs réseau : le rappel discret
    doit survivre au rechargement même quand GitHub n'a pas été interrogé.
    """
    if payload.get('update_available'):
        return payload
    remembered = remembered_update(current_version, known_version)
    if remembered is None:
        return payload
    merged = dict(payload)
    merged['update_available'] = True
    merged['latest_version'] = remembered
    merged['skipped'] = (skipped_version == remembered['version'])
    return merged


def embedded_release_notes_dir():
    """Dossier des notes embarquées avec la version installée."""
    return paths.resource_dir() / "docs" / "release_notes"


def _embedded_note_version(path):
    """Version portée par `<version>.md` ou `<version>.<langue>.md`."""
    stem = path.stem
    base, separator, suffix = stem.rpartition('.')
    languages = {code for code, _label in release_notes.LANGUAGES}
    if separator and suffix in languages:
        stem = base
    return _version_of(stem)


def _embedded_versions(notes_dir):
    """Versions dont la note française est embarquée, triées croissant."""
    versions = set()
    try:
        files = list(Path(notes_dir).glob('*.md'))
    except OSError:
        return []
    for path in files:
        version = _embedded_note_version(path)
        if version is not None:
            versions.add(version)
    return sorted(versions)


def whats_new_payload(current_version, seen_version=None, locale=None, notes_dir=None):
    """Notes à présenter après installation ou mise à jour.

    À la première exécution (`seen_version` absent), seule la version courante
    est présentée : raconter toute l'histoire du projet n'aide pas une
    nouvelle installation. Après une mise à jour, toutes les notes embarquées
    strictement postérieures à la version déjà vue sont réunies — utile quand
    l'utilisateur saute plusieurs versions.
    """
    empty = {
        "available": False,
        "current_version": current_version,
        "versions": [],
    }
    current = _version_of(current_version)
    if current is None:
        return empty
    seen = _version_of(seen_version)
    if seen is not None and current <= seen:
        return empty

    directory = Path(notes_dir) if notes_dir is not None else embedded_release_notes_dir()
    available = _embedded_versions(directory)
    if seen is None:
        candidates = [current]
    else:
        candidates = [version for version in available if seen < version <= current]

    versions = []
    for version in sorted(candidates, reverse=True):
        if version not in available:
            continue
        try:
            body, _missing_languages = release_notes.build(str(version), directory)
        except (FileNotFoundError, ValueError):
            continue
        changelog = _changelog_lines(body, locale)
        if changelog:
            versions.append({
                'version': _text(str(version)),
                'release_date': '',
                'changelog': changelog,
            })

    if not versions:
        return empty
    return {
        "available": True,
        "current_version": current_version,
        "versions": versions,
    }


def fetch_version_info(current_version, locale=None):
    """État des mises à jour d'après les Releases GitHub (fonction testable).

    `locale` choisit la langue des notes de Release quand elles en ont
    plusieurs (release_notes.select_section).
    """
    try:
        response = requests.get(
            RELEASES_URL,
            headers=HTTP_HEADERS,
            params={"per_page": RELEASES_PER_PAGE},
            timeout=HTTP_TIMEOUT,
        )
        response.raise_for_status()
        releases = response.json()
    except requests.RequestException as error:
        return check_version_error(f"erreur réseau ({error})", current_version)
    except (json.JSONDecodeError, ValueError) as error:
        return check_version_error(f"réponse illisible ({error})", current_version)

    if not isinstance(releases, list):
        return check_version_error("réponse inattendue de l'API GitHub", current_version)

    installed = _version_of(current_version)
    if installed is None:
        # Version locale illisible : mieux vaut ne rien proposer que tout
        # proposer. Le cas signale un empaquetage fautif, d'où le journal.
        return check_version_error(
            f"version installée illisible ({current_version!r})", current_version
        )

    # Une Release malformée ne doit pas faire échouer toute la vérification :
    # chaque entrée est validée pour elle-même et ignorée si elle ne tient pas.
    windows_package = _windows_package_kind() if platform.system() == "Windows" else None
    newer = [
        entry for entry in (
            _release_entry(release, locale, windows_package) for release in releases
        )
        if entry is not None and entry['parsed_version'] > installed
    ]
    if not newer:
        return _empty_payload(current_version, checked=True)

    newer.sort(key=lambda entry: entry['parsed_version'], reverse=True)
    versions = [
        {key: value for key, value in entry.items() if key != 'parsed_version'}
        for entry in newer
    ]
    latest = versions[0]

    return {
        "error": False,
        "checked": True,
        "update_available": True,
        "skipped": False,
        "current_version": current_version,
        "latest_version": {
            "version": latest['version'],
            "date": latest['release_date'],
            "download_url": latest['download_url'],
            "download_kind": latest['download_kind'],
            "download_file_name": latest['download_file_name'],
            "download_sha256": latest['download_sha256'],
            "release_url": latest['release_url'],
        },
        "versions": versions,
    }


def should_check(last_check, force=False, now=None):
    """Faut-il interroger GitHub, ou la dernière vérification est-elle récente ?

    `last_check` est l'horodatage ISO-8601 de la dernière vérification aboutie.
    Une valeur absente, illisible ou postérieure à maintenant (horloge reculée)
    relance la vérification : le repli sûr est de vérifier, pas de se taire.
    """
    if force or not last_check:
        return True
    try:
        last = datetime.fromisoformat(str(last_check))
    except (TypeError, ValueError):
        return True
    if last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    reference = now or datetime.now(timezone.utc)
    if last > reference:
        return True
    return reference - last >= CHECK_INTERVAL


def now_iso():
    """Horodatage à enregistrer dans les préférences après une vérification."""
    return datetime.now(timezone.utc).isoformat(timespec='seconds')
