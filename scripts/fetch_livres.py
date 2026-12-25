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


F = "id title release_date rating ratings_count users_count users_read_count book_category_id literary_type_id compilation"
for u in (5, 20, 50, 100, 300):
    for c, nom in ((1, "livre"), (4, "roman graphique")):
        d = q("query($w: books_bool_exp!){books_aggregate(where:$w){aggregate{count}}}", w={"users_count": {"_gte": u}, "book_category_id": {"_eq": c}, "canonical_id": {"_is_null": True}})
        print(nom, ">=", u, "lecteurs :", ((d.get("books_aggregate") or {}).get("aggregate") or {}).get("count"))
for t in ("Blacksad", "Largo Winch", "Astérix le Gaulois", "Les Vieux Fourneaux", "Lanfeust de Troy", "Persepolis", "L'Arabe du futur", "XIII", "Le Chat du Rabbin", "Watchmen", "Saga", "Invincible", "Batman: Year One", "La Horde du Contrevent", "L'Étranger", "Tintin au Tibet", "Thorgal", "Gaston Lagaffe", "Les Cités obscures"):
    d = q("query($q:String!){search(query:$q, query_type:\"Book\", per_page:4, page:1){results}}", q=t)
    res = (d.get("search") or {}).get("results") or {}
    h = [x["document"] for x in res.get("hits") or []]
    print(t, "->", res.get("found"), " / ".join(f"{x.get('title')} [{x.get('users_count')} l., {x.get('ratings_count')} n., {x.get('rating') and round(x['rating'], 2)}, {(x.get('series_names') or [''])[0]}]" for x in h))
if h:
    print("Champs de la recherche :", sorted(h[0]))
for duree in ("week", "month"):
    d = q("query{books_trending(duration:%s, limit:100){ids error}}" % duree) or q("query{books_trending(duration:\"%s\", limit:100){ids error}}" % duree)
    print("Tendances", duree, len((d.get("books_trending") or {}).get("ids") or []))
ids = (d.get("books_trending") or {}).get("ids") or []
d = q("query($i:[Int!]!){books(where:{id:{_in:$i}}){%s cached_tags cached_image cached_contributors cached_featured_series alternative_titles description}}" % F, i=ids[:60])
b = d.get("books") or []
print("Tendances du mois :", " / ".join(f"{x['title']} ({x['release_date']}, cat {x['book_category_id']})" for x in b[:25]))
if b:
    print("Exemple :", json.dumps({k: v for k, v in b[0].items() if k != "description"}, ensure_ascii=False)[:3500])
for n in ("series", "book_series", "books"):
    d = q("query($n:String!){__type(name:$n){fields{name}}}", n=n)
    print("Champs", n, [x["name"] for x in ((d.get("__type") or {}).get("fields") or [])])
d = q("query{series(order_by:{books_count:desc}, limit:3){name books_count primary_books_count is_completed}}")
print("Séries :", d)
for n in (500, 1000):
    a = time.time()
    d = q("query($n:Int!){books(where:{users_count:{_gte:20},canonical_id:{_is_null:true}}, order_by:{users_count:desc}, limit:$n){%s}}" % F, n=n)
    print("Lot de", n, "->", len(d.get("books") or []), f"{time.time() - a:.1f} s")
