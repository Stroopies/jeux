"""Essai de la source : que contient Hardcover ? (couverture BD, séries, tendances). Données publiques de l'API, rien de personnel."""
import json, os, sys, time
import requests

cle = (os.environ.get("HARDCOVER_TOKEN") or "").strip()
if not cle:
    sys.exit("Secret HARDCOVER_TOKEN absent")
cle = cle if cle.lower().startswith("bearer ") else "Bearer " + cle


def q(texte, **v):
    time.sleep(1.1)
    r = requests.post("https://api.hardcover.app/v1/graphql", json={"query": texte, "variables": v}, headers={"Authorization": cle, "User-Agent": "Dig (appli perso, github.com/Stroopies/jeux)"}, timeout=60)
    j = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    if r.status_code != 200 or j.get("errors") or j.get("error"):
        print("  échec", r.status_code, json.dumps(j.get("errors") or j.get("error") or "")[:300])
    return j.get("data") or {}


F = "id title slug release_date release_year rating ratings_count users_count book_category_id literary_type_id compilation cached_image(path:\"url\") cached_tags cached_contributors alternative_titles description canonical_id featured_book_series{position series{id name slug primary_books_count books_count is_completed}}"
FR = " editions(where:{language:{code2:{_eq:\"fr\"}}}, order_by:{users_count:desc}, limit:1){title release_date}"
for n, champs, nom in ((500, F, "complet"), (500, F + FR, "avec titre francais"), (1000, F, "complet")):
    a = time.time()
    b = q("query($n:Int!){books(where:{users_count:{_gte:50},canonical_id:{_is_null:true}}, order_by:{users_count:desc}, limit:$n){%s}}" % champs, n=n).get("books") or []
    print("Lot", n, nom, "->", len(b), f"{time.time() - a:.1f} s, {len(json.dumps(b)) // 1024} Ko")
    if b and "editions" in b[0]:
        print("  titres francais :", sum(bool(x["editions"]) for x in b), [(x["title"], x["editions"][0]["title"]) for x in b[:12] if x["editions"]])
if b:
    print("Image :", b[0]["cached_image"], "| alternatifs :", str(b[3]["alternative_titles"])[:300])
    print("Contrib :", str(b[0]["cached_contributors"])[:300])
    print("Serie :", [x["featured_book_series"] for x in b[:6]])
    from collections import Counter
    print("Avec serie :", sum(bool(x["featured_book_series"]) for x in b), "| note moyenne :", round(sum(float(x["rating"] or 0) for x in b) / len(b), 2))
    print("Genres :", Counter(t["tag"] for x in b for t in (x["cached_tags"] or {}).get("Genre", [])[:6]).most_common(60))
    print("Ambiances :", Counter(t["tag"] for x in b for t in (x["cached_tags"] or {}).get("Mood", [])[:4]).most_common(30))
for u in (0, 2, 5, 20):
    d = q("query($w: books_bool_exp!){books_aggregate(where:$w){aggregate{count}}}", w={"users_count": {"_gte": u}, "book_category_id": {"_eq": 4}, "canonical_id": {"_is_null": True}, "editions": {"language": {"code2": {"_eq": "fr"}}}})
    print("Romans graphiques avec edition francaise, >=", u, ":", ((d.get("books_aggregate") or {}).get("aggregate") or {}).get("count"))
for nom in ("Largo Winch", "Thorgal", "XIII", "Blake et Mortimer", "Les Tuniques bleues", "Lanfeust de Troy"):
    d = q("query($n:String!){series(where:{name:{_eq:$n}}, order_by:{books_count:desc}, limit:2){id name books_count primary_books_count is_completed book_series(limit:40, order_by:{position:asc}){position book{title users_count ratings_count book_category_id release_year canonical_id}}}}", n=nom)
    for s1 in d.get("series") or []:
        l = [x for x in s1["book_series"] if x["book"] and not x["book"]["canonical_id"]]
        print("Serie", nom, s1["books_count"], s1["primary_books_count"], s1["is_completed"], "| categories", dict(__import__("collections").Counter(x["book"]["book_category_id"] for x in l)), "| lecteurs", [x["book"]["users_count"] for x in l][:20], "| positions", [x["position"] for x in l][:20])
for duree in ("month",):
    for o in (100, 400, 900):
        d = q("query{books_trending(duration:%s, limit:100, offset:%d){ids error}}" % (duree, o))
        print("Tendances", duree, o, len((d.get("books_trending") or {}).get("ids") or []))
A = {"User-Agent": "Dig (appli perso, github.com/Stroopies/jeux)", "Accept": "application/sparql-results+json"}
for nom, corps in (("series BD France/Belgique/Suisse", "?s wdt:P31/wdt:P279* wd:Q14406742. ?s wdt:P495|wdt:P17 ?c. VALUES ?c {wd:Q142 wd:Q31 wd:Q39}"), ("genre franco-belge", "?s wdt:P136|wdt:P31 wd:Q1760610. ?s wdt:P407|wdt:P364 wd:Q150"), ("bande dessinee en francais", "?s wdt:P31/wdt:P279* wd:Q1004. ?s wdt:P407|wdt:P364 wd:Q150"), ("series en francais", "?s wdt:P31/wdt:P279* wd:Q14406742. ?s wdt:P407|wdt:P364 wd:Q150")):
    r = requests.get("https://query.wikidata.org/sparql", params={"query": "SELECT (COUNT(DISTINCT ?s) AS ?n) (COUNT(DISTINCT ?a) AS ?w) WHERE {%s OPTIONAL {?a schema:about ?s; schema:isPartOf <https://fr.wikipedia.org/>}}" % corps}, headers=A, timeout=70)
    print("Wikidata", nom, ":", {k: v["value"] for k, v in r.json()["results"]["bindings"][0].items()} if r.ok else r.status_code)
    time.sleep(2)
r = requests.get("https://fr.wikipedia.org/w/api.php", params={"action": "query", "format": "json", "prop": "categoryinfo", "titles": "Catégorie:Série de bande dessinée française|Catégorie:Série de bande dessinée belge|Catégorie:Série de bande dessinée|Catégorie:Album de bande dessinée sorti en 2026|Catégorie:Série Glénat|Catégorie:Série Dargaud|Catégorie:Série Dupuis"}, headers=A, timeout=60)
print("Categories fr :", {p["title"]: (p.get("categoryinfo") or {}).get("size") for p in r.json()["query"]["pages"].values()})
