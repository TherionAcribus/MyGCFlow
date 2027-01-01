"""Export complet d'un parcours (sauvegarde, transfert entre machines) :
archive ZIP embarquant le document JSON réimportable enrichi — métadonnées
`photos`, `cameras` et `tracks` en plus, ignorées par l'import JSON v1 —
et les fichiers : photos normalisées et traces reconstruites en GPX.

`import_zip` réimporte une telle archive : le document est recréé comme à
l'import JSON (tout ou rien), puis les fichiers sont repris au mieux —
chaque photo ou trace illisible part dans le rapport `skipped` sans arrêter
les suivantes.

Module à part : `parcours_photos` importe déjà `parcours_store`
(STOP_KEY_MAX_LENGTH), qui ne peut donc pas le réimporter.
"""

from __future__ import annotations

import hashlib
import io
import json
import tempfile
import re
import unicodedata
import zipfile
from datetime import datetime, timezone
from xml.sax.saxutils import escape

import image_library
import log_formats as lf
import parcours_photos
import parcours_store as store
import parcours_planned
import parcours_tracks
from models import ParcoursCamera, ParcoursPhoto, ParcoursPlanned, ParcoursTrack
from parcours_photos import camera_to_dict, photo_to_dict
from parcours_store import ParcoursError
from parcours_tracks import track_to_dict


def slug(name, fallback='export'):
    """Nom de fichier sûr : minuscules ASCII, tirets."""
    text = unicodedata.normalize('NFKD', name or '').encode('ascii', 'ignore').decode('ascii')
    text = re.sub(r'[^a-zA-Z0-9._-]+', '-', text.lower()).strip('-.')
    return text[:60] or fallback


def _track_gpx(row, full=False) -> bytes:
    """GPX reconstruit depuis la trace simplifiée : même géométrie et mêmes
    heures qu'elle — un segment par trkseg, <time> ISO UTC par point.
    `full` : la trace complète gardée à la première coupe, pour que
    « Rétablir » survive à l'aller-retour (sauvegarde sans perte)."""
    segments = json.loads(row.original_segments) if full and row.original_segments else json.loads(row.segments)
    parts = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<gpx version="1.1" creator="MyGCFlow" xmlns="http://www.topografix.com/GPX/1/1">',
             f'  <trk><name>{escape(row.name or "trace")}</name>']
    for seg in segments:
        parts.append('    <trkseg>')
        for lon, lat, t in seg:
            when = datetime.fromtimestamp(t, timezone.utc).isoformat().replace('+00:00', 'Z')
            parts.append(f'      <trkpt lat="{lat}" lon="{lon}"><time>{when}</time></trkpt>')
        parts.append('    </trkseg>')
    parts.append('  </trk>\n</gpx>')
    return '\n'.join(parts).encode('utf-8')


def export_zip(session, parcours_id) -> io.BytesIO:
    """Archive ZIP : parcours.json enrichi + photos/* + tracks/*.gpx."""
    parcours = store.get(session, parcours_id)   # lève not-found
    payload = store.export_payload(session, parcours_id)
    photos = session.query(ParcoursPhoto).filter_by(parcours_id=parcours.id) \
        .order_by(ParcoursPhoto.id).all()
    tracks = session.query(ParcoursTrack).filter_by(parcours_id=parcours.id) \
        .order_by(ParcoursTrack.id).all()
    planned = session.query(ParcoursPlanned).filter_by(parcours_id=parcours.id)         .order_by(ParcoursPlanned.id).all()
    cameras = session.query(ParcoursCamera).filter_by(parcours_id=parcours.id) \
        .order_by(ParcoursCamera.id).all()

    # Métadonnées des fichiers embarqués, jointes au document réimportable.
    payload['photos'] = [
        {k: v for k, v in {**photo_to_dict(row), 'path': f'photos/{row.file}'}.items() if k != 'id'}
        for row in photos]
    payload['cameras'] = [camera_to_dict(row) for row in cameras]
    payload['tracks'] = []
    track_members = []
    for i, row in enumerate(tracks, 1):
        member = f'tracks/{i}-{slug(row.name, "trace")}.gpx'
        meta = {k: v for k, v in track_to_dict(row, with_points=False).items() if k != 'id'}
        meta['file'] = member
        track_members.append((row, member, False))
        if row.original_segments:
            # Trace raccourcie : la complète part avec elle, sinon
            # « Rétablir » est impossible après la réimportation.
            full = member[:-4] + '.full.gpx' if member.endswith('.gpx') else member + '.full'
            meta['fullFile'] = full
            track_members.append((row, full, True))
        payload['tracks'].append(meta)
    # Tracés prévus : GPX sans heures (altitude comprise), relus par
    # save_planned à l'import.
    payload['planned'] = []
    planned_members = []
    for i, row in enumerate(planned, 1):
        member = f'planned/{i}-{slug(row.name, "trace-prevue")}.gpx'
        meta = {k: v for k, v in parcours_planned.planned_to_dict(row, with_points=False).items() if k != 'id'}
        meta['file'] = member
        payload['planned'].append(meta)
        planned_members.append((row, member))

    # Archive montée en mémoire jusqu'à 8 Mo puis déversée dans un fichier
    # temporaire : 300 photos y tiendraient autrement toutes en RAM. Les
    # photos (JPEG/PNG, déjà compressées) sont stockées SANS compression —
    # déflater l'incompressible ne coûte que du CPU, aux deux bouts.
    buffer = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024)
    with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('parcours.json', json.dumps(payload, ensure_ascii=False, indent=1))
        folder = parcours_photos.parcours_dir(parcours.id)
        for row in photos:
            path = folder / row.file
            if path.is_file():   # fichier disparu : métadonnées gardées
                z.write(path, f'photos/{row.file}', compress_type=zipfile.ZIP_STORED)
        for row, member, full in track_members:
            z.writestr(member, _track_gpx(row, full=full))
        for row, member in planned_members:
            z.writestr(member, parcours_planned.planned_gpx(row))
    buffer.seek(0)
    return buffer


# ---------------------------------------------------------------------------
# Réimportation d'une archive : le document (tout ou rien, comme l'import
# JSON) puis les fichiers au mieux, un refus n'arrêtant pas les suivants.
# ---------------------------------------------------------------------------

def _member_safe(name) -> bool:
    """Chemin de membre sans risque de sortie d'archive : ni absolu, ni
    remontée de dossier (garde-fou zip-slip), ni séparateur Windows."""
    if not isinstance(name, str) or not name:
        return False
    if name.startswith('/') or '\\' in name or ':' in name:
        return False
    return '..' not in name.split('/')


def _read_member(zf: zipfile.ZipFile, name: str, limit: int) -> bytes | None:
    """Contenu d'un membre, borné à `limit` octets (le stream est seekable) ;
    None s'il est absent ou illisible."""
    try:
        with zf.open(name) as src:
            return src.read(limit)
    except (KeyError, RuntimeError, zipfile.BadZipFile, OSError):
        return None


def _save_track_member(session, zf, meta, data, name, parcours_id):
    """Une trace de l'archive rangée sans commit (transaction unique de
    l'import). Une raccourcie exportée avec sa complète (`fullFile`) est
    rangée avec elle en original_segments : « Rétablir » reste possible
    après l'aller-retour. La complète illisible ou absente ne bloque pas :
    la raccourcie part seule, comme avant."""
    full_segments = None
    full_name = meta.get('fullFile') if isinstance(meta, dict) else None
    if _member_safe(full_name):
        full_data = _read_member(zf, full_name, parcours_tracks.MAX_TRACK_BYTES + 1)
        if full_data:
            try:
                _n, full_segments, _t = parcours_tracks.parse_gpx(full_data)
            except parcours_tracks.InvalidTrack:
                full_segments = None
    if full_segments:
        track_name, segments, total = parcours_tracks.parse_gpx(data)
        return parcours_tracks.save_segments(session, parcours_id, track_name or name,
                                             segments, total, original=full_segments, commit=False)
    return parcours_tracks.save_track(session, parcours_id, data, name, commit=False)


def _import_tracks(session, zf, document, parcours_id, report) -> None:
    """Traces re-construites en GPX : relues par le chemin normal
    (save_track revalide et resimplifie — la géométrie déjà simplifiée est
    un point fixe de Douglas-Peucker à la tolérance près). Une refusée part
    dans `skipped` ; tout est commité d'un coup par import_zip."""
    metas = document.get('tracks')
    if not isinstance(metas, list):
        return
    for index, meta in enumerate(metas):
        name = meta.get('file') if isinstance(meta, dict) else None
        if index >= parcours_tracks.MAX_TRACKS:
            report['skipped'].append({'type': 'track', 'name': str(name or ''), 'reason': 'too_many'})
            continue
        if not _member_safe(name):
            report['skipped'].append({'type': 'track', 'name': str(name or ''), 'reason': 'invalid'})
            continue
        data = _read_member(zf, name, parcours_tracks.MAX_TRACK_BYTES + 1)
        if data is None:
            report['skipped'].append({'type': 'track', 'name': name, 'reason': 'missing'})
            continue
        try:
            _track, created = _save_track_member(session, zf, meta, data, name, parcours_id)
            if created:
                report['tracks'] += 1
            else:
                # Deux membres de contenu identique dans l'archive : une
                # seule trace existe au final, comme pour les photos.
                report['skipped'].append({'type': 'track', 'name': name, 'reason': 'duplicate'})
        except parcours_tracks.InvalidTrack as exc:
            report['skipped'].append({'type': 'track', 'name': name, 'reason': exc.reason})
        except ParcoursError as exc:
            report['skipped'].append({'type': 'track', 'name': name, 'reason': exc.code})


def _import_planned(session, zf, document, parcours_id, report) -> None:
    """Tracés prévus : relus par save_planned, comme les traces par
    save_track ; un refusé part dans `skipped`."""
    metas = document.get('planned')
    if not isinstance(metas, list):
        return
    for index, meta in enumerate(metas):
        name = meta.get('file') if isinstance(meta, dict) else None
        if index >= parcours_planned.MAX_PLANNED:
            report['skipped'].append({'type': 'planned', 'name': str(name or ''), 'reason': 'too_many'})
            continue
        if not _member_safe(name):
            report['skipped'].append({'type': 'planned', 'name': str(name or ''), 'reason': 'invalid'})
            continue
        data = _read_member(zf, name, parcours_tracks.MAX_TRACK_BYTES + 1)
        if data is None:
            report['skipped'].append({'type': 'planned', 'name': name, 'reason': 'missing'})
            continue
        try:
            _planned, created = parcours_planned.save_planned(session, parcours_id, data, name, commit=False)
            if created:
                report['planned'] += 1
            else:
                report['skipped'].append({'type': 'planned', 'name': name, 'reason': 'duplicate'})
        except parcours_tracks.InvalidTrack as exc:
            report['skipped'].append({'type': 'planned', 'name': name, 'reason': exc.reason})
        except ParcoursError as exc:
            report['skipped'].append({'type': 'planned', 'name': name, 'reason': exc.code})


def _import_cameras(session, document, parcours_id) -> int:
    """Décalages d'horloge des appareils : une entrée invalide est ignorée
    sans bruit (les compteurs restent lisibles sans elle)."""
    metas = document.get('cameras')
    if not isinstance(metas, list):
        return 0
    valid = {}
    for meta in metas:
        if not isinstance(meta, dict):
            continue
        camera, offset = meta.get('camera'), meta.get('offsetMinutes')
        if not isinstance(camera, str) or not camera.strip() \
                or len(camera) > parcours_photos.CAMERA_KEY_MAX_LENGTH:
            continue
        if isinstance(offset, bool) or not isinstance(offset, int) \
                or abs(offset) > parcours_photos.OFFSET_RANGE_MINUTES:
            continue
        valid.setdefault(camera, offset)
    for camera, offset in valid.items():
        session.add(ParcoursCamera(parcours_id=parcours_id, camera=camera, offset_minutes=offset))
    return len(valid)


def _meta_text(meta, key, max_length):
    """Texte de métadonnées (appareil, numéro de série) : tronqué à sa
    longueur de colonne comme à la lecture EXIF, None s'il n'est pas texte."""
    value = meta.get(key)
    if not isinstance(value, str) or not value:
        return None
    return value[:max_length]


def _gc_log_columns(gc_log) -> dict:
    """Origine d'une photo de log Geocaching (`gcLog` de photo_to_dict) :
    gardée seulement entière et valide — sinon la photo redevient une photo
    ordinaire (rattachement manuel), sans erreur."""
    if not isinstance(gc_log, dict):
        return {}
    file, code, log_id = gc_log.get('file'), lf.normalize_gc_code(gc_log.get('code')), gc_log.get('logId')
    day = lf.parse_civil_date(gc_log.get('date'))
    if not isinstance(file, str) or not lf.LOG_IMAGE_FILE_RE.match(file) or code is None or day is None:
        return {}
    if isinstance(log_id, bool) or not isinstance(log_id, int) or log_id <= 0:
        log_id = None
    duplicates = gc_log.get('duplicates')
    duplicates = [d for d in duplicates if isinstance(d, str) and lf.LOG_IMAGE_FILE_RE.match(d)][:50] \
        if isinstance(duplicates, list) else []
    return {'gc_image': file, 'gc_code': code, 'gc_log_id': log_id, 'log_date': day,
            'gc_duplicates': json.dumps(duplicates) if duplicates else None}


def _photo_columns(meta, place_ids):
    """Colonnes d'une photo réimportée, validées champ par champ : display
    (légende, cadrage…) par les règles de `_photo_changes` — une valeur
    refusée invalide toute la meta, signalée par le ParcoursError — et
    métadonnées de prise de vue par les types de `read_metadata` (une
    valeur invalide y vaut None, comme un EXIF absent)."""
    patch = {key: meta[key] for key in
             ('stopKey', 'hidden', 'favorite', 'caption', 'aspect', 'focusX', 'focusY', 'zoom')
             if key in meta}
    changes = parcours_photos._photo_changes(patch)      # lève photo-invalid
    if changes.get('stop_key'):
        if store._place_key_alive(changes['stop_key'], place_ids):
            changes['stop_key'] = store._remap_place_key(changes['stop_key'], place_ids)
        else:
            # Lieu supprimé avant l'export : la clé orpheline retomberait
            # sur un lieu recréé sans rapport — rattachement automatique.
            changes['stop_key'] = None
    # Ordre choisi à la main dans une étape : même sort qu'une clé d'étape
    # (lieu remappé, ou oublié avec lui) ; rang entier borné, sinon ignoré.
    sort_stop, sort_index = meta.get('sortStop'), meta.get('sortIndex')
    if (parcours_photos._valid_stop_key(sort_stop) and not isinstance(sort_index, bool)
            and isinstance(sort_index, int) and 0 <= sort_index < parcours_photos.MAX_PHOTOS
            and store._place_key_alive(sort_stop, place_ids)):
        changes['sort_stop'] = store._remap_place_key(sort_stop, place_ids)
        changes['sort_index'] = sort_index
    taken = meta.get('takenAt')
    offset = meta.get('offsetMinutes')
    lat, lon = meta.get('lat'), meta.get('lon')

    def _coord(value, low, high):
        return not isinstance(value, bool) and isinstance(value, (int, float)) and low <= value <= high

    name = meta.get('name')
    return {
        **_gc_log_columns(meta.get('gcLog')),
        'original_name': (name[:255] if isinstance(name, str) else ''),
        'taken_at': taken if isinstance(taken, str) and len(taken) <= 19 else None,
        'offset_minutes': (offset if not isinstance(offset, bool) and isinstance(offset, int)
                           and abs(offset) <= parcours_photos.OFFSET_RANGE_MINUTES else None),
        'latitude': float(lat) if _coord(lat, -90, 90) and _coord(lon, -180, 180) else None,
        'longitude': float(lon) if _coord(lat, -90, 90) and _coord(lon, -180, 180) else None,
        'camera': _meta_text(meta, 'camera', parcours_photos.CAMERA_MAX_LENGTH),
        'camera_serial': _meta_text(meta, 'cameraSerial', parcours_photos.SERIAL_MAX_LENGTH),
        **changes,
    }


def _import_photos(session, zf, document, parcours_id, place_ids, report, written) -> int:
    """Photos re-normalisées comme tout envoi (l'EXIF a été retiré à la
    première normalisation : les métadonnées restaurées viennent du JSON,
    pas du fichier). Rows ajoutées sans commit — un seul commit final pour
    photos et appareils, par import_zip."""
    metas = document.get('photos')
    if not isinstance(metas, list):
        return 0
    seen = set()
    count = 0
    for index, meta in enumerate(metas):
        path = meta.get('path') if isinstance(meta, dict) else None
        label = str(path or '')
        if index >= parcours_photos.MAX_PHOTOS:
            report['skipped'].append({'type': 'photo', 'name': label, 'reason': 'too_many'})
            continue
        if not isinstance(meta, dict) or not _member_safe(path) or not path.startswith('photos/'):
            report['skipped'].append({'type': 'photo', 'name': label, 'reason': 'invalid'})
            continue
        try:
            columns = _photo_columns(meta, place_ids)
        except ParcoursError:
            report['skipped'].append({'type': 'photo', 'name': label, 'reason': 'invalid'})
            continue
        data = _read_member(zf, path, image_library.IMAGE_MAX_UPLOAD_BYTES + 1)
        if data is None:
            report['skipped'].append({'type': 'photo', 'name': label, 'reason': 'missing'})
            continue
        try:
            # La photo d'une archive est déjà normalisée : octets gardés
            # tels quels — pas de génération JPEG perdue à chaque
            # aller-retour, et l'empreinte (le nom) reste stable. Un format
            # que la normalisation n'écrit pas retombe sur la normalisation.
            try:
                ext, (width, height) = image_library.verify_image(data)
                normalized = data
            except image_library.InvalidImage as verbatim_refused:
                if verbatim_refused.reason != 'format':
                    raise
                normalized, ext, (width, height) = image_library.normalize_image(data)
        except image_library.InvalidImage as exc:
            report['skipped'].append({'type': 'photo', 'name': label, 'reason': exc.reason})
            continue
        # Même schéma qu'à l'envoi : le nom est l'empreinte du contenu
        # normalisé — deux fois le même contenu dans l'archive n'est gardé
        # qu'une fois.
        file = f'{hashlib.sha256(normalized).hexdigest()[:16]}.{ext}'
        if file in seen:
            report['skipped'].append({'type': 'photo', 'name': label, 'reason': 'duplicate'})
            continue
        seen.add(file)
        # Suivi AVANT l'écriture : une vignette qui échoue après la photo
        # laisserait celle-ci orpheline sinon (le nettoyage ignore les
        # fichiers absents).
        written.append(file)
        parcours_photos.write_photo_files(parcours_id, file, normalized)
        session.add(ParcoursPhoto(parcours_id=parcours_id, file=file, width=width, height=height,
                                  created_at=datetime.now(), **columns))
        count += 1
    return count


def import_zip(session, stream) -> tuple:
    """Réimporte une archive « Exporter tout » → (parcours, report), report
    = {photos, tracks, planned, cameras, weather, skipped: [{type, name,
    reason}]}. Le document est validé comme à l'import JSON (une archive
    sans document valide n'importe rien) ; les fichiers sont repris au
    mieux."""
    try:
        zf = zipfile.ZipFile(stream)
    except zipfile.BadZipFile:
        raise ParcoursError('import-invalid')
    with zf:
        raw = _read_member(zf, 'parcours.json', 10 * 1024 * 1024)
        try:
            document = json.loads(raw) if raw is not None else None
        except (TypeError, ValueError):
            document = None
        if not isinstance(document, dict):
            raise ParcoursError('import-invalid')
        # Document validé : tout le reste part en UNE transaction — une
        # erreur (disque plein pendant les photos, base illisible au commit)
        # ne laisse plus un parcours à moitié importé.
        report = {'photos': 0, 'tracks': 0, 'planned': 0, 'cameras': 0, 'weather': 0, 'skipped': []}
        row, place_ids = store._import_core(session, document, commit=False, report=report)
        parcours_id = row.id
        written = []
        try:
            _import_tracks(session, zf, document, parcours_id, report)
            _import_planned(session, zf, document, parcours_id, report)
            report['cameras'] = _import_cameras(session, document, parcours_id)
            report['photos'] = _import_photos(session, zf, document, parcours_id, place_ids, report, written)
            row.updated_at = datetime.now()
            session.commit()
        except Exception as exc:
            session.rollback()
            # Photos déjà écrites d'un import avorté : rien ne les
            # référencera jamais — elles partent avec l'erreur.
            folder = parcours_photos.parcours_dir(parcours_id)
            for file in written:
                parcours_photos._unlink(folder, file)
            if isinstance(exc, OSError):
                raise ParcoursError('import-io') from exc
            raise
    return row, report
