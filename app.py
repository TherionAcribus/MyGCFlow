import hashlib
import os

from flask import Flask
from flask_babel import gettext as _

import migrations
import paths
from config import Config
import security
from extensions import babel, compress, db
from localization import get_locale
from blueprints import register_blueprints

gettext = _


def create_app(config_object=None):
    # Racines explicites : les ressources (templates, static, translations) sont
    # lues à côté du code, l'instance (base SQLite) vit dans le dossier de
    # données de l'utilisateur — cf. paths.py.
    app = Flask(
        __name__,
        root_path=str(paths.resource_dir()),
        instance_path=str(paths.ensure_dir(paths.instance_dir())),
    )
    app.config.from_object(Config)
    if config_object:
        if isinstance(config_object, dict):
            app.config.update(config_object)
        else:
            app.config.from_object(config_object)

    security.init_app(app)
    babel.init_app(app, locale_selector=get_locale)
    db.init_app(app)
    # Compression HTTP (gzip/deflate/brotli) pour toutes les réponses — le
    # GeoJSON (10+ Mo pour un gros compte) compresse à ~10–15 % de sa taille.
    compress.init_app(app)

    register_blueprints(app)

    app.jinja_env.globals['_'] = _
    app.jinja_env.globals['icons_css_version'] = _static_version(
        app, 'vendor/tabler-icons/tabler-icons-subset.css')
    with app.app_context():
        # Avant toute connexion du pool — foreign_keys ne se pose que hors
        # transaction, à la création de la connexion.
        from extensions import install_sqlite_pragmas, enable_wal
        install_sqlite_pragmas(db.engine)
        # Fichier vide avec des sauvegardes présentes : jamais légitime (une
        # base n'est plus vide une fois le schéma écrit) — SQLite l'ouvrirait
        # comme une base neuve et repartirait silencieusement à zéro. Détecté
        # avant toute connexion puisque rien ne ferait échouer le démarrage.
        db_path = migrations._database_path(db)
        if db_path is not None and _is_empty_with_backups(db_path):
            raise migrations.DatabaseCorruptedError(
                db_path, "le fichier de la base est vide",
                migrations.find_latest_backup(db_path))
        try:
            # Le contrôle précède create_all : sur une base revenue d'une version
            # future, create_all pourrait déjà recréer des tables que ce schéma a
            # abandonnées. On refuse avant toute modification.
            migrations.ensure_schema_compatibility(db)
            db.create_all()
            migrations.upgrade(db)
            # Après les migrations : le passage en WAL verrouille le fichier un
            # instant, il ne doit pas se mêler à leurs transactions.
            enable_wal(db.engine)
            # Entretien du cache d'itinéraires : une ligne non relue depuis
            # longtemps (positions intermédiaires d'un point de passage glissé)
            # est oubliée — une fois par lancement, jamais par requête.
            import parcours_routing
            removed = parcours_routing.purge_cache(db.session)
            if removed:
                print(f"[parcours] cache d'itinéraires : {removed} tronçon(s) "
                      f"non relu(s) depuis {parcours_routing.CACHE_PURGE_AFTER_DAYS} jours oublié(s)")
        except Exception as exc:
            raise _startup_error(db, exc) from exc

    return app


def _startup_error(db, exc: Exception) -> Exception:
    """Arbitre un échec de l'initialisation : corruption avérée de la base, ou
    exception d'origine inchangée.

    `PRAGMA quick_check` lit chaque page (~0,4 s pour 30 Mo) — hors de
    question à chaque démarrage, il ne s'exécute qu'ici, quand le démarrage
    a déjà échoué. S'il dit la base saine (ou quand l'échec est le refus
    d'un schéma futur), l'exception d'origine est relancée telle quelle.
    """
    db_path = migrations._database_path(db)
    if db_path is None:
        return exc
    detail = migrations.diagnose_database(db_path)
    if detail is None:
        return exc
    return migrations.DatabaseCorruptedError(
        db_path, detail, migrations.find_latest_backup(db_path))


def _is_empty_with_backups(db_path) -> bool:
    try:
        return db_path.exists() and db_path.stat().st_size == 0 \
            and migrations.find_latest_backup(db_path) is not None
    except OSError:
        return False


def _static_version(app, relative_path):
    """Empreinte courte d'un fichier statique, à passer en `?v=` dans son URL.

    Flask ne fixe aucune durée de cache aux fichiers statiques : le navigateur
    les garde alors selon une heuristique (une fraction de leur âge), et un
    fichier régénéré — sous-ensemble d'icônes après l'ajout d'une icône —
    resterait périmé jusqu'à un rechargement forcé. L'empreinte suit le
    contenu, donc l'URL aussi.
    """
    try:
        with open(os.path.join(app.static_folder, relative_path), 'rb') as f:
            return hashlib.sha256(f.read()).hexdigest()[:10]
    except OSError:
        return '0'


app = create_app()


if __name__ == '__main__':
    # Port 5001 : 5000 est souvent pris par un autre serveur local, et le
    # navigateur range le localStorage par origine, donc par port — garder le
    # même port préserve les préférences entre dev et launcher (--port 5001).
    # GCMAP_PORT permet d'en prendre un autre au besoin.
    app.run(debug=True, port=int(os.environ.get('GCMAP_PORT', 5001)))
