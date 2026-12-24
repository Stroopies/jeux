import datetime as dt
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "scripts"))
import fetch_films as f

J = dt.date(2026, 12, 24)


def film(i, titre="X", note=8.0, votes=100000, annee=2020, original=None):
    return {"id": i, "titre": titre, "original": original or titre, "annee": annee, "duree": 100, "genres": ["Drama"], "note": note, "votes": votes}


def test_catalogue_garde_les_films_a_venir_sans_note():
    b = lambda i, t="movie", adulte="0": {"tconst": i, "titleType": t, "primaryTitle": i, "originalTitle": i, "isAdult": adulte, "startYear": "2027", "runtimeMinutes": "\\N", "genres": "\\N"}
    r = [{"tconst": "a", "averageRating": "7.1", "numVotes": "900"}, {"tconst": "s", "averageRating": "9", "numVotes": "900"}]
    c = f.catalogue([b("a"), b("s", "tvSeries"), b("n"), b("v"), b("x", adulte="1")], r, {"v", "x"})
    assert set(c) == {"a", "v"} and c["v"]["note"] is None and c["a"]["votes"] == 900


def test_date_francaise_d_abord():
    assert f.choisir_date([("2021-10-22", "Q30"), ("2021-09-15", "Q142"), ("2021-09-03", "Q38")]) == ("2021-09-15", True)
    assert f.choisir_date([("2026-07-17", "Q30"), ("2026-07-06", "Q84")]) == ("2026-07-17", False)
    assert f.choisir_date([]) == (None, False)


def test_suite_intrus_ecartes():
    cat = {"d": film("d", "Dune: Part One", annee=2021), "d2": film("d2", "Dune: Part Two", annee=2024), "c": film("c", "Spirited Away", annee=2001), "b": film("b", "Boyhood", annee=2014)}
    assert f.suite_de("d", {"d": {"d2"}}, cat) == "d2"
    assert f.suite_de("c", {"c": {"b"}}, cat) is None
    cat |= {"s": film("s", "Spider-Man: Into the Spider-Verse", annee=2018), "f": film("f", "Spider-Man: Far from Home", annee=2019), "a": film("a", "Spider-Man: Across the Spider-Verse", annee=2023)}
    assert f.suite_de("s", {"s": {"f", "a"}}, cat) == "a"


def test_themes():
    l = ["crime film", "@Martin Scorsese", "1990 films", "1990s gangster films", "Films set in Brooklyn", "Films shot in New Jersey", "Warner Bros. films", "Best Film BAFTA Award winners", "2001 anime films"]
    assert f.nettoyer_themes(l) == ["crime", "@Martin Scorsese", "gangster", "set in brooklyn"]


def test_choisir():
    cat = {s["id"]: s for s in (film("bon", note=8.5), film("neuf", note=6.8, votes=3000, annee=2026), film("vu", note=5, votes=9000), film("futur", note=None, votes=0, annee=2027), film("rate", note=4, votes=2000, annee=2026))}
    dates = {"neuf": ("2026-12-01", True), "futur": ("2027-02-03", True), "rate": ("2026-11-01", True)}
    m, n, p, a = f.choisir(cat, dates, {"vu": 900, "neuf": 100, "futur": 5000}, {"futur", "neuf"}, J)
    assert [[s["id"] for s in x] for x in (m, n, p, a)] == [["bon"], ["neuf"], ["vu", "neuf"], ["futur"]]


def test_compact():
    k = f.compact(film("a", "Colours of Time"), {"titre_fr": "La Venue de l'avenir", "pays": "India", "themes": []}, ("2025-05-22", True), 0, None)
    assert k["tf"] == "La Venue de l'avenir" and k["p"] == "IN" and k["d"] == "2025-05-22" and k["df"] and "w" not in k and "th" not in k
    assert "c" not in f.compact(film("b", note=None, votes=0), None, None, 5, None)


def test_index_sans_original_identique():
    import gzip, json
    gz, mini = f.index_recherche({"a": film("a", "Flow", original="Straume"), "b": film("b", "Heat")})
    assert json.loads(gzip.decompress(gz)) == [["a", "Flow", 2020, 8.0, 100000, "Straume"], ["b", "Heat", 2020, 8.0, 100000]] and mini == 2000


def test_robot_complet(monkeypatch, capsys):
    """Tout le robot, avec de fausses sources : aucune erreur, catalogue écrit, aucun titre dans le journal public."""
    import gzip, json
    monkeypatch.setattr(f.time, "sleep", lambda s: None)
    base = lambda i, t, a: {"tconst": i, "titleType": "movie", "primaryTitle": t, "originalTitle": t, "isAdult": "0", "startYear": str(a), "runtimeMinutes": "120", "genres": "Drama,Sci-Fi"}
    an = dt.date.today().year
    basics = [base("tt1", "Dune: Part One", 2021), base("tt2", "Dune: Part Two", 2024), base("tt3", "Secretville", an), base("tt4", "Demain", an + 1), base("tt5", "Boyhood", 2014)]
    ratings = [{"tconst": i, "averageRating": n, "numVotes": v} for i, n, v in (("tt1", "8.0", "900000"), ("tt2", "8.4", "800000"), ("tt3", "7.0", "5000"), ("tt5", "7.9", "300000"))]
    monkeypatch.setattr(f.fs, "telecharger", lambda nom: nom)
    monkeypatch.setattr(f.fs, "lignes", lambda nom: iter(basics if "basics" in nom else ratings))
    demain, hier = (dt.date.today() + dt.timedelta(days=60)).isoformat(), (dt.date.today() - dt.timedelta(days=30)).isoformat()

    def wiki(methode, url, data):
        if "sparql" in url:
            q = data["query"]
            ids = [i for i in ("tt1", "tt2", "tt3", "tt4", "tt5") if f'"{i}"' in q]
            v = lambda **k: {c: {"value": x} for c, x in k.items()}
            if "P156" in q:
                l = [v(i="tt1", t="tt2"), v(i="tt1", t="tt5")]
            elif "rangeSafe" in q:
                l = [v(i="tt4")]
            elif "psv:P577" in q:
                l = [v(i="tt4", d=demain + "T00:00:00Z", c="x/Q142"), v(i="tt3", d=hier + "T00:00:00Z")]
            elif "schema:about" in q:
                l = [v(i=i, imdb=i, t="Page " + i) for i in ids]
            else:
                l = [v(i=i, imdb=i, t="space opera film") for i in ids]
            return {"results": {"bindings": l}}
        p = {"categories": [{"title": "Category:Films about sand"}], "thumbnail": {"source": "https://x/a.jpg?utm=1"}, "extract": "Un résumé assez long pour être gardé par le robot des films, vraiment.", "pageviews": {hier: 500}}
        return {"query": {"pages": [{"title": t, **p} for t in data["titles"].split("|")]}}
    monkeypatch.setattr(f.fs, "appel_wikimedia", lambda: wiki)
    docs = {"film_liste": {"titres": [{"cle": "a", "t": "Dune", "imdb": "tt1", "s": "fini"}, {"cle": "b", "t": "Secretville", "s": "repere"}]}, "film_etat": {"series": {"tt3": {"s": "envie"}}}, "mal_films": {"ids": ["tt5"]}}

    class Doc:
        def __init__(self, nom): self.nom = nom
        exists = property(lambda self: self.nom in docs)
        def get(self): return self
        def to_dict(self): return docs[self.nom]
        def set(self, d): docs[self.nom] = d
        def collection(self, nom): return Col()

    class Col:
        def document(self, nom): return Doc(nom)
        def list_documents(self): return [Doc("u")]
    monkeypatch.setattr(f.fs, "connexion", Col, raising=True)
    Col.collection = lambda self, nom: Col()
    assert f.main() == 0
    k = {x["id"]: x for x in json.loads(gzip.decompress(docs["film_catalogue"]["gz"]))}
    assert k["tt1"]["su"] == "tt2" and k["tt4"]["d"] == demain and k["tt4"]["df"] and k["tt3"]["img"] == "https://x/a.jpg" and {"space opera", "about sand"} <= set(k["tt1"]["th"])
    assert "tt5" not in k   # présent sur MyAnimeList : il est dans Animés
    assert k["tt1"]["rl"] == "fr" and [x["confiance"] for x in docs["film"]["fiches"]] == ["manuel", "sur"]
    journal = capsys.readouterr().out
    assert "panne" not in journal and "Dune" not in journal and "Secretville" not in journal
