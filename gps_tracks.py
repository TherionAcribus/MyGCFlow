"""Traces enregistrées par un GPS Garmin branché, proposées à un parcours
(docs/parcours.md, « Traces du GPS »).

Un GPS Garmin range ses traces dans `Garmin/GPX/` :

- `Current/Current.gpx` : la trace en cours (la journée, ou depuis le
  dernier archivage) ;
- `Archive/*.gpx` : les traces archivées automatiquement, nommées par la
  date et l'heure de début suivies du mode d'archivage (« 2012-11-29
  12.38.54 Day.gpx », « … Auto.gpx », « … Weekly.gpx » selon le modèle et
  le réglage) — une archive « hebdomadaire » ou « quand plein » couvre
  plusieurs jours ;
- `*.gpx` à la racine : traces enregistrées à la main (noms libres), à
  côté des listes de géocaches (Pocket Queries), écartées.

Les noms ne sont donc qu'un indice : seules les HEURES des points disent
si une trace touche le parcours. Lire chaque fichier en entier coûterait
cher (stockage USB lent, des centaines d'archives) : l'heure du premier et
du dernier point est lue dans le début et la fin du fichier, et les
archives sont d'abord triées par la date de leur nom (une archive court au
plus jusqu'au début de la suivante).

Importée, une trace est recadrée sur les journées du parcours (heure
locale : décalage réglé du parcours, sinon fuseau de cet ordinateur), puis
rangée comme une trace envoyée à la main (parcours_tracks.save_segments).
La trace en cours, relue plus longue le soir, remplace celle importée le
midi (même nom, même début).
"""

from __future__ import annotations

import hashlib
import os
import re
from datetime import datetime, time, timedelta, timezone

import gps_visits
import parcours_store
import parcours_tracks
from models import ParcoursTrack

FOLDER_CURRENT = 'current'
FOLDER_ARCHIVE = 'archive'
FOLDER_SAVED = 'saved'

# Début et fin de fichier lus pour dater une trace : un point GPX fait une
# centaine d'octets, 64 Kio en portent des centaines.
PEEK_BYTES = 64 * 1024
# Au-delà, un fichier sans heure dans ses bords n'est pas relu en entier.
FULL_SCAN_MAX_BYTES = 8 * 1024 * 1024

_ARCHIVE_NAME_RE = re.compile(r'^(\d{4})-(\d{2})-(\d{2})[ _T](\d{2})[.:h]?(\d{2})[.:m]?(\d{2})')
_TRKPT_TIME_RE = re.compile(rb'<(?:\w+:)?trkpt\b[^>]*>.*?<(?:\w+:)?time>\s*([^<\s]+)\s*</', re.S)
_TIME_RE = re.compile(rb'<(?:\w+:)?time>\s*([^<\s]+)\s*</')


def _archive_start(name: str):
    """Date de début lue dans le nom d'une archive (« 2012-11-29 12.38.54
    Day.gpx »), en heure du GPS — indicative : None si le nom n'en porte
    pas."""
    match = _ARCHIVE_NAME_RE.match(name)
    if not match:
        return None
    try:
        return datetime(*(int(part) for part in match.groups()))
    except ValueError:
        return None


def _seconds(raw: bytes):
    try:
        return parcours_tracks._parse_time(raw.decode('ascii', errors='ignore'))
    except Exception:  # noqa: BLE001 — un horodatage illisible ne date rien
        return None


def time_span(path: str, size: int):
    """(premier, dernier) instant UTC (secondes) des points de trace du
    fichier, ou None sans point horodaté — lus dans le début et la fin du
    fichier, relu en entier seulement s'il est petit."""
    try:
        with open(path, 'rb') as handle:
            head = handle.read(PEEK_BYTES)
            if size > PEEK_BYTES:
                handle.seek(max(PEEK_BYTES, size - PEEK_BYTES))
                tail = handle.read(PEEK_BYTES)
            else:
                tail = b''
    except OSError:
        return None
    if b'groundspeak' in head.lower():
        return None  # Pocket Query : des géocaches, pas une trace
    first = _TRKPT_TIME_RE.search(head)
    last_raw = None
    if tail:
        # Fin du fichier : que des points de trace chez Garmin (les
        # waypoints précèdent la trace) ; la dernière heure est la sienne.
        times = _TIME_RE.findall(tail)
        last_raw = times[-1] if times else None
    elif first:
        last_raw = _TRKPT_TIME_RE.findall(head)[-1]
    if first and last_raw:
        start, end = _seconds(first.group(1)), _seconds(last_raw)
        if start is not None and end is not None:
            return (min(start, end), max(start, end))
    if size > FULL_SCAN_MAX_BYTES:
        return None
    # Bords sans heure exploitable (waypoints en tête d'un petit fichier…) :
    # lecture complète par le lecteur des traces.
    try:
        with open(path, 'rb') as handle:
            _name, segments, _total = parcours_tracks.parse_gpx(handle.read())
    except (OSError, parcours_tracks.InvalidTrack):
        return None
    times = [point[2] for segment in segments for point in segment]
    return (min(times), max(times)) if times else None


def _track_files():
    """[(id, chemin, dossier, nom, taille, début indiqué par le nom)] des
    GPX de trace des GPS branchés."""
    files = []
    for root, garmin in gps_visits._garmin_dirs():
        gpx = gps_visits._child(garmin, 'GPX')
        if not gpx or not os.path.isdir(gpx):
            continue
        for folder, directory in ((FOLDER_CURRENT, gps_visits._child(gpx, 'Current')),
                                  (FOLDER_ARCHIVE, gps_visits._child(gpx, 'Archive')),
                                  (FOLDER_SAVED, gpx)):
            if not directory or not os.path.isdir(directory):
                continue
            try:
                names = sorted(os.listdir(directory))
            except OSError:
                continue
            for name in names:
                path = os.path.join(directory, name)
                if not name.lower().endswith('.gpx'):
                    continue
                try:
                    if not os.path.isfile(path):
                        continue
                    size = os.path.getsize(path)
                except OSError:
                    continue
                if size > parcours_tracks.MAX_TRACK_BYTES:
                    continue
                # Identifiant stable et opaque : la page ne manipule jamais
                # de chemin, l'import le recalcule depuis les GPS branchés.
                token = hashlib.sha1(os.path.normcase(os.path.abspath(path)).encode('utf-8')).hexdigest()[:16]
                hint = _archive_start(name) if folder == FOLDER_ARCHIVE else None
                files.append((token, path, folder, name, size, hint))
    return files


def utc_window(parcours) -> tuple[float, float]:
    """Instants UTC (secondes) du début du premier jour et de la fin du
    dernier jour du parcours, en heure locale : décalage réglé, sinon
    fuseau de cet ordinateur (repli du client, resolveUtcOffset)."""
    start = datetime.combine(parcours.date_start, time.min)
    end = datetime.combine(parcours.date_end + timedelta(days=1), time.min)
    offset = parcours.utc_offset_minutes
    if offset is not None:
        shift = timedelta(minutes=int(offset))
        to_s = lambda d: (d - shift).replace(tzinfo=timezone.utc).timestamp()  # noqa: E731
        return to_s(start), to_s(end)
    return start.timestamp(), end.timestamp()  # naïf = heure locale de l'ordinateur


def _iso(seconds):
    return datetime.fromtimestamp(seconds, tz=timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def _archive_may_overlap(files, window):
    """Archives à dater : celles dont la date du nom (± 1 jour, l'heure du
    nom est celle du GPS) laisse possible un recouvrement — une archive
    court au plus jusqu'au début de la suivante. Une archive au nom sans
    date est toujours datée."""
    low, high = window
    day = 86_400
    dated = sorted(((hint.replace(tzinfo=timezone.utc).timestamp(), token)
                    for token, _p, folder, _n, _s, hint in files
                    if folder == FOLDER_ARCHIVE and hint is not None))
    keep = set()
    for index, (begin, token) in enumerate(dated):
        following = dated[index + 1][0] if index + 1 < len(dated) else float('inf')
        if begin - day < high and following + day > low:
            keep.add(token)
    return keep


def candidates(session, parcours_id: int) -> dict:
    """Traces des GPS branchés qui touchent les journées du parcours :
    {devices, tracks: [{id, file, folder, start, end, fileStart, fileEnd,
    status}]} — `start`/`end` : partie dans le parcours (UTC) ; `status` :
    `new`, `imported` (déjà dans le parcours) ou `grown` (trace en cours
    relue plus longue que celle importée)."""
    parcours = parcours_store.get(session, parcours_id)
    window = utc_window(parcours)
    files = _track_files()
    archives = _archive_may_overlap(files, window)
    existing = session.query(ParcoursTrack).filter_by(parcours_id=parcours.id).all()
    tracks = []
    with gps_visits._QuietDriveErrors():
        for token, path, folder, name, size, hint in files:
            if folder == FOLDER_ARCHIVE and hint is not None and token not in archives:
                continue
            span = time_span(path, size)
            if span is None or span[1] <= window[0] or span[0] >= window[1]:
                continue
            start, end = span
            if start < window[0] or end > window[1]:
                # À cheval sur le parcours (archive hebdomadaire, trace de la
                # veille au soir…) : la partie gardée à l'import, lue en
                # entier — sans quoi elle ne serait jamais reconnue comme
                # déjà importée. Seuls ces fichiers-là sont relus.
                part = _cropped_span(path, window)
                if part is None:
                    continue
                start, end = part
            tracks.append({
                'id': token, 'file': name, 'folder': folder,
                'start': _iso(start), 'end': _iso(end),
                'fileStart': _iso(span[0]), 'fileEnd': _iso(span[1]),
                'status': _status(existing, start, end),
            })
    tracks.sort(key=lambda item: item['start'])
    return {'devices': len(gps_visits._garmin_dirs()), 'tracks': tracks}


def _status(existing, start, end, slack=120):
    """Déjà importée : une trace du parcours qui commence au même instant
    (à la simplification près) et finit au moins aussi tard."""
    for row in existing:
        if row.start_utc is None or row.end_utc is None:
            continue
        row_start = row.start_utc.replace(tzinfo=timezone.utc).timestamp()
        row_end = row.end_utc.replace(tzinfo=timezone.utc).timestamp()
        if abs(row_start - start) <= slack:
            return 'imported' if row_end >= end - slack else 'grown'
    return 'new'


def _cropped_span(path, window):
    """(premier, dernier) instant des points du fichier dans `window`."""
    try:
        with open(path, 'rb') as handle:
            _name, segments, _total = parcours_tracks.parse_gpx(handle.read(parcours_tracks.MAX_TRACK_BYTES + 1))
    except (OSError, parcours_tracks.InvalidTrack):
        return None
    times = [point[2] for segment in _crop(segments, window) for point in segment]
    return (min(times), max(times)) if times else None


def _crop(segments, window):
    """Segments limités aux points du parcours ; un segment coupé par la
    fenêtre reste d'un tenant (les points gardés sont consécutifs)."""
    low, high = window
    cropped = []
    for segment in segments:
        kept = [point for point in segment if low <= point[2] < high]
        if kept:
            cropped.append(kept)
    return cropped


def import_tracks(session, parcours_id: int, ids, progress=None, should_stop=None) -> dict:
    """Ajoute au parcours les traces `ids` (rendues par `candidates`),
    recadrées sur ses journées. `progress(rang, total, fichier)` avant
    chaque fichier. Bilan {added, replaced, duplicates, skipped: [{file,
    reason}], stopped} ; chaque trace est enregistrée à mesure."""
    parcours = parcours_store.get(session, parcours_id)
    window = utc_window(parcours)
    wanted = list(dict.fromkeys(ids or []))
    by_id = {token: (path, name) for token, path, _f, name, _s, _h in _track_files()}
    report = {'added': 0, 'replaced': 0, 'duplicates': 0, 'skipped': [], 'stopped': False}
    for index, token in enumerate(wanted, start=1):
        if should_stop and should_stop():
            report['stopped'] = True
            break
        found = by_id.get(token)
        if found is None:
            report['skipped'].append({'file': token, 'reason': 'gone'})
            continue
        path, file_name = found
        if progress:
            progress(index, len(wanted), file_name)
        try:
            with gps_visits._QuietDriveErrors(), open(path, 'rb') as handle:
                data = handle.read(parcours_tracks.MAX_TRACK_BYTES + 1)
            name, segments, _total = parcours_tracks.parse_gpx(data)
        except OSError:
            report['skipped'].append({'file': file_name, 'reason': 'unreadable'})
            continue
        except parcours_tracks.InvalidTrack as exc:
            report['skipped'].append({'file': file_name, 'reason': exc.reason})
            continue
        cropped = _crop(segments, window)
        if not cropped:
            report['skipped'].append({'file': file_name, 'reason': 'out_of_range'})
            continue
        label = name or os.path.splitext(file_name)[0]
        start = min(point[2] for segment in cropped for point in segment)
        end = max(point[2] for segment in cropped for point in segment)
        existing = session.query(ParcoursTrack).filter_by(parcours_id=parcours.id).all()
        replace = None
        if _status(existing, start, end) == 'grown':
            for row in existing:
                row_start = row.start_utc.replace(tzinfo=timezone.utc).timestamp() if row.start_utc else None
                if row_start is not None and abs(row_start - start) <= 120:
                    replace = row.id
                    break
        total = sum(len(segment) for segment in cropped)
        _track, created = parcours_tracks.save_segments(session, parcours.id, label, cropped, total,
                                                        replace_id=replace)
        if not created:
            report['duplicates'] += 1
        elif replace is not None:
            report['replaced'] += 1
        else:
            report['added'] += 1
    return report
