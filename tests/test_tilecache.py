"""Caches de tuiles bornés : éviction des plus anciennes au-delà de la
capacité (tilecache.py)."""
import os
import tempfile
import time
import unittest
import unittest.mock
from pathlib import Path

import tilecache


def _tile(directory: Path, name: str, size: int, age_s: float) -> Path:
    """Pose une tuile de `size` octets datée d'il y a `age_s` secondes."""
    path = directory / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)
    at = time.time() - age_s
    os.utime(path, (at, at))
    return path


class SweepTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name) / "tiles"

    def test_under_cap_is_a_noop(self):
        _tile(self.dir, "14/1/2.jpg", 1000, 10)
        self.assertIsNone(tilecache.sweep(self.dir, cap_bytes=5000))
        self.assertTrue((self.dir / "14" / "1" / "2.jpg").is_file())

    def test_missing_directory_is_a_noop(self):
        self.assertIsNone(tilecache.sweep(self.dir, cap_bytes=5000))

    def test_over_cap_evicts_oldest_first_down_to_target(self):
        # 10 tuiles de 1000 octets, la plus ancienne datant d'il y a 1000 s,
        # chacune 100 s plus récente que la précédente. Capacité 5000, cible
        # 80 % = 4000 : les six plus anciennes partent, les quatre plus
        # récentes restent.
        kept = []
        for i in range(10):
            path = _tile(self.dir, f"14/1/{i}.jpg", 1000, 1000 - i * 100)
            if i >= 6:
                kept.append(path)
        total, removed = tilecache.sweep(self.dir, cap_bytes=5000)
        self.assertEqual(total, 10_000)
        self.assertEqual(removed, 6000)
        for i in range(6):
            self.assertFalse((self.dir / "14" / "1" / f"{i}.jpg").exists(), f"tuile {i} aurait dû partir")
        for path in kept:
            self.assertTrue(path.is_file(), f"{path.name} aurait dû rester")

    def test_eviction_failure_on_one_file_does_not_abort_the_sweep(self):
        oldest = _tile(self.dir, "14/1/0.jpg", 4000, 1000)
        _tile(self.dir, "14/1/1.jpg", 4000, 100)
        real_remove = os.remove

        def refusing(path, *args, **kwargs):
            if Path(path) == oldest:
                raise PermissionError("fichier verrouillé")
            return real_remove(path, *args, **kwargs)

        with unittest.mock.patch.object(os, "remove", refusing):
            total, removed = tilecache.sweep(self.dir, cap_bytes=5000)
        # Le verrouillage n'interrompt pas la tournée : la suivante part à sa
        # place, la verrouillée reste pour la prochaine fois.
        self.assertEqual(removed, 4000)
        self.assertTrue(oldest.is_file())
        self.assertFalse((self.dir / "14" / "1" / "1.jpg").exists())

    def test_empty_directories_are_pruned_root_kept(self):
        _tile(self.dir, "14/1/0.jpg", 4000, 1000)
        _tile(self.dir, "15/2/1.jpg", 100, 10)   # récente : reste
        tilecache.sweep(self.dir, cap_bytes=500)
        self.assertFalse((self.dir / "14").exists(), "branche vidée par l'éviction")
        self.assertTrue((self.dir / "15" / "2" / "1.jpg").is_file())
        self.assertTrue(self.dir.is_dir(), "la racine du cache reste")

    def test_part_files_count_and_can_be_evicted(self):
        _tile(self.dir, "14/1/0.123.456.part", 4000, 1000)
        total, removed = tilecache.sweep(self.dir, cap_bytes=500)
        self.assertEqual((total, removed), (4000, 4000))
        self.assertFalse((self.dir / "14" / "1" / "0.123.456.part").exists())


class NoteWriteTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name) / "tiles"
        tilecache._reset_for_tests()
        self.addCleanup(tilecache._reset_for_tests)

    def test_first_write_scans_in_background_and_evicts(self):
        _tile(self.dir, "14/1/0.jpg", 4000, 1000)
        _tile(self.dir, "14/1/1.jpg", 100, 10)
        thread = tilecache.note_write(self.dir, cap_bytes=500)
        self.assertIsNotNone(thread)
        thread.join(10)
        self.assertFalse(thread.is_alive())
        self.assertFalse((self.dir / "14" / "1" / "0.jpg").is_file(), "l'ancienne tuile évincée en tâche de fond")
        self.assertTrue((self.dir / "14" / "1" / "1.jpg").is_file())

    def test_second_write_within_the_interval_is_not_scanned(self):
        first = tilecache.note_write(self.dir, cap_bytes=500)
        self.assertIsNotNone(first)
        first.join(10)
        self.assertIsNone(tilecache.note_write(self.dir, cap_bytes=500),
                          "balayage déjà fait dans la fenêtre : pas de relance")


if __name__ == "__main__":
    unittest.main()
