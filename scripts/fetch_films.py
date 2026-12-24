"""Robot des films (Dig), sur le modèle de fetch_series.py dont il reprend les outils.

Lit   utilisateurs/{uid}/dig/film_liste, film_etat
Écrit utilisateurs/{uid}/dig/film, film_catalogue, film_index (les deux derniers en JSON gzip)
Le dépôt et les journaux sont PUBLICS : on n'affiche que des comptes, jamais un titre, une note, un uid ni un extrait de clé.
Notes : fichiers officiels IMDb (« Information courtesy of IMDb. Used with permission. »). Dates, suites, thèmes : Wikidata (CC0).
Affiches (simple lien), résumés, vues : Wikipédia (textes CC BY-SA).
"""
import datetime as dt, gzip, json, re, sys, time

import fetch_series as fs

TYPES = {"movie", "tvMovie", "video"}
POIDS, MOYENNE = 25000, 7.0           # même formule que le Top 250 d'IMDb : un film a bien plus de votes qu'une série
SCORE_MIN, MEILLEURS_MAX = 7.5, 1300
NOUV_NOTE, NOUV_VOTES, NOUV_JOURS = 6.5, 1000, 365
POPULAIRES_MAX, AVENIR_MAX, VUES_CANDIDATS = 300, 120, 3500
SANS_INTERET = re.compile(
    r"award|winners?\b|prize|inducted|national film registry|directed by|produced by|scored by|screenplays?\b|shot (in|by)|edited by|-language|"
    r"\b(pictures|studios?|entertainment|productions|warner|universal|paramount|columbia|toho|miramax|netflix|hbo|lionsgate|a24|disney|fox|gaumont|path[eé]|"
    r"studiocanal|metro-goldwyn|dreamworks|television)\b|imax|dolby|3d films|postponed|controvers|annie|bafta|c[eé]sar|\bbest\b|remakes? of|debut|"
    r"released in separate|^\d{4} films$|^\d{4} [a-z]+ films$", re.I)
VIDES = {"film", "movie", "part", "partie", "with", "from", "chapter", "last", "first", "love", "story", "great", "little"}


def score(note, votes):
    return round((votes * note + POIDS * MOYENNE) / (votes + POIDS), 2)


def catalogue(basics, ratings, en_plus=(), votes_min=200):
    """Films IMDb ayant assez de votes, plus ceux de `en_plus` (à venir, suites) même sans note."""
    notes = {l["tconst"]: (float(l["averageRating"]), int(l["numVotes"])) for l in ratings}
    en_plus, out = set(en_plus), {}
    for l in basics:
        i = l["tconst"]
        n, v = notes.get(i, (None, 0))
        if l["titleType"] in TYPES and l.get("isAdult") != "1" and (v >= votes_min or i in en_plus):
            out[i] = {"id": i, "titre": l["primaryTitle"], "original": l["originalTitle"], "annee": int(l["startYear"]) if l["startYear"].isdigit() else None,
                      "duree": int(l["runtimeMinutes"]) if l["runtimeMinutes"].isdigit() else None,
                      "genres": [] if l["genres"] == "\\N" else l["genres"].split(","), "note": n, "votes": v}
    return out


def requete(appel_wiki, q):
    d = appel_wiki("POST", "https://query.wikidata.org/sparql", data={"query": q, "format": "json"})
    return [{k: v["value"] for k, v in l.items()} for l in d["results"]["bindings"]]


def par_lots(appel_wiki, ids, motif, champs, taille=300):
    for k in range(0, len(ids), taille):
        yield from requete(appel_wiki, "SELECT ?i " + champs + " WHERE { VALUES ?i {" + " ".join(f'"{i}"' for i in ids[k:k + taille]) + "} ?s wdt:P345 ?i . " + motif + " }")


def films_a_venir(appel_wiki, aujourdhui):
    """Identifiants IMDb des œuvres ayant une date de sortie future sur Wikidata."""
    fin = aujourdhui + dt.timedelta(days=550)
    return {l["i"] for l in requete(appel_wiki, f"""SELECT DISTINCT ?i WHERE {{ ?s wdt:P577 ?d . hint:Prior hint:rangeSafe true .
        FILTER(?d > "{aujourdhui}T00:00:00Z"^^xsd:dateTime && ?d < "{fin}T00:00:00Z"^^xsd:dateTime) ?s wdt:P345 ?i . FILTER(STRSTARTS(?i, "tt")) }}""")}


def choisir_date(l):
    """Date de sortie au jour près : France d'abord, puis États-Unis, puis la plus ancienne. [(date, pays)] -> (date, en France ?)"""
    for pays in ("Q142", "Q30", None):
        d = sorted(j for j, p in l if pays is None or p == pays)
        if d:
            return d[0], pays == "Q142"
    return None, False


def dates_sortie(appel_wiki, ids):
    brut = {}
    for l in par_lots(appel_wiki, ids, "?s p:P577 ?st . ?st psv:P577 ?v . ?v wikibase:timeValue ?d ; wikibase:timePrecision ?p . FILTER(?p >= 11) OPTIONAL { ?st pq:P291 ?c }", "?d ?c"):
        brut.setdefault(l["i"], []).append((l["d"][:10], l.get("c", "").split("/")[-1]))
    return {i: choisir_date(l) for i, l in brut.items()}


def paires_suites(appel_wiki, ids):
    out = {}
    for l in par_lots(appel_wiki, ids, "{ ?s wdt:P156 ?n } UNION { ?s p:P179 ?x . ?x pq:P156 ?n } ?n wdt:P345 ?t .", "?t"):
        if l["t"].startswith("tt") and l["t"] != l["i"]:
            out.setdefault(l["i"], set()).add(l["t"])
    return out


def meme_saga(a, b):
    """Wikidata range aussi « le film suivant » d'un studio ou d'un prix : une vraie suite partage un mot de son titre."""
    return bool(mots_communs(a, b)) or fs.norm(a["titre"]) in fs.norm(b["titre"])


def mots_communs(a, b):
    m = lambda s: {w for w in re.findall(r"[a-z0-9]{4,}", (s["titre"] + " " + s["original"]).lower()) if w not in VIDES}
    return m(a) & m(b)


def suite_de(i, suites, cat):
    c = [n for n in suites.get(i, ()) if n in cat and i in cat and meme_saga(cat[i], cat[n]) and (cat[n]["annee"] or 9999) >= (cat[i]["annee"] or 0)]
    return min(c, key=lambda n: (-len(mots_communs(cat[i], cat[n])), cat[n]["annee"] or 9999, n)) if c else None   # le titre le plus proche d'abord


def nettoyer_themes(l):
    """Ni prix, ni studios, ni dates, ni lieux de tournage. « @ » = réalisateur."""
    out = []
    for t in l:
        if t[0] != "@":
            if SANS_INTERET.search(t):
                continue
            t = re.sub(r"^films? ", "", re.sub(r" (films?|movies)\b", "", re.sub(r"^\d{4}s? ", "", t), count=1, flags=re.I), flags=re.I).strip().lower()
        if t and t not in out:
            out.append(t)
    return out


def pages(appel_wiki, langue, titres, taille, **params):
    """Pages Wikipédia (titres exacts), avec suites de requête."""
    for k in range(0, len(titres), taille):
        suite = {}
        for _ in range(60):
            d = appel_wiki("POST", f"https://{langue}.wikipedia.org/w/api.php", data={"action": "query", "format": "json", "formatversion": 2, "maxlag": 5, "titles": "|".join(titres[k:k + taille]), **params, **suite})
            yield from (d.get("query") or {}).get("pages", [])
            suite = d.get("continue")
            if not suite:
                break


def articles(appel_wiki, ids, langue):
    out = {}
    for l in par_lots(appel_wiki, ids, f"?a schema:about ?s ; schema:isPartOf <https://{langue}.wikipedia.org/> ; schema:name ?t .", "?t"):
        out.setdefault(l["t"], set()).add(l["i"])
    return out


def couper(texte, n=320):
    texte = re.sub(r"\s+", " ", texte or "").strip()
    return texte if len(texte) <= n else texte[:n].rsplit(" ", 1)[0] + "…"


def infos(appel_wiki, ids):
    """{id: affiche, titre français, résumé (français si possible), langue, pays, thèmes}"""
    out = {i: {} for i in ids}
    themes = {}
    for p, signe in (("P136", ""), ("P921", ""), ("P57", "@"), ("P840", "")):
        for l in par_lots(appel_wiki, ids, f"?s wdt:{p} ?g . ?g rdfs:label ?t . FILTER(LANG(?t)='en' || LANG(?t)='mul')", "?t"):
            themes.setdefault(l["i"], []).append(signe + l["t"])
    for champ, p in (("langue", "P364"), ("pays", "P495")):
        for l in par_lots(appel_wiki, ids, f"?s wdt:{p} ?g . ?g rdfs:label ?t . FILTER(LANG(?t)='en')", "?t"):
            out[l["i"]].setdefault(champ, l["t"])
    en, fr = articles(appel_wiki, ids, "en"), articles(appel_wiki, ids, "fr")
    for t, l in fr.items():
        for i in l:
            out[i]["titre_fr"] = re.sub(r" \((film|téléfilm|documentaire)[^)]*\)$", "", t)
    for p in pages(appel_wiki, "en", sorted(en), 50, prop="categories", clshow="!hidden", cllimit="max"):
        for i in en.get(p["title"], ()):
            themes.setdefault(i, []).extend(c["title"].split(":", 1)[1] for c in p.get("categories", []))
    for langue, arts in (("en", en), ("fr", fr)):   # l'affiche est sur la page anglaise ; à défaut, sur la française
        for p in pages(appel_wiki, langue, sorted(arts), 50, prop="pageimages", piprop="thumbnail", pithumbsize=300, pilicense="any", pilimit=50):
            src = (p.get("thumbnail") or {}).get("source")
            for i in arts.get(p["title"], ()):
                if src:
                    out[i].setdefault("image", src.split("?")[0])
    for langue, arts in (("fr", fr), ("en", en)):
        manque = sorted(t for t, l in arts.items() if any("resume" not in out[i] for i in l))
        for p in pages(appel_wiki, langue, manque, 20, prop="extracts", exintro=1, explaintext=1, exlimit=20):
            if len(p.get("extract") or "") > 60:
                for i in arts.get(p["title"], ()):
                    if "resume" not in out[i]:
                        out[i].update(resume=couper(p["extract"]), resume_langue=langue)
    for i, l in themes.items():
        out[i]["themes"] = nettoyer_themes(l)
    return out


def compact(s, f, date, vues, suite):
    f, (d, en_france) = f or {}, date or (None, False)
    r = {"id": s["id"], "t": s["titre"], "tf": f.get("titre_fr") if f.get("titre_fr") != s["titre"] else None, "a": s["annee"], "g": s["genres"], "n": s["note"], "v": s["votes"],
         "c": score(s["note"], s["votes"]) if s["note"] else None, "du": s["duree"], "img": f.get("image"), "l": f.get("langue"), "p": "IN" if f.get("pays") == "India" else None,
         "d": d, "df": en_france, "r": f.get("resume"), "rl": f.get("resume_langue"), "w": vues, "su": suite, "th": f.get("themes")}
    return {k: v for k, v in r.items() if v not in (None, "", [], False, 0)}


def choisir(cat, dates, vues, avenir, aujourdhui):
    """Films à montrer : meilleurs, nouveaux, populaires du moment, à venir."""
    j, depuis = aujourdhui.isoformat(), (aujourdhui - dt.timedelta(days=NOUV_JOURS)).isoformat()
    date = lambda s: (dates.get(s["id"]) or (None, False))[0] or ""
    notes = [s for s in cat.values() if s["note"]]
    m = sorted((s for s in notes if score(s["note"], s["votes"]) >= SCORE_MIN), key=lambda s: -score(s["note"], s["votes"]))[:MEILLEURS_MAX]
    n = [s for s in notes if depuis <= date(s) <= j and s["note"] >= NOUV_NOTE and s["votes"] >= NOUV_VOTES]
    tri = lambda s: -vues.get(s["id"], 0)
    p = sorted((s for s in notes if s["id"] in vues and date(s) <= j), key=tri)[:POPULAIRES_MAX]
    a = sorted((s for i in avenir if (s := cat.get(i)) and date(s) > j and s["votes"] < 5000), key=tri)[:AVENIR_MAX]
    return m, n, p, a


def index_recherche(cat):
    """Index de recherche sous la limite d'un document Firestore."""
    l = sorted((s for s in cat.values() if s["note"]), key=lambda s: -s["votes"])
    for mini in (2000, 3000, 5000, 10000, 20000):
        gz = fs.paquet([[s["id"], s["titre"], s["annee"], s["note"], s["votes"]] + ([s["original"]] if fs.norm(s["original"]) != fs.norm(s["titre"]) and fs.norm(s["original"]) else []) for s in l if s["votes"] >= mini])
        if len(gz) < 950_000:
            break
    return gz, mini


def main():
    debut, aujourdhui = time.time(), dt.date.today()
    chrono = lambda: f"({(time.time() - debut) / 60:.1f} min)"
    db, listes = fs.connexion(), []
    for u in db.collection("utilisateurs").list_documents():
        c = u.collection("dig")
        d, e = c.document("film_liste").get(), c.document("film_etat").get()
        if d.exists:
            listes.append((c, d.to_dict().get("titres") or [], (e.to_dict() or {}).get("series") or {} if e.exists else {}))
    print(f"Connexion à Firestore réussie, {len(listes)} liste(s) de films")
    appel_wiki = fs.appel_wikimedia()
    siens = sorted({i for _, titres, etat in listes for i in [t.get("imdb") for t in titres] + list(etat) if i and i.startswith("tt")})
    avenir = films_a_venir(appel_wiki, aujourdhui)
    suites = paires_suites(appel_wiki, siens)
    cat = catalogue(fs.lignes(fs.telecharger("title.basics.tsv.gz")), fs.lignes(fs.telecharger("title.ratings.tsv.gz")), avenir | set(siens) | {n for l in suites.values() for n in l})
    print(f"IMDb : {len(cat)} films · {sum(i in cat for i in avenir)} avec une date à venir {chrono()}")

    d = db.collection("robot_dig").document("mal_films").get()   # écrit par le robot des animés : ces films sont dans Animés (choix de Gaylor)
    if d.exists:
        animes = set(d.to_dict()["ids"])
        cat = {i: s for i, s in cat.items() if i not in animes}
    an = aujourdhui.year
    cand = sorted((s for s in cat.values() if s["note"] and ((s["votes"] >= 300 and (s["annee"] or 0) >= an - 2) or s["votes"] >= 150000)), key=lambda s: -s["votes"])[:VUES_CANDIDATS]
    cand = [s["id"] for s in cand] + [i for i in avenir if i in cat]
    vues = {}
    try:
        vues = fs.vues_wikipedia(sorted(set(cand)))
    except Exception as e:   # panne non bloquante
        print("Vues Wikipédia en panne :", type(e).__name__)
    print(f"Wikipédia : vues connues pour {len(vues)} films sur {len(cand)} {chrono()}")
    recents = {s["id"] for s in cat.values() if (s["annee"] or 0) >= an - 1 and s["votes"] >= 500}
    dates = dates_sortie(appel_wiki, sorted(recents | set(vues) | {i for i in avenir | set(siens) | {n for l in suites.values() for n in l} if i in cat}))
    for i, (d, france) in list(dates.items()):   # déjà noté par le public : la date à venir n'est qu'une sortie étrangère plus tardive
        if d and d > aujourdhui.isoformat() and not france and i in cat and cat[i]["votes"] >= 1000:
            dates[i] = (None, False)
    m, n, p, a = choisir(cat, dates, vues, avenir, aujourdhui)
    print(f"Meilleurs : {len(m)} · nouveaux : {len(n)} · populaires : {len(p)} · à venir : {len(a)} · dates françaises : {sum(f for _, f in dates.values())} sur {len(dates)} {chrono()}")
    if not listes:
        return 0
    index, mini = index_recherche(cat)
    idx = fs.index_titres({i: s for i, s in cat.items() if s["note"]})
    for c, titres, etat in listes:
        comptes, sorties = {}, []
        for t in titres:
            if t.get("imdb") in cat:
                s, conf, autres = cat[t["imdb"]], "manuel", []
            else:
                s, conf, autres = fs.relier(t.get("t"), t.get("a"), idx)
            comptes.setdefault(t.get("s"), {}).setdefault(conf, 0)
            comptes[t.get("s")][conf] += 1
            sorties.append({"cle": t.get("cle") or fs.norm(t.get("t")), "confiance": conf, "serie": s, "autres": autres})
        connus = {f["serie"]["id"] for f in sorties if f["serie"] and f["confiance"] != "doute"} | {i for i, e in etat.items() if i in cat and e.get("s")}
        su = {i: x for i in connus if (x := suite_de(i, suites, cat))}
        sel = {s["id"]: s for s in m + n + p + a + [cat[i] for i in connus | set(su.values())]}
        f = {}
        try:
            f = infos(appel_wiki, sorted(sel))
        except Exception as e:   # panne non bloquante : on reprend les fiches de la veille
            print("Fiches Wikipédia en panne :", type(e).__name__)
            try:
                for k in json.loads(gzip.decompress(c.document("film_catalogue").get().to_dict()["gz"])):
                    f[k["id"]] = {"image": k.get("img"), "titre_fr": k.get("tf"), "resume": k.get("r"), "resume_langue": k.get("rl"), "langue": k.get("l"), "themes": k.get("th"), "pays": "India" if k.get("p") == "IN" else None}
            except Exception:
                pass
        l = [compact(s, f.get(i), dates.get(i), vues.get(i), su.get(i)) for i, s in sel.items()]
        gz = fs.paquet(l)
        if len(gz) > 1_000_000:   # limite d'un document Firestore : les résumés partent d'abord
            gz = fs.paquet([{k: v for k, v in x.items() if k != "r"} for x in l])
        maj = int(time.time() * 1000)
        c.document("film_catalogue").set({"maj": maj, "gz": gz})
        c.document("film_index").set({"maj": maj, "gz": index})
        c.document("film").set({"maj": maj, "fiches": sorties, "dates": {}, "mode": "wikipedia" if vues else ""})
        print("Liens :", json.dumps(comptes, ensure_ascii=False, sort_keys=True), f"· {len(su)} suite(s)")
        print(f"Fiches : {len(l)} films, affiches {sum('img' in x for x in l)}, thèmes {sum('th' in x for x in l)}, résumés français {sum(x.get('rl') == 'fr' for x in l)} · {len(gz) // 1024} Ko · index {len(index) // 1024} Ko dès {mini} votes")
    print(f"Terminé {chrono()}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # journal public : le type d'erreur seulement, le message peut contenir des données privées
        import traceback
        print(f"Échec : {type(e).__name__} ; lignes : {[(t.filename.split('/')[-1], t.lineno) for t in traceback.extract_tb(e.__traceback__) if 'fetch_' in t.filename]}")
        sys.exit(1)
