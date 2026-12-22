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


def test_nouveautes():
    assert [x["id"] for x in s.nouveautes(CAT, 2026)] == ["t2", "t3"]
    assert [x["id"] for x in s.nouveautes(CAT, 2026, {"t2"})] == ["t3"]


def test_resumer():
    d = {"id": 5, "status": "Running", "_embedded": {"seasons": [{"number": 1, "premiereDate": "2025-01-01"}, {"number": 2, "premiereDate": None}]}}
    r = s.resumer(d, "2026-01-01")
    assert r["saisons"] == 1 and r["suite"] == {"saison": 2, "date": None} and r["episode"] is None
