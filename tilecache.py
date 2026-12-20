"""Caches de tuiles bornés (survol3d_tiles/, elevation_tiles/) : au-delà de
la capacité, les fichiers les plus anciens partent — une tuile évincée est
simplement retéléchargée si elle est demandée à nouveau, et son écriture
fraîche la fait alors rentrer dans les récentes. Pas de véritable LRU au
contact (toucher chaque tuile lue doublerait les écritures disque) : la
date d'écriture suffit, l'usage la corrige de lui-même.

Le balayage d'un cache de plusieurs milliers de fichiers prend des secondes
sur Windows : jamais dans la requête — `note_write` le lance en tâche de
fond, au plus une fois par cache et par fenêtre (SCAN_INTERVAL_S), et seul
`sweep` (synchrone, testable) sait ce qu'il fait.
"""
import os
import threading
import time
from pathlib import Path

SCAN_INTERVAL_S = 10 * 60   # un balayage par cache au plus toutes les 10 min
TARGET_RATIO = 0.8          # vidé jusque sous 80 % de la capacité : pas de battement

_lock = threading.Lock()
_scanned_at: dict[str, float] = {}
_scanning: set[str] = set()


def sweep(directory, cap_bytes: int):
    """Évince les fichiers les plus anciens de `directory` tant que le total
    dépasse 80 % de `cap_bytes`. Renvoie None sous la capacité (rien touché),
    sinon (total avant, octets supprimés)."""
    directory = Path(directory)
    entries = []
    total = 0
    for root, _dirs, files in os.walk(directory):
        for name in files:
            path = Path(root) / name
            try:
                stat = path.stat()
            except OSError:
                continue   # partie ou en cours d'écriture : ignorée
            entries.append((stat.st_mtime, stat.st_size, path))
            total += stat.st_size
    if total <= cap_bytes:
        return None
    target = int(cap_bytes * TARGET_RATIO)
    entries.sort()   # plus anciennes d'abord
    removed = 0
    for _mtime, size, path in entries:
        if total - removed <= target:
            break
        try:
            os.remove(path)
            removed += size
        except OSError:
            pass   # verrouillée ou déjà partie (autre processus) : tant pis
    _prune_empty_dirs(directory)
    return total, removed


def note_write(directory, cap_bytes: int):
    """Une tuile vient d'être écrite : lance le balayage en tâche de fond si
    la fenêtre le permet. Renvoie le fil lancé (tests), None sinon."""
    key = str(Path(directory))
    now = time.monotonic()
    with _lock:
        if key in _scanning:
            return None
        last = _scanned_at.get(key)
        if last is not None and now - last < SCAN_INTERVAL_S:
            return None
        _scanned_at[key] = now
        _scanning.add(key)
    thread = threading.Thread(target=_sweep_guarded, args=(Path(directory), cap_bytes, key), daemon=True)
    thread.start()
    return thread


def _sweep_guarded(directory, cap_bytes, key):
    try:
        sweep(directory, cap_bytes)
    except OSError:
        pass   # cache facultatif : un balayage manqué ne casse rien
    finally:
        with _lock:
            _scanning.discard(key)


def _prune_empty_dirs(directory: Path):
    """Branches vidées par l'éviction, de la plus profonde à la racine —
    jamais la racine elle-même."""
    for root, dirs, files in os.walk(directory, topdown=False):
        if Path(root) == directory:
            continue
        if not dirs and not files or not os.listdir(root):
            try:
                os.rmdir(root)
            except OSError:
                pass


def _reset_for_tests():
    with _lock:
        _scanned_at.clear()
        _scanning.clear()
