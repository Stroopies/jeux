"""Robot des mangas et webtoons (Dig). Reprend les outils de fetch_series.py et fetch_animes.py.

Lit   utilisateurs/{uid}/dig/manga_liste, manga_etat
Écrit utilisateurs/{uid}/dig/manga, manga_catalogue, manga_index
      robot_dig/mu_liens (quel titre MangaUpdates est quel titre MyAnimeList), robot_dig/mu_dates (date du dernier chapitre des populaires)
Sources : MyAnimeList (API officielle, secret MAL_CLIENT_ID) = notes, genres, images ; MangaUpdates (API publique) = dernier chapitre sorti et
titres les plus suivis de la semaine. Conditions de MangaUpdates : s'identifier, espacer les appels, garder les réponses, la citer, ne pas copier
la base, ne pas entraîner de modèle avec (ses genres et ses notes n'entrent donc pas dans les goûts).
Le dépôt et les journaux sont PUBLICS : on n'affiche que des comptes, jamais un titre, une note, un uid ni un extrait de clé.
"""
import datetime as dt, difflib, gzip, json, os, re, sys, time

import fetch_animes as fa
import fetch_series as fs

MU = "https://api.mangaupdates.com/v1"
AGENT_MU = {"User-Agent": "Dig/1.0 (+https://github.com/Stroopies/jeux)"}
PAUSE_MU = 1.0                        # la limite est de 2 recherches par seconde
CHAMPS = "alternative_titles,start_date,mean,num_scoring_users,media_type,num_chapters,genres,status,main_picture,nsfw,synopsis,authors{first_name,last_name}"
TYPES_MAL = {"manga": "manga", "one_shot": "manga", "manhwa": "manhwa", "manhua": "manhua", "oel": "autre"}
TYPES_MU = {"Manga": "manga", "Manhwa": "manhwa", "Manhua": "manhua"}
GENRES_MU = {"Sci-fi": "Sci-Fi", "School Life": "School", "Yaoi": "Boys Love", "Shounen Ai": "Boys Love", "Yuri": "Girls Love", "Shoujo Ai": "Girls Love"}   # noms de MyAnimeList
HORS_MU = {"Novel", "Artbook", "Doujinshi", "Drama CD"}
ADULTE = {"Hentai", "Erotica"}
POIDS = 5000                          # votes fictifs à 7
SCORE_MIN, MEILLEURS_MAX = 7.5, 1000
NOUV_NOTE, NOUV_VOTES, NOUV_JOURS = 7.0, 150, 365
TOTAL = 12000                         # titres MyAnimeList lus, des plus suivis aux moins suivis
PAGES_POPULAIRES = 12                 # pages de 50 titres, romans compris
IMAGES = "https://cdn.myanimelist.net/images/manga/"
FACTEUR = 10000                       # popularité : 10 000 moins le rang de la semaine

FICHES_MU = {}                        # fiches courtes déjà reçues, {id: fiche}


def appel_mu(chemin, corps=None):
    """Appel MangaUpdates (GET, ou POST avec corps). None si 404 ; exception en cas de panne."""
    import requests
    code = ""
    for essai in range(4):
        time.sleep(PAUSE_MU)
        attente = 5 * (essai + 1)
        try:
            r = requests.request("POST" if corps else "GET", MU + chemin, json=corps, timeout=40, headers=AGENT_MU)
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


def score(note, votes):
    return round((votes * (note or 0) + POIDS * 7) / (votes + POIDS), 2)


def titres_mal(l):
    a = l.get("alternative_titles") or {}
    return [t for t in (l["title"], a.get("en"), *(a.get("synonyms") or [])) if t]


def index_mal(lignes):
    """{titre normalisé: [id MyAnimeList]}, le plus lu d'abord"""
    idx = {}
    for l in sorted(lignes.values(), key=lambda l: -(l.get("num_scoring_users") or 0)):
        for c in {fs.norm(t) for t in titres_mal(l)} - {""}:
            idx.setdefault(c, []).append(l["id"])
    return idx


def depuis_mal(l):
    a, d = l.get("alternative_titles") or {}, l.get("start_date") or ""
    t, img = a.get("en") or l["title"], ((l.get("main_picture") or {}).get("medium") or "")
    fini = l.get("status") == "finished"
    texte = re.sub(r"\s*\[Written by MAL Rewrite\]\s*", "", l.get("synopsis") or "").strip()
    noms = [" ".join(x for x in ((o.get("node") or {}).get("first_name"), (o.get("node") or {}).get("last_name")) if x) for o in l.get("authors") or []]
    genres = [g["name"] for g in l.get("genres") or []]
    return {"id": f"m:{l['id']}", "t": t, "to": l["title"] if l["title"] != t else None, "a": int(d[:4]) if d[:4].isdigit() else None, "d": d, "ty": TYPES_MAL[l["media_type"]], "g": genres,
            "n": l.get("mean"), "v": l.get("num_scoring_users") or 0, "c": score(l.get("mean"), l.get("num_scoring_users") or 0) if l.get("mean") else None,
            "ch": l.get("num_chapters") if fini else None, "et": "fini" if fini else "pause" if l.get("status") == "on_hiatus" else "cours", "img": img,
            "r": texte[:260].rsplit(" ", 1)[0] + "…" if len(texte) > 260 else texte, "th": [g.lower() for g in genres] + ["@" + n for n in noms if n]}


def genres_mu(m):
    """Pour filtrer et masquer seulement, jamais pour les goûts."""
    return list(dict.fromkeys(GENRES_MU.get(g.get("genre"), g.get("genre")) for g in m.get("genres") or [] if g.get("genre")))


def etat_mu(m):
    """D'après le texte « 96 Chapters (Complete) ». `completed` ne veut dire que « entièrement traduit »."""
    t = m.get("status") or ""
    return "fini" if re.search(r"complete", t, re.I) and not re.search(r"ongoing|hiatus", t, re.I) else "cours"


def depuis_mu(m):
    """Titre absent de MyAnimeList (webtoon occidental, surtout). Ni goûts ni note prévue : la fiche n'a pas de thèmes."""
    a, n, v = str(m.get("year") or "")[:4], m.get("bayesian_rating"), m.get("rating_votes") or 0
    return {"id": f"u:{m['series_id']}", "t": m["title"], "a": int(a) if a.isdigit() else None, "ty": TYPES_MU.get(m.get("type"), "autre"), "g": genres_mu(m), "n": round(n, 2) if n else None, "v": v, "c": round(n, 2) if n else None,
            "et": etat_mu(m), "img": ((m.get("image") or {}).get("url") or {}).get("thumb")}


def dernier_sorti(m, lu):
    """Dernier chapitre sorti. MangaUpdates repart parfois de 1 à chaque saison : si son numéro est sous le chapitre lu, on cherche le plus grand des sorties récentes."""
    d = m.get("latest_chapter") or 0
    if d and d >= (lu or 0):
        return d
    r = appel_mu("/releases/search", {"search": str(m["series_id"]), "search_type": "series", "perpage": 100, "orderby": "date", "asc": "desc"})
    nums = [int(n) for x in (r or {}).get("results") or [] for n in re.findall(r"\d+", re.sub(r"\.\d+", "", (x.get("record") or {}).get("chapter") or ""))]
    return max([d, *(n for n in nums if n < 3000)])


def dates_sorties(pop, memo, aujourdhui):
    """Date du dernier chapitre de chaque populaire. memo : {id MangaUpdates: [date, dernier chapitre, jour de lecture]}.
    On ne redemande que si un chapitre est sorti depuis, ou après 14 jours. Renvoie le nombre d'appels ratés."""
    j, vieux, rates = aujourdhui.isoformat(), (aujourdhui - dt.timedelta(days=14)).isoformat(), 0
    for _, m in pop.values():
        u, n = str(m["series_id"]), m.get("latest_chapter") or 0
        if u in memo and memo[u][1] == n and memo[u][2] > vieux:
            continue
        try:
            r = appel_mu("/releases/search", {"search": u, "search_type": "series", "perpage": 5, "orderby": "date", "asc": "desc"})
            d = max((x["record"].get("release_date") or "" for x in (r or {}).get("results") or []), default="")
            memo[u] = [d if d <= j else j, n, j]
        except RuntimeError:
            rates += 1
            if rates > 5:   # en panne : on garde les dates connues
                break
    return rates


def comics(d):
    return [r for r in (d or {}).get("results") or [] if (r.get("record") or {}).get("type") not in HORS_MU]


def meilleur(titre, resultats):
    """(résultat le plus ressemblant, 'sur' | 'doute' | None, autres). Compare au titre qui a répondu : MangaUpdates connaît tous les noms d'une œuvre."""
    cible, notes = fs.norm(titre), []
    for r in resultats:
        s = max(difflib.SequenceMatcher(None, cible, fs.norm(t)).ratio() for t in (r.get("hit_title") or "", r["record"]["title"]))
        notes.append((s, r["record"].get("rating_votes") or 0, r["record"]))
    notes.sort(key=lambda x: (-(x[0] >= 0.97), -x[1] if x[0] >= 0.97 else -x[0]))
    if not notes:
        return None, None, []
    return notes[0][2], "sur" if notes[0][0] >= 0.88 else "doute", [x[2] for x in notes[1:3]]


class MangaUpdates:
    """Correspondance avec MyAnimeList, gardée d'un jour à l'autre pour ne pas redemander."""

    def __init__(self, idx, lignes, memo):
        if memo.get("_n") != TOTAL:   # plus de titres lus sur MyAnimeList qu'avant : les absents sont à rechercher de nouveau
            memo = {u: m for u, m in memo.items() if m and u != "_n"} | {"_n": TOTAL}
        self.idx, self.lignes, self.memo, self.fiches = idx, lignes, memo, {}   # memo : {id MangaUpdates: id MyAnimeList ou 0}
        self.vers_mu = {m: int(u) for u, m in memo.items() if m and u != "_n"}

    def fiche(self, u):
        if u not in self.fiches:
            self.fiches[u] = appel_mu(f"/series/{u}")
        return self.fiches[u]

    def candidat(self, titres, type_mu, annee):
        ty = TYPES_MU.get(type_mu)
        for t in titres:
            for i in self.idx.get(fs.norm(t), ()):
                l = self.lignes[i]
                a = str(l.get("start_date") or "")[:4]
                if annee and a.isdigit() and abs(int(a) - annee) > 2 or ty and TYPES_MAL[l["media_type"]] != ty:
                    continue
                return i
        return 0

    def mal(self, rec):
        """Id MyAnimeList d'un titre MangaUpdates, 0 si absent"""
        u = str(rec["series_id"])
        if u not in self.memo:
            a = str(rec.get("year") or "")[:4]
            a = int(a) if a.isdigit() else None
            i = self.candidat([rec["title"]], rec.get("type"), a)
            if not i:   # tous les autres noms de l'œuvre
                f = self.fiche(rec["series_id"]) or {}
                i = self.candidat([x["title"] for x in f.get("associated") or []], rec.get("type"), a)
            self.memo[u] = i
            if i:
                self.vers_mu.setdefault(i, rec["series_id"])
        return self.memo[u]

    def de_mal(self, i):
        """Id MangaUpdates d'un titre MyAnimeList, ou None"""
        if i not in self.vers_mu:
            l = self.lignes[i]
            for t in dict.fromkeys(titres_mal(l)[:2]):
                r, conf, _ = meilleur(t, [r for r in comics(appel_mu("/series/search", {"search": t, "perpage": 10})) if TYPES_MU.get(r["record"].get("type"), "autre") == TYPES_MAL[l["media_type"]]])
                if conf == "sur" and self.mal(r) in (0, i):
                    self.vers_mu[i] = r["series_id"]
                    self.memo[str(r["series_id"])] = i
                    break
        return self.vers_mu.get(i)


def populaires(mu):
    """{id: (rang de la semaine, fiche MangaUpdates)}"""
    out, rang = {}, 0
    for p in range(1, PAGES_POPULAIRES + 1):
        for r in comics(appel_mu("/series/search", {"orderby": "week_pos", "perpage": 50, "page": p})):
            m = r["record"]
            if {g.get("genre") for g in m.get("genres") or []} & {"Hentai", "Adult"}:
                continue
            rang += 1
            i = mu.mal(m)
            out.setdefault(f"m:{i}" if i else f"u:{m['series_id']}", (rang, m))
    return out


def relier(t, idx, lignes, mu):
    """(id 'm:…' ou 'u:…' ou None, confiance, autres ids) d'un titre du sheet"""
    if t.get("lien"):
        return t["lien"], "manuel", []
    titre = t.get("q") or t["t"]
    c = [i for i in idx.get(fs.norm(titre), ()) if not t.get("ty") or TYPES_MAL[lignes[i]["media_type"]] == t["ty"]]
    v = lambda i: lignes[i].get("num_scoring_users") or 0
    if c and (len(c) == 1 or v(c[0]) >= 5 * v(c[1])):
        return f"m:{c[0]}", "sur", []
    r, conf, autres = meilleur(titre, [r for r in comics(appel_mu("/series/search", {"search": titre, "perpage": 10})) if not t.get("ty") or TYPES_MU.get(r["record"].get("type"), "autre") in (t["ty"], "autre")])
    if not r:
        return (f"m:{c[0]}", "doute", [f"m:{i}" for i in c[1:3]]) if c else (None, "introuvable", [])
    nom = lambda m: f"m:{i}" if (i := mu.mal(m)) else f"u:{m['series_id']}"
    for m in [r, *autres]:
        FICHES_MU[m["series_id"]] = m
    return nom(r), conf, [nom(m) for m in autres]


def main():
    debut, aujourdhui = time.time(), dt.date.today()
    chrono = lambda: f"({(time.time() - debut) / 60:.1f} min)"
    db, listes = fs.connexion(), []
    for u in db.collection("utilisateurs").list_documents():
        c = u.collection("dig")
        d, e = c.document("manga_liste").get(), c.document("manga_etat").get()
        if d.exists:
            listes.append((c, d.to_dict().get("titres") or [], (e.to_dict() or {}).get("series") or {} if e.exists else {}))
    print(f"Connexion à Firestore réussie, {len(listes)} liste(s) de mangas")
    lignes = lire_mal(os.environ["MAL_CLIENT_ID"].strip())
    cat = {k["id"]: k for k in map(depuis_mal, lignes.values())}
    idx, robot = index_mal(lignes), db.collection("robot_dig")
    d = robot.document("mu_liens").get()
    mu = MangaUpdates(idx, lignes, json.loads(gzip.decompress(d.to_dict()["gz"])) if d.exists else {})
    print(f"MyAnimeList : {len(cat)} mangas, manhwas et manhuas {chrono()}")
    pop = {}
    try:
        pop = populaires(mu)
    except Exception as e:   # panne non bloquante : popularité de la veille
        print("Populaires en panne :", type(e).__name__, str(e)[:40] if isinstance(e, RuntimeError) else "")
    print(f"MangaUpdates : {len(pop)} titres suivis cette semaine, dont {sum(i[0] == 'm' for i in pop)} reliés à MyAnimeList {chrono()}")
    for i, (_, m) in pop.items():
        FICHES_MU[m["series_id"]] = m
        cat.setdefault(i, depuis_mu(m))
    dates = {}
    try:
        x = robot.document("mu_dates").get()
        dates = json.loads(gzip.decompress(x.to_dict()["gz"])) if x.exists else {}
        manques = dates_sorties(pop, dates, aujourdhui)
        robot.document("mu_dates").set({"gz": fs.paquet(dates)})
        jours = lambda n: (aujourdhui - dt.timedelta(days=n)).isoformat()
        de = [dates.get(str(m["series_id"]), [""])[0] for _, m in pop.values()]
        print("Populaires avec un chapitre récent :", ", ".join(f"{sum(d >= jours(n) for d in de)} en {n} j" for n in (7, 31, 92, 365)), f"· {manques} raté(s) {chrono()}")
    except Exception as e:   # panne non bloquante
        print("Dates des chapitres en panne :", type(e).__name__)
    j, depuis = aujourdhui.isoformat(), (aujourdhui - dt.timedelta(days=NOUV_JOURS)).isoformat()
    meilleurs = sorted((k for k in cat.values() if (k["c"] or 0) >= SCORE_MIN and k["id"][0] == "m"), key=lambda k: -k["c"])[:MEILLEURS_MAX]
    nouveaux = [k for k in cat.values() if depuis <= (k.get("d") or "") <= j and (k["n"] or 0) >= NOUV_NOTE and k["v"] >= NOUV_VOTES]
    print(f"Meilleurs : {len(meilleurs)} · nouveaux : {len(nouveaux)}")
    rates = 0
    try:
        for c, titres, etat in listes:
            try:
                veille = {k["id"]: k for k in json.loads(gzip.decompress(c.document("manga_catalogue").get().to_dict()["gz"]))}
            except Exception:
                veille = {}
            comptes, sorties = {}, []
            for t in titres:
                try:
                    i, conf, autres = relier(t, idx, lignes, mu)
                except RuntimeError:
                    i, conf, autres = None, "introuvable", []
                    rates += 1
                comptes.setdefault(t.get("s"), {}).setdefault(conf, 0)
                comptes[t.get("s")][conf] += 1
                sorties.append({"cle": t["cle"], "confiance": conf, "id": i, "autres": autres})
            siens = {f["id"] for f in sorties if f["id"]} | {a for f in sorties for a in f["autres"]} | {i for i, e in etat.items() if e.get("s") and e["s"] != "non"}
            for i in siens:   # hors de MyAnimeList
                if i not in cat and i[0] == "u":
                    try:
                        m = FICHES_MU.get(int(i[2:])) or mu.fiche(int(i[2:]))
                        if m:
                            cat[i] = depuis_mu(m)
                    except RuntimeError:
                        rates += 1
                    if i not in cat and i in veille:
                        cat[i] = veille[i]
            lus, chap = 0, {f["id"]: t.get("ch") for f, t in zip(sorties, titres)} | {i: e["ch"] for i, e in etat.items() if e.get("ch")}
            for i in sorted(siens):   # dernier chapitre sorti de tout ce qu'il suit
                if i not in cat:
                    continue
                try:
                    u = int(i[2:]) if i[0] == "u" else mu.de_mal(int(i[2:]))
                    m = u and mu.fiche(u)
                    sorti = m and dernier_sorti(m, chap.get(i))
                except RuntimeError:
                    m, rates = None, rates + 1
                if m:
                    cat[i].update({"dc": sorti, "mu": m.get("url")})
                    if i[0] == "u":
                        cat[i]["et"] = etat_mu(m)
                    lus += bool(sorti)
                elif i in veille:
                    cat[i].update({x: veille[i][x] for x in ("dc", "mu") if x in veille[i]})
            for i, (r, m) in pop.items():
                cat[i]["w"] = FACTEUR - r
                cat[i]["de"] = dates.get(str(m["series_id"]), [None])[0]
                cat[i]["dc"] = max(cat[i].get("dc") or 0, m.get("latest_chapter") or 0)
                cat[i].setdefault("mu", m.get("url"))
                cat[i]["g"] = [*cat[i]["g"], *(g for g in genres_mu(m) if g in ("Boys Love", "Girls Love") and g not in cat[i]["g"])]   # parfois absent de MyAnimeList
            if not pop:
                for i, k in veille.items():
                    if k.get("w"):
                        cat.setdefault(i, k).update({"w": k["w"], "de": k.get("de")})
            sel = {k["id"]: k for k in [*meilleurs, *nouveaux, *(cat[i] for i in (pop or [i for i, k in veille.items() if k.get("w")])), *(cat[i] for i in siens if i in cat)]}
            def court(k):
                k = {x: v for x, v in k.items() if v not in (None, "", [], 0)}
                if k.get("img", "").startswith(IMAGES):
                    k["img"] = k["img"][len(IMAGES):]
                return k
            l = [court(k) for k in sel.values()]
            gz = fs.paquet(l)
            if len(gz) > 1_000_000:   # limite d'un document Firestore : les résumés des titres qu'il ne suit pas partent d'abord
                l = [{x: v for x, v in k.items() if x != "r" or k["id"] in siens} for k in l]
                gz = fs.paquet(l)
            index, maj = fs.paquet([[k["id"], k["t"], k["a"], k["n"], k["v"], k.get("to"), k["ty"]] for k in sorted(cat.values(), key=lambda k: -k["v"]) if k["n"]]), int(time.time() * 1000)
            c.document("manga_catalogue").set({"maj": maj, "gz": gz})
            c.document("manga_index").set({"maj": maj, "gz": index})
            c.document("manga").set({"maj": maj, "fiches": sorties, "mode": "mangaupdates" if pop else "veille"})
            print("Liens :", json.dumps(comptes, ensure_ascii=False, sort_keys=True), f"· dernier chapitre connu pour {lus} titres suivis sur {len(siens)}")
            print(f"Catalogue : {len(l)} titres, dont {sum(k['id'][0] == 'u' for k in l)} hors MyAnimeList, images {sum('img' in k for k in l)}, {len(gz) // 1024} Ko · index {len(index) // 1024} Ko · {rates} appel(s) raté(s)")
    finally:   # même interrompu, ce qui a été relié sert demain
        robot.document("mu_liens").set({"gz": fs.paquet(mu.memo)})
    print(f"Terminé {chrono()}")
    return 1 if rates > 20 else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # journal public : le type d'erreur seulement, le message peut contenir des données privées
        import traceback
        print(f"Échec : {type(e).__name__} ; lignes : {[(t.filename.split('/')[-1], t.lineno) for t in traceback.extract_tb(e.__traceback__) if 'fetch_' in t.filename]}")
        sys.exit(1)
