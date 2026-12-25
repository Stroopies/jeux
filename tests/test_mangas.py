import gzip, json, pathlib, sys

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "scripts"))
import fetch_mangas as f


def l(i, titre, note=8.0, votes=20000, typ="manga", en="", date="2015-03-01", statut="currently_publishing", genres=("Action", "Shounen")):
    return {"id": i, "title": titre, "alternative_titles": {"en": en, "synonyms": []}, "mean": note, "num_scoring_users": votes, "start_date": date, "media_type": typ, "status": statut, "num_chapters": 120,
            "genres": [{"name": g} for g in genres], "main_picture": {"medium": f"{f.IMAGES}1/{i}.jpg"}, "nsfw": "white", "synopsis": "Un résumé.", "authors": [{"node": {"first_name": "Ana", "last_name": "Li"}}]}


def b(i, titre, rang, mal=None, mu=None, typ="manga", chap="50", statut="releasing", en="", genres=("Action",), cr="safe", ap=4.2, maj="2026-12-24T08:00:00Z", fin=None):   # une ligne du fichier MangaBaka
    return {"id": i, "state": "active", "type": typ, "title": titre, "romanized_title": titre, "titles": [{"title": titre, "language": "ko", "is_primary": True}] + ([{"title": en, "language": "en", "is_primary": True}] if en else []),
            "genres": list(genres), "tags_v2": [{"name": "Dungeon", "weight": "defining", "name_path": "Locations > Dungeon"}, {"name": "Cats", "weight": "incidental", "is_spoiler": True}], "rating": 81.4, "status": statut, "total_chapters": chap, "content_rating": cr, "year": 2020, "published": {"start_date": "2020-01-01", "end_date": fin}, "last_updated_at": maj, "description": "Texte. (Source: X)",
            "popularity": {"global": {"current": rang}} if rang else None, "cover": {"x250": {"x1": "https://cdn.mangabaka.dev/x"}}, "canonical_url": f"https://mangabaka.org/manga/{i}/x",
            "source": {"my_anime_list": {"id": mal}, "manga_updates": {"id": mu}, "anime_planet": {"id": "x", "rating": ap}}}


MAL = [l(1, "Le Mineur"), l(2, "Jeonjijeok", typ="manhwa", en="The Reader"), l(5, "Fini", statut="finished", votes=90000, note=9)]
FICHIER = [b(10, "Le Mineur", 40, mal=1, mu="a", chap="130"), b(11, "Jeonjijeok", 3, mal=2, mu="b", typ="manhwa", chap="240", genres=("Drama", "Yaoi")), b(12, "Un Webtoon", 7, mu="rwg23en", typ="oel", en="A Webtoon", chap="77"),
           b(13, "Le Roman", 1, typ="novel"), b(14, "Fini", 9, mal=5, statut="completed", chap="120", fin="2021-05-01"), b(15, "Obscur", 90000, chap="7"), b(16, "Coquin", 5, cr="pornographic", typ="manhwa", genres=("Drama",)), b(17, "Sans rang", None)]
lignes = lambda x=FICHIER: [json.dumps(d).encode() + b"\n" for d in x]
JOUR = f.dt.date(2026, 12, 25)


def lire(monkeypatch, siens=frozenset()):
    vrai = f.lire_mb
    x = [*lignes(), *[json.dumps({"id": 1000 + i, "type": "novel"}).encode() for i in range(50000)]]
    return vrai(x, set(siens))


def test_lire_mb(monkeypatch):
    mb = {x["b"]: x for x in lire(monkeypatch, {"b:15"})}
    assert set(mb) == {10, 11, 12, 14, 15, 16} and [i for i, x in mb.items() if x["x"]] == [16]   # ni roman, ni titre sans lecteurs ; un titre à lui reste quel que soit son rang
    assert mb[12]["ids"] == ["u:60735012287", "b:12"] and mb[12]["t"] == "A Webtoon" and mb[12]["dc"] == 77 and mb[12]["n"] == 8.14


def test_erotica_gardee_si_connue_de_myanimelist():
    x = [*lignes([b(20, "Sombre", 2, mal=2, cr="erotica"), b(21, "Autre", 3, mal=99, cr="erotica"), b(22, "Porno", 4, mal=5, cr="pornographic")]), *[b'{"type": "novel"}'] * 50000]
    assert [(y["b"], y["x"]) for y in f.lire_mb(x, set(), {"m:2", "m:5"})] == [(20, False), (21, True), (22, True)]


def test_completer(monkeypatch):
    cat = {k["id"]: k for k in map(f.depuis_mal, MAL)}
    par = f.completer(cat, lire(monkeypatch), {"u:60735012287"})
    assert list(par) == ["m:2", "b:16", "u:60735012287", "m:5", "m:1"]   # par popularité, ses titres gardent leur identifiant
    assert cat["m:1"]["dc"] == 130 and cat["m:1"]["ap"] == 4.2 and cat["m:2"]["g"] == ["Action", "Shounen", "Boys Love"] and cat["m:2"]["th"] == ["dungeon", "@Ana Li"]
    k = cat["u:60735012287"]
    assert k["src"] == "b" and k["c"] == 8.14 and k["th"] == ["dungeon"] and k["to"] == "Un Webtoon" and k["r"] == "Texte."


def test_18_plus_jamais_de_mineurs():
    t = lambda *n, texte="": f.evoque_mineurs({"tags_v2": [{"name": x} for x in n], "genres": ["Drama"], "description": texte})
    assert t("Primarily Teen Cast") and t("School Life") and t("High School", "College") and t("Romance", texte="A 16-year-old student") and t("Shota Protagonist")
    assert not t("Romance", "Office Workers") and not t("School Life", "University")
    exclus = {}
    d = {**b(30, "Interdit", 5, cr="pornographic"), "tags_v2": [{"name": "School Girl", "weight": "core"}]}
    assert f.lire_mb([*lignes([d]), *[b'{"type": "novel"}'] * 50000], {"b:30"}, frozenset(), exclus) == [] and "interdit" in exclus   # même dans sa liste
    cat = {"b:1": {"ty": "manga", "x": 1, "v": 0}, "b:2": {"ty": "manhwa", "x": 1, "v": 0}, "b:3": {"ty": "manhwa", "v": 0}}
    r = lambda t: f.relier({"t": t, "x": 1}, {}, {"meme": ["b:3", "b:1", "b:2"]}, cat, None, exclus)[:2]
    exclus["meme"] = (False, 7)
    cat["b:2"]["rang"] = 50
    assert r("Même") == (None, "exclu")   # un homonyme moins lu ne prend pas sa place
    exclus["meme"] = (False, 90)
    assert r("Même") == ("b:2", "sur") and r("Interdit") == (None, "exclu") and r("Rien") == (None, "introuvable")
    assert f.relier({"t": "Même"}, {}, {"meme": ["b:1", "b:3"]}, cat, None)[0] == "b:3"   # un titre normal n'est jamais relié à un 18+


def test_dates_chapitres(monkeypatch):
    vus = []
    monkeypatch.setattr(f, "appel_mu", lambda c, corps: vus.append(corps["search"]) or {"results": [{"record": {"release_date": "2026-12-20"}}, {"record": {"release_date": "2026-11-02"}}]})
    x = lambda i, dc, et="cours", fin=None: {"b": i, "ids": [f"u:{i}"], "dc": dc, "et": et, "fin": fin, "maj": "2026-12-24"}
    memo = {"1": [50, "2026-11-01", 1], "2": [50, "2026-11-01", 1], "6": [0, "", 1]}
    f.dates_chapitres([x(1, 51), x(2, 50), x(3, 9), x(4, 9, "fini", "2020-02-02"), x(5, 9), x(6, 12)], memo, {"5": ["2026-12-01", 9, "2026-12-25"]}, JOUR)
    assert vus == ["3"]   # une seule question : ni ancienne date connue, ni œuvre finie, ni déjà demandé
    assert {i: v[1] for i, v in memo.items()} == {"1": "2026-12-24", "2": "2026-11-01", "3": "2026-12-20", "4": "2020-02-02", "5": "2026-12-01", "6": ""}


def test_relier():
    cat = {"m:1": {"ty": "manga", "v": 9000}, "m:2": {"ty": "manhwa", "v": 100}, "b:3": {"ty": "manga", "v": 0}}
    r = lambda t, v=None: f.relier(t, {"homonyme": ["m:1", "m:2"]}, {"seul": ["b:3"]}, cat, v)[:2]
    assert r({"t": "Homonyme"}) == ("m:1", "sur") and r({"t": "Homonyme", "ty": "manhwa"}) == ("m:2", "sur") and r({"t": "Seul"}) == ("b:3", "sur") and r({"t": "Rien"}) == (None, "introuvable")
    assert r({"t": "Rien"}, {"id": "m:2", "confiance": "sur"}) == ("m:2", "sur") and r({"t": "Rien", "lien": "m:9"}) == ("m:9", "manuel")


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
    dig = Col(manga_liste=Doc({"titres": [{"cle": "a", "t": "Secret", "q": "Le Mineur", "s": "encours", "ch": 100}, {"cle": "b", "t": "Autre nom", "s": "encours", "ch": 7}]}), manga_etat=Doc({"series": {"m:5": {"s": "envie"}}}),
              manga=Doc({"fiches": [{"cle": "b", "id": "u:60735012287", "confiance": "sur"}]}))
    robot = Col()
    class Db:
        def collection(s, n):
            return robot if n == "robot_dig" else type("U", (), {"list_documents": lambda s: [type("V", (), {"collection": lambda s, n: dig})()]})()
    monkeypatch.setattr(f, "appel_mu", lambda c, corps: {"results": [{"record": {"release_date": "2026-12-20"}}]})
    monkeypatch.setattr(f, "lire_mal", lambda cle: {a["id"]: a for a in MAL})
    monkeypatch.setattr(f, "lignes_mangabaka", lambda: [*lignes(), *[b'{"type": "novel"}'] * 50000])
    monkeypatch.setattr(f.fs, "connexion", lambda: Db())
    monkeypatch.setenv("MAL_CLIENT_ID", "x")
    assert f.main() == 0
    lu = lambda n: json.loads(gzip.decompress(dig[n].v["gz"]))
    k, th = {x["id"]: x for x in lu("manga_catalogue")}, lu("manga_themes")
    tg = lu("manga_tags")
    assert [(tg["noms"][c >> 3], c & 7, tg["familles"][tg["f"][c >> 3]]) for c in tg["t"]["m:1"]] == [("Dungeon", 0, "Locations"), ("Cats", 5, "")]   # détail (2 * 2) qui dévoile l'intrigue (+ 1)
    assert [th["noms"][n] for n in th["th"]["m:1"]] == ["dungeon", "@Ana Li"] and "th" not in k["m:1"]
    assert k["m:2"]["w"] > k["u:60735012287"]["w"] > k["m:5"]["w"] > k["m:1"]["w"] and k["m:1"]["de"] == "2026-12-20" and k["m:5"]["de"] == "2021-05-01" and k["m:1"]["img"] == "1/1.jpg"
    assert [x["id"] for x in dig["manga"].v["fiches"]] == ["m:1", "u:60735012287"] and len(lu("manga_index")) == 4
    assert dig["manga_index"].v["noms"] == 1 and lu("manga_noms0") == {}   # tous leurs titres sont déjà dans l'index
    x = lu("manga18_catalogue")
    assert [(k["id"], k["x"]) for k in x] == [("b:16", 1)] and "b:16" not in {k["id"] for k in lu("manga_catalogue")} and [i[0] for i in lu("manga18_index")] == ["b:16"]
    sortie = capsys.readouterr().out
    assert not any(t in sortie for t in ("Mineur", "Webtoon", "Reader", "uid"))


def test_etiquettes_trop_grosses():
    f.ETIQ.clear()
    par = {str(i): {"tg": f.codes_etiquettes({"tags_v2": [{"name": f"E{i}-{j}", "weight": "core"} for j in range(40)]})} for i in range(40)}
    gz, titres, _ = f.paquet_etiquettes(par, list(par), 3000)
    assert len(gz) <= 3000 and 0 < titres < 40 and "0" in json.loads(gzip.decompress(gz))["t"]   # les premiers restent


def test_titres_alternatifs():
    cat = {"m:1": {"t": "Solo", "to": "Na Honja", "n": 8}, "b:2": {"t": "X", "n": 7, "x": 1}, "b:3": {"t": "Sans note", "n": None}}
    par = {"m:1": {"alt": ["SOLO", "Seul|e", "Na honja!"]}, "b:2": {"alt": ["Autre"]}, "b:3": {"alt": ["Rien"]}}
    lignes = {1: {"title": "Solo", "alternative_titles": {"synonyms": ["I Alone"]}}}
    gz, n = f.paquets_noms(cat, par, lignes, False)
    assert n == 1 and json.loads(gzip.decompress(gz[0])) == {"m:1": "Seul e|I Alone"}
    assert json.loads(gzip.decompress(f.paquets_noms(cat, par, lignes, True)[0][0])) == {"b:2": "Autre"}
    gros = {f"b:{i}": {"t": "T", "n": 7} for i in range(300)}
    gz, _ = f.paquets_noms(gros, {i: {"alt": [f"Titre {i} {hash(i)}"]} for i in gros}, {}, False, 2500)
    assert len(gz) > 1 and sum(len(json.loads(gzip.decompress(g))) for g in gz) == 300


def test_boys_love_dans_les_etiquettes():
    bl = {"tags_v2": [{"name": "Boys Love", "weight": "defining"}]}
    detail = {"tags_v2": [{"name": "Yaoi", "weight": "incidental"}]}
    x, y, z = ({**b(i, f"Titre {i}", i, **({"mal": 1} if i == 42 else {}), genres=("Drama",)), **t} for i, t in ((40, bl), (41, detail), (42, bl)))
    cat = {"m:1": f.depuis_mal(l(1, "Titre 42"))}
    f.completer(cat, f.lire_mb([*lignes([x, y, z]), *[b'{"type": "novel"}'] * 50000], set()), set())
    assert cat["b:40"]["g"] == ["Drama", "Boys Love"] and cat["b:41"]["g"] == ["Drama"] and "Boys Love" not in cat["m:1"]["g"]


def test_mangakas():
    x = lambda t, ty, ids, *au: {"t": t, "to": None, "ty": ty, "ids": ids, "au": list(au)}
    m = f.mangakas([x("Berserk", "manga", ["m:2", "b:1"], "MIURA Kentarou"), x("Fangs", "manga", ["b:3"], "Sarah Andersen"), x("Heartstopper", "autre", ["m:4"], "Alice Oseman")])
    assert m == {f.cle_auteur("Kentaro Miura"): ["berserk"]}
