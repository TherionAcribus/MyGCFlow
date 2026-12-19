from .core import core_bp
from .evolution import evolution_bp
from .filters import filters_bp
from .gc_logs import logs_bp
from .gpx import gpx_bp
from .images import images_bp
from .labs import labs_bp
from .media import media_bp
from .parcours import parcours_bp
from .poses import poses_bp
from .profiles import profiles_bp
from .proto3d import proto3d_bp
from .survol3d import survol3d_bp
from .statistics import statistics_bp
from .tasks import tasks_bp


def register_blueprints(app):
    app.register_blueprint(core_bp)
    app.register_blueprint(evolution_bp)
    app.register_blueprint(poses_bp)
    app.register_blueprint(parcours_bp)
    app.register_blueprint(statistics_bp)
    app.register_blueprint(gpx_bp)
    app.register_blueprint(labs_bp)
    app.register_blueprint(logs_bp)
    app.register_blueprint(filters_bp)
    app.register_blueprint(media_bp)
    app.register_blueprint(images_bp)
    app.register_blueprint(profiles_bp)
    app.register_blueprint(proto3d_bp)
    app.register_blueprint(survol3d_bp)
    app.register_blueprint(tasks_bp)
