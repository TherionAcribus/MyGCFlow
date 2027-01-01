"""Page « Parcours » : une journée ou des vacances rejouées cache par cache
(MyGCFlow_Plan_Parcours.md).

Page /parcours (même interface que les autres modes, onglet Données propre)
et API des parcours enregistrés : liste, création, modification,
suppression, entrées de la reconstruction (`parcours_dataset`) et
ajustements manuels (rang, heure, journée, exclusion, lieux et bases).
"""

from contextlib import nullcontext

from flask import Blueprint, abort, current_app, jsonify, request, send_file
from flask_babel import force_locale, gettext as _

import elevation
import gps_tracks
import gps_visits
import image_library
import parcours_dataset
import parcours_export
import parcours_log_photos
import parcours_photos
import parcours_routing
import parcours_store as store
import parcours_suggest
import parcours_planned
import parcours_tracks
import parcours_weather
from settings_manager import get_settings_manager
from extensions import db
from localization import get_locale
from task_manager import TaskAlreadyRunning, task_manager
from . import gc_logs
from . import labs as labs_api
from .core import render_app_page

parcours_bp = Blueprint('parcours', __name__)


def _store_error(exc: store.ParcoursError):
    # Toute erreur de l'API annule la transaction : un appelant qui a
    # échoué après session.add/flush ne laisse rien en attente.
    db.session.rollback()
    messages = {
        'not-found': (_('Parcours introuvable'), 404),
        'name-empty': (_('Le nom du parcours est obligatoire'), 400),
        'name-too-long': (_('Le nom du parcours est trop long (%(max)s caractères au plus)',
                            max=store.NAME_MAX_LENGTH), 400),
        'date-invalid': (_('Date invalide'), 400),
        'range-reversed': (_('La date de fin précède la date de début'), 400),
        'range-too-long': (_('Un parcours couvre %(max)s jours au plus', max=store.MAX_DAYS), 400),
        'time-invalid': (_('Heure invalide (HH:MM attendu)'), 400),
        'day-out-of-range': (_('Cette journée est hors du parcours'), 400),
        'override-invalid': (_('Ajustement invalide'), 400),
        'place-invalid': (_('Lieu invalide'), 400),
        'place-not-found': (_('Lieu introuvable'), 404),
        'cache-code-invalid': (_('Code GC invalide (GC suivi de lettres et de chiffres)'), 400),
        'cache-name-empty': (_('Indiquez le nom ou le code GC de la géocache'), 400),
        'photo-not-found': (_('Photo introuvable'), 404),
        'photo-invalid': (_('Rattachement invalide'), 400),
        'photos-full': (_('Un parcours garde %(max)s photos au plus', max=parcours_photos.MAX_PHOTOS), 400),
        'camera-invalid': (_("Décalage d'horloge invalide"), 400),
        'utc-offset-invalid': (_('Décalage UTC invalide (de −12 h à +14 h)'), 400),
        'soft-mode-invalid': (_('Mode de déplacement invalide (à pied ou à vélo)'), 400),
        'tracks-full': (_('Un parcours garde %(max)s traces au plus', max=parcours_tracks.MAX_TRACKS), 400),
        'track-not-found': (_('Trace introuvable'), 404),
        'track-cut-invalid': (_('Coupe invalide : choisissez un début et une fin dans la trace'), 400),
        'track-cut-empty': (_('Il ne resterait rien de la trace : supprimez-la plutôt'), 400),
        'planned-full': (_('Un parcours garde %(max)s tracés prévus au plus', max=parcours_planned.MAX_PLANNED), 400),
        'planned-not-found': (_('Tracé prévu introuvable'), 404),
        'json-invalid': (_('Corps de la requête invalide'), 400),
        'import-invalid': (_('Ce fichier n\'est pas un export de parcours valide'), 400),
        'import-io': (_('Écriture impossible pendant l’import (espace disque ?) : rien n’a été importé'), 500),
        'import-version': (_('Cet export vient d’une version plus récente de l’application : mettez MyGCFlow à jour pour l’importer'), 400),
        'out-of-range': (_('La nouvelle plage laisse des lieux ou des étapes déplacées dehors'), 409),
    }
    message, code = messages.get(exc.code, (str(exc), 400))
    return jsonify({'success': False, 'error': exc.code, 'message': message, **exc.detail}), code


@parcours_bp.errorhandler(store.ParcoursError)
def _store_error_escaped(exc):
    """Filet pour les erreurs levées hors des try — la lecture du corps
    JSON en tête de route, avant tout try. Même réponse que _store_error."""
    return _store_error(exc)


def _json_body() -> dict:
    """Corps JSON de la requête : {} s'il est absent ou vide. Un JSON
    valide mais non-objet (liste, texte, nombre) est une erreur client —
    sans ce contrôle, le .get() suivant partait en erreur 500."""
    data = request.get_json(silent=True)
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise store.ParcoursError('json-invalid')
    return data


@parcours_bp.route('/parcours')
def parcours_page():
    return render_app_page('parcours')


@parcours_bp.route('/api/parcours', methods=['GET'])
def list_parcours():
    # Centre habituel des trouvailles : repère du client pour signaler un
    # fuseau « ordinateur » probablement faux sur un parcours lointain. Le
    # relevé des journées sert aussi aux suggestions, renvoyées avec la
    # liste — le second appel qui le recalculait disparaît (« … et N
    # autres » garde /suggestions, limit=0).
    days = parcours_suggest.find_days(db.session)
    home = parcours_suggest.home_center(days)
    rows = store.list_parcours(db.session)
    sug = parcours_suggest.suggestions(db.session, rows, max_days=store.MAX_DAYS, days=days)
    return jsonify({
        'parcours': rows,
        'finds': parcours_dataset.finds_extent(db.session),
        'maxDays': store.MAX_DAYS,
        'home': {'lat': home[0], 'lon': home[1]} if home else None,
        'suggestions': sug['suggestions'],
        'suggestionsTotal': sug['total'],
    })


@parcours_bp.route('/api/parcours/suggestions', methods=['GET'])
def parcours_suggestions():
    """Séjours et grosses journées tirés des trouvailles (lot 7), hors plages
    déjà enregistrées."""
    limit = request.args.get('limit', default=parcours_suggest.LIMIT, type=int)
    if limit <= 0:
        limit = None
    return jsonify(parcours_suggest.suggestions(
        db.session, store.list_parcours(db.session),
        max_days=store.MAX_DAYS, limit=limit))


@parcours_bp.route('/api/parcours', methods=['POST'])
def create_parcours():
    try:
        row = store.create(db.session, _json_body())
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'parcours': store.to_dict(row)}), 201


@parcours_bp.route('/api/parcours/<int:parcours_id>', methods=['GET'])
def get_parcours(parcours_id):
    try:
        row = store.get(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'parcours': store.to_dict(row)})


@parcours_bp.route('/api/parcours/<int:parcours_id>', methods=['PATCH'])
def update_parcours(parcours_id):
    try:
        row = store.update(db.session, parcours_id, _json_body())
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'parcours': store.to_dict(row)})


@parcours_bp.route('/api/parcours/<int:parcours_id>', methods=['DELETE'])
def delete_parcours(parcours_id):
    try:
        store.delete(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    # Sa demande de collecte mourrait avec lui : elle resterait servie au
    # favori jusqu'à expiration.
    current = gc_logs.current_collect_request()
    if current is not None and current.get('parcours_id') == parcours_id:
        gc_logs.clear_collect_request(current['id'])
    current = labs_api.current_labs_request()
    if current is not None and current.get('parcours_id') == parcours_id:
        labs_api.clear_labs_request(current['id'])
    return jsonify({'success': True})


@parcours_bp.route('/api/parcours/<int:parcours_id>/duplicate', methods=['POST'])
def duplicate_parcours(parcours_id):
    """Copie sélection, ajustements et lieux ; pas les photos ni les traces."""
    try:
        row = store.duplicate(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'parcours': store.to_dict(row)}), 201


@parcours_bp.route('/api/parcours/<int:parcours_id>/export')
def export_parcours(parcours_id):
    try:
        return jsonify(store.export_payload(db.session, parcours_id))
    except store.ParcoursError as exc:
        return _store_error(exc)


@parcours_bp.route('/api/parcours/<int:parcours_id>/export.zip')
def export_parcours_zip(parcours_id):
    """Sauvegarde complète : document JSON enrichi, photos et traces."""
    try:
        archive = parcours_export.export_zip(db.session, parcours_id)
        parcours = store.get(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return send_file(archive, mimetype='application/zip', as_attachment=True,
                     download_name=f'parcours-{parcours_export.slug(parcours.name)}.zip')


@parcours_bp.route('/api/parcours/import', methods=['POST'])
def import_parcours():
    # Deux formes : multipart champ `archive` (zip « Exporter tout », photos
    # et traces reprises au mieux avec rapport `skipped`) ou document JSON.
    upload = request.files.get('archive') if request.files else None
    try:
        if upload is not None:
            row, report = parcours_export.import_zip(db.session, upload.stream)
            return jsonify({'success': True, 'parcours': store.to_dict(row), **report,
                            **store.import_feedback(db.session, row)}), 201
        row = store.import_parcours(db.session, _json_body())
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'parcours': store.to_dict(row),
                    **store.import_feedback(db.session, row)}), 201


@parcours_bp.route('/api/parcours/<int:parcours_id>/inputs', methods=['GET'])
def parcours_inputs(parcours_id):
    try:
        # Ajustements d'un lieu supprimé : gardés pour « Annuler », mais la
        # pile d'annulation ne survit pas à l'ouverture du parcours — ce
        # chargement est le moment de les purger (plafond, exports).
        store.purge_orphan_place_overrides(db.session, parcours_id)
        payload = parcours_dataset.build_inputs(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify(payload)


@parcours_bp.route('/api/parcours/<int:parcours_id>/adjustments', methods=['GET'])
def parcours_adjustments(parcours_id):
    # Relecture légère après un geste : pas de journées ni de parkings
    # reconstruits, et les points GPS des traces ne partent qu'à la demande
    # (envoi ou retrait d'une trace).
    try:
        payload = store.adjustments(db.session, parcours_id,
                                    with_tracks=request.args.get('tracks') in ('1', 'true'))
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, **payload})


# --- Compléter depuis geocaching.com (§ 15.3 du plan) ----------------------------
#
# La page pose une demande de collecte limitée aux caches du parcours ; le
# favori « Mes logs » la lit dans /api/logs/receive/state (blueprints/gc_logs.py).

def _collect_state(parcours_id: int) -> dict:
    codes = parcours_dataset.collect_codes(db.session, parcours_id)
    current = gc_logs.current_collect_request()
    mine = current is not None and current.get('parcours_id') == parcours_id
    return {
        'success': True,
        'total': len(codes['codes']),
        'unread': len(codes['unread']),
        'max': gc_logs.MAX_COLLECT_CODES,
        'request': ({'id': current['id'], 'count': len(current['codes']),
                     'photos': bool(current.get('photos')),
                     'created_at': current['created_at']} if mine else None),
        # Demande d'un autre parcours en attente : la nouvelle la remplacera.
        'otherRequest': current.get('label') if current is not None and not mine else None,
        'bookmarklet': bool(get_settings_manager().get_app_settings().logs_receive_token),
        # Photos des logs du joueur relevées par le favori pour ce parcours :
        # connues, déjà dans le parcours, à télécharger (et la tâche en cours).
        'logPhotos': {**parcours_log_photos.status(db.session, parcours_id),
                      'task': _log_photos_task(parcours_id)},
    }


# --- Photos des logs (§ 15.2) ------------------------------------------------------
#
# Une tâche de fond par parcours, une seule à la fois pour toute
# l'application : le serveur d'images n'a pas à recevoir deux rafales.

TASK_TYPE_LOG_PHOTOS = 'parcours_log_photos'
_log_photos_parcours = {}     # id de tâche → parcours


def _log_photos_task(parcours_id: int) -> str | None:
    active = task_manager.get_active(TASK_TYPE_LOG_PHOTOS)
    return active.id if active is not None and _log_photos_parcours.get(active.id) == parcours_id else None


def run_log_photos_task(status, app, parcours_id: int, locale=None):
    with app.app_context():
        with force_locale(locale) if locale else nullcontext():
            try:
                def progress(done, total):
                    status.set_progress(100 * done / total if total else 100,
                                        _("Photos de vos logs : %(done)s / %(total)s", done=done, total=total))
                status.set_result(parcours_log_photos.import_photos(
                    db.session, parcours_id, progress=progress,
                    should_stop=lambda: status.cancel_requested))
            except Exception as exc:  # noqa: BLE001 — toute erreur doit passer en failed
                db.session.rollback()
                current_app.logger.exception("Photos des logs du parcours %s", parcours_id)
                status.fail(exc)
            finally:
                db.session.remove()


@parcours_bp.route('/api/parcours/<int:parcours_id>/log-photos', methods=['POST'])
def import_log_photos(parcours_id):
    try:
        state = parcours_log_photos.status(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    if not state['missing']:
        return jsonify({'success': False, 'message': _('Aucune photo de log à récupérer')}), 400
    try:
        task = task_manager.submit(TASK_TYPE_LOG_PHOTOS, run_log_photos_task,
                                   current_app._get_current_object(), parcours_id, get_locale(),
                                   exclusive=True)
    except TaskAlreadyRunning:
        return jsonify({'success': False, 'message': _('Des photos de logs sont déjà en cours de récupération')}), 409
    _log_photos_parcours[task.id] = parcours_id
    return jsonify({'success': True, 'task_id': task.id, 'state': task.state, **state}), 202


@parcours_bp.route('/api/parcours/<int:parcours_id>/collect', methods=['GET'])
def parcours_collect_state(parcours_id):
    try:
        return jsonify(_collect_state(parcours_id))
    except store.ParcoursError as exc:
        return _store_error(exc)


@parcours_bp.route('/api/parcours/<int:parcours_id>/collect', methods=['POST'])
def parcours_collect_request(parcours_id):
    body = _json_body()
    mode = body.get('mode', 'unread')
    if mode not in ('unread', 'all'):
        return jsonify({'success': False, 'message': _('Choix de caches invalide')}), 400
    photos = body.get('photos', False)
    if not isinstance(photos, bool):
        return jsonify({'success': False, 'message': _('Choix des photos invalide')}), 400
    try:
        parcours = store.get(db.session, parcours_id)
        codes = parcours_dataset.collect_codes(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    chosen = codes['unread'] if mode == 'unread' else codes['codes']
    if not chosen:
        return jsonify({'success': False, 'message': _('Aucune cache à relire')}), 400
    if len(chosen) > gc_logs.MAX_COLLECT_CODES:
        return jsonify({'success': False, 'message': _(
            '%(count)s caches à relire : le favori en lit %(max)s au plus par collecte',
            count=len(chosen), max=gc_logs.MAX_COLLECT_CODES)}), 400
    gc_logs.save_collect_request(parcours.name, chosen, parcours_id=parcours_id, photos=photos)
    return jsonify(_collect_state(parcours_id))


@parcours_bp.route('/api/parcours/<int:parcours_id>/collect', methods=['DELETE'])
def parcours_collect_cancel(parcours_id):
    current = gc_logs.current_collect_request()
    if current is not None and current.get('parcours_id') == parcours_id:
        gc_logs.clear_collect_request(current['id'])
    try:
        return jsonify(_collect_state(parcours_id))
    except store.ParcoursError as exc:
        return _store_error(exc)


# --- Adventure Lab des dates du parcours ----------------------------------------
#
# La page pose une demande de collecte limitée aux dates du parcours ; le
# favori « Lab Caches » la lit dans /api/labs/receive/state
# (blueprints/labs.py) et n'envoie que les étapes trouvées à ces dates.

def _labs_state(parcours_id: int) -> dict:
    parcours = store.get(db.session, parcours_id)
    day_range = (parcours.date_start, parcours.date_end)
    current = labs_api.current_labs_request()
    mine = current is not None and current.get('parcours_id') == parcours_id
    return {
        'success': True,
        'include_labs': bool(parcours.include_labs),
        'date_start': parcours.date_start.isoformat(),
        'date_end': parcours.date_end.isoformat(),
        **labs_api.range_status(db.session, day_range),
        'request': ({'id': current['id'], 'fetch_coords': bool(current.get('fetch_coords')),
                     'created_at': current['created_at']} if mine else None),
        # Demande d'un autre parcours en attente : la nouvelle la remplacera.
        'otherRequest': current.get('label') if current is not None and not mine else None,
    }


@parcours_bp.route('/api/parcours/<int:parcours_id>/labs', methods=['GET'])
def parcours_labs_state(parcours_id):
    try:
        return jsonify(_labs_state(parcours_id))
    except store.ParcoursError as exc:
        return _store_error(exc)


@parcours_bp.route('/api/parcours/<int:parcours_id>/labs/collect', methods=['POST'])
def parcours_labs_request(parcours_id):
    body = _json_body()
    fetch_coords = body.get('fetch_coords', True)
    if not isinstance(fetch_coords, bool):
        return jsonify({'success': False, 'message': _('Choix des positions invalide')}), 400
    try:
        parcours = store.get(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    labs_api.save_labs_request(parcours.name, parcours.date_start, parcours.date_end,
                               parcours_id=parcours_id, fetch_coords=fetch_coords)
    return jsonify(_labs_state(parcours_id))


@parcours_bp.route('/api/parcours/<int:parcours_id>/labs/collect', methods=['DELETE'])
def parcours_labs_cancel(parcours_id):
    current = labs_api.current_labs_request()
    if current is not None and current.get('parcours_id') == parcours_id:
        labs_api.clear_labs_request(current['id'])
    try:
        return jsonify(_labs_state(parcours_id))
    except store.ParcoursError as exc:
        return _store_error(exc)


# --- Ajustements manuels (lot 3) ------------------------------------------------

@parcours_bp.route('/api/parcours/<int:parcours_id>/overrides', methods=['PATCH'])
def patch_overrides(parcours_id):
    data = _json_body()
    try:
        payload = store.patch_overrides(db.session, parcours_id, data.get('overrides'))
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, **payload})


@parcours_bp.route('/api/parcours/<int:parcours_id>/overrides', methods=['DELETE'])
def clear_overrides(parcours_id):
    try:
        payload = store.clear_overrides(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, **payload})


@parcours_bp.route('/api/parcours/<int:parcours_id>/places', methods=['POST'])
def create_place(parcours_id):
    try:
        place = store.create_place(db.session, parcours_id, _json_body())
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'place': place}), 201


@parcours_bp.route('/api/parcours/cache-lookup', methods=['GET'])
def lookup_cache():
    """Ce que la base locale sait d'un code GC (My Finds, fiches lues par le
    favori) : pré-remplit l'ajout d'une géocache à la main."""
    try:
        cache = store.lookup_cache(db.session, request.args.get('code'))
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'cache': cache})


@parcours_bp.route('/api/parcours/<int:parcours_id>/places/<int:place_id>', methods=['PATCH'])
def update_place(parcours_id, place_id):
    try:
        place = store.update_place(db.session, parcours_id, place_id, _json_body())
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'place': place})


@parcours_bp.route('/api/parcours/<int:parcours_id>/places/<int:place_id>', methods=['DELETE'])
def delete_place(parcours_id, place_id):
    try:
        store.delete_place(db.session, parcours_id, place_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True})


# --- Photos (lot 4) ----------------------------------------------------------------

def _photo_refused(reason):
    if reason == 'too_large':
        message = _("Photo trop lourde : %(max)d Mo au maximum.",
                    max=image_library.IMAGE_MAX_UPLOAD_BYTES // (1024 * 1024))
    elif reason == 'format':
        message = _("Format non pris en charge : JPEG, PNG, WebP, GIF ou HEIC.")
    elif reason == 'too_many_pixels':
        message = _("Image trop grande (dimensions démesurées).")
    else:
        message = _("Ce fichier n'est pas une image lisible.")
    status = 413 if reason == 'too_large' else 415 if reason == 'format' else 400
    return jsonify({'success': False, 'error': 'photo-refused', 'reason': reason, 'message': message}), status


@parcours_bp.route('/api/parcours/<int:parcours_id>/photos', methods=['POST'])
def upload_photo(parcours_id):
    upload = request.files.get('photo') if request.files else None
    if upload is None:
        return jsonify({'success': False, 'error': 'photo-refused', 'message': _("Aucune photo fournie")}), 400
    # Lecture bornée : un fichier démesuré n'est jamais chargé en entier.
    data = upload.stream.read(image_library.IMAGE_MAX_UPLOAD_BYTES + 1)
    try:
        photo, created = parcours_photos.save_photo(db.session, parcours_id, data, upload.filename or '')
    except image_library.InvalidImage as exc:
        db.session.rollback()
        return _photo_refused(exc.reason)
    except store.ParcoursError as exc:
        return _store_error(exc)
    payload = {'success': True, 'photo': photo}
    if not created:
        payload['duplicate'] = True
    return jsonify(payload), 201


def _send_photo(parcours_id, photo_id, thumb):
    try:
        path = parcours_photos.photo_path(db.session, parcours_id, photo_id, thumb=thumb)
    except store.ParcoursError:
        abort(404)
    if not path.is_file():
        abort(404)
    # Contenu immuable (le nom est l'empreinte du fichier normalisé).
    response = send_file(path, max_age=7 * 24 * 3600)
    response.headers['Cache-Control'] = 'public, max-age=604800, immutable'
    return response


@parcours_bp.route('/api/parcours/<int:parcours_id>/photos/<int:photo_id>/file', methods=['GET'])
def photo_file(parcours_id, photo_id):
    return _send_photo(parcours_id, photo_id, thumb=False)


@parcours_bp.route('/api/parcours/<int:parcours_id>/photos/<int:photo_id>/thumb', methods=['GET'])
def photo_thumb(parcours_id, photo_id):
    return _send_photo(parcours_id, photo_id, thumb=True)


@parcours_bp.route('/api/parcours/<int:parcours_id>/photos/<int:photo_id>', methods=['PATCH'])
def update_photo(parcours_id, photo_id):
    try:
        photo = parcours_photos.update_photo(db.session, parcours_id, photo_id, _json_body())
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'photo': photo})


@parcours_bp.route('/api/parcours/<int:parcours_id>/photos/<int:photo_id>', methods=['DELETE'])
def delete_photo(parcours_id, photo_id):
    try:
        parcours_photos.delete_photo(db.session, parcours_id, photo_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True})


# Sélection de plusieurs photos (onglet Photos) : {ids, changes} ou {ids},
# tout ou rien ; réponse {photos, cameras} comme /inputs.
@parcours_bp.route('/api/parcours/<int:parcours_id>/photos', methods=['PATCH'])
def update_photos(parcours_id):
    data = _json_body()
    try:
        payload = parcours_photos.update_photos(db.session, parcours_id, data.get('ids'), data.get('changes'))
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, **payload})


# Ordre des photos d'une étape (glisser dans la grille de l'onglet Photos) :
# {stopKey, ids, link?} ; réponse {photos, cameras} comme /inputs.
@parcours_bp.route('/api/parcours/<int:parcours_id>/photos/order', methods=['PUT'])
def order_photos(parcours_id):
    data = _json_body()
    try:
        payload = parcours_photos.order_photos(db.session, parcours_id, data.get('stopKey'),
                                               data.get('ids'), data.get('link'))
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, **payload})


@parcours_bp.route('/api/parcours/<int:parcours_id>/photos/delete', methods=['POST'])
def delete_photos(parcours_id):
    data = _json_body()
    try:
        payload = parcours_photos.delete_photos(db.session, parcours_id, data.get('ids'))
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, **payload})


@parcours_bp.route('/api/parcours/<int:parcours_id>/cameras', methods=['PUT'])
def set_camera(parcours_id):
    data = _json_body()
    try:
        payload = parcours_photos.set_camera_offset(db.session, parcours_id, data.get('camera'),
                                                    data.get('offsetMinutes'))
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, **payload})


# --- Traces GPS (lot 5) --------------------------------------------------------------

def _track_refused(reason):
    if reason == 'too_large':
        message = _("Trace trop lourde : %(max)d Mo au maximum.",
                    max=parcours_tracks.MAX_TRACK_BYTES // (1024 * 1024))
    elif reason == 'no_time':
        message = _("Cette trace n'a aucun point horodaté : impossible d'en tirer des heures.")
    elif reason == 'empty':
        message = _("Ce fichier GPX ne contient ni trace ni route.")
    elif reason == 'waypoints':
        message = _("Ce fichier contient des géocaches (waypoints), pas une trace : "
                    "il s'importe depuis l'onglet Données de « Mes Géocaches ».")
    else:
        message = _("Ce fichier n'est pas une trace GPX lisible.")
    status = 413 if reason == 'too_large' else 400
    return jsonify({'success': False, 'error': 'track-refused', 'reason': reason, 'message': message}), status


@parcours_bp.route('/api/parcours/<int:parcours_id>/tracks', methods=['POST'])
def upload_track(parcours_id):
    upload = request.files.get('track') if request.files else None
    if upload is None:
        return jsonify({'success': False, 'error': 'track-refused', 'message': _("Aucune trace fournie")}), 400
    data = upload.stream.read(parcours_tracks.MAX_TRACK_BYTES + 1)
    try:
        track, created = parcours_tracks.save_track(db.session, parcours_id, data, upload.filename or '')
    except parcours_tracks.InvalidTrack as exc:
        db.session.rollback()
        # Aucun point horodaté (export Visorando, IGN Rando… : des points de
        # trace ou de route sans heures, souvent avec des waypoints) : c'est
        # un tracé prévu. Un seul bouton, un seul dépôt pour les deux.
        if exc.reason not in ('no_time', 'waypoints'):
            return _track_refused(exc.reason)
        try:
            planned, created = parcours_planned.save_planned(db.session, parcours_id, data,
                                                             upload.filename or '')
        except parcours_tracks.InvalidTrack as planned_exc:
            db.session.rollback()
            # Ni trace ni route : le refus de la trace (waypoints seuls =
            # fichier de géocaches) reste le plus parlant.
            return _track_refused(exc.reason if planned_exc.reason == 'waypoints' else planned_exc.reason)
        except store.ParcoursError as store_exc:
            return _store_error(store_exc)
        payload = {'success': True, 'planned': planned, 'kind': 'planned'}
        if not created:
            payload['duplicate'] = True
        return jsonify(payload), 201
    except store.ParcoursError as exc:
        return _store_error(exc)
    payload = {'success': True, 'track': track, 'kind': 'track'}
    if not created:
        payload['duplicate'] = True
    return jsonify(payload), 201


@parcours_bp.route('/api/parcours/<int:parcours_id>/tracks/<int:track_id>', methods=['DELETE'])
def delete_track(parcours_id, track_id):
    try:
        parcours_tracks.delete_track(db.session, parcours_id, track_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True})


@parcours_bp.route('/api/parcours/<int:parcours_id>/tracks/<int:track_id>/cut', methods=['POST'])
def cut_track(parcours_id, track_id):
    """Raccourcir une trace : {start, end (secondes UTC), mode: 'keep' |
    'remove'} — garder ou retirer cet intervalle —, ou {ops: [...]}, une
    suite de telles coupes appliquées dans l'ordre en une écriture."""
    body = _json_body()
    ops = body.get('ops') if 'ops' in body else [body]
    try:
        track = parcours_tracks.cut_track(db.session, parcours_id, track_id, ops)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'track': track})


@parcours_bp.route('/api/parcours/<int:parcours_id>/tracks/<int:track_id>/restore', methods=['POST'])
def restore_track(parcours_id, track_id):
    """Rétablir la trace complète, telle qu'importée."""
    try:
        track = parcours_tracks.restore_track(db.session, parcours_id, track_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True, 'track': track})


@parcours_bp.route('/api/parcours/<int:parcours_id>/planned/<int:planned_id>', methods=['DELETE'])
def delete_planned(parcours_id, planned_id):
    try:
        parcours_planned.delete_planned(db.session, parcours_id, planned_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    return jsonify({'success': True})


# --- Visites du GPS (gps_visits.py) ----------------------------------------------------

def _gps_refused(reason):
    db.session.rollback()
    messages = {
        'too_large': _("Ce fichier est trop gros pour être un journal de GPS"),
        'not_visits': _("Ce fichier n'est pas un journal de visites Garmin (geocache_visits.txt)"),
    }
    return jsonify({'success': False, 'error': 'gps-refused', 'reason': reason,
                    'message': messages.get(reason, _("Fichier refusé"))}), 400


@parcours_bp.route('/api/parcours/gps', methods=['GET'])
def gps_status():
    """GPS Garmin branchés (journal des visites présent) et visites gardées."""
    return jsonify({'success': True, 'devices': gps_visits.find_devices(),
                    **gps_visits.status(db.session)})


TASK_TYPE_GPS_IMPORT = 'parcours_gps_import'


def run_gps_import_task(status, app, visits, device_name, locale=None):
    """Recherche des caches à situer dans les fichiers du GPS, puis écriture
    des visites. Étapes et fichier en cours dans le message de la tâche
    (`/tasks/<id>`) : la page les affiche, la lecture ne paraît pas figée.
    « Arrêter » (annulation coopérative) écourte la recherche seulement —
    les visites sont toujours enregistrées, avec les caches déjà situées."""
    with app.app_context():
        with force_locale(locale) if locale else nullcontext():
            try:
                wanted = {'count': 0}

                def stage(name, value):
                    if name == 'locate':
                        wanted['count'] = value
                        status.set_progress(5, _("%(count)s caches à situer dans les fichiers du GPS",
                                                 count=value) if value else _("Toutes les caches sont déjà situées"))
                    elif name == 'save':
                        status.set_progress(95, _("Enregistrement de %(count)s visites…", count=value))

                def progress(fraction, file_name, index, total, found, needed):
                    if file_name is None:
                        return
                    status.set_progress(5 + 90 * fraction, _(
                        "Fichier %(index)s sur %(total)s : %(file)s · %(found)s / %(needed)s caches situées",
                        index=index, total=total, file=file_name, found=found, needed=needed))

                def lookup(codes):
                    return gps_visits.lookup_on_devices(
                        codes, progress=progress, should_stop=lambda: status.cancel_requested)

                report = gps_visits.import_visits(db.session, visits, device=device_name,
                                                  lookup=lookup, stage=stage)
                report['stopped'] = bool(status.cancel_requested) and report['unlocated'] > 0
                db.session.commit()
                status.set_result({'report': report, **gps_visits.status(db.session)})
            except Exception as exc:  # noqa: BLE001 — toute erreur doit passer en failed
                db.session.rollback()
                current_app.logger.exception("Import des visites du GPS")
                status.fail(exc)
            finally:
                db.session.remove()


@parcours_bp.route('/api/parcours/gps/import', methods=['POST'])
def gps_import():
    """Import du journal d'un GPS branché `{device}` (racine rendue par
    `GET /api/parcours/gps`), ou d'un fichier envoyé (multipart, champ
    `visits`). Le journal est lu et vérifié tout de suite (refus immédiat
    d'un mauvais fichier) ; la recherche des caches à situer dans les
    GPX/GGZ des GPS branchés et l'écriture passent en tâche de fond :
    202 `{task_id, visits, finds, dnf, device}`, résultat
    `{report, count, first, last}` sur `/tasks/<id>`."""
    upload = request.files.get('visits') if request.files else None
    device_name = None
    try:
        if upload is not None:
            data = upload.stream.read(gps_visits.MAX_VISITS_BYTES + 1)
        else:
            body = _json_body()
            device_id = body.get('device')
            if not isinstance(device_id, str) or not device_id:
                return jsonify({'success': False, 'error': 'gps-not-found',
                                'message': _("Aucun GPS indiqué")}), 400
            data, device = gps_visits.read_device(device_id)
            device_name = device['name']
        visits = gps_visits.parse_visits(data)
    except gps_visits.DeviceNotFound:
        return jsonify({'success': False, 'error': 'gps-not-found',
                        'message': _("GPS introuvable : est-il toujours branché ?")}), 404
    except gps_visits.InvalidVisits as exc:
        return _gps_refused(exc.reason)
    except OSError:
        return jsonify({'success': False, 'error': 'gps-unreadable',
                        'message': _("Lecture du GPS impossible : rebranchez-le puis réessayez")}), 500
    try:
        task = task_manager.submit(TASK_TYPE_GPS_IMPORT, run_gps_import_task,
                                   current_app._get_current_object(), visits, device_name, get_locale(),
                                   exclusive=True)
    except TaskAlreadyRunning:
        return jsonify({'success': False, 'error': 'gps-busy',
                        'message': _("Une lecture du GPS est déjà en cours")}), 409
    return jsonify({
        'success': True, 'task_id': task.id, 'state': task.state, 'device': device_name,
        'visits': len(visits),
        'finds': sum(1 for v in visits if v['category'] == gps_visits.CATEGORY_FIND),
        'dnf': sum(1 for v in visits if v['category'] == gps_visits.CATEGORY_DNF),
    }), 202


@parcours_bp.route('/api/parcours/gps/visits', methods=['DELETE'])
def gps_clear():
    """Oublie toutes les visites lues sur les GPS (tous parcours)."""
    removed = gps_visits.clear(db.session)
    db.session.commit()
    return jsonify({'success': True, 'removed': removed, **gps_visits.status(db.session)})


# --- Traces du GPS (gps_tracks.py) -------------------------------------------------------

TASK_TYPE_GPS_TRACKS = 'parcours_gps_tracks'


@parcours_bp.route('/api/parcours/<int:parcours_id>/gps-tracks', methods=['GET'])
def gps_tracks_candidates(parcours_id):
    """Traces des GPS branchés qui touchent les journées du parcours."""
    try:
        return jsonify({'success': True, **gps_tracks.candidates(db.session, parcours_id)})
    except store.ParcoursError as exc:
        return _store_error(exc)


def run_gps_tracks_task(status, app, parcours_id, ids, locale=None):
    with app.app_context():
        with force_locale(locale) if locale else nullcontext():
            try:
                def progress(index, total, file_name):
                    status.set_progress(100 * (index - 1) / total, _(
                        "Trace %(index)s sur %(total)s : %(file)s", index=index, total=total, file=file_name))

                status.set_result(gps_tracks.import_tracks(
                    db.session, parcours_id, ids, progress=progress,
                    should_stop=lambda: status.cancel_requested))
            except Exception as exc:  # noqa: BLE001 — toute erreur doit passer en failed
                db.session.rollback()
                current_app.logger.exception("Traces du GPS du parcours %s", parcours_id)
                status.fail(_('Un parcours garde %(max)s traces au plus', max=parcours_tracks.MAX_TRACKS)
                            if isinstance(exc, store.ParcoursError) and exc.code == 'tracks-full' else exc)
            finally:
                db.session.remove()


@parcours_bp.route('/api/parcours/<int:parcours_id>/gps-tracks', methods=['POST'])
def gps_tracks_import(parcours_id):
    """Ajoute au parcours les traces `{ids}` du GPS (identifiants rendus par
    la route GET), recadrées sur ses journées — tâche de fond (202
    `{task_id}`), bilan sur `/tasks/<id>`."""
    body = _json_body()
    ids = body.get('ids')
    if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids):
        return jsonify({'success': False, 'error': 'gps-tracks-invalid',
                        'message': _("Aucune trace choisie")}), 400
    try:
        store.get(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    try:
        task = task_manager.submit(TASK_TYPE_GPS_TRACKS, run_gps_tracks_task,
                                   current_app._get_current_object(), parcours_id, ids[:100], get_locale(),
                                   exclusive=True)
    except TaskAlreadyRunning:
        return jsonify({'success': False, 'error': 'gps-busy',
                        'message': _("Une lecture du GPS est déjà en cours")}), 409
    return jsonify({'success': True, 'task_id': task.id, 'state': task.state}), 202


# --- Itinéraires (lot 6) -------------------------------------------------------------

_ROUTING_MESSAGES = {
    'unavailable': lambda: _("Service d'itinéraires injoignable : trajets en ligne droite."),
    'quota': lambda: _("Le service d'itinéraires limite les requêtes : réessayez plus tard."),
    'key': lambda: _("Clé openrouteservice absente ou refusée."),
}


@parcours_bp.route('/api/parcours/routes', methods=['POST'])
def compute_routes():
    """Itinéraires d'une suite de trajets de même profil : {profile,
    waypoints: [[lon, lat], ...], force?} → {legs, provider, requested,
    error, message}. Toujours 200 quand la requête est valide : un
    fournisseur en échec laisse ses trajets à None (ligne droite).
    Forme groupée {batch: [{profile, waypoints}, ...]} : relecture du cache
    seule, jamais de calcul — la page l'utilise à l'ouverture d'un parcours."""
    data = _json_body()
    config = get_settings_manager().get_app_settings().parcours_routing
    if not config.get('enabled'):
        return jsonify({'success': False, 'error': 'routing-disabled',
                        'message': _("Les itinéraires ne sont pas activés.")}), 409
    if 'batch' in data:
        try:
            result = parcours_routing.route_legs_batch(db.session, config, data.get('batch'))
        except parcours_routing.RoutingError as exc:
            db.session.rollback()
            return jsonify({'success': False, 'error': 'routing-invalid', 'message': _("Requête d'itinéraire invalide")}), 400
        return jsonify({'success': True, **result})
    try:
        result = parcours_routing.route_legs(db.session, config, data.get('profile'), data.get('waypoints'),
                                             force=data.get('force') is True,
                                             cache_only=data.get('cache_only') is True)
    except parcours_routing.RoutingError as exc:
        db.session.rollback()
        return jsonify({'success': False, 'error': 'routing-invalid', 'message': _("Requête d'itinéraire invalide")}), 400
    message = _ROUTING_MESSAGES[result['error']]() if result['error'] in _ROUTING_MESSAGES else None
    return jsonify({'success': True, **result, 'message': message})


@parcours_bp.route('/api/parcours/elevation', methods=['POST'])
def terrain_elevation():
    """Altitudes du terrain (profil d'altitude des panneaux Stats) :
    {points: [[lon, lat], ...]} → {elevations: [m | null], unavailable}.
    Toujours 200 pour une requête valide : une tuile injoignable laisse ses
    points à null."""
    data = _json_body()
    try:
        result = elevation.elevations(data.get('points'))
    except elevation.ElevationError as exc:
        messages = {
            'too-many-points': _("Trop de points d'altitude demandés"),
            'too-many-tiles': _("Zone trop étendue pour le profil d'altitude"),
        }
        return jsonify({'success': False, 'error': exc.args[0],
                        'message': messages.get(exc.args[0], _("Requête d'altitude invalide"))}), 400
    return jsonify({'success': True, **result})


_WEATHER_MESSAGES = {
    'unavailable': lambda: _("Service météo injoignable : réessayez plus tard."),
    'quota': lambda: _("Le service météo limite les requêtes : réessayez plus tard."),
    'refused': lambda: _("Le service météo refuse cette demande : réessayer ne changera rien."),
}


@parcours_bp.route('/api/parcours/<int:parcours_id>/weather', methods=['POST'])
def parcours_weather_points(parcours_id):
    """Météo passée des étapes : {points: [{lat, lon, date}, ...]} → {keys,
    cells, altitudes, error, message} (parcours_weather.weather). 409 tant
    que la météo n'est pas activée pour ce parcours : aucune position ne part
    sans cet accord. 200 quand le service échoue : ce qui est déjà gardé est
    rendu, `error` dit le reste."""
    try:
        parcours = store.get(db.session, parcours_id)
    except store.ParcoursError as exc:
        return _store_error(exc)
    if not parcours_weather.settings_out(parcours.weather)['enabled']:
        return jsonify({'success': False, 'error': 'weather-disabled',
                        'message': _("La météo n'est pas activée pour ce parcours.")}), 409
    try:
        result = parcours_weather.weather(db.session, _json_body().get('points'))
    except parcours_weather.WeatherError:
        db.session.rollback()
        return jsonify({'success': False, 'error': 'weather-invalid',
                        'message': _("Demande de météo invalide")}), 400
    message = _WEATHER_MESSAGES[result['error']]() if result['error'] else None
    return jsonify({'success': True, **result, 'message': message})


@parcours_bp.route('/api/parcours/weather/cache', methods=['GET'])
def weather_cache_stats():
    """Contenu du cache météo, partagé par tous les parcours."""
    return jsonify({'success': True, **parcours_weather.cache_stats(db.session)})


@parcours_bp.route('/api/parcours/weather/cache', methods=['DELETE'])
def weather_cache_clear():
    """Vide le cache : chaque relevé sera redemandé au prochain besoin."""
    removed = parcours_weather.clear_cache(db.session)
    return jsonify({'success': True, 'removed': removed})


@parcours_bp.route('/api/parcours/routes/cache', methods=['GET'])
def route_cache_stats():
    """Contenu du cache d'itinéraires, partagé par tous les parcours."""
    return jsonify({'success': True, **parcours_routing.cache_stats(db.session)})


@parcours_bp.route('/api/parcours/routes/cache', methods=['DELETE'])
def route_cache_clear():
    """Vide le cache : chaque itinéraire sera redemandé au prochain calcul."""
    removed = parcours_routing.clear_cache(db.session)
    return jsonify({'success': True, 'removed': removed})
