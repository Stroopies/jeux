"""Robot des séries (Dig) : relie la liste privée de chaque utilisateur à IMDb et TVmaze, et cherche les nouveautés bien notées.

Lit   utilisateurs/{uid}/dig/serie_liste  (écrit par l'appli à l'import)
Écrit utilisateurs/{uid}/dig/serie, serie_catalogue, serie_index (lus par l'appli ; les deux derniers en JSON gzip)
      robot_dig/votes_<date>               (relevés de votes, 9 jours, pour la popularité du moment)
Le dépôt et les journaux sont PUBLICS : on n'affiche que des comptes, jamais un titre, une note, un uid ni un extrait de clé.
Rien n'est écrit dans data/. « Information courtesy of IMDb (https://www.imdb.com). Used with permission. » ; dates : TVmaze (CC BY-SA) ; popularité : vues Wikipédia (CC0).
"""
import collections, csv, datetime as dt, gzip, json, os, re, sys, time, unicodedata

IMDB = "https://datasets.imdbws.com/"
TYPES = {"tvSeries", "tvMiniSeries"}
AGENT = {"User-Agent": "Dig (appli personnelle ; github.com/Stroopies/jeux)"}
POIDS, MOYENNE = 5000, 7.0            # score = moyenne bayésienne : un petit nombre de votes ramène vers 7
SCORE_MIN, MEILLEURES_MAX = 7.5, 1000
NOUV_NOTE, NOUV_VOTES, NOUV_JOURS = 7.0, 500, 365
MOMENT_MAX, GAIN_MIN = 200, 30       # gain minimal de votes par jour
VUES_CANDIDATS = 3000                # séries dont on demande les vues Wikipédia
RECENTS_EXAMINES = 500                # séries les plus vues dont on cherche la date du dernier épisode
FRAIS_AVANT, FRAIS_APRES, FRAIS_MAX = 60, 7, 800   # nouveautés suivies sans attendre les votes IMDb (fichier en retard d'un ou deux jours) : jours avant, jours après, nombre
TEMOINS = {"tt13918446"}              # sortie très attendue du 25/12/2026, absente le lendemain : son rang est écrit dans le journal
CACHE = "cache/tvmaze3.json"          # index TVmaze du jour, public (jamais de données privées ici : le cache GitHub est lisible par des tiers)
AGENT_WIKI = {"User-Agent": "Dig/1.0 (https://github.com/Stroopies/jeux) python-requests/2"}
HORS_SERIE = {"Talk Show", "News", "Sports", "Game Show", "Award Show", "Panel Show", "Variety"}


def norm(t):
    t = unicodedata.normalize("NFKD", (t or "").replace("&", " and ")).encode("ascii", "ignore").decode().lower()
    t = re.sub(r"[^a-z0-9]+", " ", t).strip()
    return re.sub(r"^(the|a|an) ", "", t).replace(" ", "")


def telecharger(nom):
    import requests
    chemin = f"/tmp/{nom}"
    with requests.get(IMDB + nom, stream=True, timeout=120, headers=AGENT) as r:
        r.raise_for_status()
        with open(chemin, "wb") as f:
            for bloc in r.iter_content(1 << 20):
                f.write(bloc)
    return chemin


def lignes(chemin):
    with gzip.open(chemin, "rt", encoding="utf-8", newline="") as f:
        yield from csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE)


def catalogue(basics, ratings, votes_min=100, neuves=None):
    """Séries IMDb ayant assez de votes : {id: {...}}. `neuves` : identifiants gardés même sans aucun vote."""
    neuves = neuves or set()
    notes = {l["tconst"]: (float(l["averageRating"]), int(l["numVotes"])) for l in ratings if int(l["numVotes"]) >= votes_min or l["tconst"] in neuves}
    out = {}
    for l in basics:
        if l["titleType"] in TYPES and (l["tconst"] in notes or l["tconst"] in neuves) and l.get("isAdult") != "1":
            n, v = notes.get(l["tconst"], (None, 0))
            out[l["tconst"]] = {"id": l["tconst"], "titre": l["primaryTitle"], "original": l["originalTitle"],
                                "annee": int(l["startYear"]) if l["startYear"].isdigit() else None,
                                "fin": int(l["endYear"]) if l["endYear"].isdigit() else None,
                                "mini": l["titleType"] == "tvMiniSeries",
                                "genres": [] if l["genres"] == "\\N" else l["genres"].split(","), "note": n, "votes": v}
    return out


def index_titres(cat):
    idx = {}
    for s in cat.values():
        for c in {norm(s["titre"]), norm(s["original"])}:
            idx.setdefault(c, []).append(s)
    return idx


def relier(titre, annee, idx):
    """(série ou None, 'sur' | 'doute' | 'introuvable', autres candidats). L'année départage les homonymes."""
    c = sorted(idx.get(norm(titre), []), key=lambda s: -s["votes"])
    if not c:
        return None, "introuvable", []
    if annee:
        proches = [s for s in c if s["annee"] and abs(s["annee"] - annee) <= 1]
        if not proches:
            return c[0], "doute", c[1:3]
        c = proches + [s for s in c if s not in proches]
        rivaux = proches[1:]
    else:
        rivaux = c[1:]
    if rivaux and rivaux[0]["votes"] * 5 > c[0]["votes"]:
        return c[0], "doute", c[1:3]
    return c[0], "sur", []


def appel(url, params=None, pause=0.45):
    """GET TVmaze (20 appels / 10 s). None si 404 ; exception en cas de panne."""
    import requests
    for essai in range(5):
        time.sleep(pause)
        try:
            r = requests.get("https://api.tvmaze.com" + url, params=params, timeout=30, headers=AGENT)
        except requests.RequestException:
            r = None
        if r is not None and r.status_code == 404:
            return None
        if r is not None and r.status_code == 200:
            return r.json()
        time.sleep(5 * (essai + 1))
    raise RuntimeError("TVmaze ne répond pas")


def fiche_tvmaze(d):
    """Fiche courte tirée de l'index TVmaze."""
    ch = d.get("network") or d.get("webChannel") or {}
    texte = re.sub(r"<[^>]+>", "", d.get("summary") or "").strip()
    if len(texte) > 260:
        texte = texte[:260].rsplit(" ", 1)[0] + "…"
    return {"tvmaze": d["id"], "lien": d.get("url"), "image": (d.get("image") or {}).get("medium"), "etat": d.get("status"),
            "langue": d.get("language"), "pays": (ch.get("country") or {}).get("code"), "chaine": ch.get("name"), "type": d.get("type"),
            "poids": d.get("weight") or 0, "debut": d.get("premiered"), "fini": d.get("ended"), "resume": texte}


def frais(f, aujourdhui, apres=FRAIS_APRES):
    """Série commencée depuis peu, ou qui commence dans quelques jours, d'après TVmaze."""
    j = lambda k: (aujourdhui + dt.timedelta(days=k)).isoformat()
    return j(-FRAIS_AVANT) <= (f.get("debut") or "") <= j(apres)


def ajouter_neuves(cat, fiches, aujourdhui, garder=lambda s: True):
    """Ajoute à `cat` les séries toutes neuves sans assez de votes (`garder` : lesquelles) ; rend les identifiants de toutes les nouveautés de `cat`."""
    neuves = set(sorted((i for i, f in fiches.items() if frais(f, aujourdhui) and f.get("type") not in HORS_SERIE), key=lambda i: -fiches[i]["poids"])[:FRAIS_MAX])
    manquent = neuves - set(cat)
    if manquent:   # fichiers d'IMDb relus depuis le disque
        lus = catalogue(lignes("/tmp/title.basics.tsv.gz"), lignes("/tmp/title.ratings.tsv.gz"), neuves=manquent)
        cat.update({i: s for i, s in lus.items() if i in manquent and garder(s)})
    return neuves & set(cat)


def index_tvmaze(ids):
    """Toutes les fiches TVmaze utiles (`ids` et nouveautés), par identifiant IMDb : l'index complet tient en ~350 pages de 250 séries."""
    jour = dt.date.today().isoformat()
    try:   # index déjà lu aujourd'hui : on ne le relit pas, pour qu'une modification du robot soit visible vite
        with open(CACHE, encoding="utf-8") as f:
            d = json.load(f)
        if d["jour"] == jour:
            return d["fiches"]
    except (OSError, ValueError, KeyError):
        pass
    out = {}
    for page in range(2000):
        l = appel("/shows", {"page": page})
        if l is None:
            break
        for d in l:
            i = (d.get("externals") or {}).get("imdb")
            if i and (i in ids or frais({"debut": d.get("premiered")}, dt.date.today())):
                out[i] = fiche_tvmaze(d)
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    with open(CACHE, "w", encoding="utf-8") as f:
        json.dump({"jour": jour, "fiches": out}, f)
    return out


def dates_tvmaze(tvmaze_id):
    d = appel(f"/shows/{tvmaze_id}", [("embed[]", "seasons"), ("embed[]", "nextepisode"), ("embed[]", "episodes")])
    return resumer(d, dt.date.today().isoformat()) if d else None


def resumer(d, aujourdhui):
    e = d.get("_embedded") or {}
    saisons = [s for s in e.get("seasons") or [] if s.get("number")]
    sorties = [s for s in saisons if s.get("premiereDate") and s["premiereDate"] <= aujourdhui]
    suite = next((s for s in sorted(saisons, key=lambda s: s["number"]) if not s.get("premiereDate") or s["premiereDate"] > aujourdhui), None)
    ep = e.get("nextepisode") or {}
    return {**fiche_tvmaze(d), "saisons": max((s["number"] for s in sorties), default=0),
            "derniere": max((s["premiereDate"] for s in sorties), default=None),
            "suite": {"saison": suite["number"], "date": suite.get("premiereDate")} if suite else None,
            "episode": {"saison": ep.get("season"), "numero": ep.get("number"), "date": ep.get("airdate")} if ep else None,
            "fs": fin_saison(d, aujourdhui)}


def fin_saison(d, aujourdhui):
    """Fin de la dernière saison commencée : [saison, date du dernier épisode, 0 connue | 1 estimée | 2 inconnue | 3 au moins, épisodes sortis, épisodes prévus]"""
    e = d.get("_embedded") or {}
    s = max((s for s in e.get("seasons") or [] if s.get("number") and s.get("premiereDate") and s["premiereDate"] <= aujourdhui), key=lambda s: s["number"], default=None)
    dates = sorted(x["airdate"] for x in e.get("episodes") or [] if s and x.get("season") == s["number"] and x.get("airdate"))
    if not dates:
        return None
    jour, fin, etat, total = dt.date.fromisoformat, dates[-1], 0, s.get("episodeOrder") or 0
    manque = total - len(dates)
    if manque > 0:   # épisodes annoncés mais pas encore datés : on prolonge au même rythme
        uniques = sorted(set(dates))
        ecarts = sorted((jour(b) - jour(a)).days for a, b in zip(uniques, uniques[1:]))
        pas, par_jour = ecarts[len(ecarts) // 2] if ecarts else 7, max(1, round(len(dates) / len(uniques)))
        fin = (jour(fin) + dt.timedelta(days=pas * -(-manque // par_jour))).isoformat()
        etat = 1 if fin > aujourdhui else 2 if (jour(aujourdhui) - jour(dates[-1])).days <= 60 else 0   # arrêtée depuis longtemps : c'est fini
        fin = fin if etat else dates[-1]
    elif not total and fin > aujourdhui:   # nombre d'épisodes inconnu : la dernière date connue n'est peut-être pas la fin
        etat = 3
    elif not total and fin <= aujourdhui and d.get("status") == "Running" and (jour(aujourdhui) - jour(fin)).days <= 21:
        etat = 2
    return [s["number"], fin, etat, sum(x <= aujourdhui for x in dates), max(total, len(dates))]


def compter_episodes(lignes_ep, ids, notes=()):
    """{id: [saisons, épisodes, [[saison, épisodes, moyenne des épisodes, votes], …]]} d'après IMDb. `notes` : fichier des notes, épisodes compris."""
    out, de = {}, {}
    for l in lignes_ep:
        p = l["parentTconst"]
        if p in ids and l["seasonNumber"].isdigit():
            n = int(l["seasonNumber"])
            c = out.setdefault(p, [0, 0, {}])
            c[0] = max(c[0], n); c[1] += 1
            if n:
                c[2].setdefault(n, [0, 0, 0, 0])[0] += 1
                de[l["tconst"]] = (p, n)
    for l in notes:
        if (o := de.get(l["tconst"])):
            t, v = out[o[0]][2][o[1]], int(l["numVotes"])
            t[1] += 1; t[2] += float(l["averageRating"]); t[3] += v
    for c in out.values():   # numérotées par année (émissions) : pas de détail
        c[2] = [[n, t[0], round(t[2] / t[1], 2), t[3]] for n, t in sorted(c[2].items()) if t[1]] if c[0] <= 60 else []
    return out


def connexion():
    from google.cloud import firestore
    from google.oauth2 import service_account
    info = json.loads(os.environ["FIREBASE_SERVICE_ACCOUNT"])
    return firestore.Client(project=info["project_id"], credentials=service_account.Credentials.from_service_account_info(info))


def score(note, votes):
    if not votes:
        return MOYENNE
    return round((votes * note + POIDS * MOYENNE) / (votes + POIDS), 2)


def est_anime(s):
    """Tout dessin animé, japonais ou occidental : Gaylor les range tous avec les animés."""
    return "Animation" in s["genres"]


def candidats_vues(cat, aujourdhui, neuves=()):
    """Séries susceptibles d'être populaires en ce moment : en cours, terminées depuis peu, ou très connues."""
    def ok(s):
        return not est_anime(s) and ((s["votes"] >= 500 and (not s["fin"] or s["fin"] >= aujourdhui.year - 1)) or s["votes"] >= 50000)
    age = lambda s: max(0, aujourdhui.year - (s["annee"] or 1990)) + 1
    l = [s["id"] for s in sorted((s for s in cat.values() if ok(s)), key=lambda s: -s["votes"] / age(s) ** 0.5)[:VUES_CANDIDATS]]
    return l + sorted(i for i in neuves if i in cat and not est_anime(cat[i]) and i not in set(l))


def moyenne_vues(jours):
    """Moyenne par jour des 7 derniers jours connus ({date: vues ou None})."""
    v = [n for _, n in sorted((jours or {}).items()) if n is not None][-7:]
    return round(sum(v) / len(v)) if v else 0


def appel_wikimedia():
    """Fonction d'appel à Wikimedia, une requête à la fois, avec reprise."""
    import requests
    ses = requests.Session()
    ses.headers.update(AGENT_WIKI)

    def appel_wiki(methode, url, **k):
        for essai in range(4):
            try:
                r = ses.request(methode, url, timeout=70, **k)
            except requests.RequestException:   # serveur lent : on réessaie
                if essai == 3:
                    raise
                time.sleep(10 * (essai + 1))
                continue
            if r.status_code == 200:
                return r.json()
            time.sleep(min(60, int(r.headers.get("Retry-After") or 0) or 5 * (essai + 1)))
        r.raise_for_status()
        raise RuntimeError("Wikimedia")
    return appel_wiki


def wikidata(appel_wiki, ids, motif, taille=400):
    """Paires (id IMDb, valeur) : `motif` relie ?s (la série) à ?t."""
    for k in range(0, len(ids), taille):
        q = "SELECT ?imdb ?t WHERE { VALUES ?imdb {" + " ".join(f'"{i}"' for i in ids[k:k + taille]) + "} ?s wdt:P345 ?imdb . " + motif + " }"
        for l in appel_wiki("POST", "https://query.wikidata.org/sparql", data={"query": q, "format": "json"})["results"]["bindings"]:
            yield l["imdb"]["value"], l["t"]["value"]


def articles_wikipedia(ids, appel_wiki):
    out = {}
    for i, t in wikidata(appel_wiki, ids, "?a schema:about ?s ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?t ."):
        out.setdefault(t, set()).add(i)
    return out


SANS_INTERET = re.compile(r"Award|winners|debuts|endings|Television shows filmed|Television series by|television series created by|produced|original programming|TV channel|Peabody|upcoming|Cultural depictions of|Television shows scored|High Commission|English-language|Studios|Entertainment|\bInc\b|production|shot in|controvers|impacted by|affected by", re.I)


def nettoyer_themes(l):
    """Catégories et étiquettes utiles pour comparer deux séries : ni prix, ni dates, ni lieux de tournage. « @ » = créateur."""
    out = []
    for t in l:
        if SANS_INTERET.search(t):
            continue
        if t[0] != "@":
            t = re.sub(r" television (series|dramas?|shows|programs|miniseries)", "", re.sub(r"^\d{4}s ", "", t), count=1, flags=re.I).strip().lower()
        if t and t not in out:
            out.append(t)
    return out


def themes_wiki(ids):
    """{id IMDb: thèmes} : genres, sujets, créateurs et lieux Wikidata (CC0), catégories Wikipédia en anglais (CC BY-SA)."""
    appel_wiki, brut = appel_wikimedia(), {}
    for p, signe in (("P136", ""), ("P921", ""), ("P170", "@"), ("P840", "")):
        for i, t in wikidata(appel_wiki, ids, f"?s wdt:{p} ?g . ?g rdfs:label ?t . FILTER(LANG(?t)='en' || LANG(?t)='mul')", 300):
            brut.setdefault(i, []).append(signe + t)
    articles = articles_wikipedia(ids, appel_wiki)
    titres = sorted(articles)
    for k in range(0, len(titres), 50):
        suite = {}
        for _ in range(60):
            d = appel_wiki("POST", "https://en.wikipedia.org/w/api.php", data={"action": "query", "format": "json", "formatversion": 2, "prop": "categories",
                           "clshow": "!hidden", "cllimit": "max", "maxlag": 5, "titles": "|".join(titres[k:k + 50]), **suite})
            for p in (d.get("query") or {}).get("pages", []):
                for i in articles.get(p["title"], ()):
                    brut.setdefault(i, []).extend(c["title"].split(":", 1)[1] for c in p.get("categories", []))
            suite = d.get("continue")
            if not suite:
                break
    return {i: t for i, l in brut.items() if (t := nettoyer_themes(l))}


def vues_wikipedia(ids):
    """{id IMDb: vues par jour} de l'article anglais de chaque série. Wikidata relie IMDb et Wikipédia. Données CC0, un appel à la fois."""
    appel_wiki = appel_wikimedia()
    articles = articles_wikipedia(ids, appel_wiki)
    out, titres = {}, sorted(articles)
    for k in range(0, len(titres), 50):
        base = {"action": "query", "format": "json", "formatversion": 2, "prop": "pageviews", "pvipdays": 9, "maxlag": 5, "titles": "|".join(titres[k:k + 50])}
        suite = {}
        for _ in range(60):
            d = appel_wiki("POST", "https://en.wikipedia.org/w/api.php", data={**base, **suite})
            for p in (d.get("query") or {}).get("pages", []):
                n = moyenne_vues(p.get("pageviews"))
                for i in articles.get(p["title"], ()):
                    out[i] = max(out.get(i, 0), n)
            suite = d.get("continue")
            if not suite:
                break
    return {i: n for i, n in out.items() if n}


def popularite(cat, releves, aujourdhui, vues, poids):
    """{id: valeur} et mode : vues Wikipédia ; si Wikipédia est en panne, votes gagnés sur IMDb ; à défaut, poids TVmaze."""
    if len(vues) >= 100:
        return vues, "wikipedia"
    vieux = [d for d in sorted(releves) if 1 <= (aujourdhui - dt.date.fromisoformat(d)).days <= 7]
    if not vieux:
        return {i: p for i, p in poids.items() if p >= 80 and i in cat}, "tvmaze"
    base, jours, out = releves[vieux[0]], (aujourdhui - dt.date.fromisoformat(vieux[0])).days, {}
    for i, s in cat.items():
        v = s["votes"]
        gain = v - base.get(i, 0 if v < 3000 else v)
        if gain >= GAIN_MIN * jours:
            out[i] = gain
    return out, f"{jours} jour{'s' if jours > 1 else ''}"


def derniers_episodes(moment, cat, fiches, aujourdhui, limite=RECENTS_EXAMINES, animes=False):
    """({id: date du dernier épisode sorti}, {id: fin de saison}) des séries populaires, gardé en cache pour la journée."""
    chemin = os.path.join(os.path.dirname(CACHE), "derniers2.json")
    try:
        with open(chemin, encoding="utf-8") as f:
            d = json.load(f)
        memo = d["dates"] if d["jour"] == aujourdhui.isoformat() else {}
    except (OSError, ValueError, KeyError):
        memo = {}
    pannes, out, fins = 0, {}, {}
    for i in sorted((i for i in moment if i in cat and i in fiches and (animes or not est_anime(cat[i]))), key=lambda i: -moment[i])[:limite]:
        if i not in memo:
            fin = cat[i]["fin"]
            if fiches[i].get("fini"):
                memo[i] = [fiches[i]["fini"], None]
            elif fin and fin < aujourdhui.year - 1:
                memo[i] = None
            elif pannes < 3:
                try:
                    d = appel(f"/shows/{fiches[i]['tvmaze']}", [("embed[]", "seasons"), ("embed[]", "episodes")]) or {}
                    j = aujourdhui.isoformat()
                    memo[i] = [max((x["airdate"] for x in (d.get("_embedded") or {}).get("episodes") or [] if x.get("airdate") and x["airdate"] <= j), default=None), fin_saison(d, j)]
                except Exception:
                    pannes += 1
        if memo.get(i) and memo[i][0]:
            out[i] = memo[i][0]
        if memo.get(i) and memo[i][1]:
            fins[i] = memo[i][1]
    os.makedirs(os.path.dirname(chemin), exist_ok=True)
    with open(chemin, "w", encoding="utf-8") as f:
        json.dump({"jour": aujourdhui.isoformat(), "dates": memo}, f)
    return out, fins


def compact(s, f, ep, moment, dernier=None, themes=None, fin=None):
    f, ep = f or {}, ep or [0, 0, []]
    d = {"id": s["id"], "t": s["titre"], "a": s["annee"], "g": s["genres"], "n": s["note"], "v": s["votes"], "c": score(s["note"], s["votes"]) if s["votes"] >= 100 else None,   # trop neuve : pas de score plutôt qu'un score moyen inventé
         "m": s["mini"], "sa": ep[0], "ep": ep[1], "sn": ep[2] if len(ep) > 2 and len(ep[2]) > 1 else None, "img": f.get("image"), "l": f.get("langue"), "p": f.get("pays"), "ch": f.get("chaine"),
         "d": f.get("debut"), "et": f.get("etat"), "r": f.get("resume"), "u": f.get("lien"), "w": moment, "de": dernier, "th": themes, "fs": fin}
    return {k: v for k, v in d.items() if v not in (None, "", [], False, 0)}


def choisir(cat, fiches, moment, aujourdhui, derniers=None):
    """Séries à montrer : meilleures, nouvelles, populaires du moment. Dessins animés et plateaux télé exclus."""
    depuis = (aujourdhui - dt.timedelta(days=NOUV_JOURS)).isoformat()
    ok = [s for s in cat.values() if not est_anime(s) and (fiches.get(s["id"]) or {}).get("type") not in HORS_SERIE]
    m = sorted((s for s in ok if score(s["note"], s["votes"]) >= SCORE_MIN), key=lambda s: -score(s["note"], s["votes"]))[:MEILLEURES_MAX]
    n = [s for s in ok if ((fiches.get(s["id"]) or {}).get("debut") or "") >= depuis and s["votes"] >= NOUV_VOTES and s["note"] >= NOUV_NOTE]
    p = sorted((s for s in ok if s["id"] in moment and ((fiches.get(s["id"]) or {}).get("debut") or "") <= aujourdhui.isoformat()), key=lambda s: -moment[s["id"]])
    p = p[:MOMENT_MAX] + [s for s in p[MOMENT_MAX:] if (derniers or {}).get(s["id"], "") >= depuis]   # + les moins vues, si elles ont un épisode récent
    return m, n, p


def paquet(x):
    return gzip.compress(json.dumps(x, ensure_ascii=False, separators=(",", ":")).encode(), 9)


def lire_releves(db, aujourdhui):
    out = {}
    for d in db.collection("robot_dig").list_documents():   # collection fermée aux utilisateurs par les règles
        if d.id.startswith("votes_"):
            jour = d.id[6:]
            if (aujourdhui - dt.date.fromisoformat(jour)).days > 9:
                d.delete()
            else:
                out[jour] = json.loads(gzip.decompress(d.get().to_dict()["gz"]))
    return out


def main():
    debut, aujourdhui = time.time(), dt.date.today()
    db = connexion()
    listes = []
    for u in db.collection("utilisateurs").list_documents():
        c = u.collection("dig")
        d = c.document("serie_liste").get()
        if d.exists:
            e = c.document("serie_etat").get()
            listes.append((c, d.to_dict().get("titres") or [], (e.to_dict() or {}).get("series") or {} if e.exists else {}))
    print(f"Connexion à Firestore réussie, {len(listes)} liste(s) de séries")
    cat = catalogue(lignes(telecharger("title.basics.tsv.gz")), lignes(telecharger("title.ratings.tsv.gz")))
    ep = compter_episodes(lignes(telecharger("title.episode.tsv.gz")), cat, lignes(telecharger("title.ratings.tsv.gz")))
    print(f"IMDb : {len(cat)} séries à 100 votes ou plus ({(time.time() - debut) / 60:.1f} min)")
    fiches = index_tvmaze(cat)
    print(f"TVmaze : {len(fiches)} fiches reliées ({(time.time() - debut) / 60:.1f} min)")

    neuves = ajouter_neuves(cat, fiches, aujourdhui)
    print(f"Nouveautés : {len(neuves)} séries commencées depuis {FRAIS_AVANT} jours ou d'ici {FRAIS_APRES}, dont {sum(cat[i]['votes'] < 100 for i in neuves)} à moins de 100 votes ({(time.time() - debut) / 60:.1f} min)")

    votes = {i: s["votes"] for i, s in cat.items() if s["votes"] >= 300}
    releves = lire_releves(db, aujourdhui)
    db.collection("robot_dig").document("votes_" + aujourdhui.isoformat()).set({"gz": paquet(votes)})
    cand, vues = candidats_vues(cat, aujourdhui, neuves), {}
    try:
        vues = vues_wikipedia(cand)
    except Exception as e:   # panne non bloquante : on se rabat sur les votes gagnés
        print("Wikipédia en panne :", type(e).__name__)
    print(f"Wikipédia : vues connues pour {len(vues)} séries sur {len(cand)} ({(time.time() - debut) / 60:.1f} min)")
    moment, mode = popularite(cat, releves, aujourdhui, vues, {i: f["poids"] for i, f in fiches.items()})
    derniers, fins = derniers_episodes(moment, cat, fiches, aujourdhui)
    m, n, p = choisir(cat, fiches, moment, aujourdhui, derniers)
    jours = lambda k: (aujourdhui - dt.timedelta(days=k)).isoformat()
    print("Populaires avec un épisode récent :", ", ".join(f"{sum(derniers.get(s['id'], '') >= jours(k) for s in p)} en {k} j" for k in (7, 31, 92, 365)), f"({(time.time() - debut) / 60:.1f} min)")
    print(f"Meilleures : {len(m)} · nouvelles : {len(n)} dont {sum(fiches[s['id']]['debut'] >= jours(60) for s in n)} de moins de 60 jours · du moment : {len(p)} ({mode}, {len(releves)} relevé(s) avant aujourd'hui)")
    print(f"Animés écartés : {sum(est_anime(s) for s in cat.values())} · langues des sélections :", json.dumps(dict(collections.Counter((fiches.get(s['id']) or {}).get('langue') or '?' for s in {x['id']: x for x in m + n + p}.values()).most_common(14)), ensure_ascii=False))
    if not listes:
        return 0
    for t in TEMOINS:
        print(f"Témoin {t} : IMDb {'oui' if t in cat else 'non'}, {(cat.get(t) or {}).get('votes')} votes, TVmaze {'oui' if t in fiches else 'non'}, vues {moment.get(t)}, dernier épisode {derniers.get(t)}, rang {next((k + 1 for k, s in enumerate(p) if s['id'] == t), None)}")
    idx = index_titres({i: s for i, s in cat.items() if s["votes"] >= 100})   # une nouveauté homonyme ne doit pas brouiller sa liste
    index = paquet([[s["id"], s["titre"], s["annee"], s["note"], s["votes"]] for s in sorted(cat.values(), key=lambda s: -max(s["votes"], 10 * moment.get(s["id"], 0) if s["id"] in neuves else 0)) if s["votes"] >= 500 or s["id"] in neuves and not est_anime(s)])
    pannes, memo = 0, {}

    def dates(i):
        nonlocal pannes
        if i in memo or i not in fiches or pannes >= 3:
            return memo.get(i)
        try:
            memo[i] = dates_tvmaze(fiches[i]["tvmaze"])
        except Exception:
            pannes += 1
        return memo.get(i)

    for c, titres, etat in listes:
        comptes, sorties = {}, []
        for t in titres:
            s, conf, autres = relier(t.get("t"), t.get("a"), idx)
            if t.get("imdb") in cat:   # choix fait à la main dans l'appli
                s, conf, autres = cat[t["imdb"]], "manuel", []
            comptes.setdefault(t.get("s"), {}).setdefault(conf, 0)
            comptes[t.get("s")][conf] += 1
            f = {"cle": t.get("cle") or norm(t.get("t")), "confiance": conf, "serie": s, "autres": autres}
            if s and conf != "doute":
                f["dates"] = dates(s["id"])
            sorties.append(f)
        connus = {f["serie"]["id"] for f in sorties if f["serie"] and f["confiance"] != "doute"}
        ajouts = [i for i, e in etat.items() if i in cat and i not in connus and e.get("s") in ("fini", "envie", "encours")]
        sel = {s["id"]: s for s in m + n + p + [cat[i] for i in connus] + [cat[i] for i in ajouts]}
        maj = int(time.time() * 1000)
        suivies = {i: d for i in ajouts if (d := dates(i))}
        th = {}
        try:
            th = themes_wiki(sorted(sel))
        except Exception as e:   # panne non bloquante : on garde les thèmes de la veille
            print("Thèmes en panne :", type(e).__name__)
        if len(th) < len(sel) / 3:
            try:
                th = {k["id"]: k["th"] for k in json.loads(gzip.decompress(c.document("serie_catalogue").get().to_dict()["gz"])) if k.get("th")} | th
            except Exception:
                pass
        print(f"Thèmes : {sum(i in th for i in sel)} séries sur {len(sel)}, dont {sum(i in th for i in connus)} de sa liste sur {len(connus)} ({(time.time() - debut) / 60:.1f} min)")
        fiches_courtes = [compact(s, fiches.get(i), ep.get(i), moment.get(i), derniers.get(i), th.get(i), fins.get(i)) for i, s in sel.items()]
        gz = paquet(fiches_courtes)
        if len(gz) > 1_000_000:   # limite d'un document Firestore : 1 Mo. Résumés retirés, l'appli les relit sur TVmaze
            gz = paquet([{k: v for k, v in x.items() if k != "r"} for x in fiches_courtes])
        c.document("serie_catalogue").set({"maj": maj, "gz": gz})
        c.document("serie_index").set({"maj": maj, "gz": index})
        c.document("serie").set({"maj": maj, "fiches": sorties, "dates": suivies, "mode": mode})   # en dernier : l'appli recharge le catalogue quand maj change
        print("Liens :", json.dumps(comptes, ensure_ascii=False, sort_keys=True), f"· {len(ajouts)} ajout(s) dans l'appli")
        print(f"Catalogue : {len(sel)} séries, {len(gz) // 1024} Ko · index de recherche : {len(index) // 1024} Ko · {pannes} panne(s) TVmaze")
    print(f"Terminé en {(time.time() - debut) / 60:.1f} min")
    return 1 if pannes >= 3 else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # journal public : le type d'erreur seulement, le message peut contenir des données privées
        import traceback
        print(f"Échec : {type(e).__name__}, ligne {traceback.extract_tb(e.__traceback__)[-1].lineno} ; dans ce script : {[t.lineno for t in traceback.extract_tb(e.__traceback__) if 'fetch_series' in t.filename]}")
        sys.exit(1)
