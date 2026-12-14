# -*- mode: python ; coding: utf-8 -*-
"""Construction de l'exécutable MyGCFlow (PyInstaller, mode dossier).

    .venv-build\\Scripts\\pyinstaller installer\\mygcflow.spec --noconfirm   (Windows)
    pyinstaller installer/mygcflow.spec --noconfirm                          (Linux)

Résultat : dist/MyGCFlow/MyGCFlow(.exe) + dist/MyGCFlow/_internal/ (bibliothèques
et ressources). Mode dossier plutôt que fichier unique : démarrage immédiat (pas
de décompression à chaque lancement) et bien moins de faux positifs antivirus.
"""

import importlib.util
import os
import re
import sys
from pathlib import Path

IS_WINDOWS = sys.platform == "win32"

if IS_WINDOWS:
    # Métadonnées de version de l'exécutable : module propre à Windows, absent
    # du PyInstaller des autres plateformes.
    from PyInstaller.utils.win32.versioninfo import (
        FixedFileInfo, StringFileInfo, StringStruct, StringTable, VarFileInfo,
        VarStruct, VSVersionInfo,
    )

ROOT = Path(SPECPATH).parent

VERSION = re.search(r'__version__\s*=\s*"([^"]+)"', (ROOT / "version.py").read_text(encoding="utf-8")).group(1)
_numbers = [int(part) for part in re.findall(r"\d+", VERSION)[:4]]
VERSION_TUPLE = tuple(_numbers + [0] * (4 - len(_numbers)))

# Fichiers générés en développement dans static/ : ce sont des données de
# l'utilisateur (désormais rangées dans paths.data_dir()), pas des ressources.
EXCLUDED_RESOURCES = {
    Path("static/geojson_data.json"),
    Path("static/json/country_state.json"),
    # Scripts de démonstration : outils de développement (fonctions à appeler
    # depuis la console), chargés seulement quand <body data-dev="1">.
    Path("static/js/demo_flash.js"),
    Path("static/js/demo_toasts.js"),
}


def resource_tree(folder, suffixes=None):
    """Liste (source, destination) des fichiers d'un dossier de ressources."""
    entries = []
    for dirpath, _dirnames, filenames in os.walk(ROOT / folder):
        for name in filenames:
            source = Path(dirpath) / name
            relative = source.relative_to(ROOT)
            if relative in EXCLUDED_RESOURCES or "__pycache__" in relative.parts:
                continue
            if suffixes and source.suffix not in suffixes:
                continue
            entries.append((str(source), str(relative.parent)))
    return entries


datas = (
    resource_tree("templates")
    + resource_tree("static")
    # Thèmes d'exemple installés au premier lancement (settings_manager).
    + resource_tree("example_profiles", suffixes={".json"})
    # Seuls les catalogues compilés sont lus à l'exécution.
    + resource_tree("translations", suffixes={".mo"})
    # Notes de version embarquées : la modale « Nouveautés » reste lisible
    # hors connexion et correspond exactement à la version installée.
    + resource_tree("docs/release_notes", suffixes={".md"})
    # Géométries de rattachement des zones (zones.py) ; l'affichage est dans
    # static/geo. Les recettes et le cache de geo/ ne servent qu'à les produire.
    + resource_tree("geo/match", suffixes={".gz"})
    + [(str(ROOT / "installer" / "licenses"), "licenses")]
    # Licence de MyGCFlow, servie par la route /license.
    + [(str(ROOT / "LICENSE"), ".")]
)

if IS_WINDOWS:
    version_info = VSVersionInfo(
        ffi=FixedFileInfo(filevers=VERSION_TUPLE, prodvers=VERSION_TUPLE),
        kids=[
            StringFileInfo([StringTable("040C04B0", [
                StringStruct("CompanyName", "MyGCFlow"),
                StringStruct("FileDescription", "MyGCFlow"),
                StringStruct("FileVersion", VERSION),
                StringStruct("InternalName", "MyGCFlow"),
                StringStruct("LegalCopyright", "© 2024-2026 TherionAcribus — MIT License"),
                StringStruct("OriginalFilename", "MyGCFlow.exe"),
                StringStruct("ProductName", "MyGCFlow"),
                StringStruct("ProductVersion", VERSION),
            ])]),
            VarFileInfo([VarStruct("Translation", [0x040C, 1200])]),
        ],
    )

# pillow-heif (décodage des HEIC de l'onglet Images) : ses bibliothèques
# natives (libheif, libde265, libx265…) sont posées par delvewheel à la
# racine de site-packages, le paquet les retrouve par os.add_dll_directory
# sur son dossier parent. Dans l'exécutable ce parent est _internal/ : les
# DLL y sont donc copiées. Sur Linux (roues manylinux), elles vivent dans
# pillow_heif.libs/, à côté du paquet et non dedans : collect_dynamic_libs ne
# les voit pas. PyInstaller les embarque déjà par l'analyse des dépendances
# du module natif (fichiers dans _internal/pillow_heif.libs/, liens
# symboliques à la racine de _internal/) ; les déclarer ici sert la
# vérification ci-dessous et ne crée aucune copie supplémentaire (constaté
# dans l'archive du 2026-11-07).
import sysconfig
from PyInstaller.utils.hooks import collect_dynamic_libs

# Échec franc plutôt que paquet incomplet : les notes de version promettent
# les photos iPhone, et sans ces bibliothèques l'application livrée les
# refuserait sans que la construction ne dise rien. Deux cas : pillow-heif
# absent de l'environnement de construction (constaté le 2026-10-24 sur un
# .venv-build périmé, que build.ps1 resynchronise), ou présent mais ses DLL
# introuvables (emplacement changé par une future version du paquet).
binaries = []
if importlib.util.find_spec("pillow_heif") is None:
    raise SystemExit(
        "pillow-heif introuvable dans l'environnement de construction : "
        "l'exécutable refuserait les photos HEIC. Resynchroniser les "
        "dépendances (installer/build.ps1 le fait) puis relancer.")
binaries += collect_dynamic_libs("pillow_heif")
if IS_WINDOWS:
    _purelib = Path(sysconfig.get_paths()["purelib"])
    for pattern in ("libheif-*.dll", "libde265-*.dll", "libx265-*.dll",
                    "libgcc_s_seh-*.dll", "libstdc++-*.dll", "libwinpthread-*.dll"):
        binaries += [(str(dll), ".") for dll in _purelib.glob(pattern)]
else:
    _libs = Path(sysconfig.get_paths()["purelib"]) / "pillow_heif.libs"
    binaries += [(str(lib), ".") for lib in _libs.glob("*.so*")]
if not any("libheif" in Path(src).name for src, _ in binaries):
    raise SystemExit(
        "libheif introuvable parmi les bibliothèques de pillow-heif : "
        "l'exécutable refuserait les photos HEIC. Vérifier où la version "
        "installée range ses bibliothèques natives.")

a = Analysis(
    [str(ROOT / "launcher.py")],
    pathex=[str(ROOT)],
    binaries=binaries,
    datas=datas,
    # pystray choisit son moteur à l'exécution (import dynamique) : embarquer
    # les backends de la plateforme de construction. Ceux qui manqueraient dans
    # l'environnement figé sont simplement ignorés par pystray.
    hiddenimports=(
        ["pystray._win32"] if IS_WINDOWS
        else ["pystray._appindicator", "pystray._xorg", "pystray._gtk"]
    ),
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    # Paquets parfois présents dans l'environnement mais inutiles à MyGCFlow.
    excludes=["tkinter", "numpy", "moviepy", "matplotlib", "IPython", "pytest"],
    noarchive=False,
)

# Babel embarque les données de ~1 000 locales (30 Mo) ; on ne garde que les
# langues traduites, lues dans translations/ : une locale absente fait échouer
# toute page dans cette langue (UnknownLocaleError, constaté pour « de » à la
# préparation de la 0.0.9).
KEPT_LOCALES = ("root",) + tuple(
    path.name for path in (ROOT / "translations").iterdir() if path.is_dir()
)


def _keep(entry):
    parts = Path(entry[0]).parts
    if len(parts) == 3 and parts[:2] == ("babel", "locale-data"):
        locale = Path(parts[2]).stem
        return locale.split("_")[0] in KEPT_LOCALES
    return True


a.datas = [entry for entry in a.datas if _keep(entry)]

pyz = PYZ(a.pure)

# Icône .ico et métadonnées de version : propres à Windows, PyInstaller les
# refuse sur les autres plateformes.
exe_platform = (
    {"icon": str(ROOT / "installer" / "mygcflow.ico"), "version": version_info}
    if IS_WINDOWS else {}
)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="MyGCFlow",
    console=False,
    # UPX déclenche des faux positifs antivirus pour un gain de taille modeste.
    upx=False,
    **exe_platform,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    upx=False,
    name="MyGCFlow",
)
