#!/usr/bin/env python3
"""Export des entrées complètes de parcours réels pour le banc du pipeline
`rebuild` (tools/parcours_rebuild_bench.mjs).

Complément de tools/parcours_bench_export.py (qui n'exporte que les journées,
sans parcours) : ici, le JSON est exactement ce que la page reçoit de
GET /api/parcours/<id>/inputs (parcours_dataset.build_inputs) — journées,
ajustements, lieux, photos, traces GPS, tracés prévus — plus le contenu du
cache d'itinéraires serveur (route_leg_cache), pour rejouer le pipeline avec
les durées réelles comme dans rebuild() de static/js/parcours_data.js.

La base est COPIÉE dans un dossier temporaire avant ouverture : la migration
de schéma ne touche jamais la vraie base.

Usage :
    python tools/parcours_rebuild_bench_export.py --out parcours-inputs.json \\
        [--db instance/geocaching.db] [--parcours 1,2,3]

Le JSON contient des positions et des noms de caches : à garder hors du
dépôt (dossier temporaire).
"""

import argparse
import json
import os
import shutil
import sys
import tempfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
# Préférences et thèmes : jamais ceux de l'utilisateur.
os.environ.setdefault("MYGCFLOW_CONFIG_DIR", tempfile.mkdtemp(prefix="mygcflow-bench-config-"))

import parcours_dataset  # noqa: E402
from app import create_app  # noqa: E402
from extensions import db  # noqa: E402
from models import Parcours, RouteLegCache  # noqa: E402


def route_cache_entries() -> list:
    """Contenu du cache d'itinéraires serveur : [{profile, key, path,
    distanceM, durationS}] — la clé est celle de la requête
    (« from>to@lon,lat>lon,lat »), comme la clé de cache de la page sans le
    préfixe de profil."""
    rows = []
    for row in db.session.query(RouteLegCache).all():
        rows.append({
            'profile': row.profile,
            'key': row.leg_key,
            'path': json.loads(row.geometry) if row.geometry else None,
            'distanceM': row.distance_m,
            'durationS': row.duration_s,
        })
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--db", default=str(ROOT / "instance" / "geocaching.db"))
    parser.add_argument("--parcours", default=None, help="ids séparés par des virgules (défaut : tous)")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    workdir = Path(tempfile.mkdtemp(prefix="mygcflow-bench-db-"))
    copy = workdir / "geocaching.db"
    shutil.copy2(args.db, copy)
    app = create_app({"SQLALCHEMY_DATABASE_URI": f"sqlite:///{copy.as_posix()}"})
    with app.app_context():
        query = db.session.query(Parcours).order_by(Parcours.id)
        if args.parcours:
            ids = [int(x) for x in args.parcours.split(",") if x.strip()]
            query = query.filter(Parcours.id.in_(ids))
        parcours = []
        for row in query.all():
            payload = parcours_dataset.build_inputs(db.session, row.id)
            parcours.append(payload)
            days = payload.get('days') or []
            stops = sum(len(day.get('stops') or []) for day in days)
            print(f"parcours {row.id} « {row.name} » : {len(days)} journées, {stops} étapes, "
                  f"{len(payload.get('photos') or [])} photos, {len(payload.get('tracks') or [])} traces, "
                  f"{len(payload.get('planned') or [])} tracés prévus, "
                  f"{len(payload.get('overrides') or [])} ajustements, {len(payload.get('places') or [])} lieux")
        out = {
            'parcours': parcours,
            'routeCache': route_cache_entries(),
            'exportedAt': date.today().isoformat(),
        }
        Path(args.out).write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
        print(f"{len(parcours)} parcours, {len(out['routeCache'])} itinéraires en cache → {args.out}")


if __name__ == "__main__":
    main()
