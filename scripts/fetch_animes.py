"""Robot des animés (Dig) : tout le dessin animé en série, japonais ou non, et tous les films présents sur MyAnimeList.
Une œuvre = une fiche, avec ses saisons et ses films dans l'ordre (liens « suite » de MyAnimeList). Reprend les outils de fetch_series.py et fetch_films.py.

Lit   utilisateurs/{uid}/dig/anime_liste, anime_etat
Écrit utilisateurs/{uid}/dig/anime, anime_catalogue, anime_index
      robot_dig/mal_liens (liens entre saisons), robot_dig/mal_films (films IMDb présents sur MyAnimeList, que le robot des films écarte)
Notes : IMDb (« Information courtesy of IMDb. Used with permission. »), et MyAnimeList (API officielle) si le secret MAL_CLIENT_ID existe.
Le dépôt et les journaux sont PUBLICS : on n'affiche que des comptes, jamais un titre, une note, un uid ni un extrait de clé.
"""
import datetime as dt, gzip, heapq, json, os, re, sys, time

import fetch_films as ff
import fetch_series as fs

SCORE_MIN, MEILLEURS_MAX = 7.5, 1000
NOUV_NOTE, NOUV_VOTES, NOUV_JOURS = 7.0, 150, 365
MOMENT_MAX, VUES_CANDIDATS = 220, 2800
POIDS_MAL = 20000                     # votes fictifs à 7
FILM_NOTE, FILM_VOTES = 7.0, 8000     # films MyAnimeList à montrer
MINUTES_LIENS = 22                    # temps donné chaque jour à la lecture des liens entre saisons ; le reste attend le lendemain
CHAMPS = "alternative_titles,start_date,start_season,mean,num_scoring_users,media_type,num_episodes,genres,status,main_picture,average_episode_duration"
FORMATS = {"tv", "ona", "movie", "tv_special"}   # OVA, clips et bonus ne comptent pas comme une étape
# Liens faits à la main {id IMDb: ids MyAnimeList} : une série IMDb dont les parties ont chacune leur titre sur MyAnimeList
MAL_MANUEL = {"tt2359704": {14719, 20899, 26055, 31933, 37991, 48661}}   # JoJo, parties 1 à 6
SAISON = re.compile(r"\b(the )?(final season|season \d+|\d+(st|nd|rd|th) season|part \d+|cour \d+|s\d+|[ivx]{2,4}|\d)\b.*$", re.I)


def base_titre(t):
    """« Jujutsu Kaisen 2nd Season » et « Jujutsu Kaisen » : même œuvre."""
    t = re.sub(r"\s*\((tv|\d{4})\)", "", t or "", flags=re.I)   # « Titre (TV) », « Titre (2012) »
    return fs.norm(SAISON.sub("", t).strip(" :-–")) or fs.norm(t)


def appel_mal(cle, url, params):
    import requests
    code = ""
    for essai in range(4):
        try:
            r = requests.get("https://api.myanimelist.net/v2" + url, timeout=45, headers={"X-MAL-CLIENT-ID": cle, **fs.AGENT}, params=params)
            if r.status_code == 200:
                return r.json()
            if r.status_code == 404:
                return None
            code = r.status_code
        except requests.RequestException as e:   # serveur lent : on réessaie
            code = type(e).__name__
        time.sleep(5 * (essai + 1))
    raise RuntimeError(f"MyAnimeList {code}")


def lire_mal(cle, total=7000, pas=100):
    """{id: animé} des 7 000 plus suivis de MyAnimeList, une entrée par saison ou film (API officielle v2). Petites pages : les grandes expirent."""
    out, rates = {}, 0
    for p in range(0, total, pas):
        try:
            d = appel_mal(cle, "/anime/ranking", {"ranking_type": "bypopularity", "limit": pas, "offset": p, "fields": CHAMPS})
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
    return out


class Liens:
    """Liens entre saisons, films et suites. MyAnimeList ne les donne qu'animé par animé : ils sont gardés d'un jour à l'autre."""
    def __init__(self, cle, lignes, memo, minutes=MINUTES_LIENS):
        self.cle, self.lignes, self.memo, self.fin = cle, lignes, memo, time.time() + 60 * minutes
        self.jour, self.lus, self.manques, self.rates = dt.date.today(), 0, 0, 0

    def de(self, i):
        m = self.memo.get(str(i))
        if m and len(m) > 2 and i not in self.lignes:
            self.lignes[i] = m[2]
        fini = (self.lignes.get(i) or {}).get("status") == "finished_airing"
        if m and (self.jour - dt.date.fromisoformat(m[0])).days < (45 if fini else 7) + i % 10:   # étalé, pour ne pas tout relire le même jour
            return m[1]
        if time.time() > self.fin or self.rates > 15:
            self.manques += 1
            return m[1] if m else []
        try:
            d = appel_mal(self.cle, f"/anime/{i}", {"fields": CHAMPS + ",related_anime"}) or {}
        except RuntimeError:
            self.rates += 1
            return m[1] if m else []
        time.sleep(0.35)
        self.lus += 1
        l = [[x["node"]["id"], x["relation_type"]] for x in d.pop("related_anime", [])]
        hors_liste = i not in self.lignes
        if d.get("id"):
            self.lignes[i] = d
        self.memo[str(i)] = [self.jour.isoformat(), l] + ([d] if hors_liste and d.get("id") else [])
        return l


def graines(lignes, sel, wikidata):
    """{œuvre IMDb: ids MyAnimeList reconnus directement}, d'après Wikidata, les liens manuels, ou le titre sans la saison et l'année."""
    par_titre, out = {}, {}
    for l in lignes.values():
        if l.get("media_type") in ("tv", "ona", "tv_special"):
            for t in {base_titre(l["title"]), base_titre((l.get("alternative_titles") or {}).get("en"))} - {""}:
                par_titre.setdefault(t, []).append(l)
    for i, s in sel.items():
        c = {m for m in wikidata.get(i, set()) | MAL_MANUEL.get(i, set()) if m in lignes}
        for t in {base_titre(s["titre"]), base_titre(s["original"])}:
            for l in par_titre.get(t, []):
                a = (l.get("start_season") or {}).get("year")
                if a and s["annee"] and s["annee"] - 1 <= a <= (s["fin"] or 9999):
                    c.add(l["id"])
        if c:
            out[i] = c
    return out


def chaines(g, liens, siens=(), suivre=None):
    """Range chaque saison et chaque film sous une seule œuvre : {œuvre: ids}, et les films à part (histoires parallèles, résumés) : {œuvre: ids}.
    Les siennes d'abord (le temps de lecture est compté), puis l'ordre de `g`. Les « suites » passent avant les « précédents » :
    la partie 3 d'une saison va à l'œuvre qui la précède, pas à celle qui la suit. `suivre` : œuvres dont on lit les liens (toutes si absent)."""
    proprio, a_part, tas, n, resumes = {}, {}, [], 0, set()
    for rang, (o, ids) in enumerate(g.items()):
        for i in sorted(ids):
            if i not in proprio:
                proprio[i] = o
                if suivre is None or o in suivre:
                    heapq.heappush(tas, (o not in siens, 0, rang, n, i, o, True))
                    n += 1
    while tas:
        autre, _, rang, _, i, o, graine = heapq.heappop(tas)
        if not graine:
            if i in proprio:
                continue
            proprio[i] = o
        for r, t in liens.de(i):
            if t == "full_story":
                resumes.add(i)
            elif t == "summary":
                resumes.add(r)
            if t in ("sequel", "prequel"):
                if r not in proprio:
                    heapq.heappush(tas, (autre, int(t == "prequel"), rang, n, r, o, False))
                    n += 1
            elif t in ("side_story", "spin_off", "other", "full_story", "summary") and (liens.lignes.get(r) or {}).get("media_type") == "movie":
                a_part.setdefault(r, o)
    par, films, departs = {}, {}, {i for ids in g.values() for i in ids}
    for i, o in proprio.items():
        if i in resumes and i not in departs and (liens.lignes.get(i) or {}).get("media_type") == "movie":   # film résumé glissé entre deux saisons
            films.setdefault(o, []).append(i)
            continue
        par.setdefault(o, []).append(i)
    for i, o in a_part.items():
        if i not in proprio:
            films.setdefault(o, []).append(i)
    return par, films


def numeros(titre):
    """(saison, partie) lues dans le titre, None si absentes."""
    t = titre or ""
    m = re.search(r"season (\d+)|(\d+)(?:st|nd|rd|th) season|\bS(\d+)\b", t, re.I)
    s = int(next(x for x in m.groups() if x)) if m else None
    if not s and (m := re.search(r"\s(II|III|IV|V|VI)(?=\s|:|$)", t)):
        s = {"II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6}[m.group(1)]
    if not s and (m := re.search(r"(?<!part)(?<!cour)\s([2-9])(?=:|$)", t, re.I)):
        s = int(m.group(1))
    m = re.search(r"(?:part|cour) (\d+)(?!\s*:|\d)|(\d)(?:nd|rd|th) (?:cour|part)", t, re.I)
    return s, int(next(x for x in m.groups() if x)) if m else None


RESUME = re.compile(r"\brecaps?\b|\bcompilation\b|\bsoushuuhen\b", re.I)


def bonus(l):
    """Mini-épisodes, journaux, épisode spécial isolé : pas une étape."""
    n, d, t = l.get("num_episodes") or 0, l.get("average_episode_duration") or 0, l.get("media_type")
    return t != "movie" and (0 < d < 900 or t == "ona" and 0 < n <= 3 or t == "tv_special" and n == 1)


def etapes(ids, films, lignes):
    """Saisons et films d'une œuvre, dans l'ordre de sortie :
    [id, titre, type ('s' saison, 'f' film), saison, partie, date, note, votes, image, épisodes, à part ?]"""
    def ligne(i, part):
        l = lignes[i]
        en = (l.get("alternative_titles") or {}).get("en") or l["title"]
        img = ((l.get("main_picture") or {}).get("medium") or "").replace("https://cdn.myanimelist.net/images/anime/", "")
        return [i, en, "f" if l.get("media_type") == "movie" else "s", None, None, l.get("start_date"), l.get("mean"), l.get("num_scoring_users") or 0, img, l.get("num_episodes") or 0, 1 if part else 0]
    if any(i in lignes and lignes[i].get("media_type") in FORMATS and not bonus(lignes[i]) for i in ids):
        ids = [i for i in ids if i in lignes and not bonus(lignes[i])]
    out = [ligne(i, False) for i in ids if (lignes.get(i) or {}).get("media_type") in FORMATS and not RESUME.search(lignes[i]["title"])] + [ligne(i, True) for i in films if i in lignes]
    out.sort(key=lambda e: (e[5] or "9999", e[0]))
    n, finale = 0, 0
    for e in out:
        if e[2] == "s" and not e[10]:
            l = lignes[e[0]]
            lus = [numeros(t) for t in (e[1], l["title"])]
            s, p = next((a for a, _ in lus if a), None), next((b for _, b in lus if b), None)
            if "final season" in e[1].lower() or "final season" in l["title"].lower():   # la « saison finale » en plusieurs morceaux reste une saison
                finale += 1
                if finale > 1:
                    e[3], e[4] = n, finale
                    continue
            n = s if s and n <= s <= n + 2 else max(n, 1) if p and p > 1 else n + 1
            e[3], e[4] = n, p
    return out


def note_restante(et, aujourdhui):
    """Note des étapes à voir : chacune compte moitié moins que la précédente. (note, votes de la première) ou None"""
    l = [e for e in et if not e[10] and e[6]]
    if not l:
        return None
    return round(sum(e[6] / 2 ** k for k, e in enumerate(l)) / sum(1 / 2 ** k for k in range(len(l))), 2), l[0][7]


def score(note, votes, mal=None):
    """Note MyAnimeList si elle existe (choix de Gaylor), sinon IMDb, tirée vers 7 quand il y a peu de votes."""
    if mal:
        return round((mal[1] * mal[0] + POIDS_MAL * 7) / (mal[1] + POIDS_MAL), 2)
    return round((votes * (note or 0) + 2000 * 7) / (votes + 2000), 2)


def oeuvre_film(l, imdb):
    """Un film MyAnimeList sans série : sa fiche IMDb si elle est connue, sinon une fiche faite de MyAnimeList."""
    en = (l.get("alternative_titles") or {}).get("en") or l["title"]
    d = {"titre": en, "original": l["title"], "annee": int(l["start_date"][:4]) if l.get("start_date") else None, "fin": None, "mini": False, "film": True, "note": None, "votes": 0,
         "genres": ["Animation"] + [x["name"] for x in l.get("genres") or [] if x["name"] in ("Action", "Adventure", "Comedy", "Drama", "Fantasy", "Horror", "Mystery", "Romance", "Sci-Fi")],
         "duree": round((l.get("average_episode_duration") or 0) / 60) or None}
    return {**d, "id": f"mal:{l['id']}", **({**imdb, "fin": None, "mini": False, "film": True} if imdb else {})}


def choisir(cat, fiches, moment, aujourdhui, derniers, mal, debuts):
    j, depuis = aujourdhui.isoformat(), (aujourdhui - dt.timedelta(days=NOUV_JOURS)).isoformat()
    c = lambda s: score(s["note"], s["votes"], mal.get(s["id"]))
    m = sorted((s for s in cat.values() if c(s) >= SCORE_MIN), key=lambda s: -c(s))[:MEILLEURS_MAX]
    d = lambda s: debuts.get(s["id"]) or (fiches.get(s["id"]) or {}).get("debut") or ""
    n = [s for s in cat.values() if depuis <= d(s) <= j and ((s["note"] or 0) >= NOUV_NOTE and s["votes"] >= NOUV_VOTES or mal.get(s["id"], (0, 0))[0] >= NOUV_NOTE and mal[s["id"]][1] >= 3000)]
    p = sorted((s for s in cat.values() if s["id"] in moment and (s.get("film") or d(s) <= j)), key=lambda s: -moment[s["id"]])
    return m, n, p[:MOMENT_MAX] + [s for s in p[MOMENT_MAX:] if derniers.get(s["id"], "") >= depuis]


def compact(s, f, ep, moment, dernier, themes, mal, et=(), info=None, fin=None):
    k = fs.compact({**s, "note": s["note"] or 0}, f, ep, moment, dernier, themes, fin)
    info = info or {}
    if mal or s["votes"] >= 100:
        k["c"] = score(s["note"], s["votes"], mal)
    else:
        k.pop("c", None)   # trop neuf : pas de score plutôt qu'un score moyen inventé
    if mal:
        k["mn"], k["mv"] = mal
    if et:
        k["se"] = [list(e) for e in et]
        k.pop("sn", None)
        if not k.get("img") and et[0][8]:
            k["img"] = "https://cdn.myanimelist.net/images/anime/" + et[0][8]
        k.setdefault("l", "Japanese")
    if s.get("film"):
        k.update({c: v for c, v in {"fi": 1, "du": s.get("duree"), "tf": info.get("titre_fr") if info.get("titre_fr") != s["titre"] else None, "r": info.get("resume"), "rl": info.get("resume_langue"), "l": info.get("langue") or "Japanese",
                                     "d": et[0][5] if et else None}.items() if v})
    return k


GENRES_MAL = {}


def lire_oeuvres(cle, appel_wiki, cat, cat_films, siens, robot):
    """(étapes par œuvre, films à ajouter au catalogue, films IMDb à retirer de l'onglet Films)"""
    lignes = lire_mal(cle)
    d = robot.document("mal_liens").get()
    liens = Liens(cle, lignes, json.loads(gzip.decompress(d.to_dict()["gz"])) if d.exists else {})
    par_imdb, par_mal = {}, {}
    for l in ff.requete(appel_wiki, "SELECT ?i ?t WHERE { ?s wdt:P4086 ?t ; wdt:P345 ?i . }"):
        if l["t"].isdigit() and l["i"].startswith("tt"):
            par_imdb.setdefault(l["i"], set()).add(int(l["t"]))
            par_mal.setdefault(int(l["t"]), set()).add(l["i"])
    try:
        # Séries : les siennes d'abord, puis les plus connues, tant qu'il reste du temps
        g = graines(lignes, cat, par_imdb)
        g = {i: g[i] for i in sorted(g, key=lambda i: (i not in siens, -cat[i]["votes"]))}
        an = dt.date.today().year   # inutile de lire les liens d'œuvres que Dig ne montrera pas
        suivre = {i for i, ids in g.items() if i in siens or (cat[i]["annee"] or 0) >= an - 1 or any((lignes[m].get("mean") or 0) >= 7.4 for m in ids)}
        par, a_part = chaines(g, liens, siens, suivre)
        proprio = {i: o for d in (par, a_part) for o, l in d.items() for i in l}
        pris = {i for l in [*par.values(), *a_part.values()] for i in l}
        # Films sans série, du plus ancien au plus récent : le premier garde ses suites
        titres = {}
        for s in cat_films.values():
            for t in {fs.norm(s["titre"]), fs.norm(s["original"])} - {""}:
                titres.setdefault(t, []).append(s)

        def imdb_de(l):
            for i in sorted(par_mal.get(l["id"], ())):
                if i in cat_films:
                    return cat_films[i]
            a = int(l["start_date"][:4]) if l.get("start_date") else None
            c = [s for t in {l["title"], (l.get("alternative_titles") or {}).get("en")} if t for s in titres.get(fs.norm(t), []) if a and s["annee"] and abs(s["annee"] - a) <= 1]
            return max(c, key=lambda s: s["votes"]) if c else None
        films, tous_films = {}, sorted((l for l in lignes.values() if l.get("media_type") == "movie"), key=lambda l: l.get("start_date") or "9999")
        fiche_imdb = {l["id"]: imdb_de(l) for l in tous_films}
        for l in tous_films:
            s = fiche_imdb[l["id"]]
            if l["id"] in pris or not ((l.get("mean") or 0) >= FILM_NOTE and (l.get("num_scoring_users") or 0) >= FILM_VOTES or s and s["id"] in siens):
                continue
            hote = next((proprio[i] for i, t in liens.de(l["id"]) if t in ("full_story", "parent_story") and i in proprio), None)
            if hote:   # film résumé ou histoire parallèle d'une œuvre déjà là
                a_part.setdefault(hote, []).append(l["id"])
                pris.add(l["id"])
                continue
            o = oeuvre_film(l, s)
            p, q = chaines({o["id"]: {l["id"]}}, liens)
            ids = [i for i in p[o["id"]] if i not in pris]
            films[o["id"]], par[o["id"]], a_part[o["id"]] = o, ids, [i for i in q.get(o["id"], []) if i not in pris]
            pris |= {*ids, *a_part[o["id"]]}
            proprio.update({i: o["id"] for i in ids})
    finally:   # même interrompu, ce qui a été lu sert demain
        robot.document("mal_liens").set({"gz": fs.paquet(liens.memo)})
    GENRES_MAL.update({i: [x["name"].lower() for x in l.get("genres") or []] for i, l in lignes.items()})
    se = {o: et for o, ids in par.items() if (et := etapes(ids, a_part.get(o, []), lignes))}
    caches = {s["id"] for s in fiche_imdb.values() if s} | {i for i in par_imdb if i in cat_films}
    print(f"MyAnimeList : {len(lignes)} saisons et films lus, {len(se)} œuvres dont {len(films)} films seuls · {liens.lus} liens lus aujourd'hui, {liens.manques} remis à demain, {liens.rates} raté(s) · {len(caches)} films retirés de l'onglet Films")
    return se, films, caches


def main():
    debut, aujourdhui = time.time(), dt.date.today()
    chrono = lambda: f"({(time.time() - debut) / 60:.1f} min)"
    db, listes = fs.connexion(), []
    for u in db.collection("utilisateurs").list_documents():
        c = u.collection("dig")
        d, e = c.document("anime_liste").get(), c.document("anime_etat").get()
        if d.exists:
            listes.append((c, d.to_dict().get("titres") or [], (e.to_dict() or {}).get("series") or {} if e.exists else {}))
    print(f"Connexion à Firestore réussie, {len(listes)} liste(s) d'animés")
    basics, ratings = fs.telecharger("title.basics.tsv.gz"), fs.telecharger("title.ratings.tsv.gz")
    toutes = fs.catalogue(fs.lignes(basics), fs.lignes(ratings))
    cat = {i: s for i, s in toutes.items() if fs.est_anime(s)}
    cat_films = {i: s for i, s in ff.catalogue(fs.lignes(basics), fs.lignes(ratings), votes_min=50).items() if "Animation" in s["genres"]}
    ep = fs.compter_episodes(fs.lignes(fs.telecharger("title.episode.tsv.gz")), cat, fs.lignes(ratings))
    fiches = fs.index_tvmaze(toutes)   # toutes les séries : l'index du jour, gardé en cache, sert aussi au robot des séries
    print(f"IMDb : {len(cat)} animés à 100 votes ou plus · TVmaze : {sum(i in fiches for i in cat)} fiches {chrono()}")
    neuves = fs.ajouter_neuves(cat, fiches, aujourdhui, fs.est_anime)   # avant MyAnimeList, pour qu'elles y soient reliées aussi
    print(f"Nouveautés : {len(neuves)} animés commencés depuis {fs.FRAIS_AVANT} jours ou d'ici {fs.FRAIS_APRES}, dont {sum(cat[i]['votes'] < 100 for i in neuves)} à moins de 100 votes")
    fs.est_anime = lambda s: False     # à partir d'ici, les outils des séries ne doivent plus écarter les dessins animés

    appel_wiki, cle = fs.appel_wikimedia(), os.environ.get("MAL_CLIENT_ID", "").strip()
    siens = {t.get("imdb") for _, titres, _ in listes for t in titres} | {i for _, _, etat in listes for i in etat}
    se, mal, debuts, robot = {}, {}, {}, db.collection("robot_dig")
    if cle:
        try:
            se, films, caches = lire_oeuvres(cle, appel_wiki, cat, cat_films, siens, robot)
            cat.update(films)
            robot.document("mal_films").set({"ids": sorted(caches)})
        except Exception as e:   # panne non bloquante : on garde les saisons de la veille
            import traceback
            print("MyAnimeList en panne :", type(e).__name__, str(e)[:60] if isinstance(e, RuntimeError) else "", [t.lineno for t in traceback.extract_tb(e.__traceback__) if "fetch_animes" in t.filename])
    else:
        print("MyAnimeList : pas de clé, notes IMDb seulement")
    if not se:   # catalogue de la veille
        for c, _, _ in listes:
            try:
                for k in json.loads(gzip.decompress(c.document("anime_catalogue").get().to_dict()["gz"])):
                    if k.get("se"):
                        se[k["id"]] = k["se"]
                        if k["id"] not in cat:
                            cat[k["id"]] = {"id": k["id"], "titre": k["t"], "original": k["t"], "annee": k.get("a"), "fin": None, "mini": False, "film": True, "genres": k["g"], "note": k.get("n"), "votes": k.get("v", 0), "duree": k.get("du")}
            except Exception:
                pass
    for i, et in se.items():
        if (x := note_restante(et, aujourdhui)):
            mal[i] = x
        if i in cat and cat[i].get("film") and et[0][5]:
            debuts[i] = et[0][5]

    an, vues = aujourdhui.year, {}
    cand = [s["id"] for s in sorted((s for s in cat.values() if s["id"].startswith("tt") and (s["votes"] >= 300 and (not s["fin"] or s["fin"] >= an - 1) and (not s.get("film") or (s["annee"] or 0) >= an - 2) or s["votes"] >= 15000)), key=lambda s: -s["votes"])[:VUES_CANDIDATS]]
    cand += sorted(neuves - set(cand))
    try:
        vues = fs.vues_wikipedia(cand)
    except Exception as e:   # panne non bloquante
        print("Vues Wikipédia en panne :", type(e).__name__)
    moment, mode = (vues, "wikipedia") if len(vues) >= 100 else ({i: f["poids"] for i, f in fiches.items() if i in cat and f["poids"] >= 80}, "tvmaze")
    derniers, fins = fs.derniers_episodes(moment, cat, fiches, aujourdhui, animes=True)
    derniers.update({i: d for i, d in debuts.items() if len(d) == 10 and d <= aujourdhui.isoformat()})   # un film : sa sortie
    m, n, p = choisir(cat, fiches, moment, aujourdhui, derniers, mal, debuts)
    print(f"Nouveautés : {sum(i in mal for i in neuves)} notées sur MyAnimeList, {sum(i in vues for i in neuves)} avec des vues, {sum(s['id'] in neuves for s in p)} dans les populaires, {sum(s['id'] in neuves for s in p[:50])} dans les 50 premiers")
    print(f"Vues connues : {len(vues)} sur {len(cand)} · meilleurs : {len(m)} · nouveaux : {len(n)} · du moment : {len(p)} ({mode}) {chrono()}")
    if not listes:
        return 0
    index = fs.paquet([[s["id"], s["titre"], s["annee"], s["note"], s["votes"]] for s in sorted(cat.values(), key=lambda s: -max(s["votes"], 10 * moment.get(s["id"], 0) if s["id"] in neuves else 0)) if s["note"] or s["id"] in neuves])
    idx, pannes, memo = fs.index_titres({i: s for i, s in cat.items() if i not in neuves or s["votes"] >= 100}), 0, {}   # une nouveauté homonyme ne doit pas brouiller sa liste

    def dates(i):
        nonlocal pannes
        if i in memo or i not in fiches or pannes >= 3:
            return memo.get(i)
        try:
            memo[i] = fs.dates_tvmaze(fiches[i]["tvmaze"])
        except Exception:
            pannes += 1
        return memo.get(i)

    for c, titres, etat in listes:
        comptes, sorties = {}, []
        for t in titres:
            if t.get("imdb") in cat:
                s, conf, autres = cat[t["imdb"]], "manuel", []
            else:
                s, conf, autres = fs.relier(t.get("t"), t.get("a"), idx)
            comptes.setdefault(t.get("s"), {}).setdefault(conf, 0)
            comptes[t.get("s")][conf] += 1
            f = {"cle": t.get("cle") or fs.norm(t.get("t")), "confiance": conf, "serie": s, "autres": autres}
            if s and conf != "doute":
                f["dates"] = dates(s["id"])
            sorties.append(f)
        connus = {f["serie"]["id"] for f in sorties if f["serie"] and f["confiance"] != "doute"}
        ajouts = [i for i, e in etat.items() if i in cat and i not in connus and e.get("s") in ("fini", "envie", "encours")]
        sel = {s["id"]: s for s in m + n + p + [cat[i] for i in list(connus) + ajouts]}
        suivies = {i: d for i in ajouts if (d := dates(i))}
        films_sel, th, info = sorted(i for i, s in sel.items() if s.get("film") and i.startswith("tt")), {}, {}
        try:
            th = fs.themes_wiki(sorted(i for i, s in sel.items() if not s.get("film")))
            info = ff.infos(appel_wiki, films_sel)
            th.update({i: x["themes"] for i, x in info.items() if x.get("themes")})
        except Exception as e:   # panne non bloquante : on garde les thèmes de la veille
            print("Thèmes en panne :", type(e).__name__)
            try:
                th = {k["id"]: k["th"] for k in json.loads(gzip.decompress(c.document("anime_catalogue").get().to_dict()["gz"])) if k.get("th")} | th
            except Exception:
                pass
        genres = GENRES_MAL
        for i in sel:   # genres et thèmes MyAnimeList : « isekai », « school »… très parlants pour comparer deux animés
            if i in se:
                th[i] = list(dict.fromkeys(th.get(i, []) + [g for e in se[i] if not e[10] for g in genres.get(e[0], [])]))
        l = [compact(s, fiches.get(i), ep.get(i), moment.get(i), derniers.get(i), th.get(i), mal.get(i), se.get(i, ()), info.get(i), fins.get(i)) for i, s in sel.items()]
        if len(fs.paquet(l)) > 1_000_000:   # limite d'un document Firestore : les résumés partent d'abord
            l = [{k: v for k, v in x.items() if k != "r"} for x in l]
        gz, maj = fs.paquet(l), int(time.time() * 1000)
        c.document("anime_catalogue").set({"maj": maj, "gz": gz})
        c.document("anime_index").set({"maj": maj, "gz": index})
        c.document("anime").set({"maj": maj, "fiches": sorties, "dates": suivies, "mode": mode, "mal": bool(mal)})
        print("Liens :", json.dumps(comptes, ensure_ascii=False, sort_keys=True), f"· {len(ajouts)} ajout(s) dans l'appli · saisons MyAnimeList pour {sum(i in se for i in connus)} de sa liste sur {len(connus)}")
        print(f"Catalogue : {len(l)} animés dont {sum('fi' in x for x in l)} films, saisons et films pour {sum('se' in x for x in l)}, affiches {sum('img' in x for x in l)}, thèmes {sum('th' in x for x in l)}, {len(gz) // 1024} Ko · index {len(index) // 1024} Ko · {pannes} panne(s) TVmaze")
    print(f"Terminé {chrono()}")
    return 1 if pannes >= 3 else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # journal public : le type d'erreur seulement, le message peut contenir des données privées
        import traceback
        print(f"Échec : {type(e).__name__} ; lignes : {[(t.filename.split('/')[-1], t.lineno) for t in traceback.extract_tb(e.__traceback__) if 'fetch_' in t.filename]}")
        sys.exit(1)
