"""Robot quotidien de Pioche.

Étapes (chacune isolée : si une source tombe, les autres continuent et le bilan le dit) :
  1. nouveautes : sorties Steam des 60 derniers jours (recherche du store triée par date).
     La note est d'abord estimée à partir de la ligne de recherche (% et nombre d'avis) ;
     l'appel exact IUserReviewsService n'est fait que pour un jeu qui entre, un jeu de moins de 14 jours,
     ou une fois par semaine ensuite.
  2. sheet : relie les jeux du Google Sheet et les jeux notés à leur appid Steam, rafraîchit leur note tous les 30 jours.
  3. catalogue : parcourt tout le catalogue Steam via SteamSpy (une page de 1 000 jeux par minute, quelques pages par jour)
     pour garder les bons jeux plus anciens que Gaylor a pu rater (≥ 100 avis, ≥ 90 % positifs ou SteamDB ≥ 85).

Sources (pas de SteamDB : son site interdit le scraping) : recherche du store Steam, IUserReviewsService/GetAppReviews,
store appdetails (date, image, catégories coop, metacritic), SteamSpy (tags, temps de jeu médian, catalogue).

Chaque passage écrit data/robot_status.json (+ résumé sur la page du run GitHub) et échoue s'il n'a rien pu récupérer.

Usage :
  python scripts/fetch_steam.py                    # passage complet
  python scripts/fetch_steam.py --dry-run          # n'écrit rien dans data/
  python scripts/fetch_steam.py --limit 5          # 5 jeux maximum par étape
  python scripts/fetch_steam.py --appid 1145360    # teste un seul jeu et affiche le résultat
  python scripts/fetch_steam.py --only catalogue   # une seule étape (nouveautes, sheet, catalogue)
"""
import argparse
import datetime as dt
import html
import json
import math
import os
import re
import sys
import time
import unicodedata
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CONFIG = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))

S = requests.Session()
S.headers["User-Agent"] = "pioche/1.2 (usage personnel, github.com/Stroopies/jeux)"
S.cookies.update({"birthtime": "0", "lastagecheckage": "1-0-1900", "wants_mature_content": "1"})

TODAY = dt.date.today()
T0 = time.time()
ARGS = argparse.Namespace(dry_run=False, limit=None)
STATUS = {
    "started": None, "finished": None, "ok": False, "dry_run": False,
    "search_pages": 0, "recent_releases": 0, "candidates": 0,
    "new_games_added": 0, "new_games_updated": 0, "estimated_only": 0,
    "reviews_ok": 0, "reviews_failed": 0,
    "sheet_linked": 0, "sheet_not_found": 0, "sheet_doubtful": 0,
    "sheet_refreshed": 0, "played_linked": 0, "played_with_rating": 0,
    "catalogue_pages": 0, "catalogue_next_page": None, "catalogue_games": 0, "catalogue_added": 0,
    "calibration": None, "sources": {}, "http_errors": {}, "problems": [], "warnings": [],
}
_last_call = {}


# ---------- utilitaires ----------

def source(nom, ok):
    s = STATUS["sources"].setdefault(nom, {"ok": 0, "echecs": 0})
    s["ok" if ok else "echecs"] += 1


def get(url, params=None, host_delay=1.5, as_json=True, tries=4):
    """GET poli. Renvoie None en cas d'échec (et le compte dans le bilan)."""
    host = url.split("/")[2]
    r = None
    for attempt in range(tries):
        wait = host_delay - (time.time() - _last_call.get(host, 0))
        if wait > 0:
            time.sleep(wait)
        _last_call[host] = time.time()
        try:
            r = S.get(url, params=params, timeout=30)
        except requests.RequestException as e:
            print(f"  ! réseau {host}: {e}")
            time.sleep(5 * (attempt + 1))
            continue
        if r.status_code in (403, 429) or r.status_code >= 500:
            print(f"  ! HTTP {r.status_code} sur {host}, pause")
            time.sleep(20 * (attempt + 1))
            continue
        if r.status_code != 200:
            break
        if not as_json:
            return r.text
        try:
            return r.json()
        except ValueError:   # réponse tronquée ou page d'erreur : on réessaie après une pause
            print(f"  ! réponse illisible de {host}, pause")
            time.sleep(30 * (attempt + 1))
            continue
    key = f"{host} {r.status_code if r is not None else 'réseau'}"
    STATUS["http_errors"][key] = STATUS["http_errors"].get(key, 0) + 1
    return None


def load(name, default):
    p = DATA / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def save(name, obj):
    if ARGS.dry_run:
        print(f"  (dry-run) {name} non écrit")
        return
    (DATA / name).write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")


def limited(seq):
    seq = list(seq)
    return seq[:ARGS.limit] if ARGS.limit else seq


def elapsed_min():
    return (time.time() - T0) / 60


def steamdb_rating(pos, neg):
    total = pos + neg
    if not total:
        return None
    avg = pos / total
    return round(100 * (avg - (avg - 0.5) * 2 ** (-math.log10(total + 1))), 2)


def estimate(pct, n):
    """Note SteamDB approchée depuis la ligne de recherche (pourcentage arrondi et nombre d'avis)."""
    if not n or pct is None:
        return None
    pos = round(pct * n / 100)
    return steamdb_rating(pos, n - pos)


def parse_date(s):
    s = (s or "").strip()
    for fmt in ("%b %d, %Y", "%d %b, %Y", "%B %d, %Y", "%d %B, %Y", "%b %Y", "%B %Y", "%Y"):
        try:
            return dt.datetime.strptime(s, fmt).date()
        except ValueError:
            pass
    return None


def days_since(iso):
    try:
        return (TODAY - dt.date.fromisoformat(iso)).days
    except (TypeError, ValueError):
        return 10 ** 6


# ---------- appariement titre -> appid ----------

EDITIONS = (r"game of the year|goty|legacy|complete|definitive|deluxe|ultimate|enhanced|anniversary|"
            r"director'?s cut|remastered|full bloom|edition|steam")
REJECT = re.compile(r"\b(demo|soundtrack|ost|dlc|artbook|season pass|playtest|prologue|bundle|pack)\b", re.I)


def norm_title(t):
    """Titre réduit à l'essentiel : sans accents, sans (Steam), ™, éditions ni sous-titre après « | »."""
    t = re.sub(r"[™®©]", "", t or "")
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode().lower()
    t = t.split("|")[0]
    t = re.sub(r"\b(" + EDITIONS + r")\b", " ", t)
    return re.sub(r"[^a-z0-9]+", "", t)


def match(title, items):
    """Renvoie (item, confiance) : 'sur' si le titre correspond exactement, 'doute' pour un préfixe plausible."""
    want = norm_title(title)
    items = [i for i in items if not REJECT.search(i.get("name", ""))]
    for i in items:
        if norm_title(i["name"]) == want:
            return i, "sur"
    for i in items:
        n = norm_title(i["name"])
        extra = n[len(want):] if n.startswith(want) else want[len(n):] if want.startswith(n) else None
        if extra and not re.search(r"\d|^i+$|^iv|^v", extra):   # un chiffre en plus = une suite : refusé
            return i, "doute"
    return None, None


# ---------- Steam / SteamSpy ----------

def reviews(appid):
    """Totaux d'avis (toutes langues, tous types d'achat, comme SteamDB). None si échec."""
    payload = {"appid": int(appid), "filter": 0, "review_type": 0, "purchase_type": 1,
               "languages": ["all"], "num_per_page": 1, "cursor": "*", "day_range": 0}
    d = get("https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/",
            {"input_json": json.dumps(payload)})
    q = ((d or {}).get("response", d) or {}).get("query_summary") or {}
    if "total_positive" not in q:
        STATUS["reviews_failed"] += 1
        source("reviews", False)
        return None
    STATUS["reviews_ok"] += 1
    source("reviews", True)
    return int(q.get("total_positive", 0)), int(q.get("total_negative", 0))


def details(appid):
    d = get("https://store.steampowered.com/api/appdetails", {"appids": appid, "cc": "fr", "l": "english"})
    ok = bool(d and d.get(str(appid), {}).get("success"))
    source("appdetails", ok)
    return d[str(appid)]["data"] if ok else None


def coop_flags(info):
    """Drapeaux coop à partir des catégories Steam (gratuit : déjà dans appdetails)."""
    cats = {c.get("description", "").lower() for c in (info or {}).get("categories", [])}
    flags = {
        "coopOnline": any("online co-op" in c for c in cats),
        "coopLocal": any("split screen co-op" in c or "shared/split" in c for c in cats),
        "coopLAN": any("lan co-op" in c for c in cats),
        "remotePlay": any("remote play together" in c for c in cats),
    }
    flags["coop"] = any(flags.values()) or any(c == "co-op" for c in cats)
    return flags


def steamspy_app(appid):
    d = get("https://steamspy.com/api.php", {"request": "appdetails", "appid": appid}, host_delay=1.2)
    source("steamspy", bool(d))
    return d or {}


def tags_from_spy(spy):
    t = spy.get("tags")
    if isinstance(t, dict) and t:
        return [k.lower() for k, _ in sorted(t.items(), key=lambda kv: -kv[1])][:20]
    return []


def tags_store(appid):
    page = get(f"https://store.steampowered.com/app/{appid}/", {"l": "english"}, as_json=False)
    if not page:
        return []
    m = re.search(r"InitAppTagModal\(\s*\d+,\s*(\[.*?\])\s*,", page, re.S)
    if m:
        try:
            arr = sorted(json.loads(m.group(1)), key=lambda x: -x.get("count", 0))
            return [x["name"].lower() for x in arr][:20]
        except (ValueError, KeyError):
            pass
    return [html.unescape(t).strip().lower() for t in re.findall(r'class="app_tag"[^>]*>\s*([^<]+?)\s*<', page)][:20]


def enrich(e, appid):
    """Complète une fiche une seule fois : date, image, genres, coop, metacritic, tags, durée médiane."""
    info = details(appid) or {}
    if info:
        rd = parse_date((info.get("release_date") or {}).get("date"))
        e["releaseDate"] = rd.isoformat() if rd else e.get("releaseDate")
        if rd:
            e["year"], e["month"] = rd.year, rd.month
        e["genres"] = [g["description"].lower() for g in info.get("genres", [])]
        e["image"] = info.get("header_image") or e.get("image")
        e.update(coop_flags(info))
        if info.get("metacritic"):
            e["metacriticSteam"] = info["metacritic"].get("score")
        e["type"] = info.get("type")
    spy = steamspy_app(appid)
    if not e.get("tags"):
        e["tags"] = tags_from_spy(spy) or tags_store(appid)
    med = spy.get("median_forever")
    if med:
        e["dureeMed"] = round(med / 60, 1)
    e["enriched"] = TODAY.isoformat()
    return info


def parse_search_rows(results_html):
    out = []
    for appid, body in re.findall(r'<a [^>]*?data-ds-appid="(\d+)"(.*?)</a>', results_html, re.S):
        name = re.search(r'<span class="title">(.*?)</span>', body, re.S)
        date = re.search(r'search_released[^>]*>\s*(.*?)\s*<', body, re.S)
        rev = re.search(r'(\d+)% of the ([\d,]+) user reviews', html.unescape(body))
        out.append({
            "appid": int(appid),
            "title": html.unescape(name.group(1)).strip() if name else str(appid),
            "date": parse_date(date.group(1)) if date else None,
            "pct": int(rev.group(1)) if rev else None,
            "n": int(rev.group(2).replace(",", "")) if rev else 0,
        })
    return out


def recent_releases(days, max_pages):
    found, start = [], 0
    limit = TODAY - dt.timedelta(days=days)
    for _ in range(max_pages):
        d = get("https://store.steampowered.com/search/results/",
                {"sort_by": "Released_DESC", "category1": 998, "infinite": 1, "start": start,
                 "count": 100, "cc": "us", "l": "english", "ndl": 1})
        rows = parse_search_rows((d or {}).get("results_html") or "")
        source("search", bool(rows))
        if not rows:
            break
        STATUS["search_pages"] += 1
        found += rows
        start += len(rows)
        dates = [r["date"] for r in rows if r["date"]]
        if dates and min(dates) < limit:
            break
    return [f for f in found if f["date"] and limit <= f["date"] <= TODAY]


def set_rating(e, pos, neg, exact=True):
    e.update({"positive": pos, "negative": neg, "steamdbN": pos + neg, "steamdb": steamdb_rating(pos, neg)})
    if exact:
        e["checked"] = TODAY.isoformat()
        e.pop("estime", None)
    else:
        e["estime"] = True


# ---------- étape 1 : nouveautés ----------

def update_new_releases():
    cfg = CONFIG["nouveautes"]
    store = {g["appid"]: g for g in load("steam_games.json", {"games": []})["games"]}
    print(f"Sorties des {cfg['jours']} derniers jours…")
    recent = recent_releases(cfg["jours"], cfg["pages_max"])
    STATUS["recent_releases"] = len(recent)
    print(f"  {len(recent)} jeux sortis ({STATUS['search_pages']} pages)")
    if not STATUS["search_pages"]:
        STATUS["problems"].append("La recherche Steam n'a renvoyé aucune page.")

    seuil, marge = cfg["note_steamdb_min"], cfg["marge_estimation"]
    rows = {r["appid"]: r for r in recent}
    todo = []
    for r in recent:
        est = estimate(r["pct"], r["n"])
        if r["appid"] in store or (r["n"] >= cfg["avis_min"] and est and est >= seuil - marge):
            todo.append((r["appid"], r["title"], est, r))
    # Jeux déjà gardés, sortis de la fenêtre de recherche mais encore suivis
    for appid, g in store.items():
        if appid not in rows and days_since(g.get("releaseDate")) <= cfg["suivi_jours"]:
            todo.append((appid, g["title"], None, None))
    STATUS["candidates"] = len(todo)
    print(f"  {len(todo)} candidats")

    for appid, title, est, row in limited(todo):
        old = store.get(appid)
        age = days_since((old or {}).get("releaseDate") or (row["date"].isoformat() if row and row["date"] else None))
        exact = (old is None or age <= cfg["suivi_quotidien_jours"] or row is None or row["pct"] is None
                 or days_since(old.get("checked")) >= cfg["suivi_hebdo_jours"])
        if exact:
            rv = reviews(appid)
            if not rv:
                continue
            pos, neg = rv
        else:
            pos = round(row["pct"] * row["n"] / 100)
            neg = row["n"] - pos
        rating = steamdb_rating(pos, neg)
        if old is None:
            if not rating or rating < seuil or pos + neg < cfg["avis_min"]:
                continue
            e = {"appid": appid, "title": title, "platform": "PC", "source": "steam", "firstSeen": TODAY.isoformat()}
            set_rating(e, pos, neg, exact)
            enrich(e, appid)
            store[appid] = e
            STATUS["new_games_added"] += 1
            print(f"  + {title}: {rating} ({pos + neg} avis)")
        else:
            set_rating(old, pos, neg, exact)
            old.setdefault("firstSeen", old.get("releaseDate") or TODAY.isoformat())
            if not old.get("enriched"):
                enrich(old, appid)
            STATUS["new_games_updated" if exact else "estimated_only"] += 1

    games = sorted(store.values(), key=lambda g: g.get("releaseDate") or "", reverse=True)
    save("steam_games.json", {"updated": now_iso(), "games": games})


# ---------- étape 2 : jeux du sheet et jeux notés ----------

def link_titles(titles, links, overrides, budget):
    """Relie des titres à leur appid Steam (recherche du store), sans accepter suites ni démos."""
    retry_before = (TODAY - dt.timedelta(days=30)).isoformat()
    todo = []
    for t in titles:
        if t in overrides:
            l, o = links.get(t) or {}, overrides[t]
            o = o if isinstance(o, dict) else {"appid": o}   # nombre, null, ou {appid, nom} pour corriger aussi le nom affiché
            if l.get("confidence") != "manuel" or l.get("appid") != o["appid"] or l.get("nom") != o.get("nom"):
                links[t] = {"appid": o["appid"], "name": None, "confidence": "manuel"}
                if o.get("nom"):
                    links[t]["nom"] = o["nom"]
            continue
        l = links.get(t)
        if l and l.get("confidence") in ("sur", "doute"):
            continue
        if l and l.get("confidence") == "introuvable" and (l.get("searched") or "") >= retry_before:
            continue
        todo.append(t)

    for t in limited(todo)[:budget]:
        items = None
        for term in dict.fromkeys([re.sub(r"\s*\(steam\)\s*", "", t, flags=re.I),
                                   re.sub(r"[:\-–].*$", "", t).strip()]):
            d = get("https://store.steampowered.com/api/storesearch/", {"term": term, "cc": "fr", "l": "english"})
            if d is None:
                items = None
                break
            items = (items or []) + (d.get("items") or [])
            if match(t, items)[1] == "sur":
                break
        if items is None:
            continue  # erreur réseau : on réessaiera au prochain passage
        hit, conf = match(t, items)
        old = links.get(t) or {}
        if hit:
            links[t] = {"appid": hit["id"], "name": hit["name"], "confidence": conf}
            if old.get("appid") == hit["id"]:
                for k in ("positive", "negative", "steamdb", "steamdbN", "checked", "year", "month"):
                    if k in old:
                        links[t][k] = old[k]
        else:
            links[t] = {"appid": None, "name": None, "confidence": "introuvable", "searched": TODAY.isoformat()}
        print(f"  lien {t} -> {links[t]['name']} ({links[t]['confidence']})")


def same_game(title, name):
    """Un mot significatif en commun : garde-fou contre un appid saisi de travers."""
    mots = lambda t: {m for m in re.split(r"[^a-z0-9]+", unicodedata.normalize("NFKD", re.sub(r"[™®©]", " ", t or "")).encode("ascii", "ignore").decode().lower())
                      if len(m) > 2 and m not in ("the", "and")}
    return bool(mots(title) & mots(name)) or norm_title(title) == norm_title(name)


def refresh_links(links, reference, with_dates=False):
    """Rafraîchit la note SteamDB des liens sûrs (tous les N jours).
    reference = anciens relevés SteamDB du sheet, seulement pour mesurer l'écart (rien n'est protégé)."""
    cfg = CONFIG["jeux_du_sheet"]
    stale = (TODAY - dt.timedelta(days=cfg["rafraichir_tous_les_jours"])).isoformat()
    todo = [(t, l) for t, l in links.items()
            if l.get("appid") and l.get("confidence") in ("sur", "manuel") and ((l.get("checked") or "") < stale or (l["confidence"] == "manuel" and not l.get("name")))]
    diffs = []
    for t, l in limited(todo)[:cfg["rafraichissements_par_jour"]]:
        rv = reviews(l["appid"])
        if not rv:
            continue
        set_rating(l, *rv)
        STATUS["sheet_refreshed"] += 1
        if with_dates and l["confidence"] == "sur" and not sum(rv):   # noté par Gaylor mais aucun avis : homonyme pas encore sorti
            l["confidence"] = "doute"
            STATUS["warnings"].append(f"« {t} » relié à un jeu sans aucun avis ({l['appid']}) : lien à corriger.")
        verifier = l["confidence"] == "manuel" and not l.get("name")
        if verifier or (with_dates and not l.get("year")):
            info = details(l["appid"]) or {}
            if verifier and info.get("name"):
                l["name"] = info["name"]
                if not same_game(l.get("nom") or t, l["name"]):
                    STATUS["warnings"].append(f"« {t} » relié à la main à « {l['name']} » ({l['appid']}) : à vérifier.")
            rd = parse_date((info.get("release_date") or {}).get("date")) if with_dates else None
            if rd:
                l["year"], l["month"] = rd.year, rd.month
        ref = reference.get(t)
        if ref and l["steamdb"] is not None:
            diffs.append(l["steamdb"] - ref)
    return diffs


def update_images(links):
    """Adresse exacte de l'image : celle des jeux récents contient un code, impossible à deviner depuis l'appid."""
    cfg = CONFIG["jeux_du_sheet"]
    stale = (TODAY - dt.timedelta(days=cfg["rafraichir_tous_les_jours"])).isoformat()
    todo = [l for l in links.values() if l.get("appid") and l.get("confidence") in ("sur", "manuel") and (l.get("imageVue") or "") < stale]
    for l in limited(todo)[:cfg["images_par_jour"]]:
        info = details(l["appid"]) or {}
        l["image"] = info.get("header_image") or l.get("image")
        l["imageVue"] = TODAY.isoformat()
        STATUS["images"] = STATUS.get("images", 0) + bool(info.get("header_image"))


def update_sheet_games():
    cfg = CONFIG["jeux_du_sheet"]
    sheet = load("sheet_games.json", {"games": []})["games"]
    played = load("played.json", {"played": []})["played"]
    overrides = {k: v for k, v in load("appid_overrides.json", {}).items() if not k.startswith("_")}

    links = load("sheet_steam.json", {})
    print("Jeux du sheet…")
    link_titles([g["title"] for g in sheet if g.get("platform") == "PC"], links, overrides, cfg["recherches_par_jour"])
    diffs = refresh_links(links, {g["title"]: g.get("steamdb") for g in sheet})
    if diffs:
        STATUS["calibration"] = {"jeux": len(diffs),
                                 "ecart_moyen": round(sum(diffs) / len(diffs), 2),
                                 "ecart_absolu_moyen": round(sum(abs(x) for x in diffs) / len(diffs), 2)}
    for l in links.values():
        c = l.get("confidence")
        STATUS["sheet_linked"] += c in ("sur", "manuel")
        STATUS["sheet_not_found"] += c == "introuvable"
        STATUS["sheet_doubtful"] += c == "doute"
    save("sheet_steam.json", links)
    update_images(links)
    save("sheet_steam.json", links)

    plinks = load("played_steam.json", {})
    print("Jeux notés…")
    link_titles([p["title"] for p in played], plinks, overrides, cfg["recherches_par_jour"])
    refresh_links(plinks, {}, with_dates=True)
    STATUS["played_linked"] = sum(l.get("confidence") in ("sur", "manuel") for l in plinks.values())
    STATUS["played_with_rating"] = sum(bool(l.get("steamdb")) for l in plinks.values())
    save("played_steam.json", plinks)


# ---------- étape 3 : catalogue complet (bons jeux plus anciens) ----------

def catalogue_keep(pos, neg, cfg):
    tot = pos + neg
    if tot < cfg["avis_min"]:
        return False
    return pos / tot >= cfg["ratio_min"] or (steamdb_rating(pos, neg) or 0) >= cfg["note_steamdb_min"]


def update_catalogue():
    cfg = CONFIG["catalogue"]
    state = load("catalogue_state.json", {"page": 0, "tours": 0})
    cat = {g["appid"]: g for g in load("catalogue_games.json", {"games": []})["games"]}
    ailleurs = {g["appid"] for g in load("steam_games.json", {"games": []})["games"]}
    ailleurs |= {l["appid"] for f in ("sheet_steam.json", "played_steam.json")
                 for l in load(f, {}).values() if l.get("appid")}
    print(f"Catalogue SteamSpy à partir de la page {state['page']}…")
    todo, sans_avis = [], 0
    for _ in range(cfg["pages_par_jour"]):
        if elapsed_min() > cfg["minutes_max"]:
            break
        d = get("https://steamspy.com/api.php", {"request": "all", "page": state["page"]}, host_delay=61)
        source("steamspy_all", d is not None)
        if d is None:
            # Non bloquant : on reprend à la même page au prochain passage ; après 2 échecs de suite, on la saute
            state["echecs"] = state.get("echecs", 0) + 1
            if state["echecs"] >= 2:
                STATUS["warnings"].append(f"SteamSpy n'a pas répondu (page {state['page']}) 2 fois de suite : page sautée.")
                state["page"] += 1
                state["echecs"] = 0
            else:
                STATUS["warnings"].append(f"SteamSpy n'a pas répondu (page {state['page']}), reprise au prochain passage.")
            break
        state["echecs"] = 0
        if not d:  # page vide : tour du catalogue terminé, on recommence
            state["page"], state["tours"] = 0, state.get("tours", 0) + 1
            break
        STATUS["catalogue_pages"] += 1
        for k, e in d.items():
            pos, neg = e.get("positive"), e.get("negative")
            if pos is None or neg is None:
                sans_avis += 1
                continue
            appid = int(e.get("appid") or k)
            if appid in cat:
                set_rating(cat[appid], int(pos), int(neg), exact=False)
                continue
            if appid not in ailleurs and catalogue_keep(int(pos), int(neg), cfg):
                todo.append((appid, e))
        state["page"] += 1
    if sans_avis and not todo and STATUS["catalogue_pages"]:
        STATUS["problems"].append("SteamSpy ne fournit plus les avis positifs/négatifs dans le catalogue.")

    todo.sort(key=lambda x: -(int(x[1].get("positive", 0)) + int(x[1].get("negative", 0))))
    for appid, e in limited(todo)[:cfg["nouveaux_par_jour"]]:
        if elapsed_min() > cfg["minutes_max"]:
            break
        g = {"appid": appid, "title": e.get("name") or str(appid), "platform": "PC", "source": "catalogue",
             "firstSeen": TODAY.isoformat()}
        set_rating(g, int(e["positive"]), int(e["negative"]), exact=False)
        info = enrich(g, appid)
        if info and info.get("type") not in (None, "game"):
            continue  # DLC, logiciel, bande-son…
        cat[appid] = g
        STATUS["catalogue_added"] += 1
        print(f"  + {g['title']} ({g.get('year')}): {g['steamdb']} ({g['steamdbN']} avis)")
    STATUS["catalogue_games"] = len(cat)
    STATUS["catalogue_next_page"] = state["page"]
    games = sorted(cat.values(), key=lambda g: -(g.get("steamdbN") or 0))
    save("catalogue_games.json", {"updated": now_iso(), "games": games})
    save("catalogue_state.json", state)


# ---------- bilan ----------

def now_iso():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")


def finish():
    STATUS["finished"] = now_iso()
    STATUS["duration_min"] = round(elapsed_min(), 1)
    tried = STATUS["reviews_ok"] + STATUS["reviews_failed"]
    if tried and STATUS["reviews_failed"] / tried > 0.3:
        STATUS["problems"].append(f"{STATUS['reviews_failed']} appels d'avis sur {tried} ont échoué.")
    if tried and not STATUS["reviews_ok"]:
        STATUS["problems"].append("Aucun avis Steam récupéré : l'API a peut-être changé.")
    cal = STATUS.get("calibration")
    if cal and cal["ecart_absolu_moyen"] > CONFIG.get("calibration_alerte", 1.5):
        STATUS["problems"].append(f"Écart moyen de {cal['ecart_absolu_moyen']} pt avec les anciens relevés SteamDB.")
    STATUS["ok"] = not STATUS["problems"]
    save("robot_status.json", STATUS)
    lines = [f"## Robot Steam — {'OK' if STATUS['ok'] else 'PROBLÈME'}", ""]
    lines += [f"- {k} : {v}" for k, v in STATUS.items() if k != "problems"]
    lines += [f"- **{p}**" for p in STATUS["problems"]] + [f"- (avertissement) {w}" for w in STATUS["warnings"]]
    text = "\n".join(lines)
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(text + "\n")
    return 0 if STATUS["ok"] else 1


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dry-run", action="store_true", help="n'écrit rien dans data/")
    p.add_argument("--limit", type=int, help="nombre maximum de jeux par étape")
    p.add_argument("--appid", type=int, help="teste un seul jeu et affiche le résultat")
    p.add_argument("--only", choices=["nouveautes", "sheet", "catalogue"], help="une seule étape")
    a = p.parse_args(argv)
    ARGS.dry_run, ARGS.limit = a.dry_run, a.limit
    STATUS["dry_run"] = a.dry_run
    STATUS["started"] = now_iso()
    if a.appid:
        rv = reviews(a.appid)
        e = {"appid": a.appid}
        if rv:
            set_rating(e, *rv)
        enrich(e, a.appid)
        print(json.dumps(e, ensure_ascii=False, indent=1))
        return 0 if rv else 1
    steps = {"nouveautes": update_new_releases, "sheet": update_sheet_games, "catalogue": update_catalogue}
    for name, fn in steps.items():
        if a.only in (None, name):
            try:
                fn()
            except Exception as ex:  # une étape qui plante n'empêche pas les autres
                STATUS["problems"].append(f"Étape {name} : {type(ex).__name__}: {ex}")
                print(f"  !! étape {name} : {ex}")
    return finish()


if __name__ == "__main__":
    sys.exit(main())
