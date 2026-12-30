"""Bandeaux Steam : python -m pytest -q tests/test_bandeaux.py (hors ligne, réponses inventées)."""
import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fetch_bandeaux as b
import fetch_steam as fs

RACINE, J = Path(__file__).resolve().parents[1], dt.date(2027, 1, 1)
IT = lambda i, c, ok=1: {"success": ok, "appid": i, "assets": {"header": "header.jpg", "library_hero_2x": "gg/library_hero_2x.jpg", **({"library_hero": c} if c else {})}}


def monter(monkeypatch, tmp_path, rep, normaux, adultes=()):
    monkeypatch.setattr(fs, "DATA", tmp_path)
    monkeypatch.setattr(fs, "ARGS", type("A", (), {"dry_run": False, "limit": None}))
    monkeypatch.setattr(fs, "elapsed_min", lambda: 0)
    G = lambda l: [{"appid": i, "title": f"Jeu {i}", "tags": []} for i in l]
    (tmp_path / "catalogue_games.json").write_text(json.dumps({"games": G(normaux)}))
    (tmp_path / "adultes_games.json").write_text(json.dumps({"tags": {}, "ecartes": [], "games": G(adultes)}))
    vus = []

    def get(url, params=None, **k):
        q = [x["appid"] for x in json.loads(params["input_json"])["ids"]]
        assert len(q) <= 100
        vus.append(q)
        return None if rep is None else {"response": {"store_items": [rep[i] for i in q if i in rep]}}
    monkeypatch.setattr(fs, "get", get)
    return vus


def fichiers(p):
    return {k: v for f in (p / "bandeaux_steam").glob("*.json") for k, v in json.loads(f.read_text()).items()}


def test_chemin():
    assert b.chemin(IT(1, "ab12/library_hero.jpg?t=4")) == "ab12" and b.chemin(IT(1, "library_hero.jpg")) == "="
    assert b.chemin(IT(1, "ab/autre.png")) == "ab/autre.png" and b.chemin(IT(1, "autre.png")) == "=autre.png"
    assert b.chemin(IT(1, None)) == b.chemin(IT(1, "../x.jpg")) == b.chemin(IT(1, "a b.jpg")) == b.chemin(None) == ""      # la grande taille ne remplace jamais


def test_jamais_pour_un_jeu_18(monkeypatch, tmp_path):
    rep = {i: IT(i, f"c{i}/library_hero.jpg") for i in (10, 20, 30)}
    vus = monter(monkeypatch, tmp_path, rep, [10, 20, 30], [30])      # 30 est aussi dans le catalogue : 18+ partout
    b.update(J)
    assert fichiers(tmp_path) == {"10": "c10", "20": "c20"} and 30 not in sum(vus, [])
    monter(monkeypatch, tmp_path, rep, [10, 20, 30], [20, 30])        # reconnu 18+ plus tard : il s'en va
    b.update(J)
    assert fichiers(tmp_path) == {"10": "c10"}


def test_panne_et_champ_disparu(monkeypatch, tmp_path):
    ids = list(range(100, 130))
    monter(monkeypatch, tmp_path, {i: IT(i, "a/library_hero.jpg") for i in ids}, ids)
    b.update(J)
    avant = fichiers(tmp_path)
    assert len(avant) == 30
    for rep in (None, {i: IT(i, None) for i in ids}):
        monter(monkeypatch, tmp_path, rep, ids)
        for k in range(60):
            b.update(J + dt.timedelta(days=k))
        assert fichiers(tmp_path) == avant


def test_invisible_pour_la_v1():
    assert all("bandeaux_steam" not in f.read_text(encoding="utf-8") for f in [*RACINE.glob("*.js"), RACINE / "index.html"])
