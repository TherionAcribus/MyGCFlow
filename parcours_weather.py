"""Météo passée des parcours (docs/parcours.md, « Météo »).

Source : Open-Meteo, sans clé, appelé PAR LE SERVEUR et seulement pour un
parcours dont la météo est activée. Deux points d'entrée au même format
exactement, choisis selon la date : les prévisions historiques
(`historical-forecast-api`) à partir de 2017, l'archive heure par heure
(`/v1/archive`) avant. Accès gratuit réservé à un usage non commercial,
10 000 appels par jour ; données CC BY 4.0, source à citer à l'écran et dans
la vidéo.

Ce qui sort du poste : des positions arrondies au dixième de degré (~10 km,
l'ordre de grandeur de la maille du service) et des dates. Ni codes, ni noms,
ni heures de passage.

Chaque couple (case de 0,1°, date) est gardé dans `weather_cache` : la vidéo
se refait hors ligne, et deux parcours au même endroit partagent la ligne.
Une journée trop récente (PROVISIONAL_DAYS) contient encore de la prévision :
elle est redemandée au bout de quelques heures.

Pièges du service, vérifiés le 2026-12-30 :
- `timezone=auto` découpe la journée avec le décalage d'AUJOURD'HUI : en
  hiver, le 14 août commence à 01:00 heure d'été. Les heures sont donc
  demandées en temps Unix et converties par la page avec le nom du fuseau ;
- une seule date hors des bornes (futur, avant 1940) fait refuser toute la
  requête : ces dates sont écartées avant l'appel ;
- l'archive ne connaît ni orage (codes 95+), ni brouillard (45/48), ni
  averses (80-82) — vérifié par sondes sur des centaines d'heures en saison.
  Les prévisions historiques, qui les connaissent, ne couvrent qu'à partir
  du 1er janvier 2017 (HFA_FIRST_DAY), d'où la répartition par date ; hors
  couverture elles répondent 200 avec des séries de null, PAS une erreur :
  ces trous sont redemandés à l'archive, qui garde la main sur les relevés
  d'avant 2017 ;
- le code météo de la journée est son pire moment, pas son résumé : il
  n'est pas demandé, le résumé se calcule sur les heures du parcours.

Températures : le service les ramène à l'altitude du point demandé (le centre
de la case, `elevation`). L'altitude réelle de chaque étape (elevation.py)
est jointe à la réponse : la page corrige l'écart, sensible en montagne.
"""

from __future__ import annotations

import json
import logging
import math
import os
import threading
from datetime import date, datetime, timedelta, timezone

import requests

import elevation
from models import WeatherCache
from options import REPO_URL
from version import __version__

logger = logging.getLogger(__name__)

ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive'
HFA_URL = 'https://historical-forecast-api.open-meteo.com/v1/forecast'
# Couverture des prévisions historiques : avant, elles répondent 200 avec
# des séries de null. L'archive, seule source de ces dates, ne connaît ni
# orage ni brouillard ni averses : pas de repli inverse.
HFA_FIRST_DAY = date(2017, 1, 1)
HOURLY = ('temperature_2m', 'weather_code', 'precipitation', 'snowfall',
          'cloud_cover', 'wind_speed_10m', 'wind_direction_10m', 'is_day')
FIRST_DAY = date(1940, 1, 1)
MAX_POINTS = 500
# Couples (case, date) par appel : 60 ont pris 14 s, 25 restent loin du délai.
FETCH_BATCH = 25
REQUEST_TIMEOUT_S = 40
PROVISIONAL_DAYS = 2
PROVISIONAL_TTL = timedelta(hours=3)
USER_AGENT = f"MyGCFlow/{__version__} (parcours ; +{REPO_URL})"

_session = requests.Session()
# Un appel à la fois : deux onglets ne doublent pas les demandes.
_fetch_lock = threading.Lock()


class WeatherError(Exception):
    """Requête invalide (`invalid`) ou service en échec (`unavailable`,
    `quota`, `refused`)."""

    def __init__(self, code: str, detail: str = ''):
        super().__init__(detail or code)
        self.code = code


def _url() -> str:
    # Tests : aucune requête ne doit sortir du poste.
    return os.environ.get('MYGCFLOW_WEATHER_URL') or ARCHIVE_URL


def _hfa_url() -> str:
    # Tests : aucune requête ne doit sortir du poste.
    return os.environ.get('MYGCFLOW_WEATHER_HFA_URL') or HFA_URL


def cell_key(lat: float, lon: float) -> str:
    # `+ 0.0` : pas de « -0.0 » à côté de « 0.0 ».
    return f'{round(lat, 1) + 0.0:.1f},{round(lon, 1) + 0.0:.1f}'


# --- Relevés joints à un export de parcours ---------------------------------
#
# Le client échantillonne les étapes et les longs trajets ; le serveur ne
# reconstruit pas cette chronologie à l'export. Il filtre donc large : dates
# du parcours ET cases dans la boîte englobante des positions connues,
# élargie de EXPORT_BBOX_MARGIN_DEG. Sans aucune position connue, la date
# seule filtre (repli sur-inclusif, documenté dans docs/parcours.md) : les
# relevés sont publics et une case de trop ne coûte que quelques centaines
# d'octets, alors qu'une case manquante serait retéléchargée par le
# destinataire. Pas de plafond de lignes : la plage d'un parcours est bornée
# (92 jours) et le volume utile reste celui du cache local.
EXPORT_BBOX_MARGIN_DEG = 0.2
# Colonnes horaires gardées par `_payload` ; la validation d'import exige
# leurs longueurs alignées sur `time` pour ne pas empoisonner le cache avec
# un relevé inutilisable qui ne serait jamais redemandé (`final` vrai).
_PAYLOAD_HOURLY_KEYS = ('temp', 'code', 'precip', 'snow', 'cloud', 'wind', 'windDir', 'isDay')


def _number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def parse_cell_key(value) -> tuple[float, float] | None:
    """Clé « lat,lon » d'une case de cache → coordonnées, None si elle n'a
    pas la forme écrite par `cell_key` (une décimale exactement)."""
    if not isinstance(value, str):
        return None
    parts = value.split(',')
    if len(parts) != 2:
        return None
    try:
        lat, lon = float(parts[0]), float(parts[1])
    except ValueError:
        return None
    if not (math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180):
        return None
    if cell_key(lat, lon) != value or '.' not in parts[0] or '.' not in parts[1]:
        return None
    return lat, lon


def valid_stored_payload(payload) -> bool:
    """Relevé au format de `weather_cache` suffisamment sain pour être
    importé : les instants sont croissants, les séries horaires existent et
    suivent `time`, le fuseau est nommé, et les scalaires attendus sont
    numériques ou absents. Les valeurs horaires peuvent être nulles (trous
    du service), pas les instants."""
    if not isinstance(payload, dict):
        return False
    times = payload.get('time')
    if not isinstance(times, list) or not times or len(times) > 48 \
            or any(not _number(item) for item in times) \
            or any(times[i] >= times[i + 1] for i in range(len(times) - 1)):
        return False
    for key in _PAYLOAD_HOURLY_KEYS:
        values = payload.get(key)
        if not isinstance(values, list) or len(values) != len(times) \
                or any(item is not None and not _number(item) for item in values):
            return False
    if not isinstance(payload.get('timezone'), str) or not payload.get('timezone'):
        return False
    if not _number(payload.get('offset')):
        return False
    for key in ('elevation', 'sunrise', 'sunset'):
        value = payload.get(key)
        if value is not None and not _number(value):
            return False
    return True


def _positions_bbox(positions) -> tuple[float, float, float, float] | None:
    """Boîte englobante (min/max lat, min/max lon) de positions (lat, lon),
    élargie de la marge d'export — None sans position exploitable."""
    min_lat = min_lon = math.inf
    max_lat = max_lon = -math.inf
    for lat, lon in positions or ():
        if not (_number(lat) and _number(lon)) or not (-90 <= lat <= 90 and -180 <= lon <= 180):
            continue
        min_lat, max_lat = min(min_lat, lat), max(max_lat, lat)
        min_lon, max_lon = min(min_lon, lon), max(max_lon, lon)
    if math.isinf(min_lat):
        return None
    margin = EXPORT_BBOX_MARGIN_DEG
    return (max(-90.0, min_lat - margin), min(90.0, max_lat + margin),
            max(-180.0, min_lon - margin), min(180.0, max_lon + margin))


def export_rows(session, start: date, end: date, positions) -> list[dict]:
    """Relevés du cache à joindre à l'export d'un parcours, au format JSON
    `{cell, day, payload, final}`. Les lignes sont celles des dates de la
    plage ; si la boîte des positions connues est disponible, leur case doit
    y tenir, sinon toutes les cases de la plage partent (repli documenté).
    Une ligne dont le JSON gardé est illisible est simplement ignorée : elle
    ne doit pas empêcher la sauvegarde du parcours."""
    bbox = _positions_bbox(positions)
    rows = session.query(WeatherCache).filter(
        WeatherCache.day >= start, WeatherCache.day <= end,
    ).order_by(WeatherCache.day, WeatherCache.cell_key).all()
    exported = []
    for row in rows:
        coords = parse_cell_key(row.cell_key)
        if coords is None:
            continue
        lat, lon = coords
        if bbox is not None:
            min_lat, max_lat, min_lon, max_lon = bbox
            if not (min_lat <= lat <= max_lat and min_lon <= lon <= max_lon):
                continue
        try:
            payload = json.loads(row.payload)
        except (TypeError, ValueError):
            continue
        if not valid_stored_payload(payload):
            continue
        exported.append({'cell': row.cell_key, 'day': row.day.isoformat(),
                         'payload': payload, 'final': bool(row.final)})
    return exported


def import_rows(session, raw) -> int:
    """Relevés d'un export → nombre de lignes ajoutées au cache local.

    Best-effort par conception : une entrée malformée est ignorée sans
    invalider le document du parcours. Une ligne déjà présente n'est JAMAIS
    écrasée (la copie locale est au moins aussi fraîche). `fetched_at` reste
    vide : une ligne finale sert quand même, une ligne provisoire est
    naturellement redemandée au service au prochain besoin."""
    if not isinstance(raw, list):
        return 0
    entries = []
    seen = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        cell = item.get('cell')
        if parse_cell_key(cell) is None:
            continue
        try:
            day = date.fromisoformat(item.get('day'))
        except (TypeError, ValueError):
            continue
        payload = item.get('payload')
        final = item.get('final')
        if not valid_stored_payload(payload) or not isinstance(final, bool):
            continue
        key = (cell, day)
        if key in seen:
            continue
        seen.add(key)
        entries.append((cell, day, payload, final))
    if not entries:
        return 0

    keys = sorted({cell for cell, _day, _payload, _final in entries})
    days = [day for _cell, day, _payload, _final in entries]
    wanted = {(cell, day) for cell, day, _payload, _final in entries}
    existing = set()
    for start_at in range(0, len(keys), 400):
        for cell, day in session.query(WeatherCache.cell_key, WeatherCache.day).filter(
                WeatherCache.cell_key.in_(keys[start_at:start_at + 400]),
                WeatherCache.day >= min(days), WeatherCache.day <= max(days)):
            if (cell, day) in wanted:
                existing.add((cell, day))
    added = 0
    for cell, day, payload, final in entries:
        if (cell, day) in existing:
            continue
        session.add(WeatherCache(cell_key=cell, day=day,
                                 payload=json.dumps(payload, separators=(',', ':')),
                                 final=final, fetched_at=None))
        existing.add((cell, day))
        added += 1
    return added


def _parse_points(raw) -> list[tuple[float, float, date]]:
    if not isinstance(raw, list) or not raw or len(raw) > MAX_POINTS:
        raise WeatherError('invalid')
    points = []
    for item in raw:
        try:
            lat, lon = float(item['lat']), float(item['lon'])
            day = date.fromisoformat(item['date'])
        except (KeyError, TypeError, ValueError):
            raise WeatherError('invalid') from None
        if not (math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180):
            raise WeatherError('invalid')
        points.append((lat, lon, day))
    return points


def _payload(body: dict) -> dict | None:
    """Une réponse du service → ce qui est gardé ; None si elle est
    inexploitable."""
    try:
        hourly, daily = body['hourly'], body['daily']
        times = hourly['time']
        columns = {name: hourly[name] for name in HOURLY}
        if not times or any(len(values) != len(times) for values in columns.values()):
            return None
        return {
            'timezone': str(body.get('timezone') or ''),
            'offset': int(body.get('utc_offset_seconds') or 0),
            'elevation': body.get('elevation'),
            'time': times,
            'temp': columns['temperature_2m'],
            'code': columns['weather_code'],
            'precip': columns['precipitation'],
            'snow': columns['snowfall'],
            'cloud': columns['cloud_cover'],
            'wind': columns['wind_speed_10m'],
            'windDir': columns['wind_direction_10m'],
            'isDay': columns['is_day'],
            'sunrise': (daily.get('sunrise') or [None])[0],
            'sunset': (daily.get('sunset') or [None])[0],
        }
    except (KeyError, TypeError, ValueError, IndexError, AttributeError):
        return None


def _request(url: str, cells: list[tuple[str, date]]) -> list[dict | None]:
    """Un appel à un point d'entrée du service pour des couples (case,
    date), dans l'ordre."""
    days = ','.join(day.isoformat() for _key, day in cells)
    params = {
        'latitude': ','.join(key.split(',')[0] for key, _day in cells),
        'longitude': ','.join(key.split(',')[1] for key, _day in cells),
        'start_date': days,
        'end_date': days,
        'hourly': ','.join(HOURLY),
        'daily': 'sunrise,sunset',
        'timezone': 'auto',
        'timeformat': 'unixtime',
    }
    try:
        response = _session.get(url, params=params, timeout=REQUEST_TIMEOUT_S,
                                headers={'User-Agent': USER_AGENT})
        if response.status_code == 429:
            raise WeatherError('quota')
        # Un 4xx refuse la requête elle-même : la retenter telle quelle ne
        # sert à rien. Un 5xx (ou une coupure réseau, ci-dessous) peut être
        # passager. Le détail garde le statut pour le journal serveur.
        if 400 <= response.status_code < 500:
            raise WeatherError('refused', f'HTTP {response.status_code}')
        if response.status_code != 200:
            raise WeatherError('unavailable', f'HTTP {response.status_code}')
        body = response.json()
    except (requests.RequestException, ValueError) as exc:
        raise WeatherError('unavailable', str(exc)) from exc
    # Un seul lieu : un objet ; plusieurs : une liste.
    items = body if isinstance(body, list) else [body]
    if len(items) != len(cells):
        raise WeatherError('unavailable', 'nombre de réponses inattendu')
    return [_payload(item) for item in items]


def _covered(payload) -> bool:
    """Relevé qui sait dire le temps d'au moins une heure : hors couverture,
    le service répond 200 avec des séries de null — un trou, pas une panne."""
    return payload is not None and any(code is not None for code in payload['code'])


def _fetch(cells: list[tuple[str, date]]) -> tuple[list[dict | None], WeatherError | None]:
    """Relevés de couples (case, date) → (payloads alignés sur `cells`, None
    = inexploitable ; erreur de la partie non servie ou None). Les dates
    d'après 2017 partent aux prévisions historiques (orage, brouillard et
    averses connus), les autres à l'archive ; un trou de couverture des
    premières est redemandé à la seconde. Lève l'erreur quand rien n'a pu
    être servi du tout."""
    groups = (
        (True, _hfa_url(), [(index, cell) for index, cell in enumerate(cells) if cell[1] >= HFA_FIRST_DAY]),
        (False, _url(), [(index, cell) for index, cell in enumerate(cells) if cell[1] < HFA_FIRST_DAY]),
    )
    payloads = [None] * len(cells)
    error = None
    holes = []
    for is_hfa, url, group in groups:
        if not group:
            continue
        try:
            results = _request(url, [cell for _index, cell in group])
        except WeatherError as exc:
            # Les deux points d'entrée sont indépendants : l'autre est
            # interrogé quand même, l'erreur (la première) est mémorisée.
            # Pas de repli sur une panne : elle peut être transitoire ou
            # réseau, et l'erreur doit remonter plutôt qu'être masquée.
            error = error or exc
            continue
        for (index, cell), payload in zip(group, results):
            payloads[index] = payload
            if is_hfa and not _covered(payload):
                holes.append((index, cell))
    if holes:
        # Hors couverture (avant 2017, maille absente) : l'archive garde la
        # main. Son relevé ne prime que s'il sait dire le temps, sinon celui
        # des prévisions historiques (fût-ce un trou) est gardé.
        try:
            results = _request(_url(), [cell for _index, cell in holes])
            for (index, _cell), fallback in zip(holes, results):
                if _covered(fallback):
                    payloads[index] = fallback
        except WeatherError as exc:
            error = error or exc
    if error is not None and all(payload is None for payload in payloads):
        raise error
    return payloads, error


def _usable(row: WeatherCache, now: datetime) -> bool:
    return bool(row.final) or (row.fetched_at is not None and now - row.fetched_at < PROVISIONAL_TTL)


def _rows(session, cells) -> dict:
    keys = {key for key, _day in cells}
    days = {day for _key, day in cells}
    found = {}
    keys = sorted(keys)
    for start in range(0, len(keys), 400):
        for row in session.query(WeatherCache).filter(
                WeatherCache.cell_key.in_(keys[start:start + 400]),
                WeatherCache.day >= min(days), WeatherCache.day <= max(days)):
            if (row.cell_key, row.day) in cells:
                found[(row.cell_key, row.day)] = row
    return found


def _store(session, cell, payload: dict, known: dict, now: datetime) -> None:
    key, day = cell
    row = known.get(cell)
    if row is None:
        row = WeatherCache(cell_key=key, day=day)
        session.add(row)
        known[cell] = row
    row.payload = json.dumps(payload, separators=(',', ':'))
    row.fetched_at = now
    row.final = (now.date() - day).days >= PROVISIONAL_DAYS \
        and None not in payload['temp'] and None not in payload['code']


def _altitudes(points) -> list:
    """Altitude de chaque point, None quand le relief est injoignable : la
    température reste alors celle de la case."""
    try:
        return elevation.elevations([[lon, lat] for lat, lon, _day in points])['elevations']
    except Exception as exc:  # noqa: BLE001 — un confort, jamais un échec
        logger.warning("Météo du parcours : altitudes indisponibles (%s)", exc)
        return [None] * len(points)


def weather(session, raw_points, now: datetime | None = None) -> dict:
    """Météo de points [{lat, lon, date}] → {keys: [« case|date » | None],
    cells: {clé → relevé}, altitudes: [m | None], error}. `keys` null : date
    sans météo possible, ou service en échec (`error` : `unavailable`,
    `quota` ou `refused`) — ce qui est déjà gardé est rendu dans tous les
    cas. Lève
    WeatherError('invalid') sur une requête invalide."""
    points = _parse_points(raw_points)
    now = now or datetime.now()
    last = datetime.now(timezone.utc).date()
    wanted = [(cell_key(lat, lon), day) if FIRST_DAY <= day <= last else None
              for lat, lon, day in points]
    cells = list(dict.fromkeys(cell for cell in wanted if cell))
    error = None
    known = {}
    if cells:
        with _fetch_lock:
            known = _rows(session, set(cells))
            missing = [cell for cell in cells if cell not in known or not _usable(known[cell], now)]
            for start in range(0, len(missing), FETCH_BATCH):
                batch = missing[start:start + FETCH_BATCH]
                try:
                    payloads, err = _fetch(batch)
                except WeatherError as exc:
                    logger.warning("Météo du parcours : service en échec (%s)", exc)
                    error = exc.code
                    break
                for cell, payload in zip(batch, payloads):
                    if payload is not None:
                        _store(session, cell, payload, known, now)
                session.commit()
                # Un échec partiel (un point d'entrée sur les deux) suspend
                # la suite des lots pareillement : ce qui est servi l'est,
                # le reste sera redemandé.
                if err is not None:
                    logger.warning("Météo du parcours : service en échec (%s)", err)
                    error = err.code
                    break
    served = {cell: json.loads(row.payload) for cell, row in known.items()}
    # Une ligne provisoire que le service n'a pas pu rafraîchir vaut mieux
    # que rien : elle ne compte pas comme un échec pour la page.
    if error and all(cell in served for cell in cells):
        error = None
    return {
        'keys': [f'{cell[0]}|{cell[1].isoformat()}' if cell in served else None for cell in wanted],
        'cells': {f'{key}|{day.isoformat()}': payload for (key, day), payload in served.items()},
        'altitudes': _altitudes(points),
        'error': error,
    }


def cache_stats(session) -> dict:
    """Contenu du cache, tous parcours confondus : total de journées
    (couples case/date), part définitive/provisoire, et volume approché des
    données gardées. `bytes` additionne les longueurs en octets du JSON
    sérialisé de chaque `payload` — pas l'overhead SQLite, les index ni les
    colonnes de suivi."""
    count = final = payload_bytes = 0
    for is_final, payload in session.query(WeatherCache.final, WeatherCache.payload):
        count += 1
        final += bool(is_final)
        payload_bytes += len((payload or '').encode('utf-8'))
    return {'count': count, 'final': final, 'provisional': count - final, 'bytes': payload_bytes}


def clear_cache(session) -> int:
    """Vide le cache et renvoie le nombre de journées oubliées. Les relevés
    définitifs ne périment pas d'eux-mêmes : le vidage est un choix de
    l'utilisateur (place disque), et chaque relevé sera redemandé au service
    au prochain besoin."""
    removed = session.query(WeatherCache).delete()
    session.commit()
    return removed


# --- Réglages du parcours (colonne `parcours.weather`) ------------------------------

# Coin de l'image où se pose la pastille ; `none` : pas de pastille.
BADGES = ('top_left', 'top_right', 'bottom_left', 'bottom_right', 'none')
# Pluie, neige, brume… peintes sur la carte pendant la lecture.
AMBIENCES = ('none', 'light', 'normal', 'strong')
SKIES = ('clear', 'partly', 'overcast', 'fog', 'drizzle', 'rain', 'heavy_rain', 'snow', 'thunder')
SLOTS = ('morning', 'afternoon', 'evening')
TEMP_RANGE = (-60, 60)
MAX_FIXES = 400
MAX_STOP_FIXES = 200
# Clés des corrections d'étape (clés d'étapes de la chronologie) : chaînes
# non vides, raisonnablement bornées.
STOP_KEY_MAX_LEN = 64


def _clean_correction(raw) -> dict:
    """Une correction {sky?, temp?} validée : ciel connu, température entière
    dans TEMP_RANGE. Vide si rien n'y est valide."""
    if not isinstance(raw, dict):
        return {}
    fix = {}
    if raw.get('sky') in SKIES:
        fix['sky'] = raw['sky']
    temp = raw.get('temp')
    if isinstance(temp, (int, float)) and not isinstance(temp, bool) \
            and TEMP_RANGE[0] <= temp <= TEMP_RANGE[1]:
        fix['temp'] = round(temp)
    return fix


def clean_settings(value) -> dict:
    """Réglages valides : {enabled, badge, ambience, light, umbrella, fixes:
    {date → {moment → {sky?, temp?}}}, stop_fixes: {clé d'étape → {sky?,
    temp?}}}. Une valeur invalide est écartée ; une correction vide aussi."""
    value = value if isinstance(value, dict) else {}
    fixes = {}
    raw_fixes = value.get('fixes')
    for day, slots in (raw_fixes.items() if isinstance(raw_fixes, dict) else ()):
        try:
            iso = date.fromisoformat(day).isoformat()
        except (TypeError, ValueError):
            continue
        clean = {}
        for slot in SLOTS:
            fix = _clean_correction(slots.get(slot) if isinstance(slots, dict) else None)
            if fix:
                clean[slot] = fix
        if clean and len(fixes) < MAX_FIXES:
            fixes[iso] = clean
    stop_fixes = {}
    raw_stop_fixes = value.get('stop_fixes')
    for key, raw in (raw_stop_fixes.items() if isinstance(raw_stop_fixes, dict) else ()):
        if not isinstance(key, str) or not key or len(key) > STOP_KEY_MAX_LEN:
            continue
        fix = _clean_correction(raw)
        if fix and len(stop_fixes) < MAX_STOP_FIXES:
            stop_fixes[key] = fix
    return {
        'enabled': value.get('enabled') is True,
        'badge': value.get('badge') if value.get('badge') in BADGES else BADGES[0],
        'ambience': value.get('ambience') if value.get('ambience') in AMBIENCES else 'normal',
        # Lumière de l'heure : soleil bas, crépuscule, nuit.
        'light': value.get('light') is not False,
        # Parapluie du géocacheur quand il pleut.
        'umbrella': value.get('umbrella') is not False,
        'fixes': fixes,
        'stop_fixes': stop_fixes,
    }


def settings_out(raw) -> dict:
    try:
        return clean_settings(json.loads(raw)) if raw else clean_settings(None)
    except ValueError:
        return clean_settings(None)


def settings_in(value) -> str | None:
    clean = clean_settings(value)
    return None if clean == clean_settings(None) else json.dumps(clean)
