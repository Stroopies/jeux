from pathlib import Path
import importlib.util, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "scripts"))
import fetch_dev as d


def test_version():
    for t, v in (("Driven Affairs v0.10", "0.10"), ("Welcome [v0.4]", "0.4"), ("FreshWomen: Season 3", "S3"), ("Version 0.5.2.d is out", "0.5.2.d"), ("Build 38.2 public", "38.2"), ("0.0.3", "0.0.3"),
                 ("Morn v0.5a", "0.5a"), ("Release 2026", None), ("Merry Christmas 2026", None), ("My game", None), ("Chapter 4 released", "ch. 4")):
        assert d.version(t) == v, t


def test_liens():
    assert d.cle_itch("https://Hatchet-Games.itch.io/maeves-academy?x=1") == "hatchet-games/maeves-academy"
    assert d.cle_patreon("https://www.patreon.com/CyanCapsule") == "cyancapsule" and d.cle_patreon("https://www.patreon.com/posts/65203190") is None


def test_mineurs():
    """Règle absolue : au moindre doute, écarté. Une université reste possible."""
    for tags, texte in ((["High School Student Heroine"], ""), (["Loli Heroine"], ""), ([], "You meet your classmates at school"), ([], "A 16 year old hero"), ([], "Teen romance"), ([], "Schoolgirl simulator"), (["University Student Heroine", "High School"], ""), (["Heroine with Small Breasts (Non-Loli)", "Loli Heroine"], ""), (["Student Heroine", "Magic School"], ""), (["Child Heroine"], "")):
        assert d.evoque_mineurs(tags, texte), (tags, texte)
    for tags, texte in ((["University Student Heroine"], "Students of a university campus"), ([], "Not for minors. Childhood friends, all adults."), (["Childhood Friend Heroine"], "A knight and her dragon"), ([], "Run a tavern"), (["Heroine with Small Breasts (Non-Loli)", "Heroine with Children"], "")):
        assert not d.evoque_mineurs(tags, texte), (tags, texte)


FLUX = """<?xml version="1.0"?><rss version="2.0"><channel>%s</channel></rss>"""
JEU = """<item><guid>g</guid><title>%s [Free] [Role Playing] [Windows]</title><plainTitle>%s</plainTitle><imageurl>https://img.itch.zone/a.png</imageurl><price>$0.00</price><currency>USD</currency><link>https://%s</link>
<description><![CDATA[<img src="x"/> Un beau jeu]]></description><pubDate>Mon, 11 Aug 2025 12:30:35 GMT</pubDate><updateDate>Wed, 23 Dec 2026 21:23:53 GMT</updateDate><platforms><windows>yes</windows><osx>no</osx></platforms></item>"""


def test_flux_journal_et_reunion():
    l = d.lire_flux((FLUX % (JEU % ("Un", "Un", "a.itch.io/un") + JEU % ("Deux", "Deux", "b.itch.io/deux"))).encode())
    assert l[0]["id"] == "i:a/un" and l[0]["g"] == ["Role Playing"] and l[0]["pf"] == ["windows"] and l[0]["maj"] == "2026-12-23" and l[0]["r"] == "Un beau jeu" and l[0]["px"] is None
    b = lambda t, j: f"<item><title>{t}</title><pubDate>{j} Aug 2026 12:00:00 GMT</pubDate></item>"
    assert d.journal((FLUX % (b("Merci", "Wed, 05") + b("Update 0.8.2", "Mon, 03") + b("v0.8.1", "Sat, 01"))).encode()) == (("0.8.2", "2026-08-03"), "2026-08-05")
    vn = [{"id": "v:v1", "t": "Deux", "cr": "Studio", "pa": "studio", "al": ["i:b/deux"], "maj": "2026-01-01", "img": None}]
    r = {x["id"]: x for x in d.reunir(l, l[:1], vn)}
    assert set(r) == {"v:v1", "i:a/un"} and r["v:v1"]["p"] == 2 and r["v:v1"]["maj"] == "2026-12-23" and r["v:v1"]["i"] == "b/deux" and r["i:a/un"]["pn"] == 1 and r["i:a/un"]["cr"] == "a"


def test_steam():
    j = [(1, "Operation Lovecraft: Fallen Doll", "i", True, True, ""), (2, "Projekt Melody: A Nut Between Worlds", "i", True, True, ""), (3, "Third Crisis", "i", False, True, ""), (4, "Third Crisis: Neon Nights", "i", False, True, ""), (5, "Under Contract", "i", False, False, "")]
    for t, a in (("FallenDoll", 1), ("Project Melody: A Nut Between Worlds", 2), ("Third Crisis: Neon Nights", 4), ("Third Crisis", 3), ("Under Contract", None), ("Crimson Keep", None)):
        assert (d.trouver_steam(t, j) or [None])[0] == a, t
    n = lambda t, jour, tags=(): {"title": t, "date": int(d.dt.datetime(2026, 11, jour, 12, tzinfo=d.dt.timezone.utc).timestamp()), "tags": list(tags)}
    assert d.annonces({"appnews": {"newsitems": [n("Winter sale!", 20), n("Fixes", 15, ["patchnotes"]), n("Update 0.9.1", 10), n("Update 3", 12)]}}) == (("0.9.1", "2026-11-10"), "2026-11-15")
    assert d.annonces({}) == (None, None) and d.version("Unity 2022.3 upgrade") is None
    assert any(x[0] == 1429150 and x[4] for x in d.jeux_steam())


def test_filtre_identique_dans_le_navigateur():
    """dev.js copie les motifs de evoque_mineurs : ils doivent rester les mêmes"""
    js = (Path(__file__).parent.parent / "dev.js").read_text(encoding="utf-8")
    for nom in ("MINEURS", "SCOLAIRE", "ADULTES", "SANS_DANGER", "TAGS_CONTRAIRES"):
        assert f"const {nom} = /{getattr(d, nom).pattern.replace('/', chr(92) + '/')}/" in js, nom
