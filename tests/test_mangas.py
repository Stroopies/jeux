import gzip, json, pathlib, sys

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "scripts"))
import fetch_mangas as f


def l(i, titre, note=8.0, votes=20000, typ="manga", en="", date="2015-03-01", statut="currently_publishing", genres=("Action", "Shounen"), syn=()):
    return {"id": i, "title": titre, "alternative_titles": {"en": en, "synonyms": list(syn)}, "mean": note, "num_scoring_users": votes, "start_date": date, "media_type": typ, "status": statut, "num_chapters": 120,
            "genres": [{"name": g} for g in genres], "main_picture": {"medium": f"{f.IMAGES}1/{i}.jpg"}, "nsfw": "white", "synopsis": "Un résumé.", "authors": [{"node": {"first_name": "Ana", "last_name": "Li"}}]}


def m(i, titre, typ="Manga", annee="2015", dernier=50, autres=(), votes=100, genres=(), fini=False):
    return {"series_id": i, "title": titre, "type": typ, "year": annee, "latest_chapter": dernier, "bayesian_rating": 7.9, "rating_votes": votes, "url": f"https://www.mangaupdates.com/series/{i}", "genres": [{"genre": g} for g in genres],
            "associated": [{"title": t} for t in autres], "completed": fini, "image": {"url": {"thumb": "https://cdn.mangaupdates.com/x.jpg"}}}


MAL = [l(1, "Le Mineur"), l(2, "Jeonjijeok", typ="manhwa", en="The Reader"), l(3, "Homonyme", votes=900), l(4, "Homonyme", votes=1000, typ="manhwa"), l(5, "Fini", statut="finished", votes=90000, note=9)]
SERIES = [m(10, "Le Mineur", dernier=130), m(11, "Omni Reader", "Manhwa", autres=["The Reader"], dernier=240), m(12, "Un Webtoon d'ailleurs", "OEL", dernier=77), m(13, "Le Roman", "Novel"), m(14, "Fini", fini=True, dernier=120)]


def faux_mu(chemin, corps=None):
    if chemin == "/releases/search":
        return {"results": [{"record": {"chapter": "240", "release_date": d}} for d in ("2026-12-20", "2026-11-02")]}
    if not corps:
        return next(x for x in SERIES if x["series_id"] == int(chemin.split("/")[-1]))
    if corps.get("orderby"):
        return {"results": [{"record": x, "hit_title": x["title"]} for x in SERIES[1:4]] if corps["page"] == 1 else []}
    return {"results": [{"record": x, "hit_title": x["title"]} for x in SERIES if f.fs.norm(corps["search"])[:4] in f.fs.norm(x["title"])]}


def outils(monkeypatch):
    monkeypatch.setattr(f, "appel_mu", faux_mu)
    lignes = {a["id"]: a for a in MAL}
    idx = f.index_mal(lignes)
    return lignes, idx, f.MangaUpdates(idx, lignes, {})


def test_populaires_et_autres_noms(monkeypatch):
    _, _, mu = outils(monkeypatch)
    p = f.populaires(mu)
    assert list(p) == ["m:2", "u:12"] and p["m:2"][0] == 1   # relié par un autre nom ; le roman est écarté
    assert mu.memo == {"_n": f.TOTAL, "11": 2, "12": 0}


def test_dates_relues_seulement_si_nouveau_chapitre(monkeypatch):
    vus = []
    monkeypatch.setattr(f, "appel_mu", lambda c, corps=None: vus.append(corps["search"]) or {"results": [{"record": {"release_date": "2026-12-20"}}]})
    j, pop = f.dt.date(2026, 12, 25), {"a": (1, m(1, "A", dernier=5)), "b": (2, m(2, "B", dernier=6)), "c": (3, m(3, "C", dernier=7))}
    memo = {"1": ["2026-12-01", 5, "2026-12-24"], "2": ["2026-12-01", 5, "2026-12-24"], "3": ["2026-12-01", 7, "2026-12-01"]}
    assert f.dates_sorties(pop, memo, j) == 0 and vus == ["2", "3"]
    assert memo["1"][0] == "2026-12-01" and memo["2"] == ["2026-12-20", 6, "2026-12-25"]


def test_saisons_renumerotees(monkeypatch):
    monkeypatch.setattr(f, "appel_mu", lambda c, corps=None: {"results": [{"record": {"chapter": x}} for x in ("235", "S3 24", "610-612", "598.5", None)]})
    assert f.dernier_sorti({"series_id": 1, "latest_chapter": 235}, 598) == 612 and f.dernier_sorti({"series_id": 1, "latest_chapter": 700}, 598) == 700


def test_relier(monkeypatch):
    lignes, idx, mu = outils(monkeypatch)
    r = lambda **t: f.relier(t, idx, lignes, mu)[:2]
    assert r(t="Le mineur") == ("m:1", "sur") and r(t="the reader") == ("m:2", "sur")
    assert r(t="Un Webtoon d ailleurs") == ("u:12", "sur") and r(t="Rien de tel") == (None, "introuvable")
    assert r(t="Homonyme", ty="manhwa") == ("m:4", "sur") and r(t="X", lien="m:3") == ("m:3", "manuel")
    assert mu.de_mal(1) == 10


def test_fiche_mal():
    k = f.depuis_mal(MAL[1])
    assert k["t"] == "The Reader" and k["to"] == "Jeonjijeok" and k["ty"] == "manhwa" and k["ch"] is None and k["th"] == ["action", "shounen", "@Ana Li"]
    assert f.depuis_mal(MAL[4])["ch"] == 120 and "th" not in f.depuis_mu(SERIES[2])
    assert f.depuis_mu(m(9, "X", genres=("Drama", "Yaoi", "Shounen Ai", "School Life")))["g"] == ["Drama", "Boys Love", "School"]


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
    dig = Col(manga_liste=Doc({"titres": [{"cle": "a", "t": "Secret du mineur", "q": "Le Mineur", "s": "encours", "ch": 100}, {"cle": "b", "t": "Un Webtoon d'ailleurs", "s": "encours", "ch": 7}]}), manga_etat=Doc({"series": {"m:5": {"s": "envie"}}}))
    class Util:
        def collection(s, n): return dig
    robot = Col()
    class Db:
        def collection(s, n):
            if n == "robot_dig": return robot
            return type("U", (), {"list_documents": lambda s: [Util()]})()
    monkeypatch.setattr(f, "appel_mu", faux_mu)
    monkeypatch.setattr(f, "lire_mal", lambda cle: {a["id"]: a for a in MAL})
    monkeypatch.setattr(f.fs, "connexion", lambda: Db())
    monkeypatch.setenv("MAL_CLIENT_ID", "x")
    assert f.main() == 0
    lire = lambda n: json.loads(gzip.decompress(dig[n].v["gz"]))
    k = {x["id"]: x for x in lire("manga_catalogue")}
    assert k["m:1"]["dc"] == 130 and k["u:12"]["dc"] == 77 and k["m:5"]["et"] == "fini" and k["m:2"]["w"] == 9999 and k["m:2"]["de"] == "2026-12-20" and "de" not in k["m:5"] and k["m:1"]["img"] == "1/1.jpg"
    assert [x["id"] for x in dig["manga"].v["fiches"]] == ["m:1", "u:12"] and len(lire("manga_index")) == 6
    sortie = capsys.readouterr().out
    assert not any(t in sortie for t in ("Mineur", "Webtoon", "Reader", "uid"))
