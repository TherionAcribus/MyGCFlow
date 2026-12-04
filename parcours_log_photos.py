"""Photos des logs Geocaching dans un parcours (MyGCFlow_Plan_Parcours.md,
§ 15.2).

Le favori « Mes logs », pour une demande de la page Parcours qui le veut,
relève dans le carnet de chaque cache les photos jointes aux logs du joueur :
seulement le nom du fichier sur le serveur d'images de geocaching.com
(`log_image`, alimenté par l'import des logs). Ce module les télécharge en
taille « large » et les range comme des photos du parcours.

Le site retire l'EXIF : ni heure, ni position. La photo garde son log, sa
cache et son jour (`gc_code`, `gc_log_id`, `log_date` de `parcours_photo`),
et le client la rattache à l'étape de sa cache (`matchPhotos`,
parcours_photos.mjs) : la trouvaille, ou le DNF, de ce jour-là.

Candidates : photos des logs DU JOUEUR, datés dans la plage du parcours, sur
une de ses caches (trouvailles, DNF si le parcours les inclut). Une photo
déjà téléchargée (même `gc_image`) n'est pas reprise ; supprimée du parcours,
elle redevient candidate.
"""

from __future__ import annotations

import logging
import os
import time
from datetime import datetime

import requests

import image_library
import log_store
import parcours_dataset
import parcours_photos
import parcours_store
from models import LogEvent, LogImage, ParcoursLogPhotoSkip, ParcoursPhoto
from parcours_routing import USER_AGENT
from parcours_store import ParcoursError

# Taille « large » du serveur d'images (≈ 1024 px) : assez pour la vidéo,
# légère à télécharger. Deux hôtes connus, essayés dans l'ordre (un 404 sur
# le premier passe au second). MYGCFLOW_GC_LOG_IMAGE_URL (gabarit avec
# {file}) les remplace — harnais e2e, qui ne doit jamais sortir du poste.
LOG_IMAGE_URLS = (
    'https://img.geocaching.com/cache/log/large/{file}',
    'https://imgcdn.geocaching.com/cache/log/large/{file}',
)
REQUEST_TIMEOUT_S = 20
_log = logging.getLogger(__name__)
# Pause entre deux téléchargements : un serveur d'images public, pas une
# course. Patchable par les tests.
DOWNLOAD_INTERVAL_S = 0.3


class LogPhotoUnavailable(Exception):
    """Image introuvable ou serveur injoignable (réessayable plus tard)."""


class LogPhotoMissing(LogPhotoUnavailable):
    """Image absente de tous les hôtes d'images (404 partout) : elle ne
    reviendra pas — le fichier porte un nom stable, une photo re-envoyée
    sur le site en aurait un autre."""


def _image_urls(file: str) -> list[str]:
    override = os.environ.get('MYGCFLOW_GC_LOG_IMAGE_URL')
    templates = (override,) if override else LOG_IMAGE_URLS
    return [template.format(file=file) for template in templates]


def fetch_log_image(file: str) -> bytes:
    """Octets de l'image d'un log ; lève LogPhotoUnavailable, ou
    InvalidImage('too_large') au-delà de la limite des photos."""
    outcomes = []
    for url in _image_urls(file):
        try:
            with requests.get(url, headers={'User-Agent': USER_AGENT},
                              timeout=REQUEST_TIMEOUT_S, stream=True) as response:
                if response.status_code == 404:
                    outcomes.append('404')
                    continue
                if response.status_code != 200:
                    outcomes.append(f'HTTP {response.status_code}')
                    continue
                limit = image_library.IMAGE_MAX_UPLOAD_BYTES
                chunks, size = [], 0
                for chunk in response.iter_content(64 * 1024):
                    size += len(chunk)
                    if size > limit:
                        raise image_library.InvalidImage('too_large')
                    chunks.append(chunk)
                return b''.join(chunks)
        except requests.RequestException as exc:
            outcomes.append(type(exc).__name__)
    # 404 sur chaque hôte : durable. Un mélange (un hôte injoignable, l'autre
    # en 404) reste réessayable — le premier peut encore la servir.
    if outcomes and all(outcome == '404' for outcome in outcomes):
        raise LogPhotoMissing('404')
    raise LogPhotoUnavailable((outcomes or ['indisponible'])[-1])


def candidates(session, parcours_id: int) -> list[dict]:
    """Photos des logs du joueur pour ce parcours, dans l'ordre des jours :
    [{file, name, logId, code, date}] (toutes, déjà téléchargées comprises)."""
    parcours = parcours_store.get(session, parcours_id)
    collection = log_store.get_collection(session)
    if collection is None or collection.account_user_id is None:
        return []
    codes = set(parcours_dataset.collect_codes(session, parcours.id)['codes'])
    if not codes:
        return []
    rows = session.query(LogImage.file, LogImage.name, LogImage.log_id, LogImage.gc_code,
                         LogEvent.log_date).join(
        LogEvent, (LogEvent.collection_id == LogImage.collection_id)
        & (LogEvent.log_id == LogImage.log_id)).filter(
        LogImage.collection_id == collection.id,
        LogEvent.author_id == collection.account_user_id,
        LogEvent.log_date >= parcours.date_start,
        LogEvent.log_date <= parcours.date_end,
    ).order_by(LogEvent.log_date, LogImage.log_id, LogImage.id)
    out, seen = [], set()
    for file, name, log_id, code, day in rows:
        if code not in codes or file.lower() in seen:
            continue
        seen.add(file.lower())
        out.append({'file': file, 'name': name, 'logId': log_id, 'code': code, 'date': day})
    return out


def _imported_files(session, parcours_id: int) -> set:
    """Fichiers de logs déjà traités : ceux des photos du parcours et leurs
    doublons de contenu (même image envoyée deux fois sur le site)."""
    files = set()
    for row in session.query(ParcoursPhoto).filter(
            ParcoursPhoto.parcours_id == parcours_id, ParcoursPhoto.gc_image.isnot(None)):
        files.add(row.gc_image.lower())
        files.update(f.lower() for f in parcours_photos.gc_duplicates(row))
    return files


def _skipped_files(session, parcours_id: int) -> set:
    """Fichiers de logs écartés pour ce parcours (durablement indisponibles)."""
    return {row.gc_image.lower() for row in session.query(ParcoursLogPhotoSkip)
            .filter_by(parcours_id=parcours_id)}


def _record_skip(session, parcours_id: int, file: str, reason: str) -> None:
    if file.lower() in _skipped_files(session, parcours_id):
        return
    session.add(ParcoursLogPhotoSkip(parcours_id=parcours_id, gc_image=file,
                                     reason=reason, created_at=datetime.now()))
    session.commit()


def status(session, parcours_id: int) -> dict:
    """{available, imported, missing, skipped} : photos des logs connues pour
    ce parcours, déjà dans le parcours, à télécharger, et écartées
    (durablement indisponibles — ni comptées ni retéléchargées)."""
    found = candidates(session, parcours_id)
    imported = _imported_files(session, parcours_id)
    skipped = _skipped_files(session, parcours_id)
    done = sum(1 for c in found if c['file'].lower() in imported)
    passed = sum(1 for c in found if c['file'].lower() in skipped)
    return {'available': len(found), 'imported': done, 'skipped': passed,
            'missing': len(found) - done - passed}


def import_photos(session, parcours_id: int, progress=None, should_stop=None) -> dict:
    """Télécharge les photos des logs pas encore dans le parcours →
    {imported, duplicates, failed, refused, full, total, status}.
    `progress(done, total)` suit l'avancement ; `should_stop()` arrête entre
    deux photos. Une image en échec — même sur une erreur imprévue, écrite
    au journal — n'arrête pas les autres ; le plafond de photos du parcours,
    si. `duplicates` : images identiques à une photo déjà là."""
    imported_files = _imported_files(session, parcours_id)
    skipped = _skipped_files(session, parcours_id)
    todo = [c for c in candidates(session, parcours_id)
            if c['file'].lower() not in imported_files and c['file'].lower() not in skipped]
    result = {'imported': 0, 'duplicates': 0, 'failed': 0, 'refused': 0, 'full': False,
              'total': len(todo)}
    for index, item in enumerate(todo):
        if should_stop and should_stop():
            break
        if progress:
            progress(index, len(todo))
        if index:
            time.sleep(DOWNLOAD_INTERVAL_S)
        try:
            data = fetch_log_image(item['file'])
            _photo, created = parcours_photos.save_photo(
                session, parcours_id, data, item['name'] or item['file'], origin={
                    'gc_image': item['file'], 'gc_log_id': item['logId'],
                    'gc_code': item['code'], 'log_date': item['date'],
                })
            result['imported' if created else 'duplicates'] += 1
        except LogPhotoMissing:
            _record_skip(session, parcours_id, item['file'], 'missing')
            result['failed'] += 1
        except LogPhotoUnavailable:
            result['failed'] += 1
        except image_library.InvalidImage:
            session.rollback()
            _record_skip(session, parcours_id, item['file'], 'refused')
            result['refused'] += 1
        except ParcoursError as exc:
            session.rollback()
            if exc.code == 'photos-full':
                result['full'] = True
                break
            raise
        except Exception:  # noqa: BLE001 — une photo ne doit pas arrêter les autres
            session.rollback()
            _log.exception("Photo de log %s non enregistrée", item['file'])
            result['failed'] += 1
    if progress:
        progress(len(todo), len(todo))
    result['status'] = status(session, parcours_id)
    return result
