"""Altitude du terrain en des points (profil d'altitude de la page Parcours,
docs/parcours.md § Altitudes).

Source : les tuiles « Terrarium » du jeu Terrain Tiles d'AWS Open Data
(SRTM et autres modèles fusionnés, monde entier, sans clé) — une image PNG
256 × 256 par tuile web-mercator, l'altitude codée dans chaque pixel :
`(R × 256 + G + B / 256) − 32768` mètres. Au zoom 12, un pixel vaut une
trentaine de mètres en France : la précision du modèle source.

Seules les coordonnées des TUILES partent sur le réseau (une zone d'une
dizaine de kilomètres, comme les fonds de carte), jamais les points
demandés. Les tuiles téléchargées sont gardées sur disque
(`paths.elevation_tiles_dir()`) — relectures immédiates et hors-ligne — et
les dernières décodées en mémoire.

`MYGCFLOW_ELEVATION_TILE_URL` remplace le gabarit (`{z}`, `{x}`, `{y}`) :
une adresse http(s), ou un chemin local lu tel quel (sans cache disque) —
le harnais e2e y pose une tuile synthétique unique (tests/e2e/run_server.py).
"""

from __future__ import annotations

import io
import math
import os
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from PIL import Image

import paths
import tilecache
from options import REPO_URL
from version import __version__

TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
ZOOM = 12
TILE_SIZE = 256
MAX_POINTS = 50_000
# Une requête ne télécharge pas une région entière : au zoom 12, 400 tuiles
# couvrent des milliers de kilomètres de trajets à pied ou à vélo.
MAX_TILES = 400
MAX_TILE_BYTES = 2 * 1024 * 1024
REQUEST_TIMEOUT_S = 15
FETCH_WORKERS = 4
MEMORY_TILES = 64
# Une tuile en échec n'est pas redemandée à chaque requête de la page.
FAILURE_TTL_S = 60
USER_AGENT = f"MyGCFlow/{__version__} (altitudes ; +{REPO_URL})"
_MAX_LAT = 85.05112878


def _cache_cap_bytes() -> int:
    """Borne du cache disque de tuiles d'altitude (éviction des plus anciennes
    au-delà, tilecache.py) — 200 Mo par défaut, des dizaines de voyages."""
    return int(os.environ.get('MYGCFLOW_ELEVATION_CACHE_MAX_MB', '200')) * 1024 * 1024

_lock = threading.Lock()
_memory: OrderedDict[tuple[int, int, int], bytes] = OrderedDict()
_failures: dict[tuple[int, int, int], float] = {}

# Connexions gardées d'une tuile à l'autre : les profils et la carte 3D en
# demandent par lots, une poignée de main TLS chacune sinon.
http = requests.Session()


class ElevationError(ValueError):
    """Requête invalide (code dans args[0])."""


def _template() -> str:
    return os.environ.get('MYGCFLOW_ELEVATION_TILE_URL') or TILE_URL


def _is_remote(template: str) -> bool:
    return template.startswith(('http://', 'https://'))


def _cache_path(tile) -> Path:
    z, x, y = tile
    return paths.elevation_tiles_dir() / str(z) / str(x) / f'{y}.png'


def _decode(data: bytes) -> bytes:
    """Pixels RGB (octets) d'une tuile Terrarium ; ValueError si l'image
    n'en est pas une."""
    if len(data) > MAX_TILE_BYTES:
        raise ValueError('tile-too-large')
    with Image.open(io.BytesIO(data)) as img:
        if img.size != (TILE_SIZE, TILE_SIZE):
            raise ValueError('tile-size')
        return img.convert('RGB').tobytes()


def _fetch(tile, template: str) -> bytes | None:
    """Octets PNG de la tuile, ou None (absente, injoignable, illisible)."""
    z, x, y = tile
    source = template.format(z=z, x=x, y=y)
    if not _is_remote(template):
        try:
            return Path(source).read_bytes()
        except OSError:
            return None
    cached = _cache_path(tile)
    try:
        return cached.read_bytes()
    except OSError:
        pass
    try:
        response = http.get(source, headers={'User-Agent': USER_AGENT}, timeout=REQUEST_TIMEOUT_S)
    except requests.RequestException:
        return None
    if response.status_code != 200 or len(response.content) > MAX_TILE_BYTES:
        return None
    data = response.content
    try:
        _decode(data)
    except Exception:
        return None
    try:
        cached.parent.mkdir(parents=True, exist_ok=True)
        tmp = cached.with_name(f'{cached.stem}.{os.getpid()}.{threading.get_ident()}.part')
        tmp.write_bytes(data)
        os.replace(tmp, cached)
        tilecache.note_write(paths.elevation_tiles_dir(), _cache_cap_bytes())
    except OSError:
        pass   # cache disque facultatif : la tuile sert quand même
    return data


def _load_tiles(tiles, template: str) -> dict:
    """{tuile: pixels RGB} des tuiles disponibles."""
    found = {}
    missing = []
    now = time.monotonic()
    with _lock:
        for tile in tiles:
            pixels = _memory.get(tile)
            if pixels is not None:
                _memory.move_to_end(tile)
                found[tile] = pixels
            elif now - _failures.get(tile, -math.inf) >= FAILURE_TTL_S:
                missing.append(tile)
    if not missing:
        return found

    def load(tile):
        data = _fetch(tile, template)
        if data is None:
            return tile, None
        try:
            return tile, _decode(data)
        except Exception:
            return tile, None

    with ThreadPoolExecutor(max_workers=min(FETCH_WORKERS, len(missing))) as pool:
        results = list(pool.map(load, missing))
    with _lock:
        for tile, pixels in results:
            if pixels is None:
                _failures[tile] = time.monotonic()
                continue
            _failures.pop(tile, None)
            found[tile] = pixels
            _memory[tile] = pixels
            _memory.move_to_end(tile)
            while len(_memory) > MEMORY_TILES:
                _memory.popitem(last=False)
    return found


MAX_TERRAIN_ZOOM = 15   # dernier niveau publié du jeu Terrarium


def terrain_tile_png(z: int, x: int, y: int) -> bytes | None:
    """Octets PNG d'une tuile Terrarium (même source et même cache disque que
    les profils d'altitude), pour un affichage du relief dans le navigateur :
    le seau AWS n'envoie pas d'en-tête CORS, une carte WebGL ne peut pas lire
    ses tuiles directement. None hors grille ou si la tuile est indisponible
    (relief du survol 3D, docs/survol-3d.md)."""
    if not (0 <= z <= MAX_TERRAIN_ZOOM) or not (0 <= x < 2 ** z) or not (0 <= y < 2 ** z):
        return None
    return _fetch((z, x, y), _template())


def clear_memory() -> None:
    """Oublie les tuiles décodées et les échecs (tests)."""
    with _lock:
        _memory.clear()
        _failures.clear()


def _pixel(lon: float, lat: float, zoom: int) -> tuple[float, float]:
    """Coordonnées pixel globales (web-mercator) au zoom donné."""
    scale = TILE_SIZE * (1 << zoom)
    lat = max(-_MAX_LAT, min(_MAX_LAT, lat))
    s = math.sin(math.radians(lat))
    x = (lon + 180.0) / 360.0 * scale
    y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * scale
    return min(max(x, 0.0), scale - 1e-6), min(max(y, 0.0), scale - 1e-6)


def _height(pixels: bytes, px: int, py: int) -> float:
    i = (py * TILE_SIZE + px) * 3
    return pixels[i] * 256 + pixels[i + 1] + pixels[i + 2] / 256 - 32768


def _sample(pixels: bytes, fx: float, fy: float) -> float:
    """Altitude interpolée (bilinéaire, centres de pixels) à la position
    (fx, fy) dans la tuile ; bornée au bord de la tuile."""
    fx = min(max(fx - 0.5, 0.0), TILE_SIZE - 1.0)
    fy = min(max(fy - 0.5, 0.0), TILE_SIZE - 1.0)
    x0 = min(int(fx), TILE_SIZE - 2)
    y0 = min(int(fy), TILE_SIZE - 2)
    tx = fx - x0
    ty = fy - y0
    top = _height(pixels, x0, y0) * (1 - tx) + _height(pixels, x0 + 1, y0) * tx
    bottom = _height(pixels, x0, y0 + 1) * (1 - tx) + _height(pixels, x0 + 1, y0 + 1) * tx
    return top * (1 - ty) + bottom * ty


def _parse_points(points) -> list[tuple[float, float]]:
    if not isinstance(points, list):
        raise ElevationError('points-invalid')
    if len(points) > MAX_POINTS:
        raise ElevationError('too-many-points')
    parsed = []
    for p in points:
        if not isinstance(p, (list, tuple)) or len(p) < 2:
            raise ElevationError('points-invalid')
        lon, lat = p[0], p[1]
        if isinstance(lon, bool) or isinstance(lat, bool) \
                or not isinstance(lon, (int, float)) or not isinstance(lat, (int, float)):
            raise ElevationError('points-invalid')
        lon = float(lon)
        lat = float(lat)
        if not (math.isfinite(lon) and math.isfinite(lat) and -180 <= lon <= 180 and -90 <= lat <= 90):
            raise ElevationError('points-invalid')
        parsed.append((lon, lat))
    return parsed


def elevations(points, zoom: int = ZOOM) -> dict:
    """Altitudes (m, au décimètre) des points [[lon, lat], …] :
    {elevations: [float | None], unavailable: nombre de points sans
    altitude (tuile injoignable)}. Lève ElevationError sur une requête
    invalide."""
    parsed = _parse_points(points)
    located = []
    tiles = set()
    for lon, lat in parsed:
        x, y = _pixel(lon, lat, zoom)
        tile = (zoom, int(x // TILE_SIZE), int(y // TILE_SIZE))
        located.append((tile, x - tile[1] * TILE_SIZE, y - tile[2] * TILE_SIZE))
        tiles.add(tile)
    if len(tiles) > MAX_TILES:
        raise ElevationError('too-many-tiles')
    loaded = _load_tiles(sorted(tiles), _template()) if tiles else {}
    values = []
    unavailable = 0
    for tile, fx, fy in located:
        pixels = loaded.get(tile)
        if pixels is None:
            values.append(None)
            unavailable += 1
        else:
            values.append(round(_sample(pixels, fx, fy), 1))
    return {'elevations': values, 'unavailable': unavailable}
