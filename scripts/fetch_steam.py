"""Robot quotidien : récupère les nouvelles sorties Steam bien notées.

Sources (pas de SteamDB : son site interdit le scraping) :
  - recherche du store Steam triée par date de sortie  -> liste des sorties récentes
  - IUserReviewsService/GetAppReviews (API Steam)      -> avis positifs / négatifs -> note SteamDB recalculée
    (l'ancienne adresse store.steampowered.com/appreviews a été coupée le 22/10/2026)
  - appdetails (Steam)                                  -> date de sortie, genres, image
  - SteamSpy, ou à défaut la page store                 -> tags joueurs, dans l'ordre des votes

Il relie aussi les jeux PC du Google Sheet à leur identifiant Steam (data/sheet_steam.json)
et rafraîchit la note des plus récents, sans jamais écraser une note qui diverge trop.

Chaque passage écrit un bilan lisible : data/robot_status.json (+ résumé sur la page du run GitHub).
Le passage échoue (mail de GitHub) si rien n'a pu être récupéré.

Usage :
  python scripts/fetch_steam.py                    # passage complet
  python scripts/fetch_steam.py --dry-run          # n'écrit rien dans data/
  python scripts/fetch_steam.py --limit 5          # 5 jeux maximum par étape
  python scripts/fetch_steam.py --appid 1145360    # teste un seul jeu et affiche le résultat
  python scripts/fetch_steam.py --only sheet       # seulement les jeux du sheet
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
S.headers["User-Agent"] = "jeux-perso/1.1 (usage personnel, github.com/Stroopies/jeux)"
S.cookies.update({"birthtime": "0", "lastagecheckage": "1-0-1900", "wants_mature_content": "1"})

TODAY = dt.date.today()
ARGS = argparse.Namespace(dry_run=False, limit=None)
STATUS = {
    "started": None, "finished": None, "ok": False, "dry_run": False,
    "search_pages": 0, "recent_releases": 0, "candidates": 0,
    "new_games_added": 0, "new_games_updated": 0,
    "reviews_ok": 0, "reviews_failed": 0,
    "sheet_linked": 0, "sheet_not_found": 0, "sheet_doubtful": 0,
    "sheet_refreshed": 0, "played_linked": 0, "played_with_rating": 0,
    "calibration": None, "http_errors": {}, "problems": [],
}
_last_call = {}


# ---------- utilitaires ----------

def get(url, params=None, host_delay=1.5, as_json=True, tries=4):
    """GET poli. Renvoie None en cas d'échec (et le compte dans le bilan)."""
    host = url.split("/")[2]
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
        except ValueError:
            break
    key = f"{host} {r.status_code if 'r' in locals() else 'réseau'}"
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


def steamdb_rating(pos, neg):
    total = pos + neg
    if not total:
        return None
    avg = pos / total
    return round(100 * (avg - (avg - 0.5) * 2 ** (-math.log10(total + 1))), 2)


def parse_date(s):
    s = (s or "").strip()
    for fmt in ("%b %d, %Y", "%d %b, %Y", "%B %d, %Y", "%d %B, %Y", "%b %Y", "%B %Y", "%Y"):
        try:
            return dt.datetime.strptime(s, fmt).date()
        except ValueError:
            pass
    return None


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
        # Un chiffre en plus (« 2 », « ii ») = une suite : on refuse.
        if extra and not re.search(r"\d|^i+$|^iv|^v", extra):
            return i, "doute"
    return None, None


# ---------- Steam ----------

def reviews(appid):
    """Totaux d'avis (toutes langues, tous types d'achat, comme SteamDB). None si échec."""
    payload = {"appid": int(appid), "filter": 0, "review_type": 0, "purchase_type": 1,
               "languages": ["all"], "num_per_page": 1, "cursor": "*", "day_range": 0}
    d = get("https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/",
            {"input_json": json.dumps(payload)})
    q = ((d or {}).get("response", d) or {}).get("query_summary") or {}
    if "total_positive" not in q:
        STATUS["reviews_failed"] += 1
        return None
    STATUS["reviews_ok"] += 1
    return int(q.get("total_positive", 0)), int(q.get("total_negative", 0))


def details(appid):
    d = get("https://store.steampowered.com/api/appdetails", {"appids": appid, "cc": "fr", "l": "english"})
    if not d or not d.get(str(appid), {}).get("success"):
        return None
    return d[str(appid)]["data"]


def tags_steamspy(appid):
    d = get("https://steamspy.com/api.php", {"request": "appdetails", "appid": appid}, host_delay=1.2)
    t = (d or {}).get("tags")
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


def tags(appid):
    return tags_steamspy(appid) or tags_store(appid)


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
        if not rows:
            break
        STATUS["search_pages"] += 1
        found += rows
        start += len(rows)
        dates = [r["date"] for r in rows if r["date"]]
        if dates and min(dates) < limit:
            break
    return [f for f in found if f["date"] and limit <= f["date"] <= TODAY]


def build_entry(appid, title, pos, neg, old=None):
    e = dict(old or {})
    e.update({"appid": appid, "title": title, "platform": "PC", "source": "steam",
              "positive": pos, "negative": neg, "steamdbN": pos + neg,
              "steamdb": steamdb_rating(pos, neg), "checked": TODAY.isoformat()})
    if not e.get("releaseDate"):
        info = details(appid) or {}
        rd = parse_date((info.get("release_date") or {}).get("date"))
        e["releaseDate"] = rd.isoformat() if rd else None
        e["year"], e["month"] = (rd.year, rd.month) if rd else (None, None)
        e["genres"] = [g["description"].lower() for g in info.get("genres", [])]
        e["image"] = info.get("header_image")
    if not e.get("tags"):
        e["tags"] = tags(appid)
    return e


# ---------- étapes ----------

def update_new_releases():
    cfg = CONFIG["nouveautes"]
    store = {g["appid"]: g for g in load("steam_games.json", {"games": []})["games"]}
    print(f"Sorties des {cfg['jours']} derniers jours…")
    recent = recent_releases(cfg["jours"], cfg["pages_max"])
    STATUS["recent_releases"] = len(recent)
    print(f"  {len(recent)} jeux sortis ({STATUS['search_pages']} pages)")
    if not STATUS["search_pages"]:
        STATUS["problems"].append("La recherche Steam n'a renvoyé aucune page.")

    cand = {r["appid"]: r for r in recent
            if r["n"] >= cfg["avis_min"] and (r["pct"] or 0) >= cfg["pourcentage_min"]}
    limit = TODAY - dt.timedelta(days=cfg["suivi_jours"])
    for g in store.values():
        rd = g.get("releaseDate")
        if rd and dt.date.fromisoformat(rd) >= limit and g["appid"] not in cand:
            cand[g["appid"]] = {"appid": g["appid"], "title": g["title"]}
    STATUS["candidates"] = len(cand)
    print(f"  {len(cand)} candidats à vérifier")

    for appid, c in limited(cand.items()):
        rv = reviews(appid)
        if not rv:
            continue
        pos, neg = rv
        rating = steamdb_rating(pos, neg)
        known = appid in store
        if known or (rating and rating >= cfg["note_steamdb_min"] and pos + neg >= cfg["avis_min"]):
            store[appid] = build_entry(appid, c["title"], pos, neg, store.get(appid))
            STATUS["new_games_updated" if known else "new_games_added"] += 1
            print(f"  {'~' if known else '+'} {c['title']}: {rating} ({pos + neg} avis)")

    games = sorted(store.values(), key=lambda g: g.get("releaseDate") or "", reverse=True)
    save("steam_games.json", {"updated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "games": games})


def link_titles(titles, links, overrides, budget):
    """Relie des titres à leur appid Steam (recherche du store), sans accepter suites ni démos."""
    retry_before = (TODAY - dt.timedelta(days=30)).isoformat()
    todo = []
    for t in titles:
        if t in overrides:
            l = links.get(t) or {}
            if l.get("confidence") != "manuel" or l.get("appid") != overrides[t]:
                links[t] = {"appid": overrides[t], "name": None, "confidence": "manuel"}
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


def refresh_links(links, reference, with_dates=False):
    """Rafraîchit la note SteamDB de tous les liens sûrs (une fois par semaine).
    reference = notes SteamDB relevées à la main, seulement pour mesurer l'écart (rien n'est protégé)."""
    cfg = CONFIG["jeux_du_sheet"]
    stale = (TODAY - dt.timedelta(days=cfg["rafraichir_tous_les_jours"])).isoformat()
    todo = [(t, l) for t, l in links.items()
            if l.get("appid") and l.get("confidence") in ("sur", "manuel") and (l.get("checked") or "") < stale]
    diffs = []
    for t, l in limited(todo)[:cfg["rafraichissements_par_jour"]]:
        rv = reviews(l["appid"])
        if not rv:
            continue
        l["positive"], l["negative"] = rv
        l["steamdb"], l["steamdbN"] = steamdb_rating(*rv), sum(rv)
        l["checked"] = TODAY.isoformat()
        STATUS["sheet_refreshed"] += 1
        if with_dates and not l.get("year"):
            rd = parse_date(((details(l["appid"]) or {}).get("release_date") or {}).get("date"))
            if rd:
                l["year"], l["month"] = rd.year, rd.month
        ref = reference.get(t)
        if ref and l["steamdb"] is not None:
            diffs.append(l["steamdb"] - ref)
    return diffs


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

    # Données publiques des jeux que Gaylor a notés : base pour construire et valider le futur score
    plinks = load("played_steam.json", {})
    print("Jeux notés…")
    link_titles([p["title"] for p in played], plinks, overrides, cfg["recherches_par_jour"])
    refresh_links(plinks, {}, with_dates=True)
    STATUS["played_linked"] = sum(l.get("confidence") in ("sur", "manuel") for l in plinks.values())
    STATUS["played_with_rating"] = sum(bool(l.get("steamdb")) for l in plinks.values())
    save("played_steam.json", plinks)


# ---------- bilan ----------

def finish(t0):
    STATUS["finished"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    STATUS["duration_min"] = round((time.time() - t0) / 60, 1)
    tried = STATUS["reviews_ok"] + STATUS["reviews_failed"]
    if tried and STATUS["reviews_failed"] / tried > 0.3:
        STATUS["problems"].append(f"{STATUS['reviews_failed']} appels d'avis sur {tried} ont échoué.")
    if tried and not STATUS["reviews_ok"]:
        STATUS["problems"].append("Aucun avis Steam récupéré : l'API a peut-être changé.")
    STATUS["ok"] = not STATUS["problems"]
    save("robot_status.json", STATUS)
    lines = [f"## Robot Steam — {'OK' if STATUS['ok'] else 'PROBLÈME'}", ""]
    lines += [f"- {k} : {v}" for k, v in STATUS.items() if k not in ("problems",)]
    lines += [f"- **{p}**" for p in STATUS["problems"]]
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
    p.add_argument("--only", choices=["nouveautes", "sheet"], help="une seule étape")
    a = p.parse_args(argv)
    ARGS.dry_run, ARGS.limit = a.dry_run, a.limit
    STATUS["dry_run"] = a.dry_run
    STATUS["started"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    t0 = time.time()
    if a.appid:
        rv = reviews(a.appid)
        e = build_entry(a.appid, str(a.appid), *rv) if rv else None
        print(json.dumps(e, ensure_ascii=False, indent=1))
        return 0 if e else 1
    if a.only in (None, "nouveautes"):
        update_new_releases()
    if a.only in (None, "sheet"):
        update_sheet_games()
    return finish(t0)


if __name__ == "__main__":
    sys.exit(main())
