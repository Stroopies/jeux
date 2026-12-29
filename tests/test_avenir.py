import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
import fetch_avenir as f


def it(i, nom, aff=None, t=None, tags=(), desc="", mature=()):
    return {"success": 1, "type": 0, "appid": i, "name": nom, "is_coming_soon": True, "release": {"is_coming_soon": True, "coming_soon_display": aff, "steam_release_date": t}, "tags": [{"tagid": x} for x in tags],
            "assets": {"header": "h.jpg", "asset_url_format": f"steam/apps/{i}/${{FILENAME}}?t=1"}, "basic_info": {"short_description": desc}, "content_descriptorids": list(mature)}


def test_fin_periode():
    assert f.fin_periode("2027-02-01T00", 10) == ("2027-02-28", "m") and f.fin_periode("2027-01-01", 9) == ("2027-12-31", "a") and f.fin_periode("2027-03-04", 11) == ("2027-03-04", "j")


def test_rang_estime():
    r = [(1000, 3), (900, 5), (800, 10), (100, 200), (90, 300), (80, 250)]
    assert f.rang_estime(950, r) <= 10 and f.rang_estime(85, r) >= 200 and f.rang_estime(0, r) == 2000


def test_robot(monkeypatch, tmp_path):
    items = {1: it(1, "Fable", "date_full", 1803398400, [19]), 2: it(2, "Witcher", "text_tba"), 3: it(3, "Trimestre", "date_quarter", 1806476400), 4: {**it(4, "Déjà sorti"), "is_coming_soon": False, "release": {}},
             5: it(5, "Rose", "date_year", 1830240000, [9130], mature=[3]), 6: it(6, "Interdit", None, None, [9130], "a loli game", [3]), 7: it(7, "Classe", None, None, [9130, 77], "Un jeu", [3])}
    def get(url, params=None, **k):
        if "search/results" in url:
            return {"results_html": "".join(f'<a href="x" data-ds-appid="{i}"><span class="title">t</span></a>' for i in (1, 2, 3, 4))} if params["start"] == 0 else {"results_html": ""}
        if "GetItems" in url:
            return {"response": {"store_items": [items[x["appid"]] for x in json.loads(params["input_json"])["ids"]]}}
        if "Query" in url:
            return {"response": {"store_items": [items[5], items[6], items[7]] if json.loads(params["input_json"])["query"]["start"] == 0 else []}}
        return [{"tagid": 19, "name": "Action"}, {"tagid": 9130, "name": "Hentai"}, {"tagid": 77, "name": "School"}]
    monkeypatch.setattr(f.fs, "get", get)
    monkeypatch.setattr(f.fs, "DATA", tmp_path)
    monkeypatch.setattr(f, "MINIMUM", 2)
    fiches = [{"t": "Fable (2027 video game)", "steam": "1", "pl": "Xbox Series X and Series S", "d": "2099-02-23T00:00:00Z", "pr": "11"}, {"t": "Duskbloods", "pl": "Nintendo Switch 2", "d": "2099-01-01T00:00:00Z", "pr": "9"},
              {"t": "Duskbloods", "pl": "Nintendo Switch 2", "d": "2099-03-18T00:00:00Z", "pr": "11"}, {"t": "Vieux", "d": "2020-01-01T00:00:00Z", "pr": "11"}, {"t": "Sans date", "pl": "PlayStation 5"}]
    monkeypatch.setattr(f.fw, "sparql", lambda q: fiches if "VALUES" in q else [{"s": "http://www.wikidata.org/entity/Q1"}])
    monkeypatch.setattr(f.fw, "appel", lambda u, d: {"query": {"categorymembers": [{"title": "Sans date"}]}})
    monkeypatch.setattr(f.fw, "wiki", lambda titres, taille, **p: {t: {"pageprops": {"wikibase_item": "Q2"}, "pageviews": {"a": 700, "b": None}, "thumbnail": {"source": "https://x/a.jpg?utm=1"}, "extract": "Un\n jeu."} for t in titres})
    assert f.main() == 0
    d = json.loads((tmp_path / "avenir_games.json").read_text())
    g = {x["title"]: x for x in d["games"]}
    assert set(g) == {"Fable", "Witcher", "Trimestre", "Rose", "Duskbloods", "Sans date"} and d["tags"] == {"19": "action", "9130": "hentai"}
    assert g["Fable"]["date"] == "2027-02-23" and g["Fable"]["p"] == "j" and g["Fable"]["plat"] == ["PC", "Xbox"] and "p" not in g["Witcher"] and g["Trimestre"]["p"] == "t"
    assert g["Rose"]["adulte"] and g["Rose"]["rang"] == 5001 and g["Duskbloods"]["date"] == "2099-03-18" and g["Duskbloods"]["plat"] == ["Switch 2"] and g["Duskbloods"]["rang"] == 1
    # Wikipédia en panne : les jeux console de la veille restent
    monkeypatch.setattr(f.fw, "sparql", lambda q: 1 / 0)
    assert f.main() == 0
    assert "Duskbloods" in {x["title"] for x in json.loads((tmp_path / "avenir_games.json").read_text())["games"]}
