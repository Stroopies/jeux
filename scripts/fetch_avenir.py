"""Jeux à venir (Dig, onglet Jeux > À venir) → data/avenir_games.json

- Steam : classement public des jeux à venir les plus ajoutés aux listes de souhaits, puis fiches (date, étiquettes, image).
- Adultes : même chose par la recherche de l'API, que le classement public cache.
- Consoles : articles Wikipédia « Upcoming video games » et Wikidata (dates, plateformes) ; rang estimé d'après les vues Wikipédia.
Une ligne par jeu : appid, title, tags (numéros, table « tags »), date (fin de la période annoncée), p (j jour, m mois, t trimestre, a année ; absent = sans date),
img, r (résumé), rang (1 = le plus attendu), plat, adulte.
"""
import calendar
import datetime as dt
import json
import re
import sys

import fetch_steam as fs
import fetch_switch as fw

PAGES, PAGES_ADULTES, MINIMUM = 12, 5, 300
PRECISION = {"date_full": "j", "date_month": "m", "date_quarter": "t", "date_year": "a"}
CONSOLES = {"Nintendo Switch 2": "Switch 2", "Nintendo Switch": "Switch", "PlayStation 5": "PS5", "PlayStation 4": "PS4", "Xbox Series X and Series S": "Xbox", "Xbox Series X/S": "Xbox", "Xbox Series": "Xbox",
            "Microsoft Windows": "PC", "Windows": "PC", "macOS": "PC", "Linux": "PC"}
C = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))


def fiche_steam(it, rang):
    if it.get("success") != 1 or it.get("type") != 0:
        return None
    rel, a, info = it.get("release") or {}, it.get("assets") or {}, it.get("basic_info") or {}
    if not (it.get("is_coming_soon") or rel.get("is_coming_soon")):
        return None
    g = {"appid": it.get("appid") or it["id"], "title": (it.get("name") or "").strip(), "tags": [x["tagid"] for x in it.get("tags") or []][:20], "rang": rang, "plat": ["PC"]}
    p, t = PRECISION.get(rel.get("coming_soon_display")), rel.get("steam_release_date")
    if p and t:
        g["date"], g["p"] = dt.datetime.fromtimestamp(t, dt.timezone.utc).date().isoformat(), p
    if a.get("header") and a.get("asset_url_format"):
        g["img"] = a["asset_url_format"].replace("${FILENAME}", a["header"])
    if info.get("short_description"):
        g["r"] = info["short_description"][:260]
    if fs.est_adulte(it):
        texte = f"{g['title']} {info.get('short_description') or ''}"
        if fs.JAMAIS.search(texte) or fs.evoque_mineurs([], texte):
            return None
        g["adulte"] = 1
    return g if g["title"] else None


def steam():
    ordre = []
    for k in range(PAGES):
        d = fs.get("https://store.steampowered.com/search/results/", {"filter": "popularwishlist", "category1": 998, "infinite": 1, "start": 100 * k, "count": 100, "cc": "us", "l": "english", "ndl": 1})
        l = [r["appid"] for r in fs.parse_search_rows((d or {}).get("results_html") or "")]
        if not l:
            break
        ordre += l
    ordre = list(dict.fromkeys(ordre))
    out = []
    ctx = {"language": "english", "country_code": "US", "steam_realm": 1}
    for k in range(0, len(ordre), 100):
        q = {"ids": [{"appid": i} for i in ordre[k:k + 100]], "context": ctx, "data_request": fs.GETITEMS}
        items = ((fs.get("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/", {"input_json": json.dumps(q)}) or {}).get("response") or {}).get("store_items") or []
        rang = {i: k + n + 1 for n, i in enumerate(ordre[k:k + 100])}
        out += [g for it in items if (g := fiche_steam(it, rang.get(it.get("appid") or it.get("id"), 9999)))]
    vus, n = {g["appid"] for g in out}, 0
    for k in range(PAGES_ADULTES):
        q = {"query": {"start": 100 * k, "count": 100, "sort": 20, "filters": {"coming_soon_only": True, "type_filters": {"include_games": True}, "tagids_must_match": [{"tagids": [str(t) for t in fs.TAGS_ADULTES]}]}},
             "context": ctx, "data_request": fs.GETITEMS}
        for it in ((fs.get("https://api.steampowered.com/IStoreQueryService/Query/v1/", {"input_json": json.dumps(q)}) or {}).get("response") or {}).get("store_items") or []:
            g = fiche_steam(it, 0)
            if g and g.get("adulte") and g["appid"] not in vus:
                n += 1
                vus.add(g["appid"])
                out.append({**g, "rang": 5000 + n})   # classés entre eux, après les autres
    return out


def fin_periode(iso, precision):
    """Date Wikidata + précision (11 jour, 10 mois, 9 année) -> (dernier jour possible, lettre)"""
    a, m, j = map(int, iso[:10].split("-"))
    if precision >= 11:
        return f"{a}-{m:02}-{j:02}", "j"
    if precision == 10:
        return f"{a}-{m:02}-{calendar.monthrange(a, m)[1]}", "m"
    return (f"{a}-12-31", "a") if precision == 9 else (None, None)


def lister_wiki(aujourdhui):
    """{article: {q, steam, plat, date, p}} des jeux à venir ayant un article en anglais."""
    # Deux temps : les identifiants d'abord (rapide), puis les fiches par paquets. Tout demander d'un coup dépasse le temps permis par Wikidata.
    ids = {l["s"].rsplit("/", 1)[-1] for l in fw.sparql(f"""SELECT DISTINCT ?s WHERE {{ ?s wdt:P577 ?x . hint:Prior hint:rangeSafe true . FILTER(?x > "{aujourdhui}T00:00:00Z"^^xsd:dateTime) ?s wdt:P31 wd:Q7889 . }}""")}
    titres, suite = [], {}
    while suite is not None:
        d = fw.appel(fw.WIKI, {"action": "query", "format": "json", "list": "categorymembers", "cmtitle": "Category:Upcoming video games", "cmlimit": 500, "cmtype": "page", **suite})
        titres += [x["title"] for x in d["query"]["categorymembers"]]
        suite = d.get("continue")
    ids |= {q for pg in fw.wiki(titres, 50, prop="pageprops", ppprop="wikibase_item").values() if (q := (pg.get("pageprops") or {}).get("wikibase_item"))}
    lignes, l = [], sorted(ids)
    for k in range(0, len(l), 100):
        lignes += fw.sparql("SELECT ?t ?steam ?d ?pr ?pl WHERE { VALUES ?s { " + " ".join("wd:" + q for q in l[k:k + 100]) + """ } FILTER EXISTS { ?s wdt:P31/wdt:P279* wd:Q7889 } ?a schema:about ?s ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?t .
            OPTIONAL { ?s wdt:P1733 ?steam } OPTIONAL { ?s p:P577 [ psv:P577 [ wikibase:timeValue ?d ; wikibase:timePrecision ?pr ] ] }
            OPTIONAL { ?s wdt:P400 ?po . ?po rdfs:label ?pl FILTER(LANG(?pl) IN ("en", "mul")) } }""")
    out, dates = {}, {}
    for l in lignes:
        o = out.setdefault(l["t"], {"steam": None, "plat": []})
        o["steam"] = o["steam"] or (int(l["steam"]) if l.get("steam", "").isdigit() else None)
        p = CONSOLES.get(l.get("pl"))
        if p and p not in o["plat"]:
            o["plat"].append(p)
        if l.get("d") and re.match(r"\d{4}-", l["d"]):
            dates.setdefault(l["t"], set()).add((l["d"][:10], int(l["pr"])))
    for t, s in dates.items():
        if any(pr >= 11 and d <= aujourdhui for d, pr in s):   # déjà sorti quelque part
            out[t]["sorti"] = True
        fut = sorted(((f, p, -pr) for d, pr in s for f, p in [fin_periode(d, pr)] if f and f >= aujourdhui), key=lambda x: (x[2], x[0]))   # la plus précise, puis la première
        if fut:
            out[t]["date"], out[t]["p"] = fut[0][:2]
        elif all(pr >= 9 and fin_periode(d, pr)[0] < aujourdhui for d, pr in s):
            out[t]["sorti"] = True
    return {t: o for t, o in out.items() if not re.match(r"List of |.*\((series|franchise|video game series)\)$", t)}


def rang_estime(vues, reperes):
    """Rang d'un jeu console : celui des 5 jeux Steam aux vues Wikipédia les plus proches (médiane)."""
    if not reperes or not vues:
        return 2000
    return sorted(r for _, r in sorted(reperes, key=lambda x: abs(x[0] - vues))[:5])[min(5, len(reperes)) // 2]


def consoles(jeux, aujourdhui):
    w = {t: o for t, o in lister_wiki(aujourdhui).items() if not o.get("sorti")}
    print(f"Wikipédia : {len(w)} jeux à venir avec un article")
    pages = fw.wiki(sorted(w), 20, prop="pageviews|pageimages|extracts", pvipdays=8, piprop="thumbnail", pithumbsize=460, pilicense="any", exintro=1, explaintext=1, exsentences=2, exlimit="max")
    vues = {t: sum(v or 0 for v in ((pages.get(t) or {}).get("pageviews") or {}).values()) / 7 for t in w}
    par_id = {g["appid"]: g for g in jeux}
    noms = {re.sub(r"[^a-z0-9]", "", g["title"].lower()): g for g in jeux}
    ajouts, reperes = [], []
    propre = lambda t: re.sub(r"\s*\((upcoming |\d{4} )?(video )?game\)$", "", t)
    reste = []
    for t, o in w.items():
        g = par_id.get(o["steam"]) or noms.get(re.sub(r"[^a-z0-9]", "", propre(t).lower()))
        if g:
            g["plat"] = ["PC"] + [p for p in o["plat"] if p != "PC"]
            if not g.get("adulte") and vues[t]:
                reperes.append((vues[t], g["rang"]))
        elif not o["steam"]:   # présent sur Steam mais loin dans le classement, ou déjà sorti : laissé à Steam
            reste.append((t, o))
    for t, o in reste:
        pg = pages.get(t) or {}
        g = {"title": propre(t), "tags": [], "rang": rang_estime(vues[t], reperes), "plat": o["plat"], "article": "https://en.wikipedia.org/wiki/" + t.replace(" ", "_"),
             **({"date": o["date"], "p": o["p"]} if o.get("date") else {})}
        if (pg.get("thumbnail") or {}).get("source"):
            g["img"] = pg["thumbnail"]["source"].split("?")[0]
        if pg.get("extract"):
            g["r"] = " ".join(pg["extract"].split())[:260]
        ajouts.append(g)
    return ajouts


def main():
    f, aujourdhui = fs.DATA / "avenir_games.json", dt.date.today().isoformat()
    ancien = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {"games": []}
    jeux = steam()
    print(f"Steam : {len(jeux)} jeux à venir dont {sum('adulte' in g for g in jeux)} adultes")
    if len(jeux) < MINIMUM:
        print("Récolte trop petite, l'ancienne liste est gardée")
        return 1
    try:
        c = consoles(jeux, aujourdhui)
    except Exception as e:   # panne non bloquante : on garde les jeux console de la veille
        print("Wikipédia en panne :", type(e).__name__, e)
        c = [g for g in ancien["games"] if not g.get("appid") and (g.get("date") or "9999") >= aujourdhui]
    noms = {t["tagid"]: t["name"].lower() for t in fs.get("https://store.steampowered.com/tagdata/populartags/english") or []}
    trad = noms or {int(k): v for k, v in (ancien.get("tags") or {}).items()}
    jeux = [g for g in jeux if not (g.get("adulte") and fs.evoque_mineurs([trad.get(t, "") for t in g["tags"]], f"{g['title']} {g.get('r', '')}"))]   # règle absolue, étiquettes comprises
    jeux = sorted(jeux + c, key=lambda g: (g["rang"], g["title"]))
    entete = {"jour": aujourdhui, "tags": {str(i): noms[i] for i in sorted({t for g in jeux for t in g["tags"]}) if i in noms} or ancien.get("tags", {})}
    f.write_text(C(entete)[:-1] + ',"games":[\n' + ",\n".join(map(C, jeux)) + "\n]}\n", encoding="utf-8")
    print(f"{len(jeux)} jeux à venir écrits, {len(c)} hors Steam, {sum('p' in g for g in jeux)} avec une période, {sum(g.get('p') == 'j' for g in jeux)} au jour près")
    return 0


if __name__ == "__main__":
    sys.exit(main())
