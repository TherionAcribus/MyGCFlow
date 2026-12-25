"""Tracés prévus des parcours (docs/parcours.md, « Tracés prévus »).

Un GPX préparé (Visorando, IGN Rando…) donne la forme du sentier sans
heures : il ne peut ni caler les étapes ni dater un passage, comme une trace
GPS enregistrée (parcours_tracks.py), mais il dit par où passe le chemin.
L'envoi d'un GPX sans aucun point horodaté arrive ici (route des traces,
`upload_track`) : un seul bouton pour les deux sortes de fichiers.

À l'import :

- points de trace (`trk/trkseg/trkpt`, un segment par trkseg) et de route
  (`rte/rtept`, un segment par rte), horodatés ou non ; l'altitude
  (`<ele>`) est gardée quand elle est là ;
- chaque segment est **simplifié** (Douglas-Peucker spatial,
  SIMPLIFY_TOLERANCE_M, plus tout point qui s'écarte de plus de
  SIMPLIFY_ELE_M de la pente du tronçon gardé : la montée reste juste) ;
- stockage JSON [[lon, lat(, ele)], …] par segment, avec longueur et
  dénivelé positif du tracé entier.

Rattachement aux trajets du parcours (géographique : ordre des étapes le
long du tracé) : côté client, static/js/parcours_planned.mjs.
"""

from __future__ import annotations

import hashlib
import json
import math
import xml.etree.ElementTree as ET
from datetime import datetime

import parcours_store
from parcours_store import ParcoursError
from parcours_tracks import MAX_TRACK_BYTES, InvalidTrack, _BytesReader, _local
from models import ParcoursOverride, ParcoursPlanned

MAX_PLANNED = 50
SIMPLIFY_TOLERANCE_M = 5.0
SIMPLIFY_ELE_M = 5.0
# Seuil d'hystérésis du dénivelé : les petites oscillations d'altitude d'un
# modèle de terrain ne s'additionnent pas en montée fictive.
ASCENT_HYSTERESIS_M = 3.0
MAX_POINTS = 50_000
NAME_MAX_LENGTH = 255

_EARTH_M = 6_371_008.8


def parse_gpx(data: bytes) -> tuple[str, list[list[list[float]]], int]:
    """(nom, segments [[[lon, lat, ele|None], ...]], nombre de points lus).
    Lève InvalidTrack ('too_large', 'not_gpx', 'waypoints' : un fichier de
    géocaches, 'empty' : aucun point de trace ni de route). Nom : <name> de
    la première trace ou route, à défaut de <metadata>."""
    if len(data) > MAX_TRACK_BYTES:
        raise InvalidTrack('too_large')
    route_name = ''
    metadata_name = ''
    segments = []
    current = None
    total = 0
    saw_gpx = False
    saw_wpt = False
    stack = []
    try:
        for event, element in ET.iterparse(_BytesReader(data), events=('start', 'end')):
            tag = _local(element.tag)
            if event == 'start':
                if tag == 'gpx':
                    saw_gpx = True
                elif tag in ('trkseg', 'rte'):
                    current = []
                elif tag == 'wpt':
                    saw_wpt = True
                stack.append(tag)
                continue
            if tag == 'name' and element.text:
                parent = stack[-2] if len(stack) >= 2 else ''
                if parent in ('trk', 'rte') and not route_name:
                    route_name = element.text.strip()
                elif parent == 'metadata' and not metadata_name:
                    metadata_name = element.text.strip()
            elif tag in ('trkpt', 'rtept') and current is not None:
                ele = None
                for child in element:
                    if _local(child.tag) == 'ele' and child.text:
                        try:
                            ele = float(child.text)
                        except ValueError:
                            ele = None
                        if ele is not None and not math.isfinite(ele):
                            ele = None
                try:
                    lat = float(element.get('lat'))
                    lon = float(element.get('lon'))
                except (TypeError, ValueError):
                    lat = lon = None
                if lat is not None and -90 <= lat <= 90 and -180 <= lon <= 180:
                    current.append([lon, lat, ele])
                    total += 1
                element.clear()
            elif tag in ('trkseg', 'rte'):
                if current and len(current) >= 2:
                    segments.append(current)
                current = None
            if stack:
                stack.pop()
    except ET.ParseError:
        raise InvalidTrack('not_gpx')
    if not saw_gpx:
        raise InvalidTrack('not_gpx')
    if not segments:
        raise InvalidTrack('waypoints' if saw_wpt else 'empty')
    return route_name or metadata_name, segments, total


def _xy(points):
    lat0 = math.radians(points[0][1])
    k = math.cos(lat0)
    return [((p[0] - points[0][0]) * math.pi / 180 * _EARTH_M * k,
             (p[1] - points[0][1]) * math.pi / 180 * _EARTH_M) for p in points]


def simplify(points, tolerance_m=SIMPLIFY_TOLERANCE_M, ele_m=SIMPLIFY_ELE_M):
    """Douglas-Peucker itératif sur la position ; un point est aussi gardé
    quand son altitude s'écarte de plus de `ele_m` de la pente du tronçon
    (sommet, col) — le dénivelé d'une portion reste juste. Garde premier et
    dernier point."""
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
        dx, dy = bx - ax, by - ay
        len2 = dx * dx + dy * dy
        ea, eb = points[a][2], points[b][2]
        worst, worst_score = -1, 1.0
        for i in range(a + 1, b):
            px, py = xy[i]
            f = ((px - ax) * dx + (py - ay) * dy) / len2 if len2 > 0 else 0.0
            f = max(0.0, min(1.0, f))
            d2 = (ax + f * dx - px) ** 2 + (ay + f * dy - py) ** 2
            score = d2 / tol2
            ei = points[i][2]
            if ea is not None and eb is not None and ei is not None:
                score = max(score, (abs(ei - (ea + f * (eb - ea))) / ele_m) ** 2)
            if score > worst_score:
                worst, worst_score = i, score
        if worst >= 0:
            keep[worst] = True
            stack.append((a, worst))
            stack.append((worst, b))
    return [p for p, k in zip(points, keep) if k]


def _metrics(segments) -> tuple[float, float | None]:
    """(longueur en m, dénivelé positif en m ou None sans altitudes)."""
    length = 0.0
    ascent = 0.0
    has_ele = False
    for seg in segments:
        xy = _xy(seg)
        base = None
        for i, p in enumerate(seg):
            if i:
                length += math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1])
            ele = p[2] if len(p) > 2 else None
            if ele is None:
                continue
            has_ele = True
            if base is None or ele < base:
                base = ele
            elif ele - base >= ASCENT_HYSTERESIS_M:
                ascent += ele - base
                base = ele
    return length, (ascent if has_ele else None)


def _round(points):
    out = []
    for lon, lat, ele in points:
        p = [round(lon, 6), round(lat, 6)]
        if ele is not None:
            p.append(round(ele, 1))
        out.append(p)
    return out


def planned_to_dict(row: ParcoursPlanned, with_points=True) -> dict:
    out = {
        'id': row.id,
        'name': row.name or '',
        'pointCount': row.point_count,
        'sourcePointCount': row.source_point_count,
        'lengthM': row.length_m,
        'ascentM': row.ascent_m,
    }
    if with_points:
        out['segments'] = json.loads(row.segments)
    return out


def list_planned(session, parcours_id: int) -> list[dict]:
    rows = session.query(ParcoursPlanned).filter_by(parcours_id=parcours_id) \
        .order_by(ParcoursPlanned.id).all()
    return [planned_to_dict(row) for row in rows]


def save_planned(session, parcours_id: int, data: bytes, file_name: str = '',
                 commit: bool = True) -> tuple[dict, bool]:
    """Range un tracé prévu → (tracé, créé). Un tracé de contenu identique
    rend la ligne existante avec False (même règle que les traces).
    `commit=False` : l'appelant commit lui-même (import d'archive)."""
    parcours = parcours_store.get(session, parcours_id)
    name, segments, total = parse_gpx(data)
    simplified = [simplify(segment) for segment in segments]
    kept = sum(len(s) for s in simplified)
    if kept > MAX_POINTS:
        step = math.ceil(kept / MAX_POINTS)
        simplified = [s[::step] + ([s[-1]] if (len(s) - 1) % step else []) for s in simplified]
        kept = sum(len(s) for s in simplified)
    simplified = [_round(s) for s in simplified if len(s) >= 2]
    # Mesures sur le tracé complet (pas simplifié) : la longueur ne perd pas
    # les petites courbes.
    length, ascent = _metrics(segments)
    payload = json.dumps(simplified, separators=(',', ':'))
    digest = hashlib.sha256(payload.encode('utf-8')).hexdigest()
    with parcours_store.save_lock(parcours.id):
        for row in session.query(ParcoursPlanned).filter_by(parcours_id=parcours.id).all():
            if hashlib.sha256(row.segments.encode('utf-8')).hexdigest() == digest:
                return planned_to_dict(row, with_points=False), False
        if session.query(ParcoursPlanned).filter_by(parcours_id=parcours.id).count() >= MAX_PLANNED:
            raise ParcoursError('planned-full')
        row = ParcoursPlanned(
            parcours_id=parcours.id,
            name=(name or file_name or '')[:NAME_MAX_LENGTH],
            segments=payload,
            point_count=kept,
            source_point_count=total,
            length_m=round(length, 1),
            ascent_m=round(ascent, 1) if ascent is not None else None,
            created_at=datetime.now(),
        )
        session.add(row)
        parcours.updated_at = datetime.now()
        if commit:
            session.commit()
        else:
            session.flush()
        return planned_to_dict(row, with_points=False), True


def delete_planned(session, parcours_id: int, planned_id: int) -> None:
    parcours = parcours_store.get(session, parcours_id)
    row = session.get(ParcoursPlanned, planned_id)
    if row is None or row.parcours_id != parcours.id:
        raise ParcoursError('planned-not-found')
    session.delete(row)
    session.flush()
    if session.query(ParcoursPlanned).filter_by(parcours_id=parcours.id).count() == 0:
        # Plus aucun tracé prévu : aucun trajet ne peut plus être guidé,
        # les ajustements « détaché du tracé » sont orphelins. (Tant qu'un
        # tracé reste, ils gardent leur sens : l'ajustement ne nomme pas le
        # tracé.) Une ligne qui ne portait que lui n'a plus de sens non
        # plus : retirée, même critère que patch_overrides.
        for override in session.query(ParcoursOverride).filter_by(parcours_id=parcours.id).all():
            if not override.planned_off:
                continue
            override.planned_off = None
            if parcours_store._override_is_empty(override):
                session.delete(override)
    parcours.updated_at = datetime.now()
    session.commit()


def delete_all(session, parcours_id: int) -> None:
    """Tracés prévus d'un parcours (sans commit)."""
    session.query(ParcoursPlanned).filter_by(parcours_id=parcours_id).delete()


def planned_gpx(row: ParcoursPlanned) -> bytes:
    """GPX reconstruit (export) : une trace sans heures, un trkseg par
    segment, altitude comprise — relu tel quel par save_planned."""
    from xml.sax.saxutils import escape
    segments = json.loads(row.segments)
    parts = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<gpx version="1.1" creator="MyGCFlow" xmlns="http://www.topografix.com/GPX/1/1">',
             f'  <trk><name>{escape(row.name or "tracé prévu")}</name>']
    for seg in segments:
        parts.append('    <trkseg>')
        for p in seg:
            ele = f'<ele>{p[2]}</ele>' if len(p) > 2 else ''
            parts.append(f'      <trkpt lat="{p[1]}" lon="{p[0]}">{ele}</trkpt>')
        parts.append('    </trkseg>')
    parts.append('  </trk>\n</gpx>')
    return '\n'.join(parts).encode('utf-8')
