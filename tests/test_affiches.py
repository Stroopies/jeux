"""Affiches verticales : python -m pytest -q tests/test_affiches.py (hors ligne)."""
import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fetch_affiches as f
import fetch_steam as fs

IT = lambda i, c, ok=1: {"success": ok, "appid": i, "id": i, "assets": {"asset_url_format": f"steam/apps/{i}/${{FILENAME}}?t=1", "header": "header.jpg", **({"library_capsule": c} if c else {})}}


def test_chemin():
    assert f.chemin(IT(1, "ab12/library_600x900.jpg")) == "ab12"
    assert f.chemin(IT(1, "library_600x900.jpg?t=3")) == "="
    assert f.chemin(IT(1, "ab12/affiche_fr.jpg")) == "ab12/affiche_fr.jpg" and f.chemin(IT(1, "autre.jpg")) == "=autre.jpg"
    assert f.chemin(IT(1, "portrait.png")) is f.chemin(IT(1, "ab12/portrait.png")) is f.chemin(IT(1, None)) is f.chemin({}) is None


def steam(monkeypatch, tmp_path, reponses):
    monkeypatch.setattr(fs, "DATA", tmp_path)
    monkeypatch.setattr(fs, "ARGS", type("A", (), {"dry_run": False, "limit": None}))
    vus = []
    def get(url, params=None, **k):
        ids = [i["appid"] for i in json.loads(params["input_json"])["ids"]]
        assert len(ids) <= 100
        vus.append(ids)
        return None if reponses is None else {"response": {"store_items": [reponses[i] for i in ids if i in reponses]}}
    monkeypatch.setattr(fs, "get", get)
    return vus


def ecrire(tmp_path, ids):
    (tmp_path / "catalogue_games.json").write_text(json.dumps({"games": [{"appid": i} for i in ids]}))


def test_passages(monkeypatch, tmp_path):
    r = {60: IT(60, "aa/library_600x900.jpg"), 61: IT(61, "portrait.png"), 62: IT(62, None), 63: IT(63, "zz/library_600x900.jpg", ok=2)}
    vus = steam(monkeypatch, tmp_path, r)
    ecrire(tmp_path, r)
    j = next(d for k in range(30) if (d := dt.date(2027, 1, 1) + dt.timedelta(k)).toordinal() % 30 == 5)
    o = f.update(j)
    assert o["a"] == {"60": "aa"} and o["sans"] == [61, 62]           # 63 : réponse en échec, pas encore classé
    vus.clear(); f.update(j)
    assert vus == [[63]]                                               # seuls les inconnus sont redemandés…
    r[60] = IT(60, "bb/library_600x900.jpg"); vus.clear()
    assert f.update(j + dt.timedelta(25))["a"] == {"60": "bb"}         # …et chaque jeu connu une fois tous les 30 jours
    ecrire(tmp_path, [61]); assert f.update(j) == {"jour": j.isoformat(), "a": {}, "sans": [61]}   # un jeu parti du catalogue s'en va


def test_panne_garde_l_ancien(monkeypatch, tmp_path):
    steam(monkeypatch, tmp_path, None)
    ecrire(tmp_path, [5]); (tmp_path / "affiches.json").write_text('{"a":{"7":"x"}}')
    assert f.update() is None and (tmp_path / "affiches.json").read_text() == '{"a":{"7":"x"}}'


def test_steam_lent_garde_ce_qui_est_lu(monkeypatch, tmp_path):
    vus = steam(monkeypatch, tmp_path, {i: IT(i, "aa/library_600x900.jpg") for i in range(1, 251)})
    ecrire(tmp_path, range(1, 251))
    monkeypatch.setattr(fs, "elapsed_min", lambda: 7 if len(vus) else 0)
    assert len(f.update()["a"]) == 100 and len(vus) == 1
    vus.clear(); monkeypatch.setattr(fs, "elapsed_min", lambda: 0)
    assert len(f.update(dt.date(2027, 1, 1))["a"]) == 250


def test_invisible_pour_l_appli_actuelle():
    racine = Path(__file__).resolve().parents[1]
    assert not [p.name for p in racine.glob("*.js") if "affiches.json" in p.read_text(encoding="utf-8")]
