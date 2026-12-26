"""Ajoute ?v=<empreinte> aux scripts et au style, pour que le navigateur ne mélange jamais une page neuve et un ancien code.
À lancer avant chaque commit qui touche index.html, style.css ou un .js : python3 scripts/versionner.py"""
import hashlib
import re
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent


def versionner(racine=RACINE):
    """Textes à jour de app.js et index.html (app.js d'abord : il charge nuage.js et entre dans l'empreinte de la page)."""
    lire = lambda f: (racine / f).read_text(encoding="utf-8")
    empreinte = lambda t: hashlib.sha256(t.encode()).hexdigest()[:8]
    app = re.sub(r'import\("\./nuage\.js[^"]*"\)', f'import("./nuage.js?v={empreinte(lire("nuage.js"))}")', lire("app.js"))
    def marquer(m):
        f = m[2]
        return f'{m[1]}"{f}?v={empreinte(app if f == "app.js" else lire(f))}"'
    page = re.sub(r'(<script src=|<link rel="stylesheet" href=)"([\w-]+\.(?:js|css))(?:\?v=\w+)?"', marquer, lire("index.html"))
    return {"app.js": app, "index.html": page}


if __name__ == "__main__":
    for nom, texte in versionner().items():
        (RACINE / nom).write_text(texte, encoding="utf-8")
