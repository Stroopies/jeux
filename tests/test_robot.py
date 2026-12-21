"""Tests hors ligne du robot : aucune connexion à Steam. Lancer : python -m pytest -q"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import fetch_steam as f  # noqa: E402

FIX = ROOT / "tests" / "fixtures"


def fixture(name):
    return json.loads((FIX / name).read_text(encoding="utf-8"))


def test_steamdb_rating_matches_sheet():
    # Persona 5 Royal : 95,05 relevé à la main dans le sheet
    assert f.steamdb_rating(139000, 4000) == 95.88
    assert f.steamdb_rating(0, 0) is None


def test_reviews_reads_new_api(monkeypatch):
    monkeypatch.setattr(f, "get", lambda *a, **k: fixture("getappreviews.json"))
    assert f.reviews(1687950) == (139000, 4000)


def test_reviews_failure_is_counted(monkeypatch):
    monkeypatch.setattr(f, "get", lambda *a, **k: None)
    before = f.STATUS["reviews_failed"]
    assert f.reviews(1) is None
    assert f.STATUS["reviews_failed"] == before + 1


def test_search_parser():
    rows = f.parse_search_rows(fixture("search_results.json")["results_html"])
    assert [r["appid"] for r in rows] == [123, 456]          # le bundle est ignoré
    assert rows[0]["title"] == "Muri & Co" and rows[0]["pct"] == 92 and rows[0]["n"] == 1234
    assert rows[1]["n"] == 0


def test_match_refuses_sequels_and_demos():
    items = fixture("storesearch_lis.json")["items"]
    hit, conf = f.match("Life is Strange", items)
    assert hit is None or hit["id"] != 554620                 # jamais « Life is Strange 2 »
    hit, conf = f.match("Batman: Arkham Asylum", [{"id": 1, "name": "Batman: Arkham Asylum Demo"}])
    assert hit is None


def test_match_accepts_editions():
    for sheet, steam in [("Yakuza 0", "Yakuza 0 Director's Cut"),
                         ("BioShock Infinite", "BioShock Infinite: Legacy Edition"),
                         ("Steins;Gate (Steam)", "STEINS;GATE"),
                         ("Lobotomy Corporation", "Lobotomy Corporation | Monster Management Simulation"),
                         ("Ruined King: A League of Legends Story (Steam)", "Ruined King: A League of Legends Story™")]:
        hit, conf = f.match(sheet, [{"id": 7, "name": steam}])
        assert conf == "sur", (sheet, steam)


def test_match_doubtful_prefix():
    hit, conf = f.match("Shovel Knight", [{"id": 3, "name": "Shovel Knight: Treasure Trove"}])
    assert conf == "doute"


def test_status_fails_when_nothing_fetched(tmp_path, monkeypatch):
    monkeypatch.setattr(f, "DATA", tmp_path)
    f.STATUS.update(reviews_ok=0, reviews_failed=5, problems=[])
    assert f.finish(0) == 1
    assert json.loads((tmp_path / "robot_status.json").read_text())["ok"] is False
