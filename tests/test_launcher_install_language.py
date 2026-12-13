"""Application de la langue choisie dans l'installeur Windows.

Le registre est simulé : les tests ne touchent jamais la ruche réelle, y
compris lorsqu'ils tournent sous Windows.
"""
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

import launcher


class _FakeKey:
    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class _FakeWinreg(types.ModuleType):
    HKEY_CURRENT_USER = "HKEY_CURRENT_USER"
    KEY_READ = 1
    KEY_SET_VALUE = 2

    def __init__(self, values):
        super().__init__("winreg")
        self.values = values

    def OpenKey(self, _root, subkey, _reserved=0, _access=KEY_READ):
        if subkey != launcher._INSTALL_LANGUAGE_REGISTRY_KEY:
            raise FileNotFoundError(subkey)
        return _FakeKey()

    def QueryValueEx(self, _key, name):
        if name not in self.values:
            raise FileNotFoundError(name)
        return self.values[name], 1

    def DeleteValue(self, _key, name):
        if name not in self.values:
            raise FileNotFoundError(name)
        del self.values[name]


class _FakeSettingsManager:
    def __init__(self):
        self.settings = types.SimpleNamespace(language="fr")
        self.update_count = 0

    def update_app_settings(self, mutate):
        self.settings = mutate(self.settings)
        self.update_count += 1
        return self.settings


class InstallLanguageTests(unittest.TestCase):
    def _apply(self, registry_value, settings_exists=False):
        values = (
            {launcher._INSTALL_LANGUAGE_REGISTRY_VALUE: registry_value}
            if registry_value is not None else {}
        )
        fake_winreg = _FakeWinreg(values)
        manager = _FakeSettingsManager()
        tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(tempdir.cleanup)
        settings_path = Path(tempdir.name) / "settings.json"
        if settings_exists:
            settings_path.write_text("{}", encoding="utf-8")

        fake_settings_module = types.ModuleType("settings_manager")
        fake_settings_module.SETTINGS_PATH = settings_path
        fake_settings_module.get_settings_manager = lambda: manager

        with mock.patch.object(os, "name", "nt"), \
                mock.patch.dict(sys.modules, {
                    "winreg": fake_winreg,
                    "settings_manager": fake_settings_module,
                }):
            launcher._apply_install_language()
        return manager, values

    def test_langue_allemande_appliquee_au_premier_demarrage(self):
        manager, values = self._apply("de", settings_exists=False)
        self.assertEqual(manager.settings.language, "de")
        self.assertEqual(manager.update_count, 1)
        self.assertNotIn(launcher._INSTALL_LANGUAGE_REGISTRY_VALUE, values)

    def test_preferences_existantes_jamais_ecrasees(self):
        manager, values = self._apply("de", settings_exists=True)
        self.assertEqual(manager.settings.language, "fr")
        self.assertEqual(manager.update_count, 0)
        self.assertNotIn(launcher._INSTALL_LANGUAGE_REGISTRY_VALUE, values)

    def test_langue_inconnue_consommee_sans_ecriture(self):
        manager, values = self._apply("nl", settings_exists=False)
        self.assertEqual(manager.settings.language, "fr")
        self.assertEqual(manager.update_count, 0)
        self.assertNotIn(launcher._INSTALL_LANGUAGE_REGISTRY_VALUE, values)

    def test_sans_valeur_rien_ne_change(self):
        manager, _values = self._apply(None, settings_exists=False)
        self.assertEqual(manager.settings.language, "fr")
        self.assertEqual(manager.update_count, 0)


if __name__ == "__main__":
    unittest.main()
