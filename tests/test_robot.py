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


def ligne_recherche(appid, pct, n):
    return (f'<a data-ds-appid="{appid}"><span class="title">Jeu {appid}</span><div class="search_released">Sep 21, 2024</div>'
            f'<span data-tooltip-html="Very Positive&lt;br&gt;{pct}% of the {n:,} user reviews for this game"></span></a>')


def faux_steam(monkeypatch, tmp_path, pages):
    """Recherche triée par avis, table des tags et GetItems, au format relevé le 23/12/2026."""
    monkeypatch.setattr(f, "DATA", tmp_path)
    monkeypatch.setitem(f.CONFIG, "catalogue", {"pages_max": 9, "pourcentage_min": 80, "note_steamdb_min": 80,
                                                "tailles": [[100, 2000, 2], [2000, 10 ** 9, 2]], "refaire_jours": 7, "durees_par_passage": 5, "minimum": 3})
    appels = []

    def get(url, params=None, **k):
        appels.append(url)
        if "search/results" in url:
            p = params["start"] // 100
            return {"results_html": pages[p]} if p < len(pages) and pages[p] is not None else None
        if "populartags" in url:
            return [{"tagid": 1, "name": "Indie"}, {"tagid": 2, "name": "Puzzle"}]
        if "GetItems" in url:
            ids = [i["appid"] for i in json.loads(params["input_json"])["ids"]]
            return {"response": {"store_items": [{"success": 1, "type": 4 if i == 50 else 0, "appid": i, "id": i, "name": f"Jeu {i}",
                    "tags": [{"tagid": 2}, {"tagid": 1}], "categories": {"supported_player_categoryids": [2, 38]},
                    "reviews": {"summary_filtered": {"review_count": 5000, "percent_positive": 95}}, "release": {"steam_release_date": 1726876800},
                    "assets": {"asset_url_format": f"steam/apps/{i}/${{FILENAME}}?t=1", "header": "abc/header.jpg"},
                    "basic_info": {"short_description": "Un jeu."}} for i in ids]}}
        return {"median_forever": 120}   # SteamSpy
    monkeypatch.setattr(f, "get", get)
    f.STATUS.update(problems=[], warnings=[], catalogue_added=0, catalogue_pages=0)
    return appels


def test_catalogue(monkeypatch, tmp_path):
    p1 = "".join(ligne_recherche(*x) for x in [(10, 97, 500), (20, 96, 90000), (30, 95, 300), (40, 91, 150), (50, 99, 9000), (60, 99, 60)])
    appels = faux_steam(monkeypatch, tmp_path, [p1, None, ligne_recherche(70, 70, 5000)])   # une page en panne, puis trop bas : arrêt
    (tmp_path / "sheet_steam.json").write_text(json.dumps({"x": {"appid": 30}}))
    f.update_catalogue()
    d = json.loads((tmp_path / "catalogue_games.json").read_text())
    assert [g["appid"] for g in d["games"]] == [10, 20, 40]      # déjà dans le sheet, trop peu d'avis et non-jeu écartés
    g = d["games"][0]
    assert d["tags"] == {"1": "indie", "2": "puzzle"} and g["tags"] == [2, 1] and g["coop"] and g["dureeMed"] == 2
    assert g["img"] == "steam/apps/10/abc/header.jpg?t=1" and g["date"] == "2024-09-21" and g["steamdbN"] == 5000
    assert json.loads((tmp_path / "descriptions.json").read_text())["textes"][0] == [10, "Un jeu."]
    n = len(appels)
    f.update_catalogue()                                         # refait seulement la semaine suivante
    assert len(appels) == n and f.STATUS["catalogue_games"] == 3 and not f.STATUS["problems"]


def test_catalogue_panne_garde_l_ancien(monkeypatch, tmp_path):
    faux_steam(monkeypatch, tmp_path, [])
    avant = json.dumps({"games": [{"appid": 1, "steamdb": 90, "tags": []}]})
    (tmp_path / "catalogue_games.json").write_text(avant)
    f.update_catalogue()
    assert f.STATUS["problems"] and (tmp_path / "catalogue_games.json").read_text() == avant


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


def test_adultes(monkeypatch, tmp_path):
    monkeypatch.setattr(f, "DATA", tmp_path)
    monkeypatch.setitem(f.CONFIG, "adultes", {"pages_max": 5, "avis_min": 20, "note_steamdb_min": 65, "refaire_jours": 2, "minimum": 1})
    it = lambda i, n, pct, d=(), tags=(), nom="Jeu", txt="Un jeu.": {
        "success": 1, "type": 0, "appid": i, "id": i, "name": nom, "content_descriptorids": list(d), "tags": [{"tagid": t} for t in tags],
        "reviews": {"summary_filtered": {"review_count": n, "percent_positive": pct}}, "basic_info": {"short_description": txt}}
    pages = [[it(1, 30, 90, [3]), it(2, 25, 88, [], [9130]), it(3, 10, 100, [3]), it(4, 500, 50, [3]), it(5, 5000, 95, [1, 5], [12095]), it(6, 90, 95, [3], [], "Jeu", "An underage story"),
              it(7, 90, 95, [3], [], "Class", "A story with a student."), it(8, 5, 95, [3], [77]), it(9, 900, 95, [], [77], "Vie d'école")]]

    def get(url, params=None, **k):
        if "populartags" in url:
            return [{"tagid": 9130, "name": "Hentai"}, {"tagid": 77, "name": "School"}]
        p = json.loads(params["input_json"])["query"]["start"] // 100
        return {"response": {"metadata": {"total_matching_records": 6}, "store_items": pages[p] if p < len(pages) else []}}
    monkeypatch.setattr(f, "get", get)
    f.STATUS.update(problems=[], warnings=[])
    f.update_adultes()
    d = json.loads((tmp_path / "adultes_games.json").read_text())
    assert [g["appid"] for g in d["games"]] == [1, 2] and all(g["adulte"] for g in d["games"]) and not f.STATUS["warnings"]
    assert d["ecartes"] == [6, 7, 8]   # le texte, le milieu scolaire et l'étiquette ; pas le jeu tout public (9)
    # Un jeu écarté ne revient pas par les autres fichiers ; les jeux normaux restent
    f.save("steam_games.json", {"games": [{"appid": 8, "title": "Jeu", "tags": []}, {"appid": 9, "title": "High School Story", "tags": ["school"]}, {"appid": 11, "title": "Rose", "tags": ["hentai", "school"]}]})
    f.ecrire_lignes("catalogue_games.json", {"tags": {"77": "school"}, "jour": "x"}, "games", [{"appid": 7, "title": "Class", "tags": []}, {"appid": 1, "title": "Jeu", "tags": [77]}, {"appid": 12, "title": "Persona", "tags": [77]}])
    f.nettoyer_mineurs()
    c = json.loads((tmp_path / "catalogue_games.json").read_text())
    assert [g["appid"] for g in json.loads((tmp_path / "steam_games.json").read_text())["games"]] == [9] and [g["appid"] for g in c["games"]] == [12] and c["jour"] == "x"
