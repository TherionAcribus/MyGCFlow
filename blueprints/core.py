import json
import gettext
import os

from dataclasses import replace

from flask import Blueprint, abort, current_app, jsonify, make_response, render_template, request
from flask_babel import gettext as _

import event_flash
import options
import paths
from localization import get_locale
from settings_manager import get_settings_manager
from task_manager import task_manager

core_bp = Blueprint('core', __name__)
settings_manager = get_settings_manager()


@core_bp.route('/')
def index():
    return render_app_page('main')


def render_app_page(mode: str):
    """Page principale de l'application, dans le mode demandé.

    `mode` vaut 'main' (trouvailles importées depuis un GPX), 'evolution'
    (caches d'une zone importées depuis des CSV, cf. blueprints/evolution.py),
    'poses' (vie des caches posées par le joueur, tirée de ses logs) ou
    'parcours' (une sortie rejouée cache par cache, blueprints/parcours.py). Les
    pages partagent la même interface ; `lifecycle` signale celles animées par
    le moteur « cycle de vie » (Évolution, Mes poses : ni caméra, ni trajet,
    ligne d'infos à balises).
    """
    return render_page(
        'app.html',
        mode=mode,
        lifecycle=mode in ('evolution', 'poses', 'parcours'),
        # Flashs par événement (onglet Style › Flash de /poses).
        event_flash_kinds=event_flash.event_flash_kinds_for_template() if mode == 'poses' else [],
        event_flash_modes=event_flash.EVENT_FLASH_MODES,
        # Étapes du poseur (onglet Style › Flash de la page principale).
        owner_flash_kinds=event_flash.owner_flash_kinds_for_template() if mode == 'main' else [],
        repo_url=options.REPO_URL,
    )


def render_page(template: str, **context):
    """Rend une page de l'application dans la langue courante.

    Ajoute `lang` (code court) et `can_quit` au contexte, et mémorise la
    langue dans le cookie `mygcflow_lang`. Utilisée par les pages carte
    (`render_app_page`), le guide et la page Statistiques.
    """
    current_locale = get_locale()
    # `can_quit` : le bouton « Quitter » n'a de sens que lancé par launcher.py.
    # Sous `python app.py`, le serveur de développement se ferme par sa console.
    context.setdefault('can_quit', bool(current_app.config.get('QUIT_HOOK')))
    context.setdefault('lang', (current_locale or 'fr').split('_')[0])
    response = make_response(render_template(template, **context))
    if current_locale:
        response.set_cookie(
            'mygcflow_lang',
            current_locale,
            max_age=60 * 60 * 24 * 365,
            samesite='Lax',
            path='/'
        )
    return response


@core_bp.route('/guide')
def guide():
    """Mode d'emploi pas-à-pas, ouvert dans une page séparée."""
    return render_page('guide.html')


# Textes de licence servis par /license : celui de MyGCFlow (LICENSE, à la
# racine du dépôt) et l'inventaire des composants redistribués. Le second
# change de place une fois empaqueté : mygcflow.spec copie installer/licenses/
# dans licenses/.
_LICENSE_FILES = {
    None: ('LICENSE',),
    'third-party': (
        'licenses/THIRD_PARTY_NOTICES.txt',
        'installer/licenses/THIRD_PARTY_NOTICES.txt',
    ),
}


@core_bp.route('/license')
@core_bp.route('/license/<name>')
def license_text(name=None):
    """Licence de MyGCFlow (MIT) ou notices des composants tiers, en texte brut.

    Servies par l'application plutôt que par un lien vers GitHub : elles
    restent lisibles hors connexion et correspondent à la version installée.
    """
    for relative in _LICENSE_FILES.get(name, ()):
        path = paths.resource_dir() / relative
        if path.is_file():
            response = make_response(path.read_text(encoding='utf-8'))
            response.mimetype = 'text/plain'
            return response
    abort(404)


@core_bp.route('/api/ping', methods=['GET'])
def ping():
    # Le lanceur interroge cette route pour savoir si une instance de MyGCFlow
    # occupe déjà le port (instance unique) et si le serveur est prêt.
    return jsonify({'app': 'MyGCFlow', 'version': current_app.config.get('APP_VERSION')})


@core_bp.route('/api/quit', methods=['POST'])
def quit_app():
    """Arrête MyGCFlow depuis l'interface.

    L'icône de la zone de notification était jusqu'ici la seule sortie, et
    Windows 11 range les nouvelles icônes dans le débordement masqué : un
    utilisateur qui ne pense pas à déplier ce menu n'a aucun moyen de fermer
    l'application. Cette route en donne un second, là où il se trouve déjà.

    POST seulement, et `security.check_request` refuse déjà toute requête
    modifiante venue d'une autre origine : une page web ouverte à côté ne peut
    pas éteindre l'application.
    """
    quit_hook = current_app.config.get('QUIT_HOOK')
    if quit_hook is None:
        # Serveur de développement (`python app.py`) : pas de lanceur à arrêter.
        return jsonify({'quitting': False, 'reason': 'unavailable'}), 501

    forced = bool((request.get_json(silent=True) or {}).get('force'))
    active = task_manager.active_tasks()
    if active and not forced:
        # L'interface demande confirmation puis renvoie force=true. La question
        # est posée dans le navigateur plutôt que par une boîte de dialogue
        # native : celle du lanceur bloque la boucle de messages de l'icône.
        return jsonify({
            'quitting': False,
            'reason': 'busy',
            'tasks': [{'id': s.id, 'type': s.type} for s in active],
        }), 409

    quit_hook()
    return jsonify({'quitting': True})


@core_bp.route('/check_version', methods=['GET'])
def check_version():
    """État des mises à jour.

    `mode=init` est la vérification automatique du démarrage : espacée de
    `CHECK_INTERVAL`, pour ne pas interroger GitHub à chaque lancement ni
    rouvrir la même modale tous les jours. Tout autre mode vient d'un clic de
    l'utilisateur et vérifie sans condition.
    """
    current_version = current_app.config.get('APP_VERSION', '1.0')
    forced = request.args.get('mode') != 'init'
    settings = settings_manager.get_app_settings()

    if not options.should_check(settings.last_update_check, force=forced):
        return jsonify(options.with_remembered_update(
            options.throttled_payload(current_version),
            current_version,
            settings.latest_known_update_version,
            settings.skipped_update_version,
        ))

    info = options.fetch_version_info(current_version, locale=get_locale())
    if info['error']:
        # Échec réseau : pas d'horodatage enregistré, le prochain démarrage
        # réessaiera au lieu d'attendre l'intervalle complet. La version déjà
        # connue reste dans la réponse pour conserver le rappel du bandeau.
        return jsonify(options.with_remembered_update(
            info,
            current_version,
            settings.latest_known_update_version,
            settings.skipped_update_version,
        ))

    latest_known = (
        info['latest_version']['version'] if info['update_available'] else None
    )
    checked_at = options.now_iso() if not forced else None

    def persist_check(current):
        changes = {'latest_known_update_version': latest_known}
        if checked_at is not None:
            changes['last_update_check'] = checked_at
        return replace(current, **changes)

    updated = settings_manager.update_app_settings(persist_check)
    if info['update_available']:
        info['skipped'] = (
            updated.skipped_update_version == info['latest_version']['version']
        )

    # Seule la vérification automatique horodate : l'horodatage sert à espacer
    # les vérifications du démarrage. Une vérification manuelle qui
    # l'alimenterait repousserait d'autant le prochain passage auto — lancée
    # chaque jour et cliquée par habitude, la vérification de démarrage serait
    # reportée indéfiniment sans jamais interroger GitHub.
    return jsonify(info)


@core_bp.route('/api/whats_new', methods=['GET'])
def whats_new():
    """Notes de version à présenter après installation ou mise à jour.

    Elles sont lues dans les fichiers embarqués avec l'exécutable : pas de
    requête réseau, et le texte correspond exactement à la version installée.
    L'acquittement est séparé (POST /api/whats_new/ack) pour que les notes
    reviennent si l'application est fermée avant la fin de leur affichage.
    """
    current_version = current_app.config.get('APP_VERSION', '1.0')
    settings = settings_manager.get_app_settings()
    return jsonify(options.whats_new_payload(
        current_version,
        settings.release_notes_seen_version,
        locale=get_locale(),
    ))


@core_bp.route('/api/whats_new/ack', methods=['POST'])
def acknowledge_whats_new():
    """Mémorise que les notes de la version courante ont été présentées."""
    current_version = current_app.config.get('APP_VERSION', '1.0')

    def persist(current):
        return replace(current, release_notes_seen_version=current_version)

    settings_manager.update_app_settings(persist)
    return jsonify({'acknowledged': True, 'version': current_version})


@core_bp.route('/test_translations')
def test_translations():
    return jsonify({
        'current_locale': get_locale(),
        'test_strings': {
            'base_de_donnees': _('Base de données'),
            'choisir_fichier': _('Choisir fichier'),
            'filtres': _('Filtres'),
            'cartes': _('Cartes'),
            'parametres': _('Paramètres'),
            'annuler': _('Cancel'),
            'graphisme_des_points': _('Graphisme des points'),
            'centre_du_point': _('Centre du point')
        }
    })


@core_bp.route('/api/locale')
def get_current_locale():
    locale = get_locale()
    return jsonify({
        'locale': locale,
        'language': (locale or 'fr').split('_')[0]
    })


@core_bp.route('/js_translations.js')
def js_translations():
    current_locale = get_locale() or 'fr'
    current_lang = (current_locale or 'fr').split('_')[0]

    translations = {
        'language_changed_message': _('La langue a été changée. La page va se recharger pour appliquer les modifications.'),
        'language_changed_message_en': 'The language has been changed. The page will reload to apply the changes.',
        'language_change_title': _('Changement de langue'),
        'language_change_title_en': 'Language Change',
        'language_change_message': _('La langue a été changée. L\'application va redémarrer pour appliquer les modifications.'),
        'language_change_message_en': 'The language has been changed. The application will restart to apply the changes.',
        'confirm': _('Confirmer'),
        'confirm_en': 'Confirm',
        'cancel': _('Annuler'),
        'cancel_en': 'Cancel',
        'current_lang': current_lang,
        'test_translation': _('Base de données')
    }

    localedir = current_app.config.get('BABEL_TRANSLATION_DIRECTORIES', 'translations')
    localedir = os.path.join(current_app.root_path, localedir)
    try:
        gt = gettext.translation('messages', localedir=localedir, languages=[current_lang], fallback=True)
        catalog = getattr(gt, '_catalog', {}) or {}
        js_messages = {k: v for k, v in catalog.items() if isinstance(k, str) and isinstance(v, str) and v}
    except Exception:
        js_messages = {}

    js_content = f"""
// Traductions JavaScript
window.TRANSLATIONS = window.TRANSLATIONS || {{}};
Object.assign(window.TRANSLATIONS, {json.dumps(translations, ensure_ascii=False)});
window.TRANSLATIONS.messages = {json.dumps(js_messages, ensure_ascii=False)};

window.t = function(msgid, vars) {{
    try {{
        const dict = (window.TRANSLATIONS && window.TRANSLATIONS.messages) ? window.TRANSLATIONS.messages : {{}};
        let s = (dict && Object.prototype.hasOwnProperty.call(dict, msgid)) ? dict[msgid] : msgid;
        if (vars && typeof vars === 'object') {{
            s = String(s).replace(/\\$\\{{(\\w+)\\}}/g, function(m, key) {{
                if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {{
                    return String(vars[key]);
                }}
                return m;
            }});
        }}
        return s;
    }} catch (_) {{
        return msgid;
    }}
}};
"""
    response = make_response(js_content)
    response.headers['Content-Type'] = 'application/javascript'
    response.headers['Cache-Control'] = 'public, max-age=3600'  # Cache 1 heure
    return response
