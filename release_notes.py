"""Notes de Release multilingues : assemblage (CI) et lecture (application).

Les notes d'une version s'écrivent dans `docs/release_notes/` :

    <version>.md      français (source)
    <version>.en.md   anglais
    <version>.de.md   allemand

Les trois fichiers sont obligatoires pour publier (`--require-all` dans le
workflow) ; seul le français l'est pour assembler manuellement un corps.

Le workflow de Release (`python release_notes.py <version> --out corps.md`)
les assemble en UN corps de Release : une section repliable `<details>` par
langue, précédée d'un repère `<!-- lang:xx -->` invisible sur GitHub. Avec le
seul fichier français, le corps est ce fichier tel quel (comportement des
versions ≤ 0.0.9).

L'application lit ce corps dans la modale de mise à jour (options.py) :
`select_section` n'en garde que la section de la langue de l'interface. Un
corps sans repère (anciennes Releases, notes générées par GitHub) est rendu
entier.

Module pur, sans Flask : importable par les tests comme par la CI.
"""

import argparse
import re
import sys
from pathlib import Path

# Ordre d'affichage sur GitHub. Le français vient en tête : les applications
# ≤ 0.0.10 ne savent pas choisir une section et affichent le corps du début,
# dans la limite de MAX_CHANGELOG_ENTRIES (options.py) — leurs utilisateurs,
# francophones pour la plupart, lisent ainsi d'abord leur langue.
LANGUAGES = (
    ("fr", "Français"),
    ("en", "English"),
    ("de", "Deutsch"),
)

# Langue de repli quand celle de l'interface n'a pas de section.
FALLBACK_LANGUAGES = ("en", "fr")

NOTES_DIR = Path(__file__).resolve().parent / "docs" / "release_notes"

_MARKER_RE = re.compile(r"^<!--\s*lang:([a-z]{2})\s*-->", re.MULTILINE)
# Balisage de repli (`<details>`, `<summary>…</summary>`, `</details>`) : il
# n'a de sens que sur GitHub, l'application le retire.
_WRAPPER_RE = re.compile(r"</?details\b[^>]*>|<summary\b[^>]*>.*?</summary>", re.IGNORECASE)


def notes_path(version, lang, notes_dir=NOTES_DIR):
    """Fichier des notes d'une version dans une langue (`fr` = sans suffixe)."""
    suffix = "" if lang == "fr" else f".{lang}"
    return Path(notes_dir) / f"{version}{suffix}.md"


def assemble(sections):
    """Corps de Release à partir de `{langue: markdown}`.

    Une seule langue : son texte tel quel, sans repli. Plusieurs : une section
    `<details>` repliée par langue, dans l'ordre de LANGUAGES. Le repère, la
    balise et le titre tiennent sur une ligne : c'est une seule ligne parasite
    par langue pour les applications qui ne connaissent pas ce format.
    """
    present = [(code, label) for code, label in LANGUAGES if (sections.get(code) or "").strip()]
    if not present:
        raise ValueError("aucune note de Release à assembler")
    if len(present) == 1:
        return sections[present[0][0]].strip() + "\n"

    blocks = []
    for code, label in present:
        blocks.append(
            f"<!-- lang:{code} --><details><summary><b>{label}</b></summary>\n"
            "\n"
            f"{sections[code].strip()}\n"
            "\n"
            "</details>"
        )
    return "\n\n".join(blocks) + "\n"


def split_sections(body):
    """Sections `{langue: texte}` d'un corps assemblé ; `{}` sans repère."""
    text = str(body or "")
    markers = list(_MARKER_RE.finditer(text))
    sections = {}
    for index, match in enumerate(markers):
        end = markers[index + 1].start() if index + 1 < len(markers) else len(text)
        chunk = _WRAPPER_RE.sub("", text[match.end():end])
        sections.setdefault(match.group(1), chunk.strip())
    return sections


def select_section(body, locale=None):
    """Texte à afficher pour une langue d'interface.

    Section de la langue demandée (`de`, `de_DE`…), sinon anglais, sinon
    français, sinon la première présente. Un corps sans repère est rendu tel
    quel.
    """
    sections = split_sections(body)
    if not sections:
        return str(body or "")
    wanted = str(locale or "").replace("-", "_").split("_")[0].lower()
    for code in (wanted, *FALLBACK_LANGUAGES):
        if code and code in sections:
            return sections[code]
    return next(iter(sections.values()))


def build(version, notes_dir=NOTES_DIR):
    """Corps assemblé d'une version, et langues manquantes (hors français)."""
    sections = {}
    missing = []
    for code, _label in LANGUAGES:
        path = notes_path(version, code, notes_dir)
        if path.is_file():
            sections[code] = path.read_text(encoding="utf-8")
        elif code == "fr":
            raise FileNotFoundError(f"notes françaises absentes : {path}")
        else:
            missing.append(code)
    return assemble(sections), missing


def main(argv=None):
    parser = argparse.ArgumentParser(description="Assemble les notes de Release multilingues.")
    parser.add_argument("version", help="numéro de version, ex. 0.0.11")
    parser.add_argument("--out", help="fichier de sortie (défaut : sortie standard)")
    parser.add_argument("--notes-dir", default=str(NOTES_DIR))
    parser.add_argument(
        "--require-all",
        action="store_true",
        help="échouer si une traduction en/de est absente (publication)",
    )
    args = parser.parse_args(argv)

    body, missing = build(args.version, args.notes_dir)
    for code in missing:
        # Format d'annotation GitHub Actions : visible dans le résumé du run.
        level = "error" if args.require_all else "warning"
        print(f"::{level}::Notes {args.version} sans traduction « {code} » : "
              "section absente de la Release.", file=sys.stderr)
    if missing and args.require_all:
        return 1
    if args.out:
        Path(args.out).write_text(body, encoding="utf-8")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stdout.write(body)
    return 0


if __name__ == "__main__":
    sys.exit(main())
