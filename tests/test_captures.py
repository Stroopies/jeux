"""Captures Steam : python -m pytest -q tests/test_captures.py (hors ligne, réponses inventées)."""
import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fetch_captures as c
import fetch_steam as fs

RACINE, H = Path(__file__).resolve().parents[1], lambda n: f"{n:040x}"
S = lambda i, tous=(), adu=(), ok=1: {"success": ok, "appid": i, "id": i, "screenshots": {
    "all_ages_screenshots": [{"filename": f"steam/apps/{i}/ss_{H(n)}.jpg?t=1", "ordinal": k} for k, n in enumerate(tous)],
    "mature_content_screenshots": [{"filename": f"steam/apps/{i}/ss_{H(n)}.jpg?t=1", "ordinal": k} for k, n in enumerate(adu)]}}


def monter(monkeypatch, tmp_path, reponses, adultes=(), normaux=(), **plus):
    monkeypatch.setattr(fs, "DATA", tmp_path)
    monkeypatch.setattr(fs, "ARGS", type("A", (), {"dry_run": False, "limit": None}))
    monkeypatch.setattr(fs, "elapsed_min", lambda: 0)
    ecrire = lambda n, d: (tmp_path / n).write_text(json.dumps(d))
    ecrire("catalogue_games.json", {"games": [{"appid": i, "title": f"Jeu {i}", "tags": []} for i in normaux]})
    ecrire("adultes_games.json", {"tags": {"1": "loli"}, "ecartes": plus.get("ecartes", []), "games": [{"appid": i, "title": f"Jeu {i}", "tags": [], **plus.get("fiche", {}).get(i, {})} for i in adultes]})
    vus = []

    def get(url, params=None, **k):
        q = json.loads(params["input_json"])
        assert q["data_request"] == {"include_screenshots": True} and len(q["ids"]) <= 100
        vus.append([x["appid"] for x in q["ids"]])
        return None if reponses is None else {"response": {"store_items": [reponses[i] for i in vus[-1] if i in reponses]}}
    monkeypatch.setattr(fs, "get", get)
    return vus


def fichiers(tmp_path, monde):
    return {k: v for p in (tmp_path / "captures_steam" / monde).glob("*.json") for k, v in json.loads(p.read_text()).items()}


def test_nom():
    assert c.nom(620, f"steam/apps/620/ss_{H(5)}.jpg?t=9") == H(5)
    assert c.nom(620, f"ss_{H(5)}.jpg") == H(5) and c.nom(620, "abc/ss_x.jpg") == "abc/ss_x.jpg"
    assert c.nom(620, "steam/apps/7/ss_a.jpg") is c.nom(620, "../x.jpg") is c.nom(620, "a b.jpg") is c.nom(620, "x.exe") is c.nom(620, None) is None


def test_seulement_tout_public_des_deux_cotes(monkeypatch, tmp_path):
    monter(monkeypatch, tmp_path, {10: S(10, [1, 2, 3, 13, 14, 4], [9]), 20: S(20, [5], [6, 7]), 30: S(30, [], [8]), 40: S(40, [1], [2, 3, 4]), 50: S(50, [], [11, 12])}, adultes=[40, 50], normaux=[10, 20, 30])
    N, A = c.update(dt.date(2027, 1, 1))
    assert N == {10: " ".join(map(H, (1, 2, 3, 13, 14))), 20: H(5), 30: ""}            # jamais complété par une capture réservée aux adultes
    assert A == {40: H(1), 50: ""}                                              # les jeux 18+ non plus
    ecrits = "".join(p.read_text() for p in (tmp_path / "captures_steam").rglob("*.json"))
    assert H(5) in ecrits and not [n for n in (4, 6, 7, 8, 9, 11, 12) if H(n) in ecrits]
    assert "40" not in fichiers(tmp_path, "n") and set(fichiers(tmp_path, "a")) == {"40", "50"}


def test_liste_inconnue_jamais_tout_public():
    assert c.choisir({"appid": 1, "screenshots": {"autre_liste": [{"filename": "ss_a.jpg"}], "mature_content_screenshots": [{"filename": "ss_c.jpg"}], "all_ages_screenshots": ["ss_b.jpg"]}}) == ""
    assert "mature" not in Path(c.__file__).read_text(encoding="utf-8")         # la liste réservée aux adultes n'est même pas nommée dans le robot


def test_regle_absolue(monkeypatch, tmp_path):
    """Écarté par le robot des jeux, étiquette, titre, ou description : aucune capture, et celles déjà gardées s'en vont."""
    rep = {i: S(i, [i]) for i in (10, 20, 30, 40, 50)}
    vus = monter(monkeypatch, tmp_path, rep, adultes=[10, 20, 30, 40, 50])
    c.update(dt.date(2027, 1, 1))
    assert set(fichiers(tmp_path, "a")) == {"10", "20", "30", "40", "50"}
    vus.clear()
    monter(monkeypatch, tmp_path, rep, adultes=[10, 20, 30, 40, 50], ecartes=[10], fiche={20: {"tags": [1]}, 30: {"title": "Loli story"}})
    (tmp_path / "adultes_descriptions.json").write_text(json.dumps({"textes": [[40, "Set in a high school."]]}))
    c.update(dt.date(2027, 1, 2))
    assert set(fichiers(tmp_path, "a")) == {"50"} and not fichiers(tmp_path, "n")


def test_passe_de_l_autre_cote(monkeypatch, tmp_path):
    rep = {10: S(10, [1], [2])}
    monter(monkeypatch, tmp_path, rep, normaux=[10]); c.update(dt.date(2027, 1, 1))
    monter(monkeypatch, tmp_path, rep, adultes=[10], normaux=[10]); c.update(dt.date(2027, 1, 2))
    assert not fichiers(tmp_path, "n") and fichiers(tmp_path, "a") == {"10": H(1)}


def test_tranches_et_passages(monkeypatch, tmp_path):
    ids = list(range(10, 25010, 10))
    vus = monter(monkeypatch, tmp_path, {i: S(i, [i, i + 1, i + 2]) for i in ids}, normaux=ids)
    c.update(dt.date(2027, 1, 1))
    d = tmp_path / "captures_steam" / "n"
    assert len(list(d.glob("*.json"))) == 256 and len(vus) == 25 and "620" in json.loads((d / "3e.json").read_text())
    avant = {p.name: p.stat().st_mtime_ns for p in d.glob("*.json")}
    vus.clear(); c.update(dt.date(2027, 1, 2))
    assert sum(map(len, vus)) < len(ids) / 10 and avant == {p.name: p.stat().st_mtime_ns for p in d.glob("*.json")}   # rien de neuf : aucun fichier réécrit
    lus = set()
    for j in range(60):
        vus.clear(); c.update(dt.date(2027, 1, 3) + dt.timedelta(j)); lus |= {i for l in vus for i in l}
    assert lus == set(ids)                                                    # chaque jeu relu en 60 jours


def test_panne_ou_reponse_changee(monkeypatch, tmp_path):
    monter(monkeypatch, tmp_path, {10: S(10, [1])}, normaux=[10]); c.update(dt.date(2027, 1, 1))
    j = next(d for k in range(60) if (d := dt.date(2027, 1, 1) + dt.timedelta(k)).toordinal() % 60 == 10)
    for rep in (None, {10: {"success": 1, "appid": 10}, 20: {"success": 1, "appid": 20}}):
        monter(monkeypatch, tmp_path, rep, normaux=[10, 20]); c.update(j)
        assert fichiers(tmp_path, "n") == {"10": H(1)}                        # ce qu'on sait est gardé, et 20 sera redemandé


def test_invisible_pour_l_appli_actuelle():
    assert not [p.name for p in RACINE.glob("*.js") if "captures_steam" in p.read_text(encoding="utf-8")]
