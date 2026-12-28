"""Itinéraires réels des parcours (MyGCFlow_Plan_Parcours.md, § 10 ; lot 6).

Le trajet entre deux étapes suit les routes et chemins plutôt que la ligne
droite. Deux fournisseurs, appelés PAR LE SERVEUR (jamais par la page) :

- **FOSSGIS** (`routing.openstreetmap.de`, OSRM) — défaut, sans clé : à pied,
  vélo, voiture. Conditions : une requête par seconde au plus, aucune
  garantie de disponibilité, adresse à ne pas figer (elle est réglable) ;
- **openrouteservice** — clé gratuite créée par l'utilisateur, quotas
  publiés (2 000 itinéraires par jour, 40 par minute) : l'option « plus
  fiable ».

Chaque trajet calculé est gardé dans `route_leg_cache` (par fournisseur,
profil, adresse du serveur et coordonnées arrondies au 1e-5°) : la vidéo
reste reproductible et se refait hors ligne. Un trajet sans route possible
(île, mer) est gardé aussi, sans géométrie — le client trace la ligne
droite — mais le verdict est re-vérifié après NO_ROUTE_TTL_DAYS jours :
une route nouvelle ou un fournisseur réparé peut alors répondre. Une
réponse « pas de route » portant sur plusieurs trajets ne dit pas toujours
lequel échoue. openrouteservice nomme le point fautif dans le message de
son erreur 2010 (« ... coordinate 1: ... ») : les trajets qui le touchent
sont directement sans route et seules les sous-suites de part et d'autre
sont redemandées. Les verdicts sans indice (OSRM NoRoute/NoSegment,
openrouteservice 2009 ou message non reconnu) repassent, eux, par la
dichotomie : la requête est re-découpée jusqu'à isoler le ou les coupables
— dans les deux cas, les trajets routables voisins gardent leur itinéraire.
« Recalculer » (`force`) ignore le cache.

Une erreur « indisponible » (réseau, serveur) est retentée une fois,
espacée : une panne passagère ne suspend pas tout le calcul. Quota et clé
ne sont jamais retentés — insister ne changerait rien.

Une requête couvre une suite de trajets de même profil (MAX_WAYPOINTS points
au plus) : une journée coûte une poignée d'appels, découpés ensuite trajet
par trajet.

Le cache se purge au démarrage de l'application (purge_cache, appelée par
create_app) : une ligne non relue depuis CACHE_PURGE_AFTER_DAYS jours est
oubliée. Chaque glisser d'un point de passage y écrit deux tronçons à des
positions intermédiaires qui ne seront jamais redemandées — sans purge, la
table grossirait indéfiniment. Le critère est la relecture, pas la
correspondance avec les parcours actuels : la table ne garde des extrémités
que leur empreinte sha1 (leg_key), pas leurs coordonnées — et c'est la
relecture qui mesure justement le bruit. Les lignes encore demandées (vidéo
reproductible hors ligne) voient leur `last_hit_at` rafraîchi à chaque
lecture et ne sont jamais purgées.
"""

from __future__ import annotations

import hashlib
import json
import re
import threading
import time
from datetime import datetime, timedelta

import requests
from sqlalchemy import func

from models import RouteLegCache
from options import REPO_URL
from version import __version__

PROVIDER_FOSSGIS = 'fossgis'
PROVIDER_ORS = 'ors'
PROVIDERS = (PROVIDER_FOSSGIS, PROVIDER_ORS)
PROFILES = ('foot', 'bike', 'car')
FOSSGIS_DEFAULT_URL = 'https://routing.openstreetmap.de'
# api.openrouteservice.org est fermée (410) depuis le 2026-11-24.
ORS_DEFAULT_URL = 'https://api.heigit.org/openrouteservice'
# openrouteservice refuse plus de 50 points par itinéraire (offre gratuite).
MAX_WAYPOINTS = 50
MAX_REQUEST_WAYPOINTS = 400
REQUEST_TIMEOUT_S = 25
# Écart minimal entre deux appels d'un même fournisseur (conditions FOSSGIS :
# une requête par seconde ; openrouteservice : 40 par minute).
MIN_INTERVAL_S = {PROVIDER_FOSSGIS: 1.05, PROVIDER_ORS: 1.6}
# Délai avant une retentative sur erreur « indisponible » (réseau, 5xx) :
# une panne passagère ne doit pas suspendre tout le calcul. Quota et clé
# ne sont jamais retentés.
RETRY_DELAY_S = {PROVIDER_FOSSGIS: 2.0, PROVIDER_ORS: 3.0}
# Durée de conservation d'un verdict « pas de route » (geometry NULL) :
# passé ce délai, le trajet est redemandé — une route nouvelle ou un
# fournisseur réparé peut alors répondre. Les itinéraires trouvés, eux,
# sont gardés : la vidéo reste reproductible.
NO_ROUTE_TTL_DAYS = 30
# Durée de conservation d'une ligne du cache non relue (purge au démarrage,
# purge_cache). Chaque glisser d'un point de passage écrit deux tronçons à
# des positions intermédiaires jamais redemandées : sans purge, la table
# grossirait indéfiniment. 90 jours sans relecture : le trajet n'entre plus
# dans aucun usage courant — sa reproductibilité hors ligne n'a plus lieu
# d'être, et le cas échéant il serait simplement recalculé.
CACHE_PURGE_AFTER_DAYS = 90
# Une lecture servie du cache rafraîchit last_hit_at au plus une fois par
# jour par ligne : le suivi ne doit pas ajouter une écriture à chaque calcul
# entièrement servi du cache — la résolution d'un jour est sans effet sur
# une purge à 90 jours.
CACHE_HIT_REFRESH_DAYS = 1
USER_AGENT = f"MyGCFlow/{__version__} (parcours ; +{REPO_URL})"

# Session partagée : les connexions sont réutilisées d'un appel à l'autre
# (keep-alive) — sinon chaque itinéraire payait une poignée de main TCP+TLS
# complète. Jamais modifiée après création ; le pool urllib3 verrouille
# lui-même ses connexions entre threads.
_session = requests.Session()

_OSRM_PROFILES = {'foot': 'foot', 'bike': 'bike', 'car': 'car'}
# `hike` : profil interne, jamais demandé par la page — les trajets à pied
# y passent quand l'utilisateur préfère les sentiers chez openrouteservice
# (`foot_profile: hiking`). Gardé sous son nom dans le cache : les deux
# variantes d'un même trajet ne s'écrasent pas.
_ORS_PROFILES = {'foot': 'foot-walking', 'hike': 'foot-hiking', 'bike': 'cycling-regular', 'car': 'driving-car'}
# Rayon de recherche du chemin le plus proche de chaque étape, envoyé aux
# deux fournisseurs (`radiuses`). Chez openrouteservice, le défaut du
# service est 350 m : une cache dans les bois à 400 m du premier sentier
# faisait échouer tout le trajet (erreur 2010), il passait en ligne droite.
# Chez OSRM, le défaut est illimité : une cache sur une île était
# « calculée », rattachée à une route du continent — un verdict différent
# d'openrouteservice pour la même cache. Au-delà de ce rayon, la ligne
# droite reste le bon verdict (île, mer) : les deux services disent alors
# « pas de route » de la même façon.
SNAP_RADIUS_M = {'foot': 1000, 'hike': 1000, 'bike': 1000, 'car': 3000}
# Serveurs openrouteservice qui ont refusé `radiuses` (limite de leur
# configuration, erreurs 2003/2004) : redemandés sans, au défaut du service.
_ors_radius_refused: set[str] = set()

_throttle_lock = threading.Lock()
_last_call: dict[str, float] = {}

# Écritures dans le cache : la lecture du verdict puis l'insertion doivent
# être atomiques — deux calculs simultanés du même trajet (deux onglets)
# inséreraient sinon la même ligne et le second finirait en violation de la
# contrainte d'unicité. Le réseau reste hors du verrou (les écritures, seules,
# sont sérialisées — elles sont rapides).
_cache_write_lock = threading.Lock()
# Budget d'appels au fournisseur par requête : une suite entièrement sans
# route est re-découpée jusqu'aux trajets isolés, et l'arbre complet d'une
# longue suite coûterait jusqu'à une centaine d'appels temporisés dans une
# seule requête HTTP. Au-delà, les trajets non tranchés restent non calculés
# (rien n'est gardé pour eux) : chaque calcul en résout quelques-uns de plus.
MAX_CALLS_PER_REQUEST = 20
# Bornes de la relecture groupée du cache : une journée en voiture alterne
# marche et voiture à chaque cache, ce qui fragmente les suites par profil en
# dizaines de requêtes. Le batch les relit en une seule requête, mais sa
# charge reste bornée face à un corps arbitraire.
MAX_BATCH_RUNS = 2000
MAX_BATCH_WAYPOINTS = 25000
# Durée maximale d'une requête de calcul, toutes bissections confondues :
# sous le délai client de 300 s pour que la page reçoive les résultats
# partiels ; le décompte `truncated` de la réponse fait redemander la suite
# au prochain calcul.
MAX_REQUEST_DURATION_S = 240
# Trajet dont la bissection n'a pas pu trancher faute de budget ou de temps —
# distinct de None, verdict « pas de route » qui, lui, est gardé dans le cache.
_UNRESOLVED = object()


class RoutingError(Exception):
    """Échec d'un fournisseur. `code` : 'unavailable' (réseau, serveur),
    'quota' (trop de requêtes), 'key' (clé openrouteservice refusée ou
    absente), 'invalid' (requête mal formée)."""

    def __init__(self, code: str, detail: str = ''):
        super().__init__(code)
        self.code = code
        self.detail = detail


class _UnroutablePoint(Exception):
    """Le fournisseur nomme le point de la suite qu'aucun chemin ne rejoint
    (openrouteservice, erreur 2010) : les trajets qui le touchent sont sans
    route, inutile de re-découper par dichotomie. `index` : rang du point
    dans la suite demandée."""

    def __init__(self, index: int):
        super().__init__(index)
        self.index = index


# Erreur 2010 d'openrouteservice : « Could not find routable point within a
# radius of 3000.0 meters of specified coordinate 1: 6.12 45.91. » — l'entier
# est le rang du point fautif dans les coordonnées de la requête.
_ORS_UNROUTABLE_RE = re.compile(r'coordinate\s+(\d+)\s*:')
# NoSegment d'OSRM : « Could not find a matching segment for coordinate 2 »
# — le rang du point qu'aucun chemin ne rejoint dans le rayon demandé, dans
# les coordonnées de la requête (service route : tous les points y sont,
# dans l'ordre).
_OSRM_UNROUTABLE_RE = re.compile(r'coordinate\s+(\d+)')


def _throttle(provider: str) -> None:
    with _throttle_lock:
        wait = MIN_INTERVAL_S.get(provider, 1.0) - (time.monotonic() - _last_call.get(provider, -1e9))
        if wait > 0:
            time.sleep(wait)
        _last_call[provider] = time.monotonic()


def _point(p) -> tuple[float, float]:
    lon, lat = float(p[0]), float(p[1])
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        raise RoutingError('invalid')
    return lon, lat


def leg_key(a, b, server='') -> str:
    # utf-8 : identique à l'ascii pour les adresses usuelles (les clés en
    # cache ne changent pas), mais une adresse personnalisée accentuée
    # n'échoue plus en UnicodeEncodeError.
    raw = f"{server}|{a[0]:.5f},{a[1]:.5f}|{b[0]:.5f},{b[1]:.5f}"
    return hashlib.sha1(raw.encode('utf-8')).hexdigest()


# --- Fournisseurs ---------------------------------------------------------------

def _join_steps(steps) -> list:
    path = []
    for step in steps:
        for coord in (step.get('geometry') or {}).get('coordinates') or []:
            point = [round(coord[0], 6), round(coord[1], 6)]
            if not path or path[-1] != point:
                path.append(point)
    return path


def route_osrm(base_url: str, profile: str, points: list) -> list:
    """[(chemin, mètres, secondes) | None] par trajet, via un serveur OSRM
    au format FOSSGIS (`/routed-<profil>/route/v1/driving/...`)."""
    coords = ';'.join(f"{lon:.6f},{lat:.6f}" for lon, lat in points)
    url = f"{base_url.rstrip('/')}/routed-{_OSRM_PROFILES[profile]}/route/v1/driving/{coords}"
    # continue_straight=false : demi-tour permis à chaque étape. Le profil
    # voiture l'interdit par défaut — arrivé à une cache par la route, le
    # trajet suivant devait repartir droit devant et revenir par une boucle.
    # radiuses : même limite de rattachement qu'openrouteservice — sans
    # elle (défaut illimité), une étape en mer ou sur une île est rattachée
    # à n'importe quel chemin, loin de la réalité du terrain.
    params = {'overview': 'false', 'steps': 'true', 'geometries': 'geojson',
              'continue_straight': 'false',
              'radiuses': ';'.join([str(SNAP_RADIUS_M[profile])] * len(points))}
    try:
        response = _session.get(url, params=params,
                                headers={'User-Agent': USER_AGENT}, timeout=REQUEST_TIMEOUT_S)
    except requests.RequestException as exc:
        raise RoutingError('unavailable', str(exc))
    if response.status_code == 429:
        raise RoutingError('quota')
    try:
        body = response.json()
    except ValueError:
        raise RoutingError('unavailable', f'HTTP {response.status_code}')
    code = body.get('code')
    if code == 'NoSegment':
        # Le message nomme le point hors de tout chemin (« ... for
        # coordinate 1 ») : comme l'erreur 2010 d'openrouteservice, c'est
        # un verdict exploitable sans dichotomie, pas une panne — levé en
        # _UnroutablePoint, que le `call` de route_legs ne retente pas.
        match = _OSRM_UNROUTABLE_RE.search(body.get('message') or '')
        if match:
            index = int(match.group(1))
            if 0 <= index < len(points):
                raise _UnroutablePoint(index)
    if code in ('NoRoute', 'NoSegment'):
        return [None] * (len(points) - 1)
    if response.status_code != 200 or code != 'Ok' or not body.get('routes'):
        raise RoutingError('unavailable', f"HTTP {response.status_code} {code or ''}".strip())
    legs = body['routes'][0].get('legs') or []
    if len(legs) != len(points) - 1:
        raise RoutingError('unavailable', 'legs')
    out = []
    for leg in legs:
        path = _join_steps(leg.get('steps') or [])
        # Un seul point : les deux étapes se rattachent au même endroit du
        # chemin — trajet valide de longueur nulle sur le réseau, entièrement
        # marché hors chemin (le raccord de la page le reconstruit : étape,
        # point de rattachement, étape). Vide, c'est une anomalie du service.
        out.append((path, float(leg.get('distance') or 0), float(leg.get('duration') or 0)) if path else None)
    return out


def route_ors(base_url: str, key: str, profile: str, points: list) -> list:
    """Même contrat que route_osrm, via openrouteservice (v2, GeoJSON).
    Erreur 2010 dont le message nomme le point fautif : lève
    `_UnroutablePoint` avec le rang du point — un verdict, pas une panne
    (RoutingError), le découpage s'en sert sans dichotomie."""
    if not key:
        raise RoutingError('key')
    url = f"{base_url.rstrip('/')}/v2/directions/{_ORS_PROFILES[profile]}/geojson"
    with_radius = url not in _ors_radius_refused
    while True:
        payload = {'coordinates': [list(p) for p in points]}
        if with_radius:
            payload['radiuses'] = [SNAP_RADIUS_M[profile]] * len(points)
        try:
            response = _session.post(url, json=payload,
                                     headers={'Authorization': key, 'User-Agent': USER_AGENT},
                                     timeout=REQUEST_TIMEOUT_S)
        except requests.RequestException as exc:
            raise RoutingError('unavailable', str(exc))
        if response.status_code in (401, 403):
            raise RoutingError('key')
        if response.status_code == 429:
            raise RoutingError('quota')
        try:
            body = response.json()
        except ValueError:
            raise RoutingError('unavailable', f'HTTP {response.status_code}')
        error = body.get('error') if isinstance(body, dict) else None
        error_code = error.get('code') if isinstance(error, dict) else None
        # 2003 / 2004 : paramètre refusé ou au-delà des limites du serveur —
        # le rayon élargi n'y est pas permis : retenu, puis redemandé sans.
        if response.status_code != 200 and with_radius and error_code in (2003, 2004):
            _ors_radius_refused.add(url)
            with_radius = False
            continue
        break
    if response.status_code != 200:
        # 2009 : pas d'itinéraire ; 2010 : point inaccessible par la route.
        # Le message du 2010 nomme le point fautif (« ... coordinate 1: ... »)
        # : relevé dans _UnroutablePoint — verdict exploitable sans
        # dichotomie, pas une panne (ce n'est donc pas une RoutingError et
        # le `call` de route_legs ne le retente pas).
        if error_code == 2010:
            match = _ORS_UNROUTABLE_RE.search((error or {}).get('message') or '') if isinstance(error, dict) else None
            if match:
                index = int(match.group(1))
                if 0 <= index < len(points):
                    raise _UnroutablePoint(index)
        if error_code in (2009, 2010):
            return [None] * (len(points) - 1)
        raise RoutingError('unavailable', f'HTTP {response.status_code}')
    features = body.get('features') or []
    if not features:
        raise RoutingError('unavailable', 'features')
    coords = (features[0].get('geometry') or {}).get('coordinates') or []
    props = features[0].get('properties') or {}
    way_points = props.get('way_points') or []
    segments = props.get('segments') or []
    if len(way_points) != len(points) or len(segments) != len(points) - 1:
        raise RoutingError('unavailable', 'segments')
    out = []
    for i, segment in enumerate(segments):
        # Même cas dégénéré qu'OSRM : way_points confondus quand les deux
        # étapes se rattachent au même point du chemin — longueur nulle
        # valide, pas un « pas de route ».
        path = [[round(c[0], 6), round(c[1], 6)] for c in coords[way_points[i]:way_points[i + 1] + 1]]
        out.append((path, float(segment.get('distance') or 0), float(segment.get('duration') or 0))
                   if path else None)
    return out


# --- Cache et découpage -------------------------------------------------------------

def _cached(session, provider, profile, keys) -> dict:
    rows = session.query(RouteLegCache).filter(
        RouteLegCache.provider == provider, RouteLegCache.profile == profile,
        RouteLegCache.leg_key.in_(set(keys))).all() if keys else []
    return {row.leg_key: row for row in rows}


def _leg_dict(row: RouteLegCache, cached: bool) -> dict | None:
    if row.geometry is None:
        return {'path': None, 'cached': cached}
    return {'path': json.loads(row.geometry), 'distanceM': row.distance_m, 'durationS': row.duration_s,
            'cached': cached}


def _split_unroutable(call, provider: str, points: list, index: int, budget: list,
                      errors: list, deadline: float) -> tuple[list, int]:
    """(résultats par trajet, nombre d'appels) d'une suite dont le point
    `index` est inroutable, nommé par le fournisseur : les trajets qui le
    touchent sont sans route (None — verdict gardé en cache), les
    sous-suites de part et d'autre sont redemandées par `_route_chunk`,
    qui y trouve les autres verdicts, y nomme un autre point fautif ou y
    re-découpe un « pas de route » sans indice."""
    out = [_UNRESOLVED] * (len(points) - 1)
    calls = 0
    if index >= 1:
        out[index - 1] = None   # trajet points[index - 1] → points[index]
    if index <= len(points) - 2:
        out[index] = None       # trajet points[index] → points[index + 1]
    left = points[:index]
    if len(left) >= 2:
        results, sub = _route_chunk(call, provider, left, budget, errors, deadline)
        out[:index - 1] = results
        calls += sub
    right = points[index + 1:]
    if len(right) >= 2:
        results, sub = _route_chunk(call, provider, right, budget, errors, deadline)
        out[index + 1:] = results
        calls += sub
    return out, calls


def _route_chunk(call, provider: str, points: list, budget: list, errors: list,
                 deadline: float) -> tuple[list, int]:
    """(résultats par trajet, nombre d'appels) pour une suite de points.

    Quand le fournisseur répond « pas de route » pour toute la suite (OSRM
    NoRoute/NoSegment, openrouteservice 2009/2010), l'échec peut venir d'un
    seul trajet ou d'un seul point : on découpe par dichotomie jusqu'aux
    trajets isolés pour ne condamner que les vrais coupables. Un trajet
    None au sein d'une réponse « Ok » est déjà un verdict propre. Le budget
    ou le temps épuisé, la bissection s'arrête et les trajets restent
    `_UNRESOLVED` — non gardés, redemandés au prochain calcul. Une erreur
    fournisseur ne se propage pas : elle est relevée dans `errors`, les
    résultats déjà obtenus de la bissection restent écrits en cache, et le
    fournisseur probablement en panne n'est plus sollicité de la requête."""
    if budget[0] <= 0 or errors or time.monotonic() >= deadline:
        return [_UNRESOLVED] * (len(points) - 1), 0
    _throttle(provider)
    try:
        results = call(points)
    except _UnroutablePoint as exc:
        # Le point fautif est nommé : pas de dichotomie — les trajets qui le
        # touchent sont sans route, les sous-suites de part et d'autre sont
        # redemandées (récursivement : un autre point peut y être nommé).
        budget[0] -= 1
        out, sub_calls = _split_unroutable(call, provider, points, exc.index,
                                           budget, errors, deadline)
        return out, 1 + sub_calls
    except RoutingError as exc:
        errors.append(exc)
        return [_UNRESOLVED] * (len(points) - 1), 0
    budget[0] -= 1
    calls = 1
    if len(points) > 2 and all(result is None for result in results):
        mid = len(points) // 2
        left, left_calls = _route_chunk(call, provider, points[:mid + 1], budget, errors, deadline)
        right, right_calls = _route_chunk(call, provider, points[mid:], budget, errors, deadline)
        return left + right, calls + left_calls + right_calls
    return results, calls


def _validated_points(profile: str, waypoints: list) -> list:
    """Points validés d'une suite, ou RoutingError('invalid') — validation
    partagée par la forme simple et la relecture groupée."""
    if profile not in PROFILES:
        raise RoutingError('invalid')
    if not isinstance(waypoints, list) or not 2 <= len(waypoints) <= MAX_REQUEST_WAYPOINTS:
        raise RoutingError('invalid')
    try:
        return [_point(p) for p in waypoints]
    except (TypeError, ValueError, IndexError):
        raise RoutingError('invalid')


def route_legs(session, config: dict, profile: str, waypoints: list, force: bool = False,
               cache_only: bool = False) -> dict:
    """Itinéraire de chaque trajet entre `waypoints` consécutifs, pour le
    profil `profile`. Retourne {legs, provider, requested, error} : legs[i]
    vaut {path, distanceM, durationS, cached} (path null : pas de route,
    ligne droite) ou None (non calculé : fournisseur en échec, `error`).
    `cache_only` : relecture du cache seule, aucun appel au fournisseur — un
    trajet jamais calculé reste None (survol 3D, qui rejoue le parcours tel
    que la page Parcours l'a déjà calculé)."""
    provider = config.get('provider') if config.get('provider') in PROVIDERS else PROVIDER_FOSSGIS
    points = _validated_points(profile, waypoints)
    started_at = time.monotonic()
    deadline = started_at + MAX_REQUEST_DURATION_S
    if provider == PROVIDER_ORS:
        server = (config.get('ors_url') or ORS_DEFAULT_URL).rstrip('/')
    else:
        server = (config.get('fossgis_url') or FOSSGIS_DEFAULT_URL).rstrip('/')
    keys = [leg_key(points[i], points[i + 1], server) for i in range(len(points) - 1)]
    # Trajets à pied sur les sentiers (openrouteservice seulement) : profil
    # interne `hike`, qui sert aussi de clé de cache.
    if profile == 'foot' and provider == PROVIDER_ORS and config.get('foot_profile') == 'hiking':
        profile = 'hike'

    def request_call(pts):
        if provider == PROVIDER_ORS:
            return route_ors(server, config.get('ors_key') or '', profile, pts)
        return route_osrm(server, profile, pts)

    def call(pts):
        try:
            return request_call(pts)
        except RoutingError as exc:
            # Erreur passagère : une seconde chance espacée ; quota et clé
            # échouent tout de suite — insister ne changerait rien.
            if exc.code != 'unavailable':
                raise
            time.sleep(RETRY_DELAY_S.get(provider, 2.0))
            # Un appel comme un autre : compté au débit. Le délai de
            # retentative dépasse l'intervalle minimal — l'attente est nulle
            # — mais sans cette comptabilisation, l'appel suivant partait
            # moins d'une seconde après la retentative (l'intervalle était
            # mesuré depuis le premier essai).
            _throttle(provider)
            return request_call(pts)

    rows = {} if force and not cache_only else _cached(session, provider, profile, keys)
    # Un verdict « pas de route » plus vieux que NO_ROUTE_TTL_DAYS est
    # traité comme manquant : redemandé, puis réécrit à fetched_at = now.
    # Un fetched_at NULL (vieilles lignes) vaut périmé.
    stale = datetime.now() - timedelta(days=NO_ROUTE_TTL_DAYS)
    def usable(row):
        return row.geometry is not None or (row.fetched_at or datetime.min) >= stale
    hits = [rows[k] for k in keys if k in rows and usable(rows[k])]
    legs = [_leg_dict(rows[k], True) if k in rows and usable(rows[k]) else None for k in keys]
    missing = [i for i, leg in enumerate(legs) if leg is None]
    requested = 0
    error = None
    # Suites de trajets manquants, découpées en requêtes de MAX_WAYPOINTS
    # points au plus (le dernier point d'une requête ouvre la suivante).
    runs = []
    for i in ([] if cache_only else missing):
        if runs and runs[-1][-1] == i - 1 and len(runs[-1]) < MAX_WAYPOINTS - 1:
            runs[-1].append(i)
        else:
            runs.append([i])
    budget = [MAX_CALLS_PER_REQUEST]
    errors = []
    truncated = False
    for run in runs:
        if time.monotonic() >= deadline:
            truncated = True
            break
        chunk = points[run[0]:run[-1] + 2]
        results, calls = _route_chunk(call, provider, chunk, budget, errors, deadline)
        requested += calls
        now = datetime.now()
        # Lecture du verdict puis insertion sous verrou : un calcul simultané
        # du même trajet (autre onglet) met à jour la ligne plutôt que de la
        # réinsérer en violation d'unicité.
        with _cache_write_lock:
            # Les lignes déjà gardées de la suite sont relues en UNE requête
            # — une par trajet multiplierait les allers SQLite sous verrou.
            run_keys = [keys[run[0] + offset] for offset, result in enumerate(results)
                        if result is not _UNRESOLVED]
            rows = {row.leg_key: row for row in session.query(RouteLegCache).filter(
                RouteLegCache.provider == provider, RouteLegCache.profile == profile,
                RouteLegCache.leg_key.in_(run_keys)).all()} if run_keys else {}
            for offset, result in enumerate(results):
                if result is _UNRESOLVED:
                    truncated = True
                    continue
                i = run[0] + offset
                row = rows.get(keys[i])
                if row is None:
                    row = RouteLegCache(provider=provider, profile=profile, leg_key=keys[i])
                    session.add(row)
                row.geometry = json.dumps(result[0], separators=(',', ':')) if result else None
                row.distance_m = result[1] if result else None
                row.duration_s = result[2] if result else None
                row.fetched_at = now
                row.last_hit_at = now   # une ligne fraîchement calculée est demandée à l'instant
                legs[i] = _leg_dict(row, False)
            session.commit()
        if errors:
            error = errors[0].code
            break
    # Suivi de lecture : les lignes servies du cache rafraîchissent leur
    # last_hit_at — une ligne non relue depuis CACHE_PURGE_AFTER_DAYS jours
    # sera purgée au prochain démarrage. Au plus une écriture par jour et
    # par ligne : un calcul entièrement servi du cache reste sans écriture.
    now = datetime.now()
    refresh_before = now - timedelta(days=CACHE_HIT_REFRESH_DAYS)
    stale_hits = {row.id: row for row in hits
                  if (row.last_hit_at or datetime.min) < refresh_before}
    if stale_hits:
        with _cache_write_lock:
            for row in stale_hits.values():
                row.last_hit_at = now
            session.commit()
    return {'legs': legs, 'provider': provider, 'requested': requested, 'error': error,
            'truncated': truncated}


def route_legs_batch(session, config: dict, runs: list) -> dict:
    """Relecture groupée du cache : `{results}` parallèle à `runs`, chaque
    entrée étant le `legs` de `route_legs(..., cache_only=True)`. Jamais
    d'appel fournisseur — la page relit ainsi toutes les suites d'un parcours
    en une requête à l'ouverture, puis ne calcule que les trajets absents.
    Toutes les suites sont validées avant la première lecture : un élément
    invalide refuse tout le batch."""
    if not isinstance(runs, list) or len(runs) > MAX_BATCH_RUNS:
        raise RoutingError('invalid')
    waypoint_count = 0
    for run in runs:
        if not isinstance(run, dict):
            raise RoutingError('invalid')
        waypoints = run.get('waypoints')
        if isinstance(waypoints, list):
            waypoint_count += len(waypoints)
        if waypoint_count > MAX_BATCH_WAYPOINTS:
            raise RoutingError('invalid')
        # Même validation que la forme simple, partagée plutôt que recopiée.
        _validated_points(run.get('profile'), waypoints)
    results = []
    for run in runs:
        result = route_legs(session, config, run.get('profile'), run.get('waypoints'), cache_only=True)
        results.append({'legs': result['legs']})
    provider = config.get('provider') if config.get('provider') in PROVIDERS else PROVIDER_FOSSGIS
    return {'provider': provider, 'results': results}


def purge_cache(session, now: datetime | None = None) -> int:
    """Oublie les lignes non relues depuis CACHE_PURGE_AFTER_DAYS jours et
    renvoie leur nombre. Lancée au démarrage de l'application (create_app),
    pas à chaque requête. Une ligne jamais suivie (last_hit_at NULL) est
    gardée par prudence — le suivi existe depuis la migration v37, qui a
    rempli les lignes antérieures à l'instant de la migration."""
    cutoff = (now or datetime.now()) - timedelta(days=CACHE_PURGE_AFTER_DAYS)
    removed = session.query(RouteLegCache).filter(
        RouteLegCache.last_hit_at < cutoff).delete(synchronize_session=False)
    session.commit()
    return removed


def cache_stats(session) -> dict:
    """Contenu du cache, tous parcours confondus : total, et part par
    fournisseur."""
    rows = session.query(RouteLegCache.provider, func.count()).group_by(
        RouteLegCache.provider).all()
    providers = {provider: n for provider, n in rows}
    return {'count': sum(providers.values()), 'providers': providers}


def clear_cache(session) -> int:
    """Vide le cache et renvoie le nombre de trajets oubliés. Tous
    fournisseurs : chaque itinéraire sera redemandé au prochain calcul."""
    removed = session.query(RouteLegCache).delete()
    session.commit()
    return removed
