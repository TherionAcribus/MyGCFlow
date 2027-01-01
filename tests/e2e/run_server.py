"""Lance MyGCFlow avec une base et des répertoires média isolés pour Playwright."""

from __future__ import annotations

import json
import os
import sys
import threading
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from version import __version__  # noqa: E402

RUNTIME = Path(os.environ["MYGCFLOW_E2E_RUNTIME"]).resolve()
INSTANCE = RUNTIME / "instance"
INSTANCE.mkdir(parents=True, exist_ok=True)
(RUNTIME / ".mygcflow-e2e-runtime").write_text("isolated test runtime\n", encoding="utf-8")

# Toutes les données (base, caches, video/, audio/, captured/) sont rangées
# sous MYGCFLOW_DATA_DIR (cf. paths.py) : le runtime jetable isole aussi les
# exports navigateur.
os.chdir(RUNTIME)
os.environ["MYGCFLOW_DATA_DIR"] = str(RUNTIME)
# Préférences et profils dans le runtime jetable : sans cette redirection, un
# test qui change le thème, un réglage vidéo ou le profil par défaut écrirait
# dans %APPDATA%\MyGCFlow, c'est-à-dire dans la configuration réelle.
CONFIG_DIR = RUNTIME / "config"
os.environ["MYGCFLOW_CONFIG_DIR"] = str(CONFIG_DIR)
# Les suppressions de thèmes/vidéos des specs partiraient dans la Corbeille
# réelle de la machine : en e2e, la suppression est définitive.
os.environ["MYGCFLOW_TRASH_DISABLED"] = "1"

# Préférences de départ du runtime. `check_updates` est désactivé : la
# vérification de version interroge le réseau au démarrage et ouvre une modale
# de changelog par-dessus l'interface, qui intercepte les clics des tests.
CONFIG_DIR.mkdir(parents=True, exist_ok=True)
(CONFIG_DIR / "settings.json").write_text(
    json.dumps({
        "version": 2,
        "language": "fr",
        "check_updates": False,
        # La modale « Nouveautés » est un écran de premier lancement : elle
        # masquerait l'interface de tous les specs. Ceux qui la testent
        # remettent ce repère à null explicitement.
        "release_notes_seen_version": __version__,
    }, ensure_ascii=False),
    encoding="utf-8",
)

# Photos des logs Geocaching (page Parcours, parcours_log_photos.py) : le
# serveur les télécharge depuis geocaching.com. En e2e, il les prend dans ses
# propres images statiques — un spec nomme `osm.webp`, `vector.webp`… comme
# fichiers de log : aucune requête ne sort du poste.
os.environ.setdefault(
    "MYGCFLOW_GC_LOG_IMAGE_URL",
    f"http://127.0.0.1:{os.environ.get('MYGCFLOW_E2E_PORT', '5011')}/static/images/{{file}}")

# Altitudes du terrain (elevation.py, profil d'altitude de la page Parcours) :
# une tuile Terrarium synthétique unique, servie pour toutes les tuiles —
# l'altitude vaut 100 + px + 2 × py mètres dans CHAQUE tuile du zoom 12 (le
# profil monte vers l'est et le sud, et saute en passant d'une tuile à
# l'autre). Aucune requête ne sort du poste.
os.environ.setdefault(
    "MYGCFLOW_ELEVATION_TILE_URL", str(ROOT / "tests" / "fixtures" / "elevation" / "ramp.png"))

# Météo passée (parcours_weather.py) : adresses injoignables pour les deux
# points d'entrée (archive et prévisions historiques) — aucune position ne
# sort du poste. Un spec simule les réponses par `page.route` sur
# `**/api/parcours/*/weather`. Les routes `/e2e/weather-spy/*` ci-dessous
# permettent à un spec précis de compter les appels qui partiraient quand même.
WEATHER_UNREACHABLE_URL = "http://127.0.0.1:9/archive"
WEATHER_UNREACHABLE_HFA_URL = "http://127.0.0.1:9/forecast"
os.environ.setdefault("MYGCFLOW_WEATHER_URL", WEATHER_UNREACHABLE_URL)
os.environ.setdefault("MYGCFLOW_WEATHER_HFA_URL", WEATHER_UNREACHABLE_HFA_URL)
E2E_PORT = int(os.environ.get("MYGCFLOW_E2E_PORT", "5011"))

# GPS Garmin (gps_visits.py) : la détection des lecteurs est remplacée par
# un dossier du runtime, où un spec dépose un faux `Garmin/` — jamais les
# vrais lecteurs du poste (un GPS branché fausserait le test).
GPS_ROOT = RUNTIME / "gps"
GPS_ROOT.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("MYGCFLOW_GPS_ROOTS", str(GPS_ROOT))

database_path = (INSTANCE / "geocaching.db").as_posix()
os.environ["DATABASE_URI"] = f"sqlite:///{database_path}"

from app import app  # noqa: E402  (l'environnement doit précéder l'import)
from flask import jsonify, request  # noqa: E402


# Espion Open-Meteo, activable par un spec : `parcours_weather._url()` et
# `_hfa_url()` relisent les variables d'environnement à chaque appel, donc
# basculer ici suffit. Le service simulé répond volontairement 500 — il sert
# à prouver qu'aucun appel ne part (export/import du cache météo), pas à
# fournir des relevés. Les deux points d'entrée visent la même adresse de
# l'espion : compter les appels suffit, leur paramètre `start_date` dit la
# période visée.
_weather_spy_calls = []
_weather_spy_lock = threading.Lock()
WEATHER_SPY_URL = f"http://127.0.0.1:{E2E_PORT}/e2e/weather-spy/archive"


@app.post("/e2e/weather-spy/enable")
def e2e_weather_spy_enable():
    os.environ["MYGCFLOW_WEATHER_URL"] = WEATHER_SPY_URL
    os.environ["MYGCFLOW_WEATHER_HFA_URL"] = WEATHER_SPY_URL
    with _weather_spy_lock:
        _weather_spy_calls.clear()
    return jsonify({"success": True})


@app.post("/e2e/weather-spy/disable")
def e2e_weather_spy_disable():
    os.environ["MYGCFLOW_WEATHER_URL"] = WEATHER_UNREACHABLE_URL
    os.environ["MYGCFLOW_WEATHER_HFA_URL"] = WEATHER_UNREACHABLE_HFA_URL
    with _weather_spy_lock:
        _weather_spy_calls.clear()
    return jsonify({"success": True})


@app.get("/e2e/weather-spy/calls")
def e2e_weather_spy_calls():
    with _weather_spy_lock:
        calls = list(_weather_spy_calls)
    return jsonify({"count": len(calls), "calls": calls})


@app.get("/e2e/weather-spy/archive")
def e2e_weather_spy_archive():
    with _weather_spy_lock:
        _weather_spy_calls.append(dict(request.args))
    return jsonify({"error": True, "reason": "appel inattendu du harnais e2e"}), 500


if __name__ == "__main__":
    # Waitress (le serveur de production de l'app, cf. launcher.py) plutôt que
    # le serveur de dev werkzeug : celui-ci envoie `Connection: close` sur
    # chaque réponse — keep-alive désactivé volontairement, voir le commentaire
    # de werkzeug.serving — donc chaque requête ouvre une connexion TCP neuve.
    # Une suite e2e en crée des dizaines de milliers en quelques minutes et
    # sature la plage de ports éphémères de Windows (16384 ports, TIME_WAIT de
    # 120 s) : les connexions suivantes échouent côté navigateur sans jamais
    # atteindre le serveur, et le test en cours meurt sur un timeout sans
    # rapport avec lui (échecs intermittents « photos hors étapes », médaillons,
    # etc.). Avec le keep-alive de waitress, le navigateur réutilise quelques
    # connexions par contexte et le volume s'effondre.
    from waitress import serve

    serve(
        app,
        host="127.0.0.1",
        port=E2E_PORT,
        threads=8,
        max_request_body_size=16 * 1024 ** 3,  # cf. launcher.py (vidéos brutes)
        ident="MyGCFlow",
    )
