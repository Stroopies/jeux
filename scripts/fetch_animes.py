"""Robot des animés (Dig) : tout le dessin animé en série, japonais ou non. Même travail que fetch_series.py, dont il reprend les outils.

Lit   utilisateurs/{uid}/dig/anime_liste, anime_etat
Écrit utilisateurs/{uid}/dig/anime, anime_catalogue, anime_index
Notes : IMDb (« Information courtesy of IMDb. Used with permission. »), et MyAnimeList (API officielle) si le secret MAL_CLIENT_ID existe.
Le dépôt et les journaux sont PUBLICS : on n'affiche que des comptes, jamais un titre, une note, un uid ni un extrait de clé.
"""
import datetime as dt, gzip, json, os, re, sys, time

import fetch_series as fs

SCORE_MIN, MEILLEURS_MAX = 7.5, 900
NOUV_NOTE, NOUV_VOTES, NOUV_JOURS = 7.0, 150, 365
MOMENT_MAX, VUES_CANDIDATS = 200, 2500
POIDS_MAL = 0.1                       # MyAnimeList a environ dix fois plus de votes qu'IMDb pour un même animé
# Liens faits à la main {id IMDb: ids MyAnimeList} : une série IMDb dont les parties ont chacune leur titre sur MyAnimeList
MAL_MANUEL = {"tt2359704": {"14719", "20899", "26055", "31933", "37991", "48661"}}   # JoJo, parties 1 à 6
SAISON = re.compile(r"\b(the )?(final season|season \d+|\d+(st|nd|rd|th) season|part \d+|cour \d+|s\d+|[ivx]{2,4}|\d)\b.*$", re.I)


def score(note, votes, mal=None):
    """Moyenne IMDb + MyAnimeList, tirée vers 7 quand il y a peu de votes."""
    mn, mv = mal or (0, 0)
    mv *= POIDS_MAL
    return round((votes * note + mv * mn + 2000 * 7) / (votes + mv + 2000), 2)


def base_titre(t):
    """« Jujutsu Kaisen 2nd Season » et « Jujutsu Kaisen » : même œuvre."""
    t = re.sub(r"\s*\((tv|\d{4})\)", "", t or "", flags=re.I)   # « Titre (TV) », « Titre (2012) »
    return fs.norm(SAISON.sub("", t).strip(" :-–")) or fs.norm(t)


def lire_mal(cle, pages=10):
    """Les 5 000 animés les plus suivis de MyAnimeList, une ligne par saison (API officielle v2)."""
    import requests
    out = []
    for p in range(pages):
        r = requests.get("https://api.myanimelist.net/v2/anime/ranking", timeout=60, headers={"X-MAL-CLIENT-ID": cle, **fs.AGENT},
                         params={"ranking_type": "bypopularity", "limit": 500, "offset": 500 * p, "fields": "alternative_titles,start_season,mean,num_scoring_users,media_type"})
        r.raise_for_status()
        out += [x["node"] for x in r.json()["data"]]
        time.sleep(1)
    return out


def relier_mal(lignes, sel, liens):
    """{id IMDb: (note, votes)} : moyenne des saisons pondérée par leurs votes, comme dans le sheet de Gaylor.
    `liens` = {id IMDb: {ids MyAnimeList}} d'après Wikidata ; sinon le titre sans la saison, avec une année cohérente."""
    par_id, par_titre = {str(l["id"]): l for l in lignes}, {}
    for l in lignes:
        if l.get("media_type") in ("tv", "ona", "tv_special") and l.get("mean"):
            for t in {base_titre(l["title"]), base_titre((l.get("alternative_titles") or {}).get("en"))} - {""}:
                par_titre.setdefault(t, []).append(l)
    out = {}
    for i, s in sel.items():
        c = {l["id"]: l for m in liens.get(i, set()) | MAL_MANUEL.get(i, set()) if (l := par_id.get(m)) and l.get("mean")}
        for t in {base_titre(s["titre"]), base_titre(s["original"])}:
            for l in par_titre.get(t, []):
                a = (l.get("start_season") or {}).get("year")
                if a and s["annee"] and s["annee"] - 1 <= a <= (s["fin"] or 9999):
                    c[l["id"]] = l
        votes = sum(l.get("num_scoring_users") or 0 for l in c.values())
        if votes:
            out[i] = (round(sum(l["mean"] * (l.get("num_scoring_users") or 0) for l in c.values()) / votes, 2), max(l.get("num_scoring_users") or 0 for l in c.values()))
    return out


def choisir(cat, fiches, moment, aujourdhui, derniers, mal):
    depuis = (aujourdhui - dt.timedelta(days=NOUV_JOURS)).isoformat()
    c = lambda s: score(s["note"], s["votes"], mal.get(s["id"]))
    m = sorted((s for s in cat.values() if c(s) >= SCORE_MIN), key=lambda s: -c(s))[:MEILLEURS_MAX]
    n = [s for s in cat.values() if ((fiches.get(s["id"]) or {}).get("debut") or "") >= depuis and s["note"] >= NOUV_NOTE and s["votes"] >= NOUV_VOTES]
    p = sorted((s for s in cat.values() if s["id"] in moment), key=lambda s: -moment[s["id"]])
    return m, n, p[:MOMENT_MAX] + [s for s in p[MOMENT_MAX:] if derniers.get(s["id"], "") >= depuis]


def compact(s, f, ep, moment, dernier, themes, mal):
    k = fs.compact(s, f, ep, moment, dernier, themes)
    k["c"] = score(s["note"], s["votes"], mal)
    if mal:
        k["mn"], k["mv"] = mal
    return k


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
    toutes = fs.catalogue(fs.lignes(fs.telecharger("title.basics.tsv.gz")), fs.lignes(fs.telecharger("title.ratings.tsv.gz")))
    cat = {i: s for i, s in toutes.items() if fs.est_anime(s)}
    ep = fs.compter_episodes(fs.lignes(fs.telecharger("title.episode.tsv.gz")), cat)
    fiches = fs.index_tvmaze(toutes)   # toutes les séries : l'index du jour, gardé en cache, sert aussi au robot des séries
    print(f"IMDb : {len(cat)} animés à 100 votes ou plus · TVmaze : {sum(i in fiches for i in cat)} fiches {chrono()}")
    fs.est_anime = lambda s: False     # à partir d'ici, les outils des séries ne doivent plus écarter les dessins animés

    an, vues = aujourdhui.year, {}
    cand = [s["id"] for s in sorted((s for s in cat.values() if s["votes"] >= 300 and (not s["fin"] or s["fin"] >= an - 1) or s["votes"] >= 15000), key=lambda s: -s["votes"])[:VUES_CANDIDATS]]
    appel_wiki = fs.appel_wikimedia()
    try:
        vues = fs.vues_wikipedia(cand)
    except Exception as e:   # panne non bloquante
        print("Vues Wikipédia en panne :", type(e).__name__)
    moment, mode = (vues, "wikipedia") if len(vues) >= 100 else ({i: f["poids"] for i, f in fiches.items() if i in cat and f["poids"] >= 80}, "tvmaze")
    derniers = fs.derniers_episodes(moment, cat, fiches, aujourdhui)
    mal, cle = {}, os.environ.get("MAL_CLIENT_ID", "").strip()
    if cle:
        try:
            lignes = lire_mal(cle)
            liens = {}
            for i, t in fs.wikidata(appel_wiki, sorted(i for i, s in cat.items() if s["votes"] >= 300), "?s wdt:P4086 ?t .", 300):
                liens.setdefault(i, set()).add(t)
            mal = relier_mal(lignes, cat, liens)
            print(f"MyAnimeList : {len(lignes)} saisons lues, {len(mal)} animés reliés")
        except Exception as e:   # panne non bloquante : le score reste celui d'IMDb
            print("MyAnimeList en panne :", type(e).__name__)
    else:
        print("MyAnimeList : pas de clé, notes IMDb seulement")
    m, n, p = choisir(cat, fiches, moment, aujourdhui, derniers, mal)
    print(f"Vues connues : {len(vues)} sur {len(cand)} · meilleurs : {len(m)} · nouveaux : {len(n)} · du moment : {len(p)} ({mode}) {chrono()}")
    if not listes:
        return 0
    index = fs.paquet([[s["id"], s["titre"], s["annee"], s["note"], s["votes"]] for s in sorted(cat.values(), key=lambda s: -s["votes"])])
    idx, pannes, memo = fs.index_titres(cat), 0, {}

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
        th = {}
        try:
            th = fs.themes_wiki(sorted(sel))
        except Exception as e:   # panne non bloquante : on garde les thèmes de la veille
            print("Thèmes en panne :", type(e).__name__)
            try:
                th = {k["id"]: k["th"] for k in json.loads(gzip.decompress(c.document("anime_catalogue").get().to_dict()["gz"])) if k.get("th")}
            except Exception:
                pass
        l = [compact(s, fiches.get(i), ep.get(i), moment.get(i), derniers.get(i), th.get(i), mal.get(i)) for i, s in sel.items()]
        gz, maj = fs.paquet(l), int(time.time() * 1000)
        c.document("anime_catalogue").set({"maj": maj, "gz": gz})
        c.document("anime_index").set({"maj": maj, "gz": index})
        c.document("anime").set({"maj": maj, "fiches": sorties, "dates": suivies, "mode": mode, "mal": bool(mal)})
        print("Liens :", json.dumps(comptes, ensure_ascii=False, sort_keys=True), f"· {len(ajouts)} ajout(s) dans l'appli · notes MyAnimeList pour {sum(i in mal for i in connus)} de sa liste sur {len(connus)}")
        print(f"Catalogue : {len(l)} animés, affiches {sum('img' in x for x in l)}, thèmes {sum('th' in x for x in l)}, {len(gz) // 1024} Ko · index {len(index) // 1024} Ko · {pannes} panne(s) TVmaze")
    print(f"Terminé {chrono()}")
    return 1 if pannes >= 3 else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # journal public : le type d'erreur seulement, le message peut contenir des données privées
        import traceback
        print(f"Échec : {type(e).__name__} ; lignes : {[(t.filename.split('/')[-1], t.lineno) for t in traceback.extract_tb(e.__traceback__) if 'fetch_' in t.filename]}")
        sys.exit(1)
