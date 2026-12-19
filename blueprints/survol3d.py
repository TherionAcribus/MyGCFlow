"""Survol 3D d'un parcours (MyGCFlow_Plan_Survol_3D.md, MapLibre GL).

Vue dédiée, ouverte depuis la page Parcours : elle relit le parcours par
l'API existante (entrées, itinéraires en cache seulement) et le rejoue en 3D.
Le relief vient des tuiles Terrarium servies par le serveur
(`elevation.terrain_tile_png`), en cache disque comme pour les profils
d'altitude : la carte WebGL ne peut pas lire les tuiles AWS directement (pas
d'en-tête CORS).

Les tuiles IGN passent aussi par le serveur : la Géoplateforme ne renvoie
aucun en-tête de cache, le navigateur les retéléchargeait donc à chaque
passage — la préparation de la carte ne servait à rien et la carte restait
vide sous la tête. Gardées sur disque ici (`survol3d_tiles/` des données),
elles reviennent instantanément, et hors ligne. Licence ouverte Etalab.
"""
import os
import threading

import requests
from flask import Blueprint, Response, abort

import elevation
import paths
from blueprints.core import render_page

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


def tiles_dir():
    return paths.data_dir() / 'survol3d_tiles'


@survol3d_bp.route('/parcours/survol')
def survol3d_page():
    return render_page('survol3d.html', mode='parcours')


@survol3d_bp.route('/survol3d/terrain/<int:z>/<int:x>/<int:y>.png')
def terrain_tile(z, x, y):
    data = elevation.terrain_tile_png(z, x, y)
    if data is None:
        abort(404)
    response = Response(data, mimetype='image/png')
    # Une tuile d'altitude ne change pas : le navigateur la garde.
    response.headers['Cache-Control'] = IMMUTABLE
    return response


def ign_tile_bytes(layer, z, x, y):
    """Octets de la tuile IGN (cache disque d'abord), ou None : hors grille,
    hors couverture (404 du service, fréquent hors de France) ou injoignable."""
    spec = IGN_LAYERS.get(layer)
    if spec is None:
        return None
    wmts_layer, fmt, ext, max_zoom = spec
    if not (0 <= z <= max_zoom) or not (0 <= x < 2 ** z) or not (0 <= y < 2 ** z):
        return None
    cached = tiles_dir() / 'ign' / layer / str(z) / str(x) / f'{y}.{ext}'
    try:
        return cached.read_bytes()
    except OSError:
        pass
    params = {
        'SERVICE': 'WMTS', 'REQUEST': 'GetTile', 'VERSION': '1.0.0', 'LAYER': wmts_layer,
        'STYLE': 'normal', 'TILEMATRIXSET': 'PM', 'FORMAT': fmt,
        'TILEMATRIX': z, 'TILEROW': y, 'TILECOL': x,
    }
    try:
        response = requests.get(IGN_WMTS_URL, params=params, timeout=IGN_TIMEOUT_S,
                                headers={'User-Agent': elevation.USER_AGENT})
    except requests.RequestException:
        return None
    content_type = response.headers.get('Content-Type', '')
    if response.status_code != 200 or not content_type.startswith('image/') \
            or len(response.content) > MAX_TILE_BYTES:
        return None
    data = response.content
    try:
        cached.parent.mkdir(parents=True, exist_ok=True)
        tmp = cached.with_name(f'{cached.stem}.{os.getpid()}.{threading.get_ident()}.part')
        tmp.write_bytes(data)
        os.replace(tmp, cached)
    except OSError:
        pass   # cache facultatif : la tuile sert quand même
    return data


@survol3d_bp.route('/survol3d/tiles/ign/<layer>/<int:z>/<int:x>/<int:y>')
def ign_tile(layer, z, x, y):
    data = ign_tile_bytes(layer, z, x, y)
    if data is None:
        abort(404)
    response = Response(data, mimetype=IGN_LAYERS[layer][1])
    response.headers['Cache-Control'] = IMMUTABLE
    return response
