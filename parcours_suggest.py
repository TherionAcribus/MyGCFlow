"""Parcours suggérés à la création (MyGCFlow_Plan_Parcours.md, lot 7).

Deux familles, tirées des trouvailles :
- les **séjours** : jours consécutifs (un jour sans trouvaille ne coupe pas)
  dont le centre est à plus de AWAY_KM du « centre habituel » ;
- les **grosses journées** près de chez soi : BIG_DAY_FINDS trouvailles ou
  plus dans la journée.

Centre habituel : la case de HOME_CELL_DEG degrés qui compte le plus de
journées de trouvailles, au centre moyen de ces journées. Une journée est
placée à la médiane de ses trouvailles (une cache lointaine isolée ne la
déplace pas).

Le nom proposé est le lieu (région, sinon pays) le plus représenté ; la page
y ajoute les dates. Les séjours déjà enregistrés comme parcours ne sont plus
proposés — plage exacte ou non : la moitié au moins des journées de
trouvailles couverte par des parcours (peu importe lequel) suffit, sinon un
jour de plus ou de moins aux dates enregistrées faisait réapparaître la
suggestion.
"""

from __future__ import annotations

import math
from collections import Counter
from datetime import date, datetime
from pathlib import Path
from statistics import median

from models import Geocache

AWAY_KM = 100
HOME_CELL_DEG = 0.5
MAX_GAP_DAYS = 2        # deux dates à 2 jours d'écart : même séjour
MIN_TRIP_FINDS = 3
BIG_DAY_FINDS = 20
LIMIT = 6
COVERED_SHARE = 0.5   # part des journées de trouvailles déjà en parcours
PLACE_SHARE = 0.6       # part des trouvailles pour nommer par région
COUNTRY_SHARE = 0.8     # part pour un séjour « dans un seul pays »


def _haversine_km(a, b) -> float:
    lat1, lon1 = math.radians(a[0]), math.radians(a[1])
    lat2, lon2 = math.radians(b[0]), math.radians(b[1])
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 2 * 6371.0088 * math.asin(min(1.0, math.sqrt(h)))


# Le relevé des journées relit toutes les trouvailles : mémoire clée sur
# l'empreinte du fichier de données — tout commit le modifie (import GPX,
# vidage, écriture directe en tests : le chemin fait partie de la clé),
# quel que soit l'écrivain ou le fil d'exécution.
_days_memo: tuple | None = None    # (signature, days)


def _days_signature(session) -> tuple | None:
    """Empreinte bon marché : chemin du fichier SQLite, dernière écriture
    (fichier ou journal -wal) et taille. `None` sans fichier : pas de
    cache (base en mémoire)."""
    bind = session.get_bind()       # Engine ou Connection, jamais de .bind nul
    url = getattr(bind, 'url', None)
    if url is None or not url.database or url.database == ':memory:':
        return None
    path = Path(url.database)
    mtime_ns = 0
    for candidate in (path, path.with_name(path.name + '-wal')):
        try:
            mtime_ns = max(mtime_ns, candidate.stat().st_mtime_ns)
        except OSError:
            pass
    if not mtime_ns:
        return None
    try:
        size = path.stat().st_size
    except OSError:
        size = 0
    return (str(path), mtime_ns, size)


def find_days(session) -> list[dict]:
    """Une entrée par date de trouvaille : centre (médiane), nombre, pays et
    régions. Mémoïsé par empreinte de fichier : les jours retournés sont
    partagés entre appels, ne jamais les modifier."""
    global _days_memo
    signature = _days_signature(session)
    if _days_memo and signature and _days_memo[0] == signature:
        return _days_memo[1]
    days = _compute_days(session)
    if signature:
        _days_memo = (signature, days)
    return days


def _compute_days(session) -> list[dict]:
    rows = session.query(
        Geocache.date_find, Geocache.latitude, Geocache.longitude, Geocache.country, Geocache.state,
    ).filter(
        Geocache.found.is_(True), Geocache.date_find.isnot(None),
        Geocache.latitude.isnot(None), Geocache.longitude.isnot(None),
    ).all()
    by_day: dict[date, list] = {}
    for found, lat, lon, country, state in rows:
        day = found.date() if isinstance(found, datetime) else found
        by_day.setdefault(day, []).append((lat, lon, country or '', state or ''))
    days = []
    for day, items in sorted(by_day.items()):
        days.append({
            'date': day,
            'lat': median(i[0] for i in items),
            'lon': median(i[1] for i in items),
            'finds': len(items),
            'countries': Counter(i[2] for i in items if i[2]),
            'states': Counter((i[2], i[3]) for i in items if i[3]),
        })
    return days


def home_center(days: list[dict]):
    """Centre habituel (lat, lon), ou None sans journée."""
    if not days:
        return None
    cells: dict[tuple, list] = {}
    for day in days:
        cell = (math.floor(day['lat'] / HOME_CELL_DEG), math.floor(day['lon'] / HOME_CELL_DEG))
        cells.setdefault(cell, []).append(day)
    best = max(cells.values(), key=lambda items: (len(items), sum(d['finds'] for d in items)))
    return (sum(d['lat'] for d in best) / len(best), sum(d['lon'] for d in best) / len(best))


def place_name(days: list[dict]) -> str:
    """Lieu le plus représenté : la région si elle domine un seul pays, le
    pays, ou les deux pays principaux."""
    countries = Counter()
    states = Counter()
    for day in days:
        countries.update(day['countries'])
        states.update(day['states'])
    total = sum(countries.values())
    if total == 0:
        return ''
    (country, count), *others = countries.most_common()
    if count / total < COUNTRY_SHARE and others:
        return f'{country} / {others[0][0]}'
    in_country = {state: n for (c, state), n in states.items() if c == country}
    if in_country:
        state, n = max(in_country.items(), key=lambda item: item[1])
        if n / count >= PLACE_SHARE:
            return state
    return country


def _covered(dates, ranges) -> bool:
    """Vraie si la moitié au moins des journées de trouvailles est déjà dans
    un parcours enregistré, quel qu'il soit — la plage enregistrée n'a plus
    à être exactement celle de la suggestion."""
    if not ranges:
        return False
    covered = sum(1 for d in dates if any(start <= d <= end for start, end in ranges))
    return covered / len(dates) >= COVERED_SHARE


def _ranges(existing) -> set:
    """Plages enregistrées (chaînes ISO) en couples de dates ; une entrée
    illisible est ignorée."""
    ranges = set()
    for item in existing:
        try:
            start, end = item
            ranges.add((date.fromisoformat(start), date.fromisoformat(end)))
        except (TypeError, ValueError):
            continue
    return ranges


def suggest(days: list[dict], existing: set | None = None, *, max_days: int = 92,
            limit: int | None = LIMIT) -> list[dict]:
    """Séjours et grosses journées, les plus récents d'abord. `existing` :
    plages (début, fin) déjà enregistrées — une suggestion dont la moitié
    des journées de trouvailles y est couverte n'est plus proposée."""
    ranges = _ranges(existing or ())
    existing = existing or set()
    home = home_center(days)
    if home is None:
        return []
    away = [d for d in days if _haversine_km(home, (d['lat'], d['lon'])) > AWAY_KM]
    trips: list[list[dict]] = []
    for day in away:
        current = trips[-1] if trips else None
        if (current and (day['date'] - current[-1]['date']).days <= MAX_GAP_DAYS
                and (day['date'] - current[0]['date']).days < max_days):
            current.append(day)
        else:
            trips.append([day])
    out = []
    in_trip = set()
    for trip in trips:
        finds = sum(d['finds'] for d in trip)
        in_trip.update(d['date'] for d in trip)
        if finds < MIN_TRIP_FINDS:
            continue
        out.append((_suggestion('trip', trip, finds), [d['date'] for d in trip]))
    for day in days:
        if day['date'] not in in_trip and day['finds'] >= BIG_DAY_FINDS:
            out.append((_suggestion('day', [day], day['finds']), [day['date']]))
    out = [s for s, dates in out if not _covered(dates, ranges)]
    out.sort(key=lambda s: s['end'], reverse=True)
    return out[:limit]


def _suggestion(kind: str, days: list[dict], finds: int) -> dict:
    return {
        'kind': kind,
        'start': days[0]['date'].isoformat(),
        'end': days[-1]['date'].isoformat(),
        'days': (days[-1]['date'] - days[0]['date']).days + 1,
        'findDays': len(days),
        'finds': finds,
        'place': place_name(days),
    }


def suggestions(session, existing_rows, *, max_days: int = 92,
                limit: int | None = LIMIT, days: list | None = None) -> dict:
    """Suggestions tronquées à `limit` (None : toutes), avec leur total.
    `days` : relevé des journées déjà calculé — GET /api/parcours le partage
    entre le centre habituel et les suggestions plutôt que de le refaire."""
    existing = {(row['date_start'], row['date_end']) for row in existing_rows}
    if days is None:
        days = find_days(session)
    full = suggest(days, existing, max_days=max_days, limit=None)
    return {'suggestions': full[:limit], 'total': len(full)}

