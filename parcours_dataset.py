"""Entrées d'un parcours (MyGCFlow_Plan_Parcours.md, § 3) : les étapes de
chaque jour de la plage, avec tous les indices utiles à la reconstruction de
l'ordre et des heures, qui se fait côté client (parcours_model.mjs).

Étapes possibles :

- `find` : une trouvaille du My Finds (`geocache`), clé = code GC. `logId` :
  identifiant Geocaching du log de trouvaille du même jour, lu dans
  `log_event` (alimenté par l'import My Finds et la carte « Mes logs ») — il
  croît avec l'ordre de SAISIE des logs, pas forcément avec l'ordre de
  passage ;
- `lab` : une étape Adventure Lab résolue et datée, clé = `lab:<uuid>`.
  `localTime` : heure locale réelle de la validation quand la source en
  porte une (`lab_geojson.found_local_time`) ; `country` et `state` :
  empruntés à la géocache de la base la plus proche, comme en mode Normal
  (`lab_geojson.compute_borrowed_geo` — les GPX Lab2Gpx n'en portent pas) ;
- `dnf` : un DNF du joueur, clé = `dnf:<log_id>` — il s'est déplacé, même
  sans trouver. Écarté quand la même cache est trouvée le même jour : la
  trouvaille représente déjà le passage.

Visites du GPS (`gps_visit`, gps_visits.py) : une trouvaille ou un DNF
visité le même jour reçoit `gpsTime`, l'instant UTC du log sur le GPS —
converti en heure locale côté client, avec le décalage des traces. Une
cache trouvée sur le GPS mais absente du My Finds devient une étape `find`
marquée `gps` (clé = code GC, la même qu'une fois le My Finds réimporté :
les ajustements la suivent) ; un DNF du GPS sans log DNF ce jour-là, une
étape `dnf` marquée `gps`, clé `dnf:gps:<code>:<jour>`.

L'heure des trouvailles (`time_find`) n'est jamais servie : elle est
factice dans les GPX (19:00 / 20:00 UTC).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import func

import gc_attributes
import gps_visits
import log_store
import parcours_store
from lab_geojson import compute_borrowed_geo, found_local_time
from log_formats import CATEGORY_DNF, CATEGORY_FIND, SOURCE_LOGS, log_category
from models import CacheRef, CacheWaypoint, Geocache, GpsVisit, LabDiscovery, LogEvent

KIND_FIND = 'find'
KIND_LAB = 'lab'
KIND_DNF = 'dnf'


def _chunks(items, size=900):
    items = list(items)
    for start in range(0, len(items), size):
        yield items[start:start + size]


def _as_date(value):
    return value.date() if isinstance(value, datetime) else value


def _number(value):
    return float(value) if value is not None else None


def _first_text(*values):
    for value in values:
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _placed_date(ref, row):
    for value in (getattr(ref, 'placed_date', None), getattr(row, 'published_date', None)):
        if isinstance(value, datetime):
            return value.date().isoformat()
        if isinstance(value, date):
            return value.isoformat()
    return None


def _my_logs(session, start: date, end: date):
    """{(code, jour) → plus petit log_id de trouvaille}, liste des DNF
    (log_id, code, jour) et ensemble des (code, jour) dont un log de
    trouvaille porte un point favori, pour le joueur sur la plage. Vides
    sans logs importés ou sans compte identifié."""
    finds, dnfs, favorites = {}, [], set()
    collection = log_store.get_collection(session)
    if collection is None or collection.account_user_id is None:
        return finds, dnfs, favorites, False
    rows = session.query(LogEvent.log_id, LogEvent.gc_code, LogEvent.log_date, LogEvent.type_id,
                         LogEvent.favorite).filter(
        LogEvent.collection_id == collection.id,
        LogEvent.author_id == collection.account_user_id,
        LogEvent.log_date >= start,
        LogEvent.log_date <= end,
    )
    for log_id, code, day, type_id, favorite in rows:
        category = log_category(type_id)
        if category == CATEGORY_FIND:
            key = (code, day)
            if key not in finds or log_id < finds[key]:
                finds[key] = log_id
            if favorite:
                favorites.add(key)
        elif category == CATEGORY_DNF:
            dnfs.append((log_id, code, day))
    return finds, dnfs, favorites, True


def _cache_refs(session, codes) -> dict:
    """{code → fiche `cache_ref`} — vide sans collection de logs."""
    collection = log_store.get_collection(session)
    refs = {}
    if collection is None:
        return refs
    for chunk in _chunks(sorted(codes)):
        for ref in session.query(CacheRef).filter(
                CacheRef.collection_id == collection.id, CacheRef.gc_code.in_(chunk)):
            refs[ref.gc_code] = ref
    return refs


def _pos_source(origin):
    """Origine de position signalée dans la liste des étapes : seulement
    quand elle diffère de la position publiée attendue."""
    return origin if origin in (log_store.POSITION_CORRECTED, log_store.POSITION_MANUAL) else None


def _cache_facts(ref) -> dict:
    """Total de PF et nombre de trouvailles lus sur la fiche par le favori
    « Mes logs », avec le jour de l'export qui les porte : valeurs à la date
    de la collecte, jamais à celle du passage (§ 15.2 du plan)."""
    if ref is None or (ref.favorite_points is None and ref.found_count is None):
        return {'favoritePoints': None, 'foundCount': None, 'factsAt': None}
    at = ref.source_exported_at or ref.updated_at
    return {'favoritePoints': ref.favorite_points, 'foundCount': ref.found_count,
            'factsAt': at.date().isoformat() if at else None}


def _cache_place(ref, row) -> dict:
    """Pays, région et attributs de la cache : comptés par les panneaux
    Stats de la page (mêmes propriétés que les trouvailles de la carte
    principale, bdd.py). Le My Finds prime, la fiche lue par le favori
    « Mes logs » complète — attributs compris (DNF, Labs exclus, caches
    absentes d'un My Finds plus ancien que le parcours)."""
    attributes = gc_attributes.from_json(getattr(row, 'attributes', None))
    if attributes is None:
        attributes = gc_attributes.from_json(getattr(ref, 'attributes', None))
    return {
        'country': _first_text(getattr(row, 'country', None), getattr(ref, 'country', None)),
        'state': _first_text(getattr(row, 'state', None), getattr(ref, 'state', None)),
        'attributes': attributes,
    }


def _owner(ref, row) -> str | None:
    """Propriétaire affiché par la fiche de l'étape : le « placée par » du
    My Finds (le nom que montre geocaching.com), sinon le propriétaire lu
    par le favori « Mes logs », sinon le compte propriétaire du GPX."""
    for value in (getattr(row, 'placed_by', None), getattr(ref, 'owner_name', None),
                  getattr(row, 'owner', None)):
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _find_stops(session, start: date, end: date, find_logs: dict, favorites: set,
                counts: dict) -> dict:
    """{jour → [étape]} des trouvailles de la plage."""
    by_day = defaultdict(list)
    rows = session.query(Geocache).filter(
        Geocache.found.is_(True),
        Geocache.date_find >= datetime.combine(start, time.min),
        Geocache.date_find < datetime.combine(end + timedelta(days=1), time.min),
    ).all()
    refs = _cache_refs(session, {row.gc_code for row in rows})
    for row in rows:
        day = _as_date(row.date_find)
        ref = refs.get(row.gc_code)
        position = log_store.cache_position(ref, row)
        if position is None:
            counts['missing_position'] += 1
            continue
        lat, lon, origin = position
        by_day[day].append({
            'key': row.gc_code,
            'kind': KIND_FIND,
            'code': row.gc_code,
            'name': row.cache_name,
            'type': row.cache_type,
            'difficulty': row.difficulty,
            'terrain': row.terrain,
            'owner': _owner(ref, row),
            'container': _first_text(getattr(ref, 'container', None), row.container),
            'placedDate': _placed_date(ref, row),
            **_cache_place(ref, row),
            'lon': float(lon),
            'lat': float(lat),
            'posSource': _pos_source(origin),
            'favorite': (row.gc_code, day) in favorites,
            **_cache_facts(ref),
            'logId': find_logs.get((row.gc_code, day)),
            'localTime': None,
        })
        counts['finds'] += 1
    return by_day


def _lab_stops(session, start: date, end: date, by_day: dict, counts: dict) -> None:
    # Import local : lab_store importe déjà les modèles — éviter un cycle
    # (même précaution que lab_geojson._get_collection).
    from lab_store import get_collection
    collection = get_collection(session)
    if collection is None:
        return
    rows = session.query(LabDiscovery).filter(
        LabDiscovery.collection_id == collection.id,
        LabDiscovery.ready_clause(),
        LabDiscovery.found_date >= start,
        LabDiscovery.found_date <= end,
    ).all()
    # Pays et région empruntés à la géocache la plus proche. Recalculé à
    # chaque fois, comme poses_dataset : la mémorisation de borrowed_geo ne
    # tient pas compte des lignes passées — un sous-ensemble d'étapes la
    # remplirait de valeurs incomplètes pour les autres appelants.
    geo = compute_borrowed_geo(session, rows) if rows else {}
    for row in rows:
        country, state = geo.get(row.id, (None, None))
        by_day[row.found_date].append({
            'key': f"lab:{row.stage_uuid or row.local_uid}",
            'kind': KIND_LAB,
            'code': None,
            'name': row.stage_title,
            'adventure': row.adventure_title,
            'type': 'Lab Cache',
            'difficulty': None,
            'terrain': None,
            'owner': None,
            'container': None,
            'placedDate': None,
            'lon': float(row.longitude),
            'lat': float(row.latitude),
            'logId': None,
            'localTime': found_local_time(row),
            'country': country,
            'state': state,
        })
        counts['labs'] += 1


def _dnf_stops(session, dnfs: list, by_day: dict, counts: dict) -> None:
    found_days = {(stop['code'], day) for day, stops in by_day.items()
                  for stop in stops if stop['kind'] == KIND_FIND}
    # Comme les trouvailles : un DNF par cache et par jour — deux logs DNF
    # le même jour sur la même cache (artifacte de log ou seconde tentative)
    # ne font pas deux étapes au même endroit comptées deux fois ; le plus
    # petit log_id (le premier essai) fait foi. Les photos de l'autre log se
    # rattachent à l'étape de la cache ce jour-là — la même.
    first = {}
    for log_id, code, day in dnfs:
        key = (code, day)
        if key not in first or log_id < first[key]:
            first[key] = log_id
    kept = [(log_id, code, day) for log_id, code, day in dnfs
            if (code, day) not in found_days and first[(code, day)] == log_id]
    if not kept:
        return
    codes = {code for _, code, _ in kept}
    refs, finds = _cache_refs(session, codes), {}
    for chunk in _chunks(sorted(codes)):
        for row in session.query(Geocache).filter(Geocache.gc_code.in_(chunk)):
            finds[row.gc_code] = row
    for log_id, code, day in kept:
        ref, row = refs.get(code), finds.get(code)

        def pick(ref_attr, row_attr=None):
            value = getattr(ref, ref_attr, None) if ref is not None else None
            if value is None and row is not None:
                value = getattr(row, row_attr or ref_attr, None)
            return value

        position = log_store.cache_position(ref, row)
        if position is None:
            counts['missing_position'] += 1
            continue
        lat, lon, origin = position
        by_day[day].append({
            'key': f"dnf:{log_id}",
            'kind': KIND_DNF,
            'code': code,
            'name': pick('name', 'cache_name'),
            'type': pick('cache_type'),
            'difficulty': _number(pick('difficulty')),
            'terrain': _number(pick('terrain')),
            'owner': _owner(ref, row),
            'container': _first_text(getattr(ref, 'container', None), getattr(row, 'container', None)),
            'placedDate': _placed_date(ref, row),
            **_cache_place(ref, row),
            'lon': float(lon),
            'lat': float(lat),
            'posSource': _pos_source(origin),
            'favorite': False,
            **_cache_facts(ref),
            'logId': log_id,
            'localTime': None,
        })
        counts['dnf'] += 1


# ---------------------------------------------------------------------------
# Visites du GPS (gps_visits.py)
# ---------------------------------------------------------------------------

def local_day(utc: datetime, utc_offset_minutes=None) -> date:
    """Jour local d'un instant UTC naïf : décalage réglé du parcours, sinon
    fuseau de cet ordinateur à cet instant — le repli du client
    (`resolveUtcOffset`, parcours_tracks.mjs) quand rien d'autre ne le
    donne."""
    if utc_offset_minutes is not None:
        return (utc + timedelta(minutes=int(utc_offset_minutes))).date()
    try:
        return utc.replace(tzinfo=timezone.utc).astimezone().date()
    except (OverflowError, OSError, ValueError):
        return utc.date()


def _gps_visits(session, start: date, end: date, utc_offset_minutes):
    """Visites trouvées / DNF dont le jour local peut tomber dans la plage :
    [(visite, jour local)], par instant croissant. La fenêtre UTC déborde
    d'un jour de chaque côté (fuseaux de −12 h à +14 h)."""
    low = datetime.combine(start - timedelta(days=1), time.min)
    high = datetime.combine(end + timedelta(days=2), time.min)
    rows = session.query(GpsVisit).filter(
        GpsVisit.visited_at >= low, GpsVisit.visited_at < high,
        GpsVisit.category.in_((gps_visits.CATEGORY_FIND, gps_visits.CATEGORY_DNF)),
    ).order_by(GpsVisit.visited_at, GpsVisit.id).all()
    return [(row, local_day(row.visited_at, utc_offset_minutes)) for row in rows]


def _gps_time_for(visits, code, category, day):
    """Instant UTC (ISO) de la visite de `code` qui correspond à l'étape du
    jour `day` : la première du même jour local, sinon la plus proche à un
    jour près (décalage du serveur et du client différents). Le client
    revérifie le jour avec son propre décalage."""
    best = None
    for row, local in visits:
        if row.gc_code != code or row.category != category:
            continue
        gap = abs((local - day).days)
        if gap > 1:
            continue
        if best is None or gap < best[0]:
            best = (gap, row)
    return gps_visits.iso_utc(best[1].visited_at) if best else None


def _attach_gps_times(by_day: dict, visits, counts: dict) -> None:
    for day, stops in by_day.items():
        for stop in stops:
            category = {KIND_FIND: gps_visits.CATEGORY_FIND, KIND_DNF: gps_visits.CATEGORY_DNF}.get(stop['kind'])
            if not category or not stop.get('code') or stop.get('gpsTime'):
                continue
            value = _gps_time_for(visits, stop['code'], category, day)
            if value:
                stop['gpsTime'] = value
                counts['gps_times'] += 1


def _ref_or(ref, attr, fallback):
    value = getattr(ref, attr, None) if ref is not None else None
    return fallback if value is None else value


def _gps_stop(row, ref, day, kind, key, find_logs, favorites, counts, unplaced):
    """Étape d'une cache visitée sur le GPS, absente des autres sources.
    Position : saisie ou corrigée sur la fiche lue par le favori, sinon
    celle relevée sur le GPS, sinon les coordonnées publiées de la fiche."""
    position = log_store.cache_position(ref, None)
    if (position is None or position[2] == log_store.POSITION_PUBLISHED) \
            and row.latitude is not None and row.longitude is not None:
        position = (row.latitude, row.longitude, None)
    name = _first_text(getattr(ref, 'name', None), row.cache_name)
    if position is None:
        counts['missing_position'] += 1
        unplaced.append({'code': row.gc_code, 'name': name, 'date': day.isoformat(), 'kind': kind})
        return None
    lat, lon, origin = position
    return {
        'key': key,
        'kind': kind,
        'code': row.gc_code,
        'name': name,
        'type': _first_text(getattr(ref, 'cache_type', None), row.cache_type),
        'difficulty': _number(_ref_or(ref, 'difficulty', row.difficulty)),
        'terrain': _number(_ref_or(ref, 'terrain', row.terrain)),
        'owner': _owner(ref, None),
        'container': _first_text(getattr(ref, 'container', None)),
        'placedDate': _placed_date(ref, None),
        **_cache_place(ref, None),
        'lon': float(lon),
        'lat': float(lat),
        'posSource': _pos_source(origin),
        'favorite': kind == KIND_FIND and (row.gc_code, day) in favorites,
        **_cache_facts(ref),
        'logId': find_logs.get((row.gc_code, day)) if kind == KIND_FIND else None,
        'localTime': None,
        'gps': True,
        'gpsTime': gps_visits.iso_utc(row.visited_at),
    }


def _gps_find_stops(session, start, end, visits, by_day, find_logs, favorites, counts,
                    unplaced, skip_codes) -> None:
    """Trouvailles du GPS absentes du My Finds : une étape par cache, à la
    première visite « trouvée » de la plage. Une cache que le My Finds
    connaît (même à une autre date) n'en crée jamais : sa trouvaille est
    déjà ailleurs, le GPS ne fait que donner l'heure."""
    first = {}
    for row, day in visits:
        if row.category != gps_visits.CATEGORY_FIND or not (start <= day <= end):
            continue
        if not gps_visits.is_gc_code(row.gc_code) or row.gc_code in skip_codes:
            continue
        first.setdefault(row.gc_code, (row, day))
    if not first:
        return
    codes = sorted(first)
    known = set()
    for chunk in _chunks(codes):
        known.update(code for (code,) in session.query(Geocache.gc_code).filter(
            Geocache.found.is_(True), Geocache.gc_code.in_(chunk)))
    codes = [code for code in codes if code not in known]
    refs = _cache_refs(session, codes)
    for code in codes:
        row, day = first[code]
        stop = _gps_stop(row, refs.get(code), day, KIND_FIND, code,
                         find_logs, favorites, counts, unplaced)
        if stop:
            by_day[day].append(stop)
            counts['gps'] += 1


def _gps_dnf_stops(session, start, end, visits, by_day, counts, unplaced) -> None:
    """DNF du GPS sans log DNF ni trouvaille de la même cache ce jour-là :
    une étape par cache et par jour, à la première tentative."""
    taken = {(stop['code'], day) for day, stops in by_day.items() for stop in stops
             if stop['kind'] in (KIND_FIND, KIND_DNF) and stop.get('code')}
    first = {}
    for row, day in visits:
        if row.category != gps_visits.CATEGORY_DNF or not (start <= day <= end):
            continue
        if not gps_visits.is_gc_code(row.gc_code) or (row.gc_code, day) in taken:
            continue
        first.setdefault((row.gc_code, day), row)
    if not first:
        return
    refs = _cache_refs(session, {code for code, _ in first})
    for (code, day), row in first.items():
        stop = _gps_stop(row, refs.get(code), day, KIND_DNF, f"dnf:gps:{code}:{day.isoformat()}",
                         {}, set(), counts, unplaced)
        if stop:
            by_day[day].append(stop)
            counts['gps'] += 1


def _stop_sort_key(stop: dict):
    # Ordre stable du transport ; l'ordre de passage est décidé côté client.
    return (stop['logId'] is None, stop['logId'] or 0, stop['localTime'] or '', stop['key'])


def build_days(session, start: date, end: date, include_labs=True, include_dnf=True,
               keep_empty=True, include_gps=True, utc_offset_minutes=None,
               skip_gps_codes=()) -> dict:
    """{days: [{date, stops}], counts, logsAvailable, gpsUnplaced} sur
    [start, end] — un jour par date, même sans étape quand `keep_empty` (les
    jours vides comptent dans un voyage). Sans parcours enregistré : sert
    aussi au banc de calibration (tools/parcours_bench_export.py).
    `utc_offset_minutes` : décalage réglé du parcours, pour le jour local
    des visites du GPS ; `skip_gps_codes` : codes déjà posés à la main dans
    le parcours (pas d'étape GPS en double)."""
    counts = {'finds': 0, 'labs': 0, 'dnf': 0, 'missing_position': 0, 'gps': 0, 'gps_times': 0}
    unplaced = []
    find_logs, dnfs, favorites, logs_available = _my_logs(session, start, end)
    by_day = _find_stops(session, start, end, find_logs, favorites, counts)
    visits = _gps_visits(session, start, end, utc_offset_minutes) if include_gps else []
    if visits:
        _gps_find_stops(session, start, end, visits, by_day, find_logs, favorites, counts,
                        unplaced, set(skip_gps_codes))
    if include_labs:
        _lab_stops(session, start, end, by_day, counts)
    if include_dnf:
        _dnf_stops(session, dnfs, by_day, counts)
        if visits:
            _gps_dnf_stops(session, start, end, visits, by_day, counts, unplaced)
    if visits:
        _attach_gps_times(by_day, visits, counts)
    days = []
    day = start
    while day <= end:
        stops = by_day.get(day, [])
        if stops or keep_empty:
            days.append({'date': day.isoformat(), 'stops': sorted(stops, key=_stop_sort_key)})
        day += timedelta(days=1)
    return {'days': days, 'counts': counts, 'logsAvailable': logs_available, 'gpsUnplaced': unplaced}


def _parkings(session, days: list) -> list:
    """Parkings connus des caches du parcours (waypoints lus sur leur fiche
    par le favori « Mes logs ») : [{code, name, lat, lon}], proposés comme
    lieux par la page (§ 15.6 du plan)."""
    collection = log_store.get_collection(session)
    codes = sorted({stop['code'] for day in days for stop in day['stops'] if stop.get('code')})
    if collection is None or not codes:
        return []
    parkings = []
    for chunk in _chunks(codes):
        for w in session.query(CacheWaypoint).filter(
                CacheWaypoint.collection_id == collection.id,
                CacheWaypoint.kind == 'parking',
                CacheWaypoint.gc_code.in_(chunk)).order_by(CacheWaypoint.gc_code, CacheWaypoint.id):
            parkings.append({'code': w.gc_code, 'name': w.name, 'lat': w.latitude, 'lon': w.longitude})
    return parkings


def build_inputs(session, parcours_id: int) -> dict:
    """{parcours, days: [{date, stops}], counts, logsAvailable, parkings,
    overrides, places} du parcours — ajustements manuels compris (lot 3)."""
    parcours = parcours_store.get(session, parcours_id)
    adjustments = parcours_store.adjustments(session, parcours.id)
    manual_codes = {place.get('code') for place in adjustments.get('places') or []
                    if place.get('kind') == 'cache' and place.get('code')}
    payload = build_days(session, parcours.date_start, parcours.date_end,
                         include_labs=parcours.include_labs, include_dnf=parcours.include_dnf,
                         utc_offset_minutes=parcours.utc_offset_minutes,
                         skip_gps_codes=manual_codes)
    return {'parcours': parcours_store.to_dict(parcours), **payload,
            'parkings': _parkings(session, payload['days']),
            'gpsVisits': gps_visits.status(session),
            **adjustments}


def collect_codes(session, parcours_id: int) -> dict:
    """Caches du parcours que le favori « Mes logs » peut relire (§ 15.3 du
    plan) : {codes, unread}. Trouvailles et DNF de la plage, étapes exclues
    comprises (elles peuvent revenir) et caches sans position aussi (la
    fiche lue la donnera) ; ni Labs ni lieux, sans fiche sur le site.
    `unread` : celles qui n'ont pas encore de fiche lue par le favori
    (`cache_ref` d'un export `mygcflow-logs`)."""
    parcours = parcours_store.get(session, parcours_id)
    start, end = parcours.date_start, parcours.date_end
    codes = {code for (code,) in session.query(Geocache.gc_code).filter(
        Geocache.found.is_(True),
        Geocache.date_find >= datetime.combine(start, time.min),
        Geocache.date_find < datetime.combine(end + timedelta(days=1), time.min),
    )}
    if parcours.include_dnf:
        codes.update(code for _, code, _ in _my_logs(session, start, end)[1])
    # Caches visitées sur le GPS : la fiche lue leur donne nom, type et
    # position quand le My Finds ne les connaît pas encore.
    for row, day in _gps_visits(session, start, end, parcours.utc_offset_minutes):
        if start <= day <= end and gps_visits.is_gc_code(row.gc_code) and (
                row.category == gps_visits.CATEGORY_FIND or parcours.include_dnf):
            codes.add(row.gc_code)
    codes = sorted(code for code in codes if code)
    refs = _cache_refs(session, codes)
    unread = [code for code in codes
              if code not in refs or refs[code].source_format != SOURCE_LOGS]
    return {'codes': codes, 'unread': unread}


def finds_extent(session) -> dict:
    """Première et dernière date de trouvaille : bornes du formulaire de
    création (la dernière sert de date proposée). Les trouvailles lues sur
    un GPS comptent (jour local de cet ordinateur) : au retour de vacances,
    elles précèdent le My Finds réimporté."""
    first, last = session.query(func.min(Geocache.date_find), func.max(Geocache.date_find)).filter(
        Geocache.found.is_(True)).one()
    first, last = _as_date(first), _as_date(last)
    gps_first, gps_last = session.query(func.min(GpsVisit.visited_at), func.max(GpsVisit.visited_at)).filter(
        GpsVisit.category == gps_visits.CATEGORY_FIND).one()
    if gps_first is not None:
        gps_first, gps_last = local_day(gps_first), local_day(gps_last)
        first = min(first, gps_first) if first else gps_first
        last = max(last, gps_last) if last else gps_last
    return {
        'first': first.isoformat() if first else None,
        'last': last.isoformat() if last else None,
    }
