"""Survol 3D d'un parcours (MyGCFlow_Plan_Survol_3D.md, MapLibre GL) : vue 3D
de la page Parcours (static/js/parcours_3d.js).

Le relief vient des tuiles Terrarium servies par le serveur
(`elevation.terrain_tile_png`), en cache disque comme pour les profils
d'altitude : la carte WebGL ne peut pas lire les tuiles AWS directement (pas
d'en-tête CORS).

Les tuiles IGN passent aussi par le serveur : la Géoplateforme ne renvoie
aucun en-tête de cache, le navigateur les retéléchargeait donc à chaque
passage — la préparation de la carte ne servait à rien et la carte restait
vide sous la tête. Gardées sur disque ici (`survol3d_tiles/` des données),
elles reviennent instantanément, et hors ligne. Licence ouverte Etalab.

Une absence légitime (hors de France, le service répond 404) est servie au
client comme une tuile transparente : c'est une réponse définitive, pas une
panne — la capture d'export n'a rien à y retenter, et la zone ne compte pas
comme « à charger » dans la barrière des tuiles (parcours_3d.js). Seuls les
échecs passagers restent des erreurs.
"""
import base64
import os
import threading
import time

import requests
from flask import Blueprint, Response, abort, redirect, render_template

import elevation
import paths
import tilecache

survol3d_bp = Blueprint('survol3d', __name__)

IGN_WMTS_URL = 'https://data.geopf.fr/wmts'
# Couche → (identifiant WMTS, format, extension, zoom maximal).
IGN_LAYERS = {
    'ortho': ('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg', 'jpg', 19),
    'plan': ('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png', 'png', 19),
}
IGN_TIMEOUT_S = 15
MAX_TILE_BYTES = 4 * 1024 * 1024
IMMUTABLE = 'public, max-age=604800, immutable'
# PNG 1×1 transparent servi pour une absence légitime d'imagerie : la zone
# n'a pas d'imagerie et n'en aura pas à cette session — une réponse (avec
# données, donc couverte pour MapLibre), pas une erreur à retenter.
TRANSPARENT_PNG = base64.b64decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNgYGBgAAAABQABeqhXUAAAAABJRU5ErkJggg==')


def _cache_cap_bytes() -> int:
    """Borne du cache de tuiles IGN (éviction des plus anciennes au-delà,
    tilecache.py) — 500 Mo par défaut, une poignée de grands parcours."""
    return int(os.environ.get('MYGCFLOW_IGN_CACHE_MAX_MB', '500')) * 1024 * 1024


def tiles_dir():
    return paths.data_dir() / 'survol3d_tiles'


# Ancienne vue dédiée (lots 1 et 2) : le survol vit désormais dans la page
# Parcours (bouton « Vue 3D »). Les liens gardés y mènent.
@survol3d_bp.route('/parcours/survol')
def survol3d_page():
    return redirect('/parcours')


# Prototype : globe de toutes les trouvailles (docs/notes/globe-3d.md). Page
# autonome, ouverte par le sélecteur 2D / 3D de « Mes Géocaches ».
@survol3d_bp.route('/proto/globe')
def proto_globe_page():
    return render_template('proto_globe.html')


@survol3d_bp.route('/survol3d/terrain/<int:z>/<int:x>/<int:y>.png')
def terrain_tile(z, x, y):
    data = elevation.terrain_tile_png(z, x, y)
    if data is None:
        abort(404)
    response = Response(data, mimetype='image/png')
    # Une tuile d'altitude ne change pas : le navigateur la garde.
    response.headers['Cache-Control'] = IMMUTABLE
    return response


# Connexions gardées d'une tuile à l'autre : la préparation d'un parcours en
# demande des centaines, une poignée de main TLS chacune sinon.
http = requests.Session()

# Absences légitimes (404 du service — hors de France, fréquent) gardées en
# mémoire : la couverture ne change pas à l'échelle d'une journée, et la
# capture retente les tuiles en erreur — sans ce cache négatif, chaque
# nouvel essai repartirait à la Géoplateforme. Les échecs passagers (réseau,
# 5xx) n'y entrent jamais : eux méritent la retentative.
ABSENCE_TTL_S = 6 * 3600
_absences: dict[tuple[str, int, int, int], float] = {}
_absences_lock = threading.Lock()


def _absent(key):
    with _absences_lock:
        at = _absences.get(key)
        if at is None:
            return False
        if at < time.time() - ABSENCE_TTL_S:
            del _absences[key]
            return False
        return True


def _note_absent(key):
    with _absences_lock:
        if len(_absences) > 10_000:
            _absences.clear()
        _absences[key] = time.time()


def ign_tile_bytes(layer, z, x, y):
    """Octets de la tuile IGN (cache disque d'abord). Renvoie (data, status,
    mimetype) : (octets, 200, format de la couche) ; (transparent, 200,
    'image/png') absence légitime — hors couverture, réponse définitive ;
    (None, 404, None) couche ou grille invalide ; (None, 503, None) échec
    passager — à retenter plus tard."""
    spec = IGN_LAYERS.get(layer)
    if spec is None:
        return None, 404, None
    wmts_layer, fmt, ext, max_zoom = spec
    if not (0 <= z <= max_zoom) or not (0 <= x < 2 ** z) or not (0 <= y < 2 ** z):
        return None, 404, None
    mimetype = spec[1]
    cached = tiles_dir() / 'ign' / layer / str(z) / str(x) / f'{y}.{ext}'
    try:
        return cached.read_bytes(), 200, mimetype
    except OSError:
        pass
    key = (layer, z, x, y)
    if _absent(key):
        return TRANSPARENT_PNG, 200, 'image/png'
    params = {
        'SERVICE': 'WMTS', 'REQUEST': 'GetTile', 'VERSION': '1.0.0', 'LAYER': wmts_layer,
        'STYLE': 'normal', 'TILEMATRIXSET': 'PM', 'FORMAT': fmt,
        'TILEMATRIX': z, 'TILEROW': y, 'TILECOL': x,
    }
    try:
        response = http.get(IGN_WMTS_URL, params=params, timeout=IGN_TIMEOUT_S,
                            headers={'User-Agent': elevation.USER_AGENT})
    except requests.RequestException:
        return None, 503, None
    content_type = response.headers.get('Content-Type', '')
    # 404 du service : pas d'imagerie ici, une absence pas un échec — servie
    # transparente pour ne pas être retentée comme une panne.
    if response.status_code == 404:
        _note_absent(key)
        return TRANSPARENT_PNG, 200, 'image/png'
    if response.status_code != 200 or not content_type.startswith('image/') \
            or len(response.content) > MAX_TILE_BYTES:
        return None, 503, None
    data = response.content
    try:
        cached.parent.mkdir(parents=True, exist_ok=True)
        tmp = cached.with_name(f'{cached.stem}.{os.getpid()}.{threading.get_ident()}.part')
        tmp.write_bytes(data)
        os.replace(tmp, cached)
        tilecache.note_write(tiles_dir(), _cache_cap_bytes())
    except OSError:
        pass   # cache facultatif : la tuile sert quand même
    return data, 200, mimetype


@survol3d_bp.route('/survol3d/tiles/ign/<layer>/<int:z>/<int:x>/<int:y>')
def ign_tile(layer, z, x, y):
    data, status, mimetype = ign_tile_bytes(layer, z, x, y)
    if data is None:
        abort(status)
    response = Response(data, mimetype=mimetype)
    # L'absence n'est pas immutable : revalidée comme le cache négatif
    # mémoire (6 h) — l'imagerie peut arriver.
    response.headers['Cache-Control'] = 'public, max-age=21600' if data is TRANSPARENT_PNG else IMMUTABLE
    return response
