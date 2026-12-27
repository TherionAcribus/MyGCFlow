"""Métadonnées internes de la base principale, table `db_meta` (migration v46).

Deux clés :

- `data_revision` : compteur incrémenté DANS LA TRANSACTION de chaque
  mutation du jeu « carte » (table `geocache` — import « My Finds » ou
  vidage — et découvertes Labs). Le cache GeoJSON (geojson_cache.py) et les
  empreintes de la page Statistiques se cléent dessus, à la place de la
  date de modification du fichier SQLite, que toute écriture sans rapport
  (parcours, logs, cache d'itinéraires) changeait — chaque retour sur la
  carte régénérait alors tout le jeu. À révision égale le contenu du jeu
  est le même, y compris après restauration d'une sauvegarde : la révision
  voyage avec les données. Contrat : toute mutation du jeu « carte » incrémente
  le compteur dans sa transaction — les chemins sont ceux qui appelaient
  déjà `geojson_cache.invalidate()` (imports et vidage GPX, mutations Labs).
- `geocaches_imported_at` : date du dernier import « My Finds », au format
  « AAAA-MM-JJ HH:MM:SS » servi en `loadDate` au frontend — avant, la date
  de modification du fichier, que n'importe quelle écriture avançait.
"""

from datetime import datetime

from sqlalchemy import text

KEY_DATA_REVISION = "data_revision"
KEY_GEOCACHES_IMPORTED_AT = "geocaches_imported_at"

IMPORTED_AT_FORMAT = "%Y-%m-%d %H:%M:%S"


def get_value(session, key: str):
    """Valeur brute de la clé (texte), None si absente."""
    return session.execute(
        text("SELECT value FROM db_meta WHERE key = :key"), {"key": key}).scalar()


def set_value(session, key: str, value) -> None:
    """Pose la clé dans la transaction courante — le commit appartient à
    l'appelant : une métadonnée voyage avec la mutation qu'elle décrit."""
    session.execute(text(
        "INSERT INTO db_meta (key, value) VALUES (:key, :value) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value"),
        {"key": key, "value": None if value is None else str(value)})


def data_revision(session) -> int:
    """Révision courante du jeu « carte » ; 0 avant toute mutation."""
    try:
        return int(get_value(session, KEY_DATA_REVISION) or 0)
    except (TypeError, ValueError):
        return 0


def bump_data_revision(session) -> None:
    """Incrémente la révision du jeu « carte ». Une seule requête, donc
    atomique vis-à-vis des autres écrivains, dans la transaction courante :
    la révision ne peut pas rater la mutation qu'elle accompagne."""
    session.execute(text(
        "INSERT INTO db_meta (key, value) VALUES (:key, '1') "
        "ON CONFLICT(key) DO UPDATE SET value = CAST(db_meta.value AS INTEGER) + 1"),
        {"key": KEY_DATA_REVISION})


def note_geocaches_import(session, moment: datetime | None = None) -> None:
    """Date le dernier import « My Finds » réussi (dans sa transaction)."""
    set_value(session, KEY_GEOCACHES_IMPORTED_AT,
              (moment or datetime.now()).strftime(IMPORTED_AT_FORMAT))


def geocaches_imported_at(session):
    """Texte « AAAA-MM-JJ HH:MM:SS » du dernier import « My Finds », None
    s'il est antérieur au suivi (la date du fichier fait alors office) ou
    si la base a été vidée depuis."""
    return get_value(session, KEY_GEOCACHES_IMPORTED_AT)


def clear_geocaches_import(session) -> None:
    """Oublie la date d'import — la base vidée n'a plus d'import à dater."""
    session.execute(
        text("DELETE FROM db_meta WHERE key = :key"),
        {"key": KEY_GEOCACHES_IMPORTED_AT})
