"""Robot des mangas et webtoons (Dig). Reprend les outils de fetch_series.py et fetch_animes.py.

Lit   utilisateurs/{uid}/dig/manga_liste, manga_etat
Écrit utilisateurs/{uid}/dig/manga, manga_catalogue, manga_themes (étiquettes, pour les goûts), manga_index
      mêmes documents en manga18_* pour les titres 18+, jamais mélangés aux autres
      robot_dig/mb_chapitres (dernier chapitre et sa date, pour repérer les nouveaux d'un jour à l'autre)
Sources : MangaBaka (fichier complet du jour, usage personnel, citée avec ses sources) = popularité, chapitres, état, genres, note Anime-Planet ;
MyAnimeList (API officielle, secret MAL_CLIENT_ID) = notes, votes, résumés, auteurs ; MangaUpdates (API publique) = seulement la date du dernier
chapitre des titres dont MangaBaka n'a pas encore montré de nouveau chapitre, demandée une fois par titre.
Le dépôt et les journaux sont PUBLICS : on n'affiche que des comptes, jamais un titre, une note, un uid ni un extrait de clé.
"""
import datetime as dt, gzip, json, os, re, subprocess, sys, time

import fetch_animes as fa
import fetch_series as fs

MB = "https://api.mangabaka.org/v1/database/series.jsonl.zst"
MU = "https://api.mangaupdates.com/v1"
AGENT = {"User-Agent": "Dig/1.0 (+https://github.com/Stroopies/jeux)"}
PAUSE_MU, MINUTES_MU = 1.0, 15
CHAMPS = "alternative_titles,start_date,mean,num_scoring_users,media_type,num_chapters,genres,status,main_picture,nsfw,synopsis,authors{first_name,last_name}"
TYPES_MAL = {"manga": "manga", "one_shot": "manga", "manhwa": "manhwa", "manhua": "manhua", "oel": "autre"}
TYPES_MB = {"manga": "manga", "manhwa": "manhwa", "manhua": "manhua", "oel": "autre", "other": "autre"}
ETATS_MB = {"completed": "fini", "cancelled": "fini", "hiatus": "pause", "releasing": "cours"}
GENRES_MB = {"Sci-fi": "Sci-Fi", "School Life": "School", "Yaoi": "Boys Love", "Shounen Ai": "Boys Love", "Yuri": "Girls Love", "Shoujo Ai": "Girls Love"}   # noms de MyAnimeList
ADULTE = {"Hentai", "Erotica"}
POIDS_TAGS = {"defining", "core"}      # étiquettes qui définissent l'œuvre ; les autres sont des détails
POIDS_CODE = {"defining": 0, "core": 0, "recurrent": 1}      # écran Goûts, « Toutes les étiquettes » : 2 = simple détail
ETIQ = {}                            # {nom d'étiquette: (numéro, famille de MangaBaka)}
CONVENABLE = {"safe", "suggestive"}   # le reste : partie 18+
# Partie 18+ : aucun titre dont les étiquettes ou le résumé évoquent des personnages mineurs, sans exception, même dans sa liste.
# Milieu scolaire : gardé seulement si l'œuvre est étiquetée université
MINEURS = re.compile(r"\b(lolis?|lolicon|shotas?|shotacon|underage|childlike|teenage\w*|teen (pregnancy|cast))\b|^child (female|male) lead|^child protagonist|primarily (child|teen)|child (sexual )?abuse|teenager|^school (girl|boy)|^(high|middle|junior|elementary|boarding) school", re.I)
SCOLAIRE, ADULTES = re.compile(r"^school[ _](life|clubs?|intercourse)|^student", re.I), re.compile(r"\b(college|universit)", re.I)
MINEURS_TEXTE = re.compile(r"\b1[0-7][- ]years?[- ]old|high ?school(er| girl| boy| student)|school ?girl|middle ?school|underage", re.I)
RANG_ADULTE, BL_MAX = 60000, 150      # rang maximal des titres 18+ ; part laissée au boys love, qui sinon occupe les deux tiers du classement
MOYENNE_ADULTE = 7.1                  # les notes 18+ reposent sur peu d'avis : tirées vers la moyenne selon le nombre de sites qui notent
TOTAL = 12000                         # titres MyAnimeList lus, des plus suivis aux moins suivis
POIDS = 5000                          # votes fictifs à 7
SCORE_MIN, MEILLEURS_MAX = 7.5, 1000
NOUV_NOTE, NOUV_VOTES, NOUV_JOURS = 7.0, 150, 365
POPULAIRES, RANG_INDEX = 1000, 30000  # titres montrés dans « Populaires », rang maximal gardé pour la recherche
IMAGES = "https://cdn.myanimelist.net/images/manga/"
FACTEUR = 1_000_000                   # popularité : un million moins le rang MangaBaka


def appel_mu(chemin, corps):
    """Appel MangaUpdates. None si 404 ; exception en cas de panne."""
    import requests
    code = ""
    for essai in range(3):
        time.sleep(PAUSE_MU)
        attente = 5 * (essai + 1)
        try:
            r = requests.post(MU + chemin, json=corps, timeout=40, headers=AGENT)
            if r.status_code == 200:
                return r.json()
            if r.status_code == 404:
                return None
            code = r.status_code
            if code in (400, 401, 403):
                break
            attente = max(attente, min(120, int(r.headers.get("Retry-After") or 0)))
        except requests.RequestException as e:
            code = type(e).__name__
        time.sleep(attente)
    raise RuntimeError(f"MangaUpdates {code}")


def lire_mal(cle, total=TOTAL, pas=100):
    out, rates = {}, 0
    for p in range(0, total, pas):
        try:   # nsfw : sinon Berserk et d'autres manquent ; les titres pornographiques sont écartés ensuite
            d = fa.appel_mal(cle, "/manga/ranking", {"ranking_type": "bypopularity", "limit": pas, "offset": p, "fields": CHAMPS, "nsfw": "true"})
        except RuntimeError as e:
            rates += 1
            if rates > 5 or p == 0:
                raise
            print(f"Page {p // pas} sautée : {e}")
            continue
        if not d or not d["data"]:
            break
        out.update({x["node"]["id"]: x["node"] for x in d["data"]})
        time.sleep(0.4)
    return {i: l for i, l in out.items() if l.get("media_type") in TYPES_MAL and l.get("nsfw") != "black" and not {g["name"] for g in l.get("genres") or []} & ADULTE}


def lignes_mangabaka():
    """Fichier complet du jour (environ 400 Mo), lu au fil de l'eau : c'est ce que MangaBaka demande plutôt que de parcourir son API."""
    p = subprocess.Popen(["bash", "-o", "pipefail", "-c", f"curl -sSfL --retry 3 -A '{AGENT['User-Agent']}' {MB} | zstd -dc"], stdout=subprocess.PIPE)
    yield from p.stdout
    if p.wait():
        raise RuntimeError("MangaBaka : téléchargement interrompu")


def base36(t):
    return int(t, 36) if t and re.fullmatch(r"[0-9a-z]+", t) else None


def codes_etiquettes(d):
    """Toutes les étiquettes, compactes : numéro * 8 + poids * 2 + 1 si elle dévoile l'intrigue."""
    out = {}
    for t in d.get("tags_v2") or []:
        if t.get("name"):
            n = ETIQ.setdefault(t["name"], (len(ETIQ), (t.get("name_path") or "").split(" > ")[0]))[0]
            out[n] = n * 8 + POIDS_CODE.get(t.get("weight"), 2) * 2 + bool(t.get("is_spoiler"))
    return list(out.values())


def paquet_etiquettes(par, ids, limite=1_000_000):
    """{noms, familles, f: famille de chaque nom, t: {id: codes}} ; ids par ordre d'importance, les derniers sautent si c'est trop gros."""
    tout = list(ETIQ.items())
    while True:
        num, familles, noms, f, t = {}, {}, [], [], {}
        for i in ids:
            l = []
            for c in par[i]["tg"] if i in par else []:
                if c >> 3 not in num:
                    nom, (_, fam) = tout[c >> 3]
                    num[c >> 3] = len(noms)
                    noms.append(nom)
                    f.append(familles.setdefault(fam, len(familles)))
                l.append(num[c >> 3] * 8 + (c & 7))
            if l:
                t[i] = sorted(l)
        gz = fs.paquet({"noms": noms, "familles": list(familles), "f": f, "t": t})
        if len(gz) <= limite or len(ids) < 2:
            return gz, len(t), len(noms)
        ids = ids[:len(ids) * 3 // 4]


def paquets_noms(cat, par, lignes, x, limite=900_000):
    """Titres alternatifs en alphabet latin pour la recherche, {id: "titre|titre"}, en autant de documents qu'il faut (1 Mo au plus chacun)."""
    out = {}
    for i, k in cat.items():
        if bool(k.get("x")) != x or not k.get("n"):
            continue
        vus, l = {fs.norm(k["t"]), fs.norm(k.get("to")), ""}, []
        for t in [*(par[i]["alt"] if i in par else []), *titres_mal(lignes.get(int(i[2:]), {"title": ""}) if i[0] == "m" else {"title": ""})]:
            if fs.norm(t) not in vus:
                vus.add(fs.norm(t))
                l.append(t.replace("|", " "))
        if l:
            out[i] = "|".join(l)
    ids, n = list(out), 1
    while True:
        gz = [fs.paquet({i: out[i] for i in ids[p::n]}) for p in range(n)]
        if max(map(len, gz)) <= limite:
            return gz, len(out)
        n += 1


def cle_auteur(n):
    """« Kentaro Miura » et « MIURA, Kentarou » : prénom et nom dans n'importe quel ordre, voyelles longues réunies."""
    return "".join(sorted(re.sub(r"ou|oo|oh(?![aeiou])", "o", re.sub(r"uu|uh(?![aeiou])", "u", fs.norm(m))) for m in re.split(r"[\s,.]+", n or "") if fs.norm(m)))


def mangakas(mb):
    """{auteur: [titres]} des mangas, manhwas et manhuas : le robot des livres s'en sert pour ne pas les ranger parmi les BD. Un « manga » sans fiche MyAnimeList est souvent un comics mal classé."""
    out = {}
    for b in mb:
        if b["ty"] == "autre" or b["ty"] == "manga" and not b["ids"][0].startswith("m:"):
            continue
        for a in b["au"]:
            if cle_auteur(a):
                out.setdefault(cle_auteur(a), set()).update(t for t in (fs.norm(b["t"]), fs.norm(b["to"])) if len(t) > 2)
    return {a: sorted(t) for a, t in out.items() if t}


def romance_meme_sexe(d):
    """Boys love / girls love indiqué seulement dans les étiquettes principales, pas dans les genres (« Biting the Tiger - Side Stories »)."""
    t = {GENRES_MB.get(t["name"], t["name"]) for t in d.get("tags_v2") or [] if t.get("weight") in POIDS_TAGS and t.get("name")}
    return [g for g in ("Boys Love", "Girls Love") if g in t]


def evoque_mineurs(d):
    t = [*(x.get("name") or "" for x in d.get("tags_v2") or []), *(d.get("genres") or [])]
    if any(MINEURS.search(x) for x in t) or MINEURS_TEXTE.search(d.get("description") or ""):
        return True
    return any(SCOLAIRE.search(x) for x in t) and not any(ADULTES.search(x) for x in t)


def lire_mb(lignes, siens, connus=frozenset(), exclus=None):
    """Fiches courtes des titres utiles : les plus populaires, et les siens quel que soit leur rang. siens : ids « m: », « u: », « b: ».
    connus : fiches MyAnimeList, déjà débarrassées de la pornographie ; MangaBaka range Berserk et Vagabond dans « erotica ».
    exclus : reçoit les titres 18+ écartés pour de bon, {nom: (pas coréen, rang)}"""
    try:
        from orjson import loads
    except ImportError:
        loads = json.loads
    out, vus = [], 0
    for l in lignes:
        l = l.strip()
        if not l:
            continue
        d = loads(l)
        vus += 1
        if d.get("type") not in TYPES_MB or d.get("state") != "active":
            continue
        s = d.get("source") or {}
        rang = ((d.get("popularity") or {}).get("global") or {}).get("current")
        mal, mu = (s.get("my_anime_list") or {}).get("id"), base36((s.get("manga_updates") or {}).get("id"))
        ids = [f"m:{mal}" if mal else None, f"u:{mu}" if mu else None, f"b:{d['id']}"]
        convenable = d.get("content_rating") in CONVENABLE or d.get("content_rating") == "erotica" and ids[0] in connus
        adulte = not convenable and d.get("content_rating") in ("erotica", "pornographic")
        if adulte and evoque_mineurs(d):
            if exclus is not None:
                p = (d["type"] != "manhwa", rang or 10 ** 9)
                for t in {fs.norm(t) for t in [d.get("title"), *(x.get("title") for x in d.get("titles") or [])] if t}:
                    exclus[t] = min(p, exclus.get(t, p))
            continue
        if not (rang and rang <= (RANG_ADULTE if adulte else RANG_INDEX) and (convenable or adulte)) and not siens & set(ids):
            continue
        titres = [t for t in d.get("titles") or [] if t.get("title")]
        en = next((t["title"] for t in sorted(titres, key=lambda t: not t.get("is_primary")) if t.get("language") == "en"), None)
        dates, c = d.get("published") or {}, d.get("cover") or {}
        chap = re.match(r"\d+", str(d.get("total_chapters") or ""))
        out.append({"b": d["id"], "ids": [i for i in ids if i], "t": en or d["title"], "to": d.get("romanized_title"), "alt": list(dict.fromkeys(t["title"] for t in titres if re.search("[A-Za-z]", t["title"]))), "noms": {fs.norm(t["title"]) for t in titres} | {fs.norm(d["title"])} - {""},
                    "ty": TYPES_MB[d["type"]], "a": d.get("year"), "d": dates.get("start_date"), "fin": dates.get("end_date"), "et": ETATS_MB.get(d.get("status")), "dc": int(chap[0]) if chap else None,
                    "g": list(dict.fromkeys(GENRES_MB.get(g, g) for g in d.get("genres") or [t["name"] for t in d.get("tags_v2") or [] if t.get("is_genre")])), "n": round(d["rating"] / 10, 2) if d.get("rating") else None, "ap": (s.get("anime_planet") or {}).get("rating"),
                    "th": [t["name"].lower() for t in d.get("tags_v2") or [] if t.get("weight") in POIDS_TAGS and t.get("name")], "tg": codes_etiquettes(d), "gt": romance_meme_sexe(d), "au": [a for a in [*(d.get("authors") or []), *(d.get("artists") or [])] if isinstance(a, str)], "rang": rang or 10 ** 9, "img": (c.get("x250") or {}).get("x1"), "r": d.get("description"), "u": d.get("canonical_url"), "maj": (d.get("last_updated_at") or "")[:10], "convenable": convenable, "x": adulte, "sites": sum(bool((v or {}).get("rating")) for v in s.values())})
    print(f"MangaBaka : {vus} œuvres lues, {len(out)} gardées")
    if vus < 50000:
        raise RuntimeError("MangaBaka : fichier incomplet")
    return out


def score(note, votes):
    return round((votes * (note or 0) + POIDS * 7) / (votes + POIDS), 2)


def score_adulte(note, sites):
    return round((sites * note + 2 * MOYENNE_ADULTE) / (sites + 2), 2) if note else None


def titres_mal(l):
    a = l.get("alternative_titles") or {}
    return [t for t in (l["title"], a.get("en"), *(a.get("synonyms") or [])) if t]


def resume(t):
    t = re.sub(r"\s+", " ", re.sub(r"\[Written by MAL Rewrite\]|\(Source:[^)]*\)|<[^>]+>", "", t or "")).strip()
    return t[:260].rsplit(" ", 1)[0] + "…" if len(t) > 260 else t


def depuis_mal(l):
    a, d = l.get("alternative_titles") or {}, l.get("start_date") or ""
    t, img = a.get("en") or l["title"], ((l.get("main_picture") or {}).get("medium") or "")
    fini = l.get("status") == "finished"
    noms = [" ".join(x for x in ((o.get("node") or {}).get("first_name"), (o.get("node") or {}).get("last_name")) if x) for o in l.get("authors") or []]
    genres = [g["name"] for g in l.get("genres") or []]
    return {"id": f"m:{l['id']}", "t": t, "to": l["title"] if l["title"] != t else None, "a": int(d[:4]) if d[:4].isdigit() else None, "d": d, "ty": TYPES_MAL[l["media_type"]], "g": genres,
            "n": l.get("mean"), "v": l.get("num_scoring_users") or 0, "c": score(l.get("mean"), l.get("num_scoring_users") or 0) if l.get("mean") else None,
            "dc": l.get("num_chapters") if fini else None, "et": "fini" if fini else "pause" if l.get("status") == "on_hiatus" else "cours", "img": img,
            "r": resume(l.get("synopsis")), "th": ["@" + n for n in noms if n]}


def completer(cat, mb, siens):
    """Ajoute MangaBaka aux fiches MyAnimeList, crée celles qui manquent. {id de la fiche: fiche MangaBaka}"""
    par = {}
    for b in sorted(mb, key=lambda b: b["rang"]):
        i = next((i for i in b["ids"] if i in siens), None) or next((i for i in b["ids"] if i in cat), b["ids"][0])   # ses titres gardent leur identifiant
        if i in par:
            continue
        par[i] = b
        k = cat.get(i)
        if k is None:   # absent des plus suivis de MyAnimeList : note moyenne de MangaBaka
            to = b["to"] if b["to"] and fs.norm(b["to"]) != fs.norm(b["t"]) else None
            k = cat[i] = {"id": i, "t": b["t"], "to": to, "a": b["a"], "d": b["d"], "ty": b["ty"], "g": list(dict.fromkeys([*b["g"], *b["gt"]])),   # seulement hors MyAnimeList : ces étiquettes visent aussi xxxHOLiC ou Banana Fish
                           "n": b["n"], "v": 0, "c": b["n"], "et": "cours", "img": b["img"], "r": resume(b["r"]), "src": "b"}
            if b["x"]:
                k["x"], k["c"], k["rang"] = 1, score_adulte(b["n"], b["sites"]), b["rang"]
        else:
            k["g"] = [*k["g"], *(g for g in b["g"] if g in ("Boys Love", "Girls Love") and g not in k["g"])]
        k["th"] = [*b["th"], *k.get("th", [])]
        k.update({"dc": b["dc"] or k.get("dc"), "et": b["et"] or k["et"], "ap": b["ap"], "u": b["u"]})
    return par


def dates_chapitres(suivis, memo, anciennes, aujourdhui, minutes=MINUTES_MU):
    """Date du dernier chapitre. memo : {id MangaBaka: [chapitres, date ou "", MangaUpdates déjà demandé]}.
    Le nombre de chapitres a augmenté depuis hier : c'est une sortie. Avant d'en avoir vu une : MangaUpdates, une seule fois."""
    j, limite, appels, rates = aujourdhui.isoformat(), time.time() + minutes * 60, 0, 0
    for b in suivis:
        c = memo.setdefault(str(b["b"]), [b["dc"] or 0, "", 0])
        if (b["dc"] or 0) > c[0]:
            if c[0]:
                c[1] = max(c[1], min(b["maj"] or j, j))
            c[0] = b["dc"]
        if b["et"] == "fini" and b["fin"]:
            c[1] = max(c[1], b["fin"] if b["fin"] <= j else "")
            continue
        mu = next((i[2:] for i in b["ids"] if i[0] == "u"), None)
        if c[1] or c[2] or not mu:
            continue
        if mu in anciennes:
            c[1], c[2] = anciennes[mu][0], 1
            continue
        if time.time() > limite or rates > 5:   # le reste attend le prochain passage
            continue
        try:
            r = appel_mu("/releases/search", {"search": mu, "search_type": "series", "perpage": 5, "orderby": "date", "asc": "desc"})
            d = max((x["record"].get("release_date") or "" for x in (r or {}).get("results") or []), default="")
            c[1], c[2] = min(d, j), 1
            appels += 1
        except RuntimeError:
            rates += 1
    return appels, rates


def relier(t, idx, mb_noms, cat, veille, exclus={}):
    """(id de fiche ou None, confiance, autres ids) d'un titre du sheet. Un lien déjà trouvé ne bouge plus."""
    if t.get("lien"):
        return t["lien"], "manuel", []
    if veille and not t.get("x") and veille.get("confiance") in ("sur", "manuel") and veille.get("id") in cat:
        return veille["id"], veille["confiance"], []
    n = fs.norm(t.get("q") or t["t"])
    if t.get("x"):   # 18+ : webtoon coréen d'abord, puis le plus populaire
        c = sorted((i for i in dict.fromkeys(mb_noms.get(n, [])) if cat[i].get("x")), key=lambda i: cat[i]["ty"] != "manhwa")
        if n in exclus and (not c or exclus[n] < (cat[c[0]]["ty"] != "manhwa", cat[c[0]].get("rang") or 10 ** 9)):   # le sien est l'écarté, pas un homonyme moins lu
            return None, "exclu", []
        return (c[0], "sur", []) if c else (None, "introuvable", [])
    c = [i for i in dict.fromkeys([*idx.get(n, []), *mb_noms.get(n, [])]) if not cat[i].get("x") and (not t.get("ty") or cat[i]["ty"] in (t["ty"], "autre"))]
    if not c:
        return None, "introuvable", []
    return (c[0], "sur", []) if len(c) == 1 or (cat[c[0]]["v"] or 0) >= 5 * (cat[c[1]]["v"] or 1) else (c[0], "doute", c[1:3])


def lire_gz(doc, defaut):
    x = doc.get()
    try:
        return json.loads(gzip.decompress(x.to_dict()["gz"])) if x.exists else defaut
    except Exception:
        return defaut


def main():
    debut, aujourdhui = time.time(), dt.date.today()
    chrono = lambda: f"({(time.time() - debut) / 60:.1f} min)"
    db, listes = fs.connexion(), []
    for u in db.collection("utilisateurs").list_documents():
        c = u.collection("dig")
        d, e = c.document("manga_liste").get(), c.document("manga_etat").get()
        if d.exists:
            m = c.document("manga").get()
            liens = {f["cle"]: f for f in ((m.to_dict() or {}).get("fiches") or [])} if m.exists else {}
            listes.append((c, d.to_dict().get("titres") or [], (e.to_dict() or {}).get("series") or {} if e.exists else {}, liens))
    print(f"Connexion à Firestore réussie, {len(listes)} liste(s) de mangas")
    siens = {i for _, titres, etat, liens in listes for i in [*(f["id"] for f in liens.values() if f.get("id") and f.get("confiance") != "doute"), *etat, *(t["lien"] for t in titres if t.get("lien"))] if i[1:2] == ":"}
    lignes, robot = lire_mal(os.environ["MAL_CLIENT_ID"].strip()), db.collection("robot_dig")
    cat = {k["id"]: k for k in map(depuis_mal, lignes.values())}
    print(f"MyAnimeList : {len(cat)} mangas, manhwas et manhuas {chrono()}")
    exclus = {}
    mb = lire_mb(lignes_mangabaka(), siens, set(cat), exclus)   # en panne : tout s'arrête ici, les données de la veille restent
    par = completer(cat, mb, siens)
    m = mangakas(mb)
    robot.document("mangakas").set({"gz": fs.paquet(m)})
    print(f"Auteurs de mangas, pour le robot des livres : {len(m)}")
    print(f"Fiches : {len(cat)} dont {sum(k.get('src') == 'b' for k in cat.values())} hors MyAnimeList {chrono()}")
    pop = [i for i, b in sorted(par.items(), key=lambda x: x[1]["rang"]) if b["convenable"]][:POPULAIRES]
    x18 = [i for i, b in sorted(par.items(), key=lambda x: x[1]["rang"]) if b["x"]]
    bl = [i for i in x18 if "Boys Love" in cat[i]["g"]]
    pop18 = [i for i in x18 if i not in set(bl)][:POPULAIRES] + bl[:BL_MAX]
    memo, anciennes = lire_gz(robot.document("mb_chapitres"), {}), lire_gz(robot.document("mu_dates"), {})
    try:
        appels, rates = dates_chapitres([par[i] for i in dict.fromkeys([*pop, *(i for i in siens if i in par), *pop18])], memo, anciennes, aujourdhui)
    finally:   # même interrompu, ce qui a été lu sert demain
        robot.document("mb_chapitres").set({"gz": fs.paquet(memo)})
    for l in (pop, pop18):
        for i in l:
            cat[i]["w"] = FACTEUR - par[i]["rang"]
    for i, b in par.items():
        if str(b["b"]) in memo:
            cat[i]["de"] = memo[str(b["b"])][1]
    jours = lambda n: (aujourdhui - dt.timedelta(days=n)).isoformat()
    print("Populaires avec un chapitre récent :", ", ".join(f"{sum((cat[i].get('de') or '') >= jours(n) for i in pop)} en {n} j" for n in (7, 31, 92, 365)), f"sur {len(pop)} · 18+ : {sum((cat[i].get('de') or '') >= jours(31) for i in pop18)} en 31 j sur {len(pop18)} · {appels} dates demandées, {rates} raté(s) {chrono()}")
    j, depuis = aujourdhui.isoformat(), jours(NOUV_JOURS)
    meilleurs = sorted((k for k in cat.values() if (k["c"] or 0) >= SCORE_MIN and not k.get("src")), key=lambda k: -k["c"])[:MEILLEURS_MAX]
    nouveaux = [k for k in cat.values() if depuis <= (k.get("d") or "") <= j and (k["n"] or 0) >= NOUV_NOTE and k["v"] >= NOUV_VOTES]
    note18 = [cat[i] for i in x18 if cat[i]["c"] and i not in set(bl)]
    meilleurs18 = sorted((k for k in note18 if par[k["id"]]["sites"] >= 3), key=lambda k: -k["c"])[:600]
    nouveaux18 = [k for k in note18 if depuis <= (k.get("d") or "") <= j and k["n"] >= NOUV_NOTE]
    print(f"Meilleurs : {len(meilleurs)} · nouveaux : {len(nouveaux)} · 18+ : {len(x18)} titres dont {len(bl)} boys love, {len(meilleurs18)} meilleurs, {len(nouveaux18)} nouveaux, {len(exclus)} noms écartés")
    idx, noms = {}, {}
    for l in sorted(lignes.values(), key=lambda l: -(l.get("num_scoring_users") or 0)):
        for n in {fs.norm(t) for t in titres_mal(l)} - {""}:
            idx.setdefault(n, []).append(f"m:{l['id']}")
    for i, b in par.items():
        for n in b["noms"]:
            noms.setdefault(n, []).append(i)

    def court(k):
        k = {x: v for x, v in k.items() if v not in (None, "", [], 0)}
        if k.get("img", "").startswith(IMAGES):
            k["img"] = k["img"][len(IMAGES):]
        return k
    for c, titres, etat, liens in listes:
        veille = {k["id"]: k for k in [*lire_gz(c.document("manga_catalogue"), []), *lire_gz(c.document("manga18_catalogue"), [])]}
        for i in siens:   # un titre à lui qui disparaît des sources garde sa fiche d'hier
            if i not in cat and i in veille and not (veille[i].get("x") and fs.norm(veille[i]["t"]) in exclus):
                cat[i] = {"n": None, "v": 0, "c": None, "a": None, **veille[i]}
        comptes, sorties = {}, []
        for t in titres:
            i, conf, autres = relier(t, idx, noms, cat, liens.get(t["cle"]), exclus)
            comptes.setdefault(t.get("s"), {}).setdefault(conf, 0)
            comptes[t.get("s")][conf] += 1
            sorties.append({"cle": t["cle"], "confiance": conf, "id": i, "autres": autres})
        suivis = {f["id"] for f in sorties if f["id"]} | {a for f in sorties for a in f["autres"]} | {i for i, e in etat.items() if e.get("s") and e["s"] != "non"}
        maj, tri = int(time.time() * 1000), lambda k: (-k["v"], par[k["id"]]["rang"] if k["id"] in par else 10 ** 9)
        for nom, x, choix, populaires in (("manga", False, [*meilleurs, *nouveaux], pop), ("manga18", True, [*meilleurs18, *nouveaux18], pop18)):
            sel = {k["id"]: k for k in [*choix, *(cat[i] for i in populaires), *(cat[i] for i in suivis if i in cat and bool(cat[i].get("x")) == x)]}
            noms_th, par_th = {}, {}
            for k in sel.values():
                par_th[k["id"]] = [noms_th.setdefault(t, len(noms_th)) for t in k.get("th", [])]
            themes = fs.paquet({"noms": list(noms_th), "th": {i: x for i, x in par_th.items() if x}})
            l = [court({x: v for x, v in k.items() if x not in ("th", "rang")}) for k in sel.values()]
            gz = fs.paquet(l)
            if len(gz) > 1_000_000:   # limite d'un document Firestore : les résumés des titres qu'il ne suit pas partent d'abord
                l = [{x: v for x, v in k.items() if x != "r" or k["id"] in suivis} for k in l]
                gz = fs.paquet(l)
            index = fs.paquet([[k["id"], k["t"], k["a"], k["n"], k["v"], k.get("to"), k["ty"], 1 if k.get("src") else 0] for k in sorted(cat.values(), key=tri) if k["n"] and bool(k.get("x")) == x])
            c.document(nom + "_catalogue").set({"maj": maj, "gz": gz})
            c.document(nom + "_themes").set({"maj": maj, "gz": themes})
            alts, nb_alt = paquets_noms(cat, par, lignes, x)
            for p, a in enumerate(alts):
                c.document(f"{nom}_noms{p}").set({"maj": maj, "gz": a})
            c.document(nom + "_index").set({"maj": maj, "gz": index, "noms": len(alts)})   # noms : nombre de documents de titres alternatifs
            print(f"Titres alternatifs {nom} : {nb_alt} œuvres, {len(alts)} document(s), {sum(map(len, alts)) // 1024} Ko")
            tags, nb_t, nb_n = paquet_etiquettes(par, sorted(sel, key=lambda i: (i not in suivis, par[i]["rang"] if i in par else 10 ** 9)))
            c.document(nom + "_tags").set({"maj": maj, "gz": tags})
            print(f"Toutes les étiquettes {nom} : {nb_n} sur {nb_t} titres, {len(tags) // 1024} Ko")
            print(f"Catalogue {nom} : {len(l)} titres, dont {sum('src' in k for k in l)} hors MyAnimeList, notes Anime-Planet {sum('ap' in k for k in l)}, images {sum('img' in k for k in l)}, {len(gz) // 1024} Ko · étiquettes pour {len(par_th)} titres, {len(themes) // 1024} Ko · index {len(index) // 1024} Ko")
        c.document("manga").set({"maj": maj, "fiches": sorties, "mode": "mangabaka"})
        print("Liens :", json.dumps(comptes, ensure_ascii=False, sort_keys=True), f"· dernier chapitre connu pour {sum(bool(cat[i].get('dc')) for i in suivis if i in cat)} titres suivis sur {len(suivis)}")
    print(f"Terminé {chrono()}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # journal public : le type d'erreur seulement, le message peut contenir des données privées
        import traceback
        print(f"Échec : {type(e).__name__} ; lignes : {[(t.filename.split('/')[-1], t.lineno) for t in traceback.extract_tb(e.__traceback__) if 'fetch_' in t.filename]}")
        sys.exit(1)
