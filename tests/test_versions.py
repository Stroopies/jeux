import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RACINE / "scripts"))
from versionner import versionner  # noqa: E402


def test_versions_a_jour():
    """Sinon : python3 scripts/versionner.py (le navigateur mélangerait page neuve et ancien code)"""
    for nom, texte in versionner().items():
        assert (RACINE / nom).read_text(encoding="utf-8") == texte, "lancer python3 scripts/versionner.py"
    assert versionner()["index.html"].count("?v=") == 11
