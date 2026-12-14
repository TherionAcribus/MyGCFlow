import json
import shutil
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import settings_manager
from settings_manager import CorruptProfileError, SettingsManager, atomic_write, backup_path


class AtomicWriteTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="mygcflow-atomic-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.path = self.tmp / "x.json"

    def _leftover_tmp_files(self):
        return list(self.tmp.glob("*.tmp"))

    def test_concurrent_writes_of_the_same_file_all_succeed(self):
        # Avec un temporaire au nom fixe, deux écritures simultanées se
        # déplaçaient mutuellement leur fichier (FileNotFoundError).
        errors = []

        def write(i):
            try:
                for _ in range(20):
                    atomic_write(self.path, f'{{"i": {i}}}')
            except Exception as exc:  # pragma: no cover - rapporté ci-dessous
                errors.append(exc)

        threads = [threading.Thread(target=write, args=(i,)) for i in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(errors, [])
        self.assertEqual(self._leftover_tmp_files(), [])
        self.assertIn('"i":', self.path.read_text(encoding="utf-8"))

    def test_a_transient_permission_error_is_retried(self):
        real_replace = settings_manager.os.replace
        calls = []

        def flaky_replace(src, dst):
            calls.append(dst)
            if len(calls) < 3:
                raise PermissionError("fichier ouvert ailleurs")
            return real_replace(src, dst)

        with mock.patch.object(settings_manager.os, "replace", flaky_replace), \
                mock.patch.object(settings_manager, "_REPLACE_RETRY_DELAY_S", 0):
            atomic_write(self.path, "{}")

        self.assertEqual(len(calls), 3)
        self.assertEqual(self.path.read_text(encoding="utf-8"), "{}")
        self.assertEqual(self._leftover_tmp_files(), [])

    def test_a_failed_write_leaves_no_temporary_file(self):
        with mock.patch.object(settings_manager.os, "replace", side_effect=PermissionError("verrouillé")), \
                mock.patch.object(settings_manager, "_REPLACE_RETRY_DELAY_S", 0):
            with self.assertRaises(PermissionError):
                atomic_write(self.path, "{}")
        self.assertEqual(self._leftover_tmp_files(), [])


class ProfileFilesCleanupTests(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-profile-storage-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        for name, value in {
            "CONFIG_DIR": tmp,
            "PROFILES_DIR": tmp / "profiles",
            "SETTINGS_PATH": tmp / "settings.json",
        }.items():
            patcher = mock.patch.object(settings_manager, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        settings_manager.write_json(settings_manager.SETTINGS_PATH, {
            "examples_seeded": True,
            "examples_version": settings_manager.EXAMPLES_VERSION,
        })
        self.manager = SettingsManager()
        self.profiles_dir = tmp / "profiles"

    def _saved_twice(self, name):
        # Deux écritures : la seconde laisse un .bak de la première.
        prof = self.manager.create_profile(name)
        self.manager.save_profile(prof)
        path = self.profiles_dir / f"{name}.json"
        self.assertTrue(backup_path(path).exists())
        return path

    def test_delete_removes_the_backup_too(self):
        path = self._saved_twice("Alpha")
        self.manager.delete_profile("Alpha")
        self.assertFalse(path.exists())
        self.assertFalse(backup_path(path).exists())

    def test_rename_removes_the_backup_of_the_old_file(self):
        old = self._saved_twice("Alpha")
        self.manager.rename_profile("Alpha", "Beta")
        self.assertFalse(old.exists())
        self.assertFalse(backup_path(old).exists())
        self.assertTrue((self.profiles_dir / "Beta.json").exists())

    def test_concurrent_creations_of_the_same_name_create_a_single_profile(self):
        # Vérifier que le nom est libre puis écrire se fait verrou tenu : sans
        # cela, les deux requêtes voyaient le nom libre et la seconde écrasait
        # la première (uid différent, même fichier).
        results, errors = [], []

        def create():
            try:
                results.append(self.manager.create_profile("Gamma"))
            except ValueError as exc:
                errors.append(exc)

        threads = [threading.Thread(target=create) for _ in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(len(results), 1)
        self.assertEqual(len(errors), 5)
        self.assertEqual(self.manager.load_profile("Gamma").uid, results[0].uid)


class CorruptJsonRecoveryTests(unittest.TestCase):
    """Un fichier de préférences corrompu ne doit pas tout faire perdre.

    settings.json et les fichiers de thèmes sont éditables à la main : une
    faute de frappe ne doit effacer ni les préférences (la copie `.bak` est
    restaurée) ni la preuve (le contenu corrompu est conservé sous
    `<nom>.corrupt`), et le `.bak` ne doit jamais être recopié par-dessus la
    dernière copie valide.
    """

    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-corrupt-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        for name, value in {
            "CONFIG_DIR": tmp,
            "PROFILES_DIR": tmp / "profiles",
            "SETTINGS_PATH": tmp / "settings.json",
        }.items():
            patcher = mock.patch.object(settings_manager, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        settings_manager.write_json(settings_manager.SETTINGS_PATH, {
            "examples_seeded": True,
            "examples_version": settings_manager.EXAMPLES_VERSION,
        })
        self.manager = SettingsManager()
        self.profiles_dir = tmp / "profiles"

    def _corrupt(self, path, content="{pas du json"):
        # Corruption externe (édition manuelle) : écriture directe, qui ne
        # passe ni par write_json ni par atomic_write.
        path.write_text(content, encoding="utf-8")

    def _corrupt_side_file(self, path):
        return path.with_name(path.name + ".corrupt")

    def test_corrupt_settings_are_restored_from_the_backup(self):
        path = settings_manager.SETTINGS_PATH
        settings_manager.write_json(path, {"theme": "dark", "examples_seeded": True,
                                           "examples_version": settings_manager.EXAMPLES_VERSION})
        settings_manager.write_json(path, {"theme": "light", "examples_seeded": True,
                                           "examples_version": settings_manager.EXAMPLES_VERSION})
        # Le .bak contient la première version (« dark »), le fichier la seconde.
        self._corrupt(path)

        settings = self.manager.get_app_settings()

        # Ni les valeurs par défaut (« system »), ni le contenu corrompu :
        # la dernière copie valide.
        self.assertEqual(settings.theme, "dark")
        # Le fichier est réparé : la lecture suivante ne repasse pas par la restauration.
        self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["theme"], "dark")
        # La preuve de la corruption est conservée pour une récupération manuelle.
        self.assertEqual(self._corrupt_side_file(path).read_text(encoding="utf-8"), "{pas du json")
        # La copie de sauvegarde n'a pas été écrasée par le contenu corrompu.
        self.assertEqual(json.loads(backup_path(path).read_text(encoding="utf-8"))["theme"], "dark")

    def test_corrupt_settings_without_a_backup_fall_back_to_defaults(self):
        path = settings_manager.SETTINGS_PATH
        # Une seule écriture depuis le départ (celle du setUp) : pas de .bak.
        self.assertFalse(backup_path(path).exists())
        self._corrupt(path)

        settings = self.manager.get_app_settings()

        self.assertEqual(settings.theme, "system")
        # Le corrompu est tout de même mis de côté : l'écriture suivante ne
        # peut pas le recopier dans un futur .bak, et la preuve survit.
        self.assertTrue(self._corrupt_side_file(path).exists())

    def test_a_valid_json_non_object_is_treated_as_corrupt(self):
        path = settings_manager.SETTINGS_PATH
        self._corrupt(path, "[1, 2]")

        settings = self.manager.get_app_settings()

        self.assertEqual(settings.theme, "system")
        self.assertEqual(self._corrupt_side_file(path).read_text(encoding="utf-8"), "[1, 2]")

    def test_a_write_does_not_copy_a_corrupt_file_over_the_backup(self):
        path = settings_manager.SETTINGS_PATH
        settings_manager.write_json(path, {"theme": "dark"})
        settings_manager.write_json(path, {"theme": "light"})
        self._corrupt(path)

        # Écriture SANS lecture préalable (la corruption est survenue entre
        # les deux) : le .bak doit rester la dernière copie valide.
        settings_manager.write_json(path, {"theme": "light"})

        self.assertEqual(json.loads(backup_path(path).read_text(encoding="utf-8"))["theme"], "dark")
        self.assertEqual(self._corrupt_side_file(path).read_text(encoding="utf-8"), "{pas du json")
        self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["theme"], "light")

    def test_a_corrupt_profile_is_restored_from_its_backup(self):
        prof = self.manager.create_profile("Alpha")
        first_color = prof.points.color
        prof.points.color = "#112233"
        self.manager.save_profile(prof)
        path = self.profiles_dir / "Alpha.json"
        # Le .bak contient la couleur d'origine, le fichier #112233.
        self._corrupt(path)

        loaded = self.manager.load_profile("Alpha")

        self.assertEqual(loaded.points.color, first_color)
        self.assertEqual(loaded.uid, prof.uid)
        self.assertTrue(self._corrupt_side_file(path).exists())

    def test_a_corrupt_profile_without_backup_raises_instead_of_serving_defaults(self):
        # Une seule écriture : pas de .bak. Servir les valeurs par défaut à la
        # place ferait croire à un thème intact — l'utilisateur les
        # enregistrerait par-dessus son fichier sans le savoir (et le nom relu,
        # « Default », bloquait même la sauvegarde sur un message de renommage
        # hors sujet).
        self.manager.create_profile("Alpha")
        path = self.profiles_dir / "Alpha.json"
        self.assertFalse(backup_path(path).exists())
        self._corrupt(path)

        with self.assertRaises(CorruptProfileError):
            self.manager.load_profile("Alpha")

        # Le fichier reste à son emplacement : le thème doit rester visible
        # dans la liste (et y être supprimable), pas disparaître sans
        # explication. Pas de copie .corrupt non plus : le fichier lui-même
        # est la preuve.
        self.assertTrue(path.exists())
        self.assertFalse(self._corrupt_side_file(path).exists())

    def test_a_corrupt_profile_stays_listed_by_its_file_name(self):
        self.manager.create_profile("Alpha")
        path = self.profiles_dir / "Alpha.json"
        self._corrupt(path)

        self.manager._build_profile_cache()

        # Illisible, le nom enregistré est inconnu : le thème est listé sous
        # le nom de son fichier, qui est aussi le seul moyen de le charger
        # (pour obtenir l'erreur explicite) ou de le supprimer.
        self.assertIn("Alpha", self.manager.list_profiles())

    def test_a_corrupt_profile_can_be_deleted(self):
        # La suppression ne lit pas le contenu : c'est la porte de sortie
        # d'un thème irrécupérable.
        self.manager.create_profile("Alpha")
        path = self.profiles_dir / "Alpha.json"
        self._corrupt(path)

        self.manager.delete_profile("Alpha")

        self.assertFalse(path.exists())
        self.assertNotIn("Alpha", self.manager.list_profiles())

    def test_delete_removes_the_corrupt_side_file_too(self):
        prof = self.manager.create_profile("Alpha")
        self.manager.save_profile(prof)  # seconde écriture : .bak valide
        path = self.profiles_dir / "Alpha.json"
        self._corrupt(path)
        self.manager.load_profile("Alpha")  # restaure, le corrompu est mis de côté
        self.assertTrue(self._corrupt_side_file(path).exists())

        self.manager.delete_profile("Alpha")

        self.assertFalse(self._corrupt_side_file(path).exists())

    def test_renaming_a_corrupt_profile_raises_instead_of_rewriting_defaults(self):
        self.manager.create_profile("Alpha")
        path = self.profiles_dir / "Alpha.json"
        self._corrupt(path)

        with self.assertRaises(CorruptProfileError):
            self.manager.rename_profile("Alpha", "Beta")

        # Le fichier d'origine n'a pas été remplacé par des valeurs par défaut.
        self.assertEqual(path.read_text(encoding="utf-8"), "{pas du json")

    def test_a_uid_lookup_of_a_corrupt_profile_is_a_plain_not_found(self):
        # Le scan ne peut pas lire l'uid d'un fichier corrompu : la recherche
        # par uid (thème actif au démarrage) échoue en « introuvable » et le
        # client passe au thème de repli, au lieu de charger des défauts.
        prof = self.manager.create_profile("Alpha")
        path = self.profiles_dir / "Alpha.json"
        self._corrupt(path)
        self.manager._build_profile_cache()

        with self.assertRaises(FileNotFoundError):
            self.manager.load_profile_by_uid(prof.uid)

    def test_settings_still_move_the_corrupt_file_aside_without_backup(self):
        # Différence voulue avec les thèmes : pour les préférences, qui
        # repartent aux valeurs par défaut, le corrompu est mis de côté — il
        # serait sinon recopié dans un futur .bak à la prochaine écriture.
        path = settings_manager.SETTINGS_PATH
        self._corrupt(path)

        self.manager.get_app_settings()

        self.assertFalse(path.exists())
        self.assertTrue(self._corrupt_side_file(path).exists())


class CorruptProfileApiTests(unittest.TestCase):
    """L'API ne sert jamais un thème corrompu comme des valeurs par défaut."""

    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="mygcflow-corrupt-api-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        for name, value in {
            "CONFIG_DIR": tmp,
            "PROFILES_DIR": tmp / "profiles",
            "SETTINGS_PATH": tmp / "settings.json",
        }.items():
            patcher = mock.patch.object(settings_manager, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        settings_manager.write_json(settings_manager.SETTINGS_PATH, {
            "examples_seeded": True,
            "examples_version": settings_manager.EXAMPLES_VERSION,
        })
        self.manager = SettingsManager()

        # Import tardif, sous les constantes redirigées : le blueprint
        # construit un SettingsManager au moment de son import.
        from flask import Flask
        from blueprints import profiles as profiles_bp_module

        patcher = mock.patch.object(profiles_bp_module, 'settings_manager', self.manager)
        patcher.start()
        self.addCleanup(patcher.stop)

        app = Flask(__name__)
        app.register_blueprint(profiles_bp_module.profiles_bp)
        self.client = app.test_client()

        self.profiles_dir = tmp / "profiles"
        self.prof = self.manager.create_profile("Alpha")
        self.path = self.profiles_dir / "Alpha.json"

    def _corrupt(self, path, content="{pas du json"):
        path.write_text(content, encoding="utf-8")

    def test_get_returns_an_error_instead_of_default_values(self):
        self._corrupt(self.path)

        response = self.client.get("/api/profiles/Alpha")

        # Avant la correction : 200 avec name « Default », un uid neuf et les
        # valeurs par défaut — indistinguable d'un thème intact pour le client.
        self.assertEqual(response.status_code, 422)
        self.assertIn("illisible", response.get_json()["message"])

    def test_get_by_uid_is_a_plain_not_found(self):
        uid = self.prof.uid
        self._corrupt(self.path)
        self.manager._build_profile_cache()

        response = self.client.get(f"/api/profiles/uid/{uid}")

        self.assertEqual(response.status_code, 404)

    def test_put_does_not_confuse_corruption_with_a_rename(self):
        self._corrupt(self.path)

        response = self.client.put("/api/profiles/Alpha", json={"points": {"color": "#112233"}})

        # Avant la correction : le fichier relu en « Default » ne correspondait
        # plus au nom de l'URL, et le PUT échouait sur « Le renommage n'est
        # pas autorisé » — hors sujet.
        self.assertEqual(response.status_code, 422)
        self.assertIn("illisible", response.get_json()["message"])
        # Rien n'a été écrit par-dessus le fichier corrompu.
        self.assertEqual(self.path.read_text(encoding="utf-8"), "{pas du json")

    def test_a_corrupt_profile_with_a_valid_backup_is_healed_and_served(self):
        self.manager.save_profile(self.prof)  # seconde écriture : .bak valide
        uid = self.prof.uid
        self._corrupt(self.path)

        response = self.client.get("/api/profiles/Alpha")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["uid"], uid)
        self.assertEqual(response.get_json()["name"], "Alpha")


if __name__ == "__main__":
    unittest.main()
