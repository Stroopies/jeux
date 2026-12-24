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
