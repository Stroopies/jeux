import gzip, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
import fetch_livres as f

J = "2026-12-25"


def b(i, titre, lecteurs, cat=1, note=4.0, votes=100, d="2020-01-01", serie=None, pos=None, genre="Fantasy", fr="", auteur="Ana Li", alt=()):
    return {"id": i, "title": titre, "slug": f"x{i}", "release_date": d, "rating": note, "ratings_count": votes, "users_count": lecteurs, "book_category_id": cat, "literary_type_id": 1, "compilation": False, "cached_image": f"{f.IMAGES}{i}.jpg",
            "cached_tags": {"Genre": [{"tag": genre}, {"tag": "General"}], "Mood": [{"tag": "dark"}, {"tag": "17358"}]}, "cached_contributors": [{"author": {"name": auteur}, "contribution": "Author"}, {"author": {"name": "Voix"}, "contribution": "Narrator"}],
            "alternative_titles": list(alt), "description": "<p>Texte.</p>", "canonical_id": None, "featured_book_series": {"position": pos, "series": {"id": serie, "name": f"Série {serie}", "primary_books_count": 3}} if serie else None, "editions": [{"title": fr}] if fr else []}


t = lambda p, i, d="2020-01-01", l=10, n=4.0, v=10, **k: {"position": p, "book": {"id": i, "title": f"Tome {p}", "release_date": d, "rating": n, "ratings_count": v, "users_count": l, "canonical_id": None, "compilation": False, **k}}


def test_alleger():
    x = f.alleger(b(1, "Harry", 9, serie=5, pos=1, fr="Harry à l'école (Livre audio)"))
    assert x["g"] == ["fantasy"] and x["m"] == ["dark"] and x["au"] == ["Ana Li"] and x["s"] == 5 and x["fr"] == "Harry à l'école" and x["r"] == "Texte."


def test_tomes_et_serie():
    s = {"id": 5, "name": "Saga", "slug": "saga", "is_completed": False, "book_series": [t(1, 1, "2019-01-01", 50, 5.0, 30), t(1, 9, l=2), t(1.5, 8), t(2, 2, "2020-05-01", v=10), t(3, 3, "2027-03-01", 5), t(1963, 7), {**t(4, 4), "book": {**t(4, 4)["book"], "compilation": True}}]}
    k = f.fiche_serie(s, [f.alleger(b(1, "Tome 1", 50, serie=5, pos=1))], "livre", J)
    assert [x[0] for x in k["tm"]] == [1, 2, 3] and k["dc"] == 2 and k["de"] == "2020-05-01" and k["av"] == [3, "Tome 3", "2027-03-01"] and k["et"] == "cours" and k["n"] == 9.5 and k["g"] == ["Fantasy"]


def test_relier_bd():
    wiki = {"Q1": {"fr": "Les Tuniques bleues", "en": None, "au": ["Raoul Cauvin"]}, "Q2": {"fr": "Le Départ", "en": None, "au": ["Autre Nom"]}}
    s = {"id": 1, "name": "Les Tuniques Bleues", "au": ["Raoul Cauvin"], "book_series": []}
    assert list(f.relier_bd(wiki, [s, {"id": 2, "name": "Le Départ", "au": ["Ana Li"], "book_series": []}], [])) == ["Q1"]   # même nom sans auteur commun : refusé
    assert "Tuniques Bleues" in f.variantes("Les Tuniques bleues")


def test_paquets():
    d = {f"l:{i}": f"titre {i}" * 5 for i in range(500)}
    p = f.paquets(d, 2500)
    lus = [json.loads(gzip.decompress(x)) for x in p]
    assert len(p) > 1 and sum(map(len, lus)) == 500 and all(f.zlib.crc32(i.encode()) % len(p) == n for n, x in enumerate(lus) for i in x)


def test_robot_entier(monkeypatch, capsys):
    class Doc:
        def __init__(s, v=None): s.v = v
        def get(s): return s
        @property
        def exists(s): return s.v is not None
        def to_dict(s): return s.v
        def set(s, v): s.v = v
    class Col(dict):
        def document(s, n): return s.setdefault(n, Doc())
    dig = Col(serie_liste=Doc({}), livre_etat=Doc({"series": {"l:1": {"s": "encours", "ch": 1, "titre": "Secret"}}}))
    monkeypatch.setattr(f.fs, "connexion", lambda: type("Db", (), {"collection": lambda s, n: Col(mangakas=Doc({"gz": f.fs.paquet({f.fm.cle_auteur("Ana Li"): ["autre"]})})) if n == "robot_dig" else type("U", (), {"list_documents": lambda s: [type("V", (), {"collection": lambda s, n: dig})()]})()})())
    monkeypatch.setenv("FIREBASE_SERVICE_ACCOUNT", "x"); monkeypatch.setenv("HARDCOVER_TOKEN", "x")
    romans, bds = [b(1, "Secret", 500, serie=5, pos=1, fr="Le Secret"), b(2, "Seul", 90, d="2026-11-01", alt=["Alone"])], [b(3, "Watch", 300, cat=4), b(4, "Naru", 900, cat=4, genre="Manga")]
    wd = {"Q1": {"fr": "Lanfeust", "en": None, "art": "Lanfeust", "au": ["Didier Tarquin"], "g": ["fantasy comics"], "d": "1994-01-01", "fin": ""}, "Q2": {"fr": "Inconnue", "en": None, "art": "Inconnue", "au": [], "g": [], "d": "", "fin": ""}}
    def hc(q, **v):
        if "books_trending" in q: return {"books_trending": {"ids": [2, 1] if not v["o"] else []}}
        if "{name:" in q: return {"series": [{"id": 8, "name": "Lanfeust", "slug": "l", "is_completed": None, "book_series": [t(1, 80, "1994-01-01", 18, 4.0, 7, cached_contributors=[{"author": {"name": "Didier Tarquin"}, "contribution": None}], cached_image=f.IMAGES + "z.jpg")]}]}
        if "series(where" in q: return {"series": [{"id": 5, "name": "Saga", "slug": "saga", "is_completed": True, "book_series": [t(1, 1, l=500), t(2, 20)]}]}
        c = v["w"].get("book_category_id") or {}
        return {"books": bds if c.get("_eq") == 4 else romans if c.get("_in") and "release_date" not in v["w"] else []}
    monkeypatch.setattr(f, "hc", hc)
    monkeypatch.setattr(f.fs, "appel_wikimedia", lambda: None); monkeypatch.setattr(f, "series_bd", lambda a, b=(): wd); monkeypatch.setattr(f, "series_wikipedia", lambda a: {"Q1"}); monkeypatch.setattr(f, "vues_fr", lambda a, t: {"Lanfeust": 40, "Inconnue": 5})
    assert f.main() == 0
    lu = lambda n: json.loads(gzip.decompress(dig[n].v["gz"]))
    k, bd = {x["id"]: x for x in lu("livre_catalogue")}, {x["id"]: x for x in lu("bd_catalogue")}
    assert set(k) == {"s:5", "l:2"} and k["s:5"]["tm"] and k["l:2"]["w"] > k["s:5"]["w"] and dig["livre"].v["alias"] == {"l:1": "s:5"}
    assert set(bd) == {"l:3", "w:Q1", "w:Q2"} and bd["w:Q1"]["img"] == "z.jpg" and bd["w:Q1"]["ty"] == "fb" and bd["w:Q1"]["n"] == 8 and "n" not in bd["w:Q2"]
    assert lu("livre_noms0") == {"s:5": "Secret|Le Secret|Tome 1|Tome 2", "l:2": "Alone"} and lu("bd_fiches0")["w:Q1"]["th"][0] == "fantasy comics"
    assert "Secret" not in capsys.readouterr().out.replace("Secret FIREBASE", "")


def test_mangas_dates_albums():
    m = lambda i, cat, manga, lecteurs=100, nom=None: {"id": i, "t": "T", "sn": nom, "cat": cat, "manga": manga, "l": lecteurs, "s": 1, "ln": False, "trait": False, "au": ["Ana Li"]}
    A = {f.fm.cle_auteur("Ana Li"): ["x"]}
    assert f.est_manga([m(1, 1, False, 300), m(2, 4, True, 100)], A) and not f.est_manga([m(1, 1, False, 900), m(2, 1, True, 100)], A) and not f.est_manga([m(1, 4, True)], {})
    assert f.est_manga([m(1, 4, False, nom="Apothecary (Manga)")], {}) and not f.est_manga([m(1, 1, True, nom="Heaven (Novel)")], A)
    c = lambda **k: f.part_dessin({"Genre": [{"tag": a, "count": n} for a, n in k.items()]})
    assert c(Comics=4, Fantasy=10) >= 0.3 > c(Comics=1, Fantasy=100)
    assert [x[0] for x in f.tomes([t(1, 1, compilation=True), t(2, 2, compilation=True)], J)] == [1, 2]
    assert f.date("0010-01-01") == "" and f.date("1965-01-01")
    u = "http://www.wikidata.org/entity/"
    v = lambda **k: {a: {"value": b} for a, b in k.items()}
    def appel(m, url, data):
        q = data["query"]
        if "DISTINCT" in q: return {"results": {"bindings": [v(s=u + "Q1"), v(s=u + "Q2")]}}
        return {"results": {"bindings": [v(s=u + "Q1", fr="Thorgal", d="1977-01-01T00"), v(s=u + "Q2", fr="Alinoë")] if "?mul" in q else [v(s=u + "Q1", c="au", t="Jean Van Hamme", x=u + "Q9"), v(s=u + "Q2", c="serie", x=u + "Q1")]}}
    assert f.series_bd(appel) == {"Q1": {"fr": "Thorgal", "en": "", "art": "", "au": ["Jean Van Hamme"], "g": [], "d": "1977-01-01", "fin": ""}}


def test_mangas_par_auteur():
    A = {f.fm.cle_auteur("MIURA Kentarou"): ["berserk"], f.fm.cle_auteur("Stan Lee"): ["ultimo"], f.fm.cle_auteur("Osamu Dazai"): ["nolongerhuman"]}
    m = lambda titre, auteur, cat=4, bulle=True: [{"t": titre, "s": None, "sn": None, "cat": cat, "bulle": bulle, "trait": bulle, "ln": False, "d": "2021-01-01", "l": 10, "au": [auteur]}]
    p = {1: m("Berserk Deluxe Edition", "Kentaro Miura"), 2: m("Autre dessin", "Kentaro Miura"), 3: m("Ultimo", "Stan Lee"), 4: m("Spider", "Stan Lee"), 5: m("Hulk", "Stan Lee"), 6: m("No Longer Human", "Osamu Dazai", 1, False), 7: m("Berserk (Light Novel)", "Kentaro Miura", 1)}
    assert f.mangas_reconnus(p, A) == {1, 2, 3}   # un auteur de comics qui a signé un manga garde ses comics ; un roman adapté reste un roman


def test_univers_ignore(monkeypatch):
    assert f.fiche_livre(f.alleger(b(1, "Futur", 9, d="2027-01-01")), "livre", J)["de"] == ""


def test_light_novels_dans_livres():
    x = lambda nom, cat=4, **k: [{"sn": nom, "t": "Tome", "cat": cat, "trait": True, "ln": False, "l": 9, **k}]
    assert f.est_roman(x("Re:ZERO (Light Novel)")) and f.est_roman(x("Omniscient Reader (Web Novel)")) and f.est_roman(x("The Walking Dead: Novels")) and f.est_roman(x("Log Horizon", ln=True))
    assert not any(f.est_roman(x(n)) for n in ("The Acme Novelty Library", "Spent: A Comic Novel", "Dune: The Graphic Novel", "Overlord (Manga)"))
    assert not f.est_dessine(x("Re:ZERO (Light Novel)")) and f.est_dessine(x("Watchmen")) and f.part_dessin({"Genre": [{"tag": "Comics", "count": 1}, {"tag": "War", "count": 1}]}, 3) == 0
    m = [{"t": "The Summer Hikaru Died", "s": 1, "sn": None, "cat": 4, "bulle": False, "ln": False, "l": 9, "d": "2022-01-01", "au": ["Mokumokuren"]}]
    assert f.mangas_reconnus({1: m}, {}, {"summerhikarudied": (2021, 18000)}) == {1} and not f.mangas_reconnus({1: m}, {}, {"summerhikarudied": (2014, 18000)})
    assert f.fm.cle_auteur("Kohta Hirano") == f.fm.cle_auteur("HIRANO Kouta") and f.fm.cle_auteur("Yuhki Kamatani") == f.fm.cle_auteur("KAMATANI Yuuki")
