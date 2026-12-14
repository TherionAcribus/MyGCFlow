"""Neutralisation des cellules-formules des exports CSV (csv_formula.py) —
même règle que csv_cell.mjs côté client — et son inverse au ré-import."""

import unittest

import csv_formula as cf


class NeutralizeTests(unittest.TestCase):
    def test_formula_cells_are_prefixed(self):
        self.assertEqual(cf.neutralize("=1+1"), "'=1+1")
        self.assertEqual(cf.neutralize("+cmd"), "'+cmd")
        self.assertEqual(cf.neutralize("-x"), "'-x")
        self.assertEqual(cf.neutralize("@SUM(A1)"), "'@SUM(A1)")
        self.assertEqual(cf.neutralize("\tnom"), "'\tnom")
        self.assertEqual(cf.neutralize("\rnom"), "'\rnom")

    def test_simple_numbers_written_as_text_are_untouched(self):
        self.assertEqual(cf.neutralize("-5"), "-5")
        self.assertEqual(cf.neutralize("+3,2"), "+3,2")
        self.assertEqual(cf.neutralize("-12 %"), "-12 %")
        # Espace insécable : reconnu comme nombre simple, donc inchangé.
        self.assertEqual(cf.neutralize("-12 %"), "-12 %")

    def test_plain_text_and_empty_are_untouched(self):
        self.assertEqual(cf.neutralize("Alice"), "Alice")
        self.assertEqual(cf.neutralize(""), "")
        self.assertEqual(cf.neutralize(None), "")
        self.assertEqual(cf.neutralize("'apostrophe"), "'apostrophe")


class StripTests(unittest.TestCase):
    def test_round_trip(self):
        for value in ("=1+1", "+cmd", "-x", "@SUM(A1)", "\tnom", "-5", "Alice", ""):
            self.assertEqual(cf.strip(cf.neutralize(value)), value, value)

    def test_strip_only_before_a_formula_char(self):
        self.assertEqual(cf.strip("'=1+1"), "=1+1")
        self.assertEqual(cf.strip("'@x"), "@x")
        # Une apostrophe devant tout autre chose n'a jamais été écrite par
        # l'export : elle fait partie du texte.
        self.assertEqual(cf.strip("'apostrophe"), "'apostrophe")
        self.assertEqual(cf.strip("'"), "'")
        self.assertEqual(cf.strip(""), "")
        # Un simple nombre n'est jamais neutralisé à l'export : rien à rendre.
        self.assertEqual(cf.strip("-5"), "-5")


if __name__ == "__main__":
    unittest.main()
