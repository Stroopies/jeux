import datetime as dt, gzip, json, pathlib, sys

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "scripts"))
import fetch_animes as f


def l(i, titre, note, votes, annee, en="", typ="tv"):
    return {"id": i, "title": titre, "alternative_titles": {"en": en}, "mean": note, "num_scoring_users": votes, "start_season": {"year": annee}, "media_type": typ}


def test_base_titre():
    assert len({f.base_titre(t) for t in ("Jujutsu Kaisen", "Jujutsu Kaisen 2nd Season", "Jujutsu Kaisen Season 3", "Jujutsu Kaisen: Season 2 Part 2")}) == 1
    assert f.base_titre("86") == "86" and f.base_titre("Mob Psycho 100 III") == f.base_titre("Mob Psycho 100 II")


def test_mal_moyenne_des_saisons_et_remakes_separes():
    s = lambda t, a, fin=None: {"titre": t, "original": t, "annee": a, "fin": fin}
    lignes = [l(1, "Fruits Basket", 7.7, 1000, 2001), l(2, "Fruits Basket 1st Season", 8.2, 3000, 2019, "Fruits Basket"), l(3, "Fruits Basket 2nd Season", 8.6, 1000, 2020), l(4, "Fruits Basket Film", 9.9, 9000, 2022, "Fruits Basket", "movie")]
    r = f.relier_mal(lignes, {"vieux": s("Fruits Basket", 2001, 2001), "neuf": s("Fruits Basket", 2019)}, {})
    assert r == {"vieux": (7.7, 1000), "neuf": (8.3, 3000)}
    assert f.relier_mal([l(9, "Titre japonais", 9.0, 500, 2023)], {"x": s("Titre anglais", 2023)}, {"x": {"9"}}) == {"x": (9.0, 500)}


def test_score():
    assert f.score(9.0, 2000) == 8.0 and f.score(8.0, 0) == 7.0
    assert f.score(8.0, 10000, (9.0, 500000)) > f.score(8.0, 10000)


def test_robot_complet(monkeypatch, capsys, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(f.time, "sleep", lambda s: None)
    monkeypatch.setattr(f.fs, "est_anime", f.fs.est_anime)   # remis en place après le test
    monkeypatch.setenv("MAL_CLIENT_ID", "clé-secrète")
    b = lambda i, t, a, g="Animation,Action": {"tconst": i, "titleType": "tvSeries", "primaryTitle": t, "originalTitle": t, "isAdult": "0", "startYear": str(a), "endYear": "\\N", "genres": g}
    an = dt.date.today().year
    src = {"basics": [b("tt1", "Bidule", 2020), b("tt2", "Machin", an), b("tt3", "Vraie série", 2020, "Drama")], "ratings": [{"tconst": i, "averageRating": n, "numVotes": v} for i, n, v in (("tt1", "8.8", "90000"), ("tt2", "7.5", "900"), ("tt3", "9.0", "90000"))],
           "episode": [{"tconst": "e", "parentTconst": "tt1", "seasonNumber": "2", "episodeNumber": "1"}]}
    monkeypatch.setattr(f.fs, "telecharger", lambda nom: nom)
    monkeypatch.setattr(f.fs, "lignes", lambda nom: iter(src[nom.split(".")[1]]))
    hier = (dt.date.today() - dt.timedelta(days=9)).isoformat()
    show = lambda n, i: {"id": n, "name": i, "externals": {"imdb": i}, "language": "Japanese", "premiered": hier, "weight": 90, "type": "Animation", "url": "u", "image": {"medium": "img"}, "summary": "<p>r</p>"}

    def appel(url, params=None, pause=0):
        if url == "/shows":
            return [show(1, "tt1"), show(2, "tt2"), show(3, "tt3")] if params["page"] == 0 else None
        return {**show(1, "tt1"), "_embedded": {"previousepisode": {"airdate": hier}, "seasons": [{"number": 1, "premiereDate": "2020-01-01"}]}}
    monkeypatch.setattr(f.fs, "appel", appel)
    monkeypatch.setattr(f.fs, "vues_wikipedia", lambda ids: {i: 50 for i in ids})
    monkeypatch.setattr(f.fs, "themes_wiki", lambda ids: {i: ["ninja"] for i in ids})
    monkeypatch.setattr(f.fs, "appel_wikimedia", lambda: None)
    monkeypatch.setattr(f.fs, "wikidata", lambda *a: [])
    monkeypatch.setattr(f, "lire_mal", lambda cle: [l(5, "Bidule", 8.9, 800000, 2020)])
    docs = {"anime_liste": {"titres": [{"cle": "tt1", "t": "tt1", "imdb": "tt1", "s": "fini"}]}, "anime_etat": {"series": {"tt2": {"s": "envie"}}}}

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
        def collection(self, nom): return Col()
    monkeypatch.setattr(f.fs, "connexion", Col)
    assert f.main() == 0
    k = {x["id"]: x for x in json.loads(gzip.decompress(docs["anime_catalogue"]["gz"]))}
    assert set(k) == {"tt1", "tt2"} and k["tt1"]["mn"] == 8.9 and k["tt1"]["de"] == hier and k["tt1"]["sa"] == 2 and k["tt2"]["l"] == "Japanese"
    assert docs["anime"]["mal"] and docs["anime"]["fiches"][0]["dates"]["saisons"] == 1 and "tt2" in docs["anime"]["dates"]
    j = capsys.readouterr().out
    assert "panne" not in j.replace("0 panne(s)", "") and not any(x in j for x in ("Bidule", "Machin", "clé-secrète"))


def test_mal_lien_manuel_et_parentheses():
    s = {"titre": "Titre IMDb", "original": "Titre IMDb", "annee": 2012, "fin": None}
    r = f.relier_mal([l(14719, "Partie un", 8.0, 1000, 2012), l(20899, "Partie deux", 9.0, 1000, 2014)], {"tt2359704": s}, {})
    assert r == {"tt2359704": (8.5, 1000)}
    assert f.base_titre("Bidule (TV)") == f.base_titre("Bidule (2012)") == f.base_titre("Bidule")
