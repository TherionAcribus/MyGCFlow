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
    InvalidProfileNameError,
    PROFILE_MODES,
    coerce_animation_settings,
    coerce_dataset_id,
    coerce_date_format,
    coerce_discovery_sources,
    coerce_evolution_animation,
    coerce_infos_template,
    coerce_language,
    coerce_locationless_display,
    coerce_map_center,
    coerce_map_framing,
    coerce_map_zoom,
    coerce_parcours_animation,
    coerce_parcours_playback,
    coerce_parcours_photo_display,
    coerce_parcours_routing,
    coerce_poses_animation,
    coerce_poses_archived_display,
    coerce_profile,
    coerce_recording_settings,
    coerce_stadia_api_key,
    coerce_theme,
    coerce_undated_archives,
    get_settings_manager,
)
from image_settings import coerce_images_settings
from poses_names import coerce_names_privacy
from stats_settings import coerce_stats_settings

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


def _uid_patch_value(data: dict, key: str, current):
    """Valeur d'une référence de thème (`*_profile_uid`) pour le patch partiel.

    Une chaîne remplace la référence, None l'efface, et tout autre type est
    ignoré — la valeur enregistrée fait foi. Sans ce contrôle, une liste ou un
    objet partait dans settings.json et faisait échouer chaque lecture du
    nettoyage des références (« unhashable type »). La clé absente ne change
    rien : un PUT partiel ne doit pas effacer la référence.
    """
    if key not in data:
        return current
    raw = data.get(key)
    if raw is None:
        return None
    if isinstance(raw, str):
        return raw or None
    return current


settings_manager = get_settings_manager()


@profiles_bp.route('/api/settings', methods=['GET'])
def api_get_settings():
    s = settings_manager.get_app_settings()
    default_profile_name = None
    if s.default_profile_uid:
        default_profile_name = settings_manager.get_profile_name_by_uid(s.default_profile_uid)
    last_profile_name = None
    if s.last_profile_uid:
        last_profile_name = settings_manager.get_profile_name_by_uid(s.last_profile_uid)
    evolution_default_profile_name = None
    if s.evolution_default_profile_uid:
        evolution_default_profile_name = settings_manager.get_profile_name_by_uid(s.evolution_default_profile_uid)
    evolution_last_profile_name = None
    if s.evolution_last_profile_uid:
        evolution_last_profile_name = settings_manager.get_profile_name_by_uid(s.evolution_last_profile_uid)
    poses_last_profile_name = None
    if s.poses_last_profile_uid:
        poses_last_profile_name = settings_manager.get_profile_name_by_uid(s.poses_last_profile_uid)
    parcours_last_profile_name = None
    if s.parcours_last_profile_uid:
        parcours_last_profile_name = settings_manager.get_profile_name_by_uid(s.parcours_last_profile_uid)

    response = jsonify({
        'version': s.version,
        'language': s.language,
        'check_updates': s.check_updates,
        'skipped_update_version': s.skipped_update_version,
        'theme': s.theme,
        'date_format': s.date_format,
        'default_profile_uid': s.default_profile_uid,
        'default_profile_name': default_profile_name,
        'last_profile_uid': s.last_profile_uid,
        'last_profile_name': last_profile_name,
        'startup_default_profile': s.startup_default_profile,
        'evolution_default_profile_uid': s.evolution_default_profile_uid,
        'evolution_default_profile_name': evolution_default_profile_name,
        'evolution_last_profile_uid': s.evolution_last_profile_uid,
        'evolution_last_profile_name': evolution_last_profile_name,
        'poses_last_profile_uid': s.poses_last_profile_uid,
        'poses_last_profile_name': poses_last_profile_name,
        'parcours_last_profile_uid': s.parcours_last_profile_uid,
        'parcours_last_profile_name': parcours_last_profile_name,
        'map_default_center': list(s.map_default_center) if s.map_default_center else None,
        'map_default_zoom': s.map_default_zoom,
        'map_framing': s.map_framing,
        'locationless_display': s.locationless_display,
        'main_discovery_sources': s.main_discovery_sources,
        'labs_auto_fetch_coords': s.labs_auto_fetch_coords,
        'dnf_display': s.dnf_display,
        'dnf_in_trail': s.dnf_in_trail,
        'dnf_same_day_display': s.dnf_same_day_display,
        'owner_display': s.owner_display,
        'owner_in_trail': s.owner_in_trail,
        'zones_display': s.zones_display,
        'evolution_zones_display': s.evolution_zones_display,
        'labs_receive_token': s.labs_receive_token,
        # Clé API Stadia Maps : renvoyée au client car ce sont les requêtes de
        # tuiles du navigateur qui la portent — la cacher ici n'ajouterait
        # rien (elle est lisible dans les urls des tuiles).
        'stadia_api_key': s.stadia_api_key,
        'recording': asdict(s.recording),
        'recording_configured': s.recording_configured,
        'animation': asdict(s.animation),
        'evolution_animation': asdict(s.evolution_animation),
        'evolution_dataset_id': s.evolution_dataset_id,
        'evolution_infos_template': s.evolution_infos_template,
        'infos_template': s.infos_template,
        'stats': asdict(s.stats),
        'images': asdict(s.images),
        'evolution_undated_archives': s.evolution_undated_archives,
        'poses_animation': asdict(s.poses_animation),
        'poses_infos_template': s.poses_infos_template,
        'poses_archived_display': s.poses_archived_display,
        'poses_names_privacy': dict(s.poses_names_privacy),
        'parcours_animation': asdict(s.parcours_animation),
        'parcours_infos_template': s.parcours_infos_template,
        'parcours_playback': dict(s.parcours_playback),
        'parcours_photo_display': dict(s.parcours_photo_display),
        # La clé openrouteservice ne quitte jamais le serveur.
        'parcours_routing': {**{k: v for k, v in s.parcours_routing.items() if k != 'ors_key'},
                             'ors_key_set': bool(s.parcours_routing.get('ors_key'))},
    })
    response.set_cookie(
        'mygcflow_lang',
        s.language,
        max_age=60 * 60 * 24 * 365,
        samesite='Lax',
        path='/'
    )
    return response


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
        # Validée comme à la relecture du fichier : une langue inconnue ou non
        # textuelle est ignorée (la valeur enregistrée fait foi) plutôt que
        # stockée — elle partirait sinon telle quelle dans le cookie de langue.
        language = current.language
        if 'language' in data:
            language = coerce_language(data.get('language'), current.language)
        # Booléens stricts : « false » en texte vaut True en Python — seul un
        # vrai booléen JSON fait foi, toute autre valeur laisse l'option en place.
        check_updates = current.check_updates
        if isinstance(data.get('check_updates'), bool):
            check_updates = data['check_updates']
        theme = coerce_theme(data.get('theme'), current.theme) if 'theme' in data else current.theme
        date_format = (
            coerce_date_format(data.get('date_format'), current.date_format)
            if 'date_format' in data else current.date_format
        )

        # Version ignorée : envoyée par le bouton « Ignorer cette version » de la
        # modale de mise à jour, et remise à null quand l'utilisateur veut de
        # nouveau être averti. `last_update_check` n'est pas repris du client :
        # seul /check_version l'écrit, après une vérification aboutie.
        skipped_update_version = current.skipped_update_version
        if 'skipped_update_version' in data:
            raw_skipped = data.get('skipped_update_version')
            skipped_update_version = raw_skipped if isinstance(raw_skipped, str) and raw_skipped.strip() else None

        # Les réglages d'enregistrement acceptent un patch partiel : l'UI n'envoie
        # que le champ modifié, les autres doivent survivre.
        recording = current.recording
        recording_configured = current.recording_configured
        if 'recording' in data and isinstance(data.get('recording'), dict):
            merged_recording = asdict(current.recording)
            # output_dir n'est pas un champ de formulaire : seules les routes
            # /api/video_folder l'écrivent, après avoir vérifié le dossier.
            merged_recording.update(
                {key: value for key, value in data['recording'].items() if key != 'output_dir'}
            )
            recording = coerce_recording_settings(merged_recording)
            recording_configured = True

        # Préférences d'animation (rythme, temps additionnel, suivi de caméra,
        # durée de flash) : préférences globales, patch partiel comme recording.
        animation = current.animation
        if 'animation' in data and isinstance(data.get('animation'), dict):
            merged_animation = asdict(current.animation)
            merged_animation.update(data['animation'])
            animation = coerce_animation_settings(merged_animation)

        # Rythme du mode Évolution : même patch partiel, bloc séparé.
        evolution_animation = current.evolution_animation
        if 'evolution_animation' in data and isinstance(data.get('evolution_animation'), dict):
            merged_evolution = asdict(current.evolution_animation)
            merged_evolution.update(data['evolution_animation'])
            evolution_animation = coerce_evolution_animation(merged_evolution)

        # Dernière base ouverte en mode Évolution : réécrite seulement si envoyée.
        evolution_dataset_id = current.evolution_dataset_id
        if 'evolution_dataset_id' in data:
            evolution_dataset_id = coerce_dataset_id(data.get('evolution_dataset_id'))

        # Modèle de la ligne d'infos du mode Évolution : même règle, avec
        # repli sur la valeur enregistrée quand celle envoyée n'est pas du
        # texte (une chaîne vide est admise : elle masque la ligne).
        evolution_infos_template = current.evolution_infos_template
        if 'evolution_infos_template' in data:
            evolution_infos_template = coerce_infos_template(
                data.get('evolution_infos_template'), current.evolution_infos_template)

        # Modèle de la ligne d'infos du mode principal : même règle — réécrit
        # seulement si envoyé. Une chaîne vide est admise : elle rend la main
        # aux cases « nombre de caches » / « date ».
        infos_template = current.infos_template
        if 'infos_template' in data:
            infos_template = coerce_infos_template(
                data.get('infos_template'), current.infos_template)

        # Panneaux de statistiques : patch de premier niveau (`enabled` seul
        # garde les panneaux) ; `panels`, s'il est envoyé, remplace la liste.
        stats = current.stats
        if 'stats' in data and isinstance(data.get('stats'), dict):
            stats = coerce_stats_settings(data['stats'], current.stats)

        # Images posées sur la carte : même patch de premier niveau que `stats`.
        images = current.images
        if 'images' in data and isinstance(data.get('images'), dict):
            images = coerce_images_settings(data['images'], current.images)

        # Sort des archivées sans date (mode Évolution) : réécrit seulement
        # si le client l'envoie, comme les autres préférences.
        evolution_undated_archives = current.evolution_undated_archives
        if 'evolution_undated_archives' in data:
            evolution_undated_archives = coerce_undated_archives(
                data.get('evolution_undated_archives'), current.evolution_undated_archives)

        # Page Mes poses : rythme (patch partiel comme `animation`), ligne
        # d'infos et sort des archivées — réécrits seulement si envoyés.
        poses_animation = current.poses_animation
        if 'poses_animation' in data and isinstance(data.get('poses_animation'), dict):
            merged_poses = asdict(current.poses_animation)
            merged_poses.update(data['poses_animation'])
            poses_animation = coerce_poses_animation(merged_poses)
        poses_infos_template = current.poses_infos_template
        if 'poses_infos_template' in data:
            poses_infos_template = coerce_infos_template(
                data.get('poses_infos_template'), current.poses_infos_template)
        poses_archived_display = current.poses_archived_display
        if 'poses_archived_display' in data:
            poses_archived_display = coerce_poses_archived_display(
                data.get('poses_archived_display'), current.poses_archived_display)
        poses_names_privacy = current.poses_names_privacy
        if 'poses_names_privacy' in data:
            # Patch partiel : un champ absent (mode, exclusions) garde sa valeur.
            poses_names_privacy = coerce_names_privacy(
                data.get('poses_names_privacy'), current.poses_names_privacy)
        poses_last_profile_uid = _uid_patch_value(
            data, 'poses_last_profile_uid', current.poses_last_profile_uid)

        # Page Parcours : même règle que Mes poses (patchs partiels).
        parcours_animation = current.parcours_animation
        if 'parcours_animation' in data and isinstance(data.get('parcours_animation'), dict):
            merged_parcours = asdict(current.parcours_animation)
            merged_parcours.update(data['parcours_animation'])
            parcours_animation = coerce_parcours_animation(merged_parcours)
        parcours_infos_template = current.parcours_infos_template
        if 'parcours_infos_template' in data:
            parcours_infos_template = coerce_infos_template(
                data.get('parcours_infos_template'), current.parcours_infos_template)
        parcours_playback = current.parcours_playback
        if 'parcours_playback' in data:
            parcours_playback = coerce_parcours_playback(
                data.get('parcours_playback'), current.parcours_playback)
        parcours_photo_display = current.parcours_photo_display
        if 'parcours_photo_display' in data:
            parcours_photo_display = coerce_parcours_photo_display(
                data.get('parcours_photo_display'), current.parcours_photo_display)
        parcours_routing = current.parcours_routing
        if 'parcours_routing' in data:
            parcours_routing = coerce_parcours_routing(data.get('parcours_routing'), current.parcours_routing)
        parcours_last_profile_uid = _uid_patch_value(
            data, 'parcours_last_profile_uid', current.parcours_last_profile_uid)

        # Ne modifier default_profile_uid que si le client l'a explicitement envoyé
        # (sinon un PUT partiel effacerait silencieusement le profil par défaut).
        default_profile_uid = _uid_patch_value(
            data, 'default_profile_uid', current.default_profile_uid)

        # Même règle pour le dernier profil actif : il n'est réécrit que si le
        # client l'envoie, sinon la moindre écriture d'une autre préférence
        # ferait oublier quel profil restaurer au prochain démarrage.
        last_profile_uid = _uid_patch_value(
            data, 'last_profile_uid', current.last_profile_uid)

        # Thème par défaut et dernier thème actif de la page /evolution : mêmes
        # règles que les deux clés du mode principal ci-dessus.
        evolution_default_profile_uid = _uid_patch_value(
            data, 'evolution_default_profile_uid', current.evolution_default_profile_uid)
        evolution_last_profile_uid = _uid_patch_value(
            data, 'evolution_last_profile_uid', current.evolution_last_profile_uid)

        # « Démarrer sur ce thème » : l'interrupteur n'est réécrit que si le
        # client l'envoie, comme les deux uid de profil ci-dessus.
        startup_default_profile = current.startup_default_profile
        if isinstance(data.get('startup_default_profile'), bool):
            startup_default_profile = data['startup_default_profile']

        # Centre et zoom passent par les mêmes contrôles qu'à la relecture du
        # fichier : sans cela, l'écriture déposerait la valeur brute dans
        # settings.json et seul le chargement suivant la corrigerait. Une valeur
        # illisible ou hors plage laisse en place celle déjà enregistrée.
        map_default_center = current.map_default_center
        if 'map_default_center' in data:
            map_default_center = coerce_map_center(
                data.get('map_default_center'), current.map_default_center
            )

        map_default_zoom = current.map_default_zoom
        if 'map_default_zoom' in data:
            map_default_zoom = coerce_map_zoom(
                data.get('map_default_zoom'), current.map_default_zoom
            )

        # Mode de cadrage (« fit » / « custom ») : réécrit seulement si envoyé.
        map_framing = current.map_framing
        if 'map_framing' in data:
            map_framing = coerce_map_framing(
                data.get('map_framing'), current.map_framing
            )

        # Sort des locationless (« hidden » / « shown ») : même règle, réécrit
        # seulement si le client l'envoie.
        locationless_display = current.locationless_display
        if 'locationless_display' in data:
            locationless_display = coerce_locationless_display(
                data.get('locationless_display'), current.locationless_display
            )

        # Sources affichées en mode Normal : réécrit seulement si envoyé,
        # comme les autres préférences globales.
        main_discovery_sources = current.main_discovery_sources
        if 'main_discovery_sources' in data:
            main_discovery_sources = coerce_discovery_sources(
                data.get('main_discovery_sources'), current.main_discovery_sources
            )

        # Clé API Stadia Maps : réécrite seulement si envoyée. Chaîne vide
        # admise : elle retire la clé. Préférence globale — jamais dans un
        # thème, qui la diffuserait à l'export.
        stadia_api_key = current.stadia_api_key
        if 'stadia_api_key' in data:
            stadia_api_key = coerce_stadia_api_key(data.get('stadia_api_key'))

        # `replace` part de l'existant : un champ absent de cette liste (jetons
        # des favoris, compteurs internes, préférences ajoutées plus tard)
        # est conservé tel quel. Reconstruire `AppSettings(...)` champ par
        # champ remettait à leur défaut ceux qu'on oubliait d'y recopier —
        # cas de `logs_receive_token` : chaque écriture de préférence cassait
        # le favori « Mes logs » déjà installé.
        return replace(
            current,
            language=language,
            check_updates=check_updates,
            skipped_update_version=skipped_update_version,
            theme=theme,
            date_format=date_format,
            default_profile_uid=default_profile_uid,
            last_profile_uid=last_profile_uid,
            startup_default_profile=startup_default_profile,
            evolution_default_profile_uid=evolution_default_profile_uid,
            evolution_last_profile_uid=evolution_last_profile_uid,
            map_default_center=map_default_center,
            map_default_zoom=map_default_zoom,
            map_framing=map_framing,
            locationless_display=locationless_display,
            main_discovery_sources=main_discovery_sources,
            stadia_api_key=stadia_api_key,
            labs_auto_fetch_coords=(
                data['labs_auto_fetch_coords']
                if isinstance(data.get('labs_auto_fetch_coords'), bool)
                else current.labs_auto_fetch_coords),
            dnf_display=(data['dnf_display'] if isinstance(data.get('dnf_display'), bool)
                         else current.dnf_display),
            dnf_in_trail=(data['dnf_in_trail'] if isinstance(data.get('dnf_in_trail'), bool)
                          else current.dnf_in_trail),
            dnf_same_day_display=(data['dnf_same_day_display']
                                  if isinstance(data.get('dnf_same_day_display'), bool)
                                  else current.dnf_same_day_display),
            owner_display=(data['owner_display'] if isinstance(data.get('owner_display'), bool)
                           else current.owner_display),
            owner_in_trail=(data['owner_in_trail'] if isinstance(data.get('owner_in_trail'), bool)
                            else current.owner_in_trail),
            zones_display=(data['zones_display'] if isinstance(data.get('zones_display'), bool)
                           else current.zones_display),
            evolution_zones_display=(data['evolution_zones_display']
                                     if isinstance(data.get('evolution_zones_display'), bool)
                                     else current.evolution_zones_display),
            recording=recording,
            recording_configured=recording_configured,
            animation=animation,
            evolution_animation=evolution_animation,
            evolution_dataset_id=evolution_dataset_id,
            evolution_infos_template=evolution_infos_template,
            infos_template=infos_template,
            stats=stats,
            images=images,
            evolution_undated_archives=evolution_undated_archives,
            poses_animation=poses_animation,
            poses_infos_template=poses_infos_template,
            poses_archived_display=poses_archived_display,
            poses_names_privacy=poses_names_privacy,
            poses_last_profile_uid=poses_last_profile_uid,
            parcours_animation=parcours_animation,
            parcours_infos_template=parcours_infos_template,
            parcours_playback=parcours_playback,
            parcours_photo_display=parcours_photo_display,
            parcours_routing=parcours_routing,
            parcours_last_profile_uid=parcours_last_profile_uid,
        )

    # Fusion et écriture d'un seul tenant : le corps de la requête ne décrit que
    # les champs modifiés, tous les autres sont relus de l'existant. Un simple
    # get puis save laisserait une requête concurrente s'intercaler entre les
    # deux et perdre sa modification.
    updated = settings_manager.update_app_settings(merge)
    language = updated.language
    response = jsonify({'success': True, 'language': language})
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
    return jsonify(settings_manager._profile_to_dict(prof))


@profiles_bp.route('/api/profiles/uid/<uid>', methods=['GET'])
def api_get_profile_by_uid(uid: str):
    try:
        prof = settings_manager.load_profile_by_uid(uid)
    except FileNotFoundError as e:
        return jsonify({'error': 'Profile not found', 'message': str(e)}), 404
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
    # Seules les sections du thème sont fusionnées : nom, uid et version ne
    # viennent jamais du client (l'uid identifie le thème ; un uid choisi par le
    # client pourrait entrer en collision avec un autre). Les clés inconnues,
    # dont les legacy `map.default_center`/`default_zoom`, le bloc `animation`
    # et `flash.duration`, sont ignorées : centre et zoom sont un état de
    # session, le timing vit dans les préférences globales.
    merged = settings_manager._profile_to_dict(prof)
    for section in ('map', 'points', 'flash', 'infos', 'trail'):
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
    except InvalidProfileNameError as e:
        return jsonify({'success': False, 'message': str(e)}), 400
    except ValueError as e:
        return jsonify({'success': False, 'message': str(e)}), 400
    return jsonify({'success': True, 'name': prof.name, 'uid': prof.uid, 'mode': prof.mode})


@profiles_bp.route('/api/profiles/<name>', methods=['DELETE'])
def api_delete_profile(name: str):
    try:
        settings_manager.delete_profile(name)
    except FileNotFoundError as e:
        return jsonify({'success': False, 'message': str(e)}), 404
    return jsonify({'success': True})


@profiles_bp.route('/api/profiles/<name>/reset', methods=['POST'])
def api_reset_profile(name: str):
    try:
        prof = settings_manager.reset_profile(name)
    except FileNotFoundError as e:
        return jsonify({'success': False, 'message': str(e)}), 404
    return jsonify({'success': True, 'name': prof.name, 'uid': prof.uid})


@profiles_bp.route('/api/profiles/<name>/export', methods=['GET'])
def api_export_profile(name: str):
    try:
        current_version = current_app.config.get('APP_VERSION', '1.0')
        payload = settings_manager.export_profile_payload(name, current_version)
        return jsonify(payload)
    except FileNotFoundError:
        return jsonify({'success': False, 'message': _("Thème '%(name)s' introuvable", name=name)}), 404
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
