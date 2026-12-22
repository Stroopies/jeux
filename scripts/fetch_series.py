"""Robot des séries (Dig) : relie la liste privée de chaque utilisateur à IMDb et TVmaze, et cherche les nouveautés bien notées.

Lit   utilisateurs/{uid}/dig/serie_liste  (écrit par l'appli à l'import)
Écrit utilisateurs/{uid}/dig/serie, serie_catalogue, serie_index (lus par l'appli ; les deux derniers en JSON gzip)
      robot_dig/votes_<date>               (relevés de votes, 9 jours, pour la popularité du moment)
Le dépôt et les journaux sont PUBLICS : on n'affiche que des comptes, jamais un titre, une note, un uid ni un extrait de clé.
Rien n'est écrit dans data/. « Information courtesy of IMDb (https://www.imdb.com). Used with permission. » ; dates : TVmaze (CC BY-SA).
"""
import collections, csv, datetime as dt, gzip, json, os, re, sys, time, unicodedata

IMDB = "https://datasets.imdbws.com/"
TYPES = {"tvSeries", "tvMiniSeries"}
AGENT = {"User-Agent": "Dig (appli personnelle ; github.com/Stroopies/jeux)"}
POIDS, MOYENNE = 5000, 7.0            # score = moyenne bayésienne : un petit nombre de votes ramène vers 7
SCORE_MIN, MEILLEURES_MAX = 7.5, 1000
NOUV_NOTE, NOUV_VOTES, NOUV_JOURS = 7.0, 500, 365
MOMENT_MAX, GAIN_MIN = 200, 30       # gain minimal de votes par jour
ACTIVITE_JOURS = 45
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


def catalogue(basics, ratings, votes_min=100):
    """Séries IMDb ayant assez de votes : {id: {...}}"""
    notes = {l["tconst"]: (float(l["averageRating"]), int(l["numVotes"])) for l in ratings if int(l["numVotes"]) >= votes_min}
    out = {}
    for l in basics:
        if l["titleType"] in TYPES and l["tconst"] in notes and l.get("isAdult") != "1":
            n, v = notes[l["tconst"]]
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
            "poids": d.get("weight") or 0, "debut": d.get("premiered"), "resume": texte}


def index_tvmaze(ids):
    """Toutes les fiches TVmaze utiles, par identifiant IMDb : l'index complet tient en ~350 pages de 250 séries."""
    out = {}
    for page in range(2000):
        l = appel("/shows", {"page": page})
        if l is None:
            break
        for d in l:
            i = (d.get("externals") or {}).get("imdb")
            if i in ids:
                out[i] = fiche_tvmaze(d)
    return out


def dates_tvmaze(tvmaze_id):
    d = appel(f"/shows/{tvmaze_id}", [("embed[]", "seasons"), ("embed[]", "nextepisode")])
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
            "episode": {"saison": ep.get("season"), "numero": ep.get("number"), "date": ep.get("airdate")} if ep else None}


def compter_episodes(lignes_ep, ids):
    """{id: [saisons, épisodes]} d'après IMDb."""
    out = {}
    for l in lignes_ep:
        p = l["parentTconst"]
        if p in ids and l["seasonNumber"].isdigit():
            c = out.setdefault(p, [0, 0])
            c[0] = max(c[0], int(l["seasonNumber"])); c[1] += 1
    return out


def connexion():
    from google.cloud import firestore
    from google.oauth2 import service_account
    info = json.loads(os.environ["FIREBASE_SERVICE_ACCOUNT"])
    return firestore.Client(project=info["project_id"], credentials=service_account.Credentials.from_service_account_info(info))


def score(note, votes):
    return round((votes * note + POIDS * MOYENNE) / (votes + POIDS), 2)


def est_anime(s):
    """Tout dessin animé, japonais ou occidental : Gaylor les range tous avec les animés."""
    return "Animation" in s["genres"]


def activite_tvmaze(aujourdhui):
    """{id IMDb: date du dernier épisode sorti} sur les dernières semaines (télé US et GB, plateformes du monde entier)."""
    out = {}
    for k in range(ACTIVITE_JOURS):
        jour = (aujourdhui - dt.timedelta(days=k)).isoformat()
        for url, p in (("/schedule", {"country": "US", "date": jour}), ("/schedule", {"country": "GB", "date": jour}), ("/schedule/web", {"date": jour})):
            for e in appel(url, p) or []:
                show = e.get("show") or (e.get("_embedded") or {}).get("show") or {}
                i = (show.get("externals") or {}).get("imdb")
                if i:
                    out.setdefault(i, jour)
    return out


def popularite(cat, releves, aujourdhui, activite):
    """{id: valeur} et mode. Votes gagnés sur IMDb depuis le plus ancien relevé de la semaine ; sans relevé d'un autre jour,
    séries ayant sorti un épisode récemment, classées par votes par année d'existence."""
    vieux = [d for d in sorted(releves) if 1 <= (aujourdhui - dt.date.fromisoformat(d)).days <= 7]
    out = {}
    if not vieux:
        for i, jour in activite.items():
            s = cat.get(i)
            if s and s["votes"] >= 1000 and s["annee"]:
                recul = (aujourdhui - dt.date.fromisoformat(jour)).days
                out[i] = round(s["votes"] / (max(0, aujourdhui.year - s["annee"]) + 0.5) * 2 ** (-recul / 20), 1)
        return out, "sorties"
    base, jours = releves[vieux[0]], (aujourdhui - dt.date.fromisoformat(vieux[0])).days
    for i, s in cat.items():
        v = s["votes"]
        gain = v - base.get(i, 0 if v < 3000 else v)
        if gain >= GAIN_MIN * jours:
            out[i] = gain
    return out, f"{jours} jour{'s' if jours > 1 else ''}"


def compact(s, f, ep, moment):
    f, ep = f or {}, ep or [0, 0]
    d = {"id": s["id"], "t": s["titre"], "a": s["annee"], "g": s["genres"], "n": s["note"], "v": s["votes"], "c": score(s["note"], s["votes"]),
         "m": s["mini"], "sa": ep[0], "ep": ep[1], "img": f.get("image"), "l": f.get("langue"), "p": f.get("pays"), "ch": f.get("chaine"),
         "d": f.get("debut"), "et": f.get("etat"), "r": f.get("resume"), "u": f.get("lien"), "w": moment}
    return {k: v for k, v in d.items() if v not in (None, "", [], False, 0)}


def choisir(cat, fiches, moment, aujourdhui):
    """Séries à montrer : meilleures, nouvelles, populaires du moment. Dessins animés et plateaux télé exclus."""
    depuis = (aujourdhui - dt.timedelta(days=NOUV_JOURS)).isoformat()
    ok = [s for s in cat.values() if not est_anime(s) and (fiches.get(s["id"]) or {}).get("type") not in HORS_SERIE]
    m = sorted((s for s in ok if score(s["note"], s["votes"]) >= SCORE_MIN), key=lambda s: -score(s["note"], s["votes"]))[:MEILLEURES_MAX]
    n = [s for s in ok if ((fiches.get(s["id"]) or {}).get("debut") or "") >= depuis and s["note"] >= NOUV_NOTE and s["votes"] >= NOUV_VOTES]
    p = sorted((s for s in ok if s["id"] in moment), key=lambda s: -moment[s["id"]])[:MOMENT_MAX]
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
    ep = compter_episodes(lignes(telecharger("title.episode.tsv.gz")), cat)
    print(f"IMDb : {len(cat)} séries à 100 votes ou plus ({(time.time() - debut) / 60:.1f} min)")
    fiches = index_tvmaze(cat)
    print(f"TVmaze : {len(fiches)} fiches reliées ({(time.time() - debut) / 60:.1f} min)")

    votes = {i: s["votes"] for i, s in cat.items() if s["votes"] >= 300}
    releves = lire_releves(db, aujourdhui)
    db.collection("robot_dig").document("votes_" + aujourdhui.isoformat()).set({"gz": paquet(votes)})
    activite = {} if any(d != aujourdhui.isoformat() for d in releves) else activite_tvmaze(aujourdhui)
    moment, mode = popularite(cat, releves, aujourdhui, activite)
    m, n, p = choisir(cat, fiches, moment, aujourdhui)
    jours = lambda k: (aujourdhui - dt.timedelta(days=k)).isoformat()
    print(f"Meilleures : {len(m)} · nouvelles : {len(n)} dont {sum(fiches[s['id']]['debut'] >= jours(60) for s in n)} de moins de 60 jours · du moment : {len(p)} ({mode}, {len(releves)} relevé(s) avant aujourd'hui)")
    print(f"Animés écartés : {sum(est_anime(s) for s in cat.values())} · langues des sélections :", json.dumps(dict(collections.Counter((fiches.get(s['id']) or {}).get('langue') or '?' for s in {x['id']: x for x in m + n + p}.values()).most_common(14)), ensure_ascii=False))
    if not listes:
        return 0
    idx = index_titres(cat)
    index = paquet([[s["id"], s["titre"], s["annee"], s["note"], s["votes"]] for s in sorted(cat.values(), key=lambda s: -s["votes"]) if s["votes"] >= 500])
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
        gz = paquet([compact(s, fiches.get(i), ep.get(i), moment.get(i)) for i, s in sel.items()])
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
