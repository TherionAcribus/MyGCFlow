"""Prototype du survol 3D d'un parcours (MapLibre GL, docs/notes/survol-3d.md).

Page autonome, à part du reste de l'application : elle lit les parcours par
l'API existante et ne touche à rien. Le relief vient des tuiles Terrarium
servies par le serveur (`elevation.terrain_tile_png`), qui les met en cache
sur disque comme pour les profils d'altitude.
"""
from flask import Blueprint, Response, abort, render_template

import elevation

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
    # Une tuile d'altitude ne change pas : le navigateur la garde.
    response.headers['Cache-Control'] = 'public, max-age=604800, immutable'
    return response
