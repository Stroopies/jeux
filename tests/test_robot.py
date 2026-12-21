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
    assert f.finish() == 1
    assert json.loads((tmp_path / "robot_status.json").read_text())["ok"] is False


def test_link_titles_and_refresh(monkeypatch):
    def fake_get(url, params=None, **k):
        if "storesearch" in url:
            return {"items": [{"id": 554620, "name": "Life is Strange 2"}, {"id": 42, "name": "Celeste"}]}
        return fixture("getappreviews.json")
    monkeypatch.setattr(f, "get", fake_get)
    monkeypatch.setattr(f, "details", lambda appid: {"release_date": {"date": "25 Jan, 2018"}})
    links = {}
    f.link_titles(["Celeste", "Life is Strange", "Zelda"], links, {"Zelda": None}, 10)
    assert links["Celeste"]["appid"] == 42 and links["Celeste"]["confidence"] == "sur"
    assert links["Life is Strange"]["confidence"] == "introuvable"
    assert links["Zelda"]["confidence"] == "manuel" and links["Zelda"]["appid"] is None
    diffs = f.refresh_links(links, {"Celeste": 95.0}, with_dates=True)
    assert links["Celeste"]["steamdb"] == 95.88 and links["Celeste"]["year"] == 2018
    assert round(diffs[0], 2) == 0.88


def test_estimation_depuis_la_recherche():
    assert f.estimate(92, 1234) == f.steamdb_rating(1135, 99)
    assert f.estimate(None, 10) is None and f.estimate(90, 0) is None


def test_drapeaux_coop():
    flags = f.coop_flags(fixture("appdetails_coop.json"))
    assert flags["coop"] and flags["coopOnline"] and flags["coopLocal"] and flags["remotePlay"]
    assert not f.coop_flags({"categories": [{"description": "Single-player"}]})["coop"]


def test_catalogue(monkeypatch, tmp_path):
    monkeypatch.setattr(f, "DATA", tmp_path)
    pages = [fixture("steamspy_all.json"), {}]

    def fake_get(url, params=None, **k):
        return pages.pop(0) if params and params.get("request") == "all" else None
    monkeypatch.setattr(f, "get", fake_get)

    def fake_enrich(e, appid):
        e["tags"] = ["indie"]
        return {"type": "dlc" if appid == 50 else "game"}
    monkeypatch.setattr(f, "enrich", fake_enrich)
    f.STATUS.update(problems=[], catalogue_added=0, catalogue_pages=0)
    f.update_catalogue()
    cat = json.loads((tmp_path / "catalogue_games.json").read_text())["games"]
    assert {g["appid"] for g in cat} == {10, 20}            # moyen, trop peu d'avis et DLC écartés
    state = json.loads((tmp_path / "catalogue_state.json").read_text())
    assert state == {"page": 0, "tours": 1, "echecs": 0}                # page vide : le tour recommence


def test_nouveautes_estimation_sans_appel(monkeypatch, tmp_path):
    import datetime as dt
    monkeypatch.setattr(f, "DATA", tmp_path)
    vieux = (f.TODAY - dt.timedelta(days=30)).isoformat()
    (tmp_path / "steam_games.json").write_text(json.dumps({"games": [
        {"appid": 123, "title": "Muri & Co", "releaseDate": vieux, "checked": f.TODAY.isoformat(), "enriched": "x", "tags": ["a"]}]}))
    row = {"appid": 123, "title": "Muri & Co", "date": f.TODAY - dt.timedelta(days=30), "pct": 92, "n": 1234}
    monkeypatch.setattr(f, "recent_releases", lambda d, p: [row])
    appels = []
    monkeypatch.setattr(f, "reviews", lambda a: appels.append(a) or (1, 1))
    f.STATUS.update(search_pages=1, problems=[], estimated_only=0)
    f.update_new_releases()
    g = json.loads((tmp_path / "steam_games.json").read_text())["games"][0]
    assert appels == [] and g["estime"] and g["steamdbN"] == 1234  # vérifié hier : estimation, pas d'appel


def test_catalogue_page_illisible_non_bloquante(monkeypatch, tmp_path):
    monkeypatch.setattr(f, "DATA", tmp_path)
    monkeypatch.setattr(f, "get", lambda *a, **k: None)
    f.STATUS.update(problems=[], warnings=[], catalogue_pages=0)
    f.update_catalogue()
    assert f.STATUS["problems"] == [] and f.STATUS["warnings"]
    assert json.loads((tmp_path / "catalogue_state.json").read_text())["page"] == 0
    # deuxième échec de suite sur la même page : on la saute
    f.STATUS.update(problems=[], warnings=[], catalogue_pages=0)
    f.update_catalogue()
    etat = json.loads((tmp_path / "catalogue_state.json").read_text())
    assert etat["page"] == 1 and etat["echecs"] == 0 and "sautée" in f.STATUS["warnings"][-1]


def test_liens_manuels_nom_corrige_et_verifie(monkeypatch):
    monkeypatch.setattr(f, "reviews", lambda appid: (0, 0) if appid == 4029400 else (95, 5))
    monkeypatch.setattr(f, "details", lambda appid: {"name": {1346020: "Wargroove 2"}.get(appid, "Tout autre chose")})
    f.STATUS.update(warnings=[])
    links = {"BioShock": {"appid": 4029400, "name": "BioShock", "confidence": "sur", "year": 2028}}
    f.link_titles(["Wargrove 2", "Celeste"], links, {"Wargrove 2": {"appid": 1346020, "nom": "Wargroove 2"}, "Celeste": 99}, 0)
    assert links["Wargrove 2"]["nom"] == "Wargroove 2"
    f.refresh_links(links, {}, with_dates=True)
    assert links["Wargrove 2"]["name"] == "Wargroove 2"
    assert links["BioShock"]["confidence"] == "doute"                       # homonyme sans avis
    assert len(f.STATUS["warnings"]) == 2 and "Celeste" in "".join(f.STATUS["warnings"])


def test_images_du_sheet(monkeypatch):
    appels = []
    monkeypatch.setattr(f, "details", lambda appid: appels.append(appid) or ({"header_image": "https://x/abc/header.jpg"} if appid == 1 else None))
    links = {"A": {"appid": 1, "confidence": "sur"}, "B": {"appid": 2, "confidence": "manuel"}, "C": {"appid": 3, "confidence": "doute"}}
    f.update_images(links)
    f.update_images(links)                       # déjà vu aujourd'hui : aucun nouvel appel
    assert appels == [1, 2] and links["A"]["image"].endswith("abc/header.jpg") and not links["B"].get("image")
    assert f.same_game("BioShock", "BioShock™ (2007)")
