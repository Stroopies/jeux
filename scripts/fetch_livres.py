"""Robot des livres et des BD (Dig). Hardcover (API officielle, clé en secret HARDCOVER_TOKEN, usage personnel, 5 000 requêtes par jour) = notes, lecteurs,
tendances, étiquettes, tomes ; Wikidata et les vues de Wikipédia en français = séries franco-belges, que Hardcover range parmi les livres et que peu de gens y notent.
Une fiche = une série entière (« s:… »), un livre seul (« l:… ») ou une BD franco-belge (« w:Q… », identifiant Wikidata, avec ou sans fiche Hardcover).
Écrit utilisateurs/{uid}/dig/livre, puis pour « livre » et « bd » : _catalogue, _themes, _index0…, _noms0… (titres alternatifs), _fiches0… (fiches complètes de tout
l'index, lues à l'ouverture d'une fiche : le navigateur n'a pas le droit d'interroger Hardcover). Ne journalise que des comptes."""
import datetime as dt
import json
import os
import re
import sys
import time
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import fetch_mangas as fm  # noqa: E402
import fetch_series as fs  # noqa: E402

URL, AGENT = "https://api.hardcover.app/v1/graphql", {"User-Agent": "Dig (appli perso, github.com/Stroopies/jeux)"}
IMAGES = "https://assets.hardcover.app/"
LECTEURS_LIVRE, LECTEURS_BD, LECTEURS_NEUF = 50, 3, 15      # minimum pour entrer dans la recherche ; livres sortis depuis moins de NEUF jours : LECTEURS_NEUF
NEUF, TENDANCES, TAILLE = 400, 10, 500
MOYENNE, POIDS = 7.6, {"livre": 150, "bd": 30}              # peu de votes : note tirée vers la moyenne
POPULAIRES, MEILLEURS = 900, {"livre": 1200, "bd": 700}
LIMITE = 900_000
CATEGORIES = [1, 2, 4, 7, 8, 9, 10]                         # ni nouvelles isolées, ni fan fictions, ni articles
CHAMPS = """id title slug release_date rating ratings_count users_count book_category_id literary_type_id compilation cached_image(path:"url") cached_tags cached_contributors
 alternative_titles description canonical_id featured_book_series{position series{id name primary_books_count}}
 editions(where:{language:{code2:{_eq:"fr"}}}, order_by:{users_count:desc}, limit:1){title}"""
TOMES = "book_series(where:{position:{_is_null:false}}, order_by:{position:asc}){position book{id title release_date rating ratings_count users_count canonical_id compilation%s}}"
GENRES = [("Fantasy", r"fantasy|romantasy|magic\b|dragons"), ("Science-fiction", r"science fiction|sci-fi|space opera|dystopia|cyberpunk|aliens"), ("Romance", r"romance|romantasy|love stories"), ("Policier", r"mystery|crime|detective"),
          ("Thriller", r"thriller|suspense"), ("Horreur", r"horror"), ("Historique", r"historical|^history$|\bwar\b"), ("Aventure", r"adventure"), ("Humour", r"humou?r|comedy|satire"), ("Classique", r"classics?$"), ("Littérature", r"literary|literature$|magical realism"),
          ("Jeunesse", r"juvenile|children|middle grade|picture books"), ("Jeunes adultes", r"young adult|teen"), ("Super-héros", r"superhero"), ("Biographie", r"biograph|memoir"), ("Essais", r"business|self-help|psychology|philosophy|science$|economics|politic|essays|health|sociology"), ("Western", r"western")]
AMBIANCES = {"adventurous", "dark", "emotional", "tense", "mysterious", "reflective", "funny", "challenging", "sad", "lighthearted", "hopeful", "inspiring", "informative", "relaxing", "scary"}
SANS_INTERET = re.compile(r"^(general|fiction|literature & fiction|literature|nonfiction|women|\d+|.*fiction / general)$|[\[\]\"]|general$|comics? & graphic|graphic novels?|^comics$", re.I)
_dernier = [0.0]
APPELS = [0]


def hc(texte, **v):
    """Une question à Hardcover, une par seconde ; trois essais."""
    import requests
    cle = os.environ["HARDCOVER_TOKEN"].strip()
    for essai in range(4):
        time.sleep(max(0, _dernier[0] + 1.05 - time.time()))
        _dernier[0] = time.time()
        APPELS[0] += 1
        try:
            r = requests.post(URL, json={"query": texte, "variables": v}, headers={**AGENT, "Authorization": cle if cle.lower().startswith("bearer ") else "Bearer " + cle}, timeout=60)
            j = r.json()
            if r.status_code == 200 and j.get("data") and not j.get("errors"):
                return j["data"]
            erreur = f"{r.status_code} {json.dumps(j.get('errors') or j.get('error'))[:160]}"
            if r.status_code == 401:
                raise SystemExit("Hardcover refuse la clé : en créer une nouvelle (secret HARDCOVER_TOKEN)")
        except (requests.RequestException, ValueError) as e:
            erreur = type(e).__name__
        time.sleep(5 * (essai + 1) ** 2)
    raise RuntimeError(f"Hardcover : {erreur}")


def livres(ou, maxi=10 ** 6):
    out = []
    while len(out) < maxi:
        l = hc("query($w:books_bool_exp!,$n:Int!,$o:Int!){books(where:$w, order_by:[{users_count:desc},{id:asc}], limit:$n, offset:$o){%s}}" % CHAMPS, w={"canonical_id": {"_is_null": True}, **ou}, n=TAILLE, o=len(out))["books"]
        out += [alleger(b) for b in l]
        if len(l) < TAILLE:
            break
    return out


def titre_fr(t):
    t = re.sub(r"\s*[\(\[][^)\]]*[\)\]]\s*$|\s+-?\s*livre audio.*$|\s*:\s*roman$", "", t or "", flags=re.I).strip()
    return t[:1].upper() + t[1:]


def date(t):
    return t if re.match(r"1[4-9]\d\d|20\d\d", t or "") else ""   # « 0010-01-01 » : date fausse


def est_roman(l):
    """« Light novels » et romans tirés d'une BD : toujours dans Livres, même quand Hardcover les range avec les BD."""
    motif = r"\b(light|web)[ -]novels?\b|\(novels?\)|:? novels$"
    noms = [l[0]["sn"] or l[0]["t"], *(b["t"] for b in l[:3])]
    if re.search(r"\((manga|comic|manhwa|manhua)\)", noms[0], re.I):
        return False
    return any(re.search(motif, re.sub(r"graphic novels?", "", n, flags=re.I), re.I) for n in noms) or sum(b["cat"] == 10 for b in l) * 2 > len(l) or l[0]["ln"]


def mangas_reconnus(paquets_livres, auteurs_mangas, titres_mangas=None):
    """Clés des séries et livres qui sont des mangas : même auteur ET même titre que sur MangaBaka (Hardcover étiquette mal les plus connus).
    Puis tout le reste des dessinateurs dont la moitié au moins des BD sont ainsi reconnues. Un roman (Dazai, « light novels ») n'est écarté que s'il porte aussi une étiquette de bande dessinée."""
    trouves, bds, de = set(), {}, {}
    for cle, l in paquets_livres.items():
        nom, lecteurs = l[0]["sn"] or l[0]["t"], sum(b["l"] for b in l) or 1
        dessin = sum(b["l"] for b in l if b["cat"] == 4) * 2 > lecteurs
        roman = est_roman(l)
        aut = {a for b in l[:3] for a in map(fm.cle_auteur, b["au"])}
        titres = {fs.norm(x) for x in (nom, *(b["t"] for b in l[:2]), *re.findall(r"\[([^\]]+)\]", nom)) if fs.norm(x)}
        if dessin:
            bds[cle] = aut
        if roman or not dessin and not l[0]["s"] or not (dessin or sum(b["l"] for b in l if b["bulle"]) >= 0.2 * lecteurs):
            continue
        if any(t == x or len(x) > 3 and (t.startswith(x) or t.endswith(x)) for a in aut for x in auteurs_mangas.get(a, ()) for t in titres):
            trouves.add(cle)
        elif dessin and " " in nom:   # auteur écrit autrement : titre exact de plusieurs mots, connu, même année
            annee, votes = (titres_mangas or {}).get(fs.norm(re.sub(r"\s*\(.*?\)$", "", nom)), (0, 0))
            if votes >= 1000 and any(b["d"] and abs(int(b["d"][:4]) - annee) <= 1 for b in l):
                trouves.add(cle)
    for cle, aut in bds.items():
        for a in aut:
            de.setdefault(a, []).append(cle in trouves)
    return trouves | {cle for cle, aut in bds.items() if any(sum(de[a]) * 2 >= len(de[a]) for a in aut)}


# Corrections à la main, titre sans espaces ni accents
BD_FORCEES, MANGAS_FORCES = {"ythelastman"}, {"medalist"}


def est_dessine(l):
    """La moitié des lecteurs au moins ont lu un tome dessiné : Hardcover range « Y: The Last Man » parmi les livres."""
    return fs.norm(l[0]["sn"] or l[0]["t"]) in BD_FORCEES or not est_roman(l) and sum(b["l"] for b in l if b["cat"] == 4 or b["trait"]) * 2 > sum(b["l"] for b in l)


def est_manga(l, auteurs_mangas):
    """Livres d'une même série : un manga si une part notable de ses lecteurs a un tome étiqueté ainsi. Les romans (« light novels ») restent."""
    if any(re.search(r"\(manga\)", b["sn"] or b["t"], re.I) for b in l[:1]):
        return True
    if est_roman(l):
        return False
    return any(a in auteurs_mangas for b in l[:3] for a in map(fm.cle_auteur, b["au"])) and sum(b["l"] for b in l if b["manga"]) >= 0.2 * sum(b["l"] for b in l)   # « Scott Pilgrim » et « Monstress » portent aussi l'étiquette


def part_dessin(tags, mini=1):
    """Poids de « comics », « graphic novel »… face au genre le plus cité : une étiquette isolée ne fait pas une BD."""
    g = [t for t in tags.get("Genre") or [] if t.get("tag")]
    return max((t.get("count") or 1 for t in g if re.search(r"manga|manhwa|manhua|webtoon|comic|graphic novel", t["tag"], re.I) and (t.get("count") or 1) >= mini), default=0) / max([t.get("count") or 1 for t in g] or [1])


def alleger(b):
    """Garde le nécessaire : la réponse complète pèse 7 Ko par livre."""
    tags = b.get("cached_tags") or {}
    prend = lambda c, n: [t["tag"].strip().lower() for t in tags.get(c) or [] if t.get("tag") and not SANS_INTERET.search(t["tag"])][:n]
    f, r = b.get("featured_book_series") or {}, re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", b.get("description") or "")).strip()
    s = f.get("series") or {}
    brut = [t["tag"].lower() for c in ("Genre", "Tag") for t in tags.get(c) or [] if t.get("tag")]
    return {"id": b["id"], "t": b["title"], "slug": b.get("slug"), "d": date(b.get("release_date")), "n": float(b.get("rating") or 0), "v": b.get("ratings_count") or 0, "l": b.get("users_count") or 0, "cat": b.get("book_category_id"),
            "essai": b.get("literary_type_id") == 2, "recueil": bool(b.get("compilation")), "img": b["cached_image"] if isinstance(b.get("cached_image"), str) else None, "g": prend("Genre", 9), "m": [t for t in prend("Mood", 5) if t in AMBIANCES],
            "manga": any(re.search(r"\bmanga\b|manhwa|manhua|webtoon", t) for t in brut), "bulle": part_dessin(tags) >= 0.3, "trait": part_dessin(tags, 3) >= 0.3, "ln": any("light novel" in t for t in brut[:12]), "au": auteurs(b.get("cached_contributors")), "alt": [t for t in b.get("alternative_titles") or [] if isinstance(t, str)],
            "r": r if len(r) <= 260 else r[:260].rsplit(" ", 1)[0] + "…", "fr": titre_fr(((b.get("editions") or [{}])[0]).get("title")),
            "s": s.get("id") if f.get("position") is not None and (s.get("primary_books_count") or 0) >= 2 else None, "sn": s.get("name")}


def auteurs(l):
    out = [a["author"]["name"] for a in l or [] if (a.get("author") or {}).get("name") and a.get("contribution") in (None, "", "Author", "Writer", "Illustrator", "Artist")]
    return list(dict.fromkeys(out))[:4]


def note(n, v, sorte):
    return round((v * n + POIDS[sorte] * MOYENNE) / (v + POIDS[sorte]), 2) if v else None


def tomes(l, j):
    """[numéro, titre, date, note sur 10, votes, lecteurs, id] : un livre par numéro entier, le plus lu ; ni intégrales, ni doublons."""
    def lire(recueils):
        par = {}
        for x in l or []:
            b, p = x.get("book") or {}, x.get("position")
            if not b or b.get("canonical_id") or b.get("compilation") and not recueils or p is None or p != int(p) or p < 1:
                continue
            if int(p) not in par or (b.get("users_count") or 0) > (par[int(p)].get("users_count") or 0):
                par[int(p)] = b
        return par
    par, tout = lire(False), lire(True)
    par = tout if len(tout) > 2 * len(par) else par   # les albums reliés de comics sont tous marqués « compilation »
    out = [[p, b["title"], date(b.get("release_date")), round(2 * float(b.get("rating") or 0), 2), b.get("ratings_count") or 0, b.get("users_count") or 0, b["id"]] for p, b in sorted(par.items())]
    return [t for i, t in enumerate(out) if t[0] <= 3 * (i + 1) + 5]   # « tome 1963 » : une année, pas un numéro


def genres(l, essai=False):
    t = "|".join(l)
    out = [n for n, r in GENRES if any(re.search(r, x) for x in l)] if t else []
    if not essai and "Essais" in out:
        out.remove("Essais")
    return out[:6] or (["Essais"] if essai else [])


def fiche_livre(b, sorte, j):
    return {"id": f"l:{b['id']}", "t": b["t"], "to": b["fr"] if b["fr"] and fs.norm(b["fr"]) != fs.norm(b["t"]) else None, "a": int(b["d"][:4]) if b["d"] else None, "d": b["d"], "de": b["d"] if b["d"] <= j else "", "et": "fini", "n": round(2 * b["n"], 2) or None, "v": b["v"], "c": note(2 * b["n"], b["v"], sorte),
            "l": b["l"], "img": b["img"], "r": b["r"], "u": f"https://hardcover.app/books/{b['slug']}" if b["slug"] else None, "g": genres(b["g"], b["essai"]), "ty": "rg" if sorte == "bd" else "essai" if b["essai"] else "roman",
            "th": [*b["g"], *b["m"], *("@" + a for a in b["au"])], "alt": [b["fr"], *b["alt"]], "x": 1 if sorte == "bd" else None, "li": [b["id"]]}


def fiche_serie(s, connus, sorte, j):
    """connus : ses livres déjà lus dans le catalogue, du plus au moins connu."""
    tm = tomes(s.get("book_series"), j)
    sortis, avenir = [t for t in tm if t[2] and t[2] <= j or not t[2] and t[5] > 1], [t for t in tm if t[2] > j]
    if not sortis:
        return None
    v, premier = sum(t[4] for t in sortis), next((b for t in sortis for b in connus if b["id"] == t[6]), connus[0] if connus else None)
    n = sum(t[3] * t[4] for t in sortis) / v if v else 0
    compte = {}
    for b in connus:
        for rang, g in enumerate([*b["g"], *b["m"]]):
            compte[g] = compte.get(g, 0) + 1 / (rang + 2)
    th = [g for g, _ in sorted(compte.items(), key=lambda x: -x[1])][:13]
    au = list(dict.fromkeys(a for b in connus[:3] for a in b["au"]))[:4]
    essai = bool(connus) and all(b["essai"] for b in connus)
    dates = [t[2] for t in sortis if t[2]]
    return {"id": f"s:{s['id']}", "t": s["name"], "a": int(min(dates)[:4]) if dates else None, "d": min(dates, default=""), "de": max(dates, default=""), "dc": max(t[0] for t in sortis), "et": "fini" if s.get("is_completed") else "cours",
            "av": [avenir[0][0], avenir[0][1], avenir[0][2]] if avenir else None, "n": round(n, 2) or None, "v": v, "c": note(n, v, sorte), "l": max([t[5] for t in sortis] + [b["l"] for b in connus]), "img": (premier or {}).get("img"), "r": (premier or {}).get("r"),
            "u": f"https://hardcover.app/series/{s['slug']}" if s.get("slug") else None, "g": genres(th, essai), "ty": "comics" if sorte == "bd" else "essai" if essai else "roman", "th": [*th, *("@" + a for a in au)],
            "tm": [[t[0], t[1], t[2][:10], t[3], t[4]] for t in tm], "alt": [x for b in connus for x in (b["t"], b["fr"], *b["alt"])] + [t[1] for t in tm], "x": 1 if sorte == "bd" else None, "li": [t[6] for t in tm] + [b["id"] for b in connus]}


CATEGORIES_WP = ["Série de bande dessinée française", "Série de bande dessinée belge", "Série de bande dessinée suisse", "Série de bande dessinée franco-belge", "Série Dupuis", "Série Dargaud", "Série Le Lombard", "Série Casterman", "Série Soleil Productions", "Série Bamboo Édition", "Série Les Humanoïdes associés"]

ARTICLES_WP = ["Les Tuniques bleues"]   # séries hors de ces catégories : en ajouter ici si une BD connue manque


def series_wikipedia(appel_wiki):
    """Identifiants Wikidata des séries rangées dans ces catégories de Wikipédia : « Gaston » et « Les Tuniques bleues » n'ont ni langue ni pays dans Wikidata."""
    d = appel_wiki("POST", "https://fr.wikipedia.org/w/api.php", data={"action": "query", "format": "json", "formatversion": 2, "redirects": 1, "titles": "|".join(ARTICLES_WP), "prop": "pageprops", "ppprop": "wikibase_item"})
    out = {(p.get("pageprops") or {}).get("wikibase_item") for p in (d.get("query") or {}).get("pages", [])}
    for c in CATEGORIES_WP:
        suite, base = {}, {"action": "query", "format": "json", "formatversion": 2, "generator": "categorymembers", "gcmtitle": "Catégorie:" + c, "gcmnamespace": 0, "gcmlimit": 500, "prop": "pageprops", "ppprop": "wikibase_item", "maxlag": 5}
        for _ in range(20):
            d = appel_wiki("POST", "https://fr.wikipedia.org/w/api.php", data={**base, **suite})
            out |= {(p.get("pageprops") or {}).get("wikibase_item") for p in (d.get("query") or {}).get("pages", [])}
            suite = d.get("continue")
            if not suite:
                break
    return out - {None}


def series_bd(appel_wiki, en_plus=()):
    """Séries et romans graphiques en français d'après Wikidata. {Q: {fr, en, art, au, g, d, fin}} Les identifiants d'abord, les détails par 200 : en une fois, le délai est dépassé."""
    lire = lambda q: appel_wiki("POST", "https://query.wikidata.org/sparql", data={"query": q, "format": "json"})["results"]["bindings"]
    val = lambda l, c: (l.get(c) or {}).get("value") or ""
    num = lambda v: v.rsplit("/", 1)[1]
    ids = sorted({num(val(l, "s")) for q in ("?s wdt:P407|wdt:P364 wd:Q150 . ?s wdt:P31/wdt:P279* wd:Q1004", "VALUES ?c { wd:Q142 wd:Q31 wd:Q39 } ?s wdt:P495 ?c . ?s wdt:P31/wdt:P279* wd:Q14406742") for l in lire("SELECT DISTINCT ?s WHERE { %s }" % q)} | set(en_plus))
    out, albums = {}, {}
    for k in range(0, len(ids), 200):
        lot = "VALUES ?s { " + " ".join("wd:" + i for i in ids[k:k + 200]) + " } "
        for l in lire("SELECT ?s ?fr ?mul ?en ?art ?d ?fin WHERE { " + lot + "OPTIONAL { ?s rdfs:label ?fr FILTER(LANG(?fr) = \"fr\") } OPTIONAL { ?s rdfs:label ?mul FILTER(LANG(?mul) = \"mul\") } OPTIONAL { ?s rdfs:label ?en FILTER(LANG(?en) = \"en\") } OPTIONAL { ?a schema:about ?s ; schema:isPartOf <https://fr.wikipedia.org/> ; schema:name ?art } OPTIONAL { ?s wdt:P577|wdt:P571|wdt:P580 ?d } OPTIONAL { ?s wdt:P582|wdt:P576 ?fin } }"):
            o = out.setdefault(num(val(l, "s")), {"fr": val(l, "fr") or val(l, "mul") or val(l, "en"), "en": val(l, "en"), "art": val(l, "art"), "au": [], "g": [], "d": "", "fin": ""})
            o["d"] = min(filter(None, (o["d"], date(val(l, "d")[:10]))), default="")
            o["fin"] = o["fin"] or date(val(l, "fin")[:10])
        for l in lire("SELECT ?s ?c ?t ?x WHERE { " + lot + "{ ?s wdt:P50|wdt:P58|wdt:P110|wdt:P170 ?x . ?x rdfs:label ?t FILTER(LANG(?t) IN (\"fr\", \"mul\")) BIND(\"au\" AS ?c) } UNION { ?s wdt:P136 ?x . ?x rdfs:label ?t FILTER(LANG(?t) = \"en\") BIND(\"g\" AS ?c) } UNION { ?s wdt:P179 ?x BIND(\"serie\" AS ?c) } }"):
            o, c = out.get(num(val(l, "s"))), val(l, "c")
            if c == "serie":
                albums[num(val(l, "s"))] = num(val(l, "x"))
            elif o and val(l, "t") not in o[c]:
                o[c].append(val(l, "t"))
    return {q: o for q, o in out.items() if o["fr"] and (q in en_plus or albums.get(q) not in out)}   # un album d'une série déjà présente n'a pas sa fiche


def vues_fr(appel_wiki, titres):
    out = {}
    for k in range(0, len(titres), 50):
        suite, base = {}, {"action": "query", "format": "json", "formatversion": 2, "prop": "pageviews", "pvipdays": 30, "maxlag": 5, "titles": "|".join(titres[k:k + 50])}
        for _ in range(60):
            d = appel_wiki("POST", "https://fr.wikipedia.org/w/api.php", data={**base, **suite})
            for p in (d.get("query") or {}).get("pages", []):
                l = [x for x in (p.get("pageviews") or {}).values() if x is not None]
                if l:
                    out[p["title"]] = sum(l) / len(l)
            suite = d.get("continue")
            if not suite:
                break
    return out


def variantes(t):
    """Écritures possibles d'un nom de série : Hardcover ne cherche qu'à l'identique."""
    t = re.sub(r"\s*\((bande dessinée|série|BD)[^)]*\)$", "", t, flags=re.I).strip()
    sans = re.sub(r"^(les?|la|l['’]|the|une?)\s*", "", t, flags=re.I)
    l = [t, t.replace("’", "'"), t.replace("'", "’"), t.title(), sans, sans[:1].upper() + sans[1:], sans.title()]
    return [x for x in dict.fromkeys(l) if len(x) > 1]


famille = lambda noms: {fs.norm(n.split()[-1]) for n in noms if n.split()} - {""}


def relier_bd(wiki, series, seuls):
    """{Q: série Hardcover ou livre seul} : même nom ET un auteur en commun."""
    par, liens = {}, {}
    for s in series:
        par.setdefault(fs.norm(s["name"]), []).append(s)
    for b in seuls:
        for t in {fs.norm(b["t"]), fs.norm(b["fr"])} - {""}:
            par.setdefault(t, []).append(b)
    for q, o in wiki.items():
        au = famille(o["au"])
        cand = [c for t in dict.fromkeys(fs.norm(v) for n in (o["fr"], o["en"]) if n for v in variantes(n)) for c in par.get(t, []) if au & famille(c["au"])]
        if cand:
            liens[q] = max(cand, key=lambda c: ("book_series" in c, c.get("l") or 0))
    return liens


# Contrôle à chaque passage, sur des titres connus de tous (rien de Gaylor) : (où ils doivent être, titres)
TEMOINS = [("bd", ["Watchmen", "Saga", "Batman: Year One", "The Sandman", "Persepolis", "Blacksad", "Heartstopper", "Scott Pilgrim", "Maus", "Bone", "Hellboy", "Invincible (Collected Editions)", "The Walking Dead", "Calvin and Hobbes", "Sin City", "V for Vendetta", "Y: The Last Man", "Preacher (9-Volume Edition)", "Fables", "Locke & Key", "Monstress", "Daredevil: Yellow", "Ms. Marvel (2014)",
                   "Largo Winch", "Les Tuniques bleues", "Thorgal", "Lanfeust de Troy", "XIII", "Astérix", "Les Aventures de Tintin", "Gaston", "Spirou et Fantasio", "Lucky Luke", "Blake et Mortimer", "L'Arabe du futur", "Les Vieux Fourneaux", "Le Chat du rabbin", "Valérian et Laureline", "Les Schtroumpfs", "L'Incal", "Blueberry"]),
           ("livre", ["No Longer Human", "Dune", "Harry Potter", "1984", "The Stormlight Archive", "The Hobbit, or There and Back Again", "Overlord (Light Novel)", "Sword Art Online (Light Novels)", "Re:ZERO -Starting Life in Another World- (Light Novel)", "Scoop", "Unearthly", "Battle Royale", "All You Need Is Kill", "Kafka on the Shore"]),
           (None, ["Berserk", "Death Note", "Chainsaw Man", "One-Punch Man", "Fullmetal Alchemist", "Spy x Family", "Jujutsu Kaisen", "Bleach", "Naruto", "One Piece", "Dragon Ball", "Tokyo Ghoul", "My Hero Academia", "Dandadan", "Haikyu!!", "Berserk Deluxe Edition", "Villains Are Destined to Die (Manga)", "Goodnight Punpun", "Gantz", "Vinland Saga", "Slam Dunk", "Hellsing", "The Summer Hikaru Died", "Medalist", "The Cosmere", "Middle Earth"])]


def controle(tous):
    ou = {}
    for sorte, l in tous.items():
        for k in l:
            for t in (k["t"], k.get("to"), *k["alt"][:3]):
                ou.setdefault(fs.norm(t), set()).add(sorte)
    for sorte, titres in TEMOINS:
        rates = [t for t in titres if (ou.get(fs.norm(t)) if sorte is None else (sorte not in ou.get(fs.norm(t), ()) or "(Light" in t and "bd" in ou[fs.norm(t)]))]
        print(f"Contrôle {sorte or 'absents'} : {len(titres) - len(rates)} sur {len(titres)}" + (f", à revoir : {', '.join(rates)}" if rates else ""))


def court(k, garder_tomes):
    return {c: v for c, v in k.items() if v not in (None, "", [], 0) and c not in ("alt", "li", "th", "vues") and (c != "tm" or garder_tomes)}


def paquets(d, limite=LIMITE):
    """{id: valeur} en autant de documents qu'il faut ; la place d'un id se retrouve avec crc32(id) % nombre."""
    n = 1
    while True:
        gz = [fs.paquet({i: v for i, v in d.items() if zlib.crc32(i.encode()) % n == p}) for p in range(n)]
        if max(map(len, gz)) <= limite:
            return gz
        n += 1


def noms_alt(k):
    vus, l = {fs.norm(k["t"]), fs.norm(k.get("to")), ""}, []
    for t in k["alt"]:
        if t and re.search("[A-Za-z]", t) and fs.norm(t) not in vus and len(l) < 40:
            vus.add(fs.norm(t))
            l.append(t.replace("|", " "))
    return "|".join(l)


def main():
    for v in ("FIREBASE_SERVICE_ACCOUNT", "HARDCOVER_TOKEN"):
        if not os.environ.get(v):
            print(f"Secret {v} absent : rien à faire")
            return 0
    debut, aujourdhui = time.time(), dt.date.today()
    chrono, j, jours = lambda: f"({(time.time() - debut) / 60:.1f} min, {APPELS[0]} questions)", aujourdhui.isoformat(), lambda n: (aujourdhui - dt.timedelta(days=n)).isoformat()
    db = fs.connexion()
    comptes = [c for u in db.collection("utilisateurs").list_documents() for c in [u.collection("dig")] if c.document("serie_liste").get().exists]
    etats = [((c.document("livre_etat").get().to_dict() or {}).get("series") or {}) for c in comptes]
    suivis = {i for e in etats for i, v in e.items() if v.get("s") and v["s"] != "non"}

    # 1. Hardcover : livres, romans graphiques, sorties récentes, tendances, titres suivis
    par = {}
    for ou in ({"users_count": {"_gte": LECTEURS_LIVRE}, "book_category_id": {"_in": [c for c in CATEGORIES if c != 4]}}, {"users_count": {"_gte": LECTEURS_BD}, "book_category_id": {"_eq": 4}},
               {"users_count": {"_gte": LECTEURS_NEUF, "_lt": LECTEURS_LIVRE}, "book_category_id": {"_in": [1, 2, 10]}, "release_date": {"_gte": jours(NEUF), "_lte": j}}):
        l = livres(ou)
        par.update({b["id"]: b for b in l})
        print(f"Hardcover : {len(l)} livres lus {chrono()}")
    tendances = []
    for k in range(TENDANCES):
        tendances += (hc("query($o:Int!){books_trending(duration:month, limit:100, offset:$o){ids}}", o=k * 100)["books_trending"] or {}).get("ids") or []
    rang = {i: r for r, i in enumerate(dict.fromkeys(tendances))}
    manquants = [i for i in [*rang, *(int(i[2:]) for i in suivis if i[:2] == "l:")] if i not in par]
    for k in range(0, len(manquants), TAILLE):
        par.update({b["id"]: b for b in livres({"id": {"_in": manquants[k:k + TAILLE]}}, TAILLE)})
    paquet = {}
    for b in sorted(par.values(), key=lambda b: -b["l"]):
        paquet.setdefault(b["s"] or f"l{b['id']}", []).append(b)
    par_auteur = fm.lire_gz(db.collection("robot_dig").document("mangakas"), {})
    titres = {}
    for i in fm.lire_gz(comptes[0].document("manga_index"), []) if comptes else []:   # [id, titre, année, note, votes, original, type]
        for t in (i[1], i[5]):
            if i[6] != "autre" and t and (i[4] or 0) >= titres.get(fs.norm(t), (0, 0))[1]:
                titres[fs.norm(t)] = (i[2] or 0, i[4] or 0)
    reconnus = mangas_reconnus(paquet, par_auteur, titres)
    mangas = {b["id"] for c, l in paquet.items() if c in reconnus or fs.norm(l[0]["sn"] or l[0]["t"]) in MANGAS_FORCES or est_manga(l, par_auteur) and (l[0]["s"] or l[0]["cat"] == 4) for b in l}
    print(f"Mangas reconnus par auteur et titre : {len(reconnus)}, d'après {len(par_auteur)} auteurs")
    print(f"Tendances : {len(rang)} · mangas écartés (ils ont leur onglet) : {len(mangas)} {chrono()}")

    # 2. BD franco-belge : Wikidata, vues de Wikipédia en français
    wiki, vues = {}, {}
    try:
        appel_wiki = fs.appel_wikimedia()
        categories = series_wikipedia(appel_wiki)
        wiki = series_bd(appel_wiki, categories)
        print(f"Wikipédia : {len(categories)} séries dans les catégories, présentes {len(categories & set(wiki))}")
        vues = vues_fr(appel_wiki, sorted({o["art"] for o in wiki.values() if o["art"]}))
    except Exception as e:   # étape non bloquante
        print("Wikidata indisponible :", type(e).__name__)
    noms = sorted({v for o in wiki.values() for t in (o["fr"], o["en"]) if t for v in variantes(t)})
    print(f"Wikidata : {len(wiki)} BD en français, {len(vues)} articles lus {chrono()}")
    trouvees = {}
    for k in range(0, len(noms), 400):
        for s in hc("query($n:[String!]!){series(where:{name:{_in:$n}, canonical_id:{_is_null:true}, books_count:{_gt:0}}){id name slug is_completed %s}}" % (TOMES % " cached_contributors cached_image(path:\"url\")"), n=noms[k:k + 400])["series"]:
            s["au"] = list(dict.fromkeys(a for x in s["book_series"] if x.get("book") for a in auteurs(x["book"].get("cached_contributors"))))
            s["l"] = max((x["book"]["users_count"] or 0 for x in s["book_series"] if x.get("book")), default=0)
            trouvees[s["id"]] = s
    liens = relier_bd(wiki, trouvees.values(), [b for b in par.values() if not b["s"] and b["id"] not in mangas])
    bd_series = {s["id"] for s in liens.values() if "book_series" in s}
    print(f"BD reliées à Hardcover : {len(liens)} dont {len(bd_series)} séries, parmi {len(trouvees)} séries de même nom {chrono()}")

    # 3. Séries : tous leurs tomes
    groupes = {}
    for b in sorted(par.values(), key=lambda b: -b["l"]):
        if b["s"] and b["id"] not in mangas:
            groupes.setdefault(b["s"], []).append(b)
    voulues = [i for i in dict.fromkeys([*groupes, *(int(i[2:]) for i in suivis if i[:2] == "s:")]) if i not in bd_series]
    series = {}
    for k in range(0, len(voulues), 60):
        for s in hc("query($i:[Int!]!){series(where:{id:{_in:$i}}){id name slug is_completed %s}}" % (TOMES % ""), i=voulues[k:k + 60])["series"]:
            series[s["id"]] = s
    print(f"Séries : {len(series)} lues sur {len(voulues)} {chrono()}")

    # 4. Fiches
    cat, pris = {}, set()
    for q, o in wiki.items():
        h = liens.get(q)
        g = [x.lower() for x in o["g"]]
        if h and "book_series" in h:
            k = fiche_serie(h, groupes.get(h["id"], []), "bd", j)
            if k and not k["img"]:
                k["img"] = next((x["book"]["cached_image"] for x in h["book_series"] if x.get("book") and isinstance(x["book"].get("cached_image"), str)), None)
        else:
            k = fiche_livre(h, "bd", j) if h else None
        k = k or {"a": None, "d": "", "n": None, "v": 0, "c": None, "l": 0, "g": [], "th": [], "alt": [], "li": [], "x": 1}
        pris.update(k["li"])
        k.update({"id": "w:" + q, "t": o["fr"], "to": o["en"] if o["en"] and fs.norm(o["en"]) != fs.norm(o["fr"]) else None, "ty": "fb", "vues": vues.get(o["art"], 0), "a": int(o["d"][:4]) if o["d"][:4].isdigit() else k["a"], "d": o["d"] or k["d"],
                  "g": list(dict.fromkeys([*k["g"], *genres(g)]))[:6], "th": list(dict.fromkeys([*g, *k["th"], *("@" + a for a in o["au"][:4])])), "alt": [k.get("t"), *k["alt"]]})
        k["et"] = "fini" if o["fin"] or k.get("et") == "fini" else "cours"
        if o["art"]:
            k["wp"] = o["art"]
        if h or k["vues"]:
            cat[k["id"]] = k
    univers = 0
    for i, s in series.items():
        l, tm = groupes.get(i, []), [t[6] for t in tomes(s["book_series"], j)]
        ailleurs = sum(b in par and par[b]["s"] not in (None, i) for b in tm)
        if re.search(r"single issues", s["name"], re.I) or ailleurs * 2 >= len(tm) > 0:   # numéros vendus à l'unité, ou univers (« Cosmere ») dont les livres ont déjà leur propre série
            univers += 1
            continue
        bd = bool(l) and est_dessine(l)
        k = fiche_serie(s, l, "bd" if bd else "livre", j)
        if k and not (set(k["li"][:1]) & pris):
            pris.update(k["li"])
            cat[k["id"]] = k
    for b in par.values():
        dessin = est_dessine([b]) and (b["cat"] == 4 or not b["manga"])   # « Battle Royale » : le roman, étiqueté comme son manga
        if dessin and re.search(r"\bvol(ume)?\.?\s*([2-9]|\d\d)|#\s*\d", b["t"], re.I):
            continue   # un tome isolé d'une série absente
        if b["id"] not in pris and b["id"] not in mangas and not (b["recueil"] and b["s"] and not dessin):
            cat[f"l:{b['id']}"] = fiche_livre(b, "bd" if dessin else "livre", j)
    alias = {f"l:{b}": i for i, k in cat.items() for b in k["li"] if f"l:{b}" in suivis and i != f"l:{b}"}   # un livre seul devenu série
    alias.update({f"s:{s['id']}": f"w:{q}" for q, s in liens.items() if "book_series" in s and f"s:{s['id']}" in suivis})
    suivis = {alias.get(i, i) for i in suivis}

    # 5. Popularité : tendances du mois, puis nombre de lecteurs. BD : le meilleur de deux rangs (vues Wikipédia, lecteurs Hardcover), sinon le franco-belge disparaît
    tous = {"livre": [k for k in cat.values() if not k.get("x")], "bd": [k for k in cat.values() if k.get("x")]}
    r = lambda k: min((rang[b] for b in k["li"] if b in rang), default=10 ** 6)
    for p, k in enumerate(sorted(tous["livre"], key=lambda k: (r(k), -k["l"]))):
        k["w"] = 10 ** 6 - p
    for groupe, cle in ((lambda k: k["ty"] == "fb", lambda k: -k["vues"]), (lambda k: k["ty"] != "fb", lambda k: (r(k), -k["l"]))):
        for p, k in enumerate(sorted(filter(groupe, tous["bd"]), key=cle)):
            k["w"] = 10 ** 6 - 2 * p - (k["ty"] == "fb")
    print("Univers et numéros à l'unité ignorés :", univers, "· fiches :", {s: len(l) for s, l in tous.items()}, "· BD par type :", {t: sum(k["ty"] == t for k in tous["bd"]) for t in ("fb", "comics", "rg")}, "· franco-belge notées :", sum(k["ty"] == "fb" and bool(k["n"]) for k in tous["bd"]), chrono())

    controle(tous)
    maj = int(time.time() * 1000)
    for sorte, l in tous.items():
        l.sort(key=lambda k: -k["w"])
        neufs = [k for k in l if jours(1100) <= (k.get("de") or "") <= j]
        bons = sorted((k for k in l if k["c"] and k["v"] >= (100 if sorte == "livre" else 15)), key=lambda k: -k["c"])[:MEILLEURS[sorte]]
        for k in bons:
            k["b"] = 1
        sel = list({k["id"]: k for k in [*(cat[i] for i in suivis if i in cat), *l[:POPULAIRES], *neufs[:POPULAIRES], *bons] if bool(k.get("x")) == (sorte == "bd")}.values())
        noms_th = {}
        themes = fs.paquet({"th": {k["id"]: [noms_th.setdefault(t, len(noms_th)) for t in k["th"]] for k in sel}, "noms": list(noms_th)})
        img = lambda k: {**k, "img": k["img"][len(IMAGES):] if (k.get("img") or "").startswith(IMAGES) else k.get("img")}
        fiches = [img(court(k, k["id"] in suivis)) for k in sel]
        gz = fs.paquet(fiches)
        if len(gz) > 1_000_000:
            gz = fs.paquet([{c: v for c, v in k.items() if c != "r"} for k in fiches])
        docs = {"index": paquets({k["id"]: [k["t"], k.get("a"), k["n"], k["v"], k.get("to"), k["ty"], k["w"]] for k in l}), "noms": paquets({k["id"]: n for k in l for n in [noms_alt(k)] if n}), "fiches": paquets({k["id"]: {**img(court(k, True)), "th": k["th"]} for k in l})}
        for c in comptes:
            c.document(sorte + "_catalogue").set({"maj": maj, "gz": gz, "nb": {n: len(p) for n, p in docs.items()}})
            c.document(sorte + "_themes").set({"maj": maj, "gz": themes})
            for n, p in docs.items():
                for i, x in enumerate(p):
                    c.document(f"{sorte}_{n}{i}").set({"maj": maj, "gz": x})
        print(f"Catalogue {sorte} : {len(sel)} titres, {len(gz) // 1024} Ko, récents {len(neufs)} dont {sum((k.get('de') or '') >= jours(92) for k in neufs)} en 3 mois, images {sum(bool(k.get('img')) for k in sel)}, meilleurs {len(bons)} (seuil {bons[-1]['c'] if bons else '-'}) · étiquettes {len(themes) // 1024} Ko ·", {n: f"{len(p)} doc, {sum(map(len, p)) // 1024} Ko" for n, p in docs.items()})
    for c in comptes:
        c.document("livre").set({"maj": maj, "fiches": [], "alias": alias, "mode": "hardcover"})
    print(f"Terminé {chrono()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
