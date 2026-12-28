import sqlite3

from flask_babel import Babel
from flask_compress import Compress
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import event

db = SQLAlchemy()
babel = Babel()
compress = Compress()


def install_sqlite_pragmas(engine) -> None:
    """Pose les réglages de connexion de la base principale sur chaque
    connexion du pool.

    `foreign_keys` n'est pas persistant (par connexion) et ne peut pas être
    changé dans une transaction : il doit être posé à la création de la
    connexion, comme evolution_store le fait déjà pour evolution.db. Sans
    lui, les ForeignKey des modèles restent décoratives. `journal_mode` n'y
    est PAS posé : il est persistant dans le fichier — une seule fois au
    démarrage (create_app) évite la course de verrou au remplissage du pool.
    """
    @event.listens_for(engine, 'connect')
    def _set_pragmas(dbapi_connection, _record):
        if not isinstance(dbapi_connection, sqlite3.Connection):
            return
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON")
        cursor.close()


def enable_wal(engine) -> None:
    """Passe le fichier en journal WAL — persistant, donc une fois au
    démarrage. Les lectures (carte, statistiques) restent possibles pendant
    la transaction d'écriture d'un import, au lieu d'attendre sa fin. Sans
    effet sur une base en mémoire (son mode reste « memory »)."""
    if engine.url.get_backend_name() != 'sqlite':
        return
    with engine.connect() as conn:
        conn.exec_driver_sql("PRAGMA journal_mode = WAL")
