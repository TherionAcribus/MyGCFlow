"""Visites lues dans le journal d'un GPS Garmin (docs/parcours.md, « Visites
du GPS »).

Un GPS Garmin de géocaching tient le journal des caches loguées sur place
dans `Garmin/geocache_visits.txt` (« field notes ») : une ligne par log,
`code,instant UTC,type,"commentaire"`, en UTF-16 avec BOM, par exemple

    GC12ABC,2025-07-12T08:14Z,Found it,"TFTC"

L'instant est celui où le joueur a validé sur le GPS — sur place : c'est une
heure sûre pour la reconstruction d'un parcours, bien meilleure que l'ordre
de saisie des logs en ligne.

Le fichier est cumulatif (des mois de visites tant qu'on ne le vide pas) :
les visites sont importées une fois dans la table `gps_visit`, partagée par
tous les parcours ; chaque parcours y prend celles de ses dates
(parcours_dataset.py). Une cache visitée mais absente du My Finds (pas
encore loguée en ligne, My Finds pas réimporté) devient une étape « lue sur
le GPS » : son nom, son type et sa position sont relevés à l'import dans
les GPX et GGZ chargés sur le GPS, et gardés dans la table pour que l'étape
reste placée une fois le GPS débranché.

Détection : un GPS branché en stockage de masse a une lettre de lecteur
(Windows) ou un point de montage (Linux, macOS) contenant un dossier
`Garmin`. Seuls les dossiers ainsi détectés sont lus : l'API ne lit jamais
un chemin fourni par la page. `MYGCFLOW_GPS_ROOTS` (chemins séparés par
`os.pathsep`) remplace la détection — tests et GPS montés ailleurs.
"""

from __future__ import annotations

import csv
import io
import os
import re
import string
import sys
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime

from models import GpsVisit

VISITS_FILE = 'geocache_visits.txt'
DEVICE_FILE = 'GarminDevice.xml'
ROOTS_ENV = 'MYGCFLOW_GPS_ROOTS'

# Le journal d'un GPS tient en quelques centaines de Ko même après des
# années ; au-delà, ce n'est pas ce fichier.
MAX_VISITS_BYTES = 8 * 1024 * 1024
# GPX ou entrée de GGZ lus pour situer les caches : une grosse PQ fait
# quelques dizaines de Mo, un GGZ de 200 000 caches quelques centaines.
MAX_LOOKUP_BYTES = 400 * 1024 * 1024

CATEGORY_FIND = 'find'
CATEGORY_DNF = 'dnf'
CATEGORY_OTHER = 'other'

# Types écrits par les GPS Garmin (toujours en anglais, quelle que soit la
# langue de l'appareil). Un événement « Attended » ou une webcam « Webcam
# Photo Taken » comptent comme trouvailles sur geocaching.com.
_FIND_TYPES = {'found it', 'attended', 'webcam photo taken'}
_DNF_TYPES = {"didn't find it", 'didnt find it', 'did not find it', 'not found'}

_CODE_RE = re.compile(r'^[A-Z]{2}[0-9A-Z]{1,8}$')
_GC_CODE_RE = re.compile(r'^GC[0-9A-Z]{1,8}$')
_TIME_RE = re.compile(r'^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?Z?$')


class InvalidVisits(Exception):
    """Fichier refusé ; `reason` : `too_large`, `not_visits`."""

    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


class DeviceNotFound(Exception):
    """Le GPS demandé n'est plus branché (ou n'a jamais été détecté)."""


def category_of(log_type: str) -> str:
    value = (log_type or '').strip().lower().replace('’', "'")
    if value in _FIND_TYPES:
        return CATEGORY_FIND
    if value in _DNF_TYPES:
        return CATEGORY_DNF
    return CATEGORY_OTHER


def is_gc_code(code) -> bool:
    return isinstance(code, str) and bool(_GC_CODE_RE.match(code))


# ---------------------------------------------------------------------------
# Lecture du fichier
# ---------------------------------------------------------------------------

def _decode(data: bytes) -> str:
    """UTF-16 (BOM, ou deviné aux octets nuls d'un texte ASCII), sinon UTF-8,
    sinon Latin-1 : un fichier réécrit par un autre outil reste lisible."""
    if data.startswith((b'\xff\xfe', b'\xfe\xff')):
        return data.decode('utf-16', errors='replace')
    if data.startswith(b'\xef\xbb\xbf'):
        return data[3:].decode('utf-8', errors='replace')
    head = data[:200]
    if len(head) >= 4:
        if head[1::2].count(0) > len(head) // 4:
            return data.decode('utf-16-le', errors='replace')
        if head[0::2].count(0) > len(head) // 4:
            return data.decode('utf-16-be', errors='replace')
    try:
        return data.decode('utf-8')
    except UnicodeDecodeError:
        return data.decode('latin-1')


def _parse_time(value: str):
    match = _TIME_RE.match((value or '').strip())
    if not match:
        return None
    year, month, day, hour, minute, second = match.groups()
    try:
        return datetime(int(year), int(month), int(day), int(hour), int(minute), int(second or 0))
    except ValueError:
        return None


def parse_visits(data: bytes) -> list[dict]:
    """[{code, at (UTC naïf), logType, category, comment}] dans l'ordre du
    fichier, doublons exacts retirés. Lignes illisibles ignorées ; un
    fichier sans aucune ligne lisible mais non vide est refusé
    (`not_visits`)."""
    if len(data) > MAX_VISITS_BYTES:
        raise InvalidVisits('too_large')
    text = _decode(data).replace('\x00', '')
    visits, seen, unreadable = [], set(), 0
    for row in csv.reader(io.StringIO(text, newline='')):
        if not row or not any(cell.strip() for cell in row):
            continue
        code = row[0].strip().upper() if row else ''
        at = _parse_time(row[1]) if len(row) > 1 else None
        log_type = row[2].strip()[:40] if len(row) > 2 else ''
        if not _CODE_RE.match(code) or at is None or not log_type:
            unreadable += 1
            continue
        key = (code, at, log_type)
        if key in seen:
            continue
        seen.add(key)
        comment = ','.join(row[3:]).strip() if len(row) > 3 else ''
        visits.append({'code': code, 'at': at, 'logType': log_type,
                       'category': category_of(log_type), 'comment': comment or None})
    if not visits and unreadable:
        raise InvalidVisits('not_visits')
    return visits


# ---------------------------------------------------------------------------
# Détection du GPS
# ---------------------------------------------------------------------------

def _child(directory: str, name: str):
    """Entrée `name` de `directory` sans tenir compte de la casse (`Garmin`
    ou `GARMIN` selon les modèles ; Linux distingue)."""
    exact = os.path.join(directory, name)
    if os.path.exists(exact):
        return exact
    try:
        for entry in os.listdir(directory):
            if entry.lower() == name.lower():
                return os.path.join(directory, entry)
    except OSError:
        return None
    return None


def _windows_roots() -> list[str]:
    import ctypes
    kernel32 = ctypes.windll.kernel32
    mask = kernel32.GetLogicalDrives()
    roots = []
    for index, letter in enumerate(string.ascii_uppercase):
        if not mask & (1 << index) or letter in 'AB':
            continue
        root = f'{letter}:\\'
        # 2 : amovible (cas des GPS), 3 : fixe (certains modèles se
        # présentent ainsi). Ni lecteur réseau (lent, parfois suspendu), ni
        # CD, ni disque virtuel.
        if kernel32.GetDriveTypeW(ctypes.c_wchar_p(root)) in (2, 3):
            roots.append(root)
    return roots


def _posix_roots() -> list[str]:
    roots = []
    bases = ['/Volumes'] if sys.platform == 'darwin' else ['/media', '/run/media', '/mnt']
    user = os.environ.get('USER') or ''
    for base in bases:
        try:
            entries = sorted(os.listdir(base))
        except OSError:
            continue
        for entry in entries:
            path = os.path.join(base, entry)
            if not os.path.isdir(path):
                continue
            roots.append(path)
            # /media/<utilisateur>/<volume>, /run/media/<utilisateur>/<volume>
            if base != '/Volumes' and (entry == user or base == '/run/media'):
                try:
                    roots.extend(os.path.join(path, sub) for sub in sorted(os.listdir(path)))
                except OSError:
                    pass
    return roots


def _candidate_roots() -> list[str]:
    configured = os.environ.get(ROOTS_ENV)
    if configured is not None:
        return [path for path in configured.split(os.pathsep) if path.strip()]
    try:
        return _windows_roots() if os.name == 'nt' else _posix_roots()
    except Exception:  # noqa: BLE001 — une détection ratée ne casse rien
        return []


class _QuietDriveErrors:
    """Sous Windows, lire un lecteur amovible vide (lecteur de cartes) peut
    ouvrir la boîte « Il n'y a pas de disque dans le lecteur » : la
    détection la coupe le temps des lectures (SetThreadErrorMode)."""

    def __enter__(self):
        self.old = None
        if os.name == 'nt':
            try:
                import ctypes
                old = ctypes.c_uint(0)
                if ctypes.windll.kernel32.SetThreadErrorMode(0x0001, ctypes.byref(old)):
                    self.old = old.value
            except Exception:  # noqa: BLE001
                self.old = None
        return self

    def __exit__(self, *exc):
        if self.old is not None:
            import ctypes
            ctypes.windll.kernel32.SetThreadErrorMode(self.old, None)
        return False


def _device_name(garmin_dir: str):
    """Modèle lu dans `GarminDevice.xml` (« eTrex 30 », « GPSMAP 64s »…)."""
    path = _child(garmin_dir, DEVICE_FILE)
    if not path:
        return None
    try:
        with open(path, 'rb') as handle:
            for _event, element in ET.iterparse(handle, events=('end',)):
                if _local(element.tag) == 'Description' and (element.text or '').strip():
                    return element.text.strip()[:80]
    except (ET.ParseError, OSError):
        return None
    return None


def _garmin_dirs() -> list[tuple[str, str]]:
    """[(racine, dossier Garmin)] des volumes branchés."""
    found = []
    with _QuietDriveErrors():
        for root in _candidate_roots():
            try:
                if not os.path.isdir(root):
                    continue
            except OSError:
                continue
            garmin = _child(root, 'Garmin')
            if garmin and os.path.isdir(garmin):
                found.append((root, garmin))
    return found


def find_devices() -> list[dict]:
    """GPS branchés qui portent un journal des visites : [{id, name, root,
    size, modified}] — `id` est la racine du volume, seule clé acceptée par
    l'import (jamais un chemin libre venu de la page)."""
    devices = []
    with _QuietDriveErrors():
        for root, garmin in _garmin_dirs():
            path = _child(garmin, VISITS_FILE)
            if not path or not os.path.isfile(path):
                continue
            try:
                stat = os.stat(path)
            except OSError:
                continue
            devices.append({
                'id': root,
                'root': root,
                'name': _device_name(garmin) or 'Garmin',
                'size': stat.st_size,
                'modified': datetime.fromtimestamp(stat.st_mtime).isoformat(timespec='seconds'),
            })
    return devices


def read_device(device_id: str) -> tuple[bytes, dict]:
    """Contenu du journal du GPS `device_id` (une racine rendue par
    find_devices), et sa description."""
    for device in find_devices():
        if device['id'] == device_id:
            garmin = _child(device['root'], 'Garmin')
            path = _child(garmin, VISITS_FILE) if garmin else None
            if not path:
                break
            with _QuietDriveErrors(), open(path, 'rb') as handle:
                data = handle.read(MAX_VISITS_BYTES + 1)
            return data, device
    raise DeviceNotFound(device_id)


# ---------------------------------------------------------------------------
# Caches chargées sur le GPS (GPX, GGZ)
# ---------------------------------------------------------------------------

def _local(tag) -> str:
    return tag.rsplit('}', 1)[-1] if isinstance(tag, str) else ''


def _float(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number else None


class _Stopped(Exception):
    """Recherche interrompue à la demande (bouton « Arrêter »)."""


def _scan_gpx(stream, wanted: set, found: dict, should_stop=None) -> None:
    """Relève dans un GPX (PQ, GGZ) les géocaches de `wanted` : nom, type,
    D/T, position. S'arrête dès qu'elles sont toutes trouvées ; lève
    `_Stopped` quand `should_stop()` répond vrai (vérifié tous les 2 000
    waypoints : une grosse PQ en compte des dizaines de milliers)."""
    seen = 0
    try:
        for _event, element in ET.iterparse(stream, events=('end',)):
            if _local(element.tag) != 'wpt':
                continue
            seen += 1
            if should_stop and seen % 2000 == 0 and should_stop():
                raise _Stopped()
            code, cache = None, None
            for child in element:
                name = _local(child.tag)
                if name == 'name':
                    code = (child.text or '').strip().upper()
                elif name == 'cache':
                    cache = child
                elif name == 'extensions' and cache is None:
                    cache = next((c for c in child if _local(c.tag) == 'cache'), None)
            if code in wanted and code not in found:
                lat, lon = _float(element.get('lat')), _float(element.get('lon'))
                info = {'lat': lat, 'lon': lon, 'name': None, 'type': None,
                        'difficulty': None, 'terrain': None}
                for child in (cache if cache is not None else []):
                    name = _local(child.tag)
                    text = (child.text or '').strip()
                    if name == 'name' and text:
                        info['name'] = text[:255]
                    elif name == 'type' and text:
                        info['type'] = text[:50]
                    elif name in ('difficulty', 'terrain'):
                        info[name] = _float(text)
                if info['type'] is None:
                    for child in element:
                        if _local(child.tag) == 'type' and '|' in (child.text or ''):
                            info['type'] = child.text.split('|', 1)[1].strip()[:50] or None
                if info['name'] is None:
                    desc = next((c.text for c in element if _local(c.tag) in ('urlname', 'desc')), None)
                    if desc:
                        info['name'] = desc.split(' by ')[0].strip()[:255] or None
                if lat is not None and lon is not None and -90 <= lat <= 90 and -180 <= lon <= 180:
                    found[code] = info
                if len(found) >= len(wanted):
                    return
            element.clear()
    except (ET.ParseError, OSError, ValueError, zipfile.BadZipFile):
        return


def _lookup_files() -> list[tuple[str, str, int]]:
    """[(chemin, nom, taille)] des GPX et GGZ des GPS branchés, dans l'ordre
    de lecture — listés d'avance pour annoncer une progression."""
    files = []
    for _root, garmin in _garmin_dirs():
        for folder, suffix in (('GPX', '.gpx'), ('GGZ', '.ggz')):
            directory = _child(garmin, folder)
            if not directory or not os.path.isdir(directory):
                continue
            try:
                names = sorted(os.listdir(directory))
            except OSError:
                continue
            for name in names:
                path = os.path.join(directory, name)
                if not name.lower().endswith(suffix):
                    continue
                try:
                    if not os.path.isfile(path):
                        continue
                    size = os.path.getsize(path)
                except OSError:
                    continue
                if suffix == '.gpx' and size > MAX_LOOKUP_BYTES:
                    continue
                files.append((path, name, size))
    return files


def lookup_on_devices(codes, progress=None, should_stop=None) -> dict:
    """{code → {name, type, difficulty, terrain, lat, lon}} des caches de
    `codes` chargées sur les GPS branchés (dossiers `Garmin/GPX/*.gpx` et
    `Garmin/GGZ/*.ggz`, sans les sous-dossiers : les traces archivées n'y
    apportent rien). Au mieux : un fichier illisible est ignoré.

    `progress(fraction, fichier, rang, total, trouvées, cherchées)` : appelé
    avant chaque fichier et à la fin, `fraction` au prorata des tailles
    lues. `should_stop()` vrai : la recherche s'arrête là et rend ce
    qu'elle a déjà trouvé."""
    wanted = {code for code in codes if code}
    found = {}
    if not wanted:
        return found

    def report(fraction, name, index, total):
        if progress:
            progress(min(1.0, fraction), name, index, total, len(found), len(wanted))

    with _QuietDriveErrors():
        files = _lookup_files()
        total_bytes = sum(size for _path, _name, size in files) or 1
        done_bytes = 0
        try:
            for index, (path, name, size) in enumerate(files, start=1):
                if len(found) >= len(wanted):
                    break
                if should_stop and should_stop():
                    raise _Stopped()
                base = done_bytes
                report(base / total_bytes, name, index, len(files))
                try:
                    if name.lower().endswith('.gpx'):
                        with open(path, 'rb') as handle:
                            _scan_gpx(handle, wanted, found, should_stop)
                    else:
                        with zipfile.ZipFile(path) as archive:
                            entries = [info for info in archive.infolist()
                                       if info.filename.lower().endswith('.gpx')
                                       and info.file_size <= MAX_LOOKUP_BYTES]
                            packed = sum(info.compress_size for info in entries) or 1
                            read = 0
                            for info in entries:
                                if len(found) >= len(wanted):
                                    break
                                with archive.open(info) as handle:
                                    _scan_gpx(handle, wanted, found, should_stop)
                                read += info.compress_size
                                report((base + size * read / packed) / total_bytes, name, index, len(files))
                except (OSError, zipfile.BadZipFile, RuntimeError):
                    pass
                done_bytes = base + size
        except _Stopped:
            pass
        report(1.0, None, len(files), len(files))
    return found


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------

def _known_positions(session, codes) -> set:
    """Codes dont la position est déjà connue sans le GPS : trouvaille du My
    Finds placée, ou fiche lue par le favori « Mes logs »."""
    import log_store
    from models import CacheRef, Geocache
    known = set()
    codes = sorted(codes)
    collection = log_store.get_collection(session)
    for start in range(0, len(codes), 900):
        chunk = codes[start:start + 900]
        for row in session.query(Geocache).filter(Geocache.gc_code.in_(chunk)):
            if row.latitude is not None and row.longitude is not None:
                known.add(row.gc_code)
        if collection is not None:
            for ref in session.query(CacheRef).filter(
                    CacheRef.collection_id == collection.id, CacheRef.gc_code.in_(chunk)):
                if log_store.cache_position(ref, None) is not None:
                    known.add(ref.gc_code)
    return known


def import_visits(session, visits: list[dict], device: str | None = None,
                  lookup=lookup_on_devices, stage=None) -> dict:
    """Ajoute les visites absentes de la table (clé code + instant + type) et
    complète la fiche des caches que le GPS situe. `lookup(codes)` : relevé
    des caches sur le GPS (None : aucun). `stage(nom, valeur)` : étapes
    annoncées à la tâche de fond — `locate` (nombre de caches à situer,
    avant la recherche), `save` (avant l'écriture).
    Renvoie le bilan de l'import ; le commit revient à l'appelant."""
    now = datetime.now()
    codes = {visit['code'] for visit in visits}
    existing = {}
    sorted_codes = sorted(codes)
    for start in range(0, len(sorted_codes), 900):
        chunk = sorted_codes[start:start + 900]
        for row in session.query(GpsVisit).filter(GpsVisit.gc_code.in_(chunk)):
            existing[(row.gc_code, row.visited_at, row.log_type)] = row
    # Caches à situer : visitées (trouvées ou non), ni placées par le My
    # Finds ou une fiche, ni déjà situées par un import précédent.
    located_before = {key[0] for key, row in existing.items() if row.latitude is not None}
    relevant = {v['code'] for v in visits if v['category'] in (CATEGORY_FIND, CATEGORY_DNF)}
    needed = relevant - located_before - _known_positions(session, relevant)
    if stage:
        stage('locate', len(needed))
    found = lookup(needed) if (lookup and needed) else {}
    if stage:
        stage('save', len(visits))

    added = 0
    for visit in visits:
        key = (visit['code'], visit['at'], visit['logType'])
        info = found.get(visit['code'])
        row = existing.get(key)
        if row is None:
            row = GpsVisit(gc_code=visit['code'], visited_at=visit['at'], log_type=visit['logType'],
                           category=visit['category'], comment=visit['comment'], device=device,
                           imported_at=now)
            session.add(row)
            existing[key] = row
            added += 1
        if info and row.latitude is None:
            row.cache_name = info.get('name')
            row.cache_type = info.get('type')
            row.difficulty = info.get('difficulty')
            row.terrain = info.get('terrain')
            row.latitude = info.get('lat')
            row.longitude = info.get('lon')
    session.flush()
    instants = [visit['at'] for visit in visits]
    return {
        'visits': len(visits),
        'added': added,
        'finds': sum(1 for v in visits if v['category'] == CATEGORY_FIND),
        'dnf': sum(1 for v in visits if v['category'] == CATEGORY_DNF),
        'located': len(found),
        'unlocated': len(needed - set(found)),
        'first': min(instants).isoformat() + 'Z' if instants else None,
        'last': max(instants).isoformat() + 'Z' if instants else None,
        'device': device,
    }


def status(session) -> dict:
    """{count, first, last} des visites gardées (toutes catégories)."""
    from sqlalchemy import func
    count, first, last = session.query(func.count(GpsVisit.id), func.min(GpsVisit.visited_at),
                                       func.max(GpsVisit.visited_at)).one()
    return {'count': int(count or 0),
            'first': first.isoformat() + 'Z' if first else None,
            'last': last.isoformat() + 'Z' if last else None}


def clear(session) -> int:
    return session.query(GpsVisit).delete(synchronize_session=False)


def iso_utc(value: datetime | None):
    return value.strftime('%Y-%m-%dT%H:%M:%SZ') if value else None
