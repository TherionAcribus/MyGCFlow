"""Stockage des logs Geocaching — fusion, couverture, aperçu, statut.

Ne modifie que `log_collection` / `log_event` / `cache_ref` ; la table
`geocache` (My Finds) n'est lue que pour les coordonnées de repli. Règles
(docs/logs-geocaching.md) :

- un import **fusionne** : log nouveau ajouté, log connu mis à jour si la
  version entrante est au moins aussi récente (`exported_at` ; sans date
  d'export, l'ordre d'import fait foi) ; un champ absent n'efface jamais une
  valeur connue ;
- un log stocké n'est retiré que s'il entre dans une couverture complète
  déclarée par le fichier et en est absent ;
- une collection = un compte : un fichier d'un autre compte est refusé ;
- une correction manuelle de coordonnées survit à tout import ;
- aperçu et validation partagent le même calcul (`_plan`) ; seule la
  validation écrit.
"""

from __future__ import annotations

import json
import threading
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone

from flask_babel import gettext as _
from sqlalchemy import func

from log_formats import (
    SOURCE_GPX_MYFINDS, USER_CORRECTION, LogsParseResult,
    log_category,
)
from models import CacheRef, CacheWaypoint, Geocache, LogCollection, LogEvent, LogImage

COLLECTION_UID = "default"
# Type Geocaching « Didn't find it » : le scope « author » qui déclare les
# DNF du compte complets (même identifiant que DNF_TYPE_ID côté favori).
DNF_LOG_TYPE_ID = 3
# SQLite accepte 999 paramètres par requête : les IN (...) sont découpés.
_IN_CHUNK = 900
_WRITE_CHUNK = 1000
_SAMPLE = 20

# Les mutations (imports, suppression) se font sous ce verrou : l'import
# My Finds et un import de logs peuvent arriver de deux tâches différentes.
LOG_MUTATION_LOCK = threading.Lock()

_LOG_FIELDS = ("gc_code", "type_id", "log_date", "author_id", "author_name", "favorite")
# Champs requis par le contrat : toujours repris de la version retenue.
_LOG_REQUIRED = frozenset({"gc_code", "type_id", "log_date"})
_CACHE_FIELDS = ("name", "cache_type", "container", "difficulty", "terrain", "country",
                 "state", "latitude", "longitude", "corrected_latitude",
                 "corrected_longitude", "owner_id", "owner_name", "placed_date",
                 "status", "favorite_points", "found_count", "attributes")
_COORD_FIELDS = frozenset({"latitude", "longitude"})


class LogImportError(Exception):
    """Import refusé (le message est destiné à l'utilisateur)."""


class LogAccountMismatch(LogImportError):
    pass


class LogRevisionConflict(LogImportError):
    pass


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _chunks(items, size):
    items = list(items)
    for start in range(0, len(items), size):
        yield items[start:start + size]


def get_collection(session) -> LogCollection | None:
    return session.query(LogCollection).filter_by(uid=COLLECTION_UID).one_or_none()


# Origine d'une position de cache (cache_position).
POSITION_MANUAL = "manual"
POSITION_CORRECTED = "corrected"
POSITION_MYFINDS = "myfinds"
POSITION_PUBLISHED = "published"


def cache_position(ref, row):
    """(latitude, longitude, origine) d'une cache, ou None sans position.

    `ref` : fiche `cache_ref` (ou None), `row` : ligne `geocache` du My
    Finds (ou None). Dans l'ordre : position saisie dans « Caches sans
    position », coordonnées corrigées par le joueur sur geocaching.com, My
    Finds (qui porte déjà les corrigées du site au jour de l'export), puis
    coordonnées publiées de la fiche. Le My Finds passe avant les publiées :
    pour une mystery résolue, la fiche ne les donne qu'à défaut de mieux."""
    def pair(obj, lat, lon):
        if obj is None:
            return None
        values = getattr(obj, lat), getattr(obj, lon)
        return None if None in values else values

    if ref is not None and ref.coordinate_source == USER_CORRECTION:
        manual = pair(ref, "latitude", "longitude")
        if manual:
            return (*manual, POSITION_MANUAL)
    for obj, lat, lon, origin in (
            (ref, "corrected_latitude", "corrected_longitude", POSITION_CORRECTED),
            (row, "latitude", "longitude", POSITION_MYFINDS),
            (ref, "latitude", "longitude", POSITION_PUBLISHED)):
        found = pair(obj, lat, lon)
        if found:
            return (*found, origin)
    return None


def _is_newer(incoming_at, stored_at) -> bool:
    """La version entrante l'emporte-t-elle ? Sans date d'export d'un côté
    ou de l'autre, l'ordre d'import fait foi (la plus récente importée)."""
    return incoming_at is None or stored_at is None or incoming_at >= stored_at


# ---------------------------------------------------------------------------
# Plan : tout le calcul, sans écriture
# ---------------------------------------------------------------------------

@dataclass
class _Plan:
    collection: LogCollection | None
    account_user_id: int | None
    account_username: str | None
    log_inserts: list = field(default_factory=list)
    log_updates: list = field(default_factory=list)
    log_removals: list = field(default_factory=list)      # ids de lignes
    cache_inserts: list = field(default_factory=list)
    cache_updates: list = field(default_factory=list)
    # {code → waypoints} des fiches qui les remplacent (liste vide : les
    # retirer).
    waypoint_replacements: dict = field(default_factory=dict)
    # {log_id → (code, photos)} des logs dont les photos remplacent les
    # précédentes (liste vide : les retirer).
    image_replacements: dict = field(default_factory=dict)
    counts: Counter = field(default_factory=Counter)
    removed_sample: list = field(default_factory=list)
    pending_codes: int = 0


def _resolve_account(collection, meta) -> tuple:
    stored_id = collection.account_user_id if collection else None
    stored_name = collection.account_username if collection else None
    incoming_id = meta.get("account_user_id")
    incoming_name = meta.get("account_username")
    if stored_id is not None and incoming_id is not None and stored_id != incoming_id:
        raise LogAccountMismatch(_(
            "compte %(incoming)s différent de celui des logs déjà importés (%(stored)s)",
            incoming=incoming_id, stored=stored_id))
    user_id = stored_id if stored_id is not None else incoming_id
    # Un pseudo peut changer : il n'est repris que d'un fichier dont
    # l'identifiant confirme le compte (ou tant qu'aucun compte n'est connu).
    confirmed = user_id is None or (incoming_id is not None and incoming_id == user_id)
    name = incoming_name if incoming_name and confirmed else stored_name
    return user_id, name


def _existing_logs(session, collection_id, log_ids) -> dict:
    if collection_id is None:
        return {}
    columns = (LogEvent.id, LogEvent.log_id, LogEvent.source_exported_at) + tuple(
        getattr(LogEvent, f) for f in _LOG_FIELDS)
    found = {}
    for chunk in _chunks(log_ids, _IN_CHUNK):
        for row in session.query(*columns).filter(
                LogEvent.collection_id == collection_id, LogEvent.log_id.in_(chunk)):
            found[row.log_id] = row
    return found


def _existing_caches(session, collection_id, codes) -> dict:
    if collection_id is None:
        return {}
    found = {}
    for chunk in _chunks(codes, _IN_CHUNK):
        for row in session.query(CacheRef).filter(
                CacheRef.collection_id == collection_id, CacheRef.gc_code.in_(chunk)):
            found[row.gc_code] = row
    return found


def _existing_images(session, collection_id, log_ids) -> dict:
    """{log_id → photos enregistrées}, sous la forme du contrat analysé."""
    found = {}
    if collection_id is None:
        return found
    for chunk in _chunks(log_ids, _IN_CHUNK):
        for row in session.query(LogImage).filter(
                LogImage.collection_id == collection_id,
                LogImage.log_id.in_(chunk)).order_by(LogImage.id):
            found.setdefault(row.log_id, []).append({"file": row.file, "name": row.name})
    return found


def _plan_images(plan, draft, images):
    """Photos du log : celles du fichier remplacent les enregistrées."""
    if draft.images is not None and draft.images != images.get(draft.log_id, []):
        plan.image_replacements[draft.log_id] = (draft.gc_code, draft.images)


def _plan_logs(plan, parsed, existing, images, incoming_at, source, now):
    for draft in parsed.logs:
        row = existing.get(draft.log_id)
        if row is None:
            _plan_images(plan, draft, images)
            plan.counts["added"] += 1
            plan.log_inserts.append({
                "log_id": draft.log_id, "gc_code": draft.gc_code, "type_id": draft.type_id,
                "log_date": draft.log_date, "author_id": draft.author_id,
                "author_name": draft.author_name, "favorite": draft.favorite,
                "source_format": source, "source_exported_at": incoming_at,
                "imported_at": now, "updated_at": now,
            })
            continue
        changes = {}
        for name in _LOG_FIELDS:
            value = getattr(draft, name)
            if (value is not None or name in _LOG_REQUIRED) and value != getattr(row, name):
                changes[name] = value
        newer = _is_newer(incoming_at, row.source_exported_at)
        if changes and not newer:
            plan.counts["stale"] += 1
            continue
        if newer:
            _plan_images(plan, draft, images)
        if changes:
            plan.counts["updated"] += 1
        else:
            plan.counts["unchanged"] += 1
            # Version confirmée par un export plus récent : on retient sa
            # date, sinon un export intermédiaire plus ancien l'écraserait.
            if incoming_at is None or (row.source_exported_at is not None
                                       and incoming_at <= row.source_exported_at):
                continue
        plan.log_updates.append({"id": row.id, **changes, "source_format": source,
                                 "source_exported_at": incoming_at, "updated_at": now})


def _plan_removals(plan, session, collection_id, parsed):
    scopes = parsed.meta.get("coverage") or []
    if collection_id is None or not scopes:
        return
    in_file = {d.log_id for d in parsed.logs}
    removed = set()
    for scope in scopes:
        query = session.query(LogEvent.id, LogEvent.log_id, LogEvent.gc_code, LogEvent.type_id,
                              LogEvent.log_date, LogEvent.author_id,
                              LogEvent.author_name).filter(
            LogEvent.collection_id == collection_id)
        if scope.kind == "author":
            query = query.filter(LogEvent.author_id == scope.author_id)
        if scope.type_ids is not None:
            query = query.filter(LogEvent.type_id.in_(sorted(scope.type_ids)))
        if scope.since is not None:
            query = query.filter(LogEvent.log_date >= scope.since)
        if scope.kind == "caches":
            rows = []
            for chunk in _chunks(sorted(scope.gc_codes), _IN_CHUNK):
                rows.extend(query.filter(LogEvent.gc_code.in_(chunk)))
        else:
            rows = query.all()
        for row in rows:
            if row.log_id in in_file or row.id in removed:
                continue
            removed.add(row.id)
            if len(plan.removed_sample) < _SAMPLE:
                plan.removed_sample.append({
                    "log_id": row.log_id, "gc_code": row.gc_code, "type_id": row.type_id,
                    "date": row.log_date.isoformat(), "author": row.author_name})
    plan.log_removals = sorted(removed)
    plan.counts["removed"] = len(removed)


def _existing_waypoints(session, collection_id, codes) -> dict:
    """{code → waypoints enregistrés}, sous la forme du contrat analysé."""
    found = {}
    if collection_id is None:
        return found
    for chunk in _chunks(codes, _IN_CHUNK):
        for w in session.query(CacheWaypoint).filter(
                CacheWaypoint.collection_id == collection_id,
                CacheWaypoint.gc_code.in_(chunk)).order_by(CacheWaypoint.id):
            found.setdefault(w.gc_code, []).append(
                {"kind": w.kind, "name": w.name, "latitude": w.latitude, "longitude": w.longitude})
    return found


def _plan_caches(plan, parsed, existing, waypoints, incoming_at, source, now):
    for draft in parsed.caches:
        row = existing.get(draft.gc_code)
        values = {name: getattr(draft, name) for name in _CACHE_FIELDS}
        # Waypoints : ceux de la fiche remplacent les précédents ; un
        # changement compte comme une mise à jour de la fiche.
        new_waypoints = draft.waypoints is not None and draft.waypoints != waypoints.get(draft.gc_code, [])
        if new_waypoints:
            plan.waypoint_replacements[draft.gc_code] = draft.waypoints
        if row is None:
            plan.counts["caches_added"] += 1
            plan.cache_inserts.append({
                "gc_code": draft.gc_code, **values,
                "coordinate_source": source if draft.latitude is not None else None,
                "status_at": incoming_at if draft.status else None,
                "source_format": source, "source_exported_at": incoming_at,
                "imported_at": now, "updated_at": now,
            })
            continue
        protected = row.coordinate_source == USER_CORRECTION
        changes = {}
        for name, value in values.items():
            if value is None or (protected and name in _COORD_FIELDS):
                continue
            if value != getattr(row, name):
                changes[name] = value
        if not changes and not new_waypoints:
            plan.counts["caches_unchanged"] += 1
            continue
        if not _is_newer(incoming_at, row.source_exported_at):
            plan.waypoint_replacements.pop(draft.gc_code, None)
            plan.counts["caches_stale"] += 1
            continue
        if "latitude" in changes or "longitude" in changes:
            changes["coordinate_source"] = source
        if "status" in changes:
            changes["status_at"] = incoming_at
        plan.counts["caches_updated"] += 1
        plan.cache_updates.append({"id": row.id, **changes, "source_format": source,
                                   "source_exported_at": incoming_at, "updated_at": now})


def _codes_with_coordinates(session, collection_id, codes) -> set:
    """Codes placés par une fiche `cache_ref` ou par une trouvaille My Finds."""
    found = set()
    for chunk in _chunks(codes, _IN_CHUNK):
        if collection_id is not None:
            found.update(code for (code,) in session.query(CacheRef.gc_code).filter(
                CacheRef.collection_id == collection_id, CacheRef.gc_code.in_(chunk),
                CacheRef.latitude.isnot(None), CacheRef.longitude.isnot(None)))
        found.update(code for (code,) in session.query(Geocache.gc_code).filter(
            Geocache.gc_code.in_(chunk),
            Geocache.latitude.isnot(None), Geocache.longitude.isnot(None)))
    return found


def _plan(session, parsed: LogsParseResult) -> _Plan:
    if not parsed.ok:
        raise LogImportError(_("import refusé : le fichier a des erreurs structurelles"))
    meta = parsed.meta
    collection = get_collection(session)
    collection_id = collection.id if collection else None
    user_id, username = _resolve_account(collection, meta)
    plan = _Plan(collection=collection, account_user_id=user_id, account_username=username)
    incoming_at = meta.get("exported_at")
    source = meta.get("source")
    now = _utcnow()

    log_ids = [d.log_id for d in parsed.logs]
    _plan_logs(plan, parsed, _existing_logs(session, collection_id, log_ids),
               _existing_images(session, collection_id,
                                [d.log_id for d in parsed.logs if d.images is not None]),
               incoming_at, source, now)
    _plan_removals(plan, session, collection_id, parsed)
    codes = [d.gc_code for d in parsed.caches]
    _plan_caches(plan, parsed, _existing_caches(session, collection_id, codes),
                 _existing_waypoints(session, collection_id,
                                     [d.gc_code for d in parsed.caches if d.waypoints is not None]),
                 incoming_at, source, now)

    file_codes = {d.gc_code for d in parsed.logs}
    placed = {d.gc_code for d in parsed.caches if d.latitude is not None}
    plan.pending_codes = len(file_codes - placed
                             - _codes_with_coordinates(session, collection_id, file_codes - placed))
    return plan


def _summary(plan: _Plan, parsed: LogsParseResult) -> dict:
    counts = plan.counts
    categories = {"mine": Counter(), "others": Counter()}
    unknown = Counter()
    for draft in parsed.logs:
        category = log_category(draft.type_id)
        if category == "other":
            unknown[draft.type_id] += 1
        who = "mine" if plan.account_user_id is not None \
            and draft.author_id == plan.account_user_id else "others"
        categories[who][category] += 1
    exported_at = parsed.meta.get("exported_at")
    return {
        "source": parsed.meta.get("source"),
        "generator": parsed.meta.get("generator"),
        # None = fichier non daté : il écrase les versions enregistrées
        # plutôt que d'être ignoré en cas de conflit — l'aperçu l'annonce.
        "exported_at": exported_at.isoformat() if exported_at else None,
        "account": {"user_id": plan.account_user_id, "username": plan.account_username},
        "logs_in_file": len(parsed.logs),
        "added": counts["added"], "updated": counts["updated"],
        "unchanged": counts["unchanged"], "stale": counts["stale"],
        "removed": counts["removed"], "removed_sample": plan.removed_sample,
        "caches_in_file": len(parsed.caches),
        "caches_added": counts["caches_added"], "caches_updated": counts["caches_updated"],
        "caches_unchanged": counts["caches_unchanged"], "caches_stale": counts["caches_stale"],
        "rejected": len(parsed.rejected), "rejected_reasons": parsed.rejected_counts(),
        "duplicates": parsed.duplicates,
        "warnings": parsed.warning_counts(),
        "unknown_types": {str(k): v for k, v in sorted(unknown.items())},
        "categories": {who: dict(c) for who, c in categories.items()},
        "coverage": len(parsed.meta.get("coverage") or []),
        "pending_coordinates": plan.pending_codes,
        # Bilan d'une collecte de parcours (page Parcours) : fiches aux
        # coordonnées corrigées et PF donnés par le joueur dans le fichier.
        "caches_corrected": sum(1 for c in parsed.caches if c.corrected_latitude is not None),
        "favorites_mine": sum(1 for d in parsed.logs if d.favorite is True
                              and plan.account_user_id is not None
                              and d.author_id == plan.account_user_id),
        "parkings": sum(1 for c in parsed.caches for w in (c.waypoints or []) if w["kind"] == "parking"),
        # Fiches dont les compteurs (trouvailles, PF) ont été lus : 0 sur
        # une collecte qui devait en porter = sélecteurs de la fiche cassés
        # côté favori — visible dans le bilan au lieu d'un silence console.
        "facts_count": sum(1 for c in parsed.caches
                         if c.found_count is not None or c.favorite_points is not None),
        # Fiches portant au moins un attribut : même rôle (une fiche sans
        # attribut est courante, toutes sans attribut ne l'est pas).
        "attributes_count": sum(1 for c in parsed.caches if c.attributes not in (None, "[]")),
        # Photos jointes aux logs du joueur (collecte de parcours qui les
        # demande) : seulement leurs noms, téléchargées par la page Parcours.
        "log_photos": sum(len(d.images or []) for d in parsed.logs
                          if plan.account_user_id is not None
                          and d.author_id == plan.account_user_id),
    }


# ---------------------------------------------------------------------------
# Aperçu, validation
# ---------------------------------------------------------------------------

def preview_logs(session, parsed: LogsParseResult) -> dict:
    """Ce que ferait l'import, sans rien écrire."""
    plan = _plan(session, parsed)
    summary = _summary(plan, parsed)
    summary["collection_revision"] = plan.collection.revision if plan.collection else 0
    return summary


def _execute(session, plan: _Plan) -> LogCollection:
    collection = plan.collection
    if collection is None:
        collection = LogCollection(uid=COLLECTION_UID, revision=0, created_at=_utcnow())
        session.add(collection)
        session.flush()
    collection.account_user_id = plan.account_user_id
    collection.account_username = plan.account_username
    for chunk in _chunks(plan.log_removals, _IN_CHUNK):
        session.query(LogEvent).filter(LogEvent.id.in_(chunk)).delete(synchronize_session=False)
    for rows in _chunks(plan.log_updates, _WRITE_CHUNK):
        session.bulk_update_mappings(LogEvent, rows)
    for rows in _chunks(plan.log_inserts, _WRITE_CHUNK):
        session.bulk_insert_mappings(LogEvent, [{**r, "collection_id": collection.id} for r in rows])
    for rows in _chunks(plan.cache_updates, _WRITE_CHUNK):
        session.bulk_update_mappings(CacheRef, rows)
    for rows in _chunks(plan.cache_inserts, _WRITE_CHUNK):
        session.bulk_insert_mappings(CacheRef, [{**r, "collection_id": collection.id} for r in rows])
    for chunk in _chunks(sorted(plan.waypoint_replacements), _IN_CHUNK):
        session.query(CacheWaypoint).filter(
            CacheWaypoint.collection_id == collection.id,
            CacheWaypoint.gc_code.in_(chunk)).delete(synchronize_session=False)
    waypoints = [{**w, "collection_id": collection.id, "gc_code": code}
                 for code, items in plan.waypoint_replacements.items() for w in items]
    for rows in _chunks(waypoints, _WRITE_CHUNK):
        session.bulk_insert_mappings(CacheWaypoint, rows)
    for chunk in _chunks(sorted(plan.image_replacements), _IN_CHUNK):
        session.query(LogImage).filter(
            LogImage.collection_id == collection.id,
            LogImage.log_id.in_(chunk)).delete(synchronize_session=False)
    images = [{**image, "collection_id": collection.id, "log_id": log_id, "gc_code": code}
              for log_id, (code, items) in plan.image_replacements.items() for image in items]
    for rows in _chunks(images, _WRITE_CHUNK):
        session.bulk_insert_mappings(LogImage, rows)
    if plan.log_removals:
        # Photos des logs retirés (couverture complète) : elles n'ont plus
        # de log auquel se rattacher.
        kept = session.query(LogEvent.log_id).filter(LogEvent.collection_id == collection.id)
        session.query(LogImage).filter(
            LogImage.collection_id == collection.id,
            LogImage.log_id.not_in(kept)).delete(synchronize_session=False)
    collection.revision = (collection.revision or 0) + 1
    collection.last_import_at = _utcnow()
    return collection


def _slim_for_storage(summary: dict) -> dict:
    slim = dict(summary)
    for key in ("rejected_reasons", "warnings"):
        items = slim.get(key) or []
        if len(items) > 50:
            slim[key] = items[:50] + [{"truncated": len(items) - 50}]
    return slim


def commit_logs(session, parsed: LogsParseResult, expected_revision=None) -> dict:
    """Applique un import. `expected_revision` : celle vue à l'aperçu — un
    import intervenu entre-temps rend l'aperçu caduc."""
    with LOG_MUTATION_LOCK:
        try:
            plan = _plan(session, parsed)
            current = plan.collection.revision if plan.collection else 0
            if expected_revision is not None and expected_revision != current:
                raise LogRevisionConflict(_("les logs ont changé depuis l'aperçu : relancez-le"))
            summary = _summary(plan, parsed)
            collection = _execute(session, plan)
            _advance_dnf_horizon(collection, parsed)
            _advance_caches_horizon(collection, parsed)
            summary["collection_revision"] = collection.revision
            collection.last_import_summary = json.dumps(_slim_for_storage(summary), default=str)
            session.commit()
        except Exception:
            session.rollback()
            raise
    summary["success"] = True
    summary["status"] = collection_status(session)
    return summary


def merge_myfinds_logs(session, parsed: LogsParseResult) -> dict:
    """Fusionne les logs collectés par l'import My Finds. Un My Finds d'un
    autre compte que celui des logs déjà importés est ignoré, sans erreur :
    l'import des trouvailles, lui, a déjà réussi."""
    if parsed.meta.get("source") != SOURCE_GPX_MYFINDS:
        raise ValueError("merge_myfinds_logs attend des logs My Finds")
    if not parsed.logs:
        # Rien d'exploitable (logs sans identifiant…) : ni collection vide
        # créée, ni révision changée.
        return {"success": False, "skipped": "no_logs", "rejected": len(parsed.rejected)}
    try:
        return commit_logs(session, parsed)
    except LogAccountMismatch as exc:
        return {"success": False, "skipped": "account_mismatch", "reason": str(exc)}


# ---------------------------------------------------------------------------
# Statut, suppression
# ---------------------------------------------------------------------------

def _last_import_info(collection) -> dict | None:
    """Bilan allégé du dernier import pour la carte « Mes logs » : date et
    compteurs principaux du résumé persisté — assez pour « dois-je
    réimporter ? », sans les échantillons ni les raisons de rejet."""
    if not collection.last_import_at:
        return None
    info = {"at": collection.last_import_at.isoformat()}
    if collection.last_import_summary:
        try:
            stored = json.loads(collection.last_import_summary)
        except (ValueError, TypeError):
            stored = {}
        for key in ("added", "updated", "removed", "source", "generator"):
            if stored.get(key) is not None:
                info[key] = stored[key]
    return info


def collection_status(session) -> dict:
    collection = get_collection(session)
    if collection is None:
        return {"exists": False, "logs": 0, "mine": 0, "mine_by_category": {}, "caches": 0,
                "pending_coordinates": 0, "revision": 0, "account": None, "last_import": None}
    cid = collection.id
    total = session.query(LogEvent.id).filter(LogEvent.collection_id == cid).count()
    mine_by_category = Counter()
    if collection.account_user_id is not None:
        for type_id, n in session.query(LogEvent.type_id, func.count(LogEvent.id)).filter(
                LogEvent.collection_id == cid,
                LogEvent.author_id == collection.account_user_id).group_by(LogEvent.type_id):
            mine_by_category[log_category(type_id)] += n
    codes = {code for (code,) in session.query(LogEvent.gc_code).filter(
        LogEvent.collection_id == cid).distinct()}
    return {
        "exists": True,
        "account": {"user_id": collection.account_user_id,
                    "username": collection.account_username},
        "revision": collection.revision,
        "last_import_at": collection.last_import_at.isoformat() if collection.last_import_at else None,
        "last_import": _last_import_info(collection),
        "logs": total,
        "mine": sum(mine_by_category.values()),
        "mine_by_category": dict(mine_by_category),
        "caches": session.query(CacheRef.id).filter(CacheRef.collection_id == cid).count(),
        "pending_coordinates": len(codes - _codes_with_coordinates(session, cid, codes)),
    }


def pending_caches(session, limit=20, offset=0) -> dict:
    """Caches des logs sans position connue, pour la modale de complétion :
    code, métadonnées de fiche quand elles existent, volume de logs et DNF
    du compte (ce sont eux qui attendent un point sur la carte)."""
    collection = get_collection(session)
    if collection is None:
        return {"items": [], "total": 0}
    cid = collection.id
    codes = {code for (code,) in session.query(LogEvent.gc_code).filter(
        LogEvent.collection_id == cid).distinct()}
    missing = sorted(codes - _codes_with_coordinates(session, cid, codes))
    total = len(missing)
    page = missing[offset:offset + limit]
    items = []
    if page:
        refs = {r.gc_code: r for r in session.query(CacheRef).filter(
            CacheRef.collection_id == cid, CacheRef.gc_code.in_(page))}
        logs_count = dict(session.query(LogEvent.gc_code, func.count(LogEvent.id)).filter(
            LogEvent.collection_id == cid, LogEvent.gc_code.in_(page)).group_by(LogEvent.gc_code))
        me = collection.account_user_id
        mine = Counter()
        if me is not None:
            for code, type_id, n in session.query(
                    LogEvent.gc_code, LogEvent.type_id, func.count(LogEvent.id)).filter(
                    LogEvent.collection_id == cid, LogEvent.gc_code.in_(page),
                    LogEvent.author_id == me).group_by(LogEvent.gc_code, LogEvent.type_id):
                if log_category(type_id) == "dnf":
                    mine[code] += n
        for code in page:
            ref = refs.get(code)
            items.append({
                "gc_code": code,
                "name": ref.name if ref else None,
                "cache_type": ref.cache_type if ref else None,
                "owner_name": ref.owner_name if ref else None,
                "logs": logs_count.get(code, 0),
                "dnf": mine.get(code, 0),
            })
    return {"items": items, "total": total}


def resolve_cache_coordinates(session, gc_code, latitude, longitude) -> bool:
    """Position manuelle d'une cache (modale de complétion). La fiche est
    créée si la cache n'a que des logs ; `user_correction` la protège de
    tout import ultérieur, même déclaré complet. Faux si le code n'est
    connu ni d'un log ni d'une fiche — rien à corriger alors."""
    collection = get_collection(session)
    if collection is None:
        return False
    with LOG_MUTATION_LOCK:
        try:
            row = session.query(CacheRef).filter_by(
                collection_id=collection.id, gc_code=gc_code).one_or_none()
            known = row is not None or session.query(LogEvent.id).filter(
                LogEvent.collection_id == collection.id,
                LogEvent.gc_code == gc_code).first() is not None
            if not known:
                session.rollback()
                return False
            now = _utcnow()
            if row is None:
                row = CacheRef(collection_id=collection.id, gc_code=gc_code,
                               source_format=USER_CORRECTION, imported_at=now)
                session.add(row)
            row.latitude = latitude
            row.longitude = longitude
            row.coordinate_source = USER_CORRECTION
            row.updated_at = now
            collection.revision = (collection.revision or 0) + 1
            session.commit()
        except Exception:
            session.rollback()
            raise
    return True


def _advance_dnf_horizon(collection, parsed: LogsParseResult) -> None:
    """Fait avancer `dnf_covered_at` quand l'export déclare les DNF du
    compte couverts en entier (scope « author » incluant le type DNF, les
    scopes bornés par `since` comptent : la fenêtre since→exported_at est
    couverte) et porte une date d'export. Une collecte réduite aux caches
    posées ne porte pas ce scope — l'horizon ne bouge pas : sinon la
    collecte incrémentale suivante sauterait les DNF parus entre-temps."""
    exported_at = parsed.meta.get("exported_at")
    if exported_at is None:
        return
    for scope in parsed.meta.get("coverage") or []:
        if (scope.kind == "author" and scope.type_ids
                and DNF_LOG_TYPE_ID in scope.type_ids):
            if collection.dnf_covered_at is None \
                    or exported_at > collection.dnf_covered_at:
                collection.dnf_covered_at = exported_at
            return


def _advance_caches_horizon(collection, parsed: LogsParseResult) -> None:
    """Fait avancer `caches_covered_at` quand l'export déclare une couverture
    « caches » (des fiches relues en entier) et porte une date d'export —
    horizon de la date de fin de la page Mes poses : une recollecte des
    fiches prolonge la chronologie même sans changement de statut, ce que
    `cache_ref.status_at` ne peut pas dire (il ne bouge qu'au changement).
    Un GPX My Finds ne déclare pas ce scope — il ne relit pas les caches
    posées et ne doit pas prolonger la chronologie."""
    exported_at = parsed.meta.get("exported_at")
    if exported_at is None:
        return
    for scope in parsed.meta.get("coverage") or []:
        if scope.kind == "caches":
            if collection.caches_covered_at is None \
                    or exported_at > collection.caches_covered_at:
                collection.caches_covered_at = exported_at
            return


def collection_since(session):
    """Horizon de connaissance du site pour le favori : date du dernier
    `exported_at` d'un export à couverture DNF complète
    (`dnf_covered_at`, alimenté par `_advance_dnf_horizon` à l'import).
    Les GPX et les collectes réduites aux caches posées ne comptent pas :
    les uns ne portent pas les DNF hors caches trouvées, les autres ne
    disent rien des DNF. None tant qu'aucun export à couverture DNF n'a
    été importé — la prochaine collecte est alors complète."""
    collection = get_collection(session)
    if collection is None or collection.dnf_covered_at is None:
        return None
    return collection.dnf_covered_at.date()


def reset_dnf_horizon(session) -> None:
    """Oublie l'horizon des DNF : les collectes repartent en entier jusqu'au
    prochain export qui déclare la liste des DNF lue en entier. Appelé par
    « Forcer une collecte complète » — le drapeau à usage unique ne
    suffisait pas : une collecte complète qui ne pouvait pas se déclarer
    complète laissait la suivante repartir de l'ancien horizon, peut-être
    faux (posé par un export qui annonçait « 0 DNF, liste complète »)."""
    with LOG_MUTATION_LOCK:
        collection = get_collection(session)
        if collection is None or collection.dnf_covered_at is None:
            return
        try:
            collection.dnf_covered_at = None
            session.commit()
        except Exception:
            session.rollback()
            raise


def clear_logs(session) -> dict:
    """Supprime tous les logs, fiches et le compte associé (changement de compte)."""
    with LOG_MUTATION_LOCK:
        try:
            removed = session.query(LogEvent).delete(synchronize_session=False)
            session.query(CacheWaypoint).delete(synchronize_session=False)
            session.query(LogImage).delete(synchronize_session=False)
            caches = session.query(CacheRef).delete(synchronize_session=False)
            session.query(LogCollection).delete(synchronize_session=False)
            session.commit()
        except Exception:
            session.rollback()
            raise
    return {"success": True, "removed_logs": removed, "removed_caches": caches}
