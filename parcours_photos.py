"""Photos des parcours (MyGCFlow_Plan_Parcours.md, § 8 ; lot 4).

L'empreinte des octets source est cherchée avant tout : un envoi déjà connu
s'arrête là. Sinon, dans cet ordre :

1. **l'EXIF est lu** — heure murale de l'appareil (`DateTimeOriginal`, à
   défaut `DateTimeDigitized`, puis `DateTime` en dernier recours : le premier
   repli est lui aussi écrit à la prise de vue, le second n'est que la date de
   modification du fichier), décalage horaire s'il est noté
   (`OffsetTimeOriginal`), position GPS,
   marque, modèle et numéro de série du boîtier (`BodySerialNumber`, pour
   distinguer deux appareils du même modèle). La normalisation qui suit le retire : il faut le lire
   avant ;
2. l'image est **normalisée** comme celles de l'onglet Images
   (image_library.normalize_image : redressée, réduite à 2048 px, HEIC
   décodé), puis une **vignette** de 320 px est tirée ;
3. elle est rangée dans `parcours_photos/<parcours>/<empreinte>.<ext>`, nom
   donné par l'empreinte du contenu normalisé ; l'empreinte des octets source
   est gardée en `source_hash`. Un envoi déjà connu par l'une ou l'autre
   empreinte rend la ligne existante — la source avant toute normalisation,
   le fichier normalisé après coup en filet de sécurité.

Le RATTACHEMENT à une étape (position, heure) et l'usage de l'heure comme
ancre sont calculés côté client (static/js/parcours_photos.mjs), comme la
reconstruction : on ne stocke que le rattachement manuel (`stop_key`) et le
décalage d'horloge de chaque appareil (`parcours_camera`).
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import re
import shutil
from datetime import datetime
from pathlib import Path

from PIL import Image

import image_library
import paths
import parcours_store
from parcours_store import ParcoursError
from models import ParcoursCamera, ParcoursPhoto

_log = logging.getLogger(__name__)

MAX_PHOTOS = 300
THUMB_SIDE = 320
THUMB_QUALITY = 80
CAMERA_MAX_LENGTH = 120
SERIAL_MAX_LENGTH = 40
# Clé d'appareil d'un recalage : « marque modèle », suivie de « #numéro »
# quand le boîtier a un numéro de série (cameraKey de parcours_photos.mjs).
CAMERA_KEY_MAX_LENGTH = CAMERA_MAX_LENGTH + 1 + SERIAL_MAX_LENGTH
# Décalage d'horloge borné à ±2 jours : au-delà, ce n'est plus une horloge
# mal réglée mais une photo d'une autre sortie.
OFFSET_RANGE_MINUTES = 2 * 24 * 60
# Affichage par photo (lot 8) : légende, proportions du cadrage, point focal
# (% de l'image) et zoom (%). Mêmes bornes que parcours_photo_layout.mjs.
CAPTION_MAX_LENGTH = 200
ASPECTS = ('original', '1:1', '4:3', '3:4', '16:9')
FOCUS_RANGE = (0, 100)
ZOOM_RANGE = (100, 300)

_EXIF_IFD = 0x8769
_GPS_IFD = 0x8825
_TAG_MAKE = 271
_TAG_MODEL = 272
_TAG_DATETIME = 306
_TAG_DATETIME_ORIGINAL = 36867
_TAG_DATETIME_DIGITIZED = 36868
_TAG_OFFSET_TIME_ORIGINAL = 36881
_TAG_BODY_SERIAL_NUMBER = 0xA431
_EXIF_DATETIME = re.compile(r'(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})')
_EXIF_OFFSET = re.compile(r'([+-])(\d{2}):(\d{2})')
_FILE_RE = re.compile(r'[0-9a-f]{16}(?:\.thumb)?\.(?:jpg|png)')


def _rational(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError, ZeroDivisionError):
        return None


def _gps_degrees(parts, ref) -> float | None:
    if not isinstance(parts, (tuple, list)) or len(parts) != 3:
        return None
    values = [_rational(part) for part in parts]
    if any(v is None for v in values):
        return None
    degrees = values[0] + values[1] / 60 + values[2] / 3600
    if isinstance(ref, bytes):
        ref = ref.decode('ascii', 'ignore')
    return -degrees if str(ref).strip().upper() in ('S', 'W') else degrees


def _clean_text(value) -> str:
    if isinstance(value, bytes):
        value = value.decode('utf-8', 'ignore')
    return str(value or '').replace('\x00', '').strip()


def read_metadata(data: bytes) -> dict:
    """{taken_at, offset_minutes, lat, lon, camera, serial} lus dans l'EXIF ;
    chaque valeur absente ou illisible vaut None. Ne lève jamais : une photo
    sans EXIF reste une photo (rattachement manuel)."""
    meta = {'taken_at': None, 'offset_minutes': None, 'lat': None, 'lon': None, 'camera': None, 'serial': None}
    try:
        with Image.open(io.BytesIO(data)) as img:
            exif = img.getexif()
            sub = exif.get_ifd(_EXIF_IFD)
            gps = exif.get_ifd(_GPS_IFD)
    except Exception:
        return meta
    match = _EXIF_DATETIME.fullmatch(_clean_text(
        sub.get(_TAG_DATETIME_ORIGINAL) or sub.get(_TAG_DATETIME_DIGITIZED) or exif.get(_TAG_DATETIME)))
    if match:
        y, mo, d, h, mi, s = (int(g) for g in match.groups())
        try:
            meta['taken_at'] = datetime(y, mo, d, h, mi, s).isoformat()
        except ValueError:
            pass
    match = _EXIF_OFFSET.fullmatch(_clean_text(sub.get(_TAG_OFFSET_TIME_ORIGINAL)))
    if match:
        sign = -1 if match.group(1) == '-' else 1
        meta['offset_minutes'] = sign * (int(match.group(2)) * 60 + int(match.group(3)))
    lat = _gps_degrees(gps.get(2), gps.get(1))
    lon = _gps_degrees(gps.get(4), gps.get(3))
    # (0, 0) : position par défaut d'un GPS sans fix, jamais une vraie photo.
    if lat is not None and lon is not None and -90 <= lat <= 90 and -180 <= lon <= 180 \
            and not (abs(lat) < 1e-6 and abs(lon) < 1e-6):
        meta['lat'], meta['lon'] = lat, lon
    make, model = _clean_text(exif.get(_TAG_MAKE)), _clean_text(exif.get(_TAG_MODEL))
    camera = model if make and model.lower().startswith(make.lower()) else f'{make} {model}'.strip()
    meta['camera'] = camera[:CAMERA_MAX_LENGTH] or None
    # Numéro de série : seulement avec un appareil nommé (il complète sa
    # clé) ; « 0000… » est un champ laissé vide par certains boîtiers.
    serial = _clean_text(sub.get(_TAG_BODY_SERIAL_NUMBER))
    if meta['camera'] and serial.strip('0'):
        meta['serial'] = serial[:SERIAL_MAX_LENGTH]
    return meta


def gc_duplicates(row) -> list:
    """Fichiers de logs au contenu identique à cette photo (gc_duplicates)."""
    try:
        value = json.loads(row.gc_duplicates or '[]')
    except ValueError:
        return []
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def parcours_dir(parcours_id: int) -> Path:
    return paths.parcours_photos_dir() / str(int(parcours_id))


def safe_file_name(name) -> str:
    return name if isinstance(name, str) and _FILE_RE.fullmatch(name) else ''


def thumb_name(file: str) -> str:
    stem, ext = file.rsplit('.', 1)
    return f'{stem}.thumb.jpg'


def _thumbnail(normalized: bytes) -> bytes:
    with Image.open(io.BytesIO(normalized)) as img:
        # La photo normalisée atteint 2048 px pour une vignette de 320 px :
        # même gain qu'à la normalisation (décodage JPEG à l'échelle 4).
        image_library.draft_reduced(img, THUMB_SIDE)
        if img.mode in ('RGBA', 'LA') or 'transparency' in img.info:
            # Le JPEG n'a pas de canal alpha : une simple conversion jette
            # l'opacité, et les pixels transparents (dont le RVB vaut souvent
            # 0) deviennent noirs. Aplatis sur blanc, le fond habituel des
            # visionneuses.
            rgba = img.convert('RGBA')
            background = Image.new('RGBA', rgba.size, (255, 255, 255, 255))
            img = Image.alpha_composite(background, rgba).convert('RGB')
        else:
            img = img.convert('RGB')
        img.thumbnail((THUMB_SIDE, THUMB_SIDE), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        img.save(out, 'JPEG', quality=THUMB_QUALITY, optimize=True)
        return out.getvalue()


def _write(path: Path, data: bytes) -> None:
    tmp = path.with_suffix(path.suffix + '.part')
    tmp.write_bytes(data)
    tmp.replace(path)


def write_photo_files(parcours_id: int, file: str, normalized: bytes) -> None:
    """Photo normalisée et sa vignette rangées dans le dossier du parcours
    (partagé par save_photo et la réimportation d'une archive ZIP)."""
    folder = parcours_dir(parcours_id)
    folder.mkdir(parents=True, exist_ok=True)
    _write(folder / file, normalized)
    _write(folder / thumb_name(file), _thumbnail(normalized))


def photo_to_dict(row: ParcoursPhoto) -> dict:
    return {
        'id': row.id,
        'file': row.file,
        'name': row.original_name or '',
        'takenAt': row.taken_at,
        'offsetMinutes': row.offset_minutes,
        'lat': row.latitude,
        'lon': row.longitude,
        'camera': row.camera,
        'cameraSerial': row.camera_serial,
        'width': row.width,
        'height': row.height,
        'stopKey': row.stop_key,
        # Rang choisi à la main dans l'étape `sortStop` (null : ordre de
        # prise de vue) — sans effet si la photo n'y est plus rattachée.
        'sortStop': row.sort_stop,
        'sortIndex': row.sort_index,
        'hidden': bool(row.hidden),
        'favorite': bool(row.favorite),
        'caption': row.caption or '',
        'aspect': row.aspect or 'original',
        'focusX': 50 if row.focus_x is None else row.focus_x,
        'focusY': 50 if row.focus_y is None else row.focus_y,
        'zoom': 100 if row.zoom is None else row.zoom,
        # Photo d'un log Geocaching : rattachée à l'étape de sa cache
        # (matchPhotos de parcours_photos.mjs), null pour une photo envoyée.
        'gcLog': ({'code': row.gc_code, 'logId': row.gc_log_id,
                   'date': row.log_date.isoformat() if row.log_date else None,
                   'file': row.gc_image, 'duplicates': gc_duplicates(row)}
                  if row.gc_image else None),
    }


def camera_to_dict(row: ParcoursCamera) -> dict:
    return {'camera': row.camera, 'offsetMinutes': row.offset_minutes}


def list_photos(session, parcours_id: int) -> dict:
    """{photos, cameras} d'un parcours, photos dans l'ordre de prise de vue
    (sans heure : à la fin, dans l'ordre d'envoi)."""
    photos = session.query(ParcoursPhoto).filter_by(parcours_id=parcours_id).all()
    # Photo de log : pas d'heure, mais son jour — rangée en tête de ce jour.
    photos.sort(key=lambda row: (row.taken_at is None and row.log_date is None,
                                 row.taken_at or (row.log_date.isoformat() if row.log_date else ''), row.id))
    cameras = session.query(ParcoursCamera).filter_by(parcours_id=parcours_id) \
        .order_by(ParcoursCamera.camera).all()
    return {'photos': [photo_to_dict(r) for r in photos], 'cameras': [camera_to_dict(r) for r in cameras]}


# Colonnes d'origine d'une photo téléchargée depuis un log Geocaching
# (parcours_log_photos.py) : seules acceptées dans `origin`.
ORIGIN_COLUMNS = ('gc_image', 'gc_log_id', 'gc_code', 'log_date')


def _marque_doublon(session, existing: ParcoursPhoto, origin: dict, source_digest: str) -> dict:
    """Ligne existante reconnue comme doublon : pose ce que cet envoi apprend
    (provenance de log, empreinte source des lignes héritées) en un seul
    commit, seulement si quelque chose a changé."""
    changed = False
    if origin and existing.gc_image is None:
        for column, value in origin.items():
            if getattr(existing, column) != value:
                setattr(existing, column, value)
                changed = True
    elif origin.get('gc_image') and origin['gc_image'] != existing.gc_image:
        # Même image sous un autre fichier de log (envoyée deux fois sur le
        # site) : notée sur la photo gardée, pour ne plus être proposée ni
        # retéléchargée.
        others = gc_duplicates(existing)
        if origin['gc_image'] not in others:
            existing.gc_duplicates = json.dumps(others + [origin['gc_image']])
            changed = True
    if existing.source_hash is None:
        # Les octets normalisés ne permettent pas de retrouver la source
        # d'origine, mais le doublon les apporte : la ligne héritée se
        # guérit d'elle-même, et le prochain envoi du même fichier sera
        # reconnu avant la normalisation.
        existing.source_hash = source_digest
        changed = True
    if changed:
        session.commit()
    return photo_to_dict(existing)


def save_photo(session, parcours_id: int, data: bytes, name: str = '',
               origin: dict | None = None) -> tuple[dict, bool]:
    """Lit l'EXIF, normalise et range une photo → (photo, créée). Un contenu
    déjà présent rend la ligne existante avec False. Lève InvalidImage
    (fichier refusé) ou ParcoursError (`photos-full`). `origin` : colonnes
    d'une photo de log (ORIGIN_COLUMNS) — posées aussi sur une ligne
    existante qui n'en a pas, pour qu'elle ne soit plus retéléchargée."""
    origin = {k: v for k, v in (origin or {}).items() if k in ORIGIN_COLUMNS}
    parcours = parcours_store.get(session, parcours_id)
    source_digest = hashlib.sha256(data).hexdigest()[:16]
    # Porte anticipée : le même envoi brut est reconnu avant tout décodage.
    # La normalisation reste volontairement hors du verrou pour ne pas
    # sérialiser les envois parallèles ; la porte fichier, elle, est sous
    # verrou et rattrape la course entre deux envois d'un contenu nouveau.
    with parcours_store.save_lock(parcours.id):
        existing = session.query(ParcoursPhoto).filter_by(
            parcours_id=parcours.id, source_hash=source_digest).one_or_none()
        if existing is not None:
            return _marque_doublon(session, existing, origin, source_digest), False

    meta = read_metadata(data)
    normalized, ext, (width, height) = image_library.normalize_image(data)
    file = f'{hashlib.sha256(normalized).hexdigest()[:16]}.{ext}'
    # Envois parallèles : le contrôle déjà-là et l'insertion se suivent sous
    # le verrou — un même contenu envoyé deux fois rend la même photo, et
    # les fichiers .part de même nom ne se marchent pas dessus.
    with parcours_store.save_lock(parcours.id):
        existing = session.query(ParcoursPhoto).filter_by(parcours_id=parcours.id, file=file).one_or_none()
        if existing is not None:
            return _marque_doublon(session, existing, origin, source_digest), False
        if session.query(ParcoursPhoto).filter_by(parcours_id=parcours.id).count() >= MAX_PHOTOS:
            raise ParcoursError('photos-full')
        # Fichiers d'abord, commit ensuite : l'inverse laisserait une ligne
        # sans image (vignettes cassées partout). Mais si la transaction
        # avorte — vignette en panne après la photo écrite, commit refusé —
        # rien ne référencera jamais ces fichiers : ils partent avec
        # l'erreur, comme à l'import ZIP.
        try:
            write_photo_files(parcours.id, file, normalized)
            row = ParcoursPhoto(
                parcours_id=parcours.id, file=file, original_name=(name or '')[:255],
                source_hash=source_digest,
                taken_at=meta['taken_at'], offset_minutes=meta['offset_minutes'],
                latitude=meta['lat'], longitude=meta['lon'], camera=meta['camera'], camera_serial=meta['serial'],
                width=width, height=height, created_at=datetime.now(), **origin,
            )
            session.add(row)
            parcours.updated_at = datetime.now()
            session.commit()
        except Exception:
            session.rollback()
            _unlink(parcours_dir(parcours.id), file)
            raise
        return photo_to_dict(row), True


def _get_photo(session, parcours_id: int, photo_id: int) -> ParcoursPhoto:
    row = session.get(ParcoursPhoto, photo_id)
    if row is None or row.parcours_id != parcours_id:
        raise ParcoursError('photo-not-found')
    return row


def photo_path(session, parcours_id: int, photo_id: int, thumb: bool = False) -> Path:
    row = _get_photo(session, parcours_id, photo_id)
    return parcours_dir(parcours_id) / (thumb_name(row.file) if thumb else row.file)


def _int_in(value, bounds) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not bounds[0] <= value <= bounds[1]:
        raise ParcoursError('photo-invalid')
    return value


def update_photo(session, parcours_id: int, photo_id: int, data: dict) -> dict:
    """Rattachement manuel : `stopKey` (null : retour au rattachement
    automatique) ; affichage : `hidden`, `favorite`, `caption`, `aspect`,
    `focusX`, `focusY`, `zoom`. Tout est validé avant d'écrire : une valeur refusée
    ne laisse rien à moitié appliqué."""
    parcours = parcours_store.get(session, parcours_id)
    row = _get_photo(session, parcours.id, photo_id)
    for column, value in _photo_changes(data).items():
        setattr(row, column, value)
    parcours.updated_at = datetime.now()
    session.commit()
    return photo_to_dict(row)


def _photo_rows(session, parcours_id: int, ids) -> list[ParcoursPhoto]:
    """Photos d'une sélection (onglet Photos), toutes du parcours : un id
    inconnu, en double ou d'un autre parcours refuse toute la sélection."""
    if (not isinstance(ids, list) or not ids or len(ids) > MAX_PHOTOS
            or any(isinstance(i, bool) or not isinstance(i, int) for i in ids) or len(set(ids)) != len(ids)):
        raise ParcoursError('photo-invalid')
    rows = session.query(ParcoursPhoto).filter(ParcoursPhoto.parcours_id == parcours_id,
                                               ParcoursPhoto.id.in_(ids)).all()
    if len(rows) != len(ids):
        raise ParcoursError('photo-not-found')
    return rows


def update_photos(session, parcours_id: int, ids, data: dict) -> dict:
    """Même changement pour plusieurs photos (mêmes champs qu'update_photo),
    tout ou rien → {photos, cameras}."""
    parcours = parcours_store.get(session, parcours_id)
    rows = _photo_rows(session, parcours.id, ids)
    changes = _photo_changes(data)
    for row in rows:
        for column, value in changes.items():
            setattr(row, column, value)
    parcours.updated_at = datetime.now()
    session.commit()
    return list_photos(session, parcours.id)


def _valid_stop_key(key) -> bool:
    return isinstance(key, str) and bool(key) and len(key) <= parcours_store.STOP_KEY_MAX_LENGTH


def order_photos(session, parcours_id: int, stop_key, ids, link=None) -> dict:
    """Ordre des photos de l'étape `stop_key`, tel que la grille de l'onglet
    Photos le montre après un glisser : `ids` dans l'ordre voulu (rangs 0..n-1).
    Les photos qui portaient un rang pour cette étape sans figurer dans `ids`
    le perdent. `link` (sous-ensemble de `ids`) : photos déposées depuis une
    autre étape, rattachées à la main à celle-ci dans la même écriture. Tout
    ou rien → {photos, cameras}."""
    if not _valid_stop_key(stop_key):
        raise ParcoursError('photo-invalid')
    parcours = parcours_store.get(session, parcours_id)
    rows = _photo_rows(session, parcours.id, ids)
    link = [] if link is None else link
    if (not isinstance(link, list) or any(isinstance(i, bool) or not isinstance(i, int) for i in link)
            or not set(link) <= set(ids)):
        raise ParcoursError('photo-invalid')
    by_id = {row.id: row for row in rows}
    for row in session.query(ParcoursPhoto).filter(ParcoursPhoto.parcours_id == parcours.id,
                                                   ParcoursPhoto.sort_stop == stop_key).all():
        if row.id not in by_id:
            row.sort_stop = None
            row.sort_index = None
    for index, photo_id in enumerate(ids):
        row = by_id[photo_id]
        row.sort_stop = stop_key
        row.sort_index = index
        if photo_id in link:
            row.stop_key = stop_key
    parcours.updated_at = datetime.now()
    session.commit()
    return list_photos(session, parcours.id)


def _photo_changes(data) -> dict:
    """Colonnes à écrire pour un patch de photo, validé en entier (lève
    ParcoursError `photo-invalid`)."""
    data = data if isinstance(data, dict) else {}
    changes = {}
    if 'stopKey' in data:
        key = data['stopKey']
        if key is not None and (not isinstance(key, str) or not key
                                or len(key) > parcours_store.STOP_KEY_MAX_LENGTH):
            raise ParcoursError('photo-invalid')
        changes['stop_key'] = key
    for key in ('hidden', 'favorite'):
        if key in data:
            if not isinstance(data[key], bool):
                raise ParcoursError('photo-invalid')
            changes[key] = data[key]
    if 'caption' in data:
        caption = data['caption']
        if caption is None:
            caption = ''
        if not isinstance(caption, str):
            raise ParcoursError('photo-invalid')
        caption = ' '.join(caption.split())
        if len(caption) > CAPTION_MAX_LENGTH:
            raise ParcoursError('photo-invalid')
        changes['caption'] = caption or None
    if 'aspect' in data:
        if data['aspect'] not in ASPECTS:
            raise ParcoursError('photo-invalid')
        changes['aspect'] = None if data['aspect'] == 'original' else data['aspect']
    for key, column, bounds in (('focusX', 'focus_x', FOCUS_RANGE), ('focusY', 'focus_y', FOCUS_RANGE),
                                ('zoom', 'zoom', ZOOM_RANGE)):
        if key in data:
            changes[column] = _int_in(data[key], bounds)
    return changes


def _unlink(folder: Path, file: str) -> None:
    """Suppression au mieux : elle a lieu après le commit — la ligne est déjà
    hors base, un échec ne doit donc pas casser la réponse. Windows refuse de
    supprimer un fichier ouvert (WinError 32 — la photo est en cours d'envoi
    au navigateur) : le fichier reste orphelin, signalé au journal faute de
    balayage. FileNotFoundError reste silencieux : le but est atteint."""
    # « .part » : le reliquat d'un _write interrompu en pleine écriture,
    # jamais renommé — il part avec le reste.
    names = [file, thumb_name(file)]
    names += [name + '.part' for name in names]
    for name in names:
        try:
            (folder / name).unlink()
        except FileNotFoundError:
            pass
        except OSError:
            _log.exception('suppression impossible de %s', folder / name)


def delete_photo(session, parcours_id: int, photo_id: int) -> None:
    parcours = parcours_store.get(session, parcours_id)
    row = _get_photo(session, parcours.id, photo_id)
    file = row.file
    session.delete(row)
    parcours.updated_at = datetime.now()
    session.commit()
    _unlink(parcours_dir(parcours.id), file)


def delete_photos(session, parcours_id: int, ids) -> dict:
    """Suppression d'une sélection, tout ou rien → {photos, cameras}. Les
    fichiers partent après le commit."""
    parcours = parcours_store.get(session, parcours_id)
    rows = _photo_rows(session, parcours.id, ids)
    files = [row.file for row in rows]
    for row in rows:
        session.delete(row)
    parcours.updated_at = datetime.now()
    session.commit()
    folder = parcours_dir(parcours.id)
    for file in files:
        _unlink(folder, file)
    return list_photos(session, parcours.id)


def set_camera_offset(session, parcours_id: int, camera, offset) -> dict:
    """Décalage de l'horloge d'un appareil (minutes, null : l'efface) ;
    `camera` est sa clé (CAMERA_KEY_MAX_LENGTH)."""
    parcours = parcours_store.get(session, parcours_id)
    if not isinstance(camera, str) or not camera.strip() or len(camera) > CAMERA_KEY_MAX_LENGTH:
        raise ParcoursError('camera-invalid')
    row = session.query(ParcoursCamera).filter_by(parcours_id=parcours.id, camera=camera).one_or_none()
    if offset is None:
        if row is not None:
            session.delete(row)
    else:
        if isinstance(offset, bool) or not isinstance(offset, int) or abs(offset) > OFFSET_RANGE_MINUTES:
            raise ParcoursError('camera-invalid')
        if row is None:
            row = ParcoursCamera(parcours_id=parcours.id, camera=camera)
            session.add(row)
        row.offset_minutes = offset
    parcours.updated_at = datetime.now()
    session.commit()
    return list_photos(session, parcours.id)


def delete_all(session, parcours_id: int) -> None:
    """Lignes photos et appareils d'un parcours (sans commit) ; le dossier
    part après le commit, par `delete_files`."""
    session.query(ParcoursPhoto).filter_by(parcours_id=parcours_id).delete()
    session.query(ParcoursCamera).filter_by(parcours_id=parcours_id).delete()


def delete_files(parcours_id: int) -> None:
    """Dossier des photos d'un parcours supprimé : après le commit, pour ne
    pas laisser de lignes sans fichiers si celui-ci échoue."""
    shutil.rmtree(parcours_dir(parcours_id), ignore_errors=True)
