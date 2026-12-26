#!/usr/bin/env python3
"""Robot des jeux 18+ en développement (onglet « En développement »).

itch.io : flux RSS officiels (popularité, nouveautés, journaux de développement). Ni note ni recherche automatique.
VNDB : API officielle, gratuite pour un usage non commercial = jeux dont les créateurs ont un Patreon, notes, votes, versions sorties.
Steam : jeux suivis reconnus dans data/*.json (accès anticipé ou à venir), versions lues dans leurs annonces officielles (ISteamNews).
Patreon : aucun accès automatique (son API ne montre pas les autres créateurs) ; seulement des liens.

Lit  utilisateurs/{uid}/dig/dev_etat (jeux et créateurs suivis)
Écrit utilisateurs/{uid}/dig/dev_catalogue (JSON gzip), puis dig/dev
Journal public : seulement des comptes, jamais un titre suivi.
"""
import datetime as dt
import difflib
import email.utils
import json
import re
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import fetch_series as fs  # noqa: E402

ITCH, VNDB = "https://itch.io/games/", "https://api.vndb.org/kana/"
NEWS = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/"
DATA = Path(__file__).parent.parent / "data"
MISE_A_JOUR = re.compile(r"\b(update|updated|patch|hotfix|build|version|changelog|release notes)\b", re.I)
AGENT = {"User-Agent": "Dig/1.0 (appli personnelle ; https://github.com/Stroopies/jeux)"}
PAGES, PAGES_NEUFS, PAGES_ECARTES = 45, 5, 6      # 36 jeux par page
VOTES_MIN = 3                                     # VNDB : en dessous, seulement les jeux sortis ou mis à jour depuis un an
SUIVIS_MAX = 150
LIMITE = 950_000
# Règle absolue, comme pour les mangas 18+ : aucun titre évoquant des personnages mineurs. Ne jamais assouplir.
MINEURS = re.compile(r"\b(lolis?|lolicon|shotas?|shotacon|under-?age\w*|minors|teens?|teenage\w*|child(ren)?|kids?|preteens?|schoolgirls?|schoolboys?|kindergart\w*)\b|\b(high|middle|elementary|primary|junior|boarding)[- ]?(high )?school|\b1[0-7][- ]?(years?[- ]old|yo|y/o)\b", re.I)
SCOLAIRE = re.compile(r"\b(schools?|students?|classmates?|pupils?)\b", re.I)
ADULTES = re.compile(r"\b(college|universit\w*|campus)\b", re.I)
SANS_DANGER = re.compile(r"no (minors|lolis?|child\w*|underage)|(not|isn't) (for|suitable for|intended for) (minors|children|kids|teens)|childhood|(minors|children|kids) (are )?(not|prohibited|forbidden|should)", re.I)
TAGS_CONTRAIRES = re.compile(r"\(non-loli\)$|^(heroine|hero|protagonist) with children$", re.I)   # étiquettes VNDB qui disent l'inverse, ou qu'un adulte a des enfants
TAGS_ECARTES = ["high-school", "school", "teen", "loli", "shota"]
ROLES = re.compile(r"^(Visual Novel|Role Playing|Adventure|Simulation|Action|Interactive Fiction|Platformer|Puzzle|Strategy|Card Game|Fighting|Shooter|Survival|Educational|Racing|Rhythm|Sports|Other)$")
VERSION = re.compile(r"(?:\b(?:v(?:er(?:sion)?)?\.?|build|update|release|alpha|beta|patch|#)\s*)(\d+(?:\.\d+)*(?:\.?[a-z](?![a-z]))?)|\b(\d+(?:\.\d+)+(?:\.?[a-z](?![a-z]))?)", re.I)
CHAPITRE = re.compile(r"\b(season|chapter|episode|part|day|night|act|ep|ch)\.?\s*(\d+(?:\.\d+)*)", re.I)
COURT = {"season": "S", "chapter": "ch. ", "ch": "ch. ", "episode": "ép. ", "ep": "ép. ", "part": "partie ", "day": "jour ", "night": "nuit ", "act": "acte "}
_dernier = {}


def evoque_mineurs(tags, texte):
    propre = SANS_DANGER.sub(" ", texte or "")
    noms = [SANS_DANGER.sub(" ", t) for t in tags if not TAGS_CONTRAIRES.search(t)]
    if any(MINEURS.search(t) for t in noms) or MINEURS.search(propre):
        return True
    return any(SCOLAIRE.search(t) for t in [*noms, propre]) and not any(ADULTES.search(t) for t in [*tags, texte or ""])


def version(titre):
    """« Driven Affairs v0.10 » -> « 0.10 » ; « FreshWomen: Season 3 » -> « S3 » ; sinon None. Une année seule n'est pas une version."""
    for m in VERSION.finditer(titre or ""):
        v = m[1] or m[2]
        if not re.fullmatch(r"(19|20)\d\d(\..*)?", v):
            return v.lower().rstrip(".")
    m = CHAPITRE.search(titre or "")
    return COURT[m[1].lower()] + m[2] if m else None


def cle_itch(lien):
    """https://hatchet-games.itch.io/maeves-academy -> hatchet-games/maeves-academy"""
    m = re.match(r"https?://([\w-]+)\.itch\.io/([\w-]+)", lien or "", re.I)
    return f"{m[1]}/{m[2]}".lower() if m else None


def cle_patreon(lien):
    m = re.match(r"https?://(?:www\.)?patreon\.com/(?:c/|cw/)?([\w-]+)/?$", lien or "", re.I)
    return m[1].lower() if m and m[1].lower() not in ("posts", "user", "collection") else None


def jour(texte):
    try:
        return email.utils.parsedate_to_datetime(texte).date().isoformat()
    except (TypeError, ValueError):
        return None


def lire(methode, url, pause=1.0, **k):
    """Une requête à la fois par site ; None si la page n'existe pas."""
    import requests
    site = url.split("/")[2].split(".", 1)[-1]
    for essai in range(4):
        time.sleep(max(0, _dernier.get(site, 0) + pause - time.time()))
        _dernier[site] = time.time()
        try:
            r = requests.request(methode, url, headers=AGENT, timeout=60, **k)
        except requests.RequestException:
            time.sleep(5 * (essai + 1))
            continue
        if r.status_code == 200:
            return r
        if r.status_code in (400, 404, 410):
            return None
        if r.status_code in (401, 403):   # refus : on n'insiste pas
            raise PermissionError(f"{site} {r.status_code}")
        time.sleep(min(90, int(r.headers.get("Retry-After") or 0) or 10 * (essai + 1) ** 2))
    raise RuntimeError(f"{site} ne répond pas")


# ---------- itch.io ----------
def lire_flux(texte):
    """Jeux d'un flux itch.io : [{id, t, img, g, pf, d, maj, r}]"""
    out = []
    for i in ET.fromstring(texte).iter("item"):
        x = lambda nom: (i.findtext(nom) or "").strip()
        cle = cle_itch(x("link"))
        if not cle:
            continue
        crochets = re.findall(r"\[([^\]]+)\]", x("title"))
        pf = i.find("platforms")
        desc = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", x("description"))).strip()
        out.append({"id": "i:" + cle, "t": x("plainTitle") or x("title"), "img": x("imageurl"), "g": [c for c in crochets if ROLES.match(c)],
                    "pf": [n for n, _ in (("windows", 0), ("osx", 0), ("linux", 0), ("android", 0), ("html", 0)) if pf is not None and pf.findtext(n) == "yes"],
                    "d": jour(x("pubDate") or x("createDate")), "maj": jour(x("updateDate")), "r": desc[:180], "px": x("price") if x("price") not in ("", "$0.00") else None})
    return out


def pages_itch(chemin, n):
    out = []
    for p in range(1, n + 1):
        r = lire("GET", f"{ITCH}{chemin}.xml", params={"page": p})
        l = lire_flux(r.content) if r else []
        out += l
        if len(l) < 30:
            break
    return out


def journal(texte):
    """(version, date) la plus récente annoncée dans le journal d'un jeu, et date du dernier billet."""
    billets = [((i.findtext("title") or ""), jour(i.findtext("pubDate"))) for i in ET.fromstring(texte).iter("item")]
    billets = sorted((b for b in billets if b[1]), key=lambda b: b[1], reverse=True)
    v = next(((version(t), d) for t, d in billets if version(t)), None)
    return v, billets[0][1] if billets else None


# ---------- VNDB ----------
def vndb(quoi, **corps):
    return lire("POST", VNDB + quoi, pause=2.5, json=corps).json()


def toutes_pages(quoi, maxi=60, **corps):
    out = []
    for p in range(1, maxi + 1):
        r = vndb(quoi, results=100, page=p, **corps)
        out += r["results"]
        if not r["more"]:
            break
    return out


def lire_vndb(aujourdhui, siens_v):
    """(jeux, identifiants écartés, liens itch écartés)"""
    patreon = ["and", ["extlink", "=", "patreon"], ["has_ero", "=", 1]]
    vns = toutes_pages("vn", filters=["release", "=", patreon], sort="votecount", reverse=True,
                       fields="title,titles{title,latin,lang,official},votecount,rating,devstatus,released,description,image{url,sexual},developers{name},tags{name,rating,spoiler,category}")
    connus = {v["id"] for v in vns}
    for v in sorted(siens_v - connus):   # suivis sans Patreon connu
        vns += vndb("vn", filters=["id", "=", v], fields="title,titles{title,latin,lang,official},votecount,rating,devstatus,released,description,image{url,sexual},developers{name},tags{name,rating,spoiler,category}")["results"]
    ecartes = {v["id"] for v in vns if evoque_mineurs([t["name"] for t in v["tags"] if t["rating"] > 0], " ".join([v["title"], v.get("description") or ""]))}
    an = (aujourdhui - dt.timedelta(days=365)).isoformat()
    utiles = [v for v in vns if (v["votecount"] or 0) >= VOTES_MIN or v["id"] in siens_v or (v.get("released") or "") >= an]
    rel, ids = {}, [v["id"] for v in utiles]
    for k in range(0, len(ids), 25):
        lot = ids[k:k + 25]
        for r in toutes_pages("release", maxi=12, filters=["or", *(["vn", "=", ["id", "=", i]] for i in lot)] if len(lot) > 1 else ["vn", "=", ["id", "=", lot[0]]],
                              fields="title,alttitle,released,official,patch,vns{id,rtype},extlinks{url,name}", sort="released", reverse=True):
            for v in r["vns"]:
                rel.setdefault(v["id"], []).append(r)
    jeux, itch_ecartes, j = [], set(), aujourdhui.isoformat()
    for v in utiles:
        l = rel.get(v["id"], [])
        liens = [(e["name"], e["url"]) for r in l for e in r["extlinks"]]
        itch = list(dict.fromkeys(c for n, u in liens if (c := cle_itch(u))))
        if v["id"] in ecartes:
            itch_ecartes.update(itch)
            continue
        pat = next((c for n, u in liens if n == "patreon" and (c := cle_patreon(u))), None)
        apps = list(dict.fromkeys(int(m[1]) for n, u in liens if (m := re.search(r"store\.steampowered\.com/app/(\d+)", u))))
        steam = apps[0] if apps else None
        sorties = [r for r in l if r["official"] and re.match(r"\d{4}-\d\d-\d\d$", r.get("released") or "") and r["released"] <= j]
        ver = next(((x, r["released"]) for r in sorties if not r["patch"] and (x := version(r["title"]))), None)
        en = next((t["latin"] or t["title"] for t in v.get("titles") or [] if t["lang"] == "en" and t["official"]), v["title"])
        jeux.append({"id": "v:" + v["id"], "t": en, "cr": (v["developers"] or [{}])[0].get("name"), "pa": pat, "al": ["i:" + i for i in itch], "st": steam, "_seul": len(apps) == 1,   # plusieurs applis Steam (épisodes, saisons) : leurs annonces se mélangeraient
                     "n": round(v["rating"] / 10, 1) if v.get("rating") else None, "v": v["votecount"] or 0, "fini": v["devstatus"] == 0, "arret": v["devstatus"] == 2, "d": v.get("released") if v.get("released") != "TBA" else None,
                     "img": (v.get("image") or {}).get("url"), "ver": ver[0] if ver else None, "vd": ver[1] if ver else None, "maj": sorties[0]["released"] if sorties else None,
                     "g": [t["name"] for t in sorted(v["tags"], key=lambda t: -t["rating"]) if t["category"] != "ero" and t["spoiler"] == 0 and t["rating"] >= 1.5][:8],
                     "r": re.sub(r"\[[^\]]*\]", "", v.get("description") or "").strip()[:180]})
    return jeux, {"v:" + i for i in ecartes}, {"i:" + i for i in itch_ecartes}


# ---------- Steam ----------
def jeux_steam():
    """[(appid, titre, image, à venir, 18+, texte)] des fichiers publics de Dig."""
    out, vus = [], set()
    textes = dict(json.loads((DATA / "adultes_descriptions.json").read_text(encoding="utf-8"))["textes"])
    for f in ("adultes_games", "avenir_games", "steam_games", "catalogue_games"):
        for g in json.loads((DATA / f"{f}.json").read_text(encoding="utf-8"))["games"]:
            a = g.get("appid")
            if not a or a in vus:
                continue
            vus.add(a)
            img = g.get("image") or (g.get("img") and "https://shared.akamai.steamstatic.com/store_item_assets/" + g["img"].split("store_item_assets/")[-1])
            out.append((a, g.get("title") or g.get("t") or "", img, f == "avenir_games", bool(g.get("adulte")) or f == "adultes_games", textes.get(a) or g.get("r") or ""))
    return out


def trouver_steam(titre, jeux):
    """Même titre ; sinon, parmi les 18+ seulement, un seul titre qui le contient (« Operation Lovecraft: Fallen Doll ») ou presque identique (« Projekt Melody »)."""
    n = fs.norm(titre).replace(" ", "")
    if len(n) < 4:
        return None
    cles = [(fs.norm(j[1]).replace(" ", ""), j) for j in jeux]
    if (l := [j for c, j in cles if c == n]):
        return next((j for j in l if j[4]), None)   # un homonyme tout public est un autre jeu
    l = [j for c, j in cles if j[4] and len(n) >= 9 and (n in c or difflib.SequenceMatcher(None, n, c).ratio() >= 0.94)]
    return l[0] if len(l) == 1 else None


def annonces(d):
    """((version, date) ou None, date de la dernière mise à jour) d'après les annonces Steam."""
    l = [((x.get("title") or ""), dt.datetime.fromtimestamp(x["date"], dt.timezone.utc).date().isoformat(), "patchnotes" in (x.get("tags") or [])) for x in ((d or {}).get("appnews") or {}).get("newsitems") or []]
    l.sort(key=lambda x: x[1], reverse=True)
    v = [(version(t), j) for t, j, _ in l if version(t)]
    return next((x for x in v if "." in x[0]), v[0] if v else None), next((j for t, j, p in l if p or MISE_A_JOUR.search(t) or version(t)), None)


# ---------- réunion ----------
def reunir(itch, neufs, vn):
    """Une fiche par jeu : celle de VNDB complétée par itch.io quand elle en a le lien. `p` : rang de popularité itch.io, `pn` : rang des nouveautés."""
    par, out = {}, []
    for x in vn:
        out.append(x)
        for a in x["al"]:
            par.setdefault(a, x)
    for champ, l in (("p", itch), ("pn", neufs)):
        for rang, g in enumerate(dict.fromkeys(x["id"] for x in l), 1):
            x = par.get(g)
            src = next(k for k in l if k["id"] == g)
            if x is None:
                x = {**src, "cr": None, "al": []}
                par[g] = x
                out.append(x)
            x.setdefault(champ, rang)
            x.setdefault("i", g[2:])
            if x["id"].startswith("v:"):   # image, dates et plateformes d'itch.io : souvent plus à jour
                x["img"], x["pf"] = src["img"] or x["img"], src["pf"]
                x["gi"] = src["g"]
                x["maj"] = max(filter(None, (x.get("maj"), src["maj"])), default=None)
    for x in out:
        if not x.get("i") and x["al"]:
            x["i"] = x["al"][0][2:]
        x["cr"] = x.get("cr") or (x["i"].split("/")[0] if x.get("i") else None)
    return out


def alleger(x):
    return {k: v for k, v in x.items() if v not in (None, "", [], False) and not k.startswith("_")}


def main():
    debut, aujourdhui = time.time(), dt.date.today()
    db = fs.connexion()
    listes = [(u.collection("dig"), (d.to_dict() or {}).get("series") or {} if (d := u.collection("dig").document("dev_etat").get()).exists else {}) for u in db.collection("utilisateurs").list_documents()]
    etats = {}
    for _, e in listes:
        etats |= e
    print(f"Connexion à Firestore réussie, {len(etats)} jeux ou créateurs suivis")

    itch, neufs, ecartes_itch, pannes = [], [], set(), 0
    try:
        for t in TAGS_ECARTES:   # d'abord ce qu'il faut écarter : si ces pages manquent, rien d'itch.io n'est publié
            for x in pages_itch(f"tag-adult/tag-{t}", PAGES_ECARTES):
                if t in ("loli", "shota", "teen", "high-school") or not ADULTES.search(x["t"] + " " + x["r"]):
                    ecartes_itch.add(x["id"])
        itch = pages_itch("tag-adult", PAGES)
        neufs = pages_itch("new-and-popular/tag-adult", PAGES_NEUFS)
    except Exception as e:   # panne non bloquante
        itch, neufs, pannes = [], [], 1
        print("itch.io en panne :", type(e).__name__, str(e)[:40])
    print(f"itch.io : {len({x['id'] for x in itch})} jeux populaires, {len({x['id'] for x in neufs})} nouveautés ({(time.time() - debut) / 60:.1f} min)")
    vn, ecartes_v, ecartes_vi = [], set(), set()
    try:
        vn, ecartes_v, ecartes_vi = lire_vndb(aujourdhui, {i[2:] for i in etats if i.startswith("v:")})
    except Exception as e:   # panne non bloquante
        pannes += 1
        print("VNDB en panne :", type(e).__name__, str(e)[:40])
    ecartes = ecartes_itch | ecartes_v | ecartes_vi | {x["id"] for x in itch + neufs if evoque_mineurs([], x["t"] + " " + x["r"])}
    vn = [x for x in vn if x["id"] not in ecartes and not set(x["al"]) & ecartes]
    itch, neufs = ([x for x in l if x["id"] not in ecartes] for l in (itch, neufs))
    print(f"VNDB : {len(vn)} jeux, {sum(bool(x['pa']) for x in vn)} avec un Patreon, {sum(bool(x['ver']) for x in vn)} avec un numéro de version · {len(ecartes)} titres écartés ({(time.time() - debut) / 60:.1f} min)")
    if not itch and not vn:
        return 1
    cat = reunir(itch, neufs, vn)

    # Versions des jeux suivis : journal de développement sur itch.io
    par = {i: x for x in cat for i in [x["id"], *x["al"]]}
    suivis, versions = {}, {}
    for i, e in etats.items():
        if i.startswith("c:") or not (e.get("s") in ("suivi", "fini") or e.get("aj")) or i in ecartes:
            continue
        x = par.get(i) or {}
        c = cle_itch(e.get("url")) or x.get("i") or (i[2:] if i.startswith("i:") else None)
        if c and "i:" + c not in ecartes:
            suivis[i] = c
    trouves = 0
    for i, c in list(suivis.items())[:SUIVIS_MAX]:
        try:
            r = lire("GET", "https://{}.itch.io/{}/devlog.rss".format(*c.split("/")))
            v, dernier = journal(r.content) if r else (None, None)
        except Exception:
            continue
        trouves += bool(v)
        versions[i] = alleger({"ver": v[0] if v else None, "vd": v[1] if v else None, "maj": dernier})
    print(f"Suivis : {len(suivis)} sur itch.io, {len(versions)} journaux lus, {trouves} avec un numéro de version · {sum(i in par for i in etats)} reconnus dans le catalogue · {sum(i in ecartes for i in etats)} écarté(s)")

    # Steam : jeux en accès anticipé ou à venir, que VNDB et itch.io ne connaissent pas toujours
    relies = lues = 0
    try:
        steam = jeux_steam()
        fiches = {j[0]: j for j in steam}
        for i, e in etats.items():
            if i.startswith("c:") or not (e.get("s") in ("suivi", "fini") or e.get("aj")) or i in ecartes:
                continue
            x, m = par.get(i) or {}, re.search(r"store\.steampowered\.com/app/(\d+)", e.get("url") or "")
            j = fiches.get(int(m[1])) if m else None
            if not j and not m and not x:   # déjà reconnu sur itch.io ou VNDB : un simple homonyme Steam (« Under Contract ») ne suffit pas
                j = trouver_steam(e.get("t"), steam)
            if j and evoque_mineurs([], j[1] + " " + j[5]):
                ecartes.add(i)
                continue
            a = int(m[1]) if m else j[0] if j else x.get("st") if x.get("_seul") else None
            if not a:
                continue
            relies += 1
            v, dernier = None, None
            try:
                r = lire("GET", NEWS, params={"appid": a, "count": 30, "maxlength": 1, "feeds": "steam_community_announcements", "format": "json"})
                v, dernier = annonces(r.json()) if r else (None, None)
            except Exception:
                pass
            lues += bool(v)
            o = versions.setdefault(i, {})
            o.update(alleger({"st": a, "sa": bool(j and j[3]), "img": j[2] if j else None, "ver2": v[0] if v else None, "vd2": v[1] if v else None, "maj": max(filter(None, (o.get("maj"), dernier)), default=None)}))
    except Exception as e:   # panne non bloquante
        pannes += 1
        print("Steam en panne :", type(e).__name__)
    print(f"Steam : {relies} suivis reliés, {lues} avec un numéro de version dans les annonces")

    maj = int(time.time() * 1000)
    l = [alleger(x) for x in cat]
    gz = fs.paquet(l)
    if len(gz) > LIMITE:   # les résumés partent d'abord
        l = [{k: v for k, v in x.items() if k != "r"} for x in l]
        gz = fs.paquet(l)
    for c, e in listes:
        c.document("dev_catalogue").set({"maj": maj, "gz": gz})
        c.document("dev").set({"maj": maj, "versions": {i: v for i, v in versions.items() if i in e}, "exclus": sorted(i for i in e if i in ecartes)})
    print(f"Catalogue : {len(l)} jeux, {sum('p' in x for x in l)} classés par popularité itch.io, {len({x['pa'] for x in l if 'pa' in x})} créateurs Patreon, {len(gz) // 1024} Ko · terminé en {(time.time() - debut) / 60:.1f} min")
    return 1 if pannes else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # journal public : jamais le message, il peut contenir des données privées
        import traceback
        print(f"Échec : {type(e).__name__}, lignes {[t.lineno for t in traceback.extract_tb(e.__traceback__) if 'fetch_dev' in t.filename]}")
        sys.exit(1)
