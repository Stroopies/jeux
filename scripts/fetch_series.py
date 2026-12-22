"""Robot des séries (Dig) : relie la liste privée de chaque utilisateur à IMDb et TVmaze, et cherche les nouveautés bien notées.

Lit   utilisateurs/{uid}/dig/serie_liste  (écrit par l'appli à l'import)
Écrit utilisateurs/{uid}/dig/serie        (lu par l'appli)
Le dépôt et les journaux sont PUBLICS : on n'affiche que des comptes, jamais un titre, une note, un uid ni un extrait de clé.
Rien n'est écrit dans data/. « Information courtesy of IMDb (https://www.imdb.com). Used with permission. » ; dates : TVmaze (CC BY-SA).
"""
import csv, datetime as dt, gzip, json, os, re, sys, time, unicodedata

IMDB = "https://datasets.imdbws.com/"
TYPES = {"tvSeries", "tvMiniSeries"}
AGENT = {"User-Agent": "Dig (appli personnelle ; github.com/Stroopies/jeux)"}
VOTES_MIN, NOTE_MIN, LISTE_MAX = 1000, 7.5, 250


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


def tvmaze(imdb, pause=0.45):
    """Image, saisons et prochaine sortie. None si TVmaze ne connaît pas la série ; lève une exception en cas de panne."""
    import requests
    for essai in range(4):
        time.sleep(pause)
        r = requests.get("https://api.tvmaze.com/lookup/shows", params={"imdb": imdb}, timeout=30, headers=AGENT)
        if r.status_code == 404:
            return None
        if r.status_code == 200:
            i = r.json()["id"]
            time.sleep(pause)
            r = requests.get(f"https://api.tvmaze.com/shows/{i}", params=[("embed[]", "seasons"), ("embed[]", "nextepisode")], timeout=30, headers=AGENT)
            if r.status_code == 200:
                return resumer(r.json(), dt.date.today().isoformat())
        time.sleep(5 * (essai + 1))
    raise RuntimeError("TVmaze ne répond pas")


def resumer(d, aujourdhui):
    e = d.get("_embedded") or {}
    saisons = [s for s in e.get("seasons") or [] if s.get("number")]
    sorties = [s for s in saisons if s.get("premiereDate") and s["premiereDate"] <= aujourdhui]
    suite = next((s for s in sorted(saisons, key=lambda s: s["number"]) if not s.get("premiereDate") or s["premiereDate"] > aujourdhui), None)
    ep = e.get("nextepisode") or {}
    return {"tvmaze": d["id"], "lien": d.get("url"), "image": (d.get("image") or {}).get("medium"), "etat": d.get("status"), "langue": d.get("language"),
            "debut": d.get("premiered"), "saisons": max((s["number"] for s in sorties), default=0),
            "derniere": max((s["premiereDate"] for s in sorties), default=None),
            "suite": {"saison": suite["number"], "date": suite.get("premiereDate")} if suite else None,
            "episode": {"saison": ep.get("season"), "numero": ep.get("number"), "date": ep.get("airdate")} if ep else None}


def nouveautes(cat, annee, exclus=()):
    l = [s for s in cat.values() if s["annee"] and s["annee"] >= annee - 1 and s["votes"] >= VOTES_MIN and s["note"] >= NOTE_MIN and s["id"] not in exclus]
    return sorted(l, key=lambda s: (-s["annee"], -s["note"], -s["votes"]))


def connexion():
    from google.cloud import firestore
    from google.oauth2 import service_account
    info = json.loads(os.environ["FIREBASE_SERVICE_ACCOUNT"])
    return firestore.Client(project=info["project_id"], credentials=service_account.Credentials.from_service_account_info(info))


def main():
    debut = time.time()
    db = connexion()
    listes = []
    for u in db.collection("utilisateurs").list_documents():
        d = u.collection("dig").document("serie_liste").get()
        if d.exists:
            listes.append((u, d.to_dict().get("titres") or []))
    print(f"Connexion à Firestore réussie, {len(listes)} liste(s) de séries")
    cat = catalogue(lignes(telecharger("title.basics.tsv.gz")), lignes(telecharger("title.ratings.tsv.gz")))
    idx = index_titres(cat)
    annee = dt.date.today().year
    nouv = nouveautes(cat, annee)
    print(f"IMDb : {len(cat)} séries à 100 votes ou plus")
    for v in (500, 1000, 3000):
        print(f"  parues depuis {annee - 1}, note ≥ {NOTE_MIN}, votes ≥ {v} : {sum(1 for s in cat.values() if (s['annee'] or 0) >= annee - 1 and s['note'] >= NOTE_MIN and s['votes'] >= v)}")
    if not listes:
        return 0
    memo, pannes = {}, 0

    def dates(i):
        nonlocal pannes
        if i not in memo:
            if pannes >= 3:
                return None
            try:
                memo[i] = tvmaze(i)
            except Exception:
                pannes += 1
                return None
        return memo[i]

    for ref, titres in listes:
        comptes, fiches = {}, []
        for t in titres:
            s, conf, autres = relier(t.get("t"), t.get("a"), idx)
            if t.get("imdb") in cat:   # choix fait à la main dans l'appli
                s, conf, autres = cat[t["imdb"]], "manuel", []
            comptes.setdefault(t.get("s"), {}).setdefault(conf, 0)
            comptes[t.get("s")][conf] += 1
            f = {"cle": t.get("cle") or norm(t.get("t")), "confiance": conf, "serie": s, "autres": autres}
            if s and conf != "doute":
                f["dates"] = dates(s["id"])
            fiches.append(f)
        connus = {f["serie"]["id"] for f in fiches if f["serie"] and f["confiance"] != "doute"}
        neuves = [{**s, "dates": dates(s["id"])} for s in nouv if s["id"] not in connus]
        neuves.sort(key=lambda s: (s["dates"] or {}).get("debut") or str(s["annee"]), reverse=True)
        ref.collection("dig").document("serie").set({"maj": int(time.time() * 1000), "fiches": fiches, "nouveautes": neuves[:LISTE_MAX]})
        print("Liens :", json.dumps(comptes, ensure_ascii=False, sort_keys=True))
        lies = [f for f in fiches if f.get("dates")]
        print(f"TVmaze : {len(lies)} séries connues, {sum(bool(f['dates']['suite'] or f['dates']['episode']) for f in lies)} avec une suite annoncée, {pannes} panne(s)")
        jours = lambda n: (dt.date.today() - dt.timedelta(days=n)).isoformat()
        print("Nouveautés hors liste :", len(neuves), {f"{n} jours": sum(((s["dates"] or {}).get("debut") or "") >= jours(n) for s in neuves) for n in (60, 120, 365)})
    print(f"Terminé en {(time.time() - debut) / 60:.1f} min")
    return 1 if pannes >= 3 else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # journal public : le type d'erreur seulement, le message peut contenir des données privées
        print(f"Échec : {type(e).__name__}")
        sys.exit(1)
