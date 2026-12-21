"""Robot quotidien : récupère les nouvelles sorties Steam bien notées.

Sources (pas de SteamDB : son site interdit le scraping) :
  - recherche du store Steam triée par date de sortie  -> liste des sorties récentes
  - appreviews (Steam)                                  -> avis positifs / négatifs -> note SteamDB recalculée
  - appdetails (Steam)                                  -> date de sortie, genres, image
  - SteamSpy, ou à défaut la page store                 -> tags joueurs, dans l'ordre des votes

Il met aussi à jour la note SteamDB des jeux venus du Google Sheet (data/sheet_games.json)
en retrouvant leur identifiant Steam une fois pour toutes.

Écrit data/steam_games.json et data/sheet_steam.json. Réglages dans config.json.
"""
import datetime as dt
import html
import json
import math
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
S.headers["User-Agent"] = "jeux-perso/1.0 (usage personnel, github.com/Stroopies)"
# Évite la vérification d'âge sur les pages store
S.cookies.update({"birthtime": "0", "lastagecheckage": "1-0-1900", "wants_mature_content": "1"})

TODAY = dt.date.today()
_last_call = {}


def get(url, params=None, host_delay=1.5, as_json=True, tries=4):
    """GET poli : délai minimal par hôte, et nouvel essai en cas de 429 / erreur réseau."""
    host = url.split("/")[2]
    for attempt in range(tries):
        wait = host_delay - (time.time() - _last_call.get(host, 0))
        if wait > 0:
            time.sleep(wait)
        _last_call[host] = time.time()
        try:
            r = S.get(url, params=params, timeout=30)
        except requests.RequestException as e:
            print(f"  ! réseau {url}: {e}")
            time.sleep(5 * (attempt + 1))
            continue
        if r.status_code == 429 or r.status_code >= 500:
            print(f"  ! HTTP {r.status_code} sur {host}, pause")
            time.sleep(30 * (attempt + 1))
            continue
        if r.status_code != 200:
            print(f"  ! HTTP {r.status_code} {url}")
            return None
        if not as_json:
            return r.text
        try:
            return r.json()
        except ValueError:
            return None
    return None


def load(name, default):
    p = DATA / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def save(name, obj):
    (DATA / name).write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")


def steamdb_rating(pos, neg):
    total = pos + neg
    if not total:
        return None
    avg = pos / total
    return round(100 * (avg - (avg - 0.5) * 2 ** (-math.log10(total + 1))), 2)


def norm_title(t):
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode().lower()
    t = re.sub(r"\(steam\)|™|®|©", "", t)
    return re.sub(r"[^a-z0-9]+", "", t)


def parse_date(s):
    s = (s or "").strip()
    for fmt in ("%b %d, %Y", "%d %b, %Y", "%B %d, %Y", "%d %B, %Y", "%b %Y", "%B %Y", "%Y"):
        try:
            return dt.datetime.strptime(s, fmt).date()
        except ValueError:
            pass
    return None


# ---------- Steam ----------

def reviews(appid):
    d = get(f"https://store.steampowered.com/appreviews/{appid}",
            {"json": 1, "language": "all", "purchase_type": "all", "filter": "summary", "num_per_page": 0})
    if not d or d.get("success") != 1:
        return None
    q = d.get("query_summary") or {}
    return q.get("total_positive", 0), q.get("total_negative", 0)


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
            arr = json.loads(m.group(1))
            arr.sort(key=lambda x: -x.get("count", 0))
            return [x["name"].lower() for x in arr][:20]
        except (ValueError, KeyError):
            pass
    return [html.unescape(t).strip().lower() for t in re.findall(r'class="app_tag"[^>]*>\s*([^<]+?)\s*<', page)][:20]


def tags(appid):
    return tags_steamspy(appid) or tags_store(appid)


def recent_releases(days, max_pages):
    """Parcourt la recherche Steam (jeux uniquement, plus récents d'abord)."""
    found, start = [], 0
    limit = TODAY - dt.timedelta(days=days)
    for _ in range(max_pages):
        d = get("https://store.steampowered.com/search/results/",
                {"sort_by": "Released_DESC", "category1": 998, "infinite": 1, "start": start,
                 "count": 100, "cc": "us", "l": "english", "ndl": 1})
        if not d or not d.get("results_html"):
            break
        rows = re.findall(r'<a [^>]*?data-ds-appid="(\d+)"(.*?)</a>', d["results_html"], re.S)
        if not rows:
            break
        oldest = None
        for appid, body in rows:
            name = re.search(r'<span class="title">(.*?)</span>', body, re.S)
            date = re.search(r'search_released[^>]*>\s*(.*?)\s*<', body, re.S)
            rev = re.search(r'(\d+)% of the ([\d,]+) user reviews', html.unescape(body))
            rd = parse_date(date.group(1)) if date else None
            if rd:
                oldest = rd if oldest is None else min(oldest, rd)
            found.append({
                "appid": int(appid),
                "title": html.unescape(name.group(1)).strip() if name else str(appid),
                "date": rd,
                "pct": int(rev.group(1)) if rev else None,
                "n": int(rev.group(2).replace(",", "")) if rev else 0,
            })
        start += len(rows)
        if oldest and oldest < limit:
            break
    return [f for f in found if f["date"] and limit <= f["date"] <= TODAY]


def build_entry(appid, title, pos, neg, old=None):
    old = old or {}
    e = dict(old)
    e.update({"appid": appid, "title": title, "platform": "PC", "source": "steam",
              "positive": pos, "negative": neg, "steamdbN": pos + neg,
              "steamdb": steamdb_rating(pos, neg), "checked": TODAY.isoformat()})
    if not old.get("releaseDate"):
        info = details(appid) or {}
        rd = parse_date((info.get("release_date") or {}).get("date"))
        e["releaseDate"] = rd.isoformat() if rd else None
        e["year"], e["month"] = (rd.year, rd.month) if rd else (None, None)
        e["genres"] = [g["description"].lower() for g in info.get("genres", [])]
        e["image"] = info.get("header_image")
        if info.get("metacritic"):
            e["metacriticSteam"] = info["metacritic"].get("score")
    if not e.get("tags"):
        e["tags"] = tags(appid)
    return e


def update_new_releases():
    cfg = CONFIG["nouveautes"]
    store = {g["appid"]: g for g in load("steam_games.json", {"games": []})["games"]}
    print(f"Recherche des sorties des {cfg['jours']} derniers jours…")
    recent = recent_releases(cfg["jours"], cfg["pages_max"])
    print(f"  {len(recent)} jeux sortis")

    # Pré-filtre avec le résumé d'avis affiché dans la recherche
    cand = {r["appid"]: r for r in recent
            if r["n"] >= cfg["avis_min"] and (r["pct"] or 0) >= cfg["pourcentage_min"]}
    # On re-vérifie aussi les jeux déjà gardés encore dans la fenêtre de suivi
    limit = TODAY - dt.timedelta(days=cfg["suivi_jours"])
    for g in store.values():
        rd = g.get("releaseDate")
        if rd and dt.date.fromisoformat(rd) >= limit and g["appid"] not in cand:
            cand[g["appid"]] = {"appid": g["appid"], "title": g["title"]}
    print(f"  {len(cand)} candidats à vérifier")

    for appid, c in cand.items():
        rv = reviews(appid)
        if not rv:
            continue
        pos, neg = rv
        rating = steamdb_rating(pos, neg)
        if appid in store or (rating and rating >= cfg["note_steamdb_min"] and pos + neg >= cfg["avis_min"]):
            store[appid] = build_entry(appid, c["title"], pos, neg, store.get(appid))
            print(f"  + {c['title']}: {rating} ({pos + neg} avis)")

    games = sorted(store.values(), key=lambda g: g.get("releaseDate") or "", reverse=True)
    save("steam_games.json", {"updated": dt.datetime.utcnow().isoformat(timespec="minutes") + "Z", "games": games})


def update_sheet_games():
    """Retrouve l'appid Steam des jeux PC du sheet, puis rafraîchit leur note SteamDB."""
    cfg = CONFIG["jeux_du_sheet"]
    sheet = load("sheet_games.json", {"games": []})["games"]
    links = load("sheet_steam.json", {})
    budget = cfg["recherches_par_jour"]
    for g in sheet:
        if g.get("platform") != "PC" or g["title"] in links or budget <= 0:
            continue
        budget -= 1
        term = re.sub(r"\s*\(steam\)\s*", "", g["title"], flags=re.I)
        d = get("https://store.steampowered.com/api/storesearch/", {"term": term, "cc": "fr", "l": "english"})
        items = (d or {}).get("items") or []
        want = norm_title(term)
        hit = next((i for i in items if norm_title(i["name"]) == want), None)
        if not hit:
            hit = next((i for i in items if norm_title(i["name"]).startswith(want) or want.startswith(norm_title(i["name"]))), None)
        links[g["title"]] = {"appid": hit["id"] if hit else None, "name": hit["name"] if hit else None}
        print(f"  lien {g['title']} -> {links[g['title']]['name']}")

    refresh, limit = cfg["rafraichissements_par_jour"], (TODAY - dt.timedelta(days=cfg["rafraichir_tous_les_jours"])).isoformat()
    todo = sorted((l for l in links.values() if l.get("appid") and (l.get("checked") or "") < limit),
                  key=lambda l: l.get("checked") or "")
    for l in todo[:refresh]:
        rv = reviews(l["appid"])
        if rv:
            l["positive"], l["negative"] = rv
            l["steamdb"], l["steamdbN"] = steamdb_rating(*rv), sum(rv)
            l["checked"] = TODAY.isoformat()
    save("sheet_steam.json", links)


if __name__ == "__main__":
    which = sys.argv[1:] or ["nouveautes", "sheet"]
    if "nouveautes" in which:
        update_new_releases()
    if "sheet" in which:
        update_sheet_games()
