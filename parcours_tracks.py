"""Traces GPS des parcours (MyGCFlow_Plan_Parcours.md, § 9 ; lot 5).

Un fichier GPX (téléphone, montre, Strava…) donne des points horodatés en
UTC. À l'import :

- seuls les points de trace (`trk/trkseg/trkpt`) avec une heure sont gardés,
  segment par segment, dans l'ordre du fichier ;
- chaque segment est **simplifié** (Douglas-Peucker en distance synchronisée,
  SIMPLIFY_TOLERANCE_M) en gardant l'heure des points conservés : une journée
  enregistrée à la seconde passe de dizaines de milliers de points à quelques
  milliers, sans perdre les pauses ;
- la trace est stockée en JSON ([[lon, lat, t], ...] par segment, t en
  secondes UTC).

Rattachement des étapes, heure locale et géométrie : côté client
(static/js/parcours_tracks.mjs), comme la reconstruction.
"""

from __future__ import annotations

import hashlib
import json
import math
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

import parcours_store
from parcours_store import ParcoursError
from models import ParcoursTrack

MAX_TRACK_BYTES = 30 * 1024 * 1024
MAX_TRACKS = 50
SIMPLIFY_TOLERANCE_M = 10.0
# Après simplification, au-delà, on éclaircit uniformément (journée démesurée).
MAX_POINTS = 50_000
NAME_MAX_LENGTH = 255

_EARTH_M = 6_371_008.8


class InvalidTrack(ValueError):
    """Fichier refusé. `reason` : 'too_large', 'not_gpx', 'no_time',
    'waypoints'."""

    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def _local(tag: str) -> str:
    return tag.rsplit('}', 1)[-1]


def _parse_time(text) -> float | None:
    if not text:
        return None
    value = text.strip()
    if value.endswith('Z'):
        value = value[:-1] + '+00:00'
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        # Le format GPX impose l'UTC : une heure sans fuseau est lue en UTC.
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.timestamp()


def parse_gpx(data: bytes) -> tuple[str, list[list[list[float]]], int]:
    """(nom, segments [[[lon, lat, t], ...]], nombre de points horodatés lus).
    Lève InvalidTrack. Le nom est celui du <name> enfant direct de <trk>
    (le premier si plusieurs traces), à défaut celui de <metadata> : un
    export Garmin pose ses waypoints avant la trace, et le nom du premier
    waypoint ne doit pas devenir celui de la trace."""
    if len(data) > MAX_TRACK_BYTES:
        raise InvalidTrack('too_large')
    track_name = ''
    metadata_name = ''
    segments = []
    current = None
    total = 0
    saw_gpx = False
    saw_wpt = False
    # Pile des balises ouvertes (noms locaux) : au `end` d'un <name>, le
    # parent exact est l'avant-dernier empilé — un <name> niché dans un
    # <wpt>, un <trkpt>, un <rtept> ou des extensions ne compte pas.
    stack = []
    try:
        for event, element in ET.iterparse(_BytesReader(data), events=('start', 'end')):
            tag = _local(element.tag)
            if event == 'start':
                if tag == 'gpx':
                    saw_gpx = True
                elif tag == 'trkseg':
                    current = []
                elif tag == 'wpt':
                    saw_wpt = True
                stack.append(tag)
                continue
            if tag == 'name' and element.text:
                parent = stack[-2] if len(stack) >= 2 else ''
                if parent == 'trk' and not track_name:
                    track_name = element.text.strip()
                elif parent == 'metadata' and not metadata_name:
                    metadata_name = element.text.strip()
            elif tag == 'trkpt' and current is not None:
                t = None
                for child in element:
                    if _local(child.tag) == 'time':
                        t = _parse_time(child.text)
                try:
                    lat = float(element.get('lat'))
                    lon = float(element.get('lon'))
                except (TypeError, ValueError):
                    lat = lon = None
                if t is not None and lat is not None and -90 <= lat <= 90 and -180 <= lon <= 180:
                    current.append([lon, lat, t])
                    total += 1
                element.clear()
            elif tag == 'trkseg':
                if current:
                    current.sort(key=lambda p: p[2])
                    segments.append(current)
                current = None
            if stack:
                stack.pop()
    except ET.ParseError:
        raise InvalidTrack('not_gpx')
    if not saw_gpx:
        raise InvalidTrack('not_gpx')
    if total == 0:
        # Un fichier de géocaches (« My Finds »…) n'a que des waypoints :
        # le refus le dit, plutôt qu'un « aucun point horodaté » trompeur.
        raise InvalidTrack('waypoints' if saw_wpt else 'no_time')
    return track_name or metadata_name, segments, total


class _BytesReader:
    """Lecteur minimal pour iterparse sur des octets en mémoire."""

    def __init__(self, data: bytes):
        self._data = memoryview(data)
        self._pos = 0

    def read(self, size=-1):
        if size is None or size < 0:
            size = len(self._data) - self._pos
        chunk = self._data[self._pos:self._pos + size]
        self._pos += len(chunk)
        return bytes(chunk)


def _xy(points):
    """Projection locale en mètres (équirectangulaire, autour du 1er point)."""
    lat0 = math.radians(points[0][1])
    k = math.cos(lat0)
    return [((p[0] - points[0][0]) * math.pi / 180 * _EARTH_M * k,
             (p[1] - points[0][1]) * math.pi / 180 * _EARTH_M) for p in points]


def simplify(points, tolerance_m=SIMPLIFY_TOLERANCE_M):
    """Douglas-Peucker itératif, en distance SYNCHRONISÉE : un point est
    comparé à la position qu'aurait le marcheur À SON HEURE sur le tronçon
    gardé (vitesse constante), pas au tronçon seul. Un Douglas-Peucker
    purement spatial efface une pause sur place — ses points sont alignés —
    et l'heure interpolée ensuite serait fausse de toute la durée de la
    pause. Garde premier et dernier point."""
    n = len(points)
    if n <= 2:
        return list(points)
    xy = _xy(points)
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    tol2 = tolerance_m * tolerance_m
    while stack:
        a, b = stack.pop()
        ax, ay = xy[a]
        bx, by = xy[b]
        ta, tb = points[a][2], points[b][2]
        span = tb - ta
        worst, worst_d2 = -1, tol2
        for i in range(a + 1, b):
            px, py = xy[i]
            f = (points[i][2] - ta) / span if span > 0 else 0.0
            d2 = (px - ax - f * (bx - ax)) ** 2 + (py - ay - f * (by - ay)) ** 2
            if d2 > worst_d2:
                worst, worst_d2 = i, d2
        if worst >= 0:
            keep[worst] = True
            stack.append((a, worst))
            stack.append((worst, b))
    return [p for p, k in zip(points, keep) if k]


def _round(points):
    return [[round(p[0], 6), round(p[1], 6), int(round(p[2]))] for p in points]


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def _to_dt(ts: float) -> datetime:
    return datetime.fromtimestamp(ts, tz=timezone.utc).replace(tzinfo=None)


def full_span(row: ParcoursTrack) -> tuple[float, float] | None:
    """(début, fin) UTC en secondes de la trace TELLE QU'IMPORTÉE : celle
    gardée à la première coupe, sinon la trace elle-même. Les traces du GPS
    (gps_tracks._status) se reconnaissent à ce début et cette fin — une
    trace raccourcie ne doit pas repasser pour « nouvelle »."""
    if row.original_segments:
        times = [p[2] for segment in json.loads(row.original_segments) for p in segment]
        return (min(times), max(times)) if times else None
    if row.start_utc is None or row.end_utc is None:
        return None
    return (row.start_utc.replace(tzinfo=timezone.utc).timestamp(),
            row.end_utc.replace(tzinfo=timezone.utc).timestamp())


def track_to_dict(row: ParcoursTrack, with_points=True) -> dict:
    out = {
        'id': row.id,
        'name': row.name or '',
        'pointCount': row.point_count,
        'sourcePointCount': row.source_point_count,
        'start': row.start_utc.replace(tzinfo=timezone.utc).isoformat() if row.start_utc else None,
        'end': row.end_utc.replace(tzinfo=timezone.utc).isoformat() if row.end_utc else None,
        # Raccourcie (« Raccourcir ») : début et fin de la trace complète,
        # que « Rétablir » rendra.
        'trimmed': bool(row.original_segments),
    }
    if row.original_segments:
        span = full_span(row)
        out['fullStart'] = _iso(span[0]) if span else None
        out['fullEnd'] = _iso(span[1]) if span else None
    if with_points:
        out['segments'] = json.loads(row.segments)
    return out


def list_tracks(session, parcours_id: int) -> list[dict]:
    rows = session.query(ParcoursTrack).filter_by(parcours_id=parcours_id) \
        .order_by(ParcoursTrack.start_utc, ParcoursTrack.id).all()
    return [track_to_dict(row) for row in rows]


def save_track(session, parcours_id: int, data: bytes, file_name: str = '',
               commit: bool = True) -> tuple[dict, bool]:
    """Range une trace GPX → (trace, créée). Une trace de contenu identique
    rend la ligne existante avec False."""
    name, segments, total = parse_gpx(data)
    return save_segments(session, parcours_id, name or file_name, segments, total, commit=commit)


def save_segments(session, parcours_id: int, name: str, segments, total: int,
                  replace_id: int | None = None, original=None,
                  commit: bool = True) -> tuple[dict, bool]:
    """Range des segments déjà lus ([[[lon, lat, t], ...], ...], t en
    secondes UTC) : simplification, dédoublonnage et plafond comme
    `save_track`. `replace_id` : trace du parcours remplacée dans la même
    écriture (trace en cours d'un GPS, relue plus longue). `original` :
    segments de la trace complète d'une raccourcie réimportée — gardés pour
    « Rétablir » comme à la première coupe. `commit=False` : l'appelant
    commit lui-même (import d'archive en une seule transaction)."""
    parcours = parcours_store.get(session, parcours_id)
    simplified = [simplify(segment) for segment in segments if segment]
    kept = sum(len(s) for s in simplified)
    if kept > MAX_POINTS:
        step = math.ceil(kept / MAX_POINTS)
        simplified = [s[::step] + ([s[-1]] if (len(s) - 1) % step else []) for s in simplified]
        kept = sum(len(s) for s in simplified)
    simplified = [_round(s) for s in simplified if s]
    if not simplified:
        raise InvalidTrack('no_time')
    # Trace complète d'une raccourcie : même simplification que sa courante.
    original_payload = None
    if original:
        full = [_round(simplify(segment)) for segment in original if segment]
        full = [s for s in full if s]
        if full:
            original_payload = json.dumps(full, separators=(',', ':'))
    times = [p[2] for s in simplified for p in s]
    to_dt = lambda t: datetime.fromtimestamp(t, tz=timezone.utc).replace(tzinfo=None)  # noqa: E731
    # Sérialisation exactement comme stockée : déterministe, deux envois du
    # même fichier donnent la même empreinte (le nom du fichier n'entre pas
    # en compte). Pas de contrôle « plafond » avant la lecture : un double
    # doit être reconnu même parcours plein.
    payload = json.dumps(simplified, separators=(',', ':'))
    digest = hashlib.sha256(payload.encode('utf-8')).hexdigest()
    # Envois parallèles : dédoublonnage et plafond se suivent sous le
    # verrou — l'existant ne bouge pas entre-temps, et deux traces arrivées
    # ensemble ne peuvent pas dépasser le plafond.
    with parcours_store.save_lock(parcours.id):
        for row in session.query(ParcoursTrack).filter_by(parcours_id=parcours.id).all():
            # Une trace raccourcie reste le double de son fichier d'origine.
            if any(hashlib.sha256(text.encode('utf-8')).hexdigest() == digest
                   for text in (row.segments, row.original_segments) if text):
                return track_to_dict(row, with_points=False), False
        if replace_id is not None:
            old = session.get(ParcoursTrack, replace_id)
            if old is not None and old.parcours_id == parcours.id:
                session.delete(old)
                session.flush()
        if session.query(ParcoursTrack).filter_by(parcours_id=parcours.id).count() >= MAX_TRACKS:
            raise ParcoursError('tracks-full')
        row = ParcoursTrack(
            parcours_id=parcours.id,
            name=(name or '')[:NAME_MAX_LENGTH],
            segments=payload,
            original_segments=original_payload,
            point_count=kept,
            source_point_count=total,
            start_utc=to_dt(min(times)),
            end_utc=to_dt(max(times)),
            created_at=datetime.now(),
        )
        session.add(row)
        parcours.updated_at = datetime.now()
        if commit:
            session.commit()
        else:
            session.flush()
        return track_to_dict(row, with_points=False), True


# --- Raccourcir une trace -------------------------------------------------
#
# Une coupe porte sur un intervalle de temps [start, end] (secondes UTC) :
# « garder » ne laisse que cet intervalle, « retirer » l'enlève — un segment
# coupé au milieu devient deux segments, sans ligne entre les deux (le temps
# passé ailleurs). Les bords sont interpolés à l'instant exact de la coupe :
# la trace simplifiée peut n'avoir qu'un point par minute dans une ligne
# droite. Coupes successives sur la trace courante ; la trace complète est
# gardée à la première (`original_segments`) et « Rétablir » la rend.
CUT_KEEP = 'keep'
CUT_REMOVE = 'remove'
# Trou d'enregistrement (GPS éteint la nuit, trace de plusieurs jours d'un
# seul tenant) : une borne qui tombe entre deux points séparés de plus de
# CUT_GAP_S ET de plus de CUT_GAP_M n'invente pas de point — la coupe se
# fait au bord du trou. En mouvement, la trace simplifiée garde des points
# rapprochés ; une pause (deux points confondus) reste interpolée et garde
# ses heures.
CUT_GAP_S = 30 * 60
CUT_GAP_M = 50.0


def _bridged(a, b) -> bool:
    if abs(b[2] - a[2]) <= CUT_GAP_S:
        return True
    lat = math.radians((a[1] + b[1]) / 2)
    dx = math.radians(b[0] - a[0]) * math.cos(lat) * _EARTH_M
    dy = math.radians(b[1] - a[1]) * _EARTH_M
    return math.hypot(dx, dy) <= CUT_GAP_M


def _interpolate(a, b, t):
    if b[2] == a[2]:
        return [a[0], a[1], int(round(t))]
    f = (t - a[2]) / (b[2] - a[2])
    return [round(a[0] + (b[0] - a[0]) * f, 6), round(a[1] + (b[1] - a[1]) * f, 6), int(round(t))]


def _clip(segment, low, high):
    """Morceaux du segment dans [low, high] (bornes interpolées, sauf dans
    un trou d'enregistrement : CUT_GAP_S, CUT_GAP_M). Un segment aux heures non
    croissantes (GPS capricieux) peut en donner
    plusieurs ; un morceau de moins de deux points distincts est écarté."""
    pieces = []
    current = []
    prev = None
    for point in segment:
        t = point[2]
        bridged = prev is not None and _bridged(prev, point)
        if low <= t <= high:
            if not current and bridged:
                current.append(_interpolate(prev, point, low if prev[2] < low else high))
            current.append(point)
        else:
            if current:
                if bridged:
                    current.append(_interpolate(prev, point, high if t > high else low))
                pieces.append(current)
                current = []
            elif bridged and min(prev[2], t) < low and max(prev[2], t) > high:
                # Les deux points encadrent tout l'intervalle.
                edges = (low, high) if prev[2] < t else (high, low)
                pieces.append([_interpolate(prev, point, edges[0]), _interpolate(prev, point, edges[1])])
        prev = point
    if current:
        pieces.append(current)
    out = []
    for piece in pieces:
        kept = [piece[0]]
        for point in piece[1:]:
            if point != kept[-1]:
                kept.append(point)
        if len(kept) >= 2:
            out.append(kept)
    return out


def cut_segments(segments, start: float, end: float, mode: str):
    """Segments après la coupe (fonction pure, testée seule)."""
    if mode == CUT_KEEP:
        return [piece for segment in segments for piece in _clip(segment, start, end)]
    inf = float('inf')
    return [piece for segment in segments
            for piece in _clip(segment, -inf, start) + _clip(segment, end, inf)]


def _get_row(session, parcours, track_id):
    row = session.get(ParcoursTrack, track_id)
    if row is None or row.parcours_id != parcours.id:
        raise ParcoursError('track-not-found')
    return row


def _store_segments(row, segments) -> None:
    times = [p[2] for s in segments for p in s]
    row.segments = json.dumps(segments, separators=(',', ':'))
    row.point_count = sum(len(s) for s in segments)
    row.start_utc = _to_dt(min(times))
    row.end_utc = _to_dt(max(times))


MAX_CUT_OPS = 8


def _cut_op(op) -> tuple[float, float, str]:
    if not isinstance(op, dict) or op.get('mode') not in (CUT_KEEP, CUT_REMOVE):
        raise ParcoursError('track-cut-invalid')
    try:
        start = float(op.get('start'))
        end = float(op.get('end'))
    except (TypeError, ValueError):
        raise ParcoursError('track-cut-invalid') from None
    if not (math.isfinite(start) and math.isfinite(end)) or end <= start:
        raise ParcoursError('track-cut-invalid')
    return start, end, op['mode']


def cut_track(session, parcours_id: int, track_id: int, ops) -> dict:
    """Coupe la trace : `ops`, suite de coupes {start, end (secondes UTC),
    mode: 'keep' | 'remove'} appliquées dans l'ordre, en une écriture (la
    page coupe une journée sans toucher aux autres : garder les dates du
    parcours, puis retirer le début et la fin de la journée). Refus : coupe
    invalide ('track-cut-invalid'), rien ne resterait ('track-cut-empty').
    Renvoie la trace, sans points."""
    parcours = parcours_store.get(session, parcours_id)
    if not isinstance(ops, list) or not 1 <= len(ops) <= MAX_CUT_OPS:
        raise ParcoursError('track-cut-invalid')
    ops = [_cut_op(op) for op in ops]
    with parcours_store.save_lock(parcours.id):
        row = _get_row(session, parcours, track_id)
        current = json.loads(row.segments)
        cut = current
        for start, end, mode in ops:
            cut = cut_segments(cut, start, end, mode)
        if not cut:
            raise ParcoursError('track-cut-empty')
        if cut != current:
            if not row.original_segments:
                row.original_segments = row.segments
            _store_segments(row, cut)
            parcours.updated_at = datetime.now()
        session.commit()
        return track_to_dict(row, with_points=False)


def restore_track(session, parcours_id: int, track_id: int) -> dict:
    """Rend la trace complète gardée à la première coupe (sans effet sur
    une trace jamais coupée)."""
    parcours = parcours_store.get(session, parcours_id)
    with parcours_store.save_lock(parcours.id):
        row = _get_row(session, parcours, track_id)
        if row.original_segments:
            _store_segments(row, json.loads(row.original_segments))
            row.original_segments = None
            parcours.updated_at = datetime.now()
        session.commit()
        return track_to_dict(row, with_points=False)


def delete_track(session, parcours_id: int, track_id: int) -> None:
    parcours = parcours_store.get(session, parcours_id)
    row = session.get(ParcoursTrack, track_id)
    if row is None or row.parcours_id != parcours.id:
        raise ParcoursError('track-not-found')
    session.delete(row)
    parcours.updated_at = datetime.now()
    session.commit()


def delete_all(session, parcours_id: int) -> None:
    """Traces d'un parcours (sans commit)."""
    session.query(ParcoursTrack).filter_by(parcours_id=parcours_id).delete()
