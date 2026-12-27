import datetime as dt
import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RACINE / "scripts"))
from versionner import dater, versionner  # noqa: E402


def test_versions_a_jour():
    """Sinon : python3 scripts/versionner.py (le navigateur mélangerait page neuve et ancien code)"""
    for nom, texte in versionner().items():
        assert (RACINE / nom).read_text(encoding="utf-8") == texte, "lancer python3 scripts/versionner.py"
    assert versionner()["index.html"].count("?v=") == 13


def test_nouveaute():
    assert '<meta name="nouveaute" content="' in (RACINE / "index.html").read_text(encoding="utf-8")
    p = dater('<meta name="nouveaute" content="x">', 'Captures "plein écran" \\1', dt.datetime(2026, 12, 27, 0, 5))
    assert p == '<meta name="nouveaute" content="27/12/2026 à 00:05 | Captures &quot;plein écran&quot; \\1">'
