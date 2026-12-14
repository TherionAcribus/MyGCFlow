import logging

from flask import Blueprint, jsonify, request, current_app
from flask_babel import gettext as _babel_gettext


def _(msgid, **kwargs):
    """gettext avec repli sur le msgid brut quand Babel n'est pas initialisé
    (tests unitaires sur une app Flask nue)."""
    try:
        return _babel_gettext(msgid, **kwargs)
    except Exception:
        return msgid % kwargs if kwargs else msgid

from dataclasses import asdict, replace

from settings_manager import (
    AppSettings,
    CorruptProfileError,
    InvalidProfileNameError,
    PREF_SPECS,
    PROFILE_MODES,
    PROFILE_REF_SETTINGS,
    PROFILE_SECTIONS,
    WRITE_BOOL,
    WRITE_COERCED,
    WRITE_MERGE,
    WRITE_UID,
    coerce_profile,
    exposed_pref_value,
    get_settings_manager,
)

profiles_bp = Blueprint('profiles', __name__)


def _merge_known_keys(target: dict, patch) -> None:
    """Recopie dans `target` les clés de `patch` qu'il connaît déjà.

    Récursif sur les sous-dictionnaires (vector_options, title...). Les clés
    absentes de `target` sont ignorées : ce ne sont pas des réglages de thème.
    """
    if not isinstance(patch, dict):
        return
    for key, value in patch.items():
        if key not in target:
            continue
        if isinstance(target[key], dict):
            _merge_known_keys(target[key], value)
        else:
            target[key] = value


settings_manager = get_settings_manager()


def build_settings_payload(s: AppSettings) -> dict:
    """Les préférences telles que le client les lit — GET comme réponse du PUT.

    Exposition déclarative : chaque préférence déclarée « exposed » dans la
    table (PREF_SPECS) est sérialisée — conversion standard (dataclass →
    dict, tuple → liste) ou sérialiseur propre à l'entrée (parcours_routing,
    dont la clé openrouteservice ne quitte jamais le serveur). Les champs
    internes (horodatages de vérification, jeton logs, flags de migration)
    ne partent pas au client.
    """
    payload = {}
    for spec in PREF_SPECS:
        if not spec.exposed:
            continue
        value = getattr(s, spec.name)
        payload[spec.name] = spec.serialize(value) if spec.serialize else exposed_pref_value(value)
    # Nom d'affichage de chaque thème référencé, résolu depuis son uid —
    # clé dérivée `…_name` à côté de l'`…_uid` (`default_profile_name`…).
    for key, _mode in PROFILE_REF_SETTINGS:
        uid = getattr(s, key)
        payload[key[:-4] + '_name'] = (
            settings_manager.get_profile_name_by_uid(uid) if uid else None)
    return payload


@profiles_bp.route('/api/settings', methods=['GET'])
def api_get_settings():
    s = settings_manager.get_app_settings()
    # La clé Stadia est renvoyée au client car ce sont les requêtes de tuiles
    # du navigateur qui la portent — la cacher ici n'ajouterait rien (elle est
    # lisible dans les urls des tuiles).
    response = jsonify(build_settings_payload(s))
    response.set_cookie(
        'mygcflow_lang',
        s.language,
        max_age=60 * 60 * 24 * 365,
        samesite='Lax',
        path='/'
    )
    return response


def apply_patch_entry(spec, data: dict, current: AppSettings, updates: dict) -> None:
    """Fusionne dans `updates` la valeur patchée d'une préférence, selon le
    kind déclaré dans la table (PREF_SPECS, settings_manager.py).

    La clé absente du patch ne change rien — un PUT partiel ne doit jamais
    effacer une préférence qu'il ne mentionne pas.
    """
    if spec.name not in data:
        return
    raw = data[spec.name]
    cur = getattr(current, spec.name)
    if spec.write == WRITE_COERCED:
        # Le coerceur décide du sort d'une valeur invalide : repli sur la
        # valeur enregistrée pour la plupart (une corruption ne doit pas
        # effacer le réglage), effacement pour les types nullable — c'est en
        # effaçant qu'on les « vide », et le coerceur ne distingue pas une
        # entrée corrompue d'un null délibéré.
        updates[spec.name] = spec.coerce(raw, cur)
    elif spec.write == WRITE_BOOL:
        # « false » en texte vaut True en Python : seul un vrai booléen JSON
        # fait foi, toute autre valeur laisse l'option en place.
        if isinstance(raw, bool):
            updates[spec.name] = raw
    elif spec.write == WRITE_UID:
        # Référence de thème : une chaîne remplace (vide = aucune), null
        # efface, tout autre type est ignoré — une liste ou un objet partait
        # dans settings.json et faisait échouer chaque lecture du nettoyage
        # des références (« unhashable type »).
        if raw is None:
            updates[spec.name] = None
        elif isinstance(raw, str):
            updates[spec.name] = raw or None
    elif spec.write == WRITE_MERGE:
        # Bloc objet à patch partiel : l'UI n'envoie que le champ modifié, les
        # autres doivent survivre — fusion de niveau 1 puis re-coercition du
        # tout. Les clés de `merge_exclude` ne sont pas des champs de
        # formulaire (output_dir s'écrit par /api/video_folder, vérifié).
        if isinstance(raw, dict):
            merged = asdict(cur)
            merged.update({k: v for k, v in raw.items() if k not in spec.merge_exclude})
            updates[spec.name] = spec.coerce(merged)


@profiles_bp.route('/api/settings', methods=['PUT'])
def api_put_settings():
    data = request.get_json(silent=True)
    if data is not None and not isinstance(data, dict):
        # Un corps JSON présent mais qui n'est pas un objet ([1, 2], "x", 42…)
        # est une erreur du client, pas une entrée à deviner — ni un 500.
        return jsonify({'success': False, 'error': 'not-an-object'}), 400
    # Absent ou « null » : rien à fusionner, le patch est vide.
    data = data or {}

    def merge(current: AppSettings) -> AppSettings:
        # Fusion déclarative : chaque préférence sait, dans la table, comment
        # elle se patche — fini la récitation champ par champ où l'oubli d'un
        # recopiage dans `replace` remettait le champ au défaut (cas de
        # `logs_receive_token` : chaque écriture cassait le favori « Mes
        # logs »). Les champs internes (jetons, compteurs, version) n'ont pas
        # de kind d'écriture : `replace` les conserve tels quels.
        updates = {}
        for spec in PREF_SPECS:
            apply_patch_entry(spec, data, current, updates)
        if 'recording' in updates:
            # Des réglages vidéo viennent d'être écrits côté serveur : la
            # reprise des anciens réglages restés dans le navigateur ne doit
            # plus se déclencher (voir recording_configured dans AppSettings).
            updates['recording_configured'] = True
        return replace(current, **updates)

    # Fusion et écriture d'un seul tenant : le corps de la requête ne décrit que
    # les champs modifiés, tous les autres sont relus de l'existant. Un simple
    # get puis save laisserait une requête concurrente s'intercaler entre les
    # deux et perdre sa modification.
    updated = settings_manager.update_app_settings(merge)
    language = updated.language
    # Les valeurs RETENUES sont renvoyées avec l'acceptation : le client met
    # en cache ce que le serveur a réellement enregistré après coercition (fps
    # borné, valeur invalide ignorée), pas le patch brut qu'il a envoyé — et
    # l'état complet plutôt qu'une fusion superficielle du patch, qui perdait
    # les sous-clés des blocs (recording, animation…) dans window.userSettings.
    response = jsonify({'success': True, 'language': language,
                        'settings': build_settings_payload(updated)})
    response.set_cookie(
        'mygcflow_lang',
        language,
        max_age=60 * 60 * 24 * 365,
        samesite='Lax',
        path='/'
    )
    return response


@profiles_bp.route('/api/settings/reset', methods=['POST'])
def api_reset_settings():
    settings_manager.reset_app_settings()
    return jsonify({'success': True})


@profiles_bp.route('/api/profiles', methods=['GET'])
def api_list_profiles():
    # `?details=1` : tous les thèmes avec leur mode, pour la page qui doit
    # connaître les noms de l'autre mode (uniques tous modes confondus).
    # `?mode=` : les noms d'un seul mode. Sans paramètre : tous les noms.
    if request.args.get('details'):
        return jsonify(settings_manager.list_profiles_with_modes())
    mode = request.args.get('mode')
    return jsonify(settings_manager.list_profiles(mode if mode in PROFILE_MODES else None))


@profiles_bp.route('/api/profiles/<name>', methods=['GET'])
def api_get_profile(name: str):
    try:
        prof = settings_manager.load_profile(name)
    except FileNotFoundError as e:
        return jsonify({'error': 'Profile not found', 'message': str(e)}), 404
    except CorruptProfileError as e:
        return jsonify({'error': 'Profile unreadable', 'message': str(e)}), 422
    return jsonify(settings_manager._profile_to_dict(prof))


@profiles_bp.route('/api/profiles/uid/<uid>', methods=['GET'])
def api_get_profile_by_uid(uid: str):
    try:
        prof = settings_manager.load_profile_by_uid(uid)
    except FileNotFoundError as e:
        return jsonify({'error': 'Profile not found', 'message': str(e)}), 404
    except CorruptProfileError as e:
        return jsonify({'error': 'Profile unreadable', 'message': str(e)}), 422
    return jsonify(settings_manager._profile_to_dict(prof))


@profiles_bp.route('/api/profiles', methods=['POST'])
def api_create_profile():
    data = request.get_json(silent=True) or {}
    name = data.get('name') or 'NewProfile'
    base = data.get('base')
    try:
        prof = settings_manager.create_profile(name, base, data.get('mode'))
    except InvalidProfileNameError as e:
        return jsonify({'success': False, 'message': str(e)}), 400
    except CorruptProfileError as e:
        # Le thème demandé comme base est illisible.
        return jsonify({'success': False, 'message': str(e)}), 422
    except ValueError as e:
        return jsonify({'success': False, 'message': str(e)}), 409
    # L'uid et la version sont renvoyés : le client en fait immédiatement le
    # profil actif et lui écrit les réglages affichés (PUT), ce qu'il ne peut
    # pas faire à partir du seul nom.
    return jsonify({'success': True, 'name': prof.name, 'uid': prof.uid, 'version': prof.version})


@profiles_bp.route('/api/profiles/<name>', methods=['PUT'])
def api_save_profile(name: str):
    data = request.get_json(silent=True) or {}
    logging.debug("Sauvegarde profil '%s': %s", name, data)
    try:
        prof = settings_manager.load_profile(name)
    except FileNotFoundError as e:
        return jsonify({'success': False, 'message': str(e)}), 404
    except CorruptProfileError as e:
        return jsonify({'success': False, 'message': str(e)}), 422

    # Le renommage n'est pas géré ici (il déplacerait le fichier sous le nom
    # d'un profil potentiellement inexistant côté serveur) : passer par
    # POST /api/profiles/<name>/rename, qui gère la logique de façon atomique.
    new_name = data.get('name', prof.name)
    if new_name != prof.name:
        return jsonify({
            'success': False,
            'message': _("Le renommage n'est pas autorisé via cet endpoint, utilisez /api/profiles/<name>/rename")
        }), 400

    # Patch partiel : les champs envoyés remplacent ceux du thème enregistré,
    # les autres sont conservés. Tout passe ensuite par coerce_profile(), comme
    # un fichier relu ou importé : une valeur hors des listes et bornes admises
    # garde la valeur enregistrée au lieu d'atterrir telle quelle dans le JSON.
    # Seules les sections du thème sont fusionnées (PROFILE_SECTIONS, dérivées
    # de la dataclass MapProfile) : nom, uid et version ne viennent jamais du
    # client (l'uid identifie le thème ; un uid choisi par le client pourrait
    # entrer en collision avec un autre). Les clés inconnues,
    # dont les legacy `map.default_center`/`default_zoom`, le bloc `animation`
    # et `flash.duration`, sont ignorées : centre et zoom sont un état de
    # session, le timing vit dans les préférences globales.
    merged = settings_manager._profile_to_dict(prof)
    for section in PROFILE_SECTIONS:
        _merge_known_keys(merged[section], data.get(section))
    prof = coerce_profile(merged, base=prof)

    logging.debug("Profil '%s' sauvegardé : %s", prof.name, merged)
    settings_manager.save_profile(prof)
    return jsonify({'success': True})


@profiles_bp.route('/api/profiles/<name>/rename', methods=['POST'])
def api_rename_profile(name: str):
    data = request.get_json(silent=True) or {}
    new_name = (data.get('new_name') or '').strip()
    if not new_name:
        return jsonify({'success': False, 'message': _('Nouveau nom manquant')}), 400
    try:
        prof = settings_manager.rename_profile(name, new_name)
    except FileNotFoundError as e:
        return jsonify({'success': False, 'message': str(e)}), 404
    except CorruptProfileError as e:
        return jsonify({'success': False, 'message': str(e)}), 422
    except InvalidProfileNameError as e:
        return jsonify({'success': False, 'message': str(e)}), 400
    except ValueError as e:
        return jsonify({'success': False, 'message': str(e)}), 409
    return jsonify({'success': True, 'name': prof.name, 'uid': prof.uid})


@profiles_bp.route('/api/profiles/<name>/duplicate', methods=['POST'])
def api_duplicate_profile(name: str):
    data = request.get_json(silent=True) or {}
    new_name = data.get('new_name') or f"{name}_copy"
    try:
        prof = settings_manager.duplicate_profile(name, new_name)
    except InvalidProfileNameError as e:
        return jsonify({'success': False, 'message': str(e)}), 400
    except CorruptProfileError as e:
        return jsonify({'success': False, 'message': str(e)}), 422
    except ValueError as e:
        return jsonify({'success': False, 'message': str(e)}), 404
    return jsonify({'success': True, 'name': prof.name})


@profiles_bp.route('/api/profiles/<name>/transfer', methods=['POST'])
def api_transfer_profile(name: str):
    """Copie un thème dans l'autre mode (tailles adaptées à sa densité)."""
    data = request.get_json(silent=True) or {}
    try:
        prof = settings_manager.copy_profile_to_mode(
            name, data.get('mode'), data.get('new_name') or name)
    except FileNotFoundError as e:
        return jsonify({'success': False, 'message': str(e)}), 404
    except CorruptProfileError as e:
        return jsonify({'success': False, 'message': str(e)}), 422
    except InvalidProfileNameError as e:
        return jsonify({'success': False, 'message': str(e)}), 400
    except ValueError as e:
        return jsonify({'success': False, 'message': str(e)}), 400
    return jsonify({'success': True, 'name': prof.name, 'uid': prof.uid, 'mode': prof.mode})


@profiles_bp.route('/api/profiles/<name>', methods=['DELETE'])
def api_delete_profile(name: str):
    try:
        recoverable = settings_manager.delete_profile(name)
    except FileNotFoundError as e:
        return jsonify({'success': False, 'message': str(e)}), 404
    except OSError:
        # Typiquement : le fichier du thème est ouvert dans un autre programme.
        return jsonify({'success': False, 'message': _(
            "Impossible de supprimer ce thème : il est peut-être ouvert dans un autre programme."
        )}), 409
    return jsonify({'success': True, 'recoverable': recoverable})


@profiles_bp.route('/api/profiles/<name>/reset', methods=['POST'])
def api_reset_profile(name: str):
    try:
        prof = settings_manager.reset_profile(name)
    except FileNotFoundError as e:
        return jsonify({'success': False, 'message': str(e)}), 404
    except CorruptProfileError as e:
        return jsonify({'success': False, 'message': str(e)}), 422
    return jsonify({'success': True, 'name': prof.name, 'uid': prof.uid})


@profiles_bp.route('/api/profiles/<name>/export', methods=['GET'])
def api_export_profile(name: str):
    try:
        current_version = current_app.config.get('APP_VERSION', '1.0')
        payload = settings_manager.export_profile_payload(name, current_version)
        return jsonify(payload)
    except FileNotFoundError:
        return jsonify({'success': False, 'message': _("Thème '%(name)s' introuvable", name=name)}), 404
    except CorruptProfileError as e:
        return jsonify({'success': False, 'message': str(e)}), 422
    except Exception as e:
        return jsonify({'success': False, 'message': str(e)}), 400


@profiles_bp.route('/api/profiles/import', methods=['POST'])
def api_import_profile():
    try:
        data = request.get_json(silent=True) or {}
        prof = settings_manager.import_profile_payload(data)
        # Le mode vient du fichier : la page qui importe peut ainsi dire que
        # le thème a rejoint la liste de l'autre mode.
        return jsonify({'success': True, 'name': prof.name, 'uid': prof.uid, 'mode': prof.mode})
    except ValueError as ve:
        return jsonify({'success': False, 'message': str(ve)}), 400
    except Exception as e:
        return jsonify({'success': False, 'message': str(e)}), 500
