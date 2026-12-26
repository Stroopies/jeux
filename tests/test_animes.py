import datetime as dt, gzip, json, pathlib, sys

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "scripts"))
import fetch_animes as f


def l(i, titre, note, votes, date, en="", typ="tv", liens=(), statut="finished_airing"):
    return {"id": i, "title": titre, "alternative_titles": {"en": en}, "mean": note, "num_scoring_users": votes, "start_date": date, "start_season": {"year": int(date[:4])}, "media_type": typ, "status": statut,
            "genres": [{"name": "Isekai"}], "main_picture": {"medium": f"https://cdn.myanimelist.net/images/anime/1/{i}.jpg"}, "num_episodes": 12, "related_anime": [{"node": {"id": r}, "relation_type": x} for r, x in liens]}


SAGA = [l(1, "Sorciers", 8.5, 2000000, "2020-10-03", liens=[(2, "prequel"), (3, "sequel"), (8, "summary"), (9, "side_story")]), l(2, "Sorciers 0 Movie", 8.4, 1100000, "2021-12-24", "Sorciers 0", "movie", [(1, "sequel")]),
        l(3, "Sorciers 2nd Season", 8.7, 900000, "2023-07-06", "Sorciers Season 2", liens=[(1, "prequel"), (4, "sequel")]), l(4, "Sorciers: Shimetsu Part 2", 8.6, 300000, "2026-01-08", "Sorciers Season 3 Part 2", liens=[(3, "prequel"), (5, "sequel")]),
        l(5, "Sorciers 4th Season", None, 0, "2027-04", "Sorciers Season 4", statut="not_yet_aired"), l(8, "Sorciers Recap", 7.0, 9000, "2021-05-01", typ="movie"), l(9, "Sorciers: le voyage", 7.5, 20000, "2022-02-01", typ="movie")]


def liens_faux(lignes, minutes=5, memo=None):
    x = f.Liens("cle", {a["id"]: {k: v for k, v in a.items() if k != "related_anime"} for a in lignes}, memo if memo is not None else {}, minutes)
    return x


def brancher(monkeypatch, lignes):
    par = {a["id"]: a for a in lignes}
    monkeypatch.setattr(f.time, "sleep", lambda s: None)
    monkeypatch.setattr(f, "appel_mal", lambda cle, url, params: dict(par[int(url.split("/")[-1])]) if "ranking" not in url else {"data": [{"node": {k: v for k, v in a.items() if k != "related_anime"}} for a in lignes] if not params["offset"] else []})


def test_base_titre():
    assert len({f.base_titre(t) for t in ("Jujutsu Kaisen", "Jujutsu Kaisen 2nd Season", "Jujutsu Kaisen Season 3", "Jujutsu Kaisen: Season 2 Part 2")}) == 1
    assert f.base_titre("86") == "86" and f.base_titre("Mob Psycho 100 III") == f.base_titre("Mob Psycho 100 II")
    assert f.base_titre("Bidule (TV)") == f.base_titre("Bidule (2012)") == f.base_titre("Bidule")


def test_numeros():
    assert f.numeros("Attack on Titan Season 3 Part 2") == (3, 2) and f.numeros("Overlord IV") == (4, None) and f.numeros("Mob Psycho 100") == (None, None) and f.numeros("Re:Zero 2nd Season Part 2") == (2, 2)
    assert f.numeros("86") == (None, None) and f.numeros("Bungo Stray Dogs 2") == (2, None)


def test_saisons_et_films_sur_une_fiche(monkeypatch):
    brancher(monkeypatch, SAGA)
    li = liens_faux(SAGA)
    par, films = f.chaines({"tt1": {1}}, li)
    et = f.etapes(par["tt1"], films["tt1"], li.lignes)
    assert [(e[0], e[2], e[3], e[4], e[10]) for e in et] == [(1, "s", 1, None, 0), (8, "f", None, None, 1), (2, "f", None, None, 0), (9, "f", None, None, 1), (3, "s", 2, None, 0), (4, "s", 3, 2, 0), (5, "s", 4, None, 0)]
    assert et[0][8] == "1/1.jpg"
    # chaque étape compte moitié moins que la précédente ; la parallèle et la non sortie ne comptent pas
    n = (8.5 + 8.4 / 2 + 8.7 / 4 + 8.6 / 8) / (1 + 1 / 2 + 1 / 4 + 1 / 8)
    assert f.note_restante(et, None) == (round(n, 2), 2000000) and f.note_restante([], None) is None


def test_resumes_et_parties(monkeypatch):
    a = [l(1, "Titans", 8, 9, "2013-01-01", liens=[(2, "sequel")]), l(2, "Titans Part 3: Poussière", 8, 9, "2014-01-01", liens=[(1, "prequel"), (3, "sequel")]), l(3, "Titans: Final Season", 8, 9, "2020-01-01", liens=[(4, "sequel")]),
         l(4, "Titans: Final Season Part 2", 8, 9, "2022-01-01", liens=[(5, "sequel"), (6, "summary")]), l(5, "Titans: Final Season - Fin", 8, 9, "2023-01-01", liens=[(7, "sequel")]), l(6, "Titans le résumé", 8, 9, "2024-01-01", typ="movie"), l(7, "Titans Recaps", 8, 9, "2025-01-01", liens=[(8, "sequel")]), l(8, "Autre course", 9, 9, "2026-01-01", liens=[(7, "prequel")])]
    brancher(monkeypatch, a)
    li = liens_faux(a)
    par, films = f.chaines({"B": {8}, "A": {1}}, li, siens={"A"})
    assert sorted(par["A"]) == [1, 2, 3, 4, 5, 7] and par["B"] == [8] and films == {"A": [6]}   # 7 va à l'œuvre qui la précède
    assert [(e[0], e[3], e[4]) for e in f.etapes(par["A"], films["A"], li.lignes)] == [(1, 1, None), (2, 2, None), (3, 3, None), (4, 3, 2), (5, 3, 3), (6, None, None)]


def test_bonus_et_resumes_dans_la_chaine(monkeypatch):
    a = [l(1, "Abysse", 8, 9, "2017-01-01", liens=[(2, "sequel"), (3, "summary"), (3, "sequel")]), l(2, "Journal", 7, 9, "2018-01-01", typ="ona", liens=[(4, "sequel")]), l(3, "Aube", 8, 9, "2019-01-01", typ="movie"), l(4, "Abysse 2", 8, 9, "2020-01-01")]
    a[1]["average_episode_duration"] = 300
    brancher(monkeypatch, a)
    li = liens_faux(a)
    par, films = f.chaines({"A": {1}}, li)
    assert [(e[0], e[3], e[10]) for e in f.etapes(par["A"], films["A"], li.lignes)] == [(1, 1, 0), (3, None, 1), (4, 2, 0)]
    assert len(f.etapes([2], [], li.lignes)) == 1   # une œuvre faite seulement d'épisodes courts garde sa note


def test_deux_oeuvres_reliees_restent_separees(monkeypatch):
    a = [l(1, "Naru", 8, 9, "2002-01-01", liens=[(2, "sequel")]), l(2, "Naru Shippu", 8, 9, "2007-01-01", liens=[(1, "prequel"), (3, "sequel")]), l(3, "Le dernier film", 8, 9, "2014-01-01", typ="movie", liens=[(2, "prequel")])]
    brancher(monkeypatch, a)
    par, _ = f.chaines({"ttA": {1}, "ttB": {2}}, liens_faux(a))
    assert par == {"ttA": [1], "ttB": [2, 3]}


def test_liens_gardes_et_budget(monkeypatch):
    brancher(monkeypatch, SAGA)
    li = liens_faux(SAGA)
    li.de(1)
    li2 = liens_faux(SAGA, memo=json.loads(json.dumps(li.memo)))
    assert li2.de(1)[0] == [2, "prequel"] and li2.lus == 0
    li3 = liens_faux(SAGA, minutes=-1)
    assert li3.de(1) == [] and li3.manques == 1


def test_graines_remakes_separes():
    s = lambda t, a, fin=None: {"titre": t, "original": t, "annee": a, "fin": fin}
    lignes = {a["id"]: a for a in [l(1, "Fruits Basket", 7.7, 1000, "2001-07-05"), l(2, "Fruits Basket 1st Season", 8.2, 3000, "2019-04-06", "Fruits Basket"), l(9, "Titre japonais", 9.0, 500, "2023-01-01")]}
    r = f.graines(lignes, {"vieux": s("Fruits Basket", 2001, 2001), "neuf": s("Fruits Basket", 2019), "x": s("Titre anglais", 2023)}, {"x": {9, 777}})
    assert r == {"vieux": {1}, "neuf": {2}, "x": {9}}


def test_score():
    assert f.score(9.0, 2000) == 8.0 and f.score(None, 0) == 7.0
    assert f.score(5.0, 90000, (9.0, 20000)) == 8.0


def test_robot_complet(monkeypatch, capsys, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(f.time, "sleep", lambda s: None)
    monkeypatch.setattr(f.fs, "est_anime", f.fs.est_anime)   # remis en place après le test
    monkeypatch.setenv("MAL_CLIENT_ID", "clé-secrète")
    b = lambda i, t, a, g="Animation,Action": {"tconst": i, "titleType": "tvSeries", "primaryTitle": t, "originalTitle": t, "isAdult": "0", "startYear": str(a), "endYear": "\\N", "genres": g}
    an = dt.date.today().year
    film = {"tconst": "tt9", "titleType": "movie", "primaryTitle": "Le Chateau", "originalTitle": "Chato", "isAdult": "0", "startYear": "2004", "runtimeMinutes": "119", "genres": "Animation,Fantasy"}
    src = {"basics": [film, b("tt1", "Bidule", 2020), b("tt2", "Machin", an), b("tt3", "Vraie série", 2020, "Drama"), b("tt4", "Tout neuf", an), b("tt5", "Série neuve", an, "Drama")], "ratings": [{"tconst": i, "averageRating": n, "numVotes": v} for i, n, v in (("tt1", "8.8", "90000"), ("tt2", "7.5", "900"), ("tt3", "9.0", "90000"), ("tt9", "8.2", "500000"))],
           "episode": [{"tconst": "e", "parentTconst": "tt1", "seasonNumber": "2", "episodeNumber": "1"}]}
    monkeypatch.setattr(f.fs, "telecharger", lambda nom: nom)
    monkeypatch.setattr(f.fs, "lignes", lambda nom: iter(src[nom.split(".")[1]]))
    hier = (dt.date.today() - dt.timedelta(days=9)).isoformat()
    show = lambda n, i: {"id": n, "name": i, "externals": {"imdb": i}, "language": "Japanese", "premiered": hier, "weight": 90, "type": "Animation", "url": "u", "image": {"medium": "img"}, "summary": "<p>r</p>"}

    def appel(url, params=None, pause=0):
        if url == "/shows":
            return [show(1, "tt1"), show(2, "tt2"), show(3, "tt3"), show(4, "tt4"), show(5, "tt5")] if params["page"] == 0 else None
        return {**show(1, "tt1"), "_embedded": {"episodes": [{"season": 1, "airdate": hier}], "seasons": [{"number": 1, "premiereDate": "2020-01-01"}]}}
    monkeypatch.setattr(f.fs, "appel", appel)
    monkeypatch.setattr(f.fs, "vues_wikipedia", lambda ids: {i: 50 for i in ids})
    monkeypatch.setattr(f.fs, "themes_wiki", lambda ids: {i: ["ninja"] for i in ids})
    monkeypatch.setattr(f.fs, "appel_wikimedia", lambda: None)
    monkeypatch.setattr(f.fs, "wikidata", lambda *a: [])
    mal = [l(5, "Bidule", 8.9, 800000, "2020-01-01", liens=[(6, "sequel")]), l(6, "Bidule le film", 8.0, 90000, "2021-01-01", typ="movie", liens=[(5, "prequel")]), l(7, "Chato", 8.7, 90000, "2004-11-20", "Le Chateau", "movie"), l(8, "Film sans IMDb", 8.1, 50000, "2010-01-01", typ="movie"), l(10, "Navet", 5.0, 50000, "2010-01-01", typ="movie")]
    brancher(monkeypatch, mal)
    monkeypatch.setattr(f.ff, "requete", lambda *a: [])
    monkeypatch.setattr(f.ff, "infos", lambda appel, ids: {i: {"themes": ["castle"], "resume": "Résumé", "resume_langue": "fr", "titre_fr": "Le Château"} for i in ids})
    docs = {"anime_liste": {"titres": [{"cle": "tt1", "t": "tt1", "imdb": "tt1", "s": "fini"}, {"cle": "tt9", "t": "tt9", "imdb": "tt9", "s": "fini", "n": 9}]}, "anime_etat": {"series": {"tt2": {"s": "envie"}}}}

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
    assert "c" not in k["tt4"] and k["tt4"]["w"] == 90 and "tt4" in [x[0] for x in json.loads(gzip.decompress(docs["anime_index"]["gz"]))]   # nouveauté sans aucun vote
    assert set(k) == {"tt1", "tt2", "tt4", "tt9", "mal:8"} and k["tt1"]["de"] == hier and k["tt1"]["sa"] == 2 and k["tt2"]["l"] == "Japanese"
    assert [e[0] for e in k["tt1"]["se"]] == [5, 6] and k["tt1"]["mn"] == 8.6 and "isekai" in k["tt1"]["th"]
    assert k["tt9"]["fi"] and k["tt9"]["tf"] == "Le Château" and k["tt9"]["n"] == 8.2 and k["tt9"]["mn"] == 8.7 and k["tt9"]["d"] == "2004-11-20" and k["mal:8"]["img"].endswith("1/8.jpg")
    assert docs["mal_films"]["ids"] == ["tt9"] and len(json.loads(gzip.decompress(docs["mal_liens"]["gz"]))) == 4
    assert docs["anime"]["mal"] and docs["anime"]["fiches"][0]["dates"]["saisons"] == 1 and "tt2" in docs["anime"]["dates"]
    j = capsys.readouterr().out
    assert "panne" not in j.replace("0 panne(s)", "") and not any(x in j for x in ("Bidule", "Machin", "Chateau", "clé-secrète"))
    # le lendemain, MyAnimeList ne répond pas : les saisons de la veille restent
    monkeypatch.setattr(f, "appel_mal", lambda *a: (_ for _ in ()).throw(RuntimeError()))
    assert f.main() == 0
    k = {x["id"]: x for x in json.loads(gzip.decompress(docs["anime_catalogue"]["gz"]))}
    assert [e[0] for e in k["tt1"]["se"]] == [5, 6] and "tt9" in k
