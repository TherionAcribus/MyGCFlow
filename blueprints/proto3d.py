"""Prototype du survol 3D d'un parcours (docs/notes/survol-3d.md).

Page autonome, gardée pour les mesures jusqu'au retrait du prototype (lot 5
de MyGCFlow_Plan_Survol_3D.md). Tuiles de relief et relais IGN : ceux de la
vue définitive (blueprints/survol3d.py, même cache disque).
"""
from flask import Blueprint, Response, abort, render_template

import elevation
from blueprints.survol3d import IGN_LAYERS, IMMUTABLE, ign_tile_bytes

proto3d_bp = Blueprint('proto3d', __name__)


@proto3d_bp.route('/proto/survol-3d')
def survol_3d_page():
    return render_template('proto_survol3d.html')


@proto3d_bp.route('/proto/terrain/<int:z>/<int:x>/<int:y>.png')
def terrain_tile(z, x, y):
    data = elevation.terrain_tile_png(z, x, y)
    if data is None:
        abort(404)
    response = Response(data, mimetype='image/png')
    response.headers['Cache-Control'] = IMMUTABLE
    return response


@proto3d_bp.route('/proto/tiles/ign/<layer>/<int:z>/<int:x>/<int:y>')
def ign_tile(layer, z, x, y):
    data = ign_tile_bytes(layer, z, x, y)
    if data is None:
        abort(404)
    response = Response(data, mimetype=IGN_LAYERS[layer][1])
    response.headers['Cache-Control'] = IMMUTABLE
    return response
