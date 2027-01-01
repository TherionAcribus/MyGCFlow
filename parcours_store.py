"""Parcours enregistrés : création, lecture, modification, suppression.

Un parcours est une sélection de trouvailles sur une plage de dates courte
(une journée, des vacances), rejouée cache par cache sur la page /parcours
(MyGCFlow_Plan_Parcours.md). Seule la sélection est stockée : l'ordre de
passage et les heures sont reconstruits à chaque ouverture.

Les ajustements manuels (lot 3 : rang, heure épinglée, journée, exclusion,
lieux et bases) sont stockés à part et appliqués par la reconstruction
(static/js/parcours_reconstruct.mjs) par-dessus son calcul.

Les erreurs de saisie lèvent `ParcoursError(code)` ; le blueprint traduit le
code en message (comme evolution_store).
"""

from __future__ import annotations

import json
import re
import threading
from collections import defaultdict
from datetime import date, datetime, time, timedelta

from sqlalchemy import func
from sqlalchemy.orm.exc import StaleDataError

from models import (Geocache, GpsVisit, LabDiscovery, Parcours, ParcoursLogPhotoSkip,
                    ParcoursOverride, ParcoursPhoto, ParcoursPlace, ParcoursPlanned, ParcoursTrack)
from settings_manager import (PARCOURS_CAMERA_MODES, PARCOURS_FRAMINGS,
                              PARCOURS_HEAD_STYLES,
                              PARCOURS_HOURS_DISPLAYS, PARCOURS_PACES,
                              PARCOURS_TITLE_SOURCES,
                              clean_parcours_photo_display_value,
                              clean_parcours_title_text)
from settings_manager import clean_survol3d_sparse
import parcours_weather
from parcours_style import TRAVEL_MODES, clean_parcours_style_sparse
from parcours_cards import clean_parcours_cards_sparse

NAME_MAX_LENGTH = 80
# Format pensé pour des sorties courtes : au-delà, l'animation cache par cache
# n'a plus de sens (l'animation jour par jour de la page principale s'impose).
MAX_DAYS = 92


class ParcoursError(Exception):
    def __init__(self, code: str, detail: dict | None = None):
        super().__init__(code)
        self.code = code
        # Compteurs ou détails renvoyés au client (ex. 'out-of-range').
        self.detail = detail or {}


# Les envois partent en parallèle côté page : sans sérialisation, deux envois
# d'un même fichier passeraient ensemble le contrôle « déjà là ? » puis
# s'inséreraient en doublon et écriraient le même .part. Le traitement lourd
# (normalisation, lecture GPX) reste hors du verrou.
_SAVE_LOCKS: dict[int, threading.Lock] = {}
_SAVE_LOCKS_GUARD = threading.Lock()


def save_lock(parcours_id: int) -> threading.Lock:
    """Verrou sérialisant les écritures (photos, traces) d'un parcours."""
    with _SAVE_LOCKS_GUARD:
        return _SAVE_LOCKS.setdefault(parcours_id, threading.Lock())


def _name(value) -> str:
    name = value.strip() if isinstance(value, str) else ''
    if not name:
        raise ParcoursError('name-empty')
    if len(name) > NAME_MAX_LENGTH:
        raise ParcoursError('name-too-long')
    return name


def _date(value) -> date:
    if isinstance(value, str):
        try:
            return date.fromisoformat(value.strip())
        except ValueError:
            pass
    raise ParcoursError('date-invalid')


def _bool(value, default: bool) -> bool:
    return value if isinstance(value, bool) else default


# Mode des trajets courts du parcours : à pied (défaut) ou à vélo. Le vélo
# n'est jamais deviné dans un parcours à pied (parcours_reconstruct.mjs).
SOFT_MODES = ('walk', 'bike')


def _soft_mode(value, default: str = 'walk') -> str:
    if value is None:
        return default
    if value not in SOFT_MODES:
        raise ParcoursError('soft-mode-invalid')
    return value


def _check_range(start: date, end: date) -> None:
    if end < start:
        raise ParcoursError('range-reversed')
    if (end - start).days + 1 > MAX_DAYS:
        raise ParcoursError('range-too-long')


# Réglages de lecture propres au parcours (colonne `playback`, JSON épars) :
# seules les clés explicitement réglées y vivent ; les autres suivent la
# préférence globale `parcours_playback` (le défaut). Mêmes domaines que
# `coerce_parcours_playback` de settings_manager.
_PLAYBACK_CHOICES = {
    'pace': PARCOURS_PACES,
    'hours': PARCOURS_HOURS_DISPLAYS,
    'camera': PARCOURS_CAMERA_MODES,
    'framing': PARCOURS_FRAMINGS,
    'head': PARCOURS_HEAD_STYLES,
    'title': PARCOURS_TITLE_SOURCES,
}
_PLAYBACK_FLAGS = ('day_cards', 'estimated_dashed')


def _playback_out(raw) -> dict:
    try:
        data = json.loads(raw) if raw else {}
    except (TypeError, ValueError):
        data = {}
    return data if isinstance(data, dict) else {}


def _playback_in(value) -> str | None:
    """Surcharges éparses : seules les clés connues et valides sont gardées ;
    rien de valable → NULL (le parcours suit alors le réglage global)."""
    if not isinstance(value, dict):
        return None
    kept = {key: item for key, item in value.items()
            if (key in _PLAYBACK_CHOICES and item in _PLAYBACK_CHOICES[key])
            or (key in _PLAYBACK_FLAGS and isinstance(item, bool))}
    # Titre personnalisé (« Titre affiché » › Titre personnalisé).
    title_text = clean_parcours_title_text(value.get('title_text'))
    if title_text is not None:
        kept['title_text'] = title_text
    return json.dumps(kept) if kept else None


# Affichage des photos propre au parcours (colonne `photo_display`, JSON
# épars) : même principe que `playback`, sur la préférence globale
# `parcours_photo_display`. Domaines : ceux de settings_manager.
def _photo_display_out(raw) -> dict:
    return _playback_out(raw)


def _photo_display_in(value) -> str | None:
    if not isinstance(value, dict):
        return None
    kept = {}
    for key, item in value.items():
        clean = clean_parcours_photo_display_value(key, item)
        if clean is not None:
            kept[key] = clean
    return json.dumps(kept) if kept else None


# Réglages artistiques propres au parcours (ergonomie 3D, lot 4) : colonnes
# `style`, `cards` (défaut = blocs du thème) et `survol3d` (défaut =
# préférence globale ; clés artistiques seulement, la préparation et le
# ralentissement de l'aperçu restent techniques et globaux). Même principe
# épars que `playback`.
def _sparse_out(raw) -> dict:
    return _playback_out(raw)


def _sparse_in(value, clean) -> str | None:
    kept = clean(value)
    return json.dumps(kept) if kept else None


def _style_in(value) -> str | None:
    return _sparse_in(value, clean_parcours_style_sparse)


def _cards_in(value) -> str | None:
    return _sparse_in(value, clean_parcours_cards_sparse)


def _survol3d_in(value) -> str | None:
    return _sparse_in(value, clean_survol3d_sparse)


def _weather_imported(value) -> str | None:
    """Réglages météo d'un fichier importé : corrections et pastille gardées,
    mais désactivée — l'accord d'envoyer des positions au service vaut pour
    l'ordinateur où il a été donné, pas pour le fichier."""
    return parcours_weather.settings_in(
        {**(value if isinstance(value, dict) else {}), 'enabled': False})


def to_dict(parcours: Parcours) -> dict:
    return {
        'id': parcours.id,
        'name': parcours.name,
        'date_start': parcours.date_start.isoformat(),
        'date_end': parcours.date_end.isoformat(),
        'include_labs': bool(parcours.include_labs),
        'include_dnf': bool(parcours.include_dnf),
        'soft_mode': parcours.soft_mode if parcours.soft_mode in SOFT_MODES else 'walk',
        'utc_offset_minutes': parcours.utc_offset_minutes,
        'playback': _playback_out(parcours.playback),
        'photo_display': _photo_display_out(parcours.photo_display),
        'style': _sparse_out(parcours.style),
        'cards': _sparse_out(parcours.cards),
        'survol3d': _sparse_out(parcours.survol3d),
        'weather': parcours_weather.settings_out(parcours.weather),
        'created_at': parcours.created_at.isoformat() if parcours.created_at else None,
        'updated_at': parcours.updated_at.isoformat() if parcours.updated_at else None,
    }


def list_parcours(session) -> list[dict]:
    """Les plus récents d'abord (plage), puis par nom, avec les compteurs
    affichés par la liste."""
    rows = session.query(Parcours).order_by(
        Parcours.date_start.desc(), Parcours.date_end.desc(), Parcours.name, Parcours.id).all()
    counts = _listing_counts(session, rows)
    return [{**to_dict(row), 'counts': counts[row.id]} for row in rows]


def _listing_counts(session, rows: list) -> dict[int, dict]:
    """{parcours_id → {stops, overrides, places, photos, tracks}} : quatre
    regroupements pour les objets rattachés, puis les étapes."""
    counts = {row.id: {'stops': 0, 'overrides': 0, 'places': 0,
                       'photos': 0, 'tracks': 0} for row in rows}
    if not rows:
        return counts
    ids = [row.id for row in rows]
    for model, key in ((ParcoursOverride, 'overrides'), (ParcoursPlace, 'places'),
                       (ParcoursPhoto, 'photos'), (ParcoursTrack, 'tracks')):
        for pid, n in session.query(model.parcours_id, func.count()).filter(
                model.parcours_id.in_(ids)).group_by(model.parcours_id):
            counts[pid][key] = n
    _listing_stops(session, rows, counts)
    return counts


def _listing_stops(session, rows: list, counts: dict) -> None:
    """Étapes de chaque parcours : trouvailles, Labs et DNF relevés par
    journée sur la réunion des plages (trois requêtes, quel que soit le
    nombre de parcours), puis répartis. Même règle que
    parcours_dataset.build_days — un DNF sur une cache trouvée le jour
    même ne compte pas — à une approximation près, assumée pour un badge :
    une cache sans position compterait."""
    lo = min(row.date_start for row in rows)
    hi = max(row.date_end for row in rows)
    with_labs = any(row.include_labs for row in rows)
    with_dnf = any(row.include_dnf for row in rows)

    finds: dict = defaultdict(int)
    found_keys: set = set()
    for code, found in session.query(Geocache.gc_code, Geocache.date_find).filter(
            Geocache.found.is_(True),
            Geocache.date_find >= datetime.combine(lo, time.min),
            Geocache.date_find < datetime.combine(hi + timedelta(days=1), time.min)):
        day = found.date() if isinstance(found, datetime) else found
        finds[day] += 1
        if with_dnf:
            found_keys.add((code, day))

    labs: dict = defaultdict(int)
    if with_labs:
        # Import local, comme dans parcours_dataset : lab_store importe
        # déjà les modèles.
        from lab_store import get_collection
        collection = get_collection(session)
        if collection is not None:
            for day, n in session.query(LabDiscovery.found_date, func.count()).filter(
                    LabDiscovery.collection_id == collection.id,
                    LabDiscovery.ready_clause(),
                    LabDiscovery.found_date >= lo, LabDiscovery.found_date <= hi,
                    ).group_by(LabDiscovery.found_date):
                labs[day] = n

    dnfs: dict = defaultdict(int)
    if with_dnf:
        # Import local : parcours_dataset importe ce module.
        from parcours_dataset import _my_logs
        for _, code, day in _my_logs(session, lo, hi)[1]:
            if (code, day) not in found_keys:
                dnfs[day] += 1

    for row in rows:
        day, total = row.date_start, 0
        while day <= row.date_end:
            total += finds[day]
            if row.include_labs:
                total += labs[day]
            if row.include_dnf:
                total += dnfs[day]
            day += timedelta(days=1)
        counts[row.id]['stops'] = total


def get(session, parcours_id: int) -> Parcours:
    row = session.get(Parcours, parcours_id)
    if row is None:
        raise ParcoursError('not-found')
    return row


def create(session, data: dict) -> Parcours:
    data = data if isinstance(data, dict) else {}
    start = _date(data.get('date_start'))
    end = _date(data.get('date_end', data.get('date_start')))
    _check_range(start, end)
    now = datetime.now()
    row = Parcours(
        name=_name(data.get('name')),
        date_start=start,
        date_end=end,
        include_labs=_bool(data.get('include_labs'), True),
        include_dnf=_bool(data.get('include_dnf'), True),
        soft_mode=_soft_mode(data.get('soft_mode')),
        created_at=now,
        updated_at=now,
    )
    session.add(row)
    session.commit()
    return row


def _out_of_range(session, parcours: Parcours, start: date, end: date) -> tuple:
    """(lieux et bases datés — plage de base comprise —, ajustements
    « journée ») hors de la plage."""
    places = session.query(ParcoursPlace).filter(
        ParcoursPlace.parcours_id == parcours.id, ParcoursPlace.date.isnot(None),
        (ParcoursPlace.date < start) | (ParcoursPlace.date > end)
        | (ParcoursPlace.end_date < start) | (ParcoursPlace.end_date > end)).all()
    days = session.query(ParcoursOverride).filter(
        ParcoursOverride.parcours_id == parcours.id, ParcoursOverride.day.isnot(None),
        (ParcoursOverride.day < start) | (ParcoursOverride.day > end)).all()
    return places, days


def _drop_out_of_range(session, parcours: Parcours, start: date, end: date) -> None:
    """Nettoie ce que la nouvelle plage laisse dehors : un lieu daté est
    supprimé (il n'a de sens que dans sa journée) ; l'ajustement « journée »
    est effacé — l'étape retrouve sa journée d'origine, le reste de
    l'ajustement est gardé."""
    places, days = _out_of_range(session, parcours, start, end)
    for place in places:
        session.delete(place)
    for override in days:
        override.day = None
        if _override_is_empty(override):
            session.delete(override)


def update(session, parcours_id: int, data: dict) -> Parcours:
    """Patch : une clé absente garde sa valeur."""
    row = get(session, parcours_id)
    data = data if isinstance(data, dict) else {}
    name = _name(data['name']) if 'name' in data else row.name
    start = _date(data['date_start']) if 'date_start' in data else row.date_start
    end = _date(data['date_end']) if 'date_end' in data else row.date_end
    _check_range(start, end)
    if (start, end) != (row.date_start, row.date_end):
        # Un rétrécissement qui laisserait des lieux ou des ajustements hors
        # de la plage est refusé sans `drop_orphans` (le client confirme) :
        # dehors, ils seraient invisibles tout en comptant dans les plafonds.
        if _bool(data.get('drop_orphans'), False):
            _drop_out_of_range(session, row, start, end)
        else:
            places, days = _out_of_range(session, row, start, end)
            if places or days:
                raise ParcoursError('out-of-range', {'places': len(places), 'days': len(days)})
    row.name = name
    row.date_start = start
    row.date_end = end
    row.include_labs = _bool(data.get('include_labs'), row.include_labs)
    row.include_dnf = _bool(data.get('include_dnf'), row.include_dnf)
    if 'soft_mode' in data:
        row.soft_mode = _soft_mode(data['soft_mode'])
    if 'utc_offset_minutes' in data:
        row.utc_offset_minutes = _utc_offset(data['utc_offset_minutes'])
    if 'playback' in data:
        row.playback = _playback_in(data['playback'])
    if 'photo_display' in data:
        row.photo_display = _photo_display_in(data['photo_display'])
    if 'style' in data:
        row.style = _style_in(data['style'])
    if 'cards' in data:
        row.cards = _cards_in(data['cards'])
    if 'survol3d' in data:
        row.survol3d = _survol3d_in(data['survol3d'])
    if 'weather' in data:
        row.weather = parcours_weather.settings_in(data['weather'])
    row.updated_at = datetime.now()
    try:
        session.commit()
    except StaleDataError:
        # Course avec une suppression : la ligne, chargée en début de
        # requête, a été détruite par une requête concurrente (serveur
        # multithread) avant ce commit — l'UPDATE ne matche plus rien.
        # L'écriture est sans objet : même réponse que si le parcours
        # n'existait déjà plus à l'arrivée de la requête.
        session.rollback()
        raise ParcoursError('not-found')
    return row


# Décalages UTC réels : de −12 h à +14 h.
UTC_OFFSET_RANGE = (-12 * 60, 14 * 60)


def _utc_offset(value) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) \
            or not (UTC_OFFSET_RANGE[0] <= value <= UTC_OFFSET_RANGE[1]):
        raise ParcoursError('utc-offset-invalid')
    return value


def delete(session, parcours_id: int) -> None:
    # Imports locaux : parcours_photos et parcours_tracks importent ce module.
    import parcours_photos
    import parcours_tracks
    row = get(session, parcours_id)
    pid = row.id
    session.query(ParcoursOverride).filter_by(parcours_id=pid).delete()
    session.query(ParcoursPlace).filter_by(parcours_id=pid).delete()
    session.query(ParcoursLogPhotoSkip).filter_by(parcours_id=pid).delete()
    parcours_photos.delete_all(session, pid)
    parcours_tracks.delete_all(session, pid)
    import parcours_planned
    parcours_planned.delete_all(session, pid)
    session.delete(row)
    session.commit()
    # Fichiers après le commit : un échec laisserait des lignes sans fichiers.
    parcours_photos.delete_files(pid)


# ---------------------------------------------------------------------------
# Duplication et export/import : la sélection, les ajustements et les lieux
# (le travail manuel) — jamais les photos ni les traces, fichiers trop lourds.
# ---------------------------------------------------------------------------

EXPORT_FORMAT = 'mygcflow-parcours'
EXPORT_VERSION = 1


# Clé d'ajustement du mode d'un trajet : « leg:<départ>><arrivée> ».
LEG_KEY_PREFIX = 'leg:'
# Mode du trajet entre deux journées : « night:<date d'arrivée> », `legMode`
# seul (`nightOverrideKey` de parcours_modes.mjs). Sans lui : une nuit, ou le
# mode que la page déduit de ses deux bouts (d'aéroport à aéroport…) ;
# NIGHT_MODE impose alors la nuit.
NIGHT_KEY_PREFIX = 'night:'
NIGHT_MODE = 'night'
# « place:<id> », suivi ou non d'un suffixe de passage de base.
_PLACE_KEY_RE = re.compile(r'place:(\d+)(:.*)?')


def _remap_place_key(key: str, place_ids: dict) -> str:
    """Clé « place:<ancien id> » recollée sur l'id du lieu copié (les lieux
    reçoivent un nouvel id à la duplication comme à l'import), ainsi que les
    passages d'une base (« place:<id>:<date>:start ») et les deux bouts d'un
    trajet (« leg:<départ>><arrivée> », mode imposé du segment). Les autres
    clés — trouvailles, Labs, DNF, lieux disparus — restent telles quelles.
    Même règle que `remapPlaceKey` de parcours_adjust.mjs."""
    if key.startswith(LEG_KEY_PREFIX) and '>' in key:
        sides = key[len(LEG_KEY_PREFIX):].split('>')
        return LEG_KEY_PREFIX + '>'.join(_remap_place_key(side, place_ids) for side in sides)
    match = _PLACE_KEY_RE.fullmatch(key)
    if match:
        mapped = place_ids.get(int(match.group(1)))
        if mapped is not None:
            return f'place:{mapped}{match.group(2) or ""}'
    return key


def _place_key_alive(key: str, place_ids: dict) -> bool:
    """La clé ne renvoie à aucun lieu absent du document importé. Les clés
    « place:<id> » d'un lieu supprimé avant l'export ne doivent pas être
    reprises : les lieux sont recréés sous de nouveaux ids — l'orpheline ne
    recollerait jamais — et l'id réattribué la rattacherait à un lieu sans
    rapport (mauvaise étape ajustée, voire doublon sur l'unicité avec
    l'ajustement de ce lieu). Les clés sans lieu (trouvailles, Labs, DNF)
    sont toujours vivantes : leur source peut revenir par un réimport des
    données — cf. count_orphaned_gc_overrides."""
    if key.startswith(LEG_KEY_PREFIX) and '>' in key:
        sides = key[len(LEG_KEY_PREFIX):].split('>')
        return all(_place_key_alive(side, place_ids) for side in sides)
    match = _PLACE_KEY_RE.fullmatch(key)
    if match:
        return int(match.group(1)) in place_ids
    return True


def purge_orphan_place_overrides(session, parcours_id: int) -> int:
    """Ajustements « place:<id> » dont le lieu n'existe plus → nombre purgé.

    À la suppression d'un lieu ils sont gardés pour « Annuler », mais la
    pile d'annulation ne survit pas à l'ouverture du parcours — purgés au
    chargement des entrées, ils ne comptent plus indéfiniment dans le
    plafond (MAX_OVERRIDES) et ne partent plus dans les exports. Les clés
    sans lieu (trouvailles, Labs, DNF) restent : leur source peut revenir
    par un réimport des données."""
    # « Vivant » s'écrit comme à l'import (_place_key_alive) avec les lieux
    # présents pour cible — l'identité leur suffit, elle ne lit que la
    # présence de l'id.
    live = {row.id: row.id for row in
            session.query(ParcoursPlace.id).filter_by(parcours_id=parcours_id)}
    rows = session.query(ParcoursOverride).filter_by(parcours_id=parcours_id).all()
    orphans = [row for row in rows if row.stop_key and not _place_key_alive(row.stop_key, live)]
    for row in orphans:
        session.delete(row)
    if orphans:
        session.commit()
    return len(orphans)


def duplicate(session, parcours_id: int) -> Parcours:
    """Copie un parcours et ses ajustements/lieux ; les photos et traces
    GPS ne sont pas copiées ; les tracés prévus, si."""
    src = get(session, parcours_id)
    now = datetime.now()
    row = Parcours(
        name=f'{src.name} (copie)'[:NAME_MAX_LENGTH],
        date_start=src.date_start,
        date_end=src.date_end,
        include_labs=src.include_labs,
        include_dnf=src.include_dnf,
        soft_mode=src.soft_mode,
        utc_offset_minutes=src.utc_offset_minutes,
        playback=src.playback,
        photo_display=src.photo_display,
        style=src.style,
        cards=src.cards,
        survol3d=src.survol3d,
        weather=src.weather,
        created_at=now,
        updated_at=now,
    )
    session.add(row)
    session.flush()                      # id de la copie pour ses enfants
    created = []
    for p in session.query(ParcoursPlace).filter_by(parcours_id=src.id).order_by(ParcoursPlace.id):
        place = ParcoursPlace(
            parcours_id=row.id, kind=p.kind, name=p.name,
            latitude=p.latitude, longitude=p.longitude,
            date=p.date, end_date=p.end_date, time=p.time, role=p.role or 'both',
            category=p.category, icon=p.icon, code=p.code, cache_type=p.cache_type,
            loop=p.loop,
            created_at=now)
        session.add(place)
        created.append((p.id, place))
    session.flush()                      # ids des lieux copiés
    place_ids = {old: new.id for old, new in created}
    # Clés « place:<id> » des boucles de parkings recollées sur les lieux
    # copiés (géocaches ajoutées à la main membres d'une boucle).
    for _old, place in created:
        if place.loop:
            place.loop = _remap_loop(place.loop, place_ids)
    for o in session.query(ParcoursOverride).filter_by(parcours_id=src.id):
        session.add(ParcoursOverride(
            parcours_id=row.id, stop_key=_remap_place_key(o.stop_key, place_ids), rank=o.rank,
            pinned_time=o.pinned_time, day=o.day, excluded=o.excluded,
            leg_mode=o.leg_mode, visit_min=o.visit_min,
            latitude=o.latitude, longitude=o.longitude, info_card=o.info_card, via=o.via,
            planned_off=o.planned_off))
    # Tracés prévus copiés (légers, à l'inverse des photos et traces GPS) :
    # les ajustements « détaché du tracé » copiés gardent leur sens.
    for p in session.query(ParcoursPlanned).filter_by(parcours_id=src.id).order_by(ParcoursPlanned.id):
        session.add(ParcoursPlanned(
            parcours_id=row.id, name=p.name, segments=p.segments,
            point_count=p.point_count, source_point_count=p.source_point_count,
            length_m=p.length_m, ascent_m=p.ascent_m, created_at=now))
    session.commit()
    return row


def _positions_from_segments(raw) -> list[tuple[float, float]]:
    """Points (lon, lat, …) des segments JSON d'une trace ou d'un tracé
    prévu → positions (lat, lon). JSON corrompu : aucune position — les
    relevés météo joints à l'export sont un supplément, pas une raison de
    refuser la sauvegarde du parcours."""
    try:
        segments = json.loads(raw) if raw else []
    except (TypeError, ValueError):
        return []
    positions = []
    for segment in segments if isinstance(segments, list) else ():
        if not isinstance(segment, list):
            continue
        for point in segment:
            if isinstance(point, (list, tuple)) and len(point) >= 2:
                positions.append((point[1], point[0]))
    return positions


def _weather_positions(session, parcours: Parcours) -> list[tuple[float, float]]:
    """Positions connues du parcours pour borner les relevés météo exportés :
    étapes reconstruites de la plage (trouvailles, Labs, DNF, GPS), lieux,
    positions d'étapes déplacées, points de passage, traces et tracés
    prévus. Le client échantillonne aussi les longs trajets : la boîte
    englobante élargie dans parcours_weather couvre ces intermédiaires sans
    reconstruire toute la chronologie."""
    positions = []
    # Import local : parcours_dataset importe ce module pour lire le parcours
    # et ses ajustements. À l'exécution de l'export, les deux modules sont
    # chargés — pas de cycle à l'importation.
    from parcours_dataset import build_days
    days = build_days(session, parcours.date_start, parcours.date_end,
                      include_labs=parcours.include_labs, include_dnf=parcours.include_dnf,
                      utc_offset_minutes=parcours.utc_offset_minutes)['days']
    for day in days:
        for stop in day.get('stops') or []:
            positions.append((stop.get('lat'), stop.get('lon')))
    for row in session.query(ParcoursPlace.latitude, ParcoursPlace.longitude).filter_by(parcours_id=parcours.id):
        positions.append((row[0], row[1]))
    for row in session.query(ParcoursOverride).filter_by(parcours_id=parcours.id):
        positions.append((row.latitude, row.longitude))
        for point in _via_list(row.via) or []:
            if isinstance(point, (list, tuple)) and len(point) >= 2:
                positions.append((point[1], point[0]))
    for (segments,) in session.query(ParcoursTrack.segments).filter_by(parcours_id=parcours.id):
        positions.extend(_positions_from_segments(segments))
    for (segments,) in session.query(ParcoursPlanned.segments).filter_by(parcours_id=parcours.id):
        positions.extend(_positions_from_segments(segments))
    return positions


def export_payload(session, parcours_id: int) -> dict:
    """Le parcours en un fichier JSON réimportable (sans photos ni traces).

    Les relevés météo du cache utiles à la plage et à la zone du parcours
    partent à la racine (`weather`, best-effort à l'import) : clé absente
    quand rien ne correspond, jamais de liste vide."""
    parcours = get(session, parcours_id)
    payload = {
        'format': EXPORT_FORMAT,
        'version': EXPORT_VERSION,
        'parcours': {
            'name': parcours.name,
            'date_start': parcours.date_start.isoformat(),
            'date_end': parcours.date_end.isoformat(),
            'include_labs': bool(parcours.include_labs),
            'include_dnf': bool(parcours.include_dnf),
            'soft_mode': parcours.soft_mode if parcours.soft_mode in SOFT_MODES else 'walk',
            'utc_offset_minutes': parcours.utc_offset_minutes,
            'playback': _playback_out(parcours.playback),
            'photo_display': _photo_display_out(parcours.photo_display),
            'style': _sparse_out(parcours.style),
            'cards': _sparse_out(parcours.cards),
            'survol3d': _sparse_out(parcours.survol3d),
            'weather': parcours_weather.settings_out(parcours.weather),
        },
        'overrides': [override_to_dict(row) for row in
                      session.query(ParcoursOverride).filter_by(parcours_id=parcours.id)],
        'places': [place_to_dict(row) for row in
                   session.query(ParcoursPlace).filter_by(parcours_id=parcours.id)
                   .order_by(ParcoursPlace.id)],
    }
    exported_weather = parcours_weather.export_rows(
        session, parcours.date_start, parcours.date_end,
        _weather_positions(session, parcours))
    if exported_weather:
        payload['weather'] = exported_weather
    return payload


def import_parcours(session, data: dict) -> Parcours:
    """Recrée un parcours depuis un export : mêmes validations qu'à la
    création et aux ajustements ; tout ou rien (une entrée invalide n'importe
    rien)."""
    row, _place_ids = _import_core(session, data)
    return row


def _import_core(session, data: dict, commit: bool = True, report: dict | None = None) -> tuple:
    """Cœur de l'import : (parcours recréé, {ancien id de lieu → nouvel id}).
    Le mapping sert à l'import d'une archive ZIP (parcours_export.import_zip)
    pour recoller les clés « place:<id> » des photos ; tout ou rien, comme
    import_parcours. `commit=False` : l'appelant commit lui-même — l'import
    d'une archive couvre document, traces et photos en une transaction.
    `report` (archive seulement) reçoit le compte `weather` des relevés
    météo ajoutés au cache partagé — clé absente ou entrées malformées : 0,
    sans erreur."""
    data = data if isinstance(data, dict) else {}
    p = data.get('parcours')
    version = data.get('version')
    if data.get('format') != EXPORT_FORMAT:
        raise ParcoursError('import-invalid')
    # Une version entière plus récente n'est pas un fichier corrompu : elle
    # peut porter des clés ou des règles que cette version de l'application
    # ne connaît pas encore. Toute autre valeur reste un export invalide.
    if not isinstance(version, int) or isinstance(version, bool):
        raise ParcoursError('import-invalid')
    if version > EXPORT_VERSION:
        raise ParcoursError('import-version')
    if version != EXPORT_VERSION or not isinstance(p, dict):
        raise ParcoursError('import-invalid')
    # Nom, dates, plage, options : la validation de `create`.
    start = _date(p.get('date_start'))
    end = _date(p.get('date_end', p.get('date_start')))
    _check_range(start, end)
    now = datetime.now()
    row = Parcours(
        name=_name(p.get('name')),
        date_start=start,
        date_end=end,
        include_labs=_bool(p.get('include_labs'), True),
        include_dnf=_bool(p.get('include_dnf'), True),
        soft_mode=p.get('soft_mode') if p.get('soft_mode') in SOFT_MODES else 'walk',
        utc_offset_minutes=_utc_offset(p.get('utc_offset_minutes')),
        playback=_playback_in(p.get('playback')),
        photo_display=_photo_display_in(p.get('photo_display')),
        style=_style_in(p.get('style')),
        cards=_cards_in(p.get('cards')),
        survol3d=_survol3d_in(p.get('survol3d')),
        weather=_weather_imported(p.get('weather')),
        created_at=now,
        updated_at=now,
    )
    overrides = data.get('overrides')
    places = data.get('places')
    if not isinstance(overrides, list) or len(overrides) > MAX_OVERRIDES \
            or not isinstance(places, list) or len(places) > MAX_PLACES:
        raise ParcoursError('import-invalid')
    session.add(row)
    try:
        session.flush()
        created = []
        for place in places:
            new_place = ParcoursPlace(parcours_id=row.id, created_at=now,
                                      **_place_fields(place, row))
            session.add(new_place)
            created.append((place.get('id'), new_place))
        session.flush()
        # Clés « place:<id> » des ajustements recollées sur les lieux recréés.
        place_ids = {}
        for src_id, new_place in created:
            if isinstance(src_id, int) and not isinstance(src_id, bool) and src_id not in place_ids:
                place_ids[src_id] = new_place.id
        # Celles des boucles de parkings aussi (géocaches ajoutées à la main
        # membres d'une boucle) — même règle qu'à la duplication.
        for _src_id, new_place in created:
            if new_place.loop:
                new_place.loop = _remap_loop(new_place.loop, place_ids)
        for patch in overrides:
            columns = _override_columns(patch, row)
            # Ajustement d'un lieu supprimé avant l'export : écarté, sinon
            # l'id réattribué le rattacherait à un lieu sans rapport.
            if not _place_key_alive(columns['stop_key'], place_ids):
                continue
            columns['stop_key'] = _remap_place_key(columns['stop_key'], place_ids)
            o = ParcoursOverride(parcours_id=row.id, **columns)
            if o.excluded is None:
                o.excluded = False
            # Une ligne vide n'a pas de sens, comme dans patch_overrides.
            if not o.excluded and all(getattr(o, f) is None for f in
                                      ('rank', 'pinned_time', 'day', 'leg_mode', 'visit_min', 'latitude',
                                       'info_card', 'via', 'planned_off')):
                continue
            session.add(o)
        # Relevés météo embarqués par l'export : cache partagé, best-effort.
        # Contrairement au document du parcours, une entrée mal formée est
        # écartée sans rien invalider ; une ligne déjà présente n'est jamais
        # écrasée (parcours_weather.import_rows).
        weather_added = parcours_weather.import_rows(session, data.get('weather'))
        if report is not None:
            report['weather'] = weather_added
        if commit:
            session.commit()
        else:
            session.flush()
    except Exception:
        session.rollback()
        raise
    return row, place_ids


def count_orphaned_gc_overrides(session, parcours_id: int) -> int:
    """Ajustements du parcours visant un code GC absent de la base.

    Seules les clés nues sont comptées : « lab: », « dnf: » et « place: »
    renvoient à d'autres sources, hors de ce contrôle, « leg: » et « night: »
    à un trajet (mode imposé). Les clés sont peu
    nombreuses (MAX_OVERRIDES) mais la base peut être grande : la présence
    est relevée par lots plutôt qu'en chargeant tous les codes."""
    rows = session.query(ParcoursOverride.stop_key).filter_by(parcours_id=parcours_id).all()
    keys = [key for (key,) in rows
            if isinstance(key, str) and not key.startswith(('lab:', 'dnf:', 'place:', LEG_KEY_PREFIX, NIGHT_KEY_PREFIX))]
    unique = list(dict.fromkeys(keys))
    missing = set(unique)
    for start in range(0, len(unique), 500):
        chunk = unique[start:start + 500]
        present = session.query(Geocache.gc_code).filter(Geocache.gc_code.in_(chunk))
        missing.difference_update(code for (code,) in present)
        # Cache trouvée sur le GPS, pas encore dans le My Finds : son étape
        # existe (gps_visits.py), l'ajustement n'est pas orphelin.
        visited = session.query(GpsVisit.gc_code).filter(GpsVisit.gc_code.in_(chunk))
        missing.difference_update(code for (code,) in visited)
    # Doubler une même clé est impossible par l'unicité, mais compter les
    # lignes plutôt que les clés garde le compte exact si elle venait à sauter.
    return sum(1 for key in keys if key in missing)


def import_feedback(session, parcours: Parcours) -> dict:
    """Informations non bloquantes d'un import réussi : doublon de nom et
    ajustements visant des trouvailles absentes de la base locale."""
    feedback = {}
    duplicate = session.query(Parcours.id).filter(
        Parcours.name == parcours.name, Parcours.id != parcours.id).first()
    if duplicate is not None:
        feedback['nameExists'] = True
    orphaned = count_orphaned_gc_overrides(session, parcours.id)
    if orphaned:
        feedback['orphanedOverrides'] = orphaned
    return feedback


# ---------------------------------------------------------------------------
# Ajustements manuels (lot 3) : on stocke les corrections, jamais le résultat
# ---------------------------------------------------------------------------

STOP_KEY_MAX_LENGTH = 96
# `cache` : géocache trouvée mais absente des données importées (log
# oublié, mauvaise date, compte d'un proche) — une étape comptée comme une
# trouvaille, portée par la table des lieux pour profiter de leurs gestes
# (déplacer, supprimer, annuler, exporter).
PLACE_KINDS = ('base', 'place', 'cache')
# Code GC d'une géocache ajoutée à la main (facultatif).
_GC_CODE_RE = re.compile(r'GC[0-9A-Z]{1,8}')
CACHE_TYPE_MAX_LENGTH = 50
DEFAULT_CACHE_TYPE = 'Traditional Cache'
# Rôle d'une base : départ et retour, départ seul ou retour seul.
BASE_ROLES = ('both', 'start', 'end')
# Catégorie d'affichage d'un lieu ou d'une base : icône dans la liste et sur
# la carte — le comportement reste porté par `kind`.
PLACE_CATEGORIES = ('other', 'parking', 'station', 'port', 'airport', 'meal', 'viewpoint', 'lodging', 'supply',
                    'custom')
# Icône Tabler libre pour la catégorie « custom » (« ti-flag »…).
_ICON_RE = re.compile(r'ti-[a-z0-9][a-z0-9-]{0,46}')
# Boucle explicite d'un parking (lot « boucles parking ») : stockée sur le
# lieu en JSON {keys, back, mode} — clés des étapes de la boucle, retour à
# la voiture après la dernière (défaut oui), mode des trajets intérieurs.
LOOP_MODES = ('walk', 'bike')
LOOP_MAX_KEYS = 200
LOOP_KEY_MAX_LENGTH = 120
# Mode d'un trajet (lot 6) : moyen de transport, ou `straight` (ligne droite,
# sans itinéraire). Posé sur la clé du segment, « leg:<départ>><arrivée> »
# (`legOverrideKey` de parcours_reconstruct.mjs) ; une clé d'étape portant
# `legMode` est l'ancien format, encore lu par la page.
LEG_MODES = (*TRAVEL_MODES, 'straight')
# Fiche de l'étape forcée ou masquée ; absent/null : suit les réglages.
INFO_CARD_STATES = ('force', 'hide')
# Points de passage d'un trajet (`via`, clé « leg: » seulement) : au plus
# MAX_VIA_POINTS, dans l'ordre du trajet. Chaque point : [lon, lat] (relié
# selon le calcul : ligne droite si le service ne connaît pas de chemin
# à cet endroit), ou [lon, lat, VIA_LINK] pour l'imposer — `line` : relié
# en ligne droite (sentier inconnu des services), `route` : par les
# chemins du service, même loin de lui. 100 borne le coût d'un trajet
# (101 tronçons, requêtes déjà découpées à 50 points pour les services —
# trois lots quand tout est routable), pas une limite fournisseur ; la
# constante cliente partagée vit dans
# static/js/parcours_via.mjs et les tests comparent les deux valeurs.
MAX_VIA_POINTS = 100
VIA_LINKS = ('line', 'route')
MAX_VISIT_MIN = 12 * 60                    # douze heures de visite à une étape
MAX_OVERRIDES = 2000
MAX_PLACES = 200
_TIME_RE = re.compile(r'(?:[01]\d|2[0-3]):[0-5]\d')


def _time_or_none(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, str) and _TIME_RE.fullmatch(value.strip()):
        return value.strip()
    raise ParcoursError('time-invalid')


def _day_in_range(value, parcours: Parcours) -> date | None:
    if value is None:
        return None
    day = _date(value)
    if not (parcours.date_start <= day <= parcours.date_end):
        raise ParcoursError('day-out-of-range')
    return day


def override_to_dict(row: ParcoursOverride) -> dict:
    return {
        'key': row.stop_key,
        'rank': row.rank,
        'pinnedTime': row.pinned_time,
        'day': row.day.isoformat() if row.day else None,
        'excluded': bool(row.excluded),
        'legMode': row.leg_mode,
        'visitMin': row.visit_min,
        'position': ({'lat': row.latitude, 'lon': row.longitude}
                     if row.latitude is not None and row.longitude is not None else None),
        'infoCard': row.info_card,
        'via': _via_list(row.via),
        'plannedOff': True if row.planned_off else None,
    }


def _via_list(raw) -> list | None:
    """Points de passage gardés (JSON) → [[lon, lat], …], None sans."""
    if not raw:
        return None
    try:
        points = json.loads(raw)
    except ValueError:
        return None
    return points if isinstance(points, list) and points else None


def _via_json(value, key: str) -> str | None:
    """Points de passage d'un patch → JSON gardé ; [] ou None les efface.
    Réservés aux trajets (clé « leg: ») ; coordonnées arrondies au 1e-6°."""
    if value is None or value == []:
        return None
    if not key.startswith(LEG_KEY_PREFIX) or not isinstance(value, list) or len(value) > MAX_VIA_POINTS:
        raise ParcoursError('override-invalid')
    points = []
    for point in value:
        if not isinstance(point, (list, tuple)) or len(point) not in (2, 3)                 or any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in point[:2]):
            raise ParcoursError('override-invalid')
        link = point[2] if len(point) == 3 else None
        if link is not None and link not in VIA_LINKS:
            raise ParcoursError('override-invalid')
        lon, lat = float(point[0]), float(point[1])
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            raise ParcoursError('override-invalid')
        points.append([round(lon, 6), round(lat, 6)] + ([link] if link else []))
    return json.dumps(points, separators=(',', ':'))


def _loop_json(value) -> str | None:
    """Boucle explicite d'un parking validée → JSON normalisé (None : pas de
    boucle). Forme {keys, back, mode} : `keys` liste de clés d'étapes,
    `back` retour à la voiture après la dernière (défaut oui), `mode` mode
    des trajets intérieurs (défaut « walk »)."""
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ParcoursError('place-invalid')
    keys = value.get('keys')
    if not isinstance(keys, list) or len(keys) > LOOP_MAX_KEYS \
            or any(not isinstance(k, str) or not k or len(k) > LOOP_KEY_MAX_LENGTH for k in keys):
        raise ParcoursError('place-invalid')
    back = value.get('back', True)
    if not isinstance(back, bool):
        raise ParcoursError('place-invalid')
    mode = value.get('mode', 'walk')
    if mode not in LOOP_MODES:
        raise ParcoursError('place-invalid')
    # Doublons retirés, ordre conservé : la reconstruction groupe les
    # membres dans leur ordre de passage, celui de la liste ne sert qu'à
    # l'édition.
    unique = list(dict.fromkeys(keys))
    return json.dumps({'keys': unique, 'back': back, 'mode': mode}, separators=(',', ':'))


def _remap_loop(loop_json: str | None, place_ids: dict) -> str | None:
    """Clés « place:<id> » d'une boucle recollées sur les lieux copiés, comme
    celles des ajustements (`_remap_place_key`) : les géocaches ajoutées à
    la main membres d'une boucle reçoivent un nouvel id à la duplication
    comme à l'import."""
    if not loop_json:
        return loop_json
    try:
        data = json.loads(loop_json)
    except (TypeError, ValueError):
        return loop_json
    if isinstance(data, dict) and isinstance(data.get('keys'), list):
        data['keys'] = [_remap_place_key(k, place_ids) if isinstance(k, str) else k
                        for k in data['keys']]
        return json.dumps(data, separators=(',', ':'))
    return loop_json


def place_to_dict(row: ParcoursPlace) -> dict:
    loop = None
    if row.loop:
        try:
            loop = json.loads(row.loop)
        except (TypeError, ValueError):
            loop = None
    return {
        'id': row.id,
        'kind': row.kind,
        'name': row.name or '',
        'lat': row.latitude,
        'lon': row.longitude,
        'date': row.date.isoformat() if row.date else None,
        'endDate': row.end_date.isoformat() if row.end_date else None,
        'time': row.time,
        'role': row.role or 'both',
        'category': row.category or 'other',
        'icon': row.icon,
        'code': row.code,
        'cacheType': row.cache_type,
        'loop': loop,
    }


def _overrides(session, parcours_id: int) -> list[dict]:
    return [override_to_dict(row) for row in
            session.query(ParcoursOverride).filter_by(parcours_id=parcours_id)
            .order_by(ParcoursOverride.stop_key).all()]


def adjustments(session, parcours_id: int, with_tracks: bool = True) -> dict:
    """{overrides, places, photos, cameras[, tracks]} d'un parcours. Sans les
    traces (leurs points GPS pèsent lourd) pour les relectures de gestes qui
    n'y touchent pas."""
    import parcours_photos
    import parcours_planned
    import parcours_tracks
    places = session.query(ParcoursPlace).filter_by(parcours_id=parcours_id) \
        .order_by(ParcoursPlace.id).all()
    payload = {
        'overrides': _overrides(session, parcours_id),
        'places': [place_to_dict(row) for row in places],
        **parcours_photos.list_photos(session, parcours_id),
    }
    if with_tracks:
        payload['tracks'] = parcours_tracks.list_tracks(session, parcours_id)
        # Tracés prévus : avec les traces (même poids, mêmes relectures).
        payload['planned'] = parcours_planned.list_planned(session, parcours_id)
    return payload


# Colonnes d'un ajustement validé à partir d'un patch {key, rank?…} ; un
# champ présent est contrôlé, un absent n'apparaît pas dans le résultat.
def _override_columns(patch, parcours: Parcours) -> dict:
    if not isinstance(patch, dict):
        raise ParcoursError('override-invalid')
    key = patch.get('key')
    if not isinstance(key, str) or not key or len(key) > STOP_KEY_MAX_LENGTH:
        raise ParcoursError('override-invalid')
    leg_modes = LEG_MODES
    if key.startswith(NIGHT_KEY_PREFIX):
        # Trajet entre deux journées : un moyen de transport ou la nuit, rien
        # d'autre (jamais « ligne droite »).
        leg_modes = (*TRAVEL_MODES, NIGHT_MODE)
        if any(value not in (None, False, []) for name, value in patch.items() if name not in ('key', 'legMode')):
            raise ParcoursError('override-invalid')
        try:
            date.fromisoformat(key[len(NIGHT_KEY_PREFIX):])
        except ValueError:
            raise ParcoursError('override-invalid') from None
    columns = {'stop_key': key}
    if 'rank' in patch:
        rank = patch['rank']
        if rank is not None and (isinstance(rank, bool) or not isinstance(rank, int) or rank < 0):
            raise ParcoursError('override-invalid')
        columns['rank'] = rank
    if 'pinnedTime' in patch:
        columns['pinned_time'] = _time_or_none(patch['pinnedTime'])
    if 'day' in patch:
        columns['day'] = _day_in_range(patch['day'], parcours)
    if 'excluded' in patch:
        if not isinstance(patch['excluded'], bool):
            raise ParcoursError('override-invalid')
        columns['excluded'] = patch['excluded']
    if 'legMode' in patch:
        if patch['legMode'] is not None and patch['legMode'] not in leg_modes:
            raise ParcoursError('override-invalid')
        columns['leg_mode'] = patch['legMode']
    if 'visitMin' in patch:
        visit = patch['visitMin']
        if visit is not None and (isinstance(visit, bool) or not isinstance(visit, int)
                                  or visit < 0 or visit > MAX_VISIT_MIN):
            raise ParcoursError('override-invalid')
        columns['visit_min'] = visit
    if 'position' in patch:
        position = patch['position']
        if position is None:
            columns['latitude'] = columns['longitude'] = None
        else:
            values = [position.get(k) if isinstance(position, dict) else None for k in ('lat', 'lon')]
            if any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in values) \
                    or not (-90 <= values[0] <= 90 and -180 <= values[1] <= 180):
                raise ParcoursError('override-invalid')
            columns['latitude'], columns['longitude'] = (round(float(v), 6) for v in values)
    if 'infoCard' in patch:
        if patch['infoCard'] is not None and patch['infoCard'] not in INFO_CARD_STATES:
            raise ParcoursError('override-invalid')
        columns['info_card'] = patch['infoCard']
    if 'via' in patch:
        columns['via'] = _via_json(patch['via'], key)
    if 'plannedOff' in patch:
        # Trajet détaché du tracé prévu : `true` (clé « leg: ») ou null.
        value = patch['plannedOff']
        if value not in (True, None, False) or (value and not key.startswith(LEG_KEY_PREFIX)):
            raise ParcoursError('override-invalid')
        columns['planned_off'] = True if value else None
    return columns


def _override_is_empty(row: ParcoursOverride) -> bool:
    """Une ligne sans plus aucun ajustement n'a pas de sens : à retirer."""
    return (row.rank is None and row.pinned_time is None and row.day is None and not row.excluded
            and row.leg_mode is None and row.visit_min is None and row.latitude is None
            and row.info_card is None and row.via is None and not row.planned_off)


def patch_overrides(session, parcours_id: int, patches) -> dict:
    """Applique une liste de patchs {key, rank?, pinnedTime?, day?, excluded?} :
    un champ présent remplace la valeur (null l'efface), un champ absent la
    garde. Une étape sans plus aucun ajustement perd sa ligne. Tout ou rien :
    un patch invalide n'applique aucun des autres."""
    parcours = get(session, parcours_id)
    if not isinstance(patches, list) or len(patches) > MAX_OVERRIDES:
        raise ParcoursError('override-invalid')
    existing = {row.stop_key: row for row in
                session.query(ParcoursOverride).filter_by(parcours_id=parcours.id)}
    try:
        for patch in patches:
            columns = _override_columns(patch, parcours)
            key = columns.pop('stop_key')
            row = existing.get(key)
            if row is None:
                row = ParcoursOverride(parcours_id=parcours.id, stop_key=key, excluded=False)
                session.add(row)
                existing[key] = row
            for name, value in columns.items():
                setattr(row, name, value)
        for key, row in list(existing.items()):
            if _override_is_empty(row):
                if row.id is not None:
                    session.delete(row)
                else:
                    session.expunge(row)
        parcours.updated_at = datetime.now()
        session.commit()
    except Exception:
        session.rollback()
        raise
    # Seuls les ajustements changent : la réponse n'a pas à porter lieux,
    # photos et points GPS des traces à chaque geste.
    return {'overrides': _overrides(session, parcours.id)}


def clear_overrides(session, parcours_id: int) -> dict:
    parcours = get(session, parcours_id)
    session.query(ParcoursOverride).filter_by(parcours_id=parcours.id).delete()
    parcours.updated_at = datetime.now()
    session.commit()
    return {'overrides': _overrides(session, parcours.id)}


def _place_fields(data: dict, parcours: Parcours, current: ParcoursPlace | None = None) -> dict:
    data = data if isinstance(data, dict) else {}
    fields = {}
    kind = data.get('kind', current.kind if current else None)
    if kind not in PLACE_KINDS:
        raise ParcoursError('place-invalid')
    fields['kind'] = kind
    if 'name' in data or current is None:
        name = data.get('name')
        name = name.strip() if isinstance(name, str) else ''
        if len(name) > NAME_MAX_LENGTH:
            raise ParcoursError('name-too-long')
        fields['name'] = name
    for field, low, high in (('lat', -90, 90), ('lon', -180, 180)):
        if field in data or current is None:
            value = data.get(field)
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not (low <= value <= high):
                raise ParcoursError('place-invalid')
            fields['latitude' if field == 'lat' else 'longitude'] = float(value)
    if 'date' in data or current is None:
        fields['date'] = _day_in_range(data.get('date'), parcours)
    if 'endDate' in data or current is None:
        fields['end_date'] = _day_in_range(data.get('endDate'), parcours)
    if 'time' in data or current is None:
        fields['time'] = _time_or_none(data.get('time'))
    if 'role' in data or current is None:
        role = data.get('role', 'both')
        if role not in BASE_ROLES:
            raise ParcoursError('place-invalid')
        fields['role'] = role
    if 'category' in data or current is None:
        category = data.get('category', 'other')
        if category not in PLACE_CATEGORIES:
            raise ParcoursError('place-invalid')
        fields['category'] = category
    if 'icon' in data or current is None:
        icon = data.get('icon')
        icon = icon.strip() if isinstance(icon, str) else None
        if icon and not _ICON_RE.fullmatch(icon):
            raise ParcoursError('place-invalid')
        fields['icon'] = icon or None
    if 'code' in data or current is None:
        code = data.get('code')
        code = code.strip().upper() if isinstance(code, str) else ''
        if code and not _GC_CODE_RE.fullmatch(code):
            raise ParcoursError('cache-code-invalid')
        fields['code'] = code or None
    if 'cacheType' in data or current is None:
        cache_type = data.get('cacheType')
        cache_type = cache_type.strip() if isinstance(cache_type, str) else ''
        if len(cache_type) > CACHE_TYPE_MAX_LENGTH:
            raise ParcoursError('place-invalid')
        fields['cache_type'] = cache_type or None
    if 'loop' in data or current is None:
        fields['loop'] = _loop_json(data.get('loop'))
    date_value = fields.get('date', current.date if current else None)
    end_date_value = fields.get('end_date', current.end_date if current else None)
    # Un lieu ou une géocache est une étape d'une journée : sa date est
    # requise. Une base sans date vaut pour toutes les journées.
    if kind in ('place', 'cache') and date_value is None:
        raise ParcoursError('place-invalid')
    # Le rôle ne vaut que pour les bases : un lieu (nouveau, converti, ou
    # rôle explicitement posé dessus) garde « both ».
    if kind != 'base' and ('role' in fields or 'kind' in fields):
        fields['role'] = 'both'
    # La fin de plage ne vaut que pour les bases : sur un lieu ou une
    # géocache (nouveau, converti, ou valeur explicitement posée dessus),
    # elle est forcée à NULL — même patron que le rôle.
    if kind != 'base' and ('end_date' in fields or 'kind' in fields):
        end_date_value = None
        fields['end_date'] = None
    # Une base de plage a toujours un début, et sa fin ne le précède pas.
    # Fin égale au début : la plage n'ajouterait rien — normalisée à NULL.
    if kind == 'base' and end_date_value is not None:
        if date_value is None or end_date_value < date_value:
            raise ParcoursError('place-invalid')
        fields['end_date'] = end_date_value if end_date_value > date_value else None
    if kind == 'cache':
        # Une géocache se reconnaît à son nom ou à son code ; son type
        # décide de la durée de visite et du point du thème.
        name_value = fields.get('name', current.name if current else '')
        code_value = fields.get('code', current.code if current else None)
        if not name_value and not code_value:
            raise ParcoursError('cache-name-empty')
        if not fields.get('cache_type', current.cache_type if current else None):
            fields['cache_type'] = DEFAULT_CACHE_TYPE
        # Ni catégorie ni icône : son repère est celui d'une trouvaille.
        if 'kind' in fields or 'category' in fields or 'icon' in fields:
            fields['category'], fields['icon'] = 'other', None
    elif 'kind' in fields and current is not None and current.kind == 'cache':
        # Géocache devenue lieu ou base : code et type n'ont plus de sens.
        fields['code'] = fields['cache_type'] = None
    # L'icône libre ne vaut que pour la catégorie « custom » : quitter cette
    # catégorie (ou l'icône envoyée sans elle) efface l'icône.
    category_value = fields.get('category', current.category if current else 'other')
    if category_value != 'custom' and ('category' in fields or 'icon' in fields):
        fields['icon'] = None
    # La boucle explicite ne vaut que pour un lieu de catégorie « parking » :
    # posée ailleurs elle est forcée à null, et quitter le parking (ou le
    # kind « place ») l'efface — comme l'icône hors catégorie « custom ».
    kind_value = fields.get('kind', current.kind if current else None)
    if (kind_value != 'place' or category_value != 'parking') \
            and ('loop' in fields or 'category' in fields or 'kind' in fields):
        fields['loop'] = None
    return fields


def create_place(session, parcours_id: int, data: dict) -> dict:
    parcours = get(session, parcours_id)
    if session.query(ParcoursPlace).filter_by(parcours_id=parcours.id).count() >= MAX_PLACES:
        raise ParcoursError('place-invalid')
    row = ParcoursPlace(parcours_id=parcours.id, created_at=datetime.now(),
                        **_place_fields(data, parcours))
    session.add(row)
    parcours.updated_at = datetime.now()
    session.commit()
    return place_to_dict(row)


def _get_place(session, parcours: Parcours, place_id: int) -> ParcoursPlace:
    row = session.get(ParcoursPlace, place_id)
    if row is None or row.parcours_id != parcours.id:
        raise ParcoursError('place-not-found')
    return row


def update_place(session, parcours_id: int, place_id: int, data: dict) -> dict:
    parcours = get(session, parcours_id)
    row = _get_place(session, parcours, place_id)
    try:
        for name, value in _place_fields(data, parcours, row).items():
            setattr(row, name, value)
    except Exception:
        session.rollback()
        raise
    parcours.updated_at = datetime.now()
    session.commit()
    return place_to_dict(row)


def delete_place(session, parcours_id: int, place_id: int) -> None:
    parcours = get(session, parcours_id)
    session.delete(_get_place(session, parcours, place_id))
    parcours.updated_at = datetime.now()
    session.commit()


def lookup_cache(session, code) -> dict:
    """Ce que la base locale sait d'une géocache, pour pré-remplir l'ajout
    à la main : {code, known, name, type, lat, lon, foundOn}. `known` est
    faux quand ni le My Finds ni une fiche lue par le favori ne la
    connaissent — le formulaire reste alors à remplir. `foundOn` : jour de
    la trouvaille dans le My Finds (souvent hors de la plage : c'est
    pourquoi elle manquait au parcours)."""
    import log_store
    from models import CacheRef
    code = code.strip().upper() if isinstance(code, str) else ''
    if not _GC_CODE_RE.fullmatch(code):
        raise ParcoursError('cache-code-invalid')
    row = session.query(Geocache).filter(Geocache.gc_code == code)         .order_by(Geocache.found.desc(), Geocache.id).first()
    ref = None
    collection = log_store.get_collection(session)
    if collection is not None:
        ref = session.query(CacheRef).filter_by(collection_id=collection.id, gc_code=code).first()
    position = log_store.cache_position(ref, row)

    def first(*values):
        for value in values:
            if isinstance(value, str) and value.strip():
                return value.strip()
        return None

    found_on = row.date_find if row is not None and row.found and row.date_find else None
    return {
        'code': code,
        'known': row is not None or ref is not None,
        'name': first(getattr(ref, 'name', None), getattr(row, 'cache_name', None)),
        'type': first(getattr(ref, 'cache_type', None), getattr(row, 'cache_type', None)),
        'lat': float(position[0]) if position else None,
        'lon': float(position[1]) if position else None,
        'foundOn': found_on.date().isoformat() if isinstance(found_on, datetime) else
                   (found_on.isoformat() if found_on else None),
    }
