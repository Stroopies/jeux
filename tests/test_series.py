import importlib.util, pathlib
spec = importlib.util.spec_from_file_location("series", pathlib.Path(__file__).parent.parent / "scripts/fetch_series.py")
s = importlib.util.module_from_spec(spec); spec.loader.exec_module(s)


def b(i, titre, annee, typ="tvSeries"):
    return {"tconst": i, "titleType": typ, "primaryTitle": titre, "originalTitle": titre, "isAdult": "0", "startYear": str(annee), "endYear": "\\N", "genres": "Drama"}


def n(i, note, votes):
    return {"tconst": i, "averageRating": str(note), "numVotes": str(votes)}


CAT = s.catalogue([b("t1", "Mines", 2010), b("t2", "Mines", 2026), b("t3", "The Pick & Shovel", 2025, "tvMiniSeries"), b("t4", "Un film", 2026, "movie"), b("t5", "Ambigu", 2020), b("t6", "Ambigu", 2021)],
                  [n("t1", 8, 90000), n("t2", 7.9, 4000), n("t3", 7.6, 1200), n("t4", 9, 9999), n("t5", 7, 1000), n("t6", 7, 900)])
IDX = s.index_titres(CAT)


def test_relier():
    assert s.relier("mines", 2026, IDX)[0]["id"] == "t2"
    assert s.relier("Mines", None, IDX)[:2] == (CAT["t1"], "sur")
    assert s.relier("Pick and Shovel", 2025, IDX)[1] == "sur"
    assert s.relier("Ambigu", 2020, IDX)[1] == "doute"
    assert s.relier("Mines", 1990, IDX)[1] == "doute"
    assert s.relier("Inconnue", 2020, IDX)[1] == "introuvable"


def test_score():
    assert s.score(8.1, 67000) > s.score(8.9, 4000) > s.score(9.3, 1200)
    assert s.score(9.2, 500000) == 9.18


def test_popularite():
    j = s.dt.date(2026, 12, 29)
    cat = {i: {"votes": v} for i, v in (("vieux", 2400000), ("neuf", 9000), ("calme", 50000))}
    vues = {f"t{k}": k + 1 for k in range(120)}
    assert s.popularite(cat, {}, j, vues, {}) == (vues, "wikipedia")
    assert s.popularite(cat, {}, j, {}, {"neuf": 95, "calme": 40}) == ({"neuf": 95}, "tvmaze")
    p, mode = s.popularite(cat, {"2026-12-22": {"vieux": 2397000, "neuf": 5000, "calme": 49900}}, j, {}, {})
    assert p == {"vieux": 3000, "neuf": 4000} and mode == "7 jours"


def test_vues():
    assert s.moyenne_vues({"2026-12-20": 10, "2026-12-21": 20, "2026-12-22": None}) == 15
    assert s.moyenne_vues(None) == 0
    f = lambda v, a, fin=None, g=(): {"id": f"{v}-{a}", "votes": v, "annee": a, "fin": fin, "genres": list(g)}
    cat = {x["id"]: x for x in (f(900, 2026), f(900, 2005, 2008), f(2000000, 2008, 2013), f(90000, 2024, None, ["Animation"]))}
    assert s.candidats_vues(cat, s.dt.date(2026, 12, 22)) == ["2000000-2008", "900-2026"]


def test_choisir_et_compact():
    f = {"t2": {"debut": "2026-06-01", "langue": "English", "image": "x"}, "t3": {"debut": "2025-01-01", "type": "Talk Show"}}
    m, n, p = s.choisir(CAT, f, {"t2": 3.0, "t3": 9.0}, s.dt.date(2026, 12, 22))
    assert [x["id"] for x in m] == ["t1"] and [x["id"] for x in n] == ["t2"] and [x["id"] for x in p] == ["t2"]
    c = s.compact(CAT["t2"], f["t2"], [1, 8], 3.0)
    assert c["ep"] == 8 and c["img"] == "x" and "m" not in c


def test_resumer():
    d = {"id": 5, "status": "Running", "_embedded": {"seasons": [{"number": 1, "premiereDate": "2025-01-01"}, {"number": 2, "premiereDate": None}]}}
    r = s.resumer(d, "2026-01-01")
    assert r["saisons"] == 1 and r["suite"] == {"saison": 2, "date": None} and r["episode"] is None


def test_derniers_episodes(tmp_path, monkeypatch):
    monkeypatch.setattr(s, "CACHE", str(tmp_path / "c/tvmaze.json"))
    appels = []
    def faux(url, params=None):
        appels.append(url)
        return {"_embedded": {"seasons": [{"number": 1, "premiereDate": "2026-12-13", "episodeOrder": 4}], "episodes": [{"season": 1, "airdate": d} for d in ("2026-12-13", "2026-12-20", "2026-12-27")]}} if url.endswith("1") else {}
    monkeypatch.setattr(s, "appel", faux)
    c = {i: {"genres": [], "fin": fin} for i, fin in (("a", None), ("b", None), ("vieille", 2013), ("finie", 2026))}
    f = {"a": {"tvmaze": 1}, "b": {"tvmaze": 2}, "vieille": {"tvmaze": 3}, "finie": {"tvmaze": 4, "fini": "2026-11-30"}}
    j = s.dt.date(2026, 12, 22)
    for _ in range(2):   # la seconde fois vient du cache
        assert s.derniers_episodes({i: 5 for i in c}, c, f, j) == ({"a": "2026-12-20", "finie": "2026-11-30"}, {"a": [1, "2027-01-03", 1, 2, 4]})
    assert len(appels) == 2


def test_nettoyer_themes():
    l = ["crime", "@Taylor Sheridan", "2010s American crime drama television series", "2008 American television series debuts", "Emmy Award–winning programs", "Television shows shot in New Mexico", "Works about cooking", "Crime"]
    assert s.nettoyer_themes(l) == ["crime", "@Taylor Sheridan", "american crime drama", "works about cooking"]


def test_notes_par_saison():
    e = lambda i, n: {"tconst": i, "parentTconst": "tt1", "seasonNumber": n}
    note = lambda i, n, v: {"tconst": i, "averageRating": n, "numVotes": v}
    r = s.compter_episodes([e("a", "1"), e("b", "1"), e("c", "2"), e("d", "0"), e("x", "3"), e("y", "\\N")], {"tt1"}, [note("a", "8.0", "100"), note("b", "9.0", "50"), note("c", "7.5", "20"), note("d", "9.9", "5"), note("zz", "1.0", "9")])
    assert r == {"tt1": [3, 5, [[1, 2, 8.5, 150], [2, 1, 7.5, 20]]]}


def test_fin_saison():
    def f(dates, ordre=None, statut="Running", j="2026-12-24"):
        return s.fin_saison({"status": statut, "_embedded": {"seasons": [{"number": 1, "premiereDate": "2020-01-01"}, {"number": 2, "premiereDate": dates[0], "episodeOrder": ordre}, {"number": 3, "premiereDate": "2099-01-01"}],
                                                         "episodes": [{"season": 2, "airdate": d} for d in dates]}}, j)
    assert f(["2026-12-11", "2026-12-18", "2026-12-25", "2027-01-01"], 4) == [2, "2027-01-01", 0, 2, 4]          # tout est daté
    assert f(["2026-12-11", "2026-12-11", "2026-12-18", "2026-12-18"], 8) == [2, "2027-01-01", 1, 4, 8]          # deux par semaine
    assert f(["2026-12-03"] * 6, 6) == [2, "2026-12-03", 0, 6, 6]                                                 # tout d'un coup
    assert f(["2026-12-20"])[2] == 2 and f(["2026-10-20"])[2] == 0 and f(["2026-12-20"], statut="Ended")[2] == 0
    assert f(["2026-12-20", "2027-04-02"])[2] == 3 and f(["2023-04-01", "2023-04-08"], 3)[1:3] == ["2023-04-08", 0]
    assert s.fin_saison({}, "2026-12-24") is None


def test_nouveautes_sans_votes():
    """Une série sortie hier est là même sans vote dans le fichier d'IMDb, sans score inventé ; pas avant sa sortie dans « Populaires »."""
    j = s.dt.date(2026, 12, 26)
    basics = [b("t1", "Mines", 2010), b("t7", "Sorciers", 2026), b("t8", "Demain", 2026), b("t9", "Inconnue", 2026)]
    cat = s.catalogue(basics, [n("t1", 8, 90000), n("t8", 9, 12)], neuves={"t7", "t8"})
    assert set(cat) == {"t1", "t7", "t8"} and cat["t7"]["votes"] == 0
    f = {"t1": {"debut": "2010-01-01"}, "t7": {"debut": "2026-12-25"}, "t8": {"debut": "2026-12-28"}}
    assert [i for i in f if s.frais(f[i], j)] == ["t7", "t8"]
    assert s.candidats_vues(cat, j, {"t7", "t8"}) == ["t1", "t7", "t8"]
    m, nv, p = s.choisir(cat, f, {"t1": 10, "t7": 9000, "t8": 500}, j)
    assert [x["id"] for x in p] == ["t7", "t1"] and [x["id"] for x in m] == ["t1"] and nv == []
    c = s.compact(cat["t7"], f["t7"], None, 9000, "2026-12-25")
    assert "c" not in c and "n" not in c and c["de"] == "2026-12-25"
